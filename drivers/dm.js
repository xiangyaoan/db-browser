/**
 * 达梦 DM8 adapter through the `dmdb` driver (Oracle-compatible API and views).
 */

import dmdb from 'dmdb'
import { createOracleFamily } from './oracle-like.js'

const SYSTEM = new Set(['SYS', 'SYSDBA', 'SYSSSO', 'SYSAUDITOR', 'CTISYS', 'SYSJOB', 'SYSTEM'])

export const open = createOracleFamily({
  driver: dmdb,
  label: '达梦 DM',
  system: SYSTEM,
  connectionString: (config) => `${config.host}:${config.port}`,
})
