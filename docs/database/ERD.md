# Diant Jaya Motor — ERD v1.1

Dokumen ini merangkum relasi inti dari migrasi `001_djm_core_schema.sql`. Diagram dipisah agar tetap terbaca.

## A. Pelanggan, kendaraan dan identitas permanen

```mermaid
erDiagram
  CUSTOMERS ||--o{ VEHICLE_OWNERSHIP_HISTORY : owns_during
  VEHICLES ||--o{ VEHICLE_OWNERSHIP_HISTORY : ownership_history
  VEHICLES ||--o{ VEHICLE_PLATE_HISTORY : plate_changes
  VEHICLES ||--o{ VEHICLE_ENGINE_HISTORY : engine_changes
  VEHICLES ||--o{ SERVICE_ORDERS : service_history
  CUSTOMERS ||--o{ SERVICE_ORDERS : billed_customer
  VEHICLES ||--o{ VEHICLE_MAINTENANCE_EVENTS : maintenance
  VEHICLES ||--o{ MAINTENANCE_SCHEDULES : active_schedule
  CUSTOMERS {
    uuid id PK
    text name
    text whatsapp_phone
  }
  VEHICLES {
    uuid id PK
    text current_plate
    text chassis_number
    text current_engine_number
  }
  VEHICLE_OWNERSHIP_HISTORY {
    uuid vehicle_id FK
    uuid customer_id FK
    date valid_from
    date valid_to
  }
```

Plat nomor dan nomor mesin adalah atribut yang dapat berubah. Kunci permanen seluruh relasi adalah `vehicles.id`.

## A.1 Master Merek/Model Kendaraan (v1.1)

```mermaid
erDiagram
  VEHICLE_BRANDS ||--o{ VEHICLE_MODELS : has
  VEHICLE_BRANDS ||--o{ VEHICLES : selected_brand
  VEHICLE_MODELS ||--o{ VEHICLES : selected_model
  CUSTOMERS ||--o{ VEHICLE_OWNERSHIP_HISTORY : currently_or_previously_owns
  VEHICLES ||--o{ VEHICLE_OWNERSHIP_HISTORY : one_active_owner
  VEHICLE_BRANDS {
    uuid id PK
    text name UK
  }
  VEHICLE_MODELS {
    uuid id PK
    uuid brand_id FK
    text name
  }
  VEHICLES {
    uuid id PK
    uuid brand_id FK
    uuid model_id FK
    text current_plate
    text chassis_number
    text current_engine_number
  }
```

**Model dipilih sesuai merek.** Satu pelanggan bisa memiliki banyak kendaraan. Indeks unik pemilik aktif adalah berdasarkan kendaraan, bukan pelanggan.

## B. Pekerjaan servis dan dokumen titipan

```mermaid
erDiagram
  SERVICE_ORDERS ||--o{ DIAGNOSES : has
  SERVICE_ORDERS ||--o{ ESTIMATE_VERSIONS : revised_estimates
  ESTIMATE_VERSIONS ||--o{ ESTIMATE_LINES : contains
  ESTIMATE_VERSIONS ||--o| CUSTOMER_APPROVALS : approval
  SERVICE_ORDERS ||--o{ SERVICE_LINES : work_performed
  SERVICE_ORDERS ||--o{ MECHANIC_ASSIGNMENTS : assigns
  MECHANICS ||--o{ MECHANIC_ASSIGNMENTS : assigned
  SERVICE_ORDERS ||--o| VEHICLE_HANDOVERS : parked_at_workshop
  VEHICLE_HANDOVERS ||--o{ HANDOVER_CHECKLIST_ITEMS : has
  SERVICE_ORDERS ||--o{ SERVICE_STATUS_EVENTS : timeline
  SERVICE_LINES ||--o| INVOICE_LINES : billed_as
```

Persetujuan estimasi **per versi**, bukan satu boolean global di service order. Mekanik tidak harus login.

## C. Pembelian, stok dan transaksi

```mermaid
erDiagram
  RACK_LOCATIONS ||--o{ SPAREPARTS : primary_location
  SPAREPARTS ||--o| STOCK_BALANCES : current_amount
  SPAREPARTS ||--o{ STOCK_MOVEMENTS : immutable_ledger
  SPAREPARTS ||--o{ RACK_MOVEMENTS : moves
  SUPPLIERS ||--o{ PURCHASES : vendor
  PURCHASES ||--o{ PURCHASE_LINES : contains
  SERVICE_ORDERS ||--o{ PURCHASES : direct_or_external
  SPAREPARTS ||--o{ PURCHASE_LINES : may_include
  SERVICE_ORDERS ||--o| INVOICES : invoice
  INVOICES ||--o{ INVOICE_LINES : item_snapshot
  INVOICES ||--o{ INVOICE_APPROVAL_EVENTS : approval_log
  INVOICES ||--o{ DISCOUNT_REQUESTS : request
  INVOICES ||--o{ PAYMENTS : cash_received
  STOCK_OPNAMES ||--o{ STOCK_OPNAME_LINES : counted
  SPAREPARTS ||--o{ STOCK_OPNAME_LINES : compare
```

`stock_balances` hanya saldo cepat; `stock_movements` merupakan histori append-only. Posting pembelian restock menambah stok; pembelian langsung untuk servis dan jasa bubut **tidak** menambah stok gudang.

## D. Oli, reminder dan akses tracking opsional

```mermaid
erDiagram
  VEHICLES ||--o{ VEHICLE_MAINTENANCE_EVENTS : changes
  VEHICLES ||--o{ MAINTENANCE_SCHEDULES : active_per_type
  VEHICLE_MAINTENANCE_EVENTS ||--o{ MAINTENANCE_SCHEDULES : latest_source
  MAINTENANCE_SCHEDULES ||--o{ MAINTENANCE_REMINDER_LOGS : followup_history
  MAINTENANCE_SCHEDULES ||--o{ APP_NOTIFICATIONS : dashboard_alerts
  SERVICE_ORDERS ||--o{ TRACKING_TOKENS : optional_public_links
  TRACKING_TOKENS ||--o{ TRACKING_ACCESS_AUDIT : access_attempts
  VEHICLE_MAINTENANCE_EVENTS {
    uuid id PK
    uuid vehicle_id FK
    date actual_date
    text source
    text status
  }
  MAINTENANCE_SCHEDULES {
    uuid id PK
    uuid vehicle_id FK
    date maintenance_due_at
    date next_followup_at
    boolean reminder_enabled
  }
```

Tanggal servis aktual, jatuh tempo 6 bulan, dan jadwal komunikasi berikutnya disimpan terpisah. Public tracking harus melalui endpoint verifikasi token; **tidak** ada akses `anon` langsung ke tabel private.
