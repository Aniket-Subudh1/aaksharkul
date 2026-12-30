import { describe, expect, it } from 'vitest';
import { istDateToDate } from '@/lib/domain/time';
import {
  academicYearOf,
  importWords,
  intakeName,
  lineErrors,
  readCourses,
  readCredits,
  readDate,
  readDepartments,
  readIntakes,
  readProgrammes,
  readTeachers,
  readTerms,
  semesterAt,
  splitLine,
  termNow,
  termStatus,
} from './setup';

describe('splitLine', () => {
  it('reads tabs, as a spreadsheet copies them, and commas, with quotes round a value that has one', () => {
    expect(splitLine('CSE\tComputer Science, and Engineering\tSOET')).toEqual([
      'CSE',
      'Computer Science, and Engineering',
      'SOET',
    ]);
    expect(splitLine('CSE, Computer Science , SOET')).toEqual(['CSE', 'Computer Science', 'SOET']);
    expect(splitLine('CIV, "Civil, Structural and Water", SOET')).toEqual([
      'CIV',
      'Civil, Structural and Water',
      'SOET',
    ]);
  });

  it('leaves out the empty columns at the end', () => {
    expect(splitLine('CSE,Computer Science,,')).toEqual(['CSE', 'Computer Science']);
    expect(splitLine('CSE\t\tSOET\t')).toEqual(['CSE', '', 'SOET']);
  });
});

describe('readDepartments', () => {
  it('skips the names of the columns and blank lines, and counts lines as the box shows them', () => {
    expect(
      readDepartments('Code,Name,School\n\ncse, Computer Science, SOET, School of Engineering\nMBA, Management'),
    ).toEqual({
      errors: [],
      rows: [
        { line: 3, code: 'CSE', name: 'Computer Science', school: { code: 'SOET', name: 'School of Engineering' } },
        { line: 4, code: 'MBA', name: 'Management', school: null },
      ],
    });
  });

  it('names every wrong line at once', () => {
    const { rows, errors } = readDepartments(
      [
        'CSE, Computer Science, SOET, School of Engineering',
        'ECE',
        'E E, Electrical',
        'cse, Again',
        'ME, Mechanical, SOET, School of Technology',
        'PHY, Physics, , School of Science',
      ].join('\r\n'),
    );
    expect(rows.map((r) => r.code)).toEqual(['CSE']);
    expect(lineErrors(errors)).toEqual([
      'Line 2: This line has 1 value; it needs 2 to 4. If a name has a comma, put it in quotes.',
      'Line 3: Write the code with letters, digits, - or _, 10 at most.',
      'Line 4: CSE is on line 1 already.',
      'Line 5: SOET is called School of Engineering on another line.',
      "Line 6: Write the school's code before its name.",
    ]);
  });

  it('needs a line, and takes 200 at a time', () => {
    expect(lineErrors(readDepartments('code,name').errors)).toEqual(['Add at least one line.']);
    const many = Array.from({ length: 201 }, (_, i) => `D${i}, Department ${i}`).join('\n');
    expect(lineErrors(readDepartments(many).errors)).toEqual(['Add up to 200 lines at a time.']);
  });
});

describe('readProgrammes', () => {
  it('reads code, name, department and length', () => {
    expect(readProgrammes('Programme code,Name,Department,Semesters\nbtcse, B.Tech Computer Science, cse, 8')).toEqual({
      errors: [],
      rows: [{ line: 2, code: 'BTCSE', name: 'B.Tech Computer Science', department: 'CSE', semesters: 8 }],
    });
  });

  it('says what a length is', () => {
    expect(lineErrors(readProgrammes('BTCSE, B.Tech, CSE, 4 years\nMBA, Management, MBA, 13').errors)).toEqual([
      'Line 1: Write how long it takes in semesters, from 1 to 12.',
      'Line 2: Write how long it takes in semesters, from 1 to 12.',
    ]);
  });
});

describe('readIntakes', () => {
  it('reads sections in one column or several, and a batch written with both its years', () => {
    expect(readIntakes('BTCSE, 2026, A B C\nBTCSE, 2025-29, A, b\nMBA\t2026').rows).toEqual([
      { line: 1, programme: 'BTCSE', startYear: 2026, sections: ['A', 'B', 'C'] },
      { line: 2, programme: 'BTCSE', startYear: 2025, sections: ['A', 'B'] },
      { line: 3, programme: 'MBA', startYear: 2026, sections: [] },
    ]);
  });

  it('refuses a year that is not one, a section twice and a batch twice', () => {
    expect(lineErrors(readIntakes('BTCSE, 26, A\nBTECE, 2026, A a\nMBA, 2026\nmba, 2026, A').errors)).toEqual([
      'Line 1: Write the year the batch starts, like 2026.',
      'Line 2: Each section can appear once.',
      'Line 4: MBA 2026 is on line 3 already.',
    ]);
  });
});

describe('intakeName', () => {
  it('gives the years a batch runs from and to', () => {
    expect(intakeName('BTCSE', 2026, 8)).toBe('BTCSE 2026–30');
    expect(intakeName('MBA', 2025, 3)).toBe('MBA 2025–27');
    expect(intakeName('PGD', 2026, 1)).toBe('PGD 2026–27');
    expect(intakeName('BTCSE', 2099, 8)).toBe('BTCSE 2099–03');
  });
});

describe('readDate', () => {
  it('reads a day as India writes it or as computers do', () => {
    for (const text of ['15-07-2026', '15/07/2026', '15/7/2026', '2026-07-15']) {
      expect(readDate(text)).toBe('2026-07-15');
    }
    for (const text of ['31-02-2026', '07/15/2026', '15-07-26', 'July 2026', '']) expect(readDate(text)).toBeNull();
  });
});

describe('readTerms', () => {
  it('reads code, name and days, and refuses an end before the start', () => {
    expect(readTerms('2026-ODD, Odd semester 2026, 15-07-2026, 10-12-2026').rows).toEqual([
      { line: 1, code: '2026-ODD', name: 'Odd semester 2026', startsOn: '2026-07-15', endsOn: '2026-12-10' },
    ]);
    expect(lineErrors(readTerms('A, A, 07/15/2026, 10-12-2026\nB, B, 10-12-2026, 15-07-2026').errors)).toEqual([
      'Line 1: Write its first and last day like 15-07-2026.',
      'Line 2: The first day comes before the last.',
    ]);
  });
});

describe('academicYearOf', () => {
  it('turns in June', () => {
    expect(academicYearOf('2026-07-15')).toBe('2026-27');
    expect(academicYearOf('2027-01-05')).toBe('2026-27');
    expect(academicYearOf('2026-06-01')).toBe('2026-27');
    expect(academicYearOf('2026-05-31')).toBe('2025-26');
    expect(academicYearOf('2099-07-01')).toBe('2099-00');
  });
});

describe('semesterAt', () => {
  it('counts from the year a batch starts: odd from June to November, even from December to May', () => {
    expect(semesterAt(2026, '2026-07-15')).toBe(1);
    expect(semesterAt(2026, '2027-01-05')).toBe(2);
    expect(semesterAt(2026, '2026-12-20')).toBe(2);
    expect(semesterAt(2026, '2027-05-31')).toBe(2);
    expect(semesterAt(2026, '2027-06-01')).toBe(3);
    expect(semesterAt(2023, '2026-07-15')).toBe(7);
    expect(semesterAt(2023, '2027-01-05')).toBe(8);
  });

  it('is below 1 before a batch has started', () => {
    expect(semesterAt(2027, '2026-07-15')).toBe(-1);
    expect(semesterAt(2027, '2027-01-05')).toBe(0);
  });
});

const term = (code: string, first: string, last: string) => ({
  code,
  startsOn: istDateToDate(first),
  endsOn: istDateToDate(last),
});
const odd = term('ODD', '2026-07-15', '2026-12-10');
const even = term('EVEN', '2027-01-05', '2027-05-20');

describe('termStatus', () => {
  it('counts the last day to its end in India', () => {
    expect(termStatus(odd, new Date('2026-07-14T18:29:59Z'))).toBe('upcoming');
    expect(termStatus(odd, new Date('2026-07-14T18:30:00Z'))).toBe('current');
    expect(termStatus(odd, new Date('2026-12-10T18:29:59Z'))).toBe('current');
    expect(termStatus(odd, new Date('2026-12-10T18:30:00Z'))).toBe('closed');
    expect(termStatus(even, new Date('2026-12-16T06:00:00Z'))).toBe('upcoming');
  });
});

describe('termNow', () => {
  const on = (day: string, ...terms: ReturnType<typeof term>[]) =>
    termNow(terms, new Date(`${day}T06:00:00Z`))?.code ?? null;

  it('is the term running today, and between two the one that has ended', () => {
    expect(on('2026-09-01', even, odd)).toBe('ODD');
    expect(on('2027-02-01', even, odd)).toBe('EVEN');
    expect(on('2026-12-20', even, odd)).toBe('ODD');
  });

  it('is the later to start of two that overlap, the first to come before any, and none without terms', () => {
    const first = term('FIRST-YEARS', '2026-08-20', '2026-12-30');
    expect(on('2026-09-01', odd, first)).toBe('FIRST-YEARS');
    expect(on('2026-12-20', odd, first)).toBe('FIRST-YEARS');
    expect(on('2026-01-01', even, odd)).toBe('ODD');
    expect(on('2026-01-01')).toBeNull();
  });
});

describe('readCredits', () => {
  it('reads theory, practical and project credits', () => {
    expect(readCredits('3-1-0')).toEqual({ theory: 3, practice: 1, project: 0 });
    expect(readCredits('1.5 - 0 - 1.5')).toEqual({ theory: 1.5, practice: 0, project: 1.5 });
    expect(readCredits('3+0+1')).toEqual({ theory: 3, practice: 0, project: 1 });
  });

  it('reads back what a spreadsheet took for a date', () => {
    expect(readCredits('03-01-2000')).toEqual({ theory: 3, practice: 1, project: 0 });
    expect(readCredits('4/2/2001')).toEqual({ theory: 4, practice: 2, project: 1 });
  });

  it('refuses the rest', () => {
    for (const text of ['3', '3-1', '3-1-0-4', '3.2-0-0', '20-8-3', '03-01-1999', 'three']) {
      expect(readCredits(text)).toBeNull();
    }
  });
});

describe('readCourses', () => {
  it('reads a course once for each programme that lists it, and the basket students choose from', () => {
    expect(
      readCourses(
        [
          'Course code\tTitle\tCredits\tProgramme\tSemester\tBasket',
          'cse 2101\tData Structures\t3-1-0\tBTCSE\t3',
          'CSE2101\tData Structures\t03-01-2000\tBTAI\t3',
          'CSE4011\tCloud Computing\t3-0-0\tBTCSE\t7\tElective I',
        ].join('\n'),
      ),
    ).toEqual({
      errors: [],
      rows: [
        {
          ...{ line: 2, code: 'CSE2101', title: 'Data Structures', programme: 'BTCSE', semester: 3, basket: null },
          credits: { theory: 3, practice: 1, project: 0 },
        },
        {
          ...{ line: 3, code: 'CSE2101', title: 'Data Structures', programme: 'BTAI', semester: 3, basket: null },
          credits: { theory: 3, practice: 1, project: 0 },
        },
        {
          ...{ line: 4, code: 'CSE4011', title: 'Cloud Computing', programme: 'BTCSE', semester: 7 },
          ...{ credits: { theory: 3, practice: 0, project: 0 }, basket: 'Elective I' },
        },
      ],
    });
  });

  it('refuses one course with two names or two credits, twice in a programme, and a semester that is not one', () => {
    expect(
      lineErrors(
        readCourses(
          [
            'CSE2101, Data Structures, 3-1-0, BTCSE, 3',
            'CSE2101, Data Structure, 3-1-0, BTAI, 3',
            'CSE2101, Data Structures, 3-0-1, BTIT, 3',
            'CSE2101, Data Structures, 3-1-0, BTCSE, 4',
            'CSE2102, Networks, 3-1, BTCSE, V',
          ].join('\n'),
        ).errors,
      ),
    ).toEqual([
      'Line 2: CSE2101 is called Data Structures on another line.',
      'Line 3: CSE2101 has other credits on another line.',
      'Line 4: CSE2101 in BTCSE is on line 1 already.',
      'Line 5: Write the credits as theory-practical-project, like 3-1-0. Write the semester as a number, from 1 to 12.',
    ]);
  });
});

describe('readTeachers', () => {
  it('reads a line a teacher, by e-mail or employee id, for a section or the whole batch', () => {
    const text = [
      'Programme\tBatch\tSection\tCourse\tTeacher',
      'BTCSE\t2026\ta\tcse 2101\tRavi@College.example',
      'BTCSE\t2026\tA\tCSE2101\te102',
      'MBA\t2026-28\t\tMBA101\tE7',
    ].join('\n');
    expect(readTeachers(text)).toEqual({
      rows: [
        ...['ravi@college.example', 'E102'].map((teacher, i) => ({
          ...{ line: i + 2, programme: 'BTCSE', startYear: 2026, section: 'A', course: 'CSE2101', teacher },
        })),
        { line: 4, programme: 'MBA', startYear: 2026, section: null, course: 'MBA101', teacher: 'E7' },
      ],
      errors: [],
    });
  });

  it('takes the list of classes without a teacher back half filled in', () => {
    const { rows, errors } = readTeachers('BTCSE,2026,A,CSE2101,E102\nBTCSE,2026,B,CSE2101,\nMBA,2026,,MBA101,');
    expect(rows.map(({ line, teacher }) => [line, teacher])).toEqual([[1, 'E102']]);
    expect(errors).toEqual([]);
  });

  it('refuses a line that names no class, two sections at once, and a teacher twice', () => {
    const text = [
      'BTCSE, 2026, A',
      'BTCSE, 26, A B, CSE2101, E102',
      'BTCSE, 2026, A, , E102',
      'BTCSE, 2026, A, CSE2101, E102',
      'BTCSE, 2026, A, CSE2101, E102',
    ].join('\n');
    expect(lineErrors(readTeachers(text).errors)).toEqual([
      'Line 1: This line has 3 values; it needs 4 or 5. If a name has a comma, put it in quotes.',
      'Line 2: Write one section, like A, or none for the whole batch. Write the year the batch starts, like 2026.',
      "Line 3: Write the course's code.",
      'Line 5: E102 for CSE2101 of BTCSE 2026 A is on line 4 already.',
    ]);
  });
});

describe('what the person is told', () => {
  it('shows the first ten wrong lines in order, and how many more', () => {
    const errors = Array.from({ length: 12 }, (_, i) => ({ line: 12 - i, message: 'Wrong.' }));
    const said = lineErrors(errors);
    expect(said).toHaveLength(11);
    expect([said[0], said[9], said[10]]).toEqual(['Line 1: Wrong.', 'Line 10: Wrong.', '…and 2 more to put right.']);
  });

  it('counts what was added, changed and here already', () => {
    const words = (added: number, changed: number, same: number) =>
      importWords(['department', 'departments'], { added, changed, same });
    expect(words(4, 1, 2)).toBe('4 departments added, 1 changed, 2 already here.');
    expect(words(1, 0, 0)).toBe('1 department added.');
    expect(words(0, 1, 2)).toBe('1 department changed, 2 already here.');
    expect(words(0, 0, 3)).toBe('3 departments already here.');
    expect(words(1_200, 0, 0)).toBe('1,200 departments added.');
  });
});
