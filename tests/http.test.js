import assert from 'node:assert/strict'
import { request } from 'node:http'
import { once } from 'node:events'
import { setTimeout as delay } from 'node:timers/promises'
import { test } from 'node:test'
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client'
import { loadData } from '../src/data.js'
import { fixtureDirectory, listen, revise, rpc } from './fixtures.js'

test('public exports use the same allowlisted data and cache headers', async t => {
  const directory = await fixtureDirectory(t)
  const hidden = 'private-test-marker'
  await revise(directory, 'profile.json', doc => {
    doc.data.dateOfBirth = hidden
    doc.data.contact.phone = hidden
    doc.data.resume.privateNotes = hidden
  })
  await revise(directory, 'achievements.json', doc => { doc.data[0].metrics[0].confidential = hidden })
  await revise(directory, 'experience.json', doc => { doc.data[0].privateResponsibility = hidden })
  await revise(directory, 'testimonials.json', doc => { doc.data[0].referenceEmail = hidden })
  const { url } = await listen(t, { PUBLIC_BASE_URL: 'https://profile.example' }, await loadData({ directory }))
  const representations = {}
  for (const [path, type] of [
    ['/profile.json', 'application/json'], ['/resume.json', 'application/json'],
    ['/profile.md', 'text/markdown'], ['/llms.txt', 'text/plain']
  ]) {
    const result = await fetch(url + path)
    assert.equal(result.status, 200)
    assert.ok(result.headers.get('content-type').startsWith(type))
    assert.equal(result.headers.get('cache-control'), 'public, max-age=300')
    assert.equal(result.headers.get('x-profile-fictional'), 'true')
    assert.equal(result.headers.get('x-content-type-options'), 'nosniff')
    assert.ok(result.headers.get('etag'))
    const text = await result.text()
    assert.ok(!text.includes(hidden))
    representations[path] = text
    const unchanged = await fetch(url + path, { headers: { 'If-None-Match': result.headers.get('etag'), 'Cache-Control': 'max-age=0' } })
    assert.equal(unchanged.status, 304)
  }
  const profile = JSON.parse(representations['/profile.json'])
  const resume = JSON.parse(representations['/resume.json'])
  assert.equal(profile.profile.name, resume.basics.name)
  assert.equal(resume.basics.location.countryCode, 'CA')
  assert.equal(resume.work[0].name, 'Northstar Cloud')
  assert.match(representations['/profile.md'], /45 minutes/)
  assert.match(representations['/llms.txt'], /https:\/\/profile\.example\/mcp/)
  assert.equal((await fetch(url + '/data/profile.json')).status, 404)
  assert.equal((await fetch(url + '/profile.json', { method: 'PATCH' })).status, 405)
  assert.deepEqual(await (await fetch(url + '/health')).json(), { status: 'ok' })

  const client = new Client({ name: 'privacy-test', version: '1' })
  await client.connect(new StreamableHTTPClientTransport(new URL(url + '/mcp')))
  t.after(() => client.close())
  const full = await client.callTool({ name: 'get_full_profile' })
  assert.deepEqual(full.structuredContent, profile)
  const search = await client.callTool({ name: 'search_experience', arguments: { query: hidden } })
  assert.equal(search.structuredContent.total, 0)
})

test('origin and Host allowlists reject hostile requests and allow configured origins', async t => {
  const { url } = await listen(t, { ALLOWED_ORIGINS: 'https://client.example' })
  const bad = await rpc(url, { method: 'ping' }, { Origin: 'https://client.example:8443' })
  assert.equal(bad.status, 403)
  assert.equal((await bad.json()).jsonrpc, '2.0')
  const wrongHost = await new Promise((resolve, reject) => {
    const req = request(url + '/mcp', { headers: { Host: 'elsewhere.example' } }, res => {
      res.resume()
      resolve(res.statusCode)
    })
    req.on('error', reject)
    req.end()
  })
  assert.equal(wrongHost, 403)
  for (const headers of [{}, { Origin: 'https://client.example' }]) {
    const response = await rpc(url, { method: 'ping' }, headers)
    assert.equal(response.status, 200)
    await response.text()
  }
})

test('body size, malformed JSON and content type failures return JSON-RPC errors', async t => {
  const { url } = await listen(t, { MAX_REQUEST_BODY_SIZE: '256' })
  const large = await rpc(url, { method: 'ping', params: { text: 'x'.repeat(300) } })
  assert.equal(large.status, 413)
  assert.equal((await large.json()).jsonrpc, '2.0')
  const invalid = await rpc(url, '{')
  assert.equal(invalid.status, 400)
  assert.equal((await invalid.json()).error.code, -32700)
  const unsupported = await rpc(url, '{}', { 'Content-Type': 'text/plain' })
  assert.equal(unsupported.status, 415)
  const batch = await rpc(url, '[]')
  assert.equal(batch.status, 400)
})

test('per-IP limit ignores spoofed forwarding headers by default', async t => {
  const { url } = await listen(t, { RATE_LIMIT_MAX_REQUESTS: '1' })
  assert.equal((await fetch(url + '/health', { headers: { 'X-Forwarded-For': '192.0.2.1' } })).status, 200)
  const rejected = await rpc(url, { method: 'ping' }, { 'X-Forwarded-For': '192.0.2.2' })
  assert.equal(rejected.status, 429)
  assert.equal(rejected.headers.get('retry-after'), '60')
  assert.equal((await rejected.json()).error.code, -32029)
})

test('forwarding applies only to trusted proxy addresses', async t => {
  const { url } = await listen(t, { RATE_LIMIT_MAX_REQUESTS: '1', TRUST_PROXY: '127.0.0.1/32' })
  for (const [ip, status] of [['192.0.2.1', 200], ['192.0.2.2', 200], ['192.0.2.2', 429]]) {
    const response = await fetch(url + '/health', { headers: { 'X-Forwarded-For': ip } })
    assert.equal(response.status, status)
    if (response.status === 429) assert.equal(response.headers.get('retry-after'), '60')
    await response.text()
  }
  const untrusted = await listen(t, { RATE_LIMIT_MAX_REQUESTS: '1', TRUST_PROXY: '192.0.2.0/24' })
  assert.equal((await fetch(untrusted.url + '/health', { headers: { 'X-Forwarded-For': '192.0.2.1' } })).status, 200)
  assert.equal((await fetch(untrusted.url + '/health', { headers: { 'X-Forwarded-For': '192.0.2.2' } })).status, 429)
})

test('global rate limit spans trusted client IPs', async t => {
  const { url } = await listen(t, { GLOBAL_RATE_LIMIT_PER_SECOND: '2', TRUST_PROXY: '127.0.0.1/32' })
  for (const [suffix, status] of [[1, 200], [2, 200], [3, 429]]) {
    const response = await fetch(url + '/health', { headers: { 'X-Forwarded-For': `192.0.2.${suffix}` } })
    assert.equal(response.status, status)
    if (status === 429) assert.equal(response.headers.get('retry-after'), '1')
    await response.text()
  }
})

test('an incomplete request occupies a slot until its deadline, then the server recovers', async t => {
  const { url, server } = await listen(t, { MAX_CONCURRENT_REQUESTS: '1', REQUEST_TIMEOUT_MS: '400' })
  const accepted = once(server, 'request')
  const slow = request(url + '/mcp', {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'Content-Length': 50 }
  })
  const response = once(slow, 'response')
  t.after(() => slow.destroy())
  slow.write('{')
  await accepted
  await delay(20)
  const overloaded = await rpc(url, { method: 'ping' })
  assert.equal(overloaded.status, 503)
  assert.equal(overloaded.headers.get('retry-after'), '1')
  await overloaded.text()
  const [expired] = await response
  assert.equal(expired.statusCode, 504)
  const chunks = []
  for await (const chunk of expired) chunks.push(chunk)
  assert.equal(JSON.parse(Buffer.concat(chunks)).error.code, -32004)
  assert.equal((await fetch(url + '/health')).status, 200)
})

test('graceful shutdown is idempotent and closes the HTTP listener', async t => {
  const { close, server, url } = await listen(t)
  const response = await fetch(url + '/health')
  assert.equal(response.status, 200)
  await response.text()
  assert.equal(close(), close())
  await close()
  assert.equal(server.listening, false)
  await assert.rejects(fetch(url + '/health'))
})
