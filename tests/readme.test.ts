// @vitest-environment node
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

describe('setup prompt', () => {
  const prompt = readFileSync('SETUP-PROMPT.md', 'utf8').trim()
  const readme = readFileSync('README.md', 'utf8')
  it('is in the README word for word, so the copy button gives the current prompt', () => {
    expect(readme).toContain(prompt)
  })
  it('asks only for the two Plaid keys in the Deploy button', () => {
    for (const link of [prompt, readme]) expect(link).toContain('env=PLAID_CLIENT_ID%2CPLAID_SECRET&')
  })
  it('never asks for a key or password in the chat', () => {
    expect(prompt).toMatch(/Never ask me to paste a key or password into this chat/)
  })
})
