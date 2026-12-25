# How it works and how to build it

A Windows program that makes clothes for a game running in LarpMoreBetter or a compatible runner: copies of the game's garments with your
own prints. There is nothing of the game in here, neither files nor code. What the pieces are made from is read out of the
game on the PC where the program runs, with [ViceRPF](https://github.com/0x000NULL/vicerpf). In the game,
[VISE](https://github.com/letilav0/VISE) loads the pieces.

- `src/`: the page, without a framework. `clothes.ts` knows what fits what, `view.ts` writes the markup and `editor.ts` is what happens in it.
  `shirt.ts` draws patterns and the turning preview, `template.ts` the templates. `main.ts` is the window with its side and the tools,
  `kit.ts` what all of them need, `look.css` the look, light and dark.
- `src-tauri/src/`: the program.
  - `catalog.rs` makes the list of garments, stores and categories and the tables, once for each version of the game.
    `game.rs` finds the files for it. `texture.rs` reads pictures from the texture stores, `shape.rs` makes the shapes for the preview and
    finds the cut pieces of a garment. `blanks.rs` is the list of the blanks: to add one, add a line with the number of its model.
  - `clothes.rs` makes the files of the pieces, and reads and writes `.clothing` and `.asi` files.
  - `places.rs` finds the folders, and has the few file names by which a runner is known. `hold.rs` keeps a folder to one program
    while it is changed, `files.rs` reads what others wrote. `tools.rs` installs VISE and ViceRPF, from GitHub or from a package beside the program.
- `plugin/`: `CustomClothes.asi`, which puts the pieces in the shops. `find.h` finds what it needs in the game, `pack.h` is the same plugin with clothes inside.
  The finished one is `CustomClothes.asi.bin`; `build.cmd` makes it anew with the headers of VISE's SDK.
- `starter/`: starts VISE in a runner that has everything in one folder, where another mod has VISE's own way to start.

No file name of the game and no address in its program is written down here. They are found on the PC:

- `game.rs` looks through the archives at the first start, and again after an update of the game. It knows each file by a
  number, the checksum the archives have in place of a name. The names of the three tables come from the game's own lists.
- `plugin/find.h` finds the functions it needs in the running game at each start, by the shape of their code, and reads from
  them where their data is. If one is missing or there are two of its shape, the plugin stays off and says so in VISE's log.
- The tables are those of one version of the game. The list of the clothes says which, and the plugin stays off with another.

The numbers with `0x` that are left are what things are recognized by: names of files, fields and garments as checksums, and
the shapes of those functions. They cannot be made from the game, as without them nobody knows what to look for.

## Build

Needs Node.js 22 or newer, Rust with the MSVC toolchain and the C++ build tools of Visual Studio.

```
powershell -ExecutionPolicy Bypass -File build.ps1
```

It puts `Vice Clothes.exe` in `out`, with the texts that go with it. That one file is the whole program, and can be copied to any PC.

Tests: `node --test tests/*.test.mjs`, and `cargo test` in `src-tauri`. `real_catalog` and `real_pieces` need the game; the
comments above them say how.

Settings and everything made on a PC are in `%LOCALAPPDATA%\Vice Clothes`, or in the folder `VICE_CLOTHES_DATA` names.

The versions of all packages are fixed in `package-lock.json` and `src-tauri/Cargo.lock`. Their licenses are in
`THIRD-PARTY-LICENSES.txt`, which has to go with the program.
