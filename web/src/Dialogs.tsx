import { useEffect, useRef, useState } from 'react'
import type {
    ExportRedaction as RedactionRules,
    DatabaseConfig,
    Filters,
    Page,
    Segment,
    Sort,
    Target
} from '@reconnect/shared'
import { entryParams, errorMessage, get, post, postResponse } from './api'
import type { FieldResult, ImportReport } from './api'
import { JsonTree, Modal, Time } from './widgets'
import { ExportRedaction } from './ExportRedaction'

export type Theme = 'system' | 'light' | 'dark'

export function ImportDialog({
    close,
    imported,
    busyChanged
}: {
    close: () => void
    imported: () => void
    busyChanged: (busy: boolean) => void
}) {
    const [file, setFile] = useState<File>()
    const [busy, setBusy] = useState(false)
    const [error, setError] = useState('')
    const [report, setReport] = useState<ImportReport>()
    const [history, setHistory] = useState<Page<ImportReport>>()
    const [historyPage, setHistoryPage] = useState(1)
    const [showHistory, setShowHistory] = useState(false)
    useEffect(() => {
        if (!showHistory) return
        const abort = new AbortController()
        void get<Page<ImportReport>>(`/imports?page=${historyPage}`, abort.signal).then(
            setHistory,
            (error) => {
                if (!abort.signal.aborted) setError(errorMessage(error))
            }
        )
        return () => abort.abort()
    }, [showHistory, report, historyPage])

    async function upload() {
        if (!file) return
        setBusy(true)
        busyChanged(true)
        setError('')
        setReport(undefined)
        try {
            const form = new FormData()
            form.set('file', file)
            setReport(await post<ImportReport>('/import', form))
            imported()
        } catch (error) {
            setError(errorMessage(error))
        } finally {
            setBusy(false)
            busyChanged(false)
        }
    }

    return (
        <Modal title="Import inventory" close={close} busy={busy}>
            <form
                onSubmit={(event) => {
                    event.preventDefault()
                    void upload()
                }}
            >
                <label>
                    Local JSONL file
                    <input
                        type="file"
                        accept=".jsonl,.ndjson,application/x-ndjson"
                        disabled={busy}
                        onChange={(event) => setFile(event.currentTarget.files?.[0])}
                    />
                </label>
                {file && (
                    <p className="muted">
                        {file.name} · {file.size.toLocaleString()} bytes
                    </p>
                )}
                <button className="primary" disabled={!file || busy}>
                    {busy ? 'Importing…' : 'Import'}
                </button>
            </form>
            {busy && (
                <p role="status">
                    Reconnect is processing the import. Other database operations may wait.
                </p>
            )}
            {error && <p role="alert">{error}</p>}
            {report && (
                <section aria-label="Import results" aria-live="polite">
                    <h3>{report.filename}</h3>
                    <p>
                        {report.processed} processed · {report.inserted} new · {report.enriched}{' '}
                        enriched · {report.unchanged} unchanged · {report.rejected} rejected
                    </p>
                    <ul>
                        {Object.entries(report.targets).map(([root, counts]) => (
                            <li key={root}>
                                {root} · {counts.accepted} accepted
                            </li>
                        ))}
                    </ul>
                    {!!report.errors?.length && (
                        <details>
                            <summary>Line errors</summary>
                            <ul>
                                {report.errors.map((item) => (
                                    <li key={item.line}>
                                        Line {item.line} · {item.path} · {item.message}
                                    </li>
                                ))}
                            </ul>
                        </details>
                    )}
                </section>
            )}
            <button
                className="quiet"
                aria-expanded={showHistory}
                onClick={() => setShowHistory(!showHistory)}
                disabled={busy}
            >
                {showHistory ? 'Hide import history' : 'Import history'}
            </button>
            {showHistory && (
                <section aria-label="Import history">
                    {history?.items.map((item) => (
                        <p key={item.id}>
                            <button
                                className="quiet"
                                onClick={() =>
                                    void get<ImportReport>(`/imports/${item.id}`).then(
                                        setReport,
                                        (error) => setError(errorMessage(error))
                                    )
                                }
                            >
                                {item.filename}
                            </button>{' '}
                            · <Time value={item.importedAt} /> · {item.accepted} accepted
                        </p>
                    ))}
                    {history && !history.total && <p>No imports yet.</p>}
                    {!!history?.total && (
                        <>
                            <button
                                disabled={historyPage <= 1}
                                onClick={() => setHistoryPage(historyPage - 1)}
                            >
                                Previous imports
                            </button>
                            <button
                                disabled={historyPage * history.pageSize >= history.total}
                                onClick={() => setHistoryPage(historyPage + 1)}
                            >
                                Next imports
                            </button>
                        </>
                    )}
                </section>
            )}
        </Modal>
    )
}

function fieldLabel(path: Segment[]) {
    return path
        .map((segment, index) => {
            if ('each' in segment) return '[]'
            if (/^[a-z][a-z0-9_]*$/i.test(segment.key)) return (index ? '.' : '') + segment.key
            return `[${JSON.stringify(segment.key)}]`
        })
        .join('')
}

const DOWNLOAD_LIMIT = 128 * 1024 * 1024
const MAX_FIELDS = 512

export function ExportDialog({
    target,
    filters,
    sort,
    close
}: {
    target: Target
    filters: Filters
    sort: Sort
    close: () => void
}) {
    const [fields, setFields] = useState<FieldResult>()
    const [fallback, setFallback] = useState<Pick<FieldResult, 'total' | 'revision'>>()
    const [fieldError, setFieldError] = useState('')
    const [selected, setSelected] = useState<Set<string>>(
        new Set(['schema_version', 'domain', 'url'].map((key) => JSON.stringify([{ key }])))
    )
    const [mode, setMode] = useState<'all' | 'selected'>('all')
    const [search, setSearch] = useState('')
    const [error, setError] = useState('')
    const [busy, setBusy] = useState(false)
    const [refresh, setRefresh] = useState(0)
    const [redaction, setRedaction] = useState<RedactionRules>({})
    const [preview, setPreview] = useState<{ key: string; value: FieldResult['preview'] }>()
    const hasRedaction = Object.values(redaction).some((rules) => rules.length > 0)
    const missingHeaderName = [
        ...(redaction.requestHeaders ?? []),
        ...(redaction.responseHeaders ?? [])
    ].some(({ name }) => name === '')
    const download = useRef<AbortController>(null)
    const path = `/targets/${target.id}`
    useEffect(() => {
        const abort = new AbortController()
        void post<FieldResult>(
            `${path}/fields`,
            { filters, sort: sort.key, direction: sort.direction },
            abort.signal
        ).then(
            (result) => {
                if (!abort.signal.aborted) setFields(result)
            },
            async (error) => {
                if (abort.signal.aborted) return
                setFieldError(errorMessage(error))
                try {
                    const query = entryParams(filters, sort, 1, 25)
                    const list = await get<Pick<FieldResult, 'total' | 'revision'>>(
                        `${path}/entries?${query}`,
                        abort.signal
                    )
                    if (!abort.signal.aborted) setFallback(list)
                } catch (error) {
                    if (!abort.signal.aborted) setError(errorMessage(error))
                }
            }
        )
        return () => abort.abort()
    }, [path, filters, sort, refresh])
    useEffect(() => () => download.current?.abort(), [])
    const summary = fields ?? fallback
    const snapshot = mode === 'all' ? summary : fields
    const choices = fields?.fields ?? []
    const visible = choices.filter(({ path }) =>
        fieldLabel(path).toLowerCase().includes(search.toLowerCase())
    )
    const selectedPaths = choices
        .filter(({ path }) => selected.has(JSON.stringify(path)))
        .map(({ path }) => path)

    const previewKey = JSON.stringify([mode, mode === 'selected' ? selectedPaths : [], redaction])

    async function previewRecord() {
        if (!fields || missingHeaderName || (mode === 'selected' && !selectedPaths.length)) return
        setError('')
        try {
            const result = await post<FieldResult>(`${path}/fields`, {
                filters,
                sort: sort.key,
                direction: sort.direction,
                paths: mode === 'selected' ? selectedPaths : undefined,
                redaction
            })
            if (result.revision !== fields.revision)
                throw new Error('Inventory changed. Refresh the field list.')
            setPreview({ key: previewKey, value: result.preview })
        } catch (error) {
            setError(errorMessage(error))
        }
    }

    async function save() {
        if (!snapshot || missingHeaderName) return
        const abort = new AbortController()
        download.current = abort
        setBusy(true)
        setError('')
        try {
            const response = await postResponse(
                `${path}/export`,
                {
                    filters,
                    sort: sort.key,
                    direction: sort.direction,
                    mode,
                    paths: selectedPaths,
                    expectedRevision: snapshot.revision,
                    redaction
                },
                abort.signal
            )
            const reader = response.body?.getReader()
            if (!reader) throw new Error('The download stream is unavailable.')
            const chunks: ArrayBuffer[] = []
            let bytes = 0
            try {
                for (let chunk = await reader.read(); !chunk.done; chunk = await reader.read()) {
                    bytes += chunk.value.byteLength
                    if (bytes > DOWNLOAD_LIMIT)
                        throw new Error('Download exceeds 128 MiB. Narrow the filters.')
                    chunks.push(new Uint8Array(chunk.value).buffer)
                }
            } finally {
                await reader.cancel().catch(() => undefined)
                reader.releaseLock()
            }
            const href = URL.createObjectURL(new Blob(chunks, { type: 'application/x-ndjson' }))
            const anchor = document.createElement('a')
            anchor.href = href
            anchor.download =
                /filename="([^"]+)"/.exec(response.headers.get('content-disposition') ?? '')?.[1] ??
                'reconnect.jsonl'
            anchor.click()
            setTimeout(() => URL.revokeObjectURL(href), 30_000)
        } catch (error) {
            if (!abort.signal.aborted) setError(errorMessage(error))
        } finally {
            download.current = null
            setBusy(false)
        }
    }

    return (
        <Modal title="Export inventory" close={close} busy={busy}>
            <p>
                {target.rootDomain} ·{' '}
                {summary
                    ? `${summary.total.toLocaleString()} matching entries`
                    : 'Discovering fields…'}
            </p>
            {!!Object.keys(filters).length && (
                <JsonTree label="Active filters" value={JSON.parse(JSON.stringify(filters))} />
            )}
            <label>
                Export format
                <select
                    disabled={busy}
                    value={mode}
                    onChange={(event) => {
                        setMode(event.currentTarget.value === 'all' ? 'all' : 'selected')
                        setPreview(undefined)
                    }}
                >
                    <option value="all">All fields</option>
                    <option value="selected">Selected fields</option>
                </select>
            </label>
            <ExportRedaction rules={redaction} change={setRedaction} busy={busy} />
            {missingHeaderName && <p>Enter a name for each header rule.</p>}
            {mode === 'selected' && (
                <>
                    <p className="muted">
                        Partial records can be incompatible with Reconnoisseur, especially when
                        identity fields or required evidence and probe fields are omitted.
                    </p>
                    <label>
                        Find a field
                        <input
                            value={search}
                            onChange={(event) => setSearch(event.currentTarget.value)}
                        />
                    </label>
                    <div className="actions">
                        <button
                            disabled={busy || choices.length > MAX_FIELDS}
                            onClick={() => {
                                setSelected(
                                    new Set(choices.map(({ path }) => JSON.stringify(path)))
                                )
                                setPreview(undefined)
                            }}
                        >
                            Select all
                        </button>
                        <button
                            disabled={busy}
                            onClick={() => {
                                setSelected(new Set())
                                setPreview(undefined)
                            }}
                        >
                            Clear selection
                        </button>
                        <button
                            disabled={busy || missingHeaderName || !selectedPaths.length}
                            onClick={() => void previewRecord()}
                        >
                            Preview selected record
                        </button>
                    </div>
                    <div className="field-list">
                        {visible.slice(0, 512).map(({ path, count, types }) => {
                            const key = JSON.stringify(path)
                            return (
                                <label key={key} className="checkbox">
                                    <input
                                        type="checkbox"
                                        checked={selected.has(key)}
                                        disabled={
                                            busy ||
                                            (!selected.has(key) && selected.size >= MAX_FIELDS)
                                        }
                                        onChange={(event) => {
                                            const next = new Set(selected)
                                            if (event.currentTarget.checked) next.add(key)
                                            else next.delete(key)
                                            setSelected(next)
                                            setPreview(undefined)
                                        }}
                                    />
                                    <code>{fieldLabel(path)}</code>
                                    <small>
                                        {types.join(', ')} · {count}
                                    </small>
                                </label>
                            )
                        })}
                    </div>
                    {visible.length > 512 && (
                        <p>Showing 512 fields. Search to find additional fields.</p>
                    )}
                    {fields?.total !== 0 && !selectedPaths.length && (
                        <p>Select at least one field to download.</p>
                    )}
                </>
            )}
            {mode === 'all' &&
                fields?.sample &&
                (hasRedaction ? (
                    <button
                        disabled={busy || missingHeaderName}
                        onClick={() => void previewRecord()}
                    >
                        Preview redacted record
                    </button>
                ) : (
                    <JsonTree label="Sample record" value={fields.sample} />
                ))}
            {preview?.key === previewKey && preview.value && (
                <JsonTree
                    label={mode === 'selected' ? 'Projected sample' : 'Redacted sample'}
                    value={preview.value}
                />
            )}
            {summary?.total === 0 && <p>No entries match the current filters.</p>}
            {mode === 'selected' && fieldError && <p role="alert">{fieldError}</p>}
            {error && <p role="alert">{error}</p>}
            <div className="main-actions">
                <button
                    className="primary"
                    disabled={
                        busy ||
                        missingHeaderName ||
                        !snapshot?.total ||
                        (mode === 'selected' && !selectedPaths.length)
                    }
                    onClick={() => void save()}
                >
                    {busy ? 'Preparing download…' : 'Download JSONL'}
                </button>
                {busy && <button onClick={() => download.current?.abort()}>Cancel download</button>}
                {!busy && (error || (mode === 'selected' && fieldError)) && (
                    <button
                        onClick={() => {
                            setError('')
                            setFields(undefined)
                            setFallback(undefined)
                            setFieldError('')
                            setPreview(undefined)
                            setRefresh(refresh + 1)
                        }}
                    >
                        Refresh fields
                    </button>
                )}
            </div>
        </Modal>
    )
}

export function SettingsDialog({
    config,
    theme,
    setTheme,
    update,
    close
}: {
    config: DatabaseConfig
    theme: Theme
    setTheme: (theme: Theme) => void
    update: (config: DatabaseConfig) => void
    close: () => void
}) {
    const [path, setPath] = useState('')
    const [error, setError] = useState('')
    const [busy, setBusy] = useState(false)
    async function save(action: 'prepare' | 'cancel') {
        setBusy(true)
        setError('')
        try {
            update(
                await post<DatabaseConfig>(
                    `/database/${action}`,
                    action === 'prepare' ? { path } : {}
                )
            )
        } catch (error) {
            setError(errorMessage(error))
        } finally {
            setBusy(false)
        }
    }

    return (
        <Modal title="Settings" close={close} busy={busy}>
            <label>
                Theme
                <select
                    value={theme}
                    onChange={(event) => setTheme(event.currentTarget.value as Theme)}
                >
                    <option value="system">System</option>
                    <option value="light">Light</option>
                    <option value="dark">Dark</option>
                </select>
            </label>
            <h3>Database</h3>
            <dl className="metadata">
                <div>
                    <dt>Active</dt>
                    <dd>{config.activeDbPath}</dd>
                </div>
                {config.pendingDbPath && (
                    <div>
                        <dt>Pending restart</dt>
                        <dd>{config.pendingDbPath}</dd>
                    </div>
                )}
            </dl>
            {config.switchError && <p role="alert">{config.switchError}</p>}
            {config.environmentOverride ? (
                <p>RECONNECT_DB controls database selection.</p>
            ) : (
                <form
                    onSubmit={(event) => {
                        event.preventDefault()
                        void save('prepare')
                    }}
                >
                    <label>
                        Absolute path to an existing reconnect database
                        <input
                            value={path}
                            placeholder="/path/to/inventory.sqlite"
                            onChange={(event) => setPath(event.currentTarget.value)}
                        />
                    </label>
                    <p className="muted">
                        The local server checks this path. Restart the server to activate a staged
                        database.
                    </p>
                    <div className="actions">
                        <button disabled={!path || busy}>Validate and stage</button>
                        {config.restartRequired && (
                            <button
                                type="button"
                                disabled={busy}
                                onClick={() => void save('cancel')}
                            >
                                Cancel switch
                            </button>
                        )}
                    </div>
                </form>
            )}
            {error && <p role="alert">{error}</p>}
            <p className="muted">Reconnect 0.1.0</p>
        </Modal>
    )
}
