import assert from 'node:assert/strict'
import { CLIENT_CAPABILITIES_META_KEY, PROTOCOL_VERSION_META_KEY } from '@modelcontextprotocol/client'
import { performance } from 'node:perf_hooks'
import { setTimeout as delay } from 'node:timers/promises'
import { exampleDirectory } from './setup-data.js'
import { readConfig } from '../src/config.js'
import { loadData } from '../src/data.js'
import { startServer } from '../src/server.js'

const data = await loadData({ directory: exampleDirectory })
const config = readConfig({ PORT: '0', LOG_LEVEL: 'silent' })
const protocolVersion = '2026-07-28'
for (const [phase, count, interval] of [['paced', 10, 50], ['burst', 100, 0]]) {
  const { server, close } = await startServer({ data, config })
  try {
    const url = `http://127.0.0.1:${server.address().port}/mcp`
    const cpuStart = process.cpuUsage()
    const rssStart = process.memoryUsage.rss()
    const started = performance.now()
    const results = await Promise.all(Array.from({ length: count }, async (_, id) => {
      if (interval) await delay(id * interval)
      const begin = performance.now()
      const response = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json', Accept: 'application/json, text/event-stream',
          'MCP-Protocol-Version': protocolVersion, 'Mcp-Method': 'tools/call', 'Mcp-Name': 'search_experience'
        },
        body: JSON.stringify({
          jsonrpc: '2.0', id, method: 'tools/call',
          params: {
            name: 'search_experience', arguments: { query: 'field mapping' },
            _meta: { [PROTOCOL_VERSION_META_KEY]: protocolVersion, [CLIENT_CAPABILITIES_META_KEY]: {} }
          }
        }),
        signal: AbortSignal.timeout(7000)
      })
      const payload = await response.json()
      if (response.ok) assert.equal(payload.result.structuredContent.total, 1)
      else assert.ok(response.headers.has('retry-after'), JSON.stringify(payload))
      return { status: response.status, elapsed: performance.now() - begin }
    }))
    const latencies = results.map(result => result.elapsed).sort((first, second) => first - second)
    const statuses = Object.groupBy(results, result => result.status)
    const cpu = process.cpuUsage(cpuStart)
    console.log(JSON.stringify({
      phase, requests: count, statuses: Object.fromEntries(Object.entries(statuses).map(([code, values]) => [code, values.length])),
      durationMs: Math.round(performance.now() - started), p95Ms: Math.round(latencies[Math.ceil(count * 0.95) - 1]),
      processCpuMs: Math.round((cpu.user + cpu.system) / 1000), processRssChangeBytes: process.memoryUsage.rss() - rssStart
    }))
    assert.ok(Object.keys(statuses).every(status => ['200', '429', '503'].includes(status)))
    assert.ok(statuses[200]?.length)
    if (phase === 'paced') assert.equal(statuses[200].length, count)
    else assert.ok(statuses[429]?.length)
  } finally {
    await close()
  }
}
