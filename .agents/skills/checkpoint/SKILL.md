---
name: checkpoint
description: >-
  Review the whole codebase as work progresses to keep it clean and lean: simplify, delete dead
  code, correct stale comments, align with the project's coding standards, and surface real bugs
  with evidence. Use frequently while building features or prototyping, before major commits, or
  when the user asks for a checkpoint, cleanup, or code health review.
---

# Checkpoint

A checkpoint is a periodic health check of the codebase, run while the code is still moving.
Prototyping leaves things behind fast: helpers nobody calls any more, comments describing how
something used to work, two half-versions of the same idea, a workaround that outlived its reason.
The goal is to clear those out while they're cheap to remove, so the code stays small enough to
hold in your head, and to catch real bugs before more is built on them.

A pre-PR final pass covers only the current branch's changes. A checkpoint covers the whole
project, unless the user names a narrower scope (a folder, a feature, "what we just built").

## Principles

- **Less code is the goal.** The best change usually deletes something. Prefer removing, merging
  and inlining over adding. Don't add abstractions, options, error handling for impossible cases,
  or features nobody asked for.
- **Behaviour stays the same unless it's a bug.** A cleanup never changes what the code does.
  Anything that would is a finding to report, not a cleanup to make quietly.
- **Accuracy over volume.** A short list of real, verified problems is worth far more than a long
  list padded with guesses. Unverified findings cost the user more time to disprove than they
  save, so every claim you report should survive the user checking it against the code.
- **Respect deliberate design.** The project's documentation (agent instructions, README, docs,
  docblocks) explains choices that can look odd out of context. Something documented as
  intentional is not a bug. If you think the design itself is wrong, raise it as a design
  question.
- **The project's standards are the bar.** Hold the code to the conventions the project documents.
  Where they're silent, don't impose your own taste.

## Step 1 — Load the standards

If they aren't already in context, read the project's agent instructions (`AGENTS.md` or
equivalent) and any docs they point to. Note the coding standards (naming, comments, structure,
formatting), the architecture, and the commands to format, build and test.

## Step 2 — Map the project

List the tracked files and their sizes (`git ls-files`), skipping lockfiles, generated output and
binary assets, and check `git status` for uncommitted work, which is in scope too. For a large
project, split the review into areas (by package or folder). If subagents are available, review
the areas in parallel. You stay responsible for verifying everything they report (Step 4).

## Step 3 — Read everything

Read every file in scope in full, and follow code paths across files: callers, watchers, event
handlers, workers, imports. Many apparent problems (an "unused" export, a "missing" reset, an
"unguarded" input) are handled somewhere else, and only tracing shows it. Look for:

- **Dead code**: unused functions, exports, parameters, fields, types, constants, files and
  dependencies; commented-out code; leftover debug logging; unreachable branches. An export used
  only within its own file isn't dead: at most the `export` can go.
- **Simplification**: duplicated logic that should be one function; wrappers that add nothing;
  needless nesting, indirection or state; files or functions that would read better split along a
  natural seam; code that could use an existing helper or the standard library.
- **Comments and docs**: check every comment against the code beside it. A stale comment (old
  behaviour, names that no longer exist, wrong defaults) is a bug in the documentation. The same
  goes for the project's own docs where the code has moved on.
- **Standards**: anything that breaks the project's documented conventions.
- **Bugs**: logic errors, unhandled edge cases, state that goes stale or leaks, races, resource
  leaks, numeric problems. For each, work out the concrete scenario that triggers it.
- **Performance**: only where it matters (hot paths, large inputs, memory blowups). Estimate the
  real size of the win rather than the best case.

## Step 4 — Verify every finding

Before acting on or reporting anything, check it again against the code. Is it reachable? Does
something elsewhere already handle it? Is it documented as intentional? What exactly happens, with
what input? Where it's cheap, prove it: grep for usages, run a small script, run the build. Drop
anything that doesn't hold up, downgrade anything real but unlikely, and mark anything you couldn't
confirm as unverified rather than stating it as fact.

## Step 5 — Make the safe cleanups

Apply the changes that are clearly improvements and don't change behaviour: deleting dead code,
fixing stale comments and docs, simplifying, and fixing standards breaches. Keep each edit minimal
and in the project's style. Leave everything unstaged for the user to review, and never commit.

Report rather than apply: bug fixes, behaviour changes, performance work, and larger refactors
(splitting files, moving logic between modules, changing interfaces). These need the user's
decision, and often an issue of their own.

Then run the project's format, build and test commands, and fix anything the cleanups broke.

## Step 6 — Report

Open with one line on the codebase's overall health, then:

1. **Cleanups made**: grouped by file, one line each.
2. **Findings for the user to decide on**: ranked by impact, most important first. For each: what's
   wrong, where (`file:line`), the scenario or evidence, a realistic severity, and the suggested
   fix, with a rough effort where it helps the user choose.
3. **Considered and left alone**: things that looked wrong but aren't, and why, so they aren't
   raised again next time.

If there are many findings, suggest how they could group into issues or PRs. Then stop: don't
start on the reported findings until the user picks which ones to do.
