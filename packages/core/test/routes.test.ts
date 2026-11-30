/** What the map makes of what one file cannot say alone: a FastAPI router another file mounts, and a Go module that serves with net/http. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { detectFile } from '@laru/detect';
import { buildSystemMap } from '../src/build.ts';
import type { RepoExtraction } from '../src/extract.ts';
import type { Workspace } from '../src/workspace.ts';

const ws = { app: 'tienda', title: 'Tienda', repos: [{ name: 'app', source: 'git', url: 'https://x.test/app.git', branch: 'main', role: 'service' }], services: [], checkouts: {}, lock: {}, docsLanguage: 'es' } as unknown as Workspace;
/** An extraction as the detectors read these files, with every file of the tree. */
const ex = (files: Record<string, string>): RepoExtraction => ({ repo: 'app', commit: 'c0ffee', ref: 'main', detectors: 0, tree: Object.fromEntries(Object.keys(files).map((p) => [p, p])), files: Object.fromEntries(Object.entries(files).map(([p, src]) => [p, { blob: p, findings: detectFile(p, src) }])) });
const endpoints = (m: ReturnType<typeof buildSystemMap>, svc: string) => m.nodes.filter((n) => n.type === 'endpoint' && n.service === svc).map((n) => n.name).sort();

test('a FastAPI router takes the prefix of the include_router that mounts it from another file, and of where that router is mounted', () => {
  const m = buildSystemMap(ws, [ex({
    'api/requirements.txt': 'fastapi==0.110.0\n',
    'api/app/main.py': [
      'from fastapi import FastAPI, APIRouter', 'from app.routers import refunds', 'from .routers.orders import router as orders_router', '',
      'app = FastAPI()', 'api = APIRouter(prefix="/api")', '@api.get("/ping")', 'def ping():', '    pass', '',
      'api.include_router(refunds.router, prefix="/v1")', 'app.include_router(api)', 'app.include_router(orders_router, prefix="/shop")', 'app.include_router(orders_router, prefix="/legacy")',
    ].join('\n'),
    'api/app/routers/refunds.py': 'router = APIRouter(prefix="/refunds")\n\n@router.get("/{refund_id}")\ndef get_refund(refund_id: int):\n    pass\n',
    'api/app/routers/orders.py': 'router = APIRouter()\n\n@router.post("/orders")\ndef create_order():\n    pass\n',
    'api/app/routers/unused.py': 'router = APIRouter(prefix="/draft")\n\n@router.get("/x")\ndef x():\n    pass\n',
  })]);
  assert.deepEqual(endpoints(m, 'svc:api'), ['GET /api/ping', 'GET /api/v1/refunds/{refund_id}', 'GET /draft/x', 'POST /legacy/orders', 'POST /shop/orders'],
    'a router mounted twice serves at both; one nobody mounts keeps its own prefix');
});

test('a Go module whose main serves with net/http alone is a service, rooted at its go.mod; a framework or a Dockerfile there makes no second one', () => {
  const m = buildSystemMap(ws, [ex({
    'refunds/go.mod': 'module github.com/acme/refunds\n\ngo 1.22\n',
    'refunds/Dockerfile': 'FROM golang:1.22\n',
    'refunds/cmd/server/main.go': 'package main\n\nfunc main() {\n\tmux := http.NewServeMux()\n\tmux.HandleFunc("GET /refunds/{id}", getRefund)\n\thttp.ListenAndServe(":8080", mux)\n}\n',
    'refunds/internal/store/store.go': 'package store\n\nfunc (Refund) TableName() string { return "refunds" }\n',
    'orders/go.mod': 'module github.com/acme/orders\n\nrequire github.com/gin-gonic/gin v1.9.1\n',
    'orders/main.go': 'package main\n\nfunc main() {\n\tr := gin.Default()\n\tr.GET("/orders", list)\n\tsrv := &http.Server{Handler: r}\n\tsrv.ListenAndServe()\n}\n',
    'tools/go.mod': 'module github.com/acme/tools\n',
    'tools/cmd/lint/main.go': 'package main\n\nfunc main() { fmt.Println("lint") }\n',
  })]);
  const services = m.nodes.filter((n) => n.type === 'service').map((n) => `${n.id} ${n.attrs?.dir} ${n.kind}${n.attrs?.base ? ` on ${n.attrs.base}` : ''}`).sort();
  assert.deepEqual(services, ['svc:orders orders go', 'svc:refunds refunds go on golang:1.22'], 'a module that serves nothing (tools) is no service');
  assert.deepEqual(endpoints(m, 'svc:refunds'), ['GET /refunds/{id}']);
  assert.ok(m.facts.some((f) => f.s === 'svc:refunds' && f.o === 'tbl:refunds'), 'the code of the whole module is its service\'s, not only its main\'s folder');
});
