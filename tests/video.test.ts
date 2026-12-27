// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { renderMarkdown } from '../src/lib/markdown';
import { htmlToMarkdown } from '../src/lib/htmlToMarkdown';
import { pastedHtmlToMarkdown } from '../src/lib/clipboard';
import { fileIdsOf } from '../src/lib/files';
import { titleFrom } from '../src/lib/notes';
import { clipTooBig, parseTime, parseVideo, timeLabel, timeLink, timeMd, videoHtml, videoMd, videosAsLinks, videoUrl } from '../src/lib/video';
import { playerPage } from '../azure/functions/src/player';

const YT = 'https://www.youtube.com/watch?v=aircAruvnKk';
const roundTrip = (md: string) => {
  const d = document.createElement('div');
  d.innerHTML = renderMarkdown(md, { editable: true });
  return htmlToMarkdown(d).trim();
};

describe('video links', () => {
  it('knows the ways YouTube and Vimeo write a link', () => {
    for (const u of [YT, 'https://youtu.be/aircAruvnKk?si=abc', 'https://m.youtube.com/watch?app=desktop&v=aircAruvnKk', 'https://www.youtube.com/embed/aircAruvnKk', 'https://www.youtube.com/live/aircAruvnKk']) expect(parseVideo(u)?.key).toBe('yt:aircAruvnKk');
    expect(parseVideo('https://www.youtube.com/shorts/aircAruvnKk')).toMatchObject({ tall: true });
    expect(parseVideo('https://vimeo.com/76979871')).toMatchObject({ kind: 'vm', id: '76979871' });
    expect(parseVideo('https://player.vimeo.com/video/76979871?h=8272103f6e')).toMatchObject({ id: '76979871', hash: '8272103f6e' });
    expect(videoUrl(parseVideo('https://vimeo.com/76979871/8272103f6e#t=1m5s')!)).toBe('https://vimeo.com/76979871/8272103f6e#t=65s');
  });
  it('leaves everything else alone', () => {
    for (const u of ['https://www.youtube.com/@3blue1brown', 'https://example.com/youtube.com/watch?v=aircAruvnKk', 'https://vimeo.com/features', 'file:b_picture', 'javascript:alert(1)//youtu.be/aircAruvnKk', `${YT} and text`, '']) expect(parseVideo(u)).toBeNull();
  });
  it('reads and writes times', () => {
    expect(['90', '90s', '1:30', '1m30s'].map(parseTime)).toEqual([90, 90, 90, 90]);
    expect(parseTime('1:02:03')).toBe(3723);
    expect(parseTime('soon')).toBeNaN();
    expect([5, 90, 3723].map(timeLabel)).toEqual(['0:05', '1:30', '1:02:03']);
    expect(parseVideo(`${YT}&t=1m30s`)?.t).toBe(90);
  });
  it('timestamps point to the video they came from', () => {
    for (const v of [parseVideo(YT)!, parseVideo('https://vimeo.com/76979871')!, parseVideo('file:b_clip1', 'video/mp4')!]) {
      const href = /\((.*)\)$/.exec(timeMd(v, 83.7))![1];
      expect(timeLink(href)).toEqual({ key: v.key, t: 83 });
      expect(timeLink(/\((.*)\)$/.exec(timeMd(v, 0))![1])).toEqual({ key: v.key, t: 0 });
    }
    expect(timeLink(YT)).toBeNull();
  });
  it('limits own clips only', () => {
    expect(clipTooBig({ type: 'video/mp4', size: 26 * 1024 * 1024 })).toBe(true);
    expect(clipTooBig({ type: 'video/mp4', size: 24 * 1024 * 1024 })).toBe(false);
    expect(clipTooBig({ type: 'application/pdf', size: 260 * 1024 * 1024 })).toBe(false);
  });
});

describe('videos in Markdown', () => {
  it('survive the editor', () => {
    for (const md of [
      `![Neural networks](${YT}&t=90s)`,
      '![Talk](https://vimeo.com/76979871#t=5s "poster=https://i.vimeocdn.com/video/1_640?r=pad")',
      '![My clip](file:b_clip1 "video/quicktime poster=file:b_post1")',
      `Before\n\n![A](${YT})\n\nSee [1:30](https://youtu.be/aircAruvnKk?t=90) and [0:05](file:b_clip1#t=5)`,
      '![picture](file:b_pic1)',
    ])
      expect(roundTrip(md)).toBe(md);
  });
  it('is a video on its own line, right below text too, and a link inside a line', () => {
    expect(renderMarkdown(`Text\n![A](${YT})\nmore`)).toMatch(/<p>Text<\/p>\s*<div class="vid-block"[\s\S]*<\/div><p>more<\/p>/);
    expect(renderMarkdown(`see ![A](${YT}) here`)).toContain(`<a href="${YT}"`);
    expect(renderMarkdown(`Text\n![A](https://example.com/a.png)\nmore`)).toContain('<img class="note-img"');
  });
  it('escapes titles', () => {
    const html = videoHtml({ ...parseVideo(YT)!, title: '"><img src=x onerror=alert(1)>' }, (s) => s, true);
    expect(html).not.toContain('<img src=x');
    expect(videoMd({ ...parseVideo(YT)!, title: 'a [b] | c\nd' })).toBe(`![a b c d](${YT})`);
  });
  it('is copied without its buttons and pasted back as the same video', async () => {
    const v = parseVideo('file:b_clip1', 'video/mp4 poster=file:b_post1', 'Clip')!;
    expect(await pastedHtmlToMarkdown(`<p>a</p>${videoHtml(v, (s) => `/api/files/${s.slice(5)}`, false)}`)).toBe(`a\n\n${videoMd(v)}\n`);
  });
  it('keeps the files of a clip, and leaves the app as a link', () => {
    const md = '![My clip](file:b_clip1 "video/mp4 poster=file:b_post1")';
    expect([...fileIdsOf({ items: [{ content: md }] })].sort()).toEqual(['b_clip1', 'b_post1']);
    expect(videosAsLinks(`${md}\n![A](${YT})\n![p](file:b_pic1)`)).toBe(`My clip (video clip, in MyStudy)\n[A](${YT})\n![p](file:b_pic1)`);
    expect(videosAsLinks('at [0:05](file:b_clip1#t=5)')).toBe('at 0:05');
    expect(titleFrom(`![A](${YT})\nNotes on it`)).toBe('Notes on it');
  });
});

describe('player page of the sync backend', () => {
  it('shows YouTube’s player for a real id only', () => {
    expect(playerPage('aircAruvnKk', '90').body).toContain('/embed/aircAruvnKk?enablejsapi=1&autoplay=1&playsinline=1&rel=0&start=90');
    expect(playerPage('"><script>x', '').status).toBe(400);
    expect(playerPage('aircAruvnKk', "1'+alert(1)+'").body).not.toContain('alert');
  });
});
