// Checks our add-on without a game or model. Run: node --test tests/add-on.test.mjs
import test from 'node:test'; import assert from 'node:assert/strict';
import { askToAct, cleanHistory, honestRecipes } from '../modules/act_not_talk.js';
const call = { id: 'x', name: 'collectBlocks', arguments: {} };
test('a reply that acts is passed through untouched', async () => {
    let n = 0; const reply = ['ok', [call]];
    assert.equal(await askToAct(async () => { n++; return reply; }, [{ role: 'user', content: 'go' }], [{}]), reply); assert.equal(n, 1);
});
test('an announcement is asked again, and a plain answer is kept', async () => {
    const replies = [["I'll do it", []], ['', [call]]];
    assert.equal((await askToAct(async () => replies.shift(), [{ role: 'user', content: 'go' }], [{}]))[1].length, 1);
    assert.equal((await askToAct(async () => ['I am Atlas.', []], [{ role: 'user', content: 'who?' }], [{}]))[0], 'I am Atlas.');
});
test('past calls become real calls with their results, and announcements are not shown', () => {
    const out = cleanHistory([{ role: 'user', content: 'A' }, { role: 'assistant', content: 'Tool call craftRecipe: {"recipe_name":"stick","num":4}' }, { role: 'system', content: 'craftRecipe: done' }, { role: 'assistant', content: "I'll mine now." }]);
    assert.equal(out[1].tool_calls[0].function.name, 'craftRecipe'); assert.deepEqual([out[2].role, out[2].tool_call_id, out[2].content], ['tool', out[1].tool_calls[0].id, 'done']);
    assert.ok(!JSON.stringify(out).includes("I'll mine now"));
});
test('crafting errors say any wood works, but planks still name their own log', () => {
    assert.match(honestRecipes('You do not have the resources to craft a wooden_pickaxe. It requires: oak_planks: 3, stick: 2.'), /ANY one wood type.*: 3, stick: 2/);
    assert.match(honestRecipes('You do not have the resources to craft a oak_planks. It requires: oak_log: 1.'), /oak_log: 1 \(for other wood/);
    assert.equal(honestRecipes('Successfully crafted stick'), 'Successfully crafted stick');
});
test('talk on the side gives one spoken line, and nothing twice', async () => {
    const { line } = await import('../mindcraft-ce/extra_modules/open_talk.js');
    assert.equal(line('Atlas: "I found some iron down here!"'), 'I found some iron down here!');
    assert.equal(line('(To Blaze) Watch out, a creeper.'), 'Watch out, a creeper.');
    assert.equal(line('I will use getItem now.'), ''); assert.equal(line('{"name": "x"}'), ''); assert.equal(line(''), '');
    assert.equal(line('I found some iron down here again!', ['I found some iron down here!']), '');
    assert.ok(line('One sentence that is fine. ' + 'and then it goes on '.repeat(20)).length < 171);
});
