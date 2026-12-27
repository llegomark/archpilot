# ArchPilot 1.0

ArchPilot is a local maintenance dashboard for Arch Linux. It runs a [Blood](https://github.com/anomalyco/blood) server on your machine and opens in a browser. Check upgrade readiness, monitor hardware and processes, review package dependencies and inspect the results of an interactive upgrade with [yay](https://github.com/Jguer/yay).

![ArchPilot showing hardware usage, maintenance checks and a two-week package activity chart with sample data](docs/overview.png)

*The screenshot uses sample data. The running dashboard reads your machine.*

## Signed releases

Download the [latest release](https://github.com/llegomark/archpilot/releases/latest) and [verify its signatures and checksums](https://github.com/llegomark/archpilot/blob/main/docs/releases.md) before use. On x86-64 Arch Linux you can extract the verified `archpilot-1.0.0-linux-x86_64.tar.gz` archive and run `./archpilot` from the extracted directory. Keep the accompanying `web/` directory beside the executable. To build an Arch package, download the checksummed `archpilot-1.0.0.tar.gz` and `PKGBUILD` together, review the recipe and run `makepkg --clean` in their directory with the build tools below.

See the [security policy](SECURITY.md) for safe operation and private reporting.

## Run it from source

Use a regular user account on Arch Linux. You need a [Blood installation](https://github.com/anomalyco/blood#get-started), Clang 16 or newer, Git, GNU Make and a browser. ArchPilot pins [Blood 0.0.24](https://github.com/anomalyco/blood/releases/tag/v0.0.24) and has been tested on x86-64. The Blood compiler requires a compatible CPU.

Install any missing build tools and optional maintenance utilities with Arch's package manager.

```sh
sudo pacman -Syu --needed clang git make pacman-contrib fakeroot xdg-terminal-exec curl procps-ng smartmontools btrfs-progs
```

After installing Blood, build and start the dashboard from the repository root.

```sh
git clone https://github.com/llegomark/archpilot.git
cd archpilot
export PATH="$HOME/.blood/bin:$PATH"
blood toolchain install 0.0.24
blood pkg fetch
make run
```

Open [http://127.0.0.1:8787](http://127.0.0.1:8787) in the same machine's browser. Press Ctrl+C in the terminal to stop the server. For subsequent runs, execute `./archpilot`. The executable locates the bundled assets relative to its own path.

The first build needs network access for Blood packages. The browser interface uses bundled HTML, CSS, JavaScript, icons and fonts. It has no Node.js build step or CDN requests.

## Build an Arch package

Install Arch's `base-devel` group and the toolchain above. From the project root, run `make package` as a regular user. This creates a source archive, a PKGBUILD with the archive's SHA-256 checksum, and a local package in `dist/`. Review the PKGBUILD and package contents before installing. For x86-64, use the following commands.

```sh
pacman -Qlp dist/archpilot-1.0.0-1-x86_64.pkg.tar.zst
sudo pacman -U dist/archpilot-1.0.0-1-x86_64.pkg.tar.zst
archpilot
```

Only the build needs Blood and Clang. Installation adds the executable, browser assets, README and licenses. Start the server manually as your regular user. For a staged installation, run `make build` and then `make install PREFIX=/usr DESTDIR="$PWD/dist/stage"`.

## Using ArchPilot

| View | What you can do |
| --- | --- |
| Overview | Inspect usage, maintenance checks and a 7, 14 or 30 day package chart. Select a date to see its events. |
| Performance | Follow the last 60 samples, network rates per interface, GPU readings, battery charge and health. |
| Processes | Search process names, filter states and sort by lifetime CPU average, resident memory, PID or name. Select a process for details. |
| Packages | Search installed versions and filter orphaned or foreign packages. Follow links to dependencies, virtual providers and reverse dependencies. |
| Updates | Review disk space, the pacman lock, running kernel modules and failed services. Scan configuration file names, load Arch news or check repository and AUR updates independently. |
| Services | Filter loaded services and copy status and journal commands for local inspection. |
| Storage | Inspect mounts and preview cache savings from keeping two versions per package. |
| Diagnostics | Inspect boot timing, slow systemd units, drive health and Btrfs snapshots. |
| History | Search package events, filter actions and inspect transactions across refreshes and restarts. |
| Reports | Review the last 20 ArchPilot upgrades, including new service failures and configuration files, kernel package changes and observed package events. |
| Settings | Choose a sampling interval, temperature unit and chart period. Preferences stay in your browser. |

### Before upgrading

**Refresh** collects local data. The local pacman database can be stale even when it lists zero updates. Review the `core.db` date and run a fresh check when needed. The free-space warnings use 2 GiB for root and 256 MiB for a separate boot mount. They cannot predict the size of an upgrade.

Expand **Configuration files** for paths reported by [pacdiff](https://man.archlinux.org/man/pacdiff.8.en). Copy a suggested comparison command for simple paths if you want to review the differences in a terminal. The dashboard never reads or merges configuration contents.

The following checks use the network only when requested. They run one at a time in a background worker. Results stay in server memory across refreshes. A new upgrade launch clears package previews. Check timestamps before relying on cached results.

- **Check for updates** runs [checkupdates](https://man.archlinux.org/man/checkupdates.8.en) using a separate temporary database. It requires `pacman-contrib`, `fakeroot` and network access.
- **Updates → AUR updates → Check AUR** runs `yay -Qua --color never`. It can send installed foreign package names to the AUR. Some foreign packages are local builds. The preview depends on yay's settings and AUR availability.
- **Load news** uses curl and Blood's XML parser to read the [official Arch feed](https://archlinux.org/feeds/news/). Highlighting uses keywords in headlines. Read the announcements to decide which apply to your machine.

Package checks time out after 45 seconds. An active check can delay shutdown until it finishes.

## Update with yay

Install [yay](https://github.com/Jguer/yay#installation) separately if you do not already use it. The upgrade button also needs `xdg-terminal-exec`, a configured terminal and an active systemd user session on the desktop. The other views work without yay.

1. Open **Updates**. Choose **Check for updates** for a fresh repository preview. This step is optional.
2. Select **Update with yay**. ArchPilot opens your preferred desktop terminal and asks whether to run `yay -Syu`. Press Enter to cancel or type `y` to continue.
3. Review yay's prompts, including any AUR changes. Enter any required password in the terminal only. Keep the terminal open while the upgrade is running.
4. ArchPilot refreshes package data when yay exits. Open **Reports** to review changes. If yay fails, the report still shows observed package events. Check the terminal for the final result.

This runs a full system upgrade, including eligible AUR packages according to your yay configuration. The repository and AUR lists are independent previews. Searching or filtering the preview does not restrict what yay checks. The button is available even if the local database shows zero updates.

The [upgrade helper](upgrade.blood) launches a fixed command as the current user. The dashboard never receives terminal input, passwords or yay output. A per-user lock prevents duplicate launches. A small status file in `/run/user/<uid>/archpilot-yay.json` stores the launch time and phase so a page reload can resume tracking. If the terminal closes unexpectedly, inspect the package manager state before retrying.

## Data and limitations

- The server listens on IPv4 loopback only and has no user authentication. Other local processes and users on this machine may be able to read the dashboard. Run it without elevated privileges and keep it off public networks. Blood is pre-alpha.
- ArchPilot writes private JSON files under `$XDG_STATE_HOME/archpilot` or `~/.local/state/archpilot`. `history.json` retains up to 25,000 sanitized package events. `reports.json` retains up to 20 sessions. Each file is limited to 16 MiB. To clear records, stop the server and remove those files. The next refresh can reimport events still in pacman's logs.
- History reads UTF-8 `/var/log/pacman.log` and can import the most recent `.1` or `.1.gz` rotation at first use. Each input is limited to 16 MiB after decompression. History can have gaps if several rotations occur between refreshes. Commands, hook output, process arguments and terminal input are excluded.
- Reports compare service states and pending configuration paths before and after yay. Changes during the session may have other causes. Missing data is marked as unknown. A rotation during the upgrade can make package changes unavailable. An interrupted terminal can leave an incomplete report.
- Hardware polling runs only on visible Overview and Performance pages. The Processes view refreshes independently on the same interval. Manual mode stops all periodic sampling. Network charts sum non-loopback interfaces, which can include overlapping virtual devices. Chart history stays in the tab.
- CPU temperature uses `coretemp` or `k10temp`. NVIDIA uses `nvidia-smi`, which can wake a discrete GPU. AMD and Intel readings depend on the DRM and hwmon files available in sysfs. The first GPU supplies the overview chart. Battery health is full capacity divided by design capacity.
- [Boot times](https://man.archlinux.org/man/systemd-analyze.1.en) can overlap. [SMART](https://man.archlinux.org/man/smartctl.8.en) checks cover up to eight NVMe and sd devices. [Btrfs snapshots](https://man.archlinux.org/man/btrfs-subvolume.8.en) are listed for the root filesystem. Device and subvolume access may be restricted. ArchPilot leaves these checks unavailable when permissions are insufficient.
- Package cache previews use [paccache](https://man.archlinux.org/man/paccache.8.en) in dry-run mode. Package upgrades always require confirmation in a terminal.

## Development

The [HTTP application](main.blood) uses explicit routes, fixed local commands and same-origin checks. [Background checks](checks.blood) use a scoped task and bounded channel. [Monitoring](monitor.blood), [readiness](readiness.blood) and [diagnostics](diagnostics.blood) use typed JSON records. [History](history.blood) and [reports](reports.blood) share [atomic storage](state.blood). Browser code lives in [web/](web/).

```sh
make verify
make smoke
```

`make verify` runs Blood tests, type and ownership checks, lint and a release build. `make smoke` uses Python 3 to run the built server from another directory and exercise its local collectors with temporary state. Port 8787 must be free. Tests never launch yay.

For browser tests, install Node.js, Playwright and axe-core separately from the app. Run the following from the repository root.

```sh
tools=$(mktemp -d)
npm install --prefix "$tools" playwright axe-core
"$tools/node_modules/.bin/playwright" install chromium
NODE_PATH="$tools/node_modules" make browser-test
```

Set `CHROME_PATH` to use an existing Chromium executable instead of downloading Chromium. The tests intercept browser requests with fixtures, exercise keyboard actions and run automated accessibility checks at desktop and mobile widths. For coding conventions, see [Blood's skill](https://github.com/anomalyco/blood/blob/v0.0.24/skills/blood/SKILL.md) and run `blood guide style`.

For releases, update the workflow's compiler version, archive digest and bundled Blood notices alongside the toolchain pin. See the [release checklist](https://github.com/llegomark/archpilot/blob/main/docs/releases.md#publishing).

The [manifest](package.blood) selects the compiler for this repository. The [lockfile](package.lock) records the matching first-party package revisions. Installing the pinned version leaves your default compiler unchanged.

To upgrade Blood and verify ArchPilot with the new compiler, run the following command.

```sh
make update
```

This updates your default Blood installation, advances the project pin if the default is newer, refreshes dependencies and runs `make verify`. Review the [Blood release notes](https://github.com/anomalyco/blood/releases) and changes to `package.blood` and `package.lock` before committing.

## License

[MIT](LICENSE) © 2026 Mark Anthony Llego. The bundled [Inter font](licenses/inter.txt) and [Lucide icons](licenses/lucide.txt) retain their respective licenses. Compiled releases also include [Blood and its third-party notices](licenses/blood/THIRD-PARTY-NOTICES.md).
