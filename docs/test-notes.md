# Working notes

Written while the project was being built, before the recorded win of 2026-12-24. For setup and start, use the main README. Folders such as `backups/`, `arena/` and `server/` are mentioned here but are not part of this repository.

## Notes

Status before the recording: in the practice world both AIs killed the Ender Dragon, starting from empty hands. One full two-AI win so far.

## The win in the practice world (2026-12-23 22:50 to 2026-12-24 05:49, about 7 hours)

- Both AIs (gemma4:12b, local) chose what to do next. Nobody was given items or moved, and no saved copy was loaded. The server was restarted once, at 00:46, to switch on keep_inventory.
- 12 deaths (Atlas 8, Blaze 4). Since 00:46 they keep their items when they die.
- Atlas opened the End portal, shot the crystals and struck 18 blows at the dragon. Blaze came in for the last part and struck 4.
- During the game bugs were fixed and the AIs' programs restarted, in the same world. A run without anybody watching over it has not been shown.
- Before that a solo test bot (fixed checklist, no AI model) also killed the dragon from empty hands.
- The world is kept in `backups/dragon-win-two-ais`. A win every time is not proven.

| Path | What it is |
|---|---|
| `config/settings.json` | Our settings. They override Mindcraft CE's `settings.js` |
| `config/atlas.json` | Agent 1: name and local model |
| `start-agent.ps1` | Starts the agent(s) once a server is running |
| `start-server.ps1` | Starts the private server (type `stop` in its window to save and close) |
| `server/` | Minecraft 1.21.11 server and world, reachable only from this PC |
| `tests/check-setup.mjs` | Checks the settings and makes one real model request |
| `tests/ask-agent.mjs` | Sends a running agent a request and shows its real inventory before and after |
| `tests/skills-test.mjs` | Gives tasks (`basics`) or a goal (`goal 360`) and checks the real position and inventory |
| `tests/decisions.mjs` | Measures how often the model picks the right next step |
| `tests/arena.mjs` | Runs the skills test in a separate practice world (`arena/`): same seed, daytime, no monsters |
| `tests/action-rate.mjs` | Measures how often the model acts instead of only talking |
| `modules/act_not_talk.js` | Our add-on: asks again when the model only talks, repairs its history, corrects misleading crafting errors |
| `backups/` | Old copies of Atlas's memory from earlier tests |
| `logs/` | One log per run |
| `mindcraft-ce/` | Mindcraft CE, unmodified, commit e669219. Agent memories are saved in its `bots/` folder |

Versions: Node.js 22.24.0, Ollama 0.40.25, model `gemma4:12b` for both AIs, Minecraft 1.21.11.

Run these in PowerShell from this folder:

    node tests/check-setup.mjs
    powershell -ExecutionPolicy Bypass -File start-server.ps1
    powershell -ExecutionPolicy Bypass -File start-agent.ps1

Rules: everything stays on 127.0.0.1, `allow_insecure_coding` stays false, no cloud models.
Do not run `npm audit fix` in `mindcraft-ce`: it can change versions that CE's patches depend on.

## Test results (Phase 5, 2026-12-22, checked against real inventory and position)

| Run | Result |
|---|---|
| Single orders, daylight, qwen3.5:9b | 2 of 8 in time: walk 36 blocks, craft sticks. It made a wooden pickaxe too, but after its time limit. No stone mined |
| Goal "sword, axe, furnace, cooked meat", 6 minutes | 2 of 4: furnace and stone sword, then killed by a zombie at night. It started with a stone pickaxe |
| Earlier run from an empty inventory | Reached a stone pickaxe, over several orders |

Known problems: keeps working past the order it was given, often fails to gather blocks ("took too long to decide path"), cannot survive a night.

### Model comparison in the practice world (one valid run each)

| | qwen3.5:9b | gemma4:12b |
|---|---|---|
| Decision test, right or sensible | 24 of 40 | 33 of 40 |
| Basic orders | 7 of 8 | 7 of 8 |
| Goal from nothing: stone sword, stone axe, furnace, cooked meat | 4 of 4 in 319 s | 4 of 4 in 273 s |
| VRAM free with the model loaded | 7.0 GB | 4.8 GB |

Compare again with: `node tests/arena.mjs gemma4:12b goal 360`

At that time Atlas used `qwen3.5:9b`; since the objective mode both use `gemma4:12b`. On 2026-12-22 `gemma4:12b` crashed on all 7 load attempts ("CUDA error: shared object initialization failed")
while Rocket League was running, although it had loaded fine earlier; `qwen3.5:9b` loaded 3 of 3 times in the same conditions. The cause is not proven.

## Recording (two AIs, you as spectator)

World: seed 1005 (forest start), created 2026-12-22. The first world and the AIs' old memories are in `backups/world-2026-12-22`.

1. `powershell -ExecutionPolicy Bypass -File start-server.ps1`
2. In a second window: `powershell -ExecutionPolicy Bypass -File start-agent.ps1`
3. Minecraft 1.21.11 > Options > Resource Packs > MindcraftSkins, then Multiplayer > Direct Connection > `localhost`.
   Everyone who is not an AI becomes a spectator (data pack `server/world/datapacks/recording`).
   Mouse wheel = flying speed. Press 1 = list of players to teleport to. The camera follows the AIs by itself (tools/camera.mjs): it changes AI every 20 seconds, or at once when the other one gets hurt.
   Shift = fly freely. Then type in the game: `/trigger camera` = follow again, `/trigger camera set 2` = stay with Atlas, `/trigger camera set 3` = stay with Blaze.
   Start Minecraft with the launcher entry "AI Recording" (1.21.11, own settings in recording-client, skins already on), then Multiplayer > Direct Connection > localhost.
   The world stays in the morning until an AI joins for the first time. Camera test without AIs: `node tests/camera.test.mjs` (add `demo` to look at it).
4. `node tools/give-goal.mjs` gives both the mission. `node tools/give-goal.mjs stop` stops them.
5. In another window: `node tools/voices.mjs` reads their chat aloud, each with its own voice. Test: `node tools/voices.mjs test`.
   Voices, speed and pitch: `config/voices.json`. The program has no window of its own to capture, so record **Desktop Audio**.
6. Record in Streamlabs Desktop: Game Capture of Minecraft + Desktop Audio + your microphone, REC button.
   F1 in Minecraft hides the screen texts, the chat included; the voices go on.

### Objective mode (since 2026-12-22)

Both AIs use gemma4:12b and have no personality any more, only the objective: kill the Ender Dragon. The old personas are in `backups/atlas-personality.json` and `backups/blaze-personality.json`.
`modules/route.js` shows them a checklist read from their real inventory and gives them the tool getItem, which gets an item with everything it needs. The AI decides what to get and when; getItem does the steps. It knows all blocks within 64 blocks, also hidden ones, as Mindcraft's own mining does.
The checklist goes up to the dragon. Stronghold and End portal are in `modules/end.js`, the dragon fight in `modules/dragon.js`. Whoever is first at the open portal waits up to 90 minutes for the other one.
Items stay with the AIs when they die (game rule keep_inventory, on in the practice world and in the real one).

The Nether part is in `modules/nether.js` (water, obsidian, portal, there and back) and `modules/nether_hunt.js` (fortress, blaze rods, warped forest, ender pearls). The AI uses it through getItem: obsidian, nether, overworld, blaze_rod, ender_pearl, ender_eye.
- It digs its own tunnel and bridges, and puts up a one-block fort: open at the feet, closed at head height. Endermen and wither skeletons are too tall to reach in.
- In the Nether it does its own fighting and healing; Mindcraft's reflexes rest there.
- It searches square by square (432 blocks, nearest first: the game puts one fortress or one bastion in each). The AIs take different squares. Finding the fortress can take ten minutes or more.
- Both AIs share the places they found (portal, blazes, warped forest) in `mindcraft-ce/bots/road.json`.
- Tests: `bash tests/nether.sh blaze_rod:7 660 1005 2 -330 75 208` (item, seconds, seed, slot, start place in the Nether). `KIT=iron_sword:1,... node tests/arena.mjs gemma4:12b road 900` starts both AIs with things in hand. `node tests/locate.mjs seed` tells where structures are, for tests only.
gemma4:12b needs about 9 GB of graphics memory: close other big games. It crashed while Rocket League was running. To go back, put qwen3.5:9b in `config/atlas.json` and `config/blaze.json`.
Tests: `node tests/route.test.mjs iron_pickaxe:1,shield:1 600 1005` (no AI, items : seconds : seed), `node tests/arena.mjs gemma4:12b road 780` (both AIs, the real mission, practice world).

Names: change `name` in `config/atlas.json` / `config/blaze.json`, and the other AI's name wherever it appears in both files.
Skins: put a 64x64 skin at `skins/<name>.png`. After either change run `node tools/setup-look.mjs`, restart the server, press F3+T in Minecraft.

| File | What it does |
|---|---|
| `modules/survive_night.js` | Tools takeShelter and digOut, and the warning at dusk |
| `modules/quick_notes.js` | Runs small side requests without thinking, so the AIs wait less for each other |
| `tools/setup-look.mjs`, `tools/give-goal.mjs` | Names and skins; the mission |
| `tests/arena.mjs <model> night / cave / duo` | Practice-world tests of shelter, escape and teamwork |

Results 2026-12-22 (one run each): night with 5 extra monsters: alive, sealed in, 20 health. Buried 12 blocks deep without tools: out in 178 s.
Duo, 200 s: they agreed on roles, 28 game actions, wooden pickaxe and 50 cobblestone, nobody died; the shared goal (2 stone pickaxes, 2 swords, furnace) was not finished.

| `modules/open_talk.js` | The AIs talk like on a radio: no one stops working or waits for an answer, and all of it is in chat |
| `tools/voices.mjs` | Reads the chat aloud with Windows' own offline voices |

Talk test (170 s): 8 lines spoken, nobody waited. Atlas gathered nothing in that run (trouble reaching wood); Blaze reached a wooden pickaxe and 11 cobblestone.
