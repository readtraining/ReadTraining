import { TRPCError } from '@trpc/server'
import { z } from 'zod'

import { platformSettings, sql } from '@readtraining/db'
import { skillSaverProblems, type SkillSaverSettings } from '@readtraining/permissions'

import { logActivity } from '../../lib/activity.mjs'
import { keepEveryonesLevel, loadSkillSaver, SKILL_SAVER_KEY } from '../../lib/skillSaver.mjs'
import { adminProcedure, createTRPCRouter } from '../../trpc/trpc.mjs'
import { ukToday } from '../provider/courses.mjs'
import { defaultCommission } from './commission.mjs'
import { fees } from './money.mjs'

// Skill Saver's settings (Admin › Financial settings, the Part B brief): the programme on or off, each level's discount, how many
// completed courses in how many years unlock Levels 2 and 3, and whether a provider's new course starts with Skill Saver on.
// Read with the financial settings; changed only with the "fees and commission" switch (Full and Finance admins). Only an
// impossible or mistyped value is refused (lib skillSaverProblems); a level costing Read Training more than it keeps from a
// booking is allowed, the form warning about it. Paid orders keep the discount they were paid with; an open basket gets the new
// one when it is priced again. Before the level rules change, everyone's level under the old ones is saved, so nobody moves down.

const whole = z.number().int('Enter a whole number.')
const level = z.object({ percent: whole, courses: whole.optional(), years: whole.optional() })
const settingsInput = z.object({ on: z.boolean(), newCourses: z.boolean(), minPence: whole, levels: z.tuple([level, level.required(), level.required()]) })

// what the activity log shows: each value that changed, before → after
type Change = { what: string; from: number | boolean; to: number | boolean }
function changesOf(a: SkillSaverSettings, b: SkillSaverSettings): Change[] {
  const out: Change[] = []
  const add = (what: string, from: number | boolean | undefined, to: number | boolean | undefined) => from !== to && out.push({ what, from: from!, to: to! })
  add('on', a.on, b.on)
  add('newCourses', a.newCourses, b.newCourses)
  add('minPence', a.minPence, b.minPence)
  a.levels.forEach((l, i) => {
    add(`level${i + 1}`, l.percent, b.levels[i].percent)
    add(`level${i + 1}Courses`, l.courses, b.levels[i].courses)
    add(`level${i + 1}Years`, l.years, b.levels[i].years)
  })
  return out
}

export const skillSaverAdminRouter = createTRPCRouter({
  // the settings, and what Read Training keeps from a booking at the lowest commission any provider pays (the default, or a
  // provider's own lower rate) after the card fee, for the form's warning when a level gives away more than that
  get: adminProcedure('admin.commission.view').query(async ({ ctx }) => {
    const [s, f, c, [own]] = await Promise.all([
      loadSkillSaver(ctx.db),
      fees(ctx.db),
      defaultCommission(ctx.db),
      ctx.db.execute<{ bps: number | null }>(sql`select min(commission_bps)::int bps from public.organisations where type = 'provider' and commission_bps is not null`),
    ])
    const lowest = Math.min(c.bps, own?.bps ?? c.bps)
    return { ...s, keptPercent: Math.round(((10000 - f.cardBps) * lowest) / 10000) / 100 }
  }),
  set: adminProcedure('admin.finance.settings')
    .input(settingsInput)
    .mutation(async ({ ctx, input }) => {
      const next: SkillSaverSettings = { on: input.on, newCourses: input.newCourses, minPence: input.minPence, levels: [{ percent: input.levels[0].percent }, input.levels[1], input.levels[2]] }
      const [field, message] = Object.entries(skillSaverProblems(next))[0] ?? []
      if (field) throw new TRPCError({ code: 'BAD_REQUEST', message: message!, cause: Object.assign(new Error(message), { field }) })
      return ctx.db.transaction(async (tx) => {
        // one change at a time: two admins saving at once both see the other's change, and it is logged once
        await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${SKILL_SAVER_KEY}))`)
        const before = await loadSkillSaver(tx)
        const changes = changesOf(before, next)
        if (!changes.length) return { ok: true, changed: false }
        // what each level needs (courses, years, the lowest price that counts): everyone keeps what they reached under the old rules
        const rulesChanged = changes.some((c) => /^(level[23](Courses|Years)|minPence)$/.test(c.what))
        const kept = rulesChanged ? await keepEveryonesLevel(tx, before, ukToday()) : 0
        await tx.insert(platformSettings).values({ key: SKILL_SAVER_KEY, value: next, updatedBy: ctx.user.id }).onConflictDoUpdate({ target: platformSettings.key, set: { value: next, updatedBy: ctx.user.id, updatedAt: new Date() } })
        await logActivity(tx, { actorUserId: ctx.user.id, actorIdentity: 'admin', action: 'admin.skill_saver_changed', targetType: 'setting', targetId: SKILL_SAVER_KEY, metadata: { changes, ...(rulesChanged && { levelsKept: kept }) }, ip: ctx.ip })
        return { ok: true, changed: true }
      })
    }),
})
