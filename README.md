<p align="center">
  <img src="./public/icons/icon-192.svg" width="96" height="96" alt="DocFix Logo" />
</p>

<p align="center">
  🇬🇧 <strong>English</strong> · 🇹🇷 <a href="./README.tr.md">Türkçe</a>
</p>

<h1 align="center">DocFix</h1>

<p align="center">
  <strong>Local-first, offline-capable document studio for cleanup, Word (.docx) &amp; Excel (.xlsx) conversion, smart PII redaction, watermarks, editable layers &amp; multi-page PDF workflows.</strong>
</p>

<p align="center">
  <a href="https://belgemetin.vercel.app"><img src="https://img.shields.io/badge/Live%20App-belgemetin.vercel.app-0070F3?style=for-the-badge&logo=vercel&logoColor=white" alt="Open DocFix Live PWA" /></a>
</p>

<p align="center">
  <a href="https://github.com/strangerforge/docfix/releases/latest"><img src="https://img.shields.io/github/v/release/strangerforge/docfix?style=flat&color=0EA5E9&label=Release" alt="Latest Release" /></a>&nbsp;<a href="https://github.com/strangerforge/docfix/actions/workflows/ci.yml"><img src="https://github.com/strangerforge/docfix/actions/workflows/ci.yml/badge.svg" alt="CI" /></a>&nbsp;<a href="./LICENSE"><img src="https://img.shields.io/badge/License-MIT-yellow.svg" alt="License: MIT" /></a>&nbsp;<img src="https://img.shields.io/badge/TypeScript-5.8%20(strict)-3178C6.svg" alt="TypeScript strict" />&nbsp;<img src="https://img.shields.io/badge/React-19-61DAFB.svg" alt="React 19" />&nbsp;<img src="https://img.shields.io/badge/Mode-Offline--First%20PWA-10B981.svg" alt="Offline-First PWA" />
</p>

<p align="center">
  <img src="./docs/preview.png" alt="DocFix editor with offline OCR boxes and sample patterned document" width="860" />
</p>

---

## Overview

**DocFix v2.3** is a 100% client-side Progressive Web App built for cleaning up, redacting, watermarking, annotating, scanning, and converting photographed documents and PDFs to **editable Word (`.docx`) & Excel (`.xlsx`)**—**entirely on your own device and completely offline**.

It combines an offline **Tesseract.js WASM** OCR engine (English & Turkish), **offline Word (`.docx`) & Excel (`.xlsx`) document converters** with visual grid-line table alignment, **smart checksum-verified PII redaction**, **security watermarks**, **non-destructive editable layers**, **adaptive shadow cleaning & 2× on-device super-resolution**, **offline QR/barcode tools**, **multi-page PDF merge/split/password unlock**, and **batch photo-to-PDF processing**—with zero backend, zero accounts, and zero cloud uploads.

### Key Capabilities

- **Convert Images & PDFs to Word (`.docx`) & Excel (`.xlsx`) Offline:** Convert single photos or multi-page PDFs into editable documents with zero external services:
  - **Excel Converter (`.xlsx` / TSV / `.csv`):** Visual horizontal/vertical border detection + whitespace gutter alignment accurately preserves rows, columns, wrapped multi-line cells, and right-aligned numbers in both Line and Word OCR modes; switch between **Tables Only** and **All Contents**, edit cells inline in an `A/B/C` spreadsheet grid with **Undo/Redo**, add/delete rows & columns, and export multi-sheet `.xlsx` workbooks.
  - **Word Converter (`.docx`):** CamScanner-style A4 white page preview (`1/N`) with **Tap-to-Edit** headings, aligned paragraphs, bordered editable tables, live character counter, **Undo/Redo**, **Recognize Tables** ON/OFF toggle, rich HTML copy, and native multi-page `.docx` export.

- **100% Offline-First Core, On-Demand OCR & Bilingual UI (TR / EN):** Switch between Turkish and English interface languages on the fly, toggle **Light / Dark Mode**, inspect installed version and links under **Settings → About**, and view photos/scanned PDFs **instantly** with **on-demand OCR** (auto-OCR is opt-in via the **`Scan OCR ▾`** toolbar menu or **Settings**, with **Word-by-Word** selection enabled by default and customizable to Line/Phrase). Digital PDF text layers load immediately with zero OCR wait. All workflows run locally via WebAssembly and Canvas 2D.
- **Smart PII Detection & One-Click Redaction:** Reconstructs multi-region word-level OCR and native PDF text lines on-device to accurately detect **Turkish & International IBANs (Mod-97 + OCR noise tolerance)**, **Turkish National ID (T.C. Kimlik No — continuous, spaced, form-boxed & labeled)**, **payment cards (15–19 digit Luhn)**, **phone numbers**, **emails**, and **license plates**—redacting full multi-box spans or partial line matches with blackout, pixelate, blur, or whiteout.
- **Security Watermarks & Editable Canvas Layers:** Add tiled or centered diagonal watermarks (with automatic date), wet signatures extracted from paper photos, rubber stamps, form-fill profile fields, QR codes, and annotations as **movable, resizable, toggleable layers**—or flatten them onto the page anytime.
- **Print-Grade Auto-Scan, Non-Linear Dewarp & Torch-Enabled Mobile Camera:** Single-pass **scale-aware Catmull-Rom / Mitchell-Netravali bicubic** perspective + 720px sub-pixel 4-border keystone + **smooth non-linear dewarp** (flattens lens pincushion/barrel curvature and paper bowing) & A4 proportion restoration; **thin-band axis-border moiré stabilizer** (keeps upscaled parallel double borders solid and uninterrupted without touching glyphs or `İ`/`i` dots), **pre-curve `3×3` edge-preserving bilateral denoise**, scale-aware halo-clamped optical sharpening with local-peak double-border white-gap opening, **local ink-envelope adaptive `#000000` print curve** (smooth anti-aliased edges in both Color & B&W at full 4096 px ingest / 2480–3300 px print output, keeping light regular-weight text & thin table borders solid black without bloating bold headlines or darkening faint creases), stroke pinhole healing, isolated dust despeckling, warm-light rejection and vivid blue/red ink preservation, **morphological closing** shadow & fold-band removal, `4×4` paper-only white balance, symmetric margin inset & 3px torn-edge rim cleanup, and **non-destructive idempotent re-scan** from the raw source photo. The built-in camera applies your active scan mode automatically (`Color` / `B&W` / `Shadow Clean`), supports full `4:3` framing, **tap-to-focus**, aspect-ratio & step-aligned **`ImageCapture.takePhoto()`** (with native **System Camera** shortcut), and a **persistent flash control bar (`On` / `Off` / `Auto` / continuous `Stay On` torch)** that restores your last chosen mode on reopen, captures steady torch-lit frames via `grabFrame()` at the highest sensor live-stream resolution (preserved across torch and tap-to-focus constraint updates) without firing a strobe flash burst, and turns off the LED automatically right after capture, on close, on camera flip, or when backgrounded. Also includes **clean file-only Web Share** (no appended captions in WhatsApp), **2× text super-resolution**, and a **Before/After split comparison slider**.
- **Complete Multi-Page PDF & Batch Suite:** Open **password-protected PDFs** locally, merge multiple PDFs/photos, **split & export custom page ranges (`1-3, 7`)**, combine front-and-back scans onto A4, add **page number & date footers**, embed invisible searchable OCR text, enforce `< 2 MB` / `< 5 MB` limits, or process up to 30 photos in **Batch Mode**.
- **Text Export, QR Tools & OS Integration:** Export OCR to **`.txt`**, **`.md`**, **`.docx`**, **`.xlsx`**, or Excel-ready **TSV / `.csv`**; scan or insert **QR codes** offline; use preset crop ratios (**A4, A5, ID Card, 1:1, Receipt**) + **Fit to A4**; **Open With → DocFix** via PWA File Handling (`file_handlers` + `launchQueue`), Android Share Target, `Space+Drag` pan, `Ctrl+Wheel` zoom, and full keyboard shortcuts (`?`).

---

## Privacy & Security

- **100% local-only by design:** Documents never leave your browser—all processing runs strictly on your own device.
- **Automatic EXIF & PDF metadata stripping:** Camera GPS/EXIF data and identifying PDF metadata fields are cleared automatically on export.
- **Zero backend, zero accounts, zero telemetry:** No sign-up, no analytics, no remote file uploads.
- **Hardened client & PWA surface:** Strict Content-Security-Policy (`vercel.json`), zero `document.write` / `innerHTML` / `dangerouslySetInnerHTML`, same-origin + MIME + 50 MiB size validation in the Share Target service worker, and automated security regression tests (`tests/security.test.mjs`).

See [SECURITY.md](./SECURITY.md) for vulnerability reporting and security scope.

---

## Responsible Use

DocFix is built for legitimate personal and team document workflows—such as **privacy/PII redaction**, **security watermarking**, **cleaning up scanned notes**, **filling out forms**, **extracting tables**, and **adding signatures or stamps**. Do not use this tool to forge, alter, or falsify official, legal, or financial records.

---

## Architecture

```text
docfix/
├── public/
│   ├── sw-share.js              # Hardened Web Share Target handler (MIME + 50 MiB cap)
│   ├── tessdata/                # Bundled offline OCR models (eng, tur) — zero CDN fetch
│   └── vendor/                  # Self-hosted Tesseract WASM & PDF.js worker
├── src/
│   ├── i18n/                    # Bilingual TR / EN interface translations
│   ├── engine/
│   │   ├── autoScan.ts          # Single-pass bicubic perspective, keystone, non-linear dewarp, print-grade ink & flash helpers
│   │   ├── localEnhance.ts      # 2x text super-resolution, bilateral denoise & local ONNX verifier
│   │   ├── piiDetector.ts       # Checksum-verified PII scanner (TCKN, IBAN, Luhn, phone, email, plate)
│   │   ├── watermark.ts         # Tiled & centered diagonal security watermark engine
│   │   ├── layers.ts            # Non-destructive editable canvas layers renderer & flattener
│   │   ├── tableExtractor.ts    # Visual grid + gutter table alignment -> Tables Only / All / TSV / CSV
│   │   ├── ooxmlZip.ts          # Zero-dependency offline PKZIP / CRC-32 OOXML archive builder
│   │   ├── xlsxExport.ts        # Native multi-sheet Excel (.xlsx) workbook generator
│   │   ├── wordExport.ts        # Structured Word (.docx) layout extractor (headings, tables, totals)
│   │   ├── qrTools.ts           # Offline QR/barcode scanner (jsQR + BarcodeDetector) & generator
│   │   ├── styleDetector.ts     # Ink/background segmentation, font & baseline estimation
│   │   ├── inpaint.ts           # Patch-based region & brush/rectangle canvas inpainting
│   │   ├── filters.ts           # Adjustments, wet-signature extraction, redaction, stamps & clone
│   │   ├── ocr.ts               # Local offline Tesseract.js WASM OCR (EN/TR) + dark table-border pre-pass
│   │   ├── pdfHandler.ts        # Native PDF text layer, password unlock, merge/split, footers & searchable PDF
│   │   ├── textRenderer.ts      # Style-matched replacement text layout & rendering
│   │   └── __tests__/           # Core, engine, PII, auto-scan/dewarp, table, XLSX, DOCX & PDF tests
│   ├── storage/
│   │   └── archiveDb.ts         # IndexedDB local archive, draft recovery & File System Access
│   ├── components/              # Editor, Excel/Word studios, layers, batch, PII, watermark, QR, camera & tests (46 total)
│   └── App.tsx
├── tests/
│   └── security.test.mjs        # Automated static security & header invariant tests
└── .github/workflows/ci.yml     # Typecheck, unit/security tests, and production build CI
```

> **Why are WASM and `tessdata` files checked into `public/`?**  
> Keeping Tesseract WASM binaries and `eng`/`tur` models self-hosted guarantees true offline operation on first launch without relying on third-party CDNs.

---

## Quick Start

### Use Online (PWA)

Open **[belgemetin.vercel.app](https://belgemetin.vercel.app)** in any modern browser—or install it as a desktop/mobile PWA (with native **Open With → DocFix** file handling) for 100% offline use after the initial load.

### Local Development

```bash
git clone https://github.com/strangerforge/docfix.git
cd docfix
npm ci
npm run dev
```

### Verification Commands

```bash
npx tsc -b        # Strict TypeScript check
npm test          # Vitest unit, component & security tests (47/47)
npm run build     # Production PWA build
```

---

## Contributing & License

Contributions and bug reports are welcome—see [CONTRIBUTING.md](./CONTRIBUTING.md).  
Released under the [MIT License](./LICENSE).
