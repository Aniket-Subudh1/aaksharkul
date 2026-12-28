import { describe, expect, it } from 'vitest';
import {
  buildKey,
  extFor,
  filesToDelete,
  fileUuid,
  frameAtSec,
  frameKeyOf,
  lessonTitle,
  parseKey,
  sanitizeFileName,
  videoKeysOf,
} from './uploads';

const ctx = '507f1f77bcf86cd799439011';
const uid = '507f191e810c19729de860ea';
const ws = '6b22cfebb9ae413251542c9a';

describe('uploads', () => {
  it('takes the extension from the content type', () => {
    expect(extFor('video/mp4')).toBe('mp4');
    expect(extFor('application/pdf')).toBe('pdf');
    expect(() => extFor('text/html')).toThrow();
  });

  it('builds <workspace>/<purpose>/<context>/<user>/<uuid>.<ext>', () => {
    expect(buildKey(ws, 'lesson-video', ctx, uid, 'abc-123', 'video/mp4')).toBe(
      `${ws}/lesson-video/${ctx}/${uid}/abc-123.mp4`,
    );
  });

  it('parses a key and its frame back into workspace, purpose, context and user', () => {
    const owner = { workspaceId: ws, purpose: 'lesson-video', contextId: ctx, userId: uid };
    expect(parseKey(`${ws}/lesson-video/${ctx}/${uid}/abc-123.mp4`)).toEqual(owner);
    expect(parseKey(`${ws}/lesson-video/${ctx}/${uid}/abc-123-frame.jpg`)).toEqual(owner);
    expect(parseKey(`${ws}/lesson-thumb/${ctx}/${uid}/abc-123.jpg`)).toEqual({ ...owner, purpose: 'lesson-thumb' });
  });

  it.each([
    ['Greetings and introductions.mp4', 'Greetings and introductions'],
    ['02_past_tense  (final).PDF', '02 past tense (final)'],
    ['Chapter 1.2 notes.pdf', 'Chapter 1.2 notes'],
    ['Version 2.5 intro', 'Version 2.5 intro'],
    ['.mp4', 'Lesson'],
    [`${'a'.repeat(200)}.mp4`, 'a'.repeat(160)],
  ])('names a lesson after its file: %s', (file, title) => expect(lessonTitle(file)).toBe(title));

  it('names the frame beside the original and finds the upload id', () => {
    const key = `lesson-video/${ctx}/${uid}/abc-123.webm`;
    expect(frameKeyOf(key)).toBe(`lesson-video/${ctx}/${uid}/abc-123-frame.jpg`);
    expect(videoKeysOf(frameKeyOf(key))).toContain(key);
    expect(videoKeysOf(frameKeyOf(key.replace('webm', 'mp4')))).toContain(key.replace('webm', 'mp4'));
    expect(fileUuid(key)).toBe('abc-123');
    expect(extFor('image/webp')).toBe('webp');
  });

  it.each([
    [1, 0],
    [2, 1],
    [5, 1],
    [60, 6],
    [7200, 720],
  ])('takes the frame of a %i s video at %i s', (duration, at) => {
    expect(frameAtSec(duration)).toBe(at);
  });

  it.each([
    'not-a-key',
    `lesson-doc/${ctx}/${uid}/a.pdf`,
    `${ws}/unknown/${ctx}/${uid}/a.pdf`,
    `${ws}/lesson-doc/${ctx}/${uid}/../a.pdf`,
    `${ws}/lesson-doc/${ctx}/${uid}/a/b.pdf`,
    `${ws}/lesson-doc/${ctx}/${uid}`,
  ])('rejects %s', (key) => {
    expect(parseKey(key)).toBeNull();
  });

  it('removes traversal and reserved characters from a file name', () => {
    expect(sanitizeFileName('../../etc/passwd')).toBe('etcpasswd');
    expect(sanitizeFileName('Week\t1:  "intro"?.pdf')).toBe('Week 1 intro.pdf');
  });

  it('keeps the extension when shortening a 300-character name to 120', () => {
    const sanitized = sanitizeFileName(`${'a'.repeat(300)}.pdf`);
    expect(sanitized).toHaveLength(120);
    expect(sanitized.endsWith('.pdf')).toBe(true);
  });

  // M23 (INS-02).
  it.each([
    ['another lesson plays the video', ['A.mp4', 'A-frame.jpg', 'T.jpg'], ['A.mp4'], ['T.jpg']],
    ['no lesson holds any of it', ['A.mp4', 'A-frame.jpg'], [], ['A.mp4', 'A-frame.jpg']],
    ["the same notes are another batch's", ['N.pdf'], ['N.pdf'], []],
    ['only the frame is still named', ['A.mp4'], ['A-frame.jpg'], []],
    ['another lesson holds another file', ['A.mp4'], ['B.mp4'], ['A.mp4']],
    ['a file let go twice', ['N.pdf', 'N.pdf'], [], ['N.pdf']],
  ])('lets go of files when %s', (_, released, held, gone) => {
    const key = (name: string) => `${ws}/lesson-video/${ctx}/${uid}/${name}`;
    expect(filesToDelete(released.map(key), held.map(key))).toEqual(gone.map(key));
  });
});
