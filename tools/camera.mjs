// The automatic camera, as data pack functions. setup-look.mjs puts them in the world. No mods.
// Each AI gets an invisible camera that floats behind it and is dragged along. The spectator looks through one of them.
// It changes AI every SHOT seconds, or at once when the other one gets hurt. It always stays outside the AI (3rd person):
// in a tight place it comes closer, and closed in on all sides it looks in through the wall. Spectators get night vision, for caves.
// In the game: Shift = fly freely. /trigger camera = follow again. /trigger camera set 2 (or 3) = stay with the first (or second) AI.
const SHOT = 20, DISTANCE = 4.5, SMOOTH = 6, NEAR = 9, CLOSE = 5; // seconds, blocks, ticks, and the least distance in quarter blocks: first choice, tight place

export function cameraFunctions(agents) {
    const n = agents.length, viewers = `@a[${agents.map(a => `name=!${a}`).join(',')},gamemode=spectator]`;
    const each = f => agents.map((name, i) => f(name, i)).join('\n'), steps = Math.round(DISTANCE / 0.25), files = {};
    const open = ['~ ~ ~', '^ ^ ^0.35', '^0.25 ^ ^', '^-0.25 ^ ^', '~ ~0.3 ~', '~ ~-0.3 ~'].map(p => `if block ${p} #recording:see_through`).join(' ');

    files.load = `scoreboard objectives add cam dummy
scoreboard objectives add camera trigger
scoreboard objectives add cam_wait dummy
scoreboard objectives add cam_left minecraft.custom:minecraft.leave_game
scoreboard players reset * cam_wait
execute unless score #mode cam matches 1.. run scoreboard players set #mode cam 1
execute unless score #shot cam matches 0..${n - 1} run scoreboard players set #shot cam 0
scoreboard players set #n cam ${n}
scoreboard players add #t cam 0
${each((_, i) => `scoreboard players set #blocked${i} cam 0\nscoreboard players set #wall${i} cam 0`)}`;

    // Until an AI has joined for the first time, it stays morning, so that setting things up does not use the first day.
    files.tick = `${each(name => `execute if entity @a[name=${name}] run scoreboard players set #begun cam 1`)}
execute unless score #begun cam matches 1 run time set 200
scoreboard players enable ${viewers} camera
execute as ${viewers} if score @s camera matches 1.. run function recording:cam/choose
execute unless score #mode cam matches 9 as ${viewers} if predicate {"condition":"minecraft:entity_properties","entity":"this","predicate":{"type_specific":{"type":"minecraft:player","input":{"sneak":true}}}} run function recording:cam/free
${each((name, i) => `execute as @a[name=${name}] at @s unless entity @e[type=item_display,tag=cam${i}] run summon item_display ~ ~2 ~-3 {Tags:["cam${i}"],teleport_duration:${SMOOTH}}
execute unless entity @a[name=${name}] run kill @e[type=item_display,tag=cam${i}]
execute if entity @a[name=${name}] as @e[type=item_display,tag=cam${i}] run function recording:cam/move${i}`)}
execute as ${viewers} unless predicate {"condition":"minecraft:entity_properties","entity":"this","predicate":{"effects":{"minecraft:night_vision":{}}}} run effect give @s minecraft:night_vision infinite 0 true
execute if score #mode cam matches 1 run function recording:cam/direct
${each((_, i) => `execute if score #mode cam matches ${i + 2} run scoreboard players set #shot cam ${i}`)}
execute unless score #mode cam matches 9 run function recording:cam/show`;

    files.choose = `scoreboard players operation #mode cam = @s camera
scoreboard players set @s camera 0
execute unless score #mode cam matches 1..${n + 1} run scoreboard players set #mode cam 1`;

    files.free = `scoreboard players set #mode cam 9
spectate
tellraw @s {"text":"Free camera. Type /trigger camera to follow the AIs again.","color":"gray"}`;

    files.direct = `scoreboard players add #t cam 1
${each((name, i) => `execute if score #t cam matches 60.. unless score #shot cam matches ${i} as @a[name=${name}] run function recording:cam/hurt${i}`)}
scoreboard players set #tries cam 0
execute if score #t cam matches ${SHOT * 20}.. run function recording:cam/next
${each((name, i) => `execute if score #shot cam matches ${i} unless entity @a[name=${name}] run function recording:cam/next`)}`;

    files.next = `scoreboard players set #t cam 0
scoreboard players add #tries cam 1
scoreboard players add #shot cam 1
scoreboard players operation #shot cam %= #n cam
${each((name, i) => `execute if score #tries cam matches ..${n} if score #shot cam matches ${i} unless entity @a[name=${name}] run return run function recording:cam/next`)}`;

    // The game ignores a camera it has not loaded yet: after joining, a far cut or a new dimension. So those attach again a few times.
    files.show = `execute as ${viewers} if score @s cam_left matches 1.. run scoreboard players reset @s cam_wait
execute as ${viewers} if score @s cam_left matches 1.. run scoreboard players set @s cam_left 0
${each((_, i) => `execute if score #shot cam matches ${i} as ${viewers} at @s unless entity @e[type=item_display,tag=cam${i},distance=..30] run scoreboard players set @s cam_wait 0`)}
scoreboard players add ${viewers} cam_wait 1
${[10, 25, 50, 100, 200].map(t => `execute as ${viewers} if score @s cam_wait matches ${t} run spectate`).join('\n')}
${each((_, i) => `execute if score #shot cam matches ${i} as ${viewers} if entity @e[type=item_display,tag=cam${i}] run spectate @e[type=item_display,tag=cam${i},limit=1] @s`)}`;

    agents.forEach((name, i) => {
        files[`hurt${i}`] = `execute store result score #hurt cam run data get entity @s HurtTime
execute if score #hurt cam matches 1.. run scoreboard players set #t cam 0
execute if score #hurt cam matches 1.. run scoreboard players set #shot cam ${i}`;
        // From the AI's eyes back towards the camera: a bit from above, level (tunnels), steep up or down (stairs). Then the same all round
        // the AI, then closer to it. The first free line of sight wins. None at all for half a second: from behind, through the wall.
        const from = `at @a[name=${name},limit=1] anchored feet positioned ~ ~1.6 ~ facing entity @s feet`, look = `facing entity @a[name=${name},limit=1] eyes`;
        const tries = turns => turns.flatMap(turn => [-20, -2, -42, 35].map(tilt => `scoreboard players set #far cam 0
execute ${from} rotated ${turn} ${tilt} run function recording:cam/ray${i}
execute if score #far cam >= #min cam run return run function recording:cam/found${i}`)).join('\n'), round = [0, 90, 180, -90, ...[30, -30, 60, -60, 90, -90, 120, -120, 150, -150, 180].map(turn => `~${turn}`)]; // straight along the blocks first: tunnels
        files[`move${i}`] = [NEAR, CLOSE].map(min => `scoreboard players set #min cam ${min}\n${tries(['~', ...round])}`).join('\n') + `
execute if score #blocked${i} cam matches ..9 run scoreboard players add #blocked${i} cam 1
execute if score #blocked${i} cam matches 10.. run scoreboard players set #wall${i} cam 1
execute if score #wall${i} cam matches 1 run return run function recording:cam/wall${i}
execute at @s run tp @s ~ ~ ~ ${look}`;
        files[`found${i}`] = `execute if score #blocked${i} cam matches 1.. run scoreboard players remove #blocked${i} cam 1
execute if score #blocked${i} cam matches 0 run scoreboard players set #wall${i} cam 0
execute if score #wall${i} cam matches 1 run function recording:cam/wall${i}`;
        files[`wall${i}`] = `execute ${from} rotated ~ -30 positioned ^ ^ ^3 run tp @s ~ ~ ~ ${look}`;
        files[`ray${i}`] = `execute positioned ^ ^ ^0.25 ${open} run scoreboard players add #far cam 1
execute positioned ^ ^ ^0.25 ${open} if score #far cam matches ..${steps - 1} run return run function recording:cam/ray${i}
execute if score #far cam >= #min cam run tp @s ~ ~ ~ facing entity @a[name=${name},limit=1] eyes`;
    });
    return files;
}
export const seeThrough = { values: ['#minecraft:replaceable', '#minecraft:flowers', '#minecraft:saplings', '#minecraft:crops', 'minecraft:torch', 'minecraft:wall_torch', 'minecraft:ladder', 'minecraft:leaf_litter', 'minecraft:brown_mushroom', 'minecraft:red_mushroom', 'minecraft:sugar_cane'].map(id => ({ id, required: false })) };
