# Diant Jaya Motor · Sistem Bengkel

Aplikasi web untuk Owner dan Admin bengkel: PKB, penawaran, tagihan, kasir, stok, pengadaan, belanja material, pengingat ganti oli, dan laporan. React + TypeScript + Vite + Tailwind v4 (PWA) di `apps/web`, Supabase di `supabase/`, disajikan Cloudflare Workers.

## Mulai

1. Baca [AGENTS.md](AGENTS.md), [indeks dokumen](docs/PROJECT_INDEX.md), dan [status pengembangan](docs/DEVELOPMENT_STATUS.md).
2. Salin `apps/web/.env.example` menjadi `apps/web/.env.local` dan isi URL serta publishable key Supabase. Jangan commit file itu.
3. Jalankan:

```sh
cd apps/web
npm ci
npm run dev
```

## Pemeriksaan

CI menjalankan semuanya pada setiap pull request ([ci.yml](.github/workflows/ci.yml)).

| Perintah (dari `apps/web`) | Isi |
|---|---|
| `npm run lint && npm run typecheck && npm run test:unit` | Pemeriksaan cepat |
| `npm run test:e2e` | Playwright dengan Supabase palsu; tidak menyentuh produksi |
| `PGHOST=127.0.0.1 PGUSER=postgres ../../supabase/tests/run_local.sh` | Uji SQL pada PostgreSQL lokal sekali pakai |

## Database dan rilis

- `supabase/migrations/` adalah sumber SQL resmi. Sebagian migration diterapkan lewat SQL, jadi **jangan** menjalankan `supabase db push`, `migration repair`, atau `db reset` ke remote. Status tiap migration ada di [MIGRATION_STATUS.md](supabase/MIGRATION_STATUS.md).
- Langkah rilis ada di [RELEASE_PLAYBOOK.md](docs/RELEASE_PLAYBOOK.md).
- Aturan bisnis yang belum diputuskan ada di [OPEN_DECISIONS.md](docs/decisions/OPEN_DECISIONS.md).
