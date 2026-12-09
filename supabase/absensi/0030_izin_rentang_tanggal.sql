-- PR-CL148: izin bisa rentang tanggal (dari tanggal X sampai tanggal Y), ACC sekali buat seluruh rentang.
-- Rafi (SPV gudang), 8 Des 2026: Romy izin UTS 15-17 Des tapi form izin cuma bisa per hari, minta
-- "tanggal mulai libur sampai dengan tanggal". Owner jawab "Fix".
--
-- Desain:
--   * Kolom baru izin.tanggal_akhir (nullable). NULL = izin satu hari (semua baris lama tetap valid,
--     gak ada backfill). Hari terakhir efektif = coalesce(tanggal_akhir, tanggal).
--   * izin_ajukan dapat parameter ke-4 p_tanggal_akhir (default null), jadi panggilan lama dengan
--     3 parameter tetap jalan. Rentang maks 14 hari, hari terakhir tetap maks hari ini + 30.
--   * Cek bentrok sekarang per rentang: gak boleh ada izin aktif (menunggu / disetujui) yang
--     tanggalnya beririsan. Dikunci per karyawan (advisory lock) biar dua kiriman barengan gak lolos.
--   * izin_putus gak berubah: satu baris = satu keputusan buat seluruh rentang.
--   * izin_saya / izin_antrian ikut ngembaliin tanggal_akhir.
--   * Pembaca lain: per 9 Des 2026 cuma 5 fungsi izin_* ini yang baca absensi.izin (gak ada
--     rekap, gaji, poin, libur, atau edge function yang baca). Kalau nanti ada yang baca, pecah
--     per hari pakai generate_series(tanggal, coalesce(tanggal_akhir, tanggal), '1 day').
-- Additive: 1 kolom nullable + 1 constraint + ganti 3 fungsi (drop+create karena tipe hasil /
-- parameter berubah), semua dalam satu transaksi. Data yang sudah ada gak disentuh.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

begin;

alter table absensi.izin add column if not exists tanggal_akhir date;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'izin_rentang_cek') then
    alter table absensi.izin add constraint izin_rentang_cek
      check (tanggal_akhir is null or tanggal_akhir >= tanggal);
  end if;
end $$;
comment on column absensi.izin.tanggal_akhir is
  'PR-CL148: hari terakhir izin (inklusif). NULL = izin satu hari (= tanggal).';

-- ------------------------------------------------------------------ karyawan: ajukan
drop function if exists absensi.izin_ajukan(date, text, text);
create or replace function absensi.izin_ajukan(p_tanggal date, p_jenis text, p_alasan text,
                                               p_tanggal_akhir date default null)
returns uuid language plpgsql security definer set search_path = absensi, pg_catalog as $$
declare
  v_saya  uuid := absensi.karyawan_saya();
  v_hari  date := (now() at time zone 'Asia/Jakarta')::date;
  v_akhir date := coalesce(p_tanggal_akhir, p_tanggal);
  v_al    text := nullif(left(btrim(coalesce(p_alasan, '')), 300), '');
  v_id    uuid;
begin
  if v_saya is null then raise exception 'Akun kamu belum terhubung ke data karyawan.'; end if;
  if exists (select 1 from absensi.karyawan k where k.id = v_saya and k.nonaktif) then
    raise exception 'Akun kamu sudah nonaktif.';
  end if;
  if p_tanggal is null or p_tanggal < v_hari - 1 or p_tanggal > v_hari + 30 then
    raise exception 'Tanggal izin cuma bisa kemarin sampai 30 hari ke depan.';
  end if;
  if v_akhir < p_tanggal then raise exception 'Tanggal selesai gak boleh sebelum tanggal mulai.'; end if;
  if v_akhir > v_hari + 30 then raise exception 'Tanggal selesai maksimal 30 hari ke depan.'; end if;
  if v_akhir - p_tanggal + 1 > 14 then raise exception 'Satu pengajuan izin maksimal 14 hari.'; end if;
  if p_jenis not in ('sakit', 'keluarga', 'lainnya') then raise exception 'Jenis izin tidak dikenal.'; end if;
  if v_al is null then raise exception 'Alasan izin wajib diisi.'; end if;

  -- Satu orang satu antrian: kiriman barengan dari orang yang sama nunggu giliran di sini.
  perform pg_advisory_xact_lock(hashtextextended('absensi.izin:' || v_saya::text, 0));
  if exists (select 1 from absensi.izin i
              where i.karyawan_id = v_saya
                and i.status in ('menunggu', 'disetujui')
                and i.tanggal <= v_akhir
                and coalesce(i.tanggal_akhir, i.tanggal) >= p_tanggal) then
    raise exception 'Kamu sudah punya izin di tanggal itu (atau sebagian rentangnya).';
  end if;

  insert into absensi.izin (karyawan_id, tanggal, tanggal_akhir, jenis, alasan, mendadak, riwayat)
  values (v_saya, p_tanggal, case when v_akhir > p_tanggal then v_akhir end, p_jenis, v_al,
          p_tanggal <= v_hari,
          jsonb_build_array(jsonb_build_object('aksi', 'ajukan', 'oleh', v_saya, 'at', now(),
                                               'tanggal', p_tanggal, 'tanggal_akhir', v_akhir)))
  returning id into v_id;
  return v_id;
end $$;

-- ------------------------------------------------------------------ karyawan: daftar izin sendiri
drop function if exists absensi.izin_saya();
create or replace function absensi.izin_saya()
returns table (id uuid, tanggal date, tanggal_akhir date, jenis text, alasan text, mendadak boolean,
               status text, penyetuju text, catatan_putus text, created_at timestamptz)
language sql stable security definer set search_path = absensi, pg_catalog as $$
  select i.id, i.tanggal, coalesce(i.tanggal_akhir, i.tanggal), i.jenis, i.alasan, i.mendadak, i.status,
         p.nama, i.catatan_putus, i.created_at
    from absensi.izin i left join absensi.karyawan p on p.id = i.diputus_oleh
   where i.karyawan_id = absensi.karyawan_saya()
     and coalesce(i.tanggal_akhir, i.tanggal) >= (now() at time zone 'Asia/Jakarta')::date - 14
   order by i.tanggal desc, i.created_at desc
   limit 20
$$;

-- ------------------------------------------------------------------ Lead+ / owner: antrian
drop function if exists absensi.izin_antrian();
create or replace function absensi.izin_antrian()
returns table (id uuid, karyawan text, tanggal date, tanggal_akhir date, jenis text, alasan text,
               mendadak boolean, status text, penyetuju text, catatan_putus text, created_at timestamptz)
language sql stable security definer set search_path = absensi, pg_catalog as $$
  select i.id, k.nama, i.tanggal, coalesce(i.tanggal_akhir, i.tanggal), i.jenis, i.alasan, i.mendadak,
         i.status, p.nama, i.catatan_putus, i.created_at
    from absensi.izin i
    join absensi.karyawan k on k.id = i.karyawan_id
    left join absensi.karyawan p on p.id = i.diputus_oleh
   where absensi.lembur_boleh_acc_untuk(absensi.karyawan_saya(), i.karyawan_id)
     and (i.status = 'menunggu'
          or (i.status in ('disetujui', 'ditolak') and i.diputus_at > now() - interval '3 days'))
   order by (i.status = 'menunggu') desc, i.tanggal, i.created_at
   limit 60
$$;

revoke all on function absensi.izin_ajukan(date, text, text, date) from public, anon;
revoke all on function absensi.izin_saya() from public, anon;
revoke all on function absensi.izin_antrian() from public, anon;
grant execute on function absensi.izin_ajukan(date, text, text, date) to authenticated;
grant execute on function absensi.izin_saya() to authenticated;
grant execute on function absensi.izin_antrian() to authenticated;

commit;

-- PostgREST perlu tahu bentuk fungsi yang baru.
notify pgrst, 'reload schema';
