/* Kurulush service worker: нужен, чтобы приложение можно было установить на главный экран
   и чтобы системные уведомления работали на Android.
   Ничего не кэширует, кроме страницы «Нет интернета»: сайт и данные всегда свежие с сервера. */
const OFF = "ku-offline-v1";
self.addEventListener("install", (e) => {
  self.skipWaiting();
  e.waitUntil(caches.open(OFF).then((c) => c.add("/offline.html")));
});
self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== OFF).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
/* только открытие страниц: если интернета нет — показываем «Нет интернета». Запросы к /api и файлы не трогаем */
self.addEventListener("fetch", (e) => {
  if (e.request.mode !== "navigate") return;
  e.respondWith(fetch(e.request).catch(() => caches.match("/offline.html")));
});
/* нажатие на системное уведомление — открыть (или показать) Kurulush */
self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  e.waitUntil(self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((ws) => {
    for (const w of ws) if ("focus" in w) return w.focus();
    return self.clients.openWindow("/");
  }));
});
