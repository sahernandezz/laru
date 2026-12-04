/**
 * The standard of every piece: seven containers and nineteen facets. One source for the validator, the
 * renderer, the interface's forms and what `knowledge_shape` hands the AI. Section headings exist in every
 * documentation language; the content is written by whoever writes, in the workspace's language.
 */

export const CONTAINERS = ['application', 'module', 'process', 'project', 'service', 'datastore', 'external'] as const;
export const FACETS = ['agreement', 'plan', 'specification', 'decision', 'contract', 'data-model', 'convention', 'guide', 'test-plan', 'flow', 'scenario', 'architecture', 'artifact', 'versioning', 'stack', 'infrastructure', 'secrets', 'postmortem', 'glossary'] as const;
export type ContainerType = (typeof CONTAINERS)[number];
export type FacetType = (typeof FACETS)[number];
export type PieceType = ContainerType | FacetType;
export const ALL_PIECE_TYPES: PieceType[] = [...CONTAINERS, ...FACETS];
/** The 26 types a person or the AI can create: 7 containers and 19 facets. */
export const PIECE_TYPES: PieceType[] = ALL_PIECE_TYPES;
export const isContainer = (t: string): t is ContainerType => (CONTAINERS as readonly string[]).includes(t);
/** Facets with a folder of their own, beside the files they run: `flows/<slug>/flow.md` and its spec, `scenarios/<slug>/scenario.md` and its setup. */
export const OWN_FOLDER: PieceType[] = ['flow', 'scenario'];
/** Where the abuse cases live, apart from the modules' journeys: the application's `security/<slug>/flow.md`. */
export const SECURITY_FOLDER = 'security';
/** The folder a facet takes in its container: an abuse case in the application takes security/, the rest their type's. */
export const folderFor = (p: { type: PieceType; kind?: string }, parent: string) => (p.type === 'flow' && p.kind === 'abuse' && parent === 'application' ? SECURITY_FOLDER : STANDARD[p.type].folder);

import { HINT_ES } from './standard-es.ts';

/** A threat model's categories: spoofing, tampering, repudiation, information disclosure, denial of service, elevation of privilege. */
export const STRIDE = ['spoofing', 'tampering', 'repudiation', 'information-disclosure', 'denial-of-service', 'elevation-of-privilege'] as const;

export type Lang = 'en' | 'es';
export type Label = Record<Lang, string>;

export type FieldType = 'text' | 'markdown' | 'list' | 'refs' | 'rows';
export interface Column { name: string; label: Label; required?: boolean; enum?: string[]; ref?: string[]; date?: boolean }
export interface Field {
  name: string;
  label: Label;
  type: FieldType;
  required?: boolean;
  columns?: Column[];
  /** id prefixes a reference may point at */
  ref?: string[];
  hint: string;
  /** the hint in Spanish, for a workspace documented in Spanish; without it the English one is shown */
  hintEs?: string;
  /** headings this section had before and a file may still carry: read, rewritten with the label by `docs migrate` */
  alias?: string[];
  /** a markdown section that holds a diagram: a fenced `mermaid` block, drawn by the diagram engine */
  diagram?: 'required' | 'optional';
  /** classes of diagram suggested for this section (a starting point: any class of the catalogue is taken) */
  kinds?: string[];
  /** the word count under which the section is thin (a warning, not an error) */
  minWords?: number;
}

export type Stage = 'plan' | 'design' | 'build' | 'test' | 'deploy' | 'operate';
export const STAGES: Stage[] = ['plan', 'design', 'build', 'test', 'deploy', 'operate'];
export const STAGE_LABEL: Record<Stage, Label> = {
  plan: { en: 'Plan', es: 'Planificar' }, design: { en: 'Design', es: 'Diseñar' }, build: { en: 'Build', es: 'Construir' },
  test: { en: 'Test', es: 'Probar' }, deploy: { en: 'Deploy', es: 'Desplegar' }, operate: { en: 'Operate', es: 'Operar' },
};

export interface PieceStandard {
  type: PieceType;
  prefix: string;
  label: Label;
  question: Label;
  /** For containers, the folder that holds them; for facets, the folder inside their container. */
  folder: string;
  kinds?: string[];
  /** a piece may leave its kind out: it is then the first */
  kindOptional?: boolean;
  statuses: string[];
  /** statuses of the standard before the current one: accepted with a warning, `laru docs migrate` rewrites them */
  legacyStatuses?: string[];
  /** relations a piece of this type is expected to declare (a missing one is a point of the document's note) */
  expects?: string[];
  livesIn: ContainerType[];
  stage?: Stage;
  /** code anchors: required, optional, or not part of this piece */
  anchors: 'required' | 'optional' | 'no';
  /** frontmatter beyond the common keys */
  meta?: Array<{ name: string; ref?: string[]; list?: boolean; hint: string; hintEs?: string }>;
  fields: Field[];
  /** classes of diagram that usually help in a piece of this type; any class of the catalogue is taken anywhere */
  diagrams?: string[];
  example: { title: string; kind?: string; status: string; summary: string; anchors?: string[]; meta?: Record<string, unknown>; relations?: Record<string, string[]>; fields: Record<string, unknown> };
}

const L = (en: string, es: string): Label => ({ en, es });
const ANY: ContainerType[] = [...CONTAINERS];
const SERVICE = ['svc:'], MODULE_OR_PROCESS = ['mod:', 'proc:', 'svc:'];
/** what a specification may change: the pieces that say what the application does */
const CHANGED = ['mod:', 'proc:', 'ctr:', 'dm:', 'dec:', 'conv:', 'arch:', 'flow:', 'scn:', 'gls:'];
const LIFECYCLE = ['draft', 'active', 'deprecated'];
/** The trust zones, from the least trusted to the most. */
export const ZONES = ['internet', 'perimeter', 'internal', 'data'] as const;
/** How sensitive a datum is, from the least to the most. */
export const DATA_CLASSES = ['public', 'internal', 'personal', 'financial', 'secret'] as const;

/** what production runs when no file of the repos says it: fidelity compares every env with it */
const production = (who: string): Field => ({ name: 'production', label: L('In production', 'En producción'), type: 'rows', hint: `What production runs that no file of the repos says: image, profile, memory, cpus, protocol, auth, mode (real, contract, simulate…), upload-limit or read-limit. ${who}`, columns: [{ name: 'service', label: L('Participant', 'Participante') }, { name: 'aspect', label: L('Aspect', 'Aspecto'), required: true, enum: ['image', 'profile', 'memory', 'cpus', 'protocol', 'auth', 'mode', 'upload-limit', 'read-limit'] }, { name: 'value', label: L('Value', 'Valor'), required: true }] });
const col = (name: string, en: string, es: string, o: Partial<Column> = {}): Column => ({ name, label: L(en, es), ...o });
const md = (name: string, en: string, es: string, hint: string, hintEs: string, o: Partial<Field> = {}): Field => ({ name, label: L(en, es), type: 'markdown', hint, hintEs, ...o });
const items = (name: string, en: string, es: string, hint: string, hintEs: string, o: Partial<Field> = {}): Field => ({ name, label: L(en, es), type: 'list', hint, hintEs, ...o });
const table = (name: string, en: string, es: string, hint: string, hintEs: string, columns: Column[], o: Partial<Field> = {}): Field => ({ name, label: L(en, es), type: 'rows', hint, hintEs, columns, ...o });
const purpose = (hint: string): Field => ({ name: 'purpose', label: L('Purpose', 'Propósito'), type: 'markdown', required: true, hint });

export const STANDARD: Record<PieceType, PieceStandard> = {
  /* ------------------------------ containers ------------------------------ */
  application: {
    type: 'application', prefix: 'app', label: L('Application', 'Aplicativo'), question: L('What is this application for, and for whom?', '¿Para qué y para quién es este aplicativo?'),
    folder: '', kinds: ['product', 'platform', 'automation', 'legacy'], statuses: LIFECYCLE, livesIn: [], anchors: 'no',
    fields: [
      purpose('What it does and why it exists, in two or three paragraphs. Not how it is built: the map says that.'),
      { name: 'users', label: L('Users', 'Usuarios'), type: 'rows', required: true, hint: 'Who uses it and what each one needs from it.', columns: [{ name: 'actor', label: L('Actor', 'Actor'), required: true }, { name: 'need', label: L('Need', 'Necesidad'), required: true }] },
      { name: 'scope', label: L('Scope', 'Alcance'), type: 'list', required: true, hint: 'What it covers, one line each.' },
      { name: 'out-of-scope', label: L('Out of scope', 'Fuera de alcance'), type: 'list', hint: 'What someone could expect from it and it does not do.' },
      { name: 'constraints', label: L('Constraints', 'Restricciones'), type: 'list', hint: 'Rules the whole application must respect: regulation, platforms, budgets.' },
      table('team', 'Team', 'Equipo', 'Who builds and answers for it: teams and roles, never people.', 'Quién la construye y responde por ella: equipos y roles, nunca personas.', [col('part', 'Part', 'Parte', { required: true }), col('team', 'Team', 'Equipo', { required: true })], { required: true }),
      md('milestones', 'Status and milestones', 'Estado e hitos', 'Where it stands and what comes next.', 'En qué punto está y qué viene.', {}),
    ],
    example: { title: 'Shop', kind: 'product', status: 'active', summary: 'Online shop: customers order and pay, support handles returns.', fields: {
      purpose: 'Lets customers buy from the catalogue and pay by card, and lets support handle returns without touching the database.',
      users: [{ actor: 'Customer', need: 'Order, pay and return a purchase' }, { actor: 'Support', need: 'Approve or reject a return' }],
      scope: ['Catalogue browsing', 'Card payments', 'Returns'], 'out-of-scope': ['Invoicing for companies'], constraints: ['Card data never stored: Stripe holds it'],
      team: [{ part: 'Orders and payments', team: 'Commerce' }, { part: 'Support tools', team: 'Support engineering' }],
    } },
  },
  module: {
    type: 'module', prefix: 'mod', label: L('Module', 'Módulo'), question: L('Which part of the application is this?', '¿Qué parte del aplicativo es esta?'),
    folder: 'modules', kinds: ['area', 'feature', 'story'], statuses: LIFECYCLE, livesIn: ['application', 'module'], anchors: 'optional',
    fields: [
      { ...purpose('What this part does for its users. A feature should be testable from this paragraph alone.'), label: L('What it does', 'Qué hace'), alias: ['Propósito', 'Purpose'], hintEs: 'Qué hace esta parte para sus usuarios. Una funcionalidad debe poder probarse solo con este párrafo.' },
      table('usecases', 'Use cases', 'Casos de uso', 'Each thing a person does with it, and the flow that proves it (many cases may point at one flow).', 'Cada cosa que una persona hace con él y el flujo que lo prueba (varios casos pueden apuntar al mismo flujo).', [col('case', 'Case', 'Caso', { required: true }), col('actor', 'Actor', 'Actor'), col('flow', 'Flow', 'Flujo', { ref: ['flow:'] })], { required: true }),
      md('built', 'How it is built', 'Cómo está construido', 'The parts and how they work together, with a diagram (a fenced mermaid block in `C4Container` or `C4Component`: knowledge_shape gives each one\'s shapes and rules). What the code says is extracted; this is the intent.', 'Las piezas y cómo trabajan juntas, con un diagrama (un bloque mermaid en `C4Container` o `C4Component`: knowledge_shape da las formas y reglas de cada uno). Lo que dice el código se extrae; esto es la intención.', { required: true, diagram: 'required', kinds: ['c4-container', 'c4-component'], minWords: 40 }),
      table('interfaces', 'Interfaces', 'Interfaces', 'What it exposes or consumes, as intent: the extracted endpoints are contrasted with this table.', 'Qué expone o consume, como intención: los endpoints extraídos se contrastan con esta tabla.', [col('kind', 'Type', 'Tipo', { required: true, enum: ['http', 'event', 'queue', 'table', 'file', 'screen'] }), col('name', 'Name', 'Nombre', { required: true }), col('direction', 'Direction', 'Dirección', { enum: ['exposes', 'consumes'] }), col('contract', 'Contract', 'Contrato', { ref: ['ctr:'] })], {}),
      items('submodules', 'Submodules', 'Submódulos', 'In an area: each child module, by id.', 'En un área: cada módulo hijo, por id.', {}),
      md('design', 'Design decision', 'Decisión de diseño', 'The one decision that shapes it and where it is written down.', 'La decisión que la moldea y dónde está escrita.', {}),
      { name: 'responsibilities', label: L('Responsibilities', 'Responsabilidades'), type: 'list', hint: 'What it is in charge of, one line each.' },
      { name: 'boundaries', label: L('Boundaries', 'Límites'), type: 'list', hint: 'What it deliberately does not do, and who does it instead.' },
      { name: 'acceptance', label: L('Acceptance criteria', 'Criterios de aceptación'), type: 'list', hint: 'For a story: the checks that say it is done.' },
    ],
    example: { title: 'Returns', kind: 'feature', status: 'active', summary: 'A customer returns a paid order; support approves or rejects it.', anchors: ['shop:src/main/java/acme/returns/**'], fields: {
      purpose: 'A customer asks to return a paid order, totally or partly. Support approves or rejects it, and the refund goes back through the card that paid.',
      usecases: [{ case: 'Ask for a return', actor: 'Customer', flow: 'flow:return-a-paid-order' }, { case: 'Approve or reject a return', actor: 'Support' }],
      built: 'A return is a request that lives in the orders service. The portal posts it, support reviews it from the back office, and a worker sends the refund to the payment provider.\n\n```mermaid\nC4Container\n  title Returns, containers\n  Container_Boundary(shop, "Shop") {\n    Container(api, "Shop API", "Java, Spring Boot", "Records returns")\n    Container(worker, "Refund worker", "Java", "Sends refunds")\n  }\n  System_Ext(stripe, "Stripe", "Card payments")\n  Rel(api, worker, "Hands over the refund", "AMQP")\n  Rel(worker, stripe, "Refunds", "REST")\n```\n\nThe request is recorded first and the refund is sent later, so a slow provider never holds the customer waiting for an answer.',
      responsibilities: ['Accept a return request', 'Refund through the payment provider'], boundaries: ['Does not issue credit notes: invoicing does'],
    } },
  },
  process: {
    type: 'process', prefix: 'proc', label: L('Process', 'Proceso'), question: L('How does the work flow, end to end?', '¿Cómo fluye el trabajo de punta a punta?'),
    folder: 'processes', kinds: ['process', 'subprocess'], statuses: LIFECYCLE, livesIn: ['application', 'process'], anchors: 'no',
    fields: [
      { name: 'goal', label: L('Goal', 'Objetivo'), type: 'markdown', required: true, hint: 'What the process achieves and when it is over.' },
      { name: 'actors', label: L('Actors', 'Actores'), type: 'list', required: true, hint: 'Roles and systems that take part. Teams and roles, never people.' },
      { name: 'steps', label: L('Steps', 'Pasos'), type: 'rows', required: true, hint: 'One row per step. The service column names `svc:` ids so the step can be contrasted with the map.', columns: [{ name: 'step', label: L('Step', 'Paso'), required: true }, { name: 'actor', label: L('Actor', 'Actor'), required: true }, { name: 'service', label: L('Service', 'Servicio'), ref: SERVICE }, { name: 'data', label: L('Data', 'Datos') }] },
      { name: 'exceptions', label: L('Exceptions', 'Excepciones'), type: 'rows', hint: 'What happens when a step fails.', columns: [{ name: 'when', label: L('When', 'Cuándo'), required: true }, { name: 'then', label: L('Then', 'Entonces'), required: true }] },
      md('flow', 'Flow', 'Flujo', 'The process as a diagram (a fenced mermaid block: flowchart or state): proposed from the steps.', 'El proceso como diagrama (un bloque mermaid: flowchart o state): se propone desde los pasos.', { required: true, diagram: 'required', kinds: ['process'] }),
      items('io', 'Inputs and outputs', 'Entradas y salidas', 'What goes in and what comes out, one line each.', 'Qué entra y qué sale, una línea cada cosa.'),
      items('indicators', 'Indicators', 'Indicadores', 'How you know it works: a number and its threshold.', 'Cómo sabes que funciona: un número y su umbral.', {}),
    ],
    example: { title: 'Order to cash', kind: 'process', status: 'active', summary: 'From the order to the money in the account.', fields: {
      goal: 'An order becomes money: it is paid, shipped and cannot be disputed any more.', actors: ['Customer', 'Payments platform'],
      steps: [{ step: 'Place the order', actor: 'Customer', service: 'svc:shop-api', data: 'orders' }, { step: 'Charge the card', actor: 'Payments platform', service: 'svc:shop-api', data: 'payments' }],
      flow: '```mermaid\n---\ntitle: Order to cash\n---\nflowchart TD\n  subgraph customer["Customer"]\n    place[Place the order]\n  end\n  subgraph platform["Payments platform"]\n    charge[Charge the card]\n    paid([Paid])\n  end\n  place --> charge\n  charge --> paid\n```',
      exceptions: [{ when: 'The card is declined', then: 'The order stays unpaid for 24 h and is then cancelled' }],
    } },
  },
  project: {
    type: 'project', prefix: 'repo', label: L('Project', 'Proyecto'), question: L('What the code of this project cannot say about itself', 'Lo que el código de este proyecto no dice de sí mismo'),
    // its id is the map's project (repo:<name>): Laru knows its services, its code and the features that live in it
    folder: 'projects', statuses: LIFECYCLE, livesIn: ['application'], anchors: 'no',
    fields: [
      { name: 'responsibility', label: L('Responsibility', 'Responsabilidad'), type: 'markdown', required: true, hint: 'Why this project exists apart from the others, and what it holds.' },
      md('workflow', 'How to work in it', 'Cómo se trabaja en él', 'How it is built, started and tested on a machine: the commands, and what they need first (versions, services, variables).', 'Cómo se construye, se arranca y se prueba en una máquina: los comandos, y lo que necesitan antes (versiones, servicios, variables).', {}),
      md('config', 'Configuration and deployment', 'Configuración y despliegue', 'How it is configured and shipped: branches, pipelines, environments.', 'Cómo se configura y se despliega: ramas, pipelines, entornos.', {}),
      items('gates', 'Quality gates', 'Puertas de calidad', 'What must pass before a change lands: build, tests, lint, review.', 'Qué debe pasar antes de aceptar un cambio: build, pruebas, lint, revisión.', {}),
      md('layers', 'Structure and layers', 'Estructura y capas', 'How its code is organised: its packages or folders and what may depend on what (a fenced mermaid flowchart).', 'Cómo está organizado su código: sus paquetes o carpetas y qué puede depender de qué (un bloque mermaid flowchart).', { diagram: 'optional', kinds: ['packages'] }),
      { name: 'gotchas', label: L('Known traps', 'Trampas conocidas'), type: 'list', hint: 'What bites whoever works here for the first time.' },
    ],
    example: { title: 'shop', status: 'active', summary: 'The back end of the shop: every service that touches money lives here.', fields: { responsibility: 'Holds every service that touches money, so a security review covers one project.', workflow: '`./mvnw verify` builds it and runs its tests; the integration tests need Docker running.', gotchas: ['Integration tests need Docker running'] } },
  },
  service: {
    type: 'service', prefix: 'svc', label: L('Service', 'Servicio'), question: L('What the code of this service cannot say', 'Lo que el código de este servicio no dice'),
    folder: 'services', statuses: LIFECYCLE, livesIn: ['application'], anchors: 'optional',
    fields: [
      { name: 'responsibility', label: L('Responsibility', 'Responsabilidad'), type: 'markdown', required: true, hint: 'What it owns. Never a list of endpoints, tables or variables: those are extracted.' },
      { name: 'invariants', label: L('Invariants', 'Invariantes'), type: 'list', hint: 'What must stay true whatever changes.' },
      { name: 'gotchas', label: L('Known traps', 'Trampas conocidas'), type: 'list', hint: 'What surprised someone once.' },
      { name: 'boundaries', label: L('Boundaries', 'Límites'), type: 'list', hint: 'What it deliberately does not do: "does not call X on purpose".' },
    ],
    example: { title: 'shop-api', status: 'active', summary: 'Owns orders and their payment state; nothing else writes the orders table.', fields: { responsibility: 'Creates orders, charges them through `POST /payments` of Stripe and records whether each one is pending, paid or refunded. Every other service reads an order through `GET /orders/{id}`: none writes the `orders` table.', invariants: ['An order is charged at most once'] } },
  },
  datastore: {
    type: 'datastore', prefix: 'ds', label: L('Data store', 'Almacén de datos'), question: L('Who owns this data, and for how long is it kept?', '¿De quién son estos datos y cuánto se guardan?'),
    folder: 'datastores', kinds: ['relational', 'document', 'cache', 'queue', 'file', 'search', 'directory'], statuses: LIFECYCLE, livesIn: ['application'], anchors: 'no',
    fields: [
      { name: 'ownership', label: L('Ownership', 'Propiedad'), type: 'markdown', required: true, hint: 'Which team answers for it and which service may write where.' },
      { name: 'contents', label: L('Contents', 'Contenido'), type: 'rows', hint: 'Schemas, buckets or topic families and who owns each one.', columns: [{ name: 'part', label: L('Part', 'Parte'), required: true }, { name: 'owner', label: L('Owner', 'Dueño'), ref: SERVICE }, { name: 'notes', label: L('Notes', 'Notas') }] },
      { name: 'retention', label: L('Retention', 'Retención'), type: 'markdown', hint: 'How long data lives and what deletes it.' },
      table('entities', 'Entities', 'Entidades', 'What each entity means; the tables are extracted.', 'Qué significa cada entidad; las tablas se extraen.', [col('entity', 'Entity', 'Entidad', { required: true }), col('meaning', 'Meaning', 'Significado', { required: true })], {}),
      md('access', 'Access', 'Acceso', 'Who reaches it and how: users, networks, credentials by name.', 'Quién llega a él y cómo: usuarios, redes, credenciales por nombre.', {}),
      md('dataflow', 'Data flow', 'Recorrido de los datos', 'Where its data comes from, what transforms it and where it goes next (a fenced mermaid flowchart).', 'De dónde llegan sus datos, qué los transforma y adónde van después (un bloque mermaid flowchart).', { required: true, diagram: 'required', kinds: ['data-flow'] }),
    ],
    example: { title: 'postgres', kind: 'relational', status: 'active', summary: 'The relational database of the shop, one schema per service that uses it.', fields: { ownership: 'Platform team. Each service writes only its own schema.', contents: [{ part: 'schema shop', owner: 'svc:shop-api' }], dataflow: '```mermaid\n---\ntitle: Orders data\n---\nflowchart LR\n  portal[Portal] -->|order| api[shop-api]\n  api -->|INSERT orders| db[(schema shop)]\n  db -->|nightly export| bi[Reporting]\n```' } },
  },
  external: {
    type: 'external', prefix: 'ext', label: L('External system', 'Sistema externo'), question: L('What we use from a system that is not ours, and what happens when it fails', 'Qué usamos de un sistema que no es nuestro y qué pasa cuando falla'),
    folder: 'externals', kinds: ['saas', 'partner', 'corporate', 'legacy', 'infra'], statuses: LIFECYCLE, livesIn: ['application'], anchors: 'no',
    fields: [
      purpose('What we rely on it for.'),
      { name: 'failure-modes', label: L('Failure modes', 'Modos de fallo'), type: 'rows', hint: 'How it fails and what we do then. This is what its mock and fault rules will reproduce.', columns: [{ name: 'failure', label: L('Failure', 'Fallo'), required: true }, { name: 'effect', label: L('Effect', 'Efecto'), required: true }, { name: 'handling', label: L('Handling', 'Tratamiento') }] },
      production('The participant defaults to this external.'),
      table('flows', 'What flows', 'Qué fluye', 'The data that goes in and out and why.', 'Los datos que entran y salen y para qué.', [col('data', 'Data', 'Datos', { required: true }), col('direction', 'Direction', 'Dirección', { enum: ['out', 'in', 'both'] }), col('why', 'Why', 'Para qué')], {}),
      table('endpoints', 'Endpoints', 'Extremos', 'Each way we reach it: from where, to where, by which mechanism.', 'Cada forma de llegar a él: desde dónde, hasta dónde, por qué mecanismo.', [col('from', 'From', 'Origen', { required: true }), col('to', 'To', 'Destino', { required: true }), col('mechanism', 'Mechanism', 'Mecanismo'), col('frequency', 'Frequency', 'Frecuencia')], {}),
      md('retries', 'Retries', 'Reintentos', 'How often and how long we retry, and what is idempotent.', 'Cuántas veces y por cuánto tiempo se reintenta, y qué es idempotente.', {}),
      md('ownership', 'Ownership', 'Propiedad', 'Who owns the relationship and the contract with them.', 'Quién lleva la relación y el contrato con ellos.', {}),
    ],
    example: { title: 'Stripe', kind: 'saas', status: 'active', summary: 'The external provider that charges and refunds cards so we never hold card data.', fields: { purpose: 'Charges and refunds cards; holds every card number so we never do.', 'failure-modes': [{ failure: 'Timeout', effect: 'The refund stays pending', handling: 'Retried by the worker' }] } },
  },

  /* -------------------------------- facets -------------------------------- */
  plan: {
    type: 'plan', prefix: 'plan', label: L('Plan', 'Plan'), question: L('What is going to be done, when, and against which risks?', '¿Qué se va a hacer, cuándo y con qué riesgos?'),
    folder: 'plans', statuses: LIFECYCLE, livesIn: ['application', 'module'], stage: 'plan', anchors: 'no',
    fields: [
      { name: 'goal', label: L('Goal', 'Objetivo'), type: 'markdown', required: true, hint: 'What is true when the plan is done.' },
      { name: 'milestones', label: L('Milestones', 'Hitos'), type: 'rows', required: true, hint: 'Dated milestones. One still open past its date makes the stage only partly covered.', columns: [{ name: 'milestone', label: L('Milestone', 'Hito'), required: true }, { name: 'date', label: L('Date', 'Fecha'), required: true, date: true }, { name: 'done', label: L('Done', 'Hecho'), required: true, enum: ['yes', 'no'] }] },
      { name: 'risks', label: L('Risks', 'Riesgos'), type: 'rows', required: true, hint: 'What could stop it and what is done about it.', columns: [{ name: 'risk', label: L('Risk', 'Riesgo'), required: true }, { name: 'mitigation', label: L('Mitigation', 'Mitigación') }] },
      table('team', 'Team', 'Equipo', 'Who does it.', 'Quién lo hace.', [col('role', 'Role', 'Rol', { required: true }), col('team', 'Team', 'Equipo', { required: true })], { required: true }),
      md('done', 'Definition of done', 'Definición de terminado', 'What must be true to call it finished.', 'Qué debe ser cierto para darlo por terminado.', { required: true }),
    ],
    example: { title: 'Partial returns', status: 'active', summary: 'Returns of part of an order, by December.', fields: { goal: 'A customer can return some lines of an order.', team: [{ role: 'Back end', team: 'Commerce' }], done: 'Customers return part of an order from the portal and the flow passes.', milestones: [{ milestone: 'Contract agreed', date: '2026-11-15', done: 'no' }], risks: [{ risk: 'Stripe partial refunds limits', mitigation: 'Spike in week one' }] } },
  },
  specification: {
    type: 'specification', prefix: 'sp', label: L('Spec', 'Spec'), question: L('What is going to change, and how is it known to be done?', '¿Qué va a cambiar y cómo se sabe que está hecho?'),
    folder: 'specifications', statuses: LIFECYCLE, livesIn: ['application', 'module'], stage: 'design', anchors: 'no',
    meta: [
      { name: 'ticket', hint: 'The ticket it answers: a URL (GitHub, GitLab, Jira, Linear…), a key like PROJ-123, or #123 for an issue of its project\'s GitHub or GitLab repo. A GitHub or GitLab issue is read and closed with your gh or glab, a Jira one with your jira CLI once it is set up; any other is linked.' },
      { name: 'pr', hint: 'The address of the pull request (or GitLab merge request) that builds it: `laru pr open` writes it. Its page reads its state, review and merge with your gh or glab.' },
    ],
    fields: [
      md('goal', 'Goal', 'Objetivo', 'The problem it solves and what is true for whoever uses the application once it is done.', 'El problema que resuelve y qué es cierto para quien usa el aplicativo cuando está hecha.', { required: true }),
      table('changes', 'Changes', 'Cambios', 'One row per piece it creates or changes, and what changes in it. Those pieces are written before the code, and none may be STALE when it is done.', 'Una fila por pieza que crea o cambia, y qué cambia en ella. Esas piezas se escriben antes que el código, y ninguna puede quedar desactualizada cuando está hecha.', [col('piece', 'Piece', 'Pieza', { required: true, ref: CHANGED }), col('change', 'Change', 'Cambio', { required: true })], { required: true }),
      table('acceptance', 'Acceptance criteria', 'Criterios de aceptación', 'Each check that says it is done, with the flow that proves it. It is done when every one of those flows passed in a run after it and its flow last changed.', 'Cada comprobación que dice que está hecha, con el flujo que la prueba. Está hecha cuando cada uno de esos flujos pasó en un run posterior a su último cambio y al del flujo.', [col('criterion', 'Criterion', 'Criterio', { required: true }), col('flow', 'Flow', 'Flujo', { required: true, ref: ['flow:'] })], { required: true }),
      items('out-of-scope', 'Out of scope', 'Fuera de alcance', 'What someone could expect from it and it does not do.', 'Lo que alguien podría esperar de ella y no hace.', {}),
    ],
    example: { title: 'Partial returns', status: 'active', summary: 'A customer returns some lines of a paid order instead of all of it.', fields: {
      goal: 'A customer returns only the lines they do not want and gets back only what those lines cost.',
      changes: [{ piece: 'mod:returns', change: 'A return names the lines it takes back' }, { piece: 'flow:return-a-paid-order', change: 'A variant that returns one line of two' }],
      acceptance: [{ criterion: 'Returning one line of two refunds only that line', flow: 'flow:return-a-paid-order' }],
      'out-of-scope': ['Returning part of one line'],
    } },
  },
  decision: {
    type: 'decision', prefix: 'dec', label: L('ADR', 'ADR'), question: L('Why is it like this?', '¿Por qué es así?'),
    folder: 'decisions', statuses: ['proposed', 'accepted', 'superseded', 'rejected'], livesIn: ANY, stage: 'design', anchors: 'optional',
    meta: [{ name: 'supersedes', ref: ['dec:'], hint: 'The decision this one replaces: when this one is accepted, Laru marks that one superseded.' }, { name: 'number', hint: 'DEC-0001: given when it is created, in order, and never reused.' }],
    fields: [
      { name: 'context', label: L('Context', 'Contexto'), type: 'markdown', required: true, hint: 'The forces at play when the decision was taken.' },
      { name: 'decision', label: L('Decision', 'Decisión'), type: 'markdown', required: true, hint: 'What was decided, in the active voice.' },
      { name: 'alternatives', label: L('Alternatives', 'Alternativas'), type: 'rows', required: true, hint: 'What else was considered and why it lost.', columns: [{ name: 'option', label: L('Option', 'Opción'), required: true }, { name: 'why-not', label: L('Why not', 'Por qué no'), required: true }] },
      { name: 'tradeoffs', label: L('What we give up', 'Lo que se pierde'), type: 'markdown', required: true, hint: 'The price of the decision. A decision without a price has not been understood.' },
      md('compliance', 'Compliance status', 'Estado de cumplimiento', 'Whether the code follows it today, and where it does not.', 'Si el código la cumple hoy y dónde no.', {}),
    ],
    example: { title: 'Refunds are asynchronous', status: 'accepted', meta: { number: 'DEC-0001' }, summary: 'Refunds go through a queue, not inside the request.', fields: { context: 'Stripe can take seconds to answer and the request must not hold a connection that long.', decision: 'The request records the refund as pending and a worker sends it.', alternatives: [{ option: 'Call Stripe inside the request', 'why-not': 'Timeouts reach the customer' }], tradeoffs: 'The customer does not see the result immediately; they get an email.' } },
  },
  contract: {
    type: 'contract', prefix: 'ctr', label: L('Contract', 'Contrato'), question: L('What does it expose or consume, and with which shape?', '¿Qué expone o consume y con qué forma?'),
    folder: 'contracts', statuses: LIFECYCLE, legacyStatuses: ['proposed', 'implemented'], livesIn: ['module', 'service', 'external'], stage: 'design', anchors: 'no',
    meta: [{ name: 'scenario', ref: ['scn:'], hint: 'The scenario its examples need: `laru test contracts` sends its operations only to an env where it is the one applied.' }],
    fields: [
      { ...purpose('Who uses this interface and for what.'), label: L('Overview', 'Visión general'), alias: ['Propósito', 'Purpose'] },
      md('auth', 'Authentication', 'Autenticación', 'How a caller proves who it is, and what it may do.', 'Cómo se identifica quien llama y qué puede hacer.', { required: true }),
      { name: 'operations', label: L('Operations', 'Operaciones'), type: 'rows', hint: 'One row per endpoint the service exposes, every one of them: a service\'s endpoint in no contract is owed. Summary: what it is for, the caller\'s goal in one sentence. Request: its path, query and header parameters with their types and whether each is optional, and its body by its fields or its named type (`none` when it takes nothing). Response: the success status and what its body holds. Auth: what a caller needs, `none`, `required` (signed in) or `roles: admin, support` (a role, a permission or a scope). Read the handler: `context` on the endpoint says what its code takes, returns, answers and asks of a caller. Contrasted with the extracted endpoints in both directions, its Auth with what its code asks (`auth-mismatch`), and with what the runs saw. Example: the request `laru test contracts` sends to a test env, its path with its parameters filled and its JSON body after it (`/returns/r-1`, `/returns {"orderId": "o-1", "reason": "broken"}`); without one, an operation with path parameters or a body is not sent.', columns: [{ name: 'method', label: L('Method', 'Método'), required: true, enum: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'] }, { name: 'path', label: L('Path', 'Ruta'), required: true }, { name: 'service', label: L('Service', 'Servicio'), required: true, ref: SERVICE }, { name: 'summary', label: L('Summary', 'Resumen'), required: true }, { name: 'request', label: L('Request', 'Petición'), required: true }, { name: 'response', label: L('Response', 'Respuesta'), required: true }, { name: 'auth', label: L('Auth', 'Auth') }, { name: 'example', label: L('Example', 'Ejemplo') }] },
      { name: 'events', label: L('Events', 'Eventos'), type: 'rows', hint: 'One row per topic each service publishes or consumes, as an operation is: Summary, what it is for (when it is published and why; what the consumer does with it). Payload: what the message carries, by its fields with their types or its named type (`context` on the topic says what its code sends or takes). Key: what it is keyed by, which fixes its order. Contrasted with what the code publishes and consumes, and with the messages the runs saw.', columns: [{ name: 'topic', label: L('Topic', 'Tema'), required: true }, { name: 'direction', label: L('Direction', 'Dirección'), required: true, enum: ['publishes', 'consumes'] }, { name: 'service', label: L('Service', 'Servicio'), required: true, ref: SERVICE }, { name: 'summary', label: L('Summary', 'Para qué') }, { name: 'payload', label: L('Payload', 'Contenido') }, { name: 'key', label: L('Key', 'Clave') }] },
      { name: 'errors', label: L('Errors and compatibility', 'Errores y compatibilidad'), alias: ['Errores', 'Errors'], type: 'rows', required: true, hint: 'Error answers a caller must handle, each with the operations that answer it (`GET /path`, several separated by commas; empty when any of them may). The runs\' error statuses are contrasted with them, operation by operation.', columns: [{ name: 'status', label: L('Status', 'Estado'), required: true }, { name: 'when', label: L('When', 'Cuándo'), required: true }, { name: 'operation', label: L('Operation', 'Operación') }] },
      md('versioning', 'Contract versioning', 'Versionado del contrato', 'How it changes without breaking callers: versions, deprecation, compatibility.', 'Cómo cambia sin romper a quien llama: versiones, deprecación, compatibilidad.', {}),
    ],
    example: { title: 'Returns API', status: 'draft', summary: 'What the portal calls to return an order.', fields: { purpose: 'The portal asks for a return and follows its state.', auth: 'The portal sends the customer token; only the owner of the order may ask for its return.', operations: [{ method: 'POST', path: '/returns', service: 'svc:shop-api', summary: 'Ask for the return of a paid order', request: 'Body `{ orderId: UUID, reason: string, lines?: [{ sku, qty }] }` (no lines: the whole order)', response: '201 with the return `{ id, state: requested, refund: amount }`', auth: 'required' }, { method: 'GET', path: '/returns/{id}', service: 'svc:shop-api', summary: 'Follow the state of a return', request: 'Path `id` (UUID of the return); no body', response: '200 with the return `{ id, state: requested | approved | rejected | refunded, refund }`', auth: 'required', example: '/returns/r-1' }], errors: [{ status: '409', when: 'The order was already returned', operation: 'POST /returns' }, { status: '404', when: 'No return with that id belongs to the customer', operation: 'GET /returns/{id}' }] } },
  },
  'data-model': {
    type: 'data-model', prefix: 'dm', label: L('Data model', 'Modelo de datos'), question: L('Which data exists, and with which rules?', '¿Qué datos hay y con qué reglas?'),
    folder: 'data-models', statuses: LIFECYCLE, livesIn: ['application', 'module', 'datastore'], stage: 'design', anchors: 'no',
    fields: [
      purpose('What this model describes and at which distance: the whole system, one feature, one store.'),
      { name: 'entities', label: L('Entities', 'Entidades'), type: 'rows', required: true, hint: 'Each entity with its table and the service that owns it. Contrasted with the extracted tables.', columns: [{ name: 'entity', label: L('Entity', 'Entidad'), required: true }, { name: 'table', label: L('Table', 'Tabla') }, { name: 'owner', label: L('Owner', 'Dueño'), ref: SERVICE }, { name: 'notes', label: L('Notes', 'Notas') }] },
      { name: 'rules', label: L('Rules', 'Reglas'), type: 'list', hint: 'Invariants over the data.' },
      table('classes', 'Data classification', 'Clasificación de datos', 'How sensitive each column is: public, internal, personal (identifies a person: an email, a phone, an address), financial (a card, an account) or secret (a password, a token, a key). One row per column (`schema.table.column`, or `table.column`); what has no row Laru proposes from its name. Security reads it: where a personal or secret value travels, whether a secret is stored hashed.', 'Qué tan sensible es cada columna: pública, interna, personal (identifica a una persona: un correo, un teléfono, una dirección), financiera (una tarjeta, una cuenta) o secreta (una contraseña, un token, una llave). Una fila por columna (`esquema.tabla.columna`, o `tabla.columna`); lo que no tiene fila Laru lo propone por su nombre. Seguridad lo lee: por dónde viaja un dato personal o secreto, si un secreto se guarda con hash.', [col('column', 'Column', 'Columna', { required: true }), col('class', 'Class', 'Clase', { required: true, enum: [...DATA_CLASSES] }), col('why', 'Why', 'Por qué')], {}),
      { name: 'level', label: L('Level', 'Nivel'), type: 'text', required: true, hint: 'conceptual, logical or physical.', hintEs: 'conceptual, lógico o físico.' },
      md('er', 'Diagram', 'Diagrama', 'The model as an ER diagram (a fenced mermaid block). A physical model is drawn from the extracted tables.', 'El modelo como diagrama ER (un bloque mermaid). Un modelo físico se dibuja desde las tablas extraídas.', { diagram: 'optional', kinds: ['data-model', 'data-flow', 'state'] }),
    ],
    example: { title: 'Returns data', status: 'active', summary: 'The tables and rules behind a return: what is stored, who owns it and what must hold.', fields: { purpose: 'The data of the returns feature.', level: 'logical', entities: [{ entity: 'Return', table: 'shop.returns', owner: 'svc:shop-api' }], rules: ['A return never exceeds what was paid'] } },
  },
  convention: {
    type: 'convention', prefix: 'conv', label: L('Convention', 'Convención'), question: L('How is it done here?', '¿Cómo se hace aquí?'),
    folder: 'conventions', statuses: LIFECYCLE, livesIn: ['application', 'module', 'project'], stage: 'build', anchors: 'optional',
    meta: [{ name: 'overrides', ref: ['conv:'], hint: 'A convention above that this one hardens or replaces in this branch.' }],
    fields: [
      { name: 'rule', label: L('Rule', 'Regla'), type: 'markdown', required: true, hint: 'The rule, in one or two sentences.' },
      { name: 'rationale', label: L('Why', 'Por qué'), type: 'markdown', required: true, hint: 'What goes wrong without it.' },
      { name: 'good', label: L('Good example', 'Ejemplo bueno'), type: 'markdown', required: true, hint: 'A short example that follows it, usually code.' },
      { name: 'bad', label: L('Bad example', 'Ejemplo malo'), type: 'markdown', hint: 'A short example that breaks it.' },
      { name: 'check', label: L('Check', 'Comprobación'), type: 'list', hint: '`forbid: <regex>` or `require: <regex>`, applied to the files the convention covers; `semgrep: <rule or ruleset>` (`p/owasp-top-ten`, a rule id, a rules file of the repo) runs Semgrep over them when it is installed.' },
      items('exceptions', 'Exceptions', 'Excepciones', 'Where it does not apply and why.', 'Dónde no aplica y por qué.', {}),
    ],
    example: { title: 'Errors as problem details', status: 'active', summary: 'HTTP errors answer RFC 9457 problem details.', fields: { rule: 'Every 4xx and 5xx answer has the `application/problem+json` shape.', rationale: 'Clients handle one error shape instead of one per service.', good: '`return ResponseEntity.of(ProblemDetail.forStatus(404)).build();`', check: ['forbid: ResponseEntity\\.status\\(\\d+\\)\\.body\\("'] } },
  },
  guide: {
    type: 'guide', prefix: 'guide', label: L('Guide', 'Guía'), question: L('How do I do X here?', '¿Cómo hago X aquí?'),
    folder: 'guides', statuses: LIFECYCLE, livesIn: ['application', 'project'], stage: 'build', anchors: 'optional',
    fields: [
      { name: 'goal', label: L('Goal', 'Objetivo'), type: 'markdown', required: true, hint: 'What you can do once you have followed it.' },
      { name: 'steps', label: L('Steps', 'Pasos'), type: 'list', required: true, hint: 'In order, one action each.' },
      { name: 'troubleshooting', label: L('When it fails', 'Cuando falla'), type: 'rows', hint: 'Symptom and fix.', columns: [{ name: 'symptom', label: L('Symptom', 'Síntoma'), required: true }, { name: 'fix', label: L('Fix', 'Arreglo'), required: true }] },
    ],
    example: { title: 'Add an endpoint', status: 'active', summary: 'The steps to add an endpoint, from its contract as a draft to a green flow.', fields: { goal: 'A new endpoint, documented and tested.', steps: ['Write the contract as proposed', 'Implement it', 'Run the affected flows'] } },
  },
  'test-plan': {
    type: 'test-plan', prefix: 'tp', label: L('Test plan', 'Plan de pruebas'), question: L('What must be tested, and at which level?', '¿Qué debe probarse y a qué nivel?'),
    folder: 'test-plans', statuses: LIFECYCLE, livesIn: ['application', 'module', 'process'], stage: 'test', anchors: 'no',
    fields: [
      { name: 'strategy', label: L('Strategy', 'Estrategia'), type: 'markdown', required: true, hint: 'How it is tested and why: which levels carry the weight.' },
      { name: 'scope', label: L('Scope', 'Alcance'), type: 'rows', required: true, hint: 'One row per target with the levels it needs: unit, integration, contract, e2e.', columns: [{ name: 'target', label: L('Target', 'Objetivo'), required: true, ref: MODULE_OR_PROCESS }, { name: 'levels', label: L('Levels', 'Niveles'), required: true }, { name: 'minimum', label: L('Minimum', 'Mínimo') }] },
      table('load', 'Load', 'Carga', 'One row per target held under load, with its budgets: an operation (`POST /refunds`, on the service it is called on: one with a body or a path parameter makes its newest recorded call again) or a flow (`flow:…`, whose last recorded journey is replayed, when it carries no session); its load in virtual users (`20 VU`) or requests per second (`50 rps`, a whole journey each for a flow); for how long (`30s`, `2m`); the p95 it may take (`300 ms`) and the errors it may have (`1 %`). `laru test load <env>` runs each row with k6 and keeps its result beside its budgets.', 'Una fila por objetivo bajo carga, con sus presupuestos: una operación (`POST /refunds`, con el servicio al que se llama: una con cuerpo o con un parámetro en la ruta repite su última llamada grabada) o un flujo (`flow:…`, cuyo último recorrido grabado se repite, si no lleva sesión); su carga en usuarios virtuales (`20 VU`) o peticiones por segundo (`50 rps`, un recorrido entero cada una en un flujo); cuánto dura (`30s`, `2m`); el p95 que puede tardar (`300 ms`) y los errores que puede tener (`1 %`). `laru test load <entorno>` corre cada fila con k6 y guarda su resultado junto a sus presupuestos.', [col('target', 'Target', 'Objetivo', { required: true }), col('service', 'Service', 'Servicio', { ref: SERVICE }), col('load', 'Users or rps', 'Usuarios o rps', { required: true }), col('duration', 'Duration', 'Duración', { required: true }), col('p95', 'p95 budget', 'Presupuesto p95'), col('errors', 'Max errors', 'Errores máx.')], {}),
      md('environments', 'Environments and test data', 'Entornos y datos de prueba', 'Which env and scenario each level runs on.', 'En qué entorno y escenario corre cada nivel.', { required: true }),
      md('criteria', 'Acceptance and exit criteria', 'Criterios de aceptación y salida', 'When the testing is done and what blocks a release.', 'Cuándo se da por terminada la prueba y qué bloquea una entrega.', { required: true }),
      items('not-tested', 'What is not tested', 'Qué no se prueba', 'What is left out on purpose and why.', 'Qué se deja fuera a propósito y por qué.', {}),
    ],
    example: { title: 'Returns tests', status: 'active', summary: 'Contract and end-to-end tests for returns.', fields: { strategy: 'The flow carries the weight: a return is only real when the money moves.', environments: 'Contract tests run on the local environment; the flow runs on the full one with the card mocked.', criteria: 'Every state of a return has a passing flow; a failing flow blocks the release.', scope: [{ target: 'mod:returns', levels: 'contract, e2e', minimum: 'one flow per state' }], load: [{ target: 'POST /refunds', service: 'svc:shop-api', load: '20 VU', duration: '1m', p95: '300 ms', errors: '1 %' }] } },
  },
  flow: {
    type: 'flow', prefix: 'flow', label: L('Flow', 'Flujo'), question: L('Which business journey is tested end to end?', '¿Qué recorrido de negocio se prueba de punta a punta?'),
    // abuse: an attack on the app played as a flow (docs/seguridad-plan.md, 7); it passes when the app refuses it
    // an abuse case lives apart from the modules' journeys, in the application's security/ folder (SECURITY_FOLDER)
    folder: 'flows', kinds: ['journey', 'abuse'], kindOptional: true, statuses: LIFECYCLE, livesIn: ['process', 'module', 'application'], stage: 'test', anchors: 'no',
    meta: [
      { name: 'realizes', ref: ['proc:'], hint: 'The process this journey walks through.' },
      { name: 'needs', ref: ['svc:', 'ds:', 'ext:'], list: true, hint: 'What must be running for it: services, stores and externals.' },
      { name: 'scenario', ref: ['scn:'], hint: 'The state it starts from: applied before it is played, once for every flow of a run that names it.' },
      { name: 'replays', hint: 'An abuse case only: the vulnerability Laru found that it replays (security_replay lists them by key), so «Seguridad» says whether it still reproduces.' },
      { name: 'timeout', hint: 'How long it may run before it is cut: 30s, 2m, 1h (1 s to 2 h). Without it the runner\'s 5 minutes apply.' },
      { name: 'screen', hint: 'The size of its browser window, width x height in pixels: 1920x1080, 1366x768, 390x844 for a phone. The video is recorded at that size, whole. Without it, 1280x720. Set it when the app needs more room or is used on a phone, never with page.setViewportSize() in the spec (the video would stay 1280x720 and come out cut).' },
      { name: 'device', hint: 'A phone it plays on instead of a browser: ios, android, or the name of a simulator or emulator of this machine (iPhone 17 Pro, laru-pixel). Its spec is then <slug>.maestro.yaml, played with Maestro: each Pasos row is a command or a runFlow with that label, in order; BASE_URL is the env\'s entrance as the phone reaches it, and a variant\'s data and the scenario\'s accounts (USER, PASSWORD, EMAIL) come as its variables. Laru boots the device when it is off and records its screen.' },
      { name: 'app', hint: 'The native app to install on the device before it plays: a .app (iOS simulator) or .apk (Android emulator), as a workspace path or repo:path. Without it the flow opens the web in the phone\'s browser (openLink: ${BASE_URL}).' },
    ],
    fields: [
      { name: 'goal', label: L('Goal', 'Objetivo'), type: 'markdown', required: true, hint: 'What the journey proves.' },
      { name: 'actors', label: L('Actors', 'Actores'), type: 'list', required: true, hint: 'Who takes part.' },
      { name: 'preconditions', label: L('Preconditions', 'Precondiciones'), type: 'rows', hint: 'What exists before the journey: an account, a file. The spec makes each row in prepare(), before the story\'s first step; underneath (the API, a session) only when «Proven in» names a flow that walks that path on screen (its story plays its Steps, each step checking what the person sees), does not prepare that same data underneath itself and relies only on flows that do the same.', columns: [{ name: 'data', label: L('Data', 'Dato'), required: true }, { name: 'proven', label: L('Proven in', 'Probado en'), ref: ['flow:'] }] },
      { name: 'steps', label: L('Steps', 'Pasos'), type: 'rows', required: true, hint: 'The story, step by step: what a person does on screen and what they see there, the validations of each form it fills among them (empty, format, limits, permission, each checking the message shown; Type validation). These become the steps of the one recorded test, with no API call inside.', columns: [{ name: 'step', label: L('Step', 'Paso'), required: true }, { name: 'actor', label: L('Actor', 'Actor'), required: true }, { name: 'service', label: L('Service', 'Servicio'), ref: SERVICE }, { name: 'expected', label: L('Expected', 'Se espera'), required: true }, { name: 'kind', label: L('Type', 'Tipo'), enum: ['validation'] }] },
      { name: 'variants', label: L('Variants', 'Variantes'), type: 'rows', hint: 'The same journey played again whole with other data, each a story of its own with its video and its result: a variant is not a step and not a fragment. Data: key: value pairs split by ;, which the spec reads as variant.data.<key>. Scenario: the state it starts from when it is not the flow\'s (scn:…), applied before it with its own session. The flow passes when every variant does.', columns: [{ name: 'variant', label: L('Variant', 'Variante'), required: true }, { name: 'what', label: L('What changes', 'Qué cambia'), required: true }, { name: 'data', label: L('Data', 'Datos') }, { name: 'scenario', label: L('Scenario', 'Escenario'), ref: ['scn:'] }, { name: 'expected', label: L('Expected', 'Se espera') }] },
      { name: 'validated', label: L('Validations in', 'Validaciones en'), type: 'refs', ref: ['flow:'], hint: 'The flows that hold the validation steps of the forms this story fills through a shared helper (sign-in, upload) and does not validate itself: each such form needs a flow here whose validation step, played on screen, fills it last itself, inline or with the function that fills it.' },
    ],
    example: { title: 'Return a paid order', status: 'active', summary: 'A customer returns a paid order and gets the money back.', meta: { needs: ['svc:shop-api'] }, fields: { goal: 'The money of a returned order goes back to the card.', actors: ['Customer'], preconditions: [{ data: 'A customer with a paid order' }], steps: [{ step: 'Open the order', actor: 'Customer', service: 'svc:shop-api', expected: 'The order shows as paid' }, { step: 'Ask for the return with no reason', actor: 'Customer', expected: 'The form says the reason is required', kind: 'validation' }, { step: 'Ask for the return', actor: 'Customer', service: 'svc:shop-api', expected: 'The return shows as pending' }] } },
  },
  scenario: {
    type: 'scenario', prefix: 'scn', label: L('Scenario', 'Escenario'), question: L('What state must the system be in to test or show this?', '¿En qué estado tiene que estar el sistema para probar o enseñar esto?'),
    folder: 'scenarios', statuses: LIFECYCLE, livesIn: ['application', 'module', 'process'], stage: 'test', anchors: 'no',
    meta: [
      { name: 'env', hint: 'The env it is applied on; default local.' },
      { name: 'needs', ref: ['svc:', 'ds:', 'ext:'], list: true, hint: 'What must be running for its setup.' },
      { name: 'extends', ref: ['scn:'], hint: 'A scenario this one starts from: it shares its snapshot and only changes mocks and faults, with no setup of its own.' },
      { name: 'exclusive', hint: 'true when it needs a store that is empty, not only a fresh account: it runs alone, at the end of a run, restored from its snapshot. Without it a run seeds the scenario for each flow, with its own names, beside the others.' },
    ],
    fields: [
      { name: 'steps', label: L('Preparation', 'Preparación'), type: 'rows', hint: 'What its setup does to get there, in order, one row each, in the words of whoever reads the scenario and not its code: who it registers and with what role, what it uploads or creates and for whom, what it waits for, and the service each goes through. With «Given» it says what applying it does; one that only `extends` has none.', columns: [{ name: 'step', label: L('Step', 'Paso'), required: true }, { name: 'service', label: L('Service', 'Servicio'), ref: SERVICE }] },
      { name: 'given', label: L('Given', 'Estado'), type: 'rows', required: true, hint: 'What is true once it is applied, one row each: the data, who can sign in, how an external answers.', columns: [{ name: 'kind', label: L('Kind', 'Clase'), required: true, enum: ['data', 'identity', 'mock', 'fault'] }, { name: 'what', label: L('What', 'Qué'), required: true }] },
      { name: 'mocks', label: L('Mocks', 'Mocks'), type: 'rows', hint: 'How each mocked dependency answers while it is applied.', columns: [{ name: 'service', label: L('Service', 'Servicio'), required: true }, { name: 'mode', label: L('Mode', 'Modo'), required: true, enum: ['contract', 'record', 'simulate', 'spy', 'script'] }] },
      { name: 'faults', label: L('Faults', 'Fallos'), type: 'rows', hint: 'Faults on an edge while it is applied: latency in ms, a status answered instead, a probability. On a mail or SMS mailbox the method is the stage (CONNECT, AUTH, MAIL, RCPT, DATA, DELIVERY, POST), the path the recipient and the code the provider\'s own.', columns: [{ name: 'service', label: L('Service', 'Servicio'), required: true }, { name: 'latency', label: L('Latency (ms)', 'Latencia (ms)') }, { name: 'status', label: L('Status', 'Estado HTTP') }, { name: 'p', label: L('Probability', 'Probabilidad') }, { name: 'method', label: L('Method or stage', 'Método o etapa') }, { name: 'path', label: L('Path or recipient', 'Ruta o destinatario') }, { name: 'code', label: L('Provider code', 'Código del proveedor') }] },
      { name: 'mailbox', label: L('Mailbox', 'Buzón'), type: 'rows', hint: 'What happens to the env\'s mailbox when it is applied: `clear` empties it; `inbound-sms` sends the app an incoming text once everything else is applied (detail: `+57300555…: STOP`, the number and the text).', columns: [{ name: 'action', label: L('Action', 'Acción'), required: true }, { name: 'detail', label: L('Detail', 'Detalle') }] },
      { name: 'restart', label: L('Restart', 'Reiniciar'), type: 'refs', ref: SERVICE, hint: 'Services that keep state in memory and are restarted when it is applied.' },
    ],
    example: { title: 'A customer with a paid order', status: 'active', summary: 'One customer, one paid order, the card mocked.', meta: { needs: ['svc:shop-api'] }, fields: { steps: [{ step: 'Registers ana, a customer', service: 'svc:shop-api' }, { step: 'Ana orders a book and pays it with the test card', service: 'svc:shop-api' }], given: [{ kind: 'identity', what: 'ana, a customer, signed in (password from vars.CUSTOMER_PASSWORD)' }, { kind: 'data', what: 'Order A-1042, paid with a card' }, { kind: 'mock', what: 'The card provider answers from its recordings' }], mocks: [{ service: 'stripe', mode: 'simulate' }] } },
  },
  architecture: {
    type: 'architecture', prefix: 'arch', label: L('Architecture', 'Arquitectura'), question: L('How is it built, and why in that shape?', '¿Cómo está construido y por qué con esa forma?'),
    folder: 'architecture', statuses: LIFECYCLE, expects: ['decided_by'], livesIn: ['application'], stage: 'design', anchors: 'no',
    fields: [
      table('components', 'Key components', 'Componentes clave', 'The parts that matter and what each is for. The context (C4 level 1) and containers (level 2) are drawn from the map.', 'Las piezas que importan y para qué sirve cada una. El contexto (C4 nivel 1) y los contenedores (nivel 2) se dibujan desde el mapa.', [col('component', 'Component', 'Componente', { required: true }), col('role', 'Role', 'Papel', { required: true }), col('tech', 'Technology', 'Tecnología')], { required: true }),
      md('views', 'Views', 'Vistas', 'The system drawn (fenced mermaid blocks): its context (C4 level 1, who uses it and which systems it talks to) and its containers (C4 level 2, the deployable parts and how they talk). The map proposes both; the intent the code does not show is added here.', 'El sistema dibujado (bloques mermaid): su contexto (C4 nivel 1, quién lo usa y con qué sistemas habla) y sus contenedores (C4 nivel 2, las piezas desplegables y cómo se hablan). El mapa propone los dos; aquí se añade la intención que el código no muestra.', { required: true, diagram: 'required', kinds: ['c4-context', 'c4-container', 'integration'] }),
      { name: 'decisions', label: L('Decisions', 'Decisiones'), type: 'refs', required: true, ref: ['dec:'], hint: 'The decisions that shaped it.', hintEs: 'Las decisiones que la moldearon.' },
      table('rules', 'Dependency rules', 'Reglas de dependencias', 'What may depend on what, checked against the imports of the code in every language (tests aside): `laru check` warns of each import that breaks a rule. From and To name a module (`mod:x`), a project (`repo:x`), a service, `repo:path/**` or a path glob. `forbidden`: no file of From imports one of To. `allowed`: the files of From import only their own and those of the To of their allowed rows.', 'Qué puede depender de qué, comprobado contra las importaciones del código en todos los lenguajes (las pruebas aparte): `laru check` avisa de cada importación que rompe una regla. Desde y Hacia nombran un módulo (`mod:x`), un proyecto (`repo:x`), un servicio, `repo:ruta/**` o un glob de rutas. `forbidden`: ningún fichero de Desde importa uno de Hacia. `allowed`: los ficheros de Desde solo importan los suyos y los de los Hacia de sus filas permitidas.', [col('from', 'From', 'Desde', { required: true }), col('to', 'To', 'Hacia', { required: true }), col('rule', 'Rule', 'Regla', { required: true, enum: ['allowed', 'forbidden'] }), col('reason', 'Reason', 'Motivo')], {}),
      table('risks', 'Risks and debt', 'Riesgos y deuda', 'What could hurt and what is owed.', 'Qué podría doler y qué se debe.', [col('risk', 'Risk', 'Riesgo', { required: true }), col('mitigation', 'Mitigation', 'Mitigación')], {}),
      table('zones', 'Trust zones', 'Zonas de confianza', 'Where each service, store and external system sits, from the least trusted to the most: internet (outside the system), perimeter (what takes calls from outside: a web front, a public API), internal (what only the system calls) and data (the stores). One row per element (`svc:`, `ds:`, `ext:`); what has no row Laru proposes from the map. A call that skips a zone, or a store or internal service that publishes a port outside, is said.', 'Dónde está cada servicio, almacén y sistema externo, del menos confiable al más: internet (fuera del sistema), perímetro (lo que recibe llamadas de fuera: un front web, una API pública), interna (lo que solo llama el propio sistema) y datos (los almacenes). Una fila por elemento (`svc:`, `ds:`, `ext:`); lo que no tiene fila Laru lo propone desde el mapa. Se avisa de una llamada que se salta una zona, y de un almacén o un servicio interno que publica un puerto hacia fuera.', [col('element', 'Element', 'Elemento', { required: true }), col('zone', 'Zone', 'Zona', { required: true, enum: [...ZONES] }), col('why', 'Why', 'Por qué')], {}),
      table('threats', 'Threat model', 'Modelo de amenazas', 'STRIDE, one row per threat: the element it threatens (`svc:`, `ds:`, `ext:`, or the flow between two: `svc:shop-api -> ext:stripe`), its category, what could happen, how it is mitigated and where that stands. `context` on this piece lists the threats the map suggests (endpoints with no auth in their code, calls to external systems, stores holding secrets, endpoints that take files). A row without a mitigation is a check warning (`threat-unmitigated`), unless it is accepted: a risk taken on purpose. «Evidence» proves a mitigation: an abuse case (a flow of kind `abuse`, `flow:x`: the attack played on screen or by the API, which passes when the app refuses it), a convention whose rule the code keeps (`conv:x`), a finding type that must stay closed on the element (`dast-csp`), or `chaos` for a denial of service (its piece taken down while the flows that use it play again, `laru security chaos`: they must all pass); a mitigated threat is proven only when all of it holds, and one whose evidence fails opens again (`threat-evidence-failing`).', 'STRIDE, una fila por amenaza: el elemento que amenaza (`svc:`, `ds:`, `ext:`, o el flujo entre dos: `svc:shop-api -> ext:stripe`), su categoría, qué podría pasar, cómo se mitiga y en qué punto está. `context` sobre esta pieza lista las amenazas que sugiere el mapa (endpoints sin auth en su código, llamadas a sistemas externos, almacenes que guardan secretos, endpoints que reciben ficheros). Una fila sin mitigación es un aviso de check (`threat-unmitigated`), salvo que esté aceptada: un riesgo asumido a propósito. La «Evidencia» prueba una mitigación: un caso de abuso (un flujo de clase `abuse`, `flow:x`: el ataque jugado en pantalla o por el API, que pasa cuando la app lo rechaza), una convención cuya regla cumple el código (`conv:x`), un tipo de hallazgo que debe seguir cerrado sobre el elemento (`dast-csp`) o `chaos` para una denegación de servicio (su pieza caída mientras se vuelven a jugar los flujos que la usan, `laru security chaos`: todos deben pasar); una amenaza mitigada solo está probada cuando todo eso se cumple, y la que tiene una evidencia que falla vuelve a abrirse (`threat-evidence-failing`).', [col('element', 'Element', 'Elemento', { required: true }), col('stride', 'STRIDE', 'STRIDE', { required: true, enum: [...STRIDE] }), col('threat', 'Threat', 'Amenaza', { required: true }), col('mitigation', 'Mitigation', 'Mitigación'), col('status', 'Status', 'Estado', { enum: ['open', 'mitigated', 'accepted'] }), col('evidence', 'Evidence', 'Evidencia')], {}),
      table('asvs', 'OWASP ASVS', 'OWASP ASVS', 'The OWASP ASVS 4.0.3 requirements declared by hand: those Laru has no evidence for (a review, a pentest, a control outside the code), or that do not apply. One row per requirement (`V2.1.1`): met or not-applicable, why (who checked it and how), its level when Laru does not know it, and the date (YYYY-MM-DD) until which it holds; past it, it counts as failing. Laru checks part of the standard itself (`security_context` part `asvs`): where its evidence says met or failing, it wins over a row here.', 'Los requisitos de OWASP ASVS 4.0.3 declarados a mano: los que Laru no puede comprobar (una revisión, un pentest, un control fuera del código) o que no aplican. Una fila por requisito (`V2.1.1`): cumplido o no aplica, por qué (quién lo comprobó y cómo), su nivel cuando Laru no lo conoce y la fecha (AAAA-MM-DD) hasta la que vale; pasada, cuenta como fallido. Laru comprueba una parte del estándar por sí mismo (`security_context` parte `asvs`): donde su evidencia dice cumplido o fallido, gana a la fila de aquí.', [col('requirement', 'Requirement', 'Requisito', { required: true }), col('status', 'Status', 'Estado', { required: true, enum: ['met', 'not-applicable'] }), col('why', 'Why', 'Por qué', { required: true }), col('level', 'Level', 'Nivel', { enum: ['1', '2', '3'] }), col('until', 'Until', 'Hasta')], {}),
    ],
    example: { title: 'Shop architecture', status: 'active', summary: 'How the shop is put together: services, stores and the decisions behind them.', relations: { decided_by: ['dec:refunds-are-asynchronous'] }, fields: { components: [{ component: 'shop-api', role: 'Orders and payments', tech: 'Spring Boot' }, { component: 'postgres', role: 'Orders store', tech: 'PostgreSQL' }], views: '```mermaid\nC4Container\n  title Shop, containers\n  Person(customer, "Customer")\n  System_Boundary(shop, "Shop") {\n    Container(api, "shop-api", "Spring Boot", "Orders and payments")\n    ContainerDb(db, "postgres", "PostgreSQL", "Orders")\n  }\n  System_Ext(stripe, "Stripe", "Card payments")\n  Rel(customer, api, "Orders and pays", "HTTPS")\n  Rel(api, db, "Reads and writes", "JDBC")\n  Rel(api, stripe, "Charges", "REST")\n```', decisions: ['dec:refunds-are-asynchronous'], rules: [{ from: 'mod:returns', to: 'shop-api:src/main/java/acme/payments/**', rule: 'forbidden', reason: 'Returns asks payments through its API, never its code' }], risks: [{ risk: 'One database for every service', mitigation: 'A schema per service' }], threats: [{ element: 'svc:shop-api -> ext:stripe', stride: 'information-disclosure', threat: 'Card numbers could pass through shop-api on their way to Stripe', mitigation: 'The card is typed into Stripe Elements: shop-api only ever sees its token', status: 'mitigated' }] } },
  },
  versioning: {
    type: 'versioning', prefix: 'ver', label: L('Versioning', 'Versionamiento'), question: L('How do branches, versions and releases work here?', '¿Cómo funcionan aquí las ramas, las versiones y las entregas?'),
    folder: 'versioning', statuses: LIFECYCLE, expects: ['relates_to'], livesIn: ['application', 'project'], stage: 'build', anchors: 'no',
    fields: [
      table('branches', 'Branch strategy', 'Estrategia de ramas', 'Each kind of branch: its pattern, what it is for, where it starts and how long it lives. Laru reads the live branches from git and checks them against this table.', 'Cada tipo de rama: su patrón, para qué sirve, de dónde sale y cuánto vive. Laru lee las ramas vivas de git y las contrasta con esta tabla.', [col('pattern', 'Pattern', 'Patrón', { required: true }), col('purpose', 'Purpose', 'Para qué', { required: true }), col('from', 'Starts from', 'Sale de'), col('lifetime', 'Lifetime', 'Vida máxima')], { required: true }),
      md('graph', 'Branches and releases', 'Ramas y entregas', 'The strategy drawn (a fenced mermaid gitGraph block): where each kind of branch starts and merges, where a release is tagged and how an urgent fix goes back.', 'La estrategia dibujada (un bloque mermaid gitGraph): de dónde sale y adónde vuelve cada tipo de rama, dónde se etiqueta una entrega y cómo regresa un arreglo urgente.', { required: true, diagram: 'required', kinds: ['versioning'] }),
      md('numbering', 'Version numbering', 'Numeración de versiones', 'How a version number is chosen (semver, calendar) and what bumps it.', 'Cómo se elige el número de versión (semver, calendario) y qué lo sube.', { required: true }),
      md('releases', 'Tags and releases', 'Tags y releases', 'How a release is cut, tagged and published.', 'Cómo se corta, se etiqueta y se publica una entrega.', { required: true }),
      md('changelog', 'Changelog', 'Changelog', 'Where changes are recorded and who writes them.', 'Dónde se anotan los cambios y quién los escribe.', { required: true }),
      md('support', 'Compatibility and support', 'Compatibilidad y soporte', 'Which versions are supported and for how long.', 'Qué versiones se soportan y por cuánto tiempo.', {}),
      table('flags', 'Feature flags', 'Feature flags', 'Each feature flag the code reads: its key as the code names it (`new-checkout`, `feature.new-checkout`, `FEATURE_NEW_CHECKOUT`), what it is for, who owns it and the date (YYYY-MM-DD) by which it must be gone. Laru reads the flags of the code in every language and checks them against this table: one in the code and not here, one here and gone from the code, one past its date.', 'Cada feature flag que lee el código: su clave como la nombra el código (`new-checkout`, `feature.new-checkout`, `FEATURE_NEW_CHECKOUT`), para qué sirve, de quién es y la fecha (AAAA-MM-DD) en que debe haberse quitado. Laru lee los flags del código en todos los lenguajes y los contrasta con esta tabla: uno en el código y no aquí, uno aquí que ya no está en el código, uno pasado de su fecha.', [col('flag', 'Flag', 'Flag', { required: true }), col('purpose', 'Purpose', 'Para qué', { required: true }), col('owner', 'Owner', 'Responsable'), col('remove-by', 'Remove by', 'Quitar antes de')], {}),
    ],
    example: { title: 'Shop versioning', status: 'active', summary: 'Trunk-based branches and semantic versions for every project.', relations: { relates_to: ['svc:shop-api'] }, fields: { branches: [{ pattern: 'main', purpose: 'Always releasable', from: '-', lifetime: 'permanent' }, { pattern: 'feature/*', purpose: 'One change', from: 'main', lifetime: '5 days' }], graph: '```mermaid\n---\ntitle: Shop branches\n---\ngitGraph\n  commit id: "start"\n  branch feature/returns\n  commit id: "partial returns"\n  checkout main\n  merge feature/returns tag: "v1.4.0"\n  branch hotfix/refund\n  commit id: "refund rounding"\n  checkout main\n  merge hotfix/refund tag: "v1.4.1"\n```', numbering: 'Semantic: a breaking API change bumps the major.', releases: 'A tag vX.Y.Z on main publishes the images.', changelog: 'CHANGELOG.md, written in the pull request.' } },
  },
  artifact: {
    type: 'artifact', prefix: 'artifact', label: L('Artifact', 'Artefacto'), question: L('What does it publish for others to consume, and how?', '¿Qué publica para que otros lo consuman y cómo?'),
    folder: 'artifacts', statuses: LIFECYCLE, livesIn: ['application', 'module', 'project'], stage: 'build', anchors: 'optional',
    fields: [
      md('overview', 'What it is and what it solves', 'Qué es y qué resuelve', 'What it publishes (a library, a container image, a package, a reusable pipeline, a shared schema), for whom, and what it does NOT solve.', 'Qué publica (una librería, una imagen de contenedor, un paquete, un pipeline reutilizable, un esquema compartido), para quién y qué NO resuelve.', { required: true }),
      md('consumption', 'How it is consumed', 'Cómo se consume', 'The exact coordinate (group, name, version), the registry it lives in, and the smallest usage example.', 'La coordenada exacta (grupo, nombre, versión), el registro donde vive y el ejemplo de uso más pequeño.', { required: true }),
      md('versioning', 'Versioning and compatibility', 'Versionado y compatibilidad', 'Version scheme, which change breaks compatibility, how many versions are supported and how long a deprecation lasts.', 'Esquema de versiones, qué cambio rompe la compatibilidad, cuántas versiones se mantienen y cuánto dura una retirada.', { required: true }),
      table('consumers', 'Who consumes it', 'Quién lo consume', 'Consumer, the version it uses and since when: it says who to warn before breaking something.', 'Consumidor, la versión que usa y desde cuándo: dice a quién avisar antes de romper algo.', [col('consumer', 'Consumer', 'Consumidor', { required: true }), col('version', 'Version', 'Versión', { required: true }), col('since', 'Since', 'Desde')], { required: true }),
      md('publication', 'How it is published', 'Cómo se publica', 'What triggers publication, which pipeline builds it, where it is signed and who may publish by hand.', 'Qué dispara la publicación, qué pipeline lo construye, dónde se firma y quién puede publicar a mano.', {}),
    ],
    example: { title: 'Payments client', status: 'active', summary: 'The Java client of the payments API: signs requests and remembers the idempotency key.', fields: {
      overview: 'A Java client for the payments API: it signs the request and turns a 202 into a future. It does not hide the API or retry for you.',
      consumption: 'com.example.payments:gateway-client:2.4.1, from the internal Maven registry.',
      versioning: 'Semantic versions; a removed method is a major change. The last two minors are supported.',
      consumers: [{ consumer: 'shop-api', version: '2.4.1', since: '2025-03' }],
    } },
  },
  stack: {
    type: 'stack', prefix: 'stack', label: L('Stack', 'Stack'), question: L('Which technologies does it run on, and how are they kept up to date?', '¿Sobre qué tecnologías corre y cómo se mantienen al día?'),
    folder: 'stacks', statuses: LIFECYCLE, livesIn: ['application', 'project'], stage: 'build', anchors: 'no',
    fields: [
      md('overview', 'Summary', 'Resumen', 'The stack in a paragraph. Versions are extracted from the repos.', 'El stack en un párrafo. Las versiones se extraen de los repos.', { required: true }),
      table('critical', 'Critical dependencies', 'Dependencias críticas', 'What the application cannot live without and why.', 'Sin qué no puede vivir la aplicación y por qué.', [col('dependency', 'Dependency', 'Dependencia', { required: true }), col('why', 'Why', 'Por qué')], {}),
      md('updates', 'Update policy', 'Política de actualización', 'How often and how dependencies are updated, and who decides.', 'Cada cuánto y cómo se actualizan las dependencias, y quién decide.', { required: true }),
    ],
    example: { title: 'Shop stack', status: 'active', summary: 'Java and Spring Boot services on PostgreSQL, with an Angular front end.', fields: { overview: 'Java 21 and Spring Boot 3 services, an Angular front end, PostgreSQL.', updates: 'Dependabot weekly; a major version needs a decision.' } },
  },
  infrastructure: {
    type: 'infrastructure', prefix: 'infra', label: L('Infrastructure', 'Infraestructura'), question: L('Where does it run in production, and how is it watched?', '¿Dónde corre en producción y cómo se vigila?'),
    folder: 'infrastructure', statuses: LIFECYCLE, expects: ['depends_on'], livesIn: ['application'], stage: 'operate', anchors: 'no',
    fields: [
      table('envs', 'Production environments', 'Entornos de producción', 'Each environment: its address, what it is for, who deploys and what data it holds.', 'Cada entorno: su dirección, para qué es, quién despliega y qué datos tiene.', [col('env', 'Environment', 'Entorno', { required: true }), col('url', 'URL', 'URL'), col('purpose', 'Purpose', 'Para qué'), col('deploys', 'Deployed by', 'Quién despliega'), col('data', 'Data', 'Datos')], { required: true }),
      md('topology', 'Production topology', 'Topología de producción', 'How the pieces are laid out in production, with a diagram (a fenced mermaid block, deployment style).', 'Cómo se reparten las piezas en producción, con un diagrama (un bloque mermaid, estilo despliegue).', { required: true, diagram: 'required', kinds: ['deployment'] }),
      md('network', 'Network and security', 'Red y seguridad', 'What is exposed, behind what, and how it is protected, with a diagram of the zones and the traffic allowed between them (a fenced mermaid block).', 'Qué se expone, detrás de qué y cómo se protege, con un diagrama de las zonas y el tráfico permitido entre ellas (un bloque mermaid).', { required: true, diagram: 'required', kinds: ['network'] }),
      md('observability', 'Observability', 'Observabilidad', 'Logs, metrics, traces, alerts and who gets paged.', 'Logs, métricas, trazas, alertas y a quién se avisa.', { required: true }),
      table('slo', 'SLO', 'SLO', 'What each service or operation must hold: the target (a service, `svc:…`, or a contract\'s operation, `GET /orders/{id}`), its latency p95 and p99 in ms, its error rate (answers with a 5xx) and its availability (answered without one) in %. Laru measures each against the requests the tap saw reach it in the last runs, and `check` warns of one breached.', 'Lo que debe cumplir cada servicio u operación: el objetivo (un servicio, `svc:…`, o la operación de un contrato, `GET /orders/{id}`), su latencia p95 y p99 en ms, su tasa de errores (respuestas 5xx) y su disponibilidad (respondidas sin un 5xx) en %. Laru mide cada uno con las peticiones que el tap vio llegarle en los últimos runs, y `check` avisa del que no se cumple.', [col('target', 'Target', 'Objetivo', { required: true }), col('p95', 'Latency p95 (ms)', 'Latencia p95 (ms)'), col('p99', 'Latency p99 (ms)', 'Latencia p99 (ms)'), col('errors', 'Error rate (%)', 'Tasa de errores (%)'), col('availability', 'Availability (%)', 'Disponibilidad (%)')], {}),
      md('delivery', 'Delivery (CI/CD)', 'Entrega (CI/CD)', 'How a change reaches each environment: the pipelines, what gates them (tests, approvals) and how a release is undone. Laru reads the repos\' pipelines and sets them beside the environments above.', 'Cómo llega un cambio a cada entorno: los pipelines, qué los detiene (pruebas, aprobaciones) y cómo se deshace una entrega. Laru lee los pipelines de los repos y los pone junto a los entornos de arriba.', {}),
      { ...production('Name the participant: a service, a data store or an external.'), label: L('Production aspects', 'Aspectos de producción') },
      md('continuity', 'Continuity', 'Continuidad', 'Backups, recovery targets and what happens when a zone fails.', 'Copias, objetivos de recuperación y qué pasa si cae una zona.', {}),
      md('cost', 'Cost', 'Coste', 'What it costs and what drives it.', 'Lo que cuesta y qué lo mueve.', {}),
    ],
    example: { title: 'Shop production', status: 'active', summary: 'Kubernetes in one region: how it is laid out, exposed and watched.', relations: { depends_on: ['svc:shop-api'] }, fields: { envs: [{ env: 'prod', url: 'https://shop.example', purpose: 'Customers', deploys: 'Platform team', data: 'Real' }], topology: '```mermaid\n---\ntitle: Production topology\n---\nflowchart LR\n  subgraph region["Region eu-west-1"]\n    k8s@{ icon: "logos:kubernetes", form: "square", label: "Cluster", pos: "b" }\n    db@{ icon: "logos:postgresql", form: "square", label: "Managed PostgreSQL", pos: "b" }\n  end\n  k8s -->|JDBC| db\n```', network: 'Only the ingress is public; services talk on the cluster network.\n\n```mermaid\n---\ntitle: Shop zones\n---\nflowchart LR\n  internet((Internet))\n  subgraph public["Public zone"]\n    ingress[Ingress]\n  end\n  subgraph cluster["Cluster network"]\n    api[shop-api]\n    db[(postgres)]\n  end\n  internet -->|HTTPS 443| ingress\n  ingress -->|HTTP| api\n  api -->|JDBC 5432| db\n```', observability: 'Logs to Loki, metrics to Prometheus, alerts to the platform on-call.', slo: [{ target: 'svc:shop-api', p95: '300', p99: '800', errors: '1', availability: '99.9' }] } },
  },
  secrets: {
    type: 'secrets', prefix: 'sec', label: { en: 'Secrets', es: 'Secretos' }, question: { en: 'Which secrets does it need, where do they live and who rotates them?', es: '¿Qué secretos necesita, dónde viven y quién los rota?' },
    folder: 'secrets', statuses: LIFECYCLE, livesIn: ['application', 'module', 'service'], stage: 'operate', anchors: 'no',
    fields: [
      table('needs', 'What it needs', 'Qué necesita', 'Each secret by name (never its value): what for, where it lives, who rotates it and how often.', 'Cada secreto por su nombre (nunca su valor): para qué, dónde vive, quién lo rota y cada cuánto.', [col('secret', 'Secret', 'Secreto', { required: true }), col('purpose', 'Purpose', 'Para qué'), col('lives', 'Where it lives', 'Dónde vive'), col('rotates', 'Rotated by', 'Quién rota'), col('every', 'Every', 'Cada cuánto')], { required: true }),
      md('rotation', 'Rotation', 'Rotación', 'How a secret is rotated without downtime.', 'Cómo se rota un secreto sin caída.', {}),
      items('never', 'What must never happen', 'Lo que nunca debe pasar', 'Rules about secrets: never in a repo, in a log, in a screenshot.', 'Reglas sobre secretos: nunca en un repo, en un log, en una captura.', {}),
    ],
    example: { title: 'Shop secrets', status: 'active', summary: 'The secrets the shop needs, where each one lives and who rotates it, never its value.', fields: { needs: [{ secret: 'STRIPE_API_KEY', purpose: 'Charge cards', lives: 'The vault, level service', rotates: 'Platform team', every: '90 days' }] } },
  },
  postmortem: {
    type: 'postmortem', prefix: 'pm', label: L('Postmortem', 'Postmortem'), question: L('What happened in an incident, why, and what is done so it does not happen again?', '¿Qué pasó en un incidente, por qué y qué se hace para que no vuelva a pasar?'),
    folder: 'postmortems', statuses: LIFECYCLE, livesIn: ['application', 'service', 'module'], stage: 'operate', anchors: 'no',
    fields: [
      md('overview', 'Summary', 'Resumen', 'What happened, its impact (who and what was affected, how many) and its duration (from when it started to when it was recovered).', 'Qué pasó, su impacto (a quién y a qué afectó, a cuántos) y su duración (desde que empezó hasta que se recuperó).', { required: true }),
      table('timeline', 'Timeline', 'Línea de tiempo', 'What happened when, in order: when it started, when it was detected, each step of the response and the recovery.', 'Qué pasó y cuándo, en orden: cuándo empezó, cuándo se detectó, cada paso de la respuesta y la recuperación.', [col('time', 'Time', 'Hora', { required: true }), col('event', 'Event', 'Evento', { required: true })], { required: true }),
      md('root-cause', 'Root cause', 'Causa raíz', 'Why it happened, down to the cause that, removed, keeps it from happening again. Blameless: what failed, never who.', 'Por qué pasó, hasta la causa que, quitada, evita que vuelva a pasar. Sin culpables: qué falló, nunca quién.', { required: true }),
      md('lessons', 'What went well and what did not', 'Qué funcionó y qué no', 'What helped in the response and what made it harder or slower.', 'Qué ayudó en la respuesta y qué la hizo más difícil o más lenta.', { required: true }),
      table('actions', 'Actions', 'Acciones', 'What is done so it does not happen again: each action with its owner (a team or a role), its due date and the Spec (`sp:`) or ticket that carries it. An action a Spec carries is done when the Spec is; another, when its Done says yes. One past its date and not done, or whose Spec is not done, is a check warning.', 'Qué se hace para que no vuelva a pasar: cada acción con su responsable (un equipo o un rol), su fecha y la Spec (`sp:`) o el ticket que la lleva. Una acción que lleva una Spec está hecha cuando la Spec lo está; otra, cuando su Hecha dice sí (`yes` en el fichero). Una pasada su fecha y sin hacer, o cuya Spec no está hecha, es un aviso de check.', [col('action', 'Action', 'Acción', { required: true }), col('owner', 'Owner', 'Responsable', { required: true }), col('due', 'Due', 'Fecha', { required: true, date: true }), col('done', 'Done', 'Hecha', { enum: ['yes', 'no'] }), col('link', 'Spec or ticket', 'Spec o ticket')], { required: true }),
      { name: 'regression', label: L('Regression', 'Regresión'), type: 'refs', ref: ['flow:'], hint: 'The flows that play what happened so it cannot come back unseen: a regression flow, or an abuse case (a flow of kind `abuse`) when it was an attack. Name each in the «Evidence» of the threat it proves (the Architecture\'s threat model); a postmortem with none, or one no threat names, is a check warning.', hintEs: 'Los flujos que juegan lo que pasó para que no vuelva sin que se vea: un flujo de regresión, o un caso de abuso (un flujo de clase `abuse`) si fue un ataque. Nombra cada uno en la «Evidencia» de la amenaza que prueba (el modelo de amenazas de la Arquitectura); un postmortem sin ninguno, o con uno que ninguna amenaza nombra, es un aviso de check.' },
    ],
    example: { title: 'Refunds stuck on 3 November', status: 'active', summary: 'Refunds stayed pending for two hours because the worker retried Stripe without backing off.', fields: {
      overview: 'On 2026-11-03 refunds stayed pending for 2 h 10 min: 340 customers waited for their money and support answered 85 tickets. No refund was lost.',
      timeline: [{ time: '2026-11-03 09:12', event: 'Stripe answers 429 and the refund worker stops sending refunds' }, { time: '2026-11-03 09:40', event: 'Support reports refunds stuck as pending' }, { time: '2026-11-03 11:22', event: 'The worker is restarted with a lower rate and the queue drains' }],
      'root-cause': 'The refund worker retried a 429 at once and without limit, so Stripe kept limiting it: it never backed off.',
      lessons: 'Went well: the queue kept every refund, so none was lost. Went badly: no alert watched the queue, so support saw it before the team did.',
      actions: [{ action: 'Retry Stripe with exponential backoff', owner: 'Commerce', due: '2026-12-15', link: 'SHOP-412' }, { action: 'Alert when the refunds queue grows for 10 minutes', owner: 'Platform team', due: '2026-11-20', done: 'yes', link: 'SHOP-413' }],
    } },
  },
  agreement: {
    type: 'agreement', prefix: 'agr', label: L('Working agreement', 'Working agreement'), question: L('How do you work in this workspace? Yours: it stays on this machine, out of git.', '¿Cómo trabajas tú en este workspace? Es tuya: se queda en esta máquina, fuera de git.'),
    folder: 'agreements', statuses: LIFECYCLE, livesIn: ['application'], stage: 'plan', anchors: 'no',
    fields: [
      md('purpose', 'Purpose', 'Propósito', 'What this workspace is for (proofs of concept, tickets of a sprint, a migration…) and what that allows or forbids.', 'Para qué es este workspace (pruebas de concepto, tickets de un sprint, una migración…) y qué permite o prohíbe eso.', { required: true }),
      md('notes', 'Instructions for the agent', 'Instrucciones para el agente', 'How you want the agent to work here, in your words: anything you decided (how it delivers a PR or a commit, how it tests, how it reports, what it checks before finishing, how it talks to you). Group them under headings: each heading is brought to the agent at the moment it talks about (the request that touches it, a commit, a push, a PR, a ticket). This is how the agent works, not how the project is: that is its documentation.', 'Cómo quieres que trabaje el agente aquí, con tus palabras: lo que decidiste (cómo entrega un PR o un commit, cómo prueba, cómo informa, qué comprueba antes de terminar, cómo te habla). Agrúpalas con títulos: cada título le llega al agente en el momento del que habla (la petición que lo toca, un commit, un push, un PR, un ticket). Es cómo trabaja el agente, no cómo es el proyecto: eso es su documentación.', { alias: ['Notes', 'Notas'] }),
      md('branches', 'Branches', 'Ramas', 'Where work starts from, how branches are named and where they are merged.', 'De dónde se parte, cómo se llaman las ramas y a dónde se integran.', {}),
      items('protected', 'Branches not edited', 'Ramas que no se editan', 'Branches of the projects where the agent does not edit code (a name or a glob: main, release/*); the edit hook refuses an edit on them.', 'Ramas de los proyectos en las que el agente no edita código (un nombre o un glob: main, release/*); el hook de edición rechaza la edición en ellas.', {}),
      items('never', 'Never', 'Nunca', 'What is never done here. An item `cmd: <regex>` is a shell command the hook refuses.', 'Lo que aquí nunca se hace. Una entrada `cmd: <regex>` es un comando de shell que el hook rechaza.', { required: true }),
      items('confirm', 'Ask first', 'Pedir confirmación', 'What is done only after the person says yes. An item `cmd: <regex>` is a shell command the hook stops to ask about.', 'Lo que solo se hace después de que la persona diga que sí. Una entrada `cmd: <regex>` es un comando de shell para el que el hook se detiene a preguntar.', {}),
    ],
    example: { title: 'Sprint tickets', status: 'active', summary: 'Tickets of the current sprint: a branch per ticket from develop, nothing published without the person.', fields: { purpose: 'Develop and test the tickets of the current sprint against the local environment.', branches: 'From `develop`, one branch per ticket: `feature/<ticket>`; merged by pull request.', protected: ['main', 'develop'], never: ['cmd: git push --force', 'Change the production configuration'], confirm: ['cmd: git push', 'Reset the local database'] } },
  },
  glossary: {
    type: 'glossary', prefix: 'gls', label: L('Glossary', 'Glosario'), question: L('What do the words mean here?', '¿Qué significan aquí las palabras?'),
    folder: 'glossary', statuses: LIFECYCLE, livesIn: ['application', 'module'], stage: 'plan', anchors: 'no',
    fields: [
      table('terms', 'Terms', 'Términos', 'One row per word: its meaning, the other words people use, the names it takes in the code and where it applies.', 'Una fila por palabra: su significado, las otras palabras que se usan, los nombres que toma en el código y dónde aplica.', [col('term', 'Term', 'Término', { required: true }), col('definition', 'Definition', 'Definición', { required: true }), col('synonyms', 'Synonyms', 'Sinónimos'), col('code', 'In the code', 'En el código'), col('context', 'Context', 'Contexto')], { required: true }),
      items('avoid', 'Words we do not use', 'Palabras que no usamos', 'Words that mean something else here or are banned, and what to say instead.', 'Palabras que aquí significan otra cosa o están vetadas, y qué decir en su lugar.', {}),
    ],
    example: { title: 'Shop glossary', status: 'active', summary: 'The words of the shop and what each one means, with the names they take in the code.', fields: { terms: [{ term: 'Credit note', definition: 'An invoice with negative amounts that cancels another one.', code: 'CreditNote' }] } },
  },
};

/**
 * Diagrams that usually help in each type, besides what its own sections suggest: a starting point, never a limit. Any
 * class of the catalogue (DIAGRAM_KINDS) is taken in any section of any piece, when it explains the case better.
 */
const SUGGESTED: Record<PieceType, string[]> = {
  application: ['c4-context', 'c4-container', 'value-stream', 'c4-landscape'],
  module: ['c4-component', 'c4-container', 'process', 'sequence', 'data-flow'],
  process: ['process', 'sequence', 'state', 'value-stream'],
  project: ['packages', 'c4-component'],
  service: ['c4-component', 'integration', 'sequence', 'data-flow', 'state'],
  datastore: ['data-model', 'data-flow'],
  external: ['integration', 'sequence', 'c4-context'],
  agreement: ['process'],
  plan: ['roadmap', 'process'],
  specification: ['sequence', 'state', 'c4-component'],
  decision: ['c4-container', 'sequence', 'deployment', 'network', 'integration'],
  contract: ['sequence', 'state', 'data-model', 'integration'],
  'data-model': ['data-model', 'state', 'data-flow'],
  convention: ['packages', 'c4-component', 'c4-code'],
  guide: ['process', 'sequence', 'state', 'deployment'],
  'test-plan': ['process', 'sequence', 'state'],
  flow: ['sequence', 'state', 'process'],
  scenario: ['sequence', 'state', 'data-model'],
  architecture: ['c4-context', 'c4-container', 'integration', 'deployment'],
  artifact: ['versioning', 'deployment'],
  versioning: ['versioning'],
  stack: ['c4-container', 'deployment'],
  infrastructure: ['deployment', 'network'],
  secrets: ['data-flow', 'network'],
  postmortem: ['sequence', 'process'],
  glossary: ['data-model', 'c4-context'],
};
for (const [t, s] of Object.entries(STANDARD)) {
  s.diagrams = [...new Set([...s.fields.flatMap((f) => f.kinds ?? []), ...SUGGESTED[t as PieceType]])];
  // every piece has room for the diagram that fits no section of its own
  s.fields.push(md('diagrams', 'Diagrams', 'Diagramas', 'Any diagram that explains it better than text and fits no section above: before and after, a sequence, a deployment… any class of the catalogue.', 'Cualquier diagrama que lo explique mejor que el texto y no encaje en otra sección: antes y después, una secuencia, un despliegue… cualquier clase del catálogo.', { diagram: 'optional' }));
}

/** The piece that holds each facet folder name: `decisions` → decision. */
for (const [t, s] of Object.entries(STANDARD)) {
  for (const f of s.fields) f.hintEs ??= HINT_ES[`${t}.${f.name}`];
  for (const m of s.meta ?? []) m.hintEs ??= HINT_ES[`${t}.meta.${m.name}`];
}

export const FACET_BY_FOLDER: Record<string, FacetType> = Object.fromEntries(FACETS.map((f) => [STANDARD[f].folder, f]));
export const CONTAINER_BY_FOLDER: Record<string, ContainerType> = Object.fromEntries(CONTAINERS.filter((c) => c !== 'application').map((c) => [STANDARD[c].folder, c]));
export const TYPE_BY_PREFIX: Record<string, PieceType> = Object.fromEntries(ALL_PIECE_TYPES.map((t) => [STANDARD[t].prefix, t]));

/** Which stages a container must cover, by class. The workspace profile can override it. */
export const DEFAULT_PROFILE: Record<string, Stage[]> = {
  application: ['plan', 'design', 'operate'],
  area: [],
  feature: ['design', 'build', 'test'],
  story: ['build', 'test'],
  process: ['design', 'test'],
  subprocess: ['test'],
  service: ['operate'],
};
