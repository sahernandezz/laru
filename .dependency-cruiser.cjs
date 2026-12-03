// Architecture of Laru (CONSTRAINTS.md, «Arquitectura»): `pnpm arch`. What already broke a rule on 2026-11-27 (5 cycles,
// tests that enter another package by a relative path) is in .dependency-cruiser-known-violations.json and only goes
// down: a new violation fails; after fixing one, `pnpm arch -T baseline -f .dependency-cruiser-known-violations.json`
// writes the smaller file (the floor guard refuses a bigger one).
const pkg = '^(packages|apps)/([^/]+)/';

/** @type {import('dependency-cruiser').IConfiguration} */
module.exports = {
  forbidden: [
    {
      name: 'no-cycle',
      severity: 'error',
      comment: 'no cycles between files',
      from: {},
      to: { circular: true, viaOnly: { dependencyTypesNot: ['type-only'] } },
    },
    {
      name: 'leaf-packages',
      severity: 'error',
      comment: 'detect, diagrams and trace import no other package of Laru',
      from: { path: '^packages/(detect|diagrams|trace)/' },
      to: { path: '^(packages|apps)/', pathNot: '^packages/$1/' },
    },
    {
      name: 'core-below-runtime',
      severity: 'error',
      comment: 'core imports neither runtime, trace nor apps',
      from: { path: '^packages/core/' },
      to: { path: '^(packages/(runtime|trace)|apps)/' },
    },
    {
      name: 'packages-below-apps',
      severity: 'error',
      comment: 'packages/ never imports apps/',
      from: { path: '^packages/' },
      to: { path: '^apps/' },
    },
    {
      name: 'web-types-only',
      severity: 'error',
      comment: 'the web takes only types from core and runtime',
      from: { path: '^apps/web/src/' },
      to: { path: '^packages/(core|runtime)/', dependencyTypesNot: ['type-only'] },
    },
    {
      name: 'web-no-node',
      severity: 'error',
      comment: 'the web runs in a browser: no Node modules',
      from: { path: '^apps/web/src/' },
      to: { dependencyTypes: ['core'] },
    },
    {
      name: 'package-by-exports',
      severity: 'error',
      comment:
        'another package is entered by its exports (@laru/…), never by a relative path into it; E1: the tap runs with packages/ mounted and nothing installed',
      from: { path: pkg, pathNot: '^packages/runtime/tap/' },
      to: { path: '^(packages|apps)/', pathNot: '^$1/$2/', dependencyTypes: ['local'] },
    },
  ],
  options: {
    doNotFollow: { path: 'node_modules' },
    exclude: { path: '(^|/)(node_modules|dist|out|fixtures)/' },
    tsPreCompilationDeps: true,
    enhancedResolveOptions: {
      exportsFields: ['exports'],
      conditionNames: ['import', 'default'],
      extensions: ['.ts', '.tsx', '.js'],
    },
  },
};
