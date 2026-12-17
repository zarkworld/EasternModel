import { describe, it, expect } from 'vitest'
import { classifyFetchedPage } from '../web-intercept'

describe('classifyFetchedPage', () => {
  it('recognises an English age-confirmation page', () => {
    const r = classifyFetchedPage({
      title: 'Age Verification',
      text: 'You must be 18 or older to enter this site. Please confirm your age. I am over 18 / Exit',
      status: 200,
      url: 'https://example.com/',
    })
    expect(r.kind).toBe('age-gate')
    expect(r.hint).toContain('computer_task')
    expect(r.hint).toMatch(/do not retry/i)
  })

  it('recognises Chinese and Japanese age gates', () => {
    expect(classifyFetchedPage({ title: '', text: '年龄确认：本站内容仅限已满18岁的用户，未成年请离开。', status: 200 }).kind)
      .toBe('age-gate')
    expect(classifyFetchedPage({ title: '年齢確認', text: 'あなたは18歳以上ですか？はい / いいえ', status: 200 }).kind)
      .toBe('age-gate')
  })

  it('recognises a captcha / bot check', () => {
    expect(classifyFetchedPage({ title: 'Just a moment...', text: 'Checking your browser before accessing the site.', status: 200 }).kind)
      .toBe('captcha')
    expect(classifyFetchedPage({ title: '', text: '请完成人机验证，输入验证码后继续。', status: 200 }).kind)
      .toBe('captcha')
  })

  it('recognises a login wall', () => {
    expect(classifyFetchedPage({ title: 'Sign in', text: 'Please log in to continue reading this article.', status: 200 }).kind)
      .toBe('login-wall')
    expect(classifyFetchedPage({ title: '', text: '该内容需要登录后查看，请先登录。', status: 200 }).kind)
      .toBe('login-wall')
    expect(classifyFetchedPage({ title: '', text: 'x'.repeat(100), status: 401 }).kind).toBe('login-wall')
  })

  it('recognises an empty / script-only page', () => {
    expect(classifyFetchedPage({ title: 'App', text: '', status: 200 }).kind).toBe('empty')
    expect(classifyFetchedPage({ title: '', text: 'Loading…', status: 200 }).kind).toBe('empty')
  })

  it('recognises a refused fetch by status', () => {
    expect(classifyFetchedPage({ title: 'Forbidden', text: 'nope', status: 403 }).kind).toBe('blocked')
    expect(classifyFetchedPage({ title: '', text: 'slow down', status: 429 }).kind).toBe('blocked')
  })

  it('passes a normal article as ok with no hint', () => {
    const r = classifyFetchedPage({
      title: 'The history of tea',
      text: 'The history of tea spans centuries. '.repeat(30),
      status: 200,
      url: 'https://example.com/tea',
    })
    expect(r).toEqual({ kind: 'ok', hint: '' })
  })

  it('does not flag a long article that merely mentions age verification or login', () => {
    const text = 'Regulators debated age verification and login requirements at length. '.repeat(120)
    expect(classifyFetchedPage({ title: 'Policy debate', text, status: 200 }).kind).toBe('ok')
  })

  it('does not flag a short real page as empty', () => {
    expect(classifyFetchedPage({ title: 'Tea', text: 'The history of tea spans centuries.', status: 200 }).kind).toBe('ok')
  })
})
