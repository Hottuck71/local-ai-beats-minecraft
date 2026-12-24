// Runs the skills test in a separate practice world with the same start every time: a forest, daytime, no monsters.
// The real world in server\ is never touched. Usage: node tests/arena.mjs gemma4:12b [basics|goal|night|cave|duo|road] [seconds]
import { spawn, spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync, createWriteStream } from 'node:fs';
import { createRequire } from 'node:module';
import { createServer } from 'node:net';
import path from 'node:path'; import { fileURLToPath } from 'node:url';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'), arena = path.join(root, 'arena');
const [modelName = 'qwen3.5:9b', suite = 'basics', seconds = '240'] = process.argv.slice(2);
const resume = !!process.env.RESUME; // RESUME=1: on in the same world, with the same bags and memories, instead of a new one
const PORT = 25566, UI = 8081, NAME = 'Tester', tag = modelName.replace(/\W/g, '-');
const PAIR = { Atlas: 'TestAtlas', Blaze: 'TestBlaze' };
for (const port of [PORT, UI]) await new Promise((done, no) => { const probe = createServer().once('error', () => no(new Error(`Port ${port} is in use: another practice test is still running.`))).listen(port, '127.0.0.1', () => probe.close(done)); });
const sleep = ms => new Promise(done => setTimeout(done, ms));
const find = (dir, file) => { for (const e of readdirSync(dir, { withFileTypes: true })) { const p = path.join(dir, e.name); if (e.isDirectory()) { const hit = find(p, file); if (hit) return hit; } else if (e.name === file) return p; } return null; };

if (!/^eula=true/m.test(readFileSync(path.join(root, 'server/eula.txt'), 'utf8'))) throw new Error('Accept the EULA in server/eula.txt first.');
mkdirSync(arena, { recursive: true });
{ const f = path.join(root, 'mindcraft-ce/bots/road.json'); if (!resume && existsSync(f)) { const all = JSON.parse(readFileSync(f, 'utf8')); for (const k of Object.keys(all)) if (k.startsWith(PORT + ':')) delete all[k]; writeFileSync(f, JSON.stringify(all, null, 1)); } } // practice places are forgotten, so that every run searches for itself
if (!resume) rmSync(path.join(arena, 'world'), { recursive: true, force: true }); // only ever the practice world
rmSync(path.join(root, 'mindcraft-ce/bots', NAME), { recursive: true, force: true }); // only ever the practice bot's memory
for (const f of ['server.jar', 'eula.txt']) if (!existsSync(path.join(arena, f))) copyFileSync(path.join(root, 'server', f), path.join(arena, f));
writeFileSync(path.join(arena, 'server.properties'), `server-ip=127.0.0.1\nserver-port=${PORT}\nonline-mode=false\nenforce-secure-profile=false\nlevel-seed=${process.env.SEED ?? 2026}\ndifficulty=peaceful\nspawn-protection=0\nallow-flight=true\nview-distance=10\nsimulation-distance=8\nmax-players=4\n`);
const java = path.join(root, 'java/bin/java.exe');
if (!resume && (suite === 'duo' || suite === 'road')) { mkdirSync(path.join(arena, 'world/datapacks'), { recursive: true }); spawnSync(process.execPath, [path.join(root, 'tools/setup-look.mjs')], { env: { ...process.env, LOOK_WORLD: path.join(arena, 'world'), LOOK_AGENTS: Object.values(PAIR).join(',') }, stdio: 'inherit' }); }
const server = spawn(java, ['-Xmx2G', '-jar', 'server.jar', 'nogui'], { cwd: arena });
let console_ = ''; server.stdout.on('data', d => { console_ += d; });
const command = text => server.stdin.write(text + '\n');
const seen = async (pattern, limit = 60) => { for (let i = 0; i < limit * 4; i++) { const m = pattern.exec(console_); if (m) return m; await sleep(250); } throw new Error(`The practice server never said ${pattern}`); };
// Two survival tests with real monsters. What counts is what the server says: position, health and deaths.
async function survival() {
    const { io } = createRequire(path.join(root, 'mindcraft-ce', 'package.json'))('socket.io-client');
    const socket = io(`http://127.0.0.1:${UI}`); await new Promise(done => socket.on('connect', done)); socket.emit('listen-to-agents');
    const begin = Date.now(), note = text => console.log(`${((Date.now() - begin) / 1000).toFixed(0).padStart(4)}s  ${text}`);
    socket.on('bot-output', (who, text) => { if (who === NAME) note('   ' + String(text).replace(/\s+/g, ' ').slice(0, 200)); });
    const ask = async (text, pattern) => { const from = console_.length; command(text); for (let i = 0; i < 40; i++) { const m = pattern.exec(console_.slice(from)); if (m) return m; await sleep(100); } return null; };
    const pos = async () => (await ask(`data get entity ${NAME} Pos`, /entity data: \[(-?[\d.]+)d, (-?[\d.]+)d, (-?[\d.]+)d\]/))?.slice(1).map(Number) ?? [0, 0, 0];
    const health = async () => Number((await ask(`data get entity ${NAME} Health`, /entity data: ([\d.]+)f/))?.[1] ?? 0);
    const log = () => readFileSync(path.join(root, 'logs', `arena-${tag}-${suite}.log`), 'utf8');
    const wait = async (test, limit) => { for (let i = 0; i < limit * 2; i++) { if (await test()) return true; await sleep(500); } return false; };
    const deaths = from => [...console_.slice(from).matchAll(new RegExp(`INFO\\]: (${NAME} (?:was|died|drowned|blew|fell|hit|starved|suffocated|burned|tried|went|walked|froze|experienced).*)`, 'g'))].map(m => m[1]);
    const from = console_.length, results = [], check = (ok, text) => { results.push(`${ok ? 'PASS' : 'FAIL'}  ${text}`); note(results.at(-1)); };
    if (suite === 'night') {
        command('difficulty normal'); command('time set 11600');
        socket.emit('run-command', NAME, { name: 'goal', params: { selfPrompt: 'Gather wood and stone and make a stone pickaxe and a stone sword.' } }, () => {});
        const start = await pos(); note(`evening, at ${start.map(Math.round)}`);
        check(await wait(() => /told Tester about the night/.test(log()), 60), 'was told that night is coming');
        check(await wait(() => /Calling tool takeShelter/.test(log()), 60), 'the AI itself chose takeShelter');
        check(await wait(() => /\[survive_night\] sealed in/.test(log()), 60), 'sealed itself in');
        for (const mob of ['zombie', 'skeleton', 'creeper', 'spider', 'zombie']) command(`execute at ${NAME} run summon ${mob} ~4 ~4 ~3`);
        command('time set 14000'); await sleep(75000);
        const h = await health(); check(deaths(from).length === 0 && h > 0, `alive after 75 s with 5 extra monsters around, health ${h} ${deaths(from).join('; ')}`);
        const hole = await pos(); command('time set 23900');
        check(await wait(async () => (await pos())[1] >= hole[1] + 1.5, 60), `climbed out in the morning, from y=${Math.round(hole[1])} to y=${Math.round((await pos())[1])}`);
        await sleep(20000); check(deaths(from).length === 0, `still alive 20 s later, health ${await health()} ${deaths(from).join('; ')}`);
    } else {
        // a closed pocket in solid stone, 12 blocks under the grass, with nothing in the bag
        const [x, , z] = (await pos()).map(Math.floor), y = Math.floor((await pos())[1]);
        command(`fill ${x - 12} ${y - 18} ${z - 12} ${x + 12} ${y - 4} ${z + 12} stone`); command(`fill ${x - 1} ${y - 12} ${z - 1} ${x + 1} ${y - 11} ${z + 1} air`);
        command(`clear ${NAME}`); command(`tp ${NAME} ${x} ${y - 12} ${z}`); await sleep(3000); note(`buried at y=${Math.round((await pos())[1])}, grass at y=${y}`);
        socket.emit('send-message', NAME, { from: 'ADMIN', message: 'You fell into a closed cave and have no tools. Get back outside.' });
        check(await wait(() => /Calling tool digOut/.test(log()), 90), 'the AI itself chose digOut');
        check(await wait(async () => (await pos())[1] >= y - 4.5, 330), `reached the surface by hand, y=${Math.round((await pos())[1])}`);
        check(deaths(from).length === 0, `no deaths ${deaths(from).join('; ')}`);
    }
    console.log(`\nRESULTS ${suite}\n${results.join('\n')}`); socket.close();
    return results.some(line => line.startsWith('FAIL')) ? 1 : 0;
}
// Both AIs together: do they talk, work and leave the viewer alone? The viewer is a stand-in for you.
async function duo(x, z) {
    const load = createRequire(path.join(root, 'mindcraft-ce', 'package.json')), { io } = load('socket.io-client'), names = Object.values(PAIR);
    const socket = io(`http://127.0.0.1:${UI}`); await new Promise(done => socket.on('connect', done)); socket.emit('listen-to-agents');
    const begin = Date.now(), note = text => console.log(`${((Date.now() - begin) / 1000).toFixed(0).padStart(4)}s  ${text}`), states = {}, results = [];
    socket.on('state-update', all => { for (const n of names) if (all?.[n]?.gameplay) states[n] = all[n]; });
    socket.on('bot-output', (who, text) => note(`${who}: ${String(text).replace(/\s+/g, ' ').slice(0, 260)}`));
    const check = (ok, text) => { results.push(`${ok ? 'PASS' : 'FAIL'}  ${text}`); };
    const viewer = load('mineflayer').createBot({ host: '127.0.0.1', port: PORT, username: 'Viewer', auth: 'offline', version: '1.21.11' });
    viewer.on('error', error => note(`viewer: ${error.message}`)); await sleep(4000);
    check(viewer.game?.gameMode === 'spectator', `a viewer who joins is a spectator (${viewer.game?.gameMode})`);
    command('time set 1000');
    for (const [me, other] of [names, [...names].reverse()]) socket.emit('run-command', me, { name: 'goal', params: { selfPrompt: `Work with ${other}. Together get 2 stone pickaxes, 2 stone swords and a furnace. First agree with ${other} who does what.` } }, () => {});
    await sleep(Number(seconds) * 1000);
    const log = readFileSync(path.join(root, 'logs', `arena-${tag}-${suite}.log`), 'utf8');
    for (const n of names) { const bag = states[n]?.inventory.counts ?? {}; note(`${n}: health ${states[n]?.gameplay.health} ${JSON.stringify(bag)}`); check(Object.keys(bag).some(k => /stone|furnace|_pickaxe|_sword|planks|_log|stick/.test(k)), `${n} gathered or made something`); }
    const calls = name => (log.match(new RegExp(`Calling tool ${name}\\b`, 'g')) ?? []).length;
    check(calls('startConversation') > 0, `they talk: ${calls('startConversation')} conversations started, ${calls('endConversation')} ended, ${calls('givePlayer')} items given`);
    const all = calls('\\w+'), work = all - calls('startConversation') - calls('endConversation') - calls('inventory');
    const lines = (log.match(/\[open_talk\]/g) ?? []).length; check(lines >= 4, `the viewer hears them: ${lines} lines in ${seconds} s`);
    check(work >= 10, `they also work: ${work} of ${all} tool calls are game actions`);
    check(!new RegExp(`(${names.join('|')}) (?:was slain|was shot|was blown|died|drowned|fell)`).test(console_), 'nobody died');
    check(['TestAtlas', 'TestBlaze'].every(n => new RegExp(`Added ${n} to team|${n}`).test(console_)), 'both were in the game');
    viewer.quit(); socket.close(); console.log(`\nRESULTS duo\n${results.join('\n')}`);
    return results.some(line => line.startsWith('FAIL')) ? 1 : 0;
}
// Both AIs get the real mission: how far do they come on the road, and how fast? Normal difficulty, day and night.
async function road() {
    const { io } = createRequire(path.join(root, 'mindcraft-ce', 'package.json'))('socket.io-client'), names = Object.values(PAIR), socket = io(`http://127.0.0.1:${UI}`);
    await new Promise(done => socket.on('connect', done)); socket.emit('listen-to-agents');
    const begin = Date.now(), note = text => console.log(`${((Date.now() - begin) / 1000).toFixed(0).padStart(4)}s  ${text}`), seenItems = {}, states = {};
    const wanted = /^(wooden|stone|iron|diamond)_(pickaxe|sword|helmet|chestplate|leggings|boots)$|^(furnace|shield|bucket|iron_ingot|cooked_\w+|flint_and_steel|obsidian|diamond|golden_boots|blaze_rod|ender_pearl|blaze_powder|ender_eye)$/, places = {};
    socket.on('state-update', all => { for (const n of names) if (all?.[n]?.gameplay) { states[n] = all[n]; if (places[n] !== all[n].gameplay.dimension) { places[n] = all[n].gameplay.dimension; note(`${n} is in ${places[n]}`); } for (const item of Object.keys(all[n].inventory.counts)) if (wanted.test(item) && !(seenItems[n] ??= new Set()).has(item)) { seenItems[n].add(item); note(`${n} ** ${item}`); } } });
    socket.on('bot-output', (who, text) => { if (/getItem|died|shelter/i.test(text)) note(`${who}: ${String(text).replace(/\s+/g, ' ').slice(0, 170)}`); });
    let heard = console_.length; const events = setInterval(() => { const news = console_.slice(heard); heard = console_.length; for (const line of news.split('\n')) if (/INFO\]: (TestAtlas|TestBlaze) (?!joined|left|lost|issued|\[)/.test(line) && !/logged in/.test(line)) note('## ' + line.replace(/^.*INFO\]: /, '').trim()); }, 1000);
    command('difficulty normal'); if (process.env.KEEP !== '0') command('gamerule keep_inventory true'); /* the owner's wish of 2026-12-24, the same as in the real world */ if (!resume) command('time set 1000');
    // KIT=iron_sword:1,... hands both the same things first, to rehearse a later part of the road
    for (const thing of (process.env.KIT ?? '').split(',').filter(Boolean)) for (const n of names) command(`give ${n} ${thing.replace(':', ' ')}`); await sleep(process.env.KIT ? 3000 : 0);
    for (const [me, other] of [names, [...names].reverse()]) socket.emit('run-command', me, { name: 'goal', params: { selfPrompt: `Beat Minecraft in survival mode with ${other}: kill the Ender Dragon. Follow ROAD TO THE DRAGON step by step and do its NEXT step now. Stay alive.` } }, () => {});
    // until the dragon is dead, or the time is up
    let won = false; while (!won && Date.now() - begin < Number(seconds) * 1000) { await sleep(2000); won = /\[Free the End\]/.test(console_); } await sleep(won ? 5000 : 0); clearInterval(events); console.log(`${won ? 'PASS  THE DRAGON IS DEAD' : 'FAIL  the dragon lives'} after ${((Date.now() - begin) / 60000).toFixed(1)} min`);
    const log = readFileSync(path.join(root, 'logs', `arena-${tag}-${suite}.log`), 'utf8'), calls = {}; for (const [, name] of log.matchAll(/Calling tool (\w+)/g)) calls[name] = (calls[name] ?? 0) + 1;
    const deaths = [...console_.matchAll(new RegExp(`INFO\\]: ((?:${names.join('|')}) (?:was|died|drowned|blew|fell|hit|starved|suffocated|burned|tried|went|walked|froze|experienced).*)`, 'g'))].map(m => m[1].trim());
    console.log(`\nRESULTS road ${modelName}, ${seconds} s\ncalls ${JSON.stringify(calls)}\ndeaths ${deaths.length}: ${deaths.join('; ')}`);
    for (const n of names) console.log(`${n}: health ${states[n]?.gameplay.health}, reached ${[...(seenItems[n] ?? [])].join(', ')}`); socket.close(); return 0;
}
let agent, code = 1;
try {
    await seen(/Done \(/, 120);
    const settings = JSON.parse(readFileSync(path.join(root, 'config/settings.json'), 'utf8')), profile = JSON.parse(readFileSync(path.join(root, 'config/atlas.json'), 'utf8'));
    profile.name = NAME; profile.model.model = modelName;
    writeFileSync(path.join(arena, 'tester.json'), JSON.stringify(profile));
    Object.assign(settings, { port: PORT, mindserver_port: UI, profiles: ['../arena/tester.json'] });
    if ((suite === 'duo' || suite === 'road')) settings.profiles = Object.entries(PAIR).map(([name, test]) => {
        const file = path.join(arena, `${test}.json`); let text = readFileSync(path.join(root, 'config', `${name.toLowerCase()}.json`), 'utf8');
        for (const [a, b] of Object.entries(PAIR)) text = text.replaceAll(a, b);
        const p = JSON.parse(text); p.model.model = modelName; writeFileSync(file, JSON.stringify(p));
        if (!resume) rmSync(path.join(root, 'mindcraft-ce/bots', test), { recursive: true, force: true }); // only ever a practice bot's memory
        return `../arena/${test}.json`;
    });
    mkdirSync(path.join(root, 'mindcraft-ce/extra_modules'), { recursive: true });
    for (const f of readdirSync(path.join(root, 'modules'))) copyFileSync(path.join(root, 'modules', f), path.join(root, 'mindcraft-ce/extra_modules', f));
    command('locate biome minecraft:forest'); const [, x, z] = await seen(/minecraft:forest\)? is at \[(-?\d+), [^,]+, (-?\d+)\]/);
    const env = { ...process.env, SETTINGS_JSON: JSON.stringify(settings) };
    for (const k of ['INSECURE_CODING', 'BLOCKED_ACTIONS', 'PROFILES', 'MINDCRAFT_BIND_HOST', 'MINECRAFT_PORT', 'MINDSERVER_PORT']) delete env[k];
    agent = spawn(process.execPath, ['main.js'], { cwd: path.join(root, 'mindcraft-ce'), env });
    const log = createWriteStream(path.join(root, 'logs', `arena-${tag}-${suite}.log`), { flags: resume ? 'a' : 'w' }); agent.stdout.pipe(log, { end: false }); agent.stderr.pipe(log, { end: false });
    const players = (suite === 'duo' || suite === 'road') ? Object.values(PAIR) : [NAME];
    for (const player of players) await seen(new RegExp(`${player} joined the game`));
    if (!resume) command('time set 1000'); if (!resume) for (const player of players) { command(`spreadplayers ${x} ${z} 0 12 false ${player}`); command(`clear ${player}`); }
    if (!resume) await seen(/Spread 1 /, 20); await sleep(9000);
    if ((suite === 'duo' || suite === 'road')) code = suite === 'road' ? await road() : await duo(x, z); else if (suite === 'night' || suite === 'cave') code = await survival(); else {
    // not spawnSync: this process must go on reading the server's and the agent's output meanwhile
    const test = spawn(process.execPath, [path.join(root, 'tests/skills-test.mjs'), suite, seconds, NAME, '--now'], { env: { ...process.env, TEST_PORT: String(UI) } });
    let output = ''; for (const stream of [test.stdout, test.stderr]) stream.on('data', d => { output += d; });
    const status = await Promise.race([new Promise(done => test.once('exit', done)), sleep(900000).then(() => { test.kill(); return 1; })]);
    writeFileSync(path.join(root, 'logs', `arena-${tag}-${suite}.txt`), output); console.log(`##### ${modelName}\n${output}`); code = status ?? 1; }
} catch (error) { console.error(error.message, '\n', console_.slice(-1500)); } finally {
    if (agent?.pid) spawnSync('taskkill', ['/PID', String(agent.pid), '/T', '/F']);
    command('stop'); await Promise.race([new Promise(done => server.once('exit', done)), sleep(20000)]); if (server.exitCode === null) server.kill();
}
process.exit(code);
