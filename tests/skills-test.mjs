// Gives a running agent tasks and checks the results in its real position and inventory, not in what it says.
// Usage: node tests/skills-test.mjs basics      or      node tests/skills-test.mjs goal 240
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { io } = createRequire(path.join(root, 'mindcraft-ce', 'package.json'))('socket.io-client');
const [suite = 'basics', limit = '240', name = 'Atlas'] = process.argv.slice(2);

const socket = io(`http://127.0.0.1:${process.env.TEST_PORT ?? 8080}`, { timeout: 5000 });
socket.on('connect_error', err => { console.error('Cannot reach the control page:', err.message); process.exit(1); });
let state = null;
const begin = Date.now(), at = () => `${((Date.now() - begin) / 1000).toFixed(0).padStart(4)}s`;
const sleep = ms => new Promise(done => setTimeout(done, ms));
socket.on('state-update', states => { if (states?.[name]?.gameplay) state = states[name]; });
socket.on('bot-output', (agent, text) => { if (agent === name) console.log(at(), ' ', String(text).replace(/\s+/g, ' ').slice(0, 260)); });
await new Promise(done => socket.on('connect', done));
socket.emit('listen-to-agents');
for (let i = 0; i < 60 && !state; i++) await sleep(500);
if (!state) { console.error(`${name} sent no state. Is it in the game?`); process.exit(1); }

const have = item => state.inventory.counts[item] ?? 0;
const planks = () => Object.entries(state.inventory.counts).filter(([k]) => k.endsWith('_planks')).reduce((n, [, v]) => n + v, 0);
const bag = () => JSON.stringify(state.inventory.counts);
const say = message => socket.emit('send-message', name, { from: 'ADMIN', message });
const where = () => { const p = state.gameplay.position; return `${Math.round(p.x)} ${Math.round(p.y)} ${Math.round(p.z)}`; };
async function until(done, seconds) {
    const start = Date.now();
    while (Date.now() - start < seconds * 1000) { if (done()) return true; await sleep(500); }
    return done();
}
const quiet = async seconds => { let calm = 0; return until(() => { calm = state.action.isIdle && !state.action.thinking ? calm + 1 : 0; return calm >= 5; }, seconds); };
const stop = () => new Promise(done => socket.timeout(15000).emit('run-command', name, { name: 'stop', params: {} }, done));
// let the agent finish what it is doing; stop it if it goes on too long, so tasks never overlap
const settle = async () => { if (!await quiet(30)) { console.log(at(), '  (still busy, told to stop)'); await stop(); await quiet(10); } };
const results = [];
async function task(label, message, done, seconds) {
    const start = Date.now();
    console.log(`\n${at()} >> ${message}`);
    say(message);
    const ok = await until(done, seconds);
    results.push(`${ok ? 'PASS' : 'FAIL'}  ${label}  (${((Date.now() - start) / 1000).toFixed(0)}s)`);
    console.log(`${at()} ${results.at(-1)}  at ${where()}  ${bag()}`);
    await settle(); await sleep(1500);
}

await new Promise(done => socket.timeout(15000).emit('run-command', name, { name: 'endGoal', params: {} }, done)); // no old goal may compete with the test
if (suite === 'basics' && !process.argv.includes('--now')) { console.log('waiting for daylight...'); await until(() => state.gameplay.timeOfDay < 9000 && state.gameplay.health > 0, 660); }
await settle();
console.log(`START at ${where()}  health ${state.gameplay.health}  hunger ${state.gameplay.hunger}  ${state.gameplay.timeLabel}  ${bag()}`);
if (suite === 'basics') {
    const p = state.gameplay.position, x = Math.round(p.x) + 30, z = Math.round(p.z) + 20;
    await task('navigate about 36 blocks', `Walk to x=${x}, z=${z}. The ground there is near y=${Math.round(p.y)}.`,
        () => Math.hypot(state.gameplay.position.x - x, state.gameplay.position.z - z) <= 4, 60);
    const logs = () => Object.entries(state.inventory.counts).filter(([k]) => k.endsWith('_log')).reduce((n, [, v]) => n + v, 0);
    await task('collect logs', 'Collect 3 logs.', () => logs() >= 3, 90);
    await task('craft planks', 'Craft all your logs into planks.', () => planks() >= 8, 45);
    await task('craft sticks', 'Craft 4 sticks.', () => have('stick') >= 4, 30);
    await task('craft a crafting table', 'Craft a crafting table.', () => have('crafting_table') >= 1, 45);
    await task('craft a wooden pickaxe', 'Craft a wooden pickaxe.', () => have('wooden_pickaxe') >= 1, 45);
    await task('mine stone', 'Mine 4 stone blocks to get cobblestone.', () => have('cobblestone') >= 3, 120);
    await task('craft a stone pickaxe', 'Craft a stone pickaxe.', () => have('stone_pickaxe') >= 1, 60);
} else {
    const goal = 'Get a stone sword, a stone axe and a furnace, and cook at least 1 piece of raw meat from an animal. Gather whatever materials you are missing. If a step fails, find out why and try another way. When all of it is done, call endGoal.';
    socket.timeout(15000).emit('run-command', name, { name: 'goal', params: { selfPrompt: goal } }, (err, reply) => console.log(at(), 'goal set', err?.message ?? reply?.error ?? 'ok'));
    const got = new Set(), wanted = ['stone_sword', 'stone_axe', 'furnace', 'cooked meat'];
    let last = bag(), lowest = 20;
    const start = Date.now();
    const all = await until(() => {
        lowest = Math.min(lowest, state.gameplay.health);
        if (bag() !== last) { last = bag(); console.log(at(), '  bag', last); }
        for (const item of wanted) if ((item === 'cooked meat' ? Object.keys(state.inventory.counts).some(k => /^cooked_/.test(k)) : have(item)) && !got.has(item)) { got.add(item); console.log(at(), `  ** got ${item}`); }
        return got.size === wanted.length;
    }, Number(limit));
    for (const item of wanted) results.push(`${got.has(item) ? 'PASS' : 'FAIL'}  goal: ${item}`);
    results.push(`${all ? 'PASS' : 'FAIL'}  whole goal in ${((Date.now() - start) / 1000).toFixed(0)}s, lowest health ${lowest}`);
    await sleep(8000);
    results.push(`INFO  goal still active afterwards: ${state.action.current !== 'Stopped' && state.action.kind !== 'stopped'}`);
}
console.log(`\nRESULTS\n${results.join('\n')}\nEND at ${where()}  health ${state.gameplay.health}  ${state.gameplay.timeLabel}  ${bag()}`);
process.exit(results.some(line => line.startsWith('FAIL')) ? 1 : 0);
