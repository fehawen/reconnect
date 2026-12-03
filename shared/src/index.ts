export type Json = null | boolean | number | string | Json[] | JsonObject
export interface JsonObject {
    [key: string]: Json
}

export type Kind = 'hostname' | 'wildcard' | 'url'
export type Segment = { key: string } | { each: true }

export const redactionGroups = ['requestHeaders', 'responseHeaders', 'queryParameters'] as const
export type RedactionGroup = (typeof redactionGroups)[number]
export type RedactionAction = 'redact' | 'remove'
export type RedactionRule = { name: string; action: RedactionAction }
export type ExportRedaction = Partial<Record<RedactionGroup, RedactionRule[]>>

export interface EntrySource {
    provider: string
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
    parameters: [string, string][]
    probe: JsonObject | null
    probeSource: 'direct' | 'inherited' | 'none'
    probeImportedAt: string | null
    hostEntryId: number | null
}

export interface NoteSnippet {
    title: string
    data: string
}

export interface NoteContent {
    title: string
    body: string
    snippets: NoteSnippet[]
}

export interface NoteSummary {
    id: number
    title: string
    createdAt: string
    updatedAt: string
}

export interface NoteListItem extends NoteSummary {
    hasReport: boolean
    snippetTitles: string[]
}

export type TargetNote = NoteSummary & NoteContent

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

export function isHeaderPairs(value: unknown): value is [string, string][] {
    return (
        Array.isArray(value) &&
        value.every(
            (pair) =>
                Array.isArray(pair) &&
                pair.length === 2 &&
                typeof pair[0] === 'string' &&
                typeof pair[1] === 'string'
        )
    )
}

export * from './filters.js'
