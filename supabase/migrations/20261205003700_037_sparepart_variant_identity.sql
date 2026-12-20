-- Kandidat 037. Terapkan hanya pada fixture sebelum persetujuan produksi.
BEGIN;
SET LOCAL lock_timeout = '5s';

ALTER TABLE djm.spareparts
  ADD COLUMN specification text CHECK (length(specification)<=200),
  ADD COLUMN variant_key text,
  ADD CONSTRAINT spareparts_variant_key_unique UNIQUE (variant_key) DEFERRABLE INITIALLY DEFERRED;

ALTER TABLE djm.sparepart_vehicle_models
  ADD COLUMN verified boolean NOT NULL DEFAULT false,
  ADD COLUMN year_from integer CHECK (year_from BETWEEN 1900 AND 2200),
  ADD COLUMN year_to integer CHECK (year_to BETWEEN 1900 AND 2200),
  ADD COLUMN engine_type text CHECK (length(engine_type)<=100),
  ADD COLUMN vehicle_variant text CHECK (length(vehicle_variant)<=100),
  ADD CONSTRAINT sparepart_fitment_year_range CHECK (year_from<=year_to);

CREATE FUNCTION djm.sparepart_variant_key(p_brand uuid,p_number text,p_spec text) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = '' AS $$
  SELECT CASE WHEN p_brand IS NOT NULL AND nullif(btrim(p_number),'') IS NOT NULL THEN
    jsonb_build_array(p_brand,lower(regexp_replace(btrim(p_number),'[[:space:]]+',' ','g')),
      lower(regexp_replace(btrim(coalesce(p_spec,'')),'[[:space:]]+',' ','g')))::text END
$$;

CREATE FUNCTION djm.set_sparepart_variant_key() RETURNS trigger
LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF TG_OP='INSERT' OR (NEW.brand_id,NEW.part_number,NEW.specification)
    IS DISTINCT FROM (OLD.brand_id,OLD.part_number,OLD.specification) THEN
    NEW.variant_key := djm.sparepart_variant_key(NEW.brand_id,NEW.part_number,NEW.specification);
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER set_sparepart_variant_key BEFORE INSERT OR UPDATE OF brand_id,part_number,specification
  ON djm.spareparts FOR EACH ROW EXECUTE FUNCTION djm.set_sparepart_variant_key();

CREATE FUNCTION djm.check_legacy_sparepart_variant() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_key text; v_brand uuid;
BEGIN
  -- Check the final identity, since the existing save may assign brand and spec in separate statements.
  SELECT variant_key,brand_id INTO v_key,v_brand FROM djm.spareparts WHERE id=NEW.id;
  IF v_key IS NOT NULL AND EXISTS (
    SELECT 1 FROM djm.spareparts
    WHERE id<>NEW.id AND variant_key IS NULL AND brand_id=v_brand
      AND djm.sparepart_variant_key(brand_id,part_number,specification)=v_key
  ) THEN
    RAISE EXCEPTION 'Varian sparepart sudah terdaftar.' USING ERRCODE='23505',CONSTRAINT='spareparts_variant_key_unique';
  END IF;
  RETURN NULL;
END;
$$;

CREATE CONSTRAINT TRIGGER check_legacy_sparepart_variant AFTER INSERT OR UPDATE OF brand_id,part_number,specification
  ON djm.spareparts DEFERRABLE INITIALLY DEFERRED FOR EACH ROW
  WHEN (NEW.variant_key IS NOT NULL) EXECUTE FUNCTION djm.check_legacy_sparepart_variant();

CREATE FUNCTION djm.sparepart_fitment_fields(p djm.sparepart_vehicle_models) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT jsonb_build_object('verified',p.verified,'year_from',p.year_from,'year_to',p.year_to,
    'engine_type',p.engine_type,'vehicle_variant',p.vehicle_variant)
$$;

CREATE OR REPLACE FUNCTION djm.sparepart_edit_references(p_id uuid) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT jsonb_build_object(
    'suppliers',ARRAY(SELECT supplier_id FROM djm.sparepart_suppliers WHERE sparepart_id=p_id ORDER BY supplier_id),
    'models',ARRAY(SELECT vehicle_model_id FROM djm.sparepart_vehicle_models WHERE sparepart_id=p_id ORDER BY vehicle_model_id),
    'fitments',coalesce((SELECT jsonb_object_agg(m.vehicle_model_id,djm.sparepart_fitment_fields(m))
      FROM djm.sparepart_vehicle_models m WHERE m.sparepart_id=p_id),'{}'::jsonb))
$$;

CREATE FUNCTION djm.apply_sparepart_variant(p_id uuid,p_brand uuid,p_spec text,p_fitments jsonb) RETURNS void
LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  v_spec text := nullif(btrim(p_spec),'');
  v_before jsonb;
  v_after jsonb;
  v_count integer;
BEGIN
  IF length(v_spec)>200 OR jsonb_typeof(p_fitments) IS DISTINCT FROM 'array' OR jsonb_array_length(p_fitments)>100 THEN
    RAISE EXCEPTION 'Data varian atau kompatibilitas tidak valid.' USING ERRCODE='22023';
  END IF;
  SELECT count(*) INTO v_count FROM djm.sparepart_vehicle_models WHERE sparepart_id=p_id;
  IF v_count<>jsonb_array_length(p_fitments) OR EXISTS (
    SELECT 1 FROM jsonb_to_recordset(p_fitments) AS x(model_id uuid,verified boolean)
    LEFT JOIN djm.sparepart_vehicle_models m ON m.sparepart_id=p_id AND m.vehicle_model_id=x.model_id
    WHERE m.vehicle_model_id IS NULL OR x.verified IS NULL
  ) OR v_count<>(SELECT count(DISTINCT model_id) FROM jsonb_to_recordset(p_fitments) AS x(model_id uuid)) THEN
    RAISE EXCEPTION 'Kompatibilitas harus merujuk ke model kendaraan yang dipilih.' USING ERRCODE='22023';
  END IF;

  SELECT jsonb_build_object('brand_id',brand_id,'specification',specification,
    'fitments',djm.sparepart_edit_references(id)->'fitments') INTO STRICT v_before FROM djm.spareparts WHERE id=p_id;

  UPDATE djm.sparepart_vehicle_models m SET verified=x.verified,year_from=x.year_from,year_to=x.year_to,
    engine_type=nullif(btrim(x.engine_type),''),vehicle_variant=nullif(btrim(x.vehicle_variant),'')
  FROM jsonb_to_recordset(p_fitments) AS x(model_id uuid,verified boolean,year_from integer,year_to integer,engine_type text,vehicle_variant text)
  WHERE m.sparepart_id=p_id AND m.vehicle_model_id=x.model_id
    AND (m.verified,m.year_from,m.year_to,m.engine_type,m.vehicle_variant)
      IS DISTINCT FROM (x.verified,x.year_from,x.year_to,nullif(btrim(x.engine_type),''),nullif(btrim(x.vehicle_variant),''));

  v_after := jsonb_build_object('brand_id',p_brand,'specification',v_spec,
    'fitments',djm.sparepart_edit_references(p_id)->'fitments');
  IF v_before IS DISTINCT FROM v_after THEN
    UPDATE djm.spareparts SET brand_id=p_brand,specification=v_spec,updated_at=clock_timestamp() WHERE id=p_id;
    INSERT INTO djm.audit_logs(actor_user_id,action,entity_type,entity_id,before_data,after_data)
    VALUES(auth.uid(),'sparepart_variant_edited','sparepart',p_id,v_before,v_after);
  END IF;
END;
$$;

CREATE FUNCTION public.djm_register_sparepart_variant(
  p_request_key uuid,p_name text,p_unit text,p_procurement_method text,p_brand_id uuid,
  p_part_number text,p_category text,p_rack_id uuid,p_supplier_ids uuid[],p_vehicle_model_ids uuid[],
  p_specification text,p_fitments jsonb,p_unit_cost numeric DEFAULT NULL,p_selling_price numeric DEFAULT NULL,
  p_confirm_free boolean DEFAULT false,p_opening_stock numeric DEFAULT NULL,p_opening_verified boolean DEFAULT false
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' SET lock_timeout = '5s' AS $$
DECLARE
  v_actor uuid := auth.uid();
  v_command constant text := 'register_sparepart_variant';
  v_hash text := encode(sha256(convert_to(jsonb_build_array(p_name,p_unit,p_procurement_method,p_brand_id,
    p_part_number,p_category,p_rack_id,p_supplier_ids,p_vehicle_model_ids,p_specification,p_fitments,
    trim_scale(p_unit_cost),trim_scale(p_selling_price),p_confirm_free,trim_scale(p_opening_stock),p_opening_verified)::text,'UTF8')),'hex');
  v_result jsonb;
BEGIN
  PERFORM djm.require_staff();
  v_result := djm.inventory_command_replay(v_actor,v_command,p_request_key,v_hash);
  IF v_result IS NOT NULL THEN RETURN v_result; END IF;

  PERFORM djm.inventory_command_replay(v_actor,'register_inventory_sparepart',p_request_key,'');
  v_result := public.djm_register_inventory_sparepart(p_request_key,p_name,p_unit,p_procurement_method,
    p_part_number,p_category,p_rack_id,p_supplier_ids,p_vehicle_model_ids,p_unit_cost,p_selling_price,
    p_confirm_free,p_opening_stock,p_opening_verified);
  PERFORM djm.apply_sparepart_variant((v_result->>'id')::uuid,p_brand_id,p_specification,p_fitments);
  v_result := v_result||jsonb_build_object('brand_id',p_brand_id);
  UPDATE djm.command_requests SET result_payload=jsonb_build_object('fingerprint',v_hash,'result',v_result),completed_at=clock_timestamp()
  WHERE actor_user_id=v_actor AND command_name=v_command AND request_key=p_request_key;
  RETURN v_result;
END;
$$;

CREATE FUNCTION public.djm_save_sparepart_variant(
  p_request_key uuid,p_sparepart_id uuid,p_edit_token text,p_name text,p_unit text,p_procurement_method text,
  p_part_number text,p_category text,p_brand_id uuid,p_rack_id uuid,p_minimum_stock numeric,
  p_supplier_ids uuid[],p_vehicle_model_ids uuid[],p_unit_cost numeric,p_selling_price numeric,
  p_confirm_free boolean,p_change_reason text,p_counted_stock numeric,p_stock_revision bigint,p_stock_reason text,
  p_opening_verified boolean,p_reactivate_rejected boolean,p_specification text,p_fitments jsonb
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' SET lock_timeout = '5s' AS $$
DECLARE
  v_actor uuid := auth.uid();
  v_command constant text := 'save_sparepart_variant';
  v_hash text := encode(sha256(convert_to(jsonb_build_array(p_sparepart_id,p_edit_token,p_name,p_unit,p_procurement_method,
    p_part_number,p_category,p_brand_id,p_rack_id,trim_scale(p_minimum_stock),p_supplier_ids,p_vehicle_model_ids,
    trim_scale(p_unit_cost),trim_scale(p_selling_price),p_confirm_free,p_change_reason,trim_scale(p_counted_stock),
    p_stock_revision,p_stock_reason,p_opening_verified,p_reactivate_rejected,p_specification,p_fitments)::text,'UTF8')),'hex');
  v_result jsonb;
BEGIN
  PERFORM djm.require_staff(ARRAY['owner']);
  v_result := djm.inventory_command_replay(v_actor,v_command,p_request_key,v_hash);
  IF v_result IS NOT NULL THEN RETURN v_result; END IF;

  PERFORM djm.inventory_command_replay(v_actor,'save_sparepart_edit',p_request_key,'');
  v_result := public.djm_save_sparepart_edit(p_request_key,p_sparepart_id,p_edit_token,p_name,p_unit,p_procurement_method,
    p_part_number,p_category,p_brand_id,p_rack_id,p_minimum_stock,p_supplier_ids,p_vehicle_model_ids,p_unit_cost,p_selling_price,
    p_confirm_free,p_change_reason,p_counted_stock,p_stock_revision,p_stock_reason,p_opening_verified,p_reactivate_rejected);
  PERFORM djm.apply_sparepart_variant(p_sparepart_id,p_brand_id,p_specification,p_fitments);
  UPDATE djm.command_requests SET result_payload=jsonb_build_object('fingerprint',v_hash,'result',v_result),completed_at=clock_timestamp()
  WHERE actor_user_id=v_actor AND command_name=v_command AND request_key=p_request_key;
  RETURN v_result;
END;
$$;

-- Same staff-only catalogue reference; brand creation and editing still require Owner.
CREATE OR REPLACE FUNCTION public.djm_list_sparepart_brands() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  PERFORM djm.require_staff();
  RETURN (SELECT coalesce(jsonb_agg(jsonb_build_object('id',id,'name',name) ORDER BY name,id),'[]'::jsonb)
    FROM djm.part_brands);
END;
$$;

CREATE FUNCTION public.djm_get_procurement_pkb_vehicle(p_number text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  PERFORM djm.require_staff();
  RETURN (
    SELECT jsonb_build_object('model_id',m.id,'vehicle_name',concat_ws(' ',coalesce(b.name,v.make),coalesce(m.name,v.model)),
      'year',v.production_year)
    FROM djm.service_orders s JOIN djm.vehicles v ON v.id=s.vehicle_id
    LEFT JOIN djm.vehicle_models m ON m.id=v.model_id
    LEFT JOIN djm.vehicle_brands b ON b.id=m.brand_id
    WHERE s.order_number=nullif(btrim(p_number),'')
  );
END;
$$;

-- Only new request versions take a snapshot. Older rows retain their existing name and SKU.
ALTER TABLE djm.procurement_items ADD COLUMN variant jsonb;

CREATE FUNCTION djm.snapshot_procurement_variant() RETURNS trigger
LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  SELECT jsonb_build_object('brand',b.name,'part_number',p.part_number,'specification',p.specification)
  INTO STRICT NEW.variant FROM djm.spareparts p LEFT JOIN djm.part_brands b ON b.id=p.brand_id WHERE p.id=NEW.sparepart_id;
  RETURN NEW;
END;
$$;

CREATE TRIGGER snapshot_procurement_variant BEFORE INSERT ON djm.procurement_items
  FOR EACH ROW EXECUTE FUNCTION djm.snapshot_procurement_variant();

CREATE OR REPLACE FUNCTION djm.inventory_catalog_fields(p djm.spareparts) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT jsonb_build_object(
    -- Availability follows the same ledger-backed projection used by Sparepart.
    'specification',p.specification,'brand',(SELECT b.name FROM djm.part_brands b WHERE b.id=p.brand_id),
    'part_number',p.part_number,'available_stock',coalesce((SELECT b.on_hand FROM djm.stock_balances b WHERE b.sparepart_id=p.id),0),
    'rack_code',r.code,'rack_name',nullif(btrim(r.description),''),
    'vehicle_models',coalesce((
      SELECT jsonb_agg(jsonb_build_object('id',m.id,'name',m.name,'brand_id',b.id,'brand',b.name,
        'active',m.is_active AND b.is_active)||djm.sparepart_fitment_fields(pm) ORDER BY b.name,m.name,m.id)
      FROM djm.sparepart_vehicle_models pm JOIN djm.vehicle_models m ON m.id=pm.vehicle_model_id
      JOIN djm.vehicle_brands b ON b.id=m.brand_id WHERE pm.sparepart_id=p.id
    ),'[]'::jsonb))
  FROM (SELECT 1) anchor LEFT JOIN djm.rack_locations r ON r.id=p.rack_id
$$;

CREATE OR REPLACE FUNCTION public.djm_get_inventory_rack(p_rack_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_owner boolean := djm.require_staff()='owner'; v_rack djm.rack_locations;
BEGIN
  SELECT * INTO v_rack FROM djm.rack_locations WHERE id=p_rack_id;
  IF NOT FOUND THEN RETURN NULL; END IF;
  RETURN djm.inventory_rack_record(v_rack,v_owner) || jsonb_build_object('spareparts',(
    SELECT coalesce(jsonb_agg(
      jsonb_build_object('id',p.id,'name',p.name,'sku',p.sku,'unit',p.unit) || djm.inventory_catalog_fields(p)
      ORDER BY p.name,p.id),'[]'::jsonb)
    FROM djm.spareparts p WHERE p.rack_id=p_rack_id));
END;
$$;

CREATE OR REPLACE FUNCTION public.djm_get_procurement(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_owner boolean := djm.require_staff()='owner';
  v_actor uuid := auth.uid();
  v_request djm.procurement_requests;
  v_terms djm.procurement_versions;
  v_purchase djm.purchases;
  v_finance boolean;
BEGIN
  SELECT * INTO v_request FROM djm.procurement_requests WHERE id=p_id;
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT * INTO v_terms FROM djm.procurement_versions WHERE request_id=p_id AND version=v_request.current_version;
  SELECT * INTO v_purchase FROM djm.purchases WHERE procurement_request_id=p_id;
  IF NOT (v_owner OR coalesce(v_actor IN (v_request.created_by,v_terms.submitted_by,v_terms.buyer_id,
    v_terms.receiver_id,v_purchase.buyer_id),false)) THEN RETURN NULL; END IF;
  v_finance := v_owner OR CASE WHEN v_purchase.id IS NULL THEN
    coalesce(v_actor IN (v_terms.submitted_by,v_terms.buyer_id),false) ELSE v_purchase.buyer_id=v_actor END;

  RETURN jsonb_build_object(
    'id',p_id,'number','PR-'||v_request.request_number,'created_at',v_request.created_at,
    'requester',(SELECT full_name FROM djm.staff_profiles WHERE user_id=v_request.created_by),
    'version',v_terms.version,'decision',v_terms.status,'status',djm.procurement_status(v_terms.status,v_purchase.id),
    'supplier_id',v_terms.supplier_id,'supplier',v_terms.supplier_name,
    'pkb',(SELECT jsonb_build_object('id',id,'number',order_number) FROM djm.service_orders WHERE id=v_terms.service_order_id),
    'reason',v_terms.reason,'note',CASE WHEN v_finance THEN v_terms.note END,
    'estimated',CASE WHEN v_finance THEN v_terms.estimated_amount::text END,
    'budget',CASE WHEN v_owner OR (v_purchase.id IS NULL AND v_terms.buyer_id=v_actor)
      OR v_purchase.buyer_id=v_actor THEN v_terms.budget::text END,
    'buyer_id',v_terms.buyer_id,'receiver_id',v_terms.receiver_id,
    'buyer',(SELECT full_name FROM djm.staff_profiles WHERE user_id=v_terms.buyer_id),
    'receiver',(SELECT full_name FROM djm.staff_profiles WHERE user_id=v_terms.receiver_id),
    'decided_by',(SELECT full_name FROM djm.staff_profiles WHERE user_id=v_terms.decided_by),
    'decided_at',v_terms.decided_at,'decision_note',CASE WHEN v_finance OR
      (v_terms.status='rejected' AND v_actor=v_request.created_by) THEN v_terms.decision_note END,
    'can_decide',v_owner AND v_terms.status='pending',
    'can_revise',v_purchase.id IS NULL AND (v_owner OR v_actor IN (v_request.created_by,v_terms.submitted_by)
      OR v_terms.buyer_id IS NOT DISTINCT FROM v_actor),
    'can_buy',v_purchase.id IS NULL AND v_terms.status='approved' AND (v_owner OR v_terms.buyer_id IS NOT DISTINCT FROM v_actor),
    'can_receive',v_purchase.id IS NOT NULL AND v_purchase.status='posted'
      AND (v_owner OR v_terms.receiver_id IS NOT DISTINCT FROM v_actor)
      AND EXISTS (SELECT 1 FROM djm.procurement_progress g WHERE g.purchase_id=v_purchase.id AND g.outstanding>0),
    'items',(SELECT coalesce(jsonb_agg(jsonb_build_object('id',i.id,'sparepart_id',i.sparepart_id,'name',i.name,
      'sku',i.sku,'variant',i.variant,'unit',i.unit,'requested',i.qty::text,'purchase_line_id',l.id,'purchased',g.qty::text,
      'received',g.received::text,'outstanding',g.outstanding::text,
      'rack',nullif(concat_ws(' · ',rl.code,nullif(btrim(rl.description),'')),''),
      'unit_price',CASE WHEN v_finance THEN l.cost_unit::text END,'amount',CASE WHEN v_finance THEN l.amount::text END)
      ORDER BY i.name,i.sku,i.id),'[]'::jsonb)
      FROM djm.procurement_items i JOIN djm.spareparts s ON s.id=i.sparepart_id
      LEFT JOIN djm.rack_locations rl ON rl.id=s.rack_id
      LEFT JOIN djm.purchase_lines l ON l.procurement_item_id=i.id AND l.purchase_id=v_purchase.id
      LEFT JOIN djm.procurement_progress g ON g.id=l.id WHERE i.request_id=p_id AND i.version=v_terms.version),
    'purchase',CASE WHEN v_purchase.id IS NOT NULL THEN jsonb_build_object('id',v_purchase.id,'number',v_purchase.purchase_number,
      'supplier',v_purchase.procurement_supplier_name,'date',v_purchase.purchased_on,
      'receiving_revision',v_purchase.receiving_revision,
      'buyer',(SELECT full_name FROM djm.staff_profiles WHERE user_id=v_purchase.buyer_id),
      'total',CASE WHEN v_finance THEN (SELECT sum(amount)::text FROM djm.purchase_lines WHERE purchase_id=v_purchase.id) END,
      'has_evidence',v_finance AND v_purchase.evidence_type IS NOT NULL,
      'reference',CASE WHEN v_finance THEN v_purchase.supplier_reference END,
      'note',CASE WHEN v_finance THEN v_purchase.note END,'deviation',CASE WHEN v_finance THEN v_purchase.deviation_note END) END,
    'receipts',(SELECT coalesce(jsonb_agg(jsonb_build_object('id',r.id,'number','GR-'||r.receipt_number,'at',r.received_at,
      'receiver',s.full_name,'note',r.note,'items',(SELECT jsonb_agg(jsonb_build_object('id',l.id,
        'sparepart_id',pl.sparepart_id,'name',pl.description,'sku',i.sku,'variant',i.variant,'unit',i.unit,'qty',l.qty::text,'rack',l.rack_label) ORDER BY pl.description,l.id)
        FROM djm.goods_receipt_lines l JOIN djm.purchase_lines pl ON pl.id=l.purchase_line_id
        JOIN djm.procurement_items i ON i.id=pl.procurement_item_id WHERE l.receipt_id=r.id))
      ORDER BY r.receipt_number DESC),'[]'::jsonb)
      FROM djm.goods_receipts r JOIN djm.staff_profiles s ON s.user_id=r.received_by WHERE r.purchase_id=v_purchase.id),
    'versions',(SELECT coalesce(jsonb_agg(jsonb_build_object('version',x.version,'decision',x.status,
      'submitted_at',x.submitted_at,'submitted_by',s.full_name,'decided_at',x.decided_at,'decided_by',d.full_name,
      'decision_note',CASE WHEN v_owner OR x.submitted_by=v_actor OR x.buyer_id=v_actor
        THEN x.decision_note END,'budget',CASE WHEN v_owner THEN x.budget::text END,
      'items',(SELECT jsonb_agg(jsonb_build_object('id',i.id,'name',i.name,'sku',i.sku,'variant',i.variant,'unit',i.unit,'qty',i.qty::text) ORDER BY i.name,i.id)
        FROM djm.procurement_items i WHERE (i.request_id,i.version)=(x.request_id,x.version)))
      ORDER BY x.version DESC),'[]'::jsonb)
      FROM djm.procurement_versions x JOIN djm.staff_profiles s ON s.user_id=x.submitted_by
      LEFT JOIN djm.staff_profiles d ON d.user_id=x.decided_by WHERE x.request_id=p_id AND x.version<v_terms.version)
  );
END;
$$;

REVOKE ALL ON FUNCTION djm.sparepart_variant_key(uuid,text,text),djm.set_sparepart_variant_key(),
  djm.check_legacy_sparepart_variant(),djm.sparepart_fitment_fields(djm.sparepart_vehicle_models),
  djm.apply_sparepart_variant(uuid,uuid,text,jsonb),djm.snapshot_procurement_variant() FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION public.djm_get_procurement_pkb_vehicle(text),
  public.djm_register_sparepart_variant(uuid,text,text,text,uuid,text,text,uuid,uuid[],uuid[],text,jsonb,numeric,numeric,boolean,numeric,boolean),
  public.djm_save_sparepart_variant(uuid,uuid,text,text,text,text,text,text,uuid,uuid,numeric,uuid[],uuid[],numeric,numeric,boolean,text,numeric,bigint,text,boolean,boolean,text,jsonb)
  FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.djm_get_procurement_pkb_vehicle(text),
  public.djm_register_sparepart_variant(uuid,text,text,text,uuid,text,text,uuid,uuid[],uuid[],text,jsonb,numeric,numeric,boolean,numeric,boolean),
  public.djm_save_sparepart_variant(uuid,uuid,text,text,text,text,text,text,uuid,uuid,numeric,uuid[],uuid[],numeric,numeric,boolean,text,numeric,bigint,text,boolean,boolean,text,jsonb)
  TO authenticated;

NOTIFY pgrst,'reload schema';
COMMIT;
