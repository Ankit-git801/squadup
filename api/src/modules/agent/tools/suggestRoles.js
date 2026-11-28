// Tool 5: propose who does what, plus the first next steps. One LLM call, or templates.
import { z } from 'zod';
import { llm } from '../llm/index.js';

const llmSchema = z.object({
  roleSplit: z.array(z.object({ userId: z.string(), responsibilities: z.array(z.string()) })),
  nextSteps: z.array(z.string()),
});

const RESPONSIBILITIES = [
  [/front/i, ['Build the main screens and forms', 'Connect the UI to the API', 'Make the demo flow look polished']],
  [/back/i, ['Design the database and API', 'Implement auth and core endpoints', 'Deploy the service and seed demo data']],
  [/mobile/i, ['Build the mobile shell', 'Wire up device features', 'Test on a real phone before the demo']],
  [/ml|ai|data/i, ['Pick the model and data approach', 'Build and evaluate the core model feature', 'Expose it behind a simple API']],
  [/design/i, ['Sketch the key flows', 'Create the visual style and components', 'Review screens for clarity before the demo']],
  [/pitch|business/i, ['Define the problem and target user', 'Write the pitch and demo script', 'Prepare answers to judge questions']],
  [/devops/i, ['Set up hosting and deploys', 'Manage environment config and secrets', 'Monitor the demo environment']],
];

const templateFor = (role) => RESPONSIBILITIES.find(([re]) => re.test(role))?.[1]
  || ['Own this part of the build', 'Share progress at each checkpoint', 'Help test the end-to-end demo'];

const TEMPLATE_STEPS = [
  'Hold a 20-minute kickoff call to agree on the idea and scope',
  'Write down the three demo flows and who owns each',
  'Create the shared repo and deploy an empty app on day one',
];

/**
 * @param members [{ userId, name, role }] - the picks; the requester is added as team lead.
 * @returns { roleSplit: [{ userId, name, role, responsibilities }], nextSteps, mode }
 */
export async function suggestRoles({ requester, goal, members }) {
  const everyone = [{ userId: requester.id, name: requester.name, role: 'Team lead' }, ...members];
  const lead = ['Keep scope small and decisions fast', 'Run checkpoints and unblock teammates', 'Fill gaps wherever the team is short'];
  let responsibilities = new Map(everyone.map((m) => [m.userId, m.role === 'Team lead' ? lead : templateFor(m.role)]));
  let nextSteps = TEMPLATE_STEPS;
  let mode = 'fallback';

  if (llm.enabled && members.length) {
    const answer = await llm.structured({
      name: 'suggest_roles',
      schema: llmSchema,
      system: 'You plan the role split for a small hackathon team. For each member give exactly 3 short, concrete '
        + 'responsibilities (under 12 words each) that fit their role and the goal. Then give exactly 3 next steps '
        + 'for the first day, in order. Use the userId values given. Plain language, no emojis.',
      prompt: JSON.stringify({ goal, members: everyone.map((m) => ({ userId: m.userId, role: m.role })) }),
    });
    if (answer) {
      const fromLlm = new Map();
      for (const r of answer.roleSplit || []) {
        const list = (r.responsibilities || []).map((x) => String(x).trim().slice(0, 120)).filter(Boolean).slice(0, 3);
        if (responsibilities.has(r.userId) && list.length) fromLlm.set(r.userId, list);
      }
      const steps = (answer.nextSteps || []).map((x) => String(x).trim().slice(0, 160)).filter(Boolean).slice(0, 3);
      if (fromLlm.size === everyone.length && steps.length) {
        responsibilities = fromLlm;
        nextSteps = steps;
        mode = 'llm';
      }
    }
  }

  return {
    roleSplit: everyone.map((m) => ({ ...m, responsibilities: responsibilities.get(m.userId) })),
    nextSteps,
    mode,
  };
}
