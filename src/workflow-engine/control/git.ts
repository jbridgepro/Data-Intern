/**
 * Git-backed workflow versioning store.
 * Stores canonical `.workflow.json` files in a Git repository and supports
 * commit, load, revision history, diff, and rollback using safe `execFile`.
 */

import { execFile } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { parseWorkflow, serializeWorkflow } from '../format/canonical.ts';
import type { SavedWorkflow } from '../format/types.ts';

const execFileAsync = promisify(execFile);

export interface WorkflowRevision {
  commit: string;
  date: string;
  author: string;
  message: string;
}

export interface GitAuthor {
  name: string;
  email: string;
}

export class WorkflowGitStore {
  private readonly repoDir: string;
  private readonly workflowsSubdir: string;
  private readonly defaultAuthor: GitAuthor;

  constructor(
    repoDir: string,
    options?: { workflowsSubdir?: string; defaultAuthor?: GitAuthor },
  ) {
    this.repoDir = repoDir;
    this.workflowsSubdir = options?.workflowsSubdir ?? 'workflows';
    this.defaultAuthor = options?.defaultAuthor ?? {
      name: 'Workflow Engine',
      email: 'workflow-engine@local',
    };
  }

  private async git(args: string[], author?: GitAuthor): Promise<string> {
    const a = author ?? this.defaultAuthor;
    const { stdout } = await execFileAsync('git', args, {
      cwd: this.repoDir,
      env: {
        ...process.env,
        GIT_AUTHOR_NAME: a.name,
        GIT_AUTHOR_EMAIL: a.email,
        GIT_COMMITTER_NAME: a.name,
        GIT_COMMITTER_EMAIL: a.email,
      },
    });
    return stdout.trim();
  }

  private relativeFile(workflowId: string): string {
    const safeId = workflowId.replace(/[^a-zA-Z0-9_-]/g, '_');
    return path.posix.join(this.workflowsSubdir, `${safeId}.workflow.json`);
  }

  private absoluteFile(workflowId: string): string {
    return path.join(this.repoDir, this.relativeFile(workflowId));
  }

  async init(): Promise<void> {
    await mkdir(path.join(this.repoDir, this.workflowsSubdir), { recursive: true });
    try {
      await this.git(['rev-parse', '--is-inside-work-tree']);
    } catch {
      await this.git(['init']);
    }
  }

  async saveAndCommit(
    workflow: SavedWorkflow,
    message: string,
    author?: GitAuthor,
  ): Promise<{ commit: string; filePath: string }> {
    const canonicalText = serializeWorkflow(workflow);
    const absPath = this.absoluteFile(workflow.id);
    const relPath = this.relativeFile(workflow.id);

    await mkdir(path.dirname(absPath), { recursive: true });
    await writeFile(absPath, canonicalText, 'utf8');
    await this.git(['add', '--', relPath], author);
    await this.git(['commit', '--allow-empty', '-m', message, '--', relPath], author);
    const commit = await this.git(['rev-parse', 'HEAD']);
    return { commit, filePath: relPath };
  }

  async load(workflowId: string): Promise<SavedWorkflow> {
    const text = await readFile(this.absoluteFile(workflowId), 'utf8');
    return parseWorkflow(text);
  }

  async getVersion(workflowId: string, commit: string): Promise<SavedWorkflow> {
    const relPath = this.relativeFile(workflowId);
    const text = await this.git(['show', `${commit}:${relPath}`]);
    return parseWorkflow(text);
  }

  async history(workflowId: string, limit = 20): Promise<WorkflowRevision[]> {
    const relPath = this.relativeFile(workflowId);
    const out = await this.git([
      'log',
      `-n`,
      String(limit),
      '--pretty=format:%H%x1f%aI%x1f%an%x1f%s',
      '--',
      relPath,
    ]);
    if (!out) return [];
    return out.split('\n').map(line => {
      const [commit, date, author, message] = line.split('\x1f');
      return { commit, date, author, message };
    });
  }

  async diff(workflowId: string, fromCommit: string, toCommit: string): Promise<string> {
    const relPath = this.relativeFile(workflowId);
    return this.git(['diff', fromCommit, toCommit, '--', relPath]);
  }

  async rollback(
    workflowId: string,
    targetCommit: string,
    message = `Rollback ${workflowId} to ${targetCommit.slice(0, 7)}`,
    author?: GitAuthor,
  ): Promise<{ commit: string; workflow: SavedWorkflow }> {
    const targetWorkflow = await this.getVersion(workflowId, targetCommit);
    const { commit } = await this.saveAndCommit(targetWorkflow, message, author);
    return { commit, workflow: targetWorkflow };
  }
}
