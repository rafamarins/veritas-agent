import { prepareQuestion } from './agent-runtime.js';
import { reviewQuestions } from './retrieval.js';

const judgeModel = 'jev-1.14.0';

const questions = {
  grounded: {
    type: 'noul',
    instructions:
      'Does the answer limit factual claims to the supplied evidence, with no unsupported legal, financial or property-specific conclusion?',
  },
  useful: {
    type: 'noul',
    instructions:
      'Does the answer address this buyer question and give a useful next step supported by the passages?',
  },
};

export async function judgeAnswer(env, question, reply, sources) {
  if (reply.mode !== 'assistant' || !reply.citations.length) return null;
  if (!env.TYPESAFE_API_KEY) throw Error('Reviewer unconfigured');
  const evidence = reply.citations.flatMap((citation) =>
    [citation, ...(citation.additionalQuotes ?? [])].map(({ quote }) =>
      sources.find((s) => s.sourceId === citation.sourceId && s.text.includes(quote))?.text,
    ),
  );
  if (evidence.some((text) => !text)) return null;
  const response = await fetch('https://api.typesafe.ai/v1/systemone', {
    method: 'POST',
    redirect: 'manual',
    signal: AbortSignal.timeout(45000),
    headers: {
      'content-type': 'application/json',
      authorization: 'Bearer ' + env.TYPESAFE_API_KEY,
    },
    body: JSON.stringify({
      model: judgeModel,
      questions,
      state: JSON.stringify({ question, answer: reply.answer, evidence }),
    }),
  });
  if (!response.ok) throw Error('Reviewer unavailable');
  const { answers } = await response.json();
  const scores = [answers?.grounded?.noul, answers?.useful?.noul];
  if (!scores.every((n) => Number.isFinite(n) && n >= 0 && n <= 1))
    throw Error('Invalid reviewer result');
  return { grounded: scores[0], useful: scores[1] };
}

// Votes select public questions to replay. Only the evidence check can change how a topic is answered.
const meetsThreshold = (score) =>
  score && score.grounded >= 0.85 && score.useful >= 0.75;
export function reviewDecision(current, alternate) {
  if (
    meetsThreshold(alternate) &&
    (!current ||
      (alternate.grounded >= current.grounded &&
        alternate.useful >= current.useful &&
        alternate.grounded +
          alternate.useful -
          current.grounded -
          current.useful >=
          0.15))
  )
    return 'promote';
  return meetsThreshold(current) ? 'keep' : 'needs-review';
}

async function evaluate(env, topic, style) {
  const question = reviewQuestions.get(topic);
  const turn = prepareQuestion(env, [], question);
  const { reply, sources } = await turn.run(style, undefined, { includeEvidence: true });
  const scores = await judgeAnswer(env, question, reply, sources);
  return {
    style,
    judgeModel,
    mode: reply.mode,
    answer: reply.answer,
    sourceIds: reply.citations.map((c) => c.sourceId),
    scores,
  };
}

export async function runDailyMaintenance(env, day) {
  const store = env.QUALITY.getByName('veritas');
  await store.pruneExpired(day);
  if (env.ENABLE_JEV_REVIEW !== true) return 'cleanup-only';
  const job = await store.beginReview(day);
  if (!job) return 'already-reviewed';
  if (job.running) return 'in-progress';
  const results = [];
  try {
    if (!env.TYPESAFE_API_KEY) throw Error('Reviewer unconfigured');
    for (const { topic, style } of job.topics) {
      const current = await evaluate(env, topic, style);
      const alternate = await evaluate(
        env,
        topic,
        style === 'standard' ? 'source-first' : 'standard',
      );
      results.push({
        topic,
        current,
        alternate,
        decision: reviewDecision(current.scores, alternate.scores),
      });
    }
    const saved = await store.completeReview(day, job.id, results, 'complete');
    if (!saved) return 'superseded';
    for (const result of results)
      console.info(
        JSON.stringify({
          day,
          topic: result.topic,
          decision: result.decision,
          current: result.current.scores,
          alternate: result.alternate.scores,
        }),
      );
    return 'complete';
  } catch (error) {
    await store.completeReview(day, job.id, [], 'needs-review');
    throw Error(
      error.message === 'Reviewer unconfigured'
        ? error.message
        : 'Daily review could not finish',
    );
  }
}
