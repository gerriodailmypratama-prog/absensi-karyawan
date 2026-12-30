// ============================================================================
// PR-CL157: Izin + Lapor Masalah jadi kotak, satu pola dengan Clock In / Minta Lembur.
// Owner, 31 Des 2026 (sesudah lihat contoh layar tim): "dibikin kotak juga mengikutin pola yang
// atasnya ... yang minta lembur gitu. Jadi ada 6 kotak nanti ... nanti kalau mereka klik baru
// detailnya bisa kelihatan."
//
// Cara kerja:
//   * Enam kotak = Clock In, Clock Out, Istirahat, Lembur, Izin, Lapor Masalah.
//   * Kotak Izin & Lapor Masalah nongol BARENGAN, begitu owner nyalain Lapor Masalah buat tim
//     (lapor_info().boleh). Selama saklarnya mati, layar tim sama persis kayak sebelumnya
//     (kartu "Izin Kamu" satu baris, tanpa Lapor Masalah).
//   * Di mode enam kotak, kartu rinciannya (izin, lapor, saksi) ketutup; kebuka pas kotaknya dipencet.
//   * Permintaan jadi saksi numpang di kotak Lapor Masalah: kotaknya nyala kuning + "N minta saksi".
//
// Modul ini gak baca database. Dia cuma dengerin kabar 'gg-ringkas' yang dikirim kartu-kartunya
// (js/izin.js, js/lapor.js) tiap selesai digambar.
// ============================================================================
const KUNCI = 'gg_enam_kotak';
const ingat = v => { try{ localStorage.setItem(KUNCI, v ? '1' : '0'); }catch(_){} };
const ingatan = () => { try{ return localStorage.getItem(KUNCI) === '1'; }catch(_){ return false; } };

// Jumlah kotak yang kelihatan ganjil -> kotak terakhir dilebarin biar gak nyisa lubang.
export function rapikanKotak(grid){
  if (!grid) return;
  const tampak = [...grid.querySelectorAll('.action-tile')].filter(t => !t.classList.contains('hidden') && t.style.display !== 'none');
  tampak.forEach((t, i) => t.classList.toggle('tile-lebar', tampak.length % 2 === 1 && i === tampak.length - 1));
}

export function pasangEnamKotak(el){
  const { grid, tIzin, tLapor, kIzin, kLapor, kSaksi } = el || {};
  if (!grid || !tIzin || !tLapor || !kIzin || !kLapor || !kSaksi) return null;
  const st = { aktif: ingatan(), izin: null, lapor: null, laporGagal: false, saksi: null, buka: null };
  const sIzin = tIzin.querySelector('.tile-status'), sLapor = tLapor.querySelector('.tile-status');
  const tulis = (e, t) => { if (e && e.textContent !== t) e.textContent = t; };

  function gambar(){
    document.body.classList.toggle('enam-kotak', st.aktif);
    const izinAda = !(st.izin && st.izin.gagal);
    tIzin.classList.toggle('hidden', !st.aktif || !izinAda);
    tLapor.classList.toggle('hidden', !st.aktif);
    if (!st.aktif || (st.buka === 'izin' && !izinAda)) st.buka = null;
    kIzin.classList.toggle('buka', st.buka === 'izin');
    kLapor.classList.toggle('buka', st.buka === 'lapor');
    kSaksi.classList.toggle('buka', st.buka === 'lapor');
    tIzin.classList.toggle('tile-aktif', st.buka === 'izin');
    tLapor.classList.toggle('tile-aktif', st.buka === 'lapor');
    tIzin.setAttribute('aria-expanded', st.buka === 'izin' ? 'true' : 'false');
    tLapor.setAttribute('aria-expanded', st.buka === 'lapor' ? 'true' : 'false');

    const nIzin = st.izin && st.izin.rows ? st.izin.rows.filter(r => r.status === 'menunggu').length : 0;
    tulis(sIzin, !st.izin ? 'memuat…' : nIzin ? nIzin + ' nunggu ACC' : 'ajukan izin');

    const nSaksi = st.saksi && st.saksi.rows ? st.saksi.rows.filter(r => !r.saksi_jawab).length : 0;
    const nLapor = st.lapor && st.lapor.rows ? st.lapor.rows.filter(r => r.status === 'menunggu').length : 0;
    tulis(sLapor, !st.lapor ? (st.laporGagal ? 'belum kebaca' : 'memuat…') : nSaksi ? '🙋 ' + nSaksi + ' minta saksi' : nLapor ? nLapor + ' nunggu ACC' : 'lupa tap, salah jam');
    tLapor.classList.toggle('tile-perlu', nSaksi > 0);
    rapikanKotak(grid);
  }

  function bukaTutup(mana){
    if (!st.aktif) return;
    st.buka = st.buka === mana ? null : mana;
    gambar();
    if (!st.buka) return;
    const adaSaksi = !kSaksi.classList.contains('hidden');
    const kartu = mana === 'izin' ? kIzin : (adaSaksi ? kSaksi : kLapor);
    // Belum punya apa-apa buat dilihat: langsung ke formnya, biar gak dua kali pencet.
    const isi = mana === 'izin' ? kIzin : kLapor;
    const form = isi.querySelector(mana === 'izin' ? '.izin-form' : '.lapor-form');
    if (form && form.classList.contains('hidden') && !isi.querySelector('.lembur-row') && !(mana === 'lapor' && adaSaksi)) form.classList.remove('hidden');
    try{ kartu.scrollIntoView({ behavior: 'smooth', block: 'start' }); }catch(_){}
  }

  kIzin.addEventListener('gg-ringkas', e => { st.izin = e.detail || {}; gambar(); });
  kSaksi.addEventListener('gg-ringkas', e => { st.saksi = e.detail || {}; gambar(); });
  kLapor.addEventListener('gg-ringkas', e => {
    const d = e.detail || {};
    if (d.gagal){ st.laporGagal = true; gambar(); return; }   // sinyal jelek: pakai keadaan terakhir yang diingat HP
    st.lapor = d; st.aktif = !!d.boleh; ingat(st.aktif);
    gambar();
  });
  tIzin.onclick = () => bukaTutup('izin');
  tLapor.onclick = () => bukaTutup('lapor');
  gambar();
  return { gambar, keadaan: () => ({ ...st }) };
}
