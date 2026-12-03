import Fastify from 'fastify'
import multipart from '@fastify/multipart'
import staticFiles from '@fastify/static'
import { randomBytes } from 'node:crypto'
import { isAbsolute } from 'node:path'
import { Readable } from 'node:stream'
import { isObject } from '@reconnect/shared'
import type { JsonObject } from '@reconnect/shared'
import { createStorage } from './config.js'
import type { Options } from './config.js'
import { inTransaction, isDatabaseBusy, prepareRows, schemaVersion } from './database/connection.js'
import { parseRedaction } from './redaction.js'
import { discoverFields, parsePaths, projectFields } from './fields.js'
import { ingest } from './ingestion.js'
import { createNote, getNote, listNotes, noteBodyLimit, parseNote, updateNote } from './notes.js'
import { Problem } from './problems.js'
import {
    entryDetail,
    inventoryQuery,
    listEntries,
    matchedRecords,
    parseFilters,
    parseSort,
    revision
} from './query.js'
import { withStagedFile } from './upload.js'

function positiveInt(value: unknown, fallback?: number) {
    if (value === undefined && fallback !== undefined) return fallback
    if (typeof value !== 'string' || !/^\d{1,10}$/.test(value) || Number(value) < 1) {
        throw new Problem(400, 'INVALID_NUMBER', 'Expected a positive integer.')
    }
    return Number(value)
}

function object(value: unknown): JsonObject {
    if (!isObject(value)) throw new Problem(400, 'INVALID_INPUT', 'Expected a JSON object.')
    return value
}

function paging(input: JsonObject) {
    const page = positiveInt(input.page, 1)
    const pageSize = positiveInt(input.pageSize, 50)
    if (![25, 50, 100, 200].includes(pageSize)) {
        throw new Problem(400, 'INVALID_PAGE_SIZE', 'Page size must be 25, 50, 100 or 200.')
    }
    return { page, pageSize, offset: (page - 1) * pageSize }
}

export function createApp(options: Options, assets?: string) {
    const { db, status, setPending } = createStorage(options)
    const app = Fastify({ requestTimeout: 125_000, bodyLimit: 512 * 1024 })
    const csrf = randomBytes(32).toString('hex')
    const allowedHosts = new Set([`127.0.0.1:${options.port}`, `localhost:${options.port}`])
    if (options.development) {
        allowedHosts.add('127.0.0.1:5173')
        allowedHosts.add('localhost:5173')
    }
    let importing = false
    let exporting = false

    app.addHook('onClose', async () => db.close())
    app.addHook('onRequest', async (request, reply) => {
        reply.header('Referrer-Policy', 'no-referrer')
        reply.header('X-Content-Type-Options', 'nosniff')
        reply.header('Cross-Origin-Resource-Policy', 'same-origin')
        reply.header('Cache-Control', 'no-store')
        if (assets)
            reply.header(
                'Content-Security-Policy',
                "default-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'"
            )
        const host = request.headers.host
        const origin = request.headers.origin
        const allowedOrigin =
            origin === `http://${host}` ||
            (options.development &&
                (origin === 'http://127.0.0.1:5173' || origin === 'http://localhost:5173'))
        if (
            !host ||
            !allowedHosts.has(host) ||
            (origin && !allowedOrigin) ||
            request.headers['sec-fetch-site'] === 'cross-site'
        ) {
            throw new Problem(
                403,
                'FORBIDDEN_ORIGIN',
                'Access is restricted to the local application.'
            )
        }
        if (request.method === 'POST' && request.headers['x-reconnect-csrf'] !== csrf) {
            throw new Problem(403, 'INVALID_TOKEN', 'Refresh the application and try again.')
        }
    })
    app.setErrorHandler((error, _request, reply) => {
        if (error instanceof Problem) {
            return reply
                .code(error.status)
                .send({ error: { code: error.code, message: error.message, details: [] } })
        }
        const code = error instanceof Error && 'code' in error ? error.code : undefined
        if (isDatabaseBusy(error)) {
            return reply
                .code(409)
                .send({ error: { code: 'BUSY', message: 'The database is busy.', details: [] } })
        }
        if (error instanceof Error && ['AbortError', 'TimeoutError'].includes(error.name)) {
            return reply.code(408).send({
                error: { code: 'ABORTED', message: 'The request was aborted.', details: [] }
            })
        }
        const hint = error instanceof Error && 'statusCode' in error ? error.statusCode : undefined
        const status = typeof hint === 'number' && hint >= 400 && hint < 500 ? hint : 500
        if (status === 500) console.error('Reconnect request failed', code ?? 'UNKNOWN')
        return reply.code(status).send({
            error: {
                code: status === 500 ? 'INTERNAL' : 'INVALID_REQUEST',
                message:
                    status === 500
                        ? 'The operation failed.'
                        : 'Invalid request or request limit exceeded.',
                details: []
            }
        })
    })
    app.setNotFoundHandler((_request, reply) =>
        reply.code(404).send({
            error: { code: 'NOT_FOUND', message: 'Route not found.', details: [] }
        })
    )
    app.register(multipart)
    if (assets) app.register(staticFiles, { root: assets })

    function target(id: number) {
        const row = prepareRows<{ root_domain: string }>(
            db,
            'SELECT root_domain FROM targets WHERE id = ?'
        ).get(id)
        if (!row) throw new Problem(404, 'NOT_FOUND', 'Target not found.')
        return row
    }

    app.get('/api/health', async () => ({
        ready: true,
        version: '0.1.0',
        databaseSchemaVersion: schemaVersion
    }))
    app.get('/api/session', async () => ({ csrf }))
    app.get('/api/config', async () => status())
    app.post('/api/database/prepare', async (request) => {
        const { path } = object(request.body)
        if (
            typeof path !== 'string' ||
            path.length > 4096 ||
            !isAbsolute(path) ||
            path.includes('\0')
        ) {
            throw new Problem(
                400,
                'INVALID_PATH',
                'Enter an absolute path to an existing reconnect database.'
            )
        }
        if (status().environmentOverride)
            throw new Problem(409, 'DB_OVERRIDE', 'RECONNECT_DB controls the active database.')
        try {
            return setPending(path)
        } catch {
            throw new Problem(
                400,
                'INVALID_DATABASE',
                'Unable to stage this path as an existing reconnect database.'
            )
        }
    })
    app.post('/api/database/cancel', async () => {
        if (status().environmentOverride)
            throw new Problem(409, 'DB_OVERRIDE', 'RECONNECT_DB controls the active database.')
        return setPending(null)
    })

    app.post('/api/import', async (request, reply) => {
        if (importing || exporting)
            throw new Problem(409, 'BUSY', 'Another import or export is in progress.')
        importing = true
        const abort = new AbortController()
        const disconnected = () => {
            if (!reply.raw.writableEnded) abort.abort()
        }
        reply.raw.on('close', disconnected)
        const timeout = 120_000
        const deadline = performance.now() + timeout
        const signal = AbortSignal.any([abort.signal, AbortSignal.timeout(timeout)])
        try {
            return await withStagedFile(request, options.uploadLimit, signal, (file) => {
                return ingest(db, file, options.now(), signal, deadline)
            })
        } finally {
            importing = false
            reply.raw.off('close', disconnected)
        }
    })

    app.get('/api/targets', async () => {
        const rows = prepareRows<{
            id: number
            rootDomain: string
            scopes: string
            hostname: number
            wildcard: number
            url: number
        }>(
            db,
            `
      SELECT t.id, t.root_domain AS rootDomain, t.created_at AS createdAt,
        t.updated_at AS updatedAt, t.last_seen_at AS lastSeenAt,
        json_group_array(DISTINCT e.scope_domain) AS scopes,
        count(*) FILTER (WHERE e.kind = 'hostname') AS hostname,
        count(*) FILTER (WHERE e.kind = 'wildcard') AS wildcard,
        count(*) FILTER (WHERE e.kind = 'url') AS url
      FROM targets t JOIN entries e ON e.target_id = t.id
      GROUP BY t.id ORDER BY t.root_domain
    `
        ).all()
        return rows.map(({ scopes, hostname, wildcard, url, ...row }) => ({
            ...row,
            scopes: JSON.parse(scopes),
            counts: { hostname, wildcard, url }
        }))
    })
    app.get<{ Params: { id: string } }>('/api/targets/:id/notes', async (request) => {
        const id = positiveInt(request.params.id)
        target(id)
        const { pageSize, offset } = paging(object(request.query))
        return listNotes(db, id, pageSize, offset)
    })
    app.post<{ Params: { id: string } }>(
        '/api/targets/:id/notes',
        { bodyLimit: noteBodyLimit },
        async (request, reply) => {
            const id = positiveInt(request.params.id)
            target(id)
            const note = createNote(db, id, parseNote(request.body), options.now())
            return reply.code(201).send(note)
        }
    )
    app.get<{ Params: { id: string; noteId: string } }>(
        '/api/targets/:id/notes/:noteId',
        async (request) =>
            getNote(db, positiveInt(request.params.id), positiveInt(request.params.noteId))
    )
    app.post<{ Params: { id: string; noteId: string } }>(
        '/api/targets/:id/notes/:noteId',
        { bodyLimit: noteBodyLimit },
        async (request) =>
            updateNote(
                db,
                positiveInt(request.params.id),
                positiveInt(request.params.noteId),
                parseNote(request.body),
                options.now()
            )
    )
    app.get<{ Params: { id: string } }>('/api/targets/:id/filter-options', async (request) => {
        const id = positiveInt(request.params.id)
        target(id)
        const values = (sql: string) =>
            prepareRows<{ value: string }>(db, sql)
                .all(id)
                .map(({ value }) => value)
        const statuses = (protocol: 'http' | 'https') =>
            values(`
      SELECT DISTINCT CAST(json_extract(merged_data_json, '$.probator.${protocol}.status_code') AS TEXT) AS value
      FROM entries WHERE target_id = ? AND value IS NOT NULL ORDER BY value
    `)
        return {
            scope: values(
                'SELECT DISTINCT scope_domain AS value FROM entries WHERE target_id = ? ORDER BY value'
            ),
            provider: values(
                'SELECT DISTINCT provider AS value FROM entry_sources JOIN entries ON entries.id = entry_id WHERE target_id = ? ORDER BY value'
            ),
            httpStatus: statuses('http'),
            httpsStatus: statuses('https'),
            redirectCountAvailable: false
        }
    })
    app.get<{ Params: { id: string } }>('/api/targets/:id/entries', async (request) => {
        const id = positiveInt(request.params.id)
        target(id)
        const { sort, direction, page, pageSize, ...filters } = object(request.query)
        const pagingOptions = paging({ page: page ?? '1', pageSize: pageSize ?? '50' })
        const query = inventoryQuery(id, parseFilters(filters, true), parseSort(sort, direction))
        return listEntries(db, query, pagingOptions.page, pagingOptions.pageSize)
    })
    app.get<{ Params: { id: string } }>('/api/entries/:id', async (request) =>
        entryDetail(db, positiveInt(request.params.id))
    )
    app.get<{ Params: { id: string } }>('/api/entries/:id/observations', async (request) => {
        const id = positiveInt(request.params.id)
        if (!db.prepare('SELECT 1 FROM entries WHERE id = ?').get(id))
            throw new Problem(404, 'NOT_FOUND', 'Entry not found.')
        const { page, pageSize, offset } = paging(object(request.query))
        const total =
            prepareRows<{ total: number }>(
                db,
                'SELECT count(*) AS total FROM observations WHERE entry_id = ?'
            ).get(id)?.total ?? 0
        const items = db
            .prepare(
                `
      SELECT id, batch_id AS batchId, line_number AS line, imported_at AS importedAt,
        fingerprint, json_array_length(conflicts) AS conflictCount
      FROM observations WHERE entry_id = ? ORDER BY id DESC LIMIT ? OFFSET ?
    `
            )
            .all(id, pageSize, offset)
        return { items, total, page, pageSize, revision: revision(db) }
    })
    app.get<{ Params: { id: string; observationId: string } }>(
        '/api/entries/:id/observations/:observationId',
        async (request) => {
            const { id, observationId } = request.params
            const result = prepareRows<{ conflicts: string }>(
                db,
                `
      SELECT id, batch_id AS batchId, line_number AS line, imported_at AS importedAt, raw, fingerprint, conflicts
      FROM observations WHERE entry_id = ? AND id = ?
    `
            ).get(positiveInt(id), positiveInt(observationId))
            if (!result) throw new Problem(404, 'NOT_FOUND', 'Observation not found.')
            return { ...result, conflicts: JSON.parse(result.conflicts) }
        }
    )

    app.get('/api/imports', async (request) => {
        const input = object(request.query)
        const { page, pageSize, offset } = paging(input)
        const associated = input.targetId === undefined ? null : positiveInt(input.targetId)
        if (associated !== null) target(associated)
        const clause =
            associated === null
                ? ''
                : `WHERE EXISTS (
      SELECT 1 FROM observations o JOIN entries e ON e.id = o.entry_id
      WHERE o.batch_id = b.id AND e.target_id = ?
    )`
        const bindings = associated === null ? [] : [associated]
        const total =
            prepareRows<{ total: number }>(
                db,
                `SELECT count(*) AS total FROM ingestion_batches b ${clause}`
            ).get(...bindings)?.total ?? 0
        const items = prepareRows<{ report: string }>(
            db,
            `
      SELECT json_remove(report, '$.errors') AS report FROM ingestion_batches b ${clause}
      ORDER BY id DESC LIMIT ? OFFSET ?
    `
        )
            .all(...bindings, pageSize, offset)
            .map(({ report }) => JSON.parse(report))
        return { items, total, page, pageSize, revision: revision(db) }
    })
    app.get<{ Params: { id: string } }>('/api/imports/:id', async (request) => {
        const result = prepareRows<{ report: string }>(
            db,
            'SELECT report FROM ingestion_batches WHERE id = ?'
        ).get(positiveInt(request.params.id))
        if (!result) throw new Problem(404, 'NOT_FOUND', 'Import not found.')
        return JSON.parse(result.report)
    })

    app.post<{ Params: { id: string } }>('/api/targets/:id/fields', async (request) => {
        const id = positiveInt(request.params.id)
        target(id)
        const { filters = {}, sort, direction, paths, redaction } = object(request.body)
        const query = inventoryQuery(id, parseFilters(filters), parseSort(sort, direction))
        const selected = paths === undefined ? undefined : parsePaths(paths)
        const redact = parseRedaction(redaction)
        return inTransaction(db, () => {
            const result = discoverFields(matchedRecords(db, query))
            const sample = result.sample && redact ? redact(result.sample) : result.sample
            return {
                ...result,
                sample,
                revision: revision(db),
                preview: selected && sample ? projectFields(sample, selected) : sample
            }
        })
    })
    app.post<{ Params: { id: string } }>('/api/targets/:id/export', async (request, reply) => {
        if (exporting || importing)
            throw new Problem(409, 'BUSY', 'Another import or export is in progress.')
        const id = positiveInt(request.params.id)
        const { root_domain } = target(id)
        const {
            filters = {},
            sort,
            direction,
            mode = 'all',
            paths,
            expectedRevision,
            redaction
        } = object(request.body)
        if (mode !== 'all' && mode !== 'selected')
            throw new Problem(400, 'INVALID_EXPORT', 'Invalid export mode.')
        if (
            expectedRevision !== undefined &&
            (typeof expectedRevision !== 'number' ||
                !Number.isSafeInteger(expectedRevision) ||
                expectedRevision < 0)
        ) {
            throw new Problem(400, 'INVALID_REVISION', 'Invalid database revision.')
        }
        if (expectedRevision !== undefined && expectedRevision !== revision(db)) {
            throw new Problem(
                409,
                'STALE_REVISION',
                'Inventory changed. Refresh the export preview.'
            )
        }
        const query = inventoryQuery(id, parseFilters(filters), parseSort(sort, direction))
        const selected = mode === 'selected' ? parsePaths(paths) : undefined
        const redact = parseRedaction(redaction)
        function* download() {
            for (const row of matchedRecords(db, query)) {
                if (!selected && !redact) {
                    yield row.record + '\n'
                    continue
                }
                const original: JsonObject = JSON.parse(row.record)
                const record = redact ? redact(original) : original
                yield JSON.stringify(selected ? projectFields(record, selected) : record) + '\n'
            }
        }
        exporting = true
        const stream = Readable.from(download(), { objectMode: false })
        stream.once('close', () => {
            exporting = false
        })
        reply.header(
            'Content-Disposition',
            `attachment; filename="reconnect-${root_domain}-${options.now().slice(0, 10)}.jsonl"`
        )
        return reply.type('application/x-ndjson; charset=utf-8').send(stream)
    })
    return app
}
