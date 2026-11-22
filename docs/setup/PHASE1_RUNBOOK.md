# Runbook memulai proyek

1. Ekstrak ZIP ke `Diant-Jaya-Motor/` di PC; buka folder root di VS Code/Codex (BUKAN hanya folder `apps/web`).
2. Baca `README.md`, `AGENTS.md`, `docs/PROJECT_INDEX.md`, `docs/database/IMPLEMENTATION_GUIDE.md`.
3. Siapkan Node LTS; Codex harus cek versi Node dan dependensi yang kompatibel. Supabase CLI hanya jika ingin local DB (perlu Docker), bukan syarat untuk UI awal.
4. Instal Modern Web Guidance untuk Codex bila didukung (`docs/setup/MODERN_WEB_GUIDANCE.md`).
5. Jalankan `prompts/00_PREFLIGHT.md`, kemudian `prompts/01_APP_SHELL.md`, lalu `prompts/02_AUTH_RBAC.md`, audit `prompts/04_QUALITY_GATE.md`.
6. `prompts/03_CUSTOMER_VEHICLE_PKB_CONTRACT.md` adalah persiapan ke Phase 2; lakukan setelah Phase 1 stabil, tanpa memaksa CRUD PKB yang belum ada.
7. Saat Codex membuat frontend di **`apps/web/`** (folder dibuat oleh Codex, belum ada di ZIP), `.env.local` dibuat dari `docs/setup/ENV_EXAMPLE.txt` dan **JANGAN di-commit**.
8. Jangan menjalankan `db push` ke Supabase remote yang sudah pernah menerima SQL v1.1 secara manual. Sinkronisasi riwayat migrasi harus diselesaikan dulu.

## Catatan Supabase migration history
- Repo berisi 4 file SQL ASLI sesuai `001–004` dari schema v1.1, namanya diberi prefix timestamp untuk kompatibel Supabase CLI.
- Untuk **database baru kosong**, jalankan migration urut pada local / dev baru setelah uji SQL.
- Untuk **project remote DJM yang sudah dibuat lewat SQL Editor**, *jangan ulangi 001–004*. Pastikan state remote (schema, fungsi dan seed) sama; lakukan prosedur baseline migration history yang aman setelah audit. CLI `db reset --remote/--linked` dapat MENGHAPUS data remote.
- Migration baru dibuat additive dengan file bertimestamp baru, review + test di dev sebelum apply. Jangan ubah migration historis atau pakai combined SQL bersama 001–004.
