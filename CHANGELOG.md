# Changelog

All notable changes to this project are documented in this file. The format is
based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this
project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [2.2.2] - 2026-12-17

### Changed
- The connection list now has the same layout as the SSH terminal: the add
  button sits at the top right of a head bar, the list is full width, and
  each connection is one row card with its `AI` tag and actions on the
  right. Clicking anywhere on a row connects; the buttons stop the event.
## [2.2.1] - 2026-12-17

### Changed
- The saved-connection list uses one card per row, the same shape as the SSH
  terminal: name and details on the left, an `AI` tag for a shared connection
  and the actions on the right. "Shared" used to be a word inside the subtitle.
## [2.2.0] - 2026-12-17

### Added
- Per-connection **允许 AI 工具写入此连接** switch; `db_query` is read-only by
  default and only runs `SELECT`/`SHOW`/`EXPLAIN`/`DESCRIBE` until it is on.
- Connection passwords are stored as DSH credential records
  (`dsh-db-browser/<connection-id>`) instead of plaintext in
  `connections.json` and the page's localStorage. An older plaintext catalog is
  migrated on first load.
- PostgreSQL, Oracle and DM now enforce a 60 s statement timeout.
- SQL Server encrypts by default and accepts a self-signed certificate.
- `engines.dsh` requirement, MIT `LICENSE`, CI workflow, `TODO.md`.

### Fixed
- A saved password no longer disappears after a restart: the page omits the
  password field when it holds none, and the Host keeps the stored one.

### Changed
- Package renamed to `@xiangyaoan/dsh-db-browser`; the plugin id is
  `dsh-db-browser`.

[Unreleased]: https://github.com/xiangyaoan/dsh-db-browser/compare/v2.2.0...HEAD
[2.2.0]: https://github.com/xiangyaoan/dsh-db-browser/compare/v2.1.0...v2.2.0
