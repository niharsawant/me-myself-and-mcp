import { performance } from 'node:perf_hooks'
import { rateLimit } from 'express-rate-limit'

const isMcp = req => /^\/mcp\/?$/i.test(req.path)

export function sendError(req, res, status, code, message, retryAfter) {
  res.set('Cache-Control', 'no-store')
  if (retryAfter) res.set('Retry-After', String(retryAfter))
  const id = req.body?.id
  const requestId = typeof id === 'string' || typeof id === 'number' ? id : null
  const error = { code, message }
  return res.status(status).json(isMcp(req) ? { jsonrpc: '2.0', id: requestId, error } : { error })
}

export function logRequests(logger) {
  const knownPaths = new Set(['/mcp', '/profile.json', '/resume.json', '/profile.md', '/llms.txt', '/health'])
  return (req, res, next) => {
    const start = performance.now()
    const endpoint = knownPaths.has(req.path) ? req.path : 'other'
    res.once('close', () => {
      const fields = { method: req.method, endpoint, status: res.headersSent ? res.statusCode : 499,
        durationMs: Math.round(performance.now() - start) }
      logger.info(fields, 'HTTP request')
    })
    next()
  }
}

export function requestLimits(config, logger) {
  const rateHandler = scope => (req, res, _next, options) => {
    logger.warn({ scope }, 'Rate limit exceeded')
    const resetTime = req[options.requestPropertyName]?.resetTime?.getTime()
    const retryAfter = Math.max(1, Math.ceil(((resetTime ?? Date.now() + options.windowMs) - Date.now()) / 1000))
    res.set('Connection', 'close')
    sendError(req, res, 429, -32029, 'Rate limit exceeded.', retryAfter)
  }
  const perIp = rateLimit({
    windowMs: config.RATE_LIMIT_WINDOW_MS, limit: config.RATE_LIMIT_MAX_REQUESTS,
    requestPropertyName: 'perIpRate', standardHeaders: false, legacyHeaders: false,
    validate: { xForwardedForHeader: config.TRUST_PROXY !== false },
    handler: rateHandler('ip')
  })
  const global = rateLimit({
    windowMs: 1000, limit: config.GLOBAL_RATE_LIMIT_PER_SECOND,
    requestPropertyName: 'globalRate', keyGenerator: () => 'global',
    standardHeaders: false, legacyHeaders: false,
    handler: rateHandler('global')
  })
  let active = 0
  const concurrencyAndDeadline = (req, res, next) => {
    if (active >= config.MAX_CONCURRENT_REQUESTS) {
      logger.warn('Concurrent request limit exceeded')
      res.set('Connection', 'close')
      return sendError(req, res, 503, -32003, 'Server is busy.', 1)
    }
    active++
    const timer = setTimeout(() => {
      logger.warn('Request deadline exceeded')
      if (res.headersSent) return res.destroy()
      res.set('Connection', 'close')
      sendError(req, res, 504, -32004, 'Request deadline exceeded.', 1)
    }, config.REQUEST_TIMEOUT_MS)
    res.once('close', () => {
      clearTimeout(timer)
      active--
    })
    next()
  }
  return [global, perIp, concurrencyAndDeadline]
}

export function httpErrors(logger) {
  return (error, req, res, _next) => {
    if (res.writableEnded || res.destroyed) return
    if (res.headersSent) return res.destroy()
    const expected = {
      'entity.too.large': [413, -32000, 'Request body exceeds the size limit.'],
      'entity.parse.failed': [400, -32700, 'Invalid JSON.'],
      'encoding.unsupported': [415, -32000, 'Unsupported content encoding.'],
      'charset.unsupported': [415, -32000, 'Unsupported character encoding.'],
      'request.aborted': [400, -32600, 'Request body was interrupted.'],
      'request.size.invalid': [400, -32600, 'Invalid request body size.']
    }
    const details = expected[error.type]
    if (details) logger.warn({ status: details[0] }, 'HTTP request validation failed')
    else logger.error('HTTP request failed')
    if (!res.destroyed) sendError(req, res, ...(details ?? [500, -32603, 'Internal server error.']))
  }
}
