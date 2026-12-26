Vice Clothes

Makes clothes for a game in LarpMoreBetter or a compatible runner: the game's
garments with your own prints. They are sold in its shops the next time you play.

This program comes without anything of the game. At the first start it gets
ViceRPF from GitHub and reads the clothes, stores and prints from the game on
this PC, and a bar shows how far it is. That takes about a minute, once. After
a game update it reads the game again. The game's own files are only read.
It finds the usual folders by itself. If not, choose the folder of your runner
as the target, see below.

Only this first start needs internet. Without it the program starts, says so
and goes on by itself when the internet is back. For a PC that has none, get
vicerpf-v...-windows-x64.zip from the page of ViceRPF below on another one and
put it, as it is, beside Vice Clothes.exe. The same works for VISE.

Target:        the folder of your runner, the program your game runs with. The
               shops of that game get the pieces. These runners work:
                 LarpMoreBetter  the folder with lmb.toml and bin in it
                 VODKA           the folder with vodka.exe in it
               It is not the folder of the game, the one with many .rpf files.
               "None" changes no game: the pieces are only in this program,
               for exporting.
Archive        keeps outfits, also those you got as files, out of the game.
               "Add to game" and "Take out" move them.
Tools          installs and updates what the pieces need, from GitHub:
                 VISE     in the target folder         github.com/letilav0/VISE
                 ViceRPF  in this program              github.com/0x000NULL/vicerpf
               It opens by itself if something is missing or too old.
               "Back to ..." undoes the last update.
Update to ...  gets a new version of this program, if there is one. It takes only
               updates signed with the key of Vice Clothes.
Export         writes the pieces you tick to one file:
                 .asi       a standalone mod, works without Vice Clothes
                 .clothing  to change the pieces in another editor
Import         puts the pieces of such files into the target.

An .asi with clothes goes into the plugins folder your game runs with (in
LarpMoreBetter it is bin\plugins). It needs VISE 0.9.10 or newer and nothing else.
  - Keep a name like "Clothes - ...": it has to come before vise-textures.asi
    in the alphabet, else the clothes are only there from the second start on.
  - One per folder, and not in a folder that has pieces from this editor.
    To put two together, import both here and export them as one.
  - At the start of the game it writes its pictures and tables into "mods".
    To take it out, move the .asi away. What it wrote is listed in
    mods\clothes\pack.txt and can be deleted. Do that before a game update.

Close the game before you change something.

License: GPL-3.0-or-later, see LICENSE.txt. It contains the work of others, see
THIRD-PARTY-LICENSES.txt.

On another PC: copy this folder there and start the program. It needs
Windows 10 or 11 with WebView2, which Windows has already as a rule.
What belongs to one PC is not in this folder but in
%LOCALAPPDATA%\Vice Clothes: settings, ViceRPF, what was read from the
game, the archive, pieces without a target (my clothes) and the files that
an update replaced (before). To move pieces to another PC, export them.
