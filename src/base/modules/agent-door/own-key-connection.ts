import type { AgentDoorOptions } from './types.ts'

/** What an agent needs to connect, ready to copy. The seed id and origin are checked by the registry, so nothing here needs quoting. */
export function ownKeyConnection({ seed, origin }: Pick<AgentDoorOptions, 'seed' | 'origin'>, key: string) {
  const address = `${origin}/mcp`
  return {
    address,
    claude_code: `claude mcp add --scope user --transport http ${seed} ${address} --header "Authorization: Bearer ${key}"`,
    codex: `[mcp_servers.${seed}]\nurl = "${address}"\nhttp_headers = { Authorization = "Bearer ${key}" }`,
  }
}

/** An address only this computer can open: the agent has to run here too. */
export const onlyThisComputer = (origin: string) => /^(localhost|.+\.localhost|127(\.\d+){3}|\[::1\])$/.test(new URL(origin).hostname)
