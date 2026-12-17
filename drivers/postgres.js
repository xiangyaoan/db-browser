/**
 * PostgreSQL adapter using the `pg` driver (one client per operation).
 */

import pg from 'pg'
import { cell, explain } from './common.js'

const { Client } = pg
const SYSTEM = new Set(['postgres', 'template0', 'template1'])

/** Split `schema.table` or return the public schema for a bare name. */
function splitTable(table) {
  const at = table.indexOf('.')
  if (at <= 0 || at === table.length - 1) return { schema: 'public', name: table }
  return { schema: table.slice(0, at), name: table.slice(at + 1) }
}

/** Read the index columns out of `pg_get_indexdef`'s output. */
function indexColumns(definition) {
  const start = definition.indexOf('(')
  const end = definition.lastIndexOf(')')
  if (start < 0 || end <= start) return []
  return definition
    .slice(start + 1, end)
    .split(',')
    .map((part) => part.trim().replace(/^"|"$/g, '').replace(/ (ASC|DESC)$/i, ''))
    .filter((part) => part !== '')
}

/**
 * @param {{ host: string, port: number, user: string, password: string, database?: string }} config
 */
export async function open(config) {
  const base = { host: config.host, port: config.port, user: config.user, password: config.password }
  const initial = typeof config.database === 'string' && config.database !== '' ? config.database : 'postgres'

  const withDatabase = async (database) => {
    const client = new Client({
      ...base,
      database,
      // A locked or runaway statement must not hold an agent tool call open.
      statement_timeout: 60_000,
      query_timeout: 65_000,
      connectionTimeoutMillis: 15_000,
    })
    try {
      await client.connect()
    } catch (error) {
      await client.end().catch(() => {})
      throw explain(error, 'PostgreSQL')
    }
    return client
  }

  const validation = await withDatabase(initial)
  await validation.end()

  const using = async (database, work) => {
    const client = await withDatabase(database)
    try {
      return await work(client)
    } finally {
      await client.end().catch(() => {})
    }
  }

  return {
    async ping() {
      return using(initial, async (client) => {
        const result = await client.query('SELECT version(), current_user')
        const row = result.rows[0] ?? {}
        return { version: String(row.version ?? ''), user: String(row.current_user ?? '') }
      })
    },
    async databases() {
      return using(initial, async (client) => {
        const result = await client.query('SELECT datname FROM pg_database WHERE datallowconn ORDER BY datname')
        return result.rows.map((row) => ({
          name: String(row.datname),
          system: SYSTEM.has(String(row.datname).toLowerCase()),
        }))
      })
    },
    async tables(database) {
      return using(database, async (client) => {
        const result = await client.query(
          `SELECT table_schema, table_name, table_type
             FROM information_schema.tables
            WHERE table_schema NOT IN ('pg_catalog', 'information_schema')
            ORDER BY table_schema, table_name`,
        )
        return result.rows.map((row) => {
          const schema = String(row.table_schema)
          const name = String(row.table_name)
          return { name: schema === 'public' ? name : `${schema}.${name}`, type: row.table_type === 'VIEW' ? 'view' : 'table' }
        })
      })
    },
    async describe(database, table) {
      const { schema, name } = splitTable(table)
      return using(database, async (client) => {
        const columns = await client.query(
          `SELECT c.column_name, c.data_type, c.character_maximum_length, c.numeric_precision, c.numeric_scale,
                  c.is_nullable, c.column_default, c.ordinal_position,
                  (SELECT d.description
                     FROM pg_description d
                     JOIN pg_class r ON r.oid = d.objoid
                     JOIN pg_namespace n ON n.oid = r.relnamespace
                    WHERE r.relname = c.table_name AND n.nspname = c.table_schema AND d.objsubid = c.ordinal_position
                    LIMIT 1) AS comment
             FROM information_schema.columns c
            WHERE c.table_schema = $1 AND c.table_name = $2
            ORDER BY c.ordinal_position`,
          [schema, name],
        )
        const primary = await client.query(
          `SELECT kcu.column_name
             FROM information_schema.table_constraints tc
             JOIN information_schema.key_column_usage kcu
               ON tc.constraint_name = kcu.constraint_name
              AND tc.table_schema = kcu.table_schema
              AND tc.table_name = kcu.table_name
            WHERE tc.table_schema = $1 AND tc.table_name = $2 AND tc.constraint_type = 'PRIMARY KEY'
            ORDER BY kcu.ordinal_position`,
          [schema, name],
        )
        const indexes = await client.query(
          `SELECT i.relname AS name, ix.indisunique AS is_unique, pg_get_indexdef(ix.indexrelid) AS definition
             FROM pg_class t
             JOIN pg_namespace n ON n.oid = t.relnamespace
             JOIN pg_index ix ON t.oid = ix.indrelid
             JOIN pg_class i ON i.oid = ix.indexrelid
            WHERE n.nspname = $1 AND t.relname = $2
            ORDER BY i.relname`,
          [schema, name],
        )
        const primaryColumns = new Set(primary.rows.map((row) => String(row.column_name)))
        return {
          name: table,
          columns: columns.rows.map((row) => {
            const dataType = String(row.data_type)
            let type = dataType
            if (row.character_maximum_length !== null && row.character_maximum_length !== undefined) {
              type = `${dataType}(${row.character_maximum_length})`
            } else if (row.numeric_precision !== null && row.numeric_precision !== undefined && row.numeric_scale !== null && row.numeric_scale !== undefined) {
              type = `${dataType}(${row.numeric_precision},${row.numeric_scale})`
            }
            return {
              name: String(row.column_name),
              type,
              collation: null,
              nullable: row.is_nullable === 'YES',
              key: primaryColumns.has(String(row.column_name)) ? 'PRI' : '',
              defaultValue: row.column_default === null || row.column_default === undefined ? null : String(row.column_default),
              extra: '',
              comment: row.comment === null || row.comment === undefined ? '' : String(row.comment),
            }
          }),
          indexes: indexes.rows.map((row) => ({
            name: String(row.name),
            unique: row.is_unique === true,
            type: 'BTREE',
            columns: indexColumns(String(row.definition)),
          })),
          ddl: '',
        }
      })
    },
    async query(sql, options = {}) {
      const database = typeof options.database === 'string' && options.database !== '' ? options.database : initial
      const limit = Number.isInteger(options.limit) && options.limit > 0 ? options.limit : 200
      return using(database, async (client) => {
        const result = await client.query(sql)
        const fields = Array.isArray(result.fields) ? result.fields : []
        if (fields.length === 0) {
          return { columns: [], rows: [], rowCount: 0, truncated: false, affectedRows: result.rowCount ?? 0 }
        }
        const columns = fields.map((field) => field.name)
        const all = result.rows.map((row) => columns.map((column) => cell(row[column])))
        const truncated = all.length > limit
        return { columns, rows: truncated ? all.slice(0, limit) : all, rowCount: all.length, truncated }
      })
    },
    async close() {},
  }
}
