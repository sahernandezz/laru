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
  assert.deepEqual(said('shop/urls.py', 'urlpatterns = [\n    path("refunds/<int:pk>/", views.RefundView.as_view()),\n    path("api/", include("api.urls")),\n]\n'), ['ANY /refunds/{pk}@2 views.RefundView.as_view', 'mount']);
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

test('the feature flags the code reads, in every language: flag SDKs, Spring properties under feature. and FEATURE_*/FF_* variables', () => {
  const flags = (path: string, src: string) => detectFile(path, src).flatMap((f) => (f.kind === 'flag' ? [`${f.name}@${f.line}`] : []));
  assert.deepEqual(flags('api/src/main/java/acme/Checkout.java', [
    'import com.launchdarkly.sdk.server.LDClient;',
    '@ConditionalOnProperty(prefix = "feature", name = "new-checkout", havingValue = "true")',
    '@ConditionalOnProperty(name = "app.cache.enabled")',
    'public class Checkout {',
    '  @Value("${feature.express-refunds:false}") boolean express;',
    '  boolean on(LDContext c) { return ldClient.boolVariation("promo-banner", c, false); }',
    '  boolean u() { return unleash.isEnabled("partial-refunds"); }',
    '  boolean cc() { return client.getValue(Boolean.class, "beta-banner", false); }',
    '  String dark = System.getenv("FEATURE_DARK_MODE");',
    '}',
  ].join('\n')).sort(), ['FEATURE_DARK_MODE@9', 'beta-banner@8', 'feature.express-refunds@5', 'feature.new-checkout@2', 'partial-refunds@7', 'promo-banner@6']);
  assert.deepEqual(flags('api/src/test/java/acme/CheckoutTest.java', 'class CheckoutTest { @Test void x() { ldClient.boolVariation("promo-banner", c, false); } }'), [], 'a test\'s flags are not the code\'s');
  assert.deepEqual(flags('api/src/main/kotlin/acme/Refunds.kt', 'import dev.openfeature.sdk.OpenFeatureAPI\n@ConditionalOnProperty(prefix = "features", name = ["one-click"])\nclass Refunds { fun on() = client.getBooleanValue("kt-refunds", false) }\n'), ['kt-refunds@3', 'features.one-click@2']);
  assert.deepEqual(flags('web/src/checkout.ts', [
    "import { OpenFeature } from '@openfeature/server-sdk';",
    'const c = OpenFeature.getClient();',
    "if (await c.getBooleanValue('new-checkout', false)) ldClient.variation('promo-banner', ctx, false);",
    'const fast = process.env.FF_FAST_SHIPPING;',
  ].join('\n')).sort(), ['FF_FAST_SHIPPING@4', 'new-checkout@3', 'promo-banner@3']);
  assert.deepEqual(flags('web/src/Banner.tsx', "const on = useFeatureIsOn('gb-banner');\nconst x = list.isEnabled('not-a-flag');\nconst y = featureFlags.isEnabled('wrapped');\n"), ['wrapped@3', 'gb-banner@1'], 'a generic name counts on a flag-ish receiver, or in a file that names an SDK');
  assert.deepEqual(flags('svc/app/refunds.py', 'import ldclient\non = ldclient.get().variation("py-refunds", ctx, False)\nu = client.is_enabled("py-unleash")\nof = client.get_boolean_value(flag_key="py-of", default_value=False)\nFAST = os.getenv("FEATURE_PY_FAST")\n').sort(),
    ['FEATURE_PY_FAST@5', 'py-of@4', 'py-refunds@2', 'py-unleash@3']);
  assert.deepEqual(flags('svc/main.go', 'import "github.com/open-feature/go-sdk/openfeature"\nv, _ := client.BooleanValue(context.Background(), "go-refunds", false, openfeature.EvaluationContext{})\nb, _ := ld.BoolVariation("go-ld", ctx, false)\nf := os.Getenv("FF_GO")\n').sort(),
    ['FF_GO@4', 'go-ld@3', 'go-refunds@2']);
  assert.deepEqual(flags('Shop/RefundService.cs', 'using LaunchDarkly.Sdk.Server;\nvar a = client.BoolVariation("cs-ld", ctx, false);\nvar b = await _client.GetBooleanValueAsync("cs-of", false);\nvar c = await client.GetValueAsync("cs-cc", false);\nvar d = Environment.GetEnvironmentVariable("FEATURE_CS");\n').sort(),
    ['FEATURE_CS@5', 'cs-cc@4', 'cs-ld@2', 'cs-of@3']);
  assert.deepEqual(flags('app/services/refunds.rb', 'require "unleash"\nUNLEASH.is_enabled?("rb-unleash")\ngb.on?(:rb_growthbook)\nclient.fetch_boolean_value(flag_key: "rb-of", default_value: false)\nENV["FEATURE_RB"]\n').sort(),
    ['FEATURE_RB@5', 'rb-of@4', 'rb-unleash@2', 'rb_growthbook@3']);
  assert.deepEqual(flags('src/Refunds.php', "<?php\nuse Flagsmith\\Flagsmith;\n$a = $flags->isFeatureEnabled('php-flagsmith');\n$b = $growthbook->isOn(\"php-gb\");\n$c = getenv('FF_PHP');\n").sort(),
    ['FF_PHP@5', 'php-flagsmith@3', 'php-gb@4']);
  assert.deepEqual(flags('src/refunds.rs', 'use launchdarkly_server_sdk::Client;\nlet on = client.bool_variation(&context, "rs-ld", false);\nlet fast = std::env::var("FEATURE_RS");\n').sort(), ['FEATURE_RS@3', 'rs-ld@2']);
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

test('a router mounted from another file is said for the core in every language: by what names it there and where its file is', () => {
  const said = (path: string, src: string) => detectFile(path, src).flatMap((f) => (f.kind === 'mount' ? [`${f.on} ⟵ ${f.module ?? '.'}#${f.router} at ${f.prefix}${f.replaces ? ' (replaces)' : ''}`] : f.kind === 'endpoint' ? [`${f.method} ${f.path}${f.router ? ` on ${f.router}` : ''}${f.base ? ` base ${f.base}` : ''}`] : []));
  // Flask: register_blueprint, its url_prefix replacing the blueprint's own; Django: include
  assert.deepEqual(said('svc/app.py', 'from .refunds import bp as refunds_bp\nimport shop.orders as orders\napp = Flask(__name__)\napp.register_blueprint(refunds_bp, url_prefix="/v1/refunds")\napp.register_blueprint(blueprint=orders.bp)\n'),
    ['app ⟵ svc/refunds#bp at /v1/refunds (replaces)', 'app ⟵ shop/orders#bp at /']);
  assert.deepEqual(said('svc/refunds.py', 'bp = Blueprint("refunds", __name__, url_prefix="/refunds/")\n@bp.get("/<int:id>")\ndef get(id):\n    pass\n'), ['GET /refunds/{id} on bp base /refunds']);
  assert.deepEqual(said('shop/urls.py', 'urlpatterns = [\n    path("api/", include("shop.api.urls")),\n    path("", include(("blog.urls", "blog"), namespace="blog")),\n    path("x/", views.x),\n]\n'),
    ['* ⟵ shop/api/urls#* at /api', '* ⟵ blog/urls#* at /', 'ANY /x on *']);
  // Go: a router or a group passed to a function (Gin, Echo), Chi's Mount and a Route given a function, by the package that function is in
  assert.deepEqual(said('cmd/server/main.go', [
    'package main', '', 'import (', '\t"github.com/acme/shop/internal/refunds"', '\tchi "github.com/go-chi/chi/v5"', ')', '',
    'func main() {', '\tr := gin.Default()', '\tv1 := r.Group("/v1")', '\trefunds.Register(v1)', '\th := refunds.NewHandler(db)', '\th.Admin(r.Group("/admin"))', '\tregisterHealth(r, db)', '\tfmt.Println("up")', '}', '',
    'func ping(w http.ResponseWriter, r *http.Request) { w.WriteHeader(200) }', '',
    'func chiApp() http.Handler {', '\tr := chi.NewRouter()', '\tr.Mount("/refunds", refunds.Routes())', '\tsub := chi.NewRouter()', '\tsub.Get("/ping", ping)', '\tr.Mount("/sub", sub)',
    '\tapi := refunds.NewHandler(db).Routes()', '\tr.Mount("/api", api)', '\tr.Route("/admin", adminRoutes)', '\tr.Route("/v2", func(r chi.Router) {', '\t\trefunds.Register(r)', '\t})', '\treturn r', '}', '',
    'func registerHealth(r *gin.Engine, db *DB) {', '\tr.GET("/health", health)', '}',
  ].join('\n')), [
    'chiApp ⟵ github.com/acme/shop/internal/refunds#Routes at /refunds', 'chiApp ⟵ github.com/acme/shop/internal/refunds#Handler.Routes at /api', 'chiApp ⟵ cmd/server#adminRoutes at /admin',
    'main ⟵ github.com/acme/shop/internal/refunds#Register at /v1', 'main ⟵ github.com/acme/shop/internal/refunds#Handler.Admin at /admin', 'main ⟵ cmd/server#registerHealth at /',
    'chiApp ⟵ github.com/acme/shop/internal/refunds#Register at /v2', 'GET /sub/ping on chiApp', 'GET /health on registerHealth',
  ], 'a method is in the package of what made its receiver; a declaration is no call');
  assert.deepEqual(said('internal/refunds/routes.go', 'package refunds\n\nfunc Register(rg *gin.RouterGroup) {\n\tg := rg.Group("/refunds")\n\tg.GET("/:id", get)\n}\n'), ['GET /refunds/:id on Register']);
  assert.deepEqual(said('todos/users.go', 'package main\n\nfunc (rs *usersResource) Routes() chi.Router {\n\tr := chi.NewRouter()\n\tr.Get("/", rs.List)\n\treturn r\n}\n'), ['GET / on usersResource.Routes'], 'a method is its receiver\'s type\'s');
  // a nested blueprint says the part of its prefix its parent's own url_prefix gives, converters as {name}
  assert.deepEqual(detectFile('svc/admin.py', 'from .users import users\nadmin = Blueprint("admin", __name__, url_prefix="/adm/<int:org>")\nadmin.register_blueprint(users, url_prefix="/users")\n').flatMap((f) => (f.kind === 'mount' ? [`${f.prefix} base ${f.base}`] : [])), ['/adm/{org}/users base /adm/{org}']);
  // Rust: Axum's nest of a router another module builds (also through a let and a use alias); a fn of this file stays in-file
  assert.deepEqual(said('api/src/main.rs', [
    'use crate::routes::{refunds, orders::router as orders_router};', '', 'fn app() -> Router {', '    let admin = routes::admin::router();', '    Router::new()',
    '        .nest("/api/refunds", refunds::router())', '        .nest("/orders", orders_router())', '        .nest("/admin", admin)', '        .nest("/v2", crate::routes::v2::router(state))', '        .nest("/local", local())', '}',
    'fn local() -> Router { Router::new().route("/x", get(x)) }', 'fn router() -> Router { Router::new().route("/own", get(own)) }',
  ].join('\n')), ['app ⟵ api/src/routes/refunds#router at /api/refunds', 'app ⟵ api/src/routes/orders#router at /orders', 'app ⟵ api/src/routes/admin#router at /admin', 'app ⟵ api/src/routes/v2#router at /v2', 'GET /local/x on local', 'GET /own on router'],
  'a qualified `refunds::router()` is never this file\'s own `router`');
  // Actix: web::scope prefixes its chain; a configure fn or a handler of another module is said, one of this file is prefixed here
  assert.deepEqual(said('shop/src/main.rs', [
    'use crate::handlers::refunds;', '', 'async fn main() {', '  HttpServer::new(|| App::new()', '    .service(health)', '    .service(web::scope("/api")', '      .configure(refunds::config)', '      .service(refunds::get_refund)',
    '      .service(web::scope("/v1").route("/ping", web::get().to(ping)).service(web::resource("/r/{id}").route(web::get().to(r))).service(local))', '      .configure(local_cfg))', '  )', '}',
    '#[get("/health")]', 'async fn health() -> impl Responder {}', '#[get("/local")]', 'async fn local() -> impl Responder {}', 'fn local_cfg(cfg: &mut web::ServiceConfig) { cfg.route("/cfg", web::get().to(cfg_h)); }',
  ].join('\n')), ['main ⟵ shop/src/handlers/refunds#config at /api', 'main ⟵ shop/src/handlers/refunds#get_refund at /api', 'GET /health on main', 'GET /api/v1/local on main', 'GET /api/v1/ping on main', 'GET /api/v1/r/{id} on main', 'GET /api/cfg on local_cfg']);
  // Rocket: .mount("/x", routes![…])
  assert.deepEqual(said('blog/src/main.rs', 'mod posts;\n#[get("/health")]\nfn health() {}\n\n#[launch]\nfn rocket() -> _ {\n    rocket::build().mount("/", routes![health]).mount("/api", routes![posts::list, posts::show])\n}\n'),
    ['rocket ⟵ blog/src/posts#list at /api', 'rocket ⟵ blog/src/posts#show at /api', 'GET /health on rocket']);
  // Laravel: a routes file a group, a require or a provider mounts (never routes/api.php or web.php, which the framework mounts)
  assert.deepEqual(said('backend/routes/api.php', "<?php\nRoute::get('/health', [HealthController::class, 'show']);\nRoute::prefix('v1')->middleware('auth')->group(base_path('routes/api/v1.php'));\nRoute::group(['prefix' => 'admin'], __DIR__.'/admin.php');\nRoute::prefix('shop')->group(function () {\n    require __DIR__ . '/shop.php';\n});\nrequire_once __DIR__.'/../routes/misc.php';\n"),
    ['* ⟵ routes/api/v1#* at /api/v1', '* ⟵ backend/routes/admin#* at /api/admin', '* ⟵ backend/routes/shop#* at /api/shop', '* ⟵ backend/routes/misc#* at /api', 'GET /api/health on *']);
  assert.deepEqual(said('backend/routes/api/v1.php', "<?php\nRoute::get('/refunds/{id}', [RefundController::class, 'show']);\n"), ['GET /refunds/{id} on *'], 'a routes file in a folder is read too');
  assert.deepEqual(said('backend/app/Providers/RouteServiceProvider.php', "<?php\nRoute::middleware('api')->prefix('api')->group(base_path('routes/api.php'));\nRoute::middleware('web')->prefix('ops')->name('ops.')->group(base_path('routes/ops.php'));\nrequire __DIR__.'/helpers.php';\n"),
    ['* ⟵ routes/ops#* at /ops'], 'a provider\'s require is no routes file');
  // Rails: draw(:admin) mounts config/routes/admin.rb where it is drawn
  assert.deepEqual(said('config/routes.rb', "Rails.application.routes.draw do\n  get '/health', to: 'health#show'\n  namespace :admin do\n    draw(:admin)\n  end\n  draw :api\nend\n"),
    ['GET /health on *', '* ⟵ config/routes/admin#* at /admin', '* ⟵ config/routes/api#* at /']);
  assert.deepEqual(said('config/routes/admin.rb', "get 'users', to: 'users#index'\n"), ['GET /users on *']);
});

test('a Go main that serves with net/http alone is a service; one that does not serve, or is no main, is not', () => {
  assert.deepEqual(said('api/cmd/server/main.go', 'package main\n\nfunc main() {\n\thttp.HandleFunc("/refunds", refunds)\n\tsrv := &http.Server{Addr: ":8080"}\n\tlog.Fatal(srv.ListenAndServe())\n}\n'), ['service go', 'ANY /refunds@4 refunds']);
  assert.deepEqual(said('api/main.go', 'package main\n\nfunc main() { http.ListenAndServeTLS(":443", "c", "k", nil) }\n'), ['service go']);
  assert.deepEqual(said('api/examples/hello/main.go', 'package main\n\nfunc main() { http.ListenAndServe(":8080", nil) }\n'), [], 'an example of a library is not its service');
  assert.deepEqual(said('api/cmd/tool/main.go', 'package main\n\nfunc main() { fmt.Println("hi") }\n'), []);
  assert.deepEqual(said('api/server/server.go', 'package server\n\nfunc Run() { http.ListenAndServe(":8080", nil) }\n'), [], 'a library package that serves is part of its main, not a service by itself');
});
