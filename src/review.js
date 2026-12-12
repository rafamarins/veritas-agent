import { postAgent } from './python-agent.js';

function validAnswer(answer, style) {
  if (answer?.style !== style || typeof answer.answer !== 'string' || !answer.answer.trim() ||
      typeof answer.judgeModel !== 'string' || !answer.judgeModel ||
      !Array.isArray(answer.sourceIds) || !answer.sourceIds.every(id => typeof id === 'string' && id) ||
      !['assistant', 'sources', 'insufficient'].includes(answer.mode)) return false;
  if (answer.scores === null) return true;
  return answer.mode === 'assistant' && answer.sourceIds.length > 0 &&
    [answer.scores?.grounded, answer.scores?.useful].every(
      value => Number.isFinite(value) && value >= 0 && value <= 1,
    );
}

// The edge leases the job. Python resolves the public question and compares both styles.
async function requestReview(env, { topic, style }) {
  const response = await postAgent(env, '/review', { topic, style }, AbortSignal.timeout(350000));
  if (response.status === 503 && (await response.json()).code === 'reviewer_unconfigured')
    throw Error('Reviewer unconfigured');
  if (!response.ok) throw Error('Review unavailable');
  const result = await response.json();
  const alternate = style === 'standard' ? 'source-first' : 'standard';
  if (result.topic !== topic || !validAnswer(result.current, style) ||
      !validAnswer(result.alternate, alternate) ||
      (result.decision === 'promote' && !result.alternate.scores) ||
      (result.decision === 'keep' && !result.current.scores) ||
      !['promote', 'keep', 'needs-review'].includes(result.decision))
    throw Error('Mismatched review result');
  return result;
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
      error.message === 'Reviewer unconfigured'
        ? error.message
        : 'Daily review could not finish',
    );
  }
}
