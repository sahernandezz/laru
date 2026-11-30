/** What the map makes of what one file cannot say alone: a router another file mounts under a prefix, in every framework, and a Go module that serves with net/http. */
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

test('Flask: register_blueprint mounts a blueprint of another file, its url_prefix replacing the blueprint\'s own; Django: include mounts an app\'s urls.py', () => {
  const m = buildSystemMap(ws, [ex({
    'shop/requirements.txt': 'flask==3.0.0\n',
    'shop/app/__init__.py': [
      'from flask import Flask', 'from .refunds import bp as refunds_bp', 'from app import orders', 'from app.admin import admin', '',
      'app = Flask(__name__)', 'app.register_blueprint(refunds_bp, url_prefix="/v1/refunds")', 'app.register_blueprint(orders.bp)', 'app.register_blueprint(admin, url_prefix="/admin")',
    ].join('\n'),
    'shop/app/refunds.py': 'bp = Blueprint("refunds", __name__, url_prefix="/refunds")\n\n@bp.get("/<int:refund_id>")\ndef get_refund(refund_id):\n    pass\n',
    'shop/app/orders.py': 'bp = Blueprint("orders", __name__, url_prefix="/orders")\n\n@bp.post("")\ndef create():\n    pass\n',
    'shop/app/admin/__init__.py': 'from .users import users\nadmin = Blueprint("admin", __name__)\nadmin.register_blueprint(users, url_prefix="/users")\n\n@admin.get("/stats")\ndef stats():\n    pass\n',
    'shop/app/admin/users.py': 'users = Blueprint("users", __name__)\n\n@users.get("/<int:id>")\ndef user(id):\n    pass\n',
    'site/requirements.txt': 'django==5.0\n',
    'site/site/urls.py': 'urlpatterns = [\n    path("api/", include("shop.urls")),\n    path("", include(("blog.urls", "blog"))),\n    path("health/", views.health),\n]\n',
    'site/shop/urls.py': 'urlpatterns = [\n    path("refunds/<int:pk>/", views.refund),\n    path("v2/", include("shop.v2.urls")),\n]\n',
    'site/shop/v2/urls.py': 'urlpatterns = [path("orders/", views.orders)]\n',
    'site/blog/urls.py': 'urlpatterns = [path("posts/", views.posts)]\n',
  })]);
  assert.deepEqual(endpoints(m, 'svc:shop'), ['GET /admin/stats', 'GET /admin/users/{id}', 'GET /v1/refunds/{refund_id}', 'POST /orders'],
    'a register_blueprint with no url_prefix keeps the blueprint\'s own, one with it serves there instead');
  assert.deepEqual(endpoints(m, 'svc:site'), ['ANY /api/refunds/{pk}', 'ANY /api/v2/orders', 'ANY /health', 'ANY /posts']);
});

test('Express, Hono and Fastify: a router of another file takes the prefix of the use, route or register that mounts it, and of where it is mounted', () => {
  const m = buildSystemMap(ws, [ex({
    'portal/package.json': '{"name":"portal","dependencies":{"express":"4"}}',
    'portal/src/app.ts': [
      "import express from 'express';", "import refunds from './routes/refunds';", "import { ordersRouter } from './routes/orders.js';", "const { users } = require('./routes/users');",
      'const app = express();', "app.use('/api', require('./routes/index'));", "app.use('/shop', ordersRouter(svc));", "app.use('/users', requireAuth, users);", "app.use('/legacy', refunds);", 'app.listen(3000);',
    ].join('\n'),
    'portal/src/routes/index.ts': "import refunds from './refunds';\nconst router = Router();\nconst admin = Router();\nrouter.use('/refunds', refunds);\nrouter.use('/admin', admin);\nrouter.get('/ping', (req, res) => res.end());\nadmin.get('/stats', (req, res) => res.end());\nexport default router;\n",
    'portal/src/routes/refunds.ts': "import { Router } from 'express';\nconst router = Router();\nrouter.get('/:id', (req, res) => res.json({}));\nexport default router;\n",
    'portal/src/routes/orders.ts': "export function ordersRouter(svc: Svc): Router {\n  const r = Router();\n  r.post('/orders', (req, res) => res.status(201).end());\n  return r;\n}\n",
    'portal/src/routes/users.js': "const users = require('express').Router();\nusers.get('/:id', (req, res) => res.json({}));\nmodule.exports = { users };\n",
    'books/package.json': '{"name":"books","dependencies":{"hono":"4"}}',
    'books/src/index.ts': "import books from './books';\nconst app = new Hono();\napp.route('/books', books);\nexport default app;\n",
    'books/src/books.ts': "const app = new Hono();\napp.get('/', (c) => c.json([]));\nexport default app;\n",
    'pay/package.json': '{"name":"pay","dependencies":{"fastify":"4"}}',
    'pay/src/server.ts': "const app = Fastify();\napp.register(import('./routes/refunds'), { prefix: '/refunds' });\napp.get('/health', async () => 'ok');\napp.listen({ port: 3000 });\n",
    'pay/src/routes/refunds.ts': "export default async function (fastify: FastifyInstance) {\n  fastify.get('/:id', async () => ({}));\n}\n",
  })]);
  assert.deepEqual(endpoints(m, 'svc:portal'), ['GET /api/admin/stats', 'GET /api/ping', 'GET /api/refunds/:id', 'GET /legacy/:id', 'GET /users/:id', 'POST /shop/orders'],
    'a router mounted twice serves at both; one mounted in its file, where that file is');
  assert.deepEqual(endpoints(m, 'svc:books'), ['GET /books']);
  assert.deepEqual(endpoints(m, 'svc:pay'), ['GET /health', 'GET /refunds/:id']);
});

test('Go: a Gin group passed to a function of another package, a router Chi mounts or routes from another file, by its import path or its own package', () => {
  const m = buildSystemMap(ws, [ex({
    'shop/go.mod': 'module github.com/acme/shop\n\nrequire github.com/gin-gonic/gin v1.9.1\n',
    'shop/cmd/server/main.go': [
      'package main', '', 'import (', '\t"github.com/acme/shop/internal/refunds"', '\tadm "github.com/acme/shop/internal/admin"', ')', '',
      'func main() {', '\tr := gin.Default()', '\tv1 := r.Group("/api/v1")', '\trefunds.Register(v1)', '\tadm.Register(r.Group("/admin"))', '\tregisterHealth(r)', '\tr.Run(":8080")', '}',
    ].join('\n'),
    'shop/cmd/server/health.go': 'package main\n\nfunc registerHealth(r *gin.Engine) {\n\tr.GET("/health", health)\n}\n',
    'shop/internal/refunds/routes.go': 'package refunds\n\nfunc Register(rg *gin.RouterGroup) {\n\tg := rg.Group("/refunds")\n\tg.GET("/:id", get)\n}\n',
    'pay/go.mod': 'module github.com/acme/pay\n\nrequire github.com/go-chi/chi/v5 v5.0.12\n',
    'pay/main.go': [
      'package main', '', 'import "github.com/acme/pay/payments"', '',
      'func main() {', '\tr := chi.NewRouter()', '\tr.Mount("/payments", payments.Routes())', '\th := payments.NewHandler(db)', '\tr.Route("/v2", func(r chi.Router) {', '\t\tr.Mount("/payments", h.Public())', '\t})',
      '\tr.Route("/admin", adminRoutes)', '\thttp.ListenAndServe(":8080", r)', '}',
    ].join('\n'),
    'pay/admin.go': 'package main\n\nfunc adminRoutes(r chi.Router) {\n\tr.Get("/stats", stats)\n}\n',
    'pay/payments/routes.go': 'package payments\n\nfunc Routes() chi.Router {\n\tr := chi.NewRouter()\n\tr.Get("/{id}", get)\n\treturn r\n}\n',
    'pay/payments/handler.go': 'package payments\n\nfunc (h *Handler) Public() chi.Router {\n\tr := chi.NewRouter()\n\tr.Get("/public", h.public)\n\treturn r\n}\n',
  })]);
  assert.deepEqual(endpoints(m, 'svc:shop'), ['GET /api/v1/refunds/:id', 'GET /health']);
  assert.deepEqual(endpoints(m, 'svc:pay'), ['GET /admin/stats', 'GET /payments/{id}', 'GET /v2/payments/public'], 'a method of a handler, in the package of what made it');
});

test('Rust: a router Axum nests from another module, a configure or a handler an Actix scope takes, what Rocket mounts', () => {
  const m = buildSystemMap(ws, [ex({
    'api/Cargo.toml': '[package]\nname = "api"\n\n[dependencies]\naxum = "0.7"\n',
    'api/src/main.rs': 'use crate::routes::{refunds, orders::router as orders_router};\nmod routes;\n\nfn app() -> Router {\n    let admin = routes::admin::router();\n    Router::new()\n        .nest("/api/refunds", refunds::router())\n        .nest("/orders", orders_router())\n        .nest("/admin", admin)\n}\n',
    'api/src/routes/refunds.rs': 'pub fn router() -> Router<AppState> {\n    Router::new().route("/", get(list)).route("/:id", get(show))\n}\n',
    'api/src/routes/orders.rs': 'pub fn router() -> Router {\n    Router::new().route("/", post(create))\n}\n',
    'api/src/routes/admin/mod.rs': 'pub fn router() -> Router {\n    Router::new().route("/stats", get(stats))\n}\n',
    'shop/Cargo.toml': '[package]\nname = "shop"\n\n[dependencies]\nactix-web = "4"\n',
    'shop/src/main.rs': 'use crate::handlers::refunds;\n\nasync fn main() {\n  HttpServer::new(|| App::new().service(web::scope("/api").configure(refunds::config).service(refunds::get_refund)))\n}\n',
    'shop/src/handlers/refunds.rs': 'pub fn config(cfg: &mut web::ServiceConfig) {\n    cfg.service(web::scope("/refunds").route("", web::get().to(list)));\n}\n#[get("/refunds/{id}")]\npub async fn get_refund(path: web::Path<u32>) -> impl Responder {}\n',
    'blog/Cargo.toml': '[package]\nname = "blog"\n\n[dependencies]\nrocket = "0.5"\n',
    'blog/src/main.rs': 'mod posts;\n\n#[get("/health")]\nfn health() {}\n\n#[launch]\nfn rocket() -> _ {\n    rocket::build().mount("/", routes![health]).mount("/api", routes![posts::list])\n}\n',
    'blog/src/posts.rs': '#[get("/posts")]\npub fn list() {}\n',
  })]);
  assert.deepEqual(endpoints(m, 'svc:api'), ['GET /admin/stats', 'GET /api/refunds', 'GET /api/refunds/:id', 'POST /orders']);
  assert.deepEqual(endpoints(m, 'svc:shop'), ['GET /api/refunds', 'GET /api/refunds/{id}']);
  assert.deepEqual(endpoints(m, 'svc:blog'), ['GET /api/posts', 'GET /health']);
});

test('Laravel and Rails: a routes file another one includes or draws takes the prefix of where it is included', () => {
  const m = buildSystemMap(ws, [ex({
    'shop/composer.json': '{"require":{"laravel/framework":"^11.0"}}',
    'shop/routes/api.php': "<?php\nRoute::get('/health', [HealthController::class, 'show']);\nRoute::prefix('v1')->group(base_path('routes/api/v1.php'));\nRoute::prefix('shop')->group(function () {\n    require __DIR__ . '/shop.php';\n});\n",
    'shop/routes/api/v1.php': "<?php\nRoute::get('/refunds/{id}', [RefundController::class, 'show']);\n",
    'shop/routes/shop.php': "<?php\nRoute::post('/orders', [OrderController::class, 'store']);\n",
    'shop/routes/ops.php': "<?php\nRoute::get('/jobs', [JobController::class, 'index']);\n",
    'shop/app/Providers/RouteServiceProvider.php': "<?php\nRoute::middleware('api')->prefix('api')->group(base_path('routes/api.php'));\nRoute::middleware('web')->prefix('ops')->group(base_path('routes/ops.php'));\n",
    'store/Gemfile': "source 'https://rubygems.org'\ngem 'rails', '~> 7.1'\n",
    'store/config/routes.rb': "Rails.application.routes.draw do\n  get '/health', to: 'health#show'\n  namespace :admin do\n    draw(:admin)\n  end\nend\n",
    'store/config/routes/admin.rb': "get 'users', to: 'users#index'\n",
  })]);
  assert.deepEqual(endpoints(m, 'svc:shop'), ['GET /api/health', 'GET /api/v1/refunds/{id}', 'GET /ops/jobs', 'POST /api/shop/orders'], 'routes/api.php keeps its /api, never twice');
  assert.deepEqual(endpoints(m, 'svc:store'), ['GET /admin/users', 'GET /health']);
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
