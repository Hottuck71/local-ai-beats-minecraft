// Gives every AI in the game the same mission, or stops them. The AIs decide how to do it.
// Usage: node tools/give-goal.mjs                      (the standard mission)
//        node tools/give-goal.mjs "Build a small house" (your own)
//        node tools/give-goal.mjs stop
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import path from 'node:path'; import { fileURLToPath } from 'node:url';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { io } = createRequire(path.join(root, 'mindcraft-ce', 'package.json'))('socket.io-client');
const settings = JSON.parse(readFileSync(path.join(root, 'config/settings.json'), 'utf8'));
const names = settings.profiles.map(file => JSON.parse(readFileSync(path.resolve(root, 'mindcraft-ce', file), 'utf8')).name);
const words = process.argv.slice(2).join(' ').trim();
const mission = other => words || `Beat Minecraft in survival mode with ${other}: kill the Ender Dragon. Follow ROAD TO THE DRAGON step by step and do its NEXT step now. Stay alive.`;

const socket = io(`http://127.0.0.1:${settings.mindserver_port}`, { timeout: 5000 });
socket.on('connect_error', () => { console.error('The AIs are not running. Start them with start-agent.ps1 first.'); process.exit(1); });
await new Promise(done => socket.on('connect', done));
let failed = false;
for (const name of names) {
    const other = names.filter(n => n !== name).join(' and ') || 'nobody else';
    const command = words === 'stop' ? { name: 'endGoal', params: {} } : { name: 'goal', params: { selfPrompt: mission(other) } };
    await new Promise(done => socket.timeout(15000).emit('run-command', name, command, (error, reply) => { const wrong = error?.message ?? reply?.error; failed ||= Boolean(wrong); console.log(`${name}: ${wrong ?? (words === 'stop' ? 'goal ended' : 'has the mission')}`); done(); }));
    if (words === 'stop') await new Promise(done => socket.timeout(15000).emit('run-command', name, { name: 'stop', params: {} }, done));
}
process.exit(failed ? 1 : 0);
