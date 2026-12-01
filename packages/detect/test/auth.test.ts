/** What each endpoint's code asks of its caller, in every language Laru reads: nobody, a signed-in caller, or some roles. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { detectFile, type Finding } from '../src/index.ts';

const need = (f: { auth?: { need: string; roles?: string[]; via: string } }) =>
  f.auth ? `${f.auth.need}${f.auth.roles ? `[${f.auth.roles.join(',')}]` : ''} ${f.auth.via}` : '-';
const auth = (path: string, src: string) =>
  detectFile(path, src).flatMap((f: Finding) =>
    f.kind === 'endpoint'
      ? [`${f.method} ${f.path}${f.symbol ? ` ${f.symbol}` : ''}: ${need(f)}`]
      : f.kind === 'guard'
        ? [`guard ${f.symbol}: ${need(f)}`]
        : [],
  );

test("Java: JAX-RS and Spring annotations on the class rule its methods, a method's own rule it", () => {
  assert.deepEqual(
    auth(
      'api/src/main/java/acme/RefundResource.java',
      [
        '@Path("/refunds")',
        '@RolesAllowed({"support", "admin"})',
        'public class RefundResource {',
        '  @GET public List<Refund> list() { return null; }',
        '  @PermitAll',
        '  void helper() {}',
        '  @POST @PermitAll public Response create(Refund r) { return null; }',
        '  @DELETE @Path("{id}") @DenyAll public void remove(@PathParam("id") long id) {}',
        '}',
      ].join('\n'),
    ),
    [
      'GET /refunds RefundResource.list: roles[support,admin] @RolesAllowed',
      'POST /refunds RefundResource.create: none @PermitAll',
      'DELETE /refunds/{id} RefundResource.remove: roles[] @DenyAll',
    ],
    'an annotated helper never lends its annotation to the next method',
  );
  assert.deepEqual(
    auth(
      'api/src/main/java/acme/OrderController.java',
      [
        '@RestController',
        '@RequestMapping("/orders")',
        'public class OrderController {',
        "  @PreAuthorize(\"hasAnyRole('ADMIN', 'SUPPORT')\")",
        '  @GetMapping public List<Order> all() { return null; }',
        '  @PreAuthorize("isAuthenticated()") @PostMapping public Order create(@RequestBody Order o) { return o; }',
        '  @Secured("ROLE_ADMIN") @DeleteMapping("/{id}") public void del(@PathVariable long id) {}',
        '  @PreAuthorize("permitAll()") @GetMapping("/open") public String open() { return ""; }',
        '  @GetMapping("/plain") public String plain() { return ""; }',
        '}',
      ].join('\n'),
    ),
    [
      'GET /orders OrderController.all: roles[ADMIN,SUPPORT] @PreAuthorize',
      'POST /orders OrderController.create: required @PreAuthorize',
      'DELETE /orders/{id} OrderController.del: roles[ROLE_ADMIN] @Secured',
      'GET /orders/open OrderController.open: none @PreAuthorize',
      'GET /orders/plain OrderController.plain: -',
    ],
  );
  assert.deepEqual(
    auth(
      'api/src/main/java/acme/MeResource.java',
      '@Path("/me")\n@Authenticated\npublic class MeResource {\n  @GET public String me() { return ""; }\n}\n',
    ),
    ['GET /me MeResource.me: required @Authenticated'],
  );
});

test("Java: Spring Security's chain and what ignoring() leaves out are guards by path, in order; a matcher this file cannot read leaves no guard", () => {
  const guards = (body: string) => detectFile('api/src/main/java/acme/SecurityConfig.java', `@Configuration\npublic class SecurityConfig {\n${body}\n}\n`).flatMap((f: Finding) => (f.kind === 'guard' ? [`${f.method ?? '*'} ${f.path}: ${need(f)}`] : []));
  assert.deepEqual(
    guards([
      '  private static final String[] OPEN = { "/api/v1/auth/**", "/docs/*" };',
      '  @Bean WebSecurityCustomizer web() { return (web) -> web.ignoring().requestMatchers("/assets/**"); }',
      '  @Bean SecurityFilterChain chain(HttpSecurity http) throws Exception {',
      '    http.authorizeHttpRequests(auth -> auth',
      '      .requestMatchers(OPEN).permitAll()',
      '      .requestMatchers(PathRequest.toStaticResources().atCommonLocations()).permitAll()',
      '      .requestMatchers(HttpMethod.DELETE, "/api/v1/admin/**").hasRole(RoleName.ADMIN.getCode())',
      '      .requestMatchers("/api/v1/reports/**").hasAnyAuthority("AUDIT", "OPS")',
      '      .anyRequest().authenticated());',
      '    return http.build();',
      '  }',
    ].join('\n')),
    [
      '* /assets/**: none ignoring().requestMatchers("/assets/**")',
      '* /api/v1/auth/**: none requestMatchers("/api/v1/auth/**").permitAll()',
      '* /docs/*: none requestMatchers("/docs/*").permitAll()',
      'DELETE /api/v1/admin/**: roles[ADMIN] requestMatchers("/api/v1/admin/**").hasRole(…)',
      '* /api/v1/reports/**: roles[AUDIT,OPS] requestMatchers("/api/v1/reports/**").hasAnyAuthority(…)',
      '* /**: required anyRequest().authenticated()',
    ],
    'a constant array of this file, a role by the constant its expression names; static resources are no endpoint',
  );
  assert.deepEqual(
    guards('  protected void configure(HttpSecurity http) throws Exception {\n    http.authorizeRequests().antMatchers("/public/**").permitAll().anyRequest().denyAll().and().formLogin();\n  }'),
    ['* /public/**: none antMatchers("/public/**").permitAll()', '* /**: roles[] anyRequest().denyAll()'],
    'the chained style before lambdas',
  );
  assert.deepEqual(
    guards('  SecurityFilterChain c(HttpSecurity http) throws Exception { return http.authorizeHttpRequests(a -> a.requestMatchers(Paths.PUBLIC).permitAll().anyRequest().authenticated()).build(); }'),
    [],
    'paths named in another file: no guess at what is public',
  );
});

test("JavaScript: Express middlewares named in the route, on its router or before its mount, Fastify's hooks, Nest's guards and roles", () => {
  assert.deepEqual(
    auth(
      'src/server.ts',
      [
        'const app = express();',
        'const admin = express.Router();',
        'app.use(passport.initialize());',
        "app.get('/health', (req, res) => res.send('ok'));",
        "app.post('/refunds', requireAuth, upload.single('receipt'), (req, res) => {});",
        "app.delete('/refunds/:id', passport.authenticate('jwt', { session: false }), requireRole('admin'), remove);",
        "app.post('/login', validateLogin, login);",
        "app.use('/admin', requireAuth, admin);",
        "admin.get('/stats', stats);",
        'app.use(authorsRouter);',
        "app.get('/authors', authors);",
        'app.use(authenticate);',
        "app.get('/me', me);",
        "fastify.get('/orders', { preHandler: [fastify.authenticate] }, async (req, reply) => {});",
      ].join('\n'),
    ),
    [
      'GET /health: -',
      'POST /refunds: required requireAuth',
      'DELETE /refunds/:id: roles[admin] requireRole',
      'POST /login: -',
      'GET /admin/stats: required requireAuth',
      'GET /authors: -',
      'GET /me: required authenticate',
      'GET /orders: required fastify.authenticate',
    ],
  );
  const upload = detectFile(
    'src/up.ts',
    "const app = express();\napp.post('/receipts', upload.single('receipt'), save);\n",
  ).find((f) => f.kind === 'endpoint');
  assert.deepEqual(
    upload?.kind === 'endpoint' && upload.params,
    [{ in: 'form', name: 'receipt', type: 'file' }],
    'a file multer takes is a form parameter',
  );
  assert.deepEqual(
    auth(
      'src/refunds.controller.ts',
      [
        "import { Controller } from '@nestjs/common';",
        '@UseGuards(JwtAuthGuard, RolesGuard)',
        "@Controller('refunds')",
        'export class RefundsController {',
        '  @Get()',
        '  list() {}',
        '  @Roles(Role.Admin)',
        '  @Post()',
        '  create(@Body() dto: CreateRefundDto) {}',
        '  @Public()',
        "  @Get('open')",
        '  open() {}',
        '}',
      ].join('\n'),
    ),
    [
      'GET /refunds list: required JwtAuthGuard',
      'POST /refunds create: roles[Admin] @Roles',
      'GET /refunds/open open: none @Public',
    ],
  );
});

test('Python: Flask and Django decorators, FastAPI dependencies and scopes, Django views and DRF permissions by name', () => {
  assert.deepEqual(
    auth(
      'api/app/refunds.py',
      [
        'bp = Blueprint("refunds", __name__, url_prefix="/api/refunds")',
        '@bp.route("/<int:refund_id>")',
        'def refund(refund_id):',
        '    return {}',
        '@login_required',
        '@bp.post("")',
        'def create():',
        '    return {}',
        '@bp.delete("/<id>")',
        '@roles_required("admin")',
        'def remove(id):',
        '    return {}',
      ].join('\n'),
    ),
    [
      'GET /api/refunds/{refund_id} refund: -',
      'POST /api/refunds create: required login_required',
      'DELETE /api/refunds/{id} remove: roles[admin] roles_required',
    ],
  );
  assert.deepEqual(
    auth(
      'svc/main.py',
      [
        'router = APIRouter(prefix="/orders", dependencies=[Depends(get_current_user)])',
        '@router.get("/{order_id}")',
        'async def get_order(order_id: int):',
        '    pass',
        '@app.post("/refunds")',
        'def create(body: Refund, user: User = Depends(get_current_active_user)):',
        '    pass',
        '@app.delete("/refunds/{id}")',
        'def remove(id: int, user = Security(get_current_user, scopes=["refunds:write"])):',
        '    pass',
        '@app.get("/health")',
        'def health(db = Depends(get_db)):',
        '    pass',
        '@app.get("/me", dependencies=[Depends(verify_token)])',
        'def me():',
        '    pass',
      ].join('\n'),
    ),
    [
      'GET /orders/{order_id} get_order: required get_current_user',
      'POST /refunds create: required get_current_active_user',
      'DELETE /refunds/{id} remove: roles[refunds:write] Security',
      'GET /health health: -',
      'GET /me me: required verify_token',
    ],
  );
  assert.deepEqual(
    auth(
      'shop/views.py',
      [
        '@login_required',
        'def refund_list(request):',
        '    pass',
        '@permission_required("shop.add_refund")',
        'def refund_create(request):',
        '    pass',
        'class RefundView(LoginRequiredMixin, View):',
        '    pass',
        'class RefundViewSet(viewsets.ModelViewSet):',
        '    permission_classes = [IsAdminUser]',
        'class OpenView(APIView):',
        '    permission_classes = (AllowAny,)',
        '@api_view(["GET"])',
        '@permission_classes([IsAuthenticated])',
        'def stats(request):',
        '    pass',
        'def plain(request):',
        '    pass',
      ].join('\n'),
    ),
    [
      'guard refund_list: required login_required',
      'guard refund_create: roles[shop.add_refund] permission_required',
      'guard stats: required IsAuthenticated',
      'guard RefundView: required LoginRequiredMixin',
      'guard RefundViewSet: roles[admin] IsAdminUser',
      'guard OpenView: none AllowAny',
    ],
  );
});

test("Go: a middleware before the handler or wrapping it, a group's and its parent's, `.Use` for what follows, Chi's With, Echo's after the handler", () => {
  assert.deepEqual(
    auth(
      'svc/main.go',
      [
        'package main',
        'func main() {',
        '\tmux := http.NewServeMux()',
        '\tmux.HandleFunc("GET /refunds/{id}", getRefund)',
        '\tmux.Handle("POST /refunds", requireAuth(http.HandlerFunc(createRefund)))',
        '\tr := gin.Default()',
        '\tr.POST("/login", handlers.Login)',
        '\tapi := r.Group("/api")',
        '\tapi.Use(AuthRequired())',
        '\tv1 := api.Group("/v1")',
        '\tv1.POST("/orders", handlers.CreateOrder)',
        '\tadmin := r.Group("/admin", RoleRequired("admin"))',
        '\tadmin.DELETE("/orders/:id", handlers.Delete)',
        '\tr.GET("/health", func(c *gin.Context) {})',
        '\tcr.With(jwtauth.Authenticator).Get("/me", me)',
        '}',
      ].join('\n'),
    ),
    [
      'GET /refunds/{id} getRefund: -',
      'POST /refunds createRefund: required requireAuth',
      'POST /login Login: -',
      'POST /api/v1/orders CreateOrder: required AuthRequired',
      'DELETE /admin/orders/:id Delete: roles[admin] RoleRequired',
      'GET /health: -',
      'GET /me me: required jwtauth.Authenticator',
    ],
  );
  assert.deepEqual(
    auth(
      'svc/echo.go',
      'import "github.com/labstack/echo/v4"\ne.GET("/users/:id", getUser, middleware.JWT([]byte("k")))\ne.POST("/users", createUser)\n',
    ),
    ['GET /users/:id getUser: required middleware.JWT', 'POST /users createUser: -'],
  );
});

test('.NET: [Authorize] and [AllowAnonymous] on the controller or the action, RequireAuthorization on a minimal API or its group', () => {
  assert.deepEqual(
    auth(
      'Api/Controllers/RefundsController.cs',
      [
        '[ApiController]',
        '[Route("api/[controller]")]',
        '[Authorize]',
        'public class RefundsController : ControllerBase',
        '{',
        '    [HttpGet("{id:int}")]',
        '    [AllowAnonymous]',
        '    public ActionResult<Refund> Get(int id) => Ok();',
        '    [Authorize(Roles = "Admin,Support", AuthenticationSchemes = "Bearer")]',
        '    [HttpPost]',
        '    public IActionResult Create(Refund r) => Ok();',
        '    [HttpDelete("{id}")]',
        '    public IActionResult Remove(int id) => Ok();',
        '}',
      ].join('\n'),
    ),
    [
      'GET /api/refunds/{id} RefundsController.Get: none [AllowAnonymous]',
      'POST /api/refunds RefundsController.Create: roles[Admin,Support] [Authorize]',
      'DELETE /api/refunds/{id} RefundsController.Remove: required [Authorize]',
    ],
  );
  assert.deepEqual(
    auth(
      'Api/Program.cs',
      'var orders = app.MapGroup("/orders").RequireAuthorization();\norders.MapGet("/{id}", (int id) => id);\norders.MapPost("/open", () => 1).AllowAnonymous();\napp.MapPost("/health", () => "ok");\napp.MapDelete("/admin/{id}", (int id) => id).RequireAuthorization(p => p.RequireRole("admin"));\n',
    ),
    [
      'GET /orders/{id}: required RequireAuthorization()',
      'POST /orders/open: none AllowAnonymous()',
      'POST /health: -',
      'DELETE /admin/{id}: roles[admin] RequireAuthorization()',
    ],
  );
});

test("Ruby: a Rails controller's before_action and skip_before_action, for the actions routes.rb names; ApplicationController's for all", () => {
  assert.deepEqual(
    auth(
      'app/controllers/application_controller.rb',
      'class ApplicationController < ActionController::API\n  before_action :authenticate_user!\nend\n',
    ),
    ['guard *: required authenticate_user'],
  );
  assert.deepEqual(
    auth(
      'app/controllers/api/refunds_controller.rb',
      [
        'module Api',
        '  class RefundsController < ApplicationController',
        '    skip_before_action :authenticate_user!, :only => [:index]',
        '    before_action :require_admin, except: :show',
        '    before_action :set_refund, :only => :show',
        '    def index; end',
        '    def show; end',
        '    def create; end',
        '  end',
        'end',
      ].join('\n'),
    ),
    [
      'guard refunds#index: none skip_before_action authenticate_user',
      'guard refunds#index: required require_admin',
      'guard refunds#create: required require_admin',
    ],
  );
});

test("PHP: Laravel middlewares on a route or its group, withoutMiddleware; Symfony's #[IsGranted] on the class or the method", () => {
  assert.deepEqual(
    auth(
      'routes/api.php',
      [
        '<?php',
        "Route::get('/refunds/{id}', [RefundController::class, 'show']);",
        "Route::middleware('auth:sanctum')->group(function () {",
        "    Route::apiResource('orders', OrderController::class);",
        "    Route::delete('/admin/{id}', [AdminController::class, 'destroy'])->middleware(['role:admin,support']);",
        "    Route::get('/ping', [PingController::class, 'ping'])->withoutMiddleware('auth:sanctum');",
        '});',
        "Route::post('/login', [AuthController::class, 'login'])->middleware('guest');",
        "Route::group(['middleware' => ['auth']], function () {",
        "    Route::get('/me', [MeController::class, 'show']);",
        '});',
      ].join('\n'),
    ).filter((x) => !/orders\/\{order\}/.test(x)),
    [
      'GET /api/refunds/{id} RefundController@show: -',
      'DELETE /api/admin/{id} AdminController@destroy: roles[admin,support] role:admin,support',
      'GET /api/ping PingController@ping: none withoutMiddleware',
      'POST /api/login AuthController@login: none guest',
      'GET /api/me MeController@show: required auth',
      'GET /api/orders OrderController@index: required auth:sanctum',
      'POST /api/orders OrderController@store: required auth:sanctum',
    ],
  );
  assert.deepEqual(
    auth(
      'src/Controller/RefundController.php',
      [
        '<?php',
        "#[Route('/api/refunds')]",
        "#[IsGranted('IS_AUTHENTICATED_FULLY')]",
        'final class RefundController extends AbstractController',
        '{',
        "    #[Route('/{id}', methods: ['GET'])]",
        '    public function show(int $id): Response {}',
        "    #[IsGranted('ROLE_ADMIN')]",
        "    #[Route('/{id}', methods: ['DELETE'])]",
        '    public function remove(int $id): Response {}',
        "    #[Route('/open', methods: ['GET'])]",
        "    #[IsGranted('PUBLIC_ACCESS')]",
        '    public function open(): Response {}',
        '}',
      ].join('\n'),
    ),
    [
      'GET /api/refunds/{id} RefundController::show: required #[IsGranted]',
      'DELETE /api/refunds/{id} RefundController::remove: roles[ROLE_ADMIN] #[IsGranted]',
      'GET /api/refunds/open RefundController::open: none #[IsGranted]',
    ],
  );
});

test("Rust: an Axum layer after the routes, a handler's extractor, an Actix wrap", () => {
  assert.deepEqual(
    auth(
      'src/main.rs',
      [
        'let app = Router::new()',
        '    .route("/refunds/:id", get(get_refund).delete(delete_refund))',
        '    .route_layer(middleware::from_fn(require_auth))',
        '    .route("/health", get(health))',
        '    .route("/me", get(me));',
        'async fn me(claims: Claims) -> Json<User> {}',
        'async fn health() {}',
      ].join('\n'),
    ),
    [
      'GET /refunds/:id get_refund: required require_auth',
      'DELETE /refunds/:id delete_refund: required require_auth',
      'GET /health health: -',
      'GET /me me: required Claims',
    ],
  );
  assert.deepEqual(
    auth(
      'src/api.rs',
      '#[get("/orders/{id}")]\nasync fn order(id: web::Path<u32>, user: AuthUser) -> impl Responder {}\n#[post("/users/<id>")]\nfn user(id: u32) {}\n#[delete("/admin/{id}", wrap = "HttpAuthentication::bearer(validator)")]\nasync fn admin(id: web::Path<u32>) {}\n',
    ),
    [
      'GET /orders/{id} order: required AuthUser',
      'POST /users/{id} user: -',
      'DELETE /admin/{id} admin: required HttpAuthentication::bearer',
    ],
  );
});

test("OpenAPI: an operation's security, else the document's; `[]` lets anyone in, scopes are its roles", () => {
  assert.deepEqual(
    auth(
      'api/openapi.yaml',
      'openapi: 3.0.0\nsecurity:\n  - bearer: []\npaths:\n  /refunds:\n    get:\n      summary: List\n    post:\n      security:\n        - oauth: [refunds.write]\n  /health:\n    get:\n      security: []\n',
    ),
    ['GET /refunds: required security', 'POST /refunds: roles[refunds.write] security', 'GET /health: none security'],
  );
});

test('JavaScript: a router, a validator or a controller named after auth is no guard; a role check keeps its roles; a wildcard mount rules its routes', () => {
  assert.deepEqual(
    auth(
      'src/routes.ts',
      [
        'const app = express();',
        'const router = express.Router();',
        'app.use(authRoutes);',
        "app.get('/health', health);",
        "router.post('/login', validate(authValidation.login), authController.login);",
        "router.post('/session', passport.authenticate('local', { failureRedirect: '/login' }), login);",
        "router.post('/contact', celebrate({ body: { role: Joi.string().valid('admin') } }), contact);",
        "router.get('/users', protect, authorize('admin'), list);",
        "router.delete('/users/:id', protect, restrictTo('admin', 'lead'), remove);",
        "router.put('/users/:id', requireRole(Role.Admin), update);",
        "router.patch('/users/:id', requireRole(adminRole), update);",
        "app.use('/api/*', requireAuth);",
        "app.get('/api/orders', orders);",
        "app.get('/apiary', apiary);",
      ].join('\n'),
    ),
    [
      'GET /health: -',
      'POST /login: -',
      'POST /session: -',
      'POST /contact: -',
      'GET /users: roles[admin] authorize',
      'DELETE /users/:id: roles[admin,lead] restrictTo',
      'PUT /users/:id: roles[Admin] requireRole',
      'PATCH /users/:id: required requireRole',
      'GET /api/orders: required requireAuth',
      'GET /apiary: -',
    ],
    "passport's local strategy is the login itself; an object's `role` key is no role check",
  );
  assert.deepEqual(
    auth(
      'src/hono.ts',
      "const app = new Hono();\napp.use('/auth/*', jwt({ secret: key }));\napp.get('/auth/page', page);\napp.get('/open', open);\n",
    ),
    ['GET /auth/page: required jwt', 'GET /open: -'],
  );
});

test('Python: a dependency keeps the roles its call is given; the login form is no guard', () => {
  assert.deepEqual(
    auth(
      'svc/main.py',
      [
        '@app.post("/token")',
        'async def login(form_data = Depends(OAuth2PasswordRequestForm)):',
        '    pass',
        '@app.get("/admin")',
        'def admin(user = Depends(require_role("admin"))):',
        '    pass',
        '@app.get("/support")',
        'def support(user = Depends(RoleChecker(["support"]))):',
        '    pass',
        '@app.get("/me")',
        'def me(user: Annotated[User, Depends(oauth2_scheme)]):',
        '    pass',
      ].join('\n'),
    ),
    [
      'POST /token login: -',
      'GET /admin admin: roles[admin] require_role',
      'GET /support support: roles[support] RoleChecker',
      'GET /me me: required oauth2_scheme',
    ],
  );
});

test('Go: a `.Use` inside a Chi closure rules only the routes inside it; a controller named after auth is no guard', () => {
  assert.deepEqual(
    auth(
      'svc/main.go',
      [
        'package main',
        'func main() {',
        '\tr := chi.NewRouter()',
        '\tr.Group(func(r chi.Router) {',
        '\t\tr.Use(jwtauth.Authenticator)',
        '\t\tr.Get("/admin", admin)',
        '\t})',
        '\tr.Group(func(r chi.Router) {',
        '\t\tr.Get("/", home)',
        '\t\tr.Post("/login", login)',
        '\t})',
        '\tr.Route("/reports", func(r chi.Router) {',
        '\t\tr.Use(RequireAuth)',
        '\t\tr.Get("/daily", daily)',
        '\t})',
        '\tr.Get("/public", public)',
        '\tg := gin.Default()',
        '\tg.POST("/auth/login", authController.Login())',
        '}',
      ].join('\n'),
    ),
    [
      'GET /admin admin: required jwtauth.Authenticator',
      'GET / home: -',
      'POST /login login: -',
      'GET /reports/daily daily: required RequireAuth',
      'GET /public public: -',
      'POST /auth/login: -',
    ],
  );
});

test('Ruby: the CSRF filter is no auth, and `%i[…]` names the actions', () => {
  assert.deepEqual(
    auth(
      'app/controllers/application_controller.rb',
      'class ApplicationController < ActionController::Base\n  before_action :authenticate_user!\n  skip_before_action :verify_authenticity_token\n  protect_from_forgery with: :exception\nend\n',
    ),
    ['guard *: required authenticate_user'],
  );
  assert.deepEqual(
    auth(
      'app/controllers/refunds_controller.rb',
      [
        'class RefundsController < ApplicationController',
        '  before_action :require_admin, except: %i[index webhook]',
        '  skip_before_action :authenticate_user!, :only => %i[webhook]',
        '  skip_before_action :verify_authenticity_token, :only => [:webhook]',
        '  def index; end',
        '  def destroy; end',
        '  def webhook; end',
        'end',
      ].join('\n'),
    ),
    [
      'guard refunds#destroy: required require_admin',
      'guard refunds#webhook: none skip_before_action authenticate_user',
    ],
  );
});

test("PHP: a docblock that says `class` does not hide the class's #[IsGranted]", () => {
  assert.deepEqual(
    auth(
      'src/Controller/AdminController.php',
      [
        '<?php',
        '/**',
        ' * This class handles the admin pages.',
        ' */',
        "#[Route('/admin')]",
        "#[IsGranted('ROLE_ADMIN')]",
        'class AdminController extends AbstractController',
        '{',
        "    #[Route('/stats', methods: ['GET'])]",
        '    public function stats(): Response {}',
        '}',
      ].join('\n'),
    ),
    ['GET /admin/stats AdminController::stats: roles[ROLE_ADMIN] #[IsGranted]'],
  );
});

test('Rust: a body named after auth is not who calls; a layer or a wrap rules only the builder it is chained on', () => {
  assert.deepEqual(
    auth(
      'src/main.rs',
      [
        'let app = Router::new()',
        '    .route("/authorize", post(authorize))',
        '    .route("/authors", post(author))',
        '    .route("/protected", get(protected))',
        '    .nest("/api", Router::new().route("/me", get(me)).layer(middleware::from_fn(require_auth)));',
        'async fn authorize(Json(payload): Json<AuthPayload>) -> Result<Json<AuthBody>, AuthError> {}',
        'async fn author(Json(a): Json<AuthorRequest>) {}',
        'async fn protected(claims: Claims, user: Option<AuthUser>) {}',
        'async fn me() {}',
      ].join('\n'),
    ),
    [
      'POST /authorize authorize: -',
      'POST /authors author: -',
      'GET /protected protected: required Claims',
      'GET /api/me me: required require_auth',
    ],
  );
  assert.deepEqual(
    auth(
      'src/actix.rs',
      'HttpServer::new(|| {\n  App::new().wrap(Logger::default()).route("/", web::get().to(index)).service(web::scope("/api").wrap(HttpAuthentication::bearer(validator)).route("/me", web::get().to(me)))\n});\n',
    ),
    ['GET / index: -', 'GET /api/me me: required HttpAuthentication::bearer'],
  );
});
