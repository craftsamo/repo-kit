import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  buildActionsSettings,
  buildBranchProtection,
  buildCacheRetentionSettings,
  buildDependabotSettings,
  buildIssueCreationPolicy,
  buildMainRuleset,
  buildPrivateVulnerabilityReporting,
  buildPullRequestLimit,
  buildRepositorySettings,
  buildRetentionSettings,
  buildSecurityAndAnalysis,
  DEFAULT_REVIEW_RULES,
  describeBranchProtection,
  describeMainRuleset,
  describeReviewRules,
  diffObject,
  MODEL_VARIABLES,
  normalizeSelectedActions,
  offersSecretScanning,
  parseArguments,
  planMainProtection,
  planReleaseKey,
  planRepositorySettings,
  PROVIDER_SECRETS,
  resolveReviewRules,
  reviewRulesOf,
  usesReleaseKey,
  workflowActionPatterns,
} from "../../src/github/policy.mts";
import { UsageError } from "../../src/errors.mts";
import { CommandError } from "../../src/github/gh.mts";
import {
  applyActionsSettings,
  applyCacheRetention,
  applyRepositorySettings,
  applyPrivateVulnerabilityReporting,
  applySecurityAndAnalysis,
  getCacheRetentionState,
  getPrivateVulnerabilityReporting,
  run,
} from "../../src/github/setup.mts";

const httpError = (status, message) =>
  new CommandError("gh api", { stderr: `gh: ${message} (HTTP ${status})` });

describe("parseArguments", () => {
  const ci = {
    requiredCheck: "Required checks",
    ciWorkflow: "tests.yml",
    requiredApprovals: undefined,
    adminBypass: undefined,
    codeOwnerReview: undefined,
    pullRequests: undefined,
    issues: undefined,
    maxOpenPullRequests: undefined,
  };

  it("reports a wrong argument as a usage error", () => {
    assert.throws(() => parseArguments(["--force"]), UsageError);
    assert.throws(() => parseArguments(["--repo"]), UsageError);
  });

  it("leaves secrets to their own command", async () => {
    await assert.rejects(run(["secrets"]), UsageError);
  });

  it("uses interactive repository setup by default", () => {
    assert.deepEqual(parseArguments([]), {
      mode: "setup",
      dryRun: false,
      defaults: false,
      yes: false,
      repository: undefined,
      scope: undefined,
      environment: undefined,
      secretName: undefined,
      ...ci,
    });
  });

  it("takes the required check and the workflow that runs it", () => {
    const args = parseArguments([
      "--required-check",
      "CI passed",
      "--ci-workflow",
      "ci.yml",
    ]);

    assert.equal(args.requiredCheck, "CI passed");
    assert.equal(args.ciWorkflow, "ci.yml");
    assert.throws(
      () => parseArguments(["--ci-workflow"]),
      /--ci-workflow requires a value/,
    );
    assert.throws(
      () => parseArguments(["secrets", "--required-check", "CI passed"]),
      /--required-check cannot be used with the secrets subcommand/,
    );
  });

  it("takes the review rules of main", () => {
    const args = parseArguments([
      "--required-approvals",
      "2",
      "--admin-bypass",
      "pull-request",
      "--code-owner-review",
      "on",
    ]);

    assert.equal(args.requiredApprovals, 2);
    assert.equal(args.adminBypass, "pull-request");
    assert.equal(args.codeOwnerReview, true);
    assert.equal(
      parseArguments(["--code-owner-review", "off"]).codeOwnerReview,
      false,
    );
    assert.equal(
      parseArguments(["--required-approvals", "0"]).requiredApprovals,
      0,
    );
    assert.equal(
      parseArguments(["--admin-bypass", "never"]).adminBypass,
      "never",
    );
  });

  it("rejects a review rule it does not understand", () => {
    assert.equal(
      parseArguments(["--required-approvals", "6"]).requiredApprovals,
      6,
    );
    for (const approvals of ["7", "11", "-1", "1.5", "two"]) {
      assert.throws(
        () => parseArguments(["--required-approvals", approvals]),
        /--required-approvals takes a whole number from 0 to 6\./,
      );
    }
    assert.throws(
      () => parseArguments(["--admin-bypass", "exempt"]),
      /--admin-bypass takes always, pull-request or never\./,
    );
    assert.throws(
      () => parseArguments(["--code-owner-review", "yes"]),
      /--code-owner-review takes on or off\./,
    );
    for (const option of [
      "--required-approvals",
      "--admin-bypass",
      "--code-owner-review",
    ]) {
      assert.throws(() => parseArguments([option]), /requires a value/);
    }
  });

  it("refuses the review rules with the secrets subcommand", () => {
    for (const [option, value] of [
      ["--required-approvals", "1"],
      ["--admin-bypass", "never"],
      ["--code-owner-review", "on"],
    ]) {
      assert.throws(
        () => parseArguments(["secrets", option, value]),
        new RegExp(`${option} cannot be used with the secrets subcommand`),
      );
    }
  });

  it("takes who may open pull requests and issues, and the cap", () => {
    const args = parseArguments([
      "--pull-requests",
      "collaborators",
      "--issues",
      "off",
      "--max-open-pull-requests",
      "5",
    ]);

    assert.equal(args.pullRequests, "collaborators");
    assert.equal(args.issues, "off");
    assert.equal(args.maxOpenPullRequests, 5);
    assert.equal(
      parseArguments(["--pull-requests", "all"]).pullRequests,
      "all",
    );
    for (const issues of ["all", "collaborators", "off"]) {
      assert.equal(parseArguments(["--issues", issues]).issues, issues);
    }
    assert.equal(
      parseArguments(["--max-open-pull-requests", "1"]).maxOpenPullRequests,
      1,
    );
    assert.equal(
      parseArguments(["--max-open-pull-requests", "1000"]).maxOpenPullRequests,
      1000,
    );
    assert.equal(
      parseArguments(["--max-open-pull-requests", "off"]).maxOpenPullRequests,
      "off",
    );
  });

  it("rejects who may contribute and a cap it does not understand", () => {
    assert.throws(
      () => parseArguments(["--pull-requests", "everyone"]),
      /--pull-requests takes all or collaborators\./,
    );
    assert.throws(
      () => parseArguments(["--issues", "none"]),
      /--issues takes all, collaborators or off\./,
    );
    for (const limit of ["0", "1001", "-1", "1.5", "five"]) {
      assert.throws(
        () => parseArguments(["--max-open-pull-requests", limit]),
        /--max-open-pull-requests takes a whole number from 1 to 1000, or off\./,
      );
    }
    for (const option of [
      "--pull-requests",
      "--issues",
      "--max-open-pull-requests",
    ]) {
      assert.throws(() => parseArguments([option]), /requires a value/);
    }
  });

  it("refuses who may contribute with the secrets subcommand", () => {
    for (const [option, value] of [
      ["--pull-requests", "all"],
      ["--issues", "all"],
      ["--max-open-pull-requests", "1"],
    ]) {
      assert.throws(
        () => parseArguments(["secrets", option, value]),
        new RegExp(`${option} cannot be used with the secrets subcommand`),
      );
    }
  });

  it("parses non-interactive setup flags", () => {
    assert.deepEqual(
      parseArguments([
        "--repo",
        "owner/repo",
        "--defaults",
        "--yes",
        "--dry-run",
      ]),
      {
        mode: "setup",
        dryRun: true,
        defaults: true,
        yes: true,
        repository: "owner/repo",
        scope: undefined,
        environment: undefined,
        secretName: undefined,
        ...ci,
      },
    );
  });

  it("parses an environment secret target", () => {
    assert.deepEqual(
      parseArguments([
        "secrets",
        "--environment",
        "production",
        "--name",
        "DATABASE_URL",
      ]),
      {
        mode: "secrets",
        dryRun: false,
        defaults: false,
        yes: false,
        repository: undefined,
        scope: undefined,
        environment: "production",
        secretName: "DATABASE_URL",
        ...ci,
      },
    );
  });

  it("rejects ambiguous and unsafe secret arguments", () => {
    assert.throws(
      () =>
        parseArguments([
          "secrets",
          "--scope",
          "repository",
          "--environment",
          "production",
          "--name",
          "TOKEN",
        ]),
      /either --scope or --environment/,
    );
    assert.throws(
      () => parseArguments(["secrets", "--environment", "production"]),
      /require --name/,
    );
    assert.throws(
      () => parseArguments(["secrets", "--defaults"]),
      /cannot be configured with --defaults/,
    );
  });
});

describe("repository settings", () => {
  it("builds the agreed merge and feature policy", () => {
    assert.deepEqual(buildRepositorySettings(), {
      default_branch: "main",
      has_projects: true,
      has_wiki: false,
      has_discussions: false,
      allow_merge_commit: true,
      allow_squash_merge: true,
      allow_rebase_merge: false,
      allow_auto_merge: false,
      allow_update_branch: false,
      delete_branch_on_merge: true,
      merge_commit_title: "PR_TITLE",
      merge_commit_message: "BLANK",
      squash_merge_commit_title: "COMMIT_OR_PR_TITLE",
      squash_merge_commit_message: "COMMIT_MESSAGES",
    });
  });

  it("adds only explicitly supplied metadata", () => {
    assert.equal(
      buildRepositorySettings({ description: "Example" }).description,
      "Example",
    );
  });

  it("sets issues only when asked", () => {
    assert.equal(
      buildRepositorySettings({}, { issues: "off" }).has_issues,
      false,
    );
    assert.equal(
      buildRepositorySettings({}, { issues: "collaborators" }).has_issues,
      true,
    );
    assert.equal(
      buildRepositorySettings({}, { issues: "all" }).has_issues,
      true,
    );
  });

  it("sets who may open pull requests only when asked", () => {
    assert.equal(
      buildRepositorySettings({}, { pullRequests: "collaborators" })
        .pull_request_creation_policy,
      "collaborators_only",
    );
    assert.equal(
      buildRepositorySettings({}, { pullRequests: "all" })
        .pull_request_creation_policy,
      "all",
    );
  });
});

describe("planRepositorySettings", () => {
  it("shows Issues turned on and the policy restricted", () => {
    const state = { ...buildRepositorySettings(), has_issues: false };
    const settings = buildRepositorySettings({}, { issues: "collaborators" });
    const issue = {
      state: { id: "R_1", policy: "all" },
      policy: "collaborators_only",
    };

    assert.deepEqual(planRepositorySettings(state, settings, issue), [
      { key: "has_issues", current: false, desired: true },
      {
        key: "issue_creation_policy",
        current: "all",
        desired: "collaborators_only",
      },
    ]);
  });

  it("leaves Issues alone when the option is left out", () => {
    const state = { ...buildRepositorySettings(), has_issues: false };
    const keys = planRepositorySettings(state, buildRepositorySettings()).map(
      ({ key }) => key,
    );

    assert.equal(keys.includes("has_issues"), false);
    assert.equal(keys.includes("issue_creation_policy"), false);
  });

  it("shows who may open pull requests", () => {
    const state = {
      ...buildRepositorySettings(),
      pull_request_creation_policy: "all",
    };
    const settings = buildRepositorySettings(
      {},
      { pullRequests: "collaborators" },
    );

    assert.deepEqual(planRepositorySettings(state, settings), [
      {
        key: "pull_request_creation_policy",
        current: "all",
        desired: "collaborators_only",
      },
    ]);
  });

  it("shows no issue policy that is already as asked", () => {
    const settings = buildRepositorySettings();
    const issue = {
      state: { id: "R_1", policy: "collaborators_only" },
      policy: "collaborators_only",
    };

    assert.deepEqual(planRepositorySettings(settings, settings, issue), []);
  });
});

describe("applyRepositorySettings", () => {
  const settings = buildRepositorySettings({}, { issues: "collaborators" });
  const recorder = () => {
    const calls = [];
    return {
      calls,
      request: (method, endpoint, body) => {
        calls.push([method, endpoint, body]);
      },
    };
  };

  it("restricts who may open issues before it patches the repository", () => {
    const { calls, request } = recorder();
    applyRepositorySettings(
      "owner/repo",
      settings,
      { state: { id: "R_1", policy: "all" }, policy: "collaborators_only" },
      request,
    );

    assert.equal(calls.length, 2);
    assert.deepEqual(calls[0].slice(0, 2), ["POST", "graphql"]);
    assert.deepEqual(calls[0][2].variables, {
      id: "R_1",
      policy: "COLLABORATORS_ONLY",
    });
    assert.deepEqual(calls[1], ["PATCH", "/repos/owner/repo", settings]);
  });

  it("only patches when the policy is unchanged or not asked for", () => {
    for (const issue of [
      {
        state: { id: "R_1", policy: "collaborators_only" },
        policy: "collaborators_only",
      },
      undefined,
    ]) {
      const { calls, request } = recorder();
      applyRepositorySettings("owner/repo", settings, issue, request);
      assert.deepEqual(calls, [["PATCH", "/repos/owner/repo", settings]]);
    }
  });

  it("sends no patch when the policy cannot be written", () => {
    const calls = [];
    const request = (method, endpoint) => {
      calls.push([method, endpoint]);
      throw httpError(500, "Server Error");
    };

    assert.throws(
      () =>
        applyRepositorySettings(
          "owner/repo",
          settings,
          { state: { id: "R_1", policy: "all" }, policy: "collaborators_only" },
          request,
        ),
      /Server Error/,
    );
    assert.deepEqual(calls, [["POST", "graphql"]]);
  });
});

describe("contribution limits", () => {
  it("maps who may open issues to GitHub's policy", () => {
    assert.equal(buildIssueCreationPolicy("all"), "all");
    assert.equal(
      buildIssueCreationPolicy("collaborators"),
      "collaborators_only",
    );
    assert.equal(buildIssueCreationPolicy("off"), undefined);
    assert.equal(buildIssueCreationPolicy(undefined), undefined);
  });

  it("builds the cap on open pull requests", () => {
    assert.deepEqual(buildPullRequestLimit("off"), { enabled: false });
    assert.deepEqual(buildPullRequestLimit(3), {
      enabled: true,
      max_open_pull_requests: 3,
    });
  });
});

describe("Actions settings", () => {
  it("uses selected actions with a read-only default token that can open PRs", () => {
    const settings = buildActionsSettings({
      allowedActions: ["dorny/paths-filter@*"],
    });

    assert.deepEqual(settings.permissions, {
      enabled: true,
      allowed_actions: "selected",
      sha_pinning_required: false,
    });
    assert.equal(settings.selectedActions.github_owned_allowed, true);
    assert.equal(settings.selectedActions.verified_allowed, false);
    assert.deepEqual(settings.selectedActions.patterns_allowed, [
      "dorny/paths-filter@*",
    ]);
    assert.deepEqual(settings.workflow, {
      default_workflow_permissions: "read",
      can_approve_pull_request_reviews: true,
    });
  });

  it("allows each third-party action and reusable workflow once, at any ref", () => {
    const tests = `
jobs:
  call:
    uses: owner/shared/.github/workflows/ci.yml@v1
  build:
    steps:
      - uses: actions/checkout@v7
      - uses: "dorny/paths-filter@v4" # filter
      - name: Label
        uses: release-drafter/release-drafter/autolabeler@0123456789abcdef
      - uses: ./.github/actions/local
      - uses: docker://alpine:3
      - uses: github/codeql-action/init@v3
`;
    const labels = "      - uses: dorny/paths-filter@v3\n";

    assert.deepEqual(workflowActionPatterns([tests, labels]), [
      "dorny/paths-filter@*",
      "owner/shared/.github/workflows/ci.yml@*",
      "release-drafter/release-drafter/autolabeler@*",
    ]);
  });

  it("preserves an existing SHA pinning requirement", () => {
    assert.equal(
      buildActionsSettings({ shaPinningRequired: true }).permissions
        .sha_pinning_required,
      true,
    );
  });

  it("keeps artifacts and logs for 30 days within the organization cap", () => {
    assert.deepEqual(buildRetentionSettings(), { days: 30 });
    assert.deepEqual(buildRetentionSettings(90), { days: 30 });
    assert.deepEqual(buildRetentionSettings(14), { days: 14 });
  });

  it("keeps unused Actions caches for 3 days", () => {
    assert.deepEqual(buildCacheRetentionSettings(), {
      max_cache_retention_days: 3,
    });
  });

  it("reads the cache retention", () => {
    const calls = [];
    const result = getCacheRetentionState("owner/repo", (method, endpoint) => {
      calls.push([method, endpoint]);
      return { max_cache_retention_days: 7 };
    });
    assert.deepEqual(result, {
      state: { max_cache_retention_days: 7 },
    });
    assert.deepEqual(calls, [
      ["GET", "/repos/owner/repo/actions/cache/retention-limit"],
    ]);
  });

  it("skips the cache retention when the account needs a payment method", () => {
    const result = getCacheRetentionState("owner/repo", () => {
      throw httpError(402, "Payment Required");
    });
    assert.match(result.unavailable, /payment method/);
    assert.equal("state" in result, false);
  });

  it("skips the cache retention it cannot read", () => {
    const result = getCacheRetentionState("owner/repo", () => {
      throw httpError(404, "Not Found");
    });
    assert.match(result.unavailable, /cannot be read for this repository/);
    assert.equal("state" in result, false);
  });

  it("stops on other cache retention read errors", () => {
    assert.throws(
      () =>
        getCacheRetentionState("owner/repo", () => {
          throw httpError(500, "Server Error");
        }),
      /Server Error/,
    );
  });

  it("applies the cache retention", () => {
    assert.equal(
      applyCacheRetention(
        "owner/repo",
        buildCacheRetentionSettings(),
        () => {},
      ),
      undefined,
    );
  });

  it("keeps the cache retention when the account needs a payment method", () => {
    const reason = applyCacheRetention(
      "owner/repo",
      buildCacheRetentionSettings(),
      () => {
        throw httpError(402, "Payment Required");
      },
    );
    assert.match(reason, /payment method/);
    assert.match(reason, /current value stays/);
    assert.doesNotMatch(reason, /may cap it/);
  });

  it("keeps the cache retention an organization caps lower", () => {
    const calls = [];
    const reason = applyCacheRetention(
      "owner/repo",
      buildCacheRetentionSettings(),
      (method, endpoint, body) => {
        calls.push([method, endpoint, body]);
        throw httpError(400, "Bad Request");
      },
    );
    assert.deepEqual(calls, [
      [
        "PUT",
        "/repos/owner/repo/actions/cache/retention-limit",
        { max_cache_retention_days: 3 },
      ],
    ]);
    assert.match(reason, /may cap it/);
  });

  it("stops on other cache retention errors", () => {
    assert.throws(
      () =>
        applyCacheRetention("owner/repo", buildCacheRetentionSettings(), () => {
          throw httpError(500, "Server Error");
        }),
      /Server Error/,
    );
  });

  it("names the organization setting that blocks pull request creation", () => {
    const calls = [];
    const request = (method, endpoint) => {
      calls.push(endpoint);
      if (endpoint.endsWith("/workflow")) throw httpError(409, "Conflict");
    };

    assert.throws(
      () => applyActionsSettings("owner/repo", buildActionsSettings(), request),
      /Allow GitHub Actions to create and approve pull requests/,
    );
    assert.deepEqual(calls, [
      "/repos/owner/repo/actions/permissions",
      "/repos/owner/repo/actions/permissions/selected-actions",
      "/repos/owner/repo/actions/permissions/workflow",
    ]);
  });

  it("propagates Actions failures that are not policy conflicts", () => {
    const request = () => {
      throw httpError(403, "Forbidden");
    };

    assert.throws(
      () => applyActionsSettings("owner/repo", buildActionsSettings(), request),
      /Forbidden/,
    );
  });
});

describe("security settings", () => {
  it("enables secret scanning with push protection", () => {
    assert.deepEqual(buildSecurityAndAnalysis(), {
      secret_scanning: { status: "enabled" },
      secret_scanning_push_protection: { status: "enabled" },
    });
  });

  it("enables Dependabot alerts and leaves security updates opt-in", () => {
    assert.deepEqual(buildDependabotSettings(), {
      vulnerability_alerts: true,
      security_updates: false,
    });
    assert.equal(
      buildDependabotSettings({ securityUpdates: true }).security_updates,
      true,
    );
  });

  it("offers private vulnerability reporting only on public repositories", () => {
    assert.deepEqual(buildPrivateVulnerabilityReporting("public"), {
      enabled: true,
    });
    assert.equal(buildPrivateVulnerabilityReporting("private"), undefined);
    assert.equal(buildPrivateVulnerabilityReporting("internal"), undefined);
  });

  it("reads private vulnerability reporting state", () => {
    assert.deepEqual(
      getPrivateVulnerabilityReporting("owner/repo", () => ({ enabled: true })),
      { enabled: true },
    );
    assert.deepEqual(
      getPrivateVulnerabilityReporting("owner/repo", () => ({
        enabled: false,
      })),
      { enabled: false },
    );
    assert.deepEqual(
      getPrivateVulnerabilityReporting("owner/repo", () => {
        throw httpError(404, "Not Found");
      }),
      { enabled: false },
    );
    assert.throws(
      () =>
        getPrivateVulnerabilityReporting("owner/repo", () => {
          throw httpError(500, "Server Error");
        }),
      /Server Error/,
    );
  });

  it("tells which repositories offer secret scanning", () => {
    assert.equal(
      offersSecretScanning({ secret_scanning: { status: "enabled" } }),
      true,
    );
    assert.equal(
      offersSecretScanning({ secret_scanning: { status: "disabled" } }),
      true,
    );
    assert.equal(offersSecretScanning(null), false);
    assert.equal(offersSecretScanning(undefined), false);
    assert.equal(offersSecretScanning({}), false);
    assert.equal(
      offersSecretScanning({
        dependabot_security_updates: { status: "enabled" },
      }),
      false,
    );
  });

  it("applies secret scanning or returns why GitHub refused it", () => {
    const calls = [];
    assert.equal(
      applySecurityAndAnalysis(
        "owner/repo",
        buildSecurityAndAnalysis(),
        (method, endpoint, body) => {
          calls.push([method, endpoint, body]);
        },
      ),
      undefined,
    );
    assert.deepEqual(calls, [
      [
        "PATCH",
        "/repos/owner/repo",
        { security_and_analysis: buildSecurityAndAnalysis() },
      ],
    ]);

    assert.match(
      applySecurityAndAnalysis("owner/repo", buildSecurityAndAnalysis(), () => {
        throw httpError(422, "Unprocessable Entity");
      }),
      /Secret Protection/,
    );
    assert.throws(
      () =>
        applySecurityAndAnalysis(
          "owner/repo",
          buildSecurityAndAnalysis(),
          () => {
            throw httpError(500, "Server Error");
          },
        ),
      /Server Error/,
    );
  });

  it("enables private vulnerability reporting", () => {
    const calls = [];
    assert.equal(
      applyPrivateVulnerabilityReporting("owner/repo", (method, endpoint) => {
        calls.push([method, endpoint]);
      }),
      undefined,
    );
    assert.deepEqual(calls, [
      ["PUT", "/repos/owner/repo/private-vulnerability-reporting"],
    ]);

    assert.match(
      applyPrivateVulnerabilityReporting("owner/repo", () => {
        throw httpError(422, "Unprocessable Entity");
      }),
      /organization policy/,
    );

    assert.throws(
      () =>
        applyPrivateVulnerabilityReporting("owner/repo", () => {
          throw httpError(500, "Server Error");
        }),
      /Server Error/,
    );
  });
});

describe("OpenCode workflow settings", () => {
  it("offers the model variables the workflow reads", () => {
    assert.deepEqual(MODEL_VARIABLES, [
      "OPENCODE_MODEL",
      "OPENCODE_MODEL_PLAN",
      "OPENCODE_MODEL_BUILD",
      "OPENCODE_MODEL_REVIEW",
      "OPENCODE_MODEL_DEBUG",
    ]);
  });

  it("offers the provider key secrets the workflow passes on", () => {
    assert.deepEqual(PROVIDER_SECRETS, [
      "OPENCODE_API_KEY",
      "OPENAI_API_KEY",
      "ANTHROPIC_API_KEY",
      "OPENROUTER_API_KEY",
    ]);
  });
});

describe("release deploy key", () => {
  const key = (read_only) => ({ id: 7, read_only });

  it("keeps a writable key whose secret is present", () => {
    assert.equal(planReleaseKey({ key: key(false), secret: true }), "keep");
  });

  it("creates a key pair when there is no key", () => {
    assert.equal(planReleaseKey({ key: undefined, secret: false }), "create");
    assert.equal(planReleaseKey({ key: undefined, secret: true }), "create");
  });

  it("replaces a key without its secret, or one that cannot push", () => {
    assert.equal(planReleaseKey({ key: key(false), secret: false }), "replace");
    assert.equal(planReleaseKey({ key: key(true), secret: true }), "replace");
  });

  it("is used only by a repository whose workflows read its secret", () => {
    const publish =
      "    secrets:\n      deploy-key: ${{ secrets.RELEASE_DEPLOY_KEY }}\n";

    assert.equal(usesReleaseKey(["on: push\n", publish]), true);
    assert.equal(usesReleaseKey(["on: push\n"]), false);
    assert.equal(
      usesReleaseKey(["key: ${{ secrets.RELEASE_DEPLOY_KEY_OLD }}\n"]),
      false,
    );
  });
});

describe("main protection", () => {
  it("builds an active main ruleset with the required CI gate", () => {
    const ruleset = buildMainRuleset(15368, { releaseKey: true });
    const pullRequestRule = ruleset.rules.find(
      (rule) => rule.type === "pull_request",
    );
    const statusRule = ruleset.rules.find(
      (rule) => rule.type === "required_status_checks",
    );

    assert.equal(ruleset.name, "Protect main");
    assert.deepEqual(ruleset.conditions.ref_name.include, ["refs/heads/main"]);
    assert.deepEqual(ruleset.bypass_actors, [
      { actor_id: 5, actor_type: "RepositoryRole", bypass_mode: "always" },
      { actor_id: null, actor_type: "DeployKey", bypass_mode: "always" },
    ]);
    assert.equal(pullRequestRule.parameters.required_approving_review_count, 0);
    assert.equal(
      pullRequestRule.parameters.required_review_thread_resolution,
      true,
    );
    assert.deepEqual(pullRequestRule.parameters.allowed_merge_methods, [
      "merge",
      "squash",
    ]);
    assert.deepEqual(statusRule.parameters.required_status_checks, [
      { context: "Required checks", integration_id: 15368 },
    ]);
    assert.equal(
      statusRule.parameters.strict_required_status_checks_policy,
      true,
    );
  });

  it("preserves stricter classic protection while adding the required check", () => {
    const protection = buildBranchProtection(
      {
        required_status_checks: {
          contexts: ["security"],
          checks: [{ context: "security", app_id: 42 }],
        },
        enforce_admins: { enabled: true },
        required_pull_request_reviews: {
          dismiss_stale_reviews: true,
          require_code_owner_reviews: true,
          required_approving_review_count: 2,
          require_last_push_approval: true,
        },
        required_linear_history: { enabled: true },
      },
      15368,
    );

    assert.deepEqual(protection.required_status_checks, {
      strict: true,
      contexts: ["security", "Required checks"],
      checks: [
        { context: "security", app_id: 42 },
        { context: "Required checks", app_id: 15368 },
      ],
    });
    assert.equal(protection.enforce_admins, true);
    assert.equal(
      protection.required_pull_request_reviews.required_approving_review_count,
      2,
    );
    assert.equal(protection.required_linear_history, true);
    assert.equal(protection.allow_force_pushes, false);
    assert.equal(protection.allow_deletions, false);
  });

  it("lets deploy keys bypass only for a repository that releases with one", () => {
    assert.deepEqual(buildMainRuleset(15368).bypass_actors, [
      { actor_id: 5, actor_type: "RepositoryRole", bypass_mode: "always" },
    ]);
  });

  it("requires the check a repository names instead", () => {
    const statusRule = buildMainRuleset(15368, {
      requiredCheck: "CI passed",
    }).rules.find((rule) => rule.type === "required_status_checks");

    assert.deepEqual(statusRule.parameters.required_status_checks, [
      { context: "CI passed", integration_id: 15368 },
    ]);
    assert.deepEqual(
      buildBranchProtection({}, 0, "CI passed").required_status_checks.contexts,
      ["CI passed"],
    );
  });
});

describe("review rules of main", () => {
  const ruleset = (parameters, mode = "always", actors) => ({
    id: 7,
    bypass_actors: actors ?? [
      { actor_id: 5, actor_type: "RepositoryRole", bypass_mode: mode },
    ],
    rules: [
      { type: "deletion" },
      ...(parameters ? [{ type: "pull_request", parameters }] : []),
    ],
  });
  const pullRequestOf = (built) =>
    built.rules.find((rule) => rule.type === "pull_request").parameters;

  it("reads them from the ruleset, with the defaults for none", () => {
    assert.deepEqual(reviewRulesOf(undefined), DEFAULT_REVIEW_RULES);
    assert.deepEqual(
      reviewRulesOf(
        ruleset(
          {
            required_approving_review_count: 2,
            require_code_owner_review: true,
          },
          "pull_request",
        ),
      ),
      {
        requiredApprovals: 2,
        codeOwnerReview: true,
        adminBypass: "pull-request",
      },
    );
    assert.equal(reviewRulesOf(ruleset({}, "exempt")).adminBypass, "exempt");
    assert.equal(reviewRulesOf(ruleset({}, "other")).adminBypass, "always");
    assert.equal(reviewRulesOf(ruleset({}, "always", [])).adminBypass, "never");
    assert.deepEqual(reviewRulesOf(ruleset(undefined)), {
      requiredApprovals: 0,
      codeOwnerReview: false,
      adminBypass: "always",
    });
  });

  it("takes each option given and keeps the rest", () => {
    const current = {
      requiredApprovals: 2,
      codeOwnerReview: true,
      adminBypass: "exempt",
    };

    assert.deepEqual(resolveReviewRules({}, current), current);
    assert.deepEqual(
      resolveReviewRules(
        { requiredApprovals: 0, codeOwnerReview: false, adminBypass: "never" },
        current,
      ),
      { requiredApprovals: 0, codeOwnerReview: false, adminBypass: "never" },
    );
    assert.deepEqual(resolveReviewRules({ requiredApprovals: 1 }, current), {
      ...current,
      requiredApprovals: 1,
    });
  });

  it("describes them for the plan", () => {
    assert.deepEqual(
      describeReviewRules({
        requiredApprovals: 1,
        codeOwnerReview: true,
        adminBypass: "pull-request",
      }),
      {
        required_approving_review_count: 1,
        require_last_push_approval: true,
        require_code_owner_review: true,
        admin_bypass: "pull-request",
      },
    );
    assert.equal(
      describeReviewRules(DEFAULT_REVIEW_RULES).require_last_push_approval,
      false,
    );
  });

  it("describes a ruleset without a pull request rule as unset", () => {
    assert.deepEqual(
      describeMainRuleset({
        id: 1,
        bypass_actors: [
          { actor_id: 5, actor_type: "RepositoryRole", bypass_mode: "always" },
        ],
        rules: [{ type: "deletion" }],
      }),
      {
        required_approving_review_count: undefined,
        require_last_push_approval: undefined,
        require_code_owner_review: undefined,
        admin_bypass: "always",
      },
    );
  });

  it("describes a ruleset's own last push approval", () => {
    assert.deepEqual(
      describeMainRuleset({
        id: 1,
        rules: [
          {
            type: "pull_request",
            parameters: {
              required_approving_review_count: 0,
              require_last_push_approval: true,
            },
          },
        ],
      }),
      {
        required_approving_review_count: 0,
        require_last_push_approval: true,
        require_code_owner_review: false,
        admin_bypass: "never",
      },
    );
  });

  it("builds the approvals, code owner review and last push approval", () => {
    const parameters = pullRequestOf(
      buildMainRuleset(1, {
        review: {
          requiredApprovals: 1,
          codeOwnerReview: true,
          adminBypass: "always",
        },
      }),
    );

    assert.equal(parameters.required_approving_review_count, 1);
    assert.equal(parameters.require_last_push_approval, true);
    assert.equal(parameters.require_code_owner_review, true);
    assert.equal(parameters.dismiss_stale_reviews_on_push, false);
    assert.equal(
      pullRequestOf(buildMainRuleset(1)).require_last_push_approval,
      false,
    );
  });

  it("builds the bypass actors for each admin bypass", () => {
    const actors = (adminBypass, releaseKey = false) =>
      buildMainRuleset(1, {
        releaseKey,
        review: { ...DEFAULT_REVIEW_RULES, adminBypass },
      }).bypass_actors;
    const admin = (bypass_mode) => ({
      actor_id: 5,
      actor_type: "RepositoryRole",
      bypass_mode,
    });
    const key = {
      actor_id: null,
      actor_type: "DeployKey",
      bypass_mode: "always",
    };

    assert.deepEqual(actors("always"), [admin("always")]);
    assert.deepEqual(actors("pull-request"), [admin("pull_request")]);
    assert.deepEqual(actors("exempt"), [admin("exempt")]);
    assert.deepEqual(actors("never"), []);
    assert.deepEqual(actors("never", true), [key]);
    assert.deepEqual(actors("pull-request", true), [
      admin("pull_request"),
      key,
    ]);
  });

  it("sends back the parameters it does not choose", () => {
    const required = [
      { reviewer: { id: 1, type: "Team" }, file_patterns: ["*"] },
    ];
    const parameters = pullRequestOf(
      buildMainRuleset(1, {
        review: {
          requiredApprovals: 0,
          codeOwnerReview: false,
          adminBypass: "always",
        },
        current: ruleset({
          dismiss_stale_reviews_on_push: true,
          required_reviewers: required,
          require_extra_approval_for_unattributed_changes: false,
          required_approving_review_count: 3,
          require_code_owner_review: true,
          require_last_push_approval: true,
          allowed_merge_methods: ["rebase"],
          required_review_thread_resolution: false,
        }),
      }),
    );

    assert.equal(parameters.dismiss_stale_reviews_on_push, true);
    assert.deepEqual(parameters.required_reviewers, required);
    assert.equal(
      parameters.require_extra_approval_for_unattributed_changes,
      false,
    );
    assert.equal(parameters.required_approving_review_count, 0);
    assert.equal(parameters.require_code_owner_review, false);
    assert.equal(parameters.require_last_push_approval, false);
    assert.deepEqual(parameters.allowed_merge_methods, ["merge", "squash"]);
    assert.equal(parameters.required_review_thread_resolution, true);
  });

  it("keeps the stricter classic protection", () => {
    const reviews = (current, review) =>
      buildBranchProtection(current, 1, undefined, review);
    const strict = {
      requiredApprovals: 1,
      codeOwnerReview: true,
      adminBypass: "never",
    };

    const raised = reviews({}, strict);
    assert.equal(
      raised.required_pull_request_reviews.required_approving_review_count,
      1,
    );
    assert.equal(
      raised.required_pull_request_reviews.require_code_owner_reviews,
      true,
    );
    assert.equal(
      raised.required_pull_request_reviews.require_last_push_approval,
      true,
    );
    assert.equal(raised.enforce_admins, true);

    const kept = reviews(
      {
        required_pull_request_reviews: {
          required_approving_review_count: 3,
          require_code_owner_reviews: true,
          require_last_push_approval: true,
        },
        enforce_admins: { enabled: true },
      },
      DEFAULT_REVIEW_RULES,
    );
    assert.equal(
      kept.required_pull_request_reviews.required_approving_review_count,
      3,
    );
    assert.equal(
      kept.required_pull_request_reviews.require_code_owner_reviews,
      true,
    );
    assert.equal(
      kept.required_pull_request_reviews.require_last_push_approval,
      true,
    );
    assert.equal(kept.enforce_admins, true);

    assert.equal(
      reviews({}, { ...strict, adminBypass: "pull-request" }).enforce_admins,
      true,
    );
    assert.equal(
      reviews({}, { ...strict, adminBypass: "always" }).enforce_admins,
      false,
    );
  });
});

describe("the plan for main protection", () => {
  const review = (requiredApprovals, adminBypass, codeOwnerReview = false) => ({
    requiredApprovals,
    codeOwnerReview,
    adminBypass,
  });
  const change = (changes, key) => changes.find((entry) => entry.key === key);
  const options = { requiredCheck: "Required checks", releaseKey: true };
  const HELD =
    "Administrators cannot push to main, so release publish and release sync from a checkout will fail;";
  const PUBLISH_WITH_KEY =
    "publish with the release workflow, whose deploy key may still push.";
  const CLASSIC_KEY =
    "classic branch protection has no bypass setup can give the release workflow's deploy key either.";

  it("describes classic protection with the keys of a ruleset", () => {
    assert.deepEqual(
      describeBranchProtection(
        buildBranchProtection(
          {
            required_pull_request_reviews: {
              required_approving_review_count: 2,
              require_code_owner_reviews: true,
              require_last_push_approval: true,
            },
            enforce_admins: { enabled: true },
          },
          0,
        ),
      ),
      {
        required_approving_review_count: 2,
        require_last_push_approval: true,
        require_code_owner_review: true,
        admin_bypass: "never",
      },
    );
    assert.equal(
      describeBranchProtection(buildBranchProtection({}, 0)).admin_bypass,
      "always",
    );
  });

  it("shows every value as new for a ruleset not yet created", () => {
    const plan = planMainProtection(
      { kind: "ruleset", ruleset: undefined },
      review(1, "never", true),
      options,
    );

    assert.equal(plan.title, "Main protection: Protect main");
    assert.equal(plan.changes.length, 4);
    assert.ok(plan.changes.every((entry) => entry.current === undefined));
    assert.deepEqual(plan.notes, [`${HELD} ${PUBLISH_WITH_KEY}`]);
    assert.equal(plan.codeOwnerReview, true);
  });

  it("points a ruleset without a release key to the workflow that reads it", () => {
    const plan = planMainProtection(
      { kind: "ruleset", ruleset: undefined },
      review(0, "pull-request"),
      { ...options, releaseKey: false },
    );

    assert.deepEqual(plan.notes, [
      `${HELD} publish with the release workflow, whose deploy key setup creates once a workflow reads RELEASE_DEPLOY_KEY.`,
    ]);
  });

  it("shows how an existing ruleset changes", () => {
    const plan = planMainProtection(
      {
        kind: "ruleset",
        ruleset: {
          id: 7,
          bypass_actors: [
            {
              actor_id: 5,
              actor_type: "RepositoryRole",
              bypass_mode: "always",
            },
          ],
          rules: [
            {
              type: "pull_request",
              parameters: { required_approving_review_count: 1 },
            },
          ],
        },
      },
      review(2, "always"),
      options,
    );

    assert.equal(
      change(plan.changes, "required_approving_review_count").current,
      1,
    );
    assert.equal(
      change(plan.changes, "required_approving_review_count").desired,
      2,
    );
    assert.equal(change(plan.changes, "admin_bypass"), undefined);
    assert.deepEqual(plan.notes, []);
    assert.equal(plan.codeOwnerReview, false);
  });

  it("shows the classic rules that will result, the stricter value staying", () => {
    const plan = planMainProtection(
      {
        kind: "classic",
        protection: {
          required_pull_request_reviews: {
            required_approving_review_count: 3,
          },
          enforce_admins: { enabled: true },
        },
      },
      review(1, "always"),
      options,
    );

    assert.match(plan.title, /classic branch protection/);
    assert.equal(
      change(plan.changes, "required_approving_review_count"),
      undefined,
    );
    assert.equal(change(plan.changes, "admin_bypass"), undefined);
    assert.deepEqual(plan.notes, [`${HELD} ${CLASSIC_KEY}`]);
  });

  it("shows every classic value as new where main has no protection", () => {
    const plan = planMainProtection(
      { kind: "classic", protection: undefined },
      review(1, "always", true),
      options,
    );

    assert.ok(plan.changes.every((entry) => entry.current === undefined));
    assert.deepEqual(plan.notes, []);
    assert.equal(plan.codeOwnerReview, true);
  });

  it("holds administrators under classic protection for a pull request bypass", () => {
    const plan = planMainProtection(
      { kind: "classic", protection: {} },
      review(0, "pull-request"),
      options,
    );

    assert.deepEqual(change(plan.changes, "admin_bypass"), {
      key: "admin_bypass",
      current: "always",
      desired: "never",
    });
    assert.deepEqual(plan.notes, [
      "Classic branch protection has no bypass through pull requests, so administrators are held to the rules.",
      `${HELD} ${CLASSIC_KEY}`,
    ]);
  });

  it("shows the pull request requirement as added to classic protection without it", () => {
    const plan = planMainProtection(
      { kind: "classic", protection: { enforce_admins: { enabled: true } } },
      review(1, "always", true),
      options,
    );

    for (const key of [
      "required_approving_review_count",
      "require_last_push_approval",
      "require_code_owner_review",
    ]) {
      assert.equal(change(plan.changes, key).current, undefined);
    }
    assert.equal(change(plan.changes, "admin_bypass"), undefined);
  });
});

describe("diffObject", () => {
  it("returns only changed desired fields", () => {
    assert.deepEqual(
      diffObject(
        { enabled: true, mode: "all", untouched: 1 },
        {
          enabled: true,
          mode: "selected",
        },
      ),
      [{ key: "mode", current: "all", desired: "selected" }],
    );
  });
});

describe("normalizeSelectedActions", () => {
  it("reports no change when GitHub returns the patterns in another order", () => {
    const desired = buildActionsSettings({
      allowedActions: ["a/x@*", "b/y@*", "c/z@*"],
    }).selectedActions;
    const current = {
      github_owned_allowed: true,
      verified_allowed: false,
      patterns_allowed: ["c/z@*", "a/x@*", "b/y@*"],
    };
    assert.deepEqual(
      diffObject(normalizeSelectedActions(current), desired),
      [],
    );
    assert.deepEqual(current.patterns_allowed, ["c/z@*", "a/x@*", "b/y@*"]);
  });

  it("still reports a pattern that is missing", () => {
    const desired = buildActionsSettings({
      allowedActions: ["a/x@*", "b/y@*"],
    }).selectedActions;
    const diff = diffObject(
      normalizeSelectedActions({ patterns_allowed: ["b/y@*"] }),
      desired,
    );
    assert.deepEqual(
      diff.map(({ key }) => key),
      ["github_owned_allowed", "verified_allowed", "patterns_allowed"],
    );
  });

  it("leaves a state without patterns alone", () => {
    assert.deepEqual(normalizeSelectedActions({}), {});
  });
});
