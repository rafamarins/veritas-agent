import { postAgent } from './python-agent.ts';

import { isObject, type Env, type Style } from './types.ts';
import type { ReviewRequest } from '../pages/client/contracts.ts';

type ReviewAnswer = {
  style: Style;
  judgeModel: string;
  mode: 'assistant' | 'sources' | 'insufficient';
  answer: string;
  sourceIds: string[];
  scores: { grounded: number; useful: number } | null;
};
export type ReviewResult = {
  topic: string;
  decision: 'promote' | 'keep' | 'needs-review';
  current: ReviewAnswer;
  alternate: ReviewAnswer;
};

function validAnswer(answer: unknown, style: Style): answer is ReviewAnswer {
  if (!isObject(answer) || answer.style !== style ||
      typeof answer.answer !== 'string' || !answer.answer.trim() ||
      typeof answer.judgeModel !== 'string' || !answer.judgeModel ||
      !Array.isArray(answer.sourceIds) || !answer.sourceIds.every(id => typeof id === 'string' && id) ||
      (answer.mode !== 'assistant' && answer.mode !== 'sources' && answer.mode !== 'insufficient'))
    return false;
  if (answer.scores === null) return true;
  return answer.mode === 'assistant' && answer.sourceIds.length > 0 && isObject(answer.scores) &&
    [answer.scores.grounded, answer.scores.useful].every(
      value => typeof value === 'number' && value >= 0 && value <= 1,
    );
}

// The edge leases the job. Python resolves the public question and compares both styles.
async function requestReview(env: Env, { topic, style }: ReviewRequest): Promise<ReviewResult> {
  const response = await postAgent(env, '/review', { topic, style }, AbortSignal.timeout(350000));
  if (response.status === 503) {
    const data: unknown = await response.json();
    if (isObject(data) && data.code === 'reviewer_unconfigured') throw Error('Reviewer unconfigured');
  }
  if (!response.ok) throw Error('Review unavailable');
  const result = await response.json();
  const alternate = style === 'standard' ? 'source-first' : 'standard';
  if (!isObject(result) || result.topic !== topic || !validAnswer(result.current, style) ||
      !validAnswer(result.alternate, alternate) ||
      (result.decision === 'promote' && !result.alternate.scores) ||
      (result.decision === 'keep' && !result.current.scores) ||
      (result.decision !== 'promote' && result.decision !== 'keep' && result.decision !== 'needs-review'))
    throw Error('Mismatched review result');
  return { topic, decision: result.decision, current: result.current, alternate: result.alternate };
}

export async function runDailyMaintenance(env: Env, day: string) {
  const store = env.QUALITY.getByName('veritas');
  await store.pruneExpired(day);
  if (env.ENABLE_JEV_REVIEW !== true) return 'cleanup-only';
  const job = await store.beginReview(day);
  if (!job) return 'already-reviewed';
  if ('running' in job) return 'in-progress';
  const results: ReviewResult[] = [];
  try {
    for (const entry of job.topics) results.push(await requestReview(env, entry));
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
      error instanceof Error && error.message === 'Reviewer unconfigured'
        ? error.message
        : 'Daily review could not finish',
    );
  }
}
