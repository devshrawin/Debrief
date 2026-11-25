// Everything goes to release/<YYYY-MM-DD>/ (today's date), one folder per day. See docs/VERSIONING.md.
// node scripts/zip.mjs pack-lite -> release/<date>/Debrief-store-lite-v<version>.zip   (same, without extension/models/*.onnx; prints both sizes)
// npm run share    -> release/<date>/Debrief-v<version>.zip   (the file to hand to someone: extension + INSTALL.txt, nothing else)
// npm run pack     -> release/<date>/Debrief-store-v<version>.zip   (the extension folder, built first, manifest at the root,
//                     with the dev-only "key" field removed: the Web Store assigns the extension its own ID)
// npm run src-zip  -> release/Debrief-Pro-v<version>-source.zip   (the source, without node_modules, release, .git, extension/dist, _archive, brag-output, .claude, local, session notes)
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const mode = process.argv[2];
const version = JSON.parse(fs.readFileSync(path.join(root, 'extension', 'manifest.json'), 'utf8')).version;
const today = new Date();
const stamp = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
const outDir = path.join(root, 'release', stamp);
fs.mkdirSync(outDir, { recursive: true });

// A small zip writer (deflate, forward slashes, no "./" prefixes) so the archive opens in Windows Explorer, macOS and unzip alike.
import zlib from 'node:zlib';
function walk(dir, base = dir, skip = []) {
  const out = [];
  for (const name of fs.readdirSync(dir)) {
    const full = path.join(dir, name);
    const rel = path.relative(base, full).split(path.sep).join('/');
    if (skip.some((e) => rel === e || rel.startsWith(`${e}/`) || rel.split('/').includes(e))) continue;
    if (fs.statSync(full).isDirectory()) out.push(...walk(full, base, skip));
    else out.push({ full, rel });
  }
  return out;
}
function zip(out, cwd, excludes = []) {
  fs.rmSync(out, { force: true });
  const files = walk(cwd, cwd, excludes);
  const chunks = [];
  const central = [];
  let offset = 0;
  const dt = new Date();
  const time = (dt.getHours() << 11) | (dt.getMinutes() << 5) | (dt.getSeconds() >> 1);
  const date = ((dt.getFullYear() - 1980) << 9) | ((dt.getMonth() + 1) << 5) | dt.getDate();
  for (const { full, rel } of files) {
    const data = fs.readFileSync(full);
    const comp = zlib.deflateRawSync(data, { level: 9 });
    const useComp = comp.length < data.length;
    const body = useComp ? comp : data;
    const name = Buffer.from(rel, 'utf8');
    const crc = zlib.crc32(data);
    const head = Buffer.alloc(30);
    head.writeUInt32LE(0x04034b50, 0); head.writeUInt16LE(20, 4); head.writeUInt16LE(0x0800, 6); head.writeUInt16LE(useComp ? 8 : 0, 8);
    head.writeUInt16LE(time, 10); head.writeUInt16LE(date, 12); head.writeUInt32LE(crc, 14); head.writeUInt32LE(body.length, 18); head.writeUInt32LE(data.length, 22);
    head.writeUInt16LE(name.length, 26); head.writeUInt16LE(0, 28);
    chunks.push(head, name, body);
    const cen = Buffer.alloc(46);
    cen.writeUInt32LE(0x02014b50, 0); cen.writeUInt16LE(20, 4); cen.writeUInt16LE(20, 6); cen.writeUInt16LE(0x0800, 8); cen.writeUInt16LE(useComp ? 8 : 0, 10);
    cen.writeUInt16LE(time, 12); cen.writeUInt16LE(date, 14); cen.writeUInt32LE(crc, 16); cen.writeUInt32LE(body.length, 20); cen.writeUInt32LE(data.length, 24);
    cen.writeUInt16LE(name.length, 28); cen.writeUInt32LE(offset, 42);
    central.push(cen, name);
    offset += head.length + name.length + body.length;
  }
  const cenBuf = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10); end.writeUInt32LE(cenBuf.length, 12); end.writeUInt32LE(offset, 16);
  fs.writeFileSync(out, Buffer.concat([...chunks, cenBuf, end]));
}

// Content fingerprints, so two zips of one version number can be compared by what is inside (zip bytes differ by timestamp).
import crypto from 'node:crypto';
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
function zipFingerprint(f) {
  const b = fs.readFileSync(f);
  let at = b.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  if (at < 0) throw new Error('no end-of-central-directory record');
  const n = b.readUInt16LE(at + 10);
  at = b.readUInt32LE(at + 16);
  const map = [];
  for (let i = 0; i < n; i++) {
    const method = b.readUInt16LE(at + 10), csize = b.readUInt32LE(at + 20), nl = b.readUInt16LE(at + 28), el = b.readUInt16LE(at + 30), cl = b.readUInt16LE(at + 32), off = b.readUInt32LE(at + 42);
    const name = b.toString('utf8', at + 46, at + 46 + nl);
    const start = off + 30 + b.readUInt16LE(off + 26) + b.readUInt16LE(off + 28);
    const raw = b.subarray(start, start + csize);
    map.push(`${name}:${sha(method === 8 ? zlib.inflateRawSync(raw) : raw)}`);
    at += 46 + nl + el + cl;
  }
  return sha(map.sort().join(';'));
}
function dirFingerprint(dir) {
  return sha(walk(dir).map(({ full, rel }) => `${rel}:${sha(fs.readFileSync(full))}`).sort().join(';'));
}
// One version number must mean one set of contents: refuse to write a store zip whose version already shipped (in another
// day's folder) with different contents. Rebuilding the same day's zip is fine.
function refuseReusedVersion(stage, fileName) {
  // only this build's own versioned file name is compared (Debrief-*-v<version>.zip or Debrief-v<version>.zip); never other zips
  if (!/^Debrief-(?:[\w-]+-)?v[\w.]+\.zip$/.test(fileName) || !fileName.endsWith(`v${version}.zip`)) return;
  const mine = dirFingerprint(stage);
  const rel = path.join(root, 'release');
  for (const d of fs.readdirSync(rel, { withFileTypes: true })) {
    if (!d.isDirectory() || d.name === stamp || d.name.startsWith('.')) continue;
    const other = path.join(rel, d.name, fileName);
    if (!fs.existsSync(other)) continue;
    let theirs;
    try {
      theirs = zipFingerprint(other);
    } catch (e) {
      console.warn(`warning: could not read release/${d.name}/${fileName} (${e.message}); skipped in the version check`);
      continue;
    }
    if (theirs !== mine) {
      console.error(`FAIL ${fileName} already exists in release/${d.name}/ with the same version (${version}) but different contents.
One version number must mean one build. Bump the version in package.json and extension/manifest.json (and add a CHANGELOG entry), then run again.`);
      fs.rmSync(stage, { recursive: true, force: true });
      process.exit(1);
    }
  }
}

if (mode === 'pack' || mode === 'share' || mode === 'pack-lite') {
  execFileSync(process.execPath, [path.join(root, 'build.mjs')], { cwd: root, stdio: 'inherit' });
  execFileSync(process.execPath, [path.join(root, 'scripts', 'store-check.mjs')], { cwd: root, stdio: 'inherit' }); // stops here if anything would get the package flagged
}
if (mode === 'pack' || mode === 'pack-lite') {
  const lite = mode === 'pack-lite' || process.argv.includes('--lite');
  const out = path.join(outDir, `Debrief-store${lite ? '-lite' : ''}-v${version}.zip`);
  const stage = path.join(root, 'release', '.stage-store');
  fs.rmSync(stage, { recursive: true, force: true });
  try {
    fs.cpSync(path.join(root, 'extension'), stage, { recursive: true });
    // The speaker model is data and can come from elsewhere; the WebAssembly runtime (vendor/ort) is code and always stays.
    if (lite) for (const f of fs.readdirSync(path.join(stage, 'models'))) if (f.endsWith('.onnx')) fs.rmSync(path.join(stage, 'models', f));
    const { key, ...manifest } = JSON.parse(fs.readFileSync(path.join(stage, 'manifest.json'), 'utf8'));
    fs.writeFileSync(path.join(stage, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
    fs.copyFileSync(path.join(root, 'NOTICE.md'), path.join(stage, 'NOTICE.md')); // licences for onnxruntime-web and marked
    refuseReusedVersion(stage, path.basename(out));
    zip(out, stage);
  } finally {
    fs.rmSync(stage, { recursive: true, force: true });
  }
  console.log(`wrote ${out} (${(fs.statSync(out).size / 1048576).toFixed(1)} MB)`);
  if (lite) {
    const full = path.join(outDir, `Debrief-store-v${version}.zip`);
    if (fs.existsSync(full)) console.log(`full ${(fs.statSync(full).size / 1048576).toFixed(1)} MB, lite ${(fs.statSync(out).size / 1048576).toFixed(1)} MB`);
    else console.log(`lite ${(fs.statSync(out).size / 1048576).toFixed(1)} MB (run "pack" too to compare with the full build)`);
  }
  execFileSync(process.execPath, [path.join(root, 'scripts', 'store-check.mjs')], { cwd: root, stdio: 'inherit' }); // now also checks the zips just written
} else if (mode === 'share') {
  const out = path.join(outDir, `Debrief-v${version}.zip`);
  const stage = path.join(root, 'release', '.stage-share');
  fs.rmSync(stage, { recursive: true, force: true });
  try {
    fs.mkdirSync(path.join(stage, 'Debrief'), { recursive: true });
    fs.cpSync(path.join(root, 'extension'), path.join(stage, 'Debrief', 'extension'), { recursive: true });
    fs.copyFileSync(path.join(root, 'NOTICE.md'), path.join(stage, 'Debrief', 'NOTICE.md'));
    fs.copyFileSync(path.join(root, 'docs', 'INSTALL-SHARE.txt'), path.join(stage, 'Debrief', 'INSTALL.txt'));
    refuseReusedVersion(stage, path.basename(out));
    zip(out, stage);
  } finally {
    fs.rmSync(stage, { recursive: true, force: true });
  }
  console.log(`wrote ${out} (${(fs.statSync(out).size / 1048576).toFixed(1)} MB)`);
} else if (mode === 'src') {
  const out = path.join(outDir, `Debrief-Pro-v${version}-source.zip`);
  zip(out, root, ['node_modules', 'release', '.git', 'extension/dist', '_archive', 'brag-output', '.claude', 'local', 'DEBRIEF-SESSION-NOTES.md']);
  console.log(`wrote ${out} (${(fs.statSync(out).size / 1048576).toFixed(1)} MB)`);
} else {
  console.error('usage: node scripts/zip.mjs share|pack|pack-lite|src');
  process.exit(1);
}
