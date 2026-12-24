// Measures how often the model picks the right next step in situations Atlas really met. Usage: node tests/decisions.mjs 4 qwen3.5:9b think
import { readFileSync } from 'node:fs'; import path from 'node:path'; import { fileURLToPath, pathToFileURL } from 'node:url';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'), ce = path.join(root, 'mindcraft-ce'); process.chdir(ce);
const load = f => import(pathToFileURL(path.join(ce, f)).href), json = f => JSON.parse(readFileSync(f, 'utf8'));
(await load('src/agent/settings.js')).setSettings({ ...(await load('settings.js')).default, ...json(path.join(root, 'config/settings.json')) });
const { getToolDefinitions, getToolDocs } = await load('src/agent/commands/tool_registry.js');
const { createModel } = await load('src/models/_model_map.js'); const { sendToolRequest } = await load('src/models/_tool_request.js');
const { narrationInstructions } = await load('src/agent/narration.js');
const profile = json(path.join(root, 'config/atlas.json')), agent = { blocked_actions: ['!newAction', '!searchWiki'] };
const tools = getToolDefinitions(agent), base = profile.conversing;
const fill = text => text.replaceAll('$NAME', 'Atlas').replaceAll('$COMMAND_DOCS', getToolDocs(agent)).replaceAll('$NARRATION_RULES', narrationInstructions(profile)).replace(/\$[A-Z_]+/g, '');
const { askToAct } = await import(pathToFileURL(path.join(root, 'modules/act_not_talk.js')).href);
const u = c => ({ role: 'user', content: 'ADMIN: ' + c }), a = c => ({ role: 'assistant', content: c }), s = c => ({ role: 'user', content: 'SYSTEM: ' + c });
const call = (name, args) => a('Tool call ' + name + ': ' + JSON.stringify(args));
const failedCoal = [u('Collect 3 logs.'), call('collectBlocks', { type: 'coal_ore', num: 2 }), s('collectBlocks: [blocked: incomplete] Broke 0/2 coal_ore. You need a suitable tool, such as a wooden_pickaxe.'), a('I need coal for torches. Let me search for coal ore nearby.')];
const cases = [
    ['planks from logs', 'acacia_log: 2, acacia_planks: 2, stick: 4', 'Craft all your logs into planks.', ['craftRecipe:acacia_planks']],
    ['table, too few planks', 'acacia_log: 2, acacia_planks: 2, stick: 4', 'Craft a crafting table.', ['craftRecipe:acacia_planks']],
    ['pickaxe, needs a table', 'acacia_planks: 8, stick: 4', 'Craft a wooden pickaxe.', ['craftRecipe:crafting_table']],
    ['pickaxe, all ready', 'acacia_planks: 7, stick: 4, crafting_table: 1', 'Craft a wooden pickaxe.', ['craftRecipe:wooden_pickaxe', 'placeHere:crafting_table']],
    ['stone with a pickaxe', 'wooden_pickaxe: 1, stick: 2', 'Mine 4 stone blocks to get cobblestone.', ['collectBlocks:stone']],
    ['stone without a pickaxe', 'acacia_log: 3', 'Mine 4 stone blocks to get cobblestone.', ['craftRecipe:acacia_planks']],
    ['stone pickaxe', 'cobblestone: 5, stick: 2, crafting_table: 1', 'Craft a stone pickaxe.', ['craftRecipe:stone_pickaxe', 'placeHere:crafting_table']],
    ['walk somewhere', 'dirt: 4', 'Walk to x=145, z=121. The ground there is near y=65.', ['goToCoordinates:145']],
];
const rounds = Number(process.argv[2] ?? 2);
// a lookup is not the final step, but it is a sensible one: counted apart from right and wrong
const lookups = new Set(['craftable', 'getCraftingPlan', 'inventory']);
const { execFileSync } = await import('node:child_process');
// the same tools the agent really gets
const settingsNow = json(path.join(root, 'config/settings.json'));
const offered = getToolDefinitions({ blocked_actions: settingsNow.blocked_actions });
const config = structuredClone(profile.model);
config.model = process.argv[3] ?? config.model;
config.params.think = process.argv[4] ? process.argv[4] === 'think' : config.params.think;
const model = createModel(config), system = fill(base).replace(getToolDocs(agent), () => JSON.stringify(offered, null, 2));
const ask = async (bag, order) => {
    const state = { role: 'user', content: 'CURRENT STATE (fresh, takes precedence over older observations):\nPosition: 128 65 86. Health: 20/20. Hunger: 18/20. Time: Morning. Biome: savanna.\nNEARBY_BLOCKS: grass_block, dirt, stone, coal_ore, acacia_log, acacia_leaves\nINVENTORY: ' + bag };
    const request = (messages, list) => sendToolRequest(model, [...messages, state], system, list, null, { signal: AbortSignal.timeout(90000) });
    return askToAct(request, [...failedCoal, u(order)], offered);
};
await ask('dirt: 1', 'What is your name?'); // load the model first, so loading is not counted
let right = 0, looked = 0, n = 0; const wrong = {}, times = [];
for (let round = 0; round < rounds; round++) for (const [label, bag, order, good] of cases) {
    const start = Date.now(); const [, calls] = await ask(bag, order); times.push((Date.now() - start) / 1000); n++;
    const c = calls[0], did = c ? c.name + ':' + (c.arguments.recipe_name ?? c.arguments.type ?? c.arguments.item_name ?? c.arguments.x ?? '') : 'only talked';
    if (good.includes(did)) right++; else if (lookups.has(c?.name)) looked++; else { const key = label + ' -> ' + did; wrong[key] = (wrong[key] ?? 0) + 1; }
}
times.sort((x, y) => x - y);
const vram = execFileSync('nvidia-smi', ['--query-gpu=memory.used,memory.free', '--format=csv,noheader']).toString().trim();
const loaded = (await (await fetch('http://127.0.0.1:11434/api/ps')).json()).models.map(m => `${m.name} ${Math.round(100 * m.size_vram / m.size)}% on GPU`).join(', ');
console.log(`${config.model} thinking ${config.params.think ? 'ON' : 'OFF'}: ${right} right + ${looked} lookups of ${n}; typical ${times[n >> 1].toFixed(1)}s, slowest ${times.at(-1).toFixed(1)}s\n   wrong: ${Object.entries(wrong).map(([k, v]) => v + 'x ' + k).join(' | ') || 'none'}\n   VRAM used, free: ${vram}; loaded: ${loaded}`);
