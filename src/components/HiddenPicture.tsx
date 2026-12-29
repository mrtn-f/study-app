/* A picture card's picture: covered boxes, the asked one with "?", and once turned over an outline where the answer is. */
import type { HiddenParts } from '../types';
import { useFileUrl } from '../lib/api';
import { shownBoxes } from '../lib/hideParts';
import '../styles/hide.css';

export function HiddenPicture({ hide, turned, small }: { hide: HiddenParts; turned?: boolean; small?: boolean }) {
  const src = useFileUrl(hide.fileId);
  return (
    <span className={`hp-pic ${small ? 'small' : ''}`} style={{ ['--hp-r' as string]: hide.ratio }}>
      {src && <img src={src} alt="Picture with hidden parts" draggable={false} />}
      {shownBoxes(hide, !!turned).map(({ box, n, look }) => (
        <span key={box.id} className={`hp-cover ${look}`} style={{ left: `${box.r[0] * 100}%`, top: `${box.r[1] * 100}%`, width: `${box.r[2] * 100}%`, height: `${box.r[3] * 100}%` }} data-n={n}>
          {look === 'asked' ? '?' : ''}
        </span>
      ))}
    </span>
  );
}
