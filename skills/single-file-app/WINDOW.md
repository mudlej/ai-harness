# The window

A Material 3 Expressive window compiled into the single file. The worked example is `nitfeh/ui/` and `nitfeh/src/gui.rs`.

## The toolkit

**Slint with its Material Components**, software renderer only (Nitfeh: Slint 1.19, components 1.1.0):

```toml
slint = { version = "1.19", optional = true, default-features = false, features = [
    "std", "compat-1-2", "backend-winit", "renderer-software",
] }
```

Of the Rust toolkits compared in November 2026 (egui, iced, Slint) it is the only one that does all three: links into a single file, ships real Material 3 widgets, and shapes Arabic. The software renderer draws paths, shadows and rounded shapes the same as the OpenGL one, looks identical on every machine, and starts where there is no GPU (the OpenGL renderer exits with an error there instead of falling back).

What the snapshot leaves out, and where it comes from:

| Piece | Source |
|---|---|
| `ui/material/` | `https://material.slint.dev/zip/material-1.1.0.zip` (MIT; SHA-256 `83c57b6f1b8799ddacd94b7e8b140f3f2112c36407b6df31883da0ba4e2dd425`; needs Slint 1.18 or newer). Unpack it there and map `@material` to `ui/material/material.slint` in `build.rs` (`with_library_paths`). |
| `ui/icons/*.svg` | Material Symbols, rounded, from `https://raw.githubusercontent.com/google/material-design-icons/master/symbols/web/NAME/materialsymbolsrounded/NAME_24px.svg` (`NAME_fill1_24px.svg` for the filled form; Apache 2.0, keep its LICENSE beside them and credit it in About). Fetch icons from a professional set; hand-drawn ones look it. `colorize` tints them. |
| `assets/fonts/*.ttf` | IBM Plex Sans Arabic, Regular, Medium and SemiBold (OFL, https://github.com/IBM/plex, also in `nitfeh/assets/fonts`). It covers Latin and Arabic; another script needs a font that covers it. |

Slint's licence: under the GPL when the app is GPL; otherwise its royalty-free licence, which asks for the `AboutSlint` widget in an About view.

Give the app its own colours by assigning `MaterialPalette.schemes` in the window's `init` (`nitfeh/ui/theme.slint`).

## Gate

Before any real interface, a throwaway window in a scratch folder proves the toolkit on this app's needs. Screenshot it (see Proof lane) and look for each of these:

1. a file name in every script the user named has its letters joined and runs in its own direction, drawn from the embedded font (no boxes);
2. a curved `Path`, a shadow and a pill shape draw correctly;
3. it starts under `xvfb-run`, which has no GPU.

If the gate fails, the fallback is iced with `advanced-shaping`, hand-styled; the core and the command line are untouched.

## Expressive pieces

Material Components stop at baseline Material 3. `nitfeh/ui/widgets.slint` adds the Expressive pieces; copy it and build views from these:

| Component | What it is |
|---|---|
| `ExpressiveButton` | Pill that squares up while pressed; filled, tonal, outlined, text; a large size |
| `RoundButton` | Round icon button with its label shown underneath on hover (`Tip`) |
| `ConnectedGroup` | One choice of a few: the chosen one is a full pill, neighbours keep small inner corners |
| `WavyProgress` | The moving wave that flattens as it completes |
| `Badge` | An icon on the scalloped "cookie" shape, turning while busy |
| `SwitchRow`, `PathField` | A setting row with a switch; a rounded editable path with a browse button |

Curves that need trigonometry come from Rust as SVG path strings through a global (`Shapes.wave`, `Shapes.scallop` in `gui.rs`).

## Layout: what Slint does that surprises

- A `Path` with a view box is fitted into the element **minus its stroke width**. For 1:1 drawing, make the view box `(width - stroke) × (height - stroke)` and draw in that space.
- A layout placed by `if` inside a `Rectangle` gives the rectangle no size. Put an unconditional layout directly inside the rectangle and the `if` inside that.
- In a `HorizontalLayout`, give the column that should take the room `horizontal-stretch: 1` and fixed controls (a switch) an explicit `width` and `height`.
- A callback or property on the root shadows enum values of the same name: a root callback `start` breaks `alignment: start`. Name it `begin`.
- `z` orders siblings only. A label that hangs outside its control needs `z` raised on the control while hovered, and on any ancestor row that later siblings would paint over.
- The library's `tooltip` property draws the tooltip on top of the control at the control's height. Use `Tip` from `widgets.slint`.
- Drive continuous motion from a clock property that a Rust `Timer` advances every 33 ms while work runs, passed into the animated components. Idle views then cost nothing.
- Keep all views alive and cross-fade them (`View` in `app.slint`): opacity and a small offset, `visible` tied to opacity.
- Embed the font files (`import "../assets/fonts/….ttf";`), set `default-font-family`, and use only the weights that were embedded.
- Every text the window shows is an `@tr()` in the `.slint` files; Rust passes numbers and already-formatted sizes.

## Two languages, one of them right to left

`nitfeh/lang/`, `Direction` in `widgets.slint`, and the header of `app.slint`:

- Translations are gettext files compiled in (`with_bundled_translations("lang")`, `lang/<language>/LC_MESSAGES/<crate>.po`) and switched at run time with `slint::select_bundled_translation`. `slint-tr-extractor` lists the window's texts; a `just strings` recipe merges them into the `.po`, and a test fails when a text has no translation.
- Slint does not mirror layouts. A global `Direction.rtl` is read by every row that has a start and an end side, which places its end part with `if Direction.rtl:` before the middle and `if !Direction.rtl:` after it. Text that is not centred takes `horizontal-alignment: Direction.start`. Lists with an order (`ConnectedGroup`) map place to index; the progress wave is drawn from the other edge; a back arrow has a mirrored twin.
- A value put into a right-to-left sentence (a size like "7.2 MB", a number, a file name) comes out reordered unless it is wrapped in direction isolates: U+2068 before and U+2069 after each `{}` in the translation, U+2066 … U+2069 around a fixed left-to-right example.
- Durations and counts are formatted in the `.slint` file from plain numbers with `@tr`, so they follow the language and change with it at once; Arabic needs all six plural forms and the `Plural-Forms` header.
- The language button shows the other language's own name. The choice goes in a one-word file in the user's settings folder; an `<APP>_LANG` variable overrides it for one run, which also makes both languages reachable in screenshots.

## Glue

`nitfeh/src/gui.rs` is the pattern:

- Window state lives in a `thread_local`, so closures posted from other threads can reach it once they run on the event loop.
- The runner's events are forwarded with `weak.upgrade_in_event_loop`, progress at most once per 40 ms.
- Scanning runs on its own thread with a generation number, so only the newest scan updates the window; typing in a path field rescans after a 350 ms pause.
- File and folder pickers are `rfd::AsyncFileDialog` inside `slint::spawn_local`, which keeps the window painting while a picker is open. Every path is also typeable.
- On a close request: set the cancel flags, hide the window, and after `run()` returns join the worker, which removes its partial file.
- `--gui [INPUT]` opens the window with the input chosen; a `<APP>_THEME=light|dark` variable (`NITFEH_THEME`) overrides the system theme. Both exist for users and make every view reachable in a screenshot.

Slint's desktop backend receives no files dropped from the OS: offer pickers and say so in the report.

## Proof lane

A sandbox has no desktop, so the window is proven on a headless display:

- `just shot <name> [--gui <input>]` runs it under `xvfb-run` and saves `work/shots/<name>.png` with `scrot`. Open each PNG with the Read tool; a screenshot nobody read proves nothing.
- A click-through is one `xvfb-run` command driving `xdotool`, with coordinates read off an earlier screenshot:

  ```
  xvfb-run -a -s "-screen 0 600x760x24" bash -c 'target/release/APP --gui INPUT & pid=$!; sleep 3
    xdotool mousemove 300 704 click 1; sleep 6; scrot -o work/shots/working.png
    until [ -f OUTPUT ]; do sleep 1; done; sleep 2; scrot -o work/shots/done.png; kill $pid'
  ```

  Hover a control for 1.5 s before `scrot` to capture its tip. Give the run an input long enough to catch the progress view.
- A window manager's close button is a `WM_DELETE_WINDOW` message; [`wmclose.c`](wmclose.c) sends it (`gcc -o wmclose wmclose.c -lX11`, which needs the X11 headers; then `wmclose $(xdotool search --name APP)` inside the same `xvfb-run`). Use it to test closing mid-run: `xdotool windowclose` destroys the window, which is a different event.
- Measure the window thread's CPU from `/proc/PID/task/PID/stat` (fields 14 and 15) across a few seconds. `top -H` shows the process total on that row.

The system file pickers need a desktop portal, which a sandbox lacks: confirm that clicking them leaves the app running, and report the pickers themselves as not verified.
