param([string]$PgBin = 'C:/Program Files/PostgreSQL/17/bin', [switch]$VerifyInspectionWorkflow, [switch]$VerifyWorkshopDuties)

$ErrorActionPreference = 'Stop'
Set-Location (Resolve-Path "$PSScriptRoot/../..")
$cache = (New-Item -ItemType Directory -Force -Path 'apps/web/node_modules/.cache').FullName
$fixture = (New-Item -ItemType Directory -Path (Join-Path $cache ('djm-service-jobs-' + [guid]::NewGuid().ToString('N')))).FullName
$data = Join-Path $fixture 'pg'
$authShim = Join-Path $fixture 'auth.sql'
$listener = [Net.Sockets.TcpListener]::new([Net.IPAddress]::IPv6Loopback, 0)
$listener.Start()
$port = $listener.LocalEndpoint.Port
$listener.Stop()
$psql = "$PgBin/psql.exe"
$connection = @('-X','-qAt','-h','::1','-p',"$port",'-U','postgres','-d','postgres','-v','ON_ERROR_STOP=1')
$started = $false
@'
CREATE ROLE anon NOLOGIN;
CREATE ROLE authenticated NOLOGIN;
CREATE SCHEMA extensions;
CREATE EXTENSION pgcrypto WITH SCHEMA extensions;
CREATE SCHEMA auth;
CREATE TABLE auth.users(id uuid PRIMARY KEY);
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS
$$ SELECT nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
'@ | Set-Content -LiteralPath $authShim -Encoding utf8

function Invoke-LocalSql([string]$Sql) {
  $result = & $psql @connection -c $Sql
  if ($LASTEXITCODE) { throw 'Local SQL failed' }
  $result
}

function Invoke-ServiceJobRace([string]$First, [string]$Second) {
  $firstJob = Start-Job -ArgumentList $psql,$port,$First -ScriptBlock {
    param($Executable,$PortNumber,$Sql)
    & $Executable -X -qAt -h '::1' -p $PortNumber -U postgres -d postgres -v ON_ERROR_STOP=1 -c $Sql
    if ($LASTEXITCODE) { throw 'First session failed' }
  }
  try {
    for ($attempt = 0; $attempt -lt 100; $attempt++) {
      if ((Invoke-LocalSql "SELECT count(*) FROM pg_stat_activity WHERE application_name='djm_service_jobs_race' AND wait_event='PgSleep'") -eq '1') {
        $secondResult = Invoke-LocalSql $Second
        $firstResult = Receive-Job -Job $firstJob -Wait
        return @{ First = $firstResult; Second = $secondResult }
      }
      if ($firstJob.State -ne 'Running') { break }
      Start-Sleep -Milliseconds 40
    }
    Receive-Job -Job $firstJob
    throw 'First transaction did not reach the hold'
  } finally {
    Remove-Job -Job $firstJob -Force
  }
}

try {
  & "$PgBin/initdb.exe" -D $data -U postgres --auth=trust --locale=C -E UTF8 | Out-Null
  if ($LASTEXITCODE) { throw 'initdb failed' }
  & "$PgBin/pg_ctl.exe" -D $data -l (Join-Path $fixture 'postgres.log') -o "-h ::1 -p $port" -w start
  if ($LASTEXITCODE) { throw 'Local PostgreSQL start failed' }
  $started = $true
  $migration = '20261123002100_021_service_jobs.sql'
  $files = @('-f',$authShim)
  foreach ($baseline in (Get-ChildItem 'supabase/migrations' -File -Filter '*.sql' | Where-Object Name -LT $migration | Sort-Object Name)) {
    $files += @('-f',$baseline.FullName)
  }
  $path = if (Test-Path "supabase/migrations/$migration") { 'migrations' } else { 'candidates' }
  $files += @('-f',"supabase/$path/$migration")
  if ($VerifyInspectionWorkflow -or $VerifyWorkshopDuties) {
    $inspectionMigration = '20261124002200_022_pkb_inspection_workflow.sql'
    $inspectionPath = if (Test-Path "supabase/migrations/$inspectionMigration") { 'migrations' } else { 'candidates' }
    $files += @('-f',"supabase/$inspectionPath/$inspectionMigration")
  }
  $files += @('-f','supabase/tests/26_service_jobs.sql')
  if ($VerifyInspectionWorkflow -or $VerifyWorkshopDuties) { $files += @('-f','supabase/tests/27_pkb_inspection_workflow.sql') }
  if ($VerifyWorkshopDuties) {
    $dutiesMigration = '20261124002300_023_workshop_duties_and_custody.sql'
    $dutiesPath = if (Test-Path "supabase/migrations/$dutiesMigration") { 'migrations' } else { 'candidates' }
    $files += @('-f',"supabase/$dutiesPath/$dutiesMigration",'-f','supabase/tests/28_workshop_duties_and_custody.sql')
  }
  & $psql @connection @files
  if ($LASTEXITCODE) { throw 'Service jobs smoke failed' }

  $prefix = '02100000-0000-4000-a000-000000000'
  $pkb = "${prefix}030"
  $assignment = "${prefix}050"
  $owner = "SET LOCAL ROLE authenticated; SET LOCAL request.jwt.claim.sub='${prefix}001';"
  $admin = "SET LOCAL ROLE authenticated; SET LOCAL request.jwt.claim.sub='${prefix}002';"
  $hold = "SET LOCAL application_name='djm_service_jobs_race';"
  if ($VerifyWorkshopDuties) {
    $workshopPkb = "${prefix}034"
    $custody = "SELECT public.djm_record_vehicle_custody('$workshopPkb','${prefix}170',2,'left',NULL,NULL,NULL);"
    $duplicate = Invoke-ServiceJobRace "BEGIN; $hold $owner $custody SELECT pg_sleep(2); COMMIT;" "BEGIN; $owner $custody COMMIT;"
    if ($duplicate.First[0] -cne $duplicate.Second) { throw 'Concurrent custody retry returned different results' }
    $job = Invoke-LocalSql "SELECT id FROM djm.service_jobs WHERE service_order_id='$workshopPkb' AND description='Ganti wiper'"
    $first = "SELECT public.djm_save_workshop_task('$workshopPkb','${prefix}171','assign_job','$job',2,ARRAY['${prefix}040'::uuid],NULL);"
    $second = @'
DO $$ DECLARE detail text; BEGIN
  PERFORM public.djm_save_workshop_task('{0}','{1}172','assign_job','{2}',2,ARRAY['{1}041'::uuid],NULL);
  RAISE EXCEPTION 'Concurrent duty writes unexpectedly succeeded';
EXCEPTION WHEN OTHERS THEN
  GET STACKED DIAGNOSTICS detail = PG_EXCEPTION_DETAIL;
  IF SQLSTATE <> '40001' OR detail IS DISTINCT FROM 'workshop_version_stale' THEN RAISE; END IF;
END $$;
'@ -f $workshopPkb,$prefix,$job
    Invoke-ServiceJobRace "BEGIN; $hold $owner $first SELECT pg_sleep(2); COMMIT;" "BEGIN; $admin $second COMMIT;" | Out-Null
    if ((Invoke-LocalSql "SELECT count(*) FROM djm.vehicle_custody_events WHERE service_order_id='$workshopPkb'") -cne '3' -or
      (Invoke-LocalSql "SELECT mechanic_id FROM djm.workshop_mechanic_links WHERE job_id='$job' AND removed_at IS NULL") -cne "${prefix}040" -or
      (Invoke-LocalSql "SELECT count(*) FROM djm.workshop_mechanic_links WHERE job_id='$job' AND removed_at IS NOT NULL") -cne '1') {
      throw 'Concurrent custody or duty history mismatch'
    }
    Write-Output 'PASS concurrent custody replay, stale job assignment, and retained removed link'
    return
  }
  $create = "SELECT public.djm_save_service_job('$pkb','${prefix}120','create',NULL,NULL,'Permintaan bersamaan','$assignment',NULL);"
  $duplicate = Invoke-ServiceJobRace "BEGIN; $hold $owner $create SELECT pg_sleep(2); COMMIT;" "BEGIN; $owner $create COMMIT;"
  if ($duplicate.First[0] -cne $duplicate.Second) { throw 'Concurrent retry returned different results' }
  $jobId = (ConvertFrom-Json $duplicate.Second).job_id

  $expect = @'
DO $$ DECLARE detail text; BEGIN
  PERFORM {0};
  RAISE EXCEPTION 'Concurrent command succeeded unexpectedly';
EXCEPTION WHEN OTHERS THEN
  GET STACKED DIAGNOSTICS detail = PG_EXCEPTION_DETAIL;
  IF SQLSTATE <> '{1}' OR detail IS DISTINCT FROM '{2}' THEN RAISE; END IF;
END $$;
'@
  $firstEdit = "SELECT public.djm_save_service_job('$pkb','${prefix}121','diagnosis','$jobId',1,NULL,NULL,'Diagnosis pertama');"
  $stale = $expect -f "public.djm_save_service_job('$pkb','${prefix}122','diagnosis','$jobId',1,NULL,NULL,'Versi lama')",'40001','job_version_stale'
  Invoke-ServiceJobRace "BEGIN; $hold $owner $firstEdit SELECT pg_sleep(2); COMMIT;" "BEGIN; $admin $stale COMMIT;" | Out-Null

  $remove = "SELECT public.djm_set_pkb_mechanics('$pkb',1,ARRAY[]::uuid[]);"
  $staleMechanic = $expect -f "public.djm_save_service_job('$pkb','${prefix}123','edit','$jobId',2,'Penugasan lama','$assignment',NULL)",'23514','job_mechanic_ineligible'
  Invoke-ServiceJobRace "BEGIN; $hold $owner $remove SELECT pg_sleep(2); COMMIT;" "BEGIN; $admin $staleMechanic COMMIT;" | Out-Null
  if ((Invoke-LocalSql "SELECT count(*) FROM djm.service_jobs WHERE description='Permintaan bersamaan'") -cne '1' -or
    (Invoke-LocalSql "SELECT count(*) FROM djm.service_job_events WHERE job_id='$jobId'") -cne '2' -or
    (Invoke-LocalSql "SELECT count(*) FROM djm.command_requests WHERE request_key IN ('${prefix}122','${prefix}123')") -cne '0') {
    throw 'Concurrent race changed persisted state unexpectedly'
  }
  Write-Output 'PASS same-key concurrent replay, stale job write, and race with PKB mechanic removal'
} finally {
  $stopped = !$started
  if ($started) {
    & "$PgBin/pg_ctl.exe" -D $data -m fast -w stop
    $stopped = $LASTEXITCODE -eq 0
  }
  $resolved = (Resolve-Path -LiteralPath $fixture).Path
  if ($stopped -and (Split-Path -Parent $resolved) -eq $cache -and (Split-Path -Leaf $resolved) -match '^djm-service-jobs-[a-f0-9]{32}$') {
    Remove-Item -LiteralPath $resolved -Recurse -Force
  }
}
