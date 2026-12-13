import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { publicationDecision } from '../core/publication'
import { parseAgendaPucpEvent } from './agenda-pucp'
import { parseRealPlazaEvent, realPlazaEventsFromHtml } from './real-plaza'

const fixtures = new URL('./fixtures/', import.meta.url)
const readFixture = (name: string) => readFileSync(new URL(name, fixtures), 'utf8')
const mall = { slug: 'centro-civico', name: 'Real Plaza Centro Cívico', district: 'Cercado de Lima' }
const pucpUrl = 'https://agenda.pucp.edu.pe/evento/metaetic-ai-de-lo-opaco-a-lo-oscuro-grupo-de-lectura-y-discusion-30112026133439'

test('Real Plaza RSC response yields event occurrences with their explicit venue and time', () => {
  const events = realPlazaEventsFromHtml(readFixture('real-plaza-rsc.html'))
  assert.equal(events.length, 2)

  const candidate = parseRealPlazaEvent(events[0]!, mall)[0]!
  assert.equal(candidate.startDate, '2026-11-19')
  assert.equal(candidate.time, '11:00 a. m. – 9:30 p. m.')
  assert.equal(candidate.place, 'Real Plaza Puruchuco')
  assert.equal(candidate.district, 'Ate')
  assert.equal(candidate.sourceUrl, 'https://realplaza.com/centro-civico/planes-felices/fabrica-de-los-deseos')
  assert.equal(publicationDecision(candidate, '2026-11-01').status, 'published')
})

test('Real Plaza entries that say free but require a paid purchase are rejected', () => {
  const paid = realPlazaEventsFromHtml(readFixture('real-plaza-rsc.html'))[1]!
  const candidate = parseRealPlazaEvent(paid, mall)[0]!
  assert.ok(candidate.freeSignal)
  assert.ok(publicationDecision(candidate, '2026-12-01').reasons.includes('paid:conditional'))
})

test('Agenda PUCP detail maps official fields and keeps its organizer and registration link', () => {
  const candidate = parseAgendaPucpEvent(readFixture('agenda-pucp-event.html'), pucpUrl)[0]!
  assert.equal(candidate.startDate, '2026-12-12')
  assert.equal(candidate.time, '11:00 a. m. – 1:00 p. m.')
  assert.equal(candidate.district, 'San Miguel')
  assert.equal(candidate.organizer, 'Centro de Estudios Filosóficos - CEF')
  assert.equal(candidate.registrationUrl, 'https://forms.gle/registro-pucp')
  assert.equal(candidate.requiresRegistration, true)
  assert.equal(publicationDecision(candidate, '2026-12-11').status, 'published')
  assert.equal(publicationDecision(candidate, '2026-12-13').status, 'rejected')
})

test('Agenda PUCP skips date ranges and events with several locations instead of guessing a schedule', () => {
  const range = readFixture('agenda-pucp-event.html').replace('12 de diciembre del 2026', 'Del 10 de diciembre del 2026 al 12 de diciembre del 2026')
  const multiplePlaces = readFixture('agenda-pucp-event.html').replace(
    '<a href="https://forms.gle/registro-pucp">Inscribirme</a>',
    '<div><div class="text-field-interno">LUGAR:</div><div>Centro Cultural PUCP</div></div><a href="https://forms.gle/registro-pucp">Inscribirme</a>',
  )
  assert.deepEqual(parseAgendaPucpEvent(range, pucpUrl), [])
  assert.deepEqual(parseAgendaPucpEvent(multiplePlaces, pucpUrl), [])
  assert.deepEqual(parseAgendaPucpEvent(readFixture('agenda-pucp-event.html'), 'https://example.com/evento/external'), [])
})

test('Real Plaza event slugs cannot redirect source links to another host', () => {
  const event = realPlazaEventsFromHtml(readFixture('real-plaza-rsc.html'))[0]!
  assert.deepEqual(parseRealPlazaEvent({ ...event, slug: 'https://example.com/event' }, mall), [])
})
