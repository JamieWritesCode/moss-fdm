---
name: pr
description: >-
  Create a pull request from the current feature branch to main using the GitHub CLI, following
  conventional commit PR titles (type(#issue): past-tense description) and wip(#issue) branch
  commits. Use when work on a feature branch is finished and ready for a PR.
---

# Pull Request

Create a pull request from the current feature branch to `main`.

**Always run the `final-pass` skill before opening the PR** — commit any resulting cleanup first
using `wip(#N): description`, then proceed.

**Attribution & commit message rules (hard rules):**

- All commits on a feature branch use `wip(#N): description` — the real type (`feat`, `fix`, etc.)
  is assigned at squash-merge via the PR title.
- **No agent attribution anywhere**: never add `Co-Authored-By` trailers (Claude, Gemini, or any
  agent) and never tag commits, PR descriptions, comments, or any public output as agent- or
  AI-generated. All code and public artifacts are attributed solely to the supervising human.

## Step 1 — Gather context

Run these in parallel:

```bash
git branch --show-current
git log main..HEAD --oneline
git diff main...HEAD --stat
git status --short
```

Ensure the working tree is clean (all changes committed with `wip(#N): ...`) and you are not on
`main`.

## Step 2 — Derive the PR title

Extract the issue number `<N>` from the branch name (usually the branch name itself, e.g. `12`, or
its leading integer).

Choose the conventional commit type from the commits and diff:

| Type       | When to use                                        |
| ---------- | -------------------------------------------------- |
| `feat`     | New capability visible to users or API callers     |
| `fix`      | Bug or regression correction                       |
| `refactor` | Internal restructure with no behaviour change      |
| `chore`    | Tooling, config, dependencies, CI — no product fix |
| `docs`     | Documentation only                                 |
| `test`     | Tests only                                         |
| `perf`     | Performance improvement                            |

Write the description: 3–6 words, past tense, lowercase, no trailing period, describing the
code-level change for someone reading `git log` (e.g. `added csv export`,
`persisted user settings locally`).

Assemble: `type(#N): description`

Examples:

- `feat(#3): added password reset flow`
- `fix(#7): prevented duplicate form submissions`
- `chore(#5): configured hosting deploy workflow`

## Step 3 — Push the branch

Push the branch to `origin` if it has no upstream or has unpushed commits:

```bash
git push -u origin HEAD
```

## Step 4 — Write the PR body

By default, write one to three short paragraphs of plain prose covering:

- What changed conceptually (skip line-by-line implementation details — those are in the diff).
- Why it was needed (what was missing, broken, or asked for in the issue).
- How it closes the issue (connecting the change back to the user outcome).

Let the content set the shape. When a PR carries several separate changes (a batch of bug fixes, a
set of unrelated cleanups), a sentence of context followed by a plain bullet list, one change per
line, is clearer than a dense paragraph; keep the why and the link back to the issue in prose
around it. Add paragraph breaks wherever they help. Headers (including literal `What` / `Why` /
`How` labels), tables, bold text and nested lists need a much stronger reason: keep them for PRs
long enough that a reader has to find their way around.

Write naturally for a teammate reading the PR; if one paragraph says it cleanly, use one. Include
`Closes #<N>` at the end if the branch wasn't auto-linked via `gh issue develop`.

## Step 5 — Create the PR

```bash
gh pr create \
  --base main \
  --title "<title from step 2>" \
  --body "$(cat <<'EOF'
<body from step 4>
EOF
)"
```

Return the PR URL to the user.
