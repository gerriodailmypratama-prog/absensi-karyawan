-- PR-CL147: pengajuan izin (gak masuk / setengah hari) dengan ACC Lead+.
-- Owner, 7 Des 2026: izin mendadak "lebih ke di absensi ... pengajuan izin ... sifatnya approval",
-- yang ACC "lead+ aja", "ini boleh pasang sih bro tp better pasang di absensi gak sih bukan di WMS".
-- Owner juga mutusin GAK ada poin telat dulu (jam masuk dibahas di meeting), jadi izin ini cuma
-- catatan resmi + ACC: gak ngubah gaji, rekap jam, atau poin apa pun.
--   * Karyawan ajukan: tanggal (hari ini s/d +30 hari), jenis (sakit / keluarga / lainnya), alasan wajib.
--     Diajukan buat hari ini / kemarin = ditandai "mendadak" (backdate maks 1 hari).
--   * Satu izin aktif (menunggu / disetujui) per orang per tanggal.
--   * ACC / tolak: aturan sama persis ACC lembur (lembur_boleh_acc_untuk): owner semua, SPV / Lead
--     (lembur_akses.bisa_acc) cuma divisi yang sama, gak boleh punya sendiri.
--   * Karyawan bisa batalin izinnya sendiri selama masih nunggu.
-- Additive: 1 tabel baru (RLS: baca punya sendiri / owner, tulis cuma lewat RPC) + 5 fungsi baru.
set lock_timeout = '5s';
set statement_timeout = '60s';

create table if not exists absensi.izin (
  id            uuid primary key default gen_random_uuid(),
  karyawan_id   uuid not null references absensi.karyawan(id),
  tanggal       date not null,
  jenis         text not null,
  alasan        text not null,
  mendadak      boolean not null default false,
  status        text not null default 'menunggu',
  diputus_oleh  uuid references absensi.karyawan(id),
  diputus_at    timestamptz,
  catatan_putus text,
  riwayat       jsonb not null default '[]'::jsonb,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'izin_status_cek') then
    alter table absensi.izin add constraint izin_status_cek
      check (status in ('menunggu', 'disetujui', 'ditolak', 'dibatalkan'));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'izin_jenis_cek') then
    alter table absensi.izin add constraint izin_jenis_cek
      check (jenis in ('sakit', 'keluarga', 'lainnya'));
  end if;
end $$;
create unique index if not exists izin_satu_aktif_idx
  on absensi.izin (karyawan_id, tanggal) where status in ('menunggu', 'disetujui');
create index if not exists izin_tanggal_idx on absensi.izin (tanggal);
create index if not exists izin_menunggu_idx on absensi.izin (created_at) where status = 'menunggu';
comment on table absensi.izin is 'PR-CL147: pengajuan izin karyawan, ACC Lead+ (aturan lembur_boleh_acc_untuk). Catatan resmi saja, gak ngubah gaji / rekap / poin.';

drop trigger if exists trg_izin_updated_at on absensi.izin;
create trigger trg_izin_updated_at before update on absensi.izin
  for each row execute function absensi.set_updated_at();

alter table absensi.izin enable row level security;
drop policy if exists izin_baca on absensi.izin;
create policy izin_baca on absensi.izin for select to authenticated
  using (karyawan_id = absensi.karyawan_saya() or absensi.is_owner());
revoke all on absensi.izin from anon, public;
grant select on absensi.izin to authenticated;
grant all on absensi.izin to service_role;

-- ------------------------------------------------------------------ karyawan
create or replace function absensi.izin_ajukan(p_tanggal date, p_jenis text, p_alasan text)
returns uuid language plpgsql security definer set search_path = absensi, pg_catalog as $$
declare
  v_saya uuid := absensi.karyawan_saya();
  v_hari date := (now() at time zone 'Asia/Jakarta')::date;
  v_al   text := nullif(left(btrim(coalesce(p_alasan, '')), 300), '');
  v_id   uuid;
begin
  if v_saya is null then raise exception 'Akun kamu belum terhubung ke data karyawan.'; end if;
  if exists (select 1 from absensi.karyawan k where k.id = v_saya and k.nonaktif) then
    raise exception 'Akun kamu sudah nonaktif.';
  end if;
  if p_tanggal is null or p_tanggal < v_hari - 1 or p_tanggal > v_hari + 30 then
    raise exception 'Tanggal izin cuma bisa kemarin sampai 30 hari ke depan.';
  end if;
  if p_jenis not in ('sakit', 'keluarga', 'lainnya') then raise exception 'Jenis izin tidak dikenal.'; end if;
  if v_al is null then raise exception 'Alasan izin wajib diisi.'; end if;
  if exists (select 1 from absensi.izin i where i.karyawan_id = v_saya and i.tanggal = p_tanggal
              and i.status in ('menunggu', 'disetujui')) then
    raise exception 'Kamu sudah punya izin buat tanggal itu.';
  end if;
  insert into absensi.izin (karyawan_id, tanggal, jenis, alasan, mendadak, riwayat)
  values (v_saya, p_tanggal, p_jenis, v_al, p_tanggal <= v_hari,
          jsonb_build_array(jsonb_build_object('aksi', 'ajukan', 'oleh', v_saya, 'at', now())))
  returning id into v_id;
  return v_id;
end $$;

create or replace function absensi.izin_batal_saya(p_id uuid)
returns text language plpgsql security definer set search_path = absensi, pg_catalog as $$
declare v_saya uuid := absensi.karyawan_saya();
begin
  update absensi.izin
     set status = 'dibatalkan',
         riwayat = riwayat || jsonb_build_array(jsonb_build_object('aksi', 'dibatalkan', 'oleh', v_saya, 'at', now()))
   where id = p_id and karyawan_id = v_saya and status = 'menunggu';
  if not found then raise exception 'Cuma izin kamu yang masih nunggu yang bisa dibatalin.'; end if;
  return 'dibatalkan';
end $$;

create or replace function absensi.izin_saya()
returns table (id uuid, tanggal date, jenis text, alasan text, mendadak boolean, status text,
               penyetuju text, catatan_putus text, created_at timestamptz)
language sql stable security definer set search_path = absensi, pg_catalog as $$
  select i.id, i.tanggal, i.jenis, i.alasan, i.mendadak, i.status, p.nama, i.catatan_putus, i.created_at
    from absensi.izin i left join absensi.karyawan p on p.id = i.diputus_oleh
   where i.karyawan_id = absensi.karyawan_saya()
     and i.tanggal >= (now() at time zone 'Asia/Jakarta')::date - 14
   order by i.tanggal desc, i.created_at desc
   limit 20
$$;

-- ------------------------------------------------------------------ Lead+ / owner
-- Izin yang bisa diputus orang ini: yang nunggu (semua tanggal) + yang sudah diputus 3 hari terakhir.
create or replace function absensi.izin_antrian()
returns table (id uuid, karyawan text, tanggal date, jenis text, alasan text, mendadak boolean,
               status text, penyetuju text, catatan_putus text, created_at timestamptz)
language sql stable security definer set search_path = absensi, pg_catalog as $$
  select i.id, k.nama, i.tanggal, i.jenis, i.alasan, i.mendadak, i.status, p.nama, i.catatan_putus, i.created_at
    from absensi.izin i
    join absensi.karyawan k on k.id = i.karyawan_id
    left join absensi.karyawan p on p.id = i.diputus_oleh
   where absensi.lembur_boleh_acc_untuk(absensi.karyawan_saya(), i.karyawan_id)
     and (i.status = 'menunggu'
          or (i.status in ('disetujui', 'ditolak') and i.diputus_at > now() - interval '3 days'))
   order by (i.status = 'menunggu') desc, i.tanggal, i.created_at
   limit 60
$$;

create or replace function absensi.izin_putus(p_id uuid, p_setuju boolean, p_catatan text default null)
returns text language plpgsql security definer set search_path = absensi, pg_catalog as $$
declare
  v_saya uuid := absensi.karyawan_saya();
  v_i    absensi.izin%rowtype;
  v_baru text := case when p_setuju then 'disetujui' else 'ditolak' end;
  v_cat  text := nullif(left(btrim(coalesce(p_catatan, '')), 300), '');
begin
  if v_saya is null or not absensi.lembur_boleh_acc(v_saya) then
    raise exception 'Hanya Lead, SPV, atau owner yang bisa ACC izin.';
  end if;
  select * into v_i from absensi.izin where id = p_id for update;
  if not found then raise exception 'Izin tidak ditemukan.'; end if;
  if v_i.karyawan_id = v_saya then raise exception 'Tidak bisa ACC / tolak izin sendiri.'; end if;
  if not absensi.lembur_boleh_acc_untuk(v_saya, v_i.karyawan_id) then
    raise exception 'Beda divisi: izin ini cuma bisa diputus Lead / Head divisinya (atau owner).';
  end if;
  if v_i.status <> 'menunggu' then raise exception 'Izin ini sudah diputus atau dibatalin.'; end if;
  update absensi.izin
     set status = v_baru, diputus_oleh = v_saya, diputus_at = now(), catatan_putus = v_cat,
         riwayat = riwayat || jsonb_build_array(jsonb_build_object('aksi', v_baru, 'oleh', v_saya, 'at', now(), 'catatan', v_cat))
   where id = p_id;
  return v_baru;
end $$;

revoke all on function absensi.izin_ajukan(date, text, text) from public, anon;
revoke all on function absensi.izin_batal_saya(uuid) from public, anon;
revoke all on function absensi.izin_saya() from public, anon;
revoke all on function absensi.izin_antrian() from public, anon;
revoke all on function absensi.izin_putus(uuid, boolean, text) from public, anon;
grant execute on function absensi.izin_ajukan(date, text, text) to authenticated;
grant execute on function absensi.izin_batal_saya(uuid) to authenticated;
grant execute on function absensi.izin_saya() to authenticated;
grant execute on function absensi.izin_antrian() to authenticated;
grant execute on function absensi.izin_putus(uuid, boolean, text) to authenticated;
