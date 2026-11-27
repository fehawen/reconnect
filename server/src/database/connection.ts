import {
    closeSync,
    lstatSync,
    mkdirSync,
    openSync,
    readFileSync,
    realpathSync,
    statSync,
    unlinkSync
} from 'node:fs'
import { dirname } from 'node:path'
import { DatabaseSync, type SQLInputValue } from 'node:sqlite'
import { pathToFileURL } from 'node:url'

export const schemaVersion = 1
export const applicationId = 0x5245434e
const migration = readFileSync(new URL('./migrations/001.sql', import.meta.url), 'utf8')

const expectedSchema = (() => {
    const db = new DatabaseSync(':memory:')
    try {
        db.exec(migration)
        return getSchema(db)
    } finally {
        db.close()
    }
})()

function getSchema(db: DatabaseSync): string {
    const objects = db
        .prepare(
            "SELECT type, name, sql FROM sqlite_schema WHERE name NOT LIKE 'sqlite_%' ORDER BY type, name"
        )
        .all()
    return JSON.stringify(objects)
}

export function validateDatabase(path: string): string {
    if (!statSync(path).isFile()) throw new Error('Expected a regular database file.')
    const realPath = realpathSync(path)
    const db = new DatabaseSync(realPath, { readOnly: true, timeout: 5000 })
    try {
        if (
            db.prepare('PRAGMA application_id').get()?.application_id !== applicationId ||
            db.prepare('PRAGMA user_version').get()?.user_version !== schemaVersion ||
            db.prepare('PRAGMA quick_check(1)').get()?.quick_check !== 'ok' ||
            getSchema(db) !== expectedSchema ||
            !db
                .prepare(
                    "SELECT 1 FROM application_metadata WHERE singleton = 1 AND application = 'reconnect' AND schema_version = 1"
                )
                .get()
        ) {
            throw new Error('Expected an intact reconnect v1 database.')
        }
    } finally {
        db.close()
    }
    return realPath
}

export function exists(path: string): boolean {
    try {
        lstatSync(path)
        return true
    } catch (error) {
        if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return false
        throw error
    }
}

export function openDatabase(
    path: string,
    allowCreate: boolean,
    now: () => string
): { db: DatabaseSync; path: string } {
    let created = false
    let db: DatabaseSync | undefined
    try {
        if (allowCreate && !exists(path)) {
            mkdirSync(dirname(path), { recursive: true, mode: 0o700 })
            closeSync(openSync(path, 'wx', 0o600))
            created = true
        } else {
            path = validateDatabase(path)
        }
        // Only the exclusive creation above may create a database file.
        const databaseUrl = pathToFileURL(path)
        databaseUrl.searchParams.set('mode', 'rw')
        db = new DatabaseSync(databaseUrl, { timeout: 5000 })
        if (created) {
            const connection = db
            inTransaction(connection, () => {
                connection.exec(migration)
                connection.exec(`PRAGMA application_id = ${applicationId}`)
                connection.exec(`PRAGMA user_version = ${schemaVersion}`)
                connection
                    .prepare("INSERT INTO application_metadata VALUES (1, 'reconnect', ?, ?)")
                    .run(schemaVersion, now())
            })
        }
        db.exec('PRAGMA journal_mode = WAL')
        return { db, path: realpathSync(path) }
    } catch (error) {
        db?.close()
        if (created) unlinkSync(path)
        throw error
    }
}

// The caller describes the columns selected by its SQL.
export function prepareRows<Row>(db: DatabaseSync, sql: string) {
    return db.prepare(sql) as unknown as {
        get(...parameters: SQLInputValue[]): Row | undefined
        all(...parameters: SQLInputValue[]): Row[]
        iterate(...parameters: SQLInputValue[]): IterableIterator<Row>
    }
}

export function inTransaction<Result>(db: DatabaseSync, operation: () => Result): Result {
    db.exec('BEGIN')
    try {
        const result = operation()
        db.exec('COMMIT')
        return result
    } catch (error) {
        if (db.isTransaction) db.exec('ROLLBACK')
        throw error
    }
}

export function isDatabaseBusy(error: unknown): boolean {
    if (!(error instanceof Error) || !('code' in error) || error.code !== 'ERR_SQLITE_ERROR') {
        return false
    }
    if (!('errcode' in error) || typeof error.errcode !== 'number') return false
    // The low byte of an extended SQLite result code is its primary code.
    const primaryCode = error.errcode & 0xff
    return primaryCode === 5 || primaryCode === 6 // SQLITE_BUSY or SQLITE_LOCKED
}
