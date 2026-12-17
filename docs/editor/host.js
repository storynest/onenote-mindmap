// 編輯器與外層程式的連接：電腦版視窗、網頁版對話方塊，或單獨在瀏覽器開啟。
(function () {
  'use strict';
  const CHUNK = 16000;

  // 網頁版對話方塊的單則訊息長度有限，所以分段傳送。
  function splitSend(send, obj) {
    const text = JSON.stringify(obj);
    const id = Math.random().toString(36).slice(2);
    const total = Math.ceil(text.length / CHUNK);
    for (let i = 0; i < total; i++) send(JSON.stringify({ id, i, total, part: text.substr(i * CHUNK, CHUNK) }));
  }
  function joiner(handle) {
    const pending = {};
    return raw => {
      const m = JSON.parse(raw);
      const p = pending[m.id] || (pending[m.id] = { parts: [], got: 0 });
      if (p.parts[m.i] === undefined) { p.parts[m.i] = m.part; p.got++; }
      if (p.got === m.total) { delete pending[m.id]; handle(JSON.parse(p.parts.join(''))); }
    };
  }
  window.MindWire = { splitSend, joiner };

  let handler = () => {};
  const host = {
    kind: 'browser',
    send() {},
    start(fn) { handler = fn; fn({ type: 'init', mode: 'new', images: [] }); }
  };

  if (window.chrome && window.chrome.webview) {
    host.kind = 'desktop';
    host.send = m => window.chrome.webview.postMessage(JSON.stringify(m));
    host.start = fn => {
      handler = fn;
      window.chrome.webview.addEventListener('message', e => handler(e.data));
      host.send({ type: 'ready' });
    };
  } else if (new URLSearchParams(location.search).get('host') === 'office') {
    host.kind = 'office';
    host.send = m => splitSend(t => Office.context.ui.messageParent(t), m);
    host.start = fn => {
      handler = fn;
      const s = document.createElement('script');
      s.src = 'https://appsforoffice.microsoft.com/lib/1/hosted/office.js';
      s.onerror = () => fn({ type: 'error', message: '無法載入微軟的 Office 程式庫，請檢查網路連線' });
      s.onload = () => Office.onReady(() => {
        const receive = joiner(m => handler(m));
        Office.context.ui.addHandlerAsync(Office.EventType.DialogParentMessageReceived,
          a => receive(a.message), () => host.send({ type: 'ready' }));
      });
      document.head.appendChild(s);
    };
  }
  window.MindHost = host;
})();
