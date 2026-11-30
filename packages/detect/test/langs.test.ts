/** What the code of every other language says of the system: its endpoints, tables, topics, calls and variables, and the services its web frameworks make. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { detectFile, type Finding } from '../src/index.ts';

const said = (path: string, src: string) => detectFile(path, src).map((f: Finding) => {
  if (f.kind === 'endpoint') return `${f.method} ${f.path}@${f.line}${f.symbol ? ` ${f.symbol}` : ''}`;
  if (f.kind === 'table') return `table ${f.schema ? `${f.schema}.` : ''}${f.name}${f.symbol ? ` ${f.symbol}` : ''}`;
  if (f.kind === 'topic') return `${f.op} ${f.name}`;
  if (f.kind === 'outbound') return `calls ${f.method} ${f.url}`;
  if (f.kind === 'env-var') return `env ${f.name}`;
  if (f.kind === 'service-root') return `service ${f.tech}${f.name ? ` ${f.name}` : ''}`;
  return f.kind;
}).filter((x) => x !== 'dependency');

test('Python: Flask with its blueprints, FastAPI with its routers, Django urls and models, SQLAlchemy, Kafka, requests', () => {
  assert.deepEqual(said('api/app/refunds.py', [
    'from flask import Blueprint', 'bp = Blueprint("refunds", __name__, url_prefix="/api/refunds")', '',
    '@bp.route("/<int:refund_id>", methods=["GET", "DELETE"])', 'def refund(refund_id):', '    return {}', '',
    '@bp.post("")', '@login_required', 'def create():', '    requests.post("https://pay.acme.io/v1/refunds", json={})', '    producer.send("refunds.created", b"x")', '    return {}',
    'TOKEN = os.environ["PAY_TOKEN"]', 'DEBUG = os.getenv("DEBUG")',
  ].join('\n')), ['GET /api/refunds/{refund_id}@4 refund', 'DELETE /api/refunds/{refund_id}@4 refund', 'POST /api/refunds@8 create', 'env PAY_TOKEN', 'env DEBUG', 'publishes refunds.created', 'calls POST https://pay.acme.io/v1/refunds']);
  assert.deepEqual(said('svc/main.py', 'router = APIRouter(prefix="/orders")\n\n@router.get("/{order_id}", response_model=Order)\nasync def get_order(order_id: int):\n    pass\n\n@app.post(\n    "/health",\n)\ndef health():\n    pass\n'),
    ['GET /orders/{order_id}@3 get_order', 'POST /health@7 health']);
  assert.deepEqual(said('shop/urls.py', 'urlpatterns = [\n    path("refunds/<int:pk>/", views.RefundView.as_view()),\n    path("api/", include("api.urls")),\n]\n'), ['ANY /refunds/{pk}@2 views.RefundView.as_view']);
  assert.deepEqual(said('shop/orders/models.py', 'from django.db import models\n\nclass Order(models.Model):\n    total = models.IntegerField()\n\nclass Line(models.Model):\n    class Meta:\n        db_table = "order_lines"\n'), ['table orders_order Order', 'table order_lines Line']);
  assert.deepEqual(said('svc/db.py', 'class Refund(Base):\n    __tablename__ = "refunds"\n\nclass Helper:\n    pass\n'), ['table refunds Refund']);
  assert.deepEqual(said('svc/tests/test_api.py', 'requests.get("https://x.io/a")\n'), [], 'a test\'s calls are not the service\'s');
});

test('Go: net/http patterns, Gin and Echo groups, Chi, GORM, kafka-go, http calls and os.Getenv', () => {
  assert.deepEqual(said('svc/main.go', [
    'package main', 'func main() {', '\tmux := http.NewServeMux()', '\tmux.HandleFunc("GET /refunds/{id}", getRefund)', '\tmux.HandleFunc("/health", health)',
    '\tr := gin.Default()', '\tapi := r.Group("/api")', '\tv1 := api.Group("/v1")', '\tv1.POST("/orders", handlers.CreateOrder)',
    '\tresp, _ := http.Get("https://pay.acme.io/status")', '\tw := kafka.Writer{Addr: kafka.TCP("k"), Topic: "orders.created"}',
    '\tdsn := os.Getenv("DATABASE_URL")', '}',
  ].join('\n')), ['GET /refunds/{id}@4 getRefund', 'ANY /health@5 health', 'POST /api/v1/orders@9 CreateOrder', 'env DATABASE_URL', 'publishes orders.created', 'calls GET https://pay.acme.io/status']);
  assert.deepEqual(said('svc/chi.go', 'r.Get("/users/{id}", getUser)\nr.Delete("/users/{id}", deleteUser)\n'), ['GET /users/{id}@1 getUser', 'DELETE /users/{id}@2 deleteUser']);
  assert.deepEqual(said('svc/model.go', 'func (Refund) TableName() string { return "refunds" }\nr := kafka.NewReader(kafka.ReaderConfig{Brokers: b, Topic: "refunds.done"})\n'), ['table refunds Refund', 'consumes refunds.done']);
  assert.deepEqual(said('svc/main_test.go', 'http.Get("https://x")\n'), []);
});

test('.NET: controllers with their routes and tokens, minimal APIs with groups, EF Core, Confluent.Kafka, HttpClient', () => {
  assert.deepEqual(said('Api/Controllers/RefundsController.cs', [
    'namespace Shop.Api;', '[ApiController]', '[Route("api/[controller]")]', 'public class RefundsController : ControllerBase', '{',
    '    [HttpGet("{id:int}")]', '    public async Task<ActionResult<Refund>> Get(int id) => Ok();', '    [HttpPost]', '    [Authorize]', '    public IActionResult Create(Refund r) => Ok();',
    '    [HttpDelete("/admin/refunds/{id}")]', '    public IActionResult Remove(int id) => Ok();', '}',
  ].join('\n')), ['GET /api/refunds/{id}@6 RefundsController.Get', 'POST /api/refunds@8 RefundsController.Create', 'DELETE /admin/refunds/{id}@11 RefundsController.Remove']);
  assert.deepEqual(said('Api/Program.cs', 'var orders = app.MapGroup("/orders");\norders.MapGet("/{id}", (int id) => id);\napp.MapPost("/health", () => "ok");\nvar key = Environment.GetEnvironmentVariable("PAY_KEY");\nawait http.GetAsync("https://pay.acme.io/v1/ping");\nawait producer.ProduceAsync("orders.created", msg);\nconsumer.Subscribe("refunds.done");\n'),
    ['GET /orders/{id}@2', 'POST /health@3', 'env PAY_KEY', 'publishes orders.created', 'consumes refunds.done', 'calls GET https://pay.acme.io/v1/ping']);
  assert.deepEqual(said('Api/Data/ShopContext.cs', 'public class ShopContext : DbContext {\n  public DbSet<Refund> Refunds { get; set; }\n}\n[Table("order_lines", Schema = "sales")]\npublic class OrderLine {}\n'), ['table Refunds Refund', 'table sales.order_lines OrderLine']);
  assert.deepEqual(said('Api/Api.csproj', '<Project Sdk="Microsoft.NET.Sdk.Web"></Project>'), ['service dotnet Api']);
});

test('Ruby: Rails routes with namespaces, nested resources and their actions, Sinatra, ActiveRecord, ENV, Faraday', () => {
  assert.deepEqual(said('config/routes.rb', [
    'Rails.application.routes.draw do', '  root "home#index"', '  namespace :api do', '    resources :refunds, :only => [:index, :show] do', '      resources :lines, except: [:index, :show, :update, :destroy]', '    end',
    '    get "health", to: "health#show"', '  end', '  resource :profile, :only => :show', 'end',
  ].join('\n')), ['GET /@2 home#index', 'GET /api/refunds@4 refunds#index', 'GET /api/refunds/:id@4 refunds#show', 'POST /api/refunds/:refund_id/lines@5 lines#create', 'GET /api/health@7 health#show', 'GET /profile@9 profile#show']);
  assert.deepEqual(said('app.rb', "get '/orders/:id' do\n  ENV['DB_URL']\n  Faraday.get('https://pay.acme.io/x')\nend\n"), ['GET /orders/:id@1', 'env DB_URL', 'calls GET https://pay.acme.io/x']);
  assert.deepEqual(said('app/models/order_line.rb', "class OrderLine < ApplicationRecord\nend\nclass Category < ApplicationRecord\n  self.table_name = 'cats'\nend\n"), ['table order_lines OrderLine', 'table cats Category']);
});

test('PHP: Laravel routes and resources (api.php under /api), Symfony attributes, Eloquent, Doctrine, env and Http', () => {
  assert.deepEqual(said('routes/api.php', "<?php\nRoute::get('/refunds/{id}', [RefundController::class, 'show']);\nRoute::apiResource('orders', OrderController::class);\n"), [
    'GET /api/refunds/{id}@2 RefundController@show', 'GET /api/orders@3 OrderController@index', 'POST /api/orders@3 OrderController@store', 'GET /api/orders/{order}@3 OrderController@show',
    'PUT /api/orders/{order}@3 OrderController@update', 'PATCH /api/orders/{order}@3 OrderController@update', 'DELETE /api/orders/{order}@3 OrderController@destroy',
  ]);
  assert.deepEqual(said('src/Controller/RefundController.php', "<?php\n#[Route('/api/refunds')]\nfinal class RefundController extends AbstractController\n{\n    #[Route('/{id}', methods: ['GET'])]\n    public function show(int $id): Response {}\n    public function helper() { getenv('PAY_KEY'); Http::post('https://pay.acme.io/r'); }\n}\n"),
    ['GET /api/refunds/{id}@5 RefundController::show', 'env PAY_KEY', 'calls POST https://pay.acme.io/r']);
  assert.deepEqual(said('app/Models/OrderLine.php', "<?php\nclass OrderLine extends Model\n{\n}\nclass Category extends Model\n{\n    protected $table = 'cats';\n}\n"), ['table order_lines OrderLine', 'table cats Category']);
});

test('Rust: Axum routes, Actix and Rocket attributes, Diesel, rdkafka, reqwest and env::var', () => {
  assert.deepEqual(said('src/main.rs', [
    'let app = Router::new()', '    .route("/refunds/:id", get(get_refund).delete(delete_refund))', '    .route("/health", get(health));',
    'let key = std::env::var("PAY_KEY");', 'reqwest::get("https://pay.acme.io/status").await;', 'producer.send(FutureRecord::to("orders.created"), t);',
  ].join('\n')), ['GET /refunds/:id@2 get_refund', 'DELETE /refunds/:id@2 delete_refund', 'GET /health@3 health', 'env PAY_KEY', 'publishes orders.created', 'calls GET https://pay.acme.io/status']);
  assert.deepEqual(said('src/api.rs', '#[get("/orders/{id}")]\nasync fn order(id: web::Path<u32>) -> impl Responder {}\n#[post("/users/<id>")]\nfn user(id: u32) {}\n'), ['GET /orders/{id}@1 order', 'POST /users/{id}@3 user']);
  assert.deepEqual(said('src/schema.rs', 'table! {\n    sales.refunds (id) {\n        id -> Int4,\n    }\n}\n'), ['table sales.refunds']);
});

test('a manifest whose libraries serve the web is a service of its language, named by its project', () => {
  assert.deepEqual(said('api/requirements.txt', 'fastapi==0.110.0\nuvicorn\n'), ['service python']);
  assert.deepEqual(said('api/requirements-dev.txt', 'flask==3.0\n'), [], 'only its tools: not a service');
  assert.deepEqual(said('api/pyproject.toml', '[project]\nname = "refunds-api"\ndependencies = ["django>=5"]\n'), ['service python refunds-api']);
  assert.deepEqual(said('svc/go.mod', 'module github.com/acme/orders\n\nrequire github.com/gin-gonic/gin v1.9.1\n'), ['service go orders']);
  assert.deepEqual(said('lib/go.mod', 'module github.com/acme/money\n\nrequire golang.org/x/text v0.14.0\n'), [], 'a library module serves nothing');
  assert.deepEqual(said('web/Gemfile', "gem 'rails', '~> 7.1'\n"), ['service ruby']);
  assert.deepEqual(said('shop/composer.json', '{"name":"acme/shop","require":{"laravel/framework":"^11"}}'), ['service php shop']);
  assert.deepEqual(said('cli/Cargo.toml', '[package]\nname = "orders"\n\n[dependencies]\naxum = "0.7"\n'), ['service rust orders']);
});

test('a route takes the prefix of what it is nested in: Chi Route, Laravel groups, a router Axum nests; FastAPI mounts are said for the core', () => {
  assert.deepEqual(said('svc/main.go', [
    'package main', 'func main() {', '\tr := chi.NewRouter()', '\tr.Get("/health", health)', '\tr.Route("/refunds", func(r chi.Router) {', '\t\tr.Get("/", listRefunds)',
    '\t\tr.Route("/{id}", func(r chi.Router) {', '\t\t\tr.Get("/", getRefund) // "}" in a comment', '\t\t\tr.Delete("/", deleteRefund)', '\t\t})', '\t\tr.Post("/", createRefund)', '\t})',
    '\tr.Get("/after", after)', '\tr.With(auth).Route("/admin", func(r chi.Router) { r.Get("/users", users) })', '}',
  ].join('\n')), ['GET /health@4 health', 'GET /refunds@6 listRefunds', 'GET /refunds/{id}@8 getRefund', 'DELETE /refunds/{id}@9 deleteRefund', 'POST /refunds@11 createRefund', 'GET /after@13 after', 'GET /admin/users@14 users']);
  assert.deepEqual(said('routes/api.php', [
    '<?php', "Route::get('/health', [HealthController::class, 'show']);", "Route::prefix('v1')->middleware(['auth:sanctum'])->group(function () {",
    "    // it's the API", "    Route::get('/refunds/{id}', [RefundController::class, 'show']);", "    Route::group(['prefix' => 'admin', 'middleware' => 'admin'], function () use ($x) {",
    "        Route::resource('users', UserController::class);", '    });', '});', "Route::group(['middleware' => ['auth', 'admin'], 'prefix' => 'ops'], function () { Route::get('/jobs', [JobController::class, 'index']); });", "Route::middleware('auth')->prefix('shop')->group(function () {", "    Route::post('/orders', [OrderController::class, 'store']);", '});',
  ].join('\n')).filter((e) => !/users\/(create|\{user\}\/edit)|PATCH|PUT/.test(e)), [
    'GET /api/health@2 HealthController@show', 'GET /api/v1/refunds/{id}@5 RefundController@show', 'GET /api/ops/jobs@10 JobController@index', 'POST /api/shop/orders@12 OrderController@store',
    'GET /api/v1/admin/users@7 UserController@index', 'POST /api/v1/admin/users@7 UserController@store', 'GET /api/v1/admin/users/{user}@7 UserController@show', 'DELETE /api/v1/admin/users/{user}@7 UserController@destroy',
  ]);
  assert.deepEqual(said('src/routes.rs', [
    'fn refund_routes() -> Router<AppState> {', '    Router::new()', '        .route("/", get(list_refunds))', '        .route("/:id", get(get_refund))', '}', '',
    'pub fn app() -> Router {', '    let admin = Router::new().route("/users", get(users));', '    Router::new()', '        .route("/health", get(health))',
    '        .nest("/api/refunds", refund_routes())', '        .nest("/admin", admin)', '        .nest("/v2", Router::new().route("/ping", get(ping)))', '        .nest("/v3", axum::Router::new().route("/pong", get(pong)))', '}',
    // a constructor named `new` is not the router a qualified `axum::Router::new()` builds
    'impl S {', '    fn new() -> Self { let r = Router::new().route("/inner", get(inner)); S { r } }', '}',
  ].join('\n')), ['GET /api/refunds@3 list_refunds', 'GET /api/refunds/:id@4 get_refund', 'GET /admin/users@8 users', 'GET /health@10 health', 'GET /v2/ping@13 ping', 'GET /v3/pong@14 pong', 'GET /inner@17 inner']);

  const mounts = (path: string, src: string) => detectFile(path, src).flatMap((f) => (f.kind === 'mount' ? [`${f.on} ⟵ ${f.module ?? '.'}#${f.router} at ${f.prefix}`] : f.kind === 'endpoint' ? [`${f.method} ${f.path}${f.router ? ` on ${f.router}` : ''}`] : []));
  assert.deepEqual(mounts('app/main.py', [
    'from fastapi import FastAPI, APIRouter', 'from app.routers import refunds', 'from .routers.orders import router as orders_router', 'import app.admin.users as users', '',
    'app = FastAPI()', 'api = APIRouter(prefix="/api")', '', '@api.get("/ping")', 'def ping():', '    pass', '',
    'api.include_router(refunds.router, dependencies=[Depends(auth)], prefix="/v1")', 'app.include_router(api)', 'app.include_router(router=orders_router, prefix="/shop")', 'app.include_router(\n    users.router,\n    tags=["admin"],\n    prefix="/admin",\n)',
  ].join('\n')), ['GET /api/ping on api', 'api ⟵ app/routers/refunds#router at /api/v1', 'app ⟵ .#api at /', 'app ⟵ app/routers/orders#router at /shop', 'app ⟵ app/admin/users#router at /admin']);
  assert.deepEqual(mounts('app/routers/refunds.py', 'from fastapi import APIRouter\nrouter = APIRouter(prefix="/refunds")\n\n@router.get("/{refund_id}")\ndef get_refund(refund_id: int):\n    pass\n'), ['GET /refunds/{refund_id} on router']);
});

test('a Go main that serves with net/http alone is a service; one that does not serve, or is no main, is not', () => {
  assert.deepEqual(said('api/cmd/server/main.go', 'package main\n\nfunc main() {\n\thttp.HandleFunc("/refunds", refunds)\n\tsrv := &http.Server{Addr: ":8080"}\n\tlog.Fatal(srv.ListenAndServe())\n}\n'), ['service go', 'ANY /refunds@4 refunds']);
  assert.deepEqual(said('api/main.go', 'package main\n\nfunc main() { http.ListenAndServeTLS(":443", "c", "k", nil) }\n'), ['service go']);
  assert.deepEqual(said('api/examples/hello/main.go', 'package main\n\nfunc main() { http.ListenAndServe(":8080", nil) }\n'), [], 'an example of a library is not its service');
  assert.deepEqual(said('api/cmd/tool/main.go', 'package main\n\nfunc main() { fmt.Println("hi") }\n'), []);
  assert.deepEqual(said('api/server/server.go', 'package server\n\nfunc Run() { http.ListenAndServe(":8080", nil) }\n'), [], 'a library package that serves is part of its main, not a service by itself');
});
