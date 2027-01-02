// A parent's inbox (T3.1, D-139). It names only children they are linked to now. Marking writes no audit entry: it
// changes nothing but the caller's own "seen".
import type { AppDeps } from '../../../platform/http/types.ts';
import { sessionsById } from '../../calendar/index.ts';
import { currentLinks } from '../../enrollment/index.ts';
import { getNamesAndGenders } from '../../people/index.ts';
import { sectionNames } from '../../sections/index.ts';
import { type Cursor, cursorOf, INBOX_PAGE_SIZE, type Inbox } from '../model.ts';
import { createNotificationsRepository } from '../repository.ts';

type Deps = Pick<AppDeps, 'db'>;

export async function readInbox(
  deps: Deps,
  personId: string,
  before: Cursor | null,
  now: number = Date.now(),
): Promise<Inbox> {
  const repo = createNotificationsRepository(deps.db);
  const links = currentLinks(deps);
  const [rows, unseen] = await Promise.all([
    repo.page(personId, links, before, now, INBOX_PAGE_SIZE + 1),
    repo.hasUnseen(personId, links, now),
  ]);
  const page = rows.slice(0, INBOX_PAGE_SIZE);
  const last = page.at(-1);
  const next = rows.length > INBOX_PAGE_SIZE && last !== undefined ? cursorOf(last) : null;
  if (page.length === 0) return { notices: [], next, unseen };
  const [people, sessions, sections] = await Promise.all([
    getNamesAndGenders(deps, [...new Set(page.map(({ studentId }) => studentId))]),
    sessionsById(deps, [...new Set(page.map(({ sessionId }) => sessionId))]),
    sectionNames(deps),
  ]);
  const children = new Map(people.map(({ id, ...child }) => [id, child]));
  const notices = page.flatMap(({ id, kind, studentId, sessionId, deliverAt, seenAt }) => {
    const [child, session] = [children.get(studentId), sessions.get(sessionId)];
    const sectionName = session && sections.get(session.sectionId);
    // Erased, and the link with them, between the two reads.
    if (child === undefined || session === undefined || sectionName === undefined) return [];
    const { heldOn, startsMinute } = session;
    return [
      {
        noticeId: id,
        kind,
        studentId,
        studentName: child.fullName,
        studentGender: child.gender,
        sectionName,
        heldOn,
        startsMinute,
        at: deliverAt,
        seen: seenAt !== null,
      },
    ];
  });
  return { notices, next, unseen };
}

/** By the notices that were shown, not by a time: one that arrived meanwhile stays new. */
export async function markSeen(
  deps: Deps,
  personId: string,
  noticeIds: readonly string[],
  now: number = Date.now(),
): Promise<{ readonly unseen: boolean }> {
  const repo = createNotificationsRepository(deps.db);
  await repo.commit([repo.markSeen(personId, noticeIds, now)]);
  return { unseen: await repo.hasUnseen(personId, currentLinks(deps), now) };
}
