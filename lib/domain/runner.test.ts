import { describe, expect, it } from 'vitest';
import { RUNNER_LANGUAGES } from '@/lib/schemas/runner';
import { LANGUAGES, MAX_OPEN, admits, benchSize, nextOpen, outcomeOf, runLimits, testCommand } from './runner';

describe('LANGUAGES', () => {
  it('has a row for every language of the contract, and compiles only C, C++ and Java', () => {
    expect(Object.keys(LANGUAGES)).toEqual([...RUNNER_LANGUAGES]);
    expect(RUNNER_LANGUAGES.filter((key) => LANGUAGES[key].compile)).toEqual(['c', 'cpp', 'java']);
  });

  it('gives Java its heap as the question set it', () => {
    expect(LANGUAGES.java.run(128_000)).toContain('-Xmx128000k');
  });
});

describe('testCommand', () => {
  it('feeds a program its test on standard input', () => {
    expect(testCommand('python', 'print(input())', 64_000, '5\n')).toEqual({
      args: ['/usr/bin/python3', 'main.py'],
      stdin: '5\n',
    });
  });

  it("gives SQL the test's tables and then the query, with a space before it", () => {
    const { args, stdin } = testCommand('sql', '.shell id', 64_000, 'CREATE TABLE t(a);');
    expect(args.slice(-2)).toEqual(['CREATE TABLE t(a);', ' .shell id']);
    expect(args.slice(0, 2)).toEqual(['/usr/bin/sqlite3', '-safe']);
    expect(stdin).toBe('');
  });
});

describe('runLimits', () => {
  it.each([
    // language, seconds, memory KB → processor ms, clock ms, memory KB, processes
    ['c', 2, 128_000, 2_000, 5_000, 128_000, 16],
    ['cpp', 1, 64_000, 1_000, 3_000, 64_000, 16],
    ['java', 2, 128_000, 2_000, 5_000, 256_000, 64],
    ['java', 10, 512_000, 10_000, 21_000, 640_000, 64],
    ['javascript', 3, 256_000, 3_000, 7_000, 320_000, 32],
    ['python', 5, 64_000, 5_000, 11_000, 64_000, 16],
    ['sql', 1, 64_000, 1_000, 3_000, 64_000, 4],
  ] as const)('%s, %i s, %i KB', (language, seconds, memoryKb, cpuMs, clockMs, heldKb, processes) => {
    expect(runLimits(language, seconds, memoryKb)).toEqual({ cpuMs, clockMs, memoryKb: heldKb, processes });
  });

  it('never asks for more than a seat holds', () => {
    for (const language of RUNNER_LANGUAGES)
      expect(runLimits(language, 10, 512_000).memoryKb).toBeLessThanOrEqual(640_000);
  });
});

describe('outcomeOf', () => {
  it.each([
    ['Accepted', 'accepted'],
    ['Time Limit Exceeded', 'time_limit'],
    ['Memory Limit Exceeded', 'runtime_error'],
    ['Output Limit Exceeded', 'runtime_error'],
    ['Nonzero Exit Status', 'runtime_error'],
    ['Signalled', 'runtime_error'],
    ['Dangerous Syscall', 'runtime_error'],
    ['File Error', 'fault'],
    ['Internal Error', 'fault'],
    ['', 'fault'],
    ['accepted', 'fault'],
  ])('%s → %s', (sandbox, outcome) => {
    expect(outcomeOf(sandbox)).toBe(outcome);
  });
});

describe('benchSize', () => {
  it('makes bench 0 small and the others full, 640,000 KB a seat and 256 MiB for the sandbox', () => {
    // 2 × 640,000 KB = 1,280,000 KB = 1,250 MiB; 4 × 640,000 KB = 2,500 MiB.
    expect(benchSize(0)).toEqual({ seats: 2, vcpu: 2, memoryMib: 1_506, diskMb: 2000 });
    expect(benchSize(1)).toEqual({ seats: 4, vcpu: 4, memoryMib: 2_756, diskMb: 2000 });
    expect(benchSize(63)).toEqual(benchSize(1));
  });
});

describe('admits', () => {
  it.each([
    // in hand, seats, urgency → taken?
    [0, 4, 'now', true],
    [3, 4, 'now', true],
    [4, 4, 'now', false],
    [2, 4, 'later', true],
    [3, 4, 'later', false],
    [0, 2, 'later', true],
    [1, 2, 'later', false],
    [1, 2, 'now', true],
    [2, 2, 'now', false],
  ] as const)('%i in hand of %i, %s → %s', (inHand, seats, urgency, taken) => {
    expect(admits(inHand, seats, urgency)).toBe(taken);
  });
});

describe('nextOpen', () => {
  it.each([
    // open, asked, refused, quiet seconds → open next
    [1, 10, 0, 0, 1], // nothing refused
    [1, 10, 5, 0, 2], // half refused: half as many again, at least one more
    [8, 100, 50, 0, 12], // 8 + ⌈8 × 50 ÷ 100⌉
    [8, 100, 1, 0, 9], // ⌈8 × 1 ÷ 100⌉ = 1
    [60, 100, 100, 0, MAX_OPEN], // 60 + 60, stopped at the most
    [12, 0, 0, 30, 11], // one fewer for every 30 quiet seconds
    [12, 0, 0, 29, 12],
    [12, 0, 0, 95, 9],
    [1, 0, 0, 300, 1], // never below one
    [3, 0, 0, 600, 1],
  ])('%i open, %i asked, %i refused, quiet %i s → %i', (open, asked, refused, quiet, next) => {
    expect(nextOpen(open, asked, refused, quiet)).toBe(next);
  });
});
