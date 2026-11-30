import { createHash } from 'node:crypto'
import { closeSync, openSync, readSync } from 'node:fs'
import type { DatabaseSync } from 'node:sqlite'
import type { JsonObject } from '@reconnect/shared'
import { inTransaction, prepareRows } from './database/connection.js'
import { InvalidRecord, parseRecord } from './records.js'
import { project } from './projection.js'
import { Problem } from './problems.js'

const LINE_LIMIT = 4 * 1024 * 1024
const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true })

function* readLines(path: string) {
    const fd = openSync(path, 'r')
    const buffer = Buffer.alloc(64 * 1024)
    let number = 1
    let parts: Buffer[] = []
    let bytes = 0
    try {
        for (let length = readSync(fd, buffer); length > 0; length = readSync(fd, buffer)) {
            let start = 0
            while (start < length) {
                const index = buffer.indexOf(10, start)
                const newline = index >= 0 && index < length
                const end = newline ? index : length
                bytes += end - start
                if (bytes <= LINE_LIMIT) parts.push(Buffer.from(buffer.subarray(start, end)))
                if (newline) {
                    yield { number, data: bytes > LINE_LIMIT ? null : Buffer.concat(parts) }
                    number++
                    parts = []
                    bytes = 0
                }
                start = end + 1
            }
        }
        if (bytes > 0) yield { number, data: bytes > LINE_LIMIT ? null : Buffer.concat(parts) }
    } finally {
        closeSync(fd)
    }
}

export interface StagedFile {
    path: string
    filename: string
    bytes: number
    sha256: string
}

function counters() {
    return { processed: 0, accepted: 0, inserted: 0, enriched: 0, unchanged: 0, rejected: 0 }
}

export function ingest(
    db: DatabaseSync,
    file: StagedFile,
    time: string,
    signal?: AbortSignal,
    deadline = Number.POSITIVE_INFINITY
) {
    function checkInterrupted() {
        signal?.throwIfAborted()
        if (performance.now() >= deadline) {
            throw new Problem(408, 'IMPORT_TIMEOUT', 'The import exceeded the time limit.')
        }
    }

    const insertBatch = db.prepare("INSERT INTO ingestion_batches VALUES (NULL, ?, ?, ?, ?, '{}')")
    const finishBatch = db.prepare('UPDATE ingestion_batches SET report = ? WHERE id = ?')
    const getTarget = prepareRows<{ id: number }>(
        db,
        'SELECT id FROM targets WHERE root_domain = ?'
    )
    const insertTarget = db.prepare('INSERT INTO targets VALUES (NULL, ?, ?, ?, ?)')
    const seeTarget = db.prepare(
        'UPDATE targets SET last_seen_at = ?, updated_at = CASE WHEN ? THEN ? ELSE updated_at END WHERE id = ?'
    )
    const find = prepareRows<{ id: number; merged_data_json: string }>(
        db,
        'SELECT id, merged_data_json FROM entries WHERE target_id = ? AND scope_domain = ? AND kind = ? AND normalized_value = ?'
    )
    const insert = db.prepare(`
    INSERT INTO entries (
      target_id, scope_domain, kind, normalized_value, hostname, original_value, scheme,
      has_query_params, created_at, updated_at, last_seen_at, merged_data_json
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `)
    const update = db.prepare(`
    UPDATE entries SET merged_data_json = ?, last_seen_at = ?,
      updated_at = CASE WHEN ? THEN ? ELSE updated_at END,
      probe_observation_id = coalesce(?, probe_observation_id)
    WHERE id = ?
  `)
    const observation = db.prepare(`
    INSERT INTO observations (entry_id, batch_id, line_number, imported_at, raw, fingerprint, conflicts)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `)
    const source = db.prepare('INSERT OR IGNORE INTO entry_sources VALUES (?, ?)')
    const parameter = db.prepare('INSERT INTO entry_query_params VALUES (?, ?, ?, ?)')

    return inTransaction(db, () => {
        const id = Number(
            insertBatch.run(file.filename, file.bytes, file.sha256, time).lastInsertRowid
        )
        const errors: { line: number; code: string; path: string; message: string }[] = []
        const report = {
            id,
            filename: file.filename,
            bytes: file.bytes,
            sha256: file.sha256,
            importedAt: time,
            ...counters(),
            errors,
            targets: Object.create(null) as Record<string, ReturnType<typeof counters>>
        }

        for (const line of readLines(file.path)) {
            checkInterrupted()
            let input: ReturnType<typeof parseRecord>
            let raw: string
            try {
                if (!line.data)
                    throw new InvalidRecord('$', 'Line exceeds the byte limit.', 'LINE_TOO_LARGE')
                try {
                    raw = decoder.decode(line.data)
                } catch {
                    throw new InvalidRecord('$', 'Line is not valid UTF-8.', 'INVALID_UTF8')
                }
                if (line.number === 1) raw = raw.replace(/^\uFEFF/, '')
                raw = raw.replace(/\r$/, '')
                if (!raw.trim()) continue
                input = parseRecord(raw)
            } catch (error) {
                if (!(error instanceof InvalidRecord)) throw error
                report.processed++
                report.rejected++
                if (errors.length < 100) {
                    errors.push({
                        line: line.number,
                        path: error.path,
                        code: error.code,
                        message: error.message
                    })
                }
                continue
            }

            const targetId =
                getTarget.get(input.root)?.id ??
                Number(insertTarget.run(input.root, time, time, time).lastInsertRowid)
            const existing = find.get(targetId, input.scope, input.kind, input.value)
            const current: JsonObject | undefined = existing
                ? JSON.parse(existing.merged_data_json)
                : undefined
            const projection = project(input, current)
            const json = JSON.stringify(projection.next)
            const entryId =
                existing?.id ??
                Number(
                    insert.run(
                        targetId,
                        input.scope,
                        input.kind,
                        input.value,
                        input.hostname,
                        input.originalValue,
                        input.scheme,
                        Number(input.parameters.length > 0),
                        time,
                        time,
                        time,
                        json
                    ).lastInsertRowid
                )
            const seen = observation.run(
                entryId,
                id,
                line.number,
                time,
                raw,
                createHash('sha256').update(raw).digest('hex'),
                JSON.stringify(projection.conflicts)
            )
            update.run(
                json,
                time,
                Number(projection.changed),
                time,
                Object.hasOwn(input.record, 'probator') ? seen.lastInsertRowid : null,
                entryId
            )
            seeTarget.run(time, Number(projection.changed), time, targetId)
            if (Array.isArray(input.record.evidence)) {
                for (const evidence of input.record.evidence) {
                    if (
                        evidence &&
                        typeof evidence === 'object' &&
                        !Array.isArray(evidence) &&
                        typeof evidence.source === 'string'
                    ) {
                        source.run(entryId, evidence.source)
                    }
                }
            }
            if (!existing) {
                input.parameters.forEach(([key, value], index) =>
                    parameter.run(entryId, index, key, value)
                )
            }
            const outcome = !existing ? 'inserted' : projection.changed ? 'enriched' : 'unchanged'
            const targetReport = (report.targets[input.root] ??= counters())
            for (const summary of [report, targetReport]) {
                summary.processed++
                summary.accepted++
                summary[outcome]++
            }
        }
        checkInterrupted()
        finishBatch.run(JSON.stringify(report), id)
        return report
    })
}
