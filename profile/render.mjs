// Draws every profile card as an animated SVG (light and dark) into profile/cards/
// and writes README.md. Cards use CSS keyframes only: no scripts, no external files.
// Edit profile/config.json, not this file, to change what the cards say.
import { readFile, writeFile, mkdir, readdir, unlink } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import subsetFont from 'subset-font';
import * as simpleIcons from 'simple-icons';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.dirname(here);
const require = createRequire(import.meta.url);
const config = JSON.parse(await readFile(path.join(here, 'config.json'), 'utf8'));
const dataFile = path.join(here, 'data', 'github.json');
const cardsDir = path.join(here, 'cards');

const LOOP = 12; // seconds per animation cycle
const MONO = 0.6; // JetBrains Mono advance width, in em

// ---------- data ----------

const real = existsSync(dataFile) ? JSON.parse(await readFile(dataFile, 'utf8')) : null;
const data = real || sampleData();
const sample = !real;
if (sample) console.log('No profile/data/github.json: drawing cards with labelled sample data.');

function sampleData() {
  const end = new Date();
  const calendar = [];
  for (let i = 364; i >= 0; i--) {
    const d = new Date(end);
    d.setUTCDate(d.getUTCDate() - i);
    calendar.push({ date: d.toISOString().slice(0, 10), count: (i * 7) % 11 > 6 ? (i % 5) + 1 : 0 });
  }
  return {
    fetchedAt: end.toISOString(),
    source: 'sample',
    totals: { contributions: 120, commits: 100, prs: 6, issues: 3, stars: 4, repos: 5, followers: 3 },
    repos: [
      { name: 'a', stars: 0, languages: [{ name: 'JavaScript', color: null, size: 10 }] },
      { name: 'b', stars: 0, languages: [{ name: 'C#', color: null, size: 10 }] },
    ],
    calendar,
  };
}

// ---------- helpers ----------

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const textWidth = (str, size) => str.length * size * MONO;
const fmt = (n) => Number(n).toLocaleString('en-US');

function fit(str, size, maxWidth) {
  const max = Math.floor(maxWidth / (size * MONO));
  return str.length <= max ? str : str.slice(0, Math.max(1, max - 3)) + '...';
}

function wrap(str, size, maxWidth, maxLines) {
  const max = Math.floor(maxWidth / (size * MONO));
  const lines = [];
  let line = '';
  for (const word of str.split(/\s+/)) {
    if (!line) line = word;
    else if ((line + ' ' + word).length <= max) line += ' ' + word;
    else { lines.push(line); line = word; }
  }
  if (line) lines.push(line);
  if (lines.length > maxLines) {
    lines.length = maxLines;
    lines[maxLines - 1] = fit(lines[maxLines - 1] + ' ...', size, maxWidth);
  }
  return lines;
}

function luminance(hex) {
  const [r, g, b] = hex.replace('#', '').match(/../g).map((h) => {
    const c = parseInt(h, 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

// Brand colours that vanish on the card background fall back to the text colour.
function readable(hex, t, mode) {
  const l = luminance(hex);
  if (mode === 'dark' && l < 0.04) return t.text;
  if (mode === 'light' && l > 0.8) return t.text;
  return hex;
}

const iconIndex = new Map(Object.values(simpleIcons).filter((i) => i && i.slug).map((i) => [i.slug, i]));

// A brand logo from simple-icons, or a plain line icon with a short label when none exists.
function icon(slug, fallback, x, y, size, t, mode, opts = {}) {
  const si = iconIndex.get(slug);
  if (si) {
    const k = size / 24;
    return `<path transform="translate(${x} ${y}) scale(${k})" fill="${readable('#' + si.hex, t, mode)}" d="${si.path}"/>`;
  }
  const label = fallback || slug.slice(0, 2);
  const fs = size * (label.length > 2 ? 0.3 : 0.4);
  const r = size / 2;
  const cx = x + r, cy = y + r;
  const hex = Array.from({ length: 6 }, (_, i) => {
    const a = (Math.PI / 3) * i - Math.PI / 2;
    return `${(cx + r * Math.cos(a)).toFixed(1)},${(cy + r * Math.sin(a)).toFixed(1)}`;
  }).join(' ');
  const color = opts.color ? readable(opts.color, t, mode) : t.accent;
  const shape = opts.shape === 'square'
    ? `<rect x="${x + 1}" y="${y + 1}" width="${size - 2}" height="${size - 2}" rx="${size * 0.18}" fill="${color}"/>`
    : `<polygon points="${hex}" fill="none" stroke="${color}" stroke-width="2"/>`;
  const labelColor = opts.shape === 'square' ? '#ffffff' : color;
  return shape + `<text x="${cx}" y="${cy + fs * 0.36}" text-anchor="middle" font-size="${fs}" class="b" fill="${labelColor}">${esc(label)}</text>`;
}

const arrow = (x, y, color) =>
  `<path d="M${x} ${y + 12}L${x + 12} ${y}M${x + 3} ${y}H${x + 12}V${y + 9}" fill="none" stroke="${color}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>`;

const star = (cx, cy, r, color) => {
  const pts = Array.from({ length: 10 }, (_, i) => {
    const a = (Math.PI / 5) * i - Math.PI / 2;
    const rr = i % 2 ? r * 0.45 : r;
    return `${(cx + rr * Math.cos(a)).toFixed(1)},${(cy + rr * Math.sin(a)).toFixed(1)}`;
  }).join(' ');
  return `<polygon points="${pts}" fill="${color}"/>`;
};

// A shell prompt that types itself: a cover the colour of the card shrinks one letter at
// a time, at an uneven human pace, with the cursor on its edge. Once the typing stops the
// cursor keeps blinking until the command is deleted, just before the loop restarts.
// Use at most one per card, because the keyframe names are fixed.
const prompt = (x, y, cmd, t, { size = 20, start = 0.4, pace = 0.06 } = {}) => {
  const n = cmd.length, cw = textWidth('0', size), x0 = x + 2 * cw;
  const pct = (sec) => `${((sec / LOOP) * 100).toFixed(2)}%`;
  const steps = [[0, 0]];
  let at = start;
  for (let i = 1; i <= n; i++) {
    steps.push([at, i]);
    at += pace * (0.5 + noise(i, n) + (cmd[i] === ' ' ? 0.6 : 0));
  }
  const typed = at;
  const erase = LOOP - 0.25 - n * 0.025;
  for (let i = 1; i <= n; i++) steps.push([erase + i * 0.025, n - i]);

  const blinks = [[0, 1]];
  let on = true;
  for (let sec = typed + 0.5; sec < erase - 0.1; sec += 0.53) blinks.push([sec, (on = !on) ? 1 : 0]);
  blinks.push([erase, 1]);

  const frames = (list, css) => list.map(([sec, v]) => `${pct(sec)}{${css(v)}}`).join('');
  return `<style>
.cover{transform-box:fill-box;transform-origin:right center;transform:scaleX(0);animation:cover ${LOOP}s step-end infinite}
.caret{animation:caret ${LOOP}s step-end infinite}.caret rect{animation:blink ${LOOP}s step-end infinite}
@keyframes cover{${frames(steps, (i) => `transform:scaleX(${+(1 - i / n).toFixed(4)})`)}}
@keyframes caret{${frames(steps, (i) => `transform:translateX(${+((i - n) * cw).toFixed(1)}px)`)}}
@keyframes blink{${frames(blinks, (v) => `opacity:${v}`)}}</style>
<text x="${x}" y="${y}" font-size="${size}"><tspan fill="${t.accent}" class="b">$</tspan><tspan fill="${t.text}"> ${esc(cmd)}</tspan></text>
<rect x="${x0}" y="${y - size}" width="${n * cw}" height="${size * 1.4}" fill="${t.surface}" class="cover"/>
<g class="caret"><rect x="${x0 + n * cw + 3}" y="${y - size * 0.85}" width="${size * 0.55}" height="${size * 1.1}" fill="${t.accent}"/></g>`;
};

const sampleChip = (x, y, t) => sample
  ? `<g><rect x="${x}" y="${y - 19}" width="${textWidth('Sample data', 14) + 20}" height="26" rx="13" fill="none" stroke="${t.hash}"/>`
    + `<text x="${x + 10}" y="${y - 1}" font-size="14" fill="${t.hash}">Sample data</text></g>`
  : '';

// ---------- fonts ----------

const fontFiles = {
  400: require.resolve('@fontsource/jetbrains-mono/files/jetbrains-mono-latin-400-normal.woff2'),
  700: require.resolve('@fontsource/jetbrains-mono/files/jetbrains-mono-latin-700-normal.woff2'),
};
const fontBuffers = Object.fromEntries(await Promise.all(Object.entries(fontFiles).map(async ([w, f]) => [w, await readFile(f)])));

function decode(s) {
  return s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&');
}

async function fontFaces(body) {
  const chars = new Set(' ');
  for (const m of body.matchAll(/<text\b[^>]*>([\s\S]*?)<\/text>/g)) {
    for (const ch of decode(m[1].replace(/<[^>]+>/g, ''))) chars.add(ch);
  }
  const text = [...chars].join('');
  const faces = [];
  for (const [weight, buf] of Object.entries(fontBuffers)) {
    const sub = await subsetFont(buf, text, { targetFormat: 'woff2' });
    faces.push(`@font-face{font-family:JBM;font-weight:${weight};src:url(data:font/woff2;base64,${sub.toString('base64')}) format('woff2')}`);
  }
  return faces.join('');
}

// ---------- svg shell ----------

const baseCss = (t) => `
text{font-family:JBM,ui-monospace,SFMono-Regular,Menlo,Consolas,monospace}text:not([fill]){fill:${t.text}}
.b{font-weight:700}.m:not([fill]){fill:${t.muted}}
.rise{animation:rise ${LOOP}s cubic-bezier(.2,.7,.2,1) infinite both}
.pop{transform-box:fill-box;transform-origin:center;animation:pop ${LOOP}s cubic-bezier(.3,1.4,.5,1) infinite both}
.growy{transform-box:fill-box;transform-origin:center top;animation:growy ${LOOP}s cubic-bezier(.2,.7,.2,1) infinite both}
@keyframes rise{0%{opacity:0;transform:translateY(14px)}7%,92%{opacity:1;transform:none}98%,100%{opacity:0;transform:none}}
@keyframes pop{0%{opacity:0;transform:scale(.4)}6%,92%{opacity:1;transform:none}98%,100%{opacity:0;transform:none}}
@keyframes growy{0%{transform:scaleY(0)}12%,100%{transform:none}}
@media (prefers-reduced-motion:reduce){*{animation:none!important}}`;

const delay = (s) => `style="animation-delay:${s.toFixed(2)}s"`;

async function svg({ w, h, title, t, css = '', body, frame = true }) {
  const fonts = await fontFaces(body);
  const bg = frame ? `<rect x="0.5" y="0.5" width="${w - 1}" height="${h - 1}" rx="14" fill="${t.surface}" stroke="${t.border}"/>` : '';
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" role="img" aria-labelledby="title">
<title id="title">${esc(title)}</title>
<style>${fonts}${baseCss(t)}${css}</style>
${bg}
${body}
</svg>
`;
}

// ---------- pixel font (5x7) ----------

const FONT = {
  A: ['01110', '10001', '10001', '11111', '10001', '10001', '10001'],
  B: ['11110', '10001', '10001', '11110', '10001', '10001', '11110'],
  C: ['01111', '10000', '10000', '10000', '10000', '10000', '01111'],
  D: ['11110', '10001', '10001', '10001', '10001', '10001', '11110'],
  E: ['11111', '10000', '10000', '11110', '10000', '10000', '11111'],
  F: ['11111', '10000', '10000', '11110', '10000', '10000', '10000'],
  G: ['01111', '10000', '10000', '10111', '10001', '10001', '01111'],
  H: ['10001', '10001', '10001', '11111', '10001', '10001', '10001'],
  I: ['11111', '00100', '00100', '00100', '00100', '00100', '11111'],
  J: ['00111', '00010', '00010', '00010', '00010', '10010', '01100'],
  K: ['10001', '10010', '10100', '11000', '10100', '10010', '10001'],
  L: ['10000', '10000', '10000', '10000', '10000', '10000', '11111'],
  M: ['10001', '11011', '10101', '10101', '10001', '10001', '10001'],
  N: ['10001', '11001', '10101', '10011', '10001', '10001', '10001'],
  O: ['01110', '10001', '10001', '10001', '10001', '10001', '01110'],
  P: ['11110', '10001', '10001', '11110', '10000', '10000', '10000'],
  Q: ['01110', '10001', '10001', '10001', '10101', '10010', '01101'],
  R: ['11110', '10001', '10001', '11110', '10100', '10010', '10001'],
  S: ['01111', '10000', '10000', '01110', '00001', '00001', '11110'],
  T: ['11111', '00100', '00100', '00100', '00100', '00100', '00100'],
  U: ['10001', '10001', '10001', '10001', '10001', '10001', '01110'],
  V: ['10001', '10001', '10001', '10001', '10001', '01010', '00100'],
  W: ['10001', '10001', '10001', '10101', '10101', '10101', '01010'],
  X: ['10001', '10001', '01010', '00100', '01010', '10001', '10001'],
  Y: ['10001', '10001', '01010', '00100', '00100', '00100', '00100'],
  Z: ['11111', '00001', '00010', '00100', '01000', '10000', '11111'],
  0: ['01110', '10001', '10011', '10101', '11001', '10001', '01110'],
  1: ['00100', '01100', '00100', '00100', '00100', '00100', '01110'],
  2: ['01110', '10001', '00001', '00010', '00100', '01000', '11111'],
  3: ['11110', '00001', '00001', '01110', '00001', '00001', '11110'],
  4: ['00010', '00110', '01010', '10010', '11111', '00010', '00010'],
  5: ['11111', '10000', '11110', '00001', '00001', '10001', '01110'],
  6: ['01110', '10000', '10000', '11110', '10001', '10001', '01110'],
  7: ['11111', '00001', '00010', '00100', '01000', '01000', '01000'],
  8: ['01110', '10001', '10001', '01110', '10001', '10001', '01110'],
  9: ['01110', '10001', '10001', '01111', '00001', '00001', '01110'],
  '-': ['00000', '00000', '00000', '11111', '00000', '00000', '00000'],
  '.': ['00000', '00000', '00000', '00000', '00000', '00000', '00100'],
  ' ': ['00000', '00000', '00000', '00000', '00000', '00000', '00000'],
};

// Same pattern on every render, so the card only changes when the config does.
function noise(x, y) {
  let n = (x * 374761393 + y * 668265263) ^ 0x5bd1e995;
  n = Math.imul(n ^ (n >>> 13), 1274126177);
  return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
}

// ---------- cards ----------

async function header(t) {
  const w = 1280, h = 440;
  const name = config.shortName.toUpperCase().slice(0, 10);
  const glyphs = [...name].map((c) => FONT[c] || FONT[' ']);
  const nameCols = glyphs.length * 6 - 1;
  const step = Math.min(24, Math.floor((w - 80) / (nameCols + 2)));
  const cell = step - 4;
  const cols = Math.floor((w - 64) / step);
  const rows = 9;
  const gx = Math.round((w - (cols * step - 4)) / 2);
  const gy = 82;
  const offX = Math.floor((cols - nameCols) / 2);

  const lit = new Set();
  glyphs.forEach((g, i) => g.forEach((row, y) => [...row].forEach((bit, x) => {
    if (bit === '1') lit.add(`${offX + i * 6 + x},${y + 1}`);
  })));

  const background = [];
  const columns = new Map();
  for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++) {
    const rect = (fill) => `<rect x="${gx + x * step}" y="${gy + y * step}" width="${cell}" height="${cell}" rx="4" fill="${fill}"/>`;
    if (lit.has(`${x},${y}`)) {
      if (!columns.has(x)) columns.set(x, []);
      columns.get(x).push(rect('url(#ng)'));
    } else {
      const r = noise(x, y);
      background.push(rect(t.grid[r > 0.92 ? 1 : 0]));
    }
  }
  const litGroups = [...columns.entries()].map(([x, rects]) =>
    `<g class="lit" ${delay(0.5 + (x - offX) * 0.035)}>${rects.join('')}</g>`).join('');

  const nameLeft = gx + offX * step, nameRight = nameLeft + nameCols * step;
  const roleY = gy + rows * step + 50;
  const loc = config.location;
  const locX = w - gx - textWidth(loc, 22);
  let cx = gx;
  const chips = (config.focus || []).map((f, i) => {
    const cw = textWidth(f, 18) + 28;
    const g = `<g class="rise" ${delay(2.4 + i * 0.15)}><rect x="${cx}" y="${roleY + 24}" width="${cw}" height="36" rx="18" fill="none" stroke="${t.border}"/>`
      + `<text x="${cx + 14}" y="${roleY + 48}" font-size="18">${esc(f)}</text></g>`;
    cx += cw + 12;
    return g;
  }).join('');

  const body = `
<defs>
  <linearGradient id="ng" x1="${nameLeft}" y1="0" x2="${nameRight}" y2="0" gradientUnits="userSpaceOnUse">
    <stop offset="0" stop-color="${t.accent}"/><stop offset="1" stop-color="${t.accent2}"/>
  </linearGradient>
  <linearGradient id="sweep" x1="0" y1="0" x2="1" y2="0">
    <stop offset="0" stop-color="#ffffff" stop-opacity="0"/><stop offset=".5" stop-color="#ffffff" stop-opacity=".22"/><stop offset="1" stop-color="#ffffff" stop-opacity="0"/>
  </linearGradient>
</defs>
${prompt(gx, 56, 'whoami', t, { size: 22, pace: 0.11 })}
${background.join('')}
${litGroups}
<rect x="-220" y="${gy - 10}" width="200" height="${rows * step + 16}" fill="url(#sweep)" class="sweep"/>
<text x="${gx}" y="${roleY}" font-size="34" class="b rise" ${delay(1.9)}>${esc(config.role)}</text>
<g class="rise" ${delay(2.1)}>
  <path transform="translate(${locX - 28} ${roleY - 19})" d="M8 0a8 8 0 0 0-8 8c0 6 8 14 8 14s8-8 8-14a8 8 0 0 0-8-8zm0 11a3 3 0 1 1 0-6 3 3 0 0 1 0 6z" fill="${t.accent}"/>
  <text x="${w - gx}" y="${roleY - 2}" font-size="22" text-anchor="end" class="m">${esc(loc)}</text>
</g>
${chips}`;

  const css = `.lit{animation:lit ${LOOP}s ease-out infinite both}
@keyframes lit{0%{opacity:.08}5%,92%{opacity:1}98%,100%{opacity:.08}}
.sweep{animation:sweep ${LOOP}s ease-in-out infinite both;transform:translateX(${w + 440}px)}
@keyframes sweep{0%,6%{transform:none}24%,100%{transform:translateX(${w + 440}px)}}`;
  return svg({ w, h, t, css, body, title: `${config.shortName}: ${config.role}, ${config.location}` });
}

async function about(t) {
  const w = 1280, rows = config.about, top = 150, gap = 50;
  const h = top + rows.length * gap + 10;
  const gx = 64;
  const lines = rows.map((r, i) => {
    const y = top + i * gap;
    const ref = r.tag === 'HEAD' ? `(HEAD -&gt; main)` : `(tag: ${esc(r.tag)})`;
    const refColor = r.tag === 'HEAD' ? t.good : t.accent;
    const dot = i === 0
      ? `<circle cx="${gx}" cy="${y - 7}" r="8" fill="${t.accent}" class="dot d${i}"/>`
      : `<circle cx="${gx}" cy="${y - 7}" r="7" fill="${t.surface}" stroke="${t.accent}" stroke-width="3" class="dot d${i}"/>`;
    return `${dot}
<text x="${gx + 30}" y="${y}" font-size="21"><tspan fill="${t.hash}">${esc(r.hash)}</tspan> <tspan fill="${refColor}" class="b">${ref}</tspan> <tspan fill="${t.text}">${esc(r.message)}</tspan></text>
<text x="${w - 48}" y="${y}" font-size="18" text-anchor="end" class="m">${esc(r.when)}</text>
<rect x="${gx + 22}" y="${y - 28}" width="${w - gx - 50}" height="40" fill="${t.surface}" class="type l${i}"/>`;
  }).join('\n');

  const body = `
<path d="M1 46V15A14 14 0 0 1 15 1H${w - 15}A14 14 0 0 1 ${w - 1} 15V46Z" fill="${t.bg}"/>
<line x1="1" y1="46" x2="${w - 1}" y2="46" stroke="${t.border}"/>
<circle cx="30" cy="24" r="7" fill="#ff5f57"/><circle cx="54" cy="24" r="7" fill="#febc2e"/><circle cx="78" cy="24" r="7" fill="#28c840"/>
<text x="${w / 2}" y="30" font-size="16" text-anchor="middle" class="m">${esc(config.username)}@github: ~/about</text>
${prompt(40, 96, 'git log --graph --oneline', t)}
<line x1="${gx}" y1="${top - 7}" x2="${gx}" y2="${top + (rows.length - 1) * gap - 7}" stroke="${t.border}" stroke-width="3" class="graph"/>
${lines}`;
  // The log prints only after the command is typed, and clears before it is deleted, so
  // these run on the loop's own clock instead of using delays.
  const at = (sec) => `${((sec / LOOP) * 100).toFixed(2)}%`;
  const from = (i) => 2.2 + i * 0.7;
  const css = `.type{transform:translateX(${w}px)}.dot,.graph{transform-box:fill-box;transform-origin:center}.graph{transform-origin:center top;animation:graph ${LOOP}s linear infinite}
@keyframes graph{0%,${at(2.2)}{opacity:1;transform:scaleY(0)}${at(from(rows.length - 1))},92%{opacity:1;transform:none}94%,100%{opacity:0;transform:none}}
${rows.map((_, i) => `.l${i}{animation:l${i} ${LOOP}s steps(40) infinite}.d${i}{animation:d${i} ${LOOP}s ease-out infinite}
@keyframes l${i}{0%,${at(from(i))}{transform:none}${at(from(i) + 1)},94%{transform:translateX(${w}px)}94.01%,100%{transform:none}}
@keyframes d${i}{0%,${at(from(i))}{opacity:0;transform:scale(.4)}${at(from(i) + 0.4)},92%{opacity:1;transform:none}94%,100%{opacity:0;transform:none}}`).join('\n')}`;
  return svg({ w, h, t, css, body, title: `About: ${rows.map((r) => r.message).join('; ')}` });
}

async function stack(t, mode) {
  const w = 1280, items = config.stack.slice(0, 16);
  const cols = items.length > 9 ? 8 : items.length;
  const rowsN = Math.ceil(items.length / cols);
  const gap = 16, tw = (w - 80 - (cols - 1) * gap) / cols, th = 126;
  const h = 90 + rowsN * (th + gap) + 14;
  const tiles = items.map((it, i) => {
    const c = i % cols, r = Math.floor(i / cols);
    const x = 40 + c * (tw + gap), y = 90 + r * (th + gap);
    return `<g class="pop" ${delay(0.4 + i * 0.1)}>
  <rect x="${x}" y="${y}" width="${tw}" height="${th}" rx="12" fill="${t.bg}" stroke="${t.border}"/>
  ${icon(it.icon, it.fallback, x + tw / 2 - 22, y + 22, 44, t, mode, it)}
  <text x="${x + tw / 2}" y="${y + 102}" font-size="17" text-anchor="middle">${esc(fit(it.name, 17, tw - 12))}</text>
</g>`;
  }).join('\n');
  const body = `
${prompt(40, 56, 'ls ~/stack', t)}
<text x="${w - 48}" y="56" font-size="18" text-anchor="end" class="m">${items.length} tools</text>
${tiles}`;
  return svg({ w, h, t, body, title: `Tech stack: ${items.map((i) => i.name).join(', ')}` });
}

async function stats(t) {
  const w = 630, h = 300, s = data.totals;
  const metrics = [
    ['Contribs', s.contributions], ['Commits', s.commits], ['PRs', s.prs],
    ['Issues', s.issues], ['Stars', s.stars], ['Repos', s.repos],
  ];
  // Log scale, so 1 star and 60 commits are both visible.
  const blocksFor = (v) => (v > 0 ? Math.min(9, 1 + Math.round(Math.log10(v) * 3)) : 0);
  const slot = (w - 64) / metrics.length, bw = 56, bh = 14, gap = 4, base = 250;
  const ramp = [t.grid[2], t.grid[3], t.grid[4]];
  const towers = metrics.map(([label, v], i) => {
    const n = blocksFor(v);
    const cx = 32 + slot * i + slot / 2, x = cx - bw / 2;
    const blocks = n
      ? Array.from({ length: n }, (_, j) => {
        const fill = j === n - 1 ? (i % 2 ? t.accent2 : t.accent) : ramp[Math.min(2, Math.floor((j * 3) / 9))];
        return `<rect x="${x}" y="${base - (j + 1) * (bh + gap) + gap}" width="${bw}" height="${bh}" rx="3" fill="${fill}" class="drop" ${delay(0.4 + i * 0.15 + j * 0.07)}/>`;
      }).join('')
      : `<rect x="${x + 0.5}" y="${base - bh + 0.5}" width="${bw - 1}" height="${bh - 1}" rx="3" fill="none" stroke="${t.border}" stroke-dasharray="4 3"/>`;
    const top = base - Math.max(n, 1) * (bh + gap) + gap;
    return `${blocks}
<text x="${cx}" y="${top - 12}" font-size="22" text-anchor="middle" class="b rise" ${delay(0.6 + i * 0.15 + n * 0.07)}>${fmt(v)}</text>
<text x="${cx}" y="${base + 28}" font-size="15" text-anchor="middle" class="m">${esc(label)}</text>`;
  }).join('\n');
  const body = `
${prompt(32, 52, 'gh stats', t, { pace: 0.1 })}
<text x="${w - 32}" y="52" font-size="16" text-anchor="end" class="m">past year · log scale</text>
${sampleChip(180, 52, t)}
<line x1="32" y1="${base + 6}" x2="${w - 32}" y2="${base + 6}" stroke="${t.border}" stroke-width="2"/>
${towers}`;
  const css = `.drop{animation:drop ${LOOP}s cubic-bezier(.3,1.3,.6,1) infinite both}
@keyframes drop{0%{opacity:0;transform:translateY(-90px)}5%,92%{opacity:1;transform:none}98%,100%{opacity:0;transform:none}}`;
  return svg({ w, h, t, css, body, title: `GitHub stats for the past year: ${metrics.map(([l, v]) => `${v} ${l.toLowerCase()}`).join(', ')}${sample ? ' (sample data)' : ''}` });
}

const LANG_COLORS = {
  JavaScript: '#f1e05a', TypeScript: '#3178c6', 'C#': '#178600', PHP: '#4F5D95', HTML: '#e34c26', CSS: '#663399',
  Python: '#3572A5', Java: '#b07219', Shell: '#89e051', Dockerfile: '#384d54', SCSS: '#c6538c', Go: '#00ADD8',
};

function languageShares() {
  const skip = new Set([config.username.toLowerCase(), ...(config.excludeRepos || []).map((r) => r.toLowerCase())]);
  const totals = new Map();
  for (const repo of data.repos.filter((r) => !skip.has(r.name.toLowerCase()))) {
    const sum = repo.languages.reduce((s, l) => s + l.size, 0);
    if (!sum) continue;
    for (const l of repo.languages) {
      const add = config.languageWeighting === 'bytes' ? l.size : l.size / sum;
      const prev = totals.get(l.name) || { name: l.name, color: l.color, value: 0 };
      prev.value += add;
      prev.color = prev.color || l.color;
      totals.set(l.name, prev);
    }
  }
  const all = [...totals.values()].sort((a, b) => b.value - a.value);
  const total = all.reduce((s, l) => s + l.value, 0);
  if (!total) return [];
  const pct = (l) => (l.value / total) * 100;
  const top = all.filter((l) => pct(l) >= 1).slice(0, 5);
  const list = top.map((l) => ({ name: l.name, pct: pct(l) }));
  list.push({ name: 'Other', other: true, pct: 100 - list.reduce((s, l) => s + l.pct, 0) });
  // Whole percents that add up to exactly 100: round down, then give the leftover
  // points to the largest remainders. Each point is one block on the card.
  for (const l of list) l.blocks = Math.floor(l.pct + 1e-9);
  const left = 100 - list.reduce((s, l) => s + l.blocks, 0);
  [...list].sort((a, b) => (b.pct - b.blocks) - (a.pct - a.blocks)).slice(0, left).forEach((l) => l.blocks++);
  return list.filter((l) => l.blocks > 0);
}

async function languages(t) {
  const w = 630, h = 300, langs = languageShares();
  const color = (l, i) => t.langs[l.other ? t.langs.length - 1 : i];
  const gx = 32, gy = 78, step = 20, cell = 17, size = step * 10 - (step - cell);
  let n = 0;
  const blocks = langs.map((l, i) => Array.from({ length: l.blocks }, () => {
    const k = n++;
    return `<rect x="${gx + (k % 10) * step}" y="${gy + Math.floor(k / 10) * step}" width="${cell}" height="${cell}" rx="3" fill="${color(l, i)}" class="pop" ${delay(1 + k * 0.015)}/>`;
  }).join('')).join('\n');
  const lx = gx + size + 36, gap = Math.min(40, size / langs.length);
  const top = gy + (size - gap * langs.length) / 2 + gap / 2;
  let before = 0;
  const legend = langs.map((l, i) => {
    const y = top + i * gap;
    const d = delay(1 + before * 0.015);
    before += l.blocks;
    return `<g class="rise" ${d}>
  <rect x="${lx}" y="${(y - 7).toFixed(1)}" width="14" height="14" rx="3" fill="${color(l, i)}"/>
  <text x="${lx + 26}" y="${(y + 6.5).toFixed(1)}" font-size="18">${esc(fit(l.name, 18, w - 32 - lx - 26 - 60))}</text>
  <text x="${w - 32}" y="${(y + 6.5).toFixed(1)}" font-size="18" text-anchor="end" class="m">${l.blocks}%</text>
</g>`;
  }).join('\n');
  const body = `
${prompt(32, 52, 'cat languages', t)}
<text x="${w - 32}" y="52" font-size="16" text-anchor="end" class="m">${config.languageWeighting === 'bytes' ? 'by code size' : 'share per repo'}</text>
${sampleChip(232, 52, t)}
${blocks}
${legend}`;
  return svg({ w, h, t, body, title: `Most used languages: ${langs.map((l) => `${l.name} ${l.blocks}%`).join(', ')}${sample ? ' (sample data)' : ''}` });
}

function streaks(cal) {
  let longest = 0, run = 0, longestEnd = null;
  for (const d of cal) {
    run = d.count > 0 ? run + 1 : 0;
    if (run > longest) { longest = run; longestEnd = d.date; }
  }
  let i = cal.length - 1;
  if (i >= 0 && cal[i].count === 0) i--; // today may not have activity yet
  let current = 0;
  while (i >= 0 && cal[i].count > 0) { current++; i--; }
  return { longest, longestEnd, current };
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const pretty = (iso) => { const d = new Date(iso + 'T00:00:00Z'); return `${MONTHS[d.getUTCMonth()]} ${d.getUTCDate()}, ${d.getUTCFullYear()}`; };

async function streak(t) {
  const w = 1280, h = 300, cal = data.calendar;
  const size = 13, step = 16, gx = 84, gy = 104;
  const nonzero = cal.map((d) => d.count).filter(Boolean).sort((a, b) => a - b);
  const q = [0.25, 0.5, 0.75].map((p) => nonzero[Math.floor(p * (nonzero.length - 1))] || 1);
  const level = (c) => (c === 0 ? 0 : 1 + q.filter((x) => c > x).length);

  const weeks = [];
  let col = -1;
  cal.forEach((d, k) => {
    const wd = new Date(d.date + 'T00:00:00Z').getUTCDay();
    if (k === 0 || wd === 0) { col++; weeks.push([]); }
    weeks[col].push({ ...d, wd });
  });
  const months = [];
  weeks.forEach((wk, i) => {
    const first = wk.find((d) => d.date.endsWith('-01') || d.date.slice(8) <= '07');
    const m = Number(wk[0].date.slice(5, 7)) - 1;
    if (i === 0 || (first && wk[0].date.slice(8) <= '07' && months.at(-1)?.m !== m)) months.push({ i, m });
  });
  const grid = weeks.map((wk, i) => `<g class="pop" ${delay(0.3 + i * 0.03)}>${wk.map((d) =>
    `<rect x="${gx + i * step}" y="${gy + d.wd * step}" width="${size}" height="${size}" rx="3" fill="${t.grid[level(d.count)]}"/>`).join('')}</g>`).join('');
  const monthLabels = months.filter((m, k) => k === 0 || m.i - months[k - 1].i >= 3)
    .map((m) => `<text x="${gx + m.i * step}" y="${gy - 12}" font-size="14" class="m">${MONTHS[m.m]}</text>`).join('');
  const dayLabels = [[1, 'Mon'], [3, 'Wed'], [5, 'Fri']].map(([d, l]) => `<text x="${gx - 12}" y="${gy + d * step + 11}" font-size="13" text-anchor="end" class="m">${l}</text>`).join('');
  const legend = t.grid.map((c, i) => `<rect x="${gx + weeks.length * step - 5 * step + i * step}" y="${gy + 7 * step + 12}" width="${size}" height="${size}" rx="3" fill="${c}"/>`).join('');

  const s = streaks(cal);
  const total = cal.reduce((a, d) => a + d.count, 0);
  const px = gx + weeks.length * step + 44;
  const stat = (y, value, unit, label, i, color) => `<g class="rise" ${delay(1 + i * 0.2)}>
  <text x="${px}" y="${y}" font-size="36" class="b" fill="${color}">${fmt(value)}<tspan font-size="18" class="m" font-weight="400"> ${unit}</tspan></text>
  <text x="${px}" y="${y + 24}" font-size="15" class="m">${label}</text></g>`;

  const body = `
${prompt(40, 52, 'git log --since="1 year ago"', t)}
${sampleChip(470, 52, t)}
<text x="${w - 48}" y="52" font-size="16" text-anchor="end" class="m">${pretty(cal[0].date)} - ${pretty(cal.at(-1).date)}</text>
${monthLabels}${dayLabels}
${grid}
<text x="${gx + weeks.length * step - 5 * step - 10}" y="${gy + 7 * step + 23}" font-size="13" text-anchor="end" class="m">Less</text>${legend}
<text x="${gx + weeks.length * step + 2}" y="${gy + 7 * step + 23}" font-size="13" class="m">More</text>
${stat(112, total, 'total', 'contributions this year', 0, t.text)}
${stat(182, s.current, s.current === 1 ? 'day' : 'days', 'current streak', 1, t.accent)}
${stat(252, s.longest, s.longest === 1 ? 'day' : 'days', 'longest streak', 2, t.accent2)}`;
  return svg({ w, h, t, body, title: `Contribution graph: ${total} contributions in the past year, current streak ${s.current} days, longest streak ${s.longest} days${sample ? ' (sample data)' : ''}` });
}

// The repos picked in config.showRepos. GitHub supplies the text; config.repoDetails can
// override the title, description and tags of any of them.
const details = Object.fromEntries(Object.entries(config.repoDetails || {}).map(([k, v]) => [k.toLowerCase(), v]));
const fetched = (name) => {
  if (data.showcase) {
    const hit = data.showcase.find((r) => r.key.toLowerCase() === name.toLowerCase());
    if (!hit) console.log(`showRepos: no fetched data for "${name}", so it is not shown. Check the name, then run npm run build.`);
    return hit;
  }
  return { key: name, name: name.split('/').pop(), url: `https://github.com/${name.includes('/') ? name : `${config.username}/${name}`}` };
};
const showcase = (config.showRepos || []).map(fetched).filter(Boolean)
  .map((r) => {
    const own = details[r.key.toLowerCase()] || {};
    return {
      name: r.name, url: r.url, stars: r.stars || 0, language: r.language || '',
      title: own.title || r.name,
      description: own.description || r.description || '',
      tags: own.tags || r.topics || [],
    };
  });
const projectAlt = (p) => (p.description ? `${p.title}: ${p.description}` : p.title);
// Cards go two to a row; an odd one out at the end fills its row.
const isWide = (i) => i === showcase.length - 1 && i % 2 === 0;

async function project(t, p, wide) {
  const w = wide ? 1280 : 630, h = 210;
  const { stars } = p;
  const lines = wrap(p.description, 18, w - 72, 2);
  const langColor = LANG_COLORS[p.language] || t.accent;
  let x = p.language ? 40 + textWidth(p.language, 16) + 24 + 18 : 36;
  const tags = p.tags.slice(0, wide ? 6 : 3).map((tag) => {
    const tw = textWidth(tag, 14) + 20;
    if (x + tw > w - 24) return '';
    const g = `<rect x="${x}" y="160" width="${tw}" height="26" rx="13" fill="none" stroke="${t.border}"/><text x="${x + 10}" y="178" font-size="14" class="m">${esc(tag)}</text>`;
    x += tw + 8;
    return g;
  }).join('');
  const body = `
<rect x="0" y="22" width="4" height="${h - 44}" rx="2" fill="${t.accent}" class="growy" ${delay(0.2)}/>
<g class="rise" ${delay(0.3)}>
  <path transform="translate(36 38)" d="M2 0h14a2 2 0 0 1 2 2v20l-4-3-4 3V16H2a2 2 0 0 1-2-2V2a2 2 0 0 1 2-2z" fill="none" stroke="${t.muted}" stroke-width="2" stroke-linejoin="round"/>
  <text x="66" y="58" font-size="26" class="b">${esc(fit(p.title, 26, w - 180))}</text>
</g>
<g class="rise" ${delay(0.3)}>${arrow(w - 46, 40, t.muted)}</g>
${stars > 0 ? `<g class="rise" ${delay(0.4)}>${star(w - 96, 50, 9, t.hash)}<text x="${w - 82}" y="57" font-size="17" class="m">${stars}</text></g>` : ''}
${lines.map((l, i) => `<text x="36" y="${104 + i * 26}" font-size="18" class="m rise" ${delay(0.5 + i * 0.1)}>${esc(l)}</text>`).join('')}
<g class="rise" ${delay(0.8)}>
  ${p.language ? `<circle cx="44" cy="173" r="8" fill="${langColor}"/>
  <text x="60" y="179" font-size="16">${esc(p.language)}</text>` : ''}
  ${tags}
</g>`;
  return svg({ w, h, t, body, title: `Project ${projectAlt(p)}` });
}

async function link(t, mode, l) {
  const w = 300, h = 96;
  const body = `
<g class="pop" ${delay(0.2)}>${icon(l.icon, l.fallback, 24, 30, 36, t, mode, l)}</g>
<text x="76" y="44" font-size="22" class="b rise" ${delay(0.35)}>${esc(fit(l.label, 22, w - 110))}</text>
<text x="76" y="72" font-size="16" class="m rise" ${delay(0.45)}>${esc(fit(l.handle || '', 16, w - 96))}</text>
${arrow(w - 34, 20, t.muted)}`;
  return svg({ w, h, t, body, title: `${l.label}: ${l.handle || l.url}` });
}

async function footer(t) {
  const w = 1280, h = 86;
  const day = (data.fetchedAt || new Date().toISOString()).slice(0, 10);
  const msg = sample ? 'sample data until the first refresh' : `last updated ${day}`;
  const body = `
${prompt(40, 52, 'echo "thanks for stopping by"', t, { start: 1, pace: 0.09 })}
<text x="${w - 48}" y="52" font-size="16" text-anchor="end" class="m">${esc(msg)} · refreshed daily by GitHub Actions</text>`;
  return svg({ w, h, t, body, title: `Footer: ${msg}` });
}

// ---------- write everything ----------

await mkdir(cardsDir, { recursive: true });
for (const f of await readdir(cardsDir)) if (f.endsWith('.svg')) await unlink(path.join(cardsDir, f));

const files = [];
// Each card's file name carries a short hash of its content, so a changed card
// gets a new URL and GitHub's image cache cannot keep showing the old one.
const versions = {};
for (const mode of ['dark', 'light']) {
  const t = config.theme[mode];
  const out = async (name, content) => {
    const hash = createHash('sha1').update(content).digest('hex').slice(0, 10);
    const file = `${name}-${mode}.${hash}.svg`;
    await writeFile(path.join(cardsDir, file), content);
    files.push(file);
    versions[`${name}-${mode}`] = file;
  };
  await out('header', await header(t));
  await out('about', await about(t));
  await out('stack', await stack(t, mode));
  await out('stats', await stats(t));
  await out('languages', await languages(t));
  await out('streak', await streak(t));
  for (const [i, p] of showcase.entries()) await out(`project-${i + 1}`, await project(t, p, isWide(i)));
  for (const [i, l] of config.links.slice(0, 4).entries()) await out(`link-${i + 1}`, await link(t, mode, l));
  await out('footer', await footer(t));
}

// ---------- README ----------

// Layout: the whole README is one raw HTML block (no blank lines), so Markdown adds no
// wrappers of its own. Each row is a <p>: rows are GAP apart (GitHub's 16px paragraph
// margin plus the line's descent), and cards side by side are GAP apart too (an em space
// plus a thin space). The link buttons are one group, so they sit one plain space apart.
// Each <picture> sits on one line with no whitespace inside its <a>, so no underlined
// blanks show up. Widths make all rows end at the same edges at GitHub's ~830-1010px
// column and still fit on one line down to a ~340px phone screen.
const GAP = '&emsp;&thinsp;';
const FULL = '96.4%', HALF = '47%';
const QUARTER = '23.7%', THIRD = '31.8%';

const pic = (name, alt, width) => `<picture>`
  + `<source media="(prefers-color-scheme: dark)" srcset="profile/cards/${versions[`${name}-dark`]}">`
  + `<source media="(prefers-color-scheme: light)" srcset="profile/cards/${versions[`${name}-light`]}">`
  + `<img src="profile/cards/${versions[`${name}-dark`]}" alt="${esc(alt)}" width="${width}">`
  + `</picture>`;

const s = streaks(data.calendar);
const langs = languageShares();
const projects = showcase.map((p, i) => `<a href="${esc(p.url)}">${pic(`project-${i + 1}`, projectAlt(p), isWide(i) ? FULL : HALF)}</a>`);
const links = config.links.slice(0, 4).map((l, i) => `<a href="${esc(l.url)}">${pic(`link-${i + 1}`, `${l.label}: ${l.handle || ''}`, config.links.length > 3 ? QUARTER : THIRD)}</a>`);
const rows = [
  [pic('header', `${config.shortName}, ${config.role} in ${config.location}`, FULL)],
  [pic('about', `About me: ${config.about.map((a) => a.message).join('; ')}`, FULL)],
  [pic('stack', `Tech stack: ${config.stack.map((i) => i.name).join(', ')}`, FULL)],
  [pic('stats', `GitHub stats: ${data.totals.contributions} contributions and ${data.totals.commits} commits in the past year`, HALF),
    pic('languages', `Top languages: ${langs.map((l) => l.name).join(', ')}`, HALF)],
  [pic('streak', `Contribution graph: current streak ${s.current} days, longest ${s.longest} days`, FULL)],
  ...projects.map((_, i) => projects.slice(i, i + 2)).filter((_, i) => i % 2 === 0),
];
const row = (cells, sep = GAP) => `<p>${cells.join(sep)}</p>`;
const readme = `<!-- Generated by profile/render.mjs. Edit profile/config.json instead of this file. -->
<div align="center">
${rows.map((r) => row(r)).join('\n')}
${row(links, '\n')}
${row([pic('footer', sample ? 'Sample data until the first refresh' : `Last updated ${(data.fetchedAt || '').slice(0, 10)}`, FULL)])}
</div>
`;
await writeFile(path.join(root, 'README.md'), readme);

// ---------- local preview (not committed) ----------

const previewBody = (mode) => readme
  .replace(/<!--.*?-->\n/, '')
  .replace(/<picture>\s*<source[^>]*>\s*<source[^>]*>\s*<img src="profile\/cards\/([\w-]+)-dark\.\w+\.svg"([^>]*)>\s*<\/picture>/g, (_, n, rest) => `<img src="cards/${versions[`${n}-${mode}`]}"${rest}>`);
const preview = `<!doctype html><html><head><meta charset="utf-8"><title>Profile preview</title>
<style>body{margin:0;font:14px system-ui}section{padding:24px 0}h2{margin:0 0 12px;text-align:center;font-weight:500}
.dark{background:#0d1117;color:#e6edf3}.light{background:#fff;color:#1f2328}
.readme{width:830px;margin:0 auto;font:16px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI","Noto Sans",Helvetica,Arial,sans-serif}.readme img{max-width:100%}.readme p{margin:0 0 16px}a{color:#4493f8}</style></head><body>
<section class="dark"><h2>Dark mode (GitHub width 830px)</h2><div class="readme">${previewBody('dark')}</div></section>
<section class="light"><h2>Light mode</h2><div class="readme">${previewBody('light')}</div></section>
</body></html>`;
await writeFile(path.join(here, 'preview.html'), preview);

console.log(`Rendered ${files.length} cards${sample ? ' with sample data' : ''}, README.md and profile/preview.html`);
