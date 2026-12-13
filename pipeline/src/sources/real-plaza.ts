import type { CandidateEvent, SourceAdapter } from '../types'
import { classifyCategory } from '../core/category'
import { conditionalOrPaid } from '../core/source-page'
import { fetchHtml, sleep } from '../core/http'
import { findLimaDistrict, looksFree } from '../core/gates'
import { dateFromIso, isValidHttpsUrl, normalizeTimeText, timeRangeFromIso } from '../core/text'

interface MallSource {
  slug: string
  name: string
  district: string
}

interface MallEvent {
  id?: unknown
  slug?: unknown
  mallName?: unknown
  eventName?: unknown
  eventTypeName?: unknown
  categoryDescription?: unknown
  eventDescription?: unknown
  schedulers?: unknown
  conditions?: unknown
  images?: unknown
}

interface Schedule {
  eventStart?: unknown
  eventEnd?: unknown
  location?: unknown
  identifier?: unknown
}

const BASE_URL = 'https://realplaza.com'
const MAX_EVENTS = 500
const MALLS: MallSource[] = [
  { slug: 'centro-civico', name: 'Real Plaza Centro Cívico', district: 'Cercado de Lima' },
  { slug: 'guardia-civil', name: 'Real Plaza Guardia Civil', district: 'Chorrillos' },
  { slug: 'primavera', name: 'Real Plaza Primavera', district: 'San Borja' },
  { slug: 'pro', name: 'Real Plaza Pro', district: 'San Martín de Porres' },
  { slug: 'puruchuco', name: 'Real Plaza Puruchuco', district: 'Ate' },
  { slug: 'salaverry', name: 'Real Plaza Salaverry', district: 'Jesús María' },
  { slug: 'santa-clara', name: 'Real Plaza Santa Clara', district: 'Ate' },
]

function value(input: unknown): string {
  return typeof input === 'string' ? input.trim() : ''
}

function record(input: unknown): Record<string, unknown> {
  return input && typeof input === 'object' && !Array.isArray(input) ? input as Record<string, unknown> : {}
}

function flightText(html: string): string {
  return [...html.matchAll(/self\.__next_f\.push\(\[1,("(?:\\.|[^"\\])*")\]\)/g)]
    .map((match) => {
      try { return JSON.parse(match[1]!) as string } catch { return '' }
    })
    .join('')
}

function jsonEnd(source: string, start: number): number {
  const closing: string[] = []
  let quoted = false
  let escaped = false
  for (let index = start; index < source.length; index += 1) {
    const character = source[index]!
    if (quoted) {
      if (escaped) escaped = false
      else if (character === '\\') escaped = true
      else if (character === '"') quoted = false
      continue
    }
    if (character === '"') quoted = true
    else if (character === '[') closing.push(']')
    else if (character === '{') closing.push('}')
    else if (character === ']' || character === '}') {
      if (closing.pop() !== character) return -1
      if (closing.length === 0) return index + 1
    }
  }
  return -1
}

export function realPlazaEventsFromHtml(html: string): MallEvent[] {
  const flight = flightText(html)
  const marker = '"events":['
  const markerIndex = flight.indexOf(marker)
  if (markerIndex < 0) throw new Error('Respuesta RSC de Real Plaza sin lista events reconocible')
  const start = markerIndex + marker.length - 1
  const end = jsonEnd(flight, start)
  if (end < 0) throw new Error('Lista events de Real Plaza incompleta')
  const events: unknown = JSON.parse(flight.slice(start, end))
  if (!Array.isArray(events)) throw new Error('Lista events de Real Plaza inválida')
  return events.map(record) as MallEvent[]
}

function mallFromName(name: string): MallSource | undefined {
  const normalized = name.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
  return MALLS.find((mall) => normalized.includes(mall.slug.replaceAll('-', ' ')))
}

function eventConditions(event: MallEvent): string {
  return (Array.isArray(event.conditions) ? event.conditions : [])
    .map((item) => value(record(item).condition))
    .filter(Boolean)
    .join(' ')
}

function requiresAppRegistration(value: string): boolean {
  return /(?:previa\s+inscrip|inscripci[oó]n\s+obligatoria|registro\s+previo|registra(?:te)?\s+(?:en\s+la\s+)?(?:app|ticket)|descarga\s+(?:la\s+)?app|presenta\s+(?:tu\s+)?ticket)/i.test(value)
}

function imageUrl(event: MallEvent): string | undefined {
  if (!Array.isArray(event.images)) return undefined
  const images = event.images.map(record)
  const image = images.find((item) => item.code === 'WEB_CARD_DESKTOP') ?? images.find((item) => item.code === 'APP_CARD')
  const url = value(image?.url)
  return isValidHttpsUrl(url) ? url : undefined
}

export function parseRealPlazaEvent(event: MallEvent, mall: MallSource): CandidateEvent[] {
  const title = value(event.eventName)
  const description = value(event.eventDescription)
  const eventType = value(event.eventTypeName)
  const slug = value(event.slug)
  if (!title || !description || !slug || !/^\w[\w-]*\/planes-felices\/[^/?#]+$/.test(slug)) return []
  if (/sorteo/i.test(eventType)) return []

  const sourceUrl = new URL(`/${slug}`, BASE_URL).toString()
  const schedules = Array.isArray(event.schedulers) ? event.schedulers.map(record) as Schedule[] : []
  const conditions = eventConditions(event)
  const priceText = `${description} ${conditions}`.trim()
  const candidates: CandidateEvent[] = []
  const seenSchedules = new Set<string>()

  for (const schedule of schedules) {
    const startIso = value(schedule.eventStart)
    const endIso = value(schedule.eventEnd)
    const startDate = dateFromIso(startIso)
    const endDate = dateFromIso(endIso)
    if (!startDate || !endDate || endDate < startDate) continue
    const time = normalizeTimeText(timeRangeFromIso(startIso, endIso)) ?? 'Consultar horario'
    const scheduleLocation = value(schedule.location)
    const locationMall = mallFromName(scheduleLocation)
    const place = /real plaza/i.test(scheduleLocation)
      ? scheduleLocation
      : `${value(event.mallName) || mall.name}${scheduleLocation ? ` · ${scheduleLocation}` : ''}`
    const district = findLimaDistrict(scheduleLocation)
      ?? locationMall?.district
      ?? mallFromName(value(event.mallName))?.district
      ?? mall.district
    const scheduleKey = `${startIso}|${endIso}|${place}`
    if (seenSchedules.has(scheduleKey)) continue
    seenSchedules.add(scheduleKey)

    const requiresRegistration = requiresAppRegistration(priceText)
    const qualityIssues: string[] = []
    if (conditionalOrPaid(priceText)) qualityIssues.push('paid:conditional')
    if (requiresRegistration) qualityIssues.push('registration:unavailable')
    if (time === 'Consultar horario') qualityIssues.push('time:missing')
    candidates.push({
      title,
      description,
      category: classifyCategory(`${title} ${value(event.categoryDescription)}`, 'Familiar'),
      modality: 'Presencial',
      startDate,
      endDate: endDate === startDate ? undefined : endDate,
      time,
      place,
      district,
      organizer: 'Real Plaza',
      source: 'Real Plaza',
      sourceUrl,
      requiresRegistration,
      tags: [],
      imageUrl: imageUrl(event),
      freeSignal: looksFree(priceText),
      priceRaw: conditions || undefined,
      qualityIssues,
      raw: { provenance: 'official', eventMallId: event.id, scheduleId: value(schedule.identifier) },
    })
  }

  return candidates
}

export async function collectRealPlazaEvents(): Promise<CandidateEvent[]> {
  const candidates: CandidateEvent[] = []
  for (const mall of MALLS) {
    await sleep(600)
    const url = `${BASE_URL}/${mall.slug}/planes-felices`
    const events = realPlazaEventsFromHtml(await fetchHtml(url, { browserFallback: true, minIntervalMs: 600 }))
    for (const event of events) candidates.push(...parseRealPlazaEvent(event, mall))
    if (candidates.length > MAX_EVENTS) throw new Error(`[real-plaza] Más de ${MAX_EVENTS} horarios; revisar la respuesta de eventos`)
    console.log(`[real-plaza] ${mall.name}: registros=${events.length} horarios=${candidates.length}`)
  }
  return candidates
}

export const realPlazaSource: SourceAdapter = {
  key: 'real-plaza',
  label: 'Real Plaza — planes felices en Lima',
  collect: collectRealPlazaEvents,
}
