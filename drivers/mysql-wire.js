/**
 * Minimal MySQL client/server protocol implementation for the Host half.
 *
 * The browser cannot open a raw TCP socket, so the page asks this package's
 * Host half to run read-only structure queries over the classic MySQL
 * protocol. Only what this plugin needs is implemented: handshake v10,
 * `mysql_native_password`, `caching_sha2_password` (fast and RSA full auth)
 * and `sha256_password`, plus `COM_QUERY` with text-protocol result sets.
 * No connection is pooled: one connection serves one request and is closed.
 */

import net from 'node:net'
import crypto from 'node:crypto'

/** Largest payload one protocol packet can carry. */
const MAX_PACKET = 0xffffff

/** Capability flags this client requests / understands. */
const CAPS = {
  longPassword: 0x00000001,
  longFlag: 0x00000004,
  connectWithDb: 0x00000008,
  protocol41: 0x00000200,
  transactions: 0x00002000,
  secureConnection: 0x00008000,
  multiResults: 0x00020000,
  pluginAuth: 0x00080000,
}

/** utf8mb4_general_ci, understood by MySQL 5.5+ and MariaDB. */
const CHARSET_UTF8MB4 = 45

const COMMAND_QUIT = 0x01
const COMMAND_QUERY = 0x03

/** One failed MySQL protocol or server operation. */
export class MysqlError extends Error {
  /**
   * @param {string} message - Human-readable reason.
   * @param {string | number} [code] - Server error code or client-side code.
   */
  constructor(message, code) {
    super(message)
    this.name = 'MysqlError'
    this.code = code
  }
}

function sha1(buffer) {
  return crypto.createHash('sha1').update(buffer).digest()
}

function sha256(buffer) {
  return crypto.createHash('sha256').update(buffer).digest()
}

/** XOR a password hash with a scramble, as both native and SHA-2 schemes do. */
function xorWithScramble(mask, scramble) {
  const out = Buffer.alloc(mask.length)
  for (let index = 0; index < mask.length; index += 1) {
    out[index] = mask[index] ^ scramble[index % scramble.length]
  }
  return out
}

/** `mysql_native_password`: SHA1(pw) XOR SHA1(scramble + SHA1(SHA1(pw))). */
function nativePassword(password, scramble) {
  if (password.length === 0) return Buffer.alloc(0)
  const stage1 = sha1(password)
  return xorWithScramble(stage1, sha1(Buffer.concat([scramble, sha1(stage1)])))
}

/** `caching_sha2_password`: SHA256(pw) XOR SHA256(SHA256(SHA256(pw)) + scramble). */
function sha2Password(password, scramble) {
  if (password.length === 0) return Buffer.alloc(0)
  const stage1 = sha256(password)
  return xorWithScramble(stage1, sha256(Buffer.concat([sha256(stage1), scramble])))
}

/** Encrypt the scrambled password with the server's RSA public key (full auth). */
function rsaEncrypt(pem, password, scramble) {
  const secret = Buffer.isBuffer(password) ? password : Buffer.from(password, 'utf8')
  const plaintext = Buffer.concat([secret, Buffer.from([0])])
  const scrambled = Buffer.alloc(plaintext.length)
  for (let index = 0; index < plaintext.length; index += 1) {
    scrambled[index] = plaintext[index] ^ scramble[index % scramble.length]
  }
  const key = crypto.createPublicKey(pem)
  return crypto.publicEncrypt({ key, padding: crypto.constants.RSA_PKCS1_OAEP_PADDING }, scrambled)
}

/** Build the auth response one plugin expects for the current scramble. */
function authResponse(plugin, password, scramble) {
  switch (plugin) {
    case 'caching_sha2_password':
      return sha2Password(password, scramble)
    case 'mysql_native_password':
      return nativePassword(password, scramble)
    case 'sha256_password':
      // Sent as a key request marker; the server answers with its public key.
      return password.length === 0 ? Buffer.alloc(0) : Buffer.from([0x01])
    default:
      throw new MysqlError(`不支持的 MySQL 认证方式：${plugin}`, 'UNSUPPORTED_AUTH')
  }
}

/** Sequential reader over one packet payload. */
class Reader {
  /** @param {Buffer} buffer - Packet payload. */
  constructor(buffer) {
    this.buffer = buffer
    this.position = 0
  }

  get remaining() {
    return this.buffer.length - this.position
  }

  byte() {
    if (this.remaining < 1) throw new MysqlError('MySQL 协议包被截断', 'PROTOCOL')
    return this.buffer[this.position++]
  }

  skip(count) {
    this.position += count
  }

  lenencInt() {
    const first = this.byte()
    if (first < 0xfb) return first
    if (first === 0xfb) return null
    if (first === 0xfc) {
      const value = this.buffer.readUInt16LE(this.position)
      this.position += 2
      return value
    }
    if (first === 0xfd) {
      const value = this.buffer.readUIntLE(this.position, 3)
      this.position += 3
      return value
    }
    if (first === 0xfe) {
      const value = Number(this.buffer.readBigUInt64LE(this.position))
      this.position += 8
      return value
    }
    throw new MysqlError('MySQL 协议长度前缀无效', 'PROTOCOL')
  }

  string() {
    const length = this.lenencInt()
    if (length === null) return null
    if (this.remaining < length) throw new MysqlError('MySQL 协议字符串被截断', 'PROTOCOL')
    const text = this.buffer.toString('utf8', this.position, this.position + length)
    this.position += length
    return text
  }

  cstring() {
    const end = this.buffer.indexOf(0, this.position)
    if (end < 0) throw new MysqlError('MySQL 协议字符串缺少终止符', 'PROTOCOL')
    const text = this.buffer.toString('utf8', this.position, end)
    this.position = end + 1
    return text
  }
}

/**
 * One TCP exchange with a MySQL server: packet framing, sequence handling and
 * backpressure-free request/response reads.
 */
class Connection {
  /** @param {import('node:net').Socket} socket - Connected socket. */
  constructor(socket) {
    this.socket = socket
    this.buffer = Buffer.alloc(0)
    this.sequence = 0
    this.waiters = []
    this.failure = null
    this.closed = false
    socket.on('data', (chunk) => {
      this.buffer = this.buffer.length === 0 ? chunk : Buffer.concat([this.buffer, chunk])
      this.pump()
    })
    socket.on('error', (error) => { this.fail(error) })
    socket.on('close', () => { this.fail(new MysqlError('MySQL 连接已关闭', 'CONNECTION_CLOSED')) })
    socket.on('timeout', () => {
      this.fail(new MysqlError('MySQL 连接超时', 'TIMEOUT'))
      socket.destroy()
    })
  }

  /** Reject every pending and future read with one failure. */
  fail(error) {
    if (this.failure === null) this.failure = error
    const waiters = this.waiters
    this.waiters = []
    for (const waiter of waiters) waiter.reject(this.failure)
  }

  /** Take one complete wire frame out of the read buffer, if present. */
  takeFrame() {
    if (this.buffer.length < 4) return undefined
    const length = this.buffer.readUIntLE(0, 3)
    if (this.buffer.length < 4 + length) return undefined
    const sequence = this.buffer[3]
    const payload = this.buffer.subarray(4, 4 + length)
    this.buffer = this.buffer.subarray(4 + length)
    this.sequence = (sequence + 1) & 0xff
    return { payload, sequence }
  }

  pump() {
    while (this.waiters.length > 0) {
      const frame = this.takeFrame()
      if (frame === undefined) return
      this.waiters.shift().resolve(frame)
    }
  }

  /** Resolve the next wire frame. */
  nextFrame() {
    const frame = this.takeFrame()
    if (frame !== undefined) return Promise.resolve(frame)
    if (this.failure !== null) return Promise.reject(this.failure)
    return new Promise((resolve, reject) => { this.waiters.push({ resolve, reject }) })
  }

  /** Read one logical packet, joining the frames of a split payload. */
  async readPacket() {
    const chunks = []
    for (;;) {
      const frame = await this.nextFrame()
      chunks.push(frame.payload)
      if (frame.payload.length < MAX_PACKET) break
    }
    return chunks.length === 1 ? chunks[0] : Buffer.concat(chunks)
  }

  /** Write one frame, advancing the shared sequence number. */
  writeFrame(payload) {
    const header = Buffer.alloc(4)
    header.writeUIntLE(payload.length, 0, 3)
    header[3] = this.sequence
    this.sequence = (this.sequence + 1) & 0xff
    this.socket.write(Buffer.concat([header, payload]))
  }

  /** Write one logical packet, splitting payloads the wire cannot carry at once. */
  writePacket(payload) {
    if (payload.length === 0) {
      this.writeFrame(Buffer.alloc(0))
      return
    }
    let offset = 0
    while (offset < payload.length) {
      const end = Math.min(offset + MAX_PACKET, payload.length)
      this.writeFrame(payload.subarray(offset, end))
      offset = end
    }
    if (payload.length % MAX_PACKET === 0) this.writeFrame(Buffer.alloc(0))
  }

  /** Send the orderly COM_QUIT and drop the socket. */
  close() {
    if (this.closed) return
    this.closed = true
    try {
      this.sequence = 0
      this.writeFrame(Buffer.from([COMMAND_QUIT]))
    } catch {
      // A server that already closed the socket needs no quit.
    }
    this.socket.destroy()
  }
}

/** Parse the server handshake (protocol 10). */
function parseHandshake(payload) {
  const reader = new Reader(payload)
  const protocolVersion = reader.byte()
  if (protocolVersion !== 10) {
    throw new MysqlError(`不支持的 MySQL 协议版本：${protocolVersion}`, 'UNSUPPORTED_PROTOCOL')
  }
  const serverVersion = reader.cstring()
  reader.skip(4) // connection id
  const part1 = payload.subarray(reader.position, reader.position + 8)
  reader.skip(8)
  reader.skip(1) // filler
  const capabilitiesLow = payload.readUInt16LE(reader.position)
  reader.skip(2)
  let pluginName = 'mysql_native_password'
  let part2 = Buffer.alloc(0)
  if (reader.remaining > 0) {
    reader.skip(1) // charset
    reader.skip(2) // status flags
    const capabilitiesHigh = payload.readUInt16LE(reader.position)
    reader.skip(2)
    const authLength = reader.byte()
    reader.skip(10) // reserved
    const part2Length = Math.min(reader.remaining, Math.max(13, authLength - 8))
    part2 = payload.subarray(reader.position, reader.position + part2Length)
    reader.skip(part2Length)
    if (reader.remaining > 0) {
      const name = payload.toString('utf8', reader.position).replace(/\0+$/, '')
      if (name.length > 0) pluginName = name
    }
    return {
      serverVersion,
      capabilities: capabilitiesLow | (capabilitiesHigh << 16),
      scramble: Buffer.concat([part1, part2]).subarray(0, 20),
      pluginName,
    }
  }
  return {
    serverVersion,
    capabilities: capabilitiesLow,
    scramble: activeScramble(part1, part2),
    pluginName,
  }
}

/**
 * Keep the 20 scramble bytes of a server challenge, dropping a trailing NUL.
 * @param {Buffer} part1
 * @param {Buffer} part2
 */
function activeScramble(part1, part2) {
  return Buffer.concat([part1, part2]).subarray(0, 20)
}

/** Build the client handshake response. */
function handshakeResponse(config, handshake) {
  const supported = handshake.capabilities
  let flags = CAPS.longPassword | CAPS.longFlag | CAPS.protocol41 | CAPS.transactions
    | CAPS.secureConnection | CAPS.multiResults | CAPS.pluginAuth
  // No default schema is sent: the page works across the databases the account
  // may use, so every statement names its schema itself.
  if (typeof config.database === 'string' && config.database.length > 0) flags |= CAPS.connectWithDb
  flags &= supported | CAPS.protocol41
  const plugin = handshake.pluginName
  const scramble = handshake.scramble
  const response = authResponse(plugin, config.password, scramble)
  const chunks = []
  const fixed = Buffer.alloc(4 + 4 + 1 + 23)
  fixed.writeUInt32LE(flags >>> 0, 0)
  fixed.writeUInt32LE(16 * 1024 * 1024, 4)
  fixed.writeUInt8(CHARSET_UTF8MB4, 8)
  chunks.push(fixed)
  chunks.push(Buffer.from(config.user, 'utf8'), Buffer.from([0]))
  chunks.push(Buffer.from([response.length & 0xff]), response)
  if ((flags & CAPS.connectWithDb) !== 0) chunks.push(Buffer.from(config.database, 'utf8'), Buffer.from([0]))
  if ((flags & CAPS.pluginAuth) !== 0) chunks.push(Buffer.from(plugin, 'utf8'), Buffer.from([0]))
  return { payload: Buffer.concat(chunks), plugin, scramble }
}

/** Parse an ERR packet into a MysqlError. */
function parseError(payload) {
  const code = payload.readUInt16LE(1)
  const hasState = payload.length > 3 && payload[3] === 0x23
  const message = payload.toString('utf8', hasState ? 9 : 3)
  return new MysqlError(message.length > 0 ? message : `MySQL 错误 ${code}`, code)
}

/** Parse an OK packet. */
function parseOk(payload) {
  const reader = new Reader(payload)
  reader.skip(1)
  const affectedRows = reader.lenencInt() ?? 0
  const lastInsertId = reader.lenencInt() ?? 0
  return { affectedRows, lastInsertId }
}

/** Parse one column definition, keeping the metadata the browser shows. */
function parseColumn(payload) {
  const reader = new Reader(payload)
  reader.string() // catalog
  reader.string() // schema
  reader.string() // table
  reader.string() // original table
  const name = reader.string() ?? ''
  reader.string() // original name
  reader.lenencInt() // fixed field length
  reader.skip(2) // charset
  reader.skip(4) // column length
  const type = reader.byte()
  const flags = payload.readUInt16LE(reader.position)
  return { name, type, flags }
}

/** Run one authentication round over an open connection. */
async function authenticate(connection, config, handshake) {
  let plugin = handshake.pluginName
  let scramble = handshake.scramble
  const response = handshakeResponse(config, handshake)
  connection.writePacket(response.payload)
  for (;;) {
    const payload = await connection.readPacket()
    const head = payload[0]
    if (head === 0x00) return parseOk(payload)
    if (head === 0xff) throw parseError(payload)
    if (head === 0xfe) {
      // Auth switch request: new plugin name followed by its challenge.
      const reader = new Reader(payload)
      reader.skip(1)
      plugin = reader.cstring()
      scramble = activeScramble(Buffer.alloc(0), payload.subarray(reader.position))
      if (plugin === 'mysql_native_password' || plugin === 'caching_sha2_password') {
        connection.writePacket(authResponse(plugin, config.password, scramble))
        continue
      }
      if (plugin === 'sha256_password') {
        connection.writePacket(config.password.length === 0 ? Buffer.alloc(0) : Buffer.from([0x01]))
        continue
      }
      throw new MysqlError(`不支持的 MySQL 认证方式：${plugin}`, 'UNSUPPORTED_AUTH')
    }
    if (head === 0x01) {
      const status = payload[1]
      if (plugin === 'caching_sha2_password') {
        if (status === 0x03) continue // fast auth succeeded; the OK packet follows
        if (status === 0x04) {
          connection.writePacket(Buffer.from([0x02])) // request the server public key
          const keyPacket = await connection.readPacket()
          if (keyPacket[0] === 0xff) throw parseError(keyPacket)
          const pem = extractPublicKey(keyPacket)
          connection.writePacket(rsaEncrypt(pem, config.password, scramble))
          continue
        }
      }
      if (plugin === 'sha256_password') {
        const pem = extractPublicKey(payload)
        connection.writePacket(rsaEncrypt(pem, config.password, scramble))
        continue
      }
      throw new MysqlError('MySQL 要求使用加密方式认证，请确认服务器允许非 TLS 连接', 'UNSUPPORTED_AUTH')
    }
    throw new MysqlError('无法识别的 MySQL 认证响应', 'PROTOCOL')
  }
}

/** Read a PEM public key out of an AuthMoreData / key packet. */
function extractPublicKey(payload) {
  const body = payload[0] === 0x01 ? payload.subarray(1) : payload
  const pem = body.toString('utf8').trim()
  if (!pem.includes('BEGIN PUBLIC KEY')) {
    throw new MysqlError('MySQL 服务器未返回可用的 RSA 公钥', 'UNSUPPORTED_AUTH')
  }
  return pem
}

/**
 * Open one connection and finish authentication.
 * @param {{ host: string, port: number, user: string, password: string, database?: string }} config
 * @returns {Promise<Connection>} authenticated connection; the caller closes it.
 */
export function connect(config) {
  return new Promise((resolve, reject) => {
    const socket = net.createConnection({ host: config.host, port: config.port })
    socket.setNoDelay(true)
    socket.setTimeout(20000)
    const connection = new Connection(socket)
    let settled = false
    const abort = (error) => {
      if (settled) return
      settled = true
      connection.fail(error)
      socket.destroy()
      reject(error)
    }
    socket.once('error', abort)
    socket.once('close', () => {
      if (!settled) abort(new MysqlError('MySQL 连接在握手前被关闭', 'CONNECTION_CLOSED'))
    })
    void (async () => {
      try {
        const handshakePacket = await connection.readPacket()
        if (handshakePacket[0] === 0xff) throw parseError(handshakePacket)
        const handshake = parseHandshake(handshakePacket)
        await authenticate(connection, config, handshake)
        if (settled) return
        settled = true
        socket.removeListener('error', abort)
        resolve(connection)
      } catch (error) {
        abort(error)
      }
    })()
  })
}

/**
 * Run one statement and read its whole text-protocol result set.
 * @param {Connection} connection - Authenticated connection.
 * @param {string} sql - One statement.
 * @returns {Promise<{ columns: Array<{ name: string, type: number, flags: number }>, rows: Array<Array<string | null>>, affectedRows?: number }>}
 */
export async function query(connection, sql) {
  connection.sequence = 0
  connection.writePacket(Buffer.concat([Buffer.from([COMMAND_QUERY]), Buffer.from(sql, 'utf8')]))
  const first = await connection.readPacket()
  if (first[0] === 0xff) throw parseError(first)
  if (first[0] === 0x00) return { columns: [], rows: [], affectedRows: parseOk(first).affectedRows }
  if (first[0] === 0xfb) throw new MysqlError('不支持从服务器文件读取数据', 'UNSUPPORTED')
  const reader = new Reader(first)
  const columnCount = reader.lenencInt()
  if (columnCount === null) throw new MysqlError('MySQL 结果集头无效', 'PROTOCOL')
  const columns = []
  for (let index = 0; index < columnCount; index += 1) {
    const payload = await connection.readPacket()
    if (payload[0] === 0xff) throw parseError(payload)
    columns.push(parseColumn(payload))
  }
  // The column-definition block ends with an EOF packet (no CLIENT_DEPRECATE_EOF).
  const columnEnd = await connection.readPacket()
  if (columnEnd[0] === 0xff) throw parseError(columnEnd)
  if (!(columnEnd[0] === 0xfe && columnEnd.length < 9) && columnEnd[0] !== 0x00) {
    throw new MysqlError('MySQL 列定义结束包无效', 'PROTOCOL')
  }
  const rows = []
  for (;;) {
    const payload = await connection.readPacket()
    if (payload[0] === 0xff) throw parseError(payload)
    if (payload[0] === 0xfe && payload.length < 9) break
    const rowReader = new Reader(payload)
    const row = []
    for (let index = 0; index < columnCount; index += 1) row.push(rowReader.string())
    rows.push(row)
  }
  return { columns, rows }
}

/**
 * Escape one identifier with backticks so a database or table name cannot change the statement.
 * @param {string} name - Identifier to quote.
 */
export function quoteIdentifier(name) {
  return `\`${name.replace(/`/g, '``')}\``
}
