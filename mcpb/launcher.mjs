#!/usr/bin/env node
// Modified for Ariember/fastctx: Kettu MCPB stdio launcher for fastctx-mcp.
// Downloads and SHA-256-verifies the platform binary from GitHub Releases on first run.
// IMPORTANT: Never write to stdout; MCP stdio transport reserves stdout exclusively for JSON-RPC.

import { createHash } from "node:crypto";
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const manifest = JSON.parse(fs.readFileSync(path.join(__dirname, "manifest.json"), "utf8"));

const VERSION = manifest.version;
const TAG = `v${VERSION}`;
const REPO = process.env.FASTCTX_RELEASE_REPO || "Ariember/fastctx";
const RELEASE_BASE_URL =
  process.env.FASTCTX_RELEASE_BASE_URL ||
  `https://github.com/${REPO}/releases/download/${TAG}`;

const PLATFORM_TARGETS = {
  "win32:x64": {
    target: "x86_64-pc-windows-msvc",
    ext: "zip",
    bin: "fastctx-mcp.exe",
  },
  "win32:arm64": {
    target: "aarch64-pc-windows-msvc",
    ext: "zip",
    bin: "fastctx-mcp.exe",
  },
  "linux:x64": {
    target: "x86_64-unknown-linux-gnu",
    ext: "tar.gz",
    bin: "fastctx-mcp",
  },
  "darwin:arm64": {
    target: "aarch64-apple-darwin",
    ext: "tar.gz",
    bin: "fastctx-mcp",
  },
  "darwin:x64": {
    target: "x86_64-apple-darwin",
    ext: "tar.gz",
    bin: "fastctx-mcp",
  },
};

function logErr(message) {
  process.stderr.write(`[fastctx-mcpb] ${message}\n`);
}

function isRegularFile(filePath) {
  try {
    return fs.statSync(filePath).isFile();
  } catch {
    return false;
  }
}

function cacheRootDir() {
  if (process.env.FASTCTX_CACHE_DIR) {
    return process.env.FASTCTX_CACHE_DIR;
  }
  if (process.platform === "win32") {
    const base =
      process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local");
    return path.join(base, "fastctx-mcpb");
  }
  if (process.platform === "darwin") {
    return path.join(os.homedir(), "Library", "Caches", "fastctx-mcpb");
  }
  const base = process.env.XDG_CACHE_HOME || path.join(os.homedir(), ".cache");
  return path.join(base, "fastctx-mcpb");
}

function findLocalFallback(binName) {
  const cargoBin = path.join(os.homedir(), ".cargo", "bin", binName);
  if (isRegularFile(cargoBin)) {
    return cargoBin;
  }
  const pathEnv = process.env.PATH || "";
  for (const dir of pathEnv.split(path.delimiter)) {
    if (!dir) continue;
    const candidate = path.join(dir, binName);
    if (isRegularFile(candidate)) {
      return candidate;
    }
  }
  return null;
}

function authHeaders() {
  const headers = {
    "User-Agent": `fastctx-mcpb/${VERSION}`,
  };
  const token = process.env.FASTCTX_GITHUB_TOKEN || process.env.GITHUB_TOKEN;
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  return headers;
}

async function fetchBuffer(url, timeoutMs = 120_000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, {
      headers: authHeaders(),
      redirect: "follow",
      signal: controller.signal,
    });
    if (!response.ok) {
      throw new Error(`HTTP ${response.status} ${response.statusText} for ${url}`);
    }
    return Buffer.from(await response.arrayBuffer());
  } finally {
    clearTimeout(timer);
  }
}

function parseSha256Sums(content, expectedFilename) {
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const match = /^([a-fA-F0-9]{64})\s+\*?(.+)$/.exec(line);
    if (!match) continue;
    const [, digest, name] = match;
    if (path.basename(name.trim()) === expectedFilename) {
      return digest.toLowerCase();
    }
  }
  return null;
}

function extractArchive(archivePath, ext, destDir) {
  if (ext === "tar.gz") {
    const res = spawnSync("tar", ["-xzf", archivePath, "-C", destDir], {
      stdio: ["ignore", "ignore", "pipe"],
      windowsHide: true,
    });
    if (res.status !== 0) {
      throw new Error(
        `tar extraction failed (${res.status}): ${res.stderr?.toString("utf8") || ""}`
      );
    }
    return;
  }

  // .zip on Windows: try bsdtar first (built into Windows 10/11), then PowerShell Expand-Archive.
  const tarRes = spawnSync("tar", ["-xf", archivePath, "-C", destDir], {
    stdio: ["ignore", "ignore", "pipe"],
    windowsHide: true,
  });
  if (tarRes.status === 0) {
    return;
  }

  const psEscape = (value) => value.replace(/'/g, "''");
  const psCmd = `Expand-Archive -LiteralPath '${psEscape(archivePath)}' -DestinationPath '${psEscape(destDir)}' -Force`;
  const psRes = spawnSync(
    "powershell.exe",
    ["-NoLogo", "-NoProfile", "-NonInteractive", "-Command", psCmd],
    {
      stdio: ["ignore", "ignore", "pipe"],
      windowsHide: true,
    }
  );
  if (psRes.status !== 0) {
    throw new Error(
      `zip extraction failed (${psRes.status}): ${psRes.stderr?.toString("utf8") || ""}`
    );
  }
}

async function ensureReleaseBinary(spec) {
  const versionDir = path.join(cacheRootDir(), TAG, spec.target);
  const cachedBin = path.join(versionDir, spec.bin);
  if (isRegularFile(cachedBin)) {
    return cachedBin;
  }

  const archiveName = `fastctx-mcp-${spec.target}.${spec.ext}`;
  const sumsUrl = `${RELEASE_BASE_URL}/SHA256SUMS`;
  const archiveUrl = `${RELEASE_BASE_URL}/${archiveName}`;

  logErr(`Downloading ${archiveName} (${TAG}) from ${REPO}...`);
  const sumsText = (await fetchBuffer(sumsUrl, 30_000)).toString("utf8");
  const expectedSha = parseSha256Sums(sumsText, archiveName);
  if (!expectedSha) {
    throw new Error(`SHA256SUMS at ${sumsUrl} does not list ${archiveName}`);
  }

  const archiveBuf = await fetchBuffer(archiveUrl, 180_000);
  const actualSha = createHash("sha256").update(archiveBuf).digest("hex");
  if (actualSha !== expectedSha) {
    throw new Error(
      `SHA-256 mismatch for ${archiveName}: expected ${expectedSha}, got ${actualSha}`
    );
  }

  fs.mkdirSync(versionDir, { recursive: true });
  const stageDir = fs.mkdtempSync(path.join(versionDir, ".stage-"));
  const archiveFile = path.join(stageDir, archiveName);
  const extractDir = path.join(stageDir, "extract");
  fs.mkdirSync(extractDir, { recursive: true });

  try {
    fs.writeFileSync(archiveFile, archiveBuf);
    extractArchive(archiveFile, spec.ext, extractDir);

    const extractedBin = path.join(extractDir, spec.bin);
    if (!isRegularFile(extractedBin)) {
      throw new Error(`Expected ${spec.bin} inside ${archiveName}, but it was not found`);
    }

    if (process.platform !== "win32") {
      fs.chmodSync(extractedBin, 0o755);
    }

    // Copy license/notice files alongside cached binary when present.
    for (const noticeFile of [
      "LICENSE-APACHE",
      "NOTICE",
      "THIRD_PARTY_LICENSES.md",
      "THIRD_PARTY_LICENSES_RUST.md",
    ]) {
      const srcNotice = path.join(extractDir, noticeFile);
      const dstNotice = path.join(versionDir, noticeFile);
      if (isRegularFile(srcNotice) && !isRegularFile(dstNotice)) {
        try {
          fs.copyFileSync(srcNotice, dstNotice);
        } catch {
          // Non-fatal if another concurrent launch already wrote it.
        }
      }
    }

    try {
      fs.renameSync(extractedBin, cachedBin);
    } catch (renameErr) {
      if (!isRegularFile(cachedBin)) {
        // Fallback when rename fails across mounts or Windows locking races.
        fs.copyFileSync(extractedBin, cachedBin);
        if (process.platform !== "win32") {
          fs.chmodSync(cachedBin, 0o755);
        }
      } else if (renameErr?.code !== "EEXIST" && renameErr?.code !== "EPERM") {
        throw renameErr;
      }
    }
    logErr(`Installed verified ${spec.bin} (${TAG}) to ${cachedBin}`);
    return cachedBin;
  } finally {
    fs.rmSync(stageDir, { recursive: true, force: true });
  }
}

async function resolveBinary() {
  if (process.env.FASTCTX_BIN) {
    if (!isRegularFile(process.env.FASTCTX_BIN)) {
      throw new Error(`FASTCTX_BIN does not point to a file: ${process.env.FASTCTX_BIN}`);
    }
    return process.env.FASTCTX_BIN;
  }

  const key = `${process.platform}:${process.arch}`;
  const spec = PLATFORM_TARGETS[key];
  const binName = process.platform === "win32" ? "fastctx-mcp.exe" : "fastctx-mcp";

  if (spec) {
    try {
      return await ensureReleaseBinary(spec);
    } catch (downloadErr) {
      const fallback = findLocalFallback(binName);
      if (fallback) {
        logErr(
          `Release download failed (${downloadErr.message}); falling back to local binary: ${fallback}`
        );
        return fallback;
      }
      throw new Error(
        `Failed to obtain fastctx-mcp ${TAG} (${downloadErr.message}). ` +
          `Install locally with: cargo install --git https://github.com/${REPO}.git --bin fastctx-mcp --locked`
      );
    }
  }

  const fallback = findLocalFallback(binName);
  if (fallback) {
    return fallback;
  }
  throw new Error(
    `No prebuilt fastctx-mcp release binary for ${key}. ` +
      `Build locally with: cargo install --git https://github.com/${REPO}.git --bin fastctx-mcp --locked`
  );
}

async function main() {
  const binPath = await resolveBinary();
  const child = spawn(binPath, process.argv.slice(2), {
    stdio: "inherit",
    windowsHide: true,
  });

  const forwardSignal = (signal) => {
    if (!child.killed) {
      child.kill(signal);
    }
  };
  process.on("SIGINT", () => forwardSignal("SIGINT"));
  process.on("SIGTERM", () => forwardSignal("SIGTERM"));

  child.on("error", (err) => {
    logErr(`Failed to launch ${binPath}: ${err.message}`);
    process.exit(1);
  });

  child.on("exit", (code, signal) => {
    if (signal) {
      process.kill(process.pid, signal);
    } else {
      process.exit(code ?? 0);
    }
  });
}

main().catch((err) => {
  logErr(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
