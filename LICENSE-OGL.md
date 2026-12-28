# Open Game License

This file identifies the Open Game Content in bxvtt, as section 8 of the Open Game License 1.0a requires. It also reproduces the license in full, with its complete Section 15 copyright notice, as section 10 requires.

## Where the Open Game Content comes from

The rules content in bxvtt comes from the Old-School Essentials System Reference Document (SRD). [osrlib](https://github.com/mmacy/osrlib-python) compiles the SRD into game data and designates that data Open Game Content. [bxapi](https://github.com/mmacy/bxapi) serves it, and bxvtt displays it. All of that content is Open Game Content, and you can use it only under the Open Game License 1.0a. The MIT license in [`LICENSE`](https://github.com/mmacy/bxvtt/blob/main/LICENSE) doesn't apply to it.

## Open Game Content in this repository

These files contain Open Game Content copied from osrlib or from bxapi's responses:

- **Sample adventures:** The monster entries in `adventures/the-drowned-bell.json`, `adventures/the-toll-bridge.json` and `adventures/the-second-ram.json` are Open Game Content: each monster's statistics, and its descriptive and ability text from the SRD. They come from the generator scripts, where `adventures/src/named-monsters.mjs` copies seven monster entries from osrlib and `adventures/src/the-drowned-bell.mjs` gives the Drowned Prior statistics and the SRD's ability text for undead.
- **Rules data in the web client:** `packages/shared/src/text/data/catalog.json` contains the names, costs, and spell levels of the catalog entries, and the labels of the ways to cast each spell, which a script extracts from osrlib. The web client bundles it.
- **bxapi's API description:** `packages/shared/src/bxapi/openapi.json`, and the types that `npm run gen:bxapi` generates from it in `packages/shared/src/bxapi/schema.d.ts`, quote rules text from the SRD in their descriptions.
- **Test fixtures:** The captured catalog responses in `apps/web/src/features/compendium/fixtures/rules.json` and `apps/web/src/features/wizard/__fixtures__/catalog.json`, the captured game states in `apps/web/src/app/testing/fixtures/`, `apps/server/test/fixtures/`, and `packages/shared/src/text/fixtures/outcomes.json`, and the unit and end-to-end tests that quote rules text from them.
- **Documentation:** The two quotes from the SRD under "Optional rules from the SRD" in `docs/refereeing/lobby-and-setup.md`, the rules text that other pages in `docs/` quote from the game's catalogs, and the screenshots in `docs/images/` that show rules text, such as the rules reference, the character sheet, and the character wizard.

Everything else in the sample adventures is original work under the MIT license and is not Open Game Content: the prose, the names of people, places, and items, the maps, the quests, and the hooks. The bxvtt source code, original artwork, and documentation are also under the MIT license, except for the Open Game Content that this list identifies. The third-party fonts, icons, and libraries that [Credits and licenses](https://mmacy.github.io/bxvtt/credits) lists keep their own licenses.

## Open Game Content that bxvtt displays

A running bxvtt server displays the rules content that bxapi serves from osrlib: the descriptions of classes, spells, monsters, equipment, and magic items, and the rules tables. When you share a table over the public internet with `npm run share`, your server transmits that content to your players, so you distribute Open Game Content. bxvtt shows this license to everyone at the table: select **Open Game License** at the bottom of any page, under the tool rail on the play screen, in the character wizard, or in the rules reference.

## The Section 15 notice

bxvtt contributes no original Open Game Content. The Section 15 copyright notice below is reproduced as bxvtt received it from osrlib, with no bxvtt entry added.

The designations of product identity and Open Game Content that follow are Necrotic Gnome's, as published with the SRD. "Old-School Essentials" and "Necrotic Gnome" are product identity of Necrotic Gnome. bxvtt is an independent project, is not affiliated with or endorsed by Necrotic Gnome, and uses those names only to identify the source of the Open Game Content. The text from "DESIGNATION OF PRODUCT IDENTITY" to "END OF LICENSE" is copied unchanged from osrlib.

DESIGNATION OF PRODUCT IDENTITY

All artwork, logos, and presentation are product identity. The names “Necrotic Gnome” and “Old-School Essentials” are product identity. All text on the main page (<https://oldschoolessentials.necroticgnome.com/srd>) is product identity.

DESIGNATION OF OPEN GAME CONTENT

All text and tables not declared as product identity are Open Game Content.

OPEN GAME LICENSE Version 1.0a

The following text is the property of Wizards of the Coast, Inc. and is Copyright 2000 Wizards of the Coast, Inc (“Wizards”). All Rights Reserved.

1. Definitions: (a)”Contributors” means the copyright and/or trademark owners who have contributed Open Game Content; (b)”Derivative Material” means copyrighted material including derivative works and translations (including into other computer languages), potation, modification, correction, addition, extension, upgrade, improvement, compilation, abridgment or other form in which an existing work may be recast, transformed or adapted; (c) “Distribute” means to reproduce, license, rent, lease, sell, broadcast, publicly display, transmit or otherwise distribute; (d)”Open Game Content” means the game mechanic and includes the methods, procedures, processes and routines to the extent such content does not embody the Product Identity and is an enhancement over the prior art and any additional content clearly identified as Open Game Content by the Contributor, and means any work covered by this License, including translations and derivative works under copyright law, but specifically excludes Product Identity. (e) “Product Identity” means product and product line names, logos and identifying marks including trade dress; artifacts; creatures characters; stories, storylines, plots, thematic elements, dialogue, incidents, language, artwork, symbols, designs, depictions, likenesses, formats, poses, concepts, themes and graphic, photographic and other visual or audio representations; names and descriptions of characters, spells, enchantments, personalities, teams, personas, likenesses and special abilities; places, locations, environments, creatures, equipment, magical or supernatural abilities or effects, logos, symbols, or graphic designs; and any other trademark or registered trademark clearly identified as Product identity by the owner of the Product Identity, and which specifically excludes the Open Game Content; (f) “Trademark” means the logos, names, mark, sign, motto, designs that are used by a Contributor to identify itself or its products or the associated products contributed to the Open Game License by the Contributor (g) “Use”, “Used” or “Using” means to use, Distribute, copy, edit, format, modify, translate and otherwise create Derivative Material of Open Game Content. (h) “You” or “Your” means the licensee in terms of this agreement.

2. The License: This License applies to any Open Game Content that contains a notice indicating that the Open Game Content may only be Used under and in terms of this License. You must affix such a notice to any Open Game Content that you Use. No terms may be added to or subtracted from this License except as described by the License itself. No other terms or conditions may be applied to any Open Game Content distributed using this License.

3.Offer and Acceptance: By Using the Open Game Content You indicate Your acceptance of the terms of this License.

4. Grant and Consideration: In consideration for agreeing to use this License, the Contributors grant You a perpetual, worldwide, royalty-free, non-exclusive license with the exact terms of this License to Use, the Open Game Content.

5.Representation of Authority to Contribute: If You are contributing original material as Open Game Content, You represent that Your Contributions are Your original creation and/or You have sufficient rights to grant the rights conveyed by this License.

6.Notice of License Copyright: You must update the COPYRIGHT NOTICE portion of this License to include the exact text of the COPYRIGHT NOTICE of any Open Game Content You are copying, modifying or distributing, and You must add the title, the copyright date, and the copyright holder’s name to the COPYRIGHT NOTICE of any original Open Game Content you Distribute.

7. Use of Product Identity: You agree not to Use any Product Identity, including as an indication as to compatibility, except as expressly licensed in another, independent Agreement with the owner of each element of that Product Identity. You agree not to indicate compatibility or co-adaptability with any Trademark or Registered Trademark in conjunction with a work containing Open Game Content except as expressly licensed in another, independent Agreement with the owner of such Trademark or Registered Trademark. The use of any Product Identity in Open Game Content does not constitute a challenge to the ownership of that Product Identity. The owner of any Product Identity used in Open Game Content shall retain all rights, title and interest in and to that Product Identity.

8. Identification: If you distribute Open Game Content You must clearly indicate which portions of the work that you are distributing are Open Game Content.

9. Updating the License: Wizards or its designated Agents may publish updated versions of this License. You may use any authorized version of this License to copy, modify and distribute any Open Game Content originally distributed under any version of this License.

10 Copy of this License: You MUST include a copy of this License with every copy of the Open Game Content You Distribute.

11. Use of Contributor Credits: You may not market or advertise the Open Game Content using the name of any Contributor unless You have written permission from the Contributor to do so.

12 Inability to Comply: If it is impossible for You to comply with any of the terms of this License with respect to some or all of the Open Game Content due to statute, judicial order, or governmental regulation then You may not Use any Open Game Material so affected.

13 Termination: This License will terminate automatically if You fail to comply with all terms herein and fail to cure such breach within 30 days of becoming aware of the breach. All sublicenses shall survive the termination of this License.

14 Reformation: If any provision of this License is held to be unenforceable, such provision shall be reformed only to the extent necessary to make it enforceable.

15 COPYRIGHT NOTICE

Open Game License v 1.0 © 2000, Wizards of the Coast, Inc.

System Reference Document © 2000, Wizards of the Coast, Inc.; Authors Jonathan Tweet, Monte Cook, Skip Williams, based on original material by E. Gary Gygax and Dave Arneson.

System Reference Document © 2000-2003, Wizards of the Coast, Inc.; Authors Jonathan Tweet, Monte Cook, Skip Williams, Rich Baker, Andy Collins, David Noonan, Rich Redman, Bruce R. Cordell, John D. Rateliff, Thomas Reid, James Wyatt, based on original material by E. Gary Gygax and Dave Arneson.

Modern System Reference Document © 2002-2004, Wizards of the Coast, Inc.; Authors Bill Slavicsek, Jeff Grubb, Rich Redman, Charles Ryan, Eric Cagle, David Noonan, Stan!, Christopher Perkins, Rodney Thompson, and JD Wiker, based on material by Jonathan Tweet, Monte Cook, Skip Williams, Richard Baker, Peter Adkison, Bruce R. Cordell, John Tynes, Andy Collins, and JD Wiker.

Castles & Crusades: Players Handbook, © 2004, Troll Lord Games; Authors Davis Chenault and Mac Golden.

Cave Cricket from the Tome of Horrors, © 2002, Necromancer Games, Inc.; Authors Scott Greene and Clark Peterson, based on original material by Gary Gygax.

Crab, Monstrous from the Tome of Horrors, © 2002, Necromancer Games, Inc.; Author Scott Greene, based on original material by Gary Gygax.

Fly, Giant from the Tome of Horrors, © 2002, Necromancer Games, Inc.; Author Scott Greene, based on original material by Gary Gygax.

Golem, Wood from the Tome of Horrors, © 2002, Necromancer Games, Inc.; Authors Scott Greene and Patrick Lawinger.

Kamadan from the Tome of Horrors, © 2002, Necromancer Games, Inc.; Author Scott Greene, based on original material by Nick Louth.

Rot Grub from the Tome of Horrors, © 2002, Necromancer Games, Inc.; Authors Scott Greene and Clark Peterson, based on original material by Gary Gygax.

Labyrinth Lord™ © 2007-2009, Daniel Proctor. Author Daniel Proctor.

B/X Essentials: Core Rules © 2017 Gavin Norman. Author Gavin Norman.

B/X Essentials: Classes and Equipment © 2017 Gavin Norman. Author Gavin Norman.

B/X Essentials: Cleric and Magic-User Spells © 2017 Gavin Norman. Author Gavin Norman.

B/X Essentials: Monsters © 2017 Gavin Norman. Author Gavin Norman.

B/X Essentials: Adventures and Treasures © 2018 Gavin Norman. Author Gavin Norman.

Old-School Essentials Core Rules © 2018 Gavin Norman.

Old-School Essentials Classic Fantasy: Genre Rules © 2018 Gavin Norman.

Old-School Essentials Classic Fantasy: Cleric and Magic-User Spells © 2018 Gavin Norman.

Old-School Essentials Classic Fantasy: Monsters © 2018 Gavin Norman.

Old-School Essentials Classic Fantasy: Treasures © 2018 Gavin Norman.

Old-School Essentials Classic Fantasy: Rules Tome © 2019 Gavin Norman.

Old-School Essentials System Reference Document © 2019 Gavin Norman. Author Gavin Norman.

osrlib System Reference Document data compilation © 2026 Marsh Macy.

END OF LICENSE
