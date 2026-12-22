/** Public contract for code passed to execute_code. Values are JSON data. */
export interface CodeQuery { query: string; repo?: string; path?: string; branch?: string; top?: number; source?: "auto" | "ado" | "github" }
export interface WikiQuery { wikiId: string; path: string; includeSubpages?: boolean }
export interface Evidence { source: string; location: string; lines?: [number, number] }
export interface FeatureBriefInput {
  repos?: unknown[]; conventions?: unknown[]; constraints?: unknown[];
  touchpoints?: unknown[]; steps?: unknown[]; questions?: unknown[]; evidence?: Evidence[];
}
export interface RiskAnalysisInput {
  blastRadius?: unknown[]; risks?: unknown[]; mitigations?: unknown[];
  confidence?: string; evidence?: Evidence[]; questions?: unknown[];
}
export interface AdoProxy {
  call(name: string, args?: Record<string, unknown>): Promise<unknown>;
  searchCode(input: CodeQuery): Promise<unknown>;
  getWorkItemContext(input: { id: number; includeComments?: boolean; includeRelations?: boolean }): Promise<unknown>;
  readWikiPage(input: WikiQuery): Promise<unknown>;
  bundleContext(input: { workItemIds?: number[]; codeQueries?: CodeQuery[]; wikiPaths?: WikiQuery[] }):
    Promise<{ trust: string; sources: unknown[]; errors: unknown[] }>;
  updateTaskDescription(input: { id: number; context: string; expectedRevision?: number }): Promise<unknown>;
  featureBrief(input: FeatureBriefInput): unknown;
  riskAnalysis(input: RiskAnalysisInput): unknown;
}
