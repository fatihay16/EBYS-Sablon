# EBYS RichEdit otomatik metin yazma — Claude inceleme notu

## Amaç
Chrome eklentisi, EBYS evrak oluşturma ekranındaki DevExpress RichEdit belgesinde bulunan `[ ]` yer tutucusunu, oluşturulan metinle otomatik değiştirmeli. Kullanıcıya tıklama veya Ctrl+V yaptırmak kabul edilen çözüm değil.

## Kesin çalışan alanlar — bunlara dokunma
- Standart Dosya Planı: `115.01.08` araması doğru kaydı seçiyor: `[115.01.08] İfraz ve Tevhid / Yola Terk / İrtifak Hakkı vb.`
- Rota: `Encümen` seçiliyor.
- Onay Makamı: `BELEDİYE BAŞKANLIĞI'NA`
- OLUR: `ENCÜMENE`
- Konu ve ekler mevcut işleyişiyle korunmalı.

## Ortam / DOM bulguları
- Angular özel elemanı: `editor-giden-evrak-v2`
- İçinde DevExpress: `.dxreControl`, `.dxreView`, `.dxrePages`, `iframe.dxreInputTarget`
- Angular context değerleri DOM üzerinde dizi değil sayısal kimlik olarak görünüyor (ör. 329, 331).
- `window.ng` tanılamada undefined.
- `window.DevExpress.RichEdit` mevcut; `RichEdit` yapıcısı var.
- Public RichEdit prototipinde `focus`, `executeCommand`, `beginUpdate`, `endUpdate`, `createDocumentProcessor` gibi metotlar bulunuyor.
- Buna rağmen mevcut nesne grafiği taraması gerçek örneği bulamıyor: `RICHEDIT ADAYLARI=0`.
- `.dxrePages` içeriği canvas/özel çizimle sunulduğundan `[ ]` normal DOM metin düğümü olarak bulunmuyor. DOM metninde aramak doğru strateji değil.

## Bundle'dan elde edilen önemli, somut bulgu
EBYS bundle'ı `517.e2e59b841358042e.js` içinde editör sarmalayıcısının gerçek örneği `this.richEdit` alanında tutuluyor. Aynı sınıfta şu metot var:

```js
_insertTextOnPosition(e,n){
  this.richEdit.beginUpdate(),
  this.richEdit.document.insertText(e,n),
  this.richEdit.endUpdate()
}
```

Aynı bundle'da `_clearTextOnInterval(e)` metodu da `this.richEdit.document.getText(e)`, `deleteText(e)` çağrılarını yapıyor.

Daha da önemlisi aynı sarmalayıcı, DevExpress örneğini `this._richEditsHolder` üzerinden NUSA entegrasyonuna bağlıyor:

```js
const B = e.getRichEditByElement(r);
B.core.selection.activeSubDocument.getText()
```

NUSA kontrol tipi kayıt callback'inde:
- `replaceText(element, text, position, length)`
- `getText(element)`
- `getSelectionText(element)`
- `getSelection(element)`
- `setSelection(element, start, length)`

fonksiyonları `e.getRichEditByElement(element)` ile holder içindeki gerçek RichEdit örneğini buluyor. Ayrıca NUSA container entegrasyonu `getFocussedElement` ve `setFocussedElement` sağlıyor.

Bunlar şu ana kadarki en güçlü izler. Ancak `this._richEditsHolder` örneğine erişim yolu henüz bulunmadı.

## Önceki denemeler ve neden yeterli olmadı
1. DOM'da contenteditable, placeholder, [ ] metni arandı. RichEdit canvas/iframe yapısı nedeniyle gerçek belge metni DOM'da görünmüyor.
2. `ASPxClientControl` ve klasik ASPx kontrol koleksiyonu arandı; `ASPxClientControl` undefined.
3. `window` üzerinde rich/edit/dxre isimli global örnekler arandı; sonuç yok.
4. DOM düğümlerindeki Angular context ve yaygın Angular element strateji/componentRef alanları tarandı; gerçek örnek bulunamadı.
5. DevExpress public API prototipi incelendi; sınıf bulundu ama canlı örnek bulunamadı.
6. 60 JS kaynağında bundle taraması yapıldı. Aynı taramanın büyük çıktısı hata dosyasını şişirdi. Artık tekrar edilmemeli.
7. Public API örneğine göre nesne aday filtreleri genişletildi; sonuç değişmedi, aday 0.
8. Panoya kopyalama/Ctrl+V geçici yolu kaldırıldı. Bu kullanıcı için çözüm değil.

## Claude'dan istenen inceleme — yalnızca denenmemiş yollar
Lütfen mevcut `background.js`, `content.js`, `manifest.json` ve bu notu incele. Çalışan dosya planı/rota/onay/OLUR alanlarını değiştirme.

Öncelik sırası:
1. `editor-giden-evrak-v2` Angular custom element sınıfının bundle'daki tanımını bul. Sınıfın constructor/connectedCallback/Angular strategy tarafında component instance nerede tutuluyor? `_richEditsHolder` alanının hangi nesneye ait olduğunu ve bu nesneye DOM'dan nasıl erişileceğini belirle.
2. `_richEditsHolder` sınıfının tanımını ve `getRichEditByElement` metodunun implementasyonunu bundle'dan çıkar. Holder'ın element eşleştirmesini (WeakMap/Map/array/registry/expando) belirle.
3. `NUSA_registerCustomControlType` ve `NUSA_registerCustomContainerType` gerçekten runtime'da tanımlı mı? Tanımlıysa imzaları ve kayıt çağrısının ne zaman yapıldığını araştır. Tanımlı değilse, uygulamanın NUSA köprüsünü nereden sağladığını bul. Gerekirse MAIN world'de bu callback'leri güvenli şekilde yakalamak için geçici, minimal bir gözlem yöntemi öner.
4. Angular prod LView / custom-elements strategy / componentRef bağlantısına odaklan. `__ngContext__` sayısal olduğundan yalnızca dizi taraması işe yaramıyor. Uygulamanın kendi element sınıfı veya Angular runtime debug/element strategy üzerinden component instance'a erişim yolu araştırılmalı.
5. Alternatif olarak DevExpress'in kendi DOM element–RichEdit eşlemesini veya event/listener bağını araştır. Ancak körlemesine document/window nesne grafiğini tekrar tekrar tarama.
6. Gerçek örneğe ulaşıldığında belge metnini DevExpress model API'sinden oku; `[ ]` aralığını tam doğrula; yalnızca o aralığı değiştir; ardından belge metnini tekrar okuyarak doğrula. Yanlış konuma yazma riski varsa işlem yapma.

## İstenen çıktı
- Önce kök neden ve kanıtı.
- Sonra en fazla 1-2 uygulanabilir teknik çözüm.
- Mümkünse doğrudan `background.js` / `content.js` için küçük, hazır patch.
- Gereksiz büyük log, tüm bundle taraması, aynı denemelerin tekrarı yok.
- Kullanıcıdan peş peşe manuel testler isteme. Yeni test gerekiyorsa tek bir kontrollü test olsun.
