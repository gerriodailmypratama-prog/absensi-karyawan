-- PR-CL156: rincian per nota buat baris "🛍 belanja Rp ... · N nota" di Payroll.
-- Owner, 31 Des 2026: "Nota untuk belanja ini yang di absensi kalau bisa sih bisa kebuka ya.
-- Jadi detailnya apa. Jadi biar nggak salah gitu."
--
-- Sebelumnya baris itu cuma punya tooltip (di HP / Fold gak muncul) dan isinya nama barang
-- digabung tanpa ukuran. Fungsi ini BACA DOANG: dikasih daftar kode nota, balikin tiap notanya
-- dengan barang per baris (nama, ukuran, jumlah, harga staff, total baris).
--
--   * Cuma nota belanja staff (wms.shopping_notas.jenis = 'staff').
--   * Owner lihat semua; karyawan cuma nota miliknya sendiri (sama dengan belanja_potong_gaji()).
--   * HARGA MODAL (hpp_unit) TIDAK PERNAH ikut. Yang keluar cuma harga yang dibayar staff.
--   * Nota yang sudah dihapus / ganti cara bayar di WMS tetap dibalikin dengan tandanya, supaya
--     layar bisa bilang "nota ini sekarang beda di WMS" buat slip yang sudah telanjur dibayar.
--   * Gak ada yang ditulis: angka gaji, nota, dan payroll tidak berubah.
set lock_timeout = '5s';
set statement_timeout = '60s';

create or replace function absensi.belanja_nota_rinci(p_codes text[])
returns jsonb language sql stable security definer set search_path to 'absensi', 'pg_catalog' as $$
  select coalesce(jsonb_agg(jsonb_build_object(
           'code', s.code,
           'karyawan_id', x.kid,
           'tanggal', (s.created_at at time zone 'Asia/Jakarta')::date,
           'jam', to_char(s.created_at at time zone 'Asia/Jakarta', 'HH24:MI'),
           'jumlah', round(coalesce(s.lunas_nominal, s.total))::integer,
           'subtotal', round(coalesce(s.subtotal, 0))::integer,
           'diskon', round(coalesce(s.discount, 0))::integer,
           'ongkir', round(coalesce(s.ongkir, 0))::integer,
           'pic', s.pic_name,
           'status', s.status,
           'metode', s.bayar_metode,
           'dihapus', s.deleted_at is not null,
           'baris', (select coalesce(jsonb_agg(jsonb_build_object(
                              'nama', l.name, 'ukuran', l.size_label, 'qty', l.qty,
                              'harga', round(coalesce(l.unit_price, 0))::integer,
                              'total', round(coalesce(l.line_total, 0))::integer,
                              'level', l.level_text)
                            order by l.line_no), '[]'::jsonb)
                       from wms.shopping_nota_lines l where l.nota_id = s.id))
         order by s.created_at, s.code), '[]'::jsonb)
    from wms.shopping_notas s
   cross join lateral (select absensi.fn_karyawan_dari_user(s.staff_user_id) as kid) x
   where s.code = any ((coalesce(p_codes, '{}'::text[]))[1:60])
     and s.jenis = 'staff'
     and x.kid is not null
     and (absensi.is_owner() or x.kid = absensi.karyawan_saya());
$$;

revoke all on function absensi.belanja_nota_rinci(text[]) from public, anon;
grant execute on function absensi.belanja_nota_rinci(text[]) to authenticated;
