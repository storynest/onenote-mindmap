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
  let editing = null;        // 編輯中的節點與原文字
  let undo = [], redo = [];
  let savedText = null;      // 上次存檔的內容，用來判斷有沒有修改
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
  const cur = () => box(sel) || box(map.root.id);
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
    C.draw(ctx, lay, { selected: sel, hover, drop, matches, rel: relSel, focus: focusing ? focusSet() : null, editing: editing && editing.node.id });
    if (relFrom && relAt) drawPending();
    placeEdit();
    placeBar();
    placeRel();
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
    if (!show) { $('colors').hidden = $('tagger').hidden = true; return; }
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
      return c;
    };
    const up = me.t - bh - 10, down = me.b + 10;
    bar.style.left = x + 'px';
    bar.style.top = Math.max(4, Math.min(cost(up) <= cost(down) ? up : down, h - bh - 4)) + 'px';
  }

  function refresh() {
    lay = C.layout(map);
    if (!box(sel)) sel = map.root.id;
    if (relSel && !lay.rels.some(r => r.rel === relSel)) relSel = null;
    syncBar();
    paint();
  }

  function syncBar() {
    const isRoot = sel === map.root.id;
    $('remove').hidden = isRoot;
    $('openLink').hidden = !cur().node.link;
    $('task').textContent = $('menuTask').textContent = cur().node.task ? '移除待辦' : '待辦';
    $('undo').disabled = !undo.length && !outEdit;
    $('redo').disabled = !redo.length;
    $('layout').textContent = map.layout === 'both' ? '改為只向右展開' : '改為左右展開';
    $('save').textContent = host.kind === 'browser' ? '下載圖片' : targetId ? '更新頁面' : '放進頁面';
    const color = cur().color.toUpperCase();
    $('custom').value = color.toLowerCase();
    $('color').style.setProperty('--c', color);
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
    if (host.kind === 'desktop') host.send({ type: 'dirty', value: C.serialize(map) !== savedText });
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
    const before = snapshot(), text = C.serialize(map);
    fn();
    if (C.serialize(map) !== text) {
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
      if (!n.text && n === map.root && !n.img) n.text = o.old;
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
    if (!e.node.text && e.node !== map.root && !e.node.children.length && e.fresh && !['img', 'link', 'note', 'task', 'tags'].some(k => e.node[k])) {
      const p = parentOf(e.node.id);
      p.children.splice(p.children.indexOf(e.node), 1);
      sel = p.id;
    }
    if (!e.node.text && e.node === map.root && !e.node.img) e.node.text = e.old;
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
      if (side && p === map.root && map.layout === 'both') n.side = side;
      p.collapsed = false;
      p.children.push(n);
      sel = n.id;
    });
    beginEdit(true);
    editing.fresh = true;
  }
  function addSibling(before) {
    commit();
    if (sel === map.root.id) return addChild();
    change(() => {
      const me = cur().node, p = parentOf(me.id), n = C.node('');
      if (me.side) n.side = me.side;
      p.children.splice(p.children.indexOf(me) + (before ? 0 : 1), 0, n);
      sel = n.id;
    });
    beginEdit(true);
    editing.fresh = true;
  }
  function removeNode() {
    if (sel === map.root.id) return;
    change(() => {
      const me = cur().node, p = parentOf(me.id), i = p.children.indexOf(me);
      p.children.splice(i, 1);
      sel = (p.children[i] || p.children[i - 1] || p).id;
    });
  }
  function toggle(n) {
    if (!n.children.length || n === map.root) return;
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
    if (target === map.root && map.layout === 'both') n.side = side;
    if (p !== target) {
      if (p === map.root) delete n.color;   // 離開中心主題後，改用新分支的顏色
      p.children.splice(p.children.indexOf(n), 1);
      target.children.push(n);
    }
    target.collapsed = false;
  }
  function tidy() {
    change(() => C.walk(map.root, n => { delete n.pos; }));
    fit();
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
      if (me !== map.root) C.walk(me, n => { delete n.color; });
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
  let outQueued = false, outSel = null;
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
    li.append(mark, check, ta);
    Object.assign(li, { node: n, mark, check, ta });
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
      const open = !n.collapsed, kids = n.children.length > 0 && depth > 0;
      const state = [depth, color, kids, open, n.task, !!n.img, n.id === sel].join();
      if (li.state !== state) {
        li.state = state;
        li.style.setProperty('--d', Math.min(depth, 12));
        li.style.setProperty('--c', color);
        li.classList.toggle('sel', n.id === sel);
        li.mark.textContent = kids ? (open ? '▾' : '▸') : '•';
        li.mark.disabled = !kids;
        li.mark.setAttribute('aria-label', !kids ? '節點' : open ? '收合' : '展開');
        li.check.hidden = !n.task;
        li.check.checked = n.task === 'done';
        li.ta.placeholder = n.img ? '[圖片]' : '空白節點';
        li.ta.setAttribute('aria-label', `第 ${depth + 1} 層節點`);
      }
      if (li.ta.value !== n.text && !(outEdit && outEdit.node === n)) li.ta.value = n.text;
      const lines = n.text.split('\n').length;
      if (li.ta.rows !== lines) li.ta.rows = lines;
      if (open) n.children.forEach(c => visit(c, depth + 1, c.color || color));
    };
    visit(map.root, 0, map.root.color || '#27364B');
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
    // 畫布變寬或變窄時，讓心智圖留在中央。
    view.x += (stage.clientWidth - before) / 2;
    outSel = null;
    if (p.hidden) edit.focus(); else syncOutline(true);
    reveal();
    paint();
  }
  function outAdd() {
    const first = sel === map.root.id;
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
    const me = cur().node, p = parentOf(me.id), g = p && parentOf(p.id);
    if (!g) return;
    change(() => {
      delete me.pos;
      p.children.splice(p.children.indexOf(me), 1);
      g.children.splice(g.children.indexOf(p) + 1, 0, me);
      if (g === map.root && p.side) me.side = p.side;
    });
  }
  function outRemove() {
    const ids = [...$('outList').children].map(li => li.node.id), at = ids.indexOf(sel);
    removeNode();
    if (box(ids[at - 1])) select(ids[at - 1]);
  }
  const rowOf = e => e.target.closest('li');
  $('outList').addEventListener('pointerdown', () => { barOn = true; });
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
    if (e.target === li.mark) { commit(); toggle(li.node); }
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
    if (k === 'Backspace' && !ta.value && !li.node.children.length && li.node !== map.root) return run(outRemove, true);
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

  function setTags(tags) {
    change(() => { const n = cur().node; if (tags.length) n.tags = tags; else delete n.tags; });
  }
  function openTags() {
    keepNode();
    barOn = true;
    $('colors').hidden = true;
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

  let noteNode = null;
  function openNote(n) {
    keepNode();
    noteNode = n || cur().node;
    $('noteInput').value = noteNode.note || '';
    $('noteClear').hidden = !noteNode.note;
    $('noter').hidden = false;
    $('noteInput').focus();
    paint();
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
  let pageSeq = 0, pageTimer = 0, linkNode = null;

  function openLink(n) {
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
  }
  function linkDialog() {
    keepNode();
    linkNode = cur().node;
    $('linkInput').value = linkNode.link || '';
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
    const url = C.safeLink($('linkInput').value);
    if (!url) { $('linkError').textContent = '請貼上 https、mailto 或 onenote 開頭的連結，或從清單選擇頁面'; return; }
    const n = linkNode;
    closeLinker();
    applyLink(n, { url });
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
    change(() => {
      n.collapsed = false;
      links.forEach(l => {
        const c = C.node(l.title || l.url);
        c.link = l.url;
        n.children.push(c);
      });
    });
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
      const show = Math.min(1, 220 / Math.max(bmp.width, bmp.height));
      const img = C.safeImage({ src, w: bmp.width * show, h: bmp.height * show });
      if (!contains(map.root, n.id)) return;
      change(() => { n.img = img; if (n.text === n.link) n.text = ''; });
    } catch (err) {
      console.warn(err);
      status('無法讀取這個圖片檔', true);
    }
  }
  const imageIn = dt => [...dt.files].find(f => f.type.startsWith('image/'));

  // ---- 選取 ----
  function select(id) { if (id !== sel) { commit(); sel = id; syncBar(); } reveal(); paint(); }
  function navigate(key) {
    const b = cur();
    if (key === 'ArrowUp' || key === 'ArrowDown') {
      const d = key === 'ArrowUp' ? -1 : 1;
      let best = null, score = Infinity;
      lay.boxes.forEach(o => {
        if (o === b || (b.depth && o.depth && o.dir !== b.dir) || (b.depth && !o.depth)) return;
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
    const w = stage.clientWidth, h = stage.clientHeight, b = lay.bounds, pad = 40;
    view.k = Math.min(1.25, Math.max(0.1, Math.min((w - pad * 2) / (b.x1 - b.x0), (h - pad * 2) / (b.y1 - b.y0))));
    view.x = w / 2 - (b.x0 + b.x1) / 2 * view.k;
    view.y = h / 2 - (b.y0 + b.y1) / 2 * view.k;
    paint();
  }
  function reveal() {
    const b = cur(), m = 24, w = stage.clientWidth, h = stage.clientHeight;
    const l = view.x + b.x * view.k, r = l + b.w * view.k, t = view.y + b.y * view.k, u = t + b.h * view.k;
    if (r > w - m) view.x -= r - (w - m);
    if (l < m) view.x += m - l;
    if (u > h - m) view.y -= u - (h - m);
    if (t < m) view.y += m - t;
  }
  function zoom(f, x, y) {
    const k = Math.min(3, Math.max(0.1, view.k * f)), p = toWorld(x, y);
    view.k = k; view.x = x - p.x * k; view.y = y - p.y * k;
    paint();
  }

  // ---- 滑鼠與觸控 ----
  function hit(x, y, skip) {
    const p = toWorld(x, y);
    let found = null;
    lay.boxes.forEach(b => {
      if (skip && contains(skip, b.node.id)) return;
      if (b.node.children.length && b.depth) {
        const t = C.togglePos(b);
        if (Math.hypot(p.x - t.x, p.y - t.y) <= t.r + 3) found = { b, toggle: true };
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
    });
    return found;
  }
  const at = e => { const r = cv.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };

  cv.addEventListener('pointerdown', e => {
    e.preventDefault();
    edit.focus();
    closeMenu();
    $('colors').hidden = $('tagger').hidden = true;
    relSel = null;
    if (e.button === 2) { stopRel(); return; }   // 右鍵由選單處理
    const [x, y] = at(e), h = e.button === 0 ? hit(x, y) : null;
    if (relFrom) { finishRel(h && h.b.node.id); return; }
    const line = !h && e.button === 0 && hitRel(x, y);
    if (line) { commit(); selectRel(line.rel); return; }
    if (h && h.toggle) { toggle(h.b.node); return; }
    barOn = !!h;
    if (h && h.task) { commit(); select(h.b.node.id); checkTask(h.b.node); return; }
    if (h && h.note) { commit(); select(h.b.node.id); openNote(h.b.node); return; }
    // 點連結圖示，或按住 Ctrl 點有連結的節點，都會開啟連結。
    if (h && (h.link || (e.ctrlKey || e.metaKey) && h.b.node.link)) { commit(); select(h.b.node.id); openLink(h.b.node); return; }
    commit();
    if (h) select(h.b.node.id);
    // 拖中心主題或空白處是移動整個畫面，拖其他節點是移動該節點。
    drag = { sx: x, sy: y, vx: view.x, vy: view.y, node: h && h.b.depth ? h.b.node : null };
    if (drag.node) {
      const b = h.b, p = box(b.parent.id);
      drag.before = snapshot();
      drag.ox = b.x + b.w / 2 - p.x - p.w / 2;
      drag.oy = b.y + b.h / 2 - p.y - p.h / 2;
    }
    cv.setPointerCapture(e.pointerId);
  });
  cv.addEventListener('pointermove', e => {
    const [x, y] = at(e);
    if (!drag) {
      const h = hit(x, y), id = h && h.b.node.id;
      cv.style.cursor = h || hitRel(x, y) ? 'pointer' : relFrom ? 'crosshair' : 'grab';
      if (relFrom) { relAt = toWorld(x, y); paint(); }
      cv.title = h && h.note ? h.b.node.note.slice(0, 600) : h && h.b.node.link ? (h.link ? '開啟連結：' : 'Ctrl+點一下開啟連結：') + h.b.node.link : '';
      if (id !== hover) { hover = id; paint(); }
      return;
    }
    if (!drag.active && Math.hypot(x - drag.sx, y - drag.sy) > 5) drag.active = true;
    if (!drag.active) return;
    if (!drag.node) { view.x = drag.vx + x - drag.sx; view.y = drag.vy + y - drag.sy; }
    else {
      const n = drag.node, dx = (x - drag.sx) / view.k, dy = (y - drag.sy) / view.k;
      n.pos = { x: drag.ox + dx, y: drag.oy + dy };
      lay = C.layout(map);
      const h = hit(x, y, n);
      drag.target = h && !h.toggle ? h.b.node : null;
      drop = drag.target && drag.target.id;
    }
    paint();
  });
  cv.addEventListener('pointerup', () => {
    const d = drag;
    drag = null; drop = null;
    if (d && d.active && d.node) {
      const side = box(d.node.id).x + box(d.node.id).w / 2 < box(map.root.id).x + box(map.root.id).w / 2 ? 'L' : 'R';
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
    if (d && d.active && d.node) { restore(d.before); refresh(); } else paint();
  });

  // ---- 右鍵選單 ----
  function closeMenu() { if (!$('menu').hidden) { $('menu').hidden = true; paint(); } }
  cv.addEventListener('contextmenu', e => {
    e.preventDefault();
    const [x, y] = at(e), h = hit(x, y), m = $('menu');
    if (!h) return closeMenu();
    commit();
    select(h.b.node.id);
    $('menuRemove').disabled = h.b.depth === 0;
    $('menuOpen').hidden = !h.b.node.link;
    $('menuNoImage').hidden = !h.b.node.img;
    m.hidden = false;
    paint();
    m.style.left = Math.max(4, Math.min(x, stage.clientWidth - m.offsetWidth - 4)) + 'px';
    m.style.top = Math.max(4, Math.min(y, stage.clientHeight - m.offsetHeight - 4)) + 'px';
  });
  window.addEventListener('blur', closeMenu);
  cv.addEventListener('dblclick', e => { const h = hit(...at(e)); if (h && !h.toggle && !h.link && !h.note && !h.task && !relSel && $('noter').hidden) {
    // 點兩下備註文字是改備註，點兩下其他位置是改節點文字。
    const y = toWorld(...at(e)).y, top = C.noteTop(h.b);
    if (h.b.noteH && y >= top && y < top + h.b.noteH) openNote(h.b.node); else beginEdit(true);
  } });
  stage.addEventListener('wheel', e => {
    if (!$('picker').hidden || !$('linker').hidden || !$('noter').hidden) return;
    e.preventDefault();
    const [x, y] = at(e);
    zoom(Math.exp(-e.deltaY * 0.0015), x, y);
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
    if (ctrl && k.toLowerCase() === 'm') return run(() => openNote());
    if (ctrl && k.toLowerCase() === 'k') return run(linkDialog);
    if (ctrl && k.toLowerCase() === 'f') return run(e.shiftKey ? toggleFocus : openFind);
    if (ctrl && k.toLowerCase() === 'l') return run(toggleOutline);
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
    if (k === 'Delete' || k === 'Backspace') return run(removeNode);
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
  $('noteInput').addEventListener('input', () => { if (host.kind === 'desktop') host.send({ type: 'dirty', value: true }); });
  $('noter').addEventListener('keydown', e => {
    if (e.isComposing || e.keyCode === 229) return;
    if (e.key === 'Escape') { e.preventDefault(); closeNote(false); }
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); closeNote(true); }
  });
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
    b.onclick = () => { closeMenu(); $('colors').hidden = true; setColor(c); edit.focus(); };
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
  bind('tag', () => $('tagger').hidden ? openTags() : closeTags());
  bind('note', () => openNote());
  bind('rel', startRel);
  bind('menuTask', () => { closeMenu(); toggleTask(); });
  bind('menuTag', () => { closeMenu(); openTags(); });
  bind('menuNote', () => { closeMenu(); openNote(); });
  bind('menuRel', () => { closeMenu(); startRel(); });
  bind('color', () => { $('tagger').hidden = true; $('colors').hidden = !$('colors').hidden; paint(); });
  bind('openLink', () => openLink(cur().node));
  $('findOpen').onclick = openFind;
  bind('remove', () => { commit(); removeNode(); });
  bind('undo', () => travel(undo, redo));
  bind('redo', () => travel(redo, undo));
  bind('fit', fit);
  bind('tidy', tidy);
  bind('menuEdit', () => { closeMenu(); beginEdit(true); });
  bind('menuAdd', () => { closeMenu(); addChild(); });
  const pickImage = () => { closeMenu(); keepNode(); $('file').click(); };
  bind('link', linkDialog);
  bind('image', pickImage);
  bind('menuLink', () => { closeMenu(); linkDialog(); });
  bind('menuImage', pickImage);
  bind('menuOpen', () => { closeMenu(); openLink(cur().node); });
  bind('menuNoImage', () => { closeMenu(); change(() => { delete cur().node.img; }); });
  bind('menuRemove', () => { closeMenu(); removeNode(); });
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
    savedText = C.serialize(map);
    syncBar();
  }
  function failed(message) {
    saving = false;
    $('save').disabled = false;
    status(message, true);
  }

  // ---- 啟動 ----
  function open(m, id, isNew) {
    map = m;
    targetId = id;
    opened = true;
    barOn = true;
    $('save').disabled = false;
    sel = map.root.id;
    relFrom = relSel = outEdit = null;
    undo = []; redo = [];
    $('picker').hidden = true;
    // 空白心智圖不算修改，由條列轉來的內容則提醒存檔。
    savedText = isNew ? null : C.serialize(map);
    refresh();
    if (!isNew) savedText = C.serialize(map);
    syncBar();
    fit();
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
      if (chosen.length === 1) return open(chosen[0].map, chosen[0].id);
      if (maps.length === 1) return open(maps[0].map, maps[0].id);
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
      b.textContent = `${i.map.root.text}（${count} 個節點）`;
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
  window.MindEditor = { get map() { return map; }, get sel() { return sel; }, receive, box, get view() { return view; } };
  $('save').disabled = true;
  refresh();
  fit();
  host.start(receive);
})();
