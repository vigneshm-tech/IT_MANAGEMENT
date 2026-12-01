# Database report — the ingest contract

IIS → **Databases** is a monitoring page, not a register: every row is one
database on one SQL Server, and opening it lists that database's stores with
today's and yesterday's bill counts. The page exists to answer one question
several times a day — **which stores have stopped billing?**

The portal cannot reach a customer network, so the numbers are pushed to it. A
scheduled PowerShell script on a SQL Server collects them and posts one
snapshot; the page draws whatever arrived last.

- Endpoint: `POST /api/v1/databases/report`
- Scope: `database:write` (IT manager and super admin — the same ceiling as the
  IIS ingest, because a post replaces the whole picture)
- Read back: `GET /api/v1/databases/report` with `iis:read`
- Storage: `public.billing_reports`, one row — a post **replaces** the previous
  snapshot, it does not merge with it. (The table keeps its original name;
  renaming it would rewrite a migration that shipped. Nothing outside
  `lib/databases/repository.ts` touches it.)

## 1. Issue a key

Users & Groups → API keys → **New key**, scope **“Post the database snapshot”**. Copy the `tt_…` secret once; only its hash is stored. Keys are
revocable per machine, so one SQL Server can be cut off without touching the
others.

## 2. What to send

```json
{
  "meta": {
    "reportDate": "2026-11-29",
    "generated": "2026-11-29 09:12:41",
    "servers": ["SQL-BLR-01", "SQL-BLR-02"],
    "lookback": 7,
    "errors": [
      { "scope": "database", "name": "SQL-BLR-02 · eShopaid_Thrissur",
        "message": "could not be read (login timeout expired)" }
    ]
  },
  "summary": [
    {
      "host": "SQL-BLR-01",
      "db": "eShopaid_Ajfan",
      "mdf": 529815.56,
      "ldf": 14400.50,
      "mdfPath": "H:\\Data",
      "ldfPath": "H:\\Log",
      "stores": 8,
      "bills": 9,
      "yesterday": 2249,
      "lastDate": "2026-11-29 00:06:44"
    }
  ],
  "stores": [
    {
      "host": "SQL-BLR-01",
      "db": "eShopaid_Ajfan",
      "code": "322",
      "name": "Ajfan Mall Road",
      "today": 4,
      "yesterday": 410,
      "last": "2026-11-29 00:06:44"
    }
  ]
}
```

`summary` may also be called `databases`; the camelCase spellings
(`mdfMb`, `mdfPath`, `todayBills`, `lastBill`…) are accepted too, so a script
that already builds an object does not need renaming.

### `meta`

| field | meaning |
| --- | --- |
| `reportDate` | The day the counts belong to, `YYYY-MM-DD`. Printed in the page header. |
| `generated` | When the script finished, printed verbatim (`Generated …`). |
| `servers` | Server names covered. Shown under the title. |
| `lookback` | Days a store may go without a bill before it reads as idle. Default 7, clamped to 1–90. |
| `errors` | Databases or servers that could not be read. Strings or `{ scope, name, message }`. Drawn in the amber strip. |

### One entry per database (`summary`)

| field | meaning |
| --- | --- |
| `host`, `db` | SQL Server and database name. The pair is the key — two servers may both host `eShopaid_Cochin`. |
| `mdf`, `ldf` | File size in **MB**, number. `null`/omitted prints `—`. |
| `mdfPath`, `ldfPath` | Root path of the data and log files. |
| `stores` | Number of stores in the database (drives “Total stores”). |
| `bills` | Bills written **today** in that database. |
| `yesterday` | Bills written **yesterday**. |
| `lastDate` | Latest bill in the database, `YYYY-MM-DD HH:MM:SS`, or `""` → the row prints “No bills”. |

### One entry per store (`stores`)

| field | meaning |
| --- | --- |
| `host`, `db` | Must match a database in `summary`, or the store is dropped — a store under a database that did not arrive is a row nobody can open. |
| `code` | Store code. Matched by the search box, shown in the panel. |
| `name` | Store name. |
| `today`, `yesterday` | Bill counts. |
| `last` | Last bill for the store, `YYYY-MM-DD HH:MM:SS`, or `""` → “No bill in last 7 days”. |

Timestamps must be `YYYY-MM-DD HH:MM:SS` or ISO (`…T…`); anything else is
treated as *no bill*. The fixed format is what makes the panel's order correct
without parsing — newest first, stores with no bill at the bottom.

Limits: 500 databases and 20,000 stores per request. A body over that is a bug
in the collector, not a report.

## 3. Responses

| status | body | when |
| --- | --- | --- |
| `200` | `{ "data": { "receivedAt", "reportDate", "databases", "stores", "today", "yesterday", "lookback", "errors" }, "meta": { "replacedPrevious": true } }` | Stored. Log these numbers from the task. |
| `400` | `{ "error": { "code": "invalid_payload", "message": … } }` | Nothing usable in the body — **the previous snapshot is untouched**. |
| `401` | `{ "error": { "code": … } }` | Unknown, revoked or expired key. |
| `403` | `{ "error": { "code": "insufficient_scope", … } }` | Key without `database:write`. |
| `503` | `{ "error": { "code": "database_store_failed", … } }` | The write failed; the old snapshot is still there. Retrying is safe. |

An empty `summary` is refused on purpose: a run that read nothing must not
replace a good snapshot with “no databases anywhere”.

## 4. PowerShell 5.1 reference

```powershell
param(
  [Parameter(Mandatory = $true)][string]$Portal,   # https://tasktornado.vercel.app
  [Parameter(Mandatory = $true)][string]$Key,      # tt_...
  [int]$Lookback = 7
)

$ErrorActionPreference = 'Stop'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

$meta = @{
  reportDate = (Get-Date).ToString('yyyy-MM-dd')
  generated  = (Get-Date).ToString('yyyy-MM-dd HH:mm:ss')
  servers    = @('SQL-BLR-01')
  lookback   = $Lookback
  errors     = @()
}

# --- collect: replace these two blocks with your queries ------------------
# $summary = Invoke-Sqlcmd -ServerInstance 'SQL-BLR-01' -Database 'master' -Query @'
#   select @@SERVERNAME as host, name as db, ... -- one row per database
# '@ | Select-Object host, db, mdf, ldf, mdfPath, ldfPath, stores, bills,
#                       yesterday, lastDate
#
# $stores = Invoke-Sqlcmd ... -- one row per store, same field names
# -------------------------------------------------------------------------

$body = @{
  meta    = $meta
  summary = $summary
  stores  = $stores
} | ConvertTo-Json -Depth 6 -Compress

$response = Invoke-RestMethod `
  -Uri "$($Portal.TrimEnd('/'))/api/v1/databases/report" `
  -Method Post `
  -Headers @{ Authorization = "Bearer $Key" } `
  -ContentType 'application/json; charset=utf-8' `
  -Body ([Text.Encoding]::UTF8.GetBytes($body))

$response.data | Format-List    # databases / stores / today / yesterday
```

Notes for the task that runs it:

- `Invoke-RestMethod` sends `Expect: 100-continue` on large bodies in some .NET
  builds; if a proxy chokes, set `[ServicePointManager]::Expect100Continue =
  $false` before the call.
- Send the whole estate in one request. Two requests are two snapshots, and the
  second would make the first half look like it stopped billing.
- A 400 is worth logging with its `message` — it names the field the body is
  missing.
- The task needs no interactive login; the API key is the credential, so run it
  as the service account that owns the SQL connection.

## 5. What the page does with it

| The script sends | The page shows |
| --- | --- |
| `stores` + `today` + `yesterday` | The strip: Databases · Total stores · Today bill count · Yesterday bill count |
| `errors` | Amber strip above the table |
| `lastDate` | “Latest bill date”, or “No bills” |
| `lookback` | The idle wording, “Idle 7 days” |
| — | Stores sorted newest bill first; the first row is bold with a `latest bill` tag |

Added in migration `0052_billing_reports.sql`. Only the newest snapshot is
kept; the table can grow a history column later without changing this contract.
