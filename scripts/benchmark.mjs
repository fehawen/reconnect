import { DatabaseSync } from 'node:sqlite'
import { createHash } from 'node:crypto'
import { createWriteStream } from 'node:fs'
import { once } from 'node:events'
import { createServer } from 'node:net'
import { mkdtemp, rm } from 'node:fs/promises'
import { cpus, platform, release, tmpdir, totalmem } from 'node:os'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { createApp } from '../server/dist/app.js'
import { inventoryQuery, parseSort } from '../server/dist/query.js'

const directory = await mkdtemp(join(tmpdir(), 'reconnect-bench-'))

const domain = 'example.org'
const stamp = '2026-11-01T00:00:00.000Z'
const size = 100_000
const chunkSize = 25_000

function* synthesize(first, last) {
    for (let index = first; index < last; index++) {
        const hostname = `host-${Math.floor(index / 4)}.${domain}`
        const base = { schema_version: 1, domain, url: hostname }
        const evidence = [{ source: `synthetic-${index % 5}`, observed_at: stamp, sequence: index }]
        switch (index % 4) {
            case 0:
                if (index === 0) {
                    for (let item = 0; item < 2000; item++) {
                        evidence.push({
                            source: 'synthetic-large',
                            observed_at: stamp,
                            sequence: item
                        })
                    }
                }
                yield { ...base, evidence }
                yield {
                    ...base,
                    probator: {
                        dns: { state: 'success', addresses: ['192.0.2.10'] },
                        http: { state: 'success', status_code: index % 8 ? 403 : 200 },
                        https: { state: 'success', status_code: 200, tls_verified: true }
                    }
                }
                break
            case 1:
                yield { ...base, url: `*.${hostname}`, evidence }
                break
            case 2:
                yield {
                    ...base,
                    url: `https://${hostname}/search?q=one&q=two&empty=#/result`,
                    evidence
                }
                break
            case 3:
                yield { ...base, url: `http://${hostname}/`, evidence }
                break
        }
    }
}

function* multipart(first, last, boundary, index) {
    yield `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="synthetic-${index}.jsonl"\r\nContent-Type: application/x-ndjson\r\n\r\n`
    for (const record of synthesize(first, last)) yield JSON.stringify(record) + '\n'
    yield `\r\n--${boundary}--\r\n`
}

let app
try {
    const reserved = createServer()
    reserved.listen(0, '127.0.0.1')
    await once(reserved, 'listening')
    const { port } = reserved.address()
    const closed = once(reserved, 'close')
    reserved.close()
    await closed
    const host = `127.0.0.1:${port}`
    app = createApp({
        defaultPath: join(directory, 'inventory.sqlite'),
        configPath: join(directory, 'reconnect.json'),
        now: () => new Date().toISOString(),
        port,
        uploadLimit: 50 * 1024 * 1024
    })
    const base = await app.listen({ host: '127.0.0.1', port })
    const csrf = (await app.inject({ url: '/api/session', headers: { host } })).json().csrf
    const request = (route, payload) =>
        app.inject({
            method: payload ? 'POST' : 'GET',
            url: route,
            payload,
            headers: { host, 'x-reconnect-csrf': csrf }
        })
    const timings = []
    let uploadedBytes = 0
    let importedLines = 0
    for (let first = 0; first < size; first += chunkSize) {
        const start = performance.now()
        const boundary = 'reconnect-benchmark'
        const chunks = multipart(
            first,
            Math.min(first + chunkSize, size),
            boundary,
            first / chunkSize
        )
        const response = await fetch(`${base}/api/import`, {
            method: 'POST',
            body: Readable.from(chunks),
            duplex: 'half',
            headers: {
                'x-reconnect-csrf': csrf,
                'content-type': `multipart/form-data; boundary=${boundary}`
            }
        })
        if (!response.ok) throw new Error(await response.text())
        const report = await response.json()
        if (report.rejected || report.inserted !== chunkSize)
            throw new Error('Unexpected import counts.')
        uploadedBytes += report.bytes
        importedLines += report.accepted
        timings.push(Math.round(performance.now() - start))
    }

    async function timed(route, body) {
        const start = performance.now()
        const response = await request(route, body)
        if (response.statusCode !== 200) throw new Error(response.body)
        const result = response.json()
        return {
            milliseconds: Math.round(performance.now() - start),
            total: result.total,
            revision: result.revision
        }
    }
    const entries = '/api/targets/1/entries'
    await timed(entries)
    const list = await timed(entries)
    const parameterFilter = await timed(`${entries}?kind=url&parameterName=q&parameterValue=two`)
    const fields = await timed('/api/targets/1/fields', {})
    if (list.total !== size || fields.total !== size) throw new Error('Unexpected result counts.')

    const reader = new DatabaseSync(join(directory, 'inventory.sqlite'), { readOnly: true })
    const plans = {}
    try {
        for (const [label, filters] of Object.entries({
            list: {},
            parameterFilter: { kind: ['url'], parameterName: ['q'], parameterValue: ['two'] }
        })) {
            const { where, order, params } = inventoryQuery(1, filters, parseSort())
            plans[label] = reader
                .prepare(`EXPLAIN QUERY PLAN SELECT e.id ${where} ${order} LIMIT 50`)
                .all(...params)
                .map(({ detail }) => detail)
        }
    } finally {
        reader.close()
    }

    const exportStart = performance.now()
    const response = await fetch(`${base}/api/targets/1/export`, {
        method: 'POST',
        body: JSON.stringify({ expectedRevision: list.revision }),
        headers: { host, 'x-reconnect-csrf': csrf, 'content-type': 'application/json' }
    })
    if (!response.ok || !response.body) throw new Error(await response.text())
    let exportBytes = 0
    let exportedEntries = 0
    const hash = createHash('sha256')
    const measured = async function* (input) {
        for await (const chunk of input) {
            exportBytes += chunk.byteLength
            for (const byte of chunk) if (byte === 10) exportedEntries++
            hash.update(chunk)
            yield chunk
        }
    }
    await pipeline(
        Readable.fromWeb(response.body),
        measured,
        createWriteStream(join(directory, 'output.jsonl'))
    )
    if (exportedEntries !== size) throw new Error('Unexpected export count.')
    console.log(
        JSON.stringify(
            {
                platform: `${platform()} ${release()} ${process.arch}`,
                node: process.version,
                cpu: cpus()[0]?.model,
                memoryMiB: Math.round(totalmem() / 1024 ** 2),
                uploadedBytes,
                importedLines,
                importMilliseconds: timings,
                list,
                parameterFilter,
                fields,
                exportedEntries,
                exportBytes,
                exportMilliseconds: Math.round(performance.now() - exportStart),
                plans,
                exportSha256: hash.digest('hex'),
                peakRssKiB: process.resourceUsage().maxRSS
            },
            null,
            2
        )
    )
} finally {
    await app?.close()
    await rm(directory, { recursive: true, force: true })
}
