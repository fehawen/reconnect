import { isObject } from '@reconnect/shared'
import type { NoteContent, NoteListItem, NoteSummary, TargetNote } from '@reconnect/shared'
import type { DatabaseSync } from 'node:sqlite'
import { inTransaction, prepareRows } from './database/connection.js'
import { Problem } from './problems.js'

export const noteBodyLimit = 16 * 1024 * 1024

const summary = 'id, title, created_at AS createdAt, updated_at AS updatedAt'

export function parseNote(input: unknown): NoteContent {
    if (
        !isObject(input) ||
        typeof input.title !== 'string' ||
        !input.title.trim() ||
        typeof input.body !== 'string' ||
        !Array.isArray(input.snippets)
    ) {
        throw new Problem(400, 'INVALID_NOTE', 'Enter a title, plain text, and a list of snippets.')
    }
    const snippets = input.snippets.map((snippet) => {
        if (
            !isObject(snippet) ||
            typeof snippet.title !== 'string' ||
            typeof snippet.data !== 'string'
        ) {
            throw new Problem(400, 'INVALID_NOTE', 'Each snippet needs a text title and text data.')
        }
        return { title: snippet.title, data: snippet.data }
    })
    return { title: input.title, body: input.body, snippets }
}

export function listNotes(db: DatabaseSync, targetId: number, pageSize: number, offset: number) {
    return inTransaction(db, () => {
        const total =
            prepareRows<{ total: number }>(
                db,
                'SELECT count(*) AS total FROM target_notes WHERE target_id = ?'
            ).get(targetId)?.total ?? 0
        const rows = prepareRows<NoteSummary & { hasReport: number; snippetTitles: string }>(
            db,
            `SELECT ${summary}, body != '' AS hasReport,
                (SELECT json_group_array(value ->> '$.title' ORDER BY key)
                 FROM json_each(target_notes.snippets)) AS snippetTitles
             FROM target_notes WHERE target_id = ?
             ORDER BY updated_at DESC, id DESC LIMIT ? OFFSET ?`
        ).all(targetId, pageSize, offset)
        const items: NoteListItem[] = rows.map(({ hasReport, snippetTitles, ...row }) => ({
            ...row,
            hasReport: Boolean(hasReport),
            snippetTitles: JSON.parse(snippetTitles)
        }))
        return { items, total }
    })
}

export function getNote(db: DatabaseSync, targetId: number, noteId: number): TargetNote {
    const row = prepareRows<NoteSummary & { body: string; snippets: string }>(
        db,
        `SELECT ${summary}, body, snippets FROM target_notes WHERE target_id = ? AND id = ?`
    ).get(targetId, noteId)
    if (!row) throw new Problem(404, 'NOT_FOUND', 'Note not found.')
    return { ...row, snippets: JSON.parse(row.snippets) }
}

export function createNote(db: DatabaseSync, targetId: number, note: NoteContent, now: string) {
    const row = prepareRows<NoteSummary>(
        db,
        `INSERT INTO target_notes (target_id, title, body, snippets, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?) RETURNING ${summary}`
    ).get(targetId, note.title, note.body, JSON.stringify(note.snippets), now, now)
    if (!row) throw new Error('Note insert did not return a row.')
    return { ...row, ...note }
}

export function updateNote(
    db: DatabaseSync,
    targetId: number,
    noteId: number,
    note: NoteContent,
    now: string
) {
    const row = prepareRows<NoteSummary>(
        db,
        `UPDATE target_notes SET title = ?, body = ?, snippets = ?, updated_at = ?
         WHERE target_id = ? AND id = ? RETURNING ${summary}`
    ).get(note.title, note.body, JSON.stringify(note.snippets), now, targetId, noteId)
    if (!row) throw new Problem(404, 'NOT_FOUND', 'Note not found.')
    return { ...row, ...note }
}
