const compact = object => Object.fromEntries(Object.entries(object).filter(([, value]) => value !== undefined && value !== null))
const escapeMd = value => String(value).replace(/[\\`*_{}\[\]<>#|]/g, '\\$&').replace(/\r?\n/g, ' ')

function jsonResume(data) {
  const { profile, companies, projects, experience, education, certifications, skills, testimonials, links } = data
  const companyIndex = new Map(companies.map(company => [company.id, company]))
  return {
    basics: compact({
      name: profile.name, label: profile.headline, email: profile.contact.email,
      url: profile.contact.contactUrl, summary: profile.longBio,
      location: compact({ city: profile.city, countryCode: profile.countryCode }),
      profiles: links.map(link => ({ network: link.label, url: link.url }))
    }),
    work: experience.map(entry => {
      const company = companyIndex.get(entry.companyId)
      return compact({ name: company.name, position: entry.role, url: company.website, location: entry.location,
        startDate: entry.startDate, endDate: entry.endDate, summary: entry.summary,
        highlights: entry.responsibilities })
    }),
    education: education.map(entry => compact({
      institution: entry.institution, url: entry.url, area: entry.field, studyType: entry.qualification,
      startDate: entry.startDate, endDate: entry.endDate
    })),
    certificates: certifications.map(entry => compact({
      name: entry.name, date: entry.issued, expiryDate: entry.expires, issuer: entry.issuer, url: entry.url
    })),
    skills: ['technical', 'product', 'domain'].map(category => ({
      name: category, keywords: skills.filter(skill => skill.category === category).map(skill => skill.name)
    })).filter(group => group.keywords.length),
    projects: projects.map(entry => ({
      name: entry.name, summary: entry.summary, entity: companyIndex.get(entry.companyId).name,
      keywords: entry.skillIds.map(key => skills.find(skill => skill.id === key).name)
    })),
    references: testimonials.map(entry => ({ name: entry.author, reference: entry.quote, relationship: entry.relationship })),
    ...(data.fictional ? { custom: { 'me-myself-and-nihar-mcp': { fictional: true } } } : {})
  }
}

function markdown(data) {
  const { profile, companies, experience, projects, achievements, skills, caseStudies,
    education, certifications, patents, testimonials, preferences, links } = data
  const companyNames = new Map(companies.map(company => [company.id, company.name]))
  const md = escapeMd
  const url = value => `<${new URL(value).href.replace(/[<>]/g, character => encodeURIComponent(character))}>`
  const evidence = entry => entry.evidenceUrls?.map(url).join(' ') ?? ''
  const section = (heading, lines) => lines.length ? `## ${heading}\n\n${lines.join('\n')}\n` : ''
  const bullets = values => values.map(value => `- ${md(value)}`).join('\n')
  return [
    `# ${md(profile.name)}`,
    data.fictional ? '**Fictional example profile.**' : '',
    `${md(profile.headline)} · ${md(profile.city)}, ${md(profile.country)}`,
    md(profile.longBio),
    `Résumé (${md(profile.resume.format)}) — ${url(profile.resume.url)}`,
    section('Experience', experience.map(entry => [
      `### ${md(entry.role)} at ${md(companyNames.get(entry.companyId))}`,
      `${entry.startDate} to ${entry.endDate ?? 'present'} · ${md(entry.employmentType)}`,
      md(entry.summary), bullets(entry.responsibilities), ''
    ].join('\n'))),
    section('Projects', projects.map(entry => `- **${md(entry.name)}** (${md(companyNames.get(entry.companyId))}) — ${md(entry.summary)} ${evidence(entry)}`)),
    section('Achievements', achievements.map(entry => [
      `### ${md(entry.title)}`, md(entry.description),
      ...entry.metrics.map(metric => `- ${md(metric.name)}: ${metric.baseline === undefined ? '' : `${metric.baseline} → `}${metric.value} ${md(metric.unit)}${metric.period ? ` (${md(metric.period)})` : ''}`),
      evidence(entry), ''
    ].join('\n'))),
    section('Skills', skills.map(entry => `- **${md(entry.name)}** (${entry.category}) — ${md(entry.description)}`)),
    section('Case studies', caseStudies.map(entry => [
      `### ${md(entry.title)}`, md(entry.summary), `- Problem — ${md(entry.problem)}`,
      `- Approach — ${md(entry.approach)}`, `- Outcome — ${md(entry.outcome)}`,
      entry.url ? url(entry.url) : '', evidence(entry), ''
    ].join('\n'))),
    section('Education', education.map(entry => `- ${md(entry.qualification)} in ${md(entry.field)}, ${md(entry.institution)}${entry.endDate ? ` (${entry.endDate})` : ''}`)),
    section('Certifications', certifications.map(entry => `- ${md(entry.name)}, ${md(entry.issuer)} (${entry.issued})${entry.url ? ` ${url(entry.url)}` : ''}`)),
    section('Patents', patents.map(entry => `- ${md(entry.title)} (${md(entry.publicationNumber)}, ${md(entry.status)}) — ${md(entry.summary)}`)),
    section('Testimonials', testimonials.map(entry => `- “${md(entry.quote)}” — ${md(entry.author)}, ${md(entry.relationship)}`)),
    section('Career preferences', [
      ...[['Roles', 'roles'], ['Locations', 'locations'], ['Work arrangements', 'workArrangements'],
        ['Domains', 'domains'], ['Employment', 'employmentTypes']].filter(([, key]) => preferences[key].length)
        .map(([label, key]) => `- ${label} — ${preferences[key].map(md).join(', ')}`),
      preferences.summary ? md(preferences.summary) : ''
    ]),
    section('Professional links and contact', [
      ...links.map(link => `- ${md(link.label)} — ${url(link.url)}`),
      profile.contact.email ? `- Email — ${md(profile.contact.email)}` : '',
      profile.contact.contactUrl ? `- Contact page — ${url(profile.contact.contactUrl)}` : ''
    ]),
    `Updated ${data.lastUpdated}`
  ].filter(Boolean).join('\n\n') + '\n'
}

export function publicRepresentations(data, baseUrl) {
  const absolute = path => new URL(path, baseUrl).href
  const index = [
    `# ${escapeMd(data.profile.name)}`, '',
    `> ${data.fictional ? 'Fictional example profile. ' : ''}${escapeMd(data.profile.headline)}`, '',
    '## Public profile', '',
    `- [Public profile JSON](${absolute('/profile.json')}): Complete structured professional data.`,
    `- [JSON Resume](${absolute('/resume.json')}): Résumé data for JSON Resume-compatible tools.`,
    `- [Profile Markdown](${absolute('/profile.md')}): Readable professional profile.`, '',
    '## Model Context Protocol', '',
    `- [MCP endpoint](${absolute('/mcp')}): Connect using an MCP client with Streamable HTTP.`, ''
  ].join('\n')
  return {
    '/profile.json': ['application/json', JSON.stringify(data)],
    '/resume.json': ['application/json', JSON.stringify(jsonResume(data))],
    '/profile.md': ['text/markdown', markdown(data)],
    '/llms.txt': ['text/plain', index]
  }
}
