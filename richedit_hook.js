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
