param([string]$PgBin = 'C:/Program Files/PostgreSQL/17/bin', [switch]$VerifyOvernightPlan,
  [switch]$VerifyOvernightCustody, [switch]$VerifyUnifiedWorkshop)

$ErrorActionPreference = 'Stop'
Set-Location (Resolve-Path "$PSScriptRoot/../..")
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

  $baselineEnd = '20261124002300_023_workshop_duties_and_custody.sql'
  $files = @('-f', $authShim)
  foreach ($migration in (Get-ChildItem 'supabase/migrations' -File -Filter '*.sql' | Where-Object Name -LE $baselineEnd | Sort-Object Name)) {
    $files += @('-f', $migration.FullName)
  }
  $files += @('-c', "SET djm_test.inv01='fixture'", '-f', 'supabase/tests/29_inv01_inventory_master.sql')
  if ($VerifyOvernightPlan -or $VerifyOvernightCustody -or $VerifyUnifiedWorkshop) {
    $files += @('-f', 'supabase/tests/31_vehicle_overnight_plan.sql')
  }
  if ($VerifyOvernightCustody -or $VerifyUnifiedWorkshop) { $files += @('-f', 'supabase/tests/33_vehicle_overnight_custody.sql') }
  if ($VerifyUnifiedWorkshop) { $files += @('-f', 'supabase/tests/34_unified_workshop_record.sql') }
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
