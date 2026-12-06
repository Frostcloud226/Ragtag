#!/usr/bin/env node
// Ragtag's sources are TypeScript. Register tsx's loader and then load the app,
// so the entrypoint works under plain Node (`./index.js`, `npm start`) without
// requiring a separate `tsx` CLI invocation.
import { register } from 'tsx/esm/api';

register();

await import('./src/main.ts');
