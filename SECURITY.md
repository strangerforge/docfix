# Security Policy

## Security Architecture

- **100% local & offline-only:** Document images, PDFs, and OCR results stay strictly inside the user's browser (Canvas / IndexedDB). DocFix has no backend server, no cloud AI integration, and never uploads documents or prompts for API keys.
- **No unsafe HTML sinks:** Print and UI rendering use safe DOM APIs (`createElement` / `textContent`), avoiding `document.write`, `innerHTML`, and `dangerouslySetInnerHTML`.
- **Hardened PWA boundaries:** Strict Content-Security-Policy and HTTP headers are configured in `vercel.json`, and `public/sw-share.js` validates same-origin requests, image/PDF MIME types, filename characters, and a 50 MiB file size cap.

## Reporting a Vulnerability

If you discover a security or privacy vulnerability in **DocFix**, please report it responsibly through GitHub's private vulnerability reporting (**Security → Advisories → Report a vulnerability**) rather than opening a public issue.

Include minimal reproduction steps without real personal documents.
