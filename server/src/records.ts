import { isIP } from 'node:net'
import { getDomain } from 'tldts'
import { isObject } from '@reconnect/shared'
import type { Json, JsonObject, Kind, Producer } from '@reconnect/shared'

export class InvalidRecord extends Error {
    constructor(
        readonly path: string,
        message: string,
        readonly code = 'INVALID_RECORD'
    ) {
        super(message)
    }
}

export function canonical(value: Json): string {
    if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`
    if (isObject(value)) {
        const fields = Object.keys(value)
            .sort()
            .map((key) => {
                return `${JSON.stringify(key)}:${canonical(value[key] ?? null)}`
            })
        return `{${fields.join(',')}}`
    }
    return JSON.stringify(value)
}

function validateJson(value: unknown, depth = 0): void {
    if (depth > 64) throw new InvalidRecord('$', 'JSON nesting exceeds 64 levels.')
    if (
        typeof value === 'number' &&
        (!Number.isFinite(value) || (Number.isInteger(value) && !Number.isSafeInteger(value)))
    ) {
        throw new InvalidRecord('$', 'JSON contains an unsafe numeric value.')
    }
    if (Array.isArray(value)) {
        for (const child of value) validateJson(child, depth + 1)
    } else if (isObject(value)) {
        for (const [key, child] of Object.entries(value)) {
            if (['__proto__', 'constructor', 'prototype'].includes(key)) {
                throw new InvalidRecord('$', 'JSON contains an unsupported property name.')
            }
            validateJson(child, depth + 1)
        }
    }
}

function dnsName(value: string, path: string): string {
    const name = value.trim().replace(/\.$/, '')
    const normalized = name.toLowerCase()
    if (
        name.length > 253 ||
        !/^[A-Za-z0-9.-]+$/.test(name) ||
        isIP(normalized) ||
        !normalized
            .split('.')
            .every((label) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label))
    ) {
        throw new InvalidRecord(path, 'Expected an ASCII DNS name.')
    }
    return normalized
}

function hasControlCharacters(value: string): boolean {
    for (let index = 0; index < value.length; index++) {
        const code = value.charCodeAt(index)
        if (code < 32 || code === 127) return true
    }
    return false
}

function identity(value: string) {
    const input = value.trim()
    const url = /^(https?):\/\/([^/?#]+)(.*)$/i.exec(input)
    if (url) {
        const [, rawScheme = '', authority = '', suffix = ''] = url
        if (
            /[\s\\]/u.test(input) ||
            hasControlCharacters(input) ||
            /%(?![\da-f]{2})/i.test(input)
        ) {
            throw new InvalidRecord('url', 'Invalid URL whitespace, backslash or percent escape.')
        }
        const parts = /^(?:([^@]*)@)?([a-z0-9.-]+)(?::(\d+))?$/i.exec(authority)
        if (!parts) {
            throw new InvalidRecord('url', 'Invalid URL authority.')
        }
        const [, userinfo, host = '', port] = parts
        if (userinfo !== undefined && !/^[\w.!$&'()*+,;=~:%-]*$/.test(userinfo)) {
            throw new InvalidRecord('url', 'Invalid URL userinfo.')
        }
        if (port !== undefined && (Number(port) < 1 || Number(port) > 65535)) {
            throw new InvalidRecord('url', 'Port must be between 1 and 65535.')
        }
        const scheme = rawScheme.toLowerCase()
        const hostname = dnsName(host, 'url')
        const defaultPort = scheme === 'https' ? '443' : '80'
        const authorityPrefix = userinfo === undefined ? '' : `${userinfo}@`
        const portSuffix = port && port !== defaultPort ? `:${port}` : ''
        const resource = suffix.startsWith('/') ? suffix : `/${suffix}`
        const query = resource.split('#', 1)[0] ?? ''
        const delimiter = query.indexOf('?')
        const parameters = delimiter < 0 ? [] : [...new URLSearchParams(query.slice(delimiter + 1))]
        return {
            kind: 'url' as const,
            hostname,
            value: `${scheme}://${authorityPrefix}${hostname}${portSuffix}${resource}`,
            parameters,
            scheme
        }
    }
    const wildcard = input.startsWith('*.')
    const host = wildcard ? input.slice(2) : input
    if (host !== host.trim()) throw new InvalidRecord('url', 'Invalid whitespace in hostname.')
    const hostname = dnsName(host, 'url')
    const kind: Kind = wildcard ? 'wildcard' : 'hostname'
    return {
        kind,
        hostname,
        value: wildcard ? `*.${hostname}` : hostname,
        parameters: [],
        scheme: null
    }
}

function isTimestamp(value: unknown): boolean {
    if (typeof value !== 'string') return false
    const parts =
        /^(\d{4})-(\d\d)-(\d\d)T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,9})?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/.exec(
            value
        )
    if (!parts) return false
    const year = Number(parts[1])
    const month = Number(parts[2])
    const day = Number(parts[3])
    const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0)
    const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]
    return day >= 1 && day <= (days[month - 1] ?? 0)
}

type Check = (value: unknown) => boolean
const string: Check = (value) => typeof value === 'string'
const integer: Check = Number.isSafeInteger
const boolean: Check = (value) => typeof value === 'boolean'
const strings: Check = (value) => Array.isArray(value) && value.every(string)

function optionalFields(object: JsonObject, path: string, fields: Record<string, Check>) {
    for (const [key, check] of Object.entries(fields)) {
        if (Object.hasOwn(object, key) && !check(object[key])) {
            throw new InvalidRecord(`${path}.${key}`, 'Invalid value type or format.')
        }
    }
}

function checkEvidence(value: unknown) {
    if (!Array.isArray(value)) throw new InvalidRecord('evidence', 'Expected an array.')
    for (const [index, evidence] of value.entries()) {
        const path = `evidence[${index}]`
        if (!isObject(evidence)) throw new InvalidRecord(path, 'Expected an object.')
        if (typeof evidence.source !== 'string' || !evidence.source.trim()) {
            throw new InvalidRecord(`${path}.source`, 'Expected a nonempty provider.')
        }
        if (!isTimestamp(evidence.observed_at)) {
            throw new InvalidRecord(`${path}.observed_at`, 'Expected an RFC3339 timestamp.')
        }
        optionalFields(evidence, path, {
            source_time: isTimestamp,
            valid_from: isTimestamp,
            valid_until: isTimestamp,
            first_seen: isTimestamp,
            last_seen: isTimestamp,
            record_type: string,
            reference: string,
            wildcard: boolean,
            status_code: integer,
            content_type: string,
            method: string
        })
    }
}

function checkProbe(value: unknown) {
    if (!isObject(value)) throw new InvalidRecord('probator', 'Expected a probe object.')
    for (const protocol of ['dns', 'http', 'https']) {
        const path = `probator.${protocol}`
        const result = value[protocol]
        if (!isObject(result)) throw new InvalidRecord(path, 'Expected a protocol result.')
        if (result.state !== 'success' && result.state !== 'error' && result.state !== 'skipped') {
            throw new InvalidRecord(`${path}.state`, 'Expected success, error or skipped.')
        }
        optionalFields(result, path, { error: string, reason: string })
        if (protocol === 'dns') {
            optionalFields(result, path, { addresses: strings })
        } else {
            optionalFields(result, path, {
                status_code: integer,
                final_url: string,
                content_type: string,
                title: string,
                duration_ms: integer,
                tls_verified: boolean
            })
        }
    }
}

export function parseRecord(raw: string) {
    let record: unknown
    try {
        record = JSON.parse(raw)
    } catch {
        throw new InvalidRecord('$', 'Malformed JSON.', 'INVALID_JSON')
    }
    validateJson(record)
    if (!isObject(record)) throw new InvalidRecord('$', 'Expected a JSON object.')
    if (record.schema_version !== 1) {
        throw new InvalidRecord('schema_version', 'Expected schema version 1.')
    }
    if (typeof record.domain !== 'string') throw new InvalidRecord('domain', 'Expected a domain.')
    if (typeof record.url !== 'string' || !record.url.trim()) {
        if (!Object.hasOwn(record, 'url') && Object.hasOwn(record, 'hostname')) {
            throw new InvalidRecord(
                'url',
                'Legacy hostname-only records are unsupported.',
                'LEGACY_FORMAT'
            )
        }
        throw new InvalidRecord('url', 'Expected a nonempty identity.')
    }
    const scope = dnsName(record.domain, 'domain')
    const normalized = identity(record.url)
    if (normalized.hostname !== scope && !normalized.hostname.endsWith(`.${scope}`)) {
        throw new InvalidRecord('url', 'Hostname is outside the declared domain.')
    }
    const root = getDomain(scope, { allowPrivateDomains: true })
    if (!root || root !== getDomain(normalized.hostname, { allowPrivateDomains: true })) {
        throw new InvalidRecord(
            'domain',
            'Declared domain and hostname need the same registrable root.'
        )
    }
    const hasEvidence = Object.hasOwn(record, 'evidence')
    const hasProbe = Object.hasOwn(record, 'probator')
    let producer: Producer = 'unknown'
    if (hasEvidence) {
        checkEvidence(record.evidence)
        producer = normalized.kind === 'url' ? 'urleech' : 'subdominer'
    }
    if (hasProbe) {
        if (normalized.kind === 'url') {
            throw new InvalidRecord('probator', 'Probe snapshots require a hostname or wildcard.')
        }
        checkProbe(record.probator)
        producer = hasEvidence ? 'merged' : 'probator'
    }
    return { ...normalized, root, scope, record, originalValue: record.url, producer }
}
