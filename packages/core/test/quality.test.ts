/** The architecture as it is built and the debt of its code: imports resolved in every language, rules checked, modules measured. */
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { test } from 'node:test';
import { importsIn } from '@laru/detect';
import { addRepo, appDebt, architectureOf, checkWorkspace, context, debtOf, importEdges, initWorkspace, knowledgeWrite, loadGraph, loadKnowledge, refreshMap, syncRepos, type CodeFile } from '../src/index.ts';
import { makeFixture } from './fixture.ts';

/** Each file read as the core reads it, and where its imports land. */
function edges(files: Record<string, string>): string[] {
  const code: CodeFile[] = Object.entries(files).map(([path, src]) => ({ repo: 'shop', path, ...importsIn(path, src) }));
  return importEdges(code, { shop: Object.keys(files) }).map((e) => `${e.from.slice(5)}:${e.line} → ${e.to.map((t) => t.slice(5)).join(', ')}`).sort();
}

test('imports resolve to the files of the workspace as each language resolves them', () => {
  assert.deepEqual(edges({
    'api/src/main/java/acme/web/A.java': 'package acme.web;\nimport acme.db.Table;\nimport static acme.db.Table.of;\nimport acme.util.*;\nimport java.util.List;\n',
    'api/src/main/java/acme/db/Table.java': 'package acme.db;\nclass Table {}',
    'api/src/main/kotlin/acme/util/Strings.kt': 'package acme.util\nfun slug(s: String) = s\n',
    'api/src/main/kotlin/acme/web/B.kt': 'package acme.web\nimport acme.util.slug\n',
  }), ['api/src/main/java/acme/web/A.java:2 → api/src/main/java/acme/db/Table.java', 'api/src/main/java/acme/web/A.java:3 → api/src/main/java/acme/db/Table.java', 'api/src/main/java/acme/web/A.java:4 → api/src/main/kotlin/acme/util/Strings.kt', 'api/src/main/kotlin/acme/web/B.kt:2 → api/src/main/kotlin/acme/util/Strings.kt']);
  assert.deepEqual(edges({
    'web/package.json': '{"name": "web"}', 'shared/package.json': '{"name": "@acme/shared"}', 'shared/src/index.ts': 'export {}', 'shared/src/money.ts': '',
    'web/src/app.tsx': "import { a } from './db/client.js';\nimport { b } from '@/ui';\nimport { c } from '@acme/shared';\nimport { d } from '@acme/shared/money';\nimport React from 'react';\nimport V from './V.vue';\n",
    'web/src/db/client.ts': '', 'web/src/ui/index.tsx': '', 'web/src/V.vue': '',
  }), ['web/src/app.tsx:1 → web/src/db/client.ts', 'web/src/app.tsx:2 → web/src/ui/index.tsx', 'web/src/app.tsx:3 → shared/src/index.ts', 'web/src/app.tsx:4 → shared/src/money.ts', 'web/src/app.tsx:6 → web/src/V.vue']);
  assert.deepEqual(edges({
    'src/shop/__init__.py': '', 'src/shop/db/__init__.py': '', 'src/shop/db/tables.py': '', 'src/shop/web/__init__.py': '', 'src/shop/web/helpers.py': '', 'src/shop/logging.py': '',
    'src/shop/web/views.py': 'import logging\nfrom shop.db.tables import Refund\nfrom . import helpers\nfrom ..db import tables\nimport shop.db\n',
  }), ['src/shop/web/views.py:2 → src/shop/db/tables.py', 'src/shop/web/views.py:3 → src/shop/web/helpers.py', 'src/shop/web/views.py:4 → src/shop/db/tables.py', 'src/shop/web/views.py:5 → src/shop/db/__init__.py'], 'the standard library\'s logging is not the package\'s own shop/logging.py');
  assert.deepEqual(edges({
    'svc/go.mod': 'module github.com/acme/shop\n', 'svc/internal/db/db.go': 'package db', 'svc/internal/db/db_test.go': 'package db', 'svc/internal/db/sql.go': 'package db',
    'svc/internal/web/web.go': 'package web\nimport (\n\t"fmt"\n\t"github.com/acme/shop/internal/db"\n\t"github.com/other/log"\n)\n',
  }), ['svc/internal/web/web.go:4 → svc/internal/db/db.go, svc/internal/db/sql.go']);
  assert.deepEqual(edges({
    'Shop/Db/Repo.cs': 'namespace Shop.Db;\nclass Repo {}', 'Shop/Db/Sql.cs': 'namespace Shop.Db { class Sql {} }',
    'Shop/Web/C.cs': 'using System;\nusing Shop.Db;\nusing static Shop.Db.Repo;\nnamespace Shop.Web;\n',
  }), ['Shop/Web/C.cs:2 → Shop/Db/Repo.cs, Shop/Db/Sql.cs', 'Shop/Web/C.cs:3 → Shop/Db/Repo.cs']);
  assert.deepEqual(edges({
    'src/Db/Repo.php': '<?php\nnamespace App\\Db;\nclass Repo {}', 'bootstrap.php': '<?php',
    'src/Web/C.php': "<?php\nnamespace App\\Web;\nuse App\\Db\\Repo;\nuse Illuminate\\Http\\Request;\nrequire __DIR__ . '/../../bootstrap.php';\n",
  }), ['src/Web/C.php:3 → src/Db/Repo.php', 'src/Web/C.php:5 → bootstrap.php']);
  assert.deepEqual(edges({
    'lib/shop/db/store.rb': '', 'app/web/helpers.rb': '',
    'app/web/routes.rb': "require 'json'\nrequire 'shop/db/store'\nrequire_relative 'helpers'\n",
  }), ['app/web/routes.rb:2 → lib/shop/db/store.rb', 'app/web/routes.rb:3 → app/web/helpers.rb']);
  assert.deepEqual(edges({
    'core/Cargo.toml': '[package]\nname = "shop-core"\n', 'core/src/lib.rs': 'pub mod money;', 'core/src/money.rs': '',
    'api/Cargo.toml': '[package]\nname = "shop-api"\n', 'api/src/main.rs': 'mod web;\nmod db;\n', 'api/src/db.rs': '', 'api/src/web/mod.rs': 'mod routes;', 'api/src/web/routes.rs': '',
    'api/src/web/handlers.rs': 'use crate::db::Store;\nuse super::routes;\nuse shop_core::money::{Money, Cents};\nuse std::io;\n',
  }), ['api/src/main.rs:1 → api/src/web/mod.rs', 'api/src/main.rs:2 → api/src/db.rs', 'api/src/web/handlers.rs:1 → api/src/db.rs', 'api/src/web/handlers.rs:2 → api/src/web/routes.rs', 'api/src/web/handlers.rs:3 → core/src/money.rs', 'api/src/web/handlers.rs:3 → core/src/money.rs', 'api/src/web/mod.rs:1 → api/src/web/routes.rs', 'core/src/lib.rs:1 → core/src/money.rs']);
});

/** The same, across projects: `repo:path:line → repo:path`. */
function edgesIn(repos: Record<string, Record<string, string>>): string[] {
  const code: CodeFile[] = Object.entries(repos).flatMap(([repo, files]) => Object.entries(files).map(([path, src]) => ({ repo, path, ...importsIn(path, src) })));
  return importEdges(code, Object.fromEntries(Object.entries(repos).map(([r, fs]) => [r, Object.keys(fs)]))).map((e) => `${e.from}:${e.line} → ${e.to.join(', ')}`).sort();
}

test('where two services hold the same name, an import reaches the importer\'s own: its build, its project, its nearest source root', () => {
  // Java: two projects declare acme.config; what only the other has is still the other's
  assert.deepEqual(edgesIn({
    orders: { 'pom.xml': '', 'src/main/java/acme/config/Security.java': 'package acme.config;\nclass Security {}', 'src/main/java/acme/web/A.java': 'package acme.web;\nimport acme.config.Security;\nimport acme.money.Money;\n' },
    payments: { 'pom.xml': '', 'src/main/java/acme/config/Security.java': 'package acme.config;\nclass Security {}', 'src/main/java/acme/money/Money.java': 'package acme.money;\nclass Money {}' },
  }), ['orders:src/main/java/acme/web/A.java:2 → orders:src/main/java/acme/config/Security.java', 'orders:src/main/java/acme/web/A.java:3 → payments:src/main/java/acme/money/Money.java']);
  // C# and Kotlin: the projects of one repo, each with its build
  assert.deepEqual(edges({
    'orders/Orders.csproj': '', 'orders/Config/Security.cs': 'namespace Acme.Config;\nclass Security {}', 'orders/Web/C.cs': 'using Acme.Config;\nusing Acme.Shared;\nnamespace Acme.Web;\n',
    'payments/Payments.csproj': '', 'payments/Config/Security.cs': 'namespace Acme.Config;\nclass Security {}', 'shared/Shared.csproj': '', 'shared/Money.cs': 'namespace Acme.Shared;\nclass Money {}',
    'a/build.gradle.kts': '', 'a/src/main/kotlin/Db.kt': 'package acme.db\nclass Db', 'a/src/main/kotlin/Web.kt': 'package acme.web\nimport acme.db.Db\n', 'b/build.gradle.kts': '', 'b/src/main/kotlin/Db.kt': 'package acme.db\nclass Db',
  }), ['a/src/main/kotlin/Web.kt:2 → a/src/main/kotlin/Db.kt', 'orders/Web/C.cs:1 → orders/Config/Security.cs', 'orders/Web/C.cs:2 → shared/Money.cs']);
  // PHP: two Composer services
  assert.deepEqual(edges({
    'a/composer.json': '{}', 'a/src/Db/Repo.php': '<?php\nnamespace App\\Db;\nclass Repo {}', 'a/src/Web/C.php': '<?php\nnamespace App\\Web;\nuse App\\Db\\Repo;\n',
    'b/composer.json': '{}', 'b/src/Db/Repo.php': '<?php\nnamespace App\\Db;\nclass Repo {}',
  }), ['a/src/Web/C.php:3 → a/src/Db/Repo.php']);
  // Python and Ruby: a monorepo of services with the same packages
  assert.deepEqual(edges({
    'svc-a/app/__init__.py': '', 'svc-a/app/db.py': '', 'svc-b/app/__init__.py': '', 'svc-b/app/db.py': '', 'svc-b/app/web.py': 'from app.db import Table\n',
    'a/lib/shop/db.rb': '', 'b/lib/shop/db.rb': '', 'b/app/x.rb': "require 'shop/db'\n",
  }), ['b/app/x.rb:1 → b/lib/shop/db.rb', 'svc-b/app/web.py:1 → svc-b/app/db.py']);
  // a Rust crate, a package.json's name and a Go module that two projects bear alike
  const twin = {
    'Cargo.toml': '[workspace]\n', 'common/Cargo.toml': '[package]\nname = "common"\n', 'common/src/money.rs': '', 'api/src/main.rs': 'use common::money::Money;\n',
    'packages/ui/package.json': '{"name": "@repo/ui"}', 'packages/ui/button.tsx': '', 'apps/web/page.tsx': "import { B } from '@repo/ui/button';\n",
    'go.mod': 'module api\n', 'internal/db/db.go': 'package db', 'cmd/main.go': 'package main\nimport (\n\t"api/internal/db"\n)\n',
  };
  assert.deepEqual(edgesIn({ shop: twin, billing: twin }), ['shop', 'billing'].flatMap((r) => [`${r}:api/src/main.rs:1 → ${r}:common/src/money.rs`, `${r}:apps/web/page.tsx:1 → ${r}:packages/ui/button.tsx`, `${r}:cmd/main.go:3 → ${r}:internal/db/db.go`]).sort());
  // and two in one project: the importer's own Go module or package.json (its build's folder itself), the crate of its own workspace
  assert.deepEqual(edges({
    'services/orders/go.mod': 'module app\n', 'services/orders/internal/db/db.go': 'package db', 'services/orders/cmd/main.go': 'package main\nimport (\n\t"app/internal/db"\n)\n',
    'services/billing/go.mod': 'module app\n', 'services/billing/internal/db/db.go': 'package db',
    'a/package.json': '{"name": "@repo/ui"}', 'a/src/index.ts': '', 'a/src/app.ts': "import { B } from '@repo/ui';\n", 'b/package.json': '{"name": "@repo/ui"}', 'b/src/index.ts': '',
    'svc-a/Cargo.toml': '[workspace]\n', 'svc-a/common/Cargo.toml': '[package]\nname = "common"\n', 'svc-a/common/src/money.rs': '', 'svc-a/api/Cargo.toml': '[package]\nname = "api"\n', 'svc-a/api/src/main.rs': 'use common::money::Money;\n',
    'svc-b/Cargo.toml': '[workspace]\n', 'svc-b/common/Cargo.toml': '[package]\nname = "common"\n', 'svc-b/common/src/money.rs': '',
  }), ['a/src/app.ts:1 → a/src/index.ts', 'services/orders/cmd/main.go:3 → services/orders/internal/db/db.go', 'svc-a/api/src/main.rs:1 → svc-a/common/src/money.rs']);
});

test('what the importer\'s project does not hold reaches another project\'s, as its language finds it there', () => {
  // Python: a package at the other project's root or in its src/, as installing it puts it on the path; the importer's own first
  assert.deepEqual(edgesIn({
    fastapi: { 'app/__init__.py': '', 'app/db.py': '', 'app/main.py': 'from flaskapp.views import bp\nimport flaskapp\nfrom app import db\nimport config\n' },
    flask: { 'src/flaskapp/__init__.py': '', 'src/flaskapp/views.py': '', 'app/__init__.py': '', 'app/db.py': '', 'config.py': '' },
  }), ['fastapi:app/main.py:1 → flask:src/flaskapp/views.py', 'fastapi:app/main.py:2 → flask:src/flaskapp/__init__.py', 'fastapi:app/main.py:3 → fastapi:app/db.py'], 'a module loose at its root is no package of it');
  assert.deepEqual(edgesIn({
    fastapi: { 'backend/__init__.py': '', 'backend/config.py': '', 'backend/app/__init__.py': '', 'backend/app/db.py': '', 'jobs/run.py': '', 'backend/app/main.py': 'from app.db import engine\nfrom app import db\nimport jobs\nfrom config import settings\n' },
    web: { 'requirements.txt': '', 'app/__init__.py': '', 'app/utils.py': '', 'app/config.py': '', 'app/main.py': 'from utils import slugify\nimport config\n' },
    seeds: { 'backend/__init__.py': '', 'backend/requirements.txt': '', 'backend/app/__init__.py': '', 'backend/app/db.py': '', 'scripts/seed.py': 'from app.db import engine\n' },
    ns: { 'backend/__init__.py': '', 'backend/config.py': '', 'backend/app/main.py': 'from config import settings\n' },
    flask: { 'app/__init__.py': '', 'app/db.py': '', 'jobs/__init__.py': '', 'config/__init__.py': '', 'utils/__init__.py': '' },
  }), [], 'a name its project holds, right inside the package a run starts from (past a namespace folder) or a namespace folder, is never another project\'s');
  assert.deepEqual(edgesIn({
    web: { 'app/__init__.py': '', 'app/routers/__init__.py': '', 'app/routers/billing/__init__.py': '', 'app/routers/billing/views.py': 'from billing.client import BillingClient\n',
      'app/billing.py': 'from billing.client import BillingClient\n', 'app/main.py': 'from billing.client import BillingClient\n' },
    cron: { 'backend/__init__.py': '', 'backend/requirements.txt': '', 'backend/billing.py': '', 'scripts/seed.py': 'from billing.client import C\n' },
    shop: { 'manage.py': 'from api.client import C\n', 'shop/__init__.py': '', 'shop/api/__init__.py': '' },
    store: { 'pyproject.toml': '', 'src/store/__init__.py': '', 'src/store/common/__init__.py': '', 'src/store/main.py': 'from common.money import Money\n' },
    billing: { 'src/billing/__init__.py': '', 'src/billing/client.py': '' },
    b: { 'api/__init__.py': '', 'api/client.py': '', 'src/common/__init__.py': '', 'src/common/money.py': '' },
  }), ['cron:scripts/seed.py:1 → billing:src/billing/client.py', 'shop:manage.py:1 → b:api/client.py', 'store:src/store/main.py:1 → b:src/common/money.py',
    'web:app/billing.py:1 → billing:src/billing/client.py', 'web:app/main.py:1 → billing:src/billing/client.py', 'web:app/routers/billing/views.py:1 → billing:src/billing/client.py'],
  'a package deeper in its own, in one that does not hold the importer or in an installed one (src/), a module named like the package it imports from is no name it imports from a root');
  assert.deepEqual(edgesIn({
    fastapi: { 'proto/orders.proto': '', 'app.py': 'import logging\nimport email.utils\nfrom test import support\nfrom proto import orders_pb2\nfrom common.money import Money\n' },
    flask: { 'src/logging/__init__.py': '', 'email/__init__.py': '', 'email/utils.py': '', 'test/__init__.py': '', 'proto/__init__.py': '', 'proto/orders_pb2.py': '', 'src/common/__init__.py': '', 'src/common/money.py': '' },
    flaskc: { 'common/__init__.py': '', 'common/money.py': '' },
  }), ['fastapi:app.py:5 → flask:src/common/money.py, flaskc:common/money.py'], 'the standard library and the modules its own .proto generate are never another project\'s; a package two projects hold is either');
  assert.deepEqual(edgesIn({
    web: { 'app/__init__.py': '', 'app/routers/__init__.py': '', 'app/routers/billing.py': 'from billing.client import BillingClient\nfrom billing.v1 import billing_pb2\n', 'protos/billing/v1/billing.proto': '' },
    mono: { 'services/billing/pyproject.toml': '', 'services/billing/src/billing/__init__.py': '', 'services/billing/src/billing/utils.py': '', 'services/billing/scripts/jobs/run.py': '',
      'services/orders/pyproject.toml': '', 'services/orders/src/orders/__init__.py': '', 'services/orders/src/orders/api.py': 'from utils.money import Money\nfrom jobs.queue import push\n',
      'services/payments/__init__.py': '', 'services/payments/requirements.txt': '', 'services/payments/jobs/__init__.py': '', 'services/payments/utils.py': '' },
    django: { 'requirements.txt': '', 'shop/__init__.py': '', 'shop/views.py': 'from utils.money import Money\n', 'dashboard/__init__.py': '', 'dashboard/package.json': '{}', 'dashboard/utils/__init__.py': '' },
    billing: { 'src/billing/__init__.py': '', 'src/billing/client.py': '' },
    libs: { 'src/utils/__init__.py': '', 'src/utils/money.py': '', 'src/jobs/__init__.py': '', 'src/jobs/queue.py': '' },
  }), ['django:shop/views.py:1 → libs:src/utils/money.py', 'mono:services/orders/src/orders/api.py:1 → libs:src/utils/money.py', 'mono:services/orders/src/orders/api.py:2 → libs:src/jobs/queue.py', 'web:app/routers/billing.py:1 → billing:src/billing/client.py'],
  'a module inside a package, a folder of another build of its project (also a package with its own), of a package.json\'s folder, of a .proto: none is a name it imports from a root');
  assert.deepEqual(edgesIn({
    mono: { 'services/__init__.py': '', 'services/common/__init__.py': '', 'services/orders/pyproject.toml': '', 'services/orders/src/orders/__init__.py': '', 'services/orders/src/orders/api.py': 'from common.money import Money\n',
      'services/shipping/requirements.txt': '', 'services/shipping/main.py': 'from common.money import Money\n' },
    libs: { 'src/common/__init__.py': '', 'src/common/money.py': '' },
  }), ['mono:services/orders/src/orders/api.py:1 → libs:src/common/money.py', 'mono:services/shipping/main.py:1 → libs:src/common/money.py'],
  'a package above a service\'s build (services/__init__.py) is not where the service runs from: its children are no names of the service');
  // Ruby: a file of the lib/ of another project's gem, its load path; a project with no .gemspec is no gem
  assert.deepEqual(edgesIn({
    shop: { 'app/x.rb': "require 'billing/invoice'\nrequire 'json'\nrequire 'redis'\nrequire 'money/core'\n" },
    billing: { 'billing.gemspec': '', 'lib/billing/invoice.rb': '', 'script/json.rb': '' },
    rails: { Gemfile: '', 'lib/redis.rb': '' }, a: { 'gems/money/money.gemspec': '', 'gems/money/lib/money/core.rb': '' }, b: { 'b.gemspec': '', 'lib/money/core.rb': '' },
  }), ['shop:app/x.rb:1 → billing:lib/billing/invoice.rb', 'shop:app/x.rb:4 → a:gems/money/lib/money/core.rb, b:lib/money/core.rb']);
  // PHP (Composer's psr-4 maps a namespace to the folder whose files declare it), C# and Rust (a crate by its Cargo package's name)
  assert.deepEqual(edgesIn({
    shop: { 'composer.json': '{}', 'src/Web/C.php': '<?php\nnamespace Shop\\Web;\nuse Billing\\Invoice;\nuse Billing\\Tax\\Rate;\n', 'Shop.csproj': '', 'Web/C.cs': 'using Billing.Core;\nnamespace Shop.Web;\n', 'Cargo.toml': '[package]\nname = "shop"\n', 'src/main.rs': 'use billing_core::invoice::Invoice;\n' },
    billing: { 'composer.json': '{"autoload": {"psr-4": {"Billing\\\\": "src/"}}}', 'src/Invoice.php': '<?php\nnamespace Billing;\nclass Invoice {}', 'src/Tax/Rate.php': '<?php\nnamespace Billing\\Tax;\nclass Rate {}',
      'Billing.csproj': '', 'Core/Invoice.cs': 'namespace Billing.Core;\nclass Invoice {}', 'Cargo.toml': '[package]\nname = "billing-core"\n', 'src/lib.rs': '', 'src/invoice.rs': '' },
  }), ['shop:Web/C.cs:1 → billing:Core/Invoice.cs', 'shop:src/Web/C.php:3 → billing:src/Invoice.php', 'shop:src/Web/C.php:4 → billing:src/Tax/Rate.php', 'shop:src/main.rs:1 → billing:src/invoice.rs']);
});

/** A project with the same shape in every language: a web layer that must not reach the data layer, and a copied block. */
const SHOP: Record<string, string> = {
  'api/src/main/java/acme/web/RefundController.java': 'package acme.web;\n\nimport acme.db.RefundTable;\nimport acme.refunds.RefundService;\n\npublic class RefundController {}\n',
  'api/src/main/java/acme/web/Dto.java': 'package acme.web;\npublic class Dto {}\n',
  'api/src/main/java/acme/db/RefundTable.java': 'package acme.db;\npublic class RefundTable {}\n',
  'api/src/main/java/acme/refunds/RefundService.java': [
    'package acme.refunds;', 'import acme.db.RefundTable;', 'import acme.web.Dto;', 'public class RefundService {',
    '  public Refund refund(Order o) {', '    if (o == null || !o.paid()) return null;', '    for (Line l : o.lines()) { if (l.qty() > 0 && l.open()) add(l); }',
    '    switch (o.kind()) { case A: break; case B: break; default: break; }', '    return null;', '  }', '}',
  ].join('\n'),
  'api/src/test/java/acme/web/RefundControllerTest.java': 'package acme.web;\nimport acme.db.RefundTable;\nclass RefundControllerTest {}\n',
  'py/shop/__init__.py': '', 'py/shop/db/__init__.py': '', 'py/shop/db/tables.py': 'REFUNDS = "refunds"\n', 'py/shop/web/__init__.py': '',
  'py/shop/web/views.py': `from shop.db import tables\n\n# ${['TO', 'DO'].join('')}: page it\ndef refunds(order):\n    total = 0\n    for line in order.lines:\n        total += line.price * line.qty\n    if total > order.limit:\n        raise TooMuch(total)\n    tax = total * order.rate\n    return total + tax\n`,
  'py/shop/web/admin.py': 'def refunds_admin(order):\n    total = 0\n    for line in order.lines:\n        total += line.price * line.qty\n    if total > order.limit:\n        raise TooMuch(total)\n    tax = total * order.rate\n    return total + tax\n',
  'gosvc/go.mod': 'module github.com/acme/shop\n', 'gosvc/internal/db/db.go': 'package db\n',
  'gosvc/internal/web/web.go': 'package web\n\nimport "github.com/acme/shop/internal/db"\n',
  'front/package.json': '{"name": "front", "scripts": {"build": "vite build"}}', 'front/src/db/client.ts': 'export const db = 1;\n',
  'front/src/web/routes.ts': "import { db } from '../db/client';\n",
  'cs/Shop/Db/Repo.cs': 'namespace Shop.Db;\npublic class Repo {}\n', 'cs/Shop/Web/Controller.cs': 'using Shop.Db;\nnamespace Shop.Web;\npublic class Controller {}\n',
  'rb/app/db/store.rb': 'class Store; end\n', 'rb/app/web/routes.rb': "require_relative '../db/store'\n",
  'php/src/Db/Repo.php': '<?php\nnamespace App\\Db;\nclass Repo {}\n', 'php/src/Web/Controller.php': '<?php\nnamespace App\\Web;\n\nuse App\\Db\\Repo;\n',
  'rs/Cargo.toml': '[package]\nname = "shop"\n', 'rs/src/lib.rs': 'mod web;\nmod db;\n', 'rs/src/db.rs': 'pub struct Store;\n', 'rs/src/web.rs': 'use crate::db::Store;\n',
};

test('the dependency rules of the Architecture piece are checked against the imports of every language, and the modules carry their debt', async () => {
  const fx = makeFixture();
  const seed = join(fx.tmp, 'seed', 'shop');
  fx.write(seed, SHOP);
  for (const args of [['init', '--quiet', '-b', 'main'], ['add', '-A'], ['commit', '--quiet', '-m', 'first']]) fx.sh(seed, ...args);
  const ws = initWorkspace(join(fx.tmp, 'ws'), { app: 'tienda', title: 'Tienda' });
  await addRepo(ws, `file://${seed}`);
  await syncRepos(ws);
  await refreshMap(ws);
  const g = loadGraph(ws);
  const w = (input: Parameters<typeof knowledgeWrite>[1]) => { const r = knowledgeWrite(ws, input, g); assert.ok(r.ok, JSON.stringify(r.issues)); };
  w({ type: 'application', title: 'Tienda', kind: 'product', status: 'active', summary: 'Una tienda.', fields: { purpose: 'Vender.' } });
  w({ type: 'module', in: 'app:tienda', id: 'mod:web', title: 'Web', kind: 'feature', status: 'active', summary: 'Lo que ve el cliente.', anchors: ['shop:**/web/**', 'shop:**/Web/**', 'shop:rs/src/web.rs'], fields: { purpose: 'Pantallas.' } });
  w({ type: 'module', in: 'app:tienda', id: 'mod:db', title: 'Datos', kind: 'feature', status: 'active', summary: 'Las tablas.', anchors: ['shop:**/db/**', 'shop:**/Db/**', 'shop:rs/src/db.rs'], fields: { purpose: 'Guardar.' } });
  w({ type: 'module', in: 'app:tienda', id: 'mod:refunds', title: 'Devoluciones', kind: 'feature', status: 'active', summary: 'Devolver pedidos.', anchors: ['shop:api/src/main/java/acme/refunds/**'], fields: { purpose: 'Devolver.' } });
  w({ type: 'architecture', in: 'app:tienda', title: 'Arquitectura', status: 'active', summary: 'Capas.', fields: {
    components: [{ component: 'web', role: 'Pantallas' }], views: '```mermaid\nflowchart LR\n  web --> db\n```', decisions: [],
    rules: [
      { from: 'mod:web', to: 'mod:db', rule: 'forbidden', reason: 'la web pasa por los servicios' },
      { from: 'mod:refunds', to: 'mod:db', rule: 'allowed' },
      { from: 'mod:web', to: '`shop:nothing/**`', rule: 'forbidden' },
    ],
  } });
  const k = loadKnowledge(ws);
  const [a] = architectureOf(ws, k, g);
  assert.deepEqual(a.violations.filter((v) => v.index === 0).map((v) => `${v.file.slice(5)}:${v.line} → ${v.target.slice(5)}`), [
    'api/src/main/java/acme/web/RefundController.java:3 → api/src/main/java/acme/db/RefundTable.java',
    'cs/Shop/Web/Controller.cs:1 → cs/Shop/Db/Repo.cs',
    'front/src/web/routes.ts:1 → front/src/db/client.ts',
    'gosvc/internal/web/web.go:3 → gosvc/internal/db/db.go',
    'php/src/Web/Controller.php:4 → php/src/Db/Repo.php',
    'py/shop/web/views.py:1 → py/shop/db/tables.py',
    'rb/app/web/routes.rb:1 → rb/app/db/store.rb',
    'rs/src/web.rs:1 → rs/src/db.rs',
  ], 'one in each language; the test that reads the table breaks nothing');
  assert.deepEqual(a.violations.filter((v) => v.index === 1).map((v) => [v.kind, v.file.slice(5), v.target.slice(5)]), [['allowed', 'api/src/main/java/acme/refunds/RefundService.java', 'api/src/main/java/acme/web/Dto.java']], 'refunds may use the data and not the web');
  assert.deepEqual(a.rules[2].files[1], 0);
  assert.equal(a.rules[2].to, 'shop:nothing/**', 'a side written as code is said without its backticks');

  const issues = (await checkWorkspace(ws, g)).issues;
  assert.equal(issues.filter((i) => i.key === 'architecture-rule').length, 9);
  assert.ok(issues.some((i) => i.key === 'architecture-rule' && i.message === 'shop:rs/src/web.rs:1 imports shop:rs/src/db.rs: mod:web must not depend on mod:db (la web pasa por los servicios)'));
  assert.deepEqual(issues.filter((i) => i.key === 'architecture-rule-unresolved').map((i) => [i.at, i.params?.value]), [['fields.rules[2].to', 'shop:nothing/**']]);

  const said = context(g, ws, 'arch:arquitectura');
  assert.match(said, /## Dependency rules, against the imports of the code \(tests aside\)/);
  assert.match(said, /- \[1\] mod:web → mod:db forbidden \(la web pasa por los servicios\): BROKEN 8 times/);
  assert.match(said, /- \[3\] mod:web → shop:nothing\/\*\* forbidden: «shop:nothing\/\*\*» names no file of the code/);

  // the debt of each module: its size, its most complex function, the block copied between two files, its markers
  const refunds = debtOf(ws, k).get('mod:refunds')!;
  assert.deepEqual([refunds.files, refunds.functions, refunds.complex[0].name, refunds.complex[0].complexity], [1, 1, 'refund', 8]);
  const web = debtOf(ws, k, 'mod:web').get('mod:web')!;
  assert.deepEqual(web.duplicated?.blocks.map((b) => [b.file.slice(5), b.line, b.end, b.also.file.slice(5), b.also.line]), [['py/shop/web/views.py', 5, 11, 'py/shop/web/admin.py', 2]]);
  assert.equal(Object.values(web.markers)[0], 1);
  assert.match(context(g, ws, 'mod:web'), /## Technical debt of its code \(tests aside\)[^#]*- Duplicated: 14 lines in blocks of 6 or more: shop:py\/shop\/web\/views\.py:5-11 repeats shop:py\/shop\/web\/admin\.py:2/);
  const app = appDebt(ws, k);
  assert.deepEqual([app.complex[0].name, app.modules[0].id, app.modules[0].duplicated], ['refund', 'mod:web', 14]);
  assert.match(context(g, ws, 'app:tienda'), /## Technical debt, the worst of its code \(tests aside\)[^#]*- Most complex[^\n]*refund at shop:api\/src\/main\/java\/acme\/refunds\/RefundService\.java:5 \(complexity 8/);
  assert.match(context(g, ws, 'app:tienda'), /- Largest files: shop:api\/src\/main\/java\/acme\/refunds\/RefundService\.java \(11 lines of code\); shop:py\/shop\/web\/views\.py \(9 lines of code\)/);
  const t0 = performance.now();
  appDebt(ws, loadKnowledge(ws));
  assert.ok(performance.now() - t0 < 500, 'a blob already read is not read again');
});
