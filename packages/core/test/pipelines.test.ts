/** How a change reaches each environment, read from the repos' pipelines and set against the infrastructure piece. */
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { deliveryOf, pipelinesOf } from '../src/index.ts';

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

  const k = { pieces: [{ type: 'infrastructure', fields: { envs: [{ env: 'prod' }, { env: 'dr' }] } }] } as unknown as Parameters<typeof deliveryOf>[1];
  const d = deliveryOf({ checkouts: { api, web, old } }, k);
  assert.deepEqual([d.undocumented, d.undeployed], [['staging', 'qa'], ['dr']], 'production is prod; staging and qa are deployed and not documented; dr is documented and no pipeline deploys it');
});
