import { randomBytes } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Types } from 'mongoose';
import writeXlsxFile, { type Row } from 'write-excel-file/node';
import { correctionFor } from '@/lib/data/attempts';
import { readOnce, withPapers } from '@/lib/data/papers';
import { correctText, figuresOf, givenText, rulesOf, type ResultFigures } from '@/lib/data/results';
import { countedAttempt } from '@/lib/domain/attempts';
import { difficultyLabel, rankAll } from '@/lib/domain/results';
import { docOf, plainText } from '@/lib/domain/rich-text';
import { contactOf } from '@/lib/domain/student-id';
import { codeFromBytes, earnsCertificate } from '@/lib/domain/test-files';
import { buildKey, sanitizeFileName } from '@/lib/domain/uploads';
import { formatDate, formatDateTime, formatPct, ITEM_LABEL, ordinal } from '@/lib/format';
import { deleteObjects, uploadFromFile } from '@/lib/integrations/storage';
import { Workspace } from '@/lib/models/workspace';
import { log } from '@/lib/log';
import { Assessment } from '@/lib/models/assessment';
import { Course } from '@/lib/models/course';
import { Department } from '@/lib/models/department';
import { Offering } from '@/lib/models/offering';
import { Submission } from '@/lib/models/submission';
import { TestFile, type TestFileDoc } from '@/lib/models/test-file';
import { TestStats } from '@/lib/models/test-stats';
import { Membership } from '@/lib/models/membership';
import { XLSX_TYPE } from '@/lib/schemas/assessment';
import type { MakeTestFileJob } from '@/lib/schemas/jobs';
import { BRAND } from '@/lib/schemas/common';
import { workspaceInScope } from '@/lib/tenancy';
import {
  contentWidth,
  drawCertificate,
  type Issuer,
  issuerOf,
  logoAt,
  facts,
  footer,
  grid,
  INK,
  LOGO,
  MARGIN,
  MUTED,
  RULE,
  SHADE,
  table,
  widthOf,
  write,
  writePdf,
} from '@/worker/pdf';

// M04b (TP-12): the files made from a test's results — a taker's scorecard and certificate (mock-up C7), the staff's
// reports PDF (a page or more per hand-in) and Excel export. Built on disk, put in storage under `test-file/…`, then the
// `testFiles` record points at it; the object it pointed at before is deleted.

const BATCH = 200;
const HANDED_IN = ['submitted', 'graded'] as const;

type Test = NonNullable<Awaited<ReturnType<typeof readTest>>>;
type Paper = NonNullable<Awaited<ReturnType<typeof readPaper>>>;
// T7b (LRN-07): a student who signs in with an ID has no e-mail; the ID is printed in its place.
type Person = { name: string; email?: string | null; rollNo?: string | null; loginId?: string | null };
const reachedBy = (person: Person): [string, string] =>
  person.email ? ['Email', person.email] : ['ID', person.loginId ?? '—'];
type Context = {
  line: string;
  takers: 'students' | 'candidates';
  cos: { _id: Types.ObjectId; code: string; statement: string }[];
};
type Made = { contentType: string; fileName: string; ownerId: string };

const readTest = (id: Types.ObjectId) => Assessment.findById(id).lean();
// An attempt with its questions in full (M20b: they are kept once, in `papers`).
async function readPaper(id: Types.ObjectId) {
  const doc = await Submission.findById(id, { 'proctor.events': 0, 'proctor.snapshots': 0, similar: 0 }).lean();
  return doc ? (await withPapers([doc]))[0] : null;
}

const clip = (text: string, max: number) => (text.length > max ? `${text.slice(0, max - 1)}…` : text);
const promptOf = (prompt: unknown) => clip(plainText(docOf(prompt)).trim() || 'Question', 160);
const marks = (value: number | null | undefined) => (typeof value === 'number' ? String(value) : '—');

async function contextOf(test: Test): Promise<Context> {
  const offering = test.offeringId ? await Offering.findById(test.offeringId, { courseId: 1 }).lean() : null;
  const course = offering ? await Course.findById(offering.courseId, { code: 1, title: 1, cos: 1 }).lean() : null;
  if (course) return { line: `${course.code} · ${course.title}`, takers: 'students', cos: course.cos };
  return { line: 'Standalone test', takers: 'candidates', cos: [] };
}

async function peopleOf(ids: Types.ObjectId[]): Promise<Map<string, Person>> {
  const people = new Map<string, Person>();
  for (let at = 0; at < ids.length; at += 1000) {
    const found = await Membership.find(
      { userId: { $in: ids.slice(at, at + 1000) } },
      { userId: 1, name: 1, email: 1, rollNo: 1, loginId: 1 },
    ).lean();
    for (const person of found) people.set(String(person.userId), person);
  }
  return people;
}

// --- PDF pieces ---

// The top of a scorecard or report page: the lockup, what the page is, the test and its course.
function heading(doc: PDFKit.PDFDocument, what: string, test: Test, context: Context, issuer: Issuer | null) {
  if (issuer?.logo) logoAt(doc, issuer.logo, MARGIN, 42, 34);
  if (!issuer) doc.image(LOGO, MARGIN, 42, { height: 34 });
  const left = issuer && !issuer.logo ? MARGIN : MARGIN + 46;
  write(doc, (issuer?.name ?? BRAND.product).toUpperCase(), {
    x: left,
    y: 46,
    width: MARGIN + contentWidth(doc) - left,
    size: 7.5,
    bold: true,
    color: MUTED,
    spacing: 0.6,
  });
  doc.font('Helvetica-Bold').fontSize(17).fillColor(INK).text(what, left, 61);
  doc
    .moveTo(MARGIN, 104)
    .lineTo(MARGIN + contentWidth(doc), 104)
    .lineWidth(0.75)
    .strokeColor(RULE)
    .stroke();
  const across = { x: MARGIN, width: contentWidth(doc) };
  write(doc, test.title, { ...across, y: 118, size: 13, bold: true, color: INK });
  write(doc, context.line, { ...across, y: doc.y, size: 9, color: MUTED });
  doc.moveDown(1);
}

function subhead(doc: PDFKit.PDFDocument, text: string) {
  doc.moveDown(1).font('Helvetica-Bold').fontSize(10.5).fillColor(INK).text(text, MARGIN);
  doc.moveDown(0.4);
}

// Shaded figures in a row: a small label over each value. Each gets the width it asks for beside the others, so a
// rating such as "Recommended" stays whole.
function tiles(doc: PDFKit.PDFDocument, figures: [string, string][]) {
  doc.moveDown(0.8);
  const asked = figures.map(
    ([label, value]) => Math.max(widthOf(doc, label, 8, false), widthOf(doc, value, 12, true)) + 17,
  );
  const each = contentWidth(doc) / asked.reduce((sum, width) => sum + width, 0);
  grid(
    doc,
    asked.map((width) => width * each),
    [
      {
        cells: figures.map(([label]) => label),
        size: 8,
        colors: figures.map(() => MUTED),
        fill: SHADE,
        pad: [8, 8, 1],
      },
      { cells: figures.map(([, value]) => value), size: 12, bold: true, fill: SHADE, pad: [1, 8, 8] },
    ],
  );
}

function figureTiles(figures: ResultFigures): [string, string][] {
  return [
    ['Marks', `${figures.total} / ${figures.maxMarks}`],
    ['Percentage', formatPct(figures.pct)],
    ...(figures.band ? [['Rating', figures.band] satisfies [string, string]] : []),
    ...(figures.standing
      ? [
          ['Rank', `${figures.standing.rank} of ${figures.standing.of}`] satisfies [string, string],
          ['Percentile', ordinal(figures.standing.percentile)] satisfies [string, string],
        ]
      : []),
  ];
}

const proctorLine = (warnings: number, penalty: number) =>
  `Proctoring: ${warnings} serious warning${warnings === 1 ? '' : 's'}, ${penalty > 0 ? `${penalty} marks taken off` : 'no deduction'}.`;

// --- The files ---

function drawScorecard(
  doc: PDFKit.PDFDocument,
  {
    test,
    context,
    paper,
    person,
    figures,
    issuer,
  }: { test: Test; context: Context; paper: Paper; person: Person; figures: ResultFigures; issuer: Issuer | null },
) {
  const rules = rulesOf(test);
  heading(doc, 'Scorecard', test, context, issuer);
  facts(doc, [
    ['Name', person.name],
    reachedBy(person),
    ...(person.rollNo ? [['Roll no.', person.rollNo] satisfies [string, string]] : []),
    ['Handed in', paper.submittedAt ? formatDateTime(paper.submittedAt) : '—'],
  ]);
  tiles(doc, figureTiles(figures));
  if (figures.warnings > 0) {
    doc.moveDown(0.6).font('Helvetica').fontSize(8.5).fillColor(MUTED);
    doc.text(proctorLine(figures.warnings, figures.penalty), MARGIN);
  }
  if (figures.sections.length > 0) {
    subhead(doc, 'By section');
    table(
      doc,
      ['*', 70, 70],
      ['Section', 'Marks', 'Out of'],
      figures.sections.map((s) => [s.title, String(s.marks), String(s.maxMarks)]),
    );
  }
  if (figures.outcomes.length > 0) {
    subhead(doc, 'By course outcome');
    table(
      doc,
      ['*', 70, 70],
      ['Outcome', 'Marks', 'Out of'],
      figures.outcomes.map((co) => [`${co.code} · ${clip(co.statement, 110)}`, String(co.marks), String(co.maxMarks)]),
    );
  }
  subhead(doc, 'Questions');
  table(
    doc,
    rules.showAnswers ? [24, '*', 110, 110, 52] : [24, '*', 150, 52],
    ['#', 'Question', 'Your answer', ...(rules.showAnswers ? ['Right answer'] : []), 'Marks'],
    paper.paper.map((item, i) => {
      const score = paper.scores?.[String(item._id)];
      return [
        String(i + 1),
        promptOf(item.prompt),
        givenText(item, paper.answers?.[String(item._id)], 'Your code') ?? 'Not answered',
        // M20b: the answer as corrected, when the question was put right.
        ...(rules.showAnswers ? [correctText(item, correctionFor(item, test.corrections)) ?? '—'] : []),
        `${marks(score?.marks)} / ${item.maxMarks}`,
      ];
    }),
  );
  footer(
    doc,
    `Made ${issuer ? '' : `by ${BRAND.product} `}on ${formatDateTime(new Date())} from the marks on record then.`,
  );
}

// What a test's certificate says of its taker, the parts in bold marked.
function achievement(c: { test: Test; context: Context; figures: ResultFigures; takenOn: Date }): [string, boolean][] {
  const { standing, band } = c.figures;
  return [
    ['took ', false],
    [c.test.title, true],
    [` on ${formatDate(c.takenOn)} and scored `, false],
    [formatPct(c.figures.pct), true],
    [standing ? `, ranking ${ordinal(standing.rank)} of ${standing.of} ${c.context.takers}` : '', false],
    ...(band
      ? [[', with the rating ', false] satisfies [string, boolean], [band, true] satisfies [string, boolean]]
      : []),
    ['.', false],
  ];
}

async function drawReports(doc: PDFKit.PDFDocument, test: Test, context: Context) {
  const attempts = await Submission.find(
    { assessmentId: test._id, status: { $in: HANDED_IN } },
    { studentId: 1, attemptNo: 1, status: 1, total: 1 },
  ).lean();
  const byStudent = Map.groupBy(attempts, (attempt) => String(attempt.studentId));
  const people = await peopleOf([...new Set(attempts.map((attempt) => attempt.studentId))]);
  const counted = new Set(
    [...byStudent.values()].flatMap((mine) => {
      const kept = countedAttempt(mine, test.attemptPolicy);
      return kept ? [String(kept._id)] : [];
    }),
  );
  const order = [...byStudent.entries()]
    .sort(([a], [b]) => (people.get(a)?.name ?? '').localeCompare(people.get(b)?.name ?? ''))
    .flatMap(([, mine]) => mine.sort((a, b) => a.attemptNo - b.attemptNo));

  heading(doc, 'Attempt reports', test, context, null);
  facts(doc, [
    ['Hand-ins', String(order.length)],
    ['People', String(byStudent.size)],
    ['Made', formatDateTime(new Date())],
  ]);
  doc.moveDown(1).font('Helvetica').fontSize(9).fillColor(MUTED);
  doc.text('One report for each hand-in, by name, with the marks on record when this file was made.', MARGIN);

  const read = readOnce();
  for (let at = 0; at < order.length; at += BATCH) {
    const batch = order.slice(at, at + BATCH);
    const papers = await withPapers(
      await Submission.find(
        { _id: { $in: batch.map((attempt) => attempt._id) } },
        { 'proctor.events': 0, 'proctor.snapshots': 0, similar: 0 },
      ).lean(),
      read,
    );
    const byId = new Map(papers.map((paper) => [String(paper._id), paper]));
    for (const attempt of batch) {
      const paper = byId.get(String(attempt._id));
      if (!paper) continue;
      const person = people.get(String(paper.studentId)) ?? { name: 'Unknown', email: '—' };
      const tries = byStudent.get(String(paper.studentId))?.length ?? 1;
      doc.addPage();
      heading(doc, 'Attempt report', test, context, null);
      const when = [
        paper.submittedAt ? formatDateTime(paper.submittedAt) : '—',
        ...(paper.late ? ['late'] : []),
        ...(paper.autoSubmitted ? ['when time ran out'] : []),
        ...(paper.endedBy === 'warnings' ? ['ended for too many warnings'] : []),
        ...(paper.endedBy === 'teacher' ? ['ended by a teacher'] : []),
      ];
      facts(doc, [
        ['Name', person.name],
        reachedBy(person),
        ...(person.rollNo ? [['Roll no.', person.rollNo] satisfies [string, string]] : []),
        ['Attempt', `${paper.attemptNo} of ${tries}${counted.has(String(paper._id)) ? ', the one that counts' : ''}`],
        ['Handed in', when.join(' · ')],
        ['Status', paper.status === 'graded' ? 'Marked' : 'Still to mark'],
      ]);
      const total = typeof paper.total === 'number' ? paper.total : null;
      const figures = total === null ? null : figuresOf(test, paper, total, { takers: null, cos: [] });
      tiles(doc, [
        ['Marks', `${marks(total)} / ${test.maxMarks}`],
        ['Percentage', figures ? formatPct(figures.pct) : '—'],
        ['Serious warnings', String(paper.proctor?.hard ?? 0)],
        ['Marks off', String(figures?.penalty ?? 0)],
      ]);
      subhead(doc, 'Questions');
      table(
        doc,
        [24, '*', 170, 56],
        ['#', 'Question', 'Answer', 'Marks'],
        paper.paper.map((item, i) => {
          const score = paper.scores?.[String(item._id)];
          return [
            String(i + 1),
            promptOf(item.prompt),
            givenText(item, paper.answers?.[String(item._id)], 'Code') ?? 'Not answered',
            score ? `${score.marks} / ${item.maxMarks}` : `To mark / ${item.maxMarks}`,
          ];
        }),
      );
    }
  }
}

async function writeResults(path: string, test: Test, context: Context): Promise<void> {
  const attempts = await Submission.find(
    { assessmentId: test._id, status: { $in: HANDED_IN } },
    { studentId: 1, attemptNo: 1, status: 1, total: 1 },
  ).lean();
  const rows = [...Map.groupBy(attempts, (attempt) => String(attempt.studentId)).values()].map((mine) => {
    const counted = countedAttempt(mine, test.attemptPolicy);
    return {
      counted,
      shown: counted ?? mine.reduce((a, b) => (b.attemptNo > a.attemptNo ? b : a)),
      tries: mine.length,
    };
  });
  const ranks = rankAll(
    rows.flatMap(({ counted }) => (counted ? [{ id: String(counted._id), total: counted.total }] : [])),
  );
  const people = await peopleOf(rows.map((row) => row.shown.studentId));
  const rankOf = (id: Types.ObjectId) => ranks.get(String(id))?.rank ?? Number.MAX_SAFE_INTEGER;
  rows.sort(
    (a, b) =>
      rankOf(a.shown._id) - rankOf(b.shown._id) ||
      (people.get(String(a.shown.studentId))?.name ?? '').localeCompare(
        people.get(String(b.shown.studentId))?.name ?? '',
      ),
  );

  // M27 (RES-06): a question drawn from a bank differs from person to person, so each place a section draws for has two
  // columns: the question this person was given there, and its marks.
  const places = test.sections.flatMap(({ _id, title, draw }) =>
    Array.from({ length: draw?.count ?? 0 }, (_, n) => ({
      sectionId: String(_id),
      n,
      name: `${title} ${n + 1}`,
      maxMarks: draw?.marksEach,
    })),
  );
  const bold = (value: string) => ({ value, fontWeight: 'bold' as const });
  const header: Row = [
    ...[
      'Rank',
      'Name',
      'Email or ID',
      'Roll no.',
      'Attempts',
      'Attempt',
      'Handed in',
      'Late',
      'Status',
      'Marks',
      'Out of',
    ],
    ...['Percentage', 'Rating', 'Percentile', 'Serious warnings', 'Marks off'],
    ...test.sections.map((section) => section.title),
    ...test.items.map((item, i) => `Q${i + 1} (${item.maxMarks})`),
    ...places.flatMap(({ name, maxMarks }) => [`${name}: question`, `${name} (${maxMarks})`]),
  ].map(bold);
  const data: Row[] = [header];
  // The figures need each question's section, outcomes and marks; its words only when it is named here.
  const read = readOnce(places.length === 0);
  const named = new Map<unknown, string>();
  const nameOf = (prompt: unknown) => {
    const name = named.get(prompt) ?? promptOf(prompt);
    named.set(prompt, name);
    return name;
  };
  for (let at = 0; at < rows.length; at += BATCH) {
    const batch = rows.slice(at, at + BATCH);
    const papers = await withPapers(
      await Submission.find(
        { _id: { $in: batch.map((row) => row.shown._id) } },
        { answers: 0, results: 0, similar: 0, 'proctor.events': 0, 'proctor.snapshots': 0 },
      ).lean(),
      read,
    );
    const byId = new Map(papers.map((paper) => [String(paper._id), paper]));
    for (const { counted, shown, tries } of batch) {
      const paper = byId.get(String(shown._id));
      if (!paper) continue;
      const person = people.get(String(shown.studentId));
      const rank = ranks.get(String(shown._id));
      const figures = counted ? figuresOf(test, paper, counted.total, { takers: null, cos: [] }) : null;
      const bySection = new Map(figures?.sections.map((section) => [section.title, section.marks]));
      const marksOf = (id: Types.ObjectId) => paper.scores?.[String(id)]?.marks ?? null;
      const drawn = Map.groupBy(
        paper.paper.filter((item) => item.bankItemId),
        (item) => String(item.sectionId),
      );
      data.push([
        rank?.rank ?? null,
        person?.name ?? 'Unknown',
        (person && contactOf(person)) || null,
        person?.rollNo ?? null,
        tries,
        shown.attemptNo,
        paper.submittedAt ? formatDateTime(paper.submittedAt) : null,
        paper.late ? 'Late' : null,
        counted ? 'Marked' : 'Still to mark',
        counted?.total ?? null,
        test.maxMarks,
        figures?.pct ?? null,
        figures?.band ?? null,
        rank?.percentile ?? null,
        paper.proctor?.hard ?? 0,
        figures?.penalty ?? null,
        ...test.sections.map((section) => bySection.get(section.title) ?? null),
        ...test.items.map((item) => marksOf(item._id)),
        ...places.flatMap(({ sectionId, n }) => {
          const item = drawn.get(sectionId)?.[n];
          return item ? [nameOf(item.prompt), marksOf(item._id)] : [null, null];
        }),
      ]);
    }
  }

  const stats = await TestStats.findById(test._id, { items: 1 }).lean();
  const coCode = new Map(context.cos.map((co) => [String(co._id), co.code]));
  const questions: Row[] = [
    [
      ...['Question', 'Type', 'Section', 'Outcomes', 'Answered by', 'Correct %', 'Difficulty', 'Discrimination'],
      'Most picked wrong answer',
    ].map(bold),
    ...(stats?.items ?? []).map((item): Row => [
      item.title,
      ITEM_LABEL[item.type],
      item.sectionTitle ?? null,
      item.coIds.flatMap((id) => coCode.get(String(id)) ?? []).join(', ') || null,
      item.n,
      item.correctPct,
      difficultyLabel(item.correctPct),
      item.discrimination ?? null,
      item.wrongPick?.text ? `${item.wrongPick.text} (${item.wrongPick.pct ?? 0}%)` : null,
    ]),
  ];

  await writeXlsxFile([
    {
      sheet: 'Results',
      data,
      stickyRowsCount: 1,
      columns: [
        ...[8, 28, 30, 14, 9, 8, 22, 6, 13, 8, 8, 11, 14, 10, 10, 10].map((width) => ({ width })),
        ...[...test.sections, ...test.items].map(() => ({})),
        ...places.flatMap(() => [{ width: 40 }, {}]),
      ],
    },
    ...(stats
      ? [
          {
            sheet: 'Questions',
            data: questions,
            stickyRowsCount: 1,
            columns: [40, 14, 18, 14, 11, 10, 12, 16, 28].map((width) => ({ width })),
          },
        ]
      : []),
  ]).toFile(path);
}

// --- The job ---

// A certificate's code is given once, the first time one is made for the attempt; setting it leaves the attempt's
// `updatedAt` alone, so its scorecard stays current.
async function certificateCode(paper: Paper): Promise<string> {
  if (paper.certificateCode) return paper.certificateCode;
  await Submission.updateOne(
    { _id: paper._id, certificateCode: null },
    { $set: { certificateCode: codeFromBytes(randomBytes(10)) } },
    { timestamps: false },
  );
  const saved = await Submission.findById(paper._id, { certificateCode: 1 }).lean();
  if (!saved?.certificateCode) throw new Error('The certificate code was not saved.');
  return saved.certificateCode;
}

// Builds the file at `path`; null when what it is made from is gone (or, for a certificate, no longer earns one).
async function build(
  file: Pick<TestFileDoc, 'assessmentId' | 'kind' | 'submissionId' | 'requestedBy'>,
  path: string,
): Promise<Made | null> {
  const test = await readTest(file.assessmentId);
  if (!test) return null;
  const context = await contextOf(test);
  const name = (what: string, ext: string, who?: string) =>
    sanitizeFileName(`${what} - ${test.title}${who ? ` - ${who}` : ''}.${ext}`);
  if (file.kind === 'results_xlsx') {
    await writeResults(path, test, context);
    return { contentType: XLSX_TYPE, fileName: name('Results', 'xlsx'), ownerId: String(file.requestedBy) };
  }
  if (file.kind === 'reports_pdf') {
    await writePdf(path, { size: 'A4', margin: MARGIN, title: `Attempt reports: ${test.title}` }, (doc) =>
      drawReports(doc, test, context),
    );
    return { contentType: 'application/pdf', fileName: name('Reports', 'pdf'), ownerId: String(file.requestedBy) };
  }

  const paper = file.submissionId ? await readPaper(file.submissionId) : null;
  if (!paper || paper.status !== 'graded' || typeof paper.total !== 'number') return null;
  const person = await Membership.findOne(
    { userId: paper.studentId },
    { name: 1, email: 1, rollNo: 1, loginId: 1 },
  ).lean();
  if (!person) return null;
  const stats = test.status === 'results_published' ? await TestStats.findById(test._id, { takers: 1 }).lean() : null;
  const figures = figuresOf(test, paper, paper.total, { takers: stats?.takers ?? null, cos: context.cos });
  const ownerId = String(paper.studentId);

  if (file.kind === 'scorecard') {
    const own = await issuerHere();
    await writePdf(
      path,
      { size: 'A4', margin: MARGIN, title: `Scorecard: ${test.title}`, author: own?.name },
      async (doc) => drawScorecard(doc, { test, context, paper, person, figures, issuer: own }),
    );
    return { contentType: 'application/pdf', fileName: name('Scorecard', 'pdf', person.name), ownerId };
  }

  if (!earnsCertificate(figures.pct, rulesOf(test).certificateFromPct)) return null;
  const code = await certificateCode(paper);
  const own = await issuerHere();
  const owner = await Membership.findOne({ userId: test.createdBy }, { name: 1, departmentId: 1 }).lean();
  const department = owner?.departmentId ? await Department.findById(owner.departmentId, { name: 1 }).lean() : null;
  await writePdf(
    path,
    { size: 'A4', layout: 'landscape', margin: 0, title: `Certificate: ${test.title}`, author: own?.name },
    async (doc) =>
      drawCertificate(doc, {
        heading: 'Certificate of achievement',
        name: person.name,
        sentence: achievement({ test, context, figures, takenOn: paper.submittedAt ?? paper.startedAt }),
        signer: {
          name: owner?.name ?? own?.name ?? BRAND.product,
          line: department ? `Department of ${department.name}` : (own?.name ?? BRAND.product),
        },
        code,
        issuer: own,
      }),
  );
  return { contentType: 'application/pdf', fileName: name('Certificate', 'pdf', person.name), ownerId };
}

// Whose scorecard or certificate it is: the workspace's own with the add-on (M25), else ours.
async function issuerHere(): Promise<Issuer | null> {
  const workspace = await Workspace.findById(await workspaceInScope(), {
    name: 1,
    slug: 1,
    domain: 1,
    brand: 1,
    modules: 1,
  }).lean();
  return workspace ? issuerOf(workspace) : null;
}

// `compute/makeTestFile` (TP-12). Only the request it was queued for may finish it: when the file was asked for
// again meanwhile, the newer job makes it and this one's object is deleted. On its last try a failure marks the file
// failed, so its page offers to try again.
export async function makeTestFile({ fileId }: MakeTestFileJob, lastTry: boolean): Promise<void> {
  const file = await TestFile.findById(fileId).lean();
  if (!file || file.status !== 'making') return;
  const mine = { _id: file._id, requestedAt: file.requestedAt };
  const dir = await mkdtemp(join(tmpdir(), 'lms-test-file-'));
  try {
    const path = join(dir, 'file');
    const made = await build(file, path);
    if (!made) {
      await TestFile.updateOne(mine, { $set: { status: 'failed' } });
      return;
    }
    const key = buildKey(
      await workspaceInScope(),
      'test-file',
      String(file.assessmentId),
      made.ownerId,
      crypto.randomUUID(),
      made.contentType,
    );
    await uploadFromFile(key, path, made.contentType);
    const before = await TestFile.findOneAndUpdate(mine, {
      $set: { status: 'ready', key, fileName: made.fileName, madeAt: new Date() },
    }).lean();
    await deleteObjects(before ? (before.key ? [before.key] : []) : [key]);
    log.info('test file made', { fileId, kind: file.kind, current: Boolean(before) });
  } catch (error) {
    if (lastTry) await TestFile.updateOne(mine, { $set: { status: 'failed' } });
    throw error;
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
