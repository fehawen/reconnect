import { redactionGroups } from '@reconnect/shared'
import type { ExportRedaction as Rules, RedactionGroup } from '@reconnect/shared'

const labels: Record<RedactionGroup, string> = {
    requestHeaders: 'Request headers',
    responseHeaders: 'Response headers',
    queryParameters: 'Query parameters'
}

export function ExportRedaction({
    rules,
    change,
    busy
}: {
    rules: Rules
    change: (rules: Rules) => void
    busy: boolean
}) {
    return (
        <details className="export-redaction">
            <summary>Redaction rules</summary>
            <p className="muted">
                Match header names regardless of case. Match decoded query parameter names exactly,
                including case. Each rule applies to every match in the export.
            </p>
            {redactionGroups.map((group) => {
                const list = rules[group] ?? []
                function update(next: typeof list) {
                    change({ ...rules, [group]: next })
                }

                return (
                    <fieldset key={group} disabled={busy}>
                        <legend>{labels[group]}</legend>
                        {list.map((rule, index) => (
                            <div className="redaction-rule" key={index}>
                                <label>
                                    Name
                                    <input
                                        value={rule.name}
                                        placeholder={
                                            group === 'queryParameters' ? '(empty name)' : undefined
                                        }
                                        onChange={(event) => {
                                            const name = event.currentTarget.value
                                            update(
                                                list.map((item, row) =>
                                                    row === index ? { ...item, name } : item
                                                )
                                            )
                                        }}
                                    />
                                </label>
                                <label>
                                    Action
                                    <select
                                        value={rule.action}
                                        onChange={(event) => {
                                            const action =
                                                event.currentTarget.value === 'remove'
                                                    ? 'remove'
                                                    : 'redact'
                                            update(
                                                list.map((item, row) =>
                                                    row === index ? { ...item, action } : item
                                                )
                                            )
                                        }}
                                    >
                                        <option value="redact">Redact value</option>
                                        <option value="remove">Remove entry</option>
                                    </select>
                                </label>
                                <button
                                    type="button"
                                    aria-label={`Delete ${labels[group].toLowerCase()} rule ${index + 1}`}
                                    onClick={() => update(list.filter((_, row) => row !== index))}
                                >
                                    Delete rule
                                </button>
                            </div>
                        ))}
                        <button
                            type="button"
                            onClick={() => update([...list, { name: '', action: 'redact' }])}
                        >
                            Add rule
                        </button>
                    </fieldset>
                )
            })}
        </details>
    )
}
