// Skill Saver's settings checks and level maths (@readtraining/permissions), with fixed dates and numbers. `pnpm test` runs it.
import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import { costsMoney, levelReached, SKILL_SAVER_DEFAULTS, skillSaverProblems, skillSaverSettings, skillSaverStatus, type SkillSaverSettings } from '@readtraining/permissions'

const S = SKILL_SAVER_DEFAULTS
const withLevels = (l1: number, l2: [number, number, number], l3: [number, number, number]): SkillSaverSettings => ({
  ...S,
  levels: [{ percent: l1 }, { percent: l2[0], courses: l2[1], years: l2[2] }, { percent: l3[0], courses: l3[1], years: l3[2] }],
})

describe('Skill Saver levels', () => {
  it('a signed-in learner with no completed courses is Level 1, at Level 1’s discount', () => {
    const s = skillSaverStatus([], S, '2026-12-03')
    assert.equal(s.level, 1)
    assert.equal(s.percent, 10)
    assert.deepEqual(s.next, { level: 2, percent: 15, courses: 3, years: 1, have: 0 })
  })
  it('Level 1 can give nothing (0%)', () => {
    assert.equal(skillSaverStatus([], withLevels(0, [15, 3, 1], [20, 5, 2]), '2026-12-03').percent, 0)
  })
  it('3 courses within a year reach Level 2', () => {
    assert.equal(levelReached(['2026-01-10', '2026-05-01', '2026-12-01'], S), 2)
  })
  it('3 courses spread over more than a year don’t', () => {
    assert.equal(levelReached(['2025-01-01', '2025-06-01', '2026-03-01'], S), 1)
  })
  it('a course exactly 365 days before the last is outside its year', () => {
    assert.equal(levelReached(['2025-01-01', '2025-06-01', '2026-01-01'], S), 1)
    assert.equal(levelReached(['2025-01-02', '2025-06-01', '2026-01-01'], S), 2)
  })
  it('5 courses within two years reach Level 3', () => {
    assert.equal(levelReached(['2025-02-01', '2025-05-01', '2025-09-01', '2026-03-01', '2026-11-01'], S), 3)
  })
  it('a level once reached is kept for life, even years later', () => {
    const s = skillSaverStatus(['2022-01-10', '2022-03-01', '2022-06-01'], S, '2026-12-03')
    assert.equal(s.level, 2)
    assert.equal(s.next?.have, 0) // progress to Level 3 counts only the courses in the window ending today
  })
  it('a stored level stays when today’s rules would give less', () => {
    assert.equal(skillSaverStatus([], S, '2026-12-03', 3).level, 3)
    assert.equal(skillSaverStatus([], S, '2026-12-03', 3).next, null)
  })
  it('progress to the next level counts only courses that have finished by today', () => {
    assert.equal(skillSaverStatus(['2026-06-01', '2027-01-01'], S, '2026-12-03').next?.have, 1)
  })
})

describe('Skill Saver settings', () => {
  it('the defaults can be saved', () => {
    assert.deepEqual(skillSaverProblems(S), {})
  })
  it('a missing or partial setting reads as the defaults', () => {
    assert.deepEqual(skillSaverSettings(undefined), S)
    assert.deepEqual(skillSaverSettings({ on: false }), { ...S, on: false })
  })
  it('refuses a percentage over 50 or not a whole number', () => {
    assert.equal(skillSaverProblems(withLevels(60, [60, 3, 1], [60, 5, 2])).level1, 'Enter a whole number from 0 to 50.')
    assert.equal(skillSaverProblems(withLevels(10, [12.5, 3, 1], [20, 5, 2])).level2, 'Enter a whole number from 0 to 50.')
  })
  it('refuses a higher level giving less than a lower one', () => {
    assert.equal(skillSaverProblems(withLevels(15, [10, 3, 1], [20, 5, 2])).level2, 'Level 2 can’t give less than Level 1.')
    assert.equal(skillSaverProblems(withLevels(10, [20, 3, 1], [15, 5, 2])).level3, 'Level 3 can’t give less than Level 2.')
  })
  it('refuses Level 3 not needing more courses than Level 2', () => {
    assert.equal(skillSaverProblems(withLevels(10, [15, 5, 1], [20, 3, 2])).level3Courses, 'Level 3 must need more courses than Level 2.')
  })
  it('the lowest price that counts: whole pounds from £0 to £1,000', () => {
    assert.deepEqual(skillSaverProblems({ ...S, minPence: 2000 }), {})
    assert.equal(skillSaverProblems({ ...S, minPence: 1050 }).minPence, 'Enter a whole number of pounds from £0 to £1,000.')
    assert.equal(skillSaverProblems({ ...S, minPence: 100_100 }).minPence, 'Enter a whole number of pounds from £0 to £1,000.')
    assert.equal(skillSaverSettings({}).minPence, 0)
  })
  it('refuses a window under a year', () => {
    assert.ok(skillSaverProblems(withLevels(10, [15, 3, 0], [20, 5, 2])).level2Years)
  })
  it('allows 10% on sign-in, and 0%, and equal levels', () => {
    assert.deepEqual(skillSaverProblems(withLevels(10, [15, 3, 1], [20, 5, 2])), {})
    assert.deepEqual(skillSaverProblems(withLevels(0, [0, 3, 1], [0, 5, 2])), {})
  })
  it('a level above what Read Training keeps is allowed, with a warning', () => {
    assert.deepEqual(skillSaverProblems(withLevels(10, [15, 3, 1], [25, 5, 2])), {})
    assert.equal(costsMoney(25, 19.4), true)
    assert.equal(costsMoney(19, 19.4), false)
  })
})
