import { createElement, type PointerEvent } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, expect, it, vi } from 'vitest';
import { useReelHold } from './useReelHold';

afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

it('opens options once for a hold, consumes its click and ignores taps and swipes', () => {
  vi.useFakeTimers();
  vi.stubGlobal('window', globalThis);
  const open = vi.fn();
  let handlers!: ReturnType<typeof useReelHold>;
  function Probe() {
    handlers = useReelHold(true, open);
    return null;
  }
  renderToStaticMarkup(createElement(Probe));
  const start = { isPrimary: true, button: 0, clientX: 10, clientY: 10 } as PointerEvent;
  handlers.onPointerDownCapture(start);
  vi.advanceTimersByTime(120);
  handlers.onPointerUpCapture();
  handlers.onPointerDownCapture(start);
  handlers.onPointerMoveCapture({ ...start, clientY: 42 });
  vi.advanceTimersByTime(600);
  expect(open).not.toHaveBeenCalled();
  handlers.onPointerDownCapture(start);
  vi.advanceTimersByTime(600);
  handlers.onPointerUpCapture();
  expect(open).toHaveBeenCalledOnce();
  const click = { preventDefault: vi.fn(), stopPropagation: vi.fn() };
  handlers.onClickCapture(click as unknown as React.MouseEvent);
  expect(click.stopPropagation).toHaveBeenCalledOnce();
});
