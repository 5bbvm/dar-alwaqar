// The teacher's parts that load apart from the first load (D-101 item 1): a session's page, and the questions.
// Each is asked for one step early, so a connection lost later does not take it away.
import { loadChunk } from '../../platform/pwa/chunk.ts';

export const loadSessionPage = () =>
  loadChunk(() => import('./session-page.tsx')).then(({ SessionPage }) => ({
    default: SessionPage,
  }));

const loadSheets = () => loadChunk(() => import('./sheets.tsx'));
export const loadSendSheet = () => loadSheets().then(({ SendSheet }) => ({ default: SendSheet }));
export const loadNotHeldSheet = () =>
  loadSheets().then(({ NotHeldSheet }) => ({ default: NotHeldSheet }));
export const loadLeaveSheet = () =>
  loadSheets().then(({ LeaveSheet }) => ({ default: LeaveSheet }));

/** A failure is not lost: it comes again, and shows, when the part is opened. */
const early = (load: () => Promise<unknown>) => (): void => void load().catch(() => undefined);
export const prepareSessionPage = early(loadSessionPage);
export const prepareSheets = early(loadSheets);
