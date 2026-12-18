<p align="center">
  <img src="./public/icons/icon-192.svg" width="96" height="96" alt="DocFix Logosu" />
</p>

<p align="center">
  <a href="./README.md">English</a> · <strong>Türkçe</strong>
</p>

<h1 align="center">DocFix</h1>

<p align="center">
  <strong>Yerel-öncelikli, çevrimdışı belge stüdyosu — Word (.docx) &amp; Excel (.xlsx) dönüştürme, temizleme, akıllı PII sansürleme, filigran, katmanlar ve çok sayfalı PDF araçları.</strong>
</p>

<p align="center">
  <a href="https://docfix-studio.vercel.app"><img src="https://img.shields.io/badge/Canl%C4%B1%20Uygulama-docfix--studio.vercel.app-0070F3?style=for-the-badge&logo=vercel&logoColor=white" alt="DocFix Canlı PWA Uygulaması" /></a>
</p>

<p align="center">
  <a href="https://github.com/strangerforge/docfix/releases/latest"><img src="https://img.shields.io/github/v/release/strangerforge/docfix?style=flat&color=0EA5E9&label=S%C3%BCr%C3%BCm" alt="Son Sürüm" /></a>&nbsp;<a href="https://github.com/strangerforge/docfix/actions/workflows/ci.yml"><img src="https://github.com/strangerforge/docfix/actions/workflows/ci.yml/badge.svg" alt="CI" /></a>&nbsp;<a href="./LICENSE"><img src="https://img.shields.io/badge/License-MIT-yellow.svg" alt="Lisans: MIT" /></a>&nbsp;<img src="https://img.shields.io/badge/TypeScript-5.8%20(strict)-3178C6.svg" alt="TypeScript strict" />&nbsp;<img src="https://img.shields.io/badge/React-19-61DAFB.svg" alt="React 19" />&nbsp;<img src="https://img.shields.io/badge/Mod-%C3%87evrimd%C4%B1%C5%9F%C4%B1%20PWA-10B981.svg" alt="Çevrimdışı PWA" />
</p>

<p align="center">
  <img src="./docs/docfix-demo.gif" alt="DocFix canlı demo: anında çevrimdışı açılış, WASM OCR, Akıllı PII Tarama, Excel (.xlsx) ve Word (.docx) dönüştürücüler" width="860" />
</p>

---

## Genel Bakış

**DocFix v2.3**, taranmış belge fotoğraflarını ve PDF dosyalarını **tamamen kendi cihazınızda ve internetsiz olarak** temizlemek, **düzenlenebilir Word (`.docx`) ve Excel (`.xlsx`) belgelerine dönüştürmek**, hassas kişisel verileri sansürlemek, filigran eklemek ve dışa aktarmak için geliştirilmiş bir Progressive Web App (PWA) uygulamasıdır.

Hesap oluşturma, sunucu veya bulut depolama gerektirmeden cihaz içi **Tesseract.js WASM** OCR (Türkçe & İngilizce), **çevrimdışı Word (`.docx`) & Excel (`.xlsx`) dönüştürücüleri**, görsel tablo çizgisi algılamalı satır/sütun hizalama, **algoritma doğrulamalı PII tarama**, **güvenlik filigranı**, **düzenlenebilir nesne katmanları**, **adaptif gölge temizleme & 2× netleştirme**, **çevrimdışı QR/barkod araçları**, **PDF birleştirme/ayırma/şifreli PDF açma** ve **toplu işlem** özelliklerini tek çatı altında sunar.

### Öne Çıkan Özellikler

- **Fotoğraf ve PDF'lerden Çevrimdışı Word (`.docx`) & Excel (`.xlsx`) Dönüştürme:** Tekil fotoğrafları veya çok sayfalı PDF'leri doğrudan cihaz içinde düzenlenebilir Office belgelerine dönüştürün:
  - **Excel'e Dönüştür (`.xlsx` / TSV / `.csv`):** Görsel yatay/dikey tablo çizgisi algılama ve boşluk projeksiyonu ile hem Satır hem Kelime OCR modlarında çok satırlı hücreleri ve sağa yaslı rakamları doğru hizalar; **Yalnızca tablolar / Tüm içerikler** seçimi, `A/B/C` sütunlu doğrudan düzenlenebilir ızgara, **Geri Al / İleri Al**, satır/sütun ekleme-silme ve çok sayfalı `.xlsx` dışa aktarma sunar.
  - **Word'e Dönüştür (`.docx`):** A4 beyaz sayfa önizlemesi (`1/N`), **dokunarak doğrudan metin ve tablo düzenleme**, canlı karakter sayacı, **Geri Al / İleri Al**, **Tablo Tanı (Açık/Kapalı)**, zengin HTML kopyalama ve çok sayfalı gerçek `.docx` dışa aktarma sağlar.

- **%100 Çevrimdışı Çekirdek, İsteğe Bağlı OCR & TR / EN Dil:** Arayüz dilini tek tıkla Türkçe/İngilizce arasında değiştirin, Açık/Koyu temayı seçin, yüklü sürüm ve bağlantıları **Ayarlar → Hakkında** bölümünden görün ve fotoğraf/taranmış PDF'leri **beklemeden anında** açın — metin tanıma (OCR) varsayılan olarak **isteğe bağlıdır** (**`Metin Tara ▾`** alt menüsünden veya **Ayarlar**'dan otomatik tarama açılıp kapatılabilir) ve **Tek Tek Kelime Bazlı** seçim ön tanımlıdır. Dijital PDF metin katmanları OCR beklemeden anında okunur.
- **Akıllı Kişisel Veri (PII) Tarama & Tek Tıkla Sansürleme:** Kelime bazlı OCR ve doğal PDF metin kutularını satır bazında birleştirerek **TR ve uluslararası IBAN (Mod-97 + OCR karakter toleransı)**, **T.C. Kimlik No (bitişik, boşluklu, form kutucuklu ve etiketli)**, **kredi/banka kartı (Luhn)**, **telefon**, **e-posta** ve **araç plakalarını** otomatik bulur; çok kutulu veya kısmi satır eşleşmelerini karartma, mozaik, bulanıklaştırma veya beyazlatma ile tek tıkla sansürler.
- **Filigran & Düzenlenebilir Nesne Katmanları:** Tarihli çapraz güvenlik filigranları, **kağıttan çekilip şeffaf çıkarılmış ıslak imzalar**, hazır kaşeler, **hızlı form doldurma profilleri**, QR kodları ve işaretlemeler dışa aktarılana kadar **taşınabilir, boyutlandırılabilir ve gizlenebilir katmanlar** olarak yönetilir.
- **Baskı Kalitesinde Otomatik Tarama, Eğrilik Düzeltme & Flaşlı Mobil Kamera:** Tek geçişli **ölçek uyumlu Catmull-Rom / Mitchell-Netravali bicubic** perspektif, `720 px` alt-piksel 4 kenar hizalama, **doğrusal olmayan kavis düzeltme (dewarp — lens ve kâğıt eğriliğini giderir)** ve A4 oran onarımı; **ince bant eksen-çizgisi moiré sabitleyici** (büyütülen paralel çift tablo kenarlıklarını harflere ve `İ`/`i` noktalarına dokunmadan kesintisiz düzleştirir), **ton eğrisi öncesi `3×3` bilateral gürültü azaltma**, ölçek duyarlı hale-sınırlı optik netleştirme + yerel tepe kontrollü çift çizgi boşluğu açma, **yerel mürekkep zarflı adaptif `#000000` baskı eğrisi** (tam 4096 px giriş / 2480–3300 px baskı çözünürlüğüyle hem Renkli hem Siyah-Beyaz modda yumuşak anti-aliased kenarlar — kalın başlıkları şişirmeden ve soluk katlanma izlerini karartmadan ince yazı ve tablo kenarlıklarını net siyah yapar), harf içi mikro delik onarımı, izole mikro-toz temizliği, sıcak ışık ayrımı ve canlı mavi/kırmızı mürekkep koruma, **morfolojik kapanış** ile gölge/katlama bandı temizliği, `4×4` kâğıt beyaz dengesi, simetrik kenar boşluğu ve 3px dış kenar artığı temizliği, ayrıca **ham fotoğraftan tek-geçişli yinelenebilir (idempotent) tarama** sunar. Dahili kamera seçili tarama modunu (`Renkli` / `Siyah-Beyaz` / `Gölge Sil`) çekime doğrudan uygular; tam `4:3` çerçeve, **dokunarak odaklanma**, oran/adım korumalı **`ImageCapture.takePhoto()`** çekimi (ayrıca **Sistem Kamerası** kısayolu) ve son seçilen modu kalıcı hatırlayan, **`Açık Kal`** modunda flaş patlatmadan sabit ışık altında, flaş ve odak güncellemelerinde de korunan en yüksek sensör canlı akış çözünürlüğüyle `grabFrame()` üzerinden çekip çekim tamamlanınca, modal kapanınca, kamera çevrilince veya sekme arka plana atılınca LED'i otomatik söndüren **flaş çubuğu (`Açık` / `Kapalı` / `Otomatik` / sürekli `Açık Kal`)** içerir. **Yazısız sadece-dosya paylaşım** (WhatsApp'ta fotoğraf altına metin eklemez), **2× metin süper-çözünürlük** ve **Öncesi / Sonrası kaydırma perdesi** ile tamamlanır.
- **Eksiksiz PDF & Toplu İşlem Akışı:** **Şifreli PDF'leri** yerelde açın, birden fazla PDF/fotoğrafı birleştirin, **sayfa aralığı (`1-3, 7`) ile ayrı PDF ayırın**, ön-arka A4 birleştirin, **sayfa numarası ve tarih alt bilgisi** ekleyin, `< 2 MB` / `< 5 MB` boyut hedefi seçin veya **Toplu İşlem** ile 30 fotoğrafı tek seferde tarayıp PDF yapın.
- **Metin / Office Dışa Aktarma, QR Araçları & İşletim Sistemi Entegrasyonu:** OCR metinlerini **`.txt`**, **`.md`**, **`.docx`**, **`.xlsx`** veya Excel uyumlu **TSV / `.csv`** olarak dışa aktarın; belgedeki QR/barkodları yerelde okuyun, gizleyin veya yeni QR ekleyin; **A4 / A5 / Kimlik / 1:1 / Fiş** şablonlarıyla kırpın ve **A4'e Sığdır** kullanın; **Windows / macOS "Birlikte Aç → DocFix"** (`file_handlers`), **Seri Çok Sayfalı Kamera Tarama**, `Space+Sürükle` pan, `Ctrl+Tekerlek` zoom ve kısayol kılavuzu (`?`) ile hız kazanın.

---

## Gizlilik ve Güvenlik

- **Tasarım gereği %100 yerel:** Belgeler hiçbir koşulda tarayıcınızdan dışarı gönderilmez; tüm işlemler tamamen cihazınızda gerçekleşir.
- **Otomatik EXIF & PDF meta veri temizliği:** Kamera konum/EXIF bilgileri ve kimlik içeren PDF meta verileri dışa aktarımda otomatik temizlenir.
- **Sunucu yok, üyelik yok, telemetri yok:** Kayıt ekranı, analitik takip veya harici dosya yükleme bulunmaz.
- **Sertleştirilmiş istemci yüzeyi:** Sıkı Content-Security-Policy (`vercel.json`), sıfır `document.write` / `innerHTML` / `dangerouslySetInnerHTML`, Share Target servis çalışanında origin + MIME + 50 MiB boyut kontrolü ve otomatik güvenlik testleri (`tests/security.test.mjs`).

Güvenlik politikası için bkz. [SECURITY.md](./SECURITY.md).

---

## Sorumlu Kullanım

DocFix; **gizlilik/PII sansürleme**, **güvenlik filigranı ekleme**, **taranmış not ve taslakları temizleme**, **form doldurma**, **tablo çıkarma** ve **imza/kaşe ekleme** gibi meşru kişisel ve ekip içi belge akışları için tasarlanmıştır. Resmi, hukuki veya mali belgelerde tahrifat amacıyla kullanılmamalıdır.

---

## Mimari

```text
docfix/
├── public/
│   ├── sw-share.js              # Sertleştirilmiş Web Share Target (MIME + 50 MiB sınırı)
│   ├── tessdata/                # Gömülü çevrimdışı OCR modelleri (eng, tur)
│   └── vendor/                  # Yerel Tesseract WASM ve PDF.js worker
├── src/
│   ├── i18n/                    # Çift dilli TR / EN arayüz çevirileri
│   ├── engine/
│   │   ├── autoScan.ts          # Tek geçişli bicubic perspektif, kavis düzeltme (dewarp), baskı koyuluğu & flaş yardımcıları
│   │   ├── localEnhance.ts      # 2x metin netleştirme, gürültü temizleme & yerel ONNX doğrulama
│   │   ├── piiDetector.ts       # Doğrulamalı PII tarayıcı (T.C., IBAN, Luhn, tel, e-posta, plaka)
│   │   ├── watermark.ts         # Tekrarlı / merkez çapraz güvenlik filigran motoru
│   │   ├── layers.ts            # Düzenlenebilir nesne katmanları çizici & düzleştirici
│   │   ├── tableExtractor.ts    # Görsel ızgara + boşluk hizalamalı tablo motoru -> TSV / CSV / Modlar
│   │   ├── ooxmlZip.ts          # Sıfır bağımlılıklı çevrimdışı PKZIP / CRC-32 OOXML arşivleyici
│   │   ├── xlsxExport.ts        # Çok sayfalı gerçek Excel (.xlsx) çalışma kitabı oluşturucu
│   │   ├── wordExport.ts        # Başlık, paragraf ve tablolu gerçek Word (.docx) oluşturucu
│   │   ├── qrTools.ts           # Çevrimdışı QR/barkod okuma (jsQR + BarcodeDetector) & üretme
│   │   ├── styleDetector.ts     # Mürekkep/arka plan ayrımı, yazı tipi ve satır analizi
│   │   ├── inpaint.ts           # Bölge ve fırça/dörtgen maskesi tabanlı inpainting motoru
│   │   ├── filters.ts           # Filtreler, kağıttan imza çıkarma, sansür, kaşe ve klon aracı
│   │   ├── ocr.ts               # Çevrimdışı Tesseract.js WASM OCR (EN/TR) + siyah kenarlık ön-işlemi
│   │   ├── pdfHandler.ts        # Yerel PDF metin katmanı, şifreli PDF açma, birleştirme/ayırma & dışa aktarma
│   │   ├── textRenderer.ts      # Stil uyumlu metin yerleşimi ve çizimi
│   │   └── __tests__/           # Çekirdek, motor, PII, tarama/dewarp, tablo, XLSX, DOCX & PDF testleri
│   ├── storage/
│   │   └── archiveDb.ts         # IndexedDB yerel arşiv, taslak kurtarma ve klasör yardımcıları
│   ├── components/              # Editör, Excel/Word dönüştürücüler, katmanlar, PII, filigran, QR, kamera & testler (toplam 46)
│   └── App.tsx
├── tests/
│   └── security.test.mjs        # Otomatik güvenlik ve başlık değişmezleri testi
└── .github/workflows/ci.yml     # Typecheck, test ve üretim derleme CI hattı
```

> **WASM ve `tessdata` dosyaları neden `public/` altında yer alıyor?**  
> Tesseract WASM motoru ve `eng`/`tur` dil modelleri doğrudan paketlenerek uygulamanın harici CDN'e bağımlı olmadan ilk açılıştan itibaren tamamen çevrimdışı çalışması sağlanır.

---

## Hızlı Başlangıç

### Tarayıcıda Kullan (PWA)

Doğrudan **[docfix-studio.vercel.app](https://docfix-studio.vercel.app)** adresini açın — dilerseniz masaüstü veya mobil cihazınıza PWA olarak yükleyip (**Birlikte Aç → DocFix** desteğiyle) ilk açılıştan sonra %100 çevrimdışı kullanın.

### Yerel Geliştirme

```bash
git clone https://github.com/strangerforge/docfix.git
cd docfix
npm ci
npm run dev
```

### Doğrulama Komutları

```bash
npx tsc -b        # Strict TypeScript kontrolü
npm test          # Vitest birim, bileşen ve güvenlik testleri (47/47)
npm run build     # Üretim PWA derlemesi
```

---

## Katkı ve Lisans

Katkılar ve hata bildirimleri memnuniyetle karşılanır — bkz. [CONTRIBUTING.md](./CONTRIBUTING.md).  
[MIT Lisansı](./LICENSE) altında dağıtılmaktadır.
