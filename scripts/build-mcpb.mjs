#!/usr/bin/env node
// Modified for Ariember/fastctx: build the lightweight Kettu .mcpb bundle with zero external deps.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import zlib from "node:zlib";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "..");

function parseArgs(argv) {
  let outDir = path.join(repoRoot, "dist");
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--out-dir" && argv[i + 1]) {
      outDir = path.resolve(argv[i + 1]);
      i++;
    }
  }
  return { outDir };
}

// Standard CRC-32 table for ZIP entries.
const CRC_TABLE = new Uint32Array(256);
for (let i = 0; i < 256; i++) {
  let c = i;
  for (let k = 0; k < 8; k++) {
    c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  CRC_TABLE[i] = c >>> 0;
}

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function buildZip(entries) {
  const localParts = [];
  const centralParts = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBuf = Buffer.from(entry.name, "utf8");
    const rawBuf = entry.data;
    const compressedBuf = zlib.deflateRawSync(rawBuf, { level: 9 });
    const crc = crc32(rawBuf);
    const mode = entry.executable ? 0o100755 : 0o100644;

    // Local file header (30 bytes + filename)
    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(20, 4); // version needed
    localHeader.writeUInt16LE(0x0800, 6); // UTF-8 filename flag
    localHeader.writeUInt16LE(8, 8); // deflate
    localHeader.writeUInt16LE(0, 10); // mod time
    localHeader.writeUInt16LE(0, 12); // mod date
    localHeader.writeUInt32LE(crc, 14);
    localHeader.writeUInt32LE(compressedBuf.length, 18);
    localHeader.writeUInt32LE(rawBuf.length, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);
    localHeader.writeUInt16LE(0, 28); // extra len

    localParts.push(localHeader, nameBuf, compressedBuf);

    // Central directory header (46 bytes + filename)
    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0);
    centralHeader.writeUInt16LE((3 << 8) | 20, 4); // Unix creator, v2.0
    centralHeader.writeUInt16LE(20, 6); // version needed
    centralHeader.writeUInt16LE(0x0800, 8); // UTF-8
    centralHeader.writeUInt16LE(8, 10); // deflate
    centralHeader.writeUInt16LE(0, 12);
    centralHeader.writeUInt16LE(0, 14);
    centralHeader.writeUInt32LE(crc, 16);
    centralHeader.writeUInt32LE(compressedBuf.length, 20);
    centralHeader.writeUInt32LE(rawBuf.length, 24);
    centralHeader.writeUInt16LE(nameBuf.length, 28);
    centralHeader.writeUInt16LE(0, 30);
    centralHeader.writeUInt16LE(0, 32);
    centralHeader.writeUInt16LE(0, 34);
    centralHeader.writeUInt16LE(0, 36);
    centralHeader.writeUInt32LE((mode << 16) >>> 0, 38);
    centralHeader.writeUInt32LE(offset, 42);

    centralParts.push(centralHeader, nameBuf);
    offset += localHeader.length + nameBuf.length + compressedBuf.length;
  }

  const centralDir = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralDir.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, centralDir, eocd]);
}

function main() {
  const { outDir } = parseArgs(process.argv.slice(2));
  const manifestPath = path.join(repoRoot, "mcpb", "manifest.json");
  const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  const cargoToml = fs.readFileSync(path.join(repoRoot, "Cargo.toml"), "utf8");
  const cargoVersionMatch = /^version\s*=\s*"([^"]+)"/m.exec(cargoToml);
  if (!cargoVersionMatch || cargoVersionMatch[1] !== manifest.version) {
    throw new Error(
      `Version mismatch: Cargo.toml has ${cargoVersionMatch?.[1]}, mcpb/manifest.json has ${manifest.version}`
    );
  }

  const files = [
    { src: "mcpb/manifest.json", dest: "manifest.json" },
    { src: "mcpb/launcher.mjs", dest: "launcher.mjs", executable: true },
    { src: "README.md", dest: "README.md" },
    { src: "README.zh-CN.md", dest: "README.zh-CN.md" },
    { src: "LICENSE-APACHE", dest: "LICENSE-APACHE" },
    { src: "NOTICE", dest: "NOTICE" },
    { src: "THIRD_PARTY_LICENSES.md", dest: "THIRD_PARTY_LICENSES.md" },
    { src: "THIRD_PARTY_LICENSES_RUST.md", dest: "THIRD_PARTY_LICENSES_RUST.md" },
  ];

  const entries = files.map((file) => ({
    name: file.dest,
    data: fs.readFileSync(path.join(repoRoot, file.src)),
    executable: Boolean(file.executable),
  }));

  fs.mkdirSync(outDir, { recursive: true });
  const outPath = path.join(outDir, `fastctx-mcp-${manifest.version}.mcpb`);
  const zipBuf = buildZip(entries);
  fs.writeFileSync(outPath, zipBuf);
  console.log(`Built ${outPath} (${zipBuf.length} bytes, ${entries.length} files)`);
}

main();
