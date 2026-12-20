# Native libraries, linked in statically

How a C library ends up inside the single file. The worked example is FFmpeg and libopus: `nitfeh/tool/deps.sh`, `nitfeh/build.rs`, `nitfeh/native/`, `nitfeh/src/engine.rs`. Whatever the library's build system (configure, CMake with `-DBUILD_SHARED_LIBS=OFF`, plain make), the product is the same: static `.a` files, headers and `.pc` files in one prefix per target.

## Build the libraries from pinned sources

`tool/deps.sh <rust-target>` builds each library into `work/deps/<target>/{include,lib}`, once per target:

- **Pinned**: every tarball has a version and a SHA-256 in the script, checked on every run.
- **Stamped**: a `.stamp` holding versions, flags and the script's own hash makes a second run a no-op and a changed script a rebuild.
- **Quiet**: configure and make write to log files under `work/build/<target>/`; on failure the script names the log.
- **Per target**: one `case` on the triple sets the cross flags. An assembler speed-up is used when its tool is present (`nasm`) and switched off with a note when it is missing.
- **Portable**: the same script runs on a Mac in CI, where bash is 3.2 and `sha256sum` is `shasum -a 256`.

## Trim to what the app uses

Size comes mostly from here. Start from nothing and enable by name. For FFmpeg that is `--disable-everything --disable-autodetect`, then the demuxers, parsers, decoders, the one encoder, the one muxer and the `file` protocol; other libraries have their own switches for tools, tests, docs and unused codecs. When "all of one kind" is needed, read the library's own registry in the script instead of typing a list (`deps.sh` parses the audio section of `allcodecs.c`). Where a library has a licence switch, have the script assert the licence the configure step reports, so a GPL or non-free part can never slip in.

A format the chosen libraries cannot read needs its own library added here, pinned the same way; settle that list with the user in step 1.

## Reach the library through a small C shim

`native/*.c`, compiled by the `cc` crate in `build.rs`, exposes the two or three functions the app needs (`probe`, `transcode`) behind a hand-written `extern "C"` block. This keeps the build free of bindgen and libclang and confines a library upgrade to one C file.

- A progress callback returns non-zero to cancel; its Rust trampoline wraps the call in `catch_unwind` and treats a panic as cancel.
- Errors come back as a code plus a message buffer.
- Paths cross as UTF-8 on every OS. FFmpeg converts them itself on Windows; prefix `file:` so a colon in a name is read as part of the name. A shim that opens files itself converts UTF-8 to UTF-16 and uses `_wfopen` on Windows, or receives the bytes from Rust, which already opens any name correctly.
- Silence the library's own logging by default, with an environment variable to turn it on.
- Compile the shim with `-Werror=implicit-function-declaration`: a missing include is then an error here, instead of a crash on another OS.

## Link in `build.rs`

- Static libraries are named dependents first.
- The system libraries each one needs are in `Libs.private` of the `.pc` files the build generated; read them from there (`-lNAME` and `-framework NAME`) so Windows gets `bcrypt` and macOS its frameworks with no per-OS list.
- When `work/deps/<target>` is missing, panic with the recipe to run (`just deps <target>`).

## Windows, cross-built with mingw-w64

- Autotools libraries take `--host=x86_64-w64-mingw32`; FFmpeg takes `--arch`, `--target-os=mingw32`, `--cross-prefix=` and `--pkg-config=pkg-config` with `PKG_CONFIG_LIBDIR` pointed at the prefix.
- Hardening that depends on libssp would add a DLL: build with the stack protector off and `-D_FORTIFY_SOURCE=0`. The symptom when it is on is `undefined reference to __memcpy_chk` at the next library's configure.
- Leave FFmpeg on its native Windows threads; pthreads would add libwinpthread.

## Equivalence against the same sources

The **reference** is the library's own command-line tool (`ffmpeg`, `cwebp`, `cjpeg`), built once from the same tarballs into `work/ref/` and never shipped. For FFmpeg:

```
mkdir -p work/ref && tar -xf work/src/ffmpeg-VERSION.tar.xz -C work/ref && cd work/ref/ffmpeg-VERSION
PKG_CONFIG_LIBDIR=$ROOT/work/deps/$TARGET/lib/pkgconfig ./configure --disable-doc --disable-autodetect \
  --enable-libopus --pkg-config-flags=--static && make -j
```

Convert one input with the reference and with the app at the same settings, decode both, and compare the decoded samples or pixels: they are identical when the pipeline is the same. Container bytes may differ by a few (tags, serial numbers). When a pipeline spans two libraries, compare at the last stage against the reference of the encoding library fed the same decoded input.

Compare against this reference and not the distribution's tool, which links other versions: Nitfeh's files came out 4% larger than the system `ffmpeg`'s at the same settings, purely from a newer libopus. The system tools still serve the tests, to make sample inputs and inspect outputs; those tests skip themselves when the tools are missing, so the gate's machine must have them.

Re-measure here any size or speed figure the user was given earlier, and carry the correction into the report.
