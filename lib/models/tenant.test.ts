import { readdirSync } from 'node:fs';
import mongoose from 'mongoose';
import { describe, expect, it } from 'vitest';
import { GLOBAL_UNIQUE } from './tenant';

// M19 (WSP-07, WSP-08): every collection is either the platform's or a workspace's, and a workspace's unique keys
// are unique within the workspace.
const PLATFORM_WIDE = [
  'AuditLog',
  'Complaint',
  'Device',
  'DocumentCounter',
  'Invoice',
  'Otp',
  'PlatformDay',
  'PlatformSetting',
  'User',
  'Workspace',
];

const NOT_MODELS = new Set(['tenant.ts', 'person-fields.ts']);
const files = readdirSync('lib/models').filter((f) => !f.endsWith('.test.ts') && !NOT_MODELS.has(f));
await Promise.all(files.map((f) => import(`./${f}`)));
const models = mongoose.modelNames().map((name) => mongoose.model(name));

describe('tenant-owned collections', () => {
  it('has every model either scoped to a workspace or named platform-wide', () => {
    expect(models.length).toBe(files.length);
    for (const model of models) {
      const scoped = model.schema.path('workspaceId')?.isRequired === true;
      expect({ model: model.modelName, scoped }).toEqual({
        model: model.modelName,
        scoped: !PLATFORM_WIDE.includes(model.modelName),
      });
    }
  });

  it('keeps each unique key within a workspace, unless it names a platform-unique record or is meant global', () => {
    for (const model of models.filter((m) => !PLATFORM_WIDE.includes(m.modelName))) {
      for (const [fields, options] of model.schema.indexes()) {
        if (!options.unique) continue;
        const [first] = Object.keys(fields);
        const global = GLOBAL_UNIQUE[model.modelName]?.includes(first) ?? false;
        expect({ model: model.modelName, first, ok: first === 'workspaceId' || /Id$/.test(first) || global }).toEqual({
          model: model.modelName,
          first,
          ok: true,
        });
      }
    }
  });
});
