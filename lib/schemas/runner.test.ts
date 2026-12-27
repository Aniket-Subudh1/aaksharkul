import { describe, expect, it } from 'vitest';
import { programReply, runProgram } from './runner';

const program = {
  language: 'c',
  source: 'int main(void) { return 0; }',
  timeLimitSec: 2,
  memoryKb: 128_000,
  inputs: ['1 2\n', ''],
  urgency: 'now',
};

describe('runProgram', () => {
  it('takes a program and the inputs of its tests', () => {
    expect(runProgram.safeParse(program).success).toBe(true);
  });

  it.each([
    ['an expected output', { ...program, expected: ['3\n'] }],
    ['an expected output beside each input', { ...program, inputs: [{ input: '1 2\n', expected: '3\n' }] }],
    ['a language it does not have', { ...program, language: 'ruby' }],
    ['a source over 64,000 characters', { ...program, source: 'x'.repeat(64_001) }],
    ['sixteen tests', { ...program, inputs: Array.from({ length: 16 }, () => '') }],
    ['no test', { ...program, inputs: [] }],
    ['an input over 8,000 characters', { ...program, inputs: ['x'.repeat(8_001)] }],
    ['eleven seconds', { ...program, timeLimitSec: 11 }],
    ['more memory than a question may set', { ...program, memoryKb: 512_001 }],
    ['no urgency', { ...program, urgency: undefined }],
  ])('refuses %s', (_, input) => {
    expect(runProgram.safeParse(input).success).toBe(false);
  });
});

describe('programReply', () => {
  it.each([
    [
      {
        compile: { ok: true, output: '' },
        runs: [{ status: 'accepted', stdout: '3\n', stderr: '', timeMs: 1, memoryKb: 900 }],
      },
    ],
    [{ compile: { ok: false, output: 'main.c:1: error' }, runs: [] }],
    [{ busy: true, retryAfterMs: 500 }],
    [{ fault: 'the sandbox did not answer' }],
  ])('reads %j', (reply) => {
    expect(programReply.safeParse(reply).success).toBe(true);
  });

  it.each([
    [
      {
        compile: { ok: true, output: '' },
        runs: [{ status: 'wrong_answer', stdout: '', stderr: '', timeMs: 1, memoryKb: 1 }],
      },
    ],
    [{ busy: true }],
    [{}],
  ])('refuses %j', (reply) => {
    expect(programReply.safeParse(reply).success).toBe(false);
  });
});
