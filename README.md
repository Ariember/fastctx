# FastCtx

**English** | [简体中文](./README.zh-CN.md)

FastCtx provides local file tools for Codex through a standalone stdio MCP server, `fastctx-mcp`. The same tools are available as a Rust library. This distribution is maintained by [fraternity-z](https://github.com/Ariember/fastctx) and derives from [yc-duan/fastctx](https://github.com/yc-duan/fastctx).

| Tool | Purpose |
| --- | --- |
| `inspect_local_file` | Read text, images, and raw bytes with bounded output. |
| `grep` | Search file contents with filters and pagination. |
| `glob` | Find files with glob patterns, filters, and pagination. |
| `replace` | Preview or apply batch replacements with file-write safeguards. |
| `delete` | Preview or delete explicit files, empty directories, and symbolic links. |
| `move` | Move or rename one entry within a filesystem, refusing existing destinations. |
| `create_file` | Create a UTF-8 text file, refusing existing paths. |

## Use via Kettu Marketplace (`.mcpb`)

This repository also ships a lightweight MCP Bundle (`.mcpb`, built with `node scripts/build-mcpb.mjs`) for Kettu Marketplace and other MCPB hosts. Because the compiled `fastctx-mcp` binary embeds the `o200k_base` dictionary (~39 MB raw / ~19 MB compressed, above Kettu Marketplace's 10 MB bundle limit), `mcpb/launcher.mjs` downloads the matching platform binary from this repository's GitHub Release, verifies its SHA-256 against `SHA256SUMS`, caches it locally, and starts `fastctx-mcp` over stdio. Set `FASTCTX_BIN` to point to a local executable directly.

## Modifications from upstream (`yc-duan/fastctx`)

Compared with upstream [yc-duan/fastctx](https://github.com/yc-duan/fastctx), this distribution maintained by [fraternity-z](https://github.com/Ariember/fastctx) makes the following changes:

- Retains the core Rust file tools (`inspect_local_file`, `grep`, `glob`, `replace`) with exact `o200k_base` token budgeting, atomic writes, and concurrency locks, while removing the upstream TUI control center, Bash/background job tools, PDF reader, self-updater, and upstream npm packages.
- Adds `delete` (preview by default via `dry_run=true`), `move`, and `create_file` sharing the replacement service's in-process and cross-process locks.
- Adds the standalone `fastctx-mcp` stdio MCP server (`src/bin/fastctx-mcp.rs`) and stdio contract tests (`tests/stdio_contract.rs`) alongside the CodeyX native Rust library API.
- Adds the cross-platform GitHub Release workflow (`.github/workflows/release.yml`) and lightweight Kettu `.mcpb` launcher (`mcpb/`).

## Use with local Codex

From the repository root in Windows PowerShell, install the server with Cargo and register its absolute path with Codex. Cargo's bin directory must be on your `PATH`.

```powershell
cargo install --path . --locked --bin fastctx-mcp --force
codex mcp add fastctx -- (Get-Command fastctx-mcp.exe).Source
codex mcp get fastctx
```

The last command shows the registered executable. Start a new Codex session in your project and ask it to use FastCtx to find a file with `glob`. Codex starts the server and communicates over standard input and output.

To update, close any Codex sessions using the executable, update this checkout, and rerun the `cargo install` command above. Codex uses the updated executable at the registered path the next time it starts the server.

File operations use the server process's operating-system permissions. The working directory provides a default search path. Absolute paths can address files outside it, including for writes, moves, and deletions.

## Filesystem mutations

All mutation paths must be absolute. `delete`, `move`, and `create_file` share the replacement service's in-process and cross-process locks. They operate on filesystem entries without decoding existing content.

- `delete({"paths": ["/absolute/path/file.txt", "/absolute/path/empty-directory"]})` previews by default. Set `"dry_run": false` explicitly to execute. Files and empty directories are supported; non-empty directories fail. Symbolic links, including dangling links and directory links, are removed themselves, preserving their targets. Each entry is processed in request order; a failed entry does not undo completed deletions or prevent later entries from being processed. The final `Complete` or `Partial` line reports totals; oversized reports identify truncation. Use smaller batches for full per-entry detail. Paths are explicit: there is no glob expansion or ignore filtering.
- `move({"source": "/absolute/path/old", "destination": "/absolute/path/new"})` moves a file, directory, or symbolic link. The destination's parent must exist; an existing destination, including a dangling link, is an error. Moves use a same-filesystem rename without a copy fallback.
- `create_file({"path": "/absolute/path/new.txt", "content": "hello\n"})` writes UTF-8 content verbatim, without adding a BOM or newline. The parent must exist and the destination must be absent, including symbolic links. Existing text is edited with `replace`.

## CodeyX integration

CodeyX owns the `codey-fastctx` sidecar, its process lifecycle, request framing, and cancellation. It publishes the library's tools in the `codey_fastctx` namespace through the Codex native tool interface.

The sidecar uses `fastctx::server::FastCtxServer::new()`, `tool_definitions()`, and the `rmcp::ServerHandler` call interface. The `rmcp` types remain part of this Rust API; CodeyX invokes the handlers directly within its native worker.

CodeyX pins this library to a Git revision in its workspace `Cargo.toml`. To adopt a library change, update that revision and CodeyX's `Cargo.lock`, then run the sidecar's native tool tests. Editing a separate FastCtx checkout does not change the pinned dependency.

File operations run with the worker's operating-system permissions. CodeyX controls tool availability and the permitted execution context; mutation tools can create, write, move, and delete filesystem entries.

## Development

```console
cargo fmt --all -- --check
cargo check --locked --all-targets
cargo test --locked --all-targets
cargo build --locked --release --lib --bin fastctx-mcp
```

Issues and contributions belong in [this repository](https://github.com/Ariember/fastctx/issues). See [CONTRIBUTING.md](./CONTRIBUTING.md).

## License

FastCtx uses the [Apache License 2.0](./LICENSE-APACHE). Preserve the [NOTICE](./NOTICE) and applicable [third-party notices](./THIRD_PARTY_LICENSES_RUST.md) when redistributing it.

This product includes FastCtx
(https://github.com/yc-duan/fastctx), Copyright (c) 2026 yc-duan,
used under the Apache License 2.0.

FastCtx is redistributed and/or modified here by the maintainer of
this distribution. Any such change is that maintainer's own work
and their sole responsibility. It is not endorsed by, not
supported by, and not attributable to the author of FastCtx, who
accepts no liability of any kind arising from this distribution or
from anything built on top of it.
