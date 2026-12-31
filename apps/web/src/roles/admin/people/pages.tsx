// The people pages behind one address prefix (T1.3a): the lists, one person, and adding people. The list's
// choices live here, in memory only, so going back from a person finds them again; they are never in the
// address, nor is who is being added.
import { type ReactNode, useEffect, useState, useSyncExternalStore } from 'react';
import type { Api } from '../../../platform/api/client.ts';
import { strings } from '../../../platform/i18n/strings.ts';
import { loadChunk } from '../../../platform/pwa/chunk.ts';
import { usePath, useRouter } from '../../../platform/router/react.tsx';
import { useToast } from '../../../ui/toast.tsx';
import { LazyPage } from '../lazy-page.tsx';
import { LazySheet } from '../lazy-sheet.tsx';
import { loadAddMember } from '../members/section.tsx';
import { ADD_PATH, PEOPLE_PATH } from '../slip-guard.tsx';
import { type SlipStore, unprinted } from '../slips.ts';
import type { AccountEnd } from './account-sheets.tsx';
import { type ListView, PeopleListPage } from './list-page.tsx';
import type { NewPerson } from './people-api.ts';
import { PersonPage } from './person-page.tsx';
import { peopleStrings } from './strings.ts';

const PERSON_PATH = /^\/people\/([0-9a-f]{32})$/;

const ALL_STUDENTS: ListView = {
  kind: 'students',
  search: '',
  awaiting: false,
  withoutGuardian: false,
  withoutSection: false,
};

/** Where the admins are managed. */
const MEMBERS_PATH = '/settings';

const loadAdd = () => loadChunk(() => import('./add.tsx'));
const loadKinds = () => loadAdd().then((module) => ({ default: module.KindSheet }));

export default function PeoplePages({
  api,
  slips,
  selfId,
  withoutSection,
  onViewTaken,
  onAdminsChanged,
  onChunkFailure,
}: {
  readonly api: Pick<Api, 'request' | 'reauth'>;
  readonly slips: SlipStore;
  readonly selfId: string;
  /** Opened from the home for the students in no section (T1.5). */
  readonly withoutSection: boolean;
  /** Told once the page has it, so the next visit starts with everyone. */
  readonly onViewTaken: () => void;
  readonly onAdminsChanged: () => void;
  readonly onChunkFailure: () => boolean;
}) {
  const path = usePath();
  const history = useRouter();
  const toast = useToast();
  const state = useSyncExternalStore(slips.subscribe, slips.get);
  const [view, setView] = useState<ListView>({ ...ALL_STUDENTS, withoutSection });
  useEffect(onViewTaken, [onViewTaken]);
  const [choosing, setChoosing] = useState(false);
  /** The page the admin's sheet was opened on: it never follows the admin to another one. */
  const [addingAt, setAddingAt] = useState<string | null>(null);
  if (addingAt !== null && addingAt !== path) setAddingAt(null);
  const { person } = state;
  const personId = PERSON_PATH.exec(path)?.[1];
  const adding = path === ADD_PATH;
  const known = personId !== undefined || adding || path === PEOPLE_PATH;
  useEffect(() => {
    if (!known) history.replace(PEOPLE_PATH);
  }, [known, history]);

  if (personId !== undefined) {
    return (
      <Column>
        <PersonPage
          key={personId}
          api={api}
          slips={slips}
          personId={personId}
          self={personId === selfId}
          onAdminRenamed={onAdminsChanged}
          onChunkFailure={onChunkFailure}
        />
      </Column>
    );
  }
  const adminSheet =
    addingAt === path ? (
      <LazySheet
        load={loadAddMember}
        sheetProps={{
          api,
          slips,
          onEnd: (end: AccountEnd) => {
            setAddingAt(null);
            if (end === 'closed') return;
            onAdminsChanged();
            // The code is on screen over this page.
            if (end === 'code') return;
            // The new admin is in the list there, also when the answer to an earlier try was lost.
            history.push(end === 'slip' ? ADD_PATH : MEMBERS_PATH);
          },
          onOpenFile: (id: string) => {
            setAddingAt(null);
            history.push(`${PEOPLE_PATH}/${id}`);
          },
        }}
        onChunkFailure={onChunkFailure}
        onFailed={() => {
          setAddingAt(null);
          toast(strings.errorScreen.title);
        }}
      />
    ) : null;
  if (adding && (person !== null || state.slips.length > 0)) {
    return (
      <Column>
        <LazyPage
          title={strings.tabs.people}
          load={loadAdd}
          pageProps={{
            api,
            slips,
            person,
            onPerson: slips.choose,
            onAdmin: () => setAddingAt(ADD_PATH),
            onDone: () => history.push(MEMBERS_PATH),
            onStudentSaved: () => {
              toast(peopleStrings.studentSaved);
              slips.choose(null);
              if (unprinted(slips.get()) > 0) return;
              setView(ALL_STUDENTS);
              history.replace(PEOPLE_PATH);
            },
          }}
          onChunkFailure={onChunkFailure}
        />
        {adminSheet}
      </Column>
    );
  }
  // The address of the flow without anyone chosen (a reload, or a new version of the app) asks again.
  const close = (): void => {
    setChoosing(false);
    if (adding) history.replace(PEOPLE_PATH);
  };
  return (
    <Column>
      <PeopleListPage
        api={api}
        view={view}
        onView={setView}
        onAdd={() => setChoosing(true)}
        unprinted={unprinted(state)}
      />
      {choosing || adding ? (
        <LazySheet
          load={loadKinds}
          sheetProps={{
            onChoose: (next: NewPerson) => {
              setChoosing(false);
              slips.choose(next);
              history.push(ADD_PATH);
            },
            onAdmin: () => {
              close();
              setAddingAt(PEOPLE_PATH);
            },
            onClose: close,
          }}
          onChunkFailure={onChunkFailure}
          onFailed={() => {
            close();
            toast(strings.errorScreen.title);
          }}
        />
      ) : null}
      {adminSheet}
    </Column>
  );
}

function Column({ children }: { readonly children: ReactNode }) {
  return <div className="mx-auto flex w-full max-w-205 flex-col gap-4">{children}</div>;
}
