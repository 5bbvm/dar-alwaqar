// One student's evaluation in a session (T2.4, screens 6 and 53): three grades, a note and, for a teacher, the next
// assignment; then the next student who attended. The texts stay in memory only.
import { useCallback, useEffect, useMemo, useState } from 'react';
import { formatMinute, weekdayAndDay } from '../../../platform/i18n/days.ts';
import { isolate } from '../../../platform/i18n/format.ts';
import { strings } from '../../../platform/i18n/strings.ts';
import { Link, useRouter } from '../../../platform/router/react.tsx';
import { ActionBar } from '../../../ui/action-bar.tsx';
import { Button } from '../../../ui/button.tsx';
import { InlineAlert } from '../../../ui/inline-alert.tsx';
import { Skeleton } from '../../../ui/skeleton.tsx';
import { TextArea } from '../../../ui/text-area.tsx';
import { useToast } from '../../../ui/toast.tsx';
import { AnswerLine } from '../../shell/answer-line.tsx';
import { failureMessage, type Loaded, LoadFailure, MessageAlert } from '../../shell/failure.tsx';
import { PageTitle, useKeptFocus } from '../../shell/page-title.tsx';
import { useRead } from '../../shell/read.ts';
import type { RoleLayoutProps, ShellMessage } from '../../shell/types.ts';
import type { UnsentStore } from '../leave-guard.tsx';
import { attendanceCalls, attended, type SessionAt, type SessionView } from '../session-api.ts';
import {
  changes,
  contested,
  type Draft,
  type Field,
  type Fields,
  LIMITS,
  pruned,
  SUBJECTS,
  type Subject,
  savedFields,
  stored,
} from './draft.ts';
import { type EvaluationCalls, evaluationCalls, type StudentEvaluation } from './evaluation-api.ts';
import { evaluationStrings as text } from './strings.ts';

type Notice =
  | { readonly kind: 'offline' }
  | { readonly kind: 'changed' }
  | { readonly kind: 'failed'; readonly message: ShellMessage };
/** The page is out of date: it reads again, and what was typed stays. */
const OUTDATED: ReadonlySet<string> = new Set([
  'stale_version',
  'session_not_open',
  'not_found',
  'already_exists',
]);
const QUESTION = { title: text.leaveTitle, body: text.leaveBody, leave: text.leave };

export interface EvaluationPageProps extends Pick<RoleLayoutProps, 'api'> {
  readonly role: 'teacher' | 'admin';
  readonly at: SessionAt;
  readonly studentId: string;
  readonly unsent: UnsentStore;
  /** Where another student of this session is evaluated. */
  readonly pathTo: (studentId: string) => string;
  /** The session's page. */
  readonly back: { readonly to: string; readonly label: string };
}

/** Stays while the teacher goes from one student to the next, so the session is read once. */
export function EvaluationPage(props: EvaluationPageProps) {
  const { api, role, studentId } = props;
  const { sectionId, heldOn, startsMinute } = props.at;
  // The address names it anew for every student.
  const at = useMemo(
    () => ({ sectionId, heldOn, startsMinute }),
    [sectionId, heldOn, startsMinute],
  );
  const read = useCallback(() => attendanceCalls(api, role).read(at), [api, role, at]);
  const session = useRead(read);
  const calls = useMemo(() => evaluationCalls(api, role), [api, role]);
  // Another student starts afresh: nothing typed may pass to another child.
  return (
    <Student
      key={studentId}
      {...props}
      at={at}
      calls={calls}
      session={session.state}
      reloadSession={session.reload}
    />
  );
}

interface StudentProps extends EvaluationPageProps {
  readonly calls: EvaluationCalls;
  readonly session: Loaded<SessionView>;
  readonly reloadSession: () => Promise<unknown>;
}

function Student({
  calls,
  session,
  reloadSession,
  role,
  at,
  studentId,
  unsent,
  pathTo,
  back,
}: StudentProps) {
  const read = useCallback(() => calls.read(at, studentId), [calls, at, studentId]);
  const { state, reload, show } = useRead(read);
  const router = useRouter();
  const toast = useToast();
  const [draft, setDraft] = useState<Draft>({});
  /** What was saved when the server refused: whatever changed since is named beside what was typed. */
  const [seen, setSeen] = useState<Fields | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [sending, setSending] = useState(false);
  /**
   * The assignment whose answer was lost: sent again, it keeps its ID. After any answer the next one gets its own,
   * because the server takes an ID once.
   */
  const [sent] = useState<{ current: { id: string; text: string } | null }>({ current: null });

  const view = state.status === 'ready' ? state.data : null;
  const pageRef = useKeptFocus(view);
  const list = session.status === 'ready' ? session.data : null;
  const over = role === 'teacher' && list !== null && list.now >= list.closesAt;
  const here = view?.status === 'present' || view?.status === 'late';
  const open = {
    evaluation: here && !over && view?.evaluation?.noteUnavailable !== true,
    assignment: here && !over && view?.assignable === true,
  };
  const saved = view === null ? null : savedFields(view);
  const all = saved === null ? null : changes(draft, saved);
  const change = {
    evaluation: open.evaluation && all?.evaluation === true,
    assignment: open.assignment && all?.assignment === true,
  };
  const changed = change.evaluation || change.assignment;
  const risky = sending || (view === null ? Object.keys(draft).length > 0 : changed);
  useEffect(() => {
    unsent.set(risky ? { onBack: () => sending, sending, question: QUESTION } : null);
  }, [risky, sending, unsent]);
  useEffect(() => () => unsent.set(null), [unsent]);

  const failed = [state, session].find((one) => one.status === 'failed');
  if (failed?.status === 'failed') {
    const again = (): void => {
      if (state.status === 'failed') void reload();
      if (session.status === 'failed') void reloadSession();
    };
    return (
      <div className="flex flex-col gap-4">
        <PageTitle>{text.title}</PageTitle>
        <LoadFailure message={failed.message} onRetry={again} />
        <BackLink {...back} />
      </div>
    );
  }
  if (view === null || saved === null || list === null) return <Skeleton />;

  const students = list.students.filter(attended);
  const index = students.findIndex((one) => one.studentId === studentId);
  const next = role === 'teacher' && index >= 0 ? students[index + 1] : undefined;
  const now: Fields = { ...saved, ...draft };
  const over_ = (field: 'note' | 'assignment') => stored(now[field]).length - LIMITS[field];
  const emptied =
    change.evaluation && SUBJECTS.every((one) => now[one] === null) && stored(now.note) === '';
  const tooLong =
    (change.evaluation && over_('note') > 0) || (change.assignment && over_('assignment') > 0);

  const edit = <F extends Field>(field: F, value: Fields[F]): void => {
    // What is on its way stays what the page shows.
    if (sending) return;
    setDraft((before) => ({ ...before, [field]: value }));
    if (notice?.kind === 'offline') setNotice(null);
  };

  const save = async (): Promise<void> => {
    setSending(true);
    setNotice(null);
    const note = stored(now.note);
    const evaluation = change.evaluation
      ? calls.save(at, studentId, {
          memorization: now.memorization,
          tajweed: now.tajweed,
          behavior: now.behavior,
          note: note === '' ? null : note,
          version: view.evaluation?.version ?? null,
        })
      : null;
    const assignment = change.assignment ? calls.assign(studentId, assignmentBody(view)) : null;
    const [first, second] = await Promise.all([evaluation, assignment]);
    if (second?.ok || second?.failure.kind === 'problem') sent.current = null;
    const answers = [first, second].flatMap((one) => (one === null || one.ok ? [] : [one.failure]));
    if (answers.length === 0) {
      // Nothing is left to lose, and the page is left before it is drawn again.
      unsent.set(null);
      toast(text.saved);
      router.push(next === undefined ? back.to : pathTo(next.studentId));
      return;
    }
    // What did arrive is shown as saved; the rest stays typed.
    const answered: StudentEvaluation = {
      ...view,
      ...(first?.ok ? { evaluation: first.data.evaluation, status: first.data.status } : {}),
      ...(second?.ok ? { assignment: second.data } : {}),
    };
    setDraft(pruned(draft, savedFields(answered)));
    setSeen(savedFields(answered));
    show(answered);
    const outdated = answers.some(
      (one) => one.kind === 'problem' && one.code !== undefined && OUTDATED.has(one.code),
    );
    if (outdated) {
      await Promise.all([reload(), reloadSession()]);
      setNotice({ kind: 'changed' });
    } else {
      const [one] = answers;
      if (one !== undefined) {
        setNotice(
          one.kind === 'network'
            ? { kind: 'offline' }
            : { kind: 'failed', message: failureMessage(one) },
        );
      }
    }
    setSending(false);
  };

  const assignmentBody = ({ assignment }: StudentEvaluation) => {
    const words = stored(now.assignment);
    if (sent.current?.text !== words) {
      sent.current = { id: crypto.randomUUID().replaceAll('-', ''), text: words };
    }
    return {
      assignmentId: sent.current.id,
      text: words,
      replaces: assignment?.assignmentId ?? null,
    };
  };

  const newer = (field: Field): string | null => {
    if (!contested(field, draft, seen, saved)) return null;
    const value = saved[field];
    const words = typeof value === 'number' ? text.grades[value - 1] : value;
    return text.savedNow(words ? isolate(words) : text.nothing);
  };
  const label =
    notice?.kind === 'offline'
      ? strings.errors.retry
      : next !== undefined
        ? text.saveNext
        : role === 'admin' && view.evaluation !== null
          ? text.saveChange
          : text.save;
  return (
    <div ref={pageRef} className="flex flex-col gap-4">
      <div>
        <div className="flex items-baseline justify-between gap-3">
          <PageTitle>
            <bdi>{view.fullName}</bdi>
          </PageTitle>
          {role === 'teacher' && index >= 0 ? (
            <span className="shrink-0 text-sm text-ink-muted">
              {text.place(index + 1, students.length)}
            </span>
          ) : null}
        </div>
        <p className="text-sm text-ink-muted wrap-anywhere">
          <bdi>{list.sectionName}</bdi> · {weekdayAndDay(at.heldOn)}،{' '}
          {formatMinute(at.startsMinute)}
        </p>
      </div>
      {notice === null || !here || over ? null : (
        <AnswerLine answer={notice}>
          {notice.kind === 'failed' ? (
            <MessageAlert message={notice.message} />
          ) : (
            <InlineAlert tone="error">{text[notice.kind]}</InlineAlert>
          )}
        </AnswerLine>
      )}
      {here ? null : <InlineAlert tone="info">{text.notAttended}</InlineAlert>}
      {here && over ? <InlineAlert tone="info">{text.closed}</InlineAlert> : null}
      {here && view.evaluation?.noteUnavailable ? (
        <InlineAlert tone="error">{text.noteUnavailable}</InlineAlert>
      ) : null}
      {open.evaluation ? (
        <>
          {SUBJECTS.map((subject) => (
            <Grades
              key={subject}
              subject={subject}
              grade={now[subject]}
              newer={newer(subject)}
              waiting={sending}
              onChoose={(grade) => edit(subject, grade)}
            />
          ))}
          <div className="flex flex-col gap-1">
            <TextArea
              label={text.note}
              value={now.note}
              onChange={(value) => edit('note', value)}
              readOnly={sending}
              help={[
                text.readers,
                ...(role === 'teacher' ? [text.guidance] : []),
                ...(over_('note') > 0 ? [] : [text.remaining(-over_('note'))]),
              ].join(' ')}
              error={over_('note') > 0 ? text.tooLong(over_('note')) : undefined}
            />
            <Newer words={newer('note')} />
            {/* Always there, so that its words are announced when they come. */}
            <p role="status" className="text-sm text-danger">
              {emptied ? text.empty : null}
            </p>
          </div>
        </>
      ) : here ? (
        <Shown view={open.assignment ? { ...view, assignment: null } : view} />
      ) : null}
      {open.assignment ? (
        <div className="flex flex-col gap-1">
          <TextArea
            label={text.assignment}
            value={now.assignment}
            onChange={(value) => edit('assignment', value)}
            readOnly={sending}
            help={
              view.assignment !== null && view.assignment.text === null
                ? text.assignmentUnavailable
                : saved.assignment !== '' && stored(now.assignment) === ''
                  ? text.assignmentStays
                  : undefined
            }
            error={over_('assignment') > 0 ? text.tooLong(over_('assignment')) : undefined}
          />
          <Newer words={newer('assignment')} />
        </div>
      ) : null}
      {open.evaluation || open.assignment ? (
        <ActionBar>
          <Button
            className="flex-1"
            disabled={!changed || emptied || tooLong}
            busy={sending}
            busyLabel={label}
            onClick={() => void save()}
          >
            {label}
          </Button>
          {next === undefined ? null : (
            <Button variant="secondary" onClick={() => router.push(pathTo(next.studentId))}>
              {text.skip}
            </Button>
          )}
        </ActionBar>
      ) : null}
      <BackLink {...back} />
    </div>
  );
}

function BackLink({ to, label }: EvaluationPageProps['back']) {
  return (
    <Link
      to={to}
      className="inline-flex min-h-11 items-center self-start font-semibold text-primary"
    >
      {label}
    </Link>
  );
}

function Newer({ words }: { readonly words: string | null }) {
  return words === null ? null : (
    <p className="text-sm whitespace-pre-line text-danger wrap-anywhere">{words}</p>
  );
}

/** A second tap on the same grade takes it back, as on the attendance list. */
function Grades({
  subject,
  grade,
  newer,
  waiting,
  onChoose,
}: {
  readonly subject: Subject;
  readonly grade: number | null;
  readonly newer: string | null;
  /** The grades are on their way. The focus stays, as on a busy button. */
  readonly waiting: boolean;
  readonly onChoose: (grade: number | null) => void;
}) {
  return (
    <fieldset className="flex flex-col gap-1">
      <legend className="mb-1 text-sm font-semibold">{text.subjects[subject]}</legend>
      <div className="flex flex-wrap gap-1">
        {text.grades.map((words, index) => (
          <button
            key={words}
            type="button"
            aria-pressed={grade === index + 1}
            aria-disabled={waiting || undefined}
            onClick={() => onChoose(grade === index + 1 ? null : index + 1)}
            className="min-h-11 min-w-min flex-1 basis-0 scroll-mb-40 rounded-full border border-line-strong px-1 text-sm leading-tight aria-disabled:cursor-not-allowed aria-pressed:border-primary aria-pressed:bg-primary aria-pressed:text-primary-ink"
          >
            {words}
          </button>
        ))}
      </div>
      <Newer words={newer} />
    </fieldset>
  );
}

/** When it cannot be changed here. */
function Shown({ view: { evaluation, assignment } }: { readonly view: StudentEvaluation }) {
  if (evaluation === null && !assignment?.text) return <p>{text.none}</p>;
  return (
    <dl className="flex flex-col gap-3">
      {evaluation === null
        ? null
        : SUBJECTS.map((subject) => (
            <div key={subject} className="flex justify-between gap-3">
              <dt className="text-sm font-semibold">{text.subjects[subject]}</dt>
              <dd>{text.grades[(evaluation[subject] ?? 0) - 1] ?? text.noGrade}</dd>
            </div>
          ))}
      {evaluation?.note ? <Text label={text.noteShown} words={evaluation.note} /> : null}
      {assignment?.text ? <Text label={text.assignment} words={assignment.text} /> : null}
    </dl>
  );
}

function Text({ label, words }: { readonly label: string; readonly words: string }) {
  return (
    <div>
      <dt className="text-sm font-semibold">{label}</dt>
      <dd dir="auto" className="whitespace-pre-line wrap-anywhere">
        {words}
      </dd>
    </div>
  );
}
