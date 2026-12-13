import * as cheerio from 'cheerio'
import type { CandidateEvent, SourceAdapter } from '../types'
import { classifyCategory } from '../core/category'
import { fetchHtml, sleep } from '../core/http'
import { findLimaDistrict, looksFree } from '../core/gates'
import { isValidHttpsUrl, normalizeTimeText, parseSpanishMonth, toIsoDate } from '../core/text'
import { registrationLink, sameSiteUrl } from '../core/source-page'

const BASE_URL = 'https://agenda.pucp.edu.pe'
const LISTING_URL = `${BASE_URL}/`

function fieldValues(html: string, label: string): string[] {
  const $ = cheerio.load(html)
  return $('.text-field-interno')
    .filter((_, element) => $(element).text().trim().replace(/:$/, '') === label)
    .map((_, element) => $(element).parent().children().not(element).first().text().trim())
    .get()
    .filter(Boolean)
}

function dateKey(value: string): string | undefined {
  const match = value.trim().match(/^(\d{1,2})\s+de\s+([a-záéíóú]+)\s+del\s+(\d{4})$/i)
  if (!match) return undefined
  const month = parseSpanishMonth(match[2]!)
  return month ? toIsoDate(Number(match[3]), month, Number(match[1])) ?? undefined : undefined
}

function districtForVenue(place: string): string | undefined {
  const district = findLimaDistrict(place)
  if (district) return district
  const normalized = place.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
  if (/campus pucp|pabellon|aulario|complejo de innovacion/.test(normalized)) return 'San Miguel'
  if (/centro cultural pucp|ccpucp/.test(normalized)) return 'San Isidro'
  if (/casa o.?higgins|jr\. de la union/.test(normalized)) return 'Cercado de Lima'
  return undefined
}

export function parseAgendaPucpEvent(html: string, url: string): CandidateEvent[] {
  if (!sameSiteUrl(url, BASE_URL, /^\/evento\/[^/]+$/)) return []
  const $ = cheerio.load(html)
  const title = $('h1').first().text().trim()
  const dateValues = fieldValues(html, 'FECHA')
  const timeValues = fieldValues(html, 'HORA')
  const places = [...new Set(fieldValues(html, 'LUGAR'))]
  const investment = fieldValues(html, 'INVERSIÓN')[0] ?? ''
  const startDate = dateValues.length === 1 ? dateKey(dateValues[0]!) : undefined
  const time = timeValues.length === 1 ? normalizeTimeText(timeValues[0]!) : null
  if (!title || !startDate || places.length !== 1 || !time) return []

  const place = places[0]!
  const modality = /v[ií]a\s+zoom|online|virtual/i.test(place) ? 'Virtual' : 'Presencial'
  const body = $('.wrap-info .rich-text-interna.w-richtext').first().text().replace(/\s+/g, ' ').trim()
  const organizerHeading = $('h2').filter((_, element) => $(element).text().trim() === 'Organizado por').first()
  const organizerBlock = organizerHeading.nextAll('.rich-text-interna').first()
  const organizer = organizerBlock.find('li').map((_, element) => $(element).text().trim()).get().filter(Boolean).join(' · ')
    || organizerBlock.text().replace(/\s+/g, ' ').trim()
  const registrationUrl = registrationLink(html, url)
  const requiresRegistration = /previo\s+registro|previa\s+inscrip|deber[aá]s\s+inscribirte|inscripci[oó]n\s+obligatoria/i.test(`${investment} ${body}`)
  const candidate: CandidateEvent = {
    title,
    description: body,
    category: classifyCategory(`${$('.tipo-label').first().text()} ${title}`, 'Otros'),
    modality,
    startDate,
    time,
    place,
    district: districtForVenue(place),
    organizer,
    source: 'Agenda PUCP',
    sourceUrl: url,
    registrationUrl,
    requiresRegistration,
    tags: [],
    imageUrl: (() => {
      const image = $('.img-detacado-sm img').first().attr('src') ?? ''
      return isValidHttpsUrl(image) ? image : undefined
    })(),
    freeSignal: looksFree(`${investment} ${body}`),
    priceRaw: investment.trim() || undefined,
    raw: { provenance: 'official' },
  }
  return [candidate]
}

export async function collectAgendaPucpEvents(): Promise<CandidateEvent[]> {
  const listing = cheerio.load(await fetchHtml(LISTING_URL))
  const detailUrls = [...new Set(listing('a[href]')
    .map((_, element) => sameSiteUrl(listing(element).attr('href') ?? '', LISTING_URL, /^\/evento\/[^/]+$/))
    .get()
    .filter((url): url is string => url !== null))]
  if (detailUrls.length === 0) throw new Error('[agenda-pucp] No se encontraron fichas /evento/ en la agenda')

  const candidates: CandidateEvent[] = []
  for (const [index, url] of detailUrls.entries()) {
    if (index > 0) await sleep(600)
    candidates.push(...parseAgendaPucpEvent(await fetchHtml(url, { minIntervalMs: 600 }), url))
  }
  console.log(`[agenda-pucp] fichas=${detailUrls.length} candidatos=${candidates.length}`)
  return candidates
}

export const agendaPucpSource: SourceAdapter = {
  key: 'agenda-pucp',
  label: 'Agenda PUCP — actividades universitarias y culturales',
  collect: collectAgendaPucpEvents,
}
