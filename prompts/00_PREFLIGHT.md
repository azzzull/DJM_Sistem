# PROMPT 00 — Audit sources dan rencana (read-only)

Baca `AGENTS.md` dan `docs/PROJECT_INDEX.md`, kemudian PRD v0.3, Architecture v1.0, DB implementation guide/migration 004, UI prototype/tokens v1.2, dan kontrak `CUSTOMER_VEHICLE_PKB_FLOW.md`. **Jangan ubah file dan jangan jalankan SQL apa pun dulu.**

Output singkat:
1. Ringkasan stack & sumber kebenaran.
2. Scope Phase 1 vs Phase 2 serta API RPC yang sudah ada vs belum ada (cek SQL aktual).
3. Daftar risiko: schema remote sudah dipasang via SQL Editor, PRD immutable, customer–vehicle ownership matching backend, owner/admin financial permission.
4. Rencana 3–5 langkah konkret untuk Phase 1 + command test.

Jangan membuat asumsi atau membangun modul lain di luar scope. Tunggu prompt berikutnya untuk coding.
