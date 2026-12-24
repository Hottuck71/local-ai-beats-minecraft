import test from 'node:test'; import assert from 'node:assert/strict'; import { spoken } from '../tools/voices.mjs';
test('only talk is spoken', () => {
    assert.equal(spoken('*ADMIN used goal*'), ''); assert.equal(spoken('Picking up item!'), ''); assert.equal(spoken('Exiting.'), '');
    assert.equal(spoken("(To Blaze) Let's get wood! \u{1F600}"), "Let's get wood!");
    assert.equal(spoken('Bye !endConversation("Atlas")'), 'Bye'); assert.equal(spoken('Nice one! Go!'), 'Nice one! Go!');
    assert.ok(spoken('word '.repeat(200)).length < 330);
});
