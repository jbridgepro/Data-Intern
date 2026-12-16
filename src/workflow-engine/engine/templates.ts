/**
 * Template resolution ({{inputs.*}}, {{steps.<id>.output.*}}, {{secrets.*}})
 * and recursive secret redaction so secrets never appear in logs, run history,
 * or alert payloads.
 */

const REF_PATTERN = /\{\{\s*([\w.-]+)\s*\}\}/g;
const WHOLE_REF_PATTERN = /^\{\{\s*([\w.-]+)\s*\}\}$/;

export interface SecretProvider {
  getSecret(key: string): Promise<string | undefined> | string | undefined;
}

export class MapSecretProvider implements SecretProvider {
  private readonly secrets: Map<string, string>;

  constructor(entries: Record<string, string> = {}) {
    this.secrets = new Map(Object.entries(entries));
  }

  getSecret(key: string): string | undefined {
    return this.secrets.get(key);
  }
}

export interface TemplateScope {
  inputs: Record<string, unknown>;
  steps: Record<string, { output: unknown }>;
  loop?: { item: unknown; index: number };
}

function lookupPath(root: unknown, segments: string[]): unknown {
  let current: unknown = root;
  for (const seg of segments) {
    if (current === null || current === undefined || typeof current !== 'object') {
      return undefined;
    }
    if (Array.isArray(current)) {
      current = current[Number(seg)];
    } else {
      current = (current as Record<string, unknown>)[seg];
    }
  }
  return current;
}

async function resolvePath(
  path: string,
  scope: TemplateScope,
  secretProvider: SecretProvider,
  usedSecrets: Set<string>,
): Promise<unknown> {
  const parts = path.split('.');
  const root = parts[0];

  if (root === 'secrets') {
    const key = parts.slice(1).join('.');
    if (!key) throw new Error('Empty secret reference "{{secrets.}}".');
    const secret = await secretProvider.getSecret(key);
    if (secret === undefined || secret === '') {
      throw new Error(`Secret "${key}" is not configured.`);
    }
    usedSecrets.add(secret);
    return secret;
  }

  if (root === 'inputs') {
    const val = lookupPath(scope.inputs, parts.slice(1));
    if (val === undefined) throw new Error(`Reference "{{${path}}}" has no value.`);
    return val;
  }

  if (root === 'steps') {
    const val = lookupPath(scope.steps, parts.slice(1));
    if (val === undefined) throw new Error(`Reference "{{${path}}}" has no value.`);
    return val;
  }

  if (root === 'loop') {
    if (!scope.loop) throw new Error(`Reference "{{${path}}}" is only available inside a loop step.`);
    const val = lookupPath(scope.loop, parts.slice(1));
    if (val === undefined) throw new Error(`Reference "{{${path}}}" has no value.`);
    return val;
  }

  throw new Error(`Unknown template root in "{{${path}}}".`);
}

export async function resolveTemplates(
  value: unknown,
  scope: TemplateScope,
  secretProvider: SecretProvider,
  usedSecrets: Set<string> = new Set<string>(),
): Promise<{ resolved: unknown; usedSecrets: Set<string> }> {
  if (typeof value === 'string') {
    const whole = value.match(WHOLE_REF_PATTERN);
    if (whole) {
      const resolved = await resolvePath(whole[1], scope, secretProvider, usedSecrets);
      return { resolved, usedSecrets };
    }

    const matches = [...value.matchAll(REF_PATTERN)];
    if (matches.length === 0) return { resolved: value, usedSecrets };

    let out = '';
    let lastIdx = 0;
    for (const match of matches) {
      const idx = match.index ?? 0;
      out += value.slice(lastIdx, idx);
      const resolved = await resolvePath(match[1], scope, secretProvider, usedSecrets);
      out += typeof resolved === 'string' ? resolved : JSON.stringify(resolved);
      lastIdx = idx + match[0].length;
    }
    out += value.slice(lastIdx);
    return { resolved: out, usedSecrets };
  }

  if (Array.isArray(value)) {
    const arr: unknown[] = [];
    for (const item of value) {
      const res = await resolveTemplates(item, scope, secretProvider, usedSecrets);
      arr.push(res.resolved);
    }
    return { resolved: arr, usedSecrets };
  }

  if (value && typeof value === 'object') {
    const obj: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      const res = await resolveTemplates(v, scope, secretProvider, usedSecrets);
      obj[k] = res.resolved;
    }
    return { resolved: obj, usedSecrets };
  }

  return { resolved: value, usedSecrets };
}

/**
 * Recursively replaces any resolved secret string in outputs, logs, or errors
 * with "[REDACTED]" so secrets are never persisted or alerted in cleartext.
 */
export function redactSecrets<T>(value: T, secrets: Iterable<string>): T {
  const secretList = [...new Set([...secrets].filter(s => typeof s === 'string' && s.length > 0))];
  if (secretList.length === 0) return value;

  const redactString = (text: string): string => {
    let out = text;
    for (const secret of secretList) {
      if (out.includes(secret)) {
        out = out.split(secret).join('[REDACTED]');
      }
    }
    return out;
  };

  const walk = (node: unknown): unknown => {
    if (typeof node === 'string') return redactString(node);
    if (Array.isArray(node)) return node.map(walk);
    if (node && typeof node === 'object') {
      const copy: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(node as Record<string, unknown>)) {
        copy[k] = walk(v);
      }
      return copy;
    }
    return node;
  };

  return walk(value) as T;
}
