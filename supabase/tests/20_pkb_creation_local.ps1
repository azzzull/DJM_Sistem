param([string]$PgBin = 'C:/Program Files/PostgreSQL/17/bin')

# Disposable PostgreSQL instance. No target database credentials are accepted.
$ErrorActionPreference = 'Stop'
Set-Location (Resolve-Path "$PSScriptRoot/../..")
$cache = (New-Item -ItemType Directory -Force -Path 'apps/web/node_modules/.cache').FullName
$fixture = (New-Item -ItemType Directory -Path (Join-Path $cache ('djm-pkb-' + [guid]::NewGuid().ToString('N')))).FullName
$data = Join-Path $fixture 'pg'
$log = Join-Path $fixture 'postgres.log'
$setup = Join-Path $fixture 'auth.sql'
$listener = [Net.Sockets.TcpListener]::new([Net.IPAddress]::IPv6Loopback, 0)
$listener.Start()
$port = $listener.LocalEndpoint.Port
$listener.Stop()
@'
CREATE ROLE anon NOLOGIN;
CREATE ROLE authenticated NOLOGIN;
CREATE SCHEMA extensions;
CREATE EXTENSION pgcrypto WITH SCHEMA extensions;
CREATE SCHEMA auth;
CREATE TABLE auth.users(id uuid PRIMARY KEY);
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS
$$ SELECT nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
'@ | Set-Content -LiteralPath $setup -Encoding utf8
$psql = "$PgBin/psql.exe"
$connection = @('-X','-qAt','-h','::1','-p',"$port",'-U','postgres','-d','postgres','-v','ON_ERROR_STOP=1')
$started = $false
$passed = $false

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
    $holding = $false
    for ($i = 0; $i -lt 100; $i++) {
      if ((Invoke-LocalSql "SELECT count(*) FROM pg_stat_activity WHERE application_name='djm_pkb_race' AND wait_event='PgSleep'") -eq '1') {
        $holding = $true
        break
      }
      if ($job.State -ne 'Running') { break }
      Start-Sleep -Milliseconds 80
    }
    if (!$holding) { throw 'First session did not reach the hold' }
    $secondResult = Invoke-LocalSql $Second
    $firstResult = Receive-Job -Job $job -Wait | Where-Object { $_ }
    return @($firstResult) + @($secondResult)
  } finally {
    Remove-Job -Job $job -Force
  }
}

try {
  & "$PgBin/initdb.exe" -D $data -U postgres --auth=trust --locale=C -E UTF8 | Out-Null
  if ($LASTEXITCODE) { throw 'initdb failed' }
  & "$PgBin/pg_ctl.exe" -D $data -l $log -o "-h ::1 -p $port" -w start
  if ($LASTEXITCODE) { throw 'Local PostgreSQL start failed' }
  $started = $true
  $files = @('-f',$setup)
  $pkbMigration = '20261123001600_016_pkb_creation.sql'
  $baselineMigrations = Get-ChildItem -LiteralPath 'supabase/migrations' -Filter '*.sql' -File |
    Where-Object Name -LT $pkbMigration | Sort-Object Name
  foreach ($migration in $baselineMigrations) {
    $files += @('-f',$migration.FullName)
  }
  $files += @('-f','supabase/tests/20_pkb_creation_preflight_readonly.sql',
    '-f',"supabase/migrations/$pkbMigration",'-f','supabase/tests/20_pkb_creation_smoke.sql')
  & $psql @connection @files
  if ($LASTEXITCODE) { throw 'PKB smoke failed' }

  $actor = '01600000-0000-4000-a000-000000000101'
  $customer = '01600000-0000-4000-a000-000000000111'
  $other = '01600000-0000-4000-a000-000000000112'
  $vehicle = '01600000-0000-4000-a000-000000000121'
  $key = '01600000-0000-4000-a000-000000000151'
  Invoke-LocalSql "INSERT INTO auth.users VALUES('$actor'); INSERT INTO djm.staff_profiles(user_id,full_name,role) VALUES('$actor','Race Admin','admin'); INSERT INTO djm.customers(id,name) VALUES('$customer','Race A'),('$other','Race B'); INSERT INTO djm.vehicles(id,current_plate) VALUES('$vehicle','B 1611 QA'); INSERT INTO djm.vehicle_ownership_history(vehicle_id,customer_id,valid_from) VALUES('$vehicle','$customer','2026-11-01');" | Out-Null
  $auth = "SET LOCAL ROLE authenticated; SET LOCAL request.jwt.claim.sub='$actor';"
  $hold = "SET LOCAL application_name='djm_pkb_race';"
  $command = "SELECT public.djm_create_service_order('$key','$customer','$vehicle','2026-11-23 09:30+07');"
  $replayed = @(Invoke-Race "BEGIN; $auth $hold $command SELECT pg_sleep(2); COMMIT;" "BEGIN; $auth $command COMMIT;")
  if ($replayed.Count -ne 2 -or !$replayed[0] -or $replayed[0] -ne $replayed[1]) {
    throw 'Concurrent replay did not return the same ID and number'
  }
  $receipt = $replayed[0] | ConvertFrom-Json
  if (!$receipt.pkb_id -or $receipt.order_number -cnotmatch '^PKB-[A-HJ-NP-Z2-9]{8}$') { throw 'Invalid concurrent receipt' }

  $transfer = "SELECT 1 FROM djm.vehicles WHERE id='$vehicle' FOR UPDATE; UPDATE djm.vehicle_ownership_history SET valid_to='2026-11-22' WHERE vehicle_id='$vehicle' AND valid_to IS NULL; INSERT INTO djm.vehicle_ownership_history(vehicle_id,customer_id,valid_from) VALUES('$vehicle','$other','2026-11-23');"
  $blocked = @'
DO $$ BEGIN
  PERFORM public.djm_create_service_order(gen_random_uuid(),'{0}','{1}','2026-11-23 10:00+07');
  RAISE EXCEPTION 'Stale ownership was accepted';
EXCEPTION WHEN check_violation THEN RAISE NOTICE 'PASS stale ownership rejected';
END $$;
'@ -f $customer, $vehicle
  Invoke-Race "BEGIN; $hold $transfer SELECT pg_sleep(2); COMMIT;" "BEGIN; $auth $blocked COMMIT;" | Out-Null
  if ((Invoke-LocalSql "SELECT count(*) FROM djm.service_orders WHERE vehicle_id='$vehicle' AND customer_id='$customer'") -ne '1' -or
    (Invoke-LocalSql "SELECT count(*) FROM djm.audit_logs WHERE action='service_order_created'") -ne '1') {
    throw 'Concurrent commands created duplicate data or audit'
  }
  $afterTransfer = Invoke-LocalSql "BEGIN; $auth $command COMMIT;"
  if ($afterTransfer -ne $replayed[0]) { throw 'Retry after ownership change did not recover the original PKB' }
  Write-Output 'PASS concurrent replay, single order and audit, ownership-lock race and replay after transfer'
  $passed = $true
} finally {
  if ($started) { & "$PgBin/pg_ctl.exe" -D $data -m fast -w stop }
  if ($passed -and (Resolve-Path -LiteralPath $fixture).Path.StartsWith(
    "$cache$([IO.Path]::DirectorySeparatorChar)", [StringComparison]::OrdinalIgnoreCase)) {
    Remove-Item -LiteralPath $fixture -Recurse -Force
  }
}
