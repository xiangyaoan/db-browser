# 数据库浏览器 / Database browser

A left-sidebar database browser for DeepSeek Harness. Save any number of
connections to MySQL, PostgreSQL, Oracle, 达梦 DM or SQL Server, pick one from
the connection list to open, list every database or schema the account may use,
switch between them, and browse tables, columns, keys, indexes and (when the
source provides it) the CREATE statement. The Host half also registers three
model tools — `db_connections`, `db_schema` and `db_query` — so an agent can
read and run SQL on the connections the user shared with it.

## Install

1. `git clone https://github.com/xiangyaoan/dsh-db-browser.git` (or the Gitee
   mirror `https://gitee.com/xiangyaoan/dsh-db-browser.git`); the folder is the
   package.
2. In DeepSeek Harness open **Plugins**, choose **Add plugin**, and pick that folder.
3. Refresh the page; **数据库浏览器** appears in the left sidebar.

The package declares its driver dependencies (`pg`, `oracledb` thin mode,
`mssql`, `dmdb`) and ships a `pnpm-lock.yaml`; installing the folder lets the
plugin manager run `pnpm install` for them. MySQL/MariaDB uses the bundled
wire-protocol client and needs no dependency. It requires DeepSeek Harness
`^0.3.0-rc.3` (`engines.dsh`) and the Harness credential store.

## Usage

1. The page opens on the **connection list**: each saved connection shows its
   name, data source, host:port and last opened database/schema. Click a row to
   connect, use **修改连接** to edit it, **删除** to remove it.
   **新增连接** opens the form.
2. In the form pick the data source (MySQL / PostgreSQL / Oracle / 达梦 DM /
   SQL Server), give the connection a **名称** (alias), and fill host, port,
   user, password and the source-specific field (Oracle service name/SID,
   PostgreSQL/SQL Server initial database). Port follows the selected source.
3. **测试连接** probes the server and reports its version and account; **保存并连接**
   saves the profile and connects; **取消** returns to the list.
4. After connecting, the page lists the databases the account may use (or the
   schemas/owners on Oracle and DM) and opens the last one used. Pick a table to
   read its columns, indexes and CREATE statement; **刷新**, **重新读取** and the
   selector at the top of the table list refresh or switch.
5. **连接列表** returns to the list; the MySQL-only plugin's old settings and
   the previous single-connection storage are migrated automatically on first
   open.

What "database" means per source:

| Source | List shown | Table names |
|:--|:--|:--|
| MySQL / MariaDB | databases (`SHOW DATABASES`) | bare table name |
| PostgreSQL | databases (`pg_database`) | `schema.table` outside `public` |
| Oracle | schemas/owners with tables or views the account can see | bare table name |
| 达梦 DM | schemas/owners (`ALL_OBJECTS`) | bare table name |
| SQL Server | databases (`sys.databases`, `HAS_DBACCESS`) | `schema.table` outside `dbo` |

## Model tools

| Tool | What it does |
|:--|:--|
| `db_connections` | Lists the shared connections: id, alias, data source, host, port, last database/schema (never the password). |
| `db_schema` | Lists databases/schemas, a database's tables and views, or one table's columns, indexes and CREATE statement. |
| `db_query` | Runs one SQL statement and returns the result set (columns, rows) or the affected row count. By default the connection is read-only and only `SELECT`/`SHOW`/`EXPLAIN`/`DESCRIBE` run; `INSERT`, `UPDATE`, `DELETE` and DDL are refused until the connection is marked **允许 AI 工具写入此连接** in the page. |

Each connection has its own **允许 AI 工具使用此连接** tick. Every page request
carries the current set of ticked connections as a catalog; the Host mirrors it
to one owner-readable file at `$DSH_HOME/db-browser/connections.json` (the
previous `db-browser/connection.json` and `mysql-browser/connection.json` are
read as a fallback until the first catalog arrives). Unticking a connection and
touching the page again removes it from the file.

With exactly one shared connection the tools act on it without an argument. With
several, `db_schema` and `db_query` require the `connection` argument — an id,
an alias, a database/schema name or a host substring; an ambiguous or omitted
argument returns the candidate list so the agent asks the user which connection
to use instead of guessing.

`db_query` runs whatever statement the account's own privileges permit once
the connection is marked writable; a read-only connection refuses any
statement that is not a plain read, including one hidden behind comments.
Every statement is bounded by a server-side timeout (60 s on PostgreSQL,
Oracle, DM and SQL Server; 20 s on MySQL) so a locked query cannot hold a tool
call open.

## Secrets

Connection passwords are not written to `connections.json` or the browser's
local storage. Each shared connection's password is kept as a DSH credential
record (`ctx.credentials`, keyed `dsh-db-browser/<connection-id>`) in the
Harness credential store; the catalog file holds only host, port, user and
database. A catalog an earlier version left with plaintext passwords is
migrated into the store on first load. The page keeps the password in memory
for the current visit only.

## Limitations

- The page is read-only, but `db_query` is not: it can change and drop data.
- The CREATE statement text is provided by MySQL (`SHOW CREATE TABLE`) and
  attempted on Oracle/DM (`DBMS_METADATA.GET_DDL`); PostgreSQL and SQL Server
  show a note instead.
- The Harness credential store is a file under `$DSH_HOME` readable by your OS
  user; an agent tool process running as that user can read it. That is the
  same boundary every DSH credential has.
- The shared catalog is replaced by the latest page request, so two open pages
  that share different connections overwrite each other's list until the
  surviving page sends another request.
- TLS options are not exposed in the page. PostgreSQL and Oracle use the
  driver defaults; SQL Server encrypts by default and accepts a self-signed or
  internal certificate. A profile may set `encrypt: 'false'` to opt out for a
  trusted network with an old server.
- Oracle needs the service name/SID; a table outside the current schema must be
  opened with its `schema.table` name in tool calls.
- Columns and indexes are read from each engine's dictionary; exotic objects
  (materialized views, synonyms, partitions) are not listed.
