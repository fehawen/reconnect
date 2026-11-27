import { isObject } from '@reconnect/shared'
import type { Json, JsonObject, Segment } from '@reconnect/shared'
import { Problem } from './problems.js'

export function parsePaths(input: unknown): Segment[][] {
    const error = new Problem(400, 'INVALID_FIELDS', 'Select 1–512 valid field paths.')
    if (!Array.isArray(input) || !input.length || input.length > 512) throw error
    return input.map((path) => {
        if (!Array.isArray(path) || !path.length || path.length > 65) throw error
        return path.map((segment, index) => {
            if (!isObject(segment) || Object.keys(segment).length !== 1) throw error
            if (typeof segment.key === 'string' && segment.key.length <= 4096)
                return { key: segment.key }
            if (index > 0 && segment.each === true) return { each: true }
            throw error
        })
    })
}

export function discoverFields(records: Iterable<{ record: string }>) {
    const fields = new Map<
        string,
        { path: Segment[]; count: number; types: Set<string>; last: number }
    >()
    let total = 0
    let visited = 0
    let sample: JsonObject | null = null
    for (const row of records) {
        const record: JsonObject = JSON.parse(row.record)
        sample ??= record
        total++
        function walk(value: Json, path: Segment[]) {
            if (++visited > 12_000_000 || fields.size > 20_000) {
                throw new Problem(
                    400,
                    'FIELD_LIMIT',
                    'Field discovery limit reached. Narrow the filters.'
                )
            }
            const signature = JSON.stringify(path)
            let field = fields.get(signature)
            if (!field) {
                field = { path, count: 0, types: new Set(), last: 0 }
                fields.set(signature, field)
            }
            if (field.last !== total) {
                field.last = total
                field.count++
            }
            field.types.add(value === null ? 'null' : Array.isArray(value) ? 'array' : typeof value)
            if (Array.isArray(value)) {
                for (const child of value) walk(child, [...path, { each: true }])
            } else if (isObject(value)) {
                for (const [key, child] of Object.entries(value)) walk(child, [...path, { key }])
            }
        }
        for (const [key, value] of Object.entries(record)) walk(value, [{ key }])
    }
    return {
        total,
        sample,
        fields: [...fields.values()].map(({ path, count, types }) => ({
            path,
            count,
            types: [...types]
        }))
    }
}

export function projectFields(record: JsonObject, paths: Segment[][]): JsonObject {
    function select(value: Json, remaining: Segment[][]): Json | undefined {
        if (remaining.some((path) => path.length === 0)) return value
        if (isObject(value)) {
            const result: JsonObject = Object.create(null)
            for (const [key, child] of Object.entries(value)) {
                const matches = remaining.filter(
                    ([segment]) => segment && 'key' in segment && segment.key === key
                )
                if (!matches.length) continue
                const selected = select(
                    child,
                    matches.map((path) => path.slice(1))
                )
                if (selected !== undefined) result[key] = selected
            }
            if (Object.keys(result).length > 0) return result
        }
        if (Array.isArray(value)) {
            const nested = remaining
                .filter(([segment]) => segment && 'each' in segment)
                .map((path) => path.slice(1))
            if (!nested.length) return undefined
            const selected = value.flatMap((item) => {
                const result = select(item, nested)
                return result === undefined ? [] : [result]
            })
            if (selected.length > 0) return selected
        }
        return undefined
    }
    const result = select(record, paths)
    return isObject(result) ? result : {}
}
