// Mindcraft CE add-on. Gives the AI two more tools: takeShelter (dig in, seal the hole, wait for morning) and
// digOut (dig a staircase up to daylight, by hand if need be). At dusk it tells the AI that night is coming.
// The AI decides whether to use them. Edit this file in the modules folder, not the copy in extra_modules.
import { Vec3 } from 'vec3';
import { COMMANDS } from '../src/agent/commands/points.js';
import * as skills from '../src/agent/library/skills.js';

const SIDES = [new Vec3(1, 0, 0), new Vec3(-1, 0, 0), new Vec3(0, 0, 1), new Vec3(0, 0, -1)];
const FALLS = /sand$|gravel|concrete_powder/;
const CAPS = /^(dirt|coarse_dirt|cobblestone|cobbled_deepslate|stone|andesite|diorite|granite|tuff|netherrack|\w+_planks|\w+_log)$/;
const DUSK = 12200, LATE = 22800, REMIND_MS = 60000;
const sleep = ms => new Promise(done => setTimeout(done, ms));
export const cellOf = bot => new Vec3(Math.floor(bot.entity.position.x), Math.floor(bot.entity.position.y + 0.01), Math.floor(bot.entity.position.z));
const at = (bot, pos) => bot.blockAt(pos);
export const solid = (bot, pos) => at(bot, pos)?.boundingBox === 'block';
const liquid = (bot, pos) => /water|lava/.test(at(bot, pos)?.name ?? '');
export const wetNear = (bot, pos) => [pos, pos.offset(0, 1, 0), ...SIDES.map(side => pos.plus(side))].some(p => liquid(bot, p));
const SUNNY = 700; // monsters burn only once the sun is up, some way into the new day
export const isNight = bot => bot.time.timeOfDay >= DUSK || bot.time.timeOfDay < SUNNY;

function checkStop(bot) { if (bot.interrupt_code) throw new Error('stopped'); }

/** Digs one block with the best tool carried, or by hand. Sand and gravel that fall in are dug too. */
export async function open(bot, pos) {
    for (let i = 0; i < 8 && solid(bot, pos); i++) {
        checkStop(bot);
        const block = at(bot, pos);
        if (block.hardness < 0) return false;
        await bot.tool.equipForBlock(block).catch(() => {});
        const watch = setInterval(() => { if (bot.interrupt_code) bot.stopDigging(); }, 200);
        try { await bot.dig(block, true); } finally { clearInterval(watch); }
        if (FALLS.test(block.name)) await sleep(500);
    }
    return !solid(bot, pos);
}

/** Walks to the middle of a cell next to the bot or its own; `up` also jumps one block. */
async function step(bot, cell, up = false) {
    const middle = cell.offset(0.5, 0, 0.5), end = Date.now() + 2500;
    try {
        while (Date.now() < end) {
            checkStop(bot);
            const p = bot.entity.position;
            if (Math.hypot(p.x - middle.x, p.z - middle.z) < 0.18 && bot.entity.onGround) break;
            await bot.lookAt(new Vec3(middle.x, p.y + 1.62, middle.z), true);
            bot.setControlState('forward', true);
            bot.setControlState('sneak', !up);
            bot.setControlState('jump', up && cellOf(bot).y < cell.y);
            await sleep(50);
        }
    } finally { bot.clearControlStates(); }
    await sleep(150);
    return cellOf(bot).equals(cell);
}

/** Whether nothing but air and leaves is over the bot. */
export function underSky(bot, cell = cellOf(bot)) {
    for (let y = cell.y + 2; y < 320; y++) {
        const block = at(bot, new Vec3(cell.x, y, cell.z));
        if (!block) return true;
        if (block.boundingBox === 'block' && !/leaves|_log$/.test(block.name)) return false;
    }
    return true;
}

/** A staircase up, one step at a time, until the sky is open. */
export async function digOut(bot, { max = 90 } = {}) {
    let dir = null, climbed = 0;
    const open_ground = () => underSky(bot) && SIDES.some(side => !solid(bot, cellOf(bot).plus(side)) && !solid(bot, cellOf(bot).plus(side).offset(0, 1, 0)));
    for (let i = 0; i < max && !open_ground(); i++) {
        checkStop(bot);
        const cell = cellOf(bot);
        const order = dir ? [dir, ...SIDES.filter(side => side !== dir)] : SIDES;
        const cells = side => [cell.offset(0, 2, 0), cell.plus(side).offset(0, 1, 0), cell.plus(side).offset(0, 2, 0)];
        const fits = side => solid(bot, cell.plus(side)) && cells(side).every(p => !wetNear(bot, p) && !(at(bot, p)?.hardness < 0));
        const next = order.find(fits);
        if (next) {
            for (const p of cells(next)) if (!await open(bot, p)) break;
            if (await step(bot, cell.plus(next).offset(0, 1, 0), true)) { dir = next; climbed++; } else dir = null;
            continue;
        }
        // nothing to climb on beside the bot (an open cave): go one block sideways
        const over = order.find(side => [0, 1].every(dy => !solid(bot, cell.plus(side).offset(0, dy, 0)) && !liquid(bot, cell.plus(side).offset(0, dy, 0))) && solid(bot, cell.plus(side).offset(0, -1, 0)));
        if (!over) break;
        await step(bot, cell.plus(over)); dir = over;
    }
    const p = cellOf(bot), out = open_ground();
    skills.log(bot, out ? `You are outside at ${p}, after climbing ${climbed} blocks.` : `Climbed ${climbed} blocks to ${p}, but could not go on from there. Water, lava or an open cave is in the way: walk to another place and try again.`);
    return out;
}

/** The nearest cell with solid ground to dig three blocks into, soft ground first when there is no pickaxe. */
function findSpot(bot) {
    const here = cellOf(bot), pickaxe = bot.inventory.items().some(item => item.name.endsWith('_pickaxe'));
    let best = null;
    for (let dx = -8; dx <= 8; dx++) for (let dz = -8; dz <= 8; dz++) for (let dy = 2; dy >= -3; dy--) {
        const cell = here.offset(dx, dy, dz);
        if (solid(bot, cell) || solid(bot, cell.offset(0, 1, 0)) || !solid(bot, cell.offset(0, -1, 0))) continue;
        const shaft = [-1, -2, -3, -4].map(y => cell.offset(0, y, 0));
        if (!shaft.every(p => solid(bot, p) && at(bot, p).hardness >= 0 && !wetNear(bot, p)) || FALLS.test(at(bot, shaft[0]).name)) continue;
        const holes = shaft.slice(1, 3).flatMap(p => SIDES.map(side => p.plus(side))).filter(p => !solid(bot, p)).length;
        const hard = pickaxe ? 0 : shaft.slice(0, 3).filter(p => !/dirt|grass_block|podzol|mud|clay|sand|gravel|snow/.test(at(bot, p).name)).length;
        const score = Math.hypot(dx, dz) + Math.abs(dy) * 2 + holes * 4 + hard * 6;
        if (!best || score < best.score) best = { cell, score };
    }
    return best?.cell ?? null;
}

/** Puts a block in an open cell, against any solid neighbour. */
async function seal(bot, pos) {
    if (solid(bot, pos)) return true;
    const item = bot.inventory.items().find(i => CAPS.test(i.name));
    const side = [...SIDES, new Vec3(0, 1, 0), new Vec3(0, -1, 0)].find(s => solid(bot, pos.plus(s)));
    if (!item || !side) return false;
    for (let i = 0; i < 3 && !solid(bot, pos); i++) {
        checkStop(bot);
        await bot.equip(item, 'hand');
        await bot.placeBlock(at(bot, pos.plus(side)), side.scaled(-1)).catch(() => {});
        await sleep(200);
    }
    return solid(bot, pos);
}

/** `leave`: asked four times a second while it waits; when it says yes, the bot climbs out before morning and 'left' is the answer. */
export async function takeShelter(bot, leave = null) {
    for (const mode of ['unstuck', 'item_collecting', 'torch_placing', 'elbow_room', 'idle_staring', 'hunting']) bot.modes.pause?.(mode);
    for (let i = 0; i < 2 && bot.entity.isInWater; i++) { checkStop(bot); await skills.swimToShore(bot).catch(() => {}); } // one stood in a lake all night, its walls open
    if (!skills.isSheltered(bot)) {
        const spot = findSpot(bot);
        if (!spot) { skills.log(bot, 'No ground here to dig a shelter in: there is water, a cave or a steep edge. Walk about 15 blocks to other ground, then call takeShelter again.'); return false; }
        if (!cellOf(bot).equals(spot)) await skills.goToPosition(bot, spot.x + 0.5, spot.y, spot.z + 0.5, 0);
        checkStop(bot);
        await step(bot, cellOf(bot));
        for (let i = 0; i < 3; i++) {
            const below = cellOf(bot).offset(0, -1, 0);
            if (!solid(bot, below) || wetNear(bot, below) || !solid(bot, below.offset(0, -1, 0))) break;
            if (!await open(bot, below)) break;
            for (let t = 0; t < 20 && cellOf(bot).y > below.y; t++) await sleep(100);
            await sleep(300); // time to pick up the block that dropped
        }
        const cell = cellOf(bot);
        for (const side of SIDES) for (const dy of [0, 1]) await seal(bot, cell.plus(side).offset(0, dy, 0));
        await seal(bot, cell.offset(0, 2, 0));
    }
    const safe = skills.isSheltered(bot), start = Date.now();
    console.log(`[survive_night] ${safe ? 'sealed in' : 'NOT fully sealed'} at ${cellOf(bot)}`);
    if (!safe) skills.log(bot, 'The shelter is not fully closed: carry at least 5 dirt or cobblestone next time.');
    if (!safe && (bot.entity.isInWater || wetNear(bot, cellOf(bot)))) { skills.log(bot, 'This place is too wet to stay in. Go on with your work, or walk to dry ground and call takeShelter again.'); return false; }
    // Fighting or running from something outside would open the closed hole, so those reflexes rest while it is whole.
    const reflexes = ['self_preservation', 'self_defense', 'cowardice', 'aggression'];
    const rest = on => { for (const mode of reflexes) on ? bot.modes.pause?.(mode) : bot.modes.unpause?.(mode); };
    let whole = safe, left = false; rest(whole);
    try {
        while (isNight(bot)) {
            checkStop(bot); if (leave?.(bot)) { left = true; break; }
            const now = skills.isSheltered(bot) && !liquid(bot, cellOf(bot)) && !liquid(bot, cellOf(bot).offset(0, 1, 0));
            if (now !== whole) { whole = now; rest(whole); console.log(`[survive_night] shelter ${whole ? 'closed again' : 'was opened'}`); }
            await sleep(250);
        }
    } finally { rest(false); }
    skills.log(bot, `Waited ${Math.round((Date.now() - start) / 1000)} seconds in the shelter. ${left ? 'Out for a moment.' : 'It is day now.'}`);
    await digOut(bot); if (left) return 'left';
    return safe;
}

/** Runs one of the two as an action of the agent, so that stop and the danger modes still work. */
const asAction = (name, run) => async agent => {
    const result = await agent.actions.runAction(`action:${name}`, async () => {
        try { return await run(agent.bot); } catch (error) { if (error.message !== 'stopped' && !agent.bot.interrupt_code) throw error; }
    }, { timeout: -1 });
    if (result.interrupted && !result.timedout) return;
    return result.message;
};

/** Three pieces of iron or better, a sword and a shield: such a one works on at night, and getItem takes cover itself where it has to. */
const armed = bot => [5, 6, 7, 8].filter(slot => /iron|diamond|netherite/.test(bot.inventory.slots[slot]?.name ?? '')).length >= 3 && bot.inventory.items().some(i => /(iron|diamond)_sword$/.test(i.name)) && [bot.inventory.slots[45], ...bot.inventory.items()].some(i => i?.name === 'shield');
export const ready = bot => armed(bot) && bot.health >= 10;

export default {
    name: 'survive_night',
    about: 'Shelter for the night, a way out of caves, and a warning at dusk',
    setup(ctx) {
        const { agent, bot } = ctx;
        ctx.register(COMMANDS, { name: '!takeShelter', description: 'Survive the night: dig a small hole, close it over your head, wait there until morning and climb out. Needs no items. Not needed with iron armour, an iron sword and a shield: then work on through the night. Use it at dusk or at night.',
            perform: async a => isNight(a.bot) ? await asAction('takeShelter', takeShelter)(a) : 'It is still day. Carry on, and use takeShelter when evening comes.' }, { action: true });
        ctx.register(COMMANDS, { name: '!digOut', description: 'Get out of a cave or hole: dig a staircase up to daylight. Works by hand, without any tool, but slowly.',
            perform: async a => underSky(a.bot) && !SIDES.every(side => solid(a.bot, cellOf(a.bot).plus(side))) ? 'You are already under the open sky.' : await asAction('digOut', digOut)(a) }, { action: true });
        let told = 0;
        const timer = setInterval(() => {
            const time = bot.time?.timeOfDay, action = agent.actions?.currentActionLabel ?? '';
            if (!bot.entity || !(bot.health > 0) || bot.game?.dimension !== 'overworld' || bot.isSleeping) return;
            if (!(time >= DUSK && time < LATE) || Date.now() - told < REMIND_MS || (agent.actions?.executing && /takeShelter|goToBed|digOut/.test(action)) || action.startsWith('mode:') || skills.isSheltered(bot) || (!underSky(bot) && bot.entity.position.y < 55) || armed(bot) || bot.entity.isInWater) return; // nor the well-armed, hurt or not: one was called off with 6 health in the middle of a river, and slain there; half of every day went by in holes; not in the middle of a fight
            // on its way down through the rock it is safe, and getItem looks after the night itself: called off at every dusk, one never got down to the portal
            if (agent.actions?.executing && /getItem/.test(action) && (!underSky(bot) || Date.now() < (bot.goingDown ?? 0))) return;
            told = Date.now();
            console.log(`[survive_night] told ${agent.name} about the night (time ${time})`);
            // A message waits behind the job in hand, which can take minutes: end that job first, as CE does at a death.
            agent.agentSystem?.cancelTask();
            Promise.resolve(agent.actions.stop()).then(() => agent.handleMessage('system', 'It is getting dark and monsters are coming out. They will probably kill you in the open. Unless you are asleep in a bed, call takeShelter now. You can go on with your work in the morning.'))
                .catch(error => console.error('[survive_night]', error.message));
        }, 3000);
        ctx.at('end', () => clearInterval(timer));
    },
};
