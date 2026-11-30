import { useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { isHeaderPairs, isObject } from '@reconnect/shared'
import type { Json } from '@reconnect/shared'

export function Modal({
    title,
    close,
    children,
    busy = false,
    className
}: {
    title: string
    close: () => void
    children: ReactNode
    busy?: boolean
    className?: string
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
            className={className}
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

const headerLabels = new Map([
    ['request_headers', 'Request headers'],
    ['response_headers', 'Response headers']
])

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
    const headerLabel = headerLabels.get(label)
    const headerPairs = headerLabel && isHeaderPairs(value) ? value : null
    const size = Array.isArray(value) ? value.length : Object.keys(value).length
    return (
        <details onToggle={(event) => setOpen(event.currentTarget.open)}>
            <summary>
                {headerPairs ? headerLabel : label}{' '}
                <span className="muted">{Array.isArray(value) ? `[${size}]` : `{${size}}`}</span>
            </summary>
            {open && (
                <div className="json-children">
                    {headerPairs ? (
                        <ol className="header-pairs">
                            {headerPairs.slice(0, limit).map(([name, value], index) => (
                                <li key={index}>
                                    <code>
                                        {JSON.stringify(name)}: {JSON.stringify(value)}
                                    </code>
                                </li>
                            ))}
                        </ol>
                    ) : (
                        Object.entries(value)
                            .slice(0, limit)
                            .map(([key, item]) => <JsonTree key={key} label={key} value={item} />)
                    )}
                    {size > limit && (
                        <button onClick={() => setLimit(limit + 50)}>Show more</button>
                    )}
                </div>
            )}
        </details>
    )
}
