/**
 * MySQL / MariaDB adapter over the bundled wire-protocol client.
 */

import { connect, query, quoteIdentifier } from './mysql-wire.js'
import { cell } from './common.js'

const SYSTEM = new Set(['information_schema', 'mysql', 'performance_schema', 'sys'])

function mapColumns(rows) {
  return rows.map((row) => ({
    name: row[0] ?? '',
    type: row[1] ?? '',
    collation: row[2] ?? null,
    nullable: row[3] === 'YES',
    key: row[4] ?? '',
    defaultValue: row[5] === null || row[5] === undefined ? null : String(row[5]),
    extra: row[6] ?? '',
    comment: row[8] ?? '',
  }))
}

function mapIndexes(rows) {
  const byName = new Map()
  for (const row of rows) {
    const name = row[2] ?? ''
    const column = row[4] ?? ''
    const current = byName.get(name)
    if (current === undefined) {
      byName.set(name, {
        name,
        unique: row[1] === '0',
        type: row[10] ?? '',
        columns: column.length > 0 ? [column] : [],
      })
    } else if (column.length > 0) {
      current.columns.push(column)
    }
  }
  return [...byName.values()]
}

/**
 * @param {{ host: string, port: number, user: string, password: string }} config
 */
export async function open(config) {
  const connection = await connect(config)
  return {
    async ping() {
      const result = await query(connection, 'SELECT VERSION(), CURRENT_USER()')
      const row = result.rows[0] ?? []
      return { version: row[0] ?? '', user: row[1] ?? '' }
    },
    async databases() {
      const result = await query(connection, 'SHOW DATABASES')
      return result.rows
        .map((row) => String(row[0] ?? ''))
        .filter((name) => name !== '')
        .map((name) => ({ name, system: SYSTEM.has(name.toLowerCase()) }))
        .sort((left, right) => {
          if (left.system !== right.system) return left.system ? 1 : -1
          return left.name.localeCompare(right.name)
        })
    },
    async tables(database) {
      const result = await query(connection, `SHOW FULL TABLES FROM ${quoteIdentifier(database)}`)
      return result.rows
        .map((row) => ({
          name: row[0] ?? '',
          type: row[1] === 'VIEW' ? 'view' : 'table',
        }))
        .filter((table) => table.name !== '')
    },
    async describe(database, table) {
      const target = `${quoteIdentifier(database)}.${quoteIdentifier(table)}`
      const columns = await query(connection, `SHOW FULL COLUMNS FROM ${target}`)
      const indexes = await query(connection, `SHOW INDEX FROM ${target}`)
      const create = await query(connection, `SHOW CREATE TABLE ${target}`)
      const row = create.rows[0]
      return {
        name: table,
        columns: mapColumns(columns.rows),
        indexes: mapIndexes(indexes.rows),
        ddl: row === undefined ? '' : String(row[1] ?? ''),
      }
    },
    async query(sql, options = {}) {
      const database = typeof options.database === 'string' ? options.database.trim() : ''
      const limit = Number.isInteger(options.limit) && options.limit > 0 ? options.limit : 200
      if (database !== '') await query(connection, `USE ${quoteIdentifier(database)}`)
      const result = await query(connection, sql)
      if (result.columns.length === 0) {
        return { columns: [], rows: [], rowCount: 0, truncated: false, affectedRows: result.affectedRows ?? 0 }
      }
      const truncated = result.rows.length > limit
      const rows = truncated ? result.rows.slice(0, limit) : result.rows
      return {
        columns: result.columns.map((column) => column.name),
        rows: rows.map((row) => row.map(cell)),
        rowCount: result.rows.length,
        truncated,
      }
    },
    async close() {
      connection.close()
    },
  }
}
