import { describe, expect, it } from 'vitest'
import { mentionedIds } from './workflow'

const people = [
  { user_id: 'a', name: 'Ann' },
  { user_id: 'b', name: 'Ann Lee' },
  { user_id: 'c', name: 'Dr. K. Rao' },
]

describe('mentionedIds', () => {
  it('finds members named after an @', () => {
    expect(mentionedIds('please check @Ann Lee and @Dr. K. Rao', people).sort()).toEqual(['b', 'c'])
  })
  it('ignores names without an @ or typed as part of a longer word', () => {
    expect(mentionedIds('Ann Lee did this', people)).toEqual([])
    expect(mentionedIds('@Annabel looked', people)).toEqual([])
  })
  it('is case-insensitive and tolerates punctuation after the name', () => {
    expect(mentionedIds('thanks @ann, done', people)).toEqual(['a'])
  })
})
