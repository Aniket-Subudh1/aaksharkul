import { beforeAll, describe, expect, it } from 'vitest';
import { GET } from '@/app/api/exports/course-progress/route';
import { db } from '@/lib/db';
import { AuditLog } from '@/lib/models/audit-log';
import { Enrollment } from '@/lib/models/enrollment';
import { Lesson } from '@/lib/models/lesson';
import { LessonProgress } from '@/lib/models/lesson-progress';
import { Offering } from '@/lib/models/offering';
import { Workspace } from '@/lib/models/workspace';
import { enroll, makeOffering, makeUser, newId, signInAs, TEST_WORKSPACE_ID } from '../factories';

const NOT_FOUND = 'NEXT_HTTP_ERROR_FALLBACK;404';
const download = (offeringId: string) =>
  GET(new Request(`http://localhost:3000/api/exports/course-progress?offeringId=${offeringId}`));

beforeAll(async () => {
  await db();
});

// M20 T10 (SMP-09).
describe('/api/exports/course-progress', () => {
  it('gives the course’s staff every student and how far each got, and audits it', async () => {
    const teacher = await makeUser({ presets: ['teacher'] });
    const riya = await makeUser({ presets: ['student'], name: 'Riya Patel', email: `riya.${Date.now()}@example.com` });
    const asha = await makeUser({ presets: ['student'], name: 'Asha Rao' });
    const offering = await makeOffering({ facultyIds: [teacher._id], status: 'active', title: 'Spoken English' });
    const moduleId = newId();
    await Offering.updateOne(
      { _id: offering._id },
      { $push: { modules: { _id: moduleId, title: 'Module 1', order: 0 } } },
    );
    const steps = await Lesson.insertMany(
      [0, 1, 2, 3].map((order) => ({
        offeringId: offering._id,
        moduleId,
        order,
        kind: 'link',
        title: `Step ${order}`,
        url: 'https://example.com',
        published: true,
      })),
    );
    await enroll(offering._id, riya._id);
    await enroll(offering._id, asha._id, 'dropped');
    // Mongoose keeps `createdAt` as it was written: the day she joined is set through the driver.
    await Enrollment.collection.updateOne(
      { offeringId: offering._id, studentId: riya._id },
      { $set: { createdAt: new Date('2027-01-05T18:40:00Z') } },
    );
    await LessonProgress.insertMany(
      steps.slice(0, 3).map((step) => ({
        lessonId: step._id,
        offeringId: offering._id,
        studentId: riya._id,
        completedAt: new Date('2027-01-20T04:00:00Z'),
        progressPct: 100,
      })),
    );
    await signInAs(teacher);
    const answer = await download(String(offering._id));
    expect(answer.status).toBe(200);
    expect(answer.headers.get('Content-Disposition')).toBe('attachment; filename="progress-spoken-english.csv"');
    const lines = (await answer.text()).split('\r\n');
    expect(lines[0]).toBe(
      'name,email,rollno,status,joined_on,steps_done,steps_total,progress_pct,completed_on,last_active',
    );
    expect(lines[1]).toMatch(/^Asha Rao,[^,]*,[^,]*,dropped,\d{4}-\d{2}-\d{2},0,4,0,,$/);
    expect(lines[2]).toMatch(
      new RegExp(`^Riya Patel,${riya.email},[^,]*,active,2027-01-06,3,4,75,,\\d{4}-\\d{2}-\\d{2}$`),
    );
    expect(
      await AuditLog.findOne({ action: 'enrollment.exported', offeringId: String(offering._id) }).lean(),
    ).toMatchObject({
      after: { rows: 2 },
    });
  });

  it('leaves out the roll number without the academic structure, and is nothing for a learner or a stranger', async () => {
    const stored = (await Workspace.findById(TEST_WORKSPACE_ID, { modules: 1 }).lean())?.modules ?? [];
    const teacher = await makeUser({ presets: ['teacher'] });
    const student = await makeUser({ presets: ['student'] });
    const offering = await makeOffering({ facultyIds: [teacher._id], status: 'active' });
    await enroll(offering._id, student._id);
    await signInAs(teacher);
    await Workspace.updateOne(
      { _id: TEST_WORKSPACE_ID },
      { $set: { modules: stored.filter((k) => k !== 'structure') } },
    );
    expect((await (await download(String(offering._id))).text()).split('\r\n')[0]).toBe(
      'name,email,status,joined_on,steps_done,steps_total,progress_pct,completed_on,last_active',
    );
    await Workspace.updateOne({ _id: TEST_WORKSPACE_ID }, { $set: { modules: stored } });
    await signInAs(student);
    expect((await download(String(offering._id))).status).toBe(404);
    await signInAs(await makeUser({ presets: ['teacher'] }));
    await expect(download(String(offering._id))).rejects.toThrow(NOT_FOUND);
  });
});
