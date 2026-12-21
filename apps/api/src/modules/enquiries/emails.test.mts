// The enquiry emails' words (emails.mts, M5-31), with no database. `pnpm test` runs it.
import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import { TEMPLATES } from '../../emails/templates.mjs'
import { aboutWords, replyWords } from './emails.mjs'
import { GENERAL_ENQUIRY } from './send.mjs'

describe('enquiry emails', () => {
  it('only Read Training promises a day; a provider’s reply is never promised for it', () => {
    assert.match(replyWords(null), /within one working day/)
    assert.equal(replyWords('Harbour Training'), 'Harbour Training will reply to you by email or phone.')
  })
  it('an enquiry about no course reads as a sentence', () => {
    assert.equal(aboutWords(GENERAL_ENQUIRY), 'team training')
    assert.equal(aboutWords('Fire Marshal'), 'Fire Marshal')
  })
  it('no template can carry the person’s name, contact details or message', () => {
    for (const key of ['enquiry-received', 'enquiry-passed', 'new-enquiry', 'admin-new-enquiry']) {
      const allowed = ['firstName', 'provider', 'reference', 'about', 'reply', 'course', 'kind', 'people']
      assert.deepEqual(TEMPLATES[key]!.placeholders.filter((p) => !allowed.includes(p)), [], key)
    }
    // the two the person gets don't even greet by name: the form takes any address
    for (const key of ['enquiry-received', 'enquiry-passed']) assert.ok(!TEMPLATES[key]!.placeholders.includes('firstName'), key)
  })
})
