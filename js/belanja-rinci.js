// PR-CL156: rincian nota belanja staff yang dipotong gaji — dibuka dari baris
// "🛍 belanja Rp ... · N nota" di Payroll owner.
//
// Owner (31 Des 2026): "Nota untuk belanja ini ... kalau bisa sih bisa kebuka ya. Jadi detailnya
// apa. Jadi biar nggak salah gitu."
//
// Modul ini CUMA NAMPILIN. Gak ada angka gaji / nota / payroll yang diubah dari sini.
//   * Ringkasan per nota (tanggal, kode, barang, nominal) udah dipegang halaman Payroll, jadi
//     langsung tampil tanpa nunggu server.
//   * Rincian per barang (ukuran, jumlah, harga) diambil belakangan lewat `ambilRinci(kode[])`
//     (= RPC absensi.belanja_nota_rinci). Kalau itu gagal, ringkasannya tetap kebaca.
//   * Harga modal gak pernah ada di sini: server cuma ngirim harga yang dibayar staff.

const BULAN = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];
const HARI = ['Minggu', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu'];
const METODE = { cash: 'cash', transfer: 'transfer', potong_gaji: 'potong gaji' };

export function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
    return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c];
  });
}

export function rp(n) {
  const v = Math.round(Number(n) || 0);
  const s = String(Math.abs(v)).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return (v < 0 ? '-' : '') + 'Rp ' + s;
}

// 'YYYY-MM-DD' -> "Rabu, 2 Des 2026". Dihitung manual (bukan toLocaleString) biar sama di semua HP.
export function tanggalPanjang(t) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(t || ''));
  if (!m) return '';
  const y = +m[1], b = +m[2], d = +m[3];
  if (b < 1 || b > 12 || d < 1 || d > 31) return '';
  const hari = HARI[new Date(Date.UTC(y, b - 1, d)).getUTCDay()];
  return hari + ', ' + d + ' ' + BULAN[b - 1] + ' ' + y;
}

// Gabung ringkasan dari Payroll dengan rincian dari server (dicocokin lewat kode nota).
// rinci: null = belum datang / gagal; array = jawaban server.
export function gabungNota(nota, rinci) {
  const peta = {};
  (Array.isArray(rinci) ? rinci : []).forEach(function (x) { if (x && x.code) peta[String(x.code)] = x; });
  return (Array.isArray(nota) ? nota : []).map(function (n) {
    const kode = String((n && n.code) || '');
    const d = kode ? (peta[kode] || null) : null;
    const dipotong = Math.round(Number(n && n.jumlah) || 0);          // angka yang dipakai Payroll
    const diWms = d ? Math.round(Number(d.jumlah) || 0) : 0;
    const peringatan = [];
    if (d) {
      if (d.dihapus) peringatan.push('Nota ini sudah dihapus di WMS.');
      else if (d.status === 'batal') peringatan.push('Nota ini berstatus batal di WMS.');
      if (d.metode && d.metode !== 'potong_gaji') peringatan.push('Di WMS nota ini sekarang dicatat bayar ' + (METODE[d.metode] || d.metode) + ', bukan potong gaji.');
      if (dipotong > 0 && diWms !== dipotong) peringatan.push('Di WMS nominal nota ini sekarang ' + rp(diWms) + ', beda dari yang dipotong.');
    } else if (Array.isArray(rinci) && kode) {
      peringatan.push('Nota ini tidak ketemu di WMS. Cek di menu Belanja WMS.');
    }
    return {
      code: kode,
      tanggal: (d && d.tanggal) || (n && n.tanggal) || '',
      jam: (d && d.jam) || '',
      jumlah: dipotong > 0 ? dipotong : diWms,
      barang: (n && n.barang) || '',
      pic: (d && d.pic) || '',
      diskon: d ? Math.round(Number(d.diskon) || 0) : 0,
      ongkir: d ? Math.round(Number(d.ongkir) || 0) : 0,
      baris: (d && Array.isArray(d.baris)) ? d.baris : null,
      peringatan: peringatan
    };
  });
}

// status: 'memuat' | 'ada' | 'gagal'
export function htmlBelanjaRinci(opsi, rinci, status) {
  const o = opsi || {};
  const daftar = gabungNota(o.nota, status === 'ada' ? rinci : null);
  const jumlahNota = daftar.reduce(function (a, n) { return a + (n.jumlah || 0); }, 0);
  const total = Math.round(Number(o.total) || 0);
  let h = '';
  h += '<p class="muted small" style="margin:0 0 12px">'
     + esc(o.labelGaji ? 'Gaji ' + o.labelGaji + ' · ' : '') + daftar.length + ' nota · '
     + (o.lunas ? 'sudah dipotong di gaji ini' : 'belum dibayar, dipotong di gaji ini') + '</p>';
  if (!daftar.length) h += '<p class="muted">Tidak ada nota belanja.</p>';
  daftar.forEach(function (n, i) {
    const tgl = tanggalPanjang(n.tanggal);
    h += '<div class="blr-nota" style="border:1px solid var(--gg-border,#2a2a2a);border-radius:12px;padding:12px;margin-bottom:10px;background:var(--gg-bg,#0a0a0a)">';
    h += '<div style="display:flex;justify-content:space-between;align-items:baseline;gap:10px">'
       + '<b class="blr-tgl">' + esc(tgl || ('Nota ' + (i + 1))) + (n.jam ? ' <span class="muted" style="font-weight:400">· ' + esc(String(n.jam).replace(':', '.')) + '</span>' : '') + '</b>'
       + '<b class="blr-jml" style="white-space:nowrap">' + rp(n.jumlah) + '</b></div>';
    h += '<div class="muted blr-kode" style="font-size:11.5px;margin-top:2px;word-break:break-all">Nota ' + esc(n.code || '-') + (n.pic ? ' · dicatat ' + esc(n.pic) : '') + '</div>';
    if (n.baris && n.baris.length) {
      h += '<div class="blr-baris" style="margin-top:8px;border-top:1px dashed var(--gg-border,#2a2a2a);padding-top:8px">';
      n.baris.forEach(function (l) {
        const qty = Math.max(1, parseInt(l && l.qty, 10) || 1);
        const harga = Math.round(Number(l && l.harga) || 0);
        const tot = Math.round(Number(l && l.total) || 0) || harga * qty;
        h += '<div style="display:flex;justify-content:space-between;gap:10px;padding:3px 0;font-size:13.5px">'
           + '<span>' + esc((l && l.nama) || '-') + ((l && l.ukuran) ? ' <span class="muted">· ukuran ' + esc(l.ukuran) + '</span>' : '')
           + '<br><span class="muted" style="font-size:11.5px">' + qty + ' × ' + rp(harga) + ((l && l.level) ? ' · harga staff ' + esc(l.level) : '') + '</span></span>'
           + '<span style="white-space:nowrap">' + rp(tot) + '</span></div>';
      });
      if (n.diskon > 0) h += '<div style="display:flex;justify-content:space-between;gap:10px;padding:3px 0;font-size:13px"><span class="muted">Diskon nota</span><span style="white-space:nowrap">- ' + rp(n.diskon) + '</span></div>';
      if (n.ongkir > 0) h += '<div style="display:flex;justify-content:space-between;gap:10px;padding:3px 0;font-size:13px"><span class="muted">Ongkir</span><span style="white-space:nowrap">' + rp(n.ongkir) + '</span></div>';
      h += '</div>';
    } else {
      h += '<div class="blr-ringkas" style="margin-top:8px;font-size:13.5px">' + esc(n.barang || '-') + '</div>';
      if (status === 'memuat') h += '<div class="muted" style="font-size:11.5px;margin-top:2px">Memuat rincian barang…</div>';
    }
    n.peringatan.forEach(function (p) {
      h += '<div class="blr-warn" style="margin-top:8px;font-size:12.5px;color:#fcd34d">⚠ ' + esc(p) + '</div>';
    });
    h += '</div>';
  });
  if (status === 'gagal') h += '<p class="blr-gagal" style="font-size:12.5px;color:#fcd34d;margin:0 0 10px">⚠ Rincian per barang gagal dimuat. Yang tampil ringkasannya; tutup lalu buka lagi buat coba ulang.</p>';
  h += '<div class="blr-total" style="display:flex;justify-content:space-between;align-items:baseline;gap:10px;border-top:1px solid var(--gg-border-2,#3a3a3a);padding-top:10px;margin-top:4px">'
     + '<b>Total dipotong</b><b style="font-size:18px;color:#fca5a5;white-space:nowrap">' + rp(total) + '</b></div>';
  if (total > 0 && jumlahNota !== total) {
    h += '<div class="blr-warn blr-selisih" style="margin-top:6px;font-size:12.5px;color:#fcd34d">⚠ Jumlah nota di atas ' + rp(jumlahNota) + ', beda ' + rp(Math.abs(total - jumlahNota)) + ' dari total yang dipotong.</div>';
  }
  h += '<p class="muted" style="font-size:11.5px;margin:10px 0 0">Sumber: nota belanja staff di WMS. Di sini cuma lihat; mau ngubah, ubah notanya di WMS.</p>';
  return h;
}

function siapkanModal() {
  let m = document.getElementById('belanjaRinciModal');
  if (m) return m;
  m = document.createElement('div');
  m.id = 'belanjaRinciModal';
  m.className = 'modal hidden';
  m.style.zIndex = '120';   // di atas modal Bayar Gaji (z-index 100) kalau dibuka dari sana
  m.innerHTML = '<div class="modal-content card" role="dialog" aria-modal="true" aria-labelledby="belanjaRinciTitle" style="max-width:480px;width:94%;max-height:90vh;overflow-y:auto">'
    + '<div class="modal-head"><h3 id="belanjaRinciTitle">Belanja potong gaji</h3>'
    + '<button type="button" class="modal-close" id="btnBelanjaRinciClose" aria-label="Tutup">&times;</button></div>'
    + '<div id="belanjaRinciBody"></div></div>';
  document.body.appendChild(m);
  const tutup = function () { m.classList.add('hidden'); };
  m.addEventListener('click', function (e) { if (e.target === m) tutup(); });
  m.querySelector('#btnBelanjaRinciClose').addEventListener('click', tutup);
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && !m.classList.contains('hidden')) tutup(); });
  return m;
}

let _urutan = 0;
// opsi: { nama, labelGaji, lunas, total, nota:[{code,jumlah,tanggal,barang}], ambilRinci: async (kode[]) => array }
export async function bukaBelanjaRinci(opsi) {
  const o = opsi || {};
  const m = siapkanModal();
  const body = m.querySelector('#belanjaRinciBody');
  const judul = m.querySelector('#belanjaRinciTitle');
  judul.textContent = '🛍 Belanja potong gaji' + (o.nama ? ' — ' + o.nama : '');
  const kode = (Array.isArray(o.nota) ? o.nota : []).map(function (n) { return n && n.code; }).filter(Boolean).map(String);
  const bisaAmbil = typeof o.ambilRinci === 'function' && kode.length > 0;
  body.innerHTML = htmlBelanjaRinci(o, null, bisaAmbil ? 'memuat' : 'gagal');
  m.classList.remove('hidden');
  if (!bisaAmbil) return 'gagal';
  const giliran = ++_urutan;   // kalau keburu dibuka buat orang lain, jawaban lama dibuang
  let rinci = null, status = 'gagal';
  try {
    const r = await o.ambilRinci(kode);
    if (Array.isArray(r)) { rinci = r; status = 'ada'; }
  } catch (e) {
    try { console.warn('belanja_nota_rinci gagal:', e); } catch (_) {}
  }
  if (giliran !== _urutan) return 'basi';
  body.innerHTML = htmlBelanjaRinci(o, rinci, status);
  return status;
}
