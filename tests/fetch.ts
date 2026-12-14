import { spyOn } from 'bun:test';

export function stubFetch(impl: (input: string | URL | Request, init?: RequestInit) => Promise<Response>) {
  return spyOn(globalThis, 'fetch').mockImplementation(impl as typeof fetch);
}
