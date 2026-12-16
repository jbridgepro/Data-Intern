import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { defineWorkflow } from '../authoring/code.ts';
import { WorkflowGitStore } from '../control/git.ts';

describe('Phase 2: Git Versioning Store', () => {
  it('saves canonical workflows to Git, tracks history, diffs revisions, and rolls back cleanly', async () => {
    const tmpDir = await mkdtemp(path.join(os.tmpdir(), 'wf-git-'));
    try {
      const store = new WorkflowGitStore(tmpDir);
      await store.init();

      const v1 = defineWorkflow('revenue-sync', 'Revenue Sync')
        .description('Version 1')
        .step({
          id: 'fetch',
          name: 'Fetch v1',
          connector: 'http',
          action: 'get',
          params: { url: 'https://api.example.test/v1/revenue' },
        })
        .build();

      const v2 = defineWorkflow('revenue-sync', 'Revenue Sync')
        .description('Version 2')
        .step({
          id: 'fetch',
          name: 'Fetch v2',
          connector: 'http',
          action: 'get',
          params: { url: 'https://api.example.test/v2/revenue' },
        })
        .build();

      const c1 = await store.saveAndCommit(v1, 'Initial revenue sync');
      const c2 = await store.saveAndCommit(v2, 'Upgrade endpoint to v2');

      const log = await store.history('revenue-sync');
      assert.equal(log.length, 2);
      assert.equal(log[0].message, 'Upgrade endpoint to v2');
      assert.equal(log[1].message, 'Initial revenue sync');

      const diffText = await store.diff('revenue-sync', c1.commit, c2.commit);
      assert.match(diffText, /v1\/revenue/);
      assert.match(diffText, /v2\/revenue/);

      const rolled = await store.rollback('revenue-sync', c1.commit);
      assert.equal(rolled.workflow.description, 'Version 1');
      assert.equal((await store.load('revenue-sync')).description, 'Version 1');
      assert.equal((await store.history('revenue-sync')).length, 3);
    } finally {
      await rm(tmpDir, { recursive: true, force: true });
    }
  });
});
