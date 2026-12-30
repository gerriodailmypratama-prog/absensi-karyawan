-- PR-CL153 (lanjutan): form Lapor Masalah Absen per masalah + SAKSI WAJIB + BUKTI KERJA.
-- Owner, 30 Des 2026, sesudah lihat contoh tampilannya ("Bangun dan pasang"):
--   "Jadi bukan free text ... formnya itu mereka harus isi sesuai apa problemnya ... ada jam-jam yang
--    diisi juga sama mereka secara detail sehingga bot pun lebih gampang nanti memperbaikinya"
--   "wajib ada saksi ... orang yang bisa membenarkan" + "bukti kerja".
--   * Kolom baru di absensi.lapor_masalah: jam_mulai (mulai istirahat / mulai lembur), kerja (kerjaan
--     lemburnya), saksi_id + saksi_jawab + saksi_at, bukti (daftar path foto).
--   * Pelapor (selain owner) WAJIB: jam sesuai masalahnya, saksi (rekan aktif, bukan dirinya), 1-3 foto bukti.
--   * Saksi dapet kartu di aplikasinya, jawab "bener" / "gak bener" (lapor_saksi_antrian / lapor_saksi_jawab).
--     Saksi gak ngubah absen. Owner tetap satu-satunya yang ACC; kalau saksi belum jawab / bilang gak
--     bener, itu nongol sebagai peringatan di usulan.
--   * Foto bukti di bucket PRIVAT absensi-bukti (map per pengunggah). Yang bisa buka: pengunggah,
--     orang yang absennya dilaporin, saksinya, dan owner.
--   * Usulan istirahat sekarang ngerti jam mulai + selesai (geser / tambah dua-duanya). Jam mulai lembur
--     dari pelapor cuma pembanding: lembur tetap dihitung dari jam pulang normal.
--
-- Additive di atas 0032 (yang belum dipakai siapa pun: 0 laporan, aplikasinya belum dipasang):
-- kolom baru, 1 bucket + 2 policy storage baru, fungsi baru. lapor_ajukan / lapor_saya / lapor_antrian
-- dari 0032 DIGANTI (drop + create) karena daftar kolom / parameternya nambah; belum ada pemanggilnya.
-- Gak ada tabel, kolom, policy, atau fungsi lama (sebelum 0032) yang diubah.
-- Balikin: revert PR aplikasinya. Kolom, bucket, dan fungsi boleh ditinggal (gak dipanggil siapa pun).
set lock_timeout = '5s';
set statement_timeout = '60s';

-- ------------------------------------------------------------------ kolom baru
alter table absensi.lapor_masalah
  add column if not exists jam_mulai   time,
  add column if not exists kerja       text,
  add column if not exists saksi_id    uuid references absensi.karyawan(id),
  add column if not exists saksi_jawab text,
  add column if not exists saksi_at    timestamptz,
  add column if not exists bukti       jsonb not null default '[]'::jsonb;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'lapor_masalah_saksi_jawab_cek') then
    alter table absensi.lapor_masalah add constraint lapor_masalah_saksi_jawab_cek
      check (saksi_jawab is null or saksi_jawab in ('bener', 'salah'));
  end if;
end $$;
create index if not exists lapor_masalah_saksi_idx on absensi.lapor_masalah (saksi_id) where status = 'menunggu';
comment on column absensi.lapor_masalah.jam_mulai is 'PR-CL153: jam mulai menurut pelapor (mulai istirahat / mulai lembur). jam = jam selesainya.';
comment on column absensi.lapor_masalah.bukti is 'PR-CL153: daftar path foto bukti kerja di bucket absensi-bukti.';

-- ------------------------------------------------------------------ foto bukti (bucket privat)
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types) values
  ('absensi-bukti', 'absensi-bukti', false, 3 * 1024 * 1024, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do nothing;

-- Siapa yang boleh buka satu foto bukti: pengunggahnya, owner, atau orang yang absennya dilaporin /
-- saksinya di laporan yang nyantumin foto itu.
create or replace function absensi.lapor_bukti_boleh(p_nama text)
returns boolean language sql stable security definer set search_path = absensi, pg_catalog as $$
  select absensi.is_owner()
      or split_part(p_nama, '/', 1) = (select absensi.karyawan_saya())::text
      or exists (select 1 from absensi.lapor_masalah l
                  where l.bukti ? p_nama
                    and (select absensi.karyawan_saya()) in (l.karyawan_id, l.saksi_id))
$$;
revoke all on function absensi.lapor_bukti_boleh(text) from public, anon;
grant execute on function absensi.lapor_bukti_boleh(text) to authenticated;

drop policy if exists absensi_bukti_tulis on storage.objects;
create policy absensi_bukti_tulis on storage.objects for insert to authenticated
  with check (bucket_id = 'absensi-bukti' and (storage.foldername(name))[1] = absensi.karyawan_saya()::text);
drop policy if exists absensi_bukti_baca on storage.objects;
create policy absensi_bukti_baca on storage.objects for select to authenticated
  using (bucket_id = 'absensi-bukti' and absensi.lapor_bukti_boleh(name));

-- ------------------------------------------------------------------ usulan koreksi (ganti versi 0032)
-- Dihitung dari data absen saat ini. Gak nulis apa-apa. p_jam = jam pengganti dari owner (opsional).
-- Hasil: { bisa, alasan, ringkas, aksi: [...], hari: [...], peringatan: [...], jam_dipakai, sidik }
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
  v_ts0      timestamptz;          -- jam mulai yang dilapor (istirahat / lembur)
  v_ist0     timestamptz;          -- mulai istirahat yang dipakai
  v_saksi    text;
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
  if r.jam_mulai is not null then
    v_ts0 := ((r.tanggal + case when r.jam_mulai < make_time(v_jam0, 0, 0) then 1 else 0 end) + r.jam_mulai) at time zone v_zona;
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

  -- ---------------------------------------------------------------- istirahat salah kecatat
  -- jam = selesai istirahat, jam_mulai = mulai istirahat (dua-duanya dari form; laporan lama boleh kosong).
  elsif r.jenis = 'lupa_selesai_istirahat' then
    select * into v_bi from absensi.absensi a
     where a.karyawan_id = r.karyawan_id and a.tipe = 'break_in' and a.ts >= v_d0 and a.ts < v_d1
       and (v_ts is null or a.ts < v_ts)
     order by a.ts desc, a.id desc limit 1;
    if not found then
      if v_ts0 is null or v_ts is null then
        v_alasan := 'Gak ada catatan mulai istirahat' || case when v_ts is not null then ' sebelum jam ' || absensi._lapor_jam(v_ts) else '' end || ' di tanggal itu.';
      else
        -- hari itu gak ada tap istirahat sama sekali: dua-duanya ditambah
        select * into v_ci from absensi.absensi a
         where a.karyawan_id = r.karyawan_id and a.tipe = 'clock_in' and a.ts >= v_d0 and a.ts < v_d1 and a.ts < v_ts0
         order by a.ts desc, a.id desc limit 1;
        if not found then
          v_alasan := 'Gak ada Clock In sebelum jam mulai istirahat (' || absensi._lapor_jam(v_ts0) || ') di tanggal itu.';
        elsif v_ts0 >= v_ts then
          v_alasan := 'Jam mulai istirahat (' || absensi._lapor_jam(v_ts0) || ') harus sebelum jam selesainya (' || absensi._lapor_jam(v_ts) || ').';
        elsif exists (select 1 from absensi.absensi a where a.karyawan_id = r.karyawan_id and a.ts >= v_ts0 and a.ts <= v_ts) then
          v_alasan := 'Di antara jam istirahat yang dilapor (' || absensi._lapor_jam(v_ts0) || ' sampai ' || absensi._lapor_jam(v_ts) || ') ada catatan absen lain.';
        else
          v_aksi := v_aksi || jsonb_build_object('aksi', 'tambah', 'tipe', 'break_in', 'ke', v_ts0)
                           || jsonb_build_object('aksi', 'tambah', 'tipe', 'break_out', 'ke', v_ts);
          v_ringkas := 'Tambah Istirahat ' || absensi._lapor_jam(v_ts0) || ' sampai ' || absensi._lapor_jam(v_ts) || ', jadi '
                    || round(extract(epoch from (v_ts - v_ts0)) / 60.0) || ' menit (hari itu belum ada tap istirahat).';
        end if;
      end if;
    else
      v_target := coalesce(v_ts, v_bi.ts + interval '60 minutes');   -- jam kosong = istirahatnya 1 jam
      v_ist0 := v_bi.ts;
      if v_ts0 is not null and abs(extract(epoch from (v_ts0 - v_bi.ts))) >= 60 then
        select max(a.ts) into v_prev from absensi.absensi a
         where a.karyawan_id = r.karyawan_id and a.ts < v_bi.ts and a.ts > v_bi.ts - interval '20 hours';
        if v_ts0 >= v_target then
          v_alasan := 'Jam mulai istirahat (' || absensi._lapor_jam(v_ts0) || ') harus sebelum jam selesainya (' || absensi._lapor_jam(v_target) || ').';
        elsif v_prev is not null and v_ts0 <= v_prev then
          v_alasan := 'Jam mulai istirahat yang dilapor (' || absensi._lapor_jam(v_ts0) || ') nabrak catatan sebelumnya (' || absensi._lapor_jam(v_prev) || ').';
        else
          v_ist0 := v_ts0;
          v_aksi := v_aksi || jsonb_build_object('aksi', 'ubah', 'absen_id', v_bi.id, 'tipe', 'break_in', 'dari', v_bi.ts, 'ke', v_ts0);
          v_ringkas := 'Mulai Istirahat digeser dari ' || absensi._lapor_jam(v_bi.ts) || ' ke ' || absensi._lapor_jam(v_ts0) || '. ';
        end if;
      end if;
      if v_alasan is null then
        select min(a.ts) into v_next from absensi.absensi a
         where a.karyawan_id = r.karyawan_id and a.tipe = 'break_in' and a.ts > v_bi.ts;
        select * into v_ev from absensi.absensi a
         where a.karyawan_id = r.karyawan_id and a.tipe = 'break_out' and a.ts > v_bi.ts
           and a.ts < coalesce(v_next, 'infinity'::timestamptz) and a.ts < v_bi.ts + interval '20 hours'
         order by a.ts, a.id limit 1;
        v_ada := found;
        v_lama := round(extract(epoch from (v_target - v_ist0)) / 60.0);
        if v_target > now() then
          v_alasan := 'Jam selesai istirahatnya (' || absensi._lapor_jam(v_target) || ') belum lewat.';
        elsif v_ada then
          select min(a.ts) into v_next from absensi.absensi a
           where a.karyawan_id = r.karyawan_id and a.ts > v_ev.ts and a.ts < v_bi.ts + interval '20 hours';
          if abs(extract(epoch from (v_target - v_ev.ts))) < 60 then
            if jsonb_array_length(v_aksi) = 0 then
              v_alasan := 'Selesai istirahat hari itu udah jam ' || absensi._lapor_jam(v_ev.ts) || ', gak ada yang perlu diubah.';
            else
              v_ringkas := v_ringkas || 'Jadi istirahatnya ' || v_lama || ' menit (selesai ' || absensi._lapor_jam(v_ev.ts) || ').';
            end if;
          elsif v_next is not null and v_target >= v_next then
            v_alasan := 'Jam selesai istirahat yang diusulin (' || absensi._lapor_jam(v_target) || ') nabrak catatan berikutnya (' || absensi._lapor_jam(v_next) || ').';
          else
            v_aksi := v_aksi || jsonb_build_object('aksi', 'ubah', 'absen_id', v_ev.id, 'tipe', 'break_out', 'dari', v_ev.ts, 'ke', v_target);
            v_ringkas := coalesce(v_ringkas, '') || 'Selesai Istirahat digeser dari ' || absensi._lapor_jam(v_ev.ts) || ' ke ' || absensi._lapor_jam(v_target)
                      || ', jadi istirahatnya ' || v_lama || ' menit (tercatat '
                      || round(extract(epoch from (v_ev.ts - v_bi.ts)) / 60.0) || ' menit'
                      || case when v_ist0 = v_bi.ts then ', mulai ' || absensi._lapor_jam(v_bi.ts) else '' end || ').';
          end if;
        else
          select min(a.ts) into v_next from absensi.absensi a
           where a.karyawan_id = r.karyawan_id and a.ts > v_bi.ts and a.ts < v_bi.ts + interval '20 hours';
          if v_next is not null and v_target >= v_next then
            v_alasan := 'Jam selesai istirahat yang diusulin (' || absensi._lapor_jam(v_target) || ') nabrak catatan berikutnya (' || absensi._lapor_jam(v_next) || ').';
          else
            v_aksi := v_aksi || jsonb_build_object('aksi', 'tambah', 'tipe', 'break_out', 'ke', v_target);
            v_ringkas := coalesce(v_ringkas, '') || 'Tambah Selesai Istirahat jam ' || absensi._lapor_jam(v_target) || ', jadi istirahatnya ' || v_lama
                      || ' menit (mulai ' || absensi._lapor_jam(v_ist0) || ', belum ada tap selesai).';
          end if;
        end if;
      end if;
      if v_alasan is not null then v_aksi := '[]'::jsonb; v_ringkas := null; end if;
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
        if v_ts0 is not null and abs(extract(epoch from (v_ts0 - v_mulai))) > 600 then
          v_ingat := v_ingat || to_jsonb('Dia nulis lembur mulai jam ' || absensi._lapor_jam(v_ts0) || ', tapi jam pulang normalnya ' || absensi._lapor_jam(v_mulai) || '. Yang dihitung dari ' || absensi._lapor_jam(v_mulai) || '.');
        end if;
        if exists (select 1 from absensi.absensi a where a.karyawan_id = r.karyawan_id and a.tipe = 'overtime_in'
                    and a.ts > v_ci.ts and a.ts < v_akhir) then
          v_ingat := v_ingat || to_jsonb('Hari itu udah ada lembur lewat tombol Mulai Lembur. Kalau di-ACC, yang dibayar angka di atas, bukan ditambahin.'::text);
        end if;
      end if;
    end if;
  end if;

  if r.saksi_id is not null and r.saksi_jawab is distinct from 'bener' then
    select k.nama into v_saksi from absensi.karyawan k where k.id = r.saksi_id;
    v_ingat := jsonb_build_array(case when r.saksi_jawab = 'salah'
                 then 'Saksinya (' || coalesce(v_saksi, '?') || ') bilang laporan ini GAK bener.'
                 else 'Saksinya (' || coalesce(v_saksi, '?') || ') belum jawab.' end) || v_ingat;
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

-- ------------------------------------------------------------------ karyawan
-- 'tim' = pilihan saksi buat yang lapor (rekan aktif selain dirinya, owner gak ikut).
create or replace function absensi.lapor_info()
returns jsonb language plpgsql stable security definer set search_path = absensi, pg_catalog as $$
declare
  v_saya  uuid := absensi.karyawan_saya();
  v_owner boolean := absensi.is_owner();
  v_buka  boolean := absensi.lapor_dibuka();
  v_boleh boolean;
begin
  v_boleh := v_saya is not null and (v_owner or v_buka);
  return jsonb_build_object(
    'owner', v_owner,
    'dibuka', v_buka,
    'boleh', v_boleh,
    'saya', v_saya,
    'hari', absensi.tanggal_kerja_kini(),
    'karyawan', case when v_owner then
        (select coalesce(jsonb_agg(jsonb_build_object('id', k.id, 'nama', k.nama) order by lower(k.nama)), '[]'::jsonb)
           from absensi.karyawan k where not k.nonaktif and k.peran <> 'owner')
      else '[]'::jsonb end,
    'tim', case when v_boleh and not v_owner then
        (select coalesce(jsonb_agg(jsonb_build_object('id', k.id, 'nama', k.nama) order by lower(k.nama)), '[]'::jsonb)
           from absensi.karyawan k where not k.nonaktif and k.peran <> 'owner' and k.id <> v_saya)
      else '[]'::jsonb end);
end $$;

-- Versi 0032 (5 parameter) diganti: parameternya nambah. Belum ada pemanggilnya.
drop function if exists absensi.lapor_ajukan(date, text, time, text, uuid);
-- p_jam       = jam yang bener (masuk / pulang / SELESAI istirahat / lembur SAMPAI jam).
-- p_jam_mulai = MULAI istirahat / lembur DARI jam.   p_kerja = kerjaan lemburnya.
-- p_saksi     = rekan yang lihat sendiri.            p_bukti = path foto di bucket absensi-bukti.
-- p_karyawan diisi cuma kalau owner ngisi atas nama orang lain (owner gak wajib saksi / bukti).
create or replace function absensi.lapor_ajukan(p_tanggal date, p_jenis text, p_jam time default null,
                                                p_catatan text default null, p_karyawan uuid default null,
                                                p_jam_mulai time default null, p_kerja text default null,
                                                p_saksi uuid default null, p_bukti text[] default null)
returns uuid language plpgsql security definer set search_path = absensi, pg_catalog as $$
declare
  v_saya   uuid := absensi.karyawan_saya();
  v_owner  boolean := absensi.is_owner();
  v_target uuid;
  v_hari   date := absensi.tanggal_kerja_kini();
  v_cat    text := nullif(left(btrim(coalesce(p_catatan, '')), 300), '');
  v_kerja  text := nullif(left(btrim(coalesce(p_kerja, '')), 120), '');
  v_bukti  text[] := coalesce(p_bukti, array[]::text[]);
  v_b      text;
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
  if not v_owner then
    if p_jenis = 'lupa_selesai_istirahat' and (p_jam is null or p_jam_mulai is null) then
      raise exception 'Jam mulai dan jam selesai istirahatnya wajib diisi.';
    end if;
    if p_jenis = 'lembur' and p_jam_mulai is null then
      raise exception 'Jam mulai lemburnya wajib diisi.';
    end if;
    if p_jenis = 'lembur' and v_kerja is null then
      raise exception 'Kerjaan lemburnya wajib diisi.';
    end if;
    if p_saksi is null then
      raise exception 'Saksinya wajib dipilih.';
    end if;
    if coalesce(array_length(v_bukti, 1), 0) < 1 then
      raise exception 'Bukti kerjanya wajib, minimal 1 foto.';
    end if;
  end if;
  if p_saksi is not null then
    if p_saksi in (v_target, v_saya) then
      raise exception 'Saksinya harus orang lain, bukan yang lapor.';
    end if;
    if not exists (select 1 from absensi.karyawan k where k.id = p_saksi and not k.nonaktif and k.peran <> 'owner') then
      raise exception 'Saksinya tidak dikenal atau udah gak aktif.';
    end if;
  end if;
  if coalesce(array_length(v_bukti, 1), 0) > 3 then
    raise exception 'Bukti kerjanya maksimal 3 foto.';
  end if;
  foreach v_b in array v_bukti loop
    -- cuma file di map milik yang ngisi, dan filenya beneran udah keunggah
    if v_b is null or v_b !~ ('^' || v_saya::text || '/[0-9a-f-]{36}\.jpg$')
       or not exists (select 1 from storage.objects o where o.bucket_id = 'absensi-bukti' and o.name = v_b) then
      raise exception 'File buktinya tidak valid. Coba upload ulang fotonya.';
    end if;
  end loop;
  if exists (select 1 from absensi.lapor_masalah l
              where l.karyawan_id = v_target and l.tanggal = p_tanggal and l.jenis = p_jenis and l.status = 'menunggu') then
    raise exception 'Laporan yang sama buat tanggal itu masih nunggu ACC.';
  end if;
  if (select count(*) from absensi.lapor_masalah l where l.karyawan_id = v_target and l.status = 'menunggu') >= 10 then
    raise exception 'Masih ada 10 laporan yang nunggu ACC. Tunggu diputus dulu ya.';
  end if;
  insert into absensi.lapor_masalah (karyawan_id, tanggal, jenis, jam, jam_mulai, kerja, catatan, saksi_id, bukti, dilapor_oleh, riwayat)
  values (v_target, p_tanggal, p_jenis, date_trunc('minute', p_jam::interval)::time,
          date_trunc('minute', p_jam_mulai::interval)::time, v_kerja, v_cat, p_saksi, to_jsonb(v_bukti), v_saya,
          jsonb_build_array(jsonb_build_object('aksi', 'lapor', 'oleh', v_saya, 'at', now())))
  returning id into v_id;
  return v_id;
end $$;

drop function if exists absensi.lapor_saya();
create or replace function absensi.lapor_saya()
returns table (id uuid, tanggal date, jenis text, jam time, catatan text, status text, cara text, ringkas text,
               penyetuju text, catatan_putus text, created_at timestamptz, diputus_at timestamptz,
               jam_mulai time, kerja text, saksi text, saksi_jawab text, bukti jsonb)
language sql stable security definer set search_path = absensi, pg_catalog as $$
  select l.id, l.tanggal, l.jenis, l.jam, l.catatan, l.status, l.cara, l.ringkas,
         case when l.status in ('disetujui', 'ditolak') then coalesce(p.nama, 'owner') end,
         l.catatan_putus, l.created_at, l.diputus_at,
         l.jam_mulai, l.kerja, s.nama, l.saksi_jawab, l.bukti
    from absensi.lapor_masalah l
    left join absensi.karyawan p on p.id = l.diputus_oleh
    left join absensi.karyawan s on s.id = l.saksi_id
   where l.karyawan_id = absensi.karyawan_saya()
     and l.created_at > now() - interval '45 days'
   order by l.created_at desc
   limit 20
$$;

-- ------------------------------------------------------------------ saksi
-- Laporan yang nunjuk kamu jadi saksi dan masih nunggu ACC.
create or replace function absensi.lapor_saksi_antrian()
returns table (id uuid, karyawan text, tanggal date, jenis text, jam time, jam_mulai time, kerja text,
               catatan text, bukti jsonb, saksi_jawab text, created_at timestamptz)
language sql stable security definer set search_path = absensi, pg_catalog as $$
  select l.id, k.nama, l.tanggal, l.jenis, l.jam, l.jam_mulai, l.kerja, l.catatan, l.bukti, l.saksi_jawab, l.created_at
    from absensi.lapor_masalah l join absensi.karyawan k on k.id = l.karyawan_id
   where l.saksi_id = absensi.karyawan_saya() and l.status = 'menunggu'
   order by (l.saksi_jawab is null) desc, l.created_at
   limit 30
$$;

-- Saksi jawab: 'bener' / 'salah'. Boleh diganti selama laporannya masih nunggu. Absen gak disentuh.
create or replace function absensi.lapor_saksi_jawab(p_id uuid, p_jawab text)
returns text language plpgsql security definer set search_path = absensi, pg_catalog as $$
declare v_saya uuid := absensi.karyawan_saya();
begin
  if p_jawab is null or p_jawab not in ('bener', 'salah') then
    raise exception 'Jawabannya cuma bener atau gak bener.';
  end if;
  update absensi.lapor_masalah
     set saksi_jawab = p_jawab, saksi_at = now(),
         riwayat = riwayat || jsonb_build_array(jsonb_build_object('aksi', 'saksi_' || p_jawab, 'oleh', v_saya, 'at', now()))
   where id = p_id and status = 'menunggu' and v_saya is not null and saksi_id = v_saya;
  if not found then raise exception 'Cuma saksi laporan itu yang bisa jawab, selama laporannya masih nunggu.'; end if;
  return p_jawab;
end $$;

-- ------------------------------------------------------------------ owner
drop function if exists absensi.lapor_antrian();
create or replace function absensi.lapor_antrian()
returns table (id uuid, karyawan_id uuid, karyawan text, tanggal date, jenis text, jam time, catatan text,
               status text, cara text, ringkas text, pelapor text, penyetuju text, catatan_putus text,
               created_at timestamptz, diputus_at timestamptz, usulan jsonb,
               jam_mulai time, kerja text, saksi text, saksi_jawab text, saksi_at timestamptz, bukti jsonb)
language plpgsql stable security definer set search_path = absensi, pg_catalog as $$
begin
  if not absensi.is_owner() then raise exception 'Hanya owner.' using errcode = '42501'; end if;
  return query
  select l.id, l.karyawan_id, k.nama, l.tanggal, l.jenis, l.jam, l.catatan, l.status, l.cara, l.ringkas,
         case when l.dilapor_oleh is distinct from l.karyawan_id then d.nama end,
         case when l.status in ('disetujui', 'ditolak') then coalesce(p.nama, 'owner') end,
         l.catatan_putus, l.created_at, l.diputus_at,
         case when l.status = 'menunggu' then absensi._lapor_usulan(l.id) end,
         l.jam_mulai, l.kerja, s.nama, l.saksi_jawab, l.saksi_at, l.bukti
    from absensi.lapor_masalah l
    join absensi.karyawan k on k.id = l.karyawan_id
    left join absensi.karyawan d on d.id = l.dilapor_oleh
    left join absensi.karyawan p on p.id = l.diputus_oleh
    left join absensi.karyawan s on s.id = l.saksi_id
   where l.status = 'menunggu'
      or (l.status in ('disetujui', 'ditolak') and l.diputus_at > now() - interval '7 days')
   order by (l.status = 'menunggu') desc,
            case when l.status = 'menunggu' then l.created_at end,
            l.diputus_at desc
   limit 80;
end $$;

-- ------------------------------------------------------------------ sesi Claude (agent)
-- Kolom baru ditambah di belakang (jam mulai, kerjaan, saksi + jawabannya, jumlah foto bukti).
create or replace view absensi.v_lapor_masalah_bot as
  select l.id, k.nama as karyawan, l.tanggal, l.jenis, l.jam, l.catatan, l.status, l.cara, l.ringkas,
         l.created_at, l.diputus_at, l.catatan_putus,
         case when l.status = 'menunggu' then absensi._lapor_usulan(l.id) end as usulan,
         l.jam_mulai, l.kerja, s.nama as saksi, l.saksi_jawab, jsonb_array_length(l.bukti) as jumlah_bukti
    from absensi.lapor_masalah l
    join absensi.karyawan k on k.id = l.karyawan_id
    left join absensi.karyawan s on s.id = l.saksi_id
   where l.status = 'menunggu' or l.diputus_at > now() - interval '7 days';
revoke all on absensi.v_lapor_masalah_bot from anon, authenticated, public;
grant select on absensi.v_lapor_masalah_bot to service_role;

-- ------------------------------------------------------------------ hak panggil
revoke all on function absensi._lapor_usulan(uuid, time) from public, anon, authenticated;
revoke all on function absensi.lapor_info() from public, anon;
revoke all on function absensi.lapor_ajukan(date, text, time, text, uuid, time, text, uuid, text[]) from public, anon;
revoke all on function absensi.lapor_saya() from public, anon;
revoke all on function absensi.lapor_antrian() from public, anon;
revoke all on function absensi.lapor_saksi_antrian() from public, anon;
revoke all on function absensi.lapor_saksi_jawab(uuid, text) from public, anon;
grant execute on function absensi.lapor_info() to authenticated;
grant execute on function absensi.lapor_ajukan(date, text, time, text, uuid, time, text, uuid, text[]) to authenticated;
grant execute on function absensi.lapor_saya() to authenticated;
grant execute on function absensi.lapor_antrian() to authenticated;
grant execute on function absensi.lapor_saksi_antrian() to authenticated;
grant execute on function absensi.lapor_saksi_jawab(uuid, text) to authenticated;
