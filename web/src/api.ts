import type { Filters, JsonObject, Producer, Segment, Sort } from '@reconnect/shared'

interface Counters {
    processed: number
    accepted: number
    inserted: number
    enriched: number
    unchanged: number
    rejected: number
}

export interface ImportReport extends Counters {
    id: number
    filename: string
    importedAt: string
    errors?: { line: number; path: string; code: string; message: string }[]
    targets: Record<string, Counters>
}

export interface Observation {
    id: number
    batchId: number
    line: number
    producer: Producer
    importedAt: string
    conflictCount: number
}

export interface FieldResult {
    total: number
    revision: number
    sample: JsonObject | null
    preview: JsonObject | null
    fields: { path: Segment[]; count: number; types: string[] }[]
}

let session: Promise<{ csrf: string }> | undefined

async function check(response: Response) {
    if (!response.ok) {
        const error = await response.json().catch(() => ({}))
        throw new Error(error.error?.message ?? `Request failed (${response.status}).`)
    }
    return response
}

export async function get<T>(path: string, signal?: AbortSignal): Promise<T> {
    return (await check(await fetch(`/api${path}`, { signal }))).json()
}

export async function postResponse(path: string, input: object, signal?: AbortSignal) {
    session ??= get('/session')
    let token: string
    try {
        token = (await session).csrf
    } catch (error) {
        session = undefined
        throw error
    }
    const headers: Record<string, string> = { 'x-reconnect-csrf': token }
    const multipart = input instanceof FormData
    if (!multipart) headers['content-type'] = 'application/json'
    const response = await fetch(`/api${path}`, {
        method: 'POST',
        headers,
        body: multipart ? input : JSON.stringify(input),
        signal
    })
    if (response.status === 403) session = undefined
    return check(response)
}

export async function post<T>(path: string, input: object, signal?: AbortSignal): Promise<T> {
    return (await postResponse(path, input, signal)).json()
}

export function entryParams(filters: Filters, sort: Sort, page: number, pageSize: number) {
    const params = new URLSearchParams({
        sort: sort.key,
        direction: sort.direction,
        page: String(page),
        pageSize: String(pageSize)
    })
    for (const [key, values] of Object.entries(filters)) {
        for (const value of values) params.append(key, value)
    }
    return params.toString()
}

export const errorMessage = (error: unknown) =>
    error instanceof Error ? error.message : 'An unexpected error occurred.'
