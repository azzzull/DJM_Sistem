[CmdletBinding()]
param([string]$PgBin='C:/Program Files/PostgreSQL/17/bin', [switch]$VerifyVehicleCatalog,
  [switch]$VerifyVehicleRegistration, [switch]$VerifyVehicleRevision)

# Creates and uses only a disposable local loopback database.
$ErrorActionPreference='Stop'
$pgDir = $PgBin
Set-Location (Resolve-Path "$PSScriptRoot/../..")
$cache=(New-Item -ItemType Directory -Force -Path 'apps/web/node_modules/.cache').FullName
$root=Join-Path $cache ('djm-customer-qa-' + [guid]::NewGuid().ToString('N'))
$dataDir=Join-Path $root 'pg'
[void][IO.Directory]::CreateDirectory($root)
$probe=[Net.Sockets.TcpListener]::new([Net.IPAddress]::IPv6Loopback,0)
$probe.Start()
$port=([Net.IPEndPoint]$probe.LocalEndpoint).Port
$probe.Stop()
$started=$false
$log=Join-Path $root 'postgres.log'
$setup=Join-Path $root 'setup.sql'
[IO.File]::WriteAllText($setup,@'
CREATE ROLE anon NOLOGIN;
CREATE ROLE authenticated NOLOGIN;
CREATE SCHEMA auth;
CREATE TABLE auth.users(id uuid PRIMARY KEY);
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS
$$ SELECT nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
'@)
try {
  & "$pgDir/initdb.exe" -D $dataDir -U postgres --auth=trust --locale=C -E UTF8 | Out-Null
  if ($LASTEXITCODE) { throw 'initdb failed' }
  & "$pgDir/pg_ctl.exe" -D $dataDir -l $log -o "-h ::1 -p $port" -w start
  if ($LASTEXITCODE) { if (Test-Path $log) { Get-Content $log -Tail 20 }; throw 'start failed' }
  $started=$true
  $psql = "$pgDir/psql.exe"
  $connection=@('-X','-qAt','-h','::1','-p',"$port",'-U','postgres','-d','postgres','-v','ON_ERROR_STOP=1')
  $argv=$connection+@('-f',$setup)
  foreach($sql in Get-ChildItem supabase/migrations -File | Where-Object Name -Match '^20261119000[1-4]00_' | Sort-Object Name) {
    $argv += @('-f',$sql.FullName)
  }
  $preflight=(Resolve-Path supabase/tests/03_customer_preflight_readonly.sql).Path
  $argv+=@('-f',$preflight,
    '-f',(Resolve-Path supabase/migrations/20261121000800_008_lock_legacy_vehicle_registration.sql).Path,
    '-f',(Resolve-Path supabase/migrations/20261121000900_009_customer_management.sql).Path,
    '-f',$preflight,'-f',(Resolve-Path supabase/tests/04_customer_management_smoke.sql).Path)
  & "$pgDir/psql.exe" @argv
  if ($LASTEXITCODE) { throw 'SQL validation failed' }

  function Invoke-LocalSql([string]$Sql) {
    $result = & $psql @connection -c $Sql
    if ($LASTEXITCODE) { throw 'Local SQL failed' }
    return $result
  }

  function Invoke-Race([string]$First, [string]$Second) {
    $hold = $null
    try {
      $hold = Start-Job -ArgumentList $psql,$port,$First -ScriptBlock {
        param($Executable,$PortNumber,$Sql)
        & $Executable -X -qAt -h '::1' -p $PortNumber -U postgres -d postgres -v ON_ERROR_STOP=1 -c $Sql
        if ($LASTEXITCODE) { throw 'First session failed' }
      }
      $holding = $false
      for ($attempt=0; $attempt -lt 100; $attempt++) {
        if ((Invoke-LocalSql "SELECT COUNT(*) FROM pg_stat_activity WHERE application_name='djm_customer_race' AND wait_event='PgSleep'") -eq '1') {
          $holding = $true
          break
        }
        if ($hold.State -ne 'Running') { break }
        Start-Sleep -Milliseconds 100
      }
      if (!$holding) { throw 'First session failed to reach the pre-commit hold' }
      $after = Invoke-LocalSql $Second
      $before = Receive-Job -Job $hold -Wait -ErrorAction Stop | Where-Object { $_ }
      return @($before) + @($after)
    } finally {
      if ($hold) { Remove-Job -Job $hold -Force }
    }
  }

  if ($VerifyVehicleCatalog -or $VerifyVehicleRegistration -or $VerifyVehicleRevision) {
    $catalogMigration=(Resolve-Path 'supabase/migrations/20261122001100_011_vehicle_catalog_management.sql').Path
    $catalogPreflight=(Resolve-Path 'supabase/tests/08_vehicle_catalog_preflight_readonly.sql').Path
    $catalogSmoke=(Resolve-Path 'supabase/tests/09_vehicle_catalog_management_smoke.sql').Path
    $catalogLiveSmoke=(Resolve-Path 'supabase/tests/10_vehicle_catalog_live_smoke.sql').Path
    $baseline=(Resolve-Path 'supabase/migrations/20261121001000_010_customer_management_list.sql').Path
    $fingerprints=(Resolve-Path 'supabase/tests/07_migration_reconciliation_readonly.sql').Path
    & $psql @connection -f $baseline
    if ($LASTEXITCODE) { throw 'Baseline 010 failed' }
    & $psql @connection --csv -f $fingerprints -o (Join-Path $cache 'djm-p202-baseline-fingerprints.csv')
    if ($LASTEXITCODE) { throw 'Baseline fingerprints failed' }

    Invoke-LocalSql "INSERT INTO djm.vehicle_brands(name) VALUES('Collision QA'),('Collision  QA')" | Out-Null
    $issues=& $psql @connection -f $catalogPreflight
    if ($LASTEXITCODE -or "$issues" -cnotmatch 'Collision  QA') { throw 'Preflight did not report both collision records' }
    $failureLog=Join-Path $root 'expected-collision.log'
    & $psql @connection -f $catalogMigration 2> $failureLog
    if (!$LASTEXITCODE -or (Get-Content -Raw -LiteralPath $failureLog) -cnotmatch 'Normalisasi katalog memerlukan resolusi') {
      throw 'Migration did not abort on normalized collision'
    }
    if ((Invoke-LocalSql "SELECT to_regprocedure('public.djm_create_vehicle_brand(text)') IS NULL") -ne 't') {
      throw 'Failed migration partially applied'
    }
    Invoke-LocalSql "DELETE FROM djm.vehicle_brands WHERE name IN ('Collision QA','Collision  QA')" | Out-Null
    $issues=& $psql @connection -f $catalogPreflight
    if ($LASTEXITCODE -or $issues) { throw 'Clean baseline preflight failed' }
    & $psql @connection -f $catalogMigration -f $catalogSmoke
    if ($LASTEXITCODE) { throw 'Catalog migration or smoke failed' }
    & $psql @connection --csv -f $fingerprints -o (Join-Path $cache 'djm-p202-post011-fingerprints.csv')
    if ($LASTEXITCODE) { throw 'Post-011 fingerprints failed' }

    $catalogOwner='11000000-0000-4000-a000-000000000002'
    $catalogActor='11000000-0000-4000-a000-000000000001'
    Invoke-LocalSql "INSERT INTO auth.users(id) VALUES('$catalogOwner'),('$catalogActor'); INSERT INTO djm.staff_profiles(user_id,full_name,role) VALUES('$catalogOwner','Catalog QA Owner','owner'),('$catalogActor','Catalog QA Admin','admin')" | Out-Null
    & $psql @connection -f $catalogLiveSmoke
    if ($LASTEXITCODE) { throw 'Catalog post-deployment probe failed in local fixture' }

    $catalogAuth="SET LOCAL ROLE authenticated; SET LOCAL request.jwt.claim.sub='$catalogActor';"
    $holdCatalog="SET LOCAL application_name='djm_customer_race';"
    $brandIds=Invoke-Race "BEGIN; $catalogAuth $holdCatalog SELECT public.djm_create_vehicle_brand('QA Concurrent Brand')->>'id'; SELECT pg_sleep(2); COMMIT;" "BEGIN; $catalogAuth SELECT public.djm_create_vehicle_brand(' qa concurrent BRAND ')->>'id'; COMMIT;"
    if ($brandIds.Count -ne 2 -or !$brandIds[0] -or $brandIds[0] -ne $brandIds[1]) { throw 'Concurrent brand IDs differ' }
    $canonicalBrand=$brandIds[0]
    $modelIds=Invoke-Race "BEGIN; $catalogAuth $holdCatalog SELECT public.djm_create_vehicle_model('$canonicalBrand','QA Concurrent Model')->>'id'; SELECT pg_sleep(2); COMMIT;" "BEGIN; $catalogAuth SELECT public.djm_create_vehicle_model('$canonicalBrand','qa  concurrent MODEL')->>'id'; COMMIT;"
    if ($modelIds.Count -ne 2 -or !$modelIds[0] -or $modelIds[0] -ne $modelIds[1]) { throw 'Concurrent model IDs differ' }
    $canonicalModel=$modelIds[0]
    if ((Invoke-LocalSql "SELECT count(*) FROM djm.audit_logs WHERE (entity_id='$canonicalBrand' AND action='vehicle_brand_created') OR (entity_id='$canonicalModel' AND action='vehicle_model_created')") -ne '2') {
      throw 'Concurrent writes did not produce exactly one audit per canonical record'
    }
    Write-Output 'PASS collision preflight and atomic rollback, concurrent brand/model canonical IDs and single audit'

    if ($VerifyVehicleRegistration -or $VerifyVehicleRevision) {
      $registrationPreflight=(Resolve-Path 'supabase/tests/11_vehicle_registration_preflight_readonly.sql').Path
      $registrationMigration=(Resolve-Path 'supabase/migrations/20261122001200_012_vehicle_registration_management.sql').Path
      $registrationSmoke=(Resolve-Path 'supabase/tests/12_vehicle_registration_smoke.sql').Path
      $registrationLiveSmoke=(Resolve-Path 'supabase/tests/13_vehicle_registration_live_smoke.sql').Path
      Invoke-LocalSql "INSERT INTO djm.vehicles(chassis_number) VALUES('QA Preflight VIN'),('QA-PREFLIGHT-VIN')" | Out-Null
      $collision=& $psql @connection -f $registrationPreflight
      if ($LASTEXITCODE -or "$collision" -notmatch 'chassis\|1') { throw 'Registration preflight missed normalized collision' }
      Invoke-LocalSql "DELETE FROM djm.vehicles WHERE chassis_number IN ('QA Preflight VIN','QA-PREFLIGHT-VIN')" | Out-Null
      $clean=& $psql @connection -f $registrationPreflight
      if ($LASTEXITCODE -or $clean) { throw 'Clean registration preflight failed' }
      & $psql @connection -f $registrationMigration -f $registrationSmoke -f $registrationLiveSmoke
      if ($LASTEXITCODE) { throw 'Registration migration or smoke failed' }
      & $psql @connection --csv -f $fingerprints -o (Join-Path $cache 'djm-p203-post012-fingerprints.csv')
      if ($LASTEXITCODE) { throw 'Post-012 fingerprints failed' }

      $raceCustomer='01200000-0000-4000-a000-000000000090'
      $raceOtherCustomer='01200000-0000-4000-a000-000000000091'
      Invoke-LocalSql "INSERT INTO djm.customers(id,name) VALUES('$raceCustomer','P203 Race'),('$raceOtherCustomer','P203 Other Race')" | Out-Null
      $ownerAuth="SET LOCAL ROLE authenticated; SET LOCAL request.jwt.claim.sub='$catalogOwner';"
      $cmdA="SELECT public.djm_register_vehicle_checked('$raceCustomer','$canonicalBrand','01200000-0000-4000-a000-000000000092',p_plate=>'QA RACE A',p_chassis=>'QA-RACE-VIN',p_identity_confirmed=>true)->>'status';"
      $cmdB="SELECT public.djm_register_vehicle_checked('$raceOtherCustomer','$canonicalBrand','01200000-0000-4000-a000-000000000093',p_plate=>'QA RACE B',p_chassis=>'qa race vin',p_identity_confirmed=>true)->>'status';"
      $race=Invoke-Race "BEGIN; $catalogAuth $holdCatalog $cmdA SELECT pg_sleep(2); COMMIT;" "BEGIN; $ownerAuth $cmdB COMMIT;"
      if (($race -join ',') -ne 'registered,conflict') { throw "Identity race failed: $race" }
      if ((Invoke-LocalSql "SELECT count(*) FROM djm.vehicles WHERE djm.normalize_vehicle_identity(chassis_number)='QARACEVIN'") -ne '1') {
        throw 'Concurrent registration produced an unexpected number of vehicles'
      }

      $replay="SELECT public.djm_register_vehicle_checked('$raceCustomer','$canonicalBrand','01200000-0000-4000-a000-000000000094',p_plate=>'QA RACE REPLAY')->>'vehicle_id';"
      $registered=Invoke-Race "BEGIN; $catalogAuth $holdCatalog $replay SELECT pg_sleep(2); COMMIT;" "BEGIN; $catalogAuth $replay COMMIT;"
      if ($registered.Count -ne 2 -or !$registered[0] -or $registered[0] -ne $registered[1]) { throw 'Concurrent registration replay returned differing IDs' }
      $registeredId=$registered[0]
      if ((Invoke-LocalSql "SELECT count(*) FROM djm.audit_logs WHERE entity_id='$registeredId' AND action='vehicle_registered'") -ne '1') {
        throw 'Concurrent registration replay generated duplicate audit'
      }

      $noGlobalLock="SELECT CASE WHEN EXISTS (SELECT 1 FROM djm.vehicles WHERE current_plate='QA DISJOINT A') THEN 'serialized' ELSE 'parallel' END;"
      $disjointA="SELECT public.djm_register_vehicle_checked('$raceCustomer','$canonicalBrand',gen_random_uuid(),p_plate=>'QA DISJOINT A')->>'status';"
      $disjointB="SELECT public.djm_register_vehicle_checked('$raceOtherCustomer','$canonicalBrand',gen_random_uuid(),p_plate=>'QA DISJOINT B')->>'status';"
      $parallel=Invoke-Race "BEGIN; $catalogAuth $holdCatalog $disjointA SELECT pg_sleep(2); COMMIT;" "BEGIN; $ownerAuth $disjointB RESET ROLE; $noGlobalLock COMMIT;"
      if (($parallel -join ',') -ne 'registered,registered,parallel') { throw "Disjoint identities unexpectedly serialized: $parallel" }

      Invoke-LocalSql @'
CREATE FUNCTION public.qa_register_against_deactivation(p_customer uuid,p_brand uuid) RETURNS text
LANGUAGE plpgsql AS $qa$
BEGIN
  RETURN public.djm_register_vehicle_checked(p_customer,p_brand,gen_random_uuid(),p_plate=>'QA DEACTIVATION')->>'status';
EXCEPTION WHEN invalid_parameter_value THEN
  RETURN 'inactive';
END;
$qa$;
'@ | Out-Null
      $inactiveCustomer='01200000-0000-4000-a000-000000000095'
      Invoke-LocalSql "INSERT INTO djm.customers(id,name) VALUES('$inactiveCustomer','P203 Deactivate Race')" | Out-Null
      $deactivation="SELECT public.djm_deactivate_customer('$inactiveCustomer',1,'P203 QA')->>'is_active';"
      $blocked="SELECT public.qa_register_against_deactivation('$inactiveCustomer','$canonicalBrand');"
      $deactivationRace=Invoke-Race "BEGIN; $ownerAuth $holdCatalog $deactivation SELECT pg_sleep(2); COMMIT;" "BEGIN; $catalogAuth $blocked COMMIT;"
      if (($deactivationRace -join ',') -ne 'false,inactive') { throw "Deactivation race failed: $deactivationRace" }
      Write-Output 'PASS P2-03 collision preflight, shared identity race, idempotency race, disjoint registration and concurrent deactivation'

      if ($VerifyVehicleRevision) {
        $revisionMigration=(Resolve-Path 'supabase/migrations/20261122001300_013_vehicle_management_revision.sql').Path
        $revisionSmoke=(Resolve-Path 'supabase/tests/15_vehicle_revision_smoke.sql').Path
        $revisionPreflight=(Resolve-Path 'supabase/tests/14_vehicle_revision_preflight_readonly.sql').Path
        $issues=& $psql @connection -f $revisionPreflight
        if ($LASTEXITCODE -or $issues) { throw 'Revision preflight failed' }
        & $psql @connection -f $revisionMigration -f $revisionSmoke
        if ($LASTEXITCODE) { throw 'Revision migration or integration checks failed' }
        $revisionVehicle=Invoke-LocalSql "SELECT id FROM djm.vehicles WHERE current_plate='QA DISJOINT A';"
        $editIdentity="SELECT public.djm_update_vehicle_identity('$revisionVehicle',1,'QA RACE 013',NULL,NULL,'Race QA',true)->>'row_version';"
        $raceRegister="SELECT public.djm_register_vehicle_checked('$raceCustomer','$canonicalBrand',gen_random_uuid(),p_plate=>'qa-race-013')->>'status';"
        $editRace=Invoke-Race "BEGIN; $catalogAuth $holdCatalog $editIdentity SELECT pg_sleep(2); COMMIT;" "BEGIN; $ownerAuth $raceRegister COMMIT;"
        if (($editRace -join ',') -ne '2,verification_required') { throw "Edit and register race failed: $editRace" }
        if ((Invoke-LocalSql "SELECT count(*) FROM djm.vehicles WHERE djm.normalize_vehicle_identity(current_plate)='QARACE013';") -ne '1') {
          throw 'Edit and registration produced duplicate identities'
        }
        Invoke-LocalSql @'
CREATE FUNCTION public.qa_revision_stale(p_vehicle uuid, p_brand uuid, p_color text) RETURNS text
LANGUAGE plpgsql AS $qa$
BEGIN
  RETURN public.djm_update_vehicle_details(p_vehicle,2,p_brand,NULL,2020,p_color)->>'row_version';
EXCEPTION WHEN serialization_failure THEN
  RETURN 'stale';
END;
$qa$;
CREATE FUNCTION public.qa_revision_deactivate_brand(p_brand uuid) RETURNS text
LANGUAGE plpgsql AS $qa$
BEGIN
  RETURN public.djm_deactivate_vehicle_brand(p_brand,1)->>'is_active';
EXCEPTION WHEN check_violation THEN
  RETURN 'referenced';
END;
$qa$;
'@ | Out-Null
        $winner="SELECT public.qa_revision_stale('$revisionVehicle','$canonicalBrand','Biru');"
        $loser="SELECT public.qa_revision_stale('$revisionVehicle','$canonicalBrand','Merah');"
        $stale=Invoke-Race "BEGIN; $catalogAuth $holdCatalog $winner SELECT pg_sleep(2); COMMIT;" "BEGIN; $ownerAuth $loser COMMIT;"
        if (($stale -join ',') -ne '3,stale') { throw "Vehicle version race failed: $stale" }
        $raceBrand=Invoke-LocalSql "INSERT INTO djm.vehicle_brands(name) VALUES('P203 Revision Race Brand') RETURNING id;"
        $registerWithBrand="SELECT public.djm_register_vehicle_checked('$raceCustomer','$raceBrand',gen_random_uuid(),p_plate=>'QA 013 BRAND RACE')->>'status';"
        $deactivateBrand="SELECT public.qa_revision_deactivate_brand('$raceBrand');"
        $catalogRace=Invoke-Race "BEGIN; $catalogAuth $holdCatalog $registerWithBrand SELECT pg_sleep(2); COMMIT;" "BEGIN; $ownerAuth $deactivateBrand COMMIT;"
        if (($catalogRace -join ',') -ne 'registered,referenced') { throw "Registration and catalog deactivation race failed: $catalogRace" }
        Write-Output 'PASS 013 edit versus registration, concurrent stale update, and catalog deactivation after registration'
      }
    }
  }

  $actor='09700000-0000-4000-a000-000000000001'
  $key='09700000-0000-4000-a000-000000000002'
  Invoke-LocalSql "INSERT INTO auth.users(id) VALUES('$actor'); INSERT INTO djm.staff_profiles(user_id,full_name,role) VALUES('$actor','Concurrent QA','admin')" | Out-Null
  $authenticated="SET LOCAL ROLE authenticated; SET LOCAL request.jwt.claim.sub='$actor';"
  $holdTransaction="SET LOCAL application_name='djm_customer_race';"
  $create="SELECT public.djm_create_customer('$key','Concurrent QA','081234567890')->>'id';"
  $ids=Invoke-Race "BEGIN; $authenticated $holdTransaction $create SELECT pg_sleep(2); COMMIT;" "BEGIN; $authenticated $create COMMIT;"
  if ($ids.Count -ne 2 -or !$ids[0] -or $ids[0] -ne $ids[1]) { throw 'Concurrent replay returned different IDs' }
  $id=$ids[0]
  if ((Invoke-LocalSql "SELECT count(*) FROM djm.audit_logs WHERE entity_id='$id' AND action='customer_created'") -ne '1') {
    throw 'Concurrent retry created an unexpected number of audit records'
  }

  Invoke-LocalSql @'
CREATE FUNCTION public.qa_update_customer(p_id uuid,p_name text) RETURNS text
LANGUAGE plpgsql AS $qa$
BEGIN
  PERFORM public.djm_update_customer(p_id,1,p_name,'+6281234567890');
  RETURN 'UPDATED';
EXCEPTION WHEN serialization_failure THEN
  RETURN 'STALE';
END;
$qa$;
'@ | Out-Null
  $winner="SELECT public.qa_update_customer('$id','Update QA winner');"
  $loser="SELECT public.qa_update_customer('$id','Update QA stale');"
  $updates=Invoke-Race "BEGIN; $authenticated $holdTransaction $winner SELECT pg_sleep(2); COMMIT;" "BEGIN; $authenticated $loser COMMIT;"
  if (($updates -join ',') -ne 'UPDATED,STALE' -or
    (Invoke-LocalSql "SELECT name FROM djm.customers WHERE id='$id'") -ne 'Update QA winner' -or
    (Invoke-LocalSql "SELECT count(*) FROM djm.audit_logs WHERE entity_id='$id' AND action='customer_updated'") -ne '1') {
    throw 'Concurrent edit failed to reject a stale version'
  }
  Write-Output 'PASS concurrent create replay, single create audit, concurrent edit rejection, single update audit'
} finally {
  if ($started) { & "$pgDir/pg_ctl.exe" -D $dataDir -m fast -w stop }
  $resolved=(Resolve-Path -LiteralPath $root).Path
  if ((Split-Path -Parent $resolved) -eq $cache -and (Split-Path -Leaf $resolved) -match '^djm-customer-qa-[a-f0-9]{32}$') {
    Remove-Item -LiteralPath $resolved -Recurse -Force
  }
}
