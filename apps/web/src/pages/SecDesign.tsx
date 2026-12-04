/** «Seguridad»: the parts about the design — threats and their chaos, authorization, trust zones, sensitive data. */
import { Check, Minus, ShieldCheck } from 'lucide-react';
import { useState } from 'react';
import type { Indexed, SecurityContext } from '../api.ts';
import { Explain, Lead, Skeleton } from '../components/ui.tsx';
import { ago, FINDING, findingText, plural, ZONE } from '../lib/es.ts';
import { href, pageOf } from '../lib/route.ts';
import { tr } from '../lib/i18n.ts';
import { Inline } from '../lib/md.tsx';
import { STRIDE_NAME } from './Docs.tsx';
import { nameOf, type Sec } from './secShared.ts';
import { Cut, inScope } from '../components/Scope.tsx';
import { homeOf } from '../lib/sysmap.ts';
import { Filter, Group, Issue, Piece, PieceTitle, Pill, Stat } from './secUi.tsx';

/** How each piece of a threat's evidence stands, in words. */
const PROOF_WHY: Record<string, string> = {
  'flow-passed': tr('el flujo pasa'), 'flow-failed': tr('el flujo falla'), 'flow-not-run': tr('el flujo no se ha ejecutado'),
  'conv-kept': tr('la convención se cumple'), 'conv-broken': tr('la convención se incumple'), 'conv-unchecked': tr('la convención no se pudo comprobar'),
  'finding-open': tr('hay uno abierto'), 'finding-none': tr('ninguno abierto'), 'unknown-ref': tr('no es un flujo, una convención ni un tipo de hallazgo'),
  'chaos-held': tr('los flujos pasan con la pieza caída'), 'chaos-broke': tr('con la pieza caída fallan flujos'), 'chaos-not-run': tr('sin probar el caos'),
};
const PROOF_TONE: Record<string, string> = { ok: 't-ok', failing: 't-err', unknown: 't-idle' };
const refHref = (ref: string) => (/^(flow|conv):/.test(ref) ? pageOf(ref) : undefined);

type ThreatState = 'failing' | 'open' | 'said' | 'proven' | 'accepted';
const STATE_OF = (r: ThreatRow): ThreatState => (r.status === 'accepted' ? 'accepted' : r.status === 'open' ? 'open' : r.proven === 'failing' ? 'failing' : r.proven === 'proven' ? 'proven' : 'said');
const STATE_WORD: Record<ThreatState, string> = { failing: tr('su evidencia falla'), open: tr('abierta'), said: tr('mitigada sin evidencia'), proven: tr('mitigada con evidencia'), accepted: tr('aceptada') };
const STATE_TONE: Record<ThreatState, 'err' | 'warn' | 'ok' | 'idle'> = { failing: 'err', open: 'warn', said: 'warn', proven: 'ok', accepted: 'idle' };
const STRIDE_KEYS = ['spoofing', 'tampering', 'repudiation', 'information-disclosure', 'denial-of-service', 'elevation-of-privilege'];
const STRIDE_LETTER: Record<string, string> = { spoofing: 'S', tampering: 'T', repudiation: 'R', 'information-disclosure': 'I', 'denial-of-service': 'D', 'elevation-of-privilege': 'E' };

/**
 * Amenazas: the Architecture's threat model (STRIDE). The six categories at a glance, each with how many are open and
 * how many are proven; then the threats piece by piece, the open ones and those whose evidence fails first, each opening
 * to its mitigation and its evidence (an abuse case, a convention the code keeps, a finding type, chaos); the decisions
 * about security, and the chaos on the threats of denial of service.
 */
export function Threats({ g, x }: { g: Indexed | null; x: Sec }) {
  const c = x.ctx, [show, setShow] = useState<'todo' | 'all' | ThreatState>('todo'), [stride, setStride] = useState<string | null>(null);
  if (!c) return <Skeleton lines={8} />;
  const rows = c.threats.rows.filter((r) => inScope(g, x.scope, r.element)), model = x.s?.architecture;
  const unkept = c.decisions.filter((d) => !d.checked);
  const n = (st: ThreatState) => rows.filter((r) => STATE_OF(r) === st).length;
  const todo = (r: ThreatRow) => ['failing', 'open', 'said'].includes(STATE_OF(r));
  const shown = rows.filter((r) => (show === 'all' ? true : show === 'todo' ? todo(r) : STATE_OF(r) === show) && (!stride || r.stride === stride));
  const RANK: ThreatState[] = ['failing', 'open', 'said', 'proven', 'accepted'];
  const byElement = [...Map.groupBy(shown, (r) => r.element)].sort((a, b) => b[1].filter(todo).length - a[1].filter(todo).length);
  return (
    <>
      <div className="head"><div><h1>{tr('Amenazas')}</h1><Lead short={tr('Se arregla en tu diseño')}>{tr('El modelo de amenazas de la Arquitectura (STRIDE). Una amenaza mitigada cuenta solo con evidencia: un flujo de abuso que la app rechaza, una convención que el código cumple, un tipo de hallazgo que no está abierto o, en una denegación de servicio, sus flujos pasando con la pieza caída (su columna «Evidencia»). Si la evidencia falla, vuelve a contar como abierta.')}</Lead></div>
        {model && <div className="actions"><a className="btn" href={pageOf(model)}>{tr('Abrir el modelo')}</a></div>}</div>
      {!rows.length ? <section className="panel"><div className="empty">{tr('Sin modelo de amenazas escrito todavía.')}{model ? <> <a className="rowlink" href={pageOf(model)}>{tr('Escribirlo')}</a></> : null}</div></section> : <>
        <div className="stride-grid" role="group" aria-label={tr('Las amenazas por categoría STRIDE')}>
          {STRIDE_KEYS.map((k) => {
            const mine = rows.filter((r) => r.stride === k), open = mine.filter(todo).length, proven = mine.filter((r) => STATE_OF(r) === 'proven').length;
            return (
              <button key={k} type="button" className={`stride-tile${stride === k ? ' on' : ''}${open ? ' bad' : mine.length ? ' good' : ''}`} aria-pressed={stride === k} onClick={() => setStride(stride === k ? null : k)}>
                <span className="stride-l" aria-hidden="true">{STRIDE_LETTER[k]}</span>
                <span className="stride-n">{STRIDE_NAME[k] ?? k}</span>
                <span className="stride-c">{mine.length ? <><b className="num">{open}</b> {tr('por resolver')} · <span className="num">{proven}</span> {tr('probadas')}</> : <span className="faint">{tr('ninguna modelada')}</span>}</span>
              </button>
            );
          })}
        </div>
        <Filter label={tr('Qué amenazas')} value={show} onChange={setShow} options={[
          { key: 'todo', label: tr('Por resolver'), n: rows.filter(todo).length }, { key: 'failing', label: tr('Evidencia que falla'), n: n('failing') },
          { key: 'proven', label: tr('Probadas'), n: n('proven') }, { key: 'accepted', label: tr('Aceptadas'), n: n('accepted') }, { key: 'all', label: tr('Todas'), n: rows.length },
        ]} />
        {!byElement.length ? <p className="sec-ok"><ShieldCheck aria-hidden="true" />{stride ? tr('Ninguna de esta categoría en este filtro.') : tr('Nada en este filtro.')}</p> : (
          <section className="panel">
            <header><h3>{tr('Pieza a pieza')}</h3><div className="meta faint">{plural(shown.length, tr('amenaza'), tr('amenazas'))}</div></header>
            {byElement.map(([element, list]) => (
              <Group key={element} title={<PieceTitle g={g} element={element} />} n={list.length} why={tr('{n} por resolver de {all}', { n: list.filter(todo).length, all: list.length })}>
                <Cut><div className="scroll-x"><table className="t sec-t">
                  <thead><tr><th style={{ width: '15%' }}>{tr('Categoría')}</th><th style={{ width: '34%' }}>{tr('Amenaza')}</th><th>{tr('Mitigación y evidencia')}</th><th style={{ width: '14%' }}>{tr('Estado')}</th></tr></thead>
                  <tbody>{[...list].sort((a, b) => RANK.indexOf(STATE_OF(a)) - RANK.indexOf(STATE_OF(b))).map((t) => { const st = STATE_OF(t); return (
                    <tr key={`${t.architecture}${t.index}`}>
                      <td className="two">{STRIDE_NAME[t.stride] ?? t.stride}</td>
                      <td className="two"><Inline text={t.threat} /></td>
                      <td className="two">{t.mitigation ? <Inline text={t.mitigation} /> : <span className="err-ink">{tr('Sin mitigación escrita.')}</span>}
                        {t.status === 'mitigated' && (t.proof.length ? <span className="sub sec-proof">{t.proof.map((p) => { const to = refHref(p.ref), label = FINDING[p.ref] ?? p.ref; return <span key={p.ref} className={PROOF_TONE[p.state]}>{to ? <a className="rowlink" href={to}>{label}</a> : label}<span className="faint">{PROOF_WHY[p.why]}</span></span>; })}</span>
                          : <span className="sub">{tr('Sin evidencia: escribe en su «Evidencia» un flujo de abuso, una convención o un tipo de hallazgo.')}</span>)}
                        <span className="sub"><a className="rowlink" href={pageOf(t.architecture)}>{tr('Verla en el modelo')}</a>{(st === 'open' || st === 'said') && t.stride !== 'denial-of-service' ? <> · <a className="rowlink" href={href('security', 'replay')}>{tr('Crear su caso de abuso')}</a></> : null}</span></td>
                      <td className="two"><Pill tone={STATE_TONE[st]}>{STATE_WORD[st]}</Pill></td>
                    </tr>
                  ); })}</tbody>
                </table></div></Cut>
              </Group>
            ))}
          </section>
        )}
      </>}
      {c.decisions.length > 0 && (
        <section className="panel sec-block">
          <header><h3>{tr('Decisiones de seguridad')}</h3><div className="meta faint">{unkept.length ? tr('{n} solo se cumplen de memoria', { n: unkept.length }) : tr('una convención con regla mantiene cada una')}</div></header>
          <div className="body"><ul className="sec-items">{c.decisions.map((d) => (
            <Issue key={d.id} tone={d.checked ? 'ok' : 'warn'} title={<a className="rowlink" href={pageOf(d.id)}>{d.title}</a>}
              aside={d.checked ? <span className="faint">{tr('la cumple {c}', { c: d.conventions.join(', ') })}</span> : <a className="btn sm" href={href('docs', 'new', 'convention', d.parent ?? '-')}>{tr('Escribir la convención')}</a>}
              where={d.checked ? undefined : d.conventions.length ? tr('la nombra {c}, sin regla', { c: d.conventions.join(', ') }) : tr('ninguna convención la mantiene')} />
          ))}</ul></div>
        </section>
      )}
      <Chaos rows={rows.filter((r) => r.stride === 'denial-of-service')} />
      {(c.abuse.cases.length > 0 || c.abuse.uncovered.length > 0) && <p className="faint">{tr('Los casos de abuso que prueban estas amenazas, y los que faltan, están en «Reproducir».')} <a className="rowlink" href={href('security', 'replay')}>{tr('Ir a Reproducir')}</a></p>}
      {x.suggested.length > 0 && <p className="faint">{plural(x.suggested.length, tr('amenaza sugerida por el mapa sin modelar'), tr('amenazas sugeridas por el mapa sin modelar'))}{model ? <> · <a className="rowlink" href={pageOf(model)}>{tr('verlas en la Arquitectura')}</a></> : null}</p>}
    </>
  );
}

type ThreatRow = SecurityContext['threats']['rows'][number];
/**
 * Caos: each threat of denial of service with what taking its piece down did to the flows that use it (laru security
 * chaos): they all passed, or the ones that failed and where; a threat not tested yet says how to test it.
 */
function Chaos({ rows }: { rows: ThreatRow[] }) {
  if (!rows.length) return null;
  const broke = rows.filter((r) => r.chaos?.outcome === 'broke').length;
  return (
    <section className="panel sec-block">
      <header><h3>{tr('Caos')}</h3><Explain as="div" className="meta faint">{tr('cada amenaza de denegación de servicio: su pieza caída mientras se juegan los flujos que la usan')}</Explain></header>
      <div className="body"><ul className="sec-items">{rows.map((t) => {
        const c = t.chaos, failed = (c?.tested ?? []).filter((x) => x.status !== 'passed' && x.status !== 'cached');
        return (
          <li key={`${t.architecture}${t.index}`} className={!c || c.outcome === 'skipped' ? 't-idle' : c.outcome === 'held' ? 't-ok' : 't-err'}>
            <code>{c?.piece ?? t.element}</code><span className="grow" />
            <span className="faint">{!c ? tr('sin probar') : c.outcome === 'held' ? (c.tested.length === 1 ? tr('aguanta: su único flujo pasa sin ella') : tr('aguanta: los {n} flujos pasan sin ella', { n: c.tested.length })) : c.outcome === 'broke' ? (c.tested.length === 1 ? tr('su único flujo falla sin ella') : tr('{n} de {all} flujos fallan sin ella', { n: failed.length, all: c.tested.length })) : tr('sin tumbar')}</span>
            {c?.run && <a className="rowlink faint" href={href('runs', c.run)}>{`run ${c.run}`}</a>}
            <span className="sec-text faint"><Inline text={t.threat} /></span>
            {c?.outcome === 'broke' && <span className="sec-text">{failed.map((x) => (x.failedStep ? tr('{flow} falla en «{step}»', { flow: x.flow, step: x.failedStep }) : tr('{flow} falla', { flow: x.flow }))).join('; ')}</span>}
            {c?.skipped && <span className="sec-text faint">{c.skipped}</span>}
            {c && c.left.length > 0 && <span className="sec-text faint">{tr('Sin jugar: {f}', { f: c.left.map((x) => x.flow).join(', ') })}</span>}
            {!c && <span className="sec-text faint">{tr('laru security chaos f-… la tumba y juega los flujos que la usan.')}</span>}
          </li>
        );
      })}</ul>
      {broke > 0 && <p className="faint" style={{ margin: '10px 0 0' }}>{tr('Una pieza cuya caída rompe flujos es un hallazgo, salvo que el riesgo esté aceptado. Escribe «chaos» en la «Evidencia» de la amenaza para que su mitigación dependa de que aguante.')}</p>}
      </div>
    </section>
  );
}
type Need = { need: string; roles?: string[] };
/** Whether a caller may call an operation, as its «Auth» says: anyone, anyone with a session, or one of its roles. */
const allows = (d: Need | undefined, who: string): boolean | undefined => {
  if (!d) return undefined;
  if (d.need === 'none') return true;
  if (who === 'anon') return false;
  if (d.need === 'required') return true;
  return who !== 'session' && (d.roles ?? []).some((r) => r.toLowerCase().replace(/^role_/, '') === who);
};
const needWord = (d: Need) => (d.need === 'none' ? tr('nada') : d.need === 'required' ? tr('una sesión') : tr('roles: {r}', { r: (d.roles ?? []).join(', ') }));

/**
 * Autorización: who may call each operation, as its contract's «Auth» says (anyone, a session, a role), against what
 * its endpoint's code asks. An operation that says nothing is a hole that shows; one whose code asks otherwise, a red one.
 */
type Call = NonNullable<SecurityContext['authz']['tested']>['calls'][number];
/** What the app did with a column's caller in the newest authorization tests: nobody by itself, a role by its identity, «con sesión» by all of them. */
const realOf = (calls: Call[], key: string): Call['got'] | undefined => {
  const mine = calls.filter((c) => (key === 'anon' ? c.who === 'anon' : key === 'session' ? c.who !== 'anon' : c.role === key));
  if (!mine.length) return undefined;
  return mine.some((c) => c.got === 'allowed') ? 'allowed' : mine.every((c) => c.got === 'denied') ? 'denied' : 'unclear';
};
const REAL: Record<Call['got'], string> = { allowed: tr('En marcha lo dejó pasar'), denied: tr('En marcha lo rechazó'), unclear: tr('En marcha no quedó claro: la petición falló por otra cosa') };

export function Authz({ g, x }: { g: Indexed | null; x: Sec }) {
  const a = x.ctx?.authz;
  if (!a) return <Skeleton lines={8} />;
  const ops = a.ops.filter((o) => inScope(g, x.scope, o.service));
  const t = a.tested, open = (t?.calls ?? []).filter((c) => c.expected === false && c.got === 'allowed' && inScope(g, x.scope, c.service)).length;
  const callsOf = (o: { contract: string; op: string }) => (t?.calls ?? []).filter((c) => c.contract === o.contract && c.op === o.op);
  const dot = (ok: boolean | undefined, r: Call['got'] | undefined) => (r ? <i className={`real t-${r === 'unclear' ? 'idle' : r === 'allowed' && ok === false ? 'err' : r === 'denied' && ok ? 'warn' : 'ok'}`} title={REAL[r]} /> : null);
  const cols = [{ key: 'anon', label: tr('Sin sesión') }, { key: 'session', label: tr('Con sesión') }, ...a.roles.map((r) => ({ key: r, label: r }))];
  const declared = ops.filter((o) => o.declared), undeclared = Map.groupBy(ops.filter((o) => !o.declared), (o) => o.contract);
  // what the code asks, said once for every operation it covers: a rule over /graphql/** is one line, not one per operation
  const byCode = [...Map.groupBy(ops, (o) => (o.code ? `${needWord(o.code)} (${o.code.via})` : ''))].sort((p, q) => q[1].length - p[1].length);
  /** An operation as a chip: what the app did with someone with no session, when it was tested. */
  const chip = (o: (typeof a.ops)[number]) => { const r = realOf(callsOf(o), 'anon'); return <span key={o.op} className={`op-chip${r === 'allowed' ? ' t-warn' : r === 'denied' ? ' t-ok' : ''}`} title={r ? `${tr('Sin sesión')}: ${REAL[r]}` : undefined}><code>{o.op}</code></span>; };
  return (
    <>
      <div className="head"><div><h1>{tr('Autorización')}</h1><Lead short={tr('Quién puede llamar cada operación, y qué pide su código')}>{tr('Lo que dice la columna «Auth» de cada operación de los contratos (none: cualquiera; required: con sesión; roles: a, b: solo esos roles), contra lo que pide el código de su endpoint. Una operación sin «Auth» es un hueco: nadie decidió quién puede llamarla. Las pruebas de autorización lo comprueban contra el aplicativo en marcha.')}</Lead></div></div>
      <div className="fh-band sec-band">
        <Stat k={tr('Sin «Auth» declarado')} n={a.undeclared} of={tr('de {n} operaciones', { n: a.ops.length })} tone={a.undeclared ? 'warn' : 'ok'} s={a.undeclared ? tr('nadie decidió quién puede llamarlas') : tr('todas dicen quién puede llamarlas')} />
        <Stat k={tr('El código pide otra cosa')} n={a.mismatched} of={a.mismatched === 1 ? tr('operación') : tr('operaciones')} tone={a.mismatched ? 'bad' : undefined} s={a.roles.length ? tr('roles: {r}', { r: a.roles.join(', ') }) : tr('ningún rol declarado todavía')} />
        <Stat k={tr('En marcha')} n={t ? open : '—'} of={t ? tr('dejan pasar a quien no deben') : tr('sin probar')} tone={open ? 'bad' : undefined}
          s={t ? tr('{n} llamadas en {env}, {ago}', { n: t.calls.length, env: t.env, ago: ago(t.at) }) : <>{tr('Pruébalo en el entorno de un flujo:')} <code>laru security authz f-…</code></>} />
      </div>
      <section className="panel">
        <header><h3>{tr('Lo que pide el código')}</h3><Explain as="div" className="meta faint">{tr('cada regla una vez, con las operaciones que cubre')}</Explain></header>
        <Cut><div className="scroll-x"><table className="t sec-t">
          <thead><tr><th style={{ width: '38%' }}>{tr('Regla del código')}</th><th style={{ width: '18%' }}>{tr('Servicio')}</th><th>{tr('Operaciones')}</th></tr></thead>
          <tbody>{byCode.map(([rule, ops]) => {
            const tone = !rule ? 'warn' : ops.some((o) => o.mismatch) ? 'err' : ops[0].code?.need === 'none' ? 'warn' : 'ok', svc = [...new Set(ops.map((o) => o.service).filter(Boolean))] as string[];
            return (
              <tr key={rule}>
                <td className="two">{rule ? <code className="sec-code-w">{rule}</code> : <span className="faint">{tr('su código no dice nada')}</span>}<span className="sub"><Pill tone={tone}>{tone === 'err' ? tr('el contrato dice otra cosa') : tone === 'warn' ? tr('deja entrar a cualquiera') : tr('pide sesión o rol')}</Pill></span></td>
                <td className="two">{svc.length ? svc.map((id) => <Piece key={id} g={g} id={id} />) : '—'}</td>
                <td className="two"><details className="op-more"><summary>{plural(ops.length, tr('operación'), tr('operaciones'))}</summary><span className="op-chips">{ops.map(chip)}</span></details></td>
              </tr>
            );
          })}</tbody>
        </table></div></Cut>
      </section>
      {undeclared.size > 0 && (
        <section className="panel">
          <header><h3>{tr('Sin «Auth» declarado')}</h3><div className="meta faint">{plural(ops.filter((o) => !o.declared).length, tr('operación'), tr('operaciones'))}</div></header>
          <div className="body" style={{ paddingBottom: 0 }}><p className="faint sec-lede">{tr('Nadie decidió quién puede llamarlas. Escribe su «Auth» en el contrato (none, required o roles: a, b): Laru comprobará que el código lo pide, y las pruebas de autorización, que la app en marcha lo cumple. En ámbar, las que en marcha dejaron entrar a quien no tenía sesión.')}</p></div>
          <Cut><div className="scroll-x"><table className="t sec-t">
            <thead><tr><th style={{ width: '22%' }}>{tr('Contrato')}</th><th style={{ width: '18%' }}>{tr('Servicio')}</th><th>{tr('Operaciones sin «Auth»')}</th><th className="r" style={{ width: '16%' }} /></tr></thead>
            <tbody>{[...undeclared].map(([contract, ops]) => { const svc = [...new Set(ops.map((o) => o.service).filter(Boolean))] as string[]; return (
              <tr key={contract}>
                <td className="two"><a className="rowlink" href={pageOf(contract)}><b>{contract.replace(/^ctr:/, '')}</b></a><span className="sub">{plural(ops.length, tr('operación'), tr('operaciones'))}</span></td>
                <td className="two">{svc.length ? svc.map((id) => <Piece key={id} g={g} id={id} />) : '—'}</td>
                <td className="two"><span className="op-chips">{ops.map(chip)}</span></td>
                <td className="two r"><a className="btn sm" href={pageOf(contract)}>{tr('Escribir el «Auth»')}</a></td>
              </tr>
            ); })}</tbody>
          </table></div></Cut>
        </section>
      )}
      {declared.length > 0 && (
        <section className="panel sec-block">
          <header><h3>{tr('Quién puede llamar cada operación')}</h3><Explain as="div" className="meta faint">{tr('las que declaran su «Auth»; el punto, lo que hizo la app en marcha')}</Explain></header>
          <div className="scroll-x"><table className="t authz">
            <thead><tr><th>{tr('Operación')}</th>{cols.map((c) => <th key={c.key} className="c">{c.label}</th>)}<th>{tr('Lo que pide el código')}</th></tr></thead>
            {[...Map.groupBy(declared, (o) => o.contract)].map(([contract, ops]) => (
              <tbody key={contract}>
                <tr className="grp"><th colSpan={cols.length + 2} scope="colgroup"><a className="rowlink" href={pageOf(contract)}>{contract.replace(/^ctr:/, '')}</a><span className="faint"> · {plural(ops.length, tr('operación'), tr('operaciones'))}</span></th></tr>
                {ops.map((o, i) => (
                  <tr key={i} className={o.mismatch ? 'mismatch' : undefined}>
                    <td><code>{o.op}</code></td>
                    {cols.map((c) => { const ok = allows(o.declared, c.key), r = realOf(callsOf(o), c.key); return <td key={c.key} className={`c ${ok ? 'yes' : 'no'}`} aria-label={ok ? tr('puede') : tr('no puede')}>{ok ? <Check aria-hidden="true" /> : <Minus aria-hidden="true" />}{dot(ok, r)}</td>; })}
                    <td>{o.code ? <span className={o.mismatch ? 'err-ink' : 'faint'}>{needWord(o.code)} <span className="faint">({o.code.via})</span></span> : <span className="faint">{tr('su código no dice nada')}</span>}</td>
                  </tr>
                ))}
              </tbody>
            ))}
          </table></div>
        </section>
      )}
      {t && (t.identities.some((i) => !i.signedIn) || t.untried.length > 0) && <p className="faint">
        {t.identities.filter((i) => !i.signedIn).map((i) => tr('{name} no pudo iniciar sesión: {why}.', { name: i.name, why: i.why ?? '' })).join(' ')}
        {t.untried.length ? ` ${tr('{n} operaciones sin probar: ni tienen ejemplo ni las envía un flujo.', { n: t.untried.length })}` : ''}</p>}
    </>
  );
}

const ZONE_ORDER = ['internet', 'perimeter', 'internal', 'data'] as const;
/** What each zone holds, in a sentence. */
const ZONE_WHY: Record<string, string> = { internet: tr('Lo que está fuera de tu control: los sistemas de otros.'), perimeter: tr('Lo que recibe llamadas de fuera: lo primero que alcanza un atacante.'), internal: tr('Lo que solo llama el propio sistema.'), data: tr('Donde se guardan los datos: lo que más hay que proteger.') };
/** Why Laru proposes a zone, in a few words. */
const WHY: Record<string, string> = { external: tr('sistema externo'), store: tr('almacén'), front: tr('front web'), 'open-endpoints': tr('recibe llamadas sin sesión'), internal: tr('solo lo llama el sistema'), infra: tr('infraestructura del compose') };
const WAY: Record<string, string> = { out: tr('sale a una zona menos confiable: ¿por TLS, con qué credenciales?'), skips: tr('se salta una zona'), in: tr('entra a la zona siguiente') };

/**
 * Zonas de confianza: each service, store and external system in its zone, from the least trusted to the most, as the
 * Architecture says or as Laru proposes; the calls between zones; what publishes a port outside its zone.
 */
export function Zones({ g, x }: { g: Indexed | null; x: Sec }) {
  const z = x.ctx?.zones;
  if (!z || !x.ctx) return <Skeleton lines={8} />;
  const found = x.ctx.findings.filter((f) => f.type.startsWith('zone-') && inScope(g, x.scope, f.subject));
  const crossings = z.crossings.filter((c) => inScope(g, x.scope, c.from) || inScope(g, x.scope, c.to));
  const elements = z.elements.filter((e) => inScope(g, x.scope, e.element));
  const proposed = z.elements.filter((e) => !e.declared).length, exposed = z.elements.filter((e) => (e.zone === 'data' || e.zone === 'internal') && e.ports.length);
  return (
    <>
      <div className="head"><div><h1>{tr('Zonas de confianza')}</h1><Lead short={tr('Dónde está cada pieza, y qué cruza de una zona a otra')}>{tr('Cada servicio, almacén y sistema externo en su zona, de la menos confiable a la más: internet, perímetro (lo que recibe llamadas de fuera), interna (lo que solo llama el sistema) y datos. Lo que la Arquitectura no ubica, Laru lo propone desde el mapa. Se avisa de un almacén o un servicio interno que publica un puerto hacia fuera, y de una llamada que se salta una zona.')}</Lead></div>
        {x.s?.architecture && <div className="actions"><a className="btn" href={pageOf(x.s.architecture)}>{tr('Escribir las zonas')}</a></div>}</div>
      <div className="fh-band sec-band">
        <Stat k={tr('Ubicadas')} n={z.elements.length - proposed} of={tr('de {n} piezas', { n: z.elements.length })} tone={proposed ? 'warn' : 'ok'} s={proposed ? tr('{n} solo propuestas por Laru: confírmalas en la Arquitectura', { n: proposed }) : tr('la Arquitectura ubica cada una')} />
        <Stat k={tr('Publican un puerto fuera')} n={exposed.length} of={exposed.length === 1 ? tr('pieza interna o de datos') : tr('piezas internas o de datos')} tone={exposed.length ? 'bad' : 'ok'} s={exposed.length ? exposed.map((e) => `${e.name} ${e.ports.join(', ')}`).join(' · ') : tr('nada interno se alcanza desde fuera')} />
        <Stat k={tr('Cruces de zona')} n={z.crossings.length} of={tr('llamadas entre zonas')} tone={z.crossings.some((c) => c.way === 'skips') ? 'warn' : undefined} s={tr('{n} se saltan una zona', { n: z.crossings.filter((c) => c.way === 'skips').length })} />
      </div>
      <section className="panel">
        <header><h3>{tr('Cada pieza en su zona')}</h3><div className="meta faint">{tr('de la menos confiable a la más')}</div></header>
        {ZONE_ORDER.map((zone) => ({ zone, list: elements.filter((e) => e.zone === zone) })).filter((grp) => grp.list.length).map(({ zone, list }) => (
          <Group key={zone} title={<><span className={`zone-dot z-${zone}`} aria-hidden="true" />{ZONE[zone]}</>} n={list.length} why={ZONE_WHY[zone]}>
            <Cut><div className="scroll-x"><table className="t sec-t">
              <thead><tr><th style={{ width: '30%' }}>{tr('Pieza')}</th><th>{tr('Por qué está aquí')}</th><th style={{ width: '30%' }}>{tr('Publica en el anfitrión')}</th></tr></thead>
              <tbody>{list.map((e) => {
                const out = (zone === 'data' || zone === 'internal') && e.ports.length > 0;
                return (
                  <tr key={e.element}>
                    <td className="two"><Piece g={g} id={e.element} /></td>
                    <td className="two">{e.declared ? (e.said ?? tr('declarada en la Arquitectura')) : <>{tr('propuesta por Laru')}<span className="sub">{WHY[e.why ?? ''] ?? ''}</span></>}</td>
                    <td className="two">{e.ports.length ? <Pill tone={out ? 'err' : 'idle'}>{e.ports.join(', ')}</Pill> : <span className="faint">{tr('nada')}</span>}{out && <span className="sub">{tr('se alcanza desde fuera saltándose las demás zonas')}</span>}{(e.local ?? []).length > 0 && <span className="sub">{tr('{p} solo en esta máquina', { p: e.local!.join(', ') })}</span>}</td>
                  </tr>
                );
              })}</tbody>
            </table></div></Cut>
          </Group>
        ))}
      </section>
      {found.length > 0 && (
        <section className="panel"><header><h3>{tr('Lo que hay que arreglar')}</h3><div className="meta faint">{found.length}</div></header>
          <Cut><div className="scroll-x"><table className="t sec-t">
            <thead><tr><th style={{ width: '22%' }}>{tr('Hallazgo')}</th><th style={{ width: '20%' }}>{tr('Pieza')}</th><th>{tr('Qué pasa')}</th></tr></thead>
            <tbody>{found.map((f, i) => (
              <tr key={i}><td className="two"><Pill tone={f.severity === 'error' ? 'err' : f.severity === 'warning' ? 'warn' : 'idle'}>{FINDING[f.type] ?? f.type}</Pill></td><td className="two"><Piece g={g} id={f.subject} /></td><td className="two">{findingText({ ...f, key: `${f.type}:${f.subject}` })}</td></tr>
            ))}</tbody>
          </table></div></Cut></section>
      )}
      {crossings.length > 0 && (
        <section className="panel"><header><h3>{tr('Lo que cruza de una zona a otra')}</h3><div className="meta faint">{crossings.length}</div></header>
          <Cut><div className="scroll-x"><table className="t sec-t">
            <thead><tr><th style={{ width: '24%' }}>{tr('Desde')}</th><th style={{ width: '24%' }}>{tr('Hasta')}</th><th>{tr('Qué cruza')}</th></tr></thead>
            <tbody>{crossings.map((c, i) => (
              <tr key={i}><td className="two"><Piece g={g} id={c.from} /><span className="sub">{ZONE[c.fromZone]}</span></td><td className="two"><Piece g={g} id={c.to} /><span className="sub">{ZONE[c.toZone]}</span></td><td className="two"><Pill tone={c.way === 'skips' ? 'warn' : 'idle'}>{WAY[c.way]}</Pill></td></tr>
            ))}</tbody>
          </table></div></Cut></section>
      )}
    </>
  );
}

const CLASS: Record<string, string> = { secret: tr('Secreto'), financial: tr('Financiero'), personal: tr('Personal'), internal: tr('Interno'), public: tr('Público') };
const CLASS_HELP: Record<string, string> = { secret: tr('contraseñas, tokens, llaves: se guardan con hash y no salen nunca'), financial: tr('tarjetas, cuentas: no se guardan en claro'), personal: tr('identifican a una persona: no viajan a donde no hace falta') };

/** Datos sensibles: the personal, financial and secret columns, table by table, with who reads and writes each table. */
export function Data({ g, x }: { g: Indexed | null; x: Sec }) {
  const d = x.ctx?.data;
  if (!d) return <Skeleton lines={8} />;
  // a table belongs to its store and to the services that read and write it
  const mine = (table: string) => inScope(g, x.scope, `tbl:${table}`) || [...(d.tables[table]?.reads ?? []), ...(d.tables[table]?.writes ?? [])].some((sv) => inScope(g, x.scope, sv));
  const byTable = Map.groupBy(d.columns.filter((c) => mine(c.table)), (c) => c.table);
  const proposed = d.columns.filter((c) => !c.declared).length;
  return (
    <>
      <div className="head"><div><h1>{tr('Datos sensibles')}</h1><Lead short={tr('Qué columnas son personales, financieras o secretas, y quién las toca')}>{tr('Cada columna de las tablas que lee el DDL de los proyectos, con su clase: la que dice la tabla «Clasificación de datos» de un Modelo de datos o, si no la tiene, la que Laru propone por su nombre (un correo es personal, una contraseña secreta, una tarjeta financiera). Junto a cada tabla, los servicios que la leen y la escriben.')}</Lead></div></div>
      {proposed > 0 && <p className="api-note">{tr('{n} de {all} propuestas por Laru por su nombre: confírmalas o corrígelas en la tabla «Clasificación de datos» de un Modelo de datos.', { n: proposed, all: d.columns.length })}</p>}
      <div className="fh-band data-band">
        {(['secret', 'financial', 'personal'] as const).map((c) => (
          <div key={c} className={`fh-card cls-${c}`}><span className="k">{CLASS[c]}</span><span className="v"><b className="num">{d.columns.filter((y) => y.class === c).length}</b><span className="faint">{tr('columnas')}</span></span><span className="s">{CLASS_HELP[c]}</span></div>
        ))}
      </div>
      {!d.columns.length ? <section className="panel"><div className="empty">{tr('Ninguna columna personal, financiera ni secreta: o no hay DDL que leer en los proyectos, o sus nombres no lo dicen. Clasifícalas en un Modelo de datos.')}</div></section> : (
        <section className="panel">
          <header><h3>{tr('Tabla a tabla')}</h3><div className="meta faint">{plural(byTable.size, tr('tabla'), tr('tablas'))}</div></header>
          {[...Map.groupBy([...byTable], ([table]) => (g ? homeOf(g, `tbl:${table}`) : ''))].map(([store, tables]) => (
            <Group key={store} title={store.startsWith('tbl:') || !store ? tr('Sin almacén conocido') : <PieceTitle g={g} element={store} />} n={tables.length}>
              <Cut><div className="scroll-x"><table className="t sec-t">
                <thead><tr><th style={{ width: '22%' }}>{tr('Tabla')}</th><th>{tr('Columnas sensibles')}</th><th style={{ width: '18%' }}>{tr('La leen')}</th><th style={{ width: '18%' }}>{tr('La escriben')}</th></tr></thead>
                <tbody>{tables.map(([table, cols]) => (
                  <tr key={table}>
                    <td className="two mono">{table}</td>
                    <td className="two"><span className="cls-cols">{cols.map((c) => <span key={c.column} className={`cls-chip cls-${c.class}`} title={c.why ?? (c.declared ? tr('declarada') : tr('propuesta por su nombre'))}><code>{c.column}</code>{CLASS[c.class]}{!c.declared && <i>{tr('propuesta')}</i>}</span>)}</span></td>
                    <td className="two">{d.tables[table]?.reads.length ? d.tables[table].reads.map((sv) => <Piece key={sv} g={g} id={sv} />) : '—'}</td>
                    <td className="two">{d.tables[table]?.writes.length ? d.tables[table].writes.map((sv) => <Piece key={sv} g={g} id={sv} />) : '—'}</td>
                  </tr>
                ))}</tbody>
              </table></div></Cut>
            </Group>
          ))}
        </section>
      )}
      <Canaries g={g} c={d.canaries} />
      <Exposure g={g} x={d.exposure} />
      <Hashes r={d.hashes} />
    </>
  );
}

/** Secretos guardados: what each secret column keeps, by the shape of a few of its values (never shown). */
function Hashes({ r }: { r?: SecurityContext['data']['hashes'] }) {
  return (
    <section className="panel sec-block" style={{ marginTop: 16 }}>
      <header><h3>{tr('Secretos guardados')}</h3><div className="meta faint">{r ? tr('leídos en {env}, {ago}', { env: r.env, ago: ago(r.at) }) : tr('sin comprobar: laru security hashes <entorno>')}</div></header>
      <div className="body">
        {!r ? <p className="faint">{tr('Laru lee unos pocos valores de cada columna secreta (contraseñas, tokens, códigos) y mira si son un hash lento (bcrypt, argon2, scrypt, PBKDF2), un resumen rápido o el secreto tal cual. Solo guarda los recuentos, nunca un valor.')}</p>
          : !r.columns.length ? <p className="faint">{tr('Ninguna columna de las bases de {env} es secreta, ni por su clase ni por su nombre.', { env: r.env })}</p>
          : <ul className="sec-items">{r.columns.map((c) => (
            <li key={`${c.store}|${c.table}|${c.column}`} className={c.plain ? 't-err' : c.fast ? 't-warn' : c.read ? 't-ok' : 't-idle'}>
              <code>{`${c.table}.${c.column}`}</code><span className="faint">{c.store}</span><span className="grow" />
              <span className="faint">{c.plain ? tr('{n} de {all} tal cual', { n: c.plain, all: c.read }) : c.fast ? tr('{n} de {all} con un resumen rápido (MD5/SHA)', { n: c.fast, all: c.read }) : c.read ? tr('los {n} con hash lento', { n: c.read }) : tr('sin valores todavía')}</span>
            </li>
          ))}</ul>}
        {r && r.skipped.length > 0 && <p className="faint" style={{ margin: '10px 0 0' }}>{tr('Sin leer: {s}', { s: r.skipped.map((x) => `${x.store} (${x.why})`).join('; ') })}</p>}
      </div>
    </section>
  );
}

/**
 * Datos de más: the personal, financial or secret fields the API sends the page and no flow's screen shows nor page
 * sends back (the runner watches both in each run): each is data the answer could leave out.
 */
function Exposure({ g, x }: { g: Indexed | null; x: SecurityContext['data']['exposure'] }) {
  return (
    <section className="panel sec-block" style={{ marginTop: 16 }}>
      <header><h3>{tr('Datos de más')}</h3><div className="meta faint">{tr('lo que la API envía y ningún flujo usa')}</div></header>
      <div className="body">
        {!x.length ? <p className="sec-ok"><ShieldCheck aria-hidden="true" />{tr('Cada campo personal, financiero o secreto que la API envía a la página lo muestra la pantalla de algún flujo, o la página lo guarda o lo vuelve a enviar.')}</p>
          : <ul className="sec-items">{x.map((f) => (
            <li key={`${f.service}|${f.op}|${f.field}`} className={f.class === 'personal' ? 't-warn' : 't-err'}>
              <span className="sec-sev">{CLASS[f.class]}</span><code>{f.field}</code><span className="grow" /><span className="faint">{nameOf(g, f.service)}</span>
              <span className="sec-text faint">{tr('{op} lo envía ({n}×) y ningún flujo lo vio en pantalla ni la página lo guardó o lo reenvió ({flows}). Si el front no lo necesita, que la respuesta no lo lleve; si una pantalla que ningún flujo visita lo muestra, juega un flujo que la visite.', { op: f.op, n: f.n, flows: f.flows.join(', ') })}</span>
            </li>
          ))}</ul>}
      </div>
    </section>
  );
}

const LEAK_WHERE: Record<string, string> = { log: tr('En un log'), url: tr('En una URL'), external: tr('A un externo'), response: tr('En una respuesta'), sql: tr('En SQL tal cual') };
/**
 * Canarios: the sensitive values each flow's actors send (by their name: a password, an email, a card), followed through
 * the run's own trace to where they must not be. What was followed, and where any turned up.
 */
function Canaries({ g, c }: { g: Indexed | null; c: SecurityContext['data']['canaries'] }) {
  const fields = Map.groupBy(c.followed, (f) => f.field);
  return (
    <section className="panel sec-block" style={{ marginTop: 16 }}>
      <header><h3>{tr('Canarios')}</h3><Explain as="div" className="meta faint">{tr('lo que envía cada flujo, seguido por su traza')}</Explain></header>
      <div className="body">
        {!c.followed.length ? <p className="faint">{tr('Ningún flujo ha enviado todavía un dato con nombre de personal, financiero o secreto: cuando lo hagan, Laru lo sigue por su traza.')}</p> : <>
          <div className="cls-cols">{[...fields].map(([field, fs]) => <span key={field} className={`cls-chip cls-${fs[0].class}`}><code>{field}</code>{plural(fs.length, tr('flujo'), tr('flujos'))}</span>)}</div>
          {c.leaks.length ? <ul className="sec-items" style={{ marginTop: 10 }}>{c.leaks.map((l, i) => (
            <li key={i} className={l.class === 'personal' ? 't-warn' : 't-err'}>
              <span className="sec-sev">{LEAK_WHERE[l.where]}</span><code>{l.field}</code><span className="grow" /><a className="rowlink faint" href={pageOf(`flow:${l.flow}`)}>{l.flow}</a>
              <span className="sec-text">{tr('Enviado en {sent}, aparece en {at} de {who}.', { sent: l.sent, at: l.at, who: nameOf(g, l.subject) })}{l.where === 'sql' ? ` ${tr('Se guarda o se compara sin hash.')}` : ''}</span>
            </li>
          ))}</ul> : <p className="sec-ok" style={{ marginTop: 10 }}><ShieldCheck aria-hidden="true" />{tr('Ninguno aparece en un log, una URL ni una llamada a un externo; ningún secreto vuelve en una respuesta ni llega a una consulta tal como se escribió.')}</p>}
        </>}
      </div>
    </section>
  );
}
