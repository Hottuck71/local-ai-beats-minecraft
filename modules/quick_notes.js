// Mindcraft CE add-on. Memory notes and "should I answer the other AI now?" need no long thinking, and with one
// graphics card both AIs wait while one thinks. These two side jobs run with thinking off; game decisions keep it.
// Edit this file in the modules folder: start-agent.ps1 copies it into mindcraft-ce/extra_modules at each start.
import { createModel, selectAPI } from '../src/models/_model_map.js';

export default {
    name: 'quick_notes',
    about: 'Runs the small side requests without thinking',
    setup(ctx) {
        const prompter = ctx.agent.prompter, profile = structuredClone(prompter.profile.model);
        if (profile?.api !== 'ollama') return;
        profile.params = { ...profile.params, think: false };
        const quick = Object.create(prompter, { chat_model: { value: createModel(selectAPI(profile)) } });
        for (const job of ['promptMemSaving', 'promptShouldRespondToBot']) {
            const run = prompter[job];
            prompter[job] = (...args) => run.apply(quick, args);
        }
    },
};
