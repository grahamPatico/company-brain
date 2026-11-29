#!/usr/bin/env node
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { resolveLedgerRoot } from './args.js';
import { createServer } from './server.js';

const server = createServer({ ledgerRoot: resolveLedgerRoot(process.argv.slice(2)) });
await server.connect(new StdioServerTransport());
