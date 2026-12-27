# Vice Clothes

Design your own clothes and buy them in the game's shops. Vice Clothes is a Windows program for a game running in
LarpMoreBetter or a compatible runner. You choose one of the game's garments, put your own prints on it, set a name, a price and the stores, and it
is there the next time you play.

![Clothes made with Vice Clothes](docs/screenshots/clothes.png)

**[Download](../../releases/latest)** · [Usage guide](docs/GUIDE.md) · [How it works and how to build it](docs/BUILDING.md) · [Changes](CHANGELOG.md)

## Features

- **New items, not replacements.** Your piece is an item of its own. The game's garment it is made from stays as it is.
- **A blank for every type of clothing.** T-shirts, hoodies, jerseys, jackets, trousers, caps, shoes, dresses and more begin with a plain
  garment that is all yours, from collar to hem.
- **Several hundred garments of the game** to start from as well, in the game's colors.
- **A design editor with layers**, as in an emblem editor: over a hundred shapes, letters and numbers, textures, your own pictures, fades,
  outlines and cut-outs, with groups, undo and zoom.
- **Alignment that knows the garment.** Chest, sleeve, thigh, name and number have their places, layers hold at the middle and the edges of
  the cloth, and sizes are in centimeters.
- **An archive** for all your outfits, also those from others. They are not in the game until you add them.
- **Paint it anywhere.** Save a blank laid flat as a PNG, paint it in any program, and load it again. It wraps around the garment as you
  painted it.
- **All-over patterns** on the blanks: stripes, hoops, diagonals, checks, one color, or your own repeating picture, with separate
  designs on the front, back, sleeves or legs.
- **3D preview** that turns and changes while you work, for men and women.
- **Your price, category and stores.**
- **Export to one file.** An `.asi` puts your clothes in the game without this program. A `.clothing` file is for changing them in
  Vice Clothes on another PC.
- **Sets itself up.** It finds your folders, gets the tools it needs from GitHub, and shows how far it is.
- **Updates itself** from this page, and takes only signed updates.
- **Reversible.** The game's own files are only read. A piece can be removed, and a tool update undone.

![The blanks, the first of each type of clothing](docs/screenshots/blanks.png)

| Patterns | Your own repeating picture |
| --- | --- |
| ![Stripes with a crest](docs/screenshots/pattern.png) | ![A citrus pattern](docs/screenshots/own-pattern.png) |

| A design from layers | The archive |
| --- | --- |
| ![A crest made from layers](docs/screenshots/design.png) | ![Outfits in the archive](docs/screenshots/library.png) |

In these pictures the names of the stores are replaced by numbers. The clothes and logos are made up.

## What you need

- Windows 10 or 11 (64-bit) with WebView2, which Windows usually has already
- LarpMoreBetter or a compatible runner, set up with your own copy of the game ([which ones work, and which folder it is](docs/GUIDE.md#target-where-your-clothes-go))
- [VISE](https://github.com/letilav0/VISE) 0.9.10 or newer in that folder. Vice Clothes can install it for you.
- Internet for the first start

The game and its runners are not part of this project, and there is no help here with getting them.

## Quick start

1. Download `Vice-Clothes-1.5.0-windows-x64.zip` from the [releases](../../releases/latest) and unpack it anywhere.
2. Close the game and start `Vice Clothes.exe`. It has no Windows publisher certificate, so Windows may warn you
   about it. The checksum of the download is on the release page. Later versions come by themselves, with the **Update** button.
3. Wait about a minute, once, while it gets [ViceRPF](https://github.com/0x000NULL/vicerpf) and reads the clothes from your game.
4. Check the folder on the left, below **Target**. It has to be that of your runner; **Which folder?** explains it. If **Tools** opens by itself, install what it asks for.
5. Choose **New piece**, pick a blank or another garment, add a color, a pattern and your design, give it a name and choose **Add to game**.
6. Start the game and go to one of the stores you chose.

Everything else is in the [usage guide](docs/GUIDE.md).

## Demo outfits

Two sets to try the program with, 23 pieces each, one for every blank: [Harbor](../../releases/download/v1.2.0/Harbor.clothing), a seaside
club in navy, cream and coral, and [Midnight](../../releases/download/v1.2.0/Midnight.clothing), neon and checkers on black. Drop a file on the
**Archive** page. Each piece can be opened and changed, so they also show how a design is made.
[More about the sets](docs/GUIDE.md#demo-outfits)

<img src="docs/screenshots/demo-outfits.png" width="640" alt="All pieces of the two demo sets">

## Good to know

- **After a game update** your clothes stay off until you open Vice Clothes and save one of them again. If the update changed
  the game too much, they stay off until there is a new version of this program.
- **Saves:** if you play without your clothes and save, the game can forget that you bought them. Keep a copy of your save.
- **Limits:** 60 items. A piece for men and women counts as two. There are no new shapes, only new prints on the game's garments.
- **Other mods** with clothes work together with yours. Below your own you see what they add or change. Clothes that a mod adds with a plugin of its own only show in the game.

## What is in here, and what is not

This repository and the download have no files, pictures or code of the game in them. The program reads what it needs from the
game on your PC. The clothes you export are different: next to your prints they hold tables made from the game's own, so think about that
before you share them. Use pictures and logos that you may use.

This is an unofficial fan project. It has nothing to do with the makers of the game, of its runners, VISE or ViceRPF.

## Credits

- **[VISE](https://github.com/letilav0/VISE)** by letilav0 (MIT): shows the clothes in the game. The plugin is built with its headers.
- **[ViceRPF](https://github.com/0x000NULL/vicerpf)** by 0x000NULL (MIT): reads the game's archives and makes the tables. It is downloaded, not included.
- [Tauri](https://tauri.app) and the other packages in [THIRD-PARTY-LICENSES.txt](THIRD-PARTY-LICENSES.txt).

## License

[GPL-3.0-or-later](LICENSE). The parts of others keep their own licenses.
