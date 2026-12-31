import { afterAll, beforeAll } from 'vitest';
import mongoose from 'mongoose';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { Redis } from 'ioredis';
import './next-request';
import { db } from '@/lib/db';
import { MarkingPolicy } from '@/lib/models/marking-policy';
import { Role } from '@/lib/models/role';
import { Workspace } from '@/lib/models/workspace';
import { FIRST_RULES } from '@/lib/schemas/marking';
import { KIND_MODULES } from '@/lib/schemas/modules';
import { PRESET_KEYS, PRESETS } from '@/lib/schemas/permissions';
import { setFallbackWorkspace } from '@/lib/tenancy';
import { TEST_WORKSPACE_ID } from './factories';

let memory: MongoMemoryReplSet | undefined;

beforeAll(async () => {
  if (process.env.TEST_MONGODB_URI) {
    const url = new URL(process.env.TEST_MONGODB_URI);
    url.pathname = `/lms_test_${process.pid}`;
    process.env.MONGODB_URI = url.toString();
  } else {
    memory = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
    process.env.MONGODB_URI = memory.getUri('lms_test');
  }
  Object.assign(process.env, {
    APP_URL: 'http://localhost:3000',
    // Its own for each when parts of the suite run at the same time.
    REDIS_URL: process.env.TEST_REDIS_URL ?? 'redis://localhost:6379/1',
    SESSION_PASSWORD: 'test-session-password-at-least-32-chars',
    S3_ENDPOINT: 'http://localhost:9000',
    S3_REGION: 'us-east-1',
    S3_BUCKET: 'aaksharkul-test',
    S3_ACCESS_KEY_ID: 'test-access-key',
    S3_SECRET_ACCESS_KEY: 'test-secret-key',
    S3_FORCE_PATH_STYLE: 'true',
    SMTP_HOST: 'localhost',
    SMTP_PORT: '1025',
    SMTP_SECURE: 'false',
    MAIL_FROM: 'Aaksharkul <lms@test.local>',
    // Nobody's limit to keep to here.
    MAIL_PER_SECOND: '1000',
    LIVEKIT_URL: 'ws://live.test',
    LIVEKIT_API_URL: 'http://live.test',
    LIVEKIT_API_KEY: 'test-live-key',
    LIVEKIT_API_SECRET: 'test-live-secret-at-least-32-characters',
    LIVEKIT_EGRESS: 'on',
    CODE_RUNNER_URL: 'http://runner.test',
    CODE_RUNNER_TOKEN: 'a-token-for-the-runner',
    PAYMENTS_KEY_ID: 'rzp_test_key',
    PAYMENTS_KEY_SECRET: 'a-secret-for-the-gateway',
    PAYMENTS_WEBHOOK_SECRET: 'a-secret-for-its-webhooks',
    PAYOUT_DETAILS_PASSWORD: 'a-password-that-seals-bank-details-0001',
    LOG_LEVEL: 'error',
  });
  // Redis database 1 belongs to the tests: start every file without rate-limit counters or queued jobs.
  const redis = new Redis(process.env.REDIS_URL ?? '');
  await redis.flushdb();
  await redis.quit();
  // M19: one workspace for the tests, which every query runs in unless a test names another.
  await db();
  await Workspace.create({
    _id: TEST_WORKSPACE_ID,
    name: 'Test workspace',
    slug: `test-${TEST_WORKSPACE_ID}`,
    kind: 'university',
    modules: [
      ...KIND_MODULES.university,
      'live',
      'evaluation',
      'outcomes',
      'lab',
      'proctoring',
      'projects',
      'engagement',
      'ai',
      'store',
    ],
    ownerId: TEST_WORKSPACE_ID,
    createdBy: TEST_WORKSPACE_ID,
  });
  setFallbackWorkspace(TEST_WORKSPACE_ID);
  // How it marks: what a new university starts from, for every batch, as no class with credits is made without a policy.
  await MarkingPolicy.create({ name: 'Rules for all', rules: FIRST_RULES, updatedBy: TEST_WORKSPACE_ID });
  // Its roles: every preset (tests/factories.ts makeUser gives them by name).
  await Role.insertMany(
    PRESET_KEYS.map((preset) => ({
      preset,
      name: PRESETS[preset].name,
      description: PRESETS[preset].line,
      createdBy: TEST_WORKSPACE_ID,
    })),
  );
});

afterAll(async () => {
  if (mongoose.connection.readyState === 1) await mongoose.connection.dropDatabase();
  await mongoose.disconnect();
  await memory?.stop();
});
