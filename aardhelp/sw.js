const release = "aardhelp-cache-10";
const base = self.registration.scope;
const core = [
  "./",
  "index.html",
  "app.js?v=8",
  "style.css?v=7",
  "search.js?v=6",
  "help.gz?v=59f7b0d6",
  "sqlite.mjs",
  "sqlite3.wasm",
].map((x) => new URL(x, base).href);
const runtime =
  "https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.8.1/dist/";
const assets = new Set(
  [
    "transformers.min.js",
    "ort-wasm-simd-threaded.jsep.mjs",
    "ort-wasm-simd-threaded.jsep.wasm",
  ].map((x) => runtime + x),
);
assets.add(new URL("semantic.bin?v=705152fd", base).href);
self.addEventListener("install", (e) =>
  e.waitUntil(
    (async () => {
      const cache = await caches.open(release);
      await cache.addAll(
        core.map((url) => new Request(url, { cache: "reload" })),
      );
    })(),
  ),
);
self.addEventListener("activate", (e) =>
  e.waitUntil(
    (async () => {
      // Preserve downloaded Ask assets whose URLs are unchanged.
      const current = await caches.open(release);
      for (const url of assets) {
        const saved =
          (await caches.match(url, { cacheName: "aardhelp-cache-9" })) ??
          (await caches.match(url, { cacheName: "aardhelp-cache-8" }));
        if (saved) await current.put(url, saved).catch(() => {});
      }
      for (const k of await caches.keys())
        if (k.startsWith("aardhelp-cache-") && k !== release)
          await caches.delete(k);
      await self.clients.claim();
    })(),
  ),
);
self.addEventListener("fetch", (e) => {
  const r = e.request;
  if (r.method !== "GET") return;
  const u = new URL(r.url);
  const nav =
    r.mode === "navigate" &&
    [base, base + "index.html"].includes(u.origin + u.pathname);
  if (!nav && !assets.has(r.url) && !core.includes(r.url)) return;
  e.respondWith(
    (async () => {
      const cache = await caches.open(release);
      const hit = await cache.match(nav ? base : r.url);
      if (hit) return hit;
      const response = await fetch(r);
      if (response.ok && assets.has(r.url))
        try {
          await cache.put(r, response.clone());
        } catch {}
      return response;
    })(),
  );
});
