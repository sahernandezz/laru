/** Moving in a drawing: drag, pinch, wheel and buttons, over a frame of the page. */
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type PointerEvent as RPointerEvent, type RefObject } from 'react';
import { fitted, type View } from './diagramView.ts';

export const stillness = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

/** `free`: the wheel alone zooms (a drawing on the whole screen, an editor); without it, only with ⌘ or Ctrl or a pinch. */
export function usePanZoom(view: RefObject<HTMLDivElement | null>, size: { w: number; h: number }, free: () => boolean, floor = 0) {
  const [t, setT] = useState<View>({ s: 1, x: 0, y: 0 });
  const [glide, setGlide] = useState(false), [{ width, height }, setRoom] = useState({ width: 0, height: 0 });
  const pointers = useRef(new Map<number, { x: number; y: number }>()), moved = useRef(false), loose = useRef(free), own = useRef(false);
  loose.current = free;
  const go = useCallback((to: View | ((v: View) => View), smooth = true) => { setGlide(smooth && !stillness()); setT(to); }, []);
  /** Whether the reader moved since it was fitted: their view is theirs. */
  const touched = useCallback(() => own.current, []);
  const fit = useCallback((smooth = true, whole = false) => { const r = view.current?.getBoundingClientRect(); if (r?.width) { own.current = false; go(fitted(size.w, size.h, r, whole ? 0 : floor), smooth); } }, [view, size.w, size.h, floor, go]);
  const zoom = useCallback((f: number, at?: { x: number; y: number }, smooth = true) => {
    own.current = true;
    const r = view.current!.getBoundingClientRect(), px = at ? at.x - r.left : r.width / 2, py = at ? at.y - r.top : r.height / 2;
    go((v) => { const s = Math.min(4, Math.max(0.1, v.s * f)); return { s, x: px - ((px - v.x) / v.s) * s, y: py - ((py - v.y) / v.s) * s }; }, smooth);
  }, [view, go]);
  // known before the first paint: a drawing never opens one way and jumps to another
  const measure = useCallback(() => { const r = view.current!.getBoundingClientRect(), w = Math.round(r.width), h = Math.round(r.height); setRoom((x) => (x.width === w && x.height === h ? x : { width: w, height: h })); }, [view]);
  useLayoutEffect(measure, [measure]);
  useEffect(() => {
    const el = view.current!, o = new ResizeObserver(measure);
    o.observe(el);
    const on = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey && !loose.current()) return;
      e.preventDefault();
      if (!e.ctrlKey && !e.metaKey && Math.abs(e.deltaX) > Math.abs(e.deltaY)) { own.current = true; go((v) => ({ ...v, x: v.x - e.deltaX }), false); return; }
      zoom(Math.exp(-e.deltaY * (e.ctrlKey ? 0.009 : 0.0022)), { x: e.clientX, y: e.clientY }, false);
    };
    el.addEventListener('wheel', on, { passive: false });
    return () => { o.disconnect(); el.removeEventListener('wheel', on); };
  }, [view, zoom, go, measure]);
  /** The pointer over the ground: one drags it, two pinch it; `up` says whether it was a click. */
  const pan = {
    down: (e: RPointerEvent) => { if (e.button > 0) return; pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY }); moved.current = false; },
    move: (e: RPointerEvent) => {
      const all = pointers.current, was = all.get(e.pointerId);
      if (!was) return;
      const dx = e.clientX - was.x, dy = e.clientY - was.y;
      if (all.size === 2) {
        const other = [...all.entries()].find(([id]) => id !== e.pointerId)![1], far = (p: { x: number; y: number }) => Math.hypot(p.x - other.x, p.y - other.y);
        zoom(far({ x: e.clientX, y: e.clientY }) / Math.max(1, far(was)), { x: (e.clientX + other.x) / 2, y: (e.clientY + other.y) / 2 }, false);
        moved.current = true;
      } else if (moved.current || Math.hypot(dx, dy) > 4) {
        if (!moved.current) (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
        moved.current = own.current = true;
        go((v) => ({ ...v, x: v.x + dx, y: v.y + dy }), false);
      } else return;
      all.set(e.pointerId, { x: e.clientX, y: e.clientY });
    },
    up: (e: RPointerEvent) => pointers.current.delete(e.pointerId) && !moved.current,
    busy: () => pointers.current.size > 0,
  };
  return { t, glide, width, height, go, fit, zoom, pan, touched };
}
