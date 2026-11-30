export type Json = null | boolean | number | string | Json[] | JsonObject
export interface JsonObject {
    [key: string]: Json
}

export type Kind = 'hostname' | 'wildcard' | 'url'
export type Producer = 'subdominer' | 'urleech' | 'probator' | 'merged' | 'unknown'
export type Segment = { key: string } | { each: true }

export interface EntrySource {
    provider: string | null
    tool: Producer | null
    methods: string[]
}

export interface Entry {
    id: number
    kind: Kind
    value: string
    scope: string
    hostname: string
    createdAt: string
    updatedAt: string
    lastSeenAt: string
    sources: EntrySource[]
    providers: string[]
    producers: Producer[]
    parameters: [string, string][]
    probe: JsonObject | null
    probeSource: 'direct' | 'inherited' | 'none'
    probeImportedAt: string | null
    hostEntryId: number | null
}

export interface Target {
    id: number
    rootDomain: string
    createdAt: string
    updatedAt: string
    lastSeenAt: string
    scopes: string[]
    counts: Record<Kind, number>
}

export interface Page<T> {
    items: T[]
    total: number
    page: number
    pageSize: number
    revision: number
}

export interface DatabaseConfig {
    activeDbPath: string
    pendingDbPath: string | null
    restartRequired: boolean
    switchError: string | null
    environmentOverride: boolean
}

export function isObject(value: unknown): value is JsonObject {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export * from './filters.js'
