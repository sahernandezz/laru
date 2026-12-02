/** What the checkouts' Kubernetes manifests and Helm charts declare, and the compose an env runs of them. */
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { infraDiagram, k8sCompose, k8sOf, parseK8s, renderHelm } from '../src/index.ts';

const put = (root: string, files: Record<string, string>) => { for (const [f, text] of Object.entries(files)) { mkdirSync(join(root, f, '..'), { recursive: true }); writeFileSync(join(root, f), text); } };

const SHOP = `apiVersion: apps/v1
kind: Deployment
metadata: { name: refunds, namespace: shop }
spec:
  replicas: 2
  selector: { matchLabels: { app: refunds } }
  template:
    metadata: { labels: { app: refunds, tier: api } }
    spec:
      containers:
        - name: api
          image: registry.example.com/shop/refunds:1.4.0
          ports: [{ containerPort: 8080, name: http }]
          env:
            - { name: ORDERS_URL, value: "http://orders.shop.svc.cluster.local:80/v1" }
            - { name: PRICE, value: "$5" }
            - name: DB_PASSWORD
              valueFrom: { secretKeyRef: { name: db, key: password } }
            - name: LOG_LEVEL
              valueFrom: { configMapKeyRef: { name: refunds-config, key: level } }
          envFrom: [{ configMapRef: { name: refunds-config } }, { secretRef: { name: tokens } }]
        - name: worker
          image: registry.example.com/shop/refunds-worker:1.4.0
---
apiVersion: v1
kind: Service
metadata: { name: refunds-api, namespace: shop }
spec: { selector: { app: refunds }, ports: [{ port: 80, targetPort: 8080 }] }
---
apiVersion: v1
kind: ConfigMap
metadata: { name: refunds-config, namespace: shop }
data: { level: debug, QUEUE: refunds }
---
apiVersion: networking.k8s.io/v1
kind: Ingress
metadata: { name: edge, namespace: shop }
spec:
  rules:
    - host: shop.example.com
      http: { paths: [{ path: /, pathType: Prefix, backend: { service: { name: refunds-api, port: { number: 80 } } } }] }
---
# not one Laru reads
apiVersion: batch/v1
kind: CronJob
metadata: { name: nightly }
`;
const ORDERS = `apiVersion: apps/v1
kind: StatefulSet
metadata: { name: orders, namespace: shop }
spec:
  template:
    metadata: { labels: { app: orders } }
    spec: { containers: [{ name: orders, image: "postgres:16", ports: [{ containerPort: 5432 }] }] }
---
apiVersion: v1
kind: Service
metadata: { name: orders, namespace: shop }
spec: { selector: { app: orders }, ports: [{ port: 80, targetPort: 5432 }] }
`;

test('the manifests: workloads with their containers, the Services in front, the ConfigMaps and the Ingress', () => {
  const objs = parseK8s(SHOP, 'shop', 'k8s/shop.yaml');
  assert.deepEqual(objs.map((o) => `${o.kind} ${o.namespace}/${o.name}`), ['Deployment shop/refunds', 'Service shop/refunds-api', 'ConfigMap shop/refunds-config', 'Ingress shop/edge'], 'a kind Laru does not read is left out');
  const [d, s, , i] = objs;
  assert.equal(d.replicas, 2);
  assert.deepEqual(d.labels, { app: 'refunds', tier: 'api' });
  assert.deepEqual([d.containers![0].ports, d.containers![0].http, d.containers![0].secrets, d.containers![0].fromConfig, d.containers![0].secretSets], [[8080], true, ['DB_PASSWORD'], { LOG_LEVEL: ['refunds-config', 'level'] }, ['tokens']]);
  assert.deepEqual(s.ports, [{ port: 80, target: 8080 }]);
  assert.deepEqual([i.hosts, i.backends], [['shop.example.com'], ['refunds-api']]);
  assert.deepEqual(parseK8s('kind: [unclosed\n', 'x', 'y'), [], 'a document that does not parse says nothing');
});

test('a compose of the workloads: named as their Service, the environment resolved, a secret left to the vault', () => {
  const { services, warnings } = k8sCompose([...parseK8s(SHOP), ...parseK8s(ORDERS)]);
  assert.deepEqual(Object.keys(services).sort(), ['orders', 'refunds-api', 'refunds-api-worker']);
  const api = services['refunds-api'] as { image: string; environment: Record<string, string>; ports: unknown[]; labels: Record<string, string> };
  assert.equal(api.image, 'registry.example.com/shop/refunds:1.4.0');
  assert.deepEqual(api.environment, { level: 'debug', QUEUE: 'refunds', ORDERS_URL: 'http://orders:5432/v1', PRICE: '$$5', DB_PASSWORD: '${DB_PASSWORD}', LOG_LEVEL: 'debug' }, 'the long name and the Service port become the compose name and the container port; a $ stays a $');
  assert.deepEqual(api.ports, [{ target: 8080, protocol: 'tcp' }]);
  assert.deepEqual(api.labels, { 'laru.http': 'true' }, 'what answers HTTP is said, so the tap reads it as HTTP');
  assert.ok(warnings.some((w) => /Secret tokens/.test(w)), 'keys Laru cannot see are said');
  assert.ok(warnings.some((w) => /refunds-api: its Service listens on 80 and its container on 8080/.test(w)));
});

test('a Helm chart is filled from its values and its helpers, best effort', () => {
  const helpers = `{{/* the usual names */}}
{{- define "shop.fullname" -}}
{{- .Release.Name | trunc 63 | trimSuffix "-" }}
{{- end }}
{{- define "shop.selectorLabels" -}}
app.kubernetes.io/name: {{ .Chart.Name }}
{{- end }}
`;
  const tpl = `apiVersion: apps/v1
kind: Deployment
metadata:
  name: {{ include "shop.fullname" . }}
spec:
  {{- if not .Values.autoscaling.enabled }}
  replicas: {{ .Values.replicaCount }}
  {{- end }}
  template:
    metadata:
      labels:
        {{- include "shop.selectorLabels" . | nindent 8 }}
    spec:
      containers:
        - name: {{ .Chart.Name }}
          image: "{{ .Values.image.repository }}:{{ .Values.image.tag | default .Chart.AppVersion }}"
          {{- with .Values.ports }}
          ports:
            {{- toYaml . | nindent 12 }}
          {{- end }}
          env:
            {{- range $k, $v := .Values.env }}
            - name: {{ $k }}
              value: {{ $v | quote }}
            {{- end }}
            {{- if .Values.debug }}
            - { name: DEBUG, value: "1" }
            {{- else if .Values.verbose }}
            - { name: VERBOSE, value: "1" }
            {{- else }}
            - { name: QUIET, value: "1" }
            {{- end }}
`;
  const values = { replicaCount: 3, autoscaling: { enabled: false }, image: { repository: 'shop/web', tag: '' }, ports: [{ containerPort: 3000 }], env: { B: 'two', A: 'one' }, verbose: true };
  const text = renderHelm(tpl, values, { name: 'shop', appVersion: '2.1.0' }, helpers);
  const [d] = parseK8s(text, 'web', 'chart/templates/deployment.yaml', 'shop');
  assert.ok(d, text);
  assert.deepEqual([d.name, d.replicas, d.labels, d.containers![0].image, d.containers![0].ports], ['shop', 3, { 'app.kubernetes.io/name': 'shop' }, 'shop/web:2.1.0', [3000]]);
  assert.deepEqual(d.containers![0].env, { A: 'one', B: 'two', VERBOSE: '1' }, 'a range over a map in key order; an else if takes its turn');

  const repo = mkdtempSync(join(tmpdir(), 'laru-k8s-'));
  put(repo, {
    'deploy/chart/Chart.yaml': 'apiVersion: v2\nname: shop\nversion: 0.1.0\nappVersion: "2.1.0"\n',
    'deploy/chart/values.yaml': 'replicaCount: 1\nautoscaling: { enabled: true }\nimage: { repository: shop/web }\n',
    'deploy/chart/templates/_helpers.tpl': helpers,
    'deploy/chart/templates/deployment.yaml': tpl,
    'deploy/chart/templates/NOTES.txt': 'Thanks {{ .Release.Name }}',
    'deploy/k8s/orders.yaml': ORDERS,
    'docker-compose.yml': 'services:\n  web:\n    image: x\n',
    'node_modules/x/k8s.yaml': SHOP,
  });
  const all = k8sOf({ checkouts: { web: repo } });
  assert.deepEqual(all.map((o) => `${o.kind} ${o.name} ${o.file}${o.chart ? ` (${o.chart})` : ''}`).sort(), ['Deployment shop deploy/chart/templates/deployment.yaml (shop)', 'Service orders deploy/k8s/orders.yaml', 'StatefulSet orders deploy/k8s/orders.yaml'], 'a chart rendered, the manifests read, the rest of the YAML and node_modules not');
  assert.equal(all.find((o) => o.chart)!.replicas, undefined, 'with autoscaling on, the chart writes no replicas');
});

test('a command keeps its own $ from compose, and has its $(NAME) filled from the container\'s environment as Kubernetes does', () => {
  const { services, warnings } = k8sCompose(parseK8s(`apiVersion: apps/v1
kind: Deployment
metadata: { name: api }
spec:
  template:
    metadata: { labels: { app: api } }
    spec:
      containers:
        - name: api
          image: shop/api:1
          command: [sh, -c, "exec java $JAVA_OPTS -jar /app.jar --port=\${PORT}"]
          args: ["--level=$(LEVEL)", "--literal=$$(LEVEL)", "--token=$(TOKEN)"]
          env: [{ name: LEVEL, value: debug }, { name: TOKEN, valueFrom: { secretKeyRef: { name: t, key: t } } }]
`));
  assert.deepEqual(services.api.entrypoint, ['sh', '-c', 'exec java $$JAVA_OPTS -jar /app.jar --port=$${PORT}'], 'compose interpolates nothing of it: the shell of the container does');
  assert.deepEqual(services.api.command, ['--level=debug', '--literal=$$(LEVEL)', '--token=$$(TOKEN)']);
  assert.ok(warnings.some((w) => /api: its command reads \$\(TOKEN\)/.test(w)), 'what the env cannot fill is said');
});

test('a named targetPort is its container\'s port, and an address with no port goes to the Service\'s 80', () => {
  const { services, warnings } = k8sCompose(parseK8s(`apiVersion: apps/v1
kind: Deployment
metadata: { name: orders }
spec:
  template:
    metadata: { labels: { app: orders } }
    spec: { containers: [{ name: orders, image: shop/orders:1, ports: [{ name: http, containerPort: 8080 }] }] }
---
apiVersion: v1
kind: Service
metadata: { name: orders }
spec: { selector: { app: orders }, ports: [{ port: 80, targetPort: http }, { port: 9000, targetPort: metrics }] }
---
apiVersion: apps/v1
kind: Deployment
metadata: { name: web }
spec:
  template:
    metadata: { labels: { app: web } }
    spec: { containers: [{ name: web, image: shop/web:1, env: [{ name: A, value: "http://orders/api" }, { name: B, value: "http://orders:80/api" }, { name: C, value: "http://orders-v2/api" }] }] }
`));
  assert.deepEqual(services.web.environment, { A: 'http://orders:8080/api', B: 'http://orders:8080/api', C: 'http://orders-v2/api' });
  assert.deepEqual(warnings, ['orders: its Service listens on 80 and its container on 8080; in the env it is reached on 8080', 'orders: its Service sends its port 9000 to one named metrics, which no container of it declares']);
});

test('the checkout\'s manifests: one Laru cannot read loses only itself, a patch is no object, the same object counts once', () => {
  const repo = mkdtempSync(join(tmpdir(), 'laru-k8s-'));
  const deploy = (name: string, image: string, extra = '') => `apiVersion: apps/v1\nkind: Deployment\nmetadata: { name: ${name} }\nspec:\n  template:\n    metadata: { labels: { app: ${name} } }\n    spec: { containers: [{ name: ${name}, image: "${image}"${extra} }] }\n`;
  put(repo, {
    'k8s/a.yaml': deploy('a', 'shop/a:1', ', env: { A: b }, ports: { http: 80 }'),
    'k8s/b.yaml': deploy('b', 'shop/b:1'),
    'kz/base/api.yaml': deploy('api', 'shop/api:1.0'),
    'kz/overlays/prod/kustomization.yaml': 'resources: [../../base]\npatches:\n  - path: replicas.yaml\n',
    'kz/overlays/prod/replicas.yaml': deploy('worker', 'shop/worker:patched'),
    'kz/overlays/stage/api.yaml': deploy('api', 'shop/api:1.0-stage'),
  });
  symlinkSync(join(repo, 'nowhere'), join(repo, 'k8s', 'broken.yaml'));
  const objs = k8sOf({ checkouts: { shop: repo } });
  assert.deepEqual(objs.map((o) => `${o.name} ${o.containers![0].image}`), ['a shop/a:1', 'b shop/b:1', 'api shop/api:1.0'], 'an env written as a map and a broken link lose nothing else; the overlay\'s patch and its second api are left out');
  assert.deepEqual(objs[0].containers![0].env, {});
  const ws = { title: 'Shop', docsLanguage: 'en', checkouts: {} } as unknown as Parameters<typeof infraDiagram>[0];
  const ids = infraDiagram(ws, null, undefined, { iac: { res: [], regions: {}, files: [] }, k8s: [...objs, ...objs.map((o) => ({ ...o, repo: 'other' }))], compose: [], inventories: [] }).model!.nodes.map((n) => n.id);
  assert.equal(new Set(ids).size, ids.length, 'two repos declaring one workload are two boxes, each with its own id');
});

test('Helm: tpl fills its string, and an umbrella chart renders its subcharts with their part of its values', () => {
  const text = renderHelm('image: {{ tpl .Values.image . }}\nenv:\n  {{- tpl (toYaml .Values.extraEnv) . | nindent 2 }}\n', { image: '{{ .Values.registry }}/api:1', registry: 'shop', extraEnv: [{ name: 'A', value: '{{ .Values.registry }}' }] }, { name: 'api' });
  assert.equal(text, 'image: shop/api:1\nenv:\n  - name: A\n    value: "shop"\n', 'not the JSON of the whole context');

  const repo = mkdtempSync(join(tmpdir(), 'laru-k8s-'));
  const tpl = 'apiVersion: apps/v1\nkind: Deployment\nmetadata: { name: {{ .Release.Name }}-{{ .Chart.Name }} }\nspec:\n  template:\n    metadata: { labels: { app: {{ .Chart.Name }} } }\n    spec: { containers: [{ name: app, image: "{{ .Values.image }}:{{ .Values.global.tag }}" }] }\n';
  put(repo, {
    'chart/Chart.yaml': 'apiVersion: v2\nname: shop\nversion: 1.0.0\ndependencies:\n  - { name: orders, version: 0.1.0 }\n  - { name: refunds, version: 0.1.0, condition: refunds.enabled }\n',
    'chart/values.yaml': 'global: { tag: "2" }\norders: { image: shop/orders }\nrefunds: { enabled: false }\n',
    'chart/charts/orders/Chart.yaml': 'apiVersion: v2\nname: orders\nversion: 0.1.0\n',
    'chart/charts/orders/values.yaml': 'image: nobody/orders\nglobal: { tag: "1" }\n',
    'chart/charts/orders/templates/deployment.yaml': tpl,
    'chart/charts/refunds/Chart.yaml': 'apiVersion: v2\nname: refunds\nversion: 0.1.0\n',
    'chart/charts/refunds/templates/deployment.yaml': tpl,
  });
  const objs = k8sOf({ checkouts: { shop: repo } });
  assert.deepEqual(objs.map((o) => `${o.name} ${o.containers![0].image} (${o.chart})`), ['shop-orders shop/orders:2 (orders)'], 'the parent\'s values over the subchart\'s, its globals too; a subchart its condition turns off is not rendered');
});
