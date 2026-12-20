param([string]$PgBin = 'C:/Program Files/PostgreSQL/17/bin', [switch]$VerifyOvernightPlan,
  [switch]$VerifyOvernightCustody, [switch]$VerifyUnifiedWorkshop, [switch]$VerifySparepartWorkflow,
  [switch]$VerifySparepartEditing, [switch]$VerifySparepartReferences, [switch]$VerifySparepartRejection, [switch]$VerifyMasterRack,
  [switch]$VerifyRackModels, [switch]$VerifyServicePricelist, [switch]$VerifyInventoryStock, [switch]$VerifyProcurement,
  [switch]$VerifySparepartVariant, [switch]$VerifySparepartVariantBatch, [switch]$VerifyVehicleConfiguration, [switch]$VerifyPkbStockIssue,
  [switch]$VerifyRegisteredVehiclePricing, [switch]$VerifyWorkshopParts, [switch]$VerifyPkbCompletion, [switch]$VerifyPhaseA)

$ErrorActionPreference = 'Stop'
Set-Location (Resolve-Path "$PSScriptRoot/../..")
if ($VerifyVehicleConfiguration) { $VerifySparepartVariantBatch = $true }
if ($VerifyPhaseA) { $VerifyPkbCompletion = $true }
if ($VerifyPkbCompletion) { $VerifyWorkshopParts = $true }
if ($VerifyWorkshopParts) { $VerifyRegisteredVehiclePricing = $true }
if ($VerifyRegisteredVehiclePricing) { $VerifyPkbStockIssue = $true }
$cache = (New-Item -ItemType Directory -Force -Path 'apps/web/node_modules/.cache').FullName
$fixture = (New-Item -ItemType Directory -Path (Join-Path $cache ('djm-inv01-' + [guid]::NewGuid().ToString('N')))).FullName
$data = Join-Path $fixture 'pg'
$authShim = Join-Path $fixture 'auth.sql'
$listener = [Net.Sockets.TcpListener]::new([Net.IPAddress]::IPv6Loopback, 0)
$listener.Start()
$port = $listener.LocalEndpoint.Port
$listener.Stop()
$started = $false

@'
CREATE ROLE anon NOLOGIN;
CREATE ROLE authenticated NOLOGIN;
CREATE ROLE service_role NOLOGIN;
CREATE SCHEMA extensions;
CREATE EXTENSION pgcrypto WITH SCHEMA extensions;
CREATE SCHEMA auth;
CREATE TABLE auth.users(id uuid PRIMARY KEY);
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS
$$ SELECT nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
'@ | Set-Content -LiteralPath $authShim -Encoding utf8

try {
  & "$PgBin/initdb.exe" -D $data -U postgres --auth=trust --locale=C -E UTF8 | Out-Null
  if ($LASTEXITCODE) { throw 'initdb failed' }
  & "$PgBin/pg_ctl.exe" -D $data -l (Join-Path $fixture 'postgres.log') -o "-h ::1 -p $port" -w start
  if ($LASTEXITCODE) { throw 'Local PostgreSQL start failed' }
  $started = $true

  $baselineEnd = if ($VerifyPkbStockIssue) { '20261207003900_039_vehicle_configuration_fitment.sql' }
    elseif ($VerifyInventoryStock -or $VerifyProcurement -or $VerifySparepartVariant -or $VerifySparepartVariantBatch) { '20261201003500_035_inventory_stock.sql' }
    elseif ($VerifyServicePricelist) { '20261130003300_033_rack_compatible_models.sql' }
    else { '20261124002300_023_workshop_duties_and_custody.sql' }
  $files = @('-f', $authShim)
  foreach ($migration in (Get-ChildItem 'supabase/migrations' -File -Filter '*.sql' | Where-Object Name -LE $baselineEnd | Sort-Object Name)) {
    $files += @('-f', $migration.FullName)
  }
  if ($VerifyPkbStockIssue -or $VerifyInventoryStock -or $VerifyProcurement -or $VerifySparepartVariant -or $VerifySparepartVariantBatch) {
    $psql = "$PgBin/psql.exe"
    $connection = @('-X','-qAt','-h','::1','-p',$port,'-U','postgres','-d','postgres','-v','ON_ERROR_STOP=1')
    $suite = if ($VerifyPkbStockIssue) { 'supabase/tests/61_pkb_estimation_stock_issue.sql' }
      elseif ($VerifyProcurement -or $VerifySparepartVariant -or $VerifySparepartVariantBatch) { 'supabase/tests/53_procurement.sql' }
      else { 'supabase/tests/50_inventory_stock.sql' }
    $extraSuite = @()
    if ($VerifySparepartVariant -or $VerifySparepartVariantBatch) { $extraSuite += @('-f', 'supabase/tests/55_sparepart_variant.sql') }
    if ($VerifySparepartVariantBatch) { $extraSuite += @('-f', 'supabase/tests/57_sparepart_variant_batch.sql') }
    if ($VerifyVehicleConfiguration) { $extraSuite += @('-f', 'supabase/tests/59_vehicle_configuration_fitment.sql') }
    if ($VerifyRegisteredVehiclePricing) { $extraSuite += @('-f', 'supabase/tests/63_registered_vehicle_service_tariff.sql') }
    if ($VerifyWorkshopParts) { $extraSuite += @('-f', 'supabase/tests/65_workshop_parts_and_procurement.sql') }
    if ($VerifyPkbCompletion) { $extraSuite += @('-f', 'supabase/tests/67_pkb_completion_stock.sql') }
    if ($VerifyPhaseA) { $extraSuite += @('-f', 'supabase/tests/69_phase_a_pkb_procurement.sql') }
    & $psql @connection @files -c "SET djm_test.inv01='fixture'" -f $suite @extraSuite
    if ($LASTEXITCODE) { throw "SQL checks failed: $suite $extraSuite" }
    if ($VerifySparepartVariant -or $VerifySparepartVariantBatch -or $VerifyWorkshopParts) { return }

    function Invoke-StockSql([string]$Sql) {
      $result = & $psql @connection -c $Sql
      if ($LASTEXITCODE) { throw 'Inventory stock concurrency SQL failed' }
      return $result
    }
    function Invoke-StockRace([string]$First, [string]$Second) {
      $job = Start-Job -ArgumentList $psql,$port,$First -ScriptBlock {
        param($Executable,$PortNumber,$Sql)
        & $Executable -X -qAt -h '::1' -p $PortNumber -U postgres -d postgres -v ON_ERROR_STOP=1 -c $Sql
        if ($LASTEXITCODE) { throw 'First stock session failed' }
      }
      try {
        $holding = $false
        for ($attempt=0; $attempt -lt 100; $attempt++) {
          if ((Invoke-StockSql "SELECT count(*) FROM pg_stat_activity WHERE application_name='djm_stock_race' AND wait_event='PgSleep'") -eq '1') {
            $holding = $true
            break
          }
          if ($job.State -in 'Completed','Failed','Stopped') { break }
          Start-Sleep -Milliseconds 100
        }
        if (!$holding) { throw 'First stock session failed to reach the pre-commit hold' }
        $secondResult = Invoke-StockSql $Second
        $firstResult = Receive-Job -Job $job -Wait -ErrorAction Stop | Where-Object { $_ }
        return @($firstResult) + @($secondResult | Where-Object { $_ })
      } finally {
        Remove-Job -Job $job -Force
      }
    }

    if ($VerifyPkbStockIssue) {
      $lineA,$lineB = (Invoke-StockSql "SELECT string_agg(l.id::text,'|' ORDER BY e.service_order_id) FROM djm.estimate_lines l JOIN djm.estimate_versions e ON e.id=l.estimate_id WHERE l.quoted_reference->>'sku'='SKU-040-RACE'").Split('|')
      if (!$lineA -or !$lineB) { throw '040 race fixture missing' }
      $lineA=[guid]$lineA
      $lineB=[guid]$lineB
      $pkbA='04000000-0000-4000-a000-000000000011'
      $pkbB='04000000-0000-4000-a000-000000000012'
      $auth="SET LOCAL ROLE authenticated; SET LOCAL request.jwt.claim.sub='04000000-0000-4000-a000-000000000002';"
      $hold="SET LOCAL application_name='djm_stock_race';"
      $winner="SELECT public.djm_post_pkb_stock('$pkbA','$lineA',NULL,'04000000-0000-4000-a000-000000000091',3,1,NULL) IS NOT NULL;"
      $compete=@'
DO $race$
BEGIN
  PERFORM public.djm_post_pkb_stock('{0}','{1}',NULL,'04000000-0000-4000-a000-000000000092',2,{2},NULL);
  RAISE EXCEPTION 'Parallel issue unexpectedly succeeded';
EXCEPTION WHEN SQLSTATE '{3}' THEN NULL;
END;
$race$;
SELECT 'blocked';
'@
      $overlap=Invoke-StockRace "BEGIN; $auth $hold $winner SELECT pg_sleep(3); COMMIT;" "BEGIN; $auth $($compete -f $pkbB,$lineB,1,'40001') COMMIT;"
      $fresh=Invoke-StockSql "BEGIN; $auth $($compete -f $pkbB,$lineB,2,'DJ073') COMMIT;"
      $stock=Invoke-StockSql "SELECT b.on_hand,b.revision,(SELECT count(*) FROM djm.stock_movements m WHERE m.sparepart_id=b.sparepart_id) FROM djm.stock_balances b JOIN djm.spareparts p ON p.id=b.sparepart_id WHERE p.sku='SKU-040-RACE'"
      if (($overlap -join ',') -ne 't,blocked' -or $fresh -ne 'blocked' -or $stock -ne '1.000|2|2') {
        throw "Parallel PKB Stock Issue ledger mismatch: $stock"
      }
      Write-Output 'PASS concurrent issues on separate PKB rows and refusal to overdraw the shared SKU'
      $original=[guid](Invoke-StockSql "SELECT id FROM djm.pkb_stock_events WHERE line_id='$lineA' AND original_issue_id IS NULL")
      $return="SELECT public.djm_post_pkb_stock('$pkbA','$lineA','$original','04000000-0000-4000-a000-000000000093',2,2,'Utuh') IS NOT NULL;"
      $competingReturn=@'
DO $race$
BEGIN
  PERFORM public.djm_post_pkb_stock('{0}','{1}','{2}','04000000-0000-4000-a000-000000000094',2,2,'Utuh');
  RAISE EXCEPTION 'Parallel return exceeded original issue';
EXCEPTION WHEN SQLSTATE 'DJ072' THEN NULL;
END;
$race$;
SELECT 'blocked';
'@
      $returned=Invoke-StockRace "BEGIN; $auth $hold $return SELECT pg_sleep(3); COMMIT;" "BEGIN; $auth $($competingReturn -f $pkbA,$lineA,$original) COMMIT;"
      $stock=Invoke-StockSql "SELECT b.on_hand,b.revision,(SELECT count(*) FROM djm.pkb_stock_events WHERE original_issue_id='$original') FROM djm.stock_balances b JOIN djm.spareparts p ON p.id=b.sparepart_id WHERE p.sku='SKU-040-RACE'"
      if (($returned -join ',') -ne 't,blocked' -or $stock -ne '3.000|3|1') {
        throw "Parallel PKB return ledger mismatch: $stock"
      }
      Write-Output 'PASS concurrent returns cannot exceed the original issue'
      return
    }

    if ($VerifyProcurement) {
      $ids = (Invoke-StockSql "SELECT p.procurement_request_id,p.id,l.id FROM djm.purchases p JOIN djm.purchase_lines l ON l.purchase_id=p.id WHERE p.purchase_number='PB-3'").Split('|')
      if ($ids.Count -ne 3) { throw 'Procurement race fixture not found' }
      $request,$purchase,$line = $ids
      $actor = '03600000-0000-4000-a000-000000000003'
      $auth = "SET LOCAL ROLE authenticated; SET LOCAL request.jwt.claim.sub='$actor';"
      $hold = "SET LOCAL application_name='djm_stock_race';"
      function Invoke-ReceiptCommand([int]$Key,[int]$Qty,[int]$Revision) {
        return "public.djm_receive_procurement_goods('03600000-0000-4000-a000-0000000000$Key','$request','$purchase',$Revision,jsonb_build_array(jsonb_build_object('purchase_line_id','$line','qty',$Qty)),NULL)"
      }
      $retry = "SELECT $(Invoke-ReceiptCommand 71 8 0)->>'id';"
      $replayed = Invoke-StockRace "BEGIN; $auth $hold $retry SELECT pg_sleep(3); COMMIT;" "BEGIN; $auth $retry COMMIT;"
      if ($replayed.Count -ne 2 -or !$replayed[0] -or $replayed[0] -ne $replayed[1]) {
        throw 'Concurrent retry returned different receipt IDs'
      }
      $winner = "SELECT $(Invoke-ReceiptCommand 72 1 1) IS NOT NULL;"
      $competing = @'
DO $race$
BEGIN
  PERFORM {0};
  RAISE EXCEPTION 'Concurrent receipt reused a stale revision while stock still fits';
EXCEPTION WHEN SQLSTATE 'DJ055' THEN NULL;
END;
$race$;
SELECT 'stale';
'@
      $overlap = Invoke-StockRace "BEGIN; $auth $hold $winner SELECT pg_sleep(3); COMMIT;" "BEGIN; $auth $($competing -f (Invoke-ReceiptCommand 73 1 1)) COMMIT;"
      $remaining = Invoke-StockSql "BEGIN; $auth SELECT $(Invoke-ReceiptCommand 73 1 2) IS NOT NULL; COMMIT;"
      $stock = Invoke-StockSql "SELECT b.on_hand,b.revision,(SELECT count(*) FROM djm.goods_receipts WHERE purchase_id='$purchase'),(SELECT count(*) FROM djm.stock_movements WHERE sparepart_id=b.sparepart_id),(SELECT outstanding FROM djm.procurement_progress WHERE id='$line') FROM djm.stock_balances b WHERE b.sparepart_id='03600000-0000-4000-a000-000000000020'"
      if (($overlap -join ',') -ne 't,stale' -or $remaining -ne 't' -or $stock -ne '20.000|5|3|5|0.000') {
        throw "Concurrent receipts ledger mismatch: $stock"
      }
      Write-Output 'PASS concurrent receipt retry, stale distinct-key rejection, and refreshed remaining receipt'
      return
    }

    $actor = '03500000-0000-4000-a000-000000000001'
    $part = '03500000-0000-4000-a000-000000000040'
    $auth = "SET LOCAL ROLE authenticated; SET LOCAL request.jwt.claim.sub='$actor';"
    $hold = "SET LOCAL application_name='djm_stock_race';"
    $opname = "SELECT public.djm_record_inventory_opname('03500000-0000-4000-a000-000000000041','$part',1,'pcs',8,'Hitung pertama')->>'opname_id';"
    $replayed = Invoke-StockRace "BEGIN; $auth $hold $opname SELECT pg_sleep(3); COMMIT;" "BEGIN; $auth $opname COMMIT;"
    if ($replayed.Count -ne 2 -or !$replayed[0] -or $replayed[0] -ne $replayed[1]) {
      throw 'Concurrent retry returned different opname IDs'
    }

    $winner = "SELECT public.djm_record_inventory_opname('03500000-0000-4000-a000-000000000042','$part',2,'pcs',9,'Hitung kedua')->>'id';"
    $stale = @'
DO $race$
BEGIN
  PERFORM public.djm_record_inventory_opname('03500000-0000-4000-a000-000000000043',
    '03500000-0000-4000-a000-000000000040',{0},'pcs',1,'Hitungan usang');
  RAISE EXCEPTION 'Stale stock revision was accepted';
EXCEPTION WHEN SQLSTATE 'DJ041' THEN NULL;
END;
$race$;
SELECT 'stale';
'@
    $overlap = Invoke-StockRace "BEGIN; $auth $hold $winner SELECT pg_sleep(3); COMMIT;" "BEGIN; $auth $($stale -f 2) COMMIT;"
    if (($overlap -join ',') -ne "$part,stale") {
      throw 'Concurrent opname did not reject a stale revision'
    }
    $ledger = "SELECT djm.apply_stock_delta('$part',1,'return_in','spareparts','$part','035-race-return','$actor') IS NOT NULL;"
    $overlap = Invoke-StockRace "BEGIN; $hold $ledger SELECT pg_sleep(3); COMMIT;" "BEGIN; $auth $($stale -f 3) COMMIT;"
    $stock = Invoke-StockSql "SELECT on_hand,revision,(SELECT count(*) FROM djm.stock_movements WHERE sparepart_id='$part'),(SELECT count(*) FROM djm.command_requests WHERE command_name='record_inventory_opname') FROM djm.stock_balances WHERE sparepart_id='$part'"
    if (($overlap -join ',') -ne 't,stale' -or $stock -ne '10.000|4|4|2') {
      throw 'Concurrent opname did not preserve a single winner and a consistent stock ledger'
    }
    Write-Output 'PASS parallel retry, competing opname and ledger writes, audit and movement count'
    return
  }
  if ($VerifyServicePricelist) {
    & "$PgBin/psql.exe" -X -qAt -h '::1' -p $port -U postgres -d postgres -v ON_ERROR_STOP=1 @files `
      -c "SET djm_test.inv01='fixture'" -f 'supabase/tests/48_service_pricelist.sql'
    if ($LASTEXITCODE) { throw 'Service pricelist SQL checks failed' }
    return
  }
  $files += @('-c', "SET djm_test.inv01='fixture'", '-f', 'supabase/tests/29_inv01_inventory_master.sql')
  if ($VerifyOvernightPlan -or $VerifyOvernightCustody -or $VerifyUnifiedWorkshop) {
    $files += @('-f', 'supabase/tests/31_vehicle_overnight_plan.sql')
  }
  if ($VerifyOvernightCustody -or $VerifyUnifiedWorkshop) { $files += @('-f', 'supabase/tests/33_vehicle_overnight_custody.sql') }
  if ($VerifyUnifiedWorkshop) { $files += @('-f', 'supabase/tests/34_unified_workshop_record.sql') }
  if ($VerifySparepartWorkflow -or $VerifySparepartEditing -or $VerifySparepartReferences -or $VerifySparepartRejection -or $VerifyMasterRack -or $VerifyRackModels) {
    if (!$VerifyUnifiedWorkshop) {
      if (!$VerifyOvernightPlan -and !$VerifyOvernightCustody) {
        $files += @('-f', 'supabase/migrations/20261124002500_025_vehicle_overnight_plan.sql')
      }
      if (!$VerifyOvernightCustody) { $files += @('-f', 'supabase/migrations/20261125002600_026_vehicle_custody_checklist.sql') }
      $files += @('-f', 'supabase/migrations/20261125002700_027_unified_workshop_record.sql')
    }
    if ($VerifySparepartWorkflow) {
      $files += @('-f', 'supabase/tests/36_sparepart_workflow.sql')
    } else {
      $files += @('-f', 'supabase/migrations/20261125002800_028_sparepart_workflow.sql')
    }
    if ($VerifySparepartEditing) { $files += @('-f', 'supabase/tests/38_sparepart_edit.sql') }
    if ($VerifySparepartReferences -or $VerifySparepartRejection -or $VerifyMasterRack -or $VerifyRackModels) {
      if (!$VerifySparepartEditing) { $files += @('-f', 'supabase/migrations/20261125002900_029_sparepart_edit.sql') }
      if ($VerifySparepartReferences) {
        $files += @('-f', 'supabase/tests/40_sparepart_references.sql')
      } else {
        $files += @('-f', 'supabase/migrations/20261126003000_030_sparepart_references.sql')
      }
      if ($VerifySparepartRejection) { $files += @('-f', 'supabase/tests/42_sparepart_rejection.sql') }
      if ($VerifyMasterRack -or $VerifyRackModels) {
        if (!$VerifySparepartRejection) { $files += @('-f', 'supabase/migrations/20261126003100_031_sparepart_rejection.sql') }
        if ($VerifyMasterRack) { $files += @('-f', 'supabase/tests/44_rack_master.sql') }
        else { $files += @('-f', 'supabase/migrations/20261130003200_032_rack_master.sql') }
        if ($VerifyRackModels) { $files += @('-f', 'supabase/tests/46_rack_compatible_models.sql') }
      }
    }
  }
  & "$PgBin/psql.exe" -X -qAt -h '::1' -p $port -U postgres -d postgres -v ON_ERROR_STOP=1 @files
  if ($LASTEXITCODE) { throw 'INV-01 SQL checks failed' }
} finally {
  $stopped = !$started
  if ($started) {
    & "$PgBin/pg_ctl.exe" -D $data -m fast -w stop
    $stopped = $LASTEXITCODE -eq 0
  }
  $resolved = (Resolve-Path -LiteralPath $fixture).Path
  if ($stopped -and (Split-Path -Parent $resolved) -eq $cache -and (Split-Path -Leaf $resolved) -match '^djm-inv01-[a-f0-9]{32}$') {
    Remove-Item -LiteralPath $resolved -Recurse -Force
  }
}
