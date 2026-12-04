/** A screen that follows the story's clock: a slow seek is let land, never started over, so its video shows frames again. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { keepOn } from '../src/lib/videoClock.ts';

/** A <video> as keepOn sees it: a seek starts when its time is set and lands when told. */
class Video extends EventTarget {
  seeking = false; paused = false; readyState = 4; duration = 60; playbackRate = 1; seeks: number[] = [];
  #t = 0;
  get currentTime() { return this.#t; }
  set currentTime(x: number) { this.#t = x; this.seeks.push(x); this.seeking = true; }
  land() { this.seeking = false; this.dispatchEvent(new Event('seeked')); }
}
const on = (v: Video, at: number, playing: boolean) => keepOn(v as unknown as HTMLVideoElement, at, playing);

test('a video still seeking is not sent again as the clock moves: it lands, then catches up aimed ahead by what its seek took', async () => {
  const v = new Video();
  on(v, 45, true);
  assert.deepEqual(v.seeks, [45]);
  // the clock plays on while the seek is slow: thirty ticks, none starts it over
  for (let k = 1; k <= 30; k++) on(v, 45 + k / 30, true);
  assert.deepEqual(v.seeks, [45], 'one seek, not one per tick');
  await sleep(120);
  v.land();
  // it landed a second behind the clock: once more, as far ahead as that seek took
  assert.equal(v.seeks.length, 2);
  assert.ok(v.seeks[1] >= 46 + 0.1 && v.seeks[1] < 46 + 1, `aimed ahead of 46 s: ${v.seeks[1]}`);
  v.land();
  on(v, v.seeks[1] + 0.2, true);
  assert.equal(v.seeks.length, 2, 'playing, a fifth of a second off is left alone');
});

test('paused, a tenth of a second is put right, and a scrub that ended while it sought is where it lands next', () => {
  const v = new Video();
  on(v, 0.05, false);
  assert.deepEqual(v.seeks, [], 'already there');
  on(v, 10, false);
  on(v, 20, false);
  on(v, 30, false);
  assert.deepEqual(v.seeks, [10]);
  v.land();
  assert.deepEqual(v.seeks, [10, 30], 'the last place asked, not the ones passed on the way');
  v.land();
  on(v, 30.2, false);
  assert.deepEqual(v.seeks, [10, 30, 30.2]);
  v.duration = 30;
  v.land();
  on(v, 40, false);
  assert.equal(v.seeks.at(-1), 30, 'never past its end');
});

test('playing with no data yet (the service still sending it), it waits for the data before it is put back', () => {
  const v = new Video();
  v.readyState = 2;
  on(v, 20, true);
  assert.deepEqual(v.seeks, [], 'no seek while it waits for bytes: one more would be one more request');
  v.readyState = 4;
  on(v, 20.5, true);
  assert.deepEqual(v.seeks, [20.5]);
  v.land();
  v.paused = true;
  v.readyState = 1;
  on(v, 30, true);
  assert.ok(Math.abs(v.seeks.at(-1)! - 30) < 0.05, `a paused one that has no data is put where the clock is: ${v.seeks.at(-1)}`);
});
