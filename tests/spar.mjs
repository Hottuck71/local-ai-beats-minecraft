// Practice fights on a stone floor high in the air: every round the same foes come, the bot is well again and its pockets are full.
// FAR=3 lets them begin that close (8 without it). ROOF=3 puts a ceiling that many blocks up, as in a fortress.
// SPAR=over fights the way it does in the Overworld.
// Usage: node tests/spar.mjs slot rounds seconds foe,foe,...    for example: node tests/spar.mjs 3 8 25 wither_skeleton,magma_cube
import { spawn } from 'node:child_process'; import path from 'node:path'; import { fileURLToPath } from 'node:url';
const [slot = '3', rounds = '8', each = '25', foes = 'wither_skeleton'] = process.argv.slice(2), y = 200, sword = '{equipment:{mainhand:{id:"minecraft:stone_sword",count:1}}}';
const start = [`forceload add 84 84 116 116`, 'sleep 3', `fill 88 ${y - 1} 88 112 ${y - 1} 112 stone`, `fill 87 ${y} 87 113 ${y + 2} 113 stone outline`, `fill 88 ${y} 88 112 ${y + 8} 112 air`, `spawnpoint @BOT 100 ${y} 100`, `tp @BOT 100 ${y} 100`, 'gamerule spawn_mobs false', 'time set 18000', 'gamerule keep_inventory true'];
const later = [], far = Number(process.env.FAR ?? 8), roof = Number(process.env.ROOF ?? 0);
for (let i = 0; i < Number(rounds); i++) {
    const t = 12 + i * Number(each); // the place is cleared, then the foes come from eight to eleven blocks away
    for (const c of ['kill @e[type=!player]', `fill 88 ${y} 88 112 ${y + 8} 112 air`, `fill 88 ${y - 1} 88 112 ${y - 1} 112 stone`, ...(roof ? [`fill 88 ${y + roof} 88 112 ${y + roof} 112 nether_bricks`] : []), `tp @BOT 100 ${y} 100`, 'effect clear @BOT', 'effect give @BOT instant_health 1 5', 'effect give @BOT saturation 1 5', 'clear @BOT cobblestone', 'clear @BOT shield', 'give @BOT cobblestone 128', 'item replace entity @BOT weapon.offhand with shield', 'say round ' + (i + 1)]) later.push(`${t}|${c}`);
    if (/zombified_piglin/.test(foes)) later.push(`${t + 3}|execute as @e[type=zombified_piglin] run damage @s 1 minecraft:player_attack by @BOT`); // they only come when struck
    if (/enderman/.test(foes)) later.push(`${t + 3}|execute as @e[type=enderman] run damage @s 1 minecraft:player_attack by @BOT`);
    foes.split(',').forEach((foe, k) => later.push(`${t + 2}|summon ${foe} ${[100 + far, 100 - far, 100, 100][k % 4]} ${y} ${[100, 101, 100 + far, 100 - far][k % 4]} ${foe === 'wither_skeleton' ? sword : foe === 'hoglin' ? '{IsImmuneToZombification:1b}' : foe === 'pillager' ? '{equipment:{mainhand:{id:"minecraft:crossbow",count:1}}}' : foe === 'magma_cube' ? '{Size:1}' : foe === 'piglin_brute' ? '{IsImmuneToZombification:1b,equipment:{mainhand:{id:"minecraft:golden_axe",count:1}}}' : ''}`.trim()));
}
const env = { ...process.env, SPAR: process.env.SPAR ?? '1', GIVE: 'iron_chestplate:1,iron_leggings:1,iron_helmet:1,golden_boots:1,shield:1,iron_sword:1,diamond_pickaxe:1,cobblestone:128,cooked_beef:24', CMDS: start.join(';'), LATER: later.join(';') };
const total = 14 + Number(rounds) * Number(each); spawn(process.execPath, [path.join(path.dirname(fileURLToPath(import.meta.url)), 'route.test.mjs'), `spar:${total}`, String(total + 2), '2026', slot], { env, stdio: 'inherit' });
