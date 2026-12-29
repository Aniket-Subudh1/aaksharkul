import { describe, expect, it } from 'vitest';
import {
  dataGbPerHour,
  ladderNow,
  packageArgs,
  packageKeys,
  packagePrefix,
  parseProbe,
  playbacksToStop,
  playlistEntries,
  rewritePlaylist,
  rungKbps,
  rungsFor,
  segmentExpirySec,
  watermarkSpot,
  watermarkText,
} from './video';

describe('the qualities', () => {
  it.each([
    [1920, 1080, [240, 360, 480], [240, 360, 480, 720]],
    [1280, 720, [240, 360, 480], [240, 360, 480, 720]],
    [1080, 1920, [240, 360, 480], [240, 360, 480, 720]],
    [960, 540, [240, 360, 480], [240, 360, 480, 540]],
    [854, 480, [240, 360, 480], [240, 360, 480]],
    [720, 405, [240, 360, 404], [240, 360, 404]],
    [640, 360, [240, 360], [240, 360]],
    [481, 271, [240, 270], [240, 270]],
    [426, 240, [240], [240]],
    [320, 180, [180], [180]],
  ])('%i × %i', (width, height, rungs, withHd) => {
    expect(rungsFor(width, height, 'v1')).toEqual(rungs);
    expect(rungsFor(width, height, 'v1hd')).toEqual(withHd);
  });

  it('has 720p only where it was turned on', () => {
    expect(ladderNow(false)).toBe('v1');
    expect(ladderNow(true)).toBe('v1hd');
  });

  it.each([
    [720, 1336],
    [540, 606],
    [404, 386],
    [270, 186],
    [180, 186],
  ])('a picture %i high is capped as the quality below it', (height, kbps) => {
    expect(rungKbps(height)).toBe(kbps);
  });

  // kbps in all × 3,600 s ÷ 8 bits ÷ 1,000,000: 250, 450, 670, 670 and 1,400 kbps.
  it.each([
    [240, 0.1125],
    [360, 0.2025],
    [480, 0.3015],
    [540, 0.3015],
    [720, 0.63],
  ])('an hour at %ip is at most %d GB', (height, gb) => {
    expect(dataGbPerHour(height)).toBeCloseTo(gb, 10);
  });
});

describe('packageArgs', () => {
  const wide = {
    ...{ input: '/t/original', dir: '/t/hls', rungs: [240, 360, 480, 720] },
    ...{ portrait: false, audio: true, hdr: false },
  };

  it('makes every quality in one pass', () => {
    expect(packageArgs(wide).join(' ')).toBe(
      [
        '-loglevel error -y -i /t/original',
        "-filter_complex [0:v]fps=fps='min(source_fps,30)',scale=-2:720,split=2[v3][n2];[n2]scale=-2:480,split=2[v2][n1];[n1]scale=-2:360,split=2[v1][n0];[n0]scale=-2:240[v0]",
        '-map [v0] -map 0:a:0 -map [v1] -map 0:a:0 -map [v2] -map 0:a:0 -map [v3] -map 0:a:0',
        '-c:v libx264 -preset veryfast -profile:v main -pix_fmt yuv420p -crf 28 -sc_threshold 0 -force_key_frames expr:gte(t,n_forced*6)',
        '-maxrate:v:0 186k -bufsize:v:0 372k -maxrate:v:1 386k -bufsize:v:1 772k -maxrate:v:2 606k -bufsize:v:2 1212k -maxrate:v:3 1336k -bufsize:v:3 2672k',
        '-c:a aac -b:a 64k -ac 1',
        '-f hls -hls_time 6 -hls_playlist_type vod -hls_segment_type fmp4 -hls_flags independent_segments',
        '-hls_fmp4_init_filename init.mp4 -hls_segment_filename /t/hls/%v-%d.m4s -master_pl_name master.m3u8',
        '-var_stream_map v:0,a:0,name:240p v:1,a:1,name:360p v:2,a:2,name:480p v:3,a:3,name:720p /t/hls/%v.m3u8',
      ].join(' '),
    );
  });

  it('keeps the qualities one argument, however many there are', () => {
    expect(packageArgs(wide)).toContain('v:0,a:0,name:240p v:1,a:1,name:360p v:2,a:2,name:480p v:3,a:3,name:720p');
  });

  it('scales a portrait video by its width', () => {
    const args = packageArgs({ ...wide, rungs: [240, 360], portrait: true });
    expect(args).toContain("[0:v]fps=fps='min(source_fps,30)',scale=360:-2,split=2[v1][n0];[n0]scale=240:-2[v0]");
  });

  it('asks a silent video for no sound', () => {
    const args = packageArgs({ ...wide, rungs: [240, 360], audio: false });
    expect(args).not.toContain('0:a:0');
    expect(args).not.toContain('-c:a');
    expect(args).toContain('v:0,name:240p v:1,name:360p');
  });

  it("changes a phone's HDR colours once, after the largest scale, for every quality below it", () => {
    const args = packageArgs({ ...wide, rungs: [240, 360], hdr: true });
    expect(args).toContain(
      "[0:v]fps=fps='min(source_fps,30)',scale=-2:360,zscale=t=linear:npl=203,format=gbrpf32le,zscale=p=bt709,tonemap=tonemap=mobius:param=0.7:peak=5:desat=0,zscale=t=bt709:m=bt709:r=tv,format=yuv420p,split=2[v1][n0];[n0]scale=-2:240[v0]",
    );
  });

  it('does not split for one quality', () => {
    const args = packageArgs({ ...wide, rungs: [180] });
    expect(args).toContain("[0:v]fps=fps='min(source_fps,30)',scale=-2:180[v0]");
    expect(args).toContain('v:0,a:0,name:180p');
  });
});

describe('parseProbe', () => {
  const video = (size: string, colours = 'yuv420p(progressive)') =>
    `  Stream #0:0[0x1](und): Video: h264 (High) (avc1 / 0x31637661), ${colours}, ${size} [SAR 1:1 DAR 16:9], 5652 kb/s, 30 fps, 30 tbr, 15360 tbn (default)`;
  const audio = '  Stream #0:1[0x2](und): Audio: aac (LC) (mp4a / 0x6134706D), 48000 Hz, mono, fltp, 69 kb/s (default)';
  const shown = (size: string) =>
    `[Parsed_showinfo_0 @ 0x106404b20] n:   0 pts:      0 pts_time:0       duration:    512 duration_time:0.0333333 pos:   630124 fmt:yuv420p sar:1/1 s:${size} i:P iskey:0 type:P checksum:19B756DD plane_checksum:[C40B3119 E410B57F AED77036] mean:[126 127 126] stdev:[55.9 79.4 83.8]`;

  it.each([
    [
      'a lecture',
      [video('1920x1080'), audio, shown('1920x1080')],
      { width: 1920, height: 1080, audio: true, hdr: false },
    ],
    [
      'a phone held upright',
      [video('1920x1080'), audio, shown('1080x1920')],
      { width: 1080, height: 1920, audio: true, hdr: false },
    ],
    ['a silent clip', [video('1280x720'), shown('1280x720')], { width: 1280, height: 720, audio: false, hdr: false }],
    ['no picture', [audio], null],
  ])('%s', (_, lines, expected) => {
    expect(parseProbe(lines.join('\n'))).toEqual(expected);
  });

  it.each([
    ['yuv420p10le(tv, bt2020nc/bt2020/arib-std-b67)', true],
    ['yuv420p10le(tv, bt2020nc/bt2020/smpte2084, progressive)', true],
    ['yuv420p10le(bt2020nc/smpte432/smpte2084)', true],
    ['yuv420p(tv, bt709, progressive)', false],
    ['yuv420p10le(tv, bt2020nc/bt2020/bt2020-10)', false],
    ['yuv420p10le(tv, unknown/unknown/arib-std-b67)', false],
  ])('%s is HDR we can convert: %s', (colours, hdr) => {
    expect(parseProbe([video('1920x1080', colours), shown('1920x1080')].join('\n'))?.hdr).toBe(hdr);
  });
});

const MASTER = ['#EXTM3U', '#EXT-X-VERSION:7', '#EXT-X-STREAM-INF:BANDWIDTH=275000', '240p.m3u8', ''].join('\n');
const MEDIA = [
  '#EXTM3U',
  '#EXT-X-MAP:URI="init_1.mp4"',
  '#EXTINF:6.000000,',
  '240p-0.m4s',
  '#EXTINF:6.000000,',
  '240p-1.m4s',
  '#EXTINF:1.500000,',
  '240p-2.m4s',
  '#EXT-X-ENDLIST',
  '',
].join('\n');

describe('playlists', () => {
  it('places every piece in the video', () => {
    expect(playlistEntries(MEDIA)).toEqual([
      { uri: 'init_1.mp4', startSec: 0, endSec: 0 },
      { uri: '240p-0.m4s', startSec: 0, endSec: 6 },
      { uri: '240p-1.m4s', startSec: 6, endSec: 12 },
      { uri: '240p-2.m4s', startSec: 12, endSec: 13.5 },
    ]);
    expect(playlistEntries(MASTER)).toEqual([{ uri: '240p.m3u8', startSec: 0, endSec: 0 }]);
  });

  it('changes the addresses and nothing else', () => {
    expect(rewritePlaylist(MASTER, (uri) => `${uri}?k=T`)).toBe(MASTER.replace('240p.m3u8', '240p.m3u8?k=T'));
    const signed = rewritePlaylist(MEDIA, (uri) => `S/${uri}`);
    expect(signed).toBe(MEDIA.replaceAll('240p-', 'S/240p-').replace('init_1', 'S/init_1'));
    expect(rewritePlaylist(MEDIA.replaceAll('\n', '\r\n'), (uri) => `S/${uri}`)).toBe(signed);
  });

  it('writes an address with a dollar sign as it is', () => {
    expect(rewritePlaylist('#EXT-X-MAP:URI="init.mp4"', () => "https://s/$&$1$'")).toBe(
      `#EXT-X-MAP:URI="https://s/$&$1$'"`,
    );
  });
});

describe('a package', () => {
  it('sits beside its original', () => {
    expect(packagePrefix('w1/lesson-video/o1/u1/abc.mp4', 'v1')).toBe('w1/lesson-video/o1/u1/abc-hls-v1/');
    expect(packagePrefix('w1/lesson-video/o1/u1/abc.mp4', 'v1hd')).toBe('w1/lesson-video/o1/u1/abc-hls-v1hd/');
  });

  it('names each of its files once', () => {
    const rung = { text: '#EXT-X-MAP:URI="init.mp4"\n#EXTINF:6,\n180p-0.m4s\n' };
    expect(packageKeys({ prefix: 'p-hls-v1/', rungs: [rung, rung] })).toEqual([
      'p-hls-v1/init.mp4',
      'p-hls-v1/180p-0.m4s',
    ]);
  });
});

// 600 + start × 4 ÷ 3, at most twelve hours: 594 → 600 + 792; 3,594 → 600 + 4,792; 36,000 → 48,600.
it.each([
  [0, 600],
  [6, 608],
  [594, 1392],
  [3594, 5392],
  [36_000, 43_200],
])('a piece %i s into the video can be fetched for %i s', (start, expiry) => {
  expect(segmentExpirySec(start)).toBe(expiry);
});

describe('playbacksToStop', () => {
  const at = (id: string, startedAt: number, alive = true) => ({ id, startedAt, alive });

  it.each([
    ['the third device stops the first', 2, [at('A', 1000), at('B', 2000), at('C', 3000)], 'C', [], ['A']],
    ['one that went quiet takes no place', 2, [at('A', 1000, false), at('B', 2000), at('C', 3000)], 'C', ['A'], []],
    ['one device at once', 1, [at('A', 1000), at('B', 2000), at('C', 3000)], 'C', [], ['A', 'B']],
    ['alone', 2, [at('A', 1000)], 'A', [], []],
    ['room left', 3, [at('A', 1000), at('B', 2000, false), at('C', 3000), at('D', 4000)], 'D', ['B'], []],
    ['the one starting is never stopped by its own age', 1, [at('A', 1000), at('B', 2000)], 'A', [], ['B']],
  ])('%s', (_, limit, members, current, remove, stop) => {
    expect(playbacksToStop(members, limit, current)).toEqual({ remove, stop });
  });
});

describe('the watermark', () => {
  it.each([
    [{ name: 'Asha Rao', phone: '+919876543210', email: 'asha@example.com' }, 'Asha Rao · +919876543210'],
    [{ name: 'Asha Rao', phone: null, email: 'asha@example.com' }, 'Asha Rao · asha@example.com'],
    [{ name: '  Ravi  ', phone: null, email: 'r@example.com' }, 'Ravi · r@example.com'],
    [{ name: 'x'.repeat(45), email: 'x@example.com' }, `${'x'.repeat(40)}… · x@example.com`],
    [{ name: 'Ravi Kumar', phone: null, email: null, loginId: 'S014' }, 'Ravi Kumar · S014'],
  ])('names the learner: %o', (learner, text) => {
    expect(watermarkText(learner)).toBe(text);
  });

  it.each([
    [0, 0, 12, 14],
    [0, 1, 50, 50],
    [0, 2, 88, 86],
    [5, 0, 88, 50],
    [5, 1, 12, 14],
  ])('from %i, move %i', (seed, tick, x, y) => {
    expect(watermarkSpot(seed, tick)).toEqual({ x, y });
  });

  it('visits all nine places in nine moves', () => {
    const places = Array.from({ length: 9 }, (_, tick) => JSON.stringify(watermarkSpot(0xffffffff, tick)));
    expect(new Set(places).size).toBe(9);
  });
});
