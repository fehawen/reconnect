import { categories, selections, textFilters } from '@reconnect/shared'
import type { FilterKey, Filters as FilterValues } from '@reconnect/shared'

export type FilterOptions = Partial<Record<FilterKey, string[]>>

const labels: Record<FilterKey, string> = {
    search: 'Search merged data',
    identity: 'URL or hostname contains',
    kind: 'Kind',
    scope: 'Declared scope',
    hostname: 'Concrete hostname',
    wildcardBase: 'Wildcard base',
    producer: 'Producer',
    provider: 'Evidence provider',
    scheme: 'URL scheme',
    hasParameters: 'Has query parameters',
    parameterName: 'Parameter name',
    parameterValue: 'Parameter value',
    parameterMode: 'Parameter value match',
    dnsState: 'DNS state',
    httpState: 'HTTP probe state',
    httpsState: 'HTTPS probe state',
    httpStatus: 'HTTP probe status',
    httpsStatus: 'HTTPS probe status',
    evidenceStatus: 'Historical evidence status',
    probeSource: 'Probe source',
    tls: 'HTTPS TLS verified',
    protocol: 'Probe metadata protocol',
    finalUrl: 'Probe final URL contains',
    title: 'Probe title contains',
    contentType: 'Probe content type contains',
    redirectCount: 'Redirect count',
    redirectMin: 'Minimum redirects',
    redirectMax: 'Maximum redirects',
    createdFrom: 'Created from (UTC)',
    createdTo: 'Created through (UTC)',
    updatedFrom: 'Updated from (UTC)',
    updatedTo: 'Updated through (UTC)',
    lastSeenFrom: 'Last seen from (UTC)',
    lastSeenTo: 'Last seen through (UTC)'
}

const primary: FilterKey[] = [
    'identity',
    'kind',
    'hasParameters',
    'parameterName',
    'httpStatus',
    'httpsStatus'
]
const all = [...Object.keys(categories), ...Object.keys(selections), ...textFilters] as FilterKey[]

export function Filters({
    value,
    options,
    change
}: {
    value: FilterValues
    options: FilterOptions
    change: (filters: FilterValues) => void
}) {
    function set(key: FilterKey, values: string[]) {
        const next = { ...value }
        if (values.length) next[key] = values
        else delete next[key]
        change(next)
    }

    function control(key: FilterKey, expanded = false) {
        const selected = value[key] ?? []
        const category = Object.hasOwn(categories, key)
        const selection = Object.hasOwn(selections, key)
        let choices: readonly string[] =
            options[key] ??
            categories[key as keyof typeof categories] ??
            selections[key as keyof typeof selections] ??
            []
        if (key === 'httpStatus' || key === 'httpsStatus') {
            choices = [...new Set([...choices, '1xx', '2xx', '3xx', '4xx', '5xx', 'unknown'])]
        }
        const label = labels[key]
        if (
            choices.length ||
            selection ||
            (category && ['scope', 'provider', 'producer'].includes(key))
        ) {
            const multiple = category && expanded
            return (
                <label key={key}>
                    {label}
                    <select
                        multiple={multiple}
                        value={multiple ? selected : (selected[0] ?? '')}
                        onChange={(event) =>
                            set(
                                key,
                                Array.from(
                                    event.currentTarget.selectedOptions,
                                    ({ value }) => value
                                ).filter(Boolean)
                            )
                        }
                    >
                        {!multiple && <option value="">Any</option>}
                        {choices.map((choice) => (
                            <option key={choice} value={choice}>
                                {choice}
                            </option>
                        ))}
                    </select>
                </label>
            )
        }

        const isDate = key.endsWith('From') || key.endsWith('To')
        const isParameter = key === 'parameterName' || key === 'parameterValue'
        return (
            <div key={key}>
                <label>
                    {label}
                    <input
                        type={isDate ? 'datetime-local' : 'text'}
                        value={isDate ? (selected[0]?.slice(0, 16) ?? '') : (selected[0] ?? '')}
                        onChange={(event) => {
                            const input = event.currentTarget.value
                            const date = isDate && input ? new Date(`${input}Z`) : null
                            if (date && !Number.isFinite(date.getTime())) return
                            const text = date ? date.toISOString() : input
                            set(key, text ? [text] : [])
                        }}
                    />
                </label>
                {isParameter && (
                    <button type="button" className="quiet" onClick={() => set(key, [''])}>
                        Match empty
                    </button>
                )}
            </div>
        )
    }

    return (
        <section className="filters" aria-label="Inventory filters">
            <div className="filter-grid">{primary.map((key) => control(key))}</div>
            <details>
                <summary>Advanced filters</summary>
                <div className="filter-grid">
                    {all
                        .filter((key) => !primary.includes(key) || Object.hasOwn(categories, key))
                        .map((key) => control(key, true))}
                </div>
            </details>
            {!!Object.keys(value).length && (
                <div className="chips">
                    {Object.entries(value).flatMap(([key, values]) =>
                        values.map((item) => (
                            <button
                                key={JSON.stringify([key, item])}
                                className="chip"
                                title="Remove filter"
                                onClick={() =>
                                    set(
                                        key as FilterKey,
                                        values.filter((current) => current !== item)
                                    )
                                }
                            >
                                {labels[key as FilterKey]} · {item || '(empty)'} ×
                            </button>
                        ))
                    )}
                    <button className="quiet" onClick={() => change({})}>
                        Clear filters
                    </button>
                </div>
            )}
        </section>
    )
}
