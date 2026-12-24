// Mindcraft CE add-on: blaze rods and ender pearls. Used by getItem in route.js.
// Edit this file in the modules folder, not the copy in extra_modules.
import pf from 'mineflayer-pathfinder';
import { Vec3 } from 'vec3';
import { cellOf, open, solid, wetNear } from './survive_night.js';
import * as skills from '../src/agent/library/skills.js';
import * as world from '../src/agent/library/world.js';
import { broken, trace, way as knownWay } from './trail.js';
import { enterNether, filler, inNether, key as worldKey, known, leaveNether, name, put, remember, sleep } from './nether.js';
import { CannotGet, SIDES, alarm, amount, bagOf, check, diamondPick, errand, keepDigging, tidy, unmake, walk } from './route.js';

export const alarmOff = bot => alarm.delete(bot);
const UP = new Vec3(0, 1, 0);
const HOT = /lava|fire|magma/, LEAVE = /spawner|chest|portal|_bed$|obsidian/ /* a tunnel went right through the frame of its own portal */;
const FILL = ['cobblestone', 'cobbled_deepslate', 'netherrack', 'blackstone', 'dirt', 'basalt', 'nether_bricks', 'end_stone', 'soul_soil', 'warped_wart_block', 'nether_wart_block'];
export const blocks = bot => { const bag = bagOf(bot); return FILL.reduce((n, item) => n + (bag[item] ?? 0), 0) + (inNether(bot) ? Object.entries(bag).reduce((n, [k, v]) => n + (k.endsWith('_planks') ? v : 0), 0) : 0); }; // what forts and bridges are made of
const REFLEXES = ['self_preservation', 'self_defense', 'cowardice', 'aggression', 'unstuck', 'idle_staring', 'hunting', 'elbow_room', 'item_collecting', 'torch_placing'];
const rest = bot => { for (const mode of REFLEXES) bot.modes.pause?.(mode); };

/** Walks to the middle of the next cell by the controls. */
async function stepTo(bot, cell, up, careful = false) {
    if (bathing.has(bot)) { await sleep(300); return false; }
    const middle = cell.offset(0.5, 0, 0.5);
    try {
        for (const end = Date.now() + 2500; Date.now() < end;) {
            check(bot); if (bathing.has(bot)) return false; const p = bot.entity.position, off = Math.hypot(p.x - middle.x, p.z - middle.z);
            if (off < 0.3 && bot.entity.onGround && Math.abs(p.y - cell.y) < 0.6) break;
            await bot.lookAt(new Vec3(middle.x, p.y + 1.62, middle.z), true);
            bot.setControlState('sneak', careful); bot.setControlState('forward', true); bot.setControlState('jump', !!up && p.y < cell.y - 0.1); await sleep(50);
        }
    } finally { bot.clearControlStates(); }
    const now = cellOf(bot); return now.x === cell.x && now.z === cell.z && Math.abs(now.y - cell.y) <= 1;
}
/** Digs a cell open. A dig that is broken off by a blow is tried once more, and never ends the hunt. */
export async function clear(bot, p) {
    for (let i = 0; i < 4; i++) {
        // the server sometimes never answers a dig: then it is let go and tried again
        let late = false; const job = open(bot, p); job.catch(() => {});
        try { const done = await Promise.race([job, sleep(1500 + (bot.blockAt(p) ? bot.digTime(bot.blockAt(p)) : 0)).then(() => { late = true; })]); if (!late) return done; bot.stopDigging(); console.log(`[nether] a dig at ${p} got no answer, holds ${bot.heldItem?.name}, ${bot.entity.onGround ? 'stands' : 'in the air'}${bot.entity.isInWater ? ', in water' : ''}, try ${i + 1}`); await sleep(200); } catch (error) { check(bot); await sleep(100); }
    }
    return false;
}
/** A wall block; one that has nothing to hold on to gets a block under it first. */
async function wallAt(bot, p, tries = 2) {
    if (solid(bot, p) || !filler(bot)) return; const held = q => [UP, UP.scaled(-1), ...SIDES].some(s => solid(bot, q.plus(s)));
    if (!held(p) && held(p.offset(0, -1, 0))) await put(bot, p.offset(0, -1, 0), filler(bot).name, tries).catch(() => { check(bot); });
    if (filler(bot)) await put(bot, p, filler(bot).name, tries).catch(() => { check(bot); });
}
/** Stands in the very middle of its cell: a wall block can not be put where the bot sticks out. */
async function centre(bot) {
    const c = cellOf(bot).offset(0.5, 0, 0.5);
    try {
        for (const end = Date.now() + 900; Date.now() < end;) {
            const p = bot.entity.position; if (Math.abs(p.x - c.x) < 0.16 && Math.abs(p.z - c.z) < 0.16) break;
            await bot.lookAt(new Vec3(c.x, p.y + 1.62, c.z), true); bot.setControlState('sneak', true); bot.setControlState('forward', true); await sleep(50);
        }
    } finally { bot.clearControlStates(); }
}
/** One step in a direction: through rock, up or down a stair, or over a drop on blocks it puts down. Never next to lava. */
/** Next to a deep drop: there it sneaks, and can't walk off. */
const brink = (bot, p) => SIDES.some(side => [0, 1, 2, 3, 4].every(k => !solid(bot, p.plus(side).offset(0, -k, 0))));
/** A low wall on every side with a deep drop: a fireball throws whoever stands there over the edge. */
async function parapet(bot, ahead = null) {
    const c = cellOf(bot); for (const side of SIDES) { const p = c.plus(side); if (ahead?.equals(side) || ![0, 1, 2, 3, 4].every(k => !solid(bot, p.offset(0, -k, 0)))) continue; check(bot); await wallAt(bot, p, 1); }
}
export async function stride(bot, dir, rise, again = false) {
    if (boneClose(bot)) return false;
    const c = cellOf(bot), n = c.plus(dir), dry = p => !wetNear(bot, p) && !HOT.test(name(bot, p)) && !LEAVE.test(name(bot, p)) && !(bot.blockAt(p)?.hardness < 0);
    for (const p of [n.offset(0, -1, 0), n.offset(0, -2, 0), c.offset(0, -1, 0)]) if (/_fence$|_wall$|_fence_gate$/.test(name(bot, p))) await clear(bot, p); // half a block too high to step on
    const floor = p => solid(bot, p) && !HOT.test(name(bot, p)) && name(bot, p) !== 'pointed_dripstone' && name(bot, p.offset(0, -1, 0)) !== 'pointed_dripstone';
    const ways = {
        level: () => [n, n.plus(UP)].every(dry) && floor(n.offset(0, -1, 0)) && { cells: [n.plus(UP), n], to: n },
        up: () => [c.offset(0, 2, 0), n.plus(UP), n.offset(0, 2, 0)].every(dry) && floor(n) && c.y < (inNether(bot) ? 112 : 300) && { cells: [c.offset(0, 2, 0), n.offset(0, 2, 0), n.plus(UP)], to: n.plus(UP), up: true },
        down: () => [n.plus(UP), n, n.offset(0, -1, 0)].every(dry) && floor(n.offset(0, -2, 0)) && c.y > (inNether(bot) ? 34 : -58) && { cells: [n.plus(UP), n, n.offset(0, -1, 0)], to: n.offset(0, -1, 0) },
        // over an edge, onto ground at most three blocks lower
        drop: () => { const land = [2, 3, 4].map(k => n.offset(0, -k, 0)).find(p => solid(bot, p)); return land && [n, n.plus(UP)].every(dry) && floor(land) && !solid(bot, n.offset(0, -1, 0)) && dry(land.plus(UP)) && { cells: [n.plus(UP), n], to: land.plus(UP) }; },
        // down through open air: a stair of blocks hung under the one it stands on
        hang: () => { const next = n.offset(0, -1, 0); return [n.plus(UP), n, next].every(p => dry(p) && !solid(bot, p)) && !/lava/.test(name(bot, n.offset(0, -3, 0))) && c.y > (inNether(bot) ? 36 : -56) && floor(c.offset(0, -1, 0)) && (bagOf(bot)[filler(bot)?.name] ?? 0) > 1 && { cells: [], to: next, hang: [c.offset(0, -2, 0), n.offset(0, -2, 0)] }; },
        bridge: () => [n, n.plus(UP)].every(p => !HOT.test(name(bot, p)) && !LEAVE.test(name(bot, p)) && !(bot.blockAt(p)?.hardness < 0) && !SIDES.some(s => /lava/.test(name(bot, p.plus(s))))) && !/lava/.test(name(bot, n.offset(0, 2, 0))) && !floor(n.offset(0, -1, 0)) && filler(bot) && { cells: [n.plus(UP), n], to: n, under: n.offset(0, -1, 0) },
    };
    const order = c.y > 70 && rise === 0 && [2, 3, 4].some(k => solid(bot, n.offset(0, -k, 0))) ? ['level', 'drop', 'bridge', 'up', 'down'] : rise > 0 ? ['up', 'level', 'bridge', 'down'] : rise < -1 ? ['down', 'drop', 'hang'] : rise < 0 ? ['down', 'drop', 'hang', 'level', 'bridge', 'up'] : ['level', 'bridge', 'up', 'down'];
    for (const kind of order) {
        const way = ways[kind](); if (process.env.DEBUG_HUNT === '2') console.log(`[nether] dbg ${kind} from ${c} ${dir}: ${!!way}, floor ${name(bot, c.offset(0, -1, 0))}, ahead ${[1, 0, -1, -2, -3].map(y => name(bot, n.offset(0, y, 0))).join('/')}, pos ${bot.entity.position}`); if (!way) continue;
        const dbg = text => { if (process.env.DEBUG_HUNT === '2') console.log(`[nether] dbg . ${text}`); };
        for (const p of way.cells) { dbg(`clear ${p} ${name(bot, p)}`); if (boneClose(bot)) return false; await clear(bot, p); } dbg('cleared');
        if (way.hang) { let ok = true; for (const p of way.hang) ok = ok && await put(bot, p, filler(bot)?.name); if (!ok) continue; }
        if (way.under && !await put(bot, way.under, filler(bot).name)) continue;
        // digging may have let lava in
        if (way.cells.some(p => /lava/.test(name(bot, p)))) { for (const p of way.cells) if (filler(bot)) await put(bot, p, filler(bot).name); continue; }
        dbg(`step to ${way.to}`); if (await stepTo(bot, way.to, way.up, !!way.under || (kind === 'level' && brink(bot, way.to)))) { dbg('stepped'); return true; }
    }
    if (inNether(bot) || again) return false;
    // water in the way: every wet cell beside the next step gets a block, then the step is dug as usual
    const wet = p => /water|kelp|seagrass|bubble/.test(name(bot, p)), shape = { level: [n.plus(UP), n], up: [c.offset(0, 2, 0), n.offset(0, 2, 0), n.plus(UP)], down: [n.plus(UP), n, n.offset(0, -1, 0)] };
    for (const kind of rise > 0 ? ['up', 'level'] : rise < -1 ? ['down'] : rise < 0 ? ['down', 'level', 'up'] : ['level', 'up']) {
        const own = [c, c.plus(UP)], cells = shape[kind], beside = new Map(); for (const p of cells) for (const q of [p, p.plus(UP), p.offset(0, -1, 0), ...SIDES.map(x => p.plus(x))]) if (wet(q) && !own.some(o => o.equals(q))) beside.set(String(q), q);
        if (!beside.size || cells.some(p => HOT.test(name(bot, p)) || SIDES.some(x => /lava/.test(name(bot, p.plus(x)))))) continue;
        for (const q of beside.values()) { check(bot); await wallAt(bot, q, 1); }
        const left = [...beside.values()].filter(wet).length; console.log(`[nether] water at ${c}: ${beside.size - left} of ${beside.size} plugged`); if (!left && ways[kind]()) return stride(bot, dir, rise, true);
    }
    return false;
}
/** Straight up on its own pillar, through whatever is above, as long as no lava is. */
async function climb(bot, y, brave = false) {
    // one that stands in the same spot leaves no room for the next block: sword and shield, a step back, then up
    const inIt = () => brave && [...angryOnes(bot, 4), ...FOES.flatMap(k => mobs(bot, k, 4)), ...['zombified_piglin', 'piglin'].flatMap(k => mobs(bot, k, 4)).filter(sour)].some(e => Math.hypot(e.position.x - bot.entity.position.x, e.position.z - bot.entity.position.z) < 0.9 && e.position.y < bot.entity.position.y + 1.5 && e.position.y + (e.height ?? 1.8) > bot.entity.position.y - 0.5); let fights = 0;
    const from = cellOf(bot).y, whole = bot.health; for (let i = 0; i < 60 && cellOf(bot).y < y && (brave || !alarm.has(bot)) && filler(bot); i++) {
        if (brave && i > 0 && cellOf(bot).y <= from && bot.health < whole - 3 && mobs(bot, 'hoglin', 3).length) break; // they toss it about: no pillar grows like that
        check(bot); if (inIt() && fights++ < 5 && await duel(bot)) { if (cellOf(bot).y === from) continue; }
        const c = cellOf(bot), up = c.offset(0, 2, 0); if ([up, up.plus(UP), ...SIDES.map(x => up.plus(x))].some(p => /lava/.test(name(bot, p)) || (solid(bot, up) && /water|kelp|seagrass|bubble/.test(name(bot, p))))) break; // water fills the shaft from above, with rock over it and the pillar below
        if (solid(bot, up) && (!await clear(bot, up) || solid(bot, up))) break; await centre(bot); await bot.equip(filler(bot), 'hand'); await bot.look(bot.entity.yaw, -1.5, true);
        bot.setControlState('jump', true); for (let t = 0; t < 12 && bot.entity.position.y < c.y + 1.05; t++) await sleep(25); bot.setControlState('jump', false);
        const under = bot.blockAt(c.offset(0, -1, 0)); if (under) await Promise.race([sleep(500), bot.placeBlock(under, new Vec3(0, 1, 0))]).catch(() => {}); for (let t = 0; t < 12 && !bot.entity.onGround; t++) await sleep(40);
    }
    const n = cellOf(bot).y - from; console.log(`[nether] climbed ${n} blocks straight up to ${cellOf(bot)}`); return n > 1;
}
/** Out of the ground, straight up on its own pillar: trees and animals are not down here. True under the open sky. */
export async function daylight(bot) {
    const open = () => { const c = cellOf(bot); let wet = 0; for (let y = c.y + 2; y < 200; y++) { const n = name(bot, new Vec3(c.x, y, c.z)); if (/water|kelp|seagrass|bubble/.test(n) && ++wet > 2) return false; /* the bottom of a river is no daylight */ if (solid(bot, new Vec3(c.x, y, c.z)) && !/leaves|log/.test(n)) return false; } return true; };
    if (!/overworld/.test(bot.game?.dimension ?? '') || cellOf(bot).y > 58 || open()) return true; const from = cellOf(bot); console.log(`[route] up to the surface from ${from}`); let k = 0;
    for (let i = 0; i < 40 && !open() && cellOf(bot).y < 100; i++) {
        check(bot); alarm.delete(bot); if (bot.entity.isInWater) await skills.swimToShore(bot).catch(() => {}); await wary(bot); const y = cellOf(bot).y; // no pillar stands in deep water
        if (blocks(bot) < 24) for (const side of SIDES) for (const up of [0, 1]) { const p = cellOf(bot).plus(side).offset(0, up, 0); if (solid(bot, p) && !SIDES.some(x => /lava|water/.test(name(bot, p.plus(x)))) && !/lava|water/.test(name(bot, p.plus(UP)))) await clear(bot, p); }
        await climb(bot, Math.min(y + 30, 100)); if (cellOf(bot).y > y + 1) continue;
        const way = SIDES[k++ % 4]; for (let t = 0; t < 5 + k; t++) if (!await stride(bot, way, t % 2 ? 1 : 0)) break; // lava or water overhead: some steps aside
    }
    console.log(`[route] up from ${from} to ${cellOf(bot)}`); return open();
}
/** Those that shoot, in sight and not far. */
const shooters = bot => ['skeleton', 'stray', 'bogged', 'pillager', 'witch'].flatMap(k => mobs(bot, k, 16)).filter(e => !(shun.get(e) > Date.now()) && Math.abs(e.position.y - bot.entity.position.y) < 7 && sees(bot, e)).sort((a, b) => reach(bot, a) - reach(bot, b));
const shotAt = bot => Date.now() - (bot.lastDamageTime ?? 0) < 6000 && shooters(bot).length > 0;
/** Who keeps shooting: one or two are run down, against more of them, or wounded, it goes behind walls until they lose interest. */
async function answer(bot) {
    alarm.add(bot); // so that the escort does not break off the run at them
    for (let i = 0; i < 4 && shotAt(bot); i++) {
        check(bot); const all = shooters(bot), e = all[0], had = Math.round(bot.health);
        if (bot.health < 12 || all.length > 2) { console.log(`[route] shot at by ${all.length} ${e.name}: behind walls, health ${had}`); await heal(bot, 19, () => shooters(bot).some(x => reach(bot, x) < 8), 30000); alarm.delete(bot); for (const x of all) shun.set(x, Date.now() + 15000); return; }
        const moves = new pf.Movements(bot); moves.canDig = false; moves.allow1by1towers = false; moves.scafoldingBlocks = []; await sword(bot); bot.deactivateItem(); bot.pathfinder.setMovements(moves); bot.pathfinder.setGoal(new pf.goals.GoalFollow(e, 1), true);
        for (const end = Date.now() + 7000; Date.now() < end && e.isValid !== false && reach(bot, e) > 2.8 && bot.health >= 10;) { check(bot); await sleep(40); }
        bot.pathfinder.setGoal(null); alarm.add(bot); const there = reach(bot, e) <= 3.3; if (there) { await clearWay(bot); alarm.add(bot); } else shun.set(e, Date.now() + 10000); console.log(`[route] ${e.name} that shot at it: ${there ? 'reached' : 'not reached'}, health ${had} -> ${Math.round(bot.health)}`);
    }
}
/** Below ground in the Overworld: whoever comes near is fought before the next step, and wounds heal behind walls. */
export async function wary(bot) {
    if (!/overworld/.test(bot.game?.dimension ?? '')) return; for (let i = 0; i < 6 && threat(bot) && bot.health >= 7; i++) await clearWay(bot); if (shotAt(bot)) await answer(bot); if (alarm.has(bot)) { bot.deactivateItem(); alarm.delete(bot); }
    if (bot.health < 12) { console.log(`[route] below ground, wounded: ${Math.round(bot.health)} health`); await heal(bot, 18); alarm.delete(bot); }
}
/** Down inside the rock by a winding stair, four steps to a turn. Where no side leads down (water, a cave) some steps level, another way each time. */
export async function downStair(bot, y, most = 24, stop = () => false) {
    const turn = [new Vec3(1, 0, 0), new Vec3(0, 0, 1), new Vec3(-1, 0, 0), new Vec3(0, 0, -1)], from = cellOf(bot); let k = 0, moves = 0;
    for (let i = 0; i < 400 && cellOf(bot).y > y && moves < most && !stop(); i++) {
        check(bot); await wary(bot); const h = cellOf(bot).y; let down = false;
        for (let t = 0; t < 4 && !down; t++) { await stride(bot, turn[(k + t) % 4], -2); if (cellOf(bot).y < h) { down = true; k += t + 1; } }
        if (down) continue; const way = turn[(moves >> 1) % 4], c = cellOf(bot); let gone = 0; for (let t = 0; t < 4 + moves; t++) if (await stride(bot, way, 0)) gone++; else break; moves++;
        console.log(`[nether] no way down at ${c}, ${gone} steps ${way}; below: ${turn.map(x => [0, -1, -2].map(d => name(bot, c.plus(x).offset(0, d, 0))).join('/')).join(' ')}`);
    }
    console.log(`[nether] stair down from ${from} to ${cellOf(bot)}`); return cellOf(bot).y <= y;
}
/** Up inside the rock by a winding stair, four steps to a turn; through a cave on blocks of its own. */
async function upStair(bot, y, stop = () => false) {
    const turn = [new Vec3(1, 0, 0), new Vec3(0, 0, 1), new Vec3(-1, 0, 0), new Vec3(0, 0, -1)], from = cellOf(bot); let k = 0, idle = 0;
    for (let i = 0; i < 300 && cellOf(bot).y < y && idle < 6 && !stop(); i++) {
        check(bot); await wary(bot); if (i % 4 === 3) await keepDigging(bot); if (i % 25 === 24) await tidy(bot); const h = cellOf(bot).y; let up = false;
        for (let t = 0; t < 4 && !up; t++) {
            const d = turn[(k + t) % 4], c = cellOf(bot), n = c.plus(d); if (!solid(bot, n) && !wetNear(bot, n) && filler(bot)) await put(bot, n, filler(bot).name).catch(() => { check(bot); }); // open air there: a step of its own
            if (!solid(bot, n)) continue; await stride(bot, d, 1); if (cellOf(bot).y > h) { up = true; k += t + 1; }
        }
        if (up) { idle = 0; continue; } idle++; await stride(bot, turn[(k + idle) % 4], 0);
    }
    console.log(`[nether] stair up from ${from} to ${cellOf(bot)}`); return cellOf(bot).y >= y;
}
/** Over its own bridges and through its own tunnels as far as they go towards a place. What stands in the way is fought or waited for as on any other way. */
async function follow(bot, target, near, seen) {
    for (let tries = 0; tries < 6; tries++) {
        const plan = knownWay(bot, target); if (!plan) return null; const { cells, far, left } = plan, begin = Date.now(); console.log(`[nether] a way it knows: ${far} steps from ${cellOf(bot)} to ${cells.at(-1)}, ${left} blocks from ${target}`);
        let i = 0, gap = false; const at = () => { for (let k = Math.min(cells.length - 1, i + 24); k >= i; k--) if (cells[k].distanceTo(cellOf(bot)) < 2.3) return k; return -1; };
        while (i < cells.length - 1 && !gap) {
            check(bot); await wary(bot); await quench(bot); const what = seen(); if (what) return what;
            if (mobs(bot, 'wither_skeleton', 9).length || angryNear(bot) || packNear(bot) || brute(bot) || hogs(bot).length) { await siege(bot); bot.deactivateItem(); }
            if (bot.health < 14 && amount(bagOf(bot), 'food') && blocks(bot) > 12 && !FOES.some(k => mobs(bot, k, 8).length)) await heal(bot, 18);
            if (alarm.has(bot)) { if (bot.health >= LOW && mobs(bot, 'enderman', 6).length) return true; await heal(bot); alarm.delete(bot); } if (bot.food < 15 && amount(bagOf(bot), 'food')) await skills.eatToHeal(bot).catch(() => {});
            i = Math.max(i, at()); if (i >= cells.length - 1) break; let to = i + 1; while (to < cells.length - 1 && to < i + 14 && cells[to].distanceTo(cells[i]) < 14) to++;
            for (const dig of [false, true]) { // a wall it built behind itself may be opened
                const moves = new pf.Movements(bot); moves.canDig = dig; moves.allowParkour = false; moves.maxDropDown = 3; moves.allowSprinting = false; bot.pathfinder.setMovements(moves); const goal = new pf.goals.GoalNear(cells[to].x, cells[to].y, cells[to].z, 1); let last = Date.now(), was = cellOf(bot); bot.pathfinder.setGoal(goal);
                try { while (Date.now() - last < (dig ? 9000 : 5000) && bot.pathfinder.goal && !alarm.has(bot) && bot.health > 0) { check(bot); if (goal.isEnd(cellOf(bot))) break; if (!cellOf(bot).equals(was)) { was = cellOf(bot); last = Date.now(); } await sleep(60); } } finally { bot.pathfinder.setGoal(null); bot.clearControlStates(); }
                if (goal.isEnd(cellOf(bot)) || alarm.has(bot)) break;
            }
            if (alarm.has(bot)) continue; const k = at(); if (k > i) { i = k; continue; } if (cellOf(bot).distanceTo(cells[to]) < 2.5) { i = to; continue; }
            // a gap: its own steps and blocks over it, a short way
            if (!await tunnel(bot, cells[to], 1, () => null, 30)) { gap = true; console.log(`[nether] the way it knows is broken between ${cells[i]} and ${cells[to]}`); for (let j = i; j < to; j++) broken(bot, cells[j], cells[j + 1]); } else i = to;
        }
        console.log(`[nether] on its own old way for ${Math.round((Date.now() - begin) / 1000)} s, now at ${cellOf(bot)}, health ${Math.round(bot.health)}`); if (!gap) return null;
    } return null;
}
/** Goes towards a place in the Nether by its own tunnel and bridge. Ends when `seen` finds something, or it is there. */
export async function tunnel(bot, target, near, seen = () => null, max = 900) {
    let stuck = 0, side = 1, tried = -99, climbed = -99, sunk = -99, escapes = 0, axis = '', loops = 0; const been = new Map();
    if (inNether(bot) && max >= 100 && bot.entity.position.distanceTo(target) > near + 24) { const what = await follow(bot, target, near, seen); if (what) return what; }
    for (let i = 0; i < max; i++) {
        check(bot); await wary(bot); await quench(bot); if (mobs(bot, 'wither_skeleton', 9).length || angryNear(bot) || packNear(bot) || brute(bot)) { await siege(bot); bot.deactivateItem(); } if (inNether(bot) && bot.health < 17 && !alarm.has(bot) && amount(bagOf(bot), 'food') && blocks(bot) > 20 && !FOES.some(k => mobs(bot, k, 8).length)) await heal(bot, 19); /* nobody goes on wounded: the next fight starts from full health */ if (alarm.has(bot)) { if (bot.health >= LOW && mobs(bot, 'enderman', 6).length) return true; await heal(bot); } await strikeNear(bot);
        if (bot.food < 15 && amount(bagOf(bot), 'food')) await skills.eatToHeal(bot).catch(() => {});
        if (i % 12 === 0 || max < 100) { const what = seen(); if (what) return what; if (i % 48 === 0) console.log(`[nether] under way at ${cellOf(bot)}, health ${Math.round(bot.health)}`); }
        if (i % 25 === 24) await tidy(bot); if (i % 4 === 3) await keepDigging(bot);
        // plenty of blocks for bridges and walls, taken from the rock while there is some at hand
        if (i % 8 === 7 && blocks(bot) < 160 && find(bot, ['netherrack'], 4, 40).length >= 20) await refill(bot, 224);
        else if (i % 8 === 7 && blocks(bot) < 80 && inNether(bot) && find(bot, ['nether_bricks'], 4, 40).length >= 20 && !mobs(bot, 'blaze', 24).some(e => sees(bot, e))) await refill(bot, 90);
        else if (i % 8 === 7 && blocks(bot) < 48 && inNether(bot) && bot.entity.position.distanceTo(target) > near + 16) await supply(bot, 48, 256); // back to the rock while there are some left to bridge with
        const c = cellOf(bot), d = target.minus(c), flat = Math.max(Math.abs(d.x), Math.abs(d.z));
        if (flat <= near && Math.abs(d.y) <= Math.max(3, near)) return true;
        // right below it
        if (inNether(bot) && d.y > 6 && flat <= near + 4 && i - climbed > 20) { climbed = i; if (await climb(bot, target.y - 1)) continue; }
        if (inNether(bot) && d.y < -6 && flat <= near + 2 && i - sunk > 20) { sunk = i; await downStair(bot, target.y, 3, () => alarm.has(bot)); if (cellOf(bot).y < c.y - 1) continue; }
        // straight above in the Overworld: its steps went to and fro under it for half an hour, never up
        if (!inNether(bot) && d.y > 6 && flat <= near + 4 && i - climbed > 8) { climbed = i; await upStair(bot, target.y - 1, () => alarm.has(bot) || !!seen()); if (cellOf(bot).y > c.y + 1) continue; }
        // close by, but above or below it: the pathfinder is better at that
        if (flat <= near + 3 && i - tried > 40 && Math.abs(d.y) < 10) { tried = i; if (await walk(bot, new pf.goals.GoalNear(target.x, target.y, target.z, Math.max(near, 2)), 1)) return true; }
        // one direction at a time, until that one is done: on a slant it would step aside for lava and straight back again
        if (!axis || Math.abs(d[axis]) <= 2) axis = Math.abs(d.x) >= Math.abs(d.z) ? 'x' : 'z';
        const main = axis === 'x' ? new Vec3(Math.sign(d.x) || 1, 0, 0) : new Vec3(0, 0, Math.sign(d.z) || 1);
        const spot = `${c.x >> 2},${c.z >> 2}`, times = (been.get(spot) ?? 0) + 1; been.set(spot, times);
        if (times > 14 && flat > near + 6) { // going round in circles: a wider and wider way round, first towards the target
            loops++; been.clear(); const o = axis === 'x' ? 'z' : 'x', way = [[o, Math.sign(d[o]) || 1], [o, -(Math.sign(d[o]) || 1)], [axis, -Math.sign(d[axis])]][(loops - 1) % 3], aside = way[0] === 'x' ? new Vec3(way[1], 0, 0) : new Vec3(0, 0, way[1]);
            let gone = 0; for (let k = 0; k < 10 + loops * 6 && !alarm.has(bot); k++) { check(bot); await strikeNear(bot); if (await stride(bot, aside, loops % 2 ? 0 : 1)) gone++; else if (!await stride(bot, aside, 1)) break; }
            axis = o; console.log(`[nether] going round something at ${c}, ${gone} steps ${aside}`); if (loops > 12) return false; continue;
        }
        if (mobs(bot, 'blaze', 24).some(e => sees(bot, e))) await parapet(bot, main);
        const rise = Math.abs(d.y) > 1 ? Math.sign(d.y) : 0; // to its height at once, inside the rock
        if (await stride(bot, main, rise)) {
            stuck = 0; const now = cellOf(bot); // blazes shoot at a back: the way behind is closed
            if (!now.equals(c) && mobs(bot, 'blaze', 24).some(e => sees(bot, e))) for (const p of [c.plus(UP), c]) if (!p.equals(now) && !p.equals(now.plus(UP))) await wallAt(bot, p, 1);
            continue;
        }
        // lava ahead: some steps to the side or up, then on
        stuck++; const across = new Vec3(main.z * side, 0, main.x * side); let moved = 0;
        for (let k = 0; k < 3 + stuck * 2; k++) if (await stride(bot, across, stuck % 2 ? 1 : 0)) moved++; else break;
        if (!moved) side = -side;
        // its own steps lead nowhere here: let the pathfinder get it out, then go on
        if (!moved && stuck % 3 === 0) { const turn = SIDES[(stuck / 3) % 4], to = stuck === 3 ? main : turn; if (await walk(bot, new pf.goals.GoalNearXZ(c.x + to.x * 18, c.z + to.z * 18, 4), 1) || cellOf(bot).distanceTo(c) > 5) { console.log(`[nether] walked out of a tight spot at ${c}`); if (escapes++ < 12) stuck = 0; } }
        if (stuck > 13) { console.log(`[nether] stuck at ${c}`); return false; }
    }
    return false;
}

const find = (bot, blocks, range = 128, count = 60) => bot.findBlocks({ matching: blocks.map(b => bot.registry.blocksByName[b].id), maxDistance: range, count });
// The same over the whole view, but fast: bot.findBlocks takes seconds at this range, and the bot is frozen meanwhile.
// Every chunk is gone through once, and only the sections that have such a block in their palette.
const chunks = new WeakMap();
export function sight(bot, block, count = 60) {
    const b = bot.registry.blocksByName[block], all = [], me = bot.entity.position;
    for (const { chunkX, chunkZ, column } of bot.world.getColumns()) {
        if (!column?.sections) continue; if (!chunks.has(column)) chunks.set(column, {}); const kept = chunks.get(column);
        if (!kept[block]) {
            const list = kept[block] = [];
            column.sections.forEach((section, n) => {
                const data = section?.data; if (!data) return; const has = id => id >= b.minStateId && id <= b.maxStateId;
                if (data.palette ? !data.palette.some(has) : data.value !== undefined && !has(data.value)) return;
                for (let i = 0; i < 4096; i++) if (has(data.get(i))) list.push(new Vec3(+chunkX * 16 + (i & 15), (column.minY ?? 0) + n * 16 + (i >> 8), +chunkZ * 16 + ((i >> 4) & 15)));
            });
        }
        all.push(...kept[block]);
    }
    return all.map(p => [p.distanceTo(me), p]).sort((x, y) => x[0] - y[0]).slice(0, count).map(x => x[1]);
}
const SQUARE = 432; // the game puts one fortress or one bastion in each square of this size, starting in its first 368 blocks: from the middle of those nearly all is in sight
/** Goes to the middle of one square after the other, nearest first, until `seen` finds something. Both AIs share which are done or taken. */
async function search(bot, kind, seen) {
    const now = seen(); if (now) return now;
    for (let i = 0; i < 30; i++) {
        const c = cellOf(bot), notes = known(bot), done = notes[`looked_${kind}`] ?? [], all = [];
        const other = Object.entries(notes).filter(([k, v]) => k.startsWith('goes_') && k !== `goes_${bot.username}` && Date.now() - v.at < 600000).map(([, v]) => v.square);
        const gate = notes.nether ?? (notes.began ?? (remember(bot, { began: { x: c.x, y: c.y, z: c.z } }), c)); // the way back counts as well, or it wanders off further and further
        const sx = Math.floor(c.x / SQUARE), sz = Math.floor(c.z / SQUARE); for (let x = sx - 3; x <= sx + 3; x++) for (let z = sz - 3; z <= sz + 3; z++) {
            const square = `${x},${z}`, mid = new Vec3(x * SQUARE + 184, Math.min(80, Math.max(50, c.y)), z * SQUARE + 184);
            if (!done.includes(square)) all.push({ square, mid, cost: Math.abs(mid.x - c.x) + Math.abs(mid.z - c.z) + Math.abs(mid.x - gate.x) + Math.abs(mid.z - gate.z) + (other.includes(square) ? 500 : 0) });
        }
        if (!all.length) return null;
        const to = all.sort((p, q) => p.cost - q.cost)[0]; remember(bot, { [`goes_${bot.username}`]: { square: to.square, at: Date.now() } });
        console.log(`[nether] searching for ${kind} towards ${to.mid}, square ${to.square}`);
        // a bastion there (only those have gilded blackstone): then no fortress is, and the rest of the way is saved
        const bastion = () => kind === 'fortress' && sight(bot, 'gilded_blackstone', 400).filter(p => `${Math.floor(p.x / SQUARE)},${Math.floor(p.z / SQUARE)}` === to.square).length >= 4;
        const what = await tunnel(bot, to.mid, 8, () => seen() ?? (bastion() ? 'bastion' : null)); check(bot);
        if (what === 'bastion') console.log(`[nether] a bastion in square ${to.square}, so no fortress`); else if (what && what !== true) return what;
        remember(bot, { [`looked_${kind}`]: [...new Set([...(known(bot)[`looked_${kind}`] ?? []), to.square])] });
    }
    return null;
}

const LOW = 14;
/** Watches health all through a hunt: at a low one, or two quick hits, every walk is broken off. */
const shun = new WeakMap(); // angry ones that can't get here: not waited for, until they stand in front of the bot
const foes = new WeakSet(); let endHere = false;
/** In the End the dragon knocks endermen about, and they are angry with the dragon then. Angry with the bot: it was looked at, it was hit by the bot, or it has struck. */
const struckBy = new WeakMap(), mad = e => e.name === 'enderman' && e.metadata?.[17] === true && (!endHere || e.metadata[18] === true || foes.has(e)) || Date.now() - (struckBy.get(e) ?? 0) < 6000 /* the sign goes out while it still strikes: one stood in the bot itself and slew it from full health, with a single blow in return */;
function tellFoes(bot) {
    const attack = bot.attack; let swung = 0, health = bot.health; bot.attack = (...args) => { swung = Date.now(); return attack(...args); };
    const near = far => Object.values(bot.entities).filter(e => e.name === 'enderman' && e.metadata?.[17] === true && e.position.distanceTo(bot.entity.position) < far);
    bot.on('entityHurt', e => { if (e.name === 'enderman' && Date.now() - swung < 700 && e.position.distanceTo(bot.entity.position) < 6) foes.add(e); });
    bot.on('health', () => { if (bot.health < health - 1) for (const e of near(4)) foes.add(e); health = bot.health; });
    let told = 0; const timer = setInterval(() => { if (!bot.entity) return; endHere = /end/.test(bot.game?.dimension ?? ''); for (const e of Object.values(bot.entities)) if (e.name === 'enderman' && e.metadata?.[17] !== true) foes.delete(e); const other = near(32).filter(e => !mad(e)).length; if (other && Date.now() - told > 30000) { told = Date.now(); console.log(`[nether] ${other} endermen near are angry, but not with it`); } }, 100); bot.once('end', () => clearInterval(timer));
}
const angryOnes = (bot, far = 24) => mobs(bot, 'enderman', far).filter(e => mad(e) && (!(shun.get(e) > Date.now()) || (reach(bot, e) <= 4 && aim(bot, e))));
export const angryNear = (bot, far = 24) => angryOnes(bot, far).length > 0;
const forted = new WeakSet(); // inside a fort nothing needs to be broken off
const supplied = new WeakMap(), nest = bot => { const b = known(bot).blazes; return b ? new Vec3(b.x, b.y, b.z) : null; }; // where the blazes come from
/** Nearly out of blocks, forts stay open: off to solid rock away from lava and the fight, dig there, then back. */
const fetching = new WeakSet(); // the way to the rock is a tunnel too, and that asks for blocks itself
async function supply(bot, low = 70, want = 224) {
    if (fetching.has(bot)) return false; fetching.add(bot); try { await keepDigging(bot); return await stockUp(bot, low, want); } finally { fetching.delete(bot); }
}
/** Nothing left to build with but wood: planks out of it, and over the gap on those. One log is kept for the next pickaxe. */
async function ferry(bot, p) {
    const had = blocks(bot), from = cellOf(bot); if (!had) return false;
    const moves = new pf.Movements(bot); moves.scaffoldWithBuildingBlocks = true; moves.buildingBlocks = moves.buildingBlocks.filter(id => !/_(log|stem)$/.test(bot.registry.items[id]?.name ?? '')); moves.canDig = false; moves.allowParkour = false; moves.allowSprinting = false; moves.allow1by1towers = true; moves.maxDropDown = 3; bot.pathfinder.setMovements(moves);
    const goal = new pf.goals.GoalNear(p.x, p.y + 1, p.z, 1), begin = Date.now(); let last = Date.now(), at = from; bot.pathfinder.setGoal(goal);
    try { while (Date.now() - begin < 60000 && Date.now() - last < 12000 && bot.pathfinder.goal && !alarm.has(bot) && bot.health > 0) { check(bot); if (goal.isEnd(cellOf(bot))) break; if (!cellOf(bot).equals(at)) { at = cellOf(bot); last = Date.now(); } await sleep(100); } } finally { bot.pathfinder.setGoal(null); bot.clearControlStates(); }
    const there = cellOf(bot).distanceTo(p) <= 4; console.log(`[nether] over the gap on wood: from ${from} to ${cellOf(bot)}, ${there ? 'there' : 'not there'}, ${had - blocks(bot)} blocks laid, health ${Math.round(bot.health)}`); return there;
}
const trunks = bot => Object.entries(bagOf(bot)).filter(([n]) => /^(?!stripped_).*_(log|stem)$/.test(n));
async function planks(bot) { // two logs stay: a pickaxe comes out of them, and without one no rock gives anything
    let spare = trunks(bot).reduce((n, [, k]) => n + k, 0) - 2;
    for (const [log, n] of trunks(bot).sort((x, y) => x[1] - y[1])) { check(bot); const k = Math.min(n, spare); if (k > 0 && await skills.craftRecipe(bot, log.replace(/_(log|stem)$/, '_planks'), k).catch(error => console.log('[nether]', error.message))) spare -= k; }
}
/** How many blocks its pickaxes still break, with those that its wood is good for. */
const tools = bot => digs(bot) + Math.floor((trunks(bot).reduce((n, [, k]) => n + k * 4, 0) + Object.entries(bagOf(bot)).filter(([n]) => /_planks$/.test(n)).reduce((n, [, k]) => n + k, 0)) / 5) * 59;
/** No pickaxe, no wood, no stone, no blocks and no way off the ledge: nothing in reach can ever change that. Over the edge, and anew from the Overworld. */
const lost = new WeakMap();
async function giveUp(bot) {
    if (!inNether(bot) || tools(bot) > 0 || blocks(bot) > 0) { lost.delete(bot); return; }
    const n = (lost.get(bot) ?? 0) + 1; lost.set(bot, n); console.log(`[nether] no pickaxe, no wood, no blocks and no way from here (${n} of 4)`); if (n < 4) return; lost.delete(bot);
    const c = cellOf(bot), deep = side => { for (let k = 1; k < 40; k++) { const p = c.plus(side).offset(0, -k, 0); if (/lava/.test(name(bot, p))) return 99; if (solid(bot, p)) return k; } return 40; };
    const side = [...SIDES].filter(d => !solid(bot, c.plus(d)) && !solid(bot, c.plus(d).plus(UP))).sort((x, y) => deep(y) - deep(x))[0]; if (!side || deep(side) < 24) return;
    console.log('[nether] stranded for good: over the edge, and anew from the Overworld'); bot.pathfinder.setGoal(null); const p = bot.entity.position, end = Date.now() + 6000;
    try { await bot.lookAt(p.offset(side.x * 5, 1.6, side.z * 5), true); while (Date.now() < end && bot.health > 0) { check(bot); bot.setControlState('sneak', false); bot.setControlState('forward', true); await sleep(50); } } finally { bot.clearControlStates(); }
}
/** At the end of its own bridge with nothing left to build: back over it to firm ground, and blocks from there. */
async function ashore(bot, want) {
    if (blocks(bot) < 8) { await planks(bot); if (blocks(bot) >= 20) { console.log(`[nether] planks out of its wood: ${blocks(bot)} blocks to go on with`); return true; } }
    const kinds = ['netherrack', 'nether_bricks', 'blackstone', 'basalt', 'soul_soil'], home = nest(bot), from = cellOf(bot), all = find(bot, kinds, 80, 6000), have = new Set(all.map(String)), done = [];
    const firm = all.filter(p => !solid(bot, p.plus(UP)) && !solid(bot, p.offset(0, 2, 0)) && (!home || p.distanceTo(home) > 18) && [[1, -1, 0], [-1, -1, 0], [0, -1, 1], [0, -1, -1], [0, -1, 0], [0, -2, 0]].every(o => have.has(String(p.offset(...o)))))
        .map(p => [p, p.distanceTo(from) + ([[2, -2, 0], [-2, -2, 0], [0, -2, 2], [0, -2, -2], [0, -3, 0], [0, -4, 0]].every(o => have.has(String(p.offset(...o)))) ? 0 : 40)]).sort((a, b) => a[1] - b[1]).map(x => x[0]); // thick rock first: on a thin shelf whatever is dug falls into the depths
    for (const p of firm) {
        if (done.length >= 16 || alarm.has(bot)) break; if (done.some(q => q.distanceTo(p) < 11)) continue; done.push(p); check(bot);
        if (!await walk(bot, new pf.goals.GoalNear(p.x, p.y + 1, p.z, 1), 1) && cellOf(bot).distanceTo(p) > 4) { if (done.length < 2 && blocks(bot) < 8) await planks(bot); if (blocks(bot) >= 8 || !await ferry(bot, p)) continue; }
        await refill(bot, want); console.log(`[nether] back on firm ground at ${cellOf(bot)}, ${Math.round(cellOf(bot).distanceTo(from))} blocks from ${from}: ${blocks(bot)} blocks`); if (blocks(bot) >= Math.min(want, 40)) return true;
    }
    console.log(`[nether] no firm ground to reach from ${from}, ${firm.length} spots, ${done.length} tried`); await giveUp(bot); return false;
}
async function stockUp(bot, low, want) {
    if (blocks(bot) >= low || Date.now() - (supplied.get(bot) ?? 0) < 45000) return false; supplied.set(bot, Date.now());
    if (blocks(bot) < 24) { await refill(bot, 48); if (alarm.has(bot)) await heal(bot); if (blocks(bot) < 8 && await ashore(bot, want)) { supplied.set(bot, Date.now()); return true; } } // none for a bridge on the way: some from right here first
    const had = blocks(bot), me = bot.entity.position, home = nest(bot), from = cellOf(bot), spots = [], rock = p => name(bot, p) === 'netherrack';
    // solid rock out of the blazes' sight, on this side of them, with no lava around
    for (let x = -72; x <= 72; x += 4) for (let z = -72; z <= 72; z += 4) for (let y = -20; y <= 20; y += 4) {
        const p = from.offset(x, y, z); if (p.y < 37 || p.y > 110 || Math.abs(x) + Math.abs(z) < 6 || (home && (p.distanceTo(home) < 26 || p.distanceTo(me) > p.distanceTo(home) + 12))) continue;
        if (rock(p) && [[2, 0, 0], [-2, 0, 0], [0, 0, 2], [0, 0, -2], [0, 2, 0], [0, -1, 0], [4, 1, 0], [-4, 1, 0], [0, 1, 4], [0, 1, -4]].every(o => rock(p.offset(...o)))) spots.push([p.distanceTo(me) + Math.abs(y) * 1.5, p]);
    }
    const lava = p => { for (let x = -4; x <= 4; x += 2) for (let y = -3; y <= 4; y++) for (let z = -4; z <= 4; z += 2) if (/lava/.test(name(bot, p.offset(x, y, z)))) return true; return false; };
    const spot = spots.sort((x, y) => x[0] - y[0]).slice(0, 80).map(x => x[1]).find(p => !lava(p));
    console.log(`[nether] only ${had} blocks left, digging new ones at ${spot ?? 'the nearest rock'}`);
    if (spot) { await walk(bot, new pf.goals.GoalNear(spot.x, spot.y, spot.z, 4), 1); if (alarm.has(bot) && mobs(bot, 'enderman', 32).some(mad)) await settle(bot); if (bot.entity.position.distanceTo(spot) > 6) await tunnel(bot, spot, 2, () => null, 90); check(bot); }
    if (alarm.has(bot)) await heal(bot); await refill(bot, want); supplied.set(bot, Date.now());
    console.log(`[nether] ${blocks(bot)} blocks now, health ${Math.round(bot.health)}`); return true;
}
const bathing = new WeakSet();
/** Out of lava at once, whatever else is going on. */
export const inBath = bot => bathing.has(bot);
/** Out of the lava and onto dry ground. Whoever swims in it bobs up and down: being above it for a moment is not being out, only standing is. */
async function outOfLava(bot) {
    const dry = p => solid(bot, p.offset(0, -1, 0)) && !HOT.test(name(bot, p.offset(0, -1, 0))) && [p, p.plus(UP)].every(q => !solid(bot, q) && !/lava|fire/.test(name(bot, q)));
    const out = () => bot.entity.onGround && !bot.entity.isInLava && !/lava/.test(name(bot, cellOf(bot))); let stuck = 0, was = null, bad = new Set(), goal = null; const begin = Date.now();
    try {
        while (bot.health > 0 && Date.now() - begin < 9000 && !out()) {
            if (bot.pathfinder.goal) bot.pathfinder.setGoal(null); const c = cellOf(bot), me = bot.entity.position;
            if (!goal || !dry(goal) || stuck > 12) { if (goal && stuck > 12) bad.add(String(goal)); stuck = 0; const list = [];
                for (let x = -5; x <= 5; x++) for (let z = -5; z <= 5; z++) for (let y = -2; y <= 2; y++) { const p = c.offset(x, y, z); if ((x || z) && !bad.has(String(p)) && dry(p)) list.push({ p, cost: Math.hypot(p.x + 0.5 - me.x, p.z + 0.5 - me.z) + Math.max(0, y) * 2 + (x && z && Math.abs(x) < 2 && Math.abs(z) < 2 && solid(bot, c.offset(x, 0, 0)) && solid(bot, c.offset(0, 0, z)) ? 5 : 0) }); }
                goal = list.sort((a, b) => a.cost - b.cost)[0]?.p ?? null; }
            if (!goal) { await skills.escapeLava(bot, 1500).catch(() => {}); if (out()) break; bad = new Set(); await sleep(50); continue; }
            await bot.lookAt(goal.offset(0.5, 1.2, 0.5), true); bot.setControlState('forward', true); bot.setControlState('jump', true); await sleep(50);
            stuck = was && was.distanceTo(bot.entity.position) < 0.04 ? stuck + 1 : 0; was = bot.entity.position.clone();
        }
    } finally { bot.clearControlStates(); } return out();
}
export function lavaWatch(bot) {
    const c = cellOf(bot); if (bathing.has(bot) || !(bot.health > 0) || (!bot.entity.isInLava && !/lava/.test(name(bot, c)))) return;
    bathing.add(bot); alarm.add(bot); bot.pathfinder.setGoal(null); bot.stopDigging(); console.log(`[nether] in lava at ${c}, health ${Math.round(bot.health)}`);
    outOfLava(bot).catch(() => {}).then(async () => { // the pool is filled up beside it, or the next step ends in it again
        const at = cellOf(bot), near = []; for (let x = -2; x <= 2; x++) for (let z = -2; z <= 2; z++) for (const y of [0, -1]) if ((x || z || y) && /lava/.test(name(bot, at.offset(x, y, z)))) near.push(at.offset(x, y, z));
        for (const p of near.sort((a, b) => a.distanceTo(at) - b.distanceTo(at)).slice(0, 12)) if (filler(bot) && !bot.entity.isInLava) await put(bot, p, filler(bot).name, 1).catch(() => {});
    }).then(() => { bathing.delete(bot); console.log(`[nether] out of the lava, health ${Math.round(bot.health)}`); });
}
/** On a bridge or a ledge in the Nether it sneaks while the path finder walks: whoever sneaks does not go over an edge. */
const tiptoe = new WeakSet();
export function edgeWatch(bot) {
    const off = () => { if (tiptoe.has(bot)) { tiptoe.delete(bot); bot.setControlState('sneak', false); } };
    if (!bot.entity || !inNether(bot) || !bot.pathfinder?.goal || bathing.has(bot) || !(bot.health > 0) || process.env.NOEDGE) return off();
    if (!bot.entity.onGround) return; const p = bot.entity.position, y = Math.floor(p.y + 0.01), at = (x, dy, z) => new Vec3(Math.floor(x), y + dy, Math.floor(z));
    const gulf = (x, z) => { for (let k = 1; k < 80 && y - k > 0; k++) { const c = at(x, -k, z), n = name(bot, c); if (/lava/.test(n)) return true; if (solid(bot, c)) return k > 5; } return true; };
    if (![[0.55, 0], [-0.55, 0], [0, 0.55], [0, -0.55], [0.5, 0.5], [0.5, -0.5], [-0.5, 0.5], [-0.5, -0.5]].some(([x, z]) => !solid(bot, at(p.x + x, 0, p.z + z)) && gulf(p.x + x, p.z + z))) return off();
    // a step down or up that the way needs is not in question
    const fx = p.x - Math.sin(bot.entity.yaw) * 0.8, fz = p.z - Math.cos(bot.entity.yaw) * 0.8; if (solid(bot, at(fx, 0, fz)) || (!solid(bot, at(fx, -1, fz)) && [2, 3, 4].some(k => solid(bot, at(fx, -k, fz))))) return off();
    tiptoe.add(bot); bot.setControlState('sprint', false); bot.setControlState('sneak', true);
}
/** Lava and fire outside the Nether, all the time that Mindcraft's own reflexes are switched off: out of the lava, then the water bucket over its own feet and back into the bucket. */
const dousing = new WeakSet(), burns = bot => Number(bot.entity.metadata?.[0] ?? 0) & 1;
const cooled = new WeakSet();
export function fireWatch(bot) {
    if (!bot.entity || !(bot.health > 0) || inNether(bot) || /end/.test(bot.game?.dimension ?? '')) return;
    // Mindcraft's own reflex runs about with the bucket in its hand and burns: in lava, or on fire with water in the bag, this one takes over until it is out
    const pail = () => bot.inventory.items().some(i => i.name === 'water_bucket'), hot = () => bot.entity && bot.health > 0 && (bot.entity.isInLava || /lava/.test(name(bot, cellOf(bot))) || bathing.has(bot) || dousing.has(bot) || burns(bot) && pail());
    if (!bot.modes?.isPaused?.('self_preservation')) { if (!hot() || cooled.has(bot)) return; cooled.add(bot); bot.modes?.pause?.('self_preservation'); const end = setInterval(() => { if (hot()) return; clearInterval(end); cooled.delete(bot); bot.modes?.unpause?.('self_preservation'); }, 200); }
    const had = alarm.has(bot), inside = bathing.has(bot); lavaWatch(bot); if (!inside && bathing.has(bot)) { const off = setInterval(() => { if (bathing.has(bot)) return; clearInterval(off); if (!had) alarm.delete(bot); }, 100); }
    if (bathing.has(bot) || dousing.has(bot) || !burns(bot) || !bot.entity.onGround || /water/.test(name(bot, cellOf(bot)))) return;
    const full = () => bot.inventory.items().find(i => i.name === 'water_bucket'); if (!full()) return; dousing.add(bot);
    (async () => {
        const goal = bot.pathfinder.goal, from = Math.round(bot.health); bot.pathfinder.setGoal(null); bot.clearControlStates(); bot.stopDigging(); const c = cellOf(bot);
        await bot.equip(full(), 'hand'); await bot.look(bot.entity.yaw, -1.5, true); bot.activateItem(); for (let i = 0; i < 12 && burns(bot); i++) await sleep(50);
        const empty = bot.inventory.items().find(i => i.name === 'bucket'); if (empty && /water/.test(name(bot, c))) { await bot.equip(empty, 'hand'); await bot.look(bot.entity.yaw, -1.5, true); bot.activateItem(); await sleep(250); }
        console.log(`[route] water over its own feet: ${burns(bot) ? 'still burning' : 'fire out'}, health ${from} -> ${Math.round(bot.health)}, bucket ${full() ? 'full again' : 'empty'}`);
    })().catch(error => console.log(`[route] water over its own feet: ${error.message}`)).then(() => setTimeout(() => dousing.delete(bot), 300));
}
/** Out of a hole without blocks, by hand if need be, step by step, until it can walk to that place. */
async function digOut(bot, goal, near) {
    for (let k = 0; k < 14; k++) {
        check(bot); if (alarm.has(bot)) return false; const g = goal(), from = cellOf(bot); if (await walk(bot, new pf.goals.GoalNear(g.x, g.y, g.z, near()), 1)) return true;
        const here = cellOf(bot), dug = d => [here.offset(0, 2, 0), here.plus(d).offset(0, 1, 0), here.plus(d).offset(0, 2, 0)].filter(p => solid(bot, p)).length; let up = false;
        for (const d of SIDES.filter(d => solid(bot, here.plus(d))).sort((a, b) => dug(a) - dug(b))) if (await stride(bot, d, 1) && cellOf(bot).y > here.y) { up = true; break; }
        console.log(`[nether] out of the hole by hand: from ${from} to ${cellOf(bot)}`); if (!up) return false;
    }
    return false;
}
const timber = new WeakSet(), STEMS = ['warped_stem', 'crimson_stem'];
/** Neither pickaxe nor wood nor stone left in the Nether: back to a forest over the ways it knows. Its trees fall to an axe or to bare hands, and a pickaxe comes out of them. */
async function fetchStems(bot, want = 12) {
    if (!inNether(bot) || timber.has(bot) || amount(bagOf(bot), 'wooden_pickaxe') || tools(bot) > 0) return; timber.add(bot);
    const count = () => trunks(bot).reduce((n, [, k]) => n + k, 0), closest = list => list.sort((a, b) => a.distanceTo(bot.entity.position) - b.distanceTo(bot.entity.position)), bare = new Set();
    try {
        for (let round = 0; round < 4 && count() < want && !alarm.has(bot); round++) {
            check(bot); let trees = closest(find(bot, STEMS, 40, 300));
            if (!trees.length) {
                const told = known(bot).warped, goal = closest(find(bot, STEMS, 128, 60))[0] ?? (told && new Vec3(told.x, told.y, told.z)); if (!goal) { console.log('[nether] no pickaxe, no wood, and it knows of no forest'); return; }
                console.log(`[nether] no pickaxe and no wood: back to the forest at ${goal}, ${Math.round(goal.distanceTo(bot.entity.position))} blocks, health ${Math.round(bot.health)}`);
                const plan = () => knownWay(bot, goal)?.cells[0]; await digOut(bot, () => plan() ?? goal, () => plan() ? 1 : 12);
                await follow(bot, goal, 6, () => null); check(bot); if (!find(bot, STEMS, 40, 4).length) await walk(bot, new pf.goals.GoalNear(goal.x, goal.y, goal.z, 6), 2);
                trees = closest(find(bot, STEMS, 40, 300)); if (!trees.length) { console.log(`[nether] did not get to the forest: at ${cellOf(bot)}`); return; }
            }
            await digOut(bot, () => trees.find(t => !STEMS.includes(name(bot, t.offset(0, -1, 0)))) ?? trees[0], () => 3);
            for (const t of trees) {
                check(bot); if (count() >= want || alarm.has(bot)) break; if (!STEMS.includes(name(bot, t)) || bare.has(`${t.x},${t.z}`)) continue;
                if (STEMS.includes(name(bot, t.offset(0, -1, 0)))) continue; bare.add(`${t.x},${t.z}`); // each trunk once, from its foot
                if (!await walk(bot, new pf.goals.GoalNear(t.x, t.y, t.z, 2), 1) && t.distanceTo(bot.entity.position) > 4) continue;
                const eye = () => bot.entity.position.offset(0, 1.62, 0), kind = name(bot, t), had = count();
                for (const p of closest(find(bot, STEMS, 7, 60)).filter(p => p.offset(0.5, 0.5, 0.5).distanceTo(eye()) < 4.4)) { check(bot); if (alarm.has(bot)) break; await strikeNear(bot); await clear(bot, p); }
                await sleep(500); for (const k of STEMS) await gather(bot, k); console.log(`[nether] a tree at ${t}: ${count() - had} ${kind}, ${count()} in the bag`);
            }
        }
        if (count() >= 2) await keepDigging(bot); console.log(`[nether] wood fetched: ${count()} stems left, a pickaxe ${amount(bagOf(bot), 'wooden_pickaxe') ? 'made' : 'not made'}`);
    } finally { timber.delete(bot); }
}
/** Blocks for forts and bridges: a tunnel through solid rock, taking the walls beside it too. Never the floor: below may be a drop into the lava sea. */
async function refill(bot, want = 64) {
    // by hand rock gives nothing: first a pickaxe. One dug at its fortress for half an hour without a single block
    if (inNether(bot) && !alarm.has(bot) && !timber.has(bot) && !amount(bagOf(bot), 'wooden_pickaxe')) { await keepDigging(bot); if (!amount(bagOf(bot), 'wooden_pickaxe')) await fetchStems(bot); if (!amount(bagOf(bot), 'wooden_pickaxe')) return; }
    const kinds = new Set(['netherrack', 'nether_bricks', 'blackstone', 'basalt', 'cobblestone', 'soul_soil', 'warped_nylium', 'crimson_nylium']), dry = p => !wetNear(bot, p) && ![UP, ...SIDES].some(s => HOT.test(name(bot, p.plus(s))));
    const beside = async () => { const c = cellOf(bot); for (const side of SIDES) for (const p of [c.plus(side), c.plus(side).plus(UP)]) if (blocks(bot) < want && !alarm.has(bot) && kinds.has(name(bot, p)) && dry(p)) await clear(bot, p); };
    const dig = async () => { for (let i = 0, last = null; i < 70 && blocks(bot) < want && !alarm.has(bot); i++) {
        check(bot); await strikeNear(bot); if (i % 6 === 5) await keepDigging(bot); if (inNether(bot) && i > 5 && !amount(bagOf(bot), 'wooden_pickaxe')) break; /* by hand rock gives nothing */ const c = cellOf(bot), rock = side => [1, 2, 3, 4, 5].filter(k => solid(bot, c.plus(side.scaled(k))) && solid(bot, c.plus(side.scaled(k)).plus(UP))).length + (last?.equals(side) ? 1.5 : 0);
        const ways = [...SIDES].map(side => [side, rock(side)]).sort((x, y) => y[1] - x[1]); let moved = false; await beside();
        for (const [side, n] of ways) { if (last && side.equals(last.scaled(-1))) continue; if (n < 2) break; if (solid(bot, c.plus(side).offset(0, -1, 0)) && (moved = await stride(bot, side, 0))) { last = side; break; } }
        if (!moved && last) { last = null; continue; } if (!moved) break;
    } };
    await dig();
    // open ground without rock beside it: some steps down, and there is rock on every side
    if (blocks(bot) < Math.min(want, 48) && !alarm.has(bot) && !(nest(bot)?.distanceTo(bot.entity.position) < 20)) {
        const from = cellOf(bot), had = blocks(bot); for (let i = 0, k = 0; i < 12 && cellOf(bot).y > from.y - 5 && !alarm.has(bot); i++) { check(bot); if (!await stride(bot, SIDES[k % 4], -1)) k++; }
        await dig(); console.log(`[nether] down for rock from ${from} to ${cellOf(bot)}: ${blocks(bot) - had} blocks more`);
    }
    // no rock here: the walls of the fortress will do, never the floor
    for (let i = 0; i < 4 && blocks(bot) < Math.min(want, 90) && !alarm.has(bot); i++) {
        const c = cellOf(bot), had = blocks(bot), wall = find(bot, ['nether_bricks'], 4, 200).filter(p => p.y >= c.y && p.offset(0.5, 0.5, 0.5).distanceTo(bot.entity.position.offset(0, 1.62, 0)) < 4.4 && dry(p)).slice(0, 24); if (!wall.length) break;
        for (const p of wall) { check(bot); if (alarm.has(bot)) break; await clear(bot, p); } await gather(bot, 'nether_bricks'); console.log(`[nether] ${blocks(bot) - had} bricks taken from the fortress, ${blocks(bot)} blocks now`); if (blocks(bot) <= had) break;
    }
    // no walls either: from the floor two steps off, the upper layer only, where another block lies below it
    for (let i = 0; i < 3 && blocks(bot) < Math.min(want, 40) && !alarm.has(bot); i++) {
        const c = cellOf(bot), had = blocks(bot), floor = find(bot, [...kinds], 4, 300).filter(p => p.y === c.y - 1 && Math.max(Math.abs(p.x - c.x), Math.abs(p.z - c.z)) >= 2 && solid(bot, p.offset(0, -1, 0)) && !solid(bot, p.plus(UP)) && p.offset(0.5, 0.5, 0.5).distanceTo(bot.entity.position.offset(0, 1.62, 0)) < 4.3 && dry(p)).slice(0, 20); if (!floor.length) break;
        for (const p of floor) { check(bot); if (alarm.has(bot)) break; await clear(bot, p); } for (const kind of ['nether_bricks', 'netherrack']) await gather(bot, kind); console.log(`[nether] ${blocks(bot) - had} blocks from the floor, ${blocks(bot)} now`); if (blocks(bot) <= had) break;
    }
    await sleep(300);
}
/** On the way away from the blazes: a wither skeleton at arm's length stops all digging and building at once. Two of them take twenty health in three seconds. */
const leaving = new WeakSet(), coming = new WeakSet(), boneClose = bot => coming.has(bot) && doors.get(bot) && !cellOf(bot).equals(doors.get(bot).post) && mobs(bot, 'blaze', 5).filter(e => reach(bot, e) < 2 && aim(bot, e)).length > 1 || leaving.has(bot) && mobs(bot, 'wither_skeleton', 5).some(e => reach(bot, e) <= 3.3 && Math.abs(e.position.y - bot.entity.position.y) < 2.5 && aim(bot, e));
function guard(bot) {
    const seen = []; let walked = 0, idle = 0, alone = false;
    const timer = setInterval(() => {
        // struck at arm's length, and whatever it is at does not answer (planning a way takes seconds): then the guard fights itself
        const by = !alone && inNether(bot) && bot.health >= 7 && !fighting.has(bot) && !forted.has(bot) && !bathing.has(bot) && [...mobs(bot, 'wither_skeleton', 5), ...mobs(bot, 'hoglin', 5), ...mobs(bot, 'enderman', 5).filter(mad)].find(e => reach(bot, e) <= 3 && aim(bot, e));
        if (!by || Math.max(0, ...seen) - bot.health < 2) { if (!alone && !by) idle = 0; } else if (!idle) idle = Date.now(); else if (Date.now() - idle > 500) {
            alone = true; const had = Math.round(bot.health), hold = setInterval(() => { if (bot.pathfinder.goal) bot.pathfinder.setGoal(null); if (bot.targetDigBlock) bot.stopDigging(); }, 60);
            duel(bot).catch(() => {}).finally(() => { clearInterval(hold); alone = false; idle = 0; console.log(`[nether] ${by.name} at arm's length and nobody answered: the guard fought, health ${had} -> ${Math.round(bot.health)}`); });
        }
        lavaWatch(bot); for (const k of ['zombified_piglin', 'piglin']) for (const e of mobs(bot, k, 24)) raging(e); // remembers who is angry
        const lost = (seen.at(-1) ?? 0) - bot.health; if (lost >= 2 && bot.health > 0) { for (const e of mobs(bot, 'enderman', 5)) if (reach(bot, e) < 2.2) struckBy.set(e, Date.now()); const by = [...FOES, ...TOUCHY].flatMap(k => mobs(bot, k, 24)).sort((a, b) => reach(bot, a) - reach(bot, b)).slice(0, 3).map(e => `${e.name} ${reach(bot, e).toFixed(1)}`).join(', '); console.log(`[nether] hit, health ${Math.round(bot.health)}, near: ${by || 'nobody'}, fort ${forted.has(bot)}`); }
        seen.push(bot.health); if (seen.length > 12) seen.shift();
        if (bot.health > 0 && !fighting.has(bot) && leaving.has(bot) && boneClose(bot)) { const bone = mobs(bot, 'wither_skeleton', 5).sort((a, b) => reach(bot, a) - reach(bot, b))[0]; if (bone) bot.stopDigging(); if (bone) { bot.clearControlStates(); bot.lookAt(middle(bone), true).catch(() => {}); } if (bone && bot.inventory.slots[45]?.name === 'shield') bot.activateItem(true); }
        // the alarm is up, and still it walks on with an angry one at its back: whoever walks gives it up now, and deals with the alarm
        if (alarm.has(bot) && !forted.has(bot) && !fighting.has(bot) && !bathing.has(bot) && bot.pathfinder.goal && mobs(bot, 'enderman', 8).some(mad)) { walked ||= Date.now(); if (Date.now() - walked > 700) { bot.pathfinder.setGoal(null); bot.stopDigging(); } } else walked = 0;
        // an enderman that got angry is a few blows from killing: into a fort before it is here
        if (bot.health > 0 && !forted.has(bot) && !alarm.has(bot) && (angryNear(bot) || packNear(bot, 8) || brute(bot) || hogs(bot).length || (mobs(bot, 'wither_skeleton', 9).some(e => !(shun.get(e) > Date.now()) && reach(bot, e) > 3 && Math.abs(e.position.y - bot.entity.position.y) < 3 && sees(bot, e)) && towerHeight(bot) > 0) || mobs(bot, 'wither_skeleton', 5).some(e => ((waited.get(e) ?? 0) <= 3 || reach(bot, e) < 3.5) && Math.abs(e.position.y - bot.entity.position.y) < 2 && sees(bot, e)))) { alarm.add(bot); bot.pathfinder.setGoal(null); bot.clearControlStates(); bot.stopDigging(); const near = mobs(bot, 'wither_skeleton', 5)[0]; if (near && bot.inventory.slots[45]?.name === 'shield') { bot.lookAt(middle(near), true).catch(() => {}); bot.activateItem(true); } }
        if (bot.health > 0 && ((bot.health < LOW && (bot.food >= 18 || amount(bagOf(bot), 'food') > 0)) /* with nothing to eat it gets no better by waiting */ || Math.max(...seen) - bot.health >= 7) && !alarm.has(bot)) { alarm.add(bot); bot.pathfinder.setGoal(null); bot.clearControlStates(); }
    }, 200);
    return () => { clearInterval(timer); alarm.delete(bot); forted.delete(bot); };
}
const doors = new WeakMap();
/** One that stands in the bot's own cell: shut in together with it a wall is no help. */
const intruder = bot => [...FOES.flatMap(k => mobs(bot, k, 3)), ...['zombified_piglin', 'piglin'].flatMap(k => mobs(bot, k, 3)).filter(sour), ...mobs(bot, 'enderman', 3).filter(mad)].find(e => reach(bot, e) < 1.6 && Math.hypot(e.position.x - cellOf(bot).x - 0.5, e.position.z - cellOf(bot).z - 0.5) < 0.75 && Math.abs(e.position.y - cellOf(bot).y) < 1.9);
/** Blow after blow at the one in its cell until it is gone. */
async function evict(bot) {
    let foe = intruder(bot), n = 0; if (!foe) return false; const had = Math.round(bot.health), kind = foe.name; await sword(bot); await charged(bot);
    for (const end = Date.now() + 9000; Date.now() < end && (foe = intruder(bot)) && bot.health > 0;) { check(bot); bot.deactivateItem(); await bot.lookAt(aim(bot, foe) ?? middle(foe), true); await blow(bot, foe); n++; await sleep(640); }
    console.log(`[nether] ${kind} in its own cell: ${n} blows, health ${had} -> ${Math.round(bot.health)}`); return true;
}
/** A new crafting table or furnace right beside the bot, when the one near by can not be reached (under the floor, behind a wall). */
export async function placeNew(bot, kind) {
    for (const force of [false, true]) { const c = cellOf(bot); for (const side of SIDES) for (const p of [c.plus(side), c.plus(side).plus(UP)]) {
        if (!bagOf(bot)[kind]) return false; if (HOT.test(name(bot, p)) || wetNear(bot, p) || bot.blockAt(p)?.hardness < 0 || !solid(bot, p.offset(0, -1, 0)) || (solid(bot, p) && !force)) continue;
        check(bot); if (solid(bot, p)) await clear(bot, p); await put(bot, p, kind, 1).catch(() => { check(bot); }); if (name(bot, p) === kind) { console.log(`[route] new ${kind} at ${p}`); return true; }
    } }
    return false;
}
/** Throws things away so that they stay away: far off where there is room, in a narrow place into a pocket in the wall that is closed again. */
export async function throwOut(bot, what) {
    const c = cellOf(bot), room = side => { let n = 0; while (n < 6 && !solid(bot, c.plus(side.scaled(n + 1)).plus(UP))) n++; return n; }, wide = SIDES.map(side => [room(side), side]).sort((x, y) => y[0] - x[0])[0];
    // a pocket at the height it throws from, three deep: thrown at a wall it all falls back to its feet
    const firm = p => solid(bot, p) && !HOT.test(name(bot, p)) && !wetNear(bot, p) && !(bot.blockAt(p)?.hardness < 0) && !/chest|furnace|table|spawner|vault|barrel/.test(name(bot, p));
    let side = wide[1], pocket = null; if ((wide[0] < 5 || [2, 3, 4].some(k => solid(bot, c.offset(0, k, 0)))) && filler(bot)) pocket = SIDES.find(d => [1, 2, 3].every(k => firm(c.plus(d.scaled(k)).plus(UP)) && solid(bot, c.plus(d.scaled(k))))) ?? null;
    if (pocket) { side = pocket; await centre(bot); for (const k of [1, 2, 3]) { check(bot); await clear(bot, c.plus(side.scaled(k)).plus(UP)); } }
    await bot.lookAt(bot.entity.position.offset(side.x * 3, pocket ? 1.62 : 1.9, side.z * 3), true); await sleep(60);
    for (const [item, n] of Object.entries(what)) { check(bot); const id = bot.registry.itemsByName[item]?.id; if (id !== undefined) await Promise.race([bot.toss(id, null, n), sleep(4000)]).catch(() => {}); }
    if (pocket) { await sleep(400); await wallAt(bot, c.plus(side).plus(UP), 2); }
}
/** Room for a crafting table or a furnace: in a narrow hole one cell beside the bot is dug out. */
export async function makeRoom(bot) {
    if (world.getNearestFreeSpace(bot, 1, 6)) return; const c = cellOf(bot), ok = p => !HOT.test(name(bot, p)) && !wetNear(bot, p) && !(bot.blockAt(p)?.hardness < 0);
    for (const side of SIDES) for (const p of [c.plus(side).plus(UP), c.plus(side)]) { if (!ok(p) || !solid(bot, p.offset(0, -1, 0))) continue; check(bot); if (!solid(bot, p)) await wallAt(bot, p, 1); await clear(bot, p); if (world.getNearestFreeSpace(bot, 1, 6)) { console.log(`[route] made room at ${p}`); return; } }
}
/** The place to stand by a blaze cage: two steps from it with one cell between, a wall behind and beside, a roof. Blazes rise above whoever stands high and sink down to one who stands low, so it is on the floor. */
function nook(bot, cage) {
    const free = p => !solid(bot, p) && !HOT.test(name(bot, p)), list = [];
    for (const back of SIDES) for (const y of [0, -1, 1]) {
        const post = cage.plus(back.scaled(2)).offset(0, y, 0), front = back.scaled(-1), mid = post.plus(front), perp = new Vec3(back.z, 0, back.x), body = [post, post.plus(UP), mid, mid.plus(UP)];
        if (body.some(p => /lava/.test(name(bot, p)) || bot.blockAt(p)?.hardness < 0) || SIDES.some(q => /lava/.test(name(bot, post.plus(q))))) continue;
        const floor = p => solid(bot, p.offset(0, -1, 0)) && !HOT.test(name(bot, p.offset(0, -1, 0)));
        const open = [mid, mid.plus(perp), mid.minus(perp), cage.plus(perp), cage.minus(perp)].filter(p => free(p) && free(p.plus(UP))).length;
        // a place beside a drop: one blow of a blaze, or one step beside the bridge, and it lies in the lava thirty blocks below
        let drops = 0; for (let x = -1; x <= 1; x++) for (let z = -1; z <= 1; z++) { let deep = 0; const p = post.offset(x, 0, z); while (deep < 6 && !solid(bot, p.offset(0, -deep, 0)) && !solid(bot, p.offset(0, -deep - 1, 0))) deep++; if (deep > 4 || /lava/.test(name(bot, p.offset(0, -deep - 1, 0)))) drops++; }
        list.push({ post, front, mid, drops, score: -drops * 3 + open * 2 - (floor(post) ? 0 : 5) - (floor(mid) ? 0 : 2) - body.filter(p => solid(bot, p)).length - Math.abs(y) - post.distanceTo(bot.entity.position) * 0.1 - (Object.values(bot.players).some(p => p.entity && p.entity !== bot.entity && p.gamemode !== 3 && [post, mid].some(q => p.entity.position.distanceTo(q.offset(0.5, 0, 0.5)) < 1.8)) ? 20 : 0) }); // the other AI is in that one
    }
    return list.sort((a, b) => b.score - a.score)[0] ?? null;
}
/** Out of the nook at a blaze just beyond reach and back in: one step with many about, up to three when there are only one or two. Gives the number of blows. */
async function sally(bot, { post, front }, foe) {
    const base = post.offset(0.5, 0, 0.5), few = () => mobs(bot, 'blaze', 12).length <= 2, off = () => { const p = bot.entity.position; return Math.hypot(p.x - base.x, p.z - base.z); }, begin = Date.now(), had = bot.health;
    const ground = v => { const p = bot.entity.position.plus(v.scaled(0.7)).floored(); return solid(bot, p.offset(0, -1, 0)) && !HOT.test(name(bot, p.offset(0, -1, 0))) && !HOT.test(name(bot, p)); };
    let blows = 0, hit = 0; await sword(bot); await charged(bot);
    try {
        while (Date.now() - begin < (few() ? 6000 : 2600) && foe.isValid !== false && bot.health >= 13 && had - bot.health < 5 && !alarm.has(bot)) {
            check(bot); const lone = few(), far = reach(bot, foe); if (!lone && blows >= 2) break; if (Math.abs(foe.position.y - bot.entity.position.y) > 3.2) break;
            if (far <= 3 && aim(bot, foe)) { bot.setControlState('forward', false); await bot.lookAt(aim(bot, foe) ?? middle(foe), true); if (Date.now() - hit > 640) { bot.deactivateItem(); await blow(bot, foe); hit = Date.now(); blows++; await shieldUp(bot, true); } await sleep(30); continue; }
            const straight = foe.position.minus(bot.entity.position); straight.y = 0; const n = straight.norm() || 1, dir = off() < 0.9 || !lone ? front : straight.scaled(1 / n);
            if (off() > (lone ? 3.2 : 1.05) && dir.dot(bot.entity.position.minus(base)) > 0 || !ground(dir)) { if (Date.now() - begin > 1200 && !lone) break; bot.setControlState('forward', false); await bot.lookAt(middle(foe), true); await shieldUp(bot, true); await sleep(60); continue; }
            bot.deactivateItem(); await bot.lookAt(bot.entity.position.offset(dir.x * 4, 1.62, dir.z * 4), true); bot.setControlState('forward', true); await sleep(40);
        }
    } finally { bot.clearControlStates(); }
    // back in with the face to them
    if (off() < 1.6) { bot.deactivateItem(); for (const end = Date.now() + 1200; Date.now() < end && off() > 0.2 && bot.entity.position.minus(base).dot(front) > 0.1;) { await bot.lookAt(bot.entity.position.offset(front.x * 4, 1.62, front.z * 4), true); bot.setControlState('back', true); await sleep(30); } bot.clearControlStates(); await shieldUp(bot, true); }
    return blows;
}
/** Fights at the cage from its nook until it has `num` rods. False when it could not take its place. */
/** The last steps back into the nook, through its own walls: from above, below or beside it. */
async function digTo(bot, post) {
    for (let i = 0; i < 10 && !cellOf(bot).equals(post); i++) {
        check(bot); const c = cellOf(bot), d = post.minus(c); if (Math.abs(d.x) + Math.abs(d.z) > 5 || Math.abs(d.y) > 4) return false;
        if (!d.x && !d.z) { if (d.y > 0) return false; await clear(bot, c.offset(0, -1, 0)); for (let t = 0; t < 12 && cellOf(bot).y >= c.y; t++) await sleep(50); if (cellOf(bot).y >= c.y) return false; continue; }
        const side = SIDES.filter(q => q.x * d.x + q.z * d.z > 0).sort((a, b) => Math.abs(b.x * d.x + b.z * d.z) - Math.abs(a.x * d.x + a.z * d.z)); let moved = false;
        for (const q of side) if (!moved) moved = await stride(bot, q, Math.sign(d.y)); if (!moved && cellOf(bot).equals(c)) return false;
    }
    return cellOf(bot).equals(post);
}
async function ambush(bot, num, cage, end) {
    const have = () => amount(bagOf(bot), 'blaze_rod'), spot = nook(bot, cage); if (!spot) return false;
    const { post, front, mid } = spot, door = [mid.plus(UP), mid], walls = SIDES.filter(q => !q.equals(front)).flatMap(q => [post.plus(q), post.plus(q).plus(UP)]); walls.push(post.offset(0, 2, 0));
    const tally = { at: Date.now(), kills: 0 }; let window = null, windows = 0; let sallies = 0, blows = 0, kills = 0, hit = 0, told = 0, last = have(), met = Date.now(), lost = 0, trips = 0, fetched = 0; const began = Date.now(), home = () => cellOf(bot).equals(post), all = far => mobs(bot, 'blaze', far), dead = e => { if (e.name === 'blaze') { kills++; lull = Date.now(); } }; let lull = Date.now(), peeps = 0;
    const drops = () => Object.values(bot.entities).filter(e => e.name === 'item' && Math.abs(e.position.y - post.y) < 4 && e.position.distanceTo(post) < 11 && (() => { try { return bot.registry.items[e.getDroppedItem?.()?.type]?.name === 'blaze_rod'; } catch { return false; } })());
    console.log(`[nether] nook at ${post}, door ${front}, cage ${cage}, score ${spot.score.toFixed(1)}, ${spot.drops} drops beside it`); doors.set(bot, spot); bot.on('entityDead', dead);
    let crowds = 0; const crowd = () => all(5).filter(e => reach(bot, e) < 2 && aim(bot, e)).length, brake = setInterval(() => { if (!errand.getStore()?.dead && !home() && crowd() && bot.pathfinder.goal) bot.pathfinder.setGoal(null); }, 100); coming.add(bot);
    try {
        while (Date.now() < end && have() < num) {
            check(bot); await sleep(30); await quench(bot);
            if (have() !== last) { last = have(); console.log(`[nether] ${last} blaze rods after ${kills} kills in ${Math.round((Date.now() - began) / 1000)} s, health ${Math.round(bot.health)}`); }
            if (!amount(bagOf(bot), 'food') && bot.food < 18 && bot.health < 17 || amount(bagOf(bot), 'food') <= 4 && bot.health >= 17 && num - have() > 1) return 'hungry';
            if (Date.now() - told > 5000) { told = Date.now(); const b = all(40); console.log(`[nether] nook: at ${cellOf(bot).minus(post)}, health ${Math.round(bot.health)}, ${gear(bot)}, kills ${kills}, sallies ${sallies}/${blows}, windows ${windows}, rods ${have()} + ${drops().length} on the ground, ${b.length} blazes ${b.slice(0, 4).map(e => `${reach(bot, e).toFixed(1)}/${(e.position.y - bot.entity.position.y).toFixed(1)}${sees(bot, e) ? ' seen' : ''}`).join(', ')}`); }
            if (!home() && crowd()) { // they are upon it before it is inside: one is met with the sword, against more it needs walls where it stands
                if (crowds++ > 60) return 'lost';
                if (crowd() > 1 || bot.health < 14) { crowds += 9; console.log(`[nether] ${crowd()} blazes at arm's length before the nook, health ${Math.round(bot.health)}`); await shieldUp(bot, false); await heal(bot, 19); continue; }
                const one = all(5).find(e => reach(bot, e) < 2 && aim(bot, e)); if (one) { await sword(bot); await bot.lookAt(aim(bot, one) ?? middle(one), true); if (Date.now() - hit > 640) { bot.deactivateItem(); await blow(bot, one); hit = Date.now(); await shieldUp(bot, true); } } continue;
            }
            if (!home()) {
                await shieldUp(bot, false); if (++lost > 5) return 'lost';
                if (alarm.has(bot) || bot.health < 13) await heal(bot, 18); if (await digTo(bot, post)) continue;
                if (!await walk(bot, new pf.goals.GoalBlock(post.x, post.y, post.z), 1) && !home()) { if (alarm.has(bot) || bot.health < 13) await heal(bot, 18); await tunnel(bot, post, 1, () => null, 20); if (!home()) for (const side of SIDES) if (cellOf(bot).plus(side).equals(post)) await stepTo(bot, post); }
                continue;
            }
            lost = 0; if (!solid(bot, post.offset(0, -1, 0))) await wallAt(bot, post.offset(0, -1, 0), 1);
            const close = all(5).find(e => reach(bot, e) < 1.7 && aim(bot, e)); // one at arm's length first, then the walls
            if (close) { met = Date.now(); await sword(bot); await bot.lookAt(aim(bot, close) ?? middle(close), true); if (Date.now() - hit > 640) { bot.deactivateItem(); await blow(bot, close); blows++; hit = Date.now(); await shieldUp(bot, true); } if (bot.health >= 12) continue; /* three at once take twenty in six seconds: walls in time */ }
            if (window && (Date.now() > window.until || bot.health < 14 || window.foe.isValid === false || reach(bot, window.foe) > (window.far ?? 3))) window = null;
            if (walls.some(p => !solid(bot, p) && !window?.cell.equals(p) && !window?.low?.equals(p))) { await shieldUp(bot, false); await centre(bot); for (const p of walls) if (!solid(bot, p) && !window?.cell.equals(p) && !window?.low?.equals(p)) { if (all(4).some(e => reach(bot, e) < 1.2)) break; if (p.y === post.y + 2) await wallAt(bot, p.plus(front.scaled(-1)), 1); await wallAt(bot, p, 1); } }
            if (await siege(bot)) continue;
            if (alarm.has(bot) || bot.health < 13 || (bot.food < 17 && amount(bagOf(bot), 'food') && Date.now() - (bot.noMeal ?? 0) > 30000)) { await shieldUp(bot, false); await heal(bot, 19); hit = met = Date.now(); continue; }
            if (blocks(bot) < 12) return true;
            if (Date.now() - tally.at > 75000) { if (all(24).length >= 9 && kills - tally.kills < 3 && !process.env.NOLULL) return 'swarm'; tally.at = Date.now(); tally.kills = kills; }
            const foe = [...all(7), ...mobs(bot, 'skeleton', 6), ...mobs(bot, 'magma_cube', 6)].find(e => reach(bot, e) <= 3 && aim(bot, e));
            if (foe) {
                met = Date.now(); await sword(bot); await bot.lookAt(aim(bot, foe) ?? middle(foe), true);
                if (Date.now() - hit > 640) { bot.deactivateItem(); await blow(bot, foe); hit = Date.now(); await shieldUp(bot, true); }
                continue;
            }
            for (const p of door) if (solid(bot, p) && !p.equals(cage)) { await clear(bot, p); met = Math.max(met, Date.now() - 2500); }
            // one right behind a side wall: a window at eye height, and it is in reach
            const hid = !window && bot.health >= 16 && all(4).find(e => reach(bot, e) < 2.3 && !aim(bot, e) && e.position.y - post.y > -0.7 && e.position.y - post.y < 1.7);
            if (hid) { const d = hid.position.minus(bot.entity.position), side = [...SIDES].sort((a, b) => b.dot(d) - a.dot(d))[0], cell = post.plus(side).plus(UP); if (!side.equals(front) && solid(bot, cell) && side.dot(d) > Math.abs(side.x ? d.z : d.x)) { window = { cell, foe: hid, until: Date.now() + 4500 }; windows++; await shieldUp(bot, false); await clear(bot, cell); await sword(bot); await bot.lookAt(middle(hid), true); await shieldUp(bot, true); continue; } }
            // one that stands a block lower, right behind the wall: over the sill of a window as high as a door it is in reach. Seven stood there for minutes, and none was struck
            const under = !window && bot.health >= 16 && Date.now() - (bot.lowWindow ?? 0) > 1500 && all(4).find(e => reach(bot, e) < 2.7 && !aim(bot, e) && e.position.y - post.y <= -0.7 && e.position.y - post.y > -1.5);
            if (under) { const d = under.position.minus(bot.entity.position), side = [...SIDES].sort((a, b) => b.dot(d) - a.dot(d))[0], low = post.plus(side), cell = low.plus(UP); if (!side.equals(front) && side.dot(d) > Math.abs(side.x ? d.z : d.x) * 0.8 && ![low, cell].some(p => LEAVE.test(name(bot, p)))) { window = { cell, low, foe: under, until: Date.now() + 4500 }; windows++; bot.lowWindow = Date.now() + 4500; await shieldUp(bot, false); for (const p of [cell, low]) if (solid(bot, p)) await clear(bot, p); await sword(bot); await bot.lookAt(middle(under), true); await shieldUp(bot, true); console.log(`[nether] a window down to one ${reach(bot, under).toFixed(1)} away, ${aim(bot, under) ? 'in sight' : 'still hidden'}`); continue; } }
            // nobody comes: those that lost sight of it stand still behind the rock, some for minutes. A hole towards the nearest, and they are awake again
            if (!window && Date.now() - lull > 20000 && bot.health >= 17) {
                const eye = bot.entity.position.offset(0, 1.62, 0), line = e => { const m = middle(e), way = m.minus(eye), far = way.norm(), out = []; for (let k = 0.3; k < far; k += 0.2) { const p = eye.plus(way.scaled(k / far)).floored(); if (solid(bot, p) && !out.some(q => q.equals(p))) out.push(p); } return out; };
                const idle = all(6).filter(e => reach(bot, e) < 4.6 && !aim(bot, e) && Math.abs(e.position.y - post.y) < 2.6).map(e => ({ e, cells: line(e) })).find(({ cells }) => cells.length && cells.length <= 3 && !cells.some(p => LEAVE.test(name(bot, p)) || p.y < post.y) && cells.filter(p => Math.abs(p.x - post.x) <= 1 && Math.abs(p.z - post.z) <= 1).length === 1 && cells.every(p => { const beside = p.offset(0, p.y === post.y ? 1 : -1, 0); return Math.abs(p.x - post.x) > 1 || Math.abs(p.z - post.z) > 1 || solid(bot, beside); })); // one single hole in its own wall: through one two high it was thrown out, down into the lava
                lull = Date.now() - 18000; if (idle) { const cell = idle.cells.find(p => walls.some(w => w.equals(p))) ?? idle.cells[0]; window = { cell, foe: idle.e, until: Date.now() + 9000, far: 5.5 }; peeps++; await shieldUp(bot, false); for (const p of idle.cells) await clear(bot, p); await sword(bot); await bot.lookAt(middle(idle.e), true); await shieldUp(bot, true); console.log(`[nether] nobody comes: a hole of ${idle.cells.length} towards one ${reach(bot, idle.e).toFixed(1)} away, ${aim(bot, idle.e) ? 'in sight' : 'still hidden'} (${peeps})`); continue; }
            }
            const near = all(24).filter(e => sees(bot, e)); await sword(bot);
            const prey = near.find(e => reach(bot, e) < (all(12).length <= 2 ? 6 : 4.2) && Math.abs(e.position.y - post.y) < 2.6);
            if (prey && bot.health >= 15 && Date.now() - hit > 500) { const n = await sally(bot, spot, prey); sallies++; blows += n; hit = Date.now(); if (n) { met = Date.now(); continue; } }
            // rods lying about: out for them when nobody shoots, or when they have lain there a while
            if (drops().length && near.length === 0 && bot.health >= 11 && !all(6).length) { fetched = Date.now(); trips++; await shieldUp(bot, false); await gather(bot, 'blaze_rod'); continue; }
            // with blazes about: out to one rod close by and straight in again, nothing else on the way
            if (Date.now() - fetched > 12000 && bot.health >= 18 && near.length <= 4 && !all(6).some(b => reach(bot, b) < 2.2)) {
                const rod = drops().map(e => ({ e, spot: foothold(bot, e.position) })).filter(x => x.spot && x.spot.p.distanceTo(post) < 5 && x.spot.gulfs < 3 && !all(8).some(b => b.position.distanceTo(x.spot.p) < 1.8)).sort((a, b) => a.spot.p.distanceTo(post) - b.spot.p.distanceTo(post))[0];
                if (rod) { const n = have(), had = bot.health, t = Date.now(), p = rod.spot.p; fetched = t; trips++; await shieldUp(bot, false); if (await walk(bot, new pf.goals.GoalBlock(p.x, p.y, p.z), 1)) await sleep(150); await walk(bot, new pf.goals.GoalBlock(post.x, post.y, post.z), 1); console.log(`[nether] out for a rod ${p.minus(post)} and ${home() ? 'in again' : 'NOT in again'}: ${((Date.now() - t) / 1000).toFixed(1)} s, rods ${n} -> ${have()}, health ${Math.round(had)} -> ${Math.round(bot.health)}`); continue; }
            }
            if (!near.length && bot.health < 19 && bot.food < 20 && amount(bagOf(bot), 'food')) { await sleep(50); await skills.eatToHeal(bot).catch(() => {}); await sword(bot); continue; }
            if (near.length) { await bot.lookAt(middle(near[0]), true); await shieldUp(bot, true); } else await bot.lookAt(mid.offset(0.5, 1, 0.5), true);
            // they stay off and shoot: door shut, they lose sight of it, sink down and drift about, and some of them end up before the door
            if (near.length && Date.now() - met > 6000) { await shieldUp(bot, false); for (const p of [mid, mid.plus(UP)]) await wallAt(bot, p, 1); if (bot.health < 19 && bot.food < 20 && amount(bagOf(bot), 'food')) await skills.eatToHeal(bot).catch(() => {}); for (let i = 0; i < 40 && !alarm.has(bot); i++) { check(bot); await sleep(100); } met = Date.now(); }
        }
        return true;
    } finally { clearInterval(brake); coming.delete(bot); bot.off('entityDead', dead); doors.delete(bot); bot.deactivateItem(); console.log(`[nether] nook left: ${have()} rods, ${kills} kills, ${trips} trips, ${Math.round((Date.now() - began) / 1000)} s, health ${Math.round(bot.health)}`); }
}
/** Closes the bot in with blocks, eats and waits until it is well again. */
export async function heal(bot, enough = 17, wait = () => false, most = 45000) {
    if (foul(bot)) return; // a box in the dragon's breath is a grave
    await evict(bot); if (bot.health >= 7 && (hasShield(bot) || !mobs(bot, 'creeper', 7).length)) await duel(bot); // with one at arm's length no wall gets up
    bot.pathfinder.setGoal(null); bot.clearControlStates(); await centre(bot); const c = cellOf(bot), walls = [];
    for (const side of SIDES) for (const dy of [0, 1]) walls.push(c.plus(side).offset(0, dy, 0)); walls.push(c.offset(0, 2, 0));
    // the sides that are shot at come first
    const began = Date.now(), shots = ['blaze', 'skeleton', 'wither_skeleton', 'enderman'].flatMap(k => mobs(bot, k, 20)).filter(e => (e.name !== 'enderman' || mad(e)) && sees(bot, e)).map(e => e.position.minus(bot.entity.position)).map(d => d.scaled(1 / (d.norm() || 1))), facing = p => p.y > c.y + 1 ? -2 : Math.max(-1, ...shots.map(d => (p.x - c.x) * d.x + (p.z - c.z) * d.z)); walls.sort((a, b) => facing(b) - facing(a));
    const shut = () => walls.every(p => solid(bot, p));
    // no block goes where a mob is: any touch throws it back a step, no matter how weak. False when it is still there
    const inside = p => [...FOES, ...TOUCHY].flatMap(k => mobs(bot, k, 4)).find(e => { const w = 0.5 + (e.width ?? 0.6) / 2, q = e.position; return Math.abs(q.x - p.x - 0.5) < w && Math.abs(q.z - p.z - 0.5) < w && q.y < p.y + 1 && q.y + (e.height ?? 1.8) > p.y; });
    const push = async p => { if (solid(bot, p)) return true; const e = inside(p); if (!e) return true; if (TOUCHY.includes(e.name) && !raging(e) && !mad(e)) return false; pushed++; await bot.lookAt(middle(e), true); bot.attack(e); await sleep(120); return !inside(p); };
    let pushed = 0;
    // a mob in the way of a wall is struck until it is gone
    const strike = () => strikeOnce(bot);
    const wall = async () => { for (const p of walls) { if (p.y === c.y + 2 && !solid(bot, p) && !SIDES.some(side => solid(bot, p.plus(side))) && !solid(bot, p.plus(UP))) await wallAt(bot, p.plus(SIDES[0]), 1); if (!await push(p)) continue; { const q = bot.entity.position; if (!solid(bot, p) && Math.abs(q.x - p.x - 0.5) < 0.81 && Math.abs(q.z - p.z - 0.5) < 0.81 && p.y < c.y + 2) await centre(bot); } /* its own body a hair over the edge keeps the block out: one hut stood open all night */ await wallAt(bot, p, 1); } };
    for (let round = 0; round < 20 && !shut() && !foul(bot) && (round < 3 || Date.now() - began < 7000); round++) { check(bot); await quench(bot); await wall(); if (!shut() && round % 3 === 2) await strike(); }
    let closed = shut(); console.log(`[nether] healing at ${Math.round(bot.health)} health, ${closed ? `closed in after ${((Date.now() - began) / 1000).toFixed(1)} s${pushed ? `, ${pushed} pushed away` : ''}` : `NOT closed in: ${walls.filter(p => !solid(bot, p)).map(p => `${p.minus(c)} ${name(bot, p)}`).join(', ')}, with ${blocks(bot)} blocks`}`);
    // hungry but whole: a meal all the same. Without it one shut and opened its walls eight thousand times, until it had neither blocks nor a pickaxe left
    for (let n = 0; n < 3 && bot.food < 18 && amount(bagOf(bot), 'food') && !foul(bot); n++) { check(bot); const had = bot.food; await skills.eatToHeal(bot).catch(() => {}); if (bot.food <= had) { bot.noMeal = Date.now(); await sleep(300); break; } }
    for (const end = Date.now() + most; Date.now() < end && (wait() || bot.health < enough) && !foul(bot);) {
        check(bot); await quench(bot); if (await evict(bot)) continue; closed = shut(); if (!closed) { if (await strike()) { await wall(); closed = shut(); continue; } await wall(); closed = shut(); }
        if (bot.food < 20 && amount(bagOf(bot), 'food')) await skills.eatToHeal(bot).catch(() => {});
        if (bot.food < 18 && !amount(bagOf(bot), 'food')) break; if (!closed && bot.health >= enough && blocks(bot) < 1 && inNether(bot)) { console.log('[nether] no walls and none to be had: no waiting here'); break; }
        await sleep(300);
    }
    alarm.delete(bot);
    // out again on a side with ground to stand on
    const room = side => Math.min(9, ...[...FOES, ...TOUCHY].flatMap(k => mobs(bot, k, 9)).map(e => e.position.distanceTo(c.plus(side).offset(0.5, 0, 0.5)))); // the side with the most room comes first
    const way = doors.get(bot)?.post.equals(c) ? doors.get(bot).front : [...SIDES].sort((a, b) => room(b) - room(a)).find(side => solid(bot, c.plus(side).offset(0, -1, 0)) && !SIDES.some(s => /lava/.test(name(bot, c.plus(side).plus(s))))) ?? SIDES[0];
    for (const dy of [1, 0]) await clear(bot, c.plus(way).offset(0, dy, 0)); console.log(`[nether] out again with ${Math.round(bot.health)} health`);
}
const FOES = ['blaze', 'wither_skeleton', 'skeleton', 'magma_cube', 'piglin_brute', 'hoglin', 'zombie', 'spider', 'creeper', 'husk', 'stray', 'witch', 'zombie_villager', 'silverfish', 'cave_spider', 'drowned', 'pillager', 'vindicator', 'bogged', 'slime', 'phantom'], TOUCHY = ['enderman', 'zombified_piglin', 'piglin'];
/** One blow. A full swing also hits whoever stands beside the target, and one touched piglin brings the whole pack: with some about, it strikes as in a sprint, which has no sweep. */
const struck = new WeakMap();
async function blow(bot, foe) {
    const crowd = TOUCHY.flatMap(k => mobs(bot, k, 8)).some(e => e.id !== foe.id && !raging(e) && e.position.distanceTo(foe.position) < 3.5);
    // a peaceful one right beside the blaze: the sweep of the sword would hit it as well, and its anger is worse than a blaze
    if (crowd && foe.name === 'blaze' && bot.health >= 10 && ['zombified_piglin', 'piglin'].flatMap(k => mobs(bot, k, 5)).some(e => !raging(e) && Math.hypot(e.position.x - foe.position.x, e.position.z - foe.position.z) < 1.9 && Math.abs(e.position.y - foe.position.y) < 2.6)) return;
    if (crowd) { bot.setControlState('sprint', true); await sleep(50); }
    struck.set(bot, { at: Date.now(), name: foe.name, beside: TOUCHY.flatMap(k => mobs(bot, k, 8)).filter(e => e.id !== foe.id).map(e => `${e.name} ${e.position.distanceTo(foe.position).toFixed(1)}`).join(', ') });
    byItself(bot, () => bot.attack(foe)); if (crowd) bot.setControlState('sprint', false);
}
const packNear = (bot, far = 10) => ['zombified_piglin', 'piglin'].flatMap(k => mobs(bot, k, far)).some(raging);
const fury = new WeakMap(), sour = e => raging(e) || Date.now() - (fury.get(e) ?? 0) < 25000; // the sign comes and goes while it is still after the bot: one that showed it counts for a while
const raging = e => { const now = (Number(e.metadata?.[15] ?? 0) & 4) !== 0; if (now) fury.set(e, Date.now()); return now; }; // the server shows on a mob that it is attacking
/** Hits what is in reach and is after the bot. Those that only fight when provoked are left alone unless they are attacking. */
async function strikeOnce(bot, kinds = FOES) {
    const hurt = Date.now() - (bot.lastDamageTime ?? 0) < 3000, foe = [...kinds, ...(hurt ? TOUCHY : ['enderman'])].flatMap(kind => mobs(bot, kind, 7)).find(e => reach(bot, e) <= 3 && aim(bot, e) && (!TOUCHY.includes(e.name) || raging(e) || mad(e))); if (!foe) return false;
    await sword(bot); await charged(bot); if (reach(bot, foe) > 3.2) return true; await bot.lookAt(aim(bot, foe) ?? middle(foe), true); await blow(bot, foe); await sleep(640); return true;
}
async function strikeNear(bot) { for (let i = 0; i < 25 && !alarm.has(bot); i++) { check(bot); if (!await strikeOnce(bot)) return; } }
const middle = e => e.position.offset(0, (e.height ?? 1.8) * 0.5, 0);
const reach = (bot, e) => { const eye = bot.entity.position.offset(0, 1.62, 0), w = (e.width ?? 0.6) / 2, h = e.height ?? 1.8, p = e.position, clamp = (v, a, b) => Math.max(a, Math.min(b, v)); return eye.distanceTo(new Vec3(clamp(eye.x, p.x - w, p.x + w), clamp(eye.y, p.y, p.y + h), clamp(eye.z, p.z - w, p.z + w))); };
const mobs = (bot, kind, range) => Object.values(bot.entities).filter(e => e.name === kind && e.isValid !== false && e.position.distanceTo(bot.entity.position) <= range).sort((a, b) => reach(bot, a) - reach(bot, b));
const sees = (bot, e) => seesFrom(bot, bot.entity.position.offset(0, 1.62, 0), e);
function seesFrom(bot, eye, e) { const head = e.position.offset(0, (e.height ?? 1.8) * 0.88, 0), way = head.minus(eye), far = way.norm(); return far < 1 || !bot.world.raycast(eye, way.scaled(1 / far), far); }
export async function sword(bot) { const best = ['netherite_sword', 'diamond_sword', 'iron_sword', 'stone_sword', 'iron_axe', 'stone_axe'].map(n => bot.inventory.items().find(i => i.name === n)).find(Boolean); if (best && bot.heldItem?.name !== best.name) { await bot.equip(best, 'hand'); drawn.set(bot, Date.now()); } }
const drawn = new WeakMap(), charged = async bot => { const left = 620 - (Date.now() - (drawn.get(bot) ?? 0)); if (left > 0) await sleep(left); }; // a sword just drawn hits with a fifth of its strength
export async function shieldUp(bot, on) { if (bot.inventory.slots[45]?.name !== 'shield') { const s = bot.inventory.items().find(i => i.name === 'shield'); if (!s) return; await bot.equip(s, 'off-hand').catch(() => {}); } if (on) bot.activateItem(true); else byItself(bot, () => bot.deactivateItem()); }
/** Where to stand for something that lies there: a cell beside it or its own, with ground, as far from any drop as can be. Null when it lies over the edge. */
function foothold(bot, at) {
    const c = at.floored(), deep = p => { let k = 0; while (k < 6 && !solid(bot, p.offset(0, -1 - k, 0))) k++; return k > 3 || /lava/.test(name(bot, p.offset(0, -1 - k, 0))); }, free = p => !solid(bot, p) && !HOT.test(name(bot, p)); let best = null;
    for (const dy of [0, 1, -1]) for (let x = -1; x <= 1; x++) for (let z = -1; z <= 1; z++) {
        const p = c.offset(x, dy, z); if (!free(p) || !free(p.offset(0, 1, 0)) || !solid(bot, p.offset(0, -1, 0)) || HOT.test(name(bot, p.offset(0, -1, 0))) || Math.hypot(p.x + 0.5 - at.x, p.z + 0.5 - at.z) > 1.15) continue;
        let gulfs = 0; for (let u = -1; u <= 1; u++) for (let v = -1; v <= 1; v++) if ((u || v) && free(p.offset(u, 0, v)) && deep(p.offset(u, 0, v))) gulfs++;
        const score = gulfs * 3 + Math.hypot(p.x + 0.5 - at.x, p.z + 0.5 - at.z) + Math.abs(dy); if (!best || score < best.score) best = { p, score, gulfs };
    }
    return best;
}
async function gather(bot, item) {
    const over = new Set(); for (let i = 0; i < 4; i++) {
        const drop = Object.values(bot.entities).filter(e => e.name === 'item' && !over.has(e.id) && e.position.distanceTo(bot.entity.position) < 14 && (() => { try { return bot.registry.items[e.getDroppedItem?.()?.type]?.name === item; } catch { return false; } })())[0];
        if (!drop) return; const spot = foothold(bot, drop.position); if (!spot) { over.add(drop.id); console.log(`[nether] ${item} at ${drop.position.floored()} lies over the edge: left there`); continue; } const p = spot.p; if (!await walk(bot, new pf.goals.GoalNear(p.x, p.y, p.z, 0), 1)) return; await sleep(200);
    }
}

// ---- blazes ----
const isFortressSpawner = (bot, p) => bot.findBlocks({ point: p, matching: bot.registry.blocksByName.nether_bricks.id, maxDistance: 8, count: 6 }).length >= 6;
const WORN = { 5: 'helmet', 6: 'chestplate', 7: 'leggings', 8: 'boots' };
/** Puts armour and shield on, piece by piece, and says what it wears. */
export async function dress(bot) {
    for (const [slot, part] of Object.entries(WORN)) {
        const gold = part === 'boots' && bot.inventory.items().find(i => i.name === 'golden_boots'); // piglins leave one who wears gold alone
        if (gold) { await bot.equip(gold, 'feet').catch(() => {}); continue; }
        const best = ['netherite', 'diamond', 'iron', 'chainmail', 'golden', 'leather'].map(t => bot.inventory.items().find(i => i.name === `${t}_${part}`)).find(Boolean);
        if (best && !bot.inventory.slots[slot]) await bot.equip(best, { 5: 'head', 6: 'torso', 7: 'legs', 8: 'feet' }[slot]).catch(error => console.log(`[nether] ${part}: ${error.message}`));
    }
    if (!bot.inventory.slots[45]) { const shield = bot.inventory.items().find(i => i.name === 'shield'); if (shield) await bot.equip(shield, 'off-hand').catch(() => {}); }
    console.log(`[nether] wearing ${[5, 6, 7, 8, 45].map(i => bot.inventory.slots[i]?.name ?? 'nothing').join(', ')}`);
}
/** A carved pumpkin on the head: endermen do not mind being looked at by whoever wears one. Off again for the look that is meant to call one. */
export const masked = bot => bot.inventory.slots[5]?.name === 'carved_pumpkin';
export async function mask(bot, on = true) {
    try {
        if (on) { const p = bot.inventory.items().find(i => i.name === 'carved_pumpkin'); if (masked(bot) || !p || bot.currentWindow) return masked(bot); await bot.equip(p, 'head'); console.log('[nether] the carved pumpkin is on'); return true; }
        if (!masked(bot) || bot.currentWindow) return false; const helmet = ['netherite', 'diamond', 'iron', 'chainmail', 'golden', 'leather'].map(t => bot.inventory.items().find(i => i.name === `${t}_helmet`)).find(Boolean); if (helmet) await bot.equip(helmet, 'head'); else await bot.unequip('head');
    } catch (error) { check(bot); console.log(`[nether] carved pumpkin: ${error.message}`); }
    return masked(bot);
}
/** Beats out the fire it stands in or beside. */
async function quench(bot) {
    const c = cellOf(bot); if (/lava/.test(name(bot, c)) || /lava/.test(name(bot, c.plus(UP)))) { lavaWatch(bot); for (let i = 0; i < 80 && bathing.has(bot); i++) await sleep(100); return; }
    for (const p of [c, c.plus(UP), ...SIDES.map(side => c.plus(side))]) if (/^(soul_)?fire$/.test(name(bot, p))) { bot.pathfinder.setGoal(null); await Promise.race([bot.dig(bot.blockAt(p), true).catch(() => {}), sleep(600)]); }
}
/** Eyes down: a look that would meet a calm enderman's eyes goes below them, as players do. Only while `staring` is it left alone. */
const staring = new WeakSet(), modest = new WeakSet();
function lower(bot, yaw, pitch) {
    if (staring.has(bot)) return pitch;
    const eye = bot.entity.position.offset(0, 1.62, 0), them = Object.values(bot.entities).filter(e => e.name === 'enderman' && !mad(e)).map(e => e.position.offset(0, 2.55, 0).minus(eye)).map(d => ({ d, far: d.norm() })).filter(x => x.far > 0.3 && x.far < 70);
    const meets = p => { const x = -Math.sin(yaw) * Math.cos(p), y = Math.sin(p), z = -Math.cos(yaw) * Math.cos(p); return them.some(({ d, far }) => (x * d.x + y * d.y + z * d.z) / far > 1 - 0.07 / far); };
    let p = pitch; while (p > -1.45 && meets(p)) p -= 0.12; return Math.max(p, -1.5);
}
export function eyesDown(bot) {
    bot.autoEat?.setOpts({ minHealth: 0, minHunger: 5 }); // the hunts and the dragon fight choose their own time for a meal
    if (modest.has(bot)) return; modest.add(bot); trace(bot, worldKey(bot), inNether); tellFoes(bot); const look = bot.look; bot.look = (yaw, pitch, force) => look(yaw, lower(bot, yaw, pitch), force);
    const timer = setInterval(() => { if (!bot.entity) return; const p = lower(bot, bot.entity.yaw, bot.entity.pitch); if (p !== bot.entity.pitch) bot.entity.pitch = p; }, 50); bot.once('end', () => clearInterval(timer));
}
const hunt = job => async (bot, num) => { eyesDown(bot); await enterNether(bot); rest(bot); await dress(bot); const off = guard(bot);
    try { await netherGrave(bot).catch(error => { check(bot); console.log(`[nether] grave: ${error.message}`); });
        for (let round = 0; ; round++) { // some call to the game never comes back now and then: noticed after 25 s without a step, and begun anew
            const mine = { at: Date.now(), where: '' }; let timer, spot = '';
            const hung = new Promise(ok => { timer = setInterval(() => { const now = `${bot.entity.position.floored()}|${bot.targetDigBlock?.position ?? ''}` /* by hand a brick takes ten seconds: that is no standstill */; if (now !== spot) { spot = now; mine.at = Date.now(); } if (Date.now() - mine.at > 25000) ok('hung'); }, 1000); });
            const work = errand.run(mine, () => job(bot, num)); work.catch(() => {});
            try { if (await Promise.race([work, hung]) !== 'hung') return; } finally { clearInterval(timer); mine.dead = true; }
            console.log(`[nether] hung after ${mine.where}; begun anew`); check(bot);
            unmake(bot); alarm.delete(bot); forted.delete(bot); bot.pathfinder.setGoal(null); bot.clearControlStates(); bot.stopDigging(); if (round > 8) throw new CannotGet('the hunt hung again and again');
        }
    } finally { off(); }
};
/** A spot on this mob that is in plain sight from the eyes, or null: nothing is struck through a wall. */
function aim(bot, e) {
    const eye = bot.entity.position.offset(0, 1.62, 0), h = e.height ?? 1.8, w = (e.width ?? 0.6) * 0.35;
    for (const y of e.name === 'enderman' ? [0.5, 0.4, 0.6, 0.25] : [0.5, 0.75, 0.25, 0.9, 0.1]) for (const [x, z] of [[0, 0], [w, 0], [-w, 0], [0, w], [0, -w]]) { const p = e.position.offset(x, h * y, z), way = p.minus(eye), far = way.norm(); if (far < 0.8 || !bot.world.raycast(eye, way.scaled(1 / far), far)) return p; }
    return null;
}
/** Away from the blazes: whole again first, then out through the thickest wall. */
/** On its way out it still answers what is at arm's length: nobody gets away from a mob that stands in him. */
async function fend(bot) {
    let blows = 0, hit = drawn.get(bot) ?? 0; const had = Math.round(bot.health), began = Date.now(), first = [];
    while (Date.now() - began < 12000 && bot.health > 0 && !foul(bot)) {
        check(bot); const bone = mobs(bot, 'wither_skeleton', 6).find(e => Math.abs(e.position.y - bot.entity.position.y) < 3 && (sees(bot, e) || reach(bot, e) < 2.5));
        if (bone) { first.push(bone.name); if (reach(bot, bone) > 3.2) await expect(bot, bone); if (await duel(bot)) continue; break; }
        const foe = mobs(bot, 'blaze', 4).find(e => reach(bot, e) < 1.9 && aim(bot, e)) ?? intruder(bot); if (!foe) break;
        first.push(foe.name); await sword(bot); await bot.lookAt(aim(bot, foe) ?? middle(foe), true); if (Date.now() - hit > 640) { bot.deactivateItem(); await blow(bot, foe); blows++; hit = Date.now(); await shieldUp(bot, true); } await sleep(30);
    }
    if (!first.length) return false; await shieldUp(bot, false); console.log(`[nether] on the way out: ${first[0]} at arm's length, ${blows} blows, health ${had} -> ${Math.round(bot.health)}`); return true;
}
async function retreat(bot, far = 28, stock = true) { leaving.add(bot); try { return await goAway(bot, far, stock); } finally { leaving.delete(bot); } }
async function goAway(bot, far, stock) {
    const home = nest(bot); if (home && home.distanceTo(bot.entity.position) > far - 2 && bot.health >= 14 || !mobs(bot, 'blaze', 32).length && bot.health >= 18) return;
    const start = cellOf(bot), away = p => home ? Math.hypot(p.x - home.x, p.z - home.z) : p.distanceTo(start);
    const choose = c => SIDES.filter(side => !home || away(c.plus(side.scaled(6))) > away(c) + 1).map(side => { const line = Array.from({ length: 12 }, (_, k) => c.plus(side.scaled(k + 1))); return { side, score: line.filter(p => solid(bot, p)).length + line.filter(p => solid(bot, p.offset(0, -1, 0))).length - 6 * line.filter(p => HOT.test(name(bot, p)) || /lava/.test(name(bot, p.offset(0, -1, 0)))).length + (away(c.plus(side.scaled(12))) - away(c)) }; }).sort((x, y) => y.score - x.score)[0]?.side ?? SIDES[0];
    // well again behind walls, and long enough out of their sight that they forget about it; then out at the back
    let way = choose(start); doors.set(bot, { post: start, front: way }); await shieldUp(bot, false); const shutAt = Date.now(); await heal(bot, bot.food >= 18 || amount(bagOf(bot), 'food') ? 20 : 17, () => Date.now() - shutAt < 9000); doors.delete(bot);
    console.log(`[nether] leaving the blazes, health ${Math.round(bot.health)}, way ${way}, ${blocks(bot)} blocks`); let boxes = 0, still = 0;
    for (let i = 0; i < 40 + far && away(cellOf(bot)) < far; i++) {
        if (blocks(bot) <= 14 && away(cellOf(bot)) > 20) { console.log(`[nether] the last ${blocks(bot)} blocks are for its walls: no further than ${cellOf(bot)}`); break; } // one spent them all on a bridge, stood out there in the open, and was burned to death
        check(bot); await quench(bot); await fend(bot);
        if (alarm.has(bot) || bot.health < 13) { if (boxes++ > 6 && bot.health >= 9) alarm.delete(bot); else { const c = cellOf(bot); way = choose(c); doors.set(bot, { post: c, front: way }); const at = Date.now(); await heal(bot, 19, () => Date.now() - at < 6000); doors.delete(bot); } }
        if (boneClose(bot)) continue; // to the fight at once
        const c = cellOf(bot); if (!await stride(bot, way, 0) && !await stride(bot, way, 1) && !await stride(bot, way, -1)) { const across = SIDES.filter(x => x.dot(way) === 0).sort((a, b) => away(c.plus(b)) - away(c.plus(a))); let moved = false; for (const x of across) if (!moved) moved = await stride(bot, x, 0) || await stride(bot, x, 1); if (!moved && !boneClose(bot) && ++still > 4) break; }
        if (boneClose(bot)) continue; const now = cellOf(bot), eyes = mobs(bot, 'blaze', 20).filter(e => sees(bot, e)); if (now.equals(c)) continue;
        // the way behind is closed, and every side one of them looks in from
        if (eyes.length || away(now) < 12) for (const p of [c.plus(UP), c]) if (!p.equals(now) && !p.equals(now.plus(UP))) await wallAt(bot, p, 1);
        for (const e of eyes.slice(0, 3)) { const d = e.position.minus(bot.entity.position), side = [...SIDES].sort((a, b) => b.dot(d) - a.dot(d))[0]; if (blocks(bot) < 12 || boneClose(bot)) break; if (!side.equals(way)) for (const p of [now.plus(side).plus(UP), now.plus(side)]) await wallAt(bot, p, 1); if (d.y > 2) await wallAt(bot, now.offset(0, 2, 0), 1); }
    }
    console.log(`[nether] away from the blazes at ${cellOf(bot)}, ${home ? Math.round(away(cellOf(bot))) : '?'} blocks off, health ${Math.round(bot.health)}, ${boxes} stops`); if (bot.health < 17) await heal(bot, 19); if (stock) await supply(bot);
}
export const blazeRods = hunt(async (bot, num) => {
    const have = () => amount(bagOf(bot), 'blaze_rod');
    await mask(bot, false); let spawner = known(bot).blazes ? new Vec3(known(bot).blazes.x, known(bot).blazes.y, known(bot).blazes.z) : null;
    const cage = () => sight(bot, 'spawner', 20).filter(p => isFortressSpawner(bot, p)).sort((a, b) => a.distanceTo(bot.entity.position) - b.distanceTo(bot.entity.position))[0] ?? null;
    if (!spawner) {
        const bricks = await search(bot, 'fortress', () => { const other = known(bot).blazes; if (other) return { spot: new Vec3(other.x, other.y, other.z) }; const spot = cage(); // the other AI may have found it first
            if (spot) return { spot }; const found = sight(bot, 'nether_bricks'); return found.length >= 4 ? { found } : null; });
        if (!bricks) throw new CannotGet('found no Nether fortress'); spawner = bricks.spot ?? null; const goal = spawner ?? bricks.found[0], stock = Math.round(Math.min(384, bot.entity.position.distanceTo(goal) * 1.1 + 60)); if (blocks(bot) < stock) { await refill(bot, stock); if (blocks(bot) < stock * 0.75) { supplied.delete(bot); await supply(bot, stock * 0.75, stock); } }
        console.log(`[nether] fortress seen, ${spawner ? `blaze spawner at ${spawner}` : `bricks at ${bricks.found[0]}`}`);
        // walk the fortress until a spawner comes into view
        for (let i = 0, been = []; i < 14 && !spawner; i++) {
            const all = sight(bot, 'nether_bricks', 20000).filter(p => been.every(b => Math.hypot(b.x - p.x, b.z - p.z) > 40)); if (!all.length) break;
            const goal = all.sort((a, b) => a.distanceTo(bot.entity.position) - b.distanceTo(bot.entity.position))[0]; been.push(goal);
            const seen = await tunnel(bot, goal, 3, cage, 250); check(bot); if (seen && seen !== true) spawner = seen; else spawner = cage();
        }
        if (!spawner) throw new CannotGet('found a fortress but no blaze spawner in it');
        remember(bot, { blazes: spawner });
    }
    // blocks for many forts first, while the blazes can't see it yet: here, in the rock, and again on the way
    const stock = Math.round(Math.min(384, Math.max(128, bot.entity.position.distanceTo(spawner) * 1.1 + 60))); // the way there may be one long bridge
    if (blocks(bot) < stock && bot.entity.position.distanceTo(spawner) > 26) { await refill(bot, stock); if (blocks(bot) < stock * 0.75) { supplied.delete(bot); await supply(bot, stock * 0.75, stock); } console.log(`[nether] stocked up: ${blocks(bot)} blocks`); }
    if (bot.entity.position.distanceTo(spawner) > 48) { await tunnel(bot, spawner, 38); check(bot); }
    for (let i = 0; i < 3 && blocks(bot) < 96 && bot.entity.position.distanceTo(spawner) > 18; i++) { supplied.delete(bot); await supply(bot, 96, 192); /* a box takes nine, and it needs twenty or more of them */ if (alarm.has(bot)) await heal(bot); }
    if (bot.entity.position.distanceTo(spawner) > 9) { await tunnel(bot, spawner.offset(0, 0, 0), 5); check(bot); }
    if (blocks(bot) < 60) { await supply(bot, 60, 160); if (bot.entity.position.distanceTo(spawner) > 9) await tunnel(bot, spawner, 5); check(bot); }
    for (let i = 0; i < 4 && blocks(bot) < 40; i++) { if (alarm.has(bot)) await heal(bot, 19); await refill(bot, 90); check(bot); } // without blocks no wall: rather from the fortress itself than none
    console.log(`[nether] blocks for forts: ${blocks(bot)}`);
    console.log(`[nether] fighting blazes at ${cellOf(bot)}`);
    let lulls = 0; const lull = async () => {
        lulls++; const had = mobs(bot, 'blaze', 48).length; console.log(`[nether] ${had} blazes are too many: away from here until they are gone, health ${Math.round(bot.health)}`); await retreat(bot, 46, false); if (blocks(bot) < 14) { console.log(`[nether] ${blocks(bot)} blocks are no walls to wait behind: some first`); await ashore(bot, 48); alarm.delete(bot); check(bot); } const at = Date.now();
        await heal(bot, 19, () => Date.now() - at < 110000, 130000); console.log(`[nether] after the wait: ${mobs(bot, 'blaze', 64).length} blazes left of ${had}, ${Math.round(bot.entity.position.distanceTo(spawner))} blocks off, health ${Math.round(bot.health)}`);
        if (blocks(bot) < 110) { supplied.delete(bot); await supply(bot, 110, 256); } await tunnel(bot, spawner, 5); check(bot);
    };
    for (const end = Date.now() + 1800000; Date.now() < end && have() < num;) { check(bot);
        // home while its pickaxes still last for the way: without one it is stranded here
        if (num - have() > 1 && tools(bot) < 110 && bot.health >= 15 && known(bot).nether) { console.log(`[nether] pickaxes and wood for ${tools(bot)} blocks only, ${have()} rods: home to stock up`); await retreat(bot); await leaveNether(bot); throw new CannotGet('home to stock up: get stone pickaxes and 6 logs first, then come back'); }
        // too many at once: mobs vanish when nobody is within thirty-two blocks of them for a while
        if (mobs(bot, 'blaze', 32).length >= 9 && lulls < 5 && !process.env.NOLULL) await lull(); const how = await ambush(bot, num, spawner, end); if (!how) break; if (how === 'hungry') { console.log('[nether] low on food: away from the blazes while it can, and home to stock up'); await retreat(bot); if (known(bot).nether) await leaveNether(bot); throw new CannotGet('no food left, get food first'); } if ((how === 'swarm' || how === 'lost') && have() < num) { if (lulls < 6) await lull(); else if (how === 'lost') break; continue; } if (have() < num && blocks(bot) < 70) { await supply(bot); if (bot.entity.position.distanceTo(spawner) > 9) await tunnel(bot, spawner, 5); if (blocks(bot) < 12) break; } }
    // never after them in the open: that killed it nearly every time. Away, and another try later
    if (have() < num && nook(bot, spawner)) { console.log(`[nether] ${have()} rods from the nook in the time there was: away, and again later`); await retreat(bot, 46); throw new CannotGet('not enough blaze rods yet'); }
    if (have() < num) console.log('[nether] no place for a nook: after them');
    const moves = new pf.Movements(bot); moves.canDig = false; moves.maxDropDown = 2; moves.allowParkour = false; moves.allowSprinting = false; moves.allow1by1towers = false; moves.scafoldingBlocks = [];
    let told = 0, at = 0, dug = Date.now(), hit = 0, kills = 0, goal = '', safe = '', calm = Date.now(), last = have();
    const dead = e => { if (e.name === 'blaze') kills++; }; bot.on('entityDead', dead);
    try {
        for (const end = Date.now() + 900000; Date.now() < end && have() < num;) {
            check(bot); await sleep(50); await quench(bot);
            if (have() !== last) { last = have(); console.log(`[nether] ${last} blaze rods after ${kills} kills, health ${Math.round(bot.health)}`); }
            if (Date.now() - told > 5000) { told = Date.now(); const b = mobs(bot, 'blaze', 40); console.log(`[nether] at ${cellOf(bot)} health ${Math.round(bot.health)}, ${gear(bot)}, kills ${kills}, ${b.length} blazes ${b.slice(0, 4).map(e => `${reach(bot, e).toFixed(1)}/${(e.position.y - bot.entity.position.y).toFixed(1)}${sees(bot, e) ? ' seen' : ''}`).join(', ')}, goal ${goal}`); }
            if (await siege(bot)) { goal = ''; continue; }
            if (alarm.has(bot) || (bot.food < 17 && amount(bagOf(bot), 'food') && Date.now() - (bot.noMeal ?? 0) > 30000) || bot.health < (mobs(bot, 'blaze', 6).filter(e => reach(bot, e) < 3.5).length > 2 ? 18 : mobs(bot, 'blaze', 14).filter(e => sees(bot, e)).length > 1 ? 16 : LOW)) { bot.pathfinder.setGoal(null); goal = ''; await shieldUp(bot, false); await heal(bot, 19); hit = Date.now(); continue; }
            if (blocks(bot) < 70 && await supply(bot)) { goal = ''; if (bot.entity.position.distanceTo(spawner) > 9) await tunnel(bot, spawner, 5); continue; }
            if (await strikeOnce(bot, ['skeleton', 'magma_cube'])) continue;
            const blaze = mobs(bot, 'blaze', 16).find(e => e.position.y > spawner.y - 4.5 && Math.abs(e.position.y - bot.entity.position.y) < 9 && (reach(bot, e) < 9 || sees(bot, e)));
            if (!blaze) {
                await shieldUp(bot, false); await gather(bot, 'blaze_rod');
                if ((bot.health < 19 || bot.food < 18) && bot.food < 20 && amount(bagOf(bot), 'food')) await skills.eatToHeal(bot).catch(() => {});
                if (bot.entity.position.distanceTo(spawner) > 7 && Date.now() - calm > 3000) { calm = Date.now(); await tunnel(bot, spawner, 5, () => mobs(bot, 'blaze', 6)[0], 40); }
                goal = ''; continue;
            }
            const far = reach(bot, blaze), here = String(cellOf(bot)); if (!goal && bot.entity.onGround && here !== safe && bot.health >= LOW) { safe = here; await parapet(bot); }
            // near, but walls between, and no way round for a while: back to the cage through the wall
            if (far > 3 && Date.now() - Math.max(hit, dug) > 8000) { dug = Date.now(); bot.pathfinder.setGoal(null); goal = ''; await shieldUp(bot, false); const there = blaze.position.distanceTo(spawner) < 7 ? blaze.position.floored() : spawner; await tunnel(bot, there, 1, () => mobs(bot, 'blaze', 6).find(e => reach(bot, e) <= 3 && sees(bot, e)), 14); continue; }
            if (far <= 3) {
                if (goal) { bot.pathfinder.setGoal(null); goal = ''; }
                await bot.lookAt(middle(blaze), true);
                if (Date.now() - hit > 640) { bot.deactivateItem(); await sword(bot); await blow(bot, blaze); hit = Date.now(); await shieldUp(bot, true); }
            } else {
                await sword(bot); const p = blaze.position.floored(), want = String(p);
                if (blaze.position.y - bot.entity.position.y < 3.5 && blaze.position.distanceTo(spawner) < 14 && far < 14) { if (goal !== want) { goal = want; bot.pathfinder.setMovements(moves); at = Date.now(); bot.pathfinder.setGoal(new pf.goals.GoalNearXZ(p.x, p.z, 1), true); } else if (!bot.pathfinder.isMoving() || Date.now() - at > 4000) { await bot.lookAt(middle(blaze), true); await shieldUp(bot, true); await sleep(200); } }
                else { if (goal) { bot.pathfinder.setGoal(null); goal = ''; } await bot.lookAt(middle(blaze), true); await shieldUp(bot, true); await sleep(250); }
            }
        }
    } finally { bot.off('entityDead', dead); bot.pathfinder.setGoal(null); bot.deactivateItem(); }
    await gather(bot, 'blaze_rod'); await retreat(bot);
});

/** Whatever comes next, first out of the blazes' reach, behind walls. */
export const quitBlazes = async bot => { if (mobs(bot, 'blaze', 24).length) { console.log('[nether] blazes near: away from them first'); await flee(bot); } };
const flee = hunt(async bot => { await retreat(bot); });
/** The long way back to the portal, with the same care as the way out. */
/** How many more blocks its pickaxes can dig. */
const digs = bot => { const bag = bagOf(bot); return bot.inventory.items().filter(i => i.name.endsWith('_pickaxe')).reduce((n, i) => n + Math.max(0, (i.maxDurability ?? 59) - (i.durabilityUsed ?? 0)), 0) + Math.floor((bag.cobblestone ?? 0) / 3) * 131; };
/** Never off into the open while endermen are angry with it: from a pillar or a roof first, and off below ground when there are several. */
async function settle(bot) {
    const cross = () => mobs(bot, 'enderman', 32).filter(mad).length;
    for (let i = 0; i < 4 && cross() && bot.health > 0; i++) { check(bot); const n = cross(), had = Math.round(bot.health), high = towerHeight(bot); alarm.delete(bot); high ? await tower(bot, high, false, 60000) : await eaves(bot, false, 60000); if (bot.health < 15) await heal(bot, 18); alarm.delete(bot); console.log(`[nether] before it goes on: ${n} angry endermen, ${cross()} now, health ${had} -> ${Math.round(bot.health)}`); }
}
export const lumber = hunt(async bot => { await settle(bot); await keepDigging(bot); await fetchStems(bot); });
export const homeward = hunt(async (bot, portal) => { await settle(bot); if (mobs(bot, 'blaze', 24).length) await retreat(bot); console.log(`[nether] home to the portal at ${portal}, ${Math.round(portal.distanceTo(bot.entity.position))} blocks, health ${Math.round(bot.health)}, ${gear(bot)}`); await around(bot, portal); /* not through the blazes again */ await follow(bot, portal, 6, () => null); /* the way it came costs nothing */ check(bot); if (portal.distanceTo(bot.entity.position) < 12 && await walk(bot, new pf.goals.GoalNear(portal.x, portal.y, portal.z, 3), 1)) return; const stock = Math.round(Math.min(384, portal.distanceTo(bot.entity.position) * 1.1 + 40, blocks(bot) + digs(bot) / 4 /* the pickaxes have to last for the way as well */)); console.log(`[nether] its pickaxes are good for ${digs(bot)} more blocks`); if (blocks(bot) < stock * 0.75) { supplied.delete(bot); await supply(bot, stock * 0.75, stock); console.log(`[nether] ${blocks(bot)} blocks for the way home`); } await tunnel(bot, portal, 6); });
/** Wither skeletons near: they hit hardest in a fortress, and are too tall for the fort. */
const waited = new WeakMap(), sieges = new WeakMap(); // when the last one ended: one that does not come is not waited for again and again
/** Sword and shield against a wither skeleton at arm's length: building takes longer than it needs to kill. */
/** The dragon's breath lies here: whatever the bot is doing, it has to get out. */
export const foul = bot => Object.values(bot.entities).some(e => e.name === 'area_effect_cloud' && Math.hypot(e.position.x - bot.entity.position.x, e.position.z - bot.entity.position.z) < Number(e.metadata?.[8] ?? 3) + 0.8 && e.position.y - bot.entity.position.y < 2.3 && e.position.y - bot.entity.position.y > -1.2);
const gear = bot => { const s = bot.inventory.slots[45]; return `food ${bot.food} + ${amount(bagOf(bot), 'food')}, shield ${s?.name === 'shield' ? `${336 - (s.durabilityUsed ?? 0)} left` : 'NONE'}`; };
async function expect(bot, foe) {
    bot.pathfinder.setGoal(null); bot.clearControlStates(); await sword(bot); await shieldUp(bot, true); const began = Date.now(), had = bot.health;
    while (Date.now() - began < 5000 && foe.isValid && reach(bot, foe) > 3.2 && bot.health > had - 6) { check(bot); await bot.lookAt(middle(foe), true); await sleep(50); }
}
const fighting = new WeakSet();
async function duel(bot) { fighting.add(bot); try { return await duelOn(bot); } finally { fighting.delete(bot); } }
async function duelOn(bot) {
    const cross = far => ['zombified_piglin', 'piglin'].flatMap(k => mobs(bot, k, far)).filter(raging); if (cross(5).length > 2) return false; // a whole pack: walls
    const foe = () => [...mobs(bot, 'wither_skeleton', 6), ...mobs(bot, 'hoglin', 5), ...mobs(bot, 'enderman', 6).filter(mad), ...cross(6)].find(e => reach(bot, e) <= 3.4 && Math.abs(e.position.y - bot.entity.position.y) < 3 && aim(bot, e)); // any part of it in sight counts: its head may be behind a block while it strikes
    if (!foe() || bot.health < 7 || foul(bot)) return false;
    const had = Math.round(bot.health); bot.pathfinder.setGoal(null); bot.clearControlStates(); await sword(bot); await shieldUp(bot, true); let hit = drawn.get(bot) ?? 0, blows = 0, met = Date.now(), swung = 0, ready = Date.now();
    const swing = e => { if (['wither_skeleton', 'hoglin', 'enderman', ...TOUCHY].includes(e.name) && reach(bot, e) < 4.5) swung = Date.now(); }; bot.on('entitySwingArm', swing); // it needs a second for its next blow: only then the shield goes down
    try {
    for (const end = Date.now() + 20000; Date.now() < end && bot.health >= 7 && !foul(bot);) {
        check(bot); const e = foe(); if (!e) { const back = [...mobs(bot, 'wither_skeleton', 8), ...angryOnes(bot, 8), ...cross(8)][0]; if (Date.now() - met > (angryNear(bot, 9) ? 2500 : blows ? 1300 : 500)) break; bot.setControlState('back', false); if (back) await bot.lookAt(back.name === 'enderman' ? back.position.offset(0, 1.2, 0) : middle(back), true); await sleep(50); continue; } // struck back a step, it comes again
        met = Date.now(); const eyes = e.name === 'enderman' && mad(e) ? e.position.offset(0, 2.55, 0) : null, stare = !!eyes && !bot.world.raycast(bot.entity.position.offset(0, 1.62, 0), eyes.minus(bot.entity.position.offset(0, 1.62, 0)).normalize(), eyes.distanceTo(bot.entity.position.offset(0, 1.62, 0))); await bot.lookAt(stare ? eyes : aim(bot, e) ?? middle(e), true); // an enderman that is looked in the eyes stands still and does not strike
        // one that stands in the bot itself strikes past any shield: a step back, and no waiting for the right moment
        const gap = Math.hypot(e.position.x - bot.entity.position.x, e.position.z - bot.entity.position.z), on = gap < 0.9, d = bot.entity.position.minus(e.position); d.y = 0; const l = d.norm() || 1, behind = bot.entity.position.plus(d.scaled(0.8 / l)).floored();
        bot.setControlState('back', on && solid(bot, behind.offset(0, -1, 0)) && !HOT.test(name(bot, behind)) && !HOT.test(name(bot, behind.offset(0, -1, 0))));
        if (Date.now() - hit > 640 && reach(bot, e) <= 3 && (on || (stare && mobs(bot, 'enderman', 6).filter(mad).length === 1) || Date.now() - swung < 350 || Date.now() - Math.max(swung, hit, ready) > 1500)) { swung = 0; bot.deactivateItem(); await sword(bot); await blow(bot, e); hit = Date.now(); blows++; await shieldUp(bot, true); }
        await sleep(25);
    }
    } finally { bot.off('entitySwingArm', swing); bot.setControlState('back', false); }
    await shieldUp(bot, false); if (bot.health >= LOW) alarm.delete(bot); console.log(`[nether] duel at arm's length, ${blows} blows, health ${had} -> ${Math.round(bot.health)}${had - bot.health > 3 ? `, ${gear(bot)}` : ''}`); return true;
}
/** For the log: who is near when it is hit. */
export const about = bot => FOES.flatMap(k => mobs(bot, k, 16)).sort((a, b) => reach(bot, a) - reach(bot, b)).slice(0, 3).map(e => `${e.name} ${reach(bot, e).toFixed(1)}${aim(bot, e) ? ' in the open' : ''}${shun.get(e) > Date.now() ? ' shunned' : ''}, ${(e.position.y - bot.entity.position.y).toFixed(1)} up`).join('; ') || 'nobody';
/** Who bars the way on a walk: a creeper from further off, the others at arm's length. */
export const threat = bot => FOES.flatMap(k => mobs(bot, k, 9)).filter(e => !(shun.get(e) > Date.now()) && Math.abs(e.position.y - bot.entity.position.y) < 3 && reach(bot, e) < (e.name === 'creeper' ? hasShield(bot) ? 5.5 : 7.5 : 3.3) && aim(bot, e)).sort((a, b) => reach(bot, a) - reach(bot, b))[0];
/** Clears the way with sword and shield. A creeper that hisses gets the shield: nothing of its blast comes through. */
/** A creeper and no shield (nine blasts wear one out): four blows take longer than its fuse, in full iron as well it is death. A wall between them takes the blast; without blocks it runs. */
const hasShield = bot => bot.inventory.slots[45]?.name === 'shield' || bot.inventory.items().some(i => i.name === 'shield');
async function noShield(bot, foe) {
    const had = Math.round(bot.health), begin = Date.now(), near = () => foe.isValid !== false && foe.position.distanceTo(bot.entity.position), front = () => { const d = foe.position.minus(bot.entity.position); return Math.abs(d.x) > Math.abs(d.z) ? new Vec3(Math.sign(d.x), 0, 0) : new Vec3(0, 0, Math.sign(d.z)); };
    if (blocks(bot) >= 9 && bot.entity.onGround) {
        await heal(bot, 1, () => { const e = Object.values(bot.entities).find(x => x.name === 'creeper' && x.isValid !== false && x.position.distanceTo(bot.entity.position) < 8); return !!e && Date.now() - begin < 8500; }, 9000);
        console.log(`[route] creeper and no shield: walls between them, ${foe.isValid === false ? 'it is gone' : `it is ${near().toFixed(1)} off`}, health ${had} -> ${Math.round(bot.health)}`); if (foe.isValid !== false) shun.set(foe, Date.now() + 1500); return true;
    }
    for (; Date.now() - begin < 6000 && near() && near() < 9 && bot.health > 0;) { // away from it on the side with the most room
        check(bot); const c = bot.entity.position, d = c.minus(foe.position), base = Math.atan2(d.x, d.z), eye = c.offset(0, 0.6, 0), room = a => { const way = new Vec3(Math.sin(a), 0, Math.cos(a)); for (let k = 1; k < 8; k++) { const p = eye.plus(way.scaled(k)).floored(); if (solid(bot, p) && solid(bot, p.offset(0, 1, 0)) || (!solid(bot, p.offset(0, -1, 0)) && !solid(bot, p.offset(0, -2, 0)) && !solid(bot, p.offset(0, -3, 0))) || /lava/.test(name(bot, p.offset(0, -1, 0)))) return k; } return 8; };
        const best = [0, 0.5, -0.5, 1, -1, 1.5, -1.5].map(q => ({ a: base + q, score: room(base + q) - Math.abs(q) * 1.5 })).sort((x, y) => y.score - x.score)[0].a, to = c.offset(Math.sin(best) * 6, 1.62, Math.cos(best) * 6); await bot.lookAt(to, true); bot.setControlState('forward', true); bot.setControlState('sprint', true); bot.setControlState('jump', bot.entity.isCollidedHorizontally === true); await sleep(80);
    }
    bot.clearControlStates(); console.log(`[route] creeper and no shield, no blocks: ran, it is ${near() ? near().toFixed(1) + ' off' : 'gone'}, health ${had} -> ${Math.round(bot.health)}`); return true;
}
/** Two that strike with one arm: every blow starts the sword's recovery anew, so both only tapped, and the shield came down for the other. Fourteen blows for a zombie, and a bot in full iron slain. While it clears the way the arm is its own. */
const ownArm = new WeakSet(), byItself = (bot, what) => { const had = ownArm.has(bot); ownArm.add(bot); try { return what(); } finally { if (!had) ownArm.delete(bot); } };
function oneArm(bot) {
    const attack = bot.attack, lower = bot.deactivateItem; let kept = 0; bot.pvp?.stop?.();
    const mine = (...a) => { if (ownArm.has(bot)) return attack.apply(bot, a); kept++; }, low = (...a) => { if (ownArm.has(bot)) return lower.apply(bot, a); }; bot.attack = mine; bot.deactivateItem = low;
    return () => { if (bot.attack === mine) bot.attack = attack; if (bot.deactivateItem === low) bot.deactivateItem = lower; if (kept) console.log(`[route] ${kept} blows of others held back`); };
}
/** Zombies reach barely a block, the sword three: whoever walks backwards and strikes is not touched, and has the whole pack before it. With the shield up it would creep at a fifth of its speed, and a shield covers one side only. */
const WALKERS = ['zombie', 'husk', 'zombie_villager', 'drowned'], KEYS = ['forward', 'back', 'left', 'right'];
const pack = bot => WALKERS.flatMap(k => mobs(bot, k, 7)).filter(e => Math.abs(e.position.y - bot.entity.position.y) < 2.5 && !/trident|bow/.test(e.heldItem?.name ?? ''));
const threatShot = bot => shooters(bot).length > 0;
/** The best heading away from the pack that has floor and room for two steps, or null in a narrow place. */
function backWay(bot, foes) {
    const me = bot.entity.position, free = (a, far) => { const p = me.offset(Math.sin(a) * far, 0.1, Math.cos(a) * far).floored(); for (const dy of [0, 1, -1]) { const c = p.offset(0, dy, 0); if (!solid(bot, c) && !solid(bot, c.plus(UP)) && (dy < 1 || !solid(bot, me.floored().offset(0, 2, 0))) && solid(bot, c.offset(0, -1, 0)) && !HOT.test(name(bot, c)) && !/water/.test(name(bot, c)) && !HOT.test(name(bot, c.offset(0, -1, 0)))) return true; } return false; };
    let best = null; for (let i = 0; i < 16; i++) { const a = i * Math.PI / 8, near = Math.min(...foes.map(e => Math.hypot(e.position.x - me.x - Math.sin(a) * 1.6, e.position.z - me.z - Math.cos(a) * 1.6))); let room = 0; for (const far of [0.8, 1.6, 2.6, 3.8]) { if (!free(a, far)) break; room++; } if (room < 2) continue; const score = near + room * 0.35; if (!best || score > best.score) best = { a, score, near }; }
    return best && best.near > 1.5 ? best : null;
}
/** Moves towards a heading while it looks elsewhere. */
function stepAlong(bot, a) { const yaw = bot.entity.yaw, fx = -Math.sin(yaw), fz = -Math.cos(yaw), dx = Math.sin(a), dz = Math.cos(a), ahead = dx * fx + dz * fz, right = dx * -fz + dz * fx; for (const [k, on] of [['forward', ahead > 0.38], ['back', ahead < -0.38], ['right', right > 0.38], ['left', right < -0.38]]) bot.setControlState(k, on); }
const stopSteps = bot => { for (const k of KEYS) if (bot.controlState?.[k]) bot.setControlState(k, false); };
const clearing = new WeakSet();
export async function clearWay(bot) { if (clearing.has(bot)) { await sleep(100); return false; } clearing.add(bot); const free = oneArm(bot); try { return await clearIt(bot); } finally { free(); clearing.delete(bot); } }
async function clearIt(bot) {
    let hit = drawn.get(bot) ?? 0, blows = 0, blasts = 0, foe = threat(bot), last = Date.now(); if (!foe) return false; const first = foe.name, had = Math.round(bot.health), hiss = new Map(), begin = Date.now(); await sleep(30); // never back at once: without a pause the callers go round so fast that nothing else in the program runs, and it is slain standing
    bot.pathfinder.setGoal(null); bot.clearControlStates();
    if (foe.name === 'creeper' && !hasShield(bot) && !bot.entity.isInWater) return await noShield(bot, foe);
    if (bot.health < (mobs(bot, foe.name, 8).length > 1 || foe.name === 'zombie' ? 9 : 7) && !bot.entity.isInWater) { console.log(`[route] ${first} near with ${had} health: walls first`); await heal(bot, 18); return true; }
    await sword(bot); await shieldUp(bot, true);
    // what it did in its last moments, written down when the shield did not hold
    let kiting = false, steps = 0; const trace = [], note = setInterval(() => { const e = foe; if (!e?.position || !bot.entity) return; const d = e.position.minus(bot.entity.position), off = Math.atan2(-d.x, -d.z) - bot.entity.yaw; trace.push(`${Date.now() - begin} ${e.name} ${Math.hypot(d.x, d.z).toFixed(1)}/${d.y.toFixed(1)} m${e.metadata?.[16]} off ${Math.round(Math.atan2(Math.sin(off), Math.cos(off)) * 57)} up ${bot.usingHeldItem ? 1 : 0} in ${bot.inventory.slots[45]?.name ?? '-'} hit ${Date.now() - hit} v ${Math.hypot(bot.entity.velocity.x, bot.entity.velocity.z).toFixed(2)}${bot.pathfinder.goal ? ' GOAL' : ''} h${Math.round(bot.health)}`); if (trace.length > 26) trace.shift(); }, 100);
    // a reflex that was already deciding when it was paused starts its flight all the same: it turned the bot round and took the shield down, and three creepers of twelve went off in its back
    let again = 0; const alone = setInterval(() => { if (!bot.entity) return; if (bot.pathfinder.goal) { bot.pathfinder.setGoal(null); bot.pvp?.stop?.(); if (!kiting) for (const k of ['forward', 'sprint', 'back', 'left', 'right']) if (bot.controlState?.[k]) bot.setControlState(k, false); } if (!kiting && !bot.usingHeldItem && Date.now() - hit > 120 && Date.now() - again > 250 && bot.inventory.slots[45]?.name === 'shield') { again = Date.now(); bot.activateItem(true); } }, 25);
    try { while (Date.now() - begin < 25000 && (bot.health >= 7 || bot.entity.isInWater) && bot.health > 0) {
        check(bot); if (bot.entity.isInWater) bot.setControlState('jump', true); else if (bot.controlState?.jump) bot.setControlState('jump', false); // it sank while it fought
        foe = threat(bot); if (!foe) { stopSteps(bot); if (Date.now() - last > 500) break; await sleep(40); continue; } last = Date.now();
        const hisses = foe.name === 'creeper' && Number(foe.metadata?.[16] ?? -1) === 1; if (hisses) { if (!hiss.has(foe.id)) { hiss.set(foe.id, Date.now()); blasts++; } } else hiss.delete(foe.id);
        await bot.lookAt(aim(bot, foe) ?? middle(foe), true);
        // a pack of walkers: back step by step, and strike whoever comes into reach
        const crowd = foe.name === 'creeper' || bot.entity.isInWater || threatShot(bot) ? [] : pack(bot), way = crowd.length && WALKERS.includes(foe.name) ? backWay(bot, crowd) : null;
        if (way) {
            kiting = true; if (bot.usingHeldItem) byItself(bot, () => bot.deactivateItem()); await bot.lookAt(aim(bot, foe) ?? middle(foe), true); const gap = Math.min(...crowd.map(e => Math.hypot(e.position.x - bot.entity.position.x, e.position.z - bot.entity.position.z)));
            if (Date.now() - hit > 640 && reach(bot, foe) <= 2.95) { await sword(bot); await blow(bot, foe); hit = Date.now(); blows++; steps++; }
            if (gap < 2.7) stepAlong(bot, way.a); else stopSteps(bot); await sleep(30); continue;
        }
        if (kiting) { kiting = false; stopSteps(bot); await shieldUp(bot, true); }
        // one that stands in the bot itself strikes past any shield: a step back
        { const d = bot.entity.position.minus(foe.position); d.y = 0; const l = d.norm() || 1, behind = bot.entity.position.plus(d.scaled(0.8 / l)).floored(); bot.setControlState('back', l < 0.9 && !bot.entity.isInWater && solid(bot, behind.offset(0, -1, 0)) && !HOT.test(name(bot, behind)) && !HOT.test(name(bot, behind.offset(0, -1, 0)))); }
        if (Date.now() - hit > 640 && reach(bot, foe) <= 3 && !(hisses && Date.now() - hiss.get(foe.id) > 600)) { byItself(bot, () => bot.deactivateItem()); await sword(bot); await blow(bot, foe); hit = Date.now(); blows++; await shieldUp(bot, true); }
        else if (Date.now() - Math.max(hit, begin) > 6000) shun.set(foe, Date.now() + 5000); // it does not come nearer: on with the walk
        await sleep(30);
    } } finally { kiting = false; stopSteps(bot); clearInterval(note); clearInterval(alone); if (had - bot.health >= 5) console.log(`[route] the shield did not hold: ${trace.join(' | ')}`); }
    if (bot.controlState?.jump) bot.setControlState('jump', false); await shieldUp(bot, false); alarm.delete(bot); console.log(`[route] cleared the way: ${first}, ${blows} blows${steps ? ` (${steps} stepping back)` : ''}, ${blasts} hisses, health ${had} -> ${Math.round(bot.health)}`); return true;
}
const foesNear = bot => mobs(bot, 'wither_skeleton', 5).some(e => sees(bot, e));
/** How high a pillar here must be to stand three above all the ground around it; 0 where that is no use (too uneven, something overhead, too few blocks). */
function towerHeight(bot, c = cellOf(bot)) {
    let top = c.y; if (blocks(bot) < 8 || !solid(bot, c.offset(0, -1, 0))) return 0;
    for (let x = -2; x <= 2; x++) for (let z = -2; z <= 2; z++) for (let y = c.y + 5; y > c.y; y--) if (solid(bot, new Vec3(c.x + x, y - 1, c.z + z)) && !solid(bot, new Vec3(c.x + x, y + 1, c.z + z))) { if (y > c.y + 2) return 0; top = Math.max(top, y); break; }
    const high = top + 3 - c.y; for (let y = 2; y <= high + 1; y++) if ((solid(bot, c.offset(0, y, 0)) && !(y === 2 && FILL.includes(name(bot, c.offset(0, y, 0))))) || /lava/.test(name(bot, c.offset(0, y, 0)))) return 0;
    return high;
}
/** The dragon's breath at a height: a cloud is half a block high, and wide. */
const smoke = (bot, y) => Object.values(bot.entities).some(e => e.name === 'area_effect_cloud' && Math.hypot(e.position.x - bot.entity.position.x, e.position.z - bot.entity.position.z) < Number(e.metadata?.[8] ?? 3) + 0.8 && e.position.y - y < 1.95 && e.position.y - y > -1.2);
/** Breath on top of its pillar: down through the pillar to the first height without any. */
async function duck(bot, low) {
    if (!/end/.test(bot.game?.dimension ?? '') || !smoke(bot, bot.entity.position.y)) return false; const from = cellOf(bot), had = Math.round(bot.health); alarm.delete(bot);
    for (let k = 0; k < 7 && cellOf(bot).y > low && bot.health > 0 && smoke(bot, bot.entity.position.y); k++) { const y = bot.entity.position.y; await clear(bot, cellOf(bot).offset(0, -1, 0)); for (let t = 0; t < 20 && (bot.entity.position.y > y - 0.9 || !bot.entity.onGround); t++) await sleep(25); }
    console.log(`[dragon] breath on its pillar: ${from.y - cellOf(bot).y} down, ${smoke(bot, bot.entity.position.y) ? 'still in it' : 'out of it'}, health ${had} -> ${Math.round(bot.health)}`); return true;
}
/** The way into the rock under c with the most rock ahead, or null where it is hollow or hot. */
function rockBelow(bot, c) {
    const hot = p => HOT.test(name(bot, p)); if ([1, 2, 3, 4].some(k => { const p = c.offset(0, -k, 0); return !solid(bot, p) || bot.blockAt(p)?.hardness < 0 || SIDES.some(q => hot(p.plus(q))); }) || hot(c.offset(0, -5, 0))) return null;
    const [way, rock] = SIDES.map(q => [q, Array.from({ length: 24 }, (_, k) => c.plus(q.scaled(k + 1))).filter(p => solid(bot, p.offset(0, -3, 0)) && solid(bot, p.offset(0, -2, 0))).length]).sort((x, y) => y[1] - x[1])[0]; return rock >= 10 ? way : null;
}
/** One of the two died in here with rods or pearls: its things lie there as long as nobody was near for five minutes. */
async function netherGrave(bot) {
    const g = known(bot).grave; if (!g) return; const p = new Vec3(g.x, g.y, g.z), far = p.distanceTo(bot.entity.position); if (far > 260 || g.tries > 1) return;
    remember(bot, { grave: { ...g, tries: (g.tries ?? 0) + 1 } }); console.log(`[nether] to where ${g.who} died, ${Math.round(far)} blocks, for its things`); const had = JSON.stringify(bagOf(bot));
    await around(bot, p); await tunnel(bot, p, 1); check(bot); const things = () => Object.values(bot.entities).filter(e => e.name === 'item' && e.position.distanceTo(p) < 10).sort((a, b) => a.position.distanceTo(bot.entity.position) - b.position.distanceTo(bot.entity.position));
    for (let i = 0; i < 8 && things().length && !alarm.has(bot); i++) { await makeRoom(bot); await tunnel(bot, things()[0].position.floored(), 0, undefined, 14); await sleep(400); check(bot); }
    if (cellOf(bot).distanceTo(p) < 12) { remember(bot, { grave: null }); console.log(`[nether] things of ${g.who}: ${had === JSON.stringify(bagOf(bot)) ? 'nothing there any more' : `now ${amount(bagOf(bot), 'blaze_rod')} rods and ${amount(bagOf(bot), 'ender_pearl')} pearls`}, ${things().length} still there`); }
}
/** Straight down into the rock below c, a lid on it, and off through a tunnel two high: endermen are too tall for it. */
async function sinkAway(bot, c, high = 0) {
    const way = rockBelow(bot, c), cross = far => mobs(bot, 'enderman', far).filter(mad); if (!way) return false; const many = cross(32).length, had = Math.round(bot.health);
    for (const e of cross(64)) shun.set(e, Date.now() + 90000); alarm.delete(bot); await centre(bot);
    for (let i = 0; i < high + 8 && cellOf(bot).y > c.y - 3 && bot.health > 0; i++) { const y = bot.entity.position.y; await clear(bot, cellOf(bot).offset(0, -1, 0)); for (let t = 0; t < 20 && (bot.entity.position.y > y - 0.9 || !bot.entity.onGround); t++) await sleep(50);
        // never more than two high: an enderman needs three, and into an open shaft they jump right on top of it
        const over = cellOf(bot).offset(0, 2, 0); if (!solid(bot, over) && filler(bot)) await put(bot, over, filler(bot).name, 2).catch(() => {}); }
    const lid = cellOf(bot).offset(0, 2, 0); if (cellOf(bot).y <= c.y - 3 && !solid(bot, lid) && filler(bot)) await put(bot, lid, filler(bot).name, 3).catch(() => {});
    const from = cellOf(bot); alarm.delete(bot); if (from.y <= c.y - 2) await tunnel(bot, from.plus(way.scaled(44)), 3, () => cellOf(bot).distanceTo(from) > 20 && !cross(48).length, 70);
    console.log(`[nether] off through the rock, away from ${many} angry endermen: ${Math.round(cellOf(bot).distanceTo(from))} blocks, ${cross(32).length} still near, health ${had} -> ${Math.round(bot.health)}`); return true;
}
/** Endermen from the top of a pillar of three: they are 2.9 tall, so they do not reach up there, but their heads are in reach of the sword. With `hunt` it also stares at those in sight. */
async function tower(bot, high, hunt = false, most = 45000) {
    alarm.delete(bot); forted.add(bot); bot.pathfinder.setGoal(null); bot.clearControlStates(); const c = cellOf(bot), had = Math.round(bot.health), begin = Date.now(); let blows = 0, looks = 0, last = Date.now(), why = 'time';
    try {
        await climb(bot, c.y + high, true); if (cellOf(bot).y < c.y + high) { why = 'not all the way up'; return { why, blows, looks }; }
        last = Date.now(); const pack = far => ['zombified_piglin', 'piglin'].flatMap(k => mobs(bot, k, far)).filter(sour), bony = () => [...mobs(bot, 'wither_skeleton', 9), ...pack(12)].some(e => !(shun.get(e) > Date.now()) && Math.abs(e.position.y - c.y) < 4);
        while (Date.now() - begin < most) {
            check(bot); alarm.delete(bot); if (await duck(bot, c.y)) { why = 'breath'; break; } if (cellOf(bot).y < c.y + high) { why = 'fell'; break; } if (bot.health < 9 && ['blaze', 'skeleton', 'ghast'].some(k => mobs(bot, k, 24).some(e => sees(bot, e)))) { why = 'shot at'; break; }
            if (bot.health < 13 && bot.food < 20 && amount(bagOf(bot), 'food')) { await sleep(50); /* a meal that ends at once must not freeze the whole program */ await skills.eatToHeal(bot).catch(() => {}); if (bot.food >= 20) last = Date.now(); continue; } if (bot.health < 9) { last = Date.now(); await sleep(100); continue; } // nobody reaches it up here: it gets well first
            const near = [...angryOnes(bot, 8), ...FOES.flatMap(k => mobs(bot, k, 6)), ...pack(6)].filter(e => reach(bot, e) <= 3).map(e => ({ e, p: aim(bot, e) })).find(x => x.p);
            if (near) { last = Date.now(); await sword(bot); await charged(bot); await bot.lookAt(near.p, true); await blow(bot, near.e); blows++; await sleep(630); continue; }
            await sleep(50); if (angryNear(bot, 40)) { await bot.look(bot.entity.yaw, -1.2, true); if (Date.now() - last > 9000) { for (const e of angryOnes(bot, 40)) shun.set(e, Date.now() + 60000); if (!hunt) { why = 'nobody comes'; break; } last = Date.now(); } continue; }
            if (bot.health < 17 && bot.food < 20 && amount(bagOf(bot), 'food')) { await sleep(50); await skills.eatToHeal(bot).catch(() => {}); continue; }
            if (!hunt) { if (Date.now() - last > (bony() ? 9000 : 1500)) { why = bony() ? 'nobody comes' : 'done'; for (const e of [...mobs(bot, 'wither_skeleton', 9), ...pack(14)]) shun.set(e, Date.now() + 10000); break; } continue; }
            const prey = mobs(bot, 'enderman', 40).find(e => !mad(e) && !(shun.get(e) > Date.now()) && sees(bot, e));
            if (!prey) { if (Date.now() - last > (blows ? 1500 : 4000)) { why = 'none in sight'; break; } continue; }
            const wore = masked(bot); if (wore) await mask(bot, false); staring.add(bot); try { for (let i = 0; i < 40 && prey.isValid && !mad(prey) && sees(bot, prey) && !angryNear(bot, 8); i++) { check(bot); await bot.lookAt(prey.position.offset(0, 2.55, 0), true); await sleep(60); looks++; } } finally { staring.delete(bot); if (wore) await mask(bot); }
            if (mad(prey)) last = Date.now(); else shun.set(prey, Date.now() + 8000);
        }
        // Down again only when nobody angry is left, the shunned ones as well: they do not come up, but they wait below. And only when well
        const cross = far => mobs(bot, 'enderman', far).filter(mad), top = () => cellOf(bot).y >= c.y + high; let ups = 0;
        const calm = async () => { const began = Date.now(), first = cross(32).length; let quiet = Date.now(); while (top() && bot.health > 0 && Date.now() - began < 40000) {
            check(bot); alarm.delete(bot); if (cross(32).length) quiet = Date.now(); const eats = bot.food >= 18 || amount(bagOf(bot), 'food') > 0; if (Date.now() - quiet > (first || blows || looks ? 2500 : 0) && (bot.health >= 18 || !eats)) break;
            const near = cross(8).filter(e => reach(bot, e) <= 3).map(e => ({ e, p: aim(bot, e) })).find(x => x.p); if (near) { await sword(bot); await charged(bot); await bot.lookAt(near.p, true); await blow(bot, near.e); blows++; await sleep(630); continue; }
            if (bot.health < 19 && bot.food < 20 && amount(bagOf(bot), 'food')) await skills.eatToHeal(bot).catch(() => {}); await bot.look(bot.entity.yaw, -1.2, true); await sleep(80);
        } if (first) console.log(`[nether] waited ${Math.round((Date.now() - began) / 1000)} s on the pillar for ${first} angry endermen, ${cross(32).length} left, health ${Math.round(bot.health)}`); };
        // three blocks up is the place to finish one that waits below: its head is within reach of the sword, and its arms reach nothing
        const finish = async () => { const had = blows, began = Date.now(); let met = Date.now(); while (cross(8).length && Date.now() - began < 25000 && Date.now() - met < 5000 && bot.health > 9) {
            check(bot); alarm.delete(bot); const near = cross(8).filter(e => reach(bot, e) <= 3).map(e => ({ e, p: aim(bot, e) })).find(x => x.p); if (!near) { await bot.look(bot.entity.yaw, -1.2, true); await sleep(60); continue; }
            met = Date.now(); await sword(bot); await charged(bot); await bot.lookAt(near.p, true); await blow(bot, near.e); blows++; await sleep(630);
        } if (blows > had) console.log(`[nether] ${blows - had} blows from three blocks up, ${cross(8).length} angry ones left, health ${Math.round(bot.health)}`); };
        // the dragon's breath at the foot of the pillar does not reach up here: down again when it is gone
        const fumes = () => Object.values(bot.entities).some(e => (e.name === 'area_effect_cloud' && Math.hypot(e.position.x - c.x, e.position.z - c.z) < 9 && Math.abs(e.position.y - c.y) < 5) || e.name === 'dragon_fireball'), smoky = async () => { const t = Date.now(); while (/end/.test(bot.game?.dimension ?? '') && fumes() && Date.now() - t < 34000 && bot.health > 0) { check(bot); if (await duck(bot, c.y) && cellOf(bot).y <= c.y) break; if (bot.health < 18 && bot.food < 20 && amount(bagOf(bot), 'food') && !smoke(bot, bot.entity.position.y)) await skills.eatToHeal(bot).catch(() => {}); await sleep(50); } if (Date.now() - t > 500) console.log(`[dragon] waited ${Math.round((Date.now() - t) / 1000)} s on the pillar for the breath to go, health ${Math.round(bot.health)}`); };
        await smoky();
        // with two or more waiting below nobody climbs down among them: down through the pillar into the rock, a lid on it, and off through a tunnel two high, where they do not fit
        // first walls round the pillar, put against its sides from up here: at the foot of it they strike three times a second
        const cased = async () => {
            const cells = []; for (let k = high - 1; k >= 0; k--) for (const q of SIDES) cells.push([c.offset(0, k, 0), q]); for (const q of SIDES) cells.push([c.offset(0, high - 1, 0).plus(q), UP]); const open = () => cells.filter(([p, q]) => !solid(bot, p.plus(q)));
            for (const end = Date.now() + 25000; Date.now() < end && open().length && top() && bot.health > 0;) {
                check(bot); alarm.delete(bot); const near = cross(8).filter(e => reach(bot, e) <= 3).map(e => ({ e, p: aim(bot, e) })).find(x => x.p); if (near && Date.now() - hitAt > 640) { await sword(bot); await bot.lookAt(near.p, true); await blow(bot, near.e); hitAt = Date.now(); blows++; }
                for (const [p, q] of open().slice(0, 4)) { const item = filler(bot); if (!item) return false; if (!solid(bot, p)) { if (q === UP) continue; return false; } if (bot.heldItem?.name !== item.name) await bot.equip(item, 'hand'); await Promise.race([sleep(300), bot.placeBlock(bot.blockAt(p), q)]).catch(() => {}); }
                await sleep(30);
            }
            return !open().length;
        }; let hitAt = 0;
        const slip = async () => {
            if (!rockBelow(bot, c) || blocks(bot) < high * 4 + 8) return false;
            for (const end = Date.now() + 40000; Date.now() < end && top() && bot.health < 16 && (bot.food >= 18 || amount(bagOf(bot), 'food'));) { check(bot); alarm.delete(bot); if (bot.food < 20 && amount(bagOf(bot), 'food')) await skills.eatToHeal(bot).catch(() => {}); await bot.look(bot.entity.yaw, -1.2, true); await sleep(100); }
            const t0 = Date.now(), shut = await cased(); console.log(`[nether] ${shut ? 'walls round its pillar' : 'no walls round its pillar'} after ${((Date.now() - t0) / 1000).toFixed(1)} s, ${cross(32).length} angry endermen, health ${Math.round(bot.health)}`); if (!shut) return false;
            return await sinkAway(bot, c, high);
        };
        if (hunt && !(high > 3 && cross(32).length === 1 && bot.health >= 18)) await calm(); if (top() && cross(32).length > 1 && await slip()) { why += ', left below ground'; return { why, blows, looks }; } let whole = bot.health;
        for (let i = 0; i < high + 8 && cellOf(bot).y > c.y; i++) { if (hunt && cellOf(bot).y - c.y === 3) { await finish(); whole = bot.health; } if (hunt && ups < 4 && blocks(bot) > high && (cross(6).length > 1 || whole - bot.health >= 2)) { ups++; console.log(`[nether] an angry enderman on the way down: up again, health ${Math.round(bot.health)}`); alarm.delete(bot); await climb(bot, c.y + high, true); await calm(); whole = bot.health; if (!top()) break; } const y = bot.entity.position.y; await clear(bot, cellOf(bot).offset(0, -1, 0)); for (let t = 0; t < 20 && (bot.entity.position.y > y - 0.9 || !bot.entity.onGround); t++) await sleep(50); }
        return { why, blows, looks };
    } finally { forted.delete(bot); console.log(`[nether] on a pillar of ${high}: ${why}, ${looks} looks, ${blows} blows in ${Math.round((Date.now() - begin) / 1000)} s, health ${had} -> ${Math.round(bot.health)}`); }
}
/** A roof of three by three, two blocks up: endermen are too tall to come under it and too far away to strike, but their legs are in reach from below. With `hunt` it also stares at those in sight. */
async function eaves(bot, hunt = false, most = 45000) {
    bot.pathfinder.setGoal(null); bot.clearControlStates(); await centre(bot); forted.add(bot);
    const c = cellOf(bot), top = c.offset(0, 2, 0), ring = [...SIDES, ...[[1, 1], [1, -1], [-1, 1], [-1, -1]].map(([x, z]) => new Vec3(x, 0, z))].map(d => top.plus(d)), floor = ring.map(p => p.offset(0, -3, 0)), all = [top, ...ring, ...floor], whole = () => /* one that stands a block lower does fit under the roof: no holes in the floor */ all.every(p => solid(bot, p));
    const had = Math.round(bot.health), begin = Date.now(); let blows = 0, hit = 0, last = Date.now(), looks = 0, why = 'time', built = false;
    const strike = async () => {
        const near = [...angryOnes(bot, 8), ...FOES.flatMap(k => mobs(bot, k, 6))].filter(e => reach(bot, e) <= 3).map(e => ({ e, p: aim(bot, e) })).find(x => x.p); if (!near) return false;
        last = Date.now(); if (Date.now() - hit > 640) { await sword(bot); await charged(bot); await bot.lookAt(near.p, true); await blow(bot, near.e); hit = Date.now(); blows++; } return true;
    };
    try {
        for (let round = 0; round < 4 && !whole(); round++) {
            check(bot); if (bot.health < 9 || foul(bot)) break; for (let k = 0; k < 4 && angryNear(bot, 5) && await duel(bot); k++);
            if (!solid(bot, top) && !SIDES.some(x => solid(bot, top.plus(x)))) { const foe = angryOnes(bot, 24)[0], d = foe ? foe.position.minus(bot.entity.position) : new Vec3(0, 0, 0), back = [...SIDES].sort((x, y) => x.x * d.x + x.z * d.z - y.x * d.x - y.z * d.z)[0]; for (const dy of [0, 1, 2]) await wallAt(bot, c.plus(back).offset(0, dy, 0), 1); }
            for (const p of angryNear(bot, 8) ? [...floor, top, ...ring] : all) { if (solid(bot, p)) continue; if (bot.health < 7 || foul(bot)) break; await duel(bot); await strike(); await wallAt(bot, p, 1); } // one at arm's length: sword and shield first, then on with the roof
            if (!whole()) for (const end = Date.now() + 1500; Date.now() < end && !foul(bot) && await strike();) await sleep(50);
        }
        built = whole(); last = Date.now(); if (!built) why = 'roof not whole';
        for (; Date.now() - begin < most;) {
            check(bot); alarm.delete(bot); await sleep(50); if ([c, c.plus(UP)].some(p => /fire/.test(name(bot, p)))) await quench(bot);
            if (foul(bot)) { why = 'breath'; break; }
            if (bot.health < 11) { forted.delete(bot); await heal(bot, 19); why = 'hurt'; break; }
            if (await strike()) continue;
            if (!built && await duel(bot)) { last = Date.now(); continue; }
            const cross = [...angryOnes(bot, 40), ...mobs(bot, 'wither_skeleton', 7).filter(e => !(shun.get(e) > Date.now()) && sees(bot, e))]; // these are too tall for it as well
            if (cross.length) { // it only comes when nobody looks at it
                await bot.look(bot.entity.yaw, -1.2, true); const pack = mobs(bot, 'enderman', 10).filter(mad).length > 1; if (Date.now() - last > (pack && built ? 45000 : 9000)) { /* several furious ones: not out to them, they calm down within forty seconds */ for (const e of cross) shun.set(e, Date.now() + 60000); if (!hunt) { why = 'nobody comes'; break; } last = Date.now(); } continue;
            }
            if (!hunt) { if (Date.now() - last > 1500) { why = 'done'; break; } continue; }
            if (!built) break;
            if (bot.health < 14 && bot.food < 20 && amount(bagOf(bot), 'food')) { await sleep(50); await skills.eatToHeal(bot).catch(() => {}); continue; }
            const prey = mobs(bot, 'enderman', 40).find(e => !mad(e) && !(shun.get(e) > Date.now()) && sees(bot, e));
            if (!prey) { if (Date.now() - last > (blows ? 1500 : 4000) && (bot.health >= 19 || bot.food < 18 || Date.now() - last > 25000)) { why = 'none in sight'; break; } if (bot.food < 20 && bot.health < 19 && amount(bagOf(bot), 'food')) await skills.eatToHeal(bot).catch(() => {}); continue; }
            const wore = masked(bot); if (wore) await mask(bot, false); staring.add(bot); try { for (let i = 0; i < 40 && prey.isValid && !mad(prey) && sees(bot, prey) && !angryNear(bot, 8); i++) { check(bot); await bot.lookAt(prey.position.offset(0, 2.55, 0), true); await sleep(60); looks++; } } finally { staring.delete(bot); if (wore) await mask(bot); }
            if (mad(prey)) last = Date.now(); else shun.set(prey, Date.now() + 8000);
        }
        // never out from under it into two or more that wait there
        if (built && whole() && !/end/.test(bot.game?.dimension ?? '') && mobs(bot, 'enderman', 32).filter(mad).length > 1 && bot.health > 0) { forted.delete(bot); if (await sinkAway(bot, c)) why += ', left below ground'; }
    } finally { forted.delete(bot); console.log(`[nether] under a roof ${built ? 'of nine' : 'with gaps'}: ${why}, ${looks} looks, ${blows} blows in ${Math.round((Date.now() - begin) / 1000)} s, health ${had} -> ${Math.round(bot.health)}`); }
    // sides that are rock or the pillar stay; there has to be one way out
    if (!SIDES.some(x => !solid(bot, c.plus(x)) && !solid(bot, c.plus(x).plus(UP)))) { await clear(bot, c.plus(SIDES[0]).plus(UP)); await clear(bot, c.plus(SIDES[0])); }
    return { why, blows, looks };
}
/** A piglin brute that sees the bot. It attacks no matter what is worn, and three blows of its axe kill. */
const brute = (bot, far = 14) => mobs(bot, 'piglin_brute', far).find(e => !(shun.get(e) > Date.now()) && (sees(bot, e) || reach(bot, e) < 4));
/** Up on a pillar of three: its axe does not reach up there, but the sword reaches down to its head. */
/** Hoglins are low and do not jump: two blocks up they reach nothing, and the sword reaches them. */
const hogs = (bot, far = 9) => mobs(bot, 'hoglin', far).filter(e => !(shun.get(e) > Date.now()) && Math.abs(e.position.y - bot.entity.position.y) < 3 && (sees(bot, e) || reach(bot, e) < 4));
async function perch(bot, kind = 'piglin_brute', up = 3) {
    const wide = kind === 'hoglin' ? 14 : 24;
    alarm.delete(bot); forted.add(bot); bot.pathfinder.setGoal(null); bot.clearControlStates(); const from = cellOf(bot).y, had = Math.round(bot.health), began = Date.now(); let blows = 0, last = Date.now(), why = 'time';
    try {
        for (let i = 0; i < 4 && cellOf(bot).y < from + up && bot.health > 6; i++) { await climb(bot, from + up, true); if (cellOf(bot).y < from + up && !await duel(bot)) break; } const high = cellOf(bot).y - from; if (high < 2) { why = 'no way up'; if (kind === 'hoglin' && blocks(bot) > 8) { await heal(bot, 19); return true; } return false; }
        while (Date.now() - began < 90000) {
            check(bot); if (cellOf(bot).y < from + 2) { why = 'fell'; return false; }
            const foe = mobs(bot, kind, wide)[0]; if (!foe) { why = 'gone'; break; } alarm.delete(bot); if (up < 3 && mobs(bot, 'wither_skeleton', 7).length) { why = 'a wither skeleton comes'; return false; }
            if (reach(bot, foe) <= 3 && aim(bot, foe)) { await sword(bot); await charged(bot); await bot.lookAt(aim(bot, foe) ?? middle(foe), true); await blow(bot, foe); blows++; last = Date.now(); await sleep(640); continue; }
            if (Date.now() - last > (up < 3 ? 8000 : 12000) && bot.health >= 16) { why = 'it does not come'; for (const e of mobs(bot, kind, wide)) shun.set(e, Date.now() + 20000); break; }
            if (bot.health < 16 && bot.food < 20 && amount(bagOf(bot), 'food')) await skills.eatToHeal(bot).catch(() => {}); await sleep(100);
        }
        return true;
    } finally { forted.delete(bot); console.log(`[nether] ${kind}, from a pillar: ${why}, ${blows} blows in ${Math.round((Date.now() - began) / 1000)} s, health ${had} -> ${Math.round(bot.health)}`); }
}
export async function siege(bot) {
    const tallBones = mobs(bot, 'wither_skeleton', 12).length; // it reaches two blocks up, and three up the sword reaches no hoglin: the skeleton first, on the ground or from three up
    if (hogs(bot).length && !tallBones && blocks(bot) > 3 && await perch(bot, 'hoglin', 2)) { if (bot.health < LOW) await heal(bot, 18); return true; }
    if (brute(bot) && blocks(bot) > 3 && await perch(bot)) { if (bot.health < LOW) await heal(bot, 18); return true; }
    // wither skeletons are 2.4 tall: from a pillar of three their heads are in reach, and they strike at nothing
    const bones = mobs(bot, 'wither_skeleton', 9).filter(e => !(shun.get(e) > Date.now()) && Math.abs(e.position.y - bot.entity.position.y) < 3 && (sees(bot, e) || reach(bot, e) < 4)), up = bones.length && !packNear(bot) && (bones.length > 1 || reach(bot, bones[0]) > 3) ? towerHeight(bot) : 0; // with a single one at arm's length: sword and shield
    if (up && (await tower(bot, up)).why !== 'not all the way up') { if (bot.health < 17) await heal(bot, 19); alarm.delete(bot); return true; }
    // two wither skeletons at once strike from two sides: below a roof they do not fit, there they are fought from
    const tall = mobs(bot, 'wither_skeleton', 8).filter(e => Math.abs(e.position.y - bot.entity.position.y) < 3); if (tall.length > 1 && blocks(bot) > 20 && !packNear(bot)) { const had = Math.round(bot.health); if (reach(bot, tall[0]) > 4 && bot.health >= 15) await eaves(bot); else await heal(bot, 19, () => false); console.log(`[nether] ${tall.length} wither skeletons, health ${had} -> ${Math.round(bot.health)}`); if (bot.health < 17) await heal(bot, 19); alarm.delete(bot); if (mobs(bot, 'wither_skeleton', 5).length < 2) return true; }
    // angry ones with swords only: from a pillar as well, all of them, one after the other. Those with crossbows shoot: walls
    const mob = ['zombified_piglin', 'piglin'].flatMap(k => mobs(bot, k, 14)).filter(sour), tallest = mob.length && !mob.some(e => e.equipment?.some(i => i?.name === 'crossbow')) ? towerHeight(bot) : 0;
    if (tallest && !mob.every(e => shun.get(e) > Date.now()) && (await tower(bot, tallest, false, 90000)).why !== 'not all the way up') { if (bot.health < 17) await heal(bot, 19); alarm.delete(bot); return true; }
    if (packNear(bot, 6) && await duel(bot) && !packNear(bot)) { if (bot.health < LOW) await heal(bot, 19); return true; }
    if (packNear(bot)) { console.log('[nether] a pack of piglins is angry: shut in until they calm down'); 
        const last = struck.get(bot); if (last) console.log(`[nether] last blow ${((Date.now() - last.at) / 1000).toFixed(1)} s ago at ${last.name}, beside it: ${last.beside || 'nobody'}`);
        // out of sight they stop attacking but stay angry for up to 39 s: one quiet moment is not enough
        let raged = Date.now(); await heal(bot, 17, () => { if (packNear(bot, 20)) raged = Date.now(); return Date.now() - raged < 30000; }, 100000); return true; }
    const furious = angryOnes(bot, 14), high = furious.length && (furious.length > 1 || reach(bot, furious[0]) > 4) ? towerHeight(bot) : 0; if (high && (await tower(bot, high)).why !== 'not all the way up') { if (bot.health < 17) await heal(bot, 18); alarm.delete(bot); return true; }
    // a single one on its way: no building now, that takes longer than it needs. Shield up, face it, and let it come
    if (bones.length && reach(bot, bones[0]) < 8 && bot.health >= 9) { await expect(bot, bones[0]); }
    const bony = mobs(bot, 'wither_skeleton', 6).length > 0; if (await duel(bot)) { if (bot.health < (bony ? 18 : LOW) || foesNear(bot)) await heal(bot, 19); return true; } // its wither goes on for ten seconds after the blow
    for (let i = 0; i < 10 && !bot.entity.onGround; i++) await sleep(50);
    if (angryNear(bot)) {
        // in a tunnel two blocks high none can come: on with the work
        const c = cellOf(bot); if (!angryNear(bot, 5) && SIDES.every(x => solid(bot, c.plus(x)) || solid(bot, c.plus(x).offset(0, 2, 0))) && solid(bot, c.offset(0, 2, 0))) { for (const e of angryOnes(bot, 40)) shun.set(e, Date.now() + 20000); alarm.delete(bot); return true; }
        await eaves(bot);
        if (bot.health < 17) await heal(bot, 18); alarm.delete(bot); return true;
    }
    const near = mobs(bot, 'wither_skeleton', 9).find(e => Math.abs(e.position.y - bot.entity.position.y) < 3 && sees(bot, e)); if (!near || !filler(bot)) return false;
    if (reach(bot, near) < 8) { await shieldUp(bot, false); alarm.delete(bot); shun.set(near, Date.now() + 4000); return false; } const times = (waited.get(near) ?? 0) + 1; if (times > 3 || Date.now() - (sieges.get(bot) ?? 0) < 2000) return false; waited.set(near, times);
    await eaves(bot); if (bot.health < 17) await heal(bot, 18); alarm.delete(bot); sieges.set(bot, Date.now()); return true;
}
/** How many places round a pillar's foot a mob can stand on. On a narrow ledge high above the forest nobody can come: one waited there for ten minutes, with ten angry ones below. */
const footing = (bot, p) => { let n = 0; for (let x = -3; x <= 3; x++) for (let z = -3; z <= 3; z++) if (x || z) for (const y of [0, -1, 1]) { const c = p.offset(x, y, z); if (solid(bot, c.offset(0, -1, 0)) && !solid(bot, c) && !solid(bot, c.plus(UP)) && !solid(bot, c.offset(0, 2, 0))) { n++; break; } } return n; };
const FOOTING = 20;
/** An open spot on the forest floor from which the most endermen can be seen. */
function lookout(bot, prey, been) {
    const me = bot.entity.position; let best = null;
    const spots = find(bot, ['warped_nylium', 'netherrack'], 40, 6000).filter((p, i) => i % 5 === 0 && ['air', 'cave_air', 'warped_roots', 'nether_sprouts'].includes(name(bot, p.plus(UP))) && !solid(bot, p.offset(0, 2, 0)) && !solid(bot, p.offset(0, 3, 0)) && !SIDES.some(side => /lava/.test(name(bot, p.plus(side)))) && !been.some(b => b.distanceTo(p) < 5));
    for (const p of spots.slice(0, 500)) {
        const eye = p.offset(0.5, 2.62, 0.5), n = prey.filter(e => e.position.distanceTo(p) < 22 && e.position.distanceTo(p) > 5 && Math.abs(e.position.y - p.y) < 9 && seesFrom(bot, eye, e)).length; if (!n || footing(bot, p.plus(UP)) < FOOTING) continue;
        // where a pillar can stand any number may come; under a roof one at a time, three at once kill
        const tall = towerHeight(bot, p.plus(UP)) > 0, score = (tall ? 30 + Math.min(n, 4) * 6 : Math.min(n, 2) * 12 - Math.max(0, n - 3) * 5) - me.distanceTo(p) * 0.6 - Math.abs(p.y - me.y); // up the hillside there are ever fewer
        if (!best || score > best.score) best = { p: p.plus(UP), n, score, tall };
    }
    return best;
}
/** When the straight way leads past the known blazes: first to a corner well beside them. */
async function around(bot, place) {
    const home = nest(bot); if (!home) return; const near = (a, b) => { const x = b.x - a.x, z = b.z - a.z, t = Math.max(0, Math.min(1, ((home.x - a.x) * x + (home.z - a.z) * z) / (x * x + z * z || 1))); return Math.hypot(a.x + x * t - home.x, a.z + z * t - home.z); };
    // tunnel goes one direction after the other: it is the corner that counts
    const legs = (a, b) => { const c = Math.abs(b.x - a.x) >= Math.abs(b.z - a.z) ? { x: b.x, z: a.z } : { x: a.x, z: b.z }; return Math.min(near(a, c), near(c, b)); }, me = cellOf(bot), least = Math.min(30, near(me, me) - 2); if (legs(me, place) >= least) return;
    const corners = []; for (const x of [-52, 0, 52]) for (const z of [-52, 0, 52]) if (x || z) corners.push(new Vec3(Math.round(home.x + x), Math.min(90, Math.max(60, me.y)), Math.round(home.z + z)));
    let best = null; const far = (a, b) => Math.abs(a.x - b.x) + Math.abs(a.z - b.z), tryWay = list => { let from = me, worst = 99, long = 0; for (const p of [...list, place]) { worst = Math.min(worst, legs(from, p)); long += far(from, p); from = p; } if (worst >= least && (!best || long < best.long)) best = { list, long }; };
    for (const a of corners) { tryWay([a]); for (const b of corners) if (a !== b) tryWay([a, b]); } if (!best) return;
    console.log(`[nether] around the blazes, by ${best.list.join(' and ')}`); for (const p of best.list) { await tunnel(bot, p, 6); check(bot); }
}
export const enderPearls = hunt(async (bot, num) => {
    const have = () => amount(bagOf(bot), 'ender_pearl'), stock = async () => {
        if (blocks(bot) >= 48) return; if (await supply(bot, 48, 160)) return;
        // lava all about: some steps into the rock give blocks as well
        if (!alarm.has(bot) && blocks(bot) < 16) { const c = cellOf(bot), way = SIDES.map(side => ({ side, rock: [2, 4, 6].filter(k => solid(bot, c.plus(side.scaled(k)))).length })).sort((x, y) => y.rock - x.rock)[0]; for (let i = 0; i < 8 && !alarm.has(bot); i++) if (!await stride(bot, way.side, 0)) break; }
    };
    const forest = () => { const found = sight(bot, 'warped_nylium', 200); return found.length >= 40 ? found.sort((a, b) => a.distanceTo(bot.entity.position) - b.distanceTo(bot.entity.position))[Math.floor(found.length / 2)] : null; };
    if (mobs(bot, 'blaze', 24).length) await retreat(bot);
    const told = known(bot).warped; let place = forest() ?? (told && new Vec3(told.x, told.y, told.z));
    if (!place) place = await search(bot, 'warped', () => { const other = known(bot).warped; return other ? new Vec3(other.x, other.y, other.z) : forest(); }); if (!place) throw new CannotGet('found no warped forest, where endermen live'); remember(bot, { warped: place });
    if (bot.entity.position.distanceTo(place) > 32) {
        if (blocks(bot) < 160) { supplied.delete(bot); await supply(bot, 160, 288); check(bot); } // the way is long, and partly over lava
        await around(bot, place); await tunnel(bot, place.offset(0, 1, 0), 4); check(bot); }
    let kills = 0, last = have(), moved = 0, quiet = Date.now(), health = bot.health, tinkered = 0, duller = 0, calmed = 0; const been = [], barren = []; const skip = new Map(), dead = e => { if (e.name === 'enderman') kills++; }; bot.on('entityDead', dead);
    // out of a fort any blow from an enderman ends the walk at once
    const touchy = setInterval(() => { if (errand.getStore()?.dead) { clearInterval(touchy); bot.off('entityDead', dead); return; } if (bot.health < health - 1 && mobs(bot, 'enderman', 6).length) { alarm.add(bot); bot.pathfinder.setGoal(null); } health = bot.health; }, 100);
    try {
        for (const end = Date.now() + 1200000; Date.now() < end && have() < num;) {
            if (!masked(bot)) await mask(bot);
            check(bot); await sleep(50); await quench(bot);
            if (have() !== last) { last = have(); console.log(`[nether] ${last} ender pearls after ${kills} kills, health ${Math.round(bot.health)}`); }
            // home while it is well and still has a few meals for the way: at the last one it is too late
            await keepDigging(bot); if (digs(bot) < 90 && Date.now() - tinkered > 60000 && !angryNear(bot, 12)) { tinkered = Date.now(); await diamondPick(bot); } const armed = bot.inventory.items().some(i => /_sword$/.test(i.name)), meals = amount(bagOf(bot), 'food'); if (num - have() > 1 && (meals <= 5 || digs(bot) < 70 || !armed) && bot.health >= 15 && !angryNear(bot, 16) && known(bot).nether) {
                console.log(`[nether] low on supplies (${armed ? '' : 'no sword, '}${meals} meals, pickaxes for ${digs(bot)} blocks), ${have()} ender pearls: home to stock up, health ${Math.round(bot.health)}`); await leaveNether(bot); throw new CannotGet('home to stock up: get 32 food and pickaxes first, then come back');
            }
            // without food no wound heals, and every fight costs some: home for food while it is well enough for the way
            if (!amount(bagOf(bot), 'food') && bot.food < 18 && bot.health < 17 && !angryNear(bot, 8)) { console.log(`[nether] no food left, ${have()} ender pearls: home for food, health ${Math.round(bot.health)}`); throw new CannotGet('no food left, get food first'); }
            if (alarm.has(bot)) { // attacked in the open
                alarm.delete(bot); if (!await siege(bot) && bot.health < 17) await heal(bot, 18);
                health = bot.health; quiet = Date.now(); alarm.delete(bot); continue;
            }
            await gather(bot, 'ender_pearl'); if (alarm.has(bot)) continue; await stock(); if (alarm.has(bot)) continue;
            const about = mobs(bot, 'enderman', 64).filter(e => !(skip.get(e.id) > Date.now())), foe = about.find(e => reach(bot, e) < 40 && sees(bot, e));
            const near = foe && bot.entity.onGround && !towerHeight(bot) && Date.now() - moved > 30000 ? find(bot, ['warped_nylium', 'netherrack', 'warped_wart_block'], 12, 1500).map(p => p.plus(UP)).filter(p => Math.abs(p.y - bot.entity.position.y) < 5 && !solid(bot, p) && !mobs(bot, 'enderman', 40).some(e => e.position.distanceTo(p) < 4) && towerHeight(bot, p) && footing(bot, p) >= FOOTING && !barren.some(b => b.p.distanceTo(p) < 7 && b.n > 1)).sort((a, b) => a.distanceTo(bot.entity.position) - b.distanceTo(bot.entity.position))[0] : null;
            // no use to wait where nobody can stand, or where two waits brought nobody
            const here = cellOf(bot), dull = foe && !angryNear(bot, 6) && (footing(bot, here) < FOOTING || barren.some(b => b.n > 1 && b.p.distanceTo(here) < 7));
            if (near) { moved = Date.now(); quiet = Date.now(); console.log(`[nether] to a place with room for a pillar at ${near}`); await walk(bot, new pf.goals.GoalBlock(near.x, near.y, near.z), 1); continue; }
            if (foe && bot.entity.onGround && !dull) {
                quiet = Date.now(); const before = kills, high = towerHeight(bot), r = high ? await tower(bot, high, true, 120000) : await eaves(bot, true, 120000); if (bot.health < 15) await heal(bot, 18);
                console.log(`[nether] ${kills - before} endermen killed there, health ${Math.round(bot.health)}`); const old = barren.find(b => b.p.distanceTo(here) < 7); quiet = Date.now(); if (kills > before) { if (old) old.n = 0; for (let i = been.length; i--;) if (been[i].distanceTo(here) < 7) been.splice(i, 1); /* a good place: it may be used again */ } else if (old) old.n++; else barren.push({ p: here, n: 1 }); if (!r.blows) skip.set(foe.id, Date.now() + 15000);
                health = bot.health; alarm.delete(bot); continue;
            }
            if (dull && Date.now() - duller > 20000) { duller = Date.now(); been.push(here); console.log(`[nether] no place to wait for endermen at ${here}: room for ${footing(bot, here)} round it, ${barren.find(b => b.p.distanceTo(here) < 7)?.n ?? 0} waits for nothing`); }
            // down among many that are still angry: one went, and eleven had it in four seconds
            if (about[0] && bot.entity.onGround && angryOnes(bot, 32).length > 2 && Date.now() - calmed > 150000) { calmed = Date.now(); console.log(`[nether] ${angryOnes(bot, 32).length} angry endermen about: they calm down first`); await settle(bot); health = bot.health; quiet = Date.now(); continue; }
            const spot = about[0] && lookout(bot, about, [...been, ...barren.filter(b => b.n > 1).map(b => b.p)]);
            if (spot) {
                quiet = Date.now(); been.push(spot.p); if (been.length > 6) been.shift(); console.log(`[nether] ${about.length} endermen about; to a lookout at ${spot.p} with ${spot.n} in sight${spot.tall ? ', room for a pillar' : ''}`);
                if (Math.abs(spot.p.y - bot.entity.position.y) < 8 && await walk(bot, new pf.goals.GoalBlock(spot.p.x, spot.p.y, spot.p.z), 1)) continue; if (alarm.has(bot)) continue;
                await tunnel(bot, spot.p, 0, () => alarm.has(bot) && bot.health >= LOW, 80); continue;
            }
            if (about[0] && (dull || Date.now() - quiet > 6000)) { const me = bot.entity.position, far = e => e.position.distanceTo(me) + Math.abs(e.position.y - me.y) * 2, best = [...about].sort((a, b) => far(a) - far(b)), to = best.find(e => far(e) < 60 && footing(bot, e.position.floored()) >= FOOTING) ?? (dull || Date.now() - quiet > 14000 ? best.find(e => footing(bot, e.position.floored()) >= FOOTING) ?? best[0] : null); if (!to) continue; const p = to.position.floored(); console.log(`[nether] nearer to an enderman at ${p}, ${Math.round(p.distanceTo(me))} blocks off, room for ${footing(bot, p)} round it, ${about.length} about`); quiet = Date.now(); skip.set(to.id, Date.now() + 20000); await tunnel(bot, p, 8, () => alarm.has(bot), 60); continue; }
            if (bot.food < 18 && amount(bagOf(bot), 'food')) await skills.eatToHeal(bot).catch(() => {});
            if (Date.now() - quiet > 15000) { console.log('[nether] no endermen here, moving on'); quiet = Date.now(); const other = find(bot, ['warped_nylium'], 100, 3000).filter(p => p.distanceTo(bot.entity.position) > 35)[0]; await tunnel(bot, (other ?? cellOf(bot).offset(40, 0, 0)).offset(0, 1, 0), 3, undefined, 120); }
        }
        await settle(bot); // the time is up, but not with angry ones around the pillar
    } finally { clearInterval(touchy); bot.off('entityDead', dead); }
});

/** The guard for work in the Overworld: with a sword it meets those that come near itself, shield up, in place of the reflexes that drop the job and run. Without foes about the reflexes stay on: they know about water and fire. */
export function escort(bot) {
    const own = ['self_defense', 'self_preservation', 'cowardice']; let held = false, was = bot.health, since = 0, busy = false, idle = 0;
    const look = () => {
        if (was - bot.health >= 2 && bot.health > 0) console.log(`[route] hit, health ${Math.round(was)} -> ${Math.round(bot.health)}, near: ${FOES.flatMap(k => mobs(bot, k, 16)).sort((a, b) => reach(bot, a) - reach(bot, b)).slice(0, 3).map(e => `${e.name} ${reach(bot, e).toFixed(1)}${sees(bot, e) ? ' seen' : ''}`).join(', ') || 'nobody'}, ${bot.entity?.isInWater ? 'in water, ' : ''}alarm ${alarm.has(bot)}, held ${held}, window ${!!bot.currentWindow}, holds ${bot.heldItem?.name}`); was = bot.health;
        if (!bot.entity || !/overworld/.test(bot.game?.dimension ?? '')) return;
        // nobody can fight with a crafting table open: with a mob at arm's length the window is closed first
        if (bot.currentWindow && bot.health > 0 && FOES.flatMap(k => mobs(bot, k, 5)).some(e => reach(bot, e) < 3.5 && aim(bot, e)) && bot.inventory.items().some(i => /_sword$/.test(i.name))) { console.log('[route] a mob at the crafting table: window closed'); try { bot.closeWindow(bot.currentWindow); } catch { /* closed already */ } }
        const armed = bot.health > 0 && bot.inventory.items().some(i => /_sword$/.test(i.name)) && !bot.currentWindow, close = armed ? FOES.flatMap(k => mobs(bot, k, 7)).filter(e => Math.abs(e.position.y - bot.entity.position.y) < 4) : [];
        const shot = armed && shotAt(bot), want = close.length > 0 || (armed && shooters(bot).length > 0); if (want !== held) { held = want; for (const mode of own) want ? bot.modes.pause?.(mode) : bot.modes.unpause?.(mode); }
        // the alarm is up, and still it walks or digs on with a mob at its back: then the guard fights itself
        if (!(want && alarm.has(bot) && threat(bot) && (bot.pathfinder.goal || bot.targetDigBlock))) { if (!busy) since = 0; } else if (!since) since = Date.now(); else if (!busy && Date.now() - since > 1200) {
            busy = true; const had = Math.round(bot.health), halt = () => { if (bot.pathfinder.goal) bot.pathfinder.setGoal(null); if (bot.targetDigBlock) bot.stopDigging(); }, hold = setInterval(halt, 60); halt();
            clearWay(bot).catch(() => {}).finally(() => { clearInterval(hold); busy = false; since = 0; alarm.delete(bot); console.log(`[route] a mob at its back while it worked on: fought, health ${had} -> ${Math.round(bot.health)}`); });
        }
        // or it stands there and waits for something that will not come, and nobody strikes back: one was gnawed to death by a single zombie, at full gear and by day
        if (!(want && alarm.has(bot) && threat(bot) && !clearing.has(bot) && Date.now() - (drawn.get(bot) ?? 0) > 3000)) idle = 0; else if (!idle) idle = Date.now(); else if (!busy && Date.now() - idle > 2500) {
            busy = true; const had = Math.round(bot.health); clearWay(bot).catch(() => {}).finally(() => { busy = false; idle = 0; alarm.delete(bot); console.log(`[route] nobody answered the mob before it: the guard fought, health ${had} -> ${Math.round(bot.health)}`); });
        }
        if (want && !alarm.has(bot) && (threat(bot) || shot)) { alarm.add(bot); bot.pathfinder.setGoal(null); bot.stopDigging(); bot.clearControlStates(); if (bot.inventory.slots[45]?.name === 'shield') bot.activateItem(true); }
    }, timer = setInterval(look, 150); look(); // at once: Mindcraft's own flight from a creeper broke every task off in its first moment
    return () => { clearInterval(timer); if (held) for (const mode of own) bot.modes.unpause?.(mode); alarm.delete(bot); };
}
/** For tests/spar.mjs only (it sets SPAR): answers whoever comes, the way it does in the Nether, and says what each fight cost. */
export async function spar(bot, seconds) {
    eyesDown(bot); rest(bot); await dress(bot); const off = process.env.SPAR === 'over' ? escort(bot) : guard(bot); let had = null, began = 0;
    try { for (const end = Date.now() + seconds * 1000; Date.now() < end;) {
        check(bot); await sleep(50); const foes = [...FOES, ...TOUCHY].flatMap(k => mobs(bot, k, 14)).filter(e => !TOUCHY.includes(e.name) || mad(e) || raging(e));
        if (!foes.length) { if (had !== null) { console.log(`[nether] SPAR won in ${Math.round((Date.now() - began) / 1000)} s, health ${Math.round(had)} -> ${Math.round(bot.health)}`); had = null; } continue; }
        if (had === null) { had = bot.health; began = Date.now(); }
        if (process.env.SPAR === 'over') { await wary(bot); continue; }
        await siege(bot); if (alarm.has(bot)) { alarm.delete(bot); if (bot.health < 17) await heal(bot, 18); } await strikeNear(bot);
    } } finally { off(); }
}
