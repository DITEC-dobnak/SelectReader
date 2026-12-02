# Setup sets the working directory to the installation being upgraded.
$ErrorActionPreference = 'Stop'
$root = (Get-Location).Path
$launcher = Join-Path $root 'SelectReader.exe'
$node = Join-Path $root 'runtime\node.exe'
$session = (Get-Process -Id $PID).SessionId
function Get-ReaderProcesses {
    Get-CimInstance Win32_Process -Filter "SessionId=$session AND (Name='SelectReader.exe' OR Name='node.exe')" |
        Where-Object { $_.ExecutablePath -eq $launcher -or $_.ExecutablePath -eq $node }
}

function Request-ReaderStop {
    $origin = 'http://127.0.0.1:4317'
    $client = New-Object -ComObject WinHttp.WinHttpRequest.5.1
    $client.SetProxy(1) # Direct connection; never send the stop request through a proxy.
    $client.SetTimeouts(3000, 3000, 3000, 3000)
    $client.Open('GET', "$origin/api/health", $false)
    $client.Option(6) = $false # Do not follow redirects.
    $client.Send()
    $health = $client.ResponseText | ConvertFrom-Json
    if ($client.Status -ne 200 -or $health.app -ne 'select-architect-reader' -or $health.version -ne 2) {
        throw 'Unexpected Reader health response.'
    }
    $client.Open('POST', "$origin/api/reader/stop", $false)
    $client.Option(6) = $false
    $client.SetRequestHeader('Origin', $origin)
    $client.SetRequestHeader('Content-Type', 'application/json')
    $client.Send('{}')
    return $client.Status
}

try {
    if (!(Test-Path -LiteralPath (Join-Path $root 'SelectReader.install.ini') -PathType Leaf)) {
        throw 'Not an installed Reader directory.'
    }
    $targets = @(Get-ReaderProcesses)
    if (!$targets.Count) { exit 0 }
    $listener = Get-NetTCPConnection -LocalAddress 127.0.0.1 -LocalPort 4317 -State Listen -ErrorAction SilentlyContinue
    if ($listener -and ($targets | Where-Object { $_.ExecutablePath -eq $node -and $_.ProcessId -eq $listener.OwningProcess })) {
        try {
            $status = Request-ReaderStop
            if ($status -eq 202) {
                $wait = [Diagnostics.Stopwatch]::StartNew()
                while ($wait.Elapsed.TotalSeconds -lt 5) {
                    if (!(Get-ReaderProcesses)) { exit 0 }
                    Start-Sleep -Milliseconds 200
                }
            } else { Write-Warning "Reader shutdown returned HTTP $status; forcing shutdown." }
        } catch { Write-Warning "Reader shutdown request failed: $_" }
    }
    # Stop the launcher first so it cannot start another worker during cleanup.
    foreach ($path in $launcher, $node) {
        foreach ($target in (Get-ReaderProcesses | Where-Object ExecutablePath -eq $path)) {
            $process = Get-Process -Id $target.ProcessId -ErrorAction SilentlyContinue
            if (!$process) { continue }
            try {
                $null = $process.Handle
                $current = Get-CimInstance Win32_Process -Filter "ProcessId=$($process.Id)"
                if ($process.HasExited -or $current.ExecutablePath -ne $path -or $current.SessionId -ne $session) { continue }
                Stop-Process -Id $process.Id -Force
                if (!$process.WaitForExit(5000)) { throw "PID $($process.Id) did not exit." }
            } finally { $process.Dispose() }
        }
    }
    if (Get-ReaderProcesses) { throw 'Reader processes still running.' }
} catch {
    [Console]::Error.WriteLine($_.Exception.Message)
    exit 1
}
exit 0
