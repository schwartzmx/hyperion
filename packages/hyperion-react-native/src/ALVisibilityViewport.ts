/**
 * Copyright (c) Meta Platforms, Inc. and affiliates. All Rights Reserved.
 */

import { useState } from 'react';
import type React from 'react';
import type { ALVisibilityHost } from './ALVisibilityEnvironment';
import { useVisibilityHandler, useVisibilityRef } from './ALVisibilityBindings';

export interface ALVisibilityViewport {
  getHost(): ALVisibilityHost | null;
  subscribe(invalidate: () => void): () => void;
}

export interface ALVisibilityViewportOptions<
  Host extends ALVisibilityHost,
  LayoutEvent,
  ScrollEvent
> {
  readonly ref?: React.Ref<Host>;
  readonly onLayout?: (event: LayoutEvent) => unknown;
  readonly onScroll?: (event: ScrollEvent) => unknown;
}

export interface ALVisibilityViewportResult<
  Host extends ALVisibilityHost,
  LayoutEvent,
  ScrollEvent
> {
  readonly ref: React.RefCallback<Host>;
  readonly onLayout: (event: LayoutEvent) => unknown;
  readonly onScroll: (event: ScrollEvent) => unknown;
  readonly viewport: ALVisibilityViewport;
}

export function useALVisibilityViewport<
  Host extends ALVisibilityHost = ALVisibilityHost,
  LayoutEvent = unknown,
  ScrollEvent = unknown
>(
  options: ALVisibilityViewportOptions<Host, LayoutEvent, ScrollEvent> = {}
): ALVisibilityViewportResult<Host, LayoutEvent, ScrollEvent> {
  const [state] = useState(() => {
    const listeners = new Set<() => void>();
    return {
      host: null as ALVisibilityHost | null,
      invalidate: () => {
        for (const listener of listeners) listener();
      },
      viewport: {
        getHost: (): ALVisibilityHost | null => state.host,
        subscribe(listener: () => void) {
          listeners.add(listener);
          return () => {
            listeners.delete(listener);
          };
        },
      } satisfies ALVisibilityViewport,
    };
  });
  const ref = useVisibilityRef(state, options.ref);
  const onLayout = useVisibilityHandler(state.invalidate, options.onLayout);
  const onScroll = useVisibilityHandler(state.invalidate, options.onScroll);
  return { ref, onLayout, onScroll, viewport: state.viewport };
}

export default Object.freeze({ useALVisibilityViewport });
