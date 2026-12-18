// Field Web Vitals (T0.8e, D-109): LCP, INP and CLS of real visits, one report per page, sent when the
// page is first hidden. The library loads only after the page has, in its own chunk, so no first load
// carries it. Only the area and a coarse device class go with the numbers.
import { type ReportArea, sendReport } from './report.ts';

const MAX_MS = 60_000;
const MAX_CLS_MILLI = 10_000;

export interface VitalsHost {
  readonly document: Pick<Document, 'readyState' | 'visibilityState' | 'addEventListener'>;
  readonly innerWidth: number;
  matchMedia(query: string): { readonly matches: boolean };
  addEventListener(type: 'load' | 'pagehide', listener: () => void, options?: object): void;
}

const clamp = (value: number, max: number): number => Math.min(max, Math.max(0, Math.round(value)));

/** `phone`: a coarse pointer on a narrow screen. Nothing finer is sent. */
export const deviceOf = (host: Pick<VitalsHost, 'innerWidth' | 'matchMedia'>): 'phone' | 'other' =>
  host.matchMedia('(pointer: coarse)').matches && host.innerWidth < 768 ? 'phone' : 'other';

export function startVitals(
  host: VitalsHost,
  area: () => ReportArea,
  load: () => Promise<typeof import('./vitals-lib.ts')> = () => import('./vitals-lib.ts'),
): void {
  const begin = (): void => {
    void load()
      .then(({ onLCP, onINP, onCLS }) => {
        const values: { lcpMs?: number; inpMs?: number; clsMilli?: number } = {};
        onLCP((metric) => {
          values.lcpMs = clamp(metric.value, MAX_MS);
        });
        onINP((metric) => {
          values.inpMs = clamp(metric.value, MAX_MS);
        });
        onCLS((metric) => {
          values.clsMilli = clamp(metric.value * 1000, MAX_CLS_MILLI);
        });
        let done = false;
        // Registered after the library's own listeners, so its final values are in by then.
        const send = (): void => {
          if (done || Object.keys(values).length === 0) return;
          done = true;
          sendReport('/api/reports/vitals', { area: area(), device: deviceOf(host), ...values });
        };
        host.document.addEventListener(
          'visibilitychange',
          () => {
            if (host.document.visibilityState === 'hidden') send();
          },
          true,
        );
        host.addEventListener('pagehide', send, { capture: true });
      })
      // Offline, or an old browser: no report.
      .catch(() => {});
  };
  if (host.document.readyState === 'complete') begin();
  else host.addEventListener('load', begin, { once: true });
}
