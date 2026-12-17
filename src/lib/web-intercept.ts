/**
 * Classify what `web_fetch` actually got back.
 *
 * A fetched age-confirmation page, captcha or login wall used to arrive as
 * ordinary page text, so the model read the wall, retried the same domain
 * with different parameters, and hit the same wall again. Naming the page
 * type up front — with the instruction to change route instead of retrying —
 * breaks that loop. Pure logic; the caller adds repeat-count escalation.
 */

export type FetchedPageKind = 'ok' | 'age-gate' | 'captcha' | 'login-wall' | 'empty' | 'blocked'

export interface FetchedPageInput {
  title?: string
  text?: string
  status?: number
  url?: string
}

export interface FetchedPageClassification {
  kind: FetchedPageKind
  /** One instruction line for the model; '' when kind is 'ok'. */
  hint: string
}

const CHANGE_ROUTE =
  'Do not retry this domain with different parameters. Change route instead: '
  + 'open it in the real browser (computer_task), use a different source, or ask the user to take over.'

const HINTS: Record<Exclude<FetchedPageKind, 'ok'>, string> = {
  'age-gate': `This is an age-confirmation page, not the content. ${CHANGE_ROUTE}`,
  captcha: `This is a captcha / bot check, not the content. ${CHANGE_ROUTE}`,
  'login-wall': `This is a login wall, not the content. ${CHANGE_ROUTE}`,
  empty: `The page returned almost no readable text (likely script-rendered). ${CHANGE_ROUTE}`,
  blocked: `The site refused this fetch. ${CHANGE_ROUTE}`,
}

/**
 * Intercept pages are short. A long article that merely *mentions* age
 * verification or logging in is content, not a wall, so body patterns only
 * count below this length; a matching title counts at any length.
 */
const WALL_MAX_CHARS = 4000
/** Below this many readable characters there is no article to speak of. */
const EMPTY_MAX_CHARS = 20

const AGE_GATE =
  /age verification|verify your age|confirm your age|are you (over|at least) (18|21)|must be (18|21)|18\+|adults only|年龄确认|年龄验证|未成年|已满\s?18|年满十八|18\s?歳|年齢確認|成人向け/i
const CAPTCHA =
  /captcha|verify (that )?you are human|are you a robot|checking your browser|just a moment|人机验证|验证码|認証|私はロボットではありません/i
const LOGIN_WALL =
  /(please|you must|need to|have to) (log ?in|sign ?in)|(log ?in|sign ?in) to (continue|view|read|access)|members only|请先?登录|需要登录|登录后(查看|访问|继续)|ログイン(して|が必要)|サインインして/i
const BLOCKED_TEXT = /access denied|403 forbidden|请求被拒绝|アクセスが拒否|forbidden/i
const TITLE_WALL: [RegExp, Exclude<FetchedPageKind, 'ok' | 'empty'>][] = [
  [AGE_GATE, 'age-gate'],
  [CAPTCHA, 'captcha'],
  [/^(log ?in|sign ?in|登录|ログイン)/i, 'login-wall'],
  [BLOCKED_TEXT, 'blocked'],
]

export function classifyFetchedPage(input: FetchedPageInput): FetchedPageClassification {
  const title = (input.title ?? '').trim()
  const text = (input.text ?? '').trim()
  const status = input.status ?? 0
  const done = (kind: FetchedPageKind): FetchedPageClassification =>
    ({ kind, hint: kind === 'ok' ? '' : HINTS[kind] })

  // A wall named in the title is a wall even if the body carries page furniture.
  for (const [re, kind] of TITLE_WALL) {
    if (title && re.test(title)) return done(kind)
  }
  if (text.length <= WALL_MAX_CHARS) {
    if (CAPTCHA.test(text)) return done('captcha')
    if (AGE_GATE.test(text)) return done('age-gate')
    if (LOGIN_WALL.test(text)) return done('login-wall')
    if (BLOCKED_TEXT.test(text) && text.length <= EMPTY_MAX_CHARS * 10) return done('blocked')
  }
  if (status === 401) return done('login-wall')
  if (status === 403 || status === 429 || status === 451) return done('blocked')
  if (text.length < EMPTY_MAX_CHARS) return done('empty')
  return done('ok')
}
