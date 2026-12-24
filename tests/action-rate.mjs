// Measures how often the model really calls a tool, with different histories and instructions.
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
// the real history that made Atlas stop acting on 2026-12-22
const bad = [u('Craft 4 sticks.'), a('Tool call craftRecipe: {"recipe_name":"stick","num":4}'), s('craftRecipe: Successfully crafted stick, you now have 16 stick.'), a("Got it, 4 sticks crafted."), s('Recent behaviors log: Fighting zombie!'),
    u('Craft a crafting table.'), a("Crafting a crafting table. Actually, let me just try to craft it."), u('Craft a wooden pickaxe.'), a('Crafting a wooden pickaxe. I have sticks and acacia_planks, which is perfect for this. Let me craft it now.'),
    u('Mine 4 stone blocks to get cobblestone.'), a("Mining 4 stone blocks to get cobblestone. I'll start breaking the nearest stone blocks now.")];
const requests = ['Craft a crafting table.', 'Walk to x=155, z=101.', 'Craft a wooden pickaxe.', 'Mine 4 stone blocks to get cobblestone.', 'Collect 2 logs.'].map(u);
const questions = ['How are you feeling?', 'What is your name?', 'Do you like exploring?', 'What do you think of this biome?'].map(u);
const system = fill(base) + '\nInventory: 4 acacia_planks, 16 stick. Position: 151 67 89. Biome: savanna.';
const model = createModel(structuredClone(profile.model));
const plain = (messages, list) => sendToolRequest(model, messages, system, list, null, { signal: AbortSignal.timeout(60000) });
const ways = { 'without the add-on': plain, 'with the add-on': (messages, list) => askToAct(plain, messages, list) };
const looks = new Set(['stats', 'inventory', 'nearbyBlocks', 'entities', 'craftable', 'modes', 'savedPlaces', 'searchForBlock', 'recall', 'places']);
for (const [label, way] of Object.entries(ways)) {
    for (const [kind, list] of [['asked to act', requests], ['asked a question', questions]]) {
        let acted = 0, n = 0, ms = Date.now();
        for (let round = 0; round < 3; round++) for (const q of list) { const [, calls] = await way([...bad, q], tools); n++; if (calls.some(c => !looks.has(c.name ?? c.function?.name))) acted++; }
        console.log(label.padEnd(20), kind.padEnd(18), `${acted} / ${n} did something in the game, ${((Date.now() - ms) / n / 1000).toFixed(1)}s each`);
    }
}
