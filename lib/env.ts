import 'server-only';
import { z } from 'zod';

// One key, or while it is being changed the new one and the old, with a space between.
const keys = z.string().regex(/^\S{32,}( \S{32,})*$/, 'a key of 32 characters or more');

const Env = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    APP_URL: z.url(),
    // M19 T7b: every workspace's address is `<slug>.<SITE_DOMAIN>`. Without it, the main site's own host: locally
    // `localhost`, so `asha.localhost:3000` works with nothing to set up.
    SITE_DOMAIN: z
      .string()
      .regex(/^[a-z0-9.-]+$/, 'a host name in lower case, without a scheme or port')
      .optional(),
    MONGODB_URI: z.string().min(1),
    REDIS_URL: z.string().min(1),
    // M18b (SPD-05): a Redis beside the server for what a click needs (rate limits, cache marks, spent links, the app's
    // sign-outs). Every web process and the worker must reach the same one. Without it, REDIS_URL.
    REDIS_FAST_URL: z.string().min(1).optional(),
    // M22 (VID-01): the queues a worker serves, by name. Making videos is heavy, so it runs on another machine than the
    // site: there `media`, here the others. Without it, all of them.
    WORKER_QUEUES: z
      .string()
      .default('mail,media,sync,compute')
      .transform((names) => names.split(',').map((name) => name.trim()))
      .pipe(z.array(z.enum(['mail', 'media', 'sync', 'compute']))),
    SESSION_PASSWORD: z.string().min(32),
    S3_ENDPOINT: z.url(),
    S3_REGION: z.string().default('auto'),
    S3_BUCKET: z.string().min(1),
    S3_ACCESS_KEY_ID: z.string().min(1),
    S3_SECRET_ACCESS_KEY: z.string().min(1),
    S3_FORCE_PATH_STYLE: z.stringbool().default(false),
    SMTP_HOST: z.string().min(1),
    SMTP_PORT: z.coerce.number().int().positive(),
    SMTP_SECURE: z.stringbool().default(false),
    SMTP_USER: z.string().optional(),
    SMTP_PASSWORD: z.string().optional(),
    MAIL_FROM: z.string().min(3),
    // The browser connects to LIVEKIT_URL (ws/wss); the server calls the room service at LIVEKIT_API_URL.
    LIVEKIT_URL: z.url(),
    LIVEKIT_API_URL: z.url(),
    LIVEKIT_API_KEY: z.string().min(1),
    LIVEKIT_API_SECRET: z.string().min(32),
    // M03c T5: `on` where a LiveKit Egress service runs beside the engine; recording is hidden otherwise.
    LIVEKIT_EGRESS: z.enum(['on', 'off']).default('off'),
    // M20d: our own code runner on Cloudflare (`runner/`), and the key it lets our server in by. Without both a
    // coding question says the runner is not set up; nothing else needs them.
    CODE_RUNNER_URL: z.url().optional(),
    CODE_RUNNER_TOKEN: z.string().min(1).optional(),
    // M21 (STO-04): the payment gateway's key, its secret, and the secret its webhooks are signed with. Without all
    // three the store stays closed; nothing else needs them.
    PAYMENTS_KEY_ID: z.string().min(1).optional(),
    PAYMENTS_KEY_SECRET: z.string().min(1).optional(),
    PAYMENTS_WEBHOOK_SECRET: z.string().min(1).optional(),
    // Where the gateway's API is. Only the browser tests set it, to a stand-in of their own.
    PAYMENTS_API: z.url().default('https://api.razorpay.com/v1'),
    // M21 (STO-14): seals the bank account numbers and PANs payouts go to. Not `SESSION_PASSWORD`: sessions are rotated,
    // and these must still open.
    PAYOUT_DETAILS_PASSWORD: z.string().min(32).optional(),
    // M04b (TP-10): OpenAI's key and model. Without the key the AI helpers say they are not set up; nothing else
    // needs it. The default model is a small, inexpensive one.
    OPENAI_API_KEY: z.string().min(1).optional(),
    OPENAI_MODEL: z.string().min(1).default('gpt-5.4-mini'),
    // M07: the GitHub App behind CSE projects. All optional: without them a GitHub project says GitHub is not set
    // up. The private key may be pasted with "\n" for its line breaks.
    GITHUB_APP_ID: z.string().min(1).optional(),
    GITHUB_APP_SLUG: z.string().min(1).optional(),
    GITHUB_APP_PRIVATE_KEY: z.string().min(1).optional(),
    GITHUB_CLIENT_ID: z.string().min(1).optional(),
    GITHUB_CLIENT_SECRET: z.string().min(1).optional(),
    GITHUB_WEBHOOK_SECRET: z.string().min(1).optional(),
    // MOB-08: an Expo access token, only when "Enhanced push security" is on for the app's Expo project. Push works
    // without it otherwise.
    EXPO_ACCESS_TOKEN: z.string().min(1).optional(),
    // M19b (EDG-02): the one host every address loads the build's files and the live room's large files from, behind
    // the CDN. Read when the app is built (it is written into the pages), so a change needs a new build. Without it,
    // each page's own host.
    NEXT_PUBLIC_ASSET_URL: z.url().optional(),
    // M19b (EDG-06): where the database's copies are made, and only there: a database user that may only read, and the
    // bucket of copies with keys of its own (same store and region as S3_*).
    BACKUP_MONGODB_URI: z.string().min(1).optional(),
    BACKUP_S3_BUCKET: z.string().min(1).optional(),
    BACKUP_S3_ACCESS_KEY_ID: z.string().min(1).optional(),
    BACKUP_S3_SECRET_ACCESS_KEY: z.string().min(1).optional(),
    // M19b (EDG-03): the main site's zone at Cloudflare and a token that may purge its cache. Both or neither: without
    // them nothing is cleared, as on a development machine with no edge in front.
    CLOUDFLARE_ZONE_ID: z.string().min(1).optional(),
    CLOUDFLARE_API_TOKEN: z.string().min(1).optional(),
    // M20c (EXM-01 to EXM-05): the service in `edge/` where a test is taken: its address, the key it shares with us, and
    // its queue, which the same token may read and write. All of them or none: without them every test is taken through
    // this server.
    // M26 (LCH-09): the topic the mail service tells of bounces and complaints on. Without it they are not heard.
    MAIL_TOPIC_ARN: z.string().startsWith('arn:aws:sns:').optional(),
    // How many e-mails and notices the worker sends in a second: no more than the mail service allows the account.
    MAIL_PER_SECOND: z.coerce.number().int().min(1).max(1000).default(14),
    // M26 (LCH-03): what the monitor outside asks `/api/health/platform` with. Without it that address does not exist.
    HEALTH_KEY: z.string().min(32).optional(),
    EDGE_URL: z.url().optional(),
    EDGE_TICKET_KEY: keys.optional(),
    // M27: what papers are locked and attempts are named with. Ours alone: the service is never given it.
    EDGE_PAPER_KEY: keys.optional(),
    EDGE_QUEUE_ID: z.string().min(1).optional(),
    // Cloudflare's own, unless a test stands in for it.
    EDGE_QUEUE_API: z.url().default('https://api.cloudflare.com/client/v4/accounts'),
    CLOUDFLARE_ACCOUNT_ID: z.string().min(1).optional(),
    LOG_LEVEL: z.enum(['debug', 'info', 'warn', 'error']).default('info'),
  })
  // Without it, tests that are being taken would be taken to have nothing at the edge, and their hand-ins stay there.
  .refine((vars) => !vars.EDGE_TICKET_KEY || (vars.EDGE_PAPER_KEY && vars.EDGE_PAPER_KEY !== vars.EDGE_TICKET_KEY), {
    path: ['EDGE_PAPER_KEY'],
    message: 'EDGE_TICKET_KEY needs this beside it, another key than that one (infra/README.md, The edge service)',
  })
  .transform((vars) => ({ ...vars, SITE_DOMAIN: vars.SITE_DOMAIN ?? new URL(vars.APP_URL).hostname }));

let parsed: z.output<typeof Env> | undefined;

export function env(): z.output<typeof Env> {
  parsed ??= Env.parse(process.env);
  return parsed;
}
