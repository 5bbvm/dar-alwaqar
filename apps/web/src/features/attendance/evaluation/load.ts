// The evaluation's page loads apart from a role's first load (D-101 item 1), one step early.
import { loadChunk } from '../../../platform/pwa/chunk.ts';

export const loadEvaluationPage = () =>
  loadChunk(() => import('./evaluation-page.tsx')).then(({ EvaluationPage }) => ({
    default: EvaluationPage,
  }));

/** A failure is not lost: it comes again, and shows, when the page is opened. */
export const prepareEvaluationPage = (): void => void loadEvaluationPage().catch(() => undefined);
