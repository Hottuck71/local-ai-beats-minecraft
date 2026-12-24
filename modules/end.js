// Mindcraft CE add-on: the stronghold, the End portal and the way through. Used by getItem in route.js.
// Edit this file in the modules folder, not the copy in extra_modules.
import convoManager from '../src/agent/conversation.js';
import pf from 'mineflayer-pathfinder';
import { Vec3 } from 'vec3';
import { cellOf, solid } from './survive_night.js';
import * as skills from '../src/agent/library/skills.js';
import { inNether, known, leaveNether, name, remember, sleep, waterNear } from './nether.js';
import { about, clear, clearWay, downStair, eyesDown, heal, inBath, mask, sight, stride, threat, tunnel, wary } from './nether_hunt.js';
import { CannotGet, SIDES, alarm, amount, bagOf, check, dryway, need, walk } from './route.js';

export const inEnd = bot => /the_end/.test(bot.game?.dimension ?? '');
const REFLEXES = ['self_preservation', 'self_defense', 'cowardice', 'aggression', 'unstuck', 'idle_staring', 'hunting', 'elbow_room', 'item_collecting', 'torch_placing'];
const flat = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);

/** The ring of twelve frames, when it is in view: its middle and the frames. */
function ring(bot) {
    const all = sight(bot, 'end_portal_frame', 12); if (all.length < 12) return null;
    const mean = k => Math.round(all.reduce((n, p) => n + p[k], 0) / all.length); return { middle: new Vec3(mean('x'), all[0].y, mean('z')), frames: all };
}
/** Throws one eye and watches which way it flies. */
async function throwEye(bot) {
    const eye = bot.inventory.items().find(i => i.name === 'ender_eye'); if (!eye) throw new CannotGet('no ender eyes left');
    bot.pathfinder.setGoal(null); bot.clearControlStates(); await bot.equip(eye, 'hand'); await bot.look(bot.entity.yaw, 0.6, true); await sleep(150);
    const from = bot.entity.position.clone(), flying = () => Object.values(bot.entities).find(e => e.name === 'eye_of_ender' && e.position.distanceTo(from) < 40);
    bot.activateItem(); let first = null, last = null, it = null;
    for (const end = Date.now() + 5500; Date.now() < end;) { check(bot); await sleep(50); it = flying(); if (it) { first ??= it.position.clone(); last = it.position.clone(); } else if (last) break; }
    bot.deactivateItem(); if (!first || flat(first, last) < 1.5 && Math.abs(first.y - last.y) < 1.5) return null;
    const far = flat(first, last), way = { x: first.x, z: first.z, dx: (last.x - first.x) / far, dz: (last.z - first.z) / far, down: last.y < first.y - 1 };
    console.log(`[end] eye from ${Math.round(way.x)}, ${Math.round(way.z)} flew ${way.dx.toFixed(3)}, ${way.dz.toFixed(3)}${way.down ? ' and down' : ''}, ${far.toFixed(1)} blocks`);
    await sleep(1200); // four out of five fall down again
    const drop = Object.values(bot.entities).find(e => e.name === 'item' && e.position.distanceTo(last) < 14 && (() => { try { return bot.registry.items[e.getDroppedItem?.()?.type]?.name === 'ender_eye'; } catch { return false; } })());
    // one that fell into deep water is lost; whoever dives after it meets the drowned
    const p = drop?.position.floored(), sunk = p && [0, 1, 2].every(n => /water|kelp|seagrass/.test(name(bot, p.offset(0, n, 0)))); if (sunk) console.log(`[end] the eye sank at ${p}: left there`);
    if (p && !sunk) await guarded(bot, async () => { for (let i = 0; i < 4 && drop.isValid !== false && bot.entity.position.distanceTo(p) > 1.2; i++) { check(bot); alarm.delete(bot); if (await clearWay(bot)) continue; if (bot.health < 12) await heal(bot, 18); await walk(bot, new pf.goals.GoalNear(p.x, p.y, p.z, 0), 1); if (!alarm.has(bot)) break; } });
    return way;
}
/** Where the lines of all throws meet, by least squares. */
function meet(ways) {
    let a = 0, b = 0, d = 0, e = 0, f = 0;
    for (const w of ways) { const nx = -w.dz, nz = w.dx, c = nx * w.x + nz * w.z; a += nx * nx; b += nx * nz; d += nz * nz; e += nx * c; f += nz * c; }
    const det = a * d - b * b; if (Math.abs(det) < 0.004) return null; const p = { x: (e * d - f * b) / det, z: (a * f - b * e) / det }, w = ways.at(-1);
    return (p.x - w.x) * w.dx + (p.z - w.z) * w.dz > 0 ? p : null; // behind the last throw: the lines were too much alike
}
/** Overland, in stretches; ends early when `seen` finds something. */
class Overland extends pf.goals.GoalNearXZ { // caves are full of creepers: a way that ends below ground is no way
    heuristic(n) { return super.heuristic(n) + Math.max(0, 58 - n.y) * 2; }
    isEnd(n) { return super.isEnd(n) && n.y >= 56; }
}
export const travel = (bot, x, z, seen) => guarded(bot, () => onward(bot, x, z, seen));
/** Above ground: with an attacker at arm's length the walk stops, so that it can be fought. */
async function guarded(bot, work) {
    const burns = () => Number(bot.entity.metadata?.[0] ?? 0) & 1;
    let was = bot.health; const watch = setInterval(() => { if (!bot.entity || inEnd(bot)) return; if (was - bot.health >= 2 && bot.health > 0) console.log(`[end] hit on the way, health ${Math.round(was)} -> ${Math.round(bot.health)}, near: ${about(bot)}; alarm ${alarm.has(bot)}, ${bot.entity.isInWater ? 'in water, ' : ''}goal ${!!bot.pathfinder.goal}, digs ${bot.targetDigBlock?.name} ${bot.targetDigBlock?.position ?? ''}, holds ${bot.heldItem?.name}`); was = bot.health; if (!alarm.has(bot) && bot.pathfinder.goal && !(bot.health < 7 && bot.entity.isInWater) && (threat(bot) || burns() && bot.health < 13)) { alarm.add(bot); bot.pathfinder.setGoal(null); } }, 100);
    dryway.add(bot); try { return await work(); } finally { dryway.delete(bot); clearInterval(watch); alarm.delete(bot); }
}
async function onward(bot, x, z, seen) {
    let bad = 0;
    for (let i = 0; i < 90; i++) {
        check(bot); const what = seen(); if (what) return what; if (i % 4 === 0) await waterNear(bot); const me = bot.entity.position, far = Math.hypot(x - me.x, z - me.z); if (far < 12) return true;
        for (let t = 0; t < 100 && inBath(bot); t++) await sleep(100);
        alarm.delete(bot); const flees = bot.health < 7 && bot.entity.isInWater; /* no wall can be built at sea: on, and away */ if (!flees && await clearWay(bot)) { i--; continue; } if (bot.health < 13 && !bot.entity.isInWater) { await heal(bot, 18); alarm.delete(bot); }
        if (bot.food < 15 && amount(bagOf(bot), 'food')) await skills.eatToHeal(bot).catch(() => {});
        const step = Math.min(far, bad ? 28 : 56), turn = bad ? (bad % 2 ? 1 : -1) * Math.min(1.9, 0.5 * Math.ceil(bad / 2)) : 0, to = Math.atan2(z - me.z, x - me.x) + turn, gx = Math.round(me.x + Math.cos(to) * step), gz = Math.round(me.z + Math.sin(to) * step);
        await walk(bot, new Overland(gx, gz, 5), 1); if (alarm.has(bot)) continue;
        if (flat(bot.entity.position, me) < 8) { if (++bad > 14) return false; } else bad = Math.max(0, bad - 1);
        if (i % 5 === 0) console.log(`[end] under way at ${cellOf(bot)}, ${Math.round(far)} blocks to go, health ${Math.round(bot.health)}`);
    }
    return false;
}
/** Follows the eyes until the portal room is in view. */
async function findRing(bot) {
    const seen = () => ring(bot); let found = seen(); const told = known(bot).stronghold;
    if (!found && told) { await travel(bot, told.x, told.z, seen); found = seen(); }
    const guess = known(bot).lines; if (!found && guess) { console.log(`[end] to where the lines met before: ${guess.x}, ${guess.z}`); await travel(bot, guess.x, guess.z, seen); found = seen(); } // every throw may cost an eye
    // the lines of earlier throws are kept: after a restart nobody has to throw them again
    const ways = (known(bot).throws ?? []).map(w => ({ ...w })); let turned = false; if (ways.length) console.log(`[end] ${ways.length} throws remembered`);
    for (let i = 0; i < 14 && !found; i++) {
        // at sea every eye thrown is an eye lost: on as before until there is ground, or to the nearest shore in view
        const afloat = () => bot.entity.isInWater || /water|ice|kelp/.test(name(bot, cellOf(bot).offset(0, -1, 0)));
        if (afloat()) { const back = ways.at(-1), shore = land(bot, bot.entity.position); console.log(`[end] at sea at ${cellOf(bot)}: ${shore ? `to the shore at ${shore}` : 'on until there is land'}`); if (shore) { await travel(bot, shore.x, shore.z, seen); if (afloat()) await guarded(bot, () => walk(bot, new pf.goals.GoalNear(shore.x, shore.y, shore.z, 2), 2)); }
            for (let k = 0; k < 14 && afloat() && !seen(); k++) { const me = bot.entity.position; await travel(bot, me.x + (back?.dx ?? 1) * 60, me.z + (back?.dz ?? 0) * 60, () => seen() || (k && !afloat() ? true : null)); } found = seen(); if (found) break; }
        const way = await throwEye(bot); if (!way) { const p = bot.entity.position; await travel(bot, p.x + 30, p.z + 10, seen); found = seen(); continue; }
        // out over the sea, and far from home: the drowned live there. From home the eyes may well lead to another stronghold
        const home = bot.spawnPoint, wide = [16, 32, 48, 64, 80, 96].map(k => { for (let y = 75; y > 55; y--) { const b = bot.blockAt(new Vec3(way.x + way.dx * k, y, way.z + way.dz * k).floored(), false); if (!b) return null; if (/water|ice|kelp/.test(b.name)) return true; if (b.boundingBox === 'block') return false; } return false; }).filter(v => v !== null), wet = wide.filter(Boolean).length;
        const sure = ways.length && meet([...ways.slice(-3), way]); // it knows where to: the sea is no reason to turn round
        if (sure && wet / (wide.length || 1) >= 0.5) console.log(`[end] sea ahead (${wet} of ${wide.length}), but it knows the place: ${Math.round(sure.x)}, ${Math.round(sure.z)}`);
        if (!sure && !turned && !way.down && home && wide.length > 2 && wet / wide.length >= 0.5 && flat(home, bot.entity.position) > 300) { turned = true; ways.length = 0; console.log(`[end] the eye points out to sea (${wet} of ${wide.length}): back home first, ${Math.round(flat(home, bot.entity.position))} blocks`); await travel(bot, home.x, home.z, seen); found = seen(); continue; }
        ways.push(way); remember(bot, { throws: ways.slice(-4).map(w => ({ x: w.x, z: w.z, dx: w.dx, dz: w.dz })) }); const spot = ways.length > 1 && meet(ways.slice(-4)), me = bot.entity.position; let to;
        if (way.down) to = { x: way.x + way.dx * 60, z: way.z + way.dz * 60 };
        else if (spot) { const far = Math.min(flat(spot, me), 4000); console.log(`[end] the lines meet near ${Math.round(spot.x)}, ${Math.round(spot.z)}, ${Math.round(far)} blocks away`); const [u, v] = ways.slice(-2), wide = Math.abs(u.dx * v.dz - u.dz * v.dx) > 0.12, part = far > 350 && !wide ? 0.7 : 1; if (wide) remember(bot, { lines: { x: Math.round(spot.x), z: Math.round(spot.z) } }); to = { x: me.x + (spot.x - me.x) * part * far / flat(spot, me), z: me.z + (spot.z - me.z) * part * far / flat(spot, me) }; }
        else { const turn = 0.6, c = Math.cos(turn), s = Math.sin(turn); to = { x: me.x + (way.dx * c - way.dz * s) * 260, z: me.z + (way.dx * s + way.dz * c) * 260 }; } // first a stretch at a slant, for a second line
        await travel(bot, to.x, to.z, seen); found = seen();
    }
    if (!found) throw new CannotGet('did not find the stronghold with these throws');
    remember(bot, { stronghold: found.middle }); console.log(`[end] portal room at ${found.middle}`); return found;
}
const eyeIn = (bot, p) => bot.blockAt(p)?.getProperties?.().eye === true || String(bot.blockAt(p)?.getProperties?.().eye) === 'true';
/** Into the End: finds the stronghold, digs to the portal room, fills the frames and steps in. */
/** The dry ground nearest to a place, with a little weight on the way there. */
function land(bot, to) {
    let best = null; const me = bot.entity.position;
    for (let x = -96; x <= 96; x += 4) for (let z = -96; z <= 96; z += 4) for (let y = 100; y >= 56; y--) {
        const p = new Vec3(to.x + x, y, to.z + z), b = bot.blockAt(p, false); if (!b) break; if (/water|lava|ice|kelp|seagrass/.test(b.name)) break; if (b.boundingBox !== 'block' || /leaves|log|bamboo/.test(b.name)) continue;
        const cost = Math.hypot(x, z) + flat(p, me) * 0.3; if (y >= 61 && (!best || cost < best.cost) && [[4, 0], [-4, 0], [0, 4], [0, -4]].every(([i, k]) => !/water|lava/.test(bot.blockAt(p.offset(i, 0, k), false)?.name ?? ''))) best = { cost, p: p.offset(0, 1, 0) }; break;
    }
    return best?.p ?? null;
}
export async function enterEnd(bot) {
    if (inEnd(bot)) return; for (const mode of REFLEXES) bot.modes.pause?.(mode); eyesDown(bot);
    if (inNether(bot)) await leaveNether(bot);
    // spare pickaxes for the way down and the fight
    const left = bot.inventory.items().filter(i => /_pickaxe$/.test(i.name)).reduce((n, i) => n + Math.max(0, (i.maxDurability ?? 59) - (i.durabilityUsed ?? 0)), 0); console.log(`[end] pickaxes good for ${left} blocks`);
    if (left < 500 && (bagOf(bot).cobblestone ?? 0) >= 9) { await need(bot, 'stick', 4).catch(() => check(bot)); for (let i = 0; i < 2; i++) await skills.craftRecipe(bot, 'stone_pickaxe', 1).catch(() => check(bot)); }
    const { middle, frames } = await findRing(bot), open = () => name(bot, middle) === 'end_portal', empty = () => frames.filter(p => !eyeIn(bot, p));
    // first to the dry land nearest to it, then down: the shorter the way below ground, the less water and caves on it
    if (cellOf(bot).y > 50) {
        const shore = land(bot, middle), me = bot.entity.position; if (shore && flat(me, shore) > 6) { await travel(bot, shore.x, shore.z, () => null); await walk(bot, new pf.goals.GoalNear(shore.x, shore.y, shore.z, 2), 2); }
        bot.goingDown = Date.now() + 1200000; console.log(`[end] digs from ${cellOf(bot)}, nearest land ${shore}, ${Math.round(flat(bot.entity.position, middle))} blocks beside the portal room, on ${name(bot, cellOf(bot).offset(0, -1, 0))}`);
    }
    remember(bot, { missing: empty().length }); console.log(`[end] the portal needs ${empty().length} eyes, ${amount(bagOf(bot), 'ender_eye')} in the bag`);
    // the room lies below the sea: down on dry land first, then level through the rock under the water
    if (flat(bot.entity.position, middle) > 12 && cellOf(bot).y > middle.y + 12) await downStair(bot, middle.y + 2);
    // where the other one's shaft gapes it goes no further: aside through the rock, and a stair of its own
    const far = () => cellOf(bot).distanceTo(middle), stalls = () => { let best = far(), since = Date.now(); return () => { if (far() < best - 1.5) { best = far(); since = Date.now(); } return Date.now() - since > 30000 ? 'stuck' : null; }; };
    for (let i = 0; i < 4 && far() > 14 && cellOf(bot).y > middle.y + 8; i++) {
        await tunnel(bot, middle, 7, stalls()); check(bot); if (far() <= 14 || cellOf(bot).y <= middle.y + 8) break;
        const side = SIDES[(i + 1) % 4], c = cellOf(bot), to = new Vec3(middle.x + side.x * 15, c.y, middle.z + side.z * 15); console.log(`[end] no way down at ${c}: aside to ${to}, and down from there`);
        await tunnel(bot, to, 2, (t => () => Date.now() - t > 90000 ? 'enough' : null)(Date.now())); check(bot); await downStair(bot, middle.y + 2); check(bot); console.log(`[end] the stair led to ${cellOf(bot)}`);
    }
    if (far() > 9) { if (!await tunnel(bot, middle, 7) && far() > 14) throw new CannotGet('could not dig down to the portal room'); }
    // silverfish come out of this cage without end
    const cage = sight(bot, 'spawner', 6).find(p => p.distanceTo(middle) < 14);
    if (cage) { await tunnel(bot, cage, 2, () => cage.distanceTo(bot.entity.position) < 3.8, 40); const b = bot.blockAt(cage); if (b?.name === 'spawner' && cage.distanceTo(bot.entity.position) < 5) { const pick = bot.inventory.items().find(i => /_pickaxe$/.test(i.name)); if (pick) await bot.equip(pick, 'hand'); await bot.dig(b, true).catch(error => console.log(`[end] cage: ${error.message}`)); } }
    // once around the ring, one step outside of it, on ground it lays itself; from there every frame is in reach
    const loop = []; for (let k = -3; k < 3; k++) loop.push([k, -3]); for (let k = -3; k < 3; k++) loop.push([3, k]); for (let k = 3; k > -3; k--) loop.push([k, 3]); for (let k = 3; k > -3; k--) loop.push([-3, k]);
    const cells = loop.map(([x, z]) => middle.offset(x, 0, z)), start = cells.map((p, i) => [p.distanceTo(bot.entity.position), i]).sort((x, y) => x[0] - y[0])[0][1];
    await tunnel(bot, cells[start], 0, undefined, 50);
    const fill = async () => {
        for (const p of empty()) {
            if (bot.entity.position.offset(0, 1.62, 0).distanceTo(p.offset(0.5, 0.8, 0.5)) > 4) continue;
            const eye = bot.inventory.items().find(i => i.name === 'ender_eye'); if (!eye) { remember(bot, { missing: empty().length }); throw new CannotGet(`the portal needs ${empty().length} more ender eyes`); }
            await bot.equip(eye, 'hand'); await bot.lookAt(p.offset(0.5, 0.81, 0.5), true); await Promise.race([sleep(1500), bot.activateBlock(bot.blockAt(p), new Vec3(0, 1, 0), new Vec3(0.5, 0.81, 0.5))]).catch(() => {}); await sleep(300); check(bot);
            console.log(`[end] eye into ${p}: ${eyeIn(bot, p)}, ${empty().length} empty`);
        }
    };
    for (let k = 0, i = start, wrong = 0; k < 30 && empty().length && !open(); k++) {
        await fill(); if (!empty().length) break; const next = cells[(i + 1) % 24], c = cellOf(bot), d = next.minus(c);
        if (Math.abs(d.x) + Math.abs(d.z) === 1 && await stride(bot, new Vec3(d.x, 0, d.z), Math.sign(d.y))) { i++; continue; }
        if (d.x || d.z) { console.log(`[end] no step from ${c} to ${next}`); if (!await tunnel(bot, next, 0, undefined, 12) && ++wrong > 6) break; } i++;
    }
    for (let i = 0; i < 10 && !open(); i++) await sleep(200);
    if (!open()) throw new CannotGet(`the portal is not open, ${empty().length} frames are empty`);
    remember(bot, { open: true }); await together(bot, middle); await mask(bot); await jumpIn(bot, middle); // the other AI needs no eyes of its own then
}
/** Two against the dragon: whoever is at the open portal first waits for the other AI. Alone in the world, or with the other one through already, it goes at once. */
async function together(bot, middle, most = 90) {
    const mates = () => { try { return convoManager.getInGameAgents().filter(n => n !== bot.username); } catch { return []; } }, begin = Date.now(), here = n => { const p = bot.players[n]?.entity?.position; return p && p.distanceTo(middle) < 24; };
    const through = n => !!known(bot)[`end_${n}`]; /* it is in there, or was slain in there and needs an hour for new gear: no use waiting */ if (!mates().length || mates().some(through)) return; console.log(`[end] the portal is open; waits here for ${mates().join(', ')}`); skills.log(bot, 'The End portal is open. Waiting beside it for the other one.');
    let there = Date.now(); // a restart of the other's program takes it out of the game for a few seconds: one went in alone at that
    for (let i = 0; Date.now() - begin < most * 60000; i++) {
        check(bot); if (mates().length) there = Date.now(); if (Date.now() - there > 180000 || mates().some(n => here(n) || through(n))) break; await wary(bot); if (bot.health < 14) await heal(bot).catch(() => check(bot)); await sleep(500);
    }
    console.log(`[end] waited ${Math.round((Date.now() - begin) / 60000)} min, ${mates().filter(here).join(', ') || 'nobody'} is here: now into the End`);
}
/** Over the frame and into the portal. */
async function jumpIn(bot, middle) {
    for (let i = 0; i < 4 && !inEnd(bot); i++) {
        const at = cellOf(bot), dx = Math.abs(at.x - middle.x), dz = Math.abs(at.z - middle.z); if (i || at.y !== middle.y || Math.max(dx, dz) !== 3 || Math.min(dx, dz) > 1) { console.log(`[end] at ${at}, to the middle of a side`); const side = [...SIDES].sort((a, b) => middle.plus(a.scaled(3)).distanceTo(bot.entity.position) - middle.plus(b.scaled(3)).distanceTo(bot.entity.position))[i % 4]; await tunnel(bot, middle.plus(side.scaled(3)), 0, undefined, 50); }
        for (const p of [cellOf(bot).offset(0, 2, 0)]) if (solid(bot, p)) await clear(bot, p);
        for (const end = Date.now() + 5000; Date.now() < end && !inEnd(bot);) { check(bot); await bot.lookAt(middle.offset(0.5, 1.2, 0.5), true); bot.setControlState('forward', true); bot.setControlState('jump', cellOf(bot).y <= middle.y && flat(bot.entity.position, middle.offset(0.5, 0, 0.5)) > 1.6); await sleep(50); }
        bot.clearControlStates();
    }
    if (!inEnd(bot)) throw new CannotGet('could not get into the portal'); for (let t = 0; t < 40 && !solid(bot, cellOf(bot).offset(0, -1, 0)); t++) await sleep(250);
    remember(bot, { [`end_${bot.username}`]: Date.now() }); console.log(`[end] in the End at ${cellOf(bot)}, health ${Math.round(bot.health)}`); skills.log(bot, 'You are in the End now. The Ender Dragon is here.');
}
