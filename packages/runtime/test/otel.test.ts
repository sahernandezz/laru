/**
 * OpenTelemetry in an env (`otel: true`): a pinned collector joins the env, every service but the stores is pointed at
 * it, and what it wrote (OTLP JSON) becomes the run's spans. Without Docker: the render is pure, and the capture runs
 * against a `docker` on PATH that answers nothing, with the collector's file from the fixture.
 */
import { strict as assert } from 'node:assert';
import { appendFileSync, copyFileSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { parse } from 'yaml';
import type { Workspace } from '@laru/core';
import type { Masker, Span } from '@laru/trace';
import { OTEL_CONFIG, renderCompose, type ComposeDoc, type RenderContext } from '../src/compose.ts';
import { forgetValues, jointSpec, specFrom, writeState } from '../src/env.ts';
import { hybridEnv } from '../src/hybrid.ts';
import { capture } from '../src/runs.ts';
import type { EnvSpec } from '../src/types.ts';

const vf = (): ComposeDoc => JSON.parse(readFileSync(join(import.meta.dirname, 'fixtures', 'vaultflow-compose.json'), 'utf8'));
const spec = (over: Partial<EnvSpec> = {}): EnvSpec => ({ name: 'local', refs: {}, share: {}, persistent: true, hybrid: [], cache: [], resources: {}, health: {}, seed: {}, mocks: {}, faults: {}, intercept: { exclude: [], ports: {} }, hosts: [], overlay: {}, ...over });
const ctx = (over: Partial<RenderContext> = {}): RenderContext => ({
  app: 'vaultflow', env: 'local', workspaceKey: 'abc123def0', project: 'ks-vaultflow-local', subnet: 7, targets: [{ svc: 'api-gateway', ports: [8080], proto: 'http' }],
  imageKeys: { 'api-gateway': 'k1', 'file-service': 'k2', 'batch-service': 'k3', 'antivirus-service': 'k4', 'notification-service': 'k5', frontend: 'k6' },
  packagesDir: '/ks/pkgs', tapDir: '/ws/.laru/envs/local/tap', hostPorts: {}, user: '501:20', inject: {}, stores: { postgres: 'postgres', kafka: 'kafka' }, ...over,
});
const FIXTURE = join(import.meta.dirname, '..', '..', 'trace', 'test', 'fixtures', 'otlp-refund.jsonl');

test('otel: true is read from the env file; anything else, or on an env by URL, is said', () => {
  const ws = { root: '/ws', repos: [] } as unknown as Workspace;
  assert.equal(specFrom(ws, 'local', { otel: true }).otel, true);
  assert.equal(specFrom(ws, 'local', { otel: false }).otel, undefined);
  assert.equal(specFrom(ws, 'local', {}).otel, undefined);
  assert.throws(() => specFrom(ws, 'local', { otel: 'yes' }), /envs\/local\.yaml: otel/);
  assert.throws(() => specFrom(ws, 'qa', { url: 'https://qa.example.com', otel: true }), /otel does not apply/);
  const joint = jointSpec(spec({ name: 'all', join: ['a', 'b'] }), ['join'], [{ repo: 'a', env: 'a', spec: spec({ otel: true }) }, { repo: 'b', env: 'b', spec: spec() }]);
  assert.equal(joint.otel, true, 'one member asking is enough for the joint env');
});

test('the env gets a pinned collector on its network, and every service but the stores is pointed at it by name', () => {
  assert.equal(renderCompose(vf(), spec(), ctx()).doc.services['ks-otel'], undefined, 'only when asked');
  const { doc } = renderCompose(vf(), spec({ otel: true }), ctx());
  const c = doc.services['ks-otel'];
  assert.match(c.image, /^otel\/opentelemetry-collector:[\d.]+@sha256:[0-9a-f]{64}$/);
  assert.deepEqual(c.volumes, ['/ws/.laru/envs/local/tap/otel:/ks/otel']);
  assert.deepEqual([c.command, c.user, c.networks, c.ports], [['--config=/ks/otel/config.yaml'], '501:20', { ks: { aliases: ['ks-otel'] } }, undefined]);
  const gw = doc.services['api-gateway-real'].environment;
  assert.deepEqual([gw.OTEL_EXPORTER_OTLP_ENDPOINT, gw.OTEL_EXPORTER_OTLP_PROTOCOL, gw.OTEL_SERVICE_NAME, gw.OTEL_BSP_SCHEDULE_DELAY], ['http://ks-otel:4318', 'http/protobuf', 'api-gateway', '500']);
  assert.equal(doc.services['file-service'].environment.OTEL_SERVICE_NAME, 'file-service');
  assert.equal(doc.services.postgres.environment.OTEL_SERVICE_NAME, undefined, 'a store is not instrumented');
  assert.ok(Object.values(doc.services).every((s) => !Object.keys(s.depends_on ?? {}).includes('ks-otel')), 'nothing waits for it');
  // a project's own traces endpoint would win over the generic one: it is pointed at the env's collector too
  const own = vf();
  own.services['file-service'].environment = { ...own.services['file-service'].environment, OTEL_EXPORTER_OTLP_TRACES_ENDPOINT: 'http://jaeger:4318/v1/traces', OTEL_BSP_SCHEDULE_DELAY: '2000' };
  const fs = renderCompose(own, spec({ otel: true }), ctx()).doc.services['file-service'].environment;
  assert.deepEqual([fs.OTEL_EXPORTER_OTLP_TRACES_ENDPOINT, fs.OTEL_BSP_SCHEDULE_DELAY], ['http://ks-otel:4318/v1/traces', '2000']);
  // a service that says it speaks gRPC (an exporter chosen as gRPC in code: Go's otlptracegrpc, Rust's tonic), in its
  // compose or in the env's overlay, keeps it and goes to the gRPC port; one that says http/json keeps it on the HTTP one
  const grpc = vf();
  grpc.services['batch-service'].environment = { OTEL_EXPORTER_OTLP_PROTOCOL: 'grpc' };
  grpc.services['notification-service'].environment = { OTEL_EXPORTER_OTLP_PROTOCOL: 'http/json', OTEL_EXPORTER_OTLP_TRACES_PROTOCOL: 'grpc' };
  const g = renderCompose(grpc, spec({ otel: true, overlay: { services: { 'file-service': { environment: { OTEL_EXPORTER_OTLP_PROTOCOL: 'grpc' } } } } }), ctx()).doc.services;
  assert.deepEqual([g['batch-service'].environment.OTEL_EXPORTER_OTLP_ENDPOINT, g['batch-service'].environment.OTEL_EXPORTER_OTLP_PROTOCOL], ['http://ks-otel:4317', 'grpc']);
  assert.deepEqual([g['file-service'].environment.OTEL_EXPORTER_OTLP_ENDPOINT, g['file-service'].environment.OTEL_EXPORTER_OTLP_PROTOCOL], ['http://ks-otel:4317', 'grpc']);
  const ns = g['notification-service'].environment;
  assert.deepEqual([ns.OTEL_EXPORTER_OTLP_ENDPOINT, ns.OTEL_EXPORTER_OTLP_PROTOCOL, ns.OTEL_EXPORTER_OTLP_TRACES_ENDPOINT, ns.OTEL_EXPORTER_OTLP_TRACES_PROTOCOL], ['http://ks-otel:4318', 'http/json', 'http://ks-otel:4317', 'grpc']);
  // a joint env: on every project's network
  const nets = [{ key: 'ks', name: 'p', subnet: 7 }, { key: 'a', name: 'p-a', subnet: 8 }];
  const netOf = Object.fromEntries(Object.keys(vf().services).map((n) => [n, 'a']));
  assert.deepEqual(Object.keys(renderCompose(vf(), spec({ otel: true }), ctx({ nets, netOf })).doc.services['ks-otel'].networks), ['ks', 'a']);
  const cfg = parse(OTEL_CONFIG) as { exporters: { file: { path: string } }; service: { pipelines: Record<string, { exporters: string[] }> } };
  assert.deepEqual([cfg.exporters.file.path, cfg.service.pipelines.traces.exporters], ['/ks/otel/spans.jsonl', ['file']]);
});

test('a run reads the collector’s file into its evidence: the window’s spans, masked, beside the tap’s exchanges', async () => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'laru-otel-')));
  writeFileSync(join(dir, 'docker'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
  const ws = { root: join(dir, 'ws'), app: 'shop' } as Workspace;
  const otel = join(ws.root, '.laru', 'envs', 'local', 'tap', 'otel');
  mkdirSync(otel, { recursive: true });
  copyFileSync(FIXTURE, join(otel, 'spans.jsonl'));
  // the collector still writing its last export as the run reads: that line is read next time
  appendFileSync(join(otel, 'spans.jsonl'), readFileSync(FIXTURE, 'utf8').split('\n')[1].slice(0, 200));
  // the rotated file, older: its span is out of the window
  writeFileSync(join(otel, 'spans-2027-01-15T08-00-00.000.jsonl'), JSON.stringify({ resourceSpans: [{ resource: { attributes: [{ key: 'service.name', value: { stringValue: 'shop-api' } }] }, scopeSpans: [{ spans: [{ spanId: 'a1', traceId: 't', name: 'GET /old', startTimeUnixNano: '1700000000000000000', endTimeUnixNano: '1700000000001000000' }] }] }] }) + '\n');
  const m = { text: (s: string) => s.replace('card declined', '••••'), body: (s: string) => s } as unknown as Masker;
  const run = join(dir, 'run');
  const path = process.env.PATH;
  process.env.PATH = `${dir}:${path}`;
  try {
    const T = 1_800_000_001_000;
    const c = await capture(ws, 'local', undefined, T - 1000, T + 5000, m, run, { kafka: false });
    assert.deepEqual(c.spans.map((s) => [s.service, s.name, s.ms, s.error]), [['shop-api', 'POST /refunds', 250.5, undefined], ['shop-api', 'INSERT shop.refunds', 2.3, undefined], ['payments', 'POST /charges/{id}/refund', 140, '••••']]);
    const raw = readFileSync(join(run, 'raw', 'spans.jsonl'), 'utf8').split('\n').map((l) => JSON.parse(l) as Span);
    assert.equal(raw.length, 3);
    assert.equal(raw[2].error, '••••', 'the evidence keeps them masked');
    assert.deepEqual((await capture(ws, 'local', undefined, T - 1000, T + 5000, m, undefined, { kafka: false })).spans, [], 'a live view does not read them');
    forgetValues(ws, 'local');
    assert.deepEqual((await capture(ws, 'local', undefined, T - 1000, T + 5000, m, run, { kafka: false })).spans, [], 'an env taken down forgets them');
  } finally { process.env.PATH = path; }
});

test('a hybrid service sends from the host: the env publishes the collector on 127.0.0.1 and its environment points there', async () => {
  const hostPorts = { 'ks-otel': { '4317': 14317, '4318': 14318 } };
  const { doc } = renderCompose(vf(), spec({ otel: true, hybrid: ['file-service'] }), ctx({ hostPorts }));
  assert.deepEqual(doc.services['ks-otel'].ports, ['127.0.0.1:14317:4317', '127.0.0.1:14318:4318']);
  assert.equal(doc.services['file-service'], undefined, 'it runs on the host');
  const ws = { root: realpathSync(mkdtempSync(join(tmpdir(), 'laru-otel-hybrid-'))), app: 'vaultflow', repos: [] } as unknown as Workspace;
  mkdirSync(join(ws.root, '.laru', 'envs', 'local'), { recursive: true });
  writeFileSync(join(ws.root, '.laru', 'envs', 'local', 'normalized.json'), JSON.stringify(vf()));
  writeState(ws, 'local', { subnet: 7, entrance: 4180, ports: hostPorts, hybrid: ['file-service'], lastReadyAt: '2027-01-15T08:00:00.000Z' });
  const h = await hybridEnv(ws, 'local', 'file-service');
  assert.deepEqual([h.env.OTEL_EXPORTER_OTLP_ENDPOINT, h.env.OTEL_EXPORTER_OTLP_PROTOCOL, h.env.OTEL_SERVICE_NAME, h.env.SPRING_PROFILES_ACTIVE], ['http://127.0.0.1:14318', 'http/protobuf', 'file-service', 'docker']);
  writeState(ws, 'local', { subnet: 7, entrance: 4180, ports: {}, hybrid: ['file-service'], lastReadyAt: '2027-01-15T08:00:00.000Z' });
  assert.equal((await hybridEnv(ws, 'local', 'file-service')).env.OTEL_SERVICE_NAME, undefined, 'no collector published, nothing to point at');
});
