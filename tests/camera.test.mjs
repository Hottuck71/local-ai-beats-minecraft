// Tests the automatic camera on the practice server with two walking dummies. No AI runs. Usage: node tests/camera.test.mjs
// To look at it yourself: node tests/camera.test.mjs demo, then join localhost:25566 (closes after 4 minutes).
import { spawn, spawnSync } from 'node:child_process'; import { mkdirSync, rmSync, writeFileSync, existsSync, copyFileSync } from 'node:fs';
import { createRequire } from 'node:module'; import { createServer } from 'node:net'; import path from 'node:path'; import { fileURLToPath } from 'node:url';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'), arena = path.join(root, 'arena'), world = path.join(arena, 'world'), PORT = 25566;
await new Promise((ok, no) => { const p = createServer().once('error', () => no(new Error('The practice server is already running.'))).listen(PORT, '127.0.0.1', () => p.close(ok)); });
rmSync(world, { recursive: true, force: true }); mkdirSync(path.join(world, 'datapacks'), { recursive: true }); // only ever the practice world
for (const f of ['server.jar', 'eula.txt']) if (!existsSync(path.join(arena, f))) copyFileSync(path.join(root, 'server', f), path.join(arena, f));
writeFileSync(path.join(arena, 'server.properties'), `server-ip=127.0.0.1\nserver-port=${PORT}\nonline-mode=false\nenforce-secure-profile=false\nlevel-seed=2026\ndifficulty=peaceful\nspawn-protection=0\nallow-flight=true\nview-distance=8\nsimulation-distance=6\nmax-players=6\n`);
spawnSync(process.execPath, [path.join(root, 'tools/setup-look.mjs')], { env: { ...process.env, LOOK_WORLD: world, LOOK_AGENTS: 'Atlas,Blaze' }, stdio: 'inherit' });
const server = spawn(path.join(root, 'java/bin/java.exe'), ['-Xmx2G', '-jar', 'server.jar', 'nogui'], { cwd: arena });
let log = ''; server.stdout.on('data', d => { log += d; });
const sleep = ms => new Promise(ok => setTimeout(ok, ms)), command = t => server.stdin.write(t + '\n');
const until = async (test, s) => { for (let i = 0; i < s * 10; i++) { if (await test()) return true; await sleep(100); } return false; };
let failed = 0; const check = (ok, text) => { if (!ok) failed++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${text}`); };
const { createBot } = createRequire(path.join(root, 'mindcraft-ce/package.json'))('mineflayer'), join = async name => { const b = createBot({ host: '127.0.0.1', port: PORT, username: name, auth: 'offline', version: '1.21.11' }); b.on('error', e => console.log(name, e.message)); b.on('kicked', r => console.log(name, 'kicked', JSON.stringify(r))); await new Promise(ok => b.once('spawn', ok)); return b; };
try {
    if (!await until(() => /Done \(/.test(log), 60)) throw new Error('server did not start');
    const bad = log.match(/.*(Failed to load function|Couldn't load|Whilst parsing).*/g); check(!bad, `the pack loads without errors ${bad ?? ''}`);
    if (process.argv[2] === 'demo') {
        command('difficulty peaceful'); command('time set 1000'); const bots = [await join('Atlas'), await join('Blaze')]; console.log('Join localhost:25566');
        for (let i = 0; i < 480; i++) { for (const [k, b] of bots.entries()) { if (i % 6 === 0) b.look(Math.floor(i / 6) * 0.9 + k * 3, 0, true); b.setControlState('forward', i % 12 < 9); b.setControlState('jump', Boolean(b.entity.isCollidedHorizontally || b.entity.isInWater)); } await sleep(500); }
        bots.forEach(b => b.quit()); throw new Error('demo over');
    }
    // a stone floor high in the air, so the ground is the same every time
    command('forceload add -48 -48 48 48'); await sleep(1500); command('fill -40 199 -40 40 199 40 stone'); command('setworldspawn 0 200 0');
    let viewer = await join('Viewer'), cam = null; const watch = () => { viewer._client.on('camera', p => { if (p.cameraId === viewer.entity.id || viewer.entities[p.cameraId]) cam = p.cameraId; }); }; watch();
    const atlas = await join('Atlas'), blaze = await join('Blaze'); command('tp Atlas 0 200 0'); command('tp Blaze 25 200 25');
    const target = () => cam === viewer.entity.id ? 'free' : viewer.entities[cam]?.username ? `eyes of ${viewer.entities[cam].username}` : viewer.entities[cam]?.name === 'item_display' ? (atlas._ended ? 'Blaze' : viewer.entities[cam].position.distanceTo(atlas.entity.position) < viewer.entities[cam].position.distanceTo(blaze.entity.position) ? 'Atlas' : 'Blaze') : `? ${cam}`;
    const gap = b => viewer.entities[cam]?.position.distanceTo(b.entity.position) ?? 999;
    check(await until(() => target() === 'Atlas', 5), `the spectator is on the camera of Atlas by itself (${target()})`);
    atlas.setControlState('forward', true); atlas.setControlState('sprint', true); const gaps = []; let jump = 0, last = null;
    for (let i = 0; i < 50; i++) { if (i % 12 === 0) atlas.look(i / 12 * 1.5, 0, true); await sleep(100); if (target() === 'Atlas') gaps.push(gap(atlas)); const p = viewer.entities[cam]?.position.clone(); if (p && last) jump = Math.max(jump, p.distanceTo(last)); last = p; }
    atlas.clearControlStates(); check(gaps.length > 40 && Math.min(...gaps) > 2 && Math.max(...gaps) < 7, `follows a running Atlas, ${Math.min(...gaps).toFixed(1)} to ${Math.max(...gaps).toFixed(1)} blocks away, biggest step in 0.1 s ${jump.toFixed(1)}`);
    check(await until(() => target() === 'Blaze', 20), `changes to Blaze after a while (${target()})`);
    await sleep(3500); command('difficulty normal'); command('gamemode survival Atlas'); command('damage Atlas 1'); check(await until(() => target() === 'Atlas', 2), `cuts to Atlas when Atlas gets hurt (${target()})`);
    command('scoreboard players set #mode cam 2'); // stay with Atlas for the next checks
    const at = () => { const p = atlas.entity.position.floored(); return [p.x, p.y, p.z]; }; let [x, y, z] = at();
    command(`fill ${x - 1} ${y} ${z - 1} ${x + 1} ${y + 2} ${z + 1} stone hollow`); command(`tp Atlas ${x + .5} ${y} ${z + .5}`); command(`fill ${x} ${y} ${z} ${x} ${y + 1} ${z} air`);
    { let eyes = 0; for (let i = 0; i < 40; i++) { await sleep(100); if (target() !== 'Atlas') eyes++; } check(!eyes && gap(atlas) > 2 && gap(atlas) < 6, `walled in: stays outside Atlas, ${gap(atlas).toFixed(1)} blocks away (${eyes} of 40 looks elsewhere)`); }
    { const nv = viewer.registry.effectsByName.NightVision?.id, has = b => Object.values(b.entity.effects ?? {}).some(e => e.id === nv); check(nv !== undefined && has(viewer) && !has(atlas) && !has(blaze), `night vision for the spectator only (${has(viewer)}, ${has(atlas)}, ${has(blaze)})`); }
    command(`fill ${x - 1} ${y} ${z - 1} ${x + 1} ${y + 2} ${z + 1} air`); check(await until(() => target() === 'Atlas', 8), `opened up: back outside (${target()})`);
    command(`fill ${x - 6} ${y} ${z - 1} ${x + 6} ${y + 2} ${z + 1} stone`); command(`fill ${x - 6} ${y} ${z} ${x + 6} ${y + 1} ${z} air`); await sleep(5000);
    { const p = viewer.entities[cam]?.position, b = p && viewer.blockAt(p); check(target() === 'Atlas' && b?.name === 'air' && gap(atlas) > 2, `in a tunnel: stays behind inside it (${target()}, ${gap(atlas).toFixed(1)} blocks, in ${b?.name})`); }
    { command(`fill ${x - 6} ${y} ${z - 1} ${x + 6} ${y + 2} ${z + 1} air`); command(`fill ${x - 1} ${y} ${z - 1} ${x + 1} ${y + 2} ${z + 1} stone`); command(`fill ${x} ${y} ${z} ${x + 1} ${y + 1} ${z} air`); command(`execute as @e[tag=cam0] run tp @s ${x - 3} ${y + 2} ${z + .5}`);
        let away = 0, seen = 0; for (let i = 0; i < 40; i++) { await sleep(100); const c = viewer.entities[cam], d = c && atlas.entity.position.minus(c.position); if (target() !== 'Atlas' || Math.hypot(d.x, d.z) < 0.15) continue; seen++; const l = Math.hypot(d.x, d.z); if ((-Math.sin(c.yaw) * d.x - Math.cos(c.yaw) * d.z) / l < 0.7) away++; }
        check(seen >= 20 && away <= 2, `in a tight corner it keeps looking at Atlas (${away} of ${seen} moments looked away)`); command(`fill ${x - 1} ${y} ${z - 1} ${x + 2} ${y + 2} ${z + 1} air`); }
    command('fill 380 199 380 420 199 420 stone'); command('forceload add 384 384 416 416'); await sleep(2500); command('fill 384 199 384 420 199 420 stone'); command('tp Blaze 400 200 400'); command('scoreboard players set #mode cam 3'); await sleep(300);
    check(await until(() => target() === 'Blaze' && gap(blaze) < 7, 8), `a cut to Blaze, 550 blocks away, arrives (${target()})`);
    viewer.quit(); await sleep(1500); cam = null; viewer = await join('Viewer'); watch(); check(await until(() => target() === 'Blaze' && gap(blaze) < 7, 8), `leaving and joining again: on camera (${target()})`);
    command('tp Blaze 25 200 25'); command('scoreboard players set #mode cam 2'); await until(() => target() === 'Atlas', 8);
    viewer.chat('/trigger camera set 3'); check(await until(() => target() === 'Blaze', 3), `/trigger camera set 3 stays with Blaze (${target()})`);
    viewer.setControlState('sneak', true); await sleep(400); viewer.setControlState('sneak', false); check(await until(() => target() === 'free', 3), `Shift gives free flight (${target()})`);
    await sleep(2000); check(target() === 'free', 'and stays free'); viewer.chat('/trigger camera'); check(await until(() => target() !== 'free', 3), `/trigger camera follows again (${target()})`);
    command('execute in minecraft:the_nether run fill -5 99 -5 5 105 5 air'); command('scoreboard players set #mode cam 2'); await sleep(500); command('execute in minecraft:the_nether run forceload add -16 -16 16 16'); await sleep(2500); command('execute in minecraft:the_nether run fill -8 99 -8 8 108 8 air'); command('execute in minecraft:the_nether run fill -8 99 -8 8 99 8 stone'); command('execute in minecraft:the_nether run tp Atlas 0 100 0');
    check(await until(() => /nether/.test(viewer.game.dimension) && target() === 'Atlas' && gap(atlas) < 7, 10), `follows Atlas into the Nether (${viewer.game.dimension}, ${target()})`);
    command('scoreboard players set #mode cam 1'); atlas.quit(); check(await until(() => target() === 'Blaze', 5), `Atlas leaves: shows Blaze (${target()})`);
    viewer.quit(); blaze.quit();
} catch (e) { failed++; console.log('ERROR', e.message); } finally { command('stop'); await until(() => server.exitCode !== null, 15); if (server.exitCode === null) server.kill(); }
if (failed) console.log(log.split('\n').filter(l => /WARN|ERROR|Unknown|Incorrect|<--/.test(l)).slice(0, 15).join('\n'));
console.log(failed ? `${failed} failed` : 'All passed'); process.exit(failed ? 1 : 0);
