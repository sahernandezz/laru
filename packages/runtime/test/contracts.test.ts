/**
 * The contracts against an env Laru runs, its addresses as its status gives them: a fake `docker` first on PATH says
 * shop-api is running, and a service on this machine stands in for the env's entrance, which routes by the name in Host.
 * PATH is set and never put back: one process per test file.
 */
import { strict as assert } from 'node:assert';
import { once } from 'node:events';
import { chmodSync, mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { initWorkspace, knowledgeWrite } from '@laru/core';
import { envDir, EnvError, testContractsOn, writeState } from '../src/index.ts';

test('laru test contracts: each operation reaches its service at the address the env\'s status gives it; an env that is not up is said, and nothing is sent', async (t) => {
  const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'laru-ctr-env-')));
  const bin = join(tmp, 'bin');
  mkdirSync(bin);
  writeFileSync(join(bin, 'docker'), `#!/bin/sh
case "$1" in
  version) echo 27.0.0 ;;
  ps) echo api000000003 ;;
  inspect) echo '[{"Id":"api000000003xx","Name":"/shop-api","Config":{"Image":"shop-api:dev","Labels":{"com.docker.compose.service":"shop-api","keelson.service":"shop-api"}},"State":{"Status":"running"},"NetworkSettings":{}}]' ;;
esac
`);
  chmodSync(join(bin, 'docker'), 0o755);
  process.env.PATH = `${bin}:${process.env.PATH}`;
  process.env.LARU_HOME = join(tmp, 'home');

  const hosts: string[] = [];
  const server = createServer((req, res) => { hosts.push(`${req.headers.host} ${req.method} ${req.url}`); res.writeHead(200, { 'content-type': 'application/json' }).end('{"id":"r-1","state":"requested"}'); });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const port = (server.address() as { port: number }).port;

  const ws = initWorkspace(join(tmp, 'ws'), { app: 'comercio', title: 'Comercio' });
  for (const x of [
    { type: 'application', title: 'Comercio', kind: 'product', status: 'active', summary: 'Tienda.', fields: { purpose: 'Vender.', users: [{ actor: 'Cliente', need: 'Comprar' }], scope: ['Devoluciones'] } },
    { type: 'service', id: 'svc:shop-api', in: 'app:comercio', title: 'shop-api', summary: 'La tienda.', fields: { responsibility: 'Vender y devolver.' } },
    { type: 'contract', in: 'svc:shop-api', title: 'API de devoluciones', status: 'active', summary: 'Seguir devoluciones.', fields: { purpose: 'Seguir.', auth: 'Token.', errors: [],
      operations: [{ method: 'GET', path: '/returns/{id}', service: 'svc:shop-api', summary: 'Seguir una', request: 'Ruta `id`; sin cuerpo', response: '200 con la devolución `{ id, state: requested | approved }`', example: '/returns/r-1' }] } },
  ] as Array<Parameters<typeof knowledgeWrite>[1]>) { const r = knowledgeWrite(ws, x); assert.ok(r.ok, JSON.stringify(r.issues)); }

  mkdirSync(join(ws.root, 'envs'), { recursive: true });
  writeFileSync(join(ws.root, 'envs', 'local.yaml'), 'persistent: false\n');
  await assert.rejects(testContractsOn(ws, 'local'), (e: Error) => e instanceof EnvError && e.message === 'local is absent; bring it up first: laru up local');
  assert.deepEqual(hosts, []);

  // up: its compose rendered, the tap routing shop-api by name on the entrance
  mkdirSync(join(envDir(ws, 'local'), 'tap'), { recursive: true });
  writeFileSync(join(envDir(ws, 'local'), 'compose.yml'), 'services:\n  shop-api:\n    image: shop-api:dev\n');
  writeFileSync(join(envDir(ws, 'local'), 'tap', 'routes.json'), JSON.stringify({ routes: [{ svc: 'shop-api', ports: [8080], proto: 'http' }] }));
  writeState(ws, 'local', { subnet: 1, entrance: port, ports: {} });
  const r = await testContractsOn(ws, 'local');
  assert.deepEqual(r.cases.map((c) => [c.method, c.path, c.status, c.got, c.problems]), [['GET', '/returns/{id}', 'passed', 200, []]]);
  assert.deepEqual(hosts, [`shop-api.comercio.localhost:${port} GET /returns/r-1`]);
});
