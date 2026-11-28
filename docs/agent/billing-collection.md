# Billing collection: from `Run-DBBillingReport.ps1` to the agent

The PowerShell collector read the right things. It read them one server at a time,
wrote an HTML file on that server, and depended on a scheduled task and a
hand-edited settings block. The native agent keeps the readings and drops the
rest: it runs as a service, reads every connection the portal gives it, and posts
one JSON snapshot to `POST /api/v1/agents/billing`.

This page is the port's specification — what the script did, what the agent does
instead, and the exact queries. It is also the answer to "why did the numbers
change" for anyone comparing the two.

---

## 1. What the script did

| Step | The script | Notes |
| --- | --- | --- |
| 1 | Read settings from `-Name` arguments, then `BR_<Name>` environment variables, then defaults | No `param()` block: the wrapper set environment variables |
| 2 | Opened one SQL Server connection with `ApplicationIntent=ReadOnly` and `NOLOCK` everywhere | Read-only, but not enforced |
| 3 | Listed user databases from `sys.databases` | Skipped system databases |
| 4 | Read MDF and LDF sizes from `sys.master_files`, `type` 0 = MDF, 1 = LDF, `size × 8 ÷ 1024` MB to two decimals | Pages are 8 KB |
| 5 | Took the file's folder with `Split-Path -Parent`, joined folders with `" ; "` | Display only |
| 6 | Discovered `SaleInformation` and `store` per database, any schema, and validated the columns against `sys.columns` | So a renamed table did not break the run |
| 7 | Counted bills for today (`billdate >= @d AND billdate < DATEADD(DAY, 1, @d)`) and yesterday (`@y .. @d`) with `TransID = 1`, and `TransactionValidity = 0` when that column exists | The POS marks a voided bill in one of two ways |
| 8 | Found each store's last bill with `MAX(CAST(CAST(billdate AS date) AS datetime) + CAST(TRY_CAST(billtime AS time) AS datetime))` | Date plus time, so the chip reads `29 Nov 2026 00:06` |
| 9 | `LEFT JOIN`ed the store table so a store with no bills still appeared, with a 7-day lookback | The row an operator needs is the *silent* store |
| 10 | Accumulated errors, listed skipped databases, and rendered an HTML report | The HTML then had to be read on the server |

The problems were not in the SQL. They were around it: one server per scheduled
task, a settings block edited in place, an HTML artefact nobody could query, and
no way to change any of it from the portal.

## 2. What the agent does instead

| Concern | Script | Agent |
| --- | --- | --- |
| Runtime | PowerShell + scheduled task | Compiled single executable + Windows service / systemd unit |
| Servers per install | One | Every connection the portal sends, SQL Server and MySQL in the same run |
| Settings | `-Name` args, env vars, defaults | `agent.json` (URL, key) on the box; connections and schedule in the portal |
| Credentials | In the task definition or the script | Encrypted in the portal (`AES-256-GCM`, `AGENT_SECRET_KEY`), sent on check-in only |
| Output | HTML file | `POST /api/v1/agents/billing` → the Databases page |
| Errors | A section in the HTML | `meta.errors` on the report → banner on the page, and the log on the box |
| Frequency | Whatever the task scheduler said | `billing_interval_seconds` on the agent row, changed in the portal |

The SQL is the same in substance. Four things changed on purpose:

1. **One query per database, not one per store per day.** Today, yesterday and
   the last bill are conditional sums over the same scan.
2. **The store list always comes from the store table** when one exists, so a
   store that never billed is still a row — the same `LEFT JOIN` the script used,
   with the window starting at the lookback boundary instead of yesterday.
3. **Empty is a failure.** A run that reads no database is not posted: posting it
   would replace the last good snapshot with "the estate has no databases".
4. **Skips are reported, not swallowed.** A database without the sale table is
   listed with the reason, and the rest of the run continues.

## 3. The SQL Server query

Discovery, per database, over `INFORMATION_SCHEMA.COLUMNS`:

- the sale table is the configured name, else the table with a bill date column
  **and** `TransID`;
- the store table is the configured name, else a table with both a store code and
  a store name column;
- the bill date, bill time and store columns fall back to a candidate list when
  the configured name is absent.

Counting, one round trip:

```sql
-- @from = report day − lookback, @tomorrow = report day + 1 day
WITH b AS (
  SELECT CAST(storecode AS varchar(40)) AS code,
         DATEADD(SECOND,
                 DATEDIFF(SECOND, CAST('00:00:00' AS time), CAST(billtime AS time)),
                 CAST(CAST(billdate AS date) AS datetime)) AS at
    FROM [SaleInformation] WITH (NOLOCK)
   WHERE TransID = 1
     AND billdate >= @from AND billdate < @tomorrow
)
SELECT CAST(s.storecode AS varchar(40)) AS code,
       CAST(s.storename AS nvarchar(160)) AS name,
       SUM(CASE WHEN b.at >= @today THEN 1 ELSE 0 END) AS today,
       SUM(CASE WHEN b.at >= @yesterday AND b.at < @today THEN 1 ELSE 0 END) AS yesterday,
       MAX(b.at) AS last
  FROM [store] WITH (NOLOCK) AS s
  LEFT JOIN b ON b.code = CAST(s.storecode AS varchar(40))
 GROUP BY CAST(s.storecode AS varchar(40)), CAST(s.storename AS nvarchar(160));
```

Notes that matter in the field:

- `WITH (NOLOCK)` is deliberate. Counting while the POS writes must not take a
  shared lock on `SaleInformation` during the evening rush; a count that is a few
  rows behind is a report, a blocked POS is an outage.
- `TRY_CAST` needs SQL Server 2012 or later. A 2008 box gets `billdate` alone and
  the chip shows a date without a time.
- `TransID = 1` is the script's definition of a real bill and is not configurable.
- Sizes still come from `sys.master_files` × 8 KB ÷ 1024, and the folder is taken
  from `physical_name` with the same "parent directory" rule.

## 4. The MySQL query

MySQL has no `sys.master_files`, no `INFORMATION_SCHEMA.COLUMNS` cost problem, and
no `NOLOCK`. The same discovery runs over `INFORMATION_SCHEMA` filtered by
`TABLE_SCHEMA`, and the count is:

```sql
WITH b AS (
  SELECT CAST(storecode AS CHAR) AS code,
         CAST(CONCAT(DATE(billdate), ' ', COALESCE(billtime, '00:00:00')) AS DATETIME) AS at
    FROM `eShopaid_Ajfan`.`SaleInformation`
   WHERE TransID = 1 AND billdate >= ? AND billdate < ?
)
SELECT CAST(s.storecode AS CHAR) AS code,
       CAST(s.storename AS CHAR) AS name,
       SUM(CASE WHEN b.at >= ? THEN 1 ELSE 0 END) AS today,
       SUM(CASE WHEN b.at >= ? AND b.at < ? THEN 1 ELSE 0 END) AS yesterday,
       MAX(b.at) AS last
  FROM `eShopaid_Ajfan`.`store` AS s
  LEFT JOIN b ON b.code = CAST(s.storecode AS CHAR)
 GROUP BY CAST(s.storecode AS CHAR), CAST(s.storename AS CHAR);
```

Sizes are `DATA_LENGTH` (reported as MDF) and `INDEX_LENGTH` (as LDF) from
`INFORMATION_SCHEMA.TABLES`; both are labelled MDF/LDF on the page so a mixed
estate reads the same way. The file folder is `@@datadir`.

## 5. Field mapping

The body the agent posts is the one the ingest endpoint already accepts
(`lib/billing/report.ts`), so nothing on the portal side had to change shape:

| Agent | API field | Page |
| --- | --- | --- |
| `databases[].host` | `host` / `server` | server chip, group header |
| `databases[].db` | `db` / `database` | row title |
| `databases[].mdf`, `.ldf` | `mdf`, `ldf` (MB, 2 dp) | size column |
| `databases[].mdfPath`, `.ldfPath` | `mdfPath`, `ldfPath` | file path under the row |
| `databases[].stores` | `stores` | store count |
| `databases[].bills` | `bills` / `today` | **Bills today** |
| `databases[].yesterday` | `yesterday` | **Yesterday** |
| `databases[].lastDate` | `lastDate` | latest-bill chip |
| `stores[].code` | `code` | store code |
| `stores[].name` | `name` | store name |
| `stores[].today`, `.yesterday`, `.last` | `today`, `yesterday`, `last` | per-store counts and chip |
| `meta.reportDate` | `reportDate` | **Database and store billing** header date |
| `meta.generated` | `generated` | "collected at" |
| `meta.servers` | `servers` | strip |
| `meta.lookback` | `lookback` | `Idle N days` |
| `meta.errors[]` | `errors` | banner and per-database note |

Limits enforced by the endpoint, and therefore by the agent: 500 databases,
20,000 stores, 50 errors, lookback 1–90 days (default 7).

## 6. What is deliberately not ported

- **The HTML report.** The page is the report. `GET /api/v1/billing/report` returns
  the same snapshot as JSON for anything that needs it.
- **`TransactionValidity = 0`.** The script applied it only where the column
  exists. The agent counts `TransID = 1`, which is the definition that does not
  vary between builds; if a site voids bills in place, add the predicate in the
  collector rather than in the query.
- **A settings block in a file.** The connection list is portal data. The box
  holds a URL and a key.
- **PowerShell.** No script, no execution policy, no task scheduler.
