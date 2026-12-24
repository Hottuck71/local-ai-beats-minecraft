// node craftclose.cjs <port> <fix|nofix>: closes the crafting table at every possible click of a shield craft, then crafts again
const { createRequire } = require('module'), fs = require('fs'), req = createRequire(require('path').join(__dirname, '../mindcraft-ce/package.json'));
const mineflayer = req('mineflayer'), bot = mineflayer.createBot({ host: '127.0.0.1', port: +process.argv[2], username: 'CraftTest', version: '1.21.11', auth: 'offline' });
if (process.argv[3] === 'fix') { const line = fs.readFileSync(require('path').join(__dirname, '../modules/route.js'), 'utf8').split('\n').find(l => l.trimEnd().endsWith('// craft')); eval(line); }
const sleep = ms => new Promise(r => setTimeout(r, ms));
bot.on('kicked', r => console.log('kicked', r)); bot.on('error', e => console.log('error', e.message));
bot.once('spawn', async () => {
    const id = n => bot.registry.itemsByName[n].id, count = n => bot.inventory.count(id(n));
    for (let i = 0; i < 60 && !(count('oak_planks') > 100 && count('iron_ingot') > 20); i++) await sleep(1000);
    for (let i = 0; i < 90 && !bot.findBlock({ matching: bot.registry.blocksByName.crafting_table.id, maxDistance: 4 }); i++) await sleep(1000);
    const table = bot.findBlock({ matching: bot.registry.blocksByName.crafting_table.id, maxDistance: 5 }); console.log('table', !!table, 'planks', count('oak_planks'), 'iron', count('iron_ingot'));
    let bad = 0; for (let k = 1; k <= 16; k++) {
        let clicks = 0, shut = false; const write = bot._client.write; bot._client.write = function (n, d) { const r = write.call(this, n, d); if (n === 'window_click' && ++clicks === k && bot.currentWindow && !shut) { shut = true; setImmediate(() => { if (bot.currentWindow) bot.closeWindow(bot.currentWindow); }); } return r; };
        const recipe = bot.recipesFor(id('shield'), null, 1, table)[0]; const how = await Promise.race([bot.craft(recipe, 1, table).then(() => 'made', e => 'error: ' + e.message), sleep(8000).then(() => 'HUNG')]); bot._client.write = write; await sleep(700);
        const again = await Promise.race([bot.craft(bot.recipesFor(id('shield'), null, 1, table)[0], 1, table).then(() => 'made', e => 'error: ' + e.message), sleep(8000).then(() => 'HUNG')]); await sleep(400);
        console.log(`closed at click ${k} (${shut}): ${how}; next craft: ${again}; shields ${count('shield')}, planks ${count('oak_planks')}, iron ${count('iron_ingot')}, clicks ${clicks}`); if (how === 'HUNG' || again !== 'made') bad++;
    }
    console.log(bad ? `${bad} BAD` : 'ALL GOOD'); process.exit(0);
});
