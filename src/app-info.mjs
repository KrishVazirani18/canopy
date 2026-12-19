// What Canopy is called to macOS and Windows, and where its releases live. The one place to change either: the app's updater
// (src/core/app-update.mjs), the build and release scripts (scripts/), and the dev bundle (scripts/brand-dev.mjs)
// all read from here.

/** The app's name: the bundle is Canopy.app, the disk image Canopy.dmg. */
export const PRODUCT_NAME = 'Canopy';

/** Canopy's bundle id. macOS files permissions, notifications and the Keychain under it. */
export const APP_ID = 'io.github.krishvazirani18.canopy';
/** A copy run from source (`npm start`): a separate app to macOS, so it never shares the released app's permissions. */
export const DEV_APP_ID = `${APP_ID}.dev`;

/** The GitHub repository releases are published to and read from, as owner/name. It has to be public. */
export const RELEASE_REPO = 'KrishVazirani18/canopy';

const releases = (repo = RELEASE_REPO) => `https://github.com/${repo}/releases`;

/** The download link: always the newest disk image, because every release uploads one under this same name. */
export const DMG_NAME = `${PRODUCT_NAME}.dmg`;
export const downloadUrl = (repo) => `${releases(repo)}/latest/download/${DMG_NAME}`;

/** The update feed: one small JSON file on the newest release (what is in it: src/core/app-update.mjs). */
export const FEED_NAME = 'latest.json';
export const feedUrl = (repo) => `${releases(repo)}/latest/download/${FEED_NAME}`;

/**
 * The zip a running Canopy updates itself from, and where a release keeps it. With no `arch` it is the universal app
 * (Apple silicon and Intel in one, about twice the size): what Canopy 0.1.3 and older download. With `arch` ('arm64'
 * or 'x64') it is the app for that kind of Mac only, about half the size, which 0.1.4 and newer download (feed.zips).
 */
export const UPDATE_ARCHES = ['arm64', 'x64'];
export const zipName = (version, arch) => `${PRODUCT_NAME}-${version}-mac${arch ? `-${arch}` : ''}.zip`;
export const zipUrl = (version, repo, arch) => `${releases(repo)}/download/v${version}/${zipName(version, arch)}`;
/** A release's own page, with its notes ("What's new"). */
export const notesUrl = (version, repo) => `${releases(repo)}/tag/v${version}`;

// ---- Windows ----
// The same releases carry the Windows app: an installer for people, and a zip of the installed folder for a running
// Canopy to update itself from. They are built on a Windows machine (.github/workflows/release-windows.yml), after
// the Mac release is published, and added to it; docs/RELEASING.md has the flow.

/** The kinds of Windows PC there is an app for: x64 (Intel and AMD), and arm64 (Snapdragon and other Arm laptops). */
export const WINDOWS_ARCHES = ['x64', 'arm64'];
/** Canopy's program on Windows: the file the Start menu opens, in %LOCALAPPDATA%\Programs\Canopy. */
export const EXE_NAME = `${PRODUCT_NAME}.exe`;
/**
 * The installer people download. Always these names, so one link always gets the newest: Canopy-Setup.exe for most
 * PCs (it installs on Arm PCs too, which run it under emulation), Canopy-Setup-arm64.exe for Arm PCs.
 */
export const setupName = (arch = 'x64') => `${PRODUCT_NAME}-Setup${arch === 'arm64' ? '-arm64' : ''}.exe`;
export const windowsDownloadUrl = (arch, repo) => `${releases(repo)}/latest/download/${setupName(arch)}`;
/** The zip a running Canopy on Windows updates itself from: the installed folder, one per kind of PC. */
export const winZipName = (version, arch) => `${PRODUCT_NAME}-${version}-win-${arch}.zip`;
export const winZipUrl = (version, repo, arch) => `${releases(repo)}/download/v${version}/${winZipName(version, arch)}`;
/**
 * Where Windows lists Canopy under Settings > Apps > Installed apps: the installer's registry key under
 * HKEY_CURRENT_USER\Software\Microsoft\Windows\CurrentVersion\Uninstall. Inno Setup names it after the AppId.
 */
export const UNINSTALL_KEY = `${APP_ID}_is1`;
