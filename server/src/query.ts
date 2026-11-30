import type { DatabaseSync } from 'node:sqlite'
import { categories, isObject, selections, sortKeys, textFilters } from '@reconnect/shared'
import type { Entry, FilterKey, Filters, JsonObject, Sort } from '@reconnect/shared'
import { inTransaction, prepareRows } from './database/connection.js'
import { Problem } from './problems.js'

export function parseFilters(input: unknown, query = false): Filters {
    if (!isObject(input)) throw new Problem(400, 'INVALID_FILTER', 'Expected filters.')
    const filters: Filters = {}
    const invalid = (key: string) => new Problem(400, 'INVALID_FILTER', `Invalid filter: ${key}.`)
    for (const [key, value] of Object.entries(input)) {
        const categorical = Object.hasOwn(categories, key)
        const selection = Object.hasOwn(selections, key)
        if (!categorical && !selection && !textFilters.some((field) => field === key)) {
            throw new Problem(400, 'INVALID_FILTER', 'Unknown filter.')
        }
        const values = query && typeof value === 'string' ? [value] : value
        if (
            !Array.isArray(values) ||
            values.length < 1 ||
            values.length > (categorical ? 100 : 1) ||
            !values.every(
                (item): item is string =>
                    typeof item === 'string' && item.length <= 2048 && !item.includes('\0')
            )
        ) {
            throw invalid(key)
        }
        const allowed: readonly string[] = categorical
            ? categories[key as keyof typeof categories]
            : selection
              ? selections[key as keyof typeof selections]
              : []
        for (const item of values) {
            if (allowed.length && !allowed.includes(item)) throw invalid(key)
            if (
                (key === 'httpStatus' || key === 'httpsStatus') &&
                !/^(?:[1-5]xx|[1-5]\d\d|unknown)$/.test(item)
            )
                throw invalid(key)
            if (key === 'evidenceStatus' && !/^[1-5]\d\d$/.test(item)) throw invalid(key)
            if (key.startsWith('redirect') && key !== 'redirectCount' && !/^\d{1,7}$/.test(item))
                throw invalid(key)
            if (
                (key.endsWith('From') || key.endsWith('To')) &&
                (!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(item) ||
                    !Number.isFinite(Date.parse(item)) ||
                    new Date(item).toISOString() !== item)
            )
                throw invalid(key)
        }
        filters[key as FilterKey] = values
    }
    return filters
}

const sqlSort: Record<Sort['key'], string> = {
    identity: 'e.normalized_value',
    kind: 'e.kind',
    scope: 'e.scope_domain',
    createdAt: 'e.created_at',
    updatedAt: 'e.updated_at',
    lastSeenAt: 'e.last_seen_at',
    httpStatus: "json_extract(probe.merged_data_json, '$.probator.http.status_code')",
    httpsStatus: "json_extract(probe.merged_data_json, '$.probator.https.status_code')"
}

export function parseSort(key: unknown = 'updatedAt', direction: unknown = 'desc'): Sort {
    if (
        typeof key !== 'string' ||
        !sortKeys.some((item) => item === key) ||
        (direction !== 'asc' && direction !== 'desc')
    ) {
        throw new Problem(400, 'INVALID_SORT', 'Invalid sort.')
    }
    return { key: key as Sort['key'], direction }
}

const joins = `
  FROM entries e
  LEFT JOIN entries host ON e.kind = 'url' AND host.target_id = e.target_id
    AND host.scope_domain = e.scope_domain AND host.kind = 'hostname'
    AND host.normalized_value = e.hostname
  LEFT JOIN entries probe ON probe.id = CASE
    WHEN e.probe_observation_id IS NOT NULL THEN e.id
    WHEN host.probe_observation_id IS NOT NULL THEN host.id
  END
`

export function inventoryQuery(targetId: number, filters: Filters, sort: Sort) {
    const conditions = ['e.target_id = ?']
    const params: (string | number)[] = [targetId]
    const first = (key: FilterKey) => filters[key]?.[0]
    const equalAny = (
        values: string[] | undefined,
        expression: string,
        prefix = '',
        suffix = ''
    ) => {
        if (!values?.length) return
        conditions.push(`${prefix}${expression} IN (${values.map(() => '?').join(',')})${suffix}`)
        params.push(...values)
    }
    const match = (expression: string, value: string | number | undefined, operator = '=') => {
        if (value === undefined) return
        conditions.push(`${expression} ${operator} ?`)
        params.push(value)
    }
    function contains(expression: string, value: string | undefined) {
        if (value === undefined) return
        conditions.push(`instr(lower(${expression}), lower(?)) > 0`)
        params.push(value)
    }

    contains('e.normalized_value || char(10) || e.merged_data_json', first('search'))
    contains('e.normalized_value', first('identity'))
    equalAny(filters.kind, 'e.kind')
    equalAny(filters.scope, 'e.scope_domain')
    equalAny(filters.hostname, 'e.hostname', "e.kind != 'wildcard' AND ")
    equalAny(filters.wildcardBase, 'e.hostname', "e.kind = 'wildcard' AND ")
    equalAny(filters.scheme, 'e.scheme')
    equalAny(
        filters.provider,
        's.provider',
        'EXISTS (SELECT 1 FROM entry_sources s WHERE s.entry_id = e.id AND ',
        ')'
    )
    equalAny(
        filters.producer,
        'o.producer',
        'EXISTS (SELECT 1 FROM observations o WHERE o.entry_id = e.id AND ',
        ')'
    )
    equalAny(
        filters.evidenceStatus,
        "CAST(json_extract(ev.value, '$.status_code') AS TEXT)",
        "EXISTS (SELECT 1 FROM json_each(e.merged_data_json, '$.evidence') ev WHERE ",
        ')'
    )
    const hasParameters = first('hasParameters')
    if (hasParameters) match('e.has_query_params', Number(hasParameters === 'yes'))
    const name = first('parameterName')
    const value = first('parameterValue')
    if (name !== undefined || value !== undefined) {
        const pair = ['p.entry_id = e.id']
        if (name !== undefined) {
            pair.push('p.name = ?')
            params.push(name)
        }
        if (value !== undefined) {
            pair.push(
                first('parameterMode') === 'contains' ? 'instr(p.value, ?) > 0' : 'p.value = ?'
            )
            params.push(value)
        }
        conditions.push(`EXISTS (SELECT 1 FROM entry_query_params p WHERE ${pair.join(' AND ')})`)
    }

    const provenance = first('probeSource')
    if (provenance === 'none') conditions.push('probe.id IS NULL')
    if (provenance === 'direct') conditions.push('probe.id = e.id')
    if (provenance === 'inherited') conditions.push('probe.id = host.id')
    for (const protocol of ['dns', 'http', 'https'] as const) {
        const snapshot = (field: string) =>
            `json_extract(probe.merged_data_json, '$.probator.${protocol}.${field}')`
        equalAny(filters[`${protocol}State`], `coalesce(${snapshot('state')}, 'unobserved')`)
        if (protocol === 'dns') continue
        const status = snapshot('status_code')
        const choices = filters[`${protocol}Status`]
        if (choices?.length) {
            const predicates = choices.map((choice) => {
                if (choice === 'unknown') return `${status} IS NULL`
                if (choice.endsWith('xx')) {
                    params.push(Number(choice[0]) * 100)
                    return `CAST(${status} / 100 AS INTEGER) * 100 = ?`
                }
                params.push(Number(choice))
                return `${status} = ?`
            })
            conditions.push(`(${predicates.join(' OR ')})`)
        }
    }

    const tls = first('tls')
    const tlsValue = "json_extract(probe.merged_data_json, '$.probator.https.tls_verified')"
    if (tls === 'unknown') conditions.push(`${tlsValue} IS NULL`)
    if (tls === 'true' || tls === 'false') match(tlsValue, Number(tls === 'true'))

    const protocol = first('protocol') === 'http' ? 'http' : 'https'
    const field = (key: string) =>
        `json_extract(probe.merged_data_json, '$.probator.${protocol}.${key}')`
    contains(field('final_url'), first('finalUrl'))
    contains(field('title'), first('title'))
    contains(field('content_type'), first('contentType'))
    // The current source schema provides no redirect count.
    if (first('redirectMin') !== undefined || first('redirectMax') !== undefined)
        conditions.push('0')
    for (const [key, column] of [
        ['created', 'created_at'],
        ['updated', 'updated_at'],
        ['lastSeen', 'last_seen_at']
    ] as const) {
        match(`e.${column}`, first(`${key}From`), '>=')
        match(`e.${column}`, first(`${key}To`), '<=')
    }

    const where = `${joins} WHERE ${conditions.join(' AND ')}`
    const direction = sort.direction === 'asc' ? 'ASC' : 'DESC'
    const column = sqlSort[sort.key]
    return { where, params, order: `ORDER BY ${column} ${direction} NULLS LAST, e.id ${direction}` }
}

const summary = `
  e.id, e.kind, e.normalized_value AS value, e.scope_domain AS scope, e.hostname,
  e.created_at AS createdAt, e.updated_at AS updatedAt, e.last_seen_at AS lastSeenAt,
  host.id AS hostEntryId,
  CASE WHEN probe.id IS NULL THEN 'none' WHEN probe.id = e.id THEN 'direct' ELSE 'inherited' END AS probeSource,
  json_extract(probe.merged_data_json, '$.probator') AS probeJson,
  (SELECT imported_at FROM observations WHERE id = probe.probe_observation_id) AS probeImportedAt,
  (
    SELECT json_group_array(json_object(
      'provider', provider, 'tool', tool, 'methods', json(methods)
    ) ORDER BY provider, tool)
    FROM (
      SELECT
        evidence.value ->> '$.source' AS provider,
        CASE WHEN evidence.value ->> '$.source' = 'mitmproxy' THEN NULL
          ELSE observation.producer END AS tool,
        json_group_array(DISTINCT evidence.value ->> '$.method' ORDER BY evidence.value ->> '$.method')
          FILTER (WHERE json_type(evidence.value, '$.method') = 'text'
            AND trim(evidence.value ->> '$.method') != '') AS methods
      FROM observations AS observation
      LEFT JOIN json_each(observation.raw, '$.evidence') AS evidence
      WHERE observation.entry_id = e.id
      GROUP BY provider, tool
    )
  ) AS sourcesJson,
  (SELECT json_group_array(provider ORDER BY provider) FROM entry_sources WHERE entry_id = e.id) AS providersJson,
  (SELECT json_group_array(DISTINCT producer) FROM observations WHERE entry_id = e.id) AS producersJson,
  (SELECT json_group_array(json_array(name, value) ORDER BY ordinal) FROM entry_query_params WHERE entry_id = e.id) AS parametersJson
`

type SummaryRow = Omit<Entry, 'probe' | 'providers' | 'producers' | 'parameters' | 'sources'> & {
    probeJson: string | null
    sourcesJson: string
    providersJson: string
    producersJson: string
    parametersJson: string
}

function decode(row: SummaryRow): Entry {
    const { probeJson, sourcesJson, providersJson, producersJson, parametersJson, ...entry } = row
    return {
        ...entry,
        probe: probeJson === null ? null : JSON.parse(probeJson),
        sources: JSON.parse(sourcesJson),
        providers: JSON.parse(providersJson),
        producers: JSON.parse(producersJson),
        parameters: JSON.parse(parametersJson)
    }
}

export function revision(db: DatabaseSync) {
    return (
        prepareRows<{ revision: number }>(
            db,
            'SELECT coalesce(max(id), 0) AS revision FROM ingestion_batches'
        ).get()?.revision ?? 0
    )
}

export function listEntries(
    db: DatabaseSync,
    query: ReturnType<typeof inventoryQuery>,
    page: number,
    pageSize: number
) {
    const { where, params, order } = query
    return inTransaction(db, () => {
        const total =
            prepareRows<{ total: number }>(db, `SELECT count(*) AS total ${where}`).get(...params)
                ?.total ?? 0
        const rows = prepareRows<SummaryRow>(
            db,
            `SELECT ${summary} ${where} ${order} LIMIT ? OFFSET ?`
        ).all(...params, pageSize, (page - 1) * pageSize)
        return { items: rows.map(decode), total, page, pageSize, revision: revision(db) }
    })
}

export function entryDetail(db: DatabaseSync, id: number) {
    const row = prepareRows<SummaryRow & { mergedJson: string; originalValue: string }>(
        db,
        `SELECT ${summary}, e.merged_data_json AS mergedJson, e.original_value AS originalValue ${joins} WHERE e.id = ?`
    ).get(id)
    if (!row) throw new Problem(404, 'NOT_FOUND', 'Entry not found.')
    const { mergedJson, ...metadata } = row
    const merged: JsonObject = JSON.parse(mergedJson)
    const conflicts = prepareRows<{ observationId: number; paths: string }>(
        db,
        `
    SELECT id AS observationId, conflicts AS paths FROM observations
    WHERE entry_id = ? AND conflicts != '[]' ORDER BY id DESC LIMIT 100
  `
    )
        .all(id)
        .map((item) => ({ observationId: item.observationId, paths: JSON.parse(item.paths) }))
    return { ...decode(metadata), merged, conflicts }
}

export function matchedRecords(db: DatabaseSync, query: ReturnType<typeof inventoryQuery>) {
    return prepareRows<{ record: string }>(
        db,
        `SELECT e.merged_data_json AS record ${query.where} ${query.order}`
    ).iterate(...query.params)
}
