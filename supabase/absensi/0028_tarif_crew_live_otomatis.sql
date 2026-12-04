SET lock_timeout = '5s';
SET statement_timeout = '60s';

-- PR-CL146 (4 Des 2026): tarif harian bawaan Crew Live = Rp115.000, otomatis.
-- Owner 4 Des: "Masalah absensi juga sekalian ganti biar onboarding gampang" (jawaban atas
-- "tarif Crew Live di Absensi mau otomatis Rp115.000 atau tetap diisi manual?").
-- Absensi gak punya pilihan divisi; akun baru selalu dapet bawaan 100.000 (diisi layar Karyawan owner).
-- Sekarang: cron jam-an sinkron_jabatan_wms ikut ngecek profil WMS-nya. Kalau akun Absensi BARU
-- (dibuat sejak 4 Des 2026) nyambung ke profil WMS divisi Live Commerce dan tarifnya masih bawaan
-- (0 / 100.000) -> jadi 115.000. SEKALI per orang (ditandai ekstra.tarif_live_otomatis), jadi kalau
-- owner ngubah lagi sesudahnya, gak ditimpa. Karyawan lama TIDAK disentuh.
-- Nyambungnya lewat salah satu: absensi_uid (tautan nama otomatis WMS), user_id yang sama, atau email yang sama.
-- SUDAH di-apply ke prod 4 Des 2026 (migrasi absensi_pr_cl146_tarif_crew_live_otomatis); aman diulang.
-- Diuji (blok rollback): akun baru Live Commerce 100.000 -> 115.000 + jabatan keisi; akun baru gudang tetap;
-- akun Live yang dibuat sebelum 4 Des tetap; owner set balik 100.000 -> gak ditimpa; karyawan asli utuh.
-- Rollback: jalankan lagi isi fungsi versi 0010/PR-CL130 (cuma blok update jabatan).
CREATE OR REPLACE FUNCTION absensi.sinkron_jabatan_wms()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  n integer;
begin
  update absensi.karyawan k
     set jabatan = btrim(u.jabatan),
         updated_at = now()
    from wms.user_profiles u
   where u.absensi_uid is not null
     and u.absensi_uid in (k.firebase_uid, k.id::text, k.user_id::text)
     and nullif(btrim(u.jabatan), '') is not null
     and k.jabatan is distinct from btrim(u.jabatan);
  get diagnostics n = row_count;

  -- PR-CL146: tarif bawaan Crew Live (akun baru, sekali per orang).
  update absensi.karyawan k
     set base_harian = 115000,
         jabatan = coalesce(nullif(btrim(k.jabatan), ''), nullif(btrim(s.jabatan), '')),
         ekstra = coalesce(k.ekstra, '{}'::jsonb) || jsonb_build_object(
                    'tarif_live_otomatis', to_char(now() at time zone 'Asia/Jakarta', 'YYYY-MM-DD'),
                    'tarif_live_dari', coalesce(k.base_harian, 0)),
         updated_at = now()
    from (
      select distinct on (k2.id) k2.id as kid, u.jabatan
        from absensi.karyawan k2
        join wms.user_profiles u on u.active and u.divisi = 'Live Commerce'
        left join auth.users au on au.id = u.user_id
       where u.absensi_uid in (k2.firebase_uid, k2.id::text, k2.user_id::text)
          or u.user_id = k2.user_id
          or (au.email is not null and lower(au.email) = lower(k2.email))
       order by k2.id
    ) s
   where s.kid = k.id
     and not k.nonaktif
     and k.created_at >= timestamptz '2026-12-04 00:00:00+07'
     and coalesce(k.base_harian, 0) in (0, 100000)
     and k.pa_tarif_harian is null
     and not (coalesce(k.ekstra, '{}'::jsonb) ? 'tarif_live_otomatis');

  return n;
end;
$function$;

COMMENT ON FUNCTION absensi.sinkron_jabatan_wms() IS
  'Cron jam-an. (1) Jabatan Absensi ikut WMS. (2) PR-CL146: akun Absensi baru (>= 4 Des 2026) yang nyambung ke profil WMS divisi Live Commerce dan tarifnya masih bawaan (0/100.000) -> base_harian 115.000, sekali per orang (ekstra.tarif_live_otomatis).';
