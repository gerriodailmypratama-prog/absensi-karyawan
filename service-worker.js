// Salinan uji coba di /uji/ punya cache sendiri supaya tidak saling hapus dengan app asli.
const PREFIX = (self.registration && self.registration.scope.includes('/uji/')) ? 'absensi-uji-' : 'absensi-';
const CACHE = PREFIX + 'v160';   // PR-CL159 lapor masalah absen: 2 saksi bilang bener = dikoreksi sistem, kabar buat pelapor
const ASSETS = [
  './', './index.html', './karyawan.html', './owner.html',
  './css/style.css', './css/karyawan-v2.css', './css/owner-v2.css', './css/owner-fold.css', './manifest.json', './icon.svg', './js/update-banner.js'
];

// Batas tunggu network sebelum fallback ke salinan cache (biar ga "stuck" pas sinyal lemot).
const NET_TIMEOUT_MS = 3000;

self.addEventListener('install', e => {
  self.skipWaiting();
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(ASSETS).catch(() => null)));
});

self.addEventListener('activate', e => {
  let adaVersiLama = false;
  const beres = (async () => {
    // Hapus cache versi lama.
    const keys = await caches.keys();
    // Cuma cache milik app ini sendiri (app asli vs salinan uji coba tidak saling hapus).
    const punyaSaya = k => PREFIX === 'absensi-' ? (k.startsWith('absensi-') && !k.startsWith('absensi-uji-')) : k.startsWith(PREFIX);
    const lama = keys.filter(k => k !== CACHE && punyaSaya(k));
    adaVersiLama = lama.length > 0;
    await Promise.all(lama.map(k => caches.delete(k)));
    // Ambil alih semua tab yang lagi kebuka biar SW baru langsung dipakai (ga nunggu semua tab ditutup).
    if (self.clients && self.clients.claim) await self.clients.claim();
  })();
  e.waitUntil(beres);
  // PR-CL155: ada versi baru (bukan pasang pertama) -> tab Dashboard Owner yang lagi ditinggal muat ulang sendiri.
  // PR-CL158 (31 Des 2026): muat ulangnya HARUS di luar waitUntil. Dulu ditunggu di dalamnya, padahal
  // navigasi tab itu dilayani service worker yang sama dan baru jalan sesudah aktivasi selesai, sementara
  // aktivasi nunggu navigasinya: saling tunggu. Akibatnya tab owner yang ditinggal macet (tombol Update
  // muter terus, refresh gantung) sampai tabnya ditutup. Sekarang aktivasi kelar dulu, baru tab dimuat ulang.
  beres.then(() => { if (adaVersiLama) setTimeout(() => { muatUlangTabOwnerDitinggal(); }, 300); }, () => {});
});

// PR-CL155 (30 Des 2026): tab Dashboard Owner yang dibiarin kebuka terus jalan pakai kode lama sampai
// ada yang mencet "Perbarui". Tab lama begitu yang bikin server database kebanjiran 30 Des. Jadi tiap
// ada versi baru, tab owner.html yang lagi DITINGGAL (gak kelihatan, atau jendelanya lagi gak dipakai)
// dimuat ulang sendiri. Tab yang lagi dipakai (kelihatan + aktif) gak disentuh: tetap lewat kartu
// "Perbarui" seperti biasa, biar isian yang lagi diketik gak hilang. Halaman karyawan gak ikut.
function tabOwnerDitinggal(c) {
  let jalur = '';
  try { jalur = new URL(c.url).pathname; } catch (_) { return false; }
  if (!/\/owner\.html$/.test(jalur)) return false;
  return c.visibilityState !== 'visible' || c.focused === false;
}
async function muatUlangTabOwnerDitinggal() {
  if (!self.clients || !self.clients.matchAll) return 0;
  let n = 0;
  try {
    const semua = await self.clients.matchAll({ type: 'window', includeUncontrolled: false });
    for (const c of semua) {
      if (!tabOwnerDitinggal(c) || typeof c.navigate !== 'function') continue;
      // PR-CL158: gak ditunggu satu-satu, biar satu tab yang lambat gak nahan tab lain.
      try { Promise.resolve(c.navigate(c.url)).catch(() => { /* tab udah ditutup / gak bisa dipindah: biarin */ }); n++; } catch (_) { /* biarin */ }
    }
  } catch (_) { /* gagal muat ulang jangan sampai jadi error */ }
  return n;
}

// Network-first (dengan timeout) untuk app shell: HTML/JS/CSS + navigasi.
// Ambil versi TERBARU dari server kalau online; fallback ke cache kalau lambat/offline.
// Tiap respons 200 disimpan ke cache supaya tetap bisa jalan offline.
function networkFirst(request) {
  return new Promise(resolve => {
    let settled = false;
    const done = resp => { if (!settled && resp) { settled = true; resolve(resp); } };

    // Kalau network kelamaan, pakai salinan cache dulu (kalau ada).
    const timer = setTimeout(() => {
      caches.match(request).then(cached => done(cached));
    }, NET_TIMEOUT_MS);

    fetch(request).then(r => {
      clearTimeout(timer);
      if (r && r.status === 200) {
        const copy = r.clone();
        caches.open(CACHE).then(c => c.put(request, copy)).catch(() => {});
      }
      // Kalau timer udah keburu kasih cache, network tetap kepakai buat update cache di atas.
      done(r);
    }).catch(() => {
      clearTimeout(timer);
      caches.match(request).then(cached => {
        if (cached) { done(cached); return; }
        caches.match('./index.html').then(fallback => { settled = true; resolve(fallback); });
      });
    });
  });
}

self.addEventListener('fetch', e => {
  const url = e.request.url;
  if (e.request.method !== 'GET') return;
  // Jangan ganggu Firestore/Firebase/Google (data realtime, biar selalu langsung ke server).
  if (url.includes('supabase.co') || url.includes('firestore') || url.includes('firebase') || url.includes('googleapis') || url.includes('gstatic')) return;

  // App shell -> network-first biar update langsung kelihatan sekali refresh.
  if (e.request.mode === 'navigate' || url.endsWith('.html') || url.endsWith('.js') || url.endsWith('.css')) {
    e.respondWith(networkFirst(e.request));
    return;
  }

  // Aset statis lain (ikon/gambar) -> cache-first (jarang berubah, biar hemat & cepat).
  e.respondWith(
    caches.match(e.request).then(r => r || fetch(e.request).catch(() => caches.match('./index.html')))
  );
});
