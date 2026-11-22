-- DJM Schema v1.1 Combined — run ONLY on NEW development Supabase project.
-- Includes migrations 001-004 in their original order; do not run 001-003 again on existing databases.

-- FILE: 001_djm_core_schema.sql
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


-- FILE: 002_djm_security_api.sql
-- DIANT JAYA MOTOR - Security Boundary & Read API v1.0
-- All operational tables live in NON-EXPOSED djm schema, without client grants.
-- The public schema exposes ONLY reviewed RPCs. Run after 001.
BEGIN;

-- Defense in depth: RLS deny-by-default even if a future grant is accidentally made.
DO $$
DECLARE rec record;
BEGIN
  FOR rec IN
    SELECT tablename FROM pg_catalog.pg_tables WHERE schemaname = 'djm'
  LOOP
    EXECUTE format('ALTER TABLE djm.%I ENABLE ROW LEVEL SECURITY', rec.tablename);
  END LOOP;
END $$;
REVOKE ALL ON ALL TABLES IN SCHEMA djm FROM PUBLIC, anon, authenticated;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA djm FROM PUBLIC, anon, authenticated;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA djm FROM PUBLIC, anon, authenticated;
REVOKE ALL ON SCHEMA djm FROM PUBLIC, anon, authenticated;

-- Privileged internal helper. Only other trusted functions may invoke it.
CREATE FUNCTION djm.require_staff(p_allowed_roles text[] DEFAULT ARRAY['owner','admin'])
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_role text;
BEGIN
  IF (SELECT auth.uid()) IS NULL THEN
    RAISE EXCEPTION 'Login diperlukan.' USING ERRCODE = '42501';
  END IF;
  SELECT s.role INTO v_role
  FROM djm.staff_profiles s
  WHERE s.user_id = (SELECT auth.uid()) AND s.is_active;
  IF v_role IS NULL OR NOT v_role = ANY(p_allowed_roles) THEN
    RAISE EXCEPTION 'Akses tidak diizinkan.' USING ERRCODE = '42501';
  END IF;
  RETURN v_role;
END; $$;
REVOKE ALL ON FUNCTION djm.require_staff(text[]) FROM PUBLIC, anon, authenticated;

-- Authenticated users can only learn their own role / capabilities.
CREATE FUNCTION public.djm_my_profile()
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_profile jsonb;
BEGIN
  PERFORM djm.require_staff();
  SELECT pg_catalog.jsonb_build_object(
    'user_id', s.user_id, 'full_name', s.full_name, 'role', s.role,
    'is_active', s.is_active
  ) INTO v_profile
  FROM djm.staff_profiles s WHERE s.user_id = (SELECT auth.uid());
  RETURN v_profile;
END; $$;
REVOKE ALL ON FUNCTION public.djm_my_profile() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.djm_my_profile() TO authenticated;

-- Operasional: read-only list for cards/tables. Details via reviewed RPCs later.
CREATE FUNCTION public.djm_list_service_orders(p_limit integer DEFAULT 30, p_offset integer DEFAULT 0)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_result jsonb;
BEGIN
  PERFORM djm.require_staff();
  IF p_limit IS NULL OR p_limit < 1 OR p_limit > 100 OR p_offset IS NULL OR p_offset < 0 THEN
    RAISE EXCEPTION 'Pagination tidak valid';
  END IF;
  SELECT COALESCE(pg_catalog.jsonb_agg(t.payload ORDER BY t.checked_in_at DESC), '[]'::jsonb)
  INTO v_result
  FROM (
    SELECT o.checked_in_at,
    pg_catalog.jsonb_build_object(
      'id',o.id,'number',o.order_number,'status',o.current_status,
      'handover_status',o.vehicle_handover_status,
      'vehicle_id',v.id,'plate',v.current_plate,
      'vehicle',pg_catalog.concat_ws(' ',v.make,v.model),
      'customer_id',c.id,'customer',c.name,
      'checked_in_at',o.checked_in_at
    ) AS payload
    FROM djm.service_orders o
    JOIN djm.vehicles v ON v.id=o.vehicle_id
    JOIN djm.customers c ON c.id=o.customer_id
    ORDER BY o.checked_in_at DESC, o.id DESC
    LIMIT p_limit OFFSET p_offset
  ) t;
  RETURN v_result;
END; $$;
REVOKE ALL ON FUNCTION public.djm_list_service_orders(integer,integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.djm_list_service_orders(integer,integer) TO authenticated;

CREATE FUNCTION public.djm_list_spareparts(p_limit integer DEFAULT 50, p_offset integer DEFAULT 0)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_result jsonb;
BEGIN
  PERFORM djm.require_staff();
  IF p_limit IS NULL OR p_limit < 1 OR p_limit > 100 OR p_offset IS NULL OR p_offset < 0 THEN
    RAISE EXCEPTION 'Pagination tidak valid';
  END IF;
  SELECT COALESCE(pg_catalog.jsonb_agg(t.payload ORDER BY t.name), '[]'::jsonb)
  INTO v_result
  FROM (
    SELECT p.name,
       pg_catalog.jsonb_build_object(
         'id',p.id,'sku',p.sku,'name',p.name,'unit',p.unit,
         'selling_price',p.selling_price, 'unit_cost',p.unit_cost,
         'rack_code',r.code,'on_hand',COALESCE(b.on_hand,0),
         'minimum_stock',p.minimum_stock,'active',p.active
       ) payload
    FROM djm.spareparts p
    LEFT JOIN djm.stock_balances b ON b.sparepart_id=p.id
    LEFT JOIN djm.rack_locations r ON r.id=p.rack_id
    ORDER BY p.name, p.id
    LIMIT p_limit OFFSET p_offset
  ) t;
  RETURN v_result;
END; $$;
REVOKE ALL ON FUNCTION public.djm_list_spareparts(integer,integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.djm_list_spareparts(integer,integer) TO authenticated;

-- Owner financial summary deliberately separated from admin operations.
CREATE FUNCTION public.djm_owner_daily_summary(p_day date DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_day date; v_sales numeric(18,2); v_cash numeric(18,2);
BEGIN
  PERFORM djm.require_staff(ARRAY['owner']);
  v_day := COALESCE(p_day,(now() AT TIME ZONE 'Asia/Jakarta')::date);
  SELECT COALESCE(sum(i.grand_total),0) INTO v_sales FROM djm.invoices i
    WHERE (i.issued_at AT TIME ZONE 'Asia/Jakarta')::date=v_day
      AND i.status='issued';
  SELECT COALESCE(sum(p.amount),0) INTO v_cash FROM djm.payments p
    WHERE p.payment_date=v_day AND p.reversed_at IS NULL AND p.reversal_of IS NULL;
  RETURN pg_catalog.jsonb_build_object(
     'business_day',v_day,
     'issued_sales',v_sales,
     'cash_received',v_cash,
     'definition','Penjualan diterbitkan dan uang diterima adalah metrik berbeda');
END; $$;
REVOKE ALL ON FUNCTION public.djm_owner_daily_summary(date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.djm_owner_daily_summary(date) TO authenticated;

-- No anonymous access to any of the above RPCs; no client direct access to djm.
COMMIT;


-- FILE: 003_djm_transaction_functions.sql
-- DIANT JAYA MOTOR - Critical transactional database commands v1.0
-- Foundation only: CRUD/builders, invoice revision/reversal and PDF issuance still require
-- reviewed server-side commands before production. Run after 002.
BEGIN;

-- Internal-only function: atomic inventory mutation; never exposed through Data API.
CREATE FUNCTION djm.apply_stock_delta(
  p_part_id uuid, p_delta numeric, p_movement_type text,
  p_source_table text, p_source_id uuid, p_idempotency_key text,
  p_actor uuid, p_note text DEFAULT NULL
) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_old numeric(16,3); v_next numeric(16,3); v_id uuid;
BEGIN
  IF p_delta IS NULL OR p_delta=0 OR p_source_id IS NULL OR p_idempotency_key IS NULL THEN
    RAISE EXCEPTION 'Invalid stock movement';
  END IF;
  INSERT INTO djm.stock_balances(sparepart_id, on_hand)
    VALUES (p_part_id, 0)
    ON CONFLICT (sparepart_id) DO NOTHING;
  SELECT on_hand INTO STRICT v_old FROM djm.stock_balances
    WHERE sparepart_id=p_part_id FOR UPDATE;
  SELECT id INTO v_id FROM djm.stock_movements
    WHERE idempotency_key=p_idempotency_key
      AND sparepart_id=p_part_id AND qty_delta=p_delta
      AND source_table=p_source_table AND source_id=p_source_id;
  IF v_id IS NOT NULL THEN
    -- Retried identical source action: do not post twice.
    RETURN v_id;
  END IF;
  IF EXISTS (SELECT 1 FROM djm.stock_movements WHERE idempotency_key=p_idempotency_key) THEN
    RAISE EXCEPTION 'Idempotency key digunakan untuk mutasi lain';
  END IF;
  v_next := v_old + p_delta;
  IF v_next < 0 THEN
    RAISE EXCEPTION 'Stok tidak mencukupi' USING ERRCODE='23514';
  END IF;
  INSERT INTO djm.stock_movements(
    sparepart_id,movement_type,qty_delta,balance_before,balance_after,
    source_table,source_id,idempotency_key,actor_user_id,note
  ) VALUES (
    p_part_id,p_movement_type,p_delta,v_old,v_next,
    p_source_table,p_source_id,p_idempotency_key,p_actor,p_note
  ) RETURNING id INTO v_id;
  UPDATE djm.stock_balances SET on_hand=v_next, revision=revision+1,
    updated_at=now() WHERE sparepart_id=p_part_id;
  RETURN v_id;
END; $$;
REVOKE ALL ON FUNCTION djm.apply_stock_delta(uuid,numeric,text,text,uuid,text,uuid,text)
  FROM PUBLIC, anon, authenticated;

-- Admin may move rack; item quantity MUST remain unchanged.
CREATE FUNCTION public.djm_move_part_rack(p_part_id uuid, p_new_rack uuid, p_reason text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_old uuid; v_result jsonb;
BEGIN
  PERFORM djm.require_staff();
  IF p_new_rack IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM djm.rack_locations WHERE id=p_new_rack AND is_active
  ) THEN RAISE EXCEPTION 'Rak tujuan tidak ditemukan / nonaktif'; END IF;
  SELECT rack_id INTO STRICT v_old FROM djm.spareparts WHERE id=p_part_id FOR UPDATE;
  IF v_old IS NOT DISTINCT FROM p_new_rack THEN
    RETURN pg_catalog.jsonb_build_object('changed',false,'part_id',p_part_id);
  END IF;
  UPDATE djm.spareparts SET rack_id=p_new_rack WHERE id=p_part_id;
  INSERT INTO djm.rack_movements(sparepart_id,old_rack_id,new_rack_id,reason,moved_by)
    VALUES(p_part_id,v_old,p_new_rack,p_reason,(SELECT auth.uid()));
  INSERT INTO djm.audit_logs(actor_user_id,action,entity_type,entity_id,metadata)
    VALUES ((SELECT auth.uid()),'rack_moved','sparepart',p_part_id,
    pg_catalog.jsonb_build_object('old_rack',v_old,'new_rack',p_new_rack));
  RETURN pg_catalog.jsonb_build_object('changed',true,'part_id',p_part_id,
    'old_rack',v_old,'new_rack',p_new_rack);
END; $$;
REVOKE ALL ON FUNCTION public.djm_move_part_rack(uuid,uuid,text) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.djm_move_part_rack(uuid,uuid,text) TO authenticated;

-- Post supplier purchase: restock moves warehouse stock; direct / outsourced does not.
CREATE FUNCTION public.djm_post_purchase(p_purchase_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_purchase djm.purchases%ROWTYPE; v_line record; v_count integer := 0;
BEGIN
  PERFORM djm.require_staff();
  SELECT * INTO STRICT v_purchase FROM djm.purchases WHERE id=p_purchase_id FOR UPDATE;
  IF v_purchase.status='posted' THEN
    RETURN pg_catalog.jsonb_build_object('status','posted','id',p_purchase_id,'replayed',true);
  END IF;
  IF v_purchase.status <> 'draft' THEN RAISE EXCEPTION 'Pembelian tidak dapat diposting'; END IF;
  FOR v_line IN SELECT * FROM djm.purchase_lines WHERE purchase_id=p_purchase_id ORDER BY id LOOP
    v_count := v_count+1;
    IF (v_purchase.purchase_kind='external_service' AND v_line.line_type <> 'external_service')
       OR (v_purchase.purchase_kind <> 'external_service' AND v_line.line_type <> 'part') THEN
      RAISE EXCEPTION 'Jenis item pembelian tidak cocok';
    END IF;
    IF v_purchase.purchase_kind='restock' THEN
      PERFORM djm.apply_stock_delta(v_line.sparepart_id, v_line.qty,
        'purchase_in','purchase_lines',v_line.id, 'purchase-in:'||v_line.id::text,
        (SELECT auth.uid()));
    END IF;
  END LOOP;
  IF v_count=0 THEN RAISE EXCEPTION 'Pembelian kosong'; END IF;
  UPDATE djm.purchases SET status='posted',posted_at=now() WHERE id=p_purchase_id;
  INSERT INTO djm.audit_logs(actor_user_id,action,entity_type,entity_id)
    VALUES((SELECT auth.uid()),'purchase_posted','purchase',p_purchase_id);
  RETURN pg_catalog.jsonb_build_object('status','posted','id',p_purchase_id,'replayed',false);
END; $$;
REVOKE ALL ON FUNCTION public.djm_post_purchase(uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.djm_post_purchase(uuid) TO authenticated;

-- Invoice draft is constructed by a separate trusted builder (not delivered here).
-- Submit is the SINGLE stock-out point. Approval NEVER posts inventory again.
CREATE FUNCTION public.djm_submit_invoice(p_invoice_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_invoice djm.invoices%ROWTYPE; v_line record; v_subtotal numeric(18,2);
  v_count integer := 0;
BEGIN
  PERFORM djm.require_staff();
  SELECT * INTO STRICT v_invoice FROM djm.invoices WHERE id=p_invoice_id FOR UPDATE;
  IF v_invoice.status='pending_owner_approval' THEN
    RETURN pg_catalog.jsonb_build_object('id',p_invoice_id,'status',v_invoice.status,'replayed',true);
  END IF;
  IF v_invoice.status <> 'draft' THEN RAISE EXCEPTION 'Hanya draft kwitansi yang bisa diajukan'; END IF;
  IF v_invoice.invoice_kind = 'cash_sale' THEN
    RAISE EXCEPTION 'Alur nota tunai belum diaktifkan sampai aturan approval owner diputuskan';
  END IF;
  SELECT COALESCE(sum(line_total),0),count(*) INTO v_subtotal,v_count
    FROM djm.invoice_lines WHERE invoice_id=p_invoice_id;
  IF v_count=0 THEN RAISE EXCEPTION 'Kwitansi belum memiliki item'; END IF;
  IF v_invoice.discount_amount > v_subtotal THEN RAISE EXCEPTION 'Diskon melebihi subtotal'; END IF;
  FOR v_line IN
    SELECT il.*, sp.selling_price AS master_price,
           sl.service_order_id AS service_line_order,
           sl.qty AS service_qty, sl.line_status AS service_line_status,
           sl.kind AS service_kind, sl.sparepart_id AS service_part,
           sl.cost_unit_snapshot AS service_cost,
           sl.sale_unit_snapshot AS service_price, sl.source_type AS service_source
    FROM djm.invoice_lines il
    LEFT JOIN djm.spareparts sp ON sp.id=il.sparepart_id
    LEFT JOIN djm.service_lines sl ON sl.id=il.service_line_id
    WHERE il.invoice_id=p_invoice_id ORDER BY il.id
  LOOP
    IF v_invoice.invoice_kind='cash_sale' THEN
      IF v_line.item_type <> 'part' OR v_line.source_type <> 'inventory' OR
         v_line.service_line_id IS NOT NULL OR
         v_line.master_price IS NULL OR
         v_line.unit_price_snapshot <> v_line.master_price THEN
        RAISE EXCEPTION 'Item penjualan langsung tidak valid / harga jual tidak sesuai';
      END IF;
    ELSE
      IF v_line.service_line_id IS NULL OR
         v_line.service_line_order IS DISTINCT FROM v_invoice.service_order_id OR
         v_line.service_line_status <> 'performed' OR
         v_line.qty <> v_line.service_qty OR
         v_line.unit_price_snapshot <> v_line.service_price OR
         v_line.source_type <> v_line.service_source OR
         v_line.item_type <> v_line.service_kind OR
         v_line.sparepart_id IS DISTINCT FROM v_line.service_part OR
         v_line.unit_cost_snapshot <> v_line.service_cost THEN
        RAISE EXCEPTION 'Item servis tidak sesuai pekerjaan aktual';
      END IF;
    END IF;
    IF v_line.source_type='inventory' THEN
      PERFORM djm.apply_stock_delta(v_line.sparepart_id,-v_line.qty,
        CASE WHEN v_invoice.invoice_kind='cash_sale' THEN 'cash_sale_out' ELSE 'service_out' END,
        'invoice_lines',v_line.id,'invoice-out:'||v_line.id::text,(SELECT auth.uid()));
    END IF;
  END LOOP;
  UPDATE djm.invoices SET subtotal=v_subtotal,
      grand_total=v_subtotal-discount_amount,
      status='pending_owner_approval',stock_posted_at=now()
      WHERE id=p_invoice_id;
  INSERT INTO djm.invoice_approval_events(invoice_id,invoice_version,action,actor_user_id)
    VALUES(p_invoice_id,v_invoice.version_no,'submitted',(SELECT auth.uid()));
  INSERT INTO djm.audit_logs(actor_user_id,action,entity_type,entity_id)
    VALUES((SELECT auth.uid()),'invoice_submitted','invoice',p_invoice_id);
  RETURN pg_catalog.jsonb_build_object('id',p_invoice_id,'status','pending_owner_approval',
       'stock_posted',true,'replayed',false);
END; $$;
REVOKE ALL ON FUNCTION public.djm_submit_invoice(uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.djm_submit_invoice(uuid) TO authenticated;

CREATE FUNCTION public.djm_approve_invoice(p_invoice_id uuid, p_note text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_invoice djm.invoices%ROWTYPE;
BEGIN
  PERFORM djm.require_staff(ARRAY['owner']);
  SELECT * INTO STRICT v_invoice FROM djm.invoices WHERE id=p_invoice_id FOR UPDATE;
  IF v_invoice.status='approved' THEN
    RETURN pg_catalog.jsonb_build_object('id',p_invoice_id,'status','approved','replayed',true);
  END IF;
  IF v_invoice.status <> 'pending_owner_approval' THEN
    RAISE EXCEPTION 'Kwitansi belum menunggu persetujuan';
  END IF;
  -- The same owner approval can approve the matching discount request for this version.
  IF v_invoice.discount_amount > 0 THEN
    IF NOT EXISTS (SELECT 1 FROM djm.discount_requests
      WHERE invoice_id=p_invoice_id AND invoice_version=v_invoice.version_no
        AND requested_amount=v_invoice.discount_amount AND status='pending')
       AND NOT EXISTS (SELECT 1 FROM djm.discount_requests
      WHERE invoice_id=p_invoice_id AND invoice_version=v_invoice.version_no
        AND requested_amount=v_invoice.discount_amount AND status='approved') THEN
       RAISE EXCEPTION 'Diskon tidak mempunyai permintaan persetujuan yang cocok';
    END IF;
    UPDATE djm.discount_requests SET status='approved',decided_by=(SELECT auth.uid()),decided_at=now()
      WHERE invoice_id=p_invoice_id AND invoice_version=v_invoice.version_no
        AND requested_amount=v_invoice.discount_amount AND status='pending';
  END IF;
  UPDATE djm.invoices SET status='approved',approved_by=(SELECT auth.uid()),approved_at=now()
    WHERE id=p_invoice_id;
  INSERT INTO djm.invoice_approval_events(invoice_id,invoice_version,action,actor_user_id,note)
    VALUES(p_invoice_id,v_invoice.version_no,'approved',(SELECT auth.uid()),p_note);
  INSERT INTO djm.audit_logs(actor_user_id,action,entity_type,entity_id)
    VALUES((SELECT auth.uid()),'invoice_approved','invoice',p_invoice_id);
  RETURN pg_catalog.jsonb_build_object('id',p_invoice_id,'status','approved','replayed',false);
END; $$;
REVOKE ALL ON FUNCTION public.djm_approve_invoice(uuid,text) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.djm_approve_invoice(uuid,text) TO authenticated;

-- Approve stock opname only if every product balance is unchanged since counting.
CREATE FUNCTION public.djm_approve_stock_opname(p_opname_id uuid, p_note text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_opname djm.stock_opnames%ROWTYPE; v_line record; v_revision bigint; v_on_hand numeric(16,3);
BEGIN
  PERFORM djm.require_staff(ARRAY['owner']);
  SELECT * INTO STRICT v_opname FROM djm.stock_opnames WHERE id=p_opname_id FOR UPDATE;
  IF v_opname.status='approved' THEN
    RETURN pg_catalog.jsonb_build_object('id',p_opname_id,'status','approved','replayed',true);
  END IF;
  IF v_opname.status <> 'submitted' THEN RAISE EXCEPTION 'Opname belum diajukan'; END IF;
  IF NOT EXISTS (SELECT 1 FROM djm.stock_opname_lines WHERE opname_id=p_opname_id) THEN
    RAISE EXCEPTION 'Opname kosong';
  END IF;
  -- First acquire ALL product locks in stable order. Prevent interleaving while verifying.
  FOR v_line IN SELECT * FROM djm.stock_opname_lines
    WHERE opname_id=p_opname_id ORDER BY sparepart_id
  LOOP
    INSERT INTO djm.stock_balances(sparepart_id,on_hand) VALUES(v_line.sparepart_id,0)
      ON CONFLICT(sparepart_id) DO NOTHING;
    SELECT revision,on_hand INTO v_revision,v_on_hand FROM djm.stock_balances
      WHERE sparepart_id=v_line.sparepart_id FOR UPDATE;
    IF v_revision IS DISTINCT FROM v_line.balance_revision OR
       v_on_hand IS DISTINCT FROM v_line.snapshot_qty THEN
      RAISE EXCEPTION 'Stok berubah setelah opname; perlu hitung ulang.';
    END IF;
  END LOOP;
  FOR v_line IN SELECT * FROM djm.stock_opname_lines
    WHERE opname_id=p_opname_id ORDER BY sparepart_id
  LOOP
    IF v_line.adjustment_qty <> 0 THEN
      PERFORM djm.apply_stock_delta(v_line.sparepart_id,v_line.adjustment_qty,
        'opname_adjustment','stock_opname_lines',v_line.id,
        'opname:'||v_line.id::text,(SELECT auth.uid()),p_note);
    END IF;
  END LOOP;
  UPDATE djm.stock_opnames SET status='approved',decided_by=(SELECT auth.uid()),
    decided_at=now(),decision_note=p_note WHERE id=p_opname_id;
  INSERT INTO djm.audit_logs(actor_user_id,action,entity_type,entity_id)
    VALUES((SELECT auth.uid()),'opname_approved','stock_opname',p_opname_id);
  RETURN pg_catalog.jsonb_build_object('id',p_opname_id,'status','approved','replayed',false);
END; $$;
REVOKE ALL ON FUNCTION public.djm_approve_stock_opname(uuid,text) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.djm_approve_stock_opname(uuid,text) TO authenticated;

-- Internal schedule recalculation: latest confirmed ACTUAL event wins, never a WhatsApp contact.
CREATE FUNCTION djm.recalculate_engine_oil_schedule(p_vehicle_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_latest djm.vehicle_maintenance_events%ROWTYPE; v_due date; v_owner uuid;
BEGIN
  PERFORM 1 FROM djm.vehicles WHERE id=p_vehicle_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Kendaraan tidak ditemukan'; END IF;
  SELECT * INTO v_latest FROM djm.vehicle_maintenance_events
    WHERE vehicle_id=p_vehicle_id AND maintenance_type='engine_oil'
      AND status='confirmed'
    ORDER BY actual_date DESC,created_at DESC,id DESC LIMIT 1;
  IF v_latest.id IS NOT NULL THEN
    v_due := (v_latest.actual_date + interval '6 months')::date;
  ELSE
    v_due := NULL;
  END IF;
  SELECT customer_id INTO v_owner FROM djm.vehicle_ownership_history
    WHERE vehicle_id=p_vehicle_id AND valid_to IS NULL LIMIT 1;
  INSERT INTO djm.maintenance_schedules(
    vehicle_id,maintenance_type,latest_event_id,last_actual_date,maintenance_due_at,
    next_followup_at,contact_customer_id
  ) VALUES(
    p_vehicle_id,'engine_oil',v_latest.id,v_latest.actual_date,v_due,v_due,v_owner
  ) ON CONFLICT(vehicle_id,maintenance_type) DO UPDATE SET
    latest_event_id=EXCLUDED.latest_event_id,
    last_actual_date=EXCLUDED.last_actual_date,
    maintenance_due_at=EXCLUDED.maintenance_due_at,
    contact_customer_id=EXCLUDED.contact_customer_id,
    next_followup_at=CASE
      WHEN djm.maintenance_schedules.latest_event_id IS DISTINCT FROM EXCLUDED.latest_event_id
      THEN CASE WHEN djm.maintenance_schedules.reminder_enabled THEN EXCLUDED.maintenance_due_at ELSE NULL END
      ELSE djm.maintenance_schedules.next_followup_at END,
    snoozed_until=CASE
      WHEN djm.maintenance_schedules.latest_event_id IS DISTINCT FROM EXCLUDED.latest_event_id
      THEN NULL ELSE djm.maintenance_schedules.snoozed_until END,
    followup_status=CASE
      WHEN NOT djm.maintenance_schedules.reminder_enabled THEN 'opted_out'
      WHEN djm.maintenance_schedules.latest_event_id IS DISTINCT FROM EXCLUDED.latest_event_id THEN 'scheduled'
      ELSE djm.maintenance_schedules.followup_status END,
    version=djm.maintenance_schedules.version+1;
END; $$;
REVOKE ALL ON FUNCTION djm.recalculate_engine_oil_schedule(uuid) FROM PUBLIC,anon,authenticated;

CREATE FUNCTION public.djm_record_oil_change(
  p_vehicle_id uuid, p_actual_date date, p_source text,
  p_service_order_id uuid, p_request_key uuid, p_notes text DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_existing djm.vehicle_maintenance_events%ROWTYPE; v_event_id uuid;
  v_today date := (now() AT TIME ZONE 'Asia/Jakarta')::date;
BEGIN
  PERFORM djm.require_staff();
  IF p_request_key IS NULL OR p_actual_date IS NULL OR p_actual_date > v_today THEN
    RAISE EXCEPTION 'Tanggal oli atau request key tidak valid';
  END IF;
  IF p_source NOT IN ('djm','external_self_reported') THEN
    RAISE EXCEPTION 'Sumber penggantian oli tidak valid';
  END IF;
  IF p_source='djm' AND NOT EXISTS(
    SELECT 1 FROM djm.service_orders WHERE id=p_service_order_id
      AND vehicle_id=p_vehicle_id AND current_status='completed'
  ) THEN RAISE EXCEPTION 'Servis ganti oli DJM harus selesai'; END IF;
  IF p_source='djm' AND NOT EXISTS(
    SELECT 1 FROM djm.service_lines
    WHERE service_order_id=p_service_order_id AND maintenance_type='engine_oil'
      AND line_status='performed'
  ) THEN
    RAISE EXCEPTION 'Pekerjaan ganti oli aktual belum tercatat sebagai selesai';
  END IF;
  IF p_source='external_self_reported' AND p_service_order_id IS NOT NULL THEN
    RAISE EXCEPTION 'Servis luar tidak terhubung dengan WO DJM';
  END IF;
  -- Lock stable vehicle row so simultaneous schedule updates serialize.
  PERFORM 1 FROM djm.vehicles WHERE id=p_vehicle_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Kendaraan tidak ditemukan'; END IF;
  SELECT * INTO v_existing FROM djm.vehicle_maintenance_events
    WHERE idempotency_key=p_request_key;
  IF v_existing.id IS NOT NULL THEN
    IF v_existing.vehicle_id IS DISTINCT FROM p_vehicle_id OR
       v_existing.actual_date IS DISTINCT FROM p_actual_date OR
       v_existing.source IS DISTINCT FROM p_source OR
       v_existing.service_order_id IS DISTINCT FROM p_service_order_id THEN
      RAISE EXCEPTION 'Idempotency key sudah digunakan untuk operasi lain';
    END IF;
    RETURN pg_catalog.jsonb_build_object('event_id',v_existing.id,'replayed',true);
  END IF;
  INSERT INTO djm.vehicle_maintenance_events(
    vehicle_id,actual_date,source,service_order_id,idempotency_key,notes,recorded_by
  ) VALUES(p_vehicle_id,p_actual_date,p_source,
    CASE WHEN p_source='djm' THEN p_service_order_id ELSE NULL END,
    p_request_key,p_notes,(SELECT auth.uid())) RETURNING id INTO v_event_id;
  PERFORM djm.recalculate_engine_oil_schedule(p_vehicle_id);
  INSERT INTO djm.audit_logs(actor_user_id,action,entity_type,entity_id)
    VALUES((SELECT auth.uid()),'oil_change_recorded','maintenance_event',v_event_id);
  RETURN pg_catalog.jsonb_build_object('event_id',v_event_id,'replayed',false);
END; $$;
REVOKE ALL ON FUNCTION public.djm_record_oil_change(uuid,date,text,uuid,uuid,text) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.djm_record_oil_change(uuid,date,text,uuid,uuid,text) TO authenticated;

-- Record contact outcome. DOES NOT change maintenance events or due date.
CREATE FUNCTION public.djm_record_oil_followup(
  p_schedule_id uuid, p_expected_version integer, p_outcome text,
  p_contact_method text DEFAULT 'whatsapp', p_next_followup date DEFAULT NULL,
  p_note text DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_schedule djm.maintenance_schedules%ROWTYPE; v_next date; v_active boolean;
 v_status text; v_today date := (now() AT TIME ZONE 'Asia/Jakarta')::date;
BEGIN
  PERFORM djm.require_staff();
  SELECT * INTO STRICT v_schedule FROM djm.maintenance_schedules
    WHERE id=p_schedule_id FOR UPDATE;
  IF v_schedule.version <> p_expected_version THEN
    RAISE EXCEPTION 'Reminder sudah diperbarui pengguna lain, muat ulang data';
  END IF;
  IF p_contact_method NOT IN ('whatsapp','phone','in_person','other') THEN
    RAISE EXCEPTION 'Metode komunikasi tidak valid';
  END IF;
  IF NOT v_schedule.reminder_enabled AND p_outcome <> 'reactivated' THEN
    RAISE EXCEPTION 'Reminder nonaktif. Aktifkan kembali dengan izin pelanggan.';
  END IF;
  IF p_outcome NOT IN ('no_response','not_ready','outside_date_unknown',
     'opt_out','reactivated','contacted_no_outcome') THEN
     RAISE EXCEPTION 'Gunakan pencatatan event oli untuk hasil sudah ganti oli';
  END IF;
  IF p_outcome='no_response' THEN
    v_next := (v_today + interval '6 months')::date;
    v_status := 'snoozed'; v_active := true;
  ELSIF p_outcome='not_ready' OR p_outcome='outside_date_unknown' THEN
    IF p_next_followup IS NULL OR p_next_followup <= v_today THEN
      RAISE EXCEPTION 'Pilih tanggal follow-up di masa depan'; END IF;
    v_next := p_next_followup; v_status := 'snoozed'; v_active := true;
  ELSIF p_outcome='opt_out' THEN
    v_next := NULL; v_status := 'opted_out'; v_active := false;
  ELSIF p_outcome='reactivated' THEN
    v_next := COALESCE(v_schedule.maintenance_due_at,v_today);
    v_status := 'scheduled'; v_active := true;
  ELSE
    v_next := COALESCE(p_next_followup,v_schedule.next_followup_at);
    v_status := v_schedule.followup_status; v_active := v_schedule.reminder_enabled;
  END IF;
  INSERT INTO djm.maintenance_reminder_logs(
    schedule_id,vehicle_id,actor_user_id,contacted_customer_id,
    method,outcome,previous_followup_at,next_followup_at,note
  ) VALUES(p_schedule_id,v_schedule.vehicle_id,(SELECT auth.uid()),
    v_schedule.contact_customer_id,p_contact_method,p_outcome,
    v_schedule.next_followup_at,v_next,p_note);
  UPDATE djm.maintenance_schedules SET
    next_followup_at=v_next, reminder_enabled=v_active,
    followup_status=v_status,
    snoozed_until=CASE WHEN v_status='snoozed' THEN v_next ELSE NULL END,
    last_contacted_at=now(),version=version+1 WHERE id=p_schedule_id;
  RETURN pg_catalog.jsonb_build_object('schedule_id',p_schedule_id,
      'next_followup_at',v_next,'last_actual_date',v_schedule.last_actual_date,
      'maintenance_due_at',v_schedule.maintenance_due_at,'new_version',v_schedule.version+1);
END; $$;
REVOKE ALL ON FUNCTION public.djm_record_oil_followup(uuid,integer,text,text,date,text) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.djm_record_oil_followup(uuid,integer,text,text,date,text) TO authenticated;

CREATE FUNCTION public.djm_due_oil_reminders(p_limit integer DEFAULT 50)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_result jsonb; v_today date := (now() AT TIME ZONE 'Asia/Jakarta')::date;
BEGIN
  PERFORM djm.require_staff();
  IF p_limit IS NULL OR p_limit<1 OR p_limit>200 THEN RAISE EXCEPTION 'Limit tidak valid'; END IF;
  SELECT COALESCE(pg_catalog.jsonb_agg(x.payload ORDER BY x.next_followup), '[]'::jsonb)
   INTO v_result FROM (
    SELECT s.next_followup_at AS next_followup,
     pg_catalog.jsonb_build_object('schedule_id',s.id,'version',s.version,
       'vehicle_id',s.vehicle_id,'plate',v.current_plate,'vehicle',
       pg_catalog.concat_ws(' ',v.make,v.model),
       'customer_name',c.name,'whatsapp_phone',c.whatsapp_phone,
       'last_actual_date',s.last_actual_date,'maintenance_due_at',s.maintenance_due_at,
       'next_followup_at',s.next_followup_at,'status',s.followup_status) payload
    FROM djm.maintenance_schedules s
    JOIN djm.vehicles v ON v.id=s.vehicle_id
    LEFT JOIN djm.customers c ON c.id=s.contact_customer_id
    WHERE s.reminder_enabled AND s.next_followup_at <= v_today
    ORDER BY s.next_followup_at,s.id LIMIT p_limit
   ) x;
  RETURN v_result;
END; $$;
REVOKE ALL ON FUNCTION public.djm_due_oil_reminders(integer) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.djm_due_oil_reminders(integer) TO authenticated;

-- Append-only history: no silent editing/deletion of posted ledger/audit events.
CREATE FUNCTION djm.reject_history_mutation() RETURNS trigger
LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  RAISE EXCEPTION 'Riwayat bersifat append-only. Gunakan koreksi / reversal baru.';
END; $$;
CREATE TRIGGER protect_stock_movements BEFORE UPDATE OR DELETE ON djm.stock_movements
  FOR EACH ROW EXECUTE FUNCTION djm.reject_history_mutation();
CREATE TRIGGER protect_audit_logs BEFORE UPDATE OR DELETE ON djm.audit_logs
  FOR EACH ROW EXECUTE FUNCTION djm.reject_history_mutation();
CREATE TRIGGER protect_invoice_approval_events BEFORE UPDATE OR DELETE ON djm.invoice_approval_events
  FOR EACH ROW EXECUTE FUNCTION djm.reject_history_mutation();
CREATE TRIGGER protect_rack_movements BEFORE UPDATE OR DELETE ON djm.rack_movements
  FOR EACH ROW EXECUTE FUNCTION djm.reject_history_mutation();
CREATE TRIGGER protect_reminder_logs BEFORE UPDATE OR DELETE ON djm.maintenance_reminder_logs
  FOR EACH ROW EXECUTE FUNCTION djm.reject_history_mutation();
CREATE TRIGGER protect_issued_documents BEFORE UPDATE OR DELETE ON djm.issued_documents
  FOR EACH ROW EXECUTE FUNCTION djm.reject_history_mutation();
REVOKE ALL ON FUNCTION djm.reject_history_mutation() FROM PUBLIC, anon, authenticated;
COMMIT;


-- FILE: 004_djm_vehicle_catalogs.sql
-- DJM Schema v1.1 - Vehicle make/model catalogs and multi-vehicle customer API
-- Run AFTER migrations 001, 002, 003 on a DEVELOPMENT project.
-- Adds catalog tables and columns without dropping original data.
BEGIN;

CREATE TABLE djm.vehicle_brands (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL CHECK (length(btrim(name)) > 0),
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX vehicle_brands_name_ci_uq
  ON djm.vehicle_brands (lower(btrim(name)));

CREATE TABLE djm.vehicle_models (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  brand_id uuid NOT NULL REFERENCES djm.vehicle_brands(id) ON DELETE RESTRICT,
  name text NOT NULL CHECK (length(btrim(name)) > 0),
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(id,brand_id) -- Ensures a vehicle model belongs to the selected brand.
);
CREATE UNIQUE INDEX vehicle_models_brand_name_ci_uq
  ON djm.vehicle_models (brand_id, lower(btrim(name)));
CREATE INDEX vehicle_models_brand_idx ON djm.vehicle_models (brand_id);

ALTER TABLE djm.vehicles
  ADD COLUMN brand_id uuid REFERENCES djm.vehicle_brands(id) ON DELETE RESTRICT,
  ADD COLUMN model_id uuid;
ALTER TABLE djm.vehicles
  ADD CONSTRAINT vehicles_model_requires_brand CHECK (model_id IS NULL OR brand_id IS NOT NULL),
  ADD CONSTRAINT vehicles_model_matches_brand
    FOREIGN KEY(model_id,brand_id) REFERENCES djm.vehicle_models(id,brand_id) ON DELETE RESTRICT;
CREATE INDEX vehicles_brand_model_idx ON djm.vehicles(brand_id,model_id);

-- Preserve and normalize any legacy free-text makes/models from schema v1.0.
-- Rows with a model but no known make remain with model_id NULL for review.
INSERT INTO djm.vehicle_brands(name)
SELECT DISTINCT btrim(make) FROM djm.vehicles
WHERE NULLIF(btrim(make),'') IS NOT NULL
ON CONFLICT DO NOTHING;

INSERT INTO djm.vehicle_models(brand_id,name)
SELECT DISTINCT b.id, btrim(v.model)
FROM djm.vehicles v
JOIN djm.vehicle_brands b ON lower(btrim(b.name))=lower(btrim(v.make))
WHERE NULLIF(btrim(v.model),'') IS NOT NULL
ON CONFLICT DO NOTHING;

-- Convenience seed for DJM Korea-specialist workshop. Extendable in catalog.
INSERT INTO djm.vehicle_brands(name) VALUES ('Hyundai'),('Kia') ON CONFLICT DO NOTHING;
INSERT INTO djm.vehicle_models(brand_id,name)
SELECT b.id, model_name
FROM djm.vehicle_brands b
JOIN (VALUES ('Hyundai','Trajet'),('Hyundai','Avega'),
             ('Kia','Rio'),('Kia','Carnival')) AS example(brand_name,model_name)
  ON lower(btrim(b.name))=lower(example.brand_name)
ON CONFLICT DO NOTHING;

-- Backfill foreign keys from existing make/model. Leave textual columns unchanged
-- as legacy snapshots; new UI and new commands must use brand_id and model_id.
UPDATE djm.vehicles v SET brand_id=b.id
FROM djm.vehicle_brands b
WHERE v.brand_id IS NULL AND NULLIF(btrim(v.make),'') IS NOT NULL
  AND lower(btrim(b.name))=lower(btrim(v.make));
UPDATE djm.vehicles v SET model_id=m.id
FROM djm.vehicle_models m
WHERE v.model_id IS NULL AND v.brand_id=m.brand_id
  AND NULLIF(btrim(v.model),'') IS NOT NULL
  AND lower(btrim(m.name))=lower(btrim(v.model));

-- New internal tables inherit the existing deny-by-default boundary.
ALTER TABLE djm.vehicle_brands ENABLE ROW LEVEL SECURITY;
ALTER TABLE djm.vehicle_models ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON djm.vehicle_brands,djm.vehicle_models FROM PUBLIC,anon,authenticated;

-- Master catalog read; exposes no private customer information.
CREATE FUNCTION public.djm_list_vehicle_catalog()
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_result jsonb;
BEGIN
  PERFORM djm.require_staff();
  SELECT COALESCE(pg_catalog.jsonb_agg(
    pg_catalog.jsonb_build_object(
      'id',b.id,'name',b.name,
      'models', COALESCE((
        SELECT pg_catalog.jsonb_agg(
          pg_catalog.jsonb_build_object('id',m.id,'name',m.name) ORDER BY m.name)
        FROM djm.vehicle_models m WHERE m.brand_id=b.id AND m.is_active
      ),'[]'::jsonb)
    ) ORDER BY b.name
  ),'[]'::jsonb) INTO v_result
  FROM djm.vehicle_brands b WHERE b.is_active;
  RETURN v_result;
END; $$;
REVOKE ALL ON FUNCTION public.djm_list_vehicle_catalog() FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.djm_list_vehicle_catalog() TO authenticated;

-- Search all CURRENTLY OWNED vehicles for one customer (one customer -> N cars).
-- Old owners remain in vehicle_ownership_history, but are not exposed by this function.
CREATE FUNCTION public.djm_list_customer_vehicles(p_customer_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_result jsonb;
BEGIN
  PERFORM djm.require_staff();
  IF p_customer_id IS NULL THEN RAISE EXCEPTION 'Customer harus dipilih'; END IF;
  IF NOT EXISTS (SELECT 1 FROM djm.customers WHERE id=p_customer_id) THEN
    RAISE EXCEPTION 'Customer tidak ditemukan';
  END IF;
  SELECT COALESCE(pg_catalog.jsonb_agg(
    pg_catalog.jsonb_build_object(
      'vehicle_id',v.id,'plate',v.current_plate,
      'brand_id',v.brand_id,'brand',b.name,
      'model_id',v.model_id,'model',m.name,
      'year',v.production_year,'chassis_number',v.chassis_number,
      'engine_number',v.current_engine_number
    ) ORDER BY b.name,m.name,v.current_plate
  ),'[]'::jsonb) INTO v_result
  FROM djm.vehicle_ownership_history o
  JOIN djm.vehicles v ON v.id=o.vehicle_id
  LEFT JOIN djm.vehicle_brands b ON b.id=v.brand_id
  LEFT JOIN djm.vehicle_models m ON m.id=v.model_id
  WHERE o.customer_id=p_customer_id AND o.valid_to IS NULL AND v.is_active;
  RETURN v_result;
END; $$;
REVOKE ALL ON FUNCTION public.djm_list_customer_vehicles(uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.djm_list_customer_vehicles(uuid) TO authenticated;

-- Register a NEW vehicle to an EXISTING customer. One customer may own N vehicles.
-- Always make a fresh vehicle UUID; do NOT duplicate a vehicle when a plate/owner changes.
-- Ownership transfer and plate/engine updates require separately-reviewed commands.
CREATE FUNCTION public.djm_register_vehicle(
  p_customer_id uuid, p_brand_id uuid, p_model_id uuid DEFAULT NULL,
  p_plate text DEFAULT NULL, p_chassis text DEFAULT NULL,
  p_engine text DEFAULT NULL, p_year integer DEFAULT NULL,
  p_color text DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_vehicle uuid; v_brand text; v_model text;
        v_plate text; v_chassis text; v_engine text;
BEGIN
  PERFORM djm.require_staff();
  IF p_customer_id IS NULL OR NOT EXISTS (
    SELECT 1 FROM djm.customers WHERE id=p_customer_id AND is_active
  ) THEN RAISE EXCEPTION 'Customer tidak ditemukan atau nonaktif'; END IF;

  SELECT b.name INTO v_brand FROM djm.vehicle_brands b
    WHERE b.id=p_brand_id AND b.is_active;
  IF v_brand IS NULL THEN RAISE EXCEPTION 'Merek kendaraan tidak valid'; END IF;

  IF p_model_id IS NOT NULL THEN
    SELECT m.name INTO v_model FROM djm.vehicle_models m
      WHERE m.id=p_model_id AND m.brand_id=p_brand_id AND m.is_active;
    IF v_model IS NULL THEN
      RAISE EXCEPTION 'Model tidak sesuai dengan merek kendaraan';
    END IF;
  END IF;

  v_plate := NULLIF(btrim(p_plate),'');
  v_chassis := NULLIF(btrim(p_chassis),'');
  v_engine := NULLIF(btrim(p_engine),'');

  IF v_plate IS NULL AND v_chassis IS NULL AND v_engine IS NULL THEN
    RAISE EXCEPTION 'Minimal isi plat, nomor rangka, atau nomor mesin';
  END IF;

  INSERT INTO djm.vehicles(
    current_plate,chassis_number,chassis_verified,current_engine_number,
    brand_id,model_id,make,model,production_year,color
  ) VALUES(
    v_plate,v_chassis,false,v_engine,
    p_brand_id,p_model_id,v_brand,v_model,p_year,NULLIF(btrim(p_color),'')
  ) RETURNING id INTO v_vehicle;

  INSERT INTO djm.vehicle_ownership_history(vehicle_id,customer_id,valid_from,recorded_by)
    VALUES(v_vehicle,p_customer_id,(now() AT TIME ZONE 'Asia/Jakarta')::date,(SELECT auth.uid()));
  IF v_plate IS NOT NULL THEN
    INSERT INTO djm.vehicle_plate_history(vehicle_id,plate_number,valid_from,recorded_by)
      VALUES(v_vehicle,v_plate,(now() AT TIME ZONE 'Asia/Jakarta')::date,(SELECT auth.uid()));
  END IF;
  IF v_engine IS NOT NULL THEN
    INSERT INTO djm.vehicle_engine_history(vehicle_id,engine_number,valid_from,recorded_by)
      VALUES(v_vehicle,v_engine,(now() AT TIME ZONE 'Asia/Jakarta')::date,(SELECT auth.uid()));
  END IF;
  INSERT INTO djm.audit_logs(actor_user_id,action,entity_type,entity_id,metadata)
    VALUES((SELECT auth.uid()),'vehicle_registered','vehicle',v_vehicle,
      pg_catalog.jsonb_build_object('customer_id',p_customer_id,'brand_id',p_brand_id,'model_id',p_model_id));
  RETURN pg_catalog.jsonb_build_object('vehicle_id',v_vehicle,'customer_id',p_customer_id);
END; $$;
REVOKE ALL ON FUNCTION public.djm_register_vehicle(uuid,uuid,uuid,text,text,text,integer,text) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.djm_register_vehicle(uuid,uuid,uuid,text,text,text,integer,text) TO authenticated;

COMMIT;
