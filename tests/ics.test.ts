import { describe, expect, it } from 'vitest';
import { readIcs } from '../src/lib/ics';
import { newNames, tidy } from '../src/lib/fileNames';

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
    { id: 'a', title: 'VL_03-Trees_final.pdf', label: 'Lecture 3', topic: 'Trees' },
    { id: 'b', title: 'trees handwritten (1).pdf', label: 'Lecture 3', topic: 'Trees' },
    { id: 'c', title: 'blatt4.pdf', label: 'Sheet 4' },
    { id: 'd', title: 'Reading_list.pdf' },
  ];
  it('tidies up', () => {
    expect(tidy('VL_03-Trees_final')).toBe('VL 03-Trees');
    expect([...newNames(files, { how: 'both', tidy: true }).values()]).toEqual(['VL 03-Trees.pdf', 'trees handwritten.pdf', 'Reading list.pdf']);
  });
  it('called like their lecture, always with its number', () => {
    expect([...newNames(files, { how: 'both', pad: true }).values()]).toEqual(['Lecture 03 Trees.pdf', 'Lecture 03 Trees, handwritten.pdf', 'Sheet 04.pdf', 'Reading list.pdf']);
    expect([...newNames(files, { how: 'topic' }).values()].slice(0, 2)).toEqual(['Trees, Lecture 3.pdf', 'Trees, Lecture 3, handwritten.pdf']);
    expect(newNames(files, { how: 'plain' }).get('a')).toBe('Lecture 3.pdf');
    const twice = [{ id: 'x', title: 'a.pdf', label: 'Lecture 1' }, { id: 'y', title: 'b.pdf', label: 'Lecture 1' }];
    expect([...newNames(twice, { how: 'both' }).values()]).toEqual(['Lecture 1.pdf', 'Lecture 1, part 2.pdf']);
  });
});
