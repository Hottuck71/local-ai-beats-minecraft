// For testing only: asks a practice server where things are in a seed. The AIs never see this.
// Usage: node tests/locate.mjs seed [seed ...]   (one server after the other, port 25590)
import { spawn } from 'node:child_process'; import { copyFileSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'; import path from 'node:path'; import { fileURLToPath } from 'node:url';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'), dir = path.join(root, 'arena/locate'), sleep = ms => new Promise(ok => setTimeout(ok, ms));
for (const seed of process.argv.slice(2)) {
    rmSync(dir, { recursive: true, force: true }); mkdirSync(dir, { recursive: true }); for (const f of ['server.jar', 'eula.txt']) copyFileSync(path.join(root, 'server', f), path.join(dir, f));
    writeFileSync(path.join(dir, 'server.properties'), `server-ip=127.0.0.1\nserver-port=25590\nonline-mode=false\nlevel-seed=${seed}\nview-distance=4\n`);
    const server = spawn(path.join(root, 'java/bin/java.exe'), ['-Xmx900M', '-jar', 'server.jar', 'nogui'], { cwd: dir }); let log = ''; server.stdout.on('data', d => { log += d; });
    for (let i = 0; i < 300 && !/Done \(/.test(log); i++) await sleep(250);
    for (const c of ['execute in minecraft:the_nether positioned 0 64 0 run locate structure minecraft:fortress', 'execute in minecraft:the_nether positioned 0 64 0 run locate biome minecraft:warped_forest', 'locate structure minecraft:stronghold']) { server.stdin.write(c + '\n'); await sleep(2500); }
    server.stdin.write('stop\n'); await new Promise(ok => { server.on('exit', ok); setTimeout(ok, 15000); }); if (server.exitCode === null) server.kill();
    console.log(`seed ${seed}`); for (const l of log.split('\n').filter(l => /nearest|Could not/.test(l))) console.log('  ', l.replace(/^.*?INFO\]: /, '').trim());
}
