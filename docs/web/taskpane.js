// OneNote 網頁版的側邊面板：開啟編輯器，並負責讀寫頁面。
(function () {
  'use strict';
  const C = window.MindCore;
  const buttons = [...document.querySelectorAll('button[data-mode]')];
  let dialog = null;

  function status(text, isError) {
    const el = document.getElementById('status');
    el.textContent = text || '';
    el.classList.toggle('error', !!isError);
  }

  const run = fn => OneNote.run(fn);

  // ---- 讀取頁面 ----

  // 逐層載入段落，傳回含縮排層級的清單。
  async function readParagraphs(ctx, collection, depth, out) {
    collection.load('items/id,items/type');
    await ctx.sync();
    for (const p of collection.items) {
      if (p.type === 'RichText') p.richText.load('text');
      if (p.type === 'Image') p.image.load('id,description');
    }
    await ctx.sync();
    for (const p of collection.items) {
      const text = p.type === 'RichText' ? p.richText.text.replace(/\s*[\r\n\v]+\s*/g, ' ⏎ ').trim() : '';
      out.push({ p, depth, text });
      await readParagraphs(ctx, p.paragraphs, text ? depth + 1 : depth, out);
    }
    return out;
  }

  async function loadContents(ctx) {
    const page = ctx.application.getActivePage();
    page.load('title');
    page.contents.load('items/id,items/type,items/left,items/top');
    await ctx.sync();
    return { page, items: page.contents.items };
  }

  // 找出頁面上所有圖片，包含文字區塊內與直接放在頁面上的圖片。
  async function findImages(ctx) {
    const { page, items } = await loadContents(ctx);
    const found = [];
    for (const item of items) {
      if (item.type === 'Image') { item.image.load('id,description'); found.push({ image: item.image, content: item }); }
      if (item.type === 'Outline') {
        for (const e of await readParagraphs(ctx, item.outline.paragraphs, 0, [])) {
          if (e.p.type === 'Image') found.push({ image: e.p.image, paragraph: e.p });
        }
      }
    }
    await ctx.sync();
    return { page, found };
  }

  async function collect(mode) {
    return run(async ctx => {
      if (mode === 'edit') {
        const { page, found } = await findImages(ctx);
        const active = ctx.application.getActiveParagraphOrNull();
        active.load('id');
        const data = found.map(f => f.image.getBase64Image());
        await ctx.sync();
        const images = [];
        found.forEach((f, i) => {
          const map = C.readImage(data[i].value, f.image.description);
          if (map) images.push({
            id: f.image.id, map: C.serialize(map),
            selected: !!f.paragraph && !active.isNullObject && active.id === f.paragraph.id
          });
        });
        return { type: 'init', mode, title: page.title, images };
      }
      const { page, items } = await loadContents(ctx);
      const init = { type: 'init', mode, title: page.title, outline: '' };
      if (mode !== 'outline') return init;
      // 優先使用游標所在的文字區塊，沒有就讀整頁。
      const active = ctx.application.getActiveOutlineOrNull();
      active.load('id');
      await ctx.sync();
      const outlines = active.isNullObject ? items.filter(i => i.type === 'Outline').map(i => i.outline) : [active];
      const rows = [];
      for (const o of outlines) await readParagraphs(ctx, o.paragraphs, 0, rows);
      init.outline = rows.filter(r => r.text).map(r => '\t'.repeat(r.depth) + r.text).join('\n');
      if (!init.outline) init.note = '這一頁沒有可轉換的文字';
      return init;
    });
  }

  // 網頁版只列出目前分區的頁面。
  async function listPages(query) {
    return run(async ctx => {
      const section = ctx.application.getActiveSection();
      section.load('name');
      section.pages.load('items/id,items/title,items/clientUrl,items/webUrl');
      await ctx.sync();
      const q = query.toLowerCase();
      return section.pages.items.filter(p => p.title.toLowerCase().includes(q)).slice(0, 60)
        .map(p => ({ id: p.id, title: p.title || '未命名頁面', path: section.name, url: p.clientUrl || p.webUrl, web: p.webUrl }));
    });
  }

  // ---- 寫入頁面 ----

  async function write(id, map) {
    const img = await C.exportImage(map);
    await run(async ctx => {
      let image;
      if (id) {
        const old = (await findImages(ctx)).found.find(f => f.image.id === id);
        if (!old) throw new Error('頁面上找不到原本的心智圖，它可能已被刪除或搬走');
        if (old.paragraph) image = old.paragraph.insertImageAsSibling('After', img.png, img.width, img.height);
        else image = ctx.application.getActivePage().addOutline(old.content.left, old.content.top, '<p></p>').appendImage(img.png, img.width, img.height);
        image.description = img.alt;
        // 新圖片寫入成功後才刪除舊圖片，避免中途失敗時兩張都不見。
        await ctx.sync();
        (old.paragraph || old.content).delete();
        await ctx.sync();
        return;
      }
      const { page, items } = await loadContents(ctx);
      const active = ctx.application.getActiveOutlineOrNull();
      active.load('id');
      await ctx.sync();
      // 接在游標所在或最下方的文字區塊後面，避免蓋到筆記。
      const last = items.filter(i => i.type === 'Outline').sort((a, b) => b.top - a.top)[0];
      const outline = !active.isNullObject ? active : last ? last.outline : page.addOutline(40, 90, '<p></p>');
      image = outline.appendImage(img.png, img.width, img.height);
      image.description = img.alt;
      await ctx.sync();
    });
  }

  // ---- 編輯器對話方塊 ----

  function explain(err) {
    console.error(err);
    return '無法存取 OneNote 頁面：' + (err && err.message || err);
  }

  function busy(on) { buttons.forEach(b => { b.disabled = on; }); }

  async function open(mode) {
    busy(true);
    status('正在讀取頁面');
    let init;
    try { init = await collect(mode); } catch (err) { busy(false); status(explain(err), true); return; }
    const url = new URL('../editor/index.html?host=office', location.href).href;
    Office.context.ui.displayDialogAsync(url, { width: 90, height: 90, displayInIframe: true }, result => {
      if (result.status !== Office.AsyncResultStatus.Succeeded) {
        busy(false);
        status('無法開啟編輯器：' + result.error.message, true);
        return;
      }
      dialog = result.value;
      status('編輯器已開啟');
      const send = m => MindWire.splitSend(t => dialog.messageChild(t), m);
      const receive = MindWire.joiner(async m => {
        if (m.type === 'ready') send(init);
        if (m.type === 'pages') {
          let items = [];
          try { items = await listPages(m.query); } catch (err) { console.error(err); }
          send({ type: 'pages', seq: m.seq, items });
        }
        if (m.type !== 'save') return;
        try {
          await write(m.id, C.normalize(JSON.parse(m.map)));
          dialog.close();
          busy(false);
          status(m.id ? '心智圖已更新' : '心智圖已放進頁面');
        } catch (err) { send({ type: 'error', message: explain(err) }); }
      });
      dialog.addEventHandler(Office.EventType.DialogMessageReceived, a => receive(a.message));
      dialog.addEventHandler(Office.EventType.DialogEventReceived, () => { busy(false); status(''); });
    });
  }

  buttons.forEach(b => { b.onclick = () => open(b.dataset.mode); });
  Office.onReady(info => {
    if (info.host === Office.HostType.OneNote) busy(false);
    else status('請從 OneNote 網頁版開啟這個外掛', true);
  });
})();
