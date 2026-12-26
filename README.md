# Intermission (PF2e)

**Alpha, very much in progress.** It works, but expect rough edges, and keep it out of a world you care about. Foundry VTT 14 and Pathfinder 2e 8.7.2 or later. English and French.

The days between two missions, as a simple list: each character's activities with the days they take (« Earn income
2/7 days »), a button for the check, and, folded away, what everything costs against the party's money.

**[Try it step by step](https://cyrilfrancois.github.io/foundryrealm/quickstart.html#inter)** · [Roadmap](https://github.com/CyrilFrancois/foundryrealm/blob/main/ROADMAP.md)

## Install
In Foundry's **Setup** screen → **Add-on Modules** → **Install Module**, paste this in « Manifest URL », then **Install**:

```
https://github.com/CyrilFrancois/foundryrealm-intermission/releases/latest/download/module.json
```

Then in the world: **Game Settings → Manage Modules**, tick **Intermission (PF2e)**, save. Foundry may suggest the two sister modules:
they are optional, untick them if you do not want them. Try it in a separate test world first.

## Installation (français)
Écran **Configuration** → **Modules complémentaires** → **Installer un module** : collez l'URL ci-dessus, puis
**Installer**. Dans le monde : **Paramètres du jeu → Gérer les modules**, cochez **Intermission (PF2e)**. Les deux autres modules
proposés sont facultatifs. À essayer d'abord dans un monde à part.

## What it does
- The GM sets the number of days; each player plans activities for their own character.
- Rules prices and days for the usual downtime activities; the GM can change any price, duration or DC, and invent
  activities.
- NPCs offer services (forge, potions, spells, errands), paid from the party's reserve.
- The GM confirms and pays, one activity at a time; « Undo and refund » gives the coins back.
- Scrolls that were paid for and succeeded go into the character's inventory.

Characters must be in the party folder of the Actors tab. The module keeps its data in flags on those actors.

## With the other modules
It needs neither of them. When they are active in the same world:
- [foundryrealm](https://github.com/CyrilFrancois/foundryrealm): realm map, hex scenes, voxels
- [foundryrealm-scrolls](https://github.com/CyrilFrancois/foundryrealm-scrolls): a « Craft a Scroll » button

« Craft a Scroll » gains « Add to the intermission », and a FoundryRealm building card shows the NPCs who work there.

## For other modules
`game.modules.get("foundryrealm-intermission").api`: `list(character)`, `services({building})`, `plan(request)`,
`remove(id)`, `roll(id)`, `link(npc, building)`, `open(target)`, `onChange(fn)`. The hook
`foundryrealm-intermission.ready` hands over the same object.

## Known limits
- The window is plain for now; a look closer to Foundry's own is on the roadmap.
- Bought items other than scrolls do not go into an inventory yet.

## Licence
MIT, see `LICENSE`.
