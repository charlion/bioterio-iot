// Service worker: é o que permite "instalar" o site como app no celular.
// Estratégia: guarda só os arquivos do próprio site (HTML, CSS, JS).
// Os DADOS (Supabase) nunca são guardados em cache: sempre vêm da rede,
// para nunca mostrar um valor velho como se fosse atual.
const CACHE = "bioterio-v2";
const ARQUIVOS = [
  "./", "./index.html", "./style.css", "./app.js", "./config.js",
  "./manifest.webmanifest", "./icons/icon-192.png",
  "./vendor/supabase.js", "./vendor/chart.umd.min.js",
  "./vendor/chartjs-adapter-date-fns.bundle.min.js",
  "./vendor/chartjs-plugin-annotation.min.js",
];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(ARQUIVOS)));
  self.skipWaiting();
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
  );
  self.clients.claim();
});

self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET" || url.origin !== self.location.origin) return; // Supabase: direto na rede
  // "Rede primeiro": tenta a versão nova; se estiver sem internet, usa a guardada.
  e.respondWith(
    fetch(e.request)
      .then((r) => {
        const copia = r.clone();
        caches.open(CACHE).then((c) => c.put(e.request, copia));
        return r;
      })
      .catch(() => caches.match(e.request))
  );
});
