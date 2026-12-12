import assert from 'node:assert/strict'
import { test } from 'node:test'

import { addNotice } from './notifications.mjs'

// addNotice's guards run before the database: a fake writer records what would be sent
const fake = () => {
  const calls: unknown[] = []
  return { calls, db: { execute: async (q: unknown) => (calls.push(q), []) } as never }
}

test('addNotice refuses a kind outside learner./provider.', async () => {
  const { db, calls } = fake()
  for (const kind of ['admin.x', 'learner', 'provider.', 'Learner.x', 'learner.X', 'other.booking']) await assert.rejects(addNotice(db, 'u', { kind: kind as never, title: 't' }), kind)
  assert.equal(calls.length, 0)
})

test('addNotice refuses a link that is not a page of our own site', async () => {
  const { db, calls } = fake()
  for (const link of ['//evil.com', 'https://evil.com/x', 'javascript:alert(1)', 'account/learning', '/a\\b', '/a b', ' /x']) await assert.rejects(addNotice(db, 'u', { kind: 'learner.booking', title: 't', link }), link)
  assert.equal(calls.length, 0)
})

test('addNotice refuses an empty title, and adds nothing for nobody', async () => {
  const { db, calls } = fake()
  await assert.rejects(addNotice(db, 'u', { kind: 'learner.booking', title: '  \n ' }))
  assert.equal(await addNotice(db, [], { kind: 'learner.booking', title: 'x' }), 0)
  assert.equal(calls.length, 0)
})

test('addNotice sends one row a person, each person once', async () => {
  const { db, calls } = fake()
  assert.equal(await addNotice(db, ['a', 'b', 'a', ''], { kind: 'provider.booking', title: 'Kestrel: new booking', link: '/provider/orders/RT-2026-123456' }), 2)
  assert.equal(calls.length, 1)
  assert.equal(await addNotice(db, 'a', { kind: 'learner.booking', title: 'ok', link: null }), 1)
})
