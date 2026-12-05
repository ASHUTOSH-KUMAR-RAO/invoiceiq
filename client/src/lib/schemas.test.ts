import { loginSchema, passwordChecks, passwordStrength, registerSchema } from './schemas'

const base = { name: 'Asha', email: 'a@b.com', organization_name: 'Acme' }

describe('password rules', () => {
  it.each(['short1', 'onlyletters', '12345678', 'a1'.repeat(40)])('rejects %s', (password) => {
    expect(registerSchema.safeParse({ ...base, password }).success).toBe(false)
  })
  it('accepts a letter + number between 8 and 72 chars', () => {
    expect(registerSchema.safeParse({ ...base, password: 'Sup3rSecret' }).success).toBe(true)
  })
  it('grades strength', () => {
    expect(passwordStrength('')).toBe('empty')
    expect(passwordStrength('abc')).toBe('weak')
    expect(passwordStrength('Sup3rSecret')).toBe('good')
    expect(passwordStrength('Sup3rSecret!Phrase')).toBe('strong')
    expect(passwordChecks('abc').filter((c) => c.ok)).toHaveLength(1)
  })
})

it('login needs a valid email', () => {
  expect(loginSchema.safeParse({ email: 'nope', password: 'x' }).success).toBe(false)
})
