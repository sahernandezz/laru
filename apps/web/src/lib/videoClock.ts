/** A video kept on another one's clock: a screen of the test in its own window, another person's screen beside the story's. */
/** How long each video's last seek took, in seconds, and where the clock last wanted it. */
const seekCost = new WeakMap<HTMLVideoElement, number>(), wanted = new WeakMap<HTMLVideoElement, { at: number; playing: boolean }>();
/**
 * A video that follows the clock put at `at` (seconds of its own): never while it is still seeking, since a new seek
 * starts it over and one slower to seek than the clock moves would never show a frame again; playing, only when off by
 * more than a quarter of a second, and aimed as far ahead as its last seek took, so it lands where the clock is by then.
 * Once a seek lands, where the clock is by then is checked again.
 */
export function keepOn(v: HTMLVideoElement, at: number, playing: boolean): void {
  wanted.set(v, { at, playing });
  // nor while it plays with no data to go on (the service still sending what it asked for): each seek is one more request
  if (v.seeking || (playing && !v.paused && v.readyState < 3) || Math.abs(v.currentTime - at) <= (playing ? 0.25 : 0.1)) return;
  const t0 = performance.now(), to = at + (playing ? (seekCost.get(v) ?? 0) * v.playbackRate : 0);
  v.addEventListener('seeked', () => { seekCost.set(v, (performance.now() - t0) / 1000); const w = wanted.get(v)!; keepOn(v, w.at, w.playing); }, { once: true });
  v.currentTime = Math.min(to, Number.isFinite(v.duration) ? v.duration : to);
}
