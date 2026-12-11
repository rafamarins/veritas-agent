import { ask } from './assistant.js';
import { askPython } from './python-agent.js';
import { contextFor } from './retrieval.js';

// Both runtimes return the matched public topic alongside the answer. A Python
// turn resolves its topic after admission and applies the corresponding policy.
export function prepareQuestion(env, history, question) {
  if (env.PYTHON_AGENT || env.PYTHON_AGENT_URL) return {
    needsPolicies: true,
    run(style, options, { policies, includeEvidence = false } = {}) {
      return askPython(env, { question, history, style, policies, include_evidence: includeEvidence }, options);
    },
  };

  const context = contextFor(history, question);
  return {
    topic: context.topic,
    async run(style, options, { includeEvidence = false } = {}) {
      const reply = await ask(env, context, style, options);
      return { reply, topic: context.topic, ...(includeEvidence && { sources: context.sources }) };
    },
  };
}
