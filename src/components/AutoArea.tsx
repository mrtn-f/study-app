/* a text box as high as its text, so nothing is hidden while writing */
import { useLayoutEffect, useRef, type TextareaHTMLAttributes } from 'react';

export function AutoArea(props: TextareaHTMLAttributes<HTMLTextAreaElement>) {
  const ref = useRef<HTMLTextAreaElement>(null);
  const fit = () => {
    const el = ref.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${el.scrollHeight + 2}px`;
  };
  useLayoutEffect(fit, [props.value]);
  useLayoutEffect(() => {
    // a narrower window wraps more lines
    const seen = new ResizeObserver(() => requestAnimationFrame(fit));
    if (ref.current?.parentElement) seen.observe(ref.current.parentElement);
    return () => seen.disconnect();
  }, []);
  return <textarea {...props} ref={ref} />;
}
