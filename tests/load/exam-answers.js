// What each student of exam-start.js answers, worked out and not made up, so that exam-check.ts knows what the database
// must hold. Ten of 60 answers are to a question answered before, and the later one stands. Option 0 is the right one.
const QUESTIONS = 50;

// M27 (EXM-09): 2 in 100 lose the connection before their last answers and come back once their time is over.
export const AWAY = 5;
export const isAway = (student) => student % 50 === 25;

export const answerAt = (student, step) => ({
  question: step % QUESTIONS,
  option: (student + 3 * step + Math.floor(step / QUESTIONS)) % 4,
});

// What stands for each question after `steps` answers, or what those from `first` on gave.
export function answersOf(student, steps, first = 0) {
  const given = new Map();
  for (let step = first; step < steps; step += 1) {
    const { question, option } = answerAt(student, step);
    given.set(question, option);
  }
  return given;
}
