import assert from 'node:assert';
import {IncomingMessage} from 'node:http';
import {BadRequestError} from '../error/BadRequestError.js';

export function getHostFromRequest(req: IncomingMessage) {
  const forwardedHost = req.headers['x-forwarded-host'];
  let host: string | undefined;

  if (typeof forwardedHost === 'string' && forwardedHost) {
    host = forwardedHost;
  } else {
    host = req.headers.host;
  }

  return host || '';
}

export function getIncomingURL(req: IncomingMessage) {
  const host = getHostFromRequest(req);
  const incomingURLStr = req.url || '';
  const incomingURL = URL.canParse(incomingURLStr, `http://${host}`)
    ? new URL(incomingURLStr, `http://${host}`)
    : undefined;

  assert(
    incomingURL,
    new BadRequestError({
      assertionMessage: `invalid url "${incomingURLStr}", host ${host}`,
    }),
  );

  return incomingURL;
}

function firstHeaderValue(value: string | string[] | undefined) {
  return Array.isArray(value) ? value.join(', ') : value;
}

/** The address that connected to the proxy, without the IPv4-mapped prefix. */
export function getClientAddress(req: IncomingMessage) {
  const address = req.socket.remoteAddress || '';
  return address.startsWith('::ffff:') ? address.slice(7) : address;
}

/**
 * Appends the connecting address to any incoming `X-Forwarded-For`. Earlier
 * entries come from the client or upstream proxies and are not trusted here;
 * the origin decides how many trailing hops to trust.
 */
export function getNewForwardedFor(req: IncomingMessage) {
  const incoming = firstHeaderValue(req.headers['x-forwarded-for'])?.trim();
  const address = getClientAddress(req);
  if (!address) return incoming || undefined;
  return incoming ? `${incoming}, ${address}` : address;
}

/** Keeps an upstream `X-Forwarded-Proto`, else the protocol the proxy received. */
export function getNewForwardedProto(req: IncomingMessage) {
  const incoming = firstHeaderValue(req.headers['x-forwarded-proto']);
  if (incoming) return incoming.split(',')[0]!.trim();
  return (req.socket as {encrypted?: boolean}).encrypted ? 'https' : 'http';
}

export function forwardedForHeaders(
  req: IncomingMessage,
): Record<string, string> {
  const forwardedFor = getNewForwardedFor(req);
  return {
    ...(forwardedFor ? {'x-forwarded-for': forwardedFor} : {}),
    'x-forwarded-proto': getNewForwardedProto(req),
  };
}

export function getNewForwardedHost(req: IncomingMessage) {
  const incomingForwardedHost = req.headers['x-forwarded-host'];
  const incomingHost = req.headers.host;
  const newForwardedHost = incomingForwardedHost || incomingHost;
  if (Array.isArray(newForwardedHost)) {
    return newForwardedHost[0];
  }

  return newForwardedHost;
}
