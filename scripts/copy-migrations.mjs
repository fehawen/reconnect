import { cpSync } from 'node:fs'

cpSync(
    new URL('../server/src/database/migrations', import.meta.url),
    new URL('../server/dist/database/migrations', import.meta.url),
    { recursive: true }
)
