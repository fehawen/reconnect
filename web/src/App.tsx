import { useEffect, useState } from 'react'
import { sortKeys } from '@reconnect/shared'
import type {
    DatabaseConfig,
    Entry,
    Filters as FilterValues,
    Page,
    Sort,
    Target
} from '@reconnect/shared'
import { entryParams, errorMessage, get } from './api'
import { ExportDialog, ImportDialog, SettingsDialog } from './Dialogs'
import type { Theme } from './Dialogs'
import { Filters } from './Filters'
import type { FilterOptions } from './Filters'
import { Inventory } from './Inventory'
import { Notes } from './Notes'

const defaultSort: Sort = { key: 'updatedAt', direction: 'desc' }
const sortLabels: Record<Sort['key'], string> = {
    identity: 'URL / hostname',
    kind: 'Kind',
    scope: 'Declared scope',
    createdAt: 'Created',
    updatedAt: 'Updated',
    lastSeenAt: 'Last seen',
    httpStatus: 'HTTP status',
    httpsStatus: 'HTTPS status'
}

function readTheme(): Theme {
    const theme = localStorage.getItem('reconnect:theme')
    return theme === 'dark' || theme === 'light' ? theme : 'system'
}

export function App() {
    const [theme, setTheme] = useState<Theme>(readTheme)
    const [config, setConfig] = useState<DatabaseConfig>()
    const [targets, setTargets] = useState<Target[]>([])
    const [targetId, setTargetId] = useState<number>()
    const [filters, setFilters] = useState<FilterValues>({})
    const [options, setOptions] = useState<FilterOptions>({})
    const [sort, setSort] = useState(defaultSort)
    const [page, setPage] = useState(1)
    const [pageSize, setPageSize] = useState(50)
    const [result, setResult] = useState<Page<Entry>>()
    const [error, setError] = useState('')
    const [entryError, setEntryError] = useState('')
    const [optionsError, setOptionsError] = useState('')
    const [loading, setLoading] = useState(true)
    const [refresh, setRefresh] = useState(0)
    const [importing, setImporting] = useState(false)
    const [view, setView] = useState<'inventory' | 'notes'>('inventory')
    const [dialog, setDialog] = useState<'import' | 'export' | 'settings'>()
    const target = targets.find(({ id }) => id === targetId)

    useEffect(() => {
        document.documentElement.dataset.theme = theme
        localStorage.setItem('reconnect:theme', theme)
    }, [theme])

    useEffect(() => {
        const abort = new AbortController()
        void Promise.all([
            get<DatabaseConfig>('/config', abort.signal),
            get<Target[]>('/targets', abort.signal)
        ]).then(
            ([database, items]) => {
                if (abort.signal.aborted) return
                setConfig(database)
                setTargets(items)
                setError('')
                setTargetId((current) => {
                    const stored = Number(
                        localStorage.getItem(`reconnect:target:${database.activeDbPath}`)
                    )
                    if (items.some(({ id }) => id === current)) return current
                    if (items.some(({ id }) => id === stored)) return stored
                    return items[0]?.id
                })
                setLoading(false)
            },
            (error) => {
                if (!abort.signal.aborted) {
                    setError(errorMessage(error))
                    setLoading(false)
                }
            }
        )
        return () => abort.abort()
    }, [refresh])

    useEffect(() => {
        if (targetId === undefined) return
        const abort = new AbortController()
        void get<FilterOptions>(`/targets/${targetId}/filter-options`, abort.signal).then(
            (options) => {
                if (!abort.signal.aborted) {
                    setOptions(options)
                    setOptionsError('')
                }
            },
            (error) => {
                if (!abort.signal.aborted) setOptionsError(errorMessage(error))
            }
        )
        return () => abort.abort()
    }, [targetId, refresh])

    useEffect(() => {
        if (targetId === undefined || importing || view !== 'inventory') return
        const abort = new AbortController()
        const timer = setTimeout(() => {
            setLoading(true)
            setEntryError('')
            const query = entryParams(filters, sort, page, pageSize)
            void get<Page<Entry>>(`/targets/${targetId}/entries?${query}`, abort.signal).then(
                (result) => {
                    if (abort.signal.aborted) return
                    const lastPage = Math.max(1, Math.ceil(result.total / pageSize))
                    if (page > lastPage) {
                        setPage(lastPage)
                        return
                    }
                    setResult(result)
                    setLoading(false)
                },
                (error) => {
                    if (!abort.signal.aborted) {
                        setEntryError(errorMessage(error))
                        setLoading(false)
                    }
                }
            )
        }, 250)
        return () => {
            clearTimeout(timer)
            abort.abort()
        }
    }, [targetId, filters, sort, page, pageSize, refresh, importing, view])

    function selectTarget(id: number) {
        if (config) localStorage.setItem(`reconnect:target:${config.activeDbPath}`, String(id))
        setTargetId(id)
        setResult(undefined)
        setOptions({})
        setOptionsError('')
        setFilters({})
        setPage(1)
        setLoading(true)
    }

    function setOrder(next: Sort) {
        setSort(next)
        setPage(1)
    }

    return (
        <>
            <header className="topbar">
                <div className="brand">
                    <span aria-hidden="true" className="brand-mark">
                        R
                    </span>
                    <h1>Reconnect</h1>
                </div>
                <nav aria-label="Inventory actions">
                    <button onClick={() => setDialog('settings')} disabled={!config || importing}>
                        Settings
                    </button>
                    <button onClick={() => setDialog('export')} disabled={!target || importing}>
                        Export
                    </button>
                    <button
                        className="primary"
                        onClick={() => setDialog('import')}
                        disabled={importing}
                    >
                        Import JSONL
                    </button>
                </nav>
            </header>
            <main>
                {error && (
                    <p role="alert">
                        {error} <button onClick={() => setRefresh(refresh + 1)}>Retry</button>
                    </p>
                )}
                {config?.restartRequired && (
                    <p role="status">
                        {config.switchError ??
                            'Restart the local server to activate the pending database.'}
                    </p>
                )}
                {!target && loading && <p role="status">Loading inventory…</p>}
                {!target && !loading && !error && (
                    <section className="empty">
                        <h2>No inventories yet</h2>
                        <p>
                            Import a Reconnoisseur JSONL file to browse its targets and
                            observations.
                        </p>
                        <button className="primary" onClick={() => setDialog('import')}>
                            Import JSONL
                        </button>
                    </section>
                )}
                {target && (
                    <>
                        <section className="target-bar" aria-label="Selected inventory">
                            <label>
                                Target
                                <select
                                    value={target.id}
                                    onChange={(event) =>
                                        selectTarget(Number(event.currentTarget.value))
                                    }
                                >
                                    {targets.map((item) => (
                                        <option key={item.id} value={item.id}>
                                            {item.rootDomain}
                                        </option>
                                    ))}
                                </select>
                            </label>
                            <p className="muted">
                                {target.counts.hostname.toLocaleString()} hostnames ·{' '}
                                {target.counts.wildcard.toLocaleString()} wildcards ·{' '}
                                {target.counts.url.toLocaleString()} URLs
                            </p>
                        </section>
                        <nav className="target-views" aria-label="Target views">
                            <button
                                type="button"
                                aria-pressed={view === 'inventory'}
                                onClick={() => setView('inventory')}
                            >
                                Inventory
                            </button>
                            <button
                                type="button"
                                aria-pressed={view === 'notes'}
                                onClick={() => setView('notes')}
                            >
                                Notes
                            </button>
                        </nav>
                    </>
                )}
                {target && view === 'notes' && <Notes key={target.id} targetId={target.id} />}
                {target && view === 'inventory' && (
                    <>
                        <Filters
                            value={filters}
                            options={options}
                            change={(filters) => {
                                setFilters(filters)
                                setPage(1)
                            }}
                        />
                        {optionsError && <p role="alert">Filter options: {optionsError}</p>}
                        <section
                            className="results"
                            aria-label="Inventory results"
                            aria-busy={loading || importing}
                        >
                            <header className="results-bar">
                                <div>
                                    <h2>Inventory</h2>
                                    <span role="status" className="muted">
                                        {loading
                                            ? 'Refreshing…'
                                            : `${result?.total.toLocaleString() ?? '0'} ${result?.total === 1 ? 'result' : 'results'}`}
                                    </span>
                                </div>
                                <div className="actions">
                                    <label>
                                        Sort by
                                        <select
                                            value={sort.key}
                                            onChange={(event) =>
                                                setOrder({
                                                    ...sort,
                                                    key: event.currentTarget.value as Sort['key']
                                                })
                                            }
                                        >
                                            {sortKeys.map((key) => (
                                                <option key={key} value={key}>
                                                    {sortLabels[key]}
                                                </option>
                                            ))}
                                        </select>
                                    </label>
                                    <button
                                        onClick={() =>
                                            setOrder({
                                                ...sort,
                                                direction: sort.direction === 'asc' ? 'desc' : 'asc'
                                            })
                                        }
                                    >
                                        {sort.direction === 'asc' ? 'Ascending' : 'Descending'}
                                    </button>
                                </div>
                            </header>
                            {entryError && <p role="alert">{entryError}</p>}
                            {!!result?.items.length && (
                                <Inventory key={target.id} entries={result.items} />
                            )}
                            {!loading && !entryError && result && !result.total && (
                                <p className="empty">No entries match these filters.</p>
                            )}
                            {!!result?.total && (
                                <footer className="pagination">
                                    <p>
                                        Showing {(result.page - 1) * result.pageSize + 1}–
                                        {Math.min(result.page * result.pageSize, result.total)} of{' '}
                                        {result.total}
                                    </p>
                                    <div className="actions">
                                        <button
                                            disabled={loading || page <= 1}
                                            onClick={() => setPage(page - 1)}
                                        >
                                            Previous
                                        </button>
                                        <span>
                                            {result.page} /{' '}
                                            {Math.ceil(result.total / result.pageSize)}
                                        </span>
                                        <button
                                            disabled={loading || page * pageSize >= result.total}
                                            onClick={() => setPage(page + 1)}
                                        >
                                            Next
                                        </button>
                                        <label>
                                            Page size
                                            <select
                                                value={pageSize}
                                                onChange={(event) => {
                                                    setPageSize(Number(event.currentTarget.value))
                                                    setPage(1)
                                                }}
                                            >
                                                {[25, 50, 100, 200].map((size) => (
                                                    <option key={size}>{size}</option>
                                                ))}
                                            </select>
                                        </label>
                                    </div>
                                </footer>
                            )}
                        </section>
                    </>
                )}
            </main>
            {dialog === 'import' && (
                <ImportDialog
                    close={() => setDialog(undefined)}
                    imported={() => setRefresh((n) => n + 1)}
                    busyChanged={setImporting}
                />
            )}
            {dialog === 'export' && target && (
                <ExportDialog
                    close={() => setDialog(undefined)}
                    target={target}
                    filters={filters}
                    sort={sort}
                />
            )}
            {dialog === 'settings' && config && (
                <SettingsDialog
                    close={() => setDialog(undefined)}
                    config={config}
                    theme={theme}
                    setTheme={setTheme}
                    update={setConfig}
                />
            )}
        </>
    )
}
