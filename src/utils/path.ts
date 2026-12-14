export function expand(path: string): string {
  return path.replace(/^~\//, `${process.env.HOME}/`);
}
