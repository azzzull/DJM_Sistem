-- DIANT JAYA MOTOR - Database Schema v1.0
-- 001: Data model only. Run on a NEW Supabase database via migration/SQL Editor.
-- Never use as a destructive update on an existing production database.
BEGIN;
CREATE EXTENSION IF NOT EXISTS pgcrypto;
CREATE SCHEMA IF NOT EXISTS djm;
REVOKE ALL ON SCHEMA djm FROM PUBLIC, anon, authenticated;

-- Identity and audits ---------------------------------------------------------
CREATE TABLE djm.staff_profiles (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE RESTRICT,
  full_name text NOT NULL CHECK (length(btrim(full_name)) > 0),
  role text NOT NULL CHECK (role IN ('owner','admin')),
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX staff_profiles_role_idx ON djm.staff_profiles(role) WHERE is_active;

CREATE TABLE djm.audit_logs (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  actor_user_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  action text NOT NULL,
  entity_type text NOT NULL,
  entity_id uuid,
  before_data jsonb,
  after_data jsonb,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX audit_logs_lookup_idx ON djm.audit_logs(entity_type, entity_id, created_at DESC);

CREATE TABLE djm.command_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
  command_name text NOT NULL,
  request_key uuid NOT NULL,
  result_payload jsonb,
  completed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(actor_user_id, command_name, request_key)
);

-- Customers, stable vehicles, ownership -------------------------------------
CREATE TABLE djm.customers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL CHECK (length(btrim(name)) > 0),
  phone text,
  whatsapp_phone text,
  address text,
  note text,
  is_active boolean NOT NULL DEFAULT true,
  created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX customers_name_idx ON djm.customers(lower(name));

CREATE TABLE djm.vehicles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  current_plate text,
  chassis_number text,
  chassis_verified boolean NOT NULL DEFAULT false,
  current_engine_number text,
  make text,
  model text,
  production_year integer CHECK (production_year BETWEEN 1900 AND 2200),
  color text,
  last_odometer_km integer CHECK (last_odometer_km >= 0),
  notes text,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (current_plate IS NULL OR length(btrim(current_plate)) > 0),
  CHECK (chassis_number IS NULL OR length(btrim(chassis_number)) > 0)
);
-- Confirmed VIN/chassis number cannot attach to multiple vehicles, but unverified values
-- may be duplicated pending manual resolution. Normalized for spaces/dashes.
CREATE UNIQUE INDEX vehicles_verified_chassis_uq ON djm.vehicles
  (upper(regexp_replace(chassis_number, '[^[:alnum:]]', '', 'g')))
  WHERE chassis_verified AND chassis_number IS NOT NULL;
CREATE INDEX vehicles_plate_idx ON djm.vehicles(upper(regexp_replace(current_plate,'[^[:alnum:]]','','g')));
CREATE INDEX vehicles_engine_idx ON djm.vehicles(upper(regexp_replace(current_engine_number,'[^[:alnum:]]','','g')));

CREATE TABLE djm.vehicle_plate_history (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  vehicle_id uuid NOT NULL REFERENCES djm.vehicles(id) ON DELETE RESTRICT,
  plate_number text NOT NULL,
  valid_from date NOT NULL,
  valid_to date,
  recorded_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (valid_to IS NULL OR valid_to >= valid_from)
);
CREATE UNIQUE INDEX vehicle_plate_current_uq ON djm.vehicle_plate_history(vehicle_id) WHERE valid_to IS NULL;

CREATE TABLE djm.vehicle_ownership_history (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  vehicle_id uuid NOT NULL REFERENCES djm.vehicles(id) ON DELETE RESTRICT,
  customer_id uuid NOT NULL REFERENCES djm.customers(id) ON DELETE RESTRICT,
  valid_from date NOT NULL,
  valid_to date,
  recorded_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (valid_to IS NULL OR valid_to >= valid_from)
);
CREATE UNIQUE INDEX vehicle_current_owner_uq ON djm.vehicle_ownership_history(vehicle_id) WHERE valid_to IS NULL;
CREATE INDEX vehicle_ownership_customer_idx ON djm.vehicle_ownership_history(customer_id, valid_from DESC);

CREATE TABLE djm.vehicle_engine_history (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  vehicle_id uuid NOT NULL REFERENCES djm.vehicles(id) ON DELETE RESTRICT,
  engine_number text NOT NULL,
  valid_from date NOT NULL,
  valid_to date,
  reason text,
  recorded_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (valid_to IS NULL OR valid_to >= valid_from)
);
CREATE UNIQUE INDEX vehicle_engine_current_uq ON djm.vehicle_engine_history(vehicle_id) WHERE valid_to IS NULL;

-- Reference catalogs ---------------------------------------------------------
CREATE TABLE djm.mechanics (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  phone text,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE djm.suppliers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  phone text,
  address text,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE djm.rack_locations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text NOT NULL UNIQUE,
  description text,
  category_note text,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (length(btrim(code)) > 0)
);
CREATE TABLE djm.part_brands (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE djm.spareparts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  sku text NOT NULL UNIQUE,
  name text NOT NULL,
  brand_id uuid REFERENCES djm.part_brands(id) ON DELETE RESTRICT,
  category text,
  unit text NOT NULL DEFAULT 'pcs',
  rack_id uuid REFERENCES djm.rack_locations(id) ON DELETE RESTRICT,
  unit_cost numeric(18,2) NOT NULL DEFAULT 0 CHECK (unit_cost >= 0),
  selling_price numeric(18,2) NOT NULL DEFAULT 0 CHECK (selling_price >= 0),
  minimum_stock numeric(16,3) NOT NULL DEFAULT 0 CHECK (minimum_stock >= 0),
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (length(btrim(sku)) > 0)
);
CREATE INDEX spareparts_name_idx ON djm.spareparts(lower(name));
CREATE INDEX spareparts_rack_idx ON djm.spareparts(rack_id);

CREATE TABLE djm.service_catalog (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text UNIQUE,
  name text NOT NULL,
  default_selling_price numeric(18,2) NOT NULL DEFAULT 0 CHECK(default_selling_price >= 0),
  is_active boolean NOT NULL DEFAULT true
);

-- Workshop, versions and handover --------------------------------------------
CREATE TABLE djm.service_orders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_number text NOT NULL UNIQUE,
  customer_id uuid NOT NULL REFERENCES djm.customers(id) ON DELETE RESTRICT,
  vehicle_id uuid NOT NULL REFERENCES djm.vehicles(id) ON DELETE RESTRICT,
  current_status text NOT NULL DEFAULT 'received' CHECK (current_status IN (
    'received','diagnosing','awaiting_customer_approval','approved',
    'in_progress','waiting_parts','on_hold','quality_check','ready_for_pickup','completed','cancelled')),
  vehicle_handover_status text NOT NULL DEFAULT 'not_required'
    CHECK(vehicle_handover_status IN ('not_required','received','released')),
  complaint text NOT NULL DEFAULT '',
  diagnosis_summary text,
  odometer_km integer CHECK(odometer_km >= 0),
  checked_in_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz,
  note text,
  created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX service_orders_vehicle_idx ON djm.service_orders(vehicle_id, checked_in_at DESC);
CREATE INDEX service_orders_status_idx ON djm.service_orders(current_status, updated_at DESC);

CREATE TABLE djm.service_status_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  service_order_id uuid NOT NULL REFERENCES djm.service_orders(id) ON DELETE RESTRICT,
  previous_status text,
  next_status text NOT NULL,
  customer_visible boolean NOT NULL DEFAULT true,
  note text,
  changed_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  occurred_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX service_status_events_order_idx ON djm.service_status_events(service_order_id, occurred_at DESC);

CREATE TABLE djm.diagnoses (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  service_order_id uuid NOT NULL REFERENCES djm.service_orders(id) ON DELETE RESTRICT,
  findings text NOT NULL,
  recorded_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE djm.mechanic_assignments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  service_order_id uuid NOT NULL REFERENCES djm.service_orders(id) ON DELETE RESTRICT,
  mechanic_id uuid NOT NULL REFERENCES djm.mechanics(id) ON DELETE RESTRICT,
  task_note text,
  assigned_at timestamptz NOT NULL DEFAULT now(),
  unassigned_at timestamptz,
  assigned_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  CHECK(unassigned_at IS NULL OR unassigned_at >= assigned_at)
);
CREATE UNIQUE INDEX mechanic_active_assignment_uq ON djm.mechanic_assignments(service_order_id, mechanic_id) WHERE unassigned_at IS NULL;

CREATE TABLE djm.estimate_versions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  service_order_id uuid NOT NULL REFERENCES djm.service_orders(id) ON DELETE RESTRICT,
  version_no integer NOT NULL CHECK(version_no >= 1),
  status text NOT NULL DEFAULT 'draft' CHECK(status IN ('draft','sent','accepted','rejected','superseded')),
  total_estimate numeric(18,2) NOT NULL DEFAULT 0 CHECK(total_estimate >= 0),
  sent_at timestamptz,
  decided_at timestamptz,
  created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(service_order_id, version_no)
);
CREATE TABLE djm.estimate_lines (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  estimate_id uuid NOT NULL REFERENCES djm.estimate_versions(id) ON DELETE RESTRICT,
  item_type text NOT NULL CHECK(item_type IN ('part','labor','external_service')),
  description text NOT NULL,
  sparepart_id uuid REFERENCES djm.spareparts(id) ON DELETE RESTRICT,
  service_catalog_id uuid REFERENCES djm.service_catalog(id) ON DELETE RESTRICT,
  qty numeric(16,3) NOT NULL CHECK(qty > 0),
  unit_price numeric(18,2) NOT NULL CHECK(unit_price >= 0),
  line_total numeric(18,2) GENERATED ALWAYS AS (round(qty * unit_price, 2)) STORED
);
CREATE TABLE djm.customer_approvals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  estimate_id uuid NOT NULL REFERENCES djm.estimate_versions(id) ON DELETE RESTRICT,
  outcome text NOT NULL CHECK(outcome IN ('approved','rejected')),
  channel text NOT NULL CHECK(channel IN ('whatsapp','phone','in_person','other')),
  customer_confirmed_at timestamptz NOT NULL,
  recorded_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  evidence_path text,
  note text,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(estimate_id)
);

CREATE TABLE djm.service_lines (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  service_order_id uuid NOT NULL REFERENCES djm.service_orders(id) ON DELETE RESTRICT,
  estimate_line_id uuid REFERENCES djm.estimate_lines(id) ON DELETE RESTRICT,
  kind text NOT NULL CHECK(kind IN ('part','labor','external_service')),
  source_type text NOT NULL CHECK(source_type IN ('inventory','direct_purchase','internal','external_purchase')),
  sparepart_id uuid REFERENCES djm.spareparts(id) ON DELETE RESTRICT,
  description text NOT NULL,
  qty numeric(16,3) NOT NULL CHECK(qty > 0),
  cost_unit_snapshot numeric(18,2) NOT NULL DEFAULT 0 CHECK(cost_unit_snapshot >= 0),
  sale_unit_snapshot numeric(18,2) NOT NULL DEFAULT 0 CHECK(sale_unit_snapshot >= 0),
  line_status text NOT NULL DEFAULT 'planned' CHECK(line_status IN ('planned','performed','cancelled')),
  maintenance_type text CHECK (maintenance_type IN ('engine_oil')),
  performed_at timestamptz,
  recorded_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((kind='part' AND source_type IN ('inventory','direct_purchase')) OR
         (kind='labor' AND source_type='internal') OR
         (kind='external_service' AND source_type='external_purchase')),
  CHECK (source_type <> 'inventory' OR sparepart_id IS NOT NULL)
);
CREATE INDEX service_lines_order_idx ON djm.service_lines(service_order_id);

CREATE TABLE djm.vehicle_handovers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  service_order_id uuid NOT NULL UNIQUE REFERENCES djm.service_orders(id) ON DELETE RESTRICT,
  received_at timestamptz NOT NULL DEFAULT now(),
  received_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  odometer_km integer CHECK(odometer_km >= 0),
  fuel_level text CHECK(fuel_level IN ('empty','quarter','half','three_quarters','full','unknown')),
  condition_notes text,
  contents_notes text,
  received_signature_path text,
  released_at timestamptz,
  released_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  released_signature_path text,
  CHECK (released_at IS NULL OR released_at >= received_at)
);
CREATE TABLE djm.handover_checklist_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  handover_id uuid NOT NULL REFERENCES djm.vehicle_handovers(id) ON DELETE RESTRICT,
  item_name text NOT NULL,
  present_status text NOT NULL DEFAULT 'unchecked' CHECK(present_status IN ('present','absent','unchecked')),
  note text,
  UNIQUE (handover_id, item_name)
);

-- Purchases and external costs -----------------------------------------------
CREATE TABLE djm.purchases (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  purchase_number text NOT NULL UNIQUE,
  supplier_id uuid REFERENCES djm.suppliers(id) ON DELETE RESTRICT,
  purchase_kind text NOT NULL CHECK(purchase_kind IN ('restock','direct_for_service','external_service')),
  service_order_id uuid REFERENCES djm.service_orders(id) ON DELETE RESTRICT,
  status text NOT NULL DEFAULT 'draft' CHECK(status IN ('draft','posted','cancelled')),
  purchased_on date NOT NULL DEFAULT ((now() AT TIME ZONE 'Asia/Jakarta')::date),
  supplier_reference text,
  payment_status text NOT NULL DEFAULT 'unpaid' CHECK(payment_status IN ('unpaid','partial','paid')),
  note text,
  created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  posted_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (purchase_kind = 'restock' OR service_order_id IS NOT NULL)
);
CREATE TABLE djm.purchase_lines (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  purchase_id uuid NOT NULL REFERENCES djm.purchases(id) ON DELETE RESTRICT,
  line_type text NOT NULL CHECK(line_type IN ('part','external_service')),
  sparepart_id uuid REFERENCES djm.spareparts(id) ON DELETE RESTRICT,
  description text NOT NULL,
  qty numeric(16,3) NOT NULL CHECK(qty > 0),
  cost_unit numeric(18,2) NOT NULL CHECK(cost_unit >= 0),
  amount numeric(18,2) GENERATED ALWAYS AS (round(qty * cost_unit, 2)) STORED,
  linked_service_line_id uuid REFERENCES djm.service_lines(id) ON DELETE RESTRICT,
  CHECK (line_type <> 'part' OR sparepart_id IS NOT NULL)
);
CREATE INDEX purchases_date_idx ON djm.purchases(purchased_on DESC, status);

-- Inventory (ledger + authoritative balance) --------------------------------
CREATE TABLE djm.stock_balances (
  sparepart_id uuid PRIMARY KEY REFERENCES djm.spareparts(id) ON DELETE RESTRICT,
  on_hand numeric(16,3) NOT NULL DEFAULT 0 CHECK(on_hand >= 0),
  revision bigint NOT NULL DEFAULT 0 CHECK(revision >= 0),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE djm.stock_movements (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  sparepart_id uuid NOT NULL REFERENCES djm.spareparts(id) ON DELETE RESTRICT,
  movement_type text NOT NULL CHECK(movement_type IN (
    'purchase_in','service_out','cash_sale_out','return_in','purchase_return_out','opname_adjustment')),
  qty_delta numeric(16,3) NOT NULL CHECK(qty_delta <> 0),
  balance_before numeric(16,3) NOT NULL CHECK(balance_before >= 0),
  balance_after numeric(16,3) NOT NULL CHECK(balance_after >= 0),
  source_table text NOT NULL,
  source_id uuid NOT NULL,
  idempotency_key text NOT NULL UNIQUE,
  note text,
  actor_user_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK(balance_after = balance_before + qty_delta)
);
CREATE INDEX stock_movements_part_date_idx ON djm.stock_movements(sparepart_id, created_at DESC);
CREATE INDEX stock_movements_source_idx ON djm.stock_movements(source_table, source_id);

CREATE TABLE djm.rack_movements (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  sparepart_id uuid NOT NULL REFERENCES djm.spareparts(id) ON DELETE RESTRICT,
  old_rack_id uuid REFERENCES djm.rack_locations(id) ON DELETE RESTRICT,
  new_rack_id uuid REFERENCES djm.rack_locations(id) ON DELETE RESTRICT,
  reason text,
  moved_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  moved_at timestamptz NOT NULL DEFAULT now(),
  CHECK (old_rack_id IS DISTINCT FROM new_rack_id)
);
CREATE TABLE djm.stock_opnames (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  opname_number text NOT NULL UNIQUE,
  rack_id uuid REFERENCES djm.rack_locations(id) ON DELETE RESTRICT,
  status text NOT NULL DEFAULT 'draft' CHECK(status IN ('draft','submitted','approved','rejected')),
  counted_on date NOT NULL DEFAULT ((now() AT TIME ZONE 'Asia/Jakarta')::date),
  submitted_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  submitted_at timestamptz,
  decided_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  decided_at timestamptz,
  decision_note text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE djm.stock_opname_lines (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  opname_id uuid NOT NULL REFERENCES djm.stock_opnames(id) ON DELETE RESTRICT,
  sparepart_id uuid NOT NULL REFERENCES djm.spareparts(id) ON DELETE RESTRICT,
  snapshot_qty numeric(16,3) NOT NULL CHECK(snapshot_qty >= 0),
  balance_revision bigint NOT NULL CHECK(balance_revision >= 0),
  physical_qty numeric(16,3) NOT NULL CHECK(physical_qty >= 0),
  adjustment_qty numeric(16,3) GENERATED ALWAYS AS (physical_qty - snapshot_qty) STORED,
  UNIQUE(opname_id, sparepart_id)
);

-- Invoices, cash sales, approvals, payment ledger -----------------------------
CREATE TABLE djm.invoices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  invoice_number text NOT NULL UNIQUE,
  invoice_kind text NOT NULL CHECK(invoice_kind IN ('service','cash_sale')),
  service_order_id uuid REFERENCES djm.service_orders(id) ON DELETE RESTRICT,
  customer_id uuid REFERENCES djm.customers(id) ON DELETE RESTRICT,
  version_no integer NOT NULL DEFAULT 1 CHECK(version_no >= 1),
  status text NOT NULL DEFAULT 'draft' CHECK(status IN (
    'draft','pending_owner_approval','revision_required','approved','issued','voided')),
  subtotal numeric(18,2) NOT NULL DEFAULT 0 CHECK(subtotal >= 0),
  discount_amount numeric(18,2) NOT NULL DEFAULT 0 CHECK(discount_amount >= 0),
  grand_total numeric(18,2) NOT NULL DEFAULT 0 CHECK(grand_total >= 0),
  stock_posted_at timestamptz,
  approved_by uuid REFERENCES auth.users(id) ON DELETE RESTRICT,
  approved_at timestamptz,
  issued_at timestamptz,
  issued_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  note text,
  created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((invoice_kind='service' AND service_order_id IS NOT NULL) OR
         (invoice_kind='cash_sale' AND service_order_id IS NULL)),
  CHECK (discount_amount <= subtotal),
  CHECK (grand_total = subtotal - discount_amount)
);
CREATE INDEX invoices_status_idx ON djm.invoices(status, created_at DESC);
CREATE INDEX invoices_service_idx ON djm.invoices(service_order_id);
-- MVP: one service invoice identity per Work Order; revisions use version_no,
-- NOT a second new invoice that could post the same sparepart again.
CREATE UNIQUE INDEX invoice_service_order_once_uq ON djm.invoices(service_order_id)
  WHERE invoice_kind='service';

CREATE TABLE djm.invoice_lines (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  invoice_id uuid NOT NULL REFERENCES djm.invoices(id) ON DELETE RESTRICT,
  service_line_id uuid REFERENCES djm.service_lines(id) ON DELETE RESTRICT,
  item_type text NOT NULL CHECK(item_type IN ('part','labor','external_service')),
  source_type text NOT NULL CHECK(source_type IN ('inventory','direct_purchase','internal','external_purchase')),
  sparepart_id uuid REFERENCES djm.spareparts(id) ON DELETE RESTRICT,
  description_snapshot text NOT NULL,
  qty numeric(16,3) NOT NULL CHECK(qty > 0),
  unit_price_snapshot numeric(18,2) NOT NULL CHECK(unit_price_snapshot >= 0),
  unit_cost_snapshot numeric(18,2) NOT NULL DEFAULT 0 CHECK(unit_cost_snapshot >= 0),
  line_total numeric(18,2) GENERATED ALWAYS AS (round(qty * unit_price_snapshot,2)) STORED,
  CHECK ((item_type='part' AND source_type IN ('inventory','direct_purchase')) OR
         (item_type='labor' AND source_type='internal') OR
         (item_type='external_service' AND source_type='external_purchase')),
  CHECK (source_type <> 'inventory' OR sparepart_id IS NOT NULL)
);
CREATE INDEX invoice_lines_invoice_idx ON djm.invoice_lines(invoice_id);
CREATE UNIQUE INDEX invoice_service_line_once_uq ON djm.invoice_lines(service_line_id)
  WHERE service_line_id IS NOT NULL;

CREATE TABLE djm.cash_sales (
  invoice_id uuid PRIMARY KEY REFERENCES djm.invoices(id) ON DELETE RESTRICT,
  buyer_name text,
  buyer_phone text,
  note text
);
CREATE TABLE djm.invoice_approval_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  invoice_id uuid NOT NULL REFERENCES djm.invoices(id) ON DELETE RESTRICT,
  invoice_version integer NOT NULL CHECK(invoice_version >= 1),
  action text NOT NULL CHECK(action IN ('submitted','approved','revision_required','voided')),
  actor_user_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  note text,
  occurred_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE djm.discount_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  invoice_id uuid NOT NULL REFERENCES djm.invoices(id) ON DELETE RESTRICT,
  invoice_version integer NOT NULL CHECK(invoice_version >= 1),
  discount_type text NOT NULL CHECK(discount_type IN ('amount','percent')),
  requested_value numeric(18,2) NOT NULL CHECK(requested_value >= 0),
  requested_amount numeric(18,2) NOT NULL CHECK(requested_amount >= 0),
  reason text,
  status text NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','approved','rejected')),
  requested_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  decided_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  decided_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK(discount_type <> 'percent' OR requested_value <= 100)
);

CREATE TABLE djm.payments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  invoice_id uuid NOT NULL REFERENCES djm.invoices(id) ON DELETE RESTRICT,
  amount numeric(18,2) NOT NULL CHECK(amount > 0),
  method text NOT NULL CHECK(method IN ('cash','transfer','qris','other')),
  reference_number text,
  payment_date date NOT NULL DEFAULT ((now() AT TIME ZONE 'Asia/Jakarta')::date),
  received_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  reversal_of uuid UNIQUE REFERENCES djm.payments(id) ON DELETE RESTRICT,
  reversed_at timestamptz,
  notes text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX payments_invoice_idx ON djm.payments(invoice_id, created_at DESC);
CREATE INDEX payments_business_day_idx ON djm.payments(payment_date);

-- Issued immutable document snapshots ---------------------------------------
CREATE TABLE djm.document_sequences (
  doc_type text NOT NULL CHECK(doc_type IN ('pkb','service_receipt','cash_receipt','vehicle_handover')),
  fiscal_year integer NOT NULL,
  last_number bigint NOT NULL DEFAULT 0 CHECK(last_number >= 0),
  PRIMARY KEY(doc_type, fiscal_year)
);
CREATE TABLE djm.issued_documents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  doc_type text NOT NULL CHECK(doc_type IN ('pkb','service_receipt','cash_receipt','vehicle_handover')),
  doc_number text NOT NULL UNIQUE,
  service_order_id uuid REFERENCES djm.service_orders(id) ON DELETE RESTRICT,
  invoice_id uuid REFERENCES djm.invoices(id) ON DELETE RESTRICT,
  handover_id uuid REFERENCES djm.vehicle_handovers(id) ON DELETE RESTRICT,
  snapshot jsonb NOT NULL,
  file_path text,
  issued_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  issued_at timestamptz NOT NULL DEFAULT now()
);

-- Oil changes and manual follow-ups ------------------------------------------
CREATE TABLE djm.vehicle_maintenance_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  vehicle_id uuid NOT NULL REFERENCES djm.vehicles(id) ON DELETE RESTRICT,
  maintenance_type text NOT NULL DEFAULT 'engine_oil' CHECK(maintenance_type IN ('engine_oil')),
  actual_date date NOT NULL,
  source text NOT NULL CHECK(source IN ('djm','external_self_reported')),
  service_order_id uuid REFERENCES djm.service_orders(id) ON DELETE RESTRICT,
  reported_by_customer_id uuid REFERENCES djm.customers(id) ON DELETE SET NULL,
  status text NOT NULL DEFAULT 'confirmed' CHECK(status IN ('confirmed','voided')),
  idempotency_key uuid NOT NULL UNIQUE,
  notes text,
  recorded_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((source='djm' AND service_order_id IS NOT NULL) OR source='external_self_reported')
);
CREATE UNIQUE INDEX maintenance_djm_once_per_wo ON djm.vehicle_maintenance_events(service_order_id, maintenance_type)
 WHERE source = 'djm' AND status='confirmed';
CREATE INDEX maintenance_events_latest_idx ON djm.vehicle_maintenance_events(vehicle_id, maintenance_type, actual_date DESC)
 WHERE status='confirmed';

CREATE TABLE djm.maintenance_schedules (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  vehicle_id uuid NOT NULL REFERENCES djm.vehicles(id) ON DELETE RESTRICT,
  maintenance_type text NOT NULL DEFAULT 'engine_oil' CHECK(maintenance_type IN ('engine_oil')),
  latest_event_id uuid REFERENCES djm.vehicle_maintenance_events(id) ON DELETE RESTRICT,
  last_actual_date date,
  maintenance_due_at date,
  next_followup_at date,
  reminder_enabled boolean NOT NULL DEFAULT true,
  followup_status text NOT NULL DEFAULT 'scheduled' CHECK(followup_status IN (
    'scheduled','due','snoozed','opted_out')),
  snoozed_until date,
  last_contacted_at timestamptz,
  contact_customer_id uuid REFERENCES djm.customers(id) ON DELETE SET NULL,
  version integer NOT NULL DEFAULT 1 CHECK(version >= 1),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(vehicle_id, maintenance_type),
  CHECK(maintenance_due_at IS NULL OR last_actual_date IS NOT NULL),
  CHECK(reminder_enabled OR followup_status='opted_out')
);
CREATE INDEX maintenance_due_idx ON djm.maintenance_schedules(next_followup_at)
 WHERE reminder_enabled;

CREATE TABLE djm.maintenance_reminder_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  schedule_id uuid NOT NULL REFERENCES djm.maintenance_schedules(id) ON DELETE RESTRICT,
  vehicle_id uuid NOT NULL REFERENCES djm.vehicles(id) ON DELETE RESTRICT,
  actor_user_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  contacted_customer_id uuid REFERENCES djm.customers(id) ON DELETE SET NULL,
  method text NOT NULL CHECK(method IN ('whatsapp','phone','in_person','other')),
  outcome text NOT NULL CHECK(outcome IN (
    'no_response','not_ready','changed_at_djm','changed_elsewhere',
    'outside_date_unknown','opt_out','reactivated','contacted_no_outcome')),
  contacted_at timestamptz NOT NULL DEFAULT now(),
  previous_followup_at date,
  next_followup_at date,
  note text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE djm.app_notifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
  notification_type text NOT NULL,
  schedule_id uuid REFERENCES djm.maintenance_schedules(id) ON DELETE RESTRICT,
  cycle_key text,
  title text NOT NULL,
  message text,
  read_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(user_id, notification_type, schedule_id, cycle_key)
);

-- Optional public tracking; never expose these private tables to anon -------
CREATE TABLE djm.tracking_tokens (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  service_order_id uuid NOT NULL REFERENCES djm.service_orders(id) ON DELETE RESTRICT,
  token_hash bytea NOT NULL UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz,
  revoked_at timestamptz,
  created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  CHECK(expires_at IS NULL OR expires_at > created_at)
);
CREATE TABLE djm.tracking_access_audit (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  tracking_token_id uuid REFERENCES djm.tracking_tokens(id) ON DELETE SET NULL,
  was_valid boolean NOT NULL,
  occurred_at timestamptz NOT NULL DEFAULT now(),
  rate_limit_bucket text
);

-- Support metadata timestamps. Business tables are NOT directly updatable by browser.
CREATE FUNCTION djm.touch_updated_at() RETURNS trigger
LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END $$;
CREATE TRIGGER staff_touch BEFORE UPDATE ON djm.staff_profiles FOR EACH ROW EXECUTE FUNCTION djm.touch_updated_at();
CREATE TRIGGER customers_touch BEFORE UPDATE ON djm.customers FOR EACH ROW EXECUTE FUNCTION djm.touch_updated_at();
CREATE TRIGGER vehicles_touch BEFORE UPDATE ON djm.vehicles FOR EACH ROW EXECUTE FUNCTION djm.touch_updated_at();
CREATE TRIGGER parts_touch BEFORE UPDATE ON djm.spareparts FOR EACH ROW EXECUTE FUNCTION djm.touch_updated_at();
CREATE TRIGGER wo_touch BEFORE UPDATE ON djm.service_orders FOR EACH ROW EXECUTE FUNCTION djm.touch_updated_at();
CREATE TRIGGER invoice_touch BEFORE UPDATE ON djm.invoices FOR EACH ROW EXECUTE FUNCTION djm.touch_updated_at();
CREATE TRIGGER maintenance_event_touch BEFORE UPDATE ON djm.vehicle_maintenance_events FOR EACH ROW EXECUTE FUNCTION djm.touch_updated_at();
CREATE TRIGGER maintenance_schedule_touch BEFORE UPDATE ON djm.maintenance_schedules FOR EACH ROW EXECUTE FUNCTION djm.touch_updated_at();
COMMIT;
