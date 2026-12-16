// The price quote's helpers and the parts of priceQuote not covered in quote.test.mts, with fixed numbers and no database:
// shareOut, couponCode, which courses a coupon covers, places counted across the basket, packages and self-paced lines.
// `pnpm test` runs it.
import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import type { IncludedCourse, Tier } from '../provider/plans.mjs'
import { couponCode, priceQuote, shareOut, type QuoteCoupon, type QuoteData, type QuoteDate, type QuoteSelfPaced } from './quote.mjs'

// a date on sale far in the future (£150, 20 places, none booked)
const date = (id: string, over: Partial<QuoteDate> = {}): QuoteDate => ({
  id, course_id: 1000, method: 'classroom', starts_on: '2099-02-01', ends_on: '2099-02-02', capacity: 20, bookable: true, cancelled: false,
  closed: false, course_open: true, method_name: 'Classroom', title: 'SIA Door Supervisor', provider: 'A Provider', providerSlug: 'a-provider',
  pageId: null, category: 'security', pageCategory: null, vatRegistered: true, skillSaver: false, pricePence: 15000, wasPricePence: null, tiers: null, booked: 0, ...over,
})
// a provider course's self-paced option on sale (£49.99)
const selfPaced = (id: number, over: Partial<QuoteSelfPaced> = {}): QuoteSelfPaced => ({
  id, title: 'Food Hygiene Level 2', provider: 'A Provider', providerSlug: 'a-provider', pageId: null, category: 'food', pageCategory: null,
  vatRegistered: true, skillSaver: false, open: true, offered: true, closed: false, methodName: 'Self-paced', pricePence: 4999, tiers: null, ...over,
})
const data = (dates: QuoteDate[], coupon: QuoteCoupon | null = null, over: Partial<QuoteData> = {}): QuoteData => ({
  today: '2099-01-01', dates: new Map(dates.map((d) => [d.id, d])), selfPaced: new Map(), included: new Map(), coupon, saverOn: true, saverStart: 10, saver: null, ...over,
})
const tenOff: QuoteCoupon = { code: 'TEN', kind: 'percent', value: 10, scope: 'all', categories: [], courses: [], active: true, started: true, ended: false, id: 'c1', state: 'free' }

describe('shareOut: a fixed amount shared across lines by their totals', () => {
  it('in proportion when it divides exactly', () => {
    assert.deepEqual(shareOut(1000, [3000, 7000]), [300, 700])
  })
  it('the leftover penny goes to the line that lost most in rounding', () => {
    // £1 over 3333 / 3333 / 3334: 33.33, 33.33, 33.34 → 33, 33, 33 with 1p left; the third lost most (0.34)
    assert.deepEqual(shareOut(100, [3333, 3333, 3334]), [33, 33, 34])
  })
  it('on a tie, the earlier line gets the penny first', () => {
    // 2p over three equal lines: 0.66 each, all lose the same, so the first two get 1p
    assert.deepEqual(shareOut(2, [1000, 1000, 1000]), [1, 1, 0])
    assert.deepEqual(shareOut(1, [500, 500]), [1, 0])
  })
  it('adds up exactly to the amount', () => {
    const cases: [number, number[]][] = [
      [1000, [15000, 9999, 1]],
      [4000, [15000, 15000, 15000]],
      [777, [123, 456, 789, 1011]],
      [1, [1, 1, 1, 1]],
      [9999, [3333, 3333, 3333, 3333]],
    ]
    for (const [amount, totals] of cases) {
      const shares = shareOut(amount, totals)
      assert.equal(shares.reduce((s, x) => s + x, 0), amount, `${amount} over ${totals}`)
    }
  })
  it('is capped at the lines’ total: never more than they cost', () => {
    assert.deepEqual(shareOut(100, [1, 1, 1]), [1, 1, 1])
    assert.deepEqual(shareOut(50000, [15000, 10000]), [15000, 10000])
  })
  it('no line gets more than its own total', () => {
    const cases: [number, number[]][] = [
      [5, [1, 1000000]],
      [999, [1, 999]],
      [10, [1, 1, 1, 1, 1, 1, 1, 1, 1, 2]],
      [3, [1, 2, 3]],
    ]
    for (const [amount, totals] of cases) {
      shareOut(amount, totals).forEach((share, i) => assert.ok(share >= 0 && share <= totals[i], `${amount} over ${totals}: line ${i} got ${share}`))
    }
    // 5p over 1p and £10,000: 0.000005 and 4.999995, so the 1p line gets nothing
    assert.deepEqual(shareOut(5, [1, 1000000]), [0, 5])
  })
  it('nothing to share, or nothing to share it over: zeros', () => {
    assert.deepEqual(shareOut(0, [100, 200]), [0, 0])
    assert.deepEqual(shareOut(-500, [100, 200]), [0, 0])
    assert.deepEqual(shareOut(500, [0, 0]), [0, 0])
    assert.deepEqual(shareOut(500, []), [])
  })
  it('a line costing nothing gets nothing', () => {
    assert.deepEqual(shareOut(300, [0, 1000, 2000]), [0, 100, 200])
  })
  it('big numbers don’t lose pennies (amount × total passes 2^53)', () => {
    // £30,000,000.01 over two lines of £50,000,000: 15000000005000000000 each, a remainder of half the sum each, so the first
    // gets the odd penny
    assert.deepEqual(shareOut(3_000_000_001, [5_000_000_000, 5_000_000_000]), [1_500_000_001, 1_500_000_000])
    const shares = shareOut(9_007_199_254, [9_007_199_254_740, 1_234_567_891_011, 7])
    assert.equal(shares.reduce((s, x) => s + x, 0), 9_007_199_254)
  })
})

describe('couponCode: the code as typed, as coupons store it', () => {
  it('trims spaces and makes it capitals', () => {
    assert.equal(couponCode('  ten10 '), 'TEN10')
    assert.equal(couponCode('Spring-Sale'), 'SPRING-SALE')
  })
  it('nothing typed: null', () => {
    assert.equal(couponCode(''), null)
    assert.equal(couponCode('   '), null)
    assert.equal(couponCode(null), null)
    assert.equal(couponCode(undefined), null)
  })
})

describe('checkout.quote: which courses a coupon covers', () => {
  const one = [{ cohortId: 'a', quantity: 1 }]
  const forCategories = (...categories: string[]): QuoteCoupon => ({ ...tenOff, scope: 'categories', categories })
  const forCourses = (...courses: number[]): QuoteCoupon => ({ ...tenOff, scope: 'courses', courses })

  it('all courses: covers any course', () => {
    const q = priceQuote(one, data([date('a', { category: null })], tenOff), 'TEN')
    assert.equal(q.discountPence, 1500)
  })
  it('a category: covers a course filed under it', () => {
    const q = priceQuote(one, data([date('a')], forCategories('first-aid', 'security')), 'TEN')
    assert.equal(q.discountPence, 1500)
    assert.equal(q.coupon?.kind, null)
  })
  it('a category: covers a course whose shared page is filed under it', () => {
    const q = priceQuote(one, data([date('a', { category: 'other', pageId: 77, pageCategory: 'security' })], forCategories('security')), 'TEN')
    assert.equal(q.discountPence, 1500)
  })
  it('a category: doesn’t cover a course under another, or under none', () => {
    assert.equal(priceQuote(one, data([date('a')], forCategories('first-aid')), 'TEN').coupon?.kind, 'elsewhere')
    assert.equal(priceQuote(one, data([date('a', { category: null })], forCategories('security')), 'TEN').coupon?.kind, 'elsewhere')
  })
  it('a course number: covers that course', () => {
    const q = priceQuote(one, data([date('a')], forCourses(1000)), 'TEN')
    assert.equal(q.discountPence, 1500)
  })
  it('a course number: covers a course on that shared page', () => {
    const q = priceQuote(one, data([date('a', { pageId: 77 })], forCourses(77)), 'TEN')
    assert.equal(q.discountPence, 1500)
  })
  it('a course number: doesn’t cover another course', () => {
    const q = priceQuote(one, data([date('a', { pageId: 78 })], forCourses(77)), 'TEN')
    assert.equal(q.discountPence, 0)
    assert.equal(q.coupon?.problem, 'This code doesn’t apply to the courses in this booking.')
  })
  it('in a mixed basket, only the lines it covers get money off', () => {
    const q = priceQuote(
      [{ cohortId: 'a', quantity: 1 }, { cohortId: 'b', quantity: 1 }],
      data([date('a'), date('b', { course_id: 2000, category: 'first-aid', pricePence: 8000 })], forCategories('first-aid')),
      'TEN',
    )
    assert.deepEqual(q.lines.map((l) => l.discountPence), [0, 800])
    assert.equal(q.totalPence, 15000 + 8000 - 800)
  })
  it('a fixed amount is shared only across the lines it covers', () => {
    const fixed: QuoteCoupon = { ...forCourses(1000, 3000), kind: 'amount', value: 1000 }
    const q = priceQuote(
      [{ cohortId: 'a', quantity: 1 }, { cohortId: 'b', quantity: 1 }, { cohortId: 'c', quantity: 1 }],
      data([date('a'), date('b', { course_id: 2000 }), date('c', { course_id: 3000, pricePence: 5000 })], fixed),
      'TEN',
    )
    // £10 over £150 and £50: £7.50 and £2.50
    assert.deepEqual(q.lines.map((l) => l.discountPence), [750, 0, 250])
    assert.equal(q.discountPence, 1000)
  })
  it('a course not on sale is never covered (and its line gives nothing away)', () => {
    const q = priceQuote(one, data([date('a', { course_open: false })], forCourses(1000)), 'TEN')
    assert.equal(q.coupon?.kind, 'elsewhere')
  })
})

describe('checkout.quote: places counted across the basket', () => {
  it('two lines on one date asking more than is left: both say so, with the basket’s count', () => {
    const q = priceQuote([{ cohortId: 'a', quantity: 3 }, { cohortId: 'a', quantity: 3 }], data([date('a', { booked: 15 })]))
    assert.deepEqual(q.lines.map((l) => l.problem), [
      'Only 5 places are left on this date, and your basket has 6 on it.',
      'Only 5 places are left on this date, and your basket has 6 on it.',
    ])
    assert.equal(q.ready, false)
    assert.equal(q.subtotalPence, 0)
  })
  it('two lines on one date that fit together: both can be bought', () => {
    const q = priceQuote([{ cohortId: 'a', quantity: 2 }, { cohortId: 'a', quantity: 3 }], data([date('a', { booked: 15 })]))
    assert.deepEqual(q.lines.map((l) => l.problem), [null, null])
    assert.deepEqual(q.lines.map((l) => l.placesLeft), [5, 5])
    assert.equal(q.subtotalPence, 75000)
    assert.equal(q.ready, true)
  })
  it('one line asking more than is left: no basket count; one place says “place is”', () => {
    const q = priceQuote([{ cohortId: 'a', quantity: 2 }], data([date('a', { booked: 19 })]))
    assert.equal(q.lines[0].problem, 'Only 1 place is left on this date.')
  })
  it('lines on different dates are counted apart', () => {
    const q = priceQuote(
      [{ cohortId: 'a', quantity: 3 }, { cohortId: 'b', quantity: 3 }],
      data([date('a', { booked: 15 }), date('b', { course_id: 2000, booked: 15 })]),
    )
    assert.equal(q.ready, true)
  })
  it('a full date: “No places left”, and more booked than places reads as none left', () => {
    const q = priceQuote([{ cohortId: 'a', quantity: 1 }], data([date('a', { booked: 22 })]))
    assert.equal(q.lines[0].placesLeft, 0)
    assert.equal(q.lines[0].problem, 'No places left')
  })
  it('a line that can’t be bought for another reason takes no places from the others', () => {
    const tiers: Tier[] = [{ name: 'Course only', pricePence: 15000, features: [] }, { name: 'Gold', pricePence: 20000, features: [] }]
    // the second line has no package chosen, so only the first line's 3 places count against the 5 left
    const q = priceQuote([{ cohortId: 'a', package: 'Gold', quantity: 3 }, { cohortId: 'a', quantity: 3 }], data([date('a', { booked: 15, tiers })]))
    assert.deepEqual(q.lines.map((l) => l.problem), [null, 'Choose a package.'])
    assert.equal(q.subtotalPence, 60000)
  })
})

describe('checkout.quote: packages', () => {
  const firstAid: IncludedCourse = { id: 55, name: 'Emergency First Aid at Work', href: null, firstAid: true, dated: false, classroom: true }
  const tiers: Tier[] = [
    { name: 'Course only', pricePence: 15000, features: [] },
    { name: 'Course + First Aid', pricePence: 22000, savePence: 3000, features: [], courses: [55] },
  ]
  const plan = (over: Partial<QuoteDate> = {}) => date('a', { tiers, pricePence: 99999, ...over })
  const withAid = (dated = false) => ({ included: new Map([[55, { ...firstAid, dated }]]) })

  it('priced from the package chosen, by name in any case, never the date’s own price', () => {
    const q = priceQuote([{ cohortId: 'a', package: '  course + FIRST aid ', quantity: 2 }], data([plan()], null, withAid()))
    const l = q.lines[0]
    assert.equal(l.unitPence, 22000)
    assert.equal(l.wasPence, 25000) // its price plus its "Save £30"
    assert.equal(l.packageName, 'Course + First Aid')
    assert.equal(l.totalPence, 44000)
    assert.equal(q.ready, true)
  })
  it('a package with no saving has no was-price', () => {
    const q = priceQuote([{ cohortId: 'a', package: 'Course only', quantity: 1 }], data([plan()], null, withAid()))
    assert.equal(q.lines[0].unitPence, 15000)
    assert.equal(q.lines[0].wasPence, null)
  })
  it('a saving of £0 is no saving', () => {
    const q = priceQuote([{ cohortId: 'a', package: 'Gold', quantity: 1 }], data([plan({ tiers: [{ name: 'Gold', pricePence: 18000, savePence: 0, features: [] }] })]))
    assert.equal(q.lines[0].wasPence, null)
  })
  it('no package chosen on a date sold in packages: “Choose a package.”', () => {
    const q = priceQuote([{ cohortId: 'a', quantity: 1 }], data([plan()], null, withAid()))
    assert.equal(q.lines[0].problem, 'Choose a package.')
    assert.equal(q.lines[0].unitPence, null)
    assert.equal(q.ready, false)
  })
  it('a package the plan no longer has', () => {
    const q = priceQuote([{ cohortId: 'a', package: 'Platinum', quantity: 1 }], data([plan()], null, withAid()))
    assert.equal(q.lines[0].problem, 'This package is no longer offered. Choose a package.')
  })
  it('a package sent for a date with its own price (no longer sold in packages)', () => {
    const q = priceQuote([{ cohortId: 'a', package: 'Course only', quantity: 1 }], data([date('a')]))
    assert.equal(q.lines[0].problem, 'This is no longer sold in packages. Remove it and add it again.')
  })
  it('an empty plan reads as the date’s own price', () => {
    const q = priceQuote([{ cohortId: 'a', quantity: 1 }], data([date('a', { tiers: [] })]))
    assert.equal(q.lines[0].unitPence, 15000)
  })
  it('a date with its own price keeps its was-price', () => {
    const q = priceQuote([{ cohortId: 'a', quantity: 1 }], data([date('a', { wasPricePence: 18000 })]))
    assert.equal(q.lines[0].wasPence, 18000)
    assert.equal(q.lines[0].packageName, null)
  })
  it('a package including a course taught on dates is booked as it is; the line says what it includes (M4-51, plan B11)', () => {
    const q = priceQuote([{ cohortId: 'a', package: 'Course + First Aid', quantity: 1 }], data([plan()], null, withAid(true)))
    assert.equal(q.lines[0].problem, null)
    assert.equal(q.lines[0].unitPence, 22000)
    assert.deepEqual(q.lines[0].includes, [{ id: 55, name: 'Emergency First Aid at Work', dated: true }])
    assert.equal(priceQuote([{ cohortId: 'a', package: 'Course only', quantity: 1 }], data([plan()], null, withAid(true))).lines[0].includes, null)
  })
  it('an SIA licence course: a package whose first aid isn’t taught in a classroom can’t be booked; classroom first aid can', () => {
    const online = { included: new Map([[55, { ...firstAid, dated: true, classroom: false }]]) }
    const q = priceQuote([{ cohortId: 'a', package: 'Course + First Aid', quantity: 1 }], data([plan({ sia: true })], null, online))
    assert.equal(q.lines[0].problem, 'This package can’t be booked: an SIA licence needs first aid taken in a classroom. Choose another package.')
    assert.equal(priceQuote([{ cohortId: 'a', package: 'Course + First Aid', quantity: 1 }], data([plan({ sia: true })], null, withAid(true))).lines[0].problem, null)
    // not an SIA course: any first aid
    assert.equal(priceQuote([{ cohortId: 'a', package: 'Course + First Aid', quantity: 1 }], data([plan()], null, online)).lines[0].problem, null)
  })
})

describe('checkout.quote: a date’s learning option stopped', () => {
  it('says so in the option’s own name', () => {
    const q = priceQuote([{ cohortId: 'a', quantity: 1 }], data([date('a', { method: 'live-online', method_name: 'Live online', closed: true })]))
    assert.equal(q.lines[0].problem, 'Live online isn’t taking bookings on this course.')
  })
  it('without a name, its slug', () => {
    const q = priceQuote([{ cohortId: 'a', quantity: 1 }], data([date('a', { method: 'live-online', method_name: null, closed: true })]))
    assert.equal(q.lines[0].problem, 'live-online isn’t taking bookings on this course.')
  })
})

describe('checkout.quote: a self-paced line', () => {
  const sp = (...courses: QuoteSelfPaced[]) => ({ selfPaced: new Map(courses.map((c) => [c.id, c])) })

  it('priced from the course’s own price, with no places to run out', () => {
    const q = priceQuote([{ courseId: 501, quantity: 2 }], data([], null, sp(selfPaced(501))))
    const l = q.lines[0]
    assert.equal(l.method, 'self-paced')
    assert.equal(l.courseId, 501)
    assert.equal(l.title, 'Food Hygiene Level 2')
    assert.equal(l.unitPence, 4999)
    assert.equal(l.wasPence, null)
    assert.equal(l.totalPence, 9998)
    assert.equal(l.vatPence, 1666) // 9998 ÷ 6 = 1666.33
    assert.equal(l.placesLeft, null)
    assert.equal(l.startsOn, null)
    assert.equal(q.ready, true)
  })
  it('many places at once', () => {
    const q = priceQuote([{ courseId: 501, quantity: 500 }], data([], null, sp(selfPaced(501))))
    assert.equal(q.totalPence, 2499500)
  })
  it('a course that no longer exists', () => {
    const q = priceQuote([{ courseId: 999, quantity: 1 }], data([], null, sp(selfPaced(501))))
    assert.equal(q.lines[0].problem, 'This course is no longer available.')
  })
  it('a course not on sale gives its reason and nothing else', () => {
    const q = priceQuote([{ courseId: 501, quantity: 1 }], data([], null, sp(selfPaced(501, { open: false }))))
    assert.equal(q.lines[0].problem, 'This course isn’t taking bookings at the moment.')
    assert.equal(q.lines[0].title, null)
    assert.equal(q.lines[0].provider, null)
  })
  it('no longer offered self-paced', () => {
    const q = priceQuote([{ courseId: 501, quantity: 1 }], data([], null, sp(selfPaced(501, { offered: false }))))
    assert.equal(q.lines[0].problem, 'This course isn’t offered self-paced any more.')
    assert.equal(q.lines[0].title, 'Food Hygiene Level 2')
    assert.equal(q.ready, false)
  })
  it('its self-paced option stopped taking bookings', () => {
    const q = priceQuote([{ courseId: 501, quantity: 1 }], data([], null, sp(selfPaced(501, { closed: true, methodName: 'Online self-study' }))))
    assert.equal(q.lines[0].problem, 'Online self-study isn’t taking bookings on this course.')
    const unnamed = priceQuote([{ courseId: 501, quantity: 1 }], data([], null, sp(selfPaced(501, { closed: true, methodName: null }))))
    assert.equal(unnamed.lines[0].problem, 'Self-paced isn’t taking bookings on this course.')
  })
  it('no price set', () => {
    const q = priceQuote([{ courseId: 501, quantity: 1 }], data([], null, sp(selfPaced(501, { pricePence: null }))))
    assert.equal(q.lines[0].problem, 'This course can’t be booked at the moment.')
  })
  it('on a price plan: priced from the package chosen', () => {
    const tiers: Tier[] = [{ name: 'Basic', pricePence: 3000, features: [] }, { name: 'Plus', pricePence: 4500, savePence: 500, features: [] }]
    const q = priceQuote([{ courseId: 501, package: 'plus', quantity: 1 }], data([], null, sp(selfPaced(501, { tiers, pricePence: null }))))
    assert.equal(q.lines[0].unitPence, 4500)
    assert.equal(q.lines[0].wasPence, 5000)
    assert.equal(q.lines[0].packageName, 'Plus')
  })
  it('a coupon naming the course covers it', () => {
    const q = priceQuote([{ courseId: 501, quantity: 2 }], data([], { ...tenOff, scope: 'courses', courses: [501] }, sp(selfPaced(501))), 'TEN')
    assert.equal(q.lines[0].discountPence, 1000) // 10% of 9998 = 999.8 → 1000
    assert.equal(q.totalPence, 8998)
  })
  it('a date and a self-paced course in one basket', () => {
    const q = priceQuote(
      [{ cohortId: 'a', quantity: 1 }, { courseId: 501, quantity: 1 }],
      data([date('a')], null, sp(selfPaced(501, { vatRegistered: false }))),
    )
    assert.equal(q.subtotalPence, 15000 + 4999)
    assert.equal(q.vatPence, 2500)
    assert.equal(q.ready, true)
  })
})

describe('first aid on an SIA classroom date (decided 14 Dec 2026)', () => {
  // the SIA course, £150 a place, its provider's first aid £70 a learner
  const sia = (over: Partial<QuoteDate> = {}) => date('a', { sia: true, firstAidPence: 7000, ...over })
  const line = (quantity: number, firstAidNeed?: number) => [{ cohortId: 'a', quantity, ...(firstAidNeed !== undefined ? { firstAidNeed } : {}) }]
  it('adds the provider’s price for each learner who needs it', () => {
    const q = priceQuote(line(8, 4), data([sia()]))
    const l = q.lines[0]
    assert.equal(l.firstAid, true)
    assert.equal(l.firstAidPence, 7000)
    assert.equal(l.extrasPence, 28000)
    assert.equal(l.totalPence, 8 * 15000 + 28000)
    assert.equal(q.totalPence, 8 * 15000 + 28000)
  })
  it('all, one or none', () => {
    assert.equal(priceQuote(line(8, 8), data([sia()])).totalPence, 8 * 15000 + 8 * 7000)
    assert.equal(priceQuote(line(8, 1), data([sia()])).totalPence, 8 * 15000 + 7000)
    assert.equal(priceQuote(line(8), data([sia()])).totalPence, 8 * 15000)
  })
  it('never more learners than places', () => {
    const l = priceQuote(line(2, 9), data([sia()])).lines[0]
    assert.equal(l.firstAidNeed, 2)
    assert.equal(l.extrasPence, 14000)
  })
  it('a provider who doesn’t sell it: asked, nothing charged', () => {
    const l = priceQuote(line(3, 2), data([sia({ firstAidPence: null })])).lines[0]
    assert.equal(l.firstAid, true)
    assert.equal(l.firstAidPence, null)
    assert.equal(l.extrasPence, 0)
    assert.equal(l.totalPence, 3 * 15000)
  })
  it('not asked on a live online date or a course that isn’t SIA', () => {
    assert.equal(priceQuote(line(2, 2), data([sia({ method: 'live-online' })])).lines[0].extrasPence, 0)
    assert.equal(priceQuote(line(2, 2), data([date('a', { sia: false, firstAidPence: 7000 })])).lines[0].firstAid, false)
  })
  it('a percentage coupon comes off the places only', () => {
    const q = priceQuote(line(2, 2), data([sia()], tenOff), 'TEN')
    assert.equal(q.lines[0].discountPence, 3000) // 10% of £300, not of £440
    assert.equal(q.totalPence, 30000 + 14000 - 3000)
  })
  it('a fixed coupon bigger than the places never takes first aid down', () => {
    const big: QuoteCoupon = { ...tenOff, kind: 'amount', value: 100000 }
    const q = priceQuote(line(1, 1), data([sia()], big), 'TEN')
    assert.equal(q.lines[0].discountPence, 15000)
    assert.equal(q.totalPence, 7000)
  })
  it('Skill Saver comes off the places only', () => {
    const q = priceQuote(line(2, 1), data([sia({ skillSaver: true })], null, { saver: { level: 2, percent: 15 } }))
    assert.equal(q.lines[0].saverPence, 4500) // 15% of £300
    assert.equal(q.totalPence, 30000 + 7000 - 4500)
  })
  it('VAT is inside the whole line, first aid included, for a VAT-registered provider', () => {
    const l = priceQuote(line(1, 1), data([sia()])).lines[0]
    assert.equal(l.vatPence, Math.round(22000 / 6))
  })
})
