// Handles incoming Android/PWA Web Share Target POST requests (images & PDFs)
// without leaving the offline static PWA architecture.
const MAX_SHARED_BYTES = 50 * 1024 * 1024; // 50 MiB cap

function isAllowedSharedMime(mime) {
  const normalized = String(mime || '').toLowerCase().trim();
  return normalized.startsWith('image/') || normalized === 'application/pdf';
}

function sanitizeSharedFilename(name) {
  const cleaned = String(name || 'shared-document')
    .replace(/[\u0000-\u001f\u007f/\\]+/g, '_')
    .trim()
    .slice(0, 128);
  return cleaned || 'shared-document';
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'POST') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin || url.searchParams.get('shared') !== '1') return;

  event.respondWith(
    (async () => {
      try {
        const formData = await req.formData();
        const file = formData.get('media');
        if (
          file &&
          typeof file.arrayBuffer === 'function' &&
          isAllowedSharedMime(file.type) &&
          typeof file.size === 'number' &&
          file.size > 0 &&
          file.size <= MAX_SHARED_BYTES
        ) {
          const buf = await file.arrayBuffer();
          if (buf.byteLength <= MAX_SHARED_BYTES) {
            const cache = await caches.open('docfix-shared-files');
            const headers = new Headers({
              'Content-Type': file.type,
              'X-Shared-Filename': encodeURIComponent(sanitizeSharedFilename(file.name))
            });
            await cache.put('/__shared_file__', new Response(buf, { headers }));
          }
        }
      } catch {
        // ignore share parse failure and still redirect cleanly
      }
      return Response.redirect('/?shared=1', 303);
    })()
  );
});
