-- Uji lokal kandidat 064 (modal terkunci saat barang keluar, riwayat harga). Bukan untuk produksi.
-- Urutan: 001–063, 89_cost_lock_and_price_history_seed_local.sql, 064, lalu file ini.
\set ON_ERROR_STOP 0
\set owner '64000000-0000-4000-8000-0000000000a1'
\set admin '64000000-0000-4000-8000-0000000000a2'
\set part '64000000-0000-4000-8000-0000000000f1'
select case when (select count(*)=1 and bool_and(unit_cost is null) from djm.stock_movements)
  and (select on_hand from djm.stock_balances where sparepart_id=:'part')=10
  then 'OK 1 mutasi dan stok lama tidak berubah' else 'GAGAL 1' end;
select case when count(*)=1 and bool_and(source='initial' and new_cost=50000 and new_price=75000 and old_price is null)
  then 'OK 2 harga lama tercatat sebagai riwayat awal' else 'GAGAL 2' end from djm.sparepart_price_history;

select djm.apply_stock_delta(:'part',-2,'cash_sale_out','spareparts',:'part','t64-out-1',:'owner','keluar 1');
set role authenticated;
select set_config('request.jwt.claim.sub',:'owner',false);
select public.djm_set_sparepart_prices(:'part',1,60000,90000,'Harga baru',false) is not null as saved \gset
reset role;
select djm.apply_stock_delta(:'part',-1,'cash_sale_out','spareparts',:'part','t64-out-2',:'owner','keluar 2');
select djm.apply_stock_delta(:'part',1,'return_in','spareparts',:'part','t64-in',:'owner','masuk');
select case when (select unit_cost from djm.stock_movements where idempotency_key='t64-out-1')=50000
  and (select unit_cost from djm.stock_movements where idempotency_key='t64-out-2')=60000
  and (select unit_cost from djm.stock_movements where idempotency_key='t64-in') is null
  then 'OK 3 modal terkunci per barang keluar dan tidak ikut harga baru' else 'GAGAL 3' end;

-- Belanja 8 @ 70.000 atas sisa 8 @ 60.000 → modal rata-rata 65.000 tanpa mengubah harga jual.
set role authenticated;
select set_config('request.jwt.claim.sub',:'admin',false);
select public.djm_save_material_purchase('64000000-0000-4000-8000-000000000101',null,null,'received',current_date,null,'Toko',null,
  jsonb_build_array(jsonb_build_object('sparepart_id',:'part','qty','8','unit_cost','70000'))) is not null as bought \gset
\echo --- 4 Admin membaca riwayat berisi modal (harus 42501)
select public.djm_list_sparepart_price_history(:'part');
select set_config('request.jwt.claim.sub',:'owner',false);
select case when jsonb_array_length(h)=3 and h->0->>'source'='purchase' and (h->0->>'new_cost')::numeric=65000
    and (h->0->>'old_price')::numeric=90000 and (h->0->>'new_price')::numeric=90000 and h->0->>'actor'='Admin Uji'
    and h->1->>'source'='manual' and (h->1->>'old_price')::numeric=75000 and h->1->>'actor'='Owner Uji' and h->2->>'source'='initial'
  then 'OK 5 riwayat memuat sumber, pelaku, harga sebelum dan sesudah' else 'GAGAL 5 '||h::text end
from public.djm_list_sparepart_price_history(:'part') h;
reset role;
update djm.spareparts set minimum_stock=3 where id=:'part';
select case when count(*)=3 then 'OK 6 perubahan selain harga tidak dicatat' else 'GAGAL 6' end from djm.sparepart_price_history;
\echo --- 7 menghapus riwayat (harus 55000)
delete from djm.sparepart_price_history;
\echo --- 8 mengubah riwayat (harus 55000)
update djm.sparepart_price_history set new_price=1;
set role anon;
\echo --- 9 tanpa login (harus 42501)
select public.djm_list_sparepart_price_history(:'part');
reset role;
