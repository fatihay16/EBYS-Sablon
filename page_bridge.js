(() => {
  const script = document.currentScript;
  const channel = script && script.dataset.channel;
  if (script) script.remove();
  if (!channel) return;
  function controls() {
    const out = [], seen = new Set();
    const add = x => { if (x && !seen.has(x)) { seen.add(x); out.push(x); } };
    try {
      const api = window.ASPxClientControl;
      const collection = api && api.GetControlCollection && api.GetControlCollection();
      if (collection && typeof collection.GetControls === 'function') {
        const list = collection.GetControls();
        if (list && typeof list.forEach === 'function') list.forEach(add);
      }
    } catch (_) {}
    for (const key of Object.keys(window)) {
      if (!/rich|edit|dxre/i.test(key)) continue;
      try {
        const value = window[key];
        if (value && typeof value === 'object' && (value.commands || value.document || value.selection)) add(value);
      } catch (_) {}
    }
    return out;
  }
  function describe(control, index) {
    let element = null, docText = '';
    try { if (typeof control.GetMainElement === 'function') element = control.GetMainElement(); } catch (_) {}
    try {
      const doc = control.document;
      const sub = doc && (doc.activeSubDocument || doc.mainSubDocument);
      if (sub && typeof sub.text === 'string') docText = sub.text;
    } catch (_) {}
    const commands = control.commands || {};
    return {
      index,
      name: control.name || control.namePrefix || (typeof control.GetName === 'function' ? control.GetName() : ''),
      element: element ? element.tagName + (element.id ? '#' + element.id : '') + (typeof element.className === 'string' ? '.' + element.className.split(' ')[0] : '') : '',
      hasInsertText: !!(commands.insertText && typeof commands.insertText.execute === 'function'),
      hasInsertHtml: !!(commands.insertHtml && typeof commands.insertHtml.execute === 'function'),
      hasFocus: typeof control.Focus === 'function',
      documentLength: docText.length,
      documentPreview: docText.slice(0, 180)
    };
  }
  window.addEventListener('message', event => {
    const data = event.data;
    if (event.source !== window || !data || data.__ebysxPageBridge !== channel || data.type !== 'inspect') return;
    const result = controls().map(describe);
    window.postMessage({ __ebysxPageBridge: channel, id: data.id, result }, '*');
  });
})();