# Setup sets the working directory to the installation being upgraded.
$ErrorActionPreference = 'Stop'
function Test-ReaderLock {
    $mutex = $null
    if (-not [Threading.Mutex]::TryOpenExisting('Local\SelectReader.Desktop', [ref]$mutex)) { return $false }
    $mutex.Dispose()
    return $true
}

try {
    if (!(Test-ReaderLock)) { exit 0 }
    $node = Join-Path (Get-Location).Path 'runtime\node.exe'
    $listener = Get-NetTCPConnection -LocalAddress 127.0.0.1 -LocalPort 4317 -State Listen
    $process = Get-CimInstance Win32_Process -Filter "ProcessId=$($listener.OwningProcess)"
    if ($process.ExecutablePath -ne $node -or $process.SessionId -ne (Get-Process -Id $PID).SessionId) {
        throw 'The listener is not the installed Reader in this session.'
    }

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
    if ($client.Status -eq 409) { exit 2 }
    if ($client.Status -ne 202) { throw "Shutdown returned HTTP $($client.Status)." }

    $wait = [Diagnostics.Stopwatch]::StartNew()
    while (Test-ReaderLock) {
        if ($wait.Elapsed.TotalSeconds -ge 15) { throw 'Timed out waiting for Reader to exit.' }
        Start-Sleep -Milliseconds 200
    }
} catch {
    if (!(Test-ReaderLock)) { exit 0 } # Reader may have exited during the checks.
    [Console]::Error.WriteLine($_.Exception.Message)
    exit 1
}
exit 0
