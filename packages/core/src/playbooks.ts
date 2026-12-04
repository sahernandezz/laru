/**
 * How each kind of task is done in a Laru workspace: the steps, the tools of each and when it is done. The guide carries
 * them all (CLAUDE.md, AGENTS.md, the MCP's instructions) and the prompt hook brings the one a request asks for at that
 * moment, once per session: one definition, so the two never say different things.
 */
export type Via = (tool: string, cmd: string) => string;
export interface Playbook { id: string; title: string; when: RegExp; steps: (via: Via) => string[] }

/** Lower case and without accents: «documentación» and «documentacion» read the same. */
const fold = (s: string) => s.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '');

export const PLAYBOOKS: Playbook[] = [
  {
    id: 'document',
    title: 'Document the application, or a part of it',
    when: /\b(document\w*|docs?)\b/,
    steps: (via) => [
      `${via('knowledge_todo', 'docs todo')}: what each section of Laru still owes. Asked for the whole application, all of it; for a part, that part's lines.`,
      `${via('knowledge_shape', 'docs shape <type>')} once per kind of piece you will write: its sections, what goes in each and a worked example.`,
      `Read before you write: ${via('context', 'context <id>')} on the service, module or endpoint and the code it names. Every claim checkable: the endpoint as \`GET /path\`, the table, the topic, the file.`,
      `Write with ${via('knowledge_write', 'docs write <file.json>')}, section by section of Laru in this order: the application («Resumen»), its projects («Proyectos»), its services, stores and external systems («Mapa y estado»), its fronts («Clientes»), its modules with their contracts (every endpoint an operation), data models, glossaries, test plans, scenarios and flows («Módulos», «Escenarios y flujos»), then the application's pieces («Piezas»: architecture, ADRs, conventions, guides and runbooks, stack, versioning, infrastructure, secrets). A refused write says why: fix it and write it again.`,
      'Draw wherever a diagram explains better than text; one that does not draw is refused, with the reason.',
      `${via('knowledge_todo', 'docs todo')} again until it says nothing is left; never call the documentation done while it lists something. What only the person knows (the plan, their working agreement) you ask them, never invent. Then ${via('check', 'check')} has no errors.`,
    ],
  },
  {
    id: 'flow',
    title: 'Write, fix or play an end-to-end flow',
    when: /\b(flujos?|flows?|e2e|end.to.end|punta a punta|escenarios?|scenarios?|historias?|stor(y|ies)|playwright|specs?)\b/,
    steps: (via) => [
      `Read \`guide:flujos-e2e\` (${via('context', 'context guide:flujos-e2e')}), this workspace's standard for flows, and the module the flow belongs to (\`context mod:<module>\`).`,
      `Its own env: ${via('flow_env', 'flow env <flow>')} up (\`f-<flow>\`), never an env other flows or a person use. Its data from a scenario (${via('scenario_list', 'scenario list')}, ${via('scenario_apply', 'scenario apply <scn:x>')}), never data made by hand.`,
      'The flow piece first: knowledge_write type flow, its «Pasos» as the person does them (who, what they do, what they see).',
      `${via('flow_scaffold', 'flow scaffold <flow:id>')} writes its spec: fill every \`…\` and \`todo()\` from the app's own templates (roles, labels, visible text), its titles equal to «Pasos».`,
      `${via('flow_run', 'test <flow>')} until only its \`// app:\` expect.soft fail. A failure: ${via('run_evidence', 'runs show <id>')} (the video, the trace, what the env saw), then fix the spec, or the code when the app is what is wrong.`,
      `Done when its run is green and ${via('check', 'check')} has no errors; then take its env down (${via('flow_env', 'flow env <flow> --down')}).`,
    ],
  },
  {
    id: 'code',
    title: 'Develop a feature or a fix from the documentation',
    when: /\b(arregl\w*|corrig\w*|implement\w*|cambi\w*|refactor\w*|fix\w*|bugs?|features?|anad\w*|agreg\w*|desarroll\w*|constru\w*|develop\w*|build|especific\w*|specif\w*)\b/,
    steps: (via) => [
      `What the documentation says of it first: ${via('context', 'context <id>')} on its Spec when it has one (\`sp:\`), on the module, contract or flow it belongs to, then on the file, service or endpoint you will touch (who calls it, what it touches, its tests and its flows); and \`laru rules --for "<the task>"\`, the person's instructions about it.`,
      `What changes what the application does starts in the documentation, before the code: its Spec first (${via('knowledge_shape', 'docs shape specification')}, written in the module it changes), its «Cambios» naming the pieces it creates or changes and its «Criterios de aceptación» the flow that proves each; then those pieces with ${via('knowledge_write', 'docs write <file.json>')} (the module's purpose and rules, the contract's operations, the flow's «Pasos»). A fix that makes the code do what the documentation already says changes none.`,
      'Build it in the project\'s repository, to do what those pieces say; never workspace files there.',
      `${via('impact', 'impact')}: what the change reaches (flows, contracts, conventions, pieces).`,
      `The project's own tests with ${via('tests_run', 'tests run <repo:path>…')}, and the affected flows with ${via('flow_run', 'test --affected')}; a new behaviour gets its flow («Write, fix or play an end-to-end flow»). A failure: ${via('run_evidence', 'runs show <id>')}. Then what your tests run of what you changed: ${via('tests_coverage', 'tests coverage <repo>')} and ${via('tests_diff_coverage', 'tests diff-coverage <repo>')}, the changed lines covered at the workspace's minimum (\`policies.cobertura\`, 80 % without one); a line it names as not run gets its test.`,
      `The documentation still says what the code does: a piece marked STALE with ${via('code_changes', 'docs changes <id>')}, updated, then ${via('knowledge_verify', 'docs verify <id>')}; a new endpoint, table or topic with ${via('map_refresh', 'map')} and its contract.`,
      `Done when the documentation, the code and the flows say the same: its Spec says done (${via('context', 'context sp:<id>')}: every flow of its criteria passed after it last changed, and none of its pieces is STALE), its tests and affected flows green, its changed lines covered at the minimum and ${via('check', 'check')} with no errors.`,
    ],
  },
  {
    id: 'env',
    title: 'Bring up, inspect or debug an environment and its data',
    when: /\b(entornos?|envs?|levant\w*|arranc\w*|logs?|bases? de datos|db|colas?|queues?|correos?|mails?|mocks?|fallos?|faults?|docker|contenedor\w*|sesion\w*|sessions?)\b/,
    steps: (via) => [
      `${via('env_status', 'env status <env>')}: what runs, its health and its addresses; \`laru doctor\` when Docker itself is in doubt. Never docker or compose from your shell.`,
      `Up or repair: ${via('env_up', 'up <env>')}; what failed: ${via('env_logs', 'logs <service>')}; inside a service: ${via('service_exec', 'exec <service> -- <command>')}.`,
      `Its data, read first: ${via('db_schema', 'db schema')}, ${via('db_query', 'db query "<sql>"')}, ${via('queue_peek', 'queue peek <topic>')}, ${via('storage_ls', 'storage')}, ${via('mail_list', 'mail list')}; a write (db_write, queue_publish) only when the task asks for it.`,
      `What is not yours: ${via('mock_list', 'mock list')} and ${via('mock_mode', 'mock <service> <mode>')}; a failure on an edge: ${via('fault_set', 'fault')}.`,
      `To keep what you did as a test: ${via('session_start', 'session start')} … ${via('session_stop', 'session stop <id>')}, then ${via('session_to_flow', 'session to-flow <id> --in <mod:x>')} or ${via('session_to_scenario', 'session to-scenario <id> --in <mod:x>')}.`,
    ],
  },
];

export const playbookText = (p: Playbook, via: Via) => [`### ${p.title}`, ...p.steps(via).map((s, i) => `${i + 1}. ${s}`)].join('\n');
/** The playbooks a request asks for, by its words in Spanish or English. */
export const playbooksFor = (prompt: string) => PLAYBOOKS.filter((p) => p.when.test(fold(prompt)));
