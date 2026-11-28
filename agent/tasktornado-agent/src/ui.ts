import { randomBytes } from "node:crypto";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { maskKey, type AgentConfig } from "./config.js";
import type { Logger } from "./log.js";
import type { Runtime } from "./runtime.js";

/**
 * The settings screen — the agent's own half of the configuration.
 *
 * It listens on loopback only. Nothing here is exposed to the network, because
 * the two things it can change (where to post, and with which key) are the two
 * things an attacker would most like to change. It is a local admin page, not a
 * second portal: the databases, their passwords and the schedule stay in the
 * portal, and this page only shows what arrived from it.
 *
 * Every mutation needs the token in the page's own memory, so a stray link in
 * another tab cannot rewrite the key by POSTing to 127.0.0.1.
 */

const BRAND = `<svg viewBox="0 0 64 64" role="img" aria-label="TaskTornado"><g transform="translate(9.32 53.87) scale(0.0305 -0.0305)"><path d="M1447 1174H874V0H614V1174H40V1434H1447Z" fill="currentColor"/></g></svg>`;

const STYLE = `
:root{--navy:#172c52;--gold:#c6a96c;--canvas:#f5f7fb;--line:#e2e7f0;--body:#44536d;--muted:#7b879c;--danger:#b3261e;--ok:#0b6e8a}
*{box-sizing:border-box}
body{margin:0;background:var(--canvas);color:var(--body);font:13.5px/1.55 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Inter,sans-serif}
header{background:var(--navy);color:#fff;padding:18px 28px;display:flex;align-items:center;gap:12px}
header svg{width:26px;height:26px;color:var(--gold)}
header h1{font-size:15px;font-weight:600;margin:0;letter-spacing:.01em}
header .sub{font-size:11.5px;opacity:.72;margin-left:2px}
main{max-width:900px;margin:0 auto;padding:22px 20px 48px;display:grid;gap:16px}
section{background:#fff;border:1px solid var(--line);border-radius:12px;padding:16px 18px}
h2{font-size:13px;font-weight:600;color:var(--navy);margin:0 0 2px}
p.note{font-size:12px;color:var(--muted);margin:0 0 14px}
label{display:block;font-size:10.5px;font-weight:600;text-transform:uppercase;letter-spacing:.08em;color:var(--muted);margin-bottom:5px}
input{width:100%;height:34px;border:1px solid var(--line);border-radius:7px;padding:0 10px;font:13px/1.4 inherit;color:var(--navy);background:#fff;outline:none}
input:focus{border-color:var(--navy);box-shadow:0 0 0 3px rgba(23,44,82,.1)}
.row{display:grid;gap:12px;grid-template-columns:1fr 1fr;margin-bottom:12px}
.row.one{grid-template-columns:1fr}
button{height:32px;border-radius:7px;border:1px solid var(--line);background:#fff;color:var(--navy);font:600 12px/1 inherit;padding:0 14px;cursor:pointer}
button:hover{background:#f0f3f9}
button.primary{background:var(--navy);border-color:var(--navy);color:#fff}
button.primary:hover{background:#1e3a6b}
button:disabled{opacity:.55;cursor:default}
.actions{display:flex;gap:8px;flex-wrap:wrap;align-items:center}
.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:12px}
.stat{background:var(--canvas);border:1px solid var(--line);border-radius:9px;padding:10px 12px}
.stat .k{font-size:10.5px;text-transform:uppercase;letter-spacing:.08em;color:var(--muted);font-weight:600}
.stat .v{font-size:14px;color:var(--navy);font-weight:600;margin-top:3px;word-break:break-word}
.stat .m{font-size:11.5px;color:var(--body);margin-top:2px}
table{width:100%;border-collapse:collapse;font-size:12.5px}
th{text-align:left;font-size:10.5px;text-transform:uppercase;letter-spacing:.07em;color:var(--muted);border-bottom:1px solid var(--line);padding:6px 8px 6px 0}
td{padding:6px 8px 6px 0;border-bottom:1px solid #f1f4fa;color:var(--navy)}
td.mono,pre{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace}
pre{background:#0f2142;color:#dfe6f3;border-radius:9px;padding:12px;font-size:11.5px;line-height:1.5;max-height:240px;overflow:auto;margin:0;white-space:pre-wrap}
.pill{display:inline-block;border-radius:999px;padding:1px 9px;font-size:11px;font-weight:600;border:1px solid var(--line);background:var(--canvas);color:var(--body)}
.pill.ok{color:var(--ok);border-color:#bfe0e8;background:#eef7fa}
.pill.bad{color:var(--danger);border-color:#f0cdca;background:#fdf0ef}
.msg{font-size:12.5px;margin-top:10px;min-height:18px}
.msg.ok{color:var(--ok)} .msg.bad{color:var(--danger)}
footer{max-width:900px;margin:0 auto;padding:0 20px 32px;font-size:11.5px;color:var(--muted)}
footer a{color:var(--navy)}
@media(max-width:640px){.row{grid-template-columns:1fr}main{padding:16px 12px 40px}header{padding:16px 18px}}
`;

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function page(token: string, portalUrl: string): string {
  return `<!doctype html>
<html lang="en"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>TaskTornado Agent</title>
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<style>${STYLE}</style>
</head><body>
<header>${BRAND}<div><h1>TaskTornado Agent</h1><div class="sub" id="hostline">server agent</div></div></header>
<main>
  <section>
    <h2>Portal connection</h2>
    <p class="note">Where this agent reports, and with which key. Saved to <code id="cfgpath">agent.json</code> with 600 permissions; the key is never shown in full again.</p>
    <div class="row">
      <div><label for="apiUrl">API URL</label><input id="apiUrl" placeholder="https://tasktornado.vercel.app" spellcheck="false"></div>
      <div><label for="apiKey">API key</label><input id="apiKey" type="password" placeholder="tt_…" spellcheck="false" autocomplete="off"></div>
    </div>
    <div class="actions">
      <button class="primary" id="save">Save</button>
      <button id="checkin">Check in now</button>
      <span class="pill" id="keystate">—</span>
    </div>
    <div class="msg" id="savemsg"></div>
  </section>

  <section>
    <h2>Billing collection</h2>
    <p class="note">The databases and the schedule are configured in the portal (Servers → Agents → Database billing) and arrive on check-in. This agent only reads them.</p>
    <div class="grid" id="stats"></div>
    <div class="actions" style="margin-top:14px">
      <button class="primary" id="collect">Collect and post now</button>
      <span class="pill" id="runstate">idle</span>
    </div>
    <div class="msg" id="runmsg"></div>
    <div style="margin-top:14px" id="targets"></div>
  </section>

  <section>
    <h2>Recent activity</h2>
    <p class="note">Last 60 lines in memory. The full log is written beside the state directory.</p>
    <pre id="log">loading…</pre>
  </section>
</main>
<footer>
  <span id="version"></span> · <a href="${escapeHtml(portalUrl)}" target="_blank" rel="noreferrer">Open the portal</a> ·
  this page listens on 127.0.0.1 only
</footer>
<script>
const TOKEN = ${JSON.stringify(token)};
const $ = (id) => document.getElementById(id);

function call(path, body) {
  return fetch(path, {
    method: body ? "POST" : "GET",
    headers: body ? { "content-type": "application/json", "x-agent-token": TOKEN } : { "x-agent-token": TOKEN },
    body: body ? JSON.stringify(body) : undefined,
  }).then(async (response) => {
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.message || ("HTTP " + response.status));
    return data;
  });
}

function stamp(value) {
  if (!value) return "never";
  const at = new Date(value);
  return isNaN(at.getTime()) ? "never" : at.toLocaleString();
}

function stat(key, value, meta) {
  return '<div class="stat"><div class="k">' + key + '</div><div class="v">' + value + '</div>' +
    (meta ? '<div class="m">' + meta + '</div>' : '') + '</div>';
}

function render(state) {
  $("hostline").textContent = state.hostname + " · agent " + state.version + " · " + (state.agentId ? "registered" : "not registered yet");
  $("apiUrl").value = state.config.apiUrl;
  $("version").textContent = "TaskTornado Agent " + state.version;
  $("keystate").textContent = state.config.apiKey ? "key " + state.config.apiKey : "no key";
  $("keystate").className = "pill " + (state.config.apiKey ? "ok" : "bad");

  const billing = state.billing;
  const run = state.lastRun;
  const check = state.lastCheckIn;
  $("stats").innerHTML = [
    stat("Last check-in", check ? (check.ok ? "ok" : "failed") : "never", check ? stamp(check.at) + " — " + check.message : "waiting for the first poll"),
    stat("Next check-in", stamp(state.nextCheckInAt), state.portalError ? "last error: " + state.portalError : ""),
    stat("Connections", billing ? String(billing.targets.length) : "0", billing && billing.targets.length ? "from the portal" : "add one in the portal"),
    stat("Schedule", billing ? "every " + Math.round(billing.intervalSeconds / 60) + " min" : "—", run ? "last run " + stamp(run.at) : "not run yet"),
  ].join("");

  $("runstate").textContent = state.running ? "collecting…" : run ? (run.ok ? "last run ok" : "last run failed") : "idle";
  $("runstate").className = "pill " + (state.running ? "" : run && !run.ok ? "bad" : run ? "ok" : "");
  $("runmsg").textContent = run ? run.message : "";
  $("runmsg").className = "msg " + (run ? (run.ok ? "ok" : "bad") : "");

  const targets = billing && billing.targets ? billing.targets : [];
  $("targets").innerHTML = targets.length
    ? '<table><thead><tr><th>Connection</th><th>Engine</th><th>Server</th><th>Login</th><th>Databases</th></tr></thead><tbody>' +
      targets.map((t) => '<tr><td>' + t.name + '</td><td>' + (t.engine === "mysql" ? "MySQL" : "SQL Server") +
        '</td><td class="mono">' + t.host + ":" + t.port + '</td><td class="mono">' + t.username +
        '</td><td>' + (t.databases.length ? t.databases.join(", ") : "all visible") + '</td></tr>').join("") +
      '</tbody></table>'
    : '<p class="note" style="margin:0">No connection has arrived yet.</p>';
}

let log = [];
function refresh() {
  call("/api/state").then((data) => {
    log = data.log || [];
    $("log").textContent = log.length ? log.join("\\n") : "no activity yet";
    render(data.state);
  }).catch(() => {});
}

$("save").addEventListener("click", () => {
  const button = $("save");
  button.disabled = true;
  call("/api/config", { apiUrl: $("apiUrl").value, apiKey: $("apiKey").value })
    .then((data) => {
      $("apiKey").value = "";
      $("savemsg").textContent = data.message || "Saved.";
      $("savemsg").className = "msg ok";
      refresh();
    })
    .catch((error) => {
      $("savemsg").textContent = error.message;
      $("savemsg").className = "msg bad";
    })
    .finally(() => { button.disabled = false; });
});

$("checkin").addEventListener("click", () => {
  const button = $("checkin");
  button.disabled = true;
  call("/api/checkin", {})
    .then(() => refresh())
    .catch((error) => { $("savemsg").textContent = error.message; $("savemsg").className = "msg bad"; })
    .finally(() => { button.disabled = false; });
});

$("collect").addEventListener("click", () => {
  const button = $("collect");
  button.disabled = true;
  call("/api/collect", {})
    .then((data) => { $("runmsg").textContent = data.message; $("runmsg").className = "msg " + (data.ok ? "ok" : "bad"); refresh(); })
    .catch((error) => { $("runmsg").textContent = error.message; $("runmsg").className = "msg bad"; })
    .finally(() => { button.disabled = false; });
});

refresh();
setInterval(refresh, 5000);
</script>
</body></html>`;
}

function json(response: ServerResponse, status: number, body: unknown): void {
  response.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" });
  response.end(JSON.stringify(body));
}

async function readBody(request: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request) {
    size += (chunk as Buffer).length;
    if (size > 64 * 1024) throw new Error("body too large");
    chunks.push(chunk as Buffer);
  }
  if (chunks.length === 0) return {};
  return JSON.parse(Buffer.concat(chunks).toString("utf8")) as Record<string, unknown>;
}

export type UiHandle = { port: number; close: () => Promise<void> };

export async function startUi(
  runtime: Runtime,
  logger: Logger,
  port: number,
): Promise<UiHandle> {
  const token = randomBytes(16).toString("hex");

  const server = createServer(async (request, response) => {
    const url = new URL(request.url ?? "/", "http://127.0.0.1");
    const portalUrl = runtime.snapshot().config.apiUrl || "https://tasktornado.vercel.app";

    if (url.pathname === "/favicon.svg" || url.pathname === "/icon.svg" || url.pathname === "/favicon.ico") {
      response.writeHead(200, { "content-type": "image/svg+xml", "cache-control": "max-age=3600" });
      response.end(BRAND.replace('viewBox="0 0 64 64"', 'viewBox="0 0 64 64" xmlns="http://www.w3.org/2000/svg"'));
      return;
    }

    if (url.pathname === "/" || url.pathname === "/index.html") {
      response.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" });
      response.end(page(token, portalUrl));
      return;
    }

    if (!url.pathname.startsWith("/api/")) {
      json(response, 404, { message: "not found" });
      return;
    }

    if (request.headers["x-agent-token"] !== token) {
      json(response, 403, { message: "Open the agent page at http://127.0.0.1:" + port + " and use its buttons." });
      return;
    }

    const state = runtime.snapshot();

    if (url.pathname === "/api/state" && request.method === "GET") {
      json(response, 200, {
        state: {
          ...state,
          config: { ...state.config, apiKey: state.config.apiKey ? maskKey(state.config.apiKey) : "" },
          billing: state.billing
            ? {
                ...state.billing,
                targets: state.billing.targets.map(({ password, ...rest }) => {
                  void password;
                  return rest;
                }),
              }
            : null,
        },
        log: logger.recent(60),
      });
      return;
    }

    if (url.pathname === "/api/config" && request.method === "POST") {
      try {
        const body = await readBody(request);
        const apiUrl = String(body.apiUrl ?? "").trim();
        const apiKey = String(body.apiKey ?? "").trim();
        if (!/^https?:\/\/[^\s]+$/i.test(apiUrl)) {
          json(response, 400, { message: "The API URL must start with http:// or https://" });
          return;
        }
        const next: AgentConfig = {
          ...state.config,
          apiUrl: apiUrl.replace(/\/+$/, ""),
          apiKey: apiKey || state.config.apiKey,
          uiPort: state.config.uiPort,
          intervalSeconds: state.config.intervalSeconds,
        };
        runtime.applyConfig(next);
        json(response, 200, {
          message: "Saved. The next check-in uses these settings.",
          apiUrl: next.apiUrl,
        });
      } catch (cause) {
        json(response, 400, { message: (cause as Error).message });
      }
      return;
    }

    if (url.pathname === "/api/checkin" && request.method === "POST") {
      const answer = await runtime.checkIn();
      if (!answer) {
        json(response, 502, { message: runtime.snapshot().portalError ?? "check-in failed" });
        return;
      }
      json(response, 200, {
        message: "Checked in.",
        connections: answer.billing?.targets.length ?? 0,
        nextInSeconds: answer.nextInSeconds,
      });
      return;
    }

    if (url.pathname === "/api/collect" && request.method === "POST") {
      const result = await runtime.collectAndPost();
      json(response, result.ok ? 200 : 502, result);
      return;
    }

    json(response, 404, { message: "not found" });
  });

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    // Loopback, always — the port is configurable, the interface is not.
    server.listen(port, "127.0.0.1", () => resolve());
  });

  logger.info(`settings screen on http://127.0.0.1:${port}`);

  return {
    port,
    close: () =>
      new Promise<void>((resolve) => {
        server.close(() => resolve());
      }),
  };
}
