chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!message || !['EBYSX_INSPECT_EDITOR', 'EBYSX_INSERT_RICHEDIT', 'EBYSX_SET_SEARCH_START_DATE'].includes(message.type)) return;
  if (!sender.tab || sender.tab.id == null) {
    sendResponse({ ok: false, error: 'Sekme bilgisi alınamadı' });
    return;
  }
  let senderHost = '';
  try {
    senderHost = new URL(sender.url || sender.tab.url || '').hostname;
  } catch (_) {}
  if (senderHost !== 'ebysweb.belediye.gov.tr') {
    sendResponse({ ok: false, error: 'Bu eklenti yalnızca EBYS sitesinde çalışır.' });
    return;
  }

  const isInsert = message.type === 'EBYSX_INSERT_RICHEDIT';
  const isDateSet = message.type === 'EBYSX_SET_SEARCH_START_DATE';
  const plainText = message.plain || '';
  const dateValue = message.dateValue || '';

  chrome.scripting.executeScript({
    target: { tabId: sender.tab.id, allFrames: true },
    world: 'MAIN',
    func: async (action, plain) => {
      const safe = fn => { try { return fn(); } catch (e) { return '[hata: ' + String(e).slice(0, 120) + ']'; } };
      if (action === 'set-search-date') {
        const wanted = String(plain || '').trim();
        const pad = n => String(n).padStart(2, '0');
        const component = document.querySelector('#evrakAramaComponent, ebys-evrak-arama');
        if (!component) return {dateSet:false,message:'Sistem İçi İlgi arama bileşeni bulunamadı.',frameUrl:location.href};
        const parts = wanted.split('-').map(Number);
        if (parts.length !== 3 || parts.some(n => !Number.isFinite(n))) {
          return {dateSet:false,message:'Tarih biçimi yyyy-MM-dd değil: '+wanted};
        }
        const wantedDate = new Date(parts[0], parts[1]-1, parts[2], 12, 0, 0);
        if (wantedDate.getFullYear() !== parts[0] || wantedDate.getMonth() !== parts[1]-1 || wantedDate.getDate() !== parts[2]) {
          return {dateSet:false,message:'Geçersiz hedef tarih: '+wanted};
        }
        const visible = el => {
          const r = el.getBoundingClientRect();
          return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== 'hidden';
        };
        // EBYS'nin gerçek HTML'i dx-date-box özel etiketinde label niteliğini taşıyor.
        // Bu nedenle sıra tahmini veya aria-labelledby yerine doğrudan etiketten bul.
        const host = [...component.querySelectorAll('dx-date-box,.dx-datebox')]
          .find(el => /evrak tarihi başlangıç/i.test(el.getAttribute('label') || ''));
        if (!host) return {
          dateSet:false,message:'label="Evrak Tarihi Başlangıç" olan dx-date-box bulunamadı.',
          dateBoxes:[...component.querySelectorAll('dx-date-box,.dx-datebox')].map(x=>({tag:x.tagName,label:x.getAttribute('label')})),
          frameUrl:location.href
        };
        const input = host.querySelector('input.dx-texteditor-input');
        if (!input || !visible(input)) return {dateSet:false,message:'Başlangıç tarih kutusunun görünür inputu bulunamadı.',hostTag:host.tagName};
        const targetTR = pad(parts[2])+'.'+pad(parts[1])+'.'+parts[0];
        const readInstance = () => {
          try {
            const ctor = window.DevExpress && window.DevExpress.ui && window.DevExpress.ui.dxDateBox;
            if (ctor && typeof ctor.getInstance === 'function') return ctor.getInstance(host);
          } catch (_) {}
          try {
            const jq = window.jQuery || window.$;
            if (jq && typeof jq(host).dxDateBox === 'function') return jq(host).dxDateBox('instance');
          } catch (_) {}
          return null;
        };
        const instance = readInstance();
        let apiAttempt = '';
        if (instance) {
          try {
            instance.option('value', wantedDate);
            apiAttempt = 'DevExtreme instance.option(value)';
          } catch (e) { apiAttempt = 'API hata: '+String(e).slice(0,160); }
          await new Promise(resolve => setTimeout(resolve, 350));
        } else {
          apiAttempt = 'DevExtreme instance erişilemedi; takvim tıklaması kullanılacak';
        }
        // DevExtreme popup'ı dx-date-box host'unun içine değil, çoğu sürümde
        // document.body altına taşır. Bu yüzden takvimi host içinde aramak hatalıdır.
        if (input.value !== targetTR) {
          const popupCalendar = () => [...document.querySelectorAll('.dx-calendar')]
            .filter(cal => {
              const r = cal.getBoundingClientRect();
              return r.width > 0 && r.height > 0 && getComputedStyle(cal).visibility !== 'hidden';
            })
            .sort((a,b) => {
              const ra=a.getBoundingClientRect(), rb=b.getBoundingClientRect();
              return (rb.width*rb.height)-(ra.width*ra.height);
            })[0] || null;
          const openButton = host.querySelector('.dx-dropdowneditor-button');
          if (openButton) openButton.click();
          else input.click();
          await new Promise(resolve => setTimeout(resolve, 300));
          let calendar = popupCalendar();
          if (!calendar) return {
            dateSet:false,message:'Tarih kutusu açıldı ancak sayfa üzerindeki görünür DevExtreme takvimi bulunamadı.',
            target:wanted,visible:input.value,apiAttempt,
            calendars:[...document.querySelectorAll('.dx-calendar')].map(x=>({className:x.className,html:x.outerHTML.slice(0,300)})),
            frameUrl:location.href
          };
          // Başlık metni EBYS'nin bazı DevExtreme sürümlerinde takvim içinde
          // okunamıyor. Başlangıç ayını tarih kutusunun mevcut görünen değerinden al.
          // Önceki/Ay butonları popup içinde; her tıklamadan sonra DOM'u yeniden oku.
          const visibleParts = String(input.value || '').match(/^(\\d{2})\\.(\\d{2})\\.(\\d{4})$/);
          const hiddenDate = calendar.querySelector('input[type="hidden"]')?.value || '';
          const hiddenParts = hiddenDate.match(/^(\\d{4})-(\\d{2})-(\\d{2})$/);
          const currentYear = visibleParts ? Number(visibleParts[3]) : hiddenParts ? Number(hiddenParts[1]) : NaN;
          const currentMonth = visibleParts ? Number(visibleParts[2]) : hiddenParts ? Number(hiddenParts[2]) : NaN;
          if (!Number.isFinite(currentYear) || !Number.isFinite(currentMonth)) return {
            dateSet:false,message:'Takvimde mevcut ay bilgisi okunamadı.',
            target:wanted,visible:input.value,calendarHidden:hiddenDate,apiAttempt,frameUrl:location.href
          };
          const monthDelta = (parts[0]*12 + parts[1]-1) - (currentYear*12 + currentMonth-1);
          const selector = monthDelta < 0 ? '.dx-calendar-navigator-previous-month' : '.dx-calendar-navigator-next-month';
          let navigationSteps = 0;
          for (let step=0; step<Math.min(Math.abs(monthDelta),36); step++) {
            calendar = popupCalendar() || calendar;
            const navButton = calendar.querySelector(selector) ||
              [...document.querySelectorAll(selector)].find(el => {
                const r=el.getBoundingClientRect();
                return r.width>0 && r.height>0;
              });
            if (!navButton) return {
              dateSet:false,message:'Takvimde ay değiştirme düğmesi bulunamadı.',
              target:wanted,visible:input.value,monthDelta,navigationSteps:step,
              calendarHtml:calendar.outerHTML.slice(0,1200),frameUrl:location.href
            };
            navButton.click();
            navigationSteps++;
            await new Promise(resolve => setTimeout(resolve, 180));
          }
          calendar = popupCalendar() || calendar;
          const cellValue = parts[0]+'/'+pad(parts[1])+'/'+pad(parts[2]);
          // Aynı takvimde üç aylık görünüm olabilir; yalnız hedef data-value eşleşmesini seç.
          const cell = [...calendar.querySelectorAll('td.dx-calendar-cell[data-value]')]
            .find(el => el.getAttribute('data-value') === cellValue);
          if (!cell) return {
            dateSet:false,message:'Takvim açıldı fakat hedef gün görünür takvim hücrelerinde bulunamadı.',
            target:wanted,visible:input.value,monthDelta,navigationSteps,apiAttempt,
            calendarDates:[...calendar.querySelectorAll('td.dx-calendar-cell[data-value]')].map(x=>x.getAttribute('data-value')).slice(0,70),
            frameUrl:location.href
          };
          // DevExtreme hücre olay dinleyicisi click olayını hücre üzerinde yakalar.
          cell.dispatchEvent(new MouseEvent('click',{bubbles:true,cancelable:true,view:window}));
          await new Promise(resolve => setTimeout(resolve, 550));
        }
        const actual = input.value;
        let instanceValue = '';
        try {
          const v = instance && instance.option('value');
          if (v instanceof Date && !Number.isNaN(v.getTime())) {
            instanceValue = v.getFullYear()+'-'+pad(v.getMonth()+1)+'-'+pad(v.getDate());
          }
        } catch (_) {}
        const formHidden = host.querySelector(':scope > .dx-dropdowneditor-input-wrapper > input[type="hidden"]') ||
          host.querySelector('.dx-dropdowneditor-input-wrapper > input[type="hidden"]');
        const calendarHidden = host.querySelector('.dx-calendar input[type="hidden"]');
        const formHiddenValue = formHidden && formHidden.value || '';
        const calendarHiddenValue = calendarHidden && calendarHidden.value || '';
        const dateSet = actual === targetTR &&
          (!instance || !instanceValue || instanceValue === wanted) &&
          (!calendarHiddenValue || calendarHiddenValue === wanted);
        return {
          dateSet,target:wanted,visible:actual,instanceValue,
          formHidden:formHiddenValue,calendarHidden:calendarHiddenValue,
          apiAttempt,method:actual===targetTR && apiAttempt.startsWith('DevExtreme instance') ? 'instance API' : 'takvim/alan kontrolü',
          hostTag:host.tagName,hostLabel:host.getAttribute('label'),frameUrl:location.href
        };
      }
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
        const expected = String(plain || '').trim().slice(0, 33);
        const attempts = [];
        // PARAGRAF_MODU = true : her paragraf gerçek paragraf olur (paragraf başı girintisi + iki yana yaslı düzgün görünür).
        //                        DOCVARIABLE alanının sonucu birden çok paragrafa yayılır (DX içinde sorunsuz, kaydet-aç denendi).
        // PARAGRAF_MODU = false: tek paragraf + satır sonu (\u000b). Sunucu çok paragraflı alanı bozarsa buna dönün.
        const PARAGRAF_MODU = true;
        const cleanPlain = (() => { const t = String(plain || '').replace(/\r\n/g, '\n'); return PARAGRAF_MODU ? t : t.replace(/\n/g, '\u000b'); })();
        // Yazıdan sonra: alanın dışında kalan 'Metni buraya yazınız...' kalıntısını güvenle sil + yapı tanısı
        const ebysxAfter = (ed, sub, text) => {
          const vis = s => String(s).replace(/\r/g, '¶').replace(/\u000b/g, '↵').replace(/\t/g, '→');
          const out = { removed: 0, skipped: '', diag: '', undone: false };
          try {
            const t = sub.getText();
            const k = t.search(/DOCVARIABLE\s+"metin"/i);
            out.diag = vis(t.slice(Math.max(0, k - 40), k + text.length + 220));
            const re = /[\t \u00a0]*Metni buraya yaz[ıi]n[ıi]z\.{0,3}/g;
            const hits = []; let m;
            while ((m = re.exec(t))) hits.push([m.index, m[0].length]);
            if (!hits.length) return out;
            const fields = sub.fields, nF = Number(fields.count !== undefined ? fields.count : fields.length || 0);
            const resIvs = []; let Ctor = null;
            for (let i = 0; i < Math.min(nF, 300); i++) {
              const f = fields.getByIndex ? fields.getByIndex(i) : fields[i], r = f && f.resultInterval;
              if (r) { resIvs.push([r.start, r.start + r.length]); Ctor = Ctor || r.constructor; }
            }
            if (!Ctor) { out.skipped = 'Interval sınıfı yok'; return out; }
            const prefix = text.trim().slice(0, 30);
            ed.beginUpdate();
            try {
              for (const [s, n] of hits.reverse()) {
                if (resIvs.some(([a, b]) => a >= s && b <= s + n)) { out.skipped += '[' + s + '+' + n + ' alan sonucunu boşaltırdı] '; continue; }
                sub.deleteText(new Ctor(s, n)); out.removed++;
              }
            } finally { ed.endUpdate(); }
            const t2 = sub.getText(), f2 = sub.fields;
            const n2 = Number(f2.count !== undefined ? f2.count : f2.length || 0);
            if (out.removed && (!t2.includes(prefix) || n2 !== nF)) { if (ed.history && ed.history.undo) { for (let i = 0; i < out.removed; i++) ed.history.undo(); } out.undone = true; }
          } catch (e) { out.skipped += ' hata:' + (e && e.message || e); }
          return out;
        };
        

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
              // Önce DevExpress'in resmi Field API'sini kullan: resultInterval,
              // alanın {Code}Result> yapısındaki yalnızca sonuç metnini kapsar.
              // Böylece DOCVARIABLE başlangıç/bitiş işaretleri korunur.
              const publicFields =
                safe(() => found.sub && found.sub.fields) ||
                safe(() => ed.document && ed.document.fields);
              const publicFieldCount = Number(
                safe(() => publicFields && publicFields.count) ??
                safe(() => publicFields && publicFields.length) ?? 0
              );
              const publicBodyField = (() => {
                for (let i = 0; i < Math.min(publicFieldCount, 300); i++) {
                  const field = safe(() =>
                    publicFields.getByIndex ? publicFields.getByIndex(i) : publicFields[i]
                  );
                  if (!field) continue;
                  const codeInterval = safe(() => field.codeInterval);
                  const codeText = codeInterval
                    ? safe(() => found.sub.getText(codeInterval)) || ''
                    : '';
                  if (/^\s*DOCVARIABLE\s+(["']?)metin\1\s*$/i.test(codeText)) return field;   // TAM "metin" (metin_bas / metin_son DEĞİL)
                }
                return null;
              })();
              const publicResultInterval = safe(() => publicBodyField && publicBodyField.resultInterval);
              const publicResultStart = safe(() => publicResultInterval && publicResultInterval.start);
              const publicResultLength = safe(() => publicResultInterval && publicResultInterval.length);
              if (publicBodyField && Number.isFinite(publicResultStart) &&
                  Number.isFinite(publicResultLength) &&
                  typeof found.sub.deleteText === 'function' &&
                  typeof found.sub.insertText === 'function' && cleanPlain.trim()) {
                let publicUpdateStarted = false;
                try {
                  if (typeof ed.beginUpdate === 'function') {
                    ed.beginUpdate();
                    publicUpdateStarted = true;
                  }
                  const IvCtor = publicResultInterval.constructor;
                  const fieldStart = safe(() => publicBodyField.interval && publicBodyField.interval.start);
                  found.sub.deleteText(publicResultInterval);
                  found.sub.insertText(publicResultStart, cleanPlain);
                  // İzinli aralığın başlangıç işareti '[' alanın gizli başlangıç karakterine denk geliyor ve
                  // çizilecek görünür kutu bulamıyor. Aralığın başına görünür bir boşluk koyunca '[' çiziliyor
                  // (elle boşluk basınca olan şey de bu). Boşluk alanın DIŞINDA, izinli aralığın İÇİNDE kalır.
                  if (Number.isFinite(fieldStart)) {
                    const prevCh = fieldStart > 0 ? (safe(() => found.sub.getText(new IvCtor(fieldStart - 1, 1))) || '') : '';
                    if (prevCh !== ' ') found.sub.insertText(fieldStart, ' ');
                  }
                  // Metin paragraflarını iki yana yasla (alanın kapsadığı tüm paragraflar)
                  try {
                    const cnt = Number(found.sub.fields.count !== undefined ? found.sub.fields.count : found.sub.fields.length || 0);
                    let liveField = null;
                    for (let i = 0; i < cnt && !liveField; i++) {
                      const f = found.sub.fields.getByIndex ? found.sub.fields.getByIndex(i) : found.sub.fields[i];
                      if (f && /^\s*DOCVARIABLE\s+(["']?)metin\1\s*$/i.test(found.sub.getText(f.codeInterval))) liveField = f;
                    }
                    if (liveField && typeof found.sub.getParagraphProperties === 'function') {
                      const AL = window.DevExpress && window.DevExpress.RichEdit && window.DevExpress.RichEdit.ParagraphAlignment;
                      const props = found.sub.getParagraphProperties(liveField.interval);
                      props.alignment = AL && AL.Justify !== undefined ? AL.Justify : 3;
                      found.sub.setParagraphProperties(liveField.interval, props);
                    }
                  } catch (_) { /* hizalama başarısız olsa da metin yazılmış kalır */ }
                  if (publicUpdateStarted && typeof ed.endUpdate === 'function') {
                    ed.endUpdate();
                    publicUpdateStarted = false;
                  }
                  try { if (typeof ed.adjust === 'function') ed.adjust(); } catch (_) {}
                  await new Promise(resolve => setTimeout(resolve, 400));
                  let publicAfter = '';
                  for (const getter of ['getText', 'GetText']) {
                    try {
                      const v = typeof found.sub[getter] === 'function' ? found.sub[getter]() : '';
                      if (typeof v === 'string' && v.length > publicAfter.length) publicAfter = v;
                    } catch (_) {}
                  }
                  const publicPrefix = cleanPlain.trim().slice(0, Math.min(33, cleanPlain.trim().length));
                  if (publicPrefix && publicAfter.includes(publicPrefix)) {
                    const cleanupInfo = ebysxAfter(ed, found.sub, cleanPlain);
                    return {
                      cleanup: cleanupInfo,
                      frameUrl: location.href, editorNodeCount: editorEls.length,
                      inserted: true, method: 'DevExpress SubDocument.fields Field.resultInterval',
                      index: publicResultStart, field: 'DOCVARIABLE metin',
                      documentVerified: true,
                      message: 'Metin DOCVARIABLE alanının yalnızca sonuç aralığına yazıldı; alan işaretleri korundu.',
                      attempts
                    };
                  }
                  attempts.push('DevExpress Field.resultInterval yazıldı ancak belge metninde doğrulanamadı.');
                } catch (publicFieldErr) {
                  attempts.push('DevExpress Field.resultInterval hatası: ' +
                    String(publicFieldErr && publicFieldErr.message || publicFieldErr));
                } finally {
                  if (publicUpdateStarted && typeof ed.endUpdate === 'function') {
                    try { ed.endUpdate(); } catch (_) {}
                  }
                }
              } else {
                attempts.push('DevExpress Field API bulunamadı: collection=' + !!publicFields +
                  ', count=' + publicFieldCount + ', field=' + !!publicBodyField +
                  ', resultStart=' + publicResultStart + ', resultLength=' + publicResultLength);
              }

              // Resmi Field API bulunamazsa, önceki doğrulanmış model-aralığı yöntemi yedek olarak kalır.
              const bodyCore = safe(() => ed.document && ed.document._core);
              const model = safe(() => bodyCore && bodyCore.modelManager && bodyCore.modelManager.model);
              const mainSub = safe(() => model && model.mainSubDocument);
              const fields = safe(() => mainSub && mainSub.fields) || [];
              const bodyField = fields.find(f =>
                safe(() => f.codeStartPosition.value) === 577 &&
                safe(() => f.resultStartPosition.value) === 597 &&
                safe(() => f.fieldEndPosition.value) === 622
              );
              const permissions = safe(() => mainSub && mainSub.rangePermissions) || [];
              const bodyPermission = permissions.find(p => {
                const iv = safe(() => p._interval) || p;
                return safe(() => iv._start.value) === 576 &&
                       safe(() => iv._end.value) === 624 &&
                       safe(() => p.group) === 'everyone';
              });
              const Interval = safe(() =>
                (window.DevExpress && window.DevExpress.RichEdit && window.DevExpress.RichEdit.Interval) ||
                (window.ASPx && window.ASPx.Interval)
              );
              if (bodyField && bodyPermission && typeof Interval === 'function' &&
                  typeof found.sub.deleteText === 'function' &&
                  typeof found.sub.insertText === 'function' && cleanPlain.trim()) {
                const resultStart = bodyField.resultStartPosition.value;
                const resultEnd = bodyField.fieldEndPosition.value;
                const resultRange = new Interval(resultStart, resultEnd - resultStart);
                const bodyPayload = cleanPlain;
                let updateStarted = false;
                try {
                  if (typeof ed.beginUpdate === 'function') { ed.beginUpdate(); updateStarted = true; }
                  found.sub.deleteText(resultRange);
                  found.sub.insertText(resultStart, bodyPayload);
                  if (updateStarted && typeof ed.endUpdate === 'function') { ed.endUpdate(); updateStarted = false; }
                  await new Promise(resolve => setTimeout(resolve, 400));
                  let afterBody = '';
                  for (const getter of ['getText', 'GetText']) {
                    try {
                      const v = typeof found.sub[getter] === 'function' ? found.sub[getter]() : '';
                      if (typeof v === 'string' && v.length > afterBody.length) afterBody = v;
                    } catch (_) {}
                  }
                  const prefix = bodyPayload.trim().slice(0, Math.min(33, bodyPayload.trim().length));
                  if (prefix && afterBody.includes(prefix)) {
                    return {
                      frameUrl: location.href, editorNodeCount: editorEls.length,
                      inserted: true, method: 'DOCVARIABLE metin sonuç aralığı değiştirildi',
                      index: resultStart, permission: '576-624 / everyone',
                      documentVerified: true,
                      message: 'Metin korumalı belgenin izinli gövde alanına yazıldı ve doğrulandı.',
                      attempts
                    };
                  }
                  attempts.push('Gövde alanına yazma denendi ancak belge metninde doğrulanamadı.');
                } catch (bodyErr) {
                  attempts.push('Gövde alanı yazma hatası: ' + String(bodyErr && bodyErr.message || bodyErr));
                } finally {
                  if (updateStarted && typeof ed.endUpdate === 'function') {
                    try { ed.endUpdate(); } catch (_) {}
                  }
                }
              } else {
                attempts.push('Gövde hedefi doğrulanamadı: field=' + !!bodyField +
                  ', permission=' + !!bodyPermission + ', interval=' + (typeof Interval) +
                  ', delete=' + (typeof safe(() => found.sub.deleteText)) +
                  ', insert=' + (typeof safe(() => found.sub.insertText)));
              }
              const compact = found.value.replace(/\\s+/g, ' ').trim();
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
              const diagnosticCore = safe(() => doc && doc._core);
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
                  if (v && typeof v === 'object' && depth >= 4) {
                    out[k] = '[' + ((v.constructor && v.constructor.name) || 'Object') + ' keys:' + names(v).slice(0, 12).join(',') + ']';
                  } else out[k] = snapshot(v, depth + 1, seen);
                }
                return out;
              };
              const ip = safe(() => diagnosticCore && diagnosticCore.inputPosition);
              const coreSel = safe(() => diagnosticCore && diagnosticCore.selection);
              const modelManager = safe(() => diagnosticCore && diagnosticCore.modelManager);
              const diagnosticModel = safe(() => modelManager && modelManager.model);
              const native = safe(() => ed._native);
              const nativeCore = safe(() => native && native.core);
              const processor = safe(() => doc && doc._processor);
              const diagnosticMainSub = safe(() => diagnosticModel && diagnosticModel.mainSubDocument);
              const paraList = safe(() => diagnosticMainSub && diagnosticMainSub.paragraphs) || [];
              const rangeList = safe(() => diagnosticMainSub && diagnosticMainSub.rangePermissions) || [];
              const availableList = safe(() => diagnosticMainSub && diagnosticMainSub.availableRangePermissions) || [];
              const intervalValue = v => {
                if (v == null) return null;
                if (typeof v === 'number') return v;
                if (typeof v.value === 'number') return v.value;
                if (typeof v._value === 'number') return v._value;
                return null;
              };
              const permissionDetails = list => list.slice(0, 10).map((item, i) => {
                const iv = safe(() => item._interval) || item;
                const a = safe(() => iv._start), b = safe(() => iv._end);
                const start = intervalValue(a), end = intervalValue(b);
                return { i, start, end, length: start != null && end != null ? end - start : null,
                  rawStart: snapshot(a, 1), rawEnd: snapshot(b, 1),
                  userName: safe(() => item.userName), group: safe(() => item.group) };
              });
              const paragraphDetails = paraList.map((p, i) => {
                const start = safe(() => p.startLogPosition && p.startLogPosition.value);
                const length = safe(() => p.length);
                return { i, start, length,
                  style: safe(() => p.paragraphStyle && p.paragraphStyle.styleName),
                  text: Number.isFinite(start) && Number.isFinite(length)
                    ? found.value.slice(start, Math.min(found.value.length, start + length)).replace(/\\s+/g, ' ').slice(0, 90) : '' };
              });
              const docInfo = {
                length: found.value.length,
                protection: snapshot(safe(() => diagnosticModel && diagnosticModel.documentProtectionProperties), 3),
                mainSubDocument: {
                  id: safe(() => diagnosticMainSub && diagnosticMainSub.id),
                  info: snapshot(safe(() => diagnosticMainSub && diagnosticMainSub.info), 2),
                  rangePermissions: permissionDetails(rangeList),
                  availableRangePermissions: permissionDetails(availableList),
                  paragraphCount: paraList.length,
                  paragraphs: paragraphDetails.slice(-24),
                  fields: (safe(() => diagnosticMainSub.fields) || []).slice(0, 30).map((x, i) => ({
                    i, start: safe(() => x.getAbsolutePosition && x.getAbsolutePosition()),
                    keys: names(x).slice(0, 18),
                    value: snapshot(x, 2)
                  }))
                },
                caret: {
                  selection: snapshot(safe(() => coreSel && coreSel._state && coreSel._state.intervalsInfo && coreSel._state.intervalsInfo._intervals), 3),
                  sourceRunStart: safe(() => ip && ip.sourceRun && ip.sourceRun.startOffset),
                  sourceRunLength: safe(() => ip && ip.sourceRun && ip.sourceRun.length),
                  sourceParagraphStyle: safe(() => ip && ip.sourceRun && ip.sourceRun.paragraph && ip.sourceRun.paragraph.paragraphStyle && ip.sourceRun.paragraph.paragraphStyle.styleName)
                },
                documentTextStart: compact.slice(0, 100),
                documentTextEnd: compact.slice(-120)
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

            // Aktarılan üst yazının paragrafını EBYS RichEdit içinde iki yana yasla.
            try {
              const paraRange = typeof Interval === 'function'
                ? new Interval(match.index, Math.max(1, cleanPlain.length))
                : range;
              if (typeof found.sub.getParagraphProperties === 'function' &&
                  typeof found.sub.setParagraphProperties === 'function') {
                const props = found.sub.getParagraphProperties(paraRange);
                const AL = window.DevExpress && window.DevExpress.RichEdit &&
                  window.DevExpress.RichEdit.ParagraphAlignment;
                props.alignment = AL && AL.Justify !== undefined ? AL.Justify : 3;
                found.sub.setParagraphProperties(paraRange, props);
              }
            } catch (_) { /* hizalama başarısız olsa da metin aktarımı korunur */ }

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
    args: [isDateSet ? 'set-search-date' : (isInsert ? 'insert' : 'inspect'), isDateSet ? dateValue : plainText]
  }).then(results => {
    const valid = (results || []).map(r => r && r.result).filter(Boolean);
    if (isDateSet) {
      const dateResult = valid.find(r => r && (r.dateSet || /dx-date-box bulunamadı/.test(r.message || '') === false)) || valid[0] || null;
      sendResponse({ ok: !!dateResult, result: dateResult, allFrames: valid });
      return;
    }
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
