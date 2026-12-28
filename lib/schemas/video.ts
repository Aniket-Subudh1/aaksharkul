import { z } from 'zod';
import { objectId } from '@/lib/schemas/common';

// M22 (VID-01): the ways a video is cut into qualities. A package keeps the name of the one it was made by, so a new way
// gets a new name, and what is not made by it yet is made again.
export const VIDEO_LADDERS = ['v1', 'v1hd'] as const;
export type VideoLadder = (typeof VIDEO_LADDERS)[number];

// M22 (VID-02, VID-03): the sealed ticket in a list's address. `video-start` opens a video once, within minutes, for the
// student app's player; `video-media` opens the lists of its qualities, as they were cut when it was opened. `pid` is a
// learner's playback. `session` is the app's: its player sends none of its own, while a browser does with every list.
const session = z.object({ uid: objectId, sv: z.number().int(), ws: objectId });
export const VideoTicket = z.discriminatedUnion('purpose', [
  z.object({ purpose: z.literal('video-start'), lessonId: objectId, pid: z.uuid(), session }),
  z.object({
    purpose: z.literal('video-media'),
    lessonId: objectId,
    ladder: z.enum(VIDEO_LADDERS),
    pid: z.uuid().optional(),
    session: session.optional(),
  }),
]);
export type VideoTicket = z.infer<typeof VideoTicket>;
