import { fileURLToPath } from 'node:url'
import { createApp } from './app.js'
import { optionsFromEnv } from './config.js'

const root = fileURLToPath(new URL('../../', import.meta.url))
const options = optionsFromEnv(root)
const assets = options.development
    ? undefined
    : fileURLToPath(new URL('../../web/dist/', import.meta.url))
const app = createApp(options, assets)
const close = () => void app.close()
process.once('SIGINT', close)
process.once('SIGTERM', close)
const address = await app.listen({ host: '127.0.0.1', port: options.port })
console.log(`Reconnect listening at ${address}`)
