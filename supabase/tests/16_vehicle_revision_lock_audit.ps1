[CmdletBinding()]
param(
  [string]$PgBin = 'C:/Program Files/PostgreSQL/17/bin',
  [ValidateRange(20, 100)][int]$Repetitions = 20
)

# Compare baseline and revision using only synthetic data on a disposable PostgreSQL 17.
$ErrorActionPreference = 'Stop'
Set-Location (Resolve-Path "$PSScriptRoot/../..")
$cache = (New-Item -ItemType Directory -Force -Path 'apps/web/node_modules/.cache').FullName
$root = Join-Path $cache ('djm-013-lock-audit-' + [guid]::NewGuid().ToString('N'))
[void][IO.Directory]::CreateDirectory($root)
$data = Join-Path $root 'pg'
$log = Join-Path $root 'postgres.log'
$psql = Join-Path $PgBin 'psql.exe'
$listener = [Net.Sockets.TcpListener]::new([Net.IPAddress]::IPv6Loopback, 0)
$listener.Start()
$port = ([Net.IPEndPoint]$listener.LocalEndpoint).Port
$listener.Stop()
$connection = @('-X', '-qAt', '-h', '::1', '-p', "$port", '-U', 'postgres', '-d', 'postgres',
  '-v', 'ON_ERROR_STOP=1', '-v', 'VERBOSITY=verbose')
$started = $false
$actor = '01600000-0000-4000-a000-000000000030'
$owner = '01600000-0000-4000-a000-000000000031'
$customer = '01600000-0000-4000-a000-000000000032'
$staffRole = "SET LOCAL ROLE authenticated; SET LOCAL request.jwt.claim.sub='$actor';"
$ownerRole = "SET LOCAL ROLE authenticated; SET LOCAL request.jwt.claim.sub='$owner';"
$actualDate = '2024-01-15'
$dueDate = '2024-07-15'

function Invoke-FixtureSql([string]$Sql) {
  $output = & $psql @connection -c $Sql
  if ($LASTEXITCODE) { throw 'Fixture SQL failed.' }
  $output
}

function Assert-Fixture([string]$Label, [string]$Condition) {
  if ((Invoke-FixtureSql "SELECT ($Condition) IS TRUE;") -ne 't') { throw "$Label failed." }
}

function Start-FixtureWorker([string]$Sql) {
  Start-Job -ArgumentList $psql,$connection,$Sql -ScriptBlock {
    param($Executable,$Options,$Command)
    $message = & $Executable @Options -c $Command 2>&1 | Out-String
    [pscustomobject]@{ ExitCode = $LASTEXITCODE; Output = $message }
  }
}

function Wait-FixtureSignal([string]$Label, [string]$Signal, $Job) {
  for ($attempt = 0; $attempt -lt 100; $attempt++) {
    if ((Invoke-FixtureSql $Signal) -eq '1') { return }
    if ($Job.State -notin @('Running', 'NotStarted')) { break }
    Start-Sleep -Milliseconds 50
  }
  throw "$Label did not reach the synchronization point."
}

function Invoke-CheckedRace(
  [string]$Label, [string]$BeforeWait, [string]$AfterWait, [string]$Contender,
  [string]$ExpectedSecondError = '', [string]$Middle = ''
) {
  $worker = $null
  $middleWorker = $null
  try {
    # The holder signals only after its fixture lock is granted. Then it waits for
    # PostgreSQL to report the contender blocked by the preceding session.
    $blocker = if ($Middle) { 'djm_013_middle' } else { 'djm_013_holder' }
    $waitForContender = @'
DO $$
BEGIN
  LOOP
    PERFORM pg_stat_clear_snapshot();
    EXIT WHEN EXISTS (
      SELECT FROM pg_stat_activity contender, pg_stat_activity blocker
      WHERE contender.application_name='djm_013_contender' AND blocker.application_name='djm_013_preceding'
        AND blocker.pid = ANY(pg_blocking_pids(contender.pid))
    );
    PERFORM pg_sleep(0.02);
  END LOOP;
END $$;
'@
    $waitForContender = $waitForContender.Replace('djm_013_preceding', $blocker)
    $holder = "BEGIN; SET LOCAL application_name='djm_013_holder'; SET LOCAL statement_timeout='8s'; " +
      "$BeforeWait SELECT pg_advisory_xact_lock(16013); $waitForContender $AfterWait"
    $worker = Start-FixtureWorker $holder
    Wait-FixtureSignal $Label "SELECT count(*) FROM pg_locks l JOIN pg_stat_activity a USING (pid)
      WHERE a.application_name='djm_013_holder' AND l.locktype='advisory' AND l.objid=16013 AND l.granted;" $worker
    if ($Middle) {
      $middleWorker = Start-FixtureWorker "BEGIN; SET LOCAL application_name='djm_013_middle'; SET LOCAL statement_timeout='8s'; $Middle"
      Wait-FixtureSignal "$Label middle session" "SELECT count(*) FROM pg_stat_activity middle, pg_stat_activity holder
        WHERE middle.application_name='djm_013_middle' AND holder.application_name='djm_013_holder'
          AND holder.pid=ANY(pg_blocking_pids(middle.pid));" $middleWorker
    }
    $clock = [Diagnostics.Stopwatch]::StartNew()
    $second = & $psql @connection -c "BEGIN; SET LOCAL application_name='djm_013_contender'; SET LOCAL statement_timeout='8s'; $Contender" 2>&1 | Out-String
    $secondExit = $LASTEXITCODE
    $first = Receive-Job $worker -Wait -ErrorAction Stop
    $middleResult = if ($middleWorker) { Receive-Job $middleWorker -Wait -ErrorAction Stop }
    $clock.Stop()
    $detail = "$($first.Output)`n$($middleResult.Output)`n$second"
    if ($detail -match 'ERROR:\s+(40P01|57014|55P03):' -or $clock.Elapsed.TotalSeconds -ge 5) {
      throw "$Label hit a deadlock, timeout, or wait >= 5s.`n$detail"
    }
    $secondOk = if ($ExpectedSecondError) { $secondExit -eq 1 -and $second -match $ExpectedSecondError }
      else { $secondExit -eq 0 }
    if ($first.ExitCode -or $middleResult.ExitCode -or !$secondOk) { throw "$Label failed.`n$detail" }
    $clock.ElapsedMilliseconds
  } finally {
    if ($worker) { Remove-Job $worker -Force }
    if ($middleWorker) { Remove-Job $middleWorker -Force }
  }
}

function New-ReminderFixture([int]$Id, [bool]$Enabled, [bool]$WithOwner = $true) {
  $vehicle = '01600000-0000-4000-a010-{0:D12}' -f $Id
  $schedule = '01600000-0000-4000-a020-{0:D12}' -f $Id
  $status = if ($Enabled) { 'scheduled' } else { 'opted_out' }
  Invoke-FixtureSql "INSERT INTO djm.vehicles(id,current_plate) VALUES('$vehicle','QA LOCK $Id');
    INSERT INTO djm.maintenance_schedules(id,vehicle_id,maintenance_type,contact_customer_id,reminder_enabled,followup_status)
    VALUES('$schedule','$vehicle','engine_oil','$customer',$Enabled,'$status');"
  if ($WithOwner) {
    Invoke-FixtureSql "INSERT INTO djm.vehicle_ownership_history(vehicle_id,customer_id,valid_from)
      VALUES('$vehicle','$customer',DATE '$actualDate');"
  }
  @{ Vehicle = $vehicle; Schedule = $schedule }
}

function New-OilSql([hashtable]$Fixture, [string]$Key, [string]$End = 'COMMIT;') {
  "$staffRole SELECT public.djm_record_oil_change('$($Fixture.Vehicle)',DATE '$actualDate',
    'external_self_reported',NULL,'$Key')->>'replayed'; $End"
}

function Test-OriginalOrder([string]$Version, [hashtable]$Fixture) {
  $schedule = $Fixture.Schedule
  $elapsed = Invoke-CheckedRace "$Version original oil vs schedule" `
    "SELECT id FROM djm.maintenance_schedules WHERE id='$schedule' FOR UPDATE;" `
    "UPDATE djm.maintenance_schedules SET reminder_enabled=true WHERE id='$schedule'; ROLLBACK;" `
    (New-OilSql $Fixture (New-Guid).Guid 'ROLLBACK;')
  Write-Output "$Version original order: both sessions completed, wait ${elapsed}ms."
}

function Test-OilRace([int]$Iteration, [bool]$UseFollowup) {
  $fixtureId = if ($UseFollowup) { $Iteration + 100 } else { $Iteration }
  $fixture = New-ReminderFixture $fixtureId $UseFollowup
  $vehicle = $fixture.Vehicle
  $schedule = $fixture.Schedule
  $mode = if ($UseFollowup) { 'follow-up RPC' } else { 'direct update' }
  $change = if ($UseFollowup) {
    "$staffRole SELECT public.djm_record_oil_followup('$schedule',1,'no_response'); COMMIT;"
  } else {
    "UPDATE djm.maintenance_schedules SET reminder_enabled=true WHERE id='$schedule'; COMMIT;"
  }
  $elapsed = Invoke-CheckedRace "$mode #$Iteration" `
    "SELECT id FROM djm.maintenance_schedules WHERE id='$schedule' FOR UPDATE;" `
    $change (New-OilSql $fixture (New-Guid).Guid)
  $version = if ($UseFollowup) { 3 } else { 2 }
  $expectedLogs = [int]$UseFollowup
  Assert-Fixture "$mode #$Iteration persisted state" "EXISTS (
      SELECT FROM djm.maintenance_schedules s JOIN djm.vehicle_maintenance_events e ON e.id=s.latest_event_id
      WHERE s.id='$schedule' AND s.vehicle_id='$vehicle' AND e.vehicle_id=s.vehicle_id
        AND e.actual_date=DATE '$actualDate' AND e.recorded_by='$actor'
        AND s.last_actual_date=e.actual_date AND s.maintenance_due_at=DATE '$dueDate'
        AND s.next_followup_at=s.maintenance_due_at AND s.reminder_enabled AND s.followup_status='scheduled'
        AND s.snoozed_until IS NULL AND s.version=$version AND s.contact_customer_id='$customer'
        AND (SELECT count(*) FROM djm.audit_logs a WHERE a.entity_id=e.id
          AND a.action='oil_change_recorded' AND a.actor_user_id='$actor')=1
    ) AND (SELECT count(*) FROM djm.vehicle_maintenance_events WHERE vehicle_id='$vehicle')=1
      AND (SELECT count(*) FROM djm.vehicle_ownership_history WHERE vehicle_id='$vehicle'
        AND customer_id='$customer' AND valid_to IS NULL)=1
      AND (SELECT count(*) FROM djm.maintenance_reminder_logs WHERE schedule_id='$schedule'
        AND vehicle_id='$vehicle' AND contacted_customer_id='$customer' AND actor_user_id='$actor'
        AND outcome='no_response' AND previous_followup_at IS NULL AND next_followup_at > DATE '$dueDate')=$expectedLogs"
  $elapsed
}

function Test-OilSerialization {
  $fixture = New-ReminderFixture 201 $true
  $vehicle = $fixture.Vehicle
  $schedule = $fixture.Schedule
  $key = (New-Guid).Guid
  $record = New-OilSql $fixture $key 'RESET ROLE;'
  [void](Invoke-CheckedRace 'concurrent oil replay' $record 'COMMIT;' (New-OilSql $fixture $key))
  $older = (New-OilSql $fixture (New-Guid).Guid).Replace("DATE '$actualDate'", "DATE '2024-01-01'")
  [void](Invoke-CheckedRace 'confirmed events keep the latest actual date' (New-OilSql $fixture $key 'RESET ROLE;') 'COMMIT;' $older)
  Assert-Fixture 'oil serialization and audit' "EXISTS (
      SELECT FROM djm.maintenance_schedules s JOIN djm.vehicle_maintenance_events e ON e.id=s.latest_event_id
      WHERE s.id='$schedule' AND e.idempotency_key='$key' AND s.last_actual_date=DATE '$actualDate' AND s.version=3
    ) AND (SELECT count(*) FROM djm.vehicle_maintenance_events WHERE vehicle_id='$vehicle')=2
      AND (SELECT count(*) FROM djm.audit_logs a JOIN djm.vehicle_maintenance_events e ON e.id=a.entity_id
        WHERE e.vehicle_id='$vehicle' AND a.action='oil_change_recorded')=2"

  $followup = "SELECT public.djm_record_oil_followup('$schedule',3,'no_response');"
  [void](Invoke-CheckedRace 'stale concurrent oil follow-up' "$staffRole $followup RESET ROLE;" 'COMMIT;' `
    "$staffRole $followup COMMIT;" -ExpectedSecondError 'P0001: Reminder sudah diperbarui')
  Assert-Fixture 'follow-up leaves actual oil date and due date intact' "EXISTS (
      SELECT FROM djm.maintenance_schedules WHERE id='$schedule' AND last_actual_date=DATE '$actualDate'
        AND maintenance_due_at=DATE '$dueDate' AND next_followup_at > maintenance_due_at
        AND snoozed_until=next_followup_at AND followup_status='snoozed' AND version=4
    ) AND (SELECT count(*) FROM djm.maintenance_reminder_logs WHERE schedule_id='$schedule'
      AND previous_followup_at=DATE '$dueDate' AND actor_user_id='$actor')=1"

  $before = Invoke-FixtureSql "SELECT md5(s::text) FROM djm.maintenance_schedules s WHERE id='$schedule';"
  [void](Invoke-FixtureSql "BEGIN; $staffRole SELECT public.djm_update_vehicle_identity(
    '$vehicle',1,'QA LOCK 201 B','QA VIN 201','QA ENGINE 201','Lengkapi identitas',true); COMMIT;")
  Assert-Fixture 'identity edit preserves the schedule and ownership' "EXISTS (
      SELECT FROM djm.maintenance_schedules s WHERE s.id='$schedule' AND md5(s::text)='$before'
    ) AND EXISTS (SELECT FROM djm.vehicle_ownership_history WHERE vehicle_id='$vehicle'
      AND customer_id='$customer' AND valid_to IS NULL)"
  Write-Output '013 oil replay, latest actual date, stale follow-up, audit, and identity isolation passed.'
}

function Test-DeactivationRaces {
  $fixture = New-ReminderFixture 202 $false
  $vehicle = $fixture.Vehicle
  $schedule = $fixture.Schedule
  [void](Invoke-CheckedRace 'reactivation commits before vehicle deactivation' `
    "$staffRole SELECT public.djm_record_oil_followup('$schedule',1,'reactivated'); RESET ROLE;" 'COMMIT;' `
    "$ownerRole SELECT public.djm_deactivate_vehicle('$vehicle',1,'Cek dependensi'); COMMIT;" `
    -ExpectedSecondError '23514: Selesaikan PKB')
  Assert-Fixture 'committed reminder blocks vehicle deactivation' "EXISTS (
      SELECT FROM djm.maintenance_schedules s JOIN djm.vehicles v ON v.id=s.vehicle_id
      WHERE s.id='$schedule' AND s.reminder_enabled AND v.is_active
    ) AND NOT EXISTS (SELECT FROM djm.audit_logs WHERE entity_id='$vehicle' AND action='vehicle_deactivated')"

  $fixture = New-ReminderFixture 203 $false
  $vehicle = $fixture.Vehicle
  $schedule = $fixture.Schedule
  [void](Invoke-CheckedRace 'vehicle deactivation commits before reminder enable' `
    "$ownerRole SELECT public.djm_deactivate_vehicle('$vehicle',1,'Cek dependensi'); RESET ROLE;" 'COMMIT;' `
    "UPDATE djm.maintenance_schedules SET reminder_enabled=true WHERE id='$schedule'; COMMIT;" `
    -ExpectedSecondError '23514: Pengingat aktif memerlukan kendaraan aktif')
  Assert-Fixture 'inactive vehicle blocks enabled reminder' "EXISTS (
      SELECT FROM djm.maintenance_schedules s JOIN djm.vehicles v ON v.id=s.vehicle_id
      WHERE s.id='$schedule' AND NOT s.reminder_enabled AND NOT v.is_active AND s.version=1
    ) AND (SELECT count(*) FROM djm.audit_logs WHERE entity_id='$vehicle' AND action='vehicle_deactivated'
      AND actor_user_id='$owner' AND after_data->>'is_active'='false')=1
      AND EXISTS (SELECT FROM djm.vehicle_ownership_history WHERE vehicle_id='$vehicle'
        AND customer_id='$customer' AND valid_to IS NULL)"

  $fixture = New-ReminderFixture 204 $false $false
  $schedule = $fixture.Schedule
  $contact = '01600000-0000-4000-a000-000000000033'
  Invoke-FixtureSql "INSERT INTO djm.customers(id,name) VALUES('$contact','Lock audit disposable contact');
    UPDATE djm.maintenance_schedules SET contact_customer_id='$contact' WHERE id='$schedule';"
  [void](Invoke-CheckedRace 'customer deactivation commits before contact reactivation' `
    "$ownerRole SELECT public.djm_deactivate_customer('$contact',1,'Cek kontak'); RESET ROLE;" 'COMMIT;' `
    "$staffRole SELECT public.djm_record_oil_followup('$schedule',1,'reactivated'); COMMIT;" `
    -ExpectedSecondError '23514: Kontak pengingat harus pelanggan aktif')
  Assert-Fixture 'rejected follow-up leaves no log or version change' "EXISTS (
      SELECT FROM djm.maintenance_schedules s JOIN djm.customers c ON c.id=s.contact_customer_id
      WHERE s.id='$schedule' AND s.version=1 AND NOT s.reminder_enabled AND NOT c.is_active
    ) AND NOT EXISTS (SELECT FROM djm.maintenance_reminder_logs WHERE schedule_id='$schedule')"
  Write-Output '013 vehicle and customer deactivation races preserved active-reminder guards and audit.'
}

function Test-QueuedDeactivationRaces {
  $firstOil = New-ReminderFixture 205 $true
  $secondOil = New-ReminderFixture 206 $true
  $schedule = $secondOil.Schedule
  $contact = '01600000-0000-4000-a000-000000000034'
  Invoke-FixtureSql "INSERT INTO djm.customers(id,name) VALUES('$contact','Lock audit queued contact');"
  [void](Invoke-CheckedRace 'queued customer deactivation cannot strand a held schedule row' `
    (New-OilSql $firstOil (New-Guid).Guid 'RESET ROLE;') (New-OilSql $secondOil (New-Guid).Guid) `
    "$staffRole SELECT public.djm_record_oil_followup('$schedule',1,'no_response'); COMMIT;" `
    -Middle "$ownerRole SELECT public.djm_deactivate_customer('$contact',1,'Cek antrean kontak'); COMMIT;" `
    -ExpectedSecondError 'P0001: Reminder sudah diperbarui')
  Assert-Fixture 'queued customer deactivation and oil changes committed' "EXISTS (
      SELECT FROM djm.customers WHERE id='$contact' AND NOT is_active
    ) AND (SELECT count(*) FROM djm.maintenance_schedules WHERE id IN ('$($firstOil.Schedule)','$schedule')
      AND version=2 AND last_actual_date=DATE '$actualDate')=2
      AND NOT EXISTS (SELECT FROM djm.maintenance_reminder_logs WHERE schedule_id='$schedule')"

  $fixture = New-ReminderFixture 207 $false
  $vehicle = $fixture.Vehicle
  $schedule = $fixture.Schedule
  [void](Invoke-CheckedRace 'queued vehicle deactivation cannot strand an active reminder write' `
    "SELECT id FROM djm.maintenance_schedules WHERE id='$schedule' FOR UPDATE;" `
    "UPDATE djm.maintenance_schedules SET reminder_enabled=true WHERE id='$schedule'; COMMIT;" `
    "$ownerRole SELECT public.djm_deactivate_vehicle('$vehicle',1,'Cek antrean kendaraan'); COMMIT;" `
    -Middle (New-OilSql $fixture (New-Guid).Guid) -ExpectedSecondError '23514: Selesaikan PKB')
  Assert-Fixture 'queued vehicle deactivation rejected after reminder and oil commit' "EXISTS (
      SELECT FROM djm.maintenance_schedules s JOIN djm.vehicles v ON v.id=s.vehicle_id
      WHERE s.id='$schedule' AND s.reminder_enabled AND s.last_actual_date=DATE '$actualDate' AND v.is_active
    ) AND NOT EXISTS (SELECT FROM djm.audit_logs WHERE entity_id='$vehicle' AND action='vehicle_deactivated')"
  Write-Output '013 three-session lock queues passed for customer and vehicle deactivation.'
}

try {
  & "$PgBin/initdb.exe" -D $data -U postgres --auth=trust --locale=C -E UTF8 | Out-Null
  if ($LASTEXITCODE) { throw 'initdb failed.' }
  & "$PgBin/pg_ctl.exe" -D $data -l $log -o "-h ::1 -p $port" -w start
  if ($LASTEXITCODE) { throw 'Could not start disposable PostgreSQL.' }
  $started = $true
  $version = Invoke-FixtureSql "SELECT current_setting('server_version_num');"
  if ([int]$version -lt 170000 -or [int]$version -ge 180000) { throw 'PostgreSQL 17 is required.' }
  Invoke-FixtureSql "SHOW server_version;"
  Invoke-FixtureSql @'
CREATE ROLE anon NOLOGIN;
CREATE ROLE authenticated NOLOGIN;
CREATE SCHEMA auth;
CREATE TABLE auth.users(id uuid PRIMARY KEY);
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE
AS $$ SELECT nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
'@
  $baseline = Get-ChildItem supabase/migrations -File | Where-Object Name -Match '^202611(19000[1-4]|2100(08|09|10)|22001[12])00_' | Sort-Object Name
  if (@($baseline).Count -ne 9) { throw 'Unexpected fixture migration baseline.' }
  foreach ($file in $baseline) {
    & $psql @connection -f $file.FullName
    if ($LASTEXITCODE) { throw 'Could not load an official baseline migration.' }
  }
  Invoke-FixtureSql "INSERT INTO auth.users(id) VALUES('$actor'),('$owner');
    INSERT INTO djm.staff_profiles(user_id,full_name,role) VALUES('$actor','Lock audit admin','admin'),('$owner','Lock audit owner','owner');
    INSERT INTO djm.customers(id,name) VALUES('$customer','Lock audit customer');"
  $original = New-ReminderFixture 0 $true
  Test-OriginalOrder '012' $original
  & $psql @connection -f (Resolve-Path 'supabase/migrations/20261122001300_013_vehicle_management_revision.sql').Path
  if ($LASTEXITCODE) { throw 'Could not load migration 013.' }
  Test-OriginalOrder '013' $original
  foreach ($useFollowup in @($false, $true)) {
    $times = foreach ($iteration in 1..$Repetitions) { Test-OilRace $iteration $useFollowup }
    $label = if ($useFollowup) { 'oil vs follow-up RPC' } else { 'oil vs schedule update' }
    $maxWait = ($times | Measure-Object -Maximum).Maximum
    Write-Output "013 ${label}: $Repetitions races committed both sessions and passed state checks, max ${maxWait}ms."
  }
  Test-OilSerialization
  Test-DeactivationRaces
  Test-QueuedDeactivationRaces
} finally {
  if ($started) { & "$PgBin/pg_ctl.exe" -D $data -m fast -w stop }
  $resolved = (Resolve-Path -LiteralPath $root).Path
  if ((Split-Path -Parent $resolved) -eq $cache -and (Split-Path -Leaf $resolved) -match '^djm-013-lock-audit-[a-f0-9]{32}$') {
    Remove-Item -LiteralPath $resolved -Recurse -Force
  }
}
