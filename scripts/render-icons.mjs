/**
 * Renders Kelpie's icons from SVG with Electron's offscreen renderer:
 *
 *   apps/desktop/assets/tray-*Template.png (+ @2x)   menu bar template images
 *   apps/desktop/assets/icon.png                      1024 px app icon
 *   build/icon.icns                                   via iconutil
 *
 * Run: npx electron scripts/render-icons.mjs
 * (Outputs are checked in; rerun only when the mark changes.)
 */

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { app, BrowserWindow } from 'electron';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ASSETS = path.join(ROOT, 'apps', 'desktop', 'assets');
const BUILD = path.join(ROOT, 'build');

// Same geometry as apps/desktop/src/renderer/shared/mark.ts (viewBox 0 0 32 32).
const EAR_L = 'M7.1 13.2 L5.6 3.9 C5.45 2.95 6.5 2.35 7.25 2.95 L14.6 9.7 Z';
const EAR_R = 'M24.9 13.2 L26.4 3.9 C26.55 2.95 25.5 2.35 24.75 2.95 L17.4 9.7 Z';
const HEAD = 'M6.3 12.9 C9.4 9.2 22.6 9.2 25.7 12.9 C26.4 17.3 22.6 21.6 18.6 26.5 C17.3 28.1 14.7 28.1 13.4 26.5 C9.4 21.6 5.6 17.3 6.3 12.9 Z';
const CUTS = `<ellipse cx="12.3" cy="16.4" rx="1.75" ry="1.95" fill="#000"/><ellipse cx="19.7" cy="16.4" rx="1.75" ry="1.95" fill="#000"/><path d="M14.3 22.5 C14.3 21.5 17.7 21.5 17.7 22.5 C17.7 23.5 16.6 24.5 16 24.5 C15.4 24.5 14.3 23.5 14.3 22.5 Z" fill="#000"/>`;

/** The dog head as a masked group, placed with a transform. */
function head(id, transform, fill = '#000', extraCuts = '') {
  return `<defs><mask id="${id}" maskUnits="userSpaceOnUse" x="-100" y="-100" width="1300" height="1300"><rect x="-100" y="-100" width="1300" height="1300" fill="#fff"/><g transform="${transform}">${CUTS}</g>${extraCuts}</mask></defs>
  <g mask="url(#${id})"><g transform="${transform}" fill="${fill}"><path d="${EAR_L}"/><path d="${EAR_R}"/><path d="${HEAD}"/></g></g>`;
}

function svg(w, h, body) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">${body}</svg>`;
}

// Tray: 18×18 pt canvas, black on transparent (template).
const S = 18;
const headAt = (size, cx = S / 2, cy = S / 2) => `translate(${cx - size / 2} ${cy - size / 2 + 0.3}) scale(${size / 32})`;

function trayIdle() {
  return svg(S, S, head('m', headAt(17.5)));
}

function trayListening() {
  // Filled disc with the head knocked out: unmistakably "on".
  const t = headAt(12.5);
  return svg(
    S,
    S,
    `<defs><mask id="k" maskUnits="userSpaceOnUse" x="0" y="0" width="${S}" height="${S}"><rect width="${S}" height="${S}" fill="#fff"/><g transform="${t}" fill="#000"><path d="${EAR_L}"/><path d="${EAR_R}"/><path d="${HEAD}"/></g></mask></defs>
     <circle cx="9" cy="9" r="8.6" fill="#000" mask="url(#k)"/>`,
  );
}

function trayPaused() {
  return svg(S, S, `${head('m', headAt(13.5, 8, 8.6))}<rect x="13.2" y="11.6" width="1.7" height="5.6" rx="0.6"/><rect x="15.9" y="11.6" width="1.7" height="5.6" rx="0.6"/>`);
}

function trayAttention() {
  const cut = `<circle cx="14.6" cy="3.6" r="3.9" fill="#000"/>`;
  return svg(S, S, `${head('m', headAt(16.5), '#000', cut)}<circle cx="14.6" cy="3.6" r="2.6"/>`);
}

function trayWorking(i) {
  const a = (i / 8) * Math.PI * 2 - Math.PI / 2;
  const x = 9 + Math.cos(a) * 7.6;
  const y = 9 + Math.sin(a) * 7.6;
  const cut = `<circle cx="${x}" cy="${y}" r="2.7" fill="#000"/>`;
  return svg(S, S, `${head('m', headAt(13.2), '#000', cut)}<circle cx="${x}" cy="${y}" r="1.65"/>`);
}

function appIcon() {
  const N = 1024;
  // macOS icon grid: 824 body, centered, continuous-corner radius ≈ 185.
  const body = `M 285 100 H 739 C 840 100 924 184 924 285 V 739 C 924 840 840 924 739 924 H 285 C 184 924 100 840 100 739 V 285 C 100 184 184 100 285 100 Z`;
  const t = `translate(212 196) scale(${600 / 32})`;
  return svg(
    N,
    N,
    `<defs>
      <linearGradient id="bg" x1="0" y1="0" x2="0.35" y2="1">
        <stop offset="0" stop-color="#ffab62"/>
        <stop offset="0.5" stop-color="#ea6d2c"/>
        <stop offset="1" stop-color="#b9421a"/>
      </linearGradient>
      <radialGradient id="glow" cx="0.3" cy="0.12" r="0.8">
        <stop offset="0" stop-color="#fff" stop-opacity="0.38"/>
        <stop offset="0.6" stop-color="#fff" stop-opacity="0"/>
      </radialGradient>
      <linearGradient id="face" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stop-color="#ffffff"/>
        <stop offset="1" stop-color="#fbe9dc"/>
      </linearGradient>
      <filter id="sh" x="-20%" y="-20%" width="140%" height="150%">
        <feDropShadow dx="0" dy="18" stdDeviation="20" flood-color="#6b1f00" flood-opacity="0.38"/>
      </filter>
      <filter id="outer" x="-10%" y="-10%" width="120%" height="125%">
        <feDropShadow dx="0" dy="10" stdDeviation="14" flood-color="#000" flood-opacity="0.28"/>
      </filter>
      <clipPath id="clip"><path d="${body}"/></clipPath>
    </defs>
    <g filter="url(#outer)"><path d="${body}" fill="url(#bg)"/></g>
    <g clip-path="url(#clip)">
      <path d="${body}" fill="url(#glow)"/>
      <path d="${body}" fill="none" stroke="#fff" stroke-opacity="0.22" stroke-width="5"/>
    </g>
    <g filter="url(#sh)">${head('f', t, 'url(#face)')}</g>`,
  );
}

let win = null;

async function render(svgText, width, height, file) {
  if (!win) {
    win = new BrowserWindow({
      show: false,
      width: 1100,
      height: 1100,
      transparent: true,
      frame: false,
      useContentSize: true,
      webPreferences: { offscreen: true },
    });
    await win.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent('<!doctype html><html><head><style>html,body{margin:0;padding:0;background:transparent;overflow:hidden}svg{display:block}</style></head><body></body></html>'));
  }
  const markup = svgText.replace(/width="[\d.]+" height="[\d.]+"/, `width="${width}" height="${height}"`);
  await win.webContents.executeJavaScript(`document.body.innerHTML = ${JSON.stringify(markup)}; new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))`);
  await new Promise((r) => setTimeout(r, 60));
  const image = await win.webContents.capturePage({ x: 0, y: 0, width, height });
  const resized = image.getSize().width === width ? image : image.resize({ width, height, quality: 'best' });
  fs.writeFileSync(file, resized.toPNG());
}

app.disableHardwareAcceleration();
app.dock?.hide();
app.whenReady().then(main).catch((error) => {
  console.error(error);
  app.exit(1);
});

async function main() {
  fs.mkdirSync(ASSETS, { recursive: true });
  fs.mkdirSync(BUILD, { recursive: true });
  const tray = {
    'tray-idle': trayIdle(),
    'tray-listening': trayListening(),
    'tray-paused': trayPaused(),
    'tray-attention': trayAttention(),
    ...Object.fromEntries(Array.from({ length: 8 }, (_, i) => [`tray-working-${i}`, trayWorking(i)])),
  };
  for (const [name, text] of Object.entries(tray)) {
    await render(text, S, S, path.join(ASSETS, `${name}Template.png`));
    await render(text, S * 2, S * 2, path.join(ASSETS, `${name}Template@2x.png`));
  }
  const icon = appIcon();
  await render(icon, 1024, 1024, path.join(ASSETS, 'icon.png'));
  fs.writeFileSync(path.join(BUILD, 'icon.svg'), icon);

  const set = fs.mkdtempSync(path.join(os.tmpdir(), 'kelpie-icon-')) + '/icon.iconset';
  fs.mkdirSync(set);
  for (const size of [16, 32, 128, 256, 512]) {
    await render(icon, size, size, path.join(set, `icon_${size}x${size}.png`));
    await render(icon, size * 2, size * 2, path.join(set, `icon_${size}x${size}@2x.png`));
  }
  execFileSync('/usr/bin/iconutil', ['-c', 'icns', set, '-o', path.join(BUILD, 'icon.icns')]);
  fs.copyFileSync(path.join(ASSETS, 'icon.png'), path.join(BUILD, 'icon.png'));
  console.log('icons written');
  app.exit(0);
}
