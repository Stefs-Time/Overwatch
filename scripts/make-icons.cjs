// Renders assets/logo.svg (and logo-small.svg for 32 px and below) into the PNG and ICO files the app and installer need.
// Run with:  npx electron scripts/make-icons.cjs
const { app, BrowserWindow } = require('electron');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const svg = fs.readFileSync(path.join(root, 'assets', 'logo.svg'), 'utf8');
// Small sizes use a simpler drawing (thicker lines, no fine detail) so the mark stays clear on the taskbar.
const small = fs.existsSync(path.join(root, 'assets', 'logo-small.svg')) ? fs.readFileSync(path.join(root, 'assets', 'logo-small.svg'), 'utf8') : svg;
const SIZES = [256, 128, 64, 48, 40, 32, 24, 20, 16];

async function render(win, size) {
  const html = `<html><body style="margin:0;background:transparent;overflow:hidden">${(size <= 32 ? small : svg).replace('width="64" height="64"', `width="${size}" height="${size}"`)}</body></html>`;
  await win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`);
  win.setContentSize(size, size);
  await new Promise(r => setTimeout(r, 120));
  const image = await win.webContents.capturePage({ x: 0, y: 0, width: size, height: size });
  return image.resize({ width: size, height: size, quality: 'best' }).toPNG();
}

// ICO with PNG-compressed entries (supported by Windows Vista and later).
function ico(pngs) {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0); header.writeUInt16LE(1, 2); header.writeUInt16LE(pngs.length, 4);
  const entries = [];
  let offset = 6 + 16 * pngs.length;
  for (const { size, data } of pngs) {
    const entry = Buffer.alloc(16);
    entry.writeUInt8(size >= 256 ? 0 : size, 0); entry.writeUInt8(size >= 256 ? 0 : size, 1);
    entry.writeUInt16LE(1, 4); entry.writeUInt16LE(32, 6);
    entry.writeUInt32LE(data.length, 8); entry.writeUInt32LE(offset, 12);
    offset += data.length;
    entries.push(entry);
  }
  return Buffer.concat([header, ...entries, ...pngs.map(p => p.data)]);
}

app.whenReady().then(async () => {
  const win = new BrowserWindow({ show: false, frame: false, transparent: true, useContentSize: true, width: 512, height: 512, webPreferences: { offscreen: true } });
  fs.mkdirSync(path.join(root, 'build'), { recursive: true });
  const big = await render(win, 512);
  fs.writeFileSync(path.join(root, 'assets', 'icon.png'), big);
  fs.writeFileSync(path.join(root, 'build', 'icon.png'), big);
  const pngs = [];
  for (const size of SIZES) pngs.push({ size, data: await render(win, size) });
  fs.writeFileSync(path.join(root, 'build', 'icon.ico'), ico(pngs));
  console.log('Wrote assets/icon.png, build/icon.png, build/icon.ico');
  app.quit();
});
