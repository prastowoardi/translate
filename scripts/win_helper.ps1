$ErrorActionPreference = 'SilentlyContinue'
$ProgressPreference = 'SilentlyContinue'

Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
using System.Threading;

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

  [StructLayout(LayoutKind.Sequential)]
  public struct MOUSEINPUT {
    public int dx;
    public int dy;
    public uint mouseData;
    public uint dwFlags;
    public uint time;
    public UIntPtr dwExtraInfo;
  }

  [StructLayout(LayoutKind.Sequential)]
  public struct KEYBDINPUT {
    public ushort wVk;
    public ushort wScan;
    public uint dwFlags;
    public uint time;
    public UIntPtr dwExtraInfo;
  }

  [StructLayout(LayoutKind.Sequential)]
  public struct HARDWAREINPUT {
    public uint uMsg;
    public ushort wParamL;
    public ushort wParamH;
  }

  [StructLayout(LayoutKind.Explicit)]
  public struct InputUnion {
    [FieldOffset(0)] public MOUSEINPUT mi;
    [FieldOffset(0)] public KEYBDINPUT ki;
    [FieldOffset(0)] public HARDWAREINPUT hi;
  }

  [StructLayout(LayoutKind.Sequential)]
  public struct INPUT {
    public uint type;
    public InputUnion U;
  }

  private const uint INPUT_KEYBOARD = 1;
  private const uint KEYEVENTF_KEYUP = 0x0002;
  private const ushort VK_SHIFT = 0x10;
  private const ushort VK_CONTROL = 0x11;
  private const ushort VK_MENU = 0x12;
  private const ushort VK_LWIN = 0x5B;
  private const ushort VK_RWIN = 0x5C;
  private const ushort VK_LSHIFT = 0xA0;
  private const ushort VK_RSHIFT = 0xA1;
  private const ushort VK_LMENU = 0xA4;
  private const ushort VK_RMENU = 0xA5;

  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);
  [DllImport("user32.dll")] public static extern bool AttachThreadInput(uint idAttach, uint idAttachTo, bool fAttach);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool BringWindowToTop(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool IsWindow(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern short GetAsyncKeyState(int vKey);
  [DllImport("user32.dll")] public static extern bool GetCursorPos(out POINT lpPoint);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hWnd, out RECT lpRect);
  [DllImport("user32.dll")] public static extern IntPtr WindowFromPoint(POINT Point);
  [DllImport("user32.dll")] public static extern uint MapVirtualKey(uint uCode, uint uMapType);
  [DllImport("user32.dll", SetLastError = true)] public static extern uint SendInput(uint nInputs, INPUT[] pInputs, int cbSize);

  private static INPUT MakeKeyInput(ushort vk, bool keyUp) {
    INPUT inp = new INPUT();
    inp.type = INPUT_KEYBOARD;
    inp.U.ki.wVk = vk;
    inp.U.ki.wScan = (ushort)MapVirtualKey(vk, 0);
    inp.U.ki.dwFlags = keyUp ? KEYEVENTF_KEYUP : 0;
    return inp;
  }

  public static bool SendCtrlCombo(ushort vk) {
    int cbSize = Marshal.SizeOf(typeof(INPUT));

    // Clear any lingering modifier up-state (e.g. Shift from Ctrl+Shift+Enter) so Ctrl+V isn't altered
    INPUT[] clearMods = new INPUT[6];
    int clearCount = 0;
    if ((GetAsyncKeyState(VK_SHIFT) & 0x8000) != 0) {
      clearMods[clearCount++] = MakeKeyInput(VK_LSHIFT, true);
      clearMods[clearCount++] = MakeKeyInput(VK_RSHIFT, true);
    }
    if ((GetAsyncKeyState(VK_MENU) & 0x8000) != 0) {
      clearMods[clearCount++] = MakeKeyInput(VK_LMENU, true);
      clearMods[clearCount++] = MakeKeyInput(VK_RMENU, true);
    }
    if ((GetAsyncKeyState(VK_LWIN) & 0x8000) != 0) {
      clearMods[clearCount++] = MakeKeyInput(VK_LWIN, true);
    }
    if ((GetAsyncKeyState(VK_RWIN) & 0x8000) != 0) {
      clearMods[clearCount++] = MakeKeyInput(VK_RWIN, true);
    }
    if (clearCount > 0) {
      INPUT[] trimmed = new INPUT[clearCount];
      Array.Copy(clearMods, trimmed, clearCount);
      SendInput((uint)clearCount, trimmed, cbSize);
      Thread.Sleep(10);
    }

    INPUT[] down = new INPUT[] {
      MakeKeyInput(VK_CONTROL, false),
      MakeKeyInput(vk, false)
    };
    uint sentDown = SendInput((uint)down.Length, down, cbSize);
    Thread.Sleep(25);
    INPUT[] up = new INPUT[] {
      MakeKeyInput(vk, true),
      MakeKeyInput(VK_CONTROL, true)
    };
    uint sentUp = SendInput((uint)up.Length, up, cbSize);
    return sentDown == 2 && sentUp == 2;
  }
}
"@

$wshell = New-Object -ComObject WScript.Shell

function ConvertTo-JsonStr([string]$s) {
  if ($null -eq $s) { return '""' }
  $escaped = $s.Replace('\', '\\').Replace('"', '\"').Replace("`r", '\r').Replace("`n", '\n').Replace("`t", '\t')
  return '"' + $escaped + '"'
}

function Focus-WinHwnd([IntPtr]$target) {
  if ($target -eq [IntPtr]::Zero -or -not [WinHelperNative]::IsWindow($target)) { return $false }
  $fg = [WinHelperNative]::GetForegroundWindow()
  $p1 = [uint32]0
  $p2 = [uint32]0
  $fgTid = if ($fg -ne [IntPtr]::Zero) { [WinHelperNative]::GetWindowThreadProcessId($fg, [ref]$p1) } else { [uint32]0 }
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
  return ([WinHelperNative]::GetForegroundWindow() -eq $target)
}

function Wait-ModifiersRelease([int]$timeoutMs = 1200) {
  $deadline = [DateTime]::UtcNow.AddMilliseconds($timeoutMs)
  while ([DateTime]::UtcNow -lt $deadline) {
    $held = (([WinHelperNative]::GetAsyncKeyState(0x0D) -band 0x8000) -ne 0) -or
            (([WinHelperNative]::GetAsyncKeyState(0x10) -band 0x8000) -ne 0) -or
            (([WinHelperNative]::GetAsyncKeyState(0x11) -band 0x8000) -ne 0) -or
            (([WinHelperNative]::GetAsyncKeyState(0x12) -band 0x8000) -ne 0) -or
            (([WinHelperNative]::GetAsyncKeyState(0x5B) -band 0x8000) -ne 0) -or
            (([WinHelperNative]::GetAsyncKeyState(0x5C) -band 0x8000) -ne 0)
    if (-not $held) { break }
    Start-Sleep -Milliseconds 15
  }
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

  if ($cmd -eq 'fg') {
    try {
      $fg = [WinHelperNative]::GetForegroundWindow()
      $out = [string]$fg.ToInt64()
    } catch {
      $out = '0'
    }
  } elseif ($cmd -eq 'focus') {
    try {
      # Clear stale async key-pressed bits before tracking clicks for this popup session
      $null = [WinHelperNative]::GetAsyncKeyState(0x01)
      $null = [WinHelperNative]::GetAsyncKeyState(0x02)
      $null = [WinHelperNative]::GetAsyncKeyState(0x04)

      $hwndVal = [long]$arg
      if ($hwndVal -ne 0) {
        $ok = Focus-WinHwnd ([IntPtr]$hwndVal)
        $out = if ($ok) { '1' } else { '0' }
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
  } elseif ($cmd -eq 'paste') {
    try {
      $parts = $arg.Split(',')
      $targetHwndVal = if ($parts.Length -ge 1 -and $parts[0]) { [long]$parts[0] } else { [long]0 }
      $ownPidVal = if ($parts.Length -ge 2 -and $parts[1]) { [uint32]$parts[1] } else { [uint32]0 }

      # Wait briefly for Electron popup hide/blur to return foreground to an external app
      $fgDeadline = [DateTime]::UtcNow.AddMilliseconds(240)
      while ([DateTime]::UtcNow -lt $fgDeadline) {
        $fgNow = [WinHelperNative]::GetForegroundWindow()
        $fgNowPid = [uint32]0
        if ($fgNow -ne [IntPtr]::Zero) {
          [WinHelperNative]::GetWindowThreadProcessId($fgNow, [ref]$fgNowPid) | Out-Null
        }
        if ($fgNow -ne [IntPtr]::Zero -and ($ownPidVal -eq [uint32]0 -or $fgNowPid -ne $ownPidVal)) {
          break
        }
        Start-Sleep -Milliseconds 15
      }

      $fgFinal = [WinHelperNative]::GetForegroundWindow()
      $fgFinalPid = [uint32]0
      if ($fgFinal -ne [IntPtr]::Zero) {
        [WinHelperNative]::GetWindowThreadProcessId($fgFinal, [ref]$fgFinalPid) | Out-Null
      }
      if (($fgFinal -eq [IntPtr]::Zero -or ($ownPidVal -gt 0 -and $fgFinalPid -eq $ownPidVal)) -and $targetHwndVal -ne 0) {
        $null = Focus-WinHwnd ([IntPtr]$targetHwndVal)
        Start-Sleep -Milliseconds 50
      }

      Wait-ModifiersRelease 1200
      $sent = [WinHelperNative]::SendCtrlCombo(0x56)
      if (-not $sent) {
        $wshell.SendKeys('^v')
      }
      $out = '1'
    } catch {
      $out = '0'
    }
  } elseif ($cmd -eq 'sendkeys') {
    try {
      Wait-ModifiersRelease 1200
      if ($arg -eq '^v') {
        $sent = [WinHelperNative]::SendCtrlCombo(0x56)
        if (-not $sent) { $wshell.SendKeys('^v') }
      } elseif ($arg -eq '^c') {
        $sent = [WinHelperNative]::SendCtrlCombo(0x43)
        if (-not $sent) { $wshell.SendKeys('^c') }
      } else {
        $wshell.SendKeys($arg)
      }
      $out = '1'
    } catch {
      $out = '0'
    }
  }

  [Console]::Out.WriteLine("{`"id`":$id,`"out`":$(ConvertTo-JsonStr $out)}")
  [Console]::Out.Flush()
}
