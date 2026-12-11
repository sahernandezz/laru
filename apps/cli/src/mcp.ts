/** Laru over MCP: the same questions as the CLI, for Claude Code running in the workspace. */
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { VERSION } from './version.ts';
import { keepsData, vaultServices, brokersOf, replays, writeReplay, flowEnvDown, flowEnvStatus, flowEnvUp, instanceOf, envProjects, loadEnvSpec, mail, runsDir, sweepOrphans, clearFaults, readRules, setDown, setFaults, setMockMode, kafka, storage, mongo, rabbit, redis, cancelRun, failedFlows, listRuns, approveBehavior, behaviorIn, readApproved, readVisual, fidelity, fidelityText, markSession, openSessionBrowser, sessionToFlow, sessionToScenario, sessionTrace, applyScenario, listScenarios, ScenarioConfirm, scenarioState, startSession, stopSession, listFlows, readRun, readTrace, runTraces, startRun, docker, down, envDir, envMasker, maskTrace, sharedMasker, inspectEnv, listEnvs, logs, missingVars, query as dbQuery, reset as dbReset, schema as dbSchema, status, storeOf, testAuthzOn, testContractsOn, testFuzzOn, testZapOn, testChaosOn, testHashesOn, auditInfra, testInjectionOn, testSessionsOn, startRedTeam, noteRedTeam, stopRedTeam, appliedOn, stores as dbStores, up, varTable, rebuildText, type EnvStatus } from '@laru/runtime';
import { driftOf, MASK_KEYS, sessionSummary, summarize, type Masker } from '@laru/trace';
import { visualLines } from '@laru/core';
import { redTeamBrief, redTeamLines, replayLines, SECURITY_PARTS, auditSupply, saveSupply, supplyLines, authzLines, chaosLines, hashLines, iacLines, fuzzLines, zapLines, injectionLines, sessionLines, lastAudit, securityContext, securityInputs, securityText } from '@laru/core';
import { spawn } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { affected, findingsOf, lastResults, pickBroker, pickEnv, runEnv, whereText } from './env-cli.ts';
import { DIAGRAM_KINDS } from '@laru/diagrams';
import { agentGuide, fitText, MCP_BUDGET, synthesize, contractLines, codeReview, reviewText, runTests, outsideNote, agreementText, loadAgreement, withEvidence, renderImpact, scaffoldSpec, specPath, loadKnowledge, ask, checkDigest, checkWorkspace, todoOf, context, docsTree, knowledgeShape, diagramShape, knowledgeWrite, deletePiece, PIECE_TYPES, verifyPiece, loadGraph, loadWorkspace, path, refreshMap, repoStatus, syncRepos, tree, writeAgentFiles, type Workspace } from '@laru/core';

const text = (t: string) => ({ content: [{ type: 'text' as const, text: t }] });
/** A scenario that would delete data of a persistent env answers with what it would do and how to say yes; nothing ran. */
const asking = <T>(again: string, p: Promise<T>): Promise<T | { content: Array<{ type: 'text'; text: string }> }> =>
  p.catch((e) => { if (e instanceof ScenarioConfirm) return text(`Not applied. ${e.message}\n${again}`); throw e; });
/** What deletes data on a person's env (keepsData) is theirs to do, from Laru: an agent's confirm does not reach it. */
const theirs = (env: string, what: string) => `${env} keeps the person's data, so Laru does not let an agent delete any of it, confirm or not: ${what}, or the person does it from Laru.`;
const askAgain = (w: Workspace, env: string, tool: string, what: string) => (keepsData(w, env) ? theirs(env, what) : `If the person agrees to that, call ${tool} again with confirm: true`);

/** `outside`: the agent was opened outside the workspace (in Laru's own folder), so it reads none of the workspace's files. */
export function createServer(root: Workspace['root'], o: { outside?: boolean; last?: boolean } = {}): McpServer {
  const ws = () => withEvidence(loadWorkspace(root));
  // The guide any client gets on connecting. Claude Code reads CLAUDE.md and Codex or Cursor AGENTS.md, which hold it
  // whole: when the workspace has them, the server only points there instead of sending it a second time.
  const w0 = ws();
  // the agent files as this Laru writes them: an upgrade reaches the guide and the hooks with the next session
  try { writeAgentFiles(w0); } catch { /* a folder it cannot write keeps the files it has */ }
  // and the working agreement, whole: a client that reads neither file still learns how this workspace is worked
  const agr = loadAgreement(w0);
  // what a client reads of it is cut at MCP_BUDGET: where it is, then the guide (whole in the files, which it is pointed
  // to), then the agreement, whole while it fits and else with where to read the rest
  const files = existsSync(join(w0.root, 'CLAUDE.md')) || existsSync(join(w0.root, 'AGENTS.md'));
  const guide = fitText([
    o.outside ? outsideNote(w0, o) : '',
    !files ? agentGuide(w0)
      : o.outside ? `Laru: the workspace's guide (the loop, how the documentation is written, how flows are tested) is in ${join(w0.root, 'CLAUDE.md')} and ${join(w0.root, 'AGENTS.md')}: read it before acting. Start with \`context\` on what you will change, and \`impact\` after it.`
      : 'Laru: this workspace\'s guide (the loop, how the documentation is written, how flows are tested) is in CLAUDE.md and AGENTS.md at its root; follow it. Start with `context` on what you will change, and `impact` after it.',
    agr ? agreementText(agr) : '',
  ], MCP_BUDGET, agr ? `… the working agreement goes on in ${agr.path}: read it whole.` : '… cut here: the guide is whole in CLAUDE.md and AGENTS.md.');
  const server = new McpServer({ name: 'laru', version: VERSION }, { instructions: guide });
  // Every tool is kept by name, so the ones for stores this application does not have can be left out of the list.
  const tools = new Map<string, ReturnType<McpServer['registerTool']>>();
  const register = server.registerTool.bind(server);
  server.registerTool = ((name: string, ...rest: unknown[]) => { const t = (register as (...a: unknown[]) => ReturnType<McpServer['registerTool']>)(name, ...rest); tools.set(name, t); return t; }) as McpServer['registerTool'];
  const budget = z.number().int().min(300).max(20000).default(2000).describe('Token budget for the answer');

  server.registerTool('context', {
    description: 'What a file, symbol, service, endpoint, table, topic or env var is: its callers, what it calls and touches, code anchors; of an endpoint, also what its code takes, returns and answers (the start of its contract operation), what runs saw it touch and the flows that reach it. Says when your checkout moved past what the map read. Ask before changing code.',
    inputSchema: { target: z.string().describe('svc:x, ep:x:GET /path, <repo>:<file>, var:KEY or a bare name'), budget },
  }, async ({ target, budget: b }) => { const w = ws(); return text(context(loadGraph(w), w, target, b)); });

  const graphOrNull = (w: Workspace) => { try { return loadGraph(w); } catch { return null; } };
  server.registerTool('tree', {
    description: 'The application at a glance: documentation tree with coverage, then repos, services and infrastructure.',
    inputSchema: { depth: z.number().int().min(1).max(3).default(2) },
  }, async ({ depth }) => { const w = ws(); const g = graphOrNull(w); return text(`${docsTree(w, g)}\n\n${g ? tree(g, depth, w) : 'No map yet: run map_refresh.'}`); });

  server.registerTool('knowledge_shape', {
    description: 'Fields, place and an example of a piece type; how to write it (no size limits, every claim checkable); the diagrams suggested for it with how each is drawn, and the whole catalogue: any class fits any section when it explains the case. With `diagram`, how one class of the catalogue is drawn. Read before knowledge_write.',
    inputSchema: { type: z.enum(PIECE_TYPES as [string, ...string[]]), example: z.boolean().default(true).describe('false when you already read the example'), diagram: z.enum(DIAGRAM_KINDS as unknown as [string, ...string[]]).optional().describe('a class of the catalogue: how it is drawn (dialect, shapes, rules, template)') },
  }, async ({ type, example, diagram }) => {
    if (diagram) return text(JSON.stringify(diagramShape(diagram)));
    // Compact, without what repeats: the hint is already in the docs language (hintEs and hintEn are for the web), a field is optional
    // unless it says required, and the example goes once, as knowledge_write takes it (not also as its Markdown).
    const shape = knowledgeShape(ws(), type as never, example);
    const lean = shape?.example ? { ...shape, example: shape.example.input } : shape;
    return text(JSON.stringify(lean, (k, v) => (k === 'hintEs' || k === 'hintEn' || (k === 'required' && v === false) ? undefined : v)));
  });

  server.registerTool('knowledge_write', {
    description: 'Write or update a documentation piece by fields; validated (errors name the field), nothing written on error: also a diagram that does not draw (no class Laru knows, a semicolon outside a label, the wrong dialect) and a note under the workspace\'s policy. Any class of diagram goes in any section; there are no size limits. Warnings say what is not assertive: vague words, an endpoint the code lacks, a section that repeats the summary. Never inventory endpoints, tables or env vars: they are extracted. A contract is not an inventory: one operation per endpoint of its services, each with summary (what it is for), request (parameters with their types, body) and response (status and body), and its errors with the operation that answers them; the answer names the endpoints of those services still in no contract, to write next.',
    inputSchema: {
      type: z.enum(PIECE_TYPES as [string, ...string[]]), id: z.string().optional().describe('e.g. mod:uploads; default from the title'),
      in: z.string().optional().describe('container, e.g. mod:<area>; omit when updating'),
      title: z.string(), kind: z.string().optional(), status: z.string().optional(), summary: z.string(), owner: z.string().optional(),
      anchors: z.array(z.string()).optional().describe('<repo>:<path or glob>[#Symbol]'),
      meta: z.record(z.string(), z.union([z.string(), z.array(z.string())])).optional(), relations: z.record(z.string(), z.array(z.string())).optional(),
      fields: z.record(z.string(), z.any()),
    },
  }, async (input) => { const w = ws(); const r = knowledgeWrite(w, input as never, graphOrNull(w), { strict: true }); return text(JSON.stringify(r)); });

  server.registerTool('knowledge_delete', {
    description: 'Delete a documentation piece: its file, or its folder (a flow goes with its spec and its shared evidence). When the person asks to delete a piece, this is it: marking it deprecated is not deleting it. A container that holds other pieces goes only with `contents: true`, and they with it. The answer names the pieces that still mention it: update them with knowledge_write.',
    inputSchema: { id: z.string(), contents: z.boolean().optional().describe('also delete the pieces it holds') },
  }, async ({ id, contents }) => text(JSON.stringify(deletePiece(ws(), id, { contents }))));

  server.registerTool('knowledge_verify', {
    description: 'Record that a STALE piece, reviewed (and updated) against the code, matches it now.',
    inputSchema: { id: z.string() },
  }, async ({ id }) => text(JSON.stringify(verifyPiece(ws(), id), null, 2)));

  server.registerTool('code_changes', {
    description: "What changed in a piece's code since it was verified (or since the map read it), as a pull request shows it: each file its anchors cover, with its hunks and line numbers. Before updating a STALE piece, or to review a change. The person sees the same in the piece's «Código».",
    inputSchema: { id: z.string().describe('the piece: mod:<x>, svc:<y>, flow:<z>…'), budget: z.number().int().min(500).max(30_000).default(6000).describe('characters of hunks at most; what is left is counted') },
  }, async ({ id, budget }) => {
    const w = ws(), p = loadKnowledge(w).byId.get(id);
    return text(p ? reviewText(await codeReview(w, p), budget) : `no piece ${id}`);
  });

  server.registerTool('tests_run', {
    description: "Runs some of a project's own tests in any language (JUnit with Maven or Gradle, Vitest, Jest, pytest, go test, dotnet test, RSpec, Minitest, PHPUnit, cargo test) as the person's «Ejecutar» does: with the project's tool, the JDK its build asks for (another one may not build it) and its dependencies installed without touching its lock. Files are the test files `context` lists (repo:path). Answers how each case went, the failing ones with why, or the run's first errors.",
    inputSchema: { files: z.array(z.string()).min(1).describe('repo:path of each test file') },
  }, async ({ files }) => {
    try { return text((await runTests(ws(), files)).text); } catch (e) { return text((e as Error).message); }
  });

  server.registerTool('contract_test', {
    description: 'Contract tests against a running env: each operation of the contracts (or of one) sent to its service there, its path and body from the operation\'s example, and checked against what its contract declares: a status it lists, the content type and the response\'s fields with their types. One whose service is not running there, or whose example lacks what it needs, is skipped with why. Kept as the contract level of the test plans; a failing operation is a finding contract-broken.',
    inputSchema: { env: z.string().optional().describe('env name; default local, or the only one'), contract: z.string().optional().describe('ctr:<id>: only this contract') },
  }, async ({ env, contract }) => {
    const w = ws();
    try { return text(contractLines(await testContractsOn(w, pickEnv(w, env), { contract })).join('\n')); } catch (e) { return text((e as Error).message); }
  });

  server.registerTool('knowledge_todo', {
    description: 'What documenting the whole application still owes, by section of Laru: projects, services, stores and external systems, fronts, the application\'s pieces, modules with their scenarios and flows, contracts, empty required sections and diagrams that do not draw. Run it before documenting and again until it says nothing is left.',
    inputSchema: {},
  }, async () => { const w = ws(); const g = graphOrNull(w); return text(todoOf(await checkWorkspace(w, g), g, loadKnowledge(w))); });

  server.registerTool('check', {
    description: 'Validate the documentation: broken references, misplaced files, stale pieces, conventions, coverage, and each service\'s endpoints that no contract declares yet.',
    inputSchema: {},
  }, async () => { const w = ws(); const r = await checkWorkspace(w, graphOrNull(w)); return text(JSON.stringify(checkDigest(r))); });

  server.registerTool('ask', {
    description: 'Question over the map and the documentation by names of things, in English or Spanish ("who writes the files table", "quién publica file.uploaded"): the matching nodes with their facts (the kind and the verb named come first), and the pieces whose words match, with what they name.',
    inputSchema: { question: z.string(), budget },
  }, async ({ question, budget: b }) => { const w = ws(); return text(ask(loadGraph(w), question, b, loadKnowledge(w))); });

  server.registerTool('path', {
    description: 'Shortest chain of facts between two things, e.g. a frontend service and a table.',
    inputSchema: { from: z.string(), to: z.string() },
  }, async ({ from, to }) => { const w = ws(); return text(path(loadGraph(w), w, from, to)); });

  server.registerTool('repo_status', {
    description: 'Per project: reference branch and commit, local branch, uncommitted files, distance from laru.lock (git); files changed since the map (folder).',
    inputSchema: {},
  }, async () => { const w = ws(); return text(JSON.stringify(await Promise.all(w.repos.map((r) => repoStatus(w, r))), null, 2)); });

  server.registerTool('repo_sync', {
    description: 'Clone missing repositories and fetch the rest. Never touches a working tree.',
    inputSchema: {},
  }, async () => { const w = ws(); const st = await syncRepos(w); writeAgentFiles(w); return text(JSON.stringify(st)); });

  server.registerTool('map_refresh', {
    description: 'Rebuild the map from every repo\'s reference branch (unchanged files reused).',
    inputSchema: {},
  }, async () => { const w = ws(), { map, stats, ms } = await refreshMap(w); offered(graphOrNull(w)); return text(`${map.nodes.length} nodes, ${map.facts.length} facts in ${ms} ms\n${JSON.stringify(stats)}`); });

  // ---------- environments ----------
  // What the agent is answered leaves the machine: masked whatever `mask` says (the person's own screens follow it).
  const masker = (w: Workspace, env: string) => envMasker(w, env, undefined, { always: true });
  const cap = (t: string, n = 8000) => (t.length > n ? `…${t.slice(-n)}` : t);
  const brief = (s: EnvStatus & { projects?: string[]; join?: string[]; share?: Record<string, string>; url?: string }) => [`${s.env}: ${s.url ? `the app at ${s.url} (an env by URL: Laru opens it, never runs it), ${s.state === 'ready' ? 'answers' : 'does not answer'}` : s.state}${s.source ? ` from ${s.sources?.join(' · ') ?? s.source}` : ''}${s.projects && ws().repos.length > 1 ? ` — projects ${s.projects.join(' · ')}` : ''}${s.join ? `, joins ${s.join.join(' + ')}` : ''}${s.share && Object.keys(s.share).length ? `, shares ${Object.entries(s.share).map(([a, b]) => `${a}→${b}`).join(', ')}` : ''}`,
    ...s.services.map((x) => `  ${x.service} ${x.health} (${x.mode}${x.built ? `, ${x.built}` : ''})${x.note && x.health !== 'healthy' ? ` ${x.note.split('\n').pop()}` : ''}`),
    ...s.addresses.map((a) => `  ${a.service} → ${a.url}`)].join('\n');
  const pending = new Map<string, Promise<unknown>>();
  const envArg = z.string().optional().describe('env name; default local, or the only one');

  server.registerTool('env_list', { description: 'The environments of this workspace and their state.', inputSchema: {}, annotations: { readOnlyHint: true } },
    async () => {
      const w = ws();
      const rows = await Promise.all(listEnvs(w).map(async (e) => {
        let extra = {};
        try { const sp = loadEnvSpec(w, e); extra = { projects: envProjects(w, e), join: sp.join, share: sp.share, url: sp.url }; } catch { /* a broken env file still lists */ }
        return { ...(await status(w, e)), ...extra };
      }));
      return text(rows.map(brief).join('\n\n') || 'No envs: laru env init local --from <repo>:<compose file>[,<file>…], or laru env init <name> --url <address> for an app already running elsewhere');
    });

  server.registerTool('env_status', { description: 'Every service of an env: health, image origin, CPU, memory and addresses.', inputSchema: { env: envArg }, annotations: { readOnlyHint: true } },
    async ({ env }) => { const w = ws(); return text(brief(await status(w, pickEnv(w, env), { stats: true }))); });

  server.registerTool('env_up', {
    description: 'Start or update an env, building only what changed. Cold starts take minutes: wait=false returns at once, follow with env_status. Missing variables stop it first, named with file:line.',
    inputSchema: { env: envArg, hybrid: z.array(z.string()).optional().describe('services that will run on the host with laru run'), rebuild: z.array(z.string()).optional().describe('services rebuilt WITHOUT cache and replaced; ["all"] for all built from source. NOT for a code change: a plain env_up already builds what changed. Only when the cache is wrong (a dependency fetched at build time changed); each one leaves a full copy of its dependencies in the build cache. A running persistent env needs confirm: true'), confirm: z.boolean().optional(), wait: z.boolean().default(false) },
  }, async ({ env, hybrid, rebuild, confirm, wait }) => {
    const w = ws(), name = pickEnv(w, env);
    if (pending.has(name)) return text(`${name} is already starting; follow it with env_status`);
    if (rebuild?.length && confirm !== true && loadEnvSpec(w, name).persistent !== false && ['ready', 'starting'].includes((await status(w, name)).state)) return text(`${rebuildText(rebuild)}\nCall env_up again with confirm: true to go ahead.`);
    const p = up(w, { env: name, hybrid, rebuild }).finally(() => pending.delete(name));
    pending.set(name, p);
    if (!wait) { p.catch(() => undefined); return text(`${name} is starting; follow it with env_status`); }
    try { const r = await p; return text(`${name} ready in ${Math.round(r.ms / 1000)} s\n${brief(await status(w, name))}`); }
    catch (e) { const x = e as Error & { logs?: string[] }; return text(`${name} did not start: ${x.message}${x.logs?.length ? `\n${masker(w, name).text(x.logs.join('\n'))}` : ''}`); }
  });

  server.registerTool('env_down', {
    description: 'Stop an env. The person\'s own env (local…) keeps its data for its next up; a flow\'s env (f-<flow>) loses it.',
    inputSchema: { env: envArg }, annotations: { destructiveHint: true },
  }, async ({ env }) => { const w = ws(), name = pickEnv(w, env); const r = await down(w, name); return text(r.kept ? `${name}: stopped ${r.containers} containers; its data stays for its next up` : `${name}: removed ${r.containers} containers, ${r.networks} networks, ${r.volumes} volumes${r.left.length ? `; still there: ${r.left.join(', ')}` : ''}`); });

  server.registerTool('env_logs', {
    description: 'Last lines of one service of an env (or of all, prefixed), masked.',
    inputSchema: { env: envArg, service: z.string().optional(), tail: z.number().int().min(1).max(500).default(80) }, annotations: { readOnlyHint: true },
  }, async ({ env, service, tail }) => {
    const w = ws(), name = pickEnv(w, env), m = masker(w, name), out: string[] = [];
    await logs(w, name, { service, tail }, (svc, line) => out.push(service ? line : `${svc}  ${line}`));
    return text(cap(m.text(out.join('\n'))));
  });

  server.registerTool('service_exec', {
    description: 'Run sh -c inside a running service container. Output capped and masked; it can change the service.',
    inputSchema: { env: envArg, service: z.string(), command: z.string() }, annotations: { destructiveHint: true },
  }, async ({ env, service, command }) => {
    const w = ws(), name = pickEnv(w, env);
    const c = (await inspectEnv(w, name)).find((x) => x.service === service && x.state === 'running');
    if (!c) return text(`${service} is not running in ${name}`);
    const out = await docker(['exec', c.id, 'sh', '-c', command]).catch((e: Error & { stderr?: string }) => `exit ≠ 0: ${e.stderr ?? e.message}`);
    return text(cap(masker(w, name).text(out)));
  });

  server.registerTool('vars_list', {
    description: 'Variables of an env: per key the winning level, secret or not, readers (never a value), and what is missing.',
    inputSchema: { env: envArg }, annotations: { readOnlyHint: true },
  }, async ({ env }) => {
    const w = ws(), name = pickEnv(w, env), services = vaultServices(w, name), g = graphOrNull(w);
    const rows = varTable(w, name, services, g);
    const issues = services.length ? missingVars(w, name, services, g) : [];
    return text([...rows.map((r) => `${r.secret ? 'secret ' : ''}${r.key}: ${r.effective ?? 'not set'}; read by ${r.readers.join(', ') || 'nobody'}`), ...issues.map((i) => `${i.level}: ${i.message}`)].join('\n'));
  });

  // ---------- data ----------
  // masked as the tap masks a statement's result: a secret-looking column whole, then known values and patterns
  const table = (r: { columns: string[]; rows: Array<Array<string | null>>; truncated: boolean; ms: number }, m: Masker) => {
    const cell = (v: string | null, i: number) => (v === null ? 'NULL' : MASK_KEYS.test(r.columns[i] ?? '') ? '••••' : v);
    const end = `(${r.rows.length} rows${r.truncated ? ', more not shown' : ''}, ${r.ms} ms)`;
    return m.text([r.columns.join(' | '), ...r.rows.map((x) => x.map(cell).join(' | ')), end].join('\n'));
  };
  const service = z.string().optional().describe('the database service; default the first one');

  server.registerTool('db_schema', {
    description: 'Tables of an env database with estimated rows, columns and primary keys (* marks a key column).',
    inputSchema: { env: envArg, service }, annotations: { readOnlyHint: true },
  }, async ({ env, service: svc }) => {
    const w = ws(), s = await storeOf(w, pickEnv(w, env), svc);
    return text((await dbSchema(s)).map((t) => `${t.schema}.${t.name} (${t.rows ?? '?'} rows): ${t.columns.map((c) => `${c.pk ? '*' : ''}${c.name} ${c.type}`).join(', ')}`).join('\n'));
  });

  server.registerTool('db_query', {
    description: 'Run SQL as a read-only role: it cannot write, and psql\'s backslash commands are refused. Output capped and masked.',
    inputSchema: { env: envArg, service, sql: z.string(), limit: z.number().int().min(1).max(500).default(100) }, annotations: { readOnlyHint: true },
  }, async ({ env, service: svc, sql, limit }) => {
    const w = ws(), name = pickEnv(w, env), s = await storeOf(w, name, svc);
    return text(cap(table(await dbQuery(s, sql, { limit }), masker(w, name))));
  });

  server.registerTool('db_write', {
    description: 'Run SQL that writes, as the owner. Prefer the app\'s endpoints; use it to prepare test data.',
    inputSchema: { env: envArg, service, sql: z.string() }, annotations: { destructiveHint: true },
  }, async ({ env, service: svc, sql }) => {
    const w = ws(), name = pickEnv(w, env), s = await storeOf(w, name, svc);
    return text(cap(table(await dbQuery(s, sql, { write: true, limit: 50 }), masker(w, name))));
  });

  server.registerTool('env_reset', {
    description: 'Put every Postgres of a flow\'s env back to its «base» snapshot in seconds. Everything written since is lost; the person\'s own env (local…) is theirs to reset, from Laru.',
    inputSchema: { env: envArg }, annotations: { destructiveHint: true },
  }, async ({ env }) => {
    const w = ws(), name = pickEnv(w, env);
    if (keepsData(w, name)) return text(theirs(name, 'reset a flow\'s env (f-<flow>) instead'));
    const out: string[] = [];
    for (const s of (await dbStores(w, name)).filter((x) => x.kind === 'postgres')) out.push(`${s.service}: ${s.db} reset in ${(await dbReset(s)).ms} ms`);
    return text(out.join('\n') || `${name} has no running Postgres`);
  });

  // ---------- flows and runs ----------
  // a run's evidence as the agent reads it: masked whatever `mask` says, with the values of the env it played on
  const traces = (w: Workspace, id: string) => {
    const r = readRun(w, id), m = r && sharedMasker(w, r.env, r.ephemeral ? id : undefined);
    return m ? runTraces(w, id).map((t) => maskTrace(t, m)) : [];
  };

  server.registerTool('flow_list', {
    description: 'The flows (flow.md and its spec) with step count and last result.',
    inputSchema: {}, annotations: { readOnlyHint: true },
  }, async () => {
    const w = ws(), last = lastResults(w);
    return text(listFlows(w).map((f) => `${f.id} «${f.title}» ${f.steps.length} steps, spec ${f.exists ? f.spec : 'missing'}; ${last[f.slug] ?? 'never run'}`).join('\n'));
  });

  server.registerTool('flow_env', {
    description: 'A flow\'s own env f-<flow>: a whole copy of fast or local with its scenario in, its data, values and addresses of its own. Work on one flow there (write, fix, play its spec), never on an env other flows use. up, down or status. stop_offered: stop the env the refusal names. flow_run of that one flow plays there by itself.',
    inputSchema: { flow: z.string().describe('flow:<slug>'), action: z.enum(['up', 'down', 'status']).default('status'), from: z.string().optional().describe('base env; default fast, else local'), stop_offered: z.boolean().default(false) },
  }, async ({ flow, action, from, stop_offered }) => {
    const w = ws(), slug = flow.replace(/^flow:/, '');
    if (action === 'status') return text(JSON.stringify(await flowEnvStatus(w, slug), null, 2));
    if (action === 'down') { const r = await flowEnvDown(w, slug); return text(`${instanceOf(slug)}: removed ${r.containers} containers, ${r.networks} networks, ${r.volumes} volumes${r.left.length ? `; still there: ${r.left.join(', ')}` : ''}`); }
    try {
      const r = await flowEnvUp(w, slug, { from, stopOffered: stop_offered });
      return text(`${r.instance} (from ${r.base}) ready in ${Math.round(r.ms / 1000)} s${r.scenario ? `; scenario ${r.scenario.slug} in` : ''}${r.stopped ? `; ${r.stopped} was stopped to make room` : ''}\n${r.addresses.map((a) => `${a.service} ${a.url}`).join('\n')}`);
    } catch (e) { return text(`${instanceOf(slug)} did not start: ${(e as Error).message}`); }
  });

  server.registerTool('flow_scaffold', {
    description: 'Write a flow\'s spec skeleton beside flow.md: prepare() per Precondición, step() per Paso (its validations among them). Never overwrites.',
    inputSchema: { flow: z.string().describe('flow:<slug>') },
  }, async ({ flow }) => {
    const w = ws(), id = flow.startsWith('flow:') ? flow : `flow:${flow}`;
    const p = loadKnowledge(w).byId.get(id);
    if (!p || p.type !== 'flow') return text(`no flow ${id}`);
    const file = join(w.root, specPath(p));
    if (existsSync(file)) return text(`${specPath(p)} already exists`);
    writeFileSync(file, scaffoldSpec(p));
    return text(`${specPath(p)} written. Fill every '…' and todo() from the app's templates (roles, labels and visible text), keep the titles equal to Pasos, follow guide:flujos-e2e (knowledge_shape flow has its rules), run it with flow_run until only its // app: expect.soft fail, then check.`);
  });

  server.registerTool('flow_run', {
    description: 'Play flows (default all with a spec) and keep their evidence. Waits up to `wait` s, then answers with the evidence or a run id for run_status. A flow whose scenario would delete data on the person\'s own env (local…) plays nothing there, confirm or not: play it in its own env (flow_env), where its scenario goes in without asking.',
    inputSchema: { flows: z.array(z.string()).optional(), affected: z.boolean().default(false).describe('only flows the working copies affect'), failed: z.boolean().default(false).describe('only flows whose last run failed unexpectedly'), env: z.string().optional().describe('default: one flow\'s own env (f-<flow>) when it is up, else the smallest env that runs them'), ephemeral: z.boolean().default(false).describe('a throwaway env for this run'), confirm: z.boolean().default(false).describe('the person agreed to what it deletes'),
    pw_trace: z.boolean().default(false).describe('also keep Playwright\'s trace.zip: UNMASKED, only for the person'), workers: z.number().int().min(1).max(8).optional().describe('runners at once; default by Docker memory, max 3'), wait: z.number().int().min(0).max(600).default(300) },
  }, async ({ flows, affected: onlyAffected, failed, env, ephemeral, confirm, pw_trace, workers, wait }) => {
    const w = ws();
    const picked = new Set(flows);
    if (failed) failedFlows(w, env).forEach((f) => picked.add(f));
    if (onlyAffected) {
      const im = await affected(w);
      im.flows.forEach((f) => picked.add(f.id.replace(/^flow:/, '')));
      if (!picked.size) return text(`no flow is affected by the current changes\n${renderImpact(im, 400)}`);
    }
    if (failed && !picked.size) return text('no flow failed unexpectedly in its last run');
    const pick = failed || onlyAffected ? [...picked] : flows;
    const name = env ?? (await runEnv(w, pick ?? []));
    const started = await asking(askAgain(w, name, 'flow_run', 'play each such flow in its own env (flow_env up, then flow_run of that flow: its scenario goes in there without asking)'), startRun(w, { env: name, flows: pick, ephemeral, workers, confirm: confirm && !keepsData(w, name), pwTrace: pw_trace }));
    if (typeof started !== 'string') return started;
    const id = started;
    const until = Date.now() + wait * 1000;
    while (Date.now() < until) {
      await new Promise((r) => setTimeout(r, 1000));
      const r = readRun(w, id);
      if (r?.phase === 'done') return text(summarize(r, traces(w, id)));
    }
    return text(`run ${id} is still ${readRun(w, id)?.phase}; follow it with run_status({run:"${id}"})`);
  });

  server.registerTool('run_status', {
    description: 'A run\'s phase and each flow\'s result so far.',
    inputSchema: { run: z.string() }, annotations: { readOnlyHint: true },
  }, async ({ run }) => {
    const w = ws(), r = readRun(w, run);
    if (!r) return text(`no run ${run}`);
    // Absolute paths: the trace can be read whole.
    const dir = join(runsDir(w), r.id);
    const files = (x: { trace?: string; video?: string }) => [x.trace ? `trace ${join(dir, x.trace)}` : '', x.video && existsSync(join(dir, x.video)) ? `video ${join(dir, x.video)}` : ''].filter(Boolean).join(', ');
    return text(`run ${r.id}: ${r.phase}, ${r.status}${r.error ? ` (${r.error})` : ''}\ndir ${dir}\n${Object.entries(r.results).map(([f, x]) => `${f}: ${x.status}${x.failedStep ? ` at step ${x.failedStep}` : ''}${files(x) ? `; ${files(x)}` : ''}`).join('\n')}`);
  });

  server.registerTool('where', {
    description: 'Where this workspace keeps each thing on this machine, with paths and sizes; with run, that run\'s files.',
    inputSchema: { run: z.string().optional().describe('a run id: its folder and files') }, annotations: { readOnlyHint: true },
  }, async ({ run }) => text(await whereText(ws(), run)));

  server.registerTool('run_evidence', {
    description: 'A run\'s evidence within a budget: results (each of a flow\'s Variantes on its own line), the failed step vs flow.md, the first anomaly chain, error logs. Drill down by flow+step (+variant), exchange or service.',
    inputSchema: { run: z.string(), flow: z.string().optional(), variant: z.string().optional().describe('one of the flow\'s Variantes: its play, not the first'), step: z.number().int().optional(), exchange: z.string().optional(), service: z.string().optional(), budget: z.number().int().min(200).max(4000).default(600) },
    annotations: { readOnlyHint: true },
  }, async ({ run, ...q }) => {
    const w = ws(), r = readRun(w, run);
    return text(r ? summarize(r, traces(w, run), q) : `no run ${run}`);
  });

  server.registerTool('session_start', {
    description: 'Open a live session: the person uses the app while every hop is read live. Read it with session_events, keep it with session_stop.',
    inputSchema: { env: z.string().optional(), title: z.string().optional().describe('what the person is going to try'), scenario: z.string().optional().describe('scn:<x>: applied first, and the app opens signed in as its setup left it'), confirm: z.boolean().default(false).describe('the person agreed to what it deletes'), browser: z.boolean().default(true).describe("open the app inside Laru's «En vivo»; false: they use their own browser"), phone: z.string().optional().describe('ios, android or the name of a simulator or emulator of this machine: the app opens in that phone\'s browser instead, its screen inside «En vivo»') },
  }, async ({ env, title, browser, scenario, confirm, phone }) => {
    const w = ws(), e = pickEnv(w, env), r = await asking(askAgain(w, e, 'session_start', 'start the session without the scenario'), startSession(w, { env: e, title, scenario, phone, confirm: confirm && !keepsData(w, e) }));
    if ('content' in r) return r;
    if (browser || phone) openSessionBrowser(w, r.id);
    return text(`session ${r.id} open on ${r.env}. ${phone ? `The app opens on the phone ${phone}, its screen inside «En vivo» (Laru\'s interface)` : browser ? 'The app opens inside «En vivo» (Laru\'s interface)' : 'Ask the person to use the app through its addresses (env_status)'}; ask them to say what they do; read it with session_events({session:"${r.id}"}).`);
  });

  server.registerTool('session_mark', {
    description: 'Mark what the person is about to do: a step until the next mark.',
    inputSchema: { session: z.string(), text: z.string() },
  }, async ({ session, text: what }) => { const m = markSession(ws(), session, what); return text(`mark ${m.n} in session ${session}`); });

  server.registerTool('session_events', {
    description: 'What a session saw since a cursor (ms; 0 all), within a budget: anomalies, each mark with its hops, the next cursor.',
    inputSchema: { session: z.string(), since: z.number().int().min(0).default(0), budget: z.number().int().min(200).max(4000).default(800) },
    annotations: { readOnlyHint: true },
  }, async ({ session, since, budget: b }) => { const w = ws(), { run, trace } = await sessionTrace(w, session); return text(sessionSummary(run, maskTrace(trace, sharedMasker(w, run.env)), since, b)); });

  server.registerTool('behavior_diff', {
    description: "How a run's story differs from the flow's approved behavior.yaml, per step: hops missing, new or with another cause; and its step screenshots against the approved ones (visual regression). Default: newest run.",
    inputSchema: { flow: z.string(), run: z.string().optional() }, annotations: { readOnlyHint: true },
  }, async ({ flow, run }) => {
    const w = ws(), a = readApproved(w, flow), slug = flow.replace(/^flow:/, '');
    if (!a) return text(`${flow} has no approved behavior yet: behavior_approve({flow:"${flow}"}) from a run whose story played every step`);
    const id = run ?? listRuns(w, 200).find((r) => r.results[slug] && r.results[slug].status !== 'cached')?.id;
    if (!id) return text(`${flow} has no run to compare`);
    const d = driftOf(a, behaviorIn(w, id, slug).behavior), v = readVisual(w, id, slug).diff;
    return text(`${d.length ? `run ${id}: ${d.length} hop(s) differ from the behavior approved in run ${a.approved.run}\n${d.map((x) => `«${x.step}» ${x.kind}: ${x.hop}${x.kind === 'cause' ? ` (was ⟵ ${x.was}, now ⟵ ${x.now})` : ''}`).join('\n')}` : `run ${id} does what run ${a.approved.run} approved`}${v ? `\nVisual regression:\n${visualLines(v).join('\n')}` : ''}`);
  });

  server.registerTool('behavior_approve', {
    description: "Approve runs' story as the flow's behavior.yaml, and the newest one's step screenshots as its visual baseline, only when the change is intended. Default: the newest 5 green runs; `run` for one.",
    inputSchema: { flow: z.string(), run: z.string().optional(), last: z.number().int().min(1).max(10).optional() },
  }, async ({ flow, run, last }) => { const r = approveBehavior(ws(), flow, { run, last }); return text(`${flow}: ${r.hops} hops approved from run ${r.run}${r.soft ? ` (${r.soft} step(s) with soft checks failing: the app's deviations)` : ''}${r.shots ? `, and its ${r.shots} step screenshot(s) as the visual baseline` : ''}; ${r.file}`); });

  server.registerTool('fidelity', {
    description: "How much an env looks like production, per participant (ref, profile, image, mocks, faults, limits, TLS, auth) against what the repos say production runs; ≠ marks a gap.",
    inputSchema: { env: z.string().optional() }, annotations: { readOnlyHint: true },
  }, async ({ env }) => { const w = ws(); return text(fidelityText(fidelity(w, pickEnv(w, env)))); });

  server.registerTool('scenario_list', {
    description: 'Scenarios (named system states) and, on an env, whether each is provisioned, from snapshots, replayed or broken.',
    inputSchema: { env: z.string().optional() }, annotations: { readOnlyHint: true },
  }, async ({ env }) => {
    const w = ws(), e = pickEnv(w, env);
    return text(listScenarios(w).map((s) => { const st = scenarioState(w, e, s.slug); return `${s.id} «${s.title}»${s.extends ? ` extends ${s.extends}` : ''}${s.data.length ? ` (data for ${s.data.map((d) => d.store).join(', ')})` : ''}: ${s.given.map((g) => g.what).join('; ')}${s.steps.length ? `\n  prepared by: ${s.steps.map((x, i) => `${i + 1}. ${x.step}${x.service ? ` (${x.service})` : ''}`).join(' ')}` : ''}\n  on ${e}: ${!st ? 'never provisioned' : st.broken ? `broken (${st.broken.split('\n')[0]})` : st.mode === 'snapshot' ? 'from snapshots' : `setup again each time; ${st.keeps.join(', ')} keep what they had`}`; }).join('\n') || 'no scenarios yet: write one with knowledge_write type scenario, and its <slug>.setup.ts beside scenario.md');
  });

  server.registerTool('scenario_synth', {
    description: "Made-up rows, as INSERTs, for a store's tables (ds:<store>) or one table (schema.table) and the tables it references, from the DDL in the repos (migrations, .sql): by column type and name, the same for the same seed, parents first, no key repeated, never real data. Save it as <slug>.<store>.sql beside a scenario.md: provisioning plays it on that store before the setup.",
    inputSchema: { target: z.string().describe('ds:<store> or schema.table'), rows: z.number().int().min(1).max(10_000).optional().describe('rows a table, 10 by default'), seed: z.string().optional().describe('the same seed gives the same rows'), dialect: z.enum(['postgres', 'mysql', 'mssql', 'oracle']).optional().describe("the SQL it is written in, when the store's image does not say it") }, annotations: { readOnlyHint: true },
  }, async ({ target, rows, seed, dialect }) => {
    const w = ws(), r = synthesize(w, graphOrNull(w), loadKnowledge(w), target, { rows, seed, dialect });
    return text(`${r.sql}${r.missing.length ? `\n-- no CREATE TABLE read for ${r.missing.join(', ')}: left out` : ''}`);
  });

  server.registerTool('scenario_apply', {
    description: 'Put an env in a scenario\'s state (stores, mocks, faults) and say who can sign in. On a flow\'s env it applies at once; on the person\'s own env (local…) it deletes nothing, confirm or not: it answers what it would delete and the person does it from Laru.',
    inputSchema: { scenario: z.string(), env: z.string().optional(), confirm: z.boolean().default(false).describe('the person agreed to what it deletes') }, annotations: { destructiveHint: true },
  }, async ({ scenario, env, confirm }) => {
    const w = ws(), e = pickEnv(w, env), r = await asking(askAgain(w, e, 'scenario_apply', 'apply it on a flow\'s env (f-<flow>)'), applyScenario(w, scenario, { env: e, confirm: confirm && !keepsData(w, e) }));
    if ('content' in r) return r;
    return text(`${scenario} applied on ${r.env} in ${(r.ms / 1000).toFixed(1)} s${r.provisioned ? ', its setup played' : ', from snapshots'}.${r.keeps.length ? ` ${r.keeps.join(', ')} keep what they had before.` : ''}\nwho can sign in: ${r.identities.map((i) => `${i.name} (${i.username ?? i.email ?? '-'})`).join(', ') || 'nobody named'}${r.signedIn ? '; the session browser opens signed in' : ''}`);
  });

  server.registerTool('session_to_flow', {
    description: "Draft a flow from a session: marks as Pasos, actions as Playwright, hops as observed.wait. Typed text is a '…' to write. Never overwrites.",
    inputSchema: { session: z.string(), in: z.string().describe('the container it lives in: mod:<x> or proc:<y>'), title: z.string().optional() },
  }, async ({ session, in: where, title }) => {
    const r = await sessionToFlow(ws(), session, { in: where, title });
    if (!r.ok) return text(`not drafted: ${r.issues.map((i) => `${i.at}: ${i.message}`).join('; ')}`);
    return text(`${r.id} drafted in ${r.spec}. To write (laru check):\n${r.checks.map((c) => `- line ${c.line ?? '-'} ${c.key}: ${c.message}`).join('\n') || '- nothing'}`);
  });

  server.registerTool('session_to_scenario', {
    description: "Draft a scenario from a session: scenario.md and its setup.ts. Write every '…' and todo(), then scenario_apply.",
    inputSchema: { session: z.string(), in: z.string().describe('the container it lives in: mod:<x> or app:<y>'), title: z.string().optional() },
  }, async ({ session, in: where, title }) => {
    const r = await sessionToScenario(ws(), session, { in: where, title });
    if (!r.ok) return text(`not drafted: ${r.issues.map((i) => `${i.at}: ${i.message}`).join('; ')}`);
    return text(`${r.id} drafted in ${r.setup}. Write its '…' and todo(), then scenario_provision / scenario_apply.`);
  });

  server.registerTool('session_stop', {
    description: 'Keep a session as a run (its marks are steps), readable with run_evidence.',
    inputSchema: { session: z.string() },
  }, async ({ session }) => {
    const r = await stopSession(ws(), session);
    return text(r.status === 'error' ? `session ${session} could not be kept: ${r.error}` : `session ${session} kept: ${r.results.session?.steps ?? 0} marks; run_evidence({run:"${session}"}), dir ${join(runsDir(ws()), session)}`);
  });

  server.registerTool('run_cancel', {
    description: 'Stop a run: its runner and, for an ephemeral run, its env.',
    inputSchema: { run: z.string() }, annotations: { destructiveHint: true },
  }, async ({ run }) => text((await cancelRun(ws(), run)) ? `run ${run} cancelled` : `run ${run} is not running`));

  // ---------- mocks and faults ----------
  const fault = z.object({ latency: z.number().int().min(0).optional(), status: z.number().int().min(100).max(599).optional(), abort: z.boolean().optional(), timeout: z.boolean().optional(), bandwidth: z.number().int().min(1).optional(), slowAfter: z.number().int().min(0).optional(), p: z.number().min(0).max(1).optional(), from: z.string().optional(), path: z.string().optional(), method: z.string().optional(), code: z.number().int().min(1).max(99999).optional().describe('provider code (e.g. Twilio 30003) with method DELIVERY on a sink') });
  server.registerTool('fault_set', {
    description: 'Inject live faults into a service\'s traffic: latency, status, abort, timeout, bandwidth; by caller, path regex, method, probability. Empty rules clear it, and bring it back if a chaos run left it down.',
    inputSchema: { env: envArg, service: z.string(), rules: z.array(fault) }, annotations: { destructiveHint: true },
  }, async ({ env, service: svc, rules }) => {
    const w = ws(), name = pickEnv(w, env);
    // empty rules also bring back a piece a chaos run left down
    if (!rules.length) { clearFaults(w, name, svc); if (readRules(w, name).down?.includes(svc)) setDown(w, name, svc, false); return text(`faults of ${svc} cleared`); }
    const r = setFaults(w, name, svc, rules, false);
    return text(`${svc}: ${JSON.stringify(r.faults[svc])} (live until the next env_up; laru fault save keeps them)`);
  });
  server.registerTool('mock_mode', {
    description: 'Switch a mock\'s mode live: contract (from OpenAPI), record, simulate (recordings only), spy, script.',
    inputSchema: { env: envArg, service: z.string(), mode: z.enum(['contract', 'record', 'simulate', 'spy', 'script']) }, annotations: { destructiveHint: true },
  }, async ({ env, service: svc, mode }) => { const w = ws(); setMockMode(w, pickEnv(w, env), svc, mode); return text(`${svc} is now ${mode}`); });
  server.registerTool('mock_list', {
    description: 'Mocks and live faults of an env.',
    inputSchema: { env: envArg }, annotations: { readOnlyHint: true },
  }, async ({ env }) => { const w = ws(); const r = readRules(w, pickEnv(w, env)); return text(JSON.stringify({ mocks: r.mocks, faults: r.faults }, null, 2)); });

  // ---------- mail and text messages: the env's mailbox ----------
  const row = (r: ReturnType<typeof mail.list>['messages'][number]) => ({ id: r.id, kind: r.kind, at: new Date(r.t).toISOString(), from: r.from, to: r.to, subject: r.subject, attachments: r.attachments, codes: r.codes, status: r.status, ...(r.service ? { service: r.service } : {}), ...(r.lints.length ? { lints: r.lints } : {}) });
  server.registerTool('mail_list', {
    description: 'Mail and SMS an env received. No id: list, newest first, by kind, query (de: para: asunto: tiene:adjunto código:, - negates), since. id: one message with codes and links UNMASKED, part text|html|source|headers. wait: s for the next match.',
    inputSchema: { env: envArg, id: z.string().optional(), kind: z.enum(['mail', 'sms', 'all']).optional(), query: z.string().optional(), since: z.number().optional(), limit: z.number().int().min(1).max(200).optional(), wait: z.number().min(1).max(60).optional(), part: z.enum(['text', 'html', 'source', 'headers']).optional() }, annotations: { readOnlyHint: true },
  }, async ({ env, id, kind, query, since, limit, wait, part }) => {
    const w = ws(), name = pickEnv(w, env);
    // codes and links as received; the vault's values never, whatever `mask` says: the answer leaves the machine
    const say = (t: string) => text(mail.vault(w, name, { always: true }).known(t));
    if (id) {
      const m = mail.message(w, name, id);
      if (!m) return say(`no message ${id} in ${name}`);
      if (part === 'html') return say(mail.part(w, name, id, 'html').body.toString());
      if (part === 'source') return say(mail.part(w, name, id, 'eml').body.toString('latin1').slice(0, 256 * 1024));
      if (part === 'headers') return say(JSON.stringify({ headers: m.headers, envelope: m.envelope, session: m.session, attachments: m.attachments_ }, null, 2));
      return say(JSON.stringify({ ...row(m), unmasked: 'codes and links are shown as received', text: m.text, links: m.links, remote: m.remote, attachments: m.attachments_, ...(m.segments ? { segments: m.segments, states: m.states } : {}) }, null, 2));
    }
    const k = kind === 'mail' || kind === 'sms' ? kind : undefined;
    if (wait) { const hit = await mail.wait(w, name, { kind: k, query, since, ms: wait * 1000 }); return say(hit ? JSON.stringify(row(hit), null, 2) : `nothing arrived in ${wait} s`); }
    const r = mail.list(w, name, { kind, query, since, limit: limit ?? 50 });
    return say(JSON.stringify({ counts: r.counts, messages: r.messages.map(row) }, null, 2));
  });
  server.registerTool('mail_clear', {
    description: 'Empty an env\'s mailbox, or delete some messages (ids). Without confirm it only says what it would delete.',
    inputSchema: { env: envArg, ids: z.array(z.string()).optional(), confirm: z.boolean().optional() }, annotations: { destructiveHint: true },
  }, async ({ env, ids, confirm }) => {
    const w = ws(), name = pickEnv(w, env), n = mail.list(w, name).counts.all;
    if (!confirm) return text(ids?.length ? `would delete ${ids.length} message(s) of ${name}; pass confirm: true` : `would delete the ${n} message(s) of ${name}; pass confirm: true`);
    await (ids?.length ? mail.remove(w, name, ids) : mail.clear(w, name));
    return text(ids?.length ? `${ids.length} message(s) deleted` : `the mailbox of ${name} is empty`);
  });
  server.registerTool('mail_enable', {
    description: 'Give an env sinks for the mail and SMS the app sends (writes envs/<as>.yaml). Without confirm it shows the plan.',
    inputSchema: { env: envArg, as: z.string().optional().describe('name of the new env; default the same env'), confirm: z.boolean().optional() }, annotations: { destructiveHint: true },
  }, async ({ env, as, confirm }) => { const w = ws(); return text(JSON.stringify(mail.enable(w, pickEnv(w, env), { as, confirm }), null, 2)); });
  server.registerTool('sms', {
    description: 'status: mark a kept SMS delivered/undelivered/failed (calls the app\'s webhook); reply: send the app an incoming SMS. Both stay in the env.',
    inputSchema: { env: envArg, action: z.enum(['status', 'reply']), id: z.string().optional(), status: z.enum(['sent', 'delivered', 'undelivered', 'failed']).optional(), code: z.number().int().optional(), from: z.string().optional(), body: z.string().optional() },
  }, async ({ env, action, id, status: st, code, from, body }) => {
    const w = ws(), name = pickEnv(w, env);
    if (action === 'status') { if (!id || !st) return text('status needs id and status'); return text(JSON.stringify(await mail.smsStatus(w, name, id, st, code))); }
    if (!from || !body) return text('reply needs from and body');
    return text(JSON.stringify(await mail.smsReply(w, name, from, body)));
  });

  // ---------- queues and storage ----------
  const broker = z.enum(['kafka', 'rabbitmq']).optional().describe('which broker; default the env\'s only one, Kafka when it has both');
  server.registerTool('queue_topics', {
    description: 'Kafka topics with counts and group lag; RabbitMQ queues with messages, consumers and bindings.',
    inputSchema: { env: envArg }, annotations: { readOnlyHint: true },
  }, async ({ env }) => {
    const w = ws(), name = pickEnv(w, env), all = await brokersOf(w, name);
    if (!all.length) return text(`${name} has no running Kafka or RabbitMQ`);
    const parts: string[] = [];
    for (const { kind } of all) {
      if (kind === 'kafka') {
        const b = await kafka.brokerOf(w, name);
        const [ts, gs] = await Promise.all([kafka.topics(b), kafka.groups(b)]);
        parts.push(ts.map((t) => `${t.name}: ${t.messages} messages, ${t.partitions.length} partitions${[...new Set(gs.filter((g) => g.topic === t.name).map((g) => g.group))].map((g) => `; ${g} lag ${gs.filter((x) => x.group === g && x.topic === t.name).reduce((n, x) => n + (x.lag ?? 0), 0)}`).join('')}`).join('\n') || 'no topics');
      } else {
        const r = await rabbit.rabbitOf(w, name);
        const [qs, bs] = await Promise.all([rabbit.queues(r), rabbit.bindings(r, masker(w, name))]);
        parts.push(qs.map((q) => `${q.name}: ${q.messages} messages, ${q.consumers} consumers${bs.filter((b) => b.destination_name === q.name && b.source_name).map((b) => `; bound to ${b.source_name}${b.routing_key ? ` (${b.routing_key})` : ''}`).join('')}`).join('\n') || 'no queues');
      }
    }
    return text(all.length === 1 ? parts[0] : all.map((b, i) => `${b.kind} ${b.service}:\n${parts[i]}`).join('\n\n'));
  });
  server.registerTool('queue_peek', {
    description: 'Last messages of a Kafka topic, or first of a RabbitMQ queue taken and put back (RabbitMQ marks each one redelivered; a quorum queue needs reorder: true as its order changes). Masked.',
    inputSchema: { env: envArg, topic: z.string().describe('a Kafka topic, or a RabbitMQ queue'), limit: z.number().int().min(1).max(50).default(10), broker, reorder: z.boolean().default(false).describe('quorum queue: accept that read messages go back to its end') }, annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false },
  }, async ({ env, topic, limit, broker: named, reorder }) => {
    const w = ws(), name = pickEnv(w, env);
    if ((await pickBroker(w, name, named)) === 'rabbitmq') {
      const msgs = await rabbit.get(await rabbit.rabbitOf(w, name), topic, masker(w, name), limit, reorder);
      return text(cap(msgs.map((x) => `${x.exchange || '(default)'} ${x.routing_key}${x.redelivered ? ' redelivered' : ''}${x.truncated ? ' (first 50 KB)' : ''} ${x.payload}`).join('\n') || 'no messages'));
    }
    const b = await kafka.brokerOf(w, name);
    return text(cap((await kafka.peek(w, name, b, topic, limit, masker(w, name))).map((m) => `${new Date(m.t).toISOString()} ${m.topic}/${m.partition}@${m.offset}${m.key ? ` key=${m.key}` : ''} ${m.value ?? ''}`).join('\n') || 'no messages'));
  });
  server.registerTool('queue_publish', {
    description: 'Publish one message to a Kafka topic or a RabbitMQ exchange+routing key. Consumers act on it.',
    inputSchema: { env: envArg, topic: z.string().describe('a Kafka topic, or a RabbitMQ routing key'), value: z.string(), key: z.string().optional().describe('Kafka message key'), exchange: z.string().optional().describe('RabbitMQ exchange; default the default exchange'), broker },
    annotations: { destructiveHint: true },
  }, async ({ env, topic, value, key, exchange, broker: named }) => {
    const w = ws(), name = pickEnv(w, env);
    if ((await pickBroker(w, name, named)) === 'rabbitmq') return text((await rabbit.publish(await rabbit.rabbitOf(w, name), exchange ?? '', topic, value)) ? `published to ${topic}` : `not routed: nothing is bound to ${topic}`);
    await kafka.publish(await kafka.brokerOf(w, name), topic, value, key);
    return text(`published to ${topic}`);
  });

  // ---------- Redis and MongoDB ----------
  const redisService = z.string().optional().describe('the Redis service; default the first one');
  server.registerTool('redis_keys', {
    description: 'Keys of an env\'s Redis (or Valkey) matching a glob pattern, masked.',
    inputSchema: { env: envArg, service: redisService, pattern: z.string().default('*'), limit: z.number().int().min(1).max(500).default(200) }, annotations: { readOnlyHint: true },
  }, async ({ env, service: svc, pattern, limit }) => { const w = ws(), name = pickEnv(w, env); return text((await redis.scan(await redis.redisOf(w, name, svc), masker(w, name), pattern, limit)).join('\n') || 'no keys'); });
  server.registerTool('redis_get', {
    description: 'One Redis key: type, TTL, size and value by type (capped; truncated/cut say so), masked.',
    inputSchema: { env: envArg, service: redisService, key: z.string() }, annotations: { readOnlyHint: true },
  }, async ({ env, service: svc, key }) => { const w = ws(), name = pickEnv(w, env); return text(cap(JSON.stringify(await redis.read(await redis.redisOf(w, name, svc), key, masker(w, name)), null, 2))); });
  server.registerTool('redis_del', {
    description: 'Delete one Redis key of an env. The services lose whatever it held (a session, a cache entry).',
    inputSchema: { env: envArg, service: redisService, key: z.string() }, annotations: { destructiveHint: true },
  }, async ({ env, service: svc, key }) => { const w = ws(); return text((await redis.del(await redis.redisOf(w, pickEnv(w, env), svc), key)) ? `${key} deleted` : `${key} did not exist`); });

  const mongoService = z.string().optional().describe('the MongoDB service; default the first one');
  server.registerTool('mongo_dbs', {
    description: 'Databases of an env\'s MongoDB with their size on disk.',
    inputSchema: { env: envArg, service: mongoService }, annotations: { readOnlyHint: true },
  }, async ({ env, service: svc }) => { const w = ws(); return text((await mongo.dbs(await mongo.mongoOf(w, pickEnv(w, env), svc))).map((d) => `${d.name}: ${d.sizeOnDisk} bytes${d.empty ? ', empty' : ''}`).join('\n')); });
  server.registerTool('mongo_collections', {
    description: 'Collections and views of a MongoDB database, each collection with its estimated document count and its indexes.',
    inputSchema: { env: envArg, service: mongoService, db: z.string() }, annotations: { readOnlyHint: true },
  }, async ({ env, service: svc, db }) => {
    const w = ws();
    return text((await mongo.collections(await mongo.mongoOf(w, pickEnv(w, env), svc), db)).map((c) => `${c.name} (${c.count === null ? c.type : `${c.count} documents`}): ${c.indexes.map((i) => `${i.unique ? 'unique ' : ''}${JSON.stringify(i.key)}`).join(', ') || 'no indexes'}`).join('\n') || 'no collections');
  });
  server.registerTool('mongo_find', {
    description: 'Documents of a collection as Extended JSON, masked, read-only. filter, sort, projection are Extended JSON text; page with limit and skip.',
    inputSchema: { env: envArg, service: mongoService, db: z.string(), collection: z.string(), filter: z.string().optional(), sort: z.string().optional(), projection: z.string().optional(), limit: z.number().int().min(1).max(100).default(20), skip: z.number().int().min(0).default(0) },
    annotations: { readOnlyHint: true },
  }, async ({ env, service: svc, ...q }) => {
    const w = ws(), name = pickEnv(w, env), r = await mongo.find(await mongo.mongoOf(w, name, svc), q, masker(w, name));
    return text(cap([...r.docs.map((d) => JSON.stringify(d)), `(${r.docs.length} documents${r.more ? `, more: skip ${q.skip + r.docs.length}` : ''}, ${r.ms} ms)`].join('\n')));
  });
  server.registerTool('mongo_get', {
    description: 'One MongoDB document by its _id (a 24-hex ObjectId, a string, or Extended JSON such as {"$oid":"…"} or 42), masked.',
    inputSchema: { env: envArg, service: mongoService, db: z.string(), collection: z.string(), id: z.string() }, annotations: { readOnlyHint: true },
  }, async ({ env, service: svc, db, collection, id }) => {
    const w = ws(), name = pickEnv(w, env), d = await mongo.get(await mongo.mongoOf(w, name, svc), db, collection, id, masker(w, name));
    return text(d === null ? `no document with _id ${id} in ${db}.${collection}` : cap(JSON.stringify(d, null, 2)));
  });
  server.registerTool('storage_ls', {
    description: 'Buckets of an env\'s MinIO (no path), or the objects under bucket[/prefix].',
    inputSchema: { env: envArg, path: z.string().default(''), recursive: z.boolean().default(false) }, annotations: { readOnlyHint: true },
  }, async ({ env, path: at, recursive }) => {
    const w = ws(), s = await storage.storeOfEnv(w, pickEnv(w, env));
    return text((await storage.ls(s, at, recursive)).map((e) => `${e.type === 'folder' ? 'd' : '-'} ${e.size} ${e.lastModified} ${e.key}`).join('\n') || 'empty');
  });

  server.registerTool('impact', {
    description: 'What uncommitted changes touch: services, endpoints, contracts, broken conventions, moved pieces, and the flows to run, with reasons.',
    inputSchema: { budget }, annotations: { readOnlyHint: true },
  }, async ({ budget: b }) => text(renderImpact(await affected(ws()), b)));

  server.registerTool('security_context', {
    description: 'The application\'s security in one read, or one service\'s. It opens with a summary: the open findings by severity and the gravest, and each test against the running app (authz, injection, sessions, fuzz, ZAP, chaos, stored secrets) and each check of the code and its build (libraries, infrastructure, supply chain), when it last ran or the command that runs it. Then every part: attack surface, libraries and their reach, supply chain, trust zones, sensitive data (canaries, excess exposure, stored secrets), authorization, injection, sessions, fuzzing, ZAP, infrastructure, what the code and the runs showed, the threat model (abuse cases, chaos, decisions, suggestions) and what is missing. Ask one part alone (part) to keep it short. Read it before changing anything about authentication, authorization, data or an external call.',
    inputSchema: { service: z.string().optional().describe('svc:x; the whole application when omitted'), part: z.enum(SECURITY_PARTS as [string, ...string[]]).optional().describe('only this part, without the summary') }, annotations: { readOnlyHint: true },
  }, async ({ service, part }) => {
    const w = ws();
    const k = loadKnowledge(w);
    return text(securityText(securityContext(k, graphOrNull(w), lastAudit(w), await findingsOf(w), service, await securityInputs(w, k)), part));
  });

  server.registerTool('security_authz', {
    description: 'Authorization tests against an env that runs: every contract operation sent with no session and as each identity of the scenario applied there (signed in the way the flows sign in), and what the app did set against the operation\'s «Auth». It sends mutations too, so it runs only on a flow\'s env (f-<flow>, from flow_env) unless disposable says the env can be thrown away. Each operation that lets in who its «Auth» leaves out becomes an authz-open finding.',
    inputSchema: { env: z.string().describe('a flow\'s env, f-<flow>'), disposable: z.boolean().optional().describe('true only when the user said this env can be thrown away') }, annotations: { destructiveHint: true },
  }, async ({ env, disposable }) => text(authzLines(await testAuthzOn(ws(), env, { disposable })).join('\n')));

  server.registerTool('security_fuzz', {
    description: 'Fuzzing from the contracts against an env that runs: each contract operation\'s request (its example, or what a flow sent it) sent again with one input changed at a time (the wrong type, null, a very long text, an extreme or negative number, a field it does not declare), as the first caller the app lets in. It sends writes too, so it runs only on a flow\'s env (f-<flow>, from flow_env) unless disposable says the env can be thrown away. A server error, an answer that shows the app\'s insides or a wrong input taken as good becomes a fuzz finding.',
    inputSchema: { env: z.string().describe('a flow\'s env, f-<flow>'), disposable: z.boolean().optional().describe('true only when the user said this env can be thrown away') }, annotations: { destructiveHint: true },
  }, async ({ env, disposable }) => text(fuzzLines(await testFuzzOn(ws(), env, { disposable })).join('\n')));

  server.registerTool('security_supply', {
    description: 'The supply chain of the workspace, from what is on this machine (nothing asked of a registry): each library a service runs, at its locked version, with the licence its own files say (node_modules, the package-lock, the POM in the local Maven repository and its parents) against policies.licencias in laru.yaml (prohibidas, permitidas; with none, AGPL, GPL and SSPL are refused); each lockfile with packages that have no integrity hash, come over plain http or from git or a folder; a manifest with no lockfile; a direct dependency one letter from a well-known package (typosquatting). What breaks it becomes a supply-chain finding.',
    inputSchema: {}, annotations: { readOnlyHint: true },
  }, async () => { const w = ws(); return text(supplyLines(saveSupply(w, auditSupply(w, loadGraph(w)))).join('\n')); });

  server.registerTool('security_infra', {
    description: 'The infrastructure configuration of every project of the workspace: its Dockerfiles, Kubernetes manifests, Helm charts and Terraform with Trivy\'s config checks (a pinned container with no network, the project read-only), and its compose files with Laru\'s own: a privileged container, Docker\'s socket mounted, the host\'s network or processes, every capability, an image with no version, a secret written as a literal. Each failed check becomes an iac-misconfig finding, high and critical ones errors.',
    inputSchema: {}, annotations: { readOnlyHint: true },
  }, async () => text(iacLines(await auditInfra(ws())).join('\n')));

  server.registerTool('security_hashes', {
    description: 'What the env\'s stores keep in each column classified as secret (a Data model\'s class, else its name: password, token, recovery code, api key): up to 50 values of each read as the read-only identity and judged by their shape, a slow hash (bcrypt, argon2, scrypt, PBKDF2), a fast digest (MD5/SHA, no salt) or the secret as given. Only the counts come back, never a value. It only reads, so any env that runs will do. A column with a value as given, or only fast digests, becomes a secret-stored-plain finding.',
    inputSchema: { env: envArg }, annotations: { readOnlyHint: true },
  }, async ({ env }) => { const w = ws(); return text(hashLines(await testHashesOn(w, pickEnv(w, env))).join('\n')); });

  // ---------- red team: the agent attacks the running app, against the clock, in a recorded session ----------
  server.registerTool('redteam_start', {
    description: 'Open a red-team round: you attack the app running in a flow\'s env (or one disposable) as an attacker would, for a fixed time, inside a live session that records every hop. It answers the plan of attack from what Laru knows (open threats, endpoints that ask for nobody, operations with no «Auth», inputs that reach a query, threats no abuse case attempts), the env\'s addresses and who can sign in. Attack only that env, with your own tools (HTTP requests, the browser); session_mark before each attempt; redteam_found for each attack that works; redteam_stop at the end.',
    inputSchema: { env: z.string().describe('a flow\'s env, f-<flow>'), minutes: z.number().int().min(5).max(120).optional().describe('how long the round lasts, 30 by default'), goal: z.string().optional().describe('what to go after, when the person said'), disposable: z.boolean().optional().describe('true only when the user said this env can be thrown away') }, annotations: { destructiveHint: true },
  }, async ({ env, minutes, goal, disposable }) => {
    const w = ws(), k = loadKnowledge(w), r = await startRedTeam(w, { env, minutes, goal, disposable }), st = await status(w, env), applied = appliedOn(w, env);
    const who = (applied ? scenarioState(w, env, applied.slug)?.identities ?? [] : []).map((i) => `${i.name}${i.email ?? i.username ? ` (${i.email ?? i.username})` : ''}`);
    const c = securityContext(k, graphOrNull(w), lastAudit(w), await findingsOf(w), undefined, await securityInputs(w, k));
    return text(redTeamBrief(c, r, { addresses: st.addresses.map((a) => `${a.service} ${a.url ?? ''}`.trim()), who }));
  });
  server.registerTool('redteam_found', {
    description: 'Note an attack that worked in a red-team round, with the requests that did it, as you sent them: each one\'s service of the env (as the env names it, with its port when it has several), method, path, body, as which identity of the scenario (none: no session) and the status it got. It is marked in the session; when the round stops it becomes the draft of an abuse case.',
    inputSchema: { session: z.string(), what: z.string().describe('what the attack achieved, in a sentence'), threat: z.string().optional().describe('the threat it proves: its STRIDE and element, as the model says it'),
      requests: z.array(z.object({ service: z.string(), port: z.number().int().optional(), method: z.string(), path: z.string(), body: z.string().optional(), as: z.string().optional(), got: z.number().int().optional() })).min(1) },
  }, async ({ session, what, threat, requests }) => { const r = noteRedTeam(ws(), session, { what, ...(threat ? { threat } : {}), requests }); return text(`finding ${r.found.length} noted in round ${session}`); });
  server.registerTool('redteam_stop', {
    description: 'End a red-team round: its session is kept as a run, and each attack that worked is written as the draft of an abuse case in «Seguridad» (the application\'s docs/security/, apart from the modules\' journeys): a flow of kind abuse with its steps and a spec that replays the requests, signed in the way the flows sign in, and passes when the app refuses them. Fill in what the spec marks todo (a value from an earlier answer), play it, and add flow:<it> to its threat\'s «Evidence».',
    inputSchema: { session: z.string(), in: z.string().optional().describe('only to write them elsewhere than «Seguridad»: mod:<x>') }, annotations: { destructiveHint: true },
  }, async ({ session, in: where }) => {
    const { round, drafts } = await stopRedTeam(ws(), session, { in: where });
    return text([...redTeamLines(round), ...drafts.map((d) => `- draft ${d.n}: ${d.problem ? `${d.id ?? ''} not written: ${d.problem}` : `${d.id}, spec ${d.spec}`}`), ...(round.found.length ? ['Fill in each spec\'s todo, play it (it fails while the app still falls for the attack), and once the app refuses it add flow:<it> to the threat\'s «Evidence».'] : [])].join('\n'));
  });
  server.registerTool('security_replay', {
    description: 'The vulnerabilities Laru found that an abuse case can replay, each by its key: an operation that let in who its «Auth» leaves out, an injection that hit, an input the fuzzer broke the app with, a ZAP alert of high or medium risk, a weak session, an attack of a red-team round, a threat no abuse case attempts; with how its case stands (none, not run, still reproduces, refused). With a key, writes its abuse case in «Seguridad» (docs/security/<slug>/, apart from the modules\' journeys): a draft flow of kind abuse whose spec sends the request as it went, as the identity that sent it signed in the way the flows sign in, and passes once the app holds (refuses it, answers without failing inside, or no longer shows the attack\'s sign). What no request can show (a forged token, a threat) is left marked todo for you to write. Play it with flow_run: it fails while the app still falls for it.',
    inputSchema: { key: z.string().optional().describe('the vulnerability to write the case of, as the list says it; none to list them'), in: z.string().optional().describe('only to write it elsewhere than «Seguridad»: mod:<x>') },
    annotations: { destructiveHint: true },
  }, async ({ key, in: where }) => {
    const w = ws();
    if (!key) return text(replayLines(await replays(w)).join('\n'));
    const r = await writeReplay(w, key, { in: where });
    return text(r.problem ? `${r.id ?? key}: ${r.problem}` : `${r.id} written in «Seguridad», spec ${r.spec}. ${r.replay.attack.requests.length ? 'Play it (flow_run): it fails while the app falls for it.' : 'Write what its spec marks todo, then play it.'}`);
  });

  server.registerTool('security_chaos', {
    description: 'Chaos that verifies the threat model\'s threats of denial of service, on an env that runs: for each one (or the one on element), the piece it fears falling (the element, or the far end of its flow: svc:api -> ext:stripe takes stripe down) is taken down in the tap (every connection cut, new ones refused, whatever a scenario\'s faults say) while the flows whose last run used it and passed play again, then it is brought back. Every flow passing says the app holds without it; one failing says how far its fall reaches, a chaos finding unless the threat\'s risk is accepted. «chaos» in a threat\'s «Evidence» asks for this to hold. Its run is kept apart: each flow\'s last result stays its last normal run. It plays flows that write, so it runs only on a flow\'s env (f-<flow>, from flow_env) unless disposable says the env can be thrown away.',
    inputSchema: { env: z.string().describe('a flow\'s env, f-<flow>'), element: z.string().optional().describe('only the threat on this element or piece (ds:replica)'), disposable: z.boolean().optional().describe('true only when the user said this env can be thrown away') }, annotations: { destructiveHint: true },
  }, async ({ env, element, disposable }) => text(chaosLines(await testChaosOn(ws(), env, { disposable, element })).join('\n')));

  server.registerTool('security_zap', {
    description: 'Active DAST with OWASP ZAP (a pinned container on the env\'s own network, nothing outside the env in its scope) against an env that runs: each contract operation\'s request (its example, or what a flow sent it) sent, read by ZAP\'s passive rules, then every input attacked by its active rules (injections, path traversal, command execution…), with a flow\'s session (an admin\'s when one signs in). It takes up to about 20 minutes and sends writes, so it runs only on a flow\'s env (f-<flow>, from flow_env) unless disposable says the env can be thrown away. An alert of medium or high risk becomes a zap finding.',
    inputSchema: { env: z.string().describe('a flow\'s env, f-<flow>'), disposable: z.boolean().optional().describe('true only when the user said this env can be thrown away') }, annotations: { destructiveHint: true },
  }, async ({ env, disposable }) => text(zapLines(await testZapOn(ws(), env, { disposable })).join('\n')));

  server.registerTool('security_session', {
    description: 'Session and token tests against an env that runs, signed in the way the flows sign in: a JWT with alg none, one with a wrong signature, the key that signs them among the secrets written in the code, one that expired, the token after its sign-out; and wrong passwords and recovery codes in a row (is there a limit?). It can lock accounts, so it runs only on a flow\'s env (f-<flow>, from flow_env) unless disposable says the env can be thrown away. Each weakness becomes a session-weak finding.',
    inputSchema: { env: z.string().describe('a flow\'s env, f-<flow>'), disposable: z.boolean().optional().describe('true only when the user said this env can be thrown away') }, annotations: { destructiveHint: true },
  }, async ({ env, disposable }) => text(sessionLines(await testSessionsOn(ws(), env, { disposable })).join('\n')));

  server.registerTool('security_inject', {
    description: 'Injection tests guided by the traces, against an env that runs: each parameter the last runs show reaching a query, an outgoing URL or the answer is sent again with the payloads of where it goes (a quote and a true/false pair for SQL, an address on this machine for an outgoing URL, template expressions for the answer), as the first caller the app lets in. It sends writes too, so it runs only on a flow\'s env (f-<flow>, from flow_env) unless disposable says the env can be thrown away. Each payload the app takes as code becomes an injection finding.',
    inputSchema: { env: z.string().describe('a flow\'s env, f-<flow>'), disposable: z.boolean().optional().describe('true only when the user said this env can be thrown away') }, annotations: { destructiveHint: true },
  }, async ({ env, disposable }) => {
    const w = ws(), k = loadKnowledge(w), r = await testInjectionOn(w, env, { disposable });
    return text(injectionLines(securityContext(k, null, null, [], undefined, { ...(await securityInputs(w, k)), injection: r }).injection).join('\n'));
  });

  server.registerTool('findings', {
    description: 'Where code, documentation and runs disagree (open ones only).',
    inputSchema: { env: envArg, type: z.string().optional() }, annotations: { readOnlyHint: true },
  }, async ({ env, type }) => {
    const open = (await findingsOf(ws(), env)).filter((f) => !f.accepted && (!type || f.type === type));
    return text(open.length ? open.map((f) => `${f.type} ${f.key}: ${f.message}${f.evidence ? ` (${f.evidence})` : ''}`).join('\n') : 'no open findings');
  });

  // ---------- what the CLI measures and reports ----------
  // The answer is what `laru <command>` prints for this workspace, both streams in order: the CLI's own command, so the
  // two never say different things. A command that finds something to fix ends with 1: that is an answer, not an error.
  const laru = (argv: string[]) => new Promise<ReturnType<typeof text>>((done) => {
    const out: string[] = [];
    const child = spawn(process.execPath, [join(import.meta.dirname, '..', 'bin', 'laru.js'), '-C', root, ...argv], { cwd: root, stdio: ['ignore', 'pipe', 'pipe'] });
    child.stdout.on('data', (b: Buffer) => out.push(String(b)));
    child.stderr.on('data', (b: Buffer) => out.push(String(b)));
    child.on('error', (e) => done(text(e.message)));
    child.on('close', () => done(text(cap(out.join('').trimEnd() || `laru ${argv.join(' ')}: nothing to say`, 20000))));
  });
  const opt = (flag: string, v: string | number | boolean | undefined) => (v === undefined || v === false ? [] : v === true ? [flag] : [flag, String(v)]);
  const repoArg = z.string().describe('a project of the workspace (its repo name)');
  const specArg = z.string().optional().describe('sp:<id>; default the Spec of the branch the project\'s checkout is on');
  const read = { readOnlyHint: true };

  server.registerTool('tests_coverage', {
    description: 'Every test of a project with coverage (JaCoCo for Maven and Gradle, Vitest\'s or Jest\'s own): what its tests run of its code, by file. Kept as the project\'s coverage, which tests_diff_coverage reads.',
    inputSchema: { repo: repoArg },
  }, async ({ repo }) => laru(['tests', 'coverage', repo]));

  server.registerTool('tests_diff_coverage', {
    description: 'How much of the lines changed since the reference the project\'s tests run, against the minimum (policies.cobertura, 80 %): each file\'s lines that did not run. Reads the last tests_coverage; it says when that is older than the change.',
    inputSchema: { repo: repoArg, base: z.string().optional().describe('the commit to compare with; default the reference branch') }, annotations: read,
  }, async ({ repo, base }) => laru(['tests', 'diff-coverage', repo, ...opt('--base', base)]));

  server.registerTool('tests_mutation', {
    description: 'Mutation testing of what changed since the reference, with each ecosystem\'s own tool (Stryker, PIT…): the mutants the tests did not kill, by file and line, and the score against policies.mutacion. Slow: minutes.',
    inputSchema: { repo: repoArg, base: z.string().optional().describe('the commit to compare with; default the reference branch') },
  }, async ({ repo, base }) => laru(['tests', 'mutation', repo, ...opt('--base', base)]));

  server.registerTool('gate', {
    description: 'The quality gates, as the CI decides them: the check\'s errors and each policy of laru.yaml (documentation, coverage, mutation, vulnerabilities, images, secrets, flaky tests, visual regression…), each passed or failed with why.',
    inputSchema: {}, annotations: read,
  }, async () => laru(['gate']));

  server.registerTool('contract_changes', {
    description: 'What changed in the contracts since their last version (contract pieces since the workspace\'s tag, OpenAPI files since their project\'s), each change BREAKING or compatible. Run it before publishing a contract change.',
    inputSchema: { since: z.string().optional().describe('a git ref to compare with instead of the last tag') }, annotations: read,
  }, async ({ since }) => laru(['docs', 'contract-changes', ...opt('--since', since)]));

  server.registerTool('traceability', {
    description: 'The traceability matrix: each acceptance criterion (Specs, modules) and use case, the flow and the code tests that prove it, and its last result; what nothing proves yet.',
    inputSchema: {}, annotations: read,
  }, async () => laru(['docs', 'trace']));

  server.registerTool('release_notes', {
    description: 'What each project\'s next version brings since its last tag, from the documentation and git: Specs done, ADRs accepted, commits by kind, and the next semver.',
    inputSchema: { repo: z.string().optional().describe('one project; default every git project'), since: z.string().optional().describe('the tag to start from; default the last one') }, annotations: read,
  }, async ({ repo, since }) => laru(['docs', 'release-notes', ...(repo ? [repo] : []), ...opt('--since', since)]));

  server.registerTool('spec_for', {
    description: 'The Spec a ticket (key, URL, #123), a pull request\'s URL or a branch is about; by default, the branch the project\'s checkout is on.',
    inputSchema: { ref: z.string().optional().describe('a ticket, a pull request URL or a branch'), repo: z.string().optional() }, annotations: read,
  }, async ({ ref, repo }) => laru(['spec', 'for', ...(ref ? [ref] : []), ...opt('--repo', repo)]));

  server.registerTool('spec_ticket', {
    description: 'A Spec\'s ticket (its meta ticket: a URL, PROJ-123 or #123): its link, and its state read with the person\'s gh, glab or jira.',
    inputSchema: { spec: z.string().describe('sp:<id>') }, annotations: read,
  }, async ({ spec }) => laru(['spec', 'ticket', spec]));

  server.registerTool('pr_body', {
    description: 'The pull request description of a Spec, written from it: what changes, its acceptance criteria with the flows that prove them, and what the change reaches. Only the text: opening the pull request is the person\'s `laru pr open`.',
    inputSchema: { spec: specArg, repo: z.string().optional() }, annotations: read,
  }, async ({ spec, repo }) => laru(['pr', 'body', ...(spec ? [spec] : []), ...opt('--repo', repo)]));

  server.registerTool('pr_status', {
    description: 'The pull request of a Spec (its meta pr) read with the person\'s gh or glab: open, draft, reviewed or merged.',
    inputSchema: { spec: specArg }, annotations: read,
  }, async ({ spec }) => laru(['pr', 'status', ...(spec ? [spec] : [])]));

  server.registerTool('ci_status', {
    description: 'The last run of each pipeline of the projects on GitHub or GitLab, read with the person\'s gh or glab: state, branch, when and its link.',
    inputSchema: {}, annotations: read,
  }, async () => laru(['ci', 'status']));

  server.registerTool('ci_local', {
    description: 'Run a project\'s pipeline on this machine before pushing: act for GitHub Actions, gitlab-ci-local for GitLab CI (when installed). A job that deploys never runs here. Its output, and whether it passed.',
    inputSchema: { repo: repoArg, file: z.string().optional().describe('the pipeline file, when it has more than one'), job: z.string().optional().describe('only this job') },
  }, async ({ repo, file, job }) => laru(['ci', 'local', repo, ...opt('--file', file), ...opt('--job', job)]));

  server.registerTool('deps_audit', {
    description: 'The known vulnerabilities of every service\'s libraries, in every language: OSV\'s database, downloaded and matched on this machine (nothing of the workspace leaves it). resolve has Maven and Gradle resolve the whole tree first.',
    inputSchema: { resolve: z.boolean().optional() }, annotations: read,
  }, async ({ resolve }) => laru(['deps', 'audit', ...opt('--resolve', resolve)]));

  server.registerTool('images_audit', {
    description: 'The known vulnerabilities of the images Laru built for the envs (Trivy), by service and severity.',
    inputSchema: { env: z.string().optional().describe('one env; default all'), service: z.string().optional().describe('svc:<name>') }, annotations: read,
  }, async ({ env, service }) => laru(['images', 'audit', ...(env ? [env] : []), ...opt('--service', service)]));

  server.registerTool('sbom', {
    description: 'The SBOM of a service or a project, CycloneDX 1.5 JSON: its libraries at the version their lockfile resolved, in every language, and its base image.',
    inputSchema: { target: z.string().describe('svc:<name> or repo:<name>') }, annotations: read,
  }, async ({ target }) => laru(['sbom', target]));

  server.registerTool('load_test', {
    description: 'The load rows of the test plans, played with k6 against an env: on an env that is up: p95, error rate and rps beside each row\'s budgets; the ones over budget or failed.',
    inputSchema: { env: envArg, plan: z.string().optional().describe('one test plan: tp:<id>') },
  }, async ({ env, plan }) => laru(['test', 'load', ...(env ? [env] : []), ...opt('--plan', plan)]));

  server.registerTool('dora', {
    description: 'The DORA metrics of the application: deployment frequency, lead time for changes, change failure rate and time to restore, from tags, pipelines, fixes and postmortems.',
    inputSchema: { days: z.number().int().min(1).max(3650).optional().describe('the window, 90 days by default') }, annotations: read,
  }, async ({ days }) => laru(['dora', ...opt('--days', days)]));

  // what is offered follows the map as it is now: read again on every listing and after map_refresh, so a store the map
  // gains (a `laru map` from the CLI included) brings its tools back, and the client is told the list changed
  const offered = (g: ReturnType<typeof loadGraph> | null) => offerFor(tools, g);
  offered(graphOrNull(w0));
  trimList(server, () => offered(graphOrNull(ws())));
  return server;
}

/** Tools for a kind of store the application has: MongoDB, Redis, a broker. */
const FOR_STORE: Array<[RegExp, string]> = [[/^mongo_/, 'document'], [/^redis_/, 'cache'], [/^queue_/, 'queue']];

/**
 * What every client loads before it does anything is the list of tools, so it carries only what this application can
 * use: a store's tools when its map has that kind of store (all of them while there is no map to tell), and each tool
 * without the JSON Schema dialect and the task-support note the SDK adds to every one, which no model reads.
 */
function offerFor(tools: Map<string, ReturnType<McpServer['registerTool']>>, g: ReturnType<typeof loadGraph> | null) {
  // a store only the Terraform declares runs in no env: its tools would have nothing to reach
  const kinds = g ? new Set(g.map.nodes.filter((n) => n.type === 'datastore' && n.attrs?.source !== 'terraform').map((n) => n.kind)) : null;
  for (const [name, t] of tools) {
    const k = FOR_STORE.find(([re]) => re.test(name))?.[1];
    const want = !k || !kinds?.size || kinds.has(k);
    // only a real change toggles: each toggle tells the client the list changed, and it lists again
    if (want !== t.enabled) { if (want) t.enable(); else t.disable(); }
  }
}

function trimList(server: McpServer, beforeListing: () => void) {
  const handlers = (server.server as unknown as { _requestHandlers?: Map<string, (r: unknown, x: unknown) => Promise<{ tools: Array<Record<string, unknown>> }>> })._requestHandlers;
  const list = handlers?.get('tools/list');
  if (!handlers || !list) return;
  handlers.set('tools/list', async (r, x) => {
    beforeListing();
    const out = await list(r, x);
    return { ...out, tools: out.tools.map(({ execution: _, inputSchema, ...t }) => ({ ...t, inputSchema: inputSchema && typeof inputSchema === 'object' ? Object.fromEntries(Object.entries(inputSchema).filter(([k]) => k !== '$schema')) : inputSchema })) };
  });
}

export async function serve(ws: Workspace, o: { outside?: boolean; last?: boolean } = {}): Promise<void> {
  void sweepOrphans(ws).catch(() => undefined);
  await createServer(ws.root, o).connect(new StdioServerTransport());
}
