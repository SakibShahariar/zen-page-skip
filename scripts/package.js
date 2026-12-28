const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "..");
const manifest = JSON.parse(fs.readFileSync(path.join(root, "theme.json"), "utf8"));
if (!/^\d+\.\d+\.\d+$/.test(manifest.version || "")) {
  throw new Error("theme.json version must be semantic MAJOR.MINOR.PATCH");
}
// Sine detects mod updates by comparing theme.json `updatedAt` timestamps
// (new Date(installed) < new Date(remote)); a published manifest without a
// valid `updatedAt` can leave installed copies stuck on older code.
if (!manifest.updatedAt || Number.isNaN(Date.parse(manifest.updatedAt))) {
  throw new Error("theme.json updatedAt must be a valid ISO timestamp for Sine update detection");
}
const versionSource = fs.readFileSync(path.join(root, "src/00-url-patterns.js"), "utf8");
const modVersion = /const MOD_VERSION = "([^"]+)";/.exec(versionSource)?.[1];
if (modVersion !== manifest.version) {
  throw new Error(`MOD_VERSION (${modVersion}) does not match theme.json version (${manifest.version})`);
}

const sourceDirectory = path.join(root, "src");
const modules = fs.readdirSync(sourceDirectory)
  .filter((name) => /^\d{2}-.+\.js$/.test(name))
  .sort();
const generated = modules.map((name) => fs.readFileSync(path.join(sourceDirectory, name), "utf8")).join("");
if (fs.readFileSync(path.join(root, "script.uc.js"), "utf8") !== generated) {
  throw new Error("script.uc.js is out of date. Run: node scripts/build.js");
}

const files = [
  "theme.json",
  "preferences.json",
  "script.uc.js",
  "README.md",
  "LICENSE",
  "CHANGELOG.md",
  "docs/CONFIGURATION.md",
  "docs/COMPATIBILITY.md"
];
const stageDirectory = path.join(root, "dist", `${manifest.id}-${manifest.version}`);
fs.rmSync(stageDirectory, { recursive: true, force: true });
fs.mkdirSync(stageDirectory, { recursive: true });

const checksumLines = [];
const entries = [];
for (const relative of files) {
  const sourcePath = path.join(root, relative);
  const data = fs.readFileSync(sourcePath);
  const targetPath = path.join(stageDirectory, relative);
  fs.mkdirSync(path.dirname(targetPath), { recursive: true });
  fs.writeFileSync(targetPath, data);
  const hash = crypto.createHash("sha256").update(data).digest("hex");
  checksumLines.push(`${hash}  ${relative}`);
  entries.push({ name: relative, data });
}
const checksums = checksumLines.join("\n") + "\n";
fs.writeFileSync(path.join(stageDirectory, "SHA256SUMS"), checksums);
entries.push({ name: "SHA256SUMS", data: Buffer.from(checksums, "utf8") });

const crcTable = Array.from({ length: 256 }, (_unused, index) => {
  let value = index;
  for (let bit = 0; bit < 8; bit++) value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
  return value >>> 0;
});
function crc32(data) {
  let crc = 0xffffffff;
  for (const byte of data) crc = crcTable[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

const localParts = [];
const centralParts = [];
let offset = 0;
for (const entry of entries) {
  const name = Buffer.from(entry.name, "utf8");
  const crc = crc32(entry.data);
  const dosTime = 0;
  const dosDate = (1980 - 1980) << 9 | 1 << 5 | 1;
  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50, 0);
  local.writeUInt16LE(20, 4);
  local.writeUInt16LE(0x800, 6);
  local.writeUInt16LE(0, 8);
  local.writeUInt16LE(dosTime, 10);
  local.writeUInt16LE(dosDate, 12);
  local.writeUInt32LE(crc, 14);
  local.writeUInt32LE(entry.data.length, 18);
  local.writeUInt32LE(entry.data.length, 22);
  local.writeUInt16LE(name.length, 26);
  local.writeUInt16LE(0, 28);
  localParts.push(local, name, entry.data);

  const central = Buffer.alloc(46);
  central.writeUInt32LE(0x02014b50, 0);
  central.writeUInt16LE(20, 4);
  central.writeUInt16LE(20, 6);
  central.writeUInt16LE(0x800, 8);
  central.writeUInt16LE(0, 10);
  central.writeUInt16LE(dosTime, 12);
  central.writeUInt16LE(dosDate, 14);
  central.writeUInt32LE(crc, 16);
  central.writeUInt32LE(entry.data.length, 20);
  central.writeUInt32LE(entry.data.length, 24);
  central.writeUInt16LE(name.length, 28);
  central.writeUInt32LE(offset, 42);
  centralParts.push(central, name);
  offset += local.length + name.length + entry.data.length;
}
const centralSize = centralParts.reduce((sum, part) => sum + part.length, 0);
const end = Buffer.alloc(22);
end.writeUInt32LE(0x06054b50, 0);
end.writeUInt16LE(entries.length, 8);
end.writeUInt16LE(entries.length, 10);
end.writeUInt32LE(centralSize, 12);
end.writeUInt32LE(offset, 16);
const zip = Buffer.concat([...localParts, ...centralParts, end]);
const zipPath = path.join(root, "dist", `${manifest.id}-${manifest.version}.zip`);
fs.writeFileSync(zipPath, zip);
const zipHash = crypto.createHash("sha256").update(zip).digest("hex");
console.log(`Packaged ${path.relative(root, zipPath)} (${zip.length} bytes, sha256 ${zipHash})`);
console.log(`Staged mod files in ${path.relative(root, stageDirectory)}/ with SHA256SUMS`);
