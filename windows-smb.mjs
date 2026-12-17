import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import { promisify } from 'node:util';
import path from 'node:path';
import { validateEndpoint } from './direct-broker.mjs';

export class WindowsShareError extends Error {
  constructor(code, message, status = 503, windowsCode) {
    super(message);
    this.code = code;
    this.status = status;
    if (Number.isInteger(windowsCode)) this.windowsCode = windowsCode;
  }
}

// Packaged builds ship the executable. Compile once on demand when running from source.
let helperPath;
async function prepareHelper() {
  const source = path.join(import.meta.dirname, 'WindowsShare.cs');
  if (!existsSync(source)) return path.join(import.meta.dirname, 'runtime', 'WindowsShare.exe');
  const directory = path.join(import.meta.dirname, 'dist');
  await mkdir(directory, { recursive: true });
  const executable = path.join(directory, 'WindowsShare.exe');
  const compiler = path.join(process.env.WINDIR, 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe');
  await promisify(execFile)(compiler, ['/nologo', '/target:exe', '/platform:x64', '/reference:System.Web.Extensions.dll',
    `/out:${executable}`, source], { windowsHide: true, timeout: 15000 });
  return executable;
}

async function executeHelper(server) {
  const executable = await (helperPath ??= prepareHelper().catch(error => {
    helperPath = undefined;
    throw error;
  }));
  return new Promise((resolve, reject) => {
    const child = execFile(executable, [], {
      windowsHide: true, encoding: 'utf8', timeout: 15000, maxBuffer: 32768,
    }, (error, stdout, stderr) => {
      let result;
      try { result = JSON.parse(stdout.replace(/^\uFEFF/, '').trim()); }
      catch { reject(new WindowsShareError('WINDOWS_RUNTIME', 'Windows verification did not return a valid result. No credentials or passwords were logged.')); return; }
      if (error || stderr.trim()) {
        reject(new WindowsShareError('WINDOWS_RUNTIME', 'Windows system verification did not complete successfully.'));
        return;
      }
      resolve(result);
    });
    child.stdin.on('error', () => reject(new WindowsShareError('WINDOWS_RUNTIME', 'Windows verification could not receive the server name.')));
    child.stdin.end(server);
  });
}

const pendingChecks = new Map();

export async function authenticateWindowsShare(server, { platform = process.platform, runHelper = executeHelper } = {}) {
  if (platform !== 'win32') throw new WindowsShareError('WINDOWS_REQUIRED', 'Automatic Windows/SMB connection requires Windows.', 501);
  validateEndpoint(server, 9700);
  const key = server.toLowerCase();
  let check = pendingChecks.get(key);
  if (!check) {
    // Share only an in-flight check, never a previously verified identity.
    check = Promise.resolve().then(() => runHelper(server)).finally(() => pendingChecks.delete(key));
    pendingChecks.set(key, check);
  }
  let result;
  try { result = await check; }
  catch (error) {
    if (error instanceof WindowsShareError) throw error;
    throw new WindowsShareError('WINDOWS_RUNTIME', 'Windows verification failed. System process details are not logged to protect sensitive data.');
  }
  if (result?.ok !== true) {
    const code = Number.isInteger(result?.windowsCode) ? result.windowsCode : undefined;
    if (code === 1219) throw new WindowsShareError('WINDOWS_CONFLICT', 'Windows reports a conflict with existing network connections. No connection was disconnected or replaced.', 409, code);
    throw new WindowsShareError('WINDOWS_ACCESS', 'Windows did not allow access to the enabler share or could not determine its verified network identity. UserIdent was not started as a fallback.', 403, code);
  }
  if (result.shareReadable !== true || typeof result.identity !== 'string' || !result.identity ||
      /[\u0000-\u001f\u007f]/.test(result.identity) || !/^[^\\]+\\[^\\]+$/.test(result.identity))
    throw new WindowsShareError('WINDOWS_IDENTITY', 'Windows did not return an unambiguous verified network identity. The process account was not substituted.');
  return {
    method: 'windows-smb', server, share: `\\\\${server}\\enabler`, verifiedUserId: result.identity,
    shareReadable: true, networkIdentityVerified: true, credentialsRequested: false, persistentMapping: false,
  };
}
