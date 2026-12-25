// What each student of exam-start.js answers, worked out and not made up, so that exam-check.ts knows what the database
// must hold. Ten of 60 answers are to a question answered before, and the later one stands. Option 0 is the right one.
const QUESTIONS = 50;

export const answerAt = (student, step) => ({
  question: step % QUESTIONS,
  option: (student + 3 * step + Math.floor(step / QUESTIONS)) % 4,
});

export function answersOf(student, steps) {
  const given = new Map();
  for (let step = 0; step < steps; step += 1) {
    const { question, option } = answerAt(student, step);
    given.set(question, option);
  }
  return given;
}
