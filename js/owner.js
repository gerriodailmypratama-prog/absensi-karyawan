
// === 24h time-text helper (manual entry, no AM/PM) ===
(function(){
  if (window.__time24Installed) return; window.__time24Installed = true;
  function autoFormat(v){
    v = (v||'').replace(/[^0-9]/g,'').slice(0,4);
    if (v.length === 4) return v.slice(0,2) + ':' + v.slice(2);
    return v;
  }
  function validHM(v){ return /^([01]\d|2[0-3]):[0-5]\d$/.test(v); }
  document.addEventListener('input', function(e){
    const el = e.target;
    if (!el.matches || !el.matches('input.kh-time, input.kh-edit-jam, input.rd-edit-jam')) return;
    const before = el.value;
    const after = autoFormat(before);
    if (after !== before){
      el.value = after;
      try { el.setSelectionRange(after.length, after.length); } catch(_){}
    }
  });
  document.addEventListener('blur', function(e){
    const el = e.target;
    if (!el.matches || !el.matches('input.kh-time, input.kh-edit-jam, input.rd-edit-jam')) return;
    let v = (el.value||'').trim();
    if (v === '') return;
    let m = v.match(/^(\d):(\d{1,2})$/);
    if (m) v = '0' + m[1] + ':' + (m[2].length === 1 ? '0' + m[2] : m[2]);
    let m2 = v.match(/^(\d{2}):(\d)$/);
    if (m2) v = m2[1] + ':0' + m2[2];
    if (/^\d+$/.test(v)){
      if (v.length === 1) v = '0' + v + ':00';
      else if (v.length === 2) v = v + ':00';
      else if (v.length === 3) v = '0' + v[0] + ':' + v.slice(1);
      else if (v.length === 4) v = v.slice(0,2) + ':' + v.slice(2);
    }
    if (validHM(v)){
      if (el.value !== v){
        el.value = v;
        el.dispatchEvent(new Event('change', {bubbles: true}));
      }
      return;
    }
    const orig = el.dataset.orig || el._origVal || '';
    el.value = orig;
    el.classList.add('kh-save-err');
    setTimeout(()=>el.classList.remove('kh-save-err'), 1500);
  }, true);
})();


// === Auto-save satu cell di matrix Kehadiran Harian (tanpa tombol Simpan) ===
async function saveSingleKehadiranCell(uid, inp){
    const row = khRowsCache[uid];
    if(!row){ console.warn('saveSingleKehadiranCell: row tidak ditemukan', uid); return; }
    const tipe = inp.dataset.tipe;
    const newVal = (inp.value||'').trim();
    const origVal = inp.dataset.orig || '';
    if(newVal === origVal) return;
    inp.classList.remove('kh-saved','kh-save-err');
    inp.classList.add('kh-saving');
    try{
        const existing = row.byTipe && row.byTipe[tipe];
        if(newVal === ''){
            if(existing){
                await deleteDoc(doc(db,'absensi', existing._id));
            }
        } else {
            // Normalisasi format: pad single-digit hour/minute, atau 3-4 digit raw
        let _nv = newVal;
        let _m1 = _nv.match(/^(\d):(\d{1,2})$/);
        if (_m1) _nv = '0' + _m1[1] + ':' + (_m1[2].length===1 ? '0'+_m1[2] : _m1[2]);
        let _m2 = _nv.match(/^(\d{2}):(\d)$/);
        if (_m2) _nv = _m2[1] + ':0' + _m2[2];
        if (/^\d+$/.test(_nv)){
          if (_nv.length === 1) _nv = '0' + _nv + ':00';
          else if (_nv.length === 2) _nv = _nv + ':00';
          else if (_nv.length === 3) _nv = '0' + _nv[0] + ':' + _nv.slice(1);
          else if (_nv.length === 4) _nv = _nv.slice(0,2) + ':' + _nv.slice(2);
        }
        if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(_nv)){
          inp.classList.remove('kh-saving');
          inp.classList.add('kh-save-err');
          setTimeout(()=>inp.classList.remove('kh-save-err'), 1500);
          inp.value = origVal;
          return;
        }
        inp.value = _nv;
        const [hh,mm] = _nv.split(':').map(Number);
            const dateBase = new Date(currentKhDate);
            const newTs = new Date(dateBase);
            newTs.setHours(hh||0, mm||0, 0, 0);
            // Auto-shift +1 hari untuk shift overnight:
            const OUT_PAIRS = { clock_out:'clock_in', break_out:'break_in', pause_out:'pause_in', overtime_out:'overtime_in' };
            const inTipe = OUT_PAIRS[tipe];
            if (inTipe){
                const inEv = row.byTipe && row.byTipe[inTipe];
                if (inEv && inEv.ts && inEv.ts.toDate){
                    const inMs = inEv.ts.toDate().getTime();
                    if (newTs.getTime() < inMs){
                        newTs.setDate(newTs.getDate() + 1);
                    }
                }
            }
            if(existing){
                await updateDoc(doc(db,'absensi', existing._id), {
                    ts: Timestamp.fromDate(newTs),
                    editedByOwner: true,
                    manualEdit: true,
                    editedAt: serverTimestamp()
                });
            } else {
                await addDoc(collection(db,'absensi'), {
                    uid: row.uid,
                    email: row.email,
                    nama: row.nama,
                    tipe: tipe,
                    ts: Timestamp.fromDate(newTs),
                    manualEdit: true,
                    editedByOwner: true,
                    editedAt: serverTimestamp(),
                    lokasi: null,
                    jarak: null,
                    inRadius: null
                });
            }
        }
        inp.classList.remove('kh-saving');
        inp.classList.add('kh-saved');
        inp.dataset.orig = newVal;
        setTimeout(()=>inp.classList.remove('kh-saved'), 1500);
        try{ await loadKehadiranMatrix(); }catch(e){ console.warn('reload matrix after save err', e); }
    }catch(err){
        console.error('saveSingleKehadiranCell err', err);
        inp.classList.remove('kh-saving');
        inp.classList.add('kh-save-err');
        alert('Gagal simpan: '+(err.message||err));
        inp.value = origVal;
        setTimeout(()=>inp.classList.remove('kh-save-err'), 2500);
    }
}

// PR-CL114: Firebase diganti Supabase lewat penerjemah js/firebase-shim.js — nama & bentuk
// fungsinya sama, jadi logika dashboard (termasuk rumus gaji) tidak diubah.
import { auth, db, storage, OWNER_EMAILS, firebaseConfig, kodeClockout, KODE_SLOT_MS, normalizePanggilan, suggestPanggilan, LIBUR_HARI, LIBUR_MAX, liburTukarDaftar,
  ref as storageRef, uploadBytes, getDownloadURL, deleteObject,
  onAuthStateChanged, signOut,
  collection, query, where, orderBy, limit, getDocs, onSnapshot, Timestamp, setDoc, updateDoc, deleteDoc, getDoc, addDoc, doc, serverTimestamp,
  initializeApp, deleteApp, getAuth, createUserWithEmailAndPassword, signOut as authSignOut } from './firebase-shim.js';
import { sb as sbAbsen } from './supabase-config.js';
import { renderLemburHariIni } from './lembur-acc.js';   // PR-CL127 / PR-CL128
import { renderAntrianIzin } from './izin.js';   // PR-CL147
import { renderAntrianLapor } from './lapor.js';   // PR-CL153
import { bukaBelanjaRinci } from './belanja-rinci.js';   // PR-CL156
import { renderIstirahatBareng, renderBarengPantau } from './istirahat-bareng.js';   // PR-CL141

const $ = id => document.getElementById(id);
const TIPE = { clock_in:'Clock In', clock_out:'Clock Out', break_in:'Istirahat', break_out:'Selesai Istirahat', pause_in:'Pause Kerja', pause_out:'Lanjut Kerja', overtime_in:'Mulai Lembur', overtime_out:'Selesai Lembur' };
let cachedRows = [];
let chartHadir = null, chartLokasi = null;
let unsubToday = null;

function localDateStr(d) {
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return y + '-' + m + '-' + day;
}

onAuthStateChanged(auth, user => {
    if (!user) return location.href = 'index.html';
    if (!OWNER_EMAILS.includes(user.email)) { alert('Access denied'); return location.href = 'karyawan.html'; }
    $('ownerEmail').textContent = user.email;
    const today = new Date();
    const weekAgo = new Date(); weekAgo.setDate(today.getDate() - 6);
    $('dateFrom').value = localDateStr(weekAgo);
    $('dateTo').value = localDateStr(today);
    initSidebar();
    initBeranda();
    initKehadiranMatrix();
        try{ initRekap(); }catch(e){ console.error('initRekap failed', e); }
    try{ loadData(); }catch(e){ console.warn('init loadData err', e); }
});

$('btnLogout').onclick = () => signOut(auth).then(() => location.href = 'index.html').catch(()=>location.href='index.html');
$('btnFilter').onclick = loadData;
// Klik Beranda untuk refresh data dashboard
const _btnBeranda = $('berandaTitle');
if (_btnBeranda){
  _btnBeranda.addEventListener('click', ()=>{
    const ic = $('berandaRefreshIcon');
    if (ic){ ic.style.transition='transform .6s'; ic.style.transform='rotate(360deg)'; setTimeout(()=>{ic.style.transform='rotate(0deg)';}, 650); }
    try { loadData(); } catch(e){}
  });
}
$('btnExport').onclick = exportCSV;

function initSidebar(){
    const links = document.querySelectorAll('.nav-link');
    function activate(page){
        document.querySelectorAll('.page').forEach(p => p.classList.remove('active'));
        const target = document.getElementById('page-' + page);
        if (target) target.classList.add('active');
        links.forEach(l => l.classList.toggle('active', l.dataset.page === page));
        if (page === 'kehadiran') loadKehadiranMatrix();
        if (page === 'rekap') { try{ loadRekap(); }catch(e){ console.error(e); } }
        if (page === 'payroll') { try{ loadPayroll(); }catch(e){ console.error(e); } }
        if (page === 'karyawan') loadKaryawanList();
        if (window.innerWidth <= 768) document.body.classList.remove('sidebar-open');
    }
    links.forEach(l => l.onclick = (e) => { e.preventDefault(); activate(l.dataset.page); });
    const initial = (location.hash || '#beranda').replace('#', '');
    activate(['beranda','kehadiran','rekap','karyawan','payroll'].includes(initial) ? initial : 'beranda');
    // PR-CL160: di desktop (lebar > 1100px) tombol ini nutup / buka menu samping biar tabel (Payroll dll.)
    // dapet layar penuh, dan pilihannya diingat di browser ini. Di HP tetap laci seperti dulu.
    const KUNCI_MENU = 'gg_owner_menu_tutup';
    const desktop = () => !!(window.matchMedia && window.matchMedia('(min-width:1100.1px)').matches);
    const btn = $('btnSidebar');
    const tandaiTombol = () => {
        const tutup = document.body.classList.contains('sb-tutup');
        const d = desktop();
        btn.title = d ? (tutup ? 'Buka menu' : 'Tutup menu, biar tabel lebih lebar') : 'Menu';
        btn.setAttribute('aria-label', btn.title);
        btn.setAttribute('aria-expanded', String(d ? !tutup : document.body.classList.contains('sidebar-open')));
    };
    btn.onclick = () => {
        if (desktop()) {
            const tutup = document.body.classList.toggle('sb-tutup');
            try { localStorage.setItem(KUNCI_MENU, tutup ? '1' : '0'); } catch (e) {}
            // Grafik & kotak yang ngukur lebar sendiri ikut nyesuain.
            try { window.dispatchEvent(new Event('resize')); } catch (e) {}
        } else {
            document.body.classList.toggle('sidebar-open');
        }
        tandaiTombol();
    };
    tandaiTombol();
    window.addEventListener('resize', tandaiTombol);
}

function initBeranda(){
    const today = new Date();
    $('berandaDate').textContent = today.toLocaleDateString('en-US', { weekday:'long', day:'numeric', month:'long', year:'numeric' });

    // Window 48 jam ke belakang supaya shift lintas hari (mis. masuk sore, pulang dini hari) tidak hilang
    const start = new Date(Date.now() - 48 * 60 * 60 * 1000);
    const end = new Date(); end.setHours(23,59,59,999);
    const q = query(
        collection(db, 'absensi'),
        where('ts', '>=', Timestamp.fromDate(start)),
        where('ts', '<=', Timestamp.fromDate(end)),
        orderBy('ts', 'desc')
    );

    if (unsubToday) unsubToday();
    unsubToday = onSnapshot(q, snap => {
        const rows = [];
        snap.forEach(d => rows.push(d.data()));
        try { renderBeranda(rows); } finally { window.ggSiap?.(); }   // PR-CL151
    }, err => {
        window.ggSiap?.();
        console.error('Beranda snapshot error:', err);
    });
}

const TOTAL_KARYAWAN_DEFAULT = 0;
async function getTotalKaryawan(){
    try {
        const snap = await getDocs(collection(db, 'karyawan'));
        if (snap.empty) return TOTAL_KARYAWAN_DEFAULT;
        let n = 0; snap.forEach(d => { if ((d.data()||{}).nonaktif !== true) n++; }); // karyawan nonaktif (resign) tidak dihitung
        return n;
    } catch (e) {
        return TOTAL_KARYAWAN_DEFAULT;
    }
}

// ===== PR-CL83: notice ulang tahun karyawan =====
// tanggalLahir disimpan string 'YYYY-MM-DD'. Yang dipakai cuma tanggal & bulan, jadi
// perbandingannya aman dari zona waktu (ga ada konversi jam sama sekali).
function _ultahInfo(tglLahir, today){
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(tglLahir||'').trim());
    if (!m) return null;
    const thn = +m[1], bln = +m[2], tgl = +m[3];
    if (bln < 1 || bln > 12 || tgl < 1 || tgl > 31) return null;
    // Ulang tahun berikutnya (29 Feb di tahun biasa otomatis jatuh ke 1 Mar oleh Date).
    let next = new Date(today.getFullYear(), bln-1, tgl);
    next.setHours(0,0,0,0);
    if (next < today) next = new Date(today.getFullYear()+1, bln-1, tgl);
    const selisihHari = Math.round((next - today) / 86400000);
    return { selisihHari, umurNanti: next.getFullYear() - thn, tgl, bln };
}
// PR-CL96: salin tanggal-bulan ultah (TANPA tahun) + nama panggilan ke koleksi profil.
// Koleksi profil boleh dibaca semua yang login, jadi ini yang bikin kartu "hari ini X ulang
// tahun" muncul di aplikasi SEMUA karyawan — tanpa nunggu orangnya login duluan, dan tanpa
// membuka data gaji/umur siapa pun. Cuma nulis yang isinya beda, jadi hemat write.
async function syncUltahKeProfil(karyDocs){
    let profilMap = new Map();
    try{
        const ps = await getDocs(collection(db,'profil'));
        ps.forEach(d => profilMap.set(d.id, d.data() || {}));
    }catch(e){ console.warn('baca profil:', e); return; }
    for (const k of karyDocs){
        const nm = k.namaPanggilan || k.nama || '';
        const m = /^\d{4}-(\d{2})-(\d{2})$/.exec(String(k.tanggalLahir || '').trim());
        const cur = profilMap.get(k.uid) || {};
        // Yang sudah resign / tanpa tanggal lahir: bersihkan supaya ga ikut nongol di app tim.
        const mau = (k.nonaktif === true || !m || !nm) ? { ultah: '', ultahNama: '' }
                                                       : { ultah: m[1] + '-' + m[2], ultahNama: nm };
        if ((cur.ultah || '') === mau.ultah && (cur.ultahNama || '') === mau.ultahNama) continue;
        try{ await setDoc(doc(db,'profil',k.uid), mau, { merge: true }); }
        catch(e){ console.warn('sync ultah ' + nm + ':', e); }
    }
}

async function renderUlangTahun(){
    const box = $('ultahBox');
    if (!box) return;
    const today = new Date(); today.setHours(0,0,0,0);
    const snap = await getDocs(collection(db,'karyawan'));
    const _semua = [];
    snap.forEach(d => _semua.push(Object.assign({ uid: d.id }, d.data() || {})));
    try{ await syncUltahKeProfil(_semua); }catch(e){ console.warn('sync ultah:', e); }
    const hariIni = [], segera = [];
    snap.forEach(d => {
        const k = d.data() || {};
        if (k.nonaktif === true) return;                 // yang sudah resign ga usah
        const info = _ultahInfo(k.tanggalLahir, today);
        if (!info) return;
        const nama = k.namaPanggilan || k.nama || '-';
        if (info.selisihHari === 0) hariIni.push({nama, umur: info.umurNanti});
        else if (info.selisihHari <= 2) segera.push({nama, hari: info.selisihHari, tgl: info.tgl, bln: info.bln}); // H-2 aja biar ga kelamaan diumumin
    });
    if (!hariIni.length && !segera.length){ box.classList.add('hidden'); box.innerHTML = ''; return; }
    const BLN = ['Jan','Feb','Mar','Apr','Mei','Jun','Jul','Agu','Sep','Okt','Nov','Des'];
    let h = '';
    if (hariIni.length){
        h += '<div class="ultah-today"><span class="ultah-cake">\u{1F382}</span><span>Hari ini ulang tahun: '
           + hariIni.map(x => '<span class="ultah-name">' + x.nama + '</span> <span class="ultah-age">(' + x.umur + ' th)</span>').join(', ')
           + '</span></div>';
    }
    if (segera.length){
        segera.sort((a,b) => a.hari - b.hari);
        h += '<div class="ultah-next">' + (hariIni.length ? '' : '<span>\u{1F382} Ulang tahun terdekat:</span>')
           + segera.slice(0,4).map(x => '<span><b>' + x.nama + '</b> ' + x.tgl + ' ' + BLN[x.bln-1]
           + ' · ' + (x.hari === 1 ? 'besok' : x.hari + ' hari lagi') + '</span>').join('')
           + '</div>';
    }
    box.innerHTML = h;
    box.classList.remove('hidden');
}

// ===== PR-CL93: pengajuan kasbon dari karyawan =====
// Muncul di Beranda kalau ada yang status 'menunggu'. Disetujui -> jumlahnya DITAMBAHKAN
// ke potonganBulan[yyyymm] (bukan ditimpa), jadi cicilan yang sudah ada tidak ketimpa.
function __kbRpO(n){ return 'Rp ' + Math.round(n || 0).toLocaleString('id-ID'); }
async function renderKasbonRequests(){
    const box = $('kasbonBox');
    if (!box) return;
    const snap = await getDocs(collection(db, 'karyawan'));
    const pend = [];
    snap.forEach(d => {
        const k = d.data() || {};
        const r = k.kasbonRequest;
        if (!r || r.status !== 'menunggu') return;
        pend.push({ uid: d.id, nama: k.namaPanggilan || k.nama || '-', req: r,
                    potonganSekarang: (k.potonganBulan && k.potonganBulan[r.yyyymm]) ? Number(k.potonganBulan[r.yyyymm]) || 0 : 0 });
    });
    if (!pend.length){ box.classList.add('hidden'); box.innerHTML = ''; return; }
    box.innerHTML = '<div class="ultah-today"><span class="ultah-cake">\u{1F4B5}</span><span>Pengajuan kasbon: <b>' + pend.length + '</b> menunggu persetujuan</span></div>'
      + pend.map(function(p){
          return '<div class="ultah-next" style="align-items:center;gap:8px;border-top:1px solid var(--gg-border);padding-top:8px;margin-top:8px">'
            + '<span><b>' + p.nama + '</b> minta <b style="color:#fcd34d">' + __kbRpO(p.req.jumlah) + '</b>'
            + (p.req.alasan ? ' &middot; <i>' + p.req.alasan + '</i>' : '')
            + ' &middot; periode ' + (p.req.periodeLabel || p.req.yyyymm) + '</span>'
            + '<button class="btn btn-sm btn-success kb-ok" data-uid="' + p.uid + '" style="margin-top:0;width:auto;display:inline-block">Setujui</button>'
            + '<button class="btn btn-sm btn-ghost kb-no" data-uid="' + p.uid + '" style="margin-top:0">Tolak</button>'
            + '</div>';
        }).join('');
    box.classList.remove('hidden');
    window.__kbPend = pend;
    box.querySelectorAll('.kb-ok').forEach(b => { b.onclick = () => putusKasbon(b.dataset.uid, true); });
    box.querySelectorAll('.kb-no').forEach(b => { b.onclick = () => putusKasbon(b.dataset.uid, false); });
}
async function putusKasbon(uid, setuju){
    const p = (window.__kbPend || []).find(x => x.uid === uid);
    if (!p) return;
    const r = p.req;
    if (setuju){
        const inp = prompt('Setujui kasbon ' + p.nama + ' — ' + __kbRpO(r.jumlah) + '\n\nJumlah yang disetujui (boleh diubah):', String(r.jumlah));
        if (inp === null) return;
        const jumlah = Math.max(0, parseInt(String(inp).replace(/[^0-9]/g, ''), 10) || 0);
        if (!jumlah) return;
        // DITAMBAH ke potongan yang sudah ada (mis. cicilan berjalan), bukan menimpa.
        const potBaru = (p.potonganSekarang || 0) + jumlah;
        if (!confirm('Potongan ' + p.nama + ' periode ' + (r.periodeLabel || r.yyyymm) + ' jadi '
            + __kbRpO(potBaru) + (p.potonganSekarang ? ' (cicilan lama ' + __kbRpO(p.potonganSekarang) + ' + kasbon ' + __kbRpO(jumlah) + ')' : '')
            + '.\n\nLanjut?')) return;
        try{
            await setDoc(doc(db, 'karyawan', uid), {
                potonganBulan: { [r.yyyymm]: potBaru },
                kasbonRequest: Object.assign({}, r, { status: 'disetujui', disetujuiJumlah: jumlah, decidedAt: Date.now() })
            }, { merge: true });
        }catch(e){ alert('Gagal menyetujui: ' + (e.message || e)); return; }
    } else {
        const alasan = prompt('Tolak kasbon ' + p.nama + '.\nCatatan buat dia (opsional):', '');
        if (alasan === null) return;
        try{
            await setDoc(doc(db, 'karyawan', uid), {
                kasbonRequest: Object.assign({}, r, { status: 'ditolak', catatanOwner: String(alasan || '').trim(), decidedAt: Date.now() })
            }, { merge: true });
        }catch(e){ alert('Gagal menolak: ' + (e.message || e)); return; }
    }
    try{ await renderKasbonRequests(); }catch(e){}
}

async function renderBeranda(rows){
    try{ await renderHadirFloating(rows); }catch(e){ console.warn('hadir floating err', e); }
    try{ await renderUlangTahun(); }catch(e){ console.warn('ultah err', e); }
    try{ await renderKasbonRequests(); }catch(e){ console.warn('kasbon err', e); }
    // PR-CL127: antrian ACC lembur (owner juga penyetuju). Dibaca paling sering tiap 60 detik.
    try{
      if (!window.__lemburAccAt || Date.now() - window.__lemburAccAt > 60000){
        window.__lemburAccAt = Date.now();
        await renderLemburHariIni($('lemburAccBox'), { sesudahPutus: () => { window.__lemburAccAt = 0; } });
        await renderAntrianIzin($('izinAccBox'));   // PR-CL147
        await renderAntrianLapor($('laporAccBox'));   // PR-CL153
      }
    }catch(e){ console.warn('lembur acc err', e); }
    // PR-CL141: Istirahat Bareng — owner bisa mulai per divisi + rekap & yang istirahat susulan.
    try{
      if (!window.__barengAt || Date.now() - window.__barengAt > 60000){
        window.__barengAt = Date.now();
        await renderIstirahatBareng($('barengBox'), { sesudah: () => { window.__barengAt = 0; return renderBarengPantau($('barengPantauBox')); } });
        await renderBarengPantau($('barengPantauBox'));
      }
    }catch(e){ console.warn('istirahat bareng err', e); }
    const total = await getTotalKaryawan();
    const clockInSet = new Set();
    const stat = { clock_in:0, clock_out:0, break_in:0, break_out:0, overtime_in:0, overtime_out:0 };
    let inRuko = 0, outRuko = 0;

    // Hitung "hari ini" saja (events di-load window 48 jam untuk handle shift lintas hari,
    // tapi statistik beranda harus strict tanggal hari ini)
    const _today0 = new Date(); _today0.setHours(0,0,0,0);
    const _todayMs = _today0.getTime();
    function _isToday(r){
        const ms = (r && r.ts && r.ts.toMillis) ? r.ts.toMillis() : 0;
        return ms >= _todayMs;
    }
    rows.forEach(r => {
        if (!_isToday(r)) return;
        if (stat[r.tipe] !== undefined) stat[r.tipe]++;
        if (r.tipe === 'clock_in') {
            if (r.uid) clockInSet.add(r.uid);
            else if (r.email) clockInSet.add(r.email);
            if (r.inRadius === true) inRuko++;
            else if (r.inRadius === false) outRuko++;
        }
    });
    const hadir = clockInSet.size;
    const belum = Math.max(total - hadir, 0);

    $('berandaStats').innerHTML =
        '<div class="stat st-hadir"><b>' + hadir + '/' + total + '</b><small>Clocked In</small></div>' +
        '<div class="stat st-in"><b>' + stat.clock_in + '</b><small>Total Clock In</small></div>' +
        '<div class="stat st-out"><b>' + stat.clock_out + '</b><small>Clock Out</small></div>' +
        '<div class="stat st-ot"><b>' + stat.overtime_in + '</b><small>OT In</small></div>' +
        '<div class="stat st-otout"><b>' + stat.overtime_out + '</b><small>OT Out</small></div>' +
        '<div class="stat st-radius' + (outRuko ? ' is-alert' : '') + '"><b>' + outRuko + '</b><small>Out of Radius</small></div>';

    const ctx1 = document.getElementById('chartHadir');
    if (ctx1 && window.Chart) {
        // Snapshot fires repeatedly: update the existing chart in place (no replayed animation).
        if (chartHadir && chartHadir.canvas === ctx1) {
            chartHadir.data.datasets[0].data = [hadir, belum];
            chartHadir.update('none');
        } else {
        if (chartHadir) chartHadir.destroy();
        chartHadir = new Chart(ctx1, {
            type: 'doughnut',
            data: {
                labels: ['Clocked In', 'Pending'],
                datasets: [{ data: [hadir, belum], backgroundColor: ['#10b981', '#33312d'], borderWidth: 0 }]
            },
            options: { plugins:{ legend:{ position:'bottom' } }, cutout:'65%' }
        });
        }
        $('capHadir').textContent = hadir + ' dari ' + total + ' karyawan sudah Clock In hari ini';
    }

    const ctx2 = document.getElementById('chartLokasi');
    if (ctx2 && window.Chart) {
        if (chartLokasi && chartLokasi.canvas === ctx2) {
            chartLokasi.data.datasets[0].data = [inRuko, outRuko];
            chartLokasi.update('none');
        } else {
        if (chartLokasi) chartLokasi.destroy();
        chartLokasi = new Chart(ctx2, {
            type: 'doughnut',
            data: {
                labels: ['In Office', 'Out of Radius'],
                datasets: [{ data: [inRuko, outRuko], backgroundColor: ['#10b981', '#ef4444'], borderWidth: 0 }]
            },
            options: { plugins:{ legend:{ position:'bottom' } }, cutout:'65%' }
        });
        }
        $('capLokasi').textContent = inRuko + ' di ruko \u00B7 ' + outRuko + ' luar lokasi';
    }

    const tb = document.querySelector('#tblToday tbody');
    tb.innerHTML = '';
    if (!rows.length) {
        $('emptyToday').textContent = 'No attendance activity today';
        return;
    }
    $('emptyToday').textContent = '';
    rows.slice(0, 20).forEach(r => {
        const t = r.ts && r.ts.toDate ? r.ts.toDate() : new Date();
        const jam = t.toLocaleTimeString('en-US', { hour:'2-digit', minute:'2-digit' });
        const nama = r.nama || (r.email ? r.email.split('@')[0] : '-');
        let badge = '';
        if (r.inRadius === true) badge = '<span class="badge-loc badge-in">In Office'+(r.jarak!=null?' '+r.jarak+'m':'')+'</span>';
        else if (r.inRadius === false) badge = '<span class="badge-loc badge-out">Out '+(r.jarak!=null?r.jarak+'m':'')+'</span>';
        else badge = '<span class="muted">-</span>';
        const tr = document.createElement('tr');
        if (r.inRadius === false) tr.style.background = '#3b1d1d';
        tr.innerHTML = '<td>'+jam+'</td><td>'+nama+'</td><td>'+(TIPE[r.tipe]||r.tipe)+'</td><td>'+badge+'</td>';
        tb.appendChild(tr);
    });
    renderWorkingNowWithFetch(rows);
}

async function loadData() {
    try {
        const from = new Date($('dateFrom').value + 'T00:00:00');
        const to = new Date($('dateTo').value + 'T23:59:59.999');
        const q = query(collection(db, 'absensi'),
                        where('ts', '>=', Timestamp.fromDate(from)),
                        where('ts', '<=', Timestamp.fromDate(to)),
                        orderBy('ts', 'desc'));
        const snap = await getDocs(q);
        const rows = []; const karyawanSet = new Set();
        snap.forEach(d => { const x = Object.assign({_id:d.id}, d.data()); rows.push(x); if (x.email) karyawanSet.add(x.email); });

        const sel = $('selKaryawan'); const prev = sel.value;
        sel.innerHTML = '<option value="">All</option>';
        [...karyawanSet].sort().forEach(e => {
            const o = document.createElement('option'); o.value = e; o.textContent = e; sel.appendChild(o);
        });
        sel.value = prev;

        const fEmail = $('selKaryawan').value, fType = $('selType').value;
        const fLoc = $('selLocation') ? $('selLocation').value : '';
        const filtered = rows.filter(r => {
            if (fEmail && r.email !== fEmail) return false;
            if (fType && r.tipe !== fType) return false;
            if (fLoc === 'out' && r.inRadius !== false) return false;
            if (fLoc === 'in' && r.inRadius !== true) return false;
            return true;
        });
        cachedRows = filtered;
        renderStats(filtered);
        renderTable(filtered);
    } catch (err) {
        console.error('loadData error:', err);
        alert('Failed to load data: ' + (err.message || err));
    }
}

function renderStats(rows) {
    const stat = { clock_in:0, clock_out:0, break_in:0, break_out:0, overtime_in:0, overtime_out:0 };
    let outCount = 0;
    rows.forEach(r => {
        if (stat[r.tipe] !== undefined) stat[r.tipe]++;
        if (r.inRadius === false) outCount++;
    });
    $('stats').innerHTML =
        '<div class="stat"><b>'+stat.clock_in+'</b><small>Clock In</small></div>'+
        '<div class="stat"><b>'+stat.clock_out+'</b><small>Clock Out</small></div>'+
        '<div class="stat"><b>'+stat.overtime_in+'</b><small>Overtime In</small></div>'+
        '<div class="stat"><b>'+stat.overtime_out+'</b><small>Overtime Out</small></div>'+
        '<div class="stat"><b>'+rows.length+'</b><small>Total Records</small></div>'+
        '<div class="stat" style="background:#3b1d1d"><b style="color:#dc2626">'+outCount+'</b><small>Out of Radius</small></div>';
}

function renderTable(rows) {
    const tb = document.querySelector('#tblAbsen tbody');
    tb.innerHTML = '';
    if (!rows.length) { $('emptyMsg').textContent = 'No data in this range'; return; }
    $('emptyMsg').textContent = '';
    rows.forEach(r => {
        if (r.tipe === 'break_in' || r.tipe === 'break_out') return; // PR-CL04 sembunyikan event Istirahat/Selesai Istirahat dari tabel
        const t = r.ts && r.ts.toDate ? r.ts.toDate() : new Date();
        const tanggal = t.toLocaleDateString('en-US', { day:'2-digit', month:'2-digit', year:'numeric' });
        const jam = t.toLocaleTimeString('en-US', { hour:'2-digit', minute:'2-digit', second:'2-digit' });
        const loc = r.lokasi
            ? '<a href="https://www.google.com/maps?q='+r.lokasi.lat+','+r.lokasi.lng+'" target="_blank" rel="noopener">Map</a>'
            : '<span class="muted">-</span>';
        const img = (r.fotoSelfie || r.foto)
            ? '<img src="'+(r.fotoSelfie || r.foto)+'" alt="foto" style="width:48px;height:48px;object-fit:cover;border-radius:6px;cursor:pointer" onclick="document.getElementById(\'modalImg\').src=this.src;document.getElementById(\'photoModal\').classList.add(\'show\')">'
            : '<span class="muted">-</span>';
        const tipeLabel = TIPE[r.tipe] || r.tipe || '-';
        const nama = r.nama || (r.email ? r.email.split('@')[0] : '-');
        let badge = '';
        if (r.inRadius === true) {
            badge = '<span class="badge-loc badge-in">\uD83D\uDFE2 In Office ('+(r.jarak!=null?r.jarak+'m':'')+')</span>';
        } else if (r.inRadius === false) {
            badge = '<span class="badge-loc badge-out">\uD83D\uDD34 Out of Radius ('+(r.jarak!=null?r.jarak+'m':'')+')</span>';
        } else {
            badge = '<span class="muted" style="font-size:11px">-</span>';
        }
        const tr = document.createElement('tr');
        if (r.inRadius === false) tr.style.background = '#3b1d1d';
        const isoTs = r.ts && r.ts.toDate ? r.ts.toDate().toISOString() : '';
        const jamHHMMSS = (r.ts && r.ts.toDate) ? (()=>{ const d=r.ts.toDate(); const hh=String(d.getHours()).padStart(2,'0'); const mi=String(d.getMinutes()).padStart(2,'0'); const ss=String(d.getSeconds()).padStart(2,'0'); return hh+':'+mi+':'+ss; })() : '';
        const tanggalYMD = (r.ts && r.ts.toDate) ? (()=>{ const d=r.ts.toDate(); return d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0'); })() : '';
        const tipeOpts = ['clock_in','clock_out','break_in','break_out','overtime_in','overtime_out']
            .map(v=>'<option value="'+v+'"'+(v===(r.tipe||'')?' selected':'')+'>'+(TIPE[v]||v)+'</option>').join('');
        tr.innerHTML = '<td><input type="date" class="kh-edit-tgl" data-id="'+(r._id||'')+'" value="'+tanggalYMD+'"></td>'+
            '<td><input type="text" inputmode="numeric" maxlength="5" placeholder="--:--" class="kh-edit-jam" data-id="'+(r._id||'')+'" value="'+(jamHHMMSS||'').slice(0,5)+'"></td>'+
            '<td>'+nama+'</td>'+
            '<td><select class="kh-edit-tipe" data-id="'+(r._id||'')+'">'+tipeOpts+'</select></td>'+
            '<td>'+badge+'</td><td>'+loc+'</td><td>'+img+'</td>'+
            '<td class="col-aksi-kh">'+
                '<button class="btn-link btn-hapus-absen" data-id="'+(r._id||'')+'" data-nama="'+nama+'" data-tipe="'+(r.tipe||'')+'" data-ts="'+isoTs+'" style="color:#dc2626">🗑️ Hapus</button>'+
            '</td>';
        tb.appendChild(tr);
    });
    // Inline edit: jam (waktu)
    document.querySelectorAll('.kh-edit-jam').forEach(inp=>{
        inp._origVal = inp.value;
        inp.onchange = async ()=>{
            const id = inp.dataset.id;
            const tglInput = document.querySelector('.kh-edit-tgl[data-id="'+id+'"]');
            const tglVal = tglInput ? tglInput.value : '';
            const jamVal = inp.value;
            if(!id || !tglVal || !jamVal){ alert('Tanggal/Jam tidak valid'); inp.value = inp._origVal; return; }
            try{
                const newDate = new Date(tglVal + 'T' + jamVal);
                if(isNaN(newDate.getTime())){ alert('Format jam tidak valid'); inp.value = inp._origVal; return; }
                inp.classList.add('kh-saving');
                await updateDoc(doc(db,'absensi', id), { ts: Timestamp.fromDate(newDate), editedByOwner: true, editedAt: serverTimestamp() });
                inp.classList.remove('kh-saving'); inp.classList.add('kh-saved');
                setTimeout(()=>inp.classList.remove('kh-saved'), 1200);
                inp._origVal = inp.value;
                try{ const cidx = cachedRows.findIndex(r=>r._id===id); if(cidx>=0) cachedRows[cidx].ts = Timestamp.fromDate(newDate); }catch(e){}
            }catch(err){
                console.error('inline edit jam err', err);
                inp.classList.remove('kh-saving');
                alert('Gagal simpan jam: '+(err.message||err));
                inp.value = inp._origVal;
            }
        };
    });
    document.querySelectorAll('.kh-edit-tgl').forEach(inp=>{
        inp._origVal = inp.value;
        inp.onchange = ()=>{
            const id = inp.dataset.id;
            const jamInput = document.querySelector('.kh-edit-jam[data-id="'+id+'"]');
            if(jamInput) jamInput.dispatchEvent(new Event('change'));
        };
    });
    document.querySelectorAll('.kh-edit-tipe').forEach(sel=>{
        sel._origVal = sel.value;
        sel.onchange = async ()=>{
            const id = sel.dataset.id;
            const newTipe = sel.value;
            if(!id || !newTipe){ sel.value = sel._origVal; return; }
            try{
                sel.classList.add('kh-saving');
                await updateDoc(doc(db,'absensi', id), { tipe: newTipe, editedByOwner: true, editedAt: serverTimestamp() });
                sel.classList.remove('kh-saving'); sel.classList.add('kh-saved');
                setTimeout(()=>sel.classList.remove('kh-saved'), 1200);
                sel._origVal = sel.value;
                try{ const cidx = cachedRows.findIndex(r=>r._id===id); if(cidx>=0) cachedRows[cidx].tipe = newTipe; }catch(e){}
            }catch(err){
                console.error('inline edit tipe err', err);
                sel.classList.remove('kh-saving');
                alert('Gagal simpan tipe: '+(err.message||err));
                sel.value = sel._origVal;
            }
        };
    });
    document.querySelectorAll('.btn-hapus-absen').forEach(b=>{
        b.onclick = ()=> openDeleteAbsen(b.dataset.id, b.dataset.nama, b.dataset.tipe, b.dataset.ts);
    });
}

function exportCSV() {
    if (!cachedRows.length) { alert('No data to export'); return; }
    const header = ['Date','Time','Name','Email','Type','Location Status','Distance(m)','Latitude','Longitude','Accuracy(m)','SizeKB','PhotoURL','BreakFilledAtCheckout','AutoCut1h','EarlyReason'];
    const lines = [header.join(',')];
    cachedRows.forEach(r => {
        const t = r.ts && r.ts.toDate ? r.ts.toDate() : new Date();
        const tanggal = t.toLocaleDateString('en-US');
        const jam = t.toLocaleTimeString('en-US');
        const lat = r.lokasi ? r.lokasi.lat : '';
        const lng = r.lokasi ? r.lokasi.lng : '';
        const acc = r.lokasi ? r.lokasi.acc : '';
        const statusLok = r.inRadius === true ? 'In Office' : (r.inRadius === false ? 'Out of Radius' : '');
        const jarak = r.jarak != null ? r.jarak : '';
        const cells = [tanggal, jam, r.nama || '', r.email || '', TIPE[r.tipe] || r.tipe || '', statusLok, jarak, lat, lng, acc, r.sizeKB || '', (r.fotoSelfie || r.foto) || '', r.breakFilledAtCheckout ? 'Yes' : '', r.autoCutByCheckout ? 'Yes' : '', r.alasanEarly || ''];
        lines.push(cells.map(c => '"'+String(c).replace(/"/g, '""')+'"').join(','));
    });
    const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = 'absensi_'+$('dateFrom').value+'_to_'+$('dateTo').value+'.csv';
    document.body.appendChild(a); a.click(); document.body.removeChild(a);
    URL.revokeObjectURL(url);
}

async function loadKaryawanList(){
    try {
        const snap = await getDocs(collection(db,'karyawan'));
        const tb = document.querySelector('#tblKaryawan tbody');
        tb.innerHTML = '';
        if (snap.empty) {
            $('emptyKaryawan').textContent = 'Belum ada karyawan terdaftar. Minta karyawan daftar via halaman login (pakai kode pendaftaran).';
            return;
        }
        $('emptyKaryawan').textContent = '';
        const rows = [];
        snap.forEach(d => rows.push({id:d.id, ...d.data()}));
        rows.sort((a,b)=>(a.nama||'').localeCompare(b.nama||''));
        // === Jadwal Libur Mingguan (ringkasan + kuota) ===
        (function(){
          const _tbl = document.getElementById('tblKaryawan');
          const _wrap = _tbl ? _tbl.closest('.card') : null;
          let _box = document.getElementById('liburSchedule');
          if (!_box && _wrap && _wrap.parentElement){ _box=document.createElement('div'); _box.id='liburSchedule'; _box.className='card'; _wrap.parentElement.insertBefore(_box, _wrap); }
          if (!_box) return;
          const byDay=[[],[],[],[],[],[],[]];
          rows.forEach(r => { if (r.nonaktif===true) return; if (r.liburHari!=null){ const h=Number(r.liburHari); if(h>=0&&h<=6) byDay[h].push(r.namaPanggilan||r.nama||'?'); } });
          window.__liburByDay = byDay;
          // PR-CL133: tombol langsung ke Pantau Tim (tempat tukar / ganti libur), biar ga nyari-nyari link.
          let html='<div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;margin:0 0 8px"><h3 style="margin:0">🌴 Jadwal Libur Mingguan <small class="muted" style="font-weight:400;font-size:12px">— maks '+LIBUR_MAX+'/hari, ga dianggap mangkir</small></h3><a class="btn btn-sm btn-secondary" href="spv.html#liburBox" title="Tukar libur sekali atau ganti hari libur tetap (Pantau Tim)">✏️ Atur Libur</a></div><div style="display:flex;flex-wrap:wrap;gap:8px">';
          for (let h=0;h<7;h++){ const full=byDay[h].length>=LIBUR_MAX; const col=byDay[h].length===0?'#6b7280':full?'#f97316':'#9ca3af'; html+='<div style="flex:1 1 120px;min-width:110px;padding:8px 10px;border:1px solid #2a2a2a;border-radius:10px;background:#141414"><div style="font-size:12px;font-weight:700;color:'+col+'">'+LIBUR_HARI[h]+' ('+byDay[h].length+'/'+LIBUR_MAX+')</div><div style="font-size:12px;color:#d1d5db;margin-top:2px">'+(byDay[h].length?byDay[h].join(', '):'<span class="muted">—</span>')+'</div></div>'; }
          html+='</div>';
          // PR-CL94: hari libur yang sudah ditetapkan sifatnya permanen — usulan dari orang
          // yang SUDAH punya liburHari diabaikan (sisa data lama), biar banner ga rame palsu.
          const _pend = rows.filter(r=>r.liburRequestPending===true && r.nonaktif!==true && r.liburHari==null);
          if (_pend.length){
            html += '<div style="margin-top:10px;padding:9px 12px;border:1px solid #a16207;border-radius:10px;background:#3a2f12;font-size:12.5px;color:#fcd34d">📩 <b>'+_pend.length+' usulan libur nunggu di-assign:</b> ' + _pend.map(r=>{ const rq=Array.isArray(r.liburRequest)?r.liburRequest:[]; return (r.namaPanggilan||r.nama||'?')+' ('+rq.map(x=>LIBUR_HARI[Number(x)]).join('›')+')'; }).join(' · ') + ' — buka <b>Edit</b> karyawannya buat nentuin harinya.</div>';
          }
          _box.innerHTML=html;
          // PR-CL132: tukar libur 30 hari ke depan — dicatat SPV / owner di halaman Pantau Tim.
          const _hariIniL = new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Jakarta' });
          const _sampaiL = new Date(Date.now() + 30 * 86400000).toLocaleDateString('sv-SE', { timeZone: 'Asia/Jakarta' });
          const _fmtL = s => new Date(s + 'T12:00:00+07:00').toLocaleDateString('id-ID', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'Asia/Jakarta' });
          const _escL = v => String(v == null ? '' : v).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
          liburTukarDaftar(_hariIniL, _sampaiL).then(list => {
            const el = document.createElement('div');
            el.style.cssText = 'margin-top:10px;font-size:12.5px;color:var(--gg-muted);line-height:1.6';
            el.innerHTML = (list.length ? '🔄 <b style="color:var(--gg-info-t)">Tukar libur:</b> ' + list.map(t => _escL(t.nama) + ' (' + _fmtL(t.tanggal_asal) + ' → ' + _fmtL(t.tanggal_libur) + ')').join(' · ') + '<br>' : '')
              + 'Tukar libur &amp; ganti libur tetap bisa diatur SPV / owner di <a href="spv.html">Pantau Tim</a> — langsung sinkron ke briefing WMS.';
            _box.appendChild(el);
          }).catch(e => console.warn('tukar libur:', e));
        })();
        // === Auto-isi default buat yang belum punya: ID (GG-####), jam kerja 9, base 100rb, tanggal join ===
        let _maxKid = 0;
        rows.forEach(r => { const m = /^GG-(\d+)$/i.exec(r.idKaryawan || ''); if (m){ const n = parseInt(m[1],10); if (n > _maxKid) _maxKid = n; } });
        for (const r of rows){
            const patch = {};
            let _idBumped = false;
            if (!r.idKaryawan && !r.nik){ _maxKid++; patch.idKaryawan = 'GG-' + String(_maxKid).padStart(4,'0'); _idBumped = true; }
            if (!r.jamKerja)    patch.jamKerja = 9;          // default 9 jam/hari (kecuali owner sudah set)
            if (!r.baseHarian)  patch.baseHarian = 100000;   // default base 100rb, nempel sampai owner edit
            if (!r.tanggalJoin) patch.tanggalJoin = r.createdAt || Timestamp.fromDate(new Date()); // tanggal join otomatis
            // Backfill email dari event absensi kalau record-nya kosong (email "nyasar" saat setup akun). Self-healing.
            if (!(r.email||'').trim() && r.nonaktif !== true){
                try {
                    const _ea = await getDocs(query(collection(db,'absensi'), where('uid','==', r.id), limit(5)));
                    let _em = ''; _ea.forEach(d => { const e = (d.data()||{}).email; if (e && String(e).trim() && !_em) _em = String(e).trim(); });
                    if (_em){ patch.email = _em; r.email = _em; }
                } catch(e){ console.warn('Backfill email gagal untuk', r.id, e); }
            }
            if (Object.keys(patch).length){
                try { await setDoc(doc(db,'karyawan', r.id), patch, { merge:true }); Object.assign(r, patch); }
                catch(e){ console.warn('Auto-isi default gagal untuk', r.id, e); if (_idBumped) _maxKid--; }
            }
        }
        // Foto profil: ambil dari koleksi 'profil' (foto yang diupload karyawan sendiri),
        // fallback ke photoURL lama di doc karyawan. Per-doc getDoc (pola sama dgn avatar dashboard).
        const fotoByUid = {};
        await Promise.all(rows.map(async r => {
            try { const p = await getDoc(doc(db,'profil', r.id)); if (p.exists() && p.data().foto) fotoByUid[r.id] = p.data().foto; }
            catch(e){}
        }));
        // Aktif dulu (urut nama), lalu Nonaktif/resign dikelompokin di bawah (redup + bisa di-collapse, default keumpet biar rapi).
        rows.sort((a,b)=> ((a.nonaktif===true)?1:0) - ((b.nonaktif===true)?1:0));
        const _nonaktifCount = rows.filter(r=>r.nonaktif===true).length;
        let _no = 0, _sepInserted = false;
        rows.forEach((x) => {
            const isNon = (x.nonaktif===true);
            if (isNon && !_sepInserted){
                _sepInserted = true;
                const sep = document.createElement('tr');
                sep.className = 'kry-nonaktif-sep';
                sep.style.cursor = 'pointer';
                sep.innerHTML = '<td colspan="11" style="padding:9px 12px;background:#161616;border-top:2px solid #2a2a2a;color:#9ca3af;font-size:12.5px;font-weight:600">'
                  + '<span class="kry-non-caret">▸</span> Nonaktif / Resign (' + _nonaktifCount + ') — klik buat lihat/sembunyikan</td>';
                sep.onclick = () => {
                    const rowsN = tb.querySelectorAll('.kry-nonaktif-row');
                    const show = rowsN.length && rowsN[0].style.display === 'none';
                    rowsN.forEach(r => r.style.display = show ? '' : 'none');
                    const c = sep.querySelector('.kry-non-caret'); if (c) c.textContent = show ? '▾' : '▸';
                };
                tb.appendChild(sep);
            }
            const idDisplay = x.idKaryawan || x.nik || '-';
            const jamKerja = x.jamKerja || 9;
            const tr = document.createElement('tr');
            if (isNon){ tr.className = 'kry-nonaktif-row'; tr.style.opacity = '.55'; tr.style.display = 'none'; }
            _no++;
            const tj = x.tanggalJoin ? (x.tanggalJoin.toDate ? x.tanggalJoin.toDate() : new Date(x.tanggalJoin)) : null;
            const tjStr = tj ? tj.toLocaleDateString('id-ID',{day:'2-digit',month:'short',year:'numeric'}) : '-';
            // Nama tampilan dgn fallback berlapis: doc kosong tetap kebaca (pakai email) + jelas perlu dilengkapi.
            const dispNama = x.full_name || x.nama || (x.email ? x.email.split('@')[0] : '') || '(belum ada data)';
            const dispPgl = x.namaPanggilan || x.nama || '-';
            // Avatar: foto profil karyawan (koleksi profil) > photoURL lama > inisial.
            const _foto = fotoByUid[x.id] || x.photoURL || '';
            const _ini = (dispNama.trim().charAt(0) || '?').toUpperCase();
            const avatar = _foto
                ? '<img src="'+_foto+'" alt="" loading="lazy" style="width:36px;height:36px;border-radius:50%;object-fit:cover;display:block;border:1px solid var(--gg-border,#403d37)">'
                : '<span style="width:36px;height:36px;border-radius:50%;background:var(--gg-surface-2,#33312d);color:var(--gg-muted,#a8a399);display:flex;align-items:center;justify-content:center;font-weight:700;font-size:14px;border:1px solid var(--gg-border,#403d37)">'+_ini+'</span>';
            const liburCell = (x.liburHari!=null)
                ? '<span class="tag" style="background:#12291f;color:#6ee7b7;white-space:nowrap" title="Hari libur mingguan">🌴 '+LIBUR_HARI[Number(x.liburHari)]+'</span>'
                : '<span class="muted">—</span>';
            tr.innerHTML = '<td>'+_no+'</td>'+
              '<td style="width:44px;padding-right:0">'+avatar+'</td>'+
              '<td><span class="kry-nama-link" data-uid="'+x.id+'" style="cursor:pointer;color:#f97316;text-decoration:underline;">'+dispNama+'</span>'+((!x.updatedAt)?' <span class="tag warn" title="Karyawan baru / belum direview owner. Klik Edit untuk cek gaji & jam kerja.">baru</span>':'')+(x.nonaktif===true?' <span class="tag" title="Sudah resign / dinonaktifkan. Tidak muncul di absensi harian & laporan Telegram.">Nonaktif</span>':'')+'</td>'+
              '<td><span style="color:var(--gg-text-2)">'+dispPgl+'</span></td>'+
              '<td>'+liburCell+'</td>'+
              '<td>'+(x.email||'-')+'</td>'+
              '<td>'+(x.phone||'-')+'</td>'+
              '<td>'+idDisplay+'</td>'+
              '<td>'+jamKerja+' jam</td>'+
              '<td>'+tjStr+'</td>'+
              '<td><button class="btn-link btn-edit-kar" data-uid="'+x.id+'">Edit</button> <button class="btn-link btn-del-kar" data-uid="'+x.id+'" data-nama="'+(x.nama||'')+'" style="color:#dc2626">Hapus</button></td>';
            tb.appendChild(tr);
        });
        document.querySelectorAll('.btn-edit-kar').forEach(b => {
            b.onclick = () => openEditKaryawan(b.dataset.uid);
        });
        document.querySelectorAll('.kry-nama-link').forEach(s => {
            s.onclick = () => showProfilKaryawan(s.dataset.uid);
        });
        document.querySelectorAll('.btn-del-kar').forEach(b => {
            b.onclick = () => deleteKaryawan(b.dataset.uid, b.dataset.nama);
        });
    } catch(e){ console.error('loadKaryawanList:', e); }
}

// Cek apakah panggilan (huruf kecil) sudah dipakai karyawan lain. excludeUid = lewati dirinya sendiri.
async function panggilanTaken(pgValue, excludeUid){
    const snap = await getDocs(collection(db,'karyawan'));
    let taken = false;
    snap.forEach(d => {
        if (d.id === excludeUid) return;
        const dd = d.data() || {};
        const other = String(dd.nama || dd.namaPanggilan || '').trim().toLowerCase();
        if (other && other === pgValue) taken = true;
    });
    return taken;
}

// Form tambah manual sudah dipensiunkan dari UI (karyawan daftar sendiri pakai kode).
// Handler dibiarkan dengan guard supaya tidak error kalau elemennya tidak ada.
const _formAddUser = $('formAddUser');
if (_formAddUser) _formAddUser.onsubmit = async (e) => {
    e.preventDefault();
    const btn = $('btnAddUser');
    const nama = $('newNama').value.trim();
    const email = $('newEmail').value.trim();
    const phone = $('newPhone').value.trim();
    const idKaryawanRaw = $('newIdKaryawan').value.trim();
    const jamKerja = parseInt($('newJamKerja').value, 10) || 9;
  const baseHarian = parseInt(($('newBaseHarian')&&$('newBaseHarian').value)||'0', 10) || 0;
    const password = $('newPassword').value;
        const tanggalJoinVal = $('newTanggalJoin') ? $('newTanggalJoin').value : '';
    if (!nama || !email || !password) { alert('Name, Email, Password are required.'); return; }
    if (password.length < 6) { alert('Password must be at least 6 characters.'); return; }
    // Nama panggilan (identitas sync WMS): satu kata huruf kecil, unik.
    const pg = normalizePanggilan($('newNamaPanggilan') ? $('newNamaPanggilan').value : '');
    if (!pg.ok) { alert(pg.error); return; }
    btn.disabled = true;
    btn.textContent = 'Adding...';
    let secondaryApp = null;
    try {
        if (await panggilanTaken(pg.value, null)) { alert('Nama panggilan "' + pg.value + '" sudah dipakai karyawan lain. Pilih panggilan lain.'); return; }
        // Init secondary app supaya session owner tidak terganggu
        secondaryApp = initializeApp(firebaseConfig, 'Secondary_' + Date.now());
        const secondaryAuth = getAuth(secondaryApp);
        const cred = await createUserWithEmailAndPassword(secondaryAuth, email, password);
        const uid = cred.user.uid;
        // Tulis ke Firestore koleksi 'karyawan'. nama = panggilan (dibaca WMS), full_name = nama lengkap.
        await setDoc(doc(db,'karyawan',uid), {
            uid, email, nama: pg.value, namaPanggilan: pg.value, full_name: nama,
            phone: phone || '',
            idKaryawan: idKaryawanRaw || ('EMP-' + Math.random().toString(36).slice(2,6).toUpperCase()),
            jamKerja: jamKerja,
            baseHarian: baseHarian,
            tanggalJoin: tanggalJoinVal ? Timestamp.fromDate(new Date(tanggalJoinVal)) : null,
            createdAt: serverTimestamp()
        }, {merge:true});
        await authSignOut(secondaryAuth);
        await deleteApp(secondaryApp);
        secondaryApp = null;
        alert('Karyawan ' + nama + ' added successfully.');
        $('formAddUser').reset(); if ($('newTanggalJoin')) $('newTanggalJoin').value='';
        $('newPassword').value = 'Goodgems2026';
        $('newJamKerja').value = 8;
      if ($('newBaseHarian')) $('newBaseHarian').value = '';
        loadKaryawanList();
    } catch (err) {
        console.error('Add user error:', err);
        let msg = err.message || String(err);
        if (err.code === 'auth/email-already-in-use') msg = 'Email already registered.';
        else if (err.code === 'auth/invalid-email') msg = 'Invalid email format.';
        else if (err.code === 'auth/weak-password') msg = 'Password too weak.';
        alert('Failed to add employee: ' + msg);
        if (secondaryApp) { try { await deleteApp(secondaryApp); } catch(e){} }
    } finally {
        btn.disabled = false;
        btn.textContent = 'Add Employee';
    }
};


// ============== EDIT KARYAWAN ==============
async function openEditKaryawan(uid){
    try {
        const snap = await getDoc(doc(db,'karyawan',uid));
        if (!snap.exists()) { alert('Employee data not found.'); return; }
        const d = snap.data();
        $('editUid').value = uid;
        // editNama = nama lengkap (full_name), editNamaPanggilan = panggilan (field `nama`).
        $('editNama').value = d.full_name || d.nama || '';
        if ($('editNamaPanggilan')) $('editNamaPanggilan').value = d.namaPanggilan || d.nama || '';
        $('editPhone').value = d.phone || '';
        $('editIdKaryawan').value = d.idKaryawan || d.nik || '';
        $('editJamKerja').value = d.jamKerja || 9;
        if ($('editTanggalJoin')){
            const tj = d.tanggalJoin ? (d.tanggalJoin.toDate ? d.tanggalJoin.toDate() : new Date(d.tanggalJoin)) : null;
            $('editTanggalJoin').value = tj ? tj.toISOString().substring(0,10) : '';
        }
        // Tanggal lahir disimpan string 'YYYY-MM-DD' (tanggal kalender, bukan momen waktu)
        // supaya ulang tahun tidak pernah geser gara-gara zona waktu.
        if ($('editTanggalLahir')) $('editTanggalLahir').value = d.tanggalLahir || '';
        // Field baru: payroll + data pribadi + bank
        if ($('editJabatan')) $('editJabatan').value = d.jabatan || '';
        if ($('editStatusKaryawan')) $('editStatusKaryawan').value = d.statusKaryawan || '';
        if ($('editNonaktif')) $('editNonaktif').checked = (d.nonaktif === true);
        if ($('editWajibKode')) $('editWajibKode').checked = (d.wajibKodeClockout === true);
        // PR-CL93: akses & plafon kasbon
        if ($('editKasbonAktif')) $('editKasbonAktif').checked = (d.kasbonAktif === true);
        if ($('editSpvAkses')) $('editSpvAkses').checked = (d.spvAkses === true); // PR-CL98
        if ($('editKasbonPlafon')) $('editKasbonPlafon').value = (d.kasbonPlafonPersen != null ? d.kasbonPlafonPersen : '');
        if ($('editKodeAdmin')) $('editKodeAdmin').checked = (d.kodeAdmin === true);
        if ($('editLiburHari')) {
          $('editLiburHari').value = (d.liburHari != null ? String(d.liburHari) : '');
          try {
            const _all = await getDocs(collection(db,'karyawan'));
            const _cnt=[0,0,0,0,0,0,0], _nm=[[],[],[],[],[],[],[]];
            _all.forEach(s2 => { if (s2.id===uid) return; const k2=s2.data()||{}; if (k2.nonaktif===true) return; if (k2.liburHari!=null){ const h=Number(k2.liburHari); if(h>=0&&h<=6){ _cnt[h]++; _nm[h].push(k2.namaPanggilan||k2.nama||'?'); } } });
            Array.from($('editLiburHari').options).forEach(opt => {
              if (opt.value==='') return; const h=Number(opt.value);
              opt.textContent = LIBUR_HARI[h] + (_cnt[h]>=LIBUR_MAX ? ' — PENUH ('+_nm[h].join(', ')+')' : _cnt[h]>0 ? ' — '+_cnt[h]+'/'+LIBUR_MAX+' ('+_nm[h].join(', ')+')' : ' — kosong');
            });
          } catch(e){ console.warn('libur quota label err', e); }
          const _reqEl = $('editLiburReq');
          if (_reqEl){
            const _req = Array.isArray(d.liburRequest) ? d.liburRequest : [];
            if (_req.length){
              _reqEl.innerHTML = '📩 <b>Usulan karyawan:</b> ' + _req.map(x=>LIBUR_HARI[Number(x)]).join(' › ') + (d.liburRequestPending ? ' <b style="color:#fbbf24">(nunggu di-assign)</b>' : ' <span style="color:#9ca3af">(sudah diproses)</span>');
              _reqEl.style.display = '';
            } else { _reqEl.style.display = 'none'; }
          }
        }
        if ($('editBaseHarian')) $('editBaseHarian').value = d.baseHarian || '';
        if ($('editTunjangan')) $('editTunjangan').value = __fmtRpPlain(d.tunjanganBulanan); // PR-CL78/87
        if ($('editMultiplierLembur')) $('editMultiplierLembur').value = d.multiplierLembur || 1;
        if ($('editPaMulai')) $('editPaMulai').value = d.paMulai || '';                      // PR-CL124
        if ($('editPaTarif')) $('editPaTarif').value = __fmtRpPlain(d.paTarifHarian);
        if ($('editGpsExempt')) $('editGpsExempt').checked = !!d.gpsExempt;
        if ($('editNamaBank')) $('editNamaBank').value = d.namaBank || '';
        if ($('editAtasNamaRek')) $('editAtasNamaRek').value = d.atasNamaRek || '';
        if ($('editNomorRekening')) $('editNomorRekening').value = d.nomorRekening || '';
        // Status upload dokumen
        const setStat = (id, url) => { const el = $(id); if (el) el.textContent = url ? '✓ sudah diupload' : '(belum)'; };
        setStat('ktpStatus', d.ktpUrl);
        // ===== KTP preview + lock status profil =====
        (function(){
          var wrap = $('editKtpPreviewWrap');
          var img = $('editKtpPreview');
          var link = $('editKtpLink');
          if(wrap && img){
            if(d.ktpUrl){ img.src = d.ktpUrl; if(link) link.href = d.ktpUrl; wrap.style.display = 'block'; }
            else { img.src = ''; if(link) link.removeAttribute('href'); wrap.style.display = 'none'; }
          }
          var lockSpan = $('profilLockStatus');
          var resetBtn = $('btnResetLockProfil');
          var rekLocked = (d.rekeningLocked !== undefined) ? !!d.rekeningLocked : !!d.profilLocked;
          if(lockSpan) lockSpan.textContent = rekLocked ? 'Rekening: TERKUNCI' : 'Rekening: bisa diedit karyawan';
          if(resetBtn){
            resetBtn.style.display = rekLocked ? 'inline-block' : 'none';
            resetBtn.onclick = async function(){
              if(!confirm('Buka kunci REKENING karyawan ini? Dia bisa input ulang rekening 1x lalu kekunci lagi. Foto KTP TIDAK kena (tetap terkunci).')) return;
              resetBtn.disabled = true;
              try{
                await updateDoc(doc(db,'karyawan',uid), { rekeningLocked: false, rekeningResetAt: serverTimestamp() });
                if(lockSpan) lockSpan.textContent = 'Rekening: dibuka — karyawan bisa input ulang sekarang';
                resetBtn.style.display = 'none';
                alert('Kunci rekening dibuka. Karyawan bisa update rekeningnya (KTP tetap terkunci).');
              }catch(e){ alert('Gagal reset: ' + (e && e.message ? e.message : e)); }
              finally{ resetBtn.disabled = false; }
            };
          }
        })();
        $('editKaryawanModal').classList.remove('hidden');
    } catch(e){ alert('Failed to load data: ' + e.message); }
}
$('btnEditCancel').onclick = () => $('editKaryawanModal').classList.add('hidden');

$('formEditKaryawan').onsubmit = async (e) => {
    e.preventDefault();
    const uid = $('editUid').value;
    const fullName = $('editNama').value.trim();      // nama lengkap -> full_name
    const pg = normalizePanggilan($('editNamaPanggilan') ? $('editNamaPanggilan').value : '');
    const phone = $('editPhone').value.trim();
    const idKaryawan = $('editIdKaryawan').value.trim();
    const jamKerja = parseInt($('editJamKerja').value, 10) || 9;
    const jabatan = $('editJabatan') ? $('editJabatan').value.trim() : '';
    const statusKaryawan = $('editStatusKaryawan') ? $('editStatusKaryawan').value : '';
    const nonaktif = $('editNonaktif') ? $('editNonaktif').checked : false;
    const wajibKodeClockout = $('editWajibKode') ? $('editWajibKode').checked : false;
    const kasbonAktif = $('editKasbonAktif') ? $('editKasbonAktif').checked : false;
    const spvAkses = $('editSpvAkses') ? $('editSpvAkses').checked : false; // PR-CL98
    const _kbPl = $('editKasbonPlafon') ? parseInt($('editKasbonPlafon').value, 10) : NaN;
    const kasbonPlafonPersen = (isNaN(_kbPl) ? 50 : Math.max(0, Math.min(100, _kbPl)));
    const kodeAdmin = $('editKodeAdmin') ? $('editKodeAdmin').checked : false;
    const liburHari = ($('editLiburHari') && $('editLiburHari').value !== '') ? parseInt($('editLiburHari').value, 10) : null;
    const baseHarian = $('editBaseHarian') ? (parseInt($('editBaseHarian').value, 10) || 0) : 0;
    const tunjanganBulanan = $('editTunjangan') ? __parseRp($('editTunjangan').value) : 0; // PR-CL78/87
    const multiplierLembur = $('editMultiplierLembur') ? (parseFloat($('editMultiplierLembur').value) || 1) : 1;
    const gpsExempt = $('editGpsExempt') ? $('editGpsExempt').checked : false;
    // PR-CL124: mode PA — tanggal kosong = karyawan biasa.
    const paMulai = ($('editPaMulai') && $('editPaMulai').value) ? $('editPaMulai').value : null;
    const paTarifHarian = paMulai ? (__parseRp($('editPaTarif') ? $('editPaTarif').value : '') || null) : null;
    if (paMulai && !paTarifHarian){ alert('Mode PA butuh Tarif per Hari Hadir. Isi dulu, atau kosongkan tanggal mode PA.'); return; }
    const namaBank = $('editNamaBank') ? $('editNamaBank').value.trim() : '';
    const atasNamaRek = $('editAtasNamaRek') ? $('editAtasNamaRek').value.trim() : '';
    const nomorRekening = $('editNomorRekening') ? $('editNomorRekening').value.trim() : '';
    if (!fullName) { alert('Nama lengkap wajib diisi.'); return; }
    if (!pg.ok) { alert(pg.error); return; }
    const submitBtn = e.target.querySelector('button[type="submit"]');
    if (submitBtn) { submitBtn.disabled = true; submitBtn.textContent = 'Menyimpan...'; }
    try {
        if (await panggilanTaken(pg.value, uid)) { alert('Nama panggilan "' + pg.value + '" sudah dipakai karyawan lain. Pilih panggilan lain.'); if (submitBtn){ submitBtn.disabled=false; submitBtn.textContent='Simpan'; } return; }
        if (liburHari != null) {
          const _allL = await getDocs(collection(db,'karyawan'));
          let _c=0; const _nm=[];
          _allL.forEach(s2 => { if (s2.id===uid) return; const k2=s2.data()||{}; if (k2.nonaktif===true) return; if (Number(k2.liburHari)===liburHari){ _c++; _nm.push(k2.namaPanggilan||k2.nama||'?'); } });
          if (_c >= LIBUR_MAX && !confirm('Hari ' + LIBUR_HARI[liburHari] + ' sudah penuh (' + _c + ' orang: ' + _nm.join(', ') + '). Yakin tetap tambah jadi ' + (_c+1) + '?')) { if (submitBtn){ submitBtn.disabled=false; submitBtn.textContent='Simpan'; } return; }
        }
        const tanggalJoinVal = $('editTanggalJoin') ? $('editTanggalJoin').value : '';
        const tjPayload = tanggalJoinVal ? Timestamp.fromDate(new Date(tanggalJoinVal)) : null;
        const tanggalLahir = $('editTanggalLahir') ? ($('editTanggalLahir').value || '') : '';
        // nama = panggilan (dibaca WMS), full_name = nama lengkap.
        const payload = {
            nama: pg.value, namaPanggilan: pg.value, full_name: fullName, phone, idKaryawan, jamKerja, tanggalJoin: tjPayload, tanggalLahir,
            jabatan, statusKaryawan, baseHarian, tunjanganBulanan, multiplierLembur, gpsExempt,
            namaBank, atasNamaRek, nomorRekening, nonaktif, wajibKodeClockout, kodeAdmin,
            kasbonAktif, kasbonPlafonPersen, spvAkses, paMulai, paTarifHarian,
            liburHari, liburSetBy: (liburHari != null ? 'owner' : null), liburRequestPending: false,
            updatedAt: serverTimestamp()
        };
        await setDoc(doc(db,'karyawan',uid), payload, {merge:true});
        $('editKaryawanModal').classList.add('hidden');
        loadKaryawanList();
    } catch(err){ alert('Gagal simpan: ' + err.message); }
    finally { if (submitBtn) { submitBtn.disabled = false; submitBtn.textContent = 'Simpan'; } }
};

// ============== KARYAWAN SEDANG BEKERJA ==============
function renderWorkingNow(rows, karyawanMap){
    const list = $('workingNowList');
    const empty = $('emptyWorking');
    if (!list || !empty) return;
    const latestByUid = {};
    rows.forEach(r => {
        if (!latestByUid[r.uid] || r.ts.seconds > latestByUid[r.uid].ts.seconds) {
            latestByUid[r.uid] = r;
        }
    });
    const working = Object.values(latestByUid).filter(r => r.tipe === 'clock_in' || r.tipe === 'overtime_in' || r.tipe === 'break_in' || r.tipe === 'break_out');
    if (working.length === 0) {
        list.innerHTML = '';
        empty.textContent = 'No employees currently working.';
        return;
    }
    empty.textContent = '';
    list.innerHTML = working.map(r => {
        const k = karyawanMap[r.uid] || {};
        // Foto profil: absensi nyimpen di koleksi `profil/{uid}.foto`; karyawan.photoURL jadi cadangan.
        const photo = k.__foto || k.photoURL || '';
        const nama = k.nama || r.nama || r.uid.slice(0,6);
        let tipeLabel = TIPE[r.tipe] || r.tipe;
let tipeColor = 'badge-green';
if (r.tipe === 'overtime_in') tipeColor = 'badge-orange';
else if (r.tipe === 'break_in') { tipeLabel = 'On Break'; tipeColor = 'badge-yellow'; }
else if (r.tipe === 'break_out') { tipeLabel = 'Working'; tipeColor = 'badge-green'; }
        const avatar = photo
            ? '<img src="'+photo+'" alt="'+nama+'">'
            : '<div class="avatar-init">'+(nama[0]||'?').toUpperCase()+'</div>';
        const jam = r.ts.toDate().toLocaleTimeString('en-US',{hour:'2-digit',minute:'2-digit'});
        return '<div class="working-item">' + avatar + '<div class="working-info"><b>'+nama+'</b><small>'+tipeLabel+' \u00B7 '+jam+'</small></div><span class="badge '+tipeColor+'">'+tipeLabel+'</span></div>';
    }).join('');
}
async function renderWorkingNowWithFetch(rows){
    try {
        // Koleksi `profil` ditarik sekali (bukan per-orang) lalu ditempel ke map karyawan,
        // supaya kartu On Working nampilin foto yang sama dengan avatar wall & tabel Karyawan.
        const [ksnap, psnap] = await Promise.all([
            getDocs(collection(db,'karyawan')),
            getDocs(collection(db,'profil')).catch(() => null)
        ]);
        const map = {};
        ksnap.forEach(d => map[d.id] = d.data());
        if (psnap) psnap.forEach(d => {
            const foto = (d.data() || {}).foto;
            if (foto && map[d.id]) map[d.id].__foto = foto;
        });
        renderWorkingNow(rows, map);
    } catch(e){ console.warn('renderWorkingNowWithFetch:', e.message); }
}


// ===== Hapus Karyawan =====
async function deleteKaryawan(uid, nama){
    if (!uid){ alert('UID karyawan tidak valid.'); return; }
    const ok = confirm('Hapus karyawan "' + (nama||uid) + '"?\n\nIni akan menghapus data karyawan dari Firestore (koleksi karyawan + profil).\n\nCATATAN: Akun login (Firebase Authentication) HARUS dihapus manual lewat Firebase Console > Authentication > Users.');
    if (!ok) return;
    try{
        await deleteDoc(doc(db,'karyawan',uid));
        try{ await deleteDoc(doc(db,'profil',uid)); }catch(e){ console.warn('profil delete err (boleh diabaikan):', e); }
        alert('Karyawan "' + (nama||uid) + '" berhasil dihapus dari Firestore.\n\nJangan lupa hapus akun login lewat Firebase Console > Authentication.');
        loadKaryawanList();
    }catch(e){
        alert('Gagal hapus: ' + (e.message||e));
    }
}

// ===== Edit Absensi (Owner Only) =====
function openEditAbsen(docId, nama, tipe, tsIso){
    if (!docId){ alert('ID absen tidak ditemukan.'); return; }
    $('editAbsenId').value = docId;
    $('editAbsenNama').value = nama || '';
    $('editAbsenTipe').value = tipe || 'clock_in';
    if (tsIso){
        try{
            const d = new Date(tsIso);
            const yyyy = d.getFullYear();
            const mm = String(d.getMonth()+1).padStart(2,'0');
            const dd = String(d.getDate()).padStart(2,'0');
            const hh = String(d.getHours()).padStart(2,'0');
            const mi = String(d.getMinutes()).padStart(2,'0');
            const ss = String(d.getSeconds()).padStart(2,'0');
            $('editAbsenDate').value = yyyy + '-' + mm + '-' + dd;
            $('editAbsenTime').value = hh + ':' + mi + ':' + ss;
        }catch(e){}
    }
    $('editAbsenNote').value = '';
    $('editAbsenModal').classList.remove('hidden');
}
if ($('btnEditAbsenCancel')) $('btnEditAbsenCancel').onclick = ()=> $('editAbsenModal').classList.add('hidden');
if ($('formEditAbsen')) $('formEditAbsen').onsubmit = async (e)=>{
    e.preventDefault();
    const id = $('editAbsenId').value;
    const tipe = $('editAbsenTipe').value;
    const dateStr = $('editAbsenDate').value;
    const timeStr = $('editAbsenTime').value;
    const note = ($('editAbsenNote').value||'').trim();
    if (!id || !dateStr || !timeStr){ alert('Tanggal & Jam wajib diisi.'); return; }
    const newDate = new Date(dateStr + 'T' + timeStr);
    if (isNaN(newDate.getTime())){ alert('Format tanggal/jam tidak valid.'); return; }
    try{
        await updateDoc(doc(db,'absensi', id), {
            tipe: tipe,
            ts: Timestamp.fromDate(newDate),
            editedByOwner: true,
            editedAt: serverTimestamp(),
            editNote: note || null
        });
        $('editAbsenModal').classList.add('hidden');
        alert('Absensi berhasil di-update.');
        if (typeof loadData === 'function') loadData();
    }catch(err){
        alert('Gagal update: ' + (err.message||err));
    }
};

// ===== Hapus Absen (Owner Only) =====
let _pendingDeleteAbsenId = null;
function openDeleteAbsen(id, nama, tipe, tsIso){
    if (!id) return;
    const tipeLabels = {
        clock_in:'Clock In', clock_out:'Clock Out',
        break_in:'Istirahat', break_out:'Selesai Istirahat',
        overtime_in:'Mulai Lembur', overtime_out:'Selesai Lembur'
    };
    const tipeLabel = tipeLabels[tipe] || tipe || '-';
    let tglStr = '-';
    try {
        if (tsIso){
            const d = new Date(tsIso);
            tglStr = d.toLocaleDateString('id-ID',{weekday:'long', day:'2-digit', month:'long', year:'numeric'}) +
                     ' jam ' + d.toLocaleTimeString('id-ID',{hour:'2-digit',minute:'2-digit',hour12:false});
        }
    }catch(e){}
    _pendingDeleteAbsenId = id;
    $('deleteAbsenId').value = id;
    $('deleteAbsenMsg').innerHTML = 'Yakin hapus event <strong>' + tipeLabel + '</strong> milik <strong>' + (nama||'-') + '</strong> pada ' + tglStr + '?<br><small style="color:#6b7280">Hanya event ini yang dihapus. Event lain (clock_in/out/break/lembur) milik karyawan ini tidak terpengaruh.</small>';
    $('deleteAbsenModal').classList.remove('hidden');
}

// Setup modal handlers (jalan sekali saat file load)
(function setupDeleteAbsenModal(){
    const cancelBtn = $('btnDeleteAbsenCancel');
    const confirmBtn = $('btnDeleteAbsenConfirm');
    const modal = $('deleteAbsenModal');
    if (cancelBtn){
        cancelBtn.onclick = ()=>{ _pendingDeleteAbsenId = null; if (modal) modal.classList.add('hidden'); };
    }
    if (confirmBtn){
        confirmBtn.onclick = async ()=>{
            const id = _pendingDeleteAbsenId || ($('deleteAbsenId') && $('deleteAbsenId').value);
            if (!id){ if (modal) modal.classList.add('hidden'); return; }
            confirmBtn.disabled = true;
            confirmBtn.textContent = 'Menghapus...';
            try {
                await deleteDoc(doc(db,'absensi', id));
                console.log('[AUDIT] Absen dihapus oleh', auth.currentUser && auth.currentUser.email, 'docId=', id, 'pada', new Date().toISOString());
                _pendingDeleteAbsenId = null;
                if (modal) modal.classList.add('hidden');
                try { loadData(); } catch(e){}
            } catch(err){
                alert('Gagal hapus absen: ' + (err.message || err));
            } finally {
                confirmBtn.disabled = false;
                confirmBtn.textContent = 'Hapus';
            }
        };
    }
})();

// ===== Floating Bar Kehadiran di Beranda =====
// ===== PR-CL124: Personal Assistant =====
// PA dibayar per hari hadir sejak `paMulai` (YYYY-MM-DD WIB). Hari sebelum tanggal itu tetap
// dihitung cara lama. Di semua tampilan owner, PA dipisah dari tim: tanpa efektif/istirahat/lembur.
const PA_MAP = new Map(); // uid -> { mulai, tarif }
function catatPA(uid, d){
    if (d && d.paMulai) PA_MAP.set(uid, { mulai: String(d.paMulai), tarif: Number(d.paTarifHarian) || 0 });
    else PA_MAP.delete(uid);
}
function hariWib(ms){ return new Date(ms).toLocaleDateString('sv-SE', { timeZone: 'Asia/Jakarta' }); }
function isPAHari(uid, ymd){ const p = PA_MAP.get(uid); return !!(p && ymd >= p.mulai); }
const PA_BADGE = ' <span class="kh-badge" style="background:var(--gg-info-bg);color:var(--gg-info-t)" title="Personal Assistant: dibayar per hari hadir, tanpa istirahat &amp; lembur">PA</span>';

async function renderHadirFloating(rows){
    const total = await getTotalKaryawan();

    // PR-CL97: karyawan yang sudah resign JANGAN muncul di papan kehadiran. Kalau sesi lamanya
    // ketinggalan kebuka (mis. fian: clock-in tanpa clock-out), dia bisa nongol di "On Working"
    // dengan timer jalan padahal sudah nggak kerja di sini.
    const _nonaktifUid = new Set();
    try{
        const _ks = await getDocs(collection(db,'karyawan'));
        _ks.forEach(d => { if ((d.data() || {}).nonaktif === true) _nonaktifUid.add(d.id); catatPA(d.id, d.data()); });
    }catch(e){ console.warn('baca nonaktif:', e); }

    // group by uid, get all events sorted by time asc
    const byUid = new Map();
    for (const r of rows){
        const key = r.uid || r.email;
        if (!key) continue;
        if (!byUid.has(key)) byUid.set(key, []);
        byUid.get(key).push(r);
    }
    // sort each user's events by waktu asc
    for (const arr of byUid.values()){
        arr.sort((a,b)=>{
            const ta = a.ts && a.ts.toMillis ? a.ts.toMillis() : (a.ts||0);
            const tb = b.ts && b.ts.toMillis ? b.ts.toMillis() : (b.ts||0);
            return ta - tb;
        });
    }

    const hadirUids = [];
    const workingUids = [];
    const breakUids = [];
    const breakStartByUid = new Map();
    const finishUids = [];

    // Tentukan siapa yang tampil di dashboard hari ini (termasuk shift lintas hari yang masih aktif).
    const _today0HF = new Date(); _today0HF.setHours(0,0,0,0);
    const _todayMsHF = _today0HF.getTime();
    const _LUPA_CO_MS = 18 * 60 * 60 * 1000; // sesi terbuka > 18 jam = "lupa clock out", bukan sedang kerja (selaras Kehadiran Harian)
    for (const [uid, arr] of byUid){
        if (_nonaktifUid.has(uid)) continue; // sudah resign -> lewati
        // Satu lintasan: cari event masuk/keluar/istirahat TERAKHIR + apakah clock_in hari ini.
        let lastClockOutMs = 0, lastClockInMs = 0, lastBreakInMs = 0, lastBreakOutMs = 0;
        let hasClockInToday = false;
        for (const r of arr){
            const ms = r.ts && r.ts.toMillis ? r.ts.toMillis() : 0;
            if (r.tipe === 'clock_out' || r.tipe === 'overtime_out'){ if (ms > lastClockOutMs) lastClockOutMs = ms; }
            if (r.tipe === 'clock_in' || r.tipe === 'overtime_in'){ if (ms > lastClockInMs) lastClockInMs = ms; }
            if (r.tipe === 'break_in' && ms > lastBreakInMs) lastBreakInMs = ms;
            if (r.tipe === 'break_out' && ms > lastBreakOutMs) lastBreakOutMs = ms;
            if (r.tipe === 'clock_in' && ms >= _todayMsHF) hasClockInToday = true;
        }
        // Sesi masih terbuka (jam masuk terakhir > jam keluar terakhir) = sedang kerja/istirahat SEKARANG.
        // Termasuk shift lintas hari (mis. lembur nembus tengah malam). Tapi kalau sesinya sudah > 18 jam,
        // itu "lupa clock out" (mis. Bahren) — jangan dihitung sebagai sedang kerja.
        const sesiStart = workStartMs(uid);
        const sesiAktif = lastClockInMs > lastClockOutMs && sesiStart > 0 && (Date.now() - sesiStart <= _LUPA_CO_MS);
        // Baru selesai (clock out dalam 6 jam terakhir) tetap tampil di "Finish Working" walau clock in kemarin.
        const baruSelesai = lastClockOutMs > 0 && lastClockOutMs >= lastClockInMs && (Date.now() - lastClockOutMs <= 6 * 60 * 60 * 1000);
        if (!hasClockInToday && !sesiAktif && !baruSelesai) continue;
        hadirUids.push(uid);

        // State machine: prioritas presence-based (selaras dengan Kehadiran Matrix).
        if (lastClockOutMs > 0 && lastClockOutMs >= lastClockInMs){
            if (baruSelesai) finishUids.push(uid);
        } else if (lastBreakInMs > 0 && lastBreakInMs > lastBreakOutMs){
            breakUids.push(uid);
            breakStartByUid.set(uid, lastBreakInMs);
        } else if (sesiAktif || hasClockInToday){
            workingUids.push(uid);
        }
    }

    // PR-CL124: PA keluar dari On Working/Break/Finish, pindah ke kotak Personal Assistant.
    const _hariIniPA = hariWib(Date.now());
    const paUids = hadirUids.filter(u => isPAHari(u, _hariIniPA));
    [workingUids, breakUids, finishUids].forEach(a => {
        const sisa = a.filter(u => !isPAHari(u, _hariIniPA)); a.length = 0; a.push(...sisa);
    });

    function namaOf(uid){
        const r = rows.find(x=>(x.uid||x.email)===uid);
        return (r && r.nama) ? r.nama : '';
    }

    // Jumlah durasi pasangan event (in->out) yang SUDAH selesai hari ini, dalam ms.
    function pairMsToday(uid, inT, outT){
        const arr = byUid.get(uid) || [];
        let total = 0, openStart = 0;
        for (const r of arr){
            const ms = r.ts && r.ts.toMillis ? r.ts.toMillis() : 0;
            if (ms < _todayMsHF) continue;
            if (r.tipe === inT) openStart = ms;
            else if (r.tipe === outT){ if (openStart && ms >= openStart){ total += (ms - openStart); openStart = 0; } }
        }
        return total; // sesi yang belum ditutup TIDAK dihitung (selaras dengan live timer)
    }
    // Total istirahat (sesi yang SUDAH selesai) hari ini, dalam ms
    function completedBreakMsToday(uid){ return pairMsToday(uid, 'break_in', 'break_out'); }
    // Istirahat + pause selesai (yang dipotong dari kerja efektif), dalam ms
    function restMsToday(uid){ return pairMsToday(uid,'break_in','break_out') + pairMsToday(uid,'pause_in','pause_out'); }
    // Jam keluar terakhir hari ini: utamakan clock_out, fallback ke overtime_out (selaras Kehadiran Harian).
    function lastOutMsToday(uid){
        const arr = byUid.get(uid) || [];
        let co = 0, oo = 0;
        for (const r of arr){
            const ms = r.ts && r.ts.toMillis ? r.ts.toMillis() : 0;
            if (ms < _todayMsHF) continue;
            if (r.tipe === 'clock_out' && ms > co) co = ms;
            else if (r.tipe === 'overtime_out' && ms > oo) oo = ms;
        }
        return co || oo;
    }
    // Total kerja = rentang jam masuk -> jam keluar (span), SEBELUM potong istirahat, dalam ms.
    // Pakai span (bukan jumlah pasangan) biar selaras "Total Kerja" Kehadiran Harian, termasuk yang
    // keluarnya pakai Selesai Lembur (overtime_out) tanpa clock_out.
    function grossWorkMsToday(uid){
        const ci = firstClockInMsToday(uid);
        const out = lastOutMsToday(uid);
        if (!ci || !out) return 0;
        let span = out - ci;
        if (span < 0) span += 24*60*60*1000;
        return span;
    }
    // Clock-in PERTAMA hari ini (mulai kerja), dalam ms
    function firstClockInMsToday(uid){
        const arr = byUid.get(uid) || [];
        for (const r of arr){
            const ms = r.ts && r.ts.toMillis ? r.ts.toMillis() : 0;
            if (ms < _todayMsHF) continue;
            if (r.tipe === 'clock_in' || r.tipe === 'overtime_in') return ms;
        }
        return 0;
    }
    // Mulai sesi kerja yang SEDANG berjalan (boleh lintas hari): clock_in/overtime_in paling awal
    // setelah clock_out terakhir. Dipakai timer "On Working" biar shift lembur nembus tengah malam benar.
    function workStartMs(uid){
        const arr = byUid.get(uid) || [];
        let lastOut = 0;
        for (const r of arr){ const ms = r.ts && r.ts.toMillis ? r.ts.toMillis() : 0; if ((r.tipe === 'clock_out' || r.tipe === 'overtime_out') && ms > lastOut) lastOut = ms; }
        let start = 0;
        for (const r of arr){ const ms = r.ts && r.ts.toMillis ? r.ts.toMillis() : 0; if ((r.tipe === 'clock_in' || r.tipe === 'overtime_in') && ms >= lastOut){ if (start === 0 || ms < start) start = ms; } }
        return start;
    }
    // Total istirahat + pause (pasangan yang SUDAH selesai) di dalam rentang [start,end] ms.
    // Berbasis SESI (bukan potong tengah malam) supaya shift lintas hari kehitung utuh.
    function restMsInSpan(uid, start, end){
        const arr = byUid.get(uid) || [];
        let total = 0, openB = 0, openP = 0;
        for (const r of arr){
            const ms = r.ts && r.ts.toMillis ? r.ts.toMillis() : 0;
            if (ms < start || ms > end) continue;
            if (r.tipe === 'break_in') openB = ms;
            else if (r.tipe === 'break_out'){ if (openB && ms >= openB){ total += ms - openB; openB = 0; } }
            else if (r.tipe === 'pause_in') openP = ms;
            else if (r.tipe === 'pause_out'){ if (openP && ms >= openP){ total += ms - openP; openP = 0; } }
        }
        return total;
    }
    // Sesi kerja TERAKHIR yang sudah ditutup: {start,end}. Boleh lintas hari (mis. masuk kemarin
    // malam, Clock Out subuh ini) supaya "Finish Working" nampilin efektif FULL, bukan cuma bagian
    // setelah tengah malam. end = clock_out/overtime_out terakhir; start = clock_in/overtime_in
    // paling awal yang membuka sesi itu (setelah clock_out sebelumnya).
    function finishedSessionMs(uid){
        const arr = byUid.get(uid) || [];
        let end = 0;
        for (const r of arr){ const ms = r.ts && r.ts.toMillis ? r.ts.toMillis() : 0; if ((r.tipe === 'clock_out' || r.tipe === 'overtime_out') && ms > end) end = ms; }
        if (!end) return null;
        // start = clock_in TERAKHIR sebelum/di jam keluar. Tiap hari kerja mulai dgn clock_in baru,
        // jadi ini otomatis motong sesi hari ini dari sesi kemarin — walau clock-out kemarin KELUPAAN
        // (kalau pakai "clock-out sebelumnya", sesi bisa kegabung jadi 36 jam). Fallback overtime_in
        // cuma kalau memang ga ada clock_in sama sekali di sesi itu.
        let start = 0;
        for (const r of arr){ const ms = r.ts && r.ts.toMillis ? r.ts.toMillis() : 0; if (r.tipe === 'clock_in' && ms <= end && ms > start) start = ms; }
        if (!start){ for (const r of arr){ const ms = r.ts && r.ts.toMillis ? r.ts.toMillis() : 0; if (r.tipe === 'overtime_in' && ms <= end && ms > start) start = ms; } }
        if (!start) return null;
        return { start: start, end: end };
    }
    // Format durasi ms -> H:MM:SS atau M:SS
    function fmtDurMs(ms){
        const _sec = Math.max(0, Math.floor(ms/1000));
        const _h = Math.floor(_sec/3600), _m = Math.floor((_sec%3600)/60), _ss = _sec%60;
        return (_h>0 ? (_h + ':' + String(_m).padStart(2,'0')) : String(_m)) + ':' + String(_ss).padStart(2,'0');
    }

    // ===== Presence board v2 (PR-CL71): chip per orang = foto + nama + timer =====
    // Foto profil di-fetch SEKALI untuk semua yang hadir (paralel), dipakai avatar wall + chip.
    const fotoMap = new Map();
    await Promise.all(hadirUids.map(async u => {
        try{ const snap = await getDoc(doc(db,'profil', u)); fotoMap.set(u, snap.exists() ? (snap.data().foto || '') : ''); }
        catch(e){ fotoMap.set(u, ''); }
    }));
    function avaHtml(u){
        const foto = fotoMap.get(u) || '';
        const nm = namaOf(u) || '?';
        if (foto) return '<img class="p-ava" src="'+foto+'" alt="" title="'+nm+'">';
        return '<span class="p-ava p-ava-ph" title="'+nm+'">'+nm.charAt(0).toUpperCase()+'</span>';
    }
    function setCount(id, n){ const el = $(id); if (el) el.textContent = n + '/' + total; }

    // Bar atas: avatar wall semua yang hadir hari ini.
    setCount('hadirCount', hadirUids.length);
    (function(){
        const wrap = $('hadirAvatars');
        if (!wrap) return;
        wrap.innerHTML = '';
        if (!hadirUids.length){ wrap.insertAdjacentHTML('beforeend', '<span class="hadir-empty muted small">\u2014</span>'); return; }
        hadirUids.forEach(u => {
            const foto = fotoMap.get(u) || '';
            const initial = (namaOf(u) || '?').charAt(0).toUpperCase();
            if (!foto) wrap.insertAdjacentHTML('beforeend', '<span class="hadir-avatar hadir-avatar-ph" title="'+namaOf(u)+'">'+initial+'</span>');
            else wrap.insertAdjacentHTML('beforeend', '<img class="hadir-avatar" src="'+foto+'" alt="" title="'+namaOf(u)+'" />');
        });
    })();

    setCount('workingCount', workingUids.length);
    setCount('breakCount', breakUids.length);
    setCount('finishCount', finishUids.length);

    // On Working: chip per orang (foto+nama+timer LIVE; class work-timer/work-net dipakai ticker global).
    const _workBox = $('workTimers');
    if (_workBox){
        _workBox.innerHTML = workingUids.length ? workingUids.map(function(u){
            const _ci = workStartMs(u); // pakai mulai-sesi (boleh lintas hari) biar timer lembur tembus tengah malam benar
            if (!_ci) return '';
            const _rest = restMsInSpan(u, _ci, Date.now()); // istirahat sepanjang sesi berjalan (termasuk sebelum tengah malam)
            return '<div class="p-row">' + avaHtml(u)
                 + '<span class="p-name">' + (namaOf(u)||'-') + '</span>'
                 + '<span class="p-time"><span class="work-timer p-main" data-start="' + _ci + '">--:--</span>'
                 + '<small class="p-sep">efektif</small>'
                 + '<span class="work-net p-dim" data-start="' + _ci + '" data-base="' + _rest + '">--:--</span></span>'
                 + '</div>';
        }).join('') : '<div class="p-empty">Belum ada yang bekerja</div>';
    }

    // On Break: chip per orang (timer LIVE; class brk-timer/brk-total dipakai ticker global).
    const _brkBox = $('breakTimers');
    if (_brkBox){
        _brkBox.innerHTML = breakUids.length ? breakUids.map(function(u){
            const _s = breakStartByUid.get(u) || 0;
            const _b = completedBreakMsToday(u);
            return '<div class="p-row">' + avaHtml(u)
                 + '<span class="p-name">' + (namaOf(u)||'-') + '</span>'
                 + '<span class="p-time"><span class="brk-timer p-main" data-start="' + _s + '">--:--</span>'
                 + '<small class="p-sep">total</small>'
                 + '<span class="brk-total p-dim" data-start="' + _s + '" data-base="' + _b + '">--:--</span></span>'
                 + '</div>';
        }).join('') : '<div class="p-empty">Tidak ada yang istirahat</div>';
    }

    // Finish: chip per orang, angka FINAL statis (tidak ticking).
    const _finBox = $('finishTimers');
    if (_finBox){
        _finBox.innerHTML = finishUids.length ? finishUids.map(function(u){
            const _sess = finishedSessionMs(u); // sesi terakhir yang ditutup (boleh lintas hari)
            if (!_sess) return '';
            const _gross = _sess.end - _sess.start;
            if (_gross <= 0) return '';
            const _eff = Math.max(0, _gross - restMsInSpan(u, _sess.start, _sess.end));
            return '<div class="p-row">' + avaHtml(u)
                 + '<span class="p-name">' + (namaOf(u)||'-') + '</span>'
                 + '<span class="p-time"><span class="p-main">' + fmtDurMs(_gross) + '</span>'
                 + '<small class="p-sep">efektif</small>'
                 + '<span class="p-dim">' + fmtDurMs(_eff) + '</span></span>'
                 + '</div>';
        }).join('') : '<div class="p-empty">Belum ada yang pulang</div>';
    }
    // PR-CL124: kotak Personal Assistant — status hadir + lama hadir saja.
    const _paBox = $('paTimers'), _paCard = $('paFloating');
    if (_paCard) _paCard.classList.toggle('hidden', PA_MAP.size === 0);
    if (_paBox){
        const _jam = ms => new Date(ms).toLocaleTimeString('id-ID', { hour:'2-digit', minute:'2-digit', timeZone:'Asia/Jakarta' });
        const el = $('paCount'); if (el) el.textContent = paUids.length + '/' + PA_MAP.size;
        _paBox.innerHTML = paUids.length ? paUids.map(function(u){
            const _masih = workStartMs(u);
            const _sess = finishedSessionMs(u);
            const _terbuka = _masih && (!_sess || _masih > _sess.end);
            let ket;
            if (_terbuka && (Date.now() - _masih) > _LUPA_CO_MS){
                ket = '<span class="p-main" style="color:var(--gg-warning-t)">Lupa Selesai Kerja</span>';
            } else if (_terbuka){
                ket = '<span class="p-main" style="color:var(--gg-success-t)">Hadir</span><small class="p-sep">sejak ' + _jam(_masih) + '</small>'
                    + '<span class="work-timer p-dim" data-start="' + _masih + '">--:--</span>';
            } else if (_sess){
                ket = '<span class="p-main">Pulang ' + _jam(_sess.end) + '</span><small class="p-sep">lama hadir</small>'
                    + '<span class="p-dim">' + fmtDurMs(_sess.end - _sess.start) + '</span>';
            } else { ket = '<span class="p-main">Hadir</span>'; }
            return '<div class="p-row">' + avaHtml(u) + '<span class="p-name">' + (namaOf(u)||'-') + '</span><span class="p-time">' + ket + '</span></div>';
        }).join('') : '<div class="p-empty">PA belum ada yang masuk hari ini</div>';
    }
    if (!window.__ggBreakTick){
        window.__ggBreakTick = setInterval(function(){
            const _now = Date.now();
            function _fmtBrk(_sec){
                const _h = Math.floor(_sec/3600), _m = Math.floor((_sec%3600)/60), _ss = _sec%60;
                return (_h>0 ? (_h + ':' + String(_m).padStart(2,'0')) : String(_m)) + ':' + String(_ss).padStart(2,'0');
            }
            document.querySelectorAll('.brk-timer, .work-timer').forEach(function(t){
                const _s = parseInt(t.getAttribute('data-start'),10) || 0;
                if (!_s){ t.textContent = '--:--'; return; }
                t.textContent = _fmtBrk(Math.max(0, Math.floor((_now - _s)/1000)));
            });
            document.querySelectorAll('.brk-total').forEach(function(t){
                const _s = parseInt(t.getAttribute('data-start'),10) || 0;
                const _b = parseInt(t.getAttribute('data-base'),10) || 0;
                if (!_s){ t.textContent = '--:--'; return; }
                t.textContent = _fmtBrk(Math.max(0, Math.floor((_b + (_now - _s))/1000)));
            });
            document.querySelectorAll('.work-net').forEach(function(t){
                const _s = parseInt(t.getAttribute('data-start'),10) || 0;
                const _b = parseInt(t.getAttribute('data-base'),10) || 0;
                if (!_s){ t.textContent = '--:--'; return; }
                t.textContent = _fmtBrk(Math.max(0, Math.floor(((_now - _s) - _b)/1000)));
            });
        }, 1000);
    }
}


// ===== KEHADIRAN MATRIX (Hadirr-style) =====
const MATRIX_COLS = [
  { tipe:'clock_in',     label:'Jam Masuk' },
  { tipe:'clock_out',    label:'Jam Keluar' },
  { tipe:'break_in',     label:'Istirahat' },
  { tipe:'break_out',    label:'Selesai Istirahat' },
  { tipe:'pause_in',     label:'Pause' },
  { tipe:'pause_out',    label:'Lanjut' },
  { tipe:'overtime_in',  label:'Lembur Masuk' },
  { tipe:'overtime_out', label:'Lembur Keluar' }
];

let currentKhDate = new Date();
let khRowsCache = {};

function fmtHM(d){
  if (!d) return '';
  return String(d.getHours()).padStart(2,'0') + ':' + String(d.getMinutes()).padStart(2,'0');
}
// Format durasi antara dua event (handle overnight)
function fmtDur(evIn, evOut){
  if (!evIn || !evOut || !evIn.ts || !evOut.ts || !evIn.ts.toDate || !evOut.ts.toDate) return '0';
  let ms = evOut.ts.toDate().getTime() - evIn.ts.toDate().getTime();
  if (ms < 0) ms += 24*60*60*1000;
  if (ms <= 0) return '0';
  const totalMin = Math.floor(ms/60000);
  const h = Math.floor(totalMin/60);
  const m = totalMin % 60;
  if (h === 0) return m + 'mn';
  if (m === 0) return h + 'j';
  return h + 'j ' + m + 'mn';
}
function pad2(n){ return String(n).padStart(2,'0'); }
function dateToInputStr(d){ return d.getFullYear()+'-'+pad2(d.getMonth()+1)+'-'+pad2(d.getDate()); }

function buildWeekNav(refDate){
  const wrap = $('khWeekNav'); if (!wrap) return;
  wrap.innerHTML = '';
  // Strip berpusat pada tanggal yang dipilih (center index 3 dari 7); geser kiri-kanan ikut. Ring biru = HARI INI.
  const today = new Date(); today.setHours(0,0,0,0);
  const ctr = new Date(refDate); ctr.setHours(0,0,0,0);
  const refStr = dateToInputStr(new Date(refDate));
  const todayStr = dateToInputStr(today);
  const wdNames = ['Min','Sen','Sel','Rab','Kam','Jum','Sab'];
  for (let i=-3; i<=3; i++){
    const dd = new Date(ctr); dd.setDate(ctr.getDate() + i);
    const ddStr = dateToInputStr(dd);
    const btn = document.createElement('button');
    btn.type = 'button';
    let cls = 'kh-day-btn';
    if (ddStr === refStr) cls += ' active';
    if (ddStr === todayStr) cls += ' kh-day-today';
    btn.className = cls;
    btn.innerHTML = '<span class="kh-day-wd">'+wdNames[dd.getDay()]+'</span><span class="kh-day-num">'+dd.getDate()+'/'+(dd.getMonth()+1)+'</span>';
    btn.onclick = ()=>{ currentKhDate = dd; $('khDate').value = dateToInputStr(dd); loadKehadiranMatrix(); buildWeekNav(dd); };
    wrap.appendChild(btn);
  }
}

function initKehadiranMatrix(){
  const inp = $('khDate'); if (!inp) return;
  inp.value = dateToInputStr(currentKhDate);
  inp.onchange = ()=>{
    const v = inp.value;
    if (!v) return;
    const [y,m,dd] = v.split('-').map(Number);
    currentKhDate = new Date(y, m-1, dd);
    loadKehadiranMatrix();
  };
  const prev = $('khPrevDay'); if (prev) prev.onclick = ()=>{ const d=new Date(currentKhDate); d.setDate(d.getDate()-1); currentKhDate=d; inp.value=dateToInputStr(d); loadKehadiranMatrix(); };
  const next = $('khNextDay'); if (next) next.onclick = ()=>{ const d=new Date(currentKhDate); d.setDate(d.getDate()+1); currentKhDate=d; inp.value=dateToInputStr(d); loadKehadiranMatrix(); };
  const tdy  = $('khToday');   if (tdy)  tdy.onclick = ()=>{ currentKhDate=new Date(); inp.value=dateToInputStr(currentKhDate); loadKehadiranMatrix(); };
}

async function loadKehadiranMatrix(){
  try {
    const d = new Date(currentKhDate);
    buildWeekNav(d);
    const titleEl = $('khTitle');
    if (titleEl){
      titleEl.textContent = 'Kehadiran Harian | ' + d.toLocaleDateString('id-ID',{weekday:'long', day:'2-digit', month:'long', year:'numeric'});
    }
    const start = new Date(d); start.setHours(0,0,0,0);
    const end   = new Date(d); end.setHours(23,59,59,999);
    const lookAhead = new Date(d); lookAhead.setDate(lookAhead.getDate()+1); lookAhead.setHours(11,59,59,999);
    // Look-behind: muat juga KEMARIN, biar bisa deteksi sesi lintas tengah malam yang MULAI kemarin
    // (mis. lembur nembus jam 00:xx). Ekornya jangan dihitung sebagai kehadiran hari ini.
    const lookBehind = new Date(d); lookBehind.setDate(lookBehind.getDate()-1); lookBehind.setHours(0,0,0,0);
    const q = query(collection(db,'absensi'),
      where('ts','>=', Timestamp.fromDate(lookBehind)),
      where('ts','<=', Timestamp.fromDate(lookAhead)),
      orderBy('ts','asc'));
    // 1) Load semua karyawan terdaftar sebagai master list (semua harus muncul, hadir/belum)
    const byUid = {};
    // PR-CL132: tukar libur di tanggal ini menang atas hari libur tetap (sama dengan absensi.libur_pada).
    const _tglKh = dateToInputStr(d);
    const _tukarKh = new Map();
    try { (await liburTukarDaftar(_tglKh, _tglKh)).forEach(t => { if (t.tanggal_libur === _tglKh) _tukarKh.set(t.karyawan_id, true); else if (t.tanggal_asal === _tglKh) _tukarKh.set(t.karyawan_id, false); }); }
    catch(e){ console.warn('tukar libur:', e); }
    try {
      const kSnap = await getDocs(collection(db,'karyawan'));
      kSnap.forEach(docSnap => {
        const k = docSnap.data() || {};
        const uid = docSnap.id || k.uid || k.email || '';
        if (!uid) return;
        catatPA(uid, k);
        byUid[uid] = {
          uid,
          isPA: isPAHari(uid, dateToInputStr(d)), // PR-CL124
          nama: k.nama || (k.email||'').split('@')[0] || '-',
          email: k.email || '',
          jamKerja: (k.jamKerja!=null ? Number(k.jamKerja) : 9),
          nonaktif: (k.nonaktif===true),
          liburHari: (k.liburHari!=null ? Number(k.liburHari) : null),
          libur: _tukarKh.has(uid) ? _tukarKh.get(uid) : (k.liburHari!=null && Number(k.liburHari) === d.getDay()),
          events: [],
          byTipe: {}
        };
      });
    } catch(e){ console.warn('load karyawan master gagal:', e); }
    // 2) Merge events absensi tanggal terpilih ke master list
    const snap = await getDocs(q);
    const _endMs = end.getTime();
    const _startMs = start.getTime();
    snap.forEach(docSnap => {
      const r = Object.assign({ _id:docSnap.id }, docSnap.data());
      const uid = r.uid || r.email || '';
      if (!uid) return;
      if (!byUid[uid]) byUid[uid] = { uid, nama:r.nama||(r.email||'').split('@')[0]||'-', email:r.email||'', events:[], byTipe:{} };
      if (!byUid[uid].nama || byUid[uid].nama==='-') byUid[uid].nama = r.nama || byUid[uid].nama;
      if (!byUid[uid].email) byUid[uid].email = r.email || '';
      const rTs = r.ts && r.ts.toDate ? r.ts.toDate().getTime() : 0;
      if (rTs < _startMs){
        // Event KEMARIN — dipakai hanya untuk deteksi sesi lintas tengah malam, bukan kehadiran hari ini.
        byUid[uid]._prevEvents = byUid[uid]._prevEvents || [];
        byUid[uid]._prevEvents.push(r);
      } else if (rTs > _endMs){
        byUid[uid]._nextDayEvents = byUid[uid]._nextDayEvents || [];
        byUid[uid]._nextDayEvents.push(r);
      } else {
        byUid[uid].events.push(r);
        if (!byUid[uid].byTipe[r.tipe]) byUid[uid].byTipe[r.tipe] = r;
      }
    });
    // Look-ahead: kalau shift HARI INI masih terbuka saat lewat tengah malam, klaim EKOR-nya di pagi besok.
    // Ekor = semua event besok SEBELUM clock_in pertama besok (clock_in besok = mulai shift baru, bukan lanjutan).
    // Ini nangkep kasus lembur yang di-tap "Selesai Lembur" lewat tengah malam (overtime_in/out jam 00:xx).
    Object.keys(byUid).forEach(u=>{
      const next = byUid[u]._nextDayEvents || [];
      delete byUid[u]._nextDayEvents;
      if (!next.length) return;
      const _ms = e => (e.ts && e.ts.toDate ? e.ts.toDate().getTime() : 0);
      next.sort((a,b)=> _ms(a) - _ms(b));
      // Shift hari ini masih terbuka? (ada clock_in/overtime_in yang belum ditutup clock_out/overtime_out hari ini)
      let lastInToday = 0, lastOutToday = 0;
      (byUid[u].events||[]).forEach(e=>{
        const ms = _ms(e);
        if (e.tipe === 'clock_in' || e.tipe === 'overtime_in'){ if (ms > lastInToday) lastInToday = ms; }
        if (e.tipe === 'clock_out' || e.tipe === 'overtime_out'){ if (ms > lastOutToday) lastOutToday = ms; }
      });
      if (!(lastInToday > 0 && lastInToday > lastOutToday)) return; // hari ini sudah tutup -> jangan klaim apa pun dari besok
      // Batas: clock_in PERTAMA besok = mulai shift baru besok. Event besok sebelum itu = lanjutan shift hari ini.
      let firstClockInNext = Infinity;
      for (const e of next){ if (e.tipe === 'clock_in'){ firstClockInNext = _ms(e); break; } }
      for (const e of next){
        if (_ms(e) >= firstClockInNext) break;
        byUid[u].events.push(e); // byTipe dibangun ulang di tahap normalisasi
      }
    });
    // ===== Look-behind: buang EKOR shift kemarin yang jatuh di dini hari ini =====
    // Kalau kemarin ada sesi yang MASIH TERBUKA saat lewat tengah malam (jam masuk terakhir > jam keluar
    // terakhir kemarin), maka event hari ini SAMPAI penutup shift itu (clock_out/overtime_out pertama) adalah
    // ekor shift kemarin. Shift diikat ke hari MULAI-nya, jadi ekornya tidak dihitung sebagai kehadiran hari ini.
    // (Kalau ada clock_in BARU hari ini, biarkan logika "buang sisa" di bawah yang urus — jangan disentuh di sini.)
    Object.keys(byUid).forEach(u=>{
      const prev = byUid[u]._prevEvents || [];
      delete byUid[u]._prevEvents;
      if (!prev.length) return;
      let lastInPrev = 0, lastOutPrev = 0;
      for (const e of prev){
        const ms = e.ts && e.ts.toDate ? e.ts.toDate().getTime() : 0;
        if (e.tipe === 'clock_in' || e.tipe === 'overtime_in'){ if (ms > lastInPrev) lastInPrev = ms; }
        if (e.tipe === 'clock_out' || e.tipe === 'overtime_out'){ if (ms > lastOutPrev) lastOutPrev = ms; }
      }
      const sesiTerbukaKemarin = lastInPrev > 0 && lastInPrev > lastOutPrev;
      if (!sesiTerbukaKemarin) return;
      const today = (byUid[u].events || []).slice().sort((a,b)=>{
        const ta = a.ts && a.ts.toDate ? a.ts.toDate().getTime() : 0;
        const tb = b.ts && b.ts.toDate ? b.ts.toDate().getTime() : 0;
        return ta - tb;
      });
      // Ada clock_in baru hari ini = shift baru -> serahkan ke "buang sisa" di bawah, jangan diutak-atik.
      if (today.some(e => e.tipe === 'clock_in')) return;
      // Penutup shift kemarin = clock_out/overtime_out PERTAMA hari ini. Kalau tak ada, sesi masih "lupa clock out".
      let penutupMs = Infinity;
      for (const e of today){ if (e.tipe === 'clock_out' || e.tipe === 'overtime_out'){ penutupMs = e.ts.toDate().getTime(); break; } }
      // Simpan hanya event SETELAH penutup (aktivitas hari ini yang beneran); buang ekor kemarin (<= penutup).
      byUid[u].events = today.filter(e=>{
        const ms = e.ts && e.ts.toDate ? e.ts.toDate().getTime() : 0;
        return ms > penutupMs;
      });
      // byTipe akan dibangun ulang dari events di tahap normalisasi berikutnya.
    });
    // ===== Normalize byTipe untuk shift overnight =====
    // clock_out yang muncul SEBELUM clock_in pertama = orphan (sisa shift kemaren) -> skip.
    // Pilih _out yang waktunya >= pasangan _in nya.
    const SHIFT_PAIRS = { clock_out:'clock_in', break_out:'break_in', pause_out:'pause_in', overtime_out:'overtime_in' };
    Object.keys(byUid).forEach(u=>{
      const evs = (byUid[u].events||[]).slice().sort((a,b)=>{
        const ta = (a.ts && a.ts.toDate) ? a.ts.toDate().getTime() : 0;
        const tb = (b.ts && b.ts.toDate) ? b.ts.toDate().getTime() : 0;
        return ta - tb;
      });
      const bt = {};
      ['clock_in','break_in','pause_in','overtime_in'].forEach(tIn=>{
        const ev = evs.find(e=>e.tipe===tIn);
        if (ev) bt[tIn] = ev;
      });
      Object.keys(SHIFT_PAIRS).forEach(tOut=>{
        const tIn = SHIFT_PAIRS[tOut];
        const inEv = bt[tIn];
        if (!inEv) return; // no _in -> skip _out (orphan dari shift kemaren)
        const inTs = (inEv.ts && inEv.ts.toDate) ? inEv.ts.toDate().getTime() : 0;
        for (const e of evs){
          if (e.tipe !== tOut) continue;
          const ts = (e.ts && e.ts.toDate) ? e.ts.toDate().getTime() : 0;
          if (ts >= inTs){ bt[tOut] = e; break; }
        }
      });
      // === Fix sesi lintas tengah malam: kalau ada clock_in beneran hari ini,
      // buang sisa lembur/break/pause yang waktunya SEBELUM clock_in (itu sisa shift kemarin yang lupa di-clock out). ===
      if (bt.clock_in) {
        const __ciTs = (bt.clock_in.ts && bt.clock_in.ts.toDate) ? bt.clock_in.ts.toDate().getTime() : 0;
        ['break_in','break_out','pause_in','pause_out','overtime_in','overtime_out'].forEach(function(__k){
          const __e = bt[__k];
          if (!__e) return;
          const __ts = (__e.ts && __e.ts.toDate) ? __e.ts.toDate().getTime() : 0;
          if (__ts < __ciTs) delete bt[__k];
        });
      }
      byUid[u].byTipe = bt;
    });
    // Karyawan nonaktif (resign): sembunyikan dari matrix kecuali dia memang ada absen di hari ini.
    Object.keys(byUid).forEach(u=>{ const r = byUid[u]; if (r.nonaktif && (!r.events || r.events.length===0)) delete byUid[u]; });
    khRowsCache = byUid;
    renderKehadiranMatrix();
    renderKhSummary();
  } catch(err){
    console.error('loadKehadiranMatrix error:', err);
    alert('Gagal load kehadiran: ' + (err.message||err));
  }
}

function renderKhSummary(){
  const sum = $('khSummary'); if (!sum) return;
  const uids = Object.keys(khRowsCache);
  let working=0, onBreak=0, paused=0, finish=0, belum=0, hadir=0, libur=0;
  uids.forEach(u=>{
    const bt = khRowsCache[u].byTipe || {};
    const hasAny = Object.keys(bt).length > 0;
    if (!hasAny){ if (khRowsCache[u].libur) libur++; else belum++; return; }
    hadir++;
    if (bt.clock_out || bt.overtime_out) finish++;
    else if (bt.break_in && !bt.break_out) onBreak++;
    else if (bt.pause_in && !bt.pause_out) paused++;
    else if (bt.clock_in || bt.overtime_in) working++;
  });
  sum.innerHTML =
    '<div class="kh-stat"><b>'+hadir+'</b><small>Hadir</small></div>'+
    '<div class="kh-stat"><b>'+working+'</b><small>On Working</small></div>'+
    '<div class="kh-stat"><b>'+onBreak+'</b><small>On Break</small></div>'+
    '<div class="kh-stat"><b>'+paused+'</b><small>Paused</small></div>'+
    '<div class="kh-stat"><b>'+finish+'</b><small>Finish</small></div>'+
    '<div class="kh-stat"><b>'+belum+'</b><small>Belum Hadir</small></div>'+
    '<div class="kh-stat"><b>'+libur+'</b><small>🌴 Libur</small></div>';
}

function gpsDotFor(row){
  const ci = row.byTipe['clock_in'];
  if (!ci || ci.inRadius === undefined || ci.inRadius === null) return '<span class="gps-dot gps-na" title="GPS tidak terdeteksi"></span>';
  if (ci.gpsExempt) return '<span class="gps-dot" title="GPS dilewati (HP lokasi bermasalah) — lokasi tidak diverifikasi" style="background:#60a5fa"></span>';
  return ci.inRadius
    ? '<span class="gps-dot gps-in" title="GPS dalam jangkauan ('+ (ci.jarak||0) +'m)"></span>'
    : '<span class="gps-dot gps-out" title="GPS di luar jangkauan ('+ (ci.jarak||0) +'m)"></span>';
}

function statusBadgeFor(row){
  const bt = row.byTipe || {};
  if (!Object.keys(bt).length) return '<span class="kh-badge kh-belum">Belum Hadir</span>';
  // Prioritas state (tidak bergantung urutan timestamp):
  if (bt.clock_out || bt.overtime_out) return '<span class="kh-badge kh-finish">Finished</span>';
  if (bt.break_in && !bt.break_out) return '<span class="kh-badge kh-break">Break</span>';
  if (bt.pause_in && !bt.pause_out) return '<span class="kh-badge kh-pause">Paused</span>';
  // Sesi nyangkut: clock_in tanpa clock_out yang umurnya > 18 jam = lupa Clock Out.
  if ((bt.clock_in || bt.overtime_in) && !bt.clock_out && !bt.overtime_out) {
    const ciEv = bt.clock_in || bt.overtime_in;
    const ciMs = (ciEv && ciEv.ts) ? (ciEv.ts.toMillis ? ciEv.ts.toMillis() : (ciEv.ts.toDate ? ciEv.ts.toDate().getTime() : 0)) : 0;
    if (ciMs && (Date.now() - ciMs) > 18 * 60 * 60 * 1000) {
      return '<span class="kh-badge kh-lupa" title="Clock In lebih dari 18 jam tanpa Clock Out. Kemungkinan lupa Clock Out. Isi jam pulang di kolom Clock Out untuk koreksi.">\u26A0 Lupa Clock Out</span>';
    }
  }
  if (bt.clock_in || bt.overtime_in) return '<span class="kh-badge kh-working">Working</span>';
  return '<span class="kh-badge kh-belum">Belum Hadir</span>';
}

function renderKehadiranMatrix(){
  const tb = document.querySelector('#tblKehadiranMatrix tbody');
  if (!tb) return;
  tb.innerHTML = '';
  const uids = Object.keys(khRowsCache).sort((a,b)=>{
    // PR-CL124: PA dikumpulkan di bawah, terpisah dari tim.
    const pa = (khRowsCache[a].isPA ? 1 : 0) - (khRowsCache[b].isPA ? 1 : 0);
    if (pa) return pa;
    const na = (khRowsCache[a].nama||'').toLowerCase();
    const nb = (khRowsCache[b].nama||'').toLowerCase();
    return na.localeCompare(nb);
  });
  if (!uids.length){
    $('khEmpty').textContent = 'Belum ada record absensi pada tanggal ini.';
    return;
  }
  $('khEmpty').textContent = '';
  uids.forEach(uid=>{
    const row = khRowsCache[uid];
    const tr = document.createElement('tr');
    // Lupa Clock Out: clock_in > 18 jam tanpa clock_out/overtime_out -> hitung jam keluar otomatis.
    // Rumus: clock_in + (kontrak-1 jam kerja efektif) + min(istirahat aktual, 1 jam). Display-only, tidak tulis DB.
    (function(){
      const _bt = row.byTipe || {};
      const _ciEv = _bt.clock_in || _bt.overtime_in;
      if (!_ciEv || _bt.clock_out || _bt.overtime_out) return;
      if (!_ciEv.ts || !_ciEv.ts.toDate) return;
      const _ciMs = _ciEv.ts.toDate().getTime();
      if ((Date.now() - _ciMs) <= 18*60*60*1000) return;
      const _kontrak = Number(row.jamKerja) || 9;
      let _restMs = 0; const _open = {};
      (row.events||[]).forEach(function(e){
        if (!e.ts || !e.ts.toDate) return;
        const _m = e.ts.toDate().getTime();
        if (e.tipe==='break_in' || e.tipe==='pause_in') _open[e.tipe.replace('_in','')] = _m;
        else if (e.tipe==='break_out' || e.tipe==='pause_out'){ const _b=e.tipe.replace('_out',''); if(_open[_b]!=null){ _restMs += _m-_open[_b]; _open[_b]=null; } }
      });
      const _restCap = Math.min(_restMs, 60*60*1000);
      const _outMs = _ciMs + Math.max(0,(_kontrak-1))*60*60*1000 + _restCap;
      const _d = new Date(_outMs);
      row._autoOut = { ts:{ toDate:function(){ return _d; } }, _autoLupa:true };
    })();
    // === Kerja Efektif + Lembur (rumus, display-only) ===
    (function(){
      const _bt = row.byTipe || {};
      const _ci = _bt.clock_in || _bt.overtime_in;
      let _end = _bt.clock_out || _bt.overtime_out || row._autoOut;
      if (!_ci || !_ci.ts || !_ci.ts.toDate || !_end || !_end.ts || !_end.ts.toDate) return;
      const _ciMs = _ci.ts.toDate().getTime();
      let _spanMs = _end.ts.toDate().getTime() - _ciMs;
      if (_spanMs < 0) _spanMs += 24*60*60*1000;
      // Clamp: hanya hitung jeda yang DALAM sesi [clock-in .. clock-out], biar data nyangkut/rusak tidak salah hitung.
      const _endMsC0 = _end.ts.toDate().getTime(); const _endMsC = (_endMsC0 < _ciMs) ? (_endMsC0 + 24*60*60*1000) : _endMsC0;
      function _sumPairs(inT, outT){
        let _tot = 0, _open = null, _maxOne = 0;
        const _list = (row.events||[]).slice().filter(function(e){return e.ts&&e.ts.toDate;}).sort(function(a,b){return a.ts.toDate()-b.ts.toDate();});
        _list.forEach(function(e){
          if (e.tipe===inT) _open = e.ts.toDate().getTime();
          else if (e.tipe===outT && _open!=null){ const _s=Math.max(_open,_ciMs), _e=Math.min(e.ts.toDate().getTime(),_endMsC); const _dms = _e-_s; if(_dms>0){ _tot+=_dms; if(_dms>_maxOne)_maxOne=_dms; } _open=null; }
        });
        return { tot:_tot, maxOne:_maxOne };
      }
      const _brk = _sumPairs('break_in','break_out');
      const _pse = _sumPairs('pause_in','pause_out');
      // Override istirahat manual (owner) — buat kasus "lupa tap selesai istirahat". Disimpan di clock_in doc.
      let _brkTot = _brk.tot, _brkOvr = false;
      const _bio = _bt.clock_in && _bt.clock_in.istirahatOverrideMin;
      if (_bio !== undefined && _bio !== null && _bio !== ''){ const _n = Math.round(Number(_bio)); if (Number.isFinite(_n)){ _brkTot = Math.max(0, _n) * 60000; _brkOvr = true; } }
      row._istirahatMs = _brkTot;
      row._istirahatOverridden = _brkOvr;
      const _efektifMs = _spanMs - _brkTot - _pse.tot;
      const _kontrak = Number(row.jamKerja) || 9;
      const _netMs = Math.max(0, (_kontrak-1)) * 60*60*1000;
      row._efektifMs = _efektifMs;
      row._lemburCalcMs = Math.max(0, _efektifMs - _netMs);
      row._durAnom = (!_brkOvr && _brk.maxOne > 2*60*60*1000) || (_pse.maxOne > 2*60*60*1000) || (_efektifMs < 0);
    })();
    tr.dataset.uid = uid;
    if (row.isPA) tr.classList.add('kh-pa');
    let cells = '<td class="col-nama">'+ gpsDotFor(row) +' '+ (row.nama||'-') + (row.isPA ? PA_BADGE : '') + (row.nonaktif ? ' <span class="kh-badge" title="Sudah resign / dinonaktifkan">Nonaktif</span>' : '') + (row.libur ? ' <span class="kh-badge" style="background:#12291f;color:#6ee7b7" title="Dijadwalkan libur hari ini">🌴 Libur</span>' : '') +'</td>';
    cells += '<td>'+ statusBadgeFor(row) +'</td>';
    // Pairs untuk akumulasi durasi: durasi disisipkan setelah kolom *_out pasangannya
    const DUR_PAIRS = {
      'clock_out':   { inTipe:'clock_in',    label:'Total Kerja' },
      'break_out':   { inTipe:'break_in',    label:'Dur. Istirahat' },
      'pause_out':   { inTipe:'pause_in',    label:'Dur. Pause' },
      'overtime_out':{ inTipe:'overtime_in', label:'Dur. Lembur' }
    };
    MATRIX_COLS.forEach(col=>{
      const ev = row.byTipe[col.tipe];
      // Jam Keluar: kalau tidak ada clock_out, pakai overtime_out (Selesai Lembur) sebagai jam keluar.
      let ev2 = ev;
      if (col.tipe === 'clock_out' && !ev2 && row.byTipe['overtime_out']) ev2 = row.byTipe['overtime_out'];
      if (col.tipe === 'clock_out' && !ev2 && row._autoOut) ev2 = row._autoOut;
      const val = ev2 && ev2.ts && ev2.ts.toDate ? fmtHM(ev2.ts.toDate()) : '';
      const editedFlag = (ev2 && (ev2._autoLupa||ev2.editedByOwner||ev2.manualEdit)) ? ' kh-edited' : '';
      const autoTitle = (ev2 && ev2._autoLupa) ? ' title="Jam keluar OTOMATIS (lupa Clock Out >18 jam). Dihitung dari durasi kontrak + istirahat. Edit untuk koreksi."' : '';
      // Clock Out darurat tanpa kode admin -> tanda merah mencolok (PR-CL55).
      const daruratFlag = (col.tipe === 'clock_out' && ev2 && ev2.kodeVerif === 'darurat')
        ? '<span title="Clock Out DARURAT tanpa kode admin - wajib dicek" style="color:#f87171;font-weight:700;font-size:14px">&#9888;</span> ' : '';
      if (col.tipe === 'clock_in' || col.tipe === 'clock_out') cells += '<td>'+daruratFlag+'<input type="text" inputmode="numeric" maxlength="5" placeholder="--:--" class="kh-time'+editedFlag+'" data-tipe="'+col.tipe+'" value="'+val+'" data-orig="'+val+'"'+autoTitle+'></td>';
      const pair = DUR_PAIRS[col.tipe];
      if (pair){
        const evIn = row.byTipe[pair.inTipe];
        // Total Kerja: kalau tidak ada clock_out, pakai overtime_out (Selesai Lembur) sebagai jam keluar.
        let evEnd = ev;
        if (col.tipe === 'clock_out' && !evEnd) evEnd = row.byTipe['overtime_out'];
        if (col.tipe === 'clock_out' && !evEnd && row._autoOut) evEnd = row._autoOut;
        function _fmtMs(ms){ if(ms==null) return '0'; if(ms<0) ms=0; const _m=Math.round(ms/60000); const _h=Math.floor(_m/60); const _mm=_m%60; return _h===0 ? _mm+'mn' : (_mm===0 ? _h+'j' : _h+'j '+_mm+'mn'); }
        let durTxt = (evIn && evEnd) ? fmtDur(evIn, evEnd) : '0';
        // Dur. Lembur: pakai rumus Kerja Efektif - (kontrak-1), bukan selisih overtime_in/out (sering rusak).
        function _lemHHMM(min){ if(min==null) return ''; if(min<0) min=0; const _h=Math.floor(min/60); const _m=Math.round(min%60); return _h+':'+String(_m).padStart(2,'0'); }
        let _lemMin = null, _lemOverridden = false;
        if (col.tipe === 'overtime_out'){
          const _ciDoc = row.byTipe && row.byTipe['clock_in'];
          if (_ciDoc && _ciDoc.lemburOverrideMin !== undefined && _ciDoc.lemburOverrideMin !== null && _ciDoc.lemburOverrideMin !== ''){
            var __ovrN = Math.round(Number(_ciDoc.lemburOverrideMin)); if (Number.isFinite(__ovrN)) { _lemMin = __ovrN; _lemOverridden = true; }
          } else if (row.byTipe && row.byTipe['overtime_out'] && Number.isFinite(row._lemburCalcMs)){
            // Hanya tampilkan lembur kalau karyawan beneran tap "Selesai Lembur" (overtime_out)
            // atau owner isi manual (cabang override di atas). Biar angka di sini = yang dibayar Payroll.
            _lemMin = Math.round(row._lemburCalcMs/60000);
          }
          if (!Number.isFinite(_lemMin)) _lemMin = null;
          if (_lemMin !== null) durTxt = _fmtMs(_lemMin*60000);
        }
        // PR-CL124: PA tidak punya istirahat/pause/lembur — kolomnya strip, Total Kerja = lama hadir.
        if (row.isPA && col.tipe !== 'clock_out'){
          cells += '<td class="kh-dur muted" title="Personal Assistant: tidak dihitung">&mdash;</td>';
          return;
        }
        const _anomMark = (col.tipe === 'overtime_out' && row._durAnom) ? ' kh-anom' : '';
        const _anomTitle = (col.tipe === 'overtime_out' && row._durAnom) ? ' (DATA PERLU REVIEW: tap istirahat/pause tidak lengkap)' : '';
        if (col.tipe === 'overtime_out'){
          const _lemVal = (_lemMin!==null)? _lemHHMM(_lemMin) : '';
          const _lemShow = _lemVal ? _lemVal : '0:00';
          cells += '<td class="kh-dur kh-lembur-cell'+_anomMark+(_lemOverridden?' kh-lembur-ovr':'')+'" title="'+pair.label+_anomTitle+(_lemOverridden?' (di-set MANUAL oleh owner)':'')+'">'+(_anomMark?'\u26a0 ':'')+'<span class="kh_lembur_disp" title="Klik untuk edit lembur">'+_lemShow+'</span><input type="text" inputmode="numeric" maxlength="5" placeholder="0:00" class="kh_lembur" data-tipe="lembur_override" value="'+_lemVal+'" data-orig="'+_lemVal+'" style="display:none"></td>';
        } else if (col.tipe === 'break_out'){
          // Dur. Istirahat: bisa di-override manual owner (mirror lembur) buat kasus "lupa tap selesai istirahat".
          let _brkMs = row._istirahatMs;
          if (_brkMs == null){ _brkMs = (evIn && evEnd && evIn.ts && evEnd.ts && evIn.ts.toDate && evEnd.ts.toDate) ? Math.max(0, evEnd.ts.toDate().getTime() - evIn.ts.toDate().getTime()) : 0; }
          const _brkOvr = !!row._istirahatOverridden;
          const _brkShow = _fmtMs(_brkMs);
          const _brkVal = _lemHHMM(Math.round(_brkMs/60000));
          // PR-CL141: tanda Istirahat Bareng / susulan (istirahat sendiri sesudah divisinya bareng).
          const _brIns = (row.events||[]).filter(function(e){ return e.tipe === 'break_in'; });
          const _tagBareng = _brIns.some(function(e){ return e.flag === 'istirahat_bareng'; }) ? '<span class="bareng-tag" title="Ikut Istirahat Bareng">bareng</span>' : '';
          const _susEv = _brIns.filter(function(e){ return e.flag === 'susulan'; });
          const _tagSus = _susEv.length ? ('<span class="bareng-tag ' + (_susEv.some(function(e){ return e.kodeVerif === 'darurat'; }) ? 'darurat' : 'susulan') + '" title="Istirahat SUSULAN: sendiri sesudah divisinya Istirahat Bareng' + (_susEv.some(function(e){ return e.kodeVerif === 'darurat'; }) ? ' — TANPA kode admin' : ' — pakai kode admin') + '">susulan</span>') : '';
          cells += '<td class="kh-dur kh-istirahat-cell'+(_brkOvr?' kh-istirahat-ovr':'')+'" title="Dur. Istirahat'+(_brkOvr?' (di-set MANUAL oleh owner)':'')+' \u2014 klik untuk edit"><span class="kh_ist_disp" title="Klik untuk edit istirahat">'+_brkShow+'</span>'+_tagBareng+_tagSus+'<input type="text" inputmode="numeric" maxlength="5" placeholder="0:00" class="kh_istirahat" data-tipe="istirahat_override" value="'+_brkVal+'" data-orig="'+_brkVal+'" style="display:none"></td>';
        } else {
          cells += '<td class="kh-dur'+_anomMark+'" title="'+pair.label+_anomTitle+'">'+(_anomMark?'\u26a0 ':'')+durTxt+'</td>';
        }
        // Sisipkan kolom Kerja Efektif tepat setelah Total Kerja.
        if (col.tipe === 'clock_out' && row.isPA) { cells += '<td class="kh-dur muted" title="Personal Assistant: dibayar per hari hadir, lama hadir = Total Kerja">&mdash;</td>'; }
        else if (col.tipe === 'clock_out') { const _ef = (row._efektifMs!=null) ? _fmtMs(row._efektifMs) : '0'; cells +='<td class="kh-dur" title="Kerja Efektif (Total Kerja - istirahat - pause)">'+_ef+'</td>'; }
      }
    });
    cells += '<td class="col-aksi">'+
             '<button class="btn btn-sm btn-primary kh-save-row">Simpan</button>'+
             '<button class="btn btn-sm btn-ghost kh-delete-row" title="Hapus semua record karyawan ini di tanggal ini">Hapus</button>'+
             '</td>';
    tr.innerHTML = cells;
    tb.appendChild(tr);
  });
  tb.querySelectorAll('.kh-save-row').forEach(btn=>{
            btn.onclick = (e)=>{ const tr = e.target.closest('tr'); saveKehadiranRow(tr.dataset.uid, tr); };
        });
        tb.querySelectorAll('.kh-delete-row').forEach(btn=>{
            btn.onclick = (e)=>{ const tr = e.target.closest('tr'); deleteKehadiranRow(tr.dataset.uid); };
        });
        // === Auto-save per cell on change ===
        tb.querySelectorAll('input.kh-time').forEach(inp=>{
            inp.addEventListener('change', async ()=>{
                const tr = inp.closest('tr');
                if(!tr) return;
                await saveSingleKehadiranCell(tr.dataset.uid, inp);
            });
        // === Dur. Lembur: tampil teks bersih, klik buat edit ===
        tb.querySelectorAll('td.kh-lembur-cell').forEach(function(td){
            const disp = td.querySelector('.kh_lembur_disp');
            const inp  = td.querySelector('input.kh_lembur');
            if (!disp || !inp) return;
            function showInput(){ disp.style.display='none'; inp.style.display=''; inp.focus(); inp.select(); }
            function showDisp(){ const v=(inp.value||'').trim(); disp.textContent = v ? v : '0:00'; inp.style.display='none'; disp.style.display=''; }
            disp.addEventListener('click', showInput);
            inp.addEventListener('blur', function(){ showDisp(); });
            inp.addEventListener('keydown', function(e){ if(e.key==='Enter'){ e.preventDefault(); inp.blur(); } });
        });
        // === Dur. Istirahat: klik buat edit (override manual owner) ===
        tb.querySelectorAll('td.kh-istirahat-cell').forEach(function(td){
            const disp = td.querySelector('.kh_ist_disp');
            const inp  = td.querySelector('input.kh_istirahat');
            if (!disp || !inp) return;
            function showInput(){ disp.style.display='none'; inp.style.display=''; inp.focus(); inp.select(); }
            function showDisp(){ const v=(inp.value||'').trim(); disp.textContent = v ? v : '0'; inp.style.display='none'; disp.style.display=''; }
            disp.addEventListener('click', showInput);
            inp.addEventListener('blur', function(){ showDisp(); });
            inp.addEventListener('keydown', function(e){ if(e.key==='Enter'){ e.preventDefault(); inp.blur(); } });
        });
        });
}

async function saveKehadiranRow(uid, tr){
  const row = khRowsCache[uid];
  if (!row){ alert('Data karyawan tidak ditemukan.'); return; }
  const inputs = tr.querySelectorAll('input.kh-time, input.kh_lembur, input.kh_istirahat');
  const changes = [];
  inputs.forEach(inp=>{
    const tipe = inp.dataset.tipe;
    const newVal = (inp.value||'').trim();
    const origVal = inp.dataset.orig || '';
    if (newVal === origVal) return;
    changes.push({ tipe, newVal, origVal });
  });
  if (!changes.length){ alert('Tidak ada perubahan.'); return; }
  if (!confirm('Simpan '+changes.length+' perubahan untuk '+(row.nama||uid)+'?')) return;
  const dateBase = new Date(currentKhDate);
  let okCount = 0, errCount = 0;
  for (const ch of changes){
    try{
      if (ch.tipe === 'lembur_override'){
        const _ciDoc = row.byTipe && row.byTipe['clock_in'];
        if (!_ciDoc){ alert('Tidak bisa set lembur manual: tidak ada Clock In di hari ini.'); errCount++; continue; }
        let _mins = null;
        const _v = (ch.newVal||'').trim().replace(/[.,]/g, ':');
        if (_v !== ''){
          const _mm = _v.match(/^(\d{1,2}):([0-5]?\d)$/);
          if (_mm){ _mins = parseInt(_mm[1],10)*60 + parseInt(_mm[2],10); }
          else if (/^\d{1,3}$/.test(_v)){ _mins = parseInt(_v,10); }
          else { alert('Format lembur harus H:MM (contoh 0:38).'); errCount++; continue; }
        }
        await updateDoc(doc(db,'absensi', _ciDoc._id), { lemburOverrideMin: (_mins===null? null : _mins), editedByOwner: true, editedAt: serverTimestamp() });
        okCount++; continue;
      }
      if (ch.tipe === 'istirahat_override'){
        const _ciDoc = row.byTipe && row.byTipe['clock_in'];
        if (!_ciDoc){ alert('Tidak bisa set istirahat manual: tidak ada Clock In di hari ini.'); errCount++; continue; }
        let _mins = null;
        const _v = (ch.newVal||'').trim().replace(/[.,]/g, ':');
        if (_v !== ''){
          const _mm = _v.match(/^(\d{1,2}):([0-5]?\d)$/);
          if (_mm){ _mins = parseInt(_mm[1],10)*60 + parseInt(_mm[2],10); }
          else if (/^\d{1,3}$/.test(_v)){ _mins = parseInt(_v,10); }
          else { alert('Format istirahat harus H:MM (contoh 1:02).'); errCount++; continue; }
        }
        await updateDoc(doc(db,'absensi', _ciDoc._id), { istirahatOverrideMin: (_mins===null? null : _mins), editedByOwner: true, editedAt: serverTimestamp() });
        okCount++; continue;
      }
      const existing = row.byTipe[ch.tipe];
      if (ch.newVal === '' && existing){
        await deleteDoc(doc(db,'absensi', existing._id));
        okCount++;
      } else if (ch.newVal !== ''){
        const [hh,mm] = ch.newVal.split(':').map(Number);
        const newTs = new Date(dateBase); newTs.setHours(hh, mm, 0, 0);
        if (existing){
          await updateDoc(doc(db,'absensi', existing._id), {
            ts: Timestamp.fromDate(newTs),
            editedByOwner: true,
            manualEdit: true,
            editedAt: serverTimestamp()
          });
        } else {
          await addDoc(collection(db,'absensi'), {
            uid: row.uid,
            email: row.email,
            nama: row.nama,
            tipe: ch.tipe,
            ts: Timestamp.fromDate(newTs),
            manualEdit: true,
            editedByOwner: true,
            editedAt: serverTimestamp(),
            lokasi: null,
            jarak: null,
            inRadius: null
          });
        }
        okCount++;
      }
    }catch(e){
      console.error('save change err', ch, e);
      errCount++;
    }
  }
  alert('Selesai. Berhasil: '+okCount+', Gagal: '+errCount);
  await loadKehadiranMatrix();
}

async function deleteKehadiranRow(uid){
  const row = khRowsCache[uid];
  if (!row){ return; }
  if (!confirm('Hapus SEMUA record absensi milik '+(row.nama||uid)+' pada tanggal ini? Aksi ini tidak bisa di-undo.')) return;
  let ok=0,err=0;
  for (const ev of row.events){
    try{ await deleteDoc(doc(db,'absensi', ev._id)); ok++; }catch(e){err++;}
  }
  alert('Selesai. Dihapus: '+ok+', Gagal: '+err);
  await loadKehadiranMatrix();
}


/* ===========================================================
   REKAP KEHADIRAN (Hadirr-style) — date range summary per user
   =========================================================== */
let rekapEventsCache = [];
let rekapRangeFrom = null;
let rekapRangeTo = null;
let rekapDataCache = [];

function initRekap(){
  const elFrom = document.getElementById('rekapFrom');
  const elTo   = document.getElementById('rekapTo');
  const elSearch = document.getElementById('rekapSearch');
  const elLoad = document.getElementById('btnRekapLoad');
  const elExport = document.getElementById('btnRekapExport');
  const elQuickMonth = document.getElementById('btnRekapMonth');
  const elQuickWeek  = document.getElementById('btnRekapWeek');
  const elQuickToday = document.getElementById('btnRekapToday');
  if (!elFrom || !elTo) return;
  const today = new Date();
  const from30 = new Date(today); from30.setDate(from30.getDate()-29);
  if (!elFrom.value) elFrom.value = ymdR(from30);
  if (!elTo.value)   elTo.value   = ymdR(today);
  if (elLoad)   elLoad.onclick   = ()=>loadRekap();
  if (elExport) elExport.onclick = ()=>exportRekapCSV();
  if (elSearch) elSearch.oninput = ()=>renderRekap();
  if (elQuickMonth) elQuickMonth.onclick = ()=>{
    const t = new Date(); const a = new Date(t.getFullYear(),t.getMonth(),1);
    elFrom.value = ymdR(a); elTo.value = ymdR(t); loadRekap();
  };
  if (elQuickWeek) elQuickWeek.onclick = ()=>{
    const t = new Date(); const a = new Date(t); a.setDate(a.getDate()-6);
    elFrom.value = ymdR(a); elTo.value = ymdR(t); loadRekap();
  };
  if (elQuickToday) elQuickToday.onclick = ()=>{
    const t = new Date(); elFrom.value = ymdR(t); elTo.value = ymdR(t); loadRekap();
  };
}

function ymdR(d){
  const y = d.getFullYear();
  const m = String(d.getMonth()+1).padStart(2,'0');
  const dd= String(d.getDate()).padStart(2,'0');
  return y+'-'+m+'-'+dd;
}

function fmtHMr(totalMs){
  if (!totalMs || totalMs < 0) return '0';
  const totalMin = Math.floor(totalMs/60000);
  const h = Math.floor(totalMin/60);
  const m = totalMin % 60;
  return String(h).padStart(2,'0')+':'+String(m).padStart(2,'0');
}

async function loadRekap(){
  const elFrom = document.getElementById('rekapFrom');
  const elTo   = document.getElementById('rekapTo');
  const elTitle= document.getElementById('rekapTitle');
  const tbody  = document.querySelector('#tblRekap tbody');
  const empty  = document.getElementById('rekapEmpty');
  if (!elFrom || !elTo || !tbody) return;
  const fromStr = elFrom.value;
  const toStr   = elTo.value;
  if (!fromStr || !toStr){ alert('Pilih rentang tanggal'); return; }
  const from = new Date(fromStr+'T00:00:00');
  const to   = new Date(toStr+'T23:59:59');
  if (from > to){ alert('Tanggal "Dari" harus sebelum "Sampai"'); return; }
  rekapRangeFrom = from; rekapRangeTo = to;
  if (elTitle) elTitle.textContent = 'Ringkasan Kehadiran: ' + fromStr + ' s/d ' + toStr;
  tbody.innerHTML = '<tr><td colspan="10" class="muted center">Memuat data...</td></tr>';
  try {
    const qy = query(collection(db,'absensi'),
      where('ts','>=', Timestamp.fromDate(from)),
      where('ts','<=', Timestamp.fromDate(to)),
      orderBy('ts','asc'));
    const snap = await getDocs(qy);
    try { (await getDocs(collection(db,'karyawan'))).forEach(d => catatPA(d.id, d.data())); } catch(e){ console.warn('rekap PA:', e); } // PR-CL124
    const events = [];
    snap.forEach(d=>{
      const x = d.data();
      events.push({
        id: d.id,
        uid: x.uid,
        nama: x.nama || '-',
        tipe: x.tipe,
        waktu: x.ts?.toDate ? x.ts.toDate() : new Date(),
        inRadius: x.inRadius,
        terlambat: !!x.terlambat,
        jamKerja: x.jamKerja || 9
      });
    });
    const byUserDay = {};
    const userMeta = {};
    for (const e of events){
      const dk = ymdR(e.waktu);
      if (!byUserDay[e.uid]) byUserDay[e.uid] = {};
      if (!byUserDay[e.uid][dk]) byUserDay[e.uid][dk] = [];
      byUserDay[e.uid][dk].push(e);
      if (!userMeta[e.uid]) userMeta[e.uid] = { nama: e.nama, jamKerja: e.jamKerja };
    }
    const rows = [];
    for (const uid of Object.keys(byUserDay)){
      const meta = userMeta[uid];
      let hariHadir = 0, jamKerjaMs = 0, jamIstirahatMs = 0, jamLemburMs = 0;
      let terlambat = 0, belumLengkap = 0, totalEvents = 0, hariPA = 0;
      const _dayKeys = Object.keys(byUserDay[uid]).sort();
      for (let _i=0; _i<_dayKeys.length; _i++){
        const dk = _dayKeys[_i];
        const dayEvents = byUserDay[uid][dk].slice().sort((a,b)=>a.waktu-b.waktu);
        // Shift lewat tengah malam: clock_in tanpa clock_out -> pinjam clock_out dini hari besok
        // (yang muncul sebelum clock_in besok). Konsisten dgn Payroll & Kehadiran Harian.
        const _hasCId = dayEvents.some(e=>e.tipe==='clock_in');
        const _hasCOd = dayEvents.some(e=>e.tipe==='clock_out');
        if (_hasCId && !_hasCOd){
          const _next = _dayKeys[_i+1];
          if (_next){
            const _d0 = new Date(dk+'T00:00:00'); const _d1 = new Date(_next+'T00:00:00');
            if (Math.round((_d1-_d0)/86400000) === 1){
              const _nextEv = byUserDay[uid][_next] || [];
              const _nextCi = _nextEv.find(e=>e.tipe==='clock_in');
              const _cut = _nextCi ? _nextCi.waktu.getTime() : Infinity;
              const _coIdx = _nextEv.findIndex(e=>e.tipe==='clock_out' && e.waktu.getTime() < _cut);
              if (_coIdx >= 0){
                dayEvents.push(_nextEv[_coIdx]); _nextEv.splice(_coIdx,1);
                ['overtime_out','break_out','pause_out'].forEach(_tp=>{
                  for (let _z=0; _z<_nextEv.length; _z++){
                    if (_nextEv[_z].tipe===_tp && _nextEv[_z].waktu.getTime() < _cut){ dayEvents.push(_nextEv[_z]); _nextEv.splice(_z,1); _z--; }
                  }
                });
                dayEvents.sort((a,b)=>a.waktu-b.waktu);
                byUserDay[uid][_next] = _nextEv;
              }
            }
          }
        }
        totalEvents += dayEvents.length;
        const byTipe = {};
        for (const ev of dayEvents){
          if (!byTipe[ev.tipe]) byTipe[ev.tipe] = [];
          byTipe[ev.tipe].push(ev);
        }
        const hasCI = byTipe.clock_in && byTipe.clock_in.length;
        const hasCO = byTipe.clock_out && byTipe.clock_out.length;
        if (hasCI) hariHadir++;
        if (hasCI && byTipe.clock_in[0].terlambat) terlambat++;
        // PR-CL124: hari PA -> cuma lama hadir (masuk->pulang), tanpa istirahat & lembur.
        if (isPAHari(uid, dk)){
          if (hasCI) hariPA++;
          if (hasCI && hasCO){
            const _span = byTipe.clock_out[byTipe.clock_out.length-1].waktu - byTipe.clock_in[0].waktu;
            if (_span > 0) jamKerjaMs += _span;
          } else if (hasCI) belumLengkap++;
          continue;
        }
        if (hasCI && hasCO){
          const ci = byTipe.clock_in[0].waktu;
          const co = byTipe.clock_out[byTipe.clock_out.length-1].waktu;
          let work = co - ci;
          const bIn = byTipe.break_in || [];
          const bOut = byTipe.break_out || [];
          let breakSum = 0;
          for (let i=0;i<bIn.length;i++){
            const s = bIn[i].waktu; const e = bOut[i] ? bOut[i].waktu : null;
            if (s && e && e>s){ breakSum += (e-s); }
          }
          jamIstirahatMs += breakSum;
          work -= breakSum;
          const pIn = byTipe.pause_in || [];
          const pOut = byTipe.pause_out || [];
          let pauseSum = 0;
          for (let i=0;i<pIn.length;i++){
            const s = pIn[i].waktu; const e = pOut[i] ? pOut[i].waktu : null;
            if (s && e && e>s){ pauseSum += (e-s); }
          }
          work -= pauseSum;
          jamIstirahatMs += pauseSum; // gabung: total Istirahat = break + pause
          if (work > 0) jamKerjaMs += work;
        } else if (hasCI && !hasCO){
          belumLengkap++;
        }
        const otIn = byTipe.overtime_in || [];
        const otOut = byTipe.overtime_out || [];
        for (let i=0;i<otIn.length;i++){
          const s = otIn[i].waktu; const e = otOut[i] ? otOut[i].waktu : null;
          if (s && e && e>s) jamLemburMs += (e-s);
        }
      }
      rows.push({ uid, nama: meta.nama, hariHadir, jamKerjaMs, jamIstirahatMs, jamLemburMs, terlambat, belumLengkap, totalEvents,
                  isPA: hariPA > 0, semuaPA: hariPA > 0 && hariPA === hariHadir });
    }
    rows.sort((a,b)=>((a.isPA?1:0)-(b.isPA?1:0)) || a.nama.localeCompare(b.nama)); // PR-CL124: PA di bawah
    rekapEventsCache = events;
    rekapDataCache = rows;
    renderRekap();
    renderRekapSummary();
  } catch(e){
    console.error('loadRekap error', e);
    tbody.innerHTML = '<tr><td colspan="9" class="muted center" style="color:#dc2626">Gagal memuat data: '+(e.message||e)+'</td></tr>';
  }
}

function renderRekapSummary(){
  const el = document.getElementById('rekapSummary');
  if (!el) return;
  const rows = rekapDataCache;
  const totalKaryawan = rows.length;
  let totalHari = 0, totalKerja = 0, totalIstirahat = 0, totalLembur = 0, totalTelat = 0;
  for (const r of rows){
    totalHari += r.hariHadir;
    totalKerja += r.jamKerjaMs;
    totalIstirahat += r.jamIstirahatMs;
    totalLembur += r.jamLemburMs;
    totalTelat += r.terlambat;
  }
  el.innerHTML =
    '<div class="kh-stat"><div class="muted small">Karyawan</div><div class="stat-num">'+totalKaryawan+'</div></div>'+
    '<div class="kh-stat"><div class="muted small">Total Hari Hadir</div><div class="stat-num">'+totalHari+'</div></div>'+
    '<div class="kh-stat"><div class="muted small">Total Jam Kerja</div><div class="stat-num">'+fmtHMr(totalKerja)+'</div></div>'+
    '<div class="kh-stat"><div class="muted small">Total Istirahat</div><div class="stat-num">'+fmtHMr(totalIstirahat)+'</div></div>'+
    '<div class="kh-stat"><div class="muted small">Total Lembur</div><div class="stat-num">'+fmtHMr(totalLembur)+'</div></div>'+
    '<div class="kh-stat"><div class="muted small">Telat (hari)</div><div class="stat-num">'+totalTelat+'</div></div>';
}

function renderRekap(){
  const tbody = document.querySelector('#tblRekap tbody');
  const empty = document.getElementById('rekapEmpty');
  const search = (document.getElementById('rekapSearch')?.value || '').toLowerCase().trim();
  if (!tbody) return;
  const rows = rekapDataCache.filter(r => !search || r.nama.toLowerCase().includes(search));
  if (rows.length === 0){
    tbody.innerHTML = '';
    if (empty) empty.textContent = 'Tidak ada data pada rentang ini.';
    return;
  }
  if (empty) empty.textContent = '';
  tbody.innerHTML = rows.map((r,i)=>
      '<tr data-uid="'+(r.uid||'')+'" data-nama="'+((r.nama||'').replace(/"/g,'&quot;'))+'" class="rekap-row-clickable">'+
        '<td>'+(i+1)+'</td>'+
        '<td>'+r.nama+(r.isPA ? PA_BADGE : '')+'</td>'+
        '<td class="num">'+r.hariHadir+'</td>'+
        '<td class="num"'+(r.isPA ? ' title="PA: lama hadir (masuk sampai pulang)"' : '')+'>'+fmtHMr(r.jamKerjaMs)+'</td>'+
        '<td class="num">'+(r.semuaPA ? '&mdash;' : fmtHMr(r.jamIstirahatMs))+'</td>'+
        '<td class="num">'+(r.semuaPA ? '&mdash;' : fmtHMr(r.jamLemburMs))+'</td>'+
        '<td class="num">'+r.terlambat+'</td>'+
        '<td class="num">'+r.belumLengkap+'</td>'+
        '<td class="num">'+r.totalEvents+'</td>'+
        '<td><button class="btn btn-sm btn-primary btn-rekap-detail" data-uid="'+(r.uid||'')+'" data-nama="'+((r.nama||'').replace(/"/g,'&quot;'))+'">Detail</button></td>'+
      '</tr>'
    ).join('');
    tbody.querySelectorAll('.btn-rekap-detail').forEach(b=>{
      b.onclick = (e)=>{ e.stopPropagation(); openRekapDetail(b.dataset.uid, b.dataset.nama); };
    });
    tbody.querySelectorAll('tr.rekap-row-clickable').forEach(tr=>{
      tr.style.cursor='pointer';
      tr.onclick = ()=> openRekapDetail(tr.dataset.uid, tr.dataset.nama);
    });
}

function exportRekapCSV(){
  if (!rekapDataCache.length){ alert('Belum ada data untuk diekspor. Klik Tampilkan terlebih dahulu.'); return; }
  const elFrom = document.getElementById('rekapFrom');
  const elTo   = document.getElementById('rekapTo');
  const headers = ['No','Nama','Hari Hadir','Jam Kerja','Jam Istirahat','Jam Lembur','Terlambat (Hari)','Belum Lengkap','Total Event'];
  const lines = [headers.join(',')];
  rekapDataCache.forEach((r,i)=>{
    const cells = [
      i+1,
      '"'+r.nama.replace(/"/g,'""')+'"',
      r.hariHadir,
      fmtHMr(r.jamKerjaMs),
      fmtHMr(r.jamIstirahatMs),
      fmtHMr(r.jamLemburMs),
      r.terlambat,
      r.belumLengkap,
      r.totalEvents
    ];
    lines.push(cells.join(','));
  });
  const csv = '\uFEFF' + lines.join('\n');
  const blob = new Blob([csv], {type:'text/csv;charset=utf-8'});
  const url  = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'rekap-kehadiran_'+(elFrom?.value||'')+'_'+(elTo?.value||'')+'.csv';
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(()=>URL.revokeObjectURL(url), 1000);
}


// ===== Rekap Detail Modal (drill-down per karyawan) =====
function openRekapDetail(uid, nama){
    const modal = document.getElementById('rekapDetailModal');
    const title = document.getElementById('rekapDetailTitle');
    const tbody = document.querySelector('#tblRekapDetail tbody');
    const empty = document.getElementById('rekapDetailEmpty');
    if(!modal || !tbody) return;
    if(title){
        const from = document.getElementById('rekapFrom')?.value || '';
        const to = document.getElementById('rekapTo')?.value || '';
        title.textContent = 'Detail Kehadiran: ' + (nama||'-') + ' (' + from + ' s/d ' + to + ')';
    }
    const events = (rekapEventsCache||[]).filter(e=>e.uid===uid).sort((a,b)=>{
        const ta = a.waktu instanceof Date ? a.waktu.getTime() : 0;
        const tb = b.waktu instanceof Date ? b.waktu.getTime() : 0;
        return ta - tb;
    });
    if(events.length===0){
        tbody.innerHTML = '';
        if(empty) empty.textContent = 'Tidak ada event untuk karyawan ini pada rentang tanggal.';
    } else {
        if(empty) empty.textContent = '';
        const TIPE_LOCAL = { clock_in:'Clock In', clock_out:'Clock Out', break_in:'Istirahat', break_out:'Selesai Istirahat', overtime_in:'Mulai Lembur', overtime_out:'Selesai Lembur' };
        tbody.innerHTML = events.map(ev=>{
            const d = ev.waktu;
            const tgl = d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0');
            const jam = String(d.getHours()).padStart(2,'0')+':'+String(d.getMinutes()).padStart(2,'0')+':'+String(d.getSeconds()).padStart(2,'0');
            const opts = ['clock_in','clock_out','break_in','break_out','overtime_in','overtime_out']
                .map(v=>'<option value="'+v+'"'+(v===(ev.tipe||'')?' selected':'')+'>'+(TIPE_LOCAL[v]||v)+'</option>').join('');
            const status = ev.inRadius===true ? '<span class="badge-loc badge-in">In Office</span>' : (ev.inRadius===false ? '<span class="badge-loc badge-out">Out of Radius</span>' : '<span class="muted small">-</span>');
            return '<tr data-id="'+ev.id+'">'+
                '<td><input type="date" class="rd-edit-tgl" data-id="'+ev.id+'" value="'+tgl+'"></td>'+
                '<td><input type="text" inputmode="numeric" maxlength="5" placeholder="--:--" class="rd-edit-jam" data-id="'+ev.id+'" value="'+(jam||'').slice(0,5)+'"></td>'+
                '<td><select class="rd-edit-tipe" data-id="'+ev.id+'">'+opts+'</select></td>'+
                '<td>'+status+'</td>'+
                '<td><button class="btn-link rd-hapus" data-id="'+ev.id+'" data-nama="'+(nama||'').replace(/"/g,'&quot;')+'" data-tipe="'+(ev.tipe||'')+'" style="color:#dc2626">🗑️ Hapus</button></td>'+
            '</tr>';
        }).join('');
        tbody.querySelectorAll('.rd-edit-jam').forEach(inp=>{
            inp._origVal = inp.value;
            inp.onchange = async ()=>{
                const id = inp.dataset.id;
                const tglInput = tbody.querySelector('.rd-edit-tgl[data-id="'+id+'"]');
                const tglVal = tglInput ? tglInput.value : '';
                const jamVal = inp.value;
                if(!id || !tglVal || !jamVal){ alert('Tanggal/Jam tidak valid'); inp.value = inp._origVal; return; }
                try{
                    const newDate = new Date(tglVal + 'T' + jamVal);
                    if(isNaN(newDate.getTime())){ alert('Format jam tidak valid'); inp.value = inp._origVal; return; }
                    inp.classList.add('kh-saving');
                    await updateDoc(doc(db,'absensi', id), { ts: Timestamp.fromDate(newDate), editedByOwner: true, editedAt: serverTimestamp() });
                    inp.classList.remove('kh-saving'); inp.classList.add('kh-saved');
                    setTimeout(()=>inp.classList.remove('kh-saved'), 1200);
                    inp._origVal = inp.value;
                    const cev = rekapEventsCache.find(e=>e.id===id); if(cev) cev.waktu = newDate;
                }catch(err){
                    console.error('rd edit jam err', err);
                    inp.classList.remove('kh-saving');
                    alert('Gagal simpan jam: '+(err.message||err));
                    inp.value = inp._origVal;
                }
            };
        });
        tbody.querySelectorAll('.rd-edit-tgl').forEach(inp=>{
            inp._origVal = inp.value;
            inp.onchange = ()=>{
                const id = inp.dataset.id;
                const j = tbody.querySelector('.rd-edit-jam[data-id="'+id+'"]');
                if(j) j.dispatchEvent(new Event('change'));
            };
        });
        tbody.querySelectorAll('.rd-edit-tipe').forEach(sel=>{
            sel._origVal = sel.value;
            sel.onchange = async ()=>{
                const id = sel.dataset.id;
                const newTipe = sel.value;
                if(!id || !newTipe){ sel.value = sel._origVal; return; }
                try{
                    sel.classList.add('kh-saving');
                    await updateDoc(doc(db,'absensi', id), { tipe: newTipe, editedByOwner: true, editedAt: serverTimestamp() });
                    sel.classList.remove('kh-saving'); sel.classList.add('kh-saved');
                    setTimeout(()=>sel.classList.remove('kh-saved'), 1200);
                    sel._origVal = sel.value;
                    const cev = rekapEventsCache.find(e=>e.id===id); if(cev) cev.tipe = newTipe;
                }catch(err){
                    console.error('rd edit tipe err', err);
                    sel.classList.remove('kh-saving');
                    alert('Gagal simpan tipe: '+(err.message||err));
                    sel.value = sel._origVal;
                }
            };
        });
        tbody.querySelectorAll('.rd-hapus').forEach(b=>{
            b.onclick = async ()=>{
                const id = b.dataset.id;
                const nama = b.dataset.nama;
                const tipe = b.dataset.tipe;
                const TIPE_LBL = { clock_in:'Clock In', clock_out:'Clock Out', break_in:'Istirahat', break_out:'Selesai Istirahat', overtime_in:'Mulai Lembur', overtime_out:'Selesai Lembur' };
                const lbl = TIPE_LBL[tipe] || tipe;
                if(!confirm('Hapus event '+lbl+' milik '+nama+'?\n\nHanya event ini yang dihapus. Event lain tidak terpengaruh.')) return;
                try{
                    b.disabled = true; b.textContent = '...';
                    await deleteDoc(doc(db,'absensi', id));
                    const i = rekapEventsCache.findIndex(e=>e.id===id);
                    if(i>=0) rekapEventsCache.splice(i,1);
                    b.closest('tr').remove();
                    try{ if(typeof loadRekap==='function') loadRekap(); }catch(e){}
                }catch(err){
                    console.error('rd hapus err', err);
                    alert('Gagal hapus: '+(err.message||err));
                    b.disabled = false; b.textContent = '🗑️ Hapus';
                }
            };
        });
    }
    modal.classList.remove('hidden');
}
function closeRekapDetail(){
    document.getElementById('rekapDetailModal')?.classList.add('hidden');
}
document.addEventListener('DOMContentLoaded', ()=>{
    const closeBtn = document.getElementById('btnRekapDetailClose');
    if(closeBtn) closeBtn.onclick = closeRekapDetail;
    const modal = document.getElementById('rekapDetailModal');
    if(modal) modal.addEventListener('click', (e)=>{ if(e.target===modal) closeRekapDetail(); });
});


// Click logo brand untuk refresh halaman
(function(){
  const lg = document.getElementById('brandLogo');
  if (lg) lg.addEventListener('click', () => { window.location.reload(); });
})();


// ============================================================
// PAYROLL MODULE — gaji harian, dibayar bulanan
// ============================================================
// PR-CL87: input rupiah sering diketik pakai titik (1.750.000). Dulu kotaknya type=number
// jadi browser NOLAK isinya -> value kosong -> kesimpen 0 tanpa pesan error. Sekarang
// kotaknya text dan angkanya disaring di sini.
function __parseRp(v){ const d = String(v == null ? '' : v).replace(/[^0-9]/g, ''); return d ? parseInt(d, 10) : 0; }

// ===== PR-CL89: badge JABATAN + foto profil di tabel Payroll =====
// Kosakata jabatan disamain sama role di WMS biar sekali lihat langsung nyambung.
const PR_ROLE_STYLE = {
  'owner':        ['#3a2f12', '#fcd34d'],
  'kepala gudang':['#3b1d1d', '#fca5a5'],
  'superadmin':   ['#16233a', '#93c5fd'],
  'admin':        ['#0f2e2a', '#5eead4'],
  'operational':  ['#241a3a', '#c4b5fd'],
  'host live':    ['#331a2b', '#f9a8d4'],
  'packer':       ['#2a2118', '#fdba74'],
  'sourcing':     ['#1f2937', '#cbd5e1'],
  'trial':        ['#3a2f12', '#fbbf24'],
  'pa':           ['var(--gg-info-bg)', 'var(--gg-info-t)']   // PR-CL130: sama dengan badge PA
};
// PR-CL130: field Jabatan sekarang disalin otomatis dari jabatan WMS tiap jam
// (absensi.sinkron_jabatan_wms), jadi badge menampilkan teks jabatan WMS apa adanya.
// Daftar cadangan ini cuma dipakai kalau jabatan masih kosong (karyawan belum ada di WMS).
const PR_ROLE_SEED = {
  mila: 'superadmin', desti: 'admin', ila: 'admin',
  bunga: 'operational', rafi: 'operational', restu: 'operational',
  bahren: 'packer', dinda: 'packer', itang: 'packer', rafihm: 'packer',
  resta: 'packer', rifki: 'packer', yani: 'packer', naufal: 'sourcing'
};
// Warna badge ditentukan dari kata kunci jabatan; teksnya tetap jabatan asli.
function __prRoleWarna(raw){
  if (raw.includes('personal assistant')) return 'pa';
  if (raw.includes('owner')) return 'owner';
  if (raw.includes('kepala') || raw.includes('gudang') || raw.includes('supervisor') || raw.includes('head')) return 'kepala gudang';
  if (raw.includes('superadmin') || raw.includes('super admin') || raw.includes('lead')) return 'superadmin';
  if (raw.includes('admin')) return 'admin';
  if (raw.includes('host') || raw.includes('live')) return 'host live';
  if (raw.includes('operational') || raw.includes('operasional') || raw.includes('ops')) return 'operational';
  if (raw.includes('packer') || raw.includes('picker') || raw.includes('fulfillment') || raw.includes('receiving')) return 'packer';
  if (raw.includes('sourcing')) return 'sourcing';
  if (raw.includes('trial')) return 'trial';
  return '';
}
function __prRole(r){
  const raw = String(r.jabatan || '').trim();
  if (raw) return { teks: raw, warna: __prRoleWarna(raw.toLowerCase()) };
  const key = String(r.namaPanggilan || r.nama || '').trim().toLowerCase();
  const seed = PR_ROLE_SEED[key];
  return seed ? { teks: seed, warna: seed } : null;
}
function __prRoleBadge(r){
  const role = __prRole(r);
  if (!role) return '';
  const st = PR_ROLE_STYLE[role.warna] || ['#262626', '#a3a3a3'];
  const teks = String(role.teks).toUpperCase().replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  return '<span class="pr-role-badge" style="background:' + st[0] + ';color:' + st[1] + '">' + teks + '</span>';
}
// Foto profil: absensi nyimpen di koleksi `profil/{uid}.foto`; karyawan.photoURL jadi cadangan.
let __prFoto = {};
async function loadPayrollFotos(uids){
  const need = (uids || []).filter(u => u && !(u in __prFoto));
  if (!need.length) return;
  await Promise.all(need.map(async (u) => {
    try { const p = await getDoc(doc(db, 'profil', u)); __prFoto[u] = (p.exists() && p.data().foto) ? p.data().foto : ''; }
    catch (_) { __prFoto[u] = ''; }
  }));
}
function __prAvatar(r){
  const src = __prFoto[r.uid] || r.photoURL || '';
  if (src) return '<img class="pr-ava" src="' + src + '" alt="" loading="lazy" referrerpolicy="no-referrer" />';
  const ini = String(r.namaPanggilan || r.nama || '?').trim().charAt(0).toUpperCase();
  return '<span class="pr-ava ph">' + (ini || '?') + '</span>';
}
function __fmtRpPlain(n){ return (Number(n) || 0) === 0 ? '' : Number(n).toLocaleString('id-ID'); }
let __payrollData = null;
// PR-CL85: RATE LEMBUR FLAT — SAMA RATA buat SEMUA karyawan (keputusan owner).
// Sengaja angka tetap, bukan turunan dari base atau jam kontrak: lembur dianggap
// kerja tambahan yang nilainya sama siapa pun yang ngerjain. Base harian & upah
// pokok tetap beda-beda per orang (level/senioritas) — ini cuma soal lembur.
// Mau ubah nilainya? cukup ganti satu angka di bawah ini.
const RATE_LEMBUR_FLAT = 12500;

// ===== PR-CL127: lembur wajib ACC Lead / SPV / owner (keputusan owner 29 Sep 2026) =====
// Sesi (tanggal clock-in) mulai LEMBUR_ACC_MULAI: lembur dibayar hanya kalau statusnya
// 'disetujui' atau 'bebas' (Mila). Nunggu / ditolak / lewat batas H+1 = menit lembur dibayar 0,
// jam normal tetap. Override manual owner (lemburOverrideMin) tetap menang.
// Tanggal ini SAMA dengan absensi.lembur_acc_mulai() di database. Hari sebelumnya tidak berubah.
const LEMBUR_ACC_MULAI = '2026-09-29';
// PR-CL128: mulai tanggal yang sama, lembur semua orang KECUALI yang bebas ACC (Mila) dibayar
// 1,5x rate flat (Rp 12.500 x 1,5 = Rp 18.750/jam). Sengaja dihitung per hari di sini, bukan
// lewat kolom karyawan.multiplier_lembur, supaya periode lama tidak ikut berubah.
const LEMBUR_MULT_BARU = 1.5;
async function muatLemburAcc(start, end){
  const tgl = d => new Date(d).toLocaleDateString('sv-SE', { timeZone: 'Asia/Jakarta' });
  const res = { mulai: LEMBUR_ACC_MULAI, acc: [], bebas: new Set(), izin: [], nowMs: Date.now() };
  if (tgl(end) < LEMBUR_ACC_MULAI) return res;          // periode lama: tidak ada yang perlu dibaca
  const batas = q => { try{ return q.abortSignal(AbortSignal.timeout(15000)); }catch(_){ return q; } };
  const [r1, r2, r3] = await Promise.all([
    batas(sbAbsen.rpc('lembur_acc_rentang', { p_dari: tgl(start), p_sampai: tgl(end) }, { get: true })),
    batas(sbAbsen.from('lembur_akses').select('karyawan_id').eq('bebas_acc', true)),
    batas(sbAbsen.rpc('lembur_izin_rentang', { p_dari: tgl(start), p_sampai: tgl(end) }, { get: true }))
  ]);
  if (r1.error) throw r1.error;
  if (r2.error) throw r2.error;
  if (r3.error) throw r3.error;
  res.acc = r1.data || [];
  res.bebas = new Set((r2.data || []).map(x => x.karyawan_id));
  res.izin = r3.data || [];
  return res;
}
const LEMBUR_STATUS_LABEL = {
  menunggu: ['nunggu', '⏳ nunggu ACC'], ditolak: ['tolak', '❌ ditolak'],
  kedaluwarsa: ['tolak', '⌛ tidak di-ACC'], tanpa_pengajuan: ['tolak', '⚠ belum diajukan'],
  disetujui: ['ok', '✅ ACC'], bebas: ['ok', 'bebas ACC'],
  izin_minta: ['ok', '✅ ACC'], izin_suruh: ['ok', '📣 disuruh'], belum_selesai: ['nunggu', '⚠ belum Selesai Lembur']
};
function lemburTag(status, penyetuju){
  const l = LEMBUR_STATUS_LABEL[status]; if (!l) return '';
  return '<span class="lembur-tag ' + l[0] + '">' + l[1] + ((status === 'disetujui' || status === 'izin_minta' || status === 'izin_suruh') && penyetuju ? ' ' + penyetuju : '') + '</span>';
}

// PR-CL162: tanda "jam x pengali" buat lembur yang dibayar lewat pengali karyawan (multiplier_lembur),
// misalnya yang bebas ACC (Mila). Cuma tampilan: rupiahnya sudah dihitung calcPayroll, tidak diubah di sini.
// Baris yang punya jam aturan 1,5x (jamLemburBaru > 0) tetap pakai tanda lamanya.
function prTandaLemburPengali(r){
  if (!r || r.modePA) return '';
  const mult = Number(r.multiplierLembur) || 1;
  const jam = Math.max(0, (Number(r.totalJamLembur) || 0) - (Number(r.jamLemburBaru) || 0));
  if (!(mult > 1) || !(jam > 0) || !(r.upahLembur > 0)) return '';
  const multTeks = String(Math.round(mult * 100) / 100).replace('.', ',');
  return '<br><small class="lembur-tag ok" title="Lembur dibayar ' + multTeks + '× = ' + prFormatRp((r.rateLemburPerJam||0) * mult) + '/jam">' + fmtLemburHM(jam) + ' × ' + multTeks + '</small>';
}

function prFormatRp(n){
  if (!n) return 'Rp 0';
  return 'Rp ' + Math.round(n).toLocaleString('id-ID');
}
// Format jam desimal -> "X jam Y mnt" biar enak dibaca manusia (1.52 -> "1 jam 31 mnt").
function fmtLemburHM(hours){
  const h = parseFloat(hours) || 0;
  if (h <= 0) return '-';
  const totalMin = Math.round(h * 60);
  const jj = Math.floor(totalMin / 60), mm = totalMin % 60;
  if (jj === 0) return mm + ' mnt';
  if (mm === 0) return jj + ' jam';
  return jj + ' jam ' + mm + ' mnt';
}

// ===== PR-CL82: periode payroll berbasis TUTUP BUKU tanggal 25 =====
// Gajian tanggal 1, tapi buku ditutup tanggal 25. Jadi payroll bulan X = 26 (X-1) s/d 25 X.
// PR_TRANSISI = bulan peralihan: payroll Juni sudah dibayar penuh sampai akhir bulan, jadi
// Juli dihitung 1-25 Juli saja biar tidak dobel bayar. Mulai Agustus baru penuh 26->25.
// Bulan sebelum transisi tetap 1 s/d akhir bulan supaya data/slip lama tidak berubah.
const PR_CUTOFF_DAY = 25;
const PR_TRANSISI = '2026-07';

function prMonthRange(yyyymm){
  const parts = yyyymm.split('-').map(Number);
  const y = parts[0], m = parts[1];
  const cut = PR_CUTOFF_DAY;
  let start, end;
  if (yyyymm < PR_TRANSISI){
    // Historis: sebulan penuh (jangan ubah angka yang sudah terlanjur dibayar).
    start = new Date(y, m-1, 1, 0, 0, 0, 0);
    end   = new Date(y, m, 0, 23, 59, 59, 999);
  } else if (yyyymm === PR_TRANSISI){
    // Peralihan: 1 s/d 25 bulan ini.
    start = new Date(y, m-1, 1, 0, 0, 0, 0);
    end   = new Date(y, m-1, cut, 23, 59, 59, 999);
  } else {
    // Normal: 26 bulan lalu s/d 25 bulan ini. (m-2 otomatis mundur ke tahun lalu kalau Januari.)
    start = new Date(y, m-2, cut+1, 0, 0, 0, 0);
    end   = new Date(y, m-1, cut, 23, 59, 59, 999);
  }
  const _t = d => d.toLocaleDateString('id-ID', {day:'numeric', month:'short'});
  // Label = rentang tanggal asli, biar owner ga pernah bingung periodenya sampai mana.
  const label = _t(start) + ' – ' + _t(end) + ' ' + end.getFullYear();
  return {start, end, label};
}

// ===== PR-CL161: periode gaji KHUSUS per orang (owner, 31 Des 2026: Bunga & Restu digaji 26 Nov s/d 31 Des) =====
// Disimpan di karyawan.ekstra.gaji_khusus = { "2026-12": { "sampai": "2026-12-31", "tanpa_belanja": true } }.
//  - sampai        : gajian bulan itu dihitung sampai tanggal ini (bukan tgl 25). Gajian bulan BERIKUTNYA
//                    otomatis mulai sehari sesudahnya, jadi hari yang sama tidak pernah dibayar dua kali.
//  - tanpa_belanja : nota belanja potong gaji TIDAK dipotong di gajian itu (karyawan setor sendiri);
//                    notanya tetap tercatat belum kepotong.
// Orang yang tidak punya catatan ini dihitung PERSIS seperti sebelumnya.
// Batas hari = 04.00 pagi besoknya, supaya lembur / clock out yang lewat tengah malam di hari terakhir ikut.
const PR_KHUSUS_JAM_BATAS = 4;
function prKhususCatatan(k, yyyymm){
  const g = k && k.gaji_khusus;
  const o = (g && typeof g === 'object') ? g[yyyymm] : null;
  return (o && typeof o === 'object') ? o : null;
}
function prKhususTgl(o){
  const t = o && typeof o.sampai === 'string' ? o.sampai : '';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(t)) return null;
  const p = t.split('-').map(Number);
  const d = new Date(p[0], p[1]-1, p[2], 0, 0, 0, 0);
  return (d.getFullYear() === p[0] && d.getMonth() === p[1]-1 && d.getDate() === p[2]) ? d : null;
}
function prBulanSebelum(yyyymm){
  const p = yyyymm.split('-').map(Number);
  const d = new Date(p[0], p[1]-2, 1);
  return d.getFullYear() + '-' + String(d.getMonth()+1).padStart(2,'0');
}
// Rentang gajian satu orang. khusus=false -> sama persis dengan rentang umum (objek Date yang sama).
function prRentangOrang(k, yyyymm, range){
  let start = range.start, end = range.end, khusus = false, tglAkhir = range.end, tglAwal = range.start;
  const dIni = prKhususTgl(prKhususCatatan(k, yyyymm));
  if (dIni && dIni.getTime() > range.end.getTime()){
    end = new Date(dIni.getFullYear(), dIni.getMonth(), dIni.getDate()+1, PR_KHUSUS_JAM_BATAS, 0, 0, 0);
    end = new Date(end.getTime() - 1);
    tglAkhir = dIni; khusus = true;
  }
  const blnLalu = prBulanSebelum(yyyymm);
  const dLalu = prKhususTgl(prKhususCatatan(k, blnLalu));
  if (dLalu && dLalu.getTime() > prMonthRange(blnLalu).end.getTime()){
    const s = new Date(dLalu.getFullYear(), dLalu.getMonth(), dLalu.getDate()+1, PR_KHUSUS_JAM_BATAS, 0, 0, 0);
    if (s.getTime() > range.start.getTime()){
      start = s; tglAwal = new Date(dLalu.getFullYear(), dLalu.getMonth(), dLalu.getDate()+1); khusus = true;
    }
  }
  const _t = d => d.toLocaleDateString('id-ID', {day:'numeric', month:'short'});
  return { start: start, end: end, khusus: khusus,
           label: khusus ? (_t(tglAwal) + ' \u2013 ' + _t(tglAkhir) + ' ' + tglAkhir.getFullYear()) : range.label };
}
// Label periode satu baris payroll (baris periode khusus punya label sendiri).
function prLabelBaris(r){
  return (r && r.periodeLabel) || (__payrollData && __payrollData.label) || '';
}

async function loadPayroll(){
  const monthInput = $('prBulan');
  if (monthInput && !monthInput.value){
    const now = new Date();
    monthInput.value = now.getFullYear() + '-' + String(now.getMonth()+1).padStart(2,'0');
  }
  if (!monthInput.__wired){
    monthInput.__wired = true;
    monthInput.onchange = calcPayroll;
    $('btnPrRefresh').onclick = calcPayroll;
    $('btnPrExportCSV').onclick = exportPayrollCSV;
    $('btnPrDetailClose').onclick = () => $('payrollDetailModal').classList.add('hidden');
  }
  await calcPayroll();
}

async function calcPayroll(){
const yyyymm = $('prBulan').value;
if (!yyyymm){ alert('Pilih bulan dulu.'); return; }
const range = prMonthRange(yyyymm);
const start = range.start, end = range.end, label = range.label;
// Tampilkan rentang tanggal periode di bawah pilihan bulan (tutup buku tgl 25).
const _prInfo = $('prPeriodeInfo');
if (_prInfo) _prInfo.textContent = 'Periode: ' + label + (yyyymm === PR_TRANSISI ? ' (peralihan)' : '');
const tbody = document.querySelector('#tblPayroll tbody');
if (tbody) tbody.innerHTML = '<tr><td colspan="14" class="muted center">Menghitung...</td></tr>';
$('prEmpty').classList.add('hidden');
const karyMap = new Map();
// PR-CL127: status ACC lembur periode ini. Gagal dibaca = payroll TIDAK dihitung (daripada angkanya salah).
// PR-CL161: karyawan dibaca DULU, supaya rentang per orang (periode khusus) ketahuan sebelum absen ditarik.
const karySnap = await getDocs(collection(db, 'karyawan'));
karySnap.forEach(d => { karyMap.set(d.id, Object.assign({uid: d.id}, d.data())); });
const __rentangByKey = new Map();   // uid / email -> rentang khusus (cuma yang beda dari umum)
let __endTarik = end;
for (const __k of karyMap.values()){
  const __r = prRentangOrang(__k, yyyymm, range);
  if (!__r.khusus) continue;
  __rentangByKey.set(__k.uid, __r);
  if (__k.email) __rentangByKey.set(__k.email, __r);
  if (__r.end.getTime() > __endTarik.getTime()) __endTarik = __r.end;
}
let __lemburAcc;
try { __lemburAcc = await muatLemburAcc(start, __endTarik); }
catch (e) {
  console.error('ACC lembur', e);
  if (tbody) tbody.innerHTML = '<tr><td colspan="14" class="muted center">Gagal memuat data ACC lembur &mdash; tekan Refresh.</td></tr>';
  alert('Gagal memuat data ACC lembur, jadi payroll belum dihitung. Coba tekan Refresh.\n\n' +((e && e.message) || e));
  return;
}
const __accByAbsen = new Map(), __accByHari = new Map();
for (const __a of __lemburAcc.acc){ __accByAbsen.set(__a.absen_id, __a); __accByHari.set(__a.karyawan_id + '|' + __a.tanggal, __a); }
const __izinByMulai = new Map();   // PR-CL128: event overtime_in -> izin lembur
for (const __z of (__lemburAcc.izin || [])){ if (__z.mulai_absen_id) __izinByMulai.set(__z.mulai_absen_id, __z); }
function __cariAcc(uid, dateStr, evs){
  for (let __i = evs.length - 1; __i >= 0; __i--){ const __e = evs[__i]; if (__e.tipe === 'overtime_out' && __accByAbsen.has(__e.id)) return __accByAbsen.get(__e.id); }
  return __accByHari.get(uid + '|' + dateStr) || null;
}
const q = query(
collection(db, 'absensi'),
where('ts', '>=', Timestamp.fromDate(start)),
where('ts', '<=', Timestamp.fromDate(__endTarik)),
orderBy('ts', 'asc')
);
const snap = await getDocs(q);
const byPerson = new Map();
function _localDay(d){
  const y = d.getFullYear();
  const m = String(d.getMonth()+1).padStart(2,'0');
  const dd = String(d.getDate()).padStart(2,'0');
  return y+'-'+m+'-'+dd;
}
snap.forEach(d => {
const r = d.data();
const key = r.uid || r.email;
if (!key) return;
const ts = r.ts && r.ts.toDate ? r.ts.toDate() : new Date();
// PR-CL161: tiap orang cuma dihitung di rentangnya sendiri. Tanpa periode khusus = rentang umum,
// jadi absen sesudah tgl 25 (yang ikut ketarik gara-gara orang lain) dibuang seperti sebelumnya.
const __rg = __rentangByKey.get(key);
const __tms = ts.getTime();
if (__tms < (__rg ? __rg.start : start).getTime() || __tms > (__rg ? __rg.end : end).getTime()) return;
if (!byPerson.has(key)) byPerson.set(key, new Map());
const personMap = byPerson.get(key);
const dateStr = _localDay(ts);
if (!personMap.has(dateStr)) personMap.set(dateStr, []);
personMap.get(dateStr).push({tipe: r.tipe, ts: ts, id: d.id, lemburOverrideMin: r.lemburOverrideMin, istirahatOverrideMin: r.istirahatOverrideMin});
});
const rows = [];
let totalBudget = 0, totalHari = 0, totalLemburJam = 0, totalJamKerjaAll = 0;
for (const k of karyMap.values()){
const baseHarian = parseInt(k.baseHarian, 10) || 0;
const jamKerja = parseInt(k.jamKerja, 10) || 9;
const multiplierLembur = parseFloat(k.multiplierLembur) || 1;
const netJamKerja = Math.max(1, jamKerja - 1);
const ratePerJam = netJamKerja > 0 ? (baseHarian / netJamKerja) : 0;
// PR-CL85: RATE LEMBUR = FLAT, sama rata semua karyawan.
// Kenapa dilepas dari jam kontrak: karyawan yang nginap kontraknya 9 jam efektif
// (jam ke-9 = trade-off fasilitas kamar/AC/subsidi makan, BUKAN lembur). Kalau rate
// lembur dibagi jam kontrak, mereka kena rate lebih kecil (100rb/9 = 11.111) cuma
// gara-gara shiftnya lebih panjang. Kenapa dilepas juga dari base: keputusan owner —
// lembur = kerja tambahan yang nilainya sama, siapa pun yang ngerjain.
// Base harian & upah pokok TIDAK berubah (tetap pakai ratePerJam di atas).
const rateLemburPerJam = RATE_LEMBUR_FLAT;
const personMap = byPerson.get(k.uid) || byPerson.get(k.email) || new Map();
let hariHadir = 0, hariParsial = 0, totalJamLembur = 0, totalJamKerja = 0, totalKontribusi = 0, hariLupaCO = 0;
// PR-CL124: hari mode PA (tanggal >= paMulai) dibayar per hari hadir; hari sebelumnya tetap cara lama.
const paMulai = k.paMulai ? String(k.paMulai) : '';
const tarifPA = Number(k.paTarifHarian) || 0;
let hariPA = 0;
let totalJamLemburTertahan = 0, hariLemburNunggu = 0, hariLemburTolak = 0;   // PR-CL127
let jamLemburLama = 0, jamLemburBaru = 0;   // PR-CL128: rate lama (x multiplier karyawan) vs 1,5x
const dailyDetails = [];
for (const entry of personMap){ entry[1].sort((a,b)=>a.ts - b.ts); }
const sortedDateKeys = Array.from(personMap.keys()).sort();
for (let _di=0; _di<sortedDateKeys.length; _di++){
const dateStr = sortedDateKeys[_di]; const events = personMap.get(dateStr);
  const dayHasNoBreak = events.some(e=> e.tipe === 'clock_out' && e.noBreak === true);
  const dayRatePerJam = ratePerJam;
const ci = events.find(e=>e.tipe==='clock_in');
// Skip orphan-only days (cuma clock_out tanpa clock_in)
if (!ci){
  const onlyCo = events.length > 0 && events.every(e=>e.tipe==='clock_out');
  if (onlyCo) continue;
}
let co = null;
if (ci){
  co = events.find(e=>e.tipe==='clock_out' && e.ts.getTime() >= ci.ts.getTime()) || null;
  if (!co){
    const Dnext = sortedDateKeys[_di+1];
    if (Dnext){
      const dDate = new Date(dateStr+'T00:00:00');
      const nDate = new Date(Dnext+'T00:00:00');
      const diffDays = Math.round((nDate - dDate) / 86400000);
      if (diffDays === 1){
        const nextEvts = personMap.get(Dnext) || [];
        const nextCi = nextEvts.find(e=>e.tipe==='clock_in');
        const nextCoCandidate = nextEvts.find(e=>e.tipe==='clock_out');
        const __cut = nextCi ? nextCi.ts.getTime() : Infinity;
        if (nextCoCandidate && nextCoCandidate.ts.getTime() < __cut){
          co = nextCoCandidate;
          const idxR = nextEvts.indexOf(nextCoCandidate);
          if (idxR>=0) nextEvts.splice(idxR,1);
        }
        // PR-CL128: hari aturan baru ikut bawa Mulai Lembur / mulai istirahat yang lewat tengah malam.
        ((__lemburAcc.mulai && dateStr >= __lemburAcc.mulai) ? ['overtime_in','overtime_out','break_in','break_out','pause_in','pause_out'] : ['overtime_out','break_out','pause_out']).forEach(function(__tp){
          for (let __z=0; __z<nextEvts.length; __z++){
            if (nextEvts[__z].tipe===__tp && nextEvts[__z].ts.getTime() < __cut){
              events.push(nextEvts[__z]);
              nextEvts.splice(__z,1); __z--;
            }
          }
        });
        events.sort(function(a,b){return a.ts - b.ts;});
        personMap.set(Dnext, nextEvts);
      }
    }
  }
}
const coArr = events.filter(e=>e.tipe==='clock_out');
const oi = events.find(e=>e.tipe==='overtime_in');
const ooArr = events.filter(e=>e.tipe==='overtime_out');
const oo = ooArr.length ? ooArr[ooArr.length-1] : null;
let durJam = 0;
const __end = co || oo;
if (ci && __end){
durJam = (__end.ts - ci.ts) / 3600000;
if (durJam < 0) durJam += 24;
const breaks = [];
events.forEach(e=>{ if (e.tipe==='break_in' || e.tipe==='break_out') breaks.push(e); });
// Clamp: hanya potong istirahat/pause yang benar-benar DALAM sesi [clock-in .. clock-out].
// Interval nyangkut/rusak (di luar rentang) diabaikan biar data kotor tidak salah potong gaji.
const _ciMsP = ci.ts.getTime(); let _endMsP = __end.ts.getTime(); if (_endMsP < _ciMsP) _endMsP += 24*3600000;
function _clampHrP(sMs, eMs){ const s = Math.max(sMs, _ciMsP); const e = Math.min(eMs, _endMsP); return e > s ? (e - s)/3600000 : 0; }
  const pauses = events.filter(e=>e.tipe==='pause_in' || e.tipe==='pause_out'); for (let pi=0; pi<pauses.length-1; pi++){ if (pauses[pi].tipe==='pause_in' && pauses[pi+1].tipe==='pause_out'){ durJam -= _clampHrP(pauses[pi].ts.getTime(), pauses[pi+1].ts.getTime()); pi++; } }
let _brkHrP = 0;
for (let i=0; i<breaks.length-1; i++){
if (breaks[i].tipe==='break_in' && breaks[i+1].tipe==='break_out'){
_brkHrP += _clampHrP(breaks[i].ts.getTime(), breaks[i+1].ts.getTime());
i++;
}
}
// Override istirahat manual owner (istirahatOverrideMin) menang atas hitungan tap — buat kasus "lupa tap selesai istirahat".
const _brkOvrEv = events.find(e => e.istirahatOverrideMin !== undefined && e.istirahatOverrideMin !== null && e.istirahatOverrideMin !== '');
if (_brkOvrEv){ _brkHrP = Math.max(0, Number(_brkOvrEv.istirahatOverrideMin)/60); }
durJam -= _brkHrP;
}
if (durJam < 0) durJam = 0;
// PR-CL124: hari PA -> satu hari hadir = satu tarif harian. Jam, istirahat, lembur tidak dihitung.
// Lupa Selesai Kerja tetap dihitung hadir (ditandai hariLupaCO supaya owner bisa cek).
if (paMulai && dateStr >= paMulai){
  if (ci){
    hariHadir++; hariPA++;
    if (!__end) hariLupaCO++;
    totalKontribusi += tarifPA;
    dailyDetails.push({
      date: dateStr,
      jamMasuk: ci.ts.toTimeString().substring(0,5),
      jamKeluar: __end ? __end.ts.toTimeString().substring(0,5) : '--',
      durJam: durJam.toFixed(2), effJam: '-', lemburJam: '0.00',
      kategori: __end ? 'pa' : 'tidak-clockout', kontribusi: tarifPA
    });
  }
  continue;
}
const effJam = Math.min(durJam, netJamKerja);
  let effJamFinal = effJam;
let kategori = 'absen', kontribusi = 0;
if (ci && __end){
kontribusi = effJam * dayRatePerJam;
if (durJam >= jamKerja * 0.75){ kategori = 'hadir'; hariHadir++; }
else if (durJam > 0){ kategori = 'parsial'; hariParsial++; }
else { kategori = 'short'; }
} else if (ci && !__end){
kategori = 'tidak-clockout'; var __cut = ci.ts.getTime() + jamKerja*3600000; var __pms=0, __ps=null; for(var __pe=0;__pe<events.length;__pe++){ if(events[__pe].tipe==='pause_in'){__ps=events[__pe].ts.getTime();} else if(events[__pe].tipe==='pause_out'&&__ps!==null){__pms+=Math.min(events[__pe].ts.getTime(),__cut)-__ps;__ps=null;} } if(__ps!==null){__pms+=Math.max(0,__cut-__ps);} effJamFinal = Math.max(0, Math.min(netJamKerja, jamKerja - __pms/3600000)); kontribusi = effJamFinal * dayRatePerJam; hariHadir++; hariLupaCO++;
}
totalJamKerja += effJamFinal;
totalKontribusi += kontribusi;
let lemburJam = 0;
// Lembur manual (lemburOverrideMin) disimpan di salah satu record hari itu (biasanya Clock In).
// Baca dari record MANA SAJA yang punya nilainya, biar tidak ke-skip kalau ada >1 Clock In.
const _ovrEv = events.find(e => e.lemburOverrideMin !== undefined && e.lemburOverrideMin !== null && e.lemburOverrideMin !== '');
const __ovr = _ovrEv ? (Number(_ovrEv.lemburOverrideMin)/60) : null;
let lemburStatus = '', lemburTertahanJam = 0, lemburAccRow = null;   // PR-CL127
// PR-CL128: hari >= LEMBUR_ACC_MULAI dan bukan Mila -> rate 1,5x. Lembur lewat izin dihitung dari
// Mulai Lembur sampai Selesai Lembur, dipotong istirahat/pause di jendela itu.
const __hariBaru = !!(__lemburAcc.mulai && dateStr >= __lemburAcc.mulai) && !__lemburAcc.bebas.has(k.uid);
let lemburIzin = null, __oiIzin = null;
if (__hariBaru){ for (const __e of events){ if (__e.tipe === 'overtime_in' && __izinByMulai.has(__e.id)) __oiIzin = __e; } }
if (__oiIzin) lemburIzin = __izinByMulai.get(__oiIzin.id);
if (__ovr !== null){ lemburJam = Math.max(0, __ovr); totalJamLembur += lemburJam; if (lemburIzin) lemburStatus = 'izin_' + lemburIzin.jenis; }
else if (__oiIzin){
  const __oiMs = __oiIzin.ts.getTime();
  const __sel = events.find(e => (e.tipe === 'overtime_out' || e.tipe === 'clock_out') && e.ts.getTime() >= __oiMs);
  if (__sel){
    const __selMs = __sel.ts.getTime();
    const __jedaJam = (function(){
      let tot = 0; const pasang = [['break_in','break_out'], ['pause_in','pause_out']];
      for (const [tIn, tOut] of pasang){
        let s = null;
        for (const e of events){
          if (e.tipe === tIn) s = e.ts.getTime();
          else if (e.tipe === tOut && s !== null){ const a = Math.max(s, __oiMs), b = Math.min(e.ts.getTime(), __selMs); if (b > a) tot += (b - a); s = null; }
        }
      }
      return tot / 3600000;
    })();
    lemburJam = Math.max(0, (__selMs - __oiMs) / 3600000 - __jedaJam);
    lemburStatus = 'izin_' + lemburIzin.jenis;
  } else { lemburStatus = 'belum_selesai'; }
  totalJamLembur += lemburJam;
}
else if (oo){
  const __netH = Math.max(0, jamKerja - 1); lemburJam = Math.max(0, durJam - __netH);
  // PR-CL127: sesi mulai LEMBUR_ACC_MULAI -> lembur cuma dibayar kalau di-ACC (atau bebas ACC).
  if (__lemburAcc.mulai && dateStr >= __lemburAcc.mulai){
    lemburAccRow = __cariAcc(k.uid, dateStr, events);
    lemburStatus = lemburAccRow ? lemburAccRow.status_efektif : (__lemburAcc.bebas.has(k.uid) ? 'bebas' : 'tanpa_pengajuan');
    if (lemburStatus !== 'disetujui' && lemburStatus !== 'bebas' && lemburJam > 0){
      lemburTertahanJam = lemburJam; lemburJam = 0;
      totalJamLemburTertahan += lemburTertahanJam;
      if (lemburStatus === 'menunggu') hariLemburNunggu++; else hariLemburTolak++;
    }
  }
  totalJamLembur += lemburJam;
}
if (__hariBaru) jamLemburBaru += lemburJam; else jamLemburLama += lemburJam;   // PR-CL128
const lemburMult = __hariBaru ? LEMBUR_MULT_BARU : multiplierLembur;
dailyDetails.push({
date: dateStr,
jamMasuk: ci ? ci.ts.toTimeString().substring(0,5) : '--',
jamKeluar: (co||oo) ? (co||oo).ts.toTimeString().substring(0,5) : '--',
durJam: durJam.toFixed(2),
effJam: effJam.toFixed(2),
lemburJam: lemburJam.toFixed(2),
kategori: kategori,
kontribusi: kontribusi,
lemburStatus: lemburStatus, lemburTertahanJam: lemburTertahanJam, // PR-CL127
lemburPenyetuju: (lemburIzin && lemburIzin.penyetuju) || (lemburAccRow && lemburAccRow.penyetuju) || '',
lemburAlasan: (lemburIzin && lemburIzin.alasan) || (lemburAccRow && lemburAccRow.alasan) || '',
lemburMult: lemburMult // PR-CL128
});
}
const upahPokok = totalKontribusi;
// PR-CL84: rate lembur seragam. PR-CL128: jam hari aturan baru (>= LEMBUR_ACC_MULAI, bukan Mila) x 1,5.
// Kalau tidak ada jam baru, jamLemburLama === totalJamLembur (penjumlahan sama persis) -> angka lama identik.
const upahLembur = jamLemburLama * rateLemburPerJam * multiplierLembur + jamLemburBaru * rateLemburPerJam * LEMBUR_MULT_BARU;
// PR-CL78: tunjangan peran flat bulanan — dibayar penuh selama ada kehadiran bulan itu
// (baris tanpa kehadiran sudah di-skip oleh guard di bawah, jadi otomatis ikut aturan itu).
const tunjangan = parseInt(k.tunjanganBulanan, 10) || 0;
const total = upahPokok + upahLembur + tunjangan;
const potongan = (k.potonganBulan && k.potonganBulan[yyyymm]) ? (Number(k.potonganBulan[yyyymm]) || 0) : 0;
// PR-CL90: bonus sekali bayar — nempel cuma di bulan terpilih (bonusBulan[yyyymm]),
// beda dgn tunjangan yang flat kebayar tiap bulan. Bulan depan otomatis balik nol.
const bonus = (k.bonusBulan && k.bonusBulan[yyyymm]) ? (Number(k.bonusBulan[yyyymm]) || 0) : 0;
// PR-CL145: belanja staff "potong gaji" dari WMS — otomatis, bukan diketik.
// Bulan yang SUDAH lunas: angka dibekukan dari slipnya. Bulan belum lunas: nota yang belum
// kepotong, dan cuma kalau bulan ini memang gajian terdekat karyawan itu (server yang nentuin).
const _blLunas = !!(k.bayarBulan && k.bayarBulan[yyyymm] === true);
const _blSlip = (k.slipBulan && k.slipBulan[yyyymm]) || null;
// PR-CL161: gaji_khusus[yyyymm].tanpa_belanja -> nota TIDAK dipotong di gajian ini (karyawan setor sendiri).
// Slipnya jadi tanpa kode nota, jadi di server nota itu tetap "belum kepotong".
const _khusus = prKhususCatatan(k, yyyymm);
const _tanpaBelanja = !!(_khusus && _khusus.tanpa_belanja === true);
const _blGajiAsli = (!_blLunas && k.belanjaGaji && k.belanjaGaji.periode === yyyymm) ? k.belanjaGaji : null;
const _blGaji = _tanpaBelanja ? null : _blGajiAsli;
const belanjaDitahan = (_tanpaBelanja && _blGajiAsli) ? { total: Number(_blGajiAsli.total) || 0, n: (_blGajiAsli.nota || []).length } : null;
const _rgOrang = __rentangByKey.get(k.uid) || null;
const belanjaNota = _blLunas
  ? ((_blSlip && Array.isArray(_blSlip.belanjaRinci) && _blSlip.belanjaRinci.length) ? _blSlip.belanjaRinci
     : ((_blSlip && Array.isArray(_blSlip.belanjaNota)) ? _blSlip.belanjaNota.map(c => ({ code: String(c) })) : []))
  : (_blGaji ? _blGaji.nota : []);
const potBelanja = _blLunas ? (Number(_blSlip && _blSlip.potonganBelanja) || 0) : (_blGaji ? (Number(_blGaji.total) || 0) : 0);
const totalBayar = total + bonus - potongan - potBelanja;
// Sembunyikan karyawan tanpa kehadiran bulan ini (belum bergabung / nonaktif / tidak hadir sama sekali).
// Aktif = ada hari hadir/parsial atau lembur; hariHadir sudah termasuk hari "lupa clock out".
// Yang aktif walau gaji Rp0 tetap tampil biar owner sadar. Ini juga menutup kasus nonaktif tanpa absensi.
if (hariHadir === 0 && hariParsial === 0 && totalJamLembur === 0) continue;
rows.push({
uid: k.uid, nama: k.nama || '-', idKaryawan: k.idKaryawan || '-', nonaktif: (k.nonaktif===true),
baseHarian: baseHarian, jamKerja: jamKerja, multiplierLembur: multiplierLembur,
ratePerJam: ratePerJam, rateLemburPerJam: rateLemburPerJam, // PR-CL84
hariHadir: hariHadir, hariParsial: hariParsial, hariLupaCO: hariLupaCO,
hariPA: hariPA, tarifPA: tarifPA, modePA: hariPA > 0 && hariPA === (hariHadir + hariParsial), // PR-CL124
totalJamKerja: totalJamKerja, totalJamLembur: totalJamLembur,
totalJamLemburTertahan: totalJamLemburTertahan, hariLemburNunggu: hariLemburNunggu, hariLemburTolak: hariLemburTolak, // PR-CL127
jamLemburBaru: jamLemburBaru, // PR-CL128
upahPokok: upahPokok, upahLembur: upahLembur, tunjangan: tunjangan, total: total,
potongan: potongan, bonus: bonus, totalBayar: totalBayar,
potBelanja: potBelanja, belanjaNota: belanjaNota, // PR-CL145
periodeLabel: _rgOrang ? _rgOrang.label : '', belanjaDitahan: belanjaDitahan, // PR-CL161
namaBank: k.namaBank || '', atasNamaRek: k.atasNamaRek || '', nomorRekening: k.nomorRekening || '',
jabatan: k.jabatan || '', photoURL: k.photoURL || '', // PR-CL89: badge jabatan + foto profil
phone: k.phone || '', namaPanggilan: k.namaPanggilan || '',
dailyDetails: dailyDetails
});
totalBudget += totalBayar;
totalHari += hariHadir + hariParsial;
totalLemburJam += totalJamLembur;
totalJamKerjaAll += totalJamKerja;
}
rows.sort((a,b)=>(a.nama||'').localeCompare(b.nama||''));
__payrollData = {yyyymm: yyyymm, label: label, rows: rows};
// Status lunas dibaca dari dokumen karyawan (bayarBulan[yyyymm]) — sama seperti potongan, tanpa collection terpisah.
window.__payStatus = {};
for (const _k of karyMap.values()){ if (_k.bayarBulan && _k.bayarBulan[yyyymm] === true) window.__payStatus[_k.uid] = 'paid'; }
// PR-CL89: tarik foto profil dulu (non-fatal — gagal = tampil inisial), baru render
try { await loadPayrollFotos(rows.map(r => r.uid)); } catch (_) {}
renderPayrollTable();
$('prTotalKaryawan').textContent = rows.length;
$('prTotalBudget').textContent = prFormatRp(totalBudget);
$('prTotalHari').textContent = totalHari.toFixed(1);
$('prTotalLembur').textContent = fmtLemburHM(totalLemburJam);
$('prLastCalc').textContent = 'Dihitung ' + new Date().toLocaleTimeString('id-ID') + ' \u2014 Bulan: ' + label;
}

// ===== Status pembayaran payroll (Paid/Belum) - tersimpan di Firestore =====
window.__payStatus = window.__payStatus || {};
function __payStatusKey(yyyymm, uid){ return String(yyyymm) + '_' + String(uid); }
async function loadPayStatus(yyyymm){
  window.__payStatus = {};
  try {
    const snap = await getDocs(collection(db, 'payroll_status'));
    snap.forEach(function(d){
      const data = d.data() || {};
      if (String(data.yyyymm) === String(yyyymm) && data.status === 'paid') {
        window.__payStatus[data.uid] = 'paid';
      }
    });
  } catch(e){ console.warn('loadPayStatus gagal:', e); }
}
// PR-CL91: snapshot slip yang ditulis ke doc karyawan saat ditandai LUNAS,
// biar bisa dibaca aplikasi karyawan (tayang 24 jam sejak paidAt, lalu disembunyikan).
function __slipUntukKaryawan(row, yyyymm){
  if (!row) return null;
  return {
    yyyymm: yyyymm, label: prLabelBaris(row) || yyyymm,   // PR-CL161: periode khusus punya label sendiri
    hariHadir: row.hariHadir || 0, hariParsial: row.hariParsial || 0,
    modePA: row.modePA === true, tarifPA: row.modePA ? Math.round(row.tarifPA || 0) : 0, // PR-CL124
    totalJamKerja: Math.round((row.totalJamKerja || 0) * 10) / 10,
    totalJamLembur: Math.round((row.totalJamLembur || 0) * 100) / 100,
    jamLemburBaru: Math.round((row.jamLemburBaru || 0) * 100) / 100,   // PR-CL135: bagian yang dibayar 1,5x
    upahPokok: Math.round(row.upahPokok || 0), upahLembur: Math.round(row.upahLembur || 0),
    tunjangan: Math.round(row.tunjangan || 0), bonus: Math.round(row.bonus || 0),
    potongan: Math.round(row.potongan || 0),
    // PR-CL145: belanjaNota (kode nota) = tanda di server bahwa nota itu SUDAH kepotong di slip ini.
    potonganBelanja: Math.round(row.potBelanja || 0),
    belanjaNota: (row.belanjaNota || []).map(function(n){ return n.code; }).filter(Boolean),
    // keterangan per nota buat slip karyawan (tanggal, barang, nominal)
    belanjaRinci: (row.belanjaNota || []).filter(function(n){ return n.code; }).map(function(n){
      return { code: n.code, tanggal: n.tanggal || '', barang: n.barang || '', jumlah: Math.round(n.jumlah || 0) };
    }),
    totalBayar: Math.round(row.totalBayar != null ? row.totalBayar : (row.total || 0)),
    paidAt: serverTimestamp()
  };
}
async function togglePayStatus(uid){
  if (!__payrollData || !__payrollData.yyyymm){ alert('Hitung payroll dulu.'); return; }
  const yyyymm = __payrollData.yyyymm;
  const sudahPaid = window.__payStatus[uid] === 'paid';
  const jadi = sudahPaid ? 'unpaid' : 'paid';
  const row = (__payrollData.rows || []).find(function(x){ return x.uid === uid; });
  const nama = row ? (row.nama || '') : '';
  if (!confirm((jadi === 'paid' ? 'Tandai LUNAS' : 'Batalkan status lunas') + ' untuk ' + nama + ' (' + (prLabelBaris(row) || yyyymm) + ')?')) return;
  try {
    await setDoc(doc(db, 'payroll_status', __payStatusKey(yyyymm, uid)), {
      uid: uid, yyyymm: yyyymm, status: jadi, nama: nama,
      total: row ? row.total : null, updatedAt: serverTimestamp()
    }, { merge: true });
    // PR-CL107: slip disimpan PER BULAN. Dulu cuma satu slot (slipTerakhir), jadi menandai
    // bulan lama bisa menimpa slip bulan baru di aplikasi karyawan.
    await setDoc(doc(db, 'karyawan', uid), {
      slipBulan: { [yyyymm]: (jadi === 'paid') ? __slipUntukKaryawan(row, yyyymm) : null },
      slipTerakhir: (jadi === 'paid') ? __slipUntukKaryawan(row, yyyymm) : null
    }, { merge: true });
    if (jadi === 'paid') window.__payStatus[uid] = 'paid'; else delete window.__payStatus[uid];
    renderPayrollTable();
  } catch(e){ alert('Gagal simpan status: ' + (e.message || e)); }
}
function __payStatusCell(uid){
  const paid = window.__payStatus[uid] === 'paid';
  const badge = paid
    ? '<span class="badge" style="background:#14321f;color:#86efac">Lunas</span>'
    : '<span class="badge" style="background:#3a2f12;color:#fcd34d">Belum Bayar</span>';
  return '<td>' + badge + '</td>';
}

// Set status bayar tanpa dialog konfirmasi ganda (dipakai flow modal Bayar).
async function setPaidStatus(uid, paid){
  if (!__payrollData || !__payrollData.yyyymm) return;
  const yyyymm = __payrollData.yyyymm;
  const row = (__payrollData.rows||[]).find(function(x){ return x.uid === uid; });
  await setDoc(doc(db, 'karyawan', uid), {
    bayarBulan: { [yyyymm]: !!paid },
    slipBulan: { [yyyymm]: paid ? __slipUntukKaryawan(row, yyyymm) : null },
    slipTerakhir: paid ? __slipUntukKaryawan(row, yyyymm) : null
  }, { merge: true });
  if (paid) window.__payStatus[uid] = 'paid'; else delete window.__payStatus[uid];
  renderPayrollTable();
}
// Kirim ringkasan slip gaji via WhatsApp ke nomor HP karyawan.
function kirimSlipWA(uid){
  const r = __payrollData && __payrollData.rows.find(function(x){ return x.uid === uid; });
  if (!r) return;
  let phone = String(r.phone || '').replace(/[^0-9]/g, '');
  if (!phone){ alert('Nomor HP karyawan belum diisi (menu Karyawan -> Edit).'); return; }
  if (phone.charAt(0) === '0') phone = '62' + phone.slice(1);
  else if (phone.slice(0,2) !== '62') phone = '62' + phone;
  const tb = r.totalBayar != null ? r.totalBayar : r.total;
  const L = ['Halo ' + (r.namaPanggilan || r.nama) + ',', '', 'Rincian gaji ' + prLabelBaris(r) + ':'].concat(r.modePA
    // PR-CL131: PA dibayar per hari hadir, tanpa baris lembur.
    ? ['- Upah Harian (' + (r.hariHadir || 0) + ' hari x ' + prFormatRp(r.tarifPA) + '): ' + prFormatRp(r.upahPokok)]
    : ['- Upah Pokok: ' + prFormatRp(r.upahPokok), '- Upah Lembur: ' + prFormatRp(r.upahLembur)]);
  if (r.tunjangan > 0) L.push('- Tunjangan Jabatan: ' + prFormatRp(r.tunjangan)); // PR-CL78
  if (r.bonus > 0) L.push('- Bonus: +' + prFormatRp(r.bonus)); // PR-CL90
  if (r.potongan > 0) L.push('- Potongan: -' + prFormatRp(r.potongan));
  if (r.potBelanja > 0){ // PR-CL145: sebut tiap nota biar jelas dipotong buat apa
    L.push('- Potongan belanja (' + (r.belanjaNota || []).length + ' nota): -' + prFormatRp(r.potBelanja));
    (r.belanjaNota || []).forEach(function(x){ if (x.jumlah) L.push('   • ' + __prTglPendek(x.tanggal) + (x.barang || x.code) + ' — ' + prFormatRp(x.jumlah)); });
  }
  L.push('- *Total Diterima: ' + prFormatRp(tb) + '*', '', 'Sudah ditransfer ya. Terima kasih! 🙏');
  window.open('https://wa.me/' + phone + '?text=' + encodeURIComponent(L.join('\n')), '_blank');
}
// Flow "Bayar Gaji": lihat total -> rekening -> konfirmasi transfer -> tandai lunas -> slip.
function openBayarModal(uid){
  if (!__payrollData) return;
  const r = __payrollData.rows.find(function(x){ return x.uid === uid; });
  if (!r) return;
  const paid = window.__payStatus[uid] === 'paid';
  const tb = r.totalBayar != null ? r.totalBayar : r.total;
  const titleEl = document.getElementById('bayarTitle'); if (titleEl) titleEl.textContent = 'Bayar Gaji — ' + r.nama;
  const adaRek = r.namaBank || r.nomorRekening || r.atasNamaRek;
  let h = '';
  h += '<div style="text-align:center;margin:4px 0 14px"><div class="muted small">Total Bayar (' + prLabelBaris(r) + ')</div>'
     + '<div style="font-size:28px;font-weight:800;color:#34d399">' + prFormatRp(tb) + '</div>'
     + '<button class="btn btn-sm btn-secondary" id="btnCopyJumlah" style="margin-top:6px">Salin Jumlah</button>'
     + ((r.potongan > 0 || r.bonus > 0 || r.potBelanja > 0) ? '<div class="muted small">Gaji ' + prFormatRp(r.total) + (r.bonus > 0 ? ' + bonus ' + prFormatRp(r.bonus) : '') + (r.potongan > 0 ? ' &minus; potongan ' + prFormatRp(r.potongan) : '') + (r.potBelanja > 0 ? ' &minus; belanja ' + prFormatRp(r.potBelanja) : '') + '</div>' : '')
     + __prBelanjaRinci(r)
     + '</div>';
  h += '<div style="background:#191919;border:1px solid #2a2a2a;border-radius:10px;padding:12px;margin-bottom:14px">';
  if (adaRek){
    h += '<div class="muted small" style="margin-bottom:6px">Transfer ke rekening:</div>'
       + '<div style="font-size:15px;font-weight:700">' + (r.namaBank || '-') + '</div>'
       + '<div style="font-size:20px;font-weight:800;font-variant-numeric:tabular-nums;letter-spacing:1px">' + (r.nomorRekening || '-') + '</div>'
       + '<div class="muted">a/n ' + (r.atasNamaRek || '-') + '</div>'
       + (r.nomorRekening ? '<button class="btn btn-sm btn-secondary" id="btnCopyRek" style="margin-top:8px">Salin No. Rekening</button>' : '');
  } else {
    h += '<div style="color:#fcd34d">⚠ Rekening belum diisi. Isi dulu di menu Karyawan -> Edit biar bisa transfer.</div>';
  }
  h += '</div>';
  if (paid){
    h += '<div style="text-align:center;margin-bottom:12px"><span style="color:#86efac;font-weight:700">✓ Sudah ditandai LUNAS</span><br><button class="btn-link" id="btnBatalLunas" style="color:#9ca3af;font-size:12px">Batalkan status lunas</button></div>';
  } else {
    h += '<button class="btn btn-primary" id="btnSudahTransfer" style="width:100%;margin-bottom:10px">✓ Saya Sudah Transfer — Tandai Lunas</button>';
  }
  h += '<div style="display:flex;gap:8px">'
     + '<button class="btn btn-secondary" id="btnBayarSlip" style="flex:1">Download Slip</button>'
     + (r.phone ? '<button class="btn btn-success" id="btnBayarWA" style="flex:1">Kirim WhatsApp</button>' : '')
     + '</div>';
  const body = document.getElementById('bayarBody'); if (body) body.innerHTML = h;
  const modal = document.getElementById('bayarModal');
  if (modal){ modal.classList.remove('hidden'); modal.onclick = function(e){ if (e.target === modal) modal.classList.add('hidden'); }; }
  const cl = document.getElementById('btnBayarClose'); if (cl) cl.onclick = function(){ if (modal) modal.classList.add('hidden'); };
  const cj = document.getElementById('btnCopyJumlah'); if (cj) cj.onclick = function(){ try { navigator.clipboard.writeText(String(Math.round(Number(tb) || 0))); cj.textContent = 'Tersalin ✓'; setTimeout(function(){ cj.textContent = 'Salin Jumlah'; }, 1500); } catch(e){} };
  const cp = document.getElementById('btnCopyRek'); if (cp) cp.onclick = function(){ try { navigator.clipboard.writeText(r.nomorRekening || ''); cp.textContent = 'Tersalin ✓'; setTimeout(function(){ cp.textContent = 'Salin No. Rekening'; }, 1500); } catch(e){} };
  const st = document.getElementById('btnSudahTransfer'); if (st) st.onclick = async function(){ if (!confirm('Tandai LUNAS untuk ' + r.nama + '? Pastikan transfer sudah beneran masuk.')) return; st.disabled = true; st.textContent = 'Menyimpan...'; try { await setPaidStatus(uid, true); openBayarModal(uid); } catch(e){ alert('Gagal: ' + (e.message || e)); st.disabled = false; st.textContent = '✓ Saya Sudah Transfer — Tandai Lunas'; } };
  const sp = document.getElementById('btnBayarSlip'); if (sp) sp.onclick = function(){ downloadSlipGaji(uid); };
  const wa = document.getElementById('btnBayarWA'); if (wa) wa.onclick = function(){ kirimSlipWA(uid); };
  const bl = document.getElementById('btnBatalLunas'); if (bl) bl.onclick = async function(){ if (!confirm('Batalkan status LUNAS untuk ' + r.nama + '?')) return; try { await setPaidStatus(uid, false); openBayarModal(uid); } catch(e){ alert('Gagal: ' + (e.message || e)); } };
}

function renderPayrollTable(){
const tbody = document.querySelector('#tblPayroll tbody');
if (!tbody || !__payrollData) return;
tbody.innerHTML = '';
if (!__payrollData.rows.length){ $('prEmpty').classList.remove('hidden'); return; }
$('prEmpty').classList.add('hidden');
// PR-CL145: potongan belanja staff gagal dibaca -> JANGAN diam-diam bayar penuh, kasih tahu owner.
(function(){
  const _tbl = document.getElementById('tblPayroll');
  let _w = document.getElementById('prBelanjaWarn');
  if (window.__belanjaGagal){
    if (!_w && _tbl && _tbl.parentElement){
      _w = document.createElement('div');
      _w.id = 'prBelanjaWarn';
      _w.style.cssText = 'margin:10px 0;padding:10px 14px;border-radius:10px;background:#3b1d1d;color:#fca5a5;border:1px solid #7f1d1d;font-size:13px;line-height:1.5;';
      _tbl.parentElement.insertAdjacentElement('beforebegin', _w);
    }
    if (_w) _w.textContent = '⚠ Potongan belanja staff (dari WMS) gagal dibaca. Jangan bayar dulu — muat ulang halaman, lalu Hitung Ulang.';
  } else if (_w) { _w.remove(); }
})();
// Pengaman visual: tandai hari "Lupa Clock Out" (dibayar penuh otomatis -> wajib cek manual).
(function(){
  const _tbl = document.getElementById('tblPayroll');
  let _warn = document.getElementById('prLupaWarn');
  const _totalLupa = __payrollData.rows.reduce((s,r)=> s + (r.hariLupaCO||0), 0);
  const _orangLupa = __payrollData.rows.filter(r=> (r.hariLupaCO||0) > 0).length;
  if (_totalLupa > 0){
    if (!_warn && _tbl && _tbl.parentElement){
      _warn = document.createElement('div');
      _warn.id = 'prLupaWarn';
      _warn.style.cssText = 'margin:10px 0;padding:10px 14px;border-radius:10px;background:#3a2f12;color:#fcd34d;border:1px solid #a16207;font-size:13px;line-height:1.5;cursor:pointer;';
      _tbl.parentElement.insertAdjacentElement('beforebegin', _warn);
    }
    if (_warn){ _warn.innerHTML = '⚠ Ada <b>'+_totalLupa+' hari “Lupa Clock Out”</b> di '+_orangLupa+' karyawan — hari itu dibayar penuh otomatis. Cek manual dulu sebelum transfer gaji. <u>Klik untuk lihat detail &amp; edit ▸</u>'; _warn.onclick = openLupaModal; _warn.style.display=''; }
  } else if (_warn){ _warn.style.display = 'none'; }
})();
// Aktif dulu, lalu Nonaktif/resign dikelompokin di bawah (bisa di-collapse) biar daftar aktif bersih.
const _prRows = __payrollData.rows.slice().sort((a,b)=> ((a.nonaktif===true)?1:0) - ((b.nonaktif===true)?1:0));
const _prNon = _prRows.filter(r=>r.nonaktif===true);
const _prNonUnpaidRp = _prNon.reduce((s,r)=> s + ((window.__payStatus[r.uid]==='paid')?0:(r.totalBayar!=null?r.totalBayar:r.total)), 0);
let _prSepDone = false;
for (const r of _prRows){
if (r.nonaktif===true && !_prSepDone){
  _prSepDone = true;
  const sep = document.createElement('tr');
  sep.className = 'pr-nonaktif-sep';
  sep.style.cursor = 'pointer';
  sep.innerHTML = '<td colspan="14" style="padding:10px 14px;background:#161616;border-top:2px solid #2a2a2a;color:#9ca3af;font-size:13px;font-weight:600">'
    + '<span class="pr-non-caret">▸</span> Nonaktif / Resign (' + _prNon.length + ') — klik buat lihat/sembunyikan'
    + (_prNonUnpaidRp>0 ? ' <span style="color:#fcd34d">· belum dibayar ' + prFormatRp(_prNonUnpaidRp) + '</span>' : '')
    + '</td>';
  sep.onclick = ()=>{
    const rowsN = tbody.querySelectorAll('.pr-nonaktif-row');
    const show = rowsN.length && rowsN[0].style.display === 'none';
    rowsN.forEach(x=> x.style.display = show ? '' : 'none');
    const c = sep.querySelector('.pr-non-caret'); if (c) c.textContent = show ? '▾' : '▸';
  };
  tbody.appendChild(sep);
}
const tr = document.createElement('tr');
if (r.nonaktif){ tr.className = 'pr-nonaktif-row'; tr.style.opacity = '.6'; tr.style.display = 'none'; }
if (r.modePA) tr.classList.add('pr-pa-row'); // PR-CL131: kartu HP PA tanpa baris lembur
// PR-CL89: foto profil + badge jabatan (kosakata role WMS) di kolom nama
tr.innerHTML = '<td><div class="pr-name-cell">' + __prAvatar(r) + '<div class="pr-name-txt"><div class="pr-name-top"><b>' + r.nama + '</b>' + __prRoleBadge(r) + (r.nonaktif ? ' <span class="tag" title="Sudah resign / dinonaktifkan. Muncul karena masih ada absen bulan ini.">Nonaktif</span>' : '') + '</div><small class="muted">' + r.idKaryawan + '</small>' + (r.periodeLabel ? '<br><small style="color:#fb923c" title="Periode gajian khusus buat orang ini. Gajian berikutnya otomatis mulai sehari sesudahnya.">\ud83d\udcc5 ' + __prEsc(r.periodeLabel) + '</small>' : '') + ((r.hariLupaCO||0) > 0 ? '<br><small style="color:#fcd34d">⚠ ' + r.hariLupaCO + ' hr lupa clock-out</small>' : '') + '</div></div></td>' +
(r.modePA
  // PR-CL124: PA — tarif per hari hadir, jam & lembur tidak dihitung.
  ? '<td class="num">' + prFormatRp(r.tarifPA) + '<br><small class="muted">per hari (PA)</small></td>'
  : '<td class="num">' + prFormatRp(r.baseHarian) + (r.hariPA ? '<br><small class="muted" title="Sebagian hari di periode ini sudah mode PA">+ PA ' + prFormatRp(r.tarifPA) + '/hr</small>' : '') + '</td>') +
'<td class="num">' + r.hariHadir + (r.hariParsial ? ' <small class="muted" title="TETAP DIHITUNG HARI MASUK KERJA - cuma karena jamnya kurang dari 75% jam standar, bayarannya dihitung sesuai jam (bukan sehari penuh)">(+' + r.hariParsial + ' parsial)</small>' : '') + '</td>' +
'<td class="num">' + (r.modePA ? '<span class="muted">&mdash;</span>' : r.totalJamKerja.toFixed(1) + ' jam') + '</td>' +
'<td class="num">' + (r.modePA ? '<span class="muted">&mdash;</span>' : fmtLemburHM(r.totalJamLembur)
  // PR-CL127: lembur yang belum/tidak di-ACC — tidak ikut dibayar
  + (r.totalJamLemburTertahan > 0 ? '<br><small class="lembur-tag ' + (r.hariLemburNunggu ? 'nunggu' : 'tolak') + '" title="Lembur sesi sejak ' + LEMBUR_ACC_MULAI + ' yang belum / tidak di-ACC. Tidak dibayar kecuali di-ACC sebelum batas.">'
    + fmtLemburHM(r.totalJamLemburTertahan) + ' tdk dibayar' + (r.hariLemburNunggu ? ' (' + r.hariLemburNunggu + ' nunggu ACC)' : '') + '</small>' : '')) + '</td>' +
'<td class="num">' + prFormatRp(r.upahPokok) + '</td>' +
(r.modePA ? '<td class="num"><span class="muted">&mdash;</span></td>' : // PR-CL131: PA tidak kenal lembur
'<td class="num">' + prFormatRp(r.upahLembur) + (r.jamLemburBaru > 0 ? '<br><small class="lembur-tag ok" title="Lembur mulai ' + LEMBUR_ACC_MULAI + ' dibayar 1,5× = ' + prFormatRp((r.rateLemburPerJam||0) * LEMBUR_MULT_BARU) + '/jam">' + fmtLemburHM(r.jamLemburBaru) + ' × 1,5</small>' : prTandaLemburPengali(r)) + '</td>') +
'<td class="num pr-tun-cell" data-uid="' + r.uid + '"><span class="pr-tun-val">' + (r.tunjangan ? prFormatRp(r.tunjangan) : '<span class="muted">-</span>') + '</span> <button class="btn-link pr-tun-edit" data-uid="' + r.uid + '" style="color:#f97316">Edit</button></td>' +
'<td class="num">' + prFormatRp(r.total) + '</td>' +
'<td class="num pr-bon-cell" data-uid="' + r.uid + '"><span class="pr-bon-val">' + (r.bonus ? '<span style="color:#86efac">+' + prFormatRp(r.bonus) + '</span>' : '<span class="muted">-</span>') + '</span> <button class="btn-link pr-bon-edit" data-uid="' + r.uid + '" style="color:#f97316">Edit</button></td>' +
'<td class="num pr-pot-cell" data-uid="' + r.uid + '"><span class="pr-pot-val">' + (r.potongan ? prFormatRp(r.potongan) : '<span class="muted">-</span>') + '</span> <button class="btn-link pr-pot-edit" data-uid="' + r.uid + '" style="color:#f97316">Edit</button>' + __prBelanjaTag(r) + '</td>' +
'<td class="num"><b class="pr-totalbayar" data-uid="' + r.uid + '" style="color:#34d399">' + prFormatRp(r.totalBayar!=null ? r.totalBayar : r.total) + '</b></td>' +
__payStatusCell(r.uid) +
'<td>' + (window.__payStatus[r.uid] === 'paid'
  ? '<button class="btn btn-sm pr-bayar-btn" data-uid="' + r.uid + '" style="background:#14321f;color:#86efac;border:1px solid #2f6b43" title="Sudah dibayar. Klik untuk kirim slip / batalkan.">✓ Lunas</button>'
  : '<button class="btn btn-sm btn-primary pr-bayar-btn" data-uid="' + r.uid + '">Bayar</button>')
  + ' <button class="btn btn-sm btn-secondary pr-detail-btn" data-uid="' + r.uid + '">Detail</button></td>';
tbody.appendChild(tr);
}
document.querySelectorAll('.pr-detail-btn').forEach(b => { b.onclick = () => showPayrollDetail(b.dataset.uid); });
document.querySelectorAll('.pr-paid-btn').forEach(b => { b.onclick = () => togglePayStatus(b.dataset.uid); });
document.querySelectorAll('.pr-pot-edit').forEach(b => { b.onclick = () => startEditPotongan(b.dataset.uid); });
document.querySelectorAll('.pr-bon-edit').forEach(b => { b.onclick = () => startEditBonus(b.dataset.uid); }); // PR-CL90
document.querySelectorAll('.pr-tun-edit').forEach(b => { b.onclick = () => startEditTunjangan(b.dataset.uid); }); // PR-CL79
document.querySelectorAll('.pr-bayar-btn').forEach(b => { b.onclick = () => openBayarModal(b.dataset.uid); });
// Ringkasan status bayar (update tiap render, termasuk setelah tandai lunas).
let _sudahBayar = 0, _belumBayar = 0, _grossTot = 0, _potTot = 0, _bonTot = 0;
for (const _r of __payrollData.rows){
  const _tb = _r.totalBayar != null ? _r.totalBayar : _r.total;
  if (window.__payStatus[_r.uid] === 'paid') _sudahBayar += _tb; else _belumBayar += _tb;
  _grossTot += (_r.total || 0);
  _potTot += (_r.potongan || 0) + (_r.potBelanja || 0);
  _bonTot += (_r.bonus || 0);
}
const _seEl = document.getElementById('prSudahBayar'); if (_seEl) _seEl.textContent = prFormatRp(_sudahBayar);
const _beEl = document.getElementById('prBelumBayar'); if (_beEl) _beEl.textContent = prFormatRp(_belumBayar);
const _grEl = document.getElementById('prTotalGross'); if (_grEl) _grEl.textContent = prFormatRp(_grossTot);
const _poEl = document.getElementById('prTotalPotongan'); if (_poEl) _poEl.textContent = prFormatRp(_potTot);
const _boEl = document.getElementById('prTotalBonus'); if (_boEl) _boEl.textContent = prFormatRp(_bonTot);
}

// PR-CL145: potongan belanja staff (WMS /shopping, bayar "potong gaji"). Otomatis & tidak bisa
// diedit di sini — mau diubah, ubah notanya di WMS (ganti jadi cash / batalkan nota).
function __prEsc(s){ return String(s == null ? '' : s).replace(/[&<>"']/g, function(c){ return ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c]; }); }
function __prTglPendek(t){ return (t && String(t).length >= 10) ? String(t).slice(8,10) + '/' + String(t).slice(5,7) + ' · ' : ''; }
function __prBelanjaTag(r){
  // PR-CL161: nota yang sengaja TIDAK dipotong di gajian ini (karyawan setor sendiri) tetap disebut, biar tidak lupa ditagih.
  if (r && r.belanjaDitahan && r.belanjaDitahan.total > 0) return '<br><small class="muted" style="white-space:nowrap" title="Nota belanja potong gaji ini tidak dipotong di gajian ini. Karyawan setor sendiri; notanya tetap tercatat belum kepotong.">\ud83d\udecd belanja ' + prFormatRp(r.belanjaDitahan.total) + ' \u00b7 ' + r.belanjaDitahan.n + ' nota<br>tidak dipotong, setor sendiri</small>';
  if (!r || !(r.potBelanja > 0)) return '';
  const n = (r.belanjaNota || []).length;
  const tip = (r.belanjaNota || []).map(function(x){ return (x.tanggal ? x.tanggal + ' ' : '') + (x.barang || x.code || '') + (x.jumlah ? ' — ' + prFormatRp(x.jumlah) : ''); }).join('\n');
  // PR-CL156: baris ini sekarang TOMBOL — diklik kebuka rincian tiap nota (tanggal, barang, nominal).
  return '<br><button type="button" class="btn-link pr-bl-buka" data-uid="' + __prEsc(r.uid) + '" style="color:#fca5a5;white-space:nowrap;opacity:1;text-decoration:underline dotted;text-underline-offset:3px;padding:2px 0" title="' + __prEsc('Klik buat lihat rincian nota.\nBelanja staff potong gaji (dari WMS):\n' + tip) + '">🛍 belanja ' + prFormatRp(r.potBelanja) + (n ? ' · ' + n + ' nota' : '') + ' ›</button>';
}
// PR-CL156: buka rincian nota belanja satu karyawan di gajian yang lagi ditampilin (lunas maupun belum).
// Cuma nampilin; rincian per barang dibaca dari server (absensi.belanja_nota_rinci), tanpa harga modal.
function bukaRincianBelanja(uid){
  if (!__payrollData) return;
  const r = __payrollData.rows.find(function(x){ return x.uid === uid; });
  if (!r || !(r.potBelanja > 0)) return;
  bukaBelanjaRinci({
    nama: r.nama, labelGaji: prLabelBaris(r),
    lunas: window.__payStatus && window.__payStatus[uid] === 'paid',
    total: r.potBelanja, nota: r.belanjaNota || [],
    ambilRinci: async function(kode){
      const res = await sbAbsen.rpc('belanja_nota_rinci', { p_codes: kode });
      if (res.error) throw res.error;
      return res.data;
    }
  });
}
document.addEventListener('click', function(e){
  const b = e.target && e.target.closest && e.target.closest('.pr-bl-buka');
  if (b){ e.preventDefault(); bukaRincianBelanja(b.dataset.uid); }
});
function __prBelanjaRinci(r){
  if (!r || !(r.potBelanja > 0)) return '';
  const baris = (r.belanjaNota || []).filter(function(x){ return x.jumlah; }).map(function(x){
    return '<div style="display:flex;justify-content:space-between;gap:10px"><span>' + __prEsc(__prTglPendek(x.tanggal) + (x.barang || x.code)) + '</span><span style="white-space:nowrap">' + prFormatRp(x.jumlah) + '</span></div>';
  }).join('');
  if (!baris) return '';
  return '<div class="muted small" style="text-align:left;margin-top:8px;padding:8px 10px;border:1px solid #2a2a2a;border-radius:8px"><div style="color:#fca5a5;margin-bottom:4px">🛍 Belanja dipotong gaji ini</div>' + baris
    + '<button type="button" class="btn-link pr-bl-buka" data-uid="' + __prEsc(r.uid) + '" style="color:#fca5a5;padding:6px 0 0;font-size:12px">Lihat rincian nota ›</button></div>';
}

// Potongan/kasbon: tampil sebagai TEKS (font sama dgn tabel); klik "Edit" baru muncul input + Simpan/Batal,
// biar nilainya tidak keubah ga sengaja.
function renderPotonganCell(uid){
  const cell = document.querySelector('.pr-pot-cell[data-uid="' + uid + '"]');
  if (!cell) return;
  const row = __payrollData && __payrollData.rows.find(x => x.uid === uid);
  const pot = row ? (row.potongan || 0) : 0;
  cell.innerHTML = '<span class="pr-pot-val">' + (pot ? prFormatRp(pot) : '<span class="muted">-</span>') + '</span> <button class="btn-link pr-pot-edit" data-uid="' + uid + '" style="color:#f97316">Edit</button>' + __prBelanjaTag(row);
  const eb = cell.querySelector('.pr-pot-edit'); if (eb) eb.onclick = () => startEditPotongan(uid);
}
function startEditPotongan(uid){
  const cell = document.querySelector('.pr-pot-cell[data-uid="' + uid + '"]');
  if (!cell) return;
  const row = __payrollData && __payrollData.rows.find(x => x.uid === uid);
  const cur = row ? (row.potongan || 0) : 0;
  cell.innerHTML = '<input type="number" class="pr-pot-input" min="0" step="1000" value="' + cur + '" style="width:90px;font:inherit;text-align:right;padding:3px 5px;background:#191919;color:#e6e3d8;border:1px solid #f97316;border-radius:6px"> '
    + '<button class="btn-link pr-pot-save" style="color:#34d399">Simpan</button> '
    + '<button class="btn-link pr-pot-cancel" style="color:#9ca3af">Batal</button>';
  const inp = cell.querySelector('.pr-pot-input');
  if (inp){ inp.focus(); inp.select(); inp.onkeydown = (e) => { if (e.key === 'Enter') savePotongan(uid); else if (e.key === 'Escape') renderPotonganCell(uid); }; }
  cell.querySelector('.pr-pot-save').onclick = () => savePotongan(uid);
  cell.querySelector('.pr-pot-cancel').onclick = () => renderPotonganCell(uid);
}
// Simpan potongan bulan ini ke dokumen karyawan (potonganBulan[yyyymm]) via setDoc merge.
async function savePotongan(uid){
  if (!__payrollData) return;
  const yyyymm = __payrollData.yyyymm;
  const row = __payrollData.rows.find(x => x.uid === uid);
  if (!row) return;
  const cell = document.querySelector('.pr-pot-cell[data-uid="' + uid + '"]');
  const inp = cell ? cell.querySelector('.pr-pot-input') : null;
  const amount = Math.max(0, parseInt(inp ? inp.value : row.potongan, 10) || 0);
  const saveBtn = cell ? cell.querySelector('.pr-pot-save') : null;
  if (saveBtn){ saveBtn.disabled = true; saveBtn.textContent = 'Menyimpan...'; }
  try {
    await setDoc(doc(db, 'karyawan', uid), { potonganBulan: { [yyyymm]: amount } }, { merge: true });
    row.potongan = amount;
    row.totalBayar = row.total + (row.bonus || 0) - amount - (row.potBelanja || 0);
    const cb = document.querySelector('.pr-totalbayar[data-uid="' + uid + '"]');
    if (cb) cb.textContent = prFormatRp(row.totalBayar);
    const budget = __payrollData.rows.reduce((s, x) => s + (x.totalBayar != null ? x.totalBayar : x.total), 0);
    const bEl = document.getElementById('prTotalBudget'); if (bEl) bEl.textContent = prFormatRp(budget);
    renderPotonganCell(uid);
  } catch (e) {
    alert('Gagal simpan potongan: ' + (e.message || 'unknown'));
    if (saveBtn){ saveBtn.disabled = false; saveBtn.textContent = 'Simpan'; }
  }
}

// PR-CL90: Bonus inline edit — pola persis Potongan, tapi NAMBAH ke Total Bayar.
// Kayak potongan, nilainya cuma nempel di bulan terpilih (bonusBulan[yyyymm]) — sekali bayar, ga kebawa bulan depan.
function renderBonusCell(uid){
  const cell = document.querySelector('.pr-bon-cell[data-uid="' + uid + '"]');
  if (!cell) return;
  const row = __payrollData && __payrollData.rows.find(x => x.uid === uid);
  const bon = row ? (row.bonus || 0) : 0;
  cell.innerHTML = '<span class="pr-bon-val">' + (bon ? '<span style="color:#86efac">+' + prFormatRp(bon) + '</span>' : '<span class="muted">-</span>') + '</span> <button class="btn-link pr-bon-edit" data-uid="' + uid + '" style="color:#f97316">Edit</button>';
  const eb = cell.querySelector('.pr-bon-edit'); if (eb) eb.onclick = () => startEditBonus(uid);
}
function startEditBonus(uid){
  const cell = document.querySelector('.pr-bon-cell[data-uid="' + uid + '"]');
  if (!cell) return;
  const row = __payrollData && __payrollData.rows.find(x => x.uid === uid);
  const cur = row ? (row.bonus || 0) : 0;
  cell.innerHTML = '<input type="number" class="pr-bon-input" min="0" step="1000" value="' + cur + '" style="width:90px;font:inherit;text-align:right;padding:3px 5px;background:#191919;color:#e6e3d8;border:1px solid #f97316;border-radius:6px"> '
    + '<button class="btn-link pr-bon-save" style="color:#34d399">Simpan</button> '
    + '<button class="btn-link pr-bon-cancel" style="color:#9ca3af">Batal</button>'
    + '<br><small class="muted">cuma bulan ini</small>';
  const inp = cell.querySelector('.pr-bon-input');
  if (inp){ inp.focus(); inp.select(); inp.onkeydown = (e) => { if (e.key === 'Enter') saveBonus(uid); else if (e.key === 'Escape') renderBonusCell(uid); }; }
  cell.querySelector('.pr-bon-save').onclick = () => saveBonus(uid);
  cell.querySelector('.pr-bon-cancel').onclick = () => renderBonusCell(uid);
}
async function saveBonus(uid){
  if (!__payrollData) return;
  const yyyymm = __payrollData.yyyymm;
  const row = __payrollData.rows.find(x => x.uid === uid);
  if (!row) return;
  const cell = document.querySelector('.pr-bon-cell[data-uid="' + uid + '"]');
  const inp = cell ? cell.querySelector('.pr-bon-input') : null;
  const amount = Math.max(0, parseInt(inp ? inp.value : row.bonus, 10) || 0);
  const saveBtn = cell ? cell.querySelector('.pr-bon-save') : null;
  if (saveBtn){ saveBtn.disabled = true; saveBtn.textContent = 'Menyimpan...'; }
  try {
    await setDoc(doc(db, 'karyawan', uid), { bonusBulan: { [yyyymm]: amount } }, { merge: true });
    row.bonus = amount;
    row.totalBayar = row.total + amount - (row.potongan || 0) - (row.potBelanja || 0);
    const cb = document.querySelector('.pr-totalbayar[data-uid="' + uid + '"]');
    if (cb) cb.textContent = prFormatRp(row.totalBayar);
    const budget = __payrollData.rows.reduce((s, x) => s + (x.totalBayar != null ? x.totalBayar : x.total), 0);
    const bEl = document.getElementById('prTotalBudget'); if (bEl) bEl.textContent = prFormatRp(budget);
    const _bt = __payrollData.rows.reduce((s, x) => s + (x.bonus || 0), 0);
    const _boEl2 = document.getElementById('prTotalBonus'); if (_boEl2) _boEl2.textContent = prFormatRp(_bt);
    renderBonusCell(uid);
  } catch (e) {
    alert('Gagal simpan bonus: ' + (e.message || 'unknown'));
    if (saveBtn){ saveBtn.disabled = false; saveBtn.textContent = 'Simpan'; }
  }
}

// PR-CL79: Tunjangan inline edit di tabel payroll (pola sama kayak Potongan).
// BEDA PENTING: potongan cuma buat bulan terpilih; tunjangan itu FLAT — nilainya
// nempel di karyawan (tunjanganBulanan) dan otomatis kebayar TIAP BULAN sampai diubah lagi.
function startEditTunjangan(uid){
  const cell = document.querySelector('.pr-tun-cell[data-uid="' + uid + '"]');
  if (!cell) return;
  const row = __payrollData && __payrollData.rows.find(x => x.uid === uid);
  const cur = row ? (row.tunjangan || 0) : 0;
  cell.innerHTML = '<input type="text" inputmode="numeric" class="pr-tun-input" value="' + __fmtRpPlain(cur) + '" style="width:100px;font:inherit;text-align:right;padding:3px 5px;background:#191919;color:#e6e3d8;border:1px solid #f97316;border-radius:6px"> '
    + '<button class="btn-link pr-tun-save" style="color:#34d399">Simpan</button> '
    + '<button class="btn-link pr-tun-cancel" style="color:#9ca3af">Batal</button>'
    + '<br><small class="muted">flat — berlaku tiap bulan</small>';
  const inp = cell.querySelector('.pr-tun-input');
  if (inp){ inp.focus(); inp.select(); inp.onkeydown = (e) => { if (e.key === 'Enter') saveTunjangan(uid); else if (e.key === 'Escape') renderPayrollTable(); }; }
  cell.querySelector('.pr-tun-save').onclick = () => saveTunjangan(uid);
  cell.querySelector('.pr-tun-cancel').onclick = () => renderPayrollTable();
}
async function saveTunjangan(uid){
  if (!__payrollData) return;
  const row = __payrollData.rows.find(x => x.uid === uid);
  if (!row) return;
  const cell = document.querySelector('.pr-tun-cell[data-uid="' + uid + '"]');
  const inp = cell ? cell.querySelector('.pr-tun-input') : null;
  const amount = Math.max(0, inp ? __parseRp(inp.value) : (row.tunjangan || 0)); // PR-CL87
  const saveBtn = cell ? cell.querySelector('.pr-tun-save') : null;
  if (saveBtn){ saveBtn.disabled = true; saveBtn.textContent = 'Menyimpan...'; }
  try {
    await setDoc(doc(db, 'karyawan', uid), { tunjanganBulanan: amount, updatedAt: serverTimestamp() }, { merge: true });
    row.tunjangan = amount;
    row.total = (row.upahPokok || 0) + (row.upahLembur || 0) + amount;
    row.totalBayar = row.total + (row.bonus || 0) - (row.potongan || 0) - (row.potBelanja || 0);
    renderPayrollTable(); // re-render penuh biar Total, Total Bayar & ringkasan ikut keupdate
    const budget = __payrollData.rows.reduce((s, x) => s + (x.totalBayar != null ? x.totalBayar : x.total), 0);
    const bEl = document.getElementById('prTotalBudget'); if (bEl) bEl.textContent = prFormatRp(budget);
  } catch (e) {
    alert('Gagal simpan tunjangan: ' + (e.message || 'unknown'));
    if (saveBtn){ saveBtn.disabled = false; saveBtn.textContent = 'Simpan'; }
  }
}

// Popup rangkuman hari "Lupa Clock Out" (dipanggil saat banner peringatan di Payroll diklik).
function openLupaModal(){
    if (!__payrollData || !__payrollData.rows) return;
    const items = [];
    for (const r of __payrollData.rows){
        (r.dailyDetails||[]).forEach(function(d){
            if (d.kategori === 'tidak-clockout'){
                items.push({ uid:r.uid, nama:r.nama||'-', idKaryawan:r.idKaryawan||'', date:d.date, jamMasuk:d.jamMasuk, kontribusi:d.kontribusi });
            }
        });
    }
    items.sort(function(a,b){ if (a.date!==b.date) return a.date<b.date?-1:1; return (a.nama||'').localeCompare(b.nama||''); });
    const sub = document.getElementById('lupaSub');
    if (sub) sub.textContent = items.length + ' hari di ' + (new Set(items.map(function(i){return i.uid;})).size) + ' karyawan — Clock In tapi tidak ada Clock Out, jadi dibayar penuh otomatis.';
    const tb = document.getElementById('lupaTbody');
    if (tb){
        tb.innerHTML = items.map(function(it){
            var tgl = it.date; try { tgl = new Date(it.date+'T00:00:00').toLocaleDateString('id-ID',{weekday:'short',day:'2-digit',month:'short',year:'numeric'}); } catch(e){}
            return '<tr>'
                 + '<td><b>'+it.nama+'</b><br><small class="muted">'+it.idKaryawan+'</small></td>'
                 + '<td>'+tgl+'</td>'
                 + '<td>'+(it.jamMasuk||'--')+'</td>'
                 + '<td class="num">'+prFormatRp(Math.round(it.kontribusi||0))+'</td>'
                 + '<td><button class="btn btn-sm btn-secondary lupa-edit-btn" data-date="'+it.date+'">Cek &amp; Edit</button></td>'
                 + '</tr>';
        }).join('');
        tb.querySelectorAll('.lupa-edit-btn').forEach(function(b){ b.onclick = function(){ gotoKehadiranDate(b.dataset.date); }; });
    }
    const modal = document.getElementById('lupaModal');
    if (modal){
        modal.classList.remove('hidden');
        modal.onclick = function(e){ if (e.target === modal) modal.classList.add('hidden'); };
    }
    const close = document.getElementById('btnLupaClose');
    if (close) close.onclick = function(){ document.getElementById('lupaModal').classList.add('hidden'); };
}

// Pindah ke Kehadiran Harian pada tanggal tertentu (untuk koreksi jam pulang yang lupa di-clock-out).
function gotoKehadiranDate(dateStr){
    try {
        const p = (dateStr||'').split('-');
        if (p.length === 3){
            currentKhDate = new Date(Number(p[0]), Number(p[1])-1, Number(p[2]));
            const inp = document.getElementById('khDate'); if (inp) inp.value = dateToInputStr(currentKhDate);
        }
    } catch(e){}
    const m = document.getElementById('lupaModal'); if (m) m.classList.add('hidden');
    const link = document.querySelector('.nav-link[data-page="kehadiran"]');
    if (link) link.click(); else { try { loadKehadiranMatrix(); } catch(e){} }
}

function showPayrollDetail(uid){
if (!__payrollData) return;
const r = __payrollData.rows.find(x => x.uid === uid);
if (!r) return;
$('prDetailTitle').textContent = 'Detail Payroll \u2014 ' + r.nama;
if (r.modePA) $('prDetailSub').textContent = 'Periode: ' + prLabelBaris(r) + ' \u2014 Personal Assistant: ' + r.hariHadir + ' hari \u00d7 ' + prFormatRp(r.tarifPA) + ' \u2014 Total: ' + prFormatRp(r.total);
else $('prDetailSub').textContent = 'Periode: ' + prLabelBaris(r) + ' \u2014 Total Jam: ' + r.totalJamKerja.toFixed(1) + ' jam \u2014 Rate pokok: ' + prFormatRp(r.ratePerJam||0) + '/jam \u2014 Rate lembur: ' + prFormatRp(r.rateLemburPerJam||r.ratePerJam||0) + '/jam' + (r.jamLemburBaru > 0 ? ' (1,5× = ' + prFormatRp((r.rateLemburPerJam||0) * LEMBUR_MULT_BARU) + '/jam mulai ' + LEMBUR_ACC_MULAI + ')' : '') + ' \u2014 Total: ' + prFormatRp(r.total);
const tb = document.querySelector('#tblPayrollDetail tbody');
tb.innerHTML = '';
// PR-CL131: PA -> kolom Jam/Upah Lembur disembunyikan, Upah Pokok jadi Upah Harian.
const _tblDet = $('tblPayrollDetail');
_tblDet.classList.toggle('pr-detail-pa', !!r.modePA);
const _th6 = _tblDet.querySelector('thead th:nth-child(6)');
if (_th6) _th6.textContent = r.modePA ? 'Upah Harian' : 'Upah Pokok';
if (!r.dailyDetails.length){
tb.innerHTML = '<tr><td colspan="8" class="muted center">Tidak ada catatan kehadiran bulan ini.</td></tr>';
} else {
const _rate = r.rateLemburPerJam || r.ratePerJam || 0; // PR-CL84: kolom lembur pakai rate lembur
const _mult = r.multiplierLembur || 1;
for (const d of r.dailyDetails){
const tr = document.createElement('tr');
const kategoriBadge = d.kategori === 'hadir' ? '<span style="color:#16a34a">\u2713 Hadir</span>'
: d.kategori === 'parsial' ? '<span style="color:#ea580c">Parsial</span>'
: d.kategori === 'short' ? '<span style="color:#94a3b8">Short</span>'
: d.kategori === 'tidak-clockout' ? '<span style="color:#dc2626">Belum Clock Out</span>'
: d.kategori === 'pa' ? '<span style="color:#16a34a">✓ Hadir (PA)</span>'
: '<span class="muted">' + d.kategori + '</span>';
const jamLabel = d.durJam + ' jam' + (parseFloat(d.effJam) < parseFloat(d.durJam) ? ' <small class="muted">(eff ' + d.effJam + ')</small>' : '');
const _lemJam = parseFloat(d.lemburJam) || 0;
const _lemRp = _lemJam * _rate * (d.lemburMult || _mult);   // PR-CL128: 1,5x per hari
let _lemJamCell = _lemJam > 0 ? fmtLemburHM(_lemJam) : '<span class="muted">-</span>';
// PR-CL127: status ACC lembur per hari (sesi sejak LEMBUR_ACC_MULAI)
if (_lemJam > 0 && d.lemburMult === LEMBUR_MULT_BARU) _lemJamCell += ' <span class="lembur-tag ok">1,5×</span>';
if (d.lemburStatus && (d.lemburTertahanJam > 0 || _lemJam > 0 || d.lemburStatus === 'belum_selesai')){
  _lemJamCell += ' ' + lemburTag(d.lemburStatus, d.lemburPenyetuju)
    + (d.lemburTertahanJam > 0 ? '<br><small class="muted">' + fmtLemburHM(d.lemburTertahanJam) + ' tdk dibayar</small>' : '');
  if (d.lemburAlasan) _lemJamCell += '<br><small class="muted" title="Alasan lembur">&ldquo;' + String(d.lemburAlasan).replace(/[&<>"]/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c])) + '&rdquo;</small>';
}
const _lemRpCell = _lemJam > 0 ? prFormatRp(_lemRp) : '<span class="muted">-</span>';
tr.innerHTML = '<td>' + d.date + '</td><td>' + d.jamMasuk + '</td><td>' + d.jamKeluar + '</td><td>' + jamLabel + '</td><td>' + kategoriBadge + '</td><td class="num">' + prFormatRp(d.kontribusi) + '</td><td class="num">' + _lemJamCell + '</td><td class="num">' + _lemRpCell + '</td>';
tb.appendChild(tr);
}
// Baris TOTAL (subtotal per kolom) + TOTAL AKHIR (pokok + lembur)
const trT = document.createElement('tr');
trT.style.cssText = 'border-top:2px solid #a16207;font-weight:700';
if (r.modePA){
  trT.innerHTML = '<td colspan="5" style="text-align:right">TOTAL (' + r.hariHadir + ' hari \u00d7 ' + prFormatRp(r.tarifPA) + ')</td>'
  + '<td class="num">' + prFormatRp(r.upahPokok) + '</td>';
  tb.appendChild(trT);
  const trP = document.createElement('tr');
  trP.style.cssText = 'font-weight:800';
  trP.innerHTML = '<td colspan="5" style="text-align:right">TOTAL AKHIR (Upah Harian' + (r.tunjangan > 0 ? ' + Tunjangan Jabatan ' + prFormatRp(r.tunjangan) : '') + ')</td>'
  + '<td class="num" style="color:#34d399;font-size:14px">' + prFormatRp(r.total) + '</td>';
  tb.appendChild(trP);
  $('payrollDetailModal').classList.remove('hidden');
  return;
}
trT.innerHTML = '<td colspan="5" style="text-align:right">TOTAL</td>'
+ '<td class="num">' + prFormatRp(r.upahPokok) + '</td>'
+ '<td class="num">' + fmtLemburHM(r.totalJamLembur||0) + '</td>'
+ '<td class="num">' + prFormatRp(r.upahLembur) + '</td>';
tb.appendChild(trT);
const trG = document.createElement('tr');
trG.style.cssText = 'font-weight:800';
trG.innerHTML = '<td colspan="7" style="text-align:right">TOTAL AKHIR (Pokok + Lembur' + (r.tunjangan > 0 ? ' + Tunjangan Jabatan ' + prFormatRp(r.tunjangan) : '') + ')</td>'
+ '<td class="num" style="color:#34d399;font-size:14px">' + prFormatRp(r.total) + '</td>';
tb.appendChild(trG);
}
$('payrollDetailModal').classList.remove('hidden');
}

function exportPayrollCSV(){
if (!__payrollData || !__payrollData.rows.length){ alert('Belum ada data. Hitung dulu.'); return; }
const headers = ['Nama','ID Karyawan','Base Harian','Hari Hadir','Hari Parsial','Total Jam Kerja','Jam Lembur','Upah Pokok','Upah Lembur','Tunjangan','Total','Bonus','Potongan','Total Bayar','Bank','Atas Nama','Nomor Rekening','Potongan Belanja']; // PR-CL145: kolom baru di paling belakang biar urutan lama gak geser
const lines = [headers.join(',')];
for (const r of __payrollData.rows){
const cells = [
r.nama, r.idKaryawan, r.baseHarian, r.hariHadir, r.hariParsial,
r.totalJamKerja.toFixed(2), r.totalJamLembur.toFixed(2),
Math.round(r.upahPokok), Math.round(r.upahLembur), Math.round(r.tunjangan||0), Math.round(r.total), Math.round(r.bonus||0), Math.round(r.potongan||0), Math.round(r.totalBayar!=null?r.totalBayar:r.total),
r.namaBank, r.atasNamaRek, r.nomorRekening, Math.round(r.potBelanja||0)
].map(v => '"' + String(v).replace(/"/g, '""') + '"');
lines.push(cells.join(','));
}
const csv = '\ufeff' + lines.join('\n');
const blob = new Blob([csv], {type:'text/csv;charset=utf-8'});
const a = document.createElement('a');
a.href = URL.createObjectURL(blob);
a.download = 'payroll-' + __payrollData.yyyymm + '.csv';
a.click();
setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

// Auto-wire payroll buttons + expose to window for debug
window.loadPayroll = loadPayroll;
window.calcPayroll = calcPayroll;
(function(){
  function wirePayrollOnce(){
    const btn = document.getElementById('btnPrRefresh');
    const exp = document.getElementById('btnPrExportCSV');
    const close = document.getElementById('btnPrDetailClose');
    const mi = document.getElementById('prBulan');
    if (!btn || btn.__wired) return;
    btn.__wired = true;
    btn.onclick = function(){ calcPayroll().catch(e => { console.error('calcPayroll error', e); alert('Error: ' + e.message); }); };
    if (exp) exp.onclick = exportPayrollCSV;
    if (close) close.onclick = function(){ document.getElementById('payrollDetailModal').classList.add('hidden'); };
    if (mi && !mi.value){
      const now = new Date();
      mi.value = now.getFullYear() + '-' + String(now.getMonth()+1).padStart(2,'0');
      mi.onchange = btn.onclick;
    }
  }
  if (document.readyState === 'loading'){
    document.addEventListener('DOMContentLoaded', wirePayrollOnce);
  } else {
    wirePayrollOnce();
  }
  document.addEventListener('click', function(e){
    const t = e.target;
    if (t && t.classList && t.classList.contains('nav-link') && t.dataset.page === 'payroll'){
      setTimeout(wirePayrollOnce, 50);
    }
  }, true);
  window.addEventListener('hashchange', function(){
    if (location.hash === '#payroll') setTimeout(wirePayrollOnce, 100);
  });
  if (location.hash === '#payroll') setTimeout(wirePayrollOnce, 500);
})();


// ===== Download Slip Gaji (detail & transparan) =====
// Slip gaji per karyawan, di-convert otomatis dari hasil payroll.
// Tujuan: transparan — karyawan bisa lihat rincian per hari (full/partial/lembur).
function __slipFmtRp(n) {
  const num = Math.round(Number(n) || 0);
  return 'Rp' + num.toLocaleString('id-ID');
}

function __slipJam(n) {
  const x = Math.round((Number(n) || 0) * 10) / 10;
  return x + ' jam';
}

function __slipPeriode() {
  // Ambil dari input bulan payroll dan pakai rentang tutup-buku yang sama (26->25),
  // bukan nama bulan, biar periode di slip tidak pernah beda dgn yang dihitung.
  const el = document.getElementById('prBulan');
  const val = el && el.value ? el.value : '';
  if (/^\d{4}-\d{2}$/.test(val)) return prMonthRange(val).label;
  return val || '-';
}

// Ubah kode kategori internal jadi label yang ramah + warna.
function __slipKategori(kat) {
  switch (kat) {
    case 'hadir':           return { label: 'Hari Penuh', color: '#16a34a' };
    case 'parsial':         return { label: 'Sebagian',   color: '#d97706' };
    case 'short':           return { label: 'Kurang Jam', color: '#d97706' };
    case 'tidak-clockout':  return { label: 'Lupa Clock Out', color: '#dc2626' };
    case 'pa':              return { label: 'Hadir (PA)', color: '#16a34a' }; // PR-CL124
    case 'absen':           return { label: 'Tidak Hadir', color: '#9ca3af' };
    default:                return { label: kat || '-', color: '#374151' };
  }
}

function downloadSlipGaji(uid) {
  const rows = (typeof __payrollData !== 'undefined' && __payrollData && __payrollData.rows) ? __payrollData.rows : [];
  const r = rows.find(x => x.uid === uid);
  if (!r) {
    alert('Data payroll tidak ditemukan untuk karyawan ini. Klik "Hitung Ulang" dulu.');
    return;
  }
  const periode = prLabelBaris(r) || __slipPeriode();   // PR-CL161: periode khusus punya label sendiri
  const days = Array.isArray(r.dailyDetails) ? r.dailyDetails : [];

  // Baris rincian per hari
  let rowsHtml = '';
  for (const d of days) {
    const k = __slipKategori(d.kategori);
    const lembur = (d.lemburJam && d.lemburJam > 0) ? __slipJam(d.lemburJam) : '-';
    rowsHtml +=
      '<tr>' +
      '<td>' + (d.date || '-') + '</td>' +
      '<td class="c">' + (d.jamMasuk || '-') + '</td>' +
      '<td class="c">' + (d.jamKeluar || '-') + '</td>' +
      '<td class="c">' + __slipJam(d.durJam) + '</td>' +
      '<td class="c">' + __slipJam(d.effJam) + '</td>' +
      '<td class="c">' + lembur + '</td>' +
      '<td class="c"><span style="color:' + k.color + ';font-weight:600">' + k.label + '</span></td>' +
      '<td class="r">' + __slipFmtRp(d.kontribusi) + '</td>' +
      '</tr>';
  }
  if (!rowsHtml) {
    rowsHtml = '<tr><td colspan="8" class="c" style="color:#9ca3af">Tidak ada catatan kehadiran di periode ini.</td></tr>';
  }

  // Info bank (kalau ada)
  let bankHtml = '';
  if (r.namaBank || r.nomorRekening) {
    bankHtml =
      '<tr><td>Bank</td><td class="r">' + (r.namaBank || '-') + '</td></tr>' +
      '<tr><td>No. Rekening</td><td class="r">' + (r.nomorRekening || '-') + '</td></tr>' +
      '<tr><td>Atas Nama</td><td class="r">' + (r.atasNamaRek || '-') + '</td></tr>';
  }

  const rateJam = r.ratePerJam || 0;
  const rateLembur = r.rateLemburPerJam || rateJam; // PR-CL84
  const jamLembur = r.totalJamLembur || 0;
  // PR-CL135: periode yang kena dua tarif lembur (sebelum / sejak LEMBUR_ACC_MULAI) ditulis terpisah,
  // biar "jam x tarif" di slip sama dengan rupiah yang dibayar.
  const jamLemburBaru = r.jamLemburBaru || 0;
  const jamLemburLama = Math.max(0, jamLembur - jamLemburBaru);
  const rateLemburLama = rateLembur * (r.multiplierLembur || 1);
  const rateLemburBaru = rateLembur * LEMBUR_MULT_BARU;
  const duaTarif = jamLemburBaru > 0 && jamLemburLama > 0;
  const tglTarifBaru = new Date(LEMBUR_ACC_MULAI + 'T12:00:00+07:00').toLocaleDateString('id-ID', { day: 'numeric', month: 'short', timeZone: 'Asia/Jakarta' });
  const ketLama = 'sebelum ' + tglTarifBaru, ketBaru = 'mulai ' + tglTarifBaru + ', 1,5&times;';
  const rateLemburSlip = jamLemburBaru > 0 && !duaTarif ? rateLemburBaru : rateLemburLama;

  const html = '<!doctype html><html lang="id"><head><meta charset="utf-8">' +
    '<meta name="viewport" content="width=device-width, initial-scale=1">' +
    '<title>Slip Gaji - ' + (r.nama || '') + ' - ' + periode + '</title>' +
    '<style>' +
    'body{font-family:Arial,Helvetica,sans-serif;color:#1f2937;margin:0;padding:24px;background:#f3f4f6;}' +
    '.slip{max-width:820px;margin:0 auto;background:#fff;border:1px solid #e5e7eb;border-radius:12px;padding:28px 32px;}' +
    '.head{display:flex;justify-content:space-between;align-items:flex-start;border-bottom:2px solid #f97316;padding-bottom:14px;margin-bottom:18px;}' +
    'h1{font-size:22px;margin:0;color:#f97316;}.brand{font-size:13px;color:#6b7280;margin-top:2px;}' +
    '.per{text-align:right;font-size:13px;color:#374151;}' +
    'h2{font-size:14px;text-transform:uppercase;letter-spacing:.04em;color:#6b7280;margin:22px 0 8px;}' +
    'table{width:100%;border-collapse:collapse;font-size:13px;}' +
    '.info td{padding:6px 4px;border-bottom:1px solid #f1f5f9;}' +
    '.info td.r{text-align:right;font-weight:600;}' +
    '.rincian th{background:#f8fafc;color:#475569;padding:8px 6px;border-bottom:2px solid #e2e8f0;text-align:left;font-size:12px;}' +
    '.rincian td{padding:7px 6px;border-bottom:1px solid #f1f5f9;}' +
    '.rincian td.c{text-align:center;}.rincian td.r{text-align:right;}' +
    '.rincian tr:nth-child(even) td{background:#fafafa;}' +
    '.calc td{padding:7px 4px;border-bottom:1px solid #f1f5f9;}.calc td.r{text-align:right;}' +
    '.calc .tot td{border-top:2px solid #111827;font-weight:bold;font-size:17px;padding-top:12px;color:#f97316;}' +
    '.muted{color:#6b7280;font-size:12px;}' +
    '.foot{margin-top:22px;color:#9ca3af;font-size:11px;text-align:center;}' +
    '.kh-matrix td.kh-lembur-cell .kh_lembur_disp{cursor:pointer;display:inline-block;min-width:34px;padding:1px 4px;border-radius:4px;}.kh-matrix td.kh-lembur-cell .kh_lembur_disp:hover{background:rgba(217,119,87,.18);outline:1px dashed rgba(217,119,87,.5);}.kh-matrix td.kh-lembur-ovr .kh_lembur_disp{color:#f97316;font-weight:600;}.kh-matrix td.kh-lembur-cell input.kh_lembur{width:48px;text-align:center;}' +
    '.kh-matrix td.kh-istirahat-cell .kh_ist_disp{cursor:pointer;display:inline-block;min-width:34px;padding:1px 4px;border-radius:4px;}.kh-matrix td.kh-istirahat-cell .kh_ist_disp:hover{background:rgba(217,119,87,.18);outline:1px dashed rgba(217,119,87,.5);}.kh-matrix td.kh-istirahat-ovr .kh_ist_disp{color:#f97316;font-weight:600;}.kh-matrix td.kh-istirahat-cell input.kh_istirahat{width:48px;text-align:center;}' +
    '@media print{body{background:#fff;padding:0;}.slip{border:none;}}' +
    '</style></head><body><div class="slip">' +
    '<div class="head"><div><h1>Slip Gaji</h1><div class="brand">GoodGems Absensi</div></div>' +
    '<div class="per"><strong>Periode</strong><br>' + periode + '</div></div>' +

    '<h2>Identitas Karyawan</h2>' +
    '<table class="info">' +
    '<tr><td>Nama</td><td class="r">' + (r.nama || '-') + '</td></tr>' +
    '<tr><td>ID Karyawan</td><td class="r">' + (r.idKaryawan || '-') + '</td></tr>' +
    (r.modePA
      // PR-CL124: PA dibayar per hari hadir.
      ? '<tr><td>Upah per Hari Hadir <span class="muted">(Personal Assistant)</span></td><td class="r">' + __slipFmtRp(r.tarifPA) + '</td></tr>'
      : '<tr><td>Upah Harian</td><td class="r">' + __slipFmtRp(r.baseHarian) + ' / ' + (r.jamKerja || '-') + ' jam</td></tr>' +
        '<tr><td>Tarif per Jam <span class="muted">(upah pokok)</span></td><td class="r">' + __slipFmtRp(rateJam) + '</td></tr>' +
        (duaTarif
          ? '<tr><td>Tarif Lembur per Jam <span class="muted">(' + ketLama + ')</span></td><td class="r">' + __slipFmtRp(rateLemburLama) + '</td></tr>' +
            '<tr><td>Tarif Lembur per Jam <span class="muted">(' + ketBaru + ')</span></td><td class="r">' + __slipFmtRp(rateLemburBaru) + '</td></tr>'
          : '<tr><td>Tarif Lembur per Jam</td><td class="r">' + __slipFmtRp(rateLemburSlip) + '</td></tr>')) +
    '<tr><td>Status Pembayaran</td><td class="r">' + ((typeof __payStatus!=='undefined' && __payStatus[uid]==='paid') ? '<strong style=\"color:#16a34a\">LUNAS / PAID</strong>' : 'Belum Dibayar') + '</td></tr>' +
    bankHtml +
    '</table>' +

    '<h2>Ringkasan Kehadiran</h2>' +
    '<table class="info">' +
    (r.modePA
      ? '<tr><td>Hari Hadir</td><td class="r">' + (r.hariHadir != null ? r.hariHadir : '-') + ' hari</td></tr>'
      : '<tr><td>Hari Hadir Penuh</td><td class="r">' + (r.hariHadir != null ? r.hariHadir : '-') + ' hari</td></tr>' +
        '<tr><td>Hari Kerja Singkat <span style="font-size:10px;color:#888">(tetap dihitung masuk &mdash; dibayar sesuai jam)</span></td><td class="r">' + (r.hariParsial != null ? r.hariParsial : 0) + ' hari</td></tr>' +
        '<tr><td>Total Jam Kerja Efektif</td><td class="r">' + __slipJam(r.totalJamKerja) + '</td></tr>' +
        '<tr><td>Total Jam Lembur</td><td class="r">' + __slipJam(jamLembur) + '</td></tr>' +
        (duaTarif
          ? '<tr><td>&nbsp;&nbsp;Lembur <span class="muted">(' + ketLama + ')</span></td><td class="r">' + __slipJam(jamLemburLama) + '</td></tr>' +
            '<tr><td>&nbsp;&nbsp;Lembur <span class="muted">(' + ketBaru + ')</span></td><td class="r">' + __slipJam(jamLemburBaru) + '</td></tr>'
          : '')) +
    '</table>' +

    '<h2>Perhitungan Gaji</h2>' +
    '<table class="calc">' +
    (r.modePA
      ? '<tr><td>Upah Harian <span class="muted">(' + (r.hariHadir || 0) + ' hari &times; ' + __slipFmtRp(r.tarifPA) + ')</span></td><td class="r">' + __slipFmtRp(r.upahPokok) + '</td></tr>'
      : '<tr><td>Upah Pokok <span class="muted">(akumulasi kontribusi harian)</span></td><td class="r">' + __slipFmtRp(r.upahPokok) + '</td></tr>' +
        (duaTarif
          ? '<tr><td>Upah Lembur <span class="muted">(' + ketLama + ': ' + __slipJam(jamLemburLama) + ' &times; ' + __slipFmtRp(rateLemburLama) + ')</span></td><td class="r">' + __slipFmtRp(jamLemburLama * rateLemburLama) + '</td></tr>' +
            '<tr><td>Upah Lembur <span class="muted">(' + ketBaru + ': ' + __slipJam(jamLemburBaru) + ' &times; ' + __slipFmtRp(rateLemburBaru) + ')</span></td><td class="r">' + __slipFmtRp(jamLemburBaru * rateLemburBaru) + '</td></tr>'
          : '<tr><td>Upah Lembur <span class="muted">(' + __slipJam(jamLembur) + ' &times; ' + __slipFmtRp(rateLemburSlip) + ')</span></td><td class="r">' + __slipFmtRp(r.upahLembur) + '</td></tr>')) +
    ((r.tunjangan && r.tunjangan > 0) ? '<tr><td>Tunjangan Jabatan <span class="muted">(tetap per bulan)</span></td><td class="r">' + __slipFmtRp(r.tunjangan) + '</td></tr>' : '') +
    ((r.bonus && r.bonus > 0) ? '<tr><td>Bonus</td><td class="r">+ ' + __slipFmtRp(r.bonus) + '</td></tr>' : '') +
    ((r.potongan && r.potongan > 0) ? '<tr><td>Potongan / Kasbon</td><td class="r">- ' + __slipFmtRp(r.potongan) + '</td></tr>' : '') +
    ((r.potBelanja && r.potBelanja > 0) ? '<tr><td>Potongan Belanja <span class="muted">(' + (r.belanjaNota || []).length + ' nota)</span></td><td class="r">- ' + __slipFmtRp(r.potBelanja) + '</td></tr>'
      + (r.belanjaNota || []).filter(function(x){ return x.jumlah; }).map(function(x){
          return '<tr><td style="padding-left:18px;font-size:11px;color:#666">' + __prEsc(__prTglPendek(x.tanggal) + (x.barang || x.code)) + '</td><td class="r" style="font-size:11px;color:#666">' + __slipFmtRp(x.jumlah) + '</td></tr>';
        }).join('') : '') +
    '<tr class="tot"><td>Total Diterima</td><td class="r">' + __slipFmtRp(r.totalBayar != null ? r.totalBayar : r.total) + '</td></tr>' +
    '</table>' +

    '<div class="foot">Slip ini dibuat otomatis dari sistem absensi GoodGems pada ' + new Date().toLocaleString('id-ID') + '. Perhitungan transparan berdasarkan catatan kehadiran. Bukan bukti pembayaran resmi.</div>' +
    '</div></body></html>';

  const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  const safeName = String(r.nama || 'karyawan').replace(/[^a-zA-Z0-9]+/g, '_');
  a.href = url;
  a.download = 'Slip_Gaji_' + safeName + '_' + periode.replace(/\s+/g, '_') + '.html';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

// Delegasi klik untuk tombol slip gaji.
document.addEventListener('click', function (e) {
  const b = e.target.closest && e.target.closest('.pr-slip-btn');
  if (b) {
    downloadSlipGaji(b.dataset.uid);
  }
});


// ===== Modal Profil Karyawan (read-only) =====
async function showProfilKaryawan(uid){
  try {
    const snap = await getDoc(doc(db,'karyawan',uid));
    if(!snap.exists()){ alert('Data karyawan tidak ditemukan'); return; }
    const d = snap.data();
    const esc = (v)=>{ if(v===undefined||v===null||v==='') return '-'; return String(v).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;'); };
    let tj = '-';
    if(d.tanggalJoin){ try { const t = d.tanggalJoin.toDate ? d.tanggalJoin.toDate() : new Date(d.tanggalJoin); tj = t.toLocaleDateString('id-ID',{day:'2-digit',month:'short',year:'numeric'}); } catch(e){} }
    const baseH = (d.baseHarian!==undefined && d.baseHarian!==null && d.baseHarian!=='') ? ('Rp '+Number(d.baseHarian).toLocaleString('id-ID')) : '-';
    const row = (label,val)=>'<div style="display:flex;justify-content:space-between;gap:12px;padding:6px 0;border-bottom:1px solid rgba(255,255,255,0.08);"><span style="color:#94a3b8;">'+label+'</span><span style="text-align:right;font-weight:600;">'+val+'</span></div>';
    const sec = (title)=>'<h4 style="margin:14px 0 4px;color:#e2e8f0;">'+title+'</h4>';
    let html = '';
    html += sec('Data Pribadi');
    html += row('Nama Lengkap', esc(d.full_name || d.nama));
    html += row('Nama Panggilan', esc(d.namaPanggilan || d.nama));
    html += row('No. HP', esc(d.phone));
    html += row('ID Karyawan', esc(d.idKaryawan||d.nik));
    html += row('Jabatan', esc(d.jabatan));
    html += row('Status', esc(d.statusKaryawan));
    html += row('Tanggal Join', tj);
    html += sec('Payroll');
    html += row('Base Harian', baseH);
    html += row('Jam Kerja / hari', esc(d.jamKerja));
    html += row('Multiplier Lembur', esc(d.multiplierLembur));
    html += sec('Rekening Bank');
    html += row('Nama Bank', esc(d.namaBank));
    html += row('Atas Nama', esc(d.atasNamaRek));
    html += row('Nomor Rekening', esc(d.nomorRekening));
    html += sec('Dokumen');
    html += row('Status Profil', d.profilLocked ? 'Terkunci (sudah diisi karyawan)' : 'Belum dikunci');
    if(d.ktpUrl){ html += '<div style="margin-top:8px;"><div style="color:#94a3b8;margin-bottom:4px;">Foto KTP</div><a href="'+d.ktpUrl+'" target="_blank" rel="noopener"><img src="'+d.ktpUrl+'" style="max-width:100%;border-radius:8px;"></a></div>'; }
    else { html += row('Foto KTP', 'Belum diupload'); }
    const body = document.getElementById('profilViewBody');
    if(body) body.innerHTML = html;
    const ttl = document.getElementById('pvTitle');
    if(ttl) ttl.textContent = 'Profil: ' + (d.full_name || d.nama || '-');
    const modal = document.getElementById('profilViewModal');
    if(modal) modal.classList.remove('hidden');
  } catch(e){ console.error('showProfilKaryawan', e); alert('Gagal memuat profil: ' + (e && e.message ? e.message : e)); }
}
(function(){
  var btn = document.getElementById('btnProfilViewClose');
  if(btn) btn.onclick = function(){ var m = document.getElementById('profilViewModal'); if(m) m.classList.add('hidden'); };
})();

/* ===== Kode Clock-out di sidebar owner (PR-CL55) =====
   Kode yang sama dengan yang tampil di halaman admin bertugas.
   Hanya dirender kalau yang login beneran owner (guard email). */
(function initSidebarKode(){
  const sb = document.getElementById('sidebar');
  if (!sb) return;
  const box = document.createElement('div');
  box.className = 'sb-kode';
  box.style.display = 'none';
  box.innerHTML = '<div class="sb-kode-lbl">KODE CLOCK-OUT</div>'
    + '<div id="sbKodeVal" class="sb-kode-val">----</div>'
    + '<div id="sbKodeTimer" class="sb-kode-timer">-</div>';
  sb.appendChild(box);
  const render = ()=>{
    const u = auth.currentUser;
    const isOwner = !!(u && u.email && OWNER_EMAILS.includes(u.email.toLowerCase()));
    box.style.display = isOwner ? '' : 'none';
    if (!isOwner) return;
    const v = document.getElementById('sbKodeVal'); if (v) v.textContent = kodeClockout(0);
    const sisa = KODE_SLOT_MS - (Date.now() % KODE_SLOT_MS);
    const t = document.getElementById('sbKodeTimer');
    if (t) t.textContent = 'ganti dalam ' + Math.floor(sisa/60000) + ':' + String(Math.floor((sisa%60000)/1000)).padStart(2,'0');
  };
  render();
  setInterval(render, 1000);
})();

// ===== Backfill nama existing -> panggilan lowercase (1 kata) + full_name, untuk sync WMS =====
// Hanya menyentuh field nama; data kehadiran (keyed by uid) tidak diubah. Konfirmasi per orang (klik Simpan).
(function(){
  const openBtn = document.getElementById('btnSyncNama');
  if (!openBtn) return;
  let modal = null;
  const escHtml = s => String(s==null?'':s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
  const escAttr = s => escHtml(s).replace(/"/g,'&quot;');

  function buildModal(){
    modal = document.createElement('div');
    modal.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,.6);display:none;align-items:center;justify-content:center;z-index:9999;padding:16px';
    modal.innerHTML =
      '<div style="background:var(--gg-surface,#262522);color:var(--gg-text,#f5f3ec);border:1px solid var(--gg-border,#403d37);border-radius:12px;max-width:840px;width:100%;max-height:88vh;overflow:auto;padding:18px">'
      + '<div style="display:flex;justify-content:space-between;align-items:center;gap:12px;margin-bottom:8px"><h3 style="margin:0">Sinkronkan Nama ke WMS</h3><button type="button" id="syncNamaClose" class="btn btn-secondary">Tutup</button></div>'
      + '<p class="muted" style="font-size:13px;margin:0 0 12px">Cek tiap baris. <b>Panggilan</b> = 1 kata huruf kecil (dibaca WMS). <b>Nama Lengkap</b> tampil di profil. Klik <b>Simpan</b> per orang. Data kehadiran tidak tersentuh.</p>'
      + '<div id="syncNamaWarn" style="color:#fca5a5;font-size:13px;margin-bottom:8px"></div>'
      + '<div id="syncNamaList"></div>'
      + '</div>';
    document.body.appendChild(modal);
    modal.addEventListener('click', e => { if (e.target === modal) modal.style.display = 'none'; });
    modal.querySelector('#syncNamaClose').onclick = () => { modal.style.display = 'none'; };
  }

  function checkDupes(){
    const seen = {}, dupes = new Set();
    modal.querySelectorAll('.syncRow').forEach(r => {
      const v = (r.querySelector('.sync-pg').value||'').trim().toLowerCase();
      if (!v) return;
      if (seen[v]) dupes.add(v); else seen[v] = true;
    });
    modal.querySelectorAll('.syncRow').forEach(r => {
      const inp = r.querySelector('.sync-pg');
      const v = (inp.value||'').trim().toLowerCase();
      inp.style.outline = (v && dupes.has(v)) ? '2px solid #ef4444' : '';
    });
    modal.querySelector('#syncNamaWarn').textContent = dupes.size
      ? ('Panggilan kembar: ' + Array.from(dupes).join(', ') + ' — bikin unik dulu sebelum simpan.') : '';
  }

  async function saveRow(btnEl){
    const row = btnEl.closest('.syncRow');
    const uid = row.dataset.uid;
    const full = (row.querySelector('.sync-full').value||'').trim();
    const pg = normalizePanggilan(row.querySelector('.sync-pg').value||'');
    if (!pg.ok){ alert(pg.error); return; }
    if (!full){ alert('Nama lengkap wajib diisi.'); return; }
    btnEl.disabled = true; btnEl.textContent = '...';
    try {
      if (await panggilanTaken(pg.value, uid)){ alert('Panggilan "' + pg.value + '" sudah dipakai karyawan lain.'); btnEl.disabled = false; btnEl.textContent = 'Simpan'; return; }
      await setDoc(doc(db,'karyawan',uid), { nama: pg.value, namaPanggilan: pg.value, full_name: full, updatedAt: serverTimestamp() }, { merge:true });
      btnEl.textContent = 'Tersimpan ✓'; btnEl.classList.remove('btn-primary'); btnEl.classList.add('btn-success');
      row.querySelector('.sync-cur').textContent = 'skrg: ' + pg.value;
    } catch(e){ alert('Gagal simpan: ' + (e && e.message ? e.message : e)); btnEl.disabled = false; btnEl.textContent = 'Simpan'; }
  }

  async function open(){
    if (!modal) buildModal();
    modal.style.display = 'flex';
    const list = modal.querySelector('#syncNamaList');
    list.innerHTML = '<p class="muted">Memuat...</p>';
    let rows = [];
    try {
      const snap = await getDocs(collection(db,'karyawan'));
      snap.forEach(d => rows.push(Object.assign({ id:d.id }, d.data()||{})));
    } catch(e){ list.innerHTML = '<p style="color:#fca5a5">Gagal memuat: ' + (e && e.message ? e.message : e) + '</p>'; return; }
    rows.sort((a,b)=>String(a.nama||'').localeCompare(String(b.nama||'')));
    list.innerHTML = rows.map(r => {
      const full = r.full_name || r.nama || '';
      const nrm = normalizePanggilan(r.namaPanggilan || '');
      const sugg = nrm.ok ? nrm.value : suggestPanggilan(full || r.nama || '');
      return '<div class="syncRow" data-uid="' + escAttr(r.id) + '" style="display:grid;grid-template-columns:1.2fr 1fr auto auto;gap:8px;align-items:center;padding:8px 0;border-bottom:1px solid var(--gg-border,#403d37)">'
        + '<input class="sync-full" type="text" value="' + escAttr(full) + '" placeholder="Nama lengkap" style="padding:6px 8px">'
        + '<input class="sync-pg" type="text" maxlength="20" value="' + escAttr(sugg) + '" placeholder="panggilan" style="padding:6px 8px">'
        + '<span class="sync-cur muted" style="font-size:12px;white-space:nowrap">skrg: ' + escHtml(r.nama||'-') + '</span>'
        + '<button type="button" class="btn btn-sm btn-primary sync-save">Simpan</button>'
        + '</div>';
    }).join('') || '<p class="muted">Belum ada karyawan.</p>';
    checkDupes();
    list.querySelectorAll('.sync-pg').forEach(inp => inp.addEventListener('input', () => {
      const cleaned = (inp.value||'').toLowerCase().replace(/[^a-z0-9]/g,'');
      if (cleaned !== inp.value) inp.value = cleaned;
      checkDupes();
    }));
    list.querySelectorAll('.sync-save').forEach(b => b.onclick = () => saveRow(b));
  }

  openBtn.onclick = open;
})();
