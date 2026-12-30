// Whether a date can be sold (lib/bookings.mts dateProblem), with fixed dates: no database. `pnpm test` runs it.
import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import { dateProblem, dateUnchanged, type DateState } from './bookings.mjs'

const TODAY = '2099-01-10'
// a two-day date after today, on a live course, taking bookings on an open learning option
const date = (over: Partial<DateState> = {}): DateState => ({
  id: 'd1', course_id: 1000, method: 'classroom', starts_on: '2099-02-01', ends_on: '2099-02-02', capacity: 20, bookable: true,
  cancelled: false, closed: false, course_open: true, method_name: 'Classroom', ...over,
})

describe('dateProblem: why a date can’t be sold', () => {
  it('a date still to start, on a live course, taking bookings: none', () => {
    assert.equal(dateProblem(date(), TODAY), null)
  })
  it('starting tomorrow: still on sale', () => {
    assert.equal(dateProblem(date({ starts_on: '2099-01-11', ends_on: '2099-01-11' }), TODAY), null)
  })
  it('cancelled', () => {
    assert.equal(dateProblem(date({ cancelled: true }), TODAY), 'cancelled')
  })
  it('its last day has gone: finished', () => {
    assert.equal(dateProblem(date({ starts_on: '2099-01-08', ends_on: '2099-01-09' }), TODAY), 'finished')
  })
  it('its first day is today: started', () => {
    assert.equal(dateProblem(date({ starts_on: TODAY, ends_on: '2099-01-11' }), TODAY), 'started')
  })
  it('under way, ending today: started, not finished', () => {
    assert.equal(dateProblem(date({ starts_on: '2099-01-09', ends_on: TODAY }), TODAY), 'started')
  })
  it('staff may book a date under way (startedOk), but never a finished one', () => {
    assert.equal(dateProblem(date({ starts_on: TODAY, ends_on: '2099-01-11' }), TODAY, { startedOk: true }), null)
    assert.equal(dateProblem(date({ starts_on: '2099-01-09', ends_on: TODAY }), TODAY, { startedOk: true }), null)
    assert.equal(dateProblem(date({ starts_on: '2099-01-08', ends_on: '2099-01-09' }), TODAY, { startedOk: true }), 'finished')
  })
  it('its course isn’t live, or its provider isn’t active: course_closed', () => {
    assert.equal(dateProblem(date({ course_open: false }), TODAY), 'course_closed')
  })
  it('the provider turned its bookings off: bookings_off', () => {
    assert.equal(dateProblem(date({ bookable: false }), TODAY), 'bookings_off')
  })
  it('its learning option stopped taking bookings on the course: option_closed', () => {
    assert.equal(dateProblem(date({ closed: true }), TODAY), 'option_closed')
  })
  it('gives the first reason in order: cancelled, finished, started, course, bookings, option', () => {
    const all = { cancelled: true, starts_on: '2099-01-01', ends_on: '2099-01-02', course_open: false, bookable: false, closed: true }
    assert.equal(dateProblem(date(all), TODAY), 'cancelled')
    assert.equal(dateProblem(date({ ...all, cancelled: false }), TODAY), 'finished')
    assert.equal(dateProblem(date({ ...all, cancelled: false, ends_on: '2099-01-20' }), TODAY), 'started')
    const later = { cancelled: false, starts_on: '2099-02-01', ends_on: '2099-02-02' }
    assert.equal(dateProblem(date({ ...all, ...later }), TODAY), 'course_closed')
    assert.equal(dateProblem(date({ ...all, ...later, course_open: true }), TODAY), 'bookings_off')
    assert.equal(dateProblem(date({ ...all, ...later, course_open: true, bookable: true }), TODAY), 'option_closed')
  })
  it('places don’t count here (the caller checks them): a full date is still on sale', () => {
    assert.equal(dateProblem(date({ capacity: 0 }), TODAY), null)
  })
})

describe('dateUnchanged: a late payer is booked only onto the days, times and venue seen at Pay (F2)', () => {
  const day = { date: '2099-02-01', end: '2099-02-01', from: '09:00', to: '17:00' }
  const seen = { sessions: [day, { ...day, date: '2099-02-02', end: '2099-02-02' }], venueId: 'v1' }
  it('the same: unchanged', () => assert.equal(dateUnchanged(seen, { sessions: seen.sessions.map((s) => ({ ...s })), venueId: 'v1' }), true))
  it('a time moved: changed', () => assert.equal(dateUnchanged(seen, { sessions: [{ ...day, from: '06:00' }, seen.sessions[1]], venueId: 'v1' }), false))
  it('a day added or taken away: changed', () => {
    assert.equal(dateUnchanged(seen, { sessions: [day], venueId: 'v1' }), false)
    assert.equal(dateUnchanged(seen, { sessions: [...seen.sessions, { ...day, date: '2099-02-03', end: '2099-02-03' }], venueId: 'v1' }), false)
  })
  it('another venue, or the venue taken off: changed', () => {
    assert.equal(dateUnchanged(seen, { sessions: seen.sessions, venueId: 'v2' }), false)
    assert.equal(dateUnchanged(seen, { sessions: seen.sessions, venueId: null }), false)
  })
  it('an order made before the details were kept: not checked', () => assert.equal(dateUnchanged(null, { sessions: [], venueId: null }), true))
})
