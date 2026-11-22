# DIANT JAYA MOTOR — Phase 1 Codex Workspace

**Azzz Work** · Workshop Management System · Mobile-first PWA

## Mulai di sini

1. Ekstrak ZIP ini ke folder `Diant-Jaya-Motor/`.
2. Buka **root** folder tersebut di VS Code/Codex.
3. Baca `AGENTS.md` dan `docs/PROJECT_INDEX.md`; file referensi lengkap sudah tersedia.
4. Kirim isi `prompts/00_PREFLIGHT.md` ke Codex dulu, lanjut satu prompt per tahap.
5. Codex akan men-scaffold React app di `apps/web/`; jangan men-scaffold ke root karena root memuat `docs/`, `supabase/`, dan `prompts/`.
6. Saat auth akan dihubungkan, isi `apps/web/.env.local` sesuai `docs/setup/ENV_EXAMPLE.txt` **secara lokal**, jangan kirim kredensial ke chat atau Git.

## Struktur folder

```
Diant-Jaya-Motor/
├─ AGENTS.md                         # Aturan permanen Codex; wajib baca
├─ README.md
├─ apps/
│  └─ web/                           # DIBUAT CODEX: Vite React TS frontend
├─ assets/brand/                     # Logo resmi DJM
├─ docs/
│  ├─ prd/                            # PRD v0.3 (sumber asli)
│  ├─ architecture/                   # Blueprint business logic
│  ├─ database/                       # ERD, guide, SQL combined referensi
│  ├─ uiux/                           # UI prototype v1.2, tokens, component refs
│  ├─ contracts/                      # Kontrak customer → kendaraan → PKB
│  ├─ decisions/                      # Decisions pending
│  ├─ qa/                             # Acceptance criteria
│  └─ setup/                          # Env + langkah memulai
├─ supabase/
│  ├─ migrations/                     # SQL 001–004 historis, urut timestamp
│  └─ tests/                          # SQL smoke & health check
└─ prompts/                           # Prompt Codex per langkah
```

## Target akhir Phase 1
- Aplikasi React + TS + Tailwind v4, tampilan DJM v1.2 nyata di `apps/web`.
- PWA app-like, bottom nav mobile, sidebar fixed desktop, reusable components, zero actual horizontal overflow.
- Supabase Auth Owner/Admin, role guards via protected RPC, environment aman.
- Kerangka modul UI + API service abstraction untuk Phase 2, tanpa pura-pura CRUD/PKB sudah real.
- Test basic, responsive, a11y, and build gates.

## Keputusan penting Customer → Kendaraan → PKB
**Customer A dipilih → hanya daftar kendaraan DJM yang terkait aktif dengan Customer A.** Jika kendaraan belum ada → `Tambah kendaraan` *dalam konteks* Customer A, lalu pilihan bertambah. Saat customer diganti, reset kendaraan yang dipilih. Brand Hyundai hanya model Hyundai, Kia hanya model Kia. Periksa kemungkinan kendaraan sudah ada sebelum menambah; **perubahan plat atau pemilik bukan kendaraan baru**. Validasi relasi di backend saat create PKB; foreign keys per tabel tidak cukup. Baca `docs/contracts/CUSTOMER_VEHICLE_PKB_FLOW.md`.

## PENTING: Remote Supabase sudah pernah dipasang manual!
SQL di `supabase/migrations/` adalah salinan asli historis dari versi 1.1, **bukan perintah untuk menjalankannya lagi** pada remote yang sudah ada. Jangan `supabase db push` atau `db reset --remote` hingga baseline migration dicocokkan. Lihat `docs/setup/PHASE1_RUNBOOK.md`.

## Batasan saat ini
Repo ini adalah **handoff/setup pack**, bukan aplikasi siap run. Folder `apps/web` dan `node_modules` akan dibangun Codex. Schema v1.1 masih punya API bisnis belum lengkap dan belum lolos full end-to-end Supabase production tests. PRD yang ada dipertahankan persis tanpa revisi.
