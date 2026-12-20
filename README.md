# ai-harness

One place for the instructions, skills and settings I give coding agents (Claude Code, Codex, Pi, OMP, opencode, Goose), so any machine or sandbox can fetch the same setup.

This repo is public. It holds rules and config only, never credentials, sessions, history or anything personal.

## Use

```sh
just plan            # show what would change
just install         # install every tool
just install claude  # install one tool
just check           # check the repo's own files
```

Installing never deletes anything. Every file it replaces or removes is moved to `~/.local/share/ai-harness/backups/<time>/<tool>/` first.

## Layout

Each top-level folder with an `install.json` is one tool. `archived/` holds old pieces kept for reference.

## install.json

```json
{
  "target": "~/.claude",
  "link": ["statusline.py"],
  "merge": {
    "settings.json": {
      "replace": ["permissions"],
      "unset": ["someOldKey"],
      "prune": [{ "path": "hooks.Stop", "contains": "some-command" }]
    }
  },
  "remove": ["some-old-file", { "path": "some-file.json", "only_if_contains": "some-text" }]
}
```

- `target`: the folder the tool reads its config from.
- `link`: files symlinked from the repo into `target`, so later repo edits apply at once.
- `merge`: JSON, JSONC, TOML or YAML files merged into the copy in `target`. Repo values win, and everything else in the file stays, such as hooks other tools add and settings the CLI writes itself.
  - `replace`: key paths whose whole value comes from the repo, so old entries do not linger.
  - `unset`: key paths removed from the target.
  - `prune`: list items under `path` whose JSON contains the text are removed.
  - `choose`: options tried in order at install time. The first whose `if_command` output contains `contains`, or that has no `if_command`, is merged too. Used for settings that depend on the machine, such as which logins exist.
- `fetch`: copies folders from other git repos into `target`, each source pinned to a commit, so every machine gets the same files. `copy` maps the name in `target` to the path in that repo.
- `mirror`: folders that get a link to every item `link` and `fetch` put in `target`, for tools that do not read `target` themselves. Broken links there that point into `target` are moved away.
- Items `link` and `fetch` installed before but no longer listed are moved to the backup folder on the next install.
- `remove`: paths in `target` (globs allowed) moved to the backup folder. `only_if_contains` touches a file only when it holds that text.
