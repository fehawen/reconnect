import { useEffect, useState } from 'react'
import type { FormEvent, ReactNode } from 'react'
import type { NoteContent, NoteListItem, NoteSnippet, TargetNote } from '@reconnect/shared'
import { errorMessage, get, post } from './api'
import { Modal, Time } from './widgets'

const pageSize = 50
const emptyNote: NoteContent = { title: '', body: '', snippets: [] }
type NotesPage = { items: NoteListItem[]; total: number }

function NoteEditor({
    content,
    save,
    cancel,
    busy
}: {
    content: NoteContent
    save: (note: NoteContent) => Promise<void>
    cancel: () => void
    busy: boolean
}) {
    const [draft, setDraft] = useState(content)

    function updateSnippet(index: number, patch: Partial<NoteSnippet>) {
        setDraft((current) => ({
            ...current,
            snippets: current.snippets.map((snippet, row) =>
                row === index ? { ...snippet, ...patch } : snippet
            )
        }))
    }

    function submit(event: FormEvent<HTMLFormElement>) {
        event.preventDefault()
        if (!busy && draft.title.trim()) void save(draft)
    }

    return (
        <form className="note-form" onSubmit={submit}>
            <fieldset disabled={busy}>
                <label>
                    Title
                    <input
                        required
                        value={draft.title}
                        onChange={(event) =>
                            setDraft({ ...draft, title: event.currentTarget.value })
                        }
                    />
                </label>
                <label>
                    Report
                    <textarea
                        rows={14}
                        value={draft.body}
                        onChange={(event) =>
                            setDraft({ ...draft, body: event.currentTarget.value })
                        }
                    />
                </label>
                {draft.snippets.map((snippet, index) => (
                    <fieldset key={index} className="note-snippet">
                        <legend>Snippet {index + 1}</legend>
                        <label>
                            Snippet title
                            <input
                                value={snippet.title}
                                onChange={(event) =>
                                    updateSnippet(index, { title: event.currentTarget.value })
                                }
                            />
                        </label>
                        <label>
                            Snippet data
                            <textarea
                                rows={6}
                                spellCheck={false}
                                value={snippet.data}
                                onChange={(event) =>
                                    updateSnippet(index, { data: event.currentTarget.value })
                                }
                            />
                        </label>
                        <button
                            type="button"
                            onClick={() =>
                                setDraft({
                                    ...draft,
                                    snippets: draft.snippets.filter((_, row) => row !== index)
                                })
                            }
                        >
                            Remove snippet
                        </button>
                    </fieldset>
                ))}
                <div className="actions">
                    <button
                        type="button"
                        onClick={() =>
                            setDraft({
                                ...draft,
                                snippets: [...draft.snippets, { title: '', data: '' }]
                            })
                        }
                    >
                        Add snippet
                    </button>
                </div>
                <div className="actions">
                    <button className="primary" type="submit" disabled={!draft.title.trim()}>
                        {busy ? 'Saving…' : 'Save note'}
                    </button>
                    <button type="button" onClick={cancel}>
                        Cancel
                    </button>
                </div>
            </fieldset>
        </form>
    )
}

function NoteDialog({
    path,
    noteId,
    close,
    saved
}: {
    path: string
    noteId: number | 'new'
    close: () => void
    saved: () => void
}) {
    const [note, setNote] = useState<TargetNote>()
    const [editing, setEditing] = useState(noteId === 'new')
    const [busy, setBusy] = useState(false)
    const [error, setError] = useState('')
    useEffect(() => {
        if (noteId === 'new') return
        const abort = new AbortController()
        void get<TargetNote>(`${path}/${noteId}`, abort.signal).then(
            (result) => {
                if (!abort.signal.aborted) setNote(result)
            },
            (failure) => {
                if (!abort.signal.aborted) setError(errorMessage(failure))
            }
        )
        return () => abort.abort()
    }, [path, noteId])

    async function save(draft: NoteContent) {
        setBusy(true)
        setError('')
        try {
            const id = note?.id
            const result = await post<TargetNote>(id === undefined ? path : `${path}/${id}`, {
                title: draft.title,
                body: draft.body,
                snippets: draft.snippets
            })
            setNote(result)
            setEditing(false)
            saved()
        } catch (failure) {
            setError(errorMessage(failure))
        } finally {
            setBusy(false)
        }
    }

    return (
        <Modal
            title={editing ? (note ? 'Edit note' : 'New note') : 'Target note'}
            close={close}
            busy={busy}
            className="entry-dialog"
        >
            {error && <p role="alert">{error}</p>}
            {editing && (
                <NoteEditor
                    content={note ?? emptyNote}
                    save={save}
                    busy={busy}
                    cancel={() => {
                        setError('')
                        if (note) setEditing(false)
                        else close()
                    }}
                />
            )}
            {!editing && note && (
                <article className="note-content">
                    <h3>{note.title}</h3>
                    <button type="button" onClick={() => setEditing(true)}>
                        Edit note
                    </button>
                    {note.body && <div className="note-report">{note.body}</div>}
                    {note.snippets.map((snippet, index) => (
                        <section key={index}>
                            <h4>{snippet.title || 'Untitled snippet'}</h4>
                            <pre>
                                <code>{snippet.data}</code>
                            </pre>
                        </section>
                    ))}
                </article>
            )}
            {!editing && !note && !error && <p role="status">Loading note…</p>}
        </Modal>
    )
}

function NoteDisclosure({
    title,
    load,
    children
}: {
    title: string
    load: () => void
    children: ReactNode
}) {
    const [open, setOpen] = useState(false)
    return (
        <details
            onToggle={(event) => {
                const expanded = event.currentTarget.open
                setOpen(expanded)
                if (expanded) load()
            }}
        >
            <summary>{title}</summary>
            {open && children}
        </details>
    )
}

function NoteRow({
    item,
    path,
    inspect
}: {
    item: NoteListItem
    path: string
    inspect: () => void
}) {
    const [attempt, setAttempt] = useState(0)
    const [note, setNote] = useState<TargetNote>()
    const [error, setError] = useState('')

    useEffect(() => {
        if (!attempt) return
        const abort = new AbortController()
        void get<TargetNote>(`${path}/${item.id}`, abort.signal).then(
            (result) => {
                if (!abort.signal.aborted) setNote(result)
            },
            (failure) => {
                if (!abort.signal.aborted) setError(errorMessage(failure))
            }
        )
        return () => abort.abort()
    }, [path, item.id, attempt])

    function load() {
        setAttempt((current) => Math.max(1, current))
    }

    const status = error ? (
        <div role="alert">
            {error}{' '}
            <button
                type="button"
                onClick={() => {
                    setError('')
                    setAttempt((current) => current + 1)
                }}
            >
                Retry
            </button>
        </div>
    ) : (
        <span role="status">Loading note…</span>
    )

    return (
        <tr>
            <th scope="row">
                <button className="quiet" type="button" onClick={inspect}>
                    {item.title}
                </button>
            </th>
            <td>
                {item.hasReport ? (
                    <NoteDisclosure title="Report" load={load}>
                        {note ? <div className="note-report">{note.body}</div> : status}
                    </NoteDisclosure>
                ) : (
                    '—'
                )}
            </td>
            <td>
                {item.snippetTitles.length ? (
                    <div className="note-content">
                        {item.snippetTitles.map((title, index) => (
                            <NoteDisclosure
                                key={index}
                                title={title || 'Untitled snippet'}
                                load={load}
                            >
                                {note ? (
                                    <pre>
                                        <code>{note.snippets[index]?.data}</code>
                                    </pre>
                                ) : (
                                    status
                                )}
                            </NoteDisclosure>
                        ))}
                    </div>
                ) : (
                    '—'
                )}
            </td>
            <td>
                <Time value={item.updatedAt} />
            </td>
        </tr>
    )
}

export function Notes({ targetId }: { targetId: number }) {
    const [page, setPage] = useState(1)
    const [result, setResult] = useState<NotesPage>()
    const [selected, setSelected] = useState<number | 'new'>()
    const [refresh, setRefresh] = useState(0)
    const [error, setError] = useState('')
    const path = `/targets/${targetId}/notes`

    useEffect(() => {
        const abort = new AbortController()
        void get<NotesPage>(`${path}?page=${page}&pageSize=${pageSize}`, abort.signal).then(
            (response) => {
                if (!abort.signal.aborted) setResult(response)
            },
            (failure) => {
                if (!abort.signal.aborted) setError(errorMessage(failure))
            }
        )
        return () => abort.abort()
    }, [path, page, refresh])

    function goTo(next: number) {
        setResult(undefined)
        setError('')
        setPage(next)
    }

    return (
        <section className="results target-notes" aria-label="Target notes">
            <header className="results-bar">
                <h2>Notes</h2>
                <button className="primary" type="button" onClick={() => setSelected('new')}>
                    New note
                </button>
            </header>
            {error && (
                <p role="alert">
                    {error}{' '}
                    <button
                        type="button"
                        onClick={() => {
                            setError('')
                            setRefresh((value) => value + 1)
                        }}
                    >
                        Retry
                    </button>
                </p>
            )}
            {!result && !error && <p role="status">Loading notes…</p>}
            {result?.total === 0 && <p>No notes for this target yet.</p>}
            {!!result?.items.length && (
                <div className="table-scroll">
                    <table>
                        <thead>
                            <tr>
                                <th scope="col">Title</th>
                                <th scope="col">Report</th>
                                <th scope="col">Snippets</th>
                                <th scope="col">Updated (UTC)</th>
                            </tr>
                        </thead>
                        <tbody>
                            {result.items.map((item) => (
                                <NoteRow
                                    key={`${item.id}:${item.updatedAt}:${refresh}`}
                                    item={item}
                                    path={path}
                                    inspect={() => setSelected(item.id)}
                                />
                            ))}
                        </tbody>
                    </table>
                </div>
            )}
            {result && result.total > pageSize && (
                <footer className="pagination">
                    <button type="button" disabled={page === 1} onClick={() => goTo(page - 1)}>
                        Previous
                    </button>
                    <span>
                        Page {page} of {Math.ceil(result.total / pageSize)}
                    </span>
                    <button
                        type="button"
                        disabled={page * pageSize >= result.total}
                        onClick={() => goTo(page + 1)}
                    >
                        Next
                    </button>
                </footer>
            )}
            {selected !== undefined && (
                <NoteDialog
                    key={selected}
                    path={path}
                    noteId={selected}
                    close={() => setSelected(undefined)}
                    saved={() => {
                        setError('')
                        setPage(1)
                        setRefresh((value) => value + 1)
                    }}
                />
            )}
        </section>
    )
}
