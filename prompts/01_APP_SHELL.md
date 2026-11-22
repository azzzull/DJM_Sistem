# PROMPT 01 — Scaffold & reusable UI shell

Baca `AGENTS.md`, `docs/uiux/DJM_Prototype_v1.2_REFERENCE.html`, `docs/uiux/BRAND_TOKENS_v1.2.md`, `docs/uiux/CODEX_IMPLEMENTATION_BRIEF_v1.1.md`, dan `docs/setup/MODERN_WEB_GUIDANCE.md`.

**Task:** scaffold Vite React + TypeScript di `apps/web/` (jangan overwrite root), Tailwind CSS v4, routing, PWA manifest/icon, responsive shell & shared components. Implementasikan visual DJM v1.2 (logo asli + merah `#ED1B24`, netral putih/charcoal), mobile bottom nav, desktop/tablet sidebar fixed, white space dan hierarki sederhana. Buat satu UI component set reusable (Button, Input, SelectField berbasis Radix, DialogShell, FormField, Card, Badge, Topbar/Nav); jangan mix banyak library. Gunakan Modern Web Guidance relevan untuk dialog, animasi, layout, aksesibilitas (atau nyatakan fallback yang dipakai). Respect reduced motion.

Buat shell untuk halaman Beranda, Servis, Stok, Kasir, Persetujuan Owner, Lainnya tanpa mengklaim transaksi dummy tersimpan. Tidak perlu CRUD/backend transaksi pada prompt ini. Siapkan design tokens, empty/loading/error states.

**Acceptance:** lint + TS check + build; audit screenshot/Playwright 320/360/375/390/430/768/1024/1440 untuk tidak ada real horizontal overflow termasuk dialog/dropdown. Buktikan sidebar tidak bergerak saat halaman scroll dan bottom nav tidak menutup konten.

Output hanya: file diubah, library dipilih dan alasan ringkas, command/test dijalankan dan hasilnya, gap yang belum dikerjakan. Jangan memasang database/schema ulang.
