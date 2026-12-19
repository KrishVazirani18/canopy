// Makes Canopy-Setup.exe, the Windows installer, from the folder scripts/build-app.mjs built (dist/app/Canopy):
//
//   node scripts/make-installer.mjs --arch x64 [--app dist/app/Canopy] [--out dist/release-win]
//
// Inno Setup (https://jrsoftware.org/isinfo.php, free, on GitHub's Windows machines through Chocolatey) compiles it.
// Why Inno Setup, and not electron-builder's NSIS or Squirrel: it is one small program with nothing to add to
// package.json; it installs for one person without asking for an administrator (Squirrel cannot install under
// Programs, and NSIS through electron-builder would bring electron-builder's whole build and its own updater along);
// and it only installs. Updates stay Canopy's own (src/core/app-update.mjs), the same on Windows as on the Mac.
//
// What the installer does, the way people expect on Windows:
//   - installs for this person only, no administrator: %LOCALAPPDATA%\Programs\Canopy, with nothing to choose
//   - a Start menu entry, under Canopy's own app id so Windows groups its windows and notifications with it
//   - lists Canopy under Settings > Apps > Installed apps, with an uninstaller. The uninstaller's own files are kept
//     outside the app's folder (%LOCALAPPDATA%\Canopy\Uninstall), because an update replaces the whole folder
//   - closes a running Canopy first (installing over it), and opens Canopy when it is done
//   - signed, with the uninstaller it writes, when signing is set up (scripts/lib/win-sign.mjs)
// Uninstalling removes the app and its downloaded updates, and leaves your chats, settings and accounts.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { APP_ID, EXE_NAME, PRODUCT_NAME, RELEASE_REPO, setupName } from '../src/app-info.mjs';
import { REPAIR } from '../src/core/app-update.mjs';
import { innoSignCommand, windowsSigning } from './lib/win-sign.mjs';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');

/**
 * A value inside a quoted Inno Setup parameter: a double quote is written twice, and { (a constant's start) is
 * written {{. [Setup] directives take their value as it is.
 */
const innoText = (s) => String(s).replace(/"/g, '""').replace(/\{/g, '{{');

/**
 * The installer's script. Every path is absolute; the Inno constants ({autopf}, {app}) are Inno's own.
 * @param {{version: string, arch: 'x64'|'arm64', appDir: string, outDir: string, icon: string, signed?: boolean}} o
 */
export function innoScript({ version, arch, appDir, outDir, icon, signed = false }) {
  if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error(`"${version}" is not a version like 0.1.0.`);
  if (arch !== 'x64' && arch !== 'arm64') throw new Error(`There is no Windows installer for ${arch}.`);
  // x64compatible: an x64 Canopy also installs on an Arm PC, which runs it under emulation.
  const machines = arch === 'arm64' ? 'arm64' : 'x64compatible';
  const site = `https://github.com/${RELEASE_REPO}`;
  return `; Canopy's Windows installer. Written by scripts/make-installer.mjs: change it there, not here.
[Setup]
AppId=${APP_ID}
AppName=${PRODUCT_NAME}
AppVersion=${version}
AppVerName=${PRODUCT_NAME}
AppPublisher=Krish Vazirani
AppPublisherURL=${site}
AppSupportURL=${site}/issues
AppUpdatesURL=${site}/releases
VersionInfoVersion=${version}.0
VersionInfoProductName=${PRODUCT_NAME}
VersionInfoDescription=${PRODUCT_NAME} Setup
VersionInfoCompany=Krish Vazirani
; For this person only, with no administrator: %LOCALAPPDATA%\\Programs\\Canopy, and Canopy's own Start menu entry.
PrivilegesRequired=lowest
DefaultDirName={autopf}\\${PRODUCT_NAME}
DisableDirPage=yes
DisableProgramGroupPage=yes
DisableWelcomePage=yes
DisableReadyPage=yes
DisableFinishedPage=yes
UsePreviousAppDir=no
; An update replaces the app's whole folder, so the uninstaller keeps its files beside it, never in it.
UninstallFilesDir={localappdata}\\${PRODUCT_NAME}\\Uninstall
UninstallDisplayName=${PRODUCT_NAME}
UninstallDisplayIcon={app}\\${EXE_NAME}
ArchitecturesAllowed=${machines}
ArchitecturesInstallIn64BitMode=${machines}
MinVersion=10.0.17763
CloseApplications=force
RestartApplications=no
SetupIconFile=${icon}
WizardStyle=modern
Compression=lzma2/max
SolidCompression=yes
SetupLogging=yes
OutputDir=${outDir}
OutputBaseFilename=${path.basename(setupName(arch), '.exe')}
${signed ? 'SignTool=canopy\nSignedUninstaller=yes\n' : ''}
[Languages]
Name: "english"; MessagesFile: "compiler:Default.isl"

[InstallDelete]
; What an older version left that this one does not have.
Type: filesandordirs; Name: "{app}\\*"

[Files]
Source: "${innoText(appDir)}\\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs

[Icons]
; Canopy starts in the person's home folder, never its own: a folder a program is in cannot be renamed, and an update
; renames Canopy's.
Name: "{autoprograms}\\${PRODUCT_NAME}"; Filename: "{app}\\${EXE_NAME}"; WorkingDir: "{%USERPROFILE}"; AppUserModelID: "${innoText(APP_ID)}"

[Run]
; Opens Canopy when the installer is done (not in a silent install, where whoever ran it decides).
Filename: "{app}\\${EXE_NAME}"; WorkingDir: "{%USERPROFILE}"; Flags: nowait skipifsilent

[Registry]
; Nothing is written here when installing (dontcreatekey). What the update helper leaves to finish a swap cut short
; (src/core/app-update.mjs, REPAIR) goes with the app if it is still there.
; Uninstalling goes through these from the last to the first: the key, then its parent if that is left empty.
Root: HKCU; Subkey: "${innoText(REPAIR.key.split('\\').slice(0, -1).join('\\'))}"; Flags: dontcreatekey uninsdeletekeyifempty
Root: HKCU; Subkey: "${innoText(REPAIR.key)}"; Flags: dontcreatekey uninsdeletekey
Root: HKCU; Subkey: "Software\\Microsoft\\Windows\\CurrentVersion\\RunOnce"; ValueType: none; ValueName: "${innoText(REPAIR.name)}"; Flags: dontcreatekey uninsdeletevalue

[UninstallDelete]
Type: filesandordirs; Name: "{app}"
; Downloaded updates go with the app. Chats, settings and accounts (in %APPDATA%\\Canopy) stay. They are where
; updatesFolder puts them: %LOCALAPPDATA%\\Canopy\\updates, or beside the app when that is on another drive.
Type: filesandordirs; Name: "{localappdata}\\${PRODUCT_NAME}\\updates"
Type: filesandordirs; Name: "{app}.updates"
Type: dirifempty; Name: "{localappdata}\\${PRODUCT_NAME}"
`;
}

/** ISCC.exe, Inno Setup's compiler: the one named, else where its installer puts it. */
export function findIscc(env = process.env) {
  if (env.CANOPY_ISCC) return env.CANOPY_ISCC;
  const places = [
    path.win32.join(env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)', 'Inno Setup 6', 'ISCC.exe'),
    path.win32.join(env.ProgramFiles || 'C:\\Program Files', 'Inno Setup 6', 'ISCC.exe'),
    ...(env.LOCALAPPDATA ? [path.win32.join(env.LOCALAPPDATA, 'Programs', 'Inno Setup 6', 'ISCC.exe')] : []),
  ];
  const found = places.find((p) => fs.existsSync(p));
  if (!found) throw new Error('Inno Setup 6 is not installed (choco install innosetup), or name its ISCC.exe with CANOPY_ISCC.');
  return found;
}

/**
 * Compiles the installer and answers where it is.
 * @param {{app: string, version: string, arch: 'x64'|'arm64', out: string, log?: (m: string) => void}} o
 */
export function makeInstaller({ app, version, arch, out, log = console.log }) {
  if (process.platform !== 'win32') throw new Error('The Windows installer is made on Windows.');
  if (!fs.existsSync(path.join(app, EXE_NAME))) throw new Error(`${app} has no ${EXE_NAME}. Build it first: node scripts/build-app.mjs --platform win32 --arch ${arch}`);
  fs.mkdirSync(out, { recursive: true });
  const signCmd = innoSignCommand();
  const iss = path.join(out, `canopy-${arch}.iss`);
  fs.writeFileSync(iss, innoScript({ version, arch, appDir: path.resolve(app), outDir: path.resolve(out), icon: path.join(ROOT, 'assets', 'Canopy.ico'), signed: !!signCmd }));
  log(`Making ${setupName(arch)} with Inno Setup${signCmd ? `, signed (${windowsSigning().kind})` : ', unsigned'}`);
  execFileSync(findIscc(), ['/Q', ...(signCmd ? [`/Scanopy=${signCmd}`] : []), iss], { stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64 * 1024 * 1024 });
  fs.rmSync(iss, { force: true });
  const setup = path.join(out, setupName(arch));
  if (!fs.existsSync(setup)) throw new Error(`Inno Setup made no ${setupName(arch)}.`);
  log(`Made ${setup} (${Math.round(fs.statSync(setup).size / 1024 / 1024)} MB)`);
  return { setup };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const argv = process.argv.slice(2);
  const option = (name) => { const i = argv.indexOf(name); return i === -1 ? undefined : argv[i + 1]; };
  try {
    const version = option('--version') ?? JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version;
    makeInstaller({ app: path.resolve(option('--app') ?? path.join(ROOT, 'dist', 'app', PRODUCT_NAME)), version, arch: option('--arch') ?? 'x64', out: path.resolve(option('--out') ?? path.join(ROOT, 'dist', 'release-win')) });
  } catch (err) { console.error(`\nNo installer was made: ${err?.message ?? err}`); process.exit(1); }
}
