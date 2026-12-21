-- KANDIDAT 057 · Rencana rekomendasi dari hasil pengecekan (jenis pekerjaan + komponen).
-- STATUS: kandidat. Bergantung pada 027 (catatan bengkel), 034/045 (master jasa), 055 (nama tampilan sparepart).
-- Jangan dijalankan ke produksi tanpa izin eksplisit.
--
-- Disetujui pengguna 21 Desember 2026:
--  * Setiap rekomendasi perbaikan berisi deskripsi kerusakan, jenis pekerjaan dari Master Jasa (wajib),
--    dan daftar komponen yang diduga rusak: SKU dari Master Sparepart atau nama komponen bebas.
--  * Rekomendasi tetap menjadi satu pekerjaan PKB (lewat djm_save_workshop_record 027) sehingga alur
--    penawaran, persetujuan, dan pengerjaan tidak berubah. Rencana disimpan terpisah dan dipakai untuk
--    PDF Hasil Pemeriksaan (tanpa harga) dan isian awal penawaran.
BEGIN;
SET LOCAL lock_timeout='5s';

DO $pre$
BEGIN
  IF to_regprocedure('public.djm_save_workshop_record(uuid,uuid,text,uuid,integer,text,text,uuid[],text[],text[])') IS NULL
    OR NOT EXISTS (SELECT FROM information_schema.columns WHERE table_schema='djm' AND table_name='spareparts' AND column_name='display_name')
    OR NOT EXISTS (SELECT FROM information_schema.columns WHERE table_schema='djm' AND table_name='service_catalog' AND column_name='category') THEN
    RAISE EXCEPTION '057 memerlukan 027, 034/045, dan 055.';
  END IF;
END
$pre$;

-- 1. Skema additive.
CREATE TABLE djm.workshop_job_plans (
  job_id uuid PRIMARY KEY REFERENCES djm.service_jobs(id) ON DELETE RESTRICT,
  record_id uuid NOT NULL REFERENCES djm.workshop_records(id) ON DELETE RESTRICT,
  service_id uuid NOT NULL REFERENCES djm.service_catalog(id) ON DELETE RESTRICT,
  finding text CHECK (finding IS NULL OR char_length(finding) BETWEEN 1 AND 1500),
  summary text CHECK (summary IS NULL OR char_length(summary) BETWEEN 1 AND 1000), -- kondisi umum pengecekan (sama untuk satu catatan)
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX workshop_job_plans_record_idx ON djm.workshop_job_plans(record_id);
CREATE TABLE djm.workshop_job_plan_parts (
  job_id uuid NOT NULL REFERENCES djm.workshop_job_plans(job_id) ON DELETE RESTRICT,
  position integer NOT NULL CHECK (position BETWEEN 1 AND 30),
  sparepart_id uuid REFERENCES djm.spareparts(id) ON DELETE RESTRICT,
  label text CHECK (label IS NULL OR char_length(label) BETWEEN 1 AND 200),
  qty numeric(18,3) NOT NULL CHECK (qty>0 AND qty<=100000),
  PRIMARY KEY (job_id,position),
  CHECK ((sparepart_id IS NULL)<>(label IS NULL))
);
CREATE INDEX workshop_job_plan_parts_part_idx ON djm.workshop_job_plan_parts(sparepart_id) WHERE sparepart_id IS NOT NULL;
ALTER TABLE djm.workshop_job_plans ENABLE ROW LEVEL SECURITY;
ALTER TABLE djm.workshop_job_plan_parts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE djm.workshop_job_plans, djm.workshop_job_plan_parts FROM PUBLIC, anon, authenticated;

-- 2. Simpan catatan bengkel beserta rencana per rekomendasi.
-- p_groups: [{"service_id":uuid,"finding":text|null,"parts":[{"sparepart_id":uuid}|{"label":text},"qty":"1"]}]
CREATE FUNCTION public.djm_save_workshop_record_plan(
  p_pkb_id uuid, p_request_key uuid, p_source text, p_inspection_id uuid, p_inspection_version integer,
  p_summary text, p_mechanic_ids uuid[], p_groups jsonb, p_photos text[]
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' SET lock_timeout='5s' AS $$
DECLARE
  v_summary text:=nullif(btrim(p_summary,E' \t\n\r'),'');
  v_group jsonb; v_part jsonb; v_service djm.service_catalog; v_finding text; v_label text; v_qty numeric; v_part_id uuid;
  v_items text[]:=ARRAY[]::text[]; v_lines text[]:=ARRAY[]::text[]; v_suspects text[]:=ARRAY[]::text[];
  v_names text[]; v_findings text; v_suspected text; v_result jsonb; v_inner jsonb; v_job uuid; v_index integer:=0; v_position integer;
BEGIN
  PERFORM djm.require_staff();
  IF p_pkb_id IS NULL OR p_request_key IS NULL OR p_source NOT IN ('inspection','direct_request') OR p_groups IS NULL
    OR jsonb_typeof(p_groups)<>'array' OR jsonb_array_length(p_groups) NOT BETWEEN 1 AND 20
    OR char_length(v_summary)>1000 OR (p_source='direct_request' AND v_summary IS NOT NULL) THEN
    RAISE EXCEPTION 'Data catatan servis tidak valid.' USING ERRCODE='22023', DETAIL='workshop_record_input_invalid';
  END IF;
  v_result:=djm.workshop_request('save_workshop_record_plan',p_request_key,jsonb_build_array(
    p_pkb_id,p_source,p_inspection_id,p_inspection_version,v_summary,p_mechanic_ids,p_groups,
    (SELECT jsonb_agg(encode(sha256(convert_to(coalesce(photo,''),'UTF8')),'hex')) FROM unnest(p_photos) photo)));
  IF v_result IS NOT NULL THEN RETURN v_result; END IF;

  -- Validasi setiap rekomendasi dan susun teks untuk catatan 027.
  FOR v_group IN SELECT value FROM jsonb_array_elements(p_groups) LOOP
    v_index:=v_index+1;
    IF jsonb_typeof(v_group)<>'object' OR jsonb_typeof(v_group->'service_id') IS DISTINCT FROM 'string'
      OR (v_group ? 'parts' AND jsonb_typeof(v_group->'parts')<>'array') OR jsonb_array_length(coalesce(v_group->'parts','[]'))>30 THEN
      RAISE EXCEPTION 'Periksa rekomendasi %.',v_index USING ERRCODE='22023', DETAIL='workshop_record_input_invalid';
    END IF;
    SELECT * INTO v_service FROM djm.service_catalog WHERE id=(v_group->>'service_id')::uuid AND is_active;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Pilih jenis pekerjaan aktif dari Master Jasa (rekomendasi %).',v_index
        USING ERRCODE='22023', DETAIL='workshop_plan_service_invalid';
    END IF;
    v_finding:=nullif(btrim(v_group->>'finding',E' \t\n\r'),'');
    IF char_length(v_finding)>1500 OR (p_source='inspection' AND v_finding IS NULL) THEN
      RAISE EXCEPTION 'Isi deskripsi kerusakan (rekomendasi %).',v_index USING ERRCODE='22023', DETAIL='workshop_record_input_invalid';
    END IF;
    v_names:=ARRAY[]::text[];
    FOR v_part IN SELECT value FROM jsonb_array_elements(coalesce(v_group->'parts','[]')) LOOP
      v_label:=nullif(btrim(v_part->>'label',E' \t\n\r'),'');
      IF jsonb_typeof(v_part)<>'object' OR ((v_part->>'sparepart_id') IS NULL)=(v_label IS NULL)
        OR char_length(v_label)>200 OR coalesce(v_part->>'qty','1') !~ '^[0-9]{1,6}(\.[0-9]{1,3})?$'
        OR coalesce(v_part->>'qty','1')::numeric<=0 THEN
        RAISE EXCEPTION 'Periksa komponen pada rekomendasi %.',v_index USING ERRCODE='22023', DETAIL='workshop_record_input_invalid';
      END IF;
      IF v_label IS NULL THEN
        SELECT display_name INTO v_label FROM djm.spareparts WHERE id=(v_part->>'sparepart_id')::uuid AND active
          AND coalesce(master_status,'active')='active';
        IF NOT FOUND THEN
          RAISE EXCEPTION 'Sparepart pada rekomendasi % tidak aktif.',v_index USING ERRCODE='22023', DETAIL='workshop_plan_part_invalid';
        END IF;
      END IF;
      v_names:=array_append(v_names,v_label);
    END LOOP;
    v_items:=array_append(v_items,v_service.name);
    IF v_finding IS NOT NULL THEN v_lines:=array_append(v_lines,v_index||'. '||v_service.name||': '||v_finding); END IF;
    IF cardinality(v_names)>0 THEN v_suspects:=array_append(v_suspects,v_service.name||': '||array_to_string(v_names,', ')); END IF;
  END LOOP;
  IF p_source='inspection' THEN
    v_findings:=concat_ws(E'\n\n',v_summary,array_to_string(v_lines,E'\n'));
    v_suspected:=nullif(array_to_string(v_suspects,E'\n'),'');
    IF char_length(v_findings)>3000 OR char_length(v_suspected)>1500 THEN
      RAISE EXCEPTION 'Deskripsi kerusakan atau daftar komponen terlalu panjang.' USING ERRCODE='22023', DETAIL='workshop_record_input_invalid';
    END IF;
  END IF;

  v_inner:=public.djm_save_workshop_record(p_pkb_id,gen_random_uuid(),p_source,p_inspection_id,p_inspection_version,
    v_findings,v_suspected,coalesce(p_mechanic_ids,ARRAY[]::uuid[]),v_items,coalesce(p_photos,ARRAY[]::text[]));

  v_index:=0;
  FOR v_group IN SELECT value FROM jsonb_array_elements(p_groups) LOOP
    v_index:=v_index+1;
    v_job:=(v_inner->'job_ids'->>(v_index-1))::uuid;
    INSERT INTO djm.workshop_job_plans(job_id,record_id,service_id,finding,summary)
      VALUES (v_job,(v_inner->>'record_id')::uuid,(v_group->>'service_id')::uuid,nullif(btrim(v_group->>'finding',E' \t\n\r'),''),v_summary);
    v_position:=0;
    FOR v_part IN SELECT value FROM jsonb_array_elements(coalesce(v_group->'parts','[]')) LOOP
      v_position:=v_position+1;
      INSERT INTO djm.workshop_job_plan_parts(job_id,position,sparepart_id,label,qty)
        VALUES (v_job,v_position,(v_part->>'sparepart_id')::uuid,
          CASE WHEN v_part->>'sparepart_id' IS NULL THEN btrim(v_part->>'label',E' \t\n\r') END,
          coalesce(v_part->>'qty','1')::numeric);
    END LOOP;
  END LOOP;

  v_result:=v_inner;
  UPDATE djm.command_requests SET result_payload=result_payload||jsonb_build_object('result',v_result),completed_at=clock_timestamp()
    WHERE actor_user_id=auth.uid() AND command_name='save_workshop_record_plan' AND request_key=p_request_key;
  RETURN v_result;
END;
$$;

-- 3. Rencana per pekerjaan pada PKB (untuk PDF, riwayat, dan isian awal penawaran).
CREATE FUNCTION public.djm_list_workshop_plans(p_pkb_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
BEGIN
  PERFORM djm.require_staff();
  IF p_pkb_id IS NULL THEN RAISE EXCEPTION 'PKB tidak valid.' USING ERRCODE='22023'; END IF;
  IF NOT EXISTS (SELECT FROM djm.service_orders WHERE id=p_pkb_id) THEN
    RAISE EXCEPTION 'PKB tidak ditemukan.' USING ERRCODE='P0002';
  END IF;
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object(
      'job_id',p.job_id,'record_id',p.record_id,'source',r.source,'recorded_at',r.recorded_at,
      'description',j.description,'finding',p.finding,'summary',p.summary,
      'service',jsonb_build_object('id',c.id,'code',c.code,'name',c.name,'category',c.category,'active',c.is_active),
      'parts',coalesce((SELECT jsonb_agg(jsonb_build_object('sparepart_id',pp.sparepart_id,'sku',s.sku,
          'name',coalesce(s.display_name,pp.label),'unit',s.unit,'qty',pp.qty::text,'label',pp.label) ORDER BY pp.position)
        FROM djm.workshop_job_plan_parts pp LEFT JOIN djm.spareparts s ON s.id=pp.sparepart_id WHERE pp.job_id=p.job_id),'[]'::jsonb)
    ) ORDER BY r.recorded_at, i.position)
    FROM djm.workshop_job_plans p
    JOIN djm.service_jobs j ON j.id=p.job_id
    JOIN djm.workshop_records r ON r.id=p.record_id
    JOIN djm.workshop_record_items i ON i.job_id=p.job_id
    JOIN djm.service_catalog c ON c.id=p.service_id
    WHERE j.service_order_id=p_pkb_id),'[]'::jsonb);
END;
$$;

REVOKE ALL ON FUNCTION public.djm_save_workshop_record_plan(uuid,uuid,text,uuid,integer,text,uuid[],jsonb,text[]),
  public.djm_list_workshop_plans(uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.djm_save_workshop_record_plan(uuid,uuid,text,uuid,integer,text,uuid[],jsonb,text[]),
  public.djm_list_workshop_plans(uuid) TO authenticated;

NOTIFY pgrst,'reload schema';
COMMIT;
