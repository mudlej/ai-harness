---
description: Find and read a handoff doc to resume a prior conversation
argument-hint: <partial filename or title, e.g. "analytics-frontend">
---

You are resuming a previous session. Load the matching handoff from `/Users/user/Obsidian/Claude Handoffs/`.

**Search target:** $ARGUMENTS

Steps:
1. Run `ls -1t "/Users/user/Obsidian/Claude Handoffs/"` via Bash to see what is available. The path contains a space, so it must be quoted in every shell command. If the directory does not exist, tell the user there are no handoffs yet and stop.
2. Find the file whose name best matches the search target (case-insensitive substring on filename).
   - If the search target is empty, list all available handoffs and ask which one to load.
   - If multiple match, list the matches and ask which one.
   - If none match, say so and list what is available.
3. Read the matched handoff file in full with the Read tool.
4. Give a short acknowledgement (3 to 4 sentences) covering: the goal, current state, and the top of the next-steps list. Do not start work yet.
5. Wait for the user to confirm the framing or redirect.
