#!/usr/bin/env node
// `laru hook` runs on every edit and command of an agent: it asks Laru's service before it loads Laru whole (hook.js)
await import(process.argv[2] === 'hook' ? './hook.js' : '../src/main.ts');
