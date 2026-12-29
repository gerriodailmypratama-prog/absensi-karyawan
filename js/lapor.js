// ============================================================================
// PR-CL153: Lapor Masalah Absen (gantinya grup WhatsApp "Absen Problem").
// Owner, 29 Des 2026: staff yang kelupaan "bisa nge-report secara direct di aplikasi absensi ...
// detailnya apa, masalahnya apa, jamnya apa", lalu "dengan ACC gua ... bisa langsung dipasang
// perbaikannya".
//
// Dipakai dua halaman:
//   * karyawan.html — kartu "Lapor Masalah Absen" (lapor + status laporan sendiri). Cuma nongol
//                     kalau owner udah nyalain saklarnya (lapor_info().boleh).
//   * owner.html    — antrian ACC di Beranda: tiap laporan + catatan absen hari itu + usulan
//                     koreksi dari database. ACC = koreksinya langsung dipasang.
// Semua aturan (siapa boleh lapor, cuma owner yang ACC, usulan dihitung dari data terakhir,
// nilai asli disimpan) dijaga di database (supabase/absensi/0032); tampilan di sini cerminannya.
// ============================================================================
import { sb } from './supabase-config.js';

const esc = s => String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const tgl = d => new Date(String(d).slice(0, 10) + 'T12:00:00+07:00').toLocaleDateString('id-ID', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'Asia/Jakarta' });
const tambahHari = (iso, n) => new Date(Date.parse(iso + 'T00:00:00Z') + n * 86400000).toISOString().slice(0, 10);
const jamTitik = j => j ? String(j).slice(0, 5).replace(':', '.') : '';
function pesanError(e){ return (e && (e.message || e.details)) || String(e); }
function baca(fn, args){
  let q = sb.rpc(fn, args || {}, { get: true });
  try{ if (typeof AbortSignal !== 'undefined' && AbortSignal.timeout) q = q.abortSignal(AbortSignal.timeout(15000)); }catch(_){}
  return q;
}
// "23.18" / "23:18" / "2318" / "7.5" -> "23:18"; selain itu null.
export function bacaJam(teks){
  const t = String(teks == null ? '' : teks).trim().replace(/[.,\s]/g, ':');
  let m = /^(\d{1,2}):(\d{1,2})$/.exec(t);
  if (!m){ const r = /^(\d{1,2})(\d{2})$/.exec(t); if (r) m = r; }
  if (!m) return null;
  const j = Number(m[1]), mn = Number(m[2]);
  if (!(j >= 0 && j <= 23 && mn >= 0 && mn <= 59)) return null;
  return String(j).padStart(2, '0') + ':' + String(mn).padStart(2, '0');
}

export const JENIS_LAPOR = {
  lupa_clock_in:          { label: '🟢 Lupa / telat tap Masuk',       jam: 'Jam masuk yang bener',                                       wajib: true },
  lupa_clock_out:         { label: '🔴 Lupa / salah tap Pulang',      jam: 'Jam pulang yang bener',                                      wajib: true },
  lupa_selesai_istirahat: { label: '☕ Lupa tap Selesai Istirahat',   jam: 'Jam selesai istirahat (kosongin kalau istirahatnya 1 jam)',  wajib: false },
  lembur:                 { label: '🌙 Lembur belum kecatat',         jam: 'Lembur sampai jam',                                          wajib: true },
  lainnya:                { label: '📝 Lainnya',                      jam: 'Jam kejadian (kalau ada)',                                   wajib: false }
};
const labelJenis = j => (JENIS_LAPOR[j] && JENIS_LAPOR[j].label) || j;
const TIPE_HARI = { clock_in: 'Masuk', clock_out: 'Pulang', break_in: 'Istirahat', break_out: 'Selesai istirahat',
  overtime_in: 'Mulai lembur', overtime_out: 'Selesai lembur', pause_in: 'Jeda', pause_out: 'Selesai jeda' };

const warna = (w, isi) => '<span style="color:var(--gg-' + w + '-t)">' + isi + '</span>';
function statusHtml(r){
  if (r.status === 'menunggu') return warna('warning', '📨 diterima, nunggu ACC owner');
  if (r.status === 'disetujui') return warna('success', r.cara === 'manual' ? '✅ disetujui, dibenerin manual' : '✅ disetujui, absennya udah dikoreksi');
  if (r.status === 'ditolak') return warna('danger', '❌ ditolak');
  if (r.status === 'dibatalkan') return '<span class="muted">dibatalin</span>';
  return esc(r.status);
}
function barisJudul(r, nama){
  return (nama ? '<b>' + esc(nama) + '</b> &middot; ' : '') + '<b>' + esc(tgl(r.tanggal)) + '</b> &middot; ' + esc(labelJenis(r.jenis))
    + (r.jam ? ' &middot; jam ' + esc(jamTitik(r.jam)) : (r.jenis === 'lupa_selesai_istirahat' ? ' &middot; istirahat 1 jam' : ''));
}

// Form lapor. opsi.karyawan = daftar {id, nama} (owner ngisi atas nama orang); opsi.hari = tanggal kerja hari ini.
function formHtml(opsi){
  const hari = opsi.hari;
  return '<div class="lapor-form hidden" style="margin-top:8px">'
    + '<div class="lembur-sub">' + esc(opsi.pengantar) + '</div>'
    + (opsi.karyawan ? '<label class="lembur-sub" style="display:block;margin-top:6px">Karyawan<select class="lapor-karyawan"><option value="">Pilih karyawan</option>'
        + opsi.karyawan.map(k => '<option value="' + esc(k.id) + '">' + esc(k.nama) + '</option>').join('') + '</select></label>' : '')
    + '<label class="lembur-sub" style="display:block;margin-top:6px">Tanggal kerja<input type="date" class="lapor-tgl" value="' + hari + '" min="' + tambahHari(hari, -35) + '" max="' + hari + '"></label>'
    + '<label class="lembur-sub" style="display:block;margin-top:6px">Masalahnya<select class="lapor-jenis">'
    + Object.entries(JENIS_LAPOR).map(([k, v]) => '<option value="' + k + '">' + esc(v.label) + '</option>').join('')
    + '</select></label>'
    + '<label class="lembur-sub" style="display:block;margin-top:6px"><span class="lapor-jam-label"></span><input type="time" class="lapor-jam"></label>'
    + '<div class="lembur-sub lapor-jam-ket" style="margin-top:2px"></div>'
    + '<label class="lembur-sub" style="display:block;margin-top:6px"><span class="lapor-cat-label"></span><textarea class="lapor-catatan" rows="2" maxlength="300" placeholder="Contoh: lupa klik selesai istirahat, istirahat cuma 1 jam"></textarea></label>'
    + '<div class="lembur-aksi" style="margin-top:8px"><button class="btn btn-sm btn-primary lapor-kirim">Kirim</button>'
    + '<button class="btn btn-sm btn-ghost lapor-tutup">Batal</button></div></div>';
}
function pasangForm(box, opsi){
  const form = box.querySelector('.lapor-form');
  if (!form) return;
  box.querySelector('.lapor-buka').onclick = () => form.classList.toggle('hidden');
  form.querySelector('.lapor-tutup').onclick = () => form.classList.add('hidden');
  const selJenis = form.querySelector('.lapor-jenis');
  const sesuaikan = () => {
    const j = JENIS_LAPOR[selJenis.value];
    form.querySelector('.lapor-jam-label').textContent = j.jam + (j.wajib ? ' (wajib)' : '');
    form.querySelector('.lapor-jam-ket').textContent = 'Jam lewat tengah malam (sebelum 04.00) tetap dihitung hari kerja yang sama.';
    form.querySelector('.lapor-cat-label').textContent = selJenis.value === 'lainnya' ? 'Ceritain masalahnya (wajib)' : 'Catatan (opsional)';
  };
  selJenis.onchange = sesuaikan;
  sesuaikan();
  form.querySelector('.lapor-kirim').onclick = async (ev) => {
    const b = ev.currentTarget;
    const jenis = selJenis.value;
    const tanggal = form.querySelector('.lapor-tgl').value;
    const jam = form.querySelector('.lapor-jam').value || null;
    const catatan = form.querySelector('.lapor-catatan').value.trim();
    const selK = form.querySelector('.lapor-karyawan');
    if (selK && !selK.value){ alert('Pilih karyawannya dulu.'); return; }
    if (!tanggal){ alert('Pilih tanggal kerjanya.'); return; }
    if (JENIS_LAPOR[jenis].wajib && !jam){ alert('Jamnya wajib diisi.'); return; }
    if (jenis === 'lainnya' && !catatan){ alert('Ceritain masalahnya di catatan.'); return; }
    b.disabled = true;
    try{
      const args = { p_tanggal: tanggal, p_jenis: jenis, p_jam: jam, p_catatan: catatan || null };
      if (selK) args.p_karyawan = selK.value;
      const { error } = await sb.rpc('lapor_ajukan', args);
      if (error) throw error;
      alert(selK ? 'Laporan masuk ke antrian di bawah.' : 'Laporan terkirim. Nanti dicek dan di-ACC owner, statusnya kelihatan di sini.');
    }catch(e){ alert('Gagal kirim laporan: ' + pesanError(e)); b.disabled = false; return; }
    opsi.sesudah();
  };
}

// ------------------------------------------------------------- kartu karyawan
export async function renderLaporSaya(box){
  if (!box) return;
  let info = null, rows = [];
  try{
    const r1 = await baca('lapor_info');
    if (r1.error) throw r1.error;
    info = r1.data || {};
    if (!info.boleh){ box.classList.add('hidden'); box.innerHTML = ''; return; }   // saklar tim masih mati
    const r2 = await baca('lapor_saya');
    if (r2.error) throw r2.error;
    rows = r2.data || [];
  }catch(e){ console.warn('lapor masalah:', e); box.classList.add('hidden'); return; }
  box.innerHTML = '<div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap">'
    + '<div class="lembur-head" style="margin:0">🛠 Lapor Masalah Absen</div>'
    + '<button class="btn btn-sm btn-ghost lapor-buka" style="margin-top:0">Lapor</button></div>'
    + formHtml({ hari: info.hari, pengantar: 'Lupa tap, salah jam, atau lembur belum kecatat? Lapor di sini. Absennya baru dikoreksi sesudah di-ACC owner.' })
    + rows.map(r => '<div class="lembur-row" style="display:flex;gap:8px;align-items:flex-start;flex-wrap:wrap">'
        + '<div class="lembur-info">' + barisJudul(r)
        + (r.catatan ? '<br><i>&ldquo;' + esc(r.catatan) + '&rdquo;</i>' : '')
        + '<br>' + statusHtml(r)
        + (r.status === 'disetujui' && r.ringkas ? '<br>' + esc(r.ringkas) : '')
        + (r.catatan_putus ? '<br>Catatan owner: ' + esc(r.catatan_putus) : '') + '</div>'
        + (r.status === 'menunggu' ? '<div class="lembur-aksi"><button class="btn btn-sm btn-ghost lapor-batal" data-id="' + esc(r.id) + '">Batalin</button></div>' : '')
        + '</div>').join('');
  box.classList.remove('hidden');
  pasangForm(box, { sesudah: () => renderLaporSaya(box) });
  box.querySelectorAll('.lapor-batal').forEach(b => {
    b.onclick = async () => {
      if (!confirm('Batalin laporan ini?')) return;
      b.disabled = true;
      try{
        const { error } = await sb.rpc('lapor_batal_saya', { p_id: b.dataset.id });
        if (error) throw error;
      }catch(e){ alert('Gagal: ' + pesanError(e)); }
      renderLaporSaya(box);
    };
  });
}

// ------------------------------------------------------------- antrian owner
// Jam pengganti dari owner per laporan (belum disimpan ke mana-mana sampai ACC): id -> { jam, usulan }.
const jamGanti = new Map();

function hariHtml(u){
  const ev = (u && u.hari) || [];
  if (!ev.length) return 'gak ada catatan absen di tanggal itu';
  return ev.map(e => esc(TIPE_HARI[e.tipe] || e.tipe) + ' ' + esc(e.jam) + (e.lembur_manual != null ? ' (lembur manual ' + esc(e.lembur_manual) + ' mnt)' : '')).join(' &middot; ');
}
function usulanHtml(u){
  if (!u) return '';
  const ingat = (u.peringatan || []).map(p => '<br>' + warna('warning', '⚠ ' + esc(p))).join('');
  if (u.bisa) return '<br>Usulan koreksi: <b>' + esc(u.ringkas) + '</b>' + ingat;
  return '<br>' + warna('warning', 'Gak ada koreksi otomatis: ' + esc(u.alasan || '-')) + ingat;
}

export async function renderAntrianLapor(box, opsi = {}){
  if (!box) return;
  let info = null, rows = [];
  try{
    const r1 = await baca('lapor_info');
    if (r1.error) throw r1.error;
    info = r1.data || {};
    if (!info.owner){ box.classList.add('hidden'); box.innerHTML = ''; return; }
    const r2 = await baca('lapor_antrian');
    if (r2.error) throw r2.error;
    rows = r2.data || [];
  }catch(e){ console.warn('antrian lapor masalah:', e); box.classList.add('hidden'); return; }
  // Lagi ngisi form: jangan ditimpa refresh otomatis Beranda (tiap 60 detik).
  if (!opsi.paksa && box.querySelector('.lapor-form:not(.hidden)')) return;
  const nunggu = rows.filter(r => r.status === 'menunggu');
  for (const id of [...jamGanti.keys()]) if (!nunggu.some(r => r.id === id)) jamGanti.delete(id);

  box.innerHTML = '<div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap">'
    + '<div class="lembur-head" style="margin:0">🛠 Lapor Masalah Absen: <b>' + nunggu.length + '</b> nunggu ACC</div>'
    + '<button class="btn btn-sm btn-ghost lapor-buka" style="margin-top:0">Isi laporan</button></div>'
    + '<div class="lembur-sub" style="margin-top:4px">Tombol lapor di aplikasi tim: '
    + (info.dibuka ? warna('success', '<b>NYALA</b>') + ', semua karyawan bisa lapor. ' : '<b>MATI</b>, tim belum lihat apa-apa. ')
    + '<a href="#" class="lapor-saklar" style="color:var(--gg-primary)">' + (info.dibuka ? 'Matiin' : 'Nyalain buat tim') + '</a></div>'
    + formHtml({ hari: info.hari, karyawan: info.karyawan || [], pengantar: 'Isi atas nama karyawan: buat nyoba dulu, atau buat laporan yang masuknya lewat WhatsApp. Masuk ke antrian di bawah, gak ada yang berubah sebelum lu ACC.' })
    + (rows.length ? '' : '<div class="lembur-sub" style="margin-top:6px">Belum ada laporan.</div>')
    + rows.map(r => {
        const ganti = jamGanti.get(r.id);
        const u = r.status === 'menunggu' ? (ganti ? ganti.usulan : r.usulan) : null;
        let h = '<div class="lembur-row lembur-antri" style="display:flex;gap:8px;align-items:flex-start;flex-wrap:wrap">'
          + '<div class="lembur-info">' + barisJudul(r, r.karyawan)
          + (r.pelapor ? ' <span class="muted">&middot; diisi ' + esc(r.pelapor) + '</span>' : '')
          + (r.catatan ? '<br><i>&ldquo;' + esc(r.catatan) + '&rdquo;</i>' : '');
        if (r.status === 'menunggu'){
          h += '<br>Absen hari itu: ' + hariHtml(u)
            + (ganti ? '<br>' + warna('warning', 'Jam lu ganti jadi <b>' + esc(jamTitik(ganti.jam)) + '</b>') + ' <a href="#" class="lapor-jam-balik" data-id="' + esc(r.id) + '" style="color:var(--gg-primary)">pakai jam laporan lagi</a>' : '')
            + usulanHtml(u) + '</div>'
            + '<div class="lembur-aksi">'
            + (u && u.bisa ? '<button class="btn btn-sm btn-success lapor-acc" data-id="' + esc(r.id) + '">ACC koreksi</button>' : '')
            + (r.jenis !== 'lainnya' ? '<button class="btn btn-sm btn-ghost lapor-ganti" data-id="' + esc(r.id) + '">Ganti jam</button>' : '')
            + '<button class="btn btn-sm btn-ghost lapor-manual" data-id="' + esc(r.id) + '">Tandai beres</button>'
            + '<button class="btn btn-sm btn-ghost lapor-tolak" data-id="' + esc(r.id) + '">Tolak</button></div>';
        } else {
          h += '<br>' + statusHtml(r) + (r.penyetuju ? ' oleh <b>' + esc(r.penyetuju) + '</b>' : '')
            + (r.status === 'disetujui' && r.ringkas ? '<br>' + esc(r.ringkas) : '')
            + (r.catatan_putus ? '<br>Catatan: ' + esc(r.catatan_putus) : '') + '</div>';
        }
        return h + '</div>';
      }).join('');
  box.classList.remove('hidden');
  const ulang = () => renderAntrianLapor(box, { paksa: true });
  const cari = id => rows.find(r => r.id === id);
  pasangForm(box, { sesudah: () => { const f = box.querySelector('.lapor-form'); if (f) f.classList.add('hidden'); ulang(); } });

  box.querySelector('.lapor-saklar').onclick = async (ev) => {
    ev.preventDefault();
    const buka = !info.dibuka;
    if (!confirm(buka
      ? 'Nyalain tombol Lapor Masalah Absen buat semua karyawan?\n\nKartunya langsung nongol di aplikasi mereka dan mereka bisa lapor. Koreksi tetap nunggu ACC lu.'
      : 'Matiin tombol Lapor Masalah Absen buat tim?\n\nKartunya hilang dari aplikasi mereka. Laporan yang udah masuk tetap ada di sini.')) return;
    try{
      const { error } = await sb.rpc('lapor_buka_tim', { p_buka: buka });
      if (error) throw error;
    }catch(e){ alert('Gagal: ' + pesanError(e)); }
    ulang();
  };
  const putus = async (b, aksi, catatan) => {
    const r = cari(b.dataset.id);
    const ganti = jamGanti.get(r.id);
    const u = ganti ? ganti.usulan : r.usulan;
    b.disabled = true;
    try{
      const { data, error } = await sb.rpc('lapor_putus', {
        p_id: r.id, p_aksi: aksi, p_catatan: catatan || null,
        p_sidik: aksi === 'acc' ? (u && u.sidik) : null,
        p_jam: aksi === 'acc' && ganti ? ganti.jam : null
      });
      if (error) throw error;
      jamGanti.delete(r.id);
      if (aksi === 'acc') alert('Koreksi dipasang buat ' + r.karyawan + ':\n' + ((data && data.ringkas) || '') + '\n\nKalau Payroll periode itu lagi kebuka, pencet Hitung Ulang biar angkanya ikut.');
    }catch(e){ alert('Gagal: ' + pesanError(e)); }
    ulang();
  };
  box.querySelectorAll('.lapor-acc').forEach(b => { b.onclick = () => {
    const r = cari(b.dataset.id); const ganti = jamGanti.get(r.id); const u = ganti ? ganti.usulan : r.usulan;
    if (!confirm('ACC koreksi absen ' + r.karyawan + ', ' + tgl(r.tanggal) + '?\n\n' + u.ringkas
      + ((u.peringatan || []).length ? '\n\nPerhatiin: ' + u.peringatan.join(' ') : '')
      + '\n\nData absennya langsung diubah. Jam aslinya tetap disimpan.')) return;
    putus(b, 'acc', null);
  }; });
  box.querySelectorAll('.lapor-tolak').forEach(b => { b.onclick = () => {
    const r = cari(b.dataset.id);
    const c = prompt('Tolak laporan ' + r.karyawan + ', ' + tgl(r.tanggal) + '. Absennya gak diubah.\nCatatan buat dia (opsional):', '');
    if (c === null) return;
    putus(b, 'tolak', c);
  }; });
  box.querySelectorAll('.lapor-manual').forEach(b => { b.onclick = () => {
    const r = cari(b.dataset.id);
    const c = prompt('Tandai beres laporan ' + r.karyawan + ', ' + tgl(r.tanggal) + ' TANPA koreksi otomatis.\nDipakai kalau lu benerin sendiri di Kehadiran, atau gak ada yang perlu diubah.\nCatatan buat dia (opsional):', '');
    if (c === null) return;
    putus(b, 'manual', c);
  }; });
  box.querySelectorAll('.lapor-ganti').forEach(b => { b.onclick = async () => {
    const r = cari(b.dataset.id);
    const lama = jamGanti.get(r.id);
    const isi = prompt('Jam yang bener buat laporan ' + r.karyawan + ', ' + tgl(r.tanggal) + ' (contoh 21.30):', jamTitik(lama ? lama.jam : r.jam));
    if (isi === null) return;
    const jam = bacaJam(isi);
    if (!jam){ alert('Format jamnya JJ.MM, contoh 21.30.'); return; }
    b.disabled = true;
    try{
      const { data, error } = await baca('lapor_usulan', { p_id: r.id, p_jam: jam });
      if (error) throw error;
      jamGanti.set(r.id, { jam, usulan: data });
    }catch(e){ alert('Gagal ngitung ulang usulan: ' + pesanError(e)); }
    ulang();
  }; });
  box.querySelectorAll('.lapor-jam-balik').forEach(a => { a.onclick = (ev) => { ev.preventDefault(); jamGanti.delete(a.dataset.id); ulang(); }; });
}
