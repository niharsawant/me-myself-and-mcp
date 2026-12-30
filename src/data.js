import { open } from 'node:fs/promises'
import { fileNames, fileSchemas, fullProfileSchema } from './schemas.js'

export const localDataDirectory = new URL('../data/', import.meta.url)
const maxFileBytes = 256 * 1024
const maxPublicBytes = 256 * 1024

function checkRelationships(data) {
  const indexes = {}
  for (const [key, entries] of Object.entries(data)) {
    if (!Array.isArray(entries) || key === 'links') continue
    const index = new Map()
    for (const entry of entries) {
      if (index.has(entry.id)) throw new Error(`${fileNames[key]} has duplicate ID ${entry.id}`)
      index.set(entry.id, entry)
    }
    indexes[key] = index
  }
  const listTargets = {
    projectIds: 'projects', skillIds: 'skills', achievementIds: 'achievements', caseStudyIds: 'caseStudies'
  }
  for (const [key, index] of Object.entries(indexes)) {
    for (const entry of index.values()) {
      const references = {
        companyId: ['companies', entry.companyId ? [entry.companyId] : []],
        projectId: ['projects', entry.projectId ? [entry.projectId] : []]
      }
      for (const [field, target] of Object.entries(listTargets)) {
        references[field] = [target, entry[field] ?? []]
      }
      for (const [field, [target, values]] of Object.entries(references)) {
        if (new Set(values).size !== values.length) {
          throw new Error(`${fileNames[key]} record ${entry.id} repeats a reference in ${field}`)
        }
        for (const value of values) {
          const related = indexes[target].get(value)
          if (!related) throw new Error(`${fileNames[key]} record ${entry.id} references missing ${value} in ${fileNames[target]}`)
          if (related.companyId && entry.companyId && related.companyId !== entry.companyId) {
            throw new Error(`${fileNames[key]} record ${entry.id} references ${value} from a different company`)
          }
        }
      }
    }
  }
}

async function readDocument(directory, key, filename) {
  let raw
  try {
    const file = await open(new URL(filename, directory), 'r')
    try {
      const buffer = Buffer.alloc(maxFileBytes + 1)
      let length = 0
      while (length < buffer.length) {
        const { bytesRead } = await file.read(buffer, length, buffer.length - length)
        if (!bytesRead) break
        length += bytesRead
      }
      if (length > maxFileBytes) throw new Error('too large')
      raw = buffer.toString('utf8', 0, length)
    } finally {
      await file.close()
    }
  } catch (error) {
    if (error.code === 'ENOENT') throw new Error(`Missing ${filename}. Run npm run setup:data for local examples or supply a public profile file.`)
    throw new Error(`Cannot read ${filename}. Check permissions and the 256 KiB file limit.`)
  }

  let decoded
  try {
    decoded = JSON.parse(raw)
  } catch {
    throw new Error(`${filename} contains invalid JSON. Correct the file and restart.`)
  }
  const result = fileSchemas[key].safeParse(decoded)
  if (!result.success) {
    const issues = result.error.issues.slice(0, 8).map(issue => `${issue.path.join('.') || 'document'} (${issue.code})`)
    throw new Error(`${filename} failed validation at ${issues.join(', ')}. Check src/schemas.js.`)
  }
  return result.data
}

export async function loadData({ directory = localDataDirectory, production = false } = {}) {
  const documents = await Promise.all(Object.entries(fileNames).map(async ([key, filename]) => [
    key, await readDocument(directory, key, filename)
  ]))
  const fictional = documents.some(([, document]) => document.fictional)
  if (production && fictional) {
    throw new Error('Production startup refused fictional data. Replace every example file with reviewed public data.')
  }
  const data = Object.fromEntries(documents.map(([key, document]) => [key, document.data]))
  checkRelationships(data)
  data.experience.sort((first, second) => second.startDate.localeCompare(first.startDate))
  const profile = fullProfileSchema.parse({
    schemaVersion: 1,
    lastUpdated: documents.map(([, document]) => document.lastUpdated).sort().at(-1),
    fictional,
    ...data
  })
  if (Buffer.byteLength(JSON.stringify(profile)) > maxPublicBytes) {
    throw new Error('Public profile exceeds 256 KiB. Shorten the data before starting.')
  }
  return profile
}
