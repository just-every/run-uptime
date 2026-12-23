import type { Runtime } from './types.ts'
import { pageScript, pageStyle } from './page-style.ts'
import { visible } from './visible-text.ts'

/** The frame every person page stands in, and the few pieces they share. */
export const escape = (value: unknown) => visible(String(value ?? '')).replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]!)
// The server writes UTC; the page script rewrites every <time> and the zone line in the viewer's own zone.
const utc = new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
export const time = (value: string | number) => {
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? '' : `<time datetime="${date.toISOString()}">${escape(utc.format(date))}</time>`
}
export const zone = '<p class="meta" data-time-zone>Times are UTC.</p>'
export const action = (url: string, label: string, attributes = '', fields = '') => `<form action="${escape(url)}" method="post" data-json-action>${fields}<button type="submit" ${attributes}>${escape(label)}</button></form>`
/** In place of the buttons, for a session that only reads. */
export const openFromBusiness = (rt: Runtime, to = 'answer') => `<div class="notice" data-person-proof><p>You can read this here. To ${to}, open ${escape(rt.options.name)} from your Business. That shows it is you. If you do not own it, sign out and sign in again.</p>${rt.options.trust ? `<a class="button" href="${escape(rt.options.trust.issuer)}">Go to your Business</a>` : ''}</div>`

/** `script` runs after the shared page script. Like it, it is fixed text: values arrive through escaped HTML. */
export function shell(rt: Runtime, title: string, content: string, status = 200, current = false, script = ''): Response {
  const nonce = crypto.randomUUID().replaceAll('-', '')
  return new Response(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escape(title)} · ${escape(rt.options.name)}</title><style nonce="${nonce}">${pageStyle}</style><link rel="stylesheet" href="/rer-theme.css"></head><body><a class="skip" href="#main">Skip to content</a><header><a href="/app">${escape(rt.options.name)}</a><nav aria-label="Main"><a href="/agents"${current ? ' aria-current="page"' : ''}>Agents</a></nav></header><main id="main"><div id="action-status" class="status" role="status" aria-live="polite" tabindex="-1"></div>${content}<noscript>Turn on JavaScript to approve, decline or save.</noscript></main><script nonce="${nonce}">${pageScript}${script}</script></body></html>`, {
    status, headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'referrer-policy': 'no-referrer', 'x-content-type-options': 'nosniff', 'x-robots-tag': 'noindex',
      'content-security-policy': `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'self' 'nonce-${nonce}'; font-src 'self'; img-src 'self'; connect-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'` },
  })
}
