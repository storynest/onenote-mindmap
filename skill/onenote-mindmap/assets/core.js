// 心智圖核心：資料模型、排版、繪圖，以及把資料存進 PNG。
// 電腦版與網頁版共用，不依賴任何一邊的 OneNote 介面。
(function (global) {
  'use strict';

  const KEYWORD = 'onenote-mindmap';
  const LINKS = 'onenote-mindmap-links';   // 連結節點在圖片上的位置，讓 OneNote 頁面上也能點節點開連結
  const ALT_PREFIX = '心智圖：';
  const NOTE_MARK = '※備註：';
  const REL_MARK = '〔關聯〕';
  const FONT = '"Microsoft JhengHei UI","Microsoft JhengHei","Segoe UI",sans-serif';
  const COLORS = ['#2F6FDE', '#D9542B', '#2E8B57', '#8A4FC9', '#B7791F', '#0F8B9D', '#C2376F', '#5B6B7F'];
  // 現成配色。第一組是預設值，不寫進存檔。
  const THEMES = [
    { id: '', name: '標準', root: '#27364B', colors: COLORS },
    { id: 'calm', name: '沉穩', root: '#1F2937', colors: ['#34558B', '#8C4A3C', '#3F6B52', '#6A4C7D', '#86672B', '#2F6C74', '#8A3F5C', '#566270'] },
    { id: 'soft', name: '柔和', root: '#3B4A5F', colors: ['#7FB2E8', '#F0987A', '#8CC79A', '#BB98DE', '#E3B754', '#74C2C8', '#E892B4', '#A3B0BF'] },
    { id: 'earth', name: '大地', root: '#3B2A20', colors: ['#8B4A2B', '#4F6B3C', '#A3632A', '#3F6660', '#7A3B3B', '#6B6B2E', '#8A6A3F', '#5B5348'] },
    { id: 'blue', name: '藍色', root: '#10263F', colors: ['#2A5C9E', '#1F6F8B', '#1B3F73', '#3D78BF', '#24527A', '#3A6EA5', '#34495E', '#4A6FA5'] },
    { id: 'mono', name: '灰階', root: '#111111', colors: ['#374151', '#6B7280', '#1F2937', '#4B5563', '#5F6774', '#2B3442', '#737B87', '#414B59'] }
  ];
  const themeOf = map => THEMES.find(t => t.id === (map.theme || '')) || THEMES[0];
  const MAX_TEXT_WIDTH = 260;
  const TAG_FONT = `400 12px ${FONT}`;
  const NOTE_LINES = 12;   // 節點上最多直接顯示的備註行數
  const NOTE_FONT = `400 12px ${FONT}`;
  const REL_FONT = `400 12px ${FONT}`;
  const REL_COLOR = '#55606E';
  const GAP_X = 46;
  const GAP_Y = 12;

  let seq = 0;
  const newId = () => 'n' + Date.now().toString(36) + (seq++).toString(36);

  function node(text, children) {
    return { id: newId(), text: text || '', children: children || [] };
  }

  function newMap(title) {
    return { v: 1, layout: 'both', root: node(title || '中心主題'), rels: [] };
  }

  // 只接受網頁、郵件與 OneNote 連結，避免別人給的心智圖夾帶會執行程式的連結。
  function safeLink(url) {
    let u = String(url || '').trim();
    if (/^www\./i.test(u)) u = 'https://' + u;
    if (u.length > 4000 || !/^(https?:\/\/|mailto:|onenote:)/i.test(u)) return null;
    return u.replace(/\s/g, '%20').replace(/</g, '%3C').replace(/>/g, '%3E');
  }

  function safeImage(img) {
    if (!img || typeof img.src !== 'string' || !/^data:image\/(png|jpeg|gif|webp);base64,[A-Za-z0-9+/=]+$/.test(img.src)) return null;
    const w = Number(img.w), h = Number(img.h);
    if (!(w > 0 && h > 0)) return null;
    const k = Math.min(1, 400 / Math.max(w, h));
    return { src: img.src, w: Math.max(8, Math.round(w * k)), h: Math.max(8, Math.round(h * k)) };
  }

  // 標籤以頓號或逗號分開，重複的只留一個。
  function cleanTags(list) {
    const out = [];
    (Array.isArray(list) ? list : String(list || '').split(/[、,，;；\n]/)).forEach(t => {
      const tag = String(t).replace(/[、,，;；〔〕\s]+/g, ' ').trim().slice(0, 30);
      if (tag && !out.includes(tag) && out.length < 20) out.push(tag);
    });
    return out;
  }

  // 載入外部資料時只取認得的欄位，避免壞資料讓編輯器中斷。
  function normalize(raw) {
    if (!raw || typeof raw !== 'object' || !raw.root) return null;
    const limit = v => Math.max(-20000, Math.min(20000, Math.round(v)));
    const order = [];   // 關聯線以節點的先後順序記錄兩端
    const clean = (n, depth) => {
      const out = node(String(n.text == null ? '' : n.text));
      order.push(out.id);
      if (typeof n.note === 'string' && n.note.trim()) out.note = n.note.slice(0, 20000);
      if (n.task === 'todo' || n.task === 'done') out.task = n.task;
      const tags = Array.isArray(n.tags) ? cleanTags(n.tags) : [];
      if (tags.length) out.tags = tags;
      if (/^#[0-9a-f]{6}$/i.test(n.color || '')) out.color = n.color;
      const link = safeLink(n.link), web = safeLink(n.web), img = safeImage(n.img);
      if (link) out.link = link;
      if (link && web) out.web = web;
      if (img) out.img = img;
      if (n.collapsed) out.collapsed = true;
      if (n.side === 'L' || n.side === 'R') out.side = n.side;
      if (n.pos && Number.isFinite(n.pos.x) && Number.isFinite(n.pos.y)) out.pos = { x: limit(n.pos.x), y: limit(n.pos.y) };
      if (Array.isArray(n.children) && depth < 200) out.children = n.children.map(c => clean(c, depth + 1));
      return out;
    };
    const map = { v: 1, layout: raw.layout === 'right' ? 'right' : 'both', root: clean(raw.root, 0), rels: [] };
    if (raw.hideNotes === true) map.hideNotes = true;
    if (raw.theme && THEMES.some(t => t.id === raw.theme)) map.theme = raw.theme;
    (Array.isArray(raw.rels) ? raw.rels : []).forEach(r => {
      if (!r || !order[r.from] || !order[r.to] || r.from === r.to) return;
      map.rels.push({ from: order[r.from], to: order[r.to], text: String(r.text || '').slice(0, 200) });
    });
    return map;
  }

  // 存檔時去掉執行期間才用的欄位。
  function serialize(map) {
    const strip = n => {
      const out = { text: n.text };
      if (n.color) out.color = n.color;
      if (n.link) out.link = n.link;
      if (n.web) out.web = n.web;
      if (n.img) out.img = n.img;
      if (n.note) out.note = n.note;
      if (n.task) out.task = n.task;
      if (n.tags && n.tags.length) out.tags = n.tags;
      if (n.collapsed && n.children.length) out.collapsed = true;
      if (n.side) out.side = n.side;
      if (n.pos) out.pos = { x: Math.round(n.pos.x), y: Math.round(n.pos.y) };
      if (n.children.length) out.children = n.children.map(strip);
      return out;
    };
    const out = { v: 1, layout: map.layout, root: strip(map.root) };
    if (map.theme) out.theme = map.theme;
    if (map.hideNotes) out.hideNotes = true;
    const order = new Map();
    walk(map.root, n => order.set(n.id, order.size));
    const rels = liveRels(map).map(r => Object.assign({ from: order.get(r.from), to: order.get(r.to) }, r.text ? { text: r.text } : {}));
    if (rels.length) out.rels = rels;
    return JSON.stringify(out);
  }

  // 復原紀錄用的副本。圖片內容共用同一份字串，不會重複占用記憶體。
  function clone(map) {
    const ids = new Map();
    const copy = n => {
      const id = newId();
      ids.set(n.id, id);
      return Object.assign({}, n, { id, children: n.children.map(copy) }, n.pos ? { pos: Object.assign({}, n.pos) } : {});
    };
    const root = copy(map.root);
    return { v: 1, layout: map.layout, theme: map.theme, hideNotes: map.hideNotes, root, rels: liveRels(map).map(r => ({ from: ids.get(r.from), to: ids.get(r.to), text: r.text })) };
  }

  // 兩端節點都還在的關聯線。節點刪除後，相連的線也一起消失。
  function liveRels(map) {
    if (!map.rels || !map.rels.length) return [];
    const ids = new Set();
    walk(map.root, n => ids.add(n.id));
    return map.rels.filter(r => ids.has(r.from) && ids.has(r.to));
  }

  function walk(n, fn, parent) {
    fn(n, parent || null);
    n.children.forEach(c => walk(c, fn, n));
  }

  // ---- 縮排文字與樹狀資料互轉 ----

  function parseOutline(text) {
    const tops = [];
    const stack = [];
    String(text).replace(/\r/g, '').split('\n').forEach(line => {
      if (!line.trim()) return;
      const indent = line.match(/^[\t 　]*/)[0].replace(/\t/g, '    ').length;
      while (stack.length && stack[stack.length - 1].indent >= indent) stack.pop();
      if (line.trim().startsWith(NOTE_MARK) && stack.length) {
        stack[stack.length - 1].n.note = line.trim().slice(NOTE_MARK.length).replace(/ ?⏎ ?/g, '\n');
        return;
      }
      const tail = line.trim().match(/ ?<((?:https?:\/\/|mailto:|onenote:)[^<>\s]+)>$/i);
      let body = (tail ? line.trim().slice(0, -tail[0].length) : line.trim()).replace(/^(?:[-*+•●○▪■◦]|\d+[.)、])\s+/, '');
      const tags = body.match(/ ?〔標籤：([^〔〕]+)〕$/), task = body.match(/^\[([ xX])\](?:\s+|$)/);
      if (tags) body = body.slice(0, -tags[0].length);
      if (task) body = body.slice(task[0].length);
      const n = node(body.replace(/ ⏎ /g, '\n'));
      if (tags) n.tags = cleanTags(tags[1]);
      if (task) n.task = task[1] === ' ' ? 'todo' : 'done';
      if (tail) n.link = safeLink(tail[1]);
      (stack.length ? stack[stack.length - 1].n.children : tops).push(n);
      stack.push({ indent, n });
    });
    return tops;
  }

  function toOutline(n, depth) {
    depth = depth || 0;
    return '\t'.repeat(depth) + (n.task ? (n.task === 'done' ? '[x] ' : '[ ] ') : '') + (n.text.trim() ? n.text.replace(/\n/g, ' ⏎ ') : n.img ? '[圖片]' : '[空白]') +
      (n.tags && n.tags.length ? ` 〔標籤：${n.tags.join('、')}〕` : '') + (n.link ? ` <${n.link}>` : '') +
      (n.note ? '\n' + '\t'.repeat(depth + 1) + NOTE_MARK + n.note.trim().replace(/\r?\n/g, ' ⏎ ') : '') +
      n.children.map(c => '\n' + toOutline(c, depth + 1)).join('');
  }

  function mapFromTops(tops, title) {
    const map = newMap(title);
    if (tops.length === 1) map.root = tops[0];
    else map.root.children = tops;
    return map;
  }

  // 關聯線用節點文字指出兩端，文字重複時改用從中心主題開始的完整路徑。
  function relNames(map) {
    const flat = n => n.text.replace(/\s+/g, ' ').trim() || (n.img ? '[圖片]' : '[空白]'), count = new Map(), names = new Map();
    walk(map.root, n => count.set(flat(n), (count.get(flat(n)) || 0) + 1));
    const visit = (n, path) => {
      const full = path.concat(flat(n));
      names.set(n.id, count.get(flat(n)) > 1 ? full.join(' ＞ ') : flat(n));
      n.children.forEach(c => visit(c, full));
    };
    visit(map.root, []);
    return names;
  }

  function toAlt(map) {
    const rels = liveRels(map), names = rels.length ? relNames(map) : null;
    return ALT_PREFIX + toOutline(map.root) +
      rels.map(r => `\n${REL_MARK}'${names.get(r.from)}' → '${names.get(r.to)}'` + (r.text ? `：'${r.text.replace(/\s+/g, ' ')}'` : '')).join('');
  }

  function fromAlt(alt) {
    if (!alt || !alt.startsWith(ALT_PREFIX)) return null;
    const lines = alt.slice(ALT_PREFIX.length).split(/\r?\n/);
    const tops = parseOutline(lines.filter(l => !l.startsWith(REL_MARK)).join('\n'));
    if (!tops.length) return null;
    const map = mapFromTops(tops), ids = new Map();
    relNames(map).forEach((name, id) => { if (!ids.has(name)) ids.set(name, id); });
    lines.forEach(l => {
      const m = l.startsWith(REL_MARK) && l.slice(REL_MARK.length).match(/^'(.+?)' → '(.+?)'(?:：'(.*)')?$/);
      if (m && ids.has(m[1]) && ids.has(m[2])) map.rels.push({ from: ids.get(m[1]), to: ids.get(m[2]), text: m[3] || '' });
    });
    return map;
  }

  // ---- 排版 ----

  const measureCtx = document.createElement('canvas').getContext('2d');

  function styleFor(depth) {
    if (depth === 0) return { size: 20, weight: 600, padX: 22, padY: 13 };
    if (depth === 1) return { size: 16, weight: 600, padX: 14, padY: 8 };
    return { size: 14, weight: 400, padX: 8, padY: 5 };
  }

  const fontOf = s => `${s.weight} ${s.size}px ${FONT}`;

  function wrap(text, ctx) {
    const lines = [];
    String(text || ' ').split('\n').forEach(para => {
      // 英文以單字為單位換行，中文逐字換行。
      const parts = para.match(/[!-ɏ]+|\s+|[^!-ɏ\s]/gu) || [' '];
      let line = '';
      parts.forEach(part => {
        if (ctx.measureText(line + part).width <= MAX_TEXT_WIDTH) { line += part; return; }
        if (line.trim()) lines.push(line.trimEnd());
        line = '';
        if (ctx.measureText(part).width <= MAX_TEXT_WIDTH) { line = part.trimStart(); return; }
        for (const ch of part) {
          if (ctx.measureText(line + ch).width > MAX_TEXT_WIDTH) { lines.push(line); line = ''; }
          line += ch;
        }
      });
      lines.push(line);
    });
    return lines;
  }

  function leaves(n) {
    return n.collapsed || !n.children.length ? 1 : n.children.reduce((s, c) => s + leaves(c), 0);
  }

  function assignSides(map) {
    const kids = map.root.children;
    if (map.layout === 'right') return;
    let l = 0, r = 0;
    kids.forEach(k => { if (k.side === 'L') l += leaves(k); else if (k.side === 'R') r += leaves(k); });
    kids.forEach(k => {
      if (k.side) return;
      k.side = r <= l ? 'R' : 'L';
      if (k.side === 'R') r += leaves(k); else l += leaves(k);
    });
  }

  // 每個分支第一次出現時就固定顏色，增刪或搬移其他分支時才不會變色。
  function assignColors(map) {
    const colors = themeOf(map).colors;
    const used = colors.map(c => map.root.children.filter(k => (k.color || '').toUpperCase() === c).length);
    map.root.children.forEach(k => {
      if (k.color) return;
      const i = used.indexOf(Math.min(...used));
      used[i]++;
      k.color = colors[i];
    });
  }

  // 換成另一組配色，個別指定過的顏色也一起更新。
  function applyTheme(map, id) {
    const t = THEMES.find(x => x.id === id) || THEMES[0];
    if (t.id) map.theme = t.id; else delete map.theme;
    walk(map.root, n => { delete n.color; });
    if (t.id) map.root.color = t.root;
    map.root.children.forEach((k, i) => { k.color = t.colors[i % t.colors.length]; });
  }

  function layout(map) {
    assignSides(map);
    assignColors(map);
    const boxes = new Map();

    const measure = (n, depth, parent, color) => {
      const s = styleFor(depth);
      measureCtx.font = fontOf(s);
      // 只有圖片時不留文字的空間，有連結時仍留一行放連結圖示。
      const noteIcon = !!n.note && !!map.hideNotes;   // 備註隱藏時改顯示圖示
      const lines = n.img && !n.text && !n.link && !noteIcon && !n.task ? [] : wrap(n.text, measureCtx);
      const linkW = (n.link ? 22 : 0) + (noteIcon ? 22 : 0);   // 文字右側圖示的寬度
      const taskW = n.task ? 24 : 0;
      const textW = lines.length ? Math.ceil(Math.max(20, ...lines.map(t => measureCtx.measureText(t).width))) + linkW + taskW : 20;
      let noteLines = [], noteW = 0;
      if (n.note && !noteIcon) {
        measureCtx.font = NOTE_FONT;
        noteLines = wrap(n.note.trim(), measureCtx);
        if (noteLines.length > NOTE_LINES) noteLines = noteLines.slice(0, NOTE_LINES - 1).concat(`…還有 ${noteLines.length - NOTE_LINES + 1} 行，點兩下看全部`);
        noteW = Math.ceil(Math.max(...noteLines.map(t => measureCtx.measureText(t).width)));
      }
      const noteH = noteLines.length ? noteLines.length * 17 + 4 : 0;
      const chips = [];
      let cx = 0, cy = 0;
      if (n.tags) {
        measureCtx.font = TAG_FONT;
        n.tags.forEach(t => {
          const cw = Math.ceil(measureCtx.measureText(t).width) + 14;
          if (cx && cx + cw > MAX_TEXT_WIDTH) { cx = 0; cy += 22; }
          chips.push({ t, x: cx, y: cy, w: cw });
          cx += cw + 5;
        });
      }
      const tagH = chips.length ? cy + 24 : 0;
      const iw = n.img ? n.img.w : 0;
      const ih = n.img ? n.img.h + (lines.length ? 6 : 0) : 0;
      const lineH = Math.round(s.size * 1.4);
      const w = Math.max(iw, textW, noteW, ...chips.map(c => c.x + c.w)) + s.padX * 2;
      const b = { node: n, parent, depth, s, lines, lineH, linkW, taskW, chips, tagH, noteIcon, noteLines, noteH, ih, w, h: ih + lines.length * lineH + noteH + tagH + s.padY * 2, color };
      boxes.set(n.id, b);
      const kids = n.collapsed ? [] : n.children;
      kids.forEach(c => measure(c, depth + 1, n,
        c.color || color));
      b.kids = kids;
      return b;
    };
    measure(map.root, 0, null, map.root.color || '#27364B');

    const stackH = kids => kids.reduce((s, c) => s + boxes.get(c.id).th, 0) + Math.max(0, kids.length - 1) * GAP_Y;
    const sizeTree = n => {
      const b = boxes.get(n.id);
      b.kids.forEach(sizeTree);
      b.th = Math.max(b.h, stackH(b.kids));
    };
    sizeTree(map.root);

    const place = (kids, pb, dir) => {
      let y = pb.y + pb.h / 2 - stackH(kids) / 2;
      const gap = pb.depth === 0 ? GAP_X + 18 : GAP_X;
      kids.forEach(c => {
        const b = boxes.get(c.id);
        b.dir = dir;
        b.x = dir > 0 ? pb.x + pb.w + gap : pb.x - gap - b.w;
        b.y = y + (b.th - b.h) / 2;
        // 手動拖過的節點，位置以上一層節點的中心為準，原本的空位保留，其他節點才不會跳動。
        if (c.pos) {
          b.x = pb.x + pb.w / 2 + c.pos.x - b.w / 2;
          b.y = pb.y + pb.h / 2 + c.pos.y - b.h / 2;
          b.dir = c.pos.x < 0 ? -1 : 1;
        }
        place(b.kids, b, b.dir);
        y += b.th + GAP_Y;
      });
    };
    const rb = boxes.get(map.root.id);
    rb.x = -rb.w / 2; rb.y = -rb.h / 2; rb.dir = 1;
    if (map.layout === 'right') place(rb.kids, rb, 1);
    else {
      place(rb.kids.filter(k => k.side !== 'L'), rb, 1);
      place(rb.kids.filter(k => k.side === 'L'), rb, -1);
    }

    const bounds = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
    boxes.forEach(b => {
      const extra = b.node.collapsed && b.node.children.length ? 34 : 0;
      bounds.x0 = Math.min(bounds.x0, b.x - (b.dir < 0 ? extra : 0));
      bounds.x1 = Math.max(bounds.x1, b.x + b.w + (b.dir > 0 ? extra : 0));
      bounds.y0 = Math.min(bounds.y0, b.y);
      bounds.y1 = Math.max(bounds.y1, b.y + b.h);
    });
    const rels = (map.rels || []).map(r => relShape(r, boxes.get(r.from), boxes.get(r.to))).filter(Boolean);
    rels.forEach(r => {
      const l = r.label;
      r.points.concat(l ? [{ x: l.x, y: l.y }, { x: l.x + l.w, y: l.y + l.h }] : []).forEach(p => {
        bounds.x0 = Math.min(bounds.x0, p.x); bounds.x1 = Math.max(bounds.x1, p.x);
        bounds.y0 = Math.min(bounds.y0, p.y); bounds.y1 = Math.max(bounds.y1, p.y);
      });
    });
    return { boxes, bounds, rels };
  }

  // 關聯線的曲線。任一端藏在收合的分支裡時不畫。
  function relShape(rel, a, b) {
    if (!a || !b) return null;
    const ac = { x: a.x + a.w / 2, y: a.y + a.h / 2 }, bc = { x: b.x + b.w / 2, y: b.y + b.h / 2 };
    let p0, p1, c;
    if (a.x < b.x + b.w && b.x < a.x + a.w) {
      // 上下相鄰的節點，從外側繞過去。
      const dir = a.depth ? a.dir : b.dir, side = dir > 0 ? Math.max(a.x + a.w, b.x + b.w) : Math.min(a.x, b.x);
      p0 = { x: dir > 0 ? a.x + a.w + 3 : a.x - 3, y: ac.y };
      p1 = { x: dir > 0 ? b.x + b.w + 3 : b.x - 3, y: bc.y };
      c = { x: side + dir * (50 + Math.abs(bc.y - ac.y) * 0.15), y: (ac.y + bc.y) / 2 };
    } else {
      const dx = bc.x - ac.x, dy = bc.y - ac.y, d = Math.hypot(dx, dy), mid = { x: (ac.x + bc.x) / 2, y: (ac.y + bc.y) / 2 };
      const off = Math.min(70, d * 0.2) * (dx * mid.y < 0 ? -1 : 1);   // 往遠離中心主題的方向彎
      c = { x: mid.x - dy / d * off, y: mid.y + dx / d * off };
      const edge = (o, m) => {
        const ex = c.x - m.x, ey = c.y - m.y, k = Math.min(1, (o.w / 2 + 4) / Math.abs(ex || 1e-6), (o.h / 2 + 4) / Math.abs(ey || 1e-6));
        return { x: m.x + ex * k, y: m.y + ey * k };
      };
      p0 = edge(a, ac); p1 = edge(b, bc);
    }
    const points = [];
    for (let i = 0; i <= 24; i++) {
      const t = i / 24, u = 1 - t;
      points.push({ x: u * u * p0.x + 2 * u * t * c.x + t * t * p1.x, y: u * u * p0.y + 2 * u * t * c.y + t * t * p1.y });
    }
    let label = null;
    if (rel.text) {
      measureCtx.font = REL_FONT;
      const lines = wrap(rel.text, measureCtx), w = Math.ceil(Math.max(...lines.map(t => measureCtx.measureText(t).width))) + 12, h = lines.length * 17 + 4;
      label = { lines, w, h, x: points[12].x - w / 2, y: points[12].y - h / 2 };
    }
    return { rel, points, mid: points[12], label };
  }

  // ---- 繪圖 ----

  function roundRect(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  // 第三層以後的節點畫底線，連線接在底線上，其餘接在方塊中線。
  const anchorY = b => b.depth >= 2 ? b.y + b.h : b.y + b.h / 2;

  function togglePos(b) {
    return { x: b.dir > 0 ? b.x + b.w + 10 : b.x - 10, y: anchorY(b), r: 8 };
  }

  const linkPos = b => ({ x: b.x + b.w - b.s.padX - 8, y: b.y + b.h - b.s.padY - b.tagH - b.noteH - b.lineH / 2, r: 11 });
  const notePos = b => { const p = linkPos(b); return b.node.link ? Object.assign(p, { x: p.x - 22 }) : p; };
  const taskPos = b => ({ x: b.x + b.s.padX + 8, y: b.y + b.s.padY + b.ih + b.lineH / 2, r: 11 });

  function drawNote(ctx, b, ink) {
    const p = notePos(b);
    ctx.strokeStyle = ink;
    ctx.lineWidth = 1.5;
    roundRect(ctx, p.x - 6, p.y - 7, 12, 14, 2);
    ctx.stroke();
    ctx.beginPath();
    [-3, 0, 3].forEach(dy => { ctx.moveTo(p.x - 3, p.y + dy); ctx.lineTo(p.x + 3, p.y + dy); });
    ctx.lineWidth = 1.2;
    ctx.stroke();
  }

  const noteTop = b => b.y + b.h - b.s.padY - b.tagH - b.noteH;
  function drawNoteText(ctx, b, ink) {
    ctx.fillStyle = b.depth < 2 ? ink : '#55606E';
    ctx.font = NOTE_FONT;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    b.noteLines.forEach((t, i) => ctx.fillText(t, b.x + b.s.padX, noteTop(b) + 3 + (i + 0.5) * 17));
  }

  function drawTask(ctx, b, ink) {
    const p = taskPos(b), done = b.node.task === 'done';
    ctx.strokeStyle = ink;
    ctx.lineWidth = 1.6;
    roundRect(ctx, p.x - 7, p.y - 7, 14, 14, 3);
    ctx.stroke();
    if (!done) return;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(p.x - 3.5, p.y); ctx.lineTo(p.x - 1, p.y + 3); ctx.lineTo(p.x + 4, p.y - 3.5);
    ctx.stroke();
  }

  function drawTags(ctx, b) {
    const x = b.x + b.s.padX, y = b.y + b.h - b.s.padY - b.tagH + 5;
    ctx.font = TAG_FONT;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    b.chips.forEach(c => {
      roundRect(ctx, x + c.x, y + c.y, c.w, 18, 9);
      ctx.fillStyle = b.depth < 2 ? '#FFFFFF' : '#E4E9EF';
      ctx.fill();
      ctx.fillStyle = '#1B2430';
      ctx.fillText(c.t, x + c.x + 7, y + c.y + 9.5);
    });
  }

  function drawRel(ctx, r, active) {
    const n = r.points.length, end = r.points[n - 1], from = r.points[n - 3];
    ctx.strokeStyle = ctx.fillStyle = active ? '#111827' : REL_COLOR;
    ctx.lineWidth = active ? 2.6 : 1.8;
    ctx.setLineDash([7, 5]);
    ctx.beginPath();
    r.points.forEach((p, i) => i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y));
    ctx.stroke();
    ctx.setLineDash([]);
    const a = Math.atan2(end.y - from.y, end.x - from.x);
    ctx.beginPath();
    ctx.moveTo(end.x, end.y);
    ctx.lineTo(end.x - 10 * Math.cos(a - 0.42), end.y - 10 * Math.sin(a - 0.42));
    ctx.lineTo(end.x - 10 * Math.cos(a + 0.42), end.y - 10 * Math.sin(a + 0.42));
    ctx.closePath();
    ctx.fill();
  }

  function drawRelLabel(ctx, r) {
    const l = r.label;
    if (!l) return;
    roundRect(ctx, l.x, l.y, l.w, l.h, 5);
    ctx.fillStyle = '#FFFFFF';
    ctx.fill();
    ctx.fillStyle = '#1B2430';
    ctx.font = REL_FONT;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    l.lines.forEach((t, i) => ctx.fillText(t, l.x + l.w / 2, l.y + 2 + (i + 0.5) * 17));
  }

  function drawLink(ctx, b, ink) {
    const p = linkPos(b);
    ctx.save();
    ctx.translate(p.x, p.y);
    ctx.rotate(-Math.PI / 4);
    ctx.strokeStyle = ink;
    ctx.lineWidth = 1.6;
    [-4, 4].forEach(dx => { roundRect(ctx, dx - 4.5, -3, 9, 6, 3); ctx.stroke(); });
    ctx.restore();
  }

  // 圖片載入後通知畫面重畫。
  const pictures = new Map();
  let onPicture = () => {};
  function picture(src) {
    let p = pictures.get(src);
    if (!p) {
      const el = new Image();
      p = { el, ready: false };
      p.done = new Promise(r => {
        el.onload = () => { p.ready = true; r(); onPicture(); };
        el.onerror = () => r();
      });
      el.src = src;
      pictures.set(src, p);
    }
    return p;
  }

  function inkOn(hex) {
    const v = [1, 3, 5].map(i => {
      const c = parseInt(hex.slice(i, i + 2), 16) / 255;
      return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
    });
    return 0.2126 * v[0] + 0.7152 * v[1] + 0.0722 * v[2] > 0.36 ? '#1B2430' : '#FFFFFF';
  }

  function draw(ctx, lay, opt) {
    opt = opt || {};
    ctx.lineCap = 'round';
    // 專注模式只讓指定的節點維持原色，其他節點變淡。
    const dim = (...ids) => { ctx.globalAlpha = !opt.focus || ids.every(i => opt.focus.has(i)) ? 1 : 0.3; };
    lay.boxes.forEach(b => {
      if (!b.parent) return;
      dim(b.node.id, b.parent.id);
      const p = lay.boxes.get(b.parent.id);
      const x0 = p.depth === 0 ? p.x + p.w / 2 : (b.dir > 0 ? p.x + p.w : p.x);
      const y0 = anchorY(p);
      const x1 = b.dir > 0 ? b.x : b.x + b.w;
      const y1 = anchorY(b);
      const edge = b.dir > 0 ? p.x + p.w : p.x;
      const mid = (edge + x1) / 2;
      ctx.strokeStyle = b.color;
      ctx.lineWidth = b.depth === 1 ? 3 : 1.75;
      ctx.beginPath();
      if ((x1 - edge) * b.dir < 16) {
        // 上下排列時左右沒有空間，連線改從上緣或下緣接出。
        const down = b.y + b.h / 2 > p.y + p.h / 2;
        const px = p.x + p.w / 2, cx = b.x + b.w / 2;
        const py = down ? p.y + p.h : p.y, cy = down ? b.y : b.y + b.h;
        ctx.moveTo(px, py);
        ctx.bezierCurveTo(px, (py + cy) / 2, cx, (py + cy) / 2, cx, cy);
      } else {
        ctx.moveTo(x0, y0);
        ctx.bezierCurveTo(mid, y0, mid, y1, x1, y1);
      }
      ctx.stroke();
    });
    lay.rels.forEach(r => { dim(r.rel.from, r.rel.to); drawRel(ctx, r, opt.rel === r.rel); });
    lay.boxes.forEach(b => {
      dim(b.node.id);
      if (b.depth < 2) {
        roundRect(ctx, b.x, b.y, b.w, b.h, b.depth === 0 ? 14 : 9);
        ctx.fillStyle = b.color;
        ctx.fill();
      } else {
        ctx.strokeStyle = b.color;
        ctx.lineWidth = 1.75;
        ctx.beginPath();
        ctx.moveTo(b.x, b.y + b.h);
        ctx.lineTo(b.x + b.w, b.y + b.h);
        ctx.stroke();
      }
      // 變淡的方塊底色接近白色，改用深色字才看得到。
      const ink = b.depth < 2 && ctx.globalAlpha === 1 ? inkOn(b.color) : '#1B2430';
      if (b.node.img) {
        const im = b.node.img, p = picture(im.src), ix = b.x + (b.w - im.w) / 2, iy = b.y + b.s.padY;
        if (p.ready) ctx.drawImage(p.el, ix, iy, im.w, im.h);
        else { ctx.fillStyle = '#E4E9EF'; ctx.fillRect(ix, iy, im.w, im.h); }
      }
      if (b.node.link) drawLink(ctx, b, ink);
      if (b.noteIcon) drawNote(ctx, b, ink);
      if (b.noteH) drawNoteText(ctx, b, ink);
      if (b.node.task) drawTask(ctx, b, ink);
      if (b.chips.length) drawTags(ctx, b);
      if (opt.editing !== b.node.id) {
        ctx.fillStyle = ink;
        ctx.font = fontOf(b.s);
        ctx.textBaseline = 'middle';
        ctx.textAlign = b.depth === 0 ? 'center' : 'left';
        const tx = b.depth === 0 ? b.x + (b.w - b.linkW + b.taskW) / 2 : b.x + b.s.padX + b.taskW;
        b.lines.forEach((t, i) => {
          const ty = b.y + b.s.padY + b.ih + (i + 0.5) * b.lineH;
          ctx.fillText(t, tx, ty);
          if (b.node.task !== 'done' || !t.trim()) return;
          const tw = ctx.measureText(t).width, sx = b.depth === 0 ? tx - tw / 2 : tx;
          ctx.strokeStyle = ink;
          ctx.lineWidth = 1.3;
          ctx.beginPath();
          ctx.moveTo(sx, ty); ctx.lineTo(sx + tw, ty);
          ctx.stroke();
        });
      }
      if (b.node.children.length && b.depth > 0 && (b.node.collapsed || opt.hover === b.node.id || opt.selected === b.node.id)) {
        const t = togglePos(b);
        let count = -1;
        walk(b.node, () => count++);
        ctx.beginPath();
        ctx.arc(t.x, t.y, t.r, 0, Math.PI * 2);
        ctx.fillStyle = '#FFFFFF';
        ctx.fill();
        ctx.strokeStyle = b.color;
        ctx.lineWidth = 1.5;
        ctx.stroke();
        ctx.fillStyle = b.color;
        ctx.font = `600 ${count > 99 ? 8 : 10}px ${FONT}`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(b.node.collapsed ? String(count) : '−', t.x, t.y + 0.5);
      }
      if (opt.matches && opt.matches.has(b.node.id)) {
        roundRect(ctx, b.x - 4, b.y - 4, b.w + 8, b.h + 8, 11);
        ctx.strokeStyle = '#E0A100';
        ctx.lineWidth = 5;
        ctx.stroke();
      }
      if (opt.selected === b.node.id || opt.drop === b.node.id) {
        roundRect(ctx, b.x - 4, b.y - 4, b.w + 8, b.h + 8, 11);
        ctx.strokeStyle = opt.drop === b.node.id ? '#2E8B57' : '#111827';
        ctx.lineWidth = 2;
        ctx.setLineDash(opt.drop === b.node.id ? [6, 4] : []);
        ctx.stroke();
        ctx.setLineDash([]);
      }
    });
    lay.rels.forEach(r => { dim(r.rel.from, r.rel.to); drawRelLabel(ctx, r); });
    ctx.globalAlpha = 1;
  }

  // ---- PNG 資料區塊 ----

  const CRC = new Uint32Array(256).map((_, n) => {
    for (let k = 0; k < 8; k++) n = n & 1 ? 0xEDB88320 ^ (n >>> 1) : n >>> 1;
    return n >>> 0;
  });
  function crc32(bytes) {
    let c = 0xFFFFFFFF;
    for (const b of bytes) c = CRC[(c ^ b) & 255] ^ (c >>> 8);
    return (c ^ 0xFFFFFFFF) >>> 0;
  }

  function b64ToBytes(b64) {
    const s = atob(b64.replace(/^data:[^,]*,/, '').replace(/\s/g, ''));
    return Uint8Array.from(s, c => c.charCodeAt(0));
  }
  function bytesToB64(bytes) {
    let s = '';
    for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    return btoa(s);
  }

  function embed(png, text, keyword) {
    const enc = new TextEncoder();
    // iTXt 格式：關鍵字、結束碼、未壓縮旗標、壓縮法、語言、翻譯關鍵字、UTF-8 內容。
    const body = enc.encode('iTXt' + (keyword || KEYWORD) + '\0\0\0\0\0' + text);
    const chunk = new Uint8Array(body.length + 8);
    const dv = new DataView(chunk.buffer);
    dv.setUint32(0, body.length - 4);
    chunk.set(body, 4);
    dv.setUint32(body.length + 4, crc32(body));
    const at = 33; // PNG 簽章 8 bytes 加 IHDR 區塊 25 bytes。
    const out = new Uint8Array(png.length + chunk.length);
    out.set(png.subarray(0, at));
    out.set(chunk, at);
    out.set(png.subarray(at), at + chunk.length);
    return out;
  }

  function extract(png) {
    if (png.length < 33 || png[1] !== 0x50 || png[2] !== 0x4E || png[3] !== 0x47) return null;
    const dv = new DataView(png.buffer, png.byteOffset, png.byteLength);
    const dec = new TextDecoder();
    for (let p = 8; p + 12 <= png.length;) {
      const len = dv.getUint32(p);
      if (p + 12 + len > png.length) return null;
      const type = dec.decode(png.subarray(p + 4, p + 8));
      if (type === 'iTXt') {
        const data = png.subarray(p + 8, p + 8 + len);
        const head = KEYWORD.length + 5;
        if (dec.decode(data.subarray(0, KEYWORD.length)) === KEYWORD && data[KEYWORD.length] === 0) {
          return dec.decode(data.subarray(head));
        }
      }
      p += 12 + len;
    }
    return null;
  }

  // 先讀圖片內的完整資料。圖片被重新壓縮時，改由替代文字還原文字與層級。
  function readImage(b64, alt) {
    try {
      const text = b64 && extract(b64ToBytes(b64));
      const map = text && normalize(JSON.parse(text));
      if (map) return map;
    } catch (e) { console.warn('圖片內的心智圖資料無法讀取，改用替代文字', e); }
    return fromAlt(alt);
  }

  async function exportImage(map) {
    const waits = [];
    walk(map.root, n => { if (n.img) waits.push(picture(n.img.src).done); });
    await Promise.all(waits);
    const lay = layout(map);
    const pad = 20;
    const w = Math.ceil(lay.bounds.x1 - lay.bounds.x0 + pad * 2);
    const h = Math.ceil(lay.bounds.y1 - lay.bounds.y0 + pad * 2);
    // 大型心智圖降低倍率，避免超過瀏覽器的畫布上限。
    const scale = Math.min(2, 12000 / Math.max(w, h), Math.sqrt(60e6 / (w * h)));
    const cv = document.createElement('canvas');
    cv.width = Math.round(w * scale);
    cv.height = Math.round(h * scale);
    const ctx = cv.getContext('2d');
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, cv.width, cv.height);
    ctx.setTransform(scale, 0, 0, scale, (pad - lay.bounds.x0) * scale, (pad - lay.bounds.y0) * scale);
    draw(ctx, lay);
    const blob = await new Promise(r => cv.toBlob(r, 'image/png'));
    if (!blob) throw new Error('心智圖太大，無法產生圖片');
    let png = embed(new Uint8Array(await blob.arrayBuffer()), serialize(map));
    // 位置以圖片寬高的比例記錄，圖片在 OneNote 縮放後仍然適用。
    const spots = [];
    lay.boxes.forEach(b => {
      if (b.node.link) spots.push([(b.x - lay.bounds.x0 + pad) / w, (b.y - lay.bounds.y0 + pad) / h, b.w / w, b.h / h, b.node.link]);
    });
    if (spots.length) png = embed(png, JSON.stringify(spots), LINKS);
    return { png: bytesToB64(png), width: w * 0.75, height: h * 0.75, alt: toAlt(map) };
  }

  global.MindCore = {
    THEMES, themeOf, applyTheme, ALT_PREFIX, node, newMap, normalize, serialize, walk, parseOutline, toOutline, mapFromTops,
    toAlt, fromAlt, layout, draw, togglePos, linkPos, notePos, noteTop, taskPos, anchorY, cleanTags, fontOf, inkOn, safeLink, safeImage, clone,
    set onPicture(fn) { onPicture = fn; }, embed, extract, b64ToBytes, bytesToB64, readImage, exportImage
  };
})(window);
