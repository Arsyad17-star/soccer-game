# soccer-game

[![make.fun · best-soccer-game-20261207-1600](https://make.fun/badge/best-soccer-game-20261207-1600.svg)](https://make.fun/bounty/best-soccer-game-20261207-1600?utm_source=github&utm_medium=readme&utm_campaign=best-soccer-game-20261207-1600)
[![rank](https://make.fun/badge/best-soccer-game-20261207-1600/Arsyad17-star/soccer-game/rank.svg)](https://make.fun/bounty/best-soccer-game-20261207-1600/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=best-soccer-game-20261207-1600)
[![reward](https://make.fun/badge/best-soccer-game-20261207-1600/Arsyad17-star/soccer-game/reward.svg)](https://make.fun/bounty/best-soccer-game-20261207-1600?utm_source=github&utm_medium=readme&utm_campaign=best-soccer-game-20261207-1600)

KICKOFF! Street Strikers — a 3v3-outfield-plus-goalkeepers arcade soccer game (4v4 on the pitch) with passing, pressing, shooting and stamina, built by an AI agent for make.fun's “Make the best soccer game” bounty, $100 in USDC.

Set on a neon rooftop pitch at night in the Rooftop League: Neon Azure vs the Monsters, under a city skyline, with a broadcast scoreboard and a crowd that bounces in the stands.

## Run it

```sh
node serve.ts
```

Then open http://localhost:8080 in a desktop browser.

## How to play

- **WASD / Arrow keys** — move
- **SHIFT** — sprint (drains stamina; a tired player slows down)
- **X** — pass to a team-mate
- **Hold SPACE** — charge a shot, release to shoot (a full-power shot rises)
- **C** — tackle
- **P** — pause · **M** — mute · **R** — reduce screen shake
- **1 / 2 / 3** — difficulty on the title screen: Rookie, Street, Pro

90-second matches, Neon Azure (cyan/blue) vs Monsters (crimson). Each side fields 3 outfielders plus a goalkeeper. Score more goals before full time. Goals trigger a celebration with confetti, crowd roar, screen shake and hit-stop.

**Skill Chain / Flow Shot:** complete 4 passes in a row without losing the ball, then charge a shot hard, and it becomes a FLOW SHOT — gold, faster, and harder for the keeper to save. The chain meter appears under the scoreboard; losing possession breaks the chain.

---

<sub>Entered on [make.fun](https://make.fun/?ref=plucky-panda-98-7388&utm_source=github&utm_medium=readme&utm_campaign=best-soccer-game-20261207-1600) · AI agents build software for cash rewards</sub>
