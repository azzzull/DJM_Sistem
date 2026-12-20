# Index dokumen proyek DJM

| Sumber | Path | Status / ketentuan |
|---|---|---|
| Handoff development | [docs/DEVELOPMENT_STATUS.md](DEVELOPMENT_STATUS.md) | Baca saat memulai thread. Status fitur, deployment, bukti uji, blocker, dan langkah selanjutnya. |
| Playbook rilis | [Validasi build, PWA, deployment, dan UAT](RELEASE_PLAYBOOK.md) | Prosedur yang dipakai ulang tiap rilis. |
| Riwayat perubahan | [docs/CHANGELOG.md](CHANGELOG.md) | Ringkasan per milestone |
| PRD v0.3 lengkap | `docs/prd/DJM_PRD_v0.3_CANONICAL.md` | **Jangan edit**. Versi PDF juga disertakan. |
| Architecture Blueprint v1.0 | `docs/architecture/DJM_Architecture_Business_Logic_v1.0.md` | Dokumen keputusan proses, status, dan keamanan |
| Blueprint Alur Bisnis Bengkel V1 | [Alur bisnis DJM](blueprint/DJM_BUSINESS_WORKFLOW.md) | Alur resmi dari penerimaan PKB hingga pembayaran dan serah terima |
| Blueprint Inventory & Procurement V1 | [Master Sparepart, Inventory & Procurement](blueprint/INVENTORY_PROCUREMENT_V1.md) | Spesifikasi bisnis disetujui. Mencakup harga, izin, mutasi stok, dan ACC pembelian. |
| INV-01 Master Sparepart & Supplier | [Pemetaan produksi dan kontrak 024](database/INV_01_MASTER_INVENTORY.md) | Audit ledger 023, perlindungan modal, kompatibilitas historis, dan bukti deployment 024. |
| INV-03 Katalog & Pricelist Jasa | [Kontrak Migration 034](database/INV_03_SERVICE_PRICELIST.md) | Simpan atomik, tarif per model, izin Owner/Admin, dan resolver untuk fase estimasi. |
| INV-STOCK-01 Stok Barang | [Kontrak dan gerbang rilis](database/INV_STOCK_01.md) | Daftar, riwayat ledger, stok opname, dan batas integrasi penerimaan/pengeluaran. |
| INV-05/06 Pengadaan dan Penerimaan | [Kontrak Migration 036 dan UAT](database/INV_PROCUREMENT.md) | PR, ACC Owner, realisasi, penerimaan parsial dan pembatasan jalur legacy. SQL serta Worker produksi terverifikasi. UAT transaksi menunggu pengguna. |
| SQL migrations | `supabase/migrations/20261119000100...` s.d. `...00400...` | **Versi orisinal**, sudah pernah diaplikasikan via SQL Editor di remote; jangan push ulang |
| Riwayat dan proposal SQL | [Migration Status](../supabase/MIGRATION_STATUS.md) · [supabase/proposals/](../supabase/proposals/) | 008–012 sudah live. Bagian 005–007 yang belum ditindaklanjuti tetap draft review. |
| Combined SQL | `docs/database/DJM_v1.1_Combined_REFERENCE_ONLY.sql` | Referensi untuk database **baru/kosong**; bukan migration tambahan |
| DB guide & ERD | `docs/database/` | Periksa terutama bagian "BELUM SELESAI" |
| DB tests | `supabase/tests/` | Smoke-test/health-check; rollback sesuai tes, periksa sebelum eksekusi |
| P2-01 Customer Management | `docs/database/P2_01_CUSTOMER_MANAGEMENT.md` | Kontrak RPC, kandidat 008–009, preflight, dan urutan review |
| P2-01B Daftar Pelanggan | [Kontrak dan deployment](database/P2_01B_CUSTOMER_MANAGEMENT_LIST.md) | Kandidat RPC 010, pagination, izin, dan status integrasi |
| P2-03 Registrasi Kendaraan | [Kontrak registri](database/P2_03_VEHICLE_REGISTRATION_MANAGEMENT.md) | RPC 012, registrasi atomik, deduplikasi, daftar/detail, dan rollout |
| Revisi final P2-03 | [Kontrak revisi](database/P2_03_VEHICLE_MANAGEMENT_REVISION.md) | Simpan satu aksi, resolusi duplikasi, perubahan identitas, katalog, dan migration 013 |
| P3-01 Buat PKB | [Kontrak dan gerbang produksi](database/P3_01_PKB_CREATION.md) | Simpan atomik, daftar/detail, dan migration 016 produksi |
| P3-02 KPI PKB | [Kontrak Dashboard](database/P3_02_DASHBOARD_PKB_KPIS.md) | Agregasi per role dan Pekerjaan Terbaru lewat migration 018 |
| P3-02B Pengelolaan PKB | [Kontrak pengelolaan](database/P3_02B_PKB_MANAGEMENT.md) | Penugasan pascapembuatan dan transisi status yang tersedia |
| P3-03 Pekerjaan Servis | [Kontrak pekerjaan](database/P3_03_SERVICE_JOBS.md) | [Alur Detail Servis, dokumen, dan dependensi](database/P3_03_SERVICE_JOBS.md#penyelarasan-detail-servis--24-november-2026), penanggung jawab, riwayat, dan gerbang FR-04 |
| Shared Management UI | [Panduan komponen](uiux/SHARED_MANAGEMENT_UI.md) | Pola hub, daftar responsif, dan detail |
| UI reference v1.2 | `docs/uiux/DJM_Prototype_v1.2_REFERENCE.html` | Visual demo dummy, **tidak** dijadikan backend logic |
| UI handoff v1.1 | `docs/uiux/CODEX_IMPLEMENTATION_BRIEF_v1.1.md` | Aturan interaksi dan CSS reusable |
| Logo + tokens | `assets/brand/`, `docs/uiux/BRAND_TOKENS_v1.2.md` | Logo asli, merah `#ED1B24` |
| Kontrak customer-vehicle-PKB | `docs/contracts/CUSTOMER_VEHICLE_PKB_FLOW.md` | **Wajib** untuk pendaftaran PKB |
| Addendum Master Data kontekstual | `docs/contracts/CONTEXTUAL_MASTER_DATA_ADDENDUM.md` | Keputusan UX DJM dan kontrak API untuk review |
| Keputusan terbuka | `docs/decisions/OPEN_DECISIONS.md` | Tidak boleh diasumsikan final |
| Prompt Codex | `prompts/` | Jalankan berurutan, satu fase per percakapan |

**Urutan prioritas:** PRD bisnis > Architecture decisions > DB migration actual + gap docs > UI v1.2 + UX handoff. Semua tambahan ditulis sebagai ADR/migration baru, bukan ubah baseline.
