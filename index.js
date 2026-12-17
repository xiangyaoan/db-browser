/**
 * Host half of the database browser.
 *
 * The page (or several pages) owns the saved connection profiles; the last
 * shared set it sends with any request is mirrored to
 * `$DSH_HOME/db-browser/connections.json`, owner-readable only. The same JSON
 * endpoint serves the page (ping / databases / tables / table), and three model
 * tools (`db_connections`, `db_schema`, `db_query`) act on that shared set:
 * one connection is used directly, several force the caller to name one.
 */

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { DRIVERS, openAdapter } from './drivers/index.js'
import { readPassword, syncPasswords, withPasswords } from './credentials.js'

/** Path the page posts its one JSON operation to. */
const ROUTE_PATH = '/dsh-plugin-db-browser/api'

/** Largest accepted request body; the shared catalog travels with each request. */
const BODY_LIMIT = 128 * 1024

/** Longest accepted identifier (MySQL 64, Oracle 128, SQL Server 128). */
const MAX_IDENTIFIER = 128

/** Largest result set one tool call returns to the model. */
const MAX_TOOL_ROWS = 200

/** Default row budget when a call names none. */
const DEFAULT_TOOL_ROWS = 200

const DSH_HOME = process.env.DSH_HOME ?? path.join(os.homedir(), '.dsh')

/** Shared connections, mirrored from the page. */
const CONNECTIONS_PATH = path.join(DSH_HOME, 'db-browser', 'connections.json')

/** Previous single-connection file written by version 2 of this plugin. */
const LEGACY_SAVED_PATH = path.join(DSH_HOME, 'db-browser', 'connection.json')

/** File written by the original MySQL-only plugin. */
const LEGACY_MYSQL_PATH = path.join(DSH_HOME, 'mysql-browser', 'connection.json')

/** Signature of the last catalog written, so an unchanged set is not rewritten. */
let catalogSignature = null

/**
 * The endpoint requires the page's authenticated Peer; the tools need the
 * registry. `credentials` is a hard dependency: without a store there is
 * nowhere to keep passwords, and this plugin must not run in that mode.
 */
export const inject = ['webServer', 'tools', 'credentials']

/** The credential store, set in `apply` from the injected service. */
let credentialStore

function requireText(value, field) {
  if (typeof value !== 'string' || value.trim().length === 0) throw new Error(`${field} is required`)
  return value.trim()
}

/**
 * Validate the page-supplied connection settings.
 * @param {unknown} input
 */
function normalizeConnection(input) {
  if (typeof input !== 'object' || input === null) throw new Error('connection is required')
  const source = /** @type {Record<string, unknown>} */ (input)
  const typeText = typeof source.type === 'string' ? source.type.trim().toLowerCase() : ''
  const type = typeText === '' ? 'mysql' : typeText
  const spec = DRIVERS[type]
  if (spec === undefined) throw new Error(`unsupported data source: ${type}`)
  const host = requireText(source.host, 'host')
  if (/[\s/]/.test(host)) throw new Error('host is invalid')
  const port = typeof source.port === 'string' ? Number(source.port) : source.port
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('port must be between 1 and 65535')
  const user = requireText(source.user, 'user')
  const password = typeof source.password === 'string' ? source.password : ''
  const config = { type, host, port, user, password }
  for (const field of spec.extra) {
    const value = typeof source[field.name] === 'string' ? source[field.name].trim() : ''
    if (field.required && value === '') throw new Error(`${field.name} is required for ${spec.label}`)
    config[field.name] = value === '' ? field.default : value
  }
  return config
}

/**
 * Validate one catalog entry and keep the fields the tools need to name it.
 * @param {unknown} input
 */
function normalizeCatalogEntry(input) {
  if (typeof input !== 'object' || input === null) return null
  const source = /** @type {Record<string, unknown>} */ (input)
  try {
    const config = normalizeConnection(source)
    const idText = typeof source.id === 'string' && source.id.trim() !== '' ? source.id.trim() : ''
    const id = idText !== '' ? idText : `${config.type}:${config.host}:${config.port}`
    const nameText = typeof source.name === 'string' ? source.name.trim() : ''
    const name = nameText !== '' ? nameText.slice(0, 100) : `${DRIVERS[config.type].label} ${config.host}:${config.port}`
    const database = typeof source.database === 'string' ? source.database : ''
    // Writing is opt-in per connection: a catalog entry must say `writable: true`.
    const writable = source.writable === true
    return { ...config, id, name, database, writable }
  } catch {
    return null
  }
}

/**
 * Whether one SQL statement only reads. Comments and whitespace are skipped so
 * a write hidden behind a comment cannot pass as a read.
 * @param {string} sql
 */
export function isReadOnlySql(sql) {
  // Strip block comments, line comments and MySQL "#" comments so a write
  // hidden behind them cannot pass as a read. The block-comment opener is
  // built from pieces so this source line never opens a comment itself.
  const blockOpen = '/' + '*'
  const blockClose = '*' + '/'
  const text = String(sql)
    .split(blockOpen)
    .map((part, index) => (index === 0 ? part : part.slice(part.indexOf(blockClose) + 2)))
    .join(' ')
    .replace(/--[^\n]*/g, ' ')
    .replace(/#[^\n]*/g, ' ')
    .trim()
    .toUpperCase()
  if (text === '') return false
  const writeWord = /\b(INSERT|UPDATE|DELETE|MERGE|CREATE|ALTER|DROP|TRUNCATE|GRANT|REVOKE|CALL|EXEC(?:UTE)?)\b/
  if (/^WITH\b/.test(text)) return !writeWord.test(text.slice(5, 200))
  return /^(SELECT|SHOW|EXPLAIN|DESC(?:RIBE)?)\b/.test(text)
}

/**
 * Normalize the shared catalog the page sent, dropping unusable entries.
 * @param {unknown} input
 */
function normalizeCatalog(input) {
  if (!Array.isArray(input)) return []
  const entries = []
  for (const item of input) {
    const entry = normalizeCatalogEntry(item)
    if (entry !== null) entries.push(entry)
  }
  return entries
}

/**
 * Mirror the shared connections to disk, owner-readable only, replacing the file
 * atomically. An unchanged catalog is not rewritten. Passwords never enter the
 * file: they are written to the credential store as one record per connection.
 * @param {Array<object>} entries
 */
function syncCatalog(entries) {
  // Without a credential store there is nowhere to put passwords, so the file
  // keeps them; with one, they live only in the store.
  const safe = credentialStore === undefined
    ? entries
    : entries.map(({ password: _password, ...rest }) => rest)
  const json = JSON.stringify(safe)
  if (json === catalogSignature) return
  catalogSignature = json
  try {
    fs.mkdirSync(path.dirname(CONNECTIONS_PATH), { recursive: true })
    const temporary = `${CONNECTIONS_PATH}.tmp`
    fs.writeFileSync(temporary, json, { encoding: 'utf8', mode: 0o600 })
    fs.renameSync(temporary, CONNECTIONS_PATH)
  } catch {
    // A read-only home keeps the tools working for this process; only the
    // restart case is lost.
  }
}

/**
 * Read the shared connections and merge their stored passwords. Falls back to
 * the single-connection files of the earlier plugin versions while those still
 * exist and no catalog was saved yet; a legacy file that still carries a
 * password is migrated into the credential store on first read.
 */
async function readConnections() {
  let fromFile = []
  try {
    const parsed = JSON.parse(fs.readFileSync(CONNECTIONS_PATH, 'utf8'))
    if (Array.isArray(parsed)) {
      fromFile = []
      for (const item of parsed) {
        const entry = normalizeCatalogEntry(item)
        if (entry !== null) fromFile.push(entry)
      }
    }
  } catch {
    // Missing or malformed; try the legacy files below.
  }
  if (fromFile.length === 0) {
    for (const file of [LEGACY_SAVED_PATH, LEGACY_MYSQL_PATH]) {
      try {
        const value = JSON.parse(fs.readFileSync(file, 'utf8'))
        const config = normalizeConnection(value)
        const database = typeof value.database === 'string' ? value.database : ''
        fromFile = [{
          ...config,
          id: 'legacy',
          name: `${DRIVERS[config.type].label} ${config.host}:${config.port}`,
          database,
        }]
        break
      } catch {
        // Try the next location.
      }
    }
  }
  const hasPlaintext = fromFile.some((entry) => typeof entry.password === 'string' && entry.password !== '')
  if (credentialStore === undefined) {
    // No credential store in this composition: keep the file as it is so a
    // later composition that provides one can still migrate it. Stripping
    // here would destroy passwords with nowhere to put them.
    return fromFile
  }
  const entries = await withPasswords(credentialStore, fromFile)
  // Migrate plaintext passwords an earlier version left in the file, but only
  // once every one of them is confirmed present in the store.
  if (hasPlaintext) {
    const allStored = entries.every((entry, index) =>
      fromFile[index].password === '' || entry.password === fromFile[index].password)
    if (allStored) {
      catalogSignature = null
      syncCatalog(entries)
      await syncPasswords(credentialStore, entries)
    }
  }
  return entries
}

/** One connection shown to the model, without its password. */
function publicConnection(entry) {
  return {
    id: entry.id,
    name: entry.name,
    type: entry.type,
    host: entry.host,
    port: entry.port,
    database: entry.database,
  }
}

/** One connection named in an error message. */
function describeEntry(entry) {
  const database = entry.database === '' ? '' : `，库/模式 ${entry.database}`
  return `「${entry.name}」(id ${entry.id}，${DRIVERS[entry.type].label}，${entry.host}:${entry.port}${database})`
}

/** Every shared connection listed in one sentence. */
function describeAll(entries) {
  return entries.map(describeEntry).join('；')
}

/**
 * Resolve which shared connection a tool call acts on.
 *
 * With exactly one shared connection, no argument is needed. With several, the
 * caller must name one (id, alias, database/schema, or host); an omitted name
 * lists the candidates so the model can ask the user instead of guessing.
 * @param {unknown} query - The `connection` argument of a tool call.
 */
async function resolveConnection(query) {
  const entries = await readConnections()
  if (entries.length === 0) {
    throw new Error('还没有共享给 AI 的数据库连接：请在「数据库浏览器」页保存连接并勾选「允许 AI 工具使用此连接」。')
  }
  const text = typeof query === 'string' ? query.trim() : ''
  if (text === '') {
    if (entries.length === 1) return entries[0]
    throw new Error(
      `当前有 ${entries.length} 个可用连接：${describeAll(entries)}。请先询问用户要使用哪一个，再把 connection 参数设为对应的 id、别名或库名。`,
    )
  }
  const needle = text.toLowerCase()
  const exact = entries.filter((entry) =>
    entry.id.toLowerCase() === needle
    || entry.name.toLowerCase() === needle
    || entry.database.toLowerCase() === needle)
  if (exact.length === 1) return exact[0]
  const partial = entries.filter((entry) =>
    entry.id.toLowerCase().includes(needle)
    || entry.name.toLowerCase().includes(needle)
    || entry.database.toLowerCase().includes(needle)
    || entry.host.toLowerCase().includes(needle))
  if (partial.length === 1) return partial[0]
  if (partial.length === 0) {
    throw new Error(`没有与「${text}」匹配的已保存连接。可用连接：${describeAll(entries)}`)
  }
  throw new Error(
    `「${text}」匹配到多个连接：${describeAll(partial)}。请询问用户要使用哪一个，并用完整的别名或 id 重试。`,
  )
}

/** Read and parse the JSON request body. */
async function readJson(request) {
  const chunks = []
  let size = 0
  for await (const chunk of request) {
    size += chunk.length
    if (size > BODY_LIMIT) throw new Error('request body is too large')
    chunks.push(chunk)
  }
  const text = Buffer.concat(chunks).toString('utf8')
  if (text.trim().length === 0) throw new Error('request body is empty')
  const value = JSON.parse(text)
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('request body must be a JSON object')
  }
  return value
}

/** Perform one requested page operation and return the response payload. */
async function runOperation(body) {
  const action = body.action
  // The page pushes its shared set without needing a live connection; the
  // handler mirrors the catalog and answers OK.
  if (action === 'catalog') return { ok: true }
  if (action !== 'ping' && action !== 'databases' && action !== 'tables' && action !== 'table') {
    throw new Error('unsupported action')
  }
  const config = normalizeConnection(body.connection)
  // After a page reload the browser no longer holds the password; the
  // credential store does. An explicit password in the request still wins.
  if (config.password === '') {
    const id = typeof body.connection?.id === 'string' ? body.connection.id : ''
    config.password = await readStoredPassword(id)
  }
  const adapter = await openAdapter(config)
  try {
    if (action === 'ping') return { ok: true, server: await adapter.ping() }
    if (action === 'databases') return { ok: true, databases: await adapter.databases() }
    const database = requireText(body.database, 'database')
    if (database.length > MAX_IDENTIFIER) throw new Error('database is invalid')
    if (action === 'tables') return { ok: true, tables: await adapter.tables(database) }
    const table = requireText(body.table, 'table')
    if (table.length > MAX_IDENTIFIER) throw new Error('table is invalid')
    return { ok: true, table: await adapter.describe(database, table) }
  } finally {
    await adapter.close().catch(() => {})
  }
}

/** Read one stored password by connection id; '' when none or unaddressable. */
async function readStoredPassword(id) {
  return readPassword(credentialStore, id)
}

/** Write one JSON response. */
function send(response, status, payload) {
  const text = JSON.stringify(payload)
  response.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(text),
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
  })
  response.end(text)
}

/** Describe one failure for the page without leaking anything but its reason. */
function describeFailure(error) {
  if (error instanceof Error) {
    const code = /** @type {{ code?: unknown }} */ (error).code
    return { message: error.message, ...(typeof code === 'string' ? { code } : {}) }
  }
  return { message: String(error) }
}

/** Render any tool value as one JSON text block. */
function renderJson(_args, value) {
  return [{ type: 'text', text: JSON.stringify(value, null, 2) }]
}

/** Output declaration shared by the tools: one JSON object, shown as text. */
const TEXT_OUTPUT = { schema: { type: 'object' }, render: renderJson }

/** Keep a requested row budget inside the range one tool call may return. */
function clampRowLimit(value) {
  if (value === undefined || value === null) return DEFAULT_TOOL_ROWS
  const limit = Number(value)
  if (!Number.isInteger(limit) || limit < 1) return DEFAULT_TOOL_ROWS
  return Math.min(limit, MAX_TOOL_ROWS)
}

/** The connection argument shared by the two data tools. */
const CONNECTION_PARAMETER = {
  type: 'string',
  description: 'Saved connection to use: its id, alias, or database/schema name (a host substring also matches). Omit it only when exactly one connection is shared; when several exist, ask the user which one and pass their answer here.',
}

/** List the shared connections so the model can choose one. */
const CONNECTIONS_TOOL = {
  name: 'db_connections',
  description: 'List the database connections the user shared with the agent from the Database browser page: id, alias, data source type, host, port and last database/schema. Use it when you do not know which connections exist; pass one of them as the connection argument of db_schema or db_query.',
  parameters: { type: 'object', additionalProperties: false, properties: {} },
  output: TEXT_OUTPUT,
  async execute() {
    return { connections: (await readConnections()).map(publicConnection) }
  },
}

/** Run one statement on the chosen data source. */
const QUERY_TOOL = {
  name: 'db_query',
  description: 'Run one SQL statement on a data source the user shared in the Database browser page and return its result. A result set returns its columns in order plus up to maxRows rows as strings; a statement that changes data returns its affected row count. By default a connection is read-only and only SELECT/SHOW/EXPLAIN/DESCRIBE statements run; INSERT, UPDATE, DELETE and DDL are refused until the user marks the connection writable in the Database browser page, after which they take effect immediately. Supported sources: MySQL, PostgreSQL, Oracle, DM, SQL Server. When several connections exist and the user has not named one, list them with db_connections and ask which to use instead of guessing.',
  parameters: {
    type: 'object',
    additionalProperties: false,
    properties: {
      sql: {
        type: 'string',
        description: 'One SQL statement in the connected data source\'s dialect. Quote awkward identifiers with the dialect\'s quotes.',
      },
      connection: CONNECTION_PARAMETER,
      database: {
        type: 'string',
        description: 'Database to run in (MySQL, PostgreSQL, SQL Server), or schema/owner (Oracle, DM); defaults to the one that connection last opened.',
      },
      maxRows: {
        type: 'integer',
        description: `Rows returned for a result set, from 1 to ${MAX_TOOL_ROWS}; defaults to ${DEFAULT_TOOL_ROWS}.`,
      },
    },
    required: ['sql'],
  },
  output: TEXT_OUTPUT,
  async execute(args) {
    const connection = await resolveConnection(args.connection)
    const sql = requireText(args.sql, 'sql')
    if (connection.writable !== true && !isReadOnlySql(sql)) {
      throw new Error(
        `连接「${connection.name}」当前为只读：只允许 SELECT/SHOW/EXPLAIN/DESCRIBE 查询。`
        + '如需执行写入或 DDL，请在「数据库浏览器」页把该连接设为允许写入后再试。',
      )
    }
    const named = typeof args.database === 'string' ? args.database.trim() : ''
    const database = named === '' ? String(connection.database ?? '') : named
    if (database.length > MAX_IDENTIFIER) throw new Error('database is invalid')
    const adapter = await openAdapter(connection)
    try {
      const result = await adapter.query(sql, { database, limit: clampRowLimit(args.maxRows) })
      return { connection: publicConnection(connection), database, ...result }
    } finally {
      await adapter.close().catch(() => {})
    }
  },
}

/** Read databases, tables, and one table's structure. */
const SCHEMA_TOOL = {
  name: 'db_schema',
  description: 'Read the structure of a data source the user shared in the Database browser page without writing a query: with no database it lists the databases (MySQL, PostgreSQL, SQL Server) or schemas (Oracle, DM) the account may use, with database it lists that database\'s tables and views, and with database and table it returns that table\'s columns, indexes and structure. When several connections exist and the user has not named one, list them with db_connections and ask which to use instead of guessing.',
  parameters: {
    type: 'object',
    additionalProperties: false,
    properties: {
      connection: CONNECTION_PARAMETER,
      database: {
        type: 'string',
        description: 'Database to inspect, or schema/owner on Oracle and DM; omit it to list the databases or schemas.',
      },
      table: {
        type: 'string',
        description: 'Table or view to describe; requires database. On PostgreSQL and SQL Server use schema.table when the table is outside public/dbo.',
      },
    },
  },
  output: TEXT_OUTPUT,
  async execute(args) {
    const connection = await resolveConnection(args.connection)
    const database = typeof args.database === 'string' ? args.database.trim() : ''
    const table = typeof args.table === 'string' ? args.table.trim() : ''
    if (table !== '' && database === '') throw new Error('table needs database')
    if (database.length > MAX_IDENTIFIER || table.length > MAX_IDENTIFIER) throw new Error('identifier is invalid')
    const adapter = await openAdapter(connection)
    try {
      const named = publicConnection(connection)
      if (database === '') return { connection: named, databases: await adapter.databases() }
      if (table === '') return { connection: named, database, tables: await adapter.tables(database) }
      return { connection: named, database, table: await adapter.describe(database, table) }
    } finally {
      await adapter.close().catch(() => {})
    }
  },
}

/**
 * Register the package's HTTP endpoint and model tools for the lifetime of this plugin.
 * @param {import('@deepseek-ai/cordis').Context} ctx
 */
export function apply(ctx) {
  // `credentials` is declared in `inject`, so the service is present here.
  credentialStore = ctx.credentials
  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    path: ROUTE_PATH,
    auth: 'required',
    handler: async (request, response) => {
      if (request.method !== 'POST') {
        response.writeHead(405, { allow: 'POST', 'cache-control': 'no-store' })
        response.end()
        return
      }
      let body
      try {
        body = await readJson(request)
      } catch (error) {
        send(response, 400, { ok: false, error: describeFailure(error) })
        return
      }
      try {
        const result = await runOperation(body)
        // Every page request carries the shared catalog, so the model tools see
        // exactly what the page currently shares, including deletions.
        if (Array.isArray(body.catalog)) {
          const entries = normalizeCatalog(body.catalog)
          syncCatalog(entries)
          await syncPasswords(credentialStore, entries)
        }
        send(response, 200, result)
      } catch (error) {
        // A refused connection, a server error, or a denied privilege is a
        // normal answer the page shows; the connection is already released.
        send(response, 200, { ok: false, error: describeFailure(error) })
      }
    },
  }), 'db-browser: api route')

  ctx.effect(() => ctx.tools.register(CONNECTIONS_TOOL), 'db-browser: db_connections tool')
  ctx.effect(() => ctx.tools.register(QUERY_TOOL), 'db-browser: db_query tool')
  ctx.effect(() => ctx.tools.register(SCHEMA_TOOL), 'db-browser: db_schema tool')
}
