import * as path from 'node:path';

export function isSameOrInside(parent: string, child: string): boolean {
  const relative = path.relative(parent, child);
  return relative === '' || (relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative));
}

export function relativePosix(root: string, target: string): string {
  return path.relative(root, target).split(path.sep).join('/');
}

/** True when one path is the other, its ancestor or its descendant. */
export function isRelated(left: string, right: string): boolean {
  return isSameOrInside(left, right) || isSameOrInside(right, left);
}
