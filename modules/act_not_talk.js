// Mindcraft CE add-on. Small models sometimes announce an action without calling a tool, and then copy that habit.
// When a reply calls no tool, the model is asked once or twice more. The model still decides what to do.
// Edit this file in the modules folder: start-agent.ps1 copies it into mindcraft-ce/extra_modules at each start.
const ANNOUNCES = /\b(i'll|i will|i'm going to|let me|let's|going to|now i|next i|start(ing)? (by|to)|heading|crafting|mining|gathering|collecting|building|smelting)\b/i;
const NUDGE = 'SYSTEM CHECK: that reply called no tool, so NOTHING happened in the game. If you were asked to do something, or said you would, call the right tool now. If you were only asked a question, just give your answer again.';
const TRIES = 2;

const RECORDED = /^Tool call (\w+): (\{.*\})$/;
/**
 * CE names one example wood in its crafting errors ("requires: oak_planks: 3") although any wood works, and the
 * model then looks for oak while it holds acacia. This says what the game really accepts.
 */
export function honestRecipes(text) {
    if (typeof text !== 'string') return text;
    return text
        .replace(/(do not have the resources to craft an? (?!\w*_planks)\w+\. It requires:[^\n]*?)\boak_planks: (\d+)/g, '$1planks of ANY one wood type (acacia_planks, oak_planks, ...): $2')
        .replace(/(It requires: )oak_log: 1(?=\D|$)/g, '$1oak_log: 1 (for other wood, craft that wood\'s planks instead, such as acacia_planks from acacia_log)')
        .replace(/Invalid block or item type: planks\b/g, 'Invalid item type: planks. Use the full name of the wood you have, such as acacia_planks from acacia_log')
        .replace(/Invalid block or item type: logs?\b/g, 'Invalid item type. Use the full name of a wood seen nearby, such as acacia_log or oak_log');
}
const parse = text => { try { return JSON.parse(text); } catch { return null; } };

/**
 * The history as the model should see it. CE keeps past tool calls as plain text ("Tool call craftRecipe: {...}"),
 * which teaches a small model to write about actions. They are given back as real calls with their results, and
 * replies that only announced something are replaced by a note, so there is no bad habit to copy.
 */
export function cleanHistory(messages) {
    const out = [];
    let waiting = []; // calls whose result has not come yet
    let id = 0;
    const giveUp = () => { for (const call of waiting) out.push({ role: 'tool', name: call.name, tool_call_id: call.id, content: 'No result was recorded.' }); waiting = []; };
    for (const message of messages) {
        const text = typeof message.content === 'string' ? message.content : '';
        if (message.role === 'assistant' && !message.tool_calls) {
            giveUp();
            const lines = text.split('\n'), said = [], calls = [];
            for (const line of lines) {
                const match = RECORDED.exec(line.trim()), args = match && parse(match[2]);
                if (args) calls.push({ id: `past_${++id}`, name: match[1], args }); else said.push(line);
            }
            if (calls.length) {
                out.push({ role: 'assistant', content: said.join('\n').trim(), tool_calls: calls.map(call => ({ id: call.id, type: 'function', function: { name: call.name, arguments: JSON.stringify(call.args) } })) });
                waiting = calls;
            } else if (ANNOUNCES.test(text)) out.push({ role: 'user', content: 'SYSTEM: No tool was called for this, so it was not done. It is no longer pending.' });
            else out.push(message);
            continue;
        }
        const result = message.role === 'system' || (message.role === 'user' && text.startsWith('SYSTEM: ')) ? text.replace(/^SYSTEM: /, '') : null;
        const call = result && waiting.find(item => result.startsWith(`${item.name}: `));
        if (call) {
            waiting = waiting.filter(item => item !== call);
            out.push({ role: 'tool', name: call.name, tool_call_id: call.id, content: result.slice(call.name.length + 2) });
            continue;
        }
        giveUp();
        out.push(message);
    }
    giveUp();
    return out;
}

/** Whether a reply without a tool call should be questioned. */
export function needsCheck(messages, text) {
    const answersToolResult = messages.at(-1)?.role === 'tool';
    return !answersToolResult || ANNOUNCES.test(String(text ?? ''));
}

/** Asks the model, and asks again when it only talked. `request` is CE's own promptTools. */
export async function askToAct(request, messages, tools, log = () => {}) {
    messages = cleanHistory(messages).map(message => typeof message.content === 'string' ? { ...message, content: honestRecipes(message.content) } : message);
    // a reply that ran on until it was cut off is asked for once more
    const ask = request;
    request = (...args) => ask(...args).catch(error => { if (!/truncated/.test(error?.message)) throw error; log('reply was cut off, asked again'); return ask(...args); });
    const first = await request(messages, tools);
    let [text, calls] = first;
    for (let i = 1; i <= TRIES && !calls.length && tools?.length && needsCheck(messages, text); i++) {
        // a plain answer given twice is an answer: only an announcement is asked about a second time
        if (i > 1 && !ANNOUNCES.test(String(text ?? ''))) break;
        const again = await request([...messages, { role: 'assistant', content: String(text || '...') }, { role: 'user', content: NUDGE }], tools);
        [text, calls] = again;
        log(calls.length ? `talked, then acted: ${calls.map(call => call.name).join(', ')}` : 'talked again');
        if (calls.length) return again;
    }
    return first;
}

export default {
    name: 'act_not_talk',
    about: 'Asks the model again when it announces an action without doing it',
    setup(ctx) {
        const prompter = ctx.agent.prompter;
        const request = prompter.promptTools.bind(prompter);
        prompter.promptTools = (messages, tools) => askToAct(request, messages, tools, note => console.log(`[act_not_talk] ${note}`));
    },
};
