import { createHash } from 'node:crypto'
import { createWriteStream } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import type { FastifyRequest } from 'fastify'
import { Problem } from './problems.js'
import type { StagedFile } from './ingestion.js'

export async function withStagedFile<T>(
    request: FastifyRequest,
    limit: number,
    signal: AbortSignal,
    processFile: (file: StagedFile) => T
): Promise<T> {
    if (!request.isMultipart())
        throw new Problem(415, 'UNSUPPORTED_MEDIA', 'Expected a multipart upload.')
    const directory = await mkdtemp(join(tmpdir(), 'reconnect-'))
    const path = join(directory, 'input')
    try {
        let file: StagedFile | undefined
        const parts = request.parts({
            limits: { files: 1, fields: 0, parts: 2, fileSize: limit + 1 }
        })
        for await (const part of parts) {
            if (part.type !== 'file' || part.fieldname !== 'file') {
                throw new Problem(400, 'INVALID_UPLOAD', 'Expected one file field named file.')
            }
            const hash = createHash('sha256')
            let bytes = 0
            const meter = new Transform({
                transform(chunk: Buffer, _encoding, done) {
                    bytes += chunk.length
                    if (bytes > limit) {
                        done(new Problem(413, 'UPLOAD_TOO_LARGE', 'File exceeds the upload limit.'))
                        return
                    }
                    hash.update(chunk)
                    done(null, chunk)
                }
            })
            await pipeline(
                part.file,
                meter,
                createWriteStream(path, { flags: 'wx', mode: 0o600 }),
                {
                    signal
                }
            )
            if (part.file.truncated)
                throw new Problem(413, 'UPLOAD_TOO_LARGE', 'File exceeds the upload limit.')
            const filename =
                basename(part.filename.replaceAll('\\', '/'))
                    .replace(/[^\p{L}\p{N} ._-]/gu, '_')
                    .slice(0, 180) || 'inventory.jsonl'
            file = { path, filename, bytes, sha256: hash.digest('hex') }
        }
        if (!file) throw new Problem(400, 'INVALID_UPLOAD', 'Choose a JSONL file.')
        signal.throwIfAborted()
        return processFile(file)
    } finally {
        await rm(directory, { recursive: true, force: true })
    }
}
