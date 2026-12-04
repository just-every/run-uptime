// Both responses on this wire are short. Bound chunked input as well as declared lengths.
export async function smallJson(message: Request | Response, limit: number) {
  const reader = message.body?.getReader()
  if (!reader) return null
  const bytes = new Uint8Array(limit)
  let used = 0
  try {
    for (;;) {
      const { value, done } = await reader.read()
      if (done) break
      if (used + value.length > limit) { await reader.cancel(); return null }
      bytes.set(value, used)
      used += value.length
    }
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(0, used)))
  } catch { return null } finally { reader.releaseLock() }
}
