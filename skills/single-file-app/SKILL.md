---
name: single-file-app
description: Build a single-file app, one self-contained executable per OS (Linux, Windows, macOS) holding a command line and a Material window, in Rust with native libraries linked in statically and the distrobox/just repo convention. Use when starting such an app, giving a command-line tool a window, linking a C library statically, or cross-building and releasing for Windows or macOS.
---

A **single-file app** is one executable per OS that holds both the command line and the window and needs nothing installed. The app this path was learned on is Nitfeh, a lecture-audio compressor on FFmpeg and libopus, at https://github.com/mudlej/nitfeh. Every step points into it at tag `v0.1.0`, the first release, built and published by CI for all three systems. Before starting, clone it outside the new app's folder with `git clone --depth 1 --branch v0.1.0 https://github.com/mudlej/nitfeh`; paths written `nitfeh/...` below are inside that clone. Its `main` branch is the living version, worth a look when a step seems out of date. `WINDOW.md` and `PLATFORMS.md` say where the fonts, Material components and icons come from.

## The contract

"Statically linked" has a ceiling on each OS. This is what single file means, and what proves it:

| OS | Single file means | Proof |
|---|---|---|
| Linux | One ELF with all of our code and libraries inside. The system supplies glibc, fontconfig (with the libraries fontconfig itself pulls in) and the display libraries the window loads at run time. It runs wherever glibc is at least the build machine's. | `ldd` lists only libc, libm, libgcc_s, the loader, fontconfig and fontconfig's own dependencies; `objdump -T FILE \| grep -o 'GLIBC_[0-9.]*' \| sort -uV \| tail -1` is the baseline |
| Windows | One `.exe` importing only DLLs that ship with Windows. | Every name from `x86_64-w64-mingw32-objdump -p FILE \| grep 'DLL Name'` is a Windows system DLL (none of libgcc, libwinpthread, libstdc++, libssp), and CI starts the exe on a real Windows |
| macOS | One universal executable inside a `.app`, so a double-click opens the window and no Terminal. The system library is always dynamic. | CI builds it on a Mac and converts a file with it |

A build without the window (`--no-default-features`) can be fully static on Linux with musl. A window cannot.

**Proof** is the bar for the whole job: each claim in the final report is backed by a command that was run in this session, and anything only cross-built, only run under wine, or never built is reported under that name. A number given before it was measured is called an estimate, and corrected when measured.

## Steps

Work in `/work/<app>`, inside the project's distrobox when there is one. `git init -b main` at the start; commit, push, create a remote repository or tag only when the user says so.

### 1. Settle the contract

Four decisions belong to the user; get each answered before writing code:

- the meaning of static, shown as the table above;
- the licence of each native library, and of the app (a statically linked LGPL library obliges whoever distributes the file to publish the source and build recipe; a GPL app may use Slint under the GPL);
- what the app produces: formats, quality settings, the presets offered;
- the scripts its file names and text must render (the window is Material 3 Expressive unless the user asks otherwise).

Done when the user has answered all four.

### 2. Scaffold from the sibling

The user's projects share one convention. `nitfeh/` is the template; [roomy](https://github.com/mudlej/roomy) shows the same convention on another Rust app, and where the two differ the template wins.

| File | Role |
|---|---|
| `distrobox.ini` | The development box. It provisions itself: system packages, plus **init hooks** that install checksum-verified Just and rustup when the box is created, so creating and entering the box is all a person does before `just run` |
| `first_time_setup.sh` | The same bootstrap for working outside the box: Just and rustup when missing, the pinned Rust, a warning per missing tool, then `just setup` |
| `rust-toolchain.toml`, `rustfmt.toml`, `.cargo/config.toml` | The pinned Rust with its cross targets; formatter settings; the mingw linker |
| `justfile` | The only command front door: every new command becomes a recipe |
| `tool/` | Scripts that recipes call |
| `work/` | Everything produced locally (downloads, dependency builds, release files, screenshots); `.gitignore` covers it and `/target` |
| `AGENTS.md`, `CLAUDE.md` | Agent notes; `CLAUDE.md` is the single line `@AGENTS.md` |
| `LICENSE`, `README.md` | The licence text the user chose (GPLv3 is in [roomy's LICENSE](https://github.com/mudlej/roomy/blob/main/LICENSE)); the README as in the template: badges, getting started per OS, building, licence |
| `.github/` | CI and releases (step 8) |

Copy these, replace `nitfeh`, `Nitfeh` and `NITFEH` with the app's name, and start with a `Cargo.toml` and a `main` that prints the version, a `build.rs` that links nothing, and a `tool/deps.sh` that builds nothing but writes its stamp; step 4 fills those in. Versions stay as pinned unless a newer one is needed; either way each checksum is recomputed from a fresh download and compared with the publisher's checksum file where one exists. Crates are pinned by `Cargo.lock`.

The box cannot be created inside a sandbox. Prove its hooks there by running each hook's exact command with `/usr/local/bin` and `/opt` swapped for a scratch folder, twice (the second run must do nothing), then check that the rustup it installed sets up the pinned Rust by itself on the first `rustc -vV` in the project. Report the box itself as not created.

Done when `./first_time_setup.sh` completes, `just check` passes on that skeleton, and the hooks passed that scratch run.

### 3. Plan and progress, pure

`nitfeh/src/scan.rs` and `progress.rs`: the parts with no native code.

- **plan**: inputs and options become a list of jobs, each with its output path. Every naming rule lives here: flat or recursive, two inputs that would share an output name, an output folder inside the input, an output that already exists.
- **progress**: speed and time left from units of work done. Pick the unit the work loop can count that tracks the time spent: media seconds for audio, bytes or pixels for images; whole items only when every item is quick.

Done when each naming rule and the estimator have a passing test.

### 4. Native libraries, static, from pinned sources

Follow [`NATIVE.md`](NATIVE.md), ending with its equivalence check.

Done when one input converted through the shim equals the reference built from the same sources.

### 5. Runner and command line

`nitfeh/src/runner.rs` and `cli.rs`:

- The **runner** runs a plan on the calling thread and reports **events** (started, progress, item done, finished). The command line and the window see events and nothing else, so parallel jobs or a dry run later reshape neither.
- Each output is written as `name.part` and renamed when complete. A cancel flag is checked inside the work loop and removes the partial file; when one item is quick, checking between items is enough.
- The command line draws an indicatif bar from the events, prints one plain line per item when its output is a pipe, and exits 130 when cancelled. Ctrl-C and SIGTERM set the cancel flag.

Done when `tests/` (driving the built binary, `nitfeh/tests/convert.rs`) proves all of: every class of input the app accepts converts; names in each script the user named, and a name containing a colon, convert; a bad input fails alone while the rest finish; an interrupt mid-run leaves neither output nor `.part` (give the test an input long enough to still be running, or many items); a second run reports nothing to do.

### 6. Window

Follow [`WINDOW.md`](WINDOW.md), starting with its gate.

Done when every view (each state the window can be left in: empty, chosen, working, each kind of result, each overlay) has a screenshot in light and in dark that you opened with the Read tool; a click-through run converted real files through the window; and a close request mid-run left no partial file.

### 7. Every OS

Follow [`PLATFORMS.md`](PLATFORMS.md).

Done when the contract's proof for Linux and Windows has been run on the files built here, with the output in the report.

### 8. CI, releases, report

Follow the CI and release part of [`PLATFORMS.md`](PLATFORMS.md); the remote repository, the push and the tag each wait for the user's word. Then report in one table: each OS, how its file was built, what was run on it, its size. Below it: every difference from what the user was told earlier, and each claim still resting on something unrun.

Done when CI is green on all three systems (or the report says CI has not run), and every row and claim has its proof beside it or the words "not verified".
