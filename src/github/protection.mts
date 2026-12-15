import {
  buildBranchProtection,
  buildMainRuleset,
  MAX_REQUIRED_APPROVALS,
  REPOSITORY_RULESET_NAME,
} from "./policy.mts";
import type {
  BranchProtectionInput,
  MainProtection,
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
  request: ApiRequest = api,
): void {
  let current: BranchProtectionInput = {};
  try {
    current = request<BranchProtectionInput>(
      "GET",
      `/repos/${repository}/branches/main/protection`,
    )!;
  } catch (error) {
    if (!(error instanceof CommandError) || error.httpStatus !== 404)
      throw error;
  }
  request(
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
 * Read how main can be protected, before anything changes: by the
 * repository's own `Protect main` ruleset (read by its id, as the list carries
 * no rules), by classic branch protection where rulesets are unavailable, or
 * not at all.
 *
 * GitHub answers 403 to reading both rulesets and classic branch protection of
 * a private repository whose owner's plan offers neither, and its message says
 * how to get them. Setup then leaves out main protection and the CI run that
 * finds its required check.
 */
export function readMainProtection(
  repository: string,
  visibility: unknown,
  request: ApiRequest = api,
): MainProtection {
  let rulesetsRefused = false;
  let rulesets: RulesetResponse[] | undefined;
  try {
    rulesets = request<RulesetResponse[]>("GET", rulesetsEndpoint(repository))!;
  } catch (error) {
    if (!isRulesetUnavailable(error)) throw error;
    rulesetsRefused = error instanceof CommandError && error.httpStatus === 403;
  }
  // Only a failure of the list leads to classic protection; once the list
  // is read, an error reading the ruleset itself stops setup.
  if (rulesets) {
    const found = rulesets.find(
      (ruleset) =>
        ruleset.name === REPOSITORY_RULESET_NAME &&
        ruleset.source_type === "Repository",
    );
    if (!found) return { kind: "ruleset", ruleset: undefined };
    return {
      kind: "ruleset",
      ruleset: request<RulesetState>(
        "GET",
        `/repos/${repository}/rulesets/${found.id}`,
      ),
    };
  }
  try {
    return {
      kind: "classic",
      protection: request<BranchProtectionInput>(
        "GET",
        `/repos/${repository}/branches/main/protection`,
      ),
    };
  } catch (error) {
    if (error instanceof CommandError && error.httpStatus === 404) {
      return { kind: "classic", protection: undefined };
    }
    // Only a 403 to both reads is the plan's limit; any other pair of
    // answers is an error setup does not know how to get past.
    if (
      rulesetsRefused &&
      error instanceof CommandError &&
      error.httpStatus === 403 &&
      visibility !== "public"
    ) {
      return {
        kind: "unavailable",
        reason:
          error.apiMessage ||
          "GitHub refused both rulesets and branch protection for this repository (HTTP 403).",
      };
    }
    throw error;
  }
}

export function applyMainProtection(
  repository: string,
  integrationId: number,
  {
    requiredCheck,
    releaseKey,
    review,
    protection,
  }: {
    requiredCheck: string;
    releaseKey: boolean;
    review: ReviewRules;
    protection: Exclude<MainProtection, { kind: "unavailable" }>;
  },
  request: ApiRequest = api,
): void {
  if (protection.kind === "classic") {
    applyBranchProtection(
      repository,
      integrationId,
      requiredCheck,
      review,
      request,
    );
    return;
  }
  const desired = buildMainRuleset(integrationId, {
    requiredCheck,
    releaseKey,
    review,
    current: protection.ruleset,
  });
  try {
    const rulesets = request<RulesetResponse[]>(
      "GET",
      rulesetsEndpoint(repository),
    )!;
    const current = rulesets.find(
      (ruleset) =>
        ruleset.name === REPOSITORY_RULESET_NAME &&
        ruleset.source_type === "Repository",
    );
    if (current) {
      request("PUT", `/repos/${repository}/rulesets/${current.id}`, desired);
    } else {
      request("POST", `/repos/${repository}/rulesets`, desired);
    }
    console.log(`Applied ruleset: ${REPOSITORY_RULESET_NAME}`);
  } catch (error) {
    if (!isRulesetUnavailable(error)) throw error;
    // An inherited ruleset value can exceed what classic protection takes.
    if (review.requiredApprovals > MAX_REQUIRED_APPROVALS) {
      throw new Error(
        `The ${REPOSITORY_RULESET_NAME} ruleset could not be written, and classic branch protection takes at most ${MAX_REQUIRED_APPROVALS} required approvals, not ${review.requiredApprovals}; main was left as it was.`,
        { cause: error },
      );
    }
    console.warn(
      "Rulesets are unavailable; applying classic branch protection.",
    );
    applyBranchProtection(
      repository,
      integrationId,
      requiredCheck,
      review,
      request,
    );
  }
}
