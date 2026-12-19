# Canopy's update helper on Windows (run by src/core/app-update.mjs; app-update-swap.sh is the Mac's). It waits for
# Canopy to quit, renames the old Canopy folder aside, renames the new one into its place, and, when asked, opens it
# again. Both moves are renames, so there is never half an app where Canopy should be. The old folder is kept until
# the new Canopy has started: if it does not start, the old one is put back and opened instead.
#
# It runs as `powershell -EncodedCommand`, and reads what to do from one environment variable, CANOPY_SWAP, a JSON
# object (src/core/app-update.mjs, winJob):
#
#   pid            the running Canopy: nothing is touched until it has gone
#   target         where Canopy is installed (%LOCALAPPDATA%\Programs\Canopy)
#   staged         the new Canopy folder, already unpacked and checked
#   previous       where the old one is kept until the new one has started
#   started        written by a Canopy that got as far as showing its window: {"version":"…",…}
#   result         what happened, for the next Canopy to read: {"ok":true|false,"version":"…","reason":"…"}. Written
#                  before the new Canopy is opened, so that Canopy itself can say it was updated; written again, as a
#                  failure, only when the old one has to be put back
#   version        the version being installed; from: the version it replaces
#   relaunch       1: open the new Canopy and wait for it to start (Restart to update). 0: Canopy was quit, so the new
#                  one is only put in place; it confirms itself the next time it is opened
#   exe            the program in the folder (Canopy.exe)
#   uninstallKey   the installer's entry under Installed apps, whose version is kept in step with what is installed
#   log            where it writes what it does (updates\swap.log), a line at a time, so a helper that is still
#                  waiting can be read
#   mark           written as the first thing it does (updates\helper-started): Canopy waits for it, or for the
#                  launcher to end, before it exits
#   repairKey      a key under HKCU where, just before the first rename, it leaves itself and this job, and
#   repairName     the RunOnce entry that runs it from there at the next sign-in (repairCommand: what that runs).
#   repairCommand  The PC can shut down, or the helper be stopped, between the two renames, when Canopy's folder is not
#                  there at all and Canopy cannot be opened to put it right. Run from the key, the helper only puts the
#                  old folder back if Canopy's is missing (result 'interrupted'), and removes the key and the entry;
#                  run again, it finds nothing to do. Once the folder is whole again it removes them itself.
#
# Unlike macOS, Windows will not rename a folder while a program inside it runs, so it also waits for everything
# started from the folder (Canopy run as Node for Code Mode, the terminal's console host) to end, and stops what is
# still there after twenty seconds: those are Canopy's own helpers, which would have ended with it.
#
# Everything it says goes to updates\swap.log, and so does anything that goes wrong in it (the trap below).
$ErrorActionPreference = 'Continue'
$ProgressPreference = 'SilentlyContinue'

# Started by Canopy, the job and this script are in the environment. Run at sign-in from the repair key (Set-Repair),
# the script there starts by saying which key it is, and the job is beside it.
$Swap = $env:CANOPY_SWAP; $Self = $env:CANOPY_SWAP_SCRIPT
$Repairing = -not $Swap -and (Test-Path variable:RepairFrom)
if ($Repairing) { $Swap = (Get-ItemProperty -LiteralPath $RepairFrom -ErrorAction SilentlyContinue).Job }
$job = $Swap | ConvertFrom-Json
if (-not $job) { exit 0 } # a repair whose key is gone: it was done
Remove-Item Env:CANOPY_SWAP, Env:CANOPY_SWAP_SCRIPT -ErrorAction SilentlyContinue # the new Canopy is opened from here: it must not inherit them
$CanopyPid = [int]$job.pid; $Target = $job.target; $Staged = $job.staged; $Previous = $job.previous
$Started = $job.started; $Result = $job.result; $Version = $job.version; $From = $job.from
$Relaunch = $job.relaunch -eq '1'; $Exe = $job.exe; $UninstallKey = $job.uninstallKey; $Log = $job.log
$RepairKey = if ($job.repairKey) { "HKCU:\$($job.repairKey)" } else { $null }
$RunOnce = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\RunOnce'
if ($job.mark -and -not $Repairing) { try { [IO.File]::WriteAllText($job.mark, "$PID") } catch { } }

function Say($message) {
  $line = '{0} {1}' -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'), $message
  if ($Log) { try { [IO.File]::AppendAllText($Log, "$line`r`n") } catch { } } else { Write-Output $line }
}
trap { Say "error: $_"; continue }

# reason is always one of this script's own words, and the version was checked before it got here: both are safe in
# JSON. Written without a byte-order mark, which JSON.parse would refuse.
function Write-Result($ok, $reason) {
  $at = [DateTimeOffset]::UtcNow.ToUnixTimeSeconds()
  $json = '{"ok":' + $ok + ',"version":"' + $Version + '","reason":"' + $reason + '","at":' + $at + '}'
  try {
    [IO.File]::WriteAllText("$Result.tmp", $json)
    Move-Item -LiteralPath "$Result.tmp" -Destination $Result -Force -ErrorAction Stop
  } catch { Say "could not write the result: $_" }
}

# The processes running from the Canopy folder. Compared as plain text: a path is not a pattern.
function Get-Running {
  $prefix = $Target.TrimEnd('\') + '\'
  @(Get-Process -ErrorAction SilentlyContinue | Where-Object { $_.Path -and $_.Path.StartsWith($prefix, [StringComparison]::OrdinalIgnoreCase) })
}

# Like opening it from the Start menu: its own process, not a child of this one. A copy under test keeps its settings
# (the CANOPY_* variables it was started with), which it inherits from here. It starts in the home folder, never in
# its own: a folder a process is in cannot be renamed, and the next update renames Canopy's.
function Open-Canopy {
  try { Start-Process -FilePath (Join-Path $Target $Exe) -ArgumentList '--canopy-reopen' -WorkingDirectory $HOME -ErrorAction Stop | Out-Null; return $true }
  catch { Say "could not open Canopy: $_"; return $false }
}

# A rename, tried for ten seconds: an antivirus scan or the search indexer can hold a file in the folder for a moment.
function Move-Folder($from, $to) {
  for ($i = 0; $i -lt 20; $i++) {
    try { [IO.Directory]::Move($from, $to); return $true } catch { $last = $_; Start-Sleep -Milliseconds 500 }
  }
  Say "could not move $from to ${to}: $last"
  return $false
}

function Remove-Folder($path) { if (Test-Path -LiteralPath $path) { Remove-Item -LiteralPath $path -Recurse -Force -ErrorAction SilentlyContinue } }

# What Installed apps shows for Canopy, kept at the version that is really there.
function Set-ListedVersion($v) {
  if (-not $UninstallKey -or -not $v) { return }
  $key = "HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\$UninstallKey"
  if (Test-Path -LiteralPath $key) { Set-ItemProperty -LiteralPath $key -Name DisplayVersion -Value $v -ErrorAction SilentlyContinue }
}

# Just before the first rename: what puts the old Canopy back at the next sign-in, should this never get to the second.
function Set-Repair {
  if (-not $RepairKey -or -not $job.repairName -or -not $job.repairCommand -or -not $Self) { return }
  try {
    New-Item -Path $RepairKey -Force -ErrorAction Stop | Out-Null
    $from = "`$RepairFrom = '" + $RepairKey.Replace("'", "''") + "'`n"
    Set-ItemProperty -LiteralPath $RepairKey -Name Script -Value ($from + $Self) -ErrorAction Stop
    Set-ItemProperty -LiteralPath $RepairKey -Name Job -Value $Swap -ErrorAction Stop
    if (-not (Test-Path -LiteralPath $RunOnce)) { New-Item -Path $RunOnce -Force | Out-Null }
    Set-ItemProperty -LiteralPath $RunOnce -Name $job.repairName -Value $job.repairCommand -ErrorAction Stop
  } catch { Say "could not leave a repair for the next sign-in: $_" }
}

# Once Canopy's folder is whole again (the new one, or the old one put back): nothing is left to repair.
function Clear-Repair {
  if (-not $RepairKey) { return }
  if ($job.repairName) { Remove-ItemProperty -LiteralPath $RunOnce -Name $job.repairName -ErrorAction SilentlyContinue }
  Remove-Item -LiteralPath $RepairKey -Recurse -Force -ErrorAction SilentlyContinue
  $parent = Get-Item -LiteralPath (Split-Path -Parent $RepairKey) -ErrorAction SilentlyContinue # HKCU\Software\Canopy, if empty
  if ($parent -and $parent.SubKeyCount -eq 0 -and $parent.ValueCount -eq 0) { Remove-Item -LiteralPath $parent.PSPath -Force -ErrorAction SilentlyContinue }
}

# At sign-in, after a swap that was cut short: the old Canopy goes back only where there is no Canopy folder at all.
function Repair-Install {
  if (Test-Path -LiteralPath $Target) { Say 'Canopy''s folder is there: nothing to repair' }
  elseif (Test-Path -LiteralPath (Join-Path $Previous $Exe)) {
    if (Move-Folder $Previous $Target) {
      Say "the update to $Version was cut short: the old Canopy is back at $Target"
      Set-ListedVersion $From
      Write-Result 'false' 'interrupted'
    }
  } else { Say "the update to $Version was cut short, and there is no old Canopy at $Previous to put back" }
  Remove-Folder "$Target.failed"
}

function Undo-Update($reason) {
  Say "the new Canopy did not start ($reason): putting the old one back"
  Get-Running | Stop-Process -Force -ErrorAction SilentlyContinue
  Start-Sleep -Seconds 1
  $failed = "$Target.failed"
  Remove-Folder $failed
  if (Move-Folder $Target $failed) {
    if (Move-Folder $Previous $Target) {
      Clear-Repair
      Remove-Folder $failed
      Set-ListedVersion $From
      Write-Result 'false' $reason
      if (-not (Open-Canopy)) { Say 'the old Canopy could not be opened either' }
      exit 0
    }
    [void](Move-Folder $failed $Target) # the new one stays rather than nothing at all
  }
  if (Test-Path -LiteralPath $Target) { Clear-Repair }
  Say "could not put the old Canopy back: it is at $Previous"
  Write-Result 'false' $reason
  exit 0
}

if ($Repairing) { Say "repairing at sign-in"; Repair-Install; Clear-Repair; exit 0 }

Say "update to ${Version}: waiting for Canopy (pid $CanopyPid) to quit"
$waited = 0
while (Get-Process -Id $CanopyPid -ErrorAction SilentlyContinue) {
  $waited++
  if ($waited -gt 600) { Say 'Canopy is still running after two minutes: nothing changed'; Write-Result 'false' 'still-running'; exit 0 }
  Start-Sleep -Milliseconds 200
}
$waited = 0
while ((Get-Running).Count -gt 0) {
  $waited++
  if ($waited -eq 20) {
    Say "still running from the Canopy folder: $((Get-Running | ForEach-Object { $_.ProcessName }) -join ', '). Stopping them"
    Get-Running | Stop-Process -Force -ErrorAction SilentlyContinue
  }
  if ($waited -gt 30) { Say 'Canopy''s folder is still in use: nothing changed'; Write-Result 'false' 'still-running'; exit 0 }
  Start-Sleep -Seconds 1
}

if (-not (Test-Path -LiteralPath (Join-Path $Staged $Exe))) { Say "nothing to install at $Staged"; Write-Result 'false' 'nothing-staged'; exit 0 }
if (-not (Test-Path -LiteralPath (Join-Path $Target $Exe))) { Say "Canopy is no longer at ${Target}: nothing changed"; Write-Result 'false' 'moved'; exit 0 }

Remove-Folder $Previous
New-Item -ItemType Directory -Force -Path (Split-Path -Parent $Previous) | Out-Null
Set-Repair
if (-not (Move-Folder $Target $Previous)) { Clear-Repair; Say 'could not move the old Canopy aside: nothing changed'; Write-Result 'false' 'not-allowed'; exit 0 }
if (-not (Move-Folder $Staged $Target)) {
  Say 'could not move the new Canopy into place: putting the old one back'
  if (Move-Folder $Previous $Target) { Clear-Repair }
  Write-Result 'false' 'not-allowed'
  if ($Relaunch) { [void](Open-Canopy) }
  exit 0
}
Say "Canopy $Version is in place at $Target"
Set-ListedVersion $Version
Write-Result 'true' 'installed'

# Restart to update: kept until the new Canopy has started, since putting the old one back renames twice again.
if (-not $Relaunch) { Clear-Repair; exit 0 }

Remove-Item -LiteralPath $Started -Force -ErrorAction SilentlyContinue
if (-not (Open-Canopy)) { Undo-Update 'could-not-open' }

# Started means it wrote started.json with its own version (it does once its window is up). Ninety seconds at most;
# sooner when no process of it is left, which is a Canopy that quit or crashed on the way up.
$mark = '"version":"' + $Version + '"'
$waited = 0; $gone = 0
while ($waited -lt 450) {
  if ((Test-Path -LiteralPath $Started) -and ((Get-Content -LiteralPath $Started -Raw -ErrorAction SilentlyContinue) -like "*$mark*")) {
    Say "Canopy $Version started"
    Clear-Repair
    Remove-Folder $Previous
    exit 0
  }
  if ($waited -gt 50 -and ($waited % 10) -eq 0) {
    if ((Get-Running).Count -eq 0) { $gone++ } else { $gone = 0 }
    if ($gone -ge 3) { Undo-Update 'quit-on-start' }
  }
  $waited++
  Start-Sleep -Milliseconds 200
}
Undo-Update 'did-not-start'
