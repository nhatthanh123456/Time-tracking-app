/**
 * sw.js - Service Worker cho Ứng dụng Chấm công Quán Cà Phê (Auto-Update PWA)
 * Chiến lược Network-First: Luôn lấy phiên bản mới nhất khi có mạng và tự động cập nhật cache,
 * chỉ dùng cache khi điện thoại mất mạng (offline).
 */

const CACHE_NAME = 'coffee-shop-pwa-v16';
const STATIC_ASSETS = [
  '/',
  '/index.html',
  '/manifest.webmanifest',
  '/favicon.ico',
  '/icons/icon-192.png',
  '/icons/icon-512.png'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then(async (cache) => {
      await Promise.all(
        STATIC_ASSETS.map((url) =>
          cache.add(url).catch(() => {})
        )
      );
    })
  );
  // Kích hoạt ngay phiên bản Service Worker mới mà không bắt người dùng đóng app
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys.filter((key) => key !== CACHE_NAME).map((key) => caches.delete(key))
      )
    )
  );
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;
  const url = new URL(event.request.url);

  // Bỏ qua các request Firebase / Google APIs để đồng bộ realtime trực tiếp
  if (url.hostname.includes('firestore') || url.hostname.includes('googleapis') || url.origin !== self.location.origin) {
    return;
  }

  // Network-First: Luôn ưu tiên tải bản mới nhất từ server, lưu vào cache để dùng khi offline
  const fetchPromise = event.request.mode === 'navigate'
    ? fetch(event.request, { cache: 'no-store' })
    : fetch(event.request);

  event.respondWith(
    fetchPromise
      .then((networkResponse) => {
        if (networkResponse && networkResponse.status === 200 && networkResponse.type === 'basic') {
          const responseToCache = networkResponse.clone();
          caches.open(CACHE_NAME).then((cache) => {
            cache.put(event.request, responseToCache);
          });
        }
        return networkResponse;
      })
      .catch(() => {
        return caches.match(event.request).then((cached) => {
          if (cached) return cached;
          if (event.request.mode === 'navigate') {
            return caches.match('/index.html');
          }
          return cached;
        });
      })
  );
});
