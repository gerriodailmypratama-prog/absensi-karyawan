// Pop-up update PWA — bentuk KARTU (ikon, judul, tombol Update).
//
// Aturan owner (27 Des 2026), sama di semua aplikasi PWA-nya:
//   1. Pop-up muncul sendiri begitu ada versi baru. Aplikasi TIDAK pernah muat
//      ulang sendiri di tengah kerjaan.
//   2. Sekali tap "Update" -> aplikasi muat ulang ke versi terbaru. Update lewat
//      sini, bukan lewat App Store / Play Store.
//   3. Sesudah kemuat ulang muncul tanda singkat "Udah versi terbaru".
//   4. Bentuk & cara kerja sama di semua aplikasi; yang beda cuma warna (CFG.warna).
//
// Kenapa perlu: aplikasi yang dipasang di layar utama HP nggak punya tombol
// refresh, jadi halaman sendiri yang mantau versi baru dan nawarin muat ulang.
// File ini berdiri sendiri (CSS ikut disuntik dari sini), cukup dimuat dengan
// <script src="js/update-banner.js" defer></script> di tiap halaman.
(function () {
  'use strict';

  // ---- setelan per aplikasi -------------------------------------------------
  var CFG = {
    // 'sw'    = versi baru ketahuan dari service worker (dia ganti / nunggu).
    // 'versi' = versi baru ketahuan dari isi file versi (CFG.fileVersi) yang berubah.
    deteksi: 'sw',
    fileVersi: 'version.json',
    cekTiapMs: 15 * 60 * 1000,       // cek berkala selama aplikasi dibiarkan kebuka
    kunci: 'gg_update',              // awalan kunci sessionStorage
    // jarak dari bawah (di atas garis aman HP). Halaman yang punya menu/tab bar
    // nempel di bawah bisa nggeser pop-up lewat CSS: :root{--ggupd-bawah:76px}
    bawah: '16px',
    warna: {
      surface: 'var(--gg-surface,#161616)',
      teks: 'var(--gg-text,#f3f3f3)',
      redup: 'var(--gg-muted,#9ca3af)',
      garis: 'var(--gg-border,#2a2a2a)',
      aksen: 'var(--gg-primary,#f97316)',
      gradasi: 'var(--gg-grad,var(--gg-primary,#f97316))',
      diAtasAksen: 'var(--gg-on-primary,#fff)',
      oke: 'var(--gg-success,#22c55e)'
    }
  };
  var TEKS = {
    judul: 'Versi baru tersedia',
    ket: 'Tap sekali, langsung terbaru',
    tombol: 'Update',
    sibuk: 'Memperbarui…',
    selesai: 'Udah versi terbaru',
    tahan: 'Selesaiin yang lagi dibuka dulu ya'
  };
  // ---------------------------------------------------------------------------

  var KUNCI_SELESAI = CFG.kunci + '_selesai';   // sekali pakai: munculin tanda selesai
  var KUNCI_JAM = CFG.kunci + '_jam';           // jam tap Update terakhir (jaring pop-up dobel)
  var JENDELA_MS = 60 * 1000;
  var tampil = false;
  var wadah = null;
  var swNunggu = null;

  function simpan(k, v) { try { sessionStorage.setItem(k, v); } catch (e) {} }
  function baca(k) { try { return sessionStorage.getItem(k); } catch (e) { return null; } }
  function hapus(k) { try { sessionStorage.removeItem(k); } catch (e) {} }

  // Barusan update? Service worker yang nyusul kelar pasang jangan bikin pop-up
  // nongol lagi (keluhan lama di WMS: "2x push").
  function barusanUpdate() {
    var t = Number(baca(KUNCI_JAM) || 0);
    return t > 0 && (Date.now() - t) < JENDELA_MS;
  }

  var IKON_PUTAR = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 12a9 9 0 0 1 15-6.7L21 8"/><path d="M21 3v5h-5"/><path d="M21 12a9 9 0 0 1-15 6.7L3 16"/><path d="M3 21v-5h5"/></svg>';
  var IKON_CENTANG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 6 9 17l-5-5"/></svg>';

  function pasangGaya() {
    if (document.getElementById('ggupd-gaya')) return;
    var w = CFG.warna;
    var css =
      '.ggupd{position:fixed;left:0;right:0;bottom:calc(env(safe-area-inset-bottom,0px) + var(--ggupd-bawah,' + CFG.bawah + '));z-index:9999;display:flex;justify-content:center;padding:0 12px;pointer-events:none;font-family:inherit}' +
      '.ggupd *{box-sizing:border-box}' +
      '.ggupd-box{pointer-events:auto;display:flex;align-items:center;gap:12px;width:100%;max-width:420px;padding:10px 10px 10px 12px;border-radius:18px;color:' + w.teks + ';background:' + w.surface + ';border:1px solid ' + w.aksen + ';box-shadow:0 14px 34px rgba(0,0,0,.32);animation:ggupd-masuk .5s cubic-bezier(.16,1,.3,1) both}' +
      '@supports (border-color:color-mix(in srgb,red 50%,blue)){.ggupd-box{border-color:color-mix(in srgb,' + w.aksen + ' 50%,' + w.garis + ')}}' +
      '.ggupd-ico{flex:none;width:40px;height:40px;border-radius:12px;display:grid;place-items:center;color:' + w.diAtasAksen + ';background:' + w.gradasi + '}' +
      '.ggupd-ico svg{width:22px;height:22px;display:block}' +
      '.ggupd-sibuk .ggupd-ico svg{animation:ggupd-putar 1s linear infinite}' +
      '.ggupd-txt{flex:1;min-width:0;display:flex;flex-direction:column;gap:2px;line-height:1.2;text-align:left}' +
      '.ggupd-txt strong{font-size:15px;font-weight:700;color:' + w.teks + '}' +
      '.ggupd-txt small{font-size:12.5px;color:' + w.redup + '}' +
      '.ggupd-btn{flex:none;width:auto;height:40px;margin:0;padding:0 18px;border:0;border-radius:999px;display:inline-flex;align-items:center;justify-content:center;gap:8px;white-space:nowrap;font-family:inherit;font-size:14px;font-weight:700;line-height:1;color:' + w.diAtasAksen + ';background:' + w.gradasi + ';box-shadow:none;cursor:pointer;-webkit-tap-highlight-color:transparent}' +
      '.ggupd-btn:active{transform:scale(.97)}' +
      '.ggupd-btn:focus-visible{outline:2px solid ' + w.teks + ';outline-offset:2px}' +
      '.ggupd-btn[disabled]{opacity:.9;cursor:wait}' +
      '.ggupd-spin{display:none;width:14px;height:14px;border-radius:50%;border:2px solid currentColor;border-right-color:transparent;animation:ggupd-putar .7s linear infinite}' +
      '.ggupd-sibuk .ggupd-spin{display:block}' +
      '.ggupd-selesai{pointer-events:auto;display:inline-flex;align-items:center;gap:8px;height:40px;padding:0 16px 0 12px;border-radius:999px;font-size:14px;font-weight:600;color:' + w.teks + ';background:' + w.surface + ';border:1px solid ' + w.garis + ';box-shadow:0 10px 26px rgba(0,0,0,.28);animation:ggupd-masuk .4s cubic-bezier(.16,1,.3,1) both}' +
      '.ggupd-selesai svg{width:18px;height:18px;display:block;color:' + w.oke + '}' +
      '@media (min-width:600px){.ggupd{justify-content:flex-end;padding:0 20px}}' +
      '@media (max-width:359px){.ggupd-txt small{display:none}}' +
      '@keyframes ggupd-masuk{from{opacity:0;transform:translateY(60%)}to{opacity:1;transform:none}}' +
      '@keyframes ggupd-putar{to{transform:rotate(360deg)}}' +
      '@media (prefers-reduced-motion:reduce){.ggupd-box,.ggupd-selesai{animation:none}.ggupd-sibuk .ggupd-ico svg{animation:none}}';
    var gaya = document.createElement('style');
    gaya.id = 'ggupd-gaya';
    gaya.textContent = css;
    (document.head || document.documentElement).appendChild(gaya);
  }

  function el(tag, kelas, teks) {
    var e = document.createElement(tag);
    if (kelas) e.className = kelas;
    if (teks != null) e.textContent = teks;
    return e;
  }

  function bikinWadah() {
    if (wadah && wadah.parentNode) wadah.parentNode.removeChild(wadah);
    wadah = el('div', 'ggupd');
    wadah.setAttribute('role', 'status');
    wadah.setAttribute('aria-live', 'polite');
    document.body.appendChild(wadah);
    return wadah;
  }

  // Halaman boleh bilang "lagi sibuk" (mis. orang lagi selfie absen / absennya lagi disimpan)
  // lewat window.ggSibuk(). Selama sibuk pop-up ditunda dan tombol Update nggak muat ulang.
  function sibuk() { try { return typeof window.ggSibuk === 'function' && !!window.ggSibuk(); } catch (e) { return false; } }
  var tunda = null;

  // Pop-up "Versi baru tersedia" + tombol Update.
  function tampilkan() {
    if (tampil || !document.body) return;
    if (barusanUpdate()) return;
    if (sibuk()) { if (!tunda) tunda = setTimeout(function () { tunda = null; tampilkan(); }, 2000); return; }
    tampil = true;
    pasangGaya();
    var w = bikinWadah();
    var box = el('div', 'ggupd-box');
    var ico = el('span', 'ggupd-ico');
    ico.innerHTML = IKON_PUTAR;
    var txt = el('span', 'ggupd-txt');
    txt.appendChild(el('strong', null, TEKS.judul));
    var ket = el('small', null, TEKS.ket);
    txt.appendChild(ket);
    var btn = el('button', 'ggupd-btn');
    btn.type = 'button';
    var spin = el('span', 'ggupd-spin');
    spin.setAttribute('aria-hidden', 'true');
    var lbl = el('span', null, TEKS.tombol);
    btn.appendChild(spin);
    btn.appendChild(lbl);
    btn.addEventListener('click', function () {
      if (btn.disabled) return;
      if (sibuk()) { ket.textContent = TEKS.tahan; return; }
      btn.disabled = true;
      box.className = 'ggupd-box ggupd-sibuk';
      lbl.textContent = TEKS.sibuk;
      update();
    });
    box.appendChild(ico);
    box.appendChild(txt);
    box.appendChild(btn);
    w.appendChild(box);
  }

  // Tap Update: tandain, minta service worker baru ambil alih (kalau ada yang
  // nunggu), lalu muat ulang. Jeda pendek biar tulisan "Memperbarui…" sempat tampil.
  function update() {
    simpan(KUNCI_SELESAI, '1');
    simpan(KUNCI_JAM, String(Date.now()));
    var sudah = false;
    function muatUlang() { if (!sudah) { sudah = true; location.reload(); } }
    var nunggu = swNunggu;
    if (nunggu && nunggu.state === 'installed' && navigator.serviceWorker) {
      navigator.serviceWorker.addEventListener('controllerchange', muatUlang);
      try { nunggu.postMessage({ type: 'SKIP_WAITING' }); } catch (e) {}
      try { nunggu.postMessage('skipWaiting'); } catch (e) {}
      setTimeout(muatUlang, 1500);   // jaring: service worker macet? tetap muat ulang
      return;
    }
    setTimeout(muatUlang, 400);
  }

  // Sesudah muat ulang karena Update: tanda singkat, lalu ilang sendiri.
  function cekSelesai() {
    if (baca(KUNCI_SELESAI) !== '1') return;
    hapus(KUNCI_SELESAI);
    if (!document.body) return;
    pasangGaya();
    var w = bikinWadah();
    var chip = el('div', 'ggupd-selesai');
    chip.innerHTML = IKON_CENTANG;
    chip.appendChild(el('span', null, TEKS.selesai));
    w.appendChild(chip);
    setTimeout(function () {
      if (!tampil && w.parentNode) w.parentNode.removeChild(w);
    }, 3500);
  }

  // ---- deteksi versi baru ---------------------------------------------------
  function pantauServiceWorker() {
    if (!('serviceWorker' in navigator)) return;
    // Belum ada controller = pasang pertama (bukan update): jangan munculin pop-up.
    var adaController = !!navigator.serviceWorker.controller;

    function lihat(reg) {
      if (!reg) return;
      if (reg.waiting && navigator.serviceWorker.controller) { swNunggu = reg.waiting; tampilkan(); }
      reg.addEventListener('updatefound', function () {
        var baru = reg.installing;
        if (!baru) return;
        baru.addEventListener('statechange', function () {
          if (baru.state === 'installed' && navigator.serviceWorker.controller) { swNunggu = baru; tampilkan(); }
        });
      });
    }

    navigator.serviceWorker.ready.then(function (reg) {
      lihat(reg);
      function cek() { reg.update().catch(function () {}); }
      // PWA di iOS nggak muat ulang sendiri pas dibuka lagi dari latar: cek tiap
      // balik ke depan, plus berkala kalau dibiarkan kebuka.
      document.addEventListener('visibilitychange', function () {
        if (document.visibilityState === 'visible') cek();
      });
      setInterval(cek, CFG.cekTiapMs);
    }).catch(function () {});

    // Service worker yang skipWaiting + clients.claim: begitu ada deploy baru dia
    // langsung ambil alih -> controllerchange -> halaman ini tinggal muat ulang.
    navigator.serviceWorker.addEventListener('controllerchange', function () {
      if (!adaController) { adaController = true; return; }
      tampilkan();
    });
  }

  function pantauFileVersi() {
    var sekarang = null;
    function ambil() {
      return fetch(CFG.fileVersi, { cache: 'no-store' })
        .then(function (r) { return r.ok ? r.json() : null; })
        .then(function (j) { return j && (j.build || j.version) ? String(j.build || j.version) : null; })
        .catch(function () { return null; });
    }
    ambil().then(function (b) { sekarang = b; });
    function cek() {
      if (!sekarang || tampil) return;
      ambil().then(function (b) { if (b && b !== sekarang) tampilkan(); });
    }
    document.addEventListener('visibilitychange', function () {
      if (document.visibilityState === 'visible') cek();
    });
    setInterval(cek, CFG.cekTiapMs);
  }

  function mulai() {
    cekSelesai();
    if (CFG.deteksi === 'versi') pantauFileVersi();
    else pantauServiceWorker();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mulai);
  else mulai();
})();
