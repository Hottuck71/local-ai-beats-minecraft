import { AsyncLocalStorage } from 'node:async_hooks';
// Mindcraft CE add-on: the road to the Ender Dragon.
// 1. A checklist made from the real inventory, shown to the AI at every decision: what is done and what comes next.
// 2. The tool getItem: gets one item with everything it needs (wood, crafting table, pickaxe, ore, furnace, fuel).
// The AI still decides what to get, when to hide, fight, eat or help. getItem does the steps it used to get lost in.
// Edit this file in the modules folder, not the copy in extra_modules.
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import pf from 'mineflayer-pathfinder';
import { Vec3 } from 'vec3';
import { cellOf, isNight, ready, solid, takeShelter, wetNear } from './survive_night.js';
import { enterNether, filler, inNether, put, known as knownPlaces, leaveNether, obsidian, remember, water } from './nether.js';
import { blazeRods, clearWay, threat, clear as open, daylight, downStair, enderPearls, edgeWatch, escort, fireWatch, heal, lumber, makeRoom, mask, masked, placeNew, quitBlazes, spar, throwOut, tunnel, wary } from './nether_hunt.js';
import { enterEnd, inEnd, travel } from './end.js';
import { killDragon } from './dragon.js';
import { COMMANDS } from '../src/agent/commands/points.js';
import * as skills from '../src/agent/library/skills.js';
import * as world from '../src/agent/library/world.js';

const COOKED = /^(cooked_\w+|bread|baked_potato|golden_apple|apple|golden_carrot)$/, RAW = ['beef', 'porkchop', 'mutton', 'chicken', 'rabbit'];
const ANIMALS = { cow: 1, mooshroom: 1, pig: 1, sheep: 1, chicken: 1, rabbit: 1 };
const JUNK = /^(andesite|diorite|granite|tuff|gravel|sand|red_sand|sandstone|clay_ball|rotten_flesh|spider_eye|poisonous_potato|\w+_sapling|wheat_seeds|leaf_litter|\w+_(flower|tulip)|dandelion|poppy|raw_copper|calcite|dripstone_block|pointed_dripstone|egg|\w+_leaves|moss_block|mud|kelp|seagrass|lily_pad)$/;
// ingredients of the things on the road; `makes` = items per craft, `table` = needs a crafting table
const armour = { helmet: 5, chestplate: 8, leggings: 7, boots: 4 };
const RECIPES = {
    stick: { of: { planks: 2 }, makes: 4 }, crafting_table: { of: { planks: 4 } }, torch: { of: { stick: 1, coal: 1 }, makes: 4 },
    furnace: { of: { cobblestone: 8 }, table: true }, chest: { of: { planks: 8 }, table: true }, bucket: { of: { iron_ingot: 3 }, table: true },
    shield: { of: { iron_ingot: 1, planks: 6 }, table: true }, shears: { of: { iron_ingot: 2 } }, flint_and_steel: { of: { iron_ingot: 1, flint: 1 } }, bread: { of: { wheat: 3 }, table: true },
    golden_boots: { of: { gold_ingot: 4 }, table: true },
    bow: { of: { stick: 3, string: 3 }, table: true }, arrow: { of: { flint: 1, stick: 1, feather: 1 }, makes: 4, table: true },
    blaze_powder: { of: { blaze_rod: 1 }, makes: 2 }, ender_eye: { of: { blaze_powder: 1, ender_pearl: 1 } },
};
for (const [tier, item] of Object.entries({ wooden: 'planks', stone: 'cobblestone', iron: 'iron_ingot', diamond: 'diamond' })) {
    RECIPES[`${tier}_pickaxe`] = { of: { stick: 2, [item]: 3 }, table: true }; RECIPES[`${tier}_axe`] = { of: { stick: 2, [item]: 3 }, table: true };
    RECIPES[`${tier}_sword`] = { of: { stick: 1, [item]: 2 }, table: true }; RECIPES[`${tier}_shovel`] = { of: { stick: 2, [item]: 1 }, table: true };
    if (tier === 'iron' || tier === 'diamond') for (const [part, n] of Object.entries(armour)) RECIPES[`${tier}_${part}`] = { of: { [item]: n }, table: true };
}
const ORES = { // block names, the weakest pickaxe that works, the height to look at when none is near
    raw_iron: { blocks: ['iron_ore', 'deepslate_iron_ore'], pickaxe: 'stone_pickaxe', y: 16 },
    coal: { blocks: ['coal_ore', 'deepslate_coal_ore'], pickaxe: 'wooden_pickaxe', y: 45 },
    raw_gold: { blocks: ['gold_ore', 'deepslate_gold_ore'], pickaxe: 'iron_pickaxe', y: -16 },
    diamond: { blocks: ['diamond_ore', 'deepslate_diamond_ore'], pickaxe: 'iron_pickaxe', y: -54 },
};
const TIERS = ['wooden_pickaxe', 'stone_pickaxe', 'iron_pickaxe', 'diamond_pickaxe', 'netherite_pickaxe'];

const say = (bot, text) => { skills.log(bot, text); console.log(`[route] ${text}`); };
class Stopped extends Error {}
export class CannotGet extends Error {}
export const errand = new AsyncLocalStorage(); // the hunt a step belongs to: one that hung is dropped, and may not go on later
export const check = bot => {
    if (bot.interrupt_code) throw new Stopped('stopped');
    const mine = errand.getStore(); if (!mine) return; if (mine.dead) throw new Stopped('dropped');
    mine.at = Date.now(); mine.where = new Error().stack.split('\n').slice(2, 5).map(l => l.trim().replace(/^at (async )?/, '').replace(/\(?file.*\//, '(')).join(' < ');
};
export const bagOf = bot => { const out = {}; for (const slot of bot.inventory.slots) if (slot?.name) out[slot.name] = (out[slot.name] ?? 0) + slot.count; return out; }; // worn things too
const sum = (bag, test) => Object.entries(bag).reduce((n, [name, count]) => n + (test(name) ? count : 0), 0);
const isPlanks = name => name.endsWith('_planks'), isLog = name => /^(?!stripped_).*_log$/.test(name), isWood = name => isLog(name) || /^(warped|crimson)_stem$/.test(name) /* these do not burn, but make planks */;
export function amount(bag, item) {
    if (item === 'planks') return Math.max(0, ...Object.entries(bag).filter(([name]) => isPlanks(name)).map(([, n]) => n)); // of one wood
    if (item === 'logs') return sum(bag, isWood);
    if (item === 'food') return sum(bag, name => COOKED.test(name));
    if (item === 'coal') return (bag.coal ?? 0) + (bag.charcoal ?? 0);
    if (TIERS.includes(item)) return TIERS.slice(TIERS.indexOf(item)).reduce((n, name) => n + (bag[name] ?? 0), 0); // a better one counts
    return bag[item] ?? 0;
}
/** The name the AI used, as the name used here. */
export function known(name) {
    let item = String(name ?? '').toLowerCase().trim().replace(/^minecraft:/, '').replace(/\s+/g, '_');
    item = { the_end: 'end', ender_dragon: 'dragon', stronghold: 'end', end_portal: 'end', iron: 'iron_ingot', wood: 'logs', log: 'logs', stone: 'cobblestone', sticks: 'stick', iron_ore: 'raw_iron', diamonds: 'diamond', eye_of_ender: 'ender_eye', meat: 'food', cooked_food: 'food', charcoal: 'coal', cobblestones: 'cobblestone', plank: 'planks' }[item] ?? item;
    if (isPlanks(item)) return 'planks'; if (isLog(item)) return 'logs';
    return RECIPES[item] || ORES[item] || ['obsidian', 'water_bucket', 'blaze_rod', 'ender_pearl', 'carved_pumpkin', 'nether', 'overworld', 'end', 'dragon', 'planks', 'logs', 'food', 'cobblestone', 'iron_ingot', 'gold_ingot', 'flint', 'string', 'feather', 'dirt', 'sand'].includes(item) ? item : null;
}

/** Runs a job, and calls `cancel` when the bot neither moves, digs on, nor gets anything for `calm` seconds. */
async function watched(bot, job, calm, cancel) {
    let last = '', since = Date.now(), over = null, fresh = Date.now(); const seen = new Set();
    const timer = setInterval(() => {
        const p = bot.entity.position, now = `${Math.round(p.x / 1.5)},${Math.round(p.y)},${Math.round(p.z / 1.5)},${bot.targetDigBlock?.position ?? ''},${JSON.stringify(bagOf(bot)).length}`;
        if (!seen.has(now)) { seen.add(now); fresh = Date.now(); } // to and fro over the same ground is no progress either: one went up and down a ladder for a quarter of an hour
        if (now !== last && Date.now() - fresh < 25000) { last = now; since = Date.now(); } else if (Date.now() - since > calm * 1000 || Date.now() - fresh > 25000) { fresh = Date.now(); seen.clear(); since = Date.now(); console.log('[route] no progress, trying another way'); try { cancel(); } catch { /* nothing to cancel */ } over?.(); }
    }, 1000);
    try { return await Promise.race([job(), new Promise((_, no) => { over = () => setTimeout(() => no(new Error('no progress')), 3000); })]); } finally { clearInterval(timer); }
}
/** Bots in danger: every walk of theirs ends at once, so that the fight they are in can answer. */
export const alarm = new WeakSet();
/** The pathfinder swims through flooded caves without thinking of air: from a place with air it never puts its head under water. */
if (!pf.Movements.prototype.keepsDry) {
    const plain = pf.Movements.prototype.getNeighbors, WET = /^(water|bubble_column|kelp|kelp_plant|seagrass|tall_seagrass)$/, under = (bot, n) => WET.test(bot.blockAt(new Vec3(n.x, n.y + 1, n.z), false)?.name ?? '');
    pf.Movements.prototype.keepsDry = true;
    pf.Movements.prototype.getNeighbors = function (node) { const spike = n => [0, -1].some(y => this.bot.blockAt(new Vec3(n.x, n.y + y, n.z), false)?.name === 'pointed_dripstone'), all = plain.call(this, node).filter(n => n.y >= node.y || !spike(n)); /* a fall on a stalagmite counts double */ if (!under(this.bot, node)) return all.filter(n => !under(this.bot, n)); for (const n of all) if (under(this.bot, n)) n.cost += 10; return all; }; // already under: the shortest way up
}
// glow lichen, dripstone, ladders, fences and the like can stand in water, and then there is no air in them either: one took its head to be out, waited there for its breath and drowned
const soaked = b => { if (!b) return false; if (/water|kelp|seagrass|bubble/.test(b.name)) return true; if (/^(cave_|void_)?air$/.test(b.name)) return false; try { return String(b.getProperties?.().waterlogged) === 'true'; } catch { return false; } };
const headWet = bot => soaked(bot.blockAt(bot.entity.position.offset(0, 1.62, 0).floored(), false)) || (bot.oxygenLevel ?? 20) <= 0 && !!bot.entity.isInWater;
/** Up for air. A bot that stands still in water sinks. */
/** The way through the water to the nearest air above it; null where there is none within reach. */
function wayToAir(bot, high = false) { // the quickest, not the shortest: it rises 3.5 blocks a second, swims 2 and sinks half a one. `high`: where there is no air, the way to the highest water, so that less rock is left to dig through
    const start = bot.entity.position.offset(0, 1.62, 0).floored(), done = new Set(), rows = [[{ p: start, t: 0 }]], dirs = [[new Vec3(0, 1, 0), 1], ...SIDES.map(d => [d, 2]), [new Vec3(0, -1, 0), 7]], at = p => bot.blockAt(p, false), wet = soaked, back = end => { const way = []; for (let c = end; c.from; c = c.from) way.unshift(c.p); way.seconds = end.t * 0.28; return way; }; let top = rows[0][0], n = 0;
    for (let t = 0; t < rows.length && t < 260; t++) for (const node of rows[t] ?? []) {
        const k = String(node.p); if (done.has(k)) continue; done.add(k); if (node.air) return back(node); if (++n > 9000) return null; if (node.p.y > top.p.y) top = node;
        for (const [d, cost] of dirs) { const p = node.p.plus(d); if (done.has(String(p))) continue; const b = at(p); if (!b || b.boundingBox === 'block' || /lava/.test(b.name) || at(p.offset(0, -1, 0))?.boundingBox === 'block') continue; // its head goes there, and the rest of it has to fit below
            (rows[t + cost] ??= []).push({ p, from: node, t: t + cost, air: !wet(b) }); }
    }
    return high && top.p.y - start.y >= 3 ? back(top) : null;
}
/** Seconds it takes straight up from here, through water and rock, to the first air; Infinity under lava or bedrock. */
function upward(bot) {
    const c = bot.entity.position.floored(), pick = bot.inventory.items().some(i => /(iron|diamond|netherite)_pickaxe$/.test(i.name)) ? 2.2 : bot.inventory.items().some(i => /_pickaxe$/.test(i.name)) ? 3.5 : 12; let t = 0;
    for (let y = 2; y < 40; y++) { const b = bot.blockAt(c.offset(0, y, 0), false); if (!b || /lava/.test(b.name) || b.hardness < 0) return Infinity; if (b.boundingBox === 'block') t += pick; else if (soaked(b)) t += 0.6; else return t; }
    return Infinity;
}
/** Head out: it stays there until the lungs are full, or the next dive begins with nothing in them. */
async function breathe(bot) {
    for (let t = 0; t < 80 && (bot.oxygenLevel ?? 20) < 19 && bot.health > 0; t++) { check(bot); if (bot.entity.isInWater) bot.setControlState('jump', bot.entity.position.y % 1 < 0.6 || headWet(bot)); if (headWet(bot) && t > 12) break; await new Promise(r => setTimeout(r, 50)); }
    bot.setControlState('jump', false); return !headWet(bot) || (bot.oxygenLevel ?? 20) >= 17;
}
/** Is there room for the whole body in a straight line from here to there? */
function roomy(bot, from, to) {
    const way = to.minus(from), far = way.norm(); for (let k = 0; k <= far; k += 0.4) { const p = from.plus(way.scaled(far ? k / far : 0)); for (const x of [-0.28, 0.28]) for (const z of [-0.28, 0.28]) for (const y of [0.1, 0.95, 1.7]) if (bot.blockAt(p.offset(x, y, z).floored(), false)?.boundingBox === 'block') return false; }
    return true;
}
/** Swims that way: always straight towards the farthest part of it that is free, without a stop at every block. Its air is short. */
async function swimOut(bot, way) {
    const feet = c => new Vec3(c.x + 0.5, c.y - 1.1, c.z + 0.5); let k = 0, last = bot.entity.position.clone(), since = Date.now();
    try { for (const end = Date.now() + way.length * 900 + 1500; Date.now() < end && headWet(bot) && bot.health > 0;) {
        check(bot); const p = bot.entity.position; while (k < way.length - 1 && p.distanceTo(feet(way[k])) < 0.6) k++;
        let j = k; for (let n = Math.min(way.length - 1, k + 9); n > k; n--) if (roomy(bot, p, feet(way[n]))) { j = n; break; } k = Math.max(k, j - 1);
        const to = feet(way[j]), dx = to.x - p.x, dz = to.z - p.z, dy = to.y - p.y, flat = Math.hypot(dx, dz); if (p.distanceTo(last) > 0.4) { last = p.clone(); since = Date.now(); } else if (Date.now() - since > 1800) return; // caught somewhere: the caller looks again
        if (flat > 0.1) await bot.look(Math.atan2(-dx, -dz), 0, true); bot.setControlState('forward', flat > 0.2); bot.setControlState('jump', dy > 0); bot.setControlState('sneak', dy < -0.6); await new Promise(r => setTimeout(r, 40));
    } } finally { bot.clearControlStates(); }
}
/** Magma does not burn whoever sneaks over it. Now and then it lets go, for a sneaking bot steps down no ledge. */
const soft = new WeakMap();
function softly(bot) {
    const on = bot.entity && bot.health > 0 && !inNether(bot) && bot.blockAt(bot.entity.position.offset(0, -0.2, 0).floored(), false)?.name === 'magma_block', since = soft.get(bot);
    if (on && !since) soft.set(bot, Date.now()); if (!on && !since) return; const want = on && (Date.now() - (since ?? Date.now())) % 5000 < 4000;
    rescue.run(true, () => bot.setControlState('sneak', want)); if (!on) soft.delete(bot);
    if (on && headWet(bot) && !rising.has(bot) && Date.now() - (looked.get(bot) ?? 0) > 2000) { looked.set(bot, Date.now()); bot.pathfinder?.setGoal(null); if (bot.targetDigBlock) bot.stopDigging(); surface(bot).catch(() => {}); } // held down by it: there is air in the bubbles, so no want of air calls for help
}
const rising = new WeakSet(), looked = new WeakMap();
/** Under water with little air left, whatever it is doing: everything stops and it comes up. Digging overhead takes five times as long in water, and 25 times afloat. */
function airWatch(bot) {
    if (bot.entity && bot.health > 0 && !rising.has(bot) && headWet(bot) && (bot.oxygenLevel ?? 20) < 17 && Date.now() - (looked.get(bot) ?? 0) > 2000) { looked.set(bot, Date.now()); const way = wayToAir(bot); if (!way || way.seconds * 1.3 + 3 > (bot.oxygenLevel ?? 20) * 0.75) { /* no way, or one that takes all the air it has */ bot.pathfinder?.setGoal(null); if (bot.targetDigBlock) bot.stopDigging(); surface(bot).catch(() => {}); return; } } // shut in: no time to lose
    if (!bot.entity || !(bot.health > 0) || rising.has(bot) || !headWet(bot) || (bot.oxygenLevel ?? 20) > 11 || !bot.modes?.isPaused?.('self_preservation') && bot.oxygenLevel > 9) return; // it waited for Mindcraft's own reflex down to 4: one drowned three blocks from the air
    bot.pathfinder?.setGoal(null); if (bot.targetDigBlock) bot.stopDigging(); surface(bot).catch(() => {});
}
const rescue = new AsyncLocalStorage();
/** While it comes up for air nothing else moves it: the task it was at goes on trying, and its walking and digging would undo every step. Whatever that task starts meanwhile waits, or fails and is tried again. */
function alone(bot) {
    const path = bot.pathfinder, was = { setControlState: bot.setControlState, dig: bot.dig, equip: bot.equip, look: bot.look, stopDigging: bot.stopDigging, clearControlStates: bot.clearControlStates, placeBlock: bot.placeBlock }, setGoal = path?.setGoal; let over = false; const mine = () => over || rescue.getStore();
    const wait = async () => { while (!over && bot.health > 0) await new Promise(r => setTimeout(r, 100)); };
    for (const k of ['setControlState', 'stopDigging', 'clearControlStates']) bot[k] = (...a) => mine() ? was[k].apply(bot, a) : undefined;
    for (const k of ['equip', 'look']) bot[k] = async (...a) => { if (!mine()) await wait(); return was[k].apply(bot, a); };
    for (const k of ['dig', 'placeBlock']) bot[k] = async (...a) => { if (!mine()) { await wait(); throw new Error('it had to come up for air'); } return was[k].apply(bot, a); };
    if (path) path.setGoal = (...a) => mine() ? setGoal.apply(path, a) : undefined;
    return () => { over = true; for (const k in was) bot[k] = was[k]; if (path) { path.setGoal = setGoal; setGoal.call(path, null); } };
}
export async function surface(bot) {
    if (!headWet(bot)) return; if (rising.has(bot)) { for (let i = 0; i < 480 && rising.has(bot); i++) await new Promise(r => setTimeout(r, 100)); return; }
    // Mindcraft's own reflex against drowning would break this off half way, and swims against the ceiling itself
    const own = !bot.modes?.isPaused?.('self_preservation'); if (own) bot.modes?.pause?.('self_preservation');
    rising.add(bot); const free = alone(bot); try { await rescue.run(true, () => surfaceNow(bot)); } finally { free(); rising.delete(bot); if (own) bot.modes?.unpause?.('self_preservation'); }
}
async function surfaceNow(bot) {
    const from = bot.entity.position.y, had = bot.oxygenLevel, begin = Date.now(), nap = ms => new Promise(r => setTimeout(r, ms)); let told = false, least = Infinity, idle = 0; bot.pathfinder?.setGoal(null); if (bot.targetDigBlock) bot.stopDigging(); await nap(200); // whatever moved it lets go first
    for (let i = 0; i < 14 && (headWet(bot) || (bot.oxygenLevel ?? 20) < 10) && bot.health > 0 && Date.now() - begin < 60000; i++) { if (!headWet(bot)) { await breathe(bot); continue; }
        // magma on the floor drags whoever is above it down, however hard they swim, and burns their feet: it goes first
        const feet = bot.entity.position.floored(), low = [new Vec3(0, 0, 0), ...SIDES].flatMap(d => [0, 1, 2, 3].map(n => feet.plus(d).offset(0, -n, 0))).find(p => bot.blockAt(p)?.name === 'magma_block' && /water|bubble|kelp|seagrass/.test(bot.blockAt(p.offset(0, 1, 0))?.name ?? '')); if (low && !/lava/.test(bot.blockAt(low.offset(0, -1, 0))?.name ?? '')) { bot.setControlState('sneak', true); const b = bot.blockAt(low); await bot.tool.equipForBlock(b).catch(() => {}); await Promise.race([nap(4000), bot.dig(b, true)]).catch(() => {}); bot.setControlState('sneak', false); console.log(`[route] magma under water at ${low}: ${bot.blockAt(low)?.name}, health ${Math.round(bot.health)}`); await nap(400); }
        check(bot); const way = wayToAir(bot), was = bot.entity.position.clone(), top = way && way.seconds > 3 ? upward(bot) : Infinity, far = way && way.seconds > top; if (way && way.seconds > 3 && !i) console.log(`[route] ${way.length} blocks and ${way.seconds.toFixed(0)} s through the water to the air, or ${top.toFixed(0)} s straight up: ${far ? 'up' : 'through the water'}, air ${bot.oxygenLevel}, health ${Math.round(bot.health)}`);
        if (way) { if (way.seconds < least - 0.3) { least = way.seconds; idle = 0; } else idle++; } if (way && !far && i < 6 && idle < 2) { await swimOut(bot, way); if (!headWet(bot) && await breathe(bot)) { if (way.length > 6) console.log(`[route] swam ${way.length} blocks to the nearest air, air ${had} -> ${bot.oxygenLevel}`); break; } if (was.distanceTo(bot.entity.position) > 1.5) continue; }
        if (!way && i < 3) { const up = wayToAir(bot, true); if (up) { await swimOut(bot, up); if (bot.entity.position.y - was.y > 1.5) { console.log(`[route] no air in reach: ${Math.round(bot.entity.position.y - was.y)} blocks up through the water first, air ${bot.oxygenLevel}`); if (!headWet(bot)) await breathe(bot); } if ([1, 2, 3].some(n => bot.blockAt(bot.entity.position.floored().offset(0, -n, 0))?.name === 'magma_block')) continue; } }
        // shut in, or it does not get through: on its feet, for afloat it takes five times as long, through the block overhead and up onto one of its own
        if (!told) { told = true; console.log(`[route] shut in under water at ${bot.entity.position.floored()}, air ${bot.oxygenLevel}${way ? `, no way through the ${way.length} blocks to the air` : ''}: up through the rock`); }
        bot.clearControlStates();
        // first as high as the water goes: that costs nothing, and building through it costs all the air
        if (bot.blockAt(bot.entity.position.floored().offset(0, 2, 0))?.boundingBox !== 'block') { bot.setControlState('jump', true); for (let t = 0, y = -99, slow = 0; t < 160 && slow < 14 && headWet(bot) && bot.blockAt(bot.entity.position.floored().offset(0, 2, 0))?.boundingBox !== 'block'; t++) { await nap(50); slow = bot.entity.position.y > y + 0.03 ? 0 : slow + 1; y = Math.max(y, bot.entity.position.y); } bot.setControlState('jump', false); if (!headWet(bot)) { await breathe(bot); continue; } }
        // under the ice of a frozen river: held up against it, and through. One sank back to look for a floor each time, and drowned two blocks below the air
        const lid = [1, 2, 3].map(n => bot.blockAt(bot.entity.position.floored().offset(0, n, 0))).find(b => b?.boundingBox === 'block');
        if (/ice$/.test(lid?.name ?? '') && headWet(bot)) {
            const begin = Date.now(); bot.setControlState('jump', true); await bot.tool.equipForBlock(lid).catch(() => {}); let error = ''; await Promise.race([nap(/_pickaxe$/.test(bot.heldItem?.name ?? '') ? 9000 : 24000), bot.dig(lid, true)]).catch(e => { error = e.message; });
            for (let t = 0; t < 40 && headWet(bot) && bot.blockAt(lid.position)?.boundingBox !== 'block'; t++) { const dx = lid.position.x + 0.5 - bot.entity.position.x, dz = lid.position.z + 0.5 - bot.entity.position.z, off = Math.hypot(dx, dz) > 0.18; if (off) bot.look(Math.atan2(-dx, -dz), 0, true); bot.setControlState('forward', off); await nap(50); }
            console.log(`[route] ice overhead at ${lid.position}: ${bot.blockAt(lid.position)?.boundingBox !== 'block' ? 'through' : `still there ${error}`} after ${((Date.now() - begin) / 1000).toFixed(1)} s, air ${bot.oxygenLevel}, health ${Math.round(bot.health)}`); bot.setControlState('forward', false); if (!headWet(bot)) { await breathe(bot); bot.setControlState('jump', false); } else bot.setControlState('jump', false); continue;
        }
        let hangs = null; for (let t = 0; t < 30 && !bot.entity.onGround; t++) { // deep water: no floor to wait for, a block of its own under the feet, held by the wall beside it
            const at = bot.entity.position.floored(), low = at.offset(0, -1, 0), firm = p => bot.blockAt(p)?.boundingBox === 'block', side = [...SIDES, new Vec3(0, -1, 0)].find(d => firm(low.plus(d))), own = filler(bot);
            if (!firm(low) && side && own && !hangs && !firm(low.offset(0, -1, 0))) { hangs = low; await bot.equip(own, 'hand').catch(() => {}); await Promise.race([nap(400), bot.placeBlock(bot.blockAt(low.plus(side)), side.scaled(-1))]).catch(() => {}); if (firm(low)) console.log(`[route] a floor of its own under water at ${low}, air ${bot.oxygenLevel}`); else hangs = null; }
            await nap(50);
        }
        const c = bot.entity.position.floored(), over = bot.blockAt(c.offset(0, 2, 0));
        if (over?.boundingBox === 'block') { if (over.hardness < 0 || /lava/.test(bot.blockAt(c.offset(0, 3, 0))?.name ?? '')) break; await bot.tool.equipForBlock(over).catch(() => {}); await bot.dig(over, true).catch(() => {}); }
        const stack = filler(bot); if (stack) await bot.equip(stack, 'hand').catch(() => {}); bot.setControlState('jump', true); for (let t = 0; t < 50 && bot.entity.position.y < c.y + 1.02; t++) { // under its own hole, or it drifts to where the rock is still closed
            const dx = c.x + 0.5 - bot.entity.position.x, dz = c.z + 0.5 - bot.entity.position.z, off = Math.hypot(dx, dz) > 0.18; bot.look(off ? Math.atan2(-dx, -dz) : bot.entity.yaw, -1.5, true); bot.setControlState('forward', off); await nap(40);
        } bot.setControlState('forward', false);
        const under = bot.blockAt(c.offset(0, -1, 0)); if (stack && under?.boundingBox === 'block' && bot.entity.position.y >= c.y + 0.95) await Promise.race([nap(400), bot.placeBlock(under, new Vec3(0, 1, 0))]).catch(() => {});
        bot.setControlState('jump', false); for (let t = 0; t < 12 && !bot.entity.onGround; t++) await nap(40); if (!headWet(bot)) await breathe(bot);
    }
    bot.clearControlStates(); console.log(`[route] up for air from ${Math.round(from)} to ${Math.round(bot.entity.position.y)}, ${headWet(bot) ? 'still under' : 'head out'}, air ${bot.oxygenLevel}`);
}
/** Walks towards a goal in up to `tries` stretches. */
export async function walk(bot, goal, tries = 3) {
    for (let i = 0; i < tries; i++) {
        check(bot); if (alarm.has(bot)) return false;
        if (goal.isEnd(bot.entity.position.floored())) return true;
        const from = bot.entity.position.clone(); await surface(bot); let low = false;
        const air = setInterval(() => { if (bot.entity && headWet(bot) && (bot.oxygenLevel ?? 20) <= 12 && bot.pathfinder.goal) { low = true; bot.pathfinder.setGoal(null); } }, 200);
        const there = await watched(bot, () => skills.goToGoal(bot, goal), 15, () => bot.pathfinder.setGoal(null)).catch(error => { console.log(`[route] walk: ${error.message}`); return false; }).finally(() => clearInterval(air)); if (low) { await surface(bot); continue; }
        check(bot);
        if (there) return true;
        if (bot.entity.position.distanceTo(from) < 3) return false;
    }
    return goal.isEnd(bot.entity.position.floored());
}
/** After an animal or a spider, but never for good: when the guard stops its walk, Mindcraft's attack waits for ever. */
async function fell(bot, prey, kill = true) {
    let over = false, met = 0; const begin = Date.now(), hunt = skills.attackEntity(bot, prey, kill).finally(() => { over = true; });
    const limit = (async () => { let near = 99, at = Date.now(); while (!over) { await new Promise(r => setTimeout(r, 150)); const far = prey.isValid ? prey.position.distanceTo(bot.entity.position) : 0; if (far < near - 0.5) { near = far; at = Date.now(); } if (alarm.has(bot)) met ||= Date.now(); else met = 0; if (over) break; if (met && Date.now() - met > 700 || Date.now() - at > 12000 || Date.now() - begin > 45000) { bot.pvp?.stop?.(); bot.pathfinder.setGoal(null); if (!met) console.log(`[route] gave up on the ${prey.name}, ${far.toFixed(1)} blocks off`); return 'stopped'; } } })();
    hunt.catch(() => {}); const what = await Promise.race([hunt, limit]); check(bot); if (what === 'stopped') await wary(bot); return what;
}
const headings = new WeakMap(), vecOf = p => p && Number.isFinite(p.x) ? p : null;
/** Goes about 45 blocks on, mostly straight ahead, so that new land is seen. */
/** The string for the bow comes from spiders, and they are about at night. From its hole the bot knows what is near: it goes out for a spider when nothing worse is about. */
function spiderAlone(bot) {
    const bag = bagOf(bot); if (bag.bow || (bag.string ?? 0) >= 3 || !['iron_sword', 'diamond_sword'].some(n => bag[n]) || bot.health < 17 || [5, 6, 7, 8].filter(slot => bot.inventory.slots[slot]).length < 3) return false;
    if (process.env.CENSUS && !(Math.floor(Date.now() / 250) % 60)) console.log(`[route] CENSUS ${bot.time.timeOfDay}: ${Object.values(bot.entities).filter(e => e !== bot.entity && /spider|creeper|skeleton|zombie|stray|witch|husk|enderman/.test(e.name ?? '')).map(e => `${e.name} ${Math.round(e.position.distanceTo(bot.entity.position))}/${Math.round(e.position.y - bot.entity.position.y)}${underSky(bot, e.position) ? ' sky' : ''}`).join(', ')}`);
    const me = bot.entity.position, near = (kinds, far) => Object.values(bot.entities).filter(e => kinds.test(e.name ?? '') && e.position.distanceTo(me) < far && (e.position.distanceTo(me) < 7 || underSky(bot, e.position)));
    // "nothing else within 28 blocks" never came true in two nights: only what stands near the bot or near the spider counts
    return near(/^spider$/, 46).some(e => Math.abs(e.position.y - me.y) < 9 && underSky(bot, e.position) && !near(/^creeper$/, 56).some(c => c.position.distanceTo(e.position) < 7)) && !near(/^creeper$/, 11).length && !near(/skeleton|stray|bogged/, 13).length && !near(/witch|pillager|vindicator/, 28).length && near(/zombie|husk|drowned/, 12).length < 2;
}
async function spiderHunt(bot) {
    const had = amount(bagOf(bot), 'string'), from = Math.round(bot.health), prey = () => world.getNearestEntityWhere(bot, e => e.name === 'spider' && underSky(bot, e.position), 50); let kills = 0;
    for (let i = 0; i < 4 && bot.health > 11; i++) { check(bot); const e = prey(); if (!e) break; await fell(bot, e, true).catch(error => console.log(`[route] spider: ${error.message}`)); if (!e.isValid) kills++; await skills.pickupNearbyItems(bot); if (amount(bagOf(bot), 'string') >= 3) break; }
    console.log(`[route] out for spiders: ${kills} gone, string ${had} -> ${amount(bagOf(bot), 'string')}, health ${from} -> ${Math.round(bot.health)}`);
}
/** A bed skips the night in seconds, but only when everybody on the server sleeps: so for a bot that plays alone. It carries the bed along. Not before it has its bow, for the spiders come at night. */
const restless = new WeakMap();
async function sleepNight(bot) {
    const bag = bagOf(bot), time = () => bot.time.timeOfDay; if (!bag.bow && (bag.string ?? 0) < 3 || Date.now() - (restless.get(bot) ?? 0) < 60000) return false;
    if (Object.values(bot.players).some(p => p.username !== bot.username && p.gamemode !== 3)) return false;
    let bed = Object.keys(bag).find(k => /_bed$/.test(k)); const wool = Object.keys(bag).find(k => /_wool$/.test(k) && bag[k] >= 3); if (!bed && !wool) return false;
    const foes = () => Object.values(bot.entities).some(e => /zombie|skeleton|creeper|spider|witch|drowned|husk|stray|enderman|pillager|phantom|slime|bogged/.test(e.name ?? '') && e.position.distanceTo(bot.entity.position) < 14 && Math.abs(e.position.y - bot.entity.position.y) < 7);
    restless.set(bot, Date.now()); if (foes()) return false; const begin = Date.now(), nap = ms => new Promise(r => setTimeout(r, ms));
    try {
        if (!bed) { if (!bag.crafting_table && !world.getNearestBlock(bot, 'crafting_table', 14)) await need(bot, 'crafting_table', 1); await need(bot, 'planks', 3); await skills.craftRecipe(bot, wool.replace('_wool', '_bed'), 1); bed = Object.keys(bagOf(bot)).find(k => /_bed$/.test(k)); if (!bed) { console.log('[route] no bed came of it'); return false; } }
        check(bot); bot.pathfinder.setGoal(null); bot.clearControlStates(); const c = cellOf(bot), open2 = p => /^(cave_)?air$|short_grass|snow$|leaf_litter/.test(name(bot, p)) && !solid(bot, p.offset(0, 1, 0)) && solid(bot, p.offset(0, -1, 0));
        const way = SIDES.find(d => open2(c.plus(d)) && open2(c.plus(d.scaled(2)))); if (!way) return false; const foot = c.plus(way); for (const p of [foot, foot.plus(way)]) if (!/air/.test(name(bot, p))) await bot.dig(bot.blockAt(p), true).catch(() => {});
        while (time() < 12560 && time() > 11000) { check(bot); if (foes()) return false; await nap(500); }
        await bot.equip(bot.inventory.items().find(i => i.name === bed), 'hand'); await bot.look(Math.atan2(-way.x, -way.z), -0.7, true); await nap(150); await Promise.race([nap(2500), bot.placeBlock(bot.blockAt(foot.offset(0, -1, 0)), new Vec3(0, 1, 0))]).catch(() => {}); await nap(300);
        const laid = bot.blockAt(foot); if (!/_bed$/.test(laid?.name ?? '')) { console.log('[route] the bed would not stand here'); return false; }
        let why = ''; await Promise.race([nap(4000), bot.sleep(laid)]).catch(error => { why = error.message; }); for (let t = 0; t < 60 && bot.isSleeping && !foes(); t++) await nap(250); if (bot.isSleeping) await bot.wake().catch(() => {});
        await nap(300); const b = bot.blockAt(foot); if (/_bed$/.test(b?.name ?? '')) { await bot.dig(b, true).catch(() => {}); await nap(500); await skills.pickupNearbyItems(bot).catch(() => {}); }
        console.log(`[route] ${time() > 11000 ? `no sleep: ${why || 'woken'}` : 'slept until morning'} after ${Math.round((Date.now() - begin) / 1000)} s, bed ${bagOf(bot)[bed] ? 'in the bag' : 'left behind'}`); return !isNight(bot);
    } catch (error) { if (error instanceof Stopped || bot.interrupt_code) throw error; console.log('[route] bed:', error.message); return false; }
}
/** At night in the open nobody lasts: into a hole until morning. With `always` in good armour as well, for a creeper does not care. */
async function dusk(bot, always = true) {
    if (isNight(bot) && bot.health > 0 && [5, 6, 7, 8].some(slot => !bot.inventory.slots[slot]) && bot.inventory.items().some(i => /^(iron|diamond)_(helmet|chestplate|leggings|boots)$/.test(i.name))) { await Promise.resolve(bot.armorManager?.equipAll?.()).catch(() => {}); await new Promise(r => setTimeout(r, 300)); check(bot); }
    const late = () => /overworld/.test(bot.game?.dimension ?? '') && isNight(bot) && bot.entity.position.y >= 58 && !solid(bot, cellOf(bot).offset(0, 3, 0)) && !ready(bot) && (always || [5, 6, 7, 8].filter(slot => bot.inventory.slots[slot]).length < 3); // armour, sword and shield: it works on, on its guard
    let sallies = 0; for (let i = 0; i < 4 && late(); i++) {
        if (await sleepNight(bot)) return; check(bot);
        console.log(`[route] night in the open: waiting in a hole until morning (${bot.time.timeOfDay})`); await Promise.resolve(bot.armorManager?.equipAll?.()).catch(() => {}); const out = await takeShelter(bot, spiderAlone); if (out === 'left') { if (sallies++ < 6) i--; await spiderHunt(bot); continue; } if (out) return; check(bot);
        // no ground to dig in: on a shore, on sand or over a cave. Then a hut of its own blocks, on dry land
        if (bot.entity.isInWater) await skills.swimToShore(bot).catch(() => {}); check(bot);
        if (!bot.entity.isInWater && solid(bot, cellOf(bot).offset(0, -1, 0)) && amount(bagOf(bot), 'cobblestone') + (bagOf(bot).cobbled_deepslate ?? 0) + (bagOf(bot).dirt ?? 0) >= 12) {
            let spider = false; console.log('[route] no ground to dig a hole in: a hut until morning'); await heal(bot, 1, () => isNight(bot) && !(spider = spiderAlone(bot)), 660000); if (!isNight(bot)) return;
            if (spider) { if (sallies++ < 6) i--; await spiderHunt(bot); continue; }
        }
        const p = bot.entity.position, turn = SIDES[i]; await walk(bot, new pf.goals.GoalNearXZ(Math.round(p.x + turn.x * 18), Math.round(p.z + turn.z * 18), 4), 1);
    }
}
export async function explore(bot) {
    await wary(bot); await dusk(bot);
    let heading = headings.get(bot) ?? Math.random() * Math.PI * 2;
    for (let i = 0; i < 5; i++) {
        check(bot);
        const p = bot.entity.position, x = Math.round(p.x + Math.cos(heading) * 45), z = Math.round(p.z + Math.sin(heading) * 45);
        await walk(bot, new pf.goals.GoalNearXZ(x, z, 6), 2);
        if (bot.entity.position.distanceTo(p) > 12) { headings.set(bot, heading); return true; }
        heading += Math.PI / 2.5;
    }
    headings.set(bot, heading); return false;
}
export const SIDES = [new Vec3(1, 0, 0), new Vec3(0, 0, 1), new Vec3(-1, 0, 0), new Vec3(0, 0, -1)];
const name = (bot, pos) => bot.blockAt(pos)?.name ?? '';
const POSTS = /_fence|_wall$|cobweb|rail$/;
/** Digs a dry staircase down to a height: every step has solid ground, and no water or lava beside it. */
export async function descend(bot, y) {
    let dir = SIDES[0], stuck = 0;
    for (let i = 0; i < 260 && cellOf(bot).y > y; i++) {
        check(bot); await wary(bot); if (i % 5 === 0) await keepDigging(bot); if (i % 20 === 19) { console.log(`[route] digging down, at ${cellOf(bot)}`); await tidy(bot); }
        const under = cellOf(bot).offset(0, -1, 0); if (POSTS.test(name(bot, under))) { await open(bot, under); await new Promise(done => setTimeout(done, 700)); } // on top of a mine's fence no step fits
        const cell = cellOf(bot), order = [dir, ...SIDES.filter(side => side !== dir)];
        const cells = side => [1, 0, -1].map(dy => cell.plus(side).offset(0, dy, 0));
        const fits = side => solid(bot, cell.plus(side).offset(0, -2, 0)) && !POSTS.test(name(bot, cell.plus(side).offset(0, -2, 0))) && [-2, -3].every(dy => name(bot, cell.plus(side).offset(0, dy, 0)) !== 'pointed_dripstone') /* it breaks off, and the bot goes down with it */ && cells(side).every(p => !wetNear(bot, p) && !(bot.blockAt(p)?.hardness < 0) && !KEEP.test(name(bot, p))) && !/lava|magma|water/.test(name(bot, cell.plus(side).offset(0, -2, 0)));
        const side = order.find(fits);
        if (side) {
            const next = cell.plus(side).offset(0, -1, 0), middle = next.offset(0.5, 0, 0.5);
            for (const p of cells(side)) if (!await open(bot, p)) break;
            for (const end = Date.now() + 2500; Date.now() < end && !(cellOf(bot).equals(next) && bot.entity.onGround);) {
                check(bot); await bot.lookAt(new Vec3(middle.x, bot.entity.position.y + 1.62, middle.z), true); bot.setControlState('forward', true); await new Promise(done => setTimeout(done, 50));
            }
            bot.clearControlStates();
            if (cellOf(bot).equals(next)) { dir = side; stuck = 0; continue; }
        }
        // a cave, water or lava in the way: go some blocks to the side and start again
        if (++stuck > 8) return false;
        if (stuck === 2) { const h = cellOf(bot).y; await downStair(bot, Math.max(y, h - 14), 6, () => alarm.has(bot)).catch(error => { check(bot); console.log('[route] stair:', error.message); }); if (cellOf(bot).y < h - 2) { stuck = 0; continue; } } // over a hall or a drop its own steps find no ground
        const p = bot.entity.position, turn = SIDES[(SIDES.indexOf(dir) + stuck) % 4], far = 6 + stuck * 3;
        await walk(bot, new pf.goals.GoalNear(p.x + turn.x * far, p.y, p.z + turn.z * far, 2), 1); dir = turn;
    }
    return cellOf(bot).y <= y + 6;
}
const AROUND = [...SIDES, new Vec3(0, 1, 0), new Vec3(0, -1, 0)];
/** Blocks of these names, the easiest to get to first: near, open to the air, not high up, no lava beside them. */
function nearest(bot, names, range = 64) {
    const me = bot.entity.position, found = world.getNearestBlocks(bot, names, range, 96).filter(block => block && !(bad.get(bot)?.get(String(block.position)) > Date.now()));
    const cost = block => {
        const around = AROUND.map(side => bot.blockAt(block.position.plus(side))), dy = block.position.y - me.y;
        return block.position.distanceTo(me) + (around.some(b => b && b.boundingBox === 'empty') ? 0 : 7) + Math.max(0, dy - 3) * 4 + (around.some(b => b?.name === 'lava') ? 60 : 0) + (around.some(b => b?.name === 'water') ? 25 : 0) + (underWater(bot, block.position) ? 90 : 0); // under a river or lake: last of all
    };
    return found.map(block => [cost(block), block]).sort((a, b) => a[0] - b[0]).map(([, block]) => block);
}
/** Is there water anywhere above it, up to the height of the sea? */
const underWater = (bot, p) => { for (let y = p.y + 1; y <= Math.min(Math.max(64, p.y + 6), p.y + 24); y++) if (soaked(bot.blockAt(new Vec3(p.x, y, p.z), false))) return true; return false; };
const bad = new WeakMap(); // blocks that could not be reached, left alone for some minutes
const shun = (bot, block) => { if (!bad.has(bot)) bad.set(bot, new Map()); bad.get(bot).set(String(block.position), Date.now() + 300000); };

const KEEP = /crafting_table|furnace|chest|_bed$|portal|spawner|torch/;
/** Digs a block within reach. What hides it is dug first, as a player would. */
async function digThrough(bot, block) {
    const middle = block.position.offset(0.5, 0.5, 0.5);
    for (let i = 0; i < 7; i++) {
        check(bot);
        const eye = bot.entity.position.offset(0, 1.62, 0), way = middle.minus(eye), hit = bot.world.raycast(eye, way.normalize(), 6), first = !hit || hit.position.equals(block.position) ? block : bot.blockAt(hit.position);
        if (first !== block && (KEEP.test(first.name) || first.hardness < 0 || AROUND.some(side => bot.blockAt(first.position.plus(side))?.name === 'lava'))) throw new Error(`behind ${first.name}`);
        const lava = AROUND.some(side => /lava/.test(bot.blockAt(first.position.plus(side))?.name ?? '')), me = bot.entity.position;
        if (lava && first.position.y < me.y && Math.abs(first.position.x + 0.5 - me.x) < 0.85 && Math.abs(first.position.z + 0.5 - me.z) < 0.85) throw new Error('lava below its own feet');
        // nor the lid of its own old shaft, while it stands on it: one fell 28 blocks that way
        if (first.position.y < me.y && Math.abs(first.position.x + 0.5 - me.x) < 0.8 && Math.abs(first.position.z + 0.5 - me.z) < 0.8 && [1, 2, 3, 4].every(n => { const b = bot.blockAt(first.position.offset(0, -n, 0)); return b && b.boundingBox !== 'block' && !/water/.test(b.name); })) throw new Error('a deep drop below its own feet');
        await bot.tool.equipForBlock(first);
        await watched(bot, () => bot.dig(first, true), Math.max(8, bot.digTime(first) / 1000 + 5), () => bot.stopDigging());
        // where lava lies beside it, the hole is closed at once: nothing burns up in it, and nobody falls in later
        if (lava && filler(bot)) { await new Promise(done => setTimeout(done, 100)); await put(bot, first.position, filler(bot).name, 2).catch(() => {}); }
        if (first === block) return;
    }
    throw new Error('hidden too deep');
}
/** Mines blocks of these names until `enough` says so. Looks further away, or deeper, when there are none. */
export async function mine(bot, names, enough, { y = null, searches = 6, batch = 4 } = {}) {
    let failures = 0;
    for (let looked = 0; !enough();) {
        check(bot); await wary(bot); await tidy(bot); await dusk(bot, false);
        const target = nearest(bot, names)[0];
        if (!target) {
            if (looked++ >= searches) return false;
            console.log(`[route] no ${names[0]} near, search ${looked}`); if (/_log$/.test(names[0]) && bot.entity.position.y < 58) { await daylight(bot); if (nearest(bot, names)[0]) continue; }
            if (y !== null && bot.entity.position.y > y + 6) { if (!await descend(bot, y)) await explore(bot); } else await explore(bot);
            continue;
        }
        const p = target.position;
        if (bot.entity.position.offset(0, 1.6, 0).distanceTo(p.offset(0.5, 0.5, 0.5)) > 4.2 && !await walk(bot, new pf.goals.GoalNear(p.x, p.y, p.z, 2), 3)) { if (alarm.has(bot)) continue; shun(bot, target); console.log(`[route] no way to the ${target.name} at ${p}, ${Math.round(p.distanceTo(bot.entity.position))} blocks off`);
            // under a lake or a river: the others under the same water are no better. One tried them in turn for twenty minutes, and was flooded every time
            if (underWater(bot, p)) { let n = 0; for (const b of nearest(bot, names)) if (underWater(bot, b.position)) { shun(bot, b); n++; } console.log(`[route] it lies under water: ${n} more like it left alone`); }
            if (bot.entity.isInWater) { for (const b of nearest(bot, names)) if (b.position.distanceTo(p) < 14) shun(bot, b); console.log(`[route] ${target.name} at ${p} is under water: elsewhere`); await skills.swimToShore(bot).catch(() => {}); check(bot); await daylight(bot); await explore(bot); } if (++failures > 12) return false; continue; }
        check(bot);
        const before = JSON.stringify(bagOf(bot)); let why = 'no drop';
        try {
            // the block itself, then others within arm's reach
            for (let i = 0, block = target; i < batch && block && !enough(); i++) {
                const now = bot.blockAt(block.position); if (!now || now.name !== block.name) break;
                await bot.tool.equipForBlock(now); if (!now.canHarvest(bot.heldItem?.type)) { why = 'wrong tool'; break; }
                await digThrough(bot, now); check(bot);
                block = nearest(bot, names, 5).find(b => b.position.distanceTo(bot.entity.position.offset(0, 1.6, 0)) < 4 && b.position.y >= Math.floor(bot.entity.position.y));
            }
        } catch (error) { check(bot); why = error.message; }
        await watched(bot, () => skills.pickupNearbyItems(bot), 6, () => bot.pathfinder.setGoal(null)).catch(() => {}); check(bot);
        if (before === JSON.stringify(bagOf(bot))) { console.log(`[route] ${target.name} at ${p}: ${why}`); shun(bot, target); if (++failures > 12) return false; } else failures = 0;
    }
    return true;
}
/** What this road needs. With a full bag everything else goes: nothing can be picked up any more, not even the coal to cook with. */
const USEFUL = /(_pickaxe|_sword|_axe|_helmet|_chestplate|_leggings|_boots|_log|_planks|_stem|_bed)$|^(shield|bow|arrow|(water_|lava_)?bucket|flint|flint_and_steel|obsidian|blaze_rod|blaze_powder|ender_pearl|ender_eye|diamond|iron_ingot|gold_ingot|raw_iron|raw_gold|coal|charcoal|stick|string|feather|crafting_table|furnace|carved_pumpkin|shears|cobblestone|cobbled_deepslate|netherrack|nether_bricks|blackstone|basalt|dirt)$/;
/** Throws away worthless things when the bag is nearly full. */
const sifting = new WeakSet();
/** One gravel in ten gives a flint. The rest is gravel again: put down beside it and dug once more, instead of thrown away and looked for anew. */
async function sift(bot, have, num) {
    sifting.add(bot); try {
        for (let round = 0; round < 40 && have() < num; round++) {
            const gravel = () => bagOf(bot).gravel ?? 0; if (!gravel()) await mine(bot, ['gravel'], () => have() >= num || gravel() >= 6, { batch: 1 });
            let misses = 0; for (let i = 0; i < 400 && gravel() && have() < num && misses < 4; i++) {
                check(bot); await wary(bot); const c = cellOf(bot), at = SIDES.map(d => c.plus(d)).find(p => /^(cave_)?air$|snow$|short_grass/.test(name(bot, p)) && solid(bot, p.offset(0, -1, 0)));
                if (!at) { const p = SIDES.map(d => c.plus(d)).find(p => solid(bot, p) && solid(bot, p.offset(0, -1, 0)) && !wetNear(bot, p)); if (!p || !await open(bot, p)) misses++; continue; }
                const was = gravel() + have(); if (!await put(bot, at, 'gravel')) { misses++; continue; } await open(bot, at);
                for (let t = 0; t < 30 && gravel() + have() < was; t++) await new Promise(r => setTimeout(r, 50)); misses = gravel() + have() < was ? misses + 1 : 0;
            }
            if (gravel() && have() < num) { const p = bot.entity.position; await walk(bot, new pf.goals.GoalNearXZ(p.x + 6, p.z + 6, 2), 1); } // no room here
        }
    } finally { sifting.delete(bot); }
}
/** So many slots free, whatever it takes short of gear: an ender eye does not fit into a bag full of stone. Stone goes first, then odds and ends, then the smallest stacks of food. */
async function roomFor(bot, slots, away) {
    const gone = [], stone = /^(cobblestone|cobbled_deepslate|netherrack|dirt|gravel|blackstone|basalt|tuff|granite|diorite|andesite|soul_s(and|oil)|nether_bricks|deepslate|stone)$/, odds = /_(planks|log|stem|wool)$|^(stick|coal|charcoal|feather|raw_(iron|gold|copper)|crafting_table|furnace|flint|leather|copper_ingot|(rotten_flesh|spider_eye|bone))$/, kinds = i => stone.test(i.name) ? 0 : odds.test(i.name) ? 1 : bot.registry.foodsByName[i.name] ? 2 : 9;
    for (let n = 0; n < 14 && bot.inventory.emptySlotCount() < slots; n++) {
        check(bot); const items = bot.inventory.items(), rocks = items.filter(i => kinds(i) === 0), food = items.filter(i => kinds(i) === 2); // two stacks of stone and three of food stay
        const pick = (rocks.length > 2 ? rocks : items.filter(i => kinds(i) === 1).length ? items.filter(i => kinds(i) === 1) : food.length > 3 ? food : []).sort((a, b) => a.count - b.count)[0]; if (!pick) break;
        if (away) { const p = bot.entity.position; await bot.lookAt(p.offset((p.x - away.x || 1) * 5, 2.5, (p.z - away.z || 1) * 5), true).catch(() => {}); }
        await bot.tossStack(pick).catch(() => {}); gone.push(`${pick.count} ${pick.name}`); await new Promise(r => setTimeout(r, 200));
    }
    if (gone.length) console.log(`[route] room for its things: ${gone.join(', ')} thrown away, ${bot.inventory.emptySlotCount()} slots free`);
}
export async function tidy(bot) {
    const items = bot.inventory.items(), bag = {}, out = {}; for (const i of items) bag[i.name] = (bag[i.name] ?? 0) + i.count;
    const stacks = name => { const left = (bag[name] ?? 0) - (out[name] ?? 0), size = bot.registry.itemsByName[name]?.stackSize ?? 64; return Math.ceil((bag[name] ?? 0) / size) - Math.ceil(left / size); }, free = () => bot.inventory.emptySlotCount() + Object.keys(out).reduce((n, name) => n + stacks(name), 0);
    if (free() <= 4) {
        for (const name of Object.keys(bag)) if (JUNK.test(name) && !(name === 'gravel' && sifting.has(bot))) out[name] = bag[name];
        // still nearly full: spare tables and furnaces, tools that a better one replaced, what is good for nothing on this road
        if (free() <= 4) {
            const spare = { crafting_table: 1, furnace: 1, bow: 1, golden_boots: 1, flint_and_steel: 1, shears: 1, warped_planks: 0, crimson_planks: 0, raw_gold: 0, spider_eye: 0, bone: 0, leather: 0, redstone: 0, lapis_lazuli: 0, raw_copper: 0, amethyst_shard: 0, rail: 0, pointed_dripstone: 0, dripstone_block: 0 };
            for (const name of Object.keys(bag)) if (/_wool$|_carpet$|_dye$/.test(name)) spare[name] = /_wool$/.test(name) && !Object.keys(bag).some(k => /_bed$/.test(k)) ? 3 : 0;
            for (const kind of ['pickaxe', 'sword', 'axe', 'shovel']) { const best = ['diamond', 'iron', 'stone', 'wooden'].filter(t => bag[`${t}_${kind}`]); for (const t of best.slice(kind === 'pickaxe' ? 2 : 1)) spare[`${t}_${kind}`] = 0; }
            for (const [name, keep] of Object.entries(spare)) if ((bag[name] ?? 0) > keep) out[name] = bag[name] - keep;
        }
        if (free() <= 4) for (const name of Object.keys(bag)) if (!USEFUL.test(name) && !(name === 'gravel' && sifting.has(bot)) && !RAW.includes(name) && !bot.registry.foodsByName[name]) out[name] = bag[name];
        // stone for forts and bridges: 320 are plenty, the plainest go first. After a trip through the Nether they filled the bag, and no ore fitted in any more
        if (free() <= 4) { const plain = ['soul_soil', 'soul_sand', 'warped_wart_block', 'nether_wart_block', 'basalt', 'dirt', 'nether_bricks', 'blackstone', 'netherrack', 'cobbled_deepslate', 'cobblestone'], left = name => (bag[name] ?? 0) - (out[name] ?? 0); let over = plain.reduce((n, name) => n + left(name), 0) - 320; for (const name of plain) { const n = Math.min(over, left(name)); if (n > 0) { out[name] = (out[name] ?? 0) + n; over -= n; } } }
    }
    for (const name of ['dirt', 'cobblestone', 'cobbled_deepslate', 'netherrack']) { const keep = name === 'dirt' ? 64 : 256; if ((bag[name] ?? 0) > keep) out[name] = bag[name] - keep; } // forts and bridges in the Nether are made of these
    if (!Object.keys(out).length) { if (!bot.inventory.emptySlotCount()) await roomFor(bot, 3); return; } const before = bot.inventory.emptySlotCount(); await throwOut(bot, out);
    if (before <= 4) console.log(`[route] bag nearly full, thrown away: ${Object.entries(out).map(([name, n]) => `${n} ${name}`).join(', ')}; ${bot.inventory.emptySlotCount()} slots free`);
    if (bot.inventory.emptySlotCount() < 2) await roomFor(bot, 4);
}

async function planks(bot, num) {
    for (let i = 0; i < 12 && amount(bagOf(bot), 'planks') < num; i++) {
        check(bot);
        const bag = bagOf(bot), wood = name => name.replace(/_(log|stem)$/, '_planks');
        const best = Object.keys(bag).filter(isWood).sort((a, b) => ((bag[wood(b)] ?? 0) + bag[b] * 4) - ((bag[wood(a)] ?? 0) + bag[a] * 4))[0];
        if (!best) { await need(bot, 'logs', Math.min(6, Math.ceil((num - amount(bag, 'planks')) / 4) + 1)); continue; }
        if (!await skills.craftRecipe(bot, wood(best), Math.min(bag[best], Math.ceil((num - (bag[wood(best)] ?? 0)) / 4)))) await new Promise(done => setTimeout(done, 500));
    }
}
/** The one in hand wore out on the way: a new one of stone, for by hand every block takes ten times as long. */
const making = new WeakSet();
/** After a hang: a craft that never came back must not keep the next pickaxe from being made. */
export const unmake = bot => making.delete(bot);
const forged = new WeakMap();
export async function keepDigging(bot) {
    // the sword wore out far from home: one of stone does until then
    if (inNether(bot) && !making.has(bot) && !alarm.has(bot) && !bot.inventory.items().some(i => /_sword$/.test(i.name)) && Date.now() - (forged.get(bot) ?? 0) > 60000) {
        const bag = bagOf(bot); forged.set(bot, Date.now()); if (amount(bag, 'wooden_pickaxe') && ['cobblestone', 'blackstone', 'cobbled_deepslate'].some(name => bag[name] >= 2)) { making.add(bot); try { await need(bot, 'stick', 1); if (!world.getNearestBlock(bot, 'crafting_table', 4)) await need(bot, 'crafting_table', 1); await skills.craftRecipe(bot, 'stone_sword', 1); } catch (error) { check(bot); if (error instanceof Stopped) throw error; console.log('[route]', error.message); } finally { making.delete(bot); } console.log(`[route] no sword left: ${amount(bagOf(bot), 'stone_sword') ? 'a new one of stone' : 'none could be made'}`); }
    }
    if (making.has(bot) || amount(bagOf(bot), 'wooden_pickaxe')) return; making.add(bot); try { await newPickaxe(bot); } finally { making.delete(bot); }
}
/** Three diamonds and some wood in the bag are a new pickaxe on the spot: one went home for want of one with five diamonds on it, and was slain on the way. */
export async function diamondPick(bot) {
    const bag = bagOf(bot), wood = Object.entries(bag).reduce((n, [k, v]) => n + (/_planks$/.test(k) ? v : /_(log|stem)$/.test(k) ? v * 4 : 0), 0) + (bag.stick ?? 0) / 2, table = !!bag.crafting_table || !!world.getNearestBlock(bot, 'crafting_table', 4); if ((bag.diamond ?? 0) < 3 || bag.diamond_pickaxe || wood < (table ? 1 : 6)) return false;
    try { if (!table) await need(bot, 'crafting_table', 1); await need(bot, 'stick', 2); await skills.craftRecipe(bot, 'diamond_pickaxe', 1); } catch (error) { check(bot); if (error instanceof Stopped || /cancelled/i.test(error.message)) throw error; console.log('[route]', error.message); }
    const made = !!bagOf(bot).diamond_pickaxe; console.log(`[route] a new diamond pickaxe from what it carries: ${made ? 'made' : 'not made'}`); return made;
}
async function newPickaxe(bot) {
    if (await diamondPick(bot)) return; const bag = bagOf(bot);
    const stone = ['blackstone', 'cobbled_deepslate'].find(name => bag[name] >= 3);
    if ((bag.cobblestone ?? 0) < 3 && stone) { // these make a stone pickaxe as well
        console.log(`[route] no pickaxe left: one of ${stone}`); try { await need(bot, 'stick', 2); await skills.craftRecipe(bot, 'stone_pickaxe', 1); } catch (error) { check(bot); if (error instanceof Stopped || /cancelled/i.test(error.message)) throw error; console.log('[route]', error.message); }
        if (amount(bagOf(bot), 'wooden_pickaxe')) return;
    }
    if ((bag.cobblestone ?? 0) < 3) { // no stone, as so often in the Nether: one of wood, the stems of its forests do too
        const wood = Object.keys(bag).find(name => /^(?!stripped_).*_(log|stem)$/.test(name) && bag[name] >= 2); if (!wood && amount(bag, 'planks') < 5) return;
        console.log('[route] no pickaxe and no stone left: one of wood'); try { if (amount(bag, 'planks') < 5) await skills.craftRecipe(bot, wood.replace(/_(log|stem)$/, '_planks'), 2); await need(bot, 'wooden_pickaxe', 1); } catch (error) { check(bot); if (error instanceof Stopped || /cancelled/i.test(error.message)) throw error; console.log('[route]', error.message); }
        return;
    }
    console.log('[route] no pickaxe left: making one'); await need(bot, 'stone_pickaxe', 1).catch(error => { if (error instanceof Stopped) throw error; console.log('[route]', error.message); });
}
async function pickaxe(bot, weakest) {
    if (!amount(bagOf(bot), weakest)) await need(bot, weakest, 1);
}
async function food(bot, num) {
    const raw = () => sum(bagOf(bot), name => RAW.includes(name)), ready = () => amount(bagOf(bot), 'food');
    for (let i = 0, looked = 0; i < 40 && ready() + raw() < num; i++) {
        check(bot);
        await wary(bot); await tidy(bot); if (bot.entity.position.y < 58) { if (bot.entity.isInWater) await skills.swimToShore(bot).catch(() => {}); await daylight(bot); } await dusk(bot);
        const animal = world.getNearestEntityWhere(bot, entity => ANIMALS[entity.name] && !(entity.metadata?.[16] === true), 48);
        if (!animal) { if (looked++ >= 6) break; if (bot.entity.position.y < 58) await daylight(bot); await explore(bot); continue; }
        const p = animal.position, before = raw();
        if (bot.entity.position.distanceTo(p) > 14) await walk(bot, new pf.goals.GoalNear(p.x, p.y, p.z, 6), 2);
        check(bot);
        if (animal.isValid) await fell(bot, animal, true).catch(error => console.log(`[route] hunt: ${error.message}`));
        await skills.pickupNearbyItems(bot);
        if (raw() === before && looked++ >= 8) break;
    }
    for (const name of RAW) {
        const n = bagOf(bot)[name] ?? 0;
        if (n && ready() < num) { await fire(bot, n); await smelt(bot, name, n); check(bot); }
    }
}
/** Smelts in portions: smeltItem takes the first fuel in the bag and gives up when that one stack is too small for all of it. */
async function onLand(bot) {
    for (let i = 0; i < 3 && bot.entity.isInWater; i++) { check(bot); if (i === 0) console.log(`[route] out of the water first, at ${bot.entity.position.floored()}`); await surface(bot); await skills.swimToShore(bot).catch(() => {}); }
}
async function smelt(bot, item, num) {
    let away = false;
    for (let left = num, i = 0; left > 0 && i < 12; i++) {
        check(bot); await wary(bot); const items = bot.inventory.items(), fuel = items.find(x => ['coal', 'charcoal'].includes(x.name)) ?? items.find(x => (x.name.includes('log') || x.name.includes('planks')) && !/^(warped|crimson)_/.test(x.name)), each = { coal: 8, charcoal: 8 }[fuel?.name] ?? 1.5;
        await onLand(bot); if (!world.getNearestBlock(bot, 'furnace', 14)) await makeRoom(bot); const had = bagOf(bot)[item] ?? 0, n = Math.min(left, had, fuel ? Math.max(1, Math.floor(fuel.count * each)) : left); if (!n) return left < num;
        // to Mindcraft a blaze rod is fuel like coal: while it smelts it does not get to see them
        const all = bot.inventory.items; bot.inventory.items = function () { return all.call(this).filter(x => x.name !== 'blaze_rod' && !/^(warped|crimson)_/.test(x.name)); }; try { await skills.smeltItem(bot, item, n); } finally { delete bot.inventory.items; if (bot.inventory.items !== all) bot.inventory.items = all; }
        const done = had - (bagOf(bot)[item] ?? 0); if (done <= 0 && i === 0) { console.log('[route] no luck at the furnace: a new one'); await need(bot, 'furnace', 1); await placeNew(bot, 'furnace'); continue; } if (done <= 0 && !away && bot.entity.position.y < 58 && /overworld/.test(bot.game?.dimension ?? '')) { away = true; console.log(`[route] no smelting down here at ${bot.entity.position.floored()}: up to daylight for it`); await daylight(bot); i = -1; continue; } if (done <= 0) { console.log(`[route] ${n} ${item} would not smelt, fuel ${fuel?.count ?? 0} ${fuel?.name}`); return false; } left -= done;
    }
    return true;
}
/** A furnace near or carried, and fuel for `num` items. */
async function fire(bot, num) {
    await tidy(bot);
    if (!world.getNearestBlock(bot, 'furnace', 14)) await need(bot, 'furnace', 1);
    const fuel = () => { const bag = bagOf(bot), log = Math.max(0, ...Object.entries(bag).filter(([name]) => (isLog(name) || isPlanks(name)) && !/^(warped|crimson)_/.test(name)).map(([, n]) => n)); return Math.max((bag.coal ?? 0) * 8, (bag.charcoal ?? 0) * 8, log * 1.5); };
    if (fuel() >= num) return;
    // coal near by, but not for long: some lies under water or behind lava, and wood burns too
    const end = Date.now() + 75000; if (!bot.entity.isInWater && nearest(bot, ORES.coal.blocks, 32).length) { await pickaxe(bot, 'wooden_pickaxe'); await mine(bot, ORES.coal.blocks, () => (bagOf(bot).coal ?? 0) * 8 >= num || Date.now() > end, { searches: 1 }); }
    if (fuel() < num) console.log(`[route] no coal for ${num} to smelt: wood instead`); if (fuel() < num) await need(bot, 'logs', Math.ceil(num / 1.5) + 1 + sum(bagOf(bot), name => isWood(name) && !isLog(name)));
}

/** Hunts these animals or monsters until there is enough of what they drop. */
/** Nothing but air and leaves over that place. */
const underSky = (bot, p) => { const c = p.floored(); for (let k = 1; k < 70; k++) { const b = bot.blockAt(c.offset(0, k, 0), false); if (b?.boundingBox === 'block' && !/leaves/.test(b.name)) return false; } return true; };
/** `open`: only prey under the open sky. Spiders do not attack by day, but the caves they live in are full of skeletons: one bot lost fourteen eyes there. */
/** The webs in old mines are string: one each, cut with a sword. Within sight of the loaded land there is nearly always a mine. */
const noWeb = new WeakMap();
async function webs(bot, enough) {
    if (!Object.keys(bagOf(bot)).some(k => /_sword$/.test(k)) || !Object.keys(bagOf(bot)).some(k => /(iron|diamond)_pickaxe$/.test(k)) || inNether(bot)) return; const shun = noWeb.get(bot) ?? new Set(); noWeb.set(bot, shun);
    const id = bot.registry.blocksByName.cobweb.id, cage = bot.registry.blocksByName.spawner.id, cages = bot.findBlocks({ matching: cage, maxDistance: 150, count: 40 }), key = p => `${p.x >> 3},${p.y >> 3},${p.z >> 3}`;
    const seek = far => bot.findBlocks({ matching: id, maxDistance: far, count: 400 }).filter(p => !shun.has(key(p)) && !cages.some(c => c.distanceTo(p) < 14)) /* cave spiders live there, and they are poisonous */, flooded = p => { let n = 0; for (let x = -3; x <= 3; x++) for (let y = -1; y <= 2; y++) for (let z = -3; z <= 3; z++) if (soaked(bot.blockAt(p.offset(x, y, z), false))) n++; return n > 1; }, deep = () => bot.entity.isInWater, me = () => bot.entity.position, cost = p => Math.hypot(p.x - me().x, p.z - me().z) + Math.abs(p.y - me().y) * 1.5;
    for (let i = 0; i < 12 && !enough(); i++) {
        check(bot); const all = seek(150), near = all.sort((a, b) => cost(a) - cost(b)).slice(0, 60).find(p => { if (!flooded(p)) return true; shun.add(key(p)); return false; }); if (!i) console.log(`[route] cobwebs in the land about: ${all.length}, the nearest ${near ? `${near}, ${Math.round(near.distanceTo(me()))} blocks off` : '-'}`); if (!near) return;
        const from = me().clone(), flat = () => Math.hypot(near.x - me().x, near.z - me().z), begin = Date.now();
        if (flat() > 24) { if (me().y > 55) await walk(bot, new pf.goals.GoalNearXZ(near.x, near.z, 10), 3); else await tunnel(bot, new Vec3(near.x, Math.round(me().y), near.z), 12, () => Date.now() - begin > 180000 || deep() ? 'enough' : null, 220); check(bot); }
        if (flat() < 40 && me().y - near.y > 5) { await downStair(bot, near.y, 14, () => Date.now() - begin > 240000).catch(error => { check(bot); console.log('[route]', error.message); }); check(bot); }
        if (flat() < 60) await tunnel(bot, near, 2, () => { const w = bot.blockAt(near); return w && w.name !== 'cobweb' || near.distanceTo(me()) < 3.6 ? 'there' : Date.now() - begin > 300000 || deep() ? 'enough' : null; }, 160); check(bot);
        if (deep()) { console.log(`[route] water on the way to the cobwebs at ${near}: no string is worth drowning for`); for (const p of all) if (p.distanceTo(me()) < 48 || p.distanceTo(near) < 24) shun.add(key(p)); await surface(bot); await skills.swimToShore(bot).catch(() => {}); check(bot); continue; }
        for (let k = 0; k < 6 && !enough(); k++) { const p = bot.findBlocks({ matching: id, maxDistance: 4, count: 6 }).sort((a, b) => a.distanceTo(me()) - b.distanceTo(me()))[0]; if (!p) break; const had = bagOf(bot).string ?? 0, blade = bot.inventory.items().find(x => /_sword$/.test(x.name)); await bot.equip(blade, 'hand'); await bot.lookAt(p.offset(0.5, 0.5, 0.5), true); await Promise.race([bot.dig(bot.blockAt(p), true), new Promise(r => setTimeout(r, 4000))]).catch(() => {}); await new Promise(r => setTimeout(r, 400)); await skills.pickupNearbyItems(bot).catch(() => {}); check(bot); if ((bagOf(bot).string ?? 0) > had) console.log(`[route] a cobweb cut: ${bagOf(bot).string} string`); else if (bot.blockAt(p)?.name === 'cobweb') break; }
        if (bot.blockAt(near)?.name === 'cobweb') { shun.add(key(near)); console.log(`[route] could not get at the cobweb at ${near}, went ${Math.round(from.distanceTo(me()))} blocks`); }
    }
}
async function hunt(bot, kinds, enough, open = false) {
    // chickens and sheep live on the grass: one looked for them for fifty minutes in a tunnel at -51
    for (let i = 0, looked = 0; i < 60 && !enough(); i++) {
        if (/overworld/.test(bot.game?.dimension ?? '') && bot.entity.position.y < 58 && !underSky(bot, bot.entity.position) && !world.getNearestEntityWhere(bot, e => kinds.includes(e.name), 12)) await daylight(bot);
        check(bot); const prey = world.getNearestEntityWhere(bot, e => kinds.includes(e.name) && !(e.metadata?.[16] === true) && (!open || underSky(bot, e.position)), 64);
        if (!prey) { if (looked++ >= (open ? 24 : 14)) break;
            if (open) { // round about home: one looked for spiders in a straight line and ended a thousand blocks away, on a shore at night
                const o = vecOf(knownPlaces(bot).overworld) ?? bot.spawnPoint, me = bot.entity.position; if (o && Math.hypot(o.x - me.x, o.z - me.z) > 220) headings.set(bot, Math.atan2(o.z - me.z, o.x - me.x) + (Math.random() - 0.5));
            } await explore(bot); continue; }
        const p = prey.position; if (bot.entity.position.distanceTo(p) > 14) await walk(bot, new pf.goals.GoalNear(p.x, p.y, p.z, 5), 2);
        check(bot); if (prey.isValid) await fell(bot, prey, true).catch(error => console.log(`[route] hunt: ${error.message}`)); await skills.pickupNearbyItems(bot);
    }
}
const giveUp = item => { throw new CannotGet(`could not get enough ${item}`); };
/** Gets `num` of an item, with all it needs. Throws CannotGet, or Stopped when the action was ended. */
export async function need(bot, item, num = 1, depth = 0) {
    const have = () => { const bag = bagOf(bot); return amount(bag, item) + (item === 'cobblestone' && num > 64 ? bag.cobbled_deepslate ?? 0 : 0); }; // for forts and bridges either will do
    if (have() >= num) return;
    if (depth > 8) giveUp(item);
    if (/^(wooden|stone)_pickaxe$/.test(item) && num === 1 && !making.has(bot)) { const bag = bagOf(bot); if ((bag.cobblestone ?? 0) < 3 && ['blackstone', 'cobbled_deepslate'].some(name => bag[name] >= 3)) { await keepDigging(bot); if (have() >= num) return; } }
    // a wooden pickaxe is asked for, but there is stone and there are sticks: one of stone at once. Shut in below ground without a tool one called for logs for half an hour, with 53 cobblestone in its bag
    if (item === 'wooden_pickaxe' && num === 1) { const bag = bagOf(bot), planks = amount(bag, 'planks'); if ((bag.cobblestone ?? 0) >= 3 && ((bag.stick ?? 0) >= 2 || planks >= 2) && (bag.crafting_table || world.getNearestBlock(bot, 'crafting_table', 14) || planks >= 6)) { if ((bag.stick ?? 0) < 2) await need(bot, 'stick', 2, depth + 1); await skills.craftRecipe(bot, 'stone_pickaxe', 1).catch(error => { check(bot); console.log('[route]', error.message); }); if (have() >= num) { console.log('[route] a stone pickaxe instead of a wooden one'); return; } } }
    check(bot); console.log(`[route] get ${num} ${item} (have ${have()})`);
    if (item === 'planks') await planks(bot, num);
    else if (item === 'logs') await mine(bot, Object.keys(bot.registry.blocksByName).filter(isLog), () => have() >= num, { batch: 3 });
    else if (item === 'cobblestone') { await pickaxe(bot, 'wooden_pickaxe'); await mine(bot, ['stone', 'cobblestone'], () => have() >= num, { batch: 8 }); }
    else if (item === 'dirt' || item === 'sand') await mine(bot, item === 'dirt' ? ['dirt', 'grass_block'] : ['sand'], () => have() >= num);
    else if (item === 'flint') await sift(bot, have, num);
    else if (item === 'food') await food(bot, num);
    else if (item === 'feather') await hunt(bot, ['chicken'], () => have() >= num);
    else if (item === 'string') { await webs(bot, () => have() >= num).catch(error => { check(bot); if (error instanceof Stopped) throw error; console.log('[route] cobwebs:', error.message); }); await hunt(bot, ['spider'], () => have() >= num, true); }
    else if (item === 'obsidian') await obsidian(bot, num);
    else if (item === 'water_bucket') await water(bot);
    else if (item === 'carved_pumpkin') await carvedPumpkin(bot);
    else if (item === 'blaze_rod') await blazeRods(bot, num);
    else if (item === 'ender_pearl') await enderPearls(bot, num);
    else if (ORES[item]) {
        const ore = ORES[item]; await pickaxe(bot, ore.pickaxe); if (item !== 'coal') await need(bot, 'cobblestone', 8, depth + 1);
        for (let i = 0; i < 4 && have() < num; i++) { await pickaxe(bot, ore.pickaxe); if (!await mine(bot, ore.blocks, () => have() >= num || !amount(bagOf(bot), ore.pickaxe), { y: ore.y, batch: 2 })) break; }
    } else if (item === 'iron_ingot' || item === 'gold_ingot') {
        const raw = item === 'iron_ingot' ? 'raw_iron' : 'raw_gold';
        for (let i = 0; i < 4 && have() < num; i++) {
            const missing = num - have(); await need(bot, raw, missing, depth + 1); await fire(bot, missing); await pickaxe(bot, 'wooden_pickaxe'); check(bot);
            await smelt(bot, raw, Math.min(missing, bagOf(bot)[raw] ?? 0));
        }
    } else if (RECIPES[item]) {
        const { of, makes = 1, table } = RECIPES[item];
        for (let i = 0; i < 4 && have() < num; i++) {
            const times = Math.ceil((num - have()) / makes);
            // what is used up by the others is made up for: ask until all of it is there at the same time
            const parts = Object.entries(of).sort(([a], [b]) => (a === 'planks') - (b === 'planks'));
            for (let pass = 0; pass < 4; pass++) {
                if (table && !world.getNearestBlock(bot, 'crafting_table', 14)) await need(bot, 'crafting_table', 1, depth + 1);
                for (const [part, n] of parts) await need(bot, part, n * times, depth + 1);
                const bag = bagOf(bot);
                if (parts.every(([part, n]) => amount(bag, part) >= n * times) && (!table || bag.crafting_table || world.getNearestBlock(bot, 'crafting_table', 14))) break;
            }
            check(bot); await onLand(bot); if (table && !world.getNearestBlock(bot, 'crafting_table', 14)) await makeRoom(bot); await wary(bot); const before = have(); await skills.craftRecipe(bot, item, times); check(bot);
            if (table && have() <= before && parts.every(([part, n]) => amount(bagOf(bot), part) >= n * times)) { console.log(`[route] no luck at the crafting table for ${item}: a new one`); await need(bot, 'crafting_table', 1, depth + 1); await placeNew(bot, 'crafting_table'); }
        }
    } else giveUp(item);
    check(bot);
    if (have() < num) giveUp(item);
}
const pumpkins = (bot, far, count = 1) => bot.findBlocks({ matching: ['pumpkin', 'carved_pumpkin'].map(n => bot.registry.blocksByName[n].id), maxDistance: far, count });
/** Remembers the first pumpkin that comes in sight, for later. */
function seePumpkins(bot) {
    if (!/overworld/.test(bot.game?.dimension ?? '') || !(bot.health > 0) || knownPlaces(bot).pumpkin || (knownPlaces(bot).noPumpkin ?? 0) > 2) return;
    const [p] = pumpkins(bot, 96); if (p) { remember(bot, { pumpkin: { x: p.x, y: p.y, z: p.z } }); console.log(`[route] pumpkins at ${p}`); }
}
/** Goes to the pumpkin it has seen, carves it with shears and takes it along. */
async function carvedPumpkin(bot) {
    const k = knownPlaces(bot).pumpkin; if (!k) giveUp('carved_pumpkin'); let got = false;
    try {
        await need(bot, 'shears', 1); await walk(bot, new pf.goals.GoalNear(k.x, k.y, k.z, 5), 4); check(bot);
        for (const p of pumpkins(bot, 48, 6)) {
            await walk(bot, new pf.goals.GoalNear(p.x, p.y, p.z, 2), 2); check(bot); const shears = bot.inventory.items().find(i => i.name === 'shears'); if (!shears || bot.entity.position.distanceTo(p) > 4.5) continue;
            if (bot.blockAt(p)?.name === 'pumpkin') {
                await bot.equip(shears, 'hand'); const eyes = bot.entity.position.offset(0, 1.6, 0), sides = SIDES.filter(d => !solid(bot, p.plus(d))).sort((a, b) => p.plus(a).offset(0.5, 0.5, 0.5).distanceTo(eyes) - p.plus(b).offset(0.5, 0.5, 0.5).distanceTo(eyes)); // it is carved from the side
                for (const d of sides) { await bot.activateBlock(bot.blockAt(p), d, new Vec3(0.5 + d.x * 0.5, 0.5, 0.5 + d.z * 0.5)).catch(() => {}); await new Promise(done => setTimeout(done, 400)); check(bot); if (bot.blockAt(p)?.name === 'carved_pumpkin') break; }
            }
            if (bot.blockAt(p)?.name !== 'carved_pumpkin') { console.log(`[route] the pumpkin at ${p} was not carved: ${bot.blockAt(p)?.name}`); continue; }
            await open(bot, p); for (let i = 0; i < 6 && !amount(bagOf(bot), 'carved_pumpkin'); i++) { await walk(bot, new pf.goals.GoalNear(p.x, p.y, p.z, i % 2), 1); await new Promise(done => setTimeout(done, 400)); check(bot); }
            if (got = amount(bagOf(bot), 'carved_pumpkin') > 0) break;
        }
    } finally { if (!got && !bot.interrupt_code && bot.health > 0) { const n = (knownPlaces(bot).noPumpkin ?? 0) + 1; remember(bot, { noPumpkin: n, ...(n > 1 ? { pumpkin: null } : {}) }); } }
}
const NETHER_THINGS = ['cobblestone', 'blaze_rod', 'blaze_powder', 'ender_pearl', 'ender_eye'];
/** Says what is going on when the bot has stood still for 40 seconds with a job to do, and shakes it loose. */
function stillness(bot, item) {
    let last = '', since = Date.now(), times = 0;
    const timer = setInterval(() => {
        if (!bot.entity) return; const p = bot.entity.position, now = `${Math.round(p.x)},${Math.round(p.y)},${Math.round(p.z)},${JSON.stringify(bagOf(bot)).length}`;
        if (now !== last) { last = now; since = Date.now(); times = 0; return; } if (Date.now() - since < 40000 * (times + 1) || (bot.targetDigBlock && Date.now() - since < 150000)) return; times++;
        const c = cellOf(bot), at = (x, y, z) => bot.blockAt(c.offset(x, y, z))?.name ?? '?';
        console.log(`[route] still for ${Math.round((Date.now() - since) / 1000)} s (${item}) at ${p}: in ${at(0, 0, 0)}/${at(0, 1, 0)}, on ${at(0, -1, 0)}, under ${at(0, 2, 0)}, around ${SIDES.map(d => `${at(d.x, 0, d.z)}/${at(d.x, 1, d.z)}`).join(' ')}; goal ${JSON.stringify(bot.pathfinder?.goal ?? null)?.slice(0, 90)}, digging ${bot.targetDigBlock?.name ?? 'nothing'}, holds ${bot.heldItem?.name ?? 'nothing'}, wet ${bot.entity.isInWater}, window ${bot.currentWindow?.type ?? 'none'}`);
        if (!/furnace|smelt/.test(bot.currentWindow?.type ?? '')) { bot.pathfinder?.setGoal(null); if (bot.targetDigBlock) bot.stopDigging(); bot.clearControlStates(); }
    }, 2000);
    return () => clearInterval(timer);
}
/**
 * Between two jobs, while the AI thinks about the next one, no job's guard is up. Mindcraft's own reflex goes for a creeper with the bare
 * sword and no shield: one in full iron was blown up that way at the bottom of its mine. So a sentry stands there too, sword and shield.
 */
const jobs = new WeakMap(), agents = new WeakMap(), sentries = new WeakMap(), OWN = ['self_defense', 'self_preservation', 'cowardice'];
function standDown(bot) { const w = sentries.get(bot); if (w?.held) { w.held = false; for (const mode of OWN) bot.modes?.unpause?.(mode); } }
function sentry(bot) {
    if ((jobs.get(bot) ?? 0) > 0 || !bot.entity || !(bot.health > 0) || !/overworld/.test(bot.game?.dimension ?? '')) return; const w = sentries.get(bot) ?? { held: false, busy: false, last: 0 }; sentries.set(bot, w); if (w.busy) return;
    const a = agents.get(bot); if (!a) return; const label = a.actions?.executing ? a.actions.currentActionLabel ?? '' : ''; if (label && !/^mode:/.test(label)) return void standDown(bot);
    const foe = bot.inventory.items().some(i => /_sword$/.test(i.name)) && (threat(bot) || Object.values(bot.entities).find(e => e.name === 'creeper' && e.isValid !== false && e.position.distanceTo(bot.entity.position) < 16 && Math.abs(e.position.y - bot.entity.position.y) < 5));
    if (!foe) { if (w.held && Date.now() - w.last > 1500) standDown(bot); return; }
    w.last = Date.now(); if (!w.held) { w.held = true; w.asked = Date.now(); for (const mode of OWN) bot.modes?.pause?.(mode); if (label) { bot.pvp?.stop?.(); bot.pathfinder?.setGoal(null); Promise.resolve(a.actions.stop?.()).catch(() => {}); } }
    if (!threat(bot) || bot.interrupt_code || (label && Date.now() - w.asked < 1500)) return; w.busy = true; // whoever was running away has to stop first: two at the wheel, and the shield points the wrong way
    const had = Math.round(bot.health);
    // badly hurt after it: walls and a meal before anyone else is let at the wheel. One was handed over with 6 health, and slain two seconds later
    const fight = async () => { await clearWay(bot); if (bot.health > 0 && bot.health < 12 && !bot.entity.isInWater && !bot.interrupt_code && amount(bagOf(bot), 'food')) { alarm.delete(bot); await heal(bot, 17); } };
    fight().catch(error => { if (!(error instanceof Stopped)) console.log('[route] sentry:', error.message); }).finally(() => { w.busy = false; alarm.delete(bot); console.log(`[route] ${foe.name} while the AI was thinking: it was on guard, health ${had} -> ${Math.round(bot.health)}`); });
}
export async function getItem(bot, name, num) { for (let i = 0; i < 450 && sentries.get(bot)?.busy && !bot.interrupt_code; i++) await new Promise(r => setTimeout(r, 100)); /* the fight first */ standDown(bot); jobs.set(bot, (jobs.get(bot) ?? 0) + 1); try { return await getItemGuarded(bot, name, num); } finally { jobs.set(bot, jobs.get(bot) - 1); } }
async function getItemGuarded(bot, name, num) { if (process.env.SPAR && name === 'spar') return void await spar(bot, num).catch(error => { if (!(error instanceof Stopped)) console.log('[route] spar', error); }); const calm = stillness(bot, name), guarded = /^(dragon|end|nether|overworld|blaze_rod|ender_pearl|stronghold)$/.test(name) ? () => {} : escort(bot), off = () => { calm(); guarded(); }; try { return await getItemNow(bot, name, num); } finally { off(); } }
/** Where the bot died, and when. Its things lie there for five minutes. */
/** On a long walk above ground: round the water, where there is a way round. */
export const dryway = new WeakSet();
const graves = new WeakMap(), lastDeath = new WeakMap(), graveFile = bot => `bots/${bot.username}/grave.json`;
function keepGrave(bot, grave) { if (grave) graves.set(bot, grave); else graves.delete(bot); try { grave ? writeFileSync(graveFile(bot), JSON.stringify(grave)) : rmSync(graveFile(bot), { force: true }); } catch { /* only for a restart */ } }
function graveOf(bot) { if (graves.has(bot)) return graves.get(bot); try { const g = JSON.parse(readFileSync(graveFile(bot), 'utf8')); graves.set(bot, g); return g; } catch { return null; } }
/** What took hours to get. For these it goes far, and more than once. */
const costly = bag => ['iron_chestplate', 'iron_leggings', 'iron_helmet', 'iron_boots', 'bow', 'iron_sword'].filter(k => bag[k]).length + (bag.diamond_pickaxe ? 3 : 0) >= 5;
const prized = bag => (bag.ender_eye ?? 0) + (bag.ender_pearl ?? 0) + (bag.blaze_rod ?? 0) * 2 >= 4;
/** Things on the ground grow old only while somebody is near: five minutes of that, however long it takes to come back. */
function graveClock(bot) {
    let bag = {}; const timer = setInterval(() => {
        const g = graves.get(bot), now = bot.entity && bot.health > 0 ? bagOf(bot) : null; if (now && Object.keys(now).length) bag = now;
        if (g && bot.entity && bot.game?.dimension === g.where && Math.hypot(bot.entity.position.x - g.p.x, bot.entity.position.z - g.p.z) < 112) g.near += 2;
    }, 2000); bot.once('end', () => clearInterval(timer)); return () => bag;
}
async function fetchGrave(bot) {
    const grave = graveOf(bot); if (!grave) return; const p = new Vec3(grave.p.x, grave.p.y, grave.p.z), dear = prized(grave.bag ?? {}), good = !dear && costly(grave.bag ?? {}), left = () => 290 - grave.near, far = p.distanceTo(bot.entity.position);
    if (!/overworld/.test(grave.where)) return void graves.delete(bot); if (left() < 30 + Math.min(far, 100) / 4 || far > (dear ? 3000 : good ? 900 : 220) || grave.tries >= 3) return void keepGrave(bot, null); if (grave.where !== bot.game?.dimension) return;
    // the clock stands still while nobody is near, so for the dear ones there is no hurry: armed, in armour and by daylight, or it only dies there again
    if (dear && far > 112) { await Promise.race([new Promise(r => setTimeout(r, 6000)), Promise.resolve(bot.armorManager?.equipAll()).catch(() => {})]); const bag = bagOf(bot), worn = [5, 6, 7, 8].filter(slot => /iron|diamond/.test(bot.inventory.slots[slot]?.name ?? '')).length, time = bot.time?.timeOfDay ?? 0; if (!Object.keys(bag).some(k => /_sword$/.test(k)) || !(bag.shield || bot.inventory.slots[45]?.name === 'shield') || !worn || amount(bag, 'food') < 4 || (time > 9500 && time < 23400)) return; }
    if (good && far > 112) { const bag = bagOf(bot), time = bot.time?.timeOfDay ?? 0; if (!Object.keys(bag).some(k => /_sword$/.test(k)) || !Object.keys(bag).some(k => /(stone|iron|diamond)_pickaxe$/.test(k)) || amount(bag, 'food') < 3 || (time > 10500 && time < 23400)) return; }
    // the clock stands still out here: blocks for a stair first, for its things often lie at the bottom of a cave
    if ((dear || good) && far > 120 && (bagOf(bot).cobblestone ?? 0) < 48) { graves.delete(bot); try { await need(bot, 'cobblestone', 64); } finally { graves.set(bot, grave); } check(bot); }
    console.log(`[route] back to where it died, for its things: ${p.distanceTo(bot.entity.position).toFixed(0)} blocks, ${left()} s left${dear ? ', with eyes, pearls or rods' : ''}`);
    const name = e => { try { return bot.registry.items[e.getDroppedItem?.()?.type]?.name ?? ''; } catch { return ''; } }, rank = e => /ender_eye|ender_pearl|blaze_rod/.test(name(e)) ? 0 : /diamond|iron_|shield|golden_boots|pumpkin|bow/.test(name(e)) ? 1 : 2;
    const things = () => Object.values(bot.entities).filter(e => e.name === 'item' && e.position.distanceTo(p) < (rank(e) ? 12 : 26)), me = () => bot.entity.position, flat = q => Math.hypot(q.x - me().x, q.z - me().z);
    const reachIt = async (q, near) => { // the path finder first; it finds no way down into a cave, so then by a stair of its own
        if (await walk(bot, new pf.goals.GoalNear(q.x, q.y, q.z, near), 1) || me().distanceTo(q) <= near + 1) return true; check(bot); const c = q.floored();
        if (me().y - q.y > 5) { if (flat(q) > 6) await walk(bot, new pf.goals.GoalNearXZ(q.x, q.z, 4), 1); check(bot); await downStair(bot, c.y, 3, () => alarm.has(bot) || left() < 5).catch(error => { check(bot); console.log('[route]', error.message); }); }
        if (me().distanceTo(q) > near + 1) await tunnel(bot, c, near, () => left() < 5, 60); check(bot); return me().distanceTo(q) <= near + 1.5;
    };
    // above ground as far as it goes: the path finder likes the caves, and so do the zombies
    if (flat(p) > 40) { if (me().y < 58) await daylight(bot); check(bot); await travel(bot, p.x, p.z, () => flat(p) < 24); check(bot); }
    for (let i = 0; i < 4 && flat(p) > 14; i++) { const was = me().clone(); await walk(bot, new pf.goals.GoalNearXZ(p.x, p.z, 10), 1); check(bot); if (alarm.has(bot)) await wary(bot); if (was.distanceTo(me()) < 3) break; }
    await roomFor(bot, 8, p); if (flat(p) < 60) grave.tries++; keepGrave(bot, grave);
    await reachIt(p, 3); const no = new Set();
    for (let i = 0; i < 40 && left() > 0; i++) { const e = things().filter(e => !no.has(e.id)).sort((x, y) => rank(x) - rank(y) || x.position.distanceTo(me()) - y.position.distanceTo(me()))[0]; if (!e) break; check(bot); await tidy(bot); if (rank(e) ? bot.inventory.emptySlotCount() < 1 && !bot.inventory.items().some(i => i.count < 32) : bot.inventory.emptySlotCount() < 2) await roomFor(bot, 3, e.position); if (!await reachIt(e.position, 0)) no.add(e.id); await new Promise(done => setTimeout(done, 250)); }
    await Promise.resolve(bot.armorManager?.equipAll()).catch(() => {}); const shield = bot.inventory.items().find(i => i.name === 'shield'); if (shield) await bot.equip(shield, 'off-hand').catch(() => {});
    const lost = things().filter(e => rank(e) === 0).length; if (!lost || left() < 25) keepGrave(bot, null); else keepGrave(bot, grave);
    console.log(`[route] back at that place: ${things().length} things still there, bag ${JSON.stringify(bagOf(bot)).slice(0, 320)}`);
}
async function getItemNow(bot, name, num) {
    const item = known(name);
    if (!item) return void say(bot, `getItem does not know "${name}". It can get: logs, planks, food, cobblestone, coal, raw_iron, diamond, obsidian, flint, ${Object.keys(RECIPES).join(', ')}.`);
    bot.autoEat?.setOpts({ minHealth: 0, minHunger: 14 }); // below 14 health it tried to eat on a full stomach: food in its hand for three seconds, over and over, in place of sword or pickaxe
    try { await fetchGrave(bot); } catch (error) { if (error instanceof Stopped || bot.interrupt_code) return; console.log('[route] could not get back to its things:', error.message); }
    const begin = Date.now(), pausing = ['idle_staring', 'hunting', 'elbow_room']; for (const mode of pausing) bot.modes.pause?.(mode);
    if (!inEnd(bot)) await tidy(bot).catch(() => {});
    let why = '';
    if (bot.health < 17 && bot.food < 18 && amount(bagOf(bot), 'food')) await skills.eatToHeal(bot).catch(() => {}); // below 18 food no wound heals
    try { await dusk(bot, item === 'food'); } catch (error) { if (error instanceof Stopped || bot.interrupt_code) return; console.log('[route] shelter:', error.message); }
    if (item === 'dragon') {
        let dead = false; try { if (!inEnd(bot)) await enterEnd(bot); dead = await killDragon(bot); } catch (error) { if (error instanceof Stopped || bot.interrupt_code) return; console.log('[route]', error); why = error.message; }
        return void say(bot, dead ? 'Done: THE ENDER DRAGON IS DEAD.' : `Not finished: ${why}.`);
    }
    if (item === 'end') {
        try { await enterEnd(bot); } catch (error) { if (error instanceof Stopped || bot.interrupt_code) return; console.log('[route]', error); why = error.message; }
        return void say(bot, inEnd(bot) ? `Done: you are in the End now (${Math.round((Date.now() - begin) / 1000)} s).` : `Not finished: ${why}.`);
    }
    if (item === 'nether' || item === 'overworld') {
        try { await (item === 'nether' ? enterNether(bot) : leaveNether(bot)); } catch (error) { if (error instanceof Stopped || bot.interrupt_code) return; console.log('[route]', error); why = error.message; }
        return void say(bot, inNether(bot) === (item === 'nether') ? `Done: you are in the ${item} now (${Math.round((Date.now() - begin) / 1000)} s).` : `Not finished: ${why}.`);
    }
    if (item === 'food' && num < 20 && knownPlaces(bot).overworld) num = 20; // it goes back to the Nether after this, and there is none in there
    try { if (!inNether(bot) && !inEnd(bot) && /^(blaze_rod|ender_pearl)$/.test(item) && amount(bagOf(bot), item) < num && amount(bagOf(bot), 'food') < 16) await need(bot, 'food', 32); /* never back into the Nether hungry */ if (inNether(bot) && item !== 'blaze_rod') await quitBlazes(bot); if (inNether(bot) && !amount(bagOf(bot), 'wooden_pickaxe')) await lumber(bot).catch(error => { check(bot); console.log(`[route] wood in the Nether: ${error.message}`); }); /* no way home without a pickaxe either */ if (inNether(bot) && !NETHER_THINGS.includes(item) && amount(bagOf(bot), item) < num) await leaveNether(bot); await need(bot, item, num); } catch (error) { if (error instanceof Stopped || bot.interrupt_code) return; if (!(error instanceof CannotGet)) console.error('[route]', error); why = error.message; }
    if (item === 'shield') { const shield = bot.inventory.items().find(i => i.name === 'shield'); if (shield) await bot.equip(shield, 'off-hand').catch(() => {}); }
    if (/_(helmet|chestplate|leggings|boots)$/.test(item)) await Promise.resolve(bot.armorManager.equipAll()).catch(() => {});
    const n = amount(bagOf(bot), item) + (item === 'cobblestone' && num > 64 ? bagOf(bot).cobbled_deepslate ?? 0 : 0), took = Math.round((Date.now() - begin) / 1000);
    say(bot, n >= num ? `Done: you have ${n} ${item} now (${took} s).` : `Not finished: ${n} of ${num} ${item}, ${why || 'ran out of places to look'} (${took} s). Walk 60 blocks somewhere else and try again.`);
}

/** The road, in order. `get` is what getItem should be called with. */
export const ROAD = [
    { text: 'wooden or better pickaxe', get: ['wooden_pickaxe', 1] }, { text: 'stone pickaxe', get: ['stone_pickaxe', 1] },
    { text: 'stone sword', get: ['stone_sword', 1], or: ['iron_sword', 'diamond_sword'], beyond: 'armed' }, { text: '8 cooked food', get: ['food', 8], from: 4 },
    { text: 'iron pickaxe', get: ['iron_pickaxe', 1] }, { text: 'shield', get: ['shield', 1] }, { text: 'iron sword', get: ['iron_sword', 1], or: ['diamond_sword'], beyond: 'armed' },
    { text: 'bucket', get: ['bucket', 1], or: ['water_bucket', 'lava_bucket'] }, { text: 'iron chestplate', get: ['iron_chestplate', 1], or: ['diamond_chestplate'] },
    { text: 'iron leggings', get: ['iron_leggings', 1], or: ['diamond_leggings'] }, { text: 'iron helmet', get: ['iron_helmet', 1], or: ['diamond_helmet'] }, { text: 'iron boots', get: ['iron_boots', 1], or: ['diamond_boots'] },
    { text: 'water in the bucket (it puts you out after a bath in lava)', get: ['water_bucket', 1], or: ['lava_bucket'], beyond: 'gear' }, { text: 'diamond pickaxe', get: ['diamond_pickaxe', 1], beyond: 'gear' }, { text: 'golden boots (piglins leave you alone then)', get: ['golden_boots', 1], beyond: 'gear' }, { text: 'flint and steel', get: ['flint_and_steel', 1] }, { text: 'bow (made before the Nether, while there is little to lose)', get: ['bow', 1], beyond: 'early' }, { text: '40 arrows (made before the Nether)', get: ['arrow', 40], from: 28, beyond: 'early' }, { text: 'iron axe (made before the Nether)', get: ['iron_axe', 1], or: ['diamond_axe'], beyond: 'early' }, { text: 'carved pumpkin (endermen do not mind you then)', get: ['carved_pumpkin', 1], beyond: 'mask' }, { text: 'a second iron sword (one wears out in the Nether)', get: ['iron_sword', 2], beyond: 'gear' }, { text: '10 obsidian (for the Nether portal)', get: ['obsidian', 10], beyond: 'nether' }, { text: '192 cobblestone (for forts and bridges in the Nether)', get: ['cobblestone', 192], from: 128, beyond: 'gear' }, { text: '3 shields (blazes wear them out)', get: ['shield', 3], from: 2, beyond: 'gear' }, { text: '32 cooked food (for the Nether)', get: ['food', 32], from: 20, beyond: 'gear' }, { text: '6 logs (for new pickaxes in the Nether)', get: ['logs', 6], from: 3, beyond: 'gear' }, { text: 'be in the Nether', get: ['nether', 1], beyond: 'gear' },
    { text: '7 blaze rods', get: ['blaze_rod', 7], beyond: 'rods' }, { text: '14 ender pearls', get: ['ender_pearl', 14], beyond: 'pearls' }, { text: '14 ender eyes', get: ['ender_eye', 14], from: 12, beyond: 'portal' },
    { text: 'iron axe (it hits the dragon hardest)', get: ['iron_axe', 1], or: ['diamond_axe'] }, { text: 'bow', get: ['bow', 1] }, { text: '40 arrows (for the crystals of the dragon)', get: ['arrow', 40], from: 28 }, { text: '16 cooked food', get: ['food', 16], from: 10 },
    { text: 'find the stronghold, go through the End portal and beat the Ender Dragon', get: ['dragon', 1] },
];
/** `through`: the bot is in the Nether, or a portal is known. */
/** `there`: it is in the Nether now. One that died and has nothing left needs its gear again, even when the portal still stands. */
export function nextStep(bag, through = false, portal = false, there = through, missing = 0, pumpkin = null) {
    const n = item => bag[item] ?? 0, eyes = n('ender_eye'), all = missing ? Math.min(14, missing + 1) : !there && n('ender_pearl') + eyes === 13 ? 13 /* home again with one less: not back into the Nether for the spare one */ : 14 /* one to spare */; portal ||= eyes >= (missing || 9); // most portals hold an eye or two already, so nine are enough to go and look; once it has seen the portal, `missing` is what it lacks, and no more than that is fetched
    const met = { armed: there, early: there || portal || n('blaze_rod') * 2 + n('ender_pearl') + eyes >= 4, mask: there || !pumpkin, portal, nether: portal || through || n('blaze_rod') + n('ender_pearl') + eyes > 0, gear: portal || there || n('blaze_rod') * 2 + n('blaze_powder') + eyes >= all && n('ender_pearl') + eyes >= all, rods: portal || n('blaze_rod') * 2 + n('blaze_powder') + eyes >= all, pearls: portal || n('ender_pearl') + eyes >= all };
    const road = all === 14 && !eyes ? ROAD : ROAD.map(step => { const [item] = step.get, num = { blaze_rod: Math.max(1, Math.ceil((all - eyes - n('blaze_powder')) / 2)), ender_pearl: Math.max(1, all - eyes), ender_eye: all }[item]; return num ? { ...step, get: [item, num], from: item === 'ender_eye' ? missing || 12 : num, text: `${num} ${item.replace('_', ' ')}s` } : step; });
    return road.find(({ get: [item, num], or = [], from = num, beyond }) => !met[beyond] && amount(bag, item) + (item === 'cobblestone' ? n('cobbled_deepslate') : 0) < from && !or.some(name => bag[name]));
}
export function checklist(bot) {
    const bag = bagOf(bot), next = inEnd(bot) ? ROAD.at(-1) : nextStep(bag, inNether(bot) || !!knownPlaces(bot).overworld, !!knownPlaces(bot).open, inNether(bot), knownPlaces(bot).missing, knownPlaces(bot).pumpkin), at = next && ROAD.findIndex(step => step.get[0] === next.get[0] && (step.text === next.text || /^(blaze_rod|ender_pearl|ender_eye)$/.test(next.get[0]))), done = ROAD.filter((step, i) => next && i < at).map(step => step.text);
    if (!next) return 'ROAD TO THE DRAGON: gear, blaze rods and ender pearls are ready. Next: find the stronghold with the ender eyes, then the End.';
    const care = bot.food < 14 && (amount(bag, 'food') > 0 ? ' You are hungry: consume food first.' : ' You are hungry: getItem food 8 first.') || '';
    return `ROAD TO THE DRAGON (checked in your real inventory)\nDone: ${done.join(', ') || 'nothing yet'}.\nNEXT: ${next.text} -> getItem {"item": "${next.get[0]}", "num": ${next.get[1]}}.${care}`;
}

export default {
    name: 'route',
    about: 'A checklist to the Ender Dragon, and a tool that gets an item with everything it needs',
    setup(ctx) {
        const { agent, bot } = ctx, prompter = agent.prompter;
        const steps = []; setInterval(() => { if (bot.entity && bot.health > 0) { steps.push(`${bot.entity.position.x.toFixed(1)} ${bot.entity.position.y.toFixed(1)} ${bot.entity.position.z.toFixed(1)}${bot.pathfinder?.goal ? ' walks' : ''}${bot.targetDigBlock ? ' digs' : ''}${alarm.has(bot) ? ' alarm' : ''} h${Math.round(bot.health)}${Number(bot.entity.metadata?.[0] ?? 0) & 1 ? ' burning' : ''}${/lava|fire|water|magma/.exec(bot.blockAt(bot.entity.position)?.name ?? '')?.[0] ?? ''}`); if (steps.length > 14) steps.shift(); } }, 300).unref();
        const lastBag = graveClock(bot);
        // where the world lets the dead keep their things nothing lies at that place: a look into the bag tells
        let owned = null; bot.on('death', () => { owned = lastBag(); });
        bot.on('spawn', () => { if (!owned) return; const was = owned; owned = null; setTimeout(() => {
            if (!bot.entity || !(bot.health > 0)) return; const now = bagOf(bot), kinds = Object.keys(was), kept = kinds.filter(k => (now[k] ?? 0) > 0 && (now[k] ?? 0) >= was[k] * 0.5).length;
            if (kinds.length < 2 || kept < kinds.length * 0.7) return; keepGrave(bot, null); const g = knownPlaces(bot).grave; if (g?.who === bot.username && Date.now() - (g.at ?? 0) < 120000) remember(bot, { grave: null });
            console.log(`[route] died, but its things are still with it: ${kept} of ${kinds.length} kinds. Nothing to fetch`);
        }, 2000); });
        bot.on('death', () => {
            console.log(`[route] dead; its last four seconds: ${steps.splice(0).join(' | ')}`);
            if (!bot.entity) return; const p = bot.entity.position.clone(), last = lastDeath.get(bot), c = p.floored(); lastDeath.set(bot, p); let hot = false;
            for (let x = -1; x <= 1; x++) for (let y = -2; y <= 1; y++) for (let z = -1; z <= 1; z++) if (/lava|fire|magma/.test(bot.blockAt(c.offset(x, y, z))?.name ?? '')) hot = true;
            if (!hot && inNether(bot) && c.y > 32 && prized(lastBag())) remember(bot, { grave: { x: c.x, y: c.y, z: c.z, who: bot.username, at: Date.now() } }); // rods and pearls are worth going back for
            // out at sea the drowned are waiting: new rods and pearls cost less than one more death there
            const around = [8, 14, 20].flatMap(r => [0, 1, 2, 3, 4, 5, 6, 7].map(k => new Vec3(Math.floor(p.x + Math.cos(k * Math.PI / 4) * r), 62, Math.floor(p.z + Math.sin(k * Math.PI / 4) * r)))).map(q => bot.blockAt(q, false)).filter(Boolean), sea = p.y > 45 && around.length > 12 && around.filter(b => /water|kelp|seagrass|ice/.test(b.name)).length / around.length > 0.8;
            // a flooded cave is no better: seven rods drew one bot back there to drown a second time. Only a bag full of eyes is worth it
            const cells = []; for (let x = -3; x <= 3; x++) for (let y = 0; y <= 2; y++) for (let z = -3; z <= 3; z++) cells.push(bot.blockAt(c.offset(x, y, z), false)?.name ?? ''); const wet = cells.filter(n => /water|kelp|seagrass/.test(n)).length, flooded = bot.entity.isInWater && wet > 30 && (lastBag().ender_eye ?? 0) < 8;
            if (hot || sea || flooded || (last && last.distanceTo(p) < 24)) { keepGrave(bot, null); console.log(`[route] its things stay at ${c}: ${hot ? 'hot ground' : sea ? 'out at sea' : flooded ? 'a flooded cave' : 'that place killed it twice'}`); return; }
            const before = graveOf(bot); if (before && prized(before.bag ?? {}) && !prized(lastBag()) && 290 - before.near > 60) { console.log('[route] died on the way: the more valuable things lie at the first place'); return; }
            keepGrave(bot, { p: { x: p.x, y: p.y, z: p.z }, where: bot.game?.dimension, near: 0, tries: 0, bag: lastBag() });
        });
        // magma lies at the bottom of flooded caves and burns whoever stands on it: a way round it, wherever there is one
        const hotFloor = block => block?.position && block.position.y < 63 && bot.blockAt(block.position.offset(0, -1, 0))?.name === 'magma_block' ? 40 : block?.position?.y < (/nether/.test(bot.game?.dimension) ? 0 : 60) && SIDES.some(side => bot.blockAt(block.position.plus(side).offset(0, -1, 0))?.name === 'lava') ? 12 : 0; // nor along the edge of a lava lake, when there is another way
        const wise = m => { if (m?.exclusionAreasStep && !m.exclusionAreasStep.includes(hotFloor)) m.exclusionAreasStep.push(hotFloor); if (m && dryway.has(bot)) m.liquidCost = Math.max(m.liquidCost ?? 1, 4); if (m && inNether(bot)) m.allowParkour = false; /* no leaps over the lava sea */ return m; };
        const hook = () => { const pf = bot.pathfinder; if (!pf || pf.wise) return; pf.wise = true; bot.on('physicsTick', () => { try { edgeWatch(bot); } catch { /* the next tick looks again */ } }); const set = pf.setMovements, path = pf.getPathTo; pf.setMovements = m => set.call(pf, wise(m)); if (path) pf.getPathTo = (m, ...rest) => path.call(pf, wise(m), ...rest); };
        hook(); bot.once('spawn', hook); setInterval(() => { try { airWatch(bot); fireWatch(bot); softly(bot); sentry(bot); } catch (error) { console.log(`[route] fire watch: ${error.message}`); } }, 100).unref();
        // Mineflayer clicks on until its hand is empty, but in whatever window is open: with the crafting table closed in the middle that never ended, and the program ran out of memory. A closed table now ends the craft with an error, and the next one opens it afresh.
        bot.on('windowClose', window => { if (!/^minecraft:crafting/.test(String(window?.type))) return; Object.defineProperty(window, 'selectedItem', { configurable: true, get() { throw new Error('the crafting table was closed'); }, set() {} }); for (const ms of [0, 60, 300]) setTimeout(() => { bot.emit(`setWindowItems:${window.id}`); for (let i = 0; i < 10; i++) window.emit(`updateSlot:${i}`, null, null); }, ms); /* nobody waits for its answers any more */ }); // craft
        // Mindcraft puts on the best armour after every craft: in the Nether that took the golden boots off, and the piglins turned on it
        const gold = async () => { if (!inNether(bot)) return false; const boots = bot.inventory.slots[8]?.name === 'golden_boots', spare = bot.inventory.items().find(i => i.name === 'golden_boots'); if (!boots && !spare) return false; if (!boots) { await bot.equip(spare, 'feet').catch(() => {}); console.log('[route] golden boots on, for the piglins'); } return true; };
        const dress = () => { const armor = bot.armorManager; if (!armor || armor.wise) return; armor.wise = true; const all = armor.equipAll; armor.equipAll = async () => { const wore = masked(bot); if (!await gold()) await all(); if (wore) await mask(bot); }; };
        dress(); bot.on('spawn', () => { dress(); setTimeout(() => { if (bot.entity) gold(); }, 1500); });
        bot.on('playerCollect', (who, what) => { if (who.username === bot.username && /_boots$/.test(what.getDroppedItem?.()?.name ?? '')) setTimeout(() => { if (bot.entity) gold(); }, 700); });
        setInterval(() => { try { if (bot.entity) seePumpkins(bot); } catch { /* next time */ } }, 15000).unref();
        // a job that is called off tells everything that waited for it. Where nobody listens any more that ended the whole program, twice in the middle of a craft at nightfall. Any other error still does
        if (!process.calledOff) { process.calledOff = true; process.on('unhandledRejection', error => { if (error?.code === 'interrupted' || error instanceof Stopped) return void console.log(`[route] called off with nobody listening: ${error.message}`); throw error; }); }
        // a program that runs out of memory writes down what it was doing
        if (process.report) { process.report.reportOnFatalError = true; process.report.directory = path.resolve('../logs'); process.report.excludeNetwork = true; }
        ctx.register(COMMANDS, { name: '!getItem', description: 'Best way to get anything: gathers, mines, hunts, crafts and smelts all that is needed for one item, by itself. For example item iron_pickaxe also makes the wood, table, stone pickaxe, furnace and iron. If it was interrupted, call it again: it goes on where it was.',
            params: { item: { type: 'string', description: 'What you want, such as food, logs, cobblestone, coal, iron_ingot, stone_pickaxe, iron_pickaxe, shield, bucket, iron_chestplate, diamond, obsidian, blaze_rod, ender_pearl, ender_eye, bow, arrow. The item dragon finds the stronghold, goes to the End and fights the Ender Dragon. The item nether builds a portal if needed and takes you there; the item overworld takes you back.' }, num: { type: 'int', description: 'How many you want to have in total.', domain: [1, 320] } },
            perform: async (a, item, num) => {
                agents.set(a.bot, a);
                // the hunts and the dragon have limits of their own and end in a safe place: cut off in the middle of a fight a bot is dead
                const most = /^(blaze_rod|ender_pearl|ender_eye|dragon|end|stronghold)$/.test(known(item) ?? '') ? 120 : 25; let result; const end = Date.now() + most * 60000, wait = ms => new Promise(done => setTimeout(done, ms));
                for (let i = 0; i < 40; i++) {
                    result = await a.actions.runAction('action:getItem', () => getItem(a.bot, item, num), { timeout: most });
                    // a reflex (a fight, a meal, a fall) took over: go on where it was once that is over. Any other action, or stop, ends it.
                    const label = () => a.actions.executing ? a.actions.currentActionLabel ?? '' : '';
                    if (!result.interrupted || result.timedout || !label().startsWith('mode:') || Date.now() > end) break;
                    while (label().startsWith('mode:')) await wait(200); await wait(300);
                    if (label() || !(a.bot.health > 0)) break; console.log('[route] going on after a reflex');
                }
                return result.interrupted && !result.timedout ? undefined : result.message;
            } }, { action: true });
        // what comes next is told at every decision of the mission, as the last thing the model reads
        const ask = prompter.promptTools.bind(prompter);
        prompter.promptTools = (messages, ...rest) => {
            if (!bot.entity || !agent.self_prompter.isActive()) return ask(messages, ...rest);
            const last = messages.at(-1), text = checklist(bot);
            if (last?.role === 'user' && typeof last.content === 'string') return ask([...messages.slice(0, -1), { ...last, content: `${last.content}\n\n${text}` }], ...rest);
            return ask([...messages, { role: 'user', content: text }], ...rest);
        };
    },
};
