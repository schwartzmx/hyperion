/**
 * Copyright (c) Meta Platforms, Inc. and affiliates. All Rights Reserved.
 */

import {
  createVisibilitySample,
  type ALVisibilityRect,
  type ALVisibilitySample,
} from 'hyperion-autologging/src/ALSurfaceVisibilityContract';
import type {
  ALSurfaceVisibilityEnvironment,
  ALVisibilityHost,
  ALVisibilityTarget,
  NativeVisibilityEnvironmentOptions,
} from './ALVisibilityEnvironment';

export type {
  NativeVisibilityEnvironmentOptions,
  ALVisibilityHost,
  ALSurfaceVisibilityEnvironment,
} from './ALVisibilityEnvironment';

interface TargetState {
  target: ALVisibilityTarget | null;
  notify: ((sample: ALVisibilitySample) => void) | null;
  version: number;
  pending: boolean;
}

export function createNativeVisibilityEnvironment(
  options: NativeVisibilityEnvironmentOptions
): ALSurfaceVisibilityEnvironment {
  const targets = new Set<TargetState>(),
    dirty = new Set<TargetState>();
  let active = true,
    started = false;
  let frame: number | null = null;
  let unsubscribeRoot: (() => void) | null = null;
  let now: () => number = Date.now;
  const requestFrame =
    options.requestFrame ??
    ((callback: () => void) => requestAnimationFrame(callback));
  const cancelFrame =
    options.cancelFrame ?? ((handle: number) => cancelAnimationFrame(handle));
  function cancel(): void {
    if (frame != null) cancelFrame(frame);
    frame = null;
  }
  function schedule(): void {
    if (active && started && frame == null && dirty.size > 0)
      frame = requestFrame(flush);
  }
  function invalidate(state: TargetState): void {
    if (state.target == null) return;
    state.version++;
    if (!state.pending) dirty.add(state);
    schedule();
  }
  function subscribe(): void {
    if (active && unsubscribeRoot == null && targets.size > 0) {
      unsubscribeRoot =
        options.subscribeRootBounds?.(() => {
          for (const state of targets) invalidate(state);
        }) ?? null;
    }
  }
  function flush(): void {
    frame = null;
    if (!active || !started) return;
    let root: ALVisibilityRect;
    try {
      const bounds = options.getRootBounds();
      root = {
        x: bounds.x,
        y: bounds.y,
        width: bounds.width,
        height: bounds.height,
      };
    } catch {
      dirty.clear();
      return;
    }
    const measures = new Map<
      ALVisibilityHost,
      {
        result?: ALVisibilityRect | null;
        callbacks: ((rect: ALVisibilityRect | null) => void)[];
      }
    >();
    function measure(
      host: ALVisibilityHost,
      receive: (rect: ALVisibilityRect | null) => void
    ): void {
      const existing = measures.get(host);
      if (existing != null) {
        if ('result' in existing) receive(existing.result ?? null);
        else existing.callbacks.push(receive);
        return;
      }
      const measurement: {
        result?: ALVisibilityRect | null;
        callbacks: ((rect: ALVisibilityRect | null) => void)[];
      } = { callbacks: [receive] };
      measures.set(host, measurement);
      const finish = (rect: ALVisibilityRect | null) => {
        if ('result' in measurement) return;
        measurement.result = rect;
        for (const callback of measurement.callbacks) {
          try {
            callback(rect);
          } catch {
            /* One observer cannot stop other measurements. */
          }
        }
        measurement.callbacks.length = 0;
      };
      try {
        host.measureInWindow((x, y, width, height) =>
          finish({ x, y, width, height })
        );
      } catch {
        finish(null);
      }
    }
    const batch = Array.from(dirty);
    dirty.clear();
    for (const state of batch) {
      const target = state.target;
      if (target == null) continue;
      let hosts: readonly (ALVisibilityHost | null)[];
      try {
        hosts = [target.getHost(), ...target.getClippingHosts()];
      } catch {
        continue;
      }
      if (hosts.some((host) => host == null)) continue;
      const version = state.version,
        rects: ALVisibilityRect[] = [];
      let remaining = hosts.length,
        failed = false;
      state.pending = true;
      hosts.forEach((host, index) =>
        measure(host as ALVisibilityHost, (rect) => {
          if (rect == null) failed = true;
          else rects[index] = rect;
          if (--remaining !== 0) return;
          state.pending = false;
          if (state.target == null || !active || !started) return;
          if (version !== state.version) {
            dirty.add(state);
            schedule();
            return;
          }
          if (failed) return;
          const sample = createVisibilitySample(
            rects[0],
            root,
            rects.slice(1),
            now()
          );
          if (sample != null) state.notify?.(sample);
        })
      );
    }
  }
  return {
    start(clock) {
      if (started) throw new Error('Visibility environment is already in use.');
      if (typeof options.getRootBounds !== 'function')
        throw new Error('Native visibility requires getRootBounds.');
      started = true;
      active = true;
      now = clock;
    },
    observeTarget(target, notify) {
      const state: TargetState = { target, notify, version: 0, pending: false };
      const observation = {
        invalidate: () => invalidate(state),
        remove() {
          targets.delete(state);
          dirty.delete(state);
          state.target = null;
          state.notify = null;
          state.version++;
          if (targets.size === 0) {
            cancel();
            unsubscribeRoot?.();
            unsubscribeRoot = null;
          }
        },
      };
      targets.add(state);
      try {
        subscribe();
        invalidate(state);
      } catch (error) {
        observation.remove();
        throw error;
      }
      return observation;
    },
    setActive(value) {
      active = value;
      if (!active) {
        cancel();
        unsubscribeRoot?.();
        unsubscribeRoot = null;
        dirty.clear();
      }
      for (const state of targets) {
        state.version++;
        if (active && !state.pending) dirty.add(state);
      }
      if (active) subscribe();
      schedule();
    },
    dispose() {
      started = false;
      cancel();
      unsubscribeRoot?.();
      unsubscribeRoot = null;
      for (const state of targets) {
        state.target = null;
        state.notify = null;
        state.version++;
      }
      targets.clear();
      dirty.clear();
    },
  };
}

export default Object.freeze({ createNativeVisibilityEnvironment });
