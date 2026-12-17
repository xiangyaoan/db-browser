/**
 * Browser half of the database browser.
 *
 * Registers the left-sidebar entry and the standalone main-area page. The page
 * keeps one connection profile per data source in this browser's local storage
 * and asks the package's Host half for structure reads. Every registration
 * rides this plugin's fiber effect, so unloading the plugin removes the entry,
 * the page and its dictionaries.
 */

window.__ModuleLoader__.load({
  id: '@xiangyaoan/dsh-db-browser',
  factory(require) {
    const React = require('react')
    const h = React.createElement

    /** Registry key of this plugin's global panel; the sidebar entry shares it. */
    const PANEL_ID = 'db-browser'
    /** Locale namespace owned by this plugin. */
    const NS = 'view.db-browser'
    /** Host endpoint registered by this package's Host half. */
    const API_PATH = '/dsh-plugin-db-browser/api'
    /** Local-storage key of the saved connection list. */
    const STORAGE_KEY = 'dsh.db-browser.connections.v3'
    /** Previous single-connection keys, read once to carry settings over. */
    const LEGACY_KEY = 'dsh.db-browser.connection.v2'
    const OLD_LEGACY_KEY = 'dsh.mysql-browser.connection.v1'

    /** Data sources the page offers; each entry mirrors a Host driver. */
    const SOURCES = [
      { value: 'mysql', label: 'MySQL', port: '3306', extra: [] },
      {
        value: 'postgres', label: 'PostgreSQL', port: '5432',
        extra: [{ name: 'database', labelKey: 'formInitialDatabase', placeholder: 'postgres', fallback: 'postgres' }],
      },
      {
        value: 'oracle', label: 'Oracle', port: '1521',
        extra: [{ name: 'service', labelKey: 'formService', placeholder: 'ORCL', fallback: '', required: true }],
      },
      { value: 'dm', label: '达梦 DM', port: '5236', extra: [] },
      {
        value: 'mssql', label: 'SQL Server', port: '1433',
        extra: [{ name: 'database', labelKey: 'formInitialDatabase', placeholder: 'master', fallback: 'master' }],
      },
    ]

    const sourceOf = (value) => SOURCES.find((source) => source.value === value) || SOURCES[0]

    /** Form values one data source starts from. */
    function defaultProfile(source) {
      const profile = { host: '127.0.0.1', port: source.port, user: '', password: '' }
      for (const field of source.extra) profile[field.name] = field.fallback
      return profile
    }

    const EN = {
      panel: 'Database browser',
      title: 'Database browser',
      subtitle: 'Browse the tables, columns, keys, indexes and structure of the connected data source.',
      setupSubtitle: 'Choose a data source and enter its connection. After connecting the page lists the databases or schemas this account may use; the page only reads structure.',
      formSource: 'Data source',
      formName: 'Name',
      formNamePlaceholder: 'e.g. SIT core database',
      formHost: 'Host',
      formPort: 'Port',
      formUser: 'User name',
      formPassword: 'Password',
      formService: 'Service name / SID',
      formInitialDatabase: 'Initial database',
      connect: 'Connect',
      connecting: 'Connecting…',
      saveAndConnect: 'Save and connect',
      cancel: 'Cancel',
      test: 'Test connection',
      testing: 'Testing…',
      testOk: 'Connection works',
      formNote: 'Connection settings, including the password in plain text, are kept in this browser\'s local storage on this machine.',
      formShare: 'Let AI tools use this connection',
      formShareNote: 'Saving also keeps a copy of this connection for the agent\'s database tools, so they can read and change this data source. Clearing the box removes that copy the next time you connect.',
      formWritable: 'Allow AI tools to write to this connection',
      formWritableNote: 'Off by default: db_query only runs SELECT/SHOW/EXPLAIN/DESCRIBE. Turn on to let the agent run INSERT, UPDATE, DELETE and DDL, which take effect immediately.',
      formMissingHost: 'Enter a host.',
      formInvalidPort: 'Enter a port between 1 and 65535.',
      formMissingUser: 'Enter a user name.',
      formMissingService: 'Enter the Oracle service name or SID.',
      databaseLabel: 'Database',
      databaseSystemTag: 'System',
      databaseSwitchLabel: 'Database / schema',
      databasesLoading: 'Reading databases…',
      databasesFailed: 'The database list could not be read.',
      databasesEmpty: 'This account has no database it may use.',
      refreshDatabases: 'Reload list',
      refresh: 'Refresh',
      edit: 'Change connection',
      connections: 'Connections',
      listSubtitle: 'Choose a saved connection to open, or add a new one.',
      addConnection: 'Add connection',
      delete: 'Delete',
      deleteConfirm: 'Delete this connection profile?',
      noConnections: 'No saved connections yet.',
      sharedTag: 'AI',
      tablesLabel: 'Tables',
      searchPlaceholder: 'Filter tables',
      searchLabel: 'Filter tables',
      tablesEmpty: 'This database has no tables or views.',
      tablesNoMatch: 'No table matches this filter.',
      columnsEmpty: 'This table has no columns.',
      indexesEmpty: 'This table has no indexes.',
      tablesLoading: 'Reading tables…',
      tablesFailed: 'The table list could not be read.',
      detailEmptyTitle: 'Choose a table',
      detailEmptyBody: 'Pick a table on the left to see its columns, indexes and structure.',
      detailLoading: 'Reading structure…',
      detailFailed: 'The structure could not be read.',
      retry: 'Retry',
      tabColumns: 'Columns',
      tabIndexes: 'Indexes',
      tabDdl: 'CREATE statement',
      ddlUnavailable: 'This data source does not provide the CREATE statement text.',
      colField: 'Field',
      colType: 'Type',
      colNullable: 'Null',
      colKey: 'Key',
      colDefault: 'Default',
      colExtra: 'Extra',
      colComment: 'Comment',
      colIndexName: 'Index',
      colIndexUnique: 'Unique',
      colIndexType: 'Method',
      colIndexColumns: 'Columns',
      yes: 'Yes',
      no: 'No',
      nullValue: 'NULL',
      viewTag: 'View',
      primaryTag: 'PK',
      errorAuth: 'The page is not authenticated against this Harness. Reload the page and try again.',
      errorTitle: 'Request failed',
    }

    const ZH = {
      panel: '数据库浏览器',
      title: '数据库浏览器',
      subtitle: '浏览已连接数据源的表、字段、主键、索引和表结构。',
      setupSubtitle: '选择数据源并填写连接信息。连接后会自动列出该账号可访问的库或模式，并可在其中切换。本页面只读取结构。',
      formSource: '数据源',
      formName: '名称',
      formNamePlaceholder: '例如：SIT 核心库',
      formHost: '主机',
      formPort: '端口',
      formUser: '用户名',
      formPassword: '密码',
      formService: '服务名 / SID',
      formInitialDatabase: '初始库',
      connect: '连接',
      connecting: '正在连接…',
      saveAndConnect: '保存并连接',
      cancel: '取消',
      test: '测试连接',
      testing: '正在测试…',
      testOk: '连接成功',
      formNote: '连接信息（含明文密码）保存在本机浏览器的本地存储中。',
      formShare: '允许 AI 工具使用此连接',
      formShareNote: '勾选后，本机会另存一份该连接给 agent 的数据库工具，让它可以读取和修改这个数据源；取消勾选后，下次连接时会删除这份副本。',
      formWritable: '允许 AI 工具写入此连接',
      formWritableNote: '默认关闭：db_query 只能执行 SELECT/SHOW/EXPLAIN/DESCRIBE。开启后 agent 可以执行 INSERT、UPDATE、DELETE 和 DDL，会立即生效。',
      formMissingHost: '请填写主机。',
      formInvalidPort: '请填写 1 到 65535 之间的端口。',
      formMissingUser: '请填写用户名。',
      formMissingService: '请填写 Oracle 的服务名或 SID。',
      databaseLabel: '数据库',
      databaseSystemTag: '系统',
      databaseSwitchLabel: '数据库 / 模式',
      databasesLoading: '正在读取数据库…',
      databasesFailed: '数据库列表读取失败。',
      databasesEmpty: '该账号没有可访问的数据库。',
      refreshDatabases: '重新读取',
      refresh: '刷新',
      edit: '修改连接',
      connections: '连接列表',
      listSubtitle: '选择一个已保存的连接进入，或新增一个连接。',
      addConnection: '新增连接',
      delete: '删除',
      deleteConfirm: '删除这个连接配置？',
      noConnections: '还没有保存过连接。',
      sharedTag: 'AI',
      tablesLabel: '表',
      searchPlaceholder: '筛选表',
      searchLabel: '筛选表',
      tablesEmpty: '该数据库没有表或视图。',
      tablesNoMatch: '没有匹配的表。',
      columnsEmpty: '该表没有字段。',
      indexesEmpty: '该表没有索引。',
      tablesLoading: '正在读取表…',
      tablesFailed: '表列表读取失败。',
      detailEmptyTitle: '选择一张表',
      detailEmptyBody: '在左侧选择一张表，查看字段、索引和表结构。',
      detailLoading: '正在读取结构…',
      detailFailed: '结构读取失败。',
      retry: '重试',
      tabColumns: '字段',
      tabIndexes: '索引',
      tabDdl: '建表语句',
      ddlUnavailable: '该数据源不提供建表语句原文。',
      colField: '字段',
      colType: '类型',
      colNullable: '可为空',
      colKey: '键',
      colDefault: '默认值',
      colExtra: '其他',
      colComment: '注释',
      colIndexName: '索引',
      colIndexUnique: '唯一',
      colIndexType: '方式',
      colIndexColumns: '列',
      yes: '是',
      no: '否',
      nullValue: 'NULL',
      viewTag: '视图',
      primaryTag: 'PK',
      errorAuth: '页面未通过本机 Harness 认证，请刷新页面后重试。',
      errorTitle: '请求失败',
    }

    /** One stylesheet, rendered inside the page tree so unmounting removes it. */
    const STYLES = `
.dbx-page {
  position: relative;
  display: flex;
  flex-direction: column;
  height: 100%;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
  color: var(--dsw-alias-label-primary, #1f2328);
  background: var(--dsw-alias-bg-base, #ffffff);
  font-size: 14px;
  line-height: 1.6;
}
.dbx-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 24px;
  flex: none;
  padding: 28px 32px 18px;
  border-bottom: 0.5px solid var(--dsw-alias-border-l1, rgba(128, 128, 128, 0.25));
}
html[data-platform='darwin'] .dbx-head { padding-top: calc(28px + var(--dsh-frame-top-clearance, 0px)); }
.dbx-head-text { min-width: 0; }
.dbx-head h1 { margin: 0; font-size: 20px; line-height: 28px; font-weight: 500; }
.dbx-sub { margin: 4px 0 0; color: var(--dsw-alias-label-secondary, #57606a); font-size: 13px; line-height: 20px; overflow-wrap: anywhere; }
.dbx-actions { display: flex; flex: none; align-items: center; gap: 8px; }
.dbx-btn {
  display: inline-flex; align-items: center; justify-content: center; gap: 6px;
  height: 32px; padding: 0 14px;
  border: 0.5px solid var(--dsw-alias-border-l2, rgba(128, 128, 128, 0.4));
  border-radius: 8px; background: transparent; color: inherit;
  font: inherit; font-size: 13px; line-height: 20px; white-space: nowrap; cursor: pointer;
}
@media (hover: hover) { .dbx-btn:hover:not(:disabled) { background: var(--dsw-alias-bg-layer-1, rgba(128, 128, 128, 0.12)); } }
.dbx-btn:disabled { opacity: 0.55; cursor: default; }
.dbx-btn-primary {
  border-color: transparent;
  background: var(--dsw-alias-brand-primary, #2f6fed);
  color: var(--dsw-alias-bg-base, #ffffff);
}
@media (hover: hover) { .dbx-btn-primary:hover:not(:disabled) { background: var(--dsw-alias-brand-primary, #2f6fed); filter: brightness(1.06); } }
.dbx-btn-danger { color: var(--dsw-alias-state-error-primary); }
.dbx-page :focus-visible { outline: 2px solid var(--dsw-alias-brand-primary, #2f6fed); outline-offset: 2px; }
.dbx-form-wrap { flex: 1; min-height: 0; overflow: auto; padding: 32px; display: flex; justify-content: center; align-items: flex-start; }
.dbx-form { display: flex; flex-direction: column; gap: 16px; width: 100%; max-width: 460px; }
.dbx-field { display: flex; flex-direction: column; gap: 6px; min-width: 0; }
.dbx-field > label { color: var(--dsw-alias-label-secondary, #57606a); font-size: 13px; line-height: 20px; }
.dbx-inline { display: flex; gap: 12px; }
.dbx-inline > .dbx-field:first-child { flex: 1 1 auto; }
.dbx-inline > .dbx-field:last-child { flex: 0 0 128px; }
.dbx-input, .dbx-select {
  box-sizing: border-box; width: 100%; height: 34px; padding: 0 10px;
  border: 0.5px solid var(--dsw-alias-border-l2, rgba(128, 128, 128, 0.4));
  border-radius: 8px; background: transparent; color: inherit;
  font: inherit; font-size: 14px;
}
.dbx-select { background: var(--dsw-alias-bg-base, #ffffff); font-size: 13px; }
.dbx-input:focus, .dbx-select:focus { outline: none; border-color: var(--dsw-alias-brand-primary, #2f6fed); }
.dbx-check { display: flex; align-items: flex-start; gap: 8px; font-size: 13px; line-height: 20px; cursor: pointer; }
.dbx-check > input { flex: none; margin: 3px 0 0; }
.dbx-note { margin: 0; color: var(--dsw-alias-label-secondary, #57606a); font-size: 12px; line-height: 18px; }
.dbx-ok { color: var(--dsw-alias-state-success-primary, #1a7f37); }
.dbx-bad { color: var(--dsw-alias-state-error-primary, #c62828); }
.dbx-form-actions { display: flex; align-items: center; gap: 12px; padding-top: 4px; }
/* Home layout, identical to the SSH terminal: a 46px head bar with the add
 button at the top right, a full-width list, and one card per connection. */
.dbx-home { display: flex; flex: 1 1 auto; flex-direction: column; min-height: 0; }
.dbx-home-head { display: flex; flex: 0 0 auto; align-items: center; justify-content: flex-end; height: 40px; padding: 0 16px; }
.dbx-home-head h2 { margin: 0; font-size: 15px; font-weight: 600; line-height: 22px; }
.dbx-home-head .dbx-spacer { flex: 1 1 auto; }
.dbx-home-sub { margin: 0; padding: 12px 16px 0; }
.dbx-conn-list { list-style: none; margin: 0; padding: 14px 16px; display: flex; flex-direction: column; gap: 6px; overflow: auto; flex: 1 1 auto; min-height: 0; }
.dbx-conn-item {
  display: flex; align-items: center; gap: 10px; padding: 9px 11px;
  border: 0.5px solid var(--dsw-alias-border-l1); border-radius: 9px;
  background: var(--dsw-alias-bg-layer-1); cursor: pointer;
}
@media (hover: hover) { .dbx-conn-item:hover { border-color: var(--dsw-alias-border-selected); } }
.dbx-conn-main { flex: 1 1 auto; min-width: 0; }
.dbx-conn-name { font-size: 13px; line-height: 20px; font-weight: 600; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
.dbx-conn-sub { font-size: 12px; line-height: 18px; color: var(--dsw-alias-label-secondary); overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
.dbx-conn-item .dbx-btn { height: 30px; padding: 0 12px; font-size: 12.5px; }
.dbx-conn-tag {
  display: inline-flex; align-items: center; height: 18px; padding: 0 6px; border-radius: 999px;
  font-size: 11px; line-height: 16px; white-space: nowrap;
  background: var(--dsw-alias-state-business-tertiary); color: var(--dsw-alias-state-business-primary);
}
.dbx-alert {
  display: flex; flex-direction: column; gap: 4px;
  padding: 10px 14px; border-radius: 8px;
  background: var(--dsw-alias-bg-layer-1, rgba(128, 128, 128, 0.1));
  color: var(--dsw-alias-state-error-primary, #c62828);
  font-size: 13px; line-height: 20px; overflow-wrap: anywhere;
}
.dbx-alert strong { font-weight: 500; }
.dbx-alert .dbx-btn { align-self: flex-start; margin-top: 4px; color: inherit; }
.dbx-body { display: flex; flex: 1; min-height: 0; }
.dbx-tables {
  display: flex; flex: 0 0 268px; flex-direction: column; min-width: 0; min-height: 0;
  border-right: 0.5px solid var(--dsw-alias-border-l1, rgba(128, 128, 128, 0.25));
}
.dbx-tables-head { display: flex; flex-direction: column; gap: 8px; padding: 16px 16px 12px; }
.dbx-tables-title { display: flex; align-items: baseline; justify-content: space-between; gap: 8px; color: var(--dsw-alias-label-secondary, #57606a); font-size: 12px; line-height: 18px; }
.dbx-select-field { display: flex; flex-direction: column; gap: 4px; min-width: 0; }
.dbx-select-field > span { color: var(--dsw-alias-label-secondary, #57606a); font-size: 12px; line-height: 18px; }
.dbx-select-field .dbx-select { height: 30px; padding: 0 6px; }
.dbx-link {
  padding: 0; border: 0; background: transparent;
  color: var(--dsw-alias-brand-primary, #2f6fed);
  font: inherit; font-size: 12px; line-height: 18px; cursor: pointer;
}
.dbx-link:disabled { color: var(--dsw-alias-label-secondary, #57606a); opacity: 0.55; cursor: default; }
.dbx-list { flex: 1; min-height: 0; overflow: auto; margin: 0; padding: 0 8px 16px; list-style: none; }
.dbx-row-button {
  display: flex; align-items: center; gap: 8px; width: 100%;
  padding: 7px 8px; border: 0; border-radius: 8px; background: transparent;
  color: inherit; font: inherit; font-size: 13px; line-height: 20px; text-align: left; cursor: pointer;
}
@media (hover: hover) { .dbx-row-button:hover { background: var(--dsw-alias-bg-layer-1, rgba(128, 128, 128, 0.12)); } }
.dbx-row-button[aria-current='true'] { background: var(--dsw-alias-bg-layer-1, rgba(128, 128, 128, 0.12)); font-weight: 500; }
.dbx-row-name { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.dbx-tag {
  flex: none; padding: 0 6px; border-radius: 6px;
  background: var(--dsw-alias-bg-layer-2, rgba(128, 128, 128, 0.16));
  color: var(--dsw-alias-label-secondary, #57606a);
  font-size: 11px; line-height: 18px; white-space: nowrap;
}
.dbx-detail { display: flex; flex: 1; flex-direction: column; min-width: 0; min-height: 0; }
.dbx-detail-head { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; flex: none; padding: 16px 24px 0; }
.dbx-detail-head h2 { margin: 0; font-size: 16px; line-height: 24px; font-weight: 500; overflow-wrap: anywhere; }
.dbx-tabs {
  display: flex; gap: 24px; flex: none; padding: 12px 24px 0;
  border-bottom: 0.5px solid var(--dsw-alias-border-l1, rgba(128, 128, 128, 0.25));
}
.dbx-tab {
  position: relative; padding: 0 0 11px; border: 0; background: transparent;
  color: var(--dsw-alias-label-secondary, #57606a);
  font: inherit; font-size: 13px; line-height: 16px; cursor: pointer;
}
.dbx-tab[aria-selected='true'] { color: var(--dsw-alias-label-primary, #1f2328); font-weight: 500; }
.dbx-tab[aria-selected='true']::after {
  content: ''; position: absolute; right: 0; bottom: -0.5px; left: 0;
  height: 2px; border-radius: 2px; background: var(--dsw-alias-brand-primary, #2f6fed);
}
.dbx-scroll { flex: 1; min-height: 0; overflow: auto; padding: 18px 24px 32px; }
.dbx-grid { width: 100%; border-collapse: collapse; font-size: 13px; line-height: 20px; }
.dbx-grid th, .dbx-grid td {
  padding: 8px 12px; text-align: left; vertical-align: top;
  border-bottom: 0.5px solid var(--dsw-alias-border-l1, rgba(128, 128, 128, 0.25));
}
.dbx-grid th { color: var(--dsw-alias-label-secondary, #57606a); font-weight: 500; white-space: nowrap; }
.dbx-grid tr:last-child td { border-bottom: 0; }
.dbx-mono { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, 'Liberation Mono', monospace; font-size: 12.5px; overflow-wrap: anywhere; }
.dbx-cell-line { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; }
.dbx-cell-sub { display: block; margin-top: 2px; color: var(--dsw-alias-label-secondary, #57606a); font-size: 12px; line-height: 18px; overflow-wrap: anywhere; }
.dbx-empty { display: flex; flex: 1; flex-direction: column; align-items: center; justify-content: center; gap: 6px; padding: 48px 24px; text-align: center; color: var(--dsw-alias-label-secondary, #57606a); }
.dbx-empty h3 { margin: 0; color: var(--dsw-alias-label-primary, #1f2328); font-size: 14px; line-height: 22px; font-weight: 500; }
.dbx-empty p { margin: 0; max-width: 34em; font-size: 13px; line-height: 20px; }
.dbx-empty .dbx-btn { margin-top: 10px; }
.dbx-muted { margin: 0; color: var(--dsw-alias-label-secondary, #57606a); font-size: 13px; line-height: 20px; }
.dbx-pane-note { padding: 0 16px 16px; }
.dbx-ddl {
  margin: 0; padding: 14px 16px; border-radius: 8px; overflow: auto;
  background: var(--dsw-alias-bg-layer-1, rgba(128, 128, 128, 0.1));
  color: var(--dsw-alias-label-primary, #1f2328);
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, 'Liberation Mono', monospace;
  font-size: 12.5px; line-height: 20px; white-space: pre; tab-size: 2;
}
@media (max-width: 860px) {
  .dbx-tables { flex-basis: 220px; }
  .dbx-head { padding: 24px 20px 14px; }
  .dbx-scroll, .dbx-detail-head, .dbx-tabs { padding-left: 16px; padding-right: 16px; }
}
`

    /** Read a stored text or numeric field. */
    function textField(value) {
      if (typeof value === 'string') return value
      if (typeof value === 'number' && Number.isFinite(value)) return String(value)
      return ''
    }

    /** Generate one stable id for a new saved connection. */
    function newId() {
      return `c-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`
    }

    /** A fresh form draft for one data source. */
    function newDraft(type) {
      const source = sourceOf(type)
      return { id: null, ...defaultProfile(source), type: source.value, name: '', share: true, writable: false, lastDatabase: '' }
    }

    /** Read one stored connection into a complete profile. */
    function normalizeProfile(value) {
      if (typeof value !== 'object' || value === null) return null
      const typeText = typeof value.type === 'string' ? value.type : 'mysql'
      const source = sourceOf(typeText)
      const base = defaultProfile(source)
      const profile = {
        id: typeof value.id === 'string' && value.id !== '' ? value.id : newId(),
        type: source.value,
        name: textField(value.name),
        share: value.share !== false,
        writable: value.writable === true,
        lastDatabase: textField(value.lastDatabase),
        host: textField(value.host) || base.host,
        port: textField(value.port) || base.port,
        user: textField(value.user),
        password: textField(value.password),
      }
      for (const field of source.extra) {
        profile[field.name] = textField(value[field.name]) || base[field.name]
      }
      return profile
    }

    /** Build the saved state from a stored v3 record. */
    function normalizeStored(value) {
      const connections = []
      if (Array.isArray(value.connections)) {
        for (const item of value.connections) {
          const profile = normalizeProfile(item)
          if (profile !== null) connections.push(profile)
        }
      }
      return { connections, lastId: typeof value.lastId === 'string' ? value.lastId : '' }
    }

    /** Carry a previous single-connection record into the connection list. */
    function migrateLegacy(value) {
      const profile = normalizeProfile({
        ...value,
        id: newId(),
        type: 'mysql',
        name: `MySQL ${textField(value.host)}`.trim(),
        lastDatabase: textField(value.database),
      })
      return profile === null ? { connections: [], lastId: '' } : { connections: [profile], lastId: profile.id }
    }

    /** Read the saved connection list, migrating the earlier storage formats once. */
    function readStored() {
      try {
        const raw = window.localStorage.getItem(STORAGE_KEY)
        if (raw !== null) return normalizeStored(JSON.parse(raw))
        const v2 = window.localStorage.getItem(LEGACY_KEY)
        if (v2 !== null) {
          const value = JSON.parse(v2)
          const connections = []
          if (typeof value.profiles === 'object' && value.profiles !== null) {
            for (const type of Object.keys(value.profiles)) {
              if (!SOURCES.some((source) => source.value === type)) continue
              const form = value.profiles[type]
              // Unused sources were stored with an empty user; they are not connections.
              if (textField(form.user).trim() === '') continue
              const profile = normalizeProfile({
                ...form,
                id: newId(),
                type,
                name: `${sourceOf(type).label} ${textField(form.host)}`.trim(),
                share: value.share !== false,
                lastDatabase: typeof value.lastDatabases === 'object' && value.lastDatabases !== null ? value.lastDatabases[type] : '',
              })
              if (profile !== null) connections.push(profile)
            }
          }
          return { connections, lastId: connections[0] === undefined ? '' : connections[0].id }
        }
        const v1 = window.localStorage.getItem(OLD_LEGACY_KEY)
        if (v1 !== null) return migrateLegacy(JSON.parse(v1))
      } catch {
        // A malformed record starts with an empty list.
      }
      return { connections: [], lastId: '' }
    }

    /**
     * The shared catalog sent to the Host with each request.
     *
     * `password` is included only while the page holds one (after the user
     * typed it, before a reload). An entry without it keeps the stored
     * password; `password: null` clears it. Omitting it on reload is what
     * stops the Host from mistaking "not in memory" for "removed".
     */
    function sharedCatalog(connections) {
      const entries = []
      for (const profile of connections) {
        if (profile.share !== true) continue
        const source = sourceOf(profile.type)
        const host = String(profile.host ?? '').trim()
        const port = Number(String(profile.port ?? '').trim())
        const user = String(profile.user ?? '').trim()
        if (host === '' || user === '' || !Number.isInteger(port) || port < 1 || port > 65535) continue
        const entry = {
          id: profile.id,
          name: String(profile.name ?? ''),
          type: source.value,
          host,
          port,
          user,
          database: String(profile.lastDatabase ?? ''),
          writable: profile.share === true && profile.writable === true,
        }
        const password = String(profile.password ?? '')
        if (password !== '') entry.password = password
        let valid = true
        for (const field of source.extra) {
          const value = String(profile[field.name] ?? '').trim()
          if (field.required === true && value === '') { valid = false; break }
          entry[field.name] = value === '' ? field.fallback : value
        }
        if (valid) entries.push(entry)
      }
      return entries
    }

    /** Send one operation to the Host half and unwrap its answer. */
    async function callHost(payload, signal) {
      const response = await fetch(API_PATH, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(payload),
        credentials: 'same-origin',
        signal,
      })
      if (response.status === 401 || response.status === 403) {
        const error = new Error('unauthenticated')
        error.code = 'UNAUTHENTICATED'
        throw error
      }
      let data = null
      const text = await response.text()
      if (text.length > 0) {
        try {
          data = JSON.parse(text)
        } catch {
          data = null
        }
      }
      if (!response.ok) {
        throw new Error((data && data.error && data.error.message) || `HTTP ${response.status}`)
      }
      if (data === null || data.ok !== true) {
        throw new Error((data && data.error && data.error.message) || `HTTP ${response.status}`)
      }
      return data
    }

    /** Turn one failure into the sentence the page shows. */
    function describeFailure(error, t) {
      if (error && error.code === 'UNAUTHENTICATED') return t('errorAuth')
      if (error instanceof Error && error.message.length > 0) return error.message
      return String(error)
    }

    function asArray(value) {
      return Array.isArray(value) ? value : []
    }

    /** Sidebar glyph: a stacked-disk database mark drawn in the inherited ink. */
    function DatabaseIcon(props) {
      const size = typeof props.size === 'number' ? props.size : 18
      return h('svg', {
        viewBox: '0 0 24 24', width: size, height: size,
        'aria-hidden': true, focusable: 'false',
        fill: 'none', stroke: 'currentColor', strokeWidth: 1.6,
        strokeLinecap: 'round', strokeLinejoin: 'round',
        style: { display: 'block' },
      },
      h('ellipse', { cx: 12, cy: 6, rx: 7, ry: 3 }),
      h('path', { d: 'M5 6v5c0 1.7 3.1 3 7 3s7-1.3 7-3V6' }),
      h('path', { d: 'M5 11v5c0 1.7 3.1 3 7 3s7-1.3 7-3v-5' }))
    }

    function Tag(props) {
      return h('span', { className: 'dbx-tag' }, props.children)
    }

    function Alert(props) {
      return h('div', { className: 'dbx-alert', role: 'alert' },
        h('strong', null, props.title),
        h('span', null, props.message),
        props.onRetry === undefined
          ? null
          : h('button', { type: 'button', className: 'dbx-btn', onClick: props.onRetry }, props.retryLabel))
    }

    function FormField(props) {
      return h('div', { className: 'dbx-field' },
        h('label', { htmlFor: props.id }, props.label),
        h('input', {
          id: props.id,
          className: 'dbx-input',
          type: props.type,
          value: props.value,
          disabled: props.disabled,
          placeholder: props.placeholder,
          spellCheck: false,
          autoComplete: props.autoComplete,
          inputMode: props.inputMode,
          onChange: (event) => { props.onChange(event.target.value) },
        }))
    }

    /**
     * The connection form shown while no connection is established.
     */
    function ConnectionForm(props) {
      const {
        t, draft, busy, error, onChange, onSubmit, onCancel, testing, testResult, onTest,
      } = props
      const source = sourceOf(draft.type)
      return h('div', { className: 'dbx-form-wrap' },
        h('form', { className: 'dbx-form', onSubmit: (event) => { onSubmit(event) } },
          h('p', { className: 'dbx-muted' }, t('setupSubtitle')),
          error === null ? null : h(Alert, { title: t('errorTitle'), message: error }),
          h(FormField, {
            id: 'dbx-name', label: t('formName'), type: 'text', value: draft.name,
            placeholder: t('formNamePlaceholder'), disabled: busy, autoComplete: 'off',
            onChange: (value) => { onChange('name', value) },
          }),
          h('div', { className: 'dbx-field' },
            h('label', { htmlFor: 'dbx-source' }, t('formSource')),
            h('select', {
              id: 'dbx-source',
              className: 'dbx-select',
              value: draft.type,
              disabled: busy || testing,
              onChange: (event) => { onChange('type', event.target.value) },
            }, SOURCES.map((entry) => h('option', { key: entry.value, value: entry.value }, entry.label)))),
          h('div', { className: 'dbx-inline' },
            h(FormField, {
              id: 'dbx-host', label: t('formHost'), type: 'text', value: draft.host,
              disabled: busy, autoComplete: 'off', onChange: (value) => { onChange('host', value) },
            }),
            h(FormField, {
              id: 'dbx-port', label: t('formPort'), type: 'text', value: draft.port,
              disabled: busy, autoComplete: 'off', inputMode: 'numeric',
              onChange: (value) => { onChange('port', value) },
            })),
          h(FormField, {
            id: 'dbx-user', label: t('formUser'), type: 'text', value: draft.user,
            disabled: busy, autoComplete: 'username', onChange: (value) => { onChange('user', value) },
          }),
          h(FormField, {
            id: 'dbx-password', label: t('formPassword'), type: 'password', value: draft.password,
            disabled: busy, autoComplete: 'current-password', onChange: (value) => { onChange('password', value) },
          }),
          ...source.extra.map((field) => h(FormField, {
            key: field.name,
            id: `dbx-${field.name}`,
            label: t(field.labelKey),
            type: 'text',
            value: draft[field.name] ?? '',
            placeholder: field.placeholder,
            disabled: busy,
            autoComplete: 'off',
            onChange: (value) => { onChange(field.name, value) },
          })),
          h('label', { className: 'dbx-check' },
            h('input', {
              type: 'checkbox',
              checked: draft.share !== false,
              disabled: busy,
              onChange: (event) => { onChange('share', event.target.checked) },
            }),
            h('span', null, t('formShare'))),
          h('p', { className: 'dbx-note' }, t('formShareNote')),
          h('label', { className: 'dbx-check' },
            h('input', {
              type: 'checkbox',
              checked: draft.writable === true,
              disabled: busy || draft.share === false,
              onChange: (event) => { onChange('writable', event.target.checked) },
            }),
            h('span', null, t('formWritable'))),
          h('p', { className: 'dbx-note' }, t('formWritableNote')),
          h('p', { className: 'dbx-note' }, t('formNote')),
          testResult === null
            ? null
            : h('p', { className: `dbx-note ${testResult.ok ? 'dbx-ok' : 'dbx-bad'}` }, testResult.text),
          h('div', { className: 'dbx-form-actions' },
            h('button', {
              type: 'button',
              className: 'dbx-btn',
              disabled: busy || testing,
              onClick: () => { void onTest() },
            }, testing ? t('testing') : t('test')),
            h('button', {
              type: 'submit',
              className: 'dbx-btn dbx-btn-primary',
              disabled: busy || testing,
            }, busy ? t('connecting') : t('saveAndConnect')),
            h('button', {
              type: 'button',
              className: 'dbx-btn',
              disabled: busy || testing,
              onClick: onCancel,
            }, t('cancel')))))
    }

    function ColumnsTable(props) {
      const t = props.t
      const columns = asArray(props.columns)
      if (columns.length === 0) return h('p', { className: 'dbx-muted' }, t('columnsEmpty'))
      return h('table', { className: 'dbx-grid' },
        h('thead', null, h('tr', null,
          h('th', null, t('colField')),
          h('th', null, t('colType')),
          h('th', null, t('colNullable')),
          h('th', null, t('colKey')),
          h('th', null, t('colDefault')),
          h('th', null, t('colExtra')),
          h('th', null, t('colComment')))),
        h('tbody', null, columns.map((column) => h('tr', { key: column.name },
          h('td', null, h('div', { className: 'dbx-cell-line' },
            h('span', { className: 'dbx-mono' }, column.name),
            column.key === 'PRI' ? h(Tag, null, t('primaryTag')) : null,
            column.key === 'UNI' ? h(Tag, null, t('colIndexUnique')) : null)),
          h('td', null,
            h('div', { className: 'dbx-mono' }, column.type),
            column.collation ? h('span', { className: 'dbx-cell-sub' }, column.collation) : null),
          h('td', null, column.nullable ? t('yes') : t('no')),
          h('td', null, column.key || ''),
          h('td', null, h('span', { className: 'dbx-mono' },
            column.defaultValue === null ? t('nullValue') : String(column.defaultValue))),
          h('td', null, column.extra || ''),
          h('td', null, column.comment || '')))))
    }

    function IndexTable(props) {
      const t = props.t
      const indexes = asArray(props.indexes)
      if (indexes.length === 0) return h('p', { className: 'dbx-muted' }, t('indexesEmpty'))
      return h('table', { className: 'dbx-grid' },
        h('thead', null, h('tr', null,
          h('th', null, t('colIndexName')),
          h('th', null, t('colIndexUnique')),
          h('th', null, t('colIndexType')),
          h('th', null, t('colIndexColumns')))),
        h('tbody', null, indexes.map((index) => h('tr', { key: index.name },
          h('td', null, h('div', { className: 'dbx-cell-line' },
            h('span', { className: 'dbx-mono' }, index.name),
            index.name === 'PRIMARY' ? h(Tag, null, t('primaryTag')) : null)),
          h('td', null, index.unique ? t('yes') : t('no')),
          h('td', null, index.type || ''),
          h('td', null, h('span', { className: 'dbx-mono' }, asArray(index.columns).join(', ')))))))
    }

    /**
     * The database browser page: connection form, table list and table detail.
     */
    function StructurePage(props) {
      const t = typeof props.t === 'function' ? props.t : (key) => key
      const onMountChange = props.onMountChange
      const [saved, setSaved] = React.useState(() => readStored())
      const savedRef = React.useRef(saved)
      savedRef.current = saved
      const [screen, setScreen] = React.useState(saved.connections.length === 0 ? 'form' : 'list')
      const [draft, setDraft] = React.useState(() => (saved.connections.length === 0 ? newDraft('mysql') : null))
      const [editingId, setEditingId] = React.useState(null)
      const [listError, setListError] = React.useState(null)
      const [session, setSession] = React.useState(null)
      const [connecting, setConnecting] = React.useState(false)
      const [connectError, setConnectError] = React.useState(null)
      const [testing, setTesting] = React.useState(false)
      const [testResult, setTestResult] = React.useState(null)
      const [databases, setDatabases] = React.useState(null)
      const [databasesState, setDatabasesState] = React.useState('idle')
      const [databasesError, setDatabasesError] = React.useState(null)
      const [database, setDatabase] = React.useState('')
      const [tables, setTables] = React.useState(null)
      const [tablesState, setTablesState] = React.useState('idle')
      const [tablesError, setTablesError] = React.useState(null)
      const [filter, setFilter] = React.useState('')
      const [selected, setSelected] = React.useState(null)
      const [detail, setDetail] = React.useState(null)
      const [detailState, setDetailState] = React.useState('idle')
      const [detailError, setDetailError] = React.useState(null)
      const [tab, setTab] = React.useState('columns')
      const listAbort = React.useRef(null)
      const detailAbort = React.useRef(null)
      const tableRequest = React.useRef(0)

      React.useEffect(() => {
        try {
          // Passwords stay in memory and in the Host's credential store; the
          // browser's local storage keeps only the non-secret profile fields.
          const persisted = {
            ...saved,
            connections: saved.connections.map((profile) => ({ ...profile, password: '' })),
          }
          window.localStorage.setItem(STORAGE_KEY, JSON.stringify(persisted))
        } catch {
          // A full or blocked local storage must not break the page.
        }
      }, [saved])

      // Push the current shared set to the Host whenever it changes, so a
      // deleted or unshared connection stops being visible to the tools at once.
      React.useEffect(() => {
        void callHost({ action: 'catalog', catalog: sharedCatalog(saved.connections) }).catch(() => {})
      }, [saved])

      React.useEffect(() => {
        if (typeof onMountChange === 'function') onMountChange(1)
        return () => {
          if (typeof onMountChange === 'function') onMountChange(-1)
          if (listAbort.current !== null) listAbort.current.abort()
          if (detailAbort.current !== null) detailAbort.current.abort()
        }
      }, [onMountChange])

      const changeDraft = React.useCallback((key, value) => {
        setDraft((current) => {
          if (current === null) return current
          if (key !== 'type') return { ...current, [key]: value }
          const previous = sourceOf(current.type)
          const next = sourceOf(value)
          const port = String(current.port) === String(previous.port) ? next.port : current.port
          const updated = { ...current, type: next.value, port }
          for (const field of next.extra) {
            if (updated[field.name] === undefined) updated[field.name] = field.fallback
          }
          return updated
        })
        setConnectError(null)
        setTestResult(null)
      }, [])

      const rememberDatabase = React.useCallback((id, name) => {
        setSaved((current) => ({
          ...current,
          lastId: id,
          connections: current.connections.map((profile) => (profile.id === id ? { ...profile, lastDatabase: name } : profile)),
        }))
      }, [])

      /** Send one operation with the page's current shared catalog. */
      const post = React.useCallback(
        (payload, signal) => callHost({ ...payload, catalog: sharedCatalog(savedRef.current.connections) }, signal),
        [],
      )

      /** Validate one profile; returns the connection object or an error sentence. */
      const buildConnection = React.useCallback((profile) => {
        const activeSource = sourceOf(profile.type)
        const host = String(profile.host ?? '').trim()
        const port = Number(String(profile.port ?? '').trim())
        const user = String(profile.user ?? '').trim()
        if (host === '') return { error: t('formMissingHost') }
        if (!Number.isInteger(port) || port < 1 || port > 65535) return { error: t('formInvalidPort') }
        if (user === '') return { error: t('formMissingUser') }
        // `id` lets the Host find a stored password when the page has reloaded
        // and no longer holds one; the Host ignores it when a password is given.
        const connection = {
          id: typeof profile.id === 'string' ? profile.id : '',
          type: activeSource.value,
          host,
          port,
          user,
          password: String(profile.password ?? ''),
        }
        for (const field of activeSource.extra) {
          const value = String(profile[field.name] ?? '').trim()
          if (field.required === true && value === '') return { error: t('formMissingService') }
          connection[field.name] = value === '' ? field.fallback : value
        }
        return { connection, source: activeSource }
      }, [t])

      /** Read one database's tables into the left list and remember the choice. */
      const loadTables = React.useCallback(async (target, databaseName) => {
        if (target === null || databaseName === '') return
        if (listAbort.current !== null) listAbort.current.abort()
        const controller = new AbortController()
        listAbort.current = controller
        if (detailAbort.current !== null) detailAbort.current.abort()
        tableRequest.current += 1
        rememberDatabase(target.id, databaseName)
        setDatabase(databaseName)
        setTables(null)
        setTablesState('loading')
        setTablesError(null)
        setFilter('')
        setSelected(null)
        setDetail(null)
        setDetailState('idle')
        setDetailError(null)
        setTab('columns')
        try {
          const payload = await post({
            action: 'tables',
            connection: target,
            database: databaseName,
          }, controller.signal)
          if (controller.signal.aborted) return
          setTables(asArray(payload.tables))
          setTablesState('ready')
        } catch (error) {
          if (controller.signal.aborted) return
          setTablesState('error')
          setTablesError(describeFailure(error, t))
        }
      }, [post, rememberDatabase, t])

      /** Open a saved profile: list its databases and load the last one used. */
      const connectProfile = React.useCallback(async (profile, fail) => {
        setListError(null)
        setConnectError(null)
        setTestResult(null)
        const built = buildConnection(profile)
        if (built.error !== undefined) { fail(built.error); return }
        const next = { ...built.connection, displayName: profile.name || '' }
        if (listAbort.current !== null) listAbort.current.abort()
        const controller = new AbortController()
        listAbort.current = controller
        setConnecting(true)
        setDatabases(null)
        setDatabasesState('loading')
        setDatabasesError(null)
        setDatabase('')
        setTables(null)
        setTablesState('idle')
        setTablesError(null)
        setSelected(null)
        setDetail(null)
        setDetailState('idle')
        try {
          const payload = await post({ action: 'databases', connection: next }, controller.signal)
          if (controller.signal.aborted) return
          const list = asArray(payload.databases)
          setDatabases(list)
          setDatabasesState('ready')
          setSession(next)
          const remembered = profile.lastDatabase ?? ''
          const preferred = list.find((entry) => entry.name === remembered)
          const first = preferred !== undefined ? preferred : list[0]
          if (first !== undefined) await loadTables(next, first.name)
          else {
            setTables([])
            setTablesState('ready')
          }
        } catch (error) {
          if (controller.signal.aborted) return
          const message = describeFailure(error, t)
          setDatabasesState('error')
          setDatabasesError(message)
          fail(message)
        } finally {
          setConnecting(false)
        }
      }, [buildConnection, loadTables, post, t])

      /** Save the draft (new or edited) and connect it. */
      const submitForm = React.useCallback(async (event) => {
        if (event !== undefined) event.preventDefault()
        setConnectError(null)
        setTestResult(null)
        if (draft === null) return
        const built = buildConnection(draft)
        if (built.error !== undefined) { setConnectError(built.error); return }
        const id = draft.id === null ? newId() : draft.id
        const name = String(draft.name ?? '').trim() || `${built.source.label} ${built.connection.host}:${built.connection.port}`
        const profile = { ...draft, id, name }
        const previous = savedRef.current
        const exists = previous.connections.some((item) => item.id === id)
        const nextSaved = {
          ...previous,
          lastId: id,
          connections: exists
            ? previous.connections.map((item) => (item.id === id ? profile : item))
            : [...previous.connections, profile],
        }
        savedRef.current = nextSaved
        setSaved(nextSaved)
        setDraft(null)
        setEditingId(null)
        setScreen('list')
        await connectProfile(profile, setListError)
      }, [buildConnection, connectProfile, draft, t])

      const startNew = React.useCallback(() => {
        setDraft(newDraft('mysql'))
        setEditingId(null)
        setConnectError(null)
        setTestResult(null)
        setScreen('form')
      }, [])

      const startEdit = React.useCallback((profile) => {
        setDraft({ ...profile })
        setEditingId(profile.id)
        setConnectError(null)
        setTestResult(null)
        setScreen('form')
      }, [])

      const cancelForm = React.useCallback(() => {
        setConnectError(null)
        setTestResult(null)
        if (savedRef.current.connections.length === 0) {
          setDraft(newDraft('mysql'))
          return
        }
        setDraft(null)
        setEditingId(null)
        setScreen('list')
      }, [])

      const removeProfile = React.useCallback((id) => {
        if (!window.confirm(t('deleteConfirm'))) return
        const previous = savedRef.current
        const nextSaved = {
          ...previous,
          connections: previous.connections.filter((item) => item.id !== id),
        }
        savedRef.current = nextSaved
        setSaved(nextSaved)
        setListError(null)
      }, [t])

      /** Probe the draft's server without leaving the form. */
      const testConnection = React.useCallback(async () => {
        setConnectError(null)
        setTestResult(null)
        if (draft === null) return
        const built = buildConnection(draft)
        if (built.error !== undefined) { setConnectError(built.error); return }
        setTesting(true)
        try {
          const payload = await post({ action: 'ping', connection: built.connection })
          const server = payload.server !== null && typeof payload.server === 'object' ? payload.server : {}
          const details = [server.version, server.user].filter((part) => typeof part === 'string' && part !== '')
          setTestResult({ ok: true, text: details.length === 0 ? t('testOk') : `${t('testOk')} · ${details.join(' · ')}` })
        } catch (error) {
          setTestResult({ ok: false, text: describeFailure(error, t) })
        } finally {
          setTesting(false)
        }
      }, [buildConnection, draft, post, t])

      const reloadDatabases = React.useCallback(async () => {
        if (session === null) return
        if (listAbort.current !== null) listAbort.current.abort()
        const controller = new AbortController()
        listAbort.current = controller
        setDatabasesState('loading')
        setDatabasesError(null)
        try {
          const payload = await post({ action: 'databases', connection: session }, controller.signal)
          if (controller.signal.aborted) return
          const list = asArray(payload.databases)
          setDatabases(list)
          setDatabasesState('ready')
          if (list.length === 0) {
            setDatabase('')
            setTables([])
            setTablesState('ready')
            setSelected(null)
            setDetail(null)
            setDetailState('idle')
            return
          }
          if (!list.some((entry) => entry.name === database)) await loadTables(session, list[0].name)
        } catch (error) {
          if (controller.signal.aborted) return
          setDatabasesState('error')
          setDatabasesError(describeFailure(error, t))
        }
      }, [database, loadTables, post, session, t])

      const refreshTables = React.useCallback(async () => {
        if (session === null || database === '') return
        await loadTables(session, database)
      }, [database, loadTables, session])

      const switchDatabase = React.useCallback((name) => {
        if (session === null || name === database) return
        void loadTables(session, name)
      }, [database, loadTables, session])

      const openTable = React.useCallback(async (name) => {
        if (session === null || database === '') return
        if (detailAbort.current !== null) detailAbort.current.abort()
        const controller = new AbortController()
        detailAbort.current = controller
        const request = tableRequest.current + 1
        tableRequest.current = request
        setSelected(name)
        setTab('columns')
        setDetail(null)
        setDetailState('loading')
        setDetailError(null)
        try {
          const payload = await post({
            action: 'table',
            connection: session,
            database,
            table: name,
          }, controller.signal)
          if (controller.signal.aborted || tableRequest.current !== request) return
          setDetail(payload.table !== null && typeof payload.table === 'object' ? payload.table : null)
          setDetailState('ready')
        } catch (error) {
          if (controller.signal.aborted || tableRequest.current !== request) return
          setDetailState('error')
          setDetailError(describeFailure(error, t))
        }
      }, [database, post, session, t])

      const switchConnection = React.useCallback(() => {
        if (listAbort.current !== null) listAbort.current.abort()
        if (detailAbort.current !== null) detailAbort.current.abort()
        setSession(null)
        setDatabases(null)
        setDatabasesState('idle')
        setDatabasesError(null)
        setDatabase('')
        setTables(null)
        setTablesState('idle')
        setTablesError(null)
        setConnectError(null)
        setTestResult(null)
        setSelected(null)
        setDetail(null)
        setDetailState('idle')
        setDetailError(null)
        setListError(null)
        if (savedRef.current.connections.length === 0) {
          setDraft(newDraft('mysql'))
          setEditingId(null)
          setScreen('form')
        } else {
          setDraft(null)
          setEditingId(null)
          setScreen('list')
        }
      }, [])

      const filtered = React.useMemo(() => {
        const list = asArray(tables)
        const query = filter.trim().toLowerCase()
        if (query === '') return list
        return list.filter((table) => String(table.name).toLowerCase().includes(query))
      }, [filter, tables])

      const selectedTable = React.useMemo(() => {
        if (selected === null) return null
        return asArray(tables).find((table) => table.name === selected) || null
      }, [selected, tables])

      const connected = session !== null
      const sessionSource = connected ? sourceOf(session.type) : null
      const summary = connected
        ? `${session.displayName === undefined || session.displayName === '' ? '' : `${session.displayName} · `}${sessionSource.label} · ${session.user}@${session.host}:${session.port}${database === '' ? '' : ` / ${database}`}`
        : t('subtitle')

      const databaseOptions = asArray(databases).map((entry) => h('option',
        { key: entry.name, value: entry.name },
        entry.system ? `${entry.name} · ${t('databaseSystemTag')}` : entry.name))

      const tablesPane = h('aside', { className: 'dbx-tables', 'aria-label': t('tablesLabel') },
        h('div', { className: 'dbx-tables-head' },
          h('div', { className: 'dbx-select-field' },
            h('span', null, t('databaseSwitchLabel')),
            h('select', {
              className: 'dbx-select',
              value: database,
              'aria-label': t('databaseSwitchLabel'),
              disabled: databasesState === 'loading' || asArray(databases).length === 0,
              onChange: (event) => { switchDatabase(event.target.value) },
            }, databaseOptions)),
          h('div', { className: 'dbx-tables-title' },
            h('span', null, t('tablesLabel')),
            h('span', null, Array.isArray(tables) ? String(filtered.length) : ''),
            h('button', {
              type: 'button',
              className: 'dbx-link',
              title: t('refreshDatabases'),
              disabled: databasesState === 'loading',
              onClick: () => { void reloadDatabases() },
            }, t('refreshDatabases'))),
          h('input', {
            className: 'dbx-input',
            type: 'search',
            value: filter,
            placeholder: t('searchPlaceholder'),
            'aria-label': t('searchLabel'),
            onChange: (event) => { setFilter(event.target.value) },
          })),
        h('ul', { className: 'dbx-list' }, filtered.map((table) => h('li', { key: table.name },
          h('button', {
            type: 'button',
            className: 'dbx-row-button',
            'aria-current': selected === table.name ? 'true' : 'false',
            title: table.name,
            onClick: () => { void openTable(table.name) },
          },
          h('span', { className: 'dbx-row-name' }, table.name),
          table.type === 'view' ? h(Tag, null, t('viewTag')) : null)))),
        tablesState === 'error'
          ? h('div', { className: 'dbx-pane-note' },
            h(Alert, {
              title: t('tablesFailed'),
              message: tablesError,
              retryLabel: t('retry'),
              onRetry: () => { void refreshTables() },
            }))
          : null,
        tablesState === 'ready' && database !== '' && filtered.length === 0
          ? h('p', { className: 'dbx-muted dbx-pane-note' },
            filter.trim() === '' ? t('tablesEmpty') : t('tablesNoMatch'))
          : null,
        tablesState === 'loading' && !Array.isArray(tables)
          ? h('p', { className: 'dbx-muted dbx-pane-note' }, t('tablesLoading'))
          : null,
        databasesState === 'loading' && !Array.isArray(databases)
          ? h('p', { className: 'dbx-muted dbx-pane-note' }, t('databasesLoading'))
          : null,
        databasesState === 'error'
          ? h('div', { className: 'dbx-pane-note' },
            h(Alert, {
              title: t('databasesFailed'),
              message: databasesError,
              retryLabel: t('retry'),
              onRetry: () => { void reloadDatabases() },
            }))
          : null,
        databasesState === 'ready' && asArray(databases).length === 0
          ? h('p', { className: 'dbx-muted dbx-pane-note' }, t('databasesEmpty'))
          : null)

      const detailPane = h('section', { className: 'dbx-detail' },
        selected === null
          ? h('div', { className: 'dbx-empty' },
            h('h3', null, t('detailEmptyTitle')),
            h('p', null, t('detailEmptyBody')))
          : h(React.Fragment, null,
            h('div', { className: 'dbx-detail-head' },
              h('h2', null, selected),
              database === '' ? null : h('span', { className: 'dbx-tag' }, database),
              selectedTable !== null && selectedTable.type === 'view' ? h(Tag, null, t('viewTag')) : null),
            h('div', { className: 'dbx-tabs', role: 'tablist' },
              h('button', {
                type: 'button', role: 'tab', className: 'dbx-tab',
                'aria-selected': tab === 'columns' ? 'true' : 'false',
                onClick: () => { setTab('columns') },
              }, t('tabColumns')),
              h('button', {
                type: 'button', role: 'tab', className: 'dbx-tab',
                'aria-selected': tab === 'indexes' ? 'true' : 'false',
                onClick: () => { setTab('indexes') },
              }, t('tabIndexes')),
              h('button', {
                type: 'button', role: 'tab', className: 'dbx-tab',
                'aria-selected': tab === 'ddl' ? 'true' : 'false',
                onClick: () => { setTab('ddl') },
              }, t('tabDdl'))),
            h('div', { className: 'dbx-scroll', role: 'tabpanel' },
              detailState === 'loading' ? h('p', { className: 'dbx-muted' }, t('detailLoading')) : null,
              detailState === 'error'
                ? h(Alert, {
                  title: t('detailFailed'),
                  message: detailError,
                  retryLabel: t('retry'),
                  onRetry: () => { void openTable(selected) },
                })
                : null,
              detailState === 'ready' && detail !== null
                ? h(React.Fragment, null,
                  tab === 'columns' ? h(ColumnsTable, { t, columns: detail.columns }) : null,
                  tab === 'indexes' ? h(IndexTable, { t, indexes: detail.indexes }) : null,
                  tab === 'ddl'
                    ? (typeof detail.ddl === 'string' && detail.ddl !== ''
                      ? h('pre', { className: 'dbx-ddl' }, detail.ddl)
                      : h('p', { className: 'dbx-muted' }, t('ddlUnavailable')))
                    : null)
                : null)))

      const connectionsScreen = h('div', { className: 'dbx-home' },
        // The panel already draws its own title and subtitle above this, so the
        // head bar here only carries the add button at the top right.
        h('div', { className: 'dbx-home-head' },
          h('button', { type: 'button', className: 'dbx-btn dbx-btn-primary', disabled: connecting, onClick: startNew }, t('addConnection'))),
        h('div', null,
          h('p', { className: 'dbx-muted dbx-home-sub' }, t('listSubtitle')),
          listError === null ? null : h(Alert, { title: t('errorTitle'), message: listError }),
          saved.connections.length === 0
            ? h('p', { className: 'dbx-muted' }, t('noConnections'))
            : h('ul', { className: 'dbx-conn-list' }, saved.connections.map((profile) => {
              const entrySource = sourceOf(profile.type)
              return h('li', {
                key: profile.id,
                className: 'dbx-conn-item',
                onClick: () => { if (!connecting) void connectProfile(profile, setListError) },
              },
                h('div', { className: 'dbx-conn-main' },
                  h('div', { className: 'dbx-conn-name' }, profile.name || `${entrySource.label} ${profile.host}:${profile.port}`),
                  h('div', { className: 'dbx-conn-sub' },
                    `${entrySource.label} · ${profile.host}:${profile.port}${profile.lastDatabase === '' ? '' : ` / ${profile.lastDatabase}`}`)),
                profile.share !== false ? h('span', { className: 'dbx-conn-tag', title: t('sharedTag') }, 'AI') : null,
                h('button', { type: 'button', className: 'dbx-btn', disabled: connecting, onClick: (e) => { e.stopPropagation(); startEdit(profile) } }, t('edit')),
                h('button', { type: 'button', className: 'dbx-btn dbx-btn-danger', disabled: connecting, onClick: (e) => { e.stopPropagation(); removeProfile(profile.id) } }, t('delete')))
            }))))

      return h('section', { className: 'dbx-page', 'aria-label': t('title') },
        h('style', null, STYLES),
        h('header', { className: 'dbx-head' },
          h('div', { className: 'dbx-head-text' },
            h('h1', null, t('title')),
            h('p', { className: 'dbx-sub' }, summary)),
          h('div', { className: 'dbx-actions' },
            connected
              ? h('button', {
                type: 'button',
                className: 'dbx-btn',
                disabled: tablesState === 'loading' || database === '',
                onClick: () => { void refreshTables() },
              }, t('refresh'))
              : null,
            connected
              ? h('button', { type: 'button', className: 'dbx-btn', onClick: switchConnection }, t('connections'))
              : null)),
        connected
          ? h('div', { className: 'dbx-body' }, tablesPane, detailPane)
          : screen === 'form' && draft !== null
            ? h(ConnectionForm, {
              t,
              draft,
              busy: connecting,
              error: connectError,
              onChange: changeDraft,
              onSubmit: submitForm,
              onCancel: cancelForm,
              testing,
              testResult,
              onTest: testConnection,
            })
            : connectionsScreen)
    }

    return {
      inject: ['slots', 'locale'],
      /**
       * Register this plugin's dictionaries, its sidebar entry and the page it opens.
       * @param {import('@deepseek-ai/cordis').Context} ctx - client root context.
       */
      apply(ctx) {
        ctx.effect(() => ctx.locale.register(NS, { zh: ZH, en: EN }), 'db-browser: dictionaries')
        const translate = ctx.locale.bind(NS)
        /** Mounted page instances; the teardown leaves the page only while one is shown. */
        let mounted = 0
        const onMountChange = (delta) => { mounted = Math.max(0, mounted + delta) }

        ctx.slots.inject('main', () => ctx.slots.register({
          name: 'main',
          key: PANEL_ID,
          locale: NS,
          inject: () => ({ onMountChange }),
        }, StructurePage))

        ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
          name: 'sidebar.panellist',
          id: PANEL_ID,
          order: 30,
          locale: NS,
          label: () => translate('panel'),
        }, DatabaseIcon))

        // Registered last so it is disposed first: the page is still mounted
        // when this runs, which tells it that this plugin owns the selection.
        ctx.effect(() => () => {
          const shown = mounted > 0
          mounted = 0
          if (!shown) return
          // Leave the page only while this plugin's own panel is selected, so
          // unloading never resets another selected panel.
          try {
            ctx.get('layout')?.selectPanel?.(null)
          } catch {
            // A layout already tearing down keeps its own selection.
          }
        }, 'db-browser: page teardown')
      },
    }
  },
})
