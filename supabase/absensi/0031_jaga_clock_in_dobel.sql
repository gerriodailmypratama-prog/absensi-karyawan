-- PR-CL152: tolak Clock In kalau sesi orang itu masih jalan.
-- Kejadian 27 Des 2026: Bunga & Restu buka aplikasi lagi di tengah shift (18.20), layar belum
-- kebaca, tombol Clock In udah nyala, jadi masuk dobel 6 jam sesudah masuk yang asli. Aplikasi
-- udah dibenerin di PR yang sama; trigger ini penjaga terakhir (HP versi lama, dua HP, dobel tap).
--
-- Yang TETAP boleh (jangan sampai orang kekunci):
--   * shift kedua di hari yang sama sesudah Clock Out / Selesai Lembur (split shift);
--   * lupa Clock Out kemarin: sesi yang umurnya lewat 18 jam dianggap ditinggal, sama persis
--     dengan aplikasi (MAX_SHIFT_MS); buat no_shift_barrier (admin nginap) batasnya 48 jam,
--     sejauh aplikasi baca riwayat. Batas server dibikin 5 menit lebih pendek biar beda jam HP
--     gak bikin orang ketolak padahal aplikasinya udah ngebolehin;
--   * owner nambah / benerin absen manual, pulihkan_absen, cron, dan service role.
-- Cuma ngecek clock_in. Istirahat, pulang, lembur, Istirahat Bareng gak lewat sini.
-- Kalau pengecekannya sendiri error, absen TETAP masuk (cuma warning): kehadiran jangan disandera.
--
-- Additive: 1 fungsi + 1 trigger baru, gak ada data atau fungsi lama yang diubah.
-- Balikin: drop trigger trg_jaga_clock_in_dobel on absensi.absensi;
SET lock_timeout = '5s';
SET statement_timeout = '60s';

begin;

create or replace function absensi.jaga_clock_in_dobel()
returns trigger language plpgsql security definer set search_path = absensi, pg_catalog as $$
declare
  v_ci timestamptz;
begin
  if (select auth.uid()) is null or absensi.is_owner() then return new; end if;
  -- Bukan absen miliknya sendiri: biarin, RLS yang nolak (jangan bocorin jam orang lain).
  if new.karyawan_id is distinct from absensi.karyawan_saya() then return new; end if;
  begin
    -- Dua tap barengan: yang kedua nunggu yang pertama kelar, baru ngecek.
    perform pg_advisory_xact_lock(hashtextextended('absensi.clock_in:' || new.karyawan_id::text, 0));
    select a.ts into v_ci
      from absensi.absensi a
     where a.karyawan_id = new.karyawan_id and a.tipe = 'clock_in'
       and a.ts > now() - (select case when k.no_shift_barrier then interval '47 hours 55 minutes'
                                       else interval '17 hours 55 minutes' end
                             from absensi.karyawan k where k.id = new.karyawan_id)
       and not exists (select 1 from absensi.absensi t
                        where t.karyawan_id = a.karyawan_id
                          and t.tipe in ('clock_out', 'overtime_out') and t.ts > a.ts)
     order by a.ts desc limit 1;
  exception when others then
    raise warning 'jaga_clock_in_dobel dilewat untuk %: %', new.karyawan_id, sqlerrm;
    return new;
  end;
  if v_ci is not null then
    raise exception 'Kamu udah masuk jam % dan belum pulang, jadi masuk yang ini gak dicatat dobel. Absen yang tadi aman, lanjut kerja aja.',
      to_char(v_ci at time zone 'Asia/Jakarta', 'HH24.MI')
      using errcode = 'P0001', hint = 'sesi_masih_jalan';
  end if;
  return new;
end $$;

revoke all on function absensi.jaga_clock_in_dobel() from public, anon, authenticated;

drop trigger if exists trg_jaga_clock_in_dobel on absensi.absensi;
create trigger trg_jaga_clock_in_dobel before insert on absensi.absensi
  for each row when (new.tipe = 'clock_in') execute function absensi.jaga_clock_in_dobel();

commit;
