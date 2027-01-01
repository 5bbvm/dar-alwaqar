// The sections' pages behind one address prefix (T1.2): the list, the archived ones, one section, and
// the closures (T2.1).
import { type ReactNode, useEffect, useState } from 'react';
import { LazySheet } from '../../../features/shell/lazy-sheet.tsx';
import type { Api } from '../../../platform/api/client.ts';
import { strings } from '../../../platform/i18n/strings.ts';
import { loadChunk } from '../../../platform/pwa/chunk.ts';
import { usePath, useRouter } from '../../../platform/router/react.tsx';
import { useToast } from '../../../ui/toast.tsx';
import { ClosuresPage } from '../calendar/closures-page.tsx';
import type { AccountEnd } from '../people/account-sheets.tsx';
import { adminStrings } from '../strings.ts';
import {
  ARCHIVED_PATH,
  CLOSURES_PATH,
  PlainLink,
  SECTIONS_PATH,
  SectionListPage,
} from './list-page.tsx';
import { SectionPage } from './section-page.tsx';

const SECTION_PATH = /^\/sections\/([0-9a-f]{32})$/;

const loadForm = () =>
  loadChunk(() => import('./section-sheets.tsx')).then((module) => ({
    default: module.NewSection,
  }));

export default function SectionPages({
  api,
  onChunkFailure,
}: {
  readonly api: Pick<Api, 'request' | 'reauth'>;
  readonly onChunkFailure: () => boolean;
}) {
  const path = usePath();
  const history = useRouter();
  const toast = useToast();
  const [adding, setAdding] = useState(false);
  const [reads, setReads] = useState(0);
  const sectionId = SECTION_PATH.exec(path)?.[1];
  const list = path === SECTIONS_PATH || path === ARCHIVED_PATH;
  // The form belongs to the list it was opened on.
  if (adding && path !== SECTIONS_PATH) setAdding(false);
  useEffect(() => {
    if (sectionId === undefined && !list && path !== CLOSURES_PATH) history.replace(SECTIONS_PATH);
  }, [sectionId, list, path, history]);

  if (sectionId !== undefined) {
    return (
      <Column>
        <SectionPage
          key={sectionId}
          api={api}
          sectionId={sectionId}
          onChunkFailure={onChunkFailure}
        />
      </Column>
    );
  }
  if (path === CLOSURES_PATH) {
    return (
      <Column>
        <ClosuresPage api={api} onChunkFailure={onChunkFailure} />
        <PlainLink to={SECTIONS_PATH}>{adminStrings.back}</PlainLink>
      </Column>
    );
  }
  return (
    <Column>
      <SectionListPage
        // Read again after a try that may have been saved although its answer was lost.
        key={reads}
        api={api}
        archived={path === ARCHIVED_PATH}
        onAdd={() => setAdding(true)}
      />
      {adding ? (
        <LazySheet
          load={loadForm}
          sheetProps={{
            api,
            onEnd: (end: AccountEnd, id: string) => {
              setAdding(false);
              if (end === 'outdated') setReads(reads + 1);
              if (end === 'saved') history.push(`${SECTIONS_PATH}/${id}`);
            },
          }}
          onChunkFailure={onChunkFailure}
          onFailed={() => {
            setAdding(false);
            toast(strings.errorScreen.title);
          }}
        />
      ) : null}
    </Column>
  );
}

function Column({ children }: { readonly children: ReactNode }) {
  return <div className="mx-auto flex w-full max-w-205 flex-col gap-4">{children}</div>;
}
