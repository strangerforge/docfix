# DocFix Auto-Scan & Camera Imaging Pipeline

Technical notes on DocFix's 100% client-side document scanning, geometric dewarp, ink preservation, and mobile camera capture pipeline.

## Geometry & Dewarp
- **Perspective & Keystone:** Single-pass scale-aware Catmull-Rom / Mitchell-Netravali bicubic warp paired with 720 px sub-pixel 4-border keystone estimation.
- **Non-Linear Dewarp:** Flattens lens pincushion/barrel distortion and curved paper bowing while restoring A4 aspect proportions.
- **Non-Destructive Re-Scan:** Every re-scan operates idempotently from the raw source frame without cumulative resampling loss.

## Print-Grade Enhancement & Ink Preservation
- **Resolution Envelope:** Full 4096 px source ingest targeting 2480–3300 px print output (~6 MP).
- **Border & Text Clarity:** Thin-band axis-border moire stabilizer keeps upscaled double table borders solid without distorting diacritics or dot glyphs; paired with pre-curve `3x3` edge-preserving bilateral denoise and halo-clamped optical sharpening.
- **Adaptive Ink Curve:** Local ink-envelope `#000000` print curve keeps fine text and thin table rules sharp without bloating bold headlines or darkening faint paper creases; includes stroke pinhole healing, dust despeckling, warm-light rejection, and vivid blue/red stamp/ink preservation.
- **Shadow & Margin Cleanup:** Morphological closing removes shadows and fold bands; `4x4` paper-only white balance normalizes lighting; symmetric margin inset with 3 px torn-edge rim cleanup.

## Mobile Camera & Persistent Torch
- Applies the active scan mode (`Color` / `B&W` / `Shadow Clean`) automatically with full `4:3` framing, tap-to-focus, and aspect-aligned `ImageCapture.takePhoto()` (plus native System Camera shortcut).
- Persistent flash bar (`On` / `Off` / `Auto` / continuous `Stay On` torch) restores the last chosen mode on reopen, captures steady torch-lit frames via `grabFrame()` at peak live-stream resolution without strobe bursts, and switches off the LED immediately on capture, close, camera flip, or backgrounding.
