/** Laru core: the workspace, its repositories, the extracted map and the questions it answers. */
import { buildSystemMap } from './build.ts';
import { terraformOf, withTerraform } from './terraform.ts';
import { k8sOf } from './k8s.ts';
import { extractRepo, type ExtractStats } from './extract.ts';
import { saveMap } from './graph.ts';
import type { SystemMap } from './model.ts';
import { keepTree, shareFolder } from './folder.ts';
import { saveLock, type Workspace } from './workspace.ts';

export * from './model.ts';
export * from './workspace.ts';
export { addRepo, linkRepo, repoStatus, syncRepos, type RepoStatus } from './repos.ts';
export { loadExtraction, MAX_BYTES as EXTRACT_MAX_BYTES, type ExtractStats } from './extract.ts';
export { Graph, loadGraph, loadObserved, mapFile, OBSERVED_DAYS, observedFile } from './graph.ts';
export { ask, context, docsTree, estimateTokens, path, render, resolveTarget, tree } from './query.ts';
export { IMAGE_KINDS, targetsIn, type Target } from './build.ts';
export { infraDiagram, infraSources, readInfra, type InfraDiagram, type InfraMode, type InfraRead, type InfraSource } from './infradiagram.ts';
export { iacOf, readIacSources, type Iac, type IacTool, type Res } from './iacread.ts';
export { agentGuide, agentReference, fitText, HOOK_BUDGET, initWorkspace, MCP_BUDGET, outsideNote, refPath, writeAgentFiles } from './init.ts';
export { LIMIT_MAX, LIMIT_MIN, parseLimit, parseScreen, type ScreenSize } from './limit.ts';
export { git } from './git.ts';
export { evidenceDir, importEvidence, shareEvidence, withEvidence, type EvidenceMask } from './evidence.ts';
export { withLock } from './lock.ts';
export { agentRoot, appOf, byCwd, idOf, lastOpened, loadRegistry, realRoot, register, resolveId, resolveRoot, touch, unregister, within, type Registered } from './registry.ts';
export { BIG as FOLDER_BIG, DEFAULT_IGNORE, gitOf, keepTree, refOf, scanFolder, shadowDir, shareFolder, shadowEnv, treeNow, type FolderScan } from './folder.ts';

/** Reads every repo at its reference branch and rebuilds the map. Unchanged files are not read again. */
export async function refreshMap(ws: Workspace): Promise<{ map: SystemMap; stats: ExtractStats[]; ms: number }> {
  const t0 = performance.now();
  const results = await Promise.all(ws.repos.map((r) => extractRepo(ws, r)));
  // what the Terraform deploys joins the map: a store says which managed one it is (`cloud: AWS RDS`), what no code uses
  // yet is a node of its own, and a service says where it runs (its Kubernetes manifests too)
  const map = withTerraform(buildSystemMap(ws, results.map((r) => r.extraction)), terraformOf(ws), k8sOf(ws));
  saveMap(ws, map);
  // A folder's tree stays in its shadow while the map points at it, and its copy in projects/ is what the team reads.
  for (const r of ws.repos.filter((x) => x.source === 'folder')) {
    const ex = results.find((x) => x.extraction.repo === r.name);
    if (ex) { await keepTree(ws, r.name, 'map', ex.extraction.commit); await shareFolder(ws, r.name, ex.extraction.commit); }
  }
  return { map, stats: results.map((r) => r.stats), ms: Math.round(performance.now() - t0) };
}

/** Records the commits (a folder's tree hash) the map was read at as the verified ones. */
export async function verify(ws: Workspace, map: SystemMap): Promise<Record<string, string>> {
  ws.lock = Object.fromEntries(map.repos.map((r) => [r.name, r.commit]));
  saveLock(ws);
  for (const r of ws.repos.filter((x) => x.source === 'folder')) if (ws.lock[r.name]) await keepTree(ws, r.name, 'lock', ws.lock[r.name]);
  return ws.lock;
}

export { STANDARD, PIECE_TYPES, CONTAINERS, FACETS, STAGES, STAGE_LABEL, isContainer, type PieceType, type ContainerType, type FacetType, type Stage, type Lang } from './knowledge/standard.ts';
export { parsePiece, renderPiece, type Piece, type Row, type FieldValue } from './knowledge/piece.ts';
export { validatePiece, type Issue } from './knowledge/validate.ts';
export { scaffoldPieces } from './knowledge/scaffold.ts';
export { newPiece, movePiece, renamePiece, deletePiece } from './knowledge/ops.ts';
export { deriveDiagram, derivedList, protocolOf, relationsOf, type DerivedInfo, type EnvMembers } from './knowledge/derive.ts';
export { parseTerraform, terraformOf, TF_KINDS, type Terraform, type TfResource } from './terraform.ts';
export { CLOUD_SDK, cloudNeeds, managedStores, standsFor, withManagedStores, withTerraform, type Cloud } from './terraform.ts';
export { infraCost, lastCost, parseInfracost, type CostResource, type InfraCost } from './infracost.ts';
export { k8sCompose, k8sIn, k8sOf, parseK8s, renderHelm, serviceOf, WORKLOADS, type K8sContainer, type K8sKind, type K8sObject } from './k8s.ts';
export { affects, auditLines, auditStale, auditWorkspace, bootVersion, lastAudit, lockedOf, normName, OSV_ECOSYSTEM, SEVERITIES, lockPackages, mavenCmp, osvDatabase, semverCmp, zipEntries, type Audit, type AuditProgress, type PackageVulns, type ServiceAudit, type VersionFrom, type Vuln } from './vulns.ts';
export { gapLines, gaps, type Gap, type GapKey, type Job, type JobName, type JobPhase } from './gaps.ts';
export { systemHealth, type NodeHealth, type SystemHealth, type ThreatStatus } from './health.ts';
export { imageAuditFile, imageAuditLines, lastImageAudit, type ImageAudit, type ImageScan, type ImageVuln } from './vulns.ts';
export { imagePurl, purl, sbom, type Sbom, type SbomComponent } from './sbom.ts';
export { scanSecrets, secretsIn, secretValues, type SecretHit } from './secretscan.ts';
export { appDebt, architectureOf, debtOf, importEdges, type AppDebt, type ArchitectureCheck, type ArchRule, type ArchViolation, type CodeFile, type Debt, type DebtFunction, type ImportEdge } from './quality.ts';
export { commitKind, nextVersion, releaseNotes, releaseNotesMd, type CommitKind, type ReleaseNotes } from './releasenotes.ts';
export { changeText, contractChanges, openApiChanges, pieceChanges, type ChangeKind, type ContractChange, type ContractDiff } from './breaking.ts';
export { levelsOf, pieceCoverage, pieceCoverageIn, testPlanContrast, type PlanRowContrast, type TestLevel } from './knowledge/testplan.ts';
export { contractLines, contractReports, shapeOf, shapeProblems, testContracts, type ContractCase, type ContractProgress, type ContractRun, type EnvView, type Sent, type Shape } from './contracttests.ts';
export { LOAD_MAX, loadContrast, loadLine, loadOf, loadSpecs, saveLoadResult, type LoadInvalid, type LoadResult, type LoadRowContrast, type LoadSpec } from './knowledge/loadplan.ts';
export { traceability, traceLine, traceSummary, type TraceRow, type TraceStatus, type TraceTest } from './knowledge/traceability.ts';
export { abuseCases, arrow, authCell, authMismatches, authText, authzMatrix, classifyColumns, proofOf, securityDecisions, threatProof, openEndpoints, threatsToConsider, trustZones, zoneCrossings, type AbuseCase, type AuthMismatch, type AuthzOp, type ClassifiedColumn, type Crossing, type DataClass, type SecurityDecision, type Proof, type ProofData, type ProofState, type Stride, type ThreatHint, type Zone, type ZoneOf, type ZoneWhy } from './knowledge/security.ts';
export { auditSupply, DEFAULT_DENY, licenseBreaks, lockIntegrity, pomLicense, readSupply, saveSupply, spdx, supplyLines, typosquatOf, type SupplyIssue, type SupplyKind, type SupplyRun } from './supply.ts';
export { abuseDraft, minutesLeft, readRedTeam, redTeamBrief, redTeamLines, redTeams, saveRedTeam, signInRecipe, type AbuseAttack, type RedFinding, type RedRequest, type RedTeam, type SignInRecipe } from './redteam.ts';
export { replayLines, replaysOf, type Replay, type ReplaySource } from './replays.ts';
export { securityNote, securityTouch, type SecurityTouch } from './sechooks.ts';
export { securityImpact, securityImpactLines, type SecurityImpact } from './secimpact.ts';
export { deployMap, type Deployed, type DeployMap } from './deploymap.ts';
export { deployFeatures, type DeployFeature, type DeployGroup } from './deployfeatures.ts';
export { testFeatures, type TestFeature, type TestGroup } from './testfeatures.ts';
export { featureLines, securityFeatures, type FeatureGroup, type FeatureState, type SecurityFeature } from './secfeatures.ts';
export { ASVS_CHAPTERS, ASVS_IDS, asvsLines, asvsOf, type AsvsRequirement, type AsvsResult, type AsvsState } from './asvs.ts';
export { importsLibrary, libraryReach, reachLines, type LibReach, type Reach } from './libreach.ts';
export { composeFilesIn, composeIssues, k8sIssues, IAC_SKIP, iacLines, readIac, readTrivyConfig, saveIac, type IacIssue, type IacRun, type IacSeverity } from './iac.ts';
export { hashFindings, hashLines, hashShape, readHashes, saveHashes, type HashRun, type HashShape, type StoredSecret } from './hashes.ts';
export { authzLines, chaosLines, fuzzLines, zapLines, injectionLines, sessionLines, isSecurityFinding, securityContext, securityInputs, securitySummary, securityText, SECURITY_PARTS, type SecurityContext } from './security.ts';
export { evaluateSlo, sloContrast, sloLine, type SloAspect, type SloResult } from './knowledge/slo.ts';
export { isRunbook, LARU_COMMANDS, postmortemActions, runbookCheck, type ActionState, type RunbookCheck, type RunbookItem, type RunbookKind } from './knowledge/operate.ts';
export { deliveryOf, jenkins, pipelinesOf, runsOnPush, type Pipeline, type PipelineJob, type PipelineTool } from './pipelines.ts';
export { appCoverage, buildsOf, changedLines, changedSince, isCode, coverageLines, coveragePass, diffCoverage, filesCovered, type DiffCoverage, laruCoverage, parseClover, parseCobertura, parseGoProfile, parseJacoco, parseLcov, parseSimplecov, pct, repoCoverage, stampMeasured, type AppCoverage, type CoverageReport, type CoverageTool, type Counted, type FileCoverage, type RepoCoverage } from './codecoverage.ts';
export { CI_TOOLS, ciFlows, ciJunit, ciPassed, ciPipeline, ciPipelineFile, ciSteps, ciSummary, gates, planEnv, type CiReport, type CiStep, type CiTool, type Gate } from './gates.ts';
export { exportEvidence } from './evidence.ts';
export { ciLocalPlan, ciStatus, forgeOf, parseGhRuns, parseGlabPipelines, type CiRun, type CiSkip, type CiState, type CiExec, type Forge, type RepoCi } from './ci.ts';
export { flagsOf, type Flag, type FlagRow, type Flags } from './flags.ts';
export { inOrder, lastOf, migrationLines, migrationsOf, storeMigrations, unmigrated, versionCmp, type DbMigration } from './migrations.ts';
export { dialectOf, synthesize, synthSql, type Dialect } from './synth.ts';
export { branchSpec, cli, closeIssue, githubOf, issueState, linkOnly, openPr, prBody, prOf, prState, remoteOf, specFor, specForPr, specRepo, specTicket, ticketOf, trackerOf, type Cli, type IssueState, type LinkOnly, type PrBody, type PrState, type Remote, type Ticket, type Tracker } from './planning.ts';
export { dora, doraLines, incidentOf, type DeploySource, type Dora, type DoraRepo } from './dora.ts';
export { homesOf, liveOf, serviceShapes, serviceTests, testFolders, SECRET_NAME, type Homes, type LiveData, type LiveEndpoint, type LiveShape, type LiveTest } from './knowledge/live.ts';
export { mutationLines, mutationScore, parseCargoMutants, parseGoMutesting, parseGremlinsJson, parseInfectionJson, parseMutantOutput, parseMutmutMeta, parsePitXml, parseStrykerJson, planMutation, recordMutation, repoMutation, type Mutant, type MutantStatus, type MutationCounts, type MutationReport, type RepoMutation, type Survivor } from './mutation.ts';
export { recordRun, unstableTests, parseJunit, parseJestJson, parseTrx, parseRspecJson, goJsonCases, cargoCases, junitXml, statesOf, withStates, testPlan, coveragePlan, coverageDir, mutationLacks, mutationPlan, mutationDir, runPlan, toolStep, runTests, testFiles, testLines, reportsDir, javaOf, jdks, firstErrors, type CaseState, type CaseStatus, type FileState, type MutationTool, type TestPlan } from './codetests.ts';
export { sheetNote, acceptKey, owedLine, type SheetNote, type OwedItem } from './knowledge/sheet.ts';
export { migrateWorkspace, type MigrationReport } from './knowledge/migrate.ts';
export { documentNote, endpointIn, type DocNote, type NoteItem } from './knowledge/lint.ts';
export { loadKnowledge, keepKnowledge, forgetKnowledge, knowledgeFor, ancestors, childrenOf, anchorResolver, fingerprint, freshness, type Knowledge, type Loaded, type Freshness, type FileIssue } from './knowledge/store.ts';
export { coverage, evaluateConventions, conventionsFor, scopeFiles, specProgress, type StageCoverage, type CovState, type Reason, type ConventionResult, type SpecProgress, type SpecState } from './knowledge/coverage.ts';
export { diagramShape, knowledgeShape, knowledgeWrite, writeFlowGuide, verifyPiece, checkDigest, checkWorkspace, todoOf, docsLang, slugify, type WriteInput, type WriteResult, type CheckResult } from './knowledge/write.ts';
export { scaffoldSpec, specSteps, maestroSteps, checkFlowSpec, lintSpec, provesOnScreen, holdsValidations, codeOnly, specPath, type FlowCheck, type FlowCheckKey } from './flows.ts';
export { E2E_GUIDE, E2E_RULES } from './knowledge/e2e.ts';
export { changesFromWorktrees, impact, renderImpact, workspaceChanges, type Change, type Impact } from './impact.ts';
export { codeReview, parsePatch, reviewText, type CodeReview, type DiffHunk, type DiffLine, type FileDiff, type ReviewSide } from './review.ts';
export { queueContracts, type TopicContract } from './queues.ts';
export { acceptFinding, acceptedRisks, ACCEPT_MAX_DAYS, computeFindings, findingsFile, loadAccepted, type Acceptance, type AcceptedRisk, type Finding, type FindingType } from './findings.ts';
export { lastVisual, VISUAL_POLICY, visualDiffOf, visualLines, type VisualDiff, type VisualStep } from './visual.ts';
export { onPrompt, preEdit, postEdit, preBash, stopCheck, type HookInput } from './hooks.ts';
export { runsDocker } from './shell.ts';
export { instructions, MOMENTS, momentsOf, rulesFor, rulesForText, ruleText, type Instruction, type Moment } from './work.ts';
export { agreementRules, agreementText, loadAgreement } from './agreement.ts';
export { PLAYBOOKS, playbookText, playbooksFor, type Playbook } from './playbooks.ts';
export { budgetLine, overA11y, VITALS, WEB_BUDGET, webBudget, webIssueLine, webIssues, webQualityLines, worstWebIssues, type QualityStep, type Vital, type WebBudget, type WebIssue } from './webquality.ts';
export { passiveDast, type DastTrace, type DastHit } from './dast.ts';
export { canaries, excessExposure, type Canaries, type Leak, type Overexposed } from './canary.ts';
export { readFuzz, testFuzz, variants, type FuzzHit, type FuzzRun } from './fuzztests.ts';
export { brokenBy, chaosFindings, chaosOf, chaosTargets, readChaos, saveChaos, type ChaosResult, type ChaosTarget } from './chaostests.ts';
export { readZap, readZapReport, saveZap, withParam, zapFindings, zapPlan, zapTargets, ZAP_MARK, type ZapAlert, type ZapRisk, type ZapRun, type ZapTarget } from './zaptests.ts';
export { readSessions, testSessions, type SessionCheck, type SessionResult, type SessionRun } from './sessiontests.ts';
export { readInjection, taintedParams, testInjection, type InjectProgress, type InjectRun, type InjectTry, type Tainted } from './injecttests.ts';
export { readAuthz, signInAll, signInOf, swap, testAuthz, type AuthzCall, type AuthzIdentity, type AuthzProgress, type AuthzRun, type AuthzTrace } from './authztests.ts';
export { readDdl, type DdlTable } from './knowledge/ddl.ts';
export { lastTraces as lastFlowTraces, runIndex } from './findings.ts';
