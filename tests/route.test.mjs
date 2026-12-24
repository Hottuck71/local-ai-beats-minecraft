// Tests getItem in the practice world without any AI model: the tool is called directly and the real inventory is read.
// GIVE=iron_pickaxe:1,cobblestone:32 hands out items first.
// CMDS="tp @BOT 0 80 0;time set night" runs server commands first. The items nether and overworld go there.
// LATER="30|cmd;60|cmd" runs server commands that many seconds into the job, to cause trouble.
// The item walk:N goes N times between the places in WAY="x y z;x y z" and tells how often it died.
// The item road plays the whole game from the checklist the AIs follow, whatever is missing first: NIGHT=1 node tests/route.test.mjs road:1 14400 2026 2
// RESUME=1 goes on in the world this slot had, with the bot as it was: nothing is deleted or handed out.
// Usage: node tests/route.test.mjs iron_pickaxe:1,shield:1 [seconds] [seed]
import { spawn, spawnSync } from 'node:child_process'; import { appendFileSync, copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module'; import path from 'node:path'; import { fileURLToPath } from 'node:url';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'), [list = 'iron_pickaxe:1', seconds = '540', seed = '2026', slot = '0'] = process.argv.slice(2);
const arena = path.join(root, `arena/route${slot}`), PORT = 25570 + Number(slot), UI = 8090 + Number(slot), NAME = `Route${slot}`; // each slot has its own world and ports
const resume = process.env.RESUME === '1' && existsSync(path.join(arena, 'world')); if (!resume) rmSync(arena, { recursive: true, force: true }); rmSync(path.join(root, 'mindcraft-ce/bots', NAME), { recursive: true, force: true }); mkdirSync(arena, { recursive: true }); // only ever made by this test
{ const f = path.join(root, 'mindcraft-ce/bots/road.json'); if (existsSync(f) && !resume) { const all = JSON.parse(readFileSync(f, 'utf8')); for (const k of Object.keys(all)) if (k.startsWith(PORT + ':')) delete all[k]; writeFileSync(f, JSON.stringify(all, null, 1)); } } // practice places are forgotten, so that every run searches for itself
for (const f of ['server.jar', 'eula.txt']) copyFileSync(path.join(root, 'server', f), path.join(arena, f));
writeFileSync(path.join(arena, 'server.properties'), `server-ip=127.0.0.1\nserver-port=${PORT}\nonline-mode=false\nenforce-secure-profile=false\nlevel-seed=${seed}\ndifficulty=${process.env.DIFFICULTY ?? 'normal'}\nallow-flight=true\nspawn-protection=0\nview-distance=10\nsimulation-distance=8\n`);
const server = spawn(path.join(root, 'java/bin/java.exe'), ['-Xmx1200M', '-jar', 'server.jar', 'nogui'], { cwd: arena }); let log = ''; server.stdout.on('data', d => { log += d; });
const sleep = ms => new Promise(ok => setTimeout(ok, ms)), until = async (test, s) => { for (let i = 0; i < s * 4; i++) { if (test()) return true; await sleep(250); } return false; }, command = t => server.stdin.write(t + '\n');
const out = path.join(root, `logs/route-${slot}.log`); writeFileSync(out, ''); let agent, socket, failed = 0;
try {
    if (!await until(() => /Done \(/.test(log), 90)) throw new Error('no server');
    if (process.env.KEEP !== '0') command('gamerule keep_inventory true'); if (!resume) { if (process.env.NIGHT !== '1') command('gamerule advance_time false'); command('time set 1000'); }
    const settings = JSON.parse(readFileSync(path.join(root, 'config/settings.json'), 'utf8')), profile = JSON.parse(readFileSync(path.join(root, 'config/atlas.json'), 'utf8')); profile.name = NAME; profile.model.url = 'http://127.0.0.1:9'; // no model answers here, so that only the tool is tested
   
    writeFileSync(path.join(arena, 'bot.json'), JSON.stringify(profile)); Object.assign(settings, { port: PORT, mindserver_port: UI, profiles: [`../arena/route${slot}/bot.json`], init_message: '', load_memory: false });
    mkdirSync(path.join(root, 'mindcraft-ce/extra_modules'), { recursive: true }); for (const f of readdirSync(path.join(root, 'modules'))) copyFileSync(path.join(root, 'modules', f), path.join(root, 'mindcraft-ce/extra_modules', f));
    agent = spawn(process.execPath, ['main.js'], { cwd: path.join(root, 'mindcraft-ce'), env: { ...process.env, SETTINGS_JSON: JSON.stringify(settings) } }); for (const s of [agent.stdout, agent.stderr]) s.on('data', d => appendFileSync(out, String(d).replace(/^\[(nether|dragon|end)\]/gm, m => `${new Date().toTimeString().slice(3, 8)} ${m}`)));
    if (!await until(() => log.includes(`${NAME} joined the game`), 60)) throw new Error('the bot did not join'); if (resume) command(`effect give ${NAME} resistance 14 4 true`); /* only while it stands idle after the restart */ await sleep(7000);
    const { io } = createRequire(path.join(root, 'mindcraft-ce/package.json'))('socket.io-client'); socket = io(`http://127.0.0.1:${UI}`); await new Promise(ok => socket.on('connect', ok)); socket.emit('listen-to-agents');
    let state = null; socket.on('state-update', all => { if (all?.[NAME]?.gameplay) state = all[NAME]; }); await until(() => state, 20);
    for (const thing of (process.env.GIVE ?? '').split(',').filter(Boolean)) { const [item, n = 1] = thing.split(':'); command(`give ${NAME} ${item} ${n}`); } for (const line of (process.env.CMDS ?? '').split(';').filter(Boolean)) { if (/^sleep \d+$/.test(line)) { await new Promise(r => setTimeout(r, 1000 * line.slice(6))); continue; } command(line.replaceAll('@BOT', NAME)); await sleep(700); } await sleep(1500);
    for (const part of (process.env.LATER ?? '').split(';').filter(Boolean)) { const [after, line] = part.split('|'); setTimeout(() => command(line.replaceAll('@BOT', NAME)), after * 1000).unref(); }
    const begin = Date.now(), worn = () => JSON.stringify(state.inventory.equipment ?? state.inventory.armor ?? {}), have = item => (state.inventory.counts[item] ?? 0) + (worn().includes(item) ? 1 : 0) + (item === 'food' ? Object.entries(state.inventory.counts).filter(([k]) => /^cooked_|bread/.test(k)).reduce((n, [, v]) => n + v, 0) : 0);
    const { nextStep } = /road/.test(list) ? await import('../mindcraft-ce/extra_modules/route.js') : {};
    // the first thing on the road that is missing, from the real inventory and the places the bot knows
    const step = () => {
        const bag = { ...state.inventory.counts }; for (const name of worn().match(/[a-z]+_[a-z_]+/g) ?? []) bag[name] ??= 1;
        const f = path.join(root, 'mindcraft-ce/bots/road.json'), all = existsSync(f) ? JSON.parse(readFileSync(f, 'utf8')) : {}, known = Object.entries(all).filter(([k]) => k.startsWith(PORT + ':')).reduce((sum, [, v]) => ({ ...sum, ...v }), {}), dim = String(state.gameplay.dimension);
        return dim.includes('end') ? { text: 'the dragon', get: ['dragon', 1] } : nextStep(bag, dim.includes('nether') || !!known.overworld, !!known.open, dim.includes('nether'), known.missing, known.pumpkin);
    }; let was = '';
    for (const part of list.split(',')) {
        let [item, num = 1] = part.split(':'); const road = item === 'road', start = Date.now(), left = Number(seconds) - (start - begin) / 1000; let ok = false;
        if (item === 'walk') {
            const way = process.env.WAY.split(';').map(p => p.split(' ').map(Number)); let there = 0; const fell = () => log.split('\n').filter(l => new RegExp(`INFO\\]: ${NAME} (?!joined|left|lost|has )`).test(l)).length;
            for (let i = 0; i < Number(num) && !fell() && Date.now() - begin < Number(seconds) * 1000; i++) { const [x, y, z] = way[i % way.length], near = () => Math.hypot(state.gameplay.position.x - x, state.gameplay.position.z - z) < 3; socket.timeout(900000).emit('run-command', NAME, { name: 'goToCoordinates', params: { x, y, z, closeness: 1 } }, () => {}); await until(() => near() || fell(), 60); if (near() && !fell()) there++; await sleep(500); }
            ok = there === Number(num) && !fell(); if (!ok) failed++; console.log(`${ok ? 'PASS' : 'FAIL'}  walk: ${there} of ${num} ways, ${((Date.now() - start) / 1000).toFixed(0)} s, ${fell()} deaths, health ${state.gameplay.health}`); continue;
        }
        while (!ok && Date.now() - begin < Number(seconds) * 1000) { // a fight or a fall ends the job, and the AI would call it again
            if (road) { const next = step(); if (!next) break; [item, num] = next.get; if (next.text !== was) { was = next.text; const line = `[road] ${((Date.now() - begin) / 60000).toFixed(1)} min: ${next.text}, health ${state.gameplay.health}, ${state.gameplay.dimension}`; console.log(line); appendFileSync(out, line + '\n'); } }
            const mark = readFileSync(out, 'utf8').length; socket.timeout(900000).emit('run-command', NAME, { name: 'getItem', params: { item, num: Number(num) } }, () => {});
            await sleep(2500); await until(() => state.action.isIdle || /\[route\] (Done|Not finished)/.test(readFileSync(out, 'utf8').slice(mark)) || Date.now() - begin > Number(seconds) * 1000, Math.max(1, Number(seconds)));
            await sleep(1500); ok = item === 'dragon' || road ? /THE DRAGON IS DEAD/.test(readFileSync(out, 'utf8')) : ['nether', 'overworld', 'end'].includes(item) ? String(state.gameplay.dimension).includes(item) : have(item) >= Number(num);
        }
        if (!ok) failed++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${num} ${item} after ${((Date.now() - start) / 1000).toFixed(0)} s  health ${state.gameplay.health}  at ${Object.values(state.gameplay.position).map(Math.round).join(' ')}`); if (left <= 0) break;
    }
    console.log(`seed ${seed}: ${((Date.now() - begin) / 1000).toFixed(0)} s, bag ${JSON.stringify(state.inventory.counts)}`);
} catch (error) { failed++; console.log('ERROR', error.message); } finally {
    const deaths = log.split('\n').filter(l => new RegExp(`INFO\\]: ${NAME} (?!joined|left|lost|has made|issued)`).test(l)).map(l => l.trim()); if (deaths.length) console.log('server:', deaths.join(' | '));
    socket?.close(); if (agent?.pid) spawnSync('taskkill', ['/PID', String(agent.pid), '/T', '/F']); command('stop'); await until(() => server.exitCode !== null, 15); if (server.exitCode === null) server.kill();
}
process.exit(failed ? 1 : 0);
