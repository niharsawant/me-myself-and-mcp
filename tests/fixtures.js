import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { exampleDirectory, setupData } from '../scripts/setup-data.js'
import { readConfig } from '../src/config.js'
import { loadData } from '../src/data.js'
import { startServer } from '../src/server.js'

export const loadExamples = () => loadData({ directory: exampleDirectory })

export async function fixtureDirectory(test, { populate = true } = {}) {
  const path = await mkdtemp(join(tmpdir(), 'public-mcp-test-'))
  test.after(() => rm(path, { recursive: true, force: true }))
  const directory = pathToFileURL(path + '/')
  if (populate) await setupData(directory, () => {})
  return directory
}

export async function revise(directory, name, update) {
  const file = new URL(name, directory)
  const document = JSON.parse(await readFile(file, 'utf8'))
  update(document)
  await writeFile(file, JSON.stringify(document))
}

export async function listen(test, overrides = {}, data = undefined) {
  const config = readConfig({ PORT: '0', LOG_LEVEL: 'silent', GLOBAL_RATE_LIMIT_PER_SECOND: '500', ...overrides })
  const instance = await startServer({ config, data: data ?? await loadExamples() })
  test.after(instance.close)
  return { ...instance, url: `http://127.0.0.1:${instance.server.address().port}` }
}

export function rpc(url, message, headers = {}) {
  return fetch(url + '/mcp', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', ...headers },
    body: typeof message === 'string' ? message : JSON.stringify({ jsonrpc: '2.0', id: 1, ...message })
  })
}
