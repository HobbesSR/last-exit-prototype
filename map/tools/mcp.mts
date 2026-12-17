#!/usr/bin/env node
/**
 * Compatibility entry point for the unified Last Exit MCP server (22.8 rule 7, #775, #1977).
 * Delegates directly to `tools/mcp.mts` so existing callers keep working while new callers
 * point at `tools/mcp.mts`.
 */
import { startMcpServer } from '../../tools/mcp.mts';

startMcpServer();
