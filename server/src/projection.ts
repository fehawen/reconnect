import { isObject } from '@reconnect/shared'
import type { JsonObject } from '@reconnect/shared'
import { canonical } from './records.js'
import type { parseRecord } from './records.js'

export function project(input: ReturnType<typeof parseRecord>, current?: JsonObject) {
    const { record, value, scope } = input
    const next = current
        ? structuredClone(current)
        : { schema_version: 1, domain: scope, url: value }
    const conflicts: string[][] = []

    function merge(target: JsonObject, incoming: JsonObject, path: string[]) {
        for (const [key, value] of Object.entries(incoming)) {
            const existing = target[key]
            if (!Object.hasOwn(target, key)) {
                target[key] = value
            } else if (isObject(existing) && isObject(value)) {
                merge(existing, value, [...path, key])
            } else if (canonical(existing ?? null) !== canonical(value)) {
                conflicts.push([...path, key])
            }
        }
    }

    const { schema_version, domain, url, evidence, probator, ...unknown } = record
    void schema_version
    void domain
    void url
    if (Array.isArray(evidence)) {
        const union = Array.isArray(next.evidence) ? next.evidence : []
        const keys = new Set(union.map(canonical))
        for (const item of evidence) {
            const key = canonical(item)
            if (!keys.has(key)) {
                keys.add(key)
                union.push(item)
            }
        }
        next.evidence = union
    }
    if (isObject(probator)) next.probator = probator
    merge(next, unknown, [])
    return { next, conflicts, changed: !current || canonical(current) !== canonical(next) }
}
