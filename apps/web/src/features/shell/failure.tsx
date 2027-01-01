// What a page shows when a read or an action failed: the same words for every role (T1.1; shared since T2.2).
import type { ApiFailure } from '../../platform/api/client.ts';
import { problemMessage, strings } from '../../platform/i18n/strings.ts';
import { Button } from '../../ui/button.tsx';
import { InlineAlert } from '../../ui/inline-alert.tsx';
import { RequestReference } from '../../ui/request-reference.tsx';
import type { ShellMessage } from './types.ts';

/** What a failed read or action shows: the code's message, with the request ID when unexpected. */
export function failureMessage(failure: ApiFailure): ShellMessage {
  if (failure.kind === 'network') return { text: strings.errors.offline };
  if (failure.code === undefined) {
    return { text: strings.errors.unexpected, requestId: failure.requestId };
  }
  const text = problemMessage(failure.code);
  return text === strings.errors.unexpected ? { text, requestId: failure.requestId } : { text };
}

export type Loaded<T> =
  | { readonly status: 'loading' }
  | { readonly status: 'ready'; readonly data: T }
  | { readonly status: 'failed'; readonly message: ShellMessage };

export function MessageAlert({ message }: { readonly message: ShellMessage }) {
  return (
    <InlineAlert tone="error">
      {message.text}
      {message.requestId ? <RequestReference id={message.requestId} /> : null}
    </InlineAlert>
  );
}

export function LoadFailure({
  message,
  onRetry,
}: {
  readonly message: ShellMessage;
  readonly onRetry: () => void;
}) {
  return (
    <div className="flex flex-col items-start gap-3">
      <MessageAlert message={message} />
      <Button variant="secondary" onClick={onRetry}>
        {strings.errors.retry}
      </Button>
    </div>
  );
}
