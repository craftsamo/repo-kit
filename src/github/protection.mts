import {
  buildBranchProtection,
  buildMainRuleset,
  REPOSITORY_RULESET_NAME,
} from "./policy.mts";
import type {
  BranchProtectionInput,
  ReviewRules,
  RulesetState,
  SetupArguments,
} from "./policy.mts";
import { api, CommandError, runCommand } from "./gh.mts";
import type { ApiRequest } from "./gh.mts";

interface GitRefResponse {
  object: {
    sha: string;
  };
}

interface WorkflowRunListEntry {
  databaseId: number;
}

interface WorkflowJob {
  name: string;
  conclusion: string | null;
}

interface WorkflowRun {
  headSha: string;
  conclusion: string | null;
  jobs: WorkflowJob[];
}

interface CheckRun {
  name: string;
  conclusion: string | null;
  app?: {
    id?: number | null;
    slug?: string;
  };
}

interface CheckRunsResponse {
  check_runs: CheckRun[];
}

interface RulesetResponse {
  id: number;
  name: string;
  source_type?: string;
}

const rulesetsEndpoint = (repository: string): string =>
  `/repos/${repository}/rulesets?includes_parents=false&targets=branch`;

const delay = (milliseconds: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, milliseconds));

export async function runRequiredChecks(
  repository: string,
  { requiredCheck, ciWorkflow }: SetupArguments,
): Promise<number> {
  const headSha = api<GitRefResponse>(
    "GET",
    `/repos/${repository}/git/ref/heads/main`,
  )!.object.sha;
  const existingRuns = JSON.parse(
    runCommand("gh", [
      "run",
      "list",
      "--repo",
      repository,
      "--workflow",
      ciWorkflow,
      "--event",
      "workflow_dispatch",
      "--branch",
      "main",
      "--limit",
      "20",
      "--json",
      "databaseId",
    ]),
  ) as WorkflowRunListEntry[];
  const existingRunIds = new Set(
    existingRuns.map(({ databaseId }) => databaseId),
  );
  runCommand("gh", [
    "workflow",
    "run",
    ciWorkflow,
    "--repo",
    repository,
    "--ref",
    "main",
  ]);

  let run: WorkflowRunListEntry | undefined;
  for (let attempt = 0; attempt < 15; attempt += 1) {
    await delay(2_000);
    const runs = JSON.parse(
      runCommand("gh", [
        "run",
        "list",
        "--repo",
        repository,
        "--workflow",
        ciWorkflow,
        "--event",
        "workflow_dispatch",
        "--branch",
        "main",
        "--limit",
        "5",
        "--json",
        "databaseId",
      ]),
    ) as WorkflowRunListEntry[];
    run = runs.find(({ databaseId }) => !existingRunIds.has(databaseId));
    if (run) break;
  }

  if (!run) {
    throw new Error(`Could not find the dispatched ${ciWorkflow} run.`);
  }
  runCommand(
    "gh",
    [
      "run",
      "watch",
      String(run.databaseId),
      "--repo",
      repository,
      "--exit-status",
    ],
    { inherit: true },
  );
  const completedRun = JSON.parse(
    runCommand("gh", [
      "run",
      "view",
      String(run.databaseId),
      "--repo",
      repository,
      "--json",
      "headSha,conclusion,jobs",
    ]),
  ) as WorkflowRun;
  const requiredJob = completedRun.jobs.find(
    ({ name }) => name === requiredCheck,
  );
  if (
    completedRun.headSha !== headSha ||
    completedRun.conclusion !== "success" ||
    requiredJob?.conclusion !== "success"
  ) {
    throw new Error(
      `${ciWorkflow} must report a successful '${requiredCheck}' job for the current main commit.`,
    );
  }
  const checkRuns = api<CheckRunsResponse>(
    "GET",
    `/repos/${repository}/commits/${headSha}/check-runs?per_page=100`,
  )!.check_runs;
  const checkRun = checkRuns.find(
    (check) =>
      check.name === requiredCheck &&
      check.conclusion === "success" &&
      check.app?.slug === "github-actions",
  );
  if (!checkRun?.app?.id) {
    throw new Error(
      `Could not resolve the GitHub Actions App for '${requiredCheck}'.`,
    );
  }
  return checkRun.app.id;
}

function applyBranchProtection(
  repository: string,
  integrationId: number,
  requiredCheck: string,
  review: ReviewRules,
): void {
  let current: BranchProtectionInput = {};
  try {
    current = api<BranchProtectionInput>(
      "GET",
      `/repos/${repository}/branches/main/protection`,
    )!;
  } catch (error) {
    if (!(error instanceof CommandError) || error.httpStatus !== 404)
      throw error;
  }
  api(
    "PUT",
    `/repos/${repository}/branches/main/protection`,
    buildBranchProtection(current, integrationId, requiredCheck, review),
  );
}

// A ruleset the API rejects as invalid is a mistake in the desired ruleset,
// not a sign that Rulesets are unavailable, so it is not a reason to fall
// back to classic branch protection.
function isRulesetUnavailable(error: unknown): boolean {
  return (
    error instanceof CommandError &&
    [403, 404, 422].includes(error.httpStatus) &&
    !error.stderr.includes("Validation Failed")
  );
}

/**
 * Explain why main cannot be protected, or return undefined when it can.
 *
 * GitHub answers 403 to reading both rulesets and classic branch protection of
 * a private repository whose owner's plan offers neither, and its message says
 * how to get them. Read before anything changes, so setup can leave out main
 * protection and the CI run that finds its required check.
 */
export function mainProtectionUnavailable(
  repository: string,
  visibility: unknown,
  request: ApiRequest = api,
): string | undefined {
  let rulesetsRefused = false;
  try {
    request("GET", rulesetsEndpoint(repository));
    return undefined;
  } catch (error) {
    if (!isRulesetUnavailable(error)) throw error;
    rulesetsRefused = error instanceof CommandError && error.httpStatus === 403;
  }
  try {
    request("GET", `/repos/${repository}/branches/main/protection`);
    return undefined;
  } catch (error) {
    if (error instanceof CommandError && error.httpStatus === 404) {
      return undefined;
    }
    // Only a 403 to both reads is the plan's limit; any other pair of
    // answers is an error setup does not know how to get past.
    if (
      rulesetsRefused &&
      error instanceof CommandError &&
      error.httpStatus === 403 &&
      visibility !== "public"
    ) {
      return (
        error.apiMessage ||
        "GitHub refused both rulesets and branch protection for this repository (HTTP 403)."
      );
    }
    throw error;
  }
}

/**
 * The repository's own `Protect main` ruleset as GitHub holds it, or
 * undefined when there is none, or when rulesets are unavailable and classic
 * protection is in use. The list carries no rules, so the ruleset is read by
 * its id.
 */
export function getMainRuleset(
  repository: string,
  request: ApiRequest = api,
): RulesetState | undefined {
  let rulesets: RulesetResponse[];
  try {
    rulesets = request<RulesetResponse[]>("GET", rulesetsEndpoint(repository))!;
  } catch (error) {
    if (isRulesetUnavailable(error)) return undefined;
    throw error;
  }
  const found = rulesets.find(
    (ruleset) =>
      ruleset.name === REPOSITORY_RULESET_NAME &&
      ruleset.source_type === "Repository",
  );
  if (!found) return undefined;
  return request<RulesetState>(
    "GET",
    `/repos/${repository}/rulesets/${found.id}`,
  );
}

export function applyMainProtection(
  repository: string,
  integrationId: number,
  {
    requiredCheck,
    releaseKey,
    review,
    current: currentRuleset,
  }: {
    requiredCheck: string;
    releaseKey: boolean;
    review: ReviewRules;
    current?: RulesetState | undefined;
  },
): void {
  const desired = buildMainRuleset(integrationId, {
    requiredCheck,
    releaseKey,
    review,
    current: currentRuleset,
  });
  try {
    const rulesets = api<RulesetResponse[]>(
      "GET",
      rulesetsEndpoint(repository),
    )!;
    const current = rulesets.find(
      (ruleset) =>
        ruleset.name === REPOSITORY_RULESET_NAME &&
        ruleset.source_type === "Repository",
    );
    if (current) {
      api("PUT", `/repos/${repository}/rulesets/${current.id}`, desired);
    } else {
      api("POST", `/repos/${repository}/rulesets`, desired);
    }
    console.log(`Applied ruleset: ${REPOSITORY_RULESET_NAME}`);
  } catch (error) {
    if (!isRulesetUnavailable(error)) throw error;
    console.warn(
      "Rulesets are unavailable; applying classic branch protection.",
    );
    applyBranchProtection(repository, integrationId, requiredCheck, review);
  }
}
