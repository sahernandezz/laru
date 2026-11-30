/** The shape of the code in every language: its imports and what it declares, its functions with their complexity, its markers and its copies. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { codeLang, codeLines, duplicatedBlocks, importsIn, metricsIn, TEST_CODE } from '../src/index.ts';

// the markers are put together here, so no line of this file carries one
const NOTE = ['TO', 'DO'].join(''), BROKEN = ['FIX', 'ME'].join('');
const fns = (path: string, src: string) => metricsIn(path, src).functions.map((f) => `${f.name}@${f.line}:${f.length}/${f.complexity}`);

test('which files are code, and which are its tests', () => {
  assert.deepEqual(['a/B.java', 'a/b.kt', 'src/x.tsx', 'src/x.d.ts', 'node_modules/x/i.js', 'app.min.js', 'm.py', 'm.go', 'P.cs', 'r.rb', 'p.php', 'l.rs', 'README.md'].map((p) => codeLang(p) ?? '-'),
    ['java', 'kotlin', 'js', '-', '-', '-', 'python', 'go', 'csharp', 'ruby', 'php', 'rust', '-']);
  assert.deepEqual(['src/test/java/a/BTest.java', 'src/a.test.ts', 'tests/test_a.py', 'a_test.go', 'Shop.Tests/ATests.cs', 'spec/a_spec.rb', 'src/a.ts', 'app/models/order.rb'].map((p) => TEST_CODE.test(p)),
    [true, true, true, true, true, true, false, false]);
  // .NET test projects and Gradle test source sets are tests; a JPA Specification is code
  assert.deepEqual(['Shop.UnitTests/Fixtures/DbFixture.cs', 'Shop.IntegrationTests/Builders/OrderBuilder.cs', 'IntegrationTests/Api.cs', 'src/integrationTest/java/acme/Support.java', 'src/testFixtures/kotlin/acme/Orders.kt', 'src/main/java/acme/orders/OrderSpec.java', 'src/attestation/sign.go', 'src/main/java/acme/latest/Feed.java'].map((p) => TEST_CODE.test(p)),
    [true, true, true, true, true, false, false, false]);
});

test('Java and Kotlin: imports, static and wildcard ones, and the package they declare', () => {
  assert.deepEqual(importsIn('src/main/java/acme/web/RefundController.java', 'package acme.web;\n\nimport acme.refunds.RefundService;\nimport static acme.money.Money.of;\nimport acme.shared.*;\n// import acme.old.Gone;\nclass RefundController {}\n'),
    { imports: [['acme.refunds.RefundService', 3], ['acme.money.Money.of', 4], ['acme.shared.*', 5]], declares: ['acme.web'] });
  assert.deepEqual(importsIn('src/main/kotlin/acme/web/Routes.kt', 'package acme.web\n\nimport acme.refunds.RefundService\nimport acme.money.Money as Cash\n'),
    { imports: [['acme.refunds.RefundService', 3], ['acme.money.Money', 4]], declares: ['acme.web'] });
});

test('JavaScript and TypeScript: import, export from, require and import()', () => {
  const src = "import { a } from './refunds';\nimport type { B } from '../shared/types.js';\nexport * from './money';\nconst c = require('express');\nconst d = await import('./lazy');\nconst e = Array.from('abc');\n/* import x from './commented' */\n";
  assert.deepEqual(importsIn('src/web/routes.ts', src).imports, [['./refunds', 1], ['../shared/types.js', 2], ['./money', 3], ['express', 4], ['./lazy', 5]]);
});

test('Python: import, from … import, relative ones, and never what a docstring says', () => {
  const src = '"""Refunds.\n\nimport nothing\n"""\nimport os, shop.money as m\nfrom shop.refunds import RefundService, Refund\nfrom . import orders\nfrom ..shared import (\n    helpers,\n)\n';
  assert.deepEqual(importsIn('shop/web/views.py', src).imports, [['os', 5], ['shop.money', 5], ['shop.refunds.RefundService', 6], ['shop.refunds.Refund', 6], ['.orders', 7], ['..shared.helpers', 8]]);
});

test('Go: single imports and import blocks, with their aliases', () => {
  const src = 'package web\n\nimport "fmt"\n\nimport (\n\t"net/http"\n\tref "github.com/acme/shop/internal/refunds"\n)\n';
  assert.deepEqual(importsIn('internal/web/web.go', src).imports, [['fmt', 3], ['net/http', 6], ['github.com/acme/shop/internal/refunds', 7]]);
  assert.deepEqual(importsIn('go.mod', 'module github.com/acme/shop\n\ngo 1.22\n').declares, ['github.com/acme/shop']);
});

test('C#: using, static and alias ones, never a using statement, and the namespaces it declares', () => {
  const src = 'using System;\nusing static Shop.Money.Format;\nusing Refunds = Shop.Refunds.Service;\nnamespace Shop.Web;\nclass C { void M() { using (var s = Open()) { } using var t = Open(); } }\n';
  assert.deepEqual(importsIn('Shop.Web/C.cs', src), { imports: [['System', 1], ['Shop.Money.Format', 2], ['Shop.Refunds.Service', 3]], declares: ['Shop.Web'] });
});

test('PHP: use, grouped use, a trait inside a class, require with __DIR__, and the namespace', () => {
  const src = "<?php\nnamespace App\\Http;\n\nuse App\\Refunds\\RefundService;\nuse App\\Models\\{Order, Refund as R};\nrequire_once __DIR__ . '/../bootstrap.php';\nclass X { use HasFactory; }\n";
  assert.deepEqual(importsIn('app/Http/X.php', src), { imports: [['App\\Refunds\\RefundService', 4], ['App\\Models\\Order', 5], ['App\\Models\\Refund', 5], ['./../bootstrap.php', 6]], declares: ['App\\Http'] });
});

test('Ruby: require and require_relative', () => {
  assert.deepEqual(importsIn('app/web/routes.rb', "require 'json'\nrequire_relative '../refunds/service'\nrequire_relative 'helpers'\n").imports, [['json', 1], ['../refunds/service', 2], ['./helpers', 3]]);
});

test('Rust: use trees, self and super, and the modules a file declares', () => {
  const src = 'use std::collections::HashMap;\nuse crate::refunds::{Refund, money::{Money, self}};\npub(crate) use super::shared::*;\nmod orders;\n';
  assert.deepEqual(importsIn('src/web.rs', src).imports, [['std::collections::HashMap', 1], ['crate::refunds::Refund', 2], ['crate::refunds::money::Money', 2], ['crate::refunds::money', 2], ['super::shared', 3], ['self::orders', 4]]);
  assert.deepEqual(importsIn('Cargo.toml', '[package]\nname = "shop-core"\nversion = "0.1.0"\n').declares, ['shop-core']);
  assert.deepEqual(importsIn('package.json', '{"name": "@acme/shared"}').declares, ['@acme/shared']);
});

test('Java: methods with their length and decisions, constructors, and nothing for control blocks or anonymous classes', () => {
  const src = [
    'class Refunds {', //                                           1
    '  Refunds(Repo r) { this.r = r; }', //                          2
    '  @Transactional', //                                           3
    '  public Refund refund(Order o) throws Exception {', //          4
    '    if (o == null || o.paid()) { throw new X("if (no)"); }', //  5
    '    for (Line l : o.lines()) {', //                             6
    '      switch (l.kind()) { case A: break; case B: break; }', //   7
    '    }', //                                                      8
    '    try { r.save(o); } catch (Exception e) { log(e); }', //       9
    '    Runnable x = new Runnable() { public void run() { if (a && b) go(); } };', // 10
    '    return null;', //                                           11
    '  }', //                                                        12
    '}',
  ].join('\n');
  assert.deepEqual(fns('src/main/java/acme/Refunds.java', src), ['Refunds@2:1/1', 'refund@4:9/7', 'run@10:1/3']);
});

test('JavaScript and TypeScript: functions, methods and arrows, each decision in the innermost one', () => {
  const src = [
    'export async function refund(order: Order): Promise<void> {',
    "  if (!order) return;",
    '  const lines = order.lines.map((l) => {',
    '    return l.qty > 0 && l.price ? l : null;',
    '  });',
    '}',
    'class Shop {',
    '  total(items: Item[]): number {',
    '    let t = 0; for (const i of items) t += i.price ?? 0;',
    '    return t;',
    '  }',
    '}',
    'const fee = (amount) => {',
    "  switch (amount) { case 1: return 'a'; default: return 'b'; }",
    '};',
  ].join('\n');
  assert.deepEqual(fns('src/shop.ts', src), ['refund@1:6/2', '(anonymous)@3:3/2', 'total@8:4/3', 'fee@13:3/2']);
});

test('JavaScript and TypeScript: a regex literal, a destructured parameter and an object return type are the function\'s own', () => {
  const src = [
    'const BRACE = /\\)\\s*\\{|[`{]/g;', //                               1
    'export function Button({ label, onClick }: { label: string; onClick: () => void }) {', // 2
    '  if (!label) return null;', //                                   3
    "  return label.replace(/[{}]/g, '') && onClick;", //               4
    '}', //                                                            5
    'function total(items: Item[]): { sum: number; count: number } | undefined {', // 6
    '  for (const i of items) if (i.ok) count++;', //                  7
    '  return { sum, count };', //                                     8
    '}', //                                                            9
    'const pick = ({ a }: P): { a: number } => {', //                  10
    '  return a ? { a } : { a: 0 };', //                               11
    '};', //                                                           12
    'const x = ok ? load(a) : { empty: true };', //                    13
  ].join('\n');
  assert.deepEqual(fns('src/ui/Button.tsx', src), ['Button@2:4/3', 'total@6:4/3', 'pick@10:3/1'], 'no `{` of a regex, no ternary\'s object');
});

test('Kotlin, C#, Go, PHP and Rust: functions by their own keyword or signature', () => {
  assert.deepEqual(fns('a/Refunds.kt', 'class Refunds(val r: Repo) {\n  fun refund(o: Order): Refund {\n    if (o.paid && o.open) return x\n    transaction(db) { save(o) }\n    return when (o.kind) { A -> 1\n B -> 2 }\n  }\n}\n'), ['refund@2:6/5']);
  assert.deepEqual(fns('Shop/Refunds.cs', 'public class Refunds\n{\n    public async Task<Refund> Refund(Order o)\n    {\n        foreach (var l in o.Lines) { if (l.Qty > 0) Add(l); }\n        return o.Refund ?? None;\n    }\n}\n'), ['Refund@3:5/4']);
  assert.deepEqual(fns('internal/refunds/r.go', 'package refunds\n\nfunc (s *Service) Refund(id string) (*Refund, error) {\n\tif id == "" {\n\t\treturn nil, err\n\t}\n\tgo func() {\n\t\tfor _, x := range xs { _ = x }\n\t}()\n\treturn nil, nil\n}\n'), ['Refund@3:9/2', '(anonymous)@7:3/2']);
  // `interface{}` and `struct{}` are types, in the parameters and in what it returns
  assert.deepEqual(fns('internal/codec/json.go', 'package codec\n\nfunc toJSON(m map[string]interface{}, done chan struct{}) ([]byte, error) {\n\tif m == nil {\n\t\treturn nil, nil\n\t}\n\treturn nil, nil\n}\n\nfunc (s *Store) Get(key string) interface{} {\n\tfor k := range s.m {\n\t\t_ = k\n\t}\n\treturn nil\n}\n'), ['toJSON@3:6/2', 'Get@10:6/2']);
  assert.deepEqual(fns('app/Refunds.php', "<?php\nclass Refunds {\n  public function store(Request $r): JsonResponse {\n    if ($r->paid && $r->open) { return null; }\n    $f = function ($x) use ($y) { foreach ($x as $i) {} };\n    return $r ?? null;\n  }\n}\n"), ['store@3:5/4', '(anonymous)@5:1/2']);
  assert.deepEqual(fns('src/refunds.rs', 'impl Refunds {\n    pub fn refund(&self, o: &Order) -> Result<Refund, Error> {\n        match o.kind {\n            Kind::A => 1,\n            Kind::B => 2,\n        };\n        if o.paid && o.open { return Err(e); }\n        Ok(r)\n    }\n}\n'), ['refund@2:8/5']);
});

test('Python and Ruby: functions by their indentation and their end', () => {
  const py = 'class Refunds:\n    def refund(\n        self, order,\n    ):\n        if order.paid and order.open:\n            return None\n        for line in order.lines:\n            pass\n\n    async def total(self):\n        return 0\n';
  assert.deepEqual(fns('shop/refunds.py', py), ['refund@2:7/4', 'total@10:2/1']);
  const rb = 'class Refunds\n  def refund(order)\n    return nil unless order.paid && order.open\n    order.lines.each do |l|\n      next if l.qty.zero?\n    end\n  end\n\n  def total = 0\nend\n';
  assert.deepEqual(fns('app/refunds.rb', rb), ['refund@2:6/4', 'total@9:1/1']);
});

test('size and the debt markers of comments, never those of a string', () => {
  const m = metricsIn('src/a.go', `package a\n\n// ${NOTE}: split it\n/* ${BROKEN} rounding, ${NOTE} too */\nvar s = "${NOTE} in a string"\n`);
  assert.deepEqual([m.lines, m.code, m.markers], [5, 2, { [NOTE]: 2, [BROKEN]: 1 }]);
  assert.deepEqual(metricsIn('a.py', `# HACK: for now\nx = 1  # ${NOTE}\n`).markers, { HACK: 1, [NOTE]: 1 });
});

test('duplication: windows of six lines compared normalized, each copy once, against where it appears first', () => {
  const body = ['total = 0', 'for line in order.lines:', '    total += line.price * line.qty', 'if total > limit:', '    raise TooMuch(total)', 'tax = total * rate', 'return total + tax'];
  const a = codeLines('shop/a.py', ['import os', 'def a(order):', ...body.map((l) => `    ${l}`), ''].join('\n'));
  const b = codeLines('shop/b.py', ['# the same, copied', 'def b(order):', ...body.map((l) => `        ${l}  # again`), 'x = 1'].join('\n'));
  assert.equal(a.length, 8, 'the import is not compared');
  const d = duplicatedBlocks([{ file: 'shop:shop/a.py', lines: a }, { file: 'shop:shop/b.py', lines: b }]);
  assert.deepEqual(d.blocks, [{ file: 'shop:shop/b.py', line: 3, end: 9, lines: 7, also: { file: 'shop:shop/a.py', line: 3 } }]);
  assert.equal(d.lines, 14, 'both copies are duplicated code');
  const same = Array.from({ length: 9 }, () => 'i += 1');
  assert.deepEqual(duplicatedBlocks([{ file: 'x', lines: same.map((l, i): [number, string] => [i + 1, l]) }]).blocks, [], 'a line that repeats itself is no copy');
});
