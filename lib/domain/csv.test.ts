import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  buildBankFile,
  buildCourseProgressCsv,
  buildInternalMarksCsv,
  checkEndSemRow,
  formatCsvErrors,
  parseBankCsv,
  parseEndSemCsv,
  parseEnrollmentCsv,
  parseMembersCsv,
  type EndSemRow,
} from './csv';

// M19 T8 (J2 step 4).
describe('parseMembersCsv', () => {
  it('reads e-mails with an optional name and role, and says which columns it did not read', () => {
    expect(
      parseMembersCsv(
        ['E-MAIL, Name ,Role,Roll No.', 'Meera@Example.com,Meera Das,Student,7', 'ravi@example.com,,,'].join('\n'),
      ),
    ).toEqual({
      rows: [
        { email: 'meera@example.com', name: 'Meera Das', role: 'Student', row: 2 },
        { email: 'ravi@example.com', name: '', role: '', row: 3 },
      ],
      errors: [],
      unread: ['Roll No.'],
    });
  });

  it('needs the email column, names each wrong row and keeps the others', () => {
    expect(parseMembersCsv('name,role\nMeera,Student')).toEqual({
      rows: [],
      errors: [{ row: 0, message: 'Missing column "email".' }],
      unread: [],
    });
    expect(parseMembersCsv('email\nnot-an-address\na@example.com\nA@example.com')).toEqual({
      rows: [{ email: 'a@example.com', name: '', role: '', row: 3 }],
      errors: [
        { row: 2, message: 'Enter a valid email address.' },
        { row: 4, message: 'The e-mail "a@example.com" already appears in row 3.' },
      ],
      unread: [],
    });
  });

  it('numbers the rows as a spreadsheet does, the empty ones too', () => {
    expect(parseMembersCsv(',\n\nemail,name\n , \na@example.com,Asha\n,,,\nnobody,\n')).toEqual({
      rows: [{ email: 'a@example.com', name: 'Asha', role: '', row: 5 }],
      errors: [{ row: 7, message: 'Enter a valid email address.' }],
      unread: [],
    });
  });

  it('names a row whose cells are not where the columns are', () => {
    const wrong = (text: string) => parseMembersCsv(text).errors;
    expect(wrong('email,name\n\na@example.com,Asha,\nb@example.com,Rao,Ravi')).toEqual([
      { row: 4, message: 'This row has more cells than there are columns.' },
    ]);
    expect(wrong('email,name\n\na@example.com,Asha\nb@example.com,"Ravi\nc@example.com,Uma\n')).toEqual([
      { row: 4, message: 'The quotation marks in this row do not pair up.' },
    ]);
  });

  it('reads the first of two columns that hold the same, and says the other was not read', () => {
    expect(parseMembersCsv('Email,Email ID,Name,Name \na@example.com,b@example.com,Asha,Uma')).toEqual({
      rows: [{ email: 'a@example.com', name: 'Asha', role: '', row: 2 }],
      errors: [],
      unread: ['Email ID', 'Name'],
    });
  });

  it('keeps to the limit it is given', () => {
    const rows = Array.from({ length: 3 }, (_, i) => `p${i}@example.com`);
    expect(parseMembersCsv(['email', ...rows].join('\n'), { maxRows: 2 })).toEqual({
      rows: [],
      errors: [{ row: 0, message: 'The file has more than 2 rows. Split it into smaller files.' }],
      unread: [],
    });
  });

  // M24 (UNI-01, UNI-06).
  describe('where there is an academic structure', () => {
    const read = (text: string) => parseMembersCsv(text, { structure: true });

    it('reads where people belong, under the names a college’s own list has', () => {
      expect(
        read(
          [
            'Roll Number,Name,Email ID,Program,Batch,Section,APAAR ID,DOB',
            '26cs001,Asha Rao,,btcse,2026,a,1234 5678 9012,2008-01-09',
          ].join('\n'),
        ),
      ).toEqual({
        errors: [],
        rows: [
          {
            row: 2,
            name: 'Asha Rao',
            role: '',
            rollNo: '26CS001',
            programme: 'BTCSE',
            batch: '2026',
            section: 'A',
            apaarId: '123456789012',
          },
        ],
        unread: ['DOB'],
      });
    });

    it('needs an e-mail or a roll number, as a column and in every row', () => {
      expect(read('name,batch\nAsha,2026')).toEqual({
        rows: [],
        unread: [],
        errors: [{ row: 0, message: 'Missing column "Roll number" or "E-mail".' }],
      });
      expect(read('email,rollno,name\n,,Asha')).toEqual({
        rows: [],
        unread: [],
        errors: [{ row: 2, message: 'Give an e-mail or a roll number.' }],
      });
    });

    it.each([
      [
        '2.10301E+11,',
        'The spreadsheet has shortened the roll number. Make that column text there and save the file again.',
      ],
      [
        '26CS001,1.23457E+11',
        'The spreadsheet has shortened the APAAR id. Make that column text there and save the file again.',
      ],
      ['26CS001,12345678901', 'An APAAR id has 12 digits.'],
      ['26CS001,ABCD12345678', 'An APAAR id has 12 digits.'],
    ])('refuses %s', (cells, message) => {
      expect(read(`rollno,apaar\n${cells}`)).toEqual({ rows: [], errors: [{ row: 2, message }], unread: [] });
    });

    it('refuses a number that two rows have', () => {
      expect(read('email,rollno,apaar\na@example.com,R1,123456789012\nb@example.com,r1,1234-5678-9012')).toMatchObject({
        rows: [{ row: 2 }],
        errors: [
          {
            row: 3,
            message: 'Roll number "R1" already appears in row 2. APAAR id "123456789012" already appears in row 2.',
          },
        ],
      });
    });
  });
});

describe('parseEnrollmentCsv', () => {
  it('reads add and drop rows', () => {
    expect(parseEnrollmentCsv('RollNo,Action\n21CSE001,ADD\n21CSE002,drop')).toEqual({
      ok: true,
      rows: [
        { row: 2, rollNo: '21CSE001', action: 'add' },
        { row: 3, rollNo: '21CSE002', action: 'drop' },
      ],
    });
  });

  it('takes the roll numbers under the name the people file gives them', () => {
    expect(parseEnrollmentCsv('Roll number,Action\n21CSE001,add')).toEqual({
      ok: true,
      rows: [{ row: 2, rollNo: '21CSE001', action: 'add' }],
    });
  });

  it('reports a bad action and a repeated roll number', () => {
    const result = parseEnrollmentCsv('rollno,action\n21CSE001,remove\n21CSE002,add\n21cse002,drop');
    expect(result).toEqual({
      ok: false,
      errors: [
        { row: 2, message: 'Action must be add or drop.' },
        { row: 4, message: 'Roll number "21CSE002" already appears in row 3.' },
      ],
    });
  });

  it('names a missing column', () => {
    expect(parseEnrollmentCsv('rollno\n21CSE001')).toEqual({
      ok: false,
      errors: [{ row: 0, message: 'Missing column "action".' }],
    });
    expect(parseEnrollmentCsv('name\nAsha')).toEqual({
      ok: false,
      errors: [
        { row: 0, message: 'Missing column "Roll number".' },
        { row: 0, message: 'Missing column "action".' },
      ],
    });
  });
});

describe('formatCsvErrors', () => {
  it('prefixes row numbers, leaves file errors bare and caps the list', () => {
    expect(
      formatCsvErrors([
        { row: 0, message: 'Missing column "email".' },
        { row: 12, message: 'Bad.' },
      ]),
    ).toEqual(['Missing column "email".', 'Row 12: Bad.']);
    const many = Array.from({ length: 205 }, (_, i) => ({ row: i + 1, message: 'Bad.' }));
    const lines = formatCsvErrors(many);
    expect(lines).toHaveLength(201);
    expect(lines.at(-1)).toBe('…and 5 more rows with errors.');
  });
});

describe('parseBankCsv', () => {
  const header = 'type,question,options,answer,marks,difficulty,topic,cos,negative';
  it('reads each kind a line can say', () => {
    const parsed = parseBankCsv(
      [
        header,
        'One answer,Which is LIFO?,Queue|Stack,2,1,Easy,Stacks,co1,0.5',
        'several answers,Pick two,A|B|C,1|3,2,,,CO1|CO2,',
        'true or false,FIFO?,,TRUE,1,,,,',
        'number,Pi?,,3.14 ± 0.01,1,,,,',
        'written answer,Explain.,,,5,hard,,,',
      ].join('\n'),
    );
    expect(parsed.ok && parsed.rows.map((r) => [r.type, r.correct, r.truth, r.value, r.tolerance])).toEqual([
      ['mcq', [1], null, null, 0],
      ['msq', [0, 2], null, null, 0],
      ['true_false', null, true, null, 0],
      ['numeric', null, null, 3.14, 0.01],
      ['text', null, null, null, 0],
    ]);
    expect(parsed.ok && parsed.rows[0]).toMatchObject({
      difficulty: 'easy',
      topic: 'stacks',
      coCodes: ['CO1'],
      negativeMarks: 0.5,
    });
  });

  it.each([
    ['an unknown type', 'essay,Q,,,1', 'Type is one of'],
    ['one option', 'one answer,Q,A,1,1', 'Give 2 to 8 options'],
    ['an answer past the options', 'one answer,Q,A|B,3,1', 'Answer is the number'],
    ['two answers to one answer', 'one answer,Q,A|B,1|2,1', 'exactly one'],
    ['a true or false answer', 'true or false,Q,,yes,1', 'Answer is true or false'],
    ['no marks', 'number,Q,,4,', 'Marks is'],
  ])('refuses %s, by row', (_, line, message) => {
    const parsed = parseBankCsv(`${header}\n${line}`);
    expect(parsed.ok ? [] : parsed.errors).toEqual([{ row: 2, message: expect.stringContaining(message) }]);
  });
});

// (M08 decision 1): the export goes out, and comes back with its external columns filled in.
const EXAM_HEADER =
  'rollno,name,coursecode,termcode,theoryinternal,practiceinternal,projectinternal,theoryexternal,practiceexternal,projectexternal';

describe('buildInternalMarksCsv', () => {
  it('writes the shared header, internals at 2 dp and empty external columns', () => {
    const csv = buildInternalMarksCsv([
      {
        rollNo: '2501CSE001',
        name: 'Asha Rao',
        courseCode: 'DEMO1602',
        termCode: '2026-ODD',
        internals: { theory: 28.5333333, practice: 40.5, project: 42 },
      },
      {
        rollNo: '2501CSE002',
        name: 'Ravi Das',
        courseCode: 'DEMO1014',
        termCode: '2026-ODD',
        internals: { theory: null, project: 38 },
      },
    ]);
    expect(csv.split('\r\n')).toEqual([
      EXAM_HEADER,
      '2501CSE001,Asha Rao,DEMO1602,2026-ODD,28.53,40.5,42,,,',
      '2501CSE002,Ravi Das,DEMO1014,2026-ODD,,,38,,,',
    ]);
  });

  it('escapes a name a spreadsheet would run as a formula', () => {
    const csv = buildInternalMarksCsv([
      { rollNo: 'R1', name: '=HYPERLINK("x")', courseCode: 'C1', termCode: 'T', internals: {} },
    ]);
    expect(csv.split('\r\n')[1]).toBe(`R1,"'=HYPERLINK(""x"")",C1,T,,,,,,`);
  });
});

// M20 §10.6.
describe('buildCourseProgressCsv', () => {
  const riya = {
    name: 'Riya Patel',
    email: 'riya@example.com',
    rollNo: '2501CSE007',
    status: 'active' as const,
    joinedAt: new Date('2027-01-05T18:40:00Z'),
    progress: { done: 3, total: 4, pct: 75 },
    completedAt: null,
    lastActiveAt: new Date('2027-02-02T04:00:00Z'),
  };

  it('writes IST days, blanks for missing dates, and no roll number without the structure', () => {
    expect(buildCourseProgressCsv([riya], { rollNo: false }).split('\r\n')).toEqual([
      'name,email,status,joined_on,steps_done,steps_total,progress_pct,completed_on,last_active',
      'Riya Patel,riya@example.com,active,2027-01-06,3,4,75,,2027-02-02',
    ]);
  });

  it('adds the roll number with the structure, and leaves out the line of names in a later part', () => {
    const asha = { ...riya, name: 'Asha Rao', rollNo: null, status: 'dropped' as const, completedAt: riya.joinedAt };
    const lines = [
      'Asha Rao,riya@example.com,,dropped,2027-01-06,3,4,75,2027-01-06,2027-02-02',
      'Riya Patel,riya@example.com,2501CSE007,active,2027-01-06,3,4,75,,2027-02-02',
    ];
    expect(buildCourseProgressCsv([asha, riya], { rollNo: true }).split('\r\n')).toEqual([
      'name,email,rollno,status,joined_on,steps_done,steps_total,progress_pct,completed_on,last_active',
      ...lines,
    ]);
    expect(buildCourseProgressCsv([asha, riya], { rollNo: true, header: false }).split('\r\n')).toEqual(lines);
  });

  it('escapes a name a spreadsheet would run as a formula', () => {
    const line = buildCourseProgressCsv([{ ...riya, name: '=SUM(A1)' }], { rollNo: false }).split('\r\n')[1];
    expect(line.startsWith(`"'=SUM(A1)"`)).toBe(true);
  });
});

describe('parseEndSemCsv', () => {
  it('reads the filled-in export: marks, AB in any case, blanks; other columns ignored', () => {
    const result = parseEndSemCsv(
      [
        EXAM_HEADER,
        '2501CSE001,Asha Rao,demo 1602,2026-odd,28.53,40.5,42,48,ab,41.25',
        '2501CSE002,Ravi Das,DEMO1014,2026-ODD,,,38,AB,,35',
      ].join('\n'),
    );
    expect(result).toEqual({
      ok: true,
      rows: [
        {
          row: 2,
          rollNo: '2501CSE001',
          courseCode: 'DEMO1602',
          termCode: '2026-ODD',
          theory: 48,
          practice: 'AB',
          project: 41.25,
        },
        {
          row: 3,
          rollNo: '2501CSE002',
          courseCode: 'DEMO1014',
          termCode: '2026-ODD',
          theory: 'AB',
          practice: null,
          project: 35,
        },
      ],
    });
  });

  it('names a missing external column', () => {
    const result = parseEndSemCsv('rollno,coursecode,termcode,theoryexternal\nR1,C1,T,40');
    expect(result).toEqual({
      ok: false,
      errors: [
        { row: 0, message: 'Missing column "practiceexternal".' },
        { row: 0, message: 'Missing column "projectexternal".' },
      ],
    });
  });

  it('reports a value that is not a mark and a repeated student and course', () => {
    const result = parseEndSemCsv(
      [
        'rollno,coursecode,termcode,theoryexternal,practiceexternal,projectexternal',
        'R1,C1,T,4.567,,',
        'R2,C1,T,-3,,',
        'R3,C1,T,40,,',
        'R3,c1,t,41,,',
      ].join('\n'),
    );
    expect(result).toEqual({
      ok: false,
      errors: [
        { row: 2, message: 'theoryexternal "4.567" is not a mark with at most two decimals, or AB.' },
        { row: 3, message: 'theoryexternal "-3" is not a mark with at most two decimals, or AB.' },
        { row: 5, message: 'R3 in C1 already appears in row 4.' },
      ],
    });
  });
});

describe('checkEndSemRow', () => {
  const course = {
    code: 'DEMO1001',
    credits: { theory: 2, practice: 0, project: 1 },
    maxima: { theory: 60, practice: 50, project: 50 },
    barred: false,
  };
  const row = (
    theory: EndSemRow['theory'],
    practice: EndSemRow['practice'],
    project: EndSemRow['project'],
  ): EndSemRow => ({
    row: 1,
    rollNo: 'R1',
    courseCode: 'DEMO1001',
    termCode: '2026-ODD',
    theory,
    practice,
    project,
  });

  it('turns marks and AB into one external per component the course has', () => {
    expect(checkEndSemRow(row(51, null, 'AB'), course)).toEqual({
      ok: true,
      externals: [
        { component: 'theory', marks: 51, max: 60, absent: false },
        { component: 'project', marks: null, max: 50, absent: true },
      ],
    });
  });

  it.each([
    [row(64, null, 40), 'theoryexternal 64 is more than 60.'],
    [row(51, 40, 40), 'practiceexternal has a mark, but DEMO1001 has no practical part.'],
    [row(null, null, 40), 'theoryexternal is empty: give the mark, or AB.'],
  ])('refuses %o', (input, message) => {
    expect(checkEndSemRow(input, course)).toEqual({ ok: false, message });
  });

  it('takes nothing for a component without an exam', () => {
    const noExam = { ...course, maxima: { ...course.maxima, project: 0 } };
    expect(checkEndSemRow(row(51, null, null), noExam)).toMatchObject({
      ok: true,
      externals: [{ component: 'theory' }],
    });
    expect(checkEndSemRow(row(51, null, 40), noExam)).toEqual({
      ok: false,
      message: 'projectexternal has a mark, but DEMO1001 has no project exam.',
    });
  });

  it('may leave whoever may not sit the exam blank, and still checks what is given', () => {
    const kept = { ...course, barred: true };
    expect(checkEndSemRow(row(null, null, null), kept)).toEqual({ ok: true, externals: [] });
    expect(checkEndSemRow(row(64, null, null), kept)).toEqual({
      ok: false,
      message: 'theoryexternal 64 is more than 60.',
    });
  });
});

// Each import's "Download sample CSV" (public/samples) is accepted by the parser it is for.
describe('sample files', () => {
  it.each([
    ['people.csv', false],
    ['people-university.csv', true],
  ])('%s', (name, structure) => {
    const text = readFileSync(`public/samples/${name}`, 'utf8');
    expect(parseMembersCsv(text, { structure })).toMatchObject({ rows: [{ row: 2 }, {}, {}], errors: [], unread: [] });
  });

  it.each([
    ['enrolment-changes.csv', parseEnrollmentCsv],
    ['question-bank.csv', parseBankCsv],
    ['my-question-bank.csv', parseBankCsv],
    ['exam-marks.csv', parseEndSemCsv],
  ] as const)('%s', (name, parse) => {
    expect(parse(readFileSync(`public/samples/${name}`, 'utf8'))).toMatchObject({ ok: true });
  });
});

describe('buildBankFile (M21, STO-10)', () => {
  it('writes one row a payout, with the amount in rupees to the paisa', () => {
    const file = buildBankFile([
      {
        holder: 'Asha Verma',
        number: '004821000123',
        ifsc: 'HDFC0001234',
        amount: '36157.00',
        reference: 'AKP-20261228-9F3A1C',
        email: 'asha@example.org',
      },
      {
        holder: 'Meera Biology Academy, Cuttack',
        number: '918020012345678',
        ifsc: 'SBIN0000041',
        amount: '21685.70',
        reference: 'AKP-20261228-000002',
        email: 'meera@example.org',
      },
    ]);
    expect(file.split('\r\n')).toEqual([
      'Beneficiary name,Account number,IFSC,Amount,Reference,E-mail',
      'Asha Verma,004821000123,HDFC0001234,36157.00,AKP-20261228-9F3A1C,asha@example.org',
      '"Meera Biology Academy, Cuttack",918020012345678,SBIN0000041,21685.70,AKP-20261228-000002,meera@example.org',
    ]);
  });

  it('escapes a name a spreadsheet would run, and writes only the header for a run of nobody', () => {
    const [, row] = buildBankFile([
      { holder: '=HYPERLINK("x")', number: '1', ifsc: 'HDFC0001234', amount: '1.00', reference: 'R', email: 'a@b.co' },
    ]).split('\r\n');
    expect(row?.startsWith('"\'=HYPERLINK')).toBe(true);
    expect(buildBankFile([])).toBe('Beneficiary name,Account number,IFSC,Amount,Reference,E-mail\r\n');
  });
});
