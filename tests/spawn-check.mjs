// Joins as a spectator for a few seconds and reports what is around the starting point: trees, stone, water, animals.
import { createRequire } from 'node:module'; import path from 'node:path'; import { fileURLToPath } from 'node:url';
const load = createRequire(path.join(path.dirname(fileURLToPath(import.meta.url)), '../mindcraft-ce/package.json'));
const bot = load('mineflayer').createBot({ host: '127.0.0.1', port: Number(process.env.CHECK_PORT ?? 25565), username: 'SpawnCheck', auth: 'offline', version: '1.21.11' });
bot.on('error', e => { console.error(e.message); process.exit(1); });
bot.once('spawn', async () => {
    await bot.waitForChunksToLoad(); await new Promise(done => setTimeout(done, 4000));
    const p = bot.entity.position, near = (test, range) => { const ids = Object.values(bot.registry.blocksByName).filter(b => test(b.name)).map(b => b.id); const all = bot.findBlocks({ matching: ids, maxDistance: range, count: 400 }); return `${all.length}${all[0] ? `, nearest ${Math.round(all[0].distanceTo(p))} blocks` : ''}`; };
    console.log(`mode ${bot.game.gameMode}, at ${p.floored()}, time ${bot.time.timeOfDay}, biome ${bot.registry.biomes[bot.blockAt(p.offset(0, -1, 0))?.biome?.id]?.name}`);
    console.log('logs within 48:', near(n => /_log$/.test(n), 48)); console.log('stone within 32:', near(n => n === 'stone', 32));
    console.log('water within 32:', near(n => n === 'water', 32)); console.log('iron ore within 64:', near(n => /iron_ore$/.test(n), 64));
    const mobs = {}; for (const e of Object.values(bot.entities)) if (e.name && e !== bot.entity) mobs[e.name] = (mobs[e.name] ?? 0) + 1; console.log('creatures:', JSON.stringify(mobs));
    bot.quit(); setTimeout(() => process.exit(0), 500);
});
setTimeout(() => { console.error('timed out'); process.exit(1); }, 40000);
