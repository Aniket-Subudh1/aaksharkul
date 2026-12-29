import type { VideoLadder } from '@/lib/schemas/video';

// VID-01 to VID-05: how a lesson's video is cut, how long its links live, which device stops and what the watermark says.

const SEGMENT_SEC = 6;
const AUDIO_KBPS = 64;
const RUNGS: Record<VideoLadder, readonly number[]> = { v1: [240, 360, 480], v1hd: [240, 360, 480, 720] };

// The video caps: 250, 450, 670 and 1,400 kbps in all, less the audio.
const VIDEO_KBPS = [
  { height: 240, kbps: 186 },
  { height: 360, kbps: 386 },
  { height: 480, kbps: 606 },
  { height: 720, kbps: 1336 },
];

const TWELVE_HOURS_SEC = 43_200;

// What new videos are made by: 720p only where the workspace turned it on.
export function ladderNow(hd: boolean): VideoLadder {
  return hd ? 'v1hd' : 'v1';
}

// The qualities by the picture's short side, so a portrait phone video gets the same ones. None is larger than the source,
// and every size is even, as H.264 needs.
export function rungsFor(width: number, height: number, ladder: VideoLadder): number[] {
  const shortSide = 2 * Math.floor(Math.min(width, height) / 2);
  return [...new Set(RUNGS[ladder].map((rung) => Math.min(rung, shortSide)))];
}

export function rungKbps(height: number): number {
  return VIDEO_KBPS.findLast((rung) => rung.height <= height)?.kbps ?? VIDEO_KBPS[0].kbps;
}

// At most: the caps with the audio. A lecture's slides stay well below.
export function dataGbPerHour(height: number): number {
  return ((rungKbps(height) + AUDIO_KBPS) * 3600) / 8 / 1_000_000;
}

// M22b: many phones record for bright screens only (HDR), and a player that does not know that shows it pale. This makes
// the colours those of any other video: up to 150 candelas exactly, white paper (203) at 238 of 255, and what is brighter
// presses together above it instead of being cut off. It is made to come after a scale, as it is heavy work for each point.
export const PLAIN_COLOURS = [
  'zscale=t=linear:npl=203',
  'format=gbrpf32le',
  'zscale=p=bt709',
  'tonemap=tonemap=mobius:param=0.7:peak=5:desat=0',
  'zscale=t=bt709:m=bt709:r=tv',
  'format=yuv420p',
].join(',');

type PackageInput = {
  input: string;
  dir: string;
  rungs: number[];
  portrait: boolean;
  audio: boolean;
  hdr: boolean;
};

// One pass reads the original once, and each quality is shrunk from the one above it, which is less work than from the
// original. A key picture starts each piece, at the same places in every quality, so a change of quality lands cleanly;
// more of them would cost the low qualities their sharpness. The lists name a piece by its file alone, so every piece is
// in one folder and has its quality in its name.
export function packageArgs({ input, dir, rungs, portrait, audio, hdr }: PackageInput): string[] {
  const top = rungs.length - 1;
  const filter = rungs
    .map((rung, i) => {
      const from = i === top ? "[0:v]fps=fps='min(source_fps,30)'," : `[n${i}]`;
      const colours = hdr && i === top ? `,${PLAIN_COLOURS}` : '';
      const to = i === 0 ? '[v0]' : `,split=2[v${i}][n${i - 1}]`;
      return `${from}scale=${portrait ? `${rung}:-2` : `-2:${rung}`}${colours}${to}`;
    })
    .reverse()
    .join(';');
  return [
    ...['-loglevel', 'error', '-y', '-i', input, '-filter_complex', filter],
    ...rungs.flatMap((_, i) => ['-map', `[v${i}]`, ...(audio ? ['-map', '0:a:0'] : [])]),
    ...['-c:v', 'libx264', '-preset', 'veryfast', '-profile:v', 'main', '-pix_fmt', 'yuv420p', '-crf', '28'],
    ...['-sc_threshold', '0', '-force_key_frames', `expr:gte(t,n_forced*${SEGMENT_SEC})`],
    ...rungs.flatMap((rung, i) => [
      `-maxrate:v:${i}`,
      `${rungKbps(rung)}k`,
      `-bufsize:v:${i}`,
      `${2 * rungKbps(rung)}k`,
    ]),
    ...(audio ? ['-c:a', 'aac', '-b:a', `${AUDIO_KBPS}k`, '-ac', '1'] : []),
    ...['-f', 'hls', '-hls_time', String(SEGMENT_SEC), '-hls_playlist_type', 'vod'],
    ...['-hls_segment_type', 'fmp4', '-hls_flags', 'independent_segments', '-hls_fmp4_init_filename', 'init.mp4'],
    ...['-hls_segment_filename', `${dir}/%v-%d.m4s`, '-master_pl_name', 'master.m3u8', '-var_stream_map'],
    rungs.map((rung, i) => `v:${i},${audio ? `a:${i},` : ''}name:${rung}p`).join(' '),
    `${dir}/%v.m3u8`,
  ];
}

type Probe = { width: number; height: number; audio: boolean; hdr: boolean };

// What the video tool prints while it makes the thumbnail: the picture's size as shown, after a phone's rotation, whether
// there is sound, and whether its colours are a phone's HDR, Apple's kind (HLG) or Samsung's (PQ). One that names its
// colours only in part cannot be converted, and stays as it is.
export function parseProbe(stderr: string): Probe | null {
  const size = /Parsed_showinfo.* s:(\d+)x(\d+)/.exec(stderr);
  if (!size) return null;
  return {
    width: Number(size[1]),
    height: Number(size[2]),
    audio: /Stream #0:\d+.*: Audio:/.test(stderr),
    hdr: /Stream #0:\d+.*: Video:.*bt2020nc\/(bt2020|smpte432)\/(arib-std-b67|smpte2084)/.test(stderr),
  };
}

const MAP_URI = /^(#EXT-X-MAP:URI=")([^"]+)"/;

type PlaylistEntry = { uri: string; startSec: number; endSec: number };

// Every address a playlist names, with its place in the video. The file that opens a quality counts from the start.
export function playlistEntries(text: string): PlaylistEntry[] {
  const entries: PlaylistEntry[] = [];
  let at = 0;
  let length = 0;
  for (const line of text.split(/\r?\n/)) {
    const map = MAP_URI.exec(line);
    if (map) entries.push({ uri: map[2], startSec: 0, endSec: 0 });
    else if (line.startsWith('#EXTINF:')) length = Number.parseFloat(line.slice('#EXTINF:'.length));
    else if (line && !line.startsWith('#')) {
      entries.push({ uri: line, startSec: at, endSec: at + length });
      at += length;
      length = 0;
    }
  }
  return entries;
}

export function rewritePlaylist(text: string, map: (uri: string) => string): string {
  return text
    .split(/\r?\n/)
    .map((line) => {
      if (line && !line.startsWith('#')) return map(line);
      return line.replace(MAP_URI, (_, before: string, uri: string) => `${before}${map(uri)}"`);
    })
    .join('\n');
}

// A package sits beside its original.
export function packagePrefix(fileKey: string, ladder: VideoLadder): string {
  return fileKey.replace(/\.[a-z\d]+$/i, `-hls-${ladder}/`);
}

export function packageKeys({ prefix, rungs }: { prefix: string; rungs: { text: string }[] }): string[] {
  return [...new Set(rungs.flatMap(({ text }) => playlistEntries(text).map(({ uri }) => prefix + uri)))];
}

// Ten minutes for the first piece; a later one until it is reached at the slowest speed, 0.75, and ten minutes more.
export function segmentExpirySec(startSec: number): number {
  return Math.min(TWELVE_HOURS_SEC, 600 + Math.ceil((startSec * 4) / 3));
}

type Playback = { id: string; startedAt: number; alive: boolean };

// The device that pressed Play last always plays; with it, the newest others up to the limit.
export function playbacksToStop(members: Playback[], limit: number, current: string) {
  const others = members.filter(({ id }) => id !== current);
  const newestFirst = others.filter(({ alive }) => alive).sort((a, b) => b.startedAt - a.startedAt);
  return {
    remove: others.filter(({ alive }) => !alive).map(({ id }) => id),
    stop: newestFirst
      .slice(limit - 1)
      .map(({ id }) => id)
      .reverse(),
  };
}

type Watched = { name: string; phone?: string | null; email?: string | null; loginId?: string | null };

export function watermarkText({ name, phone, email, loginId }: Watched): string {
  const trimmed = name.trim();
  const shown = trimmed.length > 40 ? `${trimmed.slice(0, 40)}…` : trimmed;
  return [shown, phone || email || loginId].filter(Boolean).join(' · ');
}

// Nine places on the picture, in per cent. A step of four visits each of them once in nine moves.
export function watermarkSpot(seed: number, tick: number): { x: number; y: number } {
  const place = (seed + 4 * tick) % 9;
  return { x: [12, 50, 88][place % 3], y: [14, 50, 86][Math.floor(place / 3)] };
}
