import { describe, expect, it } from 'vitest';
import { dayItems, reminderWindows } from './reminders';

const ist = (local: string) => new Date(`${local}:00+05:30`);

describe('reminderWindows', () => {
  const start = ist('2027-01-11T18:00');
  const soon = (now: Date) => {
    const { after, upTo } = reminderWindows(now).classes;
    return start > after && start <= upTo;
  };
  it.each([
    ['09:00', false],
    ['17:44', false],
    ['17:45', true],
    // Scheduled ten minutes ahead: told at the next check.
    ['17:50', true],
    ['17:59', true],
    ['18:00', false],
    ['18:05', false],
  ])('a class at 18:00, checked at %s: %s', (at, told) => {
    expect(soon(ist(`2027-01-11T${at}`))).toBe(told);
  });

  const opens = ist('2027-01-11T10:00');
  const opened = (now: Date) => {
    const { after, upTo } = reminderWindows(now).tests;
    return opens > after && opens <= upTo;
  };
  it.each([
    ['09:59', false],
    ['10:00', true],
    ['10:59', true],
    ['11:00', false],
  ])('a test that opens at 10:00, checked at %s: %s', (at, told) => {
    expect(opened(ist(`2027-01-11T${at}`))).toBe(told);
  });
});

describe('dayItems', () => {
  const day = '2027-01-11';
  const at = (local: string) => ist(local);
  const test = (id: string, opensAt: string, closesAt: string, announced = false) => ({
    id,
    title: id,
    opensAt: at(opensAt),
    closesAt: at(closesAt),
    announced,
  });

  it('takes the classes that start on the day in India', () => {
    const classes = [
      { id: 'evening', title: 'Rotational motion', startsAt: at('2027-01-11T18:00') },
      { id: 'after midnight', title: 'Next day', startsAt: at('2027-01-12T00:10') },
      { id: 'the day before', title: 'Last night', startsAt: at('2027-01-10T23:59') },
    ];
    expect(dayItems(day, classes, [])).toEqual([
      { kind: 'class', id: 'evening', title: 'Rotational motion', from: at('2027-01-11T18:00'), to: null },
    ]);
  });

  it('takes a test once, with the times of it that fall on the day', () => {
    const items = dayItems(
      day,
      [],
      [
        test('whole', '2027-01-11T10:00', '2027-01-11T13:00'),
        test('closes', '2027-01-04T09:00', '2027-01-11T23:59'),
        test('opens', '2027-01-11T08:00', '2027-01-15T08:00'),
        test('open all along', '2027-01-10T08:00', '2027-01-12T08:00'),
        test('later', '2027-01-12T08:00', '2027-01-12T09:00'),
      ],
    );
    expect(items.map(({ id, from, to }) => [id, from, to])).toEqual([
      ['opens', at('2027-01-11T08:00'), null],
      ['whole', at('2027-01-11T10:00'), at('2027-01-11T13:00')],
      ['closes', null, at('2027-01-11T23:59')],
    ]);
  });

  it('leaves out a test whose opening was told the evening before, and still says when one closes', () => {
    const items = dayItems(
      day,
      [],
      [
        test('told', '2027-01-11T10:00', '2027-01-11T13:00', true),
        test('told last week', '2027-01-04T09:00', '2027-01-11T23:59', true),
      ],
    );
    expect(items.map((item) => item.id)).toEqual(['told last week']);
  });

  it('puts classes and tests in the order of the day, and is empty on an empty day', () => {
    const items = dayItems(
      day,
      [{ id: 'class', title: 'c', startsAt: at('2027-01-11T11:00') }],
      [test('noon', '2027-01-11T12:00', '2027-01-11T13:00'), test('ten', '2027-01-11T10:00', '2027-01-11T20:00')],
    );
    expect(items.map((item) => item.id)).toEqual(['ten', 'class', 'noon']);
    expect(dayItems(day, [], [])).toEqual([]);
  });
});
