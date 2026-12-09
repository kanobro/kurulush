/* Kurulush service worker: нужен, чтобы приложение можно было установить на главный экран,
   чтобы системные уведомления работали на Android и чтобы приходили push-уведомления,
   когда Kurulush закрыт. Ничего не кэширует, кроме страницы «Нет интернета»: сайт и данные всегда свежие с сервера. */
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
const APPLE = /iPhone|iPad|Macintosh/.test(self.navigator.userAgent || "");
/* push с сервера: {t: заголовок, b: текст, u: куда открыть, c: раздел} */
self.addEventListener("push", (e) => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch { d = { b: e.data ? e.data.text() : "" }; }
  e.waitUntil((async () => {
    const ws = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    const live = ws.find((w) => w.visibilityState === "visible" && w.focused);
    // приложение открыто и на экране — оно само покажет полоску сверху (на iPhone показывать обязательно, иначе Apple отключит push)
    if (live && !APPLE) { live.postMessage({ kpush: 1 }); return; }
    await self.registration.showNotification(d.t || "Kurulush", {
      body: d.b || "", icon: "/icon-192.png", badge: "/icon-192.png",
      tag: d.u || "ku", renotify: true, data: { u: d.u || "/" },
    });
  })());
});
/* нажатие на системное уведомление — открыть Kurulush на нужном экране */
self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  const u = (e.notification.data && e.notification.data.u) || "/";
  e.waitUntil(self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((ws) => {
    for (const w of ws) if ("focus" in w) { w.postMessage({ kgo: u }); return w.focus(); }
    return self.clients.openWindow(u);
  }));
});
