# Trinity frei (engine/lib/roam.js): find her small window by its title, keep it on top, move it.
#   -Title  the window's title (setup/roam/defaults.json → title)
#   -X -Y -W -H  where and how large (screen pixels); -1 keeps the current value
#   -Info   only print the screen's working area and where the window is, as JSON
#   -Close  end the browser that shows the window (its process and what it started)
param([string]$Title = 'Trinity frei', [int]$X = -1, [int]$Y = -1, [int]$W = -1, [int]$H = -1, [switch]$Info, [switch]$Close)

Add-Type -AssemblyName System.Windows.Forms
Add-Type @"
using System;
using System.Text;
using System.Runtime.InteropServices;
public static class TrinityWin {
  public delegate bool EnumProc(IntPtr h, IntPtr p);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc f, IntPtr p);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr h, IntPtr after, int x, int y, int w, int hh, uint flags);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left, Top, Right, Bottom; }
  public static IntPtr Find(string title) {
    IntPtr found = IntPtr.Zero;
    EnumWindows((h, p) => {
      if (!IsWindowVisible(h)) return true;
      var sb = new StringBuilder(256); GetWindowText(h, sb, 256);
      if (sb.ToString().StartsWith(title)) { found = h; return false; }
      return true;
    }, IntPtr.Zero);
    return found;
  }
}
"@

$area = [System.Windows.Forms.Screen]::PrimaryScreen.WorkingArea
$h = [TrinityWin]::Find($Title)
$r = New-Object TrinityWin+RECT
if ($h -ne [IntPtr]::Zero) { [void][TrinityWin]::GetWindowRect($h, [ref]$r) }
if ($Close) {
  if ($h -eq [IntPtr]::Zero) { Write-Output '{"found":false}'; exit 0 }
  $procId = [uint32]0
  [void][TrinityWin]::GetWindowThreadProcessId($h, [ref]$procId)
  & taskkill.exe /PID $procId /T /F | Out-Null
  @{ found = $true; closed = $true } | ConvertTo-Json -Compress
  exit 0
}
if ($Info) {
  @{ screen = @{ x = $area.X; y = $area.Y; w = $area.Width; h = $area.Height }; found = ($h -ne [IntPtr]::Zero); window = @{ x = $r.Left; y = $r.Top; w = $r.Right - $r.Left; h = $r.Bottom - $r.Top } } | ConvertTo-Json -Compress
  exit 0
}
if ($h -eq [IntPtr]::Zero) { Write-Output '{"found":false}'; exit 1 }
$nx = if ($X -ge 0) { $X } else { $r.Left }
$ny = if ($Y -ge 0) { $Y } else { $r.Top }
$nw = if ($W -gt 0) { $W } else { $r.Right - $r.Left }
$nh = if ($H -gt 0) { $H } else { $r.Bottom - $r.Top }
# HWND_TOPMOST = -1, SWP_SHOWWINDOW = 0x40
[void][TrinityWin]::SetWindowPos($h, [IntPtr](-1), $nx, $ny, $nw, $nh, 0x40)
@{ found = $true; x = $nx; y = $ny; w = $nw; h = $nh } | ConvertTo-Json -Compress
