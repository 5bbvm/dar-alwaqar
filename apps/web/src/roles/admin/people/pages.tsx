// The people pages behind one address prefix (T1.3a): the lists, and one person. The list's choices live
// here, in memory only, so going back from a person finds them again; they are never in the address.
import { useEffect, useState } from 'react';
import type { Api } from '../../../platform/api/client.ts';
import { usePath, useRouter } from '../../../platform/router/react.tsx';
import { type ListView, PeopleListPage } from './list-page.tsx';
import { PersonPage } from './person-page.tsx';

export const PEOPLE_PATH = '/people';
const PERSON_PATH = /^\/people\/([0-9a-f]{32})$/;

export default function PeoplePages({ api }: { readonly api: Pick<Api, 'request'> }) {
  const path = usePath();
  const history = useRouter();
  const [view, setView] = useState<ListView>({ kind: 'students', search: '', awaiting: false });
  const personId = PERSON_PATH.exec(path)?.[1];
  const known = personId !== undefined || path === PEOPLE_PATH;
  useEffect(() => {
    if (!known) history.replace(PEOPLE_PATH);
  }, [known, history]);
  return (
    <div className="mx-auto flex w-full max-w-205 flex-col gap-4">
      {personId === undefined ? (
        <PeopleListPage api={api} view={view} onView={setView} />
      ) : (
        <PersonPage key={personId} api={api} personId={personId} />
      )}
    </div>
  );
}
