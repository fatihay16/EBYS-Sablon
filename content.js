(() => {
  const IS_TOP = window.top === window;
  if (IS_TOP && document.getElementById('ebysx-root')) return;
  if (window.__ebysxLoaded) return; window.__ebysxLoaded = true;
  const FID = Math.random().toString(36).slice(2, 8);
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  // DevExpress nesnelerini MAIN world'de incelemek için service worker köprüsü.
  async function inspectPageEditor() {
    try {
      const response = await chrome.runtime.sendMessage({ type: 'EBYSX_INSPECT_EDITOR' });
      return response && response.ok ? response.result : { error: (response && response.error) || 'Yanıt alınamadı' };
    } catch (e) {
      return { error: e && e.message ? e.message : String(e) };
    }
  }

  async function insertViaMainRichEdit(plain) {
    try {
      const response = await chrome.runtime.sendMessage({ type: 'EBYSX_INSERT_RICHEDIT', plain });
      return response && response.ok ? response.result : { inserted: false, message: (response && response.error) || 'RichEdit yanıt vermedi.' };
    } catch (e) {
      return { inserted: false, message: e && e.message ? e.message : String(e) };
    }
  }

  // ======== Editör bulma / yazma: HER çerçevede çalışır (iç içe ve farklı kaynaklı iframe'ler için) ========
  const PH_RE = /Metni buraya yaz/i;
  const MARK_RE = /Sayı|MUSTAFAKEMAL|Konu\s*:|Metni buraya|İlgi sayılı/;
  const ownRoot = () => document.getElementById('ebysx-root');
  function deepEls(n, out = []) {
    for (const el of (n.querySelectorAll ? n.querySelectorAll('*') : [])) { out.push(el); if (el.shadowRoot) deepEls(el.shadowRoot, out); }
    return out;
  }
  function editableRoots() {
    const r = ownRoot();
    return deepEls(document).filter(el => el.isContentEditable && !(el.parentElement && el.parentElement.isContentEditable) && !(r && r.contains(el)));
  }
  function findTextNode(re) {
    const scopes = [document.body, ...deepEls(document).filter(e => e.shadowRoot).map(e => e.shadowRoot)].filter(Boolean);
    for (const sc of scopes) {
      const tw = document.createTreeWalker(sc, NodeFilter.SHOW_TEXT); let n;
      while ((n = tw.nextNode())) { if (re.test(n.textContent) && !(ownRoot() && ownRoot().contains(n))) return n; }
    }
    return null;
  }
  function getEd() {
    const all = editableRoots().map(el => ({
      root: el,
      len: el.textContent.trim().length,
      bracket: !!findBracket(el),
      visible: (() => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; })()
    }));
    const good = all.filter(x => x.len > 0), pref = good.filter(x => MARK_RE.test(x.root.textContent));
    // Metin henüz boşsa [ ] yer tutucusunu taşıyan editör, hedef editördür.
    const markedEmpty = all.filter(x => x.bracket && x.visible);
    const pool = pref.length ? pref : good.length ? good : markedEmpty.length ? markedEmpty : all;
    pool.sort((x, y) =>
      (Number(y.bracket) - Number(x.bracket)) ||
      (Number(y.visible) - Number(x.visible)) ||
      (y.len - x.len)
    );
    return { best: pool[0] || null, all };
  }
  function findWrapper(rt, re) {
    const tw = document.createTreeWalker(rt, NodeFilter.SHOW_TEXT); let n;
    while ((n = tw.nextNode())) {
      if (!re.test(n.textContent)) continue;
      let a = n.parentElement;
      while (a && a !== rt) { const c = getComputedStyle(a, '::before').content; if (c && c.includes('[')) return a; a = a.parentElement; }
      return n.parentElement;
    }
    return null;
  }
  function findBracket(rt) {
    if (!rt) return null;
    // EBYS şablonundaki [ ] yer tutucu bazen editörün kendisinin ::before içeriğidir.
    // Bu nedenle yalnızca alt öğeleri değil, contenteditable kökünü de kontrol et.
    const nodes = [rt, ...rt.querySelectorAll('*')];
    return nodes.find(el => {
      try {
        const c = getComputedStyle(el, '::before').content;
        return c && c !== 'none' && c !== 'normal' && c.includes('[');
      } catch (_) { return false; }
    }) || null;
  }
  const chainOf = (n, rt) => { const o = []; for (let a = n; a && o.length < 8; a = a.parentElement) { const ce = a.getAttribute && a.getAttribute('contenteditable'); o.push(a.tagName + (a.className && typeof a.className === 'string' ? '.' + a.className.split(' ')[0].slice(0, 18) : '') + (ce !== null ? '[ce=' + ce + ']' : '') + (a.isContentEditable ? '*' : '')); if (a === rt) break; } return o.join(' < '); };
  function clickAt(el) {
    const r = el.getBoundingClientRect(), x = Math.round(r.left + r.width / 2), y = Math.round(r.top + r.height / 2);
    [['pointerdown', 1], ['mousedown', 1], ['pointerup', 0], ['mouseup', 0], ['click', 0]].forEach(([t, b]) => {
      const C = t.startsWith('pointer') ? PointerEvent : MouseEvent;
      el.dispatchEvent(new C(t, { bubbles: true, cancelable: true, composed: true, view: window, clientX: x, clientY: y, button: 0, buttons: b, detail: 1, pointerId: 1, pointerType: 'mouse', isPrimary: true }));
    });
  }
  // kullanıcının editördeki son imleci
  document.addEventListener('selectionchange', () => {
    const sl = getSelection(); if (!sl || !sl.rangeCount) return;
    const n = sl.anchorNode, el = n && (n.nodeType === 1 ? n : n.parentElement);
    if (el && el.isContentEditable && !(ownRoot() && ownRoot().contains(el))) window.__ebysxRange = sl.getRangeAt(0).cloneRange();
  });
  function probeLocal() {
    const { best, all } = getEd(), tn = findTextNode(PH_RE), sl = getSelection();
    const ready = !!(tn || (best && (findWrapper(best.root, /İlgi sayılı dilekçe|Metni buraya yazınız/) || findBracket(best.root))) || (best && sl && sl.rangeCount && best.root.contains(sl.anchorNode)));
    return { fid: FID, top: IS_TOP, url: location.href.slice(0, 70), vw: innerWidth, vh: innerHeight,
      editables: all.map(x => x.root.tagName + '.' + String(x.root.className).slice(0, 16) + ':' + x.len),
      len: best ? best.len : -1, ph: !!tn, phChain: tn ? chainOf(tn.parentElement, null) : '', ready,
      hasText: !!(best && /İlgi sayılı dilekçe ile/.test(best.root.textContent)) || !!(document.body && /İlgi sayılı dilekçe ile/.test(document.body.textContent)),
      cursor: !!(best && sl && sl.rangeCount && best.root.contains(sl.anchorNode)), saved: !!window.__ebysxRange };
  }
  // DevExpress RichEdit (dxreControl) için gerçek editör komutunu bul.
  function richEditInstances() {
    const out = [], seen = new Set();
    const add = x => { if (x && !seen.has(x)) { seen.add(x); out.push(x); } };
    const wins = [window];
    try { if (window.parent && window.parent !== window) wins.push(window.parent); } catch (_) {}
    try { if (window.top && !wins.includes(window.top)) wins.push(window.top); } catch (_) {}
    for (const w of wins) {
      try {
        const c = w.ASPxClientControl && w.ASPxClientControl.GetControlCollection && w.ASPxClientControl.GetControlCollection();
        if (c) {
          if (typeof c.GetControls === 'function') c.GetControls().forEach(add);
          if (typeof c.GetByName === 'function') {
            for (const n of Object.keys(w).filter(k => /rich|edit|dxre/i.test(k))) { try { add(c.GetByName(n)); } catch (_) {} }
          }
        }
        for (const k of Object.keys(w)) {
          if (!/rich|edit|dxre/i.test(k)) continue;
          try { const v = w[k]; if (v && typeof v === 'object') add(v); } catch (_) {}
        }
      } catch (_) {}
    }
    return out;
  }
  function insertViaRichEdit(text) {
    for (const ed of richEditInstances()) {
      try {
        const cmd = ed.commands && ed.commands.insertText;
        if (cmd && typeof cmd.execute === 'function') { cmd.execute(text); return 'commands.insertText'; }
        if (ed.commands && ed.commands.pasteFromClipboard && typeof ed.commands.pasteFromClipboard.execute === 'function') {
          ed.commands.pasteFromClipboard.execute(); return 'commands.pasteFromClipboard';
        }
      } catch (_) {}
    }
    return null;
  }
  async function insertLocal(m) {
    const { html, plain, auto } = m, log = [];
    const tn = findTextNode(PH_RE);
    let ed = getEd().best, hold = tn ? tn.parentElement : null;
    if (hold && !hold.isContentEditable) { log.push('yer tutucu yazılabilir değil, tıklanıyor'); clickAt(hold); await sleep(500); ed = getEd().best; }
    const rt = ed ? ed.root : (document.body);
    const wrapFound = ed ? (findWrapper(rt, /İlgi sayılı dilekçe|Metni buraya yazınız/) || findBracket(rt)) : null;
    const wrap = wrapFound || (hold && rt.contains(hold) ? hold : rt);
    const hasTxt = () => /İlgi sayılı dilekçe ile/.test(rt.textContent);
    const sl = () => getSelection();
    // EBYS'nin dxreControl alanı görünür sayfayı canvas olarak, klavye hedefini 0x0 iframe olarak tutabilir.
    // Bu durumda DOM'a HTML basmak yerine DevExpress RichEdit komutunu kullan.
    if (ed && ed.root.tagName === 'BODY' && sl().rangeCount && rt.contains(sl().anchorNode)) {
      const via = insertViaRichEdit(plain);
      if (via) return { fid: FID, how: via, log: ['DevExpress RichEdit komutu çağrıldı; gizli klavye iframe hedefi kullanıldı'] };
    }
    const selectNode = node => { const r = document.createRange(); r.selectNodeContents(node); if (node === rt && rt.textContent.trim()) r.collapse(false); sl().removeAllRanges(); sl().addRange(r); };
    log.push('KÖK=' + chainOf(rt, null).slice(0, 80) + ' | YER TUTUCU=' + (tn ? chainOf(tn.parentElement, rt) : 'yok') + ' | BÖLGE=' + chainOf(wrap, rt));
    if (ed) (rt.tagName === 'BODY' ? window : rt).focus();
    if (!auto) {   // elle: kullanıcının imleci
      const inRoot = sl().rangeCount && rt.contains(sl().anchorNode);
      if (!inRoot && window.__ebysxRange && rt.contains(window.__ebysxRange.commonAncestorContainer)) { sl().removeAllRanges(); sl().addRange(window.__ebysxRange); }
      if (sl().rangeCount && rt.contains(sl().anchorNode)) { document.execCommand('insertHTML', false, html); if (hasTxt()) return { fid: FID, how: 'imleç konumu', log }; }
    }
    const tries = [
      ['insertHTML(bölge)', () => { selectNode(wrap); return document.execCommand('insertHTML', false, html); }],
      ['insertHTML(yer tutucu metni)', () => { if (!tn) return false; const r = document.createRange(); r.selectNodeContents(tn); sl().removeAllRanges(); sl().addRange(r); return document.execCommand('insertHTML', false, html); }],
      // dxreInputTarget iframe'inin BODY alanı 0x0 olsa da RichEdit'in klavye hedefidir.
      // HTML komutu etkisiz kalırsa seçili imlece düz metin komutunu da uygula.
      ['insertText(klavye hedefi)', () => { selectNode(wrap); return document.execCommand('insertText', false, plain); }],
      ['paste olayı', () => { selectNode(wrap); const dt = new DataTransfer(); dt.setData('text/html', html); dt.setData('text/plain', plain); const tgt = (wrap.closest && wrap.closest('[contenteditable=true]')) || rt; const ev = new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }); tgt.dispatchEvent(ev); return ev.defaultPrevented; }],
      ['doğrudan DOM', () => { const t = (hold && hold !== rt) ? hold : (wrap !== rt ? wrap : null); if (!t) return false; t.innerHTML = html; t.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertFromPaste' })); rt.dispatchEvent(new Event('change', { bubbles: true })); return true; }],
    ];
    for (const [name, fn] of tries) {
      let r; try { r = fn(); } catch (e) { r = 'hata:' + e.message; }
      await sleep(300);
      const ok = hasTxt(); log.push(name + ' → döndü=' + r + ' metin var=' + ok);
      if (ok) return { fid: FID, how: name, log };
    }
    return { fid: FID, how: null, log };
  }
  // çerçeveler arası haberleşme: üst sayfa sorar, her çerçeve (iç içe dahil) kendi belgesi için cevaplar
  window.addEventListener('message', async e => {
    const m = e.data;
    if (!m || typeof m !== 'object') return;
    if (m.ebysx === 1 && ((!IS_TOP && e.source === window.parent) || (IS_TOP && e.source === window))) {
      for (let i = 0; i < window.frames.length; i++) { try { window.frames[i].postMessage(m, '*'); } catch (_) {} }
      try {
        if (m.t === 'probe') window.top.postMessage({ ebysx: 2, id: m.id, r: probeLocal() }, '*');
        else if (m.t === 'ilgi') {
          const reply = r => window.top.postMessage({ ebysx: 2, id: m.id, r: { fid: FID, ilgi: true, n: 0, ...r } }, '*');
          try {
            const el = document.documentElement;
            const normI = v => String(v || '').replace(/\s+/g, ' ').trim();
            const visI = x => { const b = x.getBoundingClientRect(); return b.width > 0 && b.height > 0; };
            const waitI = ms => new Promise(r2 => setTimeout(r2, ms));
            const askGelen = () => {
              el.setAttribute('data-ebysx-net-q', JSON.stringify({ kind: 'gelen' }));
              el.removeAttribute('data-ebysx-net-r');
              document.dispatchEvent(new Event('ebysx-net-find'));
              try { return (JSON.parse(el.getAttribute('data-ebysx-net-r') || 'null') || {}).gelen || []; } catch (_) { return []; }
            };
            const RE = /(\d{2}\.\d{2}\.\d{4})\s+tarihli\s+(?!ve\s)/i;
            const inputs = [...document.querySelectorAll('dx-sortable input.form-control[maxlength="255"]')].filter(i => visI(i) && RE.test(i.value) && !/kayıt sayılı/i.test(i.value));
            if (!inputs.length) { reply({ ok: true, log: 'düzeltilecek ilgi yok' }); }
            else {
              const trTarih = iso => { const mm = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso || ''); return mm ? mm[3] + '.' + mm[2] + '.' + mm[1] : ''; };
              const noFor = tarih => { const s2 = [...new Set(askGelen().filter(g => trTarih(g.tarih) === tarih).map(g => g.no))]; return s2; };
              const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
              const logs = []; let done = 0;
              for (const inp of inputs) {
                const tarih = RE.exec(inp.value)[1];
                let nos = noFor(tarih);
                if (!nos.length) {
                  // EBYS evrak ayrıntısını henüz çekmediyse: göz düğmesini aç, yanıt gelince kapat.
                  const row = inp.closest('div.d-flex.justify-content-center') || inp.parentElement;
                  const eye = row && [...row.querySelectorAll('button[title="Önizleme"]')].find(visI);
                  if (eye) {
                    eye.click();
                    for (let k = 0; k < 40 && !nos.length; k++) { await waitI(150); nos = noFor(tarih); }
                    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', keyCode: 27, which: 27, bubbles: true }));
                    await waitI(400);
                    const cb = [...document.querySelectorAll('.btn-close, button[aria-label="Kapat"], button[aria-label="Close"], button[title="Kapat"], .dx-closebutton')].filter(visI)[0];
                    if (cb) { cb.click(); logs.push('ayrıntı penceresi kapatıldı'); }
                    logs.push('göz düğmesiyle çekildi');
                  } else logs.push('göz düğmesi bulunamadı');
                }
                if (nos.length !== 1) { logs.push(tarih + ': evrak no ' + (nos.length ? 'birden fazla (' + nos.join(',') + ')' : 'bulunamadı') + ', cümle değiştirilmedi'); continue; }
                const yeni = inp.value.replace(RE, '$1 tarihli ve ' + nos[0] + ' kayıt sayılı ');
                inp.focus();
                setter.call(inp, yeni);
                inp.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: null }));
                inp.dispatchEvent(new Event('change', { bubbles: true }));
                inp.dispatchEvent(new Event('blur', { bubbles: true }));
                logs.push('"' + yeni + '"'); done++;
              }
              reply({ ok: done === inputs.length, n: done, total: inputs.length, log: logs.join(' | ') });
            }
          } catch (err) { reply({ ok: false, log: 'hata: ' + (err.message || String(err)) }); }
        }
        else if (m.t === 'net') {
          const el = document.documentElement;
          el.setAttribute('data-ebysx-net-q', JSON.stringify({ needle: m.needle }));
          el.removeAttribute('data-ebysx-net-r');
          document.dispatchEvent(new Event('ebysx-net-find'));
          const raw = el.getAttribute('data-ebysx-net-r');
          let rr; try { rr = raw ? JSON.parse(raw) : null; } catch (_) { rr = null; }
          window.top.postMessage({ ebysx: 2, id: m.id, r: { fid: FID, net: true, url: location.href.slice(0, 100), mark: el.getAttribute('data-ebysx-net') || 'YOK', ...(rr || { nohook: true }) } }, '*');
        }
        else if (m.t === 'dagitim') {
          const normD = v => String(v || '').replace(/\s+/g, ' ').trim().toLocaleLowerCase('tr');
          const visD = el => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== 'hidden'; };
          const clickD = el => {
            el.scrollIntoView({ block: 'center', inline: 'center' });
            const r = el.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2;
            for (const [t,b] of [['pointerdown',1],['mousedown',1],['pointerup',0],['mouseup',0],['click',0]]) {
              const C = t.startsWith('pointer') ? PointerEvent : MouseEvent;
              el.dispatchEvent(new C(t,{bubbles:true,cancelable:true,composed:true,view:window,clientX:x,clientY:y,button:0,buttons:b,detail:1}));
            }
          };
          const leafD = re => [...document.querySelectorAll('body *')].filter(n => visD(n) && n.children.length <= 1 && re.test(normD(n.textContent)));
          const waitD = ms => new Promise(r => setTimeout(r,ms));
          const resultD = async () => {
            // Ağaç zaten açılmışsa accordion başlığını aramadan hedef kurumu doğrudan seç.
            const treeNow = document.querySelector('#ilgiliyertreeView');
            const targetNow = treeNow?.querySelector('li[role="treeitem"][data-item-id="98473618"]');
            if (targetNow && visD(targetNow)) {
              const clickTarget = targetNow.querySelector('div[role="button"]') || targetNow.querySelector('.ilgiliYerAdi') || targetNow;
              clickD(clickTarget); await waitD(900);
              return {ok:true,log:'Açık kurum ağacından BURSA KADASTRO MÜDÜRLÜĞÜ seçildi (98473618).'};
            }
            const exists = leafD(/^bursa kadastro müdürlüğü$/i);
            if (exists.length) return {ok:true,log:'Kurum zaten bu çerçevede listede.'};
            // Dağıtımlar accordion başlığı: aria-controls yanında metin ve panel ilişkisiyle de ara.
            const acc = [...document.querySelectorAll('button.accordion-button[aria-controls="GidecegiYerler"], button[aria-controls="GidecegiYerler"], button[data-bs-target="#GidecegiYerler"]')]
              .find(b => visD(b) && /dağıtım/i.test(normD(b.textContent)));
            if (!acc) return {ok:false,log:'Bu çerçevede Dağıtımlar başlığı bulunamadı. GidecegiYerler paneli=' + !!document.getElementById('GidecegiYerler') + ', kurum ağacı=' + !!document.querySelector('#ilgiliyertreeView') + ', belge başlıkları=' + [...document.querySelectorAll('button.accordion-button')].map(b => normD(b.textContent)).slice(0,8).join(' | ')};
            if (acc.getAttribute('aria-expanded') !== 'true') { clickD(acc); await waitD(500); }
            const panel = document.getElementById('GidecegiYerler');
            if (!panel) return {ok:false,log:'Dağıtımlar başlığı bulundu ancak GidecegiYerler paneli bulunamadı.'};
            // Panel içindeki kurum ekleme dropdown'u.
            let btn = [...panel.querySelectorAll('.dx-dropdownbutton-action[aria-haspopup="listbox"]')]
              .filter(visD)
              .find(b => b.querySelector('.fa-store') || b.querySelector('.dx-icon-spindown'));
            if (!btn) return {ok:false,log:'Dağıtımlar paneli açıldı ancak içindeki kurum ekleme düğmesi bulunamadı.'};
            if (btn.getAttribute('aria-expanded') !== 'true') { clickD(btn); await waitD(500); }
            let opt=leafD(/^kurum\s*\/?\s*kuruluş$/i)[0];
            if(!opt) return {ok:false,log:'Ekle menüsü açıldı fakat Kurum/Kuruluş seçeneği bulunamadı.'};
            clickD(opt); await waitD(600);
            const yer = [...document.querySelectorAll('input[placeholder="Dağıtım Yeri Seçiniz"][role="combobox"]')].find(visD);
            if(!yer) return {ok:false,log:'Kurum/Kuruluş seçildi fakat Dağıtım Yeri Seçiniz açılır alanı bulunamadı.'};
            // Bu alan readonly DevExtreme combobox; içine yazılmaz, kurum ağacı açılır.
            if(yer.getAttribute('aria-expanded') !== 'true') { clickD(yer); await waitD(700); }
            await waitD(500);
            // Önce kurum ağacında hedef kurumun kendisini ID ile ara.
            // Kullanıcının paylaştığı DOM'da ağaç zaten genişletilmiş ve hedef satır 98473618 olarak mevcut.
            const tree = document.querySelector('#ilgiliyertreeView');
            let hit = tree?.querySelector('li[role="treeitem"][data-item-id="98473618"]');
            if (hit && visD(hit)) {
              const target = hit.querySelector('div[role="button"]') || hit.querySelector('.ilgiliYerAdi') || hit;
              clickD(target); await waitD(900);
              return {ok:true,log:'BURSA KADASTRO MÜDÜRLÜĞÜ doğrudan kurum ağacından seçildi (98473618).'};
            }
            // Hedef satır DOM'da yoksa hiyerarşi aramasını kullan.
            const findSB = () => [...document.querySelectorAll('input[placeholder="Hiyerarşi içinde arama yap"], input[aria-label="Hiyerarşi içinde arama yap"]')].find(visD);
            let searchBox = findSB();
            const acLog = ['yer.aria-expanded=' + yer.getAttribute('aria-expanded')];
            if (!searchBox) {   // açılır liste açılmadıysa sağdaki ok düğmesini dene
              const okBtn = (yer.closest('.dx-dropdowneditor, .dx-texteditor, .dx-widget') || yer.parentElement)?.querySelector('.dx-dropdowneditor-button, .dx-dropdowneditor-icon, .dx-button');
              if (okBtn) { clickD(okBtn); acLog.push('ok-düğmesi'); await waitD(900); searchBox = findSB(); } else acLog.push('ok-düğmesi-yok');
            }
            if (!searchBox) {   // klavye ile aç: Alt+Aşağı Ok
              yer.focus();
              yer.dispatchEvent(new KeyboardEvent('keydown',{bubbles:true,cancelable:true,key:'ArrowDown',code:'ArrowDown',keyCode:40,which:40,altKey:true}));
              acLog.push('alt+aşağı'); await waitD(900); searchBox = findSB();
            }
            if (!searchBox) {   // son kez: alanı yeniden tıkla
              clickD(yer); acLog.push('yeniden-tık'); await waitD(900); searchBox = findSB();
            }
            if(!searchBox) return {ok:false,log:'Kurum ağacı/arama kutusu açılamadı. Adımlar=' + acLog.join(',') + '; ağaç=' + !!document.querySelector('#ilgiliyertreeView') + '; popup=' + document.querySelectorAll('.dx-overlay-content').length + '; arama-placeholder-sayısı=' + document.querySelectorAll('input[placeholder*="Hiyerarşi"]').length};
            const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set;
            const findHit = () => {
              const t = document.querySelector('#ilgiliyertreeView');
              if (!t) return null;
              const byId = t.querySelector('li[role="treeitem"][data-item-id="98473618"]');
              if (byId && visD(byId)) return byId;
              return [...t.querySelectorAll('li[role="treeitem"]')].find(li => visD(li) &&
                normD(li.querySelector('.ilgiliYerAdi')?.textContent || li.getAttribute('aria-label')).startsWith('bursa kadastro müdürlüğü')) || null;
            };
            const waitHit = async ms => { const t0 = Date.now(); while (Date.now() - t0 < ms) { const h = findHit(); if (h) return h; await waitD(150); } return null; };
            const keyD = (el, type, key, code) => el.dispatchEvent(new KeyboardEvent(type,{bubbles:true,cancelable:true,key,code,keyCode:code,which:code}));
            const typeInto = async txt => {
              searchBox.focus();
              setter.call(searchBox,'');
              searchBox.dispatchEvent(new InputEvent('input',{bubbles:true,inputType:'deleteContentBackward',data:null}));
              for (const ch of txt) {
                keyD(searchBox,'keydown',ch,ch.charCodeAt(0));
                setter.call(searchBox,searchBox.value + ch);
                searchBox.dispatchEvent(new InputEvent('input',{bubbles:true,inputType:'insertText',data:ch}));
                keyD(searchBox,'keyup',ch,ch.charCodeAt(0));
                await waitD(35);
              }
              searchBox.dispatchEvent(new Event('change',{bubbles:true}));
            };
            // Arama düğmesi (büyüteç): arama kutusunun yanındaki, yıldız (favori) olmayan düğme.
            const findSearchBtn = () => {
              let box = searchBox.parentElement;
              for (let i = 0; i < 4 && box; i++, box = box.parentElement) {
                const bs = [...box.querySelectorAll('button')].filter(visD);
                if (bs.length) {
                  return bs.find(b => /search|magnif/i.test(b.innerHTML)) || bs.find(b => !/fa-star/i.test(b.innerHTML)) || null;
                }
              }
              return null;
            };
            hit = null; const used = [];
            for (const q of ['bursa kadastro', 'BURSA KADASTRO MÜDÜRLÜĞÜ']) {
              await typeInto(q);
              used.push('yaz:' + q);
              hit = await waitHit(2000);
              if (!hit) {                       // Enter ile aramayı tetikle
                keyD(searchBox,'keydown','Enter',13); keyD(searchBox,'keypress','Enter',13); keyD(searchBox,'keyup','Enter',13);
                used.push('Enter');
                hit = await waitHit(2500);
              }
              if (!hit) {                       // büyüteç düğmesine tıkla
                const sb = findSearchBtn();
                if (sb) { clickD(sb); used.push('büyüteç'); hit = await waitHit(3500); }
                else used.push('büyüteç-yok');
              }
              if (hit) break;
            }
            if(!hit) {
              const gor = [...document.querySelectorAll('#ilgiliyertreeView li[role="treeitem"]')].filter(visD)
                .slice(0,8).map(li => normD(li.querySelector('.ilgiliYerAdi')?.textContent || li.getAttribute('aria-label')).slice(0,40)).join(' | ');
              return {ok:false,log:'Arama yapıldı ama BURSA KADASTRO MÜDÜRLÜĞÜ (98473618) satırı görünmedi. Adımlar=' + used.join(',') + '; kutu="' + searchBox.value + '"; görünen satırlar=' + (gor || 'yok')};
            }
            // Satırı seç: yıldız (favori) düğmesine değil, kurum adına tıkla. Seçim olunca açılır liste kapanır.
            const cands = [hit.querySelector('.ilgiliYerAdi'), hit.querySelector('div[role="button"]:not(.favori *)'), hit.querySelector('.dx-treeview-item'), hit]
              .filter(Boolean);
            const secildi = () => !document.contains(searchBox) || !visD(searchBox);
            for (const c of cands) {
              clickD(c); await waitD(900);
              if (secildi()) return {ok:true,log:'BURSA KADASTRO MÜDÜRLÜĞÜ aranıp seçildi (98473618). Adımlar=' + used.join(',')};
            }
            return {ok:false,log:'Satır bulundu ve tıklandı ama liste kapanmadı (seçim doğrulanamadı). Adımlar=' + used.join(',')};
          
          };
          try { const rr=await resultD(); window.top.postMessage({ebysx:2,id:m.id,r:{fid:FID,dagitim:true,...rr}},'*'); }
          catch(err){ window.top.postMessage({ebysx:2,id:m.id,r:{fid:FID,dagitim:true,ok:false,log:'Çerçeve işlem hatası: '+(err.message||String(err))}},'*'); }
        }
        else if (m.t === 'insert' && m.fid === FID) {
          try {
            const result = await insertLocal(m);
            window.top.postMessage({ ebysx: 2, id: m.id, r: result }, '*');
          } catch (err) {
            window.top.postMessage({ ebysx: 2, id: m.id, r: { fid: FID, how: null, log: ['ÇERÇEVE HATASI: ' + (err && err.message ? err.message : String(err))] } }, '*');
          }
        }
      } catch (err) {
        try { window.top.postMessage({ ebysx: 2, id: m.id, r: { fid: FID, how: null, log: ['MESAJ HATASI: ' + (err && err.message ? err.message : String(err))] } }, '*'); } catch (_) {}
      }
    }
  });
  if (!IS_TOP) return;
  // ======== buradan sonrası sadece ana sayfada ========

  const LS = 'ebysx_';
  const get = (k, d) => localStorage.getItem(LS + k) ?? d;
  const set = (k, v) => localStorage.setItem(LS + k, v);
  // Türk alfabesi (29 harf): ç, ğ, ı, ö, ş, ü dahil; q, w, x yok
  const ALL = 'abcçdefgğhıijklmnoöprsştuüvyz'.split('');
  // Mustafakemalpaşa tapu mahalleleri (128; kullanıcının verdiği liste, baş harfleri büyük, Türk alfabesine göre sıralı). Listede yoksa "Diğer" ile elle yazılır.
  const MAHALLELER = ["Ada", "Ağaçlı", "Akarca", "Akçapınar", "Alacaat", "Aliseydi", "Alpağut", "Aralık", "Aşağıbali", "Atariye", "Atatürk", "Ayaz", "Bahariye", "Behram", "Boğazköy", "Bostandere", "Bük", "Camandar", "Çakallar", "Çaltılıbük", "Çamlıca", "Çardakbelen", "Çavuş", "Çeltikçi", "Çırpan", "Çiviliçam", "Çömlekçi", "Çördük", "Dallıca", "Demirdere", "Demireli", "Dere", "Derecik", "Derekadı", "Devecikonağı", "Doğanalan", "Doğancı", "Dorak", "Döllük", "Durumtay", "Eskibalçık", "Eskikızılelma", "Fevzidede", "Fındıcak", "Garipçetekke", "Güller", "Güllüce", "Gündoğdu", "Güveçdere", "Güvem", "Hacıahmet", "Hacıali", "Hamidiye", "Hamidiye(Köy)", "Hamzabey", "Hisaraltı", "Işıklar", "İlyasçılar", "İnatlar", "İncealipınar", "Kabulbaba", "Kadirçeşme", "Kapaklıoluk", "Karacalar", "Karaköy", "Karaoğlan", "Karaorman", "Karapınar", "Kavaklı", "Kayabaşı", "Kazanpınar", "Keltaş", "Kestelek", "Killik", "Kocakoru", "Kosova", "Koşuboğazı", "Kömürcükadı", "Körekem", "Kösehoroz", "Kumkadı", "Kurşunlu", "Lalaşahin", "Lütfiye", "Melik", "Muradiyesarnıç", "Ocaklı", "Onaç", "Orhaniye", "Ormankadı", "Orta", "Osmaniye", "Ovaazatlı", "Ömeraltı", "Paşalar", "Sabribey", "Sarımustafalar", "Selimiye", "Sincansarnıç", "Soğucak", "Soğukpınar", "Söğütalan", "Sünlük", "Şapçı", "Şehriman", "Şerefiye", "Şevketiye", "Şeyhmüftü", "Taşköprü", "Taşpınar", "Tepecik", "Tırnova", "Uğurlupınar", "Üçbeyli", "Vıraca", "Yalıntaş", "Yamanlı", "Yavelli", "Yaylaçayır", "Yeni", "Yenibalçık", "Yenice", "Yenikızılelma", "Yeşilova", "Yoncaağaç", "Yukarıbali", "Yumurcaklı", "Züferbey"].sort((a, b) => a.localeCompare(b, 'tr'));
  // "ATATÜRK" / "atatürk" -> "Atatürk"; İ/I ve ı/i Türkçe kurallarıyla
  const trBaslik = t => String(t || '').trim().split(/\s+/).map(w => w.toLocaleLowerCase('tr').replace(/(^|[(\-\/])(\S)/g, (m, a, b) => a + b.toLocaleUpperCase('tr'))).join(' ');
  // ŞABLONLAR: yeni senaryo eklemek için buraya bir kayıt + buildHtml içinde bir dal ekleyin.
  const SABLONLAR = [
    { id: 'ifraz', ad: 'KYA içi ifraz', ac: 'Tek parselin ifrazı (a, b, c, d ...)', n: 4 },
    { id: 'ifraztest', ad: 'İfraz Test', ac: 'İfraz şablonunun kopyası; Sistem İçi İlgi denemeleri için.', n: 4 },
    { id: 'tevhitifraz', ad: 'KYA içi tevhit + ifraz', ac: 'Parseller önce tevhit edilir ("a" parsel), sonra "a" parsel ifraz edilir (b, c, d ...)', n: 3 },
    { id: 'kyasinir', ad: 'KYA sınırından ifraz', ac: 'Parsel KYA sınırından "a" ve "b" olarak ifraz edilir; "b" parsel (cins değişikliğiyle) c, d, e ... diye ifraz edilir', n: 5, cins: 'Arsa', cinsVar: true },
    { id: 'kyasinirtehvit', ad: 'KYA sınırından tevhit + ifraz', ac: 'Parseller önce tevhit edilerek "a" oluşturulur; ardından KYA sınırından "b" ve "c" olarak ifraz edilir, içeride kalan parsel cins değişikliğiyle d, e, f ... diye ifraz edilir.', n: 5, cins: 'Arsa', cinsVar: true },
  ];
  let CUR = null;                                  // seçili şablon id'si; null = liste görünür
  // tevhitte oluşan parsel "a", ifraz parçaları b'den başlar; KYA sınırında ilk ifraz "a" ve "b", ikinci ifraz c'den başlar
  let KSEN = 'iki';                                  // KYA sınırı şablonu senaryosu: 'iki' = 2 aşamalı, 'tek' = tek ifraz
  let OUT = new Set(['a']);                          // KYA sınırı dışında kalan parsel(ler)
  const LET = () => (CUR === 'tevhitifraz' ? ALL.slice(1) : CUR === 'kyasinirtehvit' ? (KSEN === 'tek' ? ALL.slice(1) : ALL.slice(3)) : CUR === 'kyasinir' ? (KSEN === 'tek' ? ALL : ALL.slice(2)) : ALL);

  const root = document.createElement('div');
  root.id = 'ebysx-root';
  root.innerHTML = `
  <style>
    #ebysx-btn{position:fixed;right:14px;bottom:14px;z-index:2147483647;background:#1565c0;color:#fff;border:0;border-radius:20px;padding:8px 14px;font:600 13px Arial;cursor:pointer;box-shadow:0 2px 8px #0005}
    #ebysx-panel{position:fixed;right:14px;bottom:56px;z-index:2147483647;width:360px;max-height:80vh;overflow:auto;background:#fff;border:1px solid #1565c0;border-radius:8px;padding:10px;font:12px Arial;color:#222;box-shadow:0 4px 16px #0006;display:none}
    #ebysx-panel label{display:block;margin:6px 0 2px;font-weight:600}
    #ebysx-panel input[type=text],#ebysx-panel input[type=number]{width:100%;box-sizing:border-box;padding:4px;border:1px solid #999;border-radius:4px}
    #ebysx-panel .row{display:flex;gap:6px}#ebysx-panel .row>div{flex:1}
    .ebysx-chips{display:flex;flex-wrap:wrap;gap:4px;margin-top:4px}
    .ebysx-chip{border:1px solid #1565c0;border-radius:4px;padding:3px 8px;cursor:pointer;user-select:none;background:#fff;color:#1565c0}
    .ebysx-chip.on{background:#1565c0;color:#fff}
    #ebysx-panel button.act{margin-top:8px;margin-right:6px;padding:6px 10px;border:0;border-radius:4px;background:#2e7d32;color:#fff;cursor:pointer;font-weight:600}
    #ebysx-panel button.act.b{background:#455a64}
      #ebysx-panel h4{margin:10px 0 2px;padding-top:6px;border-top:1px solid #ddd;font:700 12px Arial;color:#1565c0}
    .ebysx-list{max-height:140px;overflow:auto;border:1px solid #ccc;border-radius:4px;margin-top:4px;display:none}
    .ebysx-list div{padding:4px 6px;cursor:pointer;border-bottom:1px solid #eee}.ebysx-list div:hover{background:#e3f2fd}
    .ebysx-sel{margin-top:3px;color:#2e7d32;font-weight:600}
    .ebysx-mbtn{width:100%;box-sizing:border-box;text-align:left;padding:5px 6px;border:1px solid #bbb;border-radius:4px;font:13px Arial;background:#fff;color:#222;cursor:pointer;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
    .ebysx-mbtn:after{content:' ▾';color:#1565c0}
    .ebysx-mpop{position:absolute;left:0;top:100%;z-index:5;width:250px;background:#fff;border:1px solid #1565c0;border-radius:6px;box-shadow:0 4px 14px #0004;padding:6px}
    .ebysx-mpop input{margin:0 0 4px 0}
    #x-mah-list{max-height:220px;overflow:auto}
    .ebysx-mitem{padding:5px 8px;cursor:pointer;border-radius:3px;font-size:13px}
    .ebysx-mitem.act{background:#1565c0;color:#fff}.ebysx-mitem:hover{background:#e3f2fd;color:#000}.ebysx-mitem.act:hover{background:#1565c0;color:#fff}
    .ebysx-mitem.diger{border-top:1px solid #ddd;margin-top:3px;color:#1565c0;font-weight:600}.ebysx-mitem.diger.act{color:#fff}
    .ebysx-mitem.yok{color:#888;cursor:default}
    .ebysx-card{border:1px solid #1565c0;border-radius:6px;padding:8px 10px;margin:6px 0;cursor:pointer;background:#f5f9ff}
    .ebysx-card:hover{background:#e3f2fd}.ebysx-card b{display:block;color:#1565c0;font-size:13px}.ebysx-card span{color:#555}
  </style>
  <button id="ebysx-btn">📝 İfraz Doldur</button>
  <div id="ebysx-panel">
   <div id="x-home">
    <div style="font:700 13px Arial;color:#1565c0;margin-bottom:4px">Şablon seçin</div>
    <div id="x-cards"></div>
   </div>
   <div id="x-import" style="display:none">
    <div class="row" style="align-items:center"><button class="act b" id="x-import-back" style="margin:0;flex:0 0 auto">← Şablonlar</button><div style="font-weight:700;color:#1565c0">İş Takip Üstyazı Aktarımı</div></div>
    <p style="line-height:1.45;color:#555">İş-Takip programında <b>EBYS Üstyazı</b> penceresinden kopyaladığınız kodu buraya yapıştırın.</p>
    <h4>Standart Dosya Planı</h4>
    <div class="row"><div><input type="text" id="x-is-dq" placeholder="Kod, örn. 115.01.08"></div><button class="act" id="x-is-dsec" style="margin:0">Seç</button><button class="act b" id="x-is-dlist" style="margin:0">Listele</button></div>
    <div class="ebysx-list" id="x-is-dl"></div><div class="ebysx-sel" id="x-is-dsel"></div>
    <h4>Rota</h4>
    <div class="row"><div><input type="text" id="x-is-rq" placeholder="Rota adı, örn. Encümen"></div><button class="act" id="x-is-rsec" style="margin:0">Seç</button><button class="act b" id="x-is-rlist" style="margin:0">Listele</button></div>
    <div class="ebysx-list" id="x-is-rl"></div><div class="ebysx-sel" id="x-is-rsel"></div>
    <label>İş-Takip aktarım kodu</label>
    <textarea id="x-is-kod" rows="5" style="width:100%;box-sizing:border-box;font:11px monospace" placeholder="IS-TAKIP-EBYS1:..."></textarea>
    <button class="act" id="x-is-oku">Kodu Oku</button>
    <div id="x-is-onizleme" style="display:none;margin-top:8px;padding:8px;border:1px solid #b7cce5;border-radius:5px;background:#f5f9ff;white-space:pre-wrap;max-height:190px;overflow:auto"></div>
    <button class="act" id="x-is-aktar" style="display:none;background:#1565c0">EBYS'ye Aktar</button>
    <div id="x-is-durum" style="margin-top:8px;color:#555;white-space:pre-wrap"></div>
   </div>
   <div id="x-form" style="display:none">
    <div class="row" style="align-items:center"><button class="act b" id="x-back" style="margin:0;flex:0 0 auto">← Şablonlar</button><div id="x-tname" style="font-weight:700;color:#1565c0"></div></div>
    <div class="row">
      <div style="position:relative"><label>Mahalle</label>
        <button type="button" class="ebysx-mbtn" id="x-mah-btn">— Mahalle seçin —</button>
        <div class="ebysx-mpop" id="x-mah-pop" style="display:none"><input type="text" id="x-mah-q" placeholder="Ara… (örn. ke)" autocomplete="off"><div id="x-mah-list"></div></div>
        <input type="text" id="x-mah" placeholder="Mahalle adını yazın" style="display:none"></div>
      <div><label>Ada (boşsa yazılmaz)</label><input type="text" id="x-ada"></div>
      <div class="t-ifraz"><label>Parsel</label><input type="text" id="x-par"></div>
    </div>
    <div class="t-tevhit" style="display:none"><label>Tevhit edilecek parseller (virgülle: 1206, 1207)</label><input type="text" id="x-pars"></div>
    <label>Konu</label><input type="text" id="x-konu">
    <div class="row">
      <div><label>Onay Makamı</label><input type="text" id="x-onay"></div>
      <div><label>OLUR alanı</label><input type="text" id="x-olur"></div>
    </div>
    <label>Plan (metindeki plan ifadesi)</label><input type="text" id="x-plan">
    <label>Alan (ör. kırsal yerleşme alanında)</label><input type="text" id="x-alan">
    <div class="t-kya" style="display:none">
      <label>Senaryo</label><div class="ebysx-chips" id="x-sen"></div>
      <label>KYA sınırı dışında kalan parsel</label><div class="ebysx-chips" id="x-out"></div>
    </div>
    <div id="x-cinsblk">
      <label><input type="checkbox" id="x-cinsvar"> Cins değişikliği var</label>
      <label>Yeni cins</label><input type="text" id="x-cins">
    </div>
    <div class="row">
      <div><label><span id="x-nlbl">İfraz sayısı</span>: <b id="x-nv" style="color:#1565c0;font-size:14px">4</b></label><input type="range" id="x-n" min="1" max="29" step="1" value="4" style="padding:0;height:22px"></div>
    </div>
    <div class="ebysx-chips" id="x-chips"></div>
    <button class="act" id="x-metin">Metin + Konu</button><button class="act b" id="x-onaybtn">Onay + Olur</button><button class="act b" id="x-evrakbtn">Evrak Ada/Parsel</button><button class="act b" id="x-prevbtn">Metni göster</button>
    <div id="x-ilgi-fields" style="display:none;border:1px solid #d1c4e9;background:#faf7ff;border-radius:6px;padding:7px;margin:7px 0">
      <b style="display:block;color:#6a1b9a;margin-bottom:5px">Sistem İçi İlgi</b>
      <div class="row">
        <div><label>İlgi Kişi/Kurum/Yer</label><input type="text" id="x-ilgi-kisi" placeholder="Elle yazın veya kayıtlılardan seçin" autocomplete="off">
          <div style="display:flex;gap:5px;margin-top:5px"><button type="button" class="act b" id="x-ilgi-kisi-ac" style="margin:0;flex:1">Kayıtlıları Göster ▾</button><button type="button" class="act" id="x-ilgi-kisi-ekle" style="margin:0">+ Listeye Ekle</button><button type="button" class="act b" id="x-ilgi-kisi-temizle" style="margin:0">Temizle</button></div>
          <div id="x-ilgi-kisi-pop" style="display:none;position:relative;margin-top:4px;border:1px solid #b39ddb;border-radius:5px;background:#fff;padding:6px;box-shadow:0 2px 7px #0002">
            <input type="text" id="x-ilgi-kisi-ara" placeholder="Kayıtlılarda ara..." autocomplete="off" style="margin-bottom:5px">
            <div id="x-ilgi-kisi-liste" style="max-height:145px;overflow:auto"></div>
          </div>
        </div>
        <div><label>Evrak No</label><input type="text" id="x-ilgi-evrakno" inputmode="numeric" placeholder="Örn. 29788"></div>
      </div>
    </div>
    <button class="act b" id="x-ilgi-test" style="display:none;background:#6a1b9a">Sistem İçi İlgi Testi</button>
    <h4 class="ebysx-sel" style="user-select:text;-webkit-user-select:text">Teşhis (sorun olursa kopyalayıp gönderin)</h4><textarea id="x-dbg" rows="5" style="width:100%;box-sizing:border-box;font:10px monospace;user-select:text;-webkit-user-select:text;cursor:text;pointer-events:auto" readonly></textarea><button class="act b" id="x-cp" style="margin:2px 0">Kopyala</button><button class="act b" id="x-clr" style="margin:2px 0">Temizle</button><div style="margin-top:4px"><input type="text" id="x-net-q" placeholder="Evrak no (örn. 29542)" style="width:55%;box-sizing:border-box;padding:3px;border:1px solid #999;border-radius:4px"> <button class="act b" id="x-net" style="margin:2px 0">Ağda ara</button> <button class="act b" id="x-ilgi" style="margin:2px 0">İlgiyi düzelt</button></div>
    <h4>Standart Dosya Planı</h4>
    <div class="row"><div><input type="text" id="x-dq" placeholder="kod, örn. 115.01.08"></div><button class="act" id="x-dsec" style="margin:0">Seç</button><button class="act b" id="x-dlist" style="margin:0">Listele</button></div>
    <div class="ebysx-list" id="x-dl"></div><div class="ebysx-sel" id="x-dsel"></div>
    <h4>Rota</h4>
    <div class="row"><div><input type="text" id="x-rq" placeholder="rota adı, örn. Encümen"></div><button class="act" id="x-rsec" style="margin:0">Seç</button><button class="act b" id="x-rlist" style="margin:0">Listele</button></div>
    <div class="ebysx-list" id="x-rl"></div><div class="ebysx-sel" id="x-rsel"></div>
    <h4>Ek</h4>
    <input type="text" id="x-ek" value="1 adet dosya">
    <button class="act b" id="x-ekbtn">Fiziksel ek ekle</button>
    <h4>&nbsp;</h4>
    <button class="act" id="x-hepsi" style="background:#c62828">Hepsini doldur</button>
   </div>
  </div>`;
  document.body.appendChild(root);
  const $ = id => root.querySelector('#' + id);

  // kayıtlı varsayılanlar
  $('x-konu').value = get('konu', 'İmar Uygulaması');
  $('x-onay').value = get('onay', "BELEDİYE BAŞKANLIĞI'NA");
  $('x-olur').value = get('olur', 'ENCÜMENE');
  $('x-plan').value = get('plan', 'Bursa 2020 yılı 1/100.000 ölçekli Çevre Düzeni Planında ‘6.2.2. Kırsal Yerleşme Alanı’');
  $('x-alan').value = get('alan', 'kırsal yerleşme alanında');
  $('x-cins').value = get('cins', '');
  $('x-mah').value = trBaslik(get('mah', ''));
  // Mahalle: aramalı açılır liste. Üstte arama kutusu, yazdıkça anlık süzer (Türkçe karakterden bağımsız: "cirpan" = "Çırpan").
  (function () {
    const btn = $('x-mah-btn'), pop = $('x-mah-pop'), q = $('x-mah-q'), list = $('x-mah-list'), tx = $('x-mah');
    const kati = t => String(t).toLocaleLowerCase('tr').replace(/ç/g, 'c').replace(/ğ/g, 'g').replace(/ı/g, 'i').replace(/ö/g, 'o').replace(/ş/g, 's').replace(/ü/g, 'u').replace(/â/g, 'a').replace(/î/g, 'i').replace(/û/g, 'u');
    let gorunen = [], act = 0;
    const kapat = () => { pop.style.display = 'none'; };
    const sec = ad => {
      if (ad === '__diger') { btn.textContent = 'Diğer (elle yaz)'; tx.value = ''; tx.style.display = ''; kapat(); tx.focus(); }
      else { tx.value = ad; tx.style.display = 'none'; btn.textContent = ad; kapat(); }
      saveDefaults();
    };
    function ciz() {
      const f = kati(q.value.trim());
      let r = MAHALLELER.filter(m => !f || kati(m).includes(f));
      // önce baştan eşleşenler, sonra sözcük başından, sonra içinden eşleşenler
      const puan = m => { const k = kati(m); return k.startsWith(f) ? 0 : (k.split(' ').some(w => w.startsWith(f)) ? 1 : 2); };
      if (f) r = r.map(m => [puan(m), m]).sort((x, y) => x[0] - y[0] || x[1].localeCompare(y[1], 'tr')).map(x => x[1]);
      gorunen = r; if (act >= r.length) act = 0;
      list.innerHTML = '';
      r.forEach((m, i) => {
        const d = document.createElement('div'); d.className = 'ebysx-mitem' + (i === act ? ' act' : ''); d.textContent = m;
        d.onclick = () => sec(m); list.appendChild(d);
      });
      if (!r.length) { const d = document.createElement('div'); d.className = 'ebysx-mitem yok'; d.textContent = 'Sonuç yok'; list.appendChild(d); }
      const dg = document.createElement('div'); dg.className = 'ebysx-mitem diger' + (r.length === 0 ? ' act' : ''); dg.textContent = 'Diğer (elle yaz)…';
      dg.onclick = () => sec('__diger'); list.appendChild(dg);
    }
    const hareket = d => { if (!gorunen.length) return; act = (act + d + gorunen.length) % gorunen.length; ciz(); const e = list.children[act]; if (e && e.scrollIntoView) e.scrollIntoView({ block: 'nearest' }); };
    btn.onclick = () => {
      if (pop.style.display !== 'none') return kapat();
      pop.style.display = ''; q.value = ''; act = Math.max(0, MAHALLELER.indexOf(tx.value)); ciz();
      const e = list.children[act]; if (e && e.scrollIntoView) e.scrollIntoView({ block: 'center' });
      q.focus();
    };
    q.addEventListener('input', () => { act = 0; ciz(); });                 // 1-2 harf yazınca anında süzülür
    q.addEventListener('keydown', e => {
      if (e.key === 'ArrowDown') { e.preventDefault(); hareket(1); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); hareket(-1); }
      else if (e.key === 'Enter') { e.preventDefault(); sec(gorunen.length ? gorunen[act] : '__diger'); }
      else if (e.key === 'Escape') { e.preventDefault(); kapat(); }
      e.stopPropagation();                                                   // sayfanın kısayolları karışmasın
    });
    // panel dışına / listenin dışına tıklanınca kapat (kök olayları durdurduğu için yakalama aşamasında dinlenir)
    document.addEventListener('mousedown', e => { if (pop.style.display !== 'none' && !pop.contains(e.target) && e.target !== btn) kapat(); }, true);
    tx.addEventListener('change', () => { tx.value = trBaslik(tx.value); saveDefaults(); });
    const kayit = tx.value;
    if (kayit && MAHALLELER.includes(kayit)) btn.textContent = kayit;
    else if (kayit) { btn.textContent = 'Diğer (elle yaz)'; tx.style.display = ''; }
  })();

  let sel = new Set();
  function drawChips() {
    $('x-chips').innerHTML = '';
    LET().forEach(h => {
      const c = document.createElement('span');
      c.className = 'ebysx-chip' + (sel.has(h) ? ' on' : '');
      c.textContent = h;
      c.onclick = () => { sel.has(h) ? sel.delete(h) : sel.add(h); $('x-n').value = sel.size; $('x-nv').textContent = sel.size; drawChips(); };
      $('x-chips').appendChild(c);
    });
    drawKya();
  }
  // ---- KYA sınırından ifraz: senaryo + sınır dışı parsel seçimi ----
  const SENARYOLAR = [['iki', '2 aşamalı (önce a/b, sonra ifraz)'], ['tek', 'Tek ifraz']];
  const outAdaylari = () => CUR === 'kyasinirtehvit' ? (KSEN === 'iki' ? ['b', 'c'] : LET().filter(h => sel.has(h))) : (KSEN === 'iki' ? ['a', 'b'] : LET().filter(h => sel.has(h)));
  function drawKya() {
    const kya = CUR === 'kyasinir' || CUR === 'kyasinirtehvit';
    root.querySelectorAll('.t-kya').forEach(e => { e.style.display = kya ? '' : 'none'; });
    $('x-cinsblk').style.display = ''; // Tek ifrazda da cins değişikliği isteğe bağlıdır.
    $('x-nlbl').textContent = !kya ? 'İfraz sayısı' : (KSEN === 'iki' ? (CUR === 'kyasinirtehvit' ? 'Son ifraz parça sayısı (d’den başlar)' : '2. ifraz parça sayısı (c\'den başlar)') : (CUR === 'kyasinirtehvit' ? 'Toplam parsel sayısı (b’den başlar)' : 'Toplam parsel sayısı (a\'dan başlar)'));
    if (!kya) return;
    $('x-sen').innerHTML = '';
    SENARYOLAR.forEach(([id, ad]) => {
      const c = document.createElement('span'); c.className = 'ebysx-chip' + (KSEN === id ? ' on' : ''); c.textContent = ad;
      c.onclick = () => {
        if (KSEN === id) return;
        KSEN = id;
        set('kya_sen_' + CUR, id);
        OUT = new Set([CUR === 'kyasinirtehvit' ? (id === 'iki' ? 'b' : 'b') : (id === 'iki' ? 'a' : 'a')]);
        $('x-n').value = 5;
        resetFromN();
      };
      $('x-sen').appendChild(c);
    });
    const aday = outAdaylari();
    OUT = new Set([...OUT].filter(h => aday.includes(h)));
    if (!OUT.size && aday.length) OUT.add(aday[0]);
    if (KSEN === 'iki' && OUT.size > 1) OUT = new Set([[...OUT][0]]);
    $('x-out').innerHTML = '';
    aday.forEach(h => {
      const c = document.createElement('span'); c.className = 'ebysx-chip' + (OUT.has(h) ? ' on' : ''); c.textContent = h;
      c.onclick = () => {
        if (KSEN === 'iki') OUT = new Set([h]);
        else if (OUT.has(h)) { if (OUT.size > 1) OUT.delete(h); } else OUT.add(h);   // en az biri dışarıda kalmalı
        drawKya();
      };
      $('x-out').appendChild(c);
    });
  }
  function resetFromN() {
    const n = Math.max(1, Math.min(LET().length, +$('x-n').value || 1));
    $('x-n').max = LET().length; $('x-n').value = n; $('x-nv').textContent = n;
    sel = new Set(LET().slice(0, n)); drawChips();
  }
  $('x-n').oninput = resetFromN; resetFromN();

  $('ebysx-btn').onclick = () => { const p = $('ebysx-panel'); p.style.display = p.style.display === 'block' ? 'none' : 'block'; };
  // Panel içindeki tıklamalar EBYS sayfasının olay dinleyicilerine taşınmasın.
  // preventDefault kullanılmaz: inputların doğal odaklanması ve imleç konumu korunur.
  ['pointerdown','mousedown','pointerup','mouseup','touchstart','click'].forEach(type => {
    root.addEventListener(type, e => e.stopPropagation(), true);
  });

  const esc = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
  function harfler() {
    const l = LET().filter(h => sel.has(h)).map(h => `"${h}"`);
    if (l.length === 1) return l[0];
    return l.slice(0, -1).join(', ') + ' ve ' + l[l.length - 1];
  }
  // "1206, 1207  1208" -> ['1206','1207','1208']
  const sirala = a => a.slice().sort((x, y) => (parseFloat(x) - parseFloat(y)) || x.localeCompare(y, 'tr'));
  const parselListesi = () => sirala(($('x-pars').value || '').split(/[,;\s]+/).map(x => x.trim()).filter(x => x && !/^ve$/i.test(x)));
  const joinVe = a => a.length <= 1 ? (a[0] || '') : a.slice(0, -1).join(', ') + ' ve ' + a[a.length - 1];
  const enKucukParsel = () => parselListesi()[0] || '';
  function buildHtml() {
    const M = trBaslik($('x-mah').value), A = $('x-ada').value.trim(), P = $('x-par').value.trim();
    const plan = $('x-plan').value.trim(), alan = $('x-alan').value.trim(), cins = $('x-cins').value.trim();
    const cinsVar = $('x-cinsvar').checked && cins;
    const n = sel.size;
    // İşlem sonucu oluşan parseller (a, b, c ...) aynı adada oluşur: ada varsa her anışta "700 ada "b", "c" parseller" yazılır
    const adaOn = A ? `${A} ada ` : '';
    if (CUR === 'kyasinirtehvit') {
      const kaynakParseller = parselListesi();
      const apK = adaOn + `${joinVe(kaynakParseller)} nolu parseller`;
      const disList = [...OUT].sort((x, y) => ALL.indexOf(x) - ALL.indexOf(y));
      const dis = disList[0] || (KSEN === 'iki' ? 'b' : 'b');
      const ic = dis === 'b' ? 'c' : 'b';
      const m27 = `İmar Kanunu madde 27: "Köy yerleşik alan sınırlarının parselleri bölmesi durumunda yerleşik alan sınırı 5403 sayılı Kanun hükümlerine tabi olmaksızın ifraz hattı olarak kabul edilir" hükmüne göre`;
      const tevhit = `tevhit edilerek ${adaOn}"a" parsel oluşturulması`;
      let k1, k2;
      if (KSEN === 'tek') {
        const disMetin = `${adaOn}${disList.length > 1 ? joinVe(disList.map(h => `"${h}"`)) + ' parseller' : `"${dis}" parsel`}`;
        const parca = `${adaOn}${harfler()} parseller olmak üzere ${n} parçaya ifraz edilmesi`;
        const cinsDegisikligi = cinsVar ? `, ${adaOn}"a" parsel cinsinin "${cins}" olarak değiştirilmesi, cins değişikliğinin ardından` : '';
        const tekIslem = `${tevhit}${cinsDegisikligi}, tevhit sonucu oluşan ${adaOn}"a" parsel ${disMetin} kırsal yerleşim alanı dışında kalacak şekilde ifraz edilerek ${parca}`;
        const tekInceleme = `${tevhit}${cinsDegisikligi}, tevhit sonucu oluşan ${adaOn}"a" parsel ${disMetin} kırsal yerleşim alanı dışında kalacak şekilde ifraz edilerek ${parca.replace(/ifraz edilmesi$/, 'ifraz edilmesinde')}`;
        k1 = `İlgi sayılı dilekçe ile İlçemiz ${M} Mahallesi ${apK}in 3194 sayılı İmar Kanunu’nun 15 ve 16. Maddeleri ile ${plan} plan hükümlerine göre ${tekIslem} talep edilmektedir.`;
        k2 = `İlçenin ${M} Mahallesi ${apK} kırsal yerleşme alanında kalmakta olup, 3194 sayılı İmar Kanunu’nun 15 ve 16. maddeleri ile ${plan} plan hükümlerine ve ${m27} ${tekInceleme} sakınca bulunmamaktadır.`;
      } else {
        const sinirIfrazi = `tevhit sonucu oluşan ${adaOn}"a" parsel kırsal yerleşim alan sınırından ifraz edilerek ${adaOn}"b" ve ${adaOn}"c" parseller oluşturulması`;
        const cinsDegisikligi = cinsVar
          ? `, ifraz sonucu oluşan ${adaOn}"${ic}" parsel cinsinin "${cins}" olarak değiştirilmesi, cins değişikliğinin ardından`
          : ',';
        const sonIfraz = `${adaOn}"${ic}" parsel ifraz edilerek ${adaOn}${harfler()} parseller olmak üzere ifraz edilmesi`;
        k1 = `İlgi sayılı dilekçe ile İlçemiz ${M} Mahallesi ${apK}in 3194 sayılı İmar Kanunu’nun 15 ve 16. Maddeleri ile ${plan} plan hükümlerine göre ${tevhit}, ${sinirIfrazi}${cinsDegisikligi} ${sonIfraz} talep edilmektedir.`;
        k2 = `İlçenin ${M} Mahallesi ${apK} kırsal yerleşme alanında kalmakta olup, 3194 sayılı İmar Kanunu’nun 15 ve 16. maddeleri ile ${plan} plan hükümlerine ve ${m27} ${tevhit}, tevhit sonucu oluşan ${adaOn}"a" parsel, kırsal yerleşim alan sınırından, ${adaOn}"${dis}" parsel kırsal yerleşim alanı dışında kalacak şekilde ifraz edilerek ${adaOn}"b" ve ${adaOn}"c" parseller oluşturulması${cinsDegisikligi} ${sonIfraz} sakınca bulunmamaktadır.`;
      }
      return [k1, k2, `Konunun Encümence görüşülerek karar alınmasını ve müsaadelerinizi arz ederim`].map(esc).join('<br>');
    }
    if (CUR === 'kyasinir') {
      const apK = adaOn + `${P} nolu parsel`;
      const harf = h => `"${h}"`;
      const disList = [...OUT].sort((x, y) => ALL.indexOf(x) - ALL.indexOf(y));   // alfabe sırasıyla
      const disMetin = `${adaOn}${disList.length > 1 ? joinVe(disList.map(harf)) + ' parseller' : harf(disList[0] || 'a') + ' parsel'}`;
      const m27 = `İmar Kanunu madde 27: "Köy yerleşik alan sınırlarının parselleri bölmesi durumunda yerleşik alan sınırı 5403 sayılı Kanun hükümlerine tabi olmaksızın ifraz hattı olarak kabul edilir" hükmüne göre`;
      let k1, k2;
      if (KSEN === 'tek') {
        // Tek ifraz: varsa önce ana parselin cinsi değiştirilir; ardından seçilen dış parsel hariç tutulacak şekilde ifraz yapılır.
        const bol = `${adaOn}${harfler()} parseller olmak üzere ${n} parçaya ifraz edilmesi`;
        const bolIncele = bol.replace(/edilmesi$/, 'edilmesinde');
        const tekIslem = cinsVar
          ? `cinsinin "${cins}" olarak değiştirilmesi, cins değişikliğinin ardından ${disMetin} kırsal yerleşme alanının dışında kalacak şekilde ${bol}`
          : `kırsal yerleşim alan sınırından bölünerek ${bol}`;
        const tekIslem2 = cinsVar
          ? `${apK}in cinsinin "${cins}" olarak değiştirilmesi, cins değişikliğinin ardından ${disMetin} kırsal yerleşme alanının dışında kalacak şekilde ${bolIncele}`
          : `${disMetin} kırsal yerleşme alanın dışında kalacak şekilde ${bolIncele}`;
        k1 = `İlgi sayılı dilekçe ile İlçemiz ${M} Mahallesi ${apK}in 3194 sayılı İmar Kanunu’nun 15 ve 16. Maddeleri ile ${plan} plan hükümleri gereği ${tekIslem} talep edilmektedir.`;
        k2 = `İlçenin ${M} Mahallesi ${apK} ${alan} kalmakta olup, 3194 sayılı İmar Kanunu’nun 15 ve 16. maddeleri ile ${plan} plan hükümlerine göre ve ${m27} ${tekIslem2} sakınca bulunmamaktadır.`;
      } else {
        // 2 aşamalı: önce "a" ve "b" (KYA sınırından), sonra sınır içinde kalan parsel ifraz edilir
        const dis = disList[0] || 'a', ic = dis === 'a' ? 'b' : 'a';
        const ilk = `${adaOn}"a" ve "b" parseller olarak ifraz edilmesi`;
        const arada = cinsVar
          ? `, ifraz sonucu oluşan ${adaOn}"${ic}" parsel cinsinin "${cins}" olarak değiştirilmesi, cins değişikliğinin ardından ${adaOn}"${ic}" parsel ifraz edilerek`
          : `, ${adaOn}"${ic}" parsel ifraz edilerek`;
        const son = `${adaOn}${harfler()} parseller olmak üzere ifraz edilmesi`;
        k1 = `İlgi sayılı dilekçe ile İlçemiz ${M} Mahallesi ${apK}in 3194 sayılı İmar Kanunu’nun 15 ve 16. Maddeleri ile ${plan} plan hükümleri gereği kırsal yerleşim alan sınırından bölünerek ${ilk}${arada} ${son} talep edilmektedir.`;
        k2 = `İlçenin ${M} Mahallesi ${apK} ${alan} kalmakta olup, 3194 sayılı İmar Kanunu’nun 15 ve 16. maddeleri ile ${plan} plan hükümlerine göre ve ${m27} ${adaOn}"${dis}" parsel kırsal yerleşme alanın dışında kalacak şekilde ${ilk}${arada} ${son}nde sakınca bulunmamaktadır.`;
      }
      return [k1, k2, `Konunun Encümence görüşülerek karar alınmasını ve müsaadelerinizi arz ederim`].map(esc).join('<br>');
    }
    if (CUR === 'tevhitifraz') {
      const liste = joinVe(parselListesi());
      const apT = (A ? `${A} ada ` : '') + `${liste} nolu parseller`;
      const ifrazT = `${adaOn}"a" parsel ifraz edilerek ${adaOn}${harfler()} parseller olmak üzere ${n} parçaya ifraz edilmesi`;
      const isT = son => `tevhit edilerek ${adaOn}"a" parsel oluşturulması, tevhit sonucu oluşan ${adaOn}"a" parsel${cinsVar ? ` cinsinin "${cins}" olarak değiştirilmesi, cins değişikliğinin ardından` : ''} ifraz edilerek ${adaOn}${harfler()} parseller olmak üzere ${n} parçaya ifraz edilmesi${son}`;
      const t1 = `İlgi sayılı dilekçe ile İlçemiz ${M} Mahallesi ${apT}in 3194 sayılı İmar Kanunu’nun 15 ve 16. Maddeleri ile ${plan} plan hükümleri gereği ${isT('')} talep edilmektedir.`;
      const t2 = `İlçenin ${M} Mahallesi ${apT} ${alan} kalmakta olup, 3194 sayılı İmar Kanunu’nun 15 ve 16. maddeleri ile ${plan} plan hükümlerine göre ${isT('nde')} sakınca bulunmamaktadır.`;
      const t3 = `Konunun Encümence görüşülerek karar alınmasını ve müsaadelerinizi arz ederim`;
      return [t1, t2, t3].map(esc).join('<br>');
    }
    const ap = (A ? `${A} ada ` : '') + `${P} nolu parsel`;
    const ifraz = `${adaOn}${harfler()} parseller olmak üzere ${n} parçaya ifraz`;
    const islem = cinsVar
      ? `"${cins}" olarak cinsinin değiştirilmesi, cins değişikliğinin ardından ifraz edilerek ${ifraz} edilmesi`
      : `${ifraz} edilmesi`;
    const islem2 = cinsVar
      ? `"${cins}" olarak cinsinin değiştirilmesi, cins değişikliğinin ardından ifraz edilerek ${ifraz} edilmesinde`
      : `${ifraz} edilmesinde`;
    const p1 = `İlgi sayılı dilekçe ile İlçemiz ${M} Mahallesi ${ap}in 3194 sayılı İmar Kanunu’nun 15 ve 16. Maddeleri ile ${plan} plan hükümlerine göre ${islem} talep edilmektedir.`;
    const p2 = `İlçenin ${M} Mahallesi ${ap} ${alan} kalmakta olup, 3194 sayılı İmar Kanunu’nun 15 ve 16. maddeleri ile ${plan} plan hükümlerine göre ${islem2} sakınca bulunmamaktadır.`;
    const p3 = `Konunun Encümence görüşülerek karar alınmasını ve müsaadelerinizi arz ederim`;
    return [p1, p2, p3].map(esc).join('<br>');
  }

  function saveDefaults() {
    set('konu', $('x-konu').value); set('plan', $('x-plan').value); set('onay', $('x-onay').value); set('olur', $('x-olur').value);
    set('alan', $('x-alan').value); set('mah', $('x-mah').value);
    const tt = SABLONLAR.find(x => x.id === CUR);
    if (tt && tt.cins) set('cins_' + CUR, $('x-cins').value); else set('cins', $('x-cins').value);
    if (CUR) set('n_' + CUR, $('x-n').value);
  }
  function setNative(el, v) {
    const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, v);
    ['input', 'change'].forEach(t => el.dispatchEvent(new Event(t, { bubbles: true })));
  }
  const KONU = /^konu\*?$/i;
  function visible(el){ const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; }
  function konuInput() {
    const ins = [...document.querySelectorAll('input,textarea')].filter(i => !root.contains(i) && !['hidden','checkbox','radio','button','file'].includes(i.type) && visible(i));
    const attrs = i => [i.placeholder, i.getAttribute('aria-label'), i.name, i.id, i.getAttribute('formcontrolname'), i.getAttribute('ng-reflect-name'), i.getAttribute('data-placeholder')].filter(Boolean).map(x => x.trim());
    let el = ins.find(i => attrs(i).some(x => KONU.test(x) || /^konu$|konu(_|-)?(adi|metni|text)?$/i.test(x)));
    if (el) return el;
    el = ins.find(i => (i.labels && [...i.labels].some(l => KONU.test(l.textContent.trim()))));
    if (el) return el;
    // yukarı çıkarak etiket ara
    return ins.find(i => {
      let p = i.parentElement;
      for (let k = 0; k < 4 && p; k++, p = p.parentElement) {
        const hit = [...p.querySelectorAll('label,span,div,mat-label')].some(n => n.children.length === 0 && KONU.test(n.textContent.trim()));
        if (hit) return p.querySelectorAll('input,textarea').length <= 2;
      }
      return false;
    });
  }
  function fillKonu() {
    const el = konuInput();
    if (!el) {
      const d = [...document.querySelectorAll('input,textarea')].filter(i => !root.contains(i) && visible(i)).slice(0, 8)
        .map(i => `<${i.tagName.toLowerCase()} type=${i.type} id=${i.id} name=${i.name} ph=${i.placeholder} cls=${(i.className||'').toString().slice(0,40)}>`).join('\n');
      return alert('Konu alanı bulunamadı. Görünen alanlar:\n' + d);
    }
    setNative(el, $('x-konu').value); saveDefaults();
  }
  const inputsVisible = () => [...document.querySelectorAll('input,textarea')].filter(i => !root.contains(i) && !['hidden', 'checkbox', 'radio', 'button', 'file'].includes(i.type) && visible(i));
  function inputByLabel(re) {
    const ins = inputsVisible();
    const attrs = i => [i.placeholder, i.getAttribute('aria-label'), i.name, i.id, i.getAttribute('formcontrolname'), i.getAttribute('ng-reflect-name'), i.getAttribute('data-placeholder')].filter(Boolean).map(x => x.trim());
    let el = ins.find(i => attrs(i).some(x => re.test(x)));
    if (el) return el;
    el = ins.find(i => i.labels && [...i.labels].some(l => re.test(l.textContent.trim())));
    if (el) return el;
    return ins.find(i => {
      let p = i.parentElement;
      for (let k = 0; k < 4 && p; k++, p = p.parentElement) {
        const hit = [...p.querySelectorAll('label,span,div,mat-label,legend')].some(n => n.children.length === 0 && re.test(n.textContent.trim()));
        if (hit) return p.querySelectorAll('input,textarea').length <= 2;
      }
      return false;
    });
  }
  function commitVal(el, v) { el.focus(); setNative(el, v); el.dispatchEvent(new KeyboardEvent('keyup', { key: 'a', bubbles: true })); el.dispatchEvent(new Event('focusout', { bubbles: true })); }
  function fillOnay() {
    const a = inputByLabel(/^onay\s*makam/i);
    if (!a) { dbg('ONAY: "Onay Makamı" alanı bulunamadı. Görünen alanlar: ' + inputsVisible().slice(0, 10).map(i => i.tagName + '#' + i.id + ' ph=' + i.placeholder + ' val=' + i.value.slice(0, 20)).join(' | ')); return false; }
    commitVal(a, $('x-onay').value);
    const ins = inputsVisible();
    let b = ins.find(i => i !== a && /^olur$/i.test(i.value.trim())) || ins[ins.indexOf(a) + 1];
    if (!b) { dbg('ONAY: yazıldı, ancak OLUR alanı bulunamadı'); saveDefaults(); return false; }
    commitVal(b, $('x-olur').value);
    dbg('ONAY: Onay Makamı="' + a.value + '" OLUR alanı="' + b.value + '"');
    saveDefaults(); return true;
  }
  const getEditor = () => ({ best: getEd().best });   // yalnızca bu belge (sinyal amaçlı)
  const pending = new Map();
  window.addEventListener('message', e => { const m = e.data; if (m && typeof m === 'object' && m.ebysx === 2 && pending.has(m.id)) pending.get(m.id).push(m.r); });
  async function rpc(msg, maxWait, until) {
    const id = Math.random().toString(36).slice(2), bucket = []; pending.set(id, bucket);
    for (let i = 0; i < window.frames.length; i++) { try { window.frames[i].postMessage({ ebysx: 1, id, ...msg }, '*'); } catch (_) {} }
    if (msg.t === 'dagitim' || msg.t === 'net' || msg.t === 'ilgi') window.postMessage({ ebysx: 1, id, ...msg }, '*');
    const t0 = Date.now();
    while (Date.now() - t0 < maxWait && !(until && until(bucket))) await sleep(100);
    pending.delete(id); return bucket;
  }
  async function probeAll() { const rs = await rpc({ t: 'probe' }, 700); rs.push(probeLocal()); return rs; }
  const scoreOf = r => (r.ph ? 100 : 0) + (r.ready ? 50 : 0) + (r.cursor ? 20 : 0) + (r.len > 0 ? 10 : 0) + (r.editables.length ? 1 : 0);
  // Boş editör de geçerli hedeftir: EBYS [ ] yer tutucusu CSS ::before ile çizilebilir.
  // Hazır işareti yalnızca hedef düzenlenebilir alanın / yer tutucunun bulunduğunu gösterir.
  const pickFrame = rs => { const c = rs.filter(r => r.ph || r.ready).sort((x, y) => scoreOf(y) - scoreOf(x)); return c[0] || null; };
  function topDiag() {
    const o = [], tag = e => e.tagName + (e.id ? '#' + e.id : '') + (typeof e.className === 'string' && e.className ? '.' + e.className.split(' ')[0].slice(0, 18) : '') + (e.shadowRoot ? '{shadow}' : '');
    const fr = [...document.querySelectorAll('iframe,frame,embed,object')];
    o.push('TEŞHİS: çerçeve elemanı=' + fr.length);
    fr.slice(0, 12).forEach(f => { const r = f.getBoundingClientRect(); let acc = 'kapalı'; try { acc = f.contentDocument ? 'erişilebilir' : 'null'; } catch (e) {} o.push('  ' + tag(f) + ' src=' + (f.getAttribute('src') || '').slice(0, 70) + ' srcdoc=' + !!f.getAttribute('srcdoc') + ' sandbox=' + f.getAttribute('sandbox') + ' ' + Math.round(r.width) + 'x' + Math.round(r.height) + ' belge=' + acc); });
    [[.56, .2], [.56, .31], [.55, .42], [.45, .6]].forEach(([fx, fy]) => { const x = innerWidth * fx, y = innerHeight * fy; o.push('  NOKTA(' + Math.round(x) + ',' + Math.round(y) + ')=' + document.elementsFromPoint(x, y).filter(e => !root.contains(e)).slice(0, 6).map(tag).join(' < ')); });
    const all = deepEls(document);
    o.push('  [contenteditable] öğe=' + document.querySelectorAll('[contenteditable]').length + ' canvas=' + document.querySelectorAll('canvas').length + ' özel etiketler=' + [...new Set(all.filter(e => e.tagName.includes('-')).map(e => e.tagName.toLowerCase()))].slice(0, 14).join(','));
    [/MUSTAFAKEMAL/, /Metni buraya/, /İlgi sayılı|Uygun görüşle/].forEach(re => { const n = findTextNode(re); o.push('  ' + re + ' = ' + (n ? chainOf(n.parentElement, null) : 'bu belgede yok')); });
    return o.join('\n');
  }
  const frameLine = r => 'FRAME ' + (r.top ? 'TOP' : 'iç') + ' ' + r.fid + ' ' + r.url + ' ' + r.vw + 'x' + r.vh + ' editables=[' + r.editables.join(',') + '] len=' + r.len + ' ph=' + r.ph + ' hazır=' + r.ready + ' metinVar=' + r.hasText + ' imleç=' + r.cursor + (r.phChain ? ' yerTutucu=' + r.phChain : '');
  // DevExpress RichEdit: önce görünür sayfadaki [ ] yer tutucusuna tıkla,
  // ardından RichEdit'in gizli klavye hedefinden yapıştırma olayı gönder.
  function visibleRichPlaceholder() {
    const pages = [...document.querySelectorAll('.dxrePages')].filter(visible);
    for (const page of pages) {
      const walker = document.createTreeWalker(page, NodeFilter.SHOW_TEXT);
      let n;
      while ((n = walker.nextNode())) {
        if (!/\[\s*\]/.test(n.nodeValue || '')) continue;
        const range = document.createRange();
        range.selectNodeContents(n);
        const rects = [...range.getClientRects()].filter(r => r.width > 0 && r.height > 0);
        if (rects.length) return { page, node: n, rect: rects[0], via: 'metin düğümü' };
      }
      const els = [page, ...page.querySelectorAll('*')];
      for (const el of els) {
        const r = el.getBoundingClientRect();
        if (!r.width || !r.height) continue;
        for (const pseudo of ['::before', '::after']) {
          let c = '';
          try { c = getComputedStyle(el, pseudo).content || ''; } catch (_) {}
          if (c && c !== 'none' && c !== 'normal' && /\[\s*\]/.test(c))
            return { page, node: el, rect: r, via: pseudo };
        }
      }
    }
    return null;
  }
  function realPointerClick(target, rect) {
    const x = Math.round(rect.left + rect.width / 2);
    const y = Math.round(rect.top + rect.height / 2);
    const hit = document.elementFromPoint(x, y) || target;
    const common = { bubbles: true, cancelable: true, composed: true, view: window,
      clientX: x, clientY: y, screenX: x, screenY: y, button: 0 };
    try {
      hit.dispatchEvent(new PointerEvent('pointerdown', { ...common, buttons: 1, pointerId: 1, pointerType: 'mouse', isPrimary: true }));
      hit.dispatchEvent(new MouseEvent('mousedown', { ...common, buttons: 1, detail: 1 }));
      hit.dispatchEvent(new PointerEvent('pointerup', { ...common, buttons: 0, pointerId: 1, pointerType: 'mouse', isPrimary: true }));
      hit.dispatchEvent(new MouseEvent('mouseup', { ...common, buttons: 0, detail: 1 }));
      hit.dispatchEvent(new MouseEvent('click', { ...common, buttons: 0, detail: 1 }));
    } catch (_) {}
    return { x, y, hit: hit.tagName + (hit.className && typeof hit.className === 'string' ? '.' + hit.className.split(' ')[0] : '') };
  }
  async function insertVisibleRichEdit(plain, html, expectedText) {
    const log = [];
    const target = visibleRichPlaceholder();
    if (!target) return { ok: false, log: ['Görünür .dxrePages içinde [ ] yer tutucusu DOM metni olarak bulunamadı; yanlış alana yazılmaması için işlem durduruldu.'] };
    const click = realPointerClick(target.node, target.rect);
    log.push('[ ] tıklandı (' + target.via + ') koordinat=' + click.x + ',' + click.y + ' hedef=' + click.hit);
    await sleep(250);
    const frame = document.querySelector('iframe.dxreInputTarget');
    if (!frame || !frame.contentDocument || !frame.contentWindow) {
      return { ok: false, log: [...log, 'DevExpress klavye hedefi iframe bulunamadı veya erişilemiyor.'] };
    }
    const doc = frame.contentDocument, body = doc.body;
    try { frame.contentWindow.focus(); body.focus(); } catch (_) {}
    const dt = new DataTransfer();
    dt.setData('text/plain', plain);
    dt.setData('text/html', html);
    let pasteAccepted = false;
    try {
      const ev = new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true });
      body.dispatchEvent(ev);
      pasteAccepted = ev.defaultPrevented;
      log.push('RichEdit klavye hedefinde paste olayı gönderildi; uygulama yakaladı=' + pasteAccepted);
    } catch (e) { log.push('Paste olayı hatası=' + e.message); }
    await sleep(700);
    const verifyText = String(expectedText || 'İlgi sayılı dilekçe ile').trim().slice(0, 24);
    const hasVisibleText = () => {
      const p = [...document.querySelectorAll('.dxrePages')];
      return !!verifyText && p.some(el => (el.innerText || el.textContent || '').includes(verifyText));
    };
    if (hasVisibleText()) return { ok: true, log: [...log, 'Metin görünür RichEdit sayfasında doğrulandı.'] };
    // DevExpress bazı sürümlerde paste olayını yalnızca klavye hedefi odaktayken işler.
    try {
      frame.contentWindow.focus();
      doc.execCommand('insertText', false, plain);
      log.push('Klavye hedefinde insertText komutu denendi.');
    } catch (e) { log.push('insertText hatası=' + e.message); }
    for (let i = 0; i < 8; i++) {
      await sleep(250);
      if (hasVisibleText()) return { ok: true, log: [...log, 'Metin görünür RichEdit sayfasında doğrulandı.'] };
    }
    return { ok: false, log: [...log, 'Metin görünür belgeye yansımadı; gizli iframe içeriği başarı kabul edilmedi.'] };
  }
  async function fillMetin(auto, retry, importedBody) {
    const useImportedBody = importedBody !== undefined && importedBody !== null;
    const body = useImportedBody ? String(importedBody).replace(/\r\n?/g, '\n').trim() : null;
    if (useImportedBody && !body) { dbg('İŞ-TAKİP: üstyazı metni boş.'); return false; }
    const html = useImportedBody ? body.split('\n').map(esc).join('<br>') : buildHtml();
    const plain = useImportedBody ? body : html.replace(/<br>/g, '\n').replace(/&lt;/g, '<').replace(/&amp;/g, '&');
    if (auto) await sleep(900); // ek ve şablon güncellemesi tamamlandıktan sonra hedefi ara
    const pageEditorInfo = await inspectPageEditor();
    dbg('RICHEDIT KONTROL=' + (pageEditorInfo && !pageEditorInfo.error ? 'tamam' : (pageEditorInfo && pageEditorInfo.error || 'yanıt yok')));
    if (pageEditorInfo && !pageEditorInfo.error) {
      const candidates = pageEditorInfo.richCandidates || [];
      const n = pageEditorInfo.newChecks || {};
      dbg('ADAY=' + candidates.length + ' | DXRE=' + ((pageEditorInfo.nodes || []).some(x => /dxreControl/.test(x.cls || '')) ? 'var' : 'yok'));
      dbg('YENİ KONTROLLER=' + JSON.stringify({
        NUSA_Control: n.registerCustomControlType,
        NUSA_Container: n.registerCustomContainerType,
        AngularDebug: n.angularDebug,
        customElement: n.customElement,
        hostKeys: n.hostKeys,
        controlKeys: n.controlKeys,
        hostPrototype: n.hostPrototype,
        controlPrototype: n.controlPrototype
      }));
    } else if (pageEditorInfo && pageEditorInfo.error) dbg('EDITÖR KONTROL HATASI=' + pageEditorInfo.error);
    saveDefaults();
    // DevExpress'in kendi belge modelinde [ ] aralığını bulup doğrudan değiştir.
    const direct = await insertViaMainRichEdit(plain);
    if (direct && direct.inserted && direct.documentVerified) {
      dbg('DEVEXPRESS DOĞRUDAN EKLEME=' + direct.method +
        ' | yer tutucu konumu=' + direct.index + ' | belge metninde doğrulandı=true');
      if (direct.cleanup) dbg('KALINTI TEMİZLEME: silinen=' + direct.cleanup.removed + (direct.cleanup.skipped ? ' | atlanan=' + direct.cleanup.skipped : '') + (direct.cleanup.undone ? ' | GERİ ALINDI' : '') + '\\nYAPI=' + direct.cleanup.diag);
      dbg('SONUÇ=YAZILDI');
      return true;
    }
    dbg('DEVEXPRESS DOĞRUDAN EKLEME BAŞARISIZ=' + (direct && direct.message || 'sonuç alınamadı') +
      ' | aday=' + (direct && direct.candidates || 0) +
      (direct && direct.attempts ? '\n' + direct.attempts.join('\n') : ''));
    const res = await insertVisibleRichEdit(plain, html);
    dbg(res.log.join('\\n') + '\\nSONUÇ=' + (res.ok ? 'GÖRÜNÜR BELGEYE YAZILDI' : 'YAZILAMADI'));
    return !!res.ok;
  }
  const clk = el => {
    const r = el.getBoundingClientRect(), x = Math.round(r.left + r.width / 2), y = Math.round(r.top + r.height / 2);
    [['pointerdown', 1], ['mousedown', 1], ['pointerup', 0], ['mouseup', 0], ['click', 0]].forEach(([t, b]) => {
      const C = t.startsWith('pointer') ? PointerEvent : MouseEvent;
      el.dispatchEvent(new C(t, { bubbles: true, cancelable: true, composed: true, view: window, clientX: x, clientY: y, screenX: x, screenY: y, button: 0, buttons: b, detail: 1, pointerId: 1, pointerType: 'mouse', isPrimary: true }));
    });
  };
  const findText = re => {
    const norm = n => n.textContent.replace(/\s+/g, ' ').trim();
    const c = [...document.querySelectorAll('body *')].filter(n => !root.contains(n) && visible(n) && re.test(norm(n)));
    return c.find(n => ![...n.children].some(ch => c.includes(ch)));
  };
  const findLeaf = re => [...document.querySelectorAll('body *')].find(n => !root.contains(n) && n.children.length === 0 && re.test((n.textContent || '').trim()) && visible(n));
  const findPH = re => [...document.querySelectorAll('input')].find(i => !root.contains(i) && re.test((i.placeholder || '').trim()) && visible(i));
  const LBL = { dosya: /^Standart Dosya Planı\*?$/i, rota: /^Rota Seçiniz\*?$/i };
  const OPT = '.dx-popup-wrapper .dx-list-item,.dx-overlay-wrapper .dx-list-item,.dx-overlay-wrapper .dx-treeview-item,.dx-overlay-wrapper tr.dx-row[role=row] ,[role=option],mat-option,.ng-option,.select2-results__option,.dropdown-menu li,.dropdown-menu .dropdown-item,.p-dropdown-item,.v-list-item,ul[role=listbox] li,.k-item,.ui-select-choices-row,.MuiAutocomplete-option,.el-select-dropdown__item,.choices__item--choice';

  const LOOSE = { dosya: /standart\s+dosya\s+plan/i, rota: /rota\s+se(ç|c)iniz/i };
  function ownText(n) { return [...n.childNodes].filter(c => c.nodeType === 3).map(c => c.textContent).join('').trim(); }
  function looseFind(re) {
    return [...document.querySelectorAll('body *')].find(n => {
      if (root.contains(n) || !visible(n)) return false;
      const c = [ownText(n), ...n.getAttributeNames().map(a => n.getAttribute(a))].filter(x => x && x.length < 80);
      return c.some(x => re.test(x));
    });
  }
  function dxHost(kind) {
    const lf = looseFind(LOOSE[kind]);
    if (lf) {
      let p = lf;
      for (let k = 0; k < 7 && p; k++, p = p.parentElement) {
        const c = p.matches('.dx-texteditor') ? p : p.querySelector('.dx-texteditor');
        if (c) return c;
      }
      p = lf;
      for (let k = 0; k < 5 && p; k++, p = p.parentElement) {
        const c = p.querySelector('input,[role=combobox],select');
        if (c && visible(c)) return c;
      }
      return lf;
    }
    return dxHost0(kind);
  }
  function dxHost0(kind) {
    const re = LBL[kind];
    const alt = kind === 'rota' ? /^Rota Seçimi\*?$/i : re;
    // DevExtreme placeholder: data-dx_placeholder özelliği
    const ph = [...document.querySelectorAll('[data-dx_placeholder]')].find(n => !root.contains(n) && (re.test(n.getAttribute('data-dx_placeholder').trim()) || alt.test(n.getAttribute('data-dx_placeholder').trim())));
    if (ph) return ph.closest('.dx-texteditor') || ph;
    const inp = findPH(re) || findPH(alt);
    if (inp) return inp.closest('.dx-texteditor') || inp;
    const leaf = findLeaf(re) || findLeaf(alt);
    if (!leaf) return null;
    let p = leaf;
    for (let k = 0; k < 5 && p; k++, p = p.parentElement) {
      const c = p.querySelector('.dx-texteditor,input,[role=combobox],select,.ng-select-container,.select2-selection');
      if (c && visible(c)) return c.closest('.dx-texteditor') || c;
    }
    return leaf;
  }
  async function closePopup() {
    const host = window.__ebysxHost, inp = host && host.querySelector('input');
    const key = t => new KeyboardEvent(t, { key: 'Escape', code: 'Escape', keyCode: 27, which: 27, bubbles: true });
    (inp || document).dispatchEvent(key('keydown')); (inp || document).dispatchEvent(key('keyup'));
    await sleep(300);
    if (listOptions().length) { const b = host && host.querySelector('.dx-dropdowneditor-button'); if (b) { clk(b); await sleep(300); } }
    if (listOptions().length) {
      const sh = [...document.querySelectorAll('.dx-overlay-shader')].find(visible);
      const cb = [...document.querySelectorAll('.dx-overlay-wrapper .dx-closebutton,.dx-overlay-wrapper [aria-label=Kapat],.dx-overlay-wrapper [title=Kapat]')].find(visible);
      if (cb) clk(cb); else if (sh) clk(sh); else clk(document.body);
      await sleep(300);
    }
  }
  // Seçenek öğesine tıkla: önce asıl metin düğümü (Angular (click) iç öğede olabilir), sonra dıştakiler
  let lastClick = '';
  async function clickOpt(o, code) {
    const el = o.el, noBtn = n => !n.closest('button,.favori');
    const leaves = [...el.querySelectorAll('*')].filter(n => n.children.length === 0 && noBtn(n) && visible(n) && (n.textContent || '').trim());
    const cand = [...new Set([el.querySelector('.sdpAdi'), leaves.find(n => code && n.textContent.includes(code)), el.querySelector('.dx-treeview-item-content'), el].filter(Boolean))];
    const node = el.closest('.dx-treeview-node') || el;
    // DevExtreme treeview seçimi toggle davranışındadır: zaten seçili öğeye
    // yeniden tıklamak seçimi kaldırır. Aynı dosya kodu tekrar çalıştırıldığında
    // mevcut seçimi koru ve tıklama üretme.
    if (node.classList.contains('dx-state-selected') ||
        node.getAttribute('aria-selected') === 'true' ||
        el.classList.contains('dx-state-selected') ||
        el.getAttribute('aria-selected') === 'true') {
      lastClick = 'ÖĞE ZATEN SEÇİLİ; ikinci tıklama atlandı: ' + (el.textContent || '').trim().slice(0, 120);
      return 'zaten seçili';
    }
    const hostInfo = () => { const h = window.__ebysxHost; return h ? [...h.querySelectorAll('input')].map(i => i.value).join(',') + '#' + h.textContent.trim().length : ''; };
    const ovl = () => [...document.querySelectorAll('.dx-overlay-wrapper')].reduce((a, w) => a + w.outerHTML.length, 0);
    const sig = () => [node.className, el.className, node.getAttribute('aria-selected'), hostInfo(), treeItems().length, (getEditor().best || { len: -1 }).len, ovl()].join(' | ');
    lastClick = 'ÖNCE=' + sig();
    // ÖNEMLİ: her hedefe TEK tıklama. Seçim açılıp kapanabilir (toggle) olduğundan, etki görülünce durulur.
    for (const c of cand) {
      const before = sig();
      clk(c); await sleep(1000);
      const after = sig();
      const tag = c.tagName + '.' + String(c.className).slice(0, 20);
      lastClick += '\nHEDEF=' + tag + '\nSONRA=' + after;
      if (after !== before) return tag;
    }
    return null;
  }
  async function openField(kind) {
    const host = dxHost(kind);
    if (!host) return null;
    if (listOptions().length) { if (window.__ebysxHost === host) return host; await closePopup(); }
    const btn = host.querySelector('.dx-dropdowneditor-button,.dx-dropdowneditor-icon');
    const inp = host.querySelector('input.dx-texteditor-input');
    if (inp) inp.focus();
    clk(btn || host);
    await sleep(700);
    host.__ebysx = inp || host;
    window.__ebysxHost = host;
    return host;
  }
  async function typeSearch(q) {
    if (!q) return;
    const host = window.__ebysxHost;
    let a = document.activeElement;
    if (!(a && !root.contains(a) && /INPUT|TEXTAREA/.test(a.tagName))) {
      a = [...document.querySelectorAll('.dx-overlay-wrapper input.dx-texteditor-input')].find(visible)
        || (host && host.querySelector('input.dx-texteditor-input'));
    }
    if (!a) return;
    a.focus();
    const proto = a.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, 'value').set.call(a, q);
    a.dispatchEvent(new Event('input', { bubbles: true }));
    a.dispatchEvent(new KeyboardEvent('keyup', { key: q.slice(-1), bubbles: true }));
    await sleep(1000);
  }

  const treeItems = () => [...document.querySelectorAll('.dx-overlay-wrapper .dx-treeview-item')].filter(visible);
  const toggleOf = it => it.querySelector('.dx-treeview-toggle-item-visibility') || (() => { const n = it.closest('.dx-treeview-node'); return n && [...n.children].find(c => c.classList.contains('dx-treeview-toggle-item-visibility')); })();
  const isOpen = t => t.classList.contains('dx-treeview-toggle-item-visibility-opened');
  async function expandPath(code) {
    const major = parseInt(code, 10), parts = code.split('.').filter(Boolean);
    const pres = parts.map((_, i) => parts.slice(0, i + 1).join('.'));
    const res = pres.map(p => new RegExp('(^|[^\\d.])' + p.replace(/\./g, '\\.') + '(?!\\d|\\.\\d)'));
    const rel = t => {
      const m = t.match(/\((\d+)\s*-\s*(\d+)\)/);
      if (m && +m[1] <= major && major <= +m[2]) return true;
      return res.some(r => r.test(t));
    };
    for (let r = 0; r < 8; r++) {
      const tg = treeItems().filter(it => rel(it.textContent.trim())).map(it => toggleOf(it)).filter(t => t && !isOpen(t));
      if (!tg.length) break;
      tg.forEach(clk); await sleep(800);
    }
  }
  async function expandAll() {
    for (let r = 0; r < 4; r++) {
      const tg = treeItems().map(toggleOf).filter(t => t && !isOpen(t)).slice(0, 40);
      if (!tg.length) break;
      tg.forEach(clk); await sleep(700);
    }
  }
  function listOptions() {
    const seen = new Set(), out = [];
    document.querySelectorAll(OPT).forEach(el => {
      if (root.contains(el) || !visible(el)) return;
      const text = el.textContent.replace(/\s+/g, ' ').trim();
      if (text && !seen.has(text)) { seen.add(text); out.push({ el, text }); }
    });
    return out;
  }
  const dbg = m => { $('x-dbg').value += (($('x-dbg').value ? '\n=====\n' : '') + m); };
  async function listInto(kind, q, box) {
    dbg('çalışıyor...');
    const t = await openField(kind);
    const pops = [...document.querySelectorAll('.dx-overlay-wrapper,.dx-popup-wrapper,.dx-dropdowneditor-overlay')];
    dbg('KIND=' + kind + '\nHOST=' + (t ? t.outerHTML.slice(0, 500) : 'YOK') + '\nPOPUP SAYISI=' + pops.length + '\nPOPUP=' + pops.map(w => w.outerHTML.slice(0, 700)).join('\n---\n') + '\nOPSIYON=' + listOptions().length + '\nFRAME=' + document.querySelectorAll('iframe').length + (t ? '' : '\nADAYLAR=' + [...document.querySelectorAll('body *')].filter(n => !root.contains(n) && visible(n) && n.textContent.trim().length < 60 && /dosya|plan|rota/i.test(ownText(n))).slice(0, 12).map(n => n.tagName + '.' + String(n.className).slice(0, 40) + ' "' + ownText(n) + '"').join(' | ')));
    if (!t) return alert('Alan bulunamadı: ' + (kind === 'dosya' ? 'Standart Dosya Planı' : 'Rota Seçimi'));
    await typeSearch(q);
    if (/^[\d.]+$/.test(q)) await expandPath(q); else await expandAll();
    let opts = listOptions();
    if (q) { const f = opts.filter(o => o.text.toLowerCase().includes(q.toLowerCase())); if (f.length) opts = f; }
    box.innerHTML = ''; box.style.display = 'block';
    if (!opts.length) {
      box.innerHTML = '<div>Seçenek bulunamadı</div>';
      const d = document.activeElement;
      console.log('EBYSX popup:', [...document.querySelectorAll('.dx-overlay-wrapper')].map(w => w.outerHTML.slice(0, 600)).join('\n---\n') || 'popup yok');
      return;
    }
    opts.slice(0, 60).forEach(o => {
      const d = document.createElement('div'); d.textContent = o.text;
      d.onclick = async () => { const ok = await selectText(kind, o.text); if (ok) { set('sel_' + kind, o.text); showSel(kind); box.style.display = 'none'; } else alert('Seçilemedi'); };
      box.appendChild(d);
    });
  }
  async function selectText(kind, text) {
    const find = os => os.find(o => o.text === text) || os.find(o => o.text.includes(text) || text.includes(o.text));
    const code = ((text.match(/^[\d.]+/) || [''])[0]).replace(/\.$/, '');
    const t = await openField(kind); if (!t) return false;
    if (code) { await typeSearch(code); await expandPath(code); } else await typeSearch(text.slice(0, 20));
    let o = find(listOptions());
    if (!o) { await expandAll(); o = find(listOptions()); }
    if (!o) return false;
    o.el.scrollIntoView({ block: 'nearest' });
    return !!(await clickOpt(o, code));
  }
  function showSel(kind, isTakip = false) {
    const id = kind === 'dosya' ? 'x-dsel' : 'x-rsel';
    const importId = kind === 'dosya' ? 'x-is-dsel' : 'x-is-rsel';
    const key = isTakip && kind === 'rota' ? 'is_sel_rota' : 'sel_' + kind;
    const label = get(key, '') ? 'Kayıtlı: ' + get(key, '') : '';
    if ($(id) && !isTakip) $(id).textContent = label;
    if ($(importId)) $(importId).textContent = label;
  }
  showSel('dosya'); showSel('rota');

  async function confirmPhysicalEk() {
    // EBYS'nin fiziksel gönderim onayı: başlık "Evrak Fiziksel Gönderilsin Mi?"
    // Önceki denemede yalnızca "emin misiniz / fiziksel ek ekle" aranıyordu;
    // bu ekrandaki başlık eşleşmediği için Onayla hiç bulunamıyordu.
    const onayMetni = /evrak\s*fiziksel\s*gönderilsin\s*mi|fiziksel\s*gönderilsin|emin\s*misiniz|fiziksel\s*ek.*ekle/i;
    const dugmeMetni = b => (b.innerText || b.value || b.textContent || '')
      .replace(/\s+/g, ' ').trim().toLocaleLowerCase('tr');
    for (let tur = 0; tur < 32; tur++) {
      const adaylar = [...document.querySelectorAll('body *')].filter(n =>
        !root.contains(n) && visible(n) && n.children.length <= 4 &&
        n.textContent.trim().length > 0 && n.textContent.trim().length < 320 &&
        onayMetni.test(n.textContent.replace(/\s+/g, ' '))
      );
      if (adaylar.length) {
        const mesaj = adaylar.sort((a,b) => a.textContent.length-b.textContent.length)[0];
        // EBYS/DevExpress penceresinde mesaj ve düğmeler farklı alt kapsayıcılarda
        // olabildiği için yalnızca mesajın yakın atasına bağlı kalma; görünen
        // Onayla/Vazgeç düğmelerini, pencere metni doğrulandıktan sonra tara.
        const dialogs = [...document.querySelectorAll(
          '[role="dialog"],[aria-modal="true"],.dx-overlay-content,.dx-popup,.modal,.modal-dialog,.swal2-popup,.ui-dialog,.k-dialog'
        )].filter(n => visible(n) && onayMetni.test((n.innerText || n.textContent || '').replace(/\s+/g, ' ')));
        let buttons = [];
        if (dialogs.length) {
          const dialog = dialogs.sort((a,b) => a.textContent.length-b.textContent.length)[0];
          buttons = [...dialog.querySelectorAll('button,[role="button"],.dx-button,input[type="button"],a')].filter(visible);
        }
        if (!buttons.length) {
          buttons = [...document.querySelectorAll('button,[role="button"],.dx-button,input[type="button"],a')].filter(b =>
            !root.contains(b) && visible(b)
          );
        }
        const ok = buttons.find(b => /^(onayla|evet|tamam|yes|ok)$/.test(dugmeMetni(b)));
        const vazgec = buttons.find(b => /^(vazgeç|iptal|hayır|cancel|no)$/.test(dugmeMetni(b)));
        if (ok) {
          dbg('“Evrak Fiziksel Gönderilsin Mi?” penceresi bulundu; Onayla tıklanıyor.');
          clk(ok);
          await sleep(1200);
          // Pencerenin kapandığını doğrula; kapanmadan ek alanına geçme.
          for (let bekle = 0; bekle < 16; bekle++) {
            const halaAcik = [...document.querySelectorAll('body *')].some(n =>
              !root.contains(n) && visible(n) && n.children.length <= 4 &&
              n.textContent.trim().length > 0 && n.textContent.trim().length < 320 &&
              onayMetni.test(n.textContent.replace(/\s+/g, ' '))
            );
            if (!halaAcik) {
              dbg('Fiziksel gönderim onayı kapandı.');
              return true;
            }
            await sleep(250);
          }
          dbg('Onayla tıklandı ancak onay penceresi kapanmadı.');
          return false;
        }
        if (vazgec || mesaj) {
          dbg('Fiziksel gönderim onay penceresi bulundu fakat Onayla düğmesi bulunamadı.');
          return false;
        }
      }
      await sleep(250);
    }
    dbg('Fiziksel gönderim onay penceresi açılmadı; ek işlemi güvenlik için durduruldu.');
    return false;
  }

  async function addEk(requiresConfirm = false) {
    const re = /^Ekler\s*\(\d+\)$/;
    let leaf = findText(re);
    if (!leaf) {
      const h = findText(/^Ekler\s*ve\s*İlgiler$/i);
      if (h) { clk(h); await sleep(1000); leaf = findText(re); }
    }
    if (!leaf) {
      const c = [...document.querySelectorAll('body *')].filter(n => !root.contains(n) && /ekler/i.test(n.textContent) && n.textContent.trim().length < 40 && n.children.length < 3).slice(0, 10).map(n => n.tagName + '.' + String(n.className).slice(0, 25) + ' vis=' + visible(n) + ' "' + n.textContent.trim().replace(/\s+/g, ' ') + '"');
      dbg('EKLER bulunamadı. ADAYLAR=' + c.join(' | ')); return false;
    }
    let p = leaf, btn = null;
    for (let k = 0; k < 6 && p && !btn; k++, p = p.parentElement)
      btn = [...p.querySelectorAll('button,a,[role=button]')].find(b => visible(b) && !b.textContent.trim());
    if (!btn) { dbg('Ekler yanındaki 3 nokta düğmesi bulunamadı'); return false; }
    clk(btn); await sleep(600);
    const it = findText(/^Fiziksel\s*Ek/i);
    if (!it) { dbg('"Fiziksel Ek" menü öğesi bulunamadı (3 nokta: ' + btn.outerHTML.slice(0, 200) + ')'); return false; }
    clk(it); await sleep(350);
    // Onay penceresi yalnızca İş-Takip kod aktarımında istenir.
    // Standart şablonlar eski tek dosya fiziksel ek akışını kullanır.
    if (requiresConfirm && !(await confirmPhysicalEk())) return false;
    let target = null;
    for (let i = 0; i < 20 && !target; i++) {
      const ins = [...document.querySelectorAll('input,textarea')].filter(el =>
        !root.contains(el) && visible(el) &&
        !['hidden','checkbox','radio','button','file'].includes(el.type) &&
        (leaf.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING)
      );
      target = ins.find(el => !String(el.value || '').trim()) || ins[0] || null;
      if (!target) await sleep(250);
    }
    if (!target) { dbg('Onaydan sonra fiziksel ek açıklama alanı bulunamadı'); return false; }
    setNative(target, $('x-ek').value);
    await sleep(300);
    dbg('FİZİKSEL EK: onay verildi, açıklama alanı dolduruldu.');
    saveDefaults(); return true;
  }

  async function metinKonu() { await fillMetin(false); await sleep(300); fillKonu(); }
  $('x-metin').onclick = metinKonu;
  $('x-onaybtn').onclick = () => { $('x-dbg').value = ''; fillOnay(); };
  $('x-dlist').onclick = () => listInto('dosya', $('x-dq').value.trim(), $('x-dl'));
  $('x-rlist').onclick = () => listInto('rota', $('x-rq').value.trim(), $('x-rl'));
  async function testSistemIciIlgi(preserveLog = false) {
    if (!preserveLog) $('x-dbg').value = '';
    const requiredPerson = String($('x-ilgi-kisi').value || '').trim();
    const requiredNo = String($('x-ilgi-evrakno').value || '').trim();
    if (!requiredPerson || !requiredNo) {
      dbg('İLGİ AKTARIMI ATLANDI: Hepsini doldur ile otomatik aktarım için İlgi Kişi/Kurum/Yer ve Evrak No alanlarının ikisi de doldurulmalı.');
      return false;
    }
    const norm = v => String(v || '').replace(/\s+/g, ' ').trim().toLocaleLowerCase('tr');
    const isVisible = el => { try { return visible(el); } catch (_) { return false; } };
    const nativeClick = el => {
      if (!el) return false;
      el.scrollIntoView({ block: 'center', inline: 'center' });
      try { el.click(); return true; } catch (_) { return false; }
    };
    const exact = (scope, label) => [...scope.querySelectorAll('body *')].filter(el =>
      !root.contains(el) && isVisible(el) && el.children.length <= 4 && norm(el.textContent) === norm(label)
    ).sort((x,y) => x.textContent.length-y.textContent.length)[0] || null;
    // addEk() fonksiyonunda çalışan akordiyon açma yönteminin aynısı.
    const h = findText(/^Ekler\s*ve\s*İlgiler$/i);
    const eklerLeaf = findText(/^Ekler\s*\(\d+\)$/);
    if (!eklerLeaf) {
      if (h) {
        dbg('"Ekler ve İlgiler" başlığı bulundu; addEk() ile aynı şekilde tıklanıyor...');
        clk(h);
        await sleep(1000);
      } else {
        dbg('"Ekler ve İlgiler" başlığı addEk() bulucusuyla bulunamadı. Sayfadaki yakın başlıklar=' +
          JSON.stringify([...document.querySelectorAll('body *')]
            .filter(n => !root.contains(n) && visible(n) && n.children.length === 0 && /ekler|ilgiler/i.test(n.textContent || ''))
            .slice(0,15).map(n => ({text:(n.textContent||'').trim(),tag:n.tagName,cls:String(n.className||'')}))));
        return;
      }
    } else {
      dbg('"Ekler ve İlgiler" bölümü zaten açık (Ekler sayacı bulundu).');
    }
    const openedLeaf = findText(/^Ekler\s*\(\d+\)$/);
    if (!openedLeaf) {
      dbg('addEk() ile tıklama yapıldı fakat Ekler sayacı görünmedi. Üst başlık ve panel durumu=' +
        (h ? h.outerHTML.slice(0,500) : 'başlık yok'));
      return;
    }
    dbg('"Ekler ve İlgiler" bölümü açıldı; Ekler sayacı bulundu.');
    const basliklar = [...document.querySelectorAll('body *')].filter(el =>
      !root.contains(el) && isVisible(el) && el.children.length <= 3 &&
      /^ilgiler(?:\s*\(\d+\))?$/.test(norm(el.textContent))
    );
    let overflow = null;
    for (const baslik of basliklar) {
      let p = baslik;
      for (let i = 0; i < 8 && p && !overflow; i++, p = p.parentElement) {
        const found = p.querySelector('.dx-icon-overflow');
        if (found && isVisible(found)) overflow = found.closest('[role="button"],button,a') || found.parentElement;
      }
      if (overflow) break;
    }
    if (!overflow) { dbg('İLGİLER başlığının yanındaki üç nokta bulunamadı.'); return; }
    dbg('İLGİLER ÜÇ NOKTA BULUNDU. Menü açılıyor...');
    nativeClick(overflow);
    await sleep(700);
    const menus = [...document.querySelectorAll('.dx-overlay-wrapper,.dx-context-menu,.dx-dropdownmenu-popup,.dx-menu,.dx-menu-items-container,[role="menu"]')]
      .filter(el => !root.contains(el) && isVisible(el))
      .map(el => norm(el.innerText || el.textContent).slice(0,260)).filter(Boolean).slice(0,8);
    dbg('AÇILAN MENÜLER=' + JSON.stringify(menus));
    let sistem = exact(document, 'Sistem İçi İlgi');
    if (!sistem) {
      const ilgi = exact(document, 'İlgi');
      if (ilgi) {
        const menuItem = ilgi.closest('.dx-menu-item,[role="menuitem"],.dx-item,li') || ilgi;
        dbg('"İlgi" alt menüsü bulundu; üzerine gelme ve tıklama deneniyor. Öğe=' + menuItem.outerHTML.slice(0,500));
        ['pointerover','mouseover','mouseenter','pointerenter'].forEach(type => {
          try { menuItem.dispatchEvent(new MouseEvent(type,{bubbles:true,cancelable:true,view:window})); } catch (_) {}
        });
        await sleep(700);
        sistem = exact(document, 'Sistem İçi İlgi');
        if (!sistem) {
          nativeClick(menuItem);
          await sleep(700);
          sistem = exact(document, 'Sistem İçi İlgi');
        }
      }
    }
    if (!sistem) {
      const afterMenus = [...document.querySelectorAll('.dx-overlay-wrapper,.dx-context-menu,.dx-dropdownmenu-popup,.dx-menu,[role="menu"]')]
        .filter(el => !root.contains(el) && isVisible(el))
        .map(el => norm(el.innerText || el.textContent).slice(0,350)).filter(Boolean).slice(0,8);
      dbg('"Sistem İçi İlgi" henüz görünür değil. Menü içerikleri=' + JSON.stringify(afterMenus));
      return;
    }
    // Menü satırına değil, satırın içindeki gerçek DevExtreme düğmesine bas.
    const action = sistem.matches('[role="button"],button') ? sistem :
      (sistem.querySelector('[role="button"],button,.dx-button') ||
       sistem.closest('[role="button"],button') || sistem);
    dbg('"Sistem İçi İlgi" bulundu. Gerçek tıklama hedefi=' + action.outerHTML.slice(0,700));
    action.scrollIntoView({ block: 'center', inline: 'center' });
    clk(action);
    await sleep(1600);
    const comp = [...document.querySelectorAll('ebys-evrak-arama')].find(el => !root.contains(el) && isVisible(el));
    const scope = comp || document;
    const fields = [...scope.querySelectorAll('dx-number-box,dx-text-box,dx-date-box,dx-select-box')].filter(isVisible).map(w => {
      const label = w.querySelector('.dx-texteditor-label span,[data-mark]')?.textContent?.trim() || '';
      const input = w.querySelector('input.dx-texteditor-input,input:not([type="hidden"])');
      return {type:w.tagName.toLowerCase(),label,placeholder:input?.placeholder||'',value:input?.value||'',hiddenValue:w.querySelector('input[type="hidden"]')?.value||''};
    });
    const buttons = [...scope.querySelectorAll('button')].filter(isVisible).map(x => (x.innerText||x.textContent||'').replace(/\s+/g,' ').trim()).filter(Boolean);
    const gridHeaders = [...scope.querySelectorAll('#gridContainer .dx-header-row .dx-datagrid-text-content')].map(x=>x.textContent.trim()).filter(Boolean);
    dbg('TIKLAMA SONRASI: ' + (comp ? 'ebys-evrak-arama bileşeni açıldı.' : 'arama bileşeni açılmadı.') +
      '\nAlanlar=' + JSON.stringify(fields) + '\nButonlar=' + JSON.stringify(buttons) +
      '\nGrid sütunları=' + JSON.stringify(gridHeaders));
    if (!comp) return;

    // Evrak Tarihi Başlangıç: bugünden 3 takvim ayı öncesi.
    // Hesaplanan tarih önceki yıla düşerse aynı yılın 1 Ocak günü kullanılır.
    const startDateWidget = [...comp.querySelectorAll('dx-date-box')].find(w => {
      const label = norm(w.querySelector('.dx-field-item-label-text,.dx-texteditor-label,label')?.textContent || '');
      const input = w.querySelector('input.dx-texteditor-input,input:not([type="hidden"])');
      return /evrak tarihi başlangıç/.test(label + ' ' + norm(input?.getAttribute('aria-label') || ''));
    });
    if (!startDateWidget) {
      dbg('Evrak Tarihi Başlangıç tarih alanı bulunamadı; arama yapılmadı.');
      return;
    }
    const today = new Date();
    const monthStart = new Date(today.getFullYear(), today.getMonth() - 3, 1);
    const daysInTargetMonth = new Date(monthStart.getFullYear(), monthStart.getMonth() + 1, 0).getDate();
    const targetDate = new Date(monthStart.getFullYear(), monthStart.getMonth(),
      Math.min(today.getDate(), daysInTargetMonth));
    // Üç ay geri gitmek önceki yıla düşürüyorsa yılı değiştirme: 1 Ocak'ı seç.
    if (targetDate.getFullYear() < today.getFullYear()) {
      targetDate.setFullYear(today.getFullYear(), 0, 1);
    }
    const pad2 = n => String(n).padStart(2, '0');
    const targetISO = targetDate.getFullYear() + '-' + pad2(targetDate.getMonth() + 1) + '-' + pad2(targetDate.getDate());
    const targetTR = pad2(targetDate.getDate()) + '.' + pad2(targetDate.getMonth() + 1) + '.' + targetDate.getFullYear();
    const dateInput = startDateWidget.querySelector('input.dx-texteditor-input,input:not([type="hidden"])');
    if (!dateInput) {
      dbg('Evrak Tarihi Başlangıç kutusu bulunamadı; arama yapılmadı.');
      return;
    }

    // DevExtreme Angular bileşeninin gerçek instance'ına MAIN world köprüsü üzerinden eriş.
    // Content script isolated world'de çalıştığından window.DevExpress burada görünmeyebilir.
    const dateBridge = await chrome.runtime.sendMessage({
      type: 'EBYSX_SET_SEARCH_START_DATE',
      dateValue: targetISO
    }).catch(e => ({ ok:false, error:String(e) }));
    const dateResult = dateBridge && dateBridge.result;
    dbg('Evrak Tarihi Başlangıç MAIN-world kontrolü: ' + JSON.stringify(dateResult || dateBridge));
    if (!dateBridge || !dateBridge.ok || !dateResult || !dateResult.dateSet) {
      dbg('Başlangıç tarihi MAIN-world bileşen API üzerinden doğrulanamadı; arama yapılmadı.');
      return;
    }

    // Test formundaki Evrak No ile EBYS arama penceresinde arama yap.
    const wantedNo = String($('x-ilgi-evrakno').value || '').trim();
    const wantedPerson = String($('x-ilgi-kisi').value || '').trim();
    if (!wantedNo) { dbg('Evrak No girilmedi; arama yapılmadı.'); return; }
    const numberWidget = [...comp.querySelectorAll('dx-number-box,dx-text-box')].find(w => {
      const lab = norm(w.querySelector('.dx-field-item-label-text,.dx-texteditor-label,label')?.textContent || '');
      const attrs = [...w.querySelectorAll('input')].map(x => norm([x.getAttribute('aria-label'),x.id,x.name,x.getAttribute('placeholder')].filter(Boolean).join(' '))).join(' ');
      return /evrak\s*no/.test(lab + ' ' + attrs);
    });
    const numberInput = numberWidget?.querySelector('input.dx-texteditor-input,input:not([type="hidden"])');
    if (!numberInput) { dbg('EBYS arama penceresinde Evrak No alanı bulunamadı.'); return; }

    // dx-number-box yalnızca input.value değişikliğini değil, kendi editör olaylarını da dinler.
    // Önce alanı odakla, değeri temizleyip yaz, input/change/keyup/blur olaylarını sırayla gönder.
    numberInput.focus();
    setNative(numberInput, '');
    numberInput.dispatchEvent(new KeyboardEvent('keyup', { bubbles: true, key: 'Backspace', code: 'Backspace' }));
    setNative(numberInput, wantedNo);
    numberInput.dispatchEvent(new KeyboardEvent('keyup', { bubbles: true, key: '9', code: 'Digit9' }));
    numberInput.dispatchEvent(new Event('blur', { bubbles: true }));
    numberInput.blur();
    await sleep(500);
    const actualNo = String(numberInput.value || '').replace(/[^0-9]/g, '');
    dbg('Evrak No bileşenine değer aktarıldı. İstenen=' + wantedNo + ' | kutuda görünen=' + actualNo +
      (wantedPerson ? '\nİlgi kişi/kurum bilgisi: ' + wantedPerson : ''));
    if (actualNo !== wantedNo.replace(/[^0-9]/g, '')) {
      dbg('Evrak No kutusu istenen değeri korumadı; güvenlik için Ara düğmesine basılmadı.');
      return;
    }
    const searchButton = [...comp.querySelectorAll('button,[role="button"]')].find(b => isVisible(b) && norm(b.innerText || b.textContent) === 'ara');
    if (!searchButton) { dbg('"Ara" düğmesi bulunamadı; arama gönderilmedi.'); return; }
    await sleep(250);
    clk(searchButton);
    dbg('Evrak No kutusunda ' + actualNo + ' doğrulandı; Ara düğmesine basıldı.');
    dbg('Ara komutu gönderildi; sonuç tablosu yenilenmesi bekleniyor...');
    let matchRow = null;
    let lastRows = [];
    for (let wait = 0; wait < 50 && !matchRow; wait++) {
      await sleep(300);
      // Angular/DevExtreme tabloyu yeniden oluşturabilir; her turda bileşeni ve satırları yeniden al.
      const liveComp = [...document.querySelectorAll('ebys-evrak-arama')].find(el => !root.contains(el) && isVisible(el)) || comp;
      const gridRows = [...liveComp.querySelectorAll('#gridContainer .dx-data-row')].filter(isVisible);
      lastRows = gridRows.slice(0, 12).map(row => norm(row.innerText || row.textContent));
      // Yalnızca girilen Evrak No ile tam eşleşen satır seçilir.
      matchRow = gridRows.find(row => [...row.querySelectorAll('td[aria-colindex="3"],td')].some(cell =>
        String(cell.textContent || '').replace(/\s/g, '') === wantedNo
      )) || null;
    }
    if (!matchRow) {
      dbg('Arama sonrası Evrak No ' + wantedNo + ' bulunamadı. Görünen ilk satırlar=' + JSON.stringify(lastRows) +
        '\nTablo satır sayısı=' + lastRows.length + '\nEvrak No alanı=' + actualNo);
      return;
    }
    // Kayıt tarihini aktarım penceresi kapanmadan, bulunan aynı satırdan al ve sakla.
    const kayitTarihiHucre = matchRow.querySelector('td[aria-colindex="7"]');
    const kayitTarihi = String(kayitTarihiHucre?.textContent || '').trim();
    window.__ebysxLastIlgiKayitTarihi = kayitTarihi;
    window.__ebysxLastIlgiEvrakNo = wantedNo;
    // Grid'de Evrak No'nun SAĞINDA yer alan ilk veri hücresi "Sayı" sütunudur.
    // Sabit seçim sütunu ve aria-colindex farklılıklarına takılmamak için Evrak No
    // hücresini bulup hemen sonraki hücreyi okuyoruz.
    const evrakNoHucre = [...matchRow.querySelectorAll('td')].find(td =>
      String(td.textContent || '').trim().replace(/\s/g, '') === wantedNo
    );
    const sayiHucre = evrakNoHucre?.nextElementSibling || null;
    const sayiDegeri = String(sayiHucre?.textContent || '').replace(/\s+/g, ' ').trim();
    window.__ebysxLastIlgiSayiliYazi = !!sayiDegeri;
    dbg('Evrak No ' + wantedNo + ' satırı bulundu. Kayıt Tarihi (8. sütun)=' +
      (kayitTarihi || 'hücre boş veya bulunamadı') + ' | sağındaki Sayı hücresi=' +
      (sayiDegeri || '(boş veya bulunamadı)') + ' | sayılı yazı=' + !!sayiDegeri +
      '. Tarih ve yazı türü saklandı.');
    matchRow.scrollIntoView({block:'center'});
    await sleep(250);
    // EBYS grid'inde dx-command-select hücresi boş (&nbsp;); seçim DevExtreme klavye
    // navigasyonu üzerinden yapılmalı. Önce satırı odakla, ardından Space ile seçimi değiştir.
    const noCell = [...matchRow.querySelectorAll('td[aria-colindex="3"]')].find(td =>
      String(td.textContent || '').trim().replace(/\s/g, '') === wantedNo
    );
    if (!noCell) {
      dbg('Evrak No ' + wantedNo + ' satırı bulundu ancak aria-colindex=3 hücresi doğrulanamadı.');
      return;
    }
    const selectCell = matchRow.querySelector('td.dx-command-select[aria-colindex="1"]') ||
      matchRow.querySelector('td.dx-command-select');
    if (!selectCell) {
      dbg('Evrak No ' + wantedNo + ' satırında td.dx-command-select bulunamadı.');
      return;
    }
    const liveRow = noCell.closest('tr') || matchRow;
    const grid = liveRow.closest('.dx-datagrid');
    const isChecked = row => row.getAttribute('aria-selected') === 'true' ||
      row.classList.contains('dx-selection') ||
      !!row.querySelector('td.dx-command-select .dx-checkbox-checked');
    let gridInstance = null;
    if (!isChecked(liveRow)) {
      // İçerik betiğinin izole dünyasında DevExpress globali görünmeyebilir.
      // Bu nedenle önce sayfanın gerçek DataGrid örneğini DOM üzerindeki jQuery verisinden ara.
      try {
        const jq = window.jQuery || window.$;
        if (jq && grid) {
          gridInstance = jq(grid).dxDataGrid('instance');
        }
      } catch (_) {}
      if (!gridInstance) {
        try {
          const dxGrid = window.DevExpress?.ui?.dxDataGrid;
          if (dxGrid?.getInstance && grid) gridInstance = dxGrid.getInstance(grid);
        } catch (_) {}
      }

      if (gridInstance) {
        try {
          const visibleRows = gridInstance.getVisibleRows ? gridInstance.getVisibleRows() : [];
          const dataRow = visibleRows.find(item => item.rowType === 'data' && item.data &&
            Object.values(item.data).some(value =>
              String(value ?? '').trim().replace(/\s/g, '') === wantedNo
            ));
          if (dataRow && dataRow.key !== undefined) {
            await gridInstance.selectRows([dataRow.key], true);
            await sleep(400);
            dbg('DevExtreme selectRows çağrıldı; seçili anahtar sayısı=' +
              (gridInstance.getSelectedRowKeys?.().length ?? 'bilinmiyor'));
          } else {
            dbg('DataGrid örneği var ancak ' + wantedNo + ' için kayıt anahtarı bulunamadı.');
          }
        } catch (e) {
          dbg('DataGrid API seçim hatası: ' + (e?.message || e));
        }
      } else {
        dbg('DataGrid örneği izole dünyadan alınamadı; gerçek seçim hücresine tıklama deneniyor.');
      }
    }

    // DevExtreme'in seçim sütunu HTML'de boş (&nbsp;) olsa da tıklama olayı grid tarafından yakalanabilir.
    let currentRow = [...(grid || liveRow.parentElement).querySelectorAll('tr.dx-data-row')].find(row =>
      [...row.querySelectorAll('td[aria-colindex="3"]')].some(td =>
        String(td.textContent || '').trim().replace(/\s/g, '') === wantedNo
      )
    ) || liveRow;
    let currentSelectCell = currentRow.querySelector('td.dx-command-select[aria-colindex="1"]') ||
      currentRow.querySelector('td.dx-command-select');
    if (!isChecked(currentRow) && currentSelectCell) {
      currentSelectCell.scrollIntoView({block:'center',inline:'center'});
      clk(currentSelectCell);
      await sleep(500);
      currentRow = currentSelectCell.closest('tr') || currentRow;
    }
    if (!isChecked(currentRow)) {
      // Bazı ekranlarda seçim selectByClick ile tüm satırdan yapılır.
      clk(currentRow);
      await sleep(500);
    }

    currentRow = [...(grid || liveRow.parentElement).querySelectorAll('tr.dx-data-row')].find(row =>
      [...row.querySelectorAll('td[aria-colindex="3"]')].some(td =>
        String(td.textContent || '').trim().replace(/\s/g, '') === wantedNo
      )
    ) || currentRow;

    // DevExtreme seçim sütunu sabitlenmiş ayrı bir tabloda render edilmiş olabilir.
    // Bu durumda evrak numarasının bulunduğu satırda ikon yoktur; aynı aria-rowindex'li
    // sabit sütun satırındaki gerçek span.dx-checkbox-icon tıklanmalıdır.
    if (!isChecked(currentRow)) {
      const targetRowIndex = currentRow.getAttribute('aria-rowindex');
      const allIcons = [...(grid || document).querySelectorAll('.dx-checkbox-icon')];
      const matchingIcons = allIcons.filter(icon => {
        const iconRow = icon.closest('tr');
        return iconRow &&
          iconRow.getAttribute('aria-rowindex') === targetRowIndex &&
          icon.closest('.dx-datagrid') === grid;
      });
      dbg('Sabit seçim sütunu taraması: hedef aria-rowindex=' + targetRowIndex +
        ', eşleşen ikon=' + matchingIcons.length + ', toplam ikon=' + allIcons.length +
        ', ikon satırları=' + JSON.stringify(allIcons.map(icon => ({
          rowIndex: icon.closest('tr')?.getAttribute('aria-rowindex') || '',
          rowClass: icon.closest('tr')?.className || '',
          cellIndex: icon.closest('td')?.getAttribute('aria-colindex') || '',
          tableClass: icon.closest('table')?.className || ''
        }))));
      const rowIcon = matchingIcons.find(icon => !icon.closest('.dx-checkbox-checked'));
      if (rowIcon) {
        rowIcon.scrollIntoView({block:'center',inline:'center'});
        clk(rowIcon);
        await sleep(600);
        currentRow = [...(grid || liveRow.parentElement).querySelectorAll('tr.dx-data-row')].find(row =>
          [...row.querySelectorAll('td[aria-colindex="3"]')].some(td =>
            String(td.textContent || '').trim().replace(/\s/g, '') === wantedNo
          )
        ) || currentRow;
        dbg('Aynı satır numarasındaki sabit seçim ikonu tıklandı; seçim=' + isChecked(currentRow));
      }
    }
    const currentCell = currentRow.querySelector('td.dx-command-select') || currentSelectCell;
    const verified = isChecked(currentRow);
    if (!verified) {
      const gridIcons = [...(grid || currentRow).querySelectorAll('.dx-checkbox-icon')].map(icon => ({
        html: icon.outerHTML,
        rowText: icon.closest('tr')?.innerText?.trim().slice(0,180) || '',
        cellIndex: icon.closest('td')?.getAttribute('aria-colindex') || ''
      }));
      dbg('Evrak No ' + wantedNo + ' bulundu fakat seçim doğrulanamadı. ' +
        'aria-selected=' + currentRow.getAttribute('aria-selected') +
        ', class=' + currentRow.className +
        ', seçim hücresi=' + (currentCell?.outerHTML || 'YOK') +
        ', griddeki checkbox ikonları=' + JSON.stringify(gridIcons));
      return;
    }
    dbg('Evrak No ' + wantedNo + ' satırı seçildi ve DOM üzerinden doğrulandı.');

    // Bu aktarım düğmesi ebys-evrak-arama bileşeninin dışında, Angular
    // sarmalayıcısında (button.btn.btn-success) render ediliyor. Bu nedenle
    // yalnızca bileşen içini değil, sayfadaki gerçek düğmeleri tara.
    const transferButton = [...document.querySelectorAll('button.btn-success, button')].find(b => {
      if (root.contains(b)) return false;
      // toLocaleLowerCase('tr-TR') ASCII "I" harfini "ı" yapar;
      // EBYS düğmesindeki "Ilgi" yazımı için standart toLowerCase kullan.
      const label = String(b.innerText || b.textContent || '')
        .replace(/\\s+/g, ' ').trim().toLowerCase()
        .replace(/[“”]/g, '"');
      return label.includes('seçilenleri') && label.includes('ilgi') &&
        label.includes('olarak aktar') &&
        !b.disabled && b.getAttribute('aria-disabled') !== 'true';
    });
    if (!transferButton) {
      dbg('Seçim kutusu işaretlendi fakat etkin "Seçilenleri Ilgi olarak aktar" düğmesi bulunamadı. Aktarım yapılmadı.');
      return;
    }
    clk(transferButton);
    await sleep(900);
    const finalTransfer = [...document.querySelectorAll('button')].find(b =>
      !root.contains(b) && isVisible(b) && norm(b.innerText || b.textContent) === 'aktar' &&
      !b.disabled && b.getAttribute('aria-disabled') !== 'true'
    );
    if (!finalTransfer) {
      dbg('"Seçilenleri Ilgi olarak aktar" tıklandı; son ekrandaki "Aktar" düğmesi bulunamadı. Ekran kontrolü gerekli.');
      return;
    }
    clk(finalTransfer);
    await sleep(1000);

    // EBYS'nin otomatik oluşturduğu "tarih tarihli dilekçe" metnini,
    // girilen kişi/kurum + kayıt tarihi + evrak numarasıyla oluşturulan metinle değiştir.
    const kayitTarihiHam = String(window.__ebysxLastIlgiKayitTarihi || '').trim();
    // Kayıt tarihi saat içeriyor olsa bile yalnızca gg.aa.yyyy bölümünü kullan.
    const kayitTarihiMetin = kayitTarihiHam.match(/\b(\d{2}\.\d{2}\.\d{4})\b/)?.[1] || '';
    const kisiHarfleri = Array.from(wantedPerson).filter(ch => /[a-zçğıöşü]/i.test(ch));
    const kisiSonHarf = kisiHarfleri[kisiHarfleri.length - 1] || '';
    const sonUnlu = (Array.from(wantedPerson).reverse().find(ch => /[aeıioöuü]/i.test(ch)) || 'i').toLocaleLowerCase('tr');
    const ekTablosu = { a:'ın', ı:'ın', e:'in', i:'in', o:'un', u:'un', ö:'ün', ü:'ün' };
    // Özel adlara gelen ek kesmeyle ayrılır: Harita'nın, Kurumun değil Kurum'un.
    const iyelikEki = (/[aeıioöuü]/i.test(kisiSonHarf) ? 'n' : '') + (ekTablosu[sonUnlu] || 'in');
    const sayiliYaziMi = window.__ebysxLastIlgiSayiliYazi === true;
    const ilgiMetni = wantedPerson + "'" + iyelikEki + ' ' + kayitTarihiMetin +
      ' tarih ve ' + wantedNo + (sayiliYaziMi ? ' sayılı yazısı.' : ' kayıt sayılı dilekçesi.');
    const aciklamaAdaylari = [...document.querySelectorAll('input[maxlength="255"]')]
      .filter(input => !root.contains(input));
    const aciklamaInput = aciklamaAdaylari.find(isVisible) || aciklamaAdaylari[0] || null;
    dbg('İlgi açıklama alanı taraması: tarih ham=' + kayitTarihiHam +
      ' | tarih=' + kayitTarihiMetin + ' | maxlength=255 alan sayısı=' + aciklamaAdaylari.length +
      ' | görünür=' + !!(aciklamaInput && isVisible(aciklamaInput)));
    if (aciklamaInput && wantedPerson && kayitTarihiMetin && wantedNo) {
      aciklamaInput.focus();
      setNative(aciklamaInput, ilgiMetni);
      aciklamaInput.dispatchEvent(new Event('input', { bubbles:true }));
      aciklamaInput.dispatchEvent(new Event('change', { bubbles:true }));
      aciklamaInput.blur();
      dbg('İlgi açıklaması otomatik metnin yerine yazıldı: ' + ilgiMetni);
      ilgiKullanimArtir(wantedPerson);
    } else {
      dbg('Aktarım tamamlandı ancak açıklama alanı veya gerekli bilgi bulunamadı. Kişi/kurum=' +
        wantedPerson + ' | Kayıt Tarihi=' + kayitTarihiMetin + ' | Evrak No=' + wantedNo);
    }
    dbg('Evrak No ' + wantedNo + ' seçildi ve iki aktarım adımı tamamlandı. Saklanan Kayıt Tarihi=' + (kayitTarihiMetin || '(bulunamadı)') + '.');
    return !!(aciklamaInput && wantedPerson && kayitTarihiMetin && wantedNo);
  }
  $('x-ekbtn').onclick = addEk;
  $('x-ilgi-test').onclick = testSistemIciIlgi;

  // İlgi kişi/kurum/yer listesi: açılır panelde gösterilir, tarayıcıda kalıcı saklanır.
  const ILGI_LIST_KEY = 'ilgiKisiKurumYerListesi';
  // Eski sürümdeki düz metin dizisi de okunur; yeni biçimde kullanım sayısı saklanır.
  const ilgiListeOku = () => {
    try {
      const v = JSON.parse(get(ILGI_LIST_KEY, '[]'));
      if (!Array.isArray(v)) return [];
      const tekil = [];
      v.forEach(x => {
        const item = typeof x === 'string'
          ? { ad: x.trim(), kullanim: 0 }
          : { ad: String(x?.ad || '').trim(), kullanim: Math.max(0, Number(x?.kullanim) || 0) };
        if (!item.ad) return;
        const eski = tekil.find(y => y.ad.toLocaleLowerCase('tr') === item.ad.toLocaleLowerCase('tr'));
        if (eski) eski.kullanim = Math.max(eski.kullanim, item.kullanim);
        else tekil.push(item);
      });
      return tekil;
    } catch (_) { return []; }
  };
  const ilgiListeYaz = liste => set(ILGI_LIST_KEY, JSON.stringify(liste));
  function ilgiKullanimArtir(ad) {
    const anahtar = String(ad || '').trim().toLocaleLowerCase('tr');
    const liste = ilgiListeOku();
    const kayit = liste.find(x => x.ad.toLocaleLowerCase('tr') === anahtar);
    if (!kayit) return;
    kayit.kullanim++;
    ilgiListeYaz(liste);
    ilgiListeCiz();
    dbg('İlgi kişi/kurum kullanım sayısı artırıldı: ' + kayit.ad + ' (' + kayit.kullanim + ')');
  }
  function ilgiListeCiz() {
    const box = $('x-ilgi-kisi-liste');
    const q = String($('x-ilgi-kisi-ara').value || '').trim().toLocaleLowerCase('tr');
    const liste = ilgiListeOku().sort((a,b) => b.kullanim - a.kullanim || a.ad.localeCompare(b.ad, 'tr'));
    const gorunen = liste.filter(x => !q || x.ad.toLocaleLowerCase('tr').includes(q));
    box.innerHTML = '';
    $('x-ilgi-kisi-ac').textContent = 'Kayıtlıları Göster (' + liste.length + ') ' + ($('x-ilgi-kisi-pop').style.display === 'none' ? '▾' : '▴');
    if (!liste.length) {
      const bilgi = document.createElement('div');
      bilgi.textContent = 'Henüz kayıt yok. Bir isim yazıp “+ Listeye Ekle” düğmesine basın.';
      bilgi.style.cssText = 'padding:7px;color:#777;font-size:11px';
      box.appendChild(bilgi); return;
    }
    if (!gorunen.length) {
      const bilgi = document.createElement('div');
      bilgi.textContent = 'Eşleşen kayıt bulunamadı.';
      bilgi.style.cssText = 'padding:7px;color:#777;font-size:11px';
      box.appendChild(bilgi); return;
    }
    gorunen.forEach(item => {
      const ad = item.ad;
      const satir = document.createElement('div');
      satir.style.cssText = 'display:flex;align-items:center;gap:4px;padding:2px 3px;border-bottom:1px solid #eee';
      const sec = document.createElement('button');
      sec.type = 'button'; sec.textContent = ad; sec.title = 'Seçmek için tıklayın';
      sec.style.cssText = 'flex:1;min-width:0;text-align:left;border:0;background:transparent;color:#333;padding:6px 5px;cursor:pointer;overflow:hidden;text-overflow:ellipsis';
      sec.onmouseenter = () => sec.style.background = '#e3f2fd';
      sec.onmouseleave = () => sec.style.background = 'transparent';
      sec.onclick = () => { $('x-ilgi-kisi').value = ad; $('x-ilgi-kisi-pop').style.display = 'none'; ilgiListeCiz(); };
      const sil = document.createElement('button');
      sil.type = 'button'; sil.textContent = '×'; sil.title = 'Listeden sil';
      sil.style.cssText = 'border:0;border-radius:3px;background:#fbe9e7;color:#b71c1c;padding:3px 9px;cursor:pointer;font-size:15px';
      sil.onclick = () => {
        ilgiListeYaz(ilgiListeOku().filter(x => x.ad !== ad));
        if ($('x-ilgi-kisi').value === ad) $('x-ilgi-kisi').value = '';
        ilgiListeCiz();
      };
      satir.append(sec, sil); box.appendChild(satir);
    });
  }
  $('x-ilgi-kisi-ac').onclick = () => {
    const pop = $('x-ilgi-kisi-pop');
    pop.style.display = pop.style.display === 'none' ? 'block' : 'none';
    ilgiListeCiz();
    if (pop.style.display !== 'none') $('x-ilgi-kisi-ara').focus();
  };
  $('x-ilgi-kisi-ara').addEventListener('input', ilgiListeCiz);
  $('x-ilgi-kisi-ekle').onclick = () => {
    const ad = String($('x-ilgi-kisi').value || '').trim();
    if (!ad) { dbg('Listeye eklenecek kişi/kurum/yer adını yazın.'); $('x-ilgi-kisi').focus(); return; }
    const liste = ilgiListeOku();
    if (!liste.some(x => x.ad.toLocaleLowerCase('tr') === ad.toLocaleLowerCase('tr'))) {
      liste.push({ ad, kullanim: 0 }); ilgiListeYaz(liste);
      dbg('İlgi listesine eklendi: ' + ad);
    } else dbg('Bu kayıt listede zaten var: ' + ad);
    $('x-ilgi-kisi-pop').style.display = 'block';
    $('x-ilgi-kisi-ara').value = '';
    ilgiListeCiz();
  };
  $('x-ilgi-kisi-temizle').onclick = () => { $('x-ilgi-kisi').value = ''; };
  ilgiListeCiz();
  async function pickRota(q) {
    const t = await openField('rota'); if (!t) { dbg('Rota alanı bulunamadı'); return false; }
    await sleep(900);
    const norm = x => x.replace(/\s+/g, ' ').trim().toLocaleLowerCase('tr'), nq = norm(q);
    const vis = () => [...document.querySelectorAll('input')].filter(i => !root.contains(i) && visible(i));
    let inp = null;
    const sel = vis().find(i => /rota adlar/i.test(i.value));
    if (sel) { let p = sel; for (let k = 0; k < 6 && p && !inp; k++, p = p.parentElement) inp = [...p.querySelectorAll('input')].find(i => i !== sel && visible(i) && i.type !== 'checkbox' && !/rota adlar|tüm rota/i.test(i.value)); }
    const ae = document.activeElement;
    if (!inp && ae && !root.contains(ae) && ae.tagName === 'INPUT') inp = ae;
    if (inp) {
      inp.focus();
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(inp, q);
      inp.dispatchEvent(new Event('input', { bubbles: true }));
      inp.dispatchEvent(new KeyboardEvent('keyup', { key: 'n', bubbles: true }));
      await sleep(1200);
    }
    const cands = [...document.querySelectorAll('body *')].filter(n => !root.contains(n) && n.tagName !== 'INPUT' && visible(n) && n.children.length === 0 && norm(n.textContent) === nq);
    const near = [...document.querySelectorAll('body *')].filter(n => !root.contains(n) && visible(n) && n.children.length === 0 && norm(n.textContent).includes(nq)).slice(0, 8).map(n => n.tagName + '.' + String(n.className).slice(0, 30) + ' "' + n.textContent.trim().slice(0, 40) + '"');
    dbg('ROTA q=' + q + '\nARAMA KUTUSU=' + (inp ? 'bulundu' : 'YOK') + '\nTAM EŞLEŞEN=' + cands.length + '\nYAKINLAR=' + near.join(' | ') + (cands.length ? '\nHTML=' + cands[cands.length - 1].parentElement.outerHTML.slice(0, 400) : ''));
    if (!cands.length) return false;
    const c = cands[cands.length - 1];
    for (const el of [c, c.parentElement, c.parentElement && c.parentElement.parentElement]) {
      if (!el) continue;
      clk(el); await sleep(900);
      if (inp ? !document.contains(inp) || !visible(inp) : true) break;
    }
    $('x-dbg').value += '\nTIKLAMA SONRASI arama kutusu görünür=' + (inp ? visible(inp) : 'yok');
    return true;
  }
  async function pick(kind, q) {
    q = q.trim(); if (!q) return false;
    if (kind === 'rota') return pickRota(q);
    const isCode = /^[\d.]+$/.test(q);
    const re = isCode ? new RegExp('(^|[^\\d.])' + q.replace(/\./g, '\\.') + '(?!\\d|\\.\\d)') : null;
    const find = os => os.find(o => isCode ? re.test(o.text) : o.text.toLocaleLowerCase('tr').includes(q.toLocaleLowerCase('tr')));
    const t = await openField(kind); if (!t) return false;
    if (isCode) await expandPath(q); else if (!find(listOptions())) await typeSearch(q);
    let o = find(listOptions());
    if (!o) { await expandAll(); o = find(listOptions()); }
    const all = listOptions();
    dbg('PICK ' + kind + ' q=' + q + '\nSEÇENEK SAYISI=' + all.length + '\nİLK 12=' + all.slice(0, 12).map(x => x.text.slice(0, 70)).join(' | ') + '\nEŞLEŞEN=' + (o ? o.text.slice(0, 100) + '\nHTML=' + o.el.outerHTML.slice(0, 500) : 'YOK') + '\nAĞAÇ ÖĞE=' + treeItems().length + ' TOGGLE=' + document.querySelectorAll('.dx-overlay-wrapper .dx-treeview-toggle-item-visibility').length + (o ? '' : '\nHOST=' + (window.__ebysxHost ? window.__ebysxHost.outerHTML.slice(0, 400) : 'YOK') + '\nAKTİF=' + (document.activeElement ? document.activeElement.outerHTML.slice(0, 200) : '') + '\nGÖRÜNÜR POPUPLAR=' + [...document.querySelectorAll('.dx-overlay-wrapper,.dx-popup-wrapper,[role=dialog],[role=listbox],.dx-dropdowneditor-overlay-flipped')].filter(visible).map(w => w.outerHTML.slice(0, 700)).join('\n---\n')));
    if (!o) return false;
    o.el.scrollIntoView({ block: 'nearest' });
    const how = await clickOpt(o, isCode ? q : '');
    const hv = (window.__ebysxHost && window.__ebysxHost.querySelector('input')) ? window.__ebysxHost.querySelector('input').value : '';
    await closePopup();
    $('x-dbg').value += '\n' + lastClick + '\nTIKLAMA YÖNTEMİ=' + (how || 'HİÇBİR ETKİ GÖRÜLMEDİ') + ' input.value=' + hv + ' popup(kapatma sonrası)=' + listOptions().length;
    return !!how;
  }
  $('x-cp').onclick = () => { const t = $('x-dbg'); t.select(); try { navigator.clipboard.writeText(t.value); } catch (e) { document.execCommand('copy'); } };
  $('x-clr').onclick = () => { $('x-dbg').value = ''; };
  $('x-ilgi').onclick = async () => { try { await ilgiKayitSayisiEkle(); } catch (e) { dbg('İLGİ hata: ' + (e.message || e)); } try { navigator.clipboard.writeText($('x-dbg').value).catch(() => {}); } catch (_) {} };
  $('x-net').onclick = async () => {
    const needle = $('x-net-q').value.trim();
    if (!needle) { dbg('AĞDA ARA: önce arayacak evrak numarasını yazın.'); return; }
    let ver = '?'; try { ver = chrome.runtime.getManifest().version; } catch (_) {}
    const rs = (await rpc({ t: 'net', needle }, 2500)).filter(r => r && r.net);
    let out = 'EKLENTİ SÜRÜMÜ=' + ver + ' | q=' + needle + ' | yanıt veren çerçeve=' + rs.length;
    for (const r of rs) {
      out += '\nÇERÇEVE ' + r.url + ' | kanca=' + r.mark + ' | yakalanan JSON=' + (r.bufLen == null ? 'yok' : r.bufLen) + (r.err ? ' | HATA=' + r.err : '') + (r.nohook ? ' | kanca yanıt vermedi' : '');
      if (r.urls && r.urls.length) out += '\n  son istekler: ' + r.urls.join(' || ');
      for (const h of (r.result || [])) out += '\n  EŞLEŞME ' + h.method + ' ' + h.url + (h.req ? '\n  İSTEK=' + h.req : '') + (h.hits || []).map(x => '\n  ALAN=' + x.path + '\n  KOMŞU=' + JSON.stringify(x.komsu)).join('');
    }
    dbg(out);
    try { navigator.clipboard.writeText($('x-dbg').value).catch(() => {}); } catch (_) {}
  };
  $('x-dq').value = get('dq', ''); $('x-rq').value = get('rq', '');
  $('x-dq').oninput = () => set('dq', $('x-dq').value); $('x-rq').oninput = () => set('rq', $('x-rq').value);
  $('x-dsec').onclick = async () => { if (!(await pick('dosya', $('x-dq').value))) alert('Dosya planı seçilemedi'); };
  $('x-rsec').onclick = async () => { if (!(await pick('rota', $('x-rq').value))) alert('Rota seçilemedi'); };
  // ---- Şablon listesi ve bağımsız İş-Takip aktarım modülü ----
  let isTakipVerisi = null;
  function showHome() {
    CUR = null;
    $('x-form').style.display = 'none';
    $('x-import').style.display = 'none';
    $('x-home').style.display = 'block';
  }
  function showIsTakip() {
    CUR = null;
    isTakipVerisi = null;
    $('x-home').style.display = 'none';
    $('x-form').style.display = 'none';
    $('x-import').style.display = 'block';
    $('x-is-onizleme').style.display = 'none';
    $('x-is-aktar').style.display = 'none';
    $('x-is-dq').value = get('dq', '');
    // İş Takip rotası bağımsız saklanır; ilk kullanımda eski ortak rotayı başlangıç değeri olarak al.
    $('x-is-rq').value = get('is_rq', get('rq', ''));
    $('x-is-dl').style.display = 'none';
    $('x-is-rl').style.display = 'none';
    showSel('dosya'); showSel('rota', true);
    $('x-is-durum').textContent = '';
  }
  function isTakipKoduOku(kod) {
    const prefix = 'IS-TAKIP-EBYS1:';
    const t = String(kod || '').trim();
    if (!t.startsWith(prefix)) throw new Error('Kod tanınmadı. İş-Takip programından kopyalanan kodun tamamını yapıştırın.');
    const b64 = t.slice(prefix.length).replace(/-/g, '+').replace(/_/g, '/');
    const padded = b64 + '='.repeat((4 - b64.length % 4) % 4);
    const raw = atob(padded);
    const bytes = Uint8Array.from(raw, ch => ch.charCodeAt(0));
    const data = JSON.parse(new TextDecoder('utf-8').decode(bytes));
    if (!data || data.version !== 1 || data.source !== 'is-takip') throw new Error('Aktarım kodunun sürümü veya kaynağı desteklenmiyor.');
    if (!Number.isFinite(Number(data.record_id)) || !String(data.subject || '').trim() || !String(data.body || '').trim())
      throw new Error('Kodun içinde konu, üst yazı metni veya kayıt numarası eksik.');
    if (!Array.isArray(data.parcels) || !data.parcels.length || !String(data.parcels[0].parsel || '').trim())
      throw new Error('Kodun içinde geçerli ada/parsel bilgisi bulunamadı.');
    return data;
  }
  $('x-import-back').onclick = showHome;
  $('x-is-dq').oninput = () => set('dq', $('x-is-dq').value);
  $('x-is-rq').oninput = () => set('is_rq', $('x-is-rq').value);
  $('x-is-dsec').onclick = async () => {
    const q = $('x-is-dq').value.trim();
    if (!q || !(await pick('dosya', q))) { $('x-is-durum').textContent = 'Standart Dosya Planı seçilemedi. Kod veya adı kontrol edin.'; return; }
    set('dq', q); set('sel_dosya', q); showSel('dosya');
    $('x-is-durum').textContent = 'Standart Dosya Planı seçildi.';
  };
  $('x-is-rsec').onclick = async () => {
    const q = $('x-is-rq').value.trim();
    if (!q || !(await pick('rota', q))) { $('x-is-durum').textContent = 'Rota seçilemedi. EBYS rota adını kontrol edin.'; return; }
    set('is_rq', q); set('is_sel_rota', q); showSel('rota', true);
    $('x-is-durum').textContent = 'Rota seçildi.';
  };
  $('x-is-dlist').onclick = () => listInto('dosya', $('x-is-dq').value.trim(), $('x-is-dl'));
  $('x-is-rlist').onclick = () => listInto('rota', $('x-is-rq').value.trim(), $('x-is-rl'));
  $('x-is-oku').onclick = () => {
    try {
      isTakipVerisi = isTakipKoduOku($('x-is-kod').value);
      const d = isTakipVerisi;
      const parseller = d.parcels.map(p => (p.ada && p.ada !== '0' ? p.ada + '/' : '') + p.parsel).join(', ');
      $('x-is-onizleme').textContent =
        'Kayıt No: ' + d.record_id + '\n' +
        'Konu: ' + d.subject + '\n' +
        'Karar: ' + d.encumen_date + ' / ' + d.decision_number + '\n' +
        'Mahalle: ' + d.mahalle + '\n' +
        'Ada/Parseller: ' + parseller + '\n' +
        'Ek: ' + (d.attachment || '1 adet dosya') + '\n' +
        'Ek üst verisi: ' + (d.attachment_metadata || '') + '\n\n' +
        'Üstyazı metni:\n' + d.body;
      $('x-is-onizleme').style.display = 'block';
      $('x-is-aktar').style.display = '';
      $('x-is-durum').textContent = 'Kod başarıyla okundu. Bilgileri kontrol edip EBYS\'ye Aktar düğmesine basın.';
    } catch (e) {
      isTakipVerisi = null;
      $('x-is-onizleme').style.display = 'none';
      $('x-is-aktar').style.display = 'none';
      $('x-is-durum').textContent = 'Kod okunamadı: ' + (e && e.message ? e.message : String(e));
    }
  };
  // İş-Takip aktarımı: dağıtım aramasını ana belge dahil tüm iç çerçevelerde yürüt.
  // İlgi cümlesine "tarihli ve NNNN kayıt sayılı" ekle; evrak no EBYS'nin kendi API yanıtından (GelenEvrakDetayGetir) alınır.
  async function ilgiKayitSayisiEkle() {
    const total = window.frames.length + 1;
    const rs = (await rpc({ t: 'ilgi' }, 12000, b => b.some(x => x && x.ilgi && x.n > 0) || b.filter(x => x && x.ilgi).length >= total)).filter(x => x && x.ilgi);
    const act = rs.filter(x => x.total || x.n || (x.log && x.log !== 'düzeltilecek ilgi yok'));
    dbg('İLGİ: ' + (act.length ? act.map(x => x.log).join(' || ') : 'düzeltilecek ilgi bulunamadı (zaten düzeltilmiş olabilir)'));
    return act.some(x => x.n > 0);
  }
  async function addBursaKadastroDagitimi() {
    const rs = await rpc({ t: 'dagitim' }, 9000, bucket => bucket.some(x => x && x.dagitim && x.ok));
    const done = rs.find(x => x && x.dagitim && x.ok);
    if (done) { dbg('DAĞITIM: ' + done.log); return true; }
    const logs = rs.filter(x => x && x.dagitim).map(x => x.log);
    dbg('DAĞITIM: Hiçbir çerçevede kurum ekleme tamamlanamadı. ' + (logs.join(' || ') || 'Alt çerçevelerden yanıt alınamadı.'));
    try { const t = $('x-dbg').value; (navigator.clipboard.writeText(t)).catch(()=>{}); } catch (_) {}
    return false;
  }

  $('x-is-aktar').onclick = async () => {
    const d = isTakipVerisi;
    if (!d) return;
    const konu = konuInput();
    if (!konu) {
      $('x-is-durum').textContent = 'EBYS Konu alanı bulunamadı. Evrak yazma ekranında olduğunuzu kontrol edin.';
      return;
    }
    $('x-is-aktar').disabled = true;
    $('x-is-durum').textContent = 'Aktarım başladı...';
    $('x-dbg').value = '';
    try {
      const dosyaQ = $('x-is-dq').value.trim();
      const rotaQ = $('x-is-rq').value.trim();
      if (!dosyaQ) throw new Error('Aktarımdan önce Standart Dosya Planı seçmelisiniz.');
      if (!rotaQ) throw new Error('Aktarımdan önce Rota seçmelisiniz.');
      $('x-is-durum').textContent = 'Standart Dosya Planı seçiliyor...';
      if (!(await pick('dosya', dosyaQ))) throw new Error('Standart Dosya Planı EBYS ekranında seçilemedi.');
      set('dq', dosyaQ); set('sel_dosya', dosyaQ); showSel('dosya');
      $('x-is-durum').textContent = 'Rota seçiliyor...';
      if (!(await pick('rota', rotaQ))) throw new Error('Rota EBYS ekranında seçilemedi.');
      set('is_rq', rotaQ); set('is_sel_rota', rotaQ); showSel('rota', true);
      commitVal(konu, d.subject);
      $('x-ek').value = d.attachment || '1 adet dosya';
      const ekOk = await addEk(true);
      if (!ekOk) throw new Error('Fiziksel ek eklenemedi. EBYS ekranındaki Ekler bölümünü kontrol edin.');
      await sleep(700);
      $('x-is-durum').textContent = 'Bursa Kadastro Müdürlüğü dağıtıma ekleniyor...';
      const dagitimOk = await addBursaKadastroDagitimi();
      if (!dagitimOk) throw new Error('Bursa Kadastro Müdürlüğü dağıtıma eklenemedi. DAĞITIMLAR bölümünü kontrol edin.');
      await sleep(900);
      $('x-is-durum').textContent = 'İlgi cümlesine kayıt sayısı ekleniyor...';
      try { await ilgiKayitSayisiEkle(); } catch (e) { dbg('İLGİ hata: ' + (e.message || e)); }
      await sleep(600);
      const ilk = d.parcels[0];
      const evrakOk = await fillEvrak(ilk.ada || '0', ilk.parsel);
      if (!evrakOk) throw new Error('Evrak ada/parsel üst verisi doldurulamadı. Ek Üst Veriler bölümünü kontrol edin.');
      await sleep(900);
      const ok = await fillMetin(true, false, d.body);
      $('x-is-durum').textContent = ok
        ? 'Aktarım tamamlandı. Konu, fiziksel ek, Bursa Kadastro Müdürlüğü dağıtımı, Evrak ada/parsel üst verisi ve üstyazı metni EBYS ekranına aktarıldı.'
        : 'Konu ve ek bilgileri aktarıldı; üstyazı metni RichEdit alanına yazılamadı.\n\n' + $('x-dbg').value.slice(-2200);
    } catch (e) {
      const hata = e && e.message ? e.message : String(e);
      const teshis = String($('x-dbg').value || '').trim();
      $('x-is-durum').textContent = 'Aktarım sırasında hata: ' + hata +
        (teshis ? '\\n\\nOtomatik teşhis:\\n' + teshis.slice(-1800) : '');
    } finally {
      $('x-is-aktar').disabled = false;
    }
  };
  function applyTemplate(id) {
    const t = SABLONLAR.find(x => x.id === id); if (!t) return;
    CUR = id; $('x-home').style.display = 'none'; $('x-form').style.display = 'block';
    $('x-tname').textContent = t.ad;
    root.querySelectorAll('.t-ifraz').forEach(e => { e.style.display = (id !== 'tevhitifraz' && id !== 'kyasinirtehvit') ? '' : 'none'; });
    // Sistem İçi İlgi aktarımı ve Sayı sütununa göre cümle kurma özelliği:
    // KYA içi ifraz, tevhit + ifraz ve KYA sınırından ifraz şablonlarında da kullanılabilir.
    const ilgiAktif = ['ifraz', 'ifraztest', 'tevhitifraz', 'kyasinir', 'kyasinirtehvit'].includes(id);
    $('x-ilgi-test').style.display = ilgiAktif ? '' : 'none';
    $('x-ilgi-fields').style.display = ilgiAktif ? '' : 'none';
    $('x-ilgi-test').textContent = id === 'ifraztest' ? 'Sistem İçi İlgi Testi' : 'Sistem İçi İlgi Aktar';
    root.querySelectorAll('.t-tevhit').forEach(e => { e.style.display = (id === 'tevhitifraz' || id === 'kyasinirtehvit') ? '' : 'none'; });
    if (id === 'kyasinir') { KSEN = get('kya_sen_kyasinir', get('kya_sen', 'iki')) === 'tek' ? 'tek' : 'iki'; OUT = new Set([KSEN === 'iki' ? 'a' : 'a']); }
    if (id === 'kyasinirtehvit') { KSEN = get('kya_sen_kyasinirtehvit', 'iki') === 'tek' ? 'tek' : 'iki'; OUT = new Set(['b']); }
    $('x-cinsvar').checked = !!t.cinsVar;
    $('x-cins').value = t.cins ? get('cins_' + id, t.cins) : get('cins', '');
    $('x-n').max = LET().length; $('x-n').value = get('n_' + id, t.n); resetFromN();
  }
  SABLONLAR.forEach(t => {
    const d = document.createElement('div'); d.className = 'ebysx-card'; d.innerHTML = '<b></b><span></span>';
    d.firstChild.textContent = t.ad; d.lastChild.textContent = t.ac; d.onclick = () => applyTemplate(t.id);
    $('x-cards').appendChild(d);
  });
  const isKart = document.createElement('div');
  isKart.className = 'ebysx-card';
  isKart.innerHTML = '<b></b><span></span>';
  isKart.firstChild.textContent = 'İş Takip Üstyazı Aktarımı';
  isKart.lastChild.textContent = 'İş-Takip programından alınan kodla konu, üstyazı, ek ve parsel üst verisini doldurur.';
  isKart.onclick = showIsTakip;
  $('x-cards').appendChild(isKart);
  $('x-back').onclick = showHome;
  $('x-prevbtn').onclick = () => { $('x-dbg').value = ''; dbg(buildHtml().split('<br>').join('\n\n').replace(/&lt;/g, '<').replace(/&amp;/g, '&')); };

  // ---- Soldaki Evrak / Tebligat / Mahkeme kutusu: Evrak-Ada ve Evrak-Parsel ----
  const EVRAK_ADA = /^evrak[\s_-]*ada\*?$/i, EVRAK_PAR = /^evrak[\s_-]*parsel\*?$/i;
  const keyEsc = t => new KeyboardEvent(t, { key: 'Escape', code: 'Escape', keyCode: 27, which: 27, bubbles: true });
  // "Ek Üst Veriler" bölümü kapalıysa aç (açıkken tıklamak kapatır, o yüzden önce kutunun görünürlüğüne bak)
  const tagboxlar = () => [...document.querySelectorAll('.dx-tagbox')].filter(n => !root.contains(n) && visible(n));
  const UVT = /üst\s*veri\s*tipi/i;
  async function openUstVeriler() {
    if (looseFind(UVT)) return true;                   // "Üst Veri Tipi" zaten görünüyor = bölüm açık
    const h = findText(/^Ek\s*Üst\s*Veriler$/i);
    if (!h) { dbg('EVRAK: "Ek Üst Veriler" başlığı bulunamadı'); return false; }
    const before = tagboxlar().length;
    h.scrollIntoView({ block: 'center' });
    clk(h.closest('button,.accordion-button,[role=button]') || h);
    for (let i = 0; i < 12 && !(looseFind(UVT) || tagboxlar().length > before); i++) await sleep(300);
    return !!looseFind(UVT) || tagboxlar().length > 0;
  }
  // Ekranda açık kalmış açılır pencereleri (dosya planı / rota) kapat; Evrak kutusuyla karışmasınlar
  async function acikPopuplariKapat() {
    const acik = () => [...document.querySelectorAll('.dx-overlay-wrapper')].some(w => !root.contains(w) && visible(w));
    for (let i = 0; i < 3 && acik(); i++) {
      document.dispatchEvent(keyEsc('keydown')); document.dispatchEvent(keyEsc('keyup')); await sleep(250);
      if (acik()) { clk(document.body); await sleep(300); }
    }
  }
  const metinTx = n => (n.textContent || '').replace(/\s+/g, ' ').trim();
  // Ekranda aynı anda görünen "Evrak" + "Tebligat" + "Mahkeme" seçenekleri = Üst Veri Tipi listesi. Başka hiçbir yerde bu üçlü yoktur.
  function evrakListesi() {
    const v = [...document.querySelectorAll('body *')].filter(n => !root.contains(n) && visible(n) && n.children.length <= 2);
    const teb = v.find(n => /^tebligat$/i.test(metinTx(n))), mah = v.find(n => /^mahkeme$/i.test(metinTx(n)));
    if (!teb || !mah) return null;
    const merkez = n => { const r = n.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; };
    const [tx, ty] = merkez(teb);
    const adaylar = v.filter(n => /^evrak$/i.test(metinTx(n)) && !n.closest('.dx-tag,.dx-tag-content'))
      .sort((x, y) => Math.hypot(merkez(x)[0] - tx, merkez(x)[1] - ty) - Math.hypot(merkez(y)[0] - tx, merkez(y)[1] - ty));
    return adaylar[0] ? { evrak: adaylar[0], teb, mah } : null;
  }
  async function ensureEvrakTag() {
    // Evrak alanları görünüyorsa tür zaten seçilmiştir; tekrar tıklayıp seçimi kaldırma.
    if (inputByLabel(EVRAK_ADA) && inputByLabel(EVRAK_PAR)) return true;
    await acikPopuplariKapat();
    const secici = '.dx-tagbox,dx-tag-box,.dx-selectbox,.dx-dropdownbox,.dx-texteditor,[role="combobox"]';
    const disla = '.dx-overlay-wrapper,.dx-popup-wrapper,.dxre,.dxreToolbar,.dxreToolbarWrapper,.dxrePages';
    const kok = n => n.closest('.dx-tagbox') || n.closest('dx-tag-box') || n.closest('.dx-selectbox') || n.closest('.dx-dropdownbox') || n.closest('.dx-texteditor') || n;
    const tagHazir = () => [...document.querySelectorAll('dx-tag-box,.dx-tagbox')].some(n => !root.contains(n) && visible(n) && !n.closest(disla) && n.querySelector('.dx-texteditor-input-container'));
    const ad = n => n.tagName + '.' + String(n.className || '').split(' ')[0];
    for (let deneme = 1; deneme <= 3; deneme++) {
      if (!(await openUstVeriler())) {
        dbg('EVRAK[' + deneme + ']: "Ek Üst Veriler" bölümü açılamadı veya "Üst Veri Tipi" etiketi bulunamadı');
        await sleep(1200); continue;
      }
      // Bölüm yeni açıldıysa DevExtreme kutusu birkaç yüz ms sonra çizilir; hazır olana kadar bekle (en çok 6 sn)
      for (let i = 0; i < 24 && !tagHazir(); i++) await sleep(250);
      await sleep(400);
      const etiket = looseFind(UVT);
      let adaylar = [...new Set([...document.querySelectorAll(secici)]
        .filter(n => !root.contains(n) && visible(n) && !n.closest(disla)).map(kok))];
      const merk = n => { const r = n.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; };
      if (etiket) { const [ex, ey] = merk(etiket); adaylar.sort((x, y) => Math.hypot(...merk(x).map((v, i) => v - [ex, ey][i])) - Math.hypot(...merk(y).map((v, i) => v - [ex, ey][i]))); }
      const tagFirst = n => (n.matches('dx-tag-box,.dx-tagbox') ? 0 : 1);
      adaylar = adaylar.sort((x, y) => tagFirst(x) - tagFirst(y)).slice(0, 8);   // önce TagBox'lar, sonra yakınlık sırası
      dbg('EVRAK[' + deneme + ']: aday kutu sayısı=' + adaylar.length + ' | tagbox hazır=' + tagHazir() + ' | etiket=' + (etiket ? 'bulundu' : 'yok') +
        ' | adaylar=' + adaylar.map(n => ad(n) + '(' + Math.round(n.getBoundingClientRect().top) + ')').join(' | '));
      for (const hedef of adaylar) {
        const inp = hedef.querySelector('input.dx-texteditor-input,input,[role=combobox]') || (hedef.matches('input') ? hedef : null);
        hedef.scrollIntoView({ block: 'center' }); await sleep(250);
        if (inp) inp.focus();
        const ac = hedef.querySelector('.dx-dropdowneditor-button,.dx-dropdowneditor-icon,[aria-label*="Aç"],[aria-label*="Open"]');
        clk(ac || hedef.querySelector('.dx-texteditor-input-container') || inp || hedef);
        let liste = null;
        for (let i = 0; i < 12 && !liste; i++) { await sleep(250); liste = evrakListesi(); }   // liste en çok 3 sn içinde açılsın
        if (!liste) {
          (inp || document).dispatchEvent(keyEsc('keydown')); (inp || document).dispatchEvent(keyEsc('keyup'));
          await sleep(300); await acikPopuplariKapat(); continue;
        }
        dbg('EVRAK: Üst Veri Tipi kutusu bulundu=' + ad(hedef) + ' (Evrak/Tebligat/Mahkeme listesi göründü)');
        const ev = liste.evrak, kap = ev.closest('.dx-list-item,.dx-item,[role=option],li') || ev;
        const secili = /dx-list-item-selected|dx-state-selected|dx-state-active/.test(String(kap.className)) || kap.getAttribute('aria-selected') === 'true';
        if (!secili) { clk(ev.closest('.dx-list-item-content') || ev); await sleep(800); }
        (inp || document).dispatchEvent(keyEsc('keydown')); (inp || document).dispatchEvent(keyEsc('keyup')); await sleep(300);
        await acikPopuplariKapat();
        for (let i = 0; i < 16; i++) {
          if (inputByLabel(EVRAK_ADA) && inputByLabel(EVRAK_PAR)) return true;
          await sleep(250);
        }
        dbg('EVRAK: "Evrak" seçildi ancak Evrak-Ada/Evrak-Parsel alanları açılmadı');
        return false;
      }
      const gorunen = [...document.querySelectorAll('.dx-overlay-wrapper .dx-list-item')].filter(visible).map(metinTx).slice(0, 8).join(' | ');
      dbg('EVRAK[' + deneme + ']: hiçbir adayda Evrak/Tebligat/Mahkeme listesi açılmadı; görünen liste öğeleri=' + (gorunen || 'yok') + (deneme < 3 ? ' | yeniden deneniyor' : ''));
      await sleep(1500);
    }
    return false;
  }
  const enKucukDeger = v => sirala((v || '').split(/[,;\s–—-]+/).map(x => x.trim()).filter(x => /^\d+(?:\.\d+)?$/.test(x)))[0] || '';
  async function fillEvrak(adaOverride, parOverride) {
    // İş-Takip aktarımında açıkça verilen en küçük ada/parsel; şablonlarda eski seçim mantığı.
    const ada = adaOverride !== undefined ? String(adaOverride || '0') : (enKucukDeger($('x-ada').value) || '0');
    let par = '';
    if (parOverride !== undefined) {
      par = String(parOverride || '');
    } else if (CUR === 'tevhitifraz' || CUR === 'kyasinirtehvit') {
      par = enKucukParsel() || '';
    } else {
      par = enKucukDeger($('x-par').value);
    }
    if (!par) { dbg('EVRAK: parsel boş; Evrak-Ada/Parsel doldurulmadı'); return false; }
    if (!(await ensureEvrakTag())) return false;
    let a = null, p = null;
    for (let i = 0; i < 16 && !(a && p); i++) {
      a = inputByLabel(EVRAK_ADA);
      p = inputByLabel(EVRAK_PAR);
      if (!(a && p)) await sleep(250);
    }
    if (!a || !p) { dbg('EVRAK: Evrak-Ada/Evrak-Parsel kutuları bulunamadı'); return false; }
    commitVal(a, ada);
    commitVal(p, par);
    dbg('EVRAK: Ek Üst Veriler > Üst Veri Tipi > Evrak seçildi. Evrak-Ada="' +
      a.value + '" Evrak-Parsel="' + p.value + '"');
    return true;
  }
  $('x-evrakbtn').onclick = () => { $('x-dbg').value = ''; fillEvrak(); };

  $('x-hepsi').onclick = async () => {
    $('x-dbg').value = '';
    fillKonu(); await sleep(400);
    if ($('x-dq').value.trim() && !(await pick('dosya', $('x-dq').value))) dbg('Dosya planı seçilemedi');
    if ($('x-rq').value.trim() && !(await pick('rota', $('x-rq').value))) dbg('Rota seçilemedi');
    await sleep(600);
    fillOnay(); await sleep(800);
    // SIRA ÖNEMLİ: "Ekler ve İlgiler" ile "Ek Üst Veriler" aynı akordiyonda; biri açılınca diğeri kapanıyor ve
    // kapanan bölümün alanları boşalıyor. Bu yüzden önce Ek eklenir, Evrak-Ada/Parsel EN SON akordiyon işlemi olur
    // ve "Ek Üst Veriler" açık kalır. Metin, şablon yenilemesi bitince en sonda yazılır.
    await addEk();
    await sleep(900);
    // İlgi alanları doldurulmuşsa, EBYS evrakı seçilip açıklaması hazırlanır. Boşsa kullanıcıyı zorlamadan atlanır.
    if (String($('x-ilgi-kisi').value || '').trim() && String($('x-ilgi-evrakno').value || '').trim()) {
      dbg('HEPSİNİ DOLDUR: Sistem İçi İlgi aktarımı başlatılıyor...');
      const ilgiOk = await testSistemIciIlgi(true);
      dbg('HEPSİNİ DOLDUR: Sistem İçi İlgi sonucu=' + (ilgiOk ? 'başarılı' : 'tamamlanamadı; teşhis kayıtlarını kontrol edin'));
    } else {
      dbg('HEPSİNİ DOLDUR: İlgi aktarımı yapılmadı. Otomatik aktarım için İlgi Kişi/Kurum/Yer ve Evrak No alanlarını doldurun.');
    }
    await sleep(500);
    await fillEvrak(); await sleep(900);
    await fillMetin(true);      // içeride şablonun yenilenmesini bekler
  };
  // DevExtreme'in dışarı tıklayınca listeyi kapatmasını engelle
  ['pointerdown','mousedown','pointerup','mouseup','touchstart','click'].forEach(t => root.addEventListener(t, e => e.stopPropagation()));
})();
