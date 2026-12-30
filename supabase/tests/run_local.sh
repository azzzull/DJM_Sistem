#!/usr/bin/env bash
# Menjalankan uji SQL pada PostgreSQL LOKAL sekali pakai. Setiap file dijalankan pada tahap migration yang ditulis di kepalanya.
# Pakai: PGHOST=127.0.0.1 PGPORT=5432 PGUSER=postgres PGPASSWORD=... supabase/tests/run_local.sh
# Gagal bila ada baris GAGAL, ERROR yang tidak diharapkan, atau ERROR yang diharapkan tetapi tidak muncul.
set -euo pipefail
cd "$(dirname "$0")"
host=${PGHOST:-127.0.0.1}
case "$host" in 127.0.0.1|localhost|::1) ;; *) echo "Ditolak: $host bukan PostgreSQL lokal." >&2; exit 2;; esac
export PGHOST="$host" PGOPTIONS='-c client_min_messages=warning'
out=$(mktemp -d); prefix="djm_uji_$$"; status=0
cleanup() {
  psql -XAtqd postgres -c "select datname from pg_database where datname like '${prefix}%'" | while read -r db; do dropdb --if-exists "$db"; done
  [ -n "${KEEP:-}" ] && cp "$out"/* "$KEEP"/ || true
  rm -rf "$out"
}
trap cleanup EXIT

migrate() { # migrate <db> <nomor awal> <nomor akhir>
  local n file
  for n in $(seq -f '%03g' "$2" "$3"); do
    file=$(compgen -G "../migrations/*_${n}_*.sql") || continue # nomor yang tidak pernah dipakai dilewati
    psql -Xq -v ON_ERROR_STOP=1 -d "$1" -f "$file" >/dev/null
  done
}
seed() { psql -Xq -v ON_ERROR_STOP=1 -d "$1" -f "$2" >/dev/null; }
check() { # check <db> <file>
  psql -XAtq -d "$1" -f "$2" >"$out/$2.txt" 2>&1 || true
  # Label yang memuat "harus" wajib diikuti minimal satu ERROR sebelum label atau hasil OK berikutnya.
  awk -v file="$2" '
    function tutup() { if (label!="" && !seen) { print "  tidak ditolak: " label; bad++ } label=""; seen=0 }
    /ERROR:/ { if (label=="") { print "  ERROR tak terduga: " $0; bad++ } seen=1; next }
    /(^|\|)OK / { tutup(); ok++; next }
    /harus/ { tutup(); label=$0; next }
    /^---/ { tutup(); next }
    /GAGAL/ { tutup(); print "  " $0; bad++; next }
    END { tutup(); if (!ok) { print "  tidak ada pemeriksaan OK"; bad++ }
      printf "%s %s (%d OK)\n", bad ? "GAGAL" : "LULUS", file, ok; exit bad ? 1 : 0 }' "$out/$2.txt" || { status=1; return 0; }
}
stage() { createdb -T "${prefix}_$1" "${prefix}_$2"; }

createdb "${prefix}_050"
seed "${prefix}_050" 00_local_supabase_stub.sql
migrate "${prefix}_050" 1 50
stage 050 t75; check "${prefix}_t75" 75_pkb_status_partial_approval_local.sql

# 73 → 78 memakai satu database berurutan, sesuai urutan rilis 051–053.
stage 050 kasir; kasir="${prefix}_kasir"
migrate "$kasir" 51 51
check "$kasir" 73_pkb_quote_flow_final_bill_local.sql
check "$kasir" 76_cashier_local.sql
migrate "$kasir" 52 52
check "$kasir" 77_counter_sale_discount_local.sql
seed "$kasir" 78_notifications_seed_local.sql
migrate "$kasir" 53 53
check "$kasir" 78_notifications_local.sql

stage 050 054; migrate "${prefix}_054" 51 54
stage 054 t79; check "${prefix}_t79" 79_procurement_simplified_local.sql
stage 054 t80; seed "${prefix}_t80" 80_sparepart_products_seed_local.sql; migrate "${prefix}_t80" 55 55
check "${prefix}_t80" 80_sparepart_products_local.sql

stage 054 056; migrate "${prefix}_056" 55 56
stage 056 t81; check "${prefix}_t81" 81_service_job_work_state_local.sql
stage 056 057; migrate "${prefix}_057" 57 57
stage 057 t82; check "${prefix}_t82" 82_workshop_record_plans_local.sql
stage 057 058; migrate "${prefix}_058" 58 58
stage 058 t83; check "${prefix}_t83" 83_material_purchases_local.sql
stage 058 t84; seed "${prefix}_t84" 84_oil_reminder_report_seed_local.sql; migrate "${prefix}_t84" 59 59
check "${prefix}_t84" 84_oil_reminder_report_local.sql

# 85 memakai PKB uji 73 (tagihan aktual sudah di-ACC); 73 dijalankan sebelum 060 karena memakai RPC yang dicabut 060.
stage 058 t85; migrate "${prefix}_t85" 59 59
check "${prefix}_t85" 73_pkb_quote_flow_final_bill_local.sql
migrate "${prefix}_t85" 60 60
check "${prefix}_t85" 85_approved_bill_guard_and_reversals_local.sql

stage 058 t86; migrate "${prefix}_t86" 59 61
check "${prefix}_t86" 86_declined_jobs_and_pkb_cancel_local.sql
stage 058 t87; migrate "${prefix}_t87" 59 62
check "${prefix}_t87" 87_owner_quote_control_local.sql
stage 058 t88; migrate "${prefix}_t88" 59 63
check "${prefix}_t88" 88_free_pkb_and_custody_local.sql
stage 058 t89; migrate "${prefix}_t89" 59 63; seed "${prefix}_t89" 89_cost_lock_and_price_history_seed_local.sql; migrate "${prefix}_t89" 64 64
check "${prefix}_t89" 89_cost_lock_and_price_history_local.sql
stage 058 t90; migrate "${prefix}_t90" 59 65; check "${prefix}_t90" 90_price_list_import_local.sql
stage 058 t91; migrate "${prefix}_t91" 59 66; check "${prefix}_t91" 91_price_list_to_master_local.sql
stage 058 t92; migrate "${prefix}_t92" 59 67; check "${prefix}_t92" 92_pkb_stock_count_local.sql
stage 058 t93; migrate "${prefix}_t93" 59 68; check "${prefix}_t93" 93_pkb_mechanic_non_stock_local.sql
stage 058 t94; migrate "${prefix}_t94" 59 68; seed "${prefix}_t94" 94_price_list_vehicles_seed_local.sql; migrate "${prefix}_t94" 69 69
check "${prefix}_t94" 94_price_list_vehicles_local.sql
stage 058 t95; migrate "${prefix}_t95" 59 70; check "${prefix}_t95" 95_brand_wide_spareparts_local.sql
stage 058 t96; migrate "${prefix}_t96" 59 71; check "${prefix}_t96" 96_manual_pkb_services_local.sql
stage 058 t97; migrate "${prefix}_t97" 59 73; check "${prefix}_t97" 97_pkb_verbal_additions_local.sql
stage 058 t98; migrate "${prefix}_t98" 59 74; check "${prefix}_t98" 98_owner_approval_skip_local.sql
stage 058 t99; migrate "${prefix}_t99" 59 75; check "${prefix}_t99" 99_admin_discount_cost_floor_local.sql
stage 058 t100; migrate "${prefix}_t100" 59 76; check "${prefix}_t100" 100_settings_update_where_local.sql
stage 058 t101; migrate "${prefix}_t101" 59 77; check "${prefix}_t101" 101_labor_flat_display_local.sql
stage 058 t102; migrate "${prefix}_t102" 59 78; check "${prefix}_t102" 102_margin_report_local.sql
stage 058 t103; migrate "${prefix}_t103" 59 79; check "${prefix}_t103" 103_document_details_local.sql
stage 058 t104; migrate "${prefix}_t104" 59 80; check "${prefix}_t104" 104_vehicle_ownership_transfer_local.sql
stage 058 t105; migrate "${prefix}_t105" 59 81; check "${prefix}_t105" 105_overnight_vehicles_local.sql
stage 058 t106; seed "${prefix}_t106" 84_oil_reminder_report_seed_local.sql; migrate "${prefix}_t106" 59 82
check "${prefix}_t106" 106_service_reminder_types_local.sql
stage 058 t107; seed "${prefix}_t107" 84_oil_reminder_report_seed_local.sql; migrate "${prefix}_t107" 59 83
check "${prefix}_t107" 107_reminder_visit_agreed_local.sql
exit $status
