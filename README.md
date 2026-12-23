<p align="center">
  <img src="./public/icons/icon-192.svg" width="96" height="96" alt="DocFix Logo" />
</p>

<p align="center">
  <strong>English</strong> · <a href="./README.tr.md">Türkçe</a>
</p>

<h1 align="center">DocFix</h1>

<p align="center">
  <strong>Local-first, offline-capable document studio for cleanup, Word (.docx) &amp; Excel (.xlsx) conversion, smart PII redaction, watermarks, editable layers &amp; multi-page PDF workflows.</strong>
</p>

<p align="center">
  <a href="https://docfix-studio.vercel.app"><img src="https://img.shields.io/badge/Live%20App-docfix--studio.vercel.app-0070F3?style=for-the-badge&logo=vercel&logoColor=white" alt="Open DocFix Live PWA" /></a>
</p>

<p align="center">
  <a href="https://github.com/strangerforge/docfix/releases/latest"><img src="https://img.shields.io/github/v/release/strangerforge/docfix?style=flat&color=0EA5E9&label=Release" alt="Latest Release" /></a>&nbsp;<a href="https://github.com/strangerforge/docfix/actions/workflows/ci.yml"><img src="https://github.com/strangerforge/docfix/actions/workflows/ci.yml/badge.svg" alt="CI" /></a>&nbsp;<a href="./LICENSE"><img src="https://img.shields.io/badge/License-MIT-yellow.svg" alt="License: MIT" /></a>&nbsp;<img src="https://img.shields.io/badge/TypeScript-5.8%20(strict)-3178C6.svg" alt="TypeScript strict" />&nbsp;<img src="https://img.shields.io/badge/Mode-Offline--First%20PWA-10B981.svg" alt="Offline-First PWA" />
</p>

<p align="center">
  <img src="./docs/docfix-demo.gif" alt="DocFix walkthrough: instant offline load, WASM OCR, Smart PII Scan, Excel (.xlsx) and Word (.docx) converters" width="860" />
</p>

---

## Overview

**DocFix v3.0** is a 100% client-side Progressive Web App built for cleaning up, redacting, watermarking, annotating, scanning, comparing, and converting photographed documents and PDFs to **editable Word (`.docx`) & Excel (`.xlsx`)**—**entirely on your own device and completely offline**.

It combines an offline **Tesseract.js WASM** OCR engine (English & Turkish), **offline Word (`.docx`) & Excel (`.xlsx`) document converters** with visual grid-line table alignment, **smart checksum-verified PII redaction**, **security watermarks**, **non-destructive editable layers**, **adaptive shadow cleaning & 2× on-device super-resolution**, **offline QR/barcode tools**, **multi-page PDF merge/split/password unlock**, and **batch photo-to-PDF processing**—with zero backend, zero accounts, and zero cloud uploads.

### Key Capabilities

- **Convert Images & PDFs to Word (`.docx`) & Excel (`.xlsx`) Offline:** Convert single photos or multi-page PDFs into editable documents with zero external services:
  - **Excel Converter (`.xlsx` / TSV / `.csv`):** Visual horizontal/vertical border detection + whitespace gutter alignment accurately preserves rows, columns, wrapped multi-line cells, and right-aligned numbers in both Line and Word OCR modes; switch between **Tables Only** and **All Contents**, edit cells inline in an `A/B/C` spreadsheet grid with **Undo/Redo**, add/delete rows & columns, and export multi-sheet `.xlsx` workbooks.
  - **Word Converter (`.docx`):** CamScanner-style A4 white page preview (`1/N`) with **Tap-to-Edit** headings, aligned paragraphs, bordered editable tables, live character counter, **Undo/Redo**, **Recognize Tables** ON/OFF toggle, rich HTML copy, and native multi-page `.docx` export.

- **100% Offline-First Core, On-Demand OCR & Bilingual UI (TR / EN):** Switch between Turkish and English interface languages on the fly, toggle **Light / Dark Mode**, inspect installed version and links under **Settings → About**, and view photos/scanned PDFs **instantly** with **on-demand OCR** (auto-OCR is opt-in via the **`Scan OCR ▾`** toolbar menu or **Settings**, with **Word-by-Word** selection enabled by default and customizable to Line/Phrase). Digital PDF text layers load immediately with zero OCR wait. All workflows run locally via WebAssembly and Canvas 2D.
- **Smart PII Detection & One-Click Redaction:** Reconstructs multi-region word-level OCR and native PDF text lines on-device to accurately detect **Turkish & International IBANs (Mod-97 + OCR noise tolerance)**, **Turkish National ID (T.C. Kimlik No — continuous, spaced, form-boxed & labeled)**, **payment cards (15–19 digit Luhn)**, **phone numbers**, **emails**, and **license plates**—redacting full multi-box spans or partial line matches with blackout, pixelate, blur, or whiteout.
- **Security Watermarks & Editable Canvas Layers:** Add tiled or centered diagonal watermarks (with automatic date), wet signatures extracted from paper photos, rubber stamps, form-fill profile fields, QR codes, and annotations as **movable, resizable, toggleable layers**—or flatten them onto the page anytime.
- **Print-Grade Auto-Scan, Non-Linear Dewarp & Torch-Enabled Mobile Camera:** Single-pass bicubic perspective & smooth non-linear dewarp (flattens lens curvature and paper bowing) up to 4096 px ingest / ~6 MP print output, with **Color**, **B&W**, **Shadow Clean**, **Pencil / Handwriting**, and **Whiteboard** modes, **Book / Double-Page Spread Split** (with full multi-page Undo/Redo), morphological shadow & fold-band removal, vivid blue/red ink preservation, 2× text super-resolution, Before/After split slider, clean file-only Web Share, and a built-in mobile camera with **live 4-corner SVG overlay + Auto-Shutter**, tap-to-focus, and persistent continuous torch (`On` / `Off` / `Auto` / `Stay On`). See [docs/IMAGING_PIPELINE.md](./docs/IMAGING_PIPELINE.md) for algorithm details.
- **ID Card A4 Wizard, Batch Receipt Expense Excel & Local Document Compare:**
  - **ID / Driver-License A4 Wizard:** Step-by-step front & back scan aligned to ISO/IEC 7810 ID-1 (`85.6×54 mm`) proportions on a single A4 page with optional one-click auto T.C. No/PII redaction and dated institution security watermark.
  - **Batch Receipts → Formula-Backed Expense Excel (`.xlsx`):** Scan multiple receipts offline to extract date, merchant, receipt number, category, VAT, and totals into an editable spreadsheet exporting real `=SUM(...)` formulas with cached values.
  - **Compare Two Documents (Visual + Text Diff):** Compare two versions of a contract or table locally with brightness-normalized pixel diff overlays (red removals / green additions) and word-level LCS diff.
- **Complete Multi-Page PDF, Password Encryption & Export Profiles:** Open **password-protected PDFs** locally and **export 128-bit RC4 password-encrypted PDFs** completely offline, merge multiple PDFs/photos, **split & export custom page ranges (`1-3, 7`)**, add **page number & date footers**, embed invisible searchable OCR text, pick one-click **Export Profiles** (`WhatsApp < 1 MB`, `Official / Gov A4 < 2 MB`, `Print 300 DPI`), inspect **live EXIF / GPS metadata stripping**, organize local archives with **folders, tags & full-text OCR search**, or process up to 30 photos in **Batch Mode**.
- **Text Export, QR Tools & OS Integration:** Export OCR to **`.txt`**, **`.md`**, **`.docx`**, **`.xlsx`**, or Excel-ready **TSV / `.csv`**; scan or insert **QR codes** offline; use preset crop ratios (**A4, A5, ID Card, 1:1, Receipt**) + **Fit to A4**; **Open With → DocFix** via PWA File Handling (`file_handlers` + `launchQueue`), **multi-file Android Web Share Target** (up to 30 images/PDFs into one document), `Space+Drag` pan, `Ctrl+Wheel` zoom, and full keyboard shortcuts (`?`).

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

Open **[docfix-studio.vercel.app](https://docfix-studio.vercel.app)** in any modern browser—or install it as a desktop/mobile PWA (with native **Open With → DocFix** file handling) for 100% offline use after the initial load.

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
npm test          # Vitest unit, component & security tests (52/52)
npm run build     # Production PWA build
```

---

## Contributing & License

Contributions and bug reports are welcome—see [CONTRIBUTING.md](./CONTRIBUTING.md).  
Released under the [MIT License](./LICENSE).
