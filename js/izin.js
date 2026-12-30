// ============================================================================
// PR-CL147: pengajuan izin (owner 7 Des 2026: "pengajuan izin ... sifatnya approval", ACC "lead+ aja").
// Catatan resmi + ACC saja: gak ngubah gaji, rekap jam, atau poin.
// PR-CL148: izin bisa rentang tanggal (dari ... sampai ..., maks 14 hari), ACC sekali buat semua hari.
//
// Dipakai tiga halaman:
//   * karyawan.html — kartu "Izin Kamu" (ajukan + status) buat semua, dan antrian ACC izin
//                     kalau orangnya Lead (lembur_akses.bisa_acc) / SPV.
//   * spv.html      — antrian ACC izin.
//   * owner.html    — antrian ACC izin di Beranda.
// Siapa boleh ACC (owner semua, Lead/SPV divisi sama, gak boleh punya sendiri) dijaga di
// database lewat izin_putus(); tampilan di sini cuma cerminannya.
// ============================================================================
import { sb } from './supabase-config.js';

const esc = s => String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const tgl = d => new Date(String(d).slice(0, 10) + 'T12:00:00+07:00').toLocaleDateString('id-ID', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'Asia/Jakarta' });
const hariIniWib = () => new Date(Date.now() + 7 * 3600 * 1000).toISOString().slice(0, 10);
const tambahHari = (iso, n) => new Date(Date.parse(iso + 'T00:00:00Z') + n * 86400000).toISOString().slice(0, 10);
const jumlahHari = (a, b) => Math.round((Date.parse(String(b).slice(0, 10)) - Date.parse(String(a).slice(0, 10))) / 86400000) + 1;
// "Sel, 15 Des" atau "Sel, 15 Des – Kam, 17 Des (3 hari)"
function rentang(r){
  const akhir = r.tanggal_akhir || r.tanggal;
  const n = jumlahHari(r.tanggal, akhir);
  return n > 1 ? tgl(r.tanggal) + ' – ' + tgl(akhir) + ' (' + n + ' hari)' : tgl(r.tanggal);
}
const MAKS_HARI = 14;
function pesanError(e){ return (e && (e.message || e.details)) || String(e); }
function baca(fn, args){
  let q = sb.rpc(fn, args || {}, { get: true });
  try{ if (typeof AbortSignal !== 'undefined' && AbortSignal.timeout) q = q.abortSignal(AbortSignal.timeout(15000)); }catch(_){}
  return q;
}

export const JENIS_IZIN = { sakit: '🤒 Sakit', keluarga: '👪 Urusan keluarga', lainnya: '📝 Lainnya' };
const STATUS = {
  menunggu:   '<span style="color:var(--gg-warning-t)">⏳ nunggu ACC</span>',
  disetujui:  '<span style="color:var(--gg-success-t)">✅ di-ACC</span>',
  ditolak:    '<span style="color:var(--gg-danger-t)">❌ ditolak</span>',
  dibatalkan: '<span class="muted">dibatalin</span>'
};
const tandaMendadak = r => r.mendadak ? ' <span style="color:var(--gg-warning-t)">· mendadak</span>' : '';

// ------------------------------------------------------------- kartu karyawan
export async function renderIzinSaya(box){
  if (!box) return;
  let rows = [];
  try{
    const { data, error } = await baca('izin_saya');
    if (error) throw error;
    rows = data || [];
  }catch(e){ console.warn('izin saya:', e); box.classList.add('hidden'); try{ box.dispatchEvent(new CustomEvent('gg-ringkas', { detail: { gagal: true } })); }catch(_){} return; }
  // PR-CL157: kabarin ringkasannya ke kotak Izin (js/enam-kotak.js).
  try{ box.dispatchEvent(new CustomEvent('gg-ringkas', { detail: { rows } })); }catch(_){}
  const hari = hariIniWib();
  box.innerHTML = '<div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap">'
    + '<div class="lembur-head" style="margin:0">📝 Izin Kamu</div>'
    + '<button class="btn btn-sm btn-ghost izin-buka" style="margin-top:0">Ajukan Izin</button></div>'
    + '<div class="izin-form hidden" style="margin-top:8px">'
    + '<div class="lembur-sub">Gak bisa masuk? Ajukan di sini, nanti di-ACC Lead / SPV divisi kamu.</div>'
    + '<label class="lembur-sub" style="display:block;margin-top:6px">Dari tanggal<input type="date" class="izin-tgl" value="' + hari + '" min="' + tambahHari(hari, -1) + '" max="' + tambahHari(hari, 30) + '"></label>'
    + '<label class="lembur-sub" style="display:block;margin-top:6px">Sampai tanggal<input type="date" class="izin-tgl-akhir" value="' + hari + '" min="' + hari + '" max="' + tambahHari(hari, MAKS_HARI - 1) + '"></label>'
    + '<div class="lembur-sub izin-durasi" style="margin-top:4px">1 hari</div>'
    + '<label class="lembur-sub" style="display:block;margin-top:6px">Jenis<select class="izin-jenis">'
    + Object.entries(JENIS_IZIN).map(([k, v]) => '<option value="' + k + '">' + esc(v) + '</option>').join('')
    + '</select></label>'
    + '<label class="lembur-sub" style="display:block;margin-top:6px">Alasan (wajib)<textarea class="izin-alasan" rows="2" maxlength="300" placeholder="Contoh: demam dari semalam"></textarea></label>'
    + '<div class="lembur-aksi" style="margin-top:8px"><button class="btn btn-sm btn-primary izin-kirim">Kirim</button>'
    + '<button class="btn btn-sm btn-ghost izin-tutup">Batal</button></div></div>'
    + (rows.length ? rows.map(r => '<div class="lembur-row" style="display:flex;gap:8px;align-items:flex-start;flex-wrap:wrap">'
        + '<div class="lembur-info"><b>' + esc(rentang(r)) + '</b> &middot; ' + esc(JENIS_IZIN[r.jenis] || r.jenis) + tandaMendadak(r)
        + '<br><i>&ldquo;' + esc(r.alasan) + '&rdquo;</i>'
        + '<br>' + (STATUS[r.status] || esc(r.status)) + (r.penyetuju && r.status !== 'dibatalkan' ? ' oleh <b>' + esc(r.penyetuju) + '</b>' : '')
        + (r.catatan_putus ? '<br>Catatan: ' + esc(r.catatan_putus) : '') + '</div>'
        + (r.status === 'menunggu' ? '<div class="lembur-aksi"><button class="btn btn-sm btn-ghost izin-batal" data-id="' + esc(r.id) + '">Batalin</button></div>' : '')
        + '</div>').join('')
      : '');
  box.classList.remove('hidden');
  const form = box.querySelector('.izin-form');
  box.querySelector('.izin-buka').onclick = () => form.classList.toggle('hidden');
  box.querySelector('.izin-tutup').onclick = () => form.classList.add('hidden');
  const inMulai = box.querySelector('.izin-tgl'), inAkhir = box.querySelector('.izin-tgl-akhir');
  const durasi = box.querySelector('.izin-durasi');
  const batasAkhir = () => {
    const m = inMulai.value;
    if (!m) return;
    const maks = [tambahHari(m, MAKS_HARI - 1), tambahHari(hari, 30)].sort()[0];
    inAkhir.min = m; inAkhir.max = maks;
    if (!inAkhir.value || inAkhir.value < m) inAkhir.value = m;
    if (inAkhir.value > maks) inAkhir.value = maks;
    const n = jumlahHari(m, inAkhir.value);
    durasi.textContent = n + ' hari' + (n > 1 ? ' (' + tgl(m) + ' – ' + tgl(inAkhir.value) + ')' : '');
  };
  inMulai.onchange = batasAkhir; inAkhir.onchange = batasAkhir;
  batasAkhir();
  box.querySelector('.izin-kirim').onclick = async (ev) => {
    const b = ev.currentTarget;
    const tanggal = inMulai.value;
    const tanggalAkhir = inAkhir.value || tanggal;
    const jenis = box.querySelector('.izin-jenis').value;
    const alasan = box.querySelector('.izin-alasan').value.trim();
    if (!tanggal){ alert('Pilih tanggal izinnya.'); return; }
    if (!alasan){ alert('Alasan wajib diisi.'); return; }
    if (tanggalAkhir < tanggal){ alert('Tanggal selesai gak boleh sebelum tanggal mulai.'); return; }
    if (jumlahHari(tanggal, tanggalAkhir) > MAKS_HARI){ alert('Satu pengajuan izin maksimal ' + MAKS_HARI + ' hari.'); return; }
    b.disabled = true;
    try{
      const args = { p_tanggal: tanggal, p_jenis: jenis, p_alasan: alasan };
      if (tanggalAkhir !== tanggal) args.p_tanggal_akhir = tanggalAkhir;
      const { error } = await sb.rpc('izin_ajukan', args);
      if (error) throw error;
      alert('Izin terkirim. Tunggu ACC Lead / SPV ya.');
    }catch(e){ alert('Gagal kirim izin: ' + pesanError(e)); b.disabled = false; return; }
    renderIzinSaya(box);
  };
  box.querySelectorAll('.izin-batal').forEach(b => {
    b.onclick = async () => {
      if (!confirm('Batalin izin ini?')) return;
      b.disabled = true;
      try{
        const { error } = await sb.rpc('izin_batal_saya', { p_id: b.dataset.id });
        if (error) throw error;
      }catch(e){ alert('Gagal: ' + pesanError(e)); }
      renderIzinSaya(box);
    };
  });
}

// ------------------------------------------------------------- antrian Lead+ / owner
export async function renderAntrianIzin(box, opsi = {}){
  if (!box) return;
  let rows = [];
  try{
    const { data, error } = await baca('izin_antrian');
    if (error) throw error;
    rows = data || [];
  }catch(e){ console.warn('antrian izin:', e); box.classList.add('hidden'); return; }
  const nunggu = rows.filter(r => r.status === 'menunggu');
  if (!rows.length){
    if (opsi.tampilKosong){
      box.innerHTML = '<div class="lembur-head">📝 ACC Izin</div><div class="lembur-sub">Tidak ada izin yang nunggu ACC.</div>';
      box.classList.remove('hidden');
    } else { box.classList.add('hidden'); box.innerHTML = ''; }
    return;
  }
  box.innerHTML = '<div class="lembur-head">📝 ACC Izin: <b>' + nunggu.length + '</b> nunggu keputusan</div>'
    + rows.map(r => '<div class="lembur-row lembur-antri" style="display:flex;gap:8px;align-items:flex-start;flex-wrap:wrap">'
      + '<div class="lembur-info"><b>' + esc(r.karyawan) + '</b> &middot; ' + esc(rentang(r)) + ' &middot; ' + esc(JENIS_IZIN[r.jenis] || r.jenis) + tandaMendadak(r)
      + '<br><i>&ldquo;' + esc(r.alasan) + '&rdquo;</i>'
      + '<br>' + (STATUS[r.status] || esc(r.status)) + (r.penyetuju ? ' ' + esc(r.penyetuju) : '')
      + (r.catatan_putus ? '<br>Catatan: ' + esc(r.catatan_putus) : '') + '</div>'
      + (r.status === 'menunggu'
        ? '<div class="lembur-aksi"><button class="btn btn-sm btn-success izin-ok" data-id="' + esc(r.id) + '" data-nama="' + esc(r.karyawan) + '" data-rentang="' + esc(rentang(r)) + '">ACC</button>'
          + '<button class="btn btn-sm btn-ghost izin-no" data-id="' + esc(r.id) + '" data-nama="' + esc(r.karyawan) + '" data-rentang="' + esc(rentang(r)) + '">Tolak</button></div>'
        : '')
      + '</div>').join('');
  box.classList.remove('hidden');
  const putus = async (b, setuju) => {
    let catatan = null;
    if (setuju){
      if (!confirm('ACC izin ' + b.dataset.nama + ' ' + b.dataset.rentang + '?')) return;
    } else {
      catatan = prompt('Tolak izin ' + b.dataset.nama + ' ' + b.dataset.rentang + '.\nCatatan buat dia (opsional):', '');
      if (catatan === null) return;
    }
    b.disabled = true;
    try{
      const { error } = await sb.rpc('izin_putus', { p_id: b.dataset.id, p_setuju: setuju, p_catatan: catatan });
      if (error) throw error;
    }catch(e){ alert('Gagal: ' + pesanError(e)); }
    renderAntrianIzin(box, opsi);
  };
  box.querySelectorAll('.izin-ok').forEach(b => { b.onclick = () => putus(b, true); });
  box.querySelectorAll('.izin-no').forEach(b => { b.onclick = () => putus(b, false); });
}
