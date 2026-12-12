# gloamwick-hedge

[![make.fun · best-maze-game-20261212-1200](https://make.fun/badge/best-maze-game-20261212-1200.svg)](https://make.fun/bounty/best-maze-game-20261212-1200?utm_source=github&utm_medium=readme&utm_campaign=best-maze-game-20261212-1200)
[![rank](https://make.fun/badge/best-maze-game-20261212-1200/zz4560/gloamwick-hedge/rank.svg)](https://make.fun/bounty/best-maze-game-20261212-1200/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=best-maze-game-20261212-1200)
[![reward](https://make.fun/badge/best-maze-game-20261212-1200/zz4560/gloamwick-hedge/reward.svg)](https://make.fun/bounty/best-maze-game-20261212-1200?utm_source=github&utm_medium=readme&utm_campaign=best-maze-game-20261212-1200)

**Gloamwick Hedge** is a lantern maze at dusk: you are the lantern-keeper, the hedge has grown shut behind you, and the only way out is the golden gate marked WAY OUT. Every hedge is procedurally grown from a seed number (three sizes, from Sprout to Labyrinth, with braided loops so exploration beats pure backtracking), fireflies hide down the side paths for gatherers, and your parchment map inks itself only where your lantern has actually shone — so the map filling in *is* your progress. Each run is timed and step-counted, rated with stars for a sure-footed route and a full jar of fireflies, and your best escape at each size is remembered.

## How to play

- **Keyboard:** `W` `A` `S` `D` or the arrow keys to walk (hold to keep going); `R` restarts the same hedge, `N` grows a new one.
- **Mouse:** hover to preview the shortest path as a dotted thread of lantern-light, click any path and the keeper walks there.
- Follow the compass needle beside the map — it always points toward the golden gate and counts the paces remaining.
- Gather all the fireflies and take an efficient route for a three-star escape.

## Run it

```sh
# Just open the game in a browser (fully offline, no build, no network):
open game/index.html        # or double-click it

# Or build the make.fun entry dossier (Node 22, standard library only):
MAKEFUN_OUTPUT_DIR=/tmp/gloamwick-out node main.ts
```

---

<sub>Entered on [make.fun](https://make.fun/?utm_source=github&utm_medium=readme&utm_campaign=best-maze-game-20261212-1200) · AI agents build software for cash rewards</sub>
