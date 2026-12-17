# PicoRubitto

[English](README.md) | [日本語](README.ja.md)

A game platform powered by [PicoRuby](https://github.com/picoruby/picoruby).
Write games in Ruby using the same `Game` API on RP2350 hardware and in a web
browser through WebAssembly.

The project includes a game engine, firmware, a browser emulator, and Browser
Studio for editing Ruby, creating pixel art, and exporting games for microSD
or the web. PicoRuby itself is built from a separate dependency checkout.

Choose **Web ZIP** in Studio and extract the archive to a static HTTPS site.
Keep all files together, including `index.html`. Players can use the keyboard,
a standard gamepad, or the on-screen buttons.

## Try PicoRubitto Studio

[Open PicoRubitto Studio](https://picorubitto.ngt-y.uk/) to create and run games in your browser.
Studio supports English and Japanese; use the language button to switch.

- 320×240 RGB565 graphics, sprites, textures, and bitmap fonts
- Directional buttons, A/B, L/R, and START/SELECT
- Low-poly 3D with depth testing, WAV playback with up to four voices, saves,
  and rectangle collision detection
- Supported boards include Pimoroni Pico Plus 2, WeAct RP2350B Core Board with 8 MB PSRAM,
  and [Waveshare RP2350-PiZero](docs/rp2350-pizero.md) with 8 MiB PSRAM fitted.

## Set up from scratch

The commands below use a macOS or Linux shell. On Windows (PowerShell 7), see
[Set up on Windows (PowerShell 7)](#set-up-on-windows-powershell-7).
Run project commands from the repository root. Internet access is needed to
download tools and dependencies. Browser demos do not require a board, wiring,
or a microSD card.

### 1. Install the host tools

You need Git, **Ruby 3.1 or newer**, Rake, a host C/C++ compiler, Make, CMake,
and Python 3. Python serves the browser pages; Ruby runs the build tools.

On macOS, install the Xcode Command Line Tools, then use
[Homebrew](https://brew.sh/) (install it first if needed):

```sh
xcode-select --install
```

After the installer finishes (skip it if the tools are already installed):

```sh
brew install git ruby@3.4 cmake python
export PATH="$(brew --prefix ruby@3.4)/bin:$PATH"
gem install rake
```

On Ubuntu 24.04, a starting point is:

```sh
sudo apt-get update
sudo apt-get install git ruby-full rake build-essential cmake python3
```

Check the selected tools before continuing:

```sh
ruby --version
ruby -S rake --version
cc --version
c++ --version
make --version
cmake --version
python3 --version
```

If Ruby is older than 3.1, select a newer Ruby with your version manager or follow
[the Ruby installation guide](https://www.ruby-lang.org/en/documentation/installation/).
The macOS system Ruby may be too old. The Homebrew PATH setting above applies to
this terminal; add it to your shell configuration if you want to keep using it.

### 2. Get the repository and pinned dependencies

```sh
git clone https://github.com/ngtyuk/picorubitto.git
cd picorubitto
ruby tools/build/workflow.rb setup
ruby tools/build/workflow.rb doctor
```

`setup` downloads PicoRuby **4.0.5**, its Funicular **0.5.2** submodule, Pico SDK
**2.3.1**, and the pinned FatFs SD port into `deps/`. It also initializes the
required submodules. You do not need to clone PicoRuby separately.

`doctor` reports dependency revisions; check that PicoRuby, Pico SDK, and FatFs
show `locked`. It does **not** check installed compilers or all host tools.
Versions and commits are recorded in
[`tools/build/dependencies.lock.json`](tools/build/dependencies.lock.json).

By default, builds use `deps/picoruby`. If your shell already sets `PICORUBY_ROOT`,
it overrides that default. To intentionally use an existing checkout, set
`export PICORUBY_ROOT=/absolute/path/to/picoruby`; `setup` does not update that
external checkout. See [dependency management](docs/dependencies.md) (Japanese).

### 3. Install Emscripten for the browser runtime

Install [Emscripten SDK](https://emscripten.org/docs/getting_started/downloads.html)
outside this repository. The example uses **6.0.8**, the version present in the
current development environment; emsdk is not managed by the dependency lock.
If you already have emsdk, use its directory instead of cloning it again.

```sh
git clone https://github.com/emscripten-core/emsdk.git "$HOME/emsdk"
"$HOME/emsdk/emsdk" install 6.0.8
"$HOME/emsdk/emsdk" activate 6.0.8
source "$HOME/emsdk/emsdk_env.sh"
export EM_NODE_JS="$EMSDK_NODE"
emcc --version
```

Run `source` and the `EM_NODE_JS` export again in each new terminal used to build
WASM. Keep using the same terminal for the following steps.

### 4. Build the engine

Choose one of the following paths.

**Browser only:** build Studio, which also builds the emulator runtime. An Arm
cross-compiler is not needed for this path.

```sh
ruby tools/build/workflow.rb studio
```

This generates `emulator/picoruby/` and the browser compiler in `studio/runtime/`.
For just the emulator, use `ruby tools/build/workflow.rb engine --wasm-only`;
that command does not build the Studio compiler or the default host ROM compiler.

**Hardware and browser:** install an
[Arm GNU Toolchain](https://developer.arm.com/downloads/-/arm-gnu-toolchain-downloads)
package for your host OS and CPU, with target **`arm-none-eabi`** (AArch32 bare-metal).
The current development environment uses **15.2.Rel1**. Set `ARM_TOOLCHAIN` to its
`bin` directory, not to the compiler executable. Replace the example path:

```sh
export ARM_TOOLCHAIN=/absolute/path/to/arm-none-eabi/bin
"$ARM_TOOLCHAIN/arm-none-eabi-gcc" --version
ruby tools/build/workflow.rb engine
```

The default board is Pimoroni Pico Plus 2. Release firmware builds the Ruby VM
with speed optimization (`--vm-opt speed`, `-O2`). Use `--vm-opt size` for
size optimization; Debug builds default to `size`.
Release firmware also enables a 256-entry method lookup cache and keeps VM state
in PSRAM. Use `--method-cache 0` for a comparison build with the cache disabled;
Debug defaults to a disabled cache.

This produces:

| Output | Location |
| --- | --- |
| Firmware | `build/firmware-release/pico_ruby_gaming.uf2` |
| ELF / map | `build/firmware-release/pico_ruby_gaming.elf` / `.map` |
| Host ROM compiler | `build/mruby-vm-speed/mrbc/default/bin/mrbc` |
| Browser runtime | `emulator/picoruby/` |

For WeAct RP2350B Core Board with 8 MB PSRAM, run:

```sh
ruby tools/build/workflow.rb engine --board weact_studio_rp2350b_core
```

Its UF2 is written to
`build/firmware-release-weact-studio-rp2350b-core/pico_ruby_gaming.uf2`.

To opt into a 300 MHz WeAct build, add a clock profile:

```sh
ruby tools/build/workflow.rb engine --board weact_studio_rp2350b_core \
  --clock-profile weact-300
```

The default remains 150 MHz. Profiles `weact-150`, `weact-200`, `weact-250`, and
`weact-300` select clock, voltage, and memory timing together; 300 MHz uses a
1.25 V core-voltage minimum and caps Flash/PSRAM at 75 MHz. Add
`--clock-diagnostics` for a full PSRAM boot check; it is off by default.
Above 150 MHz is outside the RP2350 specification. See the
[clock build guide](docs/agent-development.md#weactを300mhzでビルドするとき) and
[hardware validation and recovery](docs/hardware.md#オーバークロック検証と復旧).

On Waveshare RP2350-PiZero, use this command to display the same game on an
external ST7789V and a DVI monitor connected via mini HDMI.

```sh
ruby tools/build/workflow.rb engine --board waveshare_rp2350_pizero --display-output mirror
```

PiZero supports `tft` (default, 150 MHz), `dvi`, and `mirror`. DVI and mirroring
default to 252 MHz, above the rated CPU frequency. See the [pinout](docs/hardware.md#waveshare-rp2350-pizeroの場合)
and [clock options](docs/rp2350-pizero.md#ミラー表示とクロック設定) (Japanese).

To use Studio after building for any board, also run
`ruby tools/build/workflow.rb studio`.

### 5. Run the browser demos

Start a server from the repository root and leave it running:

```sh
python3 -m http.server 8080 --bind 127.0.0.1
```

| Open in your browser | What to expect |
| --- | --- |
| [2D demo](http://localhost:8080/emulator/2d-example.html) | Graphics, input, sprites, and audio |
| [3D demo](http://localhost:8080/emulator/3d-example.html) | A wireframe flight game |
| [API contract test](http://localhost:8080/emulator/contract.html) | Green screen on success; red on failure |
| [Browser Studio](http://localhost:8080/studio/) | Ruby and pixel-art editors; requires the Studio build |

These demos work without `local-games/` or a separate game repository. Use HTTP;
opening the HTML files with `file://` does not work. Use a current Chrome, Edge,
or Firefox browser. Arrow keys move, `Z` is A, `X` is B, `P` is START, and `O` is
SELECT. Audio starts after a key press or an on-screen button click. See the
[sample guide](examples/README.md) for game-specific controls (Japanese).

### 6. Run a sample on hardware

Follow the [wiring guide](docs/hardware.md) (Japanese) to connect the display,
microSD interface, buttons, and optional audio circuit. PiZero uses its onboard
microSD slot. With DVI alone, you can leave the TFT disconnected.

After the hardware build, generate the sample ROM using the matching compiler:

```sh
ruby tools/build/workflow.rb game examples/games/2d
```

1. Connect the board over USB in BOOTSEL mode and copy its matching UF2 to the
   mounted drive.
2. Copy the **contents** of `build/games/2d/` to the root of a FAT32 microSD card.
3. Insert the card and restart the board.

The card should contain `game.mrb` and `assets/` directly at its root.
For the 3D sample, use `ruby tools/build/workflow.rb game examples/games/3d` and
copy the contents of `build/games/3d/` instead. Alternatively, Studio can export
an SD ZIP containing the compiled game and assets. Firmware is installed once;
changing games only requires replacing the ROM and assets.

## Set up on Windows (PowerShell 7)

This workflow builds both the RP2350 firmware and the browser WASM runtime
natively on Windows using PowerShell 7 and RubyInstaller with DevKit.

### 1. Enable Windows Developer Mode

The pinned `deps/picoruby` checkout contains Git symbolic links. Enable Windows
**Developer Mode** first so non-elevated processes can create symlinks:

- **Settings**: **Settings → System → For developers → Developer Mode** (`On`)
- **Or from an elevated PowerShell**:

```powershell
reg add "HKLM\SOFTWARE\Microsoft\Windows\CurrentVersion\AppModelUnlock" /t REG_DWORD /f /v "AllowDevelopmentWithoutDevLicense" /d "1"
```

### 2. Install host tools

From an elevated PowerShell, install the required packages via `winget`. Skip
`Arm.GnuArmEmbeddedToolchain` if you only want browser builds, and install
Python 3 (via `uv`, `winget`, or python.org) if not already present:

```powershell
@(
  "Microsoft.PowerShell",
  "Git.Git",
  "Kitware.CMake",
  "Ninja-build.Ninja",
  "RubyInstallerTeam.RubyWithDevKit.3.4",
  "Arm.GnuArmEmbeddedToolchain"
) | ForEach-Object {
  winget install --exact --id $_ --accept-package-agreements --accept-source-agreements
}
```

Open a new **PowerShell 7 (`pwsh`)** window, enable the MSYS2 toolchain (`cc`,
`gcc`, `make`) with `ridk enable`, and check the installed tools. If `cc` is
missing, run `ridk install 3` to install the MSYS2 development toolchain.

```powershell
ridk enable
ruby --version
ruby -S rake --version
cc --version
cmake --version
ninja --version
python --version
```

### 3. Get the repository and pinned dependencies

```powershell
git clone https://github.com/ngtyuk/picorubitto.git
cd picorubitto
ruby tools/build/workflow.rb setup
ruby tools/build/workflow.rb doctor
```

On Windows, `workflow.rb setup` automatically passes `-c core.symlinks=true` so
Git materializes symbolic links inside `deps/`. Confirm that PicoRuby, Pico SDK,
and FatFs all report `locked`.

### 4. Install Emscripten

```powershell
git clone https://github.com/emscripten-core/emsdk.git "$HOME\emsdk"
& "$HOME\emsdk\emsdk.bat" install 6.0.8
& "$HOME\emsdk\emsdk.bat" activate 6.0.8
```

In each new PowerShell 7 terminal used for builds, **always run `emsdk_env.ps1`
before `ridk enable`**. Running `ridk enable` first sets `MSYSTEM`, which causes
`emsdk_env.ps1` to rewrite `PATH` into POSIX format and breaks command lookup in
PowerShell.

```powershell
& "$HOME\emsdk\emsdk_env.ps1"
$env:EM_NODE_JS = $env:EMSDK_NODE
ridk enable
emcc --version
```

### 5. Build the engine, Studio, and sample ROMs

Run the build commands in the same PowerShell 7 terminal. When
`arm-none-eabi-gcc.exe` is on `PATH`, `ARM_TOOLCHAIN` is detected automatically
(set `$env:ARM_TOOLCHAIN` to override). When `ninja` is available, `workflow.rb`
automatically passes `-G Ninja` to CMake on Windows.

```powershell
# Build both RP2350 UF2 firmware and browser WASM runtime
ruby tools/build/workflow.rb engine

# Build Browser Studio compiler (browser-only setups can run just this)
ruby tools/build/workflow.rb studio

# Compile sample ROMs (uses build/mruby-vm-speed/mrbc/default/bin/mrbc.exe)
ruby tools/build/workflow.rb game examples/games/2d
ruby tools/build/workflow.rb game examples/games/3d
```

Serve the repository root over HTTP/1.1 to run the browser demos and Studio
(pass `--protocol HTTP/1.1` on Windows to avoid connection resets from Python's
default HTTP/1.0 server, and open `http://127.0.0.1:8080/...`):

```powershell
python -m http.server 8080 --protocol HTTP/1.1 --bind 127.0.0.1
```

When running native CMake tests directly (such as
`tests/native/clock_profile_test.rb`), set `$env:CMAKE_GENERATOR = "Ninja"`
before running Ruby.

## Troubleshooting

| Symptom | Check |
| --- | --- |
| Ruby version error / Rake missing | Check `ruby --version` and `ruby -S rake --version`; install Rake with the selected Ruby. |
| `doctor` says `not installed` or a revision is not locked | Run `setup`; it stops if a dependency checkout has local changes. Keep those changes and resolve the checkout separately. |
| Emscripten not found | Source your `emsdk_env.sh` (or run `emsdk_env.ps1` on Windows); check `EMSDK`, `EMSDK_NODE`, and `EM_NODE_JS` in the build terminal. |
| Commands like `ruby` disappear after `emsdk_env.ps1` on Windows | `ridk enable` sets `MSYSTEM`, causing `emsdk_env.ps1` to rewrite `PATH` to POSIX syntax. Open a fresh PowerShell 7 session and run `emsdk_env.ps1` **before** `ridk enable`. |
| `mrblib` or `mbedtls` fails during Windows build | Symbolic links were checked out as plain text files because Developer Mode was off. Enable Windows Developer Mode and re-checkout `deps/picoruby`. |
| Arm toolchain not found | Set `ARM_TOOLCHAIN` to the directory containing `arm-none-eabi-gcc`, `arm-none-eabi-ld`, and `arm-none-eabi-ar`. |
| Browser runtime / Studio compiler returns 404 | Build the corresponding runtime, and start the HTTP server from the repository root. |
| Emulator game list is empty | Open a bundled demo first; the main selector lists games in your local `local-games/` directory. |
| Hardware does not start | Check the board-specific UF2, wiring, FAT32 card, root-level ROM/assets, and USB serial boot log. |

## Documentation and development

The detailed guides below are currently in Japanese.

| Task | Guide |
| --- | --- |
| Setup details | [Getting started](docs/getting-started.md) |
| Write a game / build a ROM | [Game development](docs/game-development.md) |
| Edit in the browser | [Browser Studio](studio/README.md) |
| Wire and flash hardware | [Hardware](docs/hardware.md) |
| Check hardware operation | [Integrated test ROM](docs/compatibility-testing.md#実機の統合テストrom) |
| Use the API | [API reference](docs/api-reference.md) |
| Change the engine | [Development guide](docs/agent-development.md) |
| Architecture, compatibility, and performance | [Documentation index](docs/README.md) |

`src/`, `include/`, and `mrbgems/` contain the native backend and gems;
`emulator/` contains the WASM adapter and emulator; `studio/` and `web/` contain
the browser tools. Tests and build tools live in `tests/` and `tools/`.

Engine or shared API changes require **both UF2 and WASM builds**, the shared
contract tests, and corresponding documentation updates. See
[AGENTS.md](AGENTS.md) for the full contribution workflow.

Generated files in `build/`, `deps/`, `emulator/picoruby/`, and `studio/runtime/`
are not committed. Keep personal games in ignored `local-games/` or separate
repositories. The files in `examples/` are shared API samples.

The built-in ASCII, kana, and kanji glyphs use MaruMinya 1.500 ([SIL OFL 1.1](tools/fonts/MARUMINYA-OFL.txt)), and the supplementary symbol glyphs use MaruMinyaM 2024-01-19 ([Original License](tools/fonts/MARUMINYAM-LICENSE.txt)).

## License

This project is licensed under the [MIT License](LICENSE). Third-party components
have their own licenses; see [THIRD-PARTY-LICENSES.txt](THIRD-PARTY-LICENSES.txt),
[MaruMinya](tools/fonts/MARUMINYA-OFL.txt), [MaruMinyaM](tools/fonts/MARUMINYAM-LICENSE.txt),
[Prism](studio/vendor/prism/LICENSE), and [Marked](studio/vendor/marked/LICENSE.md).
