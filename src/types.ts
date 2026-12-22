export type JsonObject = Record<string, unknown>;
export interface Tool {
  name: string;
  description?: string;
  inputSchema: JsonObject;
  annotations?: { readOnlyHint?: boolean; destructiveHint?: boolean };
}
export interface Upstream {
  listTools(): Promise<Tool[]>;
  call(name: string, args: JsonObject): Promise<unknown>;
  close(): Promise<void>;
}
export type Kind = "read" | "write";
export function object(value: unknown): JsonObject {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Expected an object");
  return value as JsonObject;
}
export function string(value: unknown, label: string): string {
  if (typeof value !== "string" || !value.length) throw new Error(label + " must be a nonempty string");
  return value;
}
export function integer(value: unknown, label: string): number {
  if (!Number.isSafeInteger(value) || (value as number) < 1) throw new Error(label + " must be a positive integer");
  return value as number;
}
