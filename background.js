chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!message || !['EBYSX_INSPECT_EDITOR','EBYSX_INSERT_RICHEDIT'].includes(message.type)) return;
  if (!sender.tab || sender.tab.id == null) {
    sendResponse({ ok: false, error: 'Sekme bilgisi alınamadı' });
    return;
  }
  chrome.scripting.executeScript({
    target: { tabId: sender.tab.id, frameIds: [sender.frameId || 0] },
    world: 'MAIN',
    func: async (action, plain) => {
      const safe = fn => { try { return fn(); } catch (e) { return '[hata: ' + String(e).slice(0,120) + ']'; } };
      const names = obj => safe(() => Object.getOwnPropertyNames(obj || {}).slice(0,100));
      const protoNames = obj => safe(() => {
        const out = []; let p = Object.getPrototypeOf(obj);
        while (p && out.length < 6) { out.push(p.constructor && p.constructor.name || '(anonim)'); p = Object.getPrototypeOf(p); }
        return out;
      });
      const summarize = value => {
        if (value == null) return String(value);
        const t = typeof value;
        if (t !== 'object' && t !== 'function') return t + ':' + String(value).slice(0,70);
        return t + ':' + ((value.constructor && value.constructor.name) || '') +
          ' keys=[' + names(value).slice(0,35).join(',') + ']';
      };
      const inspectNode = el => {
        const own = names(el);
        const interesting = {};
        for (const k of own) {
          if (!/ng|editor|rich|dxre|instance|control|component|view|document|command|model|service/i.test(k)) continue;
          interesting[k] = summarize(safe(() => el[k]));
        }
        const ctx = safe(() => el.__ngContext__);
        const ctxInfo = Array.isArray(ctx) ? {
          length:ctx.length,
          slots:ctx.slice(0,35).map((v,i)=>i+':'+summarize(v))
        } : summarize(ctx);
        let ngComponent = null;
        if (window.ng && typeof window.ng.getComponent === 'function')
          ngComponent = safe(() => {
            const c = window.ng.getComponent(el);
            return c ? {constructor:c.constructor && c.constructor.name,keys:names(c),proto:protoNames(c),
              interesting:Object.fromEntries(names(c).filter(k=>/editor|rich|dxre|instance|control|component|view|document|command/i.test(k)).slice(0,50).map(k=>[k,summarize(safe(()=>c[k]))]))} : null;
          });
        return {tag:el.tagName,id:el.id,cls:typeof el.className==='string'?el.className.slice(0,100):'',
          ownKeys:own.slice(0,100),proto:protoNames(el),interesting,ngContext:ctxInfo,ngComponent};
      };
      const describeNamespace = obj => {
        if (!obj) return null;
        return names(obj).map(k => {
          const v = safe(() => obj[k]);
          return {
            name:k,
            type:typeof v,
            summary:summarize(v),
            prototype:typeof v === 'function' ? protoNames(v.prototype) : protoNames(v),
            members:(typeof v === 'object' || typeof v === 'function') && v !== null ? names(v).slice(0,70) : []
          };
        }).slice(0,100);
      };
      const rich = safe(() => window.DevExpress && window.DevExpress.RichEdit);
      const resources = safe(() => performance.getEntriesByType('resource')
        .map(x=>x.name).filter(x=>/rich.?edit|devexpress|dxre|editor/i.test(x)).slice(-60));
      const richClass = safe(() => window.DevExpress && window.DevExpress.RichEdit && window.DevExpress.RichEdit.RichEdit);
      const prototypeChain = obj => safe(() => {
        const out=[]; let p=obj;
        while(p && out.length<8) {
          out.push({name:p.constructor && p.constructor.name || '(anonim)',
            methods:Object.getOwnPropertyNames(p).filter(k=>typeof p[k]==='function').slice(0,120)});
          p=Object.getPrototypeOf(p);
        }
        return out;
      });
      const frameInfo = [...document.querySelectorAll('iframe')].map((fr,i)=>({
        i,src:fr.getAttribute('src'),cls:fr.className,
        rect:(()=>{const r=fr.getBoundingClientRect();return [Math.round(r.width),Math.round(r.height)]})(),
        name:fr.name,title:fr.title
      }));
      const appScripts = performance.getEntriesByType('resource')
        .map(x=>x.name).filter(x=>/\.js(?:[?#]|$)/i.test(x)).slice(-160);
      // Angular bileşen bağlamlarından DevExpress RichEdit kontrolünü salt-okunur keşfet.
      const richCandidates = [];
      const richObjects = [];
      const seenObjects = new WeakSet();
      const queue = [];
      for (const el of [...document.querySelectorAll('editor-giden-evrak-v2,.dxreControl,.dxreView,.dxrePages,.dxreInputTarget')].slice(0,20)) {
        queue.push({ value: safe(() => el.__ngContext__), path: el.tagName + (el.id ? '#' + el.id : '') + '.' + (typeof el.className === 'string' ? el.className.split(' ')[0] : '') + '.__ngContext__', depth: 0 });
        for (const key of Object.getOwnPropertyNames(el).filter(k => /component|editor|rich|control|instance|view/i.test(k)).slice(0,30)) {
          queue.push({ value: safe(() => el[key]), path: el.tagName + '.' + key, depth: 0 });
        }
      }
      while (queue.length && seenObjects.size < 8000) {
        const item = queue.shift(), value = item.value;
        if (!value || (typeof value !== 'object' && typeof value !== 'function') || seenObjects.has(value) || item.depth > 9) continue;
        seenObjects.add(value);
        const cmds = safe(() => value.commands);
        const insert = safe(() => cmds && cmds.insertText);
        const insertHtml = safe(() => cmds && cmds.insertHtml);
        if (insert && typeof insert.execute === 'function' || insertHtml && typeof insertHtml.execute === 'function') {
          richObjects.push(value);
          richCandidates.push({
            path: item.path, constructor: safe(() => value.constructor && value.constructor.name),
            name: safe(() => value.name || value.namePrefix || (value.GetName && value.GetName())),
            hasInsertText: !!(insert && typeof insert.execute === 'function'),
            hasInsertHtml: !!(insertHtml && typeof insertHtml.execute === 'function'),
            hasFocus: typeof safe(() => value.Focus) === 'function',
            keys: names(value).slice(0,80),
            commandKeys: names(cmds).slice(0,100),
            document: summarize(safe(() => value.document)),
            selection: summarize(safe(() => value.selection))
          });
        }
        if (item.depth === 5) continue;
        const keys = names(value).filter(k => /^(?:0|[1-9]\d*)$/.test(k) || /editor|rich|dxre|control|instance|component|view|document|command|service|selection|model|widget|_.*|.*Editor.*/i.test(k)).slice(0,100);
        for (const key of keys) {
          const child = safe(() => value[key]);
          if (child && (typeof child === 'object' || typeof child === 'function'))
            queue.push({ value: child, path: item.path + '.' + key, depth: item.depth + 1 });
        }
      }
      if (action === 'insert') {
        const expected = 'İlgi sayılı dilekçe ile';
        const attempts = [];
        for (const ed of richObjects) {
          try {
            const doc = ed.document;
            const subs = [doc && doc.mainSubDocument, doc && doc.activeSubDocument, doc].filter(Boolean);
            let found = null;
            for (const sub of subs) {
              for (const getter of ['getText', 'GetText']) {
                if (typeof sub[getter] !== 'function') continue;
                try {
                  const value = sub[getter]();
                  if (typeof value === 'string') { found = { sub, value }; break; }
                } catch (_) {}
              }
              if (found) break;
            }
            if (!found) { attempts.push('Belge metni okunamadı: ' + (ed.constructor && ed.constructor.name)); continue; }
            const match = /\[\s*\]/.exec(found.value);
            if (!match) { attempts.push('Belgede [ ] yer tutucusu bulunamadı; metin uzunluğu=' + found.value.length); continue; }
            const selection = ed.selection;
            if (!selection || typeof selection.setSelection !== 'function') {
              attempts.push('Seçim API bulunamadı'); continue;
            }
            const Interval = (window.DevExpress && window.DevExpress.RichEdit && window.DevExpress.RichEdit.Interval) || window.ASPx && window.ASPx.Interval;
            const range = Interval ? new Interval(match.index, match[0].length) : { start: match.index, length: match[0].length };
            selection.setSelection(range);
            const cmd = ed.commands && ed.commands.insertText;
            if (!cmd || typeof cmd.execute !== 'function') { attempts.push('insertText komutu bulunamadı'); continue; }
            const executed = cmd.execute(plain);
            await new Promise(resolve => setTimeout(resolve, 300));
            const checkSubs = [doc && doc.mainSubDocument, doc && doc.activeSubDocument, doc].filter(Boolean);
            let after = '';
            for (const sub of checkSubs) {
              for (const getter of ['getText', 'GetText']) {
                try { if (typeof sub[getter] === 'function') { const v = sub[getter](); if (typeof v === 'string' && v.length > after.length) after = v; } } catch (_) {}
              }
            }
            const ok = after.includes(expected);
            return { inserted: ok, method: 'DevExpress selection.setSelection + commands.insertText', executed,
              index: match.index, placeholder: match[0], documentVerified: after.includes(expected),
              message: ok ? 'Metin DevExpress belge API komutuyla eklendi.' : 'Komut çağrıldı ancak belge metninde doğrulanamadı.',
              attempts };
          } catch (e) { attempts.push('Aday hata: ' + String(e).slice(0,160)); }
        }
        return { inserted: false, message: 'DevExpress RichEdit nesnesi veya [ ] aralığı bulunamadı.', candidates: richCandidates.length, attempts };
      }
      // EBYS bundle'larından RichEdit'in gerçek başlatma ve instance erişim kodunu bul.
      const bundleFindings = [];
      const bundleUrls = appScripts.filter(u => {
        try { return new URL(u, location.href).origin === location.origin; } catch (_) { return false; }
      }).slice(-100);
      await Promise.all(bundleUrls.map(async url => {
        try {
          const response = await fetch(url, { credentials: 'same-origin' });
          if (!response.ok) return;
          const source = await response.text();
          if (!/RichEdit|dxreControl|dxreInputTarget|create\w*Rich|rich.?edit/i.test(source)) return;
          const patterns = [/new [\w$.]*RichEdit[\w$.]*/g, /[\w$.]*RichEdit[\w$.]*\s*\(/g,
            /dxreControl/g, /dxreInputTarget/g, /insertText/g, /create\w*Rich\w*/gi];
          for (const re of patterns) {
            let m, count = 0;
            while ((m = re.exec(source)) && count++ < 8) {
              const start = Math.max(0, m.index - 260), end = Math.min(source.length, m.index + 520);
              bundleFindings.push({ file: url.split('/').pop(), match: m[0], snippet: source.slice(start,end) });
              if (bundleFindings.length >= 70) return;
            }
          }
        } catch (_) {}
      }));
      const result = {
        href: location.href,
        richEditPrototype: prototypeChain(richClass && richClass.prototype),
        richEditStatic: names(richClass),
        appScripts,
        bundleFindings,
        frames:frameInfo,
        globals: {
          ng: summarize(window.ng),
          DevExpress: summarize(window.DevExpress),
          ASPxClientControl: summarize(window.ASPxClientControl),
          customEditor: summarize(customElements.get('editor-giden-evrak-v2'))
        },
        richEditNamespace: describeNamespace(rich),
        richEditStaticMembers: safe(() => rich && rich.RichEdit ? names(rich.RichEdit) : []),
        resources,
        scripts: [...document.scripts].map(s=>s.src).filter(Boolean).filter(s=>/rich|edit|dxre|devexpress/i.test(s)).slice(0,40),
        nodes: [...document.querySelectorAll('editor-giden-evrak-v2,.dxreControl,.dxreView,.dxrePages,.dxreInputTarget')].slice(0,12).map(inspectNode),
        richCandidates,
        customElementNames: (() => { const ctor = customElements.get('editor-giden-evrak-v2'); return ctor ? [{name:'editor-giden-evrak-v2',proto:protoNames(ctor.prototype),keys:names(ctor.prototype)}] : []; })()
      };
      return result;
    },
    args: [message.type === 'EBYSX_INSERT_RICHEDIT' ? 'insert' : 'inspect', message.plain || '']
  }).then(results => sendResponse({ ok: true, result: results && results[0] ? results[0].result : null }))
    .catch(error => sendResponse({ ok: false, error: error && error.message ? error.message : String(error) }));
  return true;
});
