/** The vault's checks carry a stable code, and es.ts reads only that: every code has its Spanish, none falls back. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { VarIssue } from '@laru/runtime';
import { admissionText, bindingMatch, BLOCKS, checkName, checkNote, date, dec, plural, gapText, gateFailureText, issueText, lacksText, laruLine, pct, probeText, reasonText, runbooksText, secs, twinText, workspaceError, faultText, findingText, findingTextAfter, importWarning, lastText, rabbitText, redisNote, routeText, size, upError, varIssueText, whyText, type Said } from '../src/lib/es.ts';
import { toSpanish } from '../src/lib/service-es.ts';

const issue = (code: VarIssue['code'], key: string): VarIssue => ({ level: 'error', code, key, service: 'api', at: 'compose.yml:12', message: `${key}: english` });

test('every vault check reads in Spanish, by its code', () => {
  const codes: Array<[VarIssue['code'], string]> = [['missing-var', 'JWT_SECRET'], ['blank-override', 'JWT_SECRET'], ['plain-secret', 'DB_PASSWORD'], ['getenv', 'X'], ['unused-var', 'OLD'], ['type', 'API_PORT'], ['type', 'BILLING_URL']];
  for (const [code, key] of codes) {
    const { title, text } = varIssueText(issue(code, key), 'local');
    assert.ok(title.includes(key) && !text.includes('english'), `${code}: ${title} ${text}`);
  }
  assert.match(varIssueText(issue('type', 'BILLING_URL'), 'local').title, /URL/);
  assert.match(varIssueText(issue('type', 'API_PORT'), 'local').title, /número/);
  assert.deepEqual([...BLOCKS].sort(), ['blank-override', 'missing-var']);
});

test('import warnings and up errors', () => {
  assert.match(importWarning('PIN: shorter than 6 characters, so traces cannot mask it'), /^PIN tiene menos de 6/);
  assert.equal(importWarning('something new'), 'something new');
  assert.deepEqual(upError('api-gateway is unhealthy (probe: curl: (7) refused)', 'local', 'api-gateway'), { title: 'api-gateway no arrancó: no responde.', detail: 'Sonda: curl: (7) refused' });
  assert.equal(upError('api is exited with code 1', 'local', 'api').title, 'api no arrancó: se detuvo, con código 1.');
  assert.equal(upError('2 values are missing:\n  A: …\n  B: …', 'local').vars, true);
  assert.equal(upError('not ready after 90 s: api starting', 'local', 'api').detail, 'api: arrancando');
  assert.equal(upError('boom', 'local').detail, 'boom');
});

test('doctor notes', () => {
  assert.equal(checkNote('8 CPUs, 7.8 GiB'), '8 CPU, 7,8 GiB');
  assert.equal(checkNote('subnet 172.30.1.0/24, entrance :4180'), 'Subred 172.30.1.0/24, entrada :4180');
  assert.equal(checkNote('in keychain'), 'En el llavero del sistema');
  assert.equal(checkNote('5.5.0'), '5.5.0');
});

test('findings read in Spanish from their key and message shapes', () => {
  const f = (type: string, subject: string, detail: string, message: string) => findingText({ key: `${type}:${subject}${detail ? `:${detail}` : ''}`, type, subject, message });
  assert.equal(f('untested-endpoint', 'ep:api-gateway:GET /api/admin/users', '', 'no flow reaches GET /api/admin/users'), 'Ningún flujo recorre GET /api/admin/users.');
  assert.equal(f('contract-drift', 'file-service', 'GET /api/files/{id} 500', 'GET /api/files/{id} answered 500, which ctr:api-de-ficheros does not list among its errors'), 'GET /api/files/{id} respondió 500, y ctr:api-de-ficheros no lo lista entre sus errores.');
  assert.equal(f('contract-drift', 'file-service', 'GET /x', 'GET /x reached file-service and none of its contracts declares it'), 'GET /x llegó a file-service, y ninguno de sus contratos lo declara.');
  // beside the chip that already names its operation, the text does not say it again
  const drift = { key: 'contract-drift:backend:OPTIONS /graphql', type: 'contract-drift', subject: 'backend', message: 'OPTIONS /graphql reached backend and none of its contracts declares it' };
  assert.equal(findingTextAfter(drift, 'OPTIONS /graphql'), 'Llegó a backend, y ninguno de sus contratos lo declara.');
  assert.equal(findingTextAfter(drift, 'GET /x'), 'OPTIONS /graphql llegó a backend, y ninguno de sus contratos lo declara.', 'another operation: the whole text');
  // a secret by its file's name and line, never its rule id; the repo-qualified path stays in the link's title
  const shop = 'shop:back/src/main/java/com/x/jwt/JwtUtils.java';
  assert.equal(f('secret-in-code', shop, 'code-secret:ab12', `${shop}:24 holds a secret (code-secret): move it to the vault or the environment, and rotate it if it ever left this machine`), 'JwtUtils.java:24 tiene un secreto escrito: llévalo al vault o al entorno, y rótalo si alguna vez salió de esta máquina.');
  assert.equal(f('secret-in-code', 'shop:.env', 'env-password:cd34', 'shop:.env:3 holds a secret (env-password): move it'), '.env:3 tiene un secreto escrito: llévalo al vault o al entorno, y rótalo si alguna vez salió de esta máquina.', 'a file at the repo root');
  assert.equal(f('unused-var', 'var:KAFKA_BOOTSTRAP_SERVERS', '', 'KAFKA_BOOTSTRAP_SERVERS: set at app, but nothing in local reads it'), 'KAFKA_BOOTSTRAP_SERVERS tiene valor en aplicativo, y nada en local la lee.');
  assert.equal(f('undeclared-call', 'svc:a', 'svc:b', 'svc:a calls svc:b in runs, and nothing in the code says so'), 'a llama a b en los runs, y nada en el código lo dice.');
  assert.equal(f('table-multi-writer', 'tbl:x', '', 'tbl:x is written by a, b; its owner is a'), 'tbl:x la escriben a, b; su dueño es a.');
  assert.equal(f('flow-unstable', 'flow:x', '', 'flow:x changed result 3 times in its last 5 runs (passed failed passed failed passed)'), 'x cambió de resultado 3 veces en sus últimos 5 runs (correcto, falló, correcto, falló, correcto).');
  assert.equal(f('scenario-broken', 'scn:x', 'local', 'scn:x failed its setup on local: expect(received).toBe(201)'), 'La preparación de scn:x falló en local: expect(received).toBe(201)');
  assert.equal(f('scenario-broken', 'scn:y', 'setup', 'scn:y has no setup to play: docs/scenarios/y/y.setup.ts'), 'scn:y no tiene preparación que jugar: falta docs/scenarios/y/y.setup.ts.');
  assert.equal(f('contract-broken', 'ctr:api-de-devoluciones', 'GET /returns/{id}', 'GET /returns/{id} on local breaks ctr:api-de-devoluciones: `state` is none of requested | approved; `refund` is missing'), 'GET /returns/{id} en local no cumple ctr:api-de-devoluciones: `state` no es ninguno de requested | approved; falta `refund`.');
  assert.equal(f('a11y-violation', 'flow:pagar', 'color-contrast', 'flow:pagar, step 1 «Abrir la tienda»: color-contrast (critical), Elements must meet minimum color contrast ratio thresholds; 4 element(s), first .pay; also in steps 3'),
    'pagar, paso 1 «Abrir la tienda»: incumple color-contrast (crítico), Elements must meet minimum color contrast ratio thresholds; 4 elementos, el primero .pay; también en los pasos 3.');
  assert.equal(f('web-vital-over-budget', 'flow:pagar', 'lcp', 'flow:pagar, step 1 «Abrir la tienda»: LCP 3100 ms, over the budget of 2500 ms (policies.lcp)'), 'pagar, paso 1 «Abrir la tienda»: LCP de 3100 ms, por encima del presupuesto de 2500 ms (policies.lcp).');
  assert.equal(f('web-vital-over-budget', 'flow:pagar', 'cls', 'flow:pagar, step 2 «Elegir»: CLS 0.3, over the budget of 0.1 (policies.cls); also in steps 4'), 'pagar, paso 2 «Elegir»: CLS de 0.3, por encima del presupuesto de 0.1 (policies.cls); también en los pasos 4.');
  assert.equal(f('visual-drift', 'flow:pedir', '', 'flow:pedir: 2 step(s) look different from the screenshots approved in run 4, in run 9; first, step «Pagar»: 1.25% of its pixels'), 'pedir: 2 pasos se ven distintos de las capturas aprobadas en el run 4, en el run 9; el primero, «Pagar»: el 1,25 % de sus píxeles.');
  assert.equal(f('visual-drift', 'flow:pedir', '', 'flow:pedir: 1 step(s) look different from the screenshots approved in run 4, in run 9; first, step «Pagar»: another screen size'), 'pedir: 1 paso se ve distinto de las capturas aprobadas en el run 4, en el run 9; el primero, «Pagar»: otro tamaño de pantalla.');
  assert.equal(f('something-new', 's', '', 'english stays'), 'english stays');
  // production's contrast in a sentence of its own: the aspect by its word, with no parentheses inside parentheses
  assert.equal(f('fidelity-gap', 'env:local', 'external:smtp.gmail.com:mode', 'local: smtp.gmail.com (external) runs sink, mocks/smtp.gmail.com; production: Real: SMTP 587 con STARTTLS y las credenciales de `MAIL_USERNAME` (infra:produccion)'),
    'En local, modo de smtp.gmail.com: sink, mocks/smtp.gmail.com. En producción: Real: SMTP 587 con STARTTLS y las credenciales de `MAIL_USERNAME`. Lo dice infra:produccion.');
  assert.equal(f('fidelity-gap', 'env:local', 'resources:backend:cpus', 'local: backend (resources) runs cpus sin límite; production: 2 (k8s/api.yaml:9)'), 'En local, CPUs de backend: sin límite. En producción: 2. Lo dice k8s/api.yaml:9.');
  // the local value does not say its aspect again
  assert.equal(f('fidelity-gap', 'env:local', 'resources:backend:memory', 'local: backend (resources) runs memoria sin límite; production: 512Mi (k8s/api.yaml:9)'), 'En local, memoria de backend: sin límite. En producción: 512Mi. Lo dice k8s/api.yaml:9.');
  assert.equal(f('fidelity-gap', 'env:local', 'service:backend:profile', 'local: backend (service) runs e-commerce@ba962d6 · perfil docker; production: prod (infra:produccion)'), 'En local, perfil de backend: docker · `e-commerce@ba962d6`. En producción: prod. Lo dice infra:produccion.');
});

test('every passive DAST finding reads in Spanish', () => {
  const f = (type: string, subject: string, detail: string, message: string) => findingText({ key: `${type}:${subject}${detail ? `:${detail}` : ''}`, type, subject, message });
  assert.equal(f('dast-csp', 'svc:portal', '', 'svc:portal answers GET / (an HTML page) without Content-Security-Policy'), 'portal responde GET / (una página HTML) sin `Content-Security-Policy`.');
  assert.equal(f('dast-frame', 'svc:portal', '', 'svc:portal answers GET / (an HTML page) without X-Frame-Options or a CSP frame-ancestors: another site can frame it (clickjacking)'), 'portal responde GET / (una página HTML) sin `X-Frame-Options` ni `frame-ancestors` en su CSP: otro sitio puede enmarcarla (clickjacking).');
  assert.equal(f('dast-referrer', 'svc:portal', '', 'svc:portal answers GET / (an HTML page) without Referrer-Policy'), 'portal responde GET / (una página HTML) sin `Referrer-Policy`.');
  assert.equal(f('dast-hsts', 'env:qa', '', 'env:qa answers GET / over HTTPS without Strict-Transport-Security'), 'env:qa responde GET / por HTTPS sin `Strict-Transport-Security`.');
  assert.equal(f('dast-nosniff', 'svc:api', '', 'svc:api answers GET /refunds without X-Content-Type-Options: nosniff'), 'api responde GET /refunds sin `X-Content-Type-Options: nosniff`.');
  assert.equal(f('dast-cookie', 'svc:api', 'theme:HttpOnly', 'svc:api sets the cookie theme without HttpOnly (POST /refunds)'), 'api pone la cookie theme sin HttpOnly (POST /refunds).');
  assert.equal(f('dast-cors', 'svc:api', '', 'svc:api answers POST /refunds with Access-Control-Allow-Origin: * and Access-Control-Allow-Credentials: true'), 'api responde POST /refunds con Access-Control-Allow-Origin: * y Access-Control-Allow-Credentials: true.');
  assert.equal(f('dast-version', 'svc:portal', 'server', 'svc:portal says what it runs in server: nginx/1.25.3 (GET /)'), 'portal dice lo que corre en `server: nginx/1.25.3` (GET /).');
  assert.equal(f('dast-url-secret', 'svc:api', 'GET /refunds access_token', 'GET /refunds to svc:api carries access_token in its URL'), 'GET /refunds a api lleva access_token en su URL: queda en el historial, en los logs y en el Referer.');
  assert.equal(f('dast-stacktrace', 'svc:api', 'GET /refunds/{id}', 'svc:api answered GET /refunds/{id} 500 with a stack trace (Java) in its body'), 'api respondió GET /refunds/{id} con un 500 y un stack trace (Java) en su cuerpo.');
});

test('a ZAP alert reads in Spanish, its rule\'s name and its proposal as ZAP words them', () => {
  const f = (message: string) => findingText({ key: 'zap:svc:api:40018', type: 'zap', subject: 'svc:api', message });
  assert.equal(f("ZAP: SQL Injection (High risk, CWE-89), 1 place, first mutation rate in name with «Mug' AND '1'='1» on f-comprar: Use prepared statements."),
    "ZAP: SQL Injection (riesgo alto, CWE-89), en 1 sitio, el primero mutation rate en name con «Mug' AND '1'='1», en f-comprar. ZAP propone: «Use prepared statements.»");
  assert.equal(f('ZAP: Application Error Disclosure (Medium risk), 2 places, first POST /orders on f-comprar: '), 'ZAP: Application Error Disclosure (riesgo medio), en 2 sitios, el primero POST /orders, en f-comprar.');
  assert.equal(f('something else'), 'something else');
});

test('a chaos finding reads in Spanish: the piece taken down, the flows it broke and where', () => {
  const f = (message: string) => findingText({ key: 'chaos:ds:replica:arq:architecture#3', type: 'chaos', subject: 'ds:replica', message });
  assert.equal(f('with ds:replica down, 2 of 3 flows that use it fail: comprar at «Paga», ver-panel (run 41 on f-comprar); the threat: Si cae la réplica, fallan las lecturas.'),
    'Al tumbar ds:replica, fallan 2 de 3 flujos que la usan: comprar en «Paga», ver-panel (run 41 en f-comprar). La amenaza: Si cae la réplica, fallan las lecturas.');
  assert.equal(f('with ds:replica down, 1 of 1 flows that use it fail: comprar (run 7 on f-x); the threat: t'), 'Al tumbar ds:replica, falla 1 de 1 flujo que la usa: comprar (run 7 en f-x). La amenaza: t');
});

test('excess data exposure reads in Spanish: what is sent, of what class, and where no screen uses it', () => {
  const f = (message: string) => findingText({ key: 'excess-data-exposure:svc:backend:x', type: 'excess-data-exposure', subject: 'svc:backend', message });
  assert.equal(f('query getMyOrders sends data.getMyOrders[].customer.password (secret) to the page, and no flow saw it on screen nor did the page keep or send it back (flow:ver-pedidos, flow:atender): leave it out of the answer, or play a flow whose screen shows it'),
    'query getMyOrders envía data.getMyOrders[].customer.password (secreto) a la página y ningún flujo lo vio en pantalla ni la página lo guardó o lo reenvió (flow:ver-pedidos, flow:atender): que la respuesta no lo lleve, o juega un flujo cuya pantalla lo muestre.');
  assert.equal(f('other'), 'other');
});

test('a secret stored without a hash reads in Spanish', () => {
  const f = (message: string) => findingText({ key: 'secret-stored-plain:ds:pg:t.c', type: 'secret-stored-plain', subject: 'ds:pg', message });
  assert.equal(f('auth.customer.reset_token keeps 2 of 2 values as given (on local): store a slow hash (bcrypt, argon2, scrypt or PBKDF2), never the secret'), 'auth.customer.reset_token guarda 2 de 2 valores tal cual (en local): guarda un hash lento (bcrypt, argon2, scrypt o PBKDF2), nunca el secreto.');
  assert.equal(f('legacy.users.pwd keeps 4 of 4 values as a fast digest (MD5/SHA, no salt; on local): cracked offline in minutes; use bcrypt, argon2, scrypt or PBKDF2'), 'legacy.users.pwd guarda 4 de 4 valores con un resumen rápido (MD5/SHA, sin sal; en local): se rompe sin conexión en minutos; usa bcrypt, argon2, scrypt o PBKDF2.');
  assert.equal(f('other'), 'other');
});

test('what fails a gate reads in Spanish: a finding as the findings say it, a library by its vulnerabilities counted', () => {
  assert.equal(gateFailureText('svc:frontend answers GET / (an HTML page) without Content-Security-Policy (dast-csp:svc:frontend)'), 'frontend responde GET / (una página HTML) sin `Content-Security-Policy`.');
  assert.equal(gateFailureText('svc:frontend says what it runs in x-powered-by: Next.js (GET /) (dast-version:svc:frontend:x-powered-by)'), 'frontend dice lo que corre en `x-powered-by: Next.js` (GET /).');
  assert.equal(gateFailureText('svc:frontend: next 16.1.1: GHSA-a CRITICAL, fixed in 16.4.1; GHSA-b HIGH; GHSA-c CRITICAL, fixed in 16.4.5'), 'frontend: next 16.1.1, 2 críticas, 1 alta; la 16.4.5 las corrige.');
  assert.equal(gateFailureText('svc:api: minimist 1.2.5 (transitive): GHSA-m MEDIUM'), 'api: minimist 1.2.5 (transitiva), 1 media.');
  assert.equal(gateFailureText('something else'), 'something else');
});

test('a broken dependency rule says what imports what and which rule, without the reason its row shows; a bare threat, beside its row, does not quote it', () => {
  assert.equal(issueText({ key: 'architecture-rule', message: '', params: { file: 'shop:api/web/A.java:3', target: 'shop:api/db/B.java', kind: 'forbidden', from: 'mod:web', to: 'mod:db', reason: 'por los servicios' } }),
    '`shop:api/web/A.java:3` importa `shop:api/db/B.java`, y `mod:web` no puede depender de `mod:db`.');
  assert.equal(issueText({ key: 'threat-unmitigated', message: '', params: { threat: 'x', element: 'svc:a', stride: 'spoofing' } }), 'Sin mitigación: di cómo se mitiga, o márcala aceptada si el riesgo se asume a propósito.');
});

test('impact reasons, faults and sizes', () => {
  assert.equal(whyText('its spec, flow.md or support changed'), 'cambió su spec, su flow.md o support/');
  assert.equal(whyText('step «Subir» runs on svc:file-service'), 'el paso «Subir» corre en svc:file-service');
  assert.equal(whyText('unknown'), 'unknown');
  assert.equal(faultText({ latency: 800 }), '+800 ms');
  assert.equal(faultText({ status: 503, p: 0.2, method: 'POST', path: '^/api' }), 'responde 503; solo POST, ruta ~ ^/api; al 20 %');
  assert.equal(faultText({ bandwidth: 16384 }), '16 KB/s');
  assert.deepEqual([size(594), size(12 * 1024), size(3.4 * 2 ** 20)], ['594 B', '12 KB', '3,4 MB']);
  assert.deepEqual([secs(850), secs(2400), secs(92_000), secs(60_000)], ['850 ms', '2,4 s', '1 min 32 s', '1 min'], 'a whole minute says no «0 s»');
});

test('a flow’s last result in a few words: a cached run passed, as the run it came from did', () => {
  assert.equal(lastText({ status: 'cached', variants: [] }), 'Correcto');
  assert.equal(lastText({ status: 'passed', variants: [] }), 'Correcto');
  assert.equal(lastText({ status: 'failed', failure: { step: 4 }, variants: [] }), 'Falló en el paso 4');
  assert.equal(lastText({ status: 'failed', failure: { step: 2, variant: 'Anidada' }, variants: [{ status: 'passed' }, { status: 'failed' }] }), 'Falló «Anidada» en el paso 2');
  assert.equal(lastText({ status: 'failed', variants: [{ status: 'passed' }, { status: 'failed' }] }), 'Falló una variante');
  assert.equal(lastText(null), 'Sin ejecutar');
});

test('a refused RabbitMQ read says why in Spanish, from the runtime\'s own reason', async () => {
  const { rabbit } = await import('@laru/runtime');
  const why = (args: unknown[][]) => rabbitText(rabbit.requeueRisk({ name: 'audit.events', type: 'quorum', arguments: args }) ?? '');
  assert.match(why([['x-delivery-limit', 'long', 5], ['x-dead-letter-exchange', 'longstr', 'shop.dlx']]), /^No se lee desde aquí: audit\.events es una cola quorum con un límite de 5 entregas\. .* lo manda a shop\.dlx como mensaje muerto\. Léela con un consumidor propio\.$/);
  assert.match(why([['x-delivery-limit', 'long', 5]]), /pasado el límite RabbitMQ lo descarta\./);
  assert.match(why([['x-delivery-limit', 'long', 5], ['x-dead-letter-exchange', 'longstr', '']]), /lo manda al intercambio por defecto como mensaje muerto/);
  assert.equal(rabbitText('no exchange nope'), 'No existe el intercambio nope.');
  assert.equal(rabbitText('boom'), 'boom', 'anything else as it came');
  // the rest of its reasons are the service's messages, said by lib/service-es.ts on their way in
  assert.equal(toSpanish('ledger is a stream queue: a stream consumer reads it from an offset, nothing takes a message and puts it back'), 'No se lee desde aquí: ledger es una cola stream. Un consumidor de streams la lee desde un offset; nada saca un mensaje para devolverlo.');
  assert.equal(toSpanish('no queue orders'), 'La cola orders ya no existe.');
  assert.equal(toSpanish('RabbitMQ refused it (400): PRECONDITION_FAILED'), 'RabbitMQ lo rechazó (400): PRECONDITION_FAILED', 'the broker\'s own reason, said in Spanish');
});

/** A sentence in parts as read: a broker's value as itself. */
const said = (x: Said) => x.map((p) => (typeof p === 'string' ? p : p.code)).join('');

test('a publish review says where the message goes, and only a message that arrives is read', () => {
  const read = /Lo leerán sus consumidores/;
  const none = said(routeText('shop.events', 'user.created', { type: 'topic', queues: [] }));
  assert.equal(none, 'Ningún enlace de shop.events coincide con la clave user.created: RabbitMQ lo aceptará y lo descartará.');
  assert.equal(said(routeText('', 'nobody', { type: 'direct', queues: [] })), 'Ninguna cola se llama nobody: RabbitMQ lo aceptará y lo descartará.');
  assert.match(said(routeText('', 'orders', { type: 'direct', queues: [{ queue: 'orders', key: 'orders' }] })), /^Llegará a la cola orders\. Lo leerán/);
  const two = said(routeText('shop.events', 'order.paid', { type: 'topic', queues: [{ queue: 'orders', key: 'order.*' }, { queue: 'audit', key: '' }] }));
  assert.match(two, /^Lo recibirán las colas orders \(order\.\*\), audit\. /);
  assert.match(said(routeText('shop.headers', 'x', { type: 'headers' })), /^shop\.headers es un intercambio headers: .* no se sabe qué colas/);
  assert.deepEqual([read.test(none), read.test(two)], [false, true]);
});

test('amq.default is the default exchange in a review too', () => {
  assert.match(said(routeText('amq.default', 'orders', { type: 'direct', queues: [{ queue: 'orders', key: 'orders' }] })), /^Llegará a la cola orders\. /);
  assert.equal(said(routeText('amq.default', 'nobody', { type: 'direct', queues: [] })), 'Ninguna cola se llama nobody: RabbitMQ lo aceptará y lo descartará.');
});

test('a binding key in a review comes as the broker\'s value, so its mask is boxed as in the table', () => {
  const parts = routeText('shop.events', 'tenant.x', { type: 'topic', queues: [{ queue: 'emails', key: 'tenant.…3W5w' }, { queue: 'audit', key: '' }] });
  assert.deepEqual(parts.filter((p) => typeof p !== 'string'), [{ code: 'tenant.…3W5w' }]);
  assert.ok(parts.every((p) => typeof p !== 'string' || !p.includes('…3W5w')), 'never inside plain text');
});

test('a review follows the alternate exchange: where the message really goes when no binding matches', () => {
  const ae = said(routeText('shop.ae', 'user.created', { type: 'topic', queues: [{ queue: 'unrouted.q', key: '' }], alternate: 'unrouted' }));
  assert.match(ae, /^Ningún enlace de shop\.ae coincide con la clave user\.created: RabbitMQ lo pasa a su intercambio alternativo, unrouted\. Lo recibirá la cola unrouted\.q\. Lo leerán/);
  assert.ok(!/descartará/.test(ae));
  assert.match(said(routeText('shop.ae', 'x', { type: 'topic', queues: [], alternate: 'gone' })), /alternativo, gone, que tampoco lo entrega a ninguna cola: RabbitMQ lo aceptará y lo descartará\.$/);
  assert.match(said(routeText('shop.ae', 'x', { type: 'topic', alternate: 'by.headers' })), /alternativo, by\.headers, y desde aquí no se sabe qué colas lo recibirán\./);
});

test('a review through an exchange binding says the message reached that exchange, not that no binding matched', () => {
  const lost = said(routeText('e3', 'k', { type: 'direct', queues: [], via: ['e4'] }));
  assert.equal(lost, 'Un enlace de e3 coincide con la clave k y lo lleva al intercambio e4, donde nada lo toma: RabbitMQ lo aceptará y lo descartará.');
  assert.match(said(routeText('e3', 'k', { type: 'topic', via: ['e4', 'e5'] })), /^Los enlaces de e3 que coinciden con la clave k lo llevan a los intercambios e4, e5, y desde aquí no se sabe qué colas lo recibirán\./);
  // a fanout takes everything: no key is said to match
  assert.equal(said(routeText('f1', 'anything', { type: 'fanout', queues: [], via: ['e4', 'x5'] })), 'f1 es fanout: sus enlaces lo llevan, sin mirar la clave, a los intercambios e4, x5, donde nada lo toma: RabbitMQ lo aceptará y lo descartará.');
  // partial: the queues the keys tell are said, and that others may get it too
  assert.match(said(routeText('e7', 'k', { type: 'direct', queues: [{ queue: 'dq', key: 'k' }], partial: true, via: ['h1'] })), /^Lo recibirá la cola dq \(k\)\. Además, un enlace de e7 coincide con la clave k y lo lleva al intercambio h1, y desde aquí no se sabe qué otras colas lo recibirán\. Lo leerán/);
  assert.match(said(routeText('e3', 'k', { type: 'direct', queues: [{ queue: 'q', key: '' }], via: ['e4'] })), /^Lo recibirá la cola q\. /);
});

test('a binding says what it matches by its exchange\'s type: only fanout and headers ignore the key', () => {
  assert.equal(bindingMatch('fanout', '')?.label, 'cualquiera');
  assert.equal(bindingMatch('fanout', 'order.*')?.label, 'cualquiera', 'fanout ignores even a key it was bound with');
  assert.equal(bindingMatch('headers', '')?.label, 'por cabeceras');
  assert.equal(bindingMatch('direct', '')?.label, '(vacía)', 'a direct exchange bound with an empty key takes only the empty key');
  assert.equal(bindingMatch('topic', '')?.label, '(vacía)');
  assert.equal(bindingMatch(undefined, '')?.label, '(vacía)', 'the default exchange is direct');
  assert.equal(bindingMatch('direct', 'orders'), null, 'the key says it');
  assert.equal(bindingMatch('topic', '#'), null);
});

test('a quorum peek refused for want of a confirmation says why in Spanish', () => {
  assert.equal(toSpanish('qq is a quorum queue: a peek puts what it reads back at the end of the queue, behind the rest, so the order changes, and marks it redelivered. Ask for it with reorder'),
    'qq es una cola quorum: leer devuelve los mensajes al final de la cola, detrás de los demás, y el orden cambia. Hay que confirmarlo para leerla.');
});

test('a Redis stream whose entry lost fields says so, whatever the entry count', () => {
  assert.equal(redisNote({ type: 'stream', size: 1, capped: true }, 1), 'Las entradas con más de 100 campos muestran solo los primeros 100.');
  assert.equal(redisNote({ type: 'stream', size: 61, capped: true }, 50), 'Se ven 50: las primeras por id. Las entradas con más de 100 campos muestran solo los primeros 100.');
  assert.equal(redisNote({ type: 'stream', size: 61 }, 50), 'Se ven 50: las primeras por id.');
  assert.equal(redisNote({ type: 'list', size: 2, cut: true }, 2), 'Lo que pasa de 8 KB se ve cortado.');
});

test('workspaces, the machine and admission read in Spanish', () => {
  const others = [{ key: 'k1', app: 'vaultflow', env: 'local', memBytes: 4.1 * 2 ** 30 }, { key: 'k2', app: 'finanzas', env: 'dev', memBytes: 2.2 * 2 ** 30 }];
  assert.equal(admissionText({ kind: 'memory', needBytes: 5.3 * 2 ** 30, totalBytes: 7.8 * 2 ** 30, others }, 'all'), 'No cabe: vaultflow/local usa 4,1 GiB y finanzas/dev usa 2,2 GiB; all necesitó 5,3 GiB la última vez y Docker tiene 7,8 GiB.');
  assert.equal(admissionText({ kind: 'memory', totalBytes: 8 * 2 ** 30, others: [{ app: 'x', env: 'local (run 12)', memBytes: 2 ** 30 }] }, 'all'), 'No cabe: x/local, run 12 usa 1 GiB; all no se ha medido todavía y Docker tiene 8 GiB.');
  assert.equal(admissionText({ kind: 'maxEnvs', max: 1, others: [others[1]] }, 'all'), 'Ya corre finanzas/dev y el máximo es 1. Cámbialo en «Esta máquina».');
  assert.equal(probeText({ ok: true, app: 'finanzas', title: 'Finanzas', projects: 1 }), 'finanzas — «Finanzas», 1 proyecto');
  assert.equal(probeText({ ok: false, reason: 'no-yaml' }), 'No hay laru.yaml en esa carpeta');
  assert.deepEqual(workspaceError('root: a folder under /Users/ana'), { field: 'root', text: 'Tiene que ser una carpeta dentro de /Users/ana.' });
  assert.deepEqual(workspaceError('app: lowercase letters, digits and dashes').field, 'app');
  assert.match(workspaceError('root: overlaps the workspace at /Users/ana/laru/vaultflow').text, /^Se solapa con el workspace de \/Users/);
  assert.equal(laruLine('the entrance moves from 4180 to 4181: vaultflow/local holds it'), 'la entrada pasa de 4180 a 4181: la usa vaultflow/local');
  assert.equal(laruLine("audit's subnet moves from 172.30.1.0/24 to 172.30.2.0/24: network bridge-x holds it"), 'la subred de audit pasa de 172.30.1.0/24 a 172.30.2.0/24: la usa la red bridge-x');
  assert.equal(laruLine('web:80 moves from 10080 to 10081: another program holds it'), 'el puerto de web:80 pasa de 10080 a 10081: la usa otro programa');
  assert.equal(laruLine('waiting for up vaultflow/local to finish'), 'esperando a que termine up vaultflow/local');
  assert.equal(laruLine('compose up -d'), 'compose up -d', 'any other line as it is');
  assert.match(twinText('vaultflow', 'vaultflow~612e'), /este queda como vaultflow~612e, .*compartirán ~\/\.laru\/vaultflow/);
  assert.equal(checkName('held vaultflow/local'), 'En uso: vaultflow/local');
  assert.equal(checkNote('workspace 612e1a449b: subnets 172.30.1.0/24, ports 4180, 15432'), 'Workspace 612e1a449b: subred 172.30.1.0/24, puertos 4180, 15432');
});

test('pieces keep the names the industry gives them, in Spanish too: never translated', async () => {
  const { KIND, pieceLabel, piecesLabel } = await import('../src/lib/es.ts');
  assert.deepEqual(['decision', 'specification', 'agreement'].map(pieceLabel), ['ADR', 'Spec', 'Working agreement']);
  assert.deepEqual(['decision', 'specification'].map(piecesLabel), ['ADRs', 'Specs']);
  assert.deepEqual([KIND.feature, KIND.story], ['feature', 'user story']);
  // what Spanish says as well as the industry stays Spanish
  assert.deepEqual(['contract', 'data-model', 'test-plan'].map(pieceLabel), ['Contrato', 'Modelo de datos', 'Plan de pruebas']);
});

test('a finding about a file of a project goes with that project when it is documented, else with the application', async () => {
  const { ownerOf } = await import('../src/lib/findingOwner.ts');
  const ids = new Set(['app:shop', 'repo:billing', 'svc:billing-api']);
  assert.deepEqual([ownerOf('billing:api/src/x.properties', ids, 'app:shop'), ownerOf('portal:web/.env', ids, 'app:shop'), ownerOf('svc:billing-api', ids, 'app:shop'), ownerOf('ep:billing-api:GET /x', ids, 'app:shop')], ['repo:billing', 'app:shop', 'svc:billing-api', 'svc:billing-api']);
});

test('what a piece lacks is one sentence with its own pieces, and a share is written with a decimal comma', () => {
  assert.equal(lacksText(['test-plan']), 'Le falta su plan de pruebas.');
  assert.equal(lacksText(['plan'], 'planificar'), 'Para planificar le falta un Plan.', 'a Plan is a kind of piece, not «su plan» of anything');
  assert.equal(lacksText(['plan']), 'Le falta un Plan.');
  assert.equal(lacksText(['plan', 'test-plan'], 'probar'), 'Para probar le faltan su plan y su plan de pruebas.');
  assert.equal(runbooksText('ds:postgres-replica', 'operar'), 'Para operar le falta el runbook de ds:postgres-replica.');
  assert.equal(runbooksText('ds:a, ds:b', 'operar'), 'Para operar le faltan los runbooks de ds:a y ds:b.');
  assert.equal(reasonText({ key: 'operate-guide-missing', params: { list: 'ds:a' }, text: 'No runbook for ds:a' }), 'Le falta el runbook de ds:a.');
  assert.equal(pct({ covered: 1385, total: 10039 }), '13,8');
  assert.equal(pct({ covered: 0, total: 0 }), undefined);
  assert.equal(dec(2.5), '2,5');
});

test('what Laru could not measure is said in Spanish, in a panel and as a check warning, with the command that gets it', () => {
  const versions = { key: 'versions', what: 'the version of 1 library (org.projectlombok:lombok)', why: 'its build has a BOM or a parent set them', params: { service: 'svc:api', n: 1, libraries: 'org.projectlombok:lombok' } };
  assert.deepEqual(gapText(versions), { what: 'La versión de 1 librería (org.projectlombok:lombok)', why: 'Su build las fija con un BOM o un padre, y aquí no se ha resuelto su árbol.' });
  assert.deepEqual(gapText({ key: 'tree-failed', what: '', why: '', params: { n: 2, libraries: 'a, b', tool: 'Gradle', code: 1, said: 'Could not resolve' } }).why, 'Gradle no pudo resolver su árbol (terminó con 1): Could not resolve');
  assert.deepEqual(gapText({ key: 'coverage-tool', what: '', why: '', params: { build: 'shop:web', lacks: 'vitest-no-coverage' } }), { what: 'La cobertura de web', why: 'Vitest mide la cobertura con @vitest/coverage-v8 (o -istanbul) y el proyecto no lo tiene: añádelo a sus devDependencies.' });
  assert.deepEqual(gapText({ key: 'gate', what: '', why: '', params: { gate: 'contratos', unmeasured: 'no-contract-run' } }), { what: 'La quality gate de contratos', why: 'Ningún contrato se ha probado aquí contra un entorno.' }, 'the gate in words; its command is beside it, not in the sentence');
  assert.deepEqual(gapText({ key: 'new-kind', what: 'something new', why: 'because', params: {} }), { what: 'Something new', why: 'because' }, 'one the web does not know yet: the service\'s words');
  assert.equal(issueText({ key: 'unmeasured', message: '', params: { gap: 'versions', service: 'svc:api', n: 1, libraries: 'org.projectlombok:lombok', command: 'laru deps audit --resolve' } }),
    'Laru no pudo saber la versión de 1 librería (org.projectlombok:lombok). Su build las fija con un BOM o un padre, y aquí no se ha resuelto su árbol. `laru deps audit --resolve` lo resuelve.');
});

test('a day reads as a person says it, whatever the clock\'s zone; a count of thousands with its separator', () => {
  assert.equal(date('2026-11-27'), '27 de noviembre de 2026');
  assert.equal(plural(233253, 'entrada', 'entradas'), '233.253 entradas');
  assert.equal(plural(1, 'entrada', 'entradas'), '1 entrada');
});

test('Laru\'s own compose checks read in Spanish, its service first; Trivy\'s Dockerfile ones too, its Kubernetes and cloud ones as Trivy says them', async () => {
  const { iacText } = await import('../src/lib/es.ts');
  const i = (id: string, message: string) => iacText({ id, title: 'x', message, by: 'laru' });
  assert.deepEqual(i('LARU-DC-002', "ci: mounts Docker's socket: whoever controls it runs any container on the host, as root"), { title: 'Socket de Docker montado', message: 'ci: monta el socket de Docker: quien lo controle arranca cualquier contenedor en el anfitrión, como root', resolution: 'No montes /var/run/docker.sock; una CI que construye imágenes puede usar un constructor sin root (BuildKit, Kaniko).' });
  assert.equal(i('LARU-DC-007', 'db: writes POSTGRES_PASSWORD, DB_SECRET in the file: whoever reads the repo has them').message, 'db: escribe POSTGRES_PASSWORD, DB_SECRET en el fichero: quien lee el repositorio los tiene');
  assert.equal(i('LARU-DC-006', 'cache: runs redis:latest, with no version: each pull may bring another one').message, 'cache: corre redis:latest sin versión: cada pull puede traer otra');
  assert.equal(i('LARU-DC-005', 'ci: adds SYS_ADMIN: close to privileged').message, 'ci: añade SYS_ADMIN: casi como privilegiado');
  for (const id of ['LARU-DC-001', 'LARU-DC-003', 'LARU-DC-004']) assert.ok(i(id, 'svc: x').message.startsWith('svc: '));
  const ds = (id: string, message: string) => iacText({ id, title: 'x', message, resolution: 'y', by: 'trivy' });
  assert.deepEqual(ds('DS-0002', 'Specify at least 1 USER command in Dockerfile with non-root user as argument'), { title: 'La imagen corre como root', message: 'ninguna instrucción USER cambia a un usuario que no sea root', resolution: 'Añade una línea USER con un usuario que no sea root.' });
  assert.equal(ds('DS-0026', 'Add HEALTHCHECK instruction in your Dockerfile').title, 'Sin HEALTHCHECK');
  assert.equal(ds('DS-0001', "Specify a tag in the 'FROM' statement for image 'node'").message, 'el FROM no fija la versión de la imagen: node', 'with the value Trivy quotes');
  const k8s = { id: 'KSV-0012', title: 'Runs as root user', message: "Container 'api' should set 'securityContext.runAsNonRoot' to true", by: 'trivy' };
  assert.equal(iacText(k8s), k8s);
});

test('a requirement of «Nivel ASVS» says its finding in Spanish: the session check named by its message, a kind of finding by its name', async () => {
  const { asvsText } = await import('../src/lib/es.ts');
  const brute = asvsText({ id: 'V2.2.1', title: 'Anti-automation against guessing passwords', why: '', finding: { type: 'session-weak', subject: 'svc:backend', message: 'brute-login: 12 wrong passwords in a row for admin at POST /graphql were answered alike (200), with no limit or lock (on f-atender-pedido)' } });
  assert.match(brute.why, /^12 contraseñas erróneas seguidas para admin en POST \/graphql se respondieron igual \(200\), sin límite ni bloqueo.*\(en f-atender-pedido\)\.$/);
  const key = asvsText({ id: 'V3.5.3', title: 'x', why: '', finding: { type: 'session-weak', subject: 'svc:backend', message: 'key-in-code: the session tokens are signed with the key written in e-commerce:back/JwtUtils.java:24: anyone with the code can forge one for any account (on f-atender-pedido)' } });
  assert.match(key.why, /^Los tokens de sesión se firman con la clave escrita en e-commerce:back\/JwtUtils\.java:24/);
  assert.equal(asvsText({ id: 'V2.10.4', title: 'x', why: '1 open secret-in-code: e-commerce:JwtUtils.java' }).why, '1 hallazgo «Secreto en el código» abierto: e-commerce:JwtUtils.java.');
});

test('the Kubernetes exposure check reads in Spanish', async () => {
  const { iacText } = await import('../src/lib/es.ts');
  const t = iacText({ id: 'LARU-K8S-001', title: 'x', message: 'db-public: its Service of type LoadBalancer takes db outside the cluster on 5432, and db is a store', by: 'laru' });
  assert.deepEqual([t.title, t.message], ['Almacén alcanzable desde fuera del clúster', 'db-public: su Service de tipo LoadBalancer saca db del clúster por 5432, y db es un almacén']);
  assert.equal(iacText({ id: 'LARU-K8S-001', title: 'x', message: 'api: its Service of type NodePort takes api outside the cluster on 80', by: 'laru' }).title, 'Alcanzable desde fuera del clúster');
});

test('what the supply chain check says reads in Spanish', async () => {
  const { supplyText } = await import('../src/lib/es.ts');
  assert.deepEqual([
    supplyText('gpl-lib 1.0.0 is under GPL-3.0, which the default policy refuses'),
    supplyText('x 2 is under EPL-2.0, which the policy does not allow'),
    supplyText('lodahs is one letter from lodash, a well-known package: make sure it is the one meant'),
    supplyText('api has a package.json and no lockfile: each install resolves its libraries anew, to whatever is published that day'),
    supplyText('web/package-lock.json fetches 1 packages over plain http (plain): anyone on the way can swap them'),
    supplyText('web/package-lock.json takes 2 packages from git or a folder, not the registry (a, b): no hash checks them'),
    supplyText('web/package-lock.json has 3 packages with no integrity hash (c, d, e): what is downloaded is not checked against what was locked'),
    supplyText('28 libraries with no licence on this machine (a, b): install them (node_modules) or resolve the Maven tree (laru deps audit --resolve)'),
    supplyText('other'),
  ], [
    'gpl-lib 1.0.0 tiene licencia GPL-3.0, que la política por defecto rechaza.',
    'x 2 tiene licencia EPL-2.0, que la política no permite.',
    'lodahs está a una letra de lodash, un paquete muy usado: comprueba que es el que querías.',
    'api tiene package.json y ningún lockfile: cada instalación resuelve sus librerías de nuevo, a lo que esté publicado ese día.',
    'web/package-lock.json descarga 1 paquetes por http sin cifrar (plain): cualquiera en el camino puede cambiarlos.',
    'web/package-lock.json toma 2 paquetes de git o de una carpeta, no del registro (a, b): ningún hash los comprueba.',
    'web/package-lock.json tiene 3 paquetes sin hash de integridad (c, d, e): lo que se descarga no se comprueba contra lo que se fijó.',
    '28 librerías sin licencia en esta máquina (a, b): instálalas (node_modules) o resuelve el árbol de Maven (laru deps audit --resolve).',
    'other',
  ]);
  assert.equal(findingText({ key: 'supply-chain:svc:web:typosquat:lodahs', type: 'supply-chain', subject: 'svc:web', message: 'lodahs is one letter from lodash, a well-known package: make sure it is the one meant' }), 'lodahs está a una letra de lodash, un paquete muy usado: comprueba que es el que querías.');
});
