export type Role = 'owner' | 'admin' | 'member';
export type SessionKind = 'native' | 'review' | 'oidc' | 'password' | 'dev';
export interface Operator<R extends string = Role> { id: string; email: string; displayName: string; role: R; status: 'invited' | 'active' | 'inactive'; version: number; createdAt: number }
/** An operator as the members list shows it: needsInvite when only a new, accepted invitation lets them sign in (a cancelled invitation, or staff held by an archive restore). */
export interface OperatorListing<R extends string = Role> extends Operator<R> { needsInvite: boolean }
export interface Session<R extends string = Role> { issuer?: string; subject?: string; sid?: string; id: string; kind: SessionKind; operatorId: string; operator: Operator<R>; createdAt: number; expiresAt: number }
export interface CompletedSession<R extends string = Role> { session: Pick<Session<R>, 'id' | 'kind' | 'createdAt' | 'expiresAt'>; operator: Operator<R>; cookie: string; returnTo: string }
export interface MailMessage { deliveryId: string; from: string; to: string[]; subject: string; text: string; html: string; headers: Record<string, string>
  kind?: 'auth' | 'transactional' | 'bulk';
}
export interface MailSender { send(message: MailMessage): Promise<{ status: 'accepted' | 'rejected' | 'rate_limited' | 'uncertain' | 'development'; provider: string; providerMessageId: string | null; code?: string }> }
/** One line each, at most 280 characters: `signIn` sits under the sign-in heading, `mail` closes sign-in and invitation mail, `lobby` is the Lobby's line (read by the Lobby, ignored here). */
export interface BrandWording { signIn?: string; mail?: string; lobby?: string }
export interface AuthBranding { productName?: string; accentColor?: string; signInPath?: string; /** Same-origin root-relative image pathname served by the installation. */ mark?: string; /** Public HTTPS logo shown in place of the seed mark. */ logoUrl?: string; /** Same-origin path of the seed's served rer-theme.css. */ theme?: string; /** The installation's customer-facing wording from its branding source (src/branding.json `wording`); other keys are ignored. */ wording?: BrandWording }
export interface AuthPresentation { readonly productName: string; readonly accentColor: string; /** True when the seed supplied accentColor: it then wins over a theme's --rer-accent. */ readonly accentChosen?: true; readonly signInPath: string; readonly mark?: string; readonly theme?: string; readonly wording?: Readonly<Pick<BrandWording, 'signIn' | 'mail'>> }
export interface LinkPreview { kind: 'magic' | 'invite' | 'step_up' | 'email' | 'owner'; expiresInMinutes: number }
/** A step-up confirmation proves the session's operator again; it issues no new session. */
export interface StepUpConfirmed { stepUp: StepUpAction; returnTo: string; cookie?: undefined }
export type StepUpAction = 'providers:unlink' | 'providers:relink' | 'domains:change' | 'owner:transfer' | 'export' | 'delete' | 'credentials:mint' | 'email:change' | 'business:stop' | 'owner-key:replace';
export const STEP_UP_ACTIONS: readonly StepUpAction[];
export type ProviderPreset = 'auth' | 'google' | 'microsoft' | 'okta' | 'legacy-rs256';
/** One identity provider. Secrets and the private key are server bindings, never source text. */
export interface IdentityProviderConfig {
  /** Route and pin id: /auth/oidc/<id>/start and /auth/oidc/<id>/callback. */
  id: string;
  preset: ProviderPreset;
  /** Auth and Okta: the exact HTTPS issuer. Google's is fixed; Microsoft's comes from tenant. */
  issuer?: string;
  tenant?: string;
  /** Explicit same-origin callback, including an incumbent path outside /auth/oidc/. */
  redirectUri?: string;
  /** Required only for legacy-rs256: exact HTTPS endpoints trusted for verified email. */
  endpointPins?: { authorization: string; token: string; jwks: string };
  clientId: string;
  label?: string;
  /** Default: private_key_jwt (no shared secret). Auth accepts only private_key_jwt. */
  tokenAuthMethod?: 'private_key_jwt' | 'client_secret_basic' | 'client_secret_post';
  clientSecret?: string;
  /** The app's private JWK (ES256 or RS256) with kid; the provider holds its public half. */
  privateKey?: JsonWebKey & { kid: string };
  /** Explicit issuer-scoped sub to existing operator email associations; the only way Microsoft and Okta identify a person. */
  subjectEmails?: Record<string, string>;
  additionalAudiences?: string[];
  endpointOrigins?: string[];
  /** Auth only: the lowest oidc-provider interface version accepted (at least the module's minimum). */
  minimumVersion?: string;
}
export interface AuthConfig {
  dependencies?: boolean;
  /** Trusted edition SQL selecting one nonnegative INTEGER named generation on this D1. */
  ownerMailRestoreGenerationSql?: string;
  /** Name: 1-80 characters; accent: #rrggbb; signInPath: same-origin absolute path. */
  branding?: AuthBranding;
  origin: string; OWNER_EMAIL: string; SESSION_SECRET: string; INSTALLATION_KEY?: string; INSTALLATION_KEY_PREVIOUS?: string; SETUP_TOKEN?: string; MAIL_FROM?: string;
  /** Local HTTP is allowed only for literal localhost, 127.0.0.1 or [::1] with matching Host. */
  local?: boolean; allowList?: string[]; linkSeconds?: number;
  /** How long an unused session lasts, in seconds (7 days by default, at most 30). */
  sessionSeconds?: number;
  /** The fixed end of a native or password session in regular use, from its sign-in: 30 days by default and at most, or sessionSeconds when only that is set. */
  sessionMaxSeconds?: number;
  /** Invitation lifetime in seconds, up to seven days (the default); independent of sign-in/step-up links. */
  invitationSeconds?: number;
  review?: { enabled: boolean; operatorEmail: string }; reviewSeconds?: number;
  limitWindowSeconds?: number; ipLimit?: number; emailLimit?: number;
  /** Issuers the original admitVerifiedIdentity/createIdentityAdmission seams accept. */
  externalIssuers?: string[];
  /** Linked identity providers, offered as "Continue with…" on the sign-in page. */
  providers?: IdentityProviderConfig[];
  /** Independent secret of at least 32 characters for provider transactions; required with providers. */
  OIDC_TRANSACTION_SECRET?: string;
  identityTimeoutMs?: number; identityStartLimit?: number;
}
export type Action = 'operators:list' | 'operators:invite' | 'operators:deactivate' | 'operators:reactivate' | 'operators:role' | 'sessions:list' | 'sessions:revoke' | 'providers:manage' | 'domains:manage';
export interface PolicyInput { actor: Operator; action: Action; target?: Operator; role?: Role }
export type RolePolicy = (input: PolicyInput) => boolean | Promise<boolean>;
/** Minimal structural D1 binding contract, compatible with Workers D1Database. */
export interface Database {
  prepare(sql: string): Statement;
  batch(statements: Statement[]): Promise<Result[]>;
}
export interface Statement {
  bind(...values: unknown[]): Statement;
  first<T = Record<string, unknown>>(): Promise<T | null>;
  all<T = Record<string, unknown>>(): Promise<Result<T>>;
  run<T = Record<string, unknown>>(): Promise<Result<T>>;
}
export interface Result<T = Record<string, unknown>> { results: T[]; meta: { changes: number } }
/**
 * Cryptographically verified principal, the identity layer's output. Its email
 * counts only when emailVerified is true and any emailVerifiedAt (ms) is within
 * 30 days. associatedEmail comes only from trusted server configuration.
 */
export interface VerifiedPrincipal { issuer: string; subject: string; provider?: string; email?: string; emailVerified?: boolean; emailVerifiedAt?: number; amr?: string[] }
export interface Principal extends VerifiedPrincipal { associatedEmail?: string; sid?: string; datedEmailRequired?: boolean; providerGeneration?: number; providerPin?: { id: string; issuer: string; clientId: string; linkedAt: number } }
export interface VerifiedIdentity extends VerifiedPrincipal { email: string; emailVerified: true }
/** Deployment-owned association, never populated from token claims or HTTP input. */
export interface IdentityAdmissionConfig { issuer: string; subjectEmails?: Record<string, string> }
export type IdentityAdmission<R extends string = Role> = (request: Request, identity: VerifiedPrincipal, input?: { returnTo?: string }) => Promise<CompletedSession<R>>;
export type AuthAuditAction = 'operators.invite' | 'operators.cancel-invite' | 'operators.deactivate' | 'operators.reactivate' | 'operators.role' | 'sessions.revoke' | 'domains.rule.set' | 'domains.rule.lift' | 'providers.unlink' | 'providers.relink';
/** OA administrative mutation metadata only; no private identity, record or file data. */
export interface AuthAuditEvent {
  action: AuthAuditAction;
  /** Opaque oa_operators.id of the authenticated actor. */
  actorId: string;
  /** Target oa_operators.id; null for domain and provider actions. */
  subjectId: string | null;
  /** New role/status, normalized domain, provider id, or null for session revocation. */
  detail: string | null;
  /** Action clock time in milliseconds since the Unix epoch. */
  now: number;
}
export type AuthAuditStatement = [sql: string, args: unknown[]];
export interface AuthHooks<R extends string = Role> {
  /** Before an email link is sent to an active operator. Return false to send nothing; the public answer is unchanged. */
  beforeMagicLink?(input: { request: Request; email: string; operator: Operator<R> }): boolean | void | Promise<boolean | void>;
  /** Whether the app's sender can reach an address (true when absent). Return false where a relay refuses it: a new sign-in address there is an owner's decision. */
  mailReaches?(input: { email: string }): boolean | Promise<boolean>;
  /** After an email-link or provider sign-in completes. Return a returnTo to redirect; throw to refuse (the new session is revoked). */
  afterConfirm?(input: { request: Request; operator: Operator<R>; session: CompletedSession<R>['session']; method: 'email' | 'oidc'; returnTo: string }): void | { returnTo?: string } | Promise<void | { returnTo?: string }>;
  /** OA administration only: pure SQL generation for the same mutation batch. Failure refuses the action; no external writes. */
  audit?(input: AuthAuditEvent): AuthAuditStatement[] | Promise<AuthAuditStatement[]>;
}
export type { ScheduledPolicy, ScheduledPolicyDoor, PolicyApproval, PolicyRun } from './scheduled/index.mjs';
export interface BusinessSettingsIntegration {
  publicBrand(): Promise<{ displayName?: string; logo?: string }>;
  read(): Promise<{ document: { business: string } | null; rev: number; appliedAt: string | null; stopped: boolean }>;
  /** The OA actor fence is supplied for an atomic owner-authority check. */
  stop(actor: string, guard?: { sql: string; args: unknown[] }): Promise<void>;
}
export interface BusinessTeamRow { email: string; operatorId: string | null; invite: number; state: 'invited' | 'active' | 'inactive' | 'conflict' }
export interface BusinessTeamAdapter {
  ownerEmail(): Promise<string | null>;
  ownerEmails(): Promise<string[]>;
  prepare(input: {
    members: Array<{ email: string; name: string; role: 'admin' | 'member'; invite: number }>;
    managed: BusinessTeamRow[]; ownerEmail: string; roles: { admin: string; member: string };
    /** Evaluated after the Business revision/nonce CAS in the same D1 batch. */
    guard: { sql: string; args: unknown[] };
  }): Promise<{ statements: Statement[]; rows: BusinessTeamRow[]; afterCommit(): Promise<void> }>;
}
/** Optional application admissions. Persistence stores only the link digest.
 * Consume must validate live eligibility and atomically burn the proof, admit
 * the operator and persist the supplied native session. */
export interface DeferredEmailSignIn {
  issue(proof: { email: string; hash: string; expiresAt: number; returnTo: string; now: number }): Promise<boolean>;
  revoke(digest: string): Promise<void>;
  preview(digest: string, now: number): Promise<{ email: string; expiresAt: number } | null>;
  consume(digest: string, email: string, now: number, session: { id: string; hash: string; expiresAt: number }): Promise<{ returnTo: string } | null>;
}
export interface AuthOptions<R extends string = Role> {
  /** Lets an Open the Business signed for its owner prove that owner; see ../owner-claim/business-open.mjs. */
  businessOpenProof?: import('../owner-claim/business-open.mjs').BusinessOpenProof;
  businessSettings?: BusinessSettingsIntegration;
  /** The company whose app this is, named in invitation, sign-in and confirmation mail. Read for each mail, from what the
   * installation knows and never from what a visitor typed. Default: the name in `businessSettings`. */
  companyName?(): Promise<string | undefined>;
  /** Enables the deployment-signed owner mail check for this Worker version. */
  mailProofDeployment?: {
    RER_DEPLOY_FINGERPRINT?: string; RER_DEPLOY_VERSION?: string; RER_VERSION?: { id: string };
    RER_DEMO?: string; MAIL_PROVIDER?: string; MAIL_RELAY_URL?: string;
  };
  /** A transport for the ordinary sender test when sign-in uses a specialized wrapper. */
  mailProofSender?: MailSender;
  /** OA store only: trusted source, re-read at approval/run/action time. */
  scheduledPolicies?: () => import('./scheduled/index.mjs').ScheduledPolicy[];
  db: Database; config: AuthConfig; mailSender?: MailSender; clientIp: (request: Request) => string | Promise<string>; rolePolicy?: RolePolicy; clock?: () => number;
  hooks?: AuthHooks<R>;
  deferredEmailSignIn?: DeferredEmailSignIn;
  /** The runtime's fetch for provider discovery, JWKS and token calls (it must honour redirect: 'manual' and AbortSignal). */
  fetch?: typeof globalThis.fetch;
  /** The Worker's waitUntil for owner-only link delivery and background provider checks. */
  waitUntil?: (promise: Promise<unknown>) => void;
}
/** A person as the identity layer sees them through an accounts adapter. */
export interface AccountPerson { id: string; email: string; status: 'active' | 'invited' | 'inactive'; owner: boolean; [extra: string]: unknown }
/**
 * The accounts adapter interface: what identity needs from an app's own
 * accounts. Base's oa_ store implements it; a seed with its own tables may too.
 */
export interface AccountsAdapter<R extends string = Role> {
  findByEmail(email: string): Promise<AccountPerson | null>;
  findBinding(principal: { issuer: string; subject: string }): Promise<AccountPerson | null>;
  /** Never rebinds a principal bound to someone else; binds only proven emails or explicit associations; revokes earlier passwords. */
  bind(input: { issuer: string; subject: string; person: AccountPerson; associated: boolean }): Promise<boolean>;
  issueSession(input: { person: AccountPerson; principal: Principal; method: 'oidc'; returnTo?: string; request: Request; verifiedOwnerEmail?: string }): Promise<CompletedSession<R> | null>;
  bindAndIssueSession?(input: { person: AccountPerson; principal: Principal; method: 'oidc'; returnTo?: string; request: Request; verifiedOwnerEmail?: string }): Promise<CompletedSession<R> | null>;
  revokeSession(sessionId: string): Promise<void>;
  owner(): Promise<AccountPerson | null>;
  currentBoundSubject?(input: {personId:string;issuer:string}):Promise<string|null>;
  identityEnabled?():Promise<boolean>;
  acceptInvitation?(input: { person: AccountPerson; principal: Principal; returnTo?: string; request: Request }): Promise<CompletedSession<R> | null>;
  requiredProvider?(email: string): Promise<string | null>;
}
export interface Admission<R extends string = Role> {
  admit(request: Request, principal: Principal, input?: { returnTo?: string }): Promise<CompletedSession<R>>;
  readonly accounts: AccountsAdapter<R>;
}
export interface ProviderEntry { id: string; label: string; preset: ProviderPreset; startPath: string; visible: boolean; linked: boolean; pendingRelink: boolean }
export interface ProviderLink {
  id: string; preset: ProviderPreset; status: 'linked' | 'unlinked'; issuer: string; clientId: string; jwks: string; authorization: string; token: string;
  algorithms: Array<'ES256' | 'RS256'>; tokenAuthMethod: string; responseIssuer: boolean; interfaceVersion: string | null; linkedAt: number;
  healthy?: boolean;
  pendingIssuer: string | null; pendingClientId: string | null; pendingPreset: string | null; pendingAt: number | null;
}
export interface IdentityProviders {
  readonly ids: readonly string[];
  readonly signInPath?: string;
  readonly callbackPaths?: Readonly<Record<string, string>>;
  begin(request: Request, id: string, input?: { returnTo?: string }): Promise<Response>;
  callback(request: Request, id: string): Promise<Response>;
  registrationEnabled?(issuer: string): Promise<boolean>;
  list(): Promise<ProviderEntry[]>;
  relink(id: string): Promise<ProviderLink | null>;
  unlink(id: string): Promise<void>;
  links(): Promise<ProviderLink[]>;
}
export interface DomainRule { domain: string; providerId: string; createdAt: number }
export interface OperatorAuth<R extends string = Role> {
  /** OA accounts only. Signed Business documents must be verified before calling. */
  readonly businessTeam?: BusinessTeamAdapter;
  readonly businessSettings?: BusinessSettingsIntegration;
  publicPresentation?(): Promise<AuthPresentation>;
  businessSettingsInfo?(request: Request): Promise<{ business: string | null; rev: number; appliedAt: string | null; stopped: boolean }>;
  stopBusinessSettings?(request: Request): Promise<{ stopped: true }>;
  readonly scheduledPolicies?: import('./scheduled/index.mjs').ScheduledPolicyDoor;
  /** Key-gated local development or an isolated hosted demo; unavailable in production. */
  readonly oneClick?: {
    people(request: Request): Promise<Array<{ email: string; displayName: string; role: R; href: string }> | null>;
    enter(request: Request, input: { as?: string; returnTo?: string }): Promise<CompletedSession<R>>;
  };
  mintCredential(request:Request,input?:{expiresInSeconds?:number}):Promise<{id:string;token:string;expiresAt:number}>;
  authenticateCredential(request:Request):Promise<{id:string;personId:string;fence:number;kind:SessionKind}|null>;
  authorizeDependencySetup(request: Request, input: { token?: string }): Promise<boolean>;
  completeLocalSetup(request:Request):Promise<{complete:boolean}>;
  identitySettings(request:Request):Promise<{idpSignIn:boolean;providerSetup:{canEnable:boolean;providers:Array<{id:string;label:string;state:'linked'|'configured'|'unlinked'|'needs-relink'}>}}>;
  setIdentitySettings(request:Request,input:{idpSignIn:boolean}):Promise<{idpSignIn:boolean}>;
  requireEditorOwner(request:Request):Promise<Session<R>>;
  credentialFence(request:Request):Promise<{personId:string;fence:number;kind:SessionKind}>;
  checkCredentialFence(credential:{personId:string;fence?:number;kind?:SessionKind},request?:Request):Promise<boolean>;
  /** Frozen public branding only; contains no credentials or auth configuration. */
  readonly presentation: AuthPresentation;
  /** Whether this composition has a sender for email sign-in. */
  readonly emailSignInAvailable: boolean;
  /** The owner key routes (/auth/owner-key, /auth/owner-key/signin); null for other paths. */
  readonly ownerKey: (request: Request) => Promise<Response | null>;
  /** Linked identity providers; null when none is configured. */
  readonly providers: IdentityProviders | null;
  readonly admission: Admission<R>;
  readonly accounts: AccountsAdapter<R>;
  bootstrap(request: Request, input: { token: string; displayName: string; returnTo?: string }): Promise<CompletedSession<R>>;
  /** requiredProvider names the provider the address's domain must use, whoever asks. */
  requestOwnerMagicLink?(request: Request, input: { email: string; returnTo?: string }): Promise<{ status: 'accepted'; requiredProvider?: string }>;
  requestMagicLink(request: Request, input: { email: string; returnTo?: string }): Promise<{ status: 'accepted'; requiredProvider?: string }>;
  previewLink(request: Request, token: string | null): Promise<LinkPreview | null>;
  confirmLink(request: Request, input: { token: string }): Promise<CompletedSession<R> | StepUpConfirmed>;
  getSession(request: Request): Promise<Session<R> | null>;
  /** `proofCookie` clears what a signed Business Open left in this browser. Send both, each as a Set-Cookie of its own. */
  signOut(request: Request): Promise<{ cookie: string; proofCookie?: string }>;
  /** Remove sign-in rate counters from finished windows; call from a scheduled job. */
  expireLimits(): Promise<void>;
  /** `delivery: 'none'` means no message left this runtime (a development mail provider); `signInUrl` is then the key-gated local owner's way to open the invitation. */
  invite(request: Request, input: { email: string; displayName: string; role?: Role; returnTo?: string }): Promise<{ status: 'accepted'; delivery?: 'none'; signInUrl?: string }>;
  listOperators(request: Request): Promise<OperatorListing<R>[]>;
  /** Cancel a pending invitation using operators:deactivate policy; accepted invitations conflict. */
  cancelInvitation(request: Request, operatorId: string): Promise<Operator<R>>;
  setOperatorStatus(request: Request, operatorId: string, status: 'active' | 'inactive'): Promise<Operator<R>>;
  setRole(request: Request, operatorId: string, role: Role): Promise<Operator<R>>;
  /** Trusted server only: caller admits the delegated principal; native policy
   * and sponsor authority are checked again in each mutation transaction. */
  delegatedAdministration(input: { personId: string; auditLabel: string; agentId: string }): {
    invite(input: { email: string; displayName: string; role?: 'admin' | 'member'; returnTo?: string }): Promise<{ status: 'accepted' }>;
    setRole(operatorId: string, role: 'admin' | 'member'): Promise<Operator<R>>;
    listOperators(): Promise<OperatorListing<R>[]>;
  };
  listSessions(request: Request, operatorId?: string): Promise<Array<{ id: string; kind: SessionKind; createdAt: number; expiresAt: number; active: boolean }>>;
  revokeSession(request: Request, sessionId: string): Promise<void>;
  issueReviewSession(request: Request, input?: { returnTo?: string }): Promise<CompletedSession<R>>;
  /** Server-only: caller has verified the full OIDC protocol. Never bind untrusted JSON to this method. */
  admitVerifiedIdentity(request: Request, identity: VerifiedIdentity, input?: { returnTo?: string }): Promise<CompletedSession<R>>;
  /** Server-only configuration: snapshots exact subject associations; caller must verify the full OIDC protocol. */
  createIdentityAdmission(config: IdentityAdmissionConfig): IdentityAdmission<R>;
  /** Server-only: caller has verified a real password against this existing operator. Rate-limit that verifier independently. */
  admitVerifiedPassword(request: Request, operatorId: string, input?: { returnTo?: string }): Promise<CompletedSession<R>>;
  /** Email a step-up link to the signed-in operator's own address. */
  requestStepUp(request: Request, input: { action: StepUpAction; returnTo?: string }): Promise<{ status: 'accepted' }>;
  /** Refuse unless this session holds a fresh (10-minute) app-local email-link proof. Provider sessions never do by themselves. */
  requireStepUp(request: Request, action: StepUpAction): Promise<Session<R>>;
  /** Installation-local Business Open. Absent with native accounts. */
  businessOpen?: {
    begin(request: Request): Promise<Response>;
    /** `proofCookie` holds the Business's signed statement in the owner's browser. Send it as a Set-Cookie of its own, beside `cookie`. */
    complete(request: Request, input: { businessOpen: string; signed?: string }): Promise<CompletedSession<R> & { proofCookie?: string }>;
  };
  /** Whether this session shows that its person is there: an email link, an identity provider, a password, or a signed
   * Business Open that still holds. The installation claim, `rer signin` and the owner key never do. Absent with native accounts. */
  provesPerson?(request: Request): Promise<boolean>;
  /** The `rer signin` owner link (GET /auth/owner-signin): its preview, or null when invalid, used, expired or not the active owner's. Absent with native accounts. */
  previewOwnerSignIn?(request: Request, token: string | null): Promise<LinkPreview | null>;
  /** Consume the owner link once; records 'owner:signin-link' in oa_auth_audit and counts as a fresh step-up. */
  confirmOwnerSignIn?(request: Request, input: { token: string }): Promise<CompletedSession<R>>;
  /** The signed-in operator's own sign-in email; needs a fresh step-up proof. `confirm_sent`: nothing has changed yet, a
   * link went to the new address and counts once confirmed in this session. An owner's own address that no mail reaches
   * changes at once; for anyone else that is `owner_decides_email`. */
  changeEmail?(request: Request, input: { email: string }): Promise<Operator<R> | { status: 'confirm_sent' }>;
  /** Where no mail reaches the address: an owner with a fresh proof sets another active, non-owner operator's sign-in email. */
  decideEmail?(request: Request, input: { operatorId: string; email: string }): Promise<Operator<R>>;
  /** Whether this session holds a fresh proof of its person, or no mail reaches them to give one with. Ask it before a
   * session takes the whole backup or makes something that outlives it. */
  provenWhereMailReaches?(request: Request): Promise<boolean>;
  /** The signed-in operator's own display name (1-120 characters, trimmed). Absent with native accounts. */
  changeDisplayName?(request: Request, input: { displayName: string }): Promise<Operator<R>>;
  listDomainRules(request: Request): Promise<DomainRule[]>;
  /** provider null lifts the rule. Needs a fresh step-up proof. */
  setDomainRule(request: Request, input: { domain: string; provider: string | null }): Promise<DomainRule[]>;
  listProviders(request: Request): Promise<ProviderLink[]>;
  unlinkProvider(request: Request, input: { provider: string }): Promise<ProviderLink[]>;
  relinkProvider(request: Request, input: { provider: string }): Promise<ProviderLink[]>;
}
export type { NativeAccountsAdapter, NativeAuthOptions, NativePerson, NativeOperatorAuth } from './accounts/native.mjs';
export type { NativeProofPersistence } from './identity/email-link/index.mjs';
export function createOperatorAuth<R extends string>(options: import('./accounts/native.mjs').NativeAuthOptions<R>): import('./accounts/native.mjs').NativeOperatorAuth<R>;
export function createOperatorAuth(options: AuthOptions): OperatorAuth;
/** Remove sessions, links and other sign-in rows that ended over 30 days ago, and provider round trips once they expire. Call from a scheduled job. */
export function expireSignInRows(db: object, clock?: () => number): Promise<void>;
/** Append the local mailbox proof writes to an already verified, guarded native session transaction. */
export function verifiedOwnerMailboxStatements<S>(db: { prepare(sql: string): { bind(...values: (string | number | null)[]): S } }, person: Pick<Operator, 'id' | 'version'>, verifiedOwnerEmail?: string, ownerMailRestoreGenerationSql?: string): S[];
/** Mount the packaged owner-mail route ahead of an edition's own auth dispatcher. */
export function createOwnerMailProofHandler<Env>(optionsFor: (env: Env) =>
  Pick<AuthOptions, 'db' | 'config' | 'mailSender'> & { mailProofDeployment: NonNullable<AuthOptions['mailProofDeployment']> }
): (request: Request, env: Env) => Promise<Response | null>;
/** The owner key: the signed-in owner makes it once (shown once) at /auth/owner-key and pastes it at
 * /auth/owner-key/signin to sign in without mail. It mints the one-time grant `rer signin` writes, so the
 * seed's own /auth/owner-signin completes it. Mount ahead of the seed's auth dispatcher; null for other paths. */
export function createOwnerKeyHandler(options: {
  db: Database;
  config: { origin: string; local?: boolean; branding: { productName: string; accentColor: string; signInPath: string } & Record<string, unknown> };
  /** The signed-in active owner's operator id, or null. */
  owner(request: Request): Promise<string | null>;
  /** Whether this session holds a fresh proof of the owner. Omitted: a first key can be made, and a live one is never replaced. */
  freshProof?(request: Request): Promise<boolean>;
  /** The owner can ask for a confirmation link by mail (POST /auth/step-up, action `owner-key:replace`). */
  mailedProof?: boolean;
  /** A D1 statement that audits the key, run in the transaction that stores it. */
  record?(entry: { id: string; action: 'owner:key-made' | 'owner:key-replaced'; now: number }): Statement;
  /** Tells the owner once the key is stored; a failure never undoes the key. */
  made?(entry: { operatorId: string; id: string; replaced: boolean; at: number }): Promise<unknown>;
  /** Completes a minted one-time grant through the seed's own owner sign-in; omitted, the owner presses Confirm. */
  signIn?(request: Request, token: string): Promise<Response>;
  clock?: () => number;
}): (request: Request) => Promise<Response | null>;
/** A POST to /auth/owner-signin carrying `token`, with the browser's own headers. */
export function ownerSigninRequest(request: Request, token: string): Request;
/** False for a grant minted by an owner key that was itself made without a fresh proof: the seed's own /auth/owner-signin
 * signs the owner in and records no fresh proof for that session. */
export function grantProvesOwner(grantId: string): boolean;
export const OWNER_KEY_PATH: '/auth/owner-key';
export const OWNER_KEY_SIGNIN_PATH: '/auth/owner-key/signin';
export function createAuthHandler<R extends string>(auth: OperatorAuth<R>): (request: Request) => Promise<Response | null>;
export { createSignInHandler } from './signin/index.mjs';
export type { SignInPageOptions } from './signin/index.mjs';
export class AuthError extends Error { constructor(code: string, status?: number); code: string; status: number }
export const DEFAULT_ROLES: readonly Role[];
export function defaultRolePolicy(input: PolicyInput): boolean;
export function normalizeEmail(value: unknown): string;
export function safeReturnTo(value: unknown, fallback?: string): string;
export function isActiveOperator(operator: Operator | null | undefined, allowList?: string[]): boolean;
export function requireLoopback(request: Request): void;
export function isLoopbackHost(hostname: string): boolean;
export function securityHeaders(): Record<string, string>;
export interface DevGateInput { key: string | undefined; origin: string; local: boolean }
export interface DevGate {
  /** `rer_dev_gate_<port>`: one gate cookie per local origin. */
  readonly cookieName: string;
  /** Gated surfaces: the key header, or the cookie on a request not marked `Sec-Fetch-Site: cross-site`. */
  admits(request: Request): Promise<boolean>;
  /** Dev session admission: the key header or the cookie, including a top-level GET from another site. */
  admitsSession(request: Request): Promise<boolean>;
  setCookie(): Promise<string>;
  /** Handles GET/POST /__dev/key; null for every other path. */
  exchange(request: Request, branding?: AuthBranding): Promise<Response | null>;
}
export const DEV_KEY_HEADER: 'x-rer-dev-key';
export function devGate(input: DevGateInput): DevGate | null;
export function devNotFound(): Response;
