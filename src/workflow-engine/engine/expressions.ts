/**
 * Safe, deterministic boolean expression evaluator for step `when` guards
 * and `branch` conditions. Never uses eval() or new Function().
 *
 * Supported syntax:
 * - Logical operators: `||`, `&&`, unary `!`
 * - Comparisons: `==`, `!=`, `>=`, `<=`, `>`, `<`, `contains`, `startsWith`, `endsWith`, `in`
 * - Existence check: `exists <path>`
 * - Operands: dotted scope paths (`inputs.env`, `steps.fetch.output.rows`, `loop.item.id`),
 *   quoted strings (`"prod"`, `'ok'`), numbers (`42`, `3.14`), booleans (`true`, `false`), `null`.
 */

export interface ExpressionScope {
  inputs: Record<string, unknown>;
  steps: Record<string, { output: unknown }>;
  loop?: { item: unknown; index: number };
}

export function lookupExpressionPath(scope: ExpressionScope, path: string): unknown {
  const parts = path.split('.');
  const root = parts[0];
  let current: unknown;
  if (root === 'inputs') current = scope.inputs;
  else if (root === 'steps') current = scope.steps;
  else if (root === 'loop') current = scope.loop;
  else return undefined;

  for (const seg of parts.slice(1)) {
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

function parseLiteralOrPath(raw: string, scope: ExpressionScope): unknown {
  const trimmed = raw.trim();
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    return trimmed.slice(1, -1);
  }
  if (trimmed === 'true') return true;
  if (trimmed === 'false') return false;
  if (trimmed === 'null') return null;
  if (/^-?\d+(?:\.\d+)?$/.test(trimmed)) return Number(trimmed);
  if (trimmed.startsWith('[') && trimmed.endsWith(']')) {
    const inner = trimmed.slice(1, -1).trim();
    if (!inner) return [];
    return inner.split(',').map(part => parseLiteralOrPath(part, scope));
  }
  if (/^(?:inputs|steps|loop)\.[a-zA-Z0-9_.-]+$/.test(trimmed)) {
    return lookupExpressionPath(scope, trimmed);
  }
  return trimmed;
}

function splitTopLevel(expr: string, operator: '||' | '&&'): string[] {
  const parts: string[] = [];
  let inSingle = false;
  let inDouble = false;
  let bracketDepth = 0;
  let last = 0;

  for (let i = 0; i < expr.length; i++) {
    const ch = expr[i];
    if (ch === "'" && !inDouble) inSingle = !inSingle;
    else if (ch === '"' && !inSingle) inDouble = !inDouble;
    else if (!inSingle && !inDouble) {
      if (ch === '[') bracketDepth++;
      else if (ch === ']') bracketDepth = Math.max(0, bracketDepth - 1);
      else if (bracketDepth === 0 && expr.slice(i, i + 2) === operator) {
        parts.push(expr.slice(last, i).trim());
        last = i + 2;
        i += 1;
      }
    }
  }
  parts.push(expr.slice(last).trim());
  return parts;
}

const COMPARISON_RE = /^(.+?)\s+(==|!=|>=|<=|>|<|contains|startsWith|endsWith|in)\s+(.+)$/;
const EXISTS_RE = /^exists\s+((?:inputs|steps|loop)\.[a-zA-Z0-9_.-]+)$/;

function evalAtom(rawAtom: string, scope: ExpressionScope): boolean {
  const atom = rawAtom.trim();
  if (!atom) {
    throw new Error('Empty condition expression.');
  }
  if (atom.startsWith('!')) {
    return !evalAtom(atom.slice(1), scope);
  }

  const existsMatch = atom.match(EXISTS_RE);
  if (existsMatch) {
    const val = lookupExpressionPath(scope, existsMatch[1]);
    return val !== undefined && val !== null;
  }

  const cmpMatch = atom.match(COMPARISON_RE);
  if (!cmpMatch) {
    throw new Error(
      `Invalid condition "${atom}". Use "<path> <op> <value>" (e.g. "steps.fetch.output.rows > 0") or "exists <path>".`,
    );
  }

  const [, rawLeft, op, rawRight] = cmpMatch;
  const left = parseLiteralOrPath(rawLeft, scope);
  const right = parseLiteralOrPath(rawRight, scope);

  switch (op) {
    case '==':
      return left === right;
    case '!=':
      return left !== right;
    case '>':
    case '>=':
    case '<':
    case '<=': {
      const a = Number(left);
      const b = Number(right);
      if (Number.isNaN(a) || Number.isNaN(b)) {
        throw new Error(`Numeric comparison "${atom}" received non-numeric values (${String(left)}, ${String(right)}).`);
      }
      if (op === '>') return a > b;
      if (op === '>=') return a >= b;
      if (op === '<') return a < b;
      return a <= b;
    }
    case 'contains':
      if (Array.isArray(left)) return left.includes(right);
      return String(left ?? '').includes(String(right ?? ''));
    case 'startsWith':
      return String(left ?? '').startsWith(String(right ?? ''));
    case 'endsWith':
      return String(left ?? '').endsWith(String(right ?? ''));
    case 'in':
      if (!Array.isArray(right)) {
        throw new Error(`Operator "in" requires an array on the right-hand side in "${atom}".`);
      }
      return right.includes(left);
    default:
      throw new Error(`Unsupported operator "${op}".`);
  }
}

export function evaluateCondition(expression: string, scope: ExpressionScope): boolean {
  const orBranches = splitTopLevel(expression.trim(), '||');
  return orBranches.some(orPart => {
    const andBranches = splitTopLevel(orPart, '&&');
    return andBranches.every(andPart => evalAtom(andPart, scope));
  });
}

/** Validates condition syntax statically (without requiring runtime values). */
export function validateConditionSyntax(expression: string): string | null {
  try {
    const orBranches = splitTopLevel(expression.trim(), '||');
    for (const orPart of orBranches) {
      const andBranches = splitTopLevel(orPart, '&&');
      for (const rawAtom of andBranches) {
        let atom = rawAtom.trim();
        if (!atom) return 'Empty condition clause.';
        while (atom.startsWith('!')) atom = atom.slice(1).trim();
        if (!EXISTS_RE.test(atom) && !COMPARISON_RE.test(atom)) {
          return `Invalid condition "${atom}". Expected "<path> <op> <value>" or "exists <path>".`;
        }
      }
    }
    return null;
  } catch (err) {
    return err instanceof Error ? err.message : String(err);
  }
}
