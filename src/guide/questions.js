import answers from './answers.json' with { type: 'json' };

export const reviewQuestions = new Map(answers.map(({ id, question }) => [id, question]));
