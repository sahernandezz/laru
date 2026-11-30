import assert from 'node:assert/strict';
import { chmodSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { makeFixture } from '../../../packages/core/test/fixture.ts';
import { knowledgeWrite, loadWorkspace, stateDir } from '@laru/core';
import { run } from '../src/cli.ts';

test('`laru test load <env> --plan` prints each row against its budgets and ends with 1 when one is over', async () => {
  const fx = makeFixture(), root = join(fx.tmp, 'ws');
  const out: string[] = [], io = { log: (s: string) => out.push(s), err: (s: string) => out.push(s) };
  assert.equal(await run(['init', root, '--app', 'tienda'], io), 0);
  const ws = loadWorkspace(root);
  assert.ok(knowledgeWrite(ws, { type: 'application', title: 'Tienda', kind: 'product', status: 'active', summary: 'Tienda en línea.', fields: { purpose: 'Vender.', users: [{ actor: 'Cliente', need: 'Comprar' }], scope: ['Pagos'] } }).ok);
  assert.ok(knowledgeWrite(ws, { type: 'test-plan', in: 'app:tienda', title: 'Carga', status: 'active', summary: 'Cuánto aguantan las devoluciones bajo carga.', fields: { strategy: 'Carga.', scope: [{ target: 'app:tienda', levels: 'e2e' }], environments: 'Local.', criteria: 'Dentro de presupuesto.', load: [{ target: 'GET /refunds', service: 'svc:shop-api', load: '20 VU', duration: '10s', p95: '300 ms' }] } }).ok);
  const tap = join(stateDir(ws), 'envs', 'local', 'tap');
  mkdirSync(tap, { recursive: true });
  writeFileSync(join(tap, 'routes.json'), JSON.stringify({ app: 'tienda', env: 'local', entrance: 8080, routes: [{ svc: 'shop-api', aliases: ['shop-api'], ports: [8080], upstream: 'shop-api-real', proto: 'http' }] }));
  writeFileSync(join(tap, '..', 'state.json'), JSON.stringify({ subnet: 1, entrance: 8080, ports: {} }));
  writeFileSync(join(tap, '..', 'compose.yml'), 'services:\n  shop-api:\n    image: shop-api\n');
  // a docker whose env runs its API and whose image is there, and whose k6 measures a p95 of 412 ms
  const bin = join(fx.tmp, 'bin');
  mkdirSync(bin);
  writeFileSync(join(bin, 'docker'), `#!/bin/sh\ncase "$1" in
  ps) echo 0123456789ab ;;
  inspect) echo '[{"Id":"0123456789ab","Name":"/api","Config":{"Labels":{"com.docker.compose.service":"shop-api"}},"State":{"Status":"running"}}]' ;;
  run) cat > /dev/null; echo 'LARU-K6-SUMMARY {"metrics":{"http_req_duration":{"values":{"p(95)":412}},"http_req_failed":{"values":{"rate":0}},"http_reqs":{"values":{"count":800,"rate":80}}}}' ;;
esac\n`);
  chmodSync(join(bin, 'docker'), 0o755);
  const path = process.env.PATH;
  process.env.PATH = `${bin}:${path}`;
  try {
    assert.equal(await run(['test', 'load', 'local', '--plan', 'tp:carga'], io, root), 1);
    assert.match(out.join('\n'), /tp:carga «Carga»\n- GET \/refunds on svc:shop-api, 20 VU for 10 s: p95 412 ms \(budget 300 ms, OVER IT\), errors 0%, 80 rps over 800 requests, in local at /);
  } finally { process.env.PATH = path; }
});
