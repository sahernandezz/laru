/**
 * OTLP JSON, as the env's OpenTelemetry Collector writes it with its file exporter (one export request per line), to
 * spans in epoch ms. Pure: the runtime reads the file and masks what it keeps. Enums come as numbers or as their names.
 */
import type { Span } from './trace.ts';

type Value = { stringValue?: string; intValue?: string | number; doubleValue?: number; boolValue?: boolean };
type Attr = { key: string; value?: Value };
interface OtlpSpan { traceId?: string; spanId?: string; parentSpanId?: string; name?: string; kind?: number | string; startTimeUnixNano?: string | number; endTimeUnixNano?: string | number; attributes?: Attr[]; events?: Array<{ name?: string; attributes?: Attr[] }>; status?: { code?: number | string; message?: string } }
interface OtlpRequest { resourceSpans?: Array<{ resource?: { attributes?: Attr[] }; scopeSpans?: Array<{ spans?: OtlpSpan[] }> }> }

const KINDS = ['internal', 'server', 'client', 'producer', 'consumer'] as const;
/** What says what a span did, by the semantic conventions old and new: the rest (headers, ids, hosts' details) stays out. */
const KEEP = new Set(['http.request.method', 'http.method', 'http.route', 'url.path', 'http.target', 'http.response.status_code', 'http.status_code', 'db.system', 'db.system.name', 'db.statement', 'db.query.text', 'db.operation.name', 'messaging.system', 'messaging.destination.name', 'rpc.service', 'rpc.method', 'peer.service', 'server.address']);
const valueOf = (v?: Value) => { const x = v?.stringValue ?? v?.intValue ?? v?.doubleValue ?? v?.boolValue; return x === undefined ? undefined : String(x); };
const attrs = (list: Attr[] = []): Record<string, string> => Object.fromEntries(list.flatMap((a) => { const v = valueOf(a.value); return v === undefined ? [] : [[a.key, v]]; }));
const epochMs = (nano: unknown) => Number(nano) / 1e6;

/** The spans of one export request (a line of the collector's file). */
export function otlpSpans(req: unknown): Span[] {
  const out: Span[] = [];
  for (const rs of (req as OtlpRequest | null)?.resourceSpans ?? []) {
    const service = attrs(rs.resource?.attributes)['service.name'] ?? 'unknown_service';
    for (const s of (rs.scopeSpans ?? []).flatMap((ss) => ss.spans ?? [])) {
      const t0 = epochMs(s.startTimeUnixNano), t1 = epochMs(s.endTimeUnixNano);
      if (!s.spanId || !Number.isFinite(t0) || !Number.isFinite(t1)) continue;
      const kept = Object.entries(attrs(s.attributes)).filter(([k]) => KEEP.has(k)).map(([k, v]) => [k, v.slice(0, 500)]);
      const failed = s.status?.code === 2 || s.status?.code === 'STATUS_CODE_ERROR';
      const thrown = attrs((s.events ?? []).find((e) => e.name === 'exception')?.attributes)['exception.message'];
      const kind = typeof s.kind === 'number' ? KINDS[s.kind - 1] : KINDS.find((k) => s.kind === `SPAN_KIND_${k.toUpperCase()}`);
      out.push({
        id: s.spanId, trace: s.traceId ?? '', ...(s.parentSpanId ? { parent: s.parentSpanId } : {}), service, name: String(s.name ?? ''), ...(kind ? { kind } : {}),
        t0, t1, ms: Math.round((t1 - t0) * 10) / 10, ...(failed ? { error: (s.status?.message || thrown || 'error').slice(0, 500) } : {}), ...(kept.length ? { attrs: Object.fromEntries(kept) } : {}),
      });
    }
  }
  return out;
}

/** A line's newest end, which is when its request was in the window: what `trafficSince` reads a line's time by. */
export const otlpEnd = (req: unknown) => Math.max(-Infinity, ...otlpSpans(req).map((s) => s.t1));
