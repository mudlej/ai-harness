# Every OS

Turning one codebase into the single file for each OS, proving each one, and releasing them. The worked example is `nitfeh/justfile`, `nitfeh/build.rs`, `nitfeh/assets/windows/app.manifest`, `nitfeh/tool/macos-app.sh`, `nitfeh/tool/smoke.sh` and `nitfeh/.github/`.

## One binary, two front ends

No arguments opens the window; any argument runs the command line; `--gui [INPUT]` opens the window with an input. The window sits behind a cargo feature `gui`, on by default, so `--no-default-features` is the command line alone.

## Linux

- The glibc baseline is the build machine's. Release builds come from the oldest CI runner that works (Nitfeh: `ubuntu-22.04`, glibc 2.35); print the baseline with the contract's command.
- The window loads its display libraries at run time. Read what it actually loads from `/proc/PID/maps` of a running window, and put those packages in `distrobox.ini`.

## Windows

- Cross-build with `x86_64-pc-windows-gnu` and mingw-w64 (`just dist-windows`).
- One exe serves both front ends as a console program. Its manifest sets `consoleAllocationPolicy` to `detached`, so a double-click on Windows 11 24H2 or later opens no console; on older Windows the program releases a console it owns alone (`GetConsoleProcessList` returns 1, then `FreeConsole`) before opening the window.
- `winresource` in `build.rs` embeds the manifest and the icon; it needs only mingw's `windres`.
- `just try-windows` runs the exe under wine, window included. That is a smoke test: report it as "run under wine". The CI job that starts the exe on `windows-latest` is the real run; double-click behaviour stays "not verified" until a person tries it.

## macOS

- It is built on a Mac: `just dist-macos` in CI builds both architectures and `tool/macos-app.sh` joins them with `lipo`, wraps them in a `.app` with its `Info.plist` and icon, signs ad hoc (`codesign --sign -`, which Apple silicon requires to run anything) and packs a disk image with `hdiutil` (the app beside a shortcut to Applications; retried, because `hdiutil` sometimes reports "Resource busy" on CI runners). A `.app` is a folder, so it always ships inside a container; the `.dmg` is the one Mac users expect.
- Without a paid developer identity, the first launch needs right-click, Open; say so in the README and release notes.
- Until CI has built it, the report says macOS is not built. Once it has, the report says what CI ran on it (the smoke test, on the runner's architecture) and that the window on a Mac is for the user to try.
- The linker prints "no platform load command found" for the Intel build's assembly objects; it is harmless.

## Smoke test

`tool/smoke.sh <executable>` makes a tiny input with nothing but bash (a WAV header by `printf`, then zeros), converts it, and checks the output's magic bytes. It runs the same on all three systems, which is how CI proves each file actually starts and works. An app with another input format writes its own smallest valid input the same way.

## CI and releases

The layout is that of [roomy](https://github.com/mudlej/roomy), with one job per OS:

| File | Role |
|---|---|
| `.github/actions/prepare/action.yml` | Packages per runner OS, the pinned Rust, just, the Rust cache |
| `.github/workflows/build.yml` | Reusable (`workflow_call`): `just check`, then each file built, smoke-tested and uploaded; the Windows exe is also started on `windows-latest` |
| `.github/workflows/ci.yml` | Calls `build.yml` on every push to `main` and every pull request |
| `.github/workflows/release.yml` | On a tag `v*`: fails unless the tag equals the version in `Cargo.toml`, calls `build.yml`, then `gh release create` with the three files, `SHA256SUMS` and first-start notes per OS |

Actions are pinned by commit with the version in a comment; look the commit up with `gh api repos/OWNER/REPO/git/ref/tags/TAG`. CI calls the same `just` recipes a developer runs. Name the Mac runner `macos-latest`: a retired label (`macos-14` by late 2026) cancels the job before it starts, with "configuration not supported" as its only annotation.

The repository itself mirrors roomy: `gh repo create mudlej/<app>` with roomy's visibility and a one-line description, `main` as the branch, a release per tag. Each of commit, create, push and tag waits for the user's word; pushing is what makes the macOS build possible, so ask as soon as the local work is ready.

## Size

Measured on Nitfeh (FFmpeg, libopus, Slint): 8 MB without the window, 24.5 MB with it on Linux, 19.7 MB on Windows.

| Lever | Effect |
|---|---|
| Trimmed native build (`NATIVE.md`) | The largest: the full libraries are several times bigger |
| `lto = "fat"`, `codegen-units = 1`, `strip = true` | 27.6 MB → 24.5 MB |
| Slint with `default-features = false`, software renderer only | No OpenGL stack |
| `opt-level = "s"` | A further 3 MB, at the cost of renderer speed; Nitfeh kept level 3 |

## Icons

`tool/icon.py` draws the icon with Pillow and writes the PNG, ICO and ICNS into `assets/`; the results are committed, and `just icons` re-renders them.
