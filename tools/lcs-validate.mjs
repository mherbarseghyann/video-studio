#!/usr/bin/env node
// Offline validator for agents and people: node tools/lcs-validate.mjs <projectDir>
// Checks every contract file, task results, proposals and activity lines. Prints "valid" or the problems.
import { resolve } from 'node:path';
import { loadProject } from '../src/main/project.mjs';
import { listTasks, listProposals } from '../src/main/handoff.mjs';
import { readActivity } from '../src/main/store.mjs';

const root = resolve(process.argv[2] ?? '.');
const { errors } = await loadProject(root);
const problems = errors.map((e) => `${e.file}: ${e.message}`);
for (const t of await listTasks(root)) if (t.resultError) problems.push(`${t.task.resultFile}: ${t.resultError}`);
for (const p of await listProposals(root)) if (p.error) problems.push(`agent/proposals/${p.dir}/proposal.json: ${p.error}`);
for (const a of await readActivity(root)) if (a.invalidLine) problems.push(`agent/activity.jsonl: line ${a.invalidLine} is not valid JSON`);
if (problems.length) { console.log(problems.join('\n')); process.exit(1); }
console.log('valid');
