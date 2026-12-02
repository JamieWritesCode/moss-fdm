---
name: issue
description: >-
  Open a GitHub issue to capture a plan as a user story and create a linked branch off main before
  making any changes. Use after planning a feature, fix, or refactor and before editing files, or
  when the user asks to create an issue or start work on a task.
---

# Issue

Open a GitHub issue that captures the current plan as a user story, then create and check out a
GitHub-linked branch before making any edits.

## Step 1 — Derive the issue title

Answer three questions in natural language: **Who** benefits? **What** can they now do? **Why**
does it matter to them?

`ACTOR can ACTION because REASON` is a loose guide, not a rigid template. Write whatever phrasing
captures the finished state most naturally and concisely — the fewest words that still convey who,
what, and why.

Rules:

- Describe the **finished capability**, not the implementation (e.g. "export compressed 3MF files"
  not "wire fflate into file.ts"; "rescue floating islands automatically" not "loop Slice.measure
  in support.ts").
- The **reason** must be the user or developer value, not the technical mechanism.
- One sentence, no trailing period, as few words as possible.

Examples:

- `User can tune support tip gaps in the sidebar to test print removal`
- `User keeps their printer profile across reloads without re-entering it`
- `Developer can run headless engine checks without opening the browser`

## Step 2 — Write the issue body

Write 1–2 paragraphs of natural prose in future tense (the issue describes intent before
implementation):

1. What will be built or changed — which modules, services, or components, and why those choices
   were made.
2. How those changes deliver the finished state in the title — connecting the technical work to the
   user outcome.

Use inline backticks for file paths, namespaces, and identifiers. Avoid headers and bullet lists
unless a list is genuinely clearer than prose. Write for someone reading this cold in six months.
Never mention an agent or AI, or add any generated-by footer or attribution.

## Step 3 — Create the issue

```bash
gh issue create \
  --title "<title from step 1>" \
  --body "$(cat <<'EOF'
<body from step 2>
EOF
)"
```

Capture the issue number `<N>` from the returned URL.

## Step 4 — Create and check out the linked branch

Unless the user explicitly says to skip branching, create and check out the branch linked to the
issue in one command:

```bash
gh issue develop <N> --name <N> --base main --checkout
```

**Important:** Always run this before editing files. `gh issue develop` is the only CLI way to link
a branch to an issue on GitHub — it cannot link an existing branch retroactively. Never use
`git checkout -b` or `git switch -c` to create an issue branch.

Return the issue URL to the user.
