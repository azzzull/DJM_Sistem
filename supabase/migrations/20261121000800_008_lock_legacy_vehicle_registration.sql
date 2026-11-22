-- Review and apply before Customer Management. Confirm existing consumers first.
BEGIN;
REVOKE EXECUTE ON FUNCTION public.djm_register_vehicle(uuid,uuid,uuid,text,text,text,integer,text)
  FROM PUBLIC, anon, authenticated;
DO $$
BEGIN
  IF has_function_privilege('anon','public.djm_register_vehicle(uuid,uuid,uuid,text,text,text,integer,text)','EXECUTE')
     OR has_function_privilege('authenticated','public.djm_register_vehicle(uuid,uuid,uuid,text,text,text,integer,text)','EXECUTE') THEN
    RAISE EXCEPTION 'Registrasi kendaraan lama masih tersedia lewat grant yang diwariskan';
  END IF;
END;
$$;
COMMIT;
