/** PdfView loaded on first use, so pdf.js and the viewer stay out of the main bundle */
import { lazy, Suspense, type ComponentProps } from 'react';

const Inner = lazy(() => import('./PdfView').then((m) => ({ default: m.PdfView })));

export function PdfView(props: ComponentProps<typeof Inner>) {
  return (
    <Suspense fallback={<div className="pdf-view" />}>
      <Inner {...props} />
    </Suspense>
  );
}
