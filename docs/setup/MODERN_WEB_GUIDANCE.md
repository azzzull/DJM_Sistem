# Modern Web Guidance untuk Codex

Sumber resmi: https://developer.chrome.com/docs/modern-web-guidance/get-started

Jika Codex mendukung plugin:

```bash
codex plugin marketplace add GoogleChrome/modern-web-guidance
codex plugin add modern-web-guidance@googlechrome
```

Cek dukungan versi Codex yang digunakan. Jika plugin tidak tersedia, **jangan klaim terpasang**. Sebagai fallback lihat/retrieve guides resmi untuk use case yang spesifik:

```bash
npx modern-web-guidance@latest search "responsive mobile modal dialog focus animation reduced motion"
npx modern-web-guidance@latest search "prevent horizontal overflow responsive grid layout"
```

Review panduan accessibility, modal/dialog & top layer, CSS layout, responsive/touch-safe design, motion/reduced motion, dan performance. Terapkan progressive enhancement/fallback untuk browser yang belum mendukung API modern.

Syarat audit saat mengerjakan UI:
- Dialog: Escape, focus return, backdrop, scroll lock, no clipping, dynamic viewport/keyboard.
- Dropdown: satu komponen Radix controlled Select, keyboard/tab/aria.
- Animations: only transform/opacity when possible, prefers-reduced-motion.
- Mobile: safe-area, no overflow, no content behind bottom nav.
