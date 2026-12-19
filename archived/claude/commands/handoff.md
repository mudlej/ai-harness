---
description: Write a handoff doc to preserve conversation context before compaction
argument-hint: <short title, e.g. "analytics frontend handoff">
---

You are writing a handoff document so the next session (after `/clear` or auto-compaction) can pick up this conversation at full fidelity. Compaction summaries lose specifics. Your job is to capture them.

**Title:** $ARGUMENTS
**Working directory:** !`pwd`
**Today:** !`date +%Y-%m-%d`

Steps:
1. The project name is the basename of the working directory above.
2. If the working directory is a git repo, run `git branch --show-current` via Bash to capture the current branch. Skip if not a git repo.
3. Ensure the storage directory exists by running `mkdir -p "/Users/user/Obsidian/Claude Handoffs"` via Bash. The path contains a space, so it must be quoted in every shell command.
4. Derive a kebab-case slug from the title.
5. Write the handoff to `/Users/user/Obsidian/Claude Handoffs/<project>-<slug>-<YYYY-MM-DD>.md`.
6. After writing, tell the user the absolute path so they can `/clear` and reference it in the next session via `/resume-handoff`.

Use the structure below. Skip sections that are not relevant rather than padding them. Be thorough about specifics (file:line, enum values, exact wording the user uses) and ruthless about cutting filler. A 200-line handoff with anchors beats a 600-line summary.

# <Title>
**Project:** <project>  **Branch:** <branch>  **Date:** <date>

## Goal
What we're trying to accomplish and why. One short paragraph.

## Decisions Made
For each decision: what was decided AND the reason. Include what was rejected and why. This is the part compaction summaries crush, so be explicit.

## Vocabulary
Domain terms the user uses, especially renames or mappings between UI and backend. Quote the user's preferred wording verbatim so the next agent uses the same words.

## Concrete Anchors
File paths with line numbers, proto/table/enum names, SQL fragments, exact identifiers. Things that must NOT be paraphrased. Prefer over-citing to under-citing here.

## State
- **Done:** completed items
- **In progress:** what is actively being worked
- **Blocked on:** what we are waiting for

## Open Questions
Unresolved threads the next agent should pick up. Phrase as questions, not vague notes.

## Don't-Redo List
Approaches or paths already ruled out and why, so the next agent does not reinvestigate them.

## Next Steps
Concrete next actions when work resumes. Numbered.
