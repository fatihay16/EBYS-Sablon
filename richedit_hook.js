// MAIN world, document_start. DevExpress RichEdit public sınıfının prototip metotlarına
// "this" yakalayıcı takar. Uygulama kendi richEdit örneği üzerinde herhangi bir metot
// (focus, beginUpdate, endUpdate, executeCommand...) çağırdığında örnek burada toplanır.
(() => {
  if (window.__ebysxHookInstalled) return;
  window.__ebysxHookInstalled = true;
  window.__ebysxRichEdits = window.__ebysxRichEdits || [];
  const seen = new WeakSet();
  const grab = self => {
    try {
      if (self && typeof self === 'object' && !seen.has(self) && self.document && typeof self.beginUpdate === 'function') {
        seen.add(self); window.__ebysxRichEdits.push(self);
      }
    } catch (_) {}
  };
  function install() {
    const cls = window.DevExpress && window.DevExpress.RichEdit && window.DevExpress.RichEdit.RichEdit;
    const proto = cls && cls.prototype;
    if (!proto || proto.__ebysxWrapped) return !!proto;
    Object.defineProperty(proto, '__ebysxWrapped', { value: true });
    for (const name of Object.getOwnPropertyNames(proto)) {
      if (name === 'constructor') continue;
      const d = Object.getOwnPropertyDescriptor(proto, name);
      if (!d || typeof d.value !== 'function') continue;
      const orig = d.value;
      Object.defineProperty(proto, name, { ...d, value: function () { grab(this); return orig.apply(this, arguments); } });
    }
    return true;
  }
  if (!install()) {
    const t = setInterval(() => { if (install()) clearInterval(t); }, 1000);
    setTimeout(() => clearInterval(t), 120000);
  }
})();

// ---- Ağ yanıtı yakalayıcı (MAIN world): JSON yanıtlarını bellekte tutar, içinde değer arar. ----
(() => {
  if (window.__ebysxNetInstalled) return;
  window.__ebysxNetInstalled = true;
  try { document.documentElement.setAttribute('data-ebysx-net', 'v2.6'); } catch (_) {}
  const buf = [], MAX = 80, MAXLEN = 600000;
  const keep = (url, method, text, req) => {
    try {
      if (typeof text !== 'string' || !text || text.length > MAXLEN) return;
      const c = text.trimStart()[0];
      if (c !== '{' && c !== '[') return;
      buf.push({ t: Date.now(), url: String(url || '').slice(0, 300), method: String(method || 'GET'), req: req == null ? '' : String(req).slice(0, 300), text });
      while (buf.length > MAX) buf.shift();
    } catch (_) {}
  };
  const of = window.fetch;
  if (typeof of === 'function') {
    window.fetch = function (input, init) {
      const p = of.apply(this, arguments);
      try {
        const url = typeof input === 'string' ? input : (input && input.url);
        const method = (init && init.method) || (input && input.method) || 'GET';
        p.then(r => { try { r.clone().text().then(tx => keep(url, method, tx, init && init.body)).catch(() => {}); } catch (_) {} }).catch(() => {});
      } catch (_) {}
      return p;
    };
  }
  const XO = XMLHttpRequest.prototype.open, XS = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.open = function (m, u) { try { this.__ebx = { m, u }; } catch (_) {} return XO.apply(this, arguments); };
  XMLHttpRequest.prototype.send = function (b) {
    try {
      this.addEventListener('loadend', () => {
        try {
          const x = this.__ebx || {}, rt = this.responseType;
          if (rt === '' || rt === 'text') keep(x.u, x.m, this.responseText, b);
          else if (rt === 'json' && this.response) keep(x.u, x.m, JSON.stringify(this.response), b);
        } catch (_) {}
      });
    } catch (_) {}
    return XS.apply(this, arguments);
  };
  const short = v => String(v).slice(0, 40);
  function walk(node, path, needle, out, depth) {
    if (out.length >= 6 || depth > 12 || node == null) return;
    if (typeof node === 'object') {
      for (const k of Object.keys(node)) {
        const v = node[k];
        if (v !== null && typeof v !== 'object' && String(v).trim() === needle) {
          const sib = {};
          for (const kk of Object.keys(node).slice(0, 18)) { const vv = node[kk]; if (vv === null || typeof vv !== 'object') sib[kk] = short(vv); }
          out.push({ path: path + '.' + k, komsu: sib });
        } else if (v && typeof v === 'object') walk(v, path + '.' + k, needle, out, depth + 1);
      }
    }
  }
  function search(needle) {
    const res = [];
    for (let i = buf.length - 1; i >= 0; i--) {
      const e = buf[i];
      if (!e.text.includes(needle)) continue;
      let j; try { j = JSON.parse(e.text); } catch (_) { continue; }
      const hits = []; walk(j, '$', needle, hits, 0);
      if (hits.length) res.push({ url: e.url, method: e.method, req: e.req, hits });
      if (res.length >= 5) break;
    }
    return res;
  }
  // DOM olayı kanalı: izole dünyadaki content.js ile postMessage'a bağımlı olmadan konuşur.
  document.addEventListener('ebysx-net-find', () => {
    const el = document.documentElement;
    let out = { bufLen: buf.length, result: [] };
    try {
      const q = JSON.parse(el.getAttribute('data-ebysx-net-q') || '{}');
      if (q.kind === 'gelen') {
        // GelenEvrakDetayGetir yanıtlarından evrak no / tarih listesi (EBYS'nin kendi aldığı veri).
        out.gelen = [];
        for (const e of buf) {
          if (!/GelenEvrakDetayGetir/i.test(e.url)) continue;
          try {
            const ev = JSON.parse(e.text).Result.Evrak;
            if (ev && ev.EvrakNo != null) out.gelen.push({ no: String(ev.EvrakNo), tarih: String(ev.EvrakTarihi || '').slice(0, 10), konu: String(ev.Konu || '').slice(0, 50) });
          } catch (_) {}
        }
      } else out.result = search(String(q.needle || ''));
      out.urls = buf.slice(-8).map(e => e.method + ' ' + e.url.slice(0, 110));
    } catch (err) { out.err = String(err && err.message || err); }
    try { el.setAttribute('data-ebysx-net-r', JSON.stringify(out)); } catch (_) {}
  });
  window.addEventListener('message', ev => {
    const m = ev.data;
    if (!m || typeof m !== 'object' || m.__ebysxNet !== 'find') return;
    for (let i = 0; i < window.frames.length; i++) { try { window.frames[i].postMessage(m, '*'); } catch (_) {} }
    let result = [];
    try { result = search(String(m.needle)); } catch (_) {}
    try { window.top.postMessage({ __ebysxNetR: true, id: m.id, frame: location.href.slice(0, 100), bufLen: buf.length, result }, '*'); } catch (_) {}
  });
})();
