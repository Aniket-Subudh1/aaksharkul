import { readdirSync } from 'node:fs';
import mongoose, { type Schema } from 'mongoose';
import { beforeAll, describe, expect, it } from 'vitest';
import { NOT_MOVED, PERSON_FIELDS } from './person-fields';

// M19 T8 (§8.11): a record that names a student must move with them.

const NAMES = new Set(['studentId', 'userId', 'userIds', 'memberIds', 'assigneeId', 'learnerId']);
const FILES = readdirSync('lib/models').flatMap((f) => (f.endsWith('.test.ts') ? [] : [f.replace(/\.ts$/, '')]));

// Every path of a schema, those of its embedded lists and documents included.
function pathsOf(schema: Schema, prefix = ''): string[] {
  return Object.entries(schema.paths).flatMap(([path, type]) => {
    const inner = 'schema' in type && type.schema ? pathsOf(type.schema, `${prefix}${path}.`) : [];
    return [`${prefix}${path}`, ...inner];
  });
}

const namesSomeone = (path: string) => NAMES.has(path.slice(path.lastIndexOf('.') + 1));
const key = (f: { model: string; field: string }) => `${f.model}.${f.field}`;

beforeAll(async () => {
  for (const file of FILES) await import(`./${file}.ts`);
});

describe('the fields that name a student', () => {
  it('are each in the list, or left out for a reason', () => {
    const found = Object.values(mongoose.models)
      .filter((model) => model.schema.path('workspaceId'))
      .flatMap((model) =>
        pathsOf(model.schema)
          .filter(namesSomeone)
          .map((path) => `${model.modelName}.${path}`),
      );
    expect(new Set(found)).toEqual(new Set([...PERSON_FIELDS.map(key), ...Object.keys(NOT_MOVED)]));
  });

  it('name as their thing the rest of the model’s unique indexes on the person', () => {
    for (const step of PERSON_FIELDS) {
      const unique = mongoose
        .model(step.model)
        .schema.indexes()
        .filter(([keys, options]) => options.unique === true && step.field in keys)
        .map(([keys]) => Object.keys(keys).filter((k) => k !== step.field && k !== 'workspaceId'));
      if (step.shape !== 'own') {
        expect(unique, key(step)).toEqual([]);
        continue;
      }
      // All of a person's attempts at a test go together.
      const rest = step.model === 'Submission' ? ['assessmentId', 'attemptNo'] : [...step.thing];
      expect(unique.flat(), key(step)).toEqual(rest);
    }
  });
});
