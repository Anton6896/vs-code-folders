import { Minimatch } from 'minimatch';

export type PathMatcher = (relativePath: string) => boolean;

export function compileMatcher(patterns: readonly string[]): PathMatcher {
  const compiled = patterns.map((pattern) => new Minimatch(pattern, { dot: true, nocomment: true, nonegate: true }));
  return (relativePath) => compiled.some((matcher) => matcher.match(relativePath));
}
