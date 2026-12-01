# TaskTornado agent

The service that runs on a POS server: it reads the database snapshot from SQL
Server and MySQL, posts it to the portal, and reports the box's own inventory.
No PowerShell, no scheduled task, no HTML file on the server.

- **Windows x64** — `TaskTornadoAgent.msi` (or the portable `tasktornado-agent.exe`)
- **Windows on ARM** — `TaskTornadoAgent-arm64.msi`, `tasktornado-agent-arm64.exe`
- **Linux x64** — `tasktornado-agent_x.y.z_amd64.deb`, `tasktornado-agent-x.y.z.x86_64.rpm`
- **Linux arm64** — `tasktornado-agent_x.y.z_arm64.deb`, `tasktornado-agent-x.y.z.aarch64.rpm`
- **Inside** — a single Node executable with both database drivers bundled; the
  box needs no Node, no .NET and no PowerShell.

## Configure

Two halves, on purpose.

| Where | What | Why |
| --- | --- | --- |
| **The box** (`http://127.0.0.1:8791`) | API URL, API key | Only the box can be trusted to hold the key, and only a person at the console should set it |
| **The portal** (Servers → Agents) | Interval, window, enable/disable, the database connections and their passwords, which databases to read, table and column names | Changes take effect on the next check-in, with nothing reinstalled and nobody visiting the site |

Open the settings page on the server itself — it listens on `127.0.0.1` only. Then
add the connections in the portal; they arrive on the next check-in (immediately,
by pressing **Check in now**).

### The file on the box

```
Linux    /etc/tasktornado/agent.json         (0600)
Windows  %ProgramData%\TaskTornado\agent.json (ACL: SYSTEM + Administrators)
```

```json
{
  "apiUrl": "https://tasktornado.vercel.app",
  "apiKey": "tt_…",
  "uiPort": 8791,
  "intervalSeconds": 900
}
```

`intervalSeconds` is only the fallback: the portal's interval wins as soon as the
first check-in comes back.

## Commands

```
tasktornado-agent run                 the collection loop (what the service starts)
tasktornado-agent ui [--port 8791]    the settings page only
tasktornado-agent collect             check in, collect, post once; prints the result
tasktornado-agent install             install and start the service (root / Administrator)
tasktornado-agent uninstall           stop and remove the service
tasktornado-agent status              is the service installed and running?
```

`collect` is the first thing to run after an install: it proves the URL, the key
and one database before the service is registered.

## Install as a service

**Linux**

```bash
sudo dpkg -i tasktornado-agent_2.0.0_amd64.deb      # arm64: the _arm64.deb
sudo rpm -i tasktornado-agent-2.0.0-1.x86_64.rpm     # arm64: the .aarch64.rpm
sudo tasktornado-agent ui                            # enter URL + key (Ctrl-C afterwards)
sudo systemctl restart tasktornado-agent
systemctl status tasktornado-agent
```

The package installs `/usr/bin/tasktornado-agent` and
`/usr/lib/systemd/system/tasktornado-agent.service`, enables the unit, and starts
it only if a configuration already exists.

**Windows**

```powershell
msiexec /i TaskTornadoAgent.msi
# the wizard asks for the portal URL and an API key; the agent is configured
# and the service started before the installer finishes
Get-Service TaskTornadoAgent
```

The wizard writes `C:\ProgramData\TaskTornado\agent.json` through
`tasktornado-agent configure`, so the file gets the same ACL the agent uses
rather than whatever the installer would have set. Leaving the key blank is
allowed: the service then serves the same two fields at
http://127.0.0.1:8791, which is the page the installer opens when it finishes.

An unattended install takes the same answers as properties:

```powershell
msiexec /i TaskTornadoAgent.msi /qn PORTALURL=https://tasktornado.vercel.app APIKEY=tt_...
```

On a box that already has the software, the same thing without an installer:

```powershell
& "C:\Program Files\TaskTornado Agent\TaskTornadoAgent.exe" configure --portal https://tasktornado.vercel.app --key tt_...
```

The MSI installs the agent plus **WinSW**, which is the actual service host. A
Node executable cannot answer the Service Control Manager, so registering it
directly would install cleanly and then fail with error 1053. WinSW also supplies
restart-on-failure and log rotation.

## What a run does

1. **Check in** (`POST /api/v1/agents/checkin`) — heartbeat plus inventory
   summary; the answer carries the interval, the run request and the database
   connections with their passwords.
2. **Collect**, one connection at a time: list databases, read sizes from
   `sys.master_files` (SQL Server) or `INFORMATION_SCHEMA.TABLES` (MySQL),
   discover the sale and store tables, then a single count per database.
3. **Post** (`POST /api/v1/agents/database`) — the whole estate in one body, so the
   page is a photograph of one moment rather than a half-updated table.
4. **Sleep** until the next interval.

A connection that fails is an error on the report; a run that reads no database
posts nothing, so the last good snapshot survives.

The query port is documented in [`docs/agent/database-collection.md`](../../docs/agent/database-collection.md).

## Build

```bash
npm ci
npm run build      # tsc
npm run bundle     # dist/agent.cjs — one file, drivers included
npm test           # smoke: stub portal, both engines unreachable, no post
npm run dist       # single executable via node --experimental-sea-config + postject
npm run deb        # dist/tasktornado-agent_<version>_amd64.deb (dpkg-deb)
```

The RPM comes from nfpm (`packaging/nfpm.yaml`), the MSI from WiX
(`packaging/windows/TaskTornadoAgent.wxs`). Both run in
`.github/workflows/agent-packages.yml` on a tag `agent-v2.0.0`, which attaches
eight artefacts to the GitHub release: MSI, .deb and .rpm for x64 and arm64, plus
the two portable executables.

Linux arm64 is built on an arm64 runner, so the executable is native by
construction. Windows arm64 is cross-built on an x64 runner: the blob carries no
snapshot, so it is the same file injected into Node's own `win-arm64` binary.
WinSW has no arm64 release, so the arm64 MSI ships the x64 service host —
Windows 11 on ARM runs it under emulation while the agent itself runs natively.

## Troubleshooting

| Symptom | Cause |
| --- | --- |
| `401 unauthorized` in the log | The key is wrong, revoked, or lacks `agents:write` |
| `403 insufficient_scope` | The key is an `iis` key, not an agent key |
| "no database connection configured yet" | Nothing added in the portal, or the agent's check-in has not succeeded |
| A database listed as skipped | No sale table with `billdate`/`transid`; set the table names on the connection |
| Stores show zero every day | The store column differs from the sale table's; set **Store code column** |
| Login timeout on one database | The login lacks `db_datareader`, or the database is offline |
| Page unaffected after a run | The run posted nothing (see the banner), or it went to a different portal URL |

Logs: `journalctl -u tasktornado-agent` on Linux, `%ProgramData%\TaskTornado\state\agent.log`
on Windows (both also in the settings page, last 60 lines).
