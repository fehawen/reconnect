import { isHeaderPairs, isObject, redactionGroups } from '@reconnect/shared'
import type { Json, JsonObject, RedactionAction } from '@reconnect/shared'
import { Problem } from './problems.js'

type Rules = Map<string, RedactionAction>

const marker = '[REDACTED]'

export function parseRedaction(input: unknown) {
    if (input === undefined) return undefined

    const error = new Problem(400, 'INVALID_REDACTION', 'Invalid export redaction rules.')
    if (
        !isObject(input) ||
        Object.keys(input).some((key) => !redactionGroups.some((group) => group === key))
    ) {
        throw error
    }

    const groups = input
    function rulesFor(group: (typeof redactionGroups)[number]): Rules {
        const list = groups[group]
        if (list === undefined) return new Map()
        if (!Array.isArray(list)) throw error

        const rules: Rules = new Map()
        for (const rule of list) {
            if (
                !isObject(rule) ||
                typeof rule.name !== 'string' ||
                (rule.name === '' && group !== 'queryParameters') ||
                (rule.action !== 'redact' && rule.action !== 'remove')
            ) {
                throw error
            }
            const name = group === 'queryParameters' ? rule.name : rule.name.toLowerCase()
            const existing = rules.get(name)
            if (existing && existing !== rule.action) {
                throw new Problem(
                    400,
                    'INVALID_REDACTION',
                    'Choose one action per name in each redaction list.'
                )
            }
            rules.set(name, rule.action)
        }
        return rules
    }

    const requestHeaders = rulesFor('requestHeaders')
    const responseHeaders = rulesFor('responseHeaders')
    const queryParameters = rulesFor('queryParameters')
    if (!requestHeaders.size && !responseHeaders.size && !queryParameters.size) return undefined

    return (record: JsonObject): JsonObject => {
        rewriteUrl(record, 'url', queryParameters)
        if (Array.isArray(record.evidence)) {
            for (const evidence of record.evidence) {
                if (!isObject(evidence)) continue
                rewriteHeaders(evidence, 'request_headers', requestHeaders)
                rewriteHeaders(evidence, 'response_headers', responseHeaders)
                rewriteUrl(evidence, 'reference', queryParameters)
            }
        }
        if (isObject(record.probator)) {
            for (const protocol of ['http', 'https']) {
                const probe = record.probator[protocol]
                if (isObject(probe)) rewriteUrl(probe, 'final_url', queryParameters)
            }
        }
        return record
    }
}

function rewriteHeaders(evidence: JsonObject, field: string, rules: Rules) {
    const headers = evidence[field]
    if (!rules.size || !isHeaderPairs(headers)) return

    const output: Json[] = []
    for (const pair of headers) {
        const action = rules.get(pair[0].toLowerCase())
        if (action === 'remove') continue
        output.push(action === 'redact' ? [pair[0], marker] : pair)
    }
    evidence[field] = output
}

function rewriteUrl(record: JsonObject, field: string, rules: Rules) {
    const url = record[field]
    if (!rules.size || typeof url !== 'string' || !/^https?:\/\//i.test(url)) return

    const hash = url.indexOf('#')
    const end = hash === -1 ? url.length : hash
    const question = url.indexOf('?')
    if (question === -1 || question >= end) return

    // Keep the original encoding of names, unmodified values and the fragment.
    const kept: string[] = []
    let changed = false
    for (const part of url.slice(question + 1, end).split('&')) {
        const equals = part.indexOf('=')
        const name = equals === -1 ? part : part.slice(0, equals)
        const decoded = new URLSearchParams(`name=${name}`).get('name') ?? ''
        const action = part === '' ? undefined : rules.get(decoded)
        if (action) changed = true
        if (action !== 'remove') kept.push(action === 'redact' ? `${name}=${marker}` : part)
    }
    if (!changed) return

    const query = kept.some(Boolean) ? `?${kept.join('&')}` : ''
    record[field] = url.slice(0, question) + query + url.slice(end)
}
