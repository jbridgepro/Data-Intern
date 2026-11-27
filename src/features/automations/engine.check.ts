/**
 * Self-check for engine.ts: `npm run check:automations` (plain Node, no test framework).
 * Each check guards a behaviour a plausible change could break.
 */

import assert from 'node:assert/strict';
import { checkAutomation, evalCondition, isDue, parseModelJSON, resolveRefs } from './engine.ts';

const scope = { folder: '/data', steps: { scan: { success: true, data: { files: ['a.txt', 'b.txt'], totalFiles: 2 } } } };

// A whole reference keeps its type; one inside text becomes text.
assert.deepEqual(resolveRefs({ paths: '{{steps.scan.data.files}}' }, scope).paths, ['a.txt', 'b.txt']);
assert.equal(resolveRefs('Found {{steps.scan.data.totalFiles}} in {{folder}}', scope), 'Found 2 in /data');
assert.deepEqual(resolveRefs(['{{folder}}/x'], scope), ['/data/x'], 'strings inside lists are filled in too');

// A missing value is an error, never the literal text handed to a tool.
assert.throws(() => resolveRefs({ paths: '{{emptyFolders}}' }, scope), /no value/);

// Conditions: references work, and an unreadable one is an error rather than "run it".
assert.equal(evalCondition('steps.scan.data.totalFiles > 1', scope), true);
assert.equal(evalCondition('steps.scan.data.files contains b.txt', scope), true);
assert.throws(() => evalCondition('this is not a condition', scope));

// Triggers.
const now = new Date(2026, 10, 26, 10, 0); // Thu 26 Nov 2026, 10:00 local
const min = 60_000;
const saved = now.getTime() - 2 * min; // just saved, never ran
assert.equal(isDue({ type: 'interval', value: '30' }, now, now.getTime() - 10 * min, 0), false);
assert.equal(isDue({ type: 'interval', value: '30' }, now, undefined, saved), false, 'a new automation waits its interval');
assert.equal(isDue({ type: 'weekly', value: 'fri 17:00' }, now, undefined, saved), false, "a new weekly one doesn't catch up on last week's");
assert.equal(isDue({ type: 'daily', value: '09:00' }, now, undefined, saved), false, "a new daily one doesn't catch up on this morning's");
assert.equal(isDue({ type: 'interval', value: '30' }, now, now.getTime() - 31 * min, 0), true);
assert.equal(isDue({ type: 'daily', value: '09:00' }, now, now.getTime() - 86_400_000, 0), true, "yesterday's run, today's time has come");
assert.equal(isDue({ type: 'daily', value: '09:00' }, now, now.getTime() - 30 * min, 0), false, 'already ran today');
assert.equal(isDue({ type: 'daily', value: '11:00' }, now, now.getTime() - 86_400_000, 0), false, 'not yet today');
assert.equal(isDue({ type: 'weekly', value: 'thu 11:00' }, now, now.getTime() - 3 * 86_400_000, 0), false, "this week's is still to come, last week's already ran");
assert.equal(isDue({ type: 'weekly', value: 'mon 08:00' }, now, now.getTime() - 4 * 86_400_000, 0), true, "Monday's came after the last run");
assert.equal(isDue({ type: 'folder', value: '/x' }, now, 200, 0, 100), false);
assert.equal(isDue({ type: 'folder', value: '/x' }, now, 100, 0, 200), true);
assert.equal(isDue({ type: 'folder', value: '/x' }, now, undefined, 300, 200), false, 'a change before saving doesn\'t count');
assert.equal(isDue({ type: 'cron', value: '* * * * *' }, now, undefined, 0), false, 'unsupported schedules never fire');

// Checking.
const tools = new Set(['analyze_directory', 'delete_files']);
const step = (id: string, toolName: string, config: Record<string, any> = {}) => ({ id, name: id, type: toolName as any, toolName, config, order: 0 });
const ok = { name: 'x', steps: [step('scan', 'analyze_directory'), step('del', 'delete_files', { paths: '{{steps.scan.data.files}}' })], parameters: [] };
assert.deepEqual(checkAutomation(ok, tools), []);
const ahead = { ...ok, steps: [step('del', 'delete_files', { paths: '{{steps.scan.data}}' }), step('scan', 'analyze_directory')] };
assert.ok(checkAutomation(ahead, tools).some(p => p.stepId === 'del'), 'a reference to a later step is caught');
assert.ok(checkAutomation({ ...ok, steps: [step('a', 'no_such_tool')] }, tools).some(p => p.stepId === 'a'));
const scheduled = { ...ok, schedule: { type: 'daily' as const, value: '09:00' }, parameters: [{ name: 'dir', label: 'Folder', type: 'directory' as const, required: true }] };
assert.ok(checkAutomation(scheduled, tools).length > 0, 'a scheduled run needs defaults for required inputs');

// The model's answer, with talk and fences around it.
assert.equal(parseModelJSON('Here you go:\n```json\n{"name":"n","steps":[]}\n```').name, 'n');

console.log('automations engine: all checks passed');
