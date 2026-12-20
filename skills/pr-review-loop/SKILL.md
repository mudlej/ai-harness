---
name: pr-review-loop
description: Review bot loop on a pull or merge request: wait for the bots, fix real findings, push, reply, repeat until quiet. Use when asked for "the usual PR loop" or to handle bot review comments.
---

# PR review loop

A plain loop that fixes issues. Asking for it is the go-ahead to commit, push and reply in every round without asking again.

1. **Wait** until every review bot on the PR, such as CodeRabbit and Greptile, has reviewed the latest pushed commit. Poll in the background every 3 minutes, with a timeout.
2. **Fetch** every bot finding not answered yet: inline threads, and items inside review bodies, including the "outside diff range", nitpick and architecture sections.
3. **Judge** each finding against the code yourself: read the code, write a failing test or run the scenario. Each finding is one of these:
   - **Real:** a bug or an improvement worth making in this PR.
   - **Not a bug:** the code is right.
   - **Out of scope:** outside this PR, too big to change without me, or it would change the product or what users see.
4. **Fix** the real ones and run the tests that cover the change.
5. **Commit and push.**
6. **Reply** to each finding:
   - In its own thread. A finding with no thread gets a normal PR comment. On GitLab, use `glab mr note create <mr> --reply <discussion-id> -m "<text>"`.
   - "Review Loop: Fixed in <sha>. <what changed>", "Review Loop: Not a bug. <why>" or "Review Loop: Out of scope. <why>".
   - One short sentence after the prefix, facts only, with no thanks, apologies or other sentiment.
   - A thread with no finding gets no reply. Post no summary comment, and leave threads unresolved.
7. Go back to step 1.

**Done when** every bot has reviewed the latest commit and 30 minutes pass with no new finding. Then, in chat, report the findings, verdicts and commits, list the out-of-scope ones for me to decide, and stop.

Never merge, close, rebase or force push, and never edit the PR description.
