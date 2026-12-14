import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client'
import { listen, rpc } from './fixtures.js'

async function clientFor(t, url, mode = 'legacy') {
  const client = new Client({ name: 'fictional-profile-tests', version: '1.0.0' }, { versionNegotiation: { mode } })
  const transport = new StreamableHTTPClientTransport(new URL(url + '/mcp'))
  await client.connect(transport)
  t.after(() => client.close())
  assert.equal(transport.sessionId, undefined)
  return client
}

const examples = {
  get_profile: [{}, 'name'],
  get_bio: [{ length: 'long' }, 'bio'],
  get_resume: [{}, 'url'],
  get_experience: [{}, 'experience'],
  get_company_experience: [{ company: 'northstar' }, 'projects'],
  get_achievements: [{}, 'achievements'],
  get_skills: [{ category: 'technical' }, 'skills'],
  search_experience: [{ query: 'field mapping' }, 'results'],
  get_case_studies: [{}, 'caseStudies'],
  get_case_study: [{ id: 'field-mapping-case' }, 'outcome'],
  get_education: [{}, 'education'],
  get_certifications: [{}, 'certifications'],
  get_patents: [{}, 'patents'],
  get_testimonials: [{}, 'testimonials'],
  get_job_preferences: [{}, 'roles'],
  get_contact: [{}, 'email'],
  get_full_profile: [{}, 'profile']
}

for (const [name, mode] of [['legacy initialization', 'legacy'], ['modern discovery', { pin: '2026-07-28' }]]) {
  test(`${name} exposes and invokes all 17 read-only tools`, async t => {
    const { url } = await listen(t)
    const client = await clientFor(t, url, mode)
    const capabilities = client.getServerCapabilities()
    assert.ok(capabilities.tools)
    assert.equal(capabilities.resources, undefined)
    assert.equal(capabilities.prompts, undefined)
    const { tools } = await client.listTools()
    assert.deepEqual(tools.map(tool => tool.name).sort(), Object.keys(examples).sort())
    for (const tool of tools) {
      assert.equal(tool.annotations.readOnlyHint, true)
      assert.equal(tool.annotations.destructiveHint, false)
      assert.equal(tool.inputSchema.type, 'object')
      assert.equal(tool.outputSchema.type, 'object')
      const [args, key] = examples[tool.name]
      const result = await client.callTool({ name: tool.name, arguments: args })
      assert.ok(!result.isError, JSON.stringify(result))
      assert.ok(result.structuredContent[key], tool.name)
    }
  })
}

test('filters, search result cap, invalid arguments and missing records', async t => {
  const { url } = await listen(t, { MAX_SEARCH_RESULTS: '1' })
  const client = await clientFor(t, url)
  const call = (name, args) => client.callTool({ name, arguments: args })
  const company = await call('get_company_experience', { company: 'NORTHSTAR CLOUD' })
  assert.equal(company.structuredContent.experience[0].company.name, 'Northstar Cloud')
  const filtered = await call('get_experience', { skill: 'analytics', role: 'manager', domain: 'customer' })
  assert.equal(filtered.structuredContent.experience[0].companyId, 'cedarline')
  const capped = await call('search_experience', { query: 'product strategy' })
  assert.equal(capped.structuredContent.total, 2)
  assert.equal(capped.structuredContent.results.length, 1)
  assert.equal(capped.structuredContent.truncated, true)
  const keywords = await call('search_experience', { query: 'activation mapping' })
  assert.equal(keywords.structuredContent.results[0].companyId, 'northstar')
  const missing = await call('get_case_study', { id: 'nonexistent' })
  assert.equal(missing.isError, true)
  assert.equal(missing.structuredContent.error.code, 'NOT_FOUND')
  for (const args of [{ length: 'novel' }, { length: 'short', arbitrary: 'x' }]) {
    assert.equal((await call('get_bio', args)).isError, true)
  }
  assert.equal((await call('search_experience', { query: 'x'.repeat(121) })).isError, true)
  assert.equal((await call('get_bio', {})).structuredContent.length, 'short')
  assert.equal((await call('get_experience', { company: 'missing' })).structuredContent.experience.length, 0)
})

test('MCP is uncached and HTTP rejects long-lived and write methods', async t => {
  const { url } = await listen(t)
  const initialize = await rpc(url, {
    method: 'initialize', params: { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'test', version: '1' } }
  })
  assert.equal(initialize.status, 200)
  assert.equal(initialize.headers.get('cache-control'), 'no-store')
  assert.equal(initialize.headers.get('mcp-session-id'), null)
  assert.match(await initialize.text(), /me-myself-and-nihar-mcp/)
  for (const method of ['GET', 'PUT', 'DELETE']) {
    assert.equal((await fetch(url + '/mcp', { method })).status, 405)
  }
  const unsupported = await rpc(url, { method: 'subscriptions/listen' })
  assert.equal(unsupported.status, 404)
  const client = await clientFor(t, url)
  await assert.rejects(client.callTool({ name: 'update_profile', arguments: { name: 'Changed' } }))
})
