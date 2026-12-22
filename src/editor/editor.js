(function () {
  'use strict';
  const C = window.MindCore, host = window.MindHost;
  const $ = id => document.getElementById(id);
  const cv = $('cv'), ctx = cv.getContext('2d'), stage = $('stage'), edit = $('edit');

  let map = C.newMap();
  let lay = C.layout(map);
  let sel = map.root.id;
  let view = { x: 0, y: 0, k: 1 };
  let hover = null, drop = null, drag = null;
  let pic = null;   // 選取的單張圖片 { id: 節點, i: 第幾張 }
  let editing = null;        // 編輯中的節點與原文字
  let undo = [], redo = [];
  let saved = null;          // 上次存檔時的摘要，用來判斷有沒有修改
  let targetId = null;       // 要更新的圖片代號，新建時是 null
  let saving = false;
  let opened = false;        // 收到頁面資料前不能存檔
  let barOn = true;          // 用滑鼠選節點時顯示旁邊的工具列，改用鍵盤時收起
  let matches = null;        // 搜尋到的節點代號
  let relFrom = null, relAt = null;   // 正在拉關聯線的起點節點與滑鼠位置
  let relSel = null;         // 選取的關聯線
  let focusing = false;      // 專注模式
  let shown = null;          // 目前列出的配色
  let outEdit = null;        // 正在大綱裡改字的節點與原文字

  // ---- 查找 ----
  const box = id => lay.boxes.get(id);
  const home = () => C.centers(map)[0].id;     // 預設選取的節點：第一個中心主題
  const center = n => C.isCenter(map, n);
  // 中心主題只有一個時不能刪；多個中心主題時可以刪到剩一個。
  const removable = n => !!n && n !== map.root && !(center(n) && C.centers(map).length < 2);
  const cur = () => box(sel) || box(home());
  function parentOf(id) {
    let p = null;
    C.walk(map.root, (n, par) => { if (n.id === id) p = par; });
    return p;
  }

  // ---- 重畫 ----
  let queued = false;
  function paint() {
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => { queued = false; render(); });
  }
  function render() {
    const dpr = window.devicePixelRatio || 1;
    const w = stage.clientWidth, h = stage.clientHeight;
    if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(h * dpr)) {
      cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr);
    }
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, cv.width, cv.height);
    ctx.setTransform(view.k * dpr, 0, 0, view.k * dpr, view.x * dpr, view.y * dpr);
    // 畫面縮到小於 100% 時，圖示不跟著縮小，維持 100% 時在螢幕上的大小。
    C.draw(ctx, lay, { iconScale: Math.max(1, 1 / view.k), selected: sel, pic: picked() ? pic.i : -1, hover, drop, handle: drag && drag.link ? drag.node.id : null, matches, rel: relSel, focus: focusing ? focusSet() : null, editing: editing && editing.node.id });
    if (relFrom && relAt) drawPending();
    if (drag && drag.link && drag.active && drag.at) {
      // 拖曳重新連接時，從圓圈畫一條虛線到滑鼠位置。
      const t = C.handlePos(box(drag.node.id));
      ctx.save();
      ctx.strokeStyle = drag.target ? '#2E8B57' : '#8792A2';
      ctx.lineWidth = 2 / view.k;
      ctx.setLineDash([6 / view.k, 4 / view.k]);
      ctx.beginPath();
      ctx.moveTo(t.x, t.y);
      ctx.lineTo(drag.at.x, drag.at.y);
      ctx.stroke();
      ctx.restore();
    }
    drawNav();
    placeEdit();
    placeBar();
    placeRel();
  }

  // ---- 縮圖 ----
  const mini = $('mini'), mctx = mini.getContext('2d');
  let miniOn = true, miniDrag = null, miniView = null;
  try { miniOn = localStorage.getItem('mindmap-mini') !== 'off'; } catch { /* 無法記住設定時，每次都顯示 */ }
  const seenArea = () => ({ x0: -view.x / view.k, y0: -view.y / view.k, x1: (stage.clientWidth - view.x) / view.k, y1: (stage.clientHeight - view.y) / view.k });
  function drawNav() {
    const roomy = stage.clientWidth >= 520 && stage.clientHeight >= 320, dpr = window.devicePixelRatio || 1;
    mini.hidden = !miniOn || !roomy;
    $('miniToggle').hidden = !roomy;
    $('miniToggle').textContent = miniOn ? '隱藏縮圖' : '顯示縮圖';
    $('zoomText').textContent = Math.round(view.k * 100) + '%';
    $('zoomOut').disabled = view.k <= 0.1;
    $('zoomIn').disabled = view.k >= 3;
    if (mini.hidden) return;
    const w = mini.clientWidth, h = mini.clientHeight, b = lay.bounds, s = seenArea();
    if (mini.width !== Math.round(w * dpr) || mini.height !== Math.round(h * dpr)) {
      mini.width = Math.round(w * dpr); mini.height = Math.round(h * dpr);
    }
    // 拖曳方框時固定縮圖比例，方框才會跟著滑鼠走。
    if (!miniDrag) {
      const x0 = Math.min(b.x0, s.x0), y0 = Math.min(b.y0, s.y0), x1 = Math.max(b.x1, s.x1), y1 = Math.max(b.y1, s.y1);
      const k = Math.min((w - 12) / (x1 - x0), (h - 12) / (y1 - y0));
      miniView = { k, x: w / 2 - (x0 + x1) / 2 * k, y: h / 2 - (y0 + y1) / 2 * k };
    }
    const m = miniView;
    mctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    mctx.clearRect(0, 0, w, h);
    mctx.setTransform(m.k * dpr, 0, 0, m.k * dpr, m.x * dpr, m.y * dpr);
    const dot = 1.5 / m.k;   // 節點再小也保留 1.5 像素
    lay.boxes.forEach(o => {
      if (o.depth < 0) return;   // 多個中心主題的容器不畫
      if (o.parent && o.depth > 0) {   // 中心主題的上一層是看不見的容器，不畫線
        const p = box(o.parent.id);
        mctx.strokeStyle = o.color;
        mctx.lineWidth = 0.8 / m.k;
        mctx.beginPath();
        mctx.moveTo(p.x + p.w / 2, C.anchorY(p));
        mctx.lineTo(o.dir > 0 ? o.x : o.x + o.w, C.anchorY(o));
        mctx.stroke();
      }
    });
    lay.boxes.forEach(o => {
      mctx.globalAlpha = o.depth < 2 ? 1 : 0.5;
      mctx.fillStyle = o.color;
      mctx.fillRect(o.x, o.y, Math.max(o.w, dot), Math.max(o.h, dot));
      mctx.globalAlpha = 1;
      const hit = matches && matches.has(o.node.id);
      if (!hit && o.node.id !== sel) return;
      mctx.strokeStyle = hit ? '#E0A100' : '#111827';
      mctx.lineWidth = 2 / m.k;
      mctx.strokeRect(o.x, o.y, o.w, o.h);
    });
    // 看不到的範圍加上淡灰色，目前看到的範圍用方框標出。
    const l = m.x + s.x0 * m.k, t = m.y + s.y0 * m.k, vw = (s.x1 - s.x0) * m.k, vh = (s.y1 - s.y0) * m.k;
    mctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    mctx.beginPath();
    mctx.rect(0, 0, w, h);
    mctx.rect(l, t, vw, vh);
    mctx.fillStyle = 'rgba(27, 36, 48, .12)';
    mctx.fill('evenodd');
    mctx.strokeStyle = '#2F6FDE';
    mctx.lineWidth = 2;
    mctx.strokeRect(l, t, vw, vh);
  }
  const miniAt = e => { const r = mini.getBoundingClientRect(); return { x: (e.clientX - r.left - miniView.x) / miniView.k, y: (e.clientY - r.top - miniView.y) / miniView.k }; };
  function lookAt(x, y) {
    view.x = stage.clientWidth / 2 - x * view.k;
    view.y = stage.clientHeight / 2 - y * view.k;
    paint();
  }
  mini.addEventListener('pointerdown', e => {
    e.preventDefault();
    if (e.button !== 0) return;
    const p = miniAt(e), s = seenArea(), cx = (s.x0 + s.x1) / 2, cy = (s.y0 + s.y1) / 2;
    const inside = p.x >= s.x0 && p.x <= s.x1 && p.y >= s.y0 && p.y <= s.y1;
    // 從方框內開始拖，保留滑鼠與方框中心的距離；點方框外，直接移到那裡。
    miniDrag = inside ? { x: cx - p.x, y: cy - p.y } : { x: 0, y: 0 };
    mini.setPointerCapture(e.pointerId);
    if (!inside) lookAt(p.x, p.y);
  });
  mini.addEventListener('pointermove', e => {
    if (!miniDrag) return;
    const p = miniAt(e);
    lookAt(p.x + miniDrag.x, p.y + miniDrag.y);
  });
  ['pointerup', 'pointercancel'].forEach(t => mini.addEventListener(t, () => { miniDrag = null; paint(); }));
  // 右下角面板在畫布上占用的範圍。
  function navArea() {
    const n = $('nav');
    return { l: n.offsetLeft, t: n.offsetTop, r: n.offsetLeft + n.offsetWidth, b: n.offsetTop + n.offsetHeight };
  }
  function underNav() {
    const a = navArea();
    let hit = false;
    lay.boxes.forEach(o => {
      const l = view.x + o.x * view.k, t = view.y + o.y * view.k;
      if (l < a.r && l + o.w * view.k > a.l && t < a.b && t + o.h * view.k > a.t) hit = true;
    });
    return hit;
  }

  // 輸入框一直跟著選取的節點，中文輸入法的候選字視窗才會出現在正確位置。
  function placeEdit() {
    const b = cur(), s = b.s, st = edit.style;
    st.font = C.fontOf(s);
    st.lineHeight = b.lineH + 'px';
    st.width = Math.max(b.w - b.linkW - b.taskW - s.padX * 2, 40) + 12 + 'px';
    st.height = Math.max(1, b.lines.length) * b.lineH + 'px';
    st.textAlign = b.depth === 0 ? 'center' : 'left';
    const left = (b.depth === 0 ? b.x + s.padX - 6 : b.x + s.padX) + b.taskW;
    st.transform = `translate(${view.x + left * view.k}px, ${view.y + (b.y + s.padY + b.ih) * view.k}px) scale(${view.k})`;
    // 字色規則和圖片相同。
    st.color = st.caretColor = b.depth < 2 ? C.inkOn(b.color) : '#1B2430';
    edit.classList.toggle('idle', !editing);
  }

  // 節點旁的工具列與「＋」按鈕。
  function placeBar() {
    const bar = $('nodebar'), b = cur(), k = view.k, w = stage.clientWidth, h = stage.clientHeight;
    const seen = view.x + (b.x + b.w) * k > 0 && view.x + b.x * k < w && view.y + (b.y + b.h) * k > 0 && view.y + b.y * k < h;
    const show = seen && barOn && opened && !editing && !relFrom && !relSel && $('noter').hidden && !(drag && drag.active) && $('menu').hidden && $('linker').hidden && $('picker').hidden;
    bar.hidden = !show;
    [['plusR', 1], ['plusL', -1]].forEach(([id, dir]) => {
      const btn = $(id);
      btn.hidden = !show || (b.depth ? b.dir !== dir : dir < 0 && map.layout === 'right');
      const gap = b.depth && b.node.children.length ? 20 * k + 13 : 16;
      const x = view.x + (dir > 0 ? b.x + b.w : b.x) * k + dir * gap;
      btn.style.left = x - 11 + 'px';
      btn.style.top = view.y + (b.depth ? C.anchorY(b) : b.y + b.h / 2) * k - 11 + 'px';
    });
    if (!show) { $('tagger').hidden = true; return; }
    const screen = o => ({ l: view.x + o.x * k, t: view.y + o.y * k, r: view.x + (o.x + o.w) * k, b: view.y + (o.y + o.h) * k });
    const me = screen(b), bw = bar.offsetWidth, bh = bar.offsetHeight;
    const x = Math.max(6, Math.min((me.l + me.r - bw) / 2, w - bw - 6));
    // 上方和下方挑蓋住其他節點較少的一邊。
    const cost = y => {
      let c = y < 4 || y + bh > h - 4 ? 1e9 : 0;
      lay.boxes.forEach(o => {
        const s = screen(o);
        c += Math.max(0, Math.min(x + bw, s.r) - Math.max(x, s.l)) * Math.max(0, Math.min(y + bh, s.b) - Math.max(y, s.t));
      });
      const n = navArea();
      c += 4 * Math.max(0, Math.min(x + bw, n.r) - Math.max(x, n.l)) * Math.max(0, Math.min(y + bh, n.b) - Math.max(y, n.t));
      return c;
    };
    const up = me.t - bh - 10, down = me.b + 10;
    bar.style.left = x + 'px';
    bar.style.top = Math.max(4, Math.min(cost(up) <= cost(down) ? up : down, h - bh - 4)) + 'px';
  }

  function refresh() {
    lay = C.layout(map);
    if (!box(sel) || sel === map.root.id && map.multi) sel = home();
    if (relSel && !lay.rels.some(r => r.rel === relSel)) relSel = null;
    syncBar();
    paint();
  }

  // 選到的圖片還在才算數（復原、刪除後可能已經不在）。
  const picked = () => pic && pic.id === sel && C.imagesOf(cur().node)[pic.i] ? pic : null;
  function setPic(p) {
    pic = p;
    // 選了單張圖片時，工具列的刪除鍵改成刪這張圖。
    const one = picked();
    $('remove').hidden = !one && !removable(cur().node);
    $('remove').title = one ? '刪除這張圖片（Delete）' : '刪除（Delete）';
    $('dup').hidden = !dupable(cur().node);
  }
  function removePic() {
    const p = picked();
    if (!p) return;
    const n = cur().node;
    change(() => { const list = C.imagesOf(n).slice(); list.splice(p.i, 1); C.setImages(n, list); });
    setPic(null);
    status('已刪除這張圖片');
  }
  function syncBar() {
    setPic(picked());
    $('openLink').hidden = !cur().node.link;
    $('menuTask').textContent = cur().node.task ? '移除待辦' : '待辦';
    $('task').setAttribute('aria-pressed', String(!!cur().node.task));
    $('task').title = cur().node.task ? '移除待辦（Ctrl+Enter）' : '待辦（Ctrl+Enter）';
    const icons = cur().node.icons || [];
    document.querySelectorAll('.icons button').forEach(b => b.setAttribute('aria-pressed', String(icons.includes(b.dataset.icon))));
    $('undo').disabled = !undo.length && !outEdit;
    $('redo').disabled = !redo.length;
    $('layout').textContent = map.layout === 'both' ? '改為只向右展開' : '改為左右展開';
    $('save').textContent = host.kind === 'browser' ? '下載圖片' : targetId ? '更新頁面' : '放進頁面';
    const color = cur().color.toUpperCase();
    $('custom').value = color.toLowerCase();
    let moved = false;
    C.walk(map.root, n => { if (n.pos) moved = true; });
    $('tidy').disabled = !moved;
    let noted = false;
    C.walk(map.root, n => { if (n.note) noted = true; });
    $('notes').hidden = !noted;
    $('notes').textContent = map.hideNotes ? '顯示備註' : '隱藏備註';
    showSwatches();
    outlineSoon();
    document.querySelectorAll('.swatch').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.c === color)));
    // 只有電腦版視窗需要知道有沒有修改，用來在關閉前提醒。
    if (host.kind === 'desktop') host.send({ type: 'dirty', value: !C.sameSignature(C.signature(map), saved) });
  }

  function status(text, isError) {
    $('status').textContent = text || '';
    $('status').classList.toggle('error', !!isError);
  }

  // ---- 修改與復原 ----
  function snapshot() {
    let path = [];
    const find = (n, trail) => n.id === sel ? (path = trail, true) : n.children.some((c, i) => find(c, trail.concat(i)));
    find(map.root, []);
    return { map: C.clone(map), path };
  }
  function restore(s) {
    map = C.clone(s.map);
    let n = map.root;
    s.path.forEach(i => { n = n.children[i] || n; });
    sel = n.id;
  }
  function change(fn) {
    commit();
    const before = snapshot(), sig = C.signature(map);
    fn();
    if (!C.sameSignature(C.signature(map), sig)) {
      undo.push(before);
      if (undo.length > 200) undo.shift();
      redo = [];
    }
    refresh();
    reveal();
  }
  function travel(from, to) {
    commit();
    if (!from.length) return;
    to.push(snapshot());
    restore(from.pop());
    refresh();
    reveal();
  }

  // ---- 改字 ----
  function beginEdit(keepText) {
    if (editing) return;
    const n = cur().node;
    editing = { node: n, old: n.text, before: snapshot() };
    if (keepText) { edit.value = n.text; edit.select(); } else { n.text = edit.value; }
    refresh();
  }
  function commit() {
    if (outEdit) {
      const o = outEdit, n = o.node;
      outEdit = null;
      n.text = n.text.replace(/\s+$/, '');
      if (!n.text && center(n) && !n.img) n.text = o.old;
      if (n.text !== o.old) {
        undo.push(o.before);
        if (undo.length > 200) undo.shift();
        redo = [];
      }
      if (!editing) refresh();
    }
    if (!editing) return;
    const e = editing;
    editing = null;
    e.node.text = edit.value.replace(/\s+$/, '');
    if (!e.node.text && removable(e.node) && !e.node.children.length && e.fresh && !['img', 'link', 'note', 'task', 'tags', 'icons'].some(k => e.node[k])) {
      const p = parentOf(e.node.id);
      p.children.splice(p.children.indexOf(e.node), 1);
      sel = p.id;
    }
    if (!e.node.text && center(e.node) && !e.node.img) e.node.text = e.old;
    edit.value = '';
    if (!e.fresh && e.node.text !== e.old) { undo.push(e.before); redo = []; }
    refresh();
  }
  // 結束改字但保留空白節點，用在接著要放圖片或連結時。
  function keepNode() {
    if (editing) editing.fresh = false;
    commit();
  }
  function cancelEdit() {
    if (!editing) return;
    edit.value = editing.old;
    commit();
  }

  // ---- 節點操作 ----
  function addChild(side) {
    change(() => {
      const p = cur().node, n = C.node('');
      if (side && center(p) && map.layout === 'both') n.side = side;
      p.collapsed = false;
      p.children.push(n);
      sel = n.id;
    });
    beginEdit(true);
    editing.fresh = true;
  }
  function addSibling(before) {
    commit();
    if (sel === map.root.id || center(cur().node) && !map.multi) return addChild();
    change(() => {
      const me = cur().node, p = parentOf(me.id), n = C.node('');
      if (me.side) n.side = me.side;
      p.children.splice(p.children.indexOf(me) + (before ? 0 : 1), 0, n);
      sel = n.id;
    });
    beginEdit(true);
    editing.fresh = true;
  }
  // 複製選取的節點和它底下的整個分支，放在原節點的下一個位置。
  // 分支內部的關聯線一起複製；手動擺放的節點，複本往下移一個方塊高，不會疊在原節點上。
  const dupable = n => !!n && n !== map.root && (map.multi || !center(n));
  function duplicateNode() {
    commit();
    const me = cur().node;
    if (!dupable(me)) { status('只有一個中心主題時，中心主題不能複製', true); return; }
    const b = box(me.id);
    change(() => {
      const p = parentOf(me.id), ids = new Map();
      const copy = n => {
        const out = Object.assign({}, n, { id: C.node('').id, children: n.children.map(copy) });
        ids.set(n.id, out.id);
        if (n.pos) out.pos = Object.assign({}, n.pos);
        if (n.moreImgs) out.moreImgs = n.moreImgs.slice();
        if (n.icons) out.icons = n.icons.slice();
        if (n.tags) out.tags = n.tags.slice();
        return out;
      };
      const twin = copy(me);
      if (twin.pos) twin.pos.y += b.h + 16;
      p.children.splice(p.children.indexOf(me) + 1, 0, twin);
      map.rels.filter(r => ids.has(r.from) && ids.has(r.to)).forEach(r => map.rels.push({ from: ids.get(r.from), to: ids.get(r.to), text: r.text }));
      sel = twin.id;
    });
    status('已複製節點');
  }
  function removeNode() {
    if (!removable(cur().node)) return;
    change(() => {
      const me = cur().node, p = parentOf(me.id), i = p.children.indexOf(me);
      p.children.splice(i, 1);
      sel = (p.children[i] || p.children[i - 1] || (p === map.root && map.multi ? C.centers(map)[0] : p)).id;
    });
  }
  function toggle(n) {
    if (!n.children.length || n === map.root || center(n)) return;
    change(() => { n.collapsed = !n.collapsed; sel = n.id; });
  }
  function contains(a, id) {
    let hit = false;
    C.walk(a, n => { if (n.id === id) hit = true; });
    return hit;
  }
  // 把節點接到另一個節點底下，位置改由自動排版決定。
  function attach(n, target, side) {
    const p = parentOf(n.id);
    delete n.pos;
    delete n.side;
    if (center(target) && map.layout === 'both') n.side = side;
    if (p !== target) {
      if (center(p)) delete n.color;   // 離開中心主題後，改用新分支的顏色
      p.children.splice(p.children.indexOf(n), 1);
      target.children.push(n);
    }
    target.collapsed = false;
  }
  // 把節點（連同整個分支）拆出來，成為放在 at 位置的獨立中心主題。
  // 原本只有一個中心主題時，先改成多中心主題，原中心主題記下目前位置，畫面上不會移動。
  function detach(n, at) {
    const b = box(n.id), p = parentOf(n.id);
    if (!map.multi) {
      const old = map.root, rb = box(old.id);
      old.pos = { x: rb.x + rb.w / 2, y: rb.y + rb.h / 2 };
      map.root = C.node('', [old]);
      map.multi = true;
    }
    if (center(p)) delete n.color;   // 離開中心主題後，改用中心主題的樣式
    p.children.splice(p.children.indexOf(n), 1);
    delete n.side;
    // 子節點維持在原本那一側，不會被重新分到左右兩邊。
    if (map.layout === 'both') n.children.forEach(c => { if (!c.side) c.side = b.dir > 0 ? 'R' : 'L'; });
    n.pos = { x: at.x, y: at.y };
    map.root.children.push(n);
  }
  // 從 n 往上找，傳回位於 anc 下一層的那個祖先（或 n 自己）。
  function branchUnder(n, anc) {
    let c = n, p = parentOf(c.id);
    while (p && p !== anc) { c = p; p = parentOf(c.id); }
    return p === anc ? c : null;
  }
  function ancestorsOf(n) {
    const s = new Set();
    for (let p = parentOf(n.id); p; p = parentOf(p.id)) s.add(p);
    return s;
  }
  // 把整個分支往下移 dy。中心主題的位置以容器原點為準，其他節點以上一層節點的中心為準。
  function shiftBranch(n, dy) {
    const b = box(n.id);
    if (b.depth === 0) { n.pos = { x: b.x + b.w / 2, y: b.y + b.h / 2 + dy }; return; }
    const p = box(parentOf(n.id).id);
    n.pos = { x: b.x + b.w / 2 - p.x - p.w / 2, y: b.y + b.h / 2 - p.y - p.h / 2 + dy };
  }
  // 排除重疊：手動位置都保留，只把重疊的分支往下推開。每次推開兩個重疊節點所在的不同分支中較低的那一支。
  function spreadOut() {
    const GAP = 12;
    for (let round = 0; round < 300; round++) {
      lay = C.layout(map);
      const list = [...lay.boxes.values()].filter(b => b.depth >= 0).sort((p, q) => p.y - q.y);
      let moved = false;
      for (let i = 0; i < list.length && !moved; i++) {
        const A = list[i], up = ancestorsOf(A.node);
        for (let j = i + 1; j < list.length; j++) {
          const B = list[j];
          if (B.y >= A.y + A.h + GAP) break;
          if (B.x >= A.x + A.w + GAP || A.x >= B.x + B.w + GAP) continue;
          if (up.has(B.node) || ancestorsOf(B.node).has(A.node)) continue;   // 上下層節點本來就相連
          let lca = parentOf(B.node.id);
          while (lca && !up.has(lca)) lca = parentOf(lca.id);
          // 推開兩個分支中，分支本身位置較低的那一支。只看重疊節點的高低會推錯：
          // 例如上方中心主題的下半部和下方中心主題的上半部重疊時，會把上方的整個中心主題推到最下面。
          const bA = lca ? branchUnder(A.node, lca) : A.node, bB = lca ? branchUnder(B.node, lca) : B.node;
          if (!bA || !bB || !box(bA.id) || !box(bB.id) || box(bA.id).depth < 0 || box(bB.id).depth < 0) continue;
          const yA = box(bA.id).y + box(bA.id).h / 2, yB = box(bB.id).y + box(bB.id).h / 2;
          if (yA > yB) shiftBranch(bA, B.y + B.h + GAP - A.y);
          else shiftBranch(bB, A.y + A.h + GAP - B.y);
          moved = true;
          break;
        }
      }
      if (!moved) return;
    }
  }
  // 重新排列：保留每個節點目前在左邊或右邊、上下的先後順序，拿掉手動偏移，排整齊；
  // 中心主題的位置保留，最後推開彼此重疊的分支。
  function tidy() {
    change(() => {
      lay = C.layout(map);
      const mid = n => { const b = box(n.id); return b.y + b.h / 2; };
      C.walk(map.root, n => {
        const b = box(n.id);
        if (!b || !n.children.length || n.children.some(c => !box(c.id))) return;   // 收合的分支不動
        if (b.depth >= 0 && center(n)) n.children.forEach(c => { const cb = box(c.id); c.side = cb.x + cb.w / 2 < b.x + b.w / 2 ? 'L' : 'R'; });
        n.children.sort((p, q) => mid(p) - mid(q));
      });
      C.walk(map.root, n => { const b = box(n.id); if (!b || b.depth > 0) delete n.pos; });
      spreadOut();
    });
    fit();
  }
  // 依位置排序大綱：同一層的節點依畫面上的上下位置重排，越上面的排越前面。
  // 左右側不變；圖上的位置也保持不變，順序改變後會跑位的節點，改記下原本的位置。收合的分支不動。
  function sortByY() {
    lay = C.layout(map);
    const par = new Map();
    C.walk(map.root, (n, p) => { if (p) par.set(n, p); });
    const mid = b => ({ x: b.x + b.w / 2, y: b.y + b.h / 2 });
    // 中心主題記絕對位置，其他節點記相對上一層中心的位置，和 pos 的定義相同。
    const rel = (L, n) => {
      const b = L.boxes.get(n.id), m = mid(b);
      if (b.depth <= 0) return m;
      const pm = mid(L.boxes.get(par.get(n).id));
      return { x: m.x - pm.x, y: m.y - pm.y };
    };
    const old = new Map();
    lay.boxes.forEach(b => { if (b.depth >= 0 && (b.depth > 0 || par.has(b.node))) old.set(b.node, rel(lay, b.node)); });
    let changed = false;
    C.walk(map.root, n => {
      const b = box(n.id);
      if (!b || n.children.length < 2 || n.children.some(c => !box(c.id))) return;
      const before = n.children.slice();
      n.children.sort((p, q) => mid(box(p.id)).y - mid(box(q.id)).y);
      if (n.children.some((c, i) => c !== before[i])) changed = true;
    });
    if (!changed) return false;
    for (let round = 0; round < 5; round++) {
      const L = C.layout(map);
      let pinned = false;
      old.forEach((o, n) => {
        if (!L.boxes.get(n.id)) return;
        const now = rel(L, n);
        if (Math.abs(now.x - o.x) > 0.5 || Math.abs(now.y - o.y) > 0.5) { n.pos = { x: o.x, y: o.y }; pinned = true; }
      });
      if (!pinned) break;
    }
    lay = C.layout(map);
    return true;
  }
  function shift(delta) {
    const me = cur().node, p = parentOf(me.id);
    if (!p) return;
    // 左右展開時，只和同一側的節點交換順序。
    const same = p.children.filter(c => c.side === me.side);
    const other = same[same.indexOf(me) + delta];
    if (!other) return;
    change(() => {
      const a = p.children.indexOf(me), b = p.children.indexOf(other);
      p.children[a] = other; p.children[b] = me;
    });
  }
  function setColor(c) {
    change(() => {
      const me = cur().node;
      // 整個分支一起換色，下層原本另外指定的顏色也跟著更新。
      if (!center(me)) C.walk(me, n => { delete n.color; });
      me.color = c;
    });
  }

  // ---- 專注模式 ----
  // 選取的節點、它的上層和下層維持原色。
  function focusSet() {
    const ids = new Set();
    C.walk(cur().node, n => ids.add(n.id));
    for (let b = cur(); b.parent; b = box(b.parent.id)) ids.add(b.parent.id);
    return ids;
  }
  function toggleFocus() {
    focusing = !focusing;
    $('focus').setAttribute('aria-pressed', String(focusing));
    paint();
  }

  // ---- 大綱 ----
  const rows = new Map();
  const outFold = new Set();   // 大綱裡收起來的中心主題；只影響大綱，不改心智圖
  let outQueued = false, outSel = null, outDrag = null;
  function outlineSoon() {
    if (outQueued || $('outline').hidden) return;
    outQueued = true;
    requestAnimationFrame(() => { outQueued = false; syncOutline(); });
  }
  function makeRow(n) {
    const li = document.createElement('li'), mark = document.createElement('button'), check = document.createElement('input'), ta = document.createElement('textarea');
    mark.className = 'mark';
    mark.tabIndex = check.tabIndex = -1;
    check.type = 'checkbox';
    check.setAttribute('aria-label', '完成');
    ta.spellcheck = false;
    const ico = document.createElement('span');   // 節點圖示，只顯示不能點
    ico.className = 'ico';
    li.append(mark, check, ico, ta);
    Object.assign(li, { node: n, mark, check, ico, ta });
    rows.set(n.id, li);
    return li;
  }
  // 大綱只更新有變動的列，節點很多時也不必整份重建。
  function syncOutline(moveFocus) {
    const list = $('outList');
    if ($('outline').hidden) return;
    const inside = moveFocus || list.contains(document.activeElement), seen = new Set();
    let at = list.firstChild;
    const visit = (n, depth, color) => {
      const li = rows.get(n.id) || makeRow(n);
      seen.add(n.id);
      if (li === at) at = at.nextSibling; else list.insertBefore(li, at);
      const open = depth ? !n.collapsed : !outFold.has(n.id), kids = n.children.length > 0;
      const state = [depth, color, kids, open, n.task, !!n.img, n.id === sel, (n.icons || []).join('+')].join();
      if (li.state !== state) {
        li.state = state;
        li.style.setProperty('--d', Math.min(depth, 12));
        li.style.setProperty('--c', color);
        li.classList.toggle('sel', n.id === sel);
        li.mark.textContent = kids ? (open ? '▾' : '▸') : '•';
        li.mark.classList.toggle('leaf', !kids);   // 不用 disabled，沒有子節點的列也要能拖曳
        li.mark.setAttribute('aria-label', !kids ? '節點' : open ? '收合' : '展開');
        li.mark.title = '點一下收合或展開，按住拖曳可以移動';
        li.check.hidden = !n.task;
        li.check.checked = n.task === 'done';
        li.ico.replaceChildren(...(n.icons || []).map(id => iconCanvas(id, 14)));
        li.ico.hidden = !(n.icons && n.icons.length);
        li.ico.title = n.icons ? C.iconNames(n.icons) : '';
        li.ta.placeholder = n.img ? '[圖片]' : '空白節點';
        li.ta.setAttribute('aria-label', `第 ${depth + 1} 層節點`);
      }
      if (li.ta.value !== n.text && !(outEdit && outEdit.node === n)) li.ta.value = n.text;
      const lines = n.text.split('\n').length;
      if (li.ta.rows !== lines) li.ta.rows = lines;
      if (open) n.children.forEach(c => visit(c, depth + 1, c.color || color));
    };
    if (map.multi) map.root.children.forEach(c => visit(c, 0, c.color || C.themeOf(map).root));
    else visit(map.root, 0, map.root.color || '#27364B');
    rows.forEach((li, id) => { if (!seen.has(id)) { rows.delete(id); li.remove(); } });
    const row = rows.get(sel);
    if (!row) return;
    if (inside && document.activeElement !== row.ta) { row.ta.focus(); row.ta.setSelectionRange(row.ta.value.length, row.ta.value.length); }
    if (outSel !== sel) { outSel = sel; row.scrollIntoView({ block: 'nearest' }); }
  }
  function toggleOutline() {
    const p = $('outline'), before = stage.clientWidth;
    commit();
    p.hidden = !p.hidden;
    $('outlineOpen').setAttribute('aria-pressed', String(!p.hidden));
    $('outlineOpen').title = (p.hidden ? '顯示大綱' : '收起大綱') + '（Ctrl+L）';
    // 畫布變寬或變窄時，讓心智圖留在中央。
    view.x += (stage.clientWidth - before) / 2;
    outSel = null;
    if (p.hidden) edit.focus(); else syncOutline(true);
    reveal();
    paint();
  }
  function outAdd() {
    const first = center(cur().node) && !map.multi;
    change(() => {
      const me = cur().node, n = C.node('');
      if (first) me.children.unshift(n);
      else {
        const p = parentOf(me.id);
        if (me.side) n.side = me.side;
        p.children.splice(p.children.indexOf(me) + 1, 0, n);
      }
      sel = n.id;
    });
  }
  function outIndent() {
    const me = cur().node, p = parentOf(me.id), prev = p && p.children[p.children.indexOf(me) - 1];
    if (prev) change(() => attach(me, prev));
  }
  function outOutdent() {
    const me = cur().node, p = parentOf(me.id);
    let g = p && parentOf(p.id);
    if (!p || center(me)) return;
    if (!g && !map.multi) {
      // 第一層分支往外移一層，就成為另一個中心主題。
      change(() => {
        map.root = C.node('', [p]);
        map.multi = true;
        delete me.side;
        delete me.pos;
        p.children.splice(p.children.indexOf(me), 1);
        map.root.children.push(me);
      });
      return;
    }
    if (!g) return;
    change(() => {
      delete me.pos;
      p.children.splice(p.children.indexOf(me), 1);
      g.children.splice(g.children.indexOf(p) + 1, 0, me);
      if (center(g) && p.side) me.side = p.side;
    });
  }
  function outRemove() {
    const ids = [...$('outList').children].map(li => li.node.id), at = ids.indexOf(sel);
    removeNode();
    if (box(ids[at - 1])) select(ids[at - 1]);
  }
  const rowOf = e => e.target.closest('li');
  $('outList').addEventListener('pointerdown', e => {
    barOn = true;
    const li = rowOf(e);
    // 按住列首的箭頭或圓點拖曳，可以把節點移到其他位置。
    if (li && e.target === li.mark && e.button === 0) outDrag = { li, sy: e.clientY, active: false };
  });
  // 放開時的位置：列的上方四分之一是放在它前面，下方四分之一是放在它後面，中間是成為它的下一層。
  function outZone(n, li, y) {
    const r = li.getBoundingClientRect(), f = (y - r.top) / r.height;
    const t = li.node;
    if (t === n || contains(n, t.id)) return null;
    const topT = center(t) || t === map.root, topN = center(n) || n === map.root;
    if (topN) return topT && map.multi && t !== map.root ? (f < 0.5 ? 'before' : 'after') : null;   // 中心主題只能和中心主題換順序
    if (topT) return 'in';
    return f < 0.25 ? 'before' : f > 0.75 ? 'after' : 'in';
  }
  function outMark(li, zone) {
    $('outList').querySelectorAll('.drop-before,.drop-after,.drop-in').forEach(x => x.classList.remove('drop-before', 'drop-after', 'drop-in'));
    if (li && zone) li.classList.add('drop-' + zone);
  }
  window.addEventListener('pointermove', e => {
    if (!outDrag) return;
    if (!outDrag.active && Math.abs(e.clientY - outDrag.sy) < 5) return;
    outDrag.active = true;
    outDrag.li.mark.dragged = true;
    const el = document.elementFromPoint(e.clientX, e.clientY), li = el && el.closest && el.closest('#outList li');
    outDrag.to = li || null;
    outDrag.zone = li ? outZone(outDrag.li.node, li, e.clientY) : null;
    outMark(outDrag.to, outDrag.zone);
  });
  window.addEventListener('pointerup', () => {
    const d = outDrag;
    outDrag = null;
    if (!d || !d.active) return;
    outMark(null);
    if (d.to && d.zone) outMove(d.li.node, d.to.node, d.zone);
  });
  function outMove(n, t, zone) {
    change(() => {
      const from = parentOf(n.id);
      if (center(n)) {   // 中心主題換順序
        const list = map.root.children;
        list.splice(list.indexOf(n), 1);
        list.splice(list.indexOf(t) + (zone === 'after' ? 1 : 0), 0, n);
        return;
      }
      const to = zone === 'in' ? t : parentOf(t.id);
      delete n.pos;
      if (center(from) && from !== to) delete n.color;   // 離開中心主題後，改用新分支的顏色
      from.children.splice(from.children.indexOf(n), 1);
      if (zone === 'in') { to.children.push(n); to.collapsed = false; outFold.delete(to.id); }
      else to.children.splice(to.children.indexOf(t) + (zone === 'after' ? 1 : 0), 0, n);
      if (center(to)) {
        if (map.layout === 'both') n.side = zone === 'in' ? n.side || 'R' : t.side || 'R';
      } else delete n.side;
      sel = n.id;
    });
  }
  $('outList').addEventListener('focusin', e => {
    const li = rowOf(e);
    if (!li || e.target !== li.ta) return;
    closeMenu();
    stopRel();
    relSel = null;
    if (editing) commit();
    if (box(li.node.id)) select(li.node.id);
  });
  $('outList').addEventListener('input', e => {
    const li = rowOf(e);
    if (e.target !== li.ta) return;
    if (!outEdit) outEdit = { node: li.node, old: li.node.text, before: snapshot() };
    li.node.text = li.ta.value;
    barOn = false;
    lay = C.layout(map);
    syncBar();
    reveal();
    paint();
  });
  $('outList').addEventListener('click', e => {
    const li = rowOf(e);
    if (!li) return;
    if (e.target === li.mark && !li.mark.dragged) {
      commit();
      const n = li.node;
      if (!n.children.length) { /* 沒有子節點，不必收合 */ }
      else if (center(n) || n === map.root) { if (!outFold.delete(n.id)) outFold.add(n.id); syncOutline(); }
      else toggle(n);
    }
    li.mark.dragged = false;
    if (e.target === li.check) { commit(); select(li.node.id); checkTask(li.node); }
  });
  $('outList').addEventListener('keydown', e => {
    const li = rowOf(e);
    if (e.isComposing || e.keyCode === 229 || !li || e.target !== li.ta) return;
    const k = e.key, ctrl = e.ctrlKey || e.metaKey, low = k.toLowerCase(), ta = li.ta;
    const run = (fn, keep) => { e.preventDefault(); fn(); if (keep) syncOutline(true); };
    if (!['Control', 'Shift', 'Alt', 'Meta'].includes(k)) barOn = false;
    if (ctrl) {
      if (low === 's') return run(save);
      if (low === 'f') return run(e.shiftKey ? toggleFocus : openFind);
      if (low === 'l') return run(toggleOutline);
      if (low === 'k') return run(linkDialog);
      if (low === 'm') return run(() => openNote());
      if (low === 'd' && !e.shiftKey) return run(duplicateNode, true);
      if (low === 'z') return run(() => e.shiftKey ? travel(redo, undo) : travel(undo, redo), true);
      if (low === 'y') return run(() => travel(redo, undo), true);
      if (k === 'Enter') return run(cycleTask, true);
      if (k === 'ArrowUp') return run(() => shift(-1), true);
      if (k === 'ArrowDown') return run(() => shift(1), true);
      return;
    }
    if (k === 'Enter' && !e.shiftKey) return run(outAdd, true);
    if (k === 'Tab') return run(e.shiftKey ? outOutdent : outIndent, true);
    if (k === 'Escape') return run(() => { commit(); edit.focus(); paint(); });
    if (k === 'Backspace' && !ta.value && !li.node.children.length && removable(li.node)) return run(outRemove, true);
    const next = k === 'ArrowUp' && !ta.value.slice(0, ta.selectionStart).includes('\n') ? li.previousSibling
      : k === 'ArrowDown' && !ta.value.slice(ta.selectionEnd).includes('\n') ? li.nextSibling : null;
    if (next) run(() => next.ta.focus());
  });

  // ---- 待辦、標籤與備註 ----
  function toggleTask() {
    keepNode();
    change(() => { const n = cur().node; if (n.task) delete n.task; else n.task = 'todo'; });
  }
  function checkTask(n) { change(() => { n.task = n.task === 'done' ? 'todo' : 'done'; }); }
  // 快速鍵依序切換：待辦、完成、移除。
  function cycleTask() {
    keepNode();
    const n = cur().node;
    if (n.task === 'todo') checkTask(n); else toggleTask();
  }

  // 節點圖示：按一下加上，再按一下移除；一個節點可以有多個，依固定順序排列。
  function toggleIcon(id) {
    keepNode();
    change(() => {
      const n = cur().node, now = n.icons || [];
      const next = C.cleanIcons(now.includes(id) ? now.filter(x => x !== id) : now.concat(id));
      if (next.length) n.icons = next; else delete n.icons;
    });
  }
  // 圖示按鈕上的小圖，和心智圖上畫的一樣。
  function iconCanvas(id, size) {
    const c = document.createElement('canvas'), k = window.devicePixelRatio || 1;
    c.width = c.height = Math.round(size * k);
    c.style.width = c.style.height = size + 'px';
    const g = c.getContext('2d');
    g.scale(k, k);
    C.drawIcon(g, id, size / 2, size / 2, size / 2 - 1);
    return c;
  }
  ['iconer', 'menuIcons'].forEach(box => C.ICONS.forEach((icon, i) => {
    const b = document.createElement('button');
    b.dataset.icon = icon.id;
    b.title = `${icon.name}（Ctrl+${i + 1}）`;
    b.setAttribute('aria-label', icon.name);
    b.appendChild(iconCanvas(icon.id, 18));
    b.onclick = () => { if (box === 'menuIcons') closeMenu(); toggleIcon(icon.id); edit.focus(); };
    $(box).appendChild(b);
  }));

  function setTags(tags) {
    change(() => { const n = cur().node; if (tags.length) n.tags = tags; else delete n.tags; });
  }
  function openTags() {
    keepNode();
    barOn = true;
    $('tagger').hidden = false;
    fillTags();
    placeBar();
    $('tagInput').focus();
  }
  // 列出整張圖用過的標籤，點一下就能加上或移除。
  function fillTags() {
    const mine = cur().node.tags || [], all = new Set();
    C.walk(map.root, n => (n.tags || []).forEach(t => all.add(t)));
    $('tagInput').value = mine.join('、');
    const list = $('tagList');
    list.textContent = '';
    [...all].slice(0, 30).forEach(t => {
      const b = document.createElement('button');
      b.textContent = t;
      b.setAttribute('aria-pressed', String(mine.includes(t)));
      b.onclick = () => {
        const now = C.cleanTags($('tagInput').value);
        setTags(now.includes(t) ? now.filter(x => x !== t) : now.concat(t));
        fillTags();
      };
      list.appendChild(b);
    });
  }
  function closeTags() { $('tagger').hidden = true; edit.focus(); paint(); }

  let noteNode = null, noteSize = null;
  function openNote(n) {
    keepNode();
    noteNode = n || cur().node;
    $('noteInput').value = noteNode.note || '';
    $('noteClear').hidden = !noteNode.note;
    // 拖曳調整過的大小，這次開著編輯器期間都沿用；沒調整過時是視窗的八成大。
    const sheet = $('noter').querySelector('.sheet');
    sheet.style.width = noteSize ? noteSize.w + 'px' : '';
    sheet.style.height = noteSize ? noteSize.h + 'px' : '';
    $('noter').hidden = false;
    $('noteInput').focus();
    layoutNoteBody();
    drawPreview();
    paint();
  }
  // 備註視窗右邊的預覽：用和節點上相同的排版畫出來，放大 1.25 倍比較好讀。
  let previewQueued = false;
  function queuePreview() { if (!previewQueued) { previewQueued = true; requestAnimationFrame(() => { previewQueued = false; drawPreview(); }); } }
  function drawPreview() {
    const pane = $('notePreview'), cvs = $('noteCanvas'), text = $('noteInput').value.trim();
    $('noteEmpty').hidden = !!text;
    if ($('noter').hidden || !text) { cvs.width = cvs.height = 0; cvs.style.width = cvs.style.height = '0'; return; }
    const k = 1.25, pad = 12, dpr = window.devicePixelRatio || 1, W = pane.clientWidth;
    const ctx = cvs.getContext('2d');
    const width = Math.max(80, (W - pad * 2) / k);
    const lines = C.noteLayout(text, ctx, width);
    const h = lines.reduce((s, l) => s + l.h, 0) + 4;
    const cssH = Math.ceil((h + 16) * k);
    cvs.style.width = W + 'px'; cvs.style.height = cssH + 'px';
    cvs.width = Math.round(W * dpr); cvs.height = Math.round(cssH * dpr);
    ctx.setTransform(dpr * k, 0, 0, dpr * k, 0, 0);
    C.drawNoteText(ctx, { x: 0, y: 0, s: { padX: pad / k, padY: 8 }, tagH: 0, noteH: h, noteW: width, noteLines: lines, h: h + 16, w: W / k, depth: 1 }, '#1B2430');
  }
  function closeNote(save) {
    const n = noteNode, text = $('noteInput').value.trimEnd();
    noteNode = null;
    $('noter').hidden = true;
    edit.focus();
    if (save) change(() => { if (text.trim()) n.note = text; else delete n.note; });
    else { syncBar(); paint(); }
  }

  // ---- 關聯線 ----
  function startRel() {
    keepNode();
    relFrom = cur().node.id;
    relAt = null;
    relSel = null;
    status('點選要連到的節點，按 Esc 取消');
    paint();
  }
  function stopRel() {
    if (!relFrom) return;
    relFrom = relAt = null;
    status('');
    paint();
  }
  function finishRel(to) {
    const from = relFrom;
    stopRel();
    if (!to || to === from) return;
    let r = map.rels.find(x => x.from === from && x.to === to || x.from === to && x.to === from);
    if (!r) change(() => { r = { from, to, text: '' }; map.rels.push(r); });
    selectRel(r);
  }
  function selectRel(r) {
    relSel = r;
    $('relInput').value = r.text || '';
    placeRel();
    $('relInput').focus();
    paint();
  }
  function closeRel() { relSel = null; edit.focus(); paint(); }
  function drawPending() {
    const b = box(relFrom);
    if (!b) return;
    ctx.strokeStyle = '#111827';
    ctx.lineWidth = 2;
    ctx.setLineDash([7, 5]);
    ctx.beginPath();
    ctx.moveTo(b.x + b.w / 2, b.y + b.h / 2);
    ctx.lineTo(relAt.x, relAt.y);
    ctx.stroke();
    ctx.setLineDash([]);
  }
  function placeRel() {
    const r = relSel && lay.rels.find(x => x.rel === relSel), bar = $('relbar');
    bar.hidden = !r;
    if (!r) return;
    const x = view.x + r.mid.x * view.k, y = view.y + r.mid.y * view.k + (r.label ? r.label.h / 2 * view.k : 0) + 10;
    bar.style.left = Math.max(6, Math.min(x - bar.offsetWidth / 2, stage.clientWidth - bar.offsetWidth - 6)) + 'px';
    bar.style.top = Math.max(6, Math.min(y, stage.clientHeight - bar.offsetHeight - 6)) + 'px';
  }
  function hitRel(x, y) {
    const p = toWorld(x, y), reach = 7 / Math.min(1, view.k);
    return lay.rels.find(r => r.label && p.x >= r.label.x && p.x <= r.label.x + r.label.w && p.y >= r.label.y && p.y <= r.label.y + r.label.h ||
      r.points.some((q, i) => i && segment(p, r.points[i - 1], q) <= reach));
  }
  // 點到線段的距離。
  function segment(p, a, b) {
    const dx = b.x - a.x, dy = b.y - a.y, t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy || 1)));
    return Math.hypot(p.x - a.x - dx * t, p.y - a.y - dy * t);
  }

  // ---- 連結與圖片 ----
  let pageSeq = 0, pageTimer = 0, linkNode = null, linkWeb = null, linkPasted = null;

  function openLink(n) {
    if (C.youtubeId(n.link)) return playVideo(n);
    const url = host.kind === 'desktop' ? n.link : n.web || n.link;
    if (host.kind === 'desktop') host.send({ type: 'open', url });
    else if (/^(onenote|mailto):/i.test(url)) location.href = url;
    else window.open(url, '_blank', 'noopener');
  }
  function applyLink(n, link) {
    change(() => {
      delete n.web;
      if (!link) { delete n.link; return; }
      n.link = link.url;
      if (link.web && link.web !== link.url) n.web = link.web;
      if (!n.text) n.text = link.title || link.url;
    });
    if (link) attachVideo(n);
  }

  // ---- YouTube 影片 ----
  // 節點連到 YouTube 影片、而且還沒有圖片時，抓影片縮圖放上去（加上播放符號），
  // 節點文字還是網址時改成影片標題。縮圖存在心智圖裡，貼回 OneNote 後也看得到。
  const VIDEO_W = 192, VIDEO_H = 108;
  async function videoThumb(id) {
    const res = await fetch(`https://i.ytimg.com/vi/${id}/mqdefault.jpg`);
    if (!res.ok) throw new Error('thumbnail ' + res.status);
    const bmp = await createImageBitmap(await res.blob());
    const c = document.createElement('canvas');
    c.width = 320; c.height = 180;
    const g = c.getContext('2d');
    g.drawImage(bmp, 0, 0, 320, 180);
    g.fillStyle = 'rgba(0, 0, 0, .55)';
    g.beginPath(); g.arc(160, 90, 30, 0, Math.PI * 2); g.fill();
    g.strokeStyle = '#fff'; g.lineWidth = 3; g.stroke();
    g.fillStyle = '#fff';
    g.beginPath(); g.moveTo(150, 74); g.lineTo(150, 106); g.lineTo(176, 90); g.closePath(); g.fill();
    return c.toDataURL('image/jpeg', 0.85);
  }
  async function videoTitle(url) {
    try {
      const res = await fetch('https://www.youtube.com/oembed?format=json&url=' + encodeURIComponent(url));
      return res.ok ? String((await res.json()).title || '').trim() : '';
    } catch (err) { return ''; }
  }
  async function attachVideo(n) {
    const id = C.youtubeId(n.link);
    if (!id || C.imagesOf(n).length) return;
    const url = n.link;
    status('正在取得影片縮圖…');
    try {
      const [src, title] = await Promise.all([videoThumb(id), videoTitle(url)]);
      if (!contains(map.root, n.id) || n.link !== url || C.imagesOf(n).length) { status(''); return; }
      change(() => {
        C.setImages(n, [C.safeImage({ src, w: VIDEO_W, h: VIDEO_H })]);
        if (title && (!n.text || n.text === url)) n.text = title;
      });
      status('已加上影片縮圖：點兩下縮圖可以播放');
    } catch (err) {
      console.warn(err);
      status('無法取得影片縮圖，請確認網路連線；連結仍然保留', true);
    }
  }
  let playing = null;
  function playVideo(n) {
    const id = C.youtubeId(n.link);
    if (!id) return;
    commit();
    playing = n;
    $('playerFrame').src = `https://www.youtube-nocookie.com/embed/${id}?autoplay=1&rel=0`;
    $('playerTitle').textContent = n.text || '';
    $('player').hidden = false;
    $('playerClose').focus();
  }
  function closePlayer() {
    if ($('player').hidden) return;
    $('player').hidden = true;
    $('playerFrame').src = 'about:blank';   // 停止播放
    playing = null;
    edit.focus();
  }
  $('playerClose').onclick = closePlayer;
  $('playerBrowser').onclick = () => {
    const n = playing;
    closePlayer();
    if (!n) return;
    if (host.kind === 'desktop') host.send({ type: 'open', url: n.link }); else window.open(n.link, '_blank', 'noopener');
  };
  $('player').addEventListener('pointerdown', e => { if (e.target === $('player')) closePlayer(); });
  $('player').addEventListener('keydown', e => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closePlayer(); } });
  function linkDialog() {
    keepNode();
    linkNode = cur().node;
    $('linkInput').value = linkNode.link || '';
    linkWeb = linkNode.web || null;
    $('linkInput').placeholder = host.kind === 'browser' ? '貼上網址' : '貼上網址，或輸入 OneNote 頁面名稱';
    $('linkClear').hidden = !linkNode.link;
    $('linkError').textContent = '';
    $('pages').textContent = '';
    $('linker').hidden = false;
    $('linkInput').select();
    $('linkInput').focus();
    askPages('');
    paint();
  }
  function closeLinker() { $('linker').hidden = true; linkNode = null; edit.focus(); paint(); }
  function askPages(query) {
    if (host.kind !== 'browser') host.send({ type: 'pages', query, seq: ++pageSeq });
  }
  function showPages(m) {
    if (m.seq !== pageSeq || !linkNode) return;
    const ul = $('pages');
    ul.textContent = '';
    m.items.forEach(p => {
      const li = document.createElement('li'), b = document.createElement('button'), path = document.createElement('small');
      b.textContent = p.title;
      path.textContent = p.path;
      b.appendChild(path);
      b.onclick = () => {
        if (p.url) return choosePage(p);
        host.send({ type: 'link', id: p.id, title: p.title });
      };
      li.appendChild(b);
      ul.appendChild(li);
    });
    if (!m.items.length) $('linkError').textContent = '找不到符合的 OneNote 頁面';
  }
  function choosePage(p) {
    const url = C.safeLink(p.url);
    if (!linkNode) return;
    if (!url) { $('linkError').textContent = '這個頁面沒有可用的連結'; return; }
    const n = linkNode;
    closeLinker();
    applyLink(n, { url, web: C.safeLink(p.web), title: p.title });
  }
  function submitLink() {
    let value = $('linkInput').value.trim(), web = null;
    // OneNote 複製連結時有網頁版與桌面版兩行，貼進單行輸入框會接成一串。拆開後以桌面版為主。
    const at = value.search(/onenote:/i);
    if (at > 0 && /^https?:\/\//i.test(value)) { web = C.safeLink(value.slice(0, at)); value = value.slice(at); }
    const url = C.safeLink(value);
    if (!url) { $('linkError').textContent = '請貼上 https、mailto 或 onenote 開頭的連結，或從清單選擇頁面'; return; }
    if (!web && linkWeb && url === linkNode.link) web = linkWeb;   // 沒改連結時保留原本的網頁版連結
    if (!web && linkPasted && linkPasted.url === url) web = linkPasted.web;
    const n = linkNode;
    closeLinker();
    applyLink(n, { url, web });
  }

  // 從剪貼簿或拖放的內容取出連結。內容含有其他文字時傳回空清單，改當成條列處理。
  function linksFrom(dt) {
    const plain = (dt.getData('text/plain') || dt.getData('text/uri-list') || '').trim();
    const html = dt.getData('text/html');
    let found = [];
    if (html) {
      const doc = new DOMParser().parseFromString(html, 'text/html');
      const as = [...doc.querySelectorAll('a[href]')];
      const rest = as.reduce((t, a) => t.replace(a.textContent, ''), doc.body.textContent).replace(/[\s()（）|]/g, '');
      if (as.length && !rest) found = as.map(a => ({ url: C.safeLink(a.getAttribute('href')), title: a.textContent.trim() }));
    }
    if (!found.length && plain) {
      // OneNote 的本機頁面連結可能含有空格，所以一行當成一個連結。
      const lines = plain.split(/\r?\n/).map(t => t.trim()).filter(t => t && !t.startsWith('#'));
      const urls = lines.map(t => /^onenote:/i.test(t) || !/\s/.test(t) ? C.safeLink(t) : null);
      if (urls.length && urls.every(Boolean)) found = urls.map(url => ({ url, title: '' }));
    }
    found = found.filter(f => f.url);
    // OneNote 複製頁面連結時會同時放入桌面版與網頁版兩個連結，合併成一個。
    const note = found.filter(f => /^onenote:/i.test(f.url)), web = found.filter(f => /^https?:/i.test(f.url));
    if (note.length === 1 && web.length === 1 && found.length === 2) return [Object.assign({}, note[0], { web: web[0].url })];
    return found;
  }
  function addLinks(n, links) {
    if (links.length === 1) return applyLink(n, links[0]);
    const made = [];
    change(() => {
      n.collapsed = false;
      links.forEach(l => {
        const c = C.node(l.title || l.url);
        c.link = l.url;
        n.children.push(c);
        made.push(c);
      });
    });
    made.forEach(attachVideo);
  }

  async function addImage(n, file) {
    try {
      const bmp = await createImageBitmap(file);
      const k = Math.min(1, 640 / Math.max(bmp.width, bmp.height));
      const c = document.createElement('canvas');
      c.width = Math.max(1, Math.round(bmp.width * k));
      c.height = Math.max(1, Math.round(bmp.height * k));
      const g = c.getContext('2d');
      g.drawImage(bmp, 0, 0, c.width, c.height);
      let src = c.toDataURL('image/png');
      if (src.length > 200000) {
        // 較大的圖片改存 JPEG，透明部分補白底。
        g.globalCompositeOperation = 'destination-over';
        g.fillStyle = '#FFFFFF';
        g.fillRect(0, 0, c.width, c.height);
        src = c.toDataURL('image/jpeg', 0.85);
      }
      const show = Math.min(1, C.IMAGE_SHOW / Math.max(bmp.width, bmp.height));
      const img = C.safeImage({ src, w: bmp.width * show, h: bmp.height * show });
      if (!contains(map.root, n.id)) return;
      // 已經有圖片時加在右邊，排成一列。
      const list = C.imagesOf(n);
      if (list.length >= C.MAX_IMAGES) { status(`一個節點最多放 ${C.MAX_IMAGES} 張圖片`, true); return; }
      change(() => { C.setImages(n, list.concat(img)); if (n.text === n.link) n.text = ''; });
    } catch (err) {
      console.warn(err);
      status('無法讀取這個圖片檔', true);
    }
  }
  const imageIn = dt => [...dt.files].find(f => f.type.startsWith('image/'));

  // ---- 選取 ----
  function select(id, clicked) { if (id !== sel) { commit(); sel = id; syncBar(); } reveal(clicked); paint(); }
  function navigate(key) {
    const b = cur();
    if (key === 'ArrowUp' || key === 'ArrowDown') {
      const d = key === 'ArrowUp' ? -1 : 1;
      let best = null, score = Infinity;
      lay.boxes.forEach(o => {
        if (o === b || o.depth < 0 || (b.depth && o.depth && o.dir !== b.dir) || (b.depth && !o.depth)) return;
        const dy = ((o.y + o.h / 2) - (b.y + b.h / 2)) * d;
        if (dy <= 0.5) return;
        const s = dy + Math.abs(o.depth - b.depth) * 400;
        if (s < score) { score = s; best = o; }
      });
      if (best) select(best.node.id);
      return;
    }
    const dir = key === 'ArrowRight' ? 1 : -1;
    if (b.depth === 0) {
      const k = b.kids.find(c => box(c.id).dir === dir);
      if (k) select(k.id);
    } else if (dir === b.dir) {
      if (b.node.collapsed) toggle(b.node);
      else if (b.kids.length) select(b.kids[Math.floor((b.kids.length - 1) / 2)].id);
    } else select(b.parent.id);
  }

  // ---- 畫面位置 ----
  const toWorld = (x, y) => ({ x: (x - view.x) / view.k, y: (y - view.y) / view.k });
  function fit() {
    const b = lay.bounds, pad = 40;
    const into = (w, h) => {
      const k = Math.min(1.25, Math.max(0.1, Math.min((w - pad * 2) / (b.x1 - b.x0), (h - pad * 2) / (b.y1 - b.y0))));
      view = { k, x: w / 2 - (b.x0 + b.x1) / 2 * k, y: h / 2 - (b.y0 + b.y1) / 2 * k };
      return view;
    };
    drawNav();   // 先確定面板大小
    const w = stage.clientWidth, h = stage.clientHeight, a = navArea();
    const full = into(w, h);
    if (underNav()) {
      // 有節點被面板蓋住時，改用面板左側或上方的空間，挑能顯示得比較大的一邊。
      const left = a.l > pad * 3 ? into(a.l + pad - 10, h) : null, top = a.t > pad * 3 ? into(w, a.t + pad - 10) : null;
      view = !left && !top ? full : !top || left && left.k >= top.k ? left : top;
    }
    paint();
  }
  function reveal(clicked) {
    const b = cur(), m = 24, w = stage.clientWidth, h = stage.clientHeight;
    const l = view.x + b.x * view.k, r = l + b.w * view.k, t = view.y + b.y * view.k, u = t + b.h * view.k;
    if (r > w - m) view.x -= r - (w - m);
    if (l < m) view.x += m - l;
    if (u > h - m) view.y -= u - (h - m);
    if (t < m) view.y += m - t;
    if (clicked) return;
    // 選到的節點在右下角面板底下時，往左或往上移開，挑移動較少的方向。
    const a = navArea(), x = view.x + b.x * view.k, y = view.y + b.y * view.k, bw = b.w * view.k, bh = b.h * view.k;
    if (x + bw <= a.l || y + bh <= a.t || x >= a.r || y >= a.b) return;
    const dx = x + bw - a.l + 10, dy = y + bh - a.t + 10, canX = x - dx >= m, canY = y - dy >= m;
    if (canY && (!canX || dy <= dx)) view.y -= dy; else if (canX) view.x -= dx;
  }
  function zoom(f, x, y) {
    const k = Math.min(3, Math.max(0.1, view.k * f)), p = toWorld(x, y);
    view.k = k; view.x = x - p.x * k; view.y = y - p.y * k;
    paint();
  }
  const zoomMid = f => zoom(f, stage.clientWidth / 2, stage.clientHeight / 2);

  // ---- 滑鼠與觸控 ----
  function hit(x, y, skip) {
    const p = toWorld(x, y);
    let found = null;
    lay.boxes.forEach(b => {
      if (skip && contains(skip, b.node.id) || b.depth < 0) return;
      if (b.node.children.length && b.depth) {
        const t = C.togglePos(b);
        if (Math.hypot(p.x - t.x, p.y - t.y) <= t.r + 3) found = { b, toggle: true };
      }
      // 前端的連接圓圈：要滑鼠移上去或選取時才出現，也只有那時點得到。
      if (b.depth && (hover === b.node.id || sel === b.node.id)) {
        const t = C.handlePos(b);
        if (Math.hypot(p.x - t.x, p.y - t.y) <= t.r + 4) found = { b, handle: true };
      }
      if (b.node.link) {
        const l = C.linkPos(b);
        if (Math.hypot(p.x - l.x, p.y - l.y) <= l.r) found = { b, link: true };
      }
      if (b.noteIcon) {
        const l = C.notePos(b);
        if (Math.hypot(p.x - l.x, p.y - l.y) <= l.r) found = { b, note: true };
      }
      if (b.node.task) {
        const l = C.taskPos(b);
        if (Math.hypot(p.x - l.x, p.y - l.y) <= l.r) found = { b, task: true };
      }
      if (!found && p.x >= b.x - 3 && p.x <= b.x + b.w + 3 && p.y >= b.y - 3 && p.y <= b.y + b.h + 3) found = { b };
      // 點在圖片上：記下是哪一張，可以單獨刪除。
      if (found && found.b === b && !found.toggle && !found.handle && !found.link && !found.note && !found.task) {
        const r = C.imageRects(b).find(r => p.x >= r.x && p.x <= r.x + r.w && p.y >= r.y && p.y <= r.y + r.h);
        if (r) found.pic = r;
      }
      // 選取節點的備註下緣控制點：上下拖曳可調整備註顯示幾行。
      if (sel === b.node.id && b.noteH) {
        const g = C.noteGrip(b), pad = 4 / view.k;
        if (Math.abs(p.x - g.x) <= g.w / 2 + pad && Math.abs(p.y - g.y) <= g.h / 2 + pad) found = { b, noteGrip: true };
      }
      // 選取節點的圖片右下角控制點：拖曳可調整這張圖的顯示大小。
      if (sel === b.node.id && b.node.img) C.imageRects(b).forEach(r => {
        const q = C.imageGrip(r), reach = q.r + 4 / view.k;
        if (Math.abs(p.x - q.x) <= reach && Math.abs(p.y - q.y) <= reach) found = { b, grip: r };
      });
    });
    return found;
  }
  const at = e => { const r = cv.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };

  cv.addEventListener('pointerdown', e => {
    e.preventDefault();
    edit.focus();
    closeMenu();
    $('tagger').hidden = true;
    relSel = null;
    if (e.button === 2) { stopRel(); return; }   // 右鍵由選單處理
    const [x, y] = at(e), h = e.button === 0 ? hit(x, y) : null;
    if (relFrom) { finishRel(h && h.b.node.id); return; }
    const line = !h && e.button === 0 && hitRel(x, y);
    if (line) { commit(); selectRel(line.rel); return; }
    if (h && h.toggle) { toggle(h.b.node); return; }
    // 拖節點前端的圓圈，是把這個節點改接到另一個節點下面。
    if (h && h.handle) {
      commit();
      select(h.b.node.id, true);
      drag = { sx: x, sy: y, link: true, node: h.b.node };
      cv.setPointerCapture(e.pointerId);
      return;
    }
    if (h && h.noteGrip) {
      commit();
      drag = { sx: x, sy: y, noteRows: true, node: h.b.node, top: C.noteTop(h.b), w0: h.b.noteW, before: snapshot() };
      cv.setPointerCapture(e.pointerId);
      return;
    }
    if (h && h.grip) {
      commit();
      setPic({ id: h.b.node.id, i: h.grip.i });
      drag = { sx: x, sy: y, grip: h.grip, node: h.b.node, before: snapshot() };
      cv.setPointerCapture(e.pointerId);
      return;
    }
    barOn = !!h;
    if (h && h.task) { commit(); select(h.b.node.id); checkTask(h.b.node); return; }
    if (h && h.note) { commit(); select(h.b.node.id); openNote(h.b.node); return; }
    // 點連結圖示，或按住 Ctrl 點有連結的節點，都會開啟連結。
    if (h && (h.link || (e.ctrlKey || e.metaKey) && h.b.node.link)) { commit(); select(h.b.node.id); openLink(h.b.node); return; }
    commit();
    if (h) select(h.b.node.id, true);
    setPic(h && h.pic ? { id: h.b.node.id, i: h.pic.i } : null);
    paint();
    // 拖空白處是移動整個畫面，拖節點是移動該節點。多個中心主題時，中心主題也可以拖，
    // 位置以容器原點 (0, 0) 為準；只有一個中心主題時，拖它等於移動整個畫面。
    const movable = h && (h.b.depth > 0 || h.b.depth === 0 && map.multi);
    drag = { sx: x, sy: y, vx: view.x, vy: view.y, node: movable ? h.b.node : null };
    if (drag.node) {
      const b = h.b, p = b.depth ? box(b.parent.id) : { x: 0, y: 0, w: 0, h: 0 };
      drag.before = snapshot();
      drag.root = !b.depth;
      drag.ox = b.x + b.w / 2 - p.x - p.w / 2;
      drag.oy = b.y + b.h / 2 - p.y - p.h / 2;
    }
    cv.setPointerCapture(e.pointerId);
  });
  cv.addEventListener('pointermove', e => {
    const [x, y] = at(e);
    if (!drag) {
      const h = hit(x, y), id = h && h.b.node.id;
      cv.style.cursor = h && (h.grip || h.noteGrip) ? 'nwse-resize' : h || hitRel(x, y) ? 'pointer' : relFrom ? 'crosshair' : 'grab';
      if (relFrom) { relAt = toWorld(x, y); paint(); }
      cv.title = h && h.note ? h.b.node.note.slice(0, 600) : h && h.b.node.link ? (h.link ? '開啟連結：' : 'Ctrl+點一下開啟連結：') + h.b.node.link : '';
      if (id !== hover) { hover = id; paint(); }
      return;
    }
    if (!drag.active && Math.hypot(x - drag.sx, y - drag.sy) > (drag.grip ? 2 : 5)) drag.active = true;
    if (!drag.active) return;
    if (drag.noteRows) {
      // 左右拖改寬度、上下拖改行數；各自要移動超過一點距離才開始改，避免只想改一邊時另一邊跟著動。
      const dx = (x - drag.sx) / view.k, dy = (y - drag.sy) / view.k;
      if (Math.abs(dx) > 4) drag.wOn = true;
      if (Math.abs(dy) > 4) drag.hOn = true;
      if (drag.wOn) { drag.node.noteWidth = Math.round(Math.max(60, Math.min(640, drag.w0 + dx))); lay = C.layout(map); }
      if (drag.hOn) {
        const b = box(drag.node.id), rows = C.noteRowsAt(b, toWorld(x, y).y - drag.top);
        // 拉到全部都顯示、而且沒超過預設行數時，回到預設（不記行數）。
        if (rows >= b.noteAll.length && rows <= C.NOTE_LINES) delete drag.node.noteRows; else drag.node.noteRows = rows;
      }
      lay = C.layout(map);
      paint();
      return;
    }
    if (drag.grip) {
      // 保持長寬比，最長邊 24～400。換成新的圖片物件，復原紀錄裡的舊尺寸才不會跟著改。
      const g = drag.grip, dx = (x - drag.sx) / view.k, dy = (y - drag.sy) / view.k;
      let s = Math.max((g.w + dx) / g.w, (g.h + dy) / g.h);
      const long = Math.max(g.w, g.h);
      s = Math.min(400 / long, Math.max(24 / long, s));
      const list = C.imagesOf(drag.node).slice();
      list[g.i] = Object.assign({}, g.im, { w: Math.round(g.w * s), h: Math.round(g.h * s) });
      C.setImages(drag.node, list);
      lay = C.layout(map);
      paint();
      return;
    }
    if (drag.link) {
      drag.at = toWorld(x, y);
      const h = hit(x, y, drag.node);
      drag.target = h && h.b.node !== parentOf(drag.node.id) ? h.b.node : null;
      drag.empty = !hit(x, y);   // 放在空白處：成為獨立的中心主題
      drop = drag.target && drag.target.id;
      cv.style.cursor = drag.target ? 'copy' : drag.empty ? 'move' : 'no-drop';
      status(drag.target ? '' : drag.empty ? '放開後成為獨立的中心主題' : '');
      paint();
      return;
    }
    if (!drag.node) { view.x = drag.vx + x - drag.sx; view.y = drag.vy + y - drag.sy; }
    else {
      const n = drag.node, dx = (x - drag.sx) / view.k, dy = (y - drag.sy) / view.k;
      n.pos = { x: drag.ox + dx, y: drag.oy + dy };
      lay = C.layout(map);
      const h = drag.root ? null : hit(x, y, n);   // 中心主題只移動位置，不會被放到其他節點下面
      drag.target = h && !h.toggle && !h.handle ? h.b.node : null;
      drop = drag.target && drag.target.id;
    }
    paint();
  });
  cv.addEventListener('pointerup', () => {
    const d = drag;
    drag = null; drop = null;
    if (d && (d.grip || d.noteRows)) {
      if (d.active) { undo.push(d.before); if (undo.length > 200) undo.shift(); redo = []; refresh(); } else paint();
      return;
    }
    if (d && d.link) {
      if (!d.active) { paint(); return; }
      const t = d.target;
      if (!t && d.empty) {
        change(() => detach(d.node, d.at));
        select(d.node.id);
        status('已變成獨立的中心主題');
        return;
      }
      if (!t) { status(''); paint(); return; }
      status('');
      const tb = box(t.id);
      change(() => attach(d.node, t, d.at.x < tb.x + tb.w / 2 ? 'L' : 'R'));
      return;
    }
    if (d && d.active && d.node && d.root) {
      undo.push(d.before);
      if (undo.length > 200) undo.shift();
      redo = [];
      refresh();
      return;
    }
    if (d && d.active && d.node) {
      let c = d.target || d.node;   // 左右以所屬的中心主題為準
      while (c && !center(c) && parentOf(c.id)) c = parentOf(c.id);
      const cb = box((c || map.root).id);
      const side = box(d.node.id).x + box(d.node.id).w / 2 < cb.x + cb.w / 2 ? 'L' : 'R';
      if (d.target) attach(d.node, d.target, side);
      undo.push(d.before);
      if (undo.length > 200) undo.shift();
      redo = [];
      refresh();
      return;
    }
    paint();
  });
  cv.addEventListener('pointercancel', () => {
    const d = drag;
    drag = null; drop = null;
    if (d && d.active && (d.node || d.grip || d.noteRows)) { restore(d.before); refresh(); } else paint();
  });

  // ---- 右鍵選單 ----
  function closeMenu() { if (!$('menu').hidden) { $('menu').hidden = true; paint(); } }
  cv.addEventListener('contextmenu', e => {
    e.preventDefault();
    const [x, y] = at(e), h = hit(x, y), m = $('menu');
    if (!h) return closeMenu();
    commit();
    select(h.b.node.id);
    $('menuRemove').disabled = !removable(h.b.node);
    $('menuDup').disabled = !dupable(h.b.node);
    $('menuOpen').hidden = !h.b.node.link;
    // 在某張圖上按右鍵只移除那張；在節點其他地方按右鍵，有多張圖時移除全部。
    setPic(h.pic ? { id: h.b.node.id, i: h.pic.i } : null);
    const count = C.imagesOf(h.b.node).length;
    $('menuNoImage').hidden = !count;
    $('menuNoImage').textContent = h.pic && count > 1 ? '移除這張圖片' : count > 1 ? '移除全部圖片' : '移除圖片';
    $('menuFold').hidden = !h.b.node.children.length || !h.b.depth;
    $('menuFold').textContent = h.b.node.collapsed ? '展開分支' : '收合分支';
    m.hidden = false;
    paint();
    m.style.left = Math.max(4, Math.min(x, stage.clientWidth - m.offsetWidth - 4)) + 'px';
    m.style.top = Math.max(4, Math.min(y, stage.clientHeight - m.offsetHeight - 4)) + 'px';
  });
  window.addEventListener('blur', closeMenu);
  cv.addEventListener('dblclick', e => { const h = hit(...at(e));
    // 點兩下影片縮圖：播放影片。
    if (h && h.pic && C.youtubeId(h.b.node.link) && $('noter').hidden) { e.preventDefault(); playVideo(h.b.node); return; }
    if (h && !h.toggle && !h.handle && !h.link && !h.note && !h.task && !relSel && $('noter').hidden) {
    // 點兩下備註右下角的控制點：寬度和行數回到預設。
    if (h.noteGrip) { const n = h.b.node; change(() => { delete n.noteRows; delete n.noteWidth; }); status('備註顯示範圍已回到預設'); return; }
    // 點兩下備註文字是改備註，點兩下其他位置是改節點文字。
    const y = toWorld(...at(e)).y, top = C.noteTop(h.b);
    if (h.b.noteH && y >= top && y < top + h.b.noteH) openNote(h.b.node); else beginEdit(true);
  } });
  stage.addEventListener('wheel', e => {
    if (!$('picker').hidden || !$('linker').hidden || !$('noter').hidden) return;
    e.preventDefault();
    const [x, y] = at(e), f = Math.exp(-e.deltaY * 0.0015);
    if (e.target.closest('#nav')) zoomMid(f); else zoom(f, x, y);
  }, { passive: false });

  // ---- 鍵盤 ----
  edit.addEventListener('compositionstart', () => { if (!editing) beginEdit(false); });
  edit.addEventListener('input', () => {
    if (!editing) { beginEdit(false); return; }
    editing.node.text = edit.value;
    lay = C.layout(map);
    outlineSoon();
    reveal();
    paint();
  });
  edit.addEventListener('keydown', e => {
    if (e.isComposing || e.keyCode === 229) return;   // 輸入法選字中
    closeMenu();
    const k = e.key, ctrl = e.ctrlKey || e.metaKey;
    if (!['Control', 'Shift', 'Alt', 'Meta'].includes(k) && barOn) { barOn = false; paint(); }
    const run = fn => { e.preventDefault(); fn(); };
    if (relFrom && !['Control', 'Shift', 'Alt', 'Meta'].includes(k)) { stopRel(); if (k === 'Escape') return run(() => {}); }
    if (ctrl && k.toLowerCase() === 's') return run(save);
    if (ctrl && k === 'Enter') return run(cycleTask);
    if (ctrl && !e.shiftKey && !e.altKey && /^[1-9]$/.test(k) && C.ICONS[k - 1]) return run(() => toggleIcon(C.ICONS[k - 1].id));
    if (ctrl && k.toLowerCase() === 'm') return run(() => openNote());
    if (ctrl && k.toLowerCase() === 'k') return run(linkDialog);
    if (ctrl && k.toLowerCase() === 'f') return run(e.shiftKey ? toggleFocus : openFind);
    if (ctrl && k.toLowerCase() === 'l') return run(toggleOutline);
    if (ctrl && !e.shiftKey && k.toLowerCase() === 'd') return run(duplicateNode);
    if (ctrl && (k === '=' || k === '+')) return run(() => zoomMid(1.2));
    if (ctrl && k === '-') return run(() => zoomMid(1 / 1.2));
    if (editing) {
      if (k === 'Enter' && !e.shiftKey) return run(commit);
      if (k === 'Tab') return run(() => { commit(); addChild(); });
      if (k === 'Escape') return run(cancelEdit);
      return;
    }
    if (ctrl) {
      const key = k.toLowerCase();
      if (key === 'z') return run(() => e.shiftKey ? travel(redo, undo) : travel(undo, redo));
      if (key === 'y') return run(() => travel(redo, undo));
      if (key === '0') return run(fit);
      if (k === 'ArrowUp') return run(() => shift(-1));
      if (k === 'ArrowDown') return run(() => shift(1));
      return;
    }
    if (k === 'Tab') return run(() => addChild());
    if (k === 'Enter') return run(() => addSibling(e.shiftKey));
    if (k === 'F2') return run(() => beginEdit(true));
    if (k === 'Delete' || k === 'Backspace') return run(picked() ? removePic : removeNode);
    if (k === 'Escape' && picked()) return run(() => { setPic(null); paint(); });
    if (k.startsWith('Arrow')) return run(() => navigate(k));
  });
  edit.addEventListener('copy', e => {
    if (editing) return;
    e.preventDefault();
    e.clipboardData.setData('text/plain', C.toOutline(cur().node));
  });
  edit.addEventListener('cut', e => {
    if (editing) return;
    e.preventDefault();
    e.clipboardData.setData('text/plain', C.toOutline(cur().node));
    removeNode();
  });
  edit.addEventListener('paste', e => {
    const file = imageIn(e.clipboardData);
    // 從 Word 或 OneNote 複製的文字也會附上圖片，有文字時以文字為主。
    if (file && !e.clipboardData.getData('text/plain').trim()) {
      e.preventDefault();
      keepNode();
      addImage(cur().node, file);
      return;
    }
    const links = editing && edit.value ? [] : linksFrom(e.clipboardData);
    if (links.length) {
      e.preventDefault();
      keepNode();
      return addLinks(cur().node, links);
    }
    if (editing) return;
    e.preventDefault();
    const tops = C.parseOutline(e.clipboardData.getData('text/plain'));
    if (!tops.length) return;
    change(() => { const n = cur().node; n.collapsed = false; n.children.push(...tops); });
  });

  // ---- 從外面拖入圖片或連結 ----
  stage.addEventListener('dragover', e => {
    e.preventDefault();
    const h = hit(...at(e));
    drop = h && h.b.node.id;
    paint();
  });
  stage.addEventListener('dragleave', () => { drop = null; paint(); });
  stage.addEventListener('drop', e => {
    e.preventDefault();
    drop = null;
    commit();
    const h = hit(...at(e));
    if (h) sel = h.b.node.id;
    const n = cur().node, file = imageIn(e.dataTransfer), links = file ? [] : linksFrom(e.dataTransfer);
    if (file) addImage(n, file);
    else if (links.length) addLinks(n, links);
    paint();
  });

  // ---- 搜尋 ----
  function openFind() {
    commit();
    $('finder').hidden = false;
    $('findInput').focus();
    $('findInput').select();
    find(0);
  }
  function closeFind() {
    $('finder').hidden = true;
    matches = null;
    edit.focus();
    paint();
  }
  // step 是 0 時重新搜尋，1 是下一個，-1 是上一個。
  function find(step) {
    const q = $('findInput').value.trim().toLowerCase(), hits = [];
    if (q) C.walk(map.root, n => { if ([n.text, n.note || ''].concat(n.tags || []).some(t => t.toLowerCase().includes(q))) hits.push(n); });
    matches = new Set(hits.map(n => n.id));
    let i = hits.findIndex(n => n.id === sel);
    i = !hits.length ? -1 : i < 0 ? 0 : (i + step + hits.length) % hits.length;
    $('findCount').textContent = !q ? '' : hits.length ? `${i + 1} / ${hits.length}` : '找不到';
    if (i >= 0) {
      const n = hits[i], closed = [];
      for (let p = parentOf(n.id); p; p = parentOf(p.id)) if (p.collapsed) closed.push(p);
      // 節點藏在收合的分支裡時，先展開才看得到。
      if (closed.length) change(() => closed.forEach(p => { delete p.collapsed; }));
      select(n.id);
    }
    paint();
  }
  $('findInput').addEventListener('input', () => find(0));
  $('finder').addEventListener('keydown', e => {
    if (e.isComposing || e.keyCode === 229) return;
    if (e.key === 'Escape') { e.preventDefault(); closeFind(); }
    if (e.key === 'Enter' && e.target === $('findInput')) { e.preventDefault(); find(e.shiftKey ? -1 : 1); }
  });
  // ---- 標籤、備註與關聯線的輸入框 ----
  $('tagInput').addEventListener('change', () => { if (!$('tagger').hidden) { setTags(C.cleanTags($('tagInput').value)); fillTags(); } });
  $('tagInput').addEventListener('keydown', e => {
    if (e.isComposing || e.keyCode === 229) return;
    if (e.key === 'Escape') { e.preventDefault(); $('tagInput').value = (cur().node.tags || []).join('、'); closeTags(); }
    if (e.key === 'Enter') { e.preventDefault(); setTags(C.cleanTags($('tagInput').value)); closeTags(); }
  });
  function layoutNoteBody() { $('noteBody').classList.toggle('stack', $('noter').querySelector('.sheet').clientWidth < 720); }
  new ResizeObserver(() => { if (!$('noter').hidden) { layoutNoteBody(); queuePreview(); } }).observe($('noter').querySelector('.sheet'));
  $('noteInput').addEventListener('input', queuePreview);
  $('noteInput').addEventListener('input', () => { if (host.kind === 'desktop') host.send({ type: 'dirty', value: true }); });
  $('noter').addEventListener('keydown', e => {
    if (e.isComposing || e.keyCode === 229) return;
    if (e.key === 'Escape') { e.preventDefault(); closeNote(false); }
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); closeNote(true); }
  });
  // 點視窗外面的灰色區域，等於按「完成」。
  // 備註視窗右下角的控制點：視窗置中，所以寬高各加兩倍的移動距離，控制點才會跟著滑鼠。
  $('noteGrip').addEventListener('pointerdown', e => {
    e.preventDefault();
    const sheet = $('noter').querySelector('.sheet'), g = $('noteGrip');
    const st = { x: e.clientX, y: e.clientY, w: sheet.offsetWidth, h: sheet.offsetHeight };
    g.setPointerCapture(e.pointerId);
    const move = ev => {
      const w = Math.max(320, Math.min(innerWidth * 0.98, st.w + 2 * (ev.clientX - st.x)));
      const h = Math.max(220, Math.min(innerHeight * 0.96, st.h + 2 * (ev.clientY - st.y)));
      sheet.style.width = w + 'px'; sheet.style.height = h + 'px';
      noteSize = { w: Math.round(w), h: Math.round(h) };
    };
    const up = () => { g.removeEventListener('pointermove', move); g.removeEventListener('pointerup', up); g.removeEventListener('pointercancel', up); $('noteInput').focus(); };
    g.addEventListener('pointermove', move);
    g.addEventListener('pointerup', up);
    g.addEventListener('pointercancel', up);
  });
  $('noter').addEventListener('pointerdown', e => { if (e.target === $('noter')) { e.preventDefault(); closeNote(true); } });
  $('noteOk').onclick = () => closeNote(true);
  $('noteCancel').onclick = () => closeNote(false);
  $('noteClear').onclick = () => { $('noteInput').value = ''; closeNote(true); };
  const relText = () => { const r = relSel, t = $('relInput').value.trim().slice(0, 200); if (r && (r.text || '') !== t) change(() => { r.text = t; }); };
  $('relInput').addEventListener('change', relText);
  $('relInput').addEventListener('keydown', e => {
    if (e.isComposing || e.keyCode === 229) return;
    if (e.key === 'Escape') { e.preventDefault(); $('relInput').value = relSel ? relSel.text || '' : ''; closeRel(); }
    if (e.key === 'Enter') { e.preventDefault(); relText(); closeRel(); }
  });
  $('relRemove').onclick = () => { const r = relSel; closeRel(); change(() => { map.rels = map.rels.filter(x => x !== r); }); };

  $('findNext').onclick = () => find(1);
  $('findPrev').onclick = () => find(-1);
  $('findClose').onclick = closeFind;

  // ---- 連結視窗 ----
  // 貼上 OneNote 複製的連結時，輸入框只留桌面版連結，網頁版另外記下。
  $('linkInput').addEventListener('paste', e => {
    linkPasted = null;
    const found = linksFrom(e.clipboardData);
    if (found.length !== 1 || !found[0].web) return;
    e.preventDefault();
    linkPasted = found[0];
    $('linkInput').value = found[0].url;
    $('linkInput').dispatchEvent(new Event('input'));
  });
  $('linkInput').addEventListener('input', () => {
    $('linkError').textContent = '';
    clearTimeout(pageTimer);
    const q = $('linkInput').value.trim();
    if (!C.safeLink(q)) pageTimer = setTimeout(() => askPages(q), 250);
  });
  $('linker').addEventListener('keydown', e => {
    if (e.isComposing || e.keyCode === 229) return;
    if (e.key === 'Escape') { e.preventDefault(); closeLinker(); }
    if (e.key === 'Enter' && e.target === $('linkInput')) { e.preventDefault(); submitLink(); }
  });
  // 點視窗外面的灰色區域：沒有改網址就直接關閉，改了就等於按「使用這個網址」；網址不正確時留在視窗並顯示原因。
  $('linker').addEventListener('pointerdown', e => {
    if (e.target !== $('linker')) return;
    e.preventDefault();
    const q = $('linkInput').value.trim();
    if (q === (linkNode && linkNode.link || '')) closeLinker(); else submitLink();
  });
  $('linkOk').onclick = submitLink;
  $('linkCancel').onclick = closeLinker;
  $('linkClear').onclick = () => { const n = linkNode; closeLinker(); applyLink(n, null); };
  $('file').onchange = e => {
    const f = e.target.files[0];
    e.target.value = '';
    if (f) addImage(cur().node, f);
    edit.focus();
  };

  // ---- 工具列 ----
  // 可選的顏色跟著目前的配色走。
  function showSwatches() {
    const theme = C.themeOf(map);
    if (shown === theme) return;
    shown = theme;
    document.querySelectorAll('.swatch').forEach(b => b.remove());
    theme.colors.forEach(addSwatch);
    document.querySelectorAll('#themes button').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.id === theme.id)));
  }
  C.THEMES.forEach(t => {
    const b = document.createElement('button');
    b.dataset.id = t.id;
    [t.root].concat(t.colors.slice(0, 5)).forEach(c => {
      const dot = document.createElement('i');
      dot.style.background = c;
      b.appendChild(dot);
    });
    b.append(t.name);
    b.onclick = () => { $('themes').hidden = true; edit.focus(); change(() => C.applyTheme(map, t.id)); };
    $('themes').appendChild(b);
  });
  function addSwatch(c, i) {
    const b = document.createElement('button');
    b.className = 'swatch';
    b.dataset.c = c;
    b.style.setProperty('--c', c);
    b.setAttribute('aria-label', '分支顏色 ' + (i + 1));
    b.onclick = () => { closeMenu(); setColor(c); edit.focus(); };
    $('colors').insertBefore(b, $('custom'));
    const copy = b.cloneNode();
    copy.onclick = b.onclick;
    $('menuColors').appendChild(copy);
  }
  $('custom').onchange = e => { setColor(e.target.value); edit.focus(); };
  const bind = (id, fn) => { $(id).onclick = () => { edit.focus(); fn(); }; };
  bind('plusR', () => addChild('R'));
  bind('plusL', () => addChild('L'));
  $('outlineOpen').onclick = toggleOutline;
  $('outClose').onclick = toggleOutline;
  bind('focus', toggleFocus);
  bind('notes', () => change(() => { if (map.hideNotes) delete map.hideNotes; else map.hideNotes = true; }));
  bind('theme', () => { $('themes').hidden = !$('themes').hidden; });
  window.addEventListener('pointerdown', e => { if (!e.target.closest('#themes, #theme')) $('themes').hidden = true; }, true);
  bind('task', toggleTask);
  bind('tag', () => { $('tagger').hidden ? openTags() : closeTags(); });
  bind('note', () => openNote());
  bind('rel', startRel);
  bind('menuTask', () => { closeMenu(); toggleTask(); });
  bind('menuTag', () => { closeMenu(); openTags(); });
  bind('menuNote', () => { closeMenu(); openNote(); });
  bind('menuRel', () => { closeMenu(); startRel(); });
  bind('openLink', () => openLink(cur().node));
  $('findOpen').onclick = openFind;
  bind('remove', () => { commit(); if (picked()) removePic(); else removeNode(); });
  bind('dup', duplicateNode);
  bind('undo', () => travel(undo, redo));
  bind('redo', () => travel(redo, undo));
  bind('fit', fit);
  bind('zoomIn', () => zoomMid(1.2));
  bind('zoomOut', () => zoomMid(1 / 1.2));
  bind('zoomText', () => zoomMid(1 / view.k));
  bind('miniToggle', () => {
    miniOn = !miniOn;
    try { localStorage.setItem('mindmap-mini', miniOn ? 'on' : 'off'); } catch { /* 無法記住設定時，只影響這一次 */ }
    paint();
  });
  $('outCopy').onclick = async () => {
    commit();
    const text = C.outlineOf(map);
    try { await navigator.clipboard.writeText(text); } catch {
      // 內嵌視窗不允許直接寫入剪貼簿時，改用選取後複製。
      const t = document.createElement('textarea');
      t.value = text;
      document.body.appendChild(t);
      t.select();
      const ok = document.execCommand('copy');
      t.remove();
      if (!ok) return status('無法複製，請選取中心主題後按 Ctrl+C', true);
    }
    status('已複製大綱文字');
    edit.focus();
  };
  bind('tidy', tidy);
  bind('spread', () => change(spreadOut));
  bind('sortY', () => {
    let moved = false;
    change(() => { moved = sortByY(); });
    status(moved ? '已依上下位置重排大綱' : '大綱順序已經和上下位置一致');
  });
  bind('menuEdit', () => { closeMenu(); beginEdit(true); });
  bind('menuAdd', () => { closeMenu(); addChild(); });
  bind('menuFold', () => { closeMenu(); toggle(cur().node); });
  const pickImage = () => { closeMenu(); keepNode(); $('file').click(); };
  bind('link', linkDialog);
  bind('image', pickImage);
  bind('menuLink', () => { closeMenu(); linkDialog(); });
  bind('menuImage', pickImage);
  bind('menuOpen', () => { closeMenu(); openLink(cur().node); });
  bind('menuNoImage', () => { closeMenu(); if (picked()) removePic(); else change(() => { C.setImages(cur().node, []); }); });
  bind('menuRemove', () => { closeMenu(); removeNode(); });
  bind('menuDup', () => { closeMenu(); duplicateNode(); });
  bind('layout', () => {
    change(() => {
      map.layout = map.layout === 'both' ? 'right' : 'both';
      C.walk(map.root, n => { delete n.pos; });
    });
    fit();
  });
  bind('save', save);

  async function save() {
    if (saving || !opened) return;
    commit();
    saving = true;
    $('save').disabled = true;
    status(host.kind === 'browser' ? '正在產生圖片' : '正在寫入 OneNote');
    try {
      if (host.kind === 'office') {
        host.send({ type: 'save', id: targetId, map: C.serialize(map) });
        return;
      }
      const img = await C.exportImage(map);
      if (host.kind === 'desktop') { host.send(Object.assign({ type: 'save', id: targetId }, img)); return; }
      const a = document.createElement('a');
      a.href = 'data:image/png;base64,' + img.png;
      a.download = '心智圖.png';
      a.click();
      done();
      status('已下載');
    } catch (err) { failed(err.message); }
  }
  function done() {
    saving = false;
    $('save').disabled = false;
    saved = C.signature(map);
    syncBar();
  }
  function failed(message) {
    saving = false;
    $('save').disabled = false;
    status(message, true);
  }

  // ---- 啟動 ----
  // 從 OneNote 點兩下開啟時，用圖片在頁面上的大小算出縮放比例（OneNote 100% 時，頁面上 0.75 點等於心智圖的 1 單位），
  // 並把點擊處放在滑鼠所在的位置；滑鼠不在畫布上時改放中央。點擊處不明時，以整張圖的中心為準。
  function startView(v) {
    const b = lay.bounds, pad = 20, w = b.x1 - b.x0 + pad * 2, h = b.y1 - b.y0 + pad * 2;
    const k = Math.min(4, Math.max(0.1, v.width / 0.75 / w));
    const known = Number.isFinite(v.fx) && Number.isFinite(v.fy);
    const px = known ? b.x0 - pad + v.fx * w : (b.x0 + b.x1) / 2, py = known ? b.y0 - pad + v.fy * h : (b.y0 + b.y1) / 2;
    const r = cv.getBoundingClientRect(), sw = stage.clientWidth, sh = stage.clientHeight;
    let lx = v.cx - r.left, ly = v.cy - r.top;
    if (!known || !(lx >= 40 && lx <= sw - 40 && ly >= 40 && ly <= sh - 40)) { lx = sw / 2; ly = sh / 2; }
    view = { k, x: lx - px * k, y: ly - py * k };
    drawNav();
    paint();
  }
  function open(m, id, isNew, start) {
    map = m;
    C.forgetPictures(map);
    targetId = id;
    // 告訴電腦版正在編輯哪一張圖，同一張圖已在別的視窗開著時，由它把那個視窗叫到前面。
    if (id && host.kind === 'desktop') host.send({ type: 'opened', id });
    opened = true;
    barOn = true;
    $('save').disabled = false;
    sel = home();
    relFrom = relSel = outEdit = null;
    undo = []; redo = [];
    $('picker').hidden = true;
    // 空白心智圖不算修改，由條列轉來的內容則提醒存檔。
    saved = isNew ? null : C.signature(map);
    refresh();
    if (!isNew) saved = C.signature(map);
    syncBar();
    if (start && Number(start.width) > 0) startView(start); else fit();
    edit.focus();
  }
  function receive(m) {
    if (m.type === 'saved') { done(); status('已寫入頁面'); return; }
    if (m.type === 'error') { failed(m.message); return; }
    if (m.type === 'pages') { showPages(m); return; }
    if (m.type === 'link') { choosePage(m); return; }
    if (m.type !== 'init') return;
    status(m.note || '');
    if (m.mode === 'outline' && m.outline) {
      const tops = C.parseOutline(m.outline);
      if (tops.length) return open(C.mapFromTops(tops, m.title), null, true);
    }
    if (m.mode === 'edit') {
      const maps = (m.images || []).map(i => ({ id: i.id, selected: i.selected, map: i.map ? C.normalize(JSON.parse(i.map)) : C.readImage(i.png, i.alt) }))
        .filter(i => i.map);
      const chosen = maps.filter(i => i.selected);
      if (chosen.length === 1) return open(chosen[0].map, chosen[0].id, false, m.view);
      if (maps.length === 1) return open(maps[0].map, maps[0].id, false, m.view);
      if (maps.length > 1) return pick(maps);
      open(C.newMap(m.title), null);
      status('這一頁沒有可編輯的心智圖，已開啟新的心智圖');
      return;
    }
    open(C.newMap(m.title), null);
  }
  function pick(maps) {
    const ul = $('list');
    ul.textContent = '';
    maps.forEach(i => {
      let count = 0;
      C.walk(i.map.root, () => count++);
      const li = document.createElement('li'), b = document.createElement('button');
      if (i.map.multi) count--;
      b.textContent = `${C.centers(i.map).map(c => c.text.split('\n')[0]).join('／')}（${count} 個節點）`;
      b.onclick = () => open(i.map, i.id);
      li.appendChild(b);
      ul.appendChild(li);
    });
    $('pickNew').onclick = () => open(C.newMap(), null);
    $('picker').hidden = false;
    ul.querySelector('button').focus();
  }

  C.onPicture = paint;
  new ResizeObserver(paint).observe(stage);
  window.MindEditor = { get map() { return map; }, get sel() { return sel; }, receive, box, get view() { return view; }, get lay() { return lay; } };
  $('save').disabled = true;
  refresh();
  fit();
  host.start(receive);
})();
