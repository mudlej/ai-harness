#!/usr/bin/env python3
"""Install the harness into this home. See README.md for the install.json format."""

import argparse
import difflib
import io
import json
import os
import re
import shutil
import subprocess
import tarfile
import tempfile
import sys
import time
import tomllib
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent
DATA = Path(os.environ.get("XDG_DATA_HOME") or Path.home() / ".local" / "share")
BACKUP_ROOT = DATA / "ai-harness" / "backups" / time.strftime("%Y%m%d-%H%M%S")
STATE_ROOT = DATA / "ai-harness" / "state"
CACHE = Path(os.environ.get("XDG_CACHE_HOME") or Path.home() / ".cache") / "ai-harness" / "sources"


def tools():
    return sorted(p.parent.name for p in REPO.glob("*/install.json") if p.parent.name != "archived")


def load_json(path):
    with open(path) as f:
        return json.load(f)


def load_config(path):
    if Path(path).suffix == ".toml":
        with open(path, "rb") as f:
            return tomllib.load(f)
    if Path(path).suffix == ".jsonc":
        return json.loads(strip_jsonc(Path(path).read_text()))
    if Path(path).suffix in (".yml", ".yaml"):
        return yaml_module().safe_load(Path(path).read_text()) or {}
    return load_json(path)


def yaml_module():
    try:
        import yaml
    except ImportError:
        sys.exit("YAML files need PyYAML: install python3-yaml or run pip install pyyaml")
    return yaml


def strip_jsonc(text):
    out = []
    index = 0
    in_string = False
    while index < len(text):
        char = text[index]
        if in_string:
            out.append(char)
            if char == "\\":
                out.append(text[index + 1])
                index += 1
            elif char == '"':
                in_string = False
        elif char == '"':
            in_string = True
            out.append(char)
        elif text.startswith("//", index):
            index = text.find("\n", index)
            if index == -1:
                break
            continue
        elif text.startswith("/*", index):
            index = text.index("*/", index) + 2
            continue
        else:
            out.append(char)
        index += 1
    return re.sub(r",(\s*[}\]])", r"\1", "".join(out))


def command_output_contains(command, needle):
    try:
        result = subprocess.run(command, capture_output=True, text=True, timeout=60, stdin=subprocess.DEVNULL)
    except (OSError, subprocess.TimeoutExpired):
        return False
    return result.returncode == 0 and needle in result.stdout + result.stderr


def dump_config(path, document):
    if Path(path).suffix == ".toml":
        text = dump_toml(document)
        if tomllib.loads(text) != document:
            raise ValueError(f"writing {path} as TOML would change its meaning")
        return text
    if Path(path).suffix in (".yml", ".yaml"):
        yaml = yaml_module()
        text = yaml.safe_dump(document, sort_keys=False, allow_unicode=True, default_flow_style=False)
        if yaml.safe_load(text) != document:
            raise ValueError(f"writing {path} as YAML would change its meaning")
        return text
    return json.dumps(document, indent=2, ensure_ascii=False) + "\n"


BARE_KEY = re.compile(r"^[A-Za-z0-9_-]+$")


def toml_key(key):
    return key if BARE_KEY.match(key) else json.dumps(key, ensure_ascii=False)


def toml_value(value):
    if isinstance(value, bool):
        return "true" if value else "false"
    if isinstance(value, (int, float)):
        return repr(value)
    if isinstance(value, str):
        return json.dumps(value, ensure_ascii=False)
    if isinstance(value, list) and not any(isinstance(item, dict) for item in value):
        return "[" + ", ".join(toml_value(item) for item in value) + "]"
    raise ValueError(f"cannot write {type(value).__name__} as TOML")


def dump_toml(document):
    lines = []

    def table(node, path):
        scalars = {key: value for key, value in node.items() if not isinstance(value, dict)}
        if path and (scalars or not any(isinstance(value, dict) for value in node.values())):
            lines.extend(["", "[" + ".".join(map(toml_key, path)) + "]"])
        lines.extend(f"{toml_key(key)} = {toml_value(value)}" for key, value in scalars.items())
        for key, value in node.items():
            if isinstance(value, dict):
                table(value, path + [key])

    table(document, [])
    return "\n".join(lines).lstrip("\n") + "\n"


class Installer:
    def __init__(self, tool, dry_run):
        self.tool = tool
        self.dry_run = dry_run
        self.source = REPO / tool
        self.manifest = load_json(self.source / "install.json")
        self.target = Path(os.path.expanduser(self.manifest["target"]))
        self.changes = 0

    def say(self, message):
        self.changes += 1
        print(f"  {'would ' if self.dry_run else ''}{message}")

    def backup_path(self, path):
        relative = path.relative_to(self.target) if path.is_relative_to(self.target) else Path(*path.parts[1:])
        return BACKUP_ROOT / self.tool / relative

    def backup(self, path):
        destination = self.backup_path(path)
        if self.dry_run:
            return destination
        destination.parent.mkdir(parents=True, exist_ok=True)
        shutil.move(str(path), str(destination))
        return destination

    def run(self):
        print(f"{self.tool} -> {self.target}")
        for entry in self.manifest.get("link", []):
            self.link(entry)
        for name, rules in self.manifest.get("merge", {}).items():
            self.merge(name, rules)
        for source in self.manifest.get("fetch", []):
            self.fetch(source)
        self.retire_unmanaged()
        for folder in self.manifest.get("mirror", []):
            self.mirror(Path(os.path.expanduser(folder)))
        for entry in self.manifest.get("remove", []):
            self.remove(entry)
        if not self.changes:
            print("  up to date")

    def link(self, entry):
        name, path = link_parts(entry)
        source = self.source / name
        destination = self.target / path
        if destination.is_symlink() and destination.resolve() == source.resolve():
            return
        if destination.exists() or destination.is_symlink():
            self.say(f"back up {destination} to {self.backup(destination)}")
        self.say(f"link {destination} -> {source}")
        if not self.dry_run:
            destination.parent.mkdir(parents=True, exist_ok=True)
            destination.symlink_to(source)

    def managed_names(self):
        names = [link_parts(entry)[1] for entry in self.manifest.get("link", [])]
        for source in self.manifest.get("fetch", []):
            names.extend(source["copy"])
        return names

    def fetch(self, source):
        checkout = CACHE / re.sub(r"[^A-Za-z0-9._-]+", "-", source["repo"].split("://")[-1]).strip("-")
        commit = source["commit"]
        if not (checkout / ".git").exists():
            checkout.parent.mkdir(parents=True, exist_ok=True)
            git(["clone", "--quiet", "--filter=blob:none", "--no-checkout", source["repo"], str(checkout)])
        if subprocess.run(["git", "-C", str(checkout), "cat-file", "-e", f"{commit}^{{commit}}"], capture_output=True).returncode:
            git(["-C", str(checkout), "fetch", "--quiet", "origin", commit])
        for name, path in source["copy"].items():
            with tempfile.TemporaryDirectory() as temporary:
                archive = subprocess.run(["git", "-C", str(checkout), "archive", "--format=tar", commit, path], capture_output=True, check=True).stdout
                with tarfile.open(fileobj=io.BytesIO(archive)) as tar:
                    try:
                        tar.extractall(temporary, filter="data")
                    except TypeError:
                        tar.extractall(temporary)
                fresh = Path(temporary) / path
                destination = self.target / name
                if destination.is_dir() and not destination.is_symlink() and same_tree(fresh, destination):
                    continue
                if destination.exists() or destination.is_symlink():
                    self.say(f"back up {destination} to {self.backup(destination)}")
                self.say(f"copy {name} from {source['repo']} at {commit[:7]}")
                if not self.dry_run:
                    destination.parent.mkdir(parents=True, exist_ok=True)
                    shutil.copytree(fresh, destination)

    def retire_unmanaged(self):
        state = STATE_ROOT / f"{self.tool}.json"
        current = self.managed_names()
        previous = load_json(state)["managed"] if state.exists() else []
        for name in previous:
            path = self.target / name
            if name not in current and (path.exists() or path.is_symlink()):
                self.say(f"move {path} to {self.backup(path)}, it is no longer in the repo")
        if not self.dry_run and current != previous:
            state.parent.mkdir(parents=True, exist_ok=True)
            state.write_text(json.dumps({"managed": current}, indent=2) + "\n")

    def mirror(self, folder):
        for name in self.managed_names():
            link = folder / name
            pointer = os.path.relpath(self.target / name, folder)
            if link.is_symlink() and os.readlink(link) == pointer:
                continue
            if link.exists() or link.is_symlink():
                self.say(f"back up {link} to {self.backup(link)}")
            self.say(f"link {link} -> {pointer}")
            if not self.dry_run:
                folder.mkdir(parents=True, exist_ok=True)
                link.symlink_to(pointer)
        if folder.is_dir():
            for link in sorted(folder.iterdir()):
                if link.is_symlink() and not link.exists() and (folder / os.readlink(link)).resolve().is_relative_to(self.target.resolve()):
                    self.say(f"move broken link {link} to {self.backup(link)}")

    def merge(self, name, rules):
        destination = self.target / name
        current = load_config(destination) if destination.exists() else {}
        merged = json.loads(json.dumps(current))
        replace = set(rules.get("replace", []))
        deep_merge(merged, load_config(self.source / name), replace, "")
        for option in rules.get("choose", []):
            condition = option.get("if_command")
            if condition is None or command_output_contains(condition, option.get("contains", "")):
                print(f"  chose: {option.get('label', 'default')}")
                deep_merge(merged, option["merge"], replace, "")
                break
        for key_path in rules.get("unset", []):
            unset(merged, key_path)
        for rule in rules.get("prune", []):
            prune(merged, rule["path"], rule["contains"])
        if merged == current:
            return
        before = json.dumps(current, indent=2).splitlines()
        after = json.dumps(merged, indent=2).splitlines()
        self.say(f"merge into {destination}:")
        for line in difflib.unified_diff(before, after, lineterm="", n=1):
            if not line.startswith(("---", "+++")):
                print(f"      {line}")
        if self.dry_run:
            return
        text = dump_config(destination, merged)
        if destination.exists():
            shutil.copy2(destination, self.backup_copy_path(destination))
        destination.parent.mkdir(parents=True, exist_ok=True)
        temporary = destination.with_name(destination.name + ".ai-harness-tmp")
        temporary.write_text(text)
        if destination.exists():
            shutil.copymode(destination, temporary)
        temporary.replace(destination)

    def backup_copy_path(self, path):
        destination = self.backup_path(path)
        destination.parent.mkdir(parents=True, exist_ok=True)
        return destination

    def remove(self, entry):
        if isinstance(entry, str):
            entry = {"path": entry}
        for path in sorted(self.target.glob(entry["path"])):
            if path.is_symlink() or not path.exists():
                continue
            needle = entry.get("only_if_contains")
            if needle and (path.is_dir() or needle not in path.read_text(errors="replace")):
                continue
            self.say(f"move {path} to {self.backup(path)}")


def link_parts(entry):
    if isinstance(entry, str):
        return entry, entry
    return entry["source"], entry["path"]


def git(arguments):
    subprocess.run(["git", *arguments], check=True)


def same_tree(left, right):
    def files(root):
        return {str(path.relative_to(root)): path.read_bytes() for path in root.rglob("*") if path.is_file()}
    return files(left) == files(right)


def deep_merge(target, source, replace, prefix):
    for key, value in source.items():
        key_path = f"{prefix}{key}"
        if isinstance(value, dict) and isinstance(target.get(key), dict) and key_path not in replace:
            deep_merge(target[key], value, replace, key_path + ".")
        else:
            target[key] = value


def walk(document, key_path):
    *parents, last = key_path.split(".")
    node = document
    chain = []
    for key in parents:
        if not isinstance(node, dict) or key not in node:
            return None, None, []
        chain.append((node, key))
        node = node[key]
    return node, last, chain


def drop_empty(chain):
    for node, key in reversed(chain):
        if node[key] in ({}, []):
            del node[key]


def unset(document, key_path):
    node, last, chain = walk(document, key_path)
    if isinstance(node, dict) and last in node:
        del node[last]
        drop_empty(chain)


def prune(document, key_path, needle):
    node, last, chain = walk(document, key_path)
    if not isinstance(node, dict) or not isinstance(node.get(last), list):
        return
    node[last] = [item for item in node[last] if needle not in json.dumps(item)]
    drop_empty(chain + [(node, last)])


def check():
    failures = 0
    for path in sorted(REPO.rglob("*")):
        if ".git" in path.parts or not path.is_file():
            continue
        try:
            if path.suffix in (".json", ".jsonc", ".toml", ".yml", ".yaml"):
                load_config(path)
            elif path.suffix == ".py":
                compile(path.read_text(), str(path), "exec")
        except (ValueError, SyntaxError, tomllib.TOMLDecodeError) as error:
            failures += 1
            print(f"{path.relative_to(REPO)}: {error}")
    for tool in tools():
        manifest = load_json(REPO / tool / "install.json")
        for name in [*(link_parts(entry)[0] for entry in manifest.get("link", [])), *manifest.get("merge", {})]:
            if not (REPO / tool / name).exists():
                failures += 1
                print(f"{tool}/install.json: {name} is missing from {tool}/")
    print("check failed" if failures else "check passed")
    return 1 if failures else 0


def main():
    parser = argparse.ArgumentParser(description="Install the harness into this home.")
    parser.add_argument("tools", nargs="*", help=f"tools to install (default: all of {', '.join(tools())})")
    parser.add_argument("--dry-run", action="store_true", help="show what would change, change nothing")
    parser.add_argument("--check", action="store_true", help="check the repo's files and manifests")
    arguments = parser.parse_args()
    if arguments.check:
        return check()
    unknown = set(arguments.tools) - set(tools())
    if unknown:
        parser.error(f"unknown tool: {', '.join(sorted(unknown))}")
    for tool in arguments.tools or tools():
        Installer(tool, arguments.dry_run).run()
    if not arguments.dry_run and BACKUP_ROOT.exists():
        print(f"backups: {BACKUP_ROOT}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
