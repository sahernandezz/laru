/** The contracts tested against an env Laru runs: its services and their addresses as its status says (core's contracttests.ts). */
import { loadKnowledge, testContracts, WorkspaceError, type ContractProgress, type ContractRun, type Workspace } from '@laru/core';
import { appliedOn } from './scenarios.ts';
import { EnvError, status } from './up.ts';

export async function testContractsOn(ws: Workspace, env: string, o: { contract?: string; each?: ContractProgress } = {}): Promise<ContractRun> {
  const k = loadKnowledge(ws);
  // what was asked before what runs: a contract that is not there is said whatever the env
  if (o.contract && k.byId.get(o.contract)?.type !== 'contract') throw new WorkspaceError('no such contract', 'contract');
  const s = await status(ws, env);
  if (s.state === 'absent' || s.state === 'stopped' || s.state === 'unknown') throw new EnvError(`${env} is ${s.state}; bring it up first: laru up ${env}`);
  return testContracts(ws, k, env, s, { contract: o.contract, applied: appliedOn(ws, env)?.slug, each: o.each });
}
