// Sending an enquiry (send.mts, M5-28), with no database: who it goes to, and what the form may send. `pnpm test` runs it.
import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import { enquiryInput, GENERAL_ENQUIRY, routeOf, type CourseFacts } from './send.mjs'

const provider = { id: 'p1', name: 'Skyline Training', status: 'active' }
const own: CourseFacts = { id: 2001, kind: 'provider', title: 'Forklift Training', status: 'live', published: true, provider, parent: null, isPublic: true, listed: true }
const shared: CourseFacts = { id: 1001, kind: 'shared', title: 'SIA Door Supervisor', status: 'live', published: true, provider: null, parent: null, isPublic: true, listed: true }
const onShared: CourseFacts = { ...own, id: 2002, parent: { id: 1001, title: 'SIA Door Supervisor', status: 'live' } }

describe('routeOf: who an enquiry goes to', () => {
  it('a provider’s own live course page: that provider', () => assert.deepEqual(routeOf(own, null), { courseId: 2001, about: 'Forklift Training', provider: { id: 'p1', name: 'Skyline Training' } }))
  it('a shared page: Read Training', () => assert.deepEqual(routeOf(shared, null), { courseId: 1001, about: 'SIA Door Supervisor', provider: null }))
  it('a provider’s course on a shared page: Read Training, about the shared page', () => assert.deepEqual(routeOf(onShared, null), { courseId: 1001, about: 'SIA Door Supervisor', provider: null }))
  it('not on sale now, but public before: Read Training, by its title', () => {
    for (const status of ['paused', 'changes', 'pending', 'draft']) assert.deepEqual(routeOf({ ...own, status }, null), { courseId: null, about: 'Forklift Training', provider: null })
    for (const status of ['suspended', 'pending', 'rejected']) assert.deepEqual(routeOf({ ...own, provider: { ...provider, status } }, null), { courseId: null, about: 'Forklift Training', provider: null })
    assert.equal(routeOf({ ...shared, status: 'paused' }, null).courseId, null)
  })
  it('a course on a shared page that keeps its own page (private, unlisted, or the shared page not live): its provider', () => {
    const toProvider = { courseId: 2002, about: 'Forklift Training', provider: { id: 'p1', name: 'Skyline Training' } }
    assert.deepEqual(routeOf({ ...onShared, isPublic: false }, null), toProvider)
    assert.deepEqual(routeOf({ ...onShared, listed: false }, null), toProvider)
    assert.deepEqual(routeOf({ ...onShared, parent: { ...onShared.parent!, status: 'paused' } }, null), toProvider)
    // and by the own-page rule: not on sale itself, Read Training by its title
    assert.deepEqual(routeOf({ ...onShared, isPublic: false, status: 'paused' }, null), { courseId: null, about: 'Forklift Training', provider: null })
  })
  it('a course never public: treated as no course, its title told to nobody', () => {
    for (const c of [{ ...own, status: 'draft', published: false }, { ...onShared, status: 'pending', published: false }]) assert.deepEqual(routeOf(c, null), { courseId: null, about: GENERAL_ENQUIRY, provider: null })
  })
  it('no course: the catalogue subject, or a general enquiry', () => {
    assert.equal(routeOf(null, 'Health and Safety').about, 'Health and Safety')
    assert.equal(routeOf(null, null).about, GENERAL_ENQUIRY)
  })
})

describe('enquiryInput: what the form may send', () => {
  const good = { kind: 'group', name: 'Jane Smith', email: 'jane@example.com', people: 8 }
  const ok = (v: object) => enquiryInput.safeParse({ ...good, ...v }).success
  const field = (v: object) => { const r = enquiryInput.safeParse({ ...good, ...v }); return r.success ? null : r.error.issues[0]!.path[0] }
  it('the least it needs', () => assert.deepEqual(enquiryInput.parse(good), { ...good, phone: null, company: null, location: null, preferredDates: null, message: null }))
  it('tidied: the email in lower case, one line for a name, empty means none', () => {
    const v = enquiryInput.parse({ ...good, email: '  Jane@Example.COM ', name: ' Jane \n  Smith ', company: '   ', phone: '', message: ' ' })
    assert.deepEqual([v.email, v.name, v.company, v.phone, v.message], ['jane@example.com', 'Jane Smith', null, null, null])
  })
  it('each length, at its limit and one over', () => {
    for (const [k, max] of [['name', 100], ['company', 120], ['location', 120], ['preferredDates', 200], ['message', 2000]] as const) {
      assert.equal(ok({ [k]: 'a'.repeat(max) }), true, k)
      assert.equal(field({ [k]: 'a'.repeat(max + 1) }), k)
    }
    assert.equal(field({ about: 'a'.repeat(121) }), 'about')
  })
  it('people: 1 to 1,000, whole', () => {
    assert.ok(ok({ people: 1 }) && ok({ people: 1000 }))
    for (const people of [0, -1, 1001, 2.5, NaN, '8', undefined]) assert.equal(field({ people }), 'people')
  })
  it('no web address as a name or company; one in the message is fine', () => {
    for (const v of ['https://bad.example', 'Win at www.bad.example', 'WWW.bad.example']) { assert.equal(field({ name: v }), 'name'); assert.equal(field({ company: v }), 'company') }
    assert.ok(ok({ message: 'See https://our-site.example', name: 'Awww Smith' }))
  })
  it('refused: no name, a bad email or phone, another kind', () => {
    assert.equal(field({ name: '  ' }), 'name')
    for (const email of ['', 'jane', 'jane@', 'a@b.com, c@d.com', 'a@b.com\nBcc: c@d.com', `${'a'.repeat(250)}@example.com`]) assert.equal(field({ email }), 'email')
    for (const phone of ['12345', 'call me on 07700 900982']) assert.equal(field({ phone }), 'phone')
    for (const phone of ['07700 900 982', '+44 (0)161 496-0000']) assert.ok(ok({ phone }))
    for (const kind of ['other', undefined]) assert.equal(field({ kind }), 'kind')
  })
})
