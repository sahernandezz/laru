/**
 * What the repos' Terraform costs a month, as infracost prices it. Only when the person asks (`laru infra cost`, the
 * button of the infrastructure piece), with their own infracost and its API key: infracost sends its pricing API the
 * specs of each resource (its type, size and region), never the code. Laru keeps the last result in its state, and
 * the piece shows it per resource.
 */
import { spawn } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { terraformOf } from './terraform.ts';
import { stateDir, WorkspaceError, type Workspace } from './workspace.ts';

export interface CostResource { name: string; type: string; /** null: priced by usage, which the Terraform does not say */ monthly: number | null; repo: string; dir: string }
export interface InfraCost { at: string; currency: string; total: number; resources: CostResource[]; /** repos infracost could not price, and why */ failed: Array<{ repo: string; error: string }> }

const costFile = (ws: Pick<Workspace, 'root'>) => join(stateDir(ws), 'infra-cost.json');
/** The last price of this workspace's infrastructure, or null when it was never asked. */
export function lastCost(ws: Pick<Workspace, 'root'>): InfraCost | null {
  try { return JSON.parse(readFileSync(costFile(ws), 'utf8')) as InfraCost; } catch { return null; }
}

/** `infracost breakdown --format json` of one checkout: each resource with its monthly cost, its folder from the checkout's root. */
export function parseInfracost(json: string, repo: string, root: string): { currency: string; total: number; resources: CostResource[] } {
  const r = JSON.parse(json) as { currency?: string; totalMonthlyCost?: string | null; projects?: Array<{ metadata?: { path?: string }; breakdown?: { resources?: Array<{ name: string; resourceType?: string; monthlyCost?: string | null }> } }> };
  const num = (v: string | null | undefined) => (v === null || v === undefined || v === '' || Number.isNaN(Number(v)) ? null : Number(v));
  const resources = (r.projects ?? []).flatMap((p) => (p.breakdown?.resources ?? []).map((x) => ({
    name: x.name, type: x.resourceType ?? x.name.split('.')[0], monthly: num(x.monthlyCost), repo,
    dir: relative(root, p.metadata?.path ?? root).split('\\').join('/') || '.',
  })));
  return { currency: r.currency ?? 'USD', total: num(r.totalMonthlyCost) ?? resources.reduce((a, x) => a + (x.monthly ?? 0), 0), resources };
}

const run = (bin: string, args: string[], env: NodeJS.ProcessEnv) => new Promise<{ code: number; out: string; err: string }>((ok, fail) => {
  const p = spawn(bin, args, { env, stdio: ['ignore', 'pipe', 'pipe'] });
  // spawn's own `timeout` keeps its timer when the tool is not there (no 'close'): this one ends with the process
  const timer = setTimeout(() => p.kill(), 10 * 60_000);
  let out = '', err = '';
  p.stdout.on('data', (c: Buffer) => { out += String(c); });
  p.stderr.on('data', (c: Buffer) => { err += String(c); });
  p.on('error', (e) => { clearTimeout(timer); fail(e); });
  p.on('close', (code) => { clearTimeout(timer); ok({ code: code ?? 1, out, err }); });
});

/**
 * infracost over every checkout that has Terraform (it finds the projects inside it), with nothing sent to its cloud
 * dashboard. `bin`: the infracost to run (tests).
 */
export async function infraCost(ws: Workspace, o: { bin?: string; now?: number } = {}): Promise<InfraCost> {
  const repos = [...new Set((terraformOf(ws).files ?? []).map((f) => f.split(':')[0]))];
  if (!repos.length) throw new WorkspaceError('no repo has Terraform: there is nothing to price');
  const env = { ...process.env, INFRACOST_SKIP_UPDATE_CHECK: 'true', INFRACOST_NO_COLOR: 'true', INFRACOST_ENABLE_CLOUD: 'false', INFRACOST_ENABLE_DASHBOARD: 'false' };
  const out: InfraCost = { at: new Date(o.now ?? Date.now()).toISOString(), currency: 'USD', total: 0, resources: [], failed: [] };
  for (const repo of repos) {
    const root = ws.checkouts[repo];
    let r: Awaited<ReturnType<typeof run>>;
    try { r = await run(o.bin ?? 'infracost', ['breakdown', '--path', root, '--format', 'json', '--no-color'], env); }
    // how to have it, and what it sends, said wherever it is missing
    catch (e) { if ((e as NodeJS.ErrnoException).code === 'ENOENT') throw new WorkspaceError('infracost is not installed: install it (https://www.infracost.io/docs/) and run `infracost auth login`, which gives it its free API key; it sends infracost\'s pricing API the type, size and region of each resource, not your code'); throw e; }
    if (r.code !== 0 && /api[ _-]?key|auth login/i.test(r.err + r.out)) throw new WorkspaceError('infracost has no API key yet: run `infracost auth login`, which gives it a free one; it sends infracost\'s pricing API the type, size and region of each resource, not your code');
    try {
      const p = parseInfracost(r.out, repo, root);
      out.currency = p.currency; out.total += p.total; out.resources.push(...p.resources);
    } catch { out.failed.push({ repo, error: (r.err || r.out).trim().split('\n').slice(-3).join(' ') || `infracost ended with ${r.code}` }); }
  }
  mkdirSync(stateDir(ws), { recursive: true });
  writeFileSync(costFile(ws), JSON.stringify(out));
  return out;
}
