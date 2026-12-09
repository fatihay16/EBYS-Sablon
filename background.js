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

      try { for (const e of (window.__ebysxRichEdits || [])) if (!richObjects.includes(e)) richObjects.push(e); } catch (_) {}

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
              const compact = found.value.replace(/\s+/g, ' ').trim();
              const bracketHints = [...found.value.matchAll(/[\[\]［］【】]/g)]
                .slice(0, 12)
                .map(m => ({ at: m.index, char: m[0], around: found.value.slice(Math.max(0, m.index - 35), Math.min(found.value.length, m.index + 55)).replace(/\s+/g, ' ') }));
              const objectInfo = value => {
                if (!value || (typeof value !== 'object' && typeof value !== 'function')) return summarize(value);
                const own = safe(() => Object.getOwnPropertyNames(value).slice(0, 70)) || [];
                const methods = [];
                let p = value, depth = 0;
                while (p && depth++ < 5 && methods.length < 180) {
                  for (const k of safe(() => Object.getOwnPropertyNames(p)) || []) {
                    try { if (typeof p[k] === 'function' && !methods.includes(k)) methods.push(k); } catch (_) {}
                  }
                  p = safe(() => Object.getPrototypeOf(p));
                }
                return { class: safe(() => value.constructor && value.constructor.name), keys: own, methods };
              };
              const selection = safe(() => ed.selection);
              const core = safe(() => doc && doc._core);
              const snapshot = (value, depth = 0, seen = new WeakSet()) => {
                if (value == null || typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') return value;
                if (typeof value === 'function') return '[function ' + (value.name || 'anonim') + ']';
                if (typeof value !== 'object') return String(value);
                if (seen.has(value)) return '[circular]';
                seen.add(value);
                if (Array.isArray(value)) return value.slice(0, 12).map(v => snapshot(v, depth + 1, seen));
                const out = {};
                for (const k of safe(() => Object.getOwnPropertyNames(value).slice(0, 45)) || []) {
                  let v = safe(() => value[k]);
                  if (typeof v === 'function') continue;
                  if (v && typeof v === 'object' && depth >= 2) {
                    out[k] = '[' + ((v.constructor && v.constructor.name) || 'Object') + ' keys:' + names(v).slice(0, 12).join(',') + ']';
                  } else out[k] = snapshot(v, depth + 1, seen);
                }
                return out;
              };
              const ip = safe(() => core && core.inputPosition);
              const coreSel = safe(() => core && core.selection);
              const modelManager = safe(() => core && core.modelManager);
              const model = safe(() => modelManager && modelManager.model);
              const nativeCore = safe(() => native && native.core);
              const processor = safe(() => doc && doc._processor);
              const native = safe(() => ed._native);
              const docInfo = {
                editorClass: safe(() => ed.constructor && ed.constructor.name),
                editorKeys: safe(() => Object.getOwnPropertyNames(ed).slice(0, 45)),
                editorNative: objectInfo(native),
                selection: objectInfo(selection),
                selectionState: {
                  active: summarize(safe(() => selection && selection.active)),
                  isCollapsed: summarize(safe(() => selection && selection.isCollapsed)),
                  anchor: summarize(safe(() => selection && selection.anchor)),
                  focus: summarize(safe(() => selection && selection.focus)),
                  interval: summarize(safe(() => selection && selection.interval)),
                  start: summarize(safe(() => selection && selection.start)),
                  end: summarize(safe(() => selection && selection.end))
                },
                documentClass: safe(() => doc && doc.constructor && doc.constructor.name),
                documentKeys: safe(() => Object.getOwnPropertyNames(doc).slice(0, 45)),
                documentCore: objectInfo(core),
                coreSelection: objectInfo(safe(() => core && core.selection)),
                coreInputPosition: objectInfo(ip),
                inputPositionValues: snapshot(ip),
                inputPositionSelection: snapshot(safe(() => ip && ip.selection)),
                inputPositionSourceRun: snapshot(safe(() => ip && ip.sourceRun)),
                coreSelection: objectInfo(coreSel),
                coreSelectionState: snapshot(safe(() => coreSel && coreSel._state)),
                coreSelectionPreviousState: snapshot(safe(() => coreSel && coreSel._prevState)),
                coreSelectionInputPosition: snapshot(safe(() => coreSel && coreSel.inputPosition)),
                coreInputController: objectInfo(safe(() => core && core.inputController)),
                coreInputControllerValues: snapshot(safe(() => core && core.inputController)),
                coreModelManager: objectInfo(modelManager),
                modelSummary: snapshot(model),
                nativeCoreFocusManager: snapshot(safe(() => nativeCore && nativeCore.focusManager)),
                coreInputPositionValues: snapshot(ip),
                corePositionState: {
                  selection: summarize(safe(() => core && core.selection)),
                  inputPosition: summarize(safe(() => core && core.inputPosition)),
                  inputPositionModelChangesListener: summarize(safe(() => core && core.inputPositionModelChangesListener)),
                  focused: summarize(safe(() => native && native.core && native.core.focusManager && native.core.focusManager.isFocused)),
                  activeSubDocument: summarize(safe(() => doc && doc.activeSubDocument)),
                  mainSubDocument: summarize(safe(() => doc && doc.mainSubDocument))
                },
                nativeDocument: objectInfo(safe(() => native && native.document)),
                nativeCore: objectInfo(safe(() => native && native.core)),
                documentProcessor: objectInfo(processor),
                subDocumentClass: safe(() => found.sub && found.sub.constructor && found.sub.constructor.name),
                subDocumentKeys: safe(() => Object.getOwnPropertyNames(found.sub).slice(0, 45)),
                subDocumentCore: objectInfo(safe(() => found.sub && found.sub._core)),
                layout: objectInfo(safe(() => ed.layout)),
                history: objectInfo(safe(() => ed.history)),
                textStart: compact.slice(0, 180),
                textEnd: compact.slice(-260),
                bracketHints
              };
              attempts.push('Belgede [ ] yer tutucusu bulunamadı; metin uzunluğu=' + found.value.length + '; tanı=' + JSON.stringify(docInfo));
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
          candidates: richObjects.length,
          scannedCandidates: richCandidates.length,
          hookInstalled: !!window.__ebysxHookInstalled,
          hookCount: safe(() => (window.__ebysxRichEdits || []).length) || 0,
          attempts
        };
      }

      // Kısa tanı: bundle'ları her denemede yeniden indirme/tarama.
      // Sıradaki araştırma, daha önce denenmeyen NUSA kayıt köprüsü ve holder bağlantısıdır.
      const editorHost = document.querySelector('editor-giden-evrak-v2');
      const dx = document.querySelector('.dxreControl');
      const ownKeys = el => {
        if (!el) return [];
        try { return Object.getOwnPropertyNames(el).filter(k => /component|strategy|instance|editor|rich|control|view|ng/i.test(k)).slice(0, 25); }
        catch (_) { return []; }
      };
      const hookObjects = safe(() => Array.isArray(window.__ebysxRichEdits) ? window.__ebysxRichEdits : [] ) || [];
      const hookObjectInfo = hookObjects.slice(0, 8).map((x, i) => ({
        index: i,
        constructor: safe(() => x && x.constructor && x.constructor.name),
        keys: names(x).slice(0, 35),
        hasDocument: !!safe(() => x && x.document),
        beginUpdate: typeof safe(() => x && x.beginUpdate),
        endUpdate: typeof safe(() => x && x.endUpdate)
      }));
      const nusa = {
        hookInstalled: !!window.__ebysxHookInstalled,
        hookCount: hookObjects.length,
        hookObjectInfo,
        registerCustomControlType: typeof window.NUSA_registerCustomControlType,
        registerCustomContainerType: typeof window.NUSA_registerCustomContainerType,
        angularDebug: typeof window.ng,
        customElement: !!customElements.get('editor-giden-evrak-v2'),
        hostKeys: ownKeys(editorHost),
        controlKeys: ownKeys(dx),
        hostPrototype: editorHost ? safe(() => Object.getOwnPropertyNames(Object.getPrototypeOf(editorHost)).slice(0, 35)) : [],
        controlPrototype: dx ? safe(() => Object.getOwnPropertyNames(Object.getPrototypeOf(dx)).slice(0, 35)) : []
      };
      return {
        frameUrl: location.href,
        editorNodeCount: editorEls.length,
        nodes,
        richCandidates,
        globals: {
          DevExpress: summarize(window.DevExpress),
          RichEdit: summarize(richClass),
          NUSA_registerCustomControlType: typeof window.NUSA_registerCustomControlType,
          NUSA_registerCustomContainerType: typeof window.NUSA_registerCustomContainerType
        },
        newChecks: nusa
      };
    },
    args: [isInsert ? 'insert' : 'inspect', plainText]
  }).then(results => {
    const valid = (results || []).map(r => r && r.result).filter(Boolean);
    const chosen = valid.find(r => r.inserted || (r.richCandidates && r.richCandidates.length > 0) || (r.editorNodeCount > 0)) || valid[0] || null;
    sendResponse({ ok: true, result: chosen, allFrames: valid.map(r => ({
      frameUrl: r.frameUrl, editorNodeCount: r.editorNodeCount,
      candidateCount: (r.richCandidates || []).length,
      hookInstalled: r.newChecks ? r.newChecks.hookInstalled : undefined,
      hookCount: r.newChecks ? r.newChecks.hookCount : (r.hookCount || 0),
      newChecks: r.newChecks || null,
      inserted: !!r.inserted, message: r.message || ''
    })) });
  }).catch(error => sendResponse({ ok: false, error: error && error.message ? error.message : String(error) }));
  return true;
});