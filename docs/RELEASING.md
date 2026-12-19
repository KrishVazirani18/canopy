# Releasing Canopy

How a new version of Canopy gets to the people who use it. Everything is one command; this page says what it does and what to do when something goes wrong.

## What a release is

Three files on a GitHub release of `KrishVazirani18/canopy`:

| File | Who uses it |
| --- | --- |
| `Canopy.dmg` | A person downloading Canopy. Always this name, so the link `https://github.com/KrishVazirani18/canopy/releases/latest/download/Canopy.dmg` always gets the newest one. |
| `Canopy-<version>-mac.zip` | A running Canopy, to update itself. |
| `latest.json` | A running Canopy, to find out there is an update: the version, the zip's address, size and SHA-256, and the oldest version still allowed to run. |

Every Canopy checks `latest.json` a minute after it opens, every hour, and when the Mac wakes or its window comes back to the front (at most every half hour). It downloads a newer version in the background, checks it, and installs it when the person presses "Restart to update" or next quits. It never restarts while a chat is working.

The app runs on Apple silicon and Intel Macs (one universal build), macOS 13 or newer, and on Windows 10 (1809) and 11, on x64 and Arm PCs (see "Windows").

## A normal release

```
npm run release -- patch
```

`patch` takes 0.1.0 to 0.1.1. Use `minor` (0.2.0), `major` (1.0.0) or a full version (`0.3.0`) instead when that is what you mean.

It needs: a Mac, about 3 GB of free disk, nothing uncommitted, and `gh` signed in. It takes about two minutes and does this:

1. Runs the tests.
2. Builds `Canopy.app` and has the app check itself (it starts in a throwaway data folder and confirms the terminal, Code Mode, the plugins and the updater all work inside the bundle). A build that fails a check is never published.
3. Makes the three files in `dist/release/`.
4. Drafts the release notes from the commits since the last release: `feat` commits under New, `fix` under Fixed, `perf` under Faster. To write your own, put them in a file and add `--notes-file notes.md`.
5. Writes the version into `package.json`, commits `release: v0.1.1`, tags it, and publishes the release with `gh`.

To see everything it would do without publishing: add `--dry-run`. That builds all the files and stops; no commit, no tag, nothing online.

For 0.1.6, set `CANOPY_RELEASE_FILM` to the approved MP4 when building the release. The installer and updater carry the video inside the signed app so it can play offline.

## A required release

When everyone has to update (a fix they must not go without, or a change the old version cannot work with):

```
npm run release -- patch --required "This update fixes sign-in. Restart to continue."
```

The words are what people read, so write them plainly: what the update is for, in one or two short sentences.

What happens on their side: any Canopy older than this release shows "Update required" over the whole window, with your words and one button. The button downloads the update, installs it and restarts. If chats are working it waits for them to finish first.

Three things worth knowing:

- It stays required. Later ordinary releases carry the same floor forward, so someone who opens a months-old Canopy is still asked to update.
- It never locks anyone out by accident. The screen only appears after Canopy has read the feed in that session, so being offline changes nothing, and if the download fails the screen offers "Not now".
- You cannot take it back for people who already updated, but you can lift it for the rest: see "A release went wrong".

## A release went wrong

Canopy only ever moves forward: it installs a version newer than the one it has. So the fix for a bad release is a newer good one.

**First, stop more people getting it** (takes effect within the hour, as each Canopy next checks):

```
gh release edit v0.1.2 --repo KrishVazirani18/canopy --prerelease
```

GitHub's "latest" then points at the release before, and so do the download link and the update feed. People who have not updated yet stay where they are. Deleting the release does the same: `gh release delete v0.1.2 --repo KrishVazirani18/canopy --cleanup-tag`.

A Canopy that already downloaded the bad version and is waiting to install it puts it aside at its next check: it only ever installs exactly what the last feed it read offers (the same version and the same zip checksum), and it checks that again right before the swap. So once the feed points elsewhere, that copy is removed and never installed, on restart or on quit. A Canopy that is offline until it quits cannot hear this; the fix-forward release below is what reaches it.

**Older Canopys holding the bad version.** Canopy 0.1.5 and older keep whatever they downloaded, even after the feed goes back, and install it the next time they restart or quit. Pulling the release does not reach them. What does:

1. Release the fix as a *newer* version as soon as you can (`npm run release -- patch`), rather than only pulling the bad one. An older Canopy that checks and sees a newer version downloads it, and that replaces the bad copy it was holding. Keep the fix's number above the bad one: never reuse it.
2. If the bad version cannot run at all, make the fix required (`--required "..."`), so those who already installed it, and are on it now, are moved off it at once.
3. Anyone who writes in before the fix is out can drop the waiting copy by hand, before quitting Canopy: in Terminal, `rm -rf ~/Library/Application\ Support/Canopy/updates/0.1.2` (the bad version's number), then quit and reopen Canopy. With the copy gone, quitting installs nothing. If it was installed already and does not start, Canopy puts the old one back by itself (below).

**Then get the people who did update onto something good.** Undo the change in git (`git revert <commit>`), and release again with the next number:

```
npm run release -- patch
```

**If the bad release was a required one** and you marked it prerelease, the feed people read is the one from the release before, with the floor it had. Nothing more to do.

**What Canopy does on its own.** After "Restart to update", the old app is kept until the new one has opened its window. If the new one does not start, the old one is put back and opened again, and the person sees one line saying so. That version is then not downloaded again by itself, on any later launch, even when it is required: the "Update required" screen says it didn't start and offers Try Again, and only that press (or Check for Updates in Settings) tries it again. A newer version is taken as usual. After an update installed on quit, the old app is kept in `~/Library/Application Support/Canopy/updates/previous` until the new one has started once.

## Rehearse an update

To watch an update happen without publishing anything. This uses a copy of Canopy in a temporary folder with its own data, so your own Canopy is not touched.

```
# 1. Build the version to update from, and install it somewhere throwaway
npm run release -- 0.1.0 --dry-run --out /tmp/canopy-rehearsal/base
mkdir -p /tmp/Applications-test
ditto -x -k /tmp/canopy-rehearsal/base/Canopy-0.1.0-mac.zip /tmp/Applications-test

# 2. Build the version to update to (add --required "..." to rehearse a required update)
npm run release -- 0.1.1 --dry-run --out /tmp/canopy-rehearsal/feed --previous-feed /tmp/canopy-rehearsal/base/latest.json

# 3. Serve that folder, and open the old version pointed at it
python3 -m http.server 18765 --bind 127.0.0.1 -d /tmp/canopy-rehearsal/feed &
open -n /tmp/Applications-test/Canopy.app --env CANOPY_USER_DATA=/tmp/canopy-rehearsal/data \
  --env CANOPY_UPDATE_FEED=http://127.0.0.1:18765/latest.json
```

Within a few seconds the sidebar shows "Update ready". What it did is in `/tmp/canopy-rehearsal/data/canopy.log` (lines starting `update:`) and `/tmp/canopy-rehearsal/data/updates/swap.log`.

`CANOPY_UPDATE_FEED` only accepts an address on this Mac (127.0.0.1 or localhost). `CANOPY_UPDATE_INSTALL_PATH` names a different copy to replace than the one running, if you need that.

## Signing

Releases are signed with the Developer ID "Developer ID Application: Krish Vazirani (99BZGU2598)" and notarized by Apple, so Canopy opens with no warning. The certificate and its private key are in the login keychain; Apple's notary credentials are the keychain profile `canopy` (`xcrun notarytool store-credentials canopy`). Set these before a release:

```
export CANOPY_SIGN_IDENTITY="Developer ID Application: Krish Vazirani (99BZGU2598)"
export APPLE_KEYCHAIN_PROFILE="canopy"
export CANOPY_BUILD_CONFIG="/path/to/build-config.json"
npm run release -- patch
```

`CANOPY_BUILD_CONFIG` names the file with the project's sign-in and stats values (the four in `src/build-config.mjs`). They are not secrets, but they are the project's, so they are kept outside the repository and written into the build only when a release is made. Without them a release stops: a Canopy with no Google sign-in and no usage stats must never go out by mistake. The app checks itself for both before anything is published.

The build then signs the app with the hardened runtime, has Apple notarize it (usually a few minutes), staples the ticket, and does the same for the disk image. Without `CANOPY_SIGN_IDENTITY` the build falls back to an ad hoc signature, and macOS asks people to allow the app once under Privacy & Security; don't publish one of those.

A signed Canopy only accepts updates signed by the same team, which is checked before anything is installed. The certificate expires on 2027-12-22: renew it before then in the Apple developer account, and keep the private key backed up, since a new key means a new certificate.

## Windows

The same release carries the Windows app. It is built on a Windows machine, by GitHub, after the Mac release is published, so a release is two steps:

1. On the Mac, `npm run release -- patch` as always. The feed it publishes keeps the Windows entry of the release before, so Windows PCs stay where they are until step 2 (they are never offered, or required to take, a version whose Windows app is not there yet).
2. Run the **Release for Windows** workflow (Actions tab, Run workflow) with the version, and "dry run" unticked. About 25 minutes. Nothing else starts it: the tag `npm run release` pushes does not, so a Mac release never publishes a Windows app by itself.

```
gh workflow run release-windows.yml -f version=0.1.6 -f dry_run=false
```

**Which code it builds.** The release's own commit, and only that: the tag `v0.1.6` that `npm run release` made and pushed, or, when the tag is not here, the commit named with `-f commit=<full SHA>`; and `package.json` there must say `0.1.6`. Otherwise it stops before building. A dry run builds whatever it is given (the branch it is run on, when there is no tag), says so as a warning on the run, and publishes nothing.

**What sees the secrets.** `CANOPY_RELEASE_TOKEN` is only in the two jobs that install nothing (`release`, which downloads the feed, and `publish`, which uploads the files): `npm ci` and Chocolatey never run on a machine that has it. The signing secrets go only to the build step, which signs and deletes the `.pfx` when it ends; the app checking itself there is started without them. That step does run the installed packages' code (Electron's packager, node-pty), so a malicious package in the lockfile could read the signing secrets: the lockfile is what guards them.

It builds the app for x64 and for Arm PCs (`scripts/release-windows.mjs`), each on a PC of its own kind (GitHub's `windows-latest` and `windows-11-arm`) where it checks itself before it is kept, makes the installers with Inno Setup, and adds five files to the release:

| File | Who uses it |
| --- | --- |
| `Canopy-Setup.exe` | A person on Windows (x64, and Arm PCs, which run it under emulation). Always this name: `https://github.com/KrishVazirani18/canopy/releases/latest/download/Canopy-Setup.exe`. |
| `Canopy-Setup-arm64.exe` | A person with an Arm PC (Snapdragon laptops), for the native app. |
| `Canopy-<version>-win-x64.zip`, `-win-arm64.zip` | A running Canopy on Windows, to update itself: the installed folder, zipped. |
| `latest.json` | Replaced by the same feed with a `windows` entry: `{ version, x64: { url, sha256, size }, arm64 }`. Macs never read it, so the Macs in the field see exactly what they saw before. |

The installer installs for the person only, with no administrator, into `%LOCALAPPDATA%\Programs\Canopy`; adds Canopy to the Start menu and to Settings > Apps > Installed apps (with an uninstaller); and opens Canopy. From then on Canopy updates itself, as on the Mac: it checks the feed, downloads the zip in the background, checks its SHA-256, size, version and signature, and installs on "Restart to update" or when it is next quit, never in the middle of a chat. A small PowerShell helper (`src/core/app-update-swap.ps1`) waits for Canopy to exit, swaps the folder, opens the new one, and puts the old one back if it does not start. A required release works the same way on Windows once its Windows app is added. Before installing, every file of the new folder is checked: programs and libraries by their signature, `app.asar` by `Canopy.exe` (ASAR integrity), and everything else (Electron's data files, the plugins and node-pty in `app.asar.unpacked`) against the SHA-256 the build listed in `build.json` inside `app.asar`. Downloads are kept in `%LOCALAPPDATA%\Canopy\updates`; what the helper did is in `swap.log` there. If the PC shuts down in the moment between the helper's two renames, the helper puts the old Canopy back at the next sign-in (a RunOnce entry it removes once the folder is whole). Uninstalling removes downloaded updates wherever they are (`%LOCALAPPDATA%\Canopy\updates`, or `Canopy.updates` beside the app).

As a dry run (the default) the workflow only builds and keeps the files as the run's artifacts; with dry run unticked and no `CANOPY_RELEASE_TOKEN` secret it stops before building. The secret is a fine-grained GitHub token with Contents read and write on `KrishVazirani18/canopy` only.

**A release went wrong on Windows.** Same as the Mac: mark the release prerelease (both platforms follow `latest`), then release a newer good one. Running the workflow again for a version replaces its Windows files (`--clobber`).

**Every push and pull request** runs the typecheck, the tests and the interface build on macOS and on Windows (`.github/workflows/ci.yml`; a skipped test fails the run unless it is for the other system). **Every push to `main`** also runs `.github/workflows/windows.yml`, for x64 and Arm PCs: it builds the app, has it check itself, makes `Canopy-Setup.exe`, installs it silently, opens Canopy and takes a screenshot, then (on x64) rehearses an update (builds the next patch version, serves its feed on 127.0.0.1, lets the installed Canopy download it and quit, and checks the helper put it in place, Installed apps says so, and the new Canopy started and let the old one go), and uninstalls it. The screenshots, installer and logs (`canopy-update.log`, `swap.log`) are in the run's artifacts (`gh run download <id> -n windows-app`).

**Rehearse an update on Windows** (on a Windows PC): build two versions with `node scripts/release-windows.mjs --version 0.1.0 --arch x64 --out C:\r\base` and `... --version 0.1.1 ... --out C:\r\feed --feed <a latest.json with version 0.1.1>`, install `C:\r\base\Canopy-Setup.exe`, serve `C:\r\feed` with `python -m http.server 18765 --bind 127.0.0.1`, and open Canopy with `CANOPY_USER_DATA` and `CANOPY_UPDATE_FEED=http://127.0.0.1:18765/latest.json` set. Put `CANOPY_USER_DATA` on the same drive as `%LOCALAPPDATA%` (where Canopy is installed): downloads are kept in it, and the helper's swap renames folders, which Windows does only within a drive. On another drive Canopy keeps them beside the app instead (`%LOCALAPPDATA%\Programs\Canopy.updates`), so look for `swap.log` there.

### Signing on Windows

Unsigned, Windows SmartScreen shows "Windows protected your PC" the first time Canopy-Setup.exe is opened (More info > Run anyway), and the publisher reads "Unknown". Signing removes the unknown publisher at once; SmartScreen's warning goes once enough people have run the signed app (reputation builds per certificate, faster for an organisation with history). Set one of these as the workflow's secrets and variables, and the build signs every program and library in the app, the installer and its uninstaller, timestamped:

| Way | Cost | Set |
| --- | --- | --- |
| **Azure Trusted Signing** (recommended) | about $10 a month (Basic). Microsoft verifies the person or company (individuals in the US and Canada; companies with 3+ years of history elsewhere). The certificate lives with Microsoft and renews itself every few days; nothing to keep safe but the Azure app's secret. | secrets `AZURE_CLIENT_ID`, `AZURE_CLIENT_SECRET`, `AZURE_TENANT_ID`; variables `TRUSTED_SIGNING_ENDPOINT` (like `https://eus.codesigning.azure.net`), `TRUSTED_SIGNING_ACCOUNT`, `TRUSTED_SIGNING_PROFILE` |
| An OV code signing certificate as a .pfx | about $200 to $400 a year (Sectigo, SSL.com, DigiCert). Since June 2023 new certificates come on a hardware token or a cloud HSM, so a plain .pfx is mostly for older ones. | secrets `WINDOWS_CERT_PFX_BASE64` (the .pfx, base64) and `WINDOWS_CERT_PASSWORD` |
| An EV certificate, or a cloud HSM (DigiCert KeyLocker, SSL.com eSigner) | about $300 to $600 a year. Needs its own client on the build machine; then name the certificate by thumbprint. | `CANOPY_WIN_CERT_SHA1` in the environment of a self-hosted runner |

Locally (on a Windows PC) the same environment variables apply: `CANOPY_WIN_SIGN_DLIB` and `CANOPY_WIN_SIGN_METADATA` for Trusted Signing, `CANOPY_WIN_CERT_FILE` and `CANOPY_WIN_CERT_PASSWORD` for a .pfx, `CANOPY_WIN_CERT_SHA1` for the store; `CANOPY_SIGNTOOL` if signtool.exe is not in the Windows SDK (`scripts/lib/win-sign.mjs`).

A signed Canopy only accepts updates signed by the same publisher (the certificate's subject, which stays the same when Trusted Signing renews the certificate), checked before anything is installed. An unsigned Canopy accepts a signed update, so turning signing on later is an ordinary release. Changing publisher name (from a person to a company) means the people on the old one download the new installer once.

## Where things are

| | |
| --- | --- |
| `src/app-info.mjs` | The app's id and the repository releases go to. Change either here, nowhere else. |
| `scripts/release.mjs` | The release command. |
| `scripts/build-app.mjs` | Builds `Canopy.app`: what goes in, the signing. `npm run build:app` runs it alone. |
| `scripts/make-dmg.mjs` | Builds `Canopy.dmg` with the approved window. `npm run build:dmg` runs it alone. |
| `assets/dmg/` | The disk image's design. After changing `background.html`, run `node scripts/dmg-background.mjs`. |
| `src/core/app-update.mjs` | The updater inside the app. `src/core/app-update-swap.sh` is the helper that swaps the app. |
| `src/selftest.mjs` | The checks the built app runs on itself (on Mac and Windows). |
| `scripts/release-windows.mjs` | The Windows half of a release; `.github/workflows/release-windows.yml` runs it. |
| `scripts/make-installer.mjs` | Builds `Canopy-Setup.exe` with Inno Setup: what the installer does, and why Inno Setup. |
| `scripts/lib/win-sign.mjs` | Authenticode signing, switched on by the environment. |
| `src/core/app-update-swap.ps1` | The helper that swaps the app on Windows. |
| `assets/Canopy.ico` | The Windows icon, made by `npm run icon` from `assets/icon.svg`. |
