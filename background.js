chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!message || message.type !== 'EBYSX_INSPECT_EDITOR') return;
  if (!sender.tab || sender.tab.id == null) {
    sendResponse({ ok: false, error: 'Sekme bilgisi alınamadı' });
    return;
  }
  chrome.scripting.executeScript({
    target: { tabId: sender.tab.id, frameIds: [sender.frameId || 0] },
    world: 'MAIN',
    func: () => {
      const result = {
        href: location.href,
        hasASPxClientControl: !!window.ASPxClientControl,
        hasASPxClientRichEdit: typeof window.ASPxClientRichEdit,
        relevantGlobals: Object.keys(window).filter(k => /rich|edit|dxre/i.test(k)).slice(0, 80),
        controls: []
      };
      const add = (control, index) => {
        if (!control) return;
        let element = null, docText = '';
        try { if (typeof control.GetMainElement === 'function') element = control.GetMainElement(); } catch (_) {}
        try {
          const doc = control.document;
          const sub = doc && (doc.activeSubDocument || doc.mainSubDocument);
          if (sub && typeof sub.text === 'string') docText = sub.text;
        } catch (_) {}
        const commands = control.commands || {};
        result.controls.push({
          index,
          name: control.name || control.namePrefix || (typeof control.GetName === 'function' ? control.GetName() : ''),
          element: element ? element.tagName + (element.id ? '#' + element.id : '') : '',
          methods: ['Focus','GetText','SetText','GetHtml','SetHtml','InsertText','InsertHtml'].filter(k => typeof control[k] === 'function'),
          commands: Object.keys(commands).slice(0, 80),
          documentLength: docText.length,
          documentPreview: docText.slice(0, 160)
        });
      };
      try {
        const api = window.ASPxClientControl;
        const collection = api && api.GetControlCollection && api.GetControlCollection();
        if (collection && typeof collection.GetControls === 'function') {
          const list = collection.GetControls();
          if (list && typeof list.forEach === 'function') list.forEach(add);
        }
      } catch (e) { result.collectionError = String(e); }
      for (const key of result.relevantGlobals) {
        try {
          const value = window[key];
          if (value && typeof value === 'object' && (value.commands || value.document || value.selection))
            add(value, result.controls.length);
        } catch (_) {}
      }
      result.dxreElements = [...document.querySelectorAll('[class*=dxre],editor-giden-evrak-v2')].slice(0,30).map(e => ({
        tag:e.tagName,id:e.id,cls:typeof e.className==='string'?e.className.slice(0,100):''
      }));
      return result;
    }
  }).then(results => sendResponse({ ok: true, result: results && results[0] ? results[0].result : null }))
    .catch(error => sendResponse({ ok: false, error: error && error.message ? error.message : String(error) }));
  return true;
});