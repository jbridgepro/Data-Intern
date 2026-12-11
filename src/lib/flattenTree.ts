/**
 * File path: src/lib/flattenTree.ts
 *
 * Frontend: shared tree flattening for virtual scroll lists.
 */

export interface FlatTreeNode<T> {
  node: T;
  depth: number;
  index: number;
  hasChildren: boolean;
  isExpanded: boolean;
}

export interface TreeFlattenOptions<T> {
  getPath: (node: T) => string;
  getChildren: (node: T) => T[] | undefined;
  hasChildren: (node: T) => boolean;
  expandedPaths: Set<string>;
}

/** Flattens a visible subtree into depth-indexed rows for virtualization. */
export function flattenVisibleTree<T>(
  root: T,
  options: TreeFlattenOptions<T>,
): FlatTreeNode<T>[] {
  const result: FlatTreeNode<T>[] = [];
  let globalIndex = 0;
  const { getPath, getChildren, hasChildren, expandedPaths } = options;

  const traverse = (node: T, depth: number) => {
    const path = getPath(node);
    const children = getChildren(node);
    const nodeHasChildren = hasChildren(node);
    const isExpanded = expandedPaths.has(path);

    result.push({
      node,
      depth,
      index: globalIndex++,
      hasChildren: nodeHasChildren,
      isExpanded,
    });

    if (isExpanded && nodeHasChildren && children) {
      for (const child of children) {
        traverse(child, depth + 1);
      }
    }
  };

  traverse(root, 0);
  return result;
}
