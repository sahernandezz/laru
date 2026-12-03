/** A piece named in a text of the documentation reads as its title: its id, bare or as [[id]], becomes Laru's own link; anything else stays as written. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { codeBreaks, inlineParts, knowPieces, namesPiece, pathBase, plainOf, refLinks } from '../src/lib/titles.ts';

test('a known piece id, bare or between [[ ]], becomes a link of Laru; a word with a colon, a path, a URL or an unknown id does not', () => {
  knowPieces([{ id: 'flow:registro-e-inicio', title: 'Registro e inicio de sesión' }, { id: 'mod:carpetas', title: 'Carpetas' }]);
  assert.equal(refLinks('Lo prueba flow:registro-e-inicio.'), 'Lo prueba [flow:registro-e-inicio](laru:flow%3Aregistro-e-inicio).');
  assert.equal(refLinks('| flow:registro-e-inicio | mod:carpetas y mod:otro |'), '| [flow:registro-e-inicio](laru:flow%3Aregistro-e-inicio) | [mod:carpetas](laru:mod%3Acarpetas) y mod:otro |', 'an id no piece has stays');
  assert.equal(refLinks('[[mod:otro]]'), '[mod:otro](laru:mod%3Aotro)', 'what someone linked on purpose stays a link');
  assert.equal(refLinks('se despliega entero (mod:carpetas, flow:registro-e-inicio)'), 'se despliega entero ([mod:carpetas](laru:mod%3Acarpetas), [flow:registro-e-inicio](laru:flow%3Aregistro-e-inicio))', 'between parentheses, as prose writes it');
  assert.equal(refLinks('[las carpetas](mod:carpetas)'), '[las carpetas](mod:carpetas)', 'the address of a link written by hand stays its address');
  for (const t of ['https://x.test/flow:registro-e-inicio', 'ruta /api/flow:registro-e-inicio', 'nota:importante', 'a.flow:registro-e-inicio', '[flow:registro-e-inicio](laru:flow%3Aregistro-e-inicio)']) assert.equal(refLinks(t), t, t);
});

test('an id with dots is a piece too: ext:smtp.gmail.com links, the period that ends the sentence stays text', () => {
  knowPieces([{ id: 'ext:smtp.gmail.com', title: 'SMTP de Gmail' }, { id: 'infra:produccion', title: 'Producción' }]);
  assert.equal(refLinks('Lo dice ext:smtp.gmail.com.'), 'Lo dice [ext:smtp.gmail.com](laru:ext%3Asmtp.gmail.com).');
  assert.deepEqual(inlineParts('(ext:smtp.gmail.com) e infra:produccion.'), ['(', { ref: 'ext:smtp.gmail.com' }, ') e ', { ref: 'infra:produccion' }, '.']);
});

test('one-line text: code inside bold stays code, and a bold ends at its own ** and never at one inside a code span', () => {
  knowPieces([{ id: 'infra:produccion', title: 'Producción' }]);
  assert.deepEqual(inlineParts('**GraphQL (`POST /graphql`).** `SecurityConfiguration` deja'), [{ bold: ['GraphQL (', { code: 'POST /graphql' }, ').'] }, ' ', { code: 'SecurityConfiguration' }, ' deja']);
  assert.deepEqual(inlineParts('**REST (`/api/v1/my-orders/**`).** Cae en `anyRequest()`'), [{ bold: ['REST (', { code: '/api/v1/my-orders/**' }, ').'] }, ' Cae en ', { code: 'anyRequest()' }]);
  assert.deepEqual(inlineParts('**según infra:produccion** y 5 * 3'), [{ bold: ['según ', { ref: 'infra:produccion' }] }, ' y 5 * 3']);
  assert.deepEqual(inlineParts('a ** b'), ['a ** b'], 'two asterisks alone are text');
});

test('a long path written as code may break after its slashes, dots and underscores, never inside a word; a short one stays whole', () => {
  assert.deepEqual(codeBreaks('POST /graphql'), ['POST /graphql']);
  const path = 'shop-api/src/test/java/com/acme/shop/UserServiceTest.java';
  assert.deepEqual(codeBreaks(path), ['shop-api/', 'src/', 'test/', 'java/', 'com/', 'acme/', 'shop/', 'UserServiceTest.', 'java']);
  assert.equal(codeBreaks(path).join(''), path, 'nothing added or lost');
});

test('the folder a table of paths shares is said once; a side that would be left a bare glob keeps its last folder', () => {
  const m = 'shop:api/src/main/java/acme/modules';
  assert.equal(pathBase([`${m}/**`, `${m}/product/**`, `${m}/*/web/**`]), 'shop:api/src/main/java/acme/', 'modules/** reads as such, not as **');
  assert.equal(pathBase([`${m}/admin/**`, `${m}/product/**`]), `${m}/`);
  assert.equal(pathBase(['mod:catalogo', `${m}/admin/**`, `${m}/order/**`]), `${m}/`, 'a piece id is no path');
  assert.equal(pathBase(['shop:a/x.ts', 'web:b/y.ts']), '', 'two projects share nothing');
  assert.equal(pathBase([]), '');
});

test('a text names a piece as [[id]], as code or bare, never inside a longer id or a path', () => {
  for (const t of ['ver [[mod:cuentas]]', '(ver `mod:cuentas`)', 'mod:cuentas, y más', 'mod:cuentas.']) assert.ok(namesPiece(t, 'mod:cuentas'), t);
  for (const t of ['mod:cuentas-v2', 'ext:smtp.gmail.com', '/api/mod:cuentas', 'xmod:cuentas']) assert.ok(!namesPiece(t, t.startsWith('ext') ? 'ext:smtp' : 'mod:cuentas'), t);
});

test('a summary in a tooltip reads as words: a [[link]] its piece\'s title, no ticks nor bold marks', () => {
  knowPieces([{ id: 'repo:e-commerce', title: 'e-commerce' }]);
  assert.equal(plainOf('El servidor que corre el `Jenkinsfile` de [[repo:e-commerce]] y **despliega**'), 'El servidor que corre el Jenkinsfile de e-commerce y despliega');
  assert.equal(plainOf('lo que nombra [[mod:nadie]]'), 'lo que nombra mod:nadie', 'an id no piece has stays as written');
});
