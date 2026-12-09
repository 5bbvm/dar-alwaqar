import { strings } from '../platform/i18n/strings.ts';

/** The application root. Phase 2 adds the router, the session gate and the screens. */
export function App() {
  return (
    <main className="mx-auto max-w-160 px-4 py-8">
      <h1 className="text-2xl font-semibold">{strings.appName}</h1>
    </main>
  );
}
