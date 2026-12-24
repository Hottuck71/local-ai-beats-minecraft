// Mindcraft CE add-on. Lets the AIs talk like on a radio while they work on a mission.
// CE stops an AI's work when the other one speaks, and pauses its mission until an answer comes. Here a message just
// arrives: the AI reads it at its next decision and answers if it wants to. Everything said is also shown in chat, so
// viewers and tools\voices.mjs get it. The words are always the AI's own. Without a mission, CE's own talk is used.
// Long jobs leave an AI silent for minutes. So during a job it is asked now and then, on the side, for one line to the other
// one, and it answers what the other one says. That talk uses no tools and stops no work; the last lines are shown at each decision.
// Edit this file in the modules folder: start-agent.ps1 copies it into mindcraft-ce/extra_modules at each start.
import convoManager from '../src/agent/conversation.js';
import { sendBotChatToServer } from '../src/agent/mindserver_proxy.js';
import { createModel, selectAPI } from '../src/models/_model_map.js';
import { bagOf, checklist } from './route.js';

const TALK_GAP_MS = 8000, REMARK_GAP_MS = 12000;
const QUIET_MS = [30000, 55000], ANSWER_MS = [3500, 7000], ANSWERS = 3; // a new subject after so much silence; an answer after so long; so many lines on one subject
const SUBJECTS = ['what you are doing right now', 'something you just got or saw', 'a question to your partner about how it is going', 'the next step of the plan', 'the danger or the place around you', 'how you feel about the job so far', 'a tip or a warning for your partner', 'the fight with the dragon that waits at the end'];
const between = ([least, most]) => least + Math.random() * (most - least);

/** One spoken line out of what the model wrote, or '' when it is no talk or was said before. */
export function line(text, before = []) {
    let said = remark(String(text ?? '').replace(/<think>[\s\S]*?<\/think>/g, '')).replace(/^\(To \w+\)\s*/, '').replace(/^(To )?\w{3,16}:\s*/, '').replace(/^["']|["']$/g, '').replace(/[*_`#]/g, '').trim();
    if (said.length > 170) said = said.slice(0, 170).match(/^.*[.!?]/)?.[0] ?? '';
    const words = t => new Set(t.toLowerCase().match(/[a-z]{4,}/g) ?? []), mine = words(said);
    if (!mine.size || /getItem|tool call|\bAI\b.*model|system/i.test(said)) return '';
    return before.some(old => { const other = words(old); return [...mine].filter(w => other.has(w)).length / mine.size > 0.7; }) ? '' : said;
}

/** The part of a model reply that is speech: no code, no recorded calls, no leftovers. */
export function remark(text) {
    const said = String(text ?? '').split('\n').filter(line => !/^\s*(Tool call \w+:|SYSTEM|[{[<`])/.test(line)).join(' ').replace(/\s+/g, ' ').trim();
    return /[a-z]{2}/i.test(said) ? said.slice(0, 300) : '';
}

export default {
    name: 'open_talk',
    about: 'Lets the AIs talk while they work, and shows it in chat',
    setup(ctx) {
        const { agent } = ctx, prompter = agent.prompter;
        const { startConversation, receiveFromBot } = convoManager;
        const onMission = () => agent.self_prompter.isActive(), hasMission = () => !agent.self_prompter.isStopped();
        let lastTalk = 0, lastRemark = '';
        const lines = [], events = [], note = (name, text) => { lines.push({ name, text }); if (lines.length > 10) lines.shift(); }; // what was said lately, and what happened lately
        const radio = (to, message) => {
            lastTalk = Date.now(); note(agent.name, message);
            console.log(`[open_talk] ${agent.name} to ${to}: ${message}`);
            void agent.openChat(`(To ${to}) ${message}`);
            sendBotChatToServer(to, { message, start: true, end: false });
        };
        convoManager.startConversation = async function (to, message) {
            if (!onMission()) return startConversation.call(this, to, message);
            if (Date.now() - lastTalk < TALK_GAP_MS) return void agent.history.add('system', `You just talked to ${to}. That message was not sent. Act now, and talk again later.`);
            radio(to, message);
        };
        convoManager.receiveFromBot = async function (sender, received) {
            if (received.chatter) { note(sender, received.message); answers = received.chatter < ANSWERS ? received.chatter : 0; speakAt = Date.now() + between(answers ? ANSWER_MS : QUIET_MS); return; }
            if (!onMission()) return receiveFromBot.call(this, sender, received);
            note(sender, received.message);
            await agent.history.add(sender, `(FROM OTHER BOT)${received.message}`);
            const job = agent.taskAgent; // the job in hand reads new messages before each decision
            if (job?.is_running) (job.messageQueue ??= { items: [], push(item) { this.items.push(item); }, drain() { return this.items.splice(0); } }).push({ type: 'message', source: sender, message: received.message });
        };
        // a greeting just before the mission leaves CE's own conversation open, and the mission paused for good: after a while it goes on
        let paused = 0; setInterval(() => {
            if (!agent.self_prompter.isPaused()) { paused = 0; return; }
            paused ||= Date.now(); if (Date.now() - paused < 15000) return;
            paused = 0; console.log('[open_talk] the mission waited for a conversation: on with it'); convoManager.endAllConversations();
        }, 1000).unref();
        // talk on the side: a short question to the same model, without thinking and without tools
        let speakAt = Date.now() + between(QUIET_MS), answers = 0, busy = false, subject = Math.floor(Math.random() * SUBJECTS.length), bag = null;
        const { bot } = agent, profile = structuredClone(prompter.profile.model);
        if (profile?.api === 'ollama') profile.params = { ...profile.params, think: false, options: { ...profile.params?.options, temperature: 0.9, num_predict: 70 } };
        const talker = profile?.api === 'ollama' ? createModel(selectAPI(profile)) : null, happened = text => { events.push({ text, at: Date.now() }); if (events.length > 6) events.shift(); };
        bot.on('death', () => happened('you died and woke up again at the start point, with your things'));
        const look = () => { // new things in the bag since the last look
            const now = bagOf(bot); if (bag) { const got = Object.keys(now).filter(k => now[k] > (bag[k] ?? 0)).map(k => `${now[k] - (bag[k] ?? 0)} ${k.replaceAll('_', ' ')}`); if (got.length) happened(`you got ${got.slice(0, 5).join(', ')}`); } bag = now;
        };
        const chatter = async () => {
            const mate = convoManager.getInGameAgents().find(name => name !== agent.name); if (!mate || !bot.entity || !(bot.health > 0)) return;
            look(); const round = answers, said = lines.at(-1), reply = round > 0 && said?.name === mate, foes = Object.values(bot.entities).filter(e => e.type === 'hostile' && e.position.distanceTo(bot.entity.position) < 16).map(e => e.name.replaceAll('_', ' '));
            const recent = events.filter(e => Date.now() - e.at < 180000).slice(-3).map(e => e.text), road = checklist(bot).replace(/ -> getItem \{.*?\}/g, '').replace(/^.*\n/, '');
            const facts = [`Health ${Math.round(bot.health)} of 20, food ${bot.food} of 20.`, `You are in the ${String(bot.game?.dimension).replace(/^minecraft:/, '').replaceAll('_', ' ').replace(/^the /, '')}${bot.game?.dimension === 'overworld' ? (bot.entity.position.y < 50 ? ', deep below ground' : ', near the surface') + (bot.time.timeOfDay > 12500 && bot.time.timeOfDay < 23500 ? ', at night' : ', by day') : ''}.`, foes.length ? `Close by: ${[...new Set(foes)].slice(0, 3).join(', ')}.` : 'No monsters close by.', recent.length ? `Lately: ${recent.join('; ')}.` : '', road].filter(Boolean).join('\n');
            const system = `You are ${agent.name}, a player in Minecraft survival. ${mate} is your partner. Together you want to beat the Ender Dragon, and you talk by voice while you both work, like two friends playing. You have your own character: ${agent.name < mate ? 'calm, a planner, dry humour' : 'bold, eager, a little cheeky'}.
Your real situation:\n${facts}
Say ONE short natural sentence to ${mate}, at most 20 words. Only say about yourself what is true above; never claim to have or have done anything else. Make no promises to come over or to give things. No coordinates, no lists, no emoji, no name in front. Do not repeat what was said before.`;
            const talk = lines.slice(-6).map(l => `${l.name}: ${l.text}`).join('\n');
            const ask = `${talk ? `Said lately:\n${talk}\n\n` : ''}${reply ? `Answer the last line of ${mate}.` : `Start a new subject: ${SUBJECTS[subject++ % SUBJECTS.length]}.`}`;
            const text = line(await talker.sendRequest([{ role: 'user', content: ask }], system), lines.filter(l => l.name === agent.name).map(l => l.text));
            if (!text || !hasMission()) return;
            lastTalk = Date.now(); note(agent.name, text); console.log(`[open_talk] ${agent.name} says: ${text}`); void agent.openChat(`(To ${mate}) ${text}`);
            sendBotChatToServer(mate, { message: text, start: true, end: false, chatter: round + 1 });
        };
        if (talker) setInterval(() => {
            if (busy || Date.now() < speakAt || !hasMission()) return; busy = true;
            chatter().catch(error => console.log(`[open_talk] no talk now: ${error.message}`)).finally(() => { busy = false; answers = 0; speakAt = Date.now() + between(QUIET_MS); });
        }, 1000).unref();
        // what the model writes next to a tool call is said aloud
        const ask = prompter.promptTools;
        prompter.promptTools = async (...args) => {
            const messages = args[0], last = messages?.at(-1); // the decision knows what was said on the side
            if (onMission() && lines.length && last?.role === 'user' && typeof last.content === 'string') args[0] = [...messages.slice(0, -1), { ...last, content: `${last.content}\n\nRADIO TALK LATELY (only talk; the road below decides what to do)\n${lines.slice(-4).map(l => `${l.name}: ${l.text}`).join('\n')}` }];
            const reply = await ask(...args), [text, calls] = reply, said = remark(text);
            if (said && calls?.length && said !== lastRemark && !calls.some(call => call.name === 'startConversation') && Date.now() - lastTalk > REMARK_GAP_MS && onMission()) {
                lastRemark = said;
                const mate = convoManager.getInGameAgents().find(name => name !== agent.name);
                if (mate) radio(mate, said); else { lastTalk = Date.now(); void agent.openChat(said); }
            }
            return reply;
        };
        ctx.at('end', () => { delete convoManager.startConversation; delete convoManager.receiveFromBot; });
    },
};
