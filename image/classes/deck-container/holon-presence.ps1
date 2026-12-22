# holon-presence.ps1 - "Holon is working" on a Windows screen.
#
# Started by holon-presence.cjs while PRE operates this desktop. It draws a
# thin border on every screen and a small badge at the top of the main one,
# and reads one file to know what to show:
#
#   {"state":"working","at":<ms>}   the border and HOLON . WORKING
#   {"state":"done","at":<ms>}      HOLON . DONE for a moment, Holon's window is
#                                   brought to the front, and this leaves
#   anything else, or a "working" that is ten seconds old: this leaves
#
# The windows never take the keyboard and let every click through to what is
# under them: the agent's own clicks land where it aimed. They are left out of
# screen captures (Windows 10 2004 and later), so the model does not see them.
#
#   -File <path>     the file to read
#   -NoReturn        do not bring Holon's window forward when the turn is done
#   -SelfTest        draw it, say as JSON what was drawn, and leave (tests)
#
# Windows PowerShell 5.1 compatible, ASCII only.

param(
    [string]$File = '',
    [switch]$NoReturn,
    [switch]$SelfTest
)

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
Add-Type -ReferencedAssemblies System.Windows.Forms, System.Drawing -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
using System.Windows.Forms;

// A window that is shown without being given the keyboard, and that the mouse
// passes through: WS_EX_TRANSPARENT, WS_EX_TOOLWINDOW, WS_EX_NOACTIVATE, WS_EX_TOPMOST.
public class HolonStrip : Form {
    protected override bool ShowWithoutActivation { get { return true; } }
    protected override CreateParams CreateParams {
        get {
            CreateParams p = base.CreateParams;
            p.ExStyle |= 0x20 | 0x80 | 0x08000000 | 0x8;
            return p;
        }
    }
}
public static class HolonNative {
    [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
    [DllImport("user32.dll")] public static extern bool SetWindowDisplayAffinity(IntPtr h, uint affinity);
    [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr h);
    [DllImport("user32.dll")] static extern bool ShowWindowAsync(IntPtr h, int cmd);
    [DllImport("user32.dll")] static extern bool IsIconic(IntPtr h);
    [DllImport("user32.dll")] static extern void keybd_event(byte vk, byte scan, uint flags, UIntPtr extra);
    [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, IntPtr pid);
    [DllImport("user32.dll")] static extern bool AttachThreadInput(uint from, uint to, bool attach);
    [DllImport("user32.dll")] static extern bool BringWindowToTop(IntPtr h);
    [DllImport("kernel32.dll")] static extern uint GetCurrentThreadId();
    // Windows lets a program in the background bring a window to the front
    // only under conditions. Three ways, each tried only if the one before
    // did not put the window in front.
    public static bool Raise(IntPtr h) {
        if (IsIconic(h)) ShowWindowAsync(h, 9);
        SetForegroundWindow(h);
        if (GetForegroundWindow() == h) return true;
        // After input from this process: a tap of Alt.
        keybd_event(0x12, 0, 0, UIntPtr.Zero);
        keybd_event(0x12, 0, 2, UIntPtr.Zero);
        SetForegroundWindow(h);
        if (GetForegroundWindow() == h) return true;
        // As part of the foreground window's own input queue.
        uint front = GetWindowThreadProcessId(GetForegroundWindow(), IntPtr.Zero), me = GetCurrentThreadId();
        if (front != 0 && front != me) {
            AttachThreadInput(me, front, true);
            BringWindowToTop(h);
            SetForegroundWindow(h);
            AttachThreadInput(me, front, false);
        }
        return GetForegroundWindow() == h;
    }
}
'@

[void][HolonNative]::SetProcessDPIAware()
$working = [System.Drawing.ColorTranslator]::FromHtml('#b48cff')   # the deck's colour for acting
$finished = [System.Drawing.ColorTranslator]::FromHtml('#5dff9e')
$ground = [System.Drawing.ColorTranslator]::FromHtml('#12141f')
$dot = [string][char]0x00B7
$scale = 1.0
try { $g = [System.Drawing.Graphics]::FromHwnd([IntPtr]::Zero); $scale = $g.DpiX / 96.0; $g.Dispose() } catch { }
$edge = [Math]::Max(3, [int][Math]::Round(4 * $scale))

$script:Strips = @()
$script:Hidden = 0
function New-Strip {
    param([int]$X, [int]$Y, [int]$W, [int]$H)
    $f = New-Object HolonStrip
    $f.FormBorderStyle = 'None'
    $f.StartPosition = 'Manual'
    $f.ShowInTaskbar = $false
    $f.TopMost = $true
    $f.AutoScaleMode = 'None'
    $f.BackColor = $working
    $f.Opacity = 0.9
    $f.Bounds = New-Object System.Drawing.Rectangle($X, $Y, $W, $H)
    $f.Show()
    # 0x11: WDA_EXCLUDEFROMCAPTURE. An older Windows refuses it, and the strip is then in captures.
    if ([HolonNative]::SetWindowDisplayAffinity($f.Handle, 0x11)) { $script:Hidden++ }
    $script:Strips += $f
    return $f
}

foreach ($screen in [System.Windows.Forms.Screen]::AllScreens) {
    $b = $screen.Bounds
    [void](New-Strip $b.Left $b.Top $b.Width $edge)
    [void](New-Strip $b.Left ($b.Bottom - $edge) $b.Width $edge)
    [void](New-Strip $b.Left $b.Top $edge $b.Height)
    [void](New-Strip ($b.Right - $edge) $b.Top $edge $b.Height)
}
$main = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
$badgeW = [int](230 * $scale); $badgeH = [int](28 * $scale)
$badge = New-Strip ([int]($main.Left + ($main.Width - $badgeW) / 2)) ($main.Top + $edge) $badgeW $badgeH
$badge.BackColor = $ground
$badge.Opacity = 0.94
$label = New-Object System.Windows.Forms.Label
$label.Dock = 'Fill'
$label.TextAlign = 'MiddleCenter'
$label.Font = New-Object System.Drawing.Font('Segoe UI Semibold', 9)
$label.ForeColor = $working
$label.BackColor = $ground
$label.Text = "HOLON  $dot  WORKING"
$badge.Controls.Add($label)

function Close-All { foreach ($f in $script:Strips) { try { $f.Close() } catch { } }; [System.Windows.Forms.Application]::Exit() }

if ($SelfTest) {
    [System.Windows.Forms.Application]::DoEvents()
    $visible = @($script:Strips | Where-Object { $_.Visible }).Count
    $out = '{"windows": ' + $script:Strips.Count + ', "visible": ' + $visible + ', "screens": ' + [System.Windows.Forms.Screen]::AllScreens.Count +
        ', "hidden_from_capture": ' + $script:Hidden + ', "took_focus": ' + "$([System.Windows.Forms.Form]::ActiveForm -ne $null)".ToLower() +
        ', "text": "' + $label.Text.Replace($dot, '.') + '"}'
    foreach ($f in $script:Strips) { $f.Close() }
    Write-Output $out
    exit 0
}

if (-not $File) { Close-All; exit 2 }

# Holon's window: the browser that was started with the deck's own profile.
function Show-Holon {
    try {
        $deck = Join-Path $env:LOCALAPPDATA 'Holon\browser'
        $found = Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -and $_.CommandLine.Contains('--user-data-dir=') -and $_.CommandLine.Contains($deck) -and -not $_.CommandLine.Contains('--type=') }
        foreach ($p in @($found)) {
            $proc = Get-Process -Id $p.ProcessId -ErrorAction SilentlyContinue
            if ($proc -and $proc.MainWindowHandle -ne [IntPtr]::Zero) { return [HolonNative]::Raise($proc.MainWindowHandle) }
        }
    } catch { }
    return $false
}

if ($File -eq '--raise') {       # only the way back, and whether it worked (tests, and by hand)
    foreach ($f in $script:Strips) { $f.Close() }
    if (Show-Holon) { Write-Output 'raised'; exit 0 }
    Write-Output 'not raised'; exit 1
}

$script:DoneAt = $null
$script:Tick = 0
$timer = New-Object System.Windows.Forms.Timer
$timer.Interval = 250
$timer.Add_Tick({
    $script:Tick++
    $state = ''; $at = 0
    try {
        $read = [System.IO.File]::ReadAllText($File) | ConvertFrom-Json
        $state = "$($read.state)"; $at = [double]$read.at
    } catch { return }          # caught between two writes: look again next time
    $now = [double][DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
    if ($state -eq 'working' -and ($now - $at) -lt 10000) {
        if ($script:DoneAt) {   # another turn began while this was saying goodbye
            $script:DoneAt = $null
            foreach ($f in $script:Strips) { if ($f -ne $badge) { $f.BackColor = $working } }
            $label.ForeColor = $working; $label.Text = "HOLON  $dot  WORKING"
        }
        # A slow breath, so that it reads as something going on.
        $o = 0.72 + 0.2 * [Math]::Abs([Math]::Sin($script:Tick / 6.0))
        foreach ($f in $script:Strips) { if ($f -ne $badge) { $f.Opacity = $o } }
        return
    }
    if ($state -eq 'done') {
        if (-not $script:DoneAt) {
            $script:DoneAt = $now
            foreach ($f in $script:Strips) { if ($f -ne $badge) { $f.BackColor = $finished; $f.Opacity = 0.9 } }
            $label.ForeColor = $finished; $label.Text = "HOLON  $dot  DONE"
            if (-not $NoReturn) { [void](Show-Holon) }
        } elseif (($now - $script:DoneAt) -gt 2500) { $timer.Stop(); Close-All }
        return
    }
    $timer.Stop(); Close-All
})
$timer.Start()
[System.Windows.Forms.Application]::Run()
exit 0
