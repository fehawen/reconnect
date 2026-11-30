import { Fragment, useEffect, useState } from 'react'
import { isObject } from '@reconnect/shared'
import type { Entry, Json, JsonObject, Page } from '@reconnect/shared'
import { errorMessage, get } from './api'
import type { Observation } from './api'
import { Copy, JsonTree, Time } from './widgets'

function externalLink(entry: Entry) {
    if (entry.kind !== 'url') return null
    const authority = /^https?:\/\/([^/?#]+)/.exec(entry.value)?.[1]
    return authority && !authority.includes('@') ? entry.value : null
}

function ParameterList({ pairs }: { pairs: [string, string][] }) {
    const [limit, setLimit] = useState(30)
    return (
        <>
            <ul className="compact-list">
                {pairs.slice(0, limit).map(([name, value], index) => (
                    <li key={index}>
                        <code>{name || '(empty name)'}</code> = {value || '(empty value)'}
                    </li>
                ))}
            </ul>
            {pairs.length > limit && (
                <button className="quiet" onClick={() => setLimit(limit + 30)}>
                    Show more parameters
                </button>
            )}
        </>
    )
}

function Parameters({ pairs }: { pairs: [string, string][] }) {
    const [open, setOpen] = useState(false)
    if (!pairs.length) return <span className="muted">—</span>
    if (pairs.length <= 2) return <ParameterList pairs={pairs} />

    return (
        <details onToggle={(event) => setOpen(event.currentTarget.open)}>
            <summary>{pairs.length} parameters</summary>
            {open && <ParameterList pairs={pairs} />}
        </details>
    )
}

function Sources({ sources }: { sources: Entry['sources'] }) {
    return (
        <ul className="compact-list source-list">
            {sources.map(({ provider, tool, methods }) => (
                <li key={JSON.stringify([provider, tool])}>
                    {provider && <div>{provider}</div>}
                    {tool && <small>{tool}</small>}
                    {methods.length > 0 && (
                        <div className="source-methods">
                            {methods.map((method) => (
                                <code className="chip" data-method={method} key={method}>
                                    {method}
                                </code>
                            ))}
                        </div>
                    )}
                </li>
            ))}
        </ul>
    )
}

function Probe({ entry, protocol }: { entry: Entry; protocol: 'dns' | 'http' | 'https' }) {
    const snapshot = entry.probe?.[protocol]
    if (!isObject(snapshot)) return <span className="muted">—</span>
    const title = typeof snapshot.title === 'string' ? snapshot.title : undefined
    const finalUrl = typeof snapshot.final_url === 'string' ? snapshot.final_url : undefined
    return (
        <div className="probe">
            <strong>{String(snapshot.state)}</strong>
            {typeof snapshot.status_code === 'number' && (
                <span className="status">{snapshot.status_code}</span>
            )}
            {entry.probeSource === 'inherited' && <small>Host probe</small>}
            {Array.isArray(snapshot.addresses) && (
                <small>{snapshot.addresses.slice(0, 3).join(', ')}</small>
            )}
            {protocol !== 'dns' && (
                <details>
                    <summary>Probe details</summary>
                    {finalUrl && <div>{finalUrl}</div>}
                    {title && <div>{title}</div>}
                    {typeof snapshot.content_type === 'string' && (
                        <div>{snapshot.content_type}</div>
                    )}
                    {typeof snapshot.duration_ms === 'number' && (
                        <div>{snapshot.duration_ms} ms</div>
                    )}
                    {protocol === 'https' && (
                        <div>
                            TLS{' '}
                            {snapshot.tls_verified === true
                                ? 'verified'
                                : snapshot.tls_verified === false
                                  ? 'unverified'
                                  : 'unknown'}
                        </div>
                    )}
                    <div title="Upstream v1 snapshots do not supply redirect counts">
                        Redirects —
                    </div>
                    {entry.probeImportedAt && <Time value={entry.probeImportedAt} />}
                </details>
            )}
        </div>
    )
}

interface Detail extends Entry {
    merged: JsonObject
    originalValue: string
    conflicts: { observationId: number; paths: string[][] }[]
}

function valueAt(record: Json, path: string[]): Json | undefined {
    let value: Json | undefined = record
    for (const key of path) {
        if (!isObject(value) || !Object.hasOwn(value, key)) return undefined
        value = value[key]
    }
    return value
}

interface OriginalObservation {
    raw: string
    conflicts: string[][]
}

function ConflictValues({
    path,
    original,
    merged
}: {
    path: string[]
    original: Json
    merged: JsonObject
}) {
    const chosen = valueAt(merged, path)
    const rejected = valueAt(original, path)
    return (
        <details>
            <summary>{path.map((key) => JSON.stringify(key)).join(' → ')}</summary>
            {chosen !== undefined && <JsonTree label="Projected value" value={chosen} />}
            {rejected !== undefined && (
                <JsonTree label="Value in this observation" value={rejected} />
            )}
        </details>
    )
}

function ObservationRow({
    entryId,
    item,
    merged
}: {
    entryId: number
    item: Observation
    merged: JsonObject
}) {
    const [raw, setRaw] = useState<OriginalObservation & { parsed: Json }>()
    const [error, setError] = useState('')
    const [open, setOpen] = useState(false)

    async function load() {
        setError('')
        try {
            const result = await get<OriginalObservation>(
                `/entries/${entryId}/observations/${item.id}`
            )
            setRaw({ ...result, parsed: JSON.parse(result.raw) })
        } catch (error) {
            setError(errorMessage(error))
        }
    }

    return (
        <details
            onToggle={(event) => {
                const expanded = event.currentTarget.open
                setOpen(expanded)
                if (expanded && !raw) void load()
            }}
        >
            <summary>
                {item.producer} · batch {item.batchId}, line {item.line} ·{' '}
                <Time value={item.importedAt} />
                {item.conflictCount ? ` · ${item.conflictCount} conflicts` : ''}
            </summary>
            {error && <p role="alert">{error}</p>}
            {open && raw && (
                <>
                    <Copy value={raw.raw} label="Copy original JSON" />
                    {!!raw.conflicts.length && (
                        <details>
                            <summary>Conflicting values · {raw.conflicts.length}</summary>
                            <p>The projection retains the first incompatible value.</p>
                            {raw.conflicts.slice(0, 100).map((path) => (
                                <ConflictValues
                                    key={JSON.stringify(path)}
                                    path={path}
                                    original={raw.parsed}
                                    merged={merged}
                                />
                            ))}
                            {raw.conflicts.length > 100 && (
                                <p>
                                    Showing 100 conflicts. The original and merged JSON include the
                                    full values.
                                </p>
                            )}
                        </details>
                    )}
                    <JsonTree label="Original observation" value={raw.parsed} />
                </>
            )}
        </details>
    )
}

function EntryDetail({ id, linked = false }: { id: number; linked?: boolean }) {
    const [detail, setDetail] = useState<Detail>()
    const [history, setHistory] = useState<Page<Observation>>()
    const [historyPage, setHistoryPage] = useState(1)
    const [showHost, setShowHost] = useState(false)
    const [error, setError] = useState('')
    useEffect(() => {
        const abort = new AbortController()
        void get<Detail>(`/entries/${id}`, abort.signal).then(setDetail, (error) => {
            if (!abort.signal.aborted) setError(errorMessage(error))
        })
        return () => abort.abort()
    }, [id])
    useEffect(() => {
        const abort = new AbortController()
        void get<Page<Observation>>(
            `/entries/${id}/observations?page=${historyPage}`,
            abort.signal
        ).then(setHistory, (error) => {
            if (!abort.signal.aborted) setError(errorMessage(error))
        })
        return () => abort.abort()
    }, [id, historyPage])

    if (error) return <p role="alert">{error}</p>
    if (!detail) return <p role="status">Loading details…</p>
    return (
        <section
            className="entry-details"
            aria-label={linked ? 'Related hostname details' : 'Entry details'}
        >
            <dl className="metadata">
                <div>
                    <dt>Declared scope</dt>
                    <dd>{detail.scope}</dd>
                </div>
                <div>
                    <dt>First imported</dt>
                    <dd>
                        <Time value={detail.createdAt} />
                    </dd>
                </div>
                <div>
                    <dt>Last changed</dt>
                    <dd>
                        <Time value={detail.updatedAt} />
                    </dd>
                </div>
                <div>
                    <dt>Last imported</dt>
                    <dd>
                        <Time value={detail.lastSeenAt} />
                    </dd>
                </div>
                <div>
                    <dt>Providers</dt>
                    <dd>{detail.providers.join(', ') || '—'}</dd>
                </div>
                <div>
                    <dt>Producers</dt>
                    <dd>{detail.producers.join(', ')}</dd>
                </div>
                {detail.originalValue !== detail.value && (
                    <div>
                        <dt>First recorded spelling</dt>
                        <dd>{detail.originalValue}</dd>
                    </div>
                )}
            </dl>
            {detail.probe && (
                <>
                    <p>
                        {detail.probeSource === 'inherited' ? 'Host probe' : 'Direct probe'} ·
                        imported {detail.probeImportedAt && <Time value={detail.probeImportedAt} />}
                        . Import order determines the current snapshot.
                    </p>
                    <JsonTree label="Probe snapshot" value={detail.probe} />
                </>
            )}
            {!linked && detail.hostEntryId !== null && (
                <>
                    <button
                        className="quiet"
                        aria-expanded={showHost}
                        onClick={() => setShowHost(!showHost)}
                    >
                        {showHost ? 'Hide' : 'Show'} related hostname
                    </button>
                    {showHost && (
                        <EntryDetail key={detail.hostEntryId} id={detail.hostEntryId} linked />
                    )}
                </>
            )}
            <Copy value={JSON.stringify(detail.merged)} label="Copy merged JSON" />
            <JsonTree value={detail.merged} label="Merged record" />
            {detail.merged.evidence !== undefined && (
                <JsonTree value={detail.merged.evidence} label="Discovery evidence" />
            )}
            {!!detail.conflicts.length && (
                <details>
                    <summary>Recent projection conflicts</summary>
                    <p>
                        The projection keeps the first incompatible value. Open the corresponding
                        original observation to inspect a later value.
                    </p>
                    <ul>
                        {detail.conflicts.map(({ observationId, paths }) => (
                            <li key={observationId}>
                                Observation {observationId}:{' '}
                                {paths.map((path) => JSON.stringify(path)).join(', ')}
                            </li>
                        ))}
                    </ul>
                </details>
            )}
            <details>
                <summary>Observations · {history?.total ?? '…'}</summary>
                {history?.items.map((item) => (
                    <ObservationRow key={item.id} entryId={id} item={item} merged={detail.merged} />
                ))}
                <button disabled={historyPage <= 1} onClick={() => setHistoryPage(historyPage - 1)}>
                    Previous observations
                </button>
                <button
                    disabled={!history || historyPage * history.pageSize >= history.total}
                    onClick={() => setHistoryPage(historyPage + 1)}
                >
                    Next observations
                </button>
            </details>
        </section>
    )
}

export function Inventory({ entries }: { entries: Entry[] }) {
    const [expanded, setExpanded] = useState<number | null>(null)
    return (
        <div className="table-scroll">
            <table>
                <thead>
                    <tr>
                        {[
                            'URL / hostname',
                            'Query parameters',
                            'DNS',
                            'HTTP',
                            'HTTPS',
                            'Sources',
                            'Updated (UTC)',
                            'Details'
                        ].map((title) => (
                            <th key={title} scope="col">
                                {title}
                            </th>
                        ))}
                    </tr>
                </thead>
                <tbody>
                    {entries.map((entry) => {
                        const href = externalLink(entry)
                        const open = expanded === entry.id
                        return (
                            <Fragment key={entry.id}>
                                <tr>
                                    <th scope="row">
                                        {href ? (
                                            <a
                                                href={href}
                                                target="_blank"
                                                rel="noopener noreferrer"
                                            >
                                                {entry.value}
                                            </a>
                                        ) : (
                                            <span>{entry.value}</span>
                                        )}
                                        <small>
                                            {entry.kind} · {entry.scope}
                                        </small>
                                        <Copy value={entry.value} />
                                    </th>
                                    <td>
                                        <Parameters pairs={entry.parameters} />
                                    </td>
                                    <td>
                                        <Probe entry={entry} protocol="dns" />
                                    </td>
                                    <td>
                                        <Probe entry={entry} protocol="http" />
                                    </td>
                                    <td>
                                        <Probe entry={entry} protocol="https" />
                                    </td>
                                    <td>
                                        <Sources sources={entry.sources} />
                                    </td>
                                    <td>
                                        <Time value={entry.updatedAt} />
                                        <small>
                                            Created <Time value={entry.createdAt} />
                                        </small>
                                    </td>
                                    <td>
                                        <button
                                            aria-expanded={open}
                                            onClick={() => setExpanded(open ? null : entry.id)}
                                        >
                                            {open ? 'Hide' : 'Inspect'}
                                        </button>
                                    </td>
                                </tr>
                                {open && (
                                    <tr>
                                        <td colSpan={8}>
                                            <EntryDetail key={entry.id} id={entry.id} />
                                        </td>
                                    </tr>
                                )}
                            </Fragment>
                        )
                    })}
                </tbody>
            </table>
        </div>
    )
}
