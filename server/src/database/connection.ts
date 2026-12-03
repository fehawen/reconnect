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

const migrations = ['001.sql', '002.sql', '003.sql'].map((file) =>
    readFileSync(new URL(`./migrations/${file}`, import.meta.url), 'utf8')
)
export const schemaVersion = migrations.length
export const applicationId = 0x5245434e

const expectedSchemas = (() => {
    const db = new DatabaseSync(':memory:')
    try {
        return new Map(
            migrations.map((migration, index) => {
                db.exec(migration)
                return [index + 1, getSchema(db)]
            })
        )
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
        inTransaction(db, () => {
            const version = databaseVersion(db)
            if (
                db.prepare('PRAGMA application_id').get()?.application_id !== applicationId ||
                db.prepare('PRAGMA quick_check(1)').get()?.quick_check !== 'ok' ||
                getSchema(db) !== expectedSchemas.get(version) ||
                !db
                    .prepare(
                        "SELECT 1 FROM application_metadata WHERE singleton = 1 AND application = 'reconnect' AND schema_version = ?"
                    )
                    .get(version)
            ) {
                throw new Error(
                    'Expected an intact reconnect database with a supported schema version.'
                )
            }
        })
    } finally {
        db.close()
    }
    return realPath
}

function databaseVersion(db: DatabaseSync): number {
    return Number(db.prepare('PRAGMA user_version').get()?.user_version)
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
                for (const migration of migrations) connection.exec(migration)
                connection.exec(`PRAGMA application_id = ${applicationId}`)
                connection
                    .prepare("INSERT INTO application_metadata VALUES (1, 'reconnect', ?, ?)")
                    .run(schemaVersion, now())
            })
        } else if (databaseVersion(db) < schemaVersion) {
            const connection = db
            inTransaction(
                connection,
                () => {
                    for (const migration of migrations.slice(databaseVersion(connection))) {
                        connection.exec(migration)
                    }
                },
                'IMMEDIATE'
            )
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

export function inTransaction<Result>(
    db: DatabaseSync,
    operation: () => Result,
    mode: 'DEFERRED' | 'IMMEDIATE' = 'DEFERRED'
): Result {
    db.exec(`BEGIN ${mode}`)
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
