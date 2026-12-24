// Applies the names and skins: makes a resource pack with each AI's skin, and a data pack that colours their names
// and puts everybody who is not an AI in spectator mode. No mods. Run it again after changing a name or a skin.
// Usage: node tools/setup-look.mjs
// Skins: skins\<name>.png, a normal 64x64 Minecraft skin. A missing one is drawn for you.
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path'; import { fileURLToPath } from 'node:url'; import { deflateSync } from 'node:zlib'; import { cameraFunctions, seeThrough } from './camera.mjs';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'), PACK = 'MindcraftSkins';
const settings = JSON.parse(readFileSync(path.join(root, 'config/settings.json'), 'utf8'));
const agents = process.env.LOOK_AGENTS?.split(',') ?? settings.profiles.map(file => JSON.parse(readFileSync(path.resolve(root, 'mindcraft-ce', file), 'utf8')).name);
for (const name of agents) if (!/^[A-Za-z0-9_]{3,16}$/.test(name)) throw new Error(`"${name}" is not a valid Minecraft name: 3 to 16 letters, digits or _.`);

// A player on an offline server gets one of the game's 18 built-in skins, picked from its name. We redraw that one.
const BUILT_IN = ['alex', 'ari', 'efe', 'kai', 'makena', 'noor', 'steve', 'sunny', 'zuri'];
export function skinSlot(name) {
    const h = createHash('md5').update(`OfflinePlayer:${name}`).digest(); h[6] = h[6] & 15 | 48; h[8] = h[8] & 63 | 128;
    const x = h.readBigUInt64BE(0) ^ h.readBigUInt64BE(8), n = ((Number(BigInt.asIntN(32, (x >> 32n) ^ x)) % 18) + 18) % 18;
    return { arms: n < 9 ? 'slim' : 'wide', file: `${n < 9 ? 'slim' : 'wide'}/${BUILT_IN[n % 9]}.png` };
}
const slots = new Map();
for (const name of agents) {
    const { file } = skinSlot(name);
    if (slots.has(file)) throw new Error(`${name} and ${slots.get(file)} would share one skin. Change one of the names a little.`);
    slots.set(file, name);
}

const crcTable = Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1; return n >>> 0; });
const crc = data => { let c = 0xffffffff; for (const b of data) c = crcTable[(c ^ b) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
function png(pixels) {
    const chunk = (type, data) => { const body = Buffer.concat([Buffer.from(type), data]), out = Buffer.alloc(body.length + 8); out.writeUInt32BE(data.length); body.copy(out, 4); out.writeUInt32BE(crc(body), body.length + 4); return out; };
    const head = Buffer.alloc(13); head.writeUInt32BE(64); head.writeUInt32BE(64, 4); head[8] = 8; head[9] = 6;
    const raw = Buffer.alloc(64 * 257); for (let y = 0; y < 64; y++) pixels.copy(raw, y * 257 + 1, y * 256, y * 256 + 256);
    return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
const LOOKS = [ // strategist: blue and gold; adventurer: red and orange
    { skin: '#d9a679', hair: '#2b2b38', eye: '#2f6fdf', top: '#1f4e9c', trim: '#e3b53c', legs: '#23283d', shoe: '#14161f' },
    { skin: '#e8b48c', hair: '#c8401c', eye: '#2f9e4f', top: '#b3261e', trim: '#ff8a1f', legs: '#3a2a22', shoe: '#1c1310' },
    { skin: '#c68d60', hair: '#e8e8ee', eye: '#8a3fd1', top: '#2d7d46', trim: '#c9f26b', legs: '#2b3a2f', shoe: '#141c16' },
];
function draw(look, arms) {
    const image = Buffer.alloc(64 * 64 * 4), a = arms === 'slim' ? 3 : 4;
    const rect = (x, y, w, h, colour, shade = 6) => { const c = [1, 3, 5].map(i => parseInt(colour.slice(i, i + 2), 16)); for (let j = y; j < y + h; j++) for (let i = x; i < x + w; i++) { const d = ((i * 7 + j * 13 + i * j) % 5 - 2) * shade / 2; const o = (j * 64 + i) * 4; for (let k = 0; k < 3; k++) image[o + k] = Math.max(0, Math.min(255, c[k] + d)); image[o + 3] = 255; } };
    rect(8, 0, 8, 8, look.hair); rect(16, 0, 8, 8, look.skin); rect(0, 8, 32, 8, look.skin); rect(0, 8, 32, 3, look.hair); rect(0, 11, 3, 3, look.hair); rect(21, 11, 11, 4, look.hair); rect(8, 10, 1, 2, look.hair); rect(15, 10, 1, 2, look.hair);
    for (const x of [9, 13]) { rect(x, 12, 2, 1, '#ffffff', 0); } rect(10, 12, 1, 1, look.eye, 0); rect(13, 12, 1, 1, look.eye, 0); rect(11, 14, 2, 1, '#8a4b3a', 0);
    rect(20, 16, 16, 4, look.top); rect(16, 20, 24, 12, look.top); rect(16, 29, 24, 1, look.trim, 2); rect(23, 20, 2, 9, look.trim, 2); rect(20, 20, 8, 1, look.trim, 2);
    for (const [x, y] of [[40, 16], [32, 48]]) { rect(x + 4, y, a * 2, 4, look.top); rect(x, y + 4, 8 + a * 2, 12, look.top); rect(x, y + 11, 8 + a * 2, 1, look.trim, 2); rect(x, y + 12, 8 + a * 2, 4, look.skin); rect(x + 4 + a, y, a, 4, look.skin); }
    for (const [x, y] of [[0, 16], [16, 48]]) { rect(x + 4, y, 8, 4, look.legs); rect(x, y + 4, 16, 12, look.legs); rect(x, y + 13, 16, 3, look.shoe); }
    return png(image);
}

const v = { resource_major: 75, data_major: 94 }; // Minecraft 1.21.11, from version.json in server.jar
const pack = path.join(root, 'skins', PACK); if (!process.env.LOOK_WORLD) rmSync(pack, { recursive: true, force: true });
const text = (file, body) => { mkdirSync(path.dirname(file), { recursive: true }); writeFileSync(file, typeof body === 'string' ? body : JSON.stringify(body, null, 2)); };
if (!process.env.LOOK_WORLD) text(path.join(pack, 'pack.mcmeta'), { pack: { description: 'Skins of the Mindcraft AIs', min_format: v.resource_major, max_format: v.resource_major } });
if (!process.env.LOOK_WORLD) agents.forEach((name, i) => {
    const own = path.join(root, 'skins', `${name}.png`), { arms, file } = skinSlot(name);
    if (!existsSync(own)) { writeFileSync(own, draw(LOOKS[i % LOOKS.length], arms)); console.log(`drew skins\\${name}.png`); }
    const data = readFileSync(own); if (data.toString('latin1', 1, 4) !== 'PNG' || data.readUInt32BE(16) !== 64 || data.readUInt32BE(20) !== 64) throw new Error(`skins\\${name}.png must be a 64x64 PNG skin.`);
    const target = path.join(pack, 'assets/minecraft/textures/entity/player', file); mkdirSync(path.dirname(target), { recursive: true }); copyFileSync(own, target);
    console.log(`${name}: ${arms === 'slim' ? 'slim (3 pixel) arms' : 'wide (4 pixel) arms'}, replaces ${file}`);
});

export function dataPack(world) {
    const dir = path.join(world, 'datapacks/recording'); rmSync(dir, { recursive: true, force: true });
    const colours = ['aqua', 'gold', 'green', 'light_purple'], others = agents.map(name => `name=!${name}`).join(',');
    text(path.join(dir, 'pack.mcmeta'), { pack: { description: 'Spectator mode and name colours', min_format: v.data_major, max_format: v.data_major } });
    text(path.join(dir, 'data/minecraft/tags/function/tick.json'), { values: ['recording:tick'] });
    text(path.join(dir, 'data/minecraft/tags/function/load.json'), { values: ['recording:load'] });
    const camera = cameraFunctions(agents);
    for (const [name, body] of Object.entries(camera)) text(path.join(dir, `data/recording/function/cam/${name}.mcfunction`), body + '\n');
    text(path.join(dir, 'data/recording/tags/block/see_through.json'), seeThrough);
    text(path.join(dir, 'data/recording/function/tick.mcfunction'), `gamemode spectator @a[${others},gamemode=!spectator]\n` + agents.map((name, i) => `team join ai_${i} @a[name=${name},team=!ai_${i}]\n`).join('') + 'function recording:cam/tick\n');
    text(path.join(dir, 'data/recording/function/load.mcfunction'), agents.map((_, i) => `team add ai_${i}\nteam modify ai_${i} color ${colours[i % 4]}\n`).join('') + 'function recording:cam/load\n');
}
dataPack(process.env.LOOK_WORLD ?? path.join(root, 'server/world'));
for (const games of [path.join(process.env.APPDATA, '.minecraft/resourcepacks'), path.join(root, 'recording-client/resourcepacks')]) if (!process.env.LOOK_WORLD && existsSync(games)) {
    const target = path.join(games, PACK); rmSync(target, { recursive: true, force: true });
    const { cpSync } = await import('node:fs'); cpSync(pack, target, { recursive: true });
    console.log(`Copied the skins to Minecraft: choose ${PACK} in Options > Resource Packs.`);
}
