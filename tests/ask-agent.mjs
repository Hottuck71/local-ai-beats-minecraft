// Sends a running agent a request and shows what it says and what really changed in its inventory.
// Usage: node tests/ask-agent.mjs Atlas "Gather 3 logs" 60
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { io } = createRequire(path.join(root, 'mindcraft-ce', 'package.json'))('socket.io-client');
const [name = 'Atlas', message = 'What do you see around you?', seconds = '60'] = process.argv.slice(2);

const socket = io('http://127.0.0.1:8080', { timeout: 5000 });
const run = command => new Promise(done => socket.timeout(15000).emit('run-command', name, { name: command, params: {}, args: [] }, (err, reply) =>
    done(err ? `no answer: ${err.message}` : typeof reply === 'string' ? reply : reply?.result ?? reply?.message ?? JSON.stringify(reply))));
const wait = ms => new Promise(done => setTimeout(done, ms));
socket.on('connect_error', err => { console.error('Cannot reach the control page:', err.message); process.exit(1); });
await new Promise(done => socket.on('connect', done));

const start = Date.now();
const stamp = () => `${((Date.now() - start) / 1000).toFixed(1).padStart(5)}s`;
socket.on('bot-output', (agent, text) => { if (agent === name) console.log(stamp(), String(text).replace(/\s+/g, ' ').slice(0, 400)); });
socket.emit('listen-to-agents');
console.log('BEFORE', String(await run('!inventory')).trim(), '\n---');
socket.emit('send-message', name, { from: 'ADMIN', message });
await wait(Number(seconds) * 1000);
console.log('---\nAFTER', String(await run('!inventory')).trim());
console.log(String(await run('!stats')).trim());
socket.close();
