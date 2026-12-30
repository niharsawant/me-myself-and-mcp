import assert from 'node:assert/strict'
import { readFile, writeFile } from 'node:fs/promises'
import { test } from 'node:test'
import { setupData } from '../scripts/setup-data.js'
import { readConfig } from '../src/config.js'
import { loadData } from '../src/data.js'
import { fileNames } from '../src/schemas.js'
import { fixtureDirectory, loadExamples, revise } from './fixtures.js'

test('examples cover every category and employment history is sorted', async () => {
  const data = await loadExamples()
  assert.equal(data.fictional, true)
  assert.equal(data.profile.name, 'Alex Morgan')
  for (const key of Object.keys(fileNames)) {
    assert.ok(data[key])
    if (Array.isArray(data[key])) assert.ok(data[key].length)
  }
  for (const key of ['companies', 'experience', 'projects', 'achievements', 'caseStudies']) assert.ok(data[key].length > 1)
  assert.ok(data.experience[0].startDate > data.experience[1].startDate)
  assert.ok(data.achievements.every(entry => entry.metrics.some(metric => metric.baseline !== undefined)))
})

test('setup copies fiction and skips every existing file without changing bytes', async t => {
  const directory = await fixtureDirectory(t, { populate: false })
  const profile = new URL('profile.json', directory)
  const marker = 'existing public file bytes'
  await writeFile(profile, marker)
  const messages = []
  await setupData(directory, message => messages.push(message))
  assert.equal(await readFile(profile, 'utf8'), marker)
  assert.equal(messages.filter(message => message.startsWith('Copied fictional')).length, Object.keys(fileNames).length - 1)
  assert.ok(messages.includes('Skipped existing profile.json'))
  await setupData(directory, message => assert.match(message, /^Skipped existing /))
})

test('missing files and malformed JSON get actionable diagnostics', async t => {
  const missing = await fixtureDirectory(t, { populate: false })
  await assert.rejects(loadData({ directory: missing }), /Missing .+\.json.*setup:data/)
  const directory = await fixtureDirectory(t)
  await writeFile(new URL('profile.json', directory), '{invalid')
  await assert.rejects(loadData({ directory }), /profile\.json contains invalid JSON/)
})

test('schema rejects invalid dates, types and unsafe URL schemes', async t => {
  const directory = await fixtureDirectory(t)
  await revise(directory, 'profile.json', doc => {
    doc.data.resume.url = 'file:///somewhere'
    doc.data.resume.updated = '2026-02-30'
    doc.data.name = 42
  })
  await assert.rejects(loadData({ directory }), error => {
    for (const path of ['resume.url', 'resume.updated', 'data.name']) assert.ok(error.message.includes(path))
    return true
  })
  await revise(directory, 'profile.json', doc => {
    doc.data.resume.url = 'https://alex.example.com/resume'
    doc.data.resume.updated = '2026-02-28'
    doc.data.name = 'Alex Morgan'
  })
  await revise(directory, 'experience.json', doc => { doc.data[0].endDate = '2020-01' })
  await assert.rejects(loadData({ directory }), /experience\.json.*endDate/)
})

test('referential integrity detects missing, duplicate and wrong-company records', async t => {
  const directory = await fixtureDirectory(t)
  await revise(directory, 'experience.json', doc => { doc.data[0].skillIds.push('missing-skill') })
  await assert.rejects(loadData({ directory }), /missing missing-skill in skills\.json/)
  await revise(directory, 'experience.json', doc => {
    doc.data[0].skillIds.pop()
    doc.data[0].projectIds = doc.data[1].projectIds
  })
  await assert.rejects(loadData({ directory }), /from a different company/)
  await revise(directory, 'skills.json', doc => { doc.data.push(doc.data[0]) })
  await assert.rejects(loadData({ directory }), /skills\.json has duplicate ID/)
})

test('production rejects fictional and mixed datasets', async t => {
  const directory = await fixtureDirectory(t)
  for (const name of Object.values(fileNames).filter(name => name !== 'skills.json')) {
    await revise(directory, name, doc => { doc.fictional = false })
  }
  await assert.rejects(loadData({ directory, production: true }), /Production startup refused fictional data/)
})

test('configuration validates limits, URLs, origins, log levels and trusted networks', () => {
  const defaults = readConfig({})
  assert.equal(defaults.TRUST_PROXY, false)
  assert.equal(defaults.MAX_REQUEST_BODY_SIZE, 32768)
  assert.equal(defaults.GLOBAL_RATE_LIMIT_PER_SECOND, 20)
  assert.deepEqual(readConfig({ TRUST_PROXY: '127.0.0.1/32, ::1' }).TRUST_PROXY, ['127.0.0.1/32', '::1'])
  for (const [name, value] of [
    ['TRUST_PROXY', 'true'], ['TRUST_PROXY', '127.0.0.1/99'], ['MAX_SEARCH_RESULTS', '0'],
    ['RATE_LIMIT_MAX_REQUESTS', 'seven'], ['MAX_REQUEST_BODY_SIZE', '2gb'], ['PUBLIC_BASE_URL', 'https://user@profile.example'],
    ['ALLOWED_ORIGINS', '*'], ['REQUEST_TIMEOUT_MS', '-1'], ['PORT', '65536'], ['LOG_LEVEL', 'verbose']
  ]) assert.throws(() => readConfig({ [name]: value }), new RegExp(name))
})
