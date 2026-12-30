// ============================================================================
// PR-CL153: Lapor Masalah Absen (gantinya grup WhatsApp "Absen Problem").
// Owner, 29 Des 2026: staff yang kelupaan "bisa nge-report secara direct di aplikasi absensi ...
// detailnya apa, masalahnya apa, jamnya apa", lalu "dengan ACC gua ... bisa langsung dipasang
// perbaikannya".
//
// 30 Des 2026 (owner, sesudah lihat contoh): form per masalah ("bukan free text ... ada jam-jam yang
// diisi juga sama mereka secara detail"), "wajib ada saksi", plus "bukti kerja". Saksi jawab bener /
// gak bener di aplikasinya (kartu "Diminta jadi saksi"); yang ACC tetap owner.
//
// PR-CL158 (owner, 31 Des 2026): "saksinya kalau misalnya ada 2 orang ... langsung ACC dan langsung
// edit aja ... by system", "buat yang nggak ada saksi atau saksinya 1 ... butuh ACC gua", "kalau foto
// wajib lah tetap", dan pelapor "dapat notif gitu kalau disetujui". Jadi: saksi 0 / 1 / 2 orang; dua
// saksi yang dua-duanya bilang bener = dikoreksi sistem (database yang mutusin, lihat 0035); owner
// lihat tiap koreksi otomatis di antriannya; pelapor dapet kartu kabar begitu laporannya diputus.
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

// PR-CL157: tiap kartu selesai digambar, kabarin ringkasannya (dipakai kotak Lapor Masalah di js/enam-kotak.js).
const kabari = (box, detail) => { try{ box.dispatchEvent(new CustomEvent('gg-ringkas', { detail })); }catch(_){} };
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

// Tiap jenis punya kolom jam sendiri (bukan ketikan bebas). 'jam' = jam yang bener / jam SELESAI,
// 'mulai' = jam MULAI (istirahat, lembur). Elemen ke-3 true = boleh kosong.
export const JENIS_LAPOR = {
  lupa_clock_in:          { label: '🟢 Lupa / gak bisa tap Masuk', kolom: [['jam', 'Jam masuk yang bener']] },
  lupa_clock_out:         { label: '🔴 Lupa / salah tap Pulang',   kolom: [['jam', 'Jam pulang yang bener']] },
  lupa_selesai_istirahat: { label: '☕ Istirahat salah kecatat',    kolom: [['mulai', 'Mulai istirahat jam'], ['jam', 'Selesai istirahat jam']] },
  lembur:                 { label: '🌙 Lembur belum kecatat',      kolom: [['mulai', 'Lembur dari jam'], ['jam', 'Lembur sampai jam']], kerja: true },
  lainnya:                { label: '📝 Lainnya',                   kolom: [['jam', 'Jam kejadian', true]], cerita: true }
};
const labelJenis = j => (JENIS_LAPOR[j] && JENIS_LAPOR[j].label) || j;
const TIPE_HARI = { clock_in: 'Masuk', clock_out: 'Pulang', break_in: 'Istirahat', break_out: 'Selesai istirahat',
  overtime_in: 'Mulai lembur', overtime_out: 'Selesai lembur', pause_in: 'Jeda', pause_out: 'Selesai jeda' };
const EMBER_BUKTI = 'absensi-bukti';
const MAKS_FOTO = 3;

const warna = (w, isi) => '<span style="color:var(--gg-' + w + '-t)">' + isi + '</span>';
function statusHtml(r){
  if (r.status === 'menunggu') return warna('warning', r.saksi && r.saksi2 && !(r.saksi_jawab === 'salah' || r.saksi2_jawab === 'salah') && !(r.saksi_jawab === 'bener' && r.saksi2_jawab === 'bener')
    ? '📨 diterima, nunggu 2 saksi kamu jawab' : '📨 diterima, nunggu ACC owner');
  if (r.status === 'disetujui') return warna('success', r.otomatis ? '✅ disetujui sistem (2 saksi bilang bener), absennya udah dikoreksi'
    : r.cara === 'manual' ? '✅ disetujui, dibenerin manual' : '✅ disetujui, absennya udah dikoreksi');
  if (r.status === 'ditolak') return warna('danger', '❌ ditolak');
  if (r.status === 'dibatalkan') return '<span class="muted">dibatalin</span>';
  return esc(r.status);
}
function ringkasJam(r){
  const j = jamTitik(r.jam), m = jamTitik(r.jam_mulai);
  if (r.jenis === 'lupa_clock_in') return j ? 'masuk jam ' + j : '';
  if (r.jenis === 'lupa_clock_out') return j ? 'pulang jam ' + j : '';
  if (r.jenis === 'lupa_selesai_istirahat') return m && j ? 'istirahat ' + m + ' sampai ' + j : (j ? 'selesai istirahat jam ' + j : 'istirahat 1 jam');
  if (r.jenis === 'lembur') return m && j ? 'lembur ' + m + ' sampai ' + j : (j ? 'lembur sampai jam ' + j : '');
  return j ? 'jam ' + j : '';
}
function tagJawab(j){
  if (j === 'bener') return '<span class="lapor-tag ok">✅ saksi bilang bener</span>';
  if (j === 'salah') return '<span class="lapor-tag no">❌ saksi bilang gak bener</span>';
  return '<span class="lapor-tag tunggu">⏳ saksi belum jawab</span>';
}
function tagSaksi(r){ return r.saksi ? tagJawab(r.saksi_jawab) : ''; }
function fotoHtml(r){
  const b = Array.isArray(r.bukti) ? r.bukti : [];
  if (!b.length) return '';
  return '<div class="lapor-foto">' + b.map(p => '<img alt="bukti kerja" data-bukti="' + esc(p) + '">').join('') + '</div>';
}
// Isi satu laporan (dipakai kartu pelapor, kartu saksi, antrian owner).
function isiLaporan(r, nama){
  const jam = ringkasJam(r);
  return (nama ? '<b>' + esc(nama) + '</b> &middot; ' : '') + '<b>' + esc(tgl(r.tanggal)) + '</b> &middot; ' + esc(labelJenis(r.jenis))
    + (jam ? '<br>Jam: <b>' + esc(jam) + '</b>' : '')
    + (r.kerja ? '<br>Kerjaan lemburnya: ' + esc(r.kerja) : '')
    + (r.catatan ? '<br><i>&ldquo;' + esc(r.catatan) + '&rdquo;</i>' : '');
}
const saksiHtml = r => (r.saksi ? '<br>Saksi' + (r.saksi2 ? ' 1' : '') + ': <b>' + esc(r.saksi) + '</b> ' + tagJawab(r.saksi_jawab) : '')
  + (r.saksi2 ? '<br>Saksi 2: <b>' + esc(r.saksi2) + '</b> ' + tagJawab(r.saksi2_jawab) : '')
  + (!r.saksi && !r.saksi2 && r.status === 'menunggu' ? '<br><span class="muted">Tanpa saksi</span>' : '');

// Foto bukti ada di ember privat: minta link sementara sekali buat semua foto di dalam kotak.
async function tampilkanBukti(box){
  const img = [...box.querySelectorAll('img[data-bukti]')];
  if (!img.length) return;
  const paths = [...new Set(img.map(i => i.dataset.bukti))];
  try{
    const { data, error } = await sb.storage.from(EMBER_BUKTI).createSignedUrls(paths, 60 * 60);
    if (error) throw error;
    const peta = {};
    (data || []).forEach(d => { if (d && d.signedUrl) peta[d.path] = d.signedUrl; });
    img.forEach(i => { const u = peta[i.dataset.bukti]; if (u){ i.src = u; i.onclick = () => lihatFoto(u); } });
  }catch(e){ console.warn('foto bukti:', e); }
}
function lihatFoto(src){
  const t = document.createElement('div');
  t.className = 'lapor-tirai';
  t.innerHTML = '<img alt="bukti kerja">';
  t.firstChild.src = src;
  t.onclick = () => t.remove();
  document.body.appendChild(t);
}
// Foto dikecilin dulu (sisi terpanjang 1280px, JPEG) biar upload dari HP gak lama. Gagal ngecilin = pakai aslinya.
async function kecilkanFoto(file){
  try{
    const bmp = await createImageBitmap(file);
    const skala = Math.min(1, 1280 / Math.max(bmp.width, bmp.height));
    const cv = document.createElement('canvas');
    cv.width = Math.round(bmp.width * skala); cv.height = Math.round(bmp.height * skala);
    cv.getContext('2d').drawImage(bmp, 0, 0, cv.width, cv.height);
    const blob = await new Promise(r => cv.toBlob(r, 'image/jpeg', 0.72));
    if (blob && blob.size) return blob;
  }catch(_){}
  return file;
}
function idAcak(){
  if (typeof crypto !== 'undefined' && crypto.randomUUID) return crypto.randomUUID();
  return 'xxxxxxxx-xxxx-4xxx-8xxx-xxxxxxxxxxxx'.replace(/x/g, () => Math.floor(Math.random() * 16).toString(16));
}
const urlLokal = b => { try{ return URL.createObjectURL(b); }catch(_){ return ''; } };

// Form lapor. opsi.owner = owner ngisi atas nama orang (saksi & bukti boleh kosong), opsi.karyawan = daftar
// {id, nama} buat pilihan "Karyawan" (owner), opsi.tim = pilihan saksi, opsi.saya = id karyawan yang ngisi.
function formHtml(opsi){
  const hari = opsi.hari;
  const pilihanSaksi = (opsi.tim || []).map(k => '<option value="' + esc(k.id) + '">' + esc(k.nama) + '</option>').join('');
  return '<div class="lapor-form hidden" style="margin-top:8px">'
    + '<div class="lembur-sub">' + esc(opsi.pengantar) + '</div>'
    + (opsi.owner ? '<label class="lapor-f"><b>Karyawan</b> <span class="lapor-wajib">wajib</span><select class="lapor-karyawan"><option value="">Pilih karyawan</option>'
        + (opsi.karyawan || []).map(k => '<option value="' + esc(k.id) + '">' + esc(k.nama) + '</option>').join('') + '</select></label>' : '')
    + '<label class="lapor-f"><b>Tanggal kerja</b> <span class="lapor-wajib">wajib</span><input type="date" class="lapor-tgl" value="' + hari + '" min="' + tambahHari(hari, -35) + '" max="' + hari + '"></label>'
    + '<div class="lapor-f"><b>Masalahnya apa?</b> <span class="lapor-wajib">wajib</span></div><div class="lapor-pilih">'
    + Object.entries(JENIS_LAPOR).map(([k, v]) => '<button type="button" class="lapor-jenis" data-jenis="' + k + '">' + esc(v.label) + '</button>').join('')
    + '</div><div class="lapor-kolom"></div>'
    + '<div class="lapor-ket">Jam lewat tengah malam (sebelum 04.00) tetap dihitung hari kerja yang sama.</div>'
    + '<div class="lapor-dua"><label class="lapor-f"><b>Saksi 1</b> <span class="muted">kalau ada</span><select class="lapor-saksi"><option value="">Pilih orang yang lihat sendiri</option>'
    + pilihanSaksi + '</select></label>'
    + '<label class="lapor-f"><b>Saksi 2</b> <span class="muted">kalau ada</span><select class="lapor-saksi2"><option value="">Pilih orang kedua</option>'
    + pilihanSaksi + '</select></label></div>'
    + '<div class="lapor-ket"><b>2 saksi yang dua-duanya bilang bener = absennya langsung dikoreksi</b>, gak nunggu owner. Tanpa saksi atau cuma 1 saksi = nunggu ACC owner. Saksi diminta jawab bener atau gak di aplikasinya.</div>'
    + '<label class="lapor-f"><b>Bukti kerja</b> ' + (opsi.owner ? '<span class="muted">kalau ada, maksimal 3 foto</span>' : '<span class="lapor-wajib">wajib, 1 sampai 3 foto</span>')
    + '<input type="file" class="lapor-file" accept="image/*" multiple></label>'
    + '<div class="lapor-ket">Screenshot layar absen, foto kerjaan, atau chat kerja di jam itu.</div>'
    + '<div class="lapor-foto lapor-pratinjau"></div>'
    + '<label class="lapor-f"><b class="lapor-cat-label"></b> <span class="lapor-cat-wajib"></span><textarea class="lapor-catatan" rows="2" maxlength="300" placeholder="Contoh: lupa klik selesai istirahat"></textarea></label>'
    + '<div class="lapor-salah hidden"></div>'
    + '<div class="lembur-aksi" style="margin-top:10px"><button class="btn btn-sm btn-primary lapor-kirim">Kirim laporan</button>'
    + '<button class="btn btn-sm btn-ghost lapor-tutup">Batal</button></div></div>';
}
function pasangForm(box, opsi){
  const form = box.querySelector('.lapor-form');
  if (!form) return;
  const q = s => form.querySelector(s);
  let jenis = 'lupa_clock_in';
  const foto = [];   // { blob, url }
  const salah = teks => { const el = q('.lapor-salah'); el.textContent = teks || ''; el.classList.toggle('hidden', !teks); };
  box.querySelector('.lapor-buka').onclick = () => form.classList.toggle('hidden');
  q('.lapor-tutup').onclick = () => form.classList.add('hidden');

  const gambarKolom = () => {
    const j = JENIS_LAPOR[jenis];
    form.querySelectorAll('.lapor-jenis').forEach(b => b.classList.toggle('aktif', b.dataset.jenis === jenis));
    q('.lapor-kolom').className = 'lapor-kolom' + (j.kolom.length > 1 ? ' lapor-dua' : '');
    q('.lapor-kolom').innerHTML = j.kolom.map(c => '<label class="lapor-f"><b>' + esc(c[1]) + '</b> '
        + (c[2] || (opsi.owner && c[0] === 'mulai') ? '<span class="muted">kalau ada</span>' : '<span class="lapor-wajib">wajib</span>')
        + '<input type="time" class="lapor-jam-' + c[0] + '"></label>').join('')
      + (j.kerja ? '<label class="lapor-f" style="grid-column:1/-1"><b>Kerjaan lemburnya apa?</b> '
        + (opsi.owner ? '<span class="muted">kalau ada</span>' : '<span class="lapor-wajib">wajib</span>')
        + '<input type="text" class="lapor-kerja" maxlength="120" placeholder="Contoh: packing pesanan live malam"></label>' : '');
    q('.lapor-cat-label').textContent = j.cerita ? 'Ceritain masalahnya' : 'Catatan';
    q('.lapor-cat-wajib').outerHTML = j.cerita ? '<span class="lapor-cat-wajib lapor-wajib">wajib</span>' : '<span class="lapor-cat-wajib muted">opsional</span>';
    salah('');
  };
  form.querySelectorAll('.lapor-jenis').forEach(b => { b.onclick = () => { jenis = b.dataset.jenis; gambarKolom(); }; });
  gambarKolom();

  const gambarFoto = () => {
    q('.lapor-pratinjau').innerHTML = foto.map((f, i) => '<span class="lapor-thumb"><img alt="bukti kerja" src="' + esc(f.url) + '">'
      + '<button type="button" class="lapor-buang" data-i="' + i + '" aria-label="Buang foto">&times;</button></span>').join('');
    form.querySelectorAll('.lapor-buang').forEach(b => { b.onclick = () => { foto.splice(Number(b.dataset.i), 1); gambarFoto(); }; });
  };
  q('.lapor-file').onchange = async (ev) => {
    const files = [...(ev.target.files || [])].filter(f => !f.type || f.type.startsWith('image/'));
    for (const f of files){
      if (foto.length >= MAKS_FOTO){ salah('Bukti kerja maksimal ' + MAKS_FOTO + ' foto.'); break; }
      const blob = await kecilkanFoto(f);
      foto.push({ blob, url: urlLokal(blob) });
    }
    try{ ev.target.value = ''; }catch(_){}
    if (foto.length && foto.length <= MAKS_FOTO && files.length <= MAKS_FOTO) salah('');
    gambarFoto();
  };
  // Owner: saksi gak boleh orang yang dilaporin.
  const selK = q('.lapor-karyawan');

  q('.lapor-kirim').onclick = async (ev) => {
    const b = ev.currentTarget;
    const j = JENIS_LAPOR[jenis];
    const tanggal = q('.lapor-tgl').value;
    const jam = (q('.lapor-jam-jam') || {}).value || null;
    const mulai = (q('.lapor-jam-mulai') || {}).value || null;
    const kerja = q('.lapor-kerja') ? q('.lapor-kerja').value.trim() : '';
    let saksi = q('.lapor-saksi').value || null;
    let saksi2 = q('.lapor-saksi2').value || null;
    if (!saksi && saksi2){ saksi = saksi2; saksi2 = null; }
    const catatan = q('.lapor-catatan').value.trim();
    if (selK && !selK.value){ salah('Pilih karyawannya dulu.'); return; }
    if (!tanggal){ salah('Tanggal kerjanya belum diisi.'); return; }
    for (const c of j.kolom){
      const boleh = c[2] || (opsi.owner && (c[0] === 'mulai' || jenis === 'lupa_selesai_istirahat'));
      if (!boleh && !(c[0] === 'jam' ? jam : mulai)){ salah(c[1] + ' belum diisi.'); return; }
    }
    if (j.kerja && !opsi.owner && !kerja){ salah('Kerjaan lemburnya belum diisi.'); return; }
    if (saksi && saksi === saksi2){ salah('Saksi 1 dan Saksi 2 harus orang yang beda.'); return; }
    if (selK && ((saksi && saksi === selK.value) || (saksi2 && saksi2 === selK.value))){ salah('Saksinya harus orang lain, bukan yang dilaporin.'); return; }
    if (!opsi.owner && !foto.length){ salah('Bukti kerjanya belum ada, minimal 1 foto.'); return; }
    if (j.cerita && !catatan){ salah('Ceritain dulu masalahnya.'); return; }
    salah('');
    b.disabled = true;
    const teksAsli = b.textContent;
    try{
      const paths = [];
      for (let i = 0; i < foto.length; i++){
        b.textContent = 'Upload foto ' + (i + 1) + '/' + foto.length + '...';
        const path = opsi.saya + '/' + idAcak() + '.jpg';
        const { error: eUp } = await sb.storage.from(EMBER_BUKTI).upload(path, foto[i].blob, { contentType: 'image/jpeg', upsert: false });
        if (eUp) throw new Error('Foto bukti gagal ke-upload (' + pesanError(eUp) + '). Cek sinyal lalu coba lagi.');
        paths.push(path);
      }
      b.textContent = 'Mengirim...';
      const args = { p_tanggal: tanggal, p_jenis: jenis, p_jam: jam, p_catatan: catatan || null,
        p_jam_mulai: mulai, p_kerja: kerja || null, p_saksi: saksi, p_bukti: paths.length ? paths : null };
      if (selK) args.p_karyawan = selK.value;
      if (saksi2) args.p_saksi2 = saksi2;
      const { error } = await sb.rpc('lapor_ajukan', args);
      if (error) throw error;
      alert(selK ? 'Laporan masuk ke antrian di bawah.'
        : saksi2 ? 'Laporan terkirim. Begitu dua saksi kamu bilang bener, absennya langsung dikoreksi. Kalau ada yang janggal, owner yang ACC. Statusnya kelihatan di sini.'
        : saksi ? 'Laporan terkirim. Saksinya cuma 1, jadi nunggu ACC owner. Statusnya kelihatan di sini.'
        : 'Laporan terkirim. Tanpa saksi, jadi nunggu ACC owner. Statusnya kelihatan di sini.');
    }catch(e){ salah('Gagal kirim laporan: ' + pesanError(e)); b.disabled = false; b.textContent = teksAsli; return; }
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
    if (!info.boleh){ box.classList.add('hidden'); box.innerHTML = ''; kabari(box, { boleh: false }); return; }   // saklar tim masih mati
    const r2 = await baca('lapor_saya');
    if (r2.error) throw r2.error;
    rows = r2.data || [];
  }catch(e){ console.warn('lapor masalah:', e); box.classList.add('hidden'); kabari(box, { gagal: true }); return; }
  kabari(box, { boleh: true, rows });
  gambarKabar(rows, () => renderLaporSaya(box));
  // Lagi ngisi form: jangan ditimpa refresh otomatis.
  if (box.querySelector('.lapor-form:not(.hidden)')) return;
  box.innerHTML = '<div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap">'
    + '<div class="lembur-head" style="margin:0">🛠 Lapor Masalah Absen</div>'
    + '<button class="btn btn-sm btn-ghost lapor-buka" style="margin-top:0">Lapor</button></div>'
    + formHtml({ hari: info.hari, tim: info.tim || [], pengantar: 'Lupa tap, salah jam, atau lembur belum kecatat? Isi form ini, sertain foto buktinya.' })
    + rows.map(r => '<div class="lembur-row" style="display:flex;gap:8px;align-items:flex-start;flex-wrap:wrap">'
        + '<div class="lembur-info">' + isiLaporan(r) + saksiHtml(r) + fotoHtml(r)
        + '<br>' + statusHtml(r)
        + (r.status === 'disetujui' && r.ringkas ? '<br>' + esc(r.ringkas) : '')
        + (r.catatan_putus ? '<br>Catatan owner: ' + esc(r.catatan_putus) : '') + '</div>'
        + (r.status === 'menunggu' ? '<div class="lembur-aksi"><button class="btn btn-sm btn-ghost lapor-batal" data-id="' + esc(r.id) + '">Batalin</button></div>' : '')
        + '</div>').join('');
  box.classList.remove('hidden');
  const ulang = () => { const f = box.querySelector('.lapor-form'); if (f) f.classList.add('hidden'); return renderLaporSaya(box); };
  pasangForm(box, { saya: info.saya, sesudah: ulang });
  box.querySelectorAll('.lapor-batal').forEach(b => {
    b.onclick = async () => {
      if (!confirm('Batalin laporan ini?')) return;
      b.disabled = true;
      try{
        const { error } = await sb.rpc('lapor_batal_saya', { p_id: b.dataset.id });
        if (error) throw error;
      }catch(e){ alert('Gagal: ' + pesanError(e)); }
      ulang();
    };
  });
  tampilkanBukti(box);
}

// ------------------------------------------------------------- kabar putusan buat pelapor (PR-CL158)
// Owner: pelapor "dapat notif gitu kalau disetujui". Kartu ini nongol di atas begitu ada laporan yang
// udah diputus (disetujui sistem / owner, atau ditolak) dan belum dibaca. "Oke" = ditandai udah dibaca.
function gambarKabar(rows, ulang){
  const box = document.getElementById('laporKabarCard');
  if (!box) return;
  const baru = (rows || []).filter(r => (r.status === 'disetujui' || r.status === 'ditolak') && !r.dilihat_at);
  if (!baru.length){ box.classList.add('hidden'); box.innerHTML = ''; return; }
  box.innerHTML = '<div class="lembur-head" style="margin:0">🔔 Kabar laporan absen kamu</div>'
    + baru.map(r => '<div class="lembur-row"><div class="lembur-info"><b>' + esc(tgl(r.tanggal)) + '</b> &middot; ' + esc(labelJenis(r.jenis))
        + '<br>' + statusHtml(r)
        + (r.status === 'disetujui' && r.ringkas ? '<br>' + esc(r.ringkas) : '')
        + (r.catatan_putus && !r.otomatis ? '<br>Catatan owner: ' + esc(r.catatan_putus) : '') + '</div></div>').join('')
    + '<div class="lembur-aksi" style="margin-top:8px"><button class="btn btn-sm btn-primary lapor-kabar-ok">Oke, udah baca</button></div>';
  box.classList.remove('hidden');
  box.querySelector('.lapor-kabar-ok').onclick = async (ev) => {
    ev.currentTarget.disabled = true;
    try{
      const { error } = await sb.rpc('lapor_saya_lihat');
      if (error) throw error;
      box.classList.add('hidden'); box.innerHTML = '';
    }catch(e){ alert('Gagal: ' + pesanError(e)); }
    ulang();
  };
}

// ------------------------------------------------------------- kartu saksi
// Nongol di aplikasi orang yang ditunjuk jadi saksi. Dia cuma jawab bener / gak bener; absennya gak dia ubah.
export async function renderSaksiLapor(box){
  if (!box) return;
  let rows = [];
  try{
    const r = await baca('lapor_saksi_antrian');
    if (r.error) throw r.error;
    rows = r.data || [];
  }catch(e){ console.warn('saksi lapor masalah:', e); box.classList.add('hidden'); return; }
  kabari(box, { rows });
  if (!rows.length){ box.classList.add('hidden'); box.innerHTML = ''; return; }
  box.innerHTML = '<div class="lembur-head" style="margin:0">🙋 Diminta jadi saksi: <b>' + rows.filter(r => !r.saksi_jawab).length + '</b> belum dijawab</div>'
    + '<div class="lembur-sub" style="margin-top:4px">Temen kamu ngeralat absennya dan nunjuk kamu jadi saksi. Jawab sesuai yang kamu lihat sendiri. Kalau dua saksinya bilang bener, absennya langsung dikoreksi.</div>'
    + rows.map(r => '<div class="lembur-row" style="display:flex;gap:8px;align-items:flex-start;flex-wrap:wrap">'
        + '<div class="lembur-info">' + isiLaporan(r, r.karyawan) + fotoHtml(r)
        + '<br>' + (r.saksi_jawab ? 'Jawaban kamu: ' + tagSaksi({ saksi: '-', saksi_jawab: r.saksi_jawab }) : 'Kamu lihat sendiri dan ini bener?') + '</div>'
        + '<div class="lembur-aksi"><button class="btn btn-sm btn-success lapor-saksi-jawab" data-id="' + esc(r.id) + '" data-jawab="bener">Bener</button>'
        + '<button class="btn btn-sm btn-ghost lapor-saksi-jawab" data-id="' + esc(r.id) + '" data-jawab="salah">Gak bener</button></div></div>').join('');
  box.classList.remove('hidden');
  box.querySelectorAll('.lapor-saksi-jawab').forEach(b => {
    b.onclick = async () => {
      const r = rows.find(x => x.id === b.dataset.id);
      if (b.dataset.jawab === 'salah' && !confirm('Jawab GAK BENER buat laporan ' + r.karyawan + ', ' + tgl(r.tanggal) + '?')) return;
      b.disabled = true;
      try{
        const { data, error } = await sb.rpc('lapor_saksi_jawab', { p_id: r.id, p_jawab: b.dataset.jawab });
        if (error) throw error;
        if (data === 'otomatis') alert('Makasih. Dua saksi udah bilang bener, jadi absen ' + r.karyawan + ' langsung dikoreksi.');
      }catch(e){ alert('Gagal: ' + pesanError(e)); }
      renderSaksiLapor(box);
    };
  });
  tampilkanBukti(box);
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
  if (u.bisa) return '<br>Usulan koreksi: <b>' + esc(u.ringkas) + '</b>' + ingat
    + (u.tahan_otomatis ? '<br><span class="muted">Gak dikoreksi otomatis walau 2 saksi bilang bener, karena ada yang janggal di atas.</span>' : '');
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
  const otoBaru = rows.filter(r => r.otomatis && !r.dilihat_owner_at);
  for (const id of [...jamGanti.keys()]) if (!nunggu.some(r => r.id === id)) jamGanti.delete(id);

  box.innerHTML = '<div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap">'
    + '<div class="lembur-head" style="margin:0">🛠 Lapor Masalah Absen: <b>' + nunggu.length + '</b> nunggu ACC</div>'
    + '<button class="btn btn-sm btn-ghost lapor-buka" style="margin-top:0">Isi laporan</button></div>'
    + '<div class="lembur-sub" style="margin-top:4px">Tombol lapor di aplikasi tim: '
    + (info.dibuka ? warna('success', '<b>NYALA</b>') + ', semua karyawan bisa lapor. ' : '<b>MATI</b>, tim belum lihat apa-apa. ')
    + '<a href="#" class="lapor-saklar" style="color:var(--gg-primary)">' + (info.dibuka ? 'Matiin' : 'Nyalain buat tim') + '</a></div>'
    + '<div class="lembur-sub" style="margin-top:4px">Laporan dengan 2 saksi yang dua-duanya bilang bener langsung dikoreksi sistem dan kecatat di bawah. Sisanya nunggu ACC lu.</div>'
    + (otoBaru.length ? '<div class="lapor-oto">⚡ <b>' + otoBaru.length + '</b> koreksi otomatis belum lu lihat (ditandain BARU di bawah). '
        + '<a href="#" class="lapor-lihat" style="color:var(--gg-primary)">Udah gua lihat</a></div>' : '')
    + formHtml({ hari: info.hari, owner: true, karyawan: info.karyawan || [], tim: info.karyawan || [], pengantar: 'Isi atas nama karyawan: buat nyoba dulu, atau buat laporan yang masuknya lewat WhatsApp. Masuk ke antrian di bawah. Yang lu isi tanpa foto bukti gak pernah dikoreksi otomatis, jadi tetap nunggu ACC lu.' })
    + (rows.length ? '' : '<div class="lembur-sub" style="margin-top:6px">Belum ada laporan.</div>')
    + rows.map(r => {
        const ganti = jamGanti.get(r.id);
        const u = r.status === 'menunggu' ? (ganti ? ganti.usulan : r.usulan) : null;
        let h = '<div class="lembur-row lembur-antri" style="display:flex;gap:8px;align-items:flex-start;flex-wrap:wrap">'
          + '<div class="lembur-info">' + isiLaporan(r, r.karyawan)
          + (r.pelapor ? '<br><span class="muted">diisi ' + esc(r.pelapor) + '</span>' : '')
          + saksiHtml(r) + fotoHtml(r);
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
          h += '<br>' + (r.otomatis && !r.dilihat_owner_at ? '<span class="lapor-tag tunggu">BARU</span> ' : '')
            + statusHtml(r) + (r.penyetuju && !r.otomatis ? ' oleh <b>' + esc(r.penyetuju) + '</b>' : '')
            + (r.status === 'disetujui' && r.ringkas ? '<br>' + esc(r.ringkas) : '')
            + (r.catatan_putus ? '<br>Catatan: ' + esc(r.catatan_putus) : '') + '</div>';
        }
        return h + '</div>';
      }).join('');
  box.classList.remove('hidden');
  const ulang = () => renderAntrianLapor(box, { paksa: true });
  const cari = id => rows.find(r => r.id === id);
  pasangForm(box, { owner: true, saya: info.saya, sesudah: () => { const f = box.querySelector('.lapor-form'); if (f) f.classList.add('hidden'); ulang(); } });
  tampilkanBukti(box);

  box.querySelector('.lapor-saklar').onclick = async (ev) => {
    ev.preventDefault();
    const buka = !info.dibuka;
    if (!confirm(buka
      ? 'Nyalain tombol Lapor Masalah Absen buat semua karyawan?\n\nKotaknya langsung nongol di aplikasi mereka dan mereka bisa lapor. Laporan dengan 2 saksi yang bilang bener langsung dikoreksi sistem, sisanya nunggu ACC lu.'
      : 'Matiin tombol Lapor Masalah Absen buat tim?\n\nKartunya hilang dari aplikasi mereka. Laporan yang udah masuk tetap ada di sini.')) return;
    try{
      const { error } = await sb.rpc('lapor_buka_tim', { p_buka: buka });
      if (error) throw error;
    }catch(e){ alert('Gagal: ' + pesanError(e)); }
    ulang();
  };
  const lihat = box.querySelector('.lapor-lihat');
  if (lihat) lihat.onclick = async (ev) => {
    ev.preventDefault();
    try{
      const { error } = await sb.rpc('lapor_owner_lihat');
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
    const kol = JENIS_LAPOR[r.jenis].kolom;
    const isi = prompt(kol[kol.length - 1][1] + ' buat laporan ' + r.karyawan + ', ' + tgl(r.tanggal) + ' (contoh 21.30):', jamTitik(lama ? lama.jam : r.jam));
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
