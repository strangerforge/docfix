<p align="center">
  <img src="./public/icons/icon-192.svg" width="96" height="96" alt="DocFix Logosu" />
</p>

<p align="center">
  🇬🇧 <a href="./README.md">English</a> · 🇹🇷 <strong>Türkçe</strong>
</p>

<h1 align="center">DocFix</h1>

<p align="center">
  <strong>Yerel-öncelikli, çevrimdışı çalışan belge temizleme, sansürleme ve düzenleme PWA uygulaması.</strong>
</p>

<p align="center">
  <a href="https://belgemetin.vercel.app"><img src="https://img.shields.io/badge/Canl%C4%B1%20Uygulama-belgemetin.vercel.app-0070F3?style=for-the-badge&logo=vercel&logoColor=white" alt="DocFix Canlı PWA Uygulaması" /></a>
</p>

<p align="center">
  <a href="https://github.com/strangerforge/docfix/actions/workflows/ci.yml"><img src="https://github.com/strangerforge/docfix/actions/workflows/ci.yml/badge.svg" alt="CI" /></a>&nbsp;<a href="./LICENSE"><img src="https://img.shields.io/badge/License-MIT-yellow.svg" alt="Lisans: MIT" /></a>&nbsp;<img src="https://img.shields.io/badge/TypeScript-5.8%20(strict)-3178C6.svg" alt="TypeScript strict" />&nbsp;<img src="https://img.shields.io/badge/React-19-61DAFB.svg" alt="React 19" />&nbsp;<img src="https://img.shields.io/badge/Mod-%C3%87evrimd%C4%B1%C5%9F%C4%B1%20PWA-10B981.svg" alt="Çevrimdışı PWA" />
</p>

<p align="center">
  <img src="./docs/preview.png" alt="DocFix düzenleyici — çevrimdışı OCR tespiti ve örnek desenli belge" width="860" />
</p>

---

## Genel Bakış

**DocFix**, taranmış belge fotoğraflarını ve PDF dosyalarını **tamamen kendi cihazınızda ve internetsiz olarak** temizlemek, hassas alanları sansürlemek, işaretlemek ve dışa aktarmak için geliştirilmiş bir Progressive Web App (PWA) uygulamasıdır.

Hesap oluşturma, sunucu veya bulut depolama gerektirmeden cihaz içi **Tesseract.js WASM** OCR (Türkçe & İngilizce), piksel tabanlı **inpainting**, **yazı stili analizi**, **otomatik belge tarama / perspektif düzeltme**, **gizlilik sansürleme (redaction)**, **imza/kaşe** ve **PDF dışa aktarma** araçlarını bir araya getirir.

### Öne Çıkan Özellikler

- **%100 Çevrimdışı Çekirdek:** Türkçe/İngilizce OCR (`tessdata`), görüntü işleme, sansürleme ve PDF oluşturma işlemleri WebAssembly ve Canvas 2D ile tamamen tarayıcı içinde çalışır.
- **Gizlilik Sansürleme ve Desen Koruyucu Temizleme:** Hassas verileri karartma/pikselleştirme/bulanıklaştırma ile gizleyin veya fırça/dikdörtgen seçimiyle arka plan dokusunu koruyarak temizleyin.
- **Stil Uyumlu Metin Düzenleme:** Belgedeki mürekkep rengini, kağıt tonunu, punto boyutunu ve hizalamayı analiz ederek taslak düzeltmelerinde görsel bütünlüğü korur.
- **Otomatik Tarama ve Görsel İyileştirme:** Köşe tespiti, perspektif düzeltme, gölge temizleme, siyah-beyaz/belge filtreleri, kırpma, döndürme ve tek A4 sayfada iki sayfa birleştirme.
- **PDF ve Mobil Akışlar:** Çok sayfalı PDF yükleme (`pdfjs-dist`), kompakt/yüksek kaliteli PDF dışa aktarma (`pdf-lib`), Android/PWA Web Share Target (`sw-share.js`), yerel IndexedDB arşivi (`idb`) ve seçilen klasöre kaydetme.

---

## Gizlilik ve Güvenlik

- **Tasarım gereği %100 yerel:** Belgeler hiçbir koşulda tarayıcınızdan dışarı gönderilmez; tüm işlemler tamamen cihazınızda gerçekleşir.
- **Sunucu yok, üyelik yok, telemetri yok:** Kayıt ekranı, analitik takip veya harici dosya yükleme bulunmaz.
- **Sertleştirilmiş istemci yüzeyi:** Sıkı Content-Security-Policy (`vercel.json`), sıfır `document.write` / `innerHTML` / `dangerouslySetInnerHTML`, Share Target servis çalışanında origin + MIME + 50 MiB boyut kontrolü ve otomatik güvenlik testleri (`tests/security.test.mjs`).

Güvenlik politikası için bkz. [SECURITY.md](./SECURITY.md).

---

## Sorumlu Kullanım

DocFix; **gizlilik/PII sansürleme**, **taranmış not ve taslaklardaki yazım hatalarını düzeltme**, **form işaretleme** ve **imza/kaşe ekleme** gibi meşru kişisel ve ekip içi belge akışları için tasarlanmıştır. Resmi, hukuki veya mali belgelerde tahrifat amacıyla kullanılmamalıdır.

---

## Mimari

```text
docfix/
├── public/
│   ├── sw-share.js              # Sertleştirilmiş Web Share Target (MIME + 50 MiB sınırı)
│   ├── tessdata/                # Gömülü çevrimdışı OCR modelleri (eng, tur)
│   └── vendor/                  # Yerel Tesseract WASM ve PDF.js worker
├── src/
│   ├── engine/
│   │   ├── autoScan.ts          # Belge köşe tespiti, perspektif düzeltme ve A4 birleştirme
│   │   ├── styleDetector.ts     # Mürekkep/arka plan ayrımı, yazı tipi ve satır analizi
│   │   ├── inpaint.ts           # Bölge ve fırça maskesi tabanlı inpainting motoru
│   │   ├── filters.ts           # Filtreler, sansürleme, işaretleme, kaşe ve klon aracı
│   │   ├── ocr.ts               # Çevrimdışı Tesseract.js WASM OCR sarmalayıcısı (EN/TR)
│   │   ├── pdfHandler.ts        # Çok sayfalı PDF içe/dışa aktarma (pdfjs-dist / pdf-lib)
│   │   ├── textRenderer.ts      # Stil uyumlu metin yerleşimi ve çizimi
│   │   └── __tests__/           # Çekirdek ve piksel tabanlı motor birim testleri
│   ├── storage/
│   │   └── archiveDb.ts         # IndexedDB yerel arşiv ve dosya sistemi yardımcıları
│   ├── components/              # Canvas editör, kamera, PDF sayfaları, kaşe, dışa aktarma, ayarlar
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

Doğrudan **[belgemetin.vercel.app](https://belgemetin.vercel.app)** adresini açın — dilerseniz masaüstü veya mobil cihazınıza PWA olarak yükleyip ilk açılıştan sonra %100 çevrimdışı kullanın.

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
npm test          # Vitest birim ve güvenlik testleri
npm run build     # Üretim PWA derlemesi
```

---

## Katkı ve Lisans

Katkılar ve hata bildirimleri memnuniyetle karşılanır — bkz. [CONTRIBUTING.md](./CONTRIBUTING.md).  
[MIT Lisansı](./LICENSE) altında dağıtılmaktadır.
