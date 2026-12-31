import { describe, expect, it } from 'vitest';
import {
  ATTENDANCE,
  CO_ATTAINMENT,
  csvOf,
  exportName,
  exportPage,
  GRADES,
  INTERNAL_MARKS,
  MARK_PARTS,
  PROGRAMME_ATTAINMENT,
  tableOf,
  type Column,
} from './exports';

// Each value by the name of its column.
const cells = <Row>(columns: readonly Column<Row>[], row: Row) =>
  Object.fromEntries(columns.map(({ name, of }) => [name, of(row)]));

const STUDENT = { rollNo: '2601CSE001', name: 'Asha Rao', apaarId: '123456789012' };
const CLASS = { courseCode: 'CUTM1601', course: 'Data Structures', term: '2026-ODD', section: 'A' };

describe('the rows of a file', () => {
  it('attendance: 29 of 40 classes is 72.5 %, below a minimum of 75', () => {
    const row = { ...STUDENT, ...CLASS, held: 40, attended: 29, minPct: 75 };
    expect(cells(ATTENDANCE, row)).toEqual({
      'Roll no.': '2601CSE001',
      Name: 'Asha Rao',
      'APAAR id': '123456789012',
      'Course code': 'CUTM1601',
      Course: 'Data Structures',
      Term: '2026-ODD',
      Section: 'A',
      'Classes held': 40,
      Attended: 29,
      'Attendance %': 72.5,
      'Below the minimum': 'yes',
    });
    expect(cells(ATTENDANCE, { ...row, attended: 30 })['Below the minimum']).toBe('no');
    // Nothing is said without a minimum, and before the first class.
    expect(cells(ATTENDANCE, { ...row, minPct: null })['Below the minimum']).toBeNull();
    expect(cells(ATTENDANCE, { ...row, held: 0, attended: 0 })).toMatchObject({
      'Attendance %': null,
      'Below the minimum': null,
    });
  });

  it('marks: a number at two decimals, and an empty cell for what is not known', () => {
    const row = { ...STUDENT, ...CLASS, component: 'Theory', marks: 31.005, max: 40, pct: 77.5125 };
    expect(cells(INTERNAL_MARKS, { ...row, complete: true, locked: false })).toMatchObject({
      'Kind of teaching': 'Theory',
      'Internal marks': 31.01,
      'Out of': 40,
      'Internal % of the course': 77.51,
      Complete: 'yes',
      Locked: 'no',
    });
    expect(cells(INTERNAL_MARKS, { ...row, marks: null, pct: null, complete: false, locked: false })).toMatchObject({
      'Internal marks': null,
      'Internal % of the course': null,
      Complete: 'no',
    });
    // Marks by part never carry the national id.
    expect(cells(MARK_PARTS, { ...row, part: 'Tests' })).toEqual({
      'Roll no.': '2601CSE001',
      Name: 'Asha Rao',
      'Course code': 'CUTM1601',
      Course: 'Data Structures',
      Term: '2026-ODD',
      Section: 'A',
      'Kind of teaching': 'Theory',
      Part: 'Tests',
      Marks: 31.01,
      'Out of': 40,
    });
  });

  it('attainment: marks alone say so, and an outcome nobody was asked about is empty', () => {
    const row = { programme: 'BTCSE', batch: 'BTCSE 2026–30', term: 'All terms', code: 'PO1', name: 'Knowledge' };
    const values = { direct: 2.43, indirect: null, overall: 2.43, directOnly: true };
    expect(cells(PROGRAMME_ATTAINMENT, { ...row, ...values })).toMatchObject({
      Outcome: 'PO1',
      Direct: 2.43,
      Indirect: null,
      Overall: 2.43,
      'Direct only': 'yes',
    });
    const none = { direct: null, indirect: null, overall: null, directOnly: false };
    expect(cells(PROGRAMME_ATTAINMENT, { ...row, ...none })['Direct only']).toBeNull();
    const co = { ...CLASS, co: 'CO2', statement: 'Use trees.', examLevel: 2, answers: 5, indirect: 1.2 };
    expect(cells(CO_ATTAINMENT, { ...co, internal: null, direct: null })).toMatchObject({
      'Students assessed': null,
      'Reached %': null,
      'Level of the tests': null,
      'Level of the exam': 2,
      'Survey answers': 5,
      Indirect: 1.2,
    });
    const internal = { assessed: 3, attained: 2, pct: 66.666, level: 2 };
    expect(cells(CO_ATTAINMENT, { ...co, internal, direct: 2 })).toMatchObject({
      'Students assessed': 3,
      'Reached the target': 2,
      'Reached %': 66.67,
      Direct: 2,
    });
  });

  it('grade sheets: what the national credit bank asks for, a line for each course', () => {
    const row = {
      ...STUDENT,
      ...{ programme: 'BTCSE', batch: 'BTCSE 2026–30', term: '2026-ODD', courseCode: 'CUTM1601', course: 'Trees' },
      ...{ credits: 4, pct: 72.345, grade: 'A', gradePoint: 8, sgpa: 7.857, publishedOn: '2026-12-20' },
    };
    expect(GRADES.map((column) => column.name)).toEqual([
      ...['Roll no.', 'Name', 'APAAR id', 'Programme', 'Batch', 'Term', 'Course code', 'Course'],
      ...['Credits', 'Marks %', 'Grade', 'Grade point', 'SGPA', 'Published on'],
    ]);
    expect(cells(GRADES, row)).toMatchObject({ Credits: 4, 'Marks %': 72.35, 'Grade point': 8, SGPA: 7.86 });
  });
});

describe('a file', () => {
  const row = { ...STUDENT, ...CLASS, name: '=HYPERLINK("x")', held: 0, attended: 0, minPct: 75 };

  it('has the national ids only for whoever may see them', () => {
    const names = (personal: boolean) => tableOf(ATTENDANCE, [row], personal).columns.map((column) => column.name);
    expect(names(true)).toContain('APAAR id');
    expect(names(false)).not.toContain('APAAR id');
    expect(tableOf(ATTENDANCE, [row], false).data).toEqual([
      ['2601CSE001', '=HYPERLINK("x")', 'CUTM1601', 'Data Structures', '2026-ODD', 'A', 0, 0, null, null],
    ]);
  });

  it('opens in a spreadsheet as it is, and runs nothing', () => {
    const [head, first] = csvOf(tableOf(ATTENDANCE, [row], false)).split('\r\n');
    expect(head.startsWith('\uFEFFRoll no.,Name,Course code,')).toBe(true);
    expect(first).toBe(`2601CSE001,"'=HYPERLINK(""x"")",CUTM1601,Data Structures,2026-ODD,A,0,0,,`);
  });
});

describe('a file’s name and its page', () => {
  it('says what it is and what it is of, in plain characters', () => {
    expect(exportName('internalMarks', ['BTCSE 2026–30', '2026-ODD'], 'xlsx')).toBe(
      'Internal marks - BTCSE 2026-30 - 2026-ODD.xlsx',
    );
    expect(exportName('coMap', ['B/TECH'], 'csv')).toBe('Course outcome map - BTECH.csv');
  });

  it('opens where the file was asked for', () => {
    const none = { programId: null, intakeId: null, termId: null, offeringId: null };
    const batch = { ...none, programId: 'p', intakeId: 'i' };
    expect(exportPage('coMap', { ...none, programId: 'p' })).toBe('/structure/programmes/p?tab=outcomes&new=export');
    expect(exportPage('attendance', { ...none, offeringId: 'o' })).toBe('/courses/o/marks?new=export');
    expect(exportPage('attainmentCos', { ...none, offeringId: 'o' })).toBe('/courses/o/outcomes?new=export');
    expect(exportPage('attainmentCos', { ...batch, termId: 't' })).toBe(
      '/reports/attainment?program=p&batch=i&term=t&new=export',
    );
    expect(exportPage('attainmentProgramme', batch)).toBe('/reports/attainment?program=p&batch=i&new=export');
    expect(exportPage('gradeSheets', { ...batch, termId: 't' })).toBe('/exams/i?term=t&new=export');
    expect(exportPage('examExchange', { ...batch, termId: 't' })).toBe('/exams/i?term=t&step=send');
  });
});
