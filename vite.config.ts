import { readFileSync } from 'node:fs';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { VitePWA } from 'vite-plugin-pwa';

const { version: appVersion } = JSON.parse(
  readFileSync(new URL('./package.json', import.meta.url), 'utf8')
) as { version: string };

export default defineConfig({
  define: {
    __APP_VERSION__: JSON.stringify(appVersion)
  },
  plugins: [
    react(),
    tailwindcss(),
    VitePWA({
      registerType: 'prompt',
      includeAssets: [
        'favicon.svg',
        'sw-share.js',
        'icons/icon-192.svg',
        'icons/icon-512.svg',
        'icons/apple-touch-icon.svg',
        'icons/apple-touch-icon-180.png',
        'icons/icon-192.png',
        'icons/icon-512.png',
        'icons/icon-maskable-512.png'
      ],
      manifest: {
        name: 'DocFix — Fotoğraf ve PDF Metin Düzenleyici',
        short_name: 'DocFix',
        description:
          'Desenli fotoğraflardaki ve PDF belgelerindeki Türkçe/İngilizce metinleri doğal şekilde düzenleyin veya silin.',
        theme_color: '#0d0d10',
        background_color: '#0b0b0e',
        display: 'standalone',
        orientation: 'any',
        lang: 'tr',
        start_url: '/',
        share_target: {
          action: '/?shared=1',
          method: 'POST',
          enctype: 'multipart/form-data',
          params: {
            title: 'title',
            text: 'text',
            files: [
              {
                name: 'media',
                accept: ['image/*', 'application/pdf']
              }
            ]
          }
        },
        file_handlers: [
          {
            action: '/',
            accept: {
              'image/png': ['.png'],
              'image/jpeg': ['.jpg', '.jpeg'],
              'image/webp': ['.webp'],
              'image/bmp': ['.bmp'],
              'application/pdf': ['.pdf']
            }
          }
        ],
        icons: [
          {
            src: 'icons/icon-192.png',
            sizes: '192x192',
            type: 'image/png',
            purpose: 'any'
          },
          {
            src: 'icons/icon-512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'any'
          },
          {
            src: 'icons/icon-maskable-512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'maskable'
          },
          {
            src: 'icons/icon-192.svg',
            sizes: '192x192',
            type: 'image/svg+xml',
            purpose: 'any'
          }
        ]
      },
      workbox: {
        importScripts: ['/sw-share.js'],
        cleanupOutdatedCaches: true,
        maximumFileSizeToCacheInBytes: 12 * 1024 * 1024,
        // Keep initial precache lightweight; heavy OCR WASM & language models cache on first use
        globPatterns: ['**/*.{js,css,html,svg,png}'],
        globIgnores: ['**/vendor/tesseract/tesseract-core*', '**/vendor/pdfjs/**'],
        runtimeCaching: [
          {
            urlPattern: /\/vendor\/tesseract\/.*/,
            handler: 'CacheFirst',
            options: {
              cacheName: 'ocr-core-cache',
              expiration: {
                maxEntries: 8,
                maxAgeSeconds: 60 * 60 * 24 * 365
              }
            }
          },
          {
            urlPattern: /\/vendor\/pdfjs\/.*/,
            handler: 'CacheFirst',
            options: {
              cacheName: 'pdfjs-worker-cache',
              expiration: {
                maxEntries: 4,
                maxAgeSeconds: 60 * 60 * 24 * 365
              }
            }
          },
          {
            urlPattern: /\/tessdata\/.*\.traineddata\.gz$/,
            handler: 'CacheFirst',
            options: {
              cacheName: 'ocr-traineddata-cache',
              expiration: {
                maxEntries: 10,
                maxAgeSeconds: 60 * 60 * 24 * 365
              }
            }
          },
          {
            urlPattern: /^https:\/\/fonts\.(?:googleapis|gstatic)\.com\/.*/i,
            handler: 'CacheFirst',
            options: {
              cacheName: 'google-fonts-cache',
              expiration: {
                maxEntries: 16,
                maxAgeSeconds: 60 * 60 * 24 * 365
              }
            }
          }
        ]
      }
    })
  ],
  build: {
    rollupOptions: {
      output: {
        manualChunks: {
          pdfjs: ['pdfjs-dist'],
          pdflib: ['pdf-lib', '@pdf-lib/fontkit'],
          tesseract: ['tesseract.js'],
          icons: ['lucide-react']
        }
      }
    }
  },
  optimizeDeps: {
    exclude: ['tesseract.js']
  }
});
