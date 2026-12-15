import assert from "node:assert/strict";
import { describe, it, mock } from "node:test";

import { CommandError } from "../../src/github/gh.mts";
import {
  applyMainProtection,
  readMainProtection,
} from "../../src/github/protection.mts";

const httpError = (status, message) =>
  new CommandError("gh api", { stderr: `gh: ${message} (HTTP ${status})` });

const UPGRADE =
  "Upgrade to GitHub Pro or make this repository public to enable this feature.";
const RULESETS =
  "/repos/owner/repo/rulesets?includes_parents=false&targets=branch";
const RULESET = "/repos/owner/repo/rulesets/7";
const PROTECTION = "/repos/owner/repo/branches/main/protection";

const fakeRequest = (answers) => {
  const calls = [];
  const request = (method, endpoint) => {
    calls.push([method, endpoint]);
    const answer = answers[endpoint];
    if (answer instanceof Error) throw answer;
    return answer;
  };
  return { calls, request };
};

describe("reading how main can be protected", () => {
  const own = { id: 7, name: "Protect main", source_type: "Repository" };

  it("reads the repository's own ruleset", () => {
    const state = { id: 7, rules: [] };
    const { calls, request } = fakeRequest({
      [RULESETS]: [
        { id: 3, name: "Protect main", source_type: "Organization" },
        own,
      ],
      [RULESET]: state,
    });

    assert.deepEqual(readMainProtection("owner/repo", "private", request), {
      kind: "ruleset",
      ruleset: state,
    });
    assert.deepEqual(calls, [
      ["GET", RULESETS],
      ["GET", RULESET],
    ]);
  });

  it("finds no ruleset where the repository has none yet", () => {
    const { calls, request } = fakeRequest({
      [RULESETS]: [
        { id: 3, name: "Protect main", source_type: "Organization" },
      ],
    });

    assert.deepEqual(readMainProtection("owner/repo", "private", request), {
      kind: "ruleset",
      ruleset: undefined,
    });
    assert.deepEqual(calls, [["GET", RULESETS]]);
  });

  it("reads classic protection where only it can be read", () => {
    const protection = { enforce_admins: { enabled: true } };
    const { calls, request } = fakeRequest({
      [RULESETS]: httpError(403, UPGRADE),
      [PROTECTION]: protection,
    });

    assert.deepEqual(readMainProtection("owner/repo", "private", request), {
      kind: "classic",
      protection,
    });
    assert.deepEqual(calls[1], ["GET", PROTECTION]);
  });

  it("finds no classic protection where main has none yet", () => {
    const { request } = fakeRequest({
      [RULESETS]: httpError(403, UPGRADE),
      [PROTECTION]: httpError(404, "Branch not protected"),
    });

    assert.deepEqual(readMainProtection("owner/repo", "public", request), {
      kind: "classic",
      protection: undefined,
    });
  });

  it("returns GitHub's message for a private repository", () => {
    const { request } = fakeRequest({
      [RULESETS]: httpError(403, UPGRADE),
      [PROTECTION]: httpError(403, UPGRADE),
    });

    assert.deepEqual(readMainProtection("owner/repo", "private", request), {
      kind: "unavailable",
      reason: UPGRADE,
    });
  });

  it("falls back to a fixed sentence when gh printed no message", () => {
    const failure = () => new CommandError("gh api", { stderr: "HTTP 403" });
    const { request } = fakeRequest({
      [RULESETS]: failure(),
      [PROTECTION]: failure(),
    });

    assert.deepEqual(readMainProtection("owner/repo", "private", request), {
      kind: "unavailable",
      reason:
        "GitHub refused both rulesets and branch protection for this repository (HTTP 403).",
    });
  });

  it("throws when only branch protection answers 403", () => {
    const { request } = fakeRequest({
      [RULESETS]: httpError(404, "Not Found"),
      [PROTECTION]: httpError(403, UPGRADE),
    });

    assert.throws(
      () => readMainProtection("owner/repo", "private", request),
      CommandError,
    );
  });

  it("throws for a public repository that answers 403", () => {
    const { request } = fakeRequest({
      [RULESETS]: httpError(403, UPGRADE),
      [PROTECTION]: httpError(403, UPGRADE),
    });

    assert.throws(
      () => readMainProtection("owner/repo", "public", request),
      CommandError,
    );
  });

  it("stops when the ruleset itself cannot be read", () => {
    const { calls, request } = fakeRequest({
      [RULESETS]: [own],
      [RULESET]: httpError(404, "Not Found"),
    });

    assert.throws(
      () => readMainProtection("owner/repo", "private", request),
      CommandError,
    );
    assert.deepEqual(calls, [
      ["GET", RULESETS],
      ["GET", RULESET],
    ]);
  });

  it("throws on a server error without reading protection", () => {
    const { calls, request } = fakeRequest({
      [RULESETS]: httpError(500, "Server Error"),
    });

    assert.throws(
      () => readMainProtection("owner/repo", "private", request),
      CommandError,
    );
    assert.deepEqual(calls, [["GET", RULESETS]]);
  });
});

describe("falling back to classic protection", () => {
  const own = { id: 7, name: "Protect main", source_type: "Repository" };
  const recordingRequest = () => {
    const calls = [];
    const request = (method, endpoint) => {
      calls.push([method, endpoint]);
      if (endpoint === RULESETS) return [own];
      if (endpoint === RULESET) throw httpError(404, "Not Found");
      if (endpoint === PROTECTION && method === "GET") return {};
      return undefined;
    };
    return { calls, request };
  };
  const apply = (requiredApprovals, request) =>
    applyMainProtection(
      "owner/repo",
      1,
      {
        requiredCheck: "Required checks",
        releaseKey: false,
        review: {
          requiredApprovals,
          codeOwnerReview: false,
          adminBypass: "always",
        },
        protection: { kind: "ruleset", ruleset: undefined },
      },
      request,
    );

  it("refuses more approvals than classic protection takes", () => {
    const { calls, request } = recordingRequest();
    mock.method(console, "warn", () => {});

    assert.throws(
      () => apply(7, request),
      (error) =>
        /could not be written, and classic branch protection takes at most 6 required approvals, not 7; main was left as it was\./.test(
          error.message,
        ) && error.cause instanceof CommandError,
    );
    assert.equal(
      calls.some(([, endpoint]) => endpoint === PROTECTION),
      false,
    );
  });

  it("reads and writes classic protection otherwise", () => {
    const { calls, request } = recordingRequest();
    mock.method(console, "warn", () => {});

    apply(2, request);

    assert.deepEqual(calls.slice(-2), [
      ["GET", PROTECTION],
      ["PUT", PROTECTION],
    ]);
  });
});
