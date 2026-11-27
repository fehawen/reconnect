import { randomUUID } from 'node:crypto'
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, isAbsolute, resolve } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import { isObject } from '@reconnect/shared'
import type { DatabaseConfig } from '@reconnect/shared'
import { exists, openDatabase, validateDatabase } from './database/connection.js'

interface PersistedConfig {
    activeDbPath: string
    pendingDbPath: string | null
}

export interface Options {
    defaultPath: string
    configPath: string
    overridePath?: string
    port: number
    uploadLimit: number
    now: () => string
    development?: boolean
}

function positiveInteger(value: string, max: number, label: string) {
    const parsed = Number(value)
    if (!/^\d+$/.test(value) || !Number.isSafeInteger(parsed) || parsed < 1 || parsed > max) {
        throw new Error(`Invalid ${label}.`)
    }
    return parsed
}

export function optionsFromEnv(basePath: string): Options {
    const override = process.env.RECONNECT_DB
    return {
        defaultPath: resolve(basePath, 'data/reconnect.sqlite'),
        configPath: resolve(basePath, process.env.RECONNECT_CONFIG ?? 'data/reconnect.json'),
        overridePath: override ? resolve(basePath, override) : undefined,
        port: positiveInteger(process.env.RECONNECT_PORT ?? '4317', 65535, 'RECONNECT_PORT'),
        uploadLimit: positiveInteger(
            process.env.RECONNECT_UPLOAD_LIMIT ?? '52428800',
            52428800,
            'RECONNECT_UPLOAD_LIMIT'
        ),
        now: () => new Date().toISOString(),
        development: process.env.NODE_ENV === 'development'
    }
}

function readConfig(path: string, defaultPath: string): PersistedConfig {
    if (!exists(path)) return { activeDbPath: defaultPath, pendingDbPath: null }
    const config: unknown = JSON.parse(readFileSync(path, 'utf8'))
    if (
        !isObject(config) ||
        typeof config.activeDbPath !== 'string' ||
        !isAbsolute(config.activeDbPath) ||
        !(
            config.pendingDbPath === null ||
            (typeof config.pendingDbPath === 'string' && isAbsolute(config.pendingDbPath))
        )
    ) {
        throw new Error('Invalid reconnect configuration.')
    }
    return { activeDbPath: config.activeDbPath, pendingDbPath: config.pendingDbPath }
}

function persist(path: string, config: PersistedConfig) {
    mkdirSync(dirname(path), { recursive: true, mode: 0o700 })
    const temporary = `${path}.${randomUUID()}.tmp`
    try {
        writeFileSync(temporary, JSON.stringify(config) + '\n', { flag: 'wx', mode: 0o600 })
        renameSync(temporary, path)
    } finally {
        rmSync(temporary, { force: true })
    }
}

export function createStorage(options: Options): {
    db: DatabaseSync
    status: () => DatabaseConfig
    setPending: (path: string | null) => DatabaseConfig
} {
    const { defaultPath, configPath, overridePath, now } = options
    const configExists = !overridePath && exists(configPath)
    const config = overridePath
        ? { activeDbPath: overridePath, pendingDbPath: null }
        : readConfig(configPath, defaultPath)
    let switchError: string | null = null
    let opened: ReturnType<typeof openDatabase> | undefined
    if (config.pendingDbPath) {
        try {
            opened = openDatabase(config.pendingDbPath, false, now)
            const promoted = { activeDbPath: opened.path, pendingDbPath: null }
            persist(configPath, promoted)
            Object.assign(config, promoted)
        } catch {
            opened?.db.close()
            opened = undefined
            switchError =
                'The pending database could not be activated. The previous database is active.'
        }
    }
    const active = opened ?? openDatabase(config.activeDbPath, !configExists, now)

    function status(): DatabaseConfig {
        return {
            activeDbPath: active.path,
            pendingDbPath: config.pendingDbPath,
            restartRequired: config.pendingDbPath !== null,
            switchError,
            environmentOverride: Boolean(overridePath)
        }
    }

    function setPending(path: string | null) {
        if (overridePath) throw new Error('RECONNECT_DB overrides database selection.')
        const validated = path === null ? null : validateDatabase(path)
        const pendingDbPath = validated === active.path ? null : validated
        const next = { activeDbPath: active.path, pendingDbPath }
        persist(configPath, next)
        Object.assign(config, next)
        switchError = null
        return status()
    }

    return { db: active.db, status, setPending }
}
