import { describe, expect, it } from 'vitest'
import { formatBytes, friendlyError, isActive, precheck } from './documents'

const file = (name: string, size = 1000, type = '') => new File([new Uint8Array(size)], name, { type })

describe('precheck', () => {
  it('accepts supported files', () => {
    for (const n of ['a.pdf', 'b.JPG', 'c.jpeg', 'd.png', 'e.webp']) expect(precheck(file(n))).toBeNull()
  })
  it('accepts a camera photo with no useful name by MIME type', () => {
    expect(precheck(file('image', 1000, 'image/jpeg'))).toBeNull()
  })
  it('rejects wrong types, empty files and files over 10 MB', () => {
    expect(precheck(file('notes.txt'))).toMatch(/Only PDF/)
    expect(precheck(file('a.pdf', 0))).toMatch(/empty/)
    expect(precheck(file('big.pdf', 10 * 1024 * 1024 + 1))).toMatch(/over 10 MB/)
  })
})

describe('friendlyError', () => {
  it('has copy for every upload and OCR error code', () => {
    const codes = ['unsupported_type', 'file_too_large', 'too_many_pages', 'encrypted_pdf', 'corrupt_file', 'empty_file', 'image_too_large', 'too_many_files', 'rate_limited', 'storage_unavailable', 'ocr_unavailable', 'ocr_timeout', 'processing_failed', 'network_error', 'timeout']
    for (const c of codes) expect(friendlyError(c, 'raw server text')).not.toBe('raw server text')
  })
  it('falls back to the server message, then a generic one', () => {
    expect(friendlyError('mystery', 'Server says no')).toBe('Server says no')
    expect(friendlyError(null, null)).toMatch(/Something went wrong/)
  })
})

it('formats sizes and detects running jobs', () => {
  expect(formatBytes(500)).toBe('1 KB')
  expect(formatBytes(2.5 * 1024 * 1024)).toBe('2.5 MB')
  expect(isActive('QUEUED') && isActive('PROCESSING') && !isActive('OCR_DONE') && !isActive('FAILED')).toBe(true)
})
