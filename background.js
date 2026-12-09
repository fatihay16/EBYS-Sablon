chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!message || !['EBYSX_INSPECT_EDITOR', 'EBYSX_INSERT_RICHEDIT'].includes(message.type)) return;
  if (!sender.tab || sender.tab.id == null) {
    sendResponse({ ok: false, error: 'Sekme bilgisi alınamadı' });
    return;
  }

  const isInsert = message.type === 'EBYSX_INSERT_RICHEDIT';
  const plainText = message.plain || '';

  chrome.scripting.executeScript({
    target: { tabId: sender.tab.id, allFrames: true },
    world: 'MAIN',
    func: async (action, plain) => {
      const safe = fn => { try { return fn(); } catch (e) { return '[hata: ' + String(e).slice(0, 120) + ']'; } };
      const names = obj => safe(() => Object.getOwnPropertyNames(obj || {}).slice(0, 120));
      const protoNames = obj => {
        const out = [];
        let p = safe(() => Object.getPrototypeOf(obj));
        let guard = 0;
        while (p && out.length < 7 && guard++ < 10) {
          out.push((p.constructor && p.constructor.name) || '(anonim)');
          p = safe(() => Object.getPrototypeOf(p));
        }
        return out;
      };
      const summarize = value => {
        if (value == null) return String(value);
        const t = typeof value;
        if (t !== 'object' && t !== 'function') return t + ':' + String(value).slice(0, 70);
        return t + ':' + ((value.constructor && value.constructor.name) || '') +
          ' keys=[' + names(value).slice(0, 35).join(',') + ']';
      };
      const inspectNode = el => {
        const ctx = safe(() => el.__ngContext__);
        const ctxInfo = Array.isArray(ctx) ? {
          length: ctx.length,
          slots: ctx.slice(0, 25).map((v, i) => i + ':' + summarize(v))
        } : summarize(ctx);
        return {
          tag: el.tagName,
          id: el.id || '',
          cls: typeof el.className === 'string' ? el.className.slice(0, 80) : '',
          ngContext: ctxInfo
        };
      };
      const describeNamespace = obj => {
        if (!obj) return null;
        return names(obj).map(k => {
          const v = safe(() => obj[k]);
          return {
            name: k,
            type: typeof v,
            summary: summarize(v),
            prototype: typeof v === 'function' ? protoNames(v.prototype) : protoNames(v),
            members: (typeof v === 'object' || typeof v === 'function') && v !== null ? names(v).slice(0, 70) : []
          };
        }).slice(0, 100);
      };
      const prototypeChain = obj => {
        const out = [];
        let p = obj;
        let guard = 0;
        while (p && out.length < 8 && guard++ < 10) {
          out.push({
            name: (p.constructor && p.constructor.name) || '(anonim)',
            methods: safe(() => Object.getOwnPropertyNames(p).filter(k => {
              try { return typeof p[k] === 'function'; } catch (_) { return false; }
            }).slice(0, 120)) || []
          });
          p = safe(() => Object.getPrototypeOf(p));
        }
        return out;
      };

      const isRichEditCandidate = val => {
        if (!val || (typeof val !== 'object' && typeof val !== 'function')) return false;
        const cmds = safe(() => val.commands);
        const hasCmdInsert = !!(cmds && (
          (cmds.insertText && typeof cmds.insertText.execute === 'function') ||
          (cmds.insertHtml && typeof cmds.insertHtml.execute === 'function')
        ));
        // DevExpress RichEdit'in gerçek public nesnesi (bundle'da constructor adı "gb")
        // setCommandEnabled değil getCommandState sunar. Eski koşul bu nesneyi kaçırıyordu.
        const hasExecuteCmd = typeof safe(() => val.executeCommand) === 'function' &&
          (typeof safe(() => val.setCommandEnabled) === 'function' ||
           typeof safe(() => val.getCommandState) === 'function');
        const hasRichEditLifecycle = typeof safe(() => val.beginUpdate) === 'function' &&
          typeof safe(() => val.endUpdate) === 'function' &&
          typeof safe(() => val.createDocumentProcessor) === 'function';
        const doc = safe(() => val.document);
        const sel = safe(() => val.selection);
        const hasDocInsert = !!(doc && (
          typeof doc.insertText === 'function' ||
          (doc.activeSubDocument && typeof doc.activeSubDocument.insertText === 'function') ||
          (doc.mainSubDocument && typeof doc.mainSubDocument.insertText === 'function')
        ));
        const hasSubDocs = !!(doc && (doc.subDocuments || doc.activeSubDocument || doc.mainSubDocument));
        return hasCmdInsert || hasExecuteCmd || (hasRichEditLifecycle && !!doc) ||
          (hasDocInsert && (hasSubDocs || !!sel));
      };

      const rich = safe(() => window.DevExpress && window.DevExpress.RichEdit);
      const richClass = safe(() => rich && rich.RichEdit);
      const resources = safe(() => performance.getEntriesByType('resource')
        .map(x => x.name).filter(x => /rich.?edit|devexpress|dxre|editor/i.test(x)).slice(-60));
      const appScripts = safe(() => performance.getEntriesByType('resource')
        .map(x => x.name).filter(x => /\.js(?:[?#]|$)/i.test(x)).slice(-160)) || [];

      const editorEls = [...document.querySelectorAll('editor-giden-evrak-v2,.dxreControl,.dxreView,.dxrePages,.dxreInputTarget')];
      const nodes = editorEls.slice(0, 12).map(inspectNode);

      const richCandidates = [];
      const richObjects = [];
      const seenObjects = new WeakSet();
      const queue = [];

      const seedEls = [...editorEls, ...document.querySelectorAll('app-root')].slice(0, 35);

      // Angular bileşen örneklerini doğrudan DOM düğümünden al.
      // Üretim derlemesinde __ngContext__ çoğu zaman LView dizisi değil sayısal kimliktir;
      // bu yüzden yalnızca __ngContext__ üzerinden nesne grafiği kurmak yeterli değildir.
      const addSeed = (value, path) => {
        if (value && (typeof value === 'object' || typeof value === 'function')) {
          queue.push({ value, path, depth: 0 });
        }
      };
      const angularDebug = safe(() => window.ng);
      for (const el of seedEls) {
        const label = el.tagName + (el.id ? '#' + el.id : '');
        for (const method of ['getComponent', 'getOwningComponent', 'getDirectives']) {
          try {
            if (angularDebug && typeof angularDebug[method] === 'function') {
              const got = angularDebug[method](el);
              if (Array.isArray(got)) got.forEach((v, i) => addSeed(v, label + '.ng.' + method + '[' + i + ']'));
              else addSeed(got, label + '.ng.' + method);
            }
          } catch (_) {}
        }
        // Angular Elements bileşenlerinde asıl örnek componentRef.instance altında bulunur.
        for (const key of ['ngElementStrategy', '_ngElementStrategy', '__ngElementStrategy',
          'componentRef', '_componentRef', '__componentRef', 'strategy']) {
          try {
            const v = el[key];
            addSeed(v, label + '.' + key);
            if (v) {
              addSeed(v.componentRef, label + '.' + key + '.componentRef');
              addSeed(v.componentRef && v.componentRef.instance, label + '.' + key + '.componentRef.instance');
              addSeed(v._componentRef, label + '.' + key + '._componentRef');
              addSeed(v._componentRef && v._componentRef.instance, label + '.' + key + '._componentRef.instance');
              addSeed(v.instance, label + '.' + key + '.instance');
            }
          } catch (_) {}
        }
      }

      for (const el of seedEls) {
        const tagLabel = el.tagName + (el.id ? '#' + el.id : '') +
          (typeof el.className === 'string' && el.className ? '.' + el.className.split(' ')[0] : '');
        const ctx = safe(() => el.__ngContext__);
        if (ctx) queue.push({ value: ctx, path: tagLabel + '.__ngContext__', depth: 0 });
        for (const key of names(el).slice(0, 60)) {
          if (/component|editor|rich|control|instance|view|ng/i.test(key)) {
            queue.push({ value: safe(() => el[key]), path: tagLabel + '.' + key, depth: 0 });
          }
        }
      }

      for (const el of [...document.querySelectorAll('*')].slice(0, 1500)) {
        const ctx = safe(() => el.__ngContext__);
        if (ctx) {
          const tagLabel = el.tagName + (el.id ? '#' + el.id : '') +
            (typeof el.className === 'string' && el.className ? '.' + el.className.split(' ')[0] : '');
          queue.push({ value: ctx, path: 'ALL.' + tagLabel + '.__ngContext__', depth: 0 });
        }
      }

      while (queue.length && seenObjects.size < 30000) {
        const item = queue.shift();
        const value = item.value;
        if (!value || (typeof value !== 'object' && typeof value !== 'function') || seenObjects.has(value) || item.depth > 10) continue;
        if (typeof Element !== 'undefined' && value instanceof Element) continue;
        seenObjects.add(value);

        if (isRichEditCandidate(value)) {
          richObjects.push(value);
          const cmds = safe(() => value.commands);
          const doc = safe(() => value.document);
          richCandidates.push({
            path: item.path,
            constructor: safe(() => value.constructor && value.constructor.name),
            name: safe(() => value.name || value.namePrefix || (typeof value.GetName === 'function' ? value.GetName() : '')),
            hasInsertText: !!(cmds && cmds.insertText && typeof cmds.insertText.execute === 'function'),
            hasInsertHtml: !!(cmds && cmds.insertHtml && typeof cmds.insertHtml.execute === 'function'),
            hasDocInsertText: !!(doc && (
              typeof doc.insertText === 'function' ||
              (doc.activeSubDocument && typeof doc.activeSubDocument.insertText === 'function') ||
              (doc.mainSubDocument && typeof doc.mainSubDocument.insertText === 'function')
            )),
            hasFocus: typeof safe(() => value.focus) === 'function' || typeof safe(() => value.Focus) === 'function',
            keys: names(value).slice(0, 80),
            commandKeys: cmds ? names(cmds).slice(0, 100) : [],
            document: summarize(doc),
            selection: summarize(safe(() => value.selection))
          });
        }

        const keys = names(value).filter(k =>
          /^(?:0|[1-9]\d*)$/.test(k) ||
          /editor|rich|dxre|control|instance|component|view|document|command|service|selection|model|widget|subdoc|_.*|.*Editor.*/i.test(k)
        ).slice(0, 120);

        for (const key of keys) {
          if (key === 'parent' || key === 'window' || key === 'ownerDocument' || key === 'defaultView') continue;
          const child = safe(() => value[key]);
          if (child && (typeof child === 'object' || typeof child === 'function')) {
            queue.push({ value: child, path: item.path + '.' + key, depth: item.depth + 1 });
          }
        }
      }

      if (action === 'insert') {
        const expected = 'İlgi sayılı dilekçe ile';
        const attempts = [];
        const cleanPlain = String(plain || '').replace(/\r\n/g, '\n');

        for (const ed of richObjects) {
          try {
            const doc = ed.document;
            const subs = [
              doc && doc.activeSubDocument,
              doc && doc.mainSubDocument,
              doc
            ].filter(Boolean);

            let found = null;
            for (const sub of subs) {
              for (const getter of ['getText', 'GetText']) {
                if (typeof sub[getter] !== 'function') continue;
                try {
                  const val = sub[getter]();
                  if (typeof val === 'string') {
                    found = { sub, value: val };
                    break;
                  }
                } catch (_) {}
              }
              if (found) break;
            }

            if (!found) {
              attempts.push('Belge metni okunamadı: ' + ((ed.constructor && ed.constructor.name) || 'Bilinmeyen'));
              continue;
            }

            const match = /\[\s*\]/.exec(found.value);
            if (!match) {
              attempts.push('Belgede [ ] yer tutucusu bulunamadı; metin uzunluğu=' + found.value.length);
              continue;
            }

            const Interval = safe(() =>
              (window.DevExpress && window.DevExpress.RichEdit && window.DevExpress.RichEdit.Interval) ||
              (window.ASPx && window.ASPx.Interval)
            );
            const range = typeof Interval === 'function'
              ? new Interval(match.index, match[0].length)
              : { start: match.index, length: match[0].length };

            if (ed.selection && typeof ed.selection.setSelection === 'function') {
              safe(() => ed.selection.setSelection(range));
            }

            let methodUsed = '';
            if (typeof found.sub.deleteText === 'function') {
              found.sub.deleteText(range);
              methodUsed += 'sub.deleteText+';
            } else if (doc && typeof doc.deleteText === 'function') {
              doc.deleteText(range);
              methodUsed += 'doc.deleteText+';
            }

            if (typeof found.sub.insertText === 'function') {
              found.sub.insertText(match.index, cleanPlain);
              methodUsed += 'sub.insertText';
            } else if (doc && typeof doc.insertText === 'function') {
              doc.insertText(match.index, cleanPlain);
              methodUsed += 'doc.insertText';
            } else if (ed.commands && ed.commands.insertText && typeof ed.commands.insertText.execute === 'function') {
              ed.commands.insertText.execute(cleanPlain);
              methodUsed += 'commands.insertText.execute';
            } else {
              attempts.push('Uygun insertText metodu bulunamadı');
              continue;
            }

            if (typeof ed.focus === 'function') safe(() => ed.focus());
            await new Promise(resolve => setTimeout(resolve, 350));

            let after = '';
            for (const sub of subs) {
              for (const getter of ['getText', 'GetText']) {
                try {
                  if (typeof sub[getter] === 'function') {
                    const v = sub[getter]();
                    if (typeof v === 'string' && v.length > after.length) after = v;
                  }
                } catch (_) {}
              }
            }

            const ok = after.includes(expected) || (cleanPlain.trim().length > 0 && after.includes(cleanPlain.trim().slice(0, 24)));
            return {
              frameUrl: location.href,
              editorNodeCount: editorEls.length,
              inserted: ok,
              method: methodUsed,
              index: match.index,
              placeholder: match[0],
              documentVerified: ok,
              message: ok
                ? 'Metin DevExpress belge API ile [ ] alanına yazıldı ve doğrulandı.'
                : 'Yazma API çağrıldı ancak belge metninde doğrulanamadı.',
              attempts
            };
          } catch (e) {
            attempts.push('Aday hata: ' + String(e).slice(0, 160));
          }
        }

        return {
          frameUrl: location.href,
          editorNodeCount: editorEls.length,
          inserted: false,
          message: 'Bu frame içinde DevExpress RichEdit nesnesi veya [ ] aralığı bulunamadı.',
          candidates: richCandidates.length,
          attempts
        };
      }

      const bundleFindings = [];
      const bundleStats = { scanned: 0, matchedFiles: 0, errors: 0 };
      const sameOriginScripts = [...new Set(appScripts)].filter(u => {
        try { return new URL(u, location.href).origin === location.origin; } catch (_) { return false; }
      }).slice(-60);

      await Promise.all(sameOriginScripts.map(async url => {
        bundleStats.scanned++;
        try {
          const response = await fetch(url, { credentials: 'same-origin' });
          if (!response.ok) return;
          const source = await response.text();
          if (source.length > 8 * 1024 * 1024) return;
          if (!/RichEdit|dxreControl|dxreInputTarget|create\w*Rich|rich.?edit/i.test(source)) return;
          bundleStats.matchedFiles++;
          const patterns = [
            /new [\w$.]*RichEdit[\w$.]*/g,
            /create[\w$]*Rich[\w$]*\s*\(/gi,
            /dxreControl/g,
            /dxreInputTarget/g,
            /_insertTextOnPosition/g,
            /_clearTextOnInterval/g,
            /richEdit\.document/g,
            /getText\s*\(/g,
            /insertText/g
          ];
          for (const re of patterns) {
            let m, count = 0;
            while ((m = re.exec(source)) && count++ < 12) {
              const start = Math.max(0, m.index - 900);
              const end = Math.min(source.length, m.index + 1300);
              bundleFindings.push({
                file: url.split('/').pop(),
                pattern: re.source,
                match: m[0],
                snippet: source.slice(start, end).replace(/\s+/g, ' ')
              });
              if (bundleFindings.length >= 40) return;
            }
          }
        } catch (_) {
          bundleStats.errors++;
        }
      }));

      return {
        frameUrl: location.href,
        editorNodeCount: editorEls.length,
        nodes,
        richEditPrototype: prototypeChain(richClass && richClass.prototype),
        richEditStatic: names(richClass),
        appScripts,
        bundleStats,
        bundleFindings,
        globals: {
          ng: summarize(window.ng),
          DevExpress: summarize(window.DevExpress),
          ASPxClientControl: summarize(window.ASPxClientControl),
          customEditor: summarize(customElements.get('editor-giden-evrak-v2'))
        },
        richEditNamespace: describeNamespace(rich),
        richEditStaticMembers: safe(() => rich && rich.RichEdit ? names(rich.RichEdit) : []),
        resources,
        scripts: [...document.scripts].map(s => s.src).filter(Boolean).filter(s => /rich|edit|dxre|devexpress/i.test(s)).slice(0, 40),
        richCandidates,
        customElementNames: (() => {
          const ctor = customElements.get('editor-giden-evrak-v2');
          return ctor ? [{ name: 'editor-giden-evrak-v2', proto: protoNames(ctor.prototype), keys: names(ctor.prototype) }] : [];
        })()
      };
    },
    args: [isInsert ? 'insert' : 'inspect', plainText]
  }).then(results => {
    const valid = (results || []).map(r => r && r.result).filter(Boolean);
    const chosen = valid.find(r => r.inserted || (r.richCandidates && r.richCandidates.length > 0) || (r.editorNodeCount > 0)) || valid[0] || null;
    sendResponse({ ok: true, result: chosen, allFrames: valid });
  }).catch(error => sendResponse({ ok: false, error: error && error.message ? error.message : String(error) }));
  return true;
});
