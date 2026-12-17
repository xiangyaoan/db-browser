/**
 * Shared Oracle-family adapter (Oracle and DM share the same dictionary views
 * and the same driver API shape).
 */

import { cell, explain } from './common.js'

async function readable(value) {
  if (value !== null && typeof value === 'object' && typeof value.getData === 'function') {
    try { value = await value.getData() } catch { value = null }
  }
  return cell(value)
}

function typeOf(row) {
  const base = String(row[1] ?? '')
  const length = row[2]
  const precision = row[3]
  const scale = row[4]
  const upper = base.toUpperCase()
  if ((upper.includes('NUMBER') || upper.includes('NUMERIC') || upper.includes('DECIMAL')) && precision !== null && precision !== undefined) {
    return scale !== null && scale !== undefined && Number(scale) !== 0 ? `${base}(${precision},${scale})` : `${base}(${precision})`
  }
  if ((upper.includes('CHAR') || upper.includes('RAW')) && length !== null && length !== undefined) {
    return `${base}(${length})`
  }
  return base
}

/**
 * @param {object} options
 * @param {any} options.driver - oracledb or dmdb module
 * @param {string} options.label - Data source name used in errors.
 * @param {(config: object) => string} options.connectionString
 * @param {Set<string>} options.system - System accounts filed apart from the user's own.
 */
export function createOracleFamily({ driver, label, connectionString, system }) {
  const arrayFormat = driver.OUT_FORMAT_ARRAY

  /**
   * @param {{ host: string, port: number, user: string, password: string, service?: string }} config
   */
  return {
    async open(config) {
      let connection
      try {
        connection = await driver.getConnection({
          user: config.user,
          password: config.password,
          connectString: connectionString(config),
          // Milliseconds a single round trip may take; a locked statement
          // fails instead of holding an agent tool call open.
          callTimeout: 60_000,
        })
      } catch (error) {
        throw explain(error, label)
      }

      const run = (sql, binds = [], extra = {}) => connection.execute(sql, binds, {
        outFormat: arrayFormat,
        autoCommit: true,
        maxRows: 0,
        ...extra,
      })

      const listView = async () => {
        try {
          const result = await run(
            `SELECT DISTINCT owner FROM all_objects WHERE object_type IN ('TABLE', 'VIEW') ORDER BY owner`,
          )
          return result.rows.map((row) => String(row[0]))
        } catch {
          const result = await run('SELECT username FROM all_users ORDER BY username')
          return result.rows.map((row) => String(row[0]))
        }
      }

      const adapter = {
        async ping() {
          await run('SELECT 1 FROM dual')
          let version = ''
          try {
            const result = await run('SELECT banner FROM v$version WHERE ROWNUM = 1')
            version = String(result.rows[0]?.[0] ?? '')
          } catch {
            // A normal account often may not read v$version; the login already succeeded.
          }
          return { version, user: config.user }
        },
        async databases() {
          const owners = await listView()
          return owners
            .filter((name) => name !== '')
            .map((name) => ({ name, system: system.has(name.toUpperCase()) }))
            .sort((left, right) => {
              if (left.system !== right.system) return left.system ? 1 : -1
              return left.name.localeCompare(right.name)
            })
        },
        async tables(database) {
          const result = await run(
            `SELECT object_name, object_type
               FROM all_objects
              WHERE owner = :owner AND object_type IN ('TABLE', 'VIEW')
              ORDER BY object_name`,
            { owner: database },
          )
          return result.rows
            .map((row) => ({ name: String(row[0]), type: row[1] === 'VIEW' ? 'view' : 'table' }))
            .filter((table) => table.name !== '')
        },
        async describe(database, table) {
          const columnsResult = await run(
            `SELECT c.column_name, c.data_type, c.data_length, c.data_precision, c.data_scale,
                    c.nullable, c.data_default, c.column_id, cc.comments
               FROM all_tab_columns c
               LEFT JOIN all_col_comments cc
                 ON cc.owner = c.owner AND cc.table_name = c.table_name AND cc.column_name = c.column_name
              WHERE c.owner = :owner AND c.table_name = :table
              ORDER BY c.column_id`,
            { owner: database, table },
          )
          const primaryResult = await run(
            `SELECT cc.column_name
               FROM all_constraints c
               JOIN all_cons_columns cc
                 ON c.owner = cc.owner AND c.constraint_name = cc.constraint_name
              WHERE c.owner = :owner AND c.table_name = :table AND c.constraint_type = 'P'
              ORDER BY cc.position`,
            { owner: database, table },
          )
          const indexResult = await run(
            `SELECT i.index_name, i.uniqueness, ic.column_name, ic.column_position
               FROM all_indexes i
               JOIN all_ind_columns ic
                 ON ic.index_owner = i.owner AND ic.index_name = i.index_name
              WHERE i.table_owner = :owner AND i.table_name = :table
              ORDER BY i.index_name, ic.column_position`,
            { owner: database, table },
          )
          const primaryColumns = new Set(primaryResult.rows.map((row) => String(row[0])))
          const indexes = new Map()
          for (const row of indexResult.rows) {
            const name = String(row[0] ?? '')
            const column = String(row[2] ?? '')
            const existing = indexes.get(name)
            if (existing === undefined) {
              indexes.set(name, { name, unique: row[1] === 'UNIQUE', type: '', columns: column === '' ? [] : [column] })
            } else if (column !== '') {
              existing.columns.push(column)
            }
          }
          let ddl = ''
          try {
            const result = await run(
              `SELECT DBMS_METADATA.GET_DDL('TABLE', :table, :owner) AS ddl FROM dual`,
              { owner: database, table },
            )
            ddl = (await readable(result.rows[0]?.[0])) ?? ''
          } catch {
            // DBMS_METADATA is optional; the columns and indexes still describe the table.
          }
          return {
            name: table,
            columns: columnsResult.rows.map((row) => ({
              name: String(row[0]),
              type: typeOf(row),
              collation: null,
              nullable: row[5] === 'Y' || row[5] === 'YES',
              key: primaryColumns.has(String(row[0])) ? 'PRI' : '',
              defaultValue: row[6] === null || row[6] === undefined ? null : String(row[6]).trim(),
              extra: '',
              comment: row[8] === null || row[8] === undefined ? '' : String(row[8]),
            })),
            indexes: [...indexes.values()],
            ddl,
          }
        },
        async query(sql, options = {}) {
          const owner = typeof options.database === 'string' ? options.database.trim() : ''
          const limit = Number.isInteger(options.limit) && options.limit > 0 ? options.limit : 200
          if (owner !== '') {
            await run(`ALTER SESSION SET CURRENT_SCHEMA = "${owner.replace(/"/g, '""')}"`, [], { autoCommit: true })
          }
          const result = await run(sql, [], { autoCommit: true, maxRows: limit + 1 })
          const metaData = Array.isArray(result.metaData) ? result.metaData : []
          if (metaData.length === 0) {
            return { columns: [], rows: [], rowCount: 0, truncated: false, affectedRows: result.rowsAffected ?? 0 }
          }
          const all = await Promise.all(result.rows.map((row) => Promise.all(row.map(readable))))
          const truncated = all.length > limit
          return {
            columns: metaData.map((field) => field.name),
            rows: truncated ? all.slice(0, limit) : all,
            rowCount: all.length,
            truncated,
          }
        },
        async close() {
          await connection.close().catch(() => {})
        },
      }
      return adapter
    },
  }
}
