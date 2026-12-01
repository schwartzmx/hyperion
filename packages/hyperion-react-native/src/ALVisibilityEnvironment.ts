/**
 * Copyright (c) Meta Platforms, Inc. and affiliates. All Rights Reserved.
 */

import type {
  ALVisibilityRect,
  ALVisibilitySample,
} from 'hyperion-autologging/src/ALSurfaceVisibilityContract';

export interface ALVisibilityHost {
  measureInWindow(
    callback: (x: number, y: number, width: number, height: number) => void
  ): void;
}

export interface ALVisibilityTarget {
  getHost(): ALVisibilityHost | null;
  getClippingHosts(): readonly (ALVisibilityHost | null)[];
}

export interface ALVisibilityObservation {
  invalidate(): void;
  remove(): void;
}

/** A dedicated instance is owned/disposed by one plugin runtime. */
export interface ALSurfaceVisibilityEnvironment {
  start(now: () => number): void;
  setActive(active: boolean): void;
  observeTarget(
    target: ALVisibilityTarget,
    notify: (sample: ALVisibilitySample) => void
  ): ALVisibilityObservation;
  dispose(): void;
}

export interface NativeVisibilityEnvironmentOptions {
  getRootBounds(): ALVisibilityRect;
  subscribeRootBounds?(invalidate: () => void): () => void;
  requestFrame?(callback: () => void): number;
  cancelFrame?(handle: number): void;
}
