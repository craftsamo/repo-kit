import {
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { createInterface } from "node:readline/promises";
import path from "node:path";
import process from "node:process";
import type { Interface } from "node:readline/promises";

import { parseModelList } from "../ci/opencode/models.mts";
import { UsageError } from "../errors.mts";
import {
  buildActionsSettings,
  buildCacheRetentionSettings,
  buildDependabotSettings,
  buildIssueCreationPolicy,
  buildPrivateVulnerabilityReporting,
  buildPullRequestLimit,
  buildRepositorySettings,
  buildRetentionSettings,
  buildSecurityAndAnalysis,
  diffObject,
  MODEL_VARIABLES,
  normalizeSelectedActions,
  offersSecretScanning,
  parseArguments,
  planMainProtection,
  planReleaseKey,
  planRepositorySettings,
  RELEASE_KEY_SECRET,
  RELEASE_KEY_TITLE,
  resolveReviewRules,
  reviewRulesOf,
  usesReleaseKey,
  workflowActionPatterns,
} from "./policy.mts";
import type {
  ActionsPermissionsState,
  ActionsSettings,
  ActionsState,
  CacheRetentionSettings,
  CacheRetentionState,
  DependabotSettings,
  IssueCreationPlan,
  ObjectDiff,
  PrivateVulnerabilityReportingSettings,
  ReleaseKeyPlan,
  ReleaseKeyState,
  RepositoryMetadata,
  RepositorySettings,
  RetentionSettings,
  RetentionState,
  SecurityAndAnalysisSettings,
  SecurityAndAnalysisState,
  SelectedActionsState,
  SetupArguments,
  WorkflowState,
} from "./policy.mts";
import { api, CommandError, preflight, runCommand } from "./gh.mts";
import type { ApiRequest, RepositoryRestState } from "./gh.mts";
import {
  applyIssueCreationPolicy,
  applyPullRequestLimit,
  getIssueCreationPolicy,
  getPullRequestLimit,
} from "./contributions.mts";
import {
  applyLabels,
  diffLabels,
  getCurrentLabels,
  LABELS_FILE,
  printLabelDiff,
  readLabels,
} from "./labels.mts";
import {
  applyMainProtection,
  readMainProtection,
  runRequiredChecks,
} from "./protection.mts";
import { repositoryRoot } from "../repository-root.mts";

interface MetadataResult {
  metadata: RepositoryMetadata;
  topics: string[] | undefined;
  currentTopics: string[] | undefined;
}

interface ExistingVariable {
  name: string;
  value: string;
}

interface VariableChange extends ExistingVariable {
  current: string;
}

interface TopicsResponse {
  names?: string[];
}

/** A setting setup leaves out, with the reason it was left out. */
interface SkippedSetting {
  title: string;
  reason: string;
}

function printNotApplied(skipped: readonly SkippedSetting[]): void {
  if (skipped.length === 0) return;
  console.log("\nNot applied");
  for (const { title, reason } of skipped) {
    console.log(`  ${title}: ${reason}`);
  }
}

async function ask(
  question: string,
  defaultValue: string,
  readline: Interface,
): Promise<string> {
  const suffix = defaultValue ? ` [${defaultValue}]` : "";
  const answer = (await readline.question(`${question}${suffix}: `)).trim();
  return answer || defaultValue || "";
}

async function confirm(
  question: string,
  defaultValue: boolean,
  readline: Interface,
): Promise<boolean> {
  const hint = defaultValue ? "Y/n" : "y/N";
  const answer = (await readline.question(`${question} [${hint}]: `))
    .trim()
    .toLowerCase();
  if (!answer) return defaultValue;
  return answer === "y" || answer === "yes";
}

async function collectMetadata(
  state: RepositoryRestState,
  readline: Interface,
): Promise<MetadataResult> {
  const description = await ask(
    "Repository description",
    state.description ?? "",
    readline,
  );
  const homepage = await ask("Homepage URL", state.homepage ?? "", readline);
  const currentTopics =
    api<TopicsResponse>("GET", `/repos/${state.full_name}/topics`)!.names ?? [];
  const topics = await ask(
    "Topics (comma separated)",
    currentTopics.join(","),
    readline,
  );
  return {
    metadata: {
      ...(description && description !== state.description
        ? { description }
        : {}),
      ...(homepage && homepage !== (state.homepage ?? "") ? { homepage } : {}),
    },
    topics: topics
      .split(",")
      .map((topic) => topic.trim())
      .filter(Boolean),
    currentTopics,
  };
}

function printDiff(title: string, changes: ObjectDiff[]): void {
  console.log(`\n${title}`);
  if (changes.length === 0) {
    console.log("  No changes.");
    return;
  }
  for (const change of changes) {
    console.log(
      `  ${change.key}: ${JSON.stringify(change.current)} -> ${JSON.stringify(change.desired)}`,
    );
  }
}

// Asks until the value is empty or a model list the workflow accepts, so a
// typo surfaces here instead of in a failed agent run.
async function askModelList(
  name: string,
  current: string,
  readline: Interface,
): Promise<string> {
  for (;;) {
    const value = await ask(name, current, readline);
    if (!value) return value;
    try {
      parseModelList(value, name);
      return value;
    } catch (error) {
      console.error((error as Error).message);
    }
  }
}

async function getModelVariableChanges(
  repository: string,
  readline: Interface,
): Promise<VariableChange[]> {
  const question =
    "Configure optional OpenCode model variables (provider/model#variant)";
  if (!(await confirm(question, false, readline))) return [];
  const existing = JSON.parse(
    runCommand("gh", [
      "variable",
      "list",
      "--repo",
      repository,
      "--json",
      "name,value",
    ]),
  ) as ExistingVariable[];
  const byName = new Map(
    existing.map((variable) => [variable.name, variable.value]),
  );
  const changes: VariableChange[] = [];

  for (const name of MODEL_VARIABLES) {
    const current = byName.get(name) ?? "";
    const value = await askModelList(name, current, readline);
    if (value && value !== current) changes.push({ name, current, value });
  }
  return changes;
}

function readWorkflows(): string[] {
  const directory = path.join(repositoryRoot(), ".github/workflows");
  if (!existsSync(directory)) return [];
  return readdirSync(directory)
    .filter((file) => /\.ya?ml$/.test(file))
    .map((file) => readFileSync(path.join(directory, file), "utf8"));
}

const CODEOWNERS_FILES = [
  "CODEOWNERS",
  ".github/CODEOWNERS",
  "docs/CODEOWNERS",
];

function hasCodeOwners(): boolean {
  return CODEOWNERS_FILES.some((file) =>
    existsSync(path.join(repositoryRoot(), file)),
  );
}

function getActionsState(repository: string): ActionsState {
  const permissions = api<ActionsPermissionsState>(
    "GET",
    `/repos/${repository}/actions/permissions`,
  )!;
  const workflow = api<WorkflowState>(
    "GET",
    `/repos/${repository}/actions/permissions/workflow`,
  )!;
  let selectedActions: SelectedActionsState = {};
  try {
    selectedActions = api<SelectedActionsState>(
      "GET",
      `/repos/${repository}/actions/permissions/selected-actions`,
    )!;
  } catch {
    // The selected-actions endpoint is unavailable until selected mode is active.
  }
  return { permissions, selectedActions, workflow };
}

const isHttpStatus = (error: unknown, ...statuses: number[]): boolean =>
  error instanceof CommandError && statuses.includes(error.httpStatus);

// GitHub answers 409 when an organization policy overrides a repository
// Actions setting. Name the organization setting to change instead.
const ORGANIZATION_ACTIONS_POLICY = {
  permissions:
    "enable GitHub Actions limited to selected actions. Allow it under Organization settings > Actions > General > Policies",
  "selected-actions":
    "choose its allowed actions. Allow it under Organization settings > Actions > General > Policies",
  workflow:
    "let GitHub Actions create pull requests. Enable 'Allow GitHub Actions to create and approve pull requests' under Organization settings > Actions > General > Workflow permissions",
} as const;

export function applyActionsSettings(
  repository: string,
  settings: ActionsSettings,
  request: ApiRequest = api,
): void {
  const steps = [
    ["permissions", "", settings.permissions],
    ["selected-actions", "/selected-actions", settings.selectedActions],
    ["workflow", "/workflow", settings.workflow],
  ] as const;
  for (const [step, suffix, body] of steps) {
    try {
      request("PUT", `/repos/${repository}/actions/permissions${suffix}`, body);
    } catch (error) {
      if (!isHttpStatus(error, 409)) throw error;
      throw new Error(
        `The organization does not allow ${repository} to ${ORGANIZATION_ACTIONS_POLICY[step]}, then run setup again.`,
        { cause: error },
      );
    }
  }
}

function getRetentionState(repository: string): RetentionState | undefined {
  try {
    return api<RetentionState>(
      "GET",
      `/repos/${repository}/actions/permissions/artifact-and-log-retention`,
    );
  } catch (error) {
    if (isHttpStatus(error, 404)) return undefined;
    throw error;
  }
}

function getDependabotState(repository: string): DependabotSettings {
  let vulnerabilityAlerts = true;
  try {
    // 204 when enabled, 404 when disabled.
    api("GET", `/repos/${repository}/vulnerability-alerts`);
  } catch (error) {
    if (!isHttpStatus(error, 404)) throw error;
    vulnerabilityAlerts = false;
  }
  let securityUpdates = false;
  try {
    securityUpdates = Boolean(
      api<{ enabled?: boolean }>(
        "GET",
        `/repos/${repository}/automated-security-fixes`,
      )?.enabled,
    );
  } catch (error) {
    if (!isHttpStatus(error, 404)) throw error;
  }
  return {
    vulnerability_alerts: vulnerabilityAlerts,
    security_updates: securityUpdates,
  };
}

function applyDependabot(
  repository: string,
  current: DependabotSettings,
  settings: DependabotSettings,
): void {
  // Security updates build on the alerts, so enable the alerts first.
  if (settings.vulnerability_alerts) {
    api("PUT", `/repos/${repository}/vulnerability-alerts`);
  }
  if (settings.security_updates) {
    api("PUT", `/repos/${repository}/automated-security-fixes`);
  } else if (current.security_updates) {
    api("DELETE", `/repos/${repository}/automated-security-fixes`);
  }
}

export function getPrivateVulnerabilityReporting(
  repository: string,
  request: ApiRequest = api,
): PrivateVulnerabilityReportingSettings {
  try {
    const response = request<{ enabled?: boolean }>(
      "GET",
      `/repos/${repository}/private-vulnerability-reporting`,
    );
    return { enabled: Boolean(response?.enabled) };
  } catch (error) {
    if (isHttpStatus(error, 404)) return { enabled: false };
    throw error;
  }
}

/** Enables it; returns the reason GitHub refused it, or `undefined` when applied. */
export function applyPrivateVulnerabilityReporting(
  repository: string,
  request: ApiRequest = api,
): string | undefined {
  try {
    request("PUT", `/repos/${repository}/private-vulnerability-reporting`);
  } catch (error) {
    if (!isHttpStatus(error, 403, 404, 422)) throw error;
    return "GitHub refused it; an organization policy may block it.";
  }
  return undefined;
}

/**
 * Sent apart from the other repository settings: private repositories without
 * GitHub Secret Protection reject it, which must not block the rest of setup.
 * Returns the reason GitHub refused it, or `undefined` when applied.
 */
export function applySecurityAndAnalysis(
  repository: string,
  settings: SecurityAndAnalysisSettings,
  request: ApiRequest = api,
): string | undefined {
  try {
    request("PATCH", `/repos/${repository}`, {
      security_and_analysis: settings,
    });
  } catch (error) {
    if (!isHttpStatus(error, 403, 404, 422)) throw error;
    return "GitHub refused it; private repositories need GitHub Secret Protection.";
  }
  return undefined;
}

function applyRetention(repository: string, settings: RetentionSettings): void {
  api(
    "PUT",
    `/repos/${repository}/actions/permissions/artifact-and-log-retention`,
    settings,
  );
}

const CACHE_RETENTION_PAYMENT_METHOD =
  "GitHub requires a payment method on the repository owner's account for this setting (HTTP 402)";

/** The Actions cache retention as read, or the reason it was skipped. */
export type CacheRetentionRead =
  { state: CacheRetentionState } | { unavailable: string };

// GitHub answers 402 when the repository owner's account has no payment
// method, which setup cannot fix; skip the setting instead of stopping.
export function getCacheRetentionState(
  repository: string,
  request: ApiRequest = api,
): CacheRetentionRead {
  try {
    return {
      state:
        request<CacheRetentionState>(
          "GET",
          `/repos/${repository}/actions/cache/retention-limit`,
        ) ?? {},
    };
  } catch (error) {
    if (isHttpStatus(error, 402)) {
      return { unavailable: `${CACHE_RETENTION_PAYMENT_METHOD}.` };
    }
    if (isHttpStatus(error, 403, 404)) {
      return { unavailable: "It cannot be read for this repository." };
    }
    throw error;
  }
}

/**
 * An organization or enterprise may cap cache retention below setup's
 * value, or GitHub may require a payment method on the account (402); keep the
 * current value instead of stopping setup. Returns the reason it was kept, or
 * `undefined` when applied.
 */
export function applyCacheRetention(
  repository: string,
  settings: CacheRetentionSettings,
  request: ApiRequest = api,
): string | undefined {
  try {
    request(
      "PUT",
      `/repos/${repository}/actions/cache/retention-limit`,
      settings,
    );
  } catch (error) {
    if (isHttpStatus(error, 402)) {
      return `${CACHE_RETENTION_PAYMENT_METHOD}; the current value stays.`;
    }
    if (!isHttpStatus(error, 400, 403, 422)) throw error;
    return `It could not be set to ${settings.max_cache_retention_days} days; an organization or enterprise policy may cap it. The current value stays.`;
  }
  return undefined;
}

function getReleaseKeyState(repository: string): ReleaseKeyState {
  const keys = api<Array<{ id: number; title: string; read_only: boolean }>>(
    "GET",
    `/repos/${repository}/keys?per_page=100`,
  )!;
  const key = keys.find(({ title }) => title === RELEASE_KEY_TITLE);
  let secret = true;
  try {
    api("GET", `/repos/${repository}/actions/secrets/${RELEASE_KEY_SECRET}`);
  } catch (error) {
    if (!(error instanceof CommandError && error.httpStatus === 404)) {
      throw error;
    }
    secret = false;
  }
  return { key, secret };
}

function printReleaseKeyPlan(plan: ReleaseKeyPlan): void {
  console.log("\nRelease deploy key");
  if (plan === "keep") console.log("  No changes.");
  else if (plan === "create") {
    console.log(
      `  Create the writable deploy key "${RELEASE_KEY_TITLE}" and the ${RELEASE_KEY_SECRET} secret.`,
    );
  } else {
    console.log(
      `  Replace the deploy key "${RELEASE_KEY_TITLE}" and the ${RELEASE_KEY_SECRET} secret (one is missing or read-only).`,
    );
  }
}

/**
 * Create a new key pair, register its public half as a writable deploy key
 * and store its private half in the secret, then drop the key it replaces.
 * The private key only ever exists in a temporary directory and the secret.
 */
function applyReleaseKey(
  repository: string,
  plan: ReleaseKeyPlan,
  state: ReleaseKeyState,
): void {
  if (plan === "keep") return;
  const directory = mkdtempSync(path.join(tmpdir(), "release-key-"));
  try {
    const file = path.join(directory, "key");
    runCommand("ssh-keygen", [
      "-t",
      "ed25519",
      "-N",
      "",
      "-C",
      `${RELEASE_KEY_TITLE} (${repository})`,
      "-f",
      file,
      "-q",
    ]);
    api("POST", `/repos/${repository}/keys`, {
      title: RELEASE_KEY_TITLE,
      key: readFileSync(`${file}.pub`, "utf8").trim(),
      read_only: false,
    });
    runCommand(
      "gh",
      ["secret", "set", RELEASE_KEY_SECRET, "--repo", repository],
      { input: readFileSync(file, "utf8") },
    );
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
  if (state.key) api("DELETE", `/repos/${repository}/keys/${state.key.id}`);
  console.log(`Applied release deploy key: ${RELEASE_KEY_TITLE}`);
}

/**
 * Sends the repository settings. A changed policy for who may open issues goes
 * first: turning Issues on before restricting who may open them would let
 * anyone open one in between, and keep letting them if the restriction failed.
 * GitHub takes the policy while Issues are off.
 */
export function applyRepositorySettings(
  repository: string,
  settings: RepositorySettings,
  issue: IssueCreationPlan | undefined,
  request: ApiRequest = api,
): void {
  if (issue && issue.state.policy !== issue.policy) {
    applyIssueCreationPolicy(issue.state, issue.policy, request);
  }
  request("PATCH", `/repos/${repository}`, settings);
}

export async function setupRepository(args: SetupArguments): Promise<void> {
  if (args.mode !== "setup") {
    throw new UsageError("Use repo-kit setup secrets to configure secrets.");
  }
  const { repository, state } = preflight(args.repository);
  const workflows = readWorkflows();
  const releaseKey = usesReleaseKey(workflows);
  const needsReadline = !args.defaults || (!args.yes && !args.dryRun);
  const readline: Interface | undefined = needsReadline
    ? createInterface({ input: process.stdin, output: process.stdout })
    : undefined;
  const skipped: SkippedSetting[] = [];
  const skip = (title: string, reason: string | undefined): void => {
    if (reason === undefined) return;
    skipped.push({ title, reason });
    console.log(`\n${title}\n  Skipped: ${reason}`);
  };

  try {
    console.log(`Target repository: ${repository}`);
    const metadataResult: MetadataResult = args.defaults
      ? { metadata: {}, topics: undefined, currentTopics: undefined }
      : await collectMetadata(state, readline!);
    const modelVariables: VariableChange[] = args.defaults
      ? []
      : await getModelVariableChanges(repository, readline!);
    const securityUpdates = args.defaults
      ? false
      : await confirm(
          "Enable Dependabot security updates (Dependabot opens pull requests for vulnerable dependencies)",
          false,
          readline!,
        );
    const repositorySettings = buildRepositorySettings(
      metadataResult.metadata,
      args,
    );
    const issuePolicy = buildIssueCreationPolicy(args.issues);
    const issue: IssueCreationPlan | undefined = issuePolicy
      ? { state: getIssueCreationPolicy(repository), policy: issuePolicy }
      : undefined;
    const limitSettings =
      args.maxOpenPullRequests === undefined
        ? undefined
        : buildPullRequestLimit(args.maxOpenPullRequests);
    const limitState =
      limitSettings && state.visibility === "public"
        ? getPullRequestLimit(repository)
        : undefined;
    const limitChanges =
      limitSettings && limitState ? diffObject(limitState, limitSettings) : [];
    const repositoryChanges = planRepositorySettings(
      state,
      repositorySettings,
      issue,
    );
    const actionsState = getActionsState(repository);
    const shaPinningRequired = Boolean(
      actionsState.permissions.sha_pinning_required,
    );
    const actionsSettings = buildActionsSettings({
      shaPinningRequired,
      allowedActions: workflowActionPatterns(workflows),
    });
    const retentionState = getRetentionState(repository);
    const retentionSettings =
      retentionState &&
      buildRetentionSettings(retentionState.maximum_allowed_days);
    const cacheRetention = getCacheRetentionState(repository);
    const cacheRetentionSettings =
      "state" in cacheRetention ? buildCacheRetentionSettings() : undefined;
    const securityState = (state.security_and_analysis ??
      {}) as SecurityAndAnalysisState;
    const secretScanningOffered = offersSecretScanning(securityState);
    const securitySettings = buildSecurityAndAnalysis();
    const dependabotState = getDependabotState(repository);
    const dependabotSettings = buildDependabotSettings({ securityUpdates });
    const reportingSettings = buildPrivateVulnerabilityReporting(
      state.visibility,
    );
    const reportingState = reportingSettings
      ? getPrivateVulnerabilityReporting(repository)
      : undefined;
    const desiredLabels = readLabels();
    const labelChanges =
      desiredLabels && diffLabels(desiredLabels, getCurrentLabels(repository));
    const releaseKeyState = releaseKey
      ? getReleaseKeyState(repository)
      : undefined;
    const releaseKeyPlan = releaseKeyState && planReleaseKey(releaseKeyState);
    const protection = readMainProtection(repository, state.visibility);
    const review = resolveReviewRules(
      args,
      reviewRulesOf(
        protection.kind === "ruleset" ? protection.ruleset : undefined,
      ),
    );

    printDiff("Repository settings", repositoryChanges);
    if (limitSettings) {
      if (limitState) printDiff("Pull request limit", limitChanges);
      else skip("Pull request limit", "Only public repositories offer it.");
    }
    printDiff(
      "Actions permissions",
      diffObject(actionsState.permissions, actionsSettings.permissions),
    );
    printDiff(
      "Selected actions",
      diffObject(
        normalizeSelectedActions(actionsState.selectedActions),
        actionsSettings.selectedActions,
      ),
    );
    printDiff(
      "Workflow token permissions",
      diffObject(actionsState.workflow, actionsSettings.workflow),
    );
    if (retentionSettings) {
      printDiff(
        "Artifact and log retention",
        diffObject(retentionState, retentionSettings),
      );
    } else {
      skip(
        "Artifact and log retention",
        "It cannot be read for this repository.",
      );
    }
    if ("state" in cacheRetention) {
      printDiff(
        "Actions cache retention",
        diffObject(cacheRetention.state, buildCacheRetentionSettings()),
      );
    } else {
      skip("Actions cache retention", cacheRetention.unavailable);
    }
    if (secretScanningOffered) {
      printDiff("Secret scanning", diffObject(securityState, securitySettings));
    } else {
      skip(
        "Secret scanning",
        "GitHub does not offer it for this repository; private repositories need GitHub Secret Protection.",
      );
    }
    printDiff("Dependabot", diffObject(dependabotState, dependabotSettings));
    if (reportingSettings) {
      printDiff(
        "Private vulnerability reporting",
        diffObject(reportingState, reportingSettings),
      );
    } else {
      skip(
        "Private vulnerability reporting",
        "Only public repositories offer it.",
      );
    }
    if (metadataResult.topics) {
      printDiff(
        "Repository topics",
        diffObject(
          { topics: metadataResult.currentTopics },
          { topics: metadataResult.topics },
        ),
      );
    }
    printDiff(
      "OpenCode model variables",
      modelVariables.map((variable) => ({
        key: variable.name,
        current: variable.current || undefined,
        desired: variable.value,
      })),
    );
    if (labelChanges) printLabelDiff(labelChanges);
    else console.log(`\nLabels\n  ${LABELS_FILE} not found; left as they are.`);
    if (releaseKeyPlan) printReleaseKeyPlan(releaseKeyPlan);
    else {
      console.log(
        `\nRelease deploy key\n  No workflow reads ${RELEASE_KEY_SECRET}; not created.`,
      );
    }
    if (protection.kind === "unavailable") {
      skip("Main protection", protection.reason);
    } else {
      const plan = planMainProtection(protection, review, {
        requiredCheck: args.requiredCheck,
        releaseKey,
      });
      printDiff(plan.title, plan.changes);
      console.log(
        `Required status check: ${args.requiredCheck} (${args.ciWorkflow})`,
      );
      for (const note of plan.notes) console.log(`  ${note}`);
      if (plan.codeOwnerReview && !hasCodeOwners()) {
        console.log(
          "  Code owner review is on, but the repository has no CODEOWNERS file in the root, .github/ or docs/, so it requires no one's review.",
        );
      }
    }
    if (shaPinningRequired) {
      console.warn(
        "Existing SHA pinning is enabled. Setup will not disable it, but workflows that use actions by tag must pin them before workflows can run.",
      );
    }

    if (args.dryRun) {
      printNotApplied(skipped);
      console.log("\nDry run complete. No changes were applied.");
      return;
    }
    if (
      !args.yes &&
      !(await confirm("Apply these changes", false, readline!))
    ) {
      console.log("Setup cancelled.");
      return;
    }
    if (shaPinningRequired) {
      throw new Error(
        "Cannot complete setup while SHA pinning is enabled and workflows use tag references.",
      );
    }

    // Actions first: an organization policy conflict then stops setup before
    // any other setting changes.
    applyActionsSettings(repository, actionsSettings);
    if (retentionSettings) applyRetention(repository, retentionSettings);
    if (cacheRetentionSettings) {
      skip(
        "Actions cache retention",
        applyCacheRetention(repository, cacheRetentionSettings),
      );
    }
    applyRepositorySettings(repository, repositorySettings, issue);
    if (limitSettings && limitChanges.length > 0) {
      applyPullRequestLimit(repository, limitSettings);
    }
    if (secretScanningOffered) {
      skip(
        "Secret scanning",
        applySecurityAndAnalysis(repository, securitySettings),
      );
    }
    applyDependabot(repository, dependabotState, dependabotSettings);
    if (reportingSettings && reportingState && !reportingState.enabled) {
      skip(
        "Private vulnerability reporting",
        applyPrivateVulnerabilityReporting(repository),
      );
    }
    if (metadataResult.topics) {
      api("PUT", `/repos/${repository}/topics`, {
        names: metadataResult.topics,
      });
    }
    for (const variable of modelVariables) {
      runCommand("gh", [
        "variable",
        "set",
        variable.name,
        "--repo",
        repository,
        "--body",
        variable.value,
      ]);
    }
    if (labelChanges) applyLabels(repository, labelChanges);
    if (releaseKeyPlan && releaseKeyState) {
      applyReleaseKey(repository, releaseKeyPlan, releaseKeyState);
    }
    if (protection.kind !== "unavailable") {
      const integrationId = await runRequiredChecks(repository, args);
      applyMainProtection(repository, integrationId, {
        requiredCheck: args.requiredCheck,
        releaseKey,
        review,
        protection,
      });
    }
    printNotApplied(skipped);
    console.log("\nGitHub repository setup completed.");
  } finally {
    readline?.close();
  }
}

export async function run(argv: string[]): Promise<void> {
  await setupRepository(parseArguments(argv));
}
