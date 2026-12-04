<p align="center">
  <img src="docs/assets/logo.svg" width="96" height="96" alt="Laru">
</p>

<h1 align="center">Laru</h1>

<p align="center">
  <b>The local-first, high-level IDE for whole applications.</b><br>
  Describe your app in living documentation, let your AI agent (Claude Code, Codex or any MCP client) build it,
  prove it with recorded end-to-end tests and full-system traces, and attack it the way an attacker would.
  Laru keeps the docs, the code and the tests in agreement, and everything runs on your machine.
</p>

<p align="center">
  <img alt="Version" src="https://img.shields.io/badge/version-0.2.0--beta.1-22D3EE">
  <img alt="License" src="https://img.shields.io/badge/license-FSL--1.1--ALv2-0E3B45">
  <img alt="Node" src="https://img.shields.io/badge/node-%E2%89%A5%2024-3c873a">
  <img alt="Local" src="https://img.shields.io/badge/everything%20runs-on%20your%20machine-444">
</p>

<p align="center"><b>English</b> · <a href="README.es.md">Español</a></p>

<p align="center">
  <a href="https://github.com/sahernandezz/laru">github.com/sahernandezz/laru</a>
</p>

<p align="center">
  <img src="docs/images/estudio.png" alt="The Laru studio: the test video, the map lighting up what happens, the SQL query with its rows, and the per-service timeline" width="100%">
</p>

> **Beta.** Laru is already in daily use on real apps, but it may change between `0.x` versions.
> Tell us what breaks in [Issues](https://github.com/sahernandezz/laru/issues).

---

## At a glance

- **Living documentation with a standard:** modules, contracts, data models, flows, ADRs and specs, scored for
  assertiveness and checked against the code (`laru check`, in CI too). 27 kinds of interactive diagrams.
- **Built for AI coding agents:** an MCP server, generated `CLAUDE.md` and `AGENTS.md`, and Claude Code hooks that give
  the agent the exact context of each piece and enforce your conventions.
- **A system map read from the code:** Java (Spring, Quarkus), Node, Python, Go, .NET, Ruby, PHP, Rust, Angular and
  React; services, endpoints, HTTP calls, events, datastores and external systems.
- **Full environments with data:** Docker Compose and Kubernetes, LocalStack and cloud emulators, mocks and fault
  injection, and explorers for Postgres, MySQL, MongoDB, Redis, Kafka, RabbitMQ, S3 and email.
- **Recorded end-to-end tests:** Playwright in the browser and Maestro on iOS and Android, with the video and the trace
  of the whole system (HTTP, SQL, Kafka, logs and OpenTelemetry spans), replayed in a studio like a video editor.
- **Quality you can measure:** coverage, mutation testing, contract tests, load tests with k6, accessibility with
  axe-core, Web Vitals, visual regression, traceability and quality gates for your CI.
- **Security testing (DevSecOps):** threat modelling, authorization (BFLA) tests, injection, fuzzing, JWT and session
  checks, OWASP ZAP (DAST), chaos tests, Trivy, SBOM (CycloneDX), OSV vulnerabilities and your OWASP ASVS level.
- **Local-first and private:** the code, the data and the emails your app sends never leave your machine.

## What it is

A regular IDE works with files. Laru works one level up, with the whole app: its repositories,
services, databases, queues and front ends, seen as modules, contracts, flows and ADRs.

Its source of truth is the **documentation**: it says what the app must be. From there, work runs in a cycle:

1. **You document** the app with pieces that follow a standard: modules, contracts, data models, flows,
   ADRs and guides. Laru measures how assertive each one is and tells you which section is still left to document.
2. **You develop from that documentation.** Your AI agent (Claude Code, Codex or another) reads the piece, gets the
   exact context of the code it touches and the procedure for each task, and builds the code to match it.
3. **You test it** with recorded end-to-end flows, in a whole environment with data: the video of each test and the
   trace of everything that happened inside. And you attack it the way an outsider would, to see what holds up.
4. **The documentation stays alive.** Laru checks it against the code, which it reads from each repository, and against
   what the tests saw. It warns you about what stops being true, what is missing and what the code contradicts.

Laru lives **around** your app's repositories, never inside them. It is not a code editor: you write the code,
or your agent does, in the editor you already use. Nor does it deploy or monitor production: it works on your machine.

Everything runs on your machine. Nothing leaves it: not the code, not the data, not the emails your app sends.

### The interface, organized by what you came to do

The menu has four groups:
- **View:** "Map and status", Laru's home; "Security"; and "Application", the documentation tree.
- **Test:** "Tests", the runs and "Mocks and faults".
- **Build:** the modules, processes, clients and the pieces you plan and design with.
- **Operate:** "Infrastructure", the environments and the projects.

Tests, Security, Infrastructure, the documentation and Settings each have their own menu on the left.
`⌘K` finds any piece, screen or action.

## How you develop with Laru

A new feature, say returning an order, from start to finish:

1. **You describe it.** First its Spec: what will change, in which pieces, and which flow tests each acceptance
   criterion. Then, in its module, what it does and its rules, the operation it adds to its contract and the steps of
   its flow. You can write it yourself in the interface, or ask your agent: "specify order returns". Laru checks
   that each piece is assertive and that whatever it names exists.
2. **Your agent builds it.** You ask it to "develop order returns". It reads the piece, gets the exact context of the
   code it touches and your instructions, and writes the code in the repository to match it.
3. **Laru tests it.** It brings up the environment with its data and plays the flow: you get the video and the trace of
   every service. If it fails, the studio shows you where. The Spec says where it stands: not started, being built or done.
   It is done when every criterion's flow has passed since its last change and none of the pieces it changes
   is out of date.
4. **It stays alive.** The piece is verified against the code. If someone changes that code tomorrow, Laru marks it as
   out of date and shows you what changed, like a pull request.

## 1. Document

### Living documentation, with a standard

The documentation is where everything else comes from: it says what the app must be, and you develop from it.
The app, its modules, flows, scenarios, ADRs, data models, guides and architecture are
**pieces**, with a standard that says what goes in each one, without capping how much. Each piece:
- has a score that measures whether it is **assertive**, not whether it is short: it flags an endpoint the code doesn't have,
  vague phrasing ("probably", "etc.", "TODO") and a section that repeats the summary;
- is validated in CI with `laru check`;
- accepts **any diagram** of the 27 kinds, in any section. Each piece type suggests its own,
  with how to draw each one, and a diagram raises the score.

Diagrams come from Laru's own engine: interactive, animated and in perspective, and you edit them on their canvas or as text (Mermaid).

Each piece's sheet opens with its overview: its figures and "What is missing". Its **"Code"** tab shows, like a
pull request, what changed in the code anchored to each piece.

The agent writes the contract for each endpoint as it scans, and `laru check` points out the ones no contract documents.
A piece you no longer need is deleted from its header or with `laru docs delete`; first, Laru warns you which pieces name it.

<img src="docs/images/documentacion.png" alt="The documentation: the app tree with its modules and flows, and the app's sheet with its figures and what is missing">

### What is left to document

Every section of Laru has its documentation: the app, its projects, its services, datastores and external
systems, its clients (the front ends), its modules with their contracts, data models, glossaries, test plans,
scenarios and flows, and the app's own pieces (architecture, ADRs, conventions, guides, stack,
versioning, infrastructure and secrets).

`laru docs todo` (for the agent, `knowledge_todo`) lists what is still missing in each one, in the order to write it.
Whatever the map reads from the code and has no piece shows up too: an undocumented project, service or external system.
When you ask your agent to document the app, it doesn't call the job finished while the list still has anything on it,
and it asks you about what only you know, such as the plan.

## 2. Develop

### Develop from the documentation, with your AI agent

Open `claude` (or Codex) in the workspace and it already knows where everything is. When you ask it for a feature, it starts with its
documentation (its Spec, the module, the contract, the flow's steps), builds the code to match it, tests it with its
flow, and checks that the documentation still says what the code does:
- **MCP server:** `.mcp.json` declares it, with tools for the map, the documentation, the environments, the runs and live sessions, security, and the project's tests, quality gates and delivery (coverage, mutation, gates, contract changes, traceability, release notes, Specs and pull requests, CI, vulnerabilities, SBOM, load tests, DORA).
- **Workspace guides:** `CLAUDE.md` and `AGENTS.md` explain how to document and how to test. They are rewritten
  with every Laru version, so an update reaches the agent in its next session.
- **It starts out knowing where it is:** every session opens with the app and its modules, the state of each environment,
  the flows with their last result, your working agreement and how each thing is done with Laru (an agent without hooks
  asks for it with `laru start`). You can also open it in the Laru folder: it works on the last workspace you opened.
- **Context:** `laru context <piece>` gives the agent just what it needs before it touches something. A service's context lists
  each endpoint on one line, with who calls it and which flows go through it; an endpoint's, what it did in the runs.
  It warns you when your copy of the repo doesn't match what the map read. `laru ask "who writes the files table?"`
  answers from the map and the documentation.
- **Your working agreement:** what you use the workspace for, your branches, the branches where code isn't edited, what is
  never done and what needs confirmation. It belongs to each person and stays out of git; the agent always reads it.
- **Hooks for Claude Code that enforce the rules without slowing it down:** they ask the Laru service, which holds the documentation
  in memory, and answer in about 45 ms even when the workspace is large. Before editing, the agent gets the file's conventions;
  afterwards, it is blocked if it breaks them. It can't write `docs/` by hand, edit on a protected branch, or run
  a command your working agreement forbids; one that needs confirmation stops to ask you. When it finishes,
  it is asked to review the documentation of the code it touched.
- **Docker, always through Laru:** the agent doesn't use `docker` from its terminal (the hook prevents it); Laru does it on its behalf: `laru up`, `laru logs`, `laru exec <service> -- <command>`, `laru db query`.
- **Your instructions, at the moment they matter:** what you write in your "Working agreement" (how you want it to open a PR, write a commit, run the tests…) reaches the agent with every request that touches on it and before every delivery; any agent reads them with `laru rules`.
- **The standard, for the agent too:** `knowledge_shape` tells it what goes in each piece, the suggested diagrams
  and the whole catalog, with how to draw each one. `knowledge_write` warns it about what can't be checked
  and rejects a diagram that doesn't render or a piece below the score your policy requires.
- **Every task with its procedure:** the agent's guide spells out step by step, with its tools and when it
  is done, how to document, how to write or fix a flow, how to change code, and how to bring up
  or investigate an environment with its data. When you ask for one of those tasks, the agent gets its procedure
  along with your request, once per session.

### The system map, read from the code

Before touching the code, you and your agent see what's there. Laru reads each project in its own language (Java with Spring or Quarkus, Node, Python with FastAPI, Flask or Django, Go, .NET, Ruby on Rails, PHP with Laravel or Symfony, Rust, Angular, React and more)
and builds the map:
- services and endpoints, with the prefixes of their routers and groups even when they are mounted in another file;
- HTTP calls and events;
- datastores and externals.

Every line on the map says where it comes from: whether it is in the code, was observed in a test, or was inferred.
Every service, datastore and external carries its technology's logo, as in Docker Desktop.

The map lives in "Map and status", Laru's home. When you pick a piece, its sheet opens below the same drawing, with
its figures and what it is missing.

A service's sheet gives the contract of each endpoint: what it is for, what it takes and what it returns.
And that of each event it publishes or consumes: what it is for, what it carries and which key it travels by, with what its code says.
It also explains the rest: what each test checks, what each library and each variable is for, and whom it talks to.
The project's own tests, in any language (JUnit with Maven or Gradle, Vitest, Jest, pytest, go test, dotnet test, RSpec, PHPUnit, cargo test), show whether they pass, case by case, and run from there with their own tool.
Separately, "Real data" holds what the runs saw and where it departs from the contract.

<img src="docs/images/mapa.png" alt="The backend service's sheet below the map: endpoints, flows that go through it, coverage, vulnerable libraries, tests and what is missing">

## 3. Test what you developed

### Environments with data to explore

To test what you develop, `laru up` brings up the whole system, builds only what changed and waits until it is
ready. From the interface you explore:
- **Databases:** Postgres, MySQL, MongoDB and Redis, with queries, filters, and editing that shows you the `UPDATE` before applying it.
- **Queues:** Kafka and RabbitMQ, with topics, recent messages and publishing.
- **Storage:** S3 and MinIO.
- **Mail and messages:** email (SMTP), SMS, and the API of any email, SMS, WhatsApp or
  notification provider are caught locally, so you can read them and open their links. A custom mock publishes to `http://laru-mailbox/messages`.
- **Mocks:** each one shows what it returned, with how many calls and which statuses, and the requests reaching it live.
- **Variables and secrets:** each key says which level wins and who reads it; secrets are encrypted on disk.

To go back to a state, `laru snapshot` saves it and `laru reset` restores it in seconds.

<img src="docs/images/datos.png" alt="The database explorer with what a run left behind: the schemas and their tables, the rows and who writes to each one">

### Recorded tests, with a trace of the whole system

A flow is the proof that the app does what its documentation says: its "Steps" are written in the piece and
a Playwright spec plays them end to end. Each run keeps:
- the video;
- the steps;
- the trace of the whole system: every HTTP request with its body, every SQL query with the rows it returned,
  every Kafka message, the server events and the logs of every service;
- with `otel: true` in `envs/<env>.yaml`, the OpenTelemetry spans the services send to a Collector that
  Laru adds to the environment: per service, with their duration and errors. Instrumenting the code is up to the project, and a
  gRPC exporter says so with `OTEL_EXPORTER_OTLP_PROTOCOL=grpc`;
- the data it left when it finished: the tables, collections, keys, queues, files, emails
  and variables. You see them on the same screens as live, even with the environment shut down;
- the accessibility and web performance of each step: what axe-core finds on the page the step loaded or changed,
  and its Web Vitals (LCP, CLS, INP). Anything over the workspace's budget (`policies` in `laru.yaml`) is a finding.

The recorded story moves like a person: a cursor glides to whatever each action touches, and whatever it fills in
is typed key by key, so you can follow the video at normal speed. The cases and the data setup run at
machine speed, and `storyPaceMs: 0` turns this off.

Each flow picks its screen size (`screen: 1920x1080`, or `390x844` for a phone, in its `flow.md`).
With `device: ios` or `device: android`, Maestro plays it on an iOS simulator or an Android emulator on your machine, with its video, its steps and the trace of what the phone requested.
Its "Variants" play the same whole story again, with other data or from another scenario, each with its own video and result.
`laru test --affected` runs only the flows your change touches. If a flow behaves differently from its approved behavior, Laru tells you.
The same goes for what you see (visual regression): when you approve the behavior, each step's screenshots are kept next to it as a reference, and Laru flags any step whose screen changes more than 0.5% of its pixels (`policies.visual`), with the difference in red.

Everything that tests the app lives in "Tests". Its overview draws on the map what tests each piece (its
flows, its tests and its coverage) and counts what passes, what has problems and what is pending. Its menu
leads to the quality gates, the disagreements between the documentation, the code and the tests, the flows,
traceability, the screens (each step's accessibility and performance), the code tests, coverage,
mutation, contracts, and load with its SLOs.

<img src="docs/images/pruebas.png" alt="Tests: what is tested in each piece, drawn on the map, and what passes, has problems or is pending">

### The studio: a run, as in a video editor

Everything at once, without scrolling:
- the test video;
- the **map**, which lights up what happens as the flow moves forward;
- the **Journey**: the flow's steps with what they expect and how they went and, inside each one, every request in order, under the action that triggered it, with its path through the services and what it sent and received;
- a timeline with one track per service.

To move around: `Space` plays, `←` `→` jump from message to message, and `P` goes step by step.
It starts at 1×; 0.25×, 0.5× and 2× are one click away.
The image at the very top is the studio.

### Live

You use the app yourself, inside Laru, in your browser or on a phone (an iOS simulator or an Android emulator), while Laru reads the trace of the whole system.
You mark what you're doing with `M`, and each action shows up with everything it triggered.

When you finish, the session is saved as a run and becomes the draft of a flow or a scenario.

<img src="docs/images/en-vivo.png" alt="A saved live session: the GraphQL request of an attack, with its body, its response and the session's marks">

### An app that is already running, by its URL

If the app isn't brought up in Laru (your own on `localhost`, a deployed QA, or a public site), create an environment
for it from its address: "New environment by URL" in Environments, or `laru env init qa --url https://qa.miapp.com`.
Laru neither starts it nor changes it: it opens it in its browser, and what that browser sees is the trace.
You get every request the page makes, with its body and response, and what the page says in its console.
You record it live, turn it into a flow, and its tests run against that address. What happens behind it, in its services and databases, isn't visible.

### The cloud, locally

If the app uses a cloud's managed services, the environment brings them up inside with `emulators: [aws]` in `envs/<env>.yaml`
(LocalStack: S3, SQS, SNS, DynamoDB, Kinesis and Secrets Manager), `gcp` (the Pub/Sub and Firestore emulators) or `azure` (Azurite).
A joint environment brings up one for each cloud that it or its projects ask for, shared by all that ask for it; a project that already runs its own (or another's, through `share`) keeps it.
Services that use its SDK, in any language, point at them with a region and credentials that no real account has
(S3 goes by path, so the client needs `forcePathStyle`, and `laru up` warns about old SDKs that don't read `AWS_ENDPOINT_URL`);
`laru env init` offers it when the code or the Terraform uses them. A project that deploys to Kubernetes gets its environment too:
`laru env init k8s --from-k8s api:deploy/k8s` runs its Deployments with their images, ports and ConfigMaps (or those of its Helm chart),
and each Secret's value comes from the vault.

### Security: the app, attacked the way an attacker would

"Security" has its own section. Its overview draws the app as an attacker sees it: one column per trust
zone, each piece with its risk and why, and in red the path from the Internet to your sensitive data. Above it,
"What to fix first". You can also read all of it with `laru security` and, for the agent, with `security_context`.

- **The design, declared and checked:** each piece in its trust zone, each data column with its class (personal,
  financial, secret…), who can call each operation, and each threat with its evidence. A threat only counts
  as mitigated while its evidence passes.
- **Tests against the running app,** only in a flow's environment or in one declared disposable: authorization
  (`laru security authz`), trace-driven injection (`inject`), sessions and tokens (`session`), fuzzing from
  the contracts (`fuzz`), OWASP ZAP inside the environment's network (`zap`), and chaos that takes a piece down to see whether the
  flows hold up (`chaos`).
- **Data at runtime:** each flow's sensitive values tracked to wherever they shouldn't be (a log, a URL,
  an external), the fields the API sends that no screen uses, and secrets stored without a slow hash.
- **Infrastructure and supply chain:** Trivy over Dockerfiles, Kubernetes, Helm and Terraform, what each piece
  exposes to the outside, which vulnerable libraries your code actually uses, and licenses, lockfiles and names that look like
  well-known packages, without querying any registry.
- **Reproduce:** every vulnerability found becomes an abuse case in one click (`laru security replay`):
  a flow that repeats the attack through the API, the way the attacker did, and that passes when the app rejects it. They live in
  `docs/security/`, apart from the modules' flows.
- **Your agent, a security expert:** the impact of each change says which attack surface it touches; in red-team
  mode it attacks a disposable environment with a time limit and leaves every attack that works as an abuse case; and the hook
  warns it before it edits authentication, cryptography or security configuration.
- **The level:** the OWASP ASVS level the app reaches, by chapter, and the accepted risks with a reason,
  an owner and an expiry date.

<img src="docs/images/seguridad.png" alt="Security: the app's risk, what to fix first and the map by trust zone">

## 4. Keep the documentation alive

### Map and status, at a glance

Laru's home is the living app. At the top, where your development stands: which environments are running, the last run,
what your changes touch, and six figures (flows, coverage, code tests, vulnerabilities, threats and environments).
Below, the whole architecture: each service is a card with its coverage, vulnerabilities, tests and
flows, and each connection says what it carries and the traffic the runs saw. The "Quality" and "Security" layers recolor
the same drawing, and every disagreement between the documentation, the code and what the tests saw has its place.

Screens update on their own when an agent, an editor or the CLI changes something in the workspace, without reloading.
What matters arrives as a notice: a run that failed, Docker no longer responding, or a cleanup that freed up space.

<img src="docs/images/estado.png" alt="Map and status: six figures and the architecture, each service as a card with its coverage, its vulnerabilities, its tests and its flows">

### Infrastructure, drawn from its code

"Infrastructure" has its own section. Its overview draws the deployment, in perspective too, from the compose file,
the Terraform or the Kubernetes manifests, and its menu leads to the production environments, topology, network,
configuration, pipelines, images, versions, SLOs, runbooks and cost.

- The deployment diagram comes from the repos' Terraform: each cloud with its region, its networks and clusters, and inside, what runs, what stores data and what carries messages.
- Also from their Kubernetes manifests and Helm charts: one frame per namespace, with its workloads and the Ingresses in front. The Terraform is part of the map: a datastore or a topic says which managed service it is (RDS, ElastiCache, S3, SQS, Pub/Sub, Service Bus, a Kafka topic…), whatever it declares that no code uses yet shows up as a piece of its own with its file and line, and each service says where it runs (Lambda, ECS, Cloud Run, App Service or Kubernetes) with its memory, CPU and replicas.
- Its monthly cost per resource, when you ask for it and with your own infracost (`laru infra cost`): infracost sends its pricing API the type, size and region of each resource, never your code.
- Its "Delivery (CI/CD)" is written next to what the pipelines do (GitHub Actions, GitLab CI, Jenkins, Azure Pipelines, Bitbucket): what triggers them, what each job does and which environment it deploys to.
- `laru check` warns about an environment a pipeline deploys to that the piece doesn't name.
- "See the CI status" (or `laru ci status`) gives the last run of each pipeline on GitHub or GitLab, with its branch and link, read with your `gh` or `glab` only when you ask; "Run locally" (or `laru ci local <repo>`) runs it on your machine before the push, with `act` or `gitlab-ci-local`; never a job that deploys.
- Its "SLO" section (p95 and p99 latency, error rate and availability of a service or of a contract operation) is measured with what the tap saw in the last runs, and its p95 with the latest load test of its operations; the piece shows each target against what was measured, and `laru check` warns about any that isn't met.

<img src="docs/images/infraestructura.png" alt="Infrastructure: the deployment drawn in perspective from the compose file, with its server, its network, its services and its volumes">

### The pieces, next to what the code says

Each piece shows, alongside it, what Laru reads from the repositories, and warns you where they don't match:
- **Test coverage:** each project shows how much of its code its tests run, from the report its build leaves (JaCoCo, lcov, Cobertura, `go test`, Clover or SimpleCov), with its least-covered files. "Measure coverage" (or `laru tests coverage <repo>`) runs all its tests with coverage in Java, JavaScript, Python, Go, .NET, Ruby, PHP and Rust, with each one's own tool and without touching its build. "Tests › Coverage" brings it together project by project. "What you changed" (or `laru tests diff-coverage <repo>`) tells you how much of your changed lines the tests run, against the workspace minimum.
- **Contract:** "Verify against the environment" (or `laru test contracts [env]`) sends each operation to its service in a running environment, with the path and body from its "Example" column, and checks that the response's status, content type and fields are the ones the contract declares. Whatever fails is a `contract-broken` finding, and what was sent counts as the contract level of the test plans.
- **Mutation testing of what changed:** "Mutate what changed", in the same tab (or `laru tests mutation <repo>`), mutates the code files you changed since the reference with each ecosystem's own tool (Stryker, PIT for Maven and Gradle, Stryker.NET, mutmut, Infection, cargo-mutants, gremlins or go-mutesting, mutant) and tells you how many mutants your tests kill and which survive, with their file, line and mutator, against the workspace's `mutacion` minimum if it has one.
- **Test plan:** each row of its scope is checked against the real tests in its target's code, in any language, against its flows, and against coverage and its minimum; `laru check` warns about whatever it asks for that nothing tests.
- **Load tests:** a test plan's "Load" gives, per row, a service operation or a flow, its virtual users or its requests per second, how long it lasts and its budgets (p95 and errors). `laru test load <env>` runs them with k6 against the environment, only against its own services; the plan's page shows what each one measured and `laru check` warns about any that goes over.
- **Traceability matrix:** "Tests › Traceability" (or `laru docs trace`) puts each acceptance criterion from the Specs and modules, and each use case, next to the flow that tests it, the code tests that name it and its last result, with filters by status; `laru check` warns about a criterion of an active Spec that its flow doesn't test yet.
- **Spec, ticket and pull request, both ways:** the Spec links its ticket (a URL, a key like `PROJ-123`, or `#123` for a GitHub or GitLab issue) and reads its status when you ask: a GitHub issue's with your `gh`, a GitLab one's with your `glab`, and a Jira one's with your Jira CLI ([jira-cli](https://github.com/ankitpokhrel/jira-cli), set up with `jira init`); a Linear ticket is only linked. "Copy the PR description" (or `laru pr body [<sp:x>]`) writes the pull request description from the Spec: its goal, its changes, its criteria with their flows and latest results, the impact of the current changes, its diff coverage, the evidence and the `Spec: sp:x` line that points back to it. `laru pr open [<sp:x>] --yes` opens the PR (on GitLab, the merge request with `glab mr create`) and records its URL in the Spec's `pr` meta, whose page reads its status, its review and its merge (or `laru pr status`); `laru spec close <sp:x> --yes` closes the issue, or moves the Jira one to Done (`--status` for another), once the Spec is done. Without `--yes` they only say what they would do. `laru spec for [<ref>]` tells you which Spec a ticket, a PR (including one opened by hand, through the `Spec:` line in its description) or a branch (the checkout's, if you don't give one) is working on, and `laru pr` uses it when you don't name one.
- **DORA metrics:** the app's sheet, under "How it delivers (DORA)" (or `laru dora`), gives deployment frequency, lead time for changes, change failure rate and time to restore over the last 90 days, from the tags, the pipelines that deploy on every push to the reference branch, the fixes and reverts, and the postmortems when there are any.
- **Architecture:** its "Dependency rules" (which module, project or path may depend on which) are checked against each file's imports, in any language and also from one project to another (in Python, an approximation: what an import reaches depends on where it runs from); `laru check` warns about each import that breaks one, with its file and line.
- **Technical debt:** each module shows its code's debt (its size, its largest files, its most complex and longest functions, repeated blocks and the debt markers in its comments), and the app's sheet shows the worst of the whole app.
- **Versioning:** the piece says what the next version of each project brings since its last tag (Specs done, ADRs accepted, commits by type) and which number it gets; `laru docs release-notes` gives it in Markdown.
- **Contracts:** Laru compares each contract with its previous version (its file at the workspace's last tag, and each project's OpenAPI files since its last tag) and tells you which change breaks callers (an operation removed or moved, a response field or status removed, a type changed, a new required field or parameter) and which doesn't; the release notes report it and call for a major version, and `laru docs contract-changes` lists it (it exits with 1 on a breaking change).
- **Feature flags:** Laru reads the flags the code checks, in every language (LaunchDarkly, Unleash, OpenFeature, ConfigCat, Flagsmith, GrowthBook, Spring's `@ConditionalOnProperty`, `FEATURE_*`/`FF_*` variables); each service lists them in its "Feature flags" tab, and `laru check` warns about one missing from the Versioning piece's "Feature flags", a documented one that is no longer in the code, and one past its removal date.
- **Runbooks:** each runbook is verified against the map and Laru: the pieces it links, the `laru` commands it runs, its environments, and the services, variables, topics and tables it names in code. Its page says what no longer exists, and `laru check` flags it (`runbook-stale`).
- **Postmortem:** an incident's piece (summary with impact and duration, timeline, root cause, what worked and what didn't, actions) checks each action against what became of it: `laru check` warns about an overdue one that isn't done and one whose Spec isn't done.
- **Secrets:** the Secrets piece shows the ones written in the repos' code (provider keys, private keys, credentials in URLs, passwords in config), in any language, never showing the value.
- **Auth and threat model:** what each endpoint requires of its caller comes from its code, in any language, and is checked against the "Auth" column of its contract (`auth-mismatch`). The Architecture piece holds its STRIDE threat model and the list of threats the map suggests (endpoints without auth, calls to external systems, datastores with secrets, file uploads); `laru check` warns about a threat with no mitigation.
- **Data models and migrations:** each service's migrations (Flyway, Liquibase, Prisma, Knex, Sequelize, TypeORM, Alembic, Django, golang-migrate, goose, dbmate, EF Core, Rails, Laravel, Doctrine, Diesel and sqlx) are listed in the order they are applied, with the version they leave the database at and the tables each one creates or changes; `laru check` warns about an entity whose table no migration creates.
- **Made-up test data:** `laru scenario synth <ds:x|schema.table>` writes made-up rows from the repos' DDL, their SQL or their ORMs' migrations (by each column's type and name, the same rows for the same seed, parents before their children, and never real data); placed next to `scenario.md` as `<slug>.<store>.sql`, the scenario plays them when it is provisioned.
- **Library vulnerabilities:**
  - Each service's "Libraries" tab marks the ones with known vulnerabilities, with their severity and the version that fixes them.
  - They are checked on npm, Maven, PyPI, Go, NuGet, RubyGems, Packagist and crates.io; with a lockfile, the dependencies of dependencies are included too.
  - Maven and Gradle have no lockfile: "Resolve its tree and check" (or `laru deps audit --resolve`) asks their own tool for the whole tree, which is kept in Laru's state and stays valid until its build changes.
  - Laru downloads the public OSV database and matches it on your machine (`laru deps audit` does too).
- **Image vulnerabilities:** "Check the image", in the same tab (or `laru images audit [env]`), runs Trivy over the image Laru builds for each environment: how many it has of each severity, its critical and high ones, and the digest of the image checked.
- **SBOM:** "Download the SBOM" in that tab, or in a project's "Code" tab (or `laru sbom <svc:x|repo:x> --out file`), gives you the SBOM of a service or a project in CycloneDX 1.5: its libraries in any language with the version its lockfile resolved and their purl, and its base image.
- **SAST as a convention:** a convention can be checked with `semgrep: p/owasp-top-ten` (or a rule id, or a rules file in the repo) as well as `forbid:` and `require:`; if Semgrep is installed, Laru runs it over the convention's files without metrics, and if not, the convention says it couldn't be checked.
- **Passive DAST in the flows:** from what the browser received from the app's services in the last runs, Laru reports the missing security headers (CSP, HSTS, X-Content-Type-Options, X-Frame-Options, Referrer-Policy), cookies without Secure, HttpOnly or SameSite, CORS `*` with credentials, the server version, tokens in URLs and stack traces in 5xx responses. It is read from the traces, without sending anything to the application, and shows up on each service's sheet.

The agent reads all of this in its `context`.

### Shared with your team through git

The workspace is just another git repository: push it and your team works on the same documentation.
- **In git:** the documentation, the environments, the mocks and, in `evidence/`, each flow's last passing run, with its trace and video.
- **The projects:** a project with git goes in only as a reference (its URL and branch in `laru.yaml`, and the verified commit in `laru.lock`), because its code is already in its own repository. A folder without git goes in as a copy in `projects/<name>/`: every `laru map` updates it, leaving out `.env`, ignored files and files over 50 MB.
- **Stays on your machine:** failed or old runs, raw captures, environment data and unencrypted secrets.

Whoever clones the workspace runs `laru sync` to clone the git projects and `laru map` to read them; a folder is read from its copy in `projects/`, unless they link it to their own with `laru repo link`. When they open the workspace, they see each flow with its last result and can open its studio without having run it.

Each flow that passes replaces its evidence in `evidence/`. For a workspace that already had runs, `laru runs share` shares each flow's last passing run.

### In your CI, with quality gates

The `policies` in `laru.yaml` are the workspace's quality gates:

```yaml
policies:
  documento: 80            # the minimum score for each document
  hoja: 70                 # and for each sheet
  cobertura: 80            # diff coverage: how much of the changed lines the tests run
  vulnerabilidades: medium # the highest severity allowed: none, low, medium or high
  secretos: true           # no secret written in the code unless accepted
  inestables: true         # no flaky test or flow unless accepted
  mutacion: 70             # how many mutants of the changed code the tests kill
  imagenes: high           # the highest severity allowed in the environments' images
  incompatibles: true      # no breaking change in the contracts since their last tag
  carga: true              # no "Load" row over its budget
  slo: true                # no SLO missed
  contratos: true          # no operation that breaks its contract against an environment
  dast: true               # no passive DAST finding unless accepted
  aceptados: true          # no accepted risk that has expired or lacks an owner or a date
  asvs: 1                  # the OWASP ASVS level reached, in the part Laru checks or that is declared
```

`visual`, `a11y`, `lcp`, `cls` and `inp` (the flows' budget) are gates too. "Tests › Quality gates" shows them.

- `laru gate` tells you which ones pass, with the errors from `laru check` first, and exits with 1 if one fails.
- `laru ci` is the CI job in a single command: it syncs, reads the code, checks, and evaluates the gates. With `--env <env>` it also plays the flows the change affects. It writes a JUnit report (`--junit`) and a Markdown summary (`--summary`).
- `laru ci init --github` (or `--gitlab`, `--jenkins`, `--azure`, `--bitbucket`) writes the workspace's pipeline, never into the projects' repos. It installs Node 24 and this version of Laru, runs `laru ci` with the environment your test plans name, and then whatever your documentation calls for: the contract and load tests, mutation testing and the image check if a policy asks for them, and the contracts' breaking changes. It ends with `laru gate`, whose verdict goes into the test report and the job summary: a step whose result a policy measures doesn't stop the job; the gate decides. The pipeline's mutation testing mutates what `laru.lock` hasn't verified yet (`laru tests mutation <repo> --since-verified`). "Generate the pipeline", in the CI/CD panel of the Infrastructure piece, generates it too, and shows it to you before writing it.
- If the environment reads secrets from the vault, store the output of `laru vault key export` in the CI's `LARU_VAULT_KEY` secret (on GitLab, a masked variable). When a flow fails, its masked evidence is kept in the `laru-evidence` artifact.
- A gate with nothing to measure shows up as not measured (`·`), not as passed, and says why: `cobertura` and `inestables` need coverage reports and run history, which a freshly created CI job doesn't have. Measure them with `laru gate` on your machine.

## And more

### All your apps in one place

One local service serves all your workspaces, each at its own address. It also tells you how much memory
the running environments use, how many can run at once and **what each workspace weighs** on disk, part by part.

<img src="docs/images/workspaces.png" alt="The workspaces page: each app with its projects, its environments and its last run, and how much each one takes up on disk">

### It cleans up after itself, without losing anything you need

After every `up`, after every run, when the service starts and every 6 hours, Laru trims what is no longer needed:
- **Docker:** for each service it keeps the newest image, so a stopped environment comes back without rebuilding,
  and it deletes the images of apps you no longer have, along with their volumes. It only touches images, volumes and containers with the
  Laru label, never one in use.
- **Build cache:** Laru builds with its own builder (`laru`), so its cache stays separate: it deletes whatever
  no build has used in 7 days and keeps it at 5 GB at most (`buildCacheDays` and `buildCacheGB` in
  `~/.laru/config.yaml`). It never touches Docker's cache, which your other projects share. An environment that
  builder can't build (a base image that only exists on your machine, a registry it can't reach) is
  built with Docker's builder, and that cache isn't touched either.

**Nothing that isn't Laru's gets deleted:** no images, volumes, containers, networks or cache from other projects.
- **Runs:** each flow keeps its last 5 runs and, always, the last one that passed, which is never deleted, nor is its video.
  Older ones are deleted. The video and screenshots of the rest go after 7 days, and the oldest ones go once they exceed 5 GB.
- **Videos:** each one is saved as H.264 (MP4) as soon as it is recorded, about five times lighter than the way the
  browser records it (2 minutes of test go from 7.5 MB to 1.4 MB), with text just as sharp; every frame stays at its
  instant, so the trace still lines up with it. If the new file isn't smaller, the recording is kept. Quality is
  `videoCrf` in `~/.laru/config.yaml` (26; lower is sharper and heavier), and `videoOptimize: false` leaves videos as they were
  recorded. Older ones are shrunk with "Shrink the videos" in Local files or with `laru videos optimize`
  (`--dry-run` tells you which).
- **Snapshots** of code that no environment uses.

It never touches the flows, each environment's `compose.yml` or your apps' data. Every cleanup that frees something
leaves a notice. You change the limits in `~/.laru/config.yaml`, and `laru prune --dry-run` tells you what it would delete.

### Make it yours

Settings › Theme and language offers the eight variants of [Lusitania](https://sahernandezz.web.app/lab/lusitania-vscode),
six dark and two light, with contrast measured in all of them. It applies instantly and is remembered in your browser.

<img src="docs/images/temas.png" alt="Settings › Theme and language: the language and a sample card for each Lusitania variant">

The interface speaks Spanish or English, chosen in that same panel; by default it follows the browser's language, and it is
remembered there too. It changes the text, dates and numbers; each workspace's documentation stays in its own language.

## How to run it

### Requirements

- **System:** macOS, Linux or Windows. On Windows it runs directly in PowerShell or `cmd`, or inside WSL2 if you prefer (see [On Windows](#on-windows)).
- **Node.js 24** or later and **pnpm 10**.
- **Docker** with Docker Compose.
- **Git.**
- **Optional:** Google Chrome, to use the app inside Laru in live sessions.

You don't need to install `ffmpeg`: `pnpm install` downloads one for your system
([ffmpeg-static](https://www.npmjs.com/package/ffmpeg-static)). Laru uses it to sync each test's video with its trace,
record live sessions, save each video as H.264 so it takes up less space, and merge the screens of
a multi-user test into a single video.

### Installation

```bash
git clone https://github.com/sahernandezz/laru.git
cd laru
pnpm install
pnpm build                           # the web interface
pnpm --dir apps/cli link --global    # puts `laru` on your PATH, on macOS, Linux and Windows
laru doctor                          # checks Docker, Compose and everything else
```

If pnpm says it has no global bin directory, run `pnpm setup` first and open a new terminal.

### Getting started

```bash
# 1. A workspace for your app, outside its repositories
laru init ~/laru/my-app --app my-app --docs-language en
cd ~/laru/my-app

# 2. Its projects: cloned, or linked to a copy you already have
laru repo add git@github.com:my-org/api.git
laru repo add ~/code/portal

# 3. Laru reads the code and builds the map
laru map

# 4. Open Laru: the desktop app if you have it (--browser: the address for the browser)
laru open

# 5. An environment to test what you develop, from a project's compose file
laru env init local --from api:docker-compose.yml
laru up
```

From there, you develop. Open your agent in the workspace folder (`claude`, or Codex) and ask in your own words:
- **"Document the app":** it goes through every section of Laru until nothing is left to document.
- **"Develop order returns":** it first writes the documentation, then builds the code to match it
  and tests it with its flow.
- **"Write the cart checkout flow":** it writes the flow and plays it in its own environment until it passes.

The same, from the terminal:

```bash
laru docs todo                  # what is still left to document, section by section
laru test                       # play the flows and keep their evidence
laru test --affected            # only the ones your change touches
laru test load local            # the test plans' load tests, with k6, against their budgets
laru session start --browser    # use the app live
```

`laru --help` lists every command.

### On Windows

There are two ways, and both work:

- **Directly on Windows:** install Docker Desktop, Node 24, pnpm and Git, and use `laru` from PowerShell or `cmd` as on macOS or Linux.
- **Inside WSL2:** useful if you already work in Linux or want Docker without Docker Desktop. The steps:

1. **Install WSL2 with Ubuntu:** in PowerShell, `wsl --install -d Ubuntu`. From here on, everything happens in the Ubuntu terminal.
2. **Install Docker**, in one of these two ways:
   - **Docker Desktop:** turn on *Settings → Resources → WSL integration* for your distribution.
   - **Docker Engine inside Ubuntu,** without Docker Desktop:
     - Install it following [Docker's guide for Ubuntu](https://docs.docker.com/engine/install/ubuntu/).
     - After installing Laru (step 5), run `laru doctor --fix`. It sets Docker up for WSL:
       - it turns on systemd in `/etc/wsl.conf`, so WSL starts Docker on its own;
       - it starts the daemon;
       - it adds your user to the `docker` group.

       It shows each `sudo` command before running it. If it turns on systemd, run `wsl --shutdown` in PowerShell and reopen Ubuntu.
3. **Install Node 24 and pnpm** in Ubuntu.
4. **Keep Laru and your workspaces on the Linux disk** (`~/…`), not in `/mnt/c`. There, git, Docker and reading the code are much faster.
5. **Check the installation:** `laru doctor` checks Docker, WSL and everything else, even before you have a workspace. If something fails, it tells you how to fix it, and `laru doctor --fix` fixes Docker.
6. **Open the interface** in the Windows browser. The address `laru open --browser` gives you (`http://127.0.0.1:4100/w/my-app/…`) works as is, because WSL forwards the ports.

### Ways to start it

Every way to start Laru, on macOS, Linux and Windows, is in [docs/arrancar.md](docs/arrancar.md) (in Spanish):

- as a desktop app, the default: `laru open` opens it on your workspace when it is installed, and you build it
  for your system with `pnpm desktop:pack` (or start it from source with `pnpm desktop`);
- in the browser (`laru open --browser`);
- in a terminal (`laru serve`);
- with the interface on hot reload (`pnpm dev`).

## Privacy and security

- **Nothing gets installed inside your repositories.** The workspace keeps the documentation and configuration separately.
- **The service only listens on your machine.** It answers only `127.0.0.1` and `localhost`. It rejects requests from other pages and refuses to be embedded in another site.
- **And only your browser.** The address `laru open --browser` gives you carries a token that leaves a cookie in that browser; without it, nothing answers.
  That way a container in your environments, which reaches your machine's `127.0.0.1` through `host.docker.internal`, can't read your secrets or launch anything.
  The cookie stays valid even if the service restarts.
- **A workspace is code that runs.** `laru up` and `laru test` run the workspace's flows and its projects' compose files as they are
  (volumes, privileges…). So only open workspaces from people you trust, as you would when cloning a repository and running its tests.
- **Secrets:** they are encrypted on disk. Whatever leaves your machine (the evidence git shares, the mocks' recordings and what the MCP returns) is always masked.
  On your own screen you see what happened, as is, unless you turn on `mask: true` in `~/.laru/config.yaml`. Videos and screenshots can't be masked.
- **Email and SMS:** the ones your app sends in an environment stay in that environment.
- **Security tests:** those that change data or could lock accounts only run in a flow's environment or in one
  declared disposable, and never leave that environment's addresses.
- **Vulnerabilities:** Laru downloads the public OSV database and matches it against your libraries on your machine. None of your library names leave it.
  Trivy runs in a Laru container (pinned by its digest) and downloads only its public database: it reads the image from your machine's Docker, never fetches it from a registry, and nothing from it leaves.

## Developing Laru

If you want to change Laru, start with [CONTRIBUTING.md](CONTRIBUTING.md) (in Spanish, like the rest of the project docs): how to set it up, run it from source and test it.
[CONSTRAINTS.md](CONSTRAINTS.md) is the quality bar, with the command that checks each rule: `pnpm check:task` before
calling anything done. GitHub's continuous integration runs it on every pull request, along with gitleaks, Semgrep and osv-scanner.
How it's built inside is in [docs/architecture.md](docs/architecture.md), and the decisions that shape it are in [docs/adr/](docs/adr/).

## License

Laru is released under the [Functional Source License 1.1, with Apache 2.0 as its future license](LICENSE.md) (FSL‑1.1‑ALv2).

- **Free:** you can use it, read it, modify it and share it for anything except competing with it. That includes using it at your company, in your projects, for learning or for research.
- **Reserved:** selling it or offering it as a product or service that competes with Laru.
- **Future license:** each version becomes Apache 2.0 two years after its release.

Want to use it in a way the license doesn't cover? Reach out on [GitHub](https://github.com/sahernandezz).

## Author

Laru is created and maintained by [@sahernandezz](https://github.com/sahernandezz).
If it's useful to you, a ⭐ on [the repository](https://github.com/sahernandezz/laru) helps more people find it.

## Versions

Versions follow [Semantic Versioning](https://semver.org/) and each one has its own `vX.Y.Z` tag.
What changes in each version is in the [CHANGELOG](CHANGELOG.md) (in Spanish).
