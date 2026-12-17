/**
 * SQL Server adapter using the `mssql` driver.
 */

import mssql from 'mssql'
import { cell, explain } from './common.js'

const SYSTEM = new Set(['master', 'tempdb', 'model', 'msdb'])

/** Split `schema.table` or return the dbo schema for a bare name. */
function splitTable(table) {
  const at = table.indexOf('.')
  if (at <= 0 || at === table.length - 1) return { schema: 'dbo', name: table }
  return { schema: table.slice(0, at), name: table.slice(at + 1) }
}

/**
 * @param {{ host: string, port: number, user: string, password: string, database?: string }} config
 */
export async function open(config) {
  const initial = typeof config.database === 'string' && config.database !== '' ? config.database : 'master'
  // Encrypt by default so credentials and rows do not cross the network in
  // the clear; a self-signed or internal CA certificate is accepted because
  // internal deployments rarely install a public one. Set `encrypt: 'false'`
  // on the connection to opt out for a trusted network with an old server.
  const encrypt = config.encrypt !== 'false'
  const base = {
    server: config.host,
    port: config.port,
    user: config.user,
    password: config.password,
    options: { encrypt, trustServerCertificate: true, enableArithAbort: true },
    connectionTimeout: 15000,
    requestTimeout: 60000,
  }

  let main
  try {
    main = await new mssql.ConnectionPool({ ...base, database: initial }).connect()
  } catch (error) {
    throw explain(error, 'SQL Server')
  }

  const using = async (database, work) => {
    if (database === '' || database === initial) return work(main)
    const pool = new mssql.ConnectionPool({ ...base, database })
    try {
      await pool.connect()
    } catch (error) {
      throw explain(error, 'SQL Server')
    }
    try {
      return await work(pool)
    } finally {
      await pool.close().catch(() => {})
    }
  }

  return {
    async ping() {
      return using(initial, async (pool) => {
        const result = await pool.request().query('SELECT @@VERSION AS version, SUSER_SNAME() AS user')
        const row = result.recordset?.[0] ?? {}
        return { version: String(row.version ?? '').split('\n')[0].trim(), user: String(row.user ?? '') }
      })
    },
    async databases() {
      return using(initial, async (pool) => {
        const result = await pool.request().query(
          'SELECT name FROM sys.databases WHERE HAS_DBACCESS(name) = 1 ORDER BY name',
        )
        return result.recordset.map((row) => ({
          name: String(row.name),
          system: SYSTEM.has(String(row.name).toLowerCase()),
        }))
      })
    },
    async tables(database) {
      return using(database, async (pool) => {
        const result = await pool.request().query(
          `SELECT TABLE_SCHEMA, TABLE_NAME, TABLE_TYPE
             FROM INFORMATION_SCHEMA.TABLES
            ORDER BY TABLE_SCHEMA, TABLE_NAME`,
        )
        return result.recordset.map((row) => {
          const schema = String(row.TABLE_SCHEMA)
          const name = String(row.TABLE_NAME)
          return { name: schema === 'dbo' ? name : `${schema}.${name}`, type: row.TABLE_TYPE === 'VIEW' ? 'view' : 'table' }
        })
      })
    },
    async describe(database, table) {
      const { schema, name } = splitTable(table)
      return using(database, async (pool) => {
        const columns = await pool.request()
          .input('schema', mssql.NVarChar, schema)
          .input('table', mssql.NVarChar, name)
          .query(
            `SELECT COLUMN_NAME, DATA_TYPE, CHARACTER_MAXIMUM_LENGTH, NUMERIC_PRECISION, NUMERIC_SCALE,
                    IS_NULLABLE, COLUMN_DEFAULT, ORDINAL_POSITION
               FROM INFORMATION_SCHEMA.COLUMNS
              WHERE TABLE_SCHEMA = @schema AND TABLE_NAME = @table
              ORDER BY ORDINAL_POSITION`,
          )
        const primary = await pool.request()
          .input('schema', mssql.NVarChar, schema)
          .input('table', mssql.NVarChar, name)
          .query(
            `SELECT c.name AS column_name
               FROM sys.indexes i
               JOIN sys.index_columns ic ON ic.object_id = i.object_id AND ic.index_id = i.index_id
               JOIN sys.columns c ON c.object_id = ic.object_id AND c.column_id = ic.column_id
               JOIN sys.tables t ON t.object_id = i.object_id
               JOIN sys.schemas s ON s.schema_id = t.schema_id
              WHERE i.is_primary_key = 1 AND s.name = @schema AND t.name = @table
              ORDER BY ic.key_ordinal`,
          )
        const indexRows = await pool.request()
          .input('schema', mssql.NVarChar, schema)
          .input('table', mssql.NVarChar, name)
          .query(
            `SELECT i.name AS index_name, i.type_desc AS index_type, i.is_unique AS is_unique, c.name AS column_name
               FROM sys.indexes i
               JOIN sys.index_columns ic ON ic.object_id = i.object_id AND ic.index_id = i.index_id
               JOIN sys.columns c ON c.object_id = ic.object_id AND c.column_id = ic.column_id
               JOIN sys.tables t ON t.object_id = i.object_id
               JOIN sys.schemas s ON s.schema_id = t.schema_id
              WHERE s.name = @schema AND t.name = @table AND i.name IS NOT NULL
              ORDER BY i.name, ic.key_ordinal`,
          )
        const primaryColumns = new Set(primary.recordset.map((row) => String(row.column_name)))
        const indexes = new Map()
        for (const row of indexRows.recordset) {
          const indexName = String(row.index_name)
          const column = String(row.column_name)
          const existing = indexes.get(indexName)
          if (existing === undefined) {
            indexes.set(indexName, {
              name: indexName,
              unique: row.is_unique === true,
              type: String(row.index_type ?? ''),
              columns: column === '' ? [] : [column],
            })
          } else if (column !== '') {
            existing.columns.push(column)
          }
        }
        return {
          name: table,
          columns: columns.recordset.map((row) => {
            const dataType = String(row.DATA_TYPE)
            let type = dataType
            if (row.CHARACTER_MAXIMUM_LENGTH !== null && row.CHARACTER_MAXIMUM_LENGTH !== undefined) {
              type = `${dataType}(${row.CHARACTER_MAXIMUM_LENGTH})`
            } else if (row.NUMERIC_PRECISION !== null && row.NUMERIC_PRECISION !== undefined && row.NUMERIC_SCALE !== null && row.NUMERIC_SCALE !== undefined) {
              type = `${dataType}(${row.NUMERIC_PRECISION},${row.NUMERIC_SCALE})`
            }
            return {
              name: String(row.COLUMN_NAME),
              type,
              collation: null,
              nullable: row.IS_NULLABLE === 'YES',
              key: primaryColumns.has(String(row.COLUMN_NAME)) ? 'PRI' : '',
              defaultValue: row.COLUMN_DEFAULT === null || row.COLUMN_DEFAULT === undefined ? null : String(row.COLUMN_DEFAULT),
              extra: '',
              comment: '',
            }
          }),
          indexes: [...indexes.values()],
          ddl: '',
        }
      })
    },
    async query(sql, options = {}) {
      const database = typeof options.database === 'string' ? options.database.trim() : ''
      const limit = Number.isInteger(options.limit) && options.limit > 0 ? options.limit : 200
      return using(database, async (pool) => {
        const result = await pool.request().query(sql)
        const recordset = result.recordset
        if (Array.isArray(recordset)) {
          const columns = recordset.columns !== undefined
            ? Object.keys(recordset.columns)
            : (recordset[0] === undefined ? [] : Object.keys(recordset[0]))
          if (columns.length > 0) {
            const all = recordset.map((row) => columns.map((column) => cell(row[column])))
            const truncated = all.length > limit
            return { columns, rows: truncated ? all.slice(0, limit) : all, rowCount: all.length, truncated }
          }
        }
        const affected = Array.isArray(result.rowsAffected)
          ? result.rowsAffected.reduce((total, count) => total + Number(count ?? 0), 0)
          : 0
        return { columns: [], rows: [], rowCount: 0, truncated: false, affectedRows: affected }
      })
    },
    async close() {
      await main.close().catch(() => {})
    },
  }
}
