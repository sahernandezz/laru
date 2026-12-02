/** What a detector saw in one file. Pure data: the core turns findings into facts. */
export type Tech = 'quarkus' | 'spring' | 'node' | 'web' | 'mobile' | 'docker' | 'python' | 'go' | 'dotnet' | 'ruby' | 'php' | 'rust';

/** What an endpoint takes, as its handler (or its OpenAPI file) declares it: where it goes, its name and its type. */
export interface Param { in: 'path' | 'query' | 'header' | 'cookie' | 'form' | 'body'; name: string; type?: string; required?: boolean }

/** The package ecosystem a library comes from: Maven (and Gradle), npm, PyPI, Go modules, NuGet, RubyGems, Packagist, crates.io. */
export type Ecosystem = 'maven' | 'npm' | 'pypi' | 'go' | 'nuget' | 'rubygems' | 'packagist' | 'cargo';

/**
 * What an endpoint's code asks of its caller: nobody (`none`, declared public: @PermitAll, [AllowAnonymous]), a signed-in
 * caller (`required`), or one with a role, a permission or a scope (`roles`; none named: nobody may, as @DenyAll). `via`: what says so.
 */
export interface Auth { need: 'none' | 'required' | 'roles'; roles?: string[]; via: string }
/** The tool a migration is written for, which says how it is named and in what order it plays. */
export type MigrationTool = 'flyway' | 'liquibase' | 'alembic' | 'django' | 'rails' | 'ef-core' | 'prisma' | 'golang-migrate' | 'goose' | 'dbmate' | 'laravel' | 'doctrine' | 'diesel' | 'sqlx' | 'knex' | 'sequelize' | 'typeorm';

export type Finding =
  /** `stack`: what a front is made with (react, angular, expo, flutter, android…); `platform`: where a mobile front runs */
  | { kind: 'service-root'; tech: Tech; name?: string; line?: number; stack?: string; platform?: 'ios' | 'android' | 'cross'; /** a Dockerfile's: the image it builds from */ base?: string }
  | { kind: 'parent-module' }
  /** `returns`: the body type its handler returns; `statuses`: the ones its handler answers by itself (exceptions thrown deeper are the runs' to see); `auth`: what its code asks of a caller, absent when it says nothing; `router`: what a `mount` names to serve it under a prefix (its router's variable, `default` for a JavaScript file's default export, the Go or Rust function that routes it, `*` for a whole routes file); `base`: the part of `path` its own router gives (a Blueprint's url_prefix), which a mount that `replaces` it takes off */
  | { kind: 'endpoint'; method: string; path: string; line: number; symbol?: string; source?: 'code' | 'openapi'; params?: Param[]; returns?: string; statuses?: number[]; summary?: string; auth?: Auth; router?: string; base?: string }
  /** The auth a handler declares in a file other than its route's (a Django view, a Rails controller): `symbol` as the route names it (`RefundView`, `refunds#create`), `refunds#*` for every action of a controller, `*` for every route of the service. With `path`, a central rule by path (Spring Security's chain): an Ant pattern (`/api/**`), for `method` alone when it says one; the service's first that matches a route rules it */
  | { kind: 'guard'; symbol: string; auth: Auth; line: number; path?: string; method?: string }
  /**
   * A router mounted under a prefix (FastAPI's include_router, Flask's register_blueprint, Express's use, Django's include, Axum's
   * nest, Chi's Mount, a Gin group passed to a function, Actix's configure, Rocket's mount, a Laravel or Rails routes file): `router`
   * as its endpoints name it, in `module` (the file its import names, `app/routers/refunds`; a Go package's import path or folder;
   * none when it is this file), `on` what it is mounted on here; `replaces`: its prefix replaces the router's own (Flask's url_prefix);
   * `base`: the part of `prefix` that `on`'s own prefix gives (a parent Blueprint's url_prefix), which a mount of `on` that replaces it takes off
   */
  | { kind: 'mount'; prefix: string; router: string; module?: string; on: string; line: number; replaces?: boolean; base?: string }
  | { kind: 'env-var'; name: string; line: number; via: 'placeholder' | 'getenv' | 'process.env' | 'config-mapping' | 'env-file' | 'dockerfile' | 'compose'; configKey?: string; hasDefault?: boolean }
  | { kind: 'config'; key: string; value: string; line: number; profile?: string }
  | { kind: 'outbound'; line: number; method?: string; path?: string; configKey?: string; envVar?: string; url?: string; relative?: boolean; symbol?: string }
  | { kind: 'table'; name: string; schema?: string; op: 'maps' | 'defines'; line: number; symbol?: string }
  /** `payload`: the type of the message its code sends or takes (`FileEvent`); `key`: the type of its key; `group`: a consumer's group */
  | { kind: 'topic'; name: string; op: 'publishes' | 'consumes' | 'defines'; line: number; symbol?: string; partitions?: number; payload?: string; key?: string; group?: string }
  | { kind: 'channel'; name: string; dir: 'in' | 'out'; line: number; symbol?: string; payload?: string }
  /** A data class as its code declares it, by its type's name: a record's components or a class's fields, what a message or a body carries */
  | { kind: 'shape'; name: string; fields: Array<{ name: string; type: string }>; line: number }
  /** `property`: the build property its version came from (`jjwt.version`); `managedBy`: with no version of its own, the parent or BOM that fixes it (`spring-boot-starter-parent 3.4.1`) */
  | { kind: 'dependency'; ecosystem: Ecosystem; name: string; version?: string; scope?: string; property?: string; managedBy?: string }
  | { kind: 'port'; port: number; line: number }
  /** `title`: what a case says it checks in its own words (@DisplayName, the string of an `it`); the file's own, of its class or its first `describe` */
  | { kind: 'tests'; count: number; level: 'unit' | 'integration' | 'e2e'; cases?: Array<{ name: string; line: number; title?: string }>; title?: string }
  | { kind: 'compose-service'; name: string; image?: string; build?: string; ports: Array<{ host?: number; container: number; /** the host address it is published on (`127.0.0.1`), when the compose says one */ ip?: string }>; env: string[]; values?: Record<string, string>; dependsOn: string[]; line: number }
  | { kind: 'proxy'; prefix: string; target: string; line: number }
  | { kind: 'constant'; name: string; value: string; line: number }
  /** A feature flag the code reads: by its key in a flag SDK (LaunchDarkly, Unleash, OpenFeature, ConfigCat, Flagsmith, GrowthBook), a Spring property under `feature.`, or a `FEATURE_*`/`FF_*` variable */
  | { kind: 'flag'; name: string; line: number }
  /**
   * A database migration: its tool, its version (none for a repeatable one, played after the versioned) and its name;
   * `after`: the revision it follows, for a tool that chains them (Alembic); the tables it creates or alters, where read
   */
  | { kind: 'migration'; tool: MigrationTool; version: string; name: string; line: number; after?: string; creates?: string[]; alters?: string[] };

export type FindingOf<K extends Finding['kind']> = Extract<Finding, { kind: K }>;
