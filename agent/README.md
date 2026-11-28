# TaskTornado server agent

> **The native agent is the supported path now.** `tasktornado-agent`
> (Windows MSI/EXE, Linux .deb/.rpm, x64 and arm64) collects the database
> snapshot itself and posts it, runs as a service, and has a local settings
> screen. See
> [`tasktornado-agent/README.md`](tasktornado-agent/README.md) and
> [`docs/agent/database-collection.md`](../docs/agent/database-collection.md).
>
> The scripts below still check in and still work for inventory (`services`,
> `patches`, `iis`, `events`) where a native install is not possible yet. They do
> **not** collect the database snapshot: that needs a compiled agent, on purpose —
> a POS server should not need an execution-policy change to report its bills.

One script per server — PowerShell on Windows, POSIX shell on Linux — installed
as a **service** (a Windows service, or a systemd unit). It checks in
with the portal at an interval **the portal decides**, posts what it collected,
and follows whatever the reply says next.

Nothing on the box is the source of truth: interval, collection window, "Run
now" and on/off all live in the portal (`Servers → Agents`), and reach the
server on its next check-in. Reinstalling is never how you change a schedule.

## What it collects

| Section | Contents |
|---|---|
| `inventory` | hostname, domain, OS caption/version/build, last boot, uptime, CPU, RAM, fixed disks (size/free/percent), IPv4 addresses, time zone |
| `services` | running count, automatic services that are stopped |
| `patches` | 25 most recent hotfixes |
| `iis` | sites with bindings/app pools, pool states — skipped quietly where IIS is absent |
| `events` | System log, level 1–2, last 24 h, 25 events (400-char messages) |

The portal stores a summary (counts the Agents table draws) plus the full
payload, keeps the newest 500 reports per agent and 30 days of history.

## Install

1. **Portal → Settings → API keys**: create a key with the scope **Report as a
   server agent**, copy it once. IT Manager or super admin only — the same pair
   that may change an agent's schedule.
2. On the server, in an **elevated** PowerShell:

```powershell
$dir = 'C:\ProgramData\TaskTornado'
New-Item -ItemType Directory -Force -Path $dir | Out-Null
Invoke-WebRequest 'https://<portal>/api/agent/script' -OutFile "$dir\TaskTornadoAgent.ps1"
& "$dir\TaskTornadoAgent.ps1" -Install -Portal 'https://<portal>' -Key 'tt_xxx'
```

The service (`TaskTornadoAgent`) starts immediately and the first collection
arrives in `Servers → Agents` within a minute.

## Install on Linux

The same protocol, the same one-command install, on **amd64** and **arm64**. The
only requirement on the box is `python3` (standard library only — nothing is
installed from a package index) and systemd.

```sh
curl -fsSL 'https://<portal>/api/agent/script?os=linux&arch=amd64' -o /tmp/TaskTornadoAgent.sh
sudo sh /tmp/TaskTornadoAgent.sh --install --portal 'https://<portal>' --key 'tt_xxx'
```

`arch=arm64` on an ARM box (a Graviton instance, a Raspberry Pi, an Ampere VM).
The script writes its configuration to `/etc/tasktornado/agent.json` (mode 600,
root only), keeps state and its offline queue under `/var/lib/tasktornado`, and
installs `tasktornado-agent.service`.

| Command | What it does |
|---|---|
| `--install --portal <url> --key <tt_…>` | Write the config, install and start the unit |
| `--status` | Service state plus the last report's time and outcome |
| `--once` | One collection, printed — the equivalent of `-RunOnce` |
| `--uninstall` | Stop and remove the unit; leaves the config in place |

```sh
journalctl -u tasktornado-agent -f     # logs
sudo sh /tmp/TaskTornadoAgent.sh --status
```

A box that cannot reach the portal does not lose its work: reports are queued
under `/var/lib/tasktornado/queue` and delivered on the next successful
check-in, exactly as the Windows agent does.

### Trial without installing

```powershell
& .\TaskTornadoAgent.ps1 -Portal 'https://<portal>' -Key 'tt_xxx' -RunOnce
```

### Status, upgrade, remove

```powershell
& .\TaskTornadoAgent.ps1 -Status        # portal reachability, service state, queue depth
& .\TaskTornadoAgent.ps1 -Install -Portal ... -Key ...   # upgrade: same command, restarts the service
& .\TaskTornadoAgent.ps1 -Uninstall
```

`-Uninstall` deletes the service and leaves `C:\ProgramData\TaskTornado` (key,
logs, queue) in place — delete the folder to finish the job.

### Rolling it out with GPO

A startup script (Computer Configuration → Policies → Windows Settings →
Scripts → Startup) running the same four lines works; use one key for the whole
estate and rotate it in the portal when it changes hands. The agent identifies
itself by `hostname` + DNS domain, so a machine reinstalled keeps its history
instead of appearing twice.

## Layout on the server

```
C:\ProgramData\TaskTornado\
  TaskTornadoAgent.ps1   the installed script
  agent.json             portal URL, interval hint, API key (DPAPI, machine scope)
  state.json             what the portal last told it to collect
  queue\                 reports that could not be delivered yet
  logs\agent-YYYYMMDD.log  seven days kept
  stop.flag              optional: touch it and the loop exits at the next tick
```

`agent.json` is locked to SYSTEM and Administrators, and the key inside is
encrypted with DPAPI at *machine* scope — a copy of the file on a share is
useless elsewhere.

## Behaviour worth knowing

- **One request per cycle** in steady state: it collects, posts, and the reply
  carries the next sleep. Disabled agents send a heartbeat only (no payload).
- **Offline is survivable.** A report that fails with a network error or 5xx is
  written to `queue\` and retried on later cycles (up to 25 per pass). A 4xx is
  dropped: the portal will never accept that shape, so retrying is noise.
- **Idempotent.** Every collection carries a `reportId`; a retry after a timeout
  stores once and answers 200 both times.
- **Windows is the first half of the contract.** The portal clamps the interval
  to 60 s – 24 h; a 30-second schedule is not offered because a PowerShell
  collection is not free on a busy SQL box.
- **Stopping the service** ends the process; the current cycle may be cut short.
  Nothing is corrupted by that — the report is either delivered or queued, and
  the portal only ever replaces an agent row in place.

## Troubleshooting

| Symptom | First thing to check |
|---|---|
| Never appears in Agents | `-Status`: is the portal reachable? is the key accepted (401)? |
| 401 from `/agents/checkin` | key lacks **Report as a server agent**, or was revoked |
| 403 | the key owner's role no longer holds `admin` on Servers |
| 400 with a message | the payload was refused (size > 512 KB, or a missing `reportId`) |
| Reports stop, service running | `logs\agent-YYYYMMDD.log`; look for `next check-in in …` |
| Duplicate rows | two boxes share a hostname and domain — rename one |
