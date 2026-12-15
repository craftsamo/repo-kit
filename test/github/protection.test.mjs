import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { CommandError } from "../../src/github/gh.mts";
import {
  getMainRuleset,
  mainProtectionUnavailable,
} from "../../src/github/protection.mts";

const httpError = (status, message) =>
  new CommandError("gh api", { stderr: `gh: ${message} (HTTP ${status})` });

const UPGRADE =
  "Upgrade to GitHub Pro or make this repository public to enable this feature.";
const RULESETS =
  "/repos/owner/repo/rulesets?includes_parents=false&targets=branch";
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

describe("main ruleset", () => {
  const RULESET = "/repos/owner/repo/rulesets/7";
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

    assert.equal(getMainRuleset("owner/repo", request), state);
    assert.deepEqual(calls, [
      ["GET", RULESETS],
      ["GET", RULESET],
    ]);
  });

  it("is undefined without such a ruleset", () => {
    const { calls, request } = fakeRequest({
      [RULESETS]: [
        { id: 3, name: "Protect main", source_type: "Organization" },
      ],
    });

    assert.equal(getMainRuleset("owner/repo", request), undefined);
    assert.deepEqual(calls, [["GET", RULESETS]]);
  });

  it("is undefined where rulesets are unavailable", () => {
    const { request } = fakeRequest({ [RULESETS]: httpError(403, UPGRADE) });

    assert.equal(getMainRuleset("owner/repo", request), undefined);
  });

  it("throws on a server error", () => {
    const { request } = fakeRequest({
      [RULESETS]: httpError(500, "Server Error"),
    });

    assert.throws(() => getMainRuleset("owner/repo", request), CommandError);
  });
});

describe("main protection availability", () => {
  it("is available when rulesets can be read", () => {
    const { calls, request } = fakeRequest({ [RULESETS]: [] });

    assert.equal(
      mainProtectionUnavailable("owner/repo", "private", request),
      undefined,
    );
    assert.deepEqual(calls, [["GET", RULESETS]]);
  });

  it("is available when only classic protection can be read", () => {
    const { calls, request } = fakeRequest({
      [RULESETS]: httpError(403, UPGRADE),
      [PROTECTION]: {},
    });

    assert.equal(
      mainProtectionUnavailable("owner/repo", "private", request),
      undefined,
    );
    assert.deepEqual(calls[1], ["GET", PROTECTION]);
  });

  it("is available when main has no classic protection yet", () => {
    const { request } = fakeRequest({
      [RULESETS]: httpError(403, UPGRADE),
      [PROTECTION]: httpError(404, "Branch not protected"),
    });

    assert.equal(
      mainProtectionUnavailable("owner/repo", "public", request),
      undefined,
    );
  });

  it("returns GitHub's message for a private repository", () => {
    const { request } = fakeRequest({
      [RULESETS]: httpError(403, UPGRADE),
      [PROTECTION]: httpError(403, UPGRADE),
    });

    assert.equal(
      mainProtectionUnavailable("owner/repo", "private", request),
      UPGRADE,
    );
  });

  it("falls back to a fixed sentence when gh printed no message", () => {
    const failure = () => new CommandError("gh api", { stderr: "HTTP 403" });
    const { request } = fakeRequest({
      [RULESETS]: failure(),
      [PROTECTION]: failure(),
    });

    assert.equal(
      mainProtectionUnavailable("owner/repo", "private", request),
      "GitHub refused both rulesets and branch protection for this repository (HTTP 403).",
    );
  });

  it("throws when only branch protection answers 403", () => {
    const { request } = fakeRequest({
      [RULESETS]: httpError(404, "Not Found"),
      [PROTECTION]: httpError(403, UPGRADE),
    });

    assert.throws(
      () => mainProtectionUnavailable("owner/repo", "private", request),
      CommandError,
    );
  });

  it("throws for a public repository that answers 403", () => {
    const { request } = fakeRequest({
      [RULESETS]: httpError(403, UPGRADE),
      [PROTECTION]: httpError(403, UPGRADE),
    });

    assert.throws(
      () => mainProtectionUnavailable("owner/repo", "public", request),
      CommandError,
    );
  });

  it("throws on a server error without reading protection", () => {
    const { calls, request } = fakeRequest({
      [RULESETS]: httpError(500, "Server Error"),
    });

    assert.throws(
      () => mainProtectionUnavailable("owner/repo", "private", request),
      CommandError,
    );
    assert.deepEqual(calls, [["GET", RULESETS]]);
  });
});
