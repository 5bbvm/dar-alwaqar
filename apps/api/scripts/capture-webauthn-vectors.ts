// Usage (from apps/api, on the maintainer's PC, once per authenticator; D-091, plan §6 and B4):
//   node scripts/capture-webauthn-vectors.ts --probe
//   node scripts/capture-webauthn-vectors.ts --label <apple-icloud|google-gpm-android|windows-hello-rs256|windows-hello-es256>
// Then open http://localhost:8788 in Chrome or Edge and press the label's button.
//
// Preconditions: Bluetooth on the PC, and internet on the PC and the phone (hybrid transport).
// --probe runs one throwaway registration per provider and saves nothing. --label captures one
// registration and one sign-in, verifies both with the production verifier, and writes
// src/testing/webauthn-vectors/<label>.ts once; it never overwrites a vector. Delete the test
// passkey from the device afterwards (required). The server listens on loopback only.
import { existsSync, writeFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import {
  CAPTURE_BIND_ADDRESSES,
  CAPTURE_ORIGIN,
  CAPTURE_PORT,
  type CaptureMode,
  handleCaptureRequest,
  isVectorLabel,
  MAX_BODY_BYTES,
  newCaptureState,
} from './lib/webauthn-capture.ts';

const USAGE =
  'Usage: node scripts/capture-webauthn-vectors.ts --probe | --label <apple-icloud|google-gpm-android|windows-hello-rs256|windows-hello-es256>\n';

const { values } = parseArgs({
  options: { probe: { type: 'boolean' }, label: { type: 'string' }, help: { type: 'boolean' } },
});
if (values.help === true || (values.probe === true) === (values.label !== undefined)) {
  process.stderr.write(USAGE);
  process.exit(values.help === true ? 0 : 2);
}

let mode: CaptureMode;
let outFile: string | undefined;
if (values.label !== undefined) {
  if (!isVectorLabel(values.label)) {
    process.stderr.write(USAGE);
    process.exit(2);
  }
  outFile = join(
    import.meta.dirname,
    '..',
    'src',
    'testing',
    'webauthn-vectors',
    `${values.label}.ts`,
  );
  if (existsSync(outFile)) {
    process.stderr.write(
      `Refusing to overwrite ${outFile}. Delete it first if a recapture is intended.\n`,
    );
    process.exit(1);
  }
  mode = { kind: 'capture', label: values.label };
} else {
  mode = { kind: 'probe' };
}

const state = newCaptureState(mode);
const servers: Server[] = [];

function readBody(request: IncomingMessage): Promise<Uint8Array | null> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    request.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        request.removeAllListeners('data');
        request.pause();
        resolve(null);
        return;
      }
      chunks.push(chunk);
    });
    request.on('end', () => resolve(new Uint8Array(Buffer.concat(chunks))));
    request.on('error', reject);
  });
}

async function serve(request: IncomingMessage, response: ServerResponse): Promise<void> {
  const body = await readBody(request);
  if (body === null) {
    // Answer, then drop the connection rather than read the rest.
    response.writeHead(413, { connection: 'close' }).end(() => request.destroy());
    return;
  }
  const answer = await handleCaptureRequest(state, {
    method: request.method ?? '',
    path: new URL(request.url ?? '/', CAPTURE_ORIGIN).pathname,
    host: request.headers.host,
    origin: request.headers.origin,
    contentType: request.headers['content-type'],
    body,
  });
  response.writeHead(answer.status, answer.headers).end(answer.body);
  const event = answer.event;
  if (event?.kind === 'probe') {
    process.stdout.write(`probe ${JSON.stringify(event.report)}\n`);
  } else if (event?.kind === 'vector' && outFile !== undefined) {
    writeFileSync(outFile, event.source, { flag: 'wx' });
    process.stdout.write(`Wrote ${outFile}. Delete the test passkey from the device now.\n`);
    for (const server of servers) server.close();
  }
}

function handler(request: IncomingMessage, response: ServerResponse): void {
  serve(request, response).catch((error: unknown) => {
    process.stderr.write(`capture: unexpected error: ${String(error)}\n`);
    if (!response.headersSent) response.writeHead(500).end();
  });
}

for (const address of CAPTURE_BIND_ADDRESSES) {
  const server = createServer({ requestTimeout: 600_000 }, handler);
  server.on('error', (error: NodeJS.ErrnoException) => {
    // A PC without IPv6 loopback still works over 127.0.0.1.
    process.stderr.write(`capture: cannot listen on ${address}: ${error.code ?? error.message}\n`);
  });
  server.listen(CAPTURE_PORT, address);
  servers.push(server);
}
process.stdout.write(
  `${mode.kind === 'probe' ? 'Probe' : `Capture of ${mode.label}`}: open ${CAPTURE_ORIGIN} in Chrome or Edge. Ctrl+C stops.\n`,
);
