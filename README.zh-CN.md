# FastCtx

[English](./README.md) | **简体中文**

FastCtx 通过独立的 stdio MCP 服务 `fastctx-mcp` 向本机 Codex 提供文件工具，也可以作为 Rust 库使用。本版本由 [fraternity-z](https://github.com/Ariember/fastctx) 维护，基于 [yc-duan/fastctx](https://github.com/yc-duan/fastctx) 修改。

| 工具 | 用途 |
| --- | --- |
| `inspect_local_file` | 读取文本、图片和原始字节，控制输出大小。 |
| `grep` | 搜索文件内容，支持过滤与分页。 |
| `glob` | 按 glob 模式查找文件，支持过滤与分页。 |
| `replace` | 预览或执行批量替换，保留文件写入保护。 |
| `delete` | 预览或删除显式指定的文件、空目录和符号链接。 |
| `move` | 在同一文件系统内移动或重命名一个路径项，目标存在时报错。 |
| `create_file` | 创建 UTF-8 文本文件，路径存在时报错。 |

## 通过 Kettu 市场（`.mcpb`）使用

本仓库同时提供轻量级 MCP Bundle（`.mcpb`，通过 `node scripts/build-mcpb.mjs` 构建）用于 Kettu 市场及其他 MCPB 宿主。由于编译后的 `fastctx-mcp` 内嵌 `o200k_base` 词典表（原始约 39 MB、压缩后约 19 MB，超出 Kettu 市场 10 MB 单包上限），`mcpb/launcher.mjs` 会在首次启动时从本仓库对应版本的 GitHub Release 下载匹配平台的预编译二进制，对照 `SHA256SUMS` 校验 SHA-256 后缓存到本地并通过 stdio 启动。也可通过环境变量 `FASTCTX_BIN` 直接指定本地可执行文件路径。

## 相对上游（`yc-duan/fastctx`）的修改说明

与上游 [yc-duan/fastctx](https://github.com/yc-duan/fastctx) 相比，本发行版（[Ariember/fastctx](https://github.com/Ariember/fastctx)，维护者 `fraternity-z`）主要包含以下修改：

- 精简为纯文件工具内核：保留 `inspect_local_file`、`grep`、`glob`、`replace` 及其 `o200k_base` token 预算、原子写入与并发锁保护，移除上游 TUI 控制中心、Bash/后台任务工具、PDF 读取、自更新与上游 npm 封装包。
- 新增文件系统变更工具：`delete`（默认 `dry_run=true` 预览）、`move` 和 `create_file`，与替换服务共用进程内锁和跨进程锁。
- 新增独立 stdio MCP 服务 `fastctx-mcp`（`src/bin/fastctx-mcp.rs`）及 stdio 契约测试（`tests/stdio_contract.rs`），同时保留 CodeyX 原生 Rust 库接口。
- 新增跨平台 GitHub Release 工作流（`.github/workflows/release.yml`）与轻量级 Kettu `.mcpb` 启动器（`mcpb/`）。

## 接入本机 Codex

在仓库根目录打开 Windows PowerShell，用 Cargo 安装服务，再将可执行文件的绝对路径注册到 Codex。请确保 Cargo 的 bin 目录已加入 `PATH`。

```powershell
cargo install --path . --locked --bin fastctx-mcp --force
codex mcp add fastctx -- (Get-Command fastctx-mcp.exe).Source
codex mcp get fastctx
```

最后一条命令显示已注册的程序路径。在项目目录新开一个 Codex 会话，让它用 FastCtx 的 `glob` 查找一个文件。Codex 会启动服务，通过标准输入输出调用工具。

更新时，关闭正在使用该程序的 Codex 会话，更新本仓库的源码，再执行上面的 `cargo install` 命令。下次启动服务时，Codex 会从已注册的路径加载新版本。

文件操作使用服务进程的系统权限。工作目录是默认搜索路径，传入绝对路径也可以访问该目录以外的文件，包括写入、移动和删除。

## 文件增删与移动

所有修改路径必须是绝对路径。`delete`、`move` 和 `create_file` 与替换服务共用进程内锁和跨进程锁，直接处理路径项，不解码已有文件内容。

- `delete({"paths": ["/absolute/path/file.txt", "/absolute/path/empty-directory"]})` 默认预览，显式设置 `"dry_run": false` 才执行。支持文件和空目录，非空目录报错。符号链接只删除链接本身，保留目标，支持失效链接和目录链接。按请求顺序逐项处理；某项失败不会撤销已完成的删除，也不会阻止后续项目继续处理。末行用 `Complete` 或 `Partial` 报告总数；报告过长时提示列表截断，需要完整逐项明细时应缩小批次。只接受显式路径，不展开 glob，也不应用忽略规则。
- `move({"source": "/absolute/path/old", "destination": "/absolute/path/new"})` 移动文件、目录或符号链接。目标父目录必须已存在；目标已存在时报错，包括失效链接。通过同一文件系统内的重命名完成移动，不回退到复制。
- `create_file({"path": "/absolute/path/new.txt", "content": "hello\n"})` 原样写入 UTF-8 内容，不额外添加 BOM 或换行。父目录必须已存在，目标路径必须不存在，包括符号链接。已有文本通过 `replace` 修改。

## CodeyX 接入

CodeyX 负责 `codey-fastctx` 工作进程的生命周期、请求传输和取消，并通过 Codex 原生工具接口将本库的工具注册到 `codey_fastctx` 命名空间。

工作进程使用 `fastctx::server::FastCtxServer::new()`、`tool_definitions()` 和 `rmcp::ServerHandler` 调用接口。`rmcp` 类型属于 Rust API 的一部分；CodeyX 在原生工作进程内直接调用处理函数。

CodeyX 在工作区 `Cargo.toml` 中固定本库的 Git revision。采用本库变更时，需要更新该 revision 和 CodeyX 的 `Cargo.lock`，并运行工作进程的原生工具测试。修改另一份 FastCtx 检出目录不会改变已经固定的依赖。

文件操作使用工作进程的系统权限。CodeyX 负责工具可用性和执行上下文的权限边界；修改工具可以创建、写入、移动和删除路径项。

## 开发

```console
cargo fmt --all -- --check
cargo check --locked --all-targets
cargo test --locked --all-targets
cargo build --locked --release --lib --bin fastctx-mcp
```

问题反馈和贡献请提交到[本仓库](https://github.com/Ariember/fastctx/issues)，参见 [CONTRIBUTING.md](./CONTRIBUTING.md)。

## 许可

FastCtx 采用 [Apache License 2.0](./LICENSE-APACHE)。再分发时须保留 [NOTICE](./NOTICE) 和适用的[第三方声明](./THIRD_PARTY_LICENSES_RUST.md)。

This product includes FastCtx
(https://github.com/yc-duan/fastctx), Copyright (c) 2026 yc-duan,
used under the Apache License 2.0.

FastCtx is redistributed and/or modified here by the maintainer of
this distribution. Any such change is that maintainer's own work
and their sole responsibility. It is not endorsed by, not
supported by, and not attributable to the author of FastCtx, who
accepts no liability of any kind arising from this distribution or
from anything built on top of it.
