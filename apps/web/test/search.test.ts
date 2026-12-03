/** Finding by what a person types, as the documentation tree and ⌘K do. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { marks, ranked, search, words, type Field } from '../src/lib/search.ts';

type P = { title: string; summary?: string; anchors?: string[] };
const PIECES: P[] = [
  { title: 'Autenticación', summary: 'Registro e inicio de sesión con JWT; roles USER y ROOT.' },
  { title: 'Registrarse e iniciar sesión' },
  { title: 'Archivos', summary: 'Lo que un usuario hace con sus ficheros.' },
  { title: 'Carpetas', anchors: ['vaultflow:backend/src/main/java/com/vaultflow/fileservice/controller/FileController.java#FileController.createFolder'] },
  { title: 'Subir un fichero limpio' },
  { title: 'Subida y escaneo' },
  { title: 'Informes de almacenamiento' },
  { title: 'Perfiles' },
];
const fields = (p: P): Field[] => [[p.title, 4], [p.summary ?? '', 1], ...(p.anchors ?? []).map((a): Field => [a, 1])];
const find = (q: string) => ranked(search(q, PIECES, fields)).map((p) => p.title);

test('each word is found, in any order, with or without accents; in the name before the description', () => {
  assert.deepEqual(find('sesion'), ['Registrarse e iniciar sesión', 'Autenticación'], 'the one named so first');
  assert.deepEqual(find('AUTENTICACION'), ['Autenticación']);
  assert.deepEqual(find('fichero subir'), ['Subir un fichero limpio']);
  assert.deepEqual(find('subir carpeta'), [], 'every word, not any');
  assert.deepEqual(find('jwt'), ['Autenticación'], 'in its description');
  assert.deepEqual(find('FileController'), ['Carpetas'], 'in the code it is anchored to');
  assert.deepEqual(find('pe'), ['Perfiles'], 'a short word, only at the start of one');
  assert.deepEqual(find('pet'), ['Carpetas'], 'from three letters, inside one too');
});

test('a word one slip away is found when nothing is as typed, and never adds to a search that finds', () => {
  assert.deepEqual(find('archvos'), ['Archivos'], 'a letter missing');
  assert.deepEqual(find('infromes'), ['Informes de almacenamiento'], 'two swapped');
  assert.deepEqual(find('autenticasion'), ['Autenticación'], 'one wrong');
  assert.deepEqual(find('subir fichro'), ['Subir un fichero limpio']);
  assert.deepEqual(find('subir'), ['Subir un fichero limpio'], 'what is found as typed leaves out what is one slip away, «Subida»');
  assert.deepEqual(find('jwr'), [], 'under four letters no slip is taken');
  assert.deepEqual(find('xyzw'), []);
});

test('the words are marked where they are in the text as written, accents and all', () => {
  assert.deepEqual(marks(words('sesion'), 'Registrarse e iniciar sesión'), [[22, 28]]);
  assert.deepEqual(marks(words('car carpetas'), 'Carpetas'), [[0, 8]], 'what overlaps is one mark');
  assert.deepEqual(marks(words('pe'), 'Carpetas y perfiles'), [[11, 13]], 'a short word at the start of one only');
  assert.deepEqual(marks(words('archvos'), 'Mis archivos', true), [[4, 12]], 'a word one slip away is marked whole, when the search took slips');
  assert.deepEqual(marks(words('subir'), 'Subida y escaneo'), [], 'and only then');
});
