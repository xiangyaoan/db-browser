/**
 * Data-source registry of the database browser.
 *
 * Each driver is loaded lazily, so a missing optional dependency disables only
 * that data source and never stops the plugin from starting. A driver module
 * exports one `open(config)` returning the adapter contract used by the Host:
 *
 *   ping()                       -> { version, user }
 *   databases()                  -> [{ name, system }]
 *   tables(database)             -> [{ name, type }]
 *   describe(database, table)    -> { name, columns, indexes, ddl }
 *   query(sql, { database, limit }) -> { columns, rows, rowCount, truncated, affectedRows? }
 *   close()
 */

/**
 * @typedef {{ name: string, default: string, required: boolean, labelKey: string }} ExtraField
 * @typedef {{ label: string, defaultPort: number, extra: ExtraField[], open: () => Promise<any> }} DriverSpec
 */

/** Data sources this build can open, in the order the page offers them. */
export const DRIVERS = {
  mysql: {
    label: 'MySQL',
    defaultPort: 3306,
    extra: [],
    open: () => import('./mysql.js'),
  },
  postgres: {
    label: 'PostgreSQL',
    defaultPort: 5432,
    extra: [{ name: 'database', default: 'postgres', required: false, labelKey: 'formInitialDatabase' }],
    open: () => import('./postgres.js'),
  },
  oracle: {
    label: 'Oracle',
    defaultPort: 1521,
    extra: [{ name: 'service', default: '', required: true, labelKey: 'formService' }],
    open: () => import('./oracle.js'),
  },
  dm: {
    label: '达梦 DM',
    defaultPort: 5236,
    extra: [],
    open: () => import('./dm.js'),
  },
  mssql: {
    label: 'SQL Server',
    defaultPort: 1433,
    extra: [
      { name: 'database', default: 'master', required: false, labelKey: 'formInitialDatabase' },
      // Not shown in the page form; a profile may set 'false' to opt out.
      { name: 'encrypt', default: 'true', required: false, labelKey: '' },
    ],
    open: () => import('./mssql.js'),
  },
}

/**
 * Open one data source.
 * @param {Record<string, unknown>} config - Normalized connection settings with `type`.
 */
export async function openAdapter(config) {
  const type = String(config.type ?? '')
  const spec = DRIVERS[type]
  if (spec === undefined) throw new Error(`unsupported data source: ${type}`)
  let module
  try {
    module = await spec.open()
  } catch (error) {
    throw new Error(`${spec.label} 驱动不可用：${error instanceof Error ? error.message : String(error)}`)
  }
  return module.open(config)
}
