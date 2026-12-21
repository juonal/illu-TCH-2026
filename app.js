(() => {
'use strict';
const BOOTHS = window.BOOTHS || [];
const META = window.MAPMETA || {floor:{}};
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

/* ---------- 地圖 ---------- */
const vp = $('#mapVp'), inner = $('#mapInner'), mimg = $('#mapImg'), pinsEl = $('#pins');
let zone = localStorage.getItem('it26-zone') || 'A';
let T = {s:1, x:0, y:0}, base = {w:0, h:0}, selBooth = null;
function setZone(z, keep) {
  zone = z; localStorage.setItem('it26-zone', z);
  $$('#zoneSeg button').forEach(b => b.classList.toggle('on', b.dataset.z === z));
  mimg.src = `images/floor/${z}.png`;
  if (!keep) { layoutMap(); fit(); }
  renderPins();
}
function layoutMap() {
  const m = META.floor[zone] || {w:500, h:800};
  const W = vp.clientWidth, H = vp.clientHeight;
  if (!W) return;
  base = {w: W, h: W * m.h / m.w}; // 寬度填滿，雙指可放大
  inner.style.width = base.w + 'px'; inner.style.height = base.h + 'px';
  clamp(); apply();
}
function fit() {
  const W = vp.clientWidth, H = vp.clientHeight;
  const s = Math.min(1, H / base.h);
  T = {s, x:(W - base.w * s) / 2, y: Math.max(0, (H - base.h * s) / 2)};
  apply();
}
function clamp() {
  const W = vp.clientWidth, H = vp.clientHeight;
  const sw = base.w * T.s, sh = base.h * T.s;
  T.x = sw <= W ? (W - sw) / 2 : Math.min(40, Math.max(W - sw - 40, T.x));
  T.y = sh <= H ? (H - sh) / 2 : Math.min(40, Math.max(H - sh - 40, T.y));
}
function apply() {
  inner.style.transform = `translate(${T.x}px,${T.y}px) scale(${T.s})`;
  inner.style.setProperty('--inv', (1 / T.s).toFixed(4));
}
function zoomAt(f, cx, cy) {
  const ns = Math.min(6, Math.max(0.5, T.s * f)); const r = ns / T.s;
  T.x = cx - (cx - T.x) * r; T.y = cy - (cy - T.y) * r; T.s = ns; clamp(); apply();
}
function centerOn(b, s = 3) {
  const W = vp.clientWidth, H = vp.clientHeight;
  T.s = Math.max(T.s, s);
  T.x = W / 2 - b.x / 100 * base.w * T.s; T.y = H * 0.22 - b.y / 100 * base.h * T.s;
  clamp(); apply();
}
function renderPins() {
  const all = $('#chkAll').checked; let h = '';
  for (const b of BOOTHS) {
    if (b.zone !== zone || b.x == null) continue;
    const n = itemsOf(b.booth).filter(i => !i.bought).length;
    const pos = `left:${b.x}%;top:${b.y}%`;
    if (n) h += `<div class="pin mark buy" style="${pos}">${n}</div>`;
    else if (S.fav[b.booth]) h += `<div class="pin mark fav" style="${pos}">★</div>`;
    else if (S.visited[b.booth]) h += `<div class="pin mark done" style="${pos}">✓</div>`;
    else if (all) h += `<div class="pin dot" style="${pos}"></div>`;
  }
  if (selBooth && BY[selBooth] && BY[selBooth].zone === zone) {
    const b = BY[selBooth]; h += `<div class="pin sel" style="left:${b.x}%;top:${b.y}%"></div>`;
  }
  pinsEl.innerHTML = h;
}
function nearestBooth(cx, cy) {
  const r = vp.getBoundingClientRect();
  const px = (cx - r.left - T.x) / T.s / base.w * 100, py = (cy - r.top - T.y) / T.s / base.h * 100;
  let best = null, bd = Infinity;
  for (const b of BOOTHS) {
    if (b.zone !== zone || b.x == null) continue;
    const dx = (b.x - px) / 100 * base.w * T.s, dy = (b.y - py) / 100 * base.h * T.s;
    const d = dx * dx + dy * dy; if (d < bd) { bd = d; best = b; }
  }
  const lim = Math.max(26, 16 * T.s);
  return bd <= lim * lim ? best : null;
}
// 觸控：拖曳 / 雙指縮放 / 點擊 / 雙擊
const ptrs = new Map(); let gesture = null, lastTap = 0;
vp.addEventListener('pointerdown', e => {
  if (e.target.closest('.map-tools')) return;
  vp.setPointerCapture(e.pointerId);
  ptrs.set(e.pointerId, {x:e.clientX, y:e.clientY});
  if (ptrs.size === 1) gesture = {type:'pan', sx:e.clientX, sy:e.clientY, tx:T.x, ty:T.y, moved:false, t:Date.now()};
  else if (ptrs.size === 2) {
    const [a, b] = [...ptrs.values()];
    gesture = {type:'pinch', d:Math.hypot(a.x - b.x, a.y - b.y), s:T.s, moved:true};
  }
});
vp.addEventListener('pointermove', e => {
  if (!ptrs.has(e.pointerId) || !gesture) return;
  ptrs.set(e.pointerId, {x:e.clientX, y:e.clientY});
  if (gesture.type === 'pan' && ptrs.size === 1) {
    const dx = e.clientX - gesture.sx, dy = e.clientY - gesture.sy;
    if (Math.abs(dx) + Math.abs(dy) > 6) gesture.moved = true;
    T.x = gesture.tx + dx; T.y = gesture.ty + dy; clamp(); apply();
  } else if (gesture.type === 'pinch' && ptrs.size === 2) {
    const [a, b] = [...ptrs.values()]; const r = vp.getBoundingClientRect();
    const d = Math.hypot(a.x - b.x, a.y - b.y);
    zoomAt(gesture.s * d / gesture.d / T.s, (a.x + b.x) / 2 - r.left, (a.y + b.y) / 2 - r.top);
  }
});
const endPtr = e => {
  if (!ptrs.has(e.pointerId)) return;
  ptrs.delete(e.pointerId);
  if (gesture && gesture.type === 'pan' && !gesture.moved && e.type === 'pointerup' && Date.now() - gesture.t < 500) {
    const now = Date.now(); const r = vp.getBoundingClientRect();
    if (now - lastTap < 280) { zoomAt(T.s < 2.5 ? 2 : 0.5, e.clientX - r.left, e.clientY - r.top); lastTap = 0; }
    else {
      lastTap = now;
      const b = nearestBooth(e.clientX, e.clientY);
      if (b) { selBooth = b.booth; renderPins(); openSheet(b.booth); }
    }
  }
  if (ptrs.size === 1) { const [p] = [...ptrs.values()]; gesture = {type:'pan', sx:p.x, sy:p.y, tx:T.x, ty:T.y, moved:true, t:0}; }
  else if (!ptrs.size) gesture = null;
};
vp.addEventListener('pointerup', endPtr); vp.addEventListener('pointercancel', endPtr);
vp.addEventListener('wheel', e => { e.preventDefault(); const r = vp.getBoundingClientRect(); zoomAt(e.deltaY < 0 ? 1.15 : 1 / 1.15, e.clientX - r.left, e.clientY - r.top); }, {passive:false});
['gesturestart', 'gesturechange'].forEach(t => document.addEventListener(t, e => e.preventDefault())); // 阻止 iOS 整頁縮放
$('#zoomIn').onclick = () => zoomAt(1.5, vp.clientWidth / 2, vp.clientHeight / 2);
$('#zoomOut').onclick = () => zoomAt(1 / 1.5, vp.clientWidth / 2, vp.clientHeight / 2);
$('#zoomFit').onclick = () => fit();
$('#zoneSeg').addEventListener('click', e => { const b = e.target.closest('button'); if (b && b.dataset.z !== zone) setZone(b.dataset.z); });
$('#chkAll').addEventListener('change', () => { localStorage.setItem('it26-all', $('#chkAll').checked ? '1' : ''); renderPins(); });
$('#chkAll').checked = localStorage.getItem('it26-all') === '1';
mimg.addEventListener('load', () => { layoutMap(); if (!gotoPending) fit(); else { centerOn(BY[gotoPending]); gotoPending = null; } });
window.addEventListener('resize', () => { if (curView === 'map') layoutMap(); });
setTimeout(() => $('#mapHint').style.opacity = 0, 4000);
let gotoPending = null;
function gotoBooth(id) {
  const b = BY[id]; if (!b) return;
  closeSheet(); selBooth = id; show('map');
  if (b.zone !== zone) { gotoPending = id; setZone(b.zone, true); }
  else requestAnimationFrame(() => { layoutMap(); centerOn(b); renderPins(); });
  setTimeout(() => openSheet(id), 450);
}

/* ---------- 攤位清單 ---------- */
let listF = 'all';
$('#listChips').addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return;
  listF = b.dataset.f; $$('#listChips button').forEach(x => x.classList.toggle('on', x === b)); renderList(); });
let qT; $('#q').addEventListener('input', () => { clearTimeout(qT); qT = setTimeout(renderList, 120); });
function renderList() {
  const q = norm($('#q').value.trim());
  const res = BOOTHS.filter(b => {
    if ('ABC'.includes(listF) && listF.length === 1 && b.zone !== listF) return false;
    if (listF === 'fav' && !S.fav[b.booth]) return false;
    if (listF === 'buy' && !itemsOf(b.booth).length) return false;
    if (listF === 'todo' && S.visited[b.booth]) return false;
    if (q && !(norm(b.name).includes(q) || norm(b.booth).includes(q) || norm(b.booth).replace(/^([abc])/, '$1') === q)) return false;
    return true;
  });
  $('#listCount').textContent = `${res.length} 個攤位` + (listF === 'fav' || listF === 'buy' ? '（依攤位順序，可當逛展路線）' : '');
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
function renderSheet() {
  const b = BY[sheetBooth]; if (!b) return;
  const its = itemsOf(b.booth).sort((a, c) => a.bought - c.bought || a.ts - c.ts);
  const sum = its.reduce((s, i) => s + i.price * i.qty, 0);
  $('#sheetBody').innerHTML = `
    <div class="s-head">${avatar(b)}<div><h2>${esc(b.name)}</h2>${bn(b)} <span class="muted" style="font-size:12px">${b.zone} 區</span></div></div>
    <div class="s-actions">
      <button data-act="fav" class="${S.fav[b.booth] ? 'on' : ''}"><span>${S.fav[b.booth] ? '★' : '☆'}</span>收藏</button>
      <button data-act="visit" class="${S.visited[b.booth] ? 'on v' : ''}"><span>${S.visited[b.booth] ? '✅' : '⬜'}</span>已逛</button>
      <button data-act="map"><span>📍</span>地圖</button>
      <a class="${b.url ? '' : 'dis'}" href="${esc(b.url || '#')}" target="_blank" rel="noopener"><span>🔗</span>介紹</a>
    </div>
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
  renderPins(); updateBadge();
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
function setPrev(u) { $('#photoPrev').hidden = !u; if (u) $('#photoPrev').src = u; $('#photoPh').hidden = !!u; $('#photoClear').hidden = !u; }
$('#photoInput').addEventListener('change', async e => {
  const f = e.target.files[0]; e.target.value = ''; if (!f) return;
  try { pendingPhoto = await compress(f); setPrev(URL.createObjectURL(pendingPhoto)); } catch (err) { toast(err.message); }
});
$('#photoClear').onclick = () => { pendingPhoto = null; setPrev(null); };
$('.stepper').addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; const q = $('#fQty'); q.value = Math.max(1, (parseInt(q.value) || 1) + +b.dataset.d); });
$('#itemCancel').onclick = () => { $('#itemModal').hidden = true; };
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
  save(); $('#itemModal').hidden = true; refreshAll(); toast('已儲存');
  if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
});
$('#itemDel').onclick = async () => {
  if (!confirm('刪除這個商品？')) return;
  const id = editing.id; S.items = S.items.filter(i => i.id !== id);
  await DB.del(id).catch(() => {}); dropURL(id); save(); $('#itemModal').hidden = true; refreshAll();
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
    if (replace) { await DB.clear(); urlCache.forEach((u, k) => dropURL(k)); S = {fav:{}, visited:{}, items:[], budget:0}; }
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
  $('#nBooth').textContent = BOOTHS.length;
  let t = `收藏 ${Object.keys(S.fav).length} · 已逛 ${Object.keys(S.visited).length} · 商品 ${S.items.length}（${S.items.filter(i => i.photo).length} 張照片）`;
  if (navigator.storage && navigator.storage.estimate) {
    try { const e = await navigator.storage.estimate(); t += `<br>已使用約 ${(e.usage / 1048576).toFixed(1)} MB`; } catch (_) {}
  }
  if (navigator.storage && navigator.storage.persisted) { try { if (await navigator.storage.persisted()) t += ' · 已設為持久保存'; } catch (_) {} }
  $('#storeInfo').innerHTML = t;
}
$('#btnReset').onclick = async () => {
  if (!confirm('確定清除所有收藏、已逛與購物清單（含照片）？此動作無法復原，建議先匯出備份。')) return;
  S = {fav:{}, visited:{}, items:[], budget:0}; save(); await DB.clear().catch(() => {}); urlCache.forEach((u, k) => dropURL(k));
  refreshAll(); renderMore(); toast('已清除');
};
$('#btnOffline').onclick = async () => {
  if (!('caches' in window)) return toast('此瀏覽器不支援離線快取');
  const urls = ['./', 'index.html', 'style.css', 'app.js', 'data/booths.js', 'images/floor/A.png', 'images/floor/B.png', 'images/floor/C.png',
    ...BOOTHS.filter(b => b.img && !/^https?:/.test(b.img)).map(b => b.img)];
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
if ('serviceWorker' in navigator && location.protocol !== 'file:') navigator.serviceWorker.register('sw.js').catch(() => {});
updateBadge();
setZone(zone);
const hb = new URLSearchParams(location.search).get('b'); if (hb && BY[hb.toUpperCase()]) setTimeout(() => gotoBooth(hb.toUpperCase()), 300);
})();
