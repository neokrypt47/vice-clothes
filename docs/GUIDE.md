# Usage guide

- [First start](#first-start)
- [Target: where your clothes go](#target-where-your-clothes-go)
- [Tools](#tools)
- [Make a piece](#make-a-piece)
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
the usual folders by itself. If yours is not in the list, take **Choose another folder…**. **Which folder is it?** shows this:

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

**Only in this program** keeps your clothes here and changes no game. Use it to make clothes for exporting. If the program does not
know where the game is, it shows **Choose the game's folder**.

## Tools

![The tools](screenshots/tools.png)

| Tool | What it does | Where it is |
| --- | --- | --- |
| VISE | Shows the clothes in the game and sells them | In the folder of the target |
| ViceRPF | Makes the game's tables for your clothes | In this program's own data |

**Tools** opens by itself when something is missing or too old. Both come from their official GitHub pages, and the download is
checked. **Back to …** undoes the last update.

## Make a piece

1. Choose **New piece**.
2. Pick a garment. Choose a type from the list, or write a part of its name in the search. The first of each type is a
   [blank](#blanks-and-patterns) with nothing on it. The others have prints of the game that you replace. Then pick a color.
3. Choose **Add picture**, or paste one with Ctrl+V. PNG, JPEG, WebP, GIF, BMP and AVIF work. PNG with a clear background is best.
4. Drag the picture to move it and its corners to size it, or use the arrow keys and the sliders. **Turn** rotates it.
   **Remove background** takes away a background of one color.
5. **Add text** has fonts, a color and an outline.
6. Watch the preview. Drag it to turn it, and switch between **Men** and **Women**.

The faint picture behind yours is the game's print. What you put in its place is there on the garment. **Size on the garment**
makes the whole print larger or smaller.

Some garments have more than one print. For each you can choose **Your print**, **The game's print** or **No print**. If men and women should
have different prints, tick the box below the print.

A print looks best with a picture of about 1000 × 1000 pixels.

## Blanks and patterns

![The blanks in the list](screenshots/blanks.png)

![A pattern in the editor](screenshots/pattern.png)

A **blank** has no print of the game on it, and the whole garment is yours. There is one for every type of clothing, and for some types
two or three. **White** and **Black** are the color of the lining and the small parts that cannot be printed.

- **Pattern:** one color, stripes, hoops, diagonal stripes, checks or your own picture.
- **Colors:** up to 12 bands, each with its own width in centimeters. **Move** shifts the pattern.
- **Collar, sleeve ends and sleeves** can have one color each. **Strip behind the sleeves** hides where the pattern of the sleeves and the
  body meet. Only what the garment has is there to choose.
- **My own picture** repeats over the garment. Use a picture whose edges fit together.

Below the pattern you put pictures and text on each place: on a T-shirt the **Front**, **Back**, **Right sleeve** and **Left sleeve**, on trousers
each leg, on a cap the **Front**, **Sides** and **Brim**. Left and right are those of the person who wears it.

On shoes and on the sides of a cap, the left and the right one share one print. The other side shows it mirrored, so words are only right
on one of them. The program says so where it is the case.

If you choose another blank, your pattern stays, and so do the pictures whose place both have.

![A number on the back](screenshots/text.png)

## Paint a garment in another program

![A painted template in the editor](screenshots/painted.png)

Every blank can be saved laid flat, painted in any program that opens pictures, and loaded again.

1. Choose a blank. If you want a pattern to paint on, set it first: the template has it. Pictures and text stay in the editor and are not in it.
2. Under **Paint it yourself**, choose **Save template**. You get a square PNG with 2048 pixels on each side.
3. Paint it. Each piece has a line around it and a name beside it, and the arrow points to the top of the piece. You can paint over the
   lines and names: only what is on the cloth is used.
4. Save it as PNG, JPG or WebP. Keep it square, and do not crop, move or turn anything.
5. Choose **Load painted template**. The preview shows it at once, and pictures and text go on top.

**Inside and where nothing is painted** is the color of the lining and of everything that you left transparent.

Men's and women's garments are cut differently, so each has its own template. **Men** and **Women** below the preview say which one you save
and load, and a file with that word in its name goes to the right one by itself. If you paint only one, the other gets your paint on the
pieces that both have, and the one color on the rest.

A painted template fits only the blank it was made from. On another blank you start again with its own template. The clothes in the game
have 1024 pixels on each side, so very fine lines get softer.

## Name, price and stores

![Name, price, category and stores](screenshots/shop.png)

The **category** is the shelf in the shop. Normally every store with this category sells your piece. With **Only the stores I
choose** you decide. The names are those of the stores in your game.

Choose **Make it**. This takes up to a minute. The piece is in the shops the next time you play.

## Change or remove a piece

**Edit** opens a piece again with everything you did. It stays the same item, so a piece you bought stays bought.

**Remove** takes it out of the shops and the wardrobe and deletes its design. Before that, put on something else in the game and save. If
you may want it again, export it as a `.clothing` file first.

## Export and import

![The export window](screenshots/export.png)

**Export** is on each piece. **Export several** puts more than one in the same file.

| File | For | How to use it |
| --- | --- | --- |
| `.asi` | Playing, without this program | Put it in the `plugins` folder your game runs with. In LarpMoreBetter it is `bin\plugins` |
| `.clothing` | Changing the pieces, a backup, another PC | **Import** it in Vice Clothes |

**Import** takes both kinds. If a piece is there already, you choose: replace it, or keep both.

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
| "Another mod has its own …" | Another mod changes the same table. Only one of them can be used. |
| "GitHub cannot be reached" | See [Without internet](#without-internet). |
| The target is not in the list | **Choose another folder…**, and choose the folder of your runner. **Which folder is it?** says how to recognize it. |

## Where everything is, and how to remove it

The program is one file and installs nothing. Its data is in `%LOCALAPPDATA%\Vice Clothes`: settings, ViceRPF, what was read from the
game, the clothes of **Only in this program**, and what a tool update replaced.

In the folder of the target (`bin` in LarpMoreBetter) your clothes are:

- `mods\clothes`, with the designs
- `mods\textures\clothes-*.dgtex`, the prints
- three tables below `mods\platform`
- `plugins\CustomClothes.asi`, which puts them in the shops

To remove everything, use **Remove** on each piece, then delete `plugins\CustomClothes.asi`, `Vice Clothes.exe` and the data folder.
