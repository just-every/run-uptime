// What a monitor watches, as a comparable key: protocol family plus normalized target. HTTP and keyword checks
// share a family (both fetch the URL); host names compare without case or a trailing dot; the URL parser
// normalizes scheme, default port and percent-encoding. Anything else has no key and matches nothing.
const host = (value: unknown) => typeof value === 'string' && value ? value.toLowerCase().replace(/\.$/, '') : null

export function watchedTarget(definition: any): string | null {
 try {
  if (['http', 'keyword'].includes(definition?.type) && typeof definition.url === 'string') {
   const url = new URL(definition.url)
   url.hostname = host(url.hostname) ?? ''
   return `http ${String(definition.method ?? 'GET').toUpperCase()} ${url.href}`
  }
  const target = definition?.type === 'tcp' ? [host(definition.tcp?.host), definition.tcp?.port]
   : definition?.type === 'ping' ? [host(definition.ping?.host)]
   : definition?.type === 'mail' ? [definition.mail?.protocol, host(definition.mail?.host), definition.mail?.port]
   : definition?.type === 'dns' ? [host(definition.dns?.name), definition.dns?.recordType, definition.dns?.nameserver]
   : null
  return target && target.every(part => part !== null && part !== undefined) ? `${definition.type} ${target.join(' ')}` : null
 } catch { return null }
}

// The first existing monitor watching each target, by its key.
export function watchedMonitors(monitors: {id: string; definition: any}[]) {
 const watched = new Map<string, {id: string; name: string}>()
 for (const monitor of monitors) {
  const key = watchedTarget(monitor.definition)
  if (key && !watched.has(key)) watched.set(key, {id: monitor.id, name: monitor.definition.name})
 }
 return watched
}
