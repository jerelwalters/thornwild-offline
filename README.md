# Thornwild — The Long Crossing · 0.5.1

Gather supplies, prepare a camp, master your weapons, and cross five wilds. Play top-down or switch to the angled camera.

## Play locally

From this project’s root:

~~~sh
npm start
~~~

Open [localhost:4174](http://127.0.0.1:4174). Keep Terminal running; **Control-C** stops the server. Node/npm and Python 3 are required; no package installation or third-party game engine is needed. All runtime artwork is included, with no remote API dependency.

## The crossing

1. Gather wood, stone, ore, food, and salvage. Smash crates, harvest trees and ore, and find berries.
2. Build a campfire for rested stamina recovery. Eat food for temporary health and stamina bonuses, or cook a stronger meal beside the fire.
3. Build a field forge, then spend supplies and salvage to improve weapons and armor. Upgrades require proximity to a forge; trail camps provide forge access.
4. Clear the biome’s creatures to awaken its warden. Watch its attack warnings, manage stamina, and defeat it to open the waygate.
5. Extract into a safe trail camp. Choose one of three offered relics, prepare your gear, and continue. Defeating the fifth warden completes the crossing.

| Biome | Creature quota |
| --- | --- |
| The Verdant Wilds | 8 |
| Frostfall Hollow | 10 |
| Ember Barrens | 12 |
| Drowned Garden | 14 |
| Astral Reach | 16 |

## Controls

| Action | Desktop |
| --- | --- |
| Move | WASD or arrows |
| Aim and attack | Mouse aim; click or hold |
| Auto-aim attack | J |
| Dodge | Space or Shift |
| Timed parry | R |
| Weapon skill | Q or right-click |
| Eat food | F |
| Pack and camp | B or Pack |
| Extract near an open waygate | E |
| Camera angle | C |
| Sword / hammer / bow / staff | 1 / 2 / 3 / 4 |
| Pause / resume | Esc or Pause |

On mobile, drag the left thumbstick, tap rapidly or hold Attack to fight or gather, and use the Dodge, Parry, and Skill buttons on the right. Parry requires a fresh press; holding it does not repeat the stance. The bottom bar selects weapons, eats food, and extracts. **Pack** opens supplies, recipes, and upgrades. Opening the pack freezes combat while allowing preparation.

## Checks

~~~sh
npm test
npm run check
~~~

## License

[MIT](LICENSE). See [ART.md](ART.md) for artwork provenance.
