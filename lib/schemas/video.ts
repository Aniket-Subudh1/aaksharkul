// M22 (VID-01): the ways a video is cut into qualities. A package keeps the name of the one it was made by, so a new way
// gets a new name, and what is not made by it yet is made again.
export const VIDEO_LADDERS = ['v1', 'v1hd'] as const;
export type VideoLadder = (typeof VIDEO_LADDERS)[number];
