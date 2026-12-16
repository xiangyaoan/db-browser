/**
 * Oracle adapter through the `oracledb` thin driver (no Oracle client needed).
 */

import oracledb from 'oracledb'
import { createOracleFamily } from './oracle-like.js'

const SYSTEM = new Set([
  'SYS', 'SYSTEM', 'SYSMAN', 'DBSNMP', 'OUTLN', 'XDB', 'CTXSYS', 'MDSYS', 'ORDSYS', 'ORDDATA',
  'ORDPLUGINS', 'OLAPSYS', 'WMSYS', 'DVSYS', 'DVF', 'LBACSYS', 'OJVMSYS', 'AUDSYS', 'GSMADMIN_INTERNAL',
  'GSMCATUSER', 'GSMUSER', 'APPQOSSYS', 'DBSFWUSER', 'REMOTE_SCHEDULER_AGENT', 'SYSBACKUP', 'SYSDG',
  'SYSKM', 'SYSRAC', 'DBSDATA', 'ANONYMOUS', 'XS$NULL', 'EXFSYS', 'MDDATA', 'SPATIAL_CSW_ADMIN_USR',
  'SPATIAL_WFS_ADMIN_USR', 'APEX_PUBLIC_USER', 'FLOWS_FILES', 'MGMT_VIEW', 'AUTHENTICATEDUSER',
  'RHYMINER', 'PUBLIC',
])

export const open = createOracleFamily({
  driver: oracledb,
  label: 'Oracle',
  system: SYSTEM,
  connectionString: (config) => `${config.host}:${config.port}/${config.service}`,
})
