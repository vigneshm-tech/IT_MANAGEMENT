<#
.SYNOPSIS
    TaskTornado server agent — one per Windows server, runs as a service.

.DESCRIPTION
    Collects the server's inventory, services, patches, IIS sites and recent
    system errors, and posts them to the TaskTornado portal at an interval the
    portal decides.

    Why a service and not a scheduled task: the interval is an instruction, not
    a local setting. Each check-in receives the next sleep from the portal, so a
    change made in Servers → Agents reaches this box on its next run — no
    redeployment, no GPO change, no editing a file on the server.

    Nothing is stored in plaintext. The API key is written with DPAPI at machine
    scope, so it is readable by this machine's services and by nobody else, and
    a copy of agent.json on a share is useless.

.EXAMPLE
    # Install on one server (elevated PowerShell):
    .\TaskTornadoAgent.ps1 -Install -Portal 'https://tasktornado.vercel.app' -Key 'ttk_xxx'

.EXAMPLE
    # Trial run in the console, one collection, nothing installed:
    .\TaskTornadoAgent.ps1 -Portal 'https://tasktornado.vercel.app' -Key 'ttk_xxx' -RunOnce

.EXAMPLE
    .\TaskTornadoAgent.ps1 -Status
    .\TaskTornadoAgent.ps1 -Uninstall
#>
[CmdletBinding()]
param(
    [string]$Portal,
    [string]$Key,
    [int]$IntervalSeconds = 900,
    [string]$InstallDir = "$env:ProgramData\TaskTornado",
    [switch]$Install,
    [switch]$Uninstall,
    [switch]$Service,
    [switch]$RunOnce,
    [switch]$Status
)

$ErrorActionPreference = 'Stop'
$AgentVersion = '1.0.0'
$SchemaVersion = 1
$ServiceName = 'TaskTornadoAgent'
$ConfigPath = Join-Path $InstallDir 'agent.json'
$QueueDir = Join-Path $InstallDir 'queue'
$LogDir = Join-Path $InstallDir 'logs'
$StopFlag = Join-Path $InstallDir 'stop.flag'
$ScriptPath = Join-Path $InstallDir 'TaskTornadoAgent.ps1'

# ---------------------------------------------------------------- helpers ----

function Write-Log {
    param([string]$Message, [ValidateSet('INFO', 'WARN', 'ERROR')][string]$Level = 'INFO')

    $line = '{0} [{1}] {2}' -f (Get-Date).ToString('yyyy-MM-dd HH:mm:ss'), $Level, $Message
    if ($Service -or $Install) {
        try {
            if (-not (Test-Path -LiteralPath $LogDir)) {
                New-Item -ItemType Directory -Force -Path $LogDir | Out-Null
            }
            $file = Join-Path $LogDir ('agent-{0}.log' -f (Get-Date).ToString('yyyyMMdd'))
            Add-Content -LiteralPath $file -Value $line -Encoding UTF8

            # Keep a week of logs; a service that logs forever fills a disk.
            Get-ChildItem -LiteralPath $LogDir -Filter 'agent-*.log' |
                Sort-Object LastWriteTime -Descending |
                Select-Object -Skip 7 |
                Remove-Item -Force -ErrorAction SilentlyContinue
        }
        catch {
            # Logging must never be the reason the agent stops.
        }
    }
    if (-not $Service) {
        if ($Level -eq 'ERROR') { Write-Host $line -ForegroundColor Red }
        elseif ($Level -eq 'WARN') { Write-Host $line -ForegroundColor Yellow }
        else { Write-Host $line }
    }
}

function Test-Administrator {
    $identity = [Security.Principal.WindowsIdentity]::GetCurrent()
    $principal = New-Object Security.Principal.WindowsPrincipal($identity)
    return $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
}

function Protect-Value {
    param([string]$Plain)
    Add-Type -AssemblyName System.Security
    $bytes = [Text.Encoding]::UTF8.GetBytes($Plain)
    $protected = [Security.Cryptography.ProtectedData]::Protect(
        $bytes, $null, [Security.Cryptography.DataProtectionScope]::LocalMachine)
    return [Convert]::ToBase64String($protected)
}

function Unprotect-Value {
    param([string]$Protected)
    Add-Type -AssemblyName System.Security
    $bytes = [Convert]::FromBase64String($Protected)
    $plain = [Security.Cryptography.ProtectedData]::Unprotect(
        $bytes, $null, [Security.Cryptography.DataProtectionScope]::LocalMachine)
    return [Text.Encoding]::UTF8.GetString($plain)
}

function Save-Config {
    param([string]$PortalUrl, [string]$ApiKey, [int]$Seconds)

    if (-not (Test-Path -LiteralPath $InstallDir)) {
        New-Item -ItemType Directory -Force -Path $InstallDir | Out-Null
    }
    $config = [ordered]@{
        portalUrl = $PortalUrl.TrimEnd('/')
        key       = (Protect-Value -Plain $ApiKey)
        interval  = $Seconds
        installedAt = (Get-Date).ToUniversalTime().ToString('o')
    }
    $config | ConvertTo-Json | Set-Content -LiteralPath $ConfigPath -Encoding UTF8

    # Only SYSTEM and Administrators may read the key.
    try {
        $acl = Get-Acl -LiteralPath $ConfigPath
        $acl.SetAccessRuleProtection($true, $false)
        foreach ($rule in @($acl.Access)) { $acl.RemoveAccessRule($rule) | Out-Null }
        $acl.AddAccessRule((New-Object Security.AccessControl.FileSystemAccessRule(
            'SYSTEM', 'FullControl', 'Allow')))
        $acl.AddAccessRule((New-Object Security.AccessControl.FileSystemAccessRule(
            'BUILTIN\Administrators', 'FullControl', 'Allow')))
        Set-Acl -LiteralPath $ConfigPath -AclObject $acl
    }
    catch {
        Write-Log "Could not tighten permissions on agent.json: $($_.Exception.Message)" 'WARN'
    }
}

function Read-Config {
    if (-not (Test-Path -LiteralPath $ConfigPath)) { return $null }
    $raw = Get-Content -LiteralPath $ConfigPath -Raw | ConvertFrom-Json
    return [pscustomobject]@{
        portalUrl = $raw.portalUrl
        key       = (Unprotect-Value -Protected $raw.key)
        interval  = [int]$raw.interval
    }
}

function Get-MachineKey {
    # Hostname plus the DNS domain, lowercased: a reinstall re-attaches to the
    # row the portal already has instead of inventing a second server.
    $hostName = $env:COMPUTERNAME
    $domain = $env:USERDNSDOMAIN
    if (-not $domain) {
        try { $domain = (Get-CimInstance Win32_ComputerSystem).Domain } catch { $domain = $null }
    }
    if (-not $domain -or $domain -eq 'WORKGROUP') { return $hostName.ToLowerInvariant() }
    return ('{0}.{1}' -f $hostName.ToLowerInvariant(), $domain.ToLowerInvariant())
}

# ------------------------------------------------------------- collections ---

function Get-InventoryPart {
    $os = Get-CimInstance -ClassName Win32_OperatingSystem
    $cs = Get-CimInstance -ClassName Win32_ComputerSystem
    $cpu = Get-CimInstance -ClassName Win32_Processor | Select-Object -First 1

    $disks = @()
    try {
        $disks = Get-CimInstance -ClassName Win32_LogicalDisk -Filter 'DriveType=3' |
            ForEach-Object {
                [pscustomobject]@{
                    drive       = $_.DeviceID
                    label       = $_.VolumeName
                    sizeGb      = [math]::Round($_.Size / 1GB, 1)
                    freeGb      = [math]::Round($_.FreeSpace / 1GB, 1)
                    freePercent = if ($_.Size) { [math]::Round(100 * $_.FreeSpace / $_.Size, 1) } else { $null }
                }
            }
    }
    catch { }

    $ips = @()
    try {
        $ips = Get-NetIPAddress -AddressFamily IPv4 -ErrorAction Stop |
            Where-Object { $_.IPAddress -ne '127.0.0.1' } |
            Select-Object -ExpandProperty IPAddress
    }
    catch { }

    $uptimeHours = $null
    if ($os.LastBootUpTime) {
        $uptimeHours = [math]::Round(((Get-Date) - $os.LastBootUpTime).TotalHours, 1)
    }

    return [pscustomobject]@{
        hostname      = $env:COMPUTERNAME
        domain        = $cs.Domain
        platform      = 'windows'
        # AMD64 / ARM64 as the running process sees it, so an ARM box on an
        # x64-emulated PowerShell is still reported honestly.
        arch          = $(if ($env:PROCESSOR_ARCHITEW6432) { $env:PROCESSOR_ARCHITEW6432 } else { $env:PROCESSOR_ARCHITECTURE })
        osName        = $os.Caption
        osVersion     = $os.Version
        osBuild       = $os.BuildNumber
        lastBoot      = if ($os.LastBootUpTime) { $os.LastBootUpTime.ToUniversalTime().ToString('o') } else { $null }
        uptimeHours   = $uptimeHours
        manufacturer  = $cs.Manufacturer
        model         = $cs.Model
        cpuName       = $cpu.Name
        cpuCores      = $cpu.NumberOfCores
        memoryGb      = [math]::Round($cs.TotalPhysicalMemory / 1GB, 1)
        disks         = $disks
        ipAddresses   = $ips
        timeZone      = (Get-TimeZone).Id
    }
}

function Get-ServicesPart {
    $running = @()
    $stoppedAutomatic = @()
    try {
        $all = Get-Service
        $running = @($all | Where-Object { $_.Status -eq 'Running' }).Count
        $stoppedAutomatic = @($all |
            Where-Object { $_.StartType -eq 'Automatic' -and $_.Status -ne 'Running' } |
            Select-Object -First 50 |
            ForEach-Object { [pscustomobject]@{ name = $_.Name; displayName = $_.DisplayName } })
    }
    catch { }
    return [pscustomobject]@{
        runningCount     = $running
        stoppedAutomatic = $stoppedAutomatic
    }
}

function Get-PatchesPart {
    $hotfixes = @()
    try {
        $hotfixes = Get-HotFix |
            Sort-Object -Property InstalledOn -Descending |
            Select-Object -First 25 |
            ForEach-Object {
                [pscustomobject]@{
                    id          = $_.HotFixID
                    description = $_.Description
                    installedOn = if ($_.InstalledOn) { $_.InstalledOn.ToString('yyyy-MM-dd') } else { $null }
                }
            }
    }
    catch { }
    return [pscustomobject]@{ recent = $hotfixes }
}

function Get-IisPart {
    $sites = @()
    $appPools = @()
    try {
        Import-Module WebAdministration -ErrorAction Stop
        $sites = @(Get-Website | ForEach-Object {
            [pscustomobject]@{
                name      = $_.Name
                state     = [string]$_.State
                bindings  = @($_.Bindings.Collection | ForEach-Object { $_.bindingInformation })
                appPool   = $_.applicationPool
                physicalPath = $_.PhysicalPath
            }
        })
        $appPools = @(Get-IISAppPool | ForEach-Object {
            [pscustomobject]@{ name = $_.Name; state = [string]$_.State }
        })
    }
    catch {
        # IIS is optional; a server without it is not an error.
    }
    return [pscustomobject]@{ sites = $sites; appPools = $appPools }
}

function Get-EventsPart {
    $errors = @()
    try {
        $errors = Get-WinEvent -FilterHashtable @{
            LogName   = 'System'
            Level     = 1, 2
            StartTime = (Get-Date).AddHours(-24)
        } -MaxEvents 25 -ErrorAction Stop | ForEach-Object {
            [pscustomobject]@{
                at       = $_.TimeCreated.ToUniversalTime().ToString('o')
                level    = $_.LevelDisplayName
                source   = $_.ProviderName
                id       = $_.Id
                message  = if ($_.Message) { $_.Message.Substring(0, [Math]::Min(400, $_.Message.Length)) } else { '' }
            }
        }
    }
    catch {
        # "No events were found" throws; an empty list is the right answer.
    }
    return [pscustomobject]@{ windowHours = 24; errors = $errors }
}

# ------------------------------------------------------------------ portal ---

function Invoke-CheckIn {
    param(
        [pscustomobject]$Config,
        [hashtable]$Body
    )

    $payload = $Body | ConvertTo-Json -Depth 10 -Compress
    $bytes = [Text.Encoding]::UTF8.GetBytes($payload)
    $headers = @{
        Authorization = "Bearer $($Config.key)"
        'User-Agent'  = "TaskTornadoAgent/$AgentVersion"
    }

    $response = Invoke-RestMethod -Uri ('{0}/api/v1/agents/checkin' -f $Config.portalUrl) `
        -Method Post -Headers $headers -Body $bytes -ContentType 'application/json' `
        -TimeoutSec 90 -UseBasicParsing

    return $response.data
}

function Send-Report {
    param([pscustomobject]$Config, [hashtable]$Body)

    try {
        return Invoke-CheckIn -Config $Config -Body $Body
    }
    catch {
        $status = $null
        if ($_.Exception.Response) { $status = [int]$_.Exception.Response.StatusCode }

        # A 400 means the portal will never accept this shape: retrying it
        # forever would fill the queue with the same refusal.
        if ($status -ge 400 -and $status -lt 500 -and $status -ne 429) {
            Write-Log "Report refused by the portal ($status): $($_.Exception.Message)" 'ERROR'
            return $null
        }

        # Everything else is worth retrying: queue it and answer null.
        try {
            if (-not (Test-Path -LiteralPath $QueueDir)) {
                New-Item -ItemType Directory -Force -Path $QueueDir | Out-Null
            }
            $name = Join-Path $QueueDir ('{0}.json' -f $Body.reportId)
            $Body | ConvertTo-Json -Depth 10 -Compress | Set-Content -LiteralPath $name -Encoding UTF8
            Write-Log "Portal unreachable; report queued as $(Split-Path -Leaf $name)" 'WARN'
        }
        catch {
            Write-Log "Portal unreachable and the report could not be queued: $($_.Exception.Message)" 'ERROR'
        }
        return $null
    }
}

function Send-Queued {
    param([pscustomobject]$Config)

    if (-not (Test-Path -LiteralPath $QueueDir)) { return }
    $files = Get-ChildItem -LiteralPath $QueueDir -Filter '*.json' | Sort-Object LastWriteTime | Select-Object -First 25
    foreach ($file in $files) {
        try {
            $body = Get-Content -LiteralPath $file.FullName -Raw | ConvertFrom-Json
            $hashtable = @{}
            foreach ($property in $body.PSObject.Properties) { $hashtable[$property.Name] = $property.Value }
            $null = Invoke-CheckIn -Config $Config -Body $hashtable
            Remove-Item -LiteralPath $file.FullName -Force
            Write-Log "Queued report $($file.Name) delivered"
        }
        catch {
            $status = $null
            if ($_.Exception.Response) { $status = [int]$_.Exception.Response.StatusCode }
            if ($status -ge 400 -and $status -lt 500 -and $status -ne 429) {
                Remove-Item -LiteralPath $file.FullName -Force -ErrorAction SilentlyContinue
                Write-Log "Queued report $($file.Name) refused ($status); dropped" 'ERROR'
            }
            else {
                Write-Log "Queued report $($file.Name) still undeliverable; will retry" 'WARN'
                break
            }
        }
    }
}

function New-ReportBody {
    param(
        [string[]]$Collect,
        [int]$IntervalSeconds = 900,
        [string]$Status = 'ok',
        [string]$ErrorMessage
    )

    $everything = (-not $Collect) -or (@($Collect).Count -eq 0)
    $wants = { param($name) $everything -or ($Collect -contains $name) }

    # Inventory always runs: it names the box and carries the summary the
    # Agents table draws, and it is the cheapest of the five.
    $inventory = Get-InventoryPart
    $services = $null
    $patches = $null
    $iis = $null
    $events = $null

    $payload = [ordered]@{ inventory = $inventory }
    if (& $wants 'services') { $services = Get-ServicesPart; $payload['services'] = $services }
    if (& $wants 'patches') { $patches = Get-PatchesPart; $payload['patches'] = $patches }
    if (& $wants 'iis') { $iis = Get-IisPart; $payload['iis'] = $iis }
    if (& $wants 'events') { $events = Get-EventsPart; $payload['events'] = $events }

    $summary = [ordered]@{
        hostname         = $inventory.hostname
        platform         = 'windows'
        arch             = $inventory.arch
        osName           = $inventory.osName
        osVersion        = $inventory.osVersion
        uptimeHours      = $inventory.uptimeHours
        servicesRunning  = if ($services) { $services.runningCount } else { $null }
        servicesStopped  = if ($services) { @($services.stoppedAutomatic).Count } else { $null }
        iisSites         = if ($iis) { @($iis.sites).Count } else { $null }
        iisSitesStopped  = if ($iis) { @($iis.sites | Where-Object { $_.state -ne 'Started' }).Count } else { $null }
        errorsLast24h    = if ($events) { @($events.errors).Count } else { $null }
        recentHotfixes   = if ($patches) { @($patches.recent).Count } else { $null }
        disksLow         = @($inventory.disks | Where-Object { $_.freePercent -ne $null -and $_.freePercent -lt 15 }).Count
    }

    $body = @{
        hostname        = $inventory.hostname
        domain          = $inventory.domain
        osName          = $inventory.osName
        osVersion       = $inventory.osVersion
        agentVersion    = $AgentVersion
        reportId        = [guid]::NewGuid().ToString()
        collectedAt     = (Get-Date).ToUniversalTime().ToString('o')
        schemaVersion   = $SchemaVersion
        status          = $Status
        intervalSeconds = $IntervalSeconds
        summary         = $summary
        payload         = $payload
    }
    if ($ErrorMessage) { $body['error'] = $ErrorMessage }
    return $body
}

# ----------------------------------------------------------------- service ---

function Get-ServiceState {
    $service = Get-Service -Name $ServiceName -ErrorAction SilentlyContinue
    if (-not $service) { return 'not installed' }
    return [string]$service.Status
}

function Install-Agent {
    param([string]$PortalUrl, [string]$ApiKey, [int]$Seconds)

    if (-not (Test-Administrator)) { throw 'Run this from an elevated PowerShell prompt.' }
    if (-not $PortalUrl -or $PortalUrl -notmatch '^https?://') { throw 'Pass -Portal with the portal URL, e.g. https://tasktornado.example.com' }
    if (-not $ApiKey -or $ApiKey -notmatch '^tt[a-z]?_[A-Za-z0-9_-]{8,}$') {
        throw 'Pass -Key with an API key that carries the "Report as a server agent" scope.'
    }

    if (-not (Test-Path -LiteralPath $InstallDir)) {
        New-Item -ItemType Directory -Force -Path $InstallDir | Out-Null
    }

    # Copy the running script into place, so the service does not depend on
    # wherever it happened to be unzipped.
    $target = Join-Path $InstallDir 'TaskTornadoAgent.ps1'
    if ($PSCommandPath -and $PSCommandPath -ne $target) {
        try { Copy-Item -LiteralPath $PSCommandPath -Destination $target -Force }
        catch { Write-Log "Could not copy the script into $InstallDir : $($_.Exception.Message)" 'WARN' }
    }

    Save-Config -PortalUrl $PortalUrl -ApiKey $ApiKey -Seconds $Seconds

    $binary = 'powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -WindowStyle Hidden -File "{0}" -Service' -f (Join-Path $InstallDir 'TaskTornadoAgent.ps1')
    $existing = Get-Service -Name $ServiceName -ErrorAction SilentlyContinue
    if ($existing) {
        Write-Log "Service $ServiceName already exists; updating it." 'WARN'
        Stop-Service -Name $ServiceName -Force -ErrorAction SilentlyContinue
        Start-Sleep -Seconds 2
        & sc.exe config $ServiceName binPath= $binary | Out-Null
    }
    else {
        New-Service -Name $ServiceName -BinaryPathName $binary `
            -DisplayName 'TaskTornado server agent' `
            -StartupType Automatic | Out-Null
        # `-Description` only exists from PowerShell 6; sc.exe works on both.
        & sc.exe description $ServiceName 'Reports this server to the TaskTornado portal at the interval the portal sets.' | Out-Null
    }

    # Restart twice on failure, then leave it alone until somebody looks.
    & sc.exe failure $ServiceName reset= 86400 actions= restart/60000/restart/300000/none/0 | Out-Null
    Start-Service -Name $ServiceName
    Start-Sleep -Seconds 3

    Write-Log "Installed as service $ServiceName (state: $(Get-ServiceState))."
    Write-Host ''
    Write-Host "Installed. Logs: $LogDir" -ForegroundColor Green
    Write-Host "Config: $ConfigPath (key protected with DPAPI)" -ForegroundColor Green
    Write-Host 'The first collection runs immediately; expect it in Servers -> Agents within a minute.' -ForegroundColor Green
}

function Uninstall-Agent {
    if (-not (Test-Administrator)) { throw 'Run this from an elevated PowerShell prompt.' }
    $service = Get-Service -Name $ServiceName -ErrorAction SilentlyContinue
    if ($service) {
        Stop-Service -Name $ServiceName -Force -ErrorAction SilentlyContinue
        Start-Sleep -Seconds 2
        & sc.exe delete $ServiceName | Out-Null
        Write-Log "Service $ServiceName removed."
    }
    Write-Host "The service is gone; $InstallDir was left in place (delete it to remove the key and logs)." -ForegroundColor Yellow
}

function Show-Status {
    $config = Read-Config
    if (-not $config) {
        Write-Host "Not configured: $ConfigPath does not exist." -ForegroundColor Yellow
        return
    }
    Write-Host "Portal     : $($config.portalUrl)"
    Write-Host "Machine key: $(Get-MachineKey)"
    Write-Host "Interval   : local default $($config.interval)s (the portal decides the real one)"
    Write-Host "Service    : $(Get-ServiceState)"
    Write-Host "Logs       : $LogDir"
    $queued = 0
    if (Test-Path -LiteralPath $QueueDir) {
        $queued = @(Get-ChildItem -LiteralPath $QueueDir -Filter '*.json').Count
    }
    Write-Host "Queued     : $queued report(s) waiting for the portal"

    try {
        $response = Invoke-CheckIn -Config $config -Body @{
            hostname = $env:COMPUTERNAME
            domain   = (Get-CimInstance Win32_ComputerSystem).Domain
            agentVersion = $AgentVersion
        }
        Write-Host ("Portal     : reachable — next run in {0}s, interval {1}s, enabled {2}" -f `
            $response.nextInSeconds, $response.agent.intervalSeconds, $response.agent.enabled) -ForegroundColor Green
    }
    catch {
        Write-Host "Portal     : unreachable — $($_.Exception.Message)" -ForegroundColor Red
    }
}

# -------------------------------------------------------------------- main ---

function Read-State {
    $path = Join-Path $InstallDir 'state.json'
    if (-not (Test-Path -LiteralPath $path)) { return $null }
    try { return Get-Content -LiteralPath $path -Raw | ConvertFrom-Json } catch { return $null }
}

function Save-State {
    param([string[]]$Collect, [int]$NextIn)
    $path = Join-Path $InstallDir 'state.json'
    $state = [ordered]@{
        collect   = $Collect
        nextIn    = $NextIn
        updatedAt = (Get-Date).ToUniversalTime().ToString('o')
    }
    $state | ConvertTo-Json | Set-Content -LiteralPath $path -Encoding UTF8
}

function Invoke-Cycle {
    param([pscustomobject]$Config)

    Send-Queued -Config $Config

    $state = Read-State
    # First contact has nothing to go on: collect everything and let the answer
    # narrow it. Afterwards the last answer says what to collect, so a steady
    # cycle is one request — collect, post, receive the next wait.
    $collect = @('inventory', 'services', 'patches', 'iis', 'events')
    if ($state -and $null -ne $state.collect) { $collect = @($state.collect) }

    if (@($collect).Count -eq 0) {
        # Switched off in the portal: a heartbeat costs almost nothing and lets
        # the box be switched back on without touching it.
        $hello = Send-Report -Config $Config -Body @{
            hostname     = $env:COMPUTERNAME
            domain       = (Get-CimInstance Win32_ComputerSystem).Domain
            osName       = (Get-CimInstance Win32_OperatingSystem).Caption
            agentVersion = $AgentVersion
        }
        if (-not $hello) { return $null }
        if (@($hello.collect).Count -gt 0) {
            $collect = @($hello.collect)
        }
        else {
            Save-State -Collect @() -NextIn ([int]$hello.nextInSeconds)
            return $hello
        }
    }

    try {
        $body = New-ReportBody -Collect $collect -IntervalSeconds ([int]$Config.interval)
        $response = Send-Report -Config $Config -Body $body
        if (-not $response) { return $null }

        $next = @($response.collect)
        Save-State -Collect $next -NextIn ([int]$response.nextInSeconds)
        Write-Log ("Collected and posted {0} (stored: {1})" -f $body.reportId, $response.received.stored)
        return $response
    }
    catch {
        Write-Log "Collection failed: $($_.Exception.Message)" 'ERROR'
        $failure = @{
            hostname      = $env:COMPUTERNAME
            domain        = (Get-CimInstance Win32_ComputerSystem).Domain
            agentVersion  = $AgentVersion
            reportId      = [guid]::NewGuid().ToString()
            collectedAt   = (Get-Date).ToUniversalTime().ToString('o')
            schemaVersion = $SchemaVersion
            status        = 'error'
            error         = $_.Exception.Message
            summary       = @{}
            payload       = @{}
        }
        $null = Send-Report -Config $Config -Body $failure
        return $null
    }
}

# -------------------------------------------------------------------- main ---

if ($Install) {
    Install-Agent -PortalUrl $Portal -ApiKey $Key -Seconds $IntervalSeconds
    return
}

if ($Uninstall) {
    Uninstall-Agent
    return
}

if ($Status) {
    Show-Status
    return
}

$config = Read-Config
if (-not $config) {
    if (-not $Portal -or -not $Key) {
        throw "Not configured. Pass -Portal and -Key (or run -Install)."
    }
    $config = [pscustomobject]@{
        portalUrl = $Portal.TrimEnd('/')
        key       = $Key
        interval  = $IntervalSeconds
    }
}

if ($RunOnce) {
    $response = Invoke-Cycle -Config $config
    if ($response) {
        Write-Log ("Next run in {0}s; interval {1}s; window {2}" -f `
            $response.nextInSeconds, $response.agent.intervalSeconds, ($response.agent.window | ConvertTo-Json -Compress))
    }
    else {
        Write-Log 'The portal did not answer; the report (if any) was queued.' 'WARN'
    }
    return
}

# Service/console loop. Sleeps in five-second slices so `sc stop` and a stop
# flag both take effect promptly instead of after a fifteen-minute nap.
Write-Log "Agent $AgentVersion starting (machine key $(Get-MachineKey))"
while ($true) {
    if (Test-Path -LiteralPath $StopFlag) {
        Remove-Item -LiteralPath $StopFlag -Force -ErrorAction SilentlyContinue
        Write-Log 'Stop flag seen; exiting.'
        break
    }

    $next = 900
    try {
        $response = Invoke-Cycle -Config $config
        if ($response -and $response.nextInSeconds) { $next = [int]$response.nextInSeconds }
    }
    catch {
        Write-Log "Cycle failed: $($_.Exception.Message)" 'ERROR'
        $next = 300
    }

    # A little jitter keeps a fleet installed from one image from arriving in
    # the same second; it is never allowed to shorten the wait below a minute.
    $jitter = Get-Random -Minimum 0 -Maximum 30
    $wait = [Math]::Max(60, $next) + $jitter
    Write-Log "Next check-in in $wait seconds"

    $slept = 0
    while ($slept -lt $wait) {
        if (Test-Path -LiteralPath $StopFlag) { break }
        Start-Sleep -Seconds 5
        $slept += 5
    }
}

Write-Log 'Agent stopped.'
