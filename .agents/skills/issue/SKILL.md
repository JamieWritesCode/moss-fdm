---
name: issue
description: >-
  Open a GitHub issue to capture a plan or problem as a user story and create a linked branch off
  main before making any changes. Use after planning a feature, fix, or refactor and before editing
  files, or when the user asks to create an issue or start work on a task.
---

# Issue

Open a GitHub issue that captures the plan or problem as a user story, then create and check out a
GitHub-linked branch before making any edits.

## Step 1 — Derive the issue title

Answer three questions in natural language: **Who** benefits? **What** can they now do? **Why**
does it matter to them?

`ACTOR can ACTION because REASON` is a loose guide, not a rigid template. Write whatever phrasing
captures the finished state most naturally and concisely — the fewest words that still convey who,
what, and why.

Rules:

- Describe the **finished capability**, not the implementation (e.g. "export reports as PDF" not
  "add a PDF library to export.ts"; "retry failed uploads automatically" not "wrap upload() in a
  retry loop").
- The **reason** must be the user or developer value, not the technical mechanism.
- One sentence, no trailing period, as few words as possible.

Examples:

- `User can reset their password from the sign-in page`
- `User keeps their settings across reloads without re-entering them`
- `Developer can run the test suite without a local database`

## Step 2 — Write the issue body

Describe the issue: what's wrong or wanted, and what will be done about it. Match the tense to the
content. A feature or refactor is a plan, so it reads in future tense and ends at the finished
state. A bug starts with what happens today (what the user does, what goes wrong), in present
tense, then says how it will be fixed.

By default, aim for one or two short paragraphs of plain prose:

1. The problem or goal: what's wrong, missing or wanted, and who it affects.
2. The approach: which modules, services or components change and why, and how that delivers the
   title.

Let the content set the shape. When an issue covers several separate items (a batch of bugs, a set
of unrelated fixes), a sentence of context followed by a plain bullet list, one item per line, is
clearer than a dense paragraph. Add paragraph breaks wherever they help. Headers, tables, bold text
and nested lists need a much stronger reason: keep them for issues long enough that a reader has to
find their way around.

Use inline backticks for file paths, namespaces and identifiers. Write for someone reading this
cold in six months. Never mention an agent or AI, or add any generated-by footer or attribution.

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

(Substitute the repository's default branch for `main` if it differs.)

**Important:** Always run this before editing files. `gh issue develop` is the only CLI way to link
a branch to an issue on GitHub — it cannot link an existing branch retroactively. Never use
`git checkout -b` or `git switch -c` to create an issue branch.

Return the issue URL to the user.
