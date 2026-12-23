# icon.ps1 - the deck's Start menu icon, run for real on a Windows machine.
#
#   powershell -NoProfile -ExecutionPolicy Bypass -File tests\windows\icon.ps1
#
# What it does, on the machine it runs on (meant for a throwaway one, such as
# a GitHub Actions Windows runner - it writes to the real Start menu, Desktop
# and %LOCALAPPDATA%\Holon, and takes all of it away again):
#
#   1. starts the deck's dashboard (ambient/server.py) with nothing behind it
#   2. runs app\windows\install-app.ps1, as `holon app` would from WSL
#   3. reads the two shortcuts back, has Windows load the icon they name,
#      asks Windows whether Holon is among the Start menu's apps, and
#      compares the picture Windows draws for each shortcut with the deck's
#   4. opens the Start menu shortcut, as a click does, and looks for the
#      deck's window and the picture the taskbar draws for it
#      (then, as before:)
#      deck's window; opens it again and expects no second window
#   5. asks a browser what the page calls the talk key on Windows
#   6. removes the icon again
#
# NOT COVERED: WSL. The deck here already answers, so the path that starts it
# through wsl.exe (and Docker Desktop) is not taken, and neither is the
# hand-over from a WSL shell to PowerShell that `holon app` makes.
#
# Windows PowerShell 5.1 compatible, ASCII only. Exit: the number of failed checks.

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$script:failed = 0
function Check {
    param([string]$Name, [bool]$Ok, $Detail = '')
    if ($Ok) { Write-Host ('  ok   ' + $Name) }
    else { $script:failed++; Write-Host ('  FAIL ' + $Name + '  -> ' + $Detail) }
}
function Note { param([string]$Text) Write-Host ('       ' + $Text) }
function Wait-For {
    param([scriptblock]$Test, [int]$Seconds = 30)
    $until = (Get-Date).AddSeconds($Seconds)
    while ((Get-Date) -lt $until) {
        $got = & $Test
        if ($got) { return $got }
        Start-Sleep -Milliseconds 500
    }
    return $null
}

$root = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
$port = 7750
$base = "http://127.0.0.1:$port"
$scratch = Join-Path ([System.IO.Path]::GetTempPath()) ('holon-icon-' + [Guid]::NewGuid().ToString('N').Substring(0, 8))

# Pictures for a person to look at, when HOLON_PICTURES names a folder for them
# (the workflow does, and keeps the folder). Nothing passes or fails on a picture.
# Only then are keys sent to the machine: Ctrl+Esc and the name, to see the Start menu.
$pictures = $env:HOLON_PICTURES
if ($pictures) { New-Item -ItemType Directory -Force -Path $pictures | Out-Null }
function Save-Look {
    param($Look, [string]$Name)
    if (-not $pictures -or $null -eq $Look) { return }
    try { [HolonIconCheck]::Save($Look, (Join-Path $pictures $Name)) } catch { Note ('no picture ' + $Name + ': ' + $_.Exception.Message) }
}
function Save-Screen {
    param([string]$Name)
    if (-not $pictures) { return }
    try {
        Add-Type -AssemblyName System.Drawing
        Add-Type -AssemblyName System.Windows.Forms
        $area = [System.Windows.Forms.SystemInformation]::VirtualScreen
        $bmp = New-Object System.Drawing.Bitmap($area.Width, $area.Height)
        $g = [System.Drawing.Graphics]::FromImage($bmp)
        try {
            $g.CopyFromScreen($area.Left, $area.Top, 0, 0, $bmp.Size)
            $bmp.Save((Join-Path $pictures $Name), [System.Drawing.Imaging.ImageFormat]::Png)
        } finally { $g.Dispose(); $bmp.Dispose() }
        Note ('a picture of the screen was kept: ' + $Name + ' (' + $area.Width + ' x ' + $area.Height + ')')
    } catch { Note ('no picture of the screen (' + $Name + '): ' + $_.Exception.Message) }
}
New-Item -ItemType Directory -Path $scratch -Force | Out-Null
$installDir = Join-Path $env:LOCALAPPDATA 'Holon'
$profileDir = Join-Path $installDir 'browser'
$logFile = Join-Path (Join-Path $installDir 'logs') 'app.log'
$menuLink = Join-Path ([Environment]::GetFolderPath('Programs')) 'Holon.lnk'
$deskDir = [Environment]::GetFolderPath('DesktopDirectory')
$deskLink = $null
if ($deskDir) { $deskLink = Join-Path $deskDir 'Holon.lnk' }
$powershellExe = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'

Write-Host ("Windows PowerShell {0} on {1}" -f $PSVersionTable.PSVersion, [Environment]::OSVersion.VersionString)
Write-Host ''
Write-Host 'the deck'

# The browser processes that hold the deck's own profile (not their helpers).
function Get-DeckBrowsers {
    @(Get-CimInstance Win32_Process | Where-Object {
        $_.CommandLine -and $_.CommandLine.Contains($profileDir) -and ($_.CommandLine -notmatch '--type=')
    })
}
# install-app.ps1 in a Windows PowerShell of its own, as from WSL. What a
# native program writes to its error stream must not end this script.
function Invoke-Installer {
    $before = $ErrorActionPreference
    $ErrorActionPreference = 'Continue'
    try {
        $said = @(& $powershellExe -NoProfile -ExecutionPolicy Bypass -File $installer @args 2>&1 | ForEach-Object { "$_" })
        $script:installerExit = $LASTEXITCODE
    } finally {
        $ErrorActionPreference = $before
    }
    foreach ($line in $said) { Note $line }
}
# Holon, as Windows itself lists its apps: the Start menu's list, or the
# shell folder that list is drawn from.
function Find-StartApp {
    if (Get-Command Get-StartApps -ErrorAction SilentlyContinue) {
        try {
            $hit = @(Get-StartApps | Where-Object { $_.Name -eq 'Holon' })
            if ($hit.Count -gt 0) { return ('Get-StartApps names it: ' + $hit[0].Name + '  [' + $hit[0].AppID + ']') }
        } catch { }
    }
    try {
        $folder = (New-Object -ComObject Shell.Application).NameSpace('shell:AppsFolder')
        if ($folder) {
            foreach ($item in $folder.Items()) {
                if ($item.Name -eq 'Holon') { return ('the shell''s apps folder names it: ' + $item.Name + '  [' + $item.Path + ']') }
            }
        }
    } catch { }
    return $null
}
function Read-Log {
    if (Test-Path -LiteralPath $logFile) { return @(Get-Content -LiteralPath $logFile) }
    return @()
}

$deck = $null
$installer = Join-Path $root 'app\windows\install-app.ps1'
$script:installerExit = -1
try {
    # 1. a deck to open
    $python = (Get-Command python -ErrorAction SilentlyContinue)
    if (-not $python) { $python = (Get-Command python3 -ErrorAction SilentlyContinue) }
    Check 'Python is here to run the dashboard' ($null -ne $python) 'neither python nor python3 on PATH'
    if (-not $python) { exit $script:failed }
    $env:AMBIENT_PORT = "$port"
    $env:AMBIENT_BIND = '127.0.0.1'
    # Nothing is behind this deck. Asked who it is, the dashboard asks its harness and waits
    # two seconds for an answer; a refused connection on Windows takes about that long, so
    # the answer came as the asker gave up (run 50469500001 failed here). Let it ask itself:
    # a quick 'no such page' is still 'no harness'.
    $env:AMBIENT_HARNESS = $base
    $env:HOLON_TOKEN_FILE = Join-Path $scratch 'no-token'
    $env:HOLON_IDENTITY_FILE = Join-Path $scratch 'no-identity'
    $env:HOLON_SETTINGS_FILE = Join-Path $scratch 'settings.json'
    $env:HOLON_STT_URL = ''
    Remove-Item Env:HOLON_THEME -ErrorAction SilentlyContinue
    $server = Join-Path $root 'image\classes\deck-container\ambient\server.py'
    $deck = Start-Process -FilePath $python.Source -ArgumentList ('"' + $server + '"') -PassThru -WindowStyle Hidden `
        -RedirectStandardOutput (Join-Path $scratch 'deck.out') -RedirectStandardError (Join-Path $scratch 'deck.err')
    $up = Wait-For -Seconds 30 -Test {
        try { return ((Invoke-WebRequest -UseBasicParsing -TimeoutSec 10 -Uri "$base/identity").StatusCode -eq 200) } catch { return $false }
    }
    $deckErr = ''
    if (-not $up -and (Test-Path -LiteralPath (Join-Path $scratch 'deck.err'))) { $deckErr = (Get-Content -LiteralPath (Join-Path $scratch 'deck.err') -Raw) }
    Check 'the dashboard runs on Windows and answers' ([bool]$up) $deckErr
    if (-not $up) { exit $script:failed }
    $icon = Invoke-WebRequest -UseBasicParsing -TimeoutSec 5 -Uri "$base/icon-32.png"
    Check 'and serves the deck''s icon to the page' (($icon.StatusCode -eq 200) -and ("$($icon.Headers['Content-Type'])" -match 'image/png')) "$($icon.StatusCode) $($icon.Headers['Content-Type'])"

    # 2. the installer, as `holon app` runs it from WSL
    Write-Host ''
    Write-Host 'the icon'
    Invoke-Installer -HolonPath '/home/runner/holon/holon' -Port $port -Mode window
    Check 'install-app.ps1 puts the icon in place' ($script:installerExit -eq 0) "exit $($script:installerExit)"

    # 3. what it wrote
    $shell = New-Object -ComObject WScript.Shell
    $links = @($menuLink)
    if ($deskLink) { $links += $deskLink }
    foreach ($link in $links) {
        $there = Test-Path -LiteralPath $link
        Check ("a shortcut is at $link") $there 'missing'
        if (-not $there) { continue }
        $lnk = $shell.CreateShortcut($link)
        $iconFile = ($lnk.IconLocation -split ',')[0]
        Check '  it runs Windows PowerShell, hidden' ((Test-Path -LiteralPath $lnk.TargetPath) -and ($lnk.TargetPath -match 'powershell\.exe$') -and ($lnk.WindowStyle -eq 7) -and ($lnk.Arguments -match '-WindowStyle Hidden')) "$($lnk.TargetPath) style=$($lnk.WindowStyle)"
        Check '  with the script, where holon is, the port and the way to open' (($lnk.Arguments -match [regex]::Escape('-File "' + (Join-Path $installDir 'holon-app.ps1') + '"')) -and ($lnk.Arguments -match '-HolonPath "/home/runner/holon/holon" -Port 7750 -Mode window')) $lnk.Arguments
        Check '  and names an icon file that is there' (Test-Path -LiteralPath $iconFile) $lnk.IconLocation
    }
    Check 'the script the shortcut runs was copied beside it' (Test-Path -LiteralPath (Join-Path $installDir 'holon-app.ps1')) $installDir

    # Windows' own loader, at the sizes the Start menu, the taskbar and a large tile ask for.
    Add-Type -AssemblyName System.Drawing
    Add-Type @'
using System;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.Runtime.InteropServices;
public static class HolonIconCheck {
  [DllImport("user32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
  static extern IntPtr LoadImage(IntPtr inst, string name, uint type, int cx, int cy, uint load);
  [DllImport("user32.dll")] static extern bool DestroyIcon(IntPtr h);
  [DllImport("user32.dll")]
  static extern IntPtr SendMessageTimeout(IntPtr hwnd, uint msg, IntPtr w, IntPtr l, uint flags, uint ms, out IntPtr result);
  [DllImport("user32.dll", EntryPoint = "GetClassLongPtrW")] static extern IntPtr GetClassLongPtr(IntPtr hwnd, int index);
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
  struct SHFILEINFO {
    public IntPtr hIcon; public int iIcon; public uint dwAttributes;
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 260)] public string szDisplayName;
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 80)] public string szTypeName;
  }
  [DllImport("shell32.dll", CharSet = CharSet.Unicode)]
  static extern IntPtr SHGetFileInfo(string path, uint attrs, ref SHFILEINFO info, uint size, uint flags);

  public static int Width(string path, int size) {
    IntPtr h = LoadImage(IntPtr.Zero, path, 1, size, size, 0x10);
    if (h == IntPtr.Zero) return 0;
    try { using (var icon = Icon.FromHandle(h)) { return icon.Width; } }
    finally { DestroyIcon(h); }
  }

  // Any picture as 32 x 32 on mid grey: what the eye compares.
  static byte[] Look(Image img) {
    using (var bmp = new Bitmap(32, 32, PixelFormat.Format32bppArgb))
    using (var g = Graphics.FromImage(bmp)) {
      g.Clear(Color.FromArgb(128, 128, 128));
      g.InterpolationMode = InterpolationMode.HighQualityBicubic;
      g.DrawImage(img, 0, 0, 32, 32);
      var px = new byte[32 * 32 * 3];
      for (int y = 0; y < 32; y++) for (int x = 0; x < 32; x++) {
        Color c = bmp.GetPixel(x, y); int i = (y * 32 + x) * 3;
        px[i] = c.R; px[i + 1] = c.G; px[i + 2] = c.B;
      }
      return px;
    }
  }
  static byte[] OfHandle(IntPtr h) {
    using (var icon = Icon.FromHandle(h)) using (var bmp = icon.ToBitmap()) { return Look(bmp); }
  }
  public static byte[] OfIconFile(string path) {
    IntPtr h = LoadImage(IntPtr.Zero, path, 1, 32, 32, 0x10);
    if (h == IntPtr.Zero) return null;
    try { return OfHandle(h); } finally { DestroyIcon(h); }
  }
  public static byte[] OfProgram(string path) {
    using (var icon = Icon.ExtractAssociatedIcon(path)) using (var bmp = icon.ToBitmap()) { return Look(bmp); }
  }
  // What Explorer and the Start menu draw for a file.
  public static byte[] OfShellItem(string path) {
    var info = new SHFILEINFO();
    SHGetFileInfo(path, 0, ref info, (uint)Marshal.SizeOf(typeof(SHFILEINFO)), 0x100);
    if (info.hIcon == IntPtr.Zero) return null;
    try { return OfHandle(info.hIcon); } finally { DestroyIcon(info.hIcon); }
  }
  // What the taskbar and Alt+Tab draw for a window.
  public static byte[] OfWindow(IntPtr hwnd) {
    IntPtr h = IntPtr.Zero;
    foreach (int which in new int[] { 1, 2, 0 }) {
      IntPtr got;
      if (SendMessageTimeout(hwnd, 0x7F, (IntPtr)which, IntPtr.Zero, 2, 2000, out got) != IntPtr.Zero && got != IntPtr.Zero) { h = got; break; }
    }
    if (h == IntPtr.Zero) { try { h = GetClassLongPtr(hwnd, -14); } catch (Exception) { } }
    if (h == IntPtr.Zero) return null;
    try { return OfHandle(h); } catch (Exception) { return null; }
  }
  // A look as a file, each of its points eight times larger: for a person to look at.
  public static void Save(byte[] look, string path) {
    if (look == null) return;
    using (var bmp = new Bitmap(256, 256, PixelFormat.Format24bppRgb))
    using (var g = Graphics.FromImage(bmp)) {
      for (int y = 0; y < 32; y++) for (int x = 0; x < 32; x++) {
        int i = (y * 32 + x) * 3;
        using (var b = new SolidBrush(Color.FromArgb(look[i], look[i + 1], look[i + 2]))) { g.FillRectangle(b, x * 8, y * 8, 8, 8); }
      }
      bmp.Save(path, ImageFormat.Png);
    }
  }
  // 0: the same picture. 255: as different as two pictures can be.
  public static double Far(byte[] a, byte[] b) {
    if (a == null || b == null || a.Length != b.Length) return 999;
    long sum = 0;
    for (int i = 0; i < a.Length; i++) sum += Math.Abs(a[i] - b[i]);
    return Math.Round((double)sum / a.Length, 1);
  }
}
'@ -ReferencedAssemblies System.Drawing
    $ico = Join-Path $installDir 'holon.ico'
    $sizes = @(16, 24, 32, 48, 256 | ForEach-Object { [HolonIconCheck]::Width($ico, $_) })
    Check 'Windows loads the icon at 16, 24, 32, 48 and 256 px' (($sizes -join ',') -eq '16,24,32,48,256') ($sizes -join ',')
    $shown = $null
    try { $shown = [System.Drawing.Icon]::ExtractAssociatedIcon($ico) } catch { }
    Check 'and gives a picture for it' ($null -ne $shown) 'ExtractAssociatedIcon gave nothing'

    # Where Windows lists its apps, and the picture it draws there.
    $inStart = Wait-For -Seconds 60 -Test { Find-StartApp }
    Check 'Windows lists Holon among the Start menu''s apps' ($null -ne $inStart) 'neither Get-StartApps nor the shell''s apps folder names it'
    if ($inStart) { Note $inStart }
    $deckLook = [HolonIconCheck]::OfIconFile($ico)
    $ownLook = [HolonIconCheck]::OfProgram($powershellExe)       # what a shortcut with no icon of its own would show
    Save-Look $deckLook 'deck-icon.png'
    Save-Look $ownLook 'powershell-icon.png'
    foreach ($link in $links) {
        if (-not (Test-Path -LiteralPath $link)) { continue }
        $drawn = [HolonIconCheck]::OfShellItem($link)
        Save-Look $drawn ('shortcut-in-' + (Split-Path -Leaf (Split-Path -Parent $link)) + '.png')
        $toDeck = [HolonIconCheck]::Far($drawn, $deckLook)
        $toOwn = [HolonIconCheck]::Far($drawn, $ownLook)
        Note ("the picture Windows draws for $link is $toDeck from the deck's icon, $toOwn from PowerShell's  (0 = the same)")
        Check '  and it is the deck''s icon, not PowerShell''s' (($toDeck -lt $toOwn) -and ($toDeck -lt 40)) "$toDeck / $toOwn"
    }

    # 4. the click
    Write-Host ''
    Write-Host 'the click'
    Check 'no window of the deck is open yet' (@(Get-DeckBrowsers).Count -eq 0) @(Get-DeckBrowsers).Count
    Start-Process -FilePath $menuLink
    $first = Wait-For -Seconds 90 -Test { $b = @(Get-DeckBrowsers); if ($b.Count -gt 0) { return $b[0] } }
    Check 'the shortcut starts a browser on the deck''s own profile' ($null -ne $first) ((Read-Log) -join ' | ')
    if ($first) {
        $cmd = $first.CommandLine
        Note ('browser: ' + $first.Name)
        Check '  as an app window on the deck''s page' ($cmd.Contains("--app=$base/")) $cmd
        Check '  in a window, as the shortcut was installed' (($cmd -notmatch '--start-fullscreen') -and ($cmd -notmatch '--kiosk')) $cmd
        $window = Wait-For -Seconds 60 -Test {
            foreach ($b in Get-DeckBrowsers) {
                $p = Get-Process -Id $b.ProcessId -ErrorAction SilentlyContinue
                if ($p -and $p.MainWindowHandle -ne [IntPtr]::Zero -and $p.MainWindowTitle) { return $p }
            }
        }
        Check '  and a window is on the screen' ($null -ne $window) 'no browser process of the deck has a window with a title'
        if ($window) {
            # Until the page has loaded the window is named for its address; then for the page.
            $title = Wait-For -Seconds 45 -Test {
                $p = Get-Process -Id $window.Id -ErrorAction SilentlyContinue
                if ($p -and $p.MainWindowTitle -match '^holon') { return $p.MainWindowTitle }
            }
            if (-not $title) { $title = (Get-Process -Id $window.Id -ErrorAction SilentlyContinue).MainWindowTitle }
            Note ('window title: ' + ($title -replace '[^ -~]', '-'))
            Check '  showing the deck''s page, by its own title' ("$title" -match '^holon') "$title"

            # The picture the taskbar and Alt+Tab draw for that window: the page's icon, not the browser's.
            $handle = $window.MainWindowHandle
            $browserLook = [HolonIconCheck]::OfProgram($first.ExecutablePath)
            $isDecks = Wait-For -Seconds 40 -Test {
                $w = [HolonIconCheck]::OfWindow($handle)
                ([HolonIconCheck]::Far($w, $deckLook) -lt [HolonIconCheck]::Far($w, $browserLook))
            }
            $w = [HolonIconCheck]::OfWindow($handle)
            $toDeck = [HolonIconCheck]::Far($w, $deckLook)
            $toBrowser = [HolonIconCheck]::Far($w, $browserLook)
            Note ("the window's picture is $toDeck from the deck's icon, $toBrowser from the browser's  (0 = the same, 999 = no picture)")
            Check '  and the window carries the deck''s icon, not the browser''s' ([bool]$isDecks) "$toDeck / $toBrowser"
            Save-Look $w 'window-icon.png'
            Save-Look $browserLook 'browser-icon.png'
            Save-Screen 'screen-with-the-window.png'
        }
        $opened = Wait-For -Seconds 20 -Test { @(Read-Log | Where-Object { $_ -match 'open window: ' }).Count -ge 1 }
        Check '  the click is in the log' ((@(Read-Log | Where-Object { $_ -match 'open: mode=window port=7750' }).Count -ge 1) -and [bool]$opened) ((Read-Log) -join ' | ')

        # again: one window is enough
        Start-Process -FilePath $menuLink
        $again = Wait-For -Seconds 60 -Test { @(Read-Log | Where-Object { $_ -match 'open window: ' }).Count -ge 2 }
        $lines = @(Read-Log | Where-Object { $_ -match 'open window: ' })
        $last = ''
        if ($lines.Count -gt 0) { $last = $lines[$lines.Count - 1] }
        Note ('second click: ' + $last)
        Check 'a second click finds the open window' ([bool]$again -and ($last -match 'open window: (focused|found)')) ($lines -join ' | ')
        Check '  and brings it forward' ($last -match 'open window: focused') $last
        Start-Sleep -Seconds 3
        Check '  and opens no second one' (@(Get-DeckBrowsers).Count -eq 1) @(Get-DeckBrowsers).Count
    }

    # 5. the page, in a browser on Windows: what it calls the key nobody chose
    Write-Host ''
    Write-Host 'the page'
    $chrome = $null
    foreach ($candidate in @((Join-Path $env:ProgramFiles 'Google\Chrome\Application\chrome.exe'),
                             (Join-Path ${env:ProgramFiles(x86)} 'Google\Chrome\Application\chrome.exe'),
                             (Join-Path ${env:ProgramFiles(x86)} 'Microsoft\Edge\Application\msedge.exe'),
                             (Join-Path $env:ProgramFiles 'Microsoft\Edge\Application\msedge.exe'))) {
        if ((-not $chrome) -and $candidate -and (Test-Path -LiteralPath $candidate)) { $chrome = $candidate }
    }
    Check 'a Chromium-family browser is installed' ($null -ne $chrome) 'neither Chrome nor Edge'
    if ($chrome) {
        $dom = Join-Path $scratch 'page.html'
        $flags = @('--headless=new', '--disable-gpu', '--no-first-run', ('--user-data-dir="' + (Join-Path $scratch 'headless') + '"'),
                   '--virtual-time-budget=8000', '--dump-dom', "$base/")
        $run = Start-Process -FilePath $chrome -ArgumentList $flags -PassThru -WindowStyle Hidden -RedirectStandardOutput $dom -RedirectStandardError (Join-Path $scratch 'page.err')
        if (-not $run.WaitForExit(90000)) { try { $run.Kill() } catch { } }
        # The browser's helpers can outlive it and still hold the file: read it beside them.
        $html = Wait-For -Seconds 60 -Test {
            if (-not (Test-Path -LiteralPath $dom)) { return $null }
            try {
                $stream = [System.IO.File]::Open($dom, [System.IO.FileMode]::Open, [System.IO.FileAccess]::Read, [System.IO.FileShare]::ReadWrite)
                try { $text = (New-Object System.IO.StreamReader($stream)).ReadToEnd() } finally { $stream.Close() }
            } catch { return $null }
            if ($text -match '</html>') { return $text }
        }
        if (-not $html) { $html = '' }
        $bind = ''
        if ($html -match '(?s)<[a-z]+[^>]*\bid="bind"[^>]*>(.*?)</(span|div|b|strong|p)>') { $bind = ($Matches[1] -replace '<[^>]+>', '') }
        Note ('the key, as the page names it: ' + $bind)
        Check 'on Windows the key nobody chose is Ctrl + Space' ($bind -eq 'Ctrl + Space') ("$bind (page: $($html.Length) chars)")
        Check 'and the page carries the deck''s icon' ($html -match '<link rel="icon"[^>]*href="/icon-32\.png"') 'no icon link in the page'
        # What the deck's page does not hold itself, it shows the way to: PRE's own page for the
        # connections, and a control that starts a new conversation.
        $door = ($html -match '<a id="door"[^>]*href="http://127\.0\.0\.1:7749/\?open=connections&amp;holonLook=yako"') -and ($html -notmatch '<a id="door"[^>]*\shidden')
        Check 'and shows the way to PRE''s connections' $door 'no connections link in the page, or it is hidden'
        Check 'and a control that starts a new conversation' ($html -match '<button id="fresh"') 'no new-conversation control in the page'
    }

    # A picture of the Start menu with the name typed. Nothing is checked: it is for a person.
    if ($pictures) {
        try {
            Add-Type -AssemblyName System.Windows.Forms
            [System.Windows.Forms.SendKeys]::SendWait('^{ESC}')
            Start-Sleep -Seconds 3
            Save-Screen 'start-menu.png'
            [System.Windows.Forms.SendKeys]::SendWait('Holon')
            Start-Sleep -Seconds 6
            Save-Screen 'start-menu-holon-typed.png'
            [System.Windows.Forms.SendKeys]::SendWait('{ESC}')
            Start-Sleep -Milliseconds 600
            [System.Windows.Forms.SendKeys]::SendWait('{ESC}')
        } catch { Note ('no picture of the Start menu: ' + $_.Exception.Message) }
    }

    # 6. take it away again
    Write-Host ''
    Write-Host 'removing'
    foreach ($b in Get-DeckBrowsers) { try { Stop-Process -Id $b.ProcessId -Force } catch { } }
    Invoke-Installer -Remove
    $left = @($links | Where-Object { Test-Path -LiteralPath $_ })
    Check 'install-app.ps1 -Remove takes the shortcuts away' (($script:installerExit -eq 0) -and ($left.Count -eq 0)) "exit $($script:installerExit), left: $($left -join ';')"
    Check 'and the files it copied' (-not (Test-Path -LiteralPath (Join-Path $installDir 'holon-app.ps1')) -and -not (Test-Path -LiteralPath $ico)) $installDir
} catch {
    Check 'the run completed' $false ("$_" + ' @ ' + $_.InvocationInfo.PositionMessage)
} finally {
    foreach ($b in Get-DeckBrowsers) { try { Stop-Process -Id $b.ProcessId -Force } catch { } }
    if ($deck -and -not $deck.HasExited) { try { Stop-Process -Id $deck.Id -Force } catch { } }
    if (Test-Path -LiteralPath $logFile) {
        Write-Host ''
        Write-Host 'the app''s log'
        foreach ($line in Read-Log) { Note $line }
    }
}

Write-Host ''
if ($script:failed) { Write-Host "$($script:failed) FAILED" } else { Write-Host 'all checks passed' }
exit $script:failed
