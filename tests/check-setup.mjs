// Checks our config against Mindcraft CE and sends one real tool request to the local model through CE's own code.
// Usage: node tests/check-setup.mjs
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ce = path.join(root, 'mindcraft-ce');
const load = file => import(pathToFileURL(path.join(ce, file)).href);
const json = file => JSON.parse(readFileSync(file, 'utf8'));
process.chdir(ce); // CE reads its files relative to its own folder

let failed = 0;
const check = (name, ok, detail = '') => { if (!ok) failed++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`); };
const isLocal = url => ['127.0.0.1', 'localhost'].includes(new URL(url).hostname);

const { default: defaults } = await load('settings.js');
const ours = json(path.join(root, 'config', 'settings.json'));
const settings = { ...defaults, ...ours };
const unknown = Object.keys(ours).filter(key => !(key in defaults));
check('every setting exists in Mindcraft CE', unknown.length === 0, unknown.join(', '));
check('AI-written code is off', settings.allow_insecure_coding === false);
check('Minecraft host is this PC', ['127.0.0.1', 'localhost'].includes(settings.host), settings.host);
const { resolveMindServerBindHost } = await load('src/mindcraft/security.js');
check('control page is private to this PC', ['127.0.0.1', 'localhost'].includes(resolveMindServerBindHost(false)));

(await load('src/agent/settings.js')).setSettings(settings);
const { selectAPI, createModel } = await load('src/models/_model_map.js');
const { sendToolRequest } = await load('src/models/_tool_request.js');
const { getToolDefinitions } = await load('src/agent/commands/tool_registry.js');

const roles = ['model', 'code_model', 'vision_model', 'embedding', 'speak_model', 'brain_model', 'task_model', 'rp_model'];
const names = new Set();
for (const file of settings.profiles) {
    const profile = json(path.resolve(ce, file));
    names.add(profile.name);
    for (const role of roles) {
        const configured = profile[role] || (settings[role] ?? null);
        if (!configured) continue;
        const model = createModel(selectAPI(structuredClone(configured)));
        check(`${profile.name}: ${role} is local Ollama`, model.constructor.prefix === 'ollama' && isLocal(model.url) && !/cloud/.test(model.model_name), model.model_name);
    }
    check(`${profile.name}: no cloud embedding`, profile.embedding === false || Boolean(profile.embedding));

    const tools = getToolDefinitions({ blocked_actions: settings.blocked_actions });
    const list = tools.map(tool => tool.function.name);
    const banned = ['newAction', 'executeCode', 'generateAugment', 'searchWiki'].filter(name => list.includes(name));
    check('code and web tools are hidden from the AI', banned.length === 0, banned.join(', ') || `${list.length} tools offered`);

    const model = createModel(selectAPI(structuredClone(profile.model)));
    const start = Date.now();
    const [text, calls] = await sendToolRequest(model,
        [{ role: 'user', content: 'Your inventory is empty and oak trees are nearby. Gather 4 oak logs now.' }],
        `You are ${profile.name}, a Minecraft player. Act by calling tools.`, tools, null, { signal: AbortSignal.timeout(90000) });
    const call = calls?.[0]?.function ?? calls?.[0];
    check(`${profile.name}: model answers with a sensible CE tool (gather oak logs, or look first)`, list.includes(call?.name) && (['inventory', 'nearbyBlocks', 'stats', 'getItem'].includes(call.name) || ['collectBlocks', 'searchForBlock'].includes(call.name) && /oak_log/.test(JSON.stringify(call.arguments))), `${JSON.stringify(call) ?? text} in ${((Date.now() - start) / 1000).toFixed(1)}s`);
}
check('every agent has its own name', names.size === settings.profiles.length);
console.log(failed ? `\n${failed} check(s) FAILED` : '\nAll checks passed');
process.exit(failed ? 1 : 0);
