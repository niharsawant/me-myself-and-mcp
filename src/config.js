import { isIP } from 'node:net'
import { z } from 'zod'

const integer = (fallback, max, min = 1) => z.string().regex(/^\d+$/).transform(Number)
  .pipe(z.number().int().min(min).max(max)).prefault(String(fallback))
const httpUrl = z.url({ protocol: /^https?$/ }).refine(value => {
  const url = URL.parse(value)
  return url && !url.username && !url.password && !url.search && !url.hash && url.pathname === '/'
}, 'Expected an HTTP(S) origin without a path, query or credentials').transform(value => new URL(value).origin)
const delimited = z.string().default('').transform(value => value.split(',').map(item => item.trim()).filter(Boolean))
const proxyNetwork = z.string().refine(value => {
  const [address, bits, extra] = value.split('/')
  const version = isIP(address)
  return version && extra === undefined && (bits === undefined || (/^\d+$/.test(bits) && Number(bits) <= (version === 4 ? 32 : 128)))
})
const size = z.string().regex(/^\d+(?:b|kb)?$/i).transform(value => {
  return Number.parseInt(value, 10) * (value.toLowerCase().endsWith('kb') ? 1024 : 1)
}).pipe(z.number().int().min(256).max(1024 * 1024))

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  HOST: z.string().refine(value => isIP(value) || /^[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?$/i.test(value)).default('127.0.0.1'),
  PORT: integer(3000, 65535, 0),
  PUBLIC_BASE_URL: httpUrl.prefault('http://localhost:3000'),
  ALLOWED_ORIGINS: delimited.pipe(z.array(httpUrl)),
  RATE_LIMIT_WINDOW_MS: integer(60000, 3600000),
  RATE_LIMIT_MAX_REQUESTS: integer(120, 100000),
  GLOBAL_RATE_LIMIT_PER_SECOND: integer(20, 100000),
  MAX_CONCURRENT_REQUESTS: integer(20, 1000),
  MAX_REQUEST_BODY_SIZE: size.prefault('32kb'),
  REQUEST_TIMEOUT_MS: integer(5000, 60000),
  MAX_SEARCH_RESULTS: integer(20, 150),
  TRUST_PROXY: z.union([z.literal('false').transform(() => false), delimited.pipe(z.array(proxyNetwork).min(1))]).default(false),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info')
})

export function readConfig(env = process.env) {
  const result = schema.safeParse(env)
  if (!result.success) {
    throw new Error(`Invalid configuration. Check these variables against .env.example: ${result.error.issues.map(issue => issue.path.join('.')).join(', ')}.`)
  }
  return result.data
}
