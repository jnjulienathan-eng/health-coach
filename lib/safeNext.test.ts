import { describe, expect, it } from 'vitest'
import { safeNext } from './safeNext'

describe('safeNext', () => {
  it.each(['/', '/?tab=x', '/oauth/authorize?client_id=a&redirect_uri=https%3A%2F%2Fclaude.ai%2Fcb', '/api/oura/connect'])('keeps %s', path => {
    expect(safeNext(path)).toBe(path)
  })

  it.each([
    'https://evil.com', 'http:evil.com', '//evil.com', '///evil.com', '/\\evil.com', '\\\\evil.com', '/\t/evil.com', '/\n/evil.com',
    '/.//evil.com', '/x/..//evil.com', '/a\\b', 'javascript:alert(1)', 'evil.com', '', ' /x', '/login', '/login?next=/login',
    null, undefined, 5, ['/a', '/b'],
  ])('turns %j into /', path => {
    expect(safeNext(path)).toBe('/')
  })
})
