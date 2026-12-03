import assert from 'node:assert/strict';
import { test } from 'node:test';
import { detectFile, isRelevant, type Finding } from '../src/index.ts';

const pick = (fs: Finding[], kind: Finding['kind']) => fs.filter((f) => f.kind === kind) as any[];

test('Quarkus resource, rest client, entity, config and messaging', () => {
  const resource = detectFile('api/src/main/java/acme/RefundResource.java', `
    @Path("/refunds")
    @Produces(MediaType.APPLICATION_JSON)
    public class RefundResource {
      @ConfigProperty(name = "stripe.webhook-secret") String secret;
      @Inject @Channel("refunds-out") Emitter<Refund> emitter;
      @POST
      public Response create(@Valid RefundRequest r) { if (r == null) throw new X(); return null; }
      // @GET @Path("/old") commented out
      @GET @Path("/{id}/events")
      public List<Event> events(@PathParam("id") String id) { return List.of(); }
    }`);
  assert.deepEqual(pick(resource, 'endpoint').map((e) => `${e.method} ${e.path} ${e.symbol}`), ['POST /refunds RefundResource.create', 'GET /refunds/{id}/events RefundResource.events']);
  assert.deepEqual(pick(resource, 'env-var').map((e) => e.name), ['STRIPE_WEBHOOK_SECRET']);
  assert.deepEqual(pick(resource, 'channel').map((c) => `${c.dir}:${c.name}`), ['out:refunds-out']);

  const client = detectFile('api/src/main/java/acme/StripeClient.java', `
    @RegisterRestClient(configKey = "stripe")
    @Path("/v1")
    public interface StripeClient {
      @POST @Path("/refunds") StripeRefund refund(Map<String, Object> body);
    }`);
  assert.equal(pick(client, 'endpoint').length, 0, 'a rest client calls, it does not expose');
  assert.deepEqual(pick(client, 'outbound').map((o) => `${o.method} ${o.path} ${o.configKey}`), ['POST /v1/refunds stripe']);

  const entity = detectFile('api/src/main/java/acme/RefundEvent.java', '@Entity\npublic class RefundEvent extends PanacheEntity { }');
  assert.equal(pick(entity, 'table')[0].name, 'refund_event');
});

test('Spring controller, Kafka through constants and local variables', () => {
  const ctrl = detectFile('svc/src/main/java/a/ProxyController.java', `
    @RestController
    @RequestMapping("/api")
    public class ProxyController {
      @RequestMapping(value = "/files/**", method = {
        RequestMethod.GET, RequestMethod.POST })
      public ResponseEntity<byte[]> proxy(HttpServletRequest r) { return forward(r); }
      @GetMapping
      public String root() { return ""; }
      @Value("\${jwt.secret}") String secret;
      @Value("\${JWT_TTL:3600}") long ttl;
    }`);
  assert.deepEqual(pick(ctrl, 'endpoint').map((e) => `${e.method} ${e.path}`), ['GET /api/files/**', 'POST /api/files/**', 'GET /api']);
  assert.deepEqual(pick(ctrl, 'env-var').map((e) => `${e.name}:${e.via}`), ['JWT_SECRET:config-mapping', 'JWT_TTL:placeholder']);

  const kafka = detectFile('svc/src/main/java/a/Scan.java', `
    public class Scan {
      public static final String FILE_UPLOADED = "file.uploaded";
      private final KafkaTemplate<String, Event> kafkaTemplate;
      @KafkaListener(topics = "file.in", groupId = "g")
      public void on(Event e) {
        String topic = e.ok() ? "file.clean" : "file.infected";
        kafkaTemplate.send(topic, e.id(), e);
        kafkaTemplate.send(Topics.FILE_UPLOADED, e.id(), e);
      }
    }`);
  assert.deepEqual(pick(kafka, 'topic').map((t) => `${t.op}:${t.name}`), ['consumes:file.in', 'publishes:file.clean', 'publishes:file.infected', 'publishes:const:FILE_UPLOADED']);
  assert.deepEqual(pick(kafka, 'constant').map((c) => c.value), ['file.uploaded']);
});

test('Express routes with a mounted router, env vars and calls through an env var', () => {
  const fs = detectFile('portal/src/server.ts', `
    import express from 'express';
    const app = express();
    const api = express.Router();
    const BILLING = process.env.BILLING_API_URL ?? 'http://localhost:8080';
    const { PORT, SESSION_SECRET = 'dev' } = process.env;
    api.get('/orders/:id', async (req, res) => {
      const r = await fetch(\`\${BILLING}/orders/\${req.params.id}/payment\`);
      res.json(await r.json());
    });
    api.post('/refunds', async (req, res) => {
      await fetch(\`\${process.env.BILLING_API_URL}/refunds\`, { method: 'POST', body: JSON.stringify(req.body) });
    });
    app.use('/api', api);
    app.listen(PORT);`);
  assert.deepEqual(pick(fs, 'endpoint').map((e) => `${e.method} ${e.path}`), ['GET /api/orders/:id', 'POST /api/refunds']);
  assert.deepEqual([...new Set(pick(fs, 'env-var').map((e) => e.name))].sort(), ['BILLING_API_URL', 'PORT', 'SESSION_SECRET']);
  assert.deepEqual(pick(fs, 'outbound').map((o) => `${o.method} ${o.path} ${o.envVar}`), ['GET /orders/${req.params.id}/payment BILLING_API_URL', 'POST /refunds BILLING_API_URL']);
});

test('a router of another file is said for the core: Express use, Hono route, Fastify register, by its import and how that file exports it', () => {
  const said = (path: string, src: string) => detectFile(path, src).flatMap((f) => (f.kind === 'mount' ? [`${f.on} ⟵ ${f.module}#${f.router} at ${f.prefix}`] : f.kind === 'endpoint' ? [`${f.method} ${f.path} on ${f.router}`] : []));
  assert.deepEqual(said('portal/src/app.ts', `
    import express from 'express';
    import refunds from './routes/refunds';
    import { ordersRouter as orders } from './routes/orders.js';
    import * as admin from '../lib/admin';
    const { users } = require('./routes/users');
    const app = express();
    const api = express.Router();
    app.use('/api', api);
    api.use('/refunds', requireAuth, refunds);
    api.use('/orders', orders(svc));
    app.use('/admin', admin.router);
    app.use('/users', users);
    app.use('/legacy', require('./routes/legacy'));
    app.use(require('./routes/root'));
    app.use('/static', express.static('public'));
    app.use('/f', makeFiles(deps));
    api.get('/ping', (req, res) => res.end());`), [
    'app ⟵ portal/src/routes/refunds#default at /api/refunds', 'app ⟵ portal/src/routes/orders#ordersRouter at /api/orders', 'app ⟵ portal/lib/admin#router at /admin',
    'app ⟵ portal/src/routes/users#users at /users', 'app ⟵ portal/src/routes/legacy#default at /legacy', 'app ⟵ portal/src/routes/root#default at /', 'GET /api/ping on app',
  ], 'a router mounted in its file is served as what it is mounted on; a package (express) or a name imported from nowhere is no router of the workspace');
  assert.deepEqual(said('portal/src/routes/refunds.ts', "import { Router } from 'express';\nconst router = Router();\nrouter.get('/:id', (req, res) => res.json({}));\nexport default router;\n"), ['GET /:id on default']);
  assert.deepEqual(said('portal/src/routes/orders.ts', "export function ordersRouter(svc: Svc): Router {\n  const r = Router();\n  r.post('/', (req, res) => res.status(201).end());\n  return r;\n}\n"), ['POST / on ordersRouter'], 'a factory names the router it makes');
  assert.deepEqual(said('portal/src/routes/legacy.js', "const router = require('express').Router();\nrouter.get('/x', h);\nmodule.exports = router;\n"), ['GET /x on default']);
  assert.deepEqual(said('portal/src/routes/users.js', "const users = require('express').Router();\nusers.get('/:id', h);\nmodule.exports = { users };\n"), ['GET /:id on users']);
  assert.deepEqual(said('api/src/server.ts', "const app = Fastify();\napp.register(import('./routes/refunds'), { prefix: '/refunds' });\napp.register(require('./routes/health'));\napp.register(cors, { origin: true });\n"),
    ['app ⟵ api/src/routes/refunds#default at /refunds', 'app ⟵ api/src/routes/health#default at /']);
  assert.deepEqual(said('api/src/routes/refunds.ts', "export default async function (fastify: FastifyInstance) {\n  fastify.get('/:id', async () => ({}));\n}\n"), ['GET /:id on default'], 'a plugin names the routes on its parameter');
  assert.deepEqual(said('api/src/routes/health.js', "async function routes (fastify, options) {\n  fastify.get('/health', h);\n}\nmodule.exports = routes\n"), ['GET /health on default'], 'one declared first and exported after too');
  assert.deepEqual(said('books/src/index.ts', "import books from './books';\nconst app = new Hono();\napp.route('/books', books);\n"), ['app ⟵ books/src/books#default at /books']);
});

test('Angular HttpClient through a class constant is a relative call', () => {
  const fs = detectFile('frontend/src/app/files/file.service.ts', `
    @Injectable({ providedIn: 'root' })
    export class FileService {
      private readonly API = '/api/files';
      private http = inject(HttpClient);
      list() { return this.http.get<FileInfo[]>(this.API, { params }); }
      remove(id: string) { return this.http.delete<void>(\`\${this.API}/\${id}\`); }
    }`);
  assert.deepEqual(pick(fs, 'outbound').map((o) => `${o.method} ${o.path} ${o.relative}`), ['GET /api/files true', 'DELETE /api/files/${id} true']);
});

test('Angular HttpRequest takes the verb first, and its URL is read as any other', () => {
  const fs = detectFile('frontend/src/app/files/file.service.ts', `
    export class FileService {
      private readonly API = '/api/files';
      upload(file: File) {
        const req = new HttpRequest('POST', \`\${this.API}/upload\`, file, { reportProgress: true });
        return this.http.request<FileInfo>(req);
      }
    }`);
  assert.deepEqual(pick(fs, 'outbound').map((o) => `${o.method} ${o.path} ${o.relative}`), ['POST /api/files/upload true']);
});

test('configuration, compose, nginx and SQL', () => {
  const yml = detectFile('svc/src/main/resources/application-docker.yml', 'spring:\n  datasource:\n    url: jdbc:postgresql://postgres:5432/app\njwt:\n  secret: ${JWT_SECRET:dev}\n');
  assert.deepEqual(pick(yml, 'config').map((c) => `${c.key}=${c.value}@${c.profile}`), ['spring.datasource.url=jdbc:postgresql://postgres:5432/app@docker', 'jwt.secret=${JWT_SECRET:dev}@docker']);
  assert.deepEqual(pick(yml, 'env-var').map((e) => `${e.name}:${e.hasDefault}`), ['JWT_SECRET:true']);

  const props = detectFile('api/src/main/resources/application.properties', 'quarkus.rest-client.stripe.url=${STRIPE_API_URL}\n%dev.quarkus.http.port=8081\n');
  assert.deepEqual(pick(props, 'config').map((c) => `${c.key}@${c.profile}`), ['quarkus.rest-client.stripe.url@undefined', 'quarkus.http.port@dev']);

  const compose = detectFile('docker-compose.yml', 'services:\n  db:\n    image: postgres:16\n    ports: ["5433:5432"]\n  api:\n    build: ./api\n    environment:\n      JWT_SECRET: ${JWT_SECRET}\n    depends_on: [db]\n');
  const cs = pick(compose, 'compose-service');
  assert.deepEqual(cs.map((c) => `${c.name}:${c.image ?? c.build}:${c.ports.map((p: any) => p.host).join()}`), ['db:postgres:16:5433', 'api:api:']);
  assert.deepEqual(cs[1].dependsOn, ['db']);
  // the address a port is published on: all of them, the loopback, an IPv6 one, the long form
  const bound = pick(detectFile('compose.yml', 'services:\n  db:\n    image: postgres\n    ports: ["127.0.0.1:5432:5432", "[::1]:6543:5432", "8080", {target: 80, published: 8081, host_ip: 127.0.0.1}]\n'), 'compose-service')[0];
  assert.deepEqual(bound.ports, [{ host: 5432, container: 5432, ip: '127.0.0.1' }, { host: 6543, container: 5432, ip: '::1' }, { host: undefined, container: 8080 }, { host: 8081, container: 80, ip: '127.0.0.1' }]);

  assert.deepEqual(pick(detectFile('frontend/nginx.conf', 'location /api/ {\n  proxy_pass http://api-gateway:8080;\n}'), 'proxy').map((p) => `${p.prefix}→${p.target}`), ['/api/→http://api-gateway:8080']);
  assert.deepEqual(pick(detectFile('db/V1__init.sql', 'CREATE TABLE IF NOT EXISTS billing.refunds (id uuid);\ncreate table "events"(x int);'), 'table').map((t) => `${t.schema}.${t.name}`), ['billing.refunds', 'undefined.events']);
});

test('relevance skips build output and dependencies', () => {
  assert.equal(isRelevant('node_modules/x/index.js'), false);
  assert.equal(isRelevant('api/target/classes/application.properties'), false);
  assert.equal(isRelevant('src/types.d.ts'), false);
  assert.equal(isRelevant('api/src/main/resources/application.yml'), true);
  assert.equal(isRelevant('README.md'), false);
});

test('a test file lists its cases by name and line', () => {
  const j = detectFile('api/src/test/java/acme/RefundTest.java', 'class T {\n @Test\n void refundsOnce() {}\n\n @ParameterizedTest @ValueSource(ints=1)\n @DisplayName("x")\n public void twice(int i) {}\n}');
  assert.deepEqual(j, [{ kind: 'tests', count: 2, level: 'unit', cases: [{ name: 'refundsOnce', line: 2 }, { name: 'twice', line: 5, title: 'x' }] }]);
  const n = detectFile('web/src/a.test.ts', "describe('x', () => {\n it('does a thing', () => {});\n test(\"other\", () => {});\n});");
  assert.deepEqual((n[0] as { cases: unknown }).cases, [{ name: 'does a thing', line: 2 }, { name: 'other', line: 3 }]);
  assert.equal((n[0] as { title?: string }).title, 'x', 'the file says what it tests by its first describe');
});

test('a case says what it checks in its own words, and its class what it tests', () => {
  const src = [
    'import org.junit.jupiter.api.Test;',
    '/**',
    ' * Pruebas del filtro que lee el JWT de cada petición. Usa un {@code MockFilterChain}.',
    ' * @author ana',
    ' */',
    'class JwtFilterTest {',
    '    @Test',
    '    @DisplayName("Token válido en header Authorization establece autenticación")',
    '    void validBearerToken_setsAuthentication() {}',
    '    @DisplayName("Sin token no establece \\"autenticación\\"")',
    '    @Test',
    '    void noToken() {}',
    '    @Test',
    '    void plain() {}',
    '}',
  ].join('\n');
  const [t] = detectFile('gw/src/test/java/acme/JwtFilterTest.java', src) as Array<{ cases: Array<{ name: string; title?: string }>; title?: string }>;
  assert.deepEqual(t.cases.map((c) => [c.name, c.title]), [['validBearerToken_setsAuthentication', 'Token válido en header Authorization establece autenticación'], ['noToken', 'Sin token no establece "autenticación"'], ['plain', undefined]]);
  assert.equal(t.title, 'Pruebas del filtro que lee el JWT de cada petición.', 'the first sentence of its Javadoc');
  const [d] = detectFile('gw/src/test/java/acme/AuthIT.java', '@DisplayName("El inicio de sesión")\n@SpringBootTest\nclass AuthIT {\n @Test void a() {}\n}') as Array<{ title?: string }>;
  assert.equal(d.title, 'El inicio de sesión', 'its own @DisplayName first');
});

test('a Maven version is the property it names, and with none the parent or BOM that fixes it', () => {
  const pom = (deps: string, extra = '') => `<project><parent><groupId>org.springframework.boot</groupId><artifactId>spring-boot-starter-parent</artifactId><version>3.4.1</version></parent>${extra}
    <artifactId>gw</artifactId><properties><java.version>21</java.version><jjwt.version>0.12.6</jjwt.version></properties><dependencies>${deps}</dependencies></project>`;
  const dep = (g: string, a: string, v?: string) => `<dependency><groupId>${g}</groupId><artifactId>${a}</artifactId>${v ? `<version>${v}</version>` : ''}</dependency>`;
  const deps = (src: string) => detectFile('gw/pom.xml', src).filter((f) => f.kind === 'dependency').map((f) => { const d = f as { name: string; version?: string; property?: string; managedBy?: string }; return [d.name, d.version, d.property, d.managedBy]; });
  assert.deepEqual(deps(pom(dep('org.springframework.boot', 'spring-boot-starter-web') + dep('io.jsonwebtoken', 'jjwt-api', '${jjwt.version}') + dep('x', 'y', '${nope}') + dep('x', 'z', '1.2'))), [
    ['org.springframework.boot:spring-boot-starter-web', undefined, undefined, 'spring-boot-starter-parent 3.4.1'],
    ['io.jsonwebtoken:jjwt-api', '0.12.6', 'jjwt.version', undefined],
    ['x:y', '${nope}', undefined, undefined],
    ['x:z', '1.2', undefined, undefined],
  ]);
  const quarkus = `<dependencyManagement><dependencies><dependency><groupId>\${quarkus.platform.group-id}</groupId><artifactId>\${quarkus.platform.artifact-id}</artifactId><version>\${quarkus.platform.version}</version><type>pom</type><scope>import</scope></dependency></dependencies></dependencyManagement>`;
  const q = `<project><artifactId>orders</artifactId><properties><quarkus.platform.artifact-id>quarkus-bom</quarkus.platform.artifact-id><quarkus.platform.version>3.15.1</quarkus.platform.version></properties>${quarkus}<dependencies>${dep('io.quarkus', 'quarkus-rest')}</dependencies></project>`;
  assert.deepEqual(deps(q), [['io.quarkus:quarkus-rest', undefined, undefined, 'quarkus-bom 3.15.1']], 'an imported BOM, its name and version from the properties');
});

test('a topic a service creates says its partitions, by literal or by constant', () => {
  const j = detectFile('svc/src/main/java/acme/TopicConfig.java', 'class C {\n  @Bean NewTopic a() { return TopicBuilder.name(UPLOADED).partitions(3).replicas(1).build(); }\n  @Bean NewTopic b() { return TopicBuilder.name("audit.log").partitions(1).build(); }\n}');
  assert.deepEqual(pick(j, 'topic').map((t) => [t.name, t.op, t.partitions]), [['const:UPLOADED', 'defines', 3], ['audit.log', 'defines', 1]]);
});

test('fronts: the stack of a web one and every kind of mobile app', () => {
  const root = (path: string, src: string) => pick(detectFile(path, src), 'service-root')[0];
  assert.deepEqual([root('web/package.json', '{"name":"web","dependencies":{"react-dom":"1"},"scripts":{"build":"vite build"}}').tech, root('web/package.json', '{"name":"web","dependencies":{"react-dom":"1"},"scripts":{"build":"x"}}').stack], ['web', 'react']);
  // Next.js serves pages too, but what it makes is the front a person opens: a web one, never a node server
  assert.deepEqual(root('shop/package.json', '{"name":"shop","dependencies":{"next":"16.1.1","react":"19","react-dom":"19"},"scripts":{"build":"next build","start":"next start"}}'), { kind: 'service-root', tech: 'web', name: 'shop', line: 1, stack: 'next' });
  assert.equal(root('api/package.json', '{"name":"api","dependencies":{"next":"16","express":"5"},"scripts":{"start":"node server.js"}}').tech, 'node', 'with a server of its own beside it, it is that server');
  assert.deepEqual(root('app/package.json', '{"name":"app","dependencies":{"expo":"1","react-native":"1"},"scripts":{"start":"expo start"}}'), { kind: 'service-root', tech: 'mobile', name: 'app', line: 1, stack: 'expo', platform: 'cross' });
  assert.equal(root('mobile/pubspec.yaml', 'name: pay\nflutter:\n  uses-material-design: true\n').stack, 'flutter');
  assert.deepEqual(['android/app/build.gradle.kts', 'pay/app/build.gradle', 'build.gradle'].map((f) => root(f, 'plugins { id("com.android.application") }').name), ['android', 'pay-android', 'app-android']);
  assert.deepEqual([root('ios/Pay.xcodeproj/project.pbxproj', '// !$*UTF8*$!').name, root('ios/Pay.xcodeproj/project.pbxproj', '').platform], ['Pay', 'ios']);
  assert.equal(root('ios/Pods/Pods.xcodeproj/project.pbxproj', ''), undefined);
  assert.equal(root('lib/build.gradle', 'plugins { id "java-library" }'), undefined);
});

test('an endpoint says what its handler takes, returns and answers: Spring and JAX-RS', () => {
  const spring = detectFile('svc/src/main/java/a/FileController.java', `
    @RestController
    @RequestMapping("/api/files")
    public class FileController {
      @PostMapping("/upload")
      public ResponseEntity<FileInfoResponse> upload(
          @RequestParam("file") MultipartFile file,
          @RequestParam(value = "folderId", required = false) UUID folderId,
          @RequestHeader("X-User-Id") UUID userId) {
        return ResponseEntity.status(HttpStatus.CREATED).body(service.upload(file, userId, folderId));
      }
      @GetMapping("/{fileId}/download")
      public ResponseEntity<InputStreamResource> download(@PathVariable UUID fileId, @RequestParam(value = "inline", defaultValue = "false") boolean inline, HttpServletRequest raw) {
        if (meta == null) return ResponseEntity.notFound().build();
        if (meta.getScanStatus() != ScanStatus.CLEAN) return ResponseEntity.status(HttpStatus.FORBIDDEN).build();
        return ResponseEntity.ok().body(new InputStreamResource(stream));
      }
      @PutMapping("/{fileId}/move")
      @ResponseStatus(HttpStatus.NO_CONTENT)
      public void move(@PathVariable("fileId") UUID id, @RequestBody @Valid MoveRequest body) { service.move(id, body); }
    }`);
  const shape = (e: any) => [`${e.method} ${e.path}`, (e.params ?? []).map((p: any) => `${p.in}:${p.name}:${p.type}${p.required ? '!' : ''}`).join(' '), e.returns, (e.statuses ?? []).join(',')];
  assert.deepEqual(pick(spring, 'endpoint').map(shape), [
    ['POST /api/files/upload', 'form:file:MultipartFile! query:folderId:UUID header:X-User-Id:UUID!', 'FileInfoResponse', '201'],
    ['GET /api/files/{fileId}/download', 'path:fileId:UUID! query:inline:boolean', 'InputStreamResource', '200,403,404'],
    ['PUT /api/files/{fileId}/move', 'path:fileId:UUID! body:body:MoveRequest!', 'void', '204'],
  ]);

  const jaxrs = detectFile('api/src/main/java/acme/RefundResource.java', `
    @Path("/refunds")
    public class RefundResource {
      @GET @Path("/{id}")
      public Uni<Refund> get(@PathParam("id") String id, @QueryParam("expand") String expand, @Context UriInfo info) {
        if (id.isBlank()) throw new BadRequestException();
        return repo.find(id).onItem().ifNull().failWith(new NotFoundException());
      }
      @POST
      public Response create(@Valid @NotNull RefundRequest r) { return Response.status(Response.Status.CREATED).entity(r).build(); }
    }`);
  assert.deepEqual(pick(jaxrs, 'endpoint').map(shape), [
    ['GET /refunds/{id}', 'path:id:String! query:expand:String', 'Refund', '200,400,404'],
    ['POST /refunds', 'body:r:RefundRequest!', undefined, '201'],
  ]);
});

test('an endpoint says what its handler takes, returns and answers: Express, Nest and an OpenAPI file', () => {
  const express = detectFile('portal/src/server.ts', `
    const app = express();
    app.get('/orders/:id', async (req, res) => {
      const { expand } = req.query;
      if (!req.get('authorization')) return res.status(401).end();
      res.json(await find(req.params.id, expand));
    });
    app.post('/orders', (req, res) => { const { item, qty } = req.body; res.status(201).json(create(item, qty)); });`);
  const shape = (e: any) => [`${e.method} ${e.path}`, (e.params ?? []).map((p: any) => `${p.in}:${p.name}${p.type ? `:${p.type}` : ''}`).join(' '), e.returns, (e.statuses ?? []).join(',')];
  assert.deepEqual(pick(express, 'endpoint').map(shape), [
    ['GET /orders/:id', 'path:id query:expand header:authorization', undefined, '200,401'],
    ['POST /orders', 'body:item body:qty', undefined, '201'],
  ]);

  const nest = detectFile('api/src/files/files.controller.ts', `
    @Controller('files')
    export class FilesController {
      @Get(':id')
      async one(@Param('id') id: string, @Query('expand') expand?: string): Promise<FileDto> {
        const f = await this.files.find(id);
        if (!f) throw new NotFoundException();
        return f;
      }
      @Post()
      @HttpCode(202)
      create(@Body() dto: CreateFileDto): void { this.files.create(dto); }
    }`);
  assert.deepEqual(pick(nest, 'endpoint').map(shape), [
    ['GET /files/:id', 'path:id:string query:expand:string', 'FileDto', '200,404'],
    ['POST /files', 'body:dto:CreateFileDto', 'void', '202'],
  ]);

  const openapi = detectFile('api/openapi.yaml', `
openapi: 3.0.0
paths:
  /files/{id}:
    parameters:
      - { name: id, in: path, required: true, schema: { type: string } }
    get:
      summary: One file of the caller
      responses:
        '200': { content: { application/json: { schema: { $ref: '#/components/schemas/FileInfo' } } } }
        '404': { description: not found }
    post:
      requestBody: { required: true, content: { application/json: { schema: { $ref: '#/components/schemas/Rename' } } } }
      responses: { '204': { description: renamed } }`);
  assert.deepEqual(pick(openapi, 'endpoint').map((e) => [...shape(e), e.summary]), [
    ['GET /files/{id}', 'path:id:string', 'FileInfo', '200,404', 'One file of the caller'],
    ['POST /files/{id}', 'path:id:string body:Rename:Rename', undefined, '204', undefined],
  ]);
});

test('a Dockerfile says the image it builds from: its last stage, past its flags and through the stages it names', () => {
  const base = (src: string) => (detectFile('api/Dockerfile', src).find((f) => f.kind === 'service-root') as { base?: string }).base;
  assert.equal(base('FROM gradle:8.11-jdk21 AS build\nRUN gradle build\nFROM eclipse-temurin:21-jre-alpine\nCOPY --from=build /app.jar .'), 'eclipse-temurin:21-jre-alpine');
  assert.equal(base('FROM --platform=$BUILDPLATFORM node:22-alpine AS base\nFROM base AS release\nCMD ["node", "server.js"]'), 'node:22-alpine');
  // what only a build argument says, or an empty image, is not known
  assert.equal(base('ARG IMAGE=nginx\nFROM ${IMAGE}'), undefined);
  assert.equal(base('FROM golang:1.23 AS b\nFROM scratch\nCOPY --from=b /app /app'), undefined);
});

test('a topic says what its code sends or takes: the message\'s type, its key, the consumer\'s group; a data class says its fields', () => {
  const topics = (path: string, src: string) => detectFile(path, src).filter((f) => f.kind === 'topic').map((f) => { const t = f as { name: string; op: string; payload?: string; key?: string; group?: string }; return [t.op, t.name, t.payload, t.key, t.group]; });
  const typed = 'class P {\n  private final KafkaTemplate<String, FileEvent> kafkaTemplate;\n  void s(FileEvent e) { kafkaTemplate.send(FILE_UPLOADED, e.getFileId().toString(), e); }\n}';
  assert.deepEqual(topics('svc/src/main/java/a/P.java', typed), [['publishes', 'const:FILE_UPLOADED', 'FileEvent', 'String', undefined]], 'the template says the type');
  const untyped = 'class Q {\n  KafkaTemplate<String, Object> t;\n  void s() {\n    ScanResultEvent r = build();\n    t.send("file.clean", "k", r);\n    t.send("file.infected", new ScanResultEvent(1));\n  }\n}';
  assert.deepEqual(topics('svc/src/main/java/a/Q.java', untyped), [['publishes', 'file.clean', 'ScanResultEvent', 'String', undefined], ['publishes', 'file.infected', 'ScanResultEvent', undefined, undefined]], 'an Object template: the type of what the send is given; no key when the send passes none');
  const listener = 'class C {\n  @KafkaListener(topics = "file.uploaded", groupId = "antivirus-group")\n  public void on(@Payload FileEvent event, @Header(KafkaHeaders.RECEIVED_KEY) String key) {}\n  @KafkaListener(topics = {"file.clean"}, groupId = "g2")\n  public void rec(ConsumerRecord<String, ScanResultEvent> record, Acknowledgment ack) {}\n}';
  assert.deepEqual(topics('svc/src/main/java/a/C.java', listener), [['consumes', 'file.uploaded', 'FileEvent', undefined, 'antivirus-group'], ['consumes', 'file.clean', 'ScanResultEvent', 'String', 'g2']]);
  const shapes = (src: string) => detectFile('svc/src/main/java/a/S.java', src).filter((f) => f.kind === 'shape').map((f) => { const x = f as { name: string; fields: Array<{ name: string; type: string }> }; return [x.name, x.fields.map((y) => `${y.name}:${y.type}`).join(' ')]; });
  assert.deepEqual(shapes('public record ScanResultEvent(UUID fileId, @NotNull String status, Map<String, List<String>> detail) {}'), [['ScanResultEvent', 'fileId:UUID status:String detail:Map<String, List<String>>']]);
  assert.deepEqual(shapes('@Data\n@Builder\npublic class FileEvent implements Serializable {\n    private UUID fileId;\n    private String storedName;\n    private long sizeBytes;\n    private static final long serialVersionUID = 1L;\n}'), [['FileEvent', 'fileId:UUID storedName:String sizeBytes:long']], 'every field, none static');
  assert.deepEqual(shapes('@Service\npublic class FileStorageService {\n  private final FileRepository repo;\n}'), [], 'a service is no data class');
  const quarkus = '@Path("/r")\npublic class R {\n  @Inject @Channel("refunds-out") Emitter<Refund> emitter;\n  @Incoming("payments-in")\n  public void onPayment(PaymentEvent p) {}\n  @Outgoing("audit-out")\n  public Multi<AuditEntry> audit() { return null; }\n}';
  assert.deepEqual(detectFile('svc/src/main/java/a/R.java', quarkus).filter((f) => f.kind === 'channel').map((f) => { const c = f as { name: string; dir: string; payload?: string }; return [c.dir, c.name, c.payload]; }), [['out', 'refunds-out', 'Refund'], ['in', 'payments-in', 'PaymentEvent'], ['out', 'audit-out', 'AuditEntry']], 'Quarkus channels: an emitter\'s type, an @Incoming\'s parameter, an @Outgoing\'s stream');
});
