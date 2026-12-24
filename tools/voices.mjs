// Reads the AIs' chat aloud, each with its own Windows voice, one at a time. Works offline. Stop with Ctrl+C.
// Usage: node tools/voices.mjs         (start it before or after the AIs; it waits for them)
//        node tools/voices.mjs test    (each voice says one line)
// Voices, speed (-10 to 10) and pitch are in config\voices.json.
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import path from 'node:path'; import { fileURLToPath } from 'node:url';
const here = path.dirname(fileURLToPath(import.meta.url)), root = path.resolve(here, '..');
const voices = JSON.parse(readFileSync(process.env.VOICES_FILE ?? path.join(root, 'config/voices.json'), 'utf8'));
const port = process.env.TEST_PORT ?? JSON.parse(readFileSync(path.join(root, 'config/settings.json'), 'utf8')).mindserver_port;
const MAX_WAITING = 3, REPEAT_MS = 45000, MAX_CHARS = 320;

/** What to say for a chat line, or '' for lines that are not talk. */
export function spoken(text) {
    text = String(text).replace(/\s+/g, ' ').trim();
    if (/^\*.*\*$/.test(text) || /^(Exiting\.?|Agent stopped\.?|Self-prompting stopped\.?|Picking up item!?)$/i.test(text)) return '';
    text = text.replace(/^\(To \w+\)\s*/, '').replace(/![a-z]\w*(\([^)]*\))?/gi, '').replace(/[*_`#]/g, ' ').replace(/[\p{Extended_Pictographic}\u200d\ufe0f\x00-\x1f]/gu, '').replace(/\s+/g, ' ').trim();
    return text.length > MAX_CHARS ? `${text.slice(0, MAX_CHARS).replace(/\s\S*$/, '')}...` : text;
}

function start() {
    const speaker = spawn('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(here, 'voices.ps1')], { stdio: ['pipe', 'pipe', 'inherit'], windowsHide: true });
    const waiting = [], last = new Map(); let busy = true, count = 0, idle = () => {};
    const next = () => {
        const item = waiting.shift(); busy = Boolean(item); if (!item) return idle();
        console.log(`${item.name}: ${item.text}`);
        const wav = process.env.VOICES_WAV ? path.join(process.env.VOICES_WAV, `${++count}-${item.name}.wav`) : null;
        speaker.stdin.write(`${Buffer.from(JSON.stringify({ speed: 0, pitch: '+0%', ...voices[item.name], text: item.text, wav })).toString('base64')}\n`);
    };
    let rest = '';
    speaker.stdout.on('data', data => { const lines = (rest + data).split(/\r?\n/); rest = lines.pop(); for (const line of lines) { if (line !== 'done') console.log(`(${line})`); next(); } });
    speaker.on('exit', () => { console.error('The Windows voice stopped.'); process.exit(1); });
    return {
        say(name, chat) {
            const text = spoken(chat), key = `${name}:${text}`; if (!text || Date.now() - (last.get(key) ?? 0) < REPEAT_MS) return;
            last.set(key, Date.now()); waiting.push({ name, text });
            while (waiting.length > MAX_WAITING) waiting.shift(); // stay close to what is on screen
            if (!busy) next();
        },
        done: () => new Promise(resolve => { idle = resolve; }),
    };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
    const voice = start();
    if (process.argv[2] === 'test') {
        for (const name of Object.keys(voices)) voice.say(name, `Hi, I am ${name}. This is how I sound in the video.`);
        await voice.done(); process.exit(0);
    }
    const { io } = createRequire(path.join(root, 'mindcraft-ce', 'package.json'))('socket.io-client');
    const socket = io(`http://127.0.0.1:${port}`);
    socket.on('connect', () => { console.log('Listening to the AIs.'); socket.emit('listen-to-agents'); });
    socket.on('disconnect', () => console.log('The AIs stopped. Waiting for them to come back...'));
    socket.on('bot-output', (name, text) => { if (voices[name]) voice.say(name, text); });
    console.log('Waiting for the AIs. Leave this window open.');
}
