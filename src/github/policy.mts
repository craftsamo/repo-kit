import { AGENTS } from "../ci/opencode/command.mts";
import { agentVariable } from "../ci/opencode/models.mts";
import { SECRET_VARIABLES } from "../ci/opencode/output.mts";
import { UsageError } from "../errors.mts";

export type SetupMode = "setup" | "secrets";

/**
 * How far administrators get past the rules of main:
 * - `always`: push directly and merge past the rules;
 * - `pull-request`: no direct push, but a pull request may be merged past the
 *   rules, and GitHub records it;
 * - `never`: administrators follow the rules like everyone else;
 * - `exempt`: the rules do not run for them and nothing is recorded. Setup
 *   only keeps it where main already has it; no option chooses it.
 */
export type AdminBypass = "always" | "pull-request" | "never" | "exempt";

/** The review rules of main that setup's options choose. */
export interface ReviewRules {
  requiredApprovals: number;
  codeOwnerReview: boolean;
  adminBypass: AdminBypass;
}

/** The review rules of a new main ruleset. */
export const DEFAULT_REVIEW_RULES: ReviewRules = {
  requiredApprovals: 0,
  codeOwnerReview: false,
  adminBypass: "always",
};

/** Who may open pull requests or issues: everyone, or collaborators only. */
export type ContributorAccess = "all" | "collaborators";

/** Who may open issues, or `off` when the repository has no issues. */
export type IssueAccess = ContributorAccess | "off";

/** Who may open pull requests and issues in a repository. */
export interface ContributionAccess {
  pullRequests: ContributorAccess;
  issues: IssueAccess;
}

/** GitHub's value for who may open pull requests or issues, as REST names it. */
export type CreationPolicy = "all" | "collaborators_only";

export interface SetupArguments {
  mode: SetupMode;
  dryRun: boolean;
  defaults: boolean;
  yes: boolean;
  repository?: string | undefined;
  scope?: "repository" | undefined;
  environment?: string | undefined;
  secretName?: string | undefined;
  // The job every pull request into main must pass, and the workflow that
  // runs it, for a repository whose CI uses other names.
  requiredCheck: string;
  ciWorkflow: string;
  /** Approvals a pull request into main needs; undefined keeps what main has. */
  requiredApprovals?: number | undefined;
  /** How far administrators get past the rules; undefined keeps what main has. */
  adminBypass?: Exclude<AdminBypass, "exempt"> | undefined;
  /** Whether code owners must review; undefined keeps what main has. */
  codeOwnerReview?: boolean | undefined;
  /** Who may open pull requests; undefined keeps what GitHub has. */
  pullRequests?: ContributorAccess | undefined;
  /** Who may open issues, or `off` for none; undefined keeps what GitHub has. */
  issues?: IssueAccess | undefined;
  /**
   * How many pull requests each user without write access may keep open, or
   * `off` for no cap; undefined keeps what GitHub has.
   */
  maxOpenPullRequests?: number | "off" | undefined;
}

export interface ObjectDiff {
  key: string;
  current: unknown;
  desired: unknown;
}

export interface RepositoryMetadata {
  description?: string;
  homepage?: string;
}

export interface RepositorySettings extends RepositoryMetadata {
  default_branch: string;
  has_issues?: boolean;
  pull_request_creation_policy?: CreationPolicy;
  has_projects: boolean;
  has_wiki: boolean;
  has_discussions: boolean;
  allow_merge_commit: boolean;
  allow_squash_merge: boolean;
  allow_rebase_merge: boolean;
  allow_auto_merge: boolean;
  allow_update_branch: boolean;
  delete_branch_on_merge: boolean;
  merge_commit_title: string;
  merge_commit_message: string;
  squash_merge_commit_title: string;
  squash_merge_commit_message: string;
}

/**
 * The cap on open pull requests per user without write access, as GitHub has
 * it. `include_drafts` stays as GitHub has it.
 */
export interface PullRequestLimitState {
  enabled: boolean;
  max_open_pull_requests: number;
  include_drafts: boolean;
}

/**
 * Who may open issues, as GraphQL holds it: REST ignores the issue creation
 * policy. `id` is the repository's node id, which the update needs; `policy`
 * is lowercased as REST names the pull request policy (`all`,
 * `collaborators_only`), and undefined when GitHub reports none.
 */
export interface IssueCreationState {
  id: string;
  policy: string | undefined;
}

/** Who may open issues, as GitHub has it and as setup sets it. */
export interface IssueCreationPlan {
  state: IssueCreationState;
  policy: CreationPolicy;
}

/** The cap on open pull requests per user without write access, as setup sets it. */
export interface PullRequestLimitSettings {
  enabled: boolean;
  max_open_pull_requests?: number;
}

export interface ActionsPermissionsSettings {
  enabled: boolean;
  allowed_actions: "selected";
  sha_pinning_required: boolean;
}

export interface SelectedActionsSettings {
  github_owned_allowed: boolean;
  verified_allowed: boolean;
  patterns_allowed: string[];
}

export interface WorkflowSettings {
  default_workflow_permissions: "read";
  can_approve_pull_request_reviews: boolean;
}

export interface ActionsSettings {
  permissions: ActionsPermissionsSettings;
  selectedActions: SelectedActionsSettings;
  workflow: WorkflowSettings;
}

export interface ActionsPermissionsState {
  enabled?: boolean;
  allowed_actions?: string;
  sha_pinning_required?: boolean;
}

export interface SelectedActionsState {
  github_owned_allowed?: boolean;
  verified_allowed?: boolean;
  patterns_allowed?: string[];
}

export interface WorkflowState {
  default_workflow_permissions?: string;
  can_approve_pull_request_reviews?: boolean;
}

export interface ActionsState {
  permissions: ActionsPermissionsState;
  selectedActions: SelectedActionsState;
  workflow: WorkflowState;
}

export interface RetentionState {
  days?: number;
  maximum_allowed_days?: number;
}

export interface RetentionSettings {
  days: number;
}

export interface CacheRetentionState {
  max_cache_retention_days?: number;
}

export interface CacheRetentionSettings {
  max_cache_retention_days: number;
}

type FeatureStatus = { status: "enabled" | "disabled" };

export interface SecurityAndAnalysisSettings {
  secret_scanning: FeatureStatus;
  secret_scanning_push_protection: FeatureStatus;
}

export type SecurityAndAnalysisState = Partial<
  Record<keyof SecurityAndAnalysisSettings, Partial<FeatureStatus>>
>;

/**
 * Whether GitHub offers secret scanning for the repository. GitHub leaves it
 * out of `security_and_analysis` where it does not offer it, as on a private
 * repository without GitHub Secret Protection.
 */
export function offersSecretScanning(
  state: SecurityAndAnalysisState | null | undefined,
): boolean {
  return state?.secret_scanning !== undefined;
}

export interface DependabotSettings {
  vulnerability_alerts: boolean;
  security_updates: boolean;
}

export interface PrivateVulnerabilityReportingSettings {
  enabled: boolean;
}

export interface RestrictionUser {
  login?: string;
}

export interface RestrictionTeam {
  slug?: string;
}

export interface RestrictionApp {
  slug?: string;
}

export interface RestrictionsInput {
  users?: Array<string | RestrictionUser>;
  teams?: Array<string | RestrictionTeam>;
  apps?: Array<string | RestrictionApp>;
}

export interface RestrictionsOutput {
  users: Array<string | RestrictionUser>;
  teams: Array<string | RestrictionTeam>;
  apps: Array<string | RestrictionApp>;
}

export interface BranchStatusCheck {
  context: string;
  app_id?: number | null;
}

export interface BranchProtectionInput {
  required_status_checks?: {
    contexts?: string[];
    checks?: BranchStatusCheck[];
  };
  enforce_admins?: { enabled?: boolean };
  required_pull_request_reviews?: {
    dismissal_restrictions?: RestrictionsInput | null;
    dismiss_stale_reviews?: boolean;
    require_code_owner_reviews?: boolean;
    required_approving_review_count?: number;
    require_last_push_approval?: boolean;
  };
  restrictions?: RestrictionsInput | null;
  required_linear_history?: { enabled?: boolean };
  block_creations?: { enabled?: boolean };
  lock_branch?: { enabled?: boolean };
  allow_fork_syncing?: { enabled?: boolean };
}

export interface BranchProtectionOutput {
  required_status_checks: {
    strict: boolean;
    contexts: string[];
    checks?: BranchStatusCheck[];
  };
  enforce_admins: boolean;
  required_pull_request_reviews: {
    dismissal_restrictions?: RestrictionsOutput;
    dismiss_stale_reviews: boolean;
    require_code_owner_reviews: boolean;
    required_approving_review_count: number;
    require_last_push_approval: boolean;
  };
  restrictions: RestrictionsOutput | null;
  required_conversation_resolution: boolean;
  required_linear_history: boolean;
  allow_force_pushes: boolean;
  allow_deletions: boolean;
  block_creations: boolean;
  lock_branch: boolean;
  allow_fork_syncing: boolean;
}

export interface RulesetStatusCheck {
  context: string;
  integration_id?: number;
}

/** The parts of a ruleset that `GET /repos/{repo}/rulesets/{id}` returns and setup reads. */
export interface RulesetState {
  id: number;
  bypass_actors?: Array<{
    actor_id: number | null;
    actor_type: string;
    bypass_mode: string;
  }>;
  rules?: Array<{
    type: string;
    parameters?: Record<string, unknown> | null;
  }>;
}

export interface RulesetInput {
  name: string;
  target: "branch";
  enforcement: "active";
  bypass_actors: Array<{
    actor_id: number | null;
    actor_type: "RepositoryRole" | "DeployKey";
    bypass_mode: "always" | "pull_request" | "exempt";
  }>;
  conditions: {
    ref_name: {
      include: string[];
      exclude: string[];
    };
  };
  rules: Array<
    | { type: "deletion" }
    | { type: "non_fast_forward" }
    | {
        type: "pull_request";
        parameters: {
          allowed_merge_methods: Array<"merge" | "squash">;
          dismiss_stale_reviews_on_push: boolean;
          require_code_owner_review: boolean;
          require_last_push_approval: boolean;
          required_approving_review_count: number;
          required_review_thread_resolution: boolean;
          // Parameters setup does not choose, sent back as main has them.
          [key: string]: unknown;
        };
      }
    | {
        type: "required_status_checks";
        parameters: {
          strict_required_status_checks_policy: boolean;
          do_not_enforce_on_create: boolean;
          required_status_checks: RulesetStatusCheck[];
        };
      }
  >;
}

const REPOSITORY_RULESET_NAME = "Protect main";
const REQUIRED_CHECK = "Required checks";
const CI_WORKFLOW = "tests.yml";
/** The id of the repository admin role among the ruleset's bypass actors. */
const ADMIN_ROLE_ID = 5;
/**
 * The most approvals `--required-approvals` asks for: classic branch
 * protection takes up to 6, rulesets up to 10.
 */
export const MAX_REQUIRED_APPROVALS = 6;
/** The highest cap on open pull requests per user that GitHub takes. */
export const MAX_OPEN_PULL_REQUESTS = 1000;

const CREATION_POLICIES: Record<ContributorAccess, CreationPolicy> = {
  all: "all",
  collaborators: "collaborators_only",
};

// The deploy key the release workflow pushes the version bump to
// main with, and the repository secret that holds its private half.
export const RELEASE_KEY_TITLE = "Release version bump";
export const RELEASE_KEY_SECRET = "RELEASE_DEPLOY_KEY";

export interface ReleaseKeyState {
  key?: { id: number; read_only: boolean } | undefined;
  secret: boolean;
}

export type ReleaseKeyPlan = "keep" | "create" | "replace";

/**
 * The secret cannot be read back, so a writable key with its secret present
 * is kept, and anything else gets a new key pair: a missing half, or a key
 * that cannot push.
 */
export function planReleaseKey(state: ReleaseKeyState): ReleaseKeyPlan {
  if (state.key && !state.key.read_only && state.secret) return "keep";
  return state.key ? "replace" : "create";
}

// The OpenCode workflow's model variables and provider key secrets, taken
// from the workflow scripts so the two never drift apart.
export const MODEL_VARIABLES = ["OPENCODE_MODEL", ...AGENTS.map(agentVariable)];
export const PROVIDER_SECRETS: readonly string[] = SECRET_VARIABLES;
const ARTIFACT_RETENTION_DAYS = 30;
// GitHub drops a cache unused for 7 days. Three still spans a weekend, and
// drops the caches of merged branches before they crowd out main's in the
// repository's 10 GB cache quota.
const CACHE_RETENTION_DAYS = 3;

export function parseArguments(argv: string[]): SetupArguments {
  const args: SetupArguments = {
    mode: "setup",
    dryRun: false,
    defaults: false,
    yes: false,
    repository: undefined,
    scope: undefined,
    environment: undefined,
    secretName: undefined,
    requiredCheck: REQUIRED_CHECK,
    ciWorkflow: CI_WORKFLOW,
    requiredApprovals: undefined,
    adminBypass: undefined,
    codeOwnerReview: undefined,
    pullRequests: undefined,
    issues: undefined,
    maxOpenPullRequests: undefined,
  };
  const setupOnlyOptions = new Set<string>();
  const values = [...argv];

  if (values[0] === "secrets") {
    args.mode = values.shift() as "secrets";
  }

  while (values.length > 0) {
    const value = values.shift();

    if (value === "--dry-run") args.dryRun = true;
    else if (value === "--defaults") args.defaults = true;
    else if (value === "--yes") args.yes = true;
    else if (value === "--repo") args.repository = requireValue(value, values);
    else if (value === "--scope")
      args.scope = requireValue(value, values) as "repository";
    else if (value === "--environment") {
      args.environment = requireValue(value, values);
    } else if (value === "--name") {
      args.secretName = requireValue(value, values);
    } else if (value === "--required-check") {
      args.requiredCheck = requireValue(value, values);
      setupOnlyOptions.add(value);
    } else if (value === "--ci-workflow") {
      args.ciWorkflow = requireValue(value, values);
      setupOnlyOptions.add(value);
    } else if (value === "--required-approvals") {
      args.requiredApprovals = parseApprovals(requireValue(value, values));
      setupOnlyOptions.add(value);
    } else if (value === "--admin-bypass") {
      args.adminBypass = parseAdminBypass(requireValue(value, values));
      setupOnlyOptions.add(value);
    } else if (value === "--code-owner-review") {
      args.codeOwnerReview = parseOnOff(requireValue(value, values));
      setupOnlyOptions.add(value);
    } else if (value === "--pull-requests") {
      args.pullRequests = parsePullRequests(requireValue(value, values));
      setupOnlyOptions.add(value);
    } else if (value === "--issues") {
      args.issues = parseIssues(requireValue(value, values));
      setupOnlyOptions.add(value);
    } else if (value === "--max-open-pull-requests") {
      args.maxOpenPullRequests = parseMaxOpenPullRequests(
        requireValue(value, values),
      );
      setupOnlyOptions.add(value);
    } else {
      throw new UsageError(`Unknown argument: ${value}`);
    }
  }

  if (args.scope && args.scope !== "repository") {
    throw new UsageError("--scope only accepts 'repository'.");
  }
  if (args.scope && args.environment) {
    throw new UsageError("Use either --scope or --environment, not both.");
  }
  if (
    args.mode === "setup" &&
    (args.scope || args.environment || args.secretName)
  ) {
    throw new UsageError("Secret options require the secrets subcommand.");
  }
  if (args.mode === "secrets" && args.defaults) {
    throw new UsageError("Secrets cannot be configured with --defaults.");
  }
  if (args.mode === "secrets" && setupOnlyOptions.size > 0) {
    throw new UsageError(
      `${[...setupOnlyOptions].join(", ")} cannot be used with the secrets subcommand.`,
    );
  }
  if ((args.scope || args.environment) && !args.secretName) {
    throw new UsageError("--scope and --environment require --name.");
  }

  return args;
}

function requireValue(flag: string, values: string[]): string {
  const value = values.shift();
  if (!value || value.startsWith("--")) {
    throw new UsageError(`${flag} requires a value.`);
  }
  return value;
}

function parseApprovals(value: string): number {
  const approvals = /^\d+$/.test(value) ? Number(value) : NaN;
  if (!(approvals <= MAX_REQUIRED_APPROVALS)) {
    throw new UsageError(
      `--required-approvals takes a whole number from 0 to ${MAX_REQUIRED_APPROVALS}.`,
    );
  }
  return approvals;
}

function parseAdminBypass(value: string): Exclude<AdminBypass, "exempt"> {
  if (value === "always" || value === "pull-request" || value === "never") {
    return value;
  }
  throw new UsageError("--admin-bypass takes always, pull-request or never.");
}

function parsePullRequests(value: string): ContributorAccess {
  if (value === "all" || value === "collaborators") return value;
  throw new UsageError("--pull-requests takes all or collaborators.");
}

function parseIssues(value: string): IssueAccess {
  if (value === "all" || value === "collaborators" || value === "off") {
    return value;
  }
  throw new UsageError("--issues takes all, collaborators or off.");
}

function parseMaxOpenPullRequests(value: string): number | "off" {
  if (value === "off") return value;
  const limit = /^\d+$/.test(value) ? Number(value) : NaN;
  if (!(limit >= 1 && limit <= MAX_OPEN_PULL_REQUESTS)) {
    throw new UsageError(
      `--max-open-pull-requests takes a whole number from 1 to ${MAX_OPEN_PULL_REQUESTS}, or off.`,
    );
  }
  return limit;
}

function parseOnOff(value: string): boolean {
  if (value === "on") return true;
  if (value === "off") return false;
  throw new UsageError("--code-owner-review takes on or off.");
}

/**
 * The review rules of the repository's main ruleset, or the defaults of a new
 * one when there is none.
 */
export function reviewRulesOf(ruleset: RulesetState | undefined): ReviewRules {
  if (!ruleset) return { ...DEFAULT_REVIEW_RULES };
  const parameters = pullRequestParameters(ruleset);
  const approvals = parameters.required_approving_review_count;
  const admin = ruleset.bypass_actors?.find(
    (actor) =>
      actor.actor_type === "RepositoryRole" && actor.actor_id === ADMIN_ROLE_ID,
  );
  let adminBypass: AdminBypass = "never";
  if (admin) {
    adminBypass =
      admin.bypass_mode === "pull_request"
        ? "pull-request"
        : admin.bypass_mode === "exempt"
          ? "exempt"
          : "always";
  }
  return {
    requiredApprovals: typeof approvals === "number" ? approvals : 0,
    codeOwnerReview: parameters.require_code_owner_review === true,
    adminBypass,
  };
}

function pullRequestParameters(
  ruleset: RulesetState | undefined,
): Record<string, unknown> {
  return (
    ruleset?.rules?.find((rule) => rule.type === "pull_request")?.parameters ??
    {}
  );
}

/** Each review option setup was given, else the current value. */
export function resolveReviewRules(
  args: SetupArguments,
  current: ReviewRules,
): ReviewRules {
  return {
    requiredApprovals: args.requiredApprovals ?? current.requiredApprovals,
    codeOwnerReview: args.codeOwnerReview ?? current.codeOwnerReview,
    adminBypass: args.adminBypass ?? current.adminBypass,
  };
}

/** The review rules as the plan prints them. */
export function describeReviewRules(rules: ReviewRules) {
  return {
    required_approving_review_count: rules.requiredApprovals,
    require_last_push_approval: rules.requiredApprovals >= 1,
    require_code_owner_review: rules.codeOwnerReview,
    admin_bypass: rules.adminBypass,
  };
}

/**
 * The review rules a main ruleset holds, as the plan prints them. Its last
 * push approval is read as it is, since a change on GitHub may have set it
 * apart from the approvals. A ruleset without a pull request rule shows them
 * as unset, since setup adds the rule back.
 */
export function describeMainRuleset(ruleset: RulesetState) {
  const described = describeReviewRules(reviewRulesOf(ruleset));
  if (!ruleset.rules?.some((rule) => rule.type === "pull_request")) {
    return {
      ...described,
      required_approving_review_count: undefined,
      require_last_push_approval: undefined,
      require_code_owner_review: undefined,
    };
  }
  return {
    ...described,
    require_last_push_approval:
      pullRequestParameters(ruleset).require_last_push_approval === true,
  };
}

/**
 * How main can be protected. A ruleset with no value means the repository has
 * no `Protect main` ruleset yet; classic protection with no value means main
 * has none yet; `unavailable` holds the reason GitHub offers neither.
 */
export type MainProtection =
  | { kind: "ruleset"; ruleset: RulesetState | undefined }
  | { kind: "classic"; protection: BranchProtectionInput | undefined }
  | { kind: "unavailable"; reason: string };

/** The review rules of classic branch protection, as the plan prints them. */
export function describeBranchProtection(protection: BranchProtectionOutput) {
  return {
    required_approving_review_count:
      protection.required_pull_request_reviews.required_approving_review_count,
    require_last_push_approval:
      protection.required_pull_request_reviews.require_last_push_approval,
    require_code_owner_review:
      protection.required_pull_request_reviews.require_code_owner_reviews,
    admin_bypass: protection.enforce_admins ? "never" : "always",
  };
}

/**
 * Main protection as setup will apply it: what the plan prints, and what its
 * notes depend on. `notes` are the lines the plan prints under it, and
 * `codeOwnerReview`: code owners must approve.
 */
export interface MainProtectionPlan {
  title: string;
  changes: ObjectDiff[];
  notes: string[];
  codeOwnerReview: boolean;
}

const ADMINS_HELD_NOTE =
  "Administrators cannot push to main, so release publish and release sync from a checkout will fail;";

/** Plan main protection from what GitHub holds and the review rules chosen. */
export function planMainProtection(
  protection: Exclude<MainProtection, { kind: "unavailable" }>,
  review: ReviewRules,
  { requiredCheck, releaseKey }: { requiredCheck: string; releaseKey: boolean },
): MainProtectionPlan {
  if (protection.kind === "ruleset") {
    const adminsHeld =
      review.adminBypass === "pull-request" || review.adminBypass === "never";
    return {
      title: `Main protection: ${REPOSITORY_RULESET_NAME}`,
      changes: diffObject(
        protection.ruleset && describeMainRuleset(protection.ruleset),
        describeReviewRules(review),
      ),
      notes: adminsHeld
        ? [
            releaseKey
              ? `${ADMINS_HELD_NOTE} publish with the release workflow, whose deploy key may still push.`
              : `${ADMINS_HELD_NOTE} publish with the release workflow, whose deploy key setup creates once a workflow reads ${RELEASE_KEY_SECRET}.`,
          ]
        : [],
      codeOwnerReview: review.codeOwnerReview,
    };
  }
  const effective = buildBranchProtection(
    protection.protection ?? {},
    0,
    requiredCheck,
    review,
  );
  const current = protection.protection;
  const reviews = current?.required_pull_request_reviews;
  const described = current
    ? describeBranchProtection(buildBranchProtection(current, 0, requiredCheck))
    : undefined;
  const notes: string[] = [];
  if (review.adminBypass === "pull-request") {
    notes.push(
      "Classic branch protection has no bypass through pull requests, so administrators are held to the rules.",
    );
  }
  if (effective.enforce_admins) {
    notes.push(
      `${ADMINS_HELD_NOTE} classic branch protection has no bypass setup can give the release workflow's deploy key either.`,
    );
  }
  return {
    title:
      "Main protection: classic branch protection (rulesets are unavailable)",
    changes: diffObject(
      described && !reviews
        ? {
            ...described,
            required_approving_review_count: undefined,
            require_last_push_approval: undefined,
            require_code_owner_review: undefined,
          }
        : described,
      describeBranchProtection(effective),
    ),
    notes,
    codeOwnerReview:
      effective.required_pull_request_reviews.require_code_owner_reviews,
  };
}

export function buildRepositorySettings(
  metadata: RepositoryMetadata = {},
  {
    pullRequests,
    issues,
  }: Pick<SetupArguments, "pullRequests" | "issues"> = {},
): RepositorySettings {
  return {
    default_branch: "main",
    // Options left out are not sent, so the repository keeps what it has.
    ...(issues && { has_issues: issues !== "off" }),
    ...(pullRequests && {
      pull_request_creation_policy: CREATION_POLICIES[pullRequests],
    }),
    has_projects: true,
    has_wiki: false,
    has_discussions: false,
    allow_merge_commit: true,
    allow_squash_merge: true,
    allow_rebase_merge: false,
    allow_auto_merge: false,
    // Pull requests are kept current by a local rebase and force push, so
    // GitHub's merge-or-rebase Update branch suggestion stays off.
    allow_update_branch: false,
    delete_branch_on_merge: true,
    merge_commit_title: "PR_TITLE",
    merge_commit_message: "BLANK",
    squash_merge_commit_title: "COMMIT_OR_PR_TITLE",
    squash_merge_commit_message: "COMMIT_MESSAGES",
    ...metadata,
  };
}

/**
 * The policy for who may open issues. `off` and undefined give none: GitHub
 * keeps the policy while issues are off, so setup leaves it.
 */
export function buildIssueCreationPolicy(
  issues: IssueAccess | undefined,
): CreationPolicy | undefined {
  return issues && issues !== "off" ? CREATION_POLICIES[issues] : undefined;
}

/**
 * The repository settings the plan shows: those setup sends, plus who may open
 * issues when `--issues` sets it.
 */
export function planRepositorySettings(
  state: object,
  settings: RepositorySettings,
  issue?: IssueCreationPlan,
): ObjectDiff[] {
  return diffObject(
    { ...state, issue_creation_policy: issue?.state.policy },
    {
      ...settings,
      ...(issue && { issue_creation_policy: issue.policy }),
    },
  );
}

/** The cap on open pull requests per user without write access. */
export function buildPullRequestLimit(
  maxOpenPullRequests: number | "off",
): PullRequestLimitSettings {
  return maxOpenPullRequests === "off"
    ? { enabled: false }
    : { enabled: true, max_open_pull_requests: maxOpenPullRequests };
}

/**
 * The allowed-action patterns for every third-party action and reusable
 * workflow that the given workflow files use, each at any ref. A pattern
 * matches an action's full path, so allowing an action in a subdirectory,
 * such as Release Drafter's autolabeler, does not allow the repository's
 * root action. Local actions, Docker images and GitHub's own actions need no
 * pattern.
 */
export function workflowActionPatterns(workflows: readonly string[]): string[] {
  const patterns = new Set<string>();
  for (const source of workflows) {
    for (const match of source.matchAll(
      /^\s*(?:-\s*)?uses:\s*["']?([^\s"'#]+)/gm,
    )) {
      const action = match[1]!;
      if (action.startsWith("./") || action.startsWith("docker://")) continue;
      if (/^(actions|github)\//.test(action)) continue;
      patterns.add(`${action.replace(/@.*$/, "")}@*`);
    }
  }
  return [...patterns].sort();
}

/**
 * Whether a workflow reads the release deploy key. Only then does setup
 * create the key and let deploy keys bypass the protection of main.
 */
export function usesReleaseKey(workflows: readonly string[]): boolean {
  const reference = new RegExp(`\\bsecrets\\.${RELEASE_KEY_SECRET}\\b`);
  return workflows.some((source) => reference.test(source));
}

export function buildActionsSettings({
  shaPinningRequired = false,
  allowedActions = [],
}: {
  shaPinningRequired?: boolean;
  allowedActions?: readonly string[];
} = {}): ActionsSettings {
  return {
    permissions: {
      enabled: true,
      allowed_actions: "selected",
      sha_pinning_required: shaPinningRequired,
    },
    selectedActions: {
      github_owned_allowed: true,
      verified_allowed: false,
      patterns_allowed: [...allowedActions],
    },
    // `/oc build` opens pull requests with GITHUB_TOKEN. GitHub ties creating
    // and approving into this one setting; the workflow never approves.
    workflow: {
      default_workflow_permissions: "read",
      can_approve_pull_request_reviews: true,
    },
  };
}

// An organization may cap retention below setup's value; ask for the cap
// instead of a value GitHub would reject.
export function buildRetentionSettings(
  maximumAllowedDays?: number,
): RetentionSettings {
  return {
    days: maximumAllowedDays
      ? Math.min(ARTIFACT_RETENTION_DAYS, maximumAllowedDays)
      : ARTIFACT_RETENTION_DAYS,
  };
}

export function buildCacheRetentionSettings(): CacheRetentionSettings {
  return { max_cache_retention_days: CACHE_RETENTION_DAYS };
}

export function buildSecurityAndAnalysis(): SecurityAndAnalysisSettings {
  return {
    secret_scanning: { status: "enabled" },
    secret_scanning_push_protection: { status: "enabled" },
  };
}

// Security updates open pull requests on their own, so they stay off unless
// requested.
export function buildDependabotSettings({
  securityUpdates = false,
}: {
  securityUpdates?: boolean;
} = {}): DependabotSettings {
  return { vulnerability_alerts: true, security_updates: securityUpdates };
}

// GitHub offers private vulnerability reporting on public repositories only.
export function buildPrivateVulnerabilityReporting(
  visibility: unknown,
): PrivateVulnerabilityReportingSettings | undefined {
  return visibility === "public" ? { enabled: true } : undefined;
}

const RULESET_BYPASS_MODES = {
  always: "always",
  "pull-request": "pull_request",
  exempt: "exempt",
} as const;

export function buildMainRuleset(
  integrationId: number,
  {
    requiredCheck = REQUIRED_CHECK,
    releaseKey = false,
    review = DEFAULT_REVIEW_RULES,
    current,
  }: {
    requiredCheck?: string;
    releaseKey?: boolean;
    review?: ReviewRules;
    current?: RulesetState | undefined;
  } = {},
): RulesetInput {
  return {
    name: REPOSITORY_RULESET_NAME,
    target: "branch",
    enforcement: "active",
    bypass_actors: [
      ...(review.adminBypass === "never"
        ? []
        : [
            {
              actor_id: ADMIN_ROLE_ID,
              actor_type: "RepositoryRole" as const,
              bypass_mode: RULESET_BYPASS_MODES[review.adminBypass],
            },
          ]),
      // Deploy keys, so that the release workflow can push the version bump
      // to main with the release deploy key. GitHub accepts GitHub Actions as
      // a bypass actor only on organization repositories; a deploy key works
      // on personal ones as well.
      ...(releaseKey
        ? [
            {
              actor_id: null,
              actor_type: "DeployKey" as const,
              bypass_mode: "always" as const,
            },
          ]
        : []),
    ],
    conditions: {
      ref_name: {
        include: ["refs/heads/main"],
        exclude: [],
      },
    },
    rules: [
      { type: "deletion" },
      { type: "non_fast_forward" },
      {
        type: "pull_request",
        parameters: {
          dismiss_stale_reviews_on_push: false,
          ...pullRequestParameters(current),
          allowed_merge_methods: ["merge", "squash"],
          require_code_owner_review: review.codeOwnerReview,
          require_last_push_approval: review.requiredApprovals >= 1,
          required_approving_review_count: review.requiredApprovals,
          required_review_thread_resolution: true,
        },
      },
      {
        type: "required_status_checks",
        parameters: {
          strict_required_status_checks_policy: true,
          do_not_enforce_on_create: false,
          required_status_checks: [
            {
              context: requiredCheck,
              ...(integrationId ? { integration_id: integrationId } : {}),
            },
          ],
        },
      },
    ],
  };
}

export function buildBranchProtection(
  current: BranchProtectionInput = {},
  integrationId: number,
  requiredCheck: string = REQUIRED_CHECK,
  review: ReviewRules = DEFAULT_REVIEW_RULES,
): BranchProtectionOutput {
  const contexts = new Set(current.required_status_checks?.contexts ?? []);
  contexts.add(requiredCheck);
  const checks = new Map(
    (current.required_status_checks?.checks ?? []).map((check) => [
      `${check.context}:${check.app_id ?? ""}`,
      check,
    ]),
  );
  if (integrationId) {
    checks.set(`${requiredCheck}:${integrationId}`, {
      context: requiredCheck,
      app_id: integrationId,
    });
  }
  const reviews = current.required_pull_request_reviews ?? {};
  const dismissalRestrictions = mapRestrictions(reviews.dismissal_restrictions);

  return {
    required_status_checks: {
      strict: true,
      contexts: [...contexts],
      ...(checks.size > 0 ? { checks: [...checks.values()] } : {}),
    },
    // Classic protection has no pull-request-only bypass, so either of the
    // stricter modes enforces the rules on administrators.
    enforce_admins:
      Boolean(current.enforce_admins?.enabled) ||
      review.adminBypass === "pull-request" ||
      review.adminBypass === "never",
    required_pull_request_reviews: {
      ...(dismissalRestrictions
        ? { dismissal_restrictions: dismissalRestrictions }
        : {}),
      dismiss_stale_reviews: Boolean(reviews.dismiss_stale_reviews),
      require_code_owner_reviews:
        Boolean(reviews.require_code_owner_reviews) || review.codeOwnerReview,
      required_approving_review_count: Math.max(
        reviews.required_approving_review_count ?? 0,
        review.requiredApprovals,
      ),
      require_last_push_approval:
        Boolean(reviews.require_last_push_approval) ||
        review.requiredApprovals >= 1,
    },
    restrictions: mapRestrictions(current.restrictions),
    required_conversation_resolution: true,
    required_linear_history: Boolean(current.required_linear_history?.enabled),
    allow_force_pushes: false,
    allow_deletions: false,
    block_creations: Boolean(current.block_creations?.enabled),
    lock_branch: Boolean(current.lock_branch?.enabled),
    allow_fork_syncing: Boolean(current.allow_fork_syncing?.enabled),
  };
}

function mapRestrictions(
  restrictions: RestrictionsInput | null | undefined,
): RestrictionsOutput | null {
  if (!restrictions) return null;
  return {
    users: (restrictions.users ?? []).map((user) =>
      typeof user === "string" ? user : (user.login ?? user),
    ),
    teams: (restrictions.teams ?? []).map((team) =>
      typeof team === "string" ? team : (team.slug ?? team),
    ),
    apps: (restrictions.apps ?? []).map((app) =>
      typeof app === "string" ? app : (app.slug ?? app),
    ),
  };
}

// GitHub returns the allowed patterns in an order of its own, while setup
// sends them sorted, so the current list is sorted before the comparison.
export function normalizeSelectedActions(
  state: SelectedActionsState,
): SelectedActionsState {
  return state.patterns_allowed
    ? { ...state, patterns_allowed: [...state.patterns_allowed].sort() }
    : state;
}

export function diffObject<Current extends object, Desired extends object>(
  current: Current | undefined,
  desired: Desired,
): ObjectDiff[] {
  const currentRecord = current as Record<string, unknown> | undefined;
  return Object.entries(desired)
    .filter(
      ([key, value]) =>
        JSON.stringify(currentRecord?.[key]) !== JSON.stringify(value),
    )
    .map(([key, value]) => ({
      key,
      current: currentRecord?.[key],
      desired: value,
    }));
}

export { REPOSITORY_RULESET_NAME };
