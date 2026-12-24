import {faker} from '@faker-js/faker';
import assert from 'assert';
import {IncomingHttpHeaders} from 'http';
import fetch from 'node-fetch';
import {afterEach, describe, expect, test} from 'vitest';
import {WebSocket, WebSocketServer} from 'ws';
import {endFimiproxy} from '../proxy/endFimiproxy.js';
import {startFimiproxyUsingConfig} from '../proxy/startFimiproxy.js';
import {
  closeHttpServer,
  createExpressHttpServer,
  generateTestFimiproxyConfig,
} from './testUtils.js';

let expressArtifacts:
  Awaited<ReturnType<typeof createExpressHttpServer>> | undefined;

afterEach(async () => {
  await endFimiproxy(false);
  if (expressArtifacts) {
    const {httpServer, httpsServer} = expressArtifacts;
    httpServer && (await closeHttpServer(httpServer));
    httpsServer && (await closeHttpServer(httpsServer));
    expressArtifacts = undefined;
  }
});

async function startProxy(originPort: number, originProtocol: 'http:' | 'ws:') {
  const config = await generateTestFimiproxyConfig({
    exposeHttpProxy: true,
    exposeWsProxyForHttp: true,
    routes: [
      {
        incomingHostAndPort: `localhost:${originPort}`,
        origin: [{originPort, originProtocol, originHost: 'localhost'}],
      },
    ],
  });
  await startFimiproxyUsingConfig(config, false);
  return config;
}

describe('x-forwarded-for', () => {
  test.each([
    {name: 'without an incoming header', incoming: undefined},
    {name: 'appending to an incoming header', incoming: '203.0.113.7'},
  ])('http requests carry the client address $name', async ({incoming}) => {
    const originPort = faker.internet.port();
    const config = await startProxy(originPort, 'http:');
    expressArtifacts = await createExpressHttpServer({
      protocol: 'http:',
      httpPort: originPort,
    });
    let received: IncomingHttpHeaders | undefined;
    expressArtifacts.app.get('/', (req, res) => {
      received = req.headers;
      res.send('ok');
    });

    const response = await fetch(`http://localhost:${config.httpPort}`, {
      headers: {
        host: `localhost:${originPort}`,
        ...(incoming ? {'x-forwarded-for': incoming} : {}),
      },
    });

    expect(response.status).toBe(200);
    assert(received);
    const hops = String(received['x-forwarded-for']).split(', ');
    expect(hops).toEqual(
      incoming
        ? [incoming, expect.stringMatching(/^(127\.0\.0\.1|::1)$/)]
        : [expect.stringMatching(/^(127\.0\.0\.1|::1)$/)],
    );
    expect(received['x-forwarded-proto']).toBe('http');
  });

  test('websocket upgrades carry the client address and keep an upstream proto', async () => {
    const originPort = faker.internet.port();
    const config = await startProxy(originPort, 'ws:');
    expressArtifacts = await createExpressHttpServer({
      protocol: 'http:',
      httpPort: originPort,
    });
    assert(expressArtifacts.httpServer);
    const wss = new WebSocketServer({server: expressArtifacts.httpServer});
    const received = new Promise<IncomingHttpHeaders>(resolve => {
      wss.on('connection', (_ws, req) => resolve(req.headers));
    });

    const ws = new WebSocket(`ws://localhost:${config.httpPort}`, {
      headers: {
        'x-forwarded-host': `localhost:${originPort}`,
        'x-forwarded-for': '198.51.100.4',
        'x-forwarded-proto': 'https',
      },
    });
    try {
      const headers = await received;
      const hops = String(headers['x-forwarded-for']).split(', ');
      expect(hops[0]).toBe('198.51.100.4');
      expect(hops[1]).toMatch(/^(127\.0\.0\.1|::1)$/);
      expect(headers['x-forwarded-proto']).toBe('https');
    } finally {
      ws.terminate();
      wss.close();
    }
  });
});
