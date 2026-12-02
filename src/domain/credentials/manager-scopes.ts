// Manager credentials are a distinct workspace grant. Neither a read key nor
// a definition-import key can be upgraded by mixing scopes at issuance.
export function managerScopes(scopes: unknown): scopes is ('uptime:manage' | 'uptime:backup')[] {
  return Array.isArray(scopes) && scopes.length > 0 && scopes.length <= 2 &&
    new Set(scopes).size === scopes.length && scopes.every(s => s === 'uptime:manage' || s === 'uptime:backup')
}
