// Packs the browser extension into site/downloads/going-rate-immoweb.zip (from apps/goingrate):
//   node scripts/pack-extension.mjs            zip extension/ as it is
//   node scripts/pack-extension.mjs --icons    first re-render icons/icon-*.png from icons/icon.svg
// The zip has manifest.json at its root, so "Load unpacked" works on the extracted folder.
// No dependencies: a small store/deflate zip writer on top of node:zlib.
import { copyFileSync, readdirSync, readFileSync, statSync, mkdirSync, writeFileSync } from 'node:fs';
import { join, relative, resolve, dirname } from 'node:path';
import { deflateRawSync, crc32 } from 'node:zlib';
import { fileURLToPath } from 'node:url';

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const extDir = join(appDir, 'extension');
const outFile = join(appDir, 'site', 'downloads', 'going-rate-immoweb.zip');
const ICON_SIZES = [16, 32, 48, 128];

if (process.argv.includes('--icons')) {
  const { chromium } = await import('@playwright/test');
  const svg = readFileSync(join(extDir, 'icons', 'icon.svg'), 'utf8');
  const browser = await chromium.launch();
  for (const size of ICON_SIZES) {
    const page = await browser.newPage({ viewport: { width: size, height: size }, deviceScaleFactor: 1 });
    await page.setContent(`<style>html,body{margin:0;background:transparent}svg{display:block;width:${size}px;height:${size}px}</style>${svg}`);
    await page.locator('svg').screenshot({ path: join(extDir, 'icons', `icon-${size}.png`), omitBackground: true });
    await page.close();
  }
  await browser.close();
  console.log(`icons: rendered ${ICON_SIZES.join(', ')} px`);
}

// The map shows the same service texts: give it the same table.
copyFileSync(join(extDir, 'src', 'texts.js'), join(appDir, 'site', 'map', 'texts.js'));

// Files that belong in the package (README included; nothing else is expected in extension/).
function listFiles(dir) {
  const out = [];
  for (const name of readdirSync(dir).sort()) {
    if (name.startsWith('.')) continue;
    const full = join(dir, name);
    if (statSync(full).isDirectory()) out.push(...listFiles(full));
    else out.push(full);
  }
  return out;
}

function dosDateTime(d) {
  const time = (d.getHours() << 11) | (d.getMinutes() << 5) | Math.floor(d.getSeconds() / 2);
  const date = ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
  return { time, date };
}

const manifest = JSON.parse(readFileSync(join(extDir, 'manifest.json'), 'utf8'));
for (const size of ICON_SIZES) statSync(join(extDir, 'icons', `icon-${size}.png`));   // fail early when icons are missing

const locals = [], centrals = [];
let offset = 0;
for (const full of listFiles(extDir)) {
  const name = Buffer.from(relative(extDir, full).split('\\').join('/'), 'utf8');
  const data = readFileSync(full);
  const deflated = deflateRawSync(data, { level: 9 });
  const useDeflate = deflated.length < data.length;
  const body = useDeflate ? deflated : data;
  const crc = crc32(data) >>> 0;
  const { time, date } = dosDateTime(statSync(full).mtime);

  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50, 0);
  local.writeUInt16LE(20, 4);                 // version needed
  local.writeUInt16LE(0x0800, 6);             // UTF-8 names
  local.writeUInt16LE(useDeflate ? 8 : 0, 8);
  local.writeUInt16LE(time, 10);
  local.writeUInt16LE(date, 12);
  local.writeUInt32LE(crc, 14);
  local.writeUInt32LE(body.length, 18);
  local.writeUInt32LE(data.length, 22);
  local.writeUInt16LE(name.length, 26);
  local.writeUInt16LE(0, 28);
  locals.push(local, name, body);

  const central = Buffer.alloc(46);
  central.writeUInt32LE(0x02014b50, 0);
  central.writeUInt16LE(20, 4);               // version made by
  central.writeUInt16LE(20, 6);
  central.writeUInt16LE(0x0800, 8);
  central.writeUInt16LE(useDeflate ? 8 : 0, 10);
  central.writeUInt16LE(time, 12);
  central.writeUInt16LE(date, 14);
  central.writeUInt32LE(crc, 16);
  central.writeUInt32LE(body.length, 20);
  central.writeUInt32LE(data.length, 24);
  central.writeUInt16LE(name.length, 28);
  central.writeUInt32LE(offset, 42);
  centrals.push(central, name);
  offset += local.length + name.length + body.length;
}

const centralSize = centrals.reduce((n, b) => n + b.length, 0);
const end = Buffer.alloc(22);
end.writeUInt32LE(0x06054b50, 0);
end.writeUInt16LE(centrals.length / 2, 8);
end.writeUInt16LE(centrals.length / 2, 10);
end.writeUInt32LE(centralSize, 12);
end.writeUInt32LE(offset, 16);

mkdirSync(dirname(outFile), { recursive: true });
writeFileSync(outFile, Buffer.concat([...locals, ...centrals, end]));
console.log(`packed ${centrals.length / 2} files, v${manifest.version} -> ${relative(appDir, outFile)} (${statSync(outFile).size} bytes)`);
