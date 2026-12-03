/** How a change reaches each environment, read from the repos' pipelines and set against the infrastructure piece. */
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { deliveryOf, jenkins, pipelinesOf, runsOnPush } from '../src/index.ts';

const put = (root: string, files: Record<string, string>) => { for (const [f, text] of Object.entries(files)) { mkdirSync(join(root, f, '..'), { recursive: true }); writeFileSync(join(root, f), text); } };

test('each tool\'s pipeline reads the same: what starts it, its jobs in order, what each does and where it deploys', () => {
  const api = mkdtempSync(join(tmpdir(), 'laru-ci-')), web = mkdtempSync(join(tmpdir(), 'laru-ci-')), old = mkdtempSync(join(tmpdir(), 'laru-ci-')), az = mkdtempSync(join(tmpdir(), 'laru-ci-')), bb = mkdtempSync(join(tmpdir(), 'laru-ci-'));
  put(api, {
    '.github/workflows/ci.yml': 'name: CI\non:\n  pull_request:\n  push:\n    branches: [main]\njobs:\n  test:\n    runs-on: ubuntu-latest\n    steps:\n      - uses: actions/checkout@v4\n      - run: ./mvnw -B verify\n      - run: npx eslint .\n  docs:\n    runs-on: ubuntu-latest\n    steps:\n      - run: npx laru check\n',
    '.github/workflows/deploy.yml': 'name: Deploy\non: { workflow_dispatch: {} }\njobs:\n  image:\n    runs-on: ubuntu-latest\n    steps:\n      - uses: docker/build-push-action@v6\n  prod:\n    needs: image\n    environment: { name: production, url: https://shop.example }\n    runs-on: ubuntu-latest\n    steps:\n      - run: terraform apply -auto-approve\n      - run: kubectl rollout restart deployment/api\n',
    '.github/workflows/broken.yml': 'jobs: [',
  });
  put(web, { '.gitlab-ci.yml': 'stages: [test, deploy]\nworkflow:\n  rules:\n    - if: $CI_PIPELINE_SOURCE == "merge_request_event"\n.base:\n  image: node:24\nunit:\n  stage: test\n  script: [npm ci, npm test]\nscan:\n  stage: test\n  script: trivy fs .\nstaging:\n  stage: deploy\n  needs: [unit, { job: scan }]\n  environment: staging\n  script: helm upgrade --install web ./chart\n' });
  put(old, { Jenkinsfile: "pipeline {\n  triggers { cron('H 2 * * *') }\n  stages {\n    stage('Build') { steps { sh 'mvn -B package' } }\n    stage('Deploy to qa') { steps { sh './deploy.sh qa' } }\n  }\n}\n" });
  put(az, { 'azure-pipelines.yml': 'trigger: [main]\nstages:\n  - stage: Release\n    jobs:\n      - deployment: Web\n        environment: prod\n        strategy:\n          runOnce:\n            deploy:\n              steps:\n                - script: az webapp deploy --name web\n' });
  put(bb, { 'bitbucket-pipelines.yml': 'pipelines:\n  default:\n    - step:\n        name: Test\n        script: [npm test]\n  branches:\n    main:\n      - step:\n          name: Ship\n          deployment: production\n          script: [npx serverless deploy]\n' });

  const ps = pipelinesOf({ checkouts: { api, web, old, az, bb } });
  const line = (p: (typeof ps)[number]) => `${p.repo}:${p.file} [${p.triggers.join(',')}] ${p.jobs.map((j) => `${j.name}${j.needs.length ? `<${j.needs.join('+')}` : ''}(${j.does.join(',')})${j.environment ? `→${j.environment}` : ''}`).join(' ')}`;
  assert.deepEqual(ps.map(line), [
    'api:.github/workflows/ci.yml [pull_request,push] test(test,lint) docs(laru)',
    'api:.github/workflows/deploy.yml [workflow_dispatch] image(build,image) prod<image(infra,deploy)→production',
    'web:.gitlab-ci.yml [merge_request_event] unit(test) scan(test,security) staging<unit+scan(deploy)→staging',
    "old:Jenkinsfile [cron] Build(build) Deploy to qa<Build(deploy)→qa",
    'az:azure-pipelines.yml [push] Web(deploy)→prod',
    'bb:bitbucket-pipelines.yml [default,branches] Test(test) Ship(deploy)→production',
  ], 'a file that does not parse is no pipeline; a hidden GitLab job (.base) is a template, not a job');
  assert.deepEqual(ps.map((p) => p.jobs.map((j) => j.pushes)), [[['main'], ['main']], [[], []], [[], [], []], [undefined, undefined], [['main']], [['*', '!main'], ['main']]],
    'the pushes that run each job: Jenkins does not say');

  const k = { pieces: [{ type: 'infrastructure', fields: { envs: [{ env: 'prod' }, { env: 'dr' }, { env: 'local', deploys: 'laru up local' }] } }] } as unknown as Parameters<typeof deliveryOf>[1];
  const d = deliveryOf({ checkouts: { api, web, old } }, k);
  assert.deepEqual([d.undocumented, d.undeployed], [['staging', 'qa'], ['dr']], 'production is prod; staging and qa are deployed and not documented; dr is documented and no pipeline deploys it; local says who deploys it');
});

test('a build that skips its tests runs none: -x test, -DskipTests and -Dmaven.test.skip say so', () => {
  const dir = mkdtempSync(join(tmpdir(), 'laru-ci-'));
  put(dir, { Jenkinsfile: "pipeline {\n  stages {\n    stage('Build Backend') { steps { sh './gradlew clean build -x test' } }\n    stage('Package') { steps { sh 'mvn -B verify -DskipTests' } }\n    stage('Skip') { steps { sh 'mvn package -Dmaven.test.skip=true' } }\n    stage('Test') { steps { sh './gradlew test' } }\n  }\n}\n" });
  const [p] = pipelinesOf({ checkouts: { dir } });
  assert.deepEqual(p.jobs.map((j) => [j.name, j.does]), [['Build Backend', ['build', 'no-tests']], ['Package', ['build', 'no-tests']], ['Skip', ['build', 'no-tests']], ['Test', ['test']]]);
  assert.deepEqual(jenkins("pipeline {\n  stages {\n    stage('Images') { steps { sh 'docker-compose build' } }\n    stage('Push') { steps { sh 'docker compose push' } }\n  }\n}\n").jobs.map((j) => j.does), [['build', 'image'], ['image']], 'compose builds and pushes images too');
});

test('which pushes run a deploy: not one filtered to tags, by hand, on another branch or only on some paths', () => {
  const gh = mkdtempSync(join(tmpdir(), 'laru-ci-')), gl = mkdtempSync(join(tmpdir(), 'laru-ci-')), az = mkdtempSync(join(tmpdir(), 'laru-ci-'));
  const flow = (on: string, job = '') => `on:\n${on}\njobs:\n  deploy:\n${job}    steps:\n      - run: ./deploy.sh\n`;
  put(gh, {
    '.github/workflows/a-tags.yml': flow("  push:\n    tags: ['v*']"),
    '.github/workflows/b-ignore.yml': flow('  push:\n    branches-ignore: [wip]'),
    '.github/workflows/c-if.yml': flow('  - push', "    if: startsWith(github.ref, 'refs/tags/')\n"),
    '.github/workflows/d-paths.yml': flow('  push:\n    paths: [web/**]'),
    '.github/workflows/e-release.yml': flow("  push:\n    branches: ['release/**']"),
    '.github/workflows/f-develop.yml': flow('  - push\n  - pull_request', "    if: github.ref == 'refs/heads/develop'\n"),
    '.github/workflows/g-not-tag.yml': flow('  - push', "    if: \"!startsWith(github.ref, 'refs/tags/')\"\n"),
  });
  const job = (name: string, extra: string) => `${name}:\n  script: ./deploy.sh\n${extra}`;
  put(gl, { '.gitlab-ci.yml': [
    job('manual', '  when: manual\n'), job('tags', '  only:\n    - tags\n'), job('main', '  only:\n    - main\n'), job('tagrule', '  rules:\n    - if: $CI_COMMIT_TAG\n'),
    job('trunk', '  rules:\n    - if: $CI_COMMIT_BRANCH == $CI_DEFAULT_BRANCH\n'), job('handmain', '  rules:\n    - if: $CI_COMMIT_BRANCH == "main"\n      when: manual\n    - when: on_success\n'),
    job('changes', '  rules:\n    - changes: [web/**]\n'), job('any', ''),
    job('mrpush', '  rules:\n    - if: $CI_PIPELINE_SOURCE == "merge_request_event"\n      when: never\n    - if: $DEPLOY == "yes"\n'),
    job('pushmain', '  rules:\n    - if: $CI_PIPELINE_SOURCE == "merge_request_event"\n    - if: $CI_COMMIT_BRANCH == "main" && $CI_PIPELINE_SOURCE == "push"\n'),
    job('vars', '  only:\n    variables:\n      - $DEPLOY\n'),
  ].join('') });
  put(az, { 'azure-pipelines.yml': 'trigger:\n  tags:\n    include: [v*]\nsteps:\n  - script: ./deploy.sh\n' });
  put(join(az, 'b'), { 'azure-pipelines.yml': 'trigger:\n  branches:\n    include: [refs/heads/main]\nsteps:\n  - script: ./deploy.sh\n' });

  const pushes = pipelinesOf({ checkouts: { gh, gl, az, az2: join(az, 'b') } }).flatMap((p) => p.jobs.map((j) => [p.tool === 'github' ? p.file.slice(18) : j.name, j.pushes, runsOnPush(j, 'main')]));
  assert.deepEqual(pushes, [
    ['a-tags.yml', [], false], ['b-ignore.yml', ['*', '!wip'], true], ['c-if.yml', [], false], ['d-paths.yml', undefined, false], ['e-release.yml', ['release/**'], false], ['f-develop.yml', ['develop'], false], ['g-not-tag.yml', ['*'], true],
    ['manual', [], false], ['tags', [], false], ['main', ['main'], true], ['tagrule', [], false], ['trunk', ['$CI_DEFAULT_BRANCH'], true], ['handmain', ['!main', '*'], false],
    ['changes', undefined, false], ['any', ['*'], true], ['mrpush', undefined, false], ['pushmain', ['main'], true], ['vars', undefined, false],
    ['build', [], false], ['build', ['main'], true],
  ]);
  assert.equal(runsOnPush({ pushes: ['release/**'] }, 'release/2026/11'), true, 'a glob');
  assert.equal(runsOnPush({ pushes: ['/^release-.*$/', '!release-old'] }, 'release-1'), true, 'a GitLab regex');
  assert.equal(runsOnPush({ pushes: ['/(/'] }, 'main'), false, 'one JavaScript does not read runs nothing');
});
