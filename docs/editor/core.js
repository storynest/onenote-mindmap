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
  const ROOT_GAP = 60;   // 多個中心主題上下排列時的間距
  // 節點圖示：存檔用 id，大綱與替代文字用中文名稱（與 OneNote 標籤同名）。順序就是畫在節點上的順序與 Ctrl+1～3 的順序。
  const ICONS = [
    { id: 'todo', name: '待辦事項', color: '#2F6FDE' },
    { id: 'star', name: '重要', color: '#F08C00' },
    { id: 'important', name: '必要', color: '#E03E3E' },
    { id: 'question', name: '問題', color: '#7C4DDB' }
  ];
  const ICON_STEP = 20;   // 相鄰圖示圓心的距離

  let seq = 0;
  const newId = () => 'n' + Date.now().toString(36) + (seq++).toString(36);

  function node(text, children) {
    return { id: newId(), text: text || '', children: children || [] };
  }

  function newMap(title) {
    return { v: 1, layout: 'both', root: node(title || '中心主題'), rels: [] };
  }

  // 只接受網頁、郵件與 OneNote 連結，避免別人給的心智圖夾帶會執行程式的連結。
  // YouTube 影片網址的影片代碼（11 碼）；不是 YouTube 影片時傳回 null。
  function youtubeId(url) {
    const m = String(url || '').match(/^https?:\/\/(?:www\.|m\.|music\.)?(?:youtube\.com\/(?:watch\?(?:[^#]*&)?v=|shorts\/|embed\/|live\/)|youtu\.be\/|youtube-nocookie\.com\/embed\/)([\w-]{11})(?![\w-])/i);
    return m ? m[1] : null;
  }
  function safeLink(url) {
    let u = String(url || '').trim();
    if (/^www\./i.test(u)) u = 'https://' + u;
    if (u.length > 4000 || !/^(https?:\/\/|mailto:|onenote:)/i.test(u)) return null;
    return u.replace(/\s/g, '%20').replace(/</g, '%3C').replace(/>/g, '%3E');
  }

  // 一個節點可以放多張圖，水平排成一列。第一張存在 img（舊版也讀得到），其餘存在 moreImgs。
  const MAX_IMAGES = 8, IMAGE_GAP = 6, IMAGE_SHOW = 150;   // 新加入的圖片預設最長邊 150
  const imagesOf = n => n.img ? [n.img].concat(n.moreImgs || []) : [];
  function setImages(n, list) {
    delete n.img; delete n.moreImgs;
    if (list.length) n.img = list[0];
    if (list.length > 1) n.moreImgs = list.slice(1, MAX_IMAGES);
  }
  // 每張圖在方塊裡的位置：整列置中，各圖在列內上下置中。
  function imageRects(b) {
    const list = imagesOf(b.node);
    if (!list.length) return [];
    const rowW = list.reduce((s, im) => s + im.w, 0) + IMAGE_GAP * (list.length - 1), rowH = Math.max(...list.map(im => im.h));
    let x = b.x + (b.w - rowW) / 2;
    const top = b.y + b.s.padY;
    return list.map((im, i) => { const r = { i, im, x, y: top + (rowH - im.h) / 2, w: im.w, h: im.h }; x += im.w + IMAGE_GAP; return r; });
  }
  // 調整圖片大小的控制點，在圖片右下角。
  function imageGrip(r) { return { x: r.x + r.w, y: r.y + r.h, r: 5 }; }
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

  // 圖示可給 id 或中文名稱，只留認得的，依 ICONS 的順序排列，重複的只留一個。
  function cleanIcons(list) {
    const want = (Array.isArray(list) ? list : String(list || '').split(/[、,，;；\s]+/)).map(v => String(v).trim());
    return ICONS.filter(i => want.includes(i.id) || want.includes(i.name)).map(i => i.id);
  }
  const iconNames = ids => ICONS.filter(i => ids.includes(i.id)).map(i => i.name).join('、');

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
      const icons = Array.isArray(n.icons) ? cleanIcons(n.icons) : [];
      if (icons.length) out.icons = icons;
      if (/^#[0-9a-f]{6}$/i.test(n.color || '')) out.color = n.color;
      const link = safeLink(n.link), web = safeLink(n.web);
      const imgs = [n.img].concat(Array.isArray(n.moreImgs) ? n.moreImgs : []).map(safeImage).filter(Boolean);
      if (link) out.link = link;
      if (link && web) out.web = web;
      setImages(out, imgs);
      if (n.collapsed) out.collapsed = true;
      if (out.note && Number.isFinite(n.noteWidth) && n.noteWidth >= 60 && n.noteWidth <= 640) out.noteWidth = Math.round(n.noteWidth);
      if (out.note && Number.isInteger(n.noteRows) && n.noteRows >= 1 && n.noteRows <= 500) out.noteRows = n.noteRows;
      if (n.side === 'L' || n.side === 'R') out.side = n.side;
      if (n.pos && Number.isFinite(n.pos.x) && Number.isFinite(n.pos.y)) out.pos = { x: limit(n.pos.x), y: limit(n.pos.y) };
      if (Array.isArray(n.children) && depth < 200) out.children = n.children.map(c => clean(c, depth + 1));
      return out;
    };
    const map = { v: 1, layout: raw.layout === 'right' ? 'right' : 'both', root: clean(raw.root, 0), rels: [] };
    if (raw.multi === true && map.root.children.length) map.multi = true;
    if (raw.hideNotes === true) map.hideNotes = true;
    if (raw.theme && THEMES.some(t => t.id === raw.theme)) map.theme = raw.theme;
    (Array.isArray(raw.rels) ? raw.rels : []).forEach(r => {
      if (!r || !order[r.from] || !order[r.to] || r.from === r.to) return;
      map.rels.push({ from: order[r.from], to: order[r.to], text: String(r.text || '').slice(0, 200) });
    });
    return map;
  }

  // 存檔時去掉執行期間才用的欄位。
  // 給 srcs 陣列時，圖片內容改記成陣列中的編號，用來快速比對有沒有修改（見 signature）。
  function serialize(map, srcs) {
    const pic = im => srcs ? Object.assign({}, im, { src: srcs.push(im.src) - 1 }) : im;
    const strip = n => {
      const out = { text: n.text };
      if (n.color) out.color = n.color;
      if (n.link) out.link = n.link;
      if (n.web) out.web = n.web;
      if (n.img) out.img = pic(n.img);
      if (n.img && n.moreImgs && n.moreImgs.length) out.moreImgs = n.moreImgs.map(pic);
      if (n.note) out.note = n.note;
      if (n.note && n.noteRows) out.noteRows = n.noteRows;
      if (n.note && n.noteWidth) out.noteWidth = n.noteWidth;
      if (n.task) out.task = n.task;
      if (n.tags && n.tags.length) out.tags = n.tags;
      if (n.icons && n.icons.length) out.icons = n.icons;
      if (n.collapsed && n.children.length) out.collapsed = true;
      if (n.side) out.side = n.side;
      if (n.pos) out.pos = { x: Math.round(n.pos.x), y: Math.round(n.pos.y) };
      if (n.children.length) out.children = n.children.map(strip);
      return out;
    };
    const out = { v: 1, layout: map.layout, root: strip(map.root) };
    if (map.multi) out.multi = true;
    if (map.theme) out.theme = map.theme;
    if (map.hideNotes) out.hideNotes = true;
    const order = new Map();
    walk(map.root, n => order.set(n.id, order.size));
    const rels = liveRels(map).map(r => Object.assign({ from: order.get(r.from), to: order.get(r.to) }, r.text ? { text: r.text } : {}));
    if (rels.length) out.rels = rels;
    return JSON.stringify(out);
  }

  // 判斷有沒有修改用的摘要。圖片多時，把圖片內容整段轉成文字很慢（600 張約 86 ms），
  // 所以圖片另外比對：同一份字串直接相等，內容相同的不同字串也會逐字比對出相等，結果與比對完整文字相同。
  function signature(map) {
    const srcs = [];
    return { text: serialize(map, srcs), srcs };
  }
  function sameSignature(a, b) {
    return !!a && !!b && a.text === b.text && a.srcs.length === b.srcs.length && a.srcs.every((s, i) => s === b.srcs[i]);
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
    return { v: 1, layout: map.layout, multi: map.multi, theme: map.theme, hideNotes: map.hideNotes, root, rels: liveRels(map).map(r => ({ from: ids.get(r.from), to: ids.get(r.to), text: r.text })) };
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

  // 多個中心主題：map.multi 為 true 時，map.root 是看不見的容器，它的子節點才是各個中心主題。
  const centers = map => map.multi ? map.root.children : [map.root];
  const isCenter = (map, n) => !!n && (map.multi ? map.root.children.includes(n) : n === map.root);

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
      // 行尾的〔標籤：…〕與〔圖示：…〕先後順序不拘。
      let tags = null, icons = null, m;
      while ((m = body.match(/ ?〔(標籤|圖示)：([^〔〕]+)〕$/))) {
        if (m[1] === '圖示' && !cleanIcons(m[2]).length) break;   // 沒有認得的圖示名稱就當成一般文字
        if (m[1] === '標籤') tags = tags || m[2]; else icons = icons || m[2];
        body = body.slice(0, -m[0].length);
      }
      const task = body.match(/^\[([ xX])\](?:\s+|$)/);
      if (task) body = body.slice(task[0].length);
      const n = node(body.replace(/ ⏎ /g, '\n'));
      if (tags) n.tags = cleanTags(tags);
      if (icons && cleanIcons(icons).length) n.icons = cleanIcons(icons);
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
      (n.icons && n.icons.length ? ` 〔圖示：${iconNames(n.icons)}〕` : '') +
      (n.tags && n.tags.length ? ` 〔標籤：${n.tags.join('、')}〕` : '') + (n.link ? ` <${n.link}>` : '') +
      (n.note ? '\n' + '\t'.repeat(depth + 1) + NOTE_MARK + n.note.trim().replace(/\r?\n/g, ' ⏎ ') : '') +
      n.children.map(c => '\n' + toOutline(c, depth + 1)).join('');
  }

  // multi 為 true 且最上層不只一個時，每個最上層都成為中心主題；否則加上一個共同的中心主題。
  function mapFromTops(tops, title, multi) {
    const map = newMap(title);
    if (tops.length === 1) map.root = tops[0];
    else if (multi) { map.root = node('', tops); map.multi = true; }
    else map.root.children = tops;
    return map;
  }

  // 整張圖的縮排大綱。多個中心主題時，每個中心主題各占一個最上層。
  const outlineOf = map => centers(map).map(c => toOutline(c)).join('\n');

  // 關聯線用節點文字指出兩端，文字重複時改用從中心主題開始的完整路徑。
  function relNames(map) {
    const flat = n => n.text.replace(/\s+/g, ' ').trim() || (n.img ? '[圖片]' : '[空白]'), count = new Map(), names = new Map();
    centers(map).forEach(c => walk(c, n => count.set(flat(n), (count.get(flat(n)) || 0) + 1)));
    const visit = (n, path) => {
      const full = path.concat(flat(n));
      names.set(n.id, count.get(flat(n)) > 1 ? full.join(' ＞ ') : flat(n));
      n.children.forEach(c => visit(c, full));
    };
    centers(map).forEach(c => visit(c, []));
    return names;
  }

  function toAlt(map) {
    const rels = liveRels(map), names = rels.length ? relNames(map) : null;
    return ALT_PREFIX + outlineOf(map) +
      rels.map(r => `\n${REL_MARK}'${names.get(r.from)}' → '${names.get(r.to)}'` + (r.text ? `：'${r.text.replace(/\s+/g, ' ')}'` : '')).join('');
  }

  function fromAlt(alt) {
    if (!alt || !alt.startsWith(ALT_PREFIX)) return null;
    const lines = alt.slice(ALT_PREFIX.length).split(/\r?\n/);
    const tops = parseOutline(lines.filter(l => !l.startsWith(REL_MARK)).join('\n'));
    if (!tops.length) return null;
    const map = mapFromTops(tops, '', true), ids = new Map();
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

  // ---- 備註的 Markdown 顯示 ----
  // 支援：# 標題、表格、**粗體**、*斜體*、~~刪除線~~、`程式碼`、[文字](網址)、- 清單、1. 編號、- [ ] 待辦、> 引用、``` 程式碼區塊、--- 分隔線。
  // 備註原文照舊保存，只有畫在節點上時才套用格式。
  const NOTE_LINE = 17, NOTE_MONO = 'Consolas,"Cascadia Mono",monospace';
  const noteFont = st => `${st.i ? 'italic ' : ''}${st.b ? 700 : 400} ${st.code ? 11.5 : st.size || 12}px ${st.code ? NOTE_MONO : FONT}`;
  function inlineRuns(s, st, out) {
    const re = /(\*\*|__)(.+?)\1|`([^`]+)`|~~(.+?)~~|\[([^\]]+)\]\(([^)\s]*)\)|(?<![\w*])\*(?!\s)(.+?)\*(?![\w*])|(?<![\p{L}\p{N}_])_(?!\s)(.+?)_(?![\p{L}\p{N}_])/gu;
    let last = 0, m;
    while ((m = re.exec(s))) {
      if (m.index > last) out.push({ t: s.slice(last, m.index), st });
      if (m[2] != null) inlineRuns(m[2], Object.assign({}, st, { b: true }), out);
      else if (m[3] != null) out.push({ t: m[3], st: Object.assign({}, st, { code: true }) });
      else if (m[4] != null) inlineRuns(m[4], Object.assign({}, st, { s: true }), out);
      else if (m[5] != null) inlineRuns(m[5], Object.assign({}, st, { u: true }), out);
      else inlineRuns(m[7] != null ? m[7] : m[8], Object.assign({}, st, { i: true }), out);
      last = re.lastIndex;
    }
    if (last < s.length) out.push({ t: s.slice(last), st });
    return out;
  }
  // 表格：Markdown 的 | 欄 | 欄 | 加分隔列，或從 Word、Excel、OneNote 複製來、用 Tab 分欄的文字（兩列以上）。
  const PIPE_SEP = /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/;
  const pipeCells = raw => raw.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map(c => c.trim());
  const tabRow = raw => raw.trim().includes('\t');
  function noteBlocks(text) {
    const out = [], rows = String(text).split('\n');
    let fence = false;
    const level = sp => Math.min(4, Math.floor(sp.replace(/\t/g, '    ').length / 2));
    for (let i = 0; i < rows.length; i++) {
      const raw = rows[i];
      let m;
      if (/^\s*```/.test(raw)) { fence = !fence; continue; }
      if (fence) { out.push({ runs: [{ t: raw || ' ', st: { code: true } }], indent: 6, pre: true }); continue; }
      if (raw.includes('|') && i + 1 < rows.length && PIPE_SEP.test(rows[i + 1]) && rows[i + 1].includes('-')) {
        const cells = [pipeCells(raw)];
        i += 2;
        while (i < rows.length && rows[i].includes('|') && rows[i].trim()) cells.push(pipeCells(rows[i++]));
        i--;
        out.push({ table: cells.map(r => r.map(c => inlineRuns(c, {}, []))) });
        continue;
      }
      if (tabRow(raw) && i + 1 < rows.length && tabRow(rows[i + 1])) {
        const cells = [];
        while (i < rows.length && tabRow(rows[i])) cells.push(rows[i++].trim().split('\t').map(c => c.trim()));
        i--;
        out.push({ table: cells.map(r => r.map(c => inlineRuns(c, {}, []))) });
        continue;
      }
      if ((m = raw.match(/^\s{0,3}(#{1,6})\s+(.*)$/))) {
        const lv = m[1].length;
        out.push({ runs: inlineRuns(m[2], { b: true, size: lv === 1 ? 15 : lv === 2 ? 13.5 : 12.5 }, []), indent: 0, h: lv <= 2 ? 21 : 18 });
      } else if (/^\s{0,3}([-*_])(\s*\1){2,}\s*$/.test(raw)) out.push({ rule: true });
      else if ((m = raw.match(/^(\s*)[-*+]\s+\[([ xX])\]\s+(.*)$/))) out.push({ runs: inlineRuns(m[3], {}, []), indent: 16 * (level(m[1]) + 1), bullet: m[2] === ' ' ? '☐' : '☑' });
      else if ((m = raw.match(/^(\s*)[-*+]\s+(.*)$/))) out.push({ runs: inlineRuns(m[2], {}, []), indent: 14 * (level(m[1]) + 1), bullet: '•' });
      else if ((m = raw.match(/^(\s*)(\d+)[.)]\s+(.*)$/))) out.push({ runs: inlineRuns(m[3], {}, []), indent: 14 * level(m[1]) + 18, bullet: m[2] + '.' });
      else if ((m = raw.match(/^\s*>\s?(.*)$/))) out.push({ runs: inlineRuns(m[1], { i: true }, []), indent: 10, quote: true });
      else out.push({ runs: inlineRuns(raw, {}, []), indent: 0 });
    }
    return out;
  }
  // 把一串有字型的文字片段排進指定寬度，回傳多行。
  function wrapRuns(runs, max, ctx) {
    const out = [];
    let line = { runs: [], w: 0 };
    const push = () => { out.push(line); line = { runs: [], w: 0 }; };
    const add = (t, st) => {
      ctx.font = noteFont(st);
      const w = ctx.measureText(t).width, prev = line.runs[line.runs.length - 1];
      if (prev && prev.st === st) { prev.t += t; prev.w += w; } else line.runs.push({ t, st, x: line.w, w });
      line.w += w;
    };
    runs.forEach(run => {
      const parts = run.t.match(/[!-ɏ]+|\s+|[^!-ɏ\s]/gu) || [];
      parts.forEach(part => {
        ctx.font = noteFont(run.st);
        const w = ctx.measureText(part).width;
        if (line.w + w <= max || (!line.runs.length && w <= max)) { if (line.runs.length || part.trim()) add(part, run.st); return; }
        if (line.runs.length) push();
        if (!part.trim()) return;
        if (w <= max) { add(part, run.st); return; }
        for (const ch of part) {
          ctx.font = noteFont(run.st);
          if (line.w + ctx.measureText(ch).width > max && line.runs.length) push();
          add(ch, run.st);
        }
      });
    });
    push();
    out.forEach(l => { const r = l.runs[l.runs.length - 1]; if (r && !r.st.code && /\s$/.test(r.t)) { const t = r.t.trimEnd(); ctx.font = noteFont(r.st); const w = ctx.measureText(t).width; l.w -= r.w - w; r.w = w; r.t = t; } });
    return out;
  }
  const TABLE_MAX = 520, CELL_PAD = 6;   // 表格最寬 520，比一般文字寬，欄位太寬時欄內換行
  function tableLines(rows, ctx, max) {
    const cols = Math.max(...rows.map(r => r.length));
    rows = rows.map(r => r.concat(Array(cols - r.length).fill([])));
    const header = rows.map((r, i) => i === 0 ? r.map(c => c.map(x => ({ t: x.t, st: Object.assign({}, x.st, { b: true }) }))) : r);
    const natural = [];
    for (let c = 0; c < cols; c++) natural.push(Math.max(36, ...header.map(r => r[c].reduce((s, x) => { ctx.font = noteFont(x.st); return s + ctx.measureText(x.t).width; }, 0) + CELL_PAD * 2)));
    // 總寬超過上限時，窄欄維持原寬，其餘平分剩下的寬度。
    const widths = natural.slice();
    let room = max || TABLE_MAX, left = cols;
    natural.map((w, c) => [w, c]).sort((a, b) => a[0] - b[0]).forEach(([w, c]) => { widths[c] = Math.min(w, Math.max(36, room / left)); room -= widths[c]; left--; });
    const xs = [];
    widths.reduce((x, w, c) => { xs[c] = x; return x + w; }, 0);
    const total = widths.reduce((s, w) => s + w, 0);
    return header.map((r, i) => {
      const cells = r.map((c, k) => wrapRuns(c, widths[k] - CELL_PAD * 2, ctx));
      return { table: true, header: i === 0, top: i === 0, cols: widths.map((w, k) => ({ x: xs[k], w })), cells, runs: [], indent: 0, w: total, h: Math.max(...cells.map(c => c.length)) * NOTE_LINE + 4 };
    });
  }
  // 把備註排成多行，每行是一串有字型的文字片段；表格每一列算一行。
  // width：使用者拖曳設定的備註寬度，沒設定時文字寬 260、表格最寬 520。
  function noteLayout(text, ctx, width) {
    const lines = [];
    noteBlocks(text).forEach(bk => {
      if (bk.rule) return lines.push({ rule: true, runs: [], indent: 0, w: 0, h: 9 });
      if (bk.table) return lines.push(...tableLines(bk.table, ctx, width));
      wrapRuns(bk.runs, Math.max(24, (width || MAX_TEXT_WIDTH) - bk.indent), ctx).forEach((l, i) => lines.push({ runs: l.runs, w: l.w, indent: bk.indent, h: bk.h || NOTE_LINE, bullet: i ? undefined : bk.bullet, quote: bk.quote, pre: bk.pre }));
    });
    return lines;
  }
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
    if (map.layout === 'right') return;
    centers(map).forEach(center => {
      const kids = center.children;
      let l = 0, r = 0;
      kids.forEach(k => { if (k.side === 'L') l += leaves(k); else if (k.side === 'R') r += leaves(k); });
      kids.forEach(k => {
        if (k.side) return;
        k.side = r <= l ? 'R' : 'L';
        if (k.side === 'R') r += leaves(k); else l += leaves(k);
      });
    });
  }

  // 每個分支第一次出現時就固定顏色，增刪或搬移其他分支時才不會變色。
  function assignColors(map) {
    const colors = themeOf(map).colors;
    centers(map).forEach(center => {
      const used = colors.map(c => center.children.filter(k => (k.color || '').toUpperCase() === c).length);
      center.children.forEach(k => {
        if (k.color) return;
        const i = used.indexOf(Math.min(...used));
        used[i]++;
        k.color = colors[i];
      });
    });
  }

  // 換成另一組配色，個別指定過的顏色也一起更新。
  function applyTheme(map, id) {
    const t = THEMES.find(x => x.id === id) || THEMES[0];
    if (t.id) map.theme = t.id; else delete map.theme;
    walk(map.root, n => { delete n.color; });
    centers(map).forEach(center => {
      if (t.id) center.color = t.root;
      center.children.forEach((k, i) => { k.color = t.colors[i % t.colors.length]; });
    });
  }

  function layout(map) {
    assignSides(map);
    assignColors(map);
    const boxes = new Map();

    const measure = (n, depth, parent, color) => {
      if (depth < 0) {
        // 多個中心主題的容器：不畫、不占位置。
        const b = { node: n, parent: null, depth, s: styleFor(0), lines: [], lineH: 0, linkW: 0, taskW: 0, chips: [], tagH: 0, noteLines: [], noteAll: [], noteH: 0, ih: 0, w: 0, h: 0, x: 0, y: 0, dir: 1, color };
        boxes.set(n.id, b);
        b.kids = n.children;
        n.children.forEach(c => measure(c, 0, n, c.color || color));
        return b;
      }
      const s = styleFor(depth);
      measureCtx.font = fontOf(s);
      // 只有圖片時不留文字的空間，有連結時仍留一行放連結圖示。
      const noteIcon = !!n.note && !!map.hideNotes;   // 備註隱藏時改顯示圖示
      const lines = n.img && !n.text && !n.link && !noteIcon && !n.task ? [] : wrap(n.text, measureCtx);
      const linkW = (n.link ? 22 : 0) + (noteIcon ? 22 : 0);   // 文字右側圖示的寬度
      const taskW = n.task ? 24 : 0;   // 節點圖示貼在方塊左上角外側，不占方塊內的空間
      const textW = lines.length ? Math.ceil(Math.max(20, ...lines.map(t => measureCtx.measureText(t).width))) + linkW + taskW : 20;
      // 備註顯示的行數可以拖曳調整（noteRows），沒設定時最多 NOTE_LINES 行；超過時最後加一行「還有幾行」。
      let noteLines = [], noteW = 0, noteAll = [];
      if (n.note && !noteIcon) {
        noteAll = noteLayout(n.note.trim(), measureCtx, n.noteWidth);
        const rows = n.noteRows || NOTE_LINES;
        noteLines = noteAll.slice(0, rows);
        if (noteAll.length > rows) {
          const more = { more: true, runs: [{ t: `⋯ 還有 ${noteAll.length - rows} 行，點兩下看全部`, st: { size: 11 }, x: 0 }], indent: 0, h: 15 };
          measureCtx.font = noteFont(more.runs[0].st);
          more.w = more.runs[0].w = measureCtx.measureText(more.runs[0].t).width;
          noteLines.push(more);
        }
        noteW = n.noteWidth || Math.ceil(Math.max(...noteLines.map(l => l.indent + l.w)));
      }
      const noteH = noteLines.length ? noteLines.reduce((s, l) => s + l.h, 0) + 4 : 0;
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
      const imgs = imagesOf(n);
      const iw = imgs.length ? imgs.reduce((s, im) => s + im.w, 0) + IMAGE_GAP * (imgs.length - 1) : 0;
      const ih = imgs.length ? Math.max(...imgs.map(im => im.h)) + (lines.length ? 6 : 0) : 0;
      const lineH = Math.round(s.size * 1.4);
      const w = Math.max(iw, textW, noteW, ...chips.map(c => c.x + c.w)) + s.padX * 2;
      const b = { node: n, parent, depth, s, lines, lineH, linkW, taskW, chips, tagH, noteIcon, noteLines, noteAll, noteH, noteW, ih, w, h: ih + lines.length * lineH + noteH + tagH + s.padY * 2, color };
      boxes.set(n.id, b);
      const kids = n.collapsed ? [] : n.children;
      kids.forEach(c => measure(c, depth + 1, n,
        c.color || color));
      b.kids = kids;
      return b;
    };
    measure(map.root, map.multi ? -1 : 0, null, map.multi ? themeOf(map).root : map.root.color || '#27364B');

    // 緊湊排列：每個分支以它所有節點的實際方框（輪廓）計算距離，下一個分支可以嵌進上一個分支外側的空隙，
    // 不必整塊方框一個接一個往下疊。u 是從節點靠近上一層那一邊往外量的距離，左右兩側都適用。
    // map.pack 為 'loose' 時用舊的整塊方框排法。
    const loose = map.pack === 'loose', SIDE_GAP = 16;
    const gapOf = b => b.depth === 0 ? GAP_X + 18 : GAP_X;
    const shapes = new Map();
    // 把一組兄弟分支由上往下疊，傳回各分支的位移與合併後的輪廓。
    const stack = kids => {
      const acc = [], offs = [];
      let lastBottom = -Infinity;
      kids.forEach(c => {
        const s = shape(c), kb = boxes.get(c.id);
        let off = acc.length ? lastBottom + GAP_Y : 0;   // 兄弟節點本身照順序往下排
        if (loose) { if (acc.length) off = Math.max(...acc.map(r => r.y1)) + GAP_Y - Math.min(...s.map(r => r.y0)); }
        else acc.forEach(a => s.forEach(r => {
          if (a.u0 < r.u1 + SIDE_GAP && r.u0 < a.u1 + SIDE_GAP) off = Math.max(off, a.y1 + GAP_Y - r.y0);
        }));
        offs.push(off);
        lastBottom = off + kb.h;
        s.forEach(r => acc.push({ u0: r.u0, u1: r.u1, y0: r.y0 + off, y1: r.y1 + off }));
      });
      return { acc, offs };
    };
    // 一個節點連同它的分支的輪廓；同時記下每個子節點相對於它上緣的位置 oy。
    const shape = n => {
      const b = boxes.get(n.id);
      const extra = n.collapsed && n.children.length ? 34 : 0;
      const own = [{ u0: 0, u1: b.w + extra, y0: 0, y1: b.h }];
      if (!b.kids.length) return own;
      const st = stack(b.kids), first = st.offs[0], lastB = boxes.get(b.kids[b.kids.length - 1].id);
      // 子節點本身（不含更外層）上下置中對齊這個節點。
      const top = loose ? Math.min(...st.acc.map(r => r.y0)) : first;
      const bottom = loose ? Math.max(...st.acc.map(r => r.y1)) : st.offs[st.offs.length - 1] + lastB.h;
      const shift = b.h / 2 - (top + bottom) / 2, du = b.w + gapOf(b);
      b.kids.forEach((c, i) => { boxes.get(c.id).oy = st.offs[i] + shift; });
      return own.concat(st.acc.map(r => ({ u0: r.u0 + du, u1: r.u1 + du, y0: r.y0 + shift, y1: r.y1 + shift })));
    };
    const ext = rs => [Math.min(...rs.map(r => r.y0)), Math.max(...rs.map(r => r.y1))];

    const place = (kids, pb, dir) => {
      const gap = gapOf(pb);
      kids.forEach(c => {
        const b = boxes.get(c.id);
        b.dir = dir;
        b.x = dir > 0 ? pb.x + pb.w + gap : pb.x - gap - b.w;
        b.y = pb.y + b.oy;
        // 手動拖過的節點，位置以上一層節點的中心為準，原本的空位保留，其他節點才不會跳動。
        if (c.pos) {
          b.x = pb.x + pb.w / 2 + c.pos.x - b.w / 2;
          b.y = pb.y + pb.h / 2 + c.pos.y - b.h / 2;
          b.dir = c.pos.x < 0 ? -1 : 1;
        }
        place(b.kids, b, b.dir);
      });
    };
    const right = b => map.layout === 'right' ? b.kids : b.kids.filter(k => k.side !== 'L');
    const left = b => map.layout === 'right' ? [] : b.kids.filter(k => k.side === 'L');
    // 中心主題兩側各自疊放，傳回整個中心主題（含兩側分支）相對於它上緣的上下範圍。
    // 同時傳回整個中心主題的輪廓，x 以中心主題的中線為 0。
    const sideShape = rb => {
      let lo = 0, hi = rb.h;
      const rects = [{ x0: -rb.w / 2, x1: rb.w / 2, y0: 0, y1: rb.h }], du = rb.w / 2 + gapOf(rb);
      [[right(rb), 1], [left(rb), -1]].forEach(([kids, dir]) => {
        if (!kids.length) return;
        const st = stack(kids), lastB = boxes.get(kids[kids.length - 1].id);
        const [t0, t1] = ext(st.acc);
        const top = loose ? t0 : st.offs[0], bottom = loose ? t1 : st.offs[st.offs.length - 1] + lastB.h;
        const shift = rb.h / 2 - (top + bottom) / 2;
        kids.forEach((c, i) => { boxes.get(c.id).oy = st.offs[i] + shift; });
        lo = Math.min(lo, t0 + shift); hi = Math.max(hi, t1 + shift);
        st.acc.forEach(r => rects.push(dir > 0 ? { x0: du + r.u0, x1: du + r.u1, y0: r.y0 + shift, y1: r.y1 + shift }
          : { x0: -du - r.u1, x1: -du - r.u0, y0: r.y0 + shift, y1: r.y1 + shift }));
      });
      return [lo, hi, rects];
    };
    const spread = rb => { place(right(rb), rb, 1); place(left(rb), rb, -1); };
    if (map.multi) {
      // 各個中心主題由上往下排，彼此的分支不重疊。手動拖過的以容器位置 (0, 0) 為原點。
      // 緊湊排列時，下一個中心主題可以嵌進上一個中心主題兩側分支的空隙，只要實際方框不重疊。
      let y = 0;
      const placed = [];
      map.root.children.forEach(c => {
        const rb = boxes.get(c.id), [lo, hi, rects] = sideShape(rb);
        let top = y - lo;
        if (!loose && placed.length) {
          top = -Infinity;
          placed.forEach(a => rects.forEach(r => {
            if (a.x0 < r.x1 + SIDE_GAP && r.x0 < a.x1 + SIDE_GAP) top = Math.max(top, a.y1 + ROOT_GAP / 2 - r.y0);
          }));
          if (top === -Infinity) top = y - lo;
        }
        rb.dir = 1;
        rb.x = -rb.w / 2;
        rb.y = top;
        rects.forEach(r => placed.push({ x0: r.x0, x1: r.x1, y0: r.y0 + top, y1: r.y1 + top }));
        if (c.pos) { rb.x = c.pos.x - rb.w / 2; rb.y = c.pos.y - rb.h / 2; }
        spread(rb);
        y = Math.max(y, top + hi + ROOT_GAP);
      });
    } else {
      const rb = boxes.get(map.root.id);
      sideShape(rb);
      rb.x = -rb.w / 2; rb.y = -rb.h / 2; rb.dir = 1;
      spread(rb);
    }

    const bounds = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
    boxes.forEach(b => {
      if (b.depth < 0) return;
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
  // 子節點靠上一層那一端（連線接進來的地方）的小圓圈，拖曳它可以把節點改接到其他節點下面。
  function handlePos(b) {
    return { x: b.dir > 0 ? b.x : b.x + b.w, y: anchorY(b), r: 6 };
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
    const color = b.depth < 2 ? ink : '#55606E', x0 = b.x + b.s.padX;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    let y = noteTop(b) + 3;
    // 只畫在備註範圍內：表格比設定的寬度還寬時，超出的部分不顯示。
    ctx.save();
    ctx.beginPath();
    ctx.rect(x0 - 2, y - 3, b.noteW + 4, b.noteH);
    ctx.clip();
    b.noteLines.forEach(l => {
      const mid = y + l.h / 2;
      ctx.save();
      if (l.more) ctx.globalAlpha *= 0.7;
      if (l.rule) {
        ctx.strokeStyle = color; ctx.globalAlpha *= 0.4; ctx.lineWidth = 1;
        ctx.beginPath(); ctx.moveTo(x0, mid); ctx.lineTo(x0 + b.noteW, mid); ctx.stroke();
      }
      if (l.quote) { ctx.fillStyle = color; ctx.globalAlpha *= 0.45; ctx.fillRect(x0 + 1, y + 1, 2.5, l.h - 2); ctx.globalAlpha /= 0.45; ctx.globalAlpha *= 0.85; }
      if (l.table) {
        ctx.strokeStyle = color; ctx.lineWidth = 1;
        l.cols.forEach((c, k) => {
          const cx = x0 + c.x;
          if (l.header) { ctx.fillStyle = color; const a0 = ctx.globalAlpha; ctx.globalAlpha = a0 * 0.12; ctx.fillRect(cx, y, c.w, l.h); ctx.globalAlpha = a0; }
          const a1 = ctx.globalAlpha; ctx.globalAlpha = a1 * 0.4; ctx.strokeRect(cx + 0.5, y + 0.5, c.w, l.h); ctx.globalAlpha = a1;
          l.cells[k].forEach((cl, j) => cl.runs.forEach(r => { ctx.fillStyle = color; ctx.font = noteFont(r.st); ctx.fillText(r.t, cx + CELL_PAD + r.x, y + 2 + (j + 0.5) * NOTE_LINE); }));
        });
      }
      if (l.bullet) { ctx.fillStyle = color; ctx.font = noteFont({}); ctx.textAlign = 'right'; ctx.fillText(l.bullet, x0 + l.indent - 4, mid); ctx.textAlign = 'left'; }
      l.runs.forEach(r => {
        const x = x0 + l.indent + r.x;
        if (r.st.code) { ctx.fillStyle = color; const a = ctx.globalAlpha; ctx.globalAlpha = a * 0.12; ctx.fillRect(x - 1, mid - 7.5, r.w + 2, 15); ctx.globalAlpha = a; }
        ctx.fillStyle = color;
        ctx.font = noteFont(r.st);
        ctx.fillText(r.t, x, mid);
        if (r.st.u || r.st.s) {
          ctx.strokeStyle = color; ctx.lineWidth = 1;
          ctx.beginPath();
          const ly = r.st.u ? mid + 7 : mid + 0.5;
          ctx.moveTo(x, ly); ctx.lineTo(x + r.w, ly); ctx.stroke();
        }
      });
      ctx.restore();
      y += l.h;
    });
    ctx.restore();
  }
  // 拖曳調整備註顯示範圍的控制點，在備註區下緣中央。
  // 控制點在備註範圍的右下角：左右拖改寬度，上下拖改顯示行數。
  const noteGrip = b => ({ x: b.x + b.s.padX + b.noteW + 3, y: noteTop(b) + b.noteH + Math.min(4, b.s.padY / 2), w: 10, h: 10 });
  // 拖到備註區的某個高度時，應該顯示幾行（至少 1 行，最多全部）。
  function noteRowsAt(b, dy) {
    let y = 3, rows = 0;
    for (const l of b.noteAll) { if (y + l.h / 2 > dy) break; y += l.h; rows++; }
    return Math.max(1, Math.min(b.noteAll.length, rows));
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

  // 第 i 個圖示的位置：像手機 App 圖示上的通知圓點，圓心落在方塊左上角附近，往左上凸出方塊外；多個時往右排。
  // s 是放大倍數：畫面縮小時編輯器傳入 1/縮放比例，讓圖示在螢幕上維持原本大小。
  const iconPos = (b, i, s = 1) => ({ x: b.x + 2 + i * ICON_STEP * s, y: b.y + 2, r: 9 * s });

  // 圓形色塊加白色符號，全部用線條畫，不依賴字型裡有沒有這個符號。
  function drawIcon(ctx, id, x, y, r) {
    const icon = ICONS.find(i => i.id === id);
    if (!icon) return;
    const k = r / 8;
    ctx.save();
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fillStyle = icon.color;
    ctx.fill();
    ctx.fillStyle = ctx.strokeStyle = '#FFFFFF';
    ctx.lineWidth = 1.5 * r / 8;   // 白色外框，節點底色和圖示同色系時仍分得出來
    ctx.stroke();
    ctx.lineCap = ctx.lineJoin = 'round';
    ctx.beginPath();
    if (id === 'star') {
      for (let i = 0; i < 10; i++) {
        const a = -Math.PI / 2 + i * Math.PI / 5, rr = (i % 2 ? 2.4 : 5.6) * k;
        ctx.lineTo(x + rr * Math.cos(a), y + rr * Math.sin(a) + 0.4 * k);
      }
      ctx.closePath();
      ctx.fill();
    } else if (id === 'important') {
      ctx.lineWidth = 2.2 * k;
      ctx.moveTo(x, y - 4.5 * k); ctx.lineTo(x, y + 1 * k);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(x, y + 4.2 * k, 1.3 * k, 0, Math.PI * 2);
      ctx.fill();
    } else if (id === 'question') {
      ctx.lineWidth = 2.1 * k;
      ctx.arc(x, y - 2.2 * k, 2.6 * k, Math.PI * 1.1, Math.PI * 0.42);
      ctx.lineTo(x, y + 1.6 * k);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(x, y + 4.6 * k, 1.25 * k, 0, Math.PI * 2);
      ctx.fill();
    } else if (id === 'todo') {
      ctx.lineWidth = 2 * k;
      ctx.moveTo(x - 3.6 * k, y + 0.2 * k); ctx.lineTo(x - 1 * k, y + 2.8 * k); ctx.lineTo(x + 4 * k, y - 2.8 * k);
      ctx.stroke();
    }
    ctx.restore();
  }
  function drawIcons(ctx, b, s) {
    b.node.icons.forEach((id, i) => { const p = iconPos(b, i, s); drawIcon(ctx, id, p.x, p.y, p.r); });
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
  // 換成另一張心智圖時，丟掉用不到的圖片，避免同一個視窗裡開過的圖片一直留在記憶體。
  function forgetPictures(map) {
    const keep = new Set();
    walk(map.root, n => imagesOf(n).forEach(im => keep.add(im.src)));
    [...pictures.keys()].forEach(src => { if (!keep.has(src)) pictures.delete(src); });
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
      if (!b.parent || b.depth < 1) return;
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
      if (b.depth < 0) return;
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
      imageRects(b).forEach(r => {
        const p = picture(r.im.src);
        if (p.ready) ctx.drawImage(p.el, r.x, r.y, r.w, r.h);
        else { ctx.fillStyle = '#E4E9EF'; ctx.fillRect(r.x, r.y, r.w, r.h); }
        // 選取時在右下角顯示調整大小的控制點（只在編輯器畫，不會出現在頁面圖片上）。
        if (opt.selected === b.node.id) {
          if (opt.pic === r.i) {   // 單獨選取的圖片加框：深色外框加白色內框，在任何分支顏色上都看得到
            ctx.strokeStyle = '#1B2430';
            ctx.lineWidth = 5;
            ctx.strokeRect(r.x - 2.5, r.y - 2.5, r.w + 5, r.h + 5);
            ctx.strokeStyle = '#FFFFFF';
            ctx.lineWidth = 2;
            ctx.strokeRect(r.x - 2.5, r.y - 2.5, r.w + 5, r.h + 5);
          }
          const q = imageGrip(r);
          ctx.fillStyle = '#FFFFFF';
          ctx.strokeStyle = '#2F6FDE';
          ctx.lineWidth = 1.5;
          ctx.fillRect(q.x - q.r, q.y - q.r, q.r * 2, q.r * 2);
          ctx.strokeRect(q.x - q.r, q.y - q.r, q.r * 2, q.r * 2);
        }
      });
      if (b.node.link) drawLink(ctx, b, ink);
      if (b.noteIcon) drawNote(ctx, b, ink);
      if (b.noteH) drawNoteText(ctx, b, ink);
      // 選取時在備註區下緣顯示拖曳控制點，可調整顯示幾行（只在編輯器畫）。
      if (b.noteH && opt.selected === b.node.id) {
        const g = noteGrip(b);
        ctx.fillStyle = '#FFFFFF';
        ctx.strokeStyle = '#2F6FDE';
        ctx.lineWidth = 1.5;
        roundRect(ctx, g.x - g.w / 2, g.y - g.h / 2, g.w, g.h, 2);
        ctx.fill();
        ctx.stroke();
      }
      if (b.node.task) drawTask(ctx, b, ink);
      if (b.node.icons && b.node.icons.length) drawIcons(ctx, b, opt.iconScale || 1);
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
      // 前端的連接圓圈：滑鼠移上去、選取或拖曳時出現。
      if (b.depth > 0 && (opt.hover === b.node.id || opt.selected === b.node.id || opt.handle === b.node.id)) {
        const t = handlePos(b);
        ctx.beginPath();
        ctx.arc(t.x, t.y, t.r, 0, Math.PI * 2);
        ctx.fillStyle = '#FFFFFF';
        ctx.fill();
        ctx.strokeStyle = b.color;
        ctx.lineWidth = 2;
        ctx.stroke();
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
    walk(map.root, n => imagesOf(n).forEach(im => waits.push(picture(im.src).done)));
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
    cv.width = cv.height = 0;   // 大型心智圖的畫布可達數百 MB，用完立即釋放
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
    THEMES, themeOf, applyTheme, ALT_PREFIX, node, newMap, normalize, serialize, signature, sameSignature, walk, centers, isCenter, outlineOf, parseOutline, toOutline, mapFromTops,
    toAlt, fromAlt, layout, draw, togglePos, handlePos, linkPos, notePos, noteTop, taskPos, anchorY, cleanTags, fontOf, inkOn, safeLink, safeImage, clone, forgetPictures,
    MAX_IMAGES, IMAGE_SHOW, imagesOf, setImages, imageRects, imageGrip, noteGrip, noteRowsAt, noteLayout, drawNoteText, NOTE_LINES,
    ICONS, cleanIcons, iconNames, iconPos, drawIcon, youtubeId,
    set onPicture(fn) { onPicture = fn; }, embed, extract, b64ToBytes, bytesToB64, readImage, exportImage
  };
})(window);
