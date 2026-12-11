/** The `laru` command. `run` returns the exit code instead of exiting, so tests drive it directly. */
import { parseArgs } from 'node:util';
import { spawn } from 'node:child_process';
import { existsSync, openSync, readFileSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import {
  infraCost, addRepo, appCoverage, diffCoverage, pct, planMutation, recordMutation, repoMutation, mutationLines, releaseNotes, releaseNotesMd, changeText, contractChanges, branchSpec, closeIssue, dora, doraLines, issueState, openPr, prBody, prState, specFor, specForPr, specTicket, trackerOf, type Knowledge, type Loaded, ask, auditLines, auditWorkspace, coverageLines, coveragePlan, firstErrors, runPlan, checkDigest, checkWorkspace, todoOf, context, docsTree, documentNote, endpointIn, envOf, isContainer, isWorkspace, owedLine, scaffoldPieces, sheetNote, loadKnowledge, migrateWorkspace, movePiece, newPiece, renamePiece, deletePiece, agentRoot, idOf, laruHome, knowledgeShape, knowledgeWrite, loadRegistry, PIECE_TYPES, realRoot, register, resolveId, resolveRoot, unregister, verifyPiece, type PieceType, type WriteInput, initWorkspace, linkRepo, loadGraph, loadWorkspace, withEvidence, path, refreshMap,
  repoStatus, ROLES, syncRepos, tree, verify, WorkspaceError, writeAgentFiles, type RepoRole, type RepoStatus, type Workspace,
  instructions, MOMENTS, rulesFor, rulesForText, ruleText, type Moment, codeReview, reviewText, runTests, ciStatus, ciLocalPlan,
  traceability, traceLine, traceSummary,
} from '@laru/core';
import { runtimeCommand } from './env-cli.ts';
import { ciCommand } from './ci.ts';
import { sbom } from '@laru/core';
import { writeFileSync } from 'node:fs';
import { VERSION } from './version.ts';

const HELP = `laru — a workspace around your application's repositories

  -C, --workspace <dir>   run as if started in <dir>
  --ws <id|dir>           the registered workspace to act on (also LARU_WORKSPACE); inside one of its projects it is found alone

  laru init [dir] --app <id> [--title <t>] [--docs-language <es|en>]
  laru workspace [list] | add <dir> | remove <dir|id>   the workspaces this machine knows (removing deletes nothing)
  laru repo add <url|folder> [--name <n>] [--branch <b>] [--role <${ROLES.join('|')}>] [--title <t>] [--ignore p,q]   a folder without git is a folder project
  laru repo link <name> <folder>       use a clone (or a folder project's folder) you already have
  laru repo list [--json]              the repos of the workspace and where each stands
  laru sync [--no-fetch]               clone what is missing, fetch the rest
  laru status [--json]                 where each repo stands against its reference branch
  laru map [--json]                    read every repo and rebuild the map, with what its Terraform and Kubernetes manifests deploy (managed stores and queues, where each service runs)
  laru verify                          record the commits the map was read at in laru.lock
  laru tree [--depth 3]
  laru context <target> [--budget 2000]
  laru rules [commit|push|pr|ticket] | rules --for "<task>"   the person's instructions for how the agent works here (their working agreement); with a moment or a task, the ones about it, whole
  laru ask "<question>" [--budget 2000]
  laru path <from> <to>
  laru check [--json] [--all] [--worklist]   validate the documentation in three blocks (structure, contrast, policies); exits 1 on errors (for CI); the first 50 issues, errors first, unless --all; --worklist lists what each container still owes
  laru gate [--json] [--junit <file>] [--summary <file>]   the quality gates: the check's errors and each policy of laru.yaml (documento, hoja, cobertura, mutacion, vulnerabilidades, imagenes, secretos, inestables, visual, a11y, lcp, cls, inp, incompatibles, carga, slo, contratos, dast), each from what was last measured here, not measured said so; as a JUnit report and a Markdown summary (added to the file's end); exits 1 when one fails
  laru ci [--env <env> [--yes] [--base <commit>] [--evidence <dir>]] [--junit <file>] [--summary <file>] [--no-gates]   one command for a CI job: sync, map, and with --env the flows the change affects (since --base) played there, then the check and the gates (--no-gates: left to a laru gate after what the pipeline measures), each failure's evidence masked into --evidence for the job's artifact; a JUnit report and a Markdown summary ($GITHUB_STEP_SUMMARY); exits 1 on a failure
  laru ci init --github|--gitlab|--jenkins|--azure|--bitbucket [--env <env>] [--force]   the workspace's own pipeline (.github/workflows/laru.yml, .gitlab-ci.yml, Jenkinsfile, azure-pipelines.yml or bitbucket-pipelines.yml, never in a project): Node, this version of Laru, laru ci with the env its test plans name, what its documentation asks (contract and load tests, mutation, the images' audit, breaking changes) and laru gate
  laru ci status [--json]              the last run of each pipeline on GitHub or GitLab, read with your own gh or glab (installed and logged in); exits 1 when one failed
  laru ci local <repo> [--file <pipeline file>] [--job <id>]   run a pipeline on this machine before pushing: act for GitHub Actions, gitlab-ci-local for GitLab CI (when installed); its output as it goes; a job that deploys never runs here
  laru docs tree [--budget 2000]       containers with their coverage by stage
  laru docs todo                       what documenting the application still owes, by section
  laru docs trace [--json]             the traceability matrix: each acceptance criterion (Specs, modules) and use case, the flow and the code tests that prove it, and its last result
  laru docs release-notes [repo] [--since <tag>]   what each project's next version brings since its last tag: Specs done, ADRs accepted, commits by kind, the next semver
  laru docs contract-changes [--since <ref>]   what changed in the contracts since their last tag (contract pieces since the workspace's, or <ref> of its git; OpenAPI files since their project's), breaking or not; exits 1 on a breaking one
  laru spec ticket <sp:x>              a Spec's ticket (meta ticket: a URL, PROJ-123 or #123): its link, and its state read with your gh, glab, or jira (jira-cli, once set up); Linear only linked
  laru spec close <sp:x> [--yes] [--status Done]   close a Spec's GitHub or GitLab issue with your gh or glab, or move its Jira one to that status with your jira, commenting what proves it: only once the Spec is done, and only with --yes
  laru spec for [<ref>] [--repo r]     the Spec a ticket (key, URL, #123), a pull request's URL or a branch is about; by default, the branch the project's checkout is on
  laru pr body [<sp:x>] [--repo r]     a pull request's description from a Spec (by default, the one of the checkout's branch): goal, changes, criteria with their flows and last results, the impact of the current changes, their diff coverage, the evidence, and the line Spec: sp:x
  laru pr open [<sp:x>] [--repo r] [--yes]   open that pull request with your gh (gh pr create), or on GitLab its merge request with your glab (glab mr create), from the branch its checkout is on, and keep its URL in the Spec's meta pr: only with --yes
  laru pr status [<sp:x>]              the state of the Spec's pull request (its meta pr): open, closed or merged, its review and its merge, read with your gh or glab
  laru dora [--days 90] [--json]       the DORA metrics: deployment frequency, lead time for changes, change failure rate and time to restore, from tags, pipelines, fixes and postmortems
  laru docs shape <type>               the fields of a piece and a worked example
  laru docs write <file.json | ->      write a piece from fields (validated; errors never reach disk)
  laru docs verify <id>                the anchored code was reviewed: record it as current
  laru docs changes <id> [--budget n]  what changed in a piece's code since it was verified, as a pull request shows it
  laru docs new <type> "<title>" [--in <id>] [--kind k]   a piece with its title: its note says what it still owes
  laru docs move <id> <container id>   the piece changes container (its folder moves; ids stay)
  laru docs rename <id> <new slug>     the id changes, and every reference to it with it
  laru docs delete <id> [--contents]   the piece goes (a container only with what it holds); says what still names it
  laru docs migrate [--dry-run]        bring a workspace to this standard: old headings and statuses, production rows; loses nothing
  laru docs scaffold [--dry-run]       create the pieces the application lacks (architecture, stack, versioning, infrastructure, secrets, runbooks), started from the code
  laru docs note [id] [--json]         how complete each piece is (0–100) and what it still owes
  laru env init <name> --from <repo>:<compose file>[,<file>…] | --join <env>,<env> [--share <svc>=<svc>]   a joint env runs several projects together
  laru env init <name> --from-k8s <repo>:<folder>   an env of a project's Kubernetes manifests or Helm chart: its Deployments, Services and ConfigMaps run as a compose (images, ports, environment), read at each up; a Secret's values come from the vault
  laru env init <name> --url <address>   an env by URL: the app already running there (localhost, a QA, a public site); Laru opens it, records what the browser asks, the page's console and errors, and never runs or changes it
  laru env list | env status [env] [--json]
  laru up [env] [--hybrid a,b] [--services a,b] [--worktree] [--rebuild a,b|all [--yes]] [--force] [-v]   build what changed, start, wait until ready (--rebuild: those images again without the cache, only when a dependency fetched at build time changed; --force: skip the memory check)
  laru down [env] [--data] [--dry-run] [--caches]   stop the env: one of yours keeps its data for its next up (--data deletes it too); a flow's env is removed whole (by label)
  laru logs [service] [--env e] [-f] [--tail 100]
  laru start                           what a session starts with: the application and its modules, the envs, the flows, the working agreement, the rules and how each thing is done with Laru (an agent with no hooks runs it first)
  laru exec <service> [--env e] -- <command…>   a command inside the service's container, as Laru reaches Docker (never docker exec from your shell)
  laru run [--env e] --service <name> -- <command…>   run a hybrid service here with its values
  laru db [list | schema | query "<sql>"|- [--write] | conn | password] [--env e] [--service s]   list shows MongoDB too
  laru mongo [dbs] | collections <db> | find <db> <collection> [--filter json] [--sort json] [--projection json] [--limit n] [--skip n] | get <db> <collection> <id> | conn   read-only, masked
  laru redis [keys [pattern]] | get <key> | del <key> [--service s]   Redis/Valkey: keys, values by type with TTL (masked; 100 elements, 8 KB each, 64 KB of a string), delete
  laru snapshot [env] [--service s]     copy each Postgres of the env as «base»
  laru reset [env] [--service s]        put it back as it was at «base» (seconds)
  laru flow list | flow scaffold <flow:id>   the flows and their specs (docs/**/flows/<slug>/<slug>.spec.ts)
  laru flow env <flow> [--from fast|local] [--yes] | flow env <flow> --down | flow env <flow> status   a flow's own environment: a whole copy of fast or local with its scenario in and addresses of its own; work on that flow there (--yes: stop the env that does not fit beside it)
  laru test [flow…] [--env e] [--ephemeral] [--retries n] [--pw-trace] [--workers n] [--yes]   play flows and keep their evidence (no --env: one flow's own env f-<flow> when it is up, else the smallest env with every project they need; a flow that starts from a scenario on a persistent env says what applying it deletes and needs --yes)
  laru test load [env] [--plan tp:x] [--json]   the «Carga» rows of the test plans with k6 against an env that is up (an operation on its service, or a flow's last recorded journey replayed): p95, error rate and rps beside each row's budgets; exits 1 when one is over or failed
  laru impact [--json]                  what the working copies change: services, endpoints, contracts, conventions, flows and why
  laru security [svc:x] [--part p] [--json]  the application's security in one read: a summary (open findings, the gravest, what each test last found or how to run it), then every part; --part one alone (surface, libraries, reach, supply, zones, data, authz, injection, sessions, fuzz, zap, infra, findings, threats, missing)
  laru security authz <env> [--disposable] [--json]   every contract operation as nobody and as each identity of the env's scenario, against its «Auth»; it sends mutations, so a flow's env (f-<flow>) unless --disposable
  laru security inject <env> [--disposable] [--json]  each parameter the last runs show reaching a query, an outgoing URL or the answer, sent again with the payloads of where it goes; a flow's env (f-<flow>) unless --disposable
  laru security session <env> [--disposable] [--json]  forged, expired and signed-out tokens, the key that signs them among the code's secrets, and guessing passwords and codes; a flow's env (f-<flow>) unless --disposable
  laru security replay [key] [--in mod:x] [--json]     every vulnerability found that an abuse case can replay (authorization, injection, fuzzing, ZAP, sessions, red team, threats with no case) and how its case stands; with a key, its case written in «Seguridad» (docs/security/): a flow that fails while the app falls for it and passes once it refuses it
  laru security redteam [session] [--json]             the red-team rounds: each one's time and what worked, with its abuse case (an agent runs them over MCP: redteam_start, redteam_found, redteam_stop)
  laru security supply [--json]                        the supply chain on this machine: each library's licence (node_modules, package-lock, the local Maven repository) against policies.licencias, lockfiles with no hashes or fetching over http, names one letter from a well-known package
  laru security infra [--json]                         every project's Dockerfiles, Kubernetes, Helm and Terraform with Trivy's config checks (no network), and its compose files with Laru's: privileged, Docker's socket, the host's network, unpinned images, secrets written in them
  laru security hashes <env> [--json]                  what each secret column keeps (password, token, recovery code…): a few values read and judged, never shown; one kept as given or as a fast digest is a finding
  laru security chaos <env> [element] [--disposable] [--json]  each threat of denial of service (or the one on element): its piece taken down while the flows whose last run used it play again; a flow's env (f-<flow>) unless --disposable
  laru security zap <env> [--disposable] [--json]      OWASP ZAP in a pinned container on the env's network: every contract operation's request, its inputs attacked (injections, traversal, command execution…) with a flow's session; a flow's env (f-<flow>) unless --disposable
  laru security fuzz <env> [--disposable] [--json]     each contract operation with one input changed at a time (wrong type, null, too long, extreme, a field it does not declare); a flow's env (f-<flow>) unless --disposable
  laru test --affected [--no-cache]     run only the flows the change affects (built from the working copy)
  laru test contracts [env] [--contract ctr:x]   each operation of the contracts sent to its service in the env (its path and body from its example): the status, content type and fields it answers against what the contract declares; one lacking data is skipped with why. Kept as JUnit (the contract level of test plans); exits 1 when one breaks its contract
  laru infra cost                      what the repos' Terraform costs a month, per resource, by your own infracost (it sends infracost's pricing API each resource's type, size and region, not your code); the infrastructure piece shows it
  laru deps audit                      the known vulnerabilities of every service's libraries: OSV's database, downloaded and matched on this machine (nothing of yours leaves it); exits 1 when one has any
  laru images audit [env] [--service svc:x]   the known vulnerabilities of the images Laru built for the envs (every env without one), by Trivy in a container of Laru's: its public database comes in, nothing of the image goes out; exits 1 when one has a critical one or could not be scanned
  laru sbom <svc:x|repo:x> [--out file]   the SBOM of a service or a project in CycloneDX 1.5 JSON: its libraries at the version their lockfile resolved, in every language, and its base image
  laru deps audit --resolve            first has each Maven and Gradle service's own tool resolve its whole tree (into Laru's state), so what its libraries bring is checked too
  laru tests diff-coverage <repo> [--base <commit>]   how much of the lines you changed since the reference its tests run; exits 1 under the minimum (policies.cobertura, 80 %)
  laru tests mutation <repo> [--base <commit> | --since-verified]   mutation testing of what you changed since the reference (or since the commit laru.lock verified), with each ecosystem's own tool (Stryker, PIT, Stryker.NET, mutmut, Infection, cargo-mutants, gremlins or go-mutesting, mutant): the score and each mutant your tests let live; exits 1 under the minimum (policies.mutacion)
  laru tests coverage <repo>           every test of a project with coverage (JaCoCo for Maven and Gradle, Vitest's or Jest's own): what its tests run of its code
  laru tests run <repo:path>…          a project's own tests in any language (JUnit, Vitest, Jest, pytest, go test, dotnet test, RSpec, PHPUnit, cargo test) as Laru runs them: its tool, the JDK it asks for; how each case went
  laru test --failed [--worktree]       play again the flows whose last result failed unexpectedly (known deviations, // app:, are green); with --affected: both, built from the working copy
  laru findings [--json] | findings accept <key> --reason "…" --owner "<team>" --until YYYY-MM-DD
  laru hook pre-edit|post-edit|pre-bash|stop   Claude Code hooks (JSON on stdin)
  laru calibrate [--runs 3]             measure the video clock against the trace clock (ffmpeg)
  laru behavior show|diff|approve <flow> [--run id | --runs a,b | --last n]   a flow's approved behavior (behavior.yaml), a run's drift from it and from its approved screenshots (visual/), or approve a run's
  laru fidelity [env]                   how much the env looks like production: each participant against what the repos say production runs
  laru scenario [list] | apply <scn:x> [--env e] [--yes] | provision <scn:x> [--env e] [--yes]   named states of the system: applied in seconds from snapshots, or by playing their setup again (a persistent env says what it would delete and needs --yes)
  laru scenario synth <ds:x|schema.table> [--rows n] [--seed s] [--dialect postgres|mysql|mssql|oracle]   made-up rows for a store's tables (or one table and those it references) from the DDL the repos have, as INSERTs: by column type and name, the same for the same seed, parents first, no key repeated; saved as <slug>.<store>.sql beside a scenario.md, provisioning plays it before its setup
  laru session start [--env e] [--title t] [--scenario scn:x [--yes]] [--browser | --phone ios|android|<name>] | mark <id> "<what you do>" | show <id> [--since ms] | stop <id>   use the app yourself while the whole system's trace is read live; stop keeps it as a run
  laru session to-flow <id> --in <mod:x|proc:y> [--title t]   the session as the draft of a flow there: flow.md and its spec, checked
  laru session to-scenario <id> --in <mod:x|app:y> [--title t]  the session as the draft of a scenario there: scenario.md and its setup
  laru session browser <id>             the session's own browser: installed Chrome with no window, shown in «En vivo» (video and your actions, never what you type), until the session is saved
  laru runs [list] | show <id> [--flow f] [--step n | --exchange id] | cancel <id> | compare <a> <b>
  laru runs share [flow…]              the last pass of each flow to evidence/, the folder git shares with the team
  laru fault [list] | set <service> [--latency ms] [--status n] [--abort] [--timeout] [--code n] [--p 0.2] [--from svc] | clear | save   (a mail or SMS sink: --method is the stage CONNECT|AUTH|MAIL|RCPT|DATA|DELIVERY|POST, --path the recipient)
  laru mail [list [--kind mail|sms] [--q "de:x asunto:y"]] | status | read <id> [--part text|html|source|headers] | wait [--to x] [--within s] | clear [id…] [--yes] | enable [env] [--as name] [--yes]   what the env's mail and SMS sinks received; nothing leaves the machine
  laru sms status <id> sent|delivered|undelivered|failed [--code 30003] | reply <from> <text…>   mark an SMS the sink kept, or answer it from a phone (both stay inside the env)
  laru mock [list] | mock <service> <contract|record|simulate|spy|script>
  laru queue [topics] | peek <topic> | publish <topic> [--key k]   Kafka: topics, lag, recent messages
  laru queue --broker rabbitmq [topics] | peek <queue> [--reorder] | publish <routing key> [--exchange x]   RabbitMQ: queues, bindings, a get that puts back (marked redelivered; a quorum queue puts them at its end, so the order changes: --reorder)
  laru storage [ls [bucket[/prefix]]] | cat <bucket/key>         MinIO/S3 objects
  laru vars [list] [--env e] [--json]   keys, the level that wins, who reads them; missing values
  laru vars set <KEY> [--level app|env|service|flows|personal] [--env e] [--service s] [--secret]   value on stdin
  laru vars unset|reveal <KEY> …  |  vars import <repo>:<file> [--env e]
  laru vault key [export | import]      move the vault key to another machine (stdin/stdout)
  laru where [--json] [--run <id>]     where this workspace keeps each thing on this machine, with sizes
  laru prune [runs] [snapshots] [images] [shadow] [--dry-run]   retention now: what goes is listed first with --dry-run
  laru videos optimize [--dry-run]      encode again the videos of the runs and evidence/ kept before as new ones are (H.264, about a fifth of the bytes, every frame at its instant); the bytes before → after of each
  laru doctor [--fix]                  what this machine needs (Docker, WSL2, the vault key); --fix sets up Docker Engine in Linux and WSL2 so it answers (each sudo command shown first)
  laru mcp                             MCP server over stdio, for Claude Code
  laru serve [--port 4100] [--quiet] | serve --stop   one service for every workspace, on 127.0.0.1 only; open it at the address it prints (its token signs this browser in)
  laru serve --monitor [--minutes 15]   monitoring mode, only for diagnosing a slow Laru: the service measures itself (requests by route, event loop stalls, the processes it starts, memory, a CPU profile, the page's long tasks, its errors and its output, masked) and writes a report to ~/.laru/monitor/ when its minutes are up (240 at most) or it is stopped; it starts only with a new service, and every page shows it while it lasts
  laru open [--browser]                open Laru in its desktop app, on this workspace (the default when the app is installed); --browser: start the service if needed and print the address for a browser
`;

type Out = { log: (s: string) => void; err: (s: string) => void };
const stdio: Out = { log: (s) => process.stdout.write(s + '\n'), err: (s) => process.stderr.write(s + '\n') };

export async function run(argv: string[], io: Out = stdio, cwd = process.cwd()): Promise<number> {
  const { values: o, positionals: [cmd, ...args] } = parseArgs({
    args: argv, allowPositionals: true, strict: false,
    options: {
      app: { type: 'string' }, title: { type: 'string' }, 'docs-language': { type: 'string' }, name: { type: 'string' }, branch: { type: 'string' },
      role: { type: 'string' }, port: { type: 'string' }, workspace: { type: 'string', short: 'C' }, budget: { type: 'string' }, depth: { type: 'string' }, json: { type: 'boolean' }, 'no-fetch': { type: 'boolean' }, help: { type: 'boolean', short: 'h' },
      worklist: { type: 'boolean' }, from: { type: 'string' }, 'from-k8s': { type: 'string' }, status: { type: 'string' }, hybrid: { type: 'string' }, rebuild: { type: 'string' }, services: { type: 'string' }, worktree: { type: 'boolean' }, verbose: { type: 'boolean', short: 'v' },
      'dry-run': { type: 'boolean' }, contents: { type: 'boolean' }, fix: { type: 'boolean' }, caches: { type: 'boolean' }, data: { type: 'boolean' }, env: { type: 'string' }, service: { type: 'string' }, follow: { type: 'boolean', short: 'f' }, tail: { type: 'string' }, level: { type: 'string' }, secret: { type: 'boolean' }, write: { type: 'boolean' }, limit: { type: 'string' }, ephemeral: { type: 'boolean' }, retries: { type: 'string' }, 'pw-trace': { type: 'boolean' }, run: { type: 'string' },
      flow: { type: 'string' }, last: { type: 'string' }, step: { type: 'string' }, exchange: { type: 'string' }, affected: { type: 'boolean' }, failed: { type: 'boolean' }, workers: { type: 'string' }, runs: { type: 'string' }, key: { type: 'string' }, recursive: { type: 'boolean' }, latency: { type: 'string' }, abort: { type: 'boolean' }, timeout: { type: 'boolean' }, bandwidth: { type: 'string' }, 'slow-after': { type: 'string' }, p: { type: 'string' }, path: { type: 'string' }, method: { type: 'string' }, 'no-cache': { type: 'boolean' }, reason: { type: 'string' }, owner: { type: 'string' }, until: { type: 'string' }, reorder: { type: 'boolean' },
      filter: { type: 'string' }, sort: { type: 'string' }, projection: { type: 'string' }, skip: { type: 'string' }, broker: { type: 'string' },
      kind: { type: 'string' }, q: { type: 'string' }, part: { type: 'string' }, to: { type: 'string' }, as: { type: 'string' }, code: { type: 'string' }, within: { type: 'string' }, join: { type: 'string' }, share: { type: 'string' }, ignore: { type: 'string' },
      rows: { type: 'string' }, seed: { type: 'string' }, dialect: { type: 'string' },
      for: { type: 'string' }, since: { type: 'string' }, base: { type: 'string' }, junit: { type: 'string' }, summary: { type: 'string' }, evidence: { type: 'string' }, url: { type: 'string' }, browser: { type: 'boolean' }, phone: { type: 'string' }, in: { type: 'string' }, scenario: { type: 'string' }, contract: { type: 'string' }, ws: { type: 'string' }, force: { type: 'boolean' }, stop: { type: 'boolean' }, quiet: { type: 'boolean' }, token: { type: 'boolean' }, yes: { type: 'boolean' },
      plan: { type: 'string' },
      file: { type: 'string' }, job: { type: 'string' },
      out: { type: 'string' }, repo: { type: 'string' }, days: { type: 'string' },
      monitor: { type: 'boolean' }, minutes: { type: 'string' },
    },
  });
  const rootOf = () => resolveRoot({ dir: o.workspace ? String(o.workspace) : undefined, ws: o.ws as string | undefined, env: envOf('WORKSPACE'), cwd });
  const ws = (): Workspace => {
    const root = rootOf();
    void register(root).catch(() => undefined); // a workspace any command reaches is known to the service (no write when it is)
    return withEvidence(loadWorkspace(root));
  };
  try {
    // `laru <command> --help`: the usage lines of that command.
    if (o.help && cmd && cmd !== 'help') { const lines = HELP.split('\n').filter((l) => l.trim().startsWith(`laru ${cmd}`)); io.log(lines.length ? lines.join('\n') : HELP); return 0; }
    switch (cmd) {
      case undefined: case 'help': io.log(HELP); return 0;
      case 'init': {
        if (!o.app) { io.err('laru init needs --app <id>'); return 2; }
        const w = initWorkspace(args[0] ?? cwd, { app: String(o.app), title: o.title as string, docsLanguage: o['docs-language'] as string });
        const reg = await register(w.root);
        io.log(`Workspace "${w.app}" ready at ${w.root}. Next: laru repo add <url|folder>`);
        if (reg.twin) io.err(twinWarning(reg.twin, idOf(w.root)));
        return 0;
      }
      case 'workspace': {
        const sub = args[0] ?? 'list';
        if (sub === 'list') {
          const all = loadRegistry();
          if (o.json) { io.log(JSON.stringify(all.map((x) => ({ ...x, id: idOf(x.root, all), exists: isWorkspace(x.root) })), null, 2)); return 0; }
          if (!all.length) { io.log('No workspaces yet: laru init --app <id>, or laru workspace add <dir>'); return 0; }
          for (const x of all) io.log(`${(idOf(x.root, all) ?? '?').padEnd(20)} ${x.root}${isWorkspace(x.root) ? '' : '  (not found)'}`);
          return 0;
        }
        if (sub === 'add' && args[1]) {
          const root = resolve(cwd, args[1]);
          loadWorkspace(root); // a folder without a valid laru.yaml is refused, naming the field
          const reg = await register(root);
          io.log(`${reg.added ? 'Added' : 'Already known:'} ${idOf(root)} (${root})`);
          if (reg.twin) io.err(twinWarning(reg.twin, idOf(root)));
          return 0;
        }
        if (sub === 'remove' && args[1]) {
          const root = loadRegistry().find((x) => x.id === args[1])?.root ?? realRoot(resolve(cwd, args[1]));
          if (!loadRegistry().some((x) => x.root === root)) { io.err(`${args[1]} is not a registered workspace`); return 1; }
          await unregister(root);
          io.log(`Removed ${root} from the list; no file was deleted.`);
          return 0;
        }
        io.err('usage: laru workspace [list] | add <dir> | remove <dir|id>'); return 2;
      }
      case 'repo': {
        const w = ws();
        if (args[0] === 'add' && args[1]) {
          const ignore = typeof o.ignore === 'string' ? o.ignore.split(',').map((x) => x.trim()).filter(Boolean) : undefined;
          const r = await addRepo(w, args[1], { name: o.name as string, branch: o.branch as string, role: o.role as RepoRole, title: o.title as string | undefined, ignore });
          writeAgentFiles(w);
          io.log(r.source === 'folder'
            ? `Added ${r.name}, a folder project (${r.role}): ${w.checkouts[r.name]}. Laru only reads it. Next: laru map`
            : `Added ${r.name} (${r.url}, branch ${r.branch}, ${r.role}). Checkout: ${w.checkouts[r.name]}`);
          return 0;
        }
        if (args[0] === 'link' && args[1] && args[2]) { await linkRepo(w, args[1], args[2]); writeAgentFiles(w); io.log(`${args[1]} → ${w.checkouts[args[1]]}`); return 0; }
        if (args[0] === 'list') return printStatus(io, await Promise.all(w.repos.map((r) => repoStatus(w, r))), Boolean(o.json));
        io.err('usage: laru repo add <url|folder> | repo link <name> <folder> | repo list'); return 2;
      }
      case 'sync': { const w = ws(); const st = await syncRepos(w, { fetch: !o['no-fetch'] }); writeAgentFiles(w); return printStatus(io, st, Boolean(o.json)); }
      case 'status': { const w = ws(); return printStatus(io, await Promise.all(w.repos.map((r) => repoStatus(w, r))), Boolean(o.json)); }
      case 'map': {
        const w = ws();
        const { map, stats, ms } = await refreshMap(w);
        if (o.json) { io.log(JSON.stringify({ stats, ms, nodes: map.nodes.length, facts: map.facts.length })); return 0; }
        for (const s of stats) io.log(`${s.repo.padEnd(18)} ${s.commit.slice(0, 7)}  ${s.files} files, ${s.read} read, ${s.reused} reused  ${s.ms} ms`);
        const count = (t: string) => map.nodes.filter((n) => n.type === t).length;
        io.log(`\n${count('service')} services, ${count('endpoint')} endpoints, ${count('table')} tables, ${count('topic')} topics, ${count('env-var')} env vars, ${count('datastore')} data stores, ${count('external')} externals. ${map.facts.length} facts in ${ms} ms.`);
        return 0;
      }
      case 'infra': {
        if (args[0] !== 'cost') { io.err('usage: laru infra cost   what the repos\' Terraform costs a month, by infracost'); return 2; }
        const c = await infraCost(ws());
        for (const r of [...c.resources].sort((a, b) => (b.monthly ?? -1) - (a.monthly ?? -1))) io.log(`  ${(r.monthly === null ? 'by usage' : `${r.monthly.toFixed(2)} ${c.currency}`).padStart(14)}  ${r.name}  ${r.repo}:${r.dir}`);
        for (const f of c.failed) io.err(`${f.repo}: infracost could not price it: ${f.error}`);
        io.log(`${c.total.toFixed(2)} ${c.currency} a month in all, by infracost; the infrastructure piece shows it`);
        return c.failed.length ? 1 : 0;
      }
      case 'deps': {
        if (args[0] !== 'audit') { io.err('usage: laru deps audit [--resolve]   the known vulnerabilities of every service\'s libraries'); return 2; }
        const w = ws(), a = await auditWorkspace(w, loadGraph(w), o.resolve ? { resolve: true } : {});
        io.log(`OSV, as of ${Object.entries(a.db).map(([e, d]) => `${e} ${d.slice(0, 10)}`).join(', ') || 'nothing to check'}`);
        for (const l of auditLines(a)) io.log(l);
        return Object.values(a.services).some((x) => x.packages.length) ? 1 : 0;
      }
      case 'sbom': {
        if (!args[0]) { io.err('usage: laru sbom <svc:x|repo:x> [--out file]   the CycloneDX 1.5 SBOM of a service or a project'); return 2; }
        const w = ws(), bom = sbom(w, loadGraph(w), args[0], { tool: VERSION }), text = JSON.stringify(bom, null, 2);
        if (typeof o.out !== 'string') { io.log(text); return 0; }
        writeFileSync(resolve(cwd, o.out), `${text}\n`);
        io.log(`${o.out}: CycloneDX 1.5 of ${args[0]}, ${bom.components.length} components`);
        return 0;
      }
      case 'tests': {
        if (args[0] === 'diff-coverage') {
          if (!args[1]) { io.err('usage: laru tests diff-coverage <repo> [--base <commit>]   how much of what you changed its tests run'); return 2; }
          const d = await diffCoverage(ws(), args[1], typeof o.base === 'string' ? o.base : undefined);
          io.log(d.lines.total ? `${pct(d.lines)}% of the ${d.lines.total} changed lines its tests run (minimum ${d.minimum}%), since ${d.base.slice(0, 7)}${d.stale ? '; the newest report is older than the change: measure it again (laru tests coverage)' : ''}` : `No changed line any coverage report counts, since ${d.base.slice(0, 7)}`);
          for (const f of d.files.filter((x) => x.uncovered.length)) io.log(`- ${f.file}: lines ${f.uncovered.join(', ')} did not run`);
          for (const f of d.unmeasured) io.log(`- ${f}: no coverage report counts it`);
          return d.below ? 1 : 0;
        }
        if (args[0] === 'mutation') {
          if (!args[1]) { io.err('usage: laru tests mutation <repo> [--base <commit> | --since-verified]   mutation testing of what you changed'); return 2; }
          const w = ws(), verified = o['since-verified'] ? w.lock[args[1]] : undefined;
          // a CI job's clone is at the commit its map read: what it changes is what laru.lock has not verified yet
          if (o['since-verified'] && !verified) { io.err(`laru.lock has no verified commit of ${args[1]}: laru verify`); return 1; }
          const m = await planMutation(w, args[1], verified ?? (typeof o.base === 'string' ? o.base : undefined));
          for (const s of m.skipped) io.err(`${s.name}: ${s.why}`);
          if (m.unplanned.length) io.err(`Not mutated: ${m.unplanned.join(', ')}: no build of ${args[1]} in a language Laru mutates holds ${m.unplanned.length > 1 ? 'them' : 'it'}`);
          if (!m.plans.length) { if (!m.skipped.length && !m.unplanned.length) io.log(`No code of ${args[1]} changed since ${m.base.slice(0, 7)}: nothing to mutate`); return m.skipped.length ? 1 : 0; }
          // a build Laru could not mutate fails it, as one that left no report
          let ok = !m.skipped.length;
          for (const p of m.plans) {
            const errors = firstErrors();
            const code = await runPlan(p, (l) => { errors.push(l); if (o.verbose) io.log(l); });
            // a tool that ends with 1 because mutants lived has done its work: it is its report that says
            if (!recordMutation(w, p)) { ok = false; io.err(`${p.name} with ${p.tool}: it ended with ${code} and left no report`); for (const l of errors.lines) io.err(`  ${l}`); }
          }
          const r = repoMutation(w, args[1]);
          for (const l of mutationLines(r)) io.log(l);
          return ok && !r.below ? 0 : 1;
        }
        if (args[0] === 'coverage') {
          if (!args[1]) { io.err('usage: laru tests coverage <repo>   every test of a project, with coverage'); return 2; }
          const w = ws(), { plans, skipped } = coveragePlan(w, args[1]);
          for (const s of skipped) io.err(`${s.name}: ${s.why}`);
          if (!plans.length) { io.err(`no build of ${args[1]} has tests Laru can run with coverage (Maven, Gradle, Vitest or Jest)`); return 1; }
          let ok = true;
          for (const p of plans) {
            const errors = firstErrors();
            const code = await runPlan(p, (l) => { errors.push(l); if (o.verbose) io.log(l); });
            if (code) { ok = false; io.err(`${p.name} with ${p.tool}: it ended with ${code}`); for (const l of errors.lines) io.err(`  ${l}`); }
          }
          const r = appCoverage(w, args[1]).repos[0];
          for (const l of r ? coverageLines(r) : []) io.log(l);
          return ok ? 0 : 1;
        }
        if (args[0] !== 'run' || args.length < 2) { io.err('usage: laru tests run <repo:path> [...]   a project\'s own tests, as Laru runs them'); return 2; }
        const r = await runTests(ws(), args.slice(1), o.verbose ? (l) => io.log(l) : undefined);
        (r.ok ? io.log : io.err)(r.text);
        return r.ok ? 0 : 1;
      }
      case 'ci': {
        if (args[0] === 'status') {
          const out = await ciStatus(ws()), failed = out.some((r) => r.pipelines.some((p) => p.last?.state === 'failed'));
          if (o.json) { io.log(JSON.stringify(out, null, 2)); return failed ? 1 : 0; }
          if (!out.length) io.log('No repo has a pipeline Laru reads');
          for (const r of out) {
            io.log(`${r.repo}${r.forge ? ` (${r.forge === 'github' ? 'GitHub' : 'GitLab'})` : ''}${r.skipped ? `: ${r.skipped.why}` : ''}`);
            for (const p of r.pipelines) io.log(`- ${p.name === p.file ? p.file : `${p.name} (${p.file})`}: ${p.last ? `${p.last.state} on ${p.last.branch}, ${p.last.at}${p.last.url ? `  ${p.last.url}` : ''}` : 'no run yet'}`);
          }
          return failed ? 1 : 0;
        }
        if (args[0] === 'local' && args[1]) {
          const { plan, skipped } = ciLocalPlan(ws(), args[1], { ...(typeof o.file === 'string' ? { file: o.file } : {}), ...(typeof o.job === 'string' ? { job: o.job } : {}) });
          if (!plan) { io.err(skipped!.why); return 1; }
          const code = await runPlan(plan, io.log);
          (code ? io.err : io.log)(`${plan.name} with ${plan.tool}: ${code ? `it ended with ${code}` : 'it passed'}`);
          return code ? 1 : 0;
        }
        return ciCommand(cmd, args, o, ws, io, cwd);
      }
      case 'spec': case 'pr': {
        const usage = cmd === 'spec' ? 'usage: laru spec ticket <sp:x> | spec close <sp:x> [--yes] [--status s] | spec for [<ref>] [--repo r]' : 'usage: laru pr body [<sp:x>] [--repo r] | pr open [<sp:x>] [--repo r] [--yes] | pr status [<sp:x>]';
        const w = ws(), k = loadKnowledge(w);
        let repo = typeof o.repo === 'string' ? o.repo : undefined, p = k.byId.get(args[1] ?? '');
        if (!(cmd === 'spec' ? ['ticket', 'close', 'for'] : ['body', 'open', 'status']).includes(args[0])) { io.err(usage); return 2; }
        // with no Spec named: the one of the branch the project's checkout is on
        const at = (cmd === 'pr' || args[0] === 'for') && !args[1] ? await branchSpec(w, k, { repo, cwd }) : undefined;
        if (args[0] === 'for') {
          const sp = at ? at.spec : specFor(w, k, args[1], repo) ?? await specForPr(w, k, args[1]);
          if (!sp) { io.err(`no Spec for ${at ? `the branch ${at.branch} of ${at.repo}` : args[1]}: a Spec names its ticket in its meta ticket and its pull request in its meta pr; a branch names its ticket's key, its issue's number or the Spec's slug`); return 1; }
          io.log(`${sp.id}  ${sp.title}`);
          return 0;
        }
        if (at) {
          if (!at.spec) { io.err(`no Spec for the branch ${at.branch} of ${at.repo}: name one\n${usage}`); return 2; }
          p = at.spec; repo ??= at.repo;
        }
        if (p?.type !== 'specification') { io.err(p || !args[1] ? usage : `no Spec ${args[1]}\n${usage}`); return 2; }
        return await specCommand(io, w, k, p, args[0], { repo, yes: Boolean(o.yes), status: typeof o.status === 'string' ? o.status : undefined });
      }
      case 'dora': {
        const w = ws(), d = await dora(w, loadKnowledge(w), { days: o.days ? Number(o.days) : undefined });
        io.log(o.json ? JSON.stringify(d, null, 2) : doraLines(d).join('\n'));
        return 0;
      }
      case 'verify': {
        const w = ws(); const g = loadGraph(w); const lock = await verify(w, g.map);
        for (const [r, c] of Object.entries(lock)) io.log(`${r.padEnd(18)} verified at ${c.slice(0, 7)}`);
        return 0;
      }
      case 'tree': { const w = ws(); io.log(tree(loadGraph(w), Number(o.depth ?? 2), w)); return 0; }
      case 'rules': {
        const w = ws();
        const none = 'No instructions yet: write how you want the agent to work here in your working agreement («Cómo se trabaja», its «Instrucciones para el agente»).';
        if (typeof o.for === 'string') { const due = rulesForText(w, o.for); io.log(due.length ? due.map((p) => ruleText(w, p)).join('\n\n') : `None of the person's instructions is about «${o.for}»: do it through Laru's tools.`); return 0; }
        if (!args[0]) { const all = instructions(w); io.log(all.length ? all.map((p) => ruleText(w, p)).join('\n\n') : none); return 0; }
        if (!MOMENTS.some((m) => m.key === args[0])) { io.err(`usage: laru rules [${MOMENTS.map((m) => m.key).join('|')}] | rules --for "<task>"`); return 2; }
        const due = rulesFor(w, [args[0] as Moment]);
        io.log(due.length ? due.map((p) => ruleText(w, p)).join('\n\n') : `None of the person's instructions is about a ${args[0]}: follow the repository's own conventions.`);
        return 0;
      }
      case 'context': { if (!args[0]) { io.err('usage: laru context <target>'); return 2; } const w = ws(); io.log(context(loadGraph(w), w, args.join(' '), Number(o.budget ?? 2000))); return 0; }
      case 'ask': { if (!args[0]) { io.err('usage: laru ask "<question>"'); return 2; } const w = ws(); io.log(ask(loadGraph(w), args.join(' '), Number(o.budget ?? 2000), loadKnowledge(w))); return 0; }
      case 'path': { if (args.length < 2) { io.err('usage: laru path <from> <to>'); return 2; } const w = ws(); io.log(path(loadGraph(w), w, args[0], args[1])); return 0; }
      case 'check': {
        const w = ws();
        let g = null; try { g = loadGraph(w); } catch { /* no map yet: references to code are checked without it */ }
        const r = await checkWorkspace(w, g);
        if (o.json) { io.log(JSON.stringify(r, null, 2)); return r.issues.some((i) => i.level === 'error') ? 1 : 0; }
        if (o.worklist) {
          const k = loadKnowledge(w); const memo = new Map();
          for (const p of k.pieces.filter((x) => isContainer(x.type))) {
            const n = sheetNote(w, k, g, p, undefined, memo);
            if (!n.owed.length) continue;
            io.log(`${p.id}  document ${n.doc}, sheet ${n.sheet ?? '-'}`);
            for (const i of n.owed) io.log(`  ${i.kind === 'structure' ? 'structure' : 'contrast '}  ${owedLine(i)}`);
          }
          return 0;
        }
        const d = checkDigest(r, o.all ? Infinity : 50);
        for (const [block, title] of [['structure', 'Structure'], ['contrast', 'Contrast'], ['policy', 'Policies']] as const) {
          const total = r.issues.filter((i) => i.block === block).length;
          if (block === 'policy' && !w.policies) continue;
          io.log(`\n== ${title}${total ? ` (${total})` : ''}`);
          for (const i of d.issues.filter((x) => x.block === block)) io.log(`${i.level === 'error' ? 'error' : 'warn '}  ${i.path}  ${i.at}  ${i.message}`);
        }
        if (d.omitted?.issues) io.log(`\n… ${d.omitted.issues} more not shown (${Object.entries(d.omitted.kinds).sort((a, b) => b[1] - a[1]).map(([k, n]) => `${n} ${k}`).join(', ')}): --all prints them, --json gives them whole.`);
        const named = o.all ? r.stale : r.stale.slice(0, 10);
        const stale = r.stale.length ? `, ${r.stale.length} stale: ${named.join(', ')}${r.stale.length > named.length ? ` and ${r.stale.length - named.length} more` : ''}` : '';
        io.log(`\n${r.pieces} pieces, ${d.errors} errors, ${d.warnings} warnings${stale}.`);
        return d.errors ? 1 : 0;
      }
      case 'docs': {
        const w = ws();
        let g = null; try { g = loadGraph(w); } catch { /* the map is optional for writing */ }
        if (args[0] === 'tree') { io.log(docsTree(w, g, Number(o.budget ?? 2000))); return 0; }
        if (args[0] === 'todo') { io.log(todoOf(await checkWorkspace(w, g), g, loadKnowledge(w))); return 0; }
        if (args[0] === 'trace') {
          const rows = traceability(w, loadKnowledge(w));
          if (o.json) { io.log(JSON.stringify(rows, null, 2)); return 0; }
          if (!rows.length) { io.log('No acceptance criterion nor use case written yet: a Spec and a module write them, each with the flow that proves it.'); return 0; }
          for (const r of rows) io.log(traceLine(r));
          io.log(`\n${traceSummary(rows, 0)[0].slice(2)}.`);
          return 0;
        }
        if (args[0] === 'release-notes') {
          const k = loadKnowledge(w), repos = args[1] ? [args[1]] : w.repos.filter((r) => r.source === 'git').map((r) => r.name);
          for (const r of repos) io.log(releaseNotesMd(await releaseNotes(w, k, r, typeof o.since === 'string' ? o.since : undefined), w.docsLanguage === 'es' ? 'es' : 'en'));
          return 0;
        }
        if (args[0] === 'contract-changes') {
          const ds = contractChanges(w, loadKnowledge(w), typeof o.since === 'string' ? o.since : undefined);
          for (const d of ds) io.log([`${d.id} (since ${d.since})`, ...d.changes.map((c) => `  ${c.breaking ? 'BREAKING' : 'compatible'}: ${changeText(c)}`)].join('\n'));
          if (!ds.length) io.log('No contract changed since its last version.');
          return ds.some((d) => d.changes.some((c) => c.breaking)) ? 1 : 0;
        }
        if (args[0] === 'shape') {
          const shape = PIECE_TYPES.includes(args[1] as PieceType) ? knowledgeShape(w, args[1] as PieceType) : null;
          if (!shape) { io.err(`types are ${PIECE_TYPES.join(', ')}`); return 2; }
          io.log(JSON.stringify(shape, null, 2)); return 0;
        }
        if (args[0] === 'write' && args[1]) {
          const input = JSON.parse(args[1] === '-' ? readFileSync(0, 'utf8') : readFileSync(args[1], 'utf8')) as WriteInput | WriteInput[];
          const list = Array.isArray(input) ? input : [input];
          const batch = list.map((x) => x.id ?? '').filter(Boolean);
          let failed = 0;
          for (const piece of list) {
            // the agent's way to write without MCP: as strict as knowledge_write
            const r = knowledgeWrite(w, piece, g, { batch, strict: true });
            // each warning with where and why: a count alone left the agent guessing what to fix
            if (r.ok) { io.log(`wrote ${r.id} → ${r.path}${r.issues.length ? `  (${r.issues.length} warnings)` : ''}`); for (const x of r.superseded ?? []) io.log(`  ${x} is superseded`); for (const i of r.issues) io.log(`  ${i.at}: ${i.message}`); }
            else { failed++; io.err(`${r.id || piece.title}: not written`); for (const i of r.issues.filter((x) => x.level === 'error')) io.err(`  ${i.at}: ${i.message}`); }
          }
          return failed ? 1 : 0;
        }
        if (args[0] === 'changes' && args[1]) {
          const p = loadKnowledge(w).byId.get(args[1]);
          if (!p) { io.err(`no piece ${args[1]}`); return 1; }
          io.log(reviewText(await codeReview(w, p), Number(o.budget ?? 6000)));
          return 0;
        }
        if (args[0] === 'verify' && args[1]) { const r = verifyPiece(w, args[1]); if (!r.ok) { io.err(r.issues[0].message); return 1; } io.log(`${r.id} verified against the code as it is now`); return 0; }
        if (args[0] === 'new' && args[1] && args[2]) {
          if (!PIECE_TYPES.includes(args[1] as PieceType)) { io.err(`types are ${PIECE_TYPES.join(', ')}`); return 2; }
          const r = newPiece(w, g, { type: args[1] as PieceType, title: args.slice(2).join(' '), in: o.in as string | undefined, kind: o.kind as string | undefined });
          if (!r.ok) { for (const i of r.issues.filter((x) => x.level === 'error')) io.err(`${i.at}: ${i.message}`); return 1; }
          const note = documentNote(loadKnowledge(w).byId.get(r.id)!, g ? { endpoint: endpointIn(g) } : {});
          io.log(`${r.id} → ${r.path}  (note ${note.score}; owes: ${note.owed.map((x) => x.at).join(', ') || 'nothing'})`); return 0;
        }
        if (args[0] === 'move' && args[1] && args[2]) { const r = movePiece(w, args[1], args[2]); if (!r.ok) { io.err(r.issues[0].message); return 1; } io.log(`${r.id} → ${r.path}`); return 0; }
        if (args[0] === 'delete' && args[1]) {
          const r = deletePiece(w, args[1], { contents: Boolean(o.contents), dryRun: Boolean(o['dry-run']) });
          if (!r.ok) { io.err(r.issues[0].message); return 1; }
          io.log(`${o['dry-run'] ? 'would delete' : 'deleted'} ${r.removed!.join(', ')} → ${r.path}`);
          for (const n of r.named ?? []) io.log(`  ${n} still names it: update it`);
          return 0;
        }
        if (args[0] === 'rename' && args[1] && args[2]) { const r = renamePiece(w, args[1], args[2]); if (!r.ok) { io.err(r.issues[0].message); return 1; } io.log(`${args[1]} → ${r.id}  (${r.rewritten} files rewritten)`); return 0; }
        if (args[0] === 'migrate') {
          const r = migrateWorkspace(w, { dryRun: Boolean(o['dry-run']) });
          io.log(`${o['dry-run'] ? 'would rewrite' : 'rewrote'} ${r.rewritten.length} pieces, ${r.created.length} created, ${r.removed.length} removed${r.kept.length ? `, ${r.kept.length} kept` : ''}`);
          for (const x of r.created) io.log(`  + ${x}`);
          for (const x of r.removed) io.log(`  - ${x}`);
          for (const x of r.kept) io.log(`  = ${x}`);
          if (r.lost.length) { io.err(`NOT applied: ${r.lost.length} lines would be lost`); for (const x of r.lost) io.err(`  ${x}`); return 1; }
          return 0;
        }
        if (args[0] === 'scaffold') {
          const { listEnvs } = await import('@laru/runtime');
          const list = scaffoldPieces(w, loadKnowledge(w), g, listEnvs(w));
          if (!list.length) { io.log('Nothing to scaffold: the application already has its pieces.'); return 0; }
          let failed = 0;
          for (const piece of list) {
            const r = o['dry-run'] ? { ok: true, id: piece.title, path: '(dry run)', issues: [] as Array<{ level: string; at: string; message: string }> } : knowledgeWrite(w, piece, g);
            if (r.ok) io.log(`${o['dry-run'] ? 'would create' : 'created'} ${piece.type} ${r.id} → ${r.path}`);
            else { failed++; io.err(`${piece.type} ${piece.title}: not written`); for (const i of r.issues.filter((x) => x.level === 'error')) io.err(`  ${i.at}: ${i.message}`); }
          }
          return failed ? 1 : 0;
        }
        if (args[0] === 'note') {
          const k = loadKnowledge(w);
          const list = (args[1] ? [k.byId.get(args[1])].filter(Boolean) : k.pieces).map((p) => ({ id: p!.id, path: p!.path, ...documentNote(p!, g ? { endpoint: endpointIn(g) } : {}) }));
          if (o.json) { io.log(JSON.stringify(list, null, 2)); return 0; }
          for (const n of list) io.log(`${String(n.score).padStart(3)}  ${n.id}${n.owed.length ? `  owes ${n.owed.map((x) => x.at).join(', ')}` : ''}`);
          return 0;
        }
        io.err('usage: laru docs tree | todo | shape <type> | write <file.json|-> | verify <id> | new <type> "<title>" | move <id> <to> | rename <id> <slug> | migrate | note [id]'); return 2;
      }
      case 'gate': return ciCommand(cmd, args, o, ws, io, cwd);
      case 'mcp': {
        const { serve } = await import('./mcp.ts');
        // opened outside the workspace's folder (one of its projects, or Laru's own folder: then the one opened last)
        const at = agentRoot({ dir: o.workspace ? String(o.workspace) : undefined, ws: o.ws as string | undefined, env: envOf('WORKSPACE'), cwd });
        const w = withEvidence(loadWorkspace(at.root));
        io.err(`laru mcp: workspace ${w.app} at ${w.root}${at.last ? ' (the one opened last)' : ''}`);
        await serve(w, { outside: !at.inside, last: at.last });
        return 0;
      }
      case 'serve': case 'open': {
        const d = await import('./daemon.ts'), { MONITOR_MAX_MINUTES, MONITOR_MINUTES, startMonitor, stopMonitor } = await import('./monitor.ts');
        const file = d.daemonFile();
        if (cmd === 'serve' && o.stop) {
          // Only the process daemon.json names answers on its port: a stale file's pid is never signalled, only removed.
          const info = await d.liveDaemon();
          const stuck = info ? null : await d.stuckDaemon();
          if (stuck) { io.err(`The Laru service (pid ${stuck.pid}, port ${stuck.port}) is running but does not answer. End it with ${process.platform === 'win32' ? `taskkill /PID ${stuck.pid} /F` : `kill ${stuck.pid}`}, then start it again.`); return 1; }
          if (!info) { rmSync(file, { force: true }); io.log('No Laru service is running.'); return 0; }
          try { process.kill(info.pid, 'SIGTERM'); } catch { /* already gone */ }
          rmSync(file, { force: true });
          io.log(`Stopped the Laru service on 127.0.0.1:${info.port} (pid ${info.pid}).`);
          return 0;
        }
        // Monitoring mode only when asked for in so many words, and only from a service's start (never one already running).
        const minutes = o.minutes === undefined ? MONITOR_MINUTES : Number(o.minutes);
        if (o.minutes !== undefined && !o.monitor) { io.err('--minutes goes with --monitor: laru serve --monitor --minutes 30'); return 2; }
        if (o.monitor && (!Number.isInteger(minutes) || minutes < 1 || minutes > MONITOR_MAX_MINUTES)) { io.err(`--minutes is a whole number of minutes, from 1 to ${MONITOR_MAX_MINUTES}`); return 2; }
        if (o.monitor && cmd === 'open' && !o.browser) { io.err('Monitoring starts with the service: laru serve --monitor, or the desktop app\'s Help menu.'); return 2; }
        // Outside a workspace the service starts all the same, on its home page.
        let root: string | null = null;
        try { root = rootOf(); await register(root); } catch { /* none here */ }
        const address = (info: { port: number; token?: string | null }) => `http://127.0.0.1:${info.port}${root ? `/w/${encodeURIComponent(idOf(root) ?? '')}/` : '/'}${info.token ? `?token=${info.token}` : ''}`;
        // The desktop app is how Laru opens by default: the one installed here (it says where each time it starts), on
        // this workspace. It starts or finds the service itself; --browser keeps the address for a browser.
        if (cmd === 'open' && !o.browser) {
          const exec = installedApp();
          if (exec) {
            spawn(exec, root ? [`--workspace=${idOf(root) ?? ''}`] : [], { detached: true, stdio: 'ignore' }).unref();
            io.log(`Laru opens in its desktop app${root ? `, on ${idOf(root)}` : ''}. The address for a browser: laru open --browser`);
            return 0;
          }
        }
        const live = await d.liveDaemon();
        // one that is there and does not answer: never a second one beside it, on the same home
        const stuck = live ? null : await d.stuckDaemon();
        if (stuck) { io.err(`The Laru service (pid ${stuck.pid}, port ${stuck.port}) is running but does not answer. Wait for it, or end it with ${process.platform === 'win32' ? `taskkill /PID ${stuck.pid} /F` : `kill ${stuck.pid}`} and start it again.`); return 1; }
        if (live && o.monitor) { io.err(`A Laru service is already running on 127.0.0.1:${live.port} (pid ${live.pid}), and monitoring starts with the service. Stop it first (laru serve --stop, and quit the desktop app if it is open), then: laru serve --monitor`); return 1; }
        if (live) {
          if (cmd === 'open') io.log(address(live)); else if (!o.quiet) io.log(`Laru is already running on 127.0.0.1:${live.port}. Open:\n  ${address(live)}`);
          return 0;
        }
        if (cmd === 'open') {
          // Detached, quiet: the token never reaches its log. Nothing launches a browser (that would put it on argv).
          const log = openSync(join(laruHome(), 'daemon.log'), 'a');
          spawn(process.execPath, [join(import.meta.dirname, '..', 'bin', 'laru.js'), 'serve', '--quiet', ...(o.port ? ['--port', String(o.port)] : []), ...(o.monitor ? ['--monitor', '--minutes', String(minutes)] : [])], { detached: true, stdio: ['ignore', log, log], cwd }).unref();
          // asked every 50 ms: the service answers in about 300, and a coarser step only made the window wait
          let info = null;
          for (let i = 0; i < 300 && !info; i++) { await new Promise((r) => setTimeout(r, 50)); info = await d.liveDaemon(); }
          if (!info) { io.err(`The Laru service did not start; see ${join(laruHome(), 'daemon.log')}`); return 1; }
          io.log(address(info));
          return 0;
        }
        // A busy default port moves to the next free one; a port asked for explicitly is a promise and fails clearly.
        const first = Number(o.port ?? 4100), tries = o.port ? 1 : 10;
        let server;
        for (let port = first; !server; port++) {
          try { server = await d.startDaemon(port, undefined, d.serveOptions()); }
          catch (e) {
            if ((e as NodeJS.ErrnoException).code !== 'EADDRINUSE') throw e;
            if (await d.olderLaru(port)) { io.err(`An older Laru is listening on 127.0.0.1:${port} (one workspace per process). Stop it (Ctrl-C in its terminal, or kill $(lsof -tiTCP:${port} -sTCP:LISTEN)) and run laru serve again.`); return 1; }
            if (port - first + 1 >= tries) { io.err(o.port ? `Port ${first} is already in use. Pick another with --port, or stop what is listening there.` : `Ports ${first} to ${port} are all in use. Pick one with --port.`); return 1; }
          }
        }
        const info = d.writeDaemonFile(server);
        if (o.monitor) {
          const m = await startMonitor(minutes, { onEnd: (f, why) => io.log(`laru serve: monitoring ended (${why}); the report: ${f}`) });
          io.log(`laru serve: MONITORING MODE until ${new Date(m.until).toTimeString().slice(0, 5)}: the service measures itself (requests, stalls, processes, memory, CPU profile) and writes ${m.file} when it ends. Only for diagnosing: every page shows it, and it ends on its own.`);
        }
        // a monitoring run still going writes its report before the service goes
        const bye = async () => { await stopMonitor('the service was stopped'); d.removeDaemonFile(); process.exit(0); };
        process.once('SIGTERM', () => void bye());
        process.once('SIGINT', () => void bye());
        void d.sweepAll();
        if (!o.quiet) io.log(`Laru is listening on 127.0.0.1 only${String(info.port) !== String(first) ? ` (port ${first} was busy)` : ''}, for every workspace of this machine. Open:\n  ${address(info)}`);
        await new Promise(() => {}); // until the process is stopped
        return 0;
      }
      default: {
        const code = await runtimeCommand(cmd, args, o, ws, io);
        if (code !== undefined) return code;
        io.err(`unknown command "${cmd}"\n${HELP}`); return 2;
      }
    }
  } catch (e) {
    if (e instanceof WorkspaceError) { io.err(e.message); return 1; }
    // An error from the runtime (a database, Docker, an env) is a message for the user, not a stack trace.
    if (e instanceof Error && !envOf('DEBUG') && ['DbError', 'EnvError', 'DockerError', 'ScenarioError', 'Error'].includes(e.constructor.name)) { io.err(e.message); return 1; }
    throw e;
  }
}

/** A Spec's ticket and pull request: gh, glab or jira only for what it reads or changes there, and a change only with --yes. */
async function specCommand(io: Out, w: Workspace, k: Knowledge, p: Loaded, sub: string, o: { repo?: string; yes: boolean; status?: string }): Promise<number> {
  if (sub === 'ticket') {
    const t = specTicket(w, k, p);
    if (!t) { io.log(`${p.id} names no ticket: write it in its meta ticket (a URL, PROJ-123 or #123)`); return 0; }
    io.log(`${t.ref}${t.url && t.url !== t.ref ? ` → ${t.url}` : ''}`);
    // a ticket no CLI reads: issueState says why
    const s = await issueState(w, k, p).catch((e: Error) => { if (trackerOf(t)) throw e; return e.message; });
    io.log(typeof s === 'string' ? s : `${s.state}: ${s.title}${s.url && s.url !== t.url ? ` (${s.url})` : ''}`);
    return 0;
  }
  if (sub === 'close') {
    const r = await closeIssue(w, k, p, { yes: o.yes, status: o.status }), at = r.ticket.url ?? r.ticket.ref;
    const did = r.status ? `${r.closed ? 'moved' : 'would move'} ${at} to ${r.status}` : `${r.closed ? 'closed' : 'would close'} ${at}`;
    io.log(`${did} with the comment:\n${r.comment}${r.closed ? '' : `\nAdd --yes to ${r.status ? 'move' : 'close'} it.`}`);
    return 0;
  }
  if (sub === 'status') {
    const s = await prState(w, k, p);
    io.log(`${s.url}\n${s.state}${s.draft ? ' (draft)' : ''}${s.review ? `, ${s.review}` : ''}${s.mergedAt ? `, merged ${s.mergedAt}` : ''}: ${s.title}`);
    return 0;
  }
  let g = null; try { g = loadGraph(w); } catch { /* no map yet: the description goes without the impact */ }
  if (sub === 'body') { io.log((await prBody(w, k, g, p, { repo: o.repo })).body); return 0; }
  const r = await openPr(w, k, g, p, { repo: o.repo, yes: o.yes });
  const what = r.forge === 'gitlab' ? 'merge request' : 'pull request';
  if (!r.url) { io.log(o.yes ? `opened a ${what} in ${r.repo}, but its URL was not in what ${r.forge === 'gitlab' ? 'glab' : 'gh'} said: write it in ${p.id}'s meta pr` : `would open a ${what} in ${r.repo}, from the branch its checkout is on, titled «${r.title}», with this description:\n\n${r.body}\nAdd --yes to open it.`); return 0; }
  io.log(`opened ${r.url}${r.recorded ? `, kept in ${p.id}'s meta pr` : `; ${p.id} does not validate as it is, so write it in its meta pr yourself`}`);
  return 0;
}

/** The desktop app installed on this machine, as it wrote itself down when it last started (`app.json` in Laru's home), while it is still there. */
function installedApp(): string | undefined {
  try {
    const { exec } = JSON.parse(readFileSync(join(laruHome(), 'app.json'), 'utf8')) as { exec?: string };
    return exec && existsSync(exec) ? exec : undefined;
  } catch { return undefined; /* never started here */ }
}

function printStatus(io: Out, rows: RepoStatus[], json: boolean): number {
  if (json) { io.log(JSON.stringify(rows, null, 2)); return 0; }
  if (!rows.length) { io.log('No repos yet. Add one: laru repo add <url|folder>'); return 0; }
  for (const r of rows) {
    if (r.problem) { io.log(`${r.name.padEnd(18)} ${r.problem}`); continue; }
    if (r.source === 'folder') {
      const read = r.tree ? `read at ${r.tree.slice(0, 7)}${r.changed ? `, ${r.changed} files changed since` : ', unchanged since'}` : 'not read yet: laru map';
      const verified = r.sinceVerified === null ? (r.verified ? 'verified on another machine' : 'never verified') : r.sinceVerified ? `${r.sinceVerified} files since verified` : 'verified';
      io.log(`${r.name.padEnd(18)} folder ${r.checkout}  ${read}  ${verified}${r.nested?.length ? `  nested repos left out: ${r.nested.join(', ')}` : ''}${r.skipped?.length ? `  over 50 MB left out: ${r.skipped.join(', ')}` : ''}`);
      continue;
    }
    const parts = [`${r.refName}@${r.ref!.slice(0, 7)}`, `local ${r.localBranch ?? 'detached'}@${r.head!.slice(0, 7)}`];
    if (r.ahead || r.behind) parts.push(`${r.ahead} ahead, ${r.behind} behind`);
    if (r.dirty) parts.push(`${r.dirty} uncommitted`);
    parts.push(r.sinceVerified === null ? 'never verified' : r.sinceVerified ? `${r.sinceVerified} commits since verified` : 'verified');
    io.log(`${r.name.padEnd(18)} ${parts.join('  ')}`);
  }
  return rows.some((r) => r.problem) ? 1 : 0;
}

const twinWarning = (app: string, id: string | null) => `another workspace already uses the id ${app}: this one is ${id}, and they share ~/.laru/${app} (clones, snapshots, the vault key)`;
