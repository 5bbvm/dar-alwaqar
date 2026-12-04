// The API's response headers (ARCHITECTURE §Security 4). Every Hono default is set explicitly, so the
// final header set is exactly what this file says. There is no CORS: the app has a single origin.
import type { MiddlewareHandler } from 'hono';
import { secureHeaders } from 'hono/secure-headers';
import type { AppEnv } from './types.ts';

const DENY = [] as string[];

const headers = secureHeaders({
  contentSecurityPolicy: {
    defaultSrc: ["'none'"],
    frameAncestors: ["'none'"],
    baseUri: ["'none'"],
    formAction: ["'none'"],
  },
  crossOriginEmbedderPolicy: false,
  crossOriginOpenerPolicy: 'same-origin',
  crossOriginResourcePolicy: 'same-origin',
  originAgentCluster: false,
  permissionsPolicy: {
    accelerometer: DENY,
    autoplay: DENY,
    camera: DENY,
    displayCapture: DENY,
    fullscreen: DENY,
    geolocation: DENY,
    gyroscope: DENY,
    magnetometer: DENY,
    microphone: DENY,
    payment: DENY,
    publickeyCredentialsGet: DENY,
    screenWakeLock: DENY,
    usb: DENY,
  },
  referrerPolicy: 'no-referrer',
  removePoweredBy: true,
  strictTransportSecurity: 'max-age=63072000; includeSubDomains',
  xContentTypeOptions: 'nosniff',
  xDnsPrefetchControl: false,
  xDownloadOptions: false,
  xFrameOptions: 'DENY',
  xPermittedCrossDomainPolicies: false,
  xXssProtection: '0',
});

export const securityHeaders: MiddlewareHandler<AppEnv> = async (c, next) => {
  await headers(c, next);
  c.header('Cache-Control', 'no-store');
};
