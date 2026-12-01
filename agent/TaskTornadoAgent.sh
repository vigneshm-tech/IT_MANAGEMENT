#!/bin/sh
# TaskTornado server agent — Linux (amd64 / arm64), installed as a systemd service.
#
# Same contract as the Windows agent: one check-in per cycle carries what was
# collected, and the reply says how long to sleep, what to collect next, and
# whether somebody pressed "Run now" in the portal. The interval is therefore a
# portal setting, never a file on this box.
#
# Only python3 (stdlib) and systemd are required — no curl, no jq, no packages.
# On Debian/Ubuntu/RHEL/SUSE the collector reads what the host already knows:
# /proc, /etc/os-release, systemctl, the package manager and journalctl.
#
#   sudo sh TaskTornadoAgent.sh --install --portal https://<portal> --key tt_xxx
#   sudo sh TaskTornadoAgent.sh --status
#   sudo sh TaskTornadoAgent.sh --uninstall
#   sh TaskTornadoAgent.sh --once --portal https://<portal> --key tt_xxx
set -eu

VERSION="1.0.0"
SERVICE="tasktornado-agent"
UNIT="/etc/systemd/system/${SERVICE}.service"
CONFIG="/etc/tasktornado/agent.json"
STATE="/var/lib/tasktornado"
INSTALL_PATH="/usr/local/sbin/tasktornado-agent"

PORTAL=""
KEY=""
INTERVAL="900"
MODE="loop"

usage() {
  cat <<'TXT'
TaskTornado server agent (Linux)

  --install     install and start the systemd service (root)
  --uninstall   stop, disable and remove the service (root)
  --status      show the service state and the last check-in
  --once        run one collection in the foreground (no install)

  --portal URL  portal address, e.g. https://tasktornado.example.com
  --key KEY     API key carrying "Report as a server agent"
  --interval N  local fallback interval in seconds (the portal decides the real one)
TXT
}

while [ $# -gt 0 ]; do
  case "$1" in
    --install) MODE="install" ;;
    --uninstall) MODE="uninstall" ;;
    --status) MODE="status" ;;
    --once) MODE="once" ;;
    --serve) MODE="serve" ;;
    --portal) shift; PORTAL="${1:-}" ;;
    --key) shift; KEY="${1:-}" ;;
    --interval) shift; INTERVAL="${1:-900}" ;;
    --help|-h) usage; exit 0 ;;
    *) echo "Unknown argument: $1" >&2; usage >&2; exit 2 ;;
  esac
  shift
done

need_root() {
  if [ "$(id -u)" -ne 0 ]; then
    echo "Run this with sudo (it writes a systemd unit)." >&2
    exit 1
  fi
}

require_python() {
  if ! command -v python3 >/dev/null 2>&1; then
    echo "python3 is required (it is what builds and posts the JSON)." >&2
    exit 1
  fi
}

# --------------------------------------------------------------------------- #
#  The cycle itself — python3 builds, posts and schedules.                    #
# --------------------------------------------------------------------------- #
cycle() {
  TT_CONFIG="$CONFIG" TT_STATE="$STATE" TT_VERSION="$VERSION" \
  TT_PORTAL="$PORTAL" TT_KEY="$KEY" TT_INTERVAL="$INTERVAL" \
  python3 - <<'PY'
import json, os, platform, shutil, socket, subprocess, sys, time, uuid
from datetime import datetime, timezone
from urllib import error, request

CONFIG_PATH = os.environ["TT_CONFIG"]
STATE_DIR = os.environ["TT_STATE"]
STATE_PATH = os.path.join(STATE_DIR, "state.json")
QUEUE_DIR = os.path.join(STATE_DIR, "queue")
VERSION = os.environ.get("TT_VERSION", "1.0.0")
SCHEMA = 1
DEFAULT_COLLECT = ["inventory", "services", "patches", "events"]

def log(message):
    stamp = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    print(f"{stamp} {message}", flush=True)

def config():
    portal = os.environ.get("TT_PORTAL") or ""
    key = os.environ.get("TT_KEY") or ""
    interval = int(os.environ.get("TT_INTERVAL") or 900)
    if os.path.exists(CONFIG_PATH):
        try:
            with open(CONFIG_PATH, "r", encoding="utf-8") as handle:
                stored = json.load(handle)
            portal = portal or stored.get("portalUrl", "")
            key = key or stored.get("key", "")
            interval = int(stored.get("interval") or interval)
        except Exception as cause:  # a broken file must not stop the agent
            log(f"config unreadable ({cause}); using command line")
    if not portal or not key:
        log("not configured: pass --portal and --key, or run --install")
        sys.exit(2)
    return portal.rstrip("/"), key, interval

def state():
    try:
        with open(STATE_PATH, "r", encoding="utf-8") as handle:
            return json.load(handle)
    except Exception:
        return {}

def save_state(collect, next_in):
    try:
        os.makedirs(STATE_DIR, mode=0o700, exist_ok=True)
        with open(STATE_PATH, "w", encoding="utf-8") as handle:
            json.dump({"collect": collect, "nextIn": next_in,
                       "updatedAt": datetime.now(timezone.utc).isoformat()}, handle)
    except Exception as cause:
        log(f"state not saved ({cause})")

def run(argv, timeout=30):
    try:
        result = subprocess.run(argv, capture_output=True, text=True, timeout=timeout)
        return result.stdout or "", result.returncode
    except Exception:
        return "", 1

def os_release():
    values = {}
    try:
        with open("/etc/os-release", "r", encoding="utf-8") as handle:
            for line in handle:
                if "=" in line:
                    key, _, value = line.strip().partition("=")
                    values[key] = value.strip('"')
    except Exception:
        pass
    return values

def inventory():
    release = os_release()
    machine = platform.machine()
    boot = None
    uptime_hours = None
    try:
        with open("/proc/uptime", "r", encoding="utf-8") as handle:
            seconds = float(handle.read().split()[0])
        uptime_hours = round(seconds / 3600, 1)
        boot = datetime.fromtimestamp(time.time() - seconds, timezone.utc).isoformat()
    except Exception:
        pass

    memory_gb = None
    try:
        with open("/proc/meminfo", "r", encoding="utf-8") as handle:
            for line in handle:
                if line.startswith("MemTotal:"):
                    memory_gb = round(int(line.split()[1]) / 1024 / 1024, 1)
                    break
    except Exception:
        pass

    disks = []
    try:
        with open("/proc/mounts", "r", encoding="utf-8") as handle:
            seen = set()
            for line in handle:
                parts = line.split()
                if len(parts) < 3:
                    continue
                device, mount, fstype = parts[0], parts[1], parts[2]
                if fstype not in ("ext4", "xfs", "btrfs", "ext3") or mount in seen:
                    continue
                if not os.path.ismount(mount):
                    continue
                seen.add(mount)
                usage = shutil.disk_usage(mount)
                disks.append({
                    "drive": device,
                    "mount": mount,
                    "sizeGb": round(usage.total / 1024**3, 1),
                    "freeGb": round(usage.free / 1024**3, 1),
                    "freePercent": round(100 * usage.free / usage.total, 1) if usage.total else None,
                })
    except Exception:
        pass

    addresses = []
    output, code = run(["sh", "-c", "ip -4 -o addr show scope global 2>/dev/null | awk '{print $4}' | cut -d/ -f1"])
    if code == 0 and output.strip():
        addresses = [entry.strip() for entry in output.splitlines() if entry.strip()]

    fqdn = socket.getfqdn()
    host = socket.gethostname()
    domain = None
    if "." in fqdn and fqdn.lower().startswith(host.lower()):
        domain = fqdn[len(host):].lstrip(".")

    return {
        "hostname": host,
        "domain": domain,
        "platform": "linux",
        "arch": machine,
        "osName": release.get("PRETTY_NAME") or release.get("NAME") or platform.system(),
        "osVersion": release.get("VERSION_ID") or platform.release(),
        "kernel": platform.release(),
        "lastBoot": boot,
        "uptimeHours": uptime_hours,
        "cpuCores": os.cpu_count(),
        "memoryGb": memory_gb,
        "disks": disks,
        "ipAddresses": addresses,
        "timeZone": time.tzname[0] if time.tzname else None,
    }

def services():
    running_output, _ = run(["systemctl", "list-units", "--type=service", "--state=running",
                             "--no-legend", "--no-pager"])
    running = len([line for line in running_output.splitlines() if line.strip()])

    failed_output, _ = run(["systemctl", "list-units", "--type=service", "--state=failed",
                            "--no-legend", "--no-pager"])
    failed = []
    for line in failed_output.splitlines():
        parts = line.split()
        if parts:
            failed.append({"name": parts[0], "displayName": parts[0]})
        if len(failed) >= 50:
            break

    return {"runningCount": running, "stoppedAutomatic": failed}

def patches():
    upgrades = 0
    manager = None
    if shutil.which("apt-get"):
        manager = "apt"
        output, code = run(["sh", "-c",
            "apt-get -s -o Debug::NoLocking=1 upgrade 2>/dev/null | grep -c '^Inst ' || true"], timeout=120)
        try:
            upgrades = int(output.strip() or 0)
        except ValueError:
            upgrades = 0
    elif shutil.which("dnf") or shutil.which("yum"):
        manager = "dnf" if shutil.which("dnf") else "yum"
        output, code = run(["sh", "-c",
            f"{manager} -q check-update 2>/dev/null | grep -c '^[A-Za-z0-9]' || true"], timeout=180)
        try:
            upgrades = int(output.strip() or 0)
        except ValueError:
            upgrades = 0
    elif shutil.which("zypper"):
        manager = "zypper"
        output, _ = run(["sh", "-c", "zypper -q lu 2>/dev/null | grep -c '^v ' || true"], timeout=120)
        try:
            upgrades = int(output.strip() or 0)
        except ValueError:
            upgrades = 0
    return {"manager": manager, "upgradable": upgrades}

def events():
    entries = []
    if shutil.which("journalctl"):
        output, _ = run(["journalctl", "-p", "err", "-S", "-24h", "-n", "25",
                         "--no-pager", "-o", "short-iso"], timeout=60)
        for line in output.splitlines()[:25]:
            if not line.strip():
                continue
            entries.append({"at": None, "line": line[:400]})
    return {"windowHours": 24, "errors": entries}

def collect(wanted):
    everything = not wanted
    inventory_part = inventory()
    payload = {"inventory": inventory_part}
    services_part = services() if everything or "services" in wanted else None
    if services_part:
        payload["services"] = services_part
    patches_part = patches() if everything or "patches" in wanted else None
    if patches_part:
        payload["patches"] = patches_part
    if everything or "events" in wanted:
        payload["events"] = events()
    events_part = payload.get("events")
    return payload, inventory_part, services_part, patches_part, events_part

def post(portal, key, body):
    data = json.dumps(body).encode("utf-8")
    req = request.Request(
        f"{portal}/api/v1/agents/checkin",
        data=data,
        method="POST",
        headers={
            "Content-Type": "application/json",
            "Authorization": f"Bearer {key}",
            "User-Agent": f"TaskTornadoAgent/{VERSION} (linux)",
        },
    )
    try:
        with request.urlopen(req, timeout=90) as response:
            return json.loads(response.read().decode("utf-8"))
    except error.HTTPError as failure:
        detail = failure.read().decode("utf-8", "replace")[:300]
        raise RuntimeError(f"HTTP {failure.code}: {detail}") from failure
    except Exception as failure:
        raise RuntimeError(str(failure)) from failure

def queue_report(body):
    try:
        os.makedirs(QUEUE_DIR, mode=0o700, exist_ok=True)
        path = os.path.join(QUEUE_DIR, f"{body['reportId']}.json")
        with open(path, "w", encoding="utf-8") as handle:
            json.dump(body, handle)
        log(f"portal unreachable; queued {os.path.basename(path)}")
    except Exception as cause:
        log(f"could not queue the report ({cause})")

def flush_queue(portal, key):
    if not os.path.isdir(QUEUE_DIR):
        return
    names = sorted(os.listdir(QUEUE_DIR))[:25]
    for name in names:
        path = os.path.join(QUEUE_DIR, name)
        try:
            with open(path, "r", encoding="utf-8") as handle:
                body = json.load(handle)
            post(portal, key, body)
            os.unlink(path)
            log(f"queued report {name} delivered")
        except RuntimeError as cause:
            message = str(cause)
            if message.startswith("HTTP 4") and not message.startswith("HTTP 429"):
                os.unlink(path)
                log(f"queued report {name} refused ({message}); dropped")
            else:
                log(f"queued report {name} still undeliverable; will retry")
                break
        except Exception as cause:
            log(f"queued report {name} unreadable ({cause}); dropped")
            try:
                os.unlink(path)
            except Exception:
                pass

def cycle():
    portal, key, interval = config()
    flush_queue(portal, key)

    stored = state()
    wanted = stored.get("collect", DEFAULT_COLLECT)
    if not wanted:
        # Paused in the portal: a heartbeat is all that is needed, and it lets
        # the box be switched back on without anybody logging in to it.
        body = {"hostname": socket.gethostname(), "platform": "linux",
                "arch": platform.machine(), "agentVersion": VERSION}
        reply = post(portal, key, body)
        collect_now = (reply.get("data") or {}).get("collect") or []
        if not collect_now:
            next_in = int((reply.get("data") or {}).get("nextInSeconds") or 900)
            save_state([], next_in)
            log(f"paused; next check-in in {next_in}s")
            return next_in
        wanted = collect_now

    payload, inventory_part, services_part, patches_part, events_part = collect(wanted)
    summary = {
        "hostname": inventory_part["hostname"],
        "platform": "linux",
        "arch": inventory_part["arch"],
        "osName": inventory_part["osName"],
        "osVersion": inventory_part["osVersion"],
        "uptimeHours": inventory_part["uptimeHours"],
        "servicesRunning": (services_part or {}).get("runningCount"),
        "servicesStopped": len((services_part or {}).get("stoppedAutomatic") or []),
        "errorsLast24h": len((events_part or {}).get("errors") or []),
        "packagesUpgradable": (patches_part or {}).get("upgradable"),
        "disksLow": len([disk for disk in inventory_part["disks"]
                         if disk.get("freePercent") is not None and disk["freePercent"] < 15]),
    }

    report = {
        "hostname": inventory_part["hostname"],
        "domain": inventory_part["domain"],
        "osName": inventory_part["osName"],
        "osVersion": inventory_part["osVersion"],
        "agentVersion": VERSION,
        "reportId": str(uuid.uuid4()),
        "collectedAt": datetime.now(timezone.utc).isoformat(),
        "schemaVersion": SCHEMA,
        "status": "ok",
        "intervalSeconds": interval,
        "summary": summary,
        "payload": payload,
    }

    try:
        reply = post(portal, key, report)
    except RuntimeError as failure:
        log(f"check-in failed: {failure}")
        if not str(failure).startswith("HTTP 4") or str(failure).startswith("HTTP 429"):
            queue_report(report)
        return 300

    data = reply.get("data") or {}
    next_in = int(data.get("nextInSeconds") or interval)
    save_state(data.get("collect") or [], next_in)
    received = data.get("received") or {}
    log(f"collected and posted {report['reportId']} (stored: {received.get('stored')}); "
        f"next check-in in {next_in}s")
    return next_in

try:
    seconds = cycle()
except SystemExit:
    raise
except Exception as failure:
    log(f"cycle failed: {failure}")
    seconds = 300

print(f"nextIn={max(60, seconds)}")
PY
}

# --------------------------------------------------------------------------- #
#  Modes                                                                      #
# --------------------------------------------------------------------------- #
do_install() {
  need_root
  require_python
  [ -n "$PORTAL" ] || { echo "Pass --portal" >&2; exit 2; }
  [ -n "$KEY" ] || { echo "Pass --key" >&2; exit 2; }

  mkdir -p /etc/tasktornado "$STATE"
  chmod 700 /etc/tasktornado "$STATE"

  TT_CONFIG="$CONFIG" TT_PORTAL="$PORTAL" TT_KEY="$KEY" TT_INTERVAL="$INTERVAL" python3 - <<'PY'
import json, os
config = {
    "portalUrl": os.environ["TT_PORTAL"].rstrip("/"),
    "key": os.environ["TT_KEY"],
    "interval": int(os.environ.get("TT_INTERVAL") or 900),
}
path = os.environ["TT_CONFIG"]
with open(path, "w", encoding="utf-8") as handle:
    json.dump(config, handle, indent=2)
os.chmod(path, 0o600)
print(f"wrote {path} (mode 600, root only)")
PY

  # Re-installing is an upgrade: the same command, the newest script.
  if [ -f "$0" ] && [ "$(readlink -f "$0")" != "$INSTALL_PATH" ]; then
    install -m 0755 "$0" "$INSTALL_PATH"
  fi

  cat > "$UNIT" <<UNIT_TXT
[Unit]
Description=TaskTornado server agent
Documentation=https://github.com/vigneshm-tech/IT_MANAGEMENT
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
ExecStart=/bin/sh $INSTALL_PATH --serve
Restart=always
RestartSec=30
StartLimitIntervalSec=0
# The agent only reads; it never needs a writable system.
NoNewPrivileges=true
PrivateTmp=true
ProtectSystem=full
ProtectHome=true
ReadWritePaths=$STATE

[Install]
WantedBy=multi-user.target
UNIT_TXT

  systemctl daemon-reload
  systemctl enable "$SERVICE" >/dev/null 2>&1 || true
  systemctl restart "$SERVICE"
  sleep 2
  echo
  echo "Installed. Service: $(systemctl is-active "$SERVICE" || true)"
  echo "Config:  $CONFIG (root only)"
  echo "Logs:    journalctl -u $SERVICE -f"
  echo "First collection arrives in Servers -> Agents within a minute."
}

do_uninstall() {
  need_root
  systemctl stop "$SERVICE" 2>/dev/null || true
  systemctl disable "$SERVICE" >/dev/null 2>&1 || true
  rm -f "$UNIT"
  systemctl daemon-reload
  echo "Service removed. $CONFIG and $STATE were left in place; delete them to remove the key."
}

do_status() {
  echo "Portal     : $(python3 -c 'import json,sys;print(json.load(open(sys.argv[1])).get("portalUrl","?"))' "$CONFIG" 2>/dev/null || echo 'not configured')"
  echo "Machine    : $(hostname) ($(uname -m))"
  echo "Service    : $(systemctl is-active "$SERVICE" 2>/dev/null || echo 'not installed')"
  echo "Config     : $CONFIG"
  echo "State      : $STATE/state.json"
  if [ -f "$STATE/state.json" ]; then
    echo "Last answer: $(cat "$STATE/state.json")"
  fi
  queued=$(ls -1 "$STATE/queue" 2>/dev/null | wc -l | tr -d ' ')
  echo "Queued     : ${queued:-0} report(s)"
}

do_serve() {
  require_python
  while :; do
    out="$(cycle)" || true
    printf '%s\n' "$out"
    next="$(printf '%s' "$out" | sed -n 's/.*nextIn=\([0-9][0-9]*\).*/\1/p' | tail -n 1)"
    [ -n "$next" ] || next=300
    sleep "$next"
  done
}

case "$MODE" in
  install) do_install ;;
  uninstall) do_uninstall ;;
  status) do_status ;;
  once) require_python; cycle ;;
  serve|loop) do_serve ;;
esac
