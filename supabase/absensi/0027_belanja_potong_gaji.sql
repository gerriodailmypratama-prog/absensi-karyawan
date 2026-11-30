-- PR-CL145: belanja staff "potong gaji" (WMS /shopping) nyambung otomatis ke Payroll.
-- Owner, 1 Des 2026: "harusnya sambungin masuk payroll" + "potongan harus di gajian terdekat".
-- Sebelumnya angka potong gaji cuma direkap di WMS dan harus diketik ulang ke kolom Potongan —
-- gaji Oktober 2026 kebayar penuh padahal ada Rp1.657.600 potong gaji yang gak pernah nyebrang.
--
-- Cara kerja (TANPA nyalin baris, jadi gak bisa dobel / ketinggalan):
--   * Sumber tetap wms.shopping_notas (jenis staff, bayar_metode potong_gaji, gak dihapus).
--   * Nota "udah kepotong" = kodenya tercatat di slip gaji yang sudah dibayar
--     (absensi.payroll_status.slip->'belanjaNota'). Lunas dibatalin -> otomatis balik "belum".
--   * Nota yang belum kepotong SELALU nempel ke gajian terdekat karyawan itu
--     (fn_gajian_terdekat). Kelewat satu gajian -> otomatis geser ke gajian berikutnya.
--   * Aplikasi baca lewat absensi.belanja_potong_gaji(): owner lihat semua, karyawan cuma punyanya.
set lock_timeout = '5s';
set statement_timeout = '60s';

-- Payroll bulan X = tanggal 26 (X-1) s/d 25 X (sama dengan js/owner.js).
create or replace function absensi.fn_periode_tanggal(p_tgl date)
returns text language sql immutable as $$
  select to_char(date_trunc('month', p_tgl::timestamp)
         + case when extract(day from p_tgl) >= 26 then interval '1 month' else interval '0' end, 'YYYY-MM');
$$;

create or replace function absensi.fn_periode_geser(p_periode text, p_bulan integer)
returns text language sql immutable as $$
  select to_char(to_date(p_periode || '-01', 'YYYY-MM-DD')::timestamp + make_interval(months => p_bulan), 'YYYY-MM');
$$;

-- Akun WMS -> baris karyawan. Biasanya user_id sama; ada yang beda akun login (Restu) -> cocokin email.
create or replace function absensi.fn_karyawan_dari_user(p_user uuid)
returns uuid language sql stable security definer set search_path to 'absensi', 'pg_catalog' as $$
  select coalesce(
    (select k.id from absensi.karyawan k where k.user_id = p_user),
    (select k.id
       from absensi.karyawan k
       join auth.users u on u.id = p_user
      where u.email is not null
        and (lower(k.email) = lower(u.email)
             or lower(u.email) in (select lower(x) from unnest(coalesce(k.email_lain, '{}'::text[])) x))
      order by k.nonaktif, k.created_at
      limit 1));
$$;

-- Gajian terdekat = payroll pertama yang belum dibayar buat karyawan itu, tapi gak pernah lebih
-- tua dari payroll yang bukunya baru ditutup (biar gak nyangkut di bulan lama yang gak dibuka lagi).
create or replace function absensi.fn_gajian_terdekat(p_karyawan uuid)
returns text language sql stable security definer set search_path to 'absensi', 'pg_catalog' as $$
  with t as (
    select absensi.fn_periode_geser(absensi.fn_periode_tanggal((now() at time zone 'Asia/Jakarta')::date), -1) as lalu,
           (select max(ps.periode) from absensi.payroll_status ps
             where ps.karyawan_id = p_karyawan and ps.status = 'dibayar') as terakhir_dibayar,
           (select k.tanggal_masuk from absensi.karyawan k where k.id = p_karyawan) as masuk
  )
  select greatest(coalesce(absensi.fn_periode_geser(t.terakhir_dibayar, 1), absensi.fn_periode_tanggal(t.masuk), t.lalu), t.lalu)
    from t;
$$;

-- Inti: semua nota potong gaji + statusnya. p_nota diisi = satu nota aja (dipakai WMS per nota).
create or replace function absensi.fn_belanja_potong(p_nota uuid default null)
returns table (nota_id uuid, code text, staff_user_id uuid, karyawan_id uuid, periode text,
               dibayar boolean, jumlah integer, tanggal date, barang text)
language sql stable security definer set search_path to 'absensi', 'pg_catalog' as $$
  with n as (
    select s.id, s.code, s.staff_user_id, s.potong_periode,
           round(coalesce(s.lunas_nominal, s.total))::integer as jumlah,
           (s.created_at at time zone 'Asia/Jakarta')::date as tanggal,
           absensi.fn_karyawan_dari_user(s.staff_user_id) as kid
      from wms.shopping_notas s
     where s.deleted_at is null
       and s.jenis = 'staff'
       and s.bayar_metode = 'potong_gaji'
       and s.status in ('lunas', 'keluar')
       and (p_nota is null or s.id = p_nota)
  )
  select n.id, n.code, n.staff_user_id, n.kid,
         coalesce(sl.periode, case when n.kid is not null then absensi.fn_gajian_terdekat(n.kid) end, n.potong_periode),
         sl.periode is not null,
         n.jumlah, n.tanggal,
         (select string_agg(l.name || case when l.qty > 1 then ' x' || l.qty else '' end, ', ' order by l.line_no)
            from wms.shopping_nota_lines l where l.nota_id = n.id)
    from n
    left join lateral (
      select min(ps.periode) as periode
        from absensi.payroll_status ps
       where ps.karyawan_id = n.kid
         and ps.status = 'dibayar'
         and jsonb_typeof(ps.slip -> 'belanjaNota') = 'array'
         and ps.slip -> 'belanjaNota' ? n.code
    ) sl on true;
$$;

-- Yang dibaca aplikasi Absensi: nota yang BELUM kepotong, per karyawan, dengan gajian tujuannya.
create or replace function absensi.belanja_potong_gaji()
returns jsonb language sql stable security definer set search_path to 'absensi', 'pg_catalog' as $$
  select coalesce(jsonb_agg(jsonb_build_object(
           'karyawan_id', b.karyawan_id, 'periode', b.periode, 'code', b.code,
           'jumlah', b.jumlah, 'tanggal', b.tanggal, 'barang', b.barang)
         order by b.tanggal, b.code), '[]'::jsonb)
    from absensi.fn_belanja_potong() b
   where not b.dibayar
     and b.karyawan_id is not null
     and (absensi.is_owner() or b.karyawan_id = absensi.karyawan_saya());
$$;

revoke all on function absensi.fn_karyawan_dari_user(uuid) from public, anon, authenticated;
revoke all on function absensi.fn_gajian_terdekat(uuid) from public, anon, authenticated;
revoke all on function absensi.fn_belanja_potong(uuid) from public, anon, authenticated;
revoke all on function absensi.belanja_potong_gaji() from public, anon;
grant execute on function absensi.belanja_potong_gaji() to authenticated;
