/*
 * iPad / iPhone: the widget "Cards due" and the daily reminder. The numbers of the next two weeks go to `WidgetBridge`
 * (ios/App/App/WidgetBridge.swift) through the `mystudyWidget` message handler whenever they change: it keeps them for the
 * widget (ios/App/Widget/) and plans one notification a day at the chosen time, none for a day without due cards. Tapping
 * the widget opens `mystudy://review`.
 */
import { useEffect } from 'react';
import { App as CapApp } from '@capacitor/app';
import { useStore, useUi } from '../store';
import { useNav } from '../nav';
import { useStartSession } from '../components/SideShell';
import { queueFor } from '../lib/derived';
import { REMINDER, widgetData } from '../lib/widget';
import { IN_SHELL } from './platform';
import { toast } from '../components/Toast';

type Handler = { postMessage: (body: string) => void };
const handler = () => (window as unknown as { webkit?: { messageHandlers?: Record<string, Handler> } }).webkit?.messageHandlers?.mystudyWidget;

/** a colour of the theme as #rrggbb, whatever way it is written in the CSS */
function hex(name: string, fallback: string): string {
  const c = Object.assign(document.createElement('canvas'), { width: 1, height: 1 }).getContext('2d');
  if (!c) return fallback;
  c.fillStyle = fallback;
  c.fillStyle = getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fallback;
  c.fillRect(0, 0, 1, 1);
  const [r, g, b, a] = c.getImageData(0, 0, 1, 1).data;
  return a < 250 ? fallback : `#${[r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('')}`;
}

export function WidgetSync() {
  const { data, demo } = useStore();
  const { ui, setUi } = useUi();
  const nav = useNav();
  const start = useStartSession();
  const theme = document.documentElement.dataset.theme ?? '';

  useEffect(() => {
    if (!IN_SHELL || demo) return;
    let last = '';
    const send = () => {
      const body = JSON.stringify(widgetData(data, ui, { bg: hex('--stage-solid', '#1a1a1a'), ink: hex('--text', '#ece8df') }));
      if (body !== last) handler()?.postMessage((last = body));
    };
    const t = window.setTimeout(send, 1500);
    // leaving the app: the home screen shows the present number at once
    const hide = () => document.visibilityState === 'hidden' && send();
    document.addEventListener('visibilitychange', hide);
    return () => (window.clearTimeout(t), document.removeEventListener('visibilitychange', hide));
  }, [data, ui, demo, theme]);

  // iOS says no to notifications: the switch goes back
  useEffect(() => {
    const no = () => {
      setUi(REMINDER.on, '');
      toast('Notifications are off for MyStudy. Allow them in the iPhone’s Settings → Notifications');
    };
    window.addEventListener('mystudy:no-notifications', no);
    return () => window.removeEventListener('mystudy:no-notifications', no);
  }, [setUi]);

  useEffect(() => {
    if (!IN_SHELL) return;
    const open = (url?: string) => {
      if (!url?.startsWith('mystudy://review')) return;
      if (queueFor(data, '').length) start({ kind: 'review', deckId: '' });
      else nav.go('flashcards');
    };
    const sub = CapApp.addListener('appUrlOpen', (e) => open(e.url));
    return () => void sub.then((s) => s.remove());
  }, [data, start, nav]);
  return null;
}
