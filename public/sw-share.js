// Handles incoming Android/PWA Web Share Target POST requests (single or multi-file images & PDFs)
// without leaving the offline static PWA architecture.
const MAX_SHARED_BYTES = 50 * 1024 * 1024; // 50 MiB total cap
const MAX_SHARED_FILES = 30;
const SHARE_CACHE_NAME = 'docfix-shared-files';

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
        const rawEntries = formData.getAll('media');
        const cache = await caches.open(SHARE_CACHE_NAME);

        // Clear any stale entries from an earlier single or multi-file share first
        const existingKeys = await cache.keys();
        await Promise.all(existingKeys.map((k) => cache.delete(k)));

        const manifest = [];
        let totalBytes = 0;

        for (const entry of rawEntries) {
          if (manifest.length >= MAX_SHARED_FILES) break;
          if (
            !entry ||
            typeof entry.arrayBuffer !== 'function' ||
            !isAllowedSharedMime(entry.type) ||
            typeof entry.size !== 'number' ||
            entry.size <= 0 ||
            totalBytes + entry.size > MAX_SHARED_BYTES
          ) {
            continue;
          }
          // Read sequentially to keep mobile memory usage bounded
          const buf = await entry.arrayBuffer();
          if (buf.byteLength === 0 || totalBytes + buf.byteLength > MAX_SHARED_BYTES) {
            continue;
          }
          totalBytes += buf.byteLength;
          const safeName = sanitizeSharedFilename(entry.name);
          const idx = manifest.length;
          const key = idx === 0 ? '/__shared_file__' : `/__shared_file_${idx}__`;
          const headers = new Headers({
            'Content-Type': entry.type,
            'X-Shared-Filename': encodeURIComponent(safeName)
          });
          await cache.put(key, new Response(buf, { headers }));
          manifest.push({ key, name: safeName, type: entry.type, size: buf.byteLength });
        }

        if (manifest.length > 0) {
          await cache.put(
            '/__shared_manifest__',
            new Response(JSON.stringify({ files: manifest }), {
              headers: { 'Content-Type': 'application/json' }
            })
          );
        }
      } catch {
        // ignore share parse failure and still redirect cleanly
      }
      return Response.redirect('/?shared=1', 303);
    })()
  );
});
