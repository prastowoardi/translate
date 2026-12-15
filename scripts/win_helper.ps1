$ErrorActionPreference = 'SilentlyContinue'
$ProgressPreference = 'SilentlyContinue'

Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;

public static class WinHelperNative {
  [StructLayout(LayoutKind.Sequential)]
  public struct POINT {
    public int X;
    public int Y;
  }

  [StructLayout(LayoutKind.Sequential)]
  public struct RECT {
    public int Left;
    public int Top;
    public int Right;
    public int Bottom;
  }

  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);
  [DllImport("user32.dll")] public static extern bool AttachThreadInput(uint idAttach, uint idAttachTo, bool fAttach);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool BringWindowToTop(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern short GetAsyncKeyState(int vKey);
  [DllImport("user32.dll")] public static extern bool GetCursorPos(out POINT lpPoint);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hWnd, out RECT lpRect);
  [DllImport("user32.dll")] public static extern IntPtr WindowFromPoint(POINT Point);
}
"@

$wshell = New-Object -ComObject WScript.Shell

function ConvertTo-JsonStr([string]$s) {
  if ($null -eq $s) { return '""' }
  $escaped = $s.Replace('\', '\\').Replace('"', '\"').Replace("`r", '\r').Replace("`n", '\n').Replace("`t", '\t')
  return '"' + $escaped + '"'
}

# Warm up JSON parser and Win32 calls before signaling ready
try {
  $null = ConvertFrom-Json -InputObject '{"id":0,"cmd":"warmup","arg":""}'
  $null = [WinHelperNative]::GetForegroundWindow()
  $null = [WinHelperNative]::GetAsyncKeyState(0x01)
  $null = [WinHelperNative]::GetAsyncKeyState(0x02)
  $null = [WinHelperNative]::GetAsyncKeyState(0x04)
} catch {}

[Console]::Out.WriteLine('{"ready":true}')
[Console]::Out.Flush()

while ($true) {
  $line = [Console]::In.ReadLine()
  if ($null -eq $line) { break }
  $trimmed = $line.Trim()
  if (-not $trimmed) { continue }

  try {
    $req = ConvertFrom-Json -InputObject $trimmed
  } catch {
    continue
  }

  $id = $req.id
  $cmd = [string]$req.cmd
  $arg = [string]$req.arg
  $out = ''

  if ($cmd -eq 'focus') {
    try {
      # Clear stale async key-pressed bits before tracking clicks for this popup session
      $null = [WinHelperNative]::GetAsyncKeyState(0x01)
      $null = [WinHelperNative]::GetAsyncKeyState(0x02)
      $null = [WinHelperNative]::GetAsyncKeyState(0x04)

      $hwndVal = [long]$arg
      if ($hwndVal -ne 0) {
        $target = [IntPtr]$hwndVal
        $fg = [WinHelperNative]::GetForegroundWindow()
        $p1 = [uint32]0
        $p2 = [uint32]0
        $fgTid = [WinHelperNative]::GetWindowThreadProcessId($fg, [ref]$p1)
        $tTid = [WinHelperNative]::GetWindowThreadProcessId($target, [ref]$p2)
        if ($fg -ne [IntPtr]::Zero -and $fg -ne $target -and $fgTid -ne [uint32]0 -and $tTid -ne [uint32]0 -and $fgTid -ne $tTid) {
          $attached = [WinHelperNative]::AttachThreadInput($tTid, $fgTid, $true)
          try {
            [WinHelperNative]::SetForegroundWindow($target) | Out-Null
            [WinHelperNative]::BringWindowToTop($target) | Out-Null
          } finally {
            if ($attached) {
              [WinHelperNative]::AttachThreadInput($tTid, $fgTid, $false) | Out-Null
            }
          }
        } else {
          [WinHelperNative]::SetForegroundWindow($target) | Out-Null
          [WinHelperNative]::BringWindowToTop($target) | Out-Null
        }
        $afterFg = [WinHelperNative]::GetForegroundWindow()
        $out = if ($afterFg -eq $target) { '1' } else { '0' }
      }
    } catch {
      $out = '0'
    }
  } elseif ($cmd -eq 'probe') {
    try {
      $fg = [WinHelperNative]::GetForegroundWindow()
      $fgPid = [uint32]0
      if ($fg -ne [IntPtr]::Zero) {
        [WinHelperNative]::GetWindowThreadProcessId($fg, [ref]$fgPid) | Out-Null
      }

      $ks1 = [WinHelperNative]::GetAsyncKeyState(0x01)
      $ks2 = [WinHelperNative]::GetAsyncKeyState(0x02)
      $ks4 = [WinHelperNative]::GetAsyncKeyState(0x04)
      $down = (($ks1 -band 0x8000) -ne 0) -or (($ks2 -band 0x8000) -ne 0) -or (($ks4 -band 0x8000) -ne 0)
      $tapped = (($ks1 -band 0x0001) -ne 0) -or (($ks2 -band 0x0001) -ne 0) -or (($ks4 -band 0x0001) -ne 0)

      $outside = $false
      $pointPid = [uint32]0
      $hwndVal = [long]$arg
      $pt = New-Object WinHelperNative+POINT
      if ([WinHelperNative]::GetCursorPos([ref]$pt)) {
        $ptHwnd = [WinHelperNative]::WindowFromPoint($pt)
        if ($ptHwnd -ne [IntPtr]::Zero) {
          [WinHelperNative]::GetWindowThreadProcessId($ptHwnd, [ref]$pointPid) | Out-Null
        }
        if ($hwndVal -ne 0) {
          $target = [IntPtr]$hwndVal
          $rect = New-Object WinHelperNative+RECT
          if ([WinHelperNative]::GetWindowRect($target, [ref]$rect)) {
            $outside = ($pt.X -lt $rect.Left) -or ($pt.X -gt $rect.Right) -or ($pt.Y -lt $rect.Top) -or ($pt.Y -gt $rect.Bottom)
          }
        }
      }

      $fgNum = $fg.ToInt64()
      $downInt = if ($down) { 1 } else { 0 }
      $tappedInt = if ($tapped) { 1 } else { 0 }
      $outInt = if ($outside) { 1 } else { 0 }
      $out = "$fgNum,$fgPid,$downInt,$tappedInt,$outInt,$pointPid"
    } catch {
      $out = '0,0,0,0,0,0'
    }
  } elseif ($cmd -eq 'sendkeys') {
    try {
      $deadline = [DateTime]::UtcNow.AddMilliseconds(550)
      while ([DateTime]::UtcNow -lt $deadline) {
        $held = (([WinHelperNative]::GetAsyncKeyState(0x10) -band 0x8000) -ne 0) -or
                (([WinHelperNative]::GetAsyncKeyState(0x11) -band 0x8000) -ne 0) -or
                (([WinHelperNative]::GetAsyncKeyState(0x12) -band 0x8000) -ne 0) -or
                (([WinHelperNative]::GetAsyncKeyState(0x5B) -band 0x8000) -ne 0) -or
                (([WinHelperNative]::GetAsyncKeyState(0x5C) -band 0x8000) -ne 0)
        if (-not $held) { break }
        Start-Sleep -Milliseconds 15
      }
      $wshell.SendKeys($arg)
      $out = '1'
    } catch {
      $out = '0'
    }
  }

  [Console]::Out.WriteLine("{`"id`":$id,`"out`":$(ConvertTo-JsonStr $out)}")
  [Console]::Out.Flush()
}
