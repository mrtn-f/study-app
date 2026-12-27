import { randomBytes } from 'node:crypto';

/*
 * The page around YouTube's player for the iPad / iPhone app. YouTube only plays inside a page that says who it is
 * (the Referer header); the app's own pages (capacitor://) can't, a page from this server does. It holds nothing but
 * YouTube's player in a frame and passes the messages between the app and the player on (src/lib/videoPlayer.ts). The
 * video streams from YouTube straight to the device, none of it comes through here. Needs no key: it shows public
 * YouTube videos only and knows nothing about the user's data.
 */
export function playerPage(v: string, t: string): { status: number; body: string; headers: Record<string, string> } {
  if (!/^[\w-]{11}$/.test(v)) return { status: 400, body: 'bad video id', headers: { 'Content-Type': 'text/plain' } };
  const start = /^\d{1,6}$/.test(t) ? `&start=${Number(t)}` : '';
  const nonce = randomBytes(16).toString('base64');
  const yt = 'https://www.youtube-nocookie.com';
  const body = `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Video</title>
<style nonce="${nonce}">html,body{margin:0;height:100%;background:#000;overflow:hidden}iframe{display:block;width:100%;height:100%;border:0}</style></head>
<body><iframe id="p" referrerpolicy="strict-origin-when-cross-origin" allow="autoplay; encrypted-media; picture-in-picture; fullscreen" allowfullscreen></iframe>
<script nonce="${nonce}">
var p = document.getElementById('p'), yt = '${yt}';
p.src = yt + '/embed/${v}?enablejsapi=1&autoplay=1&playsinline=1&rel=0${start}&origin=' + encodeURIComponent(location.origin);
addEventListener('message', function (e) {
  if (e.source === p.contentWindow) { if (e.origin === yt) parent.postMessage(e.data, '*'); }
  else if (e.source === parent) p.contentWindow.postMessage(e.data, yt);
});
</script></body></html>`;
  return {
    status: 200,
    body,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
      'Referrer-Policy': 'strict-origin-when-cross-origin',
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'nonce-${nonce}'; frame-src ${yt}; base-uri 'none'; form-action 'none'`,
    },
  };
}
