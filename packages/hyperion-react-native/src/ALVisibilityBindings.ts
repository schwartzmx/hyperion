/**
 * Copyright (c) Meta Platforms, Inc. and affiliates. All Rights Reserved.
 */

import { useInsertionEffect, useMemo } from 'react';
import type React from 'react';
import type { ALVisibilityHost } from './ALVisibilityEnvironment';

export interface VisibilityBindingState {
  host: ALVisibilityHost | null;
  invalidate(): void;
}

export function useVisibilityRef<Host extends ALVisibilityHost>(
  state: VisibilityBindingState,
  applicationRef?: React.Ref<Host>
): React.RefCallback<Host> {
  return useMemo(
    () => (host: Host | null) => {
      state.host = host;
      try {
        state.invalidate();
      } catch {
        /* Observation cannot break application refs. */
      }
      let cleanup: ReturnType<React.RefCallback<Host>> = undefined;
      if (typeof applicationRef === 'function') cleanup = applicationRef(host);
      else if (applicationRef != null) applicationRef.current = host;
      if (host == null) return;
      return () => {
        if (state.host === host) {
          state.host = null;
          try {
            state.invalidate();
          } catch {
            /* Best-effort observation cleanup. */
          }
        }
        if (typeof cleanup === 'function') cleanup();
        else if (typeof applicationRef === 'function') applicationRef(null);
        else if (applicationRef != null && applicationRef.current === host)
          applicationRef.current = null;
      };
    },
    [state, applicationRef]
  );
}

export function useVisibilityHandler<Event>(
  invalidate: () => void,
  handler?: (event: Event) => unknown
): (event: Event) => unknown {
  const committed = useMemo(() => ({ handler }), []);
  useInsertionEffect(() => {
    committed.handler = handler;
  });
  return useMemo(
    () =>
      function (this: unknown, ...args: unknown[]) {
        try {
          invalidate();
        } catch {
          /* Application callback must still run. */
        }
        return committed.handler?.apply(this, args as [Event]);
      },
    [committed, invalidate]
  );
}
