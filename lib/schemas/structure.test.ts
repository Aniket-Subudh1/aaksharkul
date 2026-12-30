import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import {
  AddCo,
  AddCourses,
  AddIntakes,
  AddPrograms,
  CreateOfferings,
  MakeTermClasses,
  SaveBasket,
  SaveCoMap,
  SaveCourse,
  SaveCourseModule,
  SaveProgrammeCourse,
  SaveProgramOutcomes,
  SaveTerm,
  UpdateCo,
  UpdateOfferingFaculty,
} from './structure';

const id = 'a'.repeat(24);
const other = 'b'.repeat(24);
const fieldErrors = (result: { success: boolean; error?: z.ZodError }) =>
  result.error ? z.flattenError(result.error).fieldErrors : {};

describe('SaveCourse', () => {
  const course = {
    code: 'demo 1535',
    title: 'Advanced complex analysis',
    theory: '3',
    practice: '0',
    project: '1',
    status: 'active',
  };

  it('reads T-P-Pj in half steps', () => {
    const ok = SaveCourse.safeParse(course);
    expect(ok.success && ok.data).toMatchObject({ theory: 3, practice: 0, project: 1 });
    expect(fieldErrors(SaveCourse.safeParse({ ...course, practice: '0.25' }))).toEqual({
      practice: ['Credits go in steps of 0.5.'],
    });
  });

  it('takes a whole-semester part but refuses more than 30 credits in all', () => {
    expect(SaveCourse.safeParse({ ...course, theory: '0', practice: '0', project: '24' }).success).toBe(true);
    expect(fieldErrors(SaveCourse.safeParse({ ...course, theory: '20', practice: '10', project: '1' }))).toEqual({
      project: ['A course has at most 30 credits in all.'],
    });
  });

  it('refuses a code that has neither a letter nor a digit', () => {
    for (const code of ['-', '---', '- _']) {
      expect(fieldErrors(SaveCourse.safeParse({ ...course, code }))).toEqual({
        code: ['Use letters and digits, such as CSE2101.'],
      });
    }
    expect(SaveCourse.parse({ ...course, code: ' 7-A ' }).code).toBe('7-A');
  });
});

describe('AddPrograms, AddIntakes and AddCourses', () => {
  const program = { rows: '1', name_0: 'B.Tech. Physics', code_0: 'btp', departmentId_0: id };
  const box = (year: number) => `sections_${id}_${year}`;

  it('ask for a whole number wherever something else is written, at its box', () => {
    for (const written of ['eight', '', '0', '13', '7.5', '-1']) {
      expect(fieldErrors(AddPrograms.safeParse({ ...program, semesters_0: written }))).toEqual({
        semesters_0: ['Write a whole number from 1 to 12.'],
      });
    }
    for (const written of ['three', '0', '21', '1.5']) {
      expect(fieldErrors(AddIntakes.safeParse({ [box(2026)]: written, [box(2025)]: '2' }))).toEqual({
        [box(2026)]: ['Write a whole number from 1 to 20.'],
      });
    }
    const course = { rows: '1', programId: id, semester_0: 'first', code_0: '--', title_0: '' };
    expect(fieldErrors(AddCourses.safeParse(course))).toEqual({
      semester_0: ['Write a whole number from 1 to 12.'],
      code_0: ['Use letters and digits, such as CSE2101.'],
    });
  });

  it('read it from its box', () => {
    expect(AddPrograms.parse({ ...program, semesters_0: ' 8 ' }).rows).toEqual([
      { i: 0, name: 'B.Tech. Physics', code: 'BTP', departmentId: id, semesters: 8 },
    ]);
    expect(AddIntakes.parse({ [box(2026)]: '3', [box(2025)]: ' ' }).batches).toEqual([
      { box: box(2026), programId: id, startYear: 2026, sections: 3 },
    ]);
  });
});

describe('AddCo and UpdateCo', () => {
  it('take a statement and up to three Bloom levels, none ticked being none', () => {
    expect(AddCo.parse({ courseId: id, statement: ' Explain residues. ', 'bloom[]': ['understand', 'apply'] })).toEqual(
      {
        courseId: id,
        statement: 'Explain residues.',
        'bloom[]': ['understand', 'apply'],
      },
    );
    expect(UpdateCo.parse({ courseId: id, coId: other, statement: 'Design a solver.' })['bloom[]']).toEqual([]);
  });

  it('refuses an empty statement, unknown levels, repeats and more than three', () => {
    expect(fieldErrors(AddCo.safeParse({ courseId: id, statement: ' ', 'bloom[]': ['recall'] }))).toEqual({
      statement: ['Required.'],
      'bloom[]': ['Pick from the levels shown.'],
    });
    expect(
      fieldErrors(AddCo.safeParse({ courseId: id, statement: 'Analyse.', 'bloom[]': ['apply', 'apply'] })),
    ).toEqual({ 'bloom[]': ['Pick each level once.'] });
    expect(
      fieldErrors(
        AddCo.safeParse({
          courseId: id,
          statement: 'Analyse data.',
          'bloom[]': ['remember', 'understand', 'apply', 'analyse'],
        }),
      ),
    ).toEqual({ 'bloom[]': ['Pick at most three levels.'] });
  });
});

describe('SaveCoMap', () => {
  it('takes PO1–PO12 and PSO1–PSO3 at levels 1–3, and nothing ticked as an empty map', () => {
    expect(SaveCoMap.safeParse({ courseId: id, 'cell[]': [`${id}:PO12:3`, `${id}:PSO3:1`] }).success).toBe(true);
    expect(SaveCoMap.safeParse({ courseId: id }).success && SaveCoMap.parse({ courseId: id })['cell[]']).toEqual([]);
    for (const bad of [`${id}:PO13:2`, `${id}:PSO4:1`, `${id}:PO1:4`, `${id}:PO1:0`, `${id}:po1:2`]) {
      expect(SaveCoMap.safeParse({ courseId: id, 'cell[]': [bad] }).success).toBe(false);
    }
  });

  it('holds at most 225 links', () => {
    const cells = Array.from({ length: 226 }, () => `${id}:PO1:1`);
    expect(fieldErrors(SaveCoMap.safeParse({ courseId: id, 'cell[]': cells }))).toEqual({
      'cell[]': ['A course has at most 225 links.'],
    });
  });
});

describe('SaveCourseModule', () => {
  it('reads one module, its hours and its practicals', () => {
    expect(
      SaveCourseModule.parse({
        courseId: id,
        moduleId: '',
        title: 'Residues',
        hours: '4 + 0 + 2',
        topics: ' Residue theorem ',
        practicals: 'Plot poles\n\nFind residues',
      }),
    ).toEqual({
      courseId: id,
      title: 'Residues',
      hours: '4+0+2',
      topics: 'Residue theorem',
      practicals: ['Plot poles', 'Find residues'],
    });
    expect(SaveCourseModule.parse({ courseId: id, moduleId: other, title: 'Poles', hours: '' })).toMatchObject({
      moduleId: other,
      hours: null,
      topics: '',
      practicals: [],
    });
    expect(fieldErrors(SaveCourseModule.safeParse({ courseId: id, title: '', hours: 'six' }))).toEqual({
      title: ['Required.'],
      hours: ['Write hours as 6 or 4+0+2.'],
    });
  });
});

describe('SaveProgramOutcomes', () => {
  it('keeps the titled codes in code order', () => {
    const parsed = SaveProgramOutcomes.safeParse({
      programId: id,
      title_PSO1: 'Higher education',
      title_PO1: ' Engineering knowledge ',
      title_PO2: '',
    });
    expect(parsed.success && parsed.data.outcomeTitles).toEqual([
      { code: 'PO1', title: 'Engineering knowledge' },
      { code: 'PSO1', title: 'Higher education' },
    ]);
  });
});

describe('SaveBasket', () => {
  it('reads scope and minimum credits, and nothing where a box is empty', () => {
    const basket = { programId: id, basketId: other, name: ' Basket IV ' };
    expect(SaveBasket.parse({ ...basket, title: ' Electives ', scope: 'choice', minCredits: '12.5' })).toEqual({
      programId: id,
      basketId: other,
      name: 'Basket IV',
      title: 'Electives',
      scope: 'choice',
      minCredits: 12.5,
    });
    expect(SaveBasket.parse({ ...basket, basketId: '', title: ' ', scope: '', minCredits: '' })).toEqual({
      programId: id,
      name: 'Basket IV',
    });
  });

  it('refuses one without a name, and says how credits are written', () => {
    expect(fieldErrors(SaveBasket.safeParse({ programId: id, name: ' ', title: 'x'.repeat(121) }))).toEqual({
      name: ['Required.'],
      title: ['Use at most 120 characters.'],
    });
    for (const [minCredits, words] of [
      ['301', 'Use 0 to 300.'],
      ['-1', 'Use 0 to 300.'],
      ['12.25', 'Credits go in steps of 0.5.'],
      ['twelve', 'Enter a number.'],
    ]) {
      expect(fieldErrors(SaveBasket.safeParse({ programId: id, name: 'x'.repeat(61), minCredits }))).toEqual({
        name: ['Use at most 60 characters.'],
        minCredits: [words],
      });
    }
  });
});

describe('SaveProgrammeCourse', () => {
  it('goes by the course, and reads an empty semester or basket as none', () => {
    const course = { programId: id, courseId: other };
    expect(SaveProgrammeCourse.parse({ ...course, semester: '3', basket: ' Basket I ' })).toEqual({
      ...course,
      semester: 3,
      basket: 'Basket I',
    });
    expect(SaveProgrammeCourse.parse({ ...course, semester: '', basket: '' })).toEqual(course);
    expect(SaveProgrammeCourse.safeParse({ programId: id, code: 'CSE2101' }).success).toBe(false);
  });
});

describe('CreateOfferings', () => {
  const offering = { intakeId: id, courseId: id, termId: id, 'sections[]': ['A', 'B'], 'faculty[]': [id] };

  it('takes several sections and faculty ticked or typed', () => {
    expect(CreateOfferings.safeParse(offering).success).toBe(true);
    expect(
      CreateOfferings.safeParse({ ...offering, 'faculty[]': undefined, otherFaculty: 'a@example.org' }).success,
    ).toBe(true);
  });

  it('needs a section and a faculty member, and not the whole batch with sections', () => {
    expect(fieldErrors(CreateOfferings.safeParse({ ...offering, 'sections[]': undefined }))).toEqual({
      'sections[]': ['Tick at least one section.'],
    });
    expect(fieldErrors(CreateOfferings.safeParse({ ...offering, 'faculty[]': undefined }))).toEqual({
      'faculty[]': ['Choose 1 to 5 teachers.'],
    });
    expect(fieldErrors(CreateOfferings.safeParse({ ...offering, 'sections[]': ['*', 'A'] }))).toEqual({
      'sections[]': ['Choose the whole batch or sections, not both.'],
    });
  });

  it('says that six teachers are too many, ticked or typed', () => {
    const six = Array.from({ length: 6 }, (_, i) => String(i).padStart(24, '0'));
    expect(fieldErrors(CreateOfferings.safeParse({ ...offering, 'faculty[]': six }))).toEqual({
      'faculty[]': ['Choose at most 5 teachers.'],
    });
    const otherFaculty = six.map((one) => `t${one}@example.org`).join(', ');
    expect(fieldErrors(UpdateOfferingFaculty.safeParse({ offeringId: id, otherFaculty }))).toEqual({
      otherFaculty: ['Choose at most 5 teachers.'],
    });
  });
});

describe('MakeTermClasses', () => {
  const batches = (count: number) => Array.from({ length: count }, (_, i) => `${String(i).padStart(24, '0')}:12`);

  it('takes up to 1,000 batches, each once and with a semester', () => {
    const parsed = MakeTermClasses.parse({ termId: id, 'batches[]': batches(1_000) });
    expect(parsed['batches[]']).toHaveLength(1_000);
    expect(parsed['batches[]'][1]).toEqual({ intakeId: '1'.padStart(24, '0'), semester: 12 });
    for (const [picked, words] of [
      [undefined, 'Choose the semester of at least one batch.'],
      [batches(1_001), 'Make the classes of up to 1000 batches at a time.'],
      [[`${id}:13`], 'Choose the semester again.'],
      [[`${id}:1`, `${id}:2`], 'Each batch can appear once.'],
    ] as const) {
      expect(fieldErrors(MakeTermClasses.safeParse({ termId: id, 'batches[]': picked }))).toEqual({
        'batches[]': [words],
      });
    }
  });
});

describe('SaveTerm', () => {
  const term = { id, code: '2026-odd', name: 'Odd 2026', startsOn: '2026-07-15', endsOn: '2026-12-20' };

  it('upper-cases the code and needs the start before the end', () => {
    const ok = SaveTerm.safeParse(term);
    expect(ok.success && ok.data.code).toBe('2026-ODD');
    expect(SaveTerm.safeParse({ ...term, endsOn: '2026-07-15' }).success).toBe(false);
    expect(SaveTerm.safeParse({ ...term, startsOn: '2026-02-30' }).success).toBe(false);
  });
});
