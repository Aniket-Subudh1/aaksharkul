import type { KVNamespace, MessageBatch } from '@cloudflare/workers-types';

// Stands in for our server at the other end of the queue: keeps each notice, and how often it came, by its attempt.
const consumer = {
  async queue(batch: MessageBatch<{ submissionId: string }>, env: { NOTICES: KVNamespace }): Promise<void> {
    for (const { id, body } of batch.messages)
      await env.NOTICES.put(`${body.submissionId}:${id}`, JSON.stringify(body));
  },
};
export default consumer;
