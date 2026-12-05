import type * as Door from '../../base/modules/agent-door/types.ts'
export type {Person, Principal} from '../../base/modules/agent-door/types.ts'
export interface InstallerJob { id: string; title: string; scopes: string[]; specialist?: string | null }
export interface AgentDoorOptions extends Door.AgentDoorOptions {
 installer?: {keys: Record<string, JsonWebKey> | null; sponsor(): Promise<Door.Person | null>; jobs: InstallerJob[]}
}
export interface Runtime extends Door.Runtime { options: AgentDoorOptions }
