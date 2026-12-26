-- Uji lokal kandidat 060 (kunci PKB setelah ACC tagihan, pembatalan nota, koreksi belanja, pencabutan RPC lama).
-- Urutan: migration 001–060, tests/73 (menyisakan PKB-T1 dengan tagihan aktual di-ACC 120000), lalu file ini.
-- Baris "OK" lulus; ERROR yang diharapkan ditandai "(harus ...)". Jalankan lewat tests/run_local.sh.
\set ON_ERROR_STOP 0
\set owner '00000000-0000-0000-0000-0000000000a1'
\set admin '00000000-0000-0000-0000-0000000000a2'
\set pkb '00000000-0000-0000-0000-0000000000b1'
\set line '00000000-0000-0000-0000-000000000012'
\set issue '00000000-0000-0000-0000-000000000051'
\set oil '60000000-0000-4000-8000-0000000000f1'
\set filter '60000000-0000-4000-8000-0000000000f2'
set session_replication_role = replica;
insert into djm.sparepart_products(id,name,name_key,unit) values
 ('60000000-0000-4000-8000-0000000000e1','Kampas Uji','kampas uji','pcs'),('60000000-0000-4000-8000-0000000000e2','Filter Uji','filter uji','pcs');
insert into djm.spareparts(id,product_id,sku,name,display_name,unit,active,master_status,unit_cost,selling_price,price_set_by,price_set_at,procurement_method) values
 (:'oil','60000000-0000-4000-8000-0000000000e1','SP-T60001','Kampas Uji','Kampas Uji','pcs',true,'active',50000,75000,:'owner',now(),'stock'),
 (:'filter','60000000-0000-4000-8000-0000000000e2','SP-T60002','Filter Uji','Filter Uji','pcs',true,'active',null,40000,:'owner',now(),'stock');
set session_replication_role = origin;
select djm.apply_stock_delta(:'oil',4,'opening_stock','spareparts',:'oil','t60-oil',:'owner','awal');
select djm.apply_stock_delta(:'filter',5,'opening_stock','spareparts',:'filter','t60-filter',:'owner','awal');

-- A. PKB terkunci setelah tagihan aktual di-ACC
set role authenticated;
select set_config('request.jwt.claim.sub',:'admin',false);
\echo --- A1 tambah pekerjaan lewat catatan servis (harus bill_approved)
select public.djm_save_workshop_record(:'pkb',gen_random_uuid(),'direct_request',null,null,null,null,array[]::uuid[],array['Ganti kampas tambahan'],array[]::text[]);
\echo --- A2 tambah pekerjaan langsung (harus bill_approved)
select public.djm_save_service_job(:'pkb',gen_random_uuid(),'create',null,null,'Ganti kampas tambahan',null,null);
reset role;
\echo --- A3 mutasi stok keluar (harus bill_approved)
insert into djm.pkb_stock_events(line_id,movement_id,qty,recorded_by,recorded_at,mechanics) values (:'line',gen_random_uuid(),1,:'admin',now(),'[]');
\echo --- A4 retur stok (harus bill_approved)
insert into djm.pkb_stock_events(line_id,original_issue_id,movement_id,qty,recorded_by,recorded_at,note,mechanics)
  values (:'line',:'issue',gen_random_uuid(),1,:'admin',now(),'retur','[]');
\echo --- A5 barang non-stok baru (harus bill_approved)
insert into djm.pkb_non_stock_items(job_id,label,unit,qty) select id,'Selang','pcs',1 from djm.service_jobs where service_order_id=:'pkb' limit 1;
select case when count(*)=0 then 'OK A6 tidak ada pekerjaan terbuka tersisa' else 'GAGAL A6' end
  from djm.service_jobs where service_order_id=:'pkb' and status<>'completed';

-- PKB lama: pekerjaan terbuka yang terlanjur ditambah sebelum 060, sudah lunas.
set session_replication_role = replica;
insert into djm.service_jobs(id,service_order_id,description,created_at) values ('60000000-0000-4000-8000-0000000000d1',:'pkb','Sisa lama',now());
set session_replication_role = origin;
set role authenticated;
select set_config('request.jwt.claim.sub',:'admin',false);
select case when r->>'receipt_number' is not null then 'OK A7 lunas menerbitkan kwitansi' else 'GAGAL A7 '||r::text end
  from public.djm_record_pkb_payment(:'pkb',gen_random_uuid(),'payment','120000','cash',null,null) r;
\echo --- A8 Admin menyerahkan kendaraan dengan pekerjaan terbuka (harus jobs_open)
select public.djm_release_pkb_vehicle(:'pkb',gen_random_uuid(),null);
select set_config('request.jwt.claim.sub',:'owner',false);
select case when r->>'status'='completed' then 'OK A9 Owner dapat menutup PKB lama' else 'GAGAL A9 '||r::text end
  from public.djm_release_pkb_vehicle(:'pkb',gen_random_uuid(),'Pekerjaan sisa dibatalkan') r;

-- B. Pembatalan nota yang sudah di-ACC
select set_config('request.jwt.claim.sub',:'admin',false);
select public.djm_create_counter_sale('60000000-0000-4000-8000-000000000001','Budi',null,null,
  jsonb_build_array(jsonb_build_object('sparepart_id',:'oil','qty','3')))->>'id' as sale \gset
select set_config('request.jwt.claim.sub',:'owner',false);
\echo --- B1 nota belum di-ACC (harus sale_decided)
select public.djm_cancel_counter_sale(:'sale',gen_random_uuid(),'Batal beli');
select public.djm_decide_counter_sale(:'sale',gen_random_uuid(),'approved',null,'[]',null,null)->>'status';
reset role;
select case when on_hand=1 then 'OK B2 ACC mengeluarkan stok' else 'GAGAL B2 '||on_hand end from djm.stock_balances where sparepart_id=:'oil';
set role authenticated;
select set_config('request.jwt.claim.sub',:'admin',false);
\echo --- B3 Admin membatalkan (harus 42501)
select public.djm_cancel_counter_sale(:'sale',gen_random_uuid(),'Batal beli');
select set_config('request.jwt.claim.sub',:'owner',false);
\echo --- B4 tanpa alasan (harus decision_invalid)
select public.djm_cancel_counter_sale(:'sale',gen_random_uuid(),' ');
select public.djm_cancel_counter_sale(:'sale','60000000-0000-4000-8000-000000000002','Batal beli')->>'status';
select case when r->>'status'='cancelled' then 'OK B5 kirim ulang kunci sama' else 'GAGAL B5' end
  from public.djm_cancel_counter_sale(:'sale','60000000-0000-4000-8000-000000000002','Batal beli') r;
\echo --- B6 bayar nota batal (harus sale_not_approved)
select public.djm_pay_counter_sale(:'sale',gen_random_uuid(),'cash',null,null);
select case when r->>'status'='cancelled' and r->>'cancel_note'='Batal beli' and r->>'cancelled_by'='Owner Uji' and r->'lines'->0->>'qty'='3.000'
  then 'OK B7 detail nota batal' else 'GAGAL B7 '||r::text end from public.djm_get_counter_sale(:'sale') r;
select case when (r->>'total')::int=1 and r->'items'->0->>'id'=:'sale' then 'OK B9 filter Dibatalkan' else 'GAGAL B9 '||r::text end
  from public.djm_list_counter_sales('cancelled','',20,0) r;
reset role;
select case when on_hand=4 then 'OK B8 stok kembali sekali' else 'GAGAL B8 '||on_hand end from djm.stock_balances where sparepart_id=:'oil';

-- C. Koreksi belanja yang sudah diterima
set role authenticated;
select set_config('request.jwt.claim.sub',:'admin',false);
select r->>'id' as b1 from public.djm_save_material_purchase(gen_random_uuid(),null,null,'received',current_date,null,'Toko Maju',null,
  jsonb_build_array(jsonb_build_object('sparepart_id',:'oil','qty','6','unit_cost','60000'),jsonb_build_object('sparepart_id',:'filter','qty','2','unit_cost','30000'))) r \gset
\echo --- C1 Admin membatalkan belanja diterima (harus 42501)
select public.djm_void_material_purchase(gen_random_uuid(),:'b1',1,'Salah jumlah');
select set_config('request.jwt.claim.sub',:'owner',false);
\echo --- C2 versi basi (harus material_version_stale)
select public.djm_void_material_purchase(gen_random_uuid(),:'b1',99,'Salah jumlah');
select (public.djm_get_material_purchase(:'b1')->>'version')::int as v1 \gset
select case when r->>'status'='cancelled' and r->>'received_at' is not null and r->>'cancel_note'='Salah jumlah'
  then 'OK C3 belanja dibatalkan' else 'GAGAL C3 '||r::text end
  from public.djm_void_material_purchase('60000000-0000-4000-8000-000000000003',:'b1',:v1,'Salah jumlah') r;
select case when r->>'status'='cancelled' then 'OK C4 kirim ulang kunci sama' else 'GAGAL C4' end
  from public.djm_void_material_purchase('60000000-0000-4000-8000-000000000003',:'b1',:v1,'Salah jumlah') r;
\echo --- C5 batalkan dua kali (harus material_state_invalid)
select public.djm_void_material_purchase(gen_random_uuid(),:'b1',:v1+1,'Lagi');
reset role;
select case when b.on_hand=4 and s.unit_cost=50000 then 'OK C6 stok dan modal lama kembali' else 'GAGAL C6 '||b.on_hand||' '||coalesce(s.unit_cost::text,'null') end
  from djm.spareparts s join djm.stock_balances b on b.sparepart_id=s.id where s.id=:'oil';
select case when b.on_hand=5 and s.unit_cost is null then 'OK C7 modal kosong kembali kosong' else 'GAGAL C7 '||b.on_hand||' '||coalesce(s.unit_cost::text,'null') end
  from djm.spareparts s join djm.stock_balances b on b.sparepart_id=s.id where s.id=:'filter';
-- Dua belanja: batalkan yang pertama; modal menyisakan rata-rata stok awal dan belanja kedua.
set role authenticated;
select r->>'id' as b2, r->>'version' as v2 from public.djm_save_material_purchase(gen_random_uuid(),null,null,'received',current_date,null,null,null,
  jsonb_build_array(jsonb_build_object('sparepart_id',:'oil','qty','4','unit_cost','70000'))) r \gset
select r->>'id' as b3, r->>'version' as v3 from public.djm_save_material_purchase(gen_random_uuid(),null,null,'received',current_date,null,null,null,
  jsonb_build_array(jsonb_build_object('sparepart_id',:'oil','qty','4','unit_cost','80000'))) r \gset
select public.djm_void_material_purchase(gen_random_uuid(),:'b2',:v2,'Ganda')->>'status';
reset role;
select case when abs(unit_cost-65000)<=0.02 then 'OK C8 modal = (4x50.000+4x80.000)/8' else 'GAGAL C8 '||unit_cost end from djm.spareparts where id=:'oil';
select djm.apply_stock_delta(:'oil',-6,'opname_adjustment','spareparts',:'oil','t60-pakai',:'owner','terpakai');
set role authenticated;
\echo --- C9 barang sudah terpakai (harus stock_insufficient)
select public.djm_void_material_purchase(gen_random_uuid(),:'b3',:v3,'Terpakai');
reset role;
select case when on_hand=2 then 'OK C10 penolakan tidak mengubah stok' else 'GAGAL C10 '||on_hand end from djm.stock_balances where sparepart_id=:'oil';

-- D. RPC lama tidak dapat dipanggil langsung; pemakai internalnya tetap SECURITY DEFINER.
select case when bool_and(not has_function_privilege('authenticated',p.oid,'EXECUTE') and not has_function_privilege('anon',p.oid,'EXECUTE')) and count(distinct p.proname)=12
  then 'OK D1 dua belas RPC lama dicabut' else 'GAGAL D1 '||count(distinct p.proname) end
from pg_proc p where p.pronamespace='public'::regnamespace and p.proname in ('djm_approve_invoice','djm_approve_stock_opname',
  'djm_due_oil_reminders','djm_list_service_orders','djm_list_spareparts','djm_move_part_rack','djm_owner_daily_summary','djm_resync_pkb_statuses',
  'djm_set_pkb_mechanics','djm_set_pkb_quote_owner_review','djm_record_oil_change','djm_transition_pkb_status');
select case when bool_and(prosecdef) then 'OK D2 pemanggil internal memakai hak pemilik' else 'GAGAL D2 '||string_agg(proname,', ') filter (where not prosecdef) end
from pg_proc where pronamespace in ('public'::regnamespace,'djm'::regnamespace)
  and prosrc ~ 'public\.djm_(approve_stock_opname|move_part_rack|record_oil_change|transition_pkb_status)';
