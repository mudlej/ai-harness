# ai-harness: the command front door. Run `just` to list recipes.

set shell := ["bash", "-euo", "pipefail", "-c"]

default:
    @just --list --unsorted

# Show what installing would change, without changing anything (all tools, or the ones named)
plan *tools:
    python3 tool/install.py --dry-run {{tools}}

# Install into this home (all tools, or the ones named); replaced files are backed up first
install *tools:
    python3 tool/install.py {{tools}}

# Check every JSON file parses, every script compiles and every manifest points at real files
check:
    python3 tool/install.py --check
