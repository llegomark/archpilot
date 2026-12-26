# ArchPilot

ArchPilot is a local maintenance dashboard for Arch Linux. It runs a [Blood](https://github.com/anomalyco/blood) server on your machine and opens in a browser. You can see what changed in a package transaction, inspect a failed service, preview cache cleanup, or start an interactive system upgrade with [yay](https://github.com/Jguer/yay).

![ArchPilot showing hardware usage, maintenance checks and a two-week package activity chart with sample data](docs/overview.png)

*The screenshot uses sample data. The running dashboard reads your machine.*

## Run it

Use a regular user account on Arch Linux. You need a [Blood installation](https://github.com/anomalyco/blood#get-started), Clang 16 or newer, Git, GNU Make and a browser. Blood 0.0.23 was tested on x86-64. Its Linux release requires a compatible CPU.

Install any missing build tools and optional maintenance utilities with Arch's package manager.

```sh
sudo pacman -Syu --needed clang git make pacman-contrib fakeroot xdg-terminal-exec
```

After installing Blood, build and start the dashboard from the repository root.

```sh
git clone https://github.com/llegomark/archpilot.git
cd archpilot
export PATH="$HOME/.blood/bin:$PATH"
blood pkg fetch
make run
```

Open [http://127.0.0.1:8787](http://127.0.0.1:8787) in the same machine's browser. Press Ctrl+C in the terminal to stop the server. For subsequent runs, execute `./archpilot` from the project root so the server can find `web/`.

The first build needs network access for Blood packages. The browser interface uses bundled HTML, CSS, JavaScript, icons and fonts. It has no Node.js build step or CDN requests.

## Using ArchPilot

| View | What you can do |
| --- | --- |
| Overview | Inspect CPU, memory, NVIDIA GPU and root filesystem usage. Click a metric for details. Choose a 7, 14 or 30 day chart and select a day to see its events. |
| Packages | Search installed versions, filter orphaned or foreign packages and open package history. Foreign packages include local builds as well as AUR packages. |
| Updates | Check repository versions and open a terminal for a full system upgrade with yay. |
| Services | Filter loaded systemd services by state. Select a failed unit to see its description and copy commands for status and journal inspection. |
| Storage | Inspect mounts and preview how much space you could recover by retaining two cached versions per package. Expand the preview to review filenames. |
| History | Filter installations, upgrades, removals, downgrades and reinstalls. Select an event to see version changes and other packages in the same transaction. |
| Settings | Set the sampling interval, temperature unit and chart period. Preferences stay in your browser. |

**Refresh** reloads local data, including the [pacman](https://man.archlinux.org/man/pacman.8.en) sync database. A zero count can mean that the local database is stale. The Updates view shows the modification date of `core.db` when available.

**Check for updates** runs [checkupdates](https://man.archlinux.org/man/checkupdates.8.en) against configured mirrors using a separate temporary database. The result replaces the local count until you refresh or reload the page. This action needs `pacman-contrib`, `fakeroot` and network access. It can take up to 45 seconds, during which other requests may wait.

## Update with yay

Install [yay](https://github.com/Jguer/yay#installation) separately if you do not already use it. The upgrade button also needs `xdg-terminal-exec`, a configured terminal and an active systemd user session on the desktop. The other views work without yay.

1. Open **Updates**. Choose **Check for updates** for a fresh repository preview. This step is optional.
2. Select **Update with yay**. ArchPilot opens your preferred desktop terminal and asks whether to run `yay -Syu`. Press Enter to cancel or type `y` to continue.
3. Review yay's prompts, including any AUR changes. Enter any required password in the terminal only. Keep the terminal open while the upgrade is running.
4. ArchPilot tracks the session and refreshes package information and history when yay exits. Inspect the terminal output for the final result.

This runs a full system upgrade, including eligible AUR packages according to your yay configuration. The dashboard list contains only repository updates. Searching or filtering the preview does not restrict what yay checks. The button is available even if the local database shows zero updates.

The [upgrade helper](upgrade.blood) launches a fixed command as the current user. The dashboard never receives terminal input, passwords or yay output. A per-user lock prevents duplicate launches. A small status file in `/run/user/<uid>/archpilot-yay.json` stores the launch time and phase so a page reload can resume tracking. If the terminal closes unexpectedly, inspect the package manager state before retrying.

## Scope and limitations

- The server listens on IPv4 loopback only. It has no user authentication. Local processes and other users on the same computer may be able to read the dashboard. Keep it off public networks and run it without elevated privileges.
- Package changes require confirmation in the terminal. Service inspection and cache previews are read-only. The cache preview uses [paccache](https://man.archlinux.org/man/paccache.8.en) in dry-run mode. Copied commands are for manual inspection.
- CPU temperature requires a supported `coretemp` or `k10temp` sensor. GPU readings use the first device returned by `nvidia-smi`. Sampling can wake a discrete GPU. Choose **Manual** in Settings to disable periodic sampling.
- Only the open Overview tab polls hardware. Disk, service, cache and package data update on refresh. The history reader accepts the current UTF-8 `/var/log/pacman.log` up to 16 MiB and excludes command lines. Rotated logs are skipped.
- The chart groups upgrades, downgrades and reinstalls under **Changed**. History preserves each action separately.
- Blood is pre-alpha. Its APIs can change between releases. The dashboard uses local HTTP and is intended for personal use.

## Development

The Blood entry point in [main.blood](main.blood) provides the HTTP application and an explicit route list. [system.blood](system.blood) collects hardware readings and runs fixed argument lists without a shell. [packages.blood](packages.blood), [maintenance.blood](maintenance.blood) and [history.blood](history.blood) handle pacman, systemd, filesystems and package events. The browser UI lives in [web/](web/).

```sh
make verify
```

This runs `blood test`, `blood check`, `blood lint` and the release build. The tests exercise parsers, unavailable inputs, filesystem fixtures, HTTP access rules and terminal confirmation. Tests never run yay. See [Blood's style guide](https://github.com/anomalyco/blood/blob/dev/docs/guide/style.md) and run `blood guide` for the installed compiler's conventions.

The project has no compiler pin. The [lockfile](package.lock) records the verified first-party package revisions. To update the default Blood installation (separate from Arch system updates), refresh the matching dependencies and run verification, use the following command.

```sh
make update
```

This is an explicit upgrade. Review changes to `package.lock` and the [Blood release notes](https://github.com/anomalyco/blood/releases) before committing.

## License

[MIT](LICENSE) © 2026 Mark Anthony Llego. The bundled [Inter font](licenses/inter.txt) and [Lucide icons](licenses/lucide.txt) retain their respective licenses.
