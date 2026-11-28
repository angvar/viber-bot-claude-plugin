/**
 * The small JSON Schema subset the tools use, plus a validator for it.
 * Kept dependency-free so the server ships as one small, readable file.
 */

export type Schema =
  | { type: 'string'; description?: string; minLength?: number; maxLength?: number; enum?: string[]; format?: 'uri' }
  | { type: 'number' | 'integer'; description?: string; minimum?: number; maximum?: number }
  | { type: 'boolean'; description?: string }
  | { type: 'array'; description?: string; items: Schema; minItems?: number; maxItems?: number }
  | ObjectSchema

export interface ObjectSchema {
  type: 'object'
  description?: string
  properties: Record<string, Schema>
  required?: string[]
  additionalProperties?: false
}

export const str = (description: string, o: Partial<Extract<Schema, { type: 'string' }>> = {}): Schema => ({ type: 'string', description, ...o })
export const int = (description: string, o: { minimum?: number; maximum?: number } = {}): Schema => ({ type: 'integer', description, ...o })
export const num = (description: string, o: { minimum?: number; maximum?: number } = {}): Schema => ({ type: 'number', description, ...o })
export const bool = (description: string): Schema => ({ type: 'boolean', description })
export const arr = (description: string, items: Schema, o: { minItems?: number; maxItems?: number } = {}): Schema => ({ type: 'array', description, items, ...o })
export const obj = (properties: Record<string, Schema>, required: string[] = []): ObjectSchema => ({
  type: 'object',
  properties,
  ...(required.length ? { required } : {}),
  additionalProperties: false,
})

function isUri(v: string): boolean {
  try {
    const u = new URL(v)
    return u.protocol === 'https:' || u.protocol === 'http:'
  } catch {
    return false
  }
}

/** Returns a list of human-readable problems; empty means valid. */
export function validate(schema: Schema, value: unknown, path = 'arguments'): string[] {
  const errs: string[] = []
  switch (schema.type) {
    case 'string':
      if (typeof value !== 'string') return [`${path} must be a string`]
      if (schema.minLength !== undefined && value.length < schema.minLength) errs.push(`${path} must be at least ${schema.minLength} characters`)
      if (schema.maxLength !== undefined && value.length > schema.maxLength) errs.push(`${path} must be at most ${schema.maxLength} characters`)
      if (schema.enum && !schema.enum.includes(value)) errs.push(`${path} must be one of: ${schema.enum.join(', ')}`)
      if (schema.format === 'uri' && !isUri(value)) errs.push(`${path} must be an http(s) URL`)
      return errs
    case 'number':
    case 'integer':
      if (typeof value !== 'number' || !Number.isFinite(value)) return [`${path} must be a number`]
      if (schema.type === 'integer' && !Number.isInteger(value)) errs.push(`${path} must be a whole number`)
      if (schema.minimum !== undefined && value < schema.minimum) errs.push(`${path} must be at least ${schema.minimum}`)
      if (schema.maximum !== undefined && value > schema.maximum) errs.push(`${path} must be at most ${schema.maximum}`)
      return errs
    case 'boolean':
      return typeof value === 'boolean' ? [] : [`${path} must be true or false`]
    case 'array':
      if (!Array.isArray(value)) return [`${path} must be a list`]
      if (schema.minItems !== undefined && value.length < schema.minItems) errs.push(`${path} needs at least ${schema.minItems} item(s)`)
      if (schema.maxItems !== undefined && value.length > schema.maxItems) errs.push(`${path} allows at most ${schema.maxItems} items`)
      value.forEach((v, i) => errs.push(...validate(schema.items, v, `${path}[${i}]`)))
      return errs
    case 'object': {
      if (typeof value !== 'object' || value === null || Array.isArray(value)) return [`${path} must be an object`]
      const rec = value as Record<string, unknown>
      for (const k of schema.required ?? []) if (rec[k] === undefined) errs.push(`${path}.${k} is required`)
      for (const [k, v] of Object.entries(rec)) {
        const sub = schema.properties[k]
        if (!sub) {
          if (schema.additionalProperties === false) errs.push(`${path}.${k} is not a known parameter`)
          continue
        }
        if (v === undefined || v === null) continue
        errs.push(...validate(sub, v, `${path}.${k}`))
      }
      return errs
    }
  }
}
