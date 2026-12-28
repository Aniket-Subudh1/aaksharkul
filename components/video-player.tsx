'use client';

import {
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ComponentProps,
  type KeyboardEvent,
  type MouseEvent,
  type PointerEvent,
  type ReactNode,
} from 'react';
import {
  ArrowClockwiseIcon,
  BrowserIcon,
  CaretLeftIcon,
  CaretRightIcon,
  CheckIcon,
  CircleNotchIcon,
  ClockClockwiseIcon,
  ClockCounterClockwiseIcon,
  CornersInIcon,
  CornersOutIcon,
  DevicesIcon,
  GaugeIcon,
  GearSixIcon,
  PauseIcon,
  PictureInPictureIcon,
  PlayIcon,
  SlidersHorizontalIcon,
  SpeakerHighIcon,
  SpeakerLowIcon,
  SpeakerSlashIcon,
  WifiSlashIcon,
} from '@phosphor-icons/react';
import type Hls from 'hls.js';
import type { LoadPolicy } from 'hls.js';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { cn } from '@/lib/cn';
import { mergeRanges, type Range } from '@/lib/domain/ranges';
import { dataGbPerHour, watermarkSpot } from '@/lib/domain/video';

type Flash = { id: number; side: 'left' | 'center' | 'right'; icon: ReactNode; text?: string };
// Where a source that is being loaded goes on from.
type Place = { at: number; play: boolean };
type Trouble = 'connection' | 'device' | 'browser';

const STORED = 'lms-video-quality';
const STORED_SPEED = 'lms-video-speed';
const STORED_VOLUME = 'lms-video-volume';
const PHONE = '(max-width: 767px)';
// The sharpest picture a phone gets unless its owner asks for more.
const PHONE_HEIGHT = 480;
const BEAT_MS = 30_000;
// Progress is saved with the first beat and every fourth from there: after 30 s, then every 2 minutes.
const BEATS_A_SAVE = 4;
const RECOVER_MS = 60_000;
// At most this much is loaded ahead: more would be paid for in mobile data by whoever stops watching.
const AHEAD_SEC = 60;
const WATERMARK_MS = 10_000;
const HIDE_MS = 2_800;
const DOUBLE_TAP_MS = 300;
const SKIP_SEC = 10;
const SPEEDS = [0.75, 1, 1.25, 1.5, 1.75, 2];

const speedName = (speed: number) => (speed === 1 ? 'Normal' : `${speed}×`);
const noSubscription = () => () => {};

function read(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    // Storage can be blocked (private mode); the default applies.
    return null;
  }
}

function remember(key: string, value: string) {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // Storage can be blocked (private mode); the choice lasts for this page.
  }
}

// `480p`, or `auto`, which anything else reads as.
function storedQuality(): number | null {
  const height = /^(\d+)p$/.exec(read(STORED) ?? '')?.[1];
  return height ? Number(height) : null;
}

// Qualities go by the picture's short side, so a portrait video has the same ones, and from low to high.
const heightOf = ({ width, height }: { width: number; height: number }) => Math.min(width, height);
const nearest = (heights: number[], wanted: number) => heights.findLast((height) => height <= wanted) ?? heights[0];

function clock(seconds: number): string {
  const total = Math.max(0, Math.floor(seconds));
  const pad = (n: number) => String(n).padStart(2, '0');
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  return hours > 0 ? `${hours}:${pad(minutes)}:${pad(total % 60)}` : `${minutes}:${pad(total % 60)}`;
}

function bufferedEnd(node: HTMLVideoElement): number {
  for (let i = 0; i < node.buffered.length; i++) {
    if (node.buffered.start(i) <= node.currentTime && node.currentTime <= node.buffered.end(i)) {
      return node.buffered.end(i);
    }
  }
  return 0;
}

// A slider that a finger or a mouse can drag anywhere along (a native range only follows its thumb on an iPhone), over a
// real range input for the keyboard and screen readers.
function Slider({
  label,
  value,
  max,
  step,
  text,
  buffered = 0,
  tip,
  onDrag,
  onDone,
  className,
}: {
  label: string;
  value: number;
  max: number;
  step: number;
  text: string;
  buffered?: number;
  tip?: (value: number) => string;
  onDrag?: (value: number) => void;
  onDone: (value: number) => void;
  className?: string;
}) {
  const [hover, setHover] = useState<number | null>(null);
  const share = (n: number) => (max > 0 ? Math.min(100, (100 * n) / max) : 0);
  const at = (event: PointerEvent<HTMLDivElement>) => {
    const { left, width } = event.currentTarget.getBoundingClientRect();
    return max * Math.min(1, Math.max(0, (event.clientX - left) / width));
  };
  return (
    <div
      className={cn(
        'group/slider relative flex h-5 cursor-pointer touch-none items-center pointer-coarse:h-11 pointer-coarse:items-end pointer-coarse:pb-1',
        className,
      )}
      onPointerDown={(event) => {
        if (max <= 0) return;
        event.currentTarget.setPointerCapture(event.pointerId);
        (onDrag ?? onDone)(at(event));
      }}
      onPointerMove={(event) => {
        const position = at(event);
        setHover(event.pointerType === 'mouse' || event.buttons > 0 ? position : null);
        if (event.currentTarget.hasPointerCapture(event.pointerId)) (onDrag ?? onDone)(position);
      }}
      onPointerUp={(event) => {
        if (!event.currentTarget.hasPointerCapture(event.pointerId)) return;
        onDone(at(event));
        if (event.pointerType !== 'mouse') setHover(null);
      }}
      onPointerLeave={() => setHover(null)}
    >
      <input
        type="range"
        aria-label={label}
        aria-valuetext={text}
        min={0}
        max={max || 1}
        step={step}
        value={value}
        disabled={max <= 0}
        onChange={(event) => onDone(Number(event.target.value))}
        className="peer sr-only"
      />
      <span className="relative h-1 w-full rounded-full bg-white/25 ring-offset-1 ring-offset-black transition-[height] duration-100 group-hover/slider:h-1.5 peer-focus-visible:ring-2 peer-focus-visible:ring-white">
        <span className="absolute inset-y-0 left-0 rounded-full bg-white/35" style={{ width: `${share(buffered)}%` }} />
        <span className="bg-brand absolute inset-y-0 left-0 rounded-full" style={{ width: `${share(value)}%` }} />
        <span
          className="bg-brand absolute top-1/2 size-3 -translate-x-1/2 -translate-y-1/2 rounded-full"
          style={{ left: `${share(value)}%` }}
        />
      </span>
      {tip && hover !== null && (
        <span
          className="absolute bottom-full mb-1 -translate-x-1/2 rounded bg-black/85 px-1.5 py-0.5 text-xs font-medium text-white tabular-nums"
          style={{ left: `clamp(1.5rem, ${share(hover)}%, calc(100% - 1.5rem))` }}
        >
          {tip(hover)}
        </span>
      )}
    </div>
  );
}

function Control({
  label,
  active,
  className,
  ...props
}: ComponentProps<'button'> & { label: string; active?: boolean }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      className={cn(
        'grid size-9 shrink-0 place-items-center rounded-md text-white transition-colors outline-none hover:bg-white/15 focus-visible:ring-2 focus-visible:ring-white disabled:opacity-40 pointer-coarse:size-11 [&_svg]:size-5',
        active && 'bg-white/20',
        className,
      )}
      {...props}
    />
  );
}

const ROW = 'h-10 gap-2.5 rounded-[0.625rem] px-2.5 font-medium focus:bg-white/10 focus:text-white pointer-coarse:h-11';
const ASIDE = 'ml-auto flex items-center gap-1 text-[0.8125rem] font-normal whitespace-nowrap text-white/65';
const focusOnce = (node: HTMLElement | null) => node?.focus();

// One of the menu's lists, in place of the menu itself, with the way back above it.
function Choices({
  name,
  hint,
  options,
  onBack,
}: {
  name: string;
  hint?: string;
  options: { label: string; hint?: string; chosen: boolean; choose: () => void }[];
  onBack: () => void;
}) {
  return (
    <>
      <DropdownMenuItem
        className={cn(ROW, 'font-semibold')}
        onSelect={(event) => {
          event.preventDefault();
          onBack();
        }}
      >
        <CaretLeftIcon weight="bold" className="size-4 text-white" />
        <span className="sr-only">Back from</span> {name}
        {hint && <span className={ASIDE}>{hint}</span>}
      </DropdownMenuItem>
      <DropdownMenuSeparator className="mx-0 bg-white/12" />
      <DropdownMenuGroup aria-label={name}>
        {options.map((option) => (
          <DropdownMenuItem
            key={option.label}
            ref={option.chosen ? focusOnce : undefined}
            role="menuitemradio"
            aria-checked={option.chosen}
            className={ROW}
            onSelect={option.choose}
          >
            <CheckIcon weight="bold" className={cn('text-brand size-4.5', !option.chosen && 'invisible')} />
            {option.label}
            {option.hint && <span className={ASIDE}>{option.hint}</span>}
          </DropdownMenuItem>
        ))}
      </DropdownMenuGroup>
    </>
  );
}

// What stands over the picture instead of playing it. Whoever shows it blurs the picture behind.
export function VideoNotice({
  icon,
  title,
  text,
  children,
}: {
  icon: ReactNode;
  title: string;
  text: string;
  // The one button that goes on from here.
  children?: ReactNode;
}) {
  return (
    <div className="absolute inset-0 grid place-content-center justify-items-center gap-1.5 bg-[rgb(20_16_13/0.76)] px-4 py-3 text-center text-white [&>svg]:mb-0.5 [&>svg]:size-7 [&>svg]:text-[#ffb27c]">
      {icon}
      <p className="leading-snug font-semibold tracking-[-0.01em]">{title}</p>
      <p className="max-w-100 text-[0.8125rem] leading-snug text-balance text-white/80">{text}</p>
      {children}
    </div>
  );
}

const TROUBLES: Record<Trouble, { icon: ReactNode; title: string; text: string }> = {
  connection: {
    icon: <WifiSlashIcon />,
    title: 'This video could not be played',
    text: 'Check your connection, then try again.',
  },
  device: { icon: <DevicesIcon />, title: 'Playing on another device', text: '' },
  browser: {
    icon: <BrowserIcon />,
    title: 'This browser cannot play this video',
    text: 'Update it, or open the lesson in Chrome.',
  },
};

const OUTLINE = [1, -1].flatMap((n) => [`${n}px 0 rgb(0 0 0 / 0.42)`, `0 ${n}px rgb(0 0 0 / 0.42)`]).join(', ');

// M22 (VID-04): whose account this is, never long in one place. The places are on the picture itself, whose `shape` is
// its width by its height, and not on the black around it, which a recording could be cut to leave out.
function Watermark({ text, seed, shape }: { text: string; seed: number; shape: number }) {
  const [tick, setTick] = useState(0);
  useEffect(() => {
    const timer = window.setInterval(() => setTick((n) => n + 1), WATERMARK_MS);
    return () => window.clearInterval(timer);
  }, []);
  const { x, y } = watermarkSpot(seed, tick);
  const across = x < 50 ? 0 : x > 50 ? -100 : -50;
  return (
    <div
      aria-hidden="true"
      className="[container-type:size] pointer-events-none absolute inset-0 grid place-items-center select-none"
    >
      <div className="relative" style={{ aspectRatio: shape, width: `min(100cqw, ${shape} * 100cqh)` }}>
        <span
          key={tick}
          data-slot="watermark"
          style={{ left: `${x}%`, top: `${y}%`, transform: `translate(${across}%, -50%)`, textShadow: OUTLINE }}
          className="motion-safe:animate-in motion-safe:fade-in-0 absolute w-max max-w-[76%] text-center text-[clamp(12px,2.4cqw,20px)] leading-tight font-semibold wrap-anywhere text-white/78 duration-150"
        >
          {text}
        </span>
      </div>
    </div>
  );
}

// The video player: the browser's own <video> under our controls (mock-up A, 5 Nov 2026; the menu and the notices, 28
// Dec 2026). `src` is a plain file, as a class's recording is, or a lesson's list of qualities (`.m3u8`), which `hls.js`
// plays piece by piece as the connection allows. The library, the lists and the pieces load at the first Play, not before.
//
// With a `lessonId` a learner watches. The seconds actually played are saved (a seek starts a new interval, so skipping
// ahead is never counted), and every half minute the server hears that this device still plays, and says when another
// took its place (VID-05).
export function VideoPlayer({
  lessonId,
  src,
  poster,
  title,
  unit,
  durationSec,
  heights = [],
  watermark,
  devicesAtOnce = 1,
}: {
  lessonId?: string;
  src: string;
  // The lesson's thumbnail, shown before playback starts (M03b).
  poster?: string;
  // Named over the picture in full screen, where the page's own heading is out of sight, and where it is in the course.
  title?: string;
  unit?: string;
  // Known before anything loads: the length, and the qualities from low to high.
  durationSec?: number | null;
  heights?: number[];
  watermark?: string | null;
  // Said when another device took this one's place.
  devicesAtOnce?: number;
}) {
  const streamed = src.endsWith('.m3u8');
  const video = useRef<HTMLVideoElement>(null);
  const hls = useRef<Hls | null>(null);
  const loads = useRef(0);
  const pending = useRef<Range[]>([]);
  const start = useRef<number | null>(null);
  const last = useRef(0);
  const resume = useRef<Place | null>(null);
  const recovered = useRef(false);
  const beats = useRef(0);
  const wanted = useRef<number | null>(null);
  const wantsPlay = useRef(false);
  const hideTimer = useRef<number | undefined>(undefined);
  const lastTap = useRef(-DOUBLE_TAP_MS);
  const flashes = useRef(0);
  const canMiniWindow = useSyncExternalStore(
    noSubscription,
    () => document.pictureInPictureEnabled === true,
    () => false,
  );
  // The player's own box, which goes full screen, and holds the menu then.
  const [box, setBox] = useState<HTMLDivElement | null>(null);
  // Names this playback to the server, from the first Play on.
  const [playback, setPlayback] = useState<string | null>(null);
  const [rungs, setRungs] = useState(heights);
  const [choice, setChoice] = useState<number | null>(null);
  const [playing, setPlaying] = useState<number | null>(null);
  const [shape, setShape] = useState(16 / 9);
  const [fresh, setFresh] = useState(0);
  const [trouble, setTrouble] = useState<Trouble | null>(null);
  const [paused, setPaused] = useState(true);
  const [ended, setEnded] = useState(false);
  const [waiting, setWaiting] = useState(false);
  const [time, setTime] = useState(0);
  const [length, setLength] = useState(durationSec ?? 0);
  const [buffered, setBuffered] = useState(0);
  const [speed, setSpeed] = useState(1);
  const [volume, setVolume] = useState(1);
  const [muted, setMuted] = useState(false);
  const [dragging, setDragging] = useState<number | null>(null);
  const [awake, setAwake] = useState(true);
  const [menu, setMenu] = useState(false);
  const [list, setList] = useState<'all' | 'speed' | 'quality'>('all');
  const [touch, setTouch] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  // An iPhone has full screen only for the video itself, which would leave the watermark behind: there the box fills the
  // window instead, above the whole page.
  const [filled, setFilled] = useState(false);
  const [flash, setFlash] = useState<Flash | null>(null);
  const full = fullscreen || filled;
  const shown = paused || awake || menu || dragging !== null;
  const silent = muted || volume === 0;
  const chosen = choice !== null && rungs.length > 0 ? nearest(rungs, choice) : null;
  const picks = rungs.length > 1;

  const close = () => {
    if (lessonId && start.current !== null && last.current > start.current) {
      pending.current.push([start.current, last.current]);
    }
    start.current = null;
  };
  const flush = () => {
    const running = start.current !== null;
    close();
    if (running) start.current = last.current;
    const ranges = pending.current;
    if (ranges.length === 0) return;
    pending.current = [];
    // What the server did not take goes with the next one.
    const keep = () => {
      pending.current = mergeRanges(ranges, pending.current, Infinity).ranges;
    };
    fetch('/api/beacon', {
      method: 'POST',
      body: JSON.stringify({ kind: 'video', lessonId, ranges }),
      keepalive: true,
    }).then((answer) => {
      if (answer.status === 429 || answer.status >= 500) keep();
    }, keep);
  };
  const flushLater = useEffectEvent(flush);

  // Nothing more is loaded, and what has loaded goes, with the events the browser had yet to tell of.
  const unload = () => {
    loads.current += 1;
    resume.current = null;
    video.current?.pause();
    flush();
    hls.current?.destroy();
    hls.current = null;
    wantsPlay.current = false;
    setPaused(true);
    setWaiting(false);
  };

  const stop = (why: Trouble) => {
    unload();
    setFilled(false);
    setTrouble(why);
  };

  // The lists and the pieces of a lesson's video, by the browser's Media Source where it has one: every quality, one
  // changed for another as the connection does. An iPhone older than iOS 17.1 plays the list by itself, in a quality of
  // its own choosing.
  async function stream(node: HTMLVideoElement, id: string) {
    const turn = (loads.current += 1);
    const address = `${src}?p=${id}`;
    const Player = await import('hls.js/light').then(
      (found) => found.default,
      () => null,
    );
    if (turn !== loads.current) return;
    if (!Player) return stop('connection');
    if (!Player.isSupported()) {
      if (!node.canPlayType('application/vnd.apple.mpegurl')) return stop('browser');
      setRungs([]);
      node.src = address;
      return;
    }
    const phone = window.matchMedia(PHONE).matches;
    // `hls.js` gives up at once when no answer comes. A connection that drops while the video plays is asked again for
    // about two minutes, and what has loaded plays on; one that never brought a picture, for a few seconds.
    const patient = ({ default: policy }: LoadPolicy): LoadPolicy => ({
      default: {
        ...policy,
        errorRetry: {
          get maxNumRetry() {
            return node.readyState > HTMLMediaElement.HAVE_METADATA ? 20 : 3;
          },
          retryDelayMs: 1000,
          maxRetryDelayMs: 8000,
          shouldRetry: (retry, count, _late, answer, again) =>
            again || (answer?.code === 0 && count < (retry?.maxNumRetry ?? 0)),
        },
      },
    });
    const player = new Player({
      startPosition: resume.current?.at ?? -1,
      capLevelToPlayerSize: !phone,
      maxMaxBufferLength: AHEAD_SEC,
      fragLoadPolicy: patient(Player.DefaultConfig.fragLoadPolicy),
      playlistLoadPolicy: patient(Player.DefaultConfig.playlistLoadPolicy),
    });
    hls.current = player;
    player.on(Player.Events.MANIFEST_PARSED, () => {
      const found = player.levels.map(heightOf);
      setRungs(found);
      if (wanted.current !== null) player.loadLevel = found.indexOf(nearest(found, wanted.current));
      else if (phone) player.startLevel = 0;
      if (phone) player.autoLevelCapping = found.findLastIndex((height) => height <= PHONE_HEIGHT);
    });
    player.on(Player.Events.LEVEL_SWITCHED, (_, { level }) => setPlaying(heightOf(player.levels[level])));
    player.on(Player.Events.ERROR, (_, { fatal, details, response }) => {
      const code = response?.code ?? 0;
      // The list of qualities is refused only to a device whose place another one took; the rest, when links end.
      if (code === 403 && details === Player.ErrorDetails.MANIFEST_LOAD_ERROR) stop('device');
      else if (fatal || (code >= 400 && code < 500)) recover(node, id);
    });
    player.loadSource(address);
    player.attachMedia(node);
  }

  // Loads the video from a place in it. A stream has the playback's id, a plain file none.
  function begin(node: HTMLVideoElement, id: string | null, place: Place) {
    flush();
    hls.current?.destroy();
    hls.current = null;
    resume.current = place;
    setTrouble(null);
    setWaiting(true);
    setPlayback(id);
    if (id === null) setFresh((n) => n + 1);
    else void stream(node, id);
  }

  // The links behind a video end, a file's after ten minutes and a piece's a little after its turn, so a later seek or a
  // new connection can fail. New ones are asked for, which checks access again, and it goes on from the same place; but
  // once a minute at most, and never for a file the browser cannot read.
  function recover(node: HTMLVideoElement, id: string | null) {
    const unreadable = id === null && node.error?.code === MediaError.MEDIA_ERR_DECODE;
    if (unreadable || recovered.current) {
      stop('connection');
      return;
    }
    recovered.current = true;
    window.setTimeout(() => {
      recovered.current = false;
    }, RECOVER_MS);
    // A source that failed while loading (its clock reads 0) keeps the place it was meant to go on from. Otherwise, not
    // node.paused: the browser sets that before this event, and its pause event comes after.
    begin(node, id, resume.current ?? { at: node.currentTime, play: wantsPlay.current });
  }

  // Whatever happened before hydration fired no events: a file that failed, and metadata already read.
  const catchUp = useEffectEvent((node: HTMLVideoElement) => {
    if (node.error) recover(node, null);
    if (node.readyState >= HTMLMediaElement.HAVE_METADATA) setLength(node.duration);
    setSpeed(node.playbackRate);
    setVolume(node.volume);
    wanted.current = storedQuality();
    setChoice(wanted.current);
  });

  useEffect(() => {
    const node = video.current;
    if (!node) return;
    const savedSpeed = Number(read(STORED_SPEED));
    if (SPEEDS.includes(savedSpeed)) {
      node.defaultPlaybackRate = savedSpeed;
      node.playbackRate = savedSpeed;
    }
    const savedVolume = read(STORED_VOLUME);
    if (savedVolume !== null && Number(savedVolume) >= 0 && Number(savedVolume) <= 1) {
      node.volume = Number(savedVolume);
    }
    catchUp(node);
  }, []);

  const beat = useEffectEvent(async () => {
    if (!lessonId || !playback || video.current?.paused !== false) return;
    beats.current += 1;
    if (beats.current % BEATS_A_SAVE === 1) flush();
    // Out of reach: what has loaded plays on, and the next beat asks again.
    const answer = await fetch(`/api/video/playing?p=${playback}`, { method: 'POST' }).catch(() => null);
    const said: unknown = answer?.ok ? await answer.json() : null;
    if (said instanceof Object && 'playback' in said && said.playback === 'stopped') stop('device');
  });

  // Next keeps a page that was left, hidden, for the way back: the video stops there, and its next Play starts anew.
  const leave = useEffectEvent(() => {
    window.clearTimeout(hideTimer.current);
    unload();
    setPlayback(null);
  });

  useEffect(() => {
    const timer = window.setInterval(beat, BEAT_MS);
    const hidden = () => document.visibilityState === 'hidden' && flushLater();
    window.addEventListener('pagehide', flushLater);
    document.addEventListener('visibilitychange', hidden);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('pagehide', flushLater);
      document.removeEventListener('visibilitychange', hidden);
      leave();
    };
  }, []);

  useEffect(() => {
    const changed = () => setFullscreen(document.fullscreenElement !== null && document.fullscreenElement === box);
    document.addEventListener('fullscreenchange', changed);
    return () => document.removeEventListener('fullscreenchange', changed);
  }, [box]);

  // As a popover the box is above everything, whatever holds it, a window of ours included.
  useLayoutEffect(() => {
    if (filled) box?.showPopover();
  }, [box, filled]);

  const wake = () => {
    setAwake(true);
    window.clearTimeout(hideTimer.current);
    hideTimer.current = window.setTimeout(() => setAwake(false), HIDE_MS);
  };

  const show = (side: Flash['side'], icon: ReactNode, text?: string) => {
    flashes.current += 1;
    setFlash({ id: flashes.current, side, icon, text });
  };

  const play = (node: HTMLVideoElement) => {
    // Asked before a stream has anything to play, it waits for it: a phone allows sound only from a press. Refused, the
    // big play button shows again, which is the way to ask; one cut short by a new source is asked for again by it.
    node.play().catch(() => {
      if (!resume.current) setPaused(node.paused);
    });
  };

  // A button that goes away once it is pressed leaves its place to the player, whose keys then work.
  const settle = () => box?.focus({ preventScroll: true });

  // The first Play of a stream, and every start after it stopped.
  const playAnew = (id: string | null) => {
    const node = video.current;
    if (!node) return;
    recovered.current = false;
    begin(node, id, { at: time, play: true });
    play(node);
    wake();
  };

  const toggle = () => {
    const node = video.current;
    if (!node) return;
    if (node.paused || node.ended) {
      if (streamed && playback === null) playAnew(crypto.randomUUID());
      else {
        if (resume.current) resume.current.play = true;
        play(node);
      }
      show('center', <PlayIcon weight="fill" />);
    } else {
      if (resume.current) resume.current.play = false;
      node.pause();
      show('center', <PauseIcon weight="fill" />);
    }
    wake();
  };

  const seekTo = (seconds: number) => {
    const node = video.current;
    setDragging(null);
    if (!node) return;
    node.currentTime = seconds;
    if (resume.current) resume.current.at = seconds;
    setTime(seconds);
    wake();
  };

  const seekBy = (delta: number) => {
    if (length <= 0) return;
    const from = video.current?.readyState ? video.current.currentTime : time;
    seekTo(Math.min(length, Math.max(0, from + delta)));
    show(
      delta < 0 ? 'left' : 'right',
      delta < 0 ? <ClockCounterClockwiseIcon /> : <ClockClockwiseIcon />,
      `${SKIP_SEC} s`,
    );
  };

  const changeVolume = (level: number) => {
    const node = video.current;
    if (!node) return;
    node.volume = level;
    node.muted = level === 0;
    remember(STORED_VOLUME, String(level));
    wake();
  };

  const toggleMute = () => {
    const node = video.current;
    if (!node) return;
    node.muted = !node.muted;
    if (!node.muted && node.volume === 0) node.volume = 1;
    wake();
  };

  const changeSpeed = (next: number) => {
    const node = video.current;
    if (!node) return;
    // The default survives a new source (links asked for again); the rate itself does not.
    node.defaultPlaybackRate = next;
    node.playbackRate = next;
    remember(STORED_SPEED, String(next));
    wake();
  };

  // From the next piece on, so nothing stops meanwhile. Null leaves it to the connection.
  const changeQuality = (height: number | null) => {
    wanted.current = height;
    setChoice(height);
    remember(STORED, height === null ? 'auto' : `${height}p`);
    const player = hls.current;
    if (player && player.levels.length > 0) {
      player.nextLevel = height === null ? -1 : player.levels.findIndex((level) => heightOf(level) === height);
    }
    wake();
  };

  const toggleFullscreen = () => {
    if (!box) return;
    if (document.fullscreenElement) {
      void document.exitFullscreen();
    } else if (document.fullscreenEnabled) {
      // A phone turns sideways where the browser lets it; refused, the video still fills the screen it has.
      void box
        .requestFullscreen()
        .then(() => (touch ? screen.orientation.lock?.('landscape') : undefined))
        .catch(() => undefined);
    } else {
      setFilled(!filled);
    }
    wake();
  };

  const toggleMiniWindow = () => {
    const node = video.current;
    if (!node) return;
    void (document.pictureInPictureElement === node ? document.exitPictureInPicture() : node.requestPictureInPicture());
    wake();
  };

  const onStageClick = (event: MouseEvent<HTMLDivElement>) => {
    if (!touch) {
      toggle();
      return;
    }
    // A finger: one tap shows or hides the controls (or plays, if paused); two on either side skip, as on YouTube.
    const { left, width } = event.currentTarget.getBoundingClientRect();
    const across = (event.clientX - left) / width;
    const twice = event.timeStamp - lastTap.current < DOUBLE_TAP_MS;
    lastTap.current = event.timeStamp;
    if (twice && (across < 1 / 3 || across > 2 / 3)) {
      seekBy(across < 1 / 3 ? -SKIP_SEC : SKIP_SEC);
    } else if (paused) {
      toggle();
    } else if (shown) {
      setAwake(false);
    } else {
      wake();
    }
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    // The menu has keys of its own (the one that closes it included), and a notice only its button.
    if (event.ctrlKey || event.metaKey || event.altKey || event.defaultPrevented || menu || trouble) return;
    const onButton = event.target instanceof HTMLButtonElement;
    const onSlider = event.target instanceof HTMLInputElement;
    const node = video.current;
    const actions: Record<string, (() => void) | undefined> = {
      // On a button Space presses that button, and on a slider the arrows move it.
      ' ': onButton ? undefined : toggle,
      k: toggle,
      j: () => seekBy(-SKIP_SEC),
      l: () => seekBy(SKIP_SEC),
      ArrowLeft: onSlider ? undefined : () => seekBy(-SKIP_SEC),
      ArrowRight: onSlider ? undefined : () => seekBy(SKIP_SEC),
      ArrowUp: onSlider || !node ? undefined : () => changeVolume(Math.min(1, node.volume + 0.1)),
      ArrowDown: onSlider || !node ? undefined : () => changeVolume(Math.max(0, node.volume - 0.1)),
      m: toggleMute,
      f: toggleFullscreen,
      Escape: filled ? () => setFilled(false) : undefined,
    };
    const action = actions[event.key];
    if (!action) return;
    event.preventDefault();
    action();
  };

  const position = Math.min(dragging ?? time, length);
  const auto = playing ? `Auto (${playing}p)` : 'Auto';
  const devices = `${devicesAtOnce} ${devicesAtOnce === 1 ? 'device' : 'devices'}`;
  return (
    <div
      ref={setBox}
      role="group"
      aria-label={title ? `Video: ${title}` : 'Video'}
      tabIndex={0}
      popover={filled ? 'manual' : undefined}
      onKeyDown={onKeyDown}
      onPointerDown={(event) => setTouch(event.pointerType !== 'mouse')}
      onPointerMove={(event) => {
        if (event.pointerType === 'mouse') wake();
      }}
      onPointerLeave={(event) => {
        if (event.pointerType === 'mouse') setAwake(false);
      }}
      className={cn(
        'focus-visible:ring-primary group/player @container relative aspect-video w-full overflow-hidden rounded-lg bg-black text-white outline-none select-none focus-visible:ring-2',
        full && 'aspect-auto size-full rounded-none',
        filled && 'fixed inset-0 max-h-none max-w-none touch-none',
        !shown && !trouble && 'cursor-none',
      )}
    >
      <video
        ref={video}
        playsInline
        preload="metadata"
        poster={poster}
        src={streamed ? undefined : fresh > 0 ? `${src}?fresh=${fresh}` : src}
        // A window of its own, or a television, would show the picture without the watermark.
        disablePictureInPicture={streamed}
        disableRemotePlayback={streamed}
        className={cn('absolute inset-0 size-full object-contain', trouble && 'scale-108 blur-md')}
        onTimeUpdate={(event) => {
          const node = event.currentTarget;
          // Between two sources the clock reads 0.
          if (node.readyState === HTMLMediaElement.HAVE_NOTHING) return;
          const now = node.currentTime;
          // A jump of more than 2 s (or backwards) is a seek, not playback.
          if (start.current === null || now < last.current || now - last.current > 2) {
            close();
            start.current = now;
          }
          last.current = now;
          setTime(now);
          setBuffered(bufferedEnd(node));
        }}
        onProgress={(event) => setBuffered(bufferedEnd(event.currentTarget))}
        onDurationChange={(event) => {
          if (Number.isFinite(event.currentTarget.duration)) setLength(event.currentTarget.duration);
        }}
        onRateChange={(event) => setSpeed(event.currentTarget.playbackRate)}
        onVolumeChange={(event) => {
          setVolume(event.currentTarget.volume);
          setMuted(event.currentTarget.muted);
        }}
        onSeeking={() => {
          close();
          setEnded(false);
          setWaiting(true);
        }}
        onSeeked={() => setWaiting(false)}
        onWaiting={() => setWaiting(true)}
        onCanPlay={() => setWaiting(false)}
        onPlaying={() => {
          setWaiting(false);
          wake();
        }}
        onPlay={() => {
          wantsPlay.current = true;
          setPaused(false);
          setEnded(false);
        }}
        onPause={() => {
          wantsPlay.current = false;
          setPaused(true);
          flush();
        }}
        onEnded={() => {
          setEnded(true);
          flush();
        }}
        onError={(event) => {
          // `hls.js` tells its own story.
          if (!hls.current && !trouble) recover(event.currentTarget, playback);
        }}
        onLoadedMetadata={(event) => {
          const node = event.currentTarget;
          const place = resume.current;
          if (node.videoHeight > 0) setShape(node.videoWidth / node.videoHeight);
          resume.current = null;
          if (!place) return;
          if (place.at > 0) node.currentTime = place.at;
          if (place.play) play(node);
          else setWaiting(false);
        }}
      />

      {watermark && playback && !trouble && (
        <Watermark key={playback} text={watermark} seed={Number.parseInt(playback.slice(0, 8), 16)} shape={shape} />
      )}

      {trouble ? (
        <div role="alert">
          <VideoNotice
            {...TROUBLES[trouble]}
            {...(trouble === 'device' && {
              text: `Your account started a video on another phone or computer, so it stopped here. Your course allows ${devices} at a time.`,
            })}
          >
            {trouble !== 'browser' && (
              <button
                type="button"
                onClick={() => {
                  playAnew(trouble === 'device' ? crypto.randomUUID() : playback);
                  settle();
                }}
                className="text-foreground mt-1.5 inline-flex h-10 items-center gap-2 rounded-full bg-white px-4.5 text-sm font-semibold outline-none hover:bg-white/90 focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-2 focus-visible:ring-offset-black pointer-coarse:h-11"
              >
                {trouble === 'connection' && <ArrowClockwiseIcon weight="bold" className="size-4" />}
                {trouble === 'device' ? 'Watch here' : 'Try again'}
              </button>
            )}
          </VideoNotice>
        </div>
      ) : (
        <>
          <div
            className="absolute inset-0 touch-manipulation"
            onClick={onStageClick}
            onDoubleClick={() => !touch && toggleFullscreen()}
          />

          {flash && (
            <span
              key={flash.id}
              onAnimationEnd={() => setFlash(null)}
              className={cn(
                'animate-out fade-out zoom-out-125 pointer-events-none absolute top-1/2 grid size-16 -translate-y-1/2 place-items-center rounded-full bg-black/60 duration-500 motion-reduce:hidden [&_svg]:size-7',
                flash.side === 'left' && 'left-[12%]',
                flash.side === 'center' && 'left-1/2 -translate-x-1/2',
                flash.side === 'right' && 'right-[12%]',
              )}
            >
              {flash.icon}
              {flash.text && <span className="-mt-1 text-[0.625rem] font-semibold">{flash.text}</span>}
            </span>
          )}

          {waiting && (
            <span
              role="status"
              aria-label="Loading"
              className="animate-in fade-in fill-mode-both pointer-events-none absolute top-1/2 left-1/2 grid size-14 -translate-x-1/2 -translate-y-1/2 place-items-center rounded-full bg-black/60 delay-300 duration-200"
            >
              <CircleNotchIcon className="size-7 animate-spin" />
            </span>
          )}

          {!waiting && (paused || (touch && shown && !full)) && (
            <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center gap-7.5 *:pointer-events-auto">
              {/* With a finger on a tablet; a phone's picture is too small for more than one, and skips by two taps. */}
              {touch && !full && !paused && (
                <Control
                  label={`Back ${SKIP_SEC} seconds`}
                  onClick={() => seekBy(-SKIP_SEC)}
                  className="rounded-full bg-black/60 @max-md:hidden"
                >
                  <ClockCounterClockwiseIcon />
                </Control>
              )}
              <button
                type="button"
                aria-label={ended ? 'Play again' : paused ? 'Play' : 'Pause'}
                onClick={() => {
                  toggle();
                  settle();
                }}
                className="hover:bg-brand hover:text-foreground grid size-16 place-items-center rounded-full bg-black/60 transition-colors outline-none focus-visible:ring-2 focus-visible:ring-white @max-md:size-14 [&_svg]:size-7"
              >
                {ended ? (
                  <ArrowClockwiseIcon weight="bold" />
                ) : paused ? (
                  <PlayIcon weight="fill" className="ml-0.5" />
                ) : (
                  <PauseIcon weight="fill" />
                )}
              </button>
              {touch && !full && !paused && (
                <Control
                  label={`Forward ${SKIP_SEC} seconds`}
                  onClick={() => seekBy(SKIP_SEC)}
                  className="rounded-full bg-black/60 @max-md:hidden"
                >
                  <ClockClockwiseIcon />
                </Control>
              )}
            </div>
          )}

          {full && title && (
            <div
              className={cn(
                'pointer-events-none absolute inset-x-0 top-0 bg-linear-to-b from-black/70 to-transparent px-6 pt-4.5 pb-12 transition-opacity duration-200',
                !shown && 'opacity-0',
              )}
            >
              {unit && <p className="text-[0.8125rem] text-white/70">{unit}</p>}
              <p className="truncate text-[1.0625rem] font-semibold tracking-[-0.01em]">{title}</p>
            </div>
          )}

          <div
            className={cn(
              'pointer-events-none absolute inset-x-0 bottom-0 h-28 bg-linear-to-t from-black/80 to-transparent transition-opacity duration-200',
              !shown && 'opacity-0',
            )}
          />
          <div
            className={cn(
              'absolute inset-x-0 bottom-0 px-3 pb-1.5 transition-opacity duration-200 pointer-coarse:px-1.5 pointer-coarse:pb-0',
              full && 'px-5 pb-3 pointer-coarse:px-5.5 pointer-coarse:pb-2',
              !shown && 'pointer-events-none opacity-0',
            )}
          >
            <Slider
              label="Seek"
              className="mx-1 pointer-coarse:mx-2.5"
              value={position}
              max={length}
              step={SKIP_SEC}
              buffered={buffered}
              text={`${clock(position)} of ${clock(length)}`}
              tip={clock}
              onDrag={setDragging}
              onDone={seekTo}
            />
            <div className="flex items-center gap-0.5 pointer-coarse:gap-0">
              <Control label={paused ? 'Play (k)' : 'Pause (k)'} onClick={toggle}>
                {paused ? <PlayIcon weight="fill" /> : <PauseIcon weight="fill" />}
              </Control>
              <Control
                label={`Back ${SKIP_SEC} seconds (j)`}
                onClick={() => seekBy(-SKIP_SEC)}
                className={cn('@max-md:hidden', !full && 'pointer-coarse:hidden')}
              >
                <ClockCounterClockwiseIcon />
              </Control>
              <Control
                label={`Forward ${SKIP_SEC} seconds (l)`}
                onClick={() => seekBy(SKIP_SEC)}
                className={cn('@max-md:hidden', !full && 'pointer-coarse:hidden')}
              >
                <ClockClockwiseIcon />
              </Control>
              {/* A phone and a tablet have buttons of their own for it. */}
              <div className="group/volume flex items-center @max-md:hidden pointer-coarse:hidden">
                <Control label={silent ? 'Turn the sound on (m)' : 'Mute (m)'} onClick={toggleMute}>
                  {silent ? (
                    <SpeakerSlashIcon weight="fill" />
                  ) : volume < 0.5 ? (
                    <SpeakerLowIcon weight="fill" />
                  ) : (
                    <SpeakerHighIcon weight="fill" />
                  )}
                </Control>
                <Slider
                  label="Volume"
                  className="w-0 overflow-hidden transition-[width] duration-150 group-focus-within/volume:mx-1.5 group-focus-within/volume:w-16 group-hover/volume:mx-1.5 group-hover/volume:w-16"
                  value={silent ? 0 : volume}
                  max={1}
                  step={0.05}
                  text={`${Math.round((silent ? 0 : volume) * 100)}%`}
                  onDone={changeVolume}
                />
              </div>
              <span className="ml-2 text-[0.8125rem] whitespace-nowrap tabular-nums pointer-coarse:ml-1">
                {clock(position)} <span className="text-white/60">/ {clock(length)}</span>
              </span>
              <span className="min-w-1 flex-1" />
              {speed !== 1 && (
                <span className="px-1 text-xs font-semibold tabular-nums @max-sm:hidden">{speedName(speed)}</span>
              )}
              {picks && (
                <span
                  className={cn(
                    'px-2 text-xs font-semibold whitespace-nowrap @max-sm:hidden',
                    !full && 'pointer-coarse:hidden',
                  )}
                >
                  {chosen === null ? 'Auto' : `${chosen}p`}
                  {chosen === null && playing && <span className="font-medium text-white/65"> {playing}p</span>}
                </span>
              )}
              <DropdownMenu
                open={menu}
                onOpenChange={(open) => {
                  setMenu(open);
                  if (open) setList('all');
                  else wake();
                }}
              >
                <DropdownMenuTrigger asChild>
                  <Control label={picks ? 'Speed and quality' : 'Speed'} active={menu}>
                    <GearSixIcon weight="fill" />
                  </Control>
                </DropdownMenuTrigger>
                {/* Under the player, over the page, so the picture stays in view while its quality changes. */}
                <DropdownMenuContent
                  container={full ? box : undefined}
                  side={full ? 'top' : 'bottom'}
                  align="end"
                  alignOffset={-6}
                  sideOffset={full ? 14 : 10}
                  collisionPadding={8}
                  className="bg-foreground w-64 rounded-2xl border-white/10 p-1.5 text-white"
                >
                  {list === 'all' && (
                    <>
                      <DropdownMenuItem
                        className={ROW}
                        onSelect={(event) => {
                          event.preventDefault();
                          setList('speed');
                        }}
                      >
                        <GaugeIcon className="size-5 text-white" /> Speed
                        <span className={ASIDE}>
                          {speedName(speed)} <CaretRightIcon weight="bold" className="size-3.5 text-white/65" />
                        </span>
                      </DropdownMenuItem>
                      {picks && (
                        <DropdownMenuItem
                          className={ROW}
                          onSelect={(event) => {
                            event.preventDefault();
                            setList('quality');
                          }}
                        >
                          <SlidersHorizontalIcon className="size-5 text-white" /> Quality
                          <span className={ASIDE}>
                            {chosen === null ? auto : `${chosen}p`}{' '}
                            <CaretRightIcon weight="bold" className="size-3.5 text-white/65" />
                          </span>
                        </DropdownMenuItem>
                      )}
                    </>
                  )}
                  {list === 'speed' && (
                    <Choices
                      name="Speed"
                      onBack={() => setList('all')}
                      options={SPEEDS.map((option) => ({
                        label: speedName(option),
                        chosen: speed === option,
                        choose: () => changeSpeed(option),
                      }))}
                    />
                  )}
                  {list === 'quality' && (
                    <Choices
                      name="Quality"
                      hint="data an hour"
                      onBack={() => setList('all')}
                      options={[
                        {
                          label: 'Auto',
                          hint: chosen === null && playing ? `now ${playing}p` : undefined,
                          chosen: chosen === null,
                          choose: () => changeQuality(null),
                        },
                        ...rungs.toReversed().map((height) => ({
                          label: height === rungs[0] ? `${height}p, data saver` : `${height}p`,
                          hint: `${dataGbPerHour(height).toFixed(1)} GB`,
                          chosen: chosen === height,
                          choose: () => changeQuality(height),
                        })),
                      ]}
                    />
                  )}
                </DropdownMenuContent>
              </DropdownMenu>
              {canMiniWindow && !streamed && (
                <Control
                  label="Mini window"
                  onClick={toggleMiniWindow}
                  disabled={length <= 0}
                  className="@max-md:hidden"
                >
                  <PictureInPictureIcon />
                </Control>
              )}
              <Control label={full ? 'Leave full screen (f)' : 'Full screen (f)'} onClick={toggleFullscreen}>
                {full ? <CornersInIcon weight="bold" /> : <CornersOutIcon weight="bold" />}
              </Control>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
