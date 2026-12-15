import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  applyIssueCreationPolicy,
  applyPullRequestLimit,
  getIssueCreationPolicy,
  getPullRequestLimit,
  readContributionAccess,
} from "../../src/github/contributions.mts";
import { CommandError } from "../../src/github/gh.mts";

const failing = () => {
  throw new CommandError("gh api", { stderr: "gh: Server Error (HTTP 500)" });
};

describe("issue creation policy", () => {
  it("reads the id and the lowercased policy through GraphQL", () => {
    const calls = [];
    const state = getIssueCreationPolicy(
      "owner/repo",
      (method, endpoint, body) => {
        calls.push([method, endpoint, body]);
        return {
          data: {
            repository: {
              id: "R_1",
              issueCreationPolicy: "COLLABORATORS_ONLY",
            },
          },
        };
      },
    );

    assert.deepEqual(state, { id: "R_1", policy: "collaborators_only" });
    assert.equal(calls.length, 1);
    const [method, endpoint, body] = calls[0];
    assert.equal(method, "POST");
    assert.equal(endpoint, "graphql");
    assert.deepEqual(body.variables, { owner: "owner", name: "repo" });
    assert.match(body.query, /issueCreationPolicy/);
  });

  it("reads a policy GitHub does not report as unset", () => {
    const state = getIssueCreationPolicy("owner/repo", () => ({
      data: { repository: { id: "R_1", issueCreationPolicy: null } },
    }));

    assert.deepEqual(state, { id: "R_1", policy: undefined });
  });

  it("updates it with the id and the uppercased policy", () => {
    const calls = [];
    applyIssueCreationPolicy(
      { id: "R_1", policy: "all" },
      "collaborators_only",
      (method, endpoint, body) => {
        calls.push([method, endpoint, body]);
      },
    );

    assert.equal(calls.length, 1);
    const [method, endpoint, body] = calls[0];
    assert.equal(method, "POST");
    assert.equal(endpoint, "graphql");
    assert.deepEqual(body.variables, {
      id: "R_1",
      policy: "COLLABORATORS_ONLY",
    });
    assert.match(body.query, /updateRepository/);
  });

  it("stops on a GraphQL error", () => {
    assert.throws(
      () => getIssueCreationPolicy("owner/repo", failing),
      /Server Error/,
    );
    assert.throws(
      () =>
        applyIssueCreationPolicy({ id: "R_1", policy: "all" }, "all", failing),
      /Server Error/,
    );
  });
});

describe("pull request limit", () => {
  const endpoint = "/repos/owner/repo/interaction-limits/pulls/creation-cap";

  it("reads the cap", () => {
    const calls = [];
    const state = {
      enabled: true,
      max_open_pull_requests: 5,
      include_drafts: false,
    };
    const result = getPullRequestLimit("owner/repo", (method, path) => {
      calls.push([method, path]);
      return state;
    });

    assert.deepEqual(result, state);
    assert.deepEqual(calls, [["GET", endpoint]]);
  });

  it("updates the cap with the settings", () => {
    const calls = [];
    applyPullRequestLimit(
      "owner/repo",
      { enabled: true, max_open_pull_requests: 5 },
      (method, path, body) => {
        calls.push([method, path, body]);
      },
    );

    assert.deepEqual(calls, [
      ["PATCH", endpoint, { enabled: true, max_open_pull_requests: 5 }],
    ]);
  });

  it("stops on an error", () => {
    assert.throws(
      () => getPullRequestLimit("owner/repo", failing),
      /Server Error/,
    );
    assert.throws(
      () => applyPullRequestLimit("owner/repo", { enabled: false }, failing),
      /Server Error/,
    );
  });
});

describe("readContributionAccess", () => {
  const policyResponse = (issueCreationPolicy) => () => ({
    data: { repository: { id: "R_1", issueCreationPolicy } },
  });
  const state = (extra = {}) => ({ full_name: "owner/repo", ...extra });
  const mustNotRequest = () => {
    throw new Error("no request expected");
  };

  it("reads issues as off without asking who may open them", () => {
    assert.deepEqual(
      readContributionAccess(
        "owner/repo",
        state({ has_issues: false, pull_request_creation_policy: "all" }),
        mustNotRequest,
      ),
      { pullRequests: "all", issues: "off" },
    );
    assert.deepEqual(
      readContributionAccess(
        "owner/repo",
        state({
          has_issues: false,
          pull_request_creation_policy: "collaborators_only",
        }),
        mustNotRequest,
      ),
      { pullRequests: "collaborators", issues: "off" },
    );
  });

  it("reads collaborators only for issues", () => {
    assert.deepEqual(
      readContributionAccess(
        "owner/repo",
        state({ has_issues: true }),
        policyResponse("COLLABORATORS_ONLY"),
      ),
      { pullRequests: "all", issues: "collaborators" },
    );
  });

  it("reads pull requests as all when GitHub reports no policy", () => {
    assert.deepEqual(
      readContributionAccess(
        "owner/repo",
        state(),
        policyResponse("COLLABORATORS_ONLY"),
      ),
      { pullRequests: "all", issues: "collaborators" },
    );
  });

  it("reads issues as all when GitHub reports no policy", () => {
    assert.deepEqual(
      readContributionAccess(
        "owner/repo",
        state({ pull_request_creation_policy: "collaborators_only" }),
        policyResponse(null),
      ),
      { pullRequests: "collaborators", issues: "all" },
    );
  });
});
