import { invoke } from '@forge/bridge';

export async function invokeResolver<T>(
  functionKey: string,
  payload?: Record<string, unknown>,
): Promise<T> {
  const res = await invoke<T>(functionKey, payload);
  return res as T;
}
