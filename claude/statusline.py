#!/usr/bin/env python3
"""Claude Code status line.

Reads the session JSON Claude Code sends on stdin and prints two rows:
  1. model with effort, directory, git branch, open PR with its review state
  2. context tokens, 5-hour limit bar with its reset time, weekly limit bar, prompt cache, lines changed
Rate limits come from the `rate_limits` field, which Claude Code only sends for
subscription accounts after the first API response, so every field is optional.
"""

import json
import os
import subprocess
import sys
import time

SEPARATOR = "  |  "


def git_branch(directory):
    def run(*arguments):
        result = subprocess.run(
            ["git", "--no-optional-locks", *arguments],
            cwd=directory, capture_output=True, text=True, timeout=2,
        )
        return result.stdout.strip() if result.returncode == 0 else ""

    try:
        branch = run("symbolic-ref", "--short", "HEAD") or run("rev-parse", "--short", "HEAD") or "no repo"
        dirty = " *" if run("status", "--porcelain") else ""
        return f"{branch}{dirty}"
    except (OSError, subprocess.TimeoutExpired):
        return "no repo"


def short_duration(seconds):
    seconds = max(0, int(seconds))
    hours, minutes = seconds // 3600, (seconds % 3600) // 60
    return f"{hours}h{minutes}m" if hours else f"{minutes}m"


def context_display(session):
    context = session.get("context_window") or {}
    percent = context.get("used_percentage")
    window_size = context.get("context_window_size")
    if percent is None or not window_size:
        return "--"
    total_thousands = window_size // 1000
    return f"{round(percent * total_thousands / 100)}k/{total_thousands}k"


def usage_bar(percent, width=8):
    filled = min(width, max(0, round(percent * width / 100)))
    return f"{'█' * filled}{'░' * (width - filled)} {round(percent)}%"


def five_hour_segment(rate_limits):
    window = rate_limits.get("five_hour") or {}
    percent = window.get("used_percentage")
    if percent is None:
        return None
    segment = f"5h {usage_bar(percent)}"
    resets_at = window.get("resets_at")
    if resets_at:
        clock = time.strftime("%-I:%M%p", time.localtime(resets_at)).lower()
        segment += f" ({clock} | {short_duration(resets_at - time.time())})"
    return segment


def model_display(session):
    model = (session.get("model") or {}).get("display_name", "unknown")
    effort = (session.get("effort") or {}).get("level")
    return f"{model} ({effort})" if effort else model


def pull_request_segment(session):
    pull_request = session.get("pr") or {}
    number = pull_request.get("number")
    if not number:
        return None
    review_state = (pull_request.get("review_state") or "").replace("_", " ")
    return f"PR #{number} {review_state}".rstrip()


def cache_segment(session):
    cache = session.get("prompt_cache") or {}
    if not cache.get("caching_observed"):
        return None
    expires_at = cache.get("expires_at")
    if cache.get("warm") and expires_at:
        seconds_left = expires_at - time.time()
        return f"cache warm {'<1m' if seconds_left < 60 else short_duration(seconds_left)}"
    return "cache cold"


def lines_changed_segment(session):
    cost = session.get("cost") or {}
    added, removed = cost.get("total_lines_added") or 0, cost.get("total_lines_removed") or 0
    return f"+{added} -{removed}" if added or removed else None


def weekly_segment(rate_limits):
    percent = (rate_limits.get("seven_day") or {}).get("used_percentage")
    return None if percent is None else f"week {usage_bar(percent)}"


def main():
    try:
        session = json.load(sys.stdin)
    except json.JSONDecodeError:
        session = {}

    directory = session.get("cwd") or os.getcwd()
    cwd_display = "/".join(directory.rstrip("/").split("/")[-2:])
    first_row = [
        model_display(session),
        cwd_display,
        f"git: {git_branch(directory)}",
        pull_request_segment(session),
    ]

    rate_limits = session.get("rate_limits") or {}
    if rate_limits:  # saved so agents/scripts can read the current usage (weekly cap checks)
        try:
            with open(os.path.expanduser("~/.claude/state/rate_limits.json"), "w") as f:
                json.dump(rate_limits, f)
        except OSError:
            pass
    second_row = [
        context_display(session),
        five_hour_segment(rate_limits),
        weekly_segment(rate_limits),
        cache_segment(session),
        lines_changed_segment(session),
    ]

    rows = [[segment for segment in row if segment] for row in (first_row, second_row)]
    for row in aligned_rows(rows):
        print(row)


def aligned_rows(rows):
    """Pads every cell except a row's last so the separators sit in the same columns on each row."""
    column_count = max(len(row) for row in rows)
    column_widths = [
        max((len(row[index]) for row in rows if index < len(row) - 1), default=0)
        for index in range(column_count)
    ]
    return [
        SEPARATOR.join(
            cell if index == len(row) - 1 else cell.ljust(column_widths[index])
            for index, cell in enumerate(row)
        )
        for row in rows
    ]


if __name__ == "__main__":
    main()
