import { createServer } from 'node:http'
import { pathToFileURL } from 'node:url'
import { createMcpHandler, validateHostHeader } from '@modelcontextprotocol/server'
import { toNodeHandler } from '@modelcontextprotocol/node'
import express from 'express'
import helmet from 'helmet'
import pino from 'pino'
import { readConfig } from './config.js'
import { loadData } from './data.js'
import { publicRepresentations } from './exporters.js'
import { httpErrors, logRequests, requestLimits, sendError } from './middleware.js'
import { createMcpServer, createToolDefinitions } from './tools.js'
import manifest from '../package.json' with { type: 'json' }

export function createApp({ data, config, logger }) {
  const app = express()
  app.disable('x-powered-by')
  app.set('trust proxy', config.TRUST_PROXY)
  app.use(helmet({
    strictTransportSecurity: config.NODE_ENV === 'production' && config.PUBLIC_BASE_URL.startsWith('https:')
  }))
  app.use(logRequests(logger))
  app.use(...requestLimits(config, logger))

  const base = new URL(config.PUBLIC_BASE_URL)
  const allowedOrigins = new Set([base.origin, ...config.ALLOWED_ORIGINS])
  const allowedHosts = new Set([...allowedOrigins].map(origin => new URL(origin).hostname))
  if (['127.0.0.1', 'localhost', '::1'].includes(config.HOST)) {
    for (const hostname of ['localhost', '127.0.0.1', '[::1]']) allowedHosts.add(hostname)
  }

  const hostnames = [...allowedHosts]
  const definitions = createToolDefinitions(data, config.MAX_SEARCH_RESULTS)
  const handler = createMcpHandler(() => createMcpServer(definitions, logger, manifest.version), {
    responseMode: 'json',
    maxRequestBodySize: config.MAX_REQUEST_BODY_SIZE,
    logger: {},
    onerror: () => logger.warn('MCP request rejected or interrupted')
  })
  const handleMcp = toNodeHandler({
    async fetch(request, options) {
      const response = await handler.fetch(request, options)
      response.headers.set('Cache-Control', 'no-store')
      return response
    }
  }, {
    maxRequestBodySize: config.MAX_REQUEST_BODY_SIZE,
    onerror: () => logger.error('MCP HTTP adapter failed')
  })
  app.all('/mcp', (req, res, next) => {
    res.set('Cache-Control', 'no-store')
    const origin = req.headers.origin
    if (!validateHostHeader(req.headers.host, hostnames).ok || (origin !== undefined && !allowedOrigins.has(origin))) {
      logger.warn('MCP Host or Origin validation failed')
      res.set('Connection', 'close')
      return sendError(req, res, 403, -32000, 'Host or Origin is not allowed.')
    }
    if (req.method !== 'POST') {
      res.set('Allow', 'POST')
      return sendError(req, res, 405, -32000, 'Method not allowed.')
    }
    next()
  })
  app.post('/mcp', express.json({ limit: config.MAX_REQUEST_BODY_SIZE, inflate: false }), async (req, res) => {
    if (res.writableEnded || res.destroyed) return
    if (!req.is('application/json')) return sendError(req, res, 415, -32000, 'Content-Type must be application/json.')
    if (!req.body || Array.isArray(req.body)) return sendError(req, res, 400, -32600, 'Send a single MCP message.')
    if (req.body.method === 'subscriptions/listen') {
      return sendError(req, res, 404, -32601, 'Subscriptions are unavailable.')
    }
    await handleMcp(req, res, req.body)
  })

  for (const [path, [type, content]] of Object.entries(publicRepresentations(data, base))) {
    app.get(path, (_req, res) => {
      res.set('Cache-Control', 'public, max-age=300')
      if (data.fictional) res.set('X-Profile-Fictional', 'true')
      res.type(type).send(content)
    })
    app.all(path, (req, res) => {
      res.set('Allow', 'GET, HEAD')
      sendError(req, res, 405, -32600, 'Method not allowed.')
    })
  }
  app.get('/health', (_req, res) => res.set('Cache-Control', 'no-store').json({ status: 'ok' }))
  app.use((req, res) => sendError(req, res, 404, -32601, 'Endpoint not found.'))
  app.use(httpErrors(logger))
  return { app, closeMcp: () => handler.close() }
}

export async function startServer({
  config = readConfig(),
  data,
  logger = pino({ level: config.LOG_LEVEL })
} = {}) {
  const publicData = data ?? await loadData({ production: config.NODE_ENV === 'production' })
  if (config.NODE_ENV === 'production' && publicData.fictional) {
    throw new Error('Production startup refused fictional data. Replace every example file with reviewed public data.')
  }
  const { app, closeMcp } = createApp({ data: publicData, config, logger })
  const server = createServer({
    // Give Express time to send its structured deadline response before Node closes the socket.
    requestTimeout: config.REQUEST_TIMEOUT_MS + 1000,
    headersTimeout: config.REQUEST_TIMEOUT_MS,
    connectionsCheckingInterval: Math.min(config.REQUEST_TIMEOUT_MS, 1000)
  }, app)
  try {
    await new Promise((resolve, reject) => {
      server.once('error', reject)
      server.listen(config.PORT, config.HOST, () => {
        server.off('error', reject)
        resolve()
      })
    })
  } catch (error) {
    await closeMcp()
    throw new Error(`Unable to listen on HOST and PORT (${error.code ?? 'unknown error'}). Check availability and permissions.`)
  }
  server.on('error', error => logger.error({ code: error.code }, 'HTTP server error'))
  logger.info({ host: config.HOST, port: server.address().port, fictional: publicData.fictional }, 'Server listening')

  let shutdown
  function close() {
    shutdown ??= (async () => {
      logger.info('Server shutting down')
      const timer = setTimeout(() => server.closeAllConnections(), config.REQUEST_TIMEOUT_MS)
      timer.unref()
      try {
        await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()))
      } finally {
        clearTimeout(timer)
        await closeMcp()
      }
      logger.info('Server stopped')
    })()
    return shutdown
  }
  return { server, close }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const errors = pino({ level: 'error' }, process.stderr)
  try {
    const { close } = await startServer()
    const shutdown = () => {
      close().catch(() => {
        errors.error('Server shutdown failed')
        process.exitCode = 1
      })
    }
    process.once('SIGINT', shutdown)
    process.once('SIGTERM', shutdown)
  } catch (error) {
    errors.error(error.message)
    process.exitCode = 1
  }
}
