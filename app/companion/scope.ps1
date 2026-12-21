# Windows UI Automation. Keep runtime IDs and live references in this process.
using namespace System.Windows.Automation
param([int]$OwnerId)
$ErrorActionPreference = 'Stop'
[Console]::InputEncoding = [Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes

function Send-Result($Value) {
    [Console]::WriteLine((ConvertTo-Json -InputObject $Value -Depth 5 -Compress))
}

function Get-WindowList {
    $root = [AutomationElement]::RootElement
    $items = $root.FindAll([TreeScope]::Children,[Condition]::TrueCondition)
    foreach ($win in $items) {
        try {
            $info = $win.Current
            if ($info.ProcessId -eq $OwnerId -or !$info.Name -or $info.IsOffscreen -or
                $info.ControlType -ne [ControlType]::Window -or $info.Name.Length -gt 360) { continue }
            $proc = Get-Process -Id $info.ProcessId
            $label = "$($proc.ProcessName) ($($proc.Id)) - $($info.Name)"
            $identity = "$($proc.StartTime.Ticks)/$($info.NativeWindowHandle)/$($win.GetRuntimeId() -join '.')"
            @{ Node=$win; Label=$label; Identity=$identity; Process=$proc.Id }
        } catch { continue }
    }
}

function Get-ScopedControls($Target) {
    $fresh = @(Get-WindowList | Where-Object {
        $_.Identity -ceq $Target.Identity -and $_.Label -ceq $Target.Label -and $_.Process -eq $Target.Process
    })
    if ($fresh.Count -ne 1) { throw 'stale' }
    $queue = [Collections.Queue]::new()
    $queue.Enqueue($Target.Node)
    $walker = [TreeWalker]::ControlViewWalker
    $found = 0
    for ($seen = 0; $queue.Count -and $seen -lt 900 -and $found -lt 120; $seen++) {
        $node = $queue.Dequeue()
        $info = $node.Current
        if ($info.IsPassword -or $info.ProcessId -ne $Target.Process -or $info.IsOffscreen -or !$info.IsEnabled) { continue }
        if ($seen -gt 0 -and $info.ControlType -eq [ControlType]::Window) { continue }
        $child = $walker.GetFirstChild($node)
        for ($i = 0; $null -ne $child -and $i -lt 128; $i++) {
            $queue.Enqueue($child)
            $child = $walker.GetNextSibling($child)
        }
        if (!$info.Name -or $info.Name.Length -gt 256) { continue }
        $pattern = $null
        $value = ''
        if ($info.ControlType -eq [ControlType]::Edit -and $node.TryGetCurrentPattern([ValuePattern]::Pattern,[ref]$pattern)) {
            if ($pattern.Current.IsReadOnly) { continue }
            $value = $pattern.Current.Value
            if ($value.Length -gt 4096) { continue }
            $action = 'replace'
        } elseif ($node.TryGetCurrentPattern([TogglePattern]::Pattern,[ref]$pattern)) {
            $action = 'toggle'
            $value = $pattern.Current.ToggleState.ToString()
        } elseif ($node.TryGetCurrentPattern([InvokePattern]::Pattern,[ref]$pattern)) {
            $action = 'press'
        } else { continue }
        $found++
        @{ Label=$info.Name; Identity=($node.GetRuntimeId() -join '.'); Action=$action; Value=$value; Pattern=$pattern }
    }
}

try {
    while ($null -ne ($line = [Console]::ReadLine())) {
        $request = ConvertFrom-Json -InputObject $line
        $index = [int]$request.index
        if ($request.op -eq 'list') {
            $windows = @(Get-WindowList | Select-Object -First 120)
            Send-Result @{ windows=@($windows | ForEach-Object { @{ label=$_.Label } }) }
        } elseif ($request.op -eq 'select') {
            $target = $windows[$index]
            $rows = @(Get-ScopedControls $target)
            Send-Result @{ controls=@($rows | ForEach-Object { @{ label=$_.Label; action=$_.Action } }) }
        } elseif ($request.op -eq 'apply') {
            $fresh = @(Get-ScopedControls $target)
            if ($fresh.Count -ne $rows.Count) { throw 'stale' }
            for ($i = 0; $i -lt $rows.Count; $i++) {
                foreach ($field in 'Identity','Label','Action','Value') {
                    if (![string]::Equals($rows[$i][$field],$fresh[$i][$field],[StringComparison]::Ordinal)) { throw 'stale' }
                }
            }
            $item = $fresh[$index]
            $pattern = $item.Pattern
            if ([DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds() -ge $request.expires) { throw 'stale' }
            $verified = $false
            try {
                switch ($item.Action) {
                    'press' { $pattern.Invoke() }
                    'toggle' { $pattern.Toggle() }
                    'replace' { $pattern.SetValue($request.text) }
                }
                for ($n = 0; $n -lt 6 -and $item.Action -ne 'press'; $n++) {
                    Start-Sleep -Milliseconds 50
                    if ($item.Action -eq 'toggle') { $verified = $pattern.Current.ToggleState.ToString() -ne $item.Value }
                    else { $verified = [string]::Equals($pattern.Current.Value,$request.text,[StringComparison]::Ordinal) }
                    if ($verified) { break }
                }
            } catch { $verified = $false }
            Send-Result @{ verified=$verified }
            break
        }
    }
} catch { Send-Result @{ error='stale' } }
