# Usage guide

- [First start](#first-start)
- [Target: where your clothes go](#target-where-your-clothes-go)
- [Tools](#tools)
- [Your clothes and the archive](#your-clothes-and-the-archive)
- [Make a piece](#make-a-piece)
- [The design](#the-design)
- [Blanks and patterns](#blanks-and-patterns)
- [Paint a garment in another program](#paint-a-garment-in-another-program)
- [Name, price and stores](#name-price-and-stores)
- [Change or remove a piece](#change-or-remove-a-piece)
- [Export and import](#export-and-import)
- [After a game update](#after-a-game-update)
- [Without internet](#without-internet)
- [If something does not work](#if-something-does-not-work)
- [Where everything is, and how to remove it](#where-everything-is-and-how-to-remove-it)

Close the game before you change something.

## First start

![The bar at the first start](screenshots/first-start.png)

The first start gets ViceRPF from GitHub and reads the garments, stores and prints from your game. That takes about a minute. The
bar shows how far it is. After that the program starts at once, and reads the game again only when the game was updated.

## Target: where your clothes go

**Target** on the left is the folder of your runner, the program your game runs with. Your clothes go in there. The program finds
the usual folders by itself. If yours is not in the list, take **Choose another folder…**. **Which folder?** shows this:

| Runner | Choose the folder with | Example |
| --- | --- | --- |
| LarpMoreBetter | `lmb.toml` and the folder `bin` in it | `LarpMoreBetter-0.8.0` |
| VODKA | `vodka.exe` in it | |

- A folder around it is fine, too. If there are several runners in it, the program names them, and you choose one.
- Do not choose the folder of the game, the one with many `.rpf` files. The program asks for that with a button of its own, and only
  if the runner does not say where it is.
- The runner needs VISE 0.9.10 or newer. If it is missing, **Tools** installs it.
- Other runners cannot be a target.

![Which folder is the target](screenshots/target.png)

**None** changes no game: your clothes are only in this program, and you export them. If the program does not
know where the game is, it shows **Choose the game's folder**.

## Tools

![The tools](screenshots/tools.png)

| Tool | What it does | Where it is |
| --- | --- | --- |
| VISE | Shows the clothes in the game and sells them | In the folder of the target |
| ViceRPF | Makes the game's tables for your clothes | In this program's own data |

**Tools** opens by itself when something is missing or too old. Both come from their official GitHub pages, and the download is
checked. **Back to …** undoes the last update.

### Updates of Vice Clothes

When there is a new version, **Update to …** appears on the left. It gets the new version from the releases on this page, puts it in the
place of the old one and starts it. Your clothes and settings stay as they are.

An update is taken only if

- it is signed with the key of Vice Clothes, for exactly this version and file. That key is not on GitHub.
- its checksum is the one GitHub gives for it.
- it is newer than the version you have, and starts on your PC.

Otherwise nothing is changed. The signature is the `.sig` file of a release (Ed25519). The public key and the text it signs are in
[`own.rs`](../src-tauri/src/own.rs). It does not replace a Windows publisher certificate, which this program does not have.

## Your clothes and the archive

![The archive](screenshots/library.png)

| Page | What is on it |
| --- | --- |
| **Your clothes** | The pieces that the game of your target has the next time you play |
| **Archive** | Your saved outfits. They are only in the game once you add them |

- **Add files** in the archive takes `.asi` and `.clothing` files, also from others. You can drop them on the window, too.
- **Add to game** moves the selected pieces from **Archive** to **Your clothes** once installation succeeds.
- **Archive** on a piece in your clothes takes it out of the game and keeps it.
- **Several at once:** tick the box in the corner of each piece, or **Select all**. Above the pieces you can then export, archive, add or
  delete all that are selected. A right click on one of them offers the same.
- **Archive**, when a new piece is ready, saves it without adding it to the game.

The archive is the same for all targets.

A game has 60 **slots**, and the top of **Your clothes** shows how many are used. A piece takes one, and one for men and women takes
two. The archive has no limit, because the game does not load it. It is in `%LOCALAPPDATA%\Vice Clothes\library`.

### Demo outfits

[Harbor](../../../releases/download/v1.2.0/Harbor.clothing) and [Midnight](../../../releases/download/v1.2.0/Midnight.clothing) are two sets with one
piece for every blank ([picture](screenshots/demo-outfits.png)). Download one, drop it on the **Archive** page, and choose **Add to game**
on single pieces, or **Select all** and **Add to game** for the set. A whole set takes a few minutes and 39 of the 60 places, so only one set fits at a time.

## Make a piece

1. Choose **New piece**.
2. Pick a garment. Choose a type from the list, or write a part of its name in the search. The first of each type is a
   [blank](#blanks-and-patterns) with nothing on it. The others have prints of the game that you replace. Then pick a color.
3. In the step **Garment** below, a blank can have a [pattern or color](#blanks-and-patterns) of its own.
4. Put your [design](#the-design) on it in the step **Design**.
5. Set its [name, price and stores](#name-price-and-stores) in the step **In the shop**.
6. Choose **Add to game**, or **Archive**. The line on the left of the buttons says what is still missing, and takes you there.

Drag the preview to turn it, and switch between **Men** and **Women**.

## The design

![A crest made from layers](screenshots/design.png)

A design is made of layers, as in an emblem editor. Add as many as you like, and change each one at any time.

- **Shapes:** over a hundred, from squares, stars and shields to arrows, badges and symbols, with a search.
- **Letters:** letters and numbers one by one, or a whole text with **Add text**, in many fonts. **Spacing** and **Bend** set them wider or in an arc.
- **Textures:** stripes, camouflage, carbon, knit and more. **Fill** says what: the selected **Layer**, the whole **Section**
  that is open, such as the front or a sleeve, or the whole **Garment**. The fill of a section lies below all its layers.
- **Add picture:** PNG, JPEG, WebP, GIF, BMP and AVIF. You can also **Paste** a copied one, or drop a file on the window. **Remove
  background** takes away a background of one color. About 1000 × 1000 pixels look best.

**Color** is plain, a fade, a glow or a texture. Each layer can have an outline and be see-through, and **Cut layer** uses it as a
hole in the layers under it.

### Layers

Drag a row to put it above or below others. The eye hides a layer, the lock keeps it from being moved. Select several with Shift, or drag a
frame around them, and **Group** keeps them together. The right mouse
button opens a menu for a layer, the print or a texture.

| Key | What it does |
| --- | --- |
| Ctrl+Z, Ctrl+Y | Undo, redo |
| Ctrl+C, Ctrl+V, Ctrl+D | Copy, paste, duplicate |
| Ctrl+A, Ctrl+G | Select all, group |
| Arrow keys, with Shift | Move a little, a little more |
| [ and ] | One layer down, up |
| Delete, Esc | Remove, select nothing |
| Ctrl and the mouse wheel | Zoom |
| Shift while dragging | Straight, or turned in steps of 15° |
| Alt while dragging | Do not snap |

### Where it goes on the garment

The program measures each garment, so sizes and distances are in centimeters on the cloth.

- **Places** such as **Chest**, **Left chest**, **Name**, **Number**, **Thigh** or **Down the sleeve** put the selection there in a fitting size. Every garment has
  its own. Left and right are those of the person who wears it.
- The dashed line is the middle of the garment. With **Snap** on, layers hold at it, at the edges of the cloth and at each other.
- **Align to** says what the buttons for left, middle, right, top and bottom use: the **Garment**, the whole **Print area**, or the
  **Selection**.
- **Mirror** makes a copy with the same distance from the middle. **Copy to…** puts it on another part, for example from one
  sleeve to the other.
- Some garments pull their print in one direction. What you add is made higher or lower for that, so that a circle stays round.

On the game's own garments, the faint picture behind your design is the game's print. What you put in its place is there on the garment. **Size
on the garment** makes the whole print larger or smaller.
Some garments have more than one print. For each you can choose **Your print**, **The game's print** or **No print**. If men and women should
have different prints, tick **Men and women have different prints**.

## Blanks and patterns

![The blanks in the list](screenshots/blanks.png)

![A pattern in the editor](screenshots/pattern.png)

A **blank** has no print of the game on it, and the whole garment is yours. There is one for every type of clothing, and for some types
two or three. **White** and **Black** are the color of the lining and the small parts that cannot be printed.

- **Pattern:** one color, stripes, hoops, diagonal stripes, checks, a texture or your own picture.
- **Colors:** up to 12 bands, each with its own width in centimeters. **Move** shifts the pattern.
- **Collar, sleeve ends and sleeves** can have one color each. **Strip behind the sleeves** hides where the pattern of the sleeves and the
  body meet. Only what the garment has is there to choose.
- **My own picture** repeats over the garment. Use a picture whose edges fit together.

In the step **Design** you put shapes, text and pictures on each place: on a T-shirt the **Front**, **Back**, **Right sleeve** and **Left sleeve**, on trousers
each leg, on a cap the **Front**, **Sides** and **Brim**. Left and right are those of the person who wears it.

On shoes and on the sides of a cap, the left and the right one share one print. The other side shows it mirrored, so words are only right
on one of them. The program says so where it is the case.

If you choose another blank, your pattern stays, and so do the designs whose place both have.

![A number on the back](screenshots/text.png)

## Paint a garment in another program

![A painted template in the editor](screenshots/painted.png)

Every blank can be saved laid flat, painted in any program that opens pictures, and loaded again.

1. Choose a blank. If you want a pattern to paint on, set it first: the template has it. Your design stays in the editor and is not in it.
2. Under **Paint it yourself**, choose **Save template**. You get a square PNG with 2048 pixels on each side.
3. Paint it. Each piece has a line around it and a name beside it, and the arrow points to the top of the piece. You can paint over the
   lines and names: only what is on the cloth is used.
4. Save it as PNG, JPG or WebP. Keep it square, and do not crop, move or turn anything.
5. Choose **Load template**. The preview shows it at once, and your design goes on top.

**Unpainted parts** is the color of the lining and of everything that you left transparent.

Men's and women's garments are cut differently, so each has its own template. **Men** and **Women** below the preview say which one you save
and load, and a file with that word in its name goes to the right one by itself. If you paint only one, the other gets your paint on the
pieces that both have, and the one color on the rest.

A painted template fits only the blank it was made from. On another blank you start again with its own template. The clothes in the game
have 1024 pixels on each side, so very fine lines get softer.

## Name, price and stores

![Name, price, category and stores](screenshots/shop.png)

The **category** is the shelf in the shop. Normally every store with this category sells your piece. With **Only these
stores** you decide. The names are those of the stores in your game.

With **Unlock automatically in wardrobe** you don't have to buy the piece. It is in the wardrobe a few seconds after you start to play the
person it is for. The other person gets theirs when you switch.

Choose **Add to game**. This takes up to a minute, and the line below the bar says what is done now. The piece is in the shops the next time you play.

## Change or remove a piece

**Edit** opens a piece again with everything you did. It stays the same item, so a piece you bought stays bought.

**Delete** takes it out of the shops and the wardrobe and deletes its design. Before that, put on something else in the game and save. If
you may want it again, choose **Archive** instead.

## Clothes from other mods

Below your own pieces, **From other mods** shows what other mods in the target add or change. It is read again when one of them changes.

- **They work together.** Your clothes are added to theirs. When another mod comes, changes or goes, yours are matched to it the next time
  you start Vice Clothes. After installing a mod, start Vice Clothes once before you play.
- **Import** is for an `.asi` with clothes from Vice Clothes. Its pieces become yours, and the file moves to `plugins\.disabled`, because
  only one such file or your own clothes can work in a folder.
- **Also installed** are mods that add clothes with a plugin of their own. What they add only shows in the game.
- Their items use some of the 60 slots, too.

Found are mods for VISE and those of ViceRPF's mod loader. New 3D models are not shown. Ask the maker before you share a copy.

## Export and import

![The export window](screenshots/export.png)

**Export** is on each piece. To put more than one in the same file, select them first.

| File | For | How to use it |
| --- | --- | --- |
| **Standalone mod** (`.asi`) | Playing. It has everything in it and works without this program | Put it in the `plugins` folder your game runs with. In LarpMoreBetter it is `bin\plugins` |
| **Editable file** (`.clothing`) | Changing the pieces, a backup, another PC. Only this program opens it | **Import** it in Vice Clothes |

**Import** takes both kinds and puts them in the game of your target. In the archive, **Add files** only keeps them. If a piece is there already, you choose: replace it, or keep both.

For an `.asi` with clothes:

- VISE 0.9.10 or newer has to be there, and the game has to be the same version as the one it was made with.
- Keep a name like `Clothes - My clothes.asi`. It has to come before `vise-textures.asi` in the alphabet, or the clothes only show from the
  second start on.
- Use one per folder, and not in a folder that has clothes from this program. To put two together, import both and export them as one.
- To take it out, move the file away. What it wrote into `mods` is listed in `mods\clothes\pack.txt` and can be deleted.

An exported file holds tables made from the game's own, not only your prints.

## After a game update

1. Start Vice Clothes. It reads the game again.
2. Open one of your pieces with **Edit** and save it. This makes the tables for the new version, for all your clothes.
3. Export your `.asi` files again.

Until then the clothes stay off, and the game runs without them.

## Without internet

Only the first start needs internet, for ViceRPF. Without it the program says so and goes on by itself when the internet is back.

For a PC without internet, download `vicerpf-v…-windows-x64.zip` from the [ViceRPF releases](https://github.com/0x000NULL/vicerpf/releases) on
another PC. Put it beside `Vice Clothes.exe` as it is, and start the program. The same works for VISE.

## If something does not work

| What you see | What to do |
| --- | --- |
| The piece is not in the shop | Look at its stores and category with **Edit**. Restart the game after a change. Check that **Tools** shows VISE 0.9.10 or newer. |
| No clothes at all | Look for `Vice Clothes` in VISE's log. It says why they are off, for example because of another version of the game. |
| "… is broken, or made for another version of the game" | A file of another mod cannot be read. Update that mod or take it out. |
| "Your clothes do not go together with …" | Take that mod out, and save one of your pieces again. |
| Another mod's clothes are gone, or yours | Start Vice Clothes once. It matches yours to the other mods. |
| "Vice Clothes cannot write in its own folder" | Move the program out of a protected folder such as `Program Files`, and update again. |
| "This update is not signed…" | Do not install that version by hand either. Please report it. |
| "GitHub cannot be reached" | See [Without internet](#without-internet). |
| The target is not in the list | **Choose another folder…**, and choose the folder of your runner. **Which folder?** says how to recognize it. |

## Where everything is, and how to remove it

The program is one file and installs nothing. Its data is in `%LOCALAPPDATA%\Vice Clothes`: settings, ViceRPF, what was read from the
game, the archive, the clothes without a target, and what a tool update replaced.

In the folder of the target (`bin` in LarpMoreBetter) your clothes are:

- `mods\clothes`, with the designs
- `mods\textures\clothes-*.dgtex`, the prints
- three tables below `mods\platform`. If another mod had its own there, that is kept in `mods\clothes\others` and comes back when you
  delete your last piece
- `plugins\CustomClothes.asi`, which puts them in the shops

To remove everything, use **Select all** and **Delete**, then delete `plugins\CustomClothes.asi`, `Vice Clothes.exe` and the data folder.
