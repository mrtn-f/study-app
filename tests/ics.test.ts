import { describe, expect, it } from 'vitest';
import { readIcs } from '../src/lib/ics';
import { about, newNames, tidy } from '../src/lib/fileNames';

const NOW = new Date(2026, 9, 1).getTime();
const cal = (...events: string[][]) => ['BEGIN:VCALENDAR', ...events.flatMap((e) => ['BEGIN:VEVENT', ...e, 'END:VEVENT']), 'END:VCALENDAR'].join('\r\n');

describe('a calendar file', () => {
  it('puts appointments of one name together', () => {
    const r = readIcs(cal(['SUMMARY:Linear Algebra VO', 'DTSTART;TZID=Europe/Berlin:20261012T101500'], ['SUMMARY:Linear Algebra VO', 'DTSTART;TZID="Europe/Berlin":20261019T101500'], ['SUMMARY:Holiday\\, all day', 'DTSTART;VALUE=DATE:20261101']), NOW);
    expect(r).toEqual([{ name: 'Linear Algebra VO', dates: [{ date: '2026-10-12', time: '10:15' }, { date: '2026-10-19', time: '10:15' }] }, { name: 'Holiday, all day', dates: [{ date: '2026-11-01' }] }]);
  });
  it('writes out repetitions, without the ones that were cancelled or moved', () => {
    const [e] = readIcs(cal(
      ['UID:1', 'SUMMARY:Lecture', 'DTSTART:20261012T100000', 'RRULE:FREQ=WEEKLY;BYDAY=MO,WE;COUNT=6', 'EXDATE:20261014T100000'],
      ['UID:1', 'SUMMARY:Lecture', 'RECURRENCE-ID:20261019T100000', 'DTSTART:20261020T120000'],
    ), NOW);
    expect(e.dates.map((x) => x.date)).toEqual(['2026-10-12', '2026-10-20', '2026-10-21', '2026-10-26', '2026-10-28']);
    expect(e.dates[1].time).toBe('12:00');
  });
  it('a last day, two weeks between, folded lines, alarms and cancelled ones', () => {
    const r = readIcs(cal(
      ['SUMMARY:A long', '  name', 'DTSTART:20261012T100000', 'RRULE:FREQ=WEEKLY;INTERVAL=2;UNTIL=20261109', 'BEGIN:VALARM', 'SUMMARY:No', 'END:VALARM'],
      ['SUMMARY:Gone', 'STATUS:CANCELLED', 'DTSTART:20261012T100000'],
    ), NOW);
    expect(r).toEqual([{ name: 'A long name', dates: ['2026-10-12', '2026-10-26', '2026-11-09'].map((date) => ({ date, time: '10:00' })) }]);
  });
  it('an endless one stops after a year; no calendar gives nothing', () => {
    expect(readIcs(cal(['SUMMARY:X', 'DTSTART:20261012T100000', 'RRULE:FREQ=DAILY']), NOW)[0].dates.length).toBeLessThanOrEqual(400);
    expect(readIcs('hello', NOW)).toEqual([]);
  });
});

describe('names for files', () => {
  const files = [
    { id: 'a', title: 'VL_03-Trees_final.pdf', no: 3, word: 'Lecture' },
    { id: 'b', title: '03b heaps (1).pdf', no: 3, word: 'Lecture' },
    { id: 'c', title: 'blatt4.pdf', no: 4, word: 'Sheet' },
    { id: 'd', title: 'Reading list.pdf', word: 'Lecture' },
  ];
  it('tidies up', () => {
    expect(tidy('VL_03-Trees_final')).toBe('VL 03-Trees');
    expect(about('VL_03-Trees_final')).toBe('Trees');
    expect(about('blatt4')).toBe('');
  });
  it('in front of the old name, or as a new one', () => {
    expect([...newNames(files, { mode: 'front', pad: true }).values()]).toEqual(['Lecture 03 Trees.pdf', 'Lecture 03 b heaps.pdf', 'Sheet 04.pdf']);
    expect([...newNames(files, { mode: 'new' }).values()]).toEqual(['Lecture 3.pdf', 'Lecture 3, part 2.pdf', 'Sheet 4.pdf']);
    expect(newNames(files, { mode: 'new' }).has('d')).toBe(false);
  });
});
