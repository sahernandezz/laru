/**
 * The service speaks English, as its CLI does, and the web says what it answers in the person's language: every message
 * the service can send the web has its Spanish in lib/service-es.ts, keeping the values it carries, and nothing more.
 */
import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { SERVICE_ES, toSpanish } from '../src/lib/service-es.ts';
import { serviceMessages } from './service-messages.ts';

const blanks = (s: string) => new Set(s.match(/\{\d+\}/g) ?? []);

test('every message the service can send the web has its Spanish, which puts in no value the message lacks', () => {
  const said = serviceMessages();
  assert.ok(said.length > 200, `only ${said.length} messages found: the search no longer reads the service`);
  assert.deepEqual(said.filter((m) => !(m in SERVICE_ES)), [], 'messages of the service without their Spanish in lib/service-es.ts');
  for (const [en, es] of Object.entries(SERVICE_ES)) {
    assert.notEqual(es, en, `«${en}» is not translated: the service speaks English, the web says it in Spanish`);
    for (const b of blanks(es)) assert.ok(blanks(en).has(b), `«${en}»: its Spanish has ${b}, which the message has not`);
  }
});

test('service-es.ts holds nothing the service no longer says', () => {
  const said = new Set(serviceMessages());
  assert.deepEqual(Object.keys(SERVICE_ES).filter((m) => !said.has(m)), []);
});

test('a message is said in Spanish with its values in place, a part it carries in Spanish too, as a sentence; one it does not know comes as it is', () => {
  assert.equal(toSpanish('repo "shop" is not cloned on this machine; run `laru sync`'), 'El repo «shop» no está clonado en esta máquina: ejecuta `laru sync`');
  assert.equal(toSpanish('no workspace "x"; known ones: a, b'), 'No hay ningún workspace «x»; conocidos: a, b');
  assert.equal(toSpanish('the env of these flows needs app and ledger; no env has both: laru env init all --join a,b'), 'El entorno de estos flujos necesita app and ledger; ningún entorno los tiene: laru env init all --join a,b');
  assert.equal(toSpanish('shop is broken: its setup failed\nboom'), 'shop está roto: falló su preparación\nboom');
  assert.equal(toSpanish('billing: not cloned on this machine'), 'billing: no está clonado en esta máquina', 'under a name of its own');
  assert.equal(toSpanish('envs/local.yaml: hybrid: not in a joint env; use it in a or b'), 'envs/local.yaml: hybrid: no se usa en un entorno conjunto: úsalo en a or b');
  assert.equal(toSpanish('Cannot connect to the Docker daemon'), 'Cannot connect to the Docker daemon');
});
