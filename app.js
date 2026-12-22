(() => {
'use strict';
const BOOTHS = window.BOOTHS || [];
// 選填：站長聯絡方式（留空就不顯示），例 {threads: 'your_handle', instagram: 'your_handle'}
const CONTACT = {threads: '', instagram: ''};
const DATA_DATE = '2026-12-21';
const CNAME = {KR: '韓國', JP: '日本', TH: '泰國', HK: '香港', MO: '澳門', SG: '新加坡', MY: '馬來西亞', CN: '中國', FR: '法國', PH: '菲律賓', PS: '巴勒斯坦', AR: '阿根廷'};
const GNAME = {TW: '台灣', KR: '韓國', HKMO: '港澳', JP: '日本', TH: '泰國', SGMY: '新馬', OT: '其他'};
const BY = Object.fromEntries(BOOTHS.map(b => [b.booth, b]));
const ORDER = Object.fromEntries(BOOTHS.map((b, i) => [b.booth, i]));
const $ = s => document.querySelector(s);
const $$ = s => Array.from(document.querySelectorAll(s));
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const money = n => 'NT$' + (Math.round(n) || 0).toLocaleString('en-US');
const norm = s => String(s).toLowerCase().normalize('NFKC').replace(/[\s\-_.・·|｜/]/g, '');

/* ---------- 狀態（localStorage） ---------- */
const KEY = 'it26-state-v1';
let S = {fav:{}, visited:{}, items:[], budget:0};
try { Object.assign(S, JSON.parse(localStorage.getItem(KEY) || '{}')); } catch (e) {}
const save = () => { try { localStorage.setItem(KEY, JSON.stringify(S)); } catch (e) { toast('儲存失敗：空間不足'); } };
const itemsOf = booth => S.items.filter(i => i.booth === booth);

/* ---------- 照片（IndexedDB） ---------- */
const DB = (() => {
  let p;
  const open = () => p || (p = new Promise((res, rej) => {
    const r = indexedDB.open('it26', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('photos');
    r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
  }));
  const tx = async (mode, fn) => { const db = await open(); return new Promise((res, rej) => {
    const t = db.transaction('photos', mode); const st = t.objectStore('photos'); const out = fn(st);
    t.oncomplete = () => res(out && out.result); t.onerror = () => rej(t.error); }); };
  return {
    put: (k, v) => tx('readwrite', s => s.put(v, k)),
    get: k => tx('readonly', s => s.get(k)),
    del: k => tx('readwrite', s => s.delete(k)),
    clear: () => tx('readwrite', s => s.clear()),
  };
})();
const urlCache = new Map();
async function photoURL(id) {
  if (urlCache.has(id)) return urlCache.get(id);
  const b = await DB.get(id).catch(() => null);
  const u = b ? URL.createObjectURL(b) : null;
  urlCache.set(id, u); return u;
}
function dropURL(id) { const u = urlCache.get(id); if (u) URL.revokeObjectURL(u); urlCache.delete(id); }
async function fillThumbs(root) {
  for (const el of root.querySelectorAll('[data-photo]')) {
    const u = await photoURL(el.dataset.photo);
    if (u) { const img = new Image(); img.className = el.className; img.src = u; img.dataset.view = el.dataset.photo; el.replaceWith(img); }
  }
}
// 壓縮照片：長邊 1280px、JPEG 0.78
function compress(file) {
  return new Promise((res, rej) => {
    const img = new Image(); const u = URL.createObjectURL(file);
    img.onload = () => {
      const M = 1280, r = Math.min(1, M / Math.max(img.naturalWidth, img.naturalHeight));
      const c = document.createElement('canvas');
      c.width = Math.round(img.naturalWidth * r); c.height = Math.round(img.naturalHeight * r);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(u);
      c.toBlob(b => b ? res(b) : rej(new Error('壓縮失敗')), 'image/jpeg', 0.78);
    };
    img.onerror = () => { URL.revokeObjectURL(u); rej(new Error('無法讀取照片')); };
    img.src = u;
  });
}

/* ---------- 共用 ---------- */
let toastT;
function toast(msg) { const t = $('#toast'); t.textContent = msg; t.classList.add('show'); clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('show'), 1800); }
function avatar(b, cls = 'avatar') {
  const ini = esc((b.name || '?').replace(/\s/g, '').slice(0, 2));
  if (!b.img) return `<div class="${cls}">${ini}</div>`;
  return `<img class="${cls}" src="${esc(b.img)}" alt="" loading="lazy" onerror="this.outerHTML='<div class=&quot;${cls}&quot;>${ini}</div>'">`;
}
const bn = b => `<span class="bn ${b.zone}">${b.booth}</span>`;

/* ---------- 分頁 ---------- */
let curView = 'map';
function show(v) {
  curView = v;
  $$('.view').forEach(e => e.classList.toggle('active', e.id === 'view-' + v));
  $$('#tabbar button').forEach(e => e.classList.toggle('on', e.dataset.v === v));
  if (v === 'map') { requestAnimationFrame(() => { layoutMap(); }); }
  if (v === 'list') renderList();
  if (v === 'cart') renderCart();
  if (v === 'more') renderMore();
}
$('#tabbar').addEventListener('click', e => { const b = e.target.closest('button'); if (b) show(b.dataset.v); });
$('#btnSearchTop').addEventListener('click', () => { show('list'); setTimeout(() => $('#q').focus(), 50); });

/* ---------- 地圖（SVG 向量繪製） ---------- */
const LAY = window.LAYOUT;
const NS = 'http://www.w3.org/2000/svg';
const vp = $('#mapVp'), svg = $('#mapSvg');
const gCells = $('#gCells'), gIcons = $('#gIcons'), gStatus = $('#gStatus');
const CELL = {}; // booth -> {x,y,w,h,cx,cy,rects}
for (const [id, rs] of Object.entries(LAY.cells)) {
  const xs = rs.flatMap(r => [r[0], r[2]]), ys = rs.flatMap(r => [r[1], r[3]]);
  const big = rs.reduce((a, r) => (r[2] - r[0]) * (r[3] - r[1]) > (a[2] - a[0]) * (a[3] - a[1]) ? r : a);
  CELL[id] = {rects: rs, x: big[0], y: big[1], w: big[2] - big[0], h: big[3] - big[1],
    cx: (big[0] + big[2]) / 2, cy: (big[1] + big[3]) / 2, bx: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)]};
}
const lum = hex => { const n = parseInt(hex.slice(1), 16); return (0.299 * (n >> 16) + 0.587 * (n >> 8 & 255) + 0.114 * (n & 255)); };
// 用實際字型量字寬（另留 10% 給 iOS 字型差異），斷行不會超出格子
const _mctx = document.createElement('canvas').getContext('2d');
_mctx.font = '10px -apple-system,"PingFang TC","Noto Sans TC",sans-serif';
const tw = s => _mctx.measureText(s).width * 1.1;
function wrap(text, maxW, lines) {
  if (maxW < 12 || lines < 1) return [];
  const out = []; let cur = '';
  for (const ch of text) {
    if (cur && tw(cur + ch) > maxW) { out.push(cur.trimEnd()); cur = ''; if (out.length === lines) break; }
    if (!(cur === '' && ch === ' ')) cur += ch;
  }
  if (out.length < lines && cur) out.push(cur);
  if (out.join('').replace(/\s/g, '').length < text.replace(/\s/g, '').length) {
    let l = out[out.length - 1] || ''; while (l && tw(l + '…') > maxW) l = l.slice(0, -1); out[out.length - 1] = l + '…';
  }
  return out;
}
function buildMap() {
  let h = '';
  for (const [x0, y0, x1, y1] of LAY.hall) h += `<rect class="hall" x="${x0}" y="${y0}" width="${x1 - x0}" height="${y1 - y0}" rx="18"/>`;
  $('#gHall').innerHTML = h;
  if (LAY.venue) {
    const V0 = LAY.venue, o = V0.outline; let v = `<rect class="vout" x="${o[0]}" y="${o[1]}" width="${o[2] - o[0]}" height="${o[3] - o[1]}" rx="10"/>`;
    for (const b of V0.bands) v += `<g class="vband"><rect x="${b.x}" y="${b.y}" width="${b.x1 - b.x}" height="${b.y1 - b.y}" rx="12" style="fill:#f6f1e1"/><text x="${b.lx || (b.x + b.x1) / 2}" y="${(b.y + b.y1) / 2}" font-size="40">${esc(b.label)}</text></g>`;
    for (const r of V0.areas) { const cx = (r.x + r.x1) / 2, cy = (r.y + r.y1) / 2, chars = [...r.label], step = 44;
      v += `<g class="varea ${r.k}"><rect x="${r.x}" y="${r.y}" width="${r.x1 - r.x}" height="${r.y1 - r.y}" rx="14"/>` +
        chars.map((ch, i) => `<text x="${cx}" y="${cy - step * (chars.length - 1) / 2 + i * step}" font-size="38">${esc(ch)}</text>`).join('') + '</g>'; }
    for (const r of V0.roads || []) v += r.v
      ? `<text class="vroad" x="${r.x}" y="${r.y}" font-size="46" transform="rotate(90 ${r.x} ${r.y})">${esc(r.t)}</text>`
      : `<text class="vroad" x="${r.x}" y="${r.y}" font-size="46">${esc(r.t)}</text>`;
    if (V0.north) { const [nx, ny] = V0.north;
      v += `<g class="vnorth"><circle cx="${nx}" cy="${ny}" r="52"/><path d="M${nx} ${ny + 40}l-20 -44h40z"/><text x="${nx}" y="${ny - 22}" font-size="34">N</text></g>`; }
    $('#gVenue').innerHTML = v;
  }
  h = '';
  for (const m of LAY.marks) {
    if (m.icon) { h += `<g class="mk icon"><rect x="${m.x}" y="${m.y}" width="${m.w}" height="${m.h}" rx="14"/><use href="#i-${m.icon}" x="${m.x + 12}" y="${m.y + 12}" width="${m.w - 24}" height="${m.h - 24}"/></g>`; continue; }
    if (m.seats) { for (let r = 0; r < 4; r++) for (let c = 0; c < 10; c++) h += `<circle class="seat" cx="${m.x + 10 + c * 16 + (c > 4 ? 8 : 0)}" cy="${m.y + 12 + r * 24}" r="5"/>`; continue; }
    const cls = 'mk' + (m.soft ? ' soft' : '');
    const fs = m.v ? Math.min(m.w * 0.72, 30) : m.small ? 22 : Math.min(36, m.h * 0.38);
    let t;
    if (m.v) { const chars = [...m.label]; const step = Math.min(fs * 1.15, (m.h - 10) / chars.length);
      t = chars.map((c, i) => `<text x="${m.x + m.w / 2}" y="${m.y + (m.h - step * chars.length) / 2 + step * (i + .5)}" font-size="${Math.min(fs, step)}">${esc(c)}</text>`).join('');
      if (m.side) t = chars.map((c, i) => `<text x="${m.side === 'l' ? m.x - 22 : m.x + m.w + 22}" y="${m.y + 40 + i * 34}" font-size="28" style="fill:#4fb8c3">${esc(c)}</text>`).join('');
    } else if (m.small) { t = `<text x="${m.x + m.w / 2}" y="${m.y + m.h / 2 - 13}" font-size="${fs}">${esc(m.label.slice(0, 2))}</text><text x="${m.x + m.w / 2}" y="${m.y + m.h / 2 + 13}" font-size="${fs}">${esc(m.label.slice(2))}</text>`; }
    else t = `<text x="${m.x + m.w / 2}" y="${m.y + m.h / 2}" font-size="${fs}">${esc(m.label)}</text>`;
    h += `<g class="${cls}"><rect x="${m.x}" y="${m.y}" width="${m.w}" height="${m.h}" rx="${m.round ? m.w / 2 : 8}" ${m.side ? 'style="fill:#4fb8c3"' : ''}/>${t}</g>`;
  }
  for (const t of LAY.texts) h += `<text class="ztext" x="${t.x}" y="${t.y}" font-size="${t.s}">${esc(t.t)}</text>`;
  $('#gMarks').innerHTML = h;
  h = '';
  for (const b of BOOTHS) {
    const c = CELL[b.booth]; if (!c) continue;
    const fill = LAY.col[b.booth] || '#e6ecf5'; const dark = lum(fill) < 150;
    const tc = dark ? '#fff' : (b.zone === 'A' ? '#2b4a9a' : b.zone === 'B' ? '#a5620c' : '#4c7a2b');
    let g = `<g class="cell" data-b="${b.booth}">` + c.rects.map(r => `<rect class="bg" x="${r[0]}" y="${r[1]}" width="${r[2] - r[0]}" height="${r[3] - r[1]}" fill="${fill}"/>`).join('');
    const vert = c.h > c.w * 1.4; // A-14xx 直式攤位
    if (vert) g += `<text class="no" x="${c.cx}" y="${c.cy}" fill="${tc}" transform="rotate(-90 ${c.cx} ${c.cy})">${b.booth}</text>`;
    else g += `<text class="no v0" x="${c.cx}" y="${c.cy}" fill="${tc}">${b.booth}</text>`;
    if (!vert) {
      // 版面：上方置中攤位號；下方左側 icon 格（無圖示的攤位放名稱縮寫），右側品牌名
      const pad = 4, top = c.y + 18, bodyH = c.h - 21;
      const slot = Math.max(0, Math.min(bodyH, c.w * 0.45, 70));
      c.slot = slot >= 14 ? {x: c.x + pad, y: top, s: slot} : null;
      c.icon = c.slot && b.img ? c.slot : null;
      g += `<text class="s v1" x="${c.cx}" y="${c.y + 9.5}" fill="${tc}">${b.booth}</text>`;
      const nLines = Math.max(1, Math.floor(bodyH / 12));
      if (!c.slot) {
        g += wrap(b.name, c.w - pad * 2, nLines).map((l, i) => `<text class="nm v1" x="${c.x + pad}" y="${top + i * 12}" fill="${tc}">${esc(l)}</text>`).join('');
      } else {
        if (!b.img) {
          const ini = [...b.name.replace(/\s/g, '')].slice(0, 2).join('');
          g += `<rect class="tile v1" x="${c.slot.x}" y="${top}" width="${slot}" height="${slot}" rx="${slot * .18}"/>` +
               `<text class="tilet v1" x="${c.slot.x + slot * .08}" y="${top + slot * .64}" font-size="${Math.min(slot * .24, 12)}">${esc(ini)}</text>`;
        }
        const nx = c.x + pad * 2 + slot, avail = c.x + c.w - 3 - nx;
        if (avail >= 20) g += wrap(b.name, avail, nLines).map((l, i) => `<text class="nm ${b.img ? 'v2' : 'v1'}" x="${nx}" y="${top + i * 12}" fill="${tc}">${esc(l)}</text>`).join('');
      }
    }
    h += g + '</g>';
  }
  gCells.innerHTML = h;
}
buildMap();

let zone = localStorage.getItem('it26-zone') || 'A';
let V = {s: 0.3, x: 0, y: 0}, selBooth = null, lod = -1;
const vw = () => vp.clientWidth, vh = () => vp.clientHeight;
function applyView() {
  const W = vw(), H = vh(); if (!W) return;
  svg.setAttribute('viewBox', `${V.x.toFixed(1)} ${V.y.toFixed(1)} ${(W / V.s).toFixed(1)} ${(H / V.s).toFixed(1)}`);
  const nl = V.s >= 1.6 ? 2 : V.s >= 0.7 ? 1 : 0;
  applyLod(false, nl);
  scheduleSettle();
}
function applyLod(force, nl = lod) {
  if (!force && nl === lod) return; lod = nl;
  svg.setAttribute('class', 'lod' + nl + (showVenue() ? '' : ' novenue'));
}
function clampView() {
  const W = vw() / V.s, H = vh() / V.s, m = 120;
  const [bx0, by0, bx1, by1] = bounds();
  V.x = W >= bx1 - bx0 ? (bx0 + bx1 - W) / 2 : Math.min(bx1 - W + m, Math.max(bx0 - m, V.x));
  V.y = H >= by1 - by0 ? (by0 + by1 - H) / 2 : Math.min(by1 - H + m, Math.max(by0 - m, V.y));
}
const showVenue = () => localStorage.getItem('it26-venue') !== '0';
const bounds = () => showVenue() && LAY.bx ? LAY.bx : [0, 0, LAY.w, LAY.h];
const minS = () => { const [x0, y0, x1, y1] = bounds(); return Math.min(vw() / (x1 - x0), vh() / (y1 - y0)) * 0.9; };
function zoomAt(f, sx, sy) {
  const ns = Math.min(4, Math.max(minS(), V.s * f));
  const ux = V.x + sx / V.s, uy = V.y + sy / V.s;
  V.s = ns; V.x = ux - sx / ns; V.y = uy - sy / ns; clampView(); applyView();
}
function fitBox([x0, y0, x1, y1]) {
  const W = vw(), H = vh(); if (!W) return;
  V.s = Math.min(W / (x1 - x0), H / (y1 - y0)) * 0.98;
  V.x = (x0 + x1) / 2 - W / V.s / 2; V.y = y0 - 10 / V.s; clampView(); applyView();
}
function setZone(z, noFit) {
  zone = z; localStorage.setItem('it26-zone', z);
  $$('#zoneSeg button').forEach(b => b.classList.toggle('on', b.dataset.z === z));
  if (!noFit) fitBox(z === 'ALL' ? bounds() : LAY.zones[z]);
}
function centerOn(id, s = 1.7) {
  const c = CELL[id]; if (!c) return;
  V.s = Math.max(V.s, s);
  V.x = c.cx - vw() / V.s / 2; V.y = c.cy - vh() * 0.28 / V.s; clampView(); applyView();
}
// 狀態：收藏／想買／已逛／選取
// 狀態標記：固定語意色＋白色隔離環＋深色外框（貼紙結構），任何底色都不會糊在一起
function starPts(cx, cy, r) { // 幾何五角星，避免 iOS 字型基線讓 ★ 偏移
  const pts = [];
  for (let i = 0; i < 10; i++) { const a = -Math.PI / 2 + i * Math.PI / 5, rad = i % 2 ? r * .46 : r;
    pts.push(`${(cx + Math.cos(a) * rad).toFixed(1)},${(cy + Math.sin(a) * rad).toFixed(1)}`); }
  return pts.join(' ');
}
const badge = (x, y, r, fill, inner) =>
  `<g class="pin-badge"><circle cx="${x}" cy="${y}" r="${r}" fill="${fill}" stroke="#fff" stroke-width="${r * .34}"/>` +
  `<circle cx="${x}" cy="${y}" r="${r}" fill="none" stroke="#14213d" stroke-width="${r * .15}"/>${inner}</g>`;
function renderPins() {
  let h = '';
  // 選取框：內縮在格子裡，白底襯＋主題藍虛線，不壓到隔壁攤位號
  if (selBooth && CELL[selBooth]) {
    // 放大時攤位號貼在格子上緣，框線要細；全覽時加粗才看得到
    const sw = V.s >= 0.7 ? 2.2 : Math.min(8, 3.2 / V.s), ins = sw / 2 + .5, bgw = V.s >= 0.7 ? sw + 1.6 : sw + 3.5 / V.s;
    h += CELL[selBooth].rects.filter(q => q[2] - q[0] > sw * 3 && q[3] - q[1] > sw * 3).map(q => {
      const x = q[0] + ins, y = q[1] + ins, w = q[2] - q[0] - ins * 2, ht = q[3] - q[1] - ins * 2;
      return `<rect class="sel-bg" x="${x}" y="${y}" width="${w}" height="${ht}" rx="4" stroke-width="${bgw}"/>` +
             `<rect class="sel" x="${x}" y="${y}" width="${w}" height="${ht}" rx="4" stroke-width="${sw}" stroke-dasharray="${sw * 2.4} ${sw * 1.4}"/>`;
    }).join('');
  }
  for (const el of gCells.children) {
    const id = el.dataset.b, n = itemsOf(id).filter(i => !i.bought).length;
    el.classList.toggle('v', !!S.visited[id]); el.classList.toggle('f', !!S.fav[id]);
    if (!n && !S.fav[id] && !S.visited[id]) continue;
    const c = CELL[id], [x0, y0, x1, y1] = c.bx, ch = y1 - y0, cw = x1 - x0;
    const fav = !!S.fav[id], vis = !!S.visited[id];
    const favB = (x, y, r) => badge(x, y, r, '#14213d', `<polygon points="${starPts(x, y, r * .66)}" fill="#fcdc0c"/>`);
    const buyB = (x, y, r) => badge(x, y, r, '#ef6a8f', `<text x="${x}" y="${y + r * .05}" font-size="${r * (n > 9 ? .95 : 1.18)}">${n}</text>`);
    const visB = (x, y, r) => badge(x, y, r, '#5f6b7a', `<text x="${x}" y="${y + r * .05}" font-size="${r * 1.15}">✓</text>`);
    if (lod >= 1 && c.slot) {
      // 放大：徽章貼在 icon 格的角落（像 App 圖示的通知徽章），icon 格內沒有文字
      const sl = c.slot, r = Math.min(11, sl.s / 4.4);
      if (fav) h += favB(sl.x + r, sl.y + r, r);
      if (n) h += buyB(sl.x + sl.s - r, sl.y + r, r);
      if (vis) h += visB(sl.x + sl.s - r * .85, sl.y + sl.s - r * .85, r * .85);
    } else if (lod >= 1) {
      // 直式攤位（A-14xx）：攤位號旋轉置中，徽章放在上下兩端
      const r = Math.min(11, cw * .32), x = (x0 + x1) / 2;
      if (fav) h += favB(x, y0 + r + 3, r);
      if (n) h += buyB(x, y1 - r - 3, r);
      if (vis) h += visB(x, y1 - (n ? 3 * r + 6 : r + 3), r * .85);
    } else {
      // 全覽：攤位號讀得到時（約 0.41 倍以上）徽章壓在格線上、半徑 ≤ 9（含白環約 11），不碰本格與鄰格攤位號；讀不到時放大方便找
      const readable = V.s >= 0.41;
      const r = readable ? Math.min(9, cw * .2) : Math.min(20, 7 / V.s, cw * .3), k = r + 2;
      if (fav) h += favB(x0 + k, y0, r);
      if (n) h += buyB(x1 - k, y0, r);
      if (vis) h += visB(x1 - k, y1, r * .85);
    }
  }
  gStatus.innerHTML = h;
}
// 柱子與集章站：依縮放保持最小可辨識尺寸
let poiS = -1;
function renderPoi() {
  if (Math.abs(poiS - V.s) / V.s < 0.08) return; poiS = V.s;
  let h = '';
  const pw = Math.min(46, Math.max(30, 10 / V.s));
  for (const [x, y, w] of LAY.pillars) {
    const cx = x + w / 2, cy = y + w / 2;
    h += `<g class="pil"><rect x="${cx - pw / 2}" y="${cy - pw / 2}" width="${pw}" height="${pw}" rx="${pw * .15}" stroke-width="${pw * .1}"/>${V.s >= 0.7 ? `<text x="${cx}" y="${cy}" font-size="${pw * .55}">柱</text>` : ''}</g>`;
  }
  const r = Math.min(40, Math.max(34, 9 / V.s));
  for (const [x, y] of LAY.stamps) {
    h += `<g class="stamp"><circle class="ring" cx="${x}" cy="${y}" r="${r * 1.12}"/><circle class="disc" cx="${x}" cy="${y}" r="${r}"/><use href="#i-stamp" x="${x - r * .62}" y="${y - r * .66}" width="${r * 1.24}" height="${r * 1.24}"/>`
      + (V.s >= 0.7 ? `<text x="${x}" y="${y + r * 1.2}" font-size="${Math.max(15, 11 / V.s)}" stroke-width="${Math.max(4, 3 / V.s)}">集章站</text>` : '') + '</g>';
  }
  if (LAY.venue) {
    const VC = {wc: ['#3b8fd9', 'wc', '廁所'], acc: ['#2f4aa0', 'acc', '無障礙廁所'], fam: ['#43a047', 'fam', '親子廁所'], nurse: ['#e46aa0', 'nurse', '哺乳室'],
      aid: ['#e53935', 'aid', '醫務室'], svc: ['#8d6e63', 'svc', '館方服務台']};
    const t = Math.min(64, Math.max(44, 13 / V.s));
    for (const p of LAY.venue.pts) { const [col, ic, lb] = VC[p.t];
      h += `<g class="vpt"><rect class="tile" x="${p.x - t / 2}" y="${p.y - t / 2}" width="${t}" height="${t}" rx="${t * .2}" fill="${col}" stroke-width="${t * .08}"/><use href="#i-${ic}" x="${p.x - t * .36}" y="${p.y - t * .36}" width="${t * .72}" height="${t * .72}"/>`
        + (V.s >= 0.7 ? `<text x="${p.x}" y="${p.y + t * .6}" font-size="${Math.max(15, 11 / V.s)}" fill="${col}" stroke-width="${Math.max(4, 3 / V.s)}">${lb}</text>` : '') + '</g>'; }
  }
  $('#gPoi').innerHTML = h;
}
// 停止移動後：更新徽章大小、載入可見範圍的品牌圖示、同步分區按鈕
const iconDone = new Set(); let settleT;
function scheduleSettle() { clearTimeout(settleT); settleT = setTimeout(settle, 140); }
function settle() {
  renderPins(); renderPoi(); renderRoute(); if (NAV) renderNav();
  const W = vw() / V.s, H = vh() / V.s, cx = V.x + W / 2, cy = V.y + H / 2;
  if (zone !== 'ALL' || V.s > minS() * 1.6) {
    for (const z of 'ABC') { const [x0, y0, x1, y1] = LAY.zones[z]; if (cx >= x0 && cx <= x1 && cy >= y0 - 200 && cy <= y1 + 200) { if (zone !== z) setZone(z, true); break; } }
  }
  if (lod < 1) return;
  let h = '';
  for (const b of BOOTHS) {
    const c = CELL[b.booth]; if (!c || !c.icon || iconDone.has(b.booth)) continue;
    if (c.x > V.x + W || c.x + c.w < V.x || c.y > V.y + H || c.y + c.h < V.y) continue;
    iconDone.add(b.booth); const i = c.icon;
    h += `<image class="v1" href="${esc(b.img)}" x="${i.x}" y="${i.y}" width="${i.s}" height="${i.s}" preserveAspectRatio="xMidYMid slice" pointer-events="none"/>`;
  }
  if (h) gIcons.insertAdjacentHTML('beforeend', h);
}
// 觸控：拖曳 / 雙指縮放 / 點擊 / 雙擊
const ptrs = new Map(); let gesture = null, lastTap = 0, tapT;
const rel = e => { const r = vp.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
vp.addEventListener('pointerdown', e => {
  if (e.target.closest('.map-tools, .route-bar, .nav-bar, .map-legend')) return;
  vp.setPointerCapture(e.pointerId); ptrs.set(e.pointerId, rel(e));
  if (ptrs.size === 1) { const [x, y] = rel(e); gesture = {type: 'pan', sx: x, sy: y, vx: V.x, vy: V.y, moved: false, t: Date.now()}; }
  else if (ptrs.size === 2) { const [a, b] = [...ptrs.values()]; gesture = {type: 'pinch', d: Math.hypot(a[0] - b[0], a[1] - b[1]), s: V.s, moved: true}; }
});
vp.addEventListener('pointermove', e => {
  if (!ptrs.has(e.pointerId) || !gesture) return;
  ptrs.set(e.pointerId, rel(e));
  if (gesture.type === 'pan' && ptrs.size === 1) {
    const [x, y] = rel(e); const dx = x - gesture.sx, dy = y - gesture.sy;
    if (Math.abs(dx) + Math.abs(dy) > 6) gesture.moved = true;
    V.x = gesture.vx - dx / V.s; V.y = gesture.vy - dy / V.s; clampView(); applyView();
  } else if (gesture.type === 'pinch' && ptrs.size === 2) {
    const [a, b] = [...ptrs.values()]; const d = Math.hypot(a[0] - b[0], a[1] - b[1]);
    zoomAt(gesture.s * d / gesture.d / V.s, (a[0] + b[0]) / 2, (a[1] + b[1]) / 2);
  }
});
const endPtr = e => {
  if (!ptrs.has(e.pointerId)) return;
  ptrs.delete(e.pointerId);
  if (gesture && gesture.type === 'pan' && !gesture.moved && e.type === 'pointerup' && Date.now() - gesture.t < 500) {
    const now = Date.now(), [x, y] = rel(e);
    if (now - lastTap < 280) { clearTimeout(tapT); zoomAt(V.s < 1.4 ? 2 : 0.5, x, y); lastTap = 0; }
    else {
      lastTap = now; clearTimeout(tapT);
      tapT = setTimeout(() => {
      const ux = V.x + x / V.s, uy = V.y + y / V.s, tol = 14 / V.s;
      let hit = null;
      for (const [id, c] of Object.entries(CELL)) if (c.rects.some(r => ux >= r[0] - tol && ux <= r[2] + tol && uy >= r[1] - tol && uy <= r[3] + tol)) {
        if (!hit || c.rects.some(r => ux >= r[0] && ux <= r[2] && uy >= r[1] && uy <= r[3])) hit = id;
      }
      if (hit) { selBooth = hit; renderPins(); openSheet(hit); }
      }, 260);
    }
  }
  if (ptrs.size === 1) { const [p] = [...ptrs.values()]; gesture = {type: 'pan', sx: p[0], sy: p[1], vx: V.x, vy: V.y, moved: true, t: 0}; }
  else if (!ptrs.size) gesture = null;
};
vp.addEventListener('pointerup', endPtr); vp.addEventListener('pointercancel', endPtr);
vp.addEventListener('wheel', e => { e.preventDefault(); const [x, y] = rel(e); zoomAt(e.deltaY < 0 ? 1.15 : 1 / 1.15, x, y); }, {passive: false});
['gesturestart', 'gesturechange'].forEach(t => document.addEventListener(t, e => e.preventDefault()));
$('#zoomIn').onclick = () => zoomAt(1.6, vw() / 2, vh() / 2);
$('#zoomOut').onclick = () => zoomAt(1 / 1.6, vw() / 2, vh() / 2);
$('#zoomFit').onclick = () => setZone(zone);
$('#zoneSeg').addEventListener('click', e => { const b = e.target.closest('button'); if (b) setZone(b.dataset.z); });
$('#chkVenue').checked = showVenue();
svg.classList.toggle('novenue', !showVenue());
$('#chkVenue').addEventListener('change', e => { localStorage.setItem('it26-venue', e.target.checked ? '1' : '0'); applyLod(true); clampView(); applyView(); });
let lastW = 0;
function layoutMap() { if (!vw()) return; if (!lastW) { lastW = vw(); setZone(zone); } else { lastW = vw(); clampView(); applyView(); } }
window.addEventListener('resize', () => { if (curView === 'map') layoutMap(); });
setTimeout(() => $('#mapHint').style.opacity = 0, 4000);
function gotoBooth(id) {
  const b = BY[id]; if (!b) return;
  closeSheet(); selBooth = id; show('map');
  requestAnimationFrame(() => { layoutMap(); setZone(b.zone, true); centerOn(id); renderPins(); });
  setTimeout(() => openSheet(id), 450);
}

/* ---------- 逛展路線（走道網格 + 最短路徑 + 2-opt） ---------- */
const RG = 20, UPM = 487 / 18;            // 網格 20 單位；柱距 18 m ＝ 487 單位
const GW = Math.ceil(3720 / RG), GH = Math.ceil(2110 / RG);
const ENTR = {entrance: {x: 870, y: 2085, label: '一般票入口'}, exit: {x: 3480, y: 2085, label: '出口'}};
let GRID = null;
function buildGrid() {
  if (GRID) return GRID;
  const walk = new Uint8Array(GW * GH);
  const inHall = (x, y) => LAY.hall.some(h => x >= h[0] && x <= h[2] && y >= h[1] && y <= h[3]) || (x >= 2330 && x <= 2390 && y >= 520 && y <= 2100);
  for (let j = 0; j < GH; j++) for (let i = 0; i < GW; i++) walk[j * GW + i] = inHall(i * RG + RG / 2, j * RG + RG / 2) ? 1 : 0;
  const block = (x0, y0, x1, y1) => {
    for (let j = Math.max(0, Math.floor(y0 / RG)); j <= Math.min(GH - 1, Math.floor(y1 / RG)); j++)
      for (let i = Math.max(0, Math.floor(x0 / RG)); i <= Math.min(GW - 1, Math.floor(x1 / RG)); i++) {
        const cx = i * RG + RG / 2, cy = j * RG + RG / 2;
        if (cx >= x0 && cx <= x1 && cy >= y0 && cy <= y1) walk[j * GW + i] = 0;
      }
  };
  const E = 9; // 攤位外擴，避免從格子縫隙穿過去
  for (const rs of Object.values(LAY.cells)) for (const r of rs) block(r[0] - E, r[1] - E, r[2] + E, r[3] + E);
  for (const m of LAY.marks) if (!m.icon) block(m.x - 4, m.y - 4, m.x + m.w + 4, m.y + m.h + 4);
  for (const [x, y, w] of LAY.pillars) block(x - 6, y - 6, x + w + 6, y + w + 6);
  for (const [x, y, r] of LAY.stamps) block(x - r, y - r, x + r, y + r);
  block(1700, 1618, 2240, 1786); // B-218 區塊內部空隙
  const nearestWalk = (x, y) => {
    const ci = Math.min(GW - 1, Math.max(0, Math.floor(x / RG))), cj = Math.min(GH - 1, Math.max(0, Math.floor(y / RG)));
    let best = -1, bd = Infinity;
    for (let rad = 0; rad < 25 && best < 0; rad++)
      for (let j = cj - rad; j <= cj + rad; j++) for (let i = ci - rad; i <= ci + rad; i++) {
        if (i < 0 || j < 0 || i >= GW || j >= GH || !walk[j * GW + i]) continue;
        const d = (i * RG + RG / 2 - x) ** 2 + (j * RG + RG / 2 - y) ** 2;
        if (d < bd) { bd = d; best = j * GW + i; }
      }
    return best;
  };
  // 攤位進出點：從攤位中心往外找最近的走道格（＝攤位面向的走道）
  const access = {};
  for (const [id, c] of Object.entries(CELL)) access[id] = nearestWalk(c.cx, c.cy);
  for (const [k, p] of Object.entries(ENTR)) access['@' + k] = nearestWalk(p.x, p.y);
  return GRID = {walk, access, near: nearestWalk};
}
function dijkstra(src) {
  const {walk} = GRID, N = GW * GH;
  const dist = new Float64Array(N).fill(Infinity), par = new Int32Array(N).fill(-1);
  const heap = [[0, src]]; dist[src] = 0;
  const push = (d, n) => { heap.push([d, n]); let i = heap.length - 1; while (i > 0) { const p = (i - 1) >> 1; if (heap[p][0] <= heap[i][0]) break; [heap[p], heap[i]] = [heap[i], heap[p]]; i = p; } };
  const pop = () => { const top = heap[0], last = heap.pop(); if (heap.length) { heap[0] = last; let i = 0; for (;;) { const l = 2 * i + 1, r = l + 1; let m = i; if (l < heap.length && heap[l][0] < heap[m][0]) m = l; if (r < heap.length && heap[r][0] < heap[m][0]) m = r; if (m === i) break; [heap[m], heap[i]] = [heap[i], heap[m]]; i = m; } } return top; };
  while (heap.length) {
    const [d, n] = pop(); if (d > dist[n]) continue;
    const i = n % GW, j = (n - i) / GW;
    for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
      if (!di && !dj) continue;
      const ni = i + di, nj = j + dj; if (ni < 0 || nj < 0 || ni >= GW || nj >= GH) continue;
      const m = nj * GW + ni; if (!walk[m]) continue;
      if (di && dj && (!walk[j * GW + ni] || !walk[nj * GW + i])) continue; // 不切角
      const nd = d + (di && dj ? 1.4142 : 1);
      if (nd < dist[m]) { dist[m] = nd; par[m] = n; push(nd, m); }
    }
  }
  return {dist, par};
}
function planRoute(stops, startKey, endKey) {
  buildGrid();
  const nodes = [startKey, ...stops]; if (endKey) nodes.push(endKey);
  const acc = nodes.map(k => GRID.access[k]);
  const runs = acc.map(a => dijkstra(a));
  const D = nodes.map((_, a) => nodes.map((_, b) => runs[a].dist[acc[b]]));
  const n = stops.length, last = endKey ? n + 1 : null;
  const cost = o => { let s = 0; for (let i = 1; i < o.length; i++) s += D[o[i - 1]][o[i]]; return s; };
  const improve = init => {
    let order = init.slice();
    const hiIdx = () => last != null ? order.length - 2 : order.length - 1;
    for (let round = 0; round < 40; round++) {
      let moved = false;
      // 2-opt：反轉一段
      let imp = true, g2 = 0;
      while (imp && g2++ < 200) { imp = false; const h2 = hiIdx();
        for (let i = 1; i < h2; i++) for (let k = i + 1; k <= h2; k++) {
          const a2 = order[i - 1], b2 = order[i], c2 = order[k], d2 = order[k + 1];
          const before = D[a2][b2] + (d2 != null ? D[c2][d2] : 0), after = D[a2][c2] + (d2 != null ? D[b2][d2] : 0);
          if (after < before - 1e-6) { order = [...order.slice(0, i), ...order.slice(i, k + 1).reverse(), ...order.slice(k + 1)]; imp = true; moved = true; }
        } }
      // Or-opt：搬移 1～3 站的一小段
      for (let len = 1; len <= 3; len++) for (let i = 1; i + len - 1 <= hiIdx(); i++) {
        const seg = order.slice(i, i + len), rest = [...order.slice(0, i), ...order.slice(i + len)];
        let best = cost(order), bj = -1, rev = false;
        for (let j = 1; j <= (last != null ? rest.length - 1 : rest.length); j++) for (const r of [false, true]) {
          const sg = r ? [...seg].reverse() : seg; const c = cost([...rest.slice(0, j), ...sg, ...rest.slice(j)]);
          if (c < best - 1e-6) { best = c; bj = j; rev = r; }
        }
        if (bj >= 0) { order = [...rest.slice(0, bj), ...(rev ? [...seg].reverse() : seg), ...rest.slice(bj)]; moved = true; }
      }
      if (!moved) break;
    }
    return order;
  };
  // 多個起始順序（最近鄰居法、從不同第一站出發、隨機）各自最佳化，取最短
  const nn = first => { const o = [0]; const left = new Set(stops.map((_, i) => i + 1));
    if (first) { o.push(first); left.delete(first); }
    while (left.size) { const cur = o[o.length - 1]; let bi = -1, bd = Infinity; for (const k of left) if (D[cur][k] < bd) { bd = D[cur][k]; bi = k; } if (bi < 0) bi = left.values().next().value; o.push(bi); left.delete(bi); }
    if (last != null) o.push(last); return o; };
  let seed = n * 7919 + 13; const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
  const inits = [nn(0)];
  const byNear = stops.map((_, i) => i + 1).sort((x, y) => D[0][x] - D[0][y]);
  for (const f of byNear.slice(1, n <= 40 ? 6 : 3)) inits.push(nn(f));
  for (let t = 0; t < (n <= 40 ? 4 : 1); t++) { const mid = stops.map((_, i) => i + 1).sort(() => rnd() - 0.5); inits.push([0, ...mid, ...(last != null ? [last] : [])]); }
  let order = null, bestC = Infinity;
  for (const init of inits) { const o = improve(init); const c = cost(o); if (c < bestC - 1e-6) { bestC = c; order = o; } }
  // 路徑線
  const legs = [];
  for (let t = 1; t < order.length; t++) {
    const a = order[t - 1], b = order[t]; const par = runs[a].par;
    const pts = []; let c = acc[b];
    while (c !== -1 && c !== acc[a]) { pts.push(c); c = par[c]; }
    pts.push(acc[a]); pts.reverse();
    const xy = pts.map(p => [(p % GW) * RG + RG / 2, Math.floor(p / GW) * RG + RG / 2]);
    const simp = xy.filter((p, i) => { if (i === 0 || i === xy.length - 1) return true; const q = xy[i - 1], r = xy[i + 1]; return (p[0] - q[0]) * (r[1] - p[1]) !== (p[1] - q[1]) * (r[0] - p[0]); });
    legs.push({pts: simp, m: Math.round(D[a][b] * RG / UPM)});
  }
  return {stops: order.slice(1, last != null ? -1 : undefined).map(i => nodes[i]), legs, total: Math.round(cost(order) * RG / UPM), exact: cost(order)};
}
// 狀態：S.route = {opts, stops, cur}；路徑（legs）每次開啟重新計算
let RT = null; // {stops, legs, total}
function routeTargets(o) {
  const set = new Set();
  for (const b of BOOTHS) {
    if (o.skipVisited && S.visited[b.booth]) continue;
    if (o.buy && itemsOf(b.booth).some(i => !i.bought)) set.add(b.booth);
    if (o.fav && S.fav[b.booth]) set.add(b.booth);
  }
  return [...set];
}
function makeRoute(o) {
  const stops = routeTargets(o);
  if (!stops.length) return false;
  const start = o.start === 'sel' && o.startBooth && CELL[o.startBooth] ? o.startBooth : '@' + (o.start === 'exit' ? 'exit' : 'entrance');
  const list = stops.filter(s => s !== start);
  if (!list.length) return false; // 只剩起點那一攤，不需要路線
  const end = o.end === 'none' ? null : '@' + o.end;
  const r = planRoute(list, start, end);
  RT = {...r, start, end};
  S.route = {opts: o, stops: r.stops, cur: 0, start, end}; save();
  return true;
}
function restoreRoute() {
  const R0 = S.route; if (!R0 || !R0.stops || !R0.stops.length) return;
  try {
    buildGrid();
    const nodes = [R0.start, ...R0.stops]; if (R0.end) nodes.push(R0.end);
    const legs = []; let total = 0;
    for (let t = 1; t < nodes.length; t++) {
      const a = GRID.access[nodes[t - 1]], b = GRID.access[nodes[t]]; const run = dijkstra(a);
      const pts = []; let c = b; while (c !== -1 && c !== a) { pts.push(c); c = run.par[c]; } pts.push(a); pts.reverse();
      const xy = pts.map(p => [(p % GW) * RG + RG / 2, Math.floor(p / GW) * RG + RG / 2]);
      const m = Math.round(run.dist[b] * RG / UPM); total += m;
      legs.push({pts: xy.filter((p, i) => { if (i === 0 || i === xy.length - 1) return true; const q = xy[i - 1], r = xy[i + 1]; return (p[0] - q[0]) * (r[1] - p[1]) !== (p[1] - q[1]) * (r[0] - p[0]); }), m});
    }
    RT = {stops: R0.stops, legs, total, start: R0.start, end: R0.end};
  } catch (e) { RT = null; }
}
const nodeXY = k => k.startsWith('@') ? ENTR[k.slice(1)] : {x: CELL[k].cx, y: CELL[k].cy};
function renderRoute() {
  const g = $('#gRoute');
  vp.classList.toggle('route-on', !!RT); $('#routeBtn').classList.toggle('on', !!RT);
  if (RT && (!S.route || !RT.stops.length)) RT = null;
  vp.classList.toggle('route-on', !!RT); $('#routeBtn').classList.toggle('on', !!RT);
  if (!RT) { g.innerHTML = ''; $('#routeBar').hidden = true; return; }
  const cur = S.route.cur; let h = '';
  RT.legs.forEach((l, i) => {
    const cls = i < cur ? 'done' : i === cur ? 'cur' : '';
    const pts = l.pts.map(p => p.join(',')).join(' ');
    h += `<polyline class="rcase ${cls}" points="${pts}" stroke-width="${i === cur ? 11 : 9}"/><polyline class="rpath ${cls}" points="${pts}" stroke-width="${i === cur ? 5.5 : 4.5}"/>`;
  });
  const r = Math.max(14, 11 / V.s), fs = r * 1.05;
  const s0 = nodeXY(RT.start);
  const tag = (p, t) => `<g class="rend"><rect x="${p.x - r * 1.5}" y="${p.y - r * .95}" width="${r * 3}" height="${r * 1.9}" rx="${r * .5}" stroke-width="${r * .16}"/><text x="${p.x}" y="${p.y}" font-size="${fs * .78}">${t}</text></g>`;
  h += tag(nodeXY(RT.start), '起點');
  if (RT.end) h += tag(nodeXY(RT.end), '終點');
  RT.stops.forEach((id, i) => {
    const c = CELL[id]; if (!c) return;
    const st = i < cur ? 'done' : i === cur ? 'cur' : '', rr = i === cur ? r * 1.3 : r;
    h += `<g class="rstop ${st}"><circle cx="${c.cx + rr * .12}" cy="${c.cy + rr * .16}" r="${rr}" class="sh"/><circle cx="${c.cx}" cy="${c.cy}" r="${rr}" stroke-width="${r * .16}"/><text x="${c.cx}" y="${c.cy + rr * .04}" font-size="${i === cur ? fs * 1.2 : fs}">${i < cur ? '✓' : i + 1}</text></g>`;
  });
  g.innerHTML = h;
  renderRouteBar();
}
function renderRouteBar() {
  const bar = $('#routeBar'); if (!RT || !S.route || !RT.stops.length) { bar.hidden = true; return; }
  const n = RT.stops.length, cur = S.route.cur;
  if (cur >= n) {
    bar.innerHTML = `<div class="rb-top"><div class="rb-no" style="background:#43a047">✓</div><div class="rb-main"><div class="rb-nm">全部 ${n} 站逛完了！</div>
      <div class="rb-sub">${RT.end ? '前往' + ENTR[RT.end.slice(1)].label + '約 ' + RT.legs[n].m + ' m' : '辛苦了'}</div></div></div>
      <div class="rb-btns"><button data-r="prev">◀ 上一站</button><button data-r="list">📋 清單</button><button data-r="close">結束路線</button></div>`;
  } else {
    const id = RT.stops[cur], b = BY[id], its = itemsOf(id).filter(i => !i.bought);
    const sum = its.reduce((s, i) => s + i.price * i.qty, 0);
    const remain = RT.legs.slice(cur).reduce((s, l) => s + l.m, 0);
    bar.innerHTML = `<div class="rb-top"><div class="rb-no">${cur + 1}</div><div class="rb-main" data-r="open">
        <div class="rb-nm">${b.booth}　${esc(b.name)}</div>
        <div class="rb-sub">第 ${cur + 1}/${n} 站${its.length ? ` · 想買 ${its.length} 件 ${money(sum)}` : ''} · 走過去約 ${RT.legs[cur].m} m · 剩餘全程約 ${remain} m（步行 ${Math.max(1, Math.round(remain / 50))} 分）</div></div></div>
      <div class="rb-btns"><button data-r="prev" ${cur ? '' : 'disabled'}>◀</button><button data-r="list">📋</button><button data-r="next">▶</button><button class="go" data-r="arrive">✓ 到了，下一站</button></div>`;
  }
  bar.hidden = false;
}
function routeFocus() {
  if (!RT) return;
  const cur = S.route.cur, id = RT.stops[Math.min(cur, RT.stops.length - 1)];
  const c = CELL[id]; if (!c) return;
  // 目前這段路線整段放進畫面
  const leg = RT.legs[Math.min(cur, RT.legs.length - 1)];
  const xs = leg.pts.map(p => p[0]).concat(c.bx[0], c.bx[2]), ys = leg.pts.map(p => p[1]).concat(c.bx[1], c.bx[3]);
  const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
  const W = vw(), H = vh() - 130;
  V.s = Math.min(2.2, Math.max(minS(), Math.min(W / (x1 - x0 + 160), H / (y1 - y0 + 160))));
  V.x = (x0 + x1) / 2 - W / V.s / 2; V.y = (y0 + y1) / 2 - H / V.s / 2; clampView(); applyView();
  selBooth = id; renderPins(); renderRoute();
}
$('#routeBar').addEventListener('click', e => {
  const t = e.target.closest('[data-r]'); if (!t || !RT) return;
  const act = t.dataset.r, n = RT.stops.length;
  if (act === 'open') openSheet(RT.stops[S.route.cur]);
  else if (act === 'prev') { S.route.cur = Math.max(0, S.route.cur - 1); save(); routeFocus(); }
  else if (act === 'next') { S.route.cur = Math.min(n, S.route.cur + 1); save(); routeFocus(); }
  else if (act === 'arrive') { const id = RT.stops[S.route.cur]; if (!S.visited[id]) toggleVisited(id); S.route.cur++; save(); routeFocus(); toast(S.route.cur >= n ? '全部逛完 🎉' : '已標記已逛，前往下一站'); }
  else if (act === 'list') openRouteList();
  else if (act === 'close') clearRoute();
});
function clearRoute() { RT = null; delete S.route; save(); renderRoute(); toast('已結束路線'); }
function openRouteList() {
  if (!RT) return;
  sheetBooth = null;
  const cur = S.route.cur;
  $('#sheetBody').innerHTML = `<div class="s-sec"><h4>🧭 逛展路線 · ${RT.stops.length} 站 · 約 ${RT.total} m</h4><button class="btn sm" data-rl="edit">重新規劃</button></div>
    <div class="rlist">` + `<div class="item"><div class="num" style="background:#fff;color:#1f4fa3;border:2px solid #1f4fa3">起</div><div class="info"><div class="nm">${RT.start.startsWith('@') ? ENTR[RT.start.slice(1)].label : RT.start + ' ' + esc(BY[RT.start].name)}</div></div></div>` +
    RT.stops.map((id, i) => { const b = BY[id], its = itemsOf(id).filter(x => !x.bought);
      return `<div class="item" data-rl="go" data-i="${i}"><div class="num ${i < cur ? 'done' : i === cur ? 'cur' : ''}">${i + 1}</div><div class="info"><div class="nm">${b.booth}　${esc(b.name)}</div>
        <div class="pr">走 ${RT.legs[i].m} m${its.length ? ' · 想買 ' + its.map(x => esc(x.name)).join('、') : ''}${S.visited[id] ? ' · ✓ 已逛' : ''}</div></div></div>`; }).join('') +
    (RT.end ? `<div class="item"><div class="num" style="background:#fff;color:#1f4fa3;border:2px solid #1f4fa3">終</div><div class="info"><div class="nm">${ENTR[RT.end.slice(1)].label}</div><div class="pr">走 ${RT.legs[RT.stops.length].m} m</div></div></div>` : '') + '</div>';
  $('#sheet').classList.add('show'); $('#sheetBg').classList.add('show');
}
$('#sheetBody').addEventListener('click', e => {
  const t = e.target.closest('[data-rl]'); if (!t) return;
  e.stopImmediatePropagation();
  if (t.dataset.rl === 'go') { S.route.cur = +t.dataset.i; save(); closeSheet(); show('map'); requestAnimationFrame(routeFocus); }
  else if (t.dataset.rl === 'edit') { closeSheet(); openRouteModal(); }
}, true);
function openRouteModal() {
  const o = (S.route && S.route.opts) || {buy: true, fav: false, skipVisited: true, start: 'entrance', end: 'exit'};
  $('#rIncBuy').checked = o.buy; $('#rIncFav').checked = o.fav; $('#rSkipVisited').checked = o.skipVisited !== false;
  const sel = selBooth && BY[selBooth];
  $('#rStartSelWrap').hidden = !sel; if (sel) $('#rSelName').textContent = `${sel.booth} ${sel.name}`;
  const st = o.start === 'sel' && !sel ? 'entrance' : o.start;
  $$('input[name=rStart]').forEach(r => r.checked = r.value === st);
  $$('input[name=rEnd]').forEach(r => r.checked = r.value === o.end);
  $('#rClear').hidden = !RT;
  updateRouteCounts(); $('#routeModal').hidden = false;
}
function readRouteOpts() {
  return {buy: $('#rIncBuy').checked, fav: $('#rIncFav').checked, skipVisited: $('#rSkipVisited').checked,
    start: $$('input[name=rStart]').find(r => r.checked).value, startBooth: selBooth, end: $$('input[name=rEnd]').find(r => r.checked).value};
}
function updateRouteCounts() {
  const o = readRouteOpts();
  $('#rCntBuy').textContent = `（${routeTargets({...o, buy: true, fav: false}).length} 攤）`;
  $('#rCntFav').textContent = `（${routeTargets({...o, buy: false, fav: true}).length} 攤）`;
  const n = routeTargets(o).length;
  $('#rMsg').textContent = n ? `共 ${n} 個攤位要去。` : '目前沒有符合條件的攤位：先在攤位頁按「＋ 新增商品」或收藏。';
  $('#rGo').disabled = !n;
}
$('#routeModal').addEventListener('change', updateRouteCounts);
$('#rCancel').onclick = () => { $('#routeModal').hidden = true; };
$('#rClear').onclick = () => { $('#routeModal').hidden = true; clearRoute(); };
$('#rGo').onclick = () => {
  const o = readRouteOpts(); $('#rMsg').textContent = '計算中…';
  setTimeout(() => {
    const t0 = performance.now(); const ok = makeRoute(o);
    $('#routeModal').hidden = true;
    if (!ok) return toast(o.start === 'sel' ? '除了你所在的攤位，沒有其他要去的攤位' : '沒有要去的攤位');
    show('map'); requestAnimationFrame(() => { routeFocus(); toast(`已排好 ${RT.stops.length} 站，全程約 ${RT.total} m`); });
    console.log('route ms', Math.round(performance.now() - t0));
  }, 30);
};
$('#routeBtn').onclick = () => openRouteModal();

/* ---------- 最近的廁所／集章站／服務台／出口 ---------- */
const NEAR_KINDS = {
  wc: {icon: '🚻', label: '廁所'}, stamp: {icon: '🎫', label: '集章站'}, svc: {icon: '💁', label: '服務台・醫務室'}, door: {icon: '🚪', label: '出入口'}};
function facilities(kind) {
  const F = [], c = (x, y, name, out) => F.push({x, y, name, out: !!out});
  if (kind === 'wc') {
    for (const m of LAY.marks) if (m.icon === 'wc') c(m.x + m.w / 2, m.y + m.h / 2, '展區廁所');
    for (const p of (LAY.venue && LAY.venue.pts) || []) if (p.t === 'wc' || p.t === 'acc' || p.t === 'fam')
      c(p.x, p.y, {wc: '場館廁所', acc: '無障礙廁所', fam: '親子廁所'}[p.t], true);
  } else if (kind === 'stamp') LAY.stamps.forEach(([x, y], i) => c(x, y, `集章站 ${i + 1}`));
  else if (kind === 'svc') {
    for (const m of LAY.marks) if (m.label === '服務台') c(m.x + m.w / 2, m.y + m.h / 2, '服務台');
    for (const p of (LAY.venue && LAY.venue.pts) || []) if (p.t === 'svc' || p.t === 'aid') c(p.x, p.y, p.t === 'aid' ? '醫務室' : '館方服務台', true);
  } else { c(ENTR.entrance.x, ENTR.entrance.y, '一般票入口'); c(ENTR.exit.x, ENTR.exit.y, '出口・特殊票種入口'); }
  return F;
}
let NAV = null; // {kind, from, target, pts, m}
function nearestFrom(fromKey, kind) {
  buildGrid();
  const src = GRID.access[fromKey]; if (src == null || src < 0) return null;
  const run = dijkstra(src), xy = g => [(g % GW) * RG + RG / 2, Math.floor(g / GW) * RG + RG / 2];
  const doors = ['entrance', 'exit'].map(k => ({k, g: GRID.access['@' + k], p: ENTR[k]}));
  let best = null;
  for (const f of facilities(kind)) {
    let d, end, tail = null;
    if (f.out) { // 展區外的設施：走到最近的出入口，再直線過去
      for (const dr of doors) { const dd = run.dist[dr.g] + Math.hypot(f.x - dr.p.x, f.y - dr.p.y) / RG;
        if (d == null || dd < d) { d = dd; end = dr.g; tail = [f.x, f.y]; } }
    } else { end = GRID.near(f.x, f.y); d = run.dist[end]; }
    if (isFinite(d) && (!best || d < best.d)) best = {d, end, tail, f};
  }
  if (!best) return null;
  const pts = []; let c = best.end; while (c !== -1 && c !== src) { pts.push(c); c = run.par[c]; } pts.push(src); pts.reverse();
  const line = pts.map(xy); if (best.tail) line.push(best.tail); else line.push([best.f.x, best.f.y]);
  return {kind, from: fromKey, target: best.f, pts: line, m: Math.round(best.d * RG / UPM)};
}
function navOrigin() {
  if (sheetBooth && CELL[sheetBooth]) return sheetBooth;
  if (selBooth && CELL[selBooth]) return selBooth;
  if (RT && S.route && RT.stops[S.route.cur]) return RT.stops[S.route.cur];
  return '@entrance';
}
function originLabel(k) { return k.startsWith('@') ? ENTR[k.slice(1)].label : `${k} ${BY[k].name}`; }
function startNav(kind, fromKey) {
  const r = nearestFrom(fromKey, kind);
  if (!r) return toast('找不到可走的路線');
  NAV = r; closeSheet(); show('map');
  requestAnimationFrame(() => {
    const xs = r.pts.map(p => p[0]), ys = r.pts.map(p => p[1]);
    const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys), W = vw(), H = vh() - 120;
    V.s = Math.min(2, Math.max(minS(), Math.min(W / (x1 - x0 + 200), H / (y1 - y0 + 200))));
    V.x = (x0 + x1) / 2 - W / V.s / 2; V.y = (y0 + y1) / 2 - (vh() / 2 + 20) / V.s; clampView(); applyView(); renderNav();
  });
}
function renderNav() {
  const g = $('#gNav'), bar = $('#navBar');
  if (!NAV) { g.innerHTML = ''; bar.hidden = true; return; }
  const t = NAV.target, r = Math.max(16, 12 / V.s), K = NEAR_KINDS[NAV.kind];
  const pts = NAV.pts.map(p => p.join(',')).join(' ');
  g.innerHTML = `<polyline class="ncase" points="${pts}" stroke-width="10"/><polyline class="npath" points="${pts}" stroke-width="5"/>` +
    `<g class="ntarget"><circle cx="${t.x}" cy="${t.y}" r="${r * 1.6}" class="pulse"/><circle cx="${t.x}" cy="${t.y}" r="${r}" stroke-width="${r * .18}"/><text x="${t.x}" y="${t.y}" font-size="${r * 1.05}">${K.icon}</text></g>`;
  bar.innerHTML = `<span class="nb-ic">${K.icon}</span><div class="nb-main"><b>最近的${K.label}：${esc(t.name)}</b>
    <small>從 ${esc(originLabel(NAV.from))} 走約 ${NAV.m} m（${Math.max(1, Math.round(NAV.m / 50))} 分）${t.out ? '・在展區外，經出入口' : ''}</small></div><button data-nav="close" aria-label="關閉">✕</button>`;
  bar.hidden = false;
}
$('#navBar').addEventListener('click', e => { if (e.target.closest('[data-nav=close]')) { NAV = null; renderNav(); } });
function openNearPicker() {
  const from = navOrigin();
  sheetBooth = null;
  $('#sheetBody').innerHTML = `<div class="s-sec"><h4>📍 找最近的設施</h4></div>
    <p class="muted" style="margin:0 0 8px;font-size:13px">起點：${esc(originLabel(from))}${from === '@entrance' ? '（先點選一個攤位，可以從那裡出發）' : ''}</p>
    <div class="near-grid">${Object.entries(NEAR_KINDS).map(([k, v]) => `<button class="btn" data-near="${k}" data-from="${from}"><span>${v.icon}</span>${v.label}</button>`).join('')}</div>`;
  $('#sheet').classList.add('show'); $('#sheetBg').classList.add('show');
}
$('#nearBtn').onclick = () => openNearPicker();
$('#sheetBody').addEventListener('click', e => {
  const t = e.target.closest('[data-near]'); if (!t) return;
  e.stopImmediatePropagation(); startNav(t.dataset.near, t.dataset.from);
}, true);
if (/[?&]debug\b/.test(location.search)) window.__route = {buildGrid, dijkstra, planRoute, grid: () => GRID, GW, GH, RG, sel: () => selBooth, nearestFrom: (f, k) => nearestFrom(f, k), view: (s, x, y) => { V.s = s; V.x = x; V.y = y; applyView(); settle(); }}; // 僅 ?debug 時供測試
$('#btnRouteCart').onclick = () => openRouteModal();

/* ---------- 攤位清單 ---------- */
let listF = 'all', ctyF = 'all';
$('#listChips').addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return;
  listF = b.dataset.f; $$('#listChips button').forEach(x => x.classList.toggle('on', x === b)); renderList(); });
(() => { const cnt = {}; BOOTHS.forEach(b => cnt[b.g] = (cnt[b.g] || 0) + 1);
  $('#ctyChips').innerHTML = `<button data-c="all" class="on">全部國家</button>` + Object.keys(GNAME).filter(g => cnt[g]).map(g => `<button data-c="${g}">${GNAME[g]} <small>${cnt[g]}</small></button>`).join('');
  $('#ctyChips').addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return;
    ctyF = b.dataset.c; $$('#ctyChips button').forEach(x => x.classList.toggle('on', x === b)); renderList(); });
})();
let qT; $('#q').addEventListener('input', () => { clearTimeout(qT); qT = setTimeout(renderList, 120); });
function renderList() {
  const q = norm($('#q').value.trim());
  const res = BOOTHS.filter(b => {
    if ('ABC'.includes(listF) && listF.length === 1 && b.zone !== listF) return false;
    if (listF === 'fav' && !S.fav[b.booth]) return false;
    if (listF === 'buy' && !itemsOf(b.booth).length) return false;
    if (listF === 'todo' && S.visited[b.booth]) return false;
    if (ctyF !== 'all' && b.g !== ctyF) return false;
    if (q && !(norm(b.name).includes(q) || norm(b.booth).includes(q))) return false;
    return true;
  });
  $('#listCount').textContent = `${res.length} 個攤位${ctyF !== 'all' ? '・' + GNAME[ctyF] : ''}` + (listF === 'fav' || listF === 'buy' ? '（依攤位順序，可當逛展路線）' : '');
  $('#boothList').innerHTML = res.map(b => {
    const n = itemsOf(b.booth).length;
    return `<li data-b="${b.booth}" class="${S.visited[b.booth] ? 'done' : ''}">
      ${avatar(b)}
      <div class="b-main"><div class="nm">${esc(b.name)}</div>
        <div class="meta">${bn(b)}${S.visited[b.booth] ? '<span>✓ 已逛</span>' : ''}${n ? `<span>🛒 ${n}</span>` : ''}</div></div>
      <button class="star ${S.fav[b.booth] ? 'on' : ''}" data-star="${b.booth}" aria-label="收藏">★</button></li>`;
  }).join('') || '<div class="empty">沒有符合的攤位</div>';
}
$('#boothList').addEventListener('click', e => {
  const st = e.target.closest('[data-star]');
  if (st) { toggleFav(st.dataset.star); st.classList.toggle('on', !!S.fav[st.dataset.star]); return; }
  const li = e.target.closest('li[data-b]'); if (li) openSheet(li.dataset.b);
});
function toggleFav(id) { if (S.fav[id]) delete S.fav[id]; else S.fav[id] = 1; save(); renderPins(); toast(S.fav[id] ? '已加入收藏 ★' : '已取消收藏'); }
function toggleVisited(id) { if (S.visited[id]) delete S.visited[id]; else S.visited[id] = Date.now(); save(); renderPins(); }

/* ---------- 攤位詳情面板 ---------- */
let sheetBooth = null;
function openSheet(id) {
  sheetBooth = id; renderSheet();
  $('#sheet').classList.add('show'); $('#sheetBg').classList.add('show');
}
function closeSheet() { $('#sheet').classList.remove('show'); $('#sheetBg').classList.remove('show'); sheetBooth = null; }
$('#sheetBg').addEventListener('click', closeSheet);
// 下滑關閉
(() => { let y0 = null; const sh = $('#sheet');
  sh.addEventListener('touchstart', e => { if ($('#sheetBody').scrollTop <= 0) y0 = e.touches[0].clientY; }, {passive:true});
  sh.addEventListener('touchmove', e => { if (y0 == null) return; const d = e.touches[0].clientY - y0; if (d > 0) sh.style.transform = `translateY(${d}px)`; }, {passive:true});
  sh.addEventListener('touchend', e => { if (y0 == null) return; const d = e.changedTouches[0].clientY - y0; sh.style.transform = ''; y0 = null; if (d > 90) closeSheet(); });
})();
function itemHTML(it, showBooth) {
  const b = BY[it.booth];
  return `<div class="item ${it.bought ? 'bought' : ''}" data-item="${it.id}">
    ${it.photo ? `<div class="th" data-photo="${it.id}">📷</div>` : '<div class="th">🎁</div>'}
    <div class="info" data-edit="${it.id}"><div class="nm">${esc(it.name)}</div>
      <div class="pr">${money(it.price)} × ${it.qty}${it.qty > 1 ? ` ＝ ${money(it.price * it.qty)}` : ''}${showBooth && b ? ' · ' + b.booth : ''}</div>
      ${it.note ? `<div class="note">${esc(it.note)}</div>` : ''}</div>
    <button class="chk ${it.bought ? 'on' : ''}" data-buy="${it.id}" aria-label="已購買">✓</button></div>`;
}
function socialHTML(b) {
  const L = [];
  if (b.ig) L.push(`<a class="soc ig" href="https://www.instagram.com/${encodeURIComponent(b.ig)}/" target="_blank" rel="noopener">IG @${esc(b.ig)}</a>`);
  if (b.th) L.push(`<a class="soc th" href="https://www.threads.net/@${encodeURIComponent(b.th)}" target="_blank" rel="noopener">Threads @${esc(b.th)}</a>`);
  if (b.fb) L.push(`<a class="soc fb" href="https://www.facebook.com/${esc(b.fb)}" target="_blank" rel="noopener">Facebook</a>`);
  if (b.web) L.push(`<a class="soc web" href="https://${esc(b.web)}" target="_blank" rel="noopener">網站</a>`);
  return L.length ? `<div class="socials">${L.join('')}</div>` : '';
}
function renderSheet() {
  const b = BY[sheetBooth]; if (!b) return;
  const its = itemsOf(b.booth).sort((a, c) => a.bought - c.bought || a.ts - c.ts);
  const sum = its.reduce((s, i) => s + i.price * i.qty, 0);
  $('#sheetBody').innerHTML = `
    <div class="s-head">${avatar(b)}<div><h2>${esc(b.name)}</h2>${bn(b)} <span class="muted" style="font-size:12px">${b.zone} 區・${b.c ? CNAME[b.c] || b.c : GNAME[b.g] || '台灣'}</span></div></div>
    ${socialHTML(b)}
    <div class="s-actions">
      <button data-act="fav" class="${S.fav[b.booth] ? 'on' : ''}"><span>${S.fav[b.booth] ? '★' : '☆'}</span>收藏</button>
      <button data-act="visit" class="${S.visited[b.booth] ? 'on v' : ''}"><span>${S.visited[b.booth] ? '✅' : '⬜'}</span>已逛</button>
      <button data-act="map"><span>📍</span>地圖</button>
      <a class="${b.url ? '' : 'dis'}" href="${esc(b.url || '#')}" target="_blank" rel="noopener"><span>🔗</span>介紹</a>
    </div>
    <div class="near-row"><span class="muted">最近：</span>${Object.entries(NEAR_KINDS).map(([k, v]) => `<button data-near="${k}" data-from="${b.booth}">${v.icon} ${v.label.split('・')[0]}</button>`).join('')}</div>
    <div class="s-sec"><h4>想買清單 ${its.length ? `<span class="muted" style="font-weight:400;font-size:13px">· ${money(sum)}</span>` : ''}</h4>
      <button class="btn primary sm" data-act="add">＋ 新增商品</button></div>
    ${its.map(i => itemHTML(i)).join('') || '<div class="empty">看到想買的？拍照並記下品名、價格</div>'}`;
  fillThumbs($('#sheetBody'));
}
$('#sheetBody').addEventListener('click', e => {
  const a = e.target.closest('[data-act]'); const id = sheetBooth;
  if (a) {
    const act = a.dataset.act;
    if (act === 'fav') { toggleFav(id); renderSheet(); }
    else if (act === 'visit') { toggleVisited(id); renderSheet(); toast(S.visited[id] ? '標記為已逛 ✓' : '取消已逛'); }
    else if (act === 'map') gotoBooth(id);
    else if (act === 'add') openItem(null, id);
    if (curView === 'list') renderList();
    return;
  }
  handleItemClick(e);
});
function handleItemClick(e) {
  const v = e.target.closest('[data-view]'); if (v) { openViewer(v.dataset.view); return true; }
  const by = e.target.closest('[data-buy]');
  if (by) { const it = S.items.find(i => i.id === by.dataset.buy); it.bought = !it.bought; save(); refreshAll(); toast(it.bought ? '已購買 🎉' : '改回想買'); return true; }
  const ed = e.target.closest('[data-edit]'); if (ed) { const it = S.items.find(i => i.id === ed.dataset.edit); openItem(it, it.booth); return true; }
  return false;
}
function refreshAll() {
  renderPins(); updateBadge(); if (typeof renderRouteBar === 'function') renderRouteBar();
  if (sheetBooth) renderSheet();
  if (curView === 'cart') renderCart();
  if (curView === 'list') renderList();
}

/* ---------- 商品編輯 ---------- */
let editing = null, pendingPhoto = undefined; // undefined=未變更, null=移除, Blob=新照片
async function openItem(it, booth) {
  editing = it ? {...it} : {id: 'i' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), booth, name:'', price:0, qty:1, note:'', bought:false, photo:false, ts:Date.now(), isNew:true};
  pendingPhoto = undefined;
  const b = BY[booth];
  $('#itemTitle').textContent = (it ? '編輯商品' : '新增想買商品') + `｜${b ? b.booth : ''}`;
  $('#fName').value = editing.name; $('#fPrice').value = editing.price || ''; $('#fQty').value = editing.qty;
  $('#fNote').value = editing.note || ''; $('#fBought').checked = !!editing.bought;
  $('#itemDel').hidden = !it;
  setPrev(editing.photo ? await photoURL(editing.id) : null);
  $('#itemModal').hidden = false;
}
let prevBlobURL = null;
function setPrev(u, owned) {
  if (prevBlobURL && prevBlobURL !== u) { URL.revokeObjectURL(prevBlobURL); prevBlobURL = null; }
  if (owned) prevBlobURL = u; $('#photoPrev').hidden = !u; if (u) $('#photoPrev').src = u; $('#photoPh').hidden = !!u; $('#photoClear').hidden = !u; }
$('#photoInput').addEventListener('change', async e => {
  const f = e.target.files[0]; e.target.value = ''; if (!f) return;
  try { pendingPhoto = await compress(f); setPrev(URL.createObjectURL(pendingPhoto), true); } catch (err) { toast(err.message); }
});
$('#photoClear').onclick = () => { pendingPhoto = null; setPrev(null); };
$('.stepper').addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; const q = $('#fQty'); q.value = Math.max(1, (parseInt(q.value) || 1) + +b.dataset.d); });
$('#itemCancel').onclick = () => { $('#itemModal').hidden = true; setPrev(null); };
$('#itemForm').addEventListener('submit', async e => {
  e.preventDefault();
  const it = editing; const isNew = it.isNew; delete it.isNew;
  it.name = $('#fName').value.trim(); if (!it.name) return;
  it.price = Math.max(0, parseInt(String($('#fPrice').value).replace(/[^\d]/g, '')) || 0);
  it.qty = Math.max(1, parseInt($('#fQty').value) || 1);
  it.note = $('#fNote').value.trim(); it.bought = $('#fBought').checked;
  try {
    if (pendingPhoto instanceof Blob) { await DB.put(it.id, pendingPhoto); dropURL(it.id); it.photo = true; }
    else if (pendingPhoto === null && it.photo) { await DB.del(it.id); dropURL(it.id); it.photo = false; }
  } catch (err) { toast('照片儲存失敗'); }
  if (isNew) S.items.push(it); else S.items[S.items.findIndex(i => i.id === it.id)] = it;
  save(); $('#itemModal').hidden = true; setPrev(null); refreshAll(); toast('已儲存');
  if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
});
$('#itemDel').onclick = async () => {
  if (!confirm('刪除這個商品？')) return;
  const id = editing.id; S.items = S.items.filter(i => i.id !== id);
  await DB.del(id).catch(() => {}); dropURL(id); save(); $('#itemModal').hidden = true; setPrev(null); refreshAll();
};

/* ---------- 照片檢視 ---------- */
async function openViewer(id) { const u = await photoURL(id); if (!u) return; $('#viewerImg').src = u; $('#viewer').hidden = false; }
$('#viewer').onclick = () => { $('#viewer').hidden = true; };

/* ---------- 購物清單頁 ---------- */
let cartF = 'all';
$('#cartChips').addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return;
  cartF = b.dataset.f; $$('#cartChips button').forEach(x => x.classList.toggle('on', x === b)); renderCart(); });
function updateBadge() { const n = S.items.filter(i => !i.bought).length; const e = $('#cartBadge'); e.hidden = !n; e.textContent = n; }
function renderCart() {
  const want = S.items.filter(i => !i.bought), got = S.items.filter(i => i.bought);
  const sw = want.reduce((s, i) => s + i.price * i.qty, 0), sg = got.reduce((s, i) => s + i.price * i.qty, 0);
  const bud = S.budget || 0, pct = bud ? Math.min(100, (sw + sg) / bud * 100) : 0;
  $('#summary').innerHTML = `<div class="nums">
      <div><small>想買 ${want.length} 件</small><b>${money(sw)}</b></div>
      <div><small>已買 ${got.length} 件</small><b>${money(sg)}</b></div>
      <div><small>合計</small><b>${money(sw + sg)}</b></div></div>
    <div class="budget">預算 NT$ <input id="budget" inputmode="numeric" value="${bud || ''}" placeholder="選填">
      ${bud ? `<span>${sw + sg > bud ? '⚠️ 超出 ' + money(sw + sg - bud) : '剩 ' + money(bud - sw - sg)}</span>` : ''}</div>
    ${bud ? `<div class="bar ${sw + sg > bud ? 'over' : ''}"><div style="width:${pct}%"></div></div>` : ''}`;
  const list = S.items.filter(i => cartF === 'all' || (cartF === 'want' ? !i.bought : i.bought));
  const groups = {};
  list.forEach(i => (groups[i.booth] = groups[i.booth] || []).push(i));
  const keys = Object.keys(groups).sort((a, c) => (ORDER[a] ?? 1e9) - (ORDER[c] ?? 1e9));
  $('#cartList').innerHTML = keys.map(k => {
    const b = BY[k] || {booth:k, zone:'A', name:k};
    const its = groups[k].sort((a, c) => a.bought - c.bought || a.ts - c.ts);
    return `<div class="grp"><div class="grp-h" data-open="${k}">${bn(b)}<span class="nm">${esc(b.name)}</span>
      <span class="sub">${money(its.reduce((s, i) => s + i.price * i.qty, 0))} ›</span></div>
      ${its.map(i => itemHTML(i)).join('')}</div>`;
  }).join('') || `<div class="card empty">${S.items.length ? '這個分類沒有商品' : '還沒有記錄。到「攤位」或地圖點選攤位，按「＋ 新增商品」開始記錄。'}</div>`;
  fillThumbs($('#cartList'));
}
$('#summary').addEventListener('change', e => { if (e.target.id === 'budget') { S.budget = parseInt(e.target.value.replace(/[^\d]/g, '')) || 0; save(); renderCart(); } });
$('#cartList').addEventListener('click', e => {
  if (handleItemClick(e)) return;
  const g = e.target.closest('[data-open]'); if (g) openSheet(g.dataset.open);
});

/* ---------- 分享 / 備份 ---------- */
$('#btnShareText').onclick = async () => {
  if (!S.items.length) return toast('清單是空的');
  const groups = {}; S.items.forEach(i => (groups[i.booth] = groups[i.booth] || []).push(i));
  let t = '【2026 台中插畫展 購物清單】\n';
  Object.keys(groups).sort((a, c) => (ORDER[a] ?? 1e9) - (ORDER[c] ?? 1e9)).forEach(k => {
    t += `\n${k} ${BY[k] ? BY[k].name : ''}\n`;
    groups[k].forEach(i => { t += `  ${i.bought ? '☑' : '☐'} ${i.name} ${money(i.price)}×${i.qty}${i.note ? '（' + i.note + '）' : ''}\n`; });
  });
  const tot = S.items.reduce((s, i) => s + i.price * i.qty, 0);
  t += `\n合計 ${money(tot)}`;
  try { if (navigator.share) await navigator.share({text:t}); else { await navigator.clipboard.writeText(t); toast('已複製到剪貼簿'); } }
  catch (e) { if (e.name !== 'AbortError') { try { await navigator.clipboard.writeText(t); toast('已複製到剪貼簿'); } catch (_) { toast('無法分享'); } } }
};
const blobToDataURL = b => new Promise(r => { const f = new FileReader(); f.onload = () => r(f.result); f.readAsDataURL(b); });
$('#btnExport').onclick = async () => {
  toast('準備備份中…');
  const photos = {};
  for (const it of S.items) if (it.photo) { const b = await DB.get(it.id).catch(() => null); if (b) photos[it.id] = await blobToDataURL(b); }
  const data = JSON.stringify({app:'it26', v:1, exported:new Date().toISOString(), state:S, photos});
  const d = new Date(), name = `插畫展備份-${d.getMonth() + 1}${String(d.getDate()).padStart(2, '0')}-${String(d.getHours()).padStart(2, '0')}${String(d.getMinutes()).padStart(2, '0')}.json`;
  const file = new File([data], name, {type:'application/json'});
  try {
    if (navigator.canShare && navigator.canShare({files:[file]})) { await navigator.share({files:[file], title:'插畫展備份'}); return; }
  } catch (e) { if (e.name === 'AbortError') return; }
  const a = document.createElement('a'); a.href = URL.createObjectURL(file); a.download = name; document.body.appendChild(a); a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
};
$('#fileImport').addEventListener('change', async e => {
  const f = e.target.files[0]; e.target.value = ''; if (!f) return;
  try {
    const d = JSON.parse(await f.text()); if (d.app !== 'it26' || !d.state) throw new Error();
    const replace = confirm('按「確定」以備份取代目前資料；按「取消」則合併（保留兩邊的記錄）。');
    if (replace) { await DB.clear(); urlCache.forEach((u, k) => dropURL(k)); S = {fav:{}, visited:{}, items:[], budget:0}; RT = null; renderRoute(); }
    Object.assign(S.fav, d.state.fav || {}); Object.assign(S.visited, d.state.visited || {});
    if (d.state.budget) S.budget = d.state.budget;
    const have = new Set(S.items.map(i => i.id));
    for (const it of d.state.items || []) {
      if (have.has(it.id)) continue; S.items.push(it);
      if (it.photo && d.photos && d.photos[it.id]) { const b = await (await fetch(d.photos[it.id])).blob(); await DB.put(it.id, b); }
    }
    save(); refreshAll(); renderCart(); toast(`已匯入 ${(d.state.items || []).length} 筆商品`);
  } catch (err) { toast('不是有效的備份檔'); }
});

/* ---------- 更多 ---------- */
async function renderMore() {
  $('#nBooth').textContent = BOOTHS.length; $('#dataDate').textContent = DATA_DATE;
  const cl = [];
  if (CONTACT.threads) cl.push(`<a href="https://www.threads.net/@${encodeURIComponent(CONTACT.threads)}" target="_blank" rel="noopener">Threads @${esc(CONTACT.threads)}</a>`);
  if (CONTACT.instagram) cl.push(`<a href="https://www.instagram.com/${encodeURIComponent(CONTACT.instagram)}/" target="_blank" rel="noopener">IG @${esc(CONTACT.instagram)}</a>`);
  $('#contactLine').hidden = !cl.length; $('#contactLinks').innerHTML = cl.join('、');
  let t = `收藏 ${Object.keys(S.fav).length} · 已逛 ${Object.keys(S.visited).length} · 商品 ${S.items.length}（${S.items.filter(i => i.photo).length} 張照片）`;
  if (navigator.storage && navigator.storage.estimate) {
    try { const e = await navigator.storage.estimate(); t += `<br>已使用約 ${(e.usage / 1048576).toFixed(1)} MB`; } catch (_) {}
  }
  if (navigator.storage && navigator.storage.persisted) { try { if (await navigator.storage.persisted()) t += ' · 已設為持久保存'; } catch (_) {} }
  $('#storeInfo').innerHTML = t;
}
$('#btnReset').onclick = async () => {
  if (!confirm('確定清除所有收藏、已逛與購物清單（含照片）？此動作無法復原，建議先匯出備份。')) return;
  S = {fav:{}, visited:{}, items:[], budget:0}; save(); RT = null; renderRoute(); await DB.clear().catch(() => {}); urlCache.forEach((u, k) => dropURL(k));
  refreshAll(); renderMore(); toast('已清除');
};
$('#btnOffline').onclick = async () => {
  if (!('caches' in window)) return toast('此瀏覽器不支援離線快取');
  // 程式與資料由 Service Worker 依版本快取（it26-core-vN），這裡只存品牌圖示
  const urls = BOOTHS.filter(b => b.img && !/^https?:/.test(b.img)).map(b => b.img);
  const c = await caches.open('it26-runtime'); const pg = $('#offProg'); pg.hidden = false; let done = 0, fail = 0;
  const q = urls.slice();
  const worker = async () => { while (q.length) { const u = q.shift();
    try { if (!(await caches.match(u))) { const r = await fetch(u, {cache:'reload'}); if (!r.ok) throw 0; await c.put(u, r); } } catch (_) { fail++; }
    done++; pg.firstElementChild.style.width = (done / urls.length * 100) + '%'; $('#offMsg').textContent = `${done} / ${urls.length}`; } };
  await Promise.all([worker(), worker(), worker(), worker()]);
  $('#offMsg').textContent = fail ? `完成，但有 ${fail} 個檔案失敗，可再按一次重試` : `✅ 完成！已存 ${urls.length} 個檔案，可離線使用`;
  if (!navigator.serviceWorker || !navigator.serviceWorker.controller) $('#offMsg').textContent += '（請重新整理一次頁面讓離線模式生效）';
};

/* ---------- 啟動 ---------- */
if ('serviceWorker' in navigator && location.protocol !== 'file:') navigator.serviceWorker.register('sw.js', {updateViaCache: 'none'}).catch(() => {});
updateBadge();
requestAnimationFrame(() => { layoutMap(); if (S.route) { restoreRoute(); renderRoute(); } });
const hb = new URLSearchParams(location.search).get('b'); if (hb && BY[hb.toUpperCase()]) setTimeout(() => gotoBooth(hb.toUpperCase()), 300);
})();
