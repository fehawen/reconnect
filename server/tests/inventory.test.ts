import type { JsonObject } from '@reconnect/shared'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createApp } from '../src/app.js'
import type { Options } from '../src/config.js'
import { applicationId, openDatabase, validateDatabase } from '../src/database/connection.js'
import { parseRecord } from '../src/records.js'
import { project } from '../src/projection.js'
import { discoverFields, projectFields } from '../src/fields.js'
import { ingest } from '../src/ingestion.js'

const host = '127.0.0.1:4317'
const now = '2026-11-26T15:00:00.000Z'
const fixture = (name: string) =>
    readFileSync(new URL(`../../fixtures/${name}.jsonl`, import.meta.url))
const identity = { schema_version: 1, domain: 'example.org', url: 'api.example.org' }

function uploadBody(data: Buffer, filename = 'inventory.jsonl') {
    const boundary = 'reconnect-test-boundary'
    const payload = Buffer.concat([
        Buffer.from(
            `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${filename}"\r\nContent-Type: application/x-ndjson\r\n\r\n`
        ),
        data,
        Buffer.from(`\r\n--${boundary}--\r\n`)
    ])
    return { payload, contentType: `multipart/form-data; boundary=${boundary}` }
}

describe('record contracts', () => {
    it('preserves URL delimiters, repeats, fragment, escaped path and nondefault port', () => {
        const input = parseRecord(
            JSON.stringify({
                ...identity,
                url: 'HTTPS://API.EXAMPLE.ORG.:8443/a/../%2f?q=a+b&q=%25_&#/one?hidden=yes'
            })
        )
        expect(input.value).toBe(
            'https://api.example.org:8443/a/../%2f?q=a+b&q=%25_&#/one?hidden=yes'
        )
        expect(input.parameters).toEqual([
            ['q', 'a b'],
            ['q', '%_']
        ])
        expect(
            parseRecord(JSON.stringify({ ...identity, url: 'https://API.example.org:443?#' })).value
        ).toBe('https://api.example.org/?#')
        expect(
            parseRecord(JSON.stringify({ ...identity, url: 'https://api.example.org/#/?q=yes' }))
                .parameters
        ).toEqual([])
    })

    it('groups private suffixes and preserves wildcard identities and declared scopes', () => {
        const record = parseRecord(
            JSON.stringify({
                ...identity,
                domain: 'App.Customer.github.io.',
                url: '*.LOGS.App.Customer.github.io.'
            })
        )
        expect(record).toMatchObject({
            root: 'customer.github.io',
            scope: 'app.customer.github.io',
            kind: 'wildcard',
            hostname: 'logs.app.customer.github.io',
            value: '*.logs.app.customer.github.io'
        })
        expect(
            parseRecord(
                JSON.stringify({
                    ...identity,
                    domain: 'app.example.co.uk',
                    url: 'app.example.co.uk'
                })
            ).root
        ).toBe('example.co.uk')
    })

    it.each([
        'api.example.org.invalid',
        'api.*.example.org',
        '127.0.0.1',
        'https://api.example.org:0',
        'https://api.example.org/%q',
        'https://api.example.org\\path'
    ])('rejects invalid identity %s', (url) =>
        expect(() => parseRecord(JSON.stringify({ ...identity, url }))).toThrow()
    )

    it('checks known evidence field types, preserves exact timestamps and rejects unsafe properties', () => {
        const observed_at = '2026-11-09T09:25:53.677543475Z'
        const evidence = [{ source: 'provider', observed_at, wildcard: false, extra: { a: 0 } }]
        expect(parseRecord(JSON.stringify({ ...identity, evidence })).record.evidence).toEqual(
            evidence
        )
        expect(() =>
            parseRecord(
                JSON.stringify({
                    ...identity,
                    evidence: [{ ...evidence[0], observed_at: '2026-02-30T01:00:00Z' }]
                })
            )
        ).toThrow('RFC3339')
        expect(() => parseRecord('{"__proto__":{}}')).toThrow('property name')
        expect(() => parseRecord('{"large":9007199254740993}')).toThrow('unsafe numeric')
    })

    it('deduplicates evidence structurally, preserves previous values and replaces whole snapshots', () => {
        const [firstProbe] = fixture('probator').toString().trim().split('\n').map(parseRecord)
        if (!firstProbe) throw new Error('Missing probe fixture')
        const evidence = { source: 'one', observed_at: now, additional: { z: 1, a: 2 } }
        const first = project(
            parseRecord(
                JSON.stringify({
                    ...firstProbe.record,
                    evidence: [evidence, evidence],
                    extra: { blank: '', enabled: false, array: [1] }
                })
            )
        )
        const duplicate = { additional: { a: 2, z: 1 }, observed_at: now, source: 'one' }
        const errorProbe = {
            dns: { state: 'skipped' },
            http: { state: 'error', error: 'timeout' },
            https: { state: 'skipped' }
        }
        const next = project(
            parseRecord(
                JSON.stringify({
                    ...identity,
                    evidence: [duplicate],
                    probator: errorProbe,
                    extra: { blank: 'x', enabled: true, array: [2], added: null }
                })
            ),
            first.next
        )
        expect(next.next.evidence).toEqual([evidence])
        expect(next.next.probator).toEqual(errorProbe)
        expect(next.next.extra).toEqual({ blank: '', enabled: false, array: [1], added: null })
        expect(next.conflicts).toEqual([
            ['extra', 'blank'],
            ['extra', 'enabled'],
            ['extra', 'array']
        ])
    })

    it('counts nested fields per entry and projects heterogeneous arrays without flattening', () => {
        const record: JsonObject = { 'a.b': [{ src: 'a', n: 0 }, null, { src: 'b' }, []], x: null }
        const selected = [[{ key: 'a.b' }, { each: true as const }, { key: 'src' }], [{ key: 'x' }]]
        expect(projectFields(record, selected)).toEqual({
            'a.b': [{ src: 'a' }, { src: 'b' }],
            x: null
        })
        expect(projectFields(record, [...selected, [{ key: 'a.b' }]])).toEqual(record)
        const result = discoverFields([
            { record: JSON.stringify(record) },
            { record: '{"x":false}' }
        ])
        expect(result.fields).toContainEqual({ path: selected[0], count: 1, types: ['string'] })
        expect(result.fields).toContainEqual({
            path: [{ key: 'x' }],
            count: 2,
            types: ['null', 'boolean']
        })
    })
})

describe('SQLite and HTTP integration', () => {
    let directory: string
    let options: Options
    let app: ReturnType<typeof createApp>
    let currentTime: string

    beforeEach(() => {
        directory = mkdtempSync(join(tmpdir(), 'reconnect-test-'))
        currentTime = now
        options = {
            defaultPath: join(directory, 'active.sqlite'),
            configPath: join(directory, 'config.json'),
            port: 4317,
            uploadLimit: 8 * 1024 * 1024,
            now: () => currentTime
        }
        app = createApp(options)
    })

    afterEach(async () => {
        await app.close()
        rmSync(directory, { recursive: true, force: true })
    })

    function get(url: string) {
        return app.inject({ method: 'GET', url, headers: { host } })
    }

    async function token(): Promise<string> {
        return (await get('/api/session')).json().csrf
    }

    async function post(url: string, payload: object) {
        return app.inject({
            method: 'POST',
            url,
            payload,
            headers: { host, 'x-reconnect-csrf': await token() }
        })
    }

    async function upload(data: Buffer, filename?: string) {
        const { payload, contentType } = uploadBody(data, filename)
        return app.inject({
            method: 'POST',
            url: '/api/import',
            payload,
            headers: { host, 'content-type': contentType, 'x-reconnect-csrf': await token() }
        })
    }

    it.each([
        ['subdominer', 'urleech', 'probator'],
        ['probator', 'urleech', 'subdominer']
    ])(
        'enriches four logical entries from six source lines in order %j / %j / %j',
        async (...names) => {
            for (const name of names) {
                const response = await upload(fixture(name), `${name}.jsonl`)
                expect(response.statusCode, response.body).toBe(200)
                expect(response.json().accepted).toBe(2)
            }
            const targets = (await get('/api/targets')).json()
            expect(targets).toHaveLength(1)
            expect(targets[0].counts).toEqual({ hostname: 1, wildcard: 1, url: 2 })
            const result = (await get('/api/targets/1/entries')).json()
            expect(result.total).toBe(4)
            const entries = result.items as { id: number; kind: string; probeSource: string }[]
            for (const entry of entries) {
                const history = (await get(`/api/entries/${entry.id}/observations`)).json()
                expect(history.total).toBe(entry.kind === 'url' ? 1 : 2)
            }
            expect(entries.filter((entry) => entry.probeSource === 'inherited')).toHaveLength(2)
            const duplicate = (await upload(fixture('mixed'))).json()
            expect(duplicate).toMatchObject({ accepted: 6, unchanged: 6, inserted: 0, enriched: 0 })
        }
    )

    it('groups methods by source and preserves ordered evidence headers', async () => {
        const url = 'https://api.example.org/capture'
        const observed_at = '2026-01-01T00:00:00Z'
        const postEvidence = {
            source: 'mitmproxy',
            observed_at,
            method: 'POST',
            request_headers: [
                ['X-Test', 'first'],
                ['X-Empty', ''],
                ['X-Test', 'first'],
                ['x-test', 'second']
            ],
            response_headers: [
                ['Set-Cookie', 'test=one'],
                ['Set-Cookie', 'test=two']
            ]
        }
        const patchEvidence = { ...postEvidence, method: 'PATCH' }
        const waybackEvidence = { source: 'wayback', observed_at }
        const records = [[postEvidence, waybackEvidence], [patchEvidence], [postEvidence]].map(
            (evidence) => JSON.stringify({ ...identity, url, evidence })
        )
        const imported = await upload(Buffer.from(records.join('\n')))
        expect(imported.statusCode, imported.body).toBe(200)
        expect(imported.json().accepted).toBe(3)

        const list = await get('/api/targets/1/entries')
        expect(list.statusCode, list.body).toBe(200)
        const { id, sources } = list.json().items[0]
        expect(sources).toEqual([
            { provider: 'mitmproxy', methods: ['PATCH', 'POST'] },
            { provider: 'wayback', methods: [] }
        ])
        const evidence = [postEvidence, waybackEvidence, patchEvidence]
        const detail = await get(`/api/entries/${id}`)
        expect(detail.json().merged.evidence).toEqual(evidence)

        const history = await get(`/api/entries/${id}/observations`)
        const observations: { id: number }[] = history.json().items
        const rawRecords = await Promise.all(
            observations.map(async (observation) => {
                const response = await get(`/api/entries/${id}/observations/${observation.id}`)
                return response.json().raw
            })
        )
        expect(rawRecords).toEqual([...records].reverse())

        const exported = await post('/api/targets/1/export', {})
        expect(exported.statusCode, exported.body).toBe(200)
        expect(parseRecord(exported.body).record.evidence).toEqual(evidence)
    })

    it('redacts or removes repeated headers and query parameters only in exported records', async () => {
        const original = {
            ...identity,
            url: 'https://api.example.org/?drop=1&access%5Ftoken=secret&keep=one%20two&access_token=other&drop=2#fragment?drop=3',
            evidence: [
                {
                    source: 'mitmproxy',
                    observed_at: '2026-01-01T00:00:00Z',
                    reference: 'https://api.example.org/?drop=only#anchor',
                    request_headers: [
                        ['Authorization', 'Bearer secret'],
                        ['authorization', 'Bearer other'],
                        ['Cookie', 'hidden'],
                        ['Cookie', 'also hidden'],
                        ['X-Test', 'keep']
                    ],
                    response_headers: [
                        ['Set-Cookie', 'secret=one'],
                        ['SET-COOKIE', 'secret=two'],
                        ['X-Remove', 'hidden'],
                        ['Authorization', 'response value']
                    ]
                }
            ]
        }
        const redaction = {
            requestHeaders: [
                { name: 'AUTHORIZATION', action: 'redact' },
                { name: 'cookie', action: 'remove' }
            ],
            responseHeaders: [
                { name: 'set-cookie', action: 'redact' },
                { name: 'x-remove', action: 'remove' }
            ],
            queryParameters: [
                { name: 'drop', action: 'remove' },
                { name: 'access_token', action: 'redact' }
            ]
        }
        expect((await upload(Buffer.from(JSON.stringify(original)))).json().accepted).toBe(1)

        const expected = {
            ...original,
            url: 'https://api.example.org/?access%5Ftoken=[REDACTED]&keep=one%20two&access_token=[REDACTED]#fragment?drop=3',
            evidence: [
                {
                    ...original.evidence[0],
                    reference: 'https://api.example.org/#anchor',
                    request_headers: [
                        ['Authorization', '[REDACTED]'],
                        ['authorization', '[REDACTED]'],
                        ['X-Test', 'keep']
                    ],
                    response_headers: [
                        ['Set-Cookie', '[REDACTED]'],
                        ['SET-COOKIE', '[REDACTED]'],
                        ['Authorization', 'response value']
                    ]
                }
            ]
        }
        const full = await post('/api/targets/1/export', { redaction })
        expect(full.statusCode, full.body).toBe(200)
        expect(parseRecord(full.body).record).toEqual(expected)

        const paths = [
            [{ key: 'url' }],
            [{ key: 'evidence' }, { each: true }, { key: 'request_headers' }]
        ]
        const selected = await post('/api/targets/1/export', { mode: 'selected', paths, redaction })
        expect(selected.statusCode, selected.body).toBe(200)
        expect(JSON.parse(selected.body)).toEqual({
            url: expected.url,
            evidence: [{ request_headers: expected.evidence[0]?.request_headers }]
        })
        const fields = await post('/api/targets/1/fields', { paths, redaction })
        expect(fields.statusCode, fields.body).toBe(200)
        expect(fields.json().sample).toEqual(expected)
        expect(fields.json().preview).toEqual(JSON.parse(selected.body))

        const untouched = await post('/api/targets/1/export', {})
        expect(JSON.parse(untouched.body)).toEqual(original)
        const invalid = await post('/api/targets/1/export', {
            redaction: { requestHeaders: [{ name: 'Authorization', action: 'unknown' }] }
        })
        expect(invalid.statusCode, invalid.body).toBe(400)
    })

    it('stores and edits large target notes separately from inventory', async () => {
        const second = { ...identity, domain: 'example.net', url: 'api.example.net' }
        const records = [identity, second].map((record) => JSON.stringify(record)).join('\n')
        expect((await upload(Buffer.from(records))).json().accepted).toBe(2)
        const note = {
            title: 'Findings',
            body: 'Plain text with <b>markup</b> and whitespace.\n'.repeat(16_000),
            snippets: [
                { title: 'First request', data: 'GET /example HTTP/1.1\r\n\r\n' },
                { title: 'Notes', data: '  two leading spaces\n' }
            ]
        }
        const created = await post('/api/targets/1/notes', note)
        expect(created.statusCode, created.body.slice(0, 100)).toBe(201)
        const { id } = created.json()
        const route = `/api/targets/1/notes/${id}`
        expect(created.json()).toMatchObject(note)
        expect((await get('/api/targets/1/notes')).json()).toEqual({
            items: [
                {
                    id,
                    title: note.title,
                    createdAt: now,
                    updatedAt: now,
                    hasReport: true,
                    snippetTitles: ['First request', 'Notes']
                }
            ],
            total: 1
        })
        expect((await get('/api/targets/2/notes')).json()).toEqual({ items: [], total: 0 })
        expect((await get(`/api/targets/2/notes/${id}`)).statusCode).toBe(404)
        expect((await post(`/api/targets/2/notes/${id}`, note)).statusCode).toBe(404)
        expect(
            (await post(route, { ...note, snippets: [{ title: 'Invalid', data: 1 }] })).statusCode
        ).toBe(400)
        expect((await get(route)).json()).toMatchObject(note)

        currentTime = '2026-11-27T15:00:00.000Z'
        const edited = {
            title: 'Updated findings',
            body: 'Revised report',
            snippets: [{ title: 'Revised snippet', data: '<script>plain text</script>' }]
        }
        expect((await post(route, edited)).json()).toMatchObject({
            ...edited,
            id,
            createdAt: now,
            updatedAt: currentTime
        })
        await app.close()
        app = createApp(options)
        expect((await get(route)).json()).toMatchObject(edited)

        const exported = await post('/api/targets/1/export', {})
        expect(JSON.parse(exported.body)).toEqual(identity)
    })

    it('shares filters across listing, field discovery and export and rejects stale revisions', async () => {
        expect((await upload(fixture('mixed'))).statusCode).toBe(200)
        const filters = {
            kind: ['url'],
            parameterName: ['q'],
            parameterValue: ['two'],
            httpsStatus: ['4xx']
        }
        const list = await get(
            '/api/targets/1/entries?kind=url&parameterName=q&parameterValue=two&httpsStatus=4xx'
        )
        expect(list.statusCode, list.body).toBe(200)
        expect(list.json().total).toBe(1)
        expect(
            (await get('/api/targets/1/entries?parameterName=empty&parameterValue=two')).json()
                .total
        ).toBe(0)
        expect((await get('/api/targets/1/entries?evidenceStatus=200')).json().total).toBe(1)
        const fields = await post('/api/targets/1/fields', { filters })
        expect(fields.statusCode, fields.body).toBe(200)
        expect(fields.json().total).toBe(1)
        expect(fields.json().fields.map((field: { path: object }) => field.path)).toContainEqual([
            { key: 'evidence' },
            { each: true },
            { key: 'source' }
        ])
        const expectedRevision = fields.json().revision
        const exported = await post('/api/targets/1/export', { filters, expectedRevision })
        expect(exported.statusCode, exported.body).toBe(200)
        expect(exported.headers['content-type']).toContain('application/x-ndjson')
        expect(exported.body.endsWith('\n')).toBe(true)
        expect(parseRecord(exported.body).record).not.toHaveProperty('probator')
        const selected = await post('/api/targets/1/export', {
            filters,
            expectedRevision,
            mode: 'selected',
            paths: [[{ key: 'url' }], [{ key: 'evidence' }, { each: true }, { key: 'source' }]]
        })
        expect(JSON.parse(selected.body)).toEqual({
            url: 'https://api.example.org/search?q=one&q=two&empty=#/results',
            evidence: [{ source: 'wayback' }]
        })
        expect((await upload(Buffer.from(exported.body))).json().unchanged).toBe(1)
        expect(
            (await post('/api/targets/1/export', { filters, expectedRevision })).statusCode
        ).toBe(409)
    })

    it('separates observation time from updates and clears stale status after a probe error', async () => {
        await upload(fixture('mixed'))
        const before = (await get('/api/targets/1/entries?kind=hostname')).json().items[0]
        currentTime = '2026-11-26T16:00:00.000Z'
        expect((await upload(fixture('probator'))).json().unchanged).toBe(2)
        const duplicate = (await get('/api/targets/1/entries?kind=hostname')).json().items[0]
        expect(duplicate).toMatchObject({
            updatedAt: before.updatedAt,
            lastSeenAt: currentTime,
            probeImportedAt: currentTime
        })
        currentTime = '2026-11-26T17:00:00.000Z'
        const probator = {
            dns: { state: 'error' },
            http: { state: 'skipped' },
            https: { state: 'error' }
        }
        expect(
            (await upload(Buffer.from(JSON.stringify({ ...identity, probator })))).json().enriched
        ).toBe(1)
        const after = (await get('/api/targets/1/entries?kind=hostname&httpsStatus=unknown')).json()
            .items[0]
        expect(after).toMatchObject({
            createdAt: before.createdAt,
            updatedAt: currentTime,
            probe: probator
        })
        expect(after.probe.https).not.toHaveProperty('status_code')
        const history = (await get(`/api/entries/${after.id}/observations`)).json()
        const observations = [...history.items].reverse()
        let rebuilt
        for (const observation of observations) {
            const raw = (
                await get(`/api/entries/${after.id}/observations/${observation.id}`)
            ).json().raw
            rebuilt = project(parseRecord(raw), rebuilt).next
        }
        expect(rebuilt).toEqual((await get(`/api/entries/${after.id}`)).json().merged)
        expect((await get(`/api/entries/999/observations/${observations[0].id}`)).statusCode).toBe(
            404
        )
    })

    it('reports malformed UTF-8 and legacy lines while accepting BOM, CRLF and final unterminated records', async () => {
        const contents = Buffer.concat([
            Buffer.from('\uFEFF\r\n'),
            fixture('invalid'),
            Buffer.from([255, 10]),
            Buffer.from(JSON.stringify(identity))
        ])
        const report = (await upload(contents)).json()
        expect(report).toMatchObject({ accepted: 1, inserted: 1, rejected: 3, processed: 4 })
        expect(report.errors.map(({ code }: { code: string }) => code)).toEqual([
            'LEGACY_FORMAT',
            'INVALID_JSON',
            'INVALID_UTF8'
        ])
    })

    it('rejects foreign hosts, origins, missing token, oversized upload and invalid filters', async () => {
        expect(
            (await app.inject({ url: '/api/targets', headers: { host: 'example.org' } })).statusCode
        ).toBe(403)
        expect(
            (
                await app.inject({
                    url: '/api/session',
                    headers: { host, origin: 'https://example.org' }
                })
            ).statusCode
        ).toBe(403)
        expect(
            (await app.inject({ method: 'POST', url: '/api/import', headers: { host } })).statusCode
        ).toBe(403)
        expect((await upload(Buffer.alloc(options.uploadLimit + 1, 10))).statusCode).toBe(413)
        await upload(fixture('mixed'))
        expect((await get('/api/targets/1/entries?pageSize=1000')).statusCode).toBe(400)
        expect((await get('/api/targets/1/entries?sort=DROP')).statusCode).toBe(400)
        expect((await get('/api/targets/1/entries?unknown=on')).statusCode).toBe(400)
    })

    it('rolls back when an unexpected error occurs after writing a batch', () => {
        const other = openDatabase(join(directory, 'rollback.sqlite'), true, () => now)
        const path = join(directory, 'input.jsonl')
        writeFileSync(path, fixture('mixed'))
        try {
            other.db.exec(`CREATE TRIGGER break_observation BEFORE INSERT ON observations
        WHEN NEW.line_number = 2 BEGIN SELECT RAISE(ABORT, 'test'); END`)
            expect(() =>
                ingest(other.db, { path, filename: 'mixed.jsonl', bytes: 0, sha256: '' }, now)
            ).toThrow()
            for (const table of ['ingestion_batches', 'targets', 'entries', 'observations']) {
                expect(other.db.prepare(`SELECT count(*) AS total FROM ${table}`).get()).toEqual({
                    total: 0
                })
            }
        } finally {
            other.db.close()
        }
    })

    it('upgrades a v1 database while retaining observation IDs, raw lines and probe links', () => {
        const path = join(directory, 'legacy.sqlite')
        const raw = fixture('probator').toString().trim().split('\n')[0] ?? ''
        const legacy = new DatabaseSync(path)
        try {
            legacy.exec(
                readFileSync(new URL('../src/database/migrations/001.sql', import.meta.url), 'utf8')
            )
            legacy.exec(`
                PRAGMA application_id = ${applicationId};
                PRAGMA user_version = 1;
            `)
            legacy
                .prepare("INSERT INTO application_metadata VALUES (1, 'reconnect', 1, ?)")
                .run(now)
            legacy
                .prepare("INSERT INTO targets VALUES (1, 'example.org', ?, ?, ?)")
                .run(now, now, now)
            legacy
                .prepare(
                    "INSERT INTO ingestion_batches VALUES (1, 'probe.jsonl', 1, 'hash', ?, '{}')"
                )
                .run(now)
            legacy
                .prepare(
                    `
                INSERT INTO entries VALUES (
                    1, 1, 'example.org', 'hostname', 'api.example.org', 'api.example.org',
                    'api.example.org', NULL, 0, ?, ?, ?, ?, NULL
                )
            `
                )
                .run(now, now, now, raw)
            legacy
                .prepare(
                    "INSERT INTO observations VALUES (7, 1, 1, 1, 'probator', ?, ?, 'hash', '[]')"
                )
                .run(now, raw)
            legacy.exec('UPDATE entries SET probe_observation_id = 7')
        } finally {
            legacy.close()
        }

        expect(validateDatabase(path)).toBe(path)
        const upgraded = openDatabase(path, false, () => now)
        try {
            expect(upgraded.db.prepare('PRAGMA user_version').get()).toMatchObject({
                user_version: 3
            })
            expect(upgraded.db.prepare('SELECT * FROM observations').get()).toEqual({
                id: 7,
                entry_id: 1,
                batch_id: 1,
                line_number: 1,
                imported_at: now,
                raw,
                fingerprint: 'hash',
                conflicts: '[]'
            })
            expect(
                upgraded.db.prepare('SELECT probe_observation_id FROM entries').get()
            ).toMatchObject({
                probe_observation_id: 7
            })
            expect(upgraded.db.prepare('PRAGMA foreign_key_check').all()).toEqual([])
        } finally {
            upgraded.db.close()
        }
        expect(validateDatabase(path)).toBe(path)
    })

    it('validates existing databases read-only and only activates a staged database on restart', async () => {
        await upload(fixture('mixed'))
        const other = openDatabase(join(directory, 'alternate.sqlite'), true, () => now)
        other.db.close()
        const invalid = join(directory, 'wrong.sqlite')
        writeFileSync(invalid, 'not a database')
        expect((await post('/api/database/prepare', { path: invalid })).statusCode).toBe(400)
        expect(readFileSync(invalid, 'utf8')).toBe('not a database')
        expect((await post('/api/database/prepare', { path: other.path })).json()).toMatchObject({
            activeDbPath: options.defaultPath,
            pendingDbPath: other.path,
            restartRequired: true
        })
        expect((await get('/api/targets')).json()).toHaveLength(1)
        await app.close()
        app = createApp(options)
        expect((await get('/api/config')).json()).toMatchObject({
            activeDbPath: other.path,
            restartRequired: false
        })
        expect((await get('/api/targets')).json()).toEqual([])
    })

    it('discovers fields outside the visible page and keeps overlapping scopes distinct', async () => {
        const records = Array.from({ length: 30 }, (_, index) => ({
            schema_version: 1,
            domain: 'example.org',
            url: `host-${index.toString().padStart(2, '0')}.example.org`,
            ...(index === 29 ? { later: true } : {})
        }))
        const imports = [
            ...records,
            { ...identity, domain: 'api.example.org' },
            identity,
            { ...identity, domain: 'example.net', url: 'other.example.net' }
        ]
        expect(
            (await upload(Buffer.from(imports.map((row) => JSON.stringify(row)).join('\n')))).json()
        ).toMatchObject({
            inserted: 33,
            targets: { 'example.org': { inserted: 32 }, 'example.net': { inserted: 1 } }
        })
        const first = (
            await get('/api/targets/1/entries?sort=identity&direction=asc&pageSize=25')
        ).json()
        expect(first.items).toHaveLength(25)
        expect(first.items[0].value).toBe('api.example.org')
        expect(first.items[1].value).toBe('api.example.org')
        expect(first.items[0].scope).not.toBe(first.items[1].scope)
        const fields = (
            await post('/api/targets/1/fields', { sort: 'identity', direction: 'asc' })
        ).json()
        expect(fields.total).toBe(32)
        expect(fields.fields).toContainEqual({
            path: [{ key: 'later' }],
            types: ['boolean'],
            count: 1
        })
    })

    it('records an all-invalid import and a bounded line error without creating inventory', async () => {
        const data = Buffer.concat([
            Buffer.alloc(4 * 1024 * 1024 + 1, 65),
            Buffer.from('\n'),
            fixture('invalid')
        ])
        const response = await upload(data)
        expect(response.statusCode, response.body).toBe(200)
        expect(response.json()).toMatchObject({ accepted: 0, rejected: 3, processed: 3 })
        expect(response.json().errors[0].code).toBe('LINE_TOO_LARGE')
        expect((await get('/api/targets')).json()).toEqual([])
        expect((await get('/api/imports')).json().total).toBe(1)
    })

    it('preserves the active database when the pending file goes missing and can cancel staging', async () => {
        const other = openDatabase(join(directory, 'alternate.sqlite'), true, () => now)
        other.db.close()
        expect((await post('/api/database/prepare', { path: other.path })).statusCode).toBe(200)
        expect((await post('/api/database/cancel', {})).json().restartRequired).toBe(false)
        expect((await post('/api/database/prepare', { path: other.path })).statusCode).toBe(200)
        rmSync(other.path)
        await app.close()
        app = createApp(options)
        expect((await get('/api/config')).json()).toMatchObject({
            activeDbPath: options.defaultPath,
            pendingDbPath: other.path,
            restartRequired: true,
            switchError: expect.stringContaining('could not be activated')
        })
        await app.close()
        app = createApp({ ...options, overridePath: join(directory, 'override.sqlite') })
        expect((await get('/api/config')).json()).toMatchObject({
            environmentOverride: true,
            restartRequired: false
        })
        expect((await post('/api/database/cancel', {})).statusCode).toBe(409)
    })
})
