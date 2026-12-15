import type {
  ContributionAccess,
  CreationPolicy,
  IssueCreationState,
  PullRequestLimitSettings,
  PullRequestLimitState,
} from "./policy.mts";
import { api } from "./gh.mts";
import type { ApiRequest, RepositoryRestState } from "./gh.mts";

interface IssueCreationResponse {
  data: { repository: { id: string; issueCreationPolicy: string | null } };
}

const ISSUE_CREATION_QUERY = `query($owner: String!, $name: String!) {
  repository(owner: $owner, name: $name) { id issueCreationPolicy }
}`;

const ISSUE_CREATION_MUTATION = `mutation($id: ID!, $policy: IssueCreationPolicy!) {
  updateRepository(input: { repositoryId: $id, issueCreationPolicy: $policy }) {
    repository { issueCreationPolicy }
  }
}`;

const pullRequestLimitEndpoint = (repository: string): string =>
  `/repos/${repository}/interaction-limits/pulls/creation-cap`;

/** Read who may open issues, with the repository id the update needs. */
export function getIssueCreationPolicy(
  repository: string,
  request: ApiRequest = api,
): IssueCreationState {
  const [owner, name] = repository.split("/");
  const { id, issueCreationPolicy } = request<IssueCreationResponse>(
    "POST",
    "graphql",
    { query: ISSUE_CREATION_QUERY, variables: { owner, name } },
  )!.data.repository;
  return { id, policy: issueCreationPolicy?.toLowerCase() };
}

/**
 * Read who may open pull requests and issues. Issues are `off` when the
 * repository has them disabled, and then who may open them is not read.
 */
export function readContributionAccess(
  repository: string,
  state: RepositoryRestState,
  request: ApiRequest = api,
): ContributionAccess {
  const pullRequests =
    state.pull_request_creation_policy === "collaborators_only"
      ? "collaborators"
      : "all";
  if (state.has_issues === false) return { pullRequests, issues: "off" };
  const { policy } = getIssueCreationPolicy(repository, request);
  return {
    pullRequests,
    issues: policy === "collaborators_only" ? "collaborators" : "all",
  };
}

/** Set who may open issues; the policy persists while issues are off. */
export function applyIssueCreationPolicy(
  state: IssueCreationState,
  policy: CreationPolicy,
  request: ApiRequest = api,
): void {
  request("POST", "graphql", {
    query: ISSUE_CREATION_MUTATION,
    variables: { id: state.id, policy: policy.toUpperCase() },
  });
}

/**
 * Read the cap on open pull requests per user without write access. Only
 * public repositories offer it.
 */
export function getPullRequestLimit(
  repository: string,
  request: ApiRequest = api,
): PullRequestLimitState {
  return request<PullRequestLimitState>(
    "GET",
    pullRequestLimitEndpoint(repository),
  )!;
}

/** Set the cap on open pull requests; a field left out stays as GitHub has it. */
export function applyPullRequestLimit(
  repository: string,
  settings: PullRequestLimitSettings,
  request: ApiRequest = api,
): void {
  request("PATCH", pullRequestLimitEndpoint(repository), settings);
}
