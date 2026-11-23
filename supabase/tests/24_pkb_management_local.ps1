param([string]$PgBin = 'C:/Program Files/PostgreSQL/17/bin')

# Runs only against a fresh, disposable database on IPv6 loopback.
$ErrorActionPreference = 'Stop'
Set-Location (Resolve-Path "$PSScriptRoot/../..")
$cache = (New-Item -ItemType Directory -Force -Path 'apps/web/node_modules/.cache').FullName
$fixture = (New-Item -ItemType Directory -Path (Join-Path $cache ('djm-pkb-management-' + [guid]::NewGuid().ToString('N')))).FullName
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
  return $result
}

function Invoke-Race([string]$First, [string]$Second) {
  $job = Start-Job -ArgumentList $psql,$port,$First -ScriptBlock {
    param($Executable,$PortNumber,$Sql)
    & $Executable -X -qAt -h '::1' -p $PortNumber -U postgres -d postgres -v ON_ERROR_STOP=1 -c $Sql
    if ($LASTEXITCODE) { throw 'First session failed' }
  }
  try {
    for ($i = 0; $i -lt 100; $i++) {
      if ((Invoke-LocalSql "SELECT count(*) FROM pg_stat_activity WHERE application_name='djm_pkb_management_race' AND wait_event='PgSleep'") -eq '1') {
        Invoke-LocalSql $Second | Out-Null
        Receive-Job -Job $job -Wait | Out-Null
        return
      }
      if ($job.State -ne 'Running') { break }
      Start-Sleep -Milliseconds 40
    }
    throw 'First transaction did not reach the hold'
  } finally {
    Remove-Job -Job $job -Force
  }
}

try {
  & "$PgBin/initdb.exe" -D $data -U postgres --auth=trust --locale=C -E UTF8 | Out-Null
  if ($LASTEXITCODE) { throw 'initdb failed' }
  & "$PgBin/pg_ctl.exe" -D $data -l (Join-Path $fixture 'postgres.log') -o "-h ::1 -p $port" -w start
  if ($LASTEXITCODE) { throw 'Local PostgreSQL start failed' }
  $started = $true
  $migration = '20261123001900_019_pkb_management.sql'
  $files = @('-f',$authShim)
  foreach ($baseline in (Get-ChildItem 'supabase/migrations' -File -Filter '*.sql' | Where-Object Name -LT $migration | Sort-Object Name)) {
    $files += @('-f',$baseline.FullName)
  }
  $path = if (Test-Path "supabase/migrations/$migration") { 'migrations' } else { 'candidates' }
  & $psql @connection @files -f "supabase/$path/$migration" -f 'supabase/tests/24_pkb_management.sql'
  if ($LASTEXITCODE) { throw 'PKB management smoke failed' }

  $order = '01900000-0000-4000-a000-000000000022'
  $a = '01900000-0000-4000-a000-000000000031'
  $b = '01900000-0000-4000-a000-000000000032'
  $owner = "SET LOCAL ROLE authenticated; SET LOCAL request.jwt.claim.sub='01900000-0000-4000-a000-000000000001';"
  $admin = "SET LOCAL ROLE authenticated; SET LOCAL request.jwt.claim.sub='01900000-0000-4000-a000-000000000002';"
  $hold = "SET LOCAL application_name='djm_pkb_management_race';"
  $expect = @'
DO $$ DECLARE v_detail text; BEGIN
  PERFORM {0};
  RAISE EXCEPTION 'Concurrent command succeeded unexpectedly';
EXCEPTION WHEN OTHERS THEN
  GET STACKED DIAGNOSTICS v_detail = PG_EXCEPTION_DETAIL;
  IF SQLSTATE <> '{1}' OR v_detail <> '{2}' THEN RAISE; END IF;
END $$;
'@
  $first = "SELECT public.djm_set_pkb_mechanics('$order',1,ARRAY['$a'::uuid]); SELECT public.djm_transition_pkb_status('$order','received','diagnosing');"
  $staleAssignment = $expect -f "public.djm_set_pkb_mechanics('$order',1,ARRAY['$b'::uuid])",'40001','pkb_assignment_stale'
  $staleStatus = $expect -f "public.djm_transition_pkb_status('$order','received','diagnosing')",'40001','pkb_status_stale'
  Invoke-Race "BEGIN; $hold $owner $first SELECT pg_sleep(2); COMMIT;" "BEGIN; $admin $staleAssignment $staleStatus COMMIT;"

  $deactivate = "SELECT public.djm_deactivate_mechanic('$b',1);"
  $inactiveAssignment = $expect -f "public.djm_set_pkb_mechanics('$order',2,ARRAY['$a'::uuid,'$b'::uuid])",'23514','pkb_mechanic_inactive'
  Invoke-Race "BEGIN; $hold $owner $deactivate SELECT pg_sleep(2); COMMIT;" "BEGIN; $admin $inactiveAssignment COMMIT;"

  if ((Invoke-LocalSql "SELECT assignment_version,current_status FROM djm.service_orders WHERE id='$order'") -cne '2|diagnosing' -or
    (Invoke-LocalSql "SELECT mechanic_id FROM djm.mechanic_assignments WHERE service_order_id='$order' AND unassigned_at IS NULL") -cne $a -or
    (Invoke-LocalSql "SELECT count(*) FROM djm.audit_logs WHERE entity_id='$order'") -cne '2' -or
    (Invoke-LocalSql "SELECT count(*) FROM djm.service_status_events WHERE service_order_id='$order'") -cne '1') {
    throw 'Concurrent commands changed persisted state or audit unexpectedly'
  }
  Write-Output 'PASS two-session stale assignment, stale status and mechanic deactivation race'
} finally {
  $stopped = !$started
  if ($started) {
    & "$PgBin/pg_ctl.exe" -D $data -m fast -w stop
    $stopped = $LASTEXITCODE -eq 0
  }
  $resolved = (Resolve-Path -LiteralPath $fixture).Path
  if ($stopped -and (Split-Path -Parent $resolved) -eq $cache -and (Split-Path -Leaf $resolved) -match '^djm-pkb-management-[a-f0-9]{32}$') {
    Remove-Item -LiteralPath $resolved -Recurse -Force
  }
}
