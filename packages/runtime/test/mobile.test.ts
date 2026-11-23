import assert from 'node:assert/strict';
import { test } from 'node:test';
import { adbArg, adbText, phoneSteps, type MaestroCommand } from '../src/mobile.ts';

// Maestro's debug output (commands.json) of a real play on an iOS simulator, its fields as Laru reads them: a launchApp
// with a label, a runFlow with a label and two commands inside it, then an assertion with a label that failed.
const PLAY = [{"command": {"defineVariablesCommand": {}}, "metadata": {"status": "COMPLETED", "timestamp": 1795450754196, "duration": 2, "depth": 0}}, {"command": {"applyConfigurationCommand": {}}, "metadata": {"status": "COMPLETED", "timestamp": 1795450754199, "duration": 0, "depth": 0}}, {"command": {"launchAppCommand": {"label": "Abrir Ajustes"}}, "metadata": {"status": "COMPLETED", "timestamp": 1795450754199, "duration": 1096, "depth": 0}}, {"command": {"runFlowCommand": {"label": "Ver la secci\u00f3n General"}}, "metadata": {"status": "COMPLETED", "timestamp": 1795450755296, "duration": 5750, "depth": 0}}, {"command": {"tapOnElement": {}}, "metadata": {"status": "COMPLETED", "timestamp": 1795450755304, "duration": 5551, "depth": 1}}, {"command": {"assertConditionCommand": {}}, "metadata": {"status": "COMPLETED", "timestamp": 1795450760855, "duration": 191, "depth": 1}}, {"command": {"assertConditionCommand": {"label": "Un paso que falla"}}, "metadata": {"status": "FAILED", "timestamp": 1795450761046, "duration": 17290, "depth": 0, "error": {"message": "Assertion is false: \"NoExisteEsto\" is visible"}, "artifacts": [{"type": "SCREEN_HIERARCHY", "path": "screen-hierarchy/step-007-assertCondition-NoExisteEsto.json"}, {"type": "SCREENSHOT", "path": "screenshots/step-007-assertCondition-NoExisteEsto.png"}]}}] as MaestroCommand[];

test("a phone's steps are Maestro's labelled top-level commands: when each began and ended, its state, its error and screenshot", () => {
  const s = phoneSteps(PLAY);
  assert.deepEqual(s.map((x) => [x.title, x.status]), [['Abrir Ajustes', 'passed'], ['Ver la sección General', 'passed'], ['Un paso que falla', 'failed']], "the variables and the config Maestro applies are no step; the runFlow's own commands are inside its step");
  assert.equal(s[1].t1 - s[1].t0, 5750, 'a step lasts its command, a runFlow all of its commands');
  assert.equal(s[2].error, 'Assertion is false: "NoExisteEsto" is visible');
  assert.equal(s[2].screenshot, 'screenshots/step-007-assertCondition-NoExisteEsto.png', "Maestro's own screenshot of the failure");
  assert.equal(s[0].screenshot, undefined);
});

test('a command with no label belongs to the step before it: it widens it, and fails it when it fails', () => {
  const at = (t: number, ms: number, label?: string, status = 'COMPLETED'): MaestroCommand => ({ command: { tapOnElement: label ? { label } : {} }, metadata: { status, timestamp: t, duration: ms, depth: 0, ...(status === 'FAILED' ? { error: { message: 'Element not found' } } : {}) } });
  const s = phoneSteps([at(0, 10), at(100, 50, 'Entrar'), at(150, 30), at(200, 20, 'Ver'), at(220, 40, undefined, 'FAILED'), at(260, 5, undefined, 'SKIPPED')]);
  assert.deepEqual(s.map((x) => [x.title, x.t0, x.t1, x.status, x.error ?? '']), [['Entrar', 100, 180, 'passed', ''], ['Ver', 200, 265, 'failed', 'Element not found']], 'before the first label: no step');
});

test("what the person types reaches an emulator as adb types it: a space is %s, a shell's character escaped", () => {
  assert.equal(adbText('informe anual'), 'informe%sanual');
  assert.equal(adbText(`a'b"c$(d)&e;f|g`), `a\\'b\\"c\\$\\(d\\)\\&e\\;f\\|g`);
});

test("an address reaches the emulator's shell as one quoted word: & ; $( ) and quotes run nothing there", () => {
  assert.equal(adbArg("http://frontend.app.localhost:4180/a&b;c$(reboot)'d"), "'http://frontend.app.localhost:4180/a&b;c$(reboot)'\\''d'");
});
