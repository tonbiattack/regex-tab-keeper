#!/usr/bin/env node
/**
 * Chrome ウェブストアへアップロードする ZIP を作る。
 * 使い方: node scripts/build-dist.mjs
 */
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";

const root = process.cwd();
const manifest = JSON.parse(fs.readFileSync(path.join(root, "manifest.json"), "utf8"));

const files = [
  "manifest.json",
  "core.js",
  "matcher-client.js",
  "matcher-worker.js",
  "background.js",
  "popup.html",
  "popup.js",
  "popup.css"
];

const iconsDir = path.join(root, "icons");
if (fs.existsSync(iconsDir)) {
  for (const name of fs.readdirSync(iconsDir)) {
    files.push(`icons/${name}`);
  }
}

const crcTable = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buffer) {
  let crc = 0xffffffff;
  for (const byte of buffer) {
    crc = crcTable[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function localHeader(name, data, compressed, crc, method) {
  const header = Buffer.alloc(30);
  header.writeUInt32LE(0x04034b50, 0);
  header.writeUInt16LE(20, 4);
  header.writeUInt16LE(0x0800, 6); // UTF-8
  header.writeUInt16LE(method, 8);
  header.writeUInt16LE(0, 10);
  header.writeUInt16LE(0, 12);
  header.writeUInt32LE(crc, 14);
  header.writeUInt32LE(compressed.length, 18);
  header.writeUInt32LE(data.length, 22);
  header.writeUInt16LE(name.length, 26);
  header.writeUInt16LE(0, 28);
  return header;
}

function centralHeader(name, data, compressed, crc, method, offset) {
  const header = Buffer.alloc(46);
  header.writeUInt32LE(0x02014b50, 0);
  header.writeUInt16LE(20, 4);
  header.writeUInt16LE(20, 6);
  header.writeUInt16LE(0x0800, 8);
  header.writeUInt16LE(method, 10);
  header.writeUInt16LE(0, 12);
  header.writeUInt16LE(0, 14);
  header.writeUInt32LE(crc, 16);
  header.writeUInt32LE(compressed.length, 20);
  header.writeUInt32LE(data.length, 24);
  header.writeUInt16LE(name.length, 28);
  header.writeUInt16LE(0, 30);
  header.writeUInt16LE(0, 32);
  header.writeUInt16LE(0, 34);
  header.writeUInt16LE(0, 36);
  header.writeUInt32LE(0, 38);
  header.writeUInt32LE(offset, 42);
  return header;
}

const chunks = [];
const entries = [];
let offset = 0;

for (const relative of files) {
  const absolute = path.join(root, relative);
  const data = fs.readFileSync(absolute);
  const deflated = zlib.deflateRawSync(data, { level: 9 });
  const method = deflated.length < data.length ? 8 : 0;
  const body = method === 8 ? deflated : data;
  const crc = crc32(data);
  const name = Buffer.from(relative, "utf8");

  const local = Buffer.concat([localHeader(name, data, body, crc, method), name, body]);
  chunks.push(local);
  entries.push({ name, data, body, crc, method, offset });
  offset += local.length;
}

const centralStart = offset;
for (const entry of entries) {
  const central = Buffer.concat([
    centralHeader(entry.name, entry.data, entry.body, entry.crc, entry.method, entry.offset),
    entry.name
  ]);
  chunks.push(central);
  offset += central.length;
}
const centralSize = offset - centralStart;

const eocd = Buffer.alloc(22);
eocd.writeUInt32LE(0x06054b50, 0);
eocd.writeUInt16LE(0, 4);
eocd.writeUInt16LE(0, 6);
eocd.writeUInt16LE(entries.length, 8);
eocd.writeUInt16LE(entries.length, 10);
eocd.writeUInt32LE(centralSize, 12);
eocd.writeUInt32LE(centralStart, 16);
eocd.writeUInt16LE(0, 20);
chunks.push(eocd);

const distDir = path.join(root, "dist");
fs.mkdirSync(distDir, { recursive: true });
const outFile = path.join(distDir, `regex-tab-keeper-${manifest.version}.zip`);
fs.writeFileSync(outFile, Buffer.concat(chunks));

console.log(`Wrote ${path.relative(root, outFile)} (${entries.length} files, ${fs.statSync(outFile).size} bytes)`);
for (const entry of entries) {
  console.log(`  ${entry.name}`);
}
