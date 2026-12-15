# repo-kit

Repository setup, release automation and AI agent configuration for GitHub
repositories, shared as one npm package and a set of reusable workflows.

- **CLI** (`@craftsamo/repo-kit`): commands a maintainer runs in a repository,
  such as configuring its GitHub settings or drafting a release.
- **Reusable workflows** (`craftsamo/repo-kit/.github/workflows/*.yml`): jobs a
  repository calls from its own workflows, pinned to a release tag.

Neither needs a configuration file in the repository that uses them. Values
that differ between repositories are passed as command-line options or
workflow inputs, and default to what most repositories use.

## Install

```sh
npm install --save-dev @craftsamo/repo-kit
npx repo-kit --help
```

Node.js 24 or later is required.

## Commands

Run `repo-kit --help` for the list. Every command works on the repository it
runs in: the top of the git worktree holding the current directory, or the
directory named by `REPOSITORY_ROOT`. Commands that reach GitHub use the
[GitHub CLI](https://cli.github.com/), authenticated as you.

### `setup github`

Sets a repository up so that changes reach `main` through pull requests that
pass CI, workflows run only the actions they use with a read-only token,
pushed secrets and vulnerable dependencies are caught, and repo-kit's releases
and `/oc` agents have the repository settings they need. It shows every change
and asks to confirm before applying any. You need administrator permission,
and the repository needs a `main` branch.

- Merge methods, features, and default commit titles and bodies
- GitHub Actions: GitHub-owned actions plus the third-party actions and
  reusable workflows the repository's workflows use, a read-only default
  token that may open pull requests, and artifact, log and cache retention
- Secret scanning with push protection, and Dependabot alerts; security
  updates only if you enable them
- Private vulnerability reporting on public repositories, so `SECURITY.md` can
  point reporters to a private advisory
- Labels from `.github/labels.yml`, pruning undeclared ones; without the file,
  labels are left as they are
- A `Protect main` ruleset requiring pull requests and a passing required
  check, or classic branch protection where rulesets are unavailable; by
  default a pull request needs no approval and administrators may bypass the
  rules, so `release publish` can push the version bump from a checkout
- When a workflow reads `secrets.RELEASE_DEPLOY_KEY`: a writable deploy key
  with that secret, which may bypass the ruleset to push the version bump
- With options: who may open pull requests and issues, and how many pull
  requests each person without write access may keep open
- Optionally: description, homepage, topics, and the `/oc` model variables

What GitHub offers depends on the repository's visibility and its owner's
plan, so setup finds out from GitHub instead of asking. A setting GitHub does
not offer is shown as skipped with the reason, listed again under `Not applied`
at the end, and the rest is applied. On a private repository whose owner is on
GitHub Free, for example, `main` cannot be protected, so setup leaves out the
protection and the CI run that finds its required check; secret scanning on a
private repository needs GitHub Secret Protection. Setup never changes the
plan, billing or visibility.

| Option                                 | Default             |                                                                                |
| -------------------------------------- | ------------------- | ------------------------------------------------------------------------------ |
| `--required-check <name>`              | `Required checks`   | The job every pull request into `main` must pass                               |
| `--ci-workflow <file>`                 | `tests.yml`         | The workflow that runs it; setup runs it once to find it                       |
| `--required-approvals <n>`             | kept, else `0`      | Approving reviews a pull request into `main` needs, 0 to 6                     |
| `--code-owner-review <on\|off>`        | kept, else `off`    | Whether code owners must approve the files they own                            |
| `--admin-bypass <mode>`                | kept, else `always` | How far administrators get past the rules: `always`, `pull-request` or `never` |
| `--pull-requests <all\|collaborators>` | kept                | Who may open pull requests                                                     |
| `--issues <all\|collaborators\|off>`   | kept                | Who may open issues, or no issues                                              |
| `--max-open-pull-requests <n\|off>`    | kept                | Pull requests each person without write access may keep open, 1 to 1000        |
| `--repo <owner/name>`                  | the `gh` remote     | The repository to set up                                                       |
| `--defaults`                           |                     | Skip the optional questions                                                    |
| `--dry-run`                            |                     | Show the changes without applying them                                         |
| `--yes`                                |                     | Apply without asking                                                           |

The defaults suit a repository with one maintainer, since GitHub never lets
authors approve their own pull requests. A repository that several people
maintain can ask for reviews with `--required-approvals`, `--code-owner-review`
and `--admin-bypass`. Each one left out keeps what the `Protect main` ruleset
already has, changes made on GitHub included, so a later run does not undo
them; so do the pull request settings setup does not choose, such as
dismissing stale approvals or required team reviewers.

- With one or more required approvals, the last push must also be approved by
  someone other than whoever pushed it.
- With code owner review on and `* @you` in a `CODEOWNERS` file, every pull
  request needs your approval; your own pull requests then need another code
  owner, or a bypass. Setup says so when the repository has no `CODEOWNERS`.
- `always` lets administrators push to `main` and merge any pull request.
  `pull-request` lets them merge a pull request past the rules, which GitHub
  records, but never push directly. `never` holds them to the rules. With
  either of the last two, `release publish` and `release sync` from a checkout
  cannot push the version bump: publish from the release workflow, whose
  deploy key may still push. The bypass list holds only administrators and
  that deploy key; anyone else added to it on GitHub is removed.

Classic branch protection keeps the stricter of its current settings and the
options, and holds administrators to the rules for `pull-request` as for
`never`, since it has no bypass through pull requests.

`--pull-requests` and `--issues` choose who may open pull requests and issues,
and `--max-open-pull-requests` how many pull requests each person without write
access may keep open. Each one left out keeps what GitHub has, so a run does not
turn Issues back on.

- `collaborators` lets only collaborators open them: people with write access,
  and for issues on an organization's repository, also those with triage
  access. `--issues off` turns Issues off; GitHub keeps who may open them for
  when they are turned on again.
- Only public repositories have the cap, so elsewhere setup skips it. Whether
  drafts count, and who bypasses the cap, stay as set on GitHub. On an
  organization's repository, the cap setup sets is the repository's own, which
  overrides the organization's, and GitHub documents no way to return to it.
- Neither limit stops `/oc build` or Dependabot: their pull requests still
  open, and they do not count against the cap. With Issues off, `/oc` runs only
  on pull requests.

### `setup community`

Writes the files a contributor looks for, once, the way GitHub adds a license:
`CONTRIBUTING.md`, `SECURITY.md`, a pull request template, and issue forms for
bugs, features and questions. After that they are yours to edit; the command
never overwrites anything, and skips a file GitHub would already use for the
same purpose in the root, `.github/` or `docs/`.

The files carry what repo-kit can read from the repository:

- Setup and checks from `package.json`: the package manager, `engines.node`,
  and the `format:check`, `lint`, `typecheck`, `test` and `build` scripts
- The commit convention, when most recent commits follow Conventional Commits
- How each pull request label moves the version, when releases come from
  `release draft`
- A link to private vulnerability reporting, added when it is on, which
  `setup github` turns on for public repositories, and on each issue form a
  label the repository has
- Who may open pull requests and issues, which `setup github` can limit: the
  guide then tells an outside contributor what they can do instead, or leaves a
  TODO to name a contact when they can open neither; with Issues off, the issue
  forms and the pull request template's `Closes #` line are left out

What it cannot know, such as the supported versions in `SECURITY.md`, is left
as a `<!-- TODO: … -->` comment, and the command lists them after writing.
The issue forms turn off blank issues and link the README instead. Review the
files and commit them. Since the files are written once, run it after
`setup github`, so they match what it sets.

| Option           | Default |                                                                    |
| ---------------- | ------- | ------------------------------------------------------------------ |
| `--license <id>` |         | Also write a `LICENSE`, such as `mit`, with the year and the owner |
| `--dry-run`      |         | Show the files without writing them                                |
| `--yes`          |         | Write without asking                                               |

### `setup secrets`

Sets secrets through `gh secret set`, so their values never pass through
repo-kit. Without options it asks for the `/oc` provider keys
(`OPENCODE_API_KEY`, `OPENAI_API_KEY`, `ANTHROPIC_API_KEY`,
`OPENROUTER_API_KEY`); set only the ones you use. For another secret:

```sh
repo-kit setup secrets --scope repository --name API_TOKEN
repo-kit setup secrets --environment production --name DATABASE_URL
```

A missing environment is created; an existing one keeps its protection rules.

### `agents sync`

Installs shared subagents (`reviewer`, `reviewer-deep`, `verifier`) and
skills (`fork-layer-placement`, `sync-upstream`) into `.opencode/`, and makes
every agent in `.opencode/agents/` available to Claude Code, Codex CLI,
Gemini CLI, Grok Build and Copilot CLI in their own formats. `.claude/skills`
and `.agents/skills` link to `.opencode/skills/` unless the repository has its
own there. Run it from `prepare`:

```json
{ "scripts": { "prepare": "repo-kit agents sync" } }
```

npm runs `prepare` after `npm ci` or an `npm install` without package names,
and pnpm after `pnpm install`, but neither runs it when someone installs your
package from the registry. Avoid `postinstall`: the `package.json` you publish
carries it, so every install of your package from the registry runs it, or
holds it for approval with a warning as npm 11 does. If `prepare` already runs
something, run both, as in `"prepare": "husky && repo-kit agents sync"`.

Packing or publishing the package runs `prepare` too; outside a git
repository, such as in a Docker build without `.git`, the sync writes nothing.
npm also runs `prepare` when it installs with `--omit=dev`, which leaves out
repo-kit, so the install fails. If you install that way, use
`"prepare": "repo-kit agents sync || exit 0"`, which also lets the install go
on when the sync itself fails.

- Generated files carry a `generated by repo-kit` line and are read-only;
  the next sync replaces them. Only such files are ever replaced or removed.
- Your own agent or skill of the same name, one without that line, wins. To
  change a shared one, copy it and remove the line.
- Generated files are listed in the repository's `.git/info/exclude`, which
  is not committed, so nothing needs adding to `.gitignore`.
- The shared agents name no model, so each tool uses its own.

### `check commit-size`

A pre-commit check that fails when the staged changes exceed 500 reviewable
changed lines, so commits stay small enough to review. A moved or renamed file
counts only the lines that changed in it. Lockfiles, binary files and files
marked `linguist-generated` in `.gitattributes` do not count.
`--max <lines>` or `MAX_COMMIT_CHANGED_LINES` sets another limit.

```sh
# .husky/pre-commit
repo-kit check commit-size
```

### `labels sync`

Makes the repository's labels the ones `.github/labels.yml` declares: it
creates the missing ones, updates the changed ones and deletes the rest. A
label whose name only changes case is renamed, keeping its issues and pull
requests. `--dry-run` shows the changes, and `--repo <owner/name>` picks
another repository.

```yaml
- name: bug
  description: Something is not working
  color: D73A4A
```

`setup github` applies the same labels.

### `release draft`, `release publish`, `release sync`

Releases are GitHub Releases whose version lives in the root `package.json`.
Changes collect in one draft release until you publish it.

- `release draft [--target <sha>] [--dry-run]` writes the draft from the pull
  requests whose merge commit landed on `main` since the last release, so
  every layer of a stacked pull request counts. It works out the next version
  from their labels and leaves the version on `main` alone.
- `release publish [--dry-run]` sets the version on `main` to the draft's with
  a `chore(release): set the version to <version>` commit and publishes the
  draft on that commit, so the tag names a commit carrying its version. It
  refuses while `main` has commits the draft does not list yet.
- `release sync [--version <version> | --tag <tag>]` only sets the version on
  `main`, to the draft's, the given one or the one a release tag names, and
  never moves it back.

Both also take options that are off by default:

- `--version-file <path>` (repeatable) sets the top-level `version` of a
  `.json`, `.yml` or `.yaml` file in the same commit as `package.json`. The
  value is replaced in place, so the rest of the file keeps its formatting; a
  `version` key inside another object, or an indented `version:`, is left
  alone, and a YAML file changes in its first document only. Paths inside
  `.git` are refused. A file that is missing or has no top-level version fails the release
  before anything is pushed.
- `--build-command <command>` with `--artifact <path>` (repeatable; give both
  or neither) is for `release publish` only. After the version commit, it runs
  the command with `sh -c` in the temporary checkout of `main`, which has no
  installed dependencies, so the command installs them. The command runs
  without `GH_TOKEN`, `GITHUB_TOKEN` and `ACTIONS_*` variables, and with
  `GIT_SSH_COMMAND=false`, so a script that a dependency runs while installing
  cannot push or call GitHub as the job; the release deploy key file is still
  on the runner's disk during the build, so keep the build's dependencies
  trusted. It then commits the
  artifacts, files or directories that `main` ignores, in a
  `chore(release): build <version>` commit above the version commit. That
  commit is pushed as the release's tag and to no branch, so `main` keeps no
  build output while the tag carries it. A failing build or an artifact the
  build did not produce fails before anything is pushed. `release sync` refuses
  both options: a release published on the Releases page already has its tag,
  which cannot move, so build output needs `release publish`.

When `GITHUB_OUTPUT` is set, `release publish` writes the published tag to it
as `tag`.

The notes come from `.github/release-notes.json`. Without one, every pull
request goes under one section as a patch, tags are `v<version>`, and a
`skip-changelog` label leaves a pull request out. With one, each category
lists its labels and the increment it raises:

```json
{
  "name": "v{version}",
  "tagPrefix": "v",
  "exclude": ["skip-changelog"],
  "major": ["breaking"],
  "titleEscapes": "\\<*_&",
  "categories": [
    { "title": "Features", "labels": ["feature"], "increment": "minor" },
    { "title": "Fixes", "labels": ["bug"] },
    { "title": "Other Changes" }
  ]
}
```

A pull request goes under the first category with one of its labels, and the
category without labels takes the rest.

## Reusable workflows

Call them from workflows of your own, pinned to a release tag. Each one runs
repo-kit at the commit of that tag beside a checkout of your repository, uses
only GitHub-owned actions, and keeps per job only the permissions it needs of
those the calling job grants. The header of each file shows a complete
caller.

| Workflow              | Calls                            | Calling job grants                                                    |
| --------------------- | -------------------------------- | --------------------------------------------------------------------- |
| `opencode.yml`        | the `/oc` agents on comments     | `actions`, `contents`, `issues`, `pull-requests`: write               |
| `labels-sync.yml`     | `labels sync`                    | `contents: read`, `issues: write`                                     |
| `release-draft.yml`   | `release draft` after CI on main | `contents: write`, `pull-requests: read`                              |
| `release-publish.yml` | `release publish` / `sync`       | `contents: write`, and the `RELEASE_DEPLOY_KEY` secret passed by name |

```yaml
jobs:
  opencode:
    permissions:
      actions: write
      contents: write
      issues: write
      pull-requests: write
    uses: craftsamo/repo-kit/.github/workflows/opencode.yml@v1
    secrets:
      OPENCODE_API_KEY: ${{ secrets.OPENCODE_API_KEY }}
```

Secrets are passed by name, since `secrets: inherit` works only within an
organization or enterprise. `setup github` allows each workflow your
repository calls, as it reads them from your workflows.

`release-publish.yml` takes inputs for the options of `release publish`, all
empty or off by default:

| Input               | Meaning                                                                                |
| ------------------- | -------------------------------------------------------------------------------------- |
| `version-files`     | `--version-file` for each file, one per line or comma-separated                        |
| `build-command`     | `--build-command`; set it with `artifacts`                                             |
| `artifacts`         | `--artifact` for each path, one per line or comma-separated                            |
| `setup-pnpm`        | runs `corepack enable` so the build can use the pnpm your repository pins              |
| `node-version-file` | file in your repository naming the Node.js version the build runs on (24.x by default) |

Its `tag` output is the tag of the release published from the Actions tab, for
a job that publishes the package from it; its header shows one. A release
published on the Releases page runs `release sync` with `version-files`, skips
the build with a warning, and has no `tag` output.

### `/oc` agents

Comment `/oc <instruction>` (or `/opencode`) on an issue or pull request, or
`/oc plan|build|review|debug <instruction>` for a specific agent. Only owners,
members and collaborators can run them.

- `plan`, `review` and `debug` read the repository and answer; `review`
  comments on the pull request's lines.
- `build` edits a clone, commits and pushes to the pull request's branch or a
  new one with a pull request, then starts the `ci-workflow` input's workflow,
  `tests.yml` by default. It never pushes workflow files or to a fork.
- The agents follow the repository's `AGENTS.md` and `.opencode/skills`:
  `plan`, `review` and `debug` those of the default branch, `build` those of
  the branch it edits. A tree that configures an agent with the id of a CI
  agent stops the run, since it could widen the agent's permissions.
- Models: the `OPENCODE_MODEL` and `OPENCODE_MODEL_<AGENT>` repository
  variables, comma-separated `provider/model#variant` candidates tried in
  order; without them, repo-kit's free defaults. `setup github` offers to set
  them and `setup secrets` the provider keys.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md) to propose a change and
[RELEASING.md](RELEASING.md) for how releases are made. Report a vulnerability
privately, as [SECURITY.md](SECURITY.md) describes.

## License

[MIT](LICENSE)
