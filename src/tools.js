import { McpServer } from '@modelcontextprotocol/server'
import { z } from 'zod'
import { fullProfileSchema, id, publicFields } from './schemas.js'

const query = z.string().trim().min(1).max(120)
const annotations = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false }
const normalize = value => value.normalize('NFKC').toLowerCase()
const matches = (value, filter) => !filter || normalize(value).includes(normalize(filter))
const same = (value, filter) => normalize(value) === normalize(filter)
const keywords = (value, query) => !query || normalize(query).split(/\s+/).every(word => value.includes(word))
const index = entries => new Map(entries.map(entry => [entry.id, entry]))

export function createToolDefinitions(data, maxSearchResults) {
  const companies = index(data.companies)
  const skills = index(data.skills)
  const projects = index(data.projects)
  const achievements = index(data.achievements)
  const studies = index(data.caseStudies)
  const companyMatches = (entry, filter) => {
    const company = companies.get(entry.companyId)
    return !filter || same(company.id, filter) || same(company.name, filter)
  }
  const skillMatches = (entry, filter) => !filter || entry.skillIds.some(key => {
    return same(key, filter) || same(skills.get(key).name, filter)
  })
  const domainMatches = (entry, filter) => matches(companies.get(entry.companyId).domain, filter)
  const associated = entry => entry.skillIds.map(key => skills.get(key).name)
  const searchable = (entry, details) => normalize([
    companies.get(entry.companyId).name, companies.get(entry.companyId).domain,
    ...associated(entry), ...details
  ].join(' '))
  const metricsText = achievement => achievement.metrics.map(metric => metric.name).join(' ')
  const experienceText = new Map(data.experience.map(entry => [
    entry.id, searchable(entry, [
      entry.role, entry.department, entry.summary, ...entry.responsibilities,
      ...entry.projectIds.flatMap(key => [projects.get(key).name, projects.get(key).summary]),
      ...entry.achievementIds.flatMap(key => [achievements.get(key).title, achievements.get(key).description, metricsText(achievements.get(key))]),
      ...entry.caseStudyIds.flatMap(key => [studies.get(key).title, studies.get(key).summary])
    ])
  ]))
  const profile = publicFields.profile.omit({ shortBio: true, longBio: true, resume: true, contact: true })
    .extend({ fictional: z.boolean(), links: publicFields.links })
  const employment = publicFields.experience.element.extend({ company: publicFields.companies.element })
  const withCompany = entry => ({ ...entry, company: companies.get(entry.companyId) })
  const filters = { company: query.optional(), skill: query.optional(), domain: query.optional() }
  const workFilters = { ...filters, role: query.optional() }
  const filterEntries = (entries, args) => entries.filter(entry => companyMatches(entry, args.company)
    && skillMatches(entry, args.skill) && domainMatches(entry, args.domain)
    && (!args.role || matches(entry.role, args.role)))
  const filterWork = (args, search) => filterEntries(data.experience, args)
    .filter(entry => keywords(experienceText.get(entry.id), search))
  const companyOutput = z.object({ company: publicFields.companies.element, experience: z.array(employment), projects: publicFields.projects })
  const { shortBio, longBio, resume, contact, ...basicProfile } = data.profile

  return [
    ['get_profile', 'Get the candidate’s name, headline, city, country and professional links.', {}, profile,
      () => ({ ...basicProfile, fictional: data.fictional, links: data.links })],
    ['get_bio', 'Get the candidate’s short or long professional biography. Defaults to short.',
      { length: z.enum(['short', 'long']).default('short') }, z.object({ length: z.enum(['short', 'long']), bio: z.string() }),
      ({ length }) => ({ length, bio: length === 'long' ? longBio : shortBio })],
    ['get_resume', 'Get the public résumé URL, format and optional update date.', {}, publicFields.profile.shape.resume, () => resume],
    ['get_experience', 'List jobs newest first. Filter by exact company or skill name/ID, or a partial role or domain.',
      workFilters, z.object({ experience: z.array(employment) }),
      args => ({ experience: filterWork(args).map(withCompany) })],
    ['get_company_experience', 'Look up a company by exact name or ID and retrieve its jobs and projects.',
      { company: query }, companyOutput, ({ company }) => {
        const found = data.companies.find(entry => same(entry.id, company) || same(entry.name, company))
        if (!found) return null
        return { company: found, experience: filterWork({ company: found.id }).map(withCompany), projects: data.projects.filter(entry => entry.companyId === found.id) }
      }],
    ['get_achievements', 'List measurable outcomes and available evidence. Filter by company, skill, domain or keywords.',
      { ...filters, keyword: query.optional() }, z.object({ achievements: publicFields.achievements }),
      args => ({ achievements: filterEntries(data.achievements, args)
        .filter(entry => keywords(searchable(entry, [entry.title, entry.description, metricsText(entry)]), args.keyword)) })],
    ['get_skills', 'List technical, product or domain skills. Filter by category or text keyword.',
      { category: publicFields.skills.element.shape.category.optional(), keyword: query.optional() },
      z.object({ skills: publicFields.skills }),
      args => ({ skills: data.skills.filter(entry => (!args.category || entry.category === args.category)
        && keywords(normalize(`${entry.name} ${entry.description}`), args.keyword)) })],
    ['search_experience', 'Find jobs containing all query words across roles, responsibilities, companies and related work. Returns newest matches first.',
      { ...workFilters, query }, z.object({ results: z.array(employment).max(maxSearchResults), total: z.number().int().nonnegative(), truncated: z.boolean() }),
      args => {
        const found = filterWork(args, args.query)
        return { results: found.slice(0, maxSearchResults).map(withCompany), total: found.length, truncated: found.length > maxSearchResults }
      }],
    ['get_case_studies', 'List case study summaries and IDs. Filter by company, skill, domain or keywords.',
      { ...filters, keyword: query.optional() },
      z.object({ caseStudies: z.array(publicFields.caseStudies.element.pick({ id: true, companyId: true, title: true, summary: true, url: true })) }),
      args => ({ caseStudies: filterEntries(data.caseStudies, args)
        .filter(entry => keywords(searchable(entry, [entry.title, entry.summary, entry.problem, entry.approach, entry.outcome]), args.keyword))
        .map(({ id, companyId, title, summary, url }) => ({ id, companyId, title, summary, url })) })],
    ['get_case_study', 'Get one case study by ID, including its problem, approach, outcome and evidence.',
      { id }, publicFields.caseStudies.element, ({ id }) => studies.get(id)],
    ['get_education', 'List educational qualifications and institutions.', {}, z.object({ education: publicFields.education }), () => ({ education: data.education })],
    ['get_certifications', 'List professional certifications and their dates.', {}, z.object({ certifications: publicFields.certifications }), () => ({ certifications: data.certifications })],
    ['get_patents', 'List public patent and application information.', {}, z.object({ patents: publicFields.patents }), () => ({ patents: data.patents })],
    ['get_testimonials', 'List public recommendations, optionally for an exact company name or ID.',
      { company: query.optional() }, z.object({ testimonials: publicFields.testimonials }),
      ({ company }) => ({ testimonials: data.testimonials.filter(entry => !company || (entry.companyId && companyMatches(entry, company))) })],
    ['get_job_preferences', 'Get preferred roles, locations, domains, work arrangements and employment types.',
      {}, publicFields.preferences, () => data.preferences],
    ['get_contact', 'Get the explicitly public professional email or contact page.', {}, publicFields.profile.shape.contact, () => contact],
    ['get_full_profile', 'Get the complete public profile, including related records and data metadata.', {}, fullProfileSchema, () => data]
  ]
}

export function createMcpServer(definitions, logger, version) {
  const server = new McpServer({ name: 'me-myself-and-nihar-mcp', version }, { logger: {}, maxToolInputElements: 12 })
  for (const [name, description, input, outputSchema, run] of definitions) {
    const schema = z.strictObject(input)['~standard']
    const inputSchema = {
      '~standard': {
        ...schema,
        validate(value) {
          const result = schema.validate(value)
          if (result.issues) {
            logger.warn({ tool: name }, 'MCP tool argument validation failed')
            return { issues: [{ message: 'Arguments do not match the tool input schema.' }] }
          }
          return result
        }
      }
    }
    server.registerTool(name, { description, inputSchema, outputSchema, annotations }, args => {
      logger.info({ tool: name }, 'MCP tool invocation')
      try {
        const result = run(args)
        if (!result) return toolError('NOT_FOUND', 'No matching public record was found.')
        const structuredContent = outputSchema.parse(result)
        if (Buffer.byteLength(JSON.stringify(structuredContent)) > 256 * 1024) {
          return toolError('RESULT_TOO_LARGE', 'The result exceeds the size limit. Narrow the filters.')
        }
        return { structuredContent }
      } catch {
        logger.error({ tool: name }, 'MCP tool execution failed')
        return toolError('INTERNAL_ERROR', 'The tool could not complete the request.')
      }
    })
  }
  return server
}

function toolError(code, message) {
  const error = { error: { code, message } }
  return { isError: true, structuredContent: error, content: [{ type: 'text', text: JSON.stringify(error) }] }
}
