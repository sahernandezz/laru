/**
 * The spans an env's OpenTelemetry Collector writes (its file exporter: OTLP JSON, one export request per line) become
 * the trace's spans: per service, with their durations and errors, inside the test's window and on its clock.
 */
import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { assemble } from '../src/assemble.ts';
import { otlpEnd, otlpSpans } from '../src/otel.ts';
import { summarize } from '../src/summarize.ts';
import type { RunInfo, RunnerEvent } from '../src/trace.ts';

const lines = readFileSync(join(import.meta.dirname, 'fixtures', 'otlp-refund.jsonl'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l) as unknown);
const T = 1_800_000_001_000;

test('OTLP JSON lines become spans: service, kind, duration, the error and only the attributes that say what it did', () => {
  const spans = lines.flatMap(otlpSpans);
  assert.deepEqual(spans.map((s) => [s.service, s.name, s.kind, s.ms]), [['shop-api', 'POST /refunds', 'server', 250.5], ['shop-api', 'INSERT shop.refunds', 'client', 2.3], ['payments', 'POST /charges/{id}/refund', 'server', 140]], 'the span without an id is left out; a kind by its name too');
  assert.equal(spans[0].t0, T);
  assert.deepEqual(spans[0].attrs, { 'http.request.method': 'POST', 'http.route': '/refunds', 'http.response.status_code': '201' }, 'thread.name is not kept');
  assert.equal(spans[1].parent, '00f067aa0ba902b7');
  assert.equal(spans[0].error, undefined, 'an unset status is no error');
  assert.equal(spans[2].error, 'card declined', 'an error status with no message says its exception');
  assert.equal(otlpEnd(lines[0]), T + 250.5);
  assert.deepEqual(otlpSpans({ nothing: true }), []);
  assert.equal(otlpEnd({}), -Infinity);
});

test('a test carries the spans of its window, on its clock and in its steps, and the agent reads the ones that failed', () => {
  const events: RunnerEvent[] = [
    { e: 'test-begin', t: T - 200, test: 'a', title: 'devolver un pedido', file: 'x.spec.ts', story: true },
    { e: 'video-t0', t: T - 100, test: 'a' },
    { e: 'step-end', t: T + 500, test: 'a', title: 'Pedir la devolución', t0: T - 100, status: 'failed', error: 'expect(…).toHaveText("Devuelto")' },
    { e: 'test-end', t: T + 600, test: 'a', status: 'failed', durationMs: 800, error: 'boom' },
  ];
  const late = { ...otlpSpans(lines[0])[0], id: 'late', t0: T + 60_000, t1: T + 60_010 };
  const [t] = assemble({ run: '7', flow: 'devolver', env: 'local', events, traffic: [], peers: {}, spans: [...lines.flatMap(otlpSpans), late] }).traces;
  assert.deepEqual(t.spans?.map((s) => [s.service, s.t0, s.t1, s.step]), [['shop-api', 100, 351, 1], ['shop-api', 110, 112, 1], ['payments', 200, 340, 1]], 'relative to the video, the late one out of the window');
  const run = { id: '7', env: 'local', status: 'failed', results: { devolver: { status: 'failed' } } } as unknown as RunInfo;
  assert.match(summarize(run, [t]), /spans with errors: payments 1 \(POST \/charges\/\{id\}\/refund: card declined\)/);
  assert.match(summarize(run, [t], { flow: 'devolver', service: 'payments' }), /span payments POST \/charges\/\{id\}\/refund 140 ms ✕ card declined/);
});
