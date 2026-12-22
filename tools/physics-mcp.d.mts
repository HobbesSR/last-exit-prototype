export const PHYSICS_TOOLS: Array<{ name: string; description: string; inputSchema: { type: string; properties: Record<string, { type: string }> } }>;
export function invokePhysicsTool(name: string, args?: Record<string, unknown>): Promise<unknown>;
