/**
 * Credential storage for the database browser.
 *
 * Connection passwords never live in `connections.json` or the page's
 * localStorage. Each shared connection that has a password is stored as one
 * DSH credential record keyed `<scope>/<connection-id>`; the catalog file
 * keeps everything else. Records are addressed with the `dsh-db-browser`
 * scope, which is the lowercase form of this package's short name.
 */

/** Credential record scope: a lowercase hyphenated identifier. */
const SCOPE = 'dsh-db-browser'

/** A credential key segment must match this pattern to be addressable. */
const SEGMENT = /^[a-z][a-z0-9-]*$/

/**
 * Whether a connection id can address a credential record. Ids minted by the
 * page are random lowercase strings; a legacy id such as `legacy` also
 * qualifies. Anything else means the record can never be stored or read.
 */
export function keySegment(id) {
  return typeof id === 'string' && SEGMENT.test(id)
}

/**
 * Build the raw `<scope>/<id>` key for one connection. The credentials
 * service brands it; we only need the joined form because the service accepts
 * a plain string for record operations.
 */
export function recordKey(id) {
  return `${SCOPE}/${id}`
}

/**
 * Read the stored password for one connection.
 * @returns {Promise<string>} the password, or '' when none is stored.
 */
export async function readPassword(credentials, id) {
  if (credentials === undefined || !keySegment(id)) return ''
  try {
    const record = await credentials.readRecord(recordKey(id))
    if (record === undefined || record.kind !== 'grant') return ''
    const payload = /** @type {any} */ (record.payload)
    return typeof payload?.password === 'string' ? payload.password : ''
  } catch {
    return ''
  }
}

/**
 * Store, replace, or remove the password for one connection. An empty
 * password deletes the record so no stale secret survives an edit.
 */
export async function writePassword(credentials, id, password) {
  if (credentials === undefined || !keySegment(id)) return
  const key = recordKey(id)
  if (typeof password !== 'string' || password === '') {
    await credentials.deleteRecord(key).catch(() => {})
    return
  }
  await credentials.modifyRecord(key, async () => ({ kind: 'grant', payload: { password } }))
}

/**
 * Merge stored passwords into catalog entries. Entries are matched by id.
 * @param {Array<object>} entries - catalog entries without passwords.
 * @returns {Promise<Array<object>>} the same entries with `password` filled.
 */
export async function withPasswords(credentials, entries) {
  if (credentials === undefined) return entries.map((entry) => ({ ...entry, password: '' }))
  return Promise.all(entries.map(async (entry) => ({ ...entry, password: await readPassword(credentials, entry.id) })))
}

/**
 * Strip passwords from catalog entries so they can be written to disk.
 * @returns {{ entries: Array<object>, passwords: Map<string, string> }}
 */
export function splitPasswords(entries) {
  const stripped = []
  const passwords = new Map()
  for (const entry of entries) {
    const { password, ...rest } = entry
    stripped.push(rest)
    if (typeof password === 'string' && password !== '') passwords.set(entry.id, password)
  }
  return { entries: stripped, passwords }
}

/**
 * Persist every password in the map and remove records for connections that
 * no longer exist. Ids the service cannot address are skipped.
 */
export async function syncPasswords(credentials, entries) {
  if (credentials === undefined) return
  const { passwords } = splitPasswords(entries)
  for (const [id, password] of passwords) await writePassword(credentials, id, password)
  try {
    const existing = await credentials.listRecords()
    for (const record of existing) {
      if (!String(record.key).startsWith(`${SCOPE}/`)) continue
      const id = String(record.key).slice(SCOPE.length + 1)
      if (!passwords.has(id)) await credentials.deleteRecord(record.key).catch(() => {})
    }
  } catch {
    // Enumeration is optional; a store without it keeps orphan records.
  }
}
