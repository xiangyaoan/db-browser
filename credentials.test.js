import test from 'node:test'
import assert from 'node:assert/strict'
import { syncPasswords, readPassword, recordKey } from './credentials.js'

/** An in-memory credential store mirroring the seam's record half. */
function fakeStore(initial = {}) {
  const records = new Map(Object.entries(initial))
  return {
    records,
    async readRecord(key) { return records.has(key) ? records.get(key) : undefined },
    async listRecords() { return [...records.keys()].map((key) => ({ key, kind: records.get(key).kind })) },
    async modifyRecord(key, mutate) { const next = await mutate(records.get(key)); if (next !== undefined) records.set(key, next); return next },
    async deleteRecord(key) { records.delete(key) },
  }
}

const KEY = recordKey('c-abc')
const STORED = { kind: 'grant', payload: { password: 's3cret' } }

test('a reload that sends no password keeps the stored one', async () => {
  // Regression: the page re-mounts after a restart with an empty password in
  // memory. Treating that as "cleared" deleted every saved password.
  const store = fakeStore({ [KEY]: STORED })
  await syncPasswords(store, [{ id: 'c-abc', host: 'h', port: 6379 }])
  assert.equal(await readPassword(store, 'c-abc'), 's3cret')
})

test('a password the page sends replaces the stored one', async () => {
  const store = fakeStore({ [KEY]: STORED })
  await syncPasswords(store, [{ id: 'c-abc', password: 'newpass' }])
  assert.equal(await readPassword(store, 'c-abc'), 'newpass')
})

test('password: null clears the stored one', async () => {
  const store = fakeStore({ [KEY]: STORED })
  await syncPasswords(store, [{ id: 'c-abc', password: null }])
  assert.equal(await readPassword(store, 'c-abc'), '')
})

test('a connection removed from the catalog loses its record', async () => {
  const store = fakeStore({ [KEY]: STORED, [recordKey('c-gone')]: STORED })
  await syncPasswords(store, [{ id: 'c-abc' }])
  assert.equal(await readPassword(store, 'c-abc'), 's3cret')
  assert.equal(await readPassword(store, 'c-gone'), '')
})

test('records outside this scope are never touched', async () => {
  const other = 'some-other-plugin/thing'
  const store = fakeStore({ [other]: STORED })
  await syncPasswords(store, [])
  assert.equal(await readPassword(store, other.slice('some-other-plugin/'.length)), '')
  assert.ok(store.records.has(other), 'foreign record must survive')
})
