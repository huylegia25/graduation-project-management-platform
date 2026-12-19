/**
 * Validates component settings against the JSON Schema subset used by the
 * predefined workflow component catalog (type, enum, minimum, maximum, required,
 * properties, additionalProperties, items, minItems, maxItems, uniqueItems).
 * Other keywords (`default`, `description`, `$schema`) are annotations only.
 * A dedicated validator keeps Milestone 4 free of a new runtime dependency.
 */
export interface SettingsIssue {
  /** Dot-separated path inside the settings object ('' for the root). */
  readonly path: string;
  /** Static rule identifier; never contains submitted values. */
  readonly rule: string;
  /** True when the issue concerns a client-chosen property name. */
  readonly clientNamed?: boolean;
}

type Schema = Record<string, unknown>;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

function typeMatches(type: unknown, value: unknown): boolean {
  switch (type) {
    case 'object':
      return isRecord(value);
    case 'array':
      return Array.isArray(value);
    case 'string':
      return typeof value === 'string';
    case 'boolean':
      return typeof value === 'boolean';
    case 'integer':
      return typeof value === 'number' && Number.isInteger(value);
    case 'number':
      return typeof value === 'number' && Number.isFinite(value);
    default:
      return true;
  }
}

function join(path: string, segment: string): string {
  return path ? `${path}.${segment}` : segment;
}

function check(
  schema: Schema,
  value: unknown,
  path: string,
  issues: SettingsIssue[],
): void {
  if ('type' in schema && !typeMatches(schema.type, value)) {
    issues.push({ path, rule: 'type' });
    return;
  }
  if (
    Array.isArray(schema.enum) &&
    !schema.enum.some((option) => option === value)
  ) {
    issues.push({ path, rule: 'enum' });
  }
  if (typeof value === 'number') {
    if (typeof schema.minimum === 'number' && value < schema.minimum) {
      issues.push({ path, rule: 'minimum' });
    }
    if (typeof schema.maximum === 'number' && value > schema.maximum) {
      issues.push({ path, rule: 'maximum' });
    }
  }
  if (Array.isArray(value)) {
    if (typeof schema.minItems === 'number' && value.length < schema.minItems) {
      issues.push({ path, rule: 'minItems' });
    }
    if (typeof schema.maxItems === 'number' && value.length > schema.maxItems) {
      issues.push({ path, rule: 'maxItems' });
    }
    if (
      schema.uniqueItems === true &&
      new Set(value.map((item) => JSON.stringify(item))).size !== value.length
    ) {
      issues.push({ path, rule: 'uniqueItems' });
    }
    if (isRecord(schema.items)) {
      const itemSchema = schema.items;
      value.forEach((item, index) =>
        check(itemSchema, item, join(path, String(index)), issues),
      );
    }
  }
  if (isRecord(value)) {
    const properties = isRecord(schema.properties) ? schema.properties : {};
    if (Array.isArray(schema.required)) {
      for (const name of schema.required) {
        if (typeof name === 'string' && !(name in value)) {
          issues.push({ path: join(path, name), rule: 'required' });
        }
      }
    }
    for (const [name, child] of Object.entries(value)) {
      const childSchema = properties[name];
      if (Object.hasOwn(properties, name) && isRecord(childSchema)) {
        check(childSchema, child, join(path, name), issues);
      } else if (schema.additionalProperties === false) {
        issues.push({ path, rule: 'additionalProperties', clientNamed: true });
      }
    }
  }
}

export function validateSettings(
  schema: unknown,
  value: unknown,
): SettingsIssue[] {
  const issues: SettingsIssue[] = [];
  check(isRecord(schema) ? schema : {}, value, '', issues);
  return issues;
}
