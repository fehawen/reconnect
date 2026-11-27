import { useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { isObject } from '@reconnect/shared'
import type { Json } from '@reconnect/shared'

export function Modal({
    title,
    close,
    children,
    busy = false
}: {
    title: string
    close: () => void
    children: ReactNode
    busy?: boolean
}) {
    const dialog = useRef<HTMLDialogElement>(null)
    useEffect(() => {
        const element = dialog.current
        const focused = document.activeElement
        element?.showModal()
        return () => {
            element?.close()
            if (focused instanceof HTMLElement) focused.focus()
        }
    }, [])
    return (
        <dialog
            ref={dialog}
            aria-label={title}
            onCancel={(event) => {
                event.preventDefault()
                if (!busy) close()
            }}
        >
            <header className="dialog-header">
                <h2>{title}</h2>
                <button type="button" onClick={close} disabled={busy}>
                    Close
                </button>
            </header>
            {children}
        </dialog>
    )
}

export function Copy({ value, label = 'Copy' }: { value: string; label?: string }) {
    const [state, setState] = useState(label)
    return (
        <button
            type="button"
            className="quiet"
            onClick={() => {
                void navigator.clipboard.writeText(value).then(
                    () => setState('Copied'),
                    () => setState('Copy failed')
                )
            }}
        >
            {state}
        </button>
    )
}

export function Time({ value }: { value: string }) {
    return (
        <time dateTime={value} title={value}>
            {new Date(value).toLocaleString(undefined, {
                dateStyle: 'short',
                timeStyle: 'short',
                timeZone: 'UTC'
            })}{' '}
            UTC
        </time>
    )
}

export function JsonTree({ value, label = 'JSON' }: { value: Json; label?: string }) {
    const [open, setOpen] = useState(false)
    const [limit, setLimit] = useState(50)
    if (!Array.isArray(value) && !isObject(value)) {
        return (
            <div className="json-leaf">
                <strong>{label}</strong> <code>{JSON.stringify(value)}</code>
            </div>
        )
    }
    const size = Array.isArray(value) ? value.length : Object.keys(value).length
    return (
        <details onToggle={(event) => setOpen(event.currentTarget.open)}>
            <summary>
                {label}{' '}
                <span className="muted">{Array.isArray(value) ? `[${size}]` : `{${size}}`}</span>
            </summary>
            {open && (
                <div className="json-children">
                    {Object.entries(value)
                        .slice(0, limit)
                        .map(([key, item]) => (
                            <JsonTree key={key} label={key} value={item} />
                        ))}
                    {size > limit && (
                        <button onClick={() => setLimit(limit + 50)}>Show more</button>
                    )}
                </div>
            )}
        </details>
    )
}
