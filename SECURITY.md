# ArchPilot security policy

## Reporting a vulnerability

[Report a vulnerability privately on GitHub](https://github.com/llegomark/archpilot/security/advisories/new). Keep security-sensitive details out of public issues, pull requests and discussions until a fix is available.

Include the ArchPilot version or commit, how you installed it, relevant system versions, the expected and observed behavior, and the impact. Minimal reproduction steps using synthetic data are helpful. Redact credentials, personal paths, hostnames and other identifying data. Logs, process lists, package history and screenshots can reveal private information.

## Supported versions

Use the [latest stable release](https://github.com/llegomark/archpilot/releases/latest). Report problems on the current development branch as well. Security fixes target the current release line. Check [published security advisories](https://github.com/llegomark/archpilot/security/advisories) for affected versions and mitigations.

## Running ArchPilot safely

- Run the dashboard as a regular user on a trusted machine. It listens on `127.0.0.1:8787` without user authentication. Other local programs can access its API. Avoid sharing the port through a proxy, tunnel or container mapping.
- Review upgrade commands and package changes in the terminal before authorizing them. Never paste credentials into the dashboard or a bug report.
- [Verify downloads](https://github.com/llegomark/archpilot/blob/main/docs/releases.md) before running them. If a signature or checksum fails, stop and report the mismatch privately.
