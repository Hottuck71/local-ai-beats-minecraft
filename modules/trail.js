// Remembers every step it took in the Nether, and finds the way back over its own bridges and through its own tunnels.
// That costs no blocks and no pickaxe. One file per bot in bots/trails; both AIs read each other's.
import { mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from 'node:fs';
import { Vec3 } from 'vec3';
import { cellOf } from './survive_night.js';
const DIR = 'bots/trails', books = new WeakMap();
const vec = k => { const [x, y, z] = k.split(',').map(Number); return new Vec3(x, y, z); }, key = p => `${p.x},${p.y},${p.z}`;
export const page = (bot, world) => `${world}`.replace(/[^\w-]+/g, '_');
function join(links, a, b) { let set = links.get(a); if (!set) links.set(a, set = new Set()); if (set.has(b)) return false; set.add(b); if (!links.has(b)) links.set(b, new Set()); return true; }
function read(world, only = null) {
    const links = new Map(); let files = []; try { files = readdirSync(DIR); } catch { return links; }
    for (const f of files) if (f.startsWith(world + '--') && f.endsWith('.txt') && (!only || f === only)) try { for (const line of readFileSync(`${DIR}/${f}`, 'utf8').split('\n')) { const [a, b] = line.split('|'); if (b) join(links, a, b); } } catch { /* being written */ }
    return links;
}
/** Call once per bot: notes its steps from now on. */
export function trace(bot, world, there) {
    if (books.has(bot)) return; const w = page(bot, world), file = `${w}--${bot.username}.txt`, links = read(w, file); let last = null, news = false; books.set(bot, { world: w, links });
    const step = setInterval(() => {
        if (!bot.entity || !(bot.health > 0) || !there(bot)) { last = null; return; } if (!bot.entity.onGround || bot.entity.isInLava) return;
        const c = cellOf(bot), k = key(c); if (k === last) return; const from = last && vec(last); last = k; if (!from || from.distanceTo(c) > 4.5) return;
        if (join(links, key(from), k)) news = true; if (c.y - from.y >= -1 && join(links, k, key(from))) news = true;
    }, 100);
    const save = () => { if (!news) return; news = false; try { mkdirSync(DIR, { recursive: true }); let text = ''; for (const [a, set] of links) for (const b of set) text += `${a}|${b}\n`; writeFileSync(`${DIR}/${file}.new`, text); renameSync(`${DIR}/${file}.new`, `${DIR}/${file}`); } catch (error) { console.log('[trail]', error.message); } };
    const book = setInterval(save, 15000); bot.once('end', () => { clearInterval(step); clearInterval(book); save(); });
}
/** A gap or a wall where the way used to be: not that way again. */
export function broken(bot, a, b) { const book = books.get(bot); if (!book) return; (book.bad ??= new Set()).add(`${key(a)}|${key(b)}`); }
/** The known way that brings it closest to the target, as a list of cells; null when there is none worth taking. */
export function way(bot, target) {
    const book = books.get(bot); if (!book) return null; const links = read(book.world); for (const [a, set] of book.links) for (const b of set) join(links, a, b);
    const me = bot.entity.position, straight = me.distanceTo(target); let start = null, near = 5;
    for (const k of links.keys()) { const p = vec(k), d = Math.hypot(p.x + 0.5 - me.x, p.z + 0.5 - me.z) + Math.abs(p.y - me.y) * 1.5; if (d < near) { near = d; start = k; } } if (!start) return null;
    const cost = new Map([[start, 0]]), from = new Map(), rows = [[start]]; let best = start, left = vec(start).distanceTo(target);
    for (let n = 0; n < rows.length; n++) for (const k of rows[n] ?? []) {
        if (cost.get(k) !== n) continue; const p = vec(k), d = p.distanceTo(target); if (d < left - 0.5) { left = d; best = k; }
        for (const to of links.get(k) ?? []) { if (book.bad?.has(`${k}|${to}`)) continue; const c = n + Math.max(1, Math.round(p.distanceTo(vec(to)))); if (c < (cost.get(to) ?? Infinity)) { cost.set(to, c); from.set(to, k); (rows[c] ??= []).push(to); } }
    }
    const far = cost.get(best); if (straight - left < 16 || far > (straight - left) * 4 + 60) return null; const cells = []; for (let k = best; k; k = from.get(k)) cells.unshift(vec(k)); return { cells, far, left: Math.round(left) };
}
