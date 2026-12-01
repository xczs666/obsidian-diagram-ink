import path from 'node:path';
import { homedir, machine, release } from 'node:os';

export type DesktopOS = 'darwin' | 'win32' | 'linux';
export type DesktopArch = 'x64' | 'arm64';
export interface PlatformInfo { os: NodeJS.Platform; arch: string; processArch: string; osRelease?: string; key: string; supported: boolean }
export function hardwareArchitecture(machineName: string, fallback: string, env: NodeJS.ProcessEnv = {}): string {
  const native = env.PROCESSOR_ARCHITEW6432 || machineName || fallback;
  return /^(?:arm64|aarch64)$/i.test(native) ? 'arm64' : /^(?:amd64|x86_64|x64)$/i.test(native) ? 'x64' : fallback;
}
export function platformInfo(os = process.platform, suppliedArch?: string): PlatformInfo {
  const arch = suppliedArch ?? hardwareArchitecture(machine(), process.arch, os === 'win32' ? process.env : {});
  return { os, arch, processArch: suppliedArch ?? process.arch, osRelease: os === process.platform ? release() : undefined, key: `${os}-${arch}`, supported: ['darwin', 'win32', 'linux'].includes(os) && ['x64', 'arm64'].includes(arch) };
}
export function expandPath(value: string): string { return value.replace(/^~(?=[/\\]|$)/, homedir()); }
export function systemDirectories(info = platformInfo(), env = process.env): string[] {
  if (info.os === 'win32') return [path.win32.join(env.SystemRoot || 'C:\\Windows', 'System32'), env.SystemRoot || 'C:\\Windows'];
  return ['/usr/bin', '/bin', '/usr/sbin', '/sbin'];
}
export function searchDirectories(info = platformInfo(), env = process.env): string[] {
  const delimiter = info.os === 'win32' ? ';' : ':';
  const supplied = Object.entries(env).find(([key]) => key.toUpperCase() === 'PATH')?.[1] ?? '';
  const extras = info.os === 'win32' ? [] : info.os === 'darwin' ? ['/opt/homebrew/bin', '/usr/local/bin'] : ['/usr/local/bin', '/snap/bin'];
  return [...new Set([...supplied.split(delimiter).filter(Boolean), ...extras, ...systemDirectories(info, env)])];
}
export function browserCandidates(info = platformInfo(), env = process.env): string[] {
  if (info.os === 'darwin') return ['Google Chrome', 'Microsoft Edge', 'Chromium'].map(name => `/Applications/${name}.app/Contents/MacOS/${name}`);
  if (info.os !== 'win32') return [];
  return [env.LOCALAPPDATA, env.PROGRAMFILES, env['ProgramFiles(x86)'], env.ProgramFiles, env.ProgramW6432].filter((p): p is string => !!p).flatMap(base => ['Google\\Chrome\\Application\\chrome.exe', 'Microsoft\\Edge\\Application\\msedge.exe', 'Chromium\\Application\\chrome.exe'].map(name => path.win32.join(base, name)));
}
export function toolNames(names: string[], info = platformInfo()): string[] { return info.os === 'win32' ? names.flatMap(name => /\.exe$/i.test(name) ? [name] : [`${name}.exe`, name]) : names; }
export function modifierIsMac(platform = process.platform): boolean { return platform === 'darwin'; }
