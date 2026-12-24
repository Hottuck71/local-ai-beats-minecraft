# Two local AIs beat Minecraft

Two AI agents, **Atlas** and **Blaze**, play Minecraft Java survival together and kill the Ender Dragon. Both run on one gaming PC with a local model (`gemma4:12b` in Ollama). No cloud, no paid API.

It is built on [Mindcraft CE](https://github.com/mindcraft-ce/mindcraft-ce), which is used unmodified. This repository holds the add-ons, settings, camera, voices and tests.

## The recorded win (2026-12-24)

| | |
|---|---|
| Start | New survival world, seed 1005, empty hands |
| Time from the mission to the dragon's death | 4 hours 45 minutes |
| Deaths | Atlas 1, Blaze 2, none in the End |
| Last hit | Atlas |

### What was the AI, and what was code?

- **The AI model decided** what to do next and wrote the chat.
- **Helper code did the detailed work.** The model calls a tool such as `getItem iron_pickaxe`, and the code in `modules/` mines, crafts, builds, travels and fights. It also shows the model a checklist, "Road to the dragon", with the next sensible step.
- **The helper code knows more than a player sees.** It finds blocks behind walls within 64 blocks, as Mindcraft's own mining does.
- **They kept their items when they died** (`keep_inventory` was on).
- **People helped a little.** The AI programs were restarted and the server was restarted once, both for camera and chat changes, and Atlas was told once that the End portal was open. Nobody gave them items or teleported them.
- **A win is not guaranteed.** There was one win in a practice world (about 7 hours, 12 deaths, with bug fixes along the way) and this one in the real world.

## What you need

- Windows 10 or 11
- A graphics card with about 12 GB of memory or more. The model takes about 9 GB. This was only tested on an RTX 5070 Ti (16 GB) with 32 GB of RAM
- Minecraft Java Edition, started once as version **1.21.11** (it brings along the Java that the server uses)
- About 12 GB of free disk space

Close other big games: the model crashed while another game was running.

## Set it up

Open PowerShell and install the three programs, one at a time:

```powershell
winget install --id Git.Git -e
```
```powershell
winget install --id OpenJS.NodeJS.22 -e
```
```powershell
winget install --id Ollama.Ollama -e
```

Then **open a new PowerShell window**. Download this repository (green **Code** button > **Download ZIP**, then unzip it), go into its folder with `cd`, and run:

```powershell
powershell -ExecutionPolicy Bypass -File setup.ps1
```

This gets Mindcraft CE (the exact version used here), the official Minecraft server and the AI model. If something is missing, it stops and says what to do. You can run it again.

## Start it

Each step gets its own PowerShell window, in the project folder.

**1. The server**

```powershell
powershell -ExecutionPolicy Bypass -File start-server.ps1
```

The first time it stops, because of Minecraft's license. Read the [Minecraft EULA](https://aka.ms/MinecraftEULA). If you agree, change `eula=false` to `eula=true` in `server\eula.txt` and start the server again. When it says `Done`, type this in the server window to let the AIs keep their items:

```
gamerule keep_inventory true
```

**2. The AIs**

```powershell
powershell -ExecutionPolicy Bypass -File start-agent.ps1
```

**3. You, as the spectator.** Start Minecraft 1.21.11, choose the resource pack **MindcraftSkins** in Options, then Multiplayer > Direct Connection > `localhost`. Everybody who is not an AI becomes a spectator, and the camera follows the AIs by itself.

| In the game | |
|---|---|
| Shift | Fly freely |
| `/trigger camera` | Follow both AIs |
| `/trigger camera set 2` | Stay with Atlas |
| `/trigger camera set 3` | Stay with Blaze |

**4. Voices (optional).** Reads their chat aloud with Windows' own voices:

```powershell
node tools/voices.mjs
```

**5. The mission**

```powershell
node tools/give-goal.mjs
```

To stop the AIs: `node tools/give-goal.mjs stop`. To close the server, type `stop` in its window, which saves the world.

## Safety

- The server and the control page only listen on this PC (`127.0.0.1`). The server does not check Minecraft accounts, so **do not open it to the internet**. `start-server.ps1` refuses to start if that address is changed.
- AI-written code is never run: `allow_insecure_coding` stays `false`, and `start-agent.ps1` refuses to start otherwise.
- Do not run `npm audit fix` in `mindcraft-ce`. It can change versions that Mindcraft's patches depend on.

## What is in here

| Path | What it is |
|---|---|
| `setup.ps1`, `start-server.ps1`, `start-agent.ps1` | Setup and start |
| `config/` | Settings, the two AIs, their voices, the server settings |
| `modules/route.js` | The checklist and the `getItem` tool |
| `modules/nether.js`, `nether_hunt.js` | Portal, fortress, blaze rods, ender pearls |
| `modules/end.js`, `dragon.js` | Stronghold, End portal, dragon fight |
| `modules/survive_night.js` | Shelter at night, digging out |
| `modules/open_talk.js` | The two talk while they work |
| `modules/act_not_talk.js`, `quick_notes.js` | Make a small model act instead of only announcing things |
| `tools/camera.mjs`, `setup-look.mjs` | Third-person camera, names, skins |
| `tools/voices.mjs`, `give-goal.mjs` | Voices, the mission |
| `tests/` | Checks and practice worlds |
| `docs/test-notes.md` | Working notes and measurements from building it |

To change a name, edit `config/atlas.json` and `config/blaze.json` (the name is also in the other AI's file). For a skin, replace the 64x64 picture in `skins/`. Then run `node tools/setup-look.mjs` and restart the server.

## Lessons from building it

- **A small model chooses well but carries things out badly.** Big, tested tools helped far more than longer instructions.
- **Test each tool without the AI first**, then with it.
- **Small models like to announce things and then do nothing.** Asking again at once, and cleaning that habit out of the history, fixed most of it.
- **Let them talk on the side.** When a conversation could stop the work, the work stopped.

## License

[MIT](LICENSE): you may use, change and share this code if you keep the copyright notice. Minecraft, Mindcraft CE, Ollama and the AI model are not part of this repository and have their own licenses.

## Credits

[Mindcraft CE](https://github.com/mindcraft-ce/mindcraft-ce) and the original Mindcraft (MIT), [Mineflayer](https://github.com/PrismarineJS/mineflayer), [Ollama](https://ollama.com), and Google's Gemma model. The add-on code was written with Claude Code.

Not an official Minecraft product. Not approved by or associated with Mojang or Microsoft.
