export function isObject(value: unknown): value is Record<string, unknown>
{
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function isID(value: unknown): value is string
{
  return typeof value === 'string' && /^[A-Za-z0-9_-]{1,80}$/.test(value);
}

export function exactKeys(value: Record<string, unknown>, keys: string[]): boolean
{
  return Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
}
