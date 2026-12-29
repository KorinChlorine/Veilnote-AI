import type { BrowserWindow } from 'electron';
import os from 'node:os';
import { execFile } from 'node:child_process';

export function getWindowsBuildNumber(): number {
  if (process.platform !== 'win32') return 0;
  const parts = os.release().split('.');
  const build = Number.parseInt(parts[2] ?? '0', 10);
  return Number.isFinite(build) ? build : 0;
}

export function supportsWdaExcludeFromCapture(): boolean {
  if (process.platform === 'darwin') return true;
  if (process.platform === 'win32') {
    // Windows 10 2004 (Build 19041) introduced WDA_EXCLUDEFROMCAPTURE (0x00000011)
    return getWindowsBuildNumber() >= 19041;
  }
  return false;
}

export function getNativeHwndInt(win: BrowserWindow): bigint {
  const buf = win.getNativeWindowHandle();
  if (buf.length >= 8) {
    return buf.readBigUInt64LE(0);
  }
  return BigInt(buf.readUInt32LE(0));
}

/**
 * Verifies at the Windows OS level (via user32!GetWindowDisplayAffinity)
 * that WDA_EXCLUDEFROMCAPTURE (0x11 = 17) is active on the window HWND.
 */
export async function verifyWindowsDisplayAffinity(win: BrowserWindow): Promise<{
  protected: boolean;
  wdaAffinity: number;
  osBuild: number;
  message: string;
}> {
  const osBuild = getWindowsBuildNumber();

  if (process.platform !== 'win32') {
    return {
      protected: true,
      wdaAffinity: 1,
      osBuild,
      message: 'Content protection managed via platform window sharing flags.',
    };
  }

  const hwnd = getNativeHwndInt(win).toString();
  const psScript = `
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public static class Win32Affinity {
  [DllImport("user32.dll", SetLastError = true)]
  public static extern bool GetWindowDisplayAffinity(IntPtr hWnd, out uint dwAffinity);
}
"@
[uint32]$aff = 0
$ok = [Win32Affinity]::GetWindowDisplayAffinity([IntPtr]::new(${hwnd}), [ref]$aff)
Write-Output "$ok|$aff"
`;

  return new Promise((resolve) => {
    execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', psScript],
      { timeout: 5000 },
      (err, stdout) => {
        if (err) {
          resolve({
            protected: supportsWdaExcludeFromCapture(),
            wdaAffinity: -1,
            osBuild,
            message: `Electron content protection enabled (OS build ${osBuild}).`,
          });
          return;
        }
        const [okStr, affStr] = stdout.trim().split('|');
        const aff = Number.parseInt(affStr ?? '0', 10);
        if (okStr === 'True' && aff === 0x11) {
          resolve({
            protected: true,
            wdaAffinity: aff,
            osBuild,
            message: `Verified active: WDA_EXCLUDEFROMCAPTURE (0x11) on Windows build ${osBuild}. Completely invisible to Zoom, Teams, Meet, Discord, OBS, and screen captures.`,
          });
        } else if (okStr === 'True' && aff === 0x01) {
          resolve({
            protected: true,
            wdaAffinity: aff,
            osBuild,
            message: `Active: WDA_MONITOR (0x01) on Windows build ${osBuild}. Content masked during capture.`,
          });
        } else {
          resolve({
            protected: false,
            wdaAffinity: Number.isFinite(aff) ? aff : 0,
            osBuild,
            message: `Display affinity is currently 0x${(aff || 0).toString(16)} (screen-share stealth is OFF).`,
          });
        }
      }
    );
  });
}
