import { z } from 'zod';
import { objectId } from '@/lib/schemas/common';

// What a programme's students can do at its end (UNI-03): programme outcomes (PO), and those of its own beside them
// (PSO, programme-specific). A code says the place in the list; it is given, never typed, and never changes.
export const OUTCOME_KINDS = ['po', 'pso'] as const;
export type OutcomeKind = (typeof OUTCOME_KINDS)[number];
export const OUTCOME_LIMITS = { po: 15, pso: 5, name: 80, statement: 500 } as const;

const CODES = 'PO(?:[1-9]|1[0-5])|PSO[1-5]';
export const OUTCOME_CODE = new RegExp(`^(?:${CODES})$`);
// One link of a course's map, as its form sends it: `<coId>:<code>:<level>`.
export const OUTCOME_CELL = new RegExp(`^[a-f\\d]{24}:(?:${CODES}):[123]$`);

export type Outcome = { code: string; kind: OutcomeKind; name: string; statement: string };

const code = z.string().regex(OUTCOME_CODE, 'Reload the page and choose the outcome again.');
const words = {
  name: z
    .string()
    .trim()
    .min(1, 'Write a short name, like Problem analysis.')
    .max(OUTCOME_LIMITS.name, `Use at most ${OUTCOME_LIMITS.name} characters.`),
  statement: z
    .string()
    .trim()
    .min(1, 'Write what a student can do.')
    .max(OUTCOME_LIMITS.statement, `Use at most ${OUTCOME_LIMITS.statement} characters.`),
};

export const AddOutcome = z.object({ programId: objectId, kind: z.enum(OUTCOME_KINDS, 'Choose one.'), ...words });
export const EditOutcome = z.object({ programId: objectId, code, ...words });
export const OutcomeRef = z.object({ programId: objectId, code });
export const ProgramRef = z.object({ programId: objectId });

// The 11 outcomes of the NBA's engineering programmes (2025), as a college printed them in September 2025. A programme
// may start from them and make them its own.
export const NBA_ENGINEERING_POS: readonly Outcome[] = [
  [
    'Engineering knowledge',
    'Apply knowledge of mathematics, natural science, computing, engineering fundamentals and an engineering specialization as specified in WK1 to WK4 respectively to develop to the solution of complex engineering problems.',
  ],
  [
    'Problem analysis',
    'Identify, formulate, review research literature and analyze complex engineering problems reaching substantiated conclusions with consideration for sustainable development. (WK1 to WK4)',
  ],
  [
    'Design/development of solutions',
    'Design creative solutions for complex engineering problems and design/develop systems/components/processes to meet identified needs with consideration for the public health and safety, whole-life cost, net zero carbon, culture, society and environment as required. (WK5)',
  ],
  [
    'Conduct investigations of complex problems',
    'Conduct investigations of complex engineering problems using research-based knowledge including design of experiments, modelling, analysis & interpretation of data to provide valid conclusions. (WK8)',
  ],
  [
    'Engineering tool usage',
    'Create, select and apply appropriate techniques, resources and modern engineering & IT tools, including prediction and modelling recognizing their limitations to solve complex engineering problems. (WK2 and WK6)',
  ],
  [
    'The engineer and the world',
    'Analyze and evaluate societal and environmental aspects while solving complex engineering problems for its impact on sustainability with reference to economy, health, safety, legal framework, culture and environment. (WK1, WK5, and WK7)',
  ],
  [
    'Ethics',
    'Apply ethical principles and commit to professional ethics, human values, diversity and inclusion; adhere to national & international laws. (WK9)',
  ],
  [
    'Individual and collaborative team work',
    'Function effectively as an individual, and as a member or leader in diverse/multi-disciplinary teams.',
  ],
  [
    'Communication',
    'Communicate effectively and inclusively within the engineering community and society at large, such as being able to comprehend and write effective reports and design documentation, make effective presentations considering cultural, language, and learning differences.',
  ],
  [
    'Project management and finance',
    "Apply knowledge and understanding of engineering management principles and economic decision-making and apply these to one's own work, as a member and leader in a team, and to manage projects and in multidisciplinary environments.",
  ],
  [
    'Life-long learning',
    'Recognize the need for, and have the preparation and ability for i) independent and life-long learning ii) adaptability to new and emerging technologies and iii) critical thinking in the broadest context of technological change. (WK8)',
  ],
].map(([name, statement], i) => ({ code: `PO${i + 1}`, kind: 'po', name, statement }));
