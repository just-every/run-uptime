import type {AuthBindings} from '../../domain/operator-auth.server.ts'

export const installerJob = 'incident-note'

export function installerSettings(env: AuthBindings) {
 const monitor = env.UPTIME_INSTALLER_MONITOR_ID
 if (!monitor || monitor.trim() !== monitor || monitor.length > 100 || /[\x00-\x1f\x7f]/.test(monitor) ||
     env.RER_DEMO === '1' || !env.RER_OWNER_CLAIM_INSTALLATION_ID || !env.RER_OWNER_CLAIM_ISSUER ||
     !env.UPTIME_ORIGIN || env.RER_OWNER_CLAIM_APP_ORIGIN !== env.UPTIME_ORIGIN ||
     !env.RER_OWNER_CLAIM_PUBLIC_KEYS || !env.RER_AGENT_INSTALLER_KEYS) return null
 try {
  const keys: Record<string, JsonWebKey> = JSON.parse(env.RER_AGENT_INSTALLER_KEYS)
  if (!keys || Array.isArray(keys) || typeof keys !== 'object' || !Object.keys(keys).length ||
      Object.values(keys).some(key => !key || key.kty !== 'EC' || key.crv !== 'P-256' || !key.x || !key.y || 'd' in key)) return null
  return {monitor, keys, installation:env.RER_OWNER_CLAIM_INSTALLATION_ID, issuer:env.RER_OWNER_CLAIM_ISSUER}
 } catch { return null }
}
