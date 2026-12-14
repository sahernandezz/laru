/**
 * A new workspace, and the files that make an agent work in it: CLAUDE.md and AGENTS.md (the same guide), `.mcp.json`
 * declaring the Laru server, `.claude/settings.local.json` with the repos' checkouts as additional
 * directories, `.claude/settings.json` with the edit hooks, and the crew in `.claude/agents/`. Every file
 * is merged, never overwritten: what someone else wrote stays.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';
import { execFileSync } from 'node:child_process';
import { CONFIG_FILE, loadWorkspace, stateDir, WorkspaceError, type Workspace } from './workspace.ts';
import { E2E_GUIDE, E2E_RULES } from './knowledge/e2e.ts';
import { writeFlowGuide } from './knowledge/write.ts';
import { loadAgreement } from './agreement.ts';
import { PLAYBOOKS, playbookText } from './playbooks.ts';

const START = '<!-- laru:start -->';
const END = '<!-- laru:end -->';
/** The block between the markers, also under the product's name before Laru, so a workspace made then is updated, not given a second one. */
const BLOCK = /<!-- (?:laru|keelson):start -->[\s\S]*?<!-- (?:laru|keelson):end -->/; // legacy-name
const OLD = 'keelson'; // legacy-name

export function initWorkspace(dir: string, opts: { app: string; title?: string; docsLanguage?: string }): Workspace {
  const root = resolve(dir);
  if (!/^[a-z0-9][a-z0-9-]*$/.test(opts.app)) throw new WorkspaceError('must be kebab-case, e.g. `my-app`', 'app');
  mkdirSync(root, { recursive: true });
  const file = join(root, CONFIG_FILE);
  if (!existsSync(file)) {
    writeFileSync(file, [
      '# Laru workspace. The repos are referenced by URL and branch; where each is cloned on a',
      '# machine lives in ~/.laru/<app>/checkouts.yaml and is never versioned.',
      `app: ${opts.app}`,
      `title: ${JSON.stringify(opts.title ?? opts.app)}`,
      `docs-language: ${opts.docsLanguage ?? 'en'}`,
      'repos: {}',
      '',
    ].join('\n'));
  }
  mergeLines(join(root, '.gitignore'), ['.laru/', '.claude/settings.local.json']);
  if (!existsSync(join(root, '.git'))) { try { execFileSync('git', ['init', '--quiet'], { cwd: root }); } catch { /* git missing: the workspace still works */ } }
  const ws = loadWorkspace(root);
  writeAgentFiles(ws);
  return ws;
}

/** Where the reference of what Laru does beyond its guide is written, from the workspace's root: in its state folder, never in git. */
export const refPath = (ws: Pick<Workspace, 'root'>): string => relative(ws.root, join(stateDir(ws), 'reference.md')).split(sep).join('/');

/**
 * The rest of what Laru does, a line per feature, kept out of the guide so the guide stays short enough for every agent
 * to read whole (Codex reads 32 KiB of AGENTS.md; a long CLAUDE.md buries the loop): the guide names each feature and
 * sends the agent here when a task touches one. Both the tools and their commands, for any agent.
 */
export function agentReference(ws: Pick<Workspace, 'app' | 'title'>): string {
  const via = (tool: string, cmd: string) => `\`${tool}\` (\`laru ${cmd}\`)`;
  return [
    `# ${ws.title} — what Laru does beyond its guide`,
    '',
    'Laru writes this file again at the start of each session: never edit it. Read the line of what your task touches before starting it, and follow it.',
    '',
    `- What its own tests run of a project's code: ${via('context', 'context repo:<name>')}, from the coverage report its build left beside the code (JaCoCo, lcov, Cobertura) or the one Laru measured: \`laru tests coverage <repo>\` runs every test of the project with coverage, with its own tool in every language; \`laru tests diff-coverage <repo>\` says how much of the lines you changed since the reference they run, and which did not run. The known vulnerabilities of a service's libraries: \`laru deps audit\` (OSV's database, downloaded and matched on this machine: no name of a library leaves it; npm's versions from the lockfile, a dependency's dependencies too) and ${via('context', 'context svc:<name>')}.`,
    `- Mutation testing of what changed: \`laru tests mutation <repo>\` mutates the code you changed since the reference with the project's own tool in each ecosystem (Stryker for JavaScript and TypeScript, PIT for Maven and Gradle, Stryker.NET, mutmut, Infection, cargo-mutants, gremlins or go-mutesting, mutant) and runs its tests against each mutant. Each mutant that lives (its file, line and mutator) is a test still to write; ${via('context', 'context repo:<name>')} lists them from the last run, and the workspace's minimum score is \`policies.mutacion\` (none without it). A build that lacks its tool is said with what to add: Laru installs nothing in the project.`,
    '- Maven and Gradle have no lockfile: `laru deps audit --resolve` has each service\'s own tool resolve its whole tree first (Maven\'s dependency:tree from its reactor root, Gradle\'s runtime classpath (Android\'s release one), kept in Laru\'s state, never in the project), so what its libraries bring is checked too; that tree counts until its build changes, then resolve it again.',
    `- A test plan is set against what proves it: each row of its «Alcance» against the tests of its target's code (in Java, Kotlin, JavaScript, Python, Go, .NET, Ruby, PHP or Rust: unit, integration, and contract when a test says contract or Pact), the flows that prove it (e2e) and its coverage against its «Mínimo» when that says a percentage (\`80 %\`). A level asked for that nothing proves, or a coverage under it, is a check warning: write the missing tests or flows, or change the plan when it asked for too much. ${via('context', 'context tp:<id>')} says it row by row; a module's own coverage is in its context.`,
    `- Contract tests against a running env: ${via('contract_test', 'test contracts [env] [--contract ctr:x]')} sends each operation of the contracts to its service there, its path and JSON body from the operation's \`example\` (\`/returns/r-1\`, \`/returns {"orderId": "o-1"}\`), and checks the status (its response's success or one of its errors), the content type and the response's fields with their types. Give each operation an example that works on a test env, and the contract a \`scenario\` when that data comes from one; an operation without the data it needs is skipped and says why. A failing one is a finding \`contract-broken\`: fix the code or the contract, whichever is wrong. What was sent is the contract level of the test plans.`,
    `- A test plan's «Carga» (load) holds its load tests: one row per target, an operation (\`POST /refunds\` with its service) or a flow (its last recorded journey replayed), with its virtual users (\`20 VU\`) or rps, its duration and its budgets (p95 in ms, max error rate in %). \`laru test load <env> [--plan tp:x]\` runs each row with k6 against an env that is up, only its own services (never a mock), and keeps the result; an operation with a body or a path parameter makes its newest recorded call again, so play a flow that makes it first, and a journey with a session or a masked value does not run; a result over a budget is a check warning and ${via('context', 'context tp:<id>')} says each row's last p95, error rate and rps against its budgets. Make the code faster, or change the budget with the person, never the load.`,
    `- The application's traceability matrix: each acceptance criterion (a Spec's, a module's) and use case, the flow that proves it, the code tests that name it (a case whose name or title starts with its words, in any language) and its last result: proven, failing, not run, no flow, or a flow with no spec. ${via('context', 'context app:<id>')} gives how many of each and what is not proven; \`laru docs trace [--json]\` the whole matrix. An active Spec's criterion its flow fails or has not passed since is a check warning (\`criterion-unproven\`): play the flow, or fix what fails.`,
    `- A change to a contract can break its callers: ${via('context', 'context ctr:<id>')} lists what changed in it since its last version (its file at the workspace's last tag, and its services' OpenAPI files since their project's last tag), breaking or not, and \`laru docs contract-changes\` lists every contract's (exit 1 on a breaking one). A removed operation, a changed method or path, a removed response field or status, a changed type or a new required field or parameter is breaking: say so to the person before making it, and prefer adding something optional; the release notes count it and ask for a major (a minor before 1.0).`,
    '- What a project\'s next version brings: `laru docs release-notes [repo]`, since its last tag: the Specs done, the ADRs accepted and its commits by kind (Conventional Commits), with the next semver they ask for, as Markdown for its CHANGELOG or its release; the versioning piece shows it. Write commits as Conventional Commits (`feat:`, `fix:`, `feat!:` for a breaking change) so they say it.',
    `- The feature flags the code reads, in any language (LaunchDarkly, Unleash, OpenFeature, ConfigCat, Flagsmith, GrowthBook, Spring's \`@ConditionalOnProperty\` under \`feature.\`, \`FEATURE_*\`/\`FF_*\` variables), are facts of its service (${via('context', 'context svc:<name>')}, \`flag:<key>\`). Document each in the versioning piece's «Feature flags» (flag, purpose, owner, remove-by date): a flag in the code and not there, one there and gone from the code, or one past its date is a check warning; ${via('context', 'context ver:<id>')} lists them. Remove a flag's code and its row together when its date comes.`,
    `- What each endpoint asks of its caller is read from its code in every language (Spring and Jakarta annotations, Express middlewares and Nest guards, Flask, Django and FastAPI, Go middlewares, ASP.NET's [Authorize], Rails' before_action, Laravel and Symfony, Axum and Actix layers, OpenAPI security): ${via('context', 'context ep:<service>:<METHOD> <path>')} says it. Write it in the contract operation's «Auth» (\`none\`, \`required\` or \`roles: admin, support\`); one that says otherwise than its code is a check warning \`auth-mismatch\`: fix the code or the contract, whichever is wrong.`,
    `- The Architecture's «Modelo de amenazas» is its STRIDE threat model, a row per threat (element, category, threat, mitigation, status). ${via('context', 'context arch:<id>')} lists the threats the map suggests (endpoints with no auth in their code, calls to external systems, stores holding secrets, endpoints that take files): write each with its mitigation, or accepted when the risk is taken on purpose; a row without one is a check warning \`threat-unmitigated\`.`,
    '- A Spec and the work around it: its ticket goes in its meta `ticket` (a URL, `PROJ-123`, or `#123` for an issue of its project\'s GitHub or GitLab repo). `laru pr body <sp:x> [--repo r]` writes the description of the pull request that builds it (goal, changes, criteria with their flows and last results, the impact of the current changes, their diff coverage, the evidence and a line `Spec: sp:x` back to it): use it for that pull request. `laru pr open <sp:x> --yes` (gh, or glab mr create on GitLab) and `laru spec close <sp:x> --yes` (a GitHub or GitLab issue closed, a Jira one moved to Done or `--status` with the person\'s jira CLI) act with the person\'s own CLI: run them only when the person asks for it; the ticket closes only once the Spec is done. `laru pr open` keeps the PR\'s URL in the Spec\'s meta `pr`, and `laru pr status <sp:x>` reads its state, review and merge. A Linear ticket, or a Jira one without their jira CLI set up, is only linked: say so rather than trying. `laru dora [--days 90]` gives the DORA metrics (deployment frequency, lead time for changes, change failure rate, time to restore) from tags, pipelines, fixes and postmortems.',
    '- Which Spec a piece of work is about: `laru spec for [<ticket key, ticket or PR URL, or branch>]` (by default, the branch the project\'s checkout is on; a PR no Spec records, by the `Spec: sp:x` line of its description, read with gh or glab); `laru pr body` and `laru pr open` take that Spec when none is named. Name a branch after its ticket\'s key (`feature/PROJ-123-…`), its issue\'s number (`12-…`, an issue of that branch\'s own project) or the Spec\'s slug, so it finds it.',
    `- A secret written in the code (a provider's key, a private key, credentials in a URL, a password in a configuration file), in any language, is a finding \`secret-in-code\` (${via('findings', 'findings')}): its rule and place, never its value. Move it to the vault or the environment and say so in the secrets piece; accept it (with its reason) only when it is fake.`,
    `- A flow's story is measured as it plays: after each step that loads or changes the page, axe-core (WCAG 2.x A and AA) and the page's Web Vitals (LCP, CLS, INP) go on that step of the run's evidence, and the run's «Pasos» show them. What passes the workspace's budget (\`policies\` in \`laru.yaml\`: \`a11y\`, the highest impact allowed, moderate by default; \`lcp\` 2500 ms, \`cls\` 0.1, \`inp\` 200 ms) is a finding \`a11y-violation\` or \`web-vital-over-budget\` of its flow (${via('findings', 'findings')}); ${via('context', 'context flow:<id>')} says each step's. Fix it in the app's code (an alt, a label, a contrast, an image's size), not in the flow; accept it with its reason only when it is not the app's to fix.`,
    `- What the image Laru builds for a service brings (its base image's system and what is installed in it): \`laru images audit [env] [--service svc:<name>]\` scans it with Trivy in a container of Laru's (its public database comes in, nothing of the image goes out), and ${via('context', 'context svc:<name>')} says each env's counts by severity and its critical vulnerabilities. A critical one with a fix is fixed by raising the base image or the package, then \`laru up\` and a new scan.`,
    '- A service\'s or a project\'s SBOM: `laru sbom <svc:x|repo:x> [--out file]`, CycloneDX 1.5 JSON with its libraries in every language at the version their lockfile resolved (each with its purl) and the image it builds from; a service\'s «Librerías» tab and a project\'s «Código» tab download it too.',
    '- SAST as a convention: a convention\'s check can be `semgrep: <rule or ruleset>` (`p/owasp-top-ten`, a rule id, a rules file of the repo) beside `forbid:`/`require:`; Laru runs Semgrep over the files it rules, with metrics off, and each result is a violation. Without Semgrep on the machine `check` says the rule could not be checked (`convention-unchecked`): it is not a pass, so never report it as one.',
    `- Passive DAST: what the browser received from the application's own services in the last runs is read from their traces (nothing is sent to the app): missing Content-Security-Policy, Strict-Transport-Security on https, X-Content-Type-Options, X-Frame-Options or frame-ancestors and Referrer-Policy, cookies without Secure, HttpOnly or SameSite, CORS \`*\` with credentials, the server's version in Server or X-Powered-By, a token or password in a URL, a stack trace in a 5xx body. Each is a finding \`dast-<rule>\` of its service (${via('findings', 'findings')}, and ${via('context', 'context svc:<name>')}); fix it in the service's code or configuration, then play a flow through it again.`,
    `- The infrastructure piece lives beside what the repos say: ${via('context', 'context infra:<id>')} lists the cloud resources their Terraform declares (the derived diagram \`deployment\` draws them) and how their pipelines deliver (GitHub Actions, GitLab CI, Jenkins, Azure, Bitbucket); an environment a pipeline deploys to that the piece does not name is a check warning. Write its «Entrega (CI/CD)» from them.`,
    `- Kubernetes and Helm count as deployment too: the derived diagram \`deployment\` and ${via('context', 'context infra:<id>')} also draw the Deployments, StatefulSets, Services, Ingresses and ConfigMaps of the repos' manifests and charts (a chart filled from its values.yaml, best effort), a namespace per frame. The Terraform is part of the map: a store says the managed one it is (RDS, ElastiCache, S3…) and a topic its queue (SQS, SNS, Kinesis, EventBridge, Pub/Sub, Service Bus, Event Hubs, a Kafka topic); a store, bucket, broker or queue no node is becomes one, marked \`source: terraform\` and anchored at its block (file:line), and its context says when no code of the map uses it yet (no piece is owed for it: the infrastructure piece lists every resource); a service says where it runs (\`deploy\`: lambda, ecs, cloudrun, appservice or k8s, from the Terraform or the manifests, with the memory, CPU and replicas they declare), as ${via('context', 'context <id>')} of each says. The Terraform's monthly cost per resource is the person's to ask for, with their own infracost (\`laru infra cost\`, or the button of the infrastructure piece): it sends infracost's pricing API each resource's type, size and region, so never run it yourself unless they ask.`,
    '- An env runs a cloud\'s managed services itself when its file says `emulators: [aws]` (LocalStack: S3, SQS, SNS, DynamoDB, Kinesis, Secrets Manager), `gcp` (the Pub/Sub and Firestore emulators) or `azure` (Azurite), and a joint env runs one of each cloud that it or its projects ask for, shared by them: the services that use that SDK get its endpoint, a region and credentials no real account has (S3 there is path-style, so a client needs `forcePathStyle`; `laru up` warns about an SDK that does not read `AWS_ENDPOINT_URL`: JS v2, Java v1, Go v1, rusoto); `laru env init` offers it when the code or the Terraform uses one. `laru env init <name> --from-k8s <repo>:<folder>` makes an env of a project\'s Kubernetes manifests or Helm chart: its workloads run as a compose (images, ports, ConfigMaps), and each Secret\'s value comes from the vault (`laru vars set <NAME> --secret`).',
    '- The workspace\'s quality gates are its laru.yaml `policies` (documento, hoja, cobertura, mutacion, vulnerabilidades and imagenes: the highest severity allowed, secretos, inestables, visual, a11y, lcp, cls, inp; and, each true, incompatibles: no breaking contract change since the last tag, carga, slo, contratos, dast): `laru gate` says which pass, from what was last measured on this machine (the audits, the runs, the mutation, contract and load tests), the check\'s errors first, and exits 1 when one fails; before delivering, fix what fails a gate, or accept its finding with its reason when it is not real. `laru ci` is the CI job (sync, map and, with `--env`, the flows the change affects, then the check and the gates, with a JUnit report and a Markdown summary; a gate with nothing to measure, such as cobertura with no coverage report, is skipped with why, not passed); `laru ci init --github|--gitlab|--jenkins|--azure|--bitbucket` writes the workspace\'s own pipeline, never a project\'s: this version of Laru, `laru ci --no-gates`, then what its documentation asks (contract and load tests on the env, mutation testing of what laru.lock has not verified (`laru tests mutation <repo> --since-verified`) and the images\' audit when a policy asks, the breaking changes of its contracts) and `laru gate --junit <file> --summary <file>` last, whose verdict the job\'s test report and summary carry. The person sees the gates on the application\'s summary and generates the pipeline from the infrastructure piece\'s CI/CD panel.',
    '- Before pushing a change to a pipeline, or to what it runs, run it on this machine: `laru ci local <repo> [--file <pipeline file>] [--job <id>]` plays a GitHub Actions workflow with act or a GitLab CI pipeline with gitlab-ci-local when the machine has them (it says what is missing), its output as it goes; a job that deploys or changes infrastructure never runs here (Laru never deploys), so a pipeline that has one runs by its other jobs, named with --job. How the CI went on GitHub or GitLab: `laru ci status`, only when the person asks, since it reads their forge with their own gh or glab. The person sees both in the infrastructure piece\'s CI/CD panel.',
    `- Its «SLO» rows (a target \`svc:<name>\` or a contract's operation \`GET /orders/{id}\`, latency p95 and p99 in ms, error rate and availability in %) are measured against the requests the tap saw reach each target in the last 10 runs (no play with an injected fault, no mock or static file counts), and its p95 against the last load test of its operations when one ran (k6's failed requests count the 4xx too: they are shown, not set against its error rate): ${via('context', 'context infra:<id>')} says each against what was measured, and a breached one is a check warning (\`slo-breached\`). Fix what makes it slow or fail, or say why the SLO asks too much; never loosen it to make the warning go.`,
    `- \`otel: true\` in \`envs/<env>.yaml\` adds an OpenTelemetry Collector to the env and points every service but the stores at it (\`OTEL_EXPORTER_OTLP_ENDPOINT=http://ks-otel:4318\` over OTLP/HTTP, \`OTEL_SERVICE_NAME=<service>\`; a hybrid service, through the collector's ports on 127.0.0.1). An exporter chosen as gRPC in code (Go's otlptracegrpc, Rust's tonic) speaks to the gRPC port: give that service \`OTEL_EXPORTER_OTLP_PROTOCOL=grpc\` (in its compose, or the env's \`overlay\`) and Laru points it at \`ks-otel:4317\`. Each run then carries the spans the services sent (per service, with their durations and errors) beside the tap's exchanges, and ${via('run_evidence', 'runs show <id>')} says them. Laru instruments nothing: the code sends spans only when its project uses an OpenTelemetry agent or SDK.`,
    `- A runbook is verified against the map and Laru: every \`[[id]]\` it links, every \`laru …\` command it runs (and the env and services that command names), and every service, store, variable, topic, table or env it names in code (\`ORDERS_DB_URL\`, a map id, or after its word: the topic \`refund.requested\`) must exist; what no longer does is a check warning \`runbook-stale\`, and ${via('context', 'context guide:<id>')} lists it. After an incident write a postmortem (type postmortem, \`pm:\`, blameless): its «Resumen» with impact and duration, «Línea de tiempo», «Causa raíz», «Qué funcionó y qué no» and «Acciones», each with its owner, its due date and the Spec (\`sp:\`) or ticket that carries it. An action a Spec carries is done when the Spec is; one past its date and not done, or whose Spec is not done, is a check warning.`,
    `- The Architecture piece's «Reglas de dependencias» are checked against the code: each file's imports, in any language (Java, Kotlin, JavaScript, TypeScript, Python, Go, C#, Ruby, PHP, Rust), resolved to the workspace's files and to the modules their anchors draw, tests aside. Each side of a rule names a module, a project, a service, \`repo:path/**\` or a path glob; \`forbidden\`: no file of From imports one of To; \`allowed\`: From imports only its own files and those of its allowed To. Each import that breaks one is a check warning \`architecture-rule\` with its file and line, and ${via('context', 'context arch:<id>')} lists them: a layering or a boundary that matters is written there as a rule, not only as a sentence.`,
    `- A module's technical debt (its size, its most complex and longest functions, its blocks of 6 or more lines repeated, the debt markers of its comments) is in ${via('context', 'context mod:<id>')}, and the worst of the application's in ${via('context', 'context app:<id>')}: read it before changing a module, and leave it no worse.`,
    '- Over MCP, the commands above are tools that answer what the command prints: `tests_coverage`, `tests_diff_coverage`, `tests_mutation`, `gate`, `contract_changes` (`docs contract-changes`), `traceability` (`docs trace`), `release_notes`, `spec_for`, `spec_ticket`, `pr_body`, `pr_status`, `ci_status`, `ci_local`, `deps_audit`, `images_audit`, `sbom`, `load_test` (`test load`) and `dora`. Opening a pull request (`laru pr open`), closing a ticket (`laru spec close`) and pricing the Terraform with infracost (`laru infra cost`) stay the person\'s commands.',
  ].join('\n');
}

/**
 * What any agent needs to work in a Laru workspace, said once: what Laru is, the loop of a change, the standard of
 * the documentation and the rest of what it can do. CLAUDE.md, AGENTS.md (Codex, Cursor, Gemini and the rest) and the
 * MCP server's own instructions all say this; `cli` adds the commands for an agent with no MCP client.
 */
export function agentGuide(ws: Pick<Workspace, 'app' | 'title' | 'root'>, o: { cli?: boolean } = {}): string {
  const via = (tool: string, cmd: string) => (o.cli ? `\`${tool}\` (\`laru ${cmd}\`)` : `\`${tool}\``);
  return [
    `# ${ws.title} — Laru workspace`,
    '',
    'Laru is a high-level IDE: the application is developed from its living documentation. The documentation says what the application must be, the code is built from it, recorded flows prove it, and Laru keeps the three in agreement. So a change to what the application does starts in the documentation.',
    '',
    `This folder is the workspace of **${ws.app}**: Laru keeps here the documentation of the application, its environments and the evidence`,
    'of its runs. Its code lives in other repositories (added to the session as additional directories). Never write workspace files',
    '(notes, env files, tests) into those repositories, and never edit `docs/` by hand: write pieces through Laru.',
    '',
    '## How each task is done',
    'Find the kind of task you were given and follow its steps; each ends with how you know it is done. In Claude Code the one a request asks for also comes with the request.',
    '',
    ...PLAYBOOKS.flatMap((p) => [playbookText(p, via), '']),
    '## Laru is how work is done here',
    `- Two things, never mixed: the project's documentation says how the project is (its modules, rules, glossary, decisions, contracts); the person's working agreement («Cómo se trabaja») says how you work here: their instructions for you, anything they decided (how you deliver, test, name, report, ask). Their instructions rule how you do every task, over your habits and the repositories' defaults.`,
    `- The agreement reaches you whole as the session starts. At the start of each task, the instructions about it: \`laru rules --for "<the task in a few words>"\`; before a commit, a push, a PR or a ticket, the ones about it: \`laru rules commit|push|pr|ticket\`. In Claude Code they come by themselves (with each request, and at a delivering command, stopped once to show them); elsewhere nothing brings them, so ask for them first.`,
    `- A session starts knowing the workspace: the application and its modules, the envs and their state, the flows, the person's working agreement and how each thing is done with Laru. ${o.cli ? 'Run `laru start` first, before anything else: with no hooks nothing brings it to you.' : 'In Claude Code the session hook brings it; any other agent runs `laru start` first.'}`,
    '- Docker is Laru\'s, never your shell\'s: the hook refuses `docker`, `docker compose` and `wsl docker` from your shell. What you would do with them, Laru does: env_status, env_up, `laru logs <service>`, `laru exec <service> -- <command>`, db_query, `laru queue`, `laru storage`, `laru doctor`.',
    '- When the person tells you how they want you to work here, write it in their agreement (knowledge_write, type agreement, its «Instrucciones para el agente»), under a heading that says what it is about ("PR", "Commits", "Pruebas"…): that heading is what brings it at the right moment. Never as a piece of the project\'s documentation.',
    '',
    '## The documentation standard',
    `- Every piece has a type (application, module, process, project, service, datastore, external, decision, specification, contract, data-model, convention, guide, flow, scenario, architecture…) that says what documentation goes in it: read ${via('knowledge_shape', 'docs shape <type>')} before writing one; it lists each section, what goes there and a worked example that scores 100.`,
    `- A schema changes through a new migration, written with the tool its service already uses (Flyway, Liquibase, Alembic, Django, Rails, EF Core, Prisma, golang-migrate, Laravel, Diesel…): ${via('context', 'context <svc:x|ds:x>')} lists its migrations with the version each history is at. \`check\` warns of an entity of a data model whose table no migration creates (\`entity-no-migration\`).`,
    `- Documenting the application is every section of Laru, in the order «Document the application» gives above; ${via('knowledge_todo', 'docs todo')} lists what each still owes. Each project, service, store, external system and front of the map is a piece with the map's id (\`repo:<name>\`, \`svc:\`, \`ds:\`, \`ext:\`). A store or external system the code does not show (a folder of files, a source fetched by hand, a partner's site) is declared first in laru.yaml (\`stores: <name>\`, with \`external: true\` for an external system) and the map rebuilt: a piece the map has no node for is shown on no screen (\`check\` says \`off-map\`).`,
    '- Document as well as you can: no size limits, write all it takes to be correct and complete, and structure what grows (headings, steps, tables, diagrams). Be assertive: every claim checkable (name the code, the endpoint as `GET /path`, the table, the topic, the flow: Laru checks them against the map), no filler or vague words (probably, etc., as needed, TODO).',
    '- Draw wherever a diagram explains better than text: knowledge_shape gives the diagrams suggested for the piece with how each is drawn, and the whole catalogue; the suggested are a starting point, not a limit: use any class that fits the case, in any section or in «Diagramas».',
    `- Write with ${via('knowledge_write', 'docs write <file.json>')}: it validates, and errors never reach disk. Write what the code cannot say (purpose, decisions, contracts, rules, flows), never inventories of endpoints or tables: those are extracted.`,
    `- A contract is not an inventory: it is what each endpoint is for and what it exchanges. Every endpoint a service exposes is an operation of some contract, with its summary (what it is for), its request (path, query and header parameters with their types and whether each is optional; its body by its fields or its named type) and its response (the success status and what its body holds), and the errors it answers in the contract's errors with that operation. Read each handler: ${via('context', 'context ep:<service>:<METHOD> <path>')} says what its code takes, returns and answers. Every topic a service publishes or consumes is likewise an event of a contract (its «Eventos»): what it is for (when it is published and what the consumer does with it), its payload by its fields and their types, and its key, which fixes its order (${via('context', 'context topic:<name>')} says what its code sends or takes). When you document an application or a service, leave none of its endpoints without its operation: knowledge_write names the ones a contract's services still owe, and ${via('check', 'check')} lists them per service.`,
    `- A piece marked STALE talks about code that changed: review it in the same task, as «Develop a feature or a fix from the documentation» says. ${via('findings', 'findings')} lists where code, documentation and runs disagree.`,
    '- Pieces have the names the industry gives them, in any language, never translated: an ADR (type decision, `dec:`, numbered DEC-0001), a Spec (type specification, `sp:`), a feature and a user story (module kinds feature and story), a runbook (a guide on operating a service or a store), the working agreement. Say them so to the person too.',
    `- A Spec (\`sp:\`) is a change to build, written before its code: its «Cambios» name the pieces it creates or changes, its «Criterios de aceptación» the flow that proves each. Laru says where it stands from those flows and pieces, never from what someone wrote: pending, building, or done once each of its flows passed after it last changed and none of its pieces is STALE (${via('context', 'context sp:<id>')}). «Develop a feature or a fix from the documentation» starts from it. A flow's test file is its spec file (\`<flow>.spec.ts\`, \`<flow>.maestro.yaml\`): say «spec file» for that one.`,
    `- A piece the person wants gone is deleted with ${via('knowledge_delete', 'docs delete <id>')}, which says what still names it so you update it. Marking it \`deprecated\` is not deleting it: that keeps, as history, what the application had and no longer has.`,
    '- An ADR is written `proposed` until its text is final, then `accepted`. Accepted, it keeps what it decided: a correction reopens it (written `proposed` with the change, then `accepted` again); a change of mind is a new decision with `meta.supersedes: <its id>`, and once that one is accepted Laru marks the old one superseded. What says where it stands today keeps up with the code: its compliance, anchors, relations and owner, and a section it left empty.',
    '- A piece of docs/ written by hand is refused: knowledge_write writes it. The hooks also hold the working agreement\'s branches not edited and its `cmd:` items (see «How you work here»).',
    '- A flow is a business journey proven end to end: its flow.md (Precondiciones, Pasos) and its spec next to it, one story played on screen as a person would and recorded in one video, the validations of its forms among its steps, to the e2e guide (`guide:flujos-e2e`). Its browser window is `screen` in flow.md (`1920x1080`, `390x844` for a phone; 1280x720 without it): set it when the app needs more room or is used on a phone, never `page.setViewportSize()` nor a `browser.newContext()` of the spec\'s own, so every video is recorded whole; a person enters once by the address (the start or the sign-in page) and gets everywhere else through the front (its menu, links, buttons), never a route opened again mid-story nor a reload to see a change (laru check says so); the recorded story keeps a human pace by itself (`storyPaceMs`: its cursor glides to what each action touches and its fills are typed key by key), so no waits nor mouse moves are added for it; another person\'s screen is `otherScreen(name)` (a pc, the same size as the story\'s), `otherScreen(name, \'phone\')` or `\'tablet\'` (laru check says when one does not follow its kind). Its approved behaviour (behavior.yaml) is what later runs are compared with. A flow whose flow.md says `device` (ios, android, both, or a simulator\'s or emulator\'s name) plays on a phone with Maestro, its spec `<slug>.maestro.yaml`, each row of Pasos a command or runFlow with that label (`app` installs a native app first); its «Variantes» play the whole story again with other data or from another scenario, which the spec reads in `variant.data.<key>`. The e2e guide says how to write both.',
    `- Visual regression: each step of a recorded story leaves its screen as it ends; approving its behavior (${via('behavior_approve', 'behavior approve <flow>')}) keeps those screenshots as the flow's baseline (\`visual/\` beside behavior.yaml, commit it with the change), and every later run compares its steps with them: a step whose pixels changed over the workspace's \`policies.visual\` (0.5 % without one) is a \`visual-drift\` finding, with the approved screen and a diff image in the run's evidence (${via('behavior_diff', 'behavior diff <flow>')} says which). A change of look the work meant is approved again; one it did not mean is fixed.`,
    '',
    '## Environments and evidence',
    `- Docker is Laru's to reach, not your shell's: Laru may run where your shell does not see Docker (on Windows with the engine inside WSL, or with another DOCKER_HOST), and it starts, builds and isolates every env itself. Never conclude there is no Docker from \`docker\` in your shell, and never run docker or compose on Laru's envs: ask ${via('env_status', 'env status')}, or \`laru doctor\` for the machine. The session starts with where Laru reaches Docker and each env's state.`,
    `- One flow, its own env: to write, fix or play a flow, bring up ${via('flow_env', 'flow env flow:<slug>')} (\`f-<slug>\`, a whole copy of fast or local with the flow's scenario in, its data, values and addresses of its own) and play it there; ${via('flow_run', 'test <flow>')} of that one flow uses it by itself. Never work a flow on an env other flows or a person are using: their scenarios, data and values collide. A run of many flows (\`test --affected\`) shares one env, and Laru restores each flow's scenario before it plays. The person's own env (local and the others that are not a flow's) keeps their data: ${via('env_down', 'down')} stops it keeping it, and what deletes data there (a scenario that restores, ${via('env_reset', 'reset')}) is the person's to do from Laru, never yours: play those flows in their own env.`,
    `- An app Laru does not run (the person's own on localhost, a QA, a public site) is an env by URL: \`laru env init <name> --url <address>\` (in the web, Entornos › «Nuevo entorno por URL»). Laru never runs or changes it: its browser is the tap, and each request the page makes, with what it says in its console and the errors it throws, is the trace of a session or of ${via('flow_run', 'test')} on it (\`env\` its name). It has no ${via('flow_env', 'flow env')} of its own, no data of Laru's to read, and takes no scenario: its data live where it does.`,
    `- ${via('env_status', 'env status')} before testing; ${via('env_up', 'up')} builds only what changed, so a code change needs nothing else (rebuild without the cache only when a dependency fetched at build time changed; never docker build or --no-cache by hand: each copy of node_modules stays in Docker's cache); ${via('env_logs', 'logs <service>')} for a service. Data: ${via('db_query', 'db query "<sql>"')} (read-only), ${via('env_reset', 'reset')} back to «base». Values: ${via('vars_list', 'vars')} (never a value).`,
    `- Named states: ${via('scenario_list', 'scenario')} / ${via('scenario_apply', 'scenario apply <scn:x>')}; a scenario says in its «Preparación», step by step and in words, how its setup prepares it (each step with the service it goes through), as its setup.ts does it. A person trying the app live: ${via('session_start', 'session start')}, in Laru\'s own browser or on a phone (\`phone\`: ios, android, a simulator\'s or emulator\'s name), each hop recorded; it can become a flow (a phone\'s, a Maestro one). Mail and SMS the app sends stay in the env's mailbox: ${via('mail_list', 'mail')}. Dependencies can be mocked or made to fail: ${via('mock_mode', 'mock <svc> <mode>')}, ${via('fault_set', 'fault set <svc>')}.`,
    `- Data a scenario needs in a database is made up, never copied from a real one: ${via('scenario_synth', 'scenario synth <ds:x|schema.table> --rows <n> --seed <s>')} writes INSERTs from the DDL the repos have (their SQL, their ORMs' migrations, or a data model's erDiagram; by column type and name, parents first, no key repeated; \`dialect\` when the store's image does not say its SQL); save them as \`<slug>.<store>.sql\` beside its scenario.md and provisioning plays them on that store before its setup.`,
    `- Mail, SMS, WhatsApp, push and any other message the app sends are seen in Laru's mailbox (the person's «Correo y mensajes», your ${via('mail_list', 'mail list')}), whatever provider or protocol the app uses. When you build a mock of the app's messaging (each app has its own), connect it: for each message it receives, the mock POSTs JSON to \`http://laru-mailbox/messages\` (the name answers inside every env) with \`{ "kind": "sms" | "mail", "to", "from", "subject", "body", "html", "channel": "whatsapp" | "push" | …, "source": "<the mock's name>" }\`, or \`{ "eml": "<the raw mail>", "to", "from", "source" }\` to keep a mail whole with its attachments. A mock that does not publish is a mailbox nobody sees. Instead of a mock, a Laru sink can receive it in \`envs/<env>.yaml\`: \`mocks: { <host>: { mode: sink, sink: smtp | twilio | api } }\` (${via('mail_enable', 'mail enable')} writes it for what the map detects).`,
    '- The crew in `.claude/agents/` splits the work: architect, developer, tester, reviewer, operator.',
    '',
    '## Before and after a change',
    `- Before changing code: ${via('context', 'context <target>')} on the file, service or endpoint (what it is, who calls it, what it touches). Bearings: ${via('tree', 'tree')}; questions: ${via('ask', 'ask "<question>"')}; how two things connect: ${via('path', 'path <a> <b>')}.`,
    `- The map is read from each repo's reference branch (or a folder project's current content), not your working copy: ${via('repo_status', 'status')} says how far apart. After adding endpoints, tables, topics or env vars: ${via('map_refresh', 'map')}.`,
    '- The map is read from code, so it misses what code does not show (a Lambda\'s own router, a gateway that is only an image, an image Laru does not know, queues it has no detector for, URLs kept in `.env`). You know the application: declare what is missing in `laru.yaml` and refresh the map, rather than leaving it wrong. All keys are optional and their values free text:',
    '  - `services: { <name>: { repo: <project, or none for a piece no project holds>, dir: <folder, or none for the compose container of that name>, kind: lambda | web | mobile (web or mobile: a front people open, where the map starts and what «Clientes» lists), group: <application>, endpoints: [GET /x, "/y/{id}"], calls: [<service>, "<service> POST /path", <store>, api.vendor.example], publishes: [<topic>], consumes: [<topic>] } }`',
    '  - `stores: { <name>: { repo: <project whose compose runs it, optional>, kind: queue | relational | cache | <anything>, external: true when it is a system outside yours, explore: { query: <shell command in its container that reads stdin and prints the answer>, tables: <input that lists what there is>, table: <input that opens one, {table} is its name> } } }`. With `explore`, any database or broker opens in «Bases» or «Colas» (CSV or TSV with a header shows as a grid), e.g. SQLite: `query: sqlite3 -csv -header /data/app.db`.',
    '- Laru reads Postgres, MySQL, SQL Server, Oracle, MongoDB, Redis, Kafka, RabbitMQ, SQS, object storage and mail by itself; anything else through `explore`. A dependency of any protocol can be mocked with `mode: script` in `envs/<env>.yaml`. A key an env file has that Laru does not read is left alone and named when the env comes up.',
    '  - What is declared adds to what is detected; a name nothing has becomes an external. Quote a path with braces inside a list: `"/y/{id}"`.',
    '- A piece may carry sections or table columns the standard does not have: they are kept as written and read back; what departs from the standard is a warning to improve, not a refusal.',
    `- The project's own tests, in any language (JUnit with Maven or Gradle, Vitest, Jest, pytest, go test, dotnet test, RSpec, Minitest, PHPUnit, cargo test), carry their state from their newest report; a case that changes its result with its file unchanged is a finding \`test-unstable\` (accepting it is its quarantine): ${via('context', 'context <target>')} lists each test file with how many of its cases pass or fail, the failing ones with why, and whether the file changed after the report. Run them with ${via('tests_run', 'tests run <repo:path>…')}: Laru plays them as the person's «Ejecutar» does, with the project's tool, the JDK its build asks for (another one may not build it) and its dependencies installed without touching its lock, and the person sees the result in the service's «Pruebas». A test plan's levels are met by what proves them: unit and integration by these tests, e2e by flows.`,
    '- When Laru says it could not measure something (a `laru check` warning `unmeasured`, «What Laru could not measure» in `context`, a gate «not measured», a version it could not read), run the command it names, and only then rely on that result or report it; never pass on as known what Laru could not measure.',
    `- Everything else Laru does has its line in \`${refPath(ws)}\`, written beside this guide each session: coverage and mutation testing, the audits of libraries and images, SBOMs, test plans, contract and load tests, the traceability matrix, contract changes and release notes, feature flags, what each endpoint asks of its caller, the threat model, Specs with their tickets and pull requests, secrets in the code, accessibility and Web Vitals, SAST and DAST, Terraform, Kubernetes and cloud emulators, quality gates and CI, SLOs and OpenTelemetry, runbooks and postmortems, architecture rules and technical debt. Before a task touches one of them, read its line there and follow it.`,
  ].join('\n');
}

/**
 * What an agent reads of a text it is handed has a limit: Claude Code keeps 10,000 characters of a hook's context (above,
 * only a 2,000-character preview and a file it is not told to read) and 4,096 of an MCP server's instructions (cut there).
 * The parts go in order of importance, each whole while they fit; the first that does not is cut at the end of a line and
 * followed by `rest` (where to read it whole), and the ones after it are left out.
 */
export const HOOK_BUDGET = 9_500, MCP_BUDGET = 4_000;
export function fitText(parts: string[], budget: number, rest: string): string {
  let out = '';
  for (const p of parts.filter(Boolean)) {
    const next = out ? `${out}\n${p}` : p;
    if (next.length <= budget) { out = next; continue; }
    const head = p.slice(0, Math.max(0, budget - out.length - rest.length - 2)), at = head.lastIndexOf('\n');
    return [out, at > 0 ? head.slice(0, at) : '', rest].filter(Boolean).join('\n');
  }
  return out;
}


/**
 * For an agent opened outside the workspace, which reads none of its files: where the work is. `last`: it was opened where
 * no workspace is (Laru's own folder) and given the one opened last, so it is told how to pick another, and to leave Laru's code.
 */
export function outsideNote(ws: Pick<Workspace, 'app' | 'title' | 'root'>, o: { last?: boolean } = {}): string {
  return (o.last ? [
    `You were opened outside any workspace, in Laru's own folder: the tool's code, not the work. The workspace in use is «${ws.title}» (${ws.app}) at ${ws.root}, the one opened last in Laru;`,
    '`laru workspace list` lists the others, and LARU_WORKSPACE=<id> (or `--ws <id>`) picks another. Its documentation, envs, flows and working agreement live there:',
    'reach them through Laru\'s tools, which act on it, and read its files by that path. Never edit Laru\'s own code here to get past something: it is the installed tool and an update replaces it; say what failed instead.',
  ] : [
    `You were opened outside the workspace's folder, so its CLAUDE.md and AGENTS.md are not loaded: the workspace is «${ws.title}» (${ws.app}) at ${ws.root}.`,
    'Its documentation, envs, flows and working agreement live there: reach them through Laru\'s tools, which act on it, and read its files by that path.',
  ]).join(' ');
}

/**
 * A file written only when its text changes: every agent session writes the agent files again (`laru mcp`, the chat's
 * every turn), and an unchanged rewrite would still tell the open pages the workspace changed from outside.
 */
const put = (file: string, text: string) => { if (!existsSync(file) || readFileSync(file, 'utf8') !== text) writeFileSync(file, text); };

export function writeAgentFiles(ws: Workspace): void {
  // The working agreement is each person's and never in git: the shared files only say where it is, the same words for
  // everyone; CLAUDE.local.md (ignored by git) imports this person's, and the MCP server's instructions carry it.
  const own = '## How you work here\nEach person keeps their own working agreement for this workspace, outside git: `agreement.md` in the workspace\'s state folder (`.laru/`, or the one a workspace made before the rename still has). When there is one, read it first: it rules over this guide. Write it with knowledge_write (type agreement) when the person tells you how they work here.';
  const block = [START, agentGuide(ws), '', own, END].join('\n');
  const md = join(ws.root, 'CLAUDE.md');
  const prev = existsSync(md) ? readFileSync(md, 'utf8') : '';
  const re = BLOCK;
  put(md, re.test(prev) ? prev.replace(re, block) : (prev ? `${block}\n\n${prev}` : `${block}\n`));
  // AGENTS.md: what Codex, Cursor, Gemini and the rest read; the commands too, for an agent with no MCP client (`laru mcp` is the server)
  const agents = join(ws.root, 'AGENTS.md');
  const was = existsSync(agents) ? readFileSync(agents, 'utf8') : '';
  const cliBlock = [START, agentGuide(ws, { cli: true }), '', 'The tools above are those of Laru\'s MCP server (`laru mcp`, declared in `.mcp.json`); in parentheses, the same from the shell.', '', own, END].join('\n');
  put(agents, re.test(was) ? was.replace(re, cliBlock) : (was ? `${cliBlock}\n\n${was}` : `${cliBlock}\n`));
  // the rest of what Laru does, which the guide names and sends the agent to: machine-local, written again each session
  mkdirSync(stateDir(ws), { recursive: true });
  put(join(stateDir(ws), 'reference.md'), agentReference(ws) + '\n');

  // CLAUDE.local.md: this person's, ignored by git; it imports their working agreement while there is one
  const agr = loadAgreement(ws);
  const local = join(ws.root, 'CLAUDE.local.md');
  const mine = existsSync(local) ? readFileSync(local, 'utf8') : '';
  const importBlock = agr ? [START, `Your working agreement for this workspace: @${agr.path}`, END].join('\n') : '';
  const next = re.test(mine) ? mine.replace(re, importBlock).replace(/^\n+/, '') : importBlock ? (mine ? `${importBlock}\n\n${mine}` : `${importBlock}\n`) : mine;
  if (next !== mine) writeFileSync(local, next);
  if (agr) mergeLines(join(ws.root, '.gitignore'), ['CLAUDE.local.md']);

  const mcpFile = join(ws.root, '.mcp.json');
  const mcp = readJson(mcpFile) as { mcpServers?: Record<string, unknown> };
  const { [OLD]: _old, ...servers } = mcp.mcpServers ?? {};
  mcp.mcpServers = { ...servers, laru: { command: 'laru', args: ['mcp'] } };
  put(mcpFile, JSON.stringify(mcp, null, 2) + '\n');

  writeCrew(ws);
  writeFlowGuide(ws);
  const shared = join(ws.root, '.claude', 'settings.json');
  mkdirSync(join(ws.root, '.claude'), { recursive: true });
  const team = readJson(shared) as { hooks?: Record<string, Array<{ matcher?: string; hooks: Array<{ type: string; command: string }> }>> };
  team.hooks ??= {};
  for (const list of Object.values(team.hooks)) for (const h of list) for (const x of h.hooks) x.command = x.command.replace(new RegExp(`^${OLD} hook`), 'laru hook');
  // each of Laru's hooks once, by its command: the session's start, each thing the person asks, an edit's before and after, a shell command's before, and the stop
  for (const [event, matcher, cmd] of [['SessionStart', undefined, 'laru hook start'], ['UserPromptSubmit', undefined, 'laru hook prompt'], ['PreToolUse', 'Edit|Write|MultiEdit', 'laru hook pre-edit'], ['PostToolUse', 'Edit|Write|MultiEdit', 'laru hook post-edit'], ['PreToolUse', 'Bash', 'laru hook pre-bash'], ['Stop', undefined, 'laru hook stop']] as const) {
    const list = (team.hooks[event] ??= []);
    if (!list.some((h) => h.hooks.some((x) => x.command === cmd))) list.push({ ...(matcher ? { matcher } : {}), hooks: [{ type: 'command', command: cmd }] });
  }
  put(shared, JSON.stringify(team, null, 2) + '\n');

  const settingsFile = join(ws.root, '.claude', 'settings.local.json');
  mkdirSync(join(ws.root, '.claude'), { recursive: true });
  const settings = readJson(settingsFile) as { permissions?: { additionalDirectories?: string[] } };
  const dirs = new Set([...(settings.permissions?.additionalDirectories ?? []), ...Object.values(ws.checkouts)]);
  settings.permissions = { ...settings.permissions, additionalDirectories: [...dirs] };
  put(settingsFile, JSON.stringify(settings, null, 2) + '\n');
}

const K = (tools: string[]) => tools.map((t) => `mcp__laru__${t}`).join(', ');
const READ = ['context', 'tree', 'ask', 'path', 'check', 'impact', 'findings', 'repo_status'];
const CREW: Array<{ name: string; description: string; tools: string; body: string }> = [
  { name: 'architect', description: 'Decides how the application should change and writes it down: decisions, contracts, data models, conventions. Use before a change that crosses services.',
    tools: `Read, Grep, Glob, ${K([...READ, 'knowledge_shape', 'knowledge_write', 'knowledge_verify', 'flow_list'])}`,
    body: 'Start from `tree` and `context` of what the change touches. Write what the code cannot say with `knowledge_write` (read `knowledge_shape` first), anchored to the code it rules. A convention you can check gets a `forbid:` or `require:` rule. Never write inventories: endpoints, tables and variables are extracted. A contract is the exception that is not one: each endpoint of the services you document is an operation with its summary, request and response, read from its handler (`context` on the endpoint says what its code takes, returns and answers), and the errors it answers go in its errors with that operation; each topic its services publish or consume is an event with its payload and key (`context` on the topic); a contract\'s write names the endpoints its services still owe, and you write them before you finish. Finish with `check`: no endpoint in no contract.' },
  { name: 'developer', description: 'Changes the code in the app\'s repositories and proves it with the affected flows. Use for any code change.',
    tools: `Read, Edit, Write, Grep, Glob, Bash, ${K([...READ, 'map_refresh', 'flow_run', 'run_status', 'run_evidence', 'tests_run', 'env_status', 'env_logs', 'db_query', 'vars_list', 'knowledge_write', 'knowledge_shape', 'knowledge_verify'])}`,
    body: 'Before editing a file, `context` on it; the edit hook adds the conventions that rule it. After the change: `impact`, the project\'s own tests of what you changed with `tests_run` (the test files `context` lists), then `flow_run({affected: true})`, then `run_evidence` on what failed (drill with step, exchange or service). Fix until the affected flows are green. If the documentation was wrong, fix it with `knowledge_write`; a STALE piece you touched is reviewed and verified in the same task.' },
  { name: 'tester', description: 'Turns flows into recorded tests and keeps them true. Use to write or repair a flow spec.',
    tools: `Read, Edit, Write, Grep, Glob, Bash, ${K([...READ, 'flow_list', 'flow_scaffold', 'flow_run', 'run_status', 'run_evidence', 'env_status', 'db_query'])}`,
    body: [
      `A flow's spec lives next to its flow.md: \`flow_scaffold\` writes it UI first, a prepare() per row of Precondiciones and a step() per row of Pasos; a flow has no short cases apart. Write it to Laru's e2e standard (${E2E_GUIDE.id}):`,
      ...E2E_RULES.map((r) => `- ${r}`),
      'Before the spec, make flow.md say it: Precondiciones with «Probado en», and in Pasos the validation steps (Tipo validation) of every form the story fills (or, for each form filled through a shared helper, «Validaciones en» naming a flow whose validation step fills that form itself). Fill each step from the app\'s templates with roles and visible text, and unique data per run (`uniq`). Never weaken an assertion to make it pass: what the app does wrong is an `expect.soft` on what it should do, with `// app:` on its line or the line before; never swallow a failure (`.catch`, `Promise.allSettled`, a `try` that does not always rethrow). When it fails, `run_evidence` says whether it is the spec, the app or the environment. A spec is done when `flow_run` plays it with only its `// app:` soft checks failing, and `check` leaves no flow-* warning on the flows you touched.',
    ].join('\n') },
  { name: 'reviewer', description: 'Reviews a change against the documentation, the conventions and the evidence of its runs. Use before merging.',
    tools: `Read, Grep, Glob, Bash, ${K([...READ, 'code_changes', 'run_status', 'run_evidence', 'flow_list'])}`,
    body: 'Read the change as a pull request: `code_changes` on the pieces it touches (what changed in their code since they were verified), or the diff in the checkouts; then `impact` and `findings`. Every convention the change touches holds; every affected flow ran green after the last edit; contracts and data models it contradicts were updated, and an accepted decision it contradicts was superseded by a new one; `check` has no errors. Report what blocks with file:line.' },
  { name: 'operator', description: 'Runs and repairs the environments: start, logs, data, variables. Use when an env does not start or behaves oddly.',
    tools: `Read, Grep, Glob, Bash, ${K(['env_list', 'env_status', 'env_up', 'env_down', 'env_logs', 'env_reset', 'service_exec', 'db_schema', 'db_query', 'db_write', 'vars_list', 'findings', 'context'])}`,
    body: '`env_status` first; a service that is not healthy names its probe; `env_logs` for its last lines. Missing variables are named with file:line and set by the user with `laru vars set` (values never pass through you). `env_reset` puts a flow\'s env back to «base». `env_down` stops the person\'s own env keeping its data, and a flow\'s env loses it.' },
];

/** The crew: one file per role, created once; afterwards only the block between the laru markers is updated. */
function writeCrew(ws: Workspace) {
  const dir = join(ws.root, '.claude', 'agents');
  mkdirSync(dir, { recursive: true });
  for (const r of CREW) {
    const file = join(dir, `${r.name}.md`);
    const block = `${START}\n${r.body}\n${END}`;
    if (!existsSync(file)) { writeFileSync(file, `---\nname: ${r.name}\ndescription: ${r.description}\ntools: ${r.tools}\n---\n\n${block}\n`); continue; }
    // the tools of a crew file made before the rename name the MCP server by its old name
    const prev = readFileSync(file, 'utf8').replaceAll(`mcp__${OLD}__`, 'mcp__laru__');
    if (BLOCK.test(prev)) put(file, prev.replace(BLOCK, () => block));
  }
}

function readJson(file: string): Record<string, unknown> {
  if (!existsSync(file)) return {};
  try { return JSON.parse(readFileSync(file, 'utf8')); } catch { throw new WorkspaceError(`${file} is not valid JSON; fix it and run again`); }
}

function mergeLines(file: string, lines: string[]) {
  const prev = existsSync(file) ? readFileSync(file, 'utf8') : '';
  const missing = lines.filter((l) => !prev.split('\n').includes(l));
  if (missing.length) writeFileSync(file, prev + (prev && !prev.endsWith('\n') ? '\n' : '') + missing.join('\n') + '\n');
}
