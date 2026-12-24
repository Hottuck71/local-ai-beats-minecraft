// Mindcraft CE add-on: the fight against the Ender Dragon. Used by getItem in route.js (item: dragon).
// Order of the fight: over to the island, shoot the crystals on the pillars, strike the head whenever the dragon sits on the fountain.
// Edit this file in the modules folder, not the copy in extra_modules.
import pf from 'mineflayer-pathfinder';
import { Vec3 } from 'vec3';
import { cellOf, solid } from './survive_night.js';
import * as skills from '../src/agent/library/skills.js';
import { filler, name, put, sleep } from './nether.js';
import { alarmOff, angryNear, blocks, clear, eyesDown, heal, mask, masked, shieldUp, sight, siege, sword, tunnel } from './nether_hunt.js';
import { CannotGet, SIDES, alarm, amount, bagOf, check, keepDigging, walk } from './route.js';

const REFLEXES = ['self_preservation', 'self_defense', 'cowardice', 'aggression', 'unstuck', 'idle_staring', 'hunting', 'elbow_room', 'item_collecting', 'torch_placing'];
const flat = (a, b) => Math.hypot(a.x - b.x, a.z - b.z), all = (bot, kind) => Object.values(bot.entities).filter(e => e.name === kind && e.isValid !== false);
const dragon = bot => all(bot, 'ender_dragon')[0], life = e => Number(e?.metadata?.[9] ?? 200), phase = e => Number(e?.metadata?.[16] ?? 0);
const SITS = [5, 6, 7], DYING = 9; // flaming, looking about, roaring
/** Head of a sitting dragon: it looks along its own back, so to speak, 6.5 blocks from its middle. */
const headOf = e => e.position.offset(Math.sin(e.yaw) * 6.5, -0.5, Math.cos(e.yaw) * 6.5);
/** The ground at x z: end stone with room to stand, or null. */
function ground(bot, x, z) { for (let y = 78; y > 45; y--) { const p = new Vec3(x, y, z); if (solid(bot, p)) return /end_stone/.test(name(bot, p)) && !solid(bot, p.offset(0, 1, 0)) && !solid(bot, p.offset(0, 2, 0)) ? p.offset(0, 1, 0) : null; } return null; }

/** Where an arrow with a full draw is after each tick: how far along the ground, how high. */
function curve(pitch, until) { const out = [[0, 0]]; let x = 0, y = 0, vx = 3 * Math.cos(pitch), vy = 3 * Math.sin(pitch); for (let t = 0; t < 110 && x < until + 2; t++) { x += vx; y += vy; vx *= 0.99; vy = vy * 0.99 - 0.05; out.push([x, y]); if (y < -40) break; } return out; }
/** Nothing in the way between here and the box, along this curve? */
function clearWay(bot, from, yaw, path, box, half) {
    const sx = -Math.sin(yaw), cz = -Math.cos(yaw), far = Math.hypot(box.x - from.x, box.z - from.z) - half;
    for (let i = 1; i < path.length; i++) { const [x0, y0] = path[i - 1], [x1, y1] = path[i], n = Math.max(1, Math.ceil(Math.hypot(x1 - x0, y1 - y0) / 0.8)); for (let k = 1; k <= n; k++) { const x = x0 + (x1 - x0) * k / n; if (x >= far) return true; if (solid(bot, from.offset(sx * x, y0 + (y1 - y0) * k / n, cz * x).floored())) return false; } }
    return true;
}
/** The angle for a hit, or null: the lowest one with a free way. Sums first, blocks are only looked at for shots that would hit. */
function angle(bot, from, box, half = 0.8, step = 0.005) {
    const yaw = Math.atan2(-(box.x - from.x), -(box.z - from.z)), far = Math.hypot(box.x - from.x, box.z - from.z), up = box.y - from.y; let run = null;
    const hits = pitch => { const path = curve(pitch, far); for (let i = 1; i < path.length; i++) if (path[i][0] >= far) { const [x0, y0] = path[i - 1], [x1, y1] = path[i], y = y0 + (y1 - y0) * (far - x0) / (x1 - x0); return Math.abs(y - up) < half && path; } return null; };
    const ranges = []; for (let pitch = -0.4; pitch < 1.5; pitch += step) { if (hits(pitch)) { if (!run) ranges.push(run = [pitch, pitch]); run[1] = pitch; } else run = null; }
    for (const [low, high] of ranges) { const pitch = (low + high) / 2, path = hits(pitch); if (path && clearWay(bot, from, yaw, path, box, half)) return { yaw, pitch }; }
    return null;
}
const arrows = bot => amount(bagOf(bot), 'arrow'), eye = p => p.offset(0, 1.52, 0);
/** Waits, but not in the dragon's breath. False when that cut it short. */
async function wait(bot, ms, until = () => false) { for (const end = Date.now() + ms; Date.now() < end && !until();) { if (inCloud(bot, bot.entity.position) || (phase(dragon(bot)) === 8 && Date.now() - (fled.get(bot) ?? 0) > 4000)) return false; await sleep(40); } return true; }
/** One arrow with a full draw. */
async function shoot(bot, at, off = 0) {
    const bow = bot.inventory.items().find(i => i.name === 'bow'); if (!bow || !arrows(bot)) return false;
    bot.pathfinder.setGoal(null); bot.clearControlStates(); if (bot.heldItem?.name !== 'bow') await bot.equip(bow, 'hand');
    await bot.look(at.yaw, at.pitch + off, true); bot.activateItem(); if (!await wait(bot, 1150)) { await bot.equip(bot.inventory.items().find(i => i.name !== 'bow') ?? bow, 'hand').catch(() => {}); return false; } await bot.look(at.yaw, at.pitch + off, true); await sleep(60); bot.deactivateItem(); await sleep(120); return true;
}
/** Into the ground: three down, closed above. The dragon can't break end stone. */
/** Waits until it has dropped below y and stands: a dig in mid-air takes five times as long. */
const landed = async (bot, y) => { for (let t = 0; t < 30 && (bot.entity.position.y > y - 0.95 || !bot.entity.onGround); t++) await sleep(20); };
/** Straight down out of the breath: a cloud is only half a block high. */
async function sink(bot, n = 3) {
    const had = Math.round(bot.health), from = cellOf(bot).y; for (let k = 0; k < n && inCloud(bot, bot.entity.position); k++) { check(bot); const c = cellOf(bot); if (![1, 2].every(i => solid(bot, c.offset(0, -i, 0)))) break; await clear(bot, c.offset(0, -1, 0)); await landed(bot, c.y); }
    console.log(`[dragon] breath in the hole: ${from - cellOf(bot).y} deeper, ${inCloud(bot, bot.entity.position) ? 'still in it' : 'out of it'}, health ${had} -> ${Math.round(bot.health)}`); return !inCloud(bot, bot.entity.position);
}
const inHole = bot => { const c = cellOf(bot); return SIDES.every(x => solid(bot, c.plus(x).offset(0, 2, 0))); }; // rock all round above its head
/** Waits and heals at the bottom of its hole with one block overhead; breath nearby goes through rock, so it stays ready to dig on. */
async function rest(bot, enough, wait, most = 90000) {
    const lid = cellOf(bot).offset(0, 2, 0); if (!solid(bot, lid) && filler(bot)) await Promise.race([sleep(1500), put(bot, lid, filler(bot).name, 1)]).catch(() => { check(bot); });
    const had = Math.round(bot.health), begin = Date.now(), close = () => clouds(bot).some(x => flat(x.p, bot.entity.position) < 11 && Math.abs(x.p.y - bot.entity.position.y) < 4) || all(bot, 'dragon_fireball').length;
    while (Date.now() - begin < most && (wait() || bot.health < enough) && !inCloud(bot, bot.entity.position)) {
        check(bot); if (!wait() && bot.food < 18 && !amount(bagOf(bot), 'food')) break;
        if (bot.food < 20 && amount(bagOf(bot), 'food') && !close()) await skills.eatToHeal(bot).catch(() => {}); await sleep(50);
    }
    console.log(`[dragon] rested ${Math.round((Date.now() - begin) / 1000)} s at ${cellOf(bot)}, lid ${solid(bot, lid)}, health ${had} -> ${Math.round(bot.health)}${inCloud(bot, bot.entity.position) ? ', breath' : ''}`);
}
/** New blocks out of the walls of its hole; only where there is more rock behind, so that it stays closed. */
async function stock(bot, enough = 90) {
    const had = blocks(bot); if (had >= enough) return; const c = cellOf(bot), all6 = [...SIDES, new Vec3(0, 1, 0), new Vec3(0, -1, 0)];
    for (const side of SIDES) for (const up of [0, 1]) { const p = c.plus(side).offset(0, up, 0); check(bot); if (inCloud(bot, bot.entity.position)) return; if (solid(bot, p) && all6.every(x => { const q = p.plus(x); return solid(bot, q) || q.equals(c) || q.equals(c.offset(0, 1, 0)) || q.equals(p.offset(0, up ? -1 : 1, 0)); })) await clear(bot, p); }
    // what it dug out lies in the gaps beside it
    for (const side of SIDES) if (!solid(bot, c.plus(side))) { await run(bot, c.plus(side).offset(0.5, 0, 0.5), 500, 0.35); await run(bot, c.offset(0.5, 0, 0.5), 700, 0.2); }
    console.log(`[dragon] blocks from the walls of its hole: ${had} -> ${blocks(bot)}`);
}
async function burrow(bot, wait = () => false) {
    for (let i = 0; i < 8 && inCloud(bot, bot.entity.position); i++) { check(bot); if (await outOfCloud(bot)) break; }
    // a place where three blocks down there is rock on every side, no breath above and nobody near
    const site = p => Math.hypot(p.x, p.z) > 13 && [1, 2, 3, 4, 5, 6, 7].every(k => solid(bot, p.offset(0, -k, 0))) && SIDES.every(x => [1, 2, 3, 4, 5].every(k => solid(bot, p.plus(x).offset(0, -k, 0)))) && !inCloud(bot, p.offset(0.5, 0, 0.5), 1.5) && !['enderman'].some(k => all(bot, k).some(e => e.position.distanceTo(p.offset(0.5, 0, 0.5)) < 3));
    for (let i = 0; i < 3 && !site(cellOf(bot)); i++) { const spot = around(bot, 22, 2600, p => site(p)).hit; if (!spot?.from) break; await follow(bot, spot, spot.n * 280 + 1000, () => inCloud(bot, bot.entity.position)); if (inCloud(bot, bot.entity.position)) await outOfCloud(bot); }
    const c = cellOf(bot), deep = site(c); bot.pathfinder.setGoal(null); bot.clearControlStates(); bot.deactivateItem(); if (!deep) await downTower(bot); await sleep(100); console.log(`[dragon] no good place for a hole near ${c}`);
    const mid = c.offset(0.5, 0, 0.5); if (deep) await run(bot, mid, 700, 0.15);
    if (deep) for (let k = 1; k <= 5 && !(inCloud(bot, bot.entity.position) && k < 2); k++) { await clear(bot, c.offset(0, -k, 0)); await landed(bot, c.y - k + 1); if (bot.entity.position.y > c.y - k + 0.5) { await run(bot, mid, 700, 0.12); await landed(bot, c.y - k + 1); if (bot.entity.position.y > c.y - k + 0.5) { console.log(`[dragon] did not drop into its hole: at ${bot.entity.position}, hole ${c}, ${k} deep`); break; } } }
    if (deep && cellOf(bot).y < c.y - 2 && inHole(bot)) await stock(bot);
    for (let i = 0; i < 3; i++) { if (inCloud(bot, bot.entity.position) && !(inHole(bot) && await sink(bot))) break; await (inHole(bot) ? rest(bot, 19, wait) : heal(bot, 19, wait, 90000)); alarmOff(bot); if (!inCloud(bot, bot.entity.position)) break; }
    if (inCloud(bot, bot.entity.position)) { await rise(bot, c.y); return; } // nothing for it but out
    // the breath may lie over the hole by now: down here it does nothing
    const above = () => clouds(bot).some(x => flat(x.p, bot.entity.position) < x.r + 1.5 && x.p.y > bot.entity.position.y - 1 && x.p.y < bot.entity.position.y + 8); if (cellOf(bot).y < c.y - 1) for (const end = Date.now() + 45000; Date.now() < end && above() && !inCloud(bot, bot.entity.position);) { check(bot); await sleep(200); }
    // never up into the dragon itself
    const over = () => { const d = dragon(bot); return d && phase(d) !== DYING && flat(d.position, bot.entity.position) < 11 && d.position.y - bot.entity.position.y < 20; }; if (over()) { const begin = Date.now(); while (over() && Date.now() - begin < 60000 && !inCloud(bot, bot.entity.position)) { check(bot); await sleep(100); } console.log(`[dragon] waited ${Math.round((Date.now() - begin) / 1000)} s below, the dragon was above`); }
    if (cellOf(bot).y < c.y && blocks(bot) < c.y - cellOf(bot).y + 2) await stock(bot, 12);
    const up = await rise(bot, c.y); if (up) await outOfPit(bot); console.log(`[dragon] healed below ground, ${up ? 'up again' : 'still down'} at ${cellOf(bot)}`); alarmOff(bot);
}
/** In a pit it cannot walk out of: up on blocks of its own until there is ground to walk on. */
async function outOfPit(bot) {
    const room = () => around(bot, 14, 500).length, was = cellOf(bot), n = room(); if (n >= 40 || !bot.entity.onGround || clouds(bot).some(c => flat(c.p, bot.entity.position) < c.r + 6)) return false;
    if (SIDES.filter(x => [0, 1].some(k => solid(bot, was.plus(x).offset(0, k, 0)))).length < 2) return downTower(bot); // no walls: this is no pit but the top of a tower
    for (let i = 0; i < 6 && room() < 40; i++) { check(bot); if (inCloud(bot, bot.entity.position.offset(0, 1, 0)) || !await rise(bot, cellOf(bot).y + 1)) break; }
    console.log(`[dragon] in a pit of ${n} places: from ${was} up to ${cellOf(bot)}, ${room()} places now`); return cellOf(bot).y > was.y;
}
const clouds = bot => all(bot, 'area_effect_cloud').map(e => ({ p: e.position, r: Number(e.metadata?.[8] ?? 3) + 0.8 }));
const inCloud = (bot, p, more = 0) => clouds(bot).some(c => flat(c.p, p) < c.r + more && c.p.y - p.y < 1.95 && c.p.y - p.y > -1.2); // a cloud is half a block high: three blocks down it does nothing
const DIAG = [[1, 1], [1, -1], [-1, 1], [-1, -1]].map(([x, z]) => new Vec3(x, 0, z));
/** Every cell within `far` steps that can be walked to from here, the nearest first; `from` leads back. */
function around(bot, far = 13, most = 2500, found = () => false, bar = 0) {
    const known = new Map(), full = p => { const k = `${p.x},${p.y},${p.z}`; let v = known.get(k); if (v === undefined) known.set(k, v = solid(bot, p)); return v; };
    const free = p => !full(p) && !full(p.offset(0, 1, 0)), stands = p => free(p) && full(p.offset(0, -1, 0)), start = cellOf(bot), list = [{ p: start, n: 0, from: null }], seen = new Set([String(start)]), foul = inCloud(bot, bot.entity.position) ? [] : clouds(bot), bad = p => foul.some(c => Math.hypot(c.p.x - p.x - 0.5, c.p.z - p.z - 0.5) < c.r + 0.4 && c.p.y - p.y < 1.95 && c.p.y - p.y > -1.2); // no way leads through breath, unless it stands in it
    for (let i = 0; i < list.length && i < most; i++) {
        const here = list[i]; if (found(here.p)) { list.hit = here; break; } if (here.n >= far) continue; const add = (p, n) => { const k = String(p); if (!seen.has(k) && !(foul.length && bad(p)) && !(bar && Math.hypot(p.x, p.z) < bar)) { seen.add(k); list.push({ p, n, from: here }); } };
        for (const d of SIDES) { const q = here.p.plus(d); if (free(q)) { for (let k = 0; k <= 3; k++) if (full(q.offset(0, -k - 1, 0))) { add(q.offset(0, -k, 0), here.n + 1); break; } } else if (stands(q.offset(0, 1, 0)) && !full(here.p.offset(0, 2, 0))) add(q.offset(0, 1, 0), here.n + 1.3); }
        for (const d of DIAG) { const q = here.p.plus(d); if (stands(q) && free(here.p.offset(d.x, 0, 0)) && free(here.p.offset(0, 0, d.z))) add(q, here.n + 1.4); }
    }
    return list;
}
/** Along such a way for a while. `stop` ends it early. */
async function follow(bot, to, ms, stop = () => false) {
    const way = []; for (let c = to; c?.from; c = c.from) way.unshift(c.p); const end = Date.now() + ms;
    for (const p of way) { if (stop()) return true; while (Date.now() < end && flat(p.offset(0.5, 0, 0.5), bot.entity.position) > 0.45) { if (!await run(bot, p.offset(0.5, 0, 0.5), Math.min(500, end - Date.now()), 0.45, true) && Date.now() < end) { const c = cellOf(bot); if (!way.some(q => q.distanceTo(c) < 1.8)) return false; } if (stop()) return true; } if (Date.now() >= end) return false; }
    return true;
}
/** To a cell further off. The pathfinder of the game add-on thinks for seconds while the bot stands still: here that kills. */
const trekking = new WeakSet();
async function trek(bot, to, near = 0) { trekking.add(bot); try { return await trekOn(bot, to, near); } finally { trekking.delete(bot); } }
async function trekOn(bot, to, near) {
    for (let i = 0; i < 4; i++) {
        check(bot); if (alarm.has(bot)) return false; const there = p => Math.abs(p.x - to.x) <= near && Math.abs(p.z - to.z) <= near && Math.abs(p.y - to.y) <= Math.max(near, 0); if (there(cellOf(bot))) return true;
        const began = Date.now(), me = cellOf(bot), bar = Math.min(18, Math.hypot(me.x, me.z) - 1, Math.hypot(to.x, to.z) - 1), list = around(bot, 95, 14000, there, bar), best = list.hit ?? [...list].sort((a, b) => a.p.distanceTo(to) - b.p.distanceTo(to))[0], took = Date.now() - began; if (took > 250) console.log(`[dragon] route to ${to} took ${took} ms, ${list.length} places`);
        if (!list.hit && best.p.distanceTo(to) > me.distanceTo(to) - 3) return walk(bot, new pf.goals.GoalNear(to.x, to.y, to.z, near), 1); // over a gap or up a wall: only that one can dig and build
        await follow(bot, best, best.n * 280 + 2000, () => alarm.has(bot) || inCloud(bot, bot.entity.position));
    }
    return false;
}
/** Towards a place: straight when nothing is in the way, round it otherwise. */
async function go(bot, to, ms, near = 0.6) {
    const from = bot.entity.position.clone(), goal = flat(to, from); if (goal < near) return true; if (await run(bot, to, Math.min(ms, 250), near)) return true; if (flat(from, bot.entity.position) > 0.5) return false;
    const best = around(bot, 24).map(c => [flat(c.p.offset(0.5, 0, 0.5), to) + c.n * 0.05, c]).sort((a, b) => a[0] - b[0])[0][1]; if (!best.from) return false;
    return follow(bot, best, Math.max(ms, 1500), () => inCloud(bot, bot.entity.position));
}
/** The shortest way out of the dragon's breath: it takes six health a second and goes through armour. */
const stuckIn = new WeakMap(), balked = new WeakMap(); // first steps that led nowhere a moment ago
/** Up on a tower in its breath no step leads out: down in one leap where that hurts less, or down through the tower. */
async function leap(bot) {
    const c = cellOf(bot), had = Math.round(bot.health), free = p => !solid(bot, p) && !solid(bot, p.offset(0, 1, 0)), spots = [];
    for (let x = -3; x <= 3; x++) for (let z = -3; z <= 3; z++) {
        const far = Math.hypot(x, z); if (!far || far > 3.2) continue; let clear = true; for (let t = 1; t <= 6; t++) if (!free(c.offset(Math.round(x * t / 6), 0, Math.round(z * t / 6)))) clear = false; if (!clear) continue;
        let h = 0; while (h < 16 && !solid(bot, c.offset(x, -h - 1, z))) h++; const p = c.offset(x, -h, z), hurt = Math.max(0, h - 3); if (h < 2 || h > 15 || hurt > bot.health - 3 || inCloud(bot, p.offset(0.5, 0, 0.5), 0.3)) continue; spots.push({ p, h, cost: hurt + far * 0.6 });
    }
    const best = spots.sort((a, b) => a.cost - b.cost)[0]; if (!best) { // straight down through what it stands on
        for (let i = 0; i < 5 && inCloud(bot, bot.entity.position); i++) { check(bot); const at = cellOf(bot); let h = 0; while (h < 12 && !solid(bot, at.offset(0, -h - 2, 0))) h++; if (!solid(bot, at.offset(0, -1, 0)) || h > Math.min(11, bot.health - 2)) break; await clear(bot, at.offset(0, -1, 0)); await landed(bot, at.y); }
    } else {
        const to = best.p.offset(0.5, 0, 0.5); bot.pathfinder.setGoal(null); bot.clearControlStates();
        try { for (const end = Date.now() + 3000; Date.now() < end && !(bot.entity.onGround && bot.entity.position.y < best.p.y + 1.2);) { check(bot); const me = bot.entity.position, d = flat(to, me); await bot.look(Math.atan2(-(to.x - me.x), -(to.z - me.z)), 0, true); bot.setControlState('forward', d > 0.35); bot.setControlState('sprint', d > 1.2); await sleep(30); } } finally { bot.clearControlStates(); }
    }
    console.log(`[dragon] off the tower: from ${c} to ${cellOf(bot)}, ${best ? `a leap of ${best.h}` : 'dug down'}, ${inCloud(bot, bot.entity.position) ? 'still in it' : 'out of the breath'}, health ${had} -> ${Math.round(bot.health)}`); return cellOf(bot).y < c.y;
}
/** On top of a tower there is no ground for a hole, and no step off it: down through the tower itself, or a leap. */
async function downTower(bot) {
    if (around(bot, 14, 500).length >= 60 || !bot.entity.onGround) return false; const from = cellOf(bot);
    for (let i = 0; i < 14 && around(bot, 14, 500).length < 60; i++) { check(bot); const c = cellOf(bot); if (![1, 2].every(k => solid(bot, c.offset(0, -k, 0))) || solid(bot, c.offset(1, 0, 0)) && solid(bot, c.offset(-1, 0, 0)) && solid(bot, c.offset(0, 0, 1)) && solid(bot, c.offset(0, 0, -1))) break; await clear(bot, c.offset(0, -1, 0)); await landed(bot, c.y); if (cellOf(bot).y >= c.y) break; }
    if (around(bot, 14, 500).length < 60 && cellOf(bot).y === from.y) await leap(bot); console.log(`[dragon] down from the tower: ${from} -> ${cellOf(bot)}, health ${Math.round(bot.health)}`); return cellOf(bot).y < from.y;
}
async function outOfCloud(bot) {
    const first = c => { while (c.from?.from) c = c.from; return String(c.p); }, not = balked.get(bot) ?? new Map(); balked.set(bot, not);
    const from = bot.entity.position.clone(), d = dragon(bot), mid = p => p.offset(0.5, 0, 0.5), list = around(bot), ok = list.filter(c => c.from && !(not.get(first(c)) > Date.now()) && !inCloud(bot, mid(c.p), 0.7) && !(d && SITS.includes(phase(d)) && (flat(mid(c.p), d.position) < 8 || flat(mid(c.p), headOf(d)) < 3.5)));
    // in a pit or after a try that led nowhere: down below it, the cloud is only half a block high. One block is enough where only its head is in it
    const low = clouds(bot).filter(x => flat(x.p, from) < x.r + 0.5).sort((x, y) => x.p.y - y.p.y)[0], near = ok.length ? Math.min(...ok.map(x => x.n)) : 99, deep = low ? Math.ceil(from.y + 1.95 - low.p.y) : 9;
    if (deep <= 3 && (near > (deep <= 1 ? 2 : 5) || Date.now() - (stuckIn.get(bot) ?? 0) < 4000) && [1, 2, 3].slice(0, deep + 1).every(i => solid(bot, cellOf(bot).offset(0, -i, 0)))) {
        await run(bot, mid(cellOf(bot)), 200, 0.12, true); if (await sink(bot, deep)) return true;
    }
    // it still grows: a place some way outside it, not on its rim
    if (!ok.length && list.length < 60 && await leap(bot)) return !inCloud(bot, bot.entity.position);
    const wide = ok.filter(c => !inCloud(bot, mid(c.p), 2.2));
    if (ok.length) { const best = (wide.length ? wide : ok).sort((x, y) => x.n - y.n)[0]; await follow(bot, best, 1500); if (inCloud(bot, bot.entity.position) && flat(from, bot.entity.position) < 1.6) not.set(first(best), Date.now() + 6000); }
    else { // shut in: through the wall on the side away from its middle
        const c = cellOf(bot), cloud = clouds(bot).sort((x, y) => flat(x.p, from) - flat(y.p, from))[0], side = [...SIDES].sort((x, y) => flat(from.plus(y), cloud?.p ?? from) - flat(from.plus(x), cloud?.p ?? from))[0];
        await clear(bot, c.plus(side).offset(0, 1, 0)); await clear(bot, c.plus(side)); await run(bot, mid(c.plus(side)), 400, 0.3);
    }
    if (flat(from, bot.entity.position) < 0.2) await sleep(50); if (inCloud(bot, bot.entity.position)) stuckIn.set(bot, Date.now());
    const out = !inCloud(bot, bot.entity.position); console.log(`[dragon] ${out ? 'out of' : 'still in'} its breath, ${ok.length} of ${list.length} places, went ${flat(from, bot.entity.position).toFixed(1)} blocks, health ${Math.round(bot.health)}`); return out;
}
/** It comes past close by: its wings do five, its head ten, and the shield takes both when it is held towards it. */
async function brace(bot) {
    const near = () => { const d = dragon(bot); return d && !SITS.includes(phase(d)) && phase(d) !== DYING && phase(d) !== 4 && d.position.distanceTo(bot.entity.position) < 15 ? d : null; }; if (!near()) return false;
    const had = Math.round(bot.health), begin = Date.now(); bot.pathfinder.setGoal(null); bot.clearControlStates(); bot.deactivateItem(); await sword(bot); await shieldUp(bot, true);
    try { for (let d; Date.now() - begin < 6000 && (d = near()) && !inCloud(bot, bot.entity.position);) { check(bot); await bot.lookAt(d.position.offset(0, 1, 0), true); await sleep(40); } } finally { await shieldUp(bot, false); }
    if (bot.health < had - 1) console.log(`[dragon] behind the shield for ${((Date.now() - begin) / 1000).toFixed(1)} s, health ${had} -> ${Math.round(bot.health)}`); return true;
}
const comesDown = d => phase(d) === 3 && Math.hypot(d.position.x, d.position.z) < 12 && d.position.y < 92;
/** In a covered hole nothing in the air reaches it: there it eats and heals until the dragon sits, or hunts and has to see it. */
async function hide(bot) {
    let flown = false; const had = Math.round(bot.health), begin = Date.now();
    await burrow(bot, () => { const d = dragon(bot); if (!d || phase(d) === DYING) return false; const sits = SITS.includes(phase(d)); if (!sits) flown = true; return !flown || !(sits || phase(d) === 1 || comesDown(d)); });
    console.log(`[dragon] hid for ${Math.round((Date.now() - begin) / 1000)} s, health ${had} -> ${Math.round(bot.health)}, food ${bot.food}, dragon phase ${phase(dragon(bot))}`);
}
/** A charge goes to where the bot stood when it began: off to the side at once, across its line. */
const fled = new WeakMap();
async function dodge(bot) {
    const d = dragon(bot); if (!d || phase(d) !== 8 || Date.now() - (fled.get(bot) ?? 0) < 4000) return false; const me = bot.entity.position.clone(), x = d.position.x - me.x, z = d.position.z - me.z, r = Math.hypot(x, z); if (r < 5 || inHole(bot)) return false;
    fled.set(bot, Date.now()); bot.deactivateItem(); const had = Math.round(bot.health), aside = p => Math.abs((p.x - me.x) * z - (p.z - me.z) * x) / r; // how far off its line
    const best = around(bot, 14, 1500).filter(c => c.from && !inCloud(bot, c.p, 1.5)).sort((a, b) => (aside(b.p) - b.n * 0.3) - (aside(a.p) - a.n * 0.3))[0]; if (!best) return false;
    await follow(bot, best, 2600, () => { const now = dragon(bot); return inCloud(bot, bot.entity.position) || !now || (phase(now) !== 8 && flat(now.position, bot.entity.position) > 12); });
    console.log(`[dragon] it charged from ${Math.round(r)} away: ${aside(bot.entity.position).toFixed(1)} blocks aside, health ${had} -> ${Math.round(bot.health)}`); return true;
}
const clearOff = new WeakMap();
/** What comes before everything else. True when something was done. */
async function danger(bot) {
    check(bot); alarm.delete(bot);
    if (inCloud(bot, bot.entity.position)) { await outOfCloud(bot); return true; }
    if (await dodge(bot) || await brace(bot)) return true;
    const hunts = dragon(bot) && phase(dragon(bot)) === 1 && flat(dragon(bot).position, bot.entity.position) > 25; // it hunts the bot, pass after pass: below ground in time
    if (bot.health < (hunts ? 16 : 13)) { await burrow(bot); return true; }
    // an enderman beside the dragon: away from the dragon first, its wings and head do more than any enderman when it takes off
    const d = dragon(bot), me = bot.entity.position; if (angryNear(bot, 10) && d && (SITS.includes(phase(d)) || phase(d) === 4) && flat(d.position, me) < 19) {
        const last = clearOff.get(bot) ?? { at: 0, n: 0 }; if (Date.now() - last.at > 15000) last.n = 0; last.at = Date.now(); clearOff.set(bot, last);
        if (last.n++ < 8) { const w = Math.atan2(me.z - d.position.z, me.x - d.position.x); if (last.n === 1) console.log(`[dragon] an angry enderman beside the dragon: away from it first, ${flat(d.position, me).toFixed(0)} blocks off, health ${Math.round(bot.health)}`); await go(bot, new Vec3(d.position.x + Math.cos(w) * 25, me.y, d.position.z + Math.sin(w) * 25), 700, 1); return true; }
    }
    if (angryNear(bot, 10)) { await siege(bot); alarmOff(bot); return true; }
    if (bot.food < 17 && amount(bagOf(bot), 'food') && !SITS.includes(phase(dragon(bot)))) { await skills.eatToHeal(bot).catch(() => {}); return true; }
    return false;
}
/** Something overhead or close above beside it that hides the bot from the dragon. */
const covered = (bot, p) => { for (let x = -2; x <= 2; x++) for (let z = -2; z <= 2; z++) for (let y = 2; y <= 6; y++) if (solid(bot, p.offset(x, y, z))) return true; return false; };
/** Runs straight at a place for a while; hops over single blocks and never off an edge. */
async function run(bot, to, ms, near = 0.6, fast = false) {
    try {
        for (const end = Date.now() + ms; Date.now() < end;) {
            check(bot); const me = bot.entity.position, d = flat(to, me); if (d < near) return true;
            const dir = new Vec3((to.x - me.x) / d, 0, (to.z - me.z) / d), next = me.plus(dir.scaled(0.9)).floored(), deep = [1, 2, 3, 4].every(k => !solid(bot, next.offset(0, -k, 0)));
            if (deep) return false; await bot.look(Math.atan2(-dir.x, -dir.z), -0.25, true); bot.setControlState('forward', true); bot.setControlState('sprint', fast || d > 3); bot.setControlState('jump', solid(bot, next) && !solid(bot, next.offset(0, 1, 0))); await sleep(50);
        }
    } finally { bot.clearControlStates(); }
    return flat(to, bot.entity.position) < near;
}
/** A spot on the island from which this crystal can be hit: here if possible, else the nearest. */
async function spotFor(bot, box, bad = []) {
    const me = bot.entity.position; if (flat(me, box) < 60 && !bad.some(b => b.distanceTo(me) < 1.8) && angle(bot, eye(me), box, 0.8)) return cellOf(bot);
    const list = []; for (let r = 14; r <= 42; r += 7) for (let a = 0; a < 16; a++) { const g = ground(bot, Math.round(box.x + Math.cos(a / 8 * Math.PI) * r), Math.round(box.z + Math.sin(a / 8 * Math.PI) * r)); if (g && flat(g, { x: 0, z: 0 }) < 60 && !bad.some(b => b.distanceTo(g) < 1.5)) list.push(g); }
    for (const g of list.sort((a, b) => a.distanceTo(me) - b.distanceTo(me)).slice(0, 40)) { await sleep(1); if (angle(bot, eye(g.offset(0.5, 0, 0.5)), box, 0.7)) return g; }
    return null;
}
/** On a pillar there is no way aside: a charge meets the shield. */
async function steady(bot) {
    const comes = () => { const d = dragon(bot); return d && (phase(d) === 8 || (![1, 4, DYING].includes(phase(d)) && !SITS.includes(phase(d)) && d.position.distanceTo(bot.entity.position) < 14)) ? d : null; }; if (!comes()) return;
    const had = Math.round(bot.health), begin = Date.now(); bot.clearControlStates(); await sword(bot); await shieldUp(bot, true);
    try { for (let d; Date.now() - begin < 7000 && (d = comes());) { check(bot); await bot.lookAt(d.position.offset(0, 1, 0), true); await sleep(40); } } finally { await shieldUp(bot, false); }
    console.log(`[dragon] shield up on the pillar for ${((Date.now() - begin) / 1000).toFixed(1)} s, health ${had} -> ${Math.round(bot.health)}, at ${cellOf(bot)}`);
}
/** Up on its own pillar of blocks. */
async function rise(bot, y) {
    for (let i = 0; i < 90 && cellOf(bot).y < y && filler(bot); i++) {
        check(bot); if (!solid(bot, cellOf(bot).plus(SIDES[0]))) await steady(bot); const c = cellOf(bot); if (solid(bot, c.offset(0, 2, 0))) await clear(bot, c.offset(0, 2, 0)); await bot.equip(filler(bot), 'hand'); await bot.look(bot.entity.yaw, -1.5, true);
        bot.setControlState('jump', true); for (let t = 0; t < 12 && bot.entity.position.y < c.y + 1.05; t++) await sleep(25); bot.setControlState('jump', false);
        const under = bot.blockAt(c.offset(0, -1, 0)); if (under) await Promise.race([sleep(500), bot.placeBlock(under, new Vec3(0, 1, 0))]).catch(() => {}); for (let t = 0; t < 12 && !bot.entity.onGround; t++) await sleep(40);
    }
    return cellOf(bot).y >= y;
}
/** Two of the crystals sit in cages of iron bars: a window has to be cut first, from a pillar beside it. */
async function cutCage(bot, box) {
    const c = box.floored(), out = [...SIDES].sort((a, b) => Math.hypot(c.x + a.x * 6, c.z + a.z * 6) - Math.hypot(c.x + b.x * 6, c.z + b.z * 6)); // the window looks towards the middle of the island: from there it is shot at
    for (const side of out) {
        const g = [4, 5, 6].map(k => ground(bot, c.x + side.x * k, c.z + side.z * k)).find(Boolean); if (!g) continue;
        if (blocks(bot) < c.y - g.y + 6) return false; if (!await trek(bot, g)) continue; // up there one pass of the dragon throws it down: only while that is far away, or sits
        const calm = () => { const d = dragon(bot); return !d || (d.position.distanceTo(bot.entity.position) > 45 && phase(d) === 0); }; // sitting with nobody near, it charges
        for (const end = Date.now() + 60000; Date.now() < end && !(calm() && bot.health >= 18);) { if (await danger(bot)) { if (cellOf(bot).distanceTo(g) > 1) await trek(bot, g); } await sleep(100); }
        console.log(`[dragon] up beside the cage at ${c}, dragon ${Math.round(dragon(bot)?.position.distanceTo(bot.entity.position) ?? 0)} away, phase ${phase(dragon(bot))}`);
        if (!await rise(bot, c.y - 1)) { console.log(`[dragon] did not get up, now at ${cellOf(bot)}`); continue; } const across = new Vec3(side.z, 0, side.x);
        for (const dy of [0, 1, 2, -1]) for (const k of [0, 1, -1]) for (const far of [2, 3]) { await steady(bot); if (cellOf(bot).y < c.y - 3) break; const p = c.plus(side.scaled(far)).plus(across.scaled(k)).offset(0, dy, 0); if (/iron_bars/.test(name(bot, p)) && bot.entity.position.offset(0, 1.62, 0).distanceTo(p.offset(0.5, 0.5, 0.5)) < 4.6) await clear(bot, p); }
        // down again the way it came, block by block, but not into breath that lies at the foot
        const below = () => clouds(bot).some(x => flat(x.p, bot.entity.position) < x.r + 1.2 && x.p.y < bot.entity.position.y + 1 && x.p.y > bot.entity.position.y - 8), until = Date.now() + 50000;
        for (let i = 0; i < 90 && cellOf(bot).y > g.y; i++) { check(bot); await steady(bot); while (below() && Date.now() < until && !inCloud(bot, bot.entity.position)) { check(bot); await sleep(150); } await clear(bot, cellOf(bot).offset(0, -1, 0)); await sleep(250); }
        console.log(`[dragon] cage cut, down again at ${cellOf(bot)}, health ${Math.round(bot.health)}`); return true;
    }
    return false;
}
const lands = d => !!d && (phase(d) === 3 || SITS.includes(phase(d)));
/** The dragon on the fountain: away from it, and no walk that leads past it. True when it had to wait. */
async function keepOff(bot, to = null) {
    const d = dragon(bot); if (!lands(d)) return false; const me = bot.entity.position, r = flat(me, d.position);
    if (r < 20) { const w = Math.atan2(me.z - d.position.z, me.x - d.position.x), g = [0, 0.3, -0.3, 0.6, -0.6].map(k => new Vec3(d.position.x + Math.cos(w + k) * 24, me.y, d.position.z + Math.sin(w + k) * 24)).find(p => !inCloud(bot, p)); if (g) await go(bot, g, 500, 1); return true; }
    if (!to) return false; const x = to.x - me.x, z = to.z - me.z, t = Math.max(0, Math.min(1, ((d.position.x - me.x) * x + (d.position.z - me.z) * z) / (x * x + z * z || 1)));
    if (Math.hypot(me.x + x * t - d.position.x, me.z + z * t - d.position.z) < 20) { await wait(bot, 400); return true; } return false;
}
/** All crystals, nearest first. */
async function crystals(bot, stop = () => false) {
    const tried = new Map(), idle = new Map(), bad = [], left = () => all(bot, 'end_crystal').filter(e => (tried.get(e.id) ?? 0) < 6 && (idle.get(e.id) ?? 0) < 8); // tries with and without a shot
    for (const end = Date.now() + 900000; Date.now() < end && left().length && arrows(bot) && !stop();) {
        await sleep(20); if (await danger(bot) || await keepOff(bot)) continue; const often = e => (tried.get(e.id) ?? 0) + (idle.get(e.id) ?? 0), barred = e => sight(bot, 'iron_bars', 400).some(p => p.distanceTo(e.position) < 5) ? 1 : 0, c = left().sort((a, b) => barred(b) - barred(a) || often(a) - often(b) || flat(a.position, bot.entity.position) - flat(b.position, bot.entity.position))[0], box = c.position.offset(0, 1, 0);
        idle.set(c.id, (idle.get(c.id) ?? 0) + 1); const had = arrows(bot); const caged = sight(bot, 'iron_bars', 400).some(p => p.distanceTo(c.position) < 5), spot = await spotFor(bot, box, bad);
        if (!spot) { console.log(`[dragon] no way to shoot the crystal at ${c.position.floored()}${caged ? ', it is caged' : ''}`); if (caged) await cutCage(bot, box); continue; }
        if (await keepOff(bot, spot)) { idle.set(c.id, idle.get(c.id) - 1); continue; }
        if (cellOf(bot).distanceTo(spot) > 0.5 && !await trek(bot, spot)) { if (alarm.has(bot) || lands(dragon(bot))) idle.set(c.id, idle.get(c.id) - 1); else bad.push(spot); continue; }
        for (let i = 0, breaks = 0; i < 6 && c.isValid && bot.entities[c.id] && !stop(); i++) {
            if (await danger(bot)) { i--; if (++breaks > 6) break; if (cellOf(bot).distanceTo(spot) > 0.5 && !await trek(bot, spot)) break; continue; } // then on with the same crystal
            const at = angle(bot, eye(bot.entity.position), box); if (!at) { bad.push(spot); break; }
            await shoot(bot, at, [0, 0.006, -0.006, 0.014, -0.014, 0.02][i]); await wait(bot, 3000, () => !bot.entities[c.id]);
        }
        if (arrows(bot) < had) { idle.set(c.id, 0); tried.set(c.id, (tried.get(c.id) ?? 0) + 1); }
        console.log(`[dragon] crystal at ${c.position.floored()} ${bot.entities[c.id] ? 'still there' : 'gone'}, ${all(bot, 'end_crystal').length} left, ${arrows(bot)} arrows, health ${Math.round(bot.health)}`);
    }
    return all(bot, 'end_crystal').length;
}
/** From the platform it arrives on to the island. */
async function ashore(bot) {
    // in its covered hole, or on a pillar, it is on the island as well
    if (flat(bot.entity.position, { x: 0, z: 0 }) < 48 && (ground(bot, cellOf(bot).x, cellOf(bot).z) || [1, 2, 3, 4, 5, 6, 7, 8].some(k => name(bot, cellOf(bot).offset(0, -k, 0)) === 'end_stone'))) return;
    const me = cellOf(bot); let to = null; for (let r = Math.round(flat(me, { x: 0, z: 0 })); r > 20 && !to; r--) { const k = r / flat(me, { x: 0, z: 0 }), g = ground(bot, Math.round(me.x * k), Math.round(me.z * k)); if (g && r < flat(me, { x: 0, z: 0 }) - 8 && [6, 12].every(d => ground(bot, Math.round(me.x * (r - d) / flat(me, { x: 0, z: 0 })), Math.round(me.z * (r - d) / flat(me, { x: 0, z: 0 }))))) to = g; }
    console.log(`[dragon] over to the island at ${to}`); if (!to) throw new CannotGet('saw no island'); if (!await tunnel(bot, to, 1)) throw new CannotGet('could not get to the island');
}
export async function killDragon(bot) {
    for (const mode of REFLEXES) bot.modes.pause?.(mode); eyesDown(bot); await sleep(1500); await mask(bot); await ashore(bot);
    for (let i = 0; i < 40 && !dragon(bot); i++) { check(bot); await sleep(500); } if (!dragon(bot)) { if (sight(bot, 'end_portal', 4).length) return true; throw new CannotGet('saw no dragon'); }
    let gone = false, before = bot.health, flames = 0, was = -1; const watch = setInterval(() => { // walks end at once in a cloud, or when it is badly hurt
        if (!bot.entity) return; const ph = dragon(bot) ? phase(dragon(bot)) : -1; if (ph !== was) { if (ph === 5) flames++; else if (!SITS.includes(ph)) flames = 0; was = ph; if (ph === 8) { alarm.add(bot); if (bot.pathfinder.goal) bot.pathfinder.setGoal(null); } }
        const lost = before - bot.health; before = bot.health; if (lost >= 2) console.log(`[dragon] hit, health ${Math.round(bot.health)}, ${inCloud(bot, bot.entity.position) ? `in its breath at ${bot.entity.position.toString()}, ${inHole(bot) ? 'in a hole' : 'open'}, ${bot.entity.onGround ? 'stands' : 'in the air'}, digs ${bot.targetDigBlock?.position ?? 'nothing'}, holds ${bot.heldItem?.name}, clouds ${clouds(bot).map(x => `${x.p.floored()} r${x.r.toFixed(1)}`).join(' ')}` : `dragon ${dragon(bot) ? Math.round(dragon(bot).position.distanceTo(bot.entity.position)) : '?'} away, phase ${phase(dragon(bot))}`}`);
        if (inCloud(bot, bot.entity.position) || (bot.health < 11 && lost > 0) || ((bot.pathfinder.goal || trekking.has(bot)) && lands(dragon(bot)) && flat(dragon(bot).position, bot.entity.position) < 17)) { alarm.add(bot); if (bot.pathfinder.goal) bot.pathfinder.setGoal(null); } // no walk starts again until danger() has dealt with it
    }, 100); const dead = e => { if (e.name === 'ender_dragon') gone = true; }; bot.on('entityDead', dead);
    try {
        console.log(`[dragon] health ${life(dragon(bot))}, ${all(bot, 'end_crystal').length} crystals, ${arrows(bot)} arrows`); await crystals(bot);
        let told = 0, seen = 0, again = Date.now(), hit = 0, blows = 0, shots = 0, poor = 0, sat = false, moved = 0, level, looksSince = 0, showed = 0, crafted = 0, hunted = 0;
        for (const end = Date.now() + 2700000; Date.now() < end && !gone;) {
            await sleep(20); if (!masked(bot)) await mask(bot); alarm.delete(bot); const d = dragon(bot); if (!d) { await sleep(200); if (sight(bot, 'end_portal', 4).length) break; continue; } if (phase(d) === DYING) { await sleep(500); continue; }
            if (Date.now() - told > 10000) { told = Date.now(); console.log(`[dragon] dragon ${Math.round(life(d))} health, phase ${phase(d)}, at ${d.position.floored()}; me ${Math.round(bot.health)} at ${cellOf(bot)}, ${blows} blows, ${shots} arrows at it`); }
            if (phase(d) === 4 && flat(d.position, bot.entity.position) < 22) { const me = bot.entity.position, w = Math.atan2(me.z - d.position.z, me.x - d.position.x); await go(bot, new Vec3(me.x + Math.cos(w) * 8, me.y, me.z + Math.sin(w) * 8), 400, 1); continue; } // it takes off: out from under its wings
            const sits = SITS.includes(phase(d)); if (!(sits && bot.health >= 11 && !angryNear(bot, 6)) && await danger(bot)) continue; if (sits !== sat) { sat = sits; poor = Math.min(poor, 3); console.log(`[dragon] ${sits ? 'it sits' : 'it flies'}, health ${Math.round(life(d))}`); }
            // without a pickaxe a hole takes a minute: a new one while the dragon is in the air
            if (!sits && !amount(bagOf(bot), 'wooden_pickaxe') && Date.now() - crafted > 20000) { crafted = Date.now(); console.log('[dragon] its pickaxes are worn out'); await keepDigging(bot); continue; }
            if (sits) {
                // its head burns whoever is within a block of it, the sword reaches three: right in front, 9.5 from its middle. Its breath stays on the ground a while: then from another side, it turns towards who is near
                const me = bot.entity.position, head = headOf(d), face = Math.atan2(Math.cos(d.yaw), Math.sin(d.yaw)), mine = Math.atan2(me.z - d.position.z, me.x - d.position.x), turn = (x, y) => Math.abs(Math.atan2(Math.sin(x - y), Math.cos(x - y)));
                const out = phase(d) === 7 ? 9.8 : 11.8, at = w => new Vec3(d.position.x + Math.cos(w) * out, me.y, d.position.z + Math.sin(w) * out) /* its head turns towards who is near, and one touch takes ten: only when it holds still, a step closer */, free = w => !inCloud(bot, at(w)) && !(phase(d) === 5 && turn(w, face) < 0.9);
                const way = Array.from({ length: 36 }, (_, i) => i * Math.PI / 18).concat(face).filter(free).sort((x, y) => turn(x, face) * 1.5 + turn(x, mine) - turn(y, face) * 1.5 - turn(y, mine))[0];
                const far = Math.max(0, Math.hypot(Math.max(0, Math.abs(head.x - me.x) - 0.5), Math.max(0, Math.abs(head.y - me.y - 1.62) - 0.5), Math.max(0, Math.abs(head.z - me.z) - 0.5)));
                if (Date.now() - seen > 1000) { seen = Date.now(); console.log(`[dragon] sits, phase ${phase(d)}, head ${far.toFixed(1)} away (${(head.y - me.y).toFixed(1)} up), ${clouds(bot).length} clouds, me ${Math.round(bot.health)}, dragon ${Math.round(life(d))}`); }
                // it looks round for somebody it can see and flies off when it finds nobody: out of the dip, up to where it stands
                if (phase(d) !== 6) looksSince = 0; else looksSince ||= Date.now();
                if (looksSince && Date.now() - looksSince > 1300 && Date.now() - showed > 3000 && !inCloud(bot, me)) {
                    showed = Date.now(); const high = d.position.y - 3, spots = around(bot, 26, 4000).filter(c => c.from && c.p.y > me.y + 0.5 && !inCloud(bot, c.p, 1)).map(c => ({ c, far: flat(c.p.offset(0.5, 0, 0.5), d.position) })).filter(x => x.far > 8.5 && x.far < 16), best = spots.sort((x, y) => (x.c.n + Math.max(0, high - x.c.p.y) * 3) - (y.c.n + Math.max(0, high - y.c.p.y) * 3))[0];
                    if (!best && await outOfPit(bot)) continue;
                    if (best) { await follow(bot, best.c, 2200, () => inCloud(bot, bot.entity.position) || phase(dragon(bot)) !== 6); console.log(`[dragon] it sees nobody: from ${me.floored()} up to ${cellOf(bot)}, ${spots.length} spots, phase ${phase(dragon(bot))}`); continue; }
                }
                // it takes a deep breath: straight away from its mouth, the cloud will lie right here
                if ((phase(d) === 5 && turn(mine, face) < 0.85 && flat(me, d.position) < 16) || inCloud(bot, me)) { if (inCloud(bot, me)) await outOfCloud(bot); else { const w = mine + (Math.sin(mine - face) >= 0 ? 0.55 : -0.55); await go(bot, new Vec3(d.position.x + Math.cos(w) * 17, me.y, d.position.z + Math.sin(w) * 17), 300, 0.5); } continue; }
                // after the fourth breath it takes off over whoever stands there: out to the side in time. (Also after fifty damage, counted over all landings: then it is run at once)
                if (flames >= 4) { const w = mine + (turn(mine, face) < 1.2 ? (Math.sin(mine - face) >= 0 ? 0.4 : -0.4) : 0); if (flat(me, d.position) < 22) { await go(bot, new Vec3(d.position.x + Math.cos(w) * 24, me.y, d.position.z + Math.sin(w) * 24), 400, 1); if (flat(bot.entity.position, d.position) < 20) continue; } await hide(bot); continue; }
                // it holds still for a moment only: one blow of an axe does nine, of a sword six
                const axe = bot.inventory.items().find(i => i.name === 'diamond_axe') ?? bot.inventory.items().find(i => i.name === 'iron_axe'), cool = axe ? (axe.name === 'iron_axe' ? 1130 : 1020) : 640;
                if (!axe) await sword(bot); else if (bot.heldItem?.name !== axe.name) { await bot.equip(axe, 'hand'); hit = Date.now(); }
                // from a jump it reaches a head that is held high (no critical hits on a dragon)
                if (far > 3 && far <= 3.9 && phase(d) !== 5 && flat(head, me) > 2.2 && Date.now() - hit > cool - 80 && bot.entity.onGround && !inCloud(bot, me)) {
                    bot.clearControlStates(); bot.setControlState('jump', true); await sleep(80); bot.setControlState('jump', false); for (let t = 0; t < 14 && !(bot.entity.velocity.y < -0.05 && !bot.entity.onGround); t++) await sleep(25);
                    const now = headOf(d), e = bot.entity.position, gap = Math.hypot(Math.max(0, Math.abs(now.x - e.x) - 0.5), Math.max(0, Math.abs(now.y - e.y - 1.62) - 0.5), Math.max(0, Math.abs(now.z - e.z) - 0.5));
                    if (gap <= 3) { await bot.lookAt(now, true); bot.attack({ id: d.id + 1, position: now }); hit = Date.now(); blows++; } else await sleep(60); continue;
                }
                if (far <= 3 && Date.now() - hit > cool && !inCloud(bot, me)) { await bot.lookAt(head, true); bot.attack({ id: d.id + 1, position: head }); hit = Date.now(); blows++; }
                if (flat(head, me) < 2.5) await run(bot, me.plus(new Vec3(Math.cos(mine), 0, Math.sin(mine)).scaled(3)), 200, 0.3, true);
                else if (way !== undefined && flat(at(way), me) > 0.7) { // round it, not through it
                    const step = turn(way, mine) > 0.35 ? mine + Math.sign(Math.sin(way - mine)) * 0.35 : way; await go(bot, at(step), 250, 0.4);
                } else await sleep(50);
                continue;
            }
            // some way from the fountain, on the ground, until it comes down; arrows while it flies near enough
            if (all(bot, 'end_crystal').length && arrows(bot) && phase(d) < 2 && Date.now() - again > 15000) { again = Date.now(); await crystals(bot, () => phase(dragon(bot)) === 3 || SITS.includes(phase(dragon(bot)))); continue; }
            const me = bot.entity.position, r = flat(me, { x: 0, z: 0 }), mid = d.position.offset(0, 1.5, 0);
            // it only goes on once it has seen the bot: never wait below a roof. And on ground as high as that round the fountain, so that nothing is in the way when it lands
            level ??= [0, 1, 2, 3, 4, 5, 6, 7].map(k => ground(bot, Math.round(Math.cos(k * Math.PI / 4) * 9), Math.round(Math.sin(k * Math.PI / 4) * 9))?.y).filter(Boolean).sort((x, y) => x - y)[4] ?? null;
            const good = p => (level === null || Math.abs(p.y - level) <= 3) && !covered(bot, p) && !inCloud(bot, p);
            if (phase(d) !== 1) hunted = 0; else hunted ||= Date.now(); const stale = hunted && Date.now() - hunted > 18000 && flat(d.position, me) > 20; // from here it never gets its shot: another side
            if (phase(d) < 3 && (r > 22 || r < 13 || stale || !good(cellOf(bot))) && Date.now() - moved > 4000) {
                if (stale) { hunted = Date.now(); console.log('[dragon] hunted for 18 s in one place: to another side'); }
                const a = Math.atan2(me.z, me.x) + (stale ? 1.5 : 0), g = [0, 0.35, -0.35, 0.7, -0.7, 1.1, -1.1, 1.6, -1.6, 2.2, -2.2, 3].flatMap(k => [17, 15, 20].map(q => ground(bot, Math.round(Math.cos(a + k) * q), Math.round(Math.sin(a + k) * q)))).find(p => p && good(p));
                console.log(`[dragon] from ${cellOf(bot)} to a better place at ${g ?? 'nowhere'}`); moved = Date.now(); if (g) await trek(bot, g); continue;
            }
            if (comesDown(d)) { if (r > 16) { const g = me.scaled(14 / r); await go(bot, new Vec3(g.x, me.y, g.z), 300, 1); } else await sleep(80); continue; } // stands ready, out of the way of its wings
            if (all(bot, 'dragon_fireball').length) { await sleep(40); continue; } // first where it lands, then underground
            if (phase(d) !== 1) { await hide(bot); continue; }
            await sleep(100);
        }
    } finally { clearInterval(watch); bot.off('entityDead', dead); }
    if (!gone && !sight(bot, 'end_portal', 4).length) throw new CannotGet(`the dragon still has ${Math.round(life(dragon(bot)))} health`);
    console.log('[dragon] THE DRAGON IS DEAD'); return true;
}
