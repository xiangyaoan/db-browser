/** Shared cell and identifier helpers for every data-source adapter. */

/**
 * Turn one driver value into the string-or-null cell the page and tools show.
 * @param {unknown} value
 */
export function cell(value) {
  if (value === null || value === undefined) return null
  if (Buffer.isBuffer(value)) {
    const head = value.subarray(0, 32).toString('hex')
    return value.length > 32 ? `0x${head}…(${value.length}B)` : `0x${head}`
  }
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? String(value) : value.toISOString()
  if (typeof value === 'object') {
    try { return JSON.stringify(value) } catch { return String(value) }
  }
  return String(value)
}

/** `"name"` for PostgreSQL, Oracle and DM. */
export function quoteDouble(name) {
  return `"${String(name).replace(/"/g, '""')}"`
}

/** `[name]` for SQL Server. */
export function quoteBracket(name) {
  return `[${String(name).replace(/]/g, ']]')}]`
}

/** Throw a readable error instead of a driver-specific internal message. */
export function explain(error, label) {
  if (error instanceof Error) return new Error(`${label}: ${error.message}`)
  return new Error(`${label}: ${String(error)}`)
}
