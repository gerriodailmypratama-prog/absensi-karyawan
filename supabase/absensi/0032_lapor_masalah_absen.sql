-- PR-CL153: Lapor Masalah Absen (gantinya grup WhatsApp "Absen Problem").
-- Owner, 29 Des 2026: staff yang kelupaan "bisa nge-report secara direct di aplikasi absensi aja ...
-- detailnya apa, masalahnya apa, jamnya apa", bot nyaring, dan "dengan ACC gua ... bisa langsung
-- dipasang perbaikannya".
--   * Karyawan lapor: tanggal kerja, jenis (lupa Clock In / Clock Out / Selesai Istirahat, lembur
--     belum kecatat, lainnya), jam yang bener, catatan. Statusnya kelihatan di dia.
--   * Tiap laporan dihitungin USULAN KOREKSI dari data absen hari itu (_lapor_usulan): jam yang
--     digeser / baris yang ditambah / menit lembur. Usulan dihitung ulang tiap dibuka, jadi selalu
--     ngikutin data terakhir.
--   * Koreksi BARU DITERAPKAN pas owner ACC (lapor_putus). Nyangkut gaji & lembur, jadi cuma owner;
--     Lead / SPV gak bisa. Nilai asli, siapa yang ACC dan kapan disimpan di laporan (koreksi,
--     riwayat) dan di baris absennya (ekstra.koreksi_lapor). Sidik usulan dicek: kalau data berubah
--     di antara "dilihat" dan "ACC", ACC-nya ditolak dan owner disuruh cek ulang.
--   * Tombol lapor buat tim MATI dulu (setelan lapor_masalah_tim). Sebelum dibuka cuma owner yang
--     bisa ngisi (buat nyoba, atau atas nama karyawan). Yang ngebuka owner sendiri (lapor_buka_tim).
--   * Sesi Claude baca lewat view v_lapor_masalah_bot (cuma postgres / service role).
--
-- Additive: 2 tabel baru (RLS nyala TANPA policy, semua lewat fungsi) + fungsi + 1 view.
-- Gak ada tabel, kolom, fungsi, atau policy lama yang diubah.
-- Balikin: revert PR aplikasinya. Tabel & fungsi boleh ditinggal (gak dipanggil siapa pun).
set lock_timeout = '5s';
set statement_timeout = '60s';

-- ------------------------------------------------------------------ tabel
create table if not exists absensi.setelan (
  kunci       text primary key,
  nilai       jsonb not null,
  diubah_oleh uuid references absensi.karyawan(id),
  updated_at  timestamptz not null default now()
);
comment on table absensi.setelan is 'PR-CL153: saklar kecil aplikasi absensi (kunci -> nilai). Dibaca / ditulis cuma lewat fungsi.';
alter table absensi.setelan enable row level security;
revoke all on absensi.setelan from anon, authenticated, public;
grant all on absensi.setelan to service_role;

create table if not exists absensi.lapor_masalah (
  id            uuid primary key default gen_random_uuid(),
  karyawan_id   uuid not null references absensi.karyawan(id),   -- absen siapa yang dilaporin
  tanggal       date not null,                                   -- tanggal kerja (hari mulai 04.00 WIB)
  jenis         text not null,
  jam           time,                                            -- jam yang bener menurut pelapor
  catatan       text,
  status        text not null default 'menunggu',
  cara          text,                                            -- 'koreksi' (usulan diterapkan) | 'manual' (ditandai beres, data gak diubah)
  ringkas       text,                                            -- kalimat koreksi yang diterapkan, buat ditampilin
  koreksi       jsonb,                                           -- yang beneran diubah pas ACC, lengkap dengan nilai aslinya
  dilapor_oleh  uuid references absensi.karyawan(id),            -- yang ngisi (orangnya sendiri, atau owner atas nama dia)
  diputus_oleh  uuid references absensi.karyawan(id),
  diputus_at    timestamptz,
  catatan_putus text,
  riwayat       jsonb not null default '[]'::jsonb,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'lapor_masalah_status_cek') then
    alter table absensi.lapor_masalah add constraint lapor_masalah_status_cek
      check (status in ('menunggu', 'disetujui', 'ditolak', 'dibatalkan'));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'lapor_masalah_jenis_cek') then
    alter table absensi.lapor_masalah add constraint lapor_masalah_jenis_cek
      check (jenis in ('lupa_clock_in', 'lupa_clock_out', 'lupa_selesai_istirahat', 'lembur', 'lainnya'));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'lapor_masalah_cara_cek') then
    alter table absensi.lapor_masalah add constraint lapor_masalah_cara_cek
      check (cara is null or cara in ('koreksi', 'manual'));
  end if;
end $$;
create unique index if not exists lapor_masalah_satu_aktif_idx
  on absensi.lapor_masalah (karyawan_id, tanggal, jenis) where status = 'menunggu';
create index if not exists lapor_masalah_menunggu_idx on absensi.lapor_masalah (created_at) where status = 'menunggu';
create index if not exists lapor_masalah_karyawan_idx on absensi.lapor_masalah (karyawan_id, created_at desc);
comment on table absensi.lapor_masalah is 'PR-CL153: laporan masalah absen dari karyawan. Koreksi ke absensi.absensi cuma diterapkan lewat lapor_putus (owner) / lapor_putus_agent.';

drop trigger if exists trg_lapor_masalah_updated_at on absensi.lapor_masalah;
create trigger trg_lapor_masalah_updated_at before update on absensi.lapor_masalah
  for each row execute function absensi.set_updated_at();

alter table absensi.lapor_masalah enable row level security;
revoke all on absensi.lapor_masalah from anon, authenticated, public;
grant all on absensi.lapor_masalah to service_role;

-- ------------------------------------------------------------------ bantu
create or replace function absensi._lapor_jam(p_ts timestamptz)
returns text language sql stable set search_path = absensi, pg_catalog as $$
  select to_char(p_ts at time zone coalesce((select k.zona_waktu from absensi.rekap_konfig k where k.satu_baris), 'Asia/Jakarta'), 'HH24.MI')
$$;

create or replace function absensi.lapor_dibuka()
returns boolean language sql stable security definer set search_path = absensi, pg_catalog as $$
  select coalesce((select s.nilai = 'true'::jsonb from absensi.setelan s where s.kunci = 'lapor_masalah_tim'), false)
$$;

-- ------------------------------------------------------------------ usulan koreksi
-- Dihitung dari data absen saat ini. Gak nulis apa-apa. p_jam = jam pengganti dari owner (opsional).
-- Hasil: { bisa, alasan, ringkas, aksi: [...], hari: [...], peringatan: [...], jam_dipakai, sidik }
--   aksi 'ubah'   : { absen_id, tipe, dari, ke }     geser jam baris yang ada
--   aksi 'tambah' : { tipe, ke }                     baris baru
--   aksi 'lembur' : { absen_id, dari, ke }           menit lembur manual (lembur_override_menit)
create or replace function absensi._lapor_usulan(p_id uuid, p_jam time default null)
returns jsonb language plpgsql stable security definer set search_path = absensi, pg_catalog as $$
declare
  r          absensi.lapor_masalah%rowtype;
  v_zona     text;
  v_jam0     integer;
  v_d0       timestamptz;
  v_d1       timestamptz;
  v_jam      time;
  v_ts       timestamptz;
  v_target   timestamptz;
  v_ci       absensi.absensi%rowtype;
  v_ev       absensi.absensi%rowtype;
  v_bi       absensi.absensi%rowtype;
  v_ada      boolean;
  v_akhir    timestamptz;
  v_prev     timestamptz;
  v_next     timestamptz;
  v_mulai    timestamptz;
  v_ist      numeric := 0;
  v_jeda     numeric := 0;
  v_b        timestamptz;
  v_p        timestamptz;
  v_menit    integer;
  v_lama     integer;
  v_jk       integer;
  v_pa       date;
  v_ovr_id   uuid;
  v_ovr      integer;
  v_aksi     jsonb := '[]'::jsonb;
  v_alasan   text;
  v_ringkas  text;
  v_ingat    jsonb := '[]'::jsonb;
  v_hari     jsonb;
  e          record;
begin
  select * into r from absensi.lapor_masalah where id = p_id;
  if not found then return null; end if;
  select k.zona_waktu, k.jam_mulai_hari into v_zona, v_jam0 from absensi.rekap_konfig k where k.satu_baris;
  v_zona := coalesce(v_zona, 'Asia/Jakarta');
  v_jam0 := coalesce(v_jam0, 4);
  v_d0 := (r.tanggal + make_time(v_jam0, 0, 0)) at time zone v_zona;
  v_d1 := v_d0 + interval '1 day';
  v_jam := coalesce(p_jam, r.jam);
  if v_jam is not null then
    -- jam sebelum 04.00 = lewat tengah malam, masih hari kerja yang sama
    v_ts := ((r.tanggal + case when v_jam < make_time(v_jam0, 0, 0) then 1 else 0 end) + v_jam) at time zone v_zona;
  end if;
  select k.jam_kerja, k.pa_mulai into v_jk, v_pa from absensi.karyawan k where k.id = r.karyawan_id;
  v_jk := coalesce(v_jk, 9);

  select coalesce(jsonb_agg(jsonb_build_object(
           'id', a.id, 'tipe', a.tipe, 'ts', a.ts, 'jam', absensi._lapor_jam(a.ts),
           'manual', a.edit_manual, 'otomatis', a.otomatis, 'lembur_manual', a.lembur_override_menit)
           order by a.ts, a.id), '[]'::jsonb)
    into v_hari
    from absensi.absensi a
   where a.karyawan_id = r.karyawan_id and a.ts >= v_d0 and a.ts < v_d1;

  if r.jenis = 'lainnya' then
    v_alasan := 'Laporan lain-lain gak punya koreksi otomatis. Kalau perlu, benerin manual di Kehadiran lalu tandai beres.';

  elsif r.jenis <> 'lupa_selesai_istirahat' and v_ts is null then
    v_alasan := 'Jamnya belum diisi.';

  elsif v_ts is not null and v_ts > now() then
    v_alasan := 'Jam yang dilapor (' || absensi._lapor_jam(v_ts) || ') belum lewat.';

  -- ---------------------------------------------------------------- lupa / telat Clock In
  elsif r.jenis = 'lupa_clock_in' then
    select * into v_ci from absensi.absensi a
     where a.karyawan_id = r.karyawan_id and a.tipe = 'clock_in' and a.ts >= v_d0 and a.ts < v_d1
     order by a.ts, a.id limit 1;
    v_ada := found;
    if not v_ada then
      select min(a.ts) into v_next from absensi.absensi a
       where a.karyawan_id = r.karyawan_id and a.ts >= v_d0 and a.ts < v_d1;
      select max(a.ts) into v_prev from absensi.absensi a
       where a.karyawan_id = r.karyawan_id and a.ts < v_d0 and a.ts > v_d0 - interval '20 hours';
      if v_next is not null and v_ts >= v_next then
        v_alasan := 'Jam masuk yang dilapor (' || absensi._lapor_jam(v_ts) || ') lebih lambat dari catatan pertama hari itu (' || absensi._lapor_jam(v_next) || ').';
      elsif v_prev is not null and v_ts <= v_prev then
        v_alasan := 'Jam masuk yang dilapor nabrak catatan absen sebelumnya (' || absensi._lapor_jam(v_prev) || ').';
      else
        v_aksi := v_aksi || jsonb_build_object('aksi', 'tambah', 'tipe', 'clock_in', 'ke', v_ts);
        v_ringkas := 'Tambah Clock In jam ' || absensi._lapor_jam(v_ts) || ' (hari itu belum ada Clock In).';
      end if;
    else
      select min(a.ts) into v_next from absensi.absensi a
       where a.karyawan_id = r.karyawan_id and a.ts > v_ci.ts and a.ts < v_ci.ts + interval '20 hours';
      select max(a.ts) into v_prev from absensi.absensi a
       where a.karyawan_id = r.karyawan_id and a.ts < v_ci.ts and a.ts > v_ci.ts - interval '20 hours';
      if abs(extract(epoch from (v_ts - v_ci.ts))) < 60 then
        v_alasan := 'Clock In hari itu udah jam ' || absensi._lapor_jam(v_ci.ts) || ', gak ada yang perlu diubah.';
      elsif v_next is not null and v_ts >= v_next then
        v_alasan := 'Jam masuk yang dilapor (' || absensi._lapor_jam(v_ts) || ') lebih lambat dari catatan berikutnya (' || absensi._lapor_jam(v_next) || ').';
      elsif v_prev is not null and v_ts <= v_prev then
        v_alasan := 'Jam masuk yang dilapor nabrak catatan absen sebelumnya (' || absensi._lapor_jam(v_prev) || ').';
      else
        v_aksi := v_aksi || jsonb_build_object('aksi', 'ubah', 'absen_id', v_ci.id, 'tipe', 'clock_in', 'dari', v_ci.ts, 'ke', v_ts);
        v_ringkas := 'Clock In digeser dari ' || absensi._lapor_jam(v_ci.ts) || ' ke ' || absensi._lapor_jam(v_ts) || '.';
      end if;
    end if;

  -- ---------------------------------------------------------------- lupa / salah Clock Out
  elsif r.jenis = 'lupa_clock_out' then
    select * into v_ci from absensi.absensi a
     where a.karyawan_id = r.karyawan_id and a.tipe = 'clock_in' and a.ts >= v_d0 and a.ts < v_d1 and a.ts < v_ts
     order by a.ts desc, a.id desc limit 1;
    if not found then
      v_alasan := 'Gak ada Clock In sebelum jam ' || absensi._lapor_jam(v_ts) || ' di tanggal itu. Kalau Clock In-nya juga kelupaan, itu dilaporin dulu.';
    else
      select least(coalesce(min(a.ts), 'infinity'::timestamptz), v_ci.ts + interval '20 hours') into v_akhir
        from absensi.absensi a
       where a.karyawan_id = r.karyawan_id and a.tipe = 'clock_in' and a.ts > v_ci.ts;
      select * into v_ev from absensi.absensi a
       where a.karyawan_id = r.karyawan_id and a.tipe in ('clock_out', 'overtime_out') and a.ts > v_ci.ts and a.ts < v_akhir
       order by a.ts desc, a.id desc limit 1;
      v_ada := found;
      if v_ts >= v_akhir then
        v_alasan := 'Jam pulang yang dilapor kejauhan dari jam masuknya (' || absensi._lapor_jam(v_ci.ts) || ').';
      elsif v_ada then
        select max(a.ts) into v_prev from absensi.absensi a
         where a.karyawan_id = r.karyawan_id and a.ts >= v_ci.ts and a.ts < v_ev.ts;
        if abs(extract(epoch from (v_ts - v_ev.ts))) < 60 then
          v_alasan := 'Jam pulang hari itu udah ' || absensi._lapor_jam(v_ev.ts) || ', gak ada yang perlu diubah.';
        elsif v_ts <= v_prev then
          v_alasan := 'Jam pulang yang dilapor (' || absensi._lapor_jam(v_ts) || ') lebih awal dari catatan sebelumnya (' || absensi._lapor_jam(v_prev) || ').';
        else
          v_aksi := v_aksi || jsonb_build_object('aksi', 'ubah', 'absen_id', v_ev.id, 'tipe', v_ev.tipe, 'dari', v_ev.ts, 'ke', v_ts);
          v_ringkas := case when v_ev.tipe = 'overtime_out' then 'Selesai Lembur' else 'Clock Out' end
                    || ' digeser dari ' || absensi._lapor_jam(v_ev.ts) || ' ke ' || absensi._lapor_jam(v_ts) || '.';
        end if;
      else
        select max(a.ts) into v_prev from absensi.absensi a
         where a.karyawan_id = r.karyawan_id and a.ts >= v_ci.ts and a.ts < v_akhir;
        if v_ts <= v_prev then
          v_alasan := 'Jam pulang yang dilapor (' || absensi._lapor_jam(v_ts) || ') lebih awal dari catatan terakhir hari itu (' || absensi._lapor_jam(v_prev) || ').';
        else
          v_aksi := v_aksi || jsonb_build_object('aksi', 'tambah', 'tipe', 'clock_out', 'ke', v_ts);
          v_ringkas := 'Tambah Clock Out jam ' || absensi._lapor_jam(v_ts) || ' (masuknya ' || absensi._lapor_jam(v_ci.ts) || ', belum ada Clock Out).';
        end if;
      end if;
    end if;

  -- ---------------------------------------------------------------- lupa Selesai Istirahat
  elsif r.jenis = 'lupa_selesai_istirahat' then
    select * into v_bi from absensi.absensi a
     where a.karyawan_id = r.karyawan_id and a.tipe = 'break_in' and a.ts >= v_d0 and a.ts < v_d1
       and (v_ts is null or a.ts < v_ts)
     order by a.ts desc, a.id desc limit 1;
    if not found then
      v_alasan := 'Gak ada catatan mulai istirahat' || case when v_ts is not null then ' sebelum jam ' || absensi._lapor_jam(v_ts) else '' end || ' di tanggal itu.';
    else
      v_target := coalesce(v_ts, v_bi.ts + interval '60 minutes');   -- jam kosong = istirahatnya 1 jam
      select min(a.ts) into v_next from absensi.absensi a
       where a.karyawan_id = r.karyawan_id and a.tipe = 'break_in' and a.ts > v_bi.ts;
      select * into v_ev from absensi.absensi a
       where a.karyawan_id = r.karyawan_id and a.tipe = 'break_out' and a.ts > v_bi.ts
         and a.ts < coalesce(v_next, 'infinity'::timestamptz) and a.ts < v_bi.ts + interval '20 hours'
       order by a.ts, a.id limit 1;
      v_ada := found;
      v_lama := round(extract(epoch from (v_target - v_bi.ts)) / 60.0);
      if v_target > now() then
        v_alasan := 'Jam selesai istirahatnya (' || absensi._lapor_jam(v_target) || ') belum lewat.';
      elsif v_ada then
        select min(a.ts) into v_next from absensi.absensi a
         where a.karyawan_id = r.karyawan_id and a.ts > v_ev.ts and a.ts < v_bi.ts + interval '20 hours';
        if abs(extract(epoch from (v_target - v_ev.ts))) < 60 then
          v_alasan := 'Selesai istirahat hari itu udah jam ' || absensi._lapor_jam(v_ev.ts) || ', gak ada yang perlu diubah.';
        elsif v_next is not null and v_target >= v_next then
          v_alasan := 'Jam selesai istirahat yang diusulin (' || absensi._lapor_jam(v_target) || ') nabrak catatan berikutnya (' || absensi._lapor_jam(v_next) || ').';
        else
          v_aksi := v_aksi || jsonb_build_object('aksi', 'ubah', 'absen_id', v_ev.id, 'tipe', 'break_out', 'dari', v_ev.ts, 'ke', v_target);
          v_ringkas := 'Selesai Istirahat digeser dari ' || absensi._lapor_jam(v_ev.ts) || ' ke ' || absensi._lapor_jam(v_target)
                    || ', jadi istirahatnya ' || v_lama || ' menit (tercatat '
                    || round(extract(epoch from (v_ev.ts - v_bi.ts)) / 60.0) || ' menit, mulai ' || absensi._lapor_jam(v_bi.ts) || ').';
        end if;
      else
        select min(a.ts) into v_next from absensi.absensi a
         where a.karyawan_id = r.karyawan_id and a.ts > v_bi.ts and a.ts < v_bi.ts + interval '20 hours';
        if v_next is not null and v_target >= v_next then
          v_alasan := 'Jam selesai istirahat yang diusulin (' || absensi._lapor_jam(v_target) || ') nabrak catatan berikutnya (' || absensi._lapor_jam(v_next) || ').';
        else
          v_aksi := v_aksi || jsonb_build_object('aksi', 'tambah', 'tipe', 'break_out', 'ke', v_target);
          v_ringkas := 'Tambah Selesai Istirahat jam ' || absensi._lapor_jam(v_target) || ', jadi istirahatnya ' || v_lama
                    || ' menit (mulai ' || absensi._lapor_jam(v_bi.ts) || ', belum ada tap selesai).';
        end if;
      end if;
    end if;

  -- ---------------------------------------------------------------- lembur belum kecatat
  elsif r.jenis = 'lembur' then
    select * into v_ci from absensi.absensi a
     where a.karyawan_id = r.karyawan_id and a.tipe = 'clock_in' and a.ts >= v_d0 and a.ts < v_d1 and a.ts < v_ts
     order by a.ts desc, a.id desc limit 1;
    v_ada := found;
    if v_pa is not null and v_pa <= r.tanggal then
      v_alasan := 'Orang ini mode PA: dibayar per hari hadir, gak ada hitungan lembur.';
    elsif not v_ada then
      v_alasan := 'Gak ada Clock In sebelum jam ' || absensi._lapor_jam(v_ts) || ' di tanggal itu. Kalau Clock In-nya kelupaan, itu dilaporin dulu.';
    else
      select least(coalesce(min(a.ts), 'infinity'::timestamptz), v_ci.ts + interval '20 hours') into v_akhir
        from absensi.absensi a
       where a.karyawan_id = r.karyawan_id and a.tipe = 'clock_in' and a.ts > v_ci.ts;
      -- istirahat & jeda di dalam [masuk, jam lembur selesai], sama dengan hitungan "Boleh pulang jam" di aplikasi
      for e in select a.tipe::text as t, a.ts from absensi.absensi a
                where a.karyawan_id = r.karyawan_id and a.ts >= v_ci.ts and a.ts <= v_ts
                  and a.tipe in ('break_in', 'break_out', 'pause_in', 'pause_out')
                order by a.ts, a.id loop
        if e.t = 'break_in' then v_b := e.ts;
        elsif e.t = 'break_out' and v_b is not null then v_ist := v_ist + extract(epoch from (e.ts - v_b)); v_b := null;
        elsif e.t = 'pause_in' then v_p := e.ts;
        elsif e.t = 'pause_out' and v_p is not null then v_jeda := v_jeda + extract(epoch from (e.ts - v_p)); v_p := null;
        end if;
      end loop;
      -- jam pulang normal = masuk + (jam kerja - 1) + istirahat (minimal 60 menit) + jeda
      v_mulai := v_ci.ts + make_interval(hours => greatest(0, v_jk - 1))
               + make_interval(secs => (greatest(v_ist, 3600) + v_jeda)::double precision);
      v_menit := floor(extract(epoch from (v_ts - v_mulai)) / 60.0);
      -- lembur manual hari itu bisa nempel di baris mana pun (payroll baca dari baris mana aja)
      select a.id, a.lembur_override_menit into v_ovr_id, v_ovr from absensi.absensi a
       where a.karyawan_id = r.karyawan_id and a.ts >= v_d0 and a.ts < v_d1 and a.lembur_override_menit is not null
       order by a.ts, a.id limit 1;
      if v_ts >= v_akhir then
        v_alasan := 'Jam selesai lembur yang dilapor kejauhan dari jam masuknya (' || absensi._lapor_jam(v_ci.ts) || ').';
      elsif v_menit <= 0 then
        v_alasan := 'Jam ' || absensi._lapor_jam(v_ts) || ' belum lewat jam pulang normalnya (' || absensi._lapor_jam(v_mulai) || '), jadi belum ada lembur.';
      elsif v_menit > 600 then
        v_alasan := 'Lemburnya kehitung lebih dari 10 jam, kemungkinan jam masuk / pulangnya yang salah. Cek dulu.';
      elsif v_ovr is not distinct from v_menit then
        v_alasan := 'Lembur hari itu udah dicatat ' || v_menit || ' menit, gak ada yang perlu diubah.';
      else
        v_aksi := v_aksi || jsonb_build_object('aksi', 'lembur', 'absen_id', coalesce(v_ovr_id, v_ci.id), 'dari', v_ovr, 'ke', v_menit);
        v_ringkas := 'Lembur dicatat ' || case when v_menit >= 60 then (v_menit / 60) || ' jam ' else '' end || (v_menit % 60) || ' menit ('
                  || absensi._lapor_jam(v_mulai) || ' sampai ' || absensi._lapor_jam(v_ts) || ').'
                  || case when v_ovr is not null then ' Sebelumnya diisi manual ' || v_ovr || ' menit.' else '' end;
        select * into v_ev from absensi.absensi a
         where a.karyawan_id = r.karyawan_id and a.tipe in ('clock_out', 'overtime_out') and a.ts > v_ci.ts and a.ts < v_akhir
         order by a.ts desc, a.id desc limit 1;
        if not found then
          select max(a.ts) into v_prev from absensi.absensi a
           where a.karyawan_id = r.karyawan_id and a.ts >= v_ci.ts and a.ts < v_akhir;
          if v_ts > v_prev then
            v_aksi := v_aksi || jsonb_build_object('aksi', 'tambah', 'tipe', 'clock_out', 'ke', v_ts);
            v_ringkas := v_ringkas || ' Clock Out ditambah jam ' || absensi._lapor_jam(v_ts) || ' (belum ada).';
          end if;
        elsif abs(extract(epoch from (v_ev.ts - v_ts))) > 600 then
          v_ingat := v_ingat || to_jsonb('Jam pulang yang tercatat ' || absensi._lapor_jam(v_ev.ts) || ', beda sama jam lembur yang dilapor.');
        end if;
        if exists (select 1 from absensi.absensi a where a.karyawan_id = r.karyawan_id and a.tipe = 'overtime_in'
                    and a.ts > v_ci.ts and a.ts < v_akhir) then
          v_ingat := v_ingat || to_jsonb('Hari itu udah ada lembur lewat tombol Mulai Lembur. Kalau di-ACC, yang dibayar angka di atas, bukan ditambahin.'::text);
        end if;
      end if;
    end if;
  end if;

  if exists (select 1 from absensi.payroll_status p
              where p.karyawan_id = r.karyawan_id and p.periode = absensi.fn_periode_tanggal(r.tanggal) and p.status = 'dibayar') then
    v_ingat := v_ingat || to_jsonb('Gaji periode ' || absensi.fn_periode_tanggal(r.tanggal) || ' orang ini udah ditandai dibayar. Koreksi gak ngubah yang udah ditransfer.');
  end if;

  return jsonb_build_object(
    'bisa', v_alasan is null and jsonb_array_length(v_aksi) > 0,
    'alasan', v_alasan,
    'ringkas', v_ringkas,
    'aksi', v_aksi,
    'hari', v_hari,
    'peringatan', v_ingat,
    'jam_dipakai', to_char(v_jam, 'HH24:MI'),
    'sidik', md5(v_aksi::text));
end $$;

-- ------------------------------------------------------------------ putusan (inti)
-- p_aksi: 'acc' (terapkan usulan) | 'manual' (tandai beres, data gak diubah) | 'tolak'.
-- p_oleh = karyawan owner yang mutusin (null kalau lewat agent). Cuma dipanggil dari dua fungsi di bawah.
create or replace function absensi._lapor_terapkan(p_id uuid, p_aksi text, p_catatan text, p_sidik text,
                                                   p_jam time, p_oleh uuid, p_lewat text)
returns jsonb language plpgsql security definer set search_path = absensi, pg_catalog as $$
declare
  r        absensi.lapor_masalah%rowtype;
  u        jsonb;
  a        jsonb;
  v_jadi   jsonb := '[]'::jsonb;
  v_baru   uuid;
  v_cat    text := nullif(left(btrim(coalesce(p_catatan, '')), 300), '');
  v_status text;
  v_cara   text;
  v_ring   text;
  v_jejak  jsonb;
begin
  select * into r from absensi.lapor_masalah where id = p_id for update;
  if not found then raise exception 'Laporan tidak ditemukan.'; end if;
  if r.status <> 'menunggu' then raise exception 'Laporan ini sudah diputus atau dibatalin.'; end if;
  v_jejak := jsonb_build_object('lapor_id', p_id, 'oleh', p_oleh, 'lewat', p_lewat, 'at', now());

  if p_aksi = 'tolak' then
    v_status := 'ditolak';
  elsif p_aksi = 'manual' then
    v_status := 'disetujui'; v_cara := 'manual';
    v_ring := 'Ditandai beres tanpa koreksi otomatis.';
  elsif p_aksi = 'acc' then
    u := absensi._lapor_usulan(p_id, p_jam);
    if not coalesce((u ->> 'bisa')::boolean, false) then
      raise exception 'Laporan ini gak punya usulan koreksi otomatis: %', coalesce(u ->> 'alasan', '-');
    end if;
    if p_sidik is null or p_sidik <> (u ->> 'sidik') then
      raise exception 'Data absennya berubah sejak usulan ditampilin. Muat ulang dulu, lalu cek lagi usulannya.';
    end if;
    for a in select * from jsonb_array_elements(u -> 'aksi') loop
      if a ->> 'aksi' = 'ubah' then
        update absensi.absensi t
           set ts = (a ->> 'ke')::timestamptz, edit_manual = true, diedit_at = now(),
               ekstra = t.ekstra || jsonb_build_object('koreksi_lapor',
                          coalesce(t.ekstra -> 'koreksi_lapor', '[]'::jsonb) || (v_jejak || jsonb_build_object('ts_asli', a -> 'dari')))
         where t.id = (a ->> 'absen_id')::uuid and t.ts = (a ->> 'dari')::timestamptz;
        if not found then raise exception 'Catatan absennya berubah barusan. Muat ulang, lalu cek lagi.'; end if;
      elsif a ->> 'aksi' = 'tambah' then
        insert into absensi.absensi (karyawan_id, cabang_id, tipe, ts, edit_manual, diedit_at, dibuat_oleh, catatan, ekstra)
        values (r.karyawan_id, (select k.cabang_id from absensi.karyawan k where k.id = r.karyawan_id),
                (a ->> 'tipe')::absensi.tipe_absen, (a ->> 'ke')::timestamptz, true, now(), p_oleh,
                'Koreksi dari laporan masalah absen',
                jsonb_build_object('koreksi_lapor', jsonb_build_array(v_jejak || jsonb_build_object('baris_baru', true))))
        returning id into v_baru;
        a := a || jsonb_build_object('absen_id', v_baru);
      elsif a ->> 'aksi' = 'lembur' then
        update absensi.absensi t
           set lembur_override_menit = (a ->> 'ke')::integer, edit_manual = true, diedit_at = now(),
               ekstra = t.ekstra || jsonb_build_object('koreksi_lapor',
                          coalesce(t.ekstra -> 'koreksi_lapor', '[]'::jsonb) || (v_jejak || jsonb_build_object('lembur_asli', a -> 'dari')))
         where t.id = (a ->> 'absen_id')::uuid
           and t.lembur_override_menit is not distinct from (a ->> 'dari')::integer;
        if not found then raise exception 'Catatan absennya berubah barusan. Muat ulang, lalu cek lagi.'; end if;
      else
        raise exception 'Aksi koreksi tidak dikenal: %', a ->> 'aksi';
      end if;
      v_jadi := v_jadi || a;
    end loop;
    v_status := 'disetujui'; v_cara := 'koreksi';
    v_ring := u ->> 'ringkas';
  else
    raise exception 'Pilihan tidak dikenal.';
  end if;

  update absensi.lapor_masalah
     set status = v_status, cara = v_cara, ringkas = v_ring,
         koreksi = case when v_cara = 'koreksi' then v_jadi else null end,
         diputus_oleh = p_oleh, diputus_at = now(), catatan_putus = v_cat,
         riwayat = riwayat || jsonb_build_array(jsonb_build_object(
                     'aksi', case when v_cara = 'manual' then 'beres_manual' else v_status end,
                     'oleh', p_oleh, 'lewat', p_lewat, 'at', now(), 'catatan', v_cat,
                     'jam_dipakai', case when p_aksi = 'acc' then u ->> 'jam_dipakai' end))
   where id = p_id;
  return jsonb_build_object('status', v_status, 'cara', v_cara, 'ringkas', v_ring, 'koreksi', v_jadi);
end $$;

-- ------------------------------------------------------------------ karyawan
create or replace function absensi.lapor_info()
returns jsonb language plpgsql stable security definer set search_path = absensi, pg_catalog as $$
declare
  v_saya  uuid := absensi.karyawan_saya();
  v_owner boolean := absensi.is_owner();
  v_buka  boolean := absensi.lapor_dibuka();
begin
  return jsonb_build_object(
    'owner', v_owner,
    'dibuka', v_buka,
    'boleh', v_saya is not null and (v_owner or v_buka),
    'hari', absensi.tanggal_kerja_kini(),
    'karyawan', case when v_owner then
        (select coalesce(jsonb_agg(jsonb_build_object('id', k.id, 'nama', k.nama) order by lower(k.nama)), '[]'::jsonb)
           from absensi.karyawan k where not k.nonaktif and k.peran <> 'owner')
      else '[]'::jsonb end);
end $$;

-- p_karyawan diisi cuma kalau owner ngisi atas nama orang lain.
create or replace function absensi.lapor_ajukan(p_tanggal date, p_jenis text, p_jam time default null,
                                                p_catatan text default null, p_karyawan uuid default null)
returns uuid language plpgsql security definer set search_path = absensi, pg_catalog as $$
declare
  v_saya   uuid := absensi.karyawan_saya();
  v_owner  boolean := absensi.is_owner();
  v_target uuid;
  v_hari   date := absensi.tanggal_kerja_kini();
  v_cat    text := nullif(left(btrim(coalesce(p_catatan, '')), 300), '');
  v_id     uuid;
begin
  if v_saya is null then raise exception 'Akun kamu belum terhubung ke data karyawan.'; end if;
  v_target := coalesce(p_karyawan, v_saya);
  if v_target <> v_saya and not v_owner then
    raise exception 'Cuma owner yang bisa ngisi laporan atas nama orang lain.';
  end if;
  if not v_owner and not absensi.lapor_dibuka() then
    raise exception 'Lapor masalah absen belum dibuka.';
  end if;
  if not exists (select 1 from absensi.karyawan k where k.id = v_target and not k.nonaktif) then
    raise exception 'Akun karyawannya tidak aktif.';
  end if;
  if p_tanggal is null or p_tanggal > v_hari or p_tanggal < v_hari - 35 then
    raise exception 'Tanggalnya cuma bisa hari ini sampai 35 hari ke belakang.';
  end if;
  if p_jenis is null or p_jenis not in ('lupa_clock_in', 'lupa_clock_out', 'lupa_selesai_istirahat', 'lembur', 'lainnya') then
    raise exception 'Jenis masalah tidak dikenal.';
  end if;
  if p_jenis in ('lupa_clock_in', 'lupa_clock_out', 'lembur') and p_jam is null then
    raise exception 'Jamnya wajib diisi.';
  end if;
  if p_jenis = 'lainnya' and v_cat is null then
    raise exception 'Ceritain masalahnya di catatan.';
  end if;
  if exists (select 1 from absensi.lapor_masalah l
              where l.karyawan_id = v_target and l.tanggal = p_tanggal and l.jenis = p_jenis and l.status = 'menunggu') then
    raise exception 'Laporan yang sama buat tanggal itu masih nunggu ACC.';
  end if;
  if (select count(*) from absensi.lapor_masalah l where l.karyawan_id = v_target and l.status = 'menunggu') >= 10 then
    raise exception 'Masih ada 10 laporan yang nunggu ACC. Tunggu diputus dulu ya.';
  end if;
  insert into absensi.lapor_masalah (karyawan_id, tanggal, jenis, jam, catatan, dilapor_oleh, riwayat)
  values (v_target, p_tanggal, p_jenis, date_trunc('minute', p_jam::interval)::time, v_cat, v_saya,
          jsonb_build_array(jsonb_build_object('aksi', 'lapor', 'oleh', v_saya, 'at', now())))
  returning id into v_id;
  return v_id;
end $$;

-- Batalin laporan yang masih nunggu: punya sendiri, atau yang kamu isi sendiri (owner atas nama orang).
create or replace function absensi.lapor_batal_saya(p_id uuid)
returns text language plpgsql security definer set search_path = absensi, pg_catalog as $$
declare v_saya uuid := absensi.karyawan_saya();
begin
  update absensi.lapor_masalah
     set status = 'dibatalkan',
         riwayat = riwayat || jsonb_build_array(jsonb_build_object('aksi', 'dibatalkan', 'oleh', v_saya, 'at', now()))
   where id = p_id and status = 'menunggu' and v_saya is not null and (karyawan_id = v_saya or dilapor_oleh = v_saya);
  if not found then raise exception 'Cuma laporan kamu yang masih nunggu yang bisa dibatalin.'; end if;
  return 'dibatalkan';
end $$;

create or replace function absensi.lapor_saya()
returns table (id uuid, tanggal date, jenis text, jam time, catatan text, status text, cara text, ringkas text,
               penyetuju text, catatan_putus text, created_at timestamptz, diputus_at timestamptz)
language sql stable security definer set search_path = absensi, pg_catalog as $$
  select l.id, l.tanggal, l.jenis, l.jam, l.catatan, l.status, l.cara, l.ringkas,
         case when l.status in ('disetujui', 'ditolak') then coalesce(p.nama, 'owner') end,
         l.catatan_putus, l.created_at, l.diputus_at
    from absensi.lapor_masalah l left join absensi.karyawan p on p.id = l.diputus_oleh
   where l.karyawan_id = absensi.karyawan_saya()
     and l.created_at > now() - interval '45 days'
   order by l.created_at desc
   limit 20
$$;

-- ------------------------------------------------------------------ owner
create or replace function absensi.lapor_antrian()
returns table (id uuid, karyawan_id uuid, karyawan text, tanggal date, jenis text, jam time, catatan text,
               status text, cara text, ringkas text, pelapor text, penyetuju text, catatan_putus text,
               created_at timestamptz, diputus_at timestamptz, usulan jsonb)
language plpgsql stable security definer set search_path = absensi, pg_catalog as $$
begin
  if not absensi.is_owner() then raise exception 'Hanya owner.' using errcode = '42501'; end if;
  return query
  select l.id, l.karyawan_id, k.nama, l.tanggal, l.jenis, l.jam, l.catatan, l.status, l.cara, l.ringkas,
         case when l.dilapor_oleh is distinct from l.karyawan_id then d.nama end,
         case when l.status in ('disetujui', 'ditolak') then coalesce(p.nama, 'owner') end,
         l.catatan_putus, l.created_at, l.diputus_at,
         case when l.status = 'menunggu' then absensi._lapor_usulan(l.id) end
    from absensi.lapor_masalah l
    join absensi.karyawan k on k.id = l.karyawan_id
    left join absensi.karyawan d on d.id = l.dilapor_oleh
    left join absensi.karyawan p on p.id = l.diputus_oleh
   where l.status = 'menunggu'
      or (l.status in ('disetujui', 'ditolak') and l.diputus_at > now() - interval '7 days')
   order by (l.status = 'menunggu') desc,
            case when l.status = 'menunggu' then l.created_at end,
            l.diputus_at desc
   limit 80;
end $$;

-- Usulan dengan jam pengganti (owner ngoreksi jam yang dilapor sebelum ACC).
create or replace function absensi.lapor_usulan(p_id uuid, p_jam time default null)
returns jsonb language plpgsql stable security definer set search_path = absensi, pg_catalog as $$
begin
  if not absensi.is_owner() then raise exception 'Hanya owner.' using errcode = '42501'; end if;
  return absensi._lapor_usulan(p_id, p_jam);
end $$;

create or replace function absensi.lapor_putus(p_id uuid, p_aksi text, p_catatan text default null,
                                               p_sidik text default null, p_jam time default null)
returns jsonb language plpgsql security definer set search_path = absensi, pg_catalog as $$
declare v_saya uuid := absensi.karyawan_saya();
begin
  if v_saya is null or not absensi.is_owner() then
    raise exception 'Hanya owner yang bisa ACC koreksi absen.' using errcode = '42501';
  end if;
  return absensi._lapor_terapkan(p_id, p_aksi, p_catatan, p_sidik, p_jam, v_saya, 'aplikasi');
end $$;

-- Saklar tombol lapor buat tim. Yang ngebuka / nutup owner sendiri.
create or replace function absensi.lapor_buka_tim(p_buka boolean)
returns boolean language plpgsql security definer set search_path = absensi, pg_catalog as $$
declare v_saya uuid := absensi.karyawan_saya();
begin
  if v_saya is null or not absensi.is_owner() then
    raise exception 'Hanya owner yang bisa buka / tutup lapor masalah absen.' using errcode = '42501';
  end if;
  insert into absensi.setelan (kunci, nilai, diubah_oleh, updated_at)
  values ('lapor_masalah_tim', to_jsonb(coalesce(p_buka, false)), v_saya, now())
  on conflict (kunci) do update set nilai = excluded.nilai, diubah_oleh = excluded.diubah_oleh, updated_at = now();
  return coalesce(p_buka, false);
end $$;

-- ------------------------------------------------------------------ sesi Claude (agent)
-- Baca: select * from absensi.v_lapor_masalah_bot;   (cuma postgres / service role)
create or replace view absensi.v_lapor_masalah_bot as
  select l.id, k.nama as karyawan, l.tanggal, l.jenis, l.jam, l.catatan, l.status, l.cara, l.ringkas,
         l.created_at, l.diputus_at, l.catatan_putus,
         case when l.status = 'menunggu' then absensi._lapor_usulan(l.id) end as usulan
    from absensi.lapor_masalah l
    join absensi.karyawan k on k.id = l.karyawan_id
   where l.status = 'menunggu' or l.diputus_at > now() - interval '7 days';
comment on view absensi.v_lapor_masalah_bot is 'PR-CL153: laporan masalah absen yang masih nunggu (plus yang diputus 7 hari terakhir) dengan usulan koreksinya, buat dibaca sesi Claude. Baca doang.';
revoke all on absensi.v_lapor_masalah_bot from anon, authenticated, public;
grant select on absensi.v_lapor_masalah_bot to service_role;

-- Putusan lewat agent: HANYA kalau owner sendiri bilang ACC / tolak laporan itu di chat. Gak bisa
-- dipanggil dari aplikasi (login apa pun ditolak, dan hak panggilnya dicabut dari semua peran aplikasi).
create or replace function absensi.lapor_putus_agent(p_id uuid, p_aksi text, p_catatan text,
                                                     p_sidik text default null, p_jam time default null)
returns jsonb language plpgsql security definer set search_path = absensi, pg_catalog as $$
begin
  if (select auth.uid()) is not null then
    raise exception 'Khusus agent.' using errcode = '42501';
  end if;
  return absensi._lapor_terapkan(p_id, p_aksi, p_catatan, p_sidik, p_jam, null, 'agent atas kata owner');
end $$;

-- ------------------------------------------------------------------ hak panggil
revoke all on function absensi._lapor_jam(timestamptz) from public, anon, authenticated;
revoke all on function absensi._lapor_usulan(uuid, time) from public, anon, authenticated;
revoke all on function absensi._lapor_terapkan(uuid, text, text, text, time, uuid, text) from public, anon, authenticated;
revoke all on function absensi.lapor_putus_agent(uuid, text, text, text, time) from public, anon, authenticated;
revoke all on function absensi.lapor_dibuka() from public, anon;
revoke all on function absensi.lapor_info() from public, anon;
revoke all on function absensi.lapor_ajukan(date, text, time, text, uuid) from public, anon;
revoke all on function absensi.lapor_batal_saya(uuid) from public, anon;
revoke all on function absensi.lapor_saya() from public, anon;
revoke all on function absensi.lapor_antrian() from public, anon;
revoke all on function absensi.lapor_usulan(uuid, time) from public, anon;
revoke all on function absensi.lapor_putus(uuid, text, text, text, time) from public, anon;
revoke all on function absensi.lapor_buka_tim(boolean) from public, anon;
grant execute on function absensi.lapor_dibuka() to authenticated;
grant execute on function absensi.lapor_info() to authenticated;
grant execute on function absensi.lapor_ajukan(date, text, time, text, uuid) to authenticated;
grant execute on function absensi.lapor_batal_saya(uuid) to authenticated;
grant execute on function absensi.lapor_saya() to authenticated;
grant execute on function absensi.lapor_antrian() to authenticated;
grant execute on function absensi.lapor_usulan(uuid, time) to authenticated;
grant execute on function absensi.lapor_putus(uuid, text, text, text, time) to authenticated;
grant execute on function absensi.lapor_buka_tim(boolean) to authenticated;
