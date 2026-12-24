// Mindcraft CE add-on: the Nether part of the road to the Ender Dragon. Used by getItem in route.js.
// Obsidian (water on a lava pool), the portal, and the ways in and out.
// Edit this file in the modules folder, not the copy in extra_modules.
import pf from 'mineflayer-pathfinder';
import { Vec3 } from 'vec3';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { cellOf, solid } from './survive_night.js';
import { clear as open, daylight, dress, homeward, sight } from './nether_hunt.js';
import * as skills from '../src/agent/library/skills.js';
import * as world from '../src/agent/library/world.js';
import { CannotGet, SIDES, amount, bagOf, check, descend, explore, mine, need, walk } from './route.js';

export const sleep = ms => new Promise(done => setTimeout(done, ms));
export const inNether = bot => /nether/.test(bot.game?.dimension ?? '');
export const name = (bot, pos) => bot.blockAt(pos)?.name ?? '';
const airy = (bot, pos) => /^(air|cave_air|void_air)$/.test(name(bot, pos));
const source = (bot, pos, liquid) => { const block = bot.blockAt(pos); return block?.name === liquid && block.metadata === 0; };
/** Source blocks of a liquid with air over them. By block id: asking about every block one by one stops the bot for minutes. */
const pool = (bot, liquid, range, count) => bot.findBlocks({ matching: bot.registry.blocksByName[liquid].id, maxDistance: range, count }).filter(p => source(bot, p, liquid) && airy(bot, p.offset(0, 1, 0)));
export const FILLER = ['cobblestone', 'cobbled_deepslate', 'netherrack', 'dirt', 'andesite', 'diorite', 'granite', 'tuff', 'stone', 'blackstone', 'basalt', 'nether_bricks', 'end_stone', 'soul_soil', 'warped_wart_block', 'nether_wart_block'];
/** The next block to build with. The last nine cobblestone are kept for new pickaxes, as long as there is anything else. */
export const filler = bot => { const items = bot.inventory.items(), spare = items.filter(i => i.name === 'cobblestone').reduce((n, i) => n + i.count, 0) > (inNether(bot) ? 30 : 9) /* ten more pickaxes: a trip through the Nether wears out several */, pick = all => FILLER.map(n => items.find(i => i.name === n && (all || spare || n !== 'cobblestone'))).find(Boolean); return pick(false) ?? pick(true) ?? (inNether(bot) ? items.find(i => i.name.endsWith('_planks')) : undefined); /* wood is the last resort, and burns */ };

// ---- what both AIs know: where the portal is. One file per world; the world is told apart by its spawn point. ----
const shared = 'bots/road.json'; export const key = bot => `${bot._client?.socket?.remotePort ?? ''}:${bot.spawnPoint ?? ''}`;
export function known(bot) { try { return JSON.parse(readFileSync(shared, 'utf8'))[key(bot)] ?? {}; } catch { return {}; } }
export function remember(bot, what) {
    let all = {}; try { if (existsSync(shared)) all = JSON.parse(readFileSync(shared, 'utf8')); } catch { /* start anew */ }
    all[key(bot)] = { ...all[key(bot)], ...what }; writeFileSync(shared, JSON.stringify(all, null, 1));
}
const vec = p => p && new Vec3(p.x, p.y, p.z);

/** Puts a block of this item in an open cell, against any solid neighbour within reach. */
export async function put(bot, pos, item, tries = 4) {
    for (let i = 0; i < tries && !solid(bot, pos); i++) {
        check(bot);
        const plant = bot.blockAt(pos); if (plant && !/air|water|lava|fire/.test(plant.name)) await bot.dig(plant, true).catch(() => {}); // a flower or fungus keeps the block out
        const side = [new Vec3(0, -1, 0), ...SIDES, new Vec3(0, 1, 0)].find(s => solid(bot, pos.plus(s))), stack = bot.inventory.items().find(x => x.name === item);
        if (!side || !stack) return false;
        await bot.equip(stack, 'hand'); await Promise.race([sleep(350), bot.placeBlock(bot.blockAt(pos.plus(side)), side.scaled(-1))]).catch(error => { if (process.env.DEBUG_HUNT) console.log(`[nether] dbg put ${item} at ${pos} against ${side}: ${error.message}`); }); await sleep(solid(bot, pos) ? 0 : 120);
    }
    return solid(bot, pos);
}

/** A bucket of water. */
export async function water(bot) {
    const have = () => amount(bagOf(bot), 'water_bucket') > 0;
    if (have()) return;
    await need(bot, 'bucket', 1);
    for (let looked = 0, tried = new Set(); looked < 8 && !have();) {
        check(bot);
        const spot = pool(bot, 'water', 64, 3000).filter(p => !tried.has(String(p)))
            .sort((a, b) => a.distanceTo(bot.entity.position) - b.distanceTo(bot.entity.position))[0];
        if (!spot) { looked++; console.log(`[nether] no water near, search ${looked}`); await explore(bot); continue; }
        if (bot.entity.position.distanceTo(spot) > 5) await walk(bot, new pf.goals.GoalNear(spot.x, spot.y, spot.z, 3), 3);
        check(bot); await skills.useToolOnBlock(bot, 'bucket', bot.blockAt(spot)).catch(error => console.log(`[nether] water: ${error.message}`)); await sleep(400);
        if (!have()) for (let x = -3; x <= 3; x++) for (let z = -3; z <= 3; z++) tried.add(String(spot.offset(x, 0, z)));
        if (tried.size > 400) break;
    }
    if (!have()) throw new CannotGet('found no water for the bucket');
}

/** Fills an empty bucket where water is near, and goes on without where there is none. */
export async function waterNear(bot) {
    if (amount(bagOf(bot), 'water_bucket') || !amount(bagOf(bot), 'bucket') || !pool(bot, 'water', 48, 500).length) return;
    await water(bot).catch(error => { check(bot); console.log(`[nether] water: ${error.message}`); });
}
/** Dry standing places at the edge of open lava pools, with how many lava blocks water would reach from there; the best first. */
function shores(bot, shunned) {
    const pools = pool(bot, 'lava', 72, 6000);
    const all = new Set(pools.map(String)), seen = new Set(), out = [], me = bot.entity.position;
    for (const p of pools) for (const side of SIDES) {
        const cell = p.plus(side).offset(0, 1, 0), k = String(cell); if (seen.has(k) || shunned.has(k)) continue; seen.add(k);
        if (!solid(bot, cell.offset(0, -1, 0)) || name(bot, cell.offset(0, -1, 0)) === 'magma_block' || !airy(bot, cell) || solid(bot, cell.offset(0, 1, 0)) || /lava/.test(name(bot, cell.offset(0, 1, 0)))) continue;
        let n = 0; for (let x = -4; x <= 4; x++) for (let z = -4; z <= 4; z++) if (Math.abs(x) + Math.abs(z) <= 5 && all.has(String(cell.offset(x, -1, z)))) n++;
        if (n >= 4) out.push({ cell, n, cost: cell.distanceTo(me) + Math.max(0, 14 - n) * 5 });
    }
    return out.sort((a, b) => a.cost - b.cost);
}
/** Obsidian: pours water over a lava pool and mines what it turns into. The water stays, so that nothing falls into lava. */
export async function obsidian(bot, num) {
    const have = () => amount(bagOf(bot), 'obsidian'), shunned = new Set(), near = () => bot.findBlocks({ matching: bot.registry.blocksByName.obsidian.id, maxDistance: 12, count: 20 }).length;
    await need(bot, 'diamond_pickaxe', 1);
    for (let i = 0; i < 14 && have() < num; i++) {
        check(bot); await need(bot, 'diamond_pickaxe', 1); // the last one may have worn out on the way
        if (near()) { await mine(bot, ['obsidian'], () => have() >= num || !near(), { batch: 3, searches: 0 }); if (have() >= num) break; }
        await water(bot);
        const shore = shores(bot, shunned)[0];
        if (!shore) { console.log('[nether] no lava pool near'); if (bot.entity.position.y > -45) { if (!await descend(bot, -52)) await explore(bot); } else await explore(bot); continue; }
        const { cell } = shore; console.log(`[nether] lava pool at ${cell}, ${shore.n} blocks`); shunned.add(String(cell));
        if (!await walk(bot, new pf.goals.GoalBlock(cell.x, cell.y, cell.z), 3)) { for (const s of shores(bot, shunned)) if (s.cell.distanceTo(cell) < 4) shunned.add(String(s.cell)); continue; }
        check(bot); await bot.equip(bot.inventory.items().find(x => x.name === 'water_bucket'), 'hand');
        await bot.look(bot.entity.yaw, -Math.PI / 2, true); await sleep(150); bot.activateItem(); await sleep(3500); check(bot);
        console.log(`[nether] poured water: ${near()} obsidian near`);
        const missing = num - have(); await mine(bot, ['obsidian'], () => have() >= num || !near(), { batch: 3, searches: 0 });
        console.log(`[nether] mined ${missing - (num - have())} obsidian`);
        // the water is taken along again
        const wet = pool(bot, 'water', 10, 200)[0];
        if (have() < num && wet) await skills.useToolOnBlock(bot, 'bucket', bot.blockAt(wet)).catch(() => {});
    }
}

const portalNear = (bot, range = 64) => bot.findBlocks({ matching: bot.registry.blocksByName.nether_portal.id, maxDistance: range, count: 30 }).sort((a, b) => a.y - b.y || a.distanceTo(bot.entity.position) - b.distanceTo(bot.entity.position))[0];
/** The place for a portal that takes the least digging and filling. */
function site(bot) {
    const me = cellOf(bot); let best = null;
    for (const [u, v] of [[SIDES[0], SIDES[1]], [SIDES[0], SIDES[3]], [SIDES[1], SIDES[0]], [SIDES[1], SIDES[2]]]) for (let dx = -10; dx <= 10; dx++) for (let dz = -10; dz <= 10; dz++) for (let dy = -4; dy <= 4; dy++) {
        const o = me.offset(dx, dy, dz), at = (i, j, k) => o.plus(u.scaled(i)).plus(v.scaled(k)).offset(0, j, 0), stand = at(1, 0, 2);
        if (!solid(bot, stand.offset(0, -1, 0)) || solid(bot, stand) || solid(bot, stand.offset(0, 1, 0))) continue;
        let cost = Math.hypot(dx, dz) * 0.6 + Math.abs(dy); const dig = [], fill = [];
        for (let i = 0; i < 4 && cost < 1e3; i++) {
            for (let k = 0; k < 3; k++) for (let j = 0; j < (k ? 3 : 5); j++) { const b = bot.blockAt(at(i, j, k)); if (!b || /water|lava/.test(b.name) || b.hardness < 0 || /chest|spawner/.test(b.name)) cost = 1e3; else if (b.boundingBox === 'block' || !/air/.test(b.name)) { dig.push(at(i, j, k)); cost += 1; } }
            for (let k = 0; k < 2; k++) { const p = at(i, -1, k), b = bot.blockAt(p); if (/water|lava/.test(b?.name ?? '')) cost = 1e3; else if (!solid(bot, p)) { fill.push(p); cost += 2; } }
        }
        if (cost < 1e3 && (!best || cost < best.cost)) best = { cost, at, stand, dig, fill };
    }
    return best;
}
/** Builds the frame (10 obsidian, other blocks for the corners) and lights it. */
async function build(bot) {
    if (amount(bagOf(bot), 'flint_and_steel') < 1) await need(bot, 'flint_and_steel', 1);
    await need(bot, 'obsidian', 10); if (!filler(bot) || amount(bagOf(bot), filler(bot).name) < 14) await need(bot, 'cobblestone', 14);
    let place = null;
    for (let i = 0; i < 4 && !place; i++) { check(bot); place = site(bot); if (!place) await explore(bot); }
    if (!place) throw new CannotGet('found no place for the portal');
    const { at, stand, dig, fill } = place; console.log(`[nether] portal at ${at(0, 0, 0)}, ${dig.length} to dig, ${fill.length} to fill`);
    const back = async () => { if (bot.entity.position.distanceTo(stand.offset(0.5, 0, 0.5)) > 0.9) await walk(bot, new pf.goals.GoalBlock(stand.x, stand.y, stand.z), 2); };
    await back();
    for (const p of dig) { check(bot); const b = bot.blockAt(p); if (b && !/air/.test(b.name)) { if (b.boundingBox === 'block') await open(bot, p); else await bot.dig(b, true).catch(() => {}); } }
    await back(); for (const p of fill) await put(bot, p, filler(bot)?.name);
    // upwards, so that every block has one to be put against; the corners are of other blocks
    const frame = [[1, 0, 1], [2, 0, 1], [0, 0], [3, 0], [0, 1, 1], [3, 1, 1], [0, 2, 1], [3, 2, 1], [0, 3, 1], [3, 3, 1], [0, 4], [1, 4, 1], [2, 4, 1]];
    for (let round = 0; round < 3; round++) for (const [i, j, black] of frame) {
        const p = at(i, j, 0); check(bot); if (black ? name(bot, p) === 'obsidian' : solid(bot, p)) continue;
        await back(); if (!await put(bot, p, black ? 'obsidian' : filler(bot)?.name)) console.log(`[nether] could not place ${i},${j}`);
    }
    for (let i = 0; i < 4 && !portalNear(bot, 8); i++) {
        check(bot); await back(); await bot.equip(bot.inventory.items().find(x => x.name === 'flint_and_steel'), 'hand');
        await bot.activateBlock(bot.blockAt(at(1 + i % 2, 0, 0)), new Vec3(0, 1, 0)).catch(error => console.log(`[nether] light: ${error.message}`)); await sleep(800);
    }
    const lit = portalNear(bot, 8); if (!lit) throw new CannotGet('built the portal but it did not light');
    remember(bot, { overworld: lit }); skills.log(bot, `Built and lit a Nether portal at ${lit}.`); console.log(`[nether] portal lit at ${lit}`);
}
/** A portal that went out: its frame is still there. What is missing is filled in, and it is lit again. */
async function relight(bot, told) {
    let best = null; const black = p => name(bot, p) === 'obsidian';
    for (const u of [new Vec3(1, 0, 0), new Vec3(0, 0, 1)]) for (let x = -5; x <= 5; x++) for (let y = -4; y <= 4; y++) for (let z = -5; z <= 5; z++) {
        const o = told.offset(x, y, z), at = (i, j) => o.plus(u.scaled(i)).offset(0, j, 0), frame = [[0, -1], [1, -1], [-1, 0], [2, 0], [-1, 1], [2, 1], [-1, 2], [2, 2], [0, 3], [1, 3]].map(([i, j]) => at(i, j)), gaps = frame.filter(p => !black(p));
        if (!best || gaps.length < best.gaps.length) best = { o, at, gaps, u };
    }
    const own = amount(bagOf(bot), 'obsidian'), steel = bot.inventory.items().find(i => i.name === 'flint_and_steel'); console.log(`[nether] the portal at ${told} is out: ${best.gaps.length} of 10 blocks of its frame missing at ${best.o}, ${own} obsidian, ${steel ? 'a' : 'no'} lighter`);
    if (best.gaps.length > own || !steel) return null; const { o, at, gaps, u } = best, v = new Vec3(u.z, 0, u.x);
    // in front of the frame, never in it: nobody can put a block where they stand
    const front = [2, -2, 1, -1, 3, -3].flatMap(k => [0, 1, -1, 2].flatMap(i => [0, -1, 1].map(j => at(i, j).plus(v.scaled(k))))).filter(p => airy(bot, p) && airy(bot, p.offset(0, 1, 0)) && solid(bot, p.offset(0, -1, 0)));
    const inFront = async () => { for (const p of front.slice(0, 6)) { check(bot); if (cellOf(bot).equals(p) || await walk(bot, new pf.goals.GoalBlock(p.x, p.y, p.z), 1)) return true; } return false; };
    if (!await inFront()) console.log(`[nether] no way to stand in front of it, ${front.length} places`); for (const p of gaps) { if (!airy(bot, p)) { await open(bot, p); await inFront(); } for (let i = 0; i < 3 && !await put(bot, p, 'obsidian'); i++) { check(bot); await sleep(300); } console.log(`[nether] frame at ${p}: ${name(bot, p)}, me at ${cellOf(bot)}`); }
    for (let i = 0; i < 2; i++) for (let j = 0; j < 3; j++) { check(bot); if (solid(bot, at(i, j))) await open(bot, at(i, j)); }
    await inFront();
    for (let i = 0; i < 6 && !portalNear(bot, 12); i++) { check(bot); await bot.equip(bot.inventory.items().find(x => x.name === 'flint_and_steel'), 'hand'); await bot.activateBlock(bot.blockAt(at(i % 2, -1)), new Vec3(0, 1, 0)).catch(error => console.log(`[nether] light: ${error.message}`)); await sleep(800); }
    const lit = portalNear(bot, 12); console.log(`[nether] ${lit ? 'lit again' : 'it did not light'}`); return lit;
}
/** Gets out of the portal it stands in: it only works again for one who has stepped out. */
async function stepOut(bot) {
    const inside = () => [0, 0.3, -0.3].some(d => name(bot, bot.entity.position.offset(d, 0.1, 0)) === 'nether_portal' || name(bot, bot.entity.position.offset(0, 0.1, d)) === 'nether_portal');
    if (!inside()) return;
    const me = cellOf(bot), spots = [];
    for (let x = -3; x <= 3; x++) for (let z = -3; z <= 3; z++) for (let y = -2; y <= 2; y++) {
        const p = me.offset(x, y, z); if (airy(bot, p) && airy(bot, p.offset(0, 1, 0)) && solid(bot, p.offset(0, -1, 0)) && !SIDES.some(side => name(bot, p.plus(side)) === 'nether_portal')) spots.push(p);
    }
    for (const p of spots.sort((a, b) => a.distanceTo(me) - b.distanceTo(me)).slice(0, 4)) if (await walk(bot, new pf.goals.GoalBlock(p.x, p.y, p.z), 1) && !inside()) break;
    await sleep(1500);
}
/** Steps into a portal and waits for the other side. */
async function step(bot, portal) {
    const from = bot.game.dimension, gone = () => bot.game.dimension !== from;
    for (const mode of ['unstuck', 'idle_staring', 'elbow_room', 'item_collecting']) bot.modes.pause?.(mode);
    for (let i = 0; i < 5 && !gone(); i++) {
        await stepOut(bot);
        await walk(bot, new pf.goals.GoalBlock(portal.x, portal.y, portal.z), 2);
        for (let t = 0; t < 40 && !gone(); t++) {
            check(bot);
            if (name(bot, cellOf(bot)) !== 'nether_portal') { await bot.lookAt(portal.offset(0.5, 1.6, 0.5), true); bot.setControlState('forward', true); bot.setControlState('jump', cellOf(bot).y < portal.y); } else bot.clearControlStates();
            await sleep(200);
        }
        bot.clearControlStates();
    }
    if (!gone()) throw new CannotGet('the portal did not take you to the other side');
    for (let t = 0; t < 60 && !(bot.blockAt(bot.entity.position) && portalNear(bot, 12)); t++) await sleep(250);
    await sleep(1500); check(bot);
    const here = portalNear(bot, 16) ?? cellOf(bot); remember(bot, { [inNether(bot) ? 'nether' : 'overworld']: here });
    skills.log(bot, `You are in the ${inNether(bot) ? 'Nether' : 'Overworld'} now. The portal back is at ${here}.`); console.log(`[nether] arrived in ${bot.game.dimension} at ${cellOf(bot)}`);
}
/** Goes to the Nether: through a portal that is there already, or a new one. */
export async function enterNether(bot) {
    if (inNether(bot)) return;
    let portal = portalNear(bot);
    const told = vec(known(bot).overworld); if (!portal && told && told.y > bot.entity.position.y + 8) await daylight(bot); // caves may be flooded: over land
    if (!portal && told && Math.hypot(told.x - bot.entity.position.x, told.z - bot.entity.position.z) < 600) { await walk(bot, new pf.goals.GoalNear(told.x, told.y, told.z, 3), 8); check(bot); portal = portalNear(bot, 24); }
    if (!portal && told && told.distanceTo(bot.entity.position) < 24) portal = await relight(bot, told); // gone out, by a creeper for example: lit again, before its frame is taken apart for a new one
    if (!portal) { await build(bot); portal = portalNear(bot, 12); }
    await dress(bot); // gold on before the first piglin looks
    await step(bot, portal);
    const gilded = sight(bot, 'gilded_blackstone', 1)[0]; if (gilded) console.log(`[nether] a bastion ${Math.round(gilded.distanceTo(bot.entity.position))} blocks from the portal, at ${gilded}`);
}
/** Goes back to the Overworld through the portal it came by. */
export async function leaveNether(bot) {
    if (!inNether(bot)) return;
    let portal = portalNear(bot);
    const told = vec(known(bot).nether);
    if (!portal && told && told.distanceTo(bot.entity.position) > 20) { await homeward(bot, told); check(bot); portal = portalNear(bot, 24); }
    if (!portal && told) { await walk(bot, new pf.goals.GoalNear(told.x, told.y, told.z, 3), 10); check(bot); portal = portalNear(bot, 24); }
    if (!portal && told && told.distanceTo(bot.entity.position) < 40) portal = await relight(bot, told);
    if (!portal) throw new CannotGet('found no portal back to the Overworld');
    await step(bot, portal);
}
