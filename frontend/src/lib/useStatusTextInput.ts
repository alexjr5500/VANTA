'use client';
import { useRef, useState, type ChangeEvent, type CompositionEvent } from 'react';
import { boundStatusEdit } from './composerTextEditing';

/** Do not rewrite a live IME composition. Apply Status limits only when
 * committed, and correct the DOM selection only on an actual overflow. */
export function useStatusTextInput(value: string, onChange: (value: string) => void) {
  const baseline = useRef<string | null>(null);
  const [composing, setComposing] = useState(false);
  const commit = (input: HTMLTextAreaElement, previous: string) => {
    const next = boundStatusEdit(previous, input.value, input.selectionStart);
    if (next.value !== input.value) {
      input.value = next.value;
      input.setSelectionRange(next.caret, next.caret);
    }
    onChange(next.value);
  };
  return {
    composing,
    onChange(event: ChangeEvent<HTMLTextAreaElement>): boolean {
      if (baseline.current !== null || (event.nativeEvent as InputEvent).isComposing) {
        if (baseline.current === null) { baseline.current = value; setComposing(true); }
        onChange(event.currentTarget.value);
        return false;
      }
      commit(event.currentTarget, value);
      return true;
    },
    onCompositionStart() {
      baseline.current = value;
      setComposing(true);
    },
    onCompositionEnd(event: CompositionEvent<HTMLTextAreaElement>) {
      const previous = baseline.current ?? value;
      baseline.current = null;
      setComposing(false);
      commit(event.currentTarget, previous);
    },
  };
}
