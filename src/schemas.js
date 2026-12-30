import { z } from 'zod'

const text = z.string().trim().min(1).max(2000)
const label = text.max(160)
const month = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/)
const url = z.url({ protocol: /^https?$/ }).max(500).refine(value => {
  const parsed = URL.parse(value)
  return parsed && !parsed.username && !parsed.password
}, 'URL must not contain credentials')
export const id = z.string().min(1).max(80).regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/)
const labels = z.array(label).max(30)
const ids = z.array(id).max(50)
const records = schema => z.array(schema).max(150)
const link = z.object({ label, url })
const evidence = z.array(url).max(10).optional()
const record = fields => z.object({ id, ...fields })

const profile = z.object({
  name: label, headline: label, city: label, country: label, countryCode: z.string().regex(/^[A-Z]{2}$/).optional(),
  shortBio: text, longBio: text,
  resume: z.object({ url, format: label, updated: z.iso.date().optional() }),
  contact: z.object({ email: z.email().max(254).optional(), contactUrl: url.optional() })
})
const companies = records(record({ name: label, website: url.optional(), description: text, domain: label }))
const experience = records(record({
  companyId: id, role: label, department: label.optional(), startDate: month,
  endDate: month.nullable(), employmentType: label, location: label.optional(),
  summary: text, responsibilities: z.array(text).min(1).max(20), projectIds: ids,
  achievementIds: ids, caseStudyIds: ids, skillIds: ids
}).refine(entry => !entry.endDate || entry.endDate >= entry.startDate, {
  path: ['endDate'], message: 'End month must be on or after start month'
}))
const projects = records(record({
  companyId: id, name: label, summary: text, skillIds: ids, evidenceUrls: evidence
}))
const skills = records(record({
  name: label, category: z.enum(['technical', 'product', 'domain']), description: text
}))
const achievements = records(record({
  companyId: id, title: label, description: text, skillIds: ids, caseStudyIds: ids,
  metrics: z.array(z.object({ name: label, value: z.number(), unit: label, baseline: z.number().optional(), period: label.optional() })).min(1).max(10),
  evidenceUrls: evidence
}))
const caseStudies = records(record({
  companyId: id, title: label, summary: text, problem: text, approach: text, outcome: text,
  projectId: id.optional(), skillIds: ids, achievementIds: ids, url: url.optional(), evidenceUrls: evidence
}))
const education = records(record({
  institution: label, qualification: label, field: label, startDate: month.optional(), endDate: month.optional(), url: url.optional()
}).refine(entry => !entry.startDate || !entry.endDate || entry.endDate >= entry.startDate, {
  path: ['endDate'], message: 'End month must be on or after start month'
}))
const certifications = records(record({
  name: label, issuer: label, issued: z.iso.date(), expires: z.iso.date().optional(), url: url.optional()
}).refine(entry => !entry.expires || entry.expires >= entry.issued, {
  path: ['expires'], message: 'Expiry must be on or after issue date'
}))
const patents = records(record({
  title: label, jurisdiction: label, publicationNumber: label, status: label,
  published: z.iso.date(), summary: text, url: url.optional()
}))
const testimonials = records(record({
  author: label, relationship: label, quote: text, companyId: id.optional(), url: url.optional()
}))
const preferences = z.object({
  roles: labels, locations: labels, workArrangements: labels, domains: labels,
  employmentTypes: labels, summary: text.optional()
})
const links = z.array(link).max(30)

export const publicFields = {
  profile, companies, experience, projects, skills, achievements, caseStudies,
  education, certifications, patents, testimonials, preferences, links
}
export const fileNames = Object.fromEntries(Object.keys(publicFields).map(key => [
  key, key === 'caseStudies' ? 'case-studies.json' : `${key}.json`
]))
export const fileSchemas = Object.fromEntries(Object.entries(publicFields).map(([key, value]) => [
  key, z.object({ schemaVersion: z.literal(1), lastUpdated: z.iso.date(), fictional: z.boolean(), data: value })
]))
export const fullProfileSchema = z.object({
  schemaVersion: z.literal(1), lastUpdated: z.iso.date(), fictional: z.boolean(), ...publicFields
})
