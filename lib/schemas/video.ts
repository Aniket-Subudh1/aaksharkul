import { z } from 'zod';
import { objectId } from '@/lib/schemas/common';

// M22 (VID-01): the ways a video is cut into qualities. A package keeps the name of the one it was made by, so a new way
// gets a new name, and what is not made by it yet is made again.
export const VIDEO_LADDERS = ['v1', 'v1hd'] as const;
export type VideoLadder = (typeof VIDEO_LADDERS)[number];

// M22 (VID-02, VID-03): the sealed ticket in a list's address, for a player that sends no session: the student app's, a
// phone's own, and anyone's at a free preview. `video-start` opens a video once, within minutes; `video-media` opens the
// lists of its qualities, as they were cut when it was opened. A preview is nobody's: it has no `learner`.
const learner = z.object({ uid: objectId, sv: z.number().int(), pid: z.uuid() });
export const VideoTicket = z.discriminatedUnion('purpose', [
  z.object({ purpose: z.literal('video-start'), workspaceId: objectId, lessonId: objectId, learner }),
  z.object({
    purpose: z.literal('video-media'),
    workspaceId: objectId,
    lessonId: objectId,
    ladder: z.enum(VIDEO_LADDERS),
    learner: learner.optional(),
  }),
]);
export type VideoTicket = z.infer<typeof VideoTicket>;
