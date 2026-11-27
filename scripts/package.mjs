// Zips dist/ into release/tldw-for-youtube-<version>.zip: the file to upload to the Chrome
// Web Store, and the download attached to GitHub releases. Run `npm run build` first.
// A minimal ZIP writer (deflate + Node's built-in crc32), so packaging needs no extra
// dependency and works the same on Windows, macOS and Linux.
import { mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { crc32, deflateRawSync } from "node:zlib";

const { version } = JSON.parse(readFileSync("package.json", "utf8"));
const built = JSON.parse(readFileSync("dist/manifest.json", "utf8")).version;
if (built !== version) throw new Error(`dist/ holds version ${built}, package.json says ${version}: run npm run build`);

function walk(dir, base = dir) {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    return statSync(full).isDirectory() ? walk(full, base) : [path.relative(base, full).split(path.sep).join("/")];
  });
}

const files = walk("dist").sort();
const locals = [];
const centrals = [];
let offset = 0;
// Fixed DOS timestamp (1 Jan 2025) so the same input always gives the same zip.
const DOS_TIME = 0;
const DOS_DATE = ((2025 - 1980) << 9) | (1 << 5) | 1;

for (const name of files) {
  const data = readFileSync(path.join("dist", name));
  const packed = deflateRawSync(data, { level: 9 });
  const nameBuf = Buffer.from(name, "utf8");
  const crc = crc32(data);

  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50, 0);
  local.writeUInt16LE(20, 4); // version needed
  local.writeUInt16LE(0x0800, 6); // UTF-8 names
  local.writeUInt16LE(8, 8); // deflate
  local.writeUInt16LE(DOS_TIME, 10);
  local.writeUInt16LE(DOS_DATE, 12);
  local.writeUInt32LE(crc, 14);
  local.writeUInt32LE(packed.length, 18);
  local.writeUInt32LE(data.length, 22);
  local.writeUInt16LE(nameBuf.length, 26);
  locals.push(local, nameBuf, packed);

  const central = Buffer.alloc(46);
  central.writeUInt32LE(0x02014b50, 0);
  central.writeUInt16LE(20, 4); // version made by
  central.writeUInt16LE(20, 6);
  central.writeUInt16LE(0x0800, 8);
  central.writeUInt16LE(8, 10);
  central.writeUInt16LE(DOS_TIME, 12);
  central.writeUInt16LE(DOS_DATE, 14);
  central.writeUInt32LE(crc, 16);
  central.writeUInt32LE(packed.length, 20);
  central.writeUInt32LE(data.length, 24);
  central.writeUInt16LE(nameBuf.length, 28);
  central.writeUInt32LE(offset, 42);
  centrals.push(central, nameBuf);

  offset += local.length + nameBuf.length + packed.length;
}

const centralSize = centrals.reduce((n, b) => n + b.length, 0);
const end = Buffer.alloc(22);
end.writeUInt32LE(0x06054b50, 0);
end.writeUInt16LE(files.length, 8);
end.writeUInt16LE(files.length, 10);
end.writeUInt32LE(centralSize, 12);
end.writeUInt32LE(offset, 16);

mkdirSync("release", { recursive: true });
const out = `release/tldw-for-youtube-${version}.zip`;
writeFileSync(out, Buffer.concat([...locals, ...centrals, end]));
console.log(`${out} (${files.length} files, ${(statSync(out).size / 1024).toFixed(0)} KB)`);
