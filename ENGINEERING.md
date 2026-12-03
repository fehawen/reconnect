# reconnect — Engineering specification

**Status:** implementation specification for the first maintained release
(v0.1.0)

**Audience:** developer or coding agent implementing a new repository from
scratch

**Product:** a local browser for JSONL reconnaissance inventories produced by
the reconnoisseur tool suite

## 1. Objective and implementation instructions

[reconnoisseur](https://github.com/fehawen/reconnoisseur) is a separate suite of
Go reconnaissance tools. Its tools write v1 JSON Lines (JSONL) files that
reconnect can import.

- subdominer emits discovered hostnames and certificate wildcards with discovery
  evidence.
- urleech emits absolute HTTP(S) URLs with discovery evidence.
- probator emits DNS, HTTP, and HTTPS probe snapshots for hostnames and records
  skipped probes for certificate wildcards.

reconnect lives in its own repository. Users run the tools independently, then
import their output into reconnect to browse, filter, inspect, and export the
inventory. Section 5 defines the import contract, and Appendix A lists the
relevant upstream Go definitions.

Build `reconnect` as a standalone, maintainable application, not a
demonstration, generated mockup, or disposable prototype. A researcher imports
JSON Lines files, browses inventories by target, combines filters, inspects
discovery and probe evidence, and exports the matching records for further
processing by independent tools.

The application is deliberately passive. It must not execute reconnoisseur,
contact discovered hosts, resolve DNS, retrieve remote evidence, fetch favicons,
or launch scans. Imports are data, not instructions. No cloud service, API key,
hosted database, account, or telemetry is required.

This document is the implementation contract. Read it in full before writing
code. Implement in the ordered milestones in section 18. At each milestone, run
the relevant checks, review the changes for readability, and record unresolved
issues. Prefer small complete changes over large speculative scaffolds. Do not
add future features merely because they are conventional in web applications. If
a material requirement is ambiguous or an implementation decision would change a
documented contract, record the proposed decision and ask the maintainer rather
than silently changing the contract.

Do not edit reconnoisseur or introduce a dependency on its runtime. If its
source is available locally, confirm the schema against the Go structs listed in
Appendix A. If a newer checkout disagrees with this specification, report the
discrepancy before changing the importer. The supplied fixtures below are
sufficient to implement the documented v1 contract without the Go repository.

## 2. Product requirements and non-goals

### Required for the first release

- Import one local JSONL file at a time, including files containing multiple
  domains and multiple reconnoisseur record types.
- Create targets automatically as a consequence of successful ingestion; no
  manual target creation.
- Group inventories by registrable root domain, but preserve each record's
  original declared reconnaissance scope (`domain`).
- Store concrete hostname, certificate wildcard and absolute HTTP(S) URL records
  without conflating them.
- Enrich matching subdominer and probator records while retaining every original
  observation; relate urleech URLs to concrete hostnames without treating them
  as the same entity.
- Display a dense, readable table with URL/hostname, query parameters, provider
  information, DNS/HTTP/HTTPS results, timestamps and a details dialog.
- Support combined server-side filters, stable sorting, pagination, and a total
  result count.
- Discover exportable fields dynamically across the entire matching result set;
  export selected fields as JSONL or complete merged records suitable for
  downstream tools.
- Support light, dark and system themes.
- Automatically create the default database; let the user select another
  existing reconnect database from the UI, with activation on server restart and
  no hot swap.
- Provide reproducible setup, build, test and production commands, documented
  storage behavior, and representative fixtures.

### Explicit non-goals

No active recon, crawling, exploitation, scope-file editor, automatic
scheduling, credential management, collaboration, authentication system,
deployment automation, plugins, external integrations, general-purpose SQL
console, custom rule language, delete/undo UI, or automatic backup rotation in
v0.1. No import of arbitrary unrelated JSON formats. Do not add a service worker
or external CDN. Do not create synthetic inventory entries merely because an
observed URL mentions a hostname.

## 3. Technology and repository structure

Retain the original project's general architecture: Node.js, TypeScript, React,
Fastify, Vite and SQLite. Use Node.js 24 or newer, selecting and documenting a
currently supported Node version for development and testing. Use Yarn 4
workspaces with the node-modules linker. Pin Yarn in package.json and commit
yarn.lock. Use a compatible, maintained set of dependencies rather than blindly
copying old version pins. Verify installation on the chosen runtime. Do not add
a dependency when a straightforward platform facility suffices.

| Layer               | Choice                                                                                               |
| ------------------- | ---------------------------------------------------------------------------------------------------- |
| Server              | Fastify; `@fastify/multipart`; `@fastify/static` for built UI                                        |
| Database            | SQLite via `node:sqlite`; prepared SQL, explicit migrations, no ORM                                  |
| Registrable domains | `tldts`, with private suffixes enabled                                                               |
| Runtime contracts   | Zod or equivalent explicit validators; use one approach consistently                                 |
| UI                  | React + Vite, plain CSS and CSS custom properties                                                    |
| Tests               | Vitest, Fastify injection, temporary SQLite databases; a small browser end-to-end suite (Playwright) |
| Formatting          | Prettier and a minimal ESLint setup, plus strict TypeScript                                          |

Use the SQLite module included in the supported Node runtime. Verify that the
target Node build provides `node:sqlite` and document the platforms tested.
Preserve the existing reconnect database schema and file compatibility when
changing the driver.

Suggested repository layout (adjust names if there is a concrete reason; retain
boundaries):

```text
reconnect/
  AGENTS.md                 # short repo-specific coding rules derived from this spec
  ENGINEERING.md            # this document
  README.md
  package.json
  package-lock.json
  tsconfig.base.json
  eslint.config.js
  .prettierrc.json
  .gitignore
  shared/
    package.json
    src/
      json.ts
      reconnoisseur.ts
      contracts.ts
      filters.ts
  server/
    package.json
    src/
      index.ts              # process startup and shutdown only
      app.ts                # Fastify factory, no listening side effects
      config.ts
      api/
      database/
        migrations/
        connection.ts
        targets.ts
        entries.ts
        observations.ts
        queries.ts
      normalization/
      ingestion/
      projection/
      export/
    tests/
  web/
    package.json
    index.html
    src/
      main.tsx
      App.tsx
      api/
      components/
      features/
        inventory/
        import/
        filters/
        details/
        export/
        settings/
      styles/
    tests/
  fixtures/
    subdominer.jsonl
    urleech.jsonl
    probator.jsonl
    mixed.jsonl
    invalid.jsonl
  e2e/
  data/                     # gitignored runtime storage
```

Use native ESM consistently, explicit package exports, compatible TypeScript
module resolution, and a clean build order for shared, server and web. Avoid
duplicate declarations and server-only imports in the browser bundle. Shared
contracts describe the wire format, not SQLite internals. Prefer feature
boundaries over elaborate generic layers; a repository function may execute SQL
directly. No dependency injection framework or generic repository hierarchy.

Root commands must work from a clean checkout: `yarn install --immutable`,
`yarn dev`, `yarn build`, `yarn start`, `yarn test`, `yarn typecheck`,
`yarn lint`, `yarn format:check` and `yarn test:e2e`. Include `yarn format` to
apply formatting. `yarn start` serves built assets and API together. No
production dependency on the Vite development server.

## 4. Code readability and maintenance (mandatory)

Readability is a release requirement, not an optional cleanup. The prior
implementation frequently compressed multiple statements, long expressions and
complete JSX elements onto a single line; do not reproduce that style.

- Use Prettier with four-space indentation, LF endings, a 100-character print
  width, single quotes for TypeScript, no optional semicolons, and no optional
  trailing commas. Commit the config. The print width is a formatting guideline,
  not a reason to break strings unnaturally.
- One statement per line. Use blank lines between logical steps and consistent
  braces. Expand multiline object literals, SQL and JSX when that improves
  comprehension. No minified or manually compressed source, nested ternary
  chains or dense callbacks containing several unrelated operations.
- Prefer meaningful names (`normalizedHostname`, `selectedFieldPaths`,
  `ingestionBatchId`) over abbreviations. Use named helpers for meaningful
  domain operations, rather than burying logic inside JSX or HTTP handlers.
- Keep React components focused: table, row, filter controls, import dialog,
  parameter display, detail tree, export dialog and database panel should be
  separately understandable. Use semantic HTML and plain CSS; do not inline long
  style objects. Avoid a monolithic `App.tsx`, giant files and needless
  abstractions. File sizes are review signals, not arbitrary limits.
- Use strict TypeScript, including `noUncheckedIndexedAccess` where practical.
  Use `unknown` at input boundaries; validate/narrow before use. Avoid `any`,
  unjustified non-null assertions, broad type casts and blanket lint
  suppressions.
- Make error paths explicit. Comment non-obvious invariants, decisions and SQL
  behavior, not every statement. Keep business rules testable without a
  listening server or browser. Do not leave commented-out code, placeholder
  production implementations or untracked TODOs for required functionality.
- Keep generated files (lockfiles, compiled output) distinct from authored
  source. Never manually reformat compiled bundles as if they were source.

Example of preferred style:

```ts
function getRecordKind(value: string): RecordKind {
    if (value.startsWith('*.')) {
        return 'wildcard'
    }

    if (isAbsoluteHttpUrl(value)) {
        return 'url'
    }

    return 'hostname'
}
```

This is a classification illustration, not a validator. Validate each candidate
after classification. A coding agent must review frontend source for human
readability even when formatting checks pass.

## 5. reconnoisseur input contract (schema version 1)

### 5.1 Common fields

The current subdominer and urleech shared model is:

```go
type Result struct {
    SchemaVersion int        `json:"schema_version"`
    Domain        string     `json:"domain"`
    URL           string     `json:"url,omitempty"`
    Evidence      []Evidence `json:"evidence"`
}
```

Despite the Go `omitempty` tag, a non-empty `url` is required for an importable
inventory record. `schema_version` must be the integer 1. `domain` is the tool's
declared target/scope, not an arbitrary display label. All three current tools
use `url`; do not require or fall back to `hostname`. Older sample files may use
`hostname` despite also declaring version 1; reject those with a clear
legacy-format diagnostic, rather than silently guessing. A separate legacy
converter is out of scope.

| Tool       | `url` value                                    | Additional payload                                            |
| ---------- | ---------------------------------------------- | ------------------------------------------------------------- |
| subdominer | Bare DNS hostname or `*.` certificate wildcard | `evidence` array                                              |
| urleech    | Absolute HTTP(S) URL                           | `evidence` array                                              |
| probator   | Bare DNS hostname or `*.` certificate wildcard | `probator` object; input evidence is not retained by the tool |

A file may contain merged records exported by reconnect, with both `evidence`
and `probator`. Accept that shape and retain both. Reject an absolute URL with a
`probator` payload in the current contract: probator reports per-host
root-request observations, not endpoint probes. An identity-only record
containing the three common fields is allowed for re-import of selected-field
exports or filtered inventory.

### 5.2 Evidence fields (source spelling is authoritative)

| Field                       | JSON type                | Meaning                                                |
| --------------------------- | ------------------------ | ------------------------------------------------------ |
| `source`                    | string                   | provider identifier, not necessarily the tool name     |
| `observed_at`               | RFC3339 timestamp string | time the tool observed the evidence                    |
| `source_time`               | timestamp, optional      | time reported by the source                            |
| `valid_from`, `valid_until` | timestamp, optional      | validity interval                                      |
| `first_seen`, `last_seen`   | timestamp, optional      | source-reported sightings                              |
| `record_type`               | string, optional         | evidence classification                                |
| `reference`                 | string, optional         | provider reference; treat as untrusted text            |
| `wildcard`                  | boolean, optional        | provider marked wildcard evidence                      |
| `status_code`               | integer, optional        | historical/provider status, not a live probator result |
| `content_type`              | string, optional         | historical/provider content type                       |
| `method`                    | string, optional         | HTTP request method recorded by the source             |
| `request_headers`           | string[][], optional     | recorded request headers in original order             |
| `response_headers`          | string[][], optional     | recorded response headers in original order            |

Each header pair is `[name, value]`. Preserve pair order, duplicates and exact
strings. Display the pairs in order when inspecting evidence.

Accept an empty evidence array. If evidence is present, validate array shape,
object elements, nonempty `source`, valid `observed_at` and types of known
optional fields. Reject invalid known fields with useful paths. Do not require
optional fields or enumerate providers. Preserve unknown keys. Go emits
timestamps with up to nanosecond precision; retain their exact text, do not
round-trip them through JavaScript `Date` when storing evidence or deduplicating
it. Evidence timestamps and database ingestion timestamps are different
concepts.

### 5.3 probator fields (not heuristic aliases)

`probator` contains `dns`, `http` and `https` objects. Each has required `state`
(`success`, `error`, `skipped`). DNS optionally has `addresses` (string array),
`error` and `reason` (strings). HTTP and HTTPS use the exact names below:

| Field                   | JSON type         | Meaning                                                                 |
| ----------------------- | ----------------- | ----------------------------------------------------------------------- |
| `state`                 | enum              | probe outcome                                                           |
| `status_code`           | integer, optional | HTTP response code; 401/403/404/500 are not necessarily probe errors    |
| `final_url`             | string, optional  | URL of final response, not an identity key                              |
| `content_type`, `title` | string, optional  | response metadata                                                       |
| `duration_ms`           | integer, optional | duration, may be omitted when zero                                      |
| `error`, `reason`       | string, optional  | failure or skip explanation                                             |
| `tls_verified`          | boolean, optional | TLS verification observation; false is meaningful; absent means unknown |

Validate the required subobjects and known field types when `probator` exists.
Do not infer a successful probe from status alone, assume an absent boolean is
false, or require a status code on an error/skipped record. The input has no
dedicated probe timestamp; label import time as such. Current probator does
**not** serialize a redirect count, redirect chain, or initial request URL.
Missing redirect count means unknown, never zero. Do not infer the number of
redirects from `final_url`. A future optional `redirect_count` may be surfaced
only when explicitly supplied as a valid nonnegative integer; preserve unknown
fields now. Redirect count controls should be disabled with an explanation when
no values exist in the target, and support missing values when present. This is
a deliberate limitation imposed by the upstream format.

### 5.4 Fixtures (synthetic, schema-derived)

Copy these into fixture files (one JSON object per line). Use only reserved
example domains in automated tests. They are illustrative v1 records, not
captured network data.

subdominer:

```jsonl
{"schema_version":1,"domain":"example.org","url":"api.example.org","evidence":[{"source":"certspotter","observed_at":"2026-11-09T09:25:53.677543475Z","record_type":"certificate"}]}
{"schema_version":1,"domain":"example.org","url":"*.logs.example.org","evidence":[{"source":"crt.sh","observed_at":"2026-11-09T10:00:00Z","record_type":"certificate","wildcard":true}]}
```

urleech:

```jsonl
{"schema_version":1,"domain":"example.org","url":"https://api.example.org/search?q=one&q=two&empty=#/results","evidence":[{"source":"wayback","observed_at":"2026-11-10T10:00:00Z","status_code":200,"content_type":"text/html"}]}
{"schema_version":1,"domain":"example.org","url":"https://api.example.org/#/settings","evidence":[{"source":"commoncrawl","observed_at":"2026-11-10T10:00:00Z"}]}
```

probator:

```jsonl
{"schema_version":1,"domain":"example.org","url":"api.example.org","probator":{"dns":{"state":"success","addresses":["192.0.2.10"]},"http":{"state":"success","status_code":200,"final_url":"https://api.example.org/","content_type":"text/html","duration_ms":82},"https":{"state":"success","status_code":403,"final_url":"https://api.example.org/","title":"Forbidden","duration_ms":41,"tls_verified":true}}}
{"schema_version":1,"domain":"example.org","url":"*.logs.example.org","probator":{"dns":{"state":"skipped","reason":"wildcard_hostname"},"http":{"state":"skipped","reason":"wildcard_hostname"},"https":{"state":"skipped","reason":"wildcard_hostname"}}}
```

After importing the six lines into a clean database there must be one target,
four logical entries and six observation occurrences. The concrete hostname and
wildcard each have two observations. The two urleech URLs remain separate. A
repeat import must not create new logical entries or duplicate merged evidence.

## 6. Normalization, scope and identity

### 6.1 Design principles

Keep the raw source record, a canonical identity for matching, and an internal
classification separate. Never modify the raw observation. Do not use
`probator.http.final_url`, a certificate reference, a provider timestamp or a
redirect destination as an identity key.

Validate `domain` as an ASCII DNS name, matching the current Go DNS-label rules:
normalize surrounding whitespace, lowercase, remove a single terminal DNS root
dot; labels 1–63 characters, total at most 253, ASCII letters/digits/hyphen, no
leading/trailing hyphen, no empty labels. Accept punycode labels; do not
silently convert arbitrary Unicode hostnames into another identity. Do not use a
permissive URL parser as a DNS-name validator. Reject unsupported IP literals
and domains with no registrable root. This app is intentionally for domain-based
reconnoisseur inventories; document the restriction and report such records
explicitly.

For every identity, verify the hostname (wildcard prefix removed for checking
only) is equal to the normalized declared domain or ends with `.` + domain.
Reject suffix-confusion and out-of-scope values. This is an import integrity
check, not a substitute for an actual bug bounty program's include/exclude scope
rules.

### 6.2 Root grouping versus declared scope

Use `tldts` with `allowPrivateDomains: true` to determine the registrable root
from the normalized hostname. Verify the declared domain has a registrable root
and the two roots agree; reject inconsistent/private-suffix boundary records
with a clear error. Examples: `api.example.co.uk` -> `example.co.uk`;
`app.customer.github.io` -> `customer.github.io`. Use the full normalized
`domain` from the input as a separate `scope_domain` column. A target is a
grouping, not an assertion that its entire root domain is authorized.

One target per registrable root. Distinct declared scopes within a target are
preserved as distinct logical entries, even if their normalized identities
match. This deliberately follows reconnoisseur's `(domain, url)` aggregation key
and avoids ambiguous downstream `domain` values or mixing observations made
under different scopes. Make scope filterable and visible in the UI; default
view shows all scopes in the selected target. Do not rewrite `domain` to the
root.

### 6.3 Three record kinds

- `hostname`: a bare DNS name, lowercase, with terminal root dot removed. No
  scheme, port, path, query or fragment. Do not prepend `https://` to create the
  identity.
- `wildcard`: exactly one leading `*.` followed by a valid DNS name. Preserve
  the prefix in the identity; reject embedded, multiple and partially wildcarded
  labels. Never expand the wildcard or merge it with the base host. A wildcard
  is a certificate observation, not a concrete host. `*.example.org` and
  `example.org` are distinct.
- `url`: an absolute HTTP or HTTPS URL with a valid concrete DNS hostname. No
  wildcard in the authority. Validate scheme, authority, port range (1–65535),
  and malformed percent escapes. Lowercase scheme and hostname; remove one
  trailing DNS dot; omit exact default port; normalize absent path to `/`.
  Preserve path, percent escape spelling, case, query order, duplicate
  parameters, empty values, fragment, and non-default port. Preserve userinfo if
  present in a valid source URL, but handle credential-bearing values as
  sensitive text (no links, logs or network operations). Do not decode/re-encode
  a URL to generate identity; that may collapse distinct source strings.

reconnoisseur's URL normalizer explicitly retains fragments for client-side
routes. The old plan removed them; this version intentionally does not. WHATWG
`URL` serialization may collapse dot segments or otherwise rewrite
path/authority syntax. Validate and split the authority from the original
path/query/fragment, then construct the canonical identity with only documented
transformations. Use tested helper functions and keep the original string. A
WHATWG parser may assist with validation or display, but its serialized output
must not be the identity without verifying equivalence. Preserve explicit empty
query/fragment delimiters as supplied. Reject ambiguous/invalid syntax (e.g.
backslashes in authority, malformed port, control characters) rather than
repairing it. Keep Go-produced canonical strings stable.

### 6.4 Identity and examples

Unique logical key: `(target_id, scope_domain, kind, normalized_value)`. Store
`hostname` for both concrete host and URL rows; for wildcard store the base
separately and exclude wildcard rows from concrete-host relationships.

| A                                          | B                                      | Match?                            |
| ------------------------------------------ | -------------------------------------- | --------------------------------- |
| `API.example.org.`                         | `api.example.org`                      | Yes, same scope and hostname kind |
| `*.example.org`                            | `example.org`                          | No                                |
| `api.example.org`                          | `https://api.example.org/`             | No, related                       |
| `https://API.example.org:443`              | `https://api.example.org/`             | Yes                               |
| `http://api.example.org/`                  | `https://api.example.org/`             | No                                |
| `https://api.example.org/a`                | `https://api.example.org/a/`           | No                                |
| `https://api.example.org/?a=1&b=2`         | `https://api.example.org/?b=2&a=1`     | No                                |
| `https://api.example.org/#/one`            | `https://api.example.org/#/two`        | No                                |
| `https://api.example.org/a/../b`           | `https://api.example.org/b`            | No (do not collapse paths)        |
| `api.example.org` with scope `example.org` | same host with scope `api.example.org` | No; same target, different scope  |

Use normalized values in merged exports and the primary table display; original
spellings remain available in observations. Do not discard any unknown source
fields during normalization.

### 6.5 Host relationships

A URL row may display the latest known probator snapshot of its exact concrete
hostname under the same declared scope and target. It is labeled **host probe**,
not endpoint status. The relationship is derived, not an extra inventory record.
A URL with no matching hostname/probe remains unprobed; a wildcard does not
confer probe data onto any host. Show the linked hostname entry if it exists. Do
not copy inherited probes into URL record JSON or exports. Keep URL evidence
status distinct from host-probe status in all presentation and filters. A host
probe may be stale; always display its import time.

## 7. Persistence and database lifecycle

Use SQLite with foreign keys enabled on every connection, WAL mode, and a
bounded busy timeout (e.g. 5 seconds). Treat the server as the sole writer. Keep
migrations in ordered, reviewed SQL files. Run migrations transactionally and
check versions before touching an existing database. Do not rely solely on
`CREATE TABLE IF NOT EXISTS` for opening arbitrary files.

Recommended logical schema; exact SQL types/constraints may be refined in
implementation provided invariants are retained:

| Table                  | Required fields and purpose                                                                                                                                                                                                               |
| ---------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `application_metadata` | singleton identity `reconnect`, DB schema version (current 3), creation time; distinct from source `schema_version`                                                                                                                       |
| `targets`              | integer ID, unique `root_domain`, `created_at`, `updated_at`, `last_seen_at`                                                                                                                                                              |
| `entries`              | ID, target FK, `scope_domain`, `kind`, `normalized_value`, `hostname`, `original_value` (first), `created_at`, `updated_at`, `last_seen_at`, `merged_data_json`, nullable current probe payload/observation reference, `has_query_params` |
| `ingestion_batches`    | ID, sanitized original basename, bytes, SHA-256, import time, nonblank line count, accepted/new/enriched/unchanged/rejected counts, limited structured errors                                                                             |
| `observations`         | ID, entry FK, batch FK, physical line number, import time, exact UTF-8 JSON line text, content fingerprint, optional conflict metadata; unique `(batch_id, line_number)`                                                                  |
| `entry_sources`        | entry FK, provider identifier, unique pair; derived from unioned evidence; index provider-to-entry                                                                                                                                        |
| `entry_query_params`   | entry FK, ordinal, decoded name, decoded value; unique `(entry_id, ordinal)`                                                                                                                                                              |

Target notes use a separate `target_notes` table with a target foreign key,
title, plain-text body, ordered JSON list of titled snippets, and timestamps.
The Notes view lists note metadata and loads full text on demand. Create and
edit requests accept up to 16 MiB of JSON. Render report and snippet content as
plain text and use code blocks for snippets. Notes stay outside the inventory
projection and JSONL export.

Use additional extracted/indexed columns for current DNS/HTTP/HTTPS state,
status, TLS, duration or redirect count where needed by queries; avoid
duplicating all JSON fields. Index identity uniqueness; target+scope;
target+kind+hostname; target+updated/created timestamps; observations by
entry/import order; query parameter name/value; provider source; and status
fields as justified by query plans. Ensure deterministic collation for identity
values. Use SQL CHECK constraints for enums/counts and JSON validity where
available. Avoid a general EAV store.

An observation is immutable and corresponds to **one accepted input line**, even
if the same entry occurs multiple times in one upload. Do not merge raw
observations within a batch. Store raw JSON text so unknown values, large
integer literals, original ordering and high-precision timestamps are
recoverable. For the merged representation, avoid silently losing non-safe
integers: use a lossless JSON parser/serializer if needed, or reject unsafe
numeric values with a documented line error rather than round them. Support all
expected current v1 types and preserve ordinary unknown values. Reject duplicate
JSON object keys (ambiguous) with a bounded parser/validator or document a
deterministic policy while retaining raw bytes. Never silently lose data in the
merged representation. Guard special property names (`__proto__`, `constructor`,
`prototype`) using own-property access and safe dictionaries or reject them
explicitly; test the chosen handling.

`created_at` = first successful import of the logical entry. `updated_at` = last
change to its projected semantic data (including evidence, new nonconflicting
fields or changed latest probe); `last_seen_at` = latest accepted import even if
unchanged. All are UTC ISO timestamps with consistent precision. API maps these
to `createdAt`, `updatedAt`, `lastSeenAt`; they are not injected into default
reconnoisseur exports. Target timestamps follow the same principles. Observation
count and last seen time can change without marking a data change. Use injected
clocks in tests.

## 8. Ingestion workflow and enrichment

### 8.1 Upload behavior

Accept multipart field `file`, one file, max 50 MiB by default. Bound per-line
bytes (default 4 MiB), JSON nesting depth (e.g. 64), request duration, and
returned error count (100). Stream upload into a privately created temporary
file while enforcing byte limit and computing a digest; do not buffer all lines
or all records in memory. Validate UTF-8 strictly, support LF and CRLF, an
optional UTF-8 BOM on the first line, blank lines and a final line without
newline. Split by bytes without corrupting multi-byte UTF-8. Clean up temporary
files on every outcome. Do not use the supplied filename as a filesystem path.

Process lines sequentially and use a transaction for all accepted lines and
batch metadata. Parsing/validation failures are line-level rejections; continue
with valid lines. Unexpected database errors, abort before commit, or
request-level failures roll back the batch and return a clear error. Do not
leave orphaned batch rows or partially updated derived indexes. Use prepared
statements reused within the batch. A synchronous SQLite writer can block the
event loop; use one dedicated worker for long database operations if necessary
to meet responsiveness tests, or document a serialized bounded import with clear
UI busy state. Keep SQLite transaction callbacks synchronous. A staged file can
be read synchronously in bounded chunks in a worker or equivalent synchronous
transaction implementation.

For each nonblank line: parse safely; validate common schema and known payload;
classify kind; normalize and verify scope; resolve/create target; find logical
entry; append observation; compute new projection; update entry and derived
indexes; update counters. Batch status reports accepted, inserted, enriched,
unchanged and rejected counts, and per-line error codes/paths/messages.
`accepted = inserted + enriched + unchanged`; `processed = accepted + rejected`;
these count input lines, not unique entries. Include per-target summary counts
so mixed files can be understood. An all-invalid file records a completed
rejected batch but creates no targets; a failed transaction records no
successful batch. Re-importing a file creates a new batch/observations by
design, not new inventory identities.

Provider names come from `evidence[].source`. Filename is display metadata.
Never use speculative aliases (`status`, `statusCode`, `http` at top level) to
infer v1 fields.

### 8.2 Projection and conflict policy

Raw observations are authoritative history. `merged_data_json` is a
deterministic derived view for export and inventory. It can be rebuilt from
observations in their insertion order, and is not a claim that every field was
observed simultaneously.

1. Set identity fields `schema_version`, `domain`, `url` from validated
   canonical values. They cannot be overwritten by arbitrary payloads.
2. Union `evidence` by structural equality: canonical object key ordering, array
   order significant within a value, types significant, timestamp strings exact.
   Do not collapse observations from the same source just because source names
   match. Deduplicate both against existing values and within the incoming
   array. Preserve stable first-seen order for the union.
3. Replace the entire `probator` object with the latest accepted
   probator-bearing observation for that identity (order by monotonic
   observation ID, not wall-clock time). Never recursively merge probe
   snapshots: an older successful status/address/TLS value must not remain
   current after a newer error/skipped result omits it. Import time is the
   ordering proxy because the tool does not supply a probe timestamp. A
   historical file imported later may become current; make that limitation
   visible. Identical snapshots do not change `updated_at`; refresh the latest
   observation link/import time. A subdominer record lacking `probator` does not
   remove the current snapshot.
4. For other unknown fields, add absent fields, merge plain objects recursively,
   retain the first value on incompatible types/scalar conflicts, and record
   conflicting paths plus observation references. Do not treat `false`, `0`,
   empty strings, arrays, or `null` as missing. For unknown arrays retain the
   first array as an ordered value (do not assume set semantics); differing
   arrays are conflicts. Only known set-like evidence is unioned. Never splice
   data from multiple probe snapshots.
5. Retain all conflicts in immutable observations and expose them in the detail
   view; show which value the projection uses. If only a conflicting historical
   value is added without a projection change, report unchanged and preserve the
   conflict. Optionally present conflict counts separate from enrichment
   counters.

Example: first import successful HTTPS 200, then import HTTPS `error` with
`error: "timeout"`. Current HTTPS status becomes unknown, state becomes error,
and the earlier 200 remains inspectable in history. An additional evidence
record enriches the same hostname without restoring the old HTTPS status.

Projection changes must be detected by structural equality, not formatting, key
order or observation count. Keep derived query/source/status indexes consistent
transactionally. Add a test comparing incremental projection to a rebuild from
raw observations.

## 9. Filtering, sorting and query semantics

Create one validated filter contract and one shared server query builder used by
entry listing, result counts, field discovery and export. No client-side
filtering of just the visible page. All filters are optional except target;
combine different filters with AND. Multiple selected values within a single
categorical filter use OR. Document the exact semantics and use the same logic
throughout.

### 9.1 Initial filters

| Filter                             | Semantics                                                                                                                        |
| ---------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| Search                             | Case-insensitive literal substring across identity and merged JSON; document ASCII/Unicode case behavior; no regex or SQL syntax |
| URL/hostname contains              | Literal substring of canonical identity                                                                                          |
| Kind                               | hostname, wildcard, URL                                                                                                          |
| Scope                              | one or more exact declared domains within target                                                                                 |
| Hostname                           | exact concrete host (URL/hostname); wildcard base separately labeled                                                             |
| Evidence source                    | exact provider identifier from evidence                                                                                          |
| URL scheme                         | HTTP or HTTPS for URL entries only; not probe protocol                                                                           |
| Has parameters                     | yes/no/any, based on actual parsed query pairs                                                                                   |
| Parameter name                     | exact decoded name, case-sensitive                                                                                               |
| Parameter value                    | exact or contains (explicit UI selector), matched to the same parameter occurrence if name is specified                          |
| DNS state                          | success/error/skipped/unobserved                                                                                                 |
| HTTP probe state/status            | state and/or exact status or class (2xx etc.) of HTTP snapshot                                                                   |
| HTTPS probe state/status           | corresponding HTTPS values independently                                                                                         |
| TLS verified                       | true/false/unknown; HTTPS snapshot                                                                                               |
| Probe final URL/title/content type | literal substring of selected protocol's current observation                                                                     |
| Redirect count                     | explicit per-protocol minimum/maximum or unknown, when upstream supplies values                                                  |
| Evidence status                    | optional distinct filter for `evidence[].status_code`, not conflated with probe status                                           |
| Created/updated/last seen          | UTC date-time range for application metadata                                                                                     |

Probe filters and display default to the current effective **host** probe for a
URL, using the relationship from section 6.5; for hostname and wildcard records
use their own probe. Include a selector
`probeSource = any | direct | inherited | none` so users can separate host and
URL data. A URL status filter must clearly say host probe status, not endpoint
status. An absent snapshot and a snapshot with `state: skipped` are not
equivalent. A status value can be present alongside an error (e.g. response
received but body read failed); a state filter is separate. Never manufacture a
successful response or missing numeric value. If a single either-protocol
selector is offered, status/state/range constraints belonging to it must match
the same protocol; do not cross-match HTTP and HTTPS.

### 9.2 Query parameter rules

Parse only the query portion of URL records, stopping at the fragment. Preserve
repeated names and input order. Use URLSearchParams-compatible form decoding for
display/filtering: percent-decoding and `+` as space. Store decoded pairs in
`entry_query_params` without modifying canonical URL strings. Explicit empty
values and a bare key are represented with value `''`; keep the original URL
visible to distinguish syntax. `?` alone or an empty query with no pairs does
not count as having parameters. `#/?x=1` does not count either.
Hostnames/wildcards have zero pairs and match the no-parameters filter (kind
filter can restrict to URLs). Do not use `instr(url, '?')` to implement
parameter presence. Test duplicate pairs, blank names, Unicode decoding and
literal `%` and `_` searches. If both name and value are set, match a single
indexed row, not two independent EXISTS clauses.

### 9.3 Query implementation

Use parameterized SQL and explicit allowlists for sort columns/directions;
escape LIKE wildcard characters when the search is literal. Prefer indexed
normalized columns, EXISTS subqueries and a single well-defined effective-probe
join to avoid duplicate rows. Do not load all matching entries to filter or sort
in JavaScript. Use stable ordering with entry ID as final tie-breaker. Initial
default: `updatedAt DESC, id DESC`; allow sorting by identity, kind, scope,
created/updated/last seen, and HTTP/HTTPS status (unknown last). Default page
size 50, selectable 25/50/100/200, maximum 200. Page numbers start at 1;
validate rather than silently accepting invalid or unbounded parameters. Results
include exact total, page and page size. Reset page to 1 when filters, target or
sort change; handle a page becoming empty after changes.

Count and page rows against the same database snapshot. Fetch lightweight
summaries without full evidence arrays. Details are loaded on demand by entry
ID. Field discovery and export iterate the complete filtered set with bounded
memory. Reuse one transaction/read snapshot per operation where necessary.
Concurrent imports may make two separate requests see different data; return a
monotonic database revision (increment on each successful batch) with list and
field results, and require/validate that revision for export if the user wants
the exact previously previewed dataset. If stale, return 409 with instructions
to refresh. Do not hold an open transaction across UI interactions.

## 10. Export

Export one record per matched logical entry, not one per observation, in the
same stable sort order as the inventory (ignoring pagination). By default export
the canonical merged record, including `schema_version`, `domain`, `url`,
`evidence` and/or current `probator` where present, plus preserved unknown
fields. No application metadata, inherited host probe or artificial `hostname`
field in the default export. It must be reusable as reconnoisseur v1 JSONL input
where the downstream tool supports the record kind. In particular, probator
accepts hostname/wildcard records, not mixed urleech URLs; explain the kind
filter for exporting to probator.

### 10.1 Dynamic field discovery

Traverse the actual merged records matching all active filters, not only the
current page, not a hardcoded schema, and not historical observations. Return a
field tree/list with typed paths, value types and count of entries in which the
path occurs (count an entry once, even if multiple array elements contain the
field). A present `null` is present. Include array fields and support selecting
either whole arrays or nested fields within arrays of objects. Keep a bounded
traversal and report a clear limit error if necessary; do not silently truncate
selectable paths.

Use unambiguous path tokens, not naive dot splitting. Recommended API
representation is a typed array of `{ key: string }` and `{ each: true }`
segments; the wildcard segment means each array element, and a key can literally
contain a dot or asterisk. UI may display `evidence[].source` but the wire
representation must distinguish a literal key from traversal. Allow selecting
parent and child; parent selection subsumes children. Never evaluate paths as
code or use prototype-inherited properties. Validate selections, cap count/depth
and reject malformed requests.

Example: selected paths `schema_version`, `domain`, `url`, `evidence[].source`,
`evidence[].observed_at` produce:

```jsonl
{
    "schema_version": 1,
    "domain": "example.org",
    "url": "api.example.org",
    "evidence": [
        {
            "source": "certspotter",
            "observed_at": "2026-11-09T09:25:53.677543475Z"
        }
    ]
}
```

Nested objects retain their structure. For array-of-object projection, preserve
order and include only selected fields in each matching element; omit elements
with none of the selected children, but retain a selected empty array. Never
flatten arrays into an object with numeric keys or mix fields from different
elements. Selecting an entire array returns it unchanged. Missing keys are
omitted, not synthesized as null. For heterogeneous arrays, a selected nested
key applies only to object elements containing it; whole-array selection
preserves all elements. Test keys with dots, brackets, Unicode and
reserved-looking names.

### 10.2 Export modes and transport

- **All fields** (default): full merged v1 records.
- **Selected fields**: exact selected projection; common identity fields
  preselected and a visible warning if the user removes any. Warn that a
  projection can cease to satisfy the v1 schema, especially a partial `probator`
  or incomplete evidence object. The ability to select arbitrary fields is
  required, not a promise that every projection can be re-imported.

The field-selection UI must list actual available fields and counts, support
search, clear/select all, parent selection and a preview of a projected matching
record. Disable download if no fields are selected or no entries match, with a
clear message. Selection is independent of table columns. Application metadata
may be offered separately in a later release, not silently appended now.
Historical originals are accessible in details; a separate full history export
is not required for v0.1.

Optional export redaction accepts separate rule lists in
`redaction.requestHeaders`, `redaction.responseHeaders` and
`redaction.queryParameters`. Each rule contains a `name` and an `action` of
`redact` or `remove`. Header names are matched case-insensitively within
evidence. Query names are decoded as URL search parameters and matched
case-sensitively in the record URL, HTTP(S) evidence references and HTTP(S)
probe final URLs. Redaction replaces every matching value with `[REDACTED]`.
Removal drops every matching pair and omits the query delimiter when no
parameters remain. Unchanged pairs stay in their original order. Apply rules
before selected-field projection, using the same rules in the preview and
download. Stored observations, filters and counts are independent of these
export rules.

Use POST for complex selected paths and filters, stream NDJSON with a UTF-8
newline after every record and content type `application/x-ndjson`. Set safe
`Content-Disposition` using target root and date, not raw uploaded filename.
Support browser download, cancellation, and error handling before streaming;
once streaming has begun, abort on error and log a sanitized diagnostic. Do not
buffer the whole export on the server. Use a browser streaming/download
mechanism where practical; if a Blob is used for v0.1, document the browser
memory cost and enforce an explicit size limit or provide a form/download
endpoint. No network requests to input URLs.

## 11. HTTP API

Use `/api` prefix, JSON response contracts shared with the web workspace, and
consistent validation for query strings, params and bodies. Use explicit
response DTOs (camelCase for application metadata; preserve snake_case inside
source JSON). Use `app.inject()` tests without opening a port. No SQL errors,
stack traces, local secrets or raw input contents in error responses.

| Method and path                                    | Responsibility                                                                         |
| -------------------------------------------------- | -------------------------------------------------------------------------------------- |
| GET `/api/health`                                  | readiness, app version, database schema version; no filesystem paths                   |
| GET `/api/config`                                  | active/pending DB paths and restart status; local-origin only                          |
| GET `/api/targets`                                 | targets, counts by kind, timestamps, available scopes                                  |
| POST `/api/import`                                 | single multipart file, validated import and batch report                               |
| GET `/api/imports`                                 | paginated import history, optional target association                                  |
| GET `/api/imports/:id`                             | batch summary and limited line errors                                                  |
| GET `/api/targets/:id/notes`                       | paginated note metadata                                                                |
| POST `/api/targets/:id/notes`                      | create a note for the target                                                           |
| GET `/api/targets/:id/notes/:noteId`               | load a note belonging to the target                                                    |
| POST `/api/targets/:id/notes/:noteId`              | edit all fields of a note belonging to the target                                      |
| GET `/api/targets/:id/filter-options`              | available scopes, providers, statuses and redirect availability                        |
| GET `/api/targets/:id/entries`                     | validated filters, sort, page, pageSize, summaries, total, revision                    |
| GET `/api/entries/:id`                             | merged JSON, metadata, conflict summary, effective probe provenance and host link      |
| GET `/api/entries/:id/observations`                | paginated observation metadata (no giant raw payload by default)                       |
| GET `/api/entries/:id/observations/:observationId` | raw observation text and provenance; ensure observation belongs to entry               |
| POST `/api/targets/:id/fields`                     | filter body; full-result field discovery, count, revision and sample projection source |
| POST `/api/targets/:id/export`                     | filter/sort body, mode, selected paths, optional expected revision; NDJSON             |
| POST `/api/database/prepare`                       | validate existing DB path and persist pending selection                                |
| POST `/api/database/cancel`                        | cancel pending switch without touching active connection                               |

Use a single typed filter schema for GET query conversion and POST body
validation. Choose a documented repeated-query-key or comma-free representation
for arrays; do not accept multiple inconsistent encodings. Standard response
shape for errors:
`{ "error": { "code": "INVALID_FILTER", "message": "...", "details": [...] } }`.
Use 400 for invalid input, 404 for missing entry/target/batch, 409 for stale
revision or busy/conflicting operations, 413 for upload too large, 415 for
unsupported content type, and 500 for unexpected failure. A completed upload
with invalid individual lines returns success with rejection counts; a
request-level or fatal DB failure does not. Do not use a successful response to
conceal a failed operation.

## 12. Frontend and interaction design

Build a practical desktop-oriented research interface, not a marketing
dashboard. Prefer compact tables, restrained colors, readable typography,
consistent spacing and predictable controls. Use plain CSS with variables, no
large component suite. Support narrow widths through wrapping controls,
horizontal table scrolling and accessible details, rather than hiding required
information. Use system fonts and a monospace stack for URLs, parameter values
and raw JSON.

### 12.1 Layout

```text
reconnect                 [Target: example.org v]  [Import JSONL] [Settings]
Scope: all                Entries: 1,842   Matching: 315         [Export]
[Search...] [Kind] [Has parameters] [Parameter name] [More filters] [Reset]
Active filters: ...
--------------------------------------------------------------------------
URL / hostname | Parameters | DNS | HTTP | HTTPS | Sources | Updated | ...
...                                                     [Expand details]
--------------------------------------------------------------------------
Showing 1–50 of 315                       [Previous] 1 / 7 [Next] [50 v]
```

Target selector contains only persisted targets. Select a target explicitly or
select the first existing target on initial startup; persist selection locally
per database identity/path without leaking previous target names to other
databases. After an import, refresh targets and results; if no target was
selected, select the newly created target (if multiple, show the choice). Do not
unexpectedly change an existing selection after a mixed import. Show helpful
empty states before first import, for zero matches, and for failed loading.
Separate error states from empty states.

### 12.2 Inventory table

Required columns and behavior:

- **URL / hostname:** canonical value, kind indicator, full value accessible via
  copy/tooltip/wrap. Scope visible as separate column or secondary label. Bare
  hosts and wildcards are text, not generated HTTP links. HTTP(S) links only
  when explicitly clicked, without embedded credentials; use `noopener`,
  `noreferrer`, and no prefetch. Offer a copy action for all identities.
- **Query parameters:** readable ordered name/value pairs, duplicates preserved,
  expandable or truncated with count. Show no parameters distinctly. Do not
  decode the displayed canonical URL itself.
- **DNS:** state, addresses when available (compact summary, details
  expandable).
- **HTTP / HTTPS:** separate columns, status code if present, state, final URL,
  title/content type and duration in compact detail; TLS for HTTPS; redirect
  count when available, otherwise em dash with explanation. State and status are
  separate. Inherited values display a clear `Host probe` label and provenance.
  Do not mark a URL endpoint as live solely because its host responded.
- **Sources** displays each source exactly as recorded in `evidence[].source`.
  Show method chips for distinct recorded methods per source.
- **Timestamps:** created and updated time accessible in the table; default sort
  highlights newly added/changed records. Last seen in detail or optional
  column. Display timezone explicitly, use locale-friendly time plus exact UTC
  value on hover. No assumption about latest provider observation from import
  timestamp.
- **Details:** last column expands an entry in place or opens an accessible
  detail region. Keep row identity and selection stable.

Use sticky headers when useful, adjustable practical column widths via CSS, and
pagination rather than rendering thousands of rows. Long values must not force
the whole layout wider. Status indicators include text, not color alone. Do not
introduce table virtualization until measured need.

### 12.3 Details and evidence

Open the entry details dialog from the table row and fetch the entry detail and
paginated observations on demand. Show identity and declared scope; first
seen/updated/last import; direct or inherited probe and snapshot import time;
merged JSON; discovery evidence; conflict history; original observations with
batch/line/import time. Provide a copy-JSON action for merged record and
individual original records. Show unknown fields through a generic JSON tree,
not a hardcoded whitelist.

Collapse large evidence arrays and source observations initially. Expand nested
objects and arrays independently with key names, type-aware rendering, array
counts and incremental rendering of large arrays (e.g. first 50 items, load
more). Avoid mounting thousands of nodes when a section is collapsed. Render all
imported text as text, not HTML. Preserve ability to inspect full values,
including nanosecond timestamps and unusual keys. Display conflict values with
their observation IDs and the chosen projection policy. No raw HTML, automatic
embedded content, remote images or automatic links to evidence references.

### 12.4 Filters and export UI

Expose common filters inline: identity substring, kind, query-parameter
presence/name, HTTP/HTTPS status; put remaining controls in an accessible
expanded panel. Debounce text searches (approximately 250 ms), abort outdated
fetches or ignore stale results by request ID, and reset pagination on change.
Keep active filter chips/removal and a clear-all action. Use filter-options API
for provider and scope choices; no hardcoded provider lists. Distinguish `any`
from `unknown` and explicit false. Show loading state without losing context.
All actual result selection occurs server-side.

Export dialog shows target, match count, filters, all-fields or selected-fields
mode, dynamically discovered fields with counts, preview and warnings. Refresh
field choices when filters change; prevent exporting stale selection against a
different target or revision without user awareness. Export errors should not
clear the inventory or filters.

### 12.5 Import and settings

Import dialog uses a standard local file picker, shows filename/size and a busy
state. Support cancel prior to upload and abort when safe; if transaction
already committed, report success rather than claiming cancellation. Display
processed/new/enriched/unchanged/rejected counts, per-target summary and
expandable line errors. Link to import history. Retain existing data when an
import fails. No upload to any remote host.

Settings displays active database path, pending path, restart requirement, theme
selection and app version. Accept a server-side absolute path (browser file
pickers cannot supply an arbitrary local filesystem path reliably). Explain that
this path is interpreted by the locally running server and that the database
must already be a valid reconnect database. Do not upload a database as a JSONL
file. Provide validate/stage and cancel actions; do not restart or kill the
server from a browser button. The README provides restart commands.

### 12.6 Themes and accessibility

Use `data-theme` or an equivalent root attribute and CSS custom properties for
all surface/text/border/focus/status colors. Theme options: light, dark, system
(default); persist user preference in localStorage and listen for OS color
scheme changes while system mode is active. Avoid flash of incorrect theme on
initial rendering where practical. Test both themes and contrast/focus
indicators. All controls have visible labels or accessible names, keyboard
operation, proper focus management, and sensible tab order. Dialogs restore
focus. Use native buttons, tables, headings and form elements; do not create
clickable divs as substitutes. Announce import results and errors appropriately.
Do not add unnecessary animation.

## 13. Startup, configuration and database switching

Default paths are relative to the application working directory and resolved to
absolute paths once on startup:

- DB: `data/reconnect.sqlite`
- Config: `data/reconnect.json`
- API/production UI: `127.0.0.1:4317`
- Development Vite UI: `127.0.0.1:5173` with same-origin `/api` proxy to API.

Document `RECONNECT_DB`, `RECONNECT_CONFIG`, `RECONNECT_PORT` and bounded
upload-limit configuration (choose a simple single mechanism; avoid a sprawling
configuration framework). Do not allow arbitrary non-loopback binding for v0.1.
No remote access configuration. Environment DB override takes precedence over
persisted configuration; when active, disable UI staging with an explicit
explanation rather than pretending a pending selection will override it. Config
changes are written atomically via a private temp file and rename, with
restrictive permissions where supported. Avoid storing credentials.

Startup: create parent directory/default database only if the default does not
exist; initialize metadata/schema atomically. Explicit override may initialize a
new database only when explicitly configured and path is absent; never overwrite
an existing unrelated/empty file. Existing files are validated read-only before
opening writable or applying PRAGMAs/migrations. Validate regular file, readable
SQLite structure, reconnect application identifier, schema version and expected
required schema constraints; reject unrelated databases, corrupt/truncated
files, unsupported versions and invalid paths. Use an SQLite read-only
connection with file-must-exist semantics, close it on every path. Do not write
metadata into an unrelated DB to make it pass validation. Do not assume a
`.sqlite` suffix proves identity. Define behavior for symlinks (resolve real
path, show it, revalidate on startup). Use SQLite backup API or stop server
before copying a database; document WAL sidecars and safe backups.

Switch flow:

1. User enters absolute path to an existing database. Validate while keeping
   current connection untouched.
2. If valid, persist `pendingDbPath` atomically; return active/pending path and
   `restartRequired: true`. Stage the same path as active as a no-op; allow
   cancellation.
3. On next process start, revalidate pending path. If valid, open it and promote
   to active only after successful initialization. If invalid, leave previous
   active database unchanged, surface failure and pending state, and fall back
   to valid previous active DB. If neither is valid, fail startup clearly; never
   silently create a fresh DB at a mistaken path.
4. Close connections on SIGINT/SIGTERM after stopping new requests and
   finishing/rolling back active writes; remove temporary files. Never hot-swap
   a live connection.

No deletion/rename operation is exposed. Old Recon Browser databases are not
automatically compatible; reconnect has a distinct identity and no migration
from that prototype in v0.1. Re-import original JSONL files instead. Document
any future migration policy separately.

## 14. Local application security and data handling

A loopback address alone is not an adequate browser security boundary. Imported
reconnaissance data may contain hostile strings, sensitive URLs, tokens or
identifying metadata. Treat all content as untrusted.

- Bind only to explicit loopback. Check allowed Host values (including
  configured local port) and reject unexpected Host headers to reduce DNS
  rebinding risk. Validate Origin on state-changing browser requests, and
  enforce same-origin access or explicitly allowed development proxy origin. No
  permissive CORS. Use a session-bound random CSRF token or equivalent robust
  local request protection for imports and DB mutations; require it in a custom
  header. Do not place it in URLs. Reject cross-site form requests; test foreign
  Origin, Host and missing token. Decide how non-browser local API clients
  obtain a token and document it. Avoid embedding arbitrary filesystem
  capabilities in the API.
- Use restrictive production CSP (`default-src 'self'`, no remote
  scripts/images/connects, `object-src 'none'`, `base-uri 'none'`,
  `frame-ancestors 'none'`) adjusted only as necessary for actual built assets;
  separate development rules for Vite. Set appropriate content-type and referrer
  headers. Do not render source strings as HTML, use `dangerouslySetInnerHTML`,
  execute imported code or automatically navigate to records. Protect against
  CSV-like issues by exporting JSONL, not HTML. Explicit user URL navigation is
  the only exception to passive browsing and must not leak a referrer.
- Validate payload types/lengths/limits before use. No arbitrary SQL from input;
  prepared parameters, safe dynamic path handling and fixed sort expressions.
  Test malicious strings in names, URLs, evidence titles and keys, including
  prototype-pollution cases. Never use untrusted filenames as paths or shell
  commands. No shell execution in request handlers.
- Keep logs operational: batch ID, counts, error code, line number, duration. Do
  not log raw evidence, full URLs, query secrets or DB contents. Error details
  should avoid echoing entire invalid input lines. No telemetry, analytics or
  external crash reporting. Gitignore DB files, WAL/SHM, configs, temp data,
  logs and build output. Tests use synthetic example domains and isolated
  temporary paths only.
- Use bounded uploads, JSON depth, pagination, field selection, observation
  payloads, and export iteration. Define concurrency limits for imports/exports;
  a single import writer is sufficient. Handle SQLite busy, disk full, malformed
  files and aborted requests without data corruption. Test rollback on
  unexpected failures. Disable UI actions appropriately while busy, but enforce
  server limits independently.

The application has no user authentication or privilege separation; other
processes running as the same OS user may be able to access its database/API. Do
not expose it to untrusted users or the network. Do not claim browser
protections defend against local malware. Document this trust boundary.

## 15. Performance and resource targets

Optimize for a local laptop, not distributed deployment. Keep dependencies and
runtime overhead low. Use SQLite indexes, projections, lightweight responses,
prepared statements, streaming and server-side pagination before considering new
infrastructure.

Add a reproducible synthetic dataset generator using `example.org` and other
reserved domains. Generate at least 100,000 logical entries with a mixture of
kinds, repeated parameters, providers and probe observations, plus an entry with
a large evidence array. Use multiple files within upload limits. Record dataset
size, runtime, machine specs, import duration, list/filter timings, field
discovery/export timings and peak process memory if measurable. Do not use live
traffic or actual bounty data for benchmarks.

Initial engineering targets (not guarantees on untested hardware): ordinary
indexed list/filter requests should generally complete in under 500 ms on a
modern laptop after warmup; 100,000-entry export should stream without
allocating memory proportional to the whole dataset; details for collapsed large
evidence must not freeze the UI. During a large import, either keep the API
responsive through a bounded worker design or show and document a serialized
busy state with no silent request hangs. Avoid repeated full-table
materialization for ordinary listing. Use EXPLAIN QUERY PLAN for common filters
and record known slower operations (e.g. full text substring, exhaustive field
traversal). Do not add FTS or a job queue without demonstrated need.

## 16. Testing strategy

Use deterministic fixtures, temp directories and SQLite databases, injected
clocks, and no network beyond localhost E2E. Tests must exercise real code, not
mock out the central ingestion, SQL or export behavior. Keep test names
descriptive. Test failure paths and exact invariants, not just successful return
status.

### 16.1 Unit tests

- Schema: valid v1 subdominer/urleech/probator/merged/identity-only records;
  absent or wrong schema/domain/url; legacy hostname-only record; known optional
  field types; unknown field retention; invalid evidence/probe payload;
  timestamp precision and unsafe numbers.
- Identity: every case in section 6.4; `example.co.uk`, private suffixes,
  trailing dot, uppercase, wildcard placement, IP/invalid DNS/port, out-of-scope
  suffix confusion, encoded paths, explicit empty delimiters, fragments,
  credentials and non-default ports. Go-derived canonical URL inputs remain
  stable.
- Parameters: repeat names, exact/contains semantics, same-pair matching,
  blanks, `%`/`_`, plus encoding, fragment-contained query, absent URL query.
- Projection: duplicate evidence within/across imports, key-order equality,
  stable union order, distinct observed_at values, unknown object conflict,
  array conflict, false/zero/null/empty values, whole-snapshot replacement after
  a probe error, identical probe unchanged, source history retention, rebuild
  equivalence, malicious keys.
- Export: all fields, selected identity, nested objects, arrays of objects,
  missing/null/empty fields, heterogeneous arrays, parent/child overlap, special
  key names, distinct entry counts in field discovery, invalid paths and no
  prototype traversal.

### 16.2 Database and API integration tests

- Fresh DB initialization; reopen without data loss; invalid app
  ID/version/schema; wrong or corrupt file untouched; valid pending switch,
  invalid pending fallback, canceled selection and environment override.
- Six fixture lines -> one target, four entries, six observations. Import in
  both tool orders; same hostname probe enriches discovery; URL rows remain
  distinct; wildcard probe skipped; no redirects invented.
- Mixed target file; overlapping declared scopes; identity-only re-import;
  blank/CRLF/BOM/final line; malformed line and oversized line; invalid UTF-8
  and too-large request; same entry repeated twice in one batch; duplicate file
  import; all-invalid upload; injected failure rolls back batch and derived
  data.
- Timestamp invariants: immutable creation, projection-only updates, last_seen
  advances, latest identical probe link advances without changing updatedAt.
  Source observations remain raw and immutable.
- Filters combine correctly against actual status_code fields; historical
  evidence status differs from current probe; direct versus inherited probe;
  same-pair parameters; URL/query/fragment distinctions; literal searches;
  missing state/status/TLS/redirect count; deterministic paging/sorting; exact
  total without duplicates.
- List/field discovery/export consistency using the same filters; fields outside
  current page discovered; export sorted and re-importable in all-fields mode;
  stale revision rejection; no inherited probe in URL exports.
- API errors: invalid IDs, pagination, sort and filters; missing/mismatched
  observation; unsafe Host/Origin/CSRF; oversized uploads; concurrent import
  limit; graceful abort and database errors. No foreign-target observation
  access through a mismatched entry path.

### 16.3 Frontend and E2E tests

With a real temporary database and production-like API, exercise the primary
user flow: clean startup -> import subdominer -> import urleech -> import
probator -> target selection -> parameter filtering -> expand evidence/probe
history -> export all/selected fields -> theme switch -> stage alternate
database -> restart server and verify selection. Validate downloaded JSONL
content, not just button clicks. Include empty/error/loading states, repeated
parameters, wildcard text, missing redirect count, inherited probe labeling and
a malicious title rendered as text. Test rapid filter changes so late requests
cannot overwrite current results. Verify keyboard use of import/export/settings
dialogs and both color themes. If browser tests cannot run in the build
environment, keep the tests and report the exact blocker rather than claiming
success.

## 17. Documentation and deliverables

Deliver a clean repository with source, lockfile, fixtures, tests, migrations,
README, ENGINEERING.md and AGENTS.md. README must contain:

- Purpose, boundaries and prerequisites; dependency installation and native
  build caveats.
- Development and production commands; expected URLs and loopback security
  model.
- Examples of importing the three current v1 tool formats and combined
  inventories, explaining legacy hostname-only rejection.
- Identity, root grouping, declared scope, wildcard and fragment behavior;
  difference between URL endpoint and inherited host probe.
- Evidence/projection/history semantics; timestamp meanings; latest imported
  probe limitation; why redirect count is unknown.
- Filters, export modes and downstream compatibility (partial projections may
  not be valid v1).
- Database path, configuration precedence, switching, safe backup/restoration
  and no prototype migration.
- Tests/checks and benchmark command; observed platform/runtime versions; actual
  verification status and known limitations.

Keep a brief implementation decision log if changes from this document are
required. No documentation claims of success without corresponding checks. Do
not bundle node_modules, generated databases, private input files or build
caches in source releases. Do not add an arbitrary license or copyright holder
without maintainer guidance.

## 18. Ordered implementation milestones

Each milestone must leave the repository in a coherent state. The sequence is
intentional: confirm data semantics before building UI around them. Commit
separately when working in a Git repository; do not rewrite user history or
commit unrelated files. Stop and report blockers that invalidate subsequent
work. Tests should be written alongside implementation, not deferred to the
final milestone.

| Milestone                      | Work                                                                                                                                   | Exit criteria                                                                                                                          |
| ------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| 0 — Foundation                 | Create workspace, strict TS, formatting/lint config, root scripts, Fastify factory and minimal React shell, fixtures, short AGENTS.md. | Clean `yarn install --immutable`, typecheck, lint, format check and minimal build succeed; actual dependency versions recorded.        |
| 1 — Contracts and identity     | Runtime schema validation, record classification, normalization, PSL grouping, scope, query parser, canonical JSON equality.           | Schema/identity/parameter tests pass, including wildcards and fragments. No database or UI assumptions needed.                         |
| 2 — Database lifecycle         | SQLite connection/migrations, metadata validation, indexes, configuration and pending switch.                                          | Temp DB tests pass; invalid databases are untouched; restart behavior verified.                                                        |
| 3 — Ingestion and projection   | Bounded upload staging, transactions, raw observations, batch counters, evidence union, latest snapshot, conflicts, derived indexes.   | Fixture totals exact; repeated import, malformed lines, rollback, historical probe and rebuild tests pass.                             |
| 4 — Query and export           | Shared filters, effective-host-probe join, counts, stable pagination, field discovery, nested selection, streaming export.             | Integration tests prove list/fields/export parity, correct status/param filtering and re-importable output.                            |
| 5 — API and operational safety | Wire routes, typed DTOs, origin/host/CSRF protections, validation, shutdown, error/limit handling.                                     | API injection tests pass; loopback production server runs; hostile inputs and path validation tested.                                  |
| 6 — Frontend                   | Target/import workflow, table, filters, pagination, details, observation history, export dialog, settings and themes.                  | Real API integration; components are readable/formatted; primary user journey and error/empty states usable.                           |
| 7 — Release validation         | E2E, synthetic benchmark, fresh install/build/start test, documentation and full review.                                               | All release checks pass or explicit blockers recorded; no placeholders in required paths; delivery report lists commands and outcomes. |

Do not treat a pretty frontend as evidence of correct ingestion. Do not build
mock-only features and call them complete. Do not postpone fixes to malformed
schema or unsafe merging merely to get the UI running. Avoid implementing both a
prototype and a final architecture; build the maintained architecture
incrementally.

## 19. Release acceptance checklist

- [ ] Fresh checkout installs and builds with documented runtime; production
      serves UI/API on loopback.
- [ ] Formatting, linting, strict typecheck and all relevant automated tests
      pass; reviewed source has readable JSX, SQL and TypeScript.
- [ ] Exact current v1 fields accepted for all three tools; no hostname fallback
      or heuristic status aliases; unknown fields preserved.
- [ ] Bare hosts, wildcard certificates, URL fragments, duplicates and
      scope/root distinctions are correctly represented.
- [ ] subdominer and probator enrich same scoped hostname; urleech URLs remain
      distinct with clearly labeled derived host probe context.
- [ ] Immutable per-line observations and original evidence retained; latest
      probe is atomic; no stale fields after error; conflicts inspectable.
- [ ] Batch counters and timestamps correct; failures roll back; repeated
      imports do not inflate logical inventory or evidence union.
- [ ] Target selector derives from imports; table, parameters, actual status
      fields, final URL, DNS, TLS and details are usable.
- [ ] No invented redirect count; current missing fields clearly unknown.
- [ ] Combined filters use server-side SQL with stable pagination; counts/field
      discovery/export agree over the full matching dataset.
- [ ] Nested field export preserves structures and arrays; full exports preserve
      v1 format, scope and URL identity; partial export warns of
      incompatibility.
- [ ] Light/dark/system themes and keyboard controls work; hostile strings
      rendered safely; no automatic network requests to discovered hosts.
- [ ] Default DB auto-created; unrelated DB rejected without mutation;
      stage/cancel/restart switch works; backup procedure documented.
- [ ] Synthetic large-inventory test completed and actual measured
      results/limitations recorded.
- [ ] README, engineering spec, short agent guidance and fixtures included; no
      private data or generated dependencies committed.

Final implementation report must state what was completed, exact commands run
and their outcomes, important decisions/deviations, remaining bugs,
environmental blockers and any untested areas. Never substitute a syntax-only
transpilation check for a full build, a successful mock for an integration test,
or a plan for a working implementation.

## Appendix A — Basis of this specification

This is a revised engineering plan, not an implementation or verified release.
It is based on the original Recon Browser `ENGINEERING.md` and `README.md`, with
targeted inspection of its normalization, ingestion, projection and query
implementation, and the supplied reconnoisseur repository archives
`reconnoisseur-master(1).zip` and `reconnoisseur-wildcard-fix.zip`. The common
models, URL canonicalizer, probator output model and probe structs were
identical in both checked archives. The wildcard-fix archive provides the
updated shared hostname normalizer. Relevant upstream paths (relative to
reconnoisseur root):

- `internal/shared/model/result.go` — shared v1 record shape.
- `internal/shared/model/evidence.go` — exact evidence names and types.
- `internal/shared/normalize/domain.go`, `dnsname.go`, `hostname.go`, `url.go` —
  validation, scope and canonicalization; URL fragments deliberately retained.
- `internal/shared/aggregate/aggregate.go` — domain+URL identity and structural
  evidence deduplication.
- `probator/internal/app/app.go` — input/output shape, evidence omitted,
  hostname-based inventory.
- `probator/internal/probe/probe.go` — DNS/HTTP/HTTPS result types, states,
  wildcard skip; no redirect count in serialized output.
- `subdominer/README`, `urleech/README`, `probator/README` — documented output
  and intent.

Older supplied JSONL files (e.g. `subdominer.jsonl`, `certspotter.jsonl`) still
use the legacy `hostname` field; the current Go model and the maintainer's
explicit clarification supersede those files. Fixtures in this specification are
synthetic and follow the current `url` contract. No current live output was
generated or external hosts contacted. A newer locally modified reconnoisseur
version may differ; verify before adding new format support.

### Deliberate changes from the original plan

1. Replace absolute-URL-only parsing with three typed identities. Preserve
   fragments and wildcard markers. Preserve declared scope within PSL group and
   align identity with upstream domain+URL.
2. Use actual model-derived classification and field names. Evidence supplies
   provider names and exact status field names.
3. Keep every accepted line as an immutable observation, including duplicate
   identities within one batch; use latest complete probe snapshot rather than
   first-wins recursive probe merge. Add last-seen time distinct from data
   updates.
4. Relate concrete hostname and URL inventories without conflating them or
   contaminating exports. Treat redirects as unknown unless explicitly provided
   by upstream.
5. Use true parsed parameter indexes, shared SQL filters, stable sorting,
   full-result field discovery and array-aware structured projections. Bound
   memory and use transactional staging.
6. Strengthen database lifecycle, browser-local security, validation, tests,
   documentation and reproducible checks. Make readable, formatted, maintainable
   code a release gate.

### Decisions made in the absence of further maintainer guidance

This specification selects explicit policies for private suffixes, overlapping
declared scopes, preserving identity spelling, latest-by-import probe ordering,
unknown array conflicts, duplicate imports, partial export compatibility,
default paths/ports/limits, local-origin protection and database switching.
These are design recommendations for v0.1, not claims about features already
implemented. The chosen stack retains the original project's main technologies;
exact dependency versions, platform support, performance and operational
behavior must be verified during implementation.
