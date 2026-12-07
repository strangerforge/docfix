<p align="center">
  <img src="./public/icons/icon-192.svg" width="96" height="96" alt="DocFix Logo" />
</p>

<p align="center">
  🇬🇧 <strong>English</strong> · 🇹🇷 <a href="./README.tr.md">Türkçe</a>
</p>

<h1 align="center">DocFix</h1>

<p align="center">
  <strong>Local-first, offline-capable document cleanup, redaction &amp; annotation PWA.</strong>
</p>

<p align="center">
  <a href="https://belgemetin.vercel.app"><img src="https://img.shields.io/badge/Live%20App-belgemetin.vercel.app-0070F3?style=for-the-badge&logo=vercel&logoColor=white" alt="Open DocFix Live PWA" /></a>
</p>

<p align="center">
  <a href="https://github.com/strangerforge/docfix/actions/workflows/ci.yml"><img src="https://github.com/strangerforge/docfix/actions/workflows/ci.yml/badge.svg" alt="CI" /></a>&nbsp;<a href="./LICENSE"><img src="https://img.shields.io/badge/License-MIT-yellow.svg" alt="License: MIT" /></a>&nbsp;<img src="https://img.shields.io/badge/TypeScript-5.8%20(strict)-3178C6.svg" alt="TypeScript strict" />&nbsp;<img src="https://img.shields.io/badge/React-19-61DAFB.svg" alt="React 19" />&nbsp;<img src="https://img.shields.io/badge/Mode-Offline--First%20PWA-10B981.svg" alt="Offline-First PWA" />
</p>

<p align="center">
  <img src="./docs/preview.png" alt="DocFix editor with offline OCR boxes and sample patterned document" width="860" />
</p>

---

## Overview

**DocFix** is a 100% client-side Progressive Web App built for cleaning up, redacting, annotating, and exporting photographed documents and PDFs—**entirely on your own device and completely offline**.

It combines an offline **Tesseract.js WASM** OCR engine (English & Turkish), pixel-level **inpainting**, **font/style analysis**, **document edge detection & perspective correction**, **privacy redaction**, **signatures & stamps**, and **PDF export** without requiring an account, backend server, or cloud storage.

### Key Capabilities

- **100% Offline-First Core:** All OCR (`eng` + `tur` `traineddata`), image processing, redaction, and PDF export run locally in the browser via WebAssembly and Canvas 2D.
- **Privacy Redaction & Pattern-Preserving Cleanup:** Redact sensitive regions (blackout, pixelate, blur, whiteout) or remove stray marks/text cleanly with natural or strong canvas inpainting and brush/rectangle selection.
- **Style-Aware Text Editing:** Automatically estimates foreground ink color, paper tone, font size, alignment, and spacing so corrected drafts stay visually consistent.
- **Auto-Scan & Image Enhancement:** Document corner detection, perspective warp, shadow removal, B&W/document presets, crop, rotate, flip, and A4 two-page layout.
- **PDF & Mobile Workflows:** Multi-page PDF import (`pdfjs-dist`), compact/high-quality PDF export (`pdf-lib`), Web Share Target (`sw-share.js`), local IndexedDB archive (`idb`), and optional File System Access folder saving.

---

## Privacy & Security

- **100% local-only by design:** Documents never leave your browser—all processing runs strictly on your own device.
- **Zero backend, zero accounts, zero telemetry:** No sign-up, no analytics, no remote file uploads.
- **Hardened client & PWA surface:** Strict Content-Security-Policy (`vercel.json`), zero `document.write` / `innerHTML` / `dangerouslySetInnerHTML`, same-origin + MIME + 50 MiB size validation in the Share Target service worker, and automated security regression tests (`tests/security.test.mjs`).

See [SECURITY.md](./SECURITY.md) for vulnerability reporting and security scope.

---

## Responsible Use

DocFix is built for legitimate personal and team document workflows—such as **privacy/PII redaction**, **cleaning up scanned notes**, **fixing typos in draft layouts**, **annotating forms**, and **adding signatures or stamps**. Do not use this tool to forge, alter, or falsify official, legal, or financial records.

---

## Architecture

```text
docfix/
├── public/
│   ├── sw-share.js              # Hardened Web Share Target handler (MIME + 50 MiB cap)
│   ├── tessdata/                # Bundled offline OCR models (eng, tur) — zero CDN fetch
│   └── vendor/                  # Self-hosted Tesseract WASM & PDF.js worker
├── src/
│   ├── engine/
│   │   ├── autoScan.ts          # Document quad detection, perspective warp & A4 combine
│   │   ├── styleDetector.ts     # Ink/background segmentation, font & baseline estimation
│   │   ├── inpaint.ts           # Patch-based region & brush-mask canvas inpainting
│   │   ├── filters.ts           # Adjustments, redaction, annotations, stamps & clone tool
│   │   ├── ocr.ts               # Local offline Tesseract.js WASM OCR wrapper (EN/TR)
│   │   ├── pdfHandler.ts        # Multi-page PDF import (pdfjs-dist) & export (pdf-lib)
│   │   ├── textRenderer.ts      # Style-matched replacement text layout & rendering
│   │   └── __tests__/           # Core & pixel-level engine unit tests
│   ├── storage/
│   │   └── archiveDb.ts         # IndexedDB local archive & File System Access helper
│   ├── components/              # Canvas editor, camera, PDF pages, stamps, export, settings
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

Open **[belgemetin.vercel.app](https://belgemetin.vercel.app)** in any modern browser—or install it as a desktop/mobile PWA for 100% offline use after the initial load.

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
npm test          # Vitest unit & security tests
npm run build     # Production PWA build
```

---

## Contributing & License

Contributions and bug reports are welcome—see [CONTRIBUTING.md](./CONTRIBUTING.md).  
Released under the [MIT License](./LICENSE).
