import { error } from './errors.ts'

/** A policy larger than this could not be stored either: it is what one D1 row holds. */
export const POLICY_BYTES = 2_000_000
/** One compact signed request (an installer's grant, a relay pull) or one answer from a page of the door. */
export const REQUEST_BYTES = 8192

export class BodyTooLarge extends Error {
  max: number
  constructor(max: number) { super('body_too_large'); this.max = max }
  get response() { return error('body_too_large', 413, { max_bytes: this.max }) }
}

/** The body as strict UTF-8 text. It counts the bytes that arrive, whatever a header says, and stops reading past `max`. */
export async function boundedText(request: Request, max: number): Promise<string> {
  const reader = request.body?.getReader(), decoder = new TextDecoder('utf-8', { fatal: true })
  if (!reader) return ''
  let size = 0, text = ''
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) return text + decoder.decode()
      size += value.byteLength
      if (size > max) { await reader.cancel(); throw new BodyTooLarge(max) }
      text += decoder.decode(value, { stream: true })
    }
  } finally { reader.releaseLock() }
}
