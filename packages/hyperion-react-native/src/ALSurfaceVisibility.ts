/**
 * Copyright (c) Meta Platforms, Inc. and affiliates. All Rights Reserved.
 */

import { useLayoutEffect, useState } from 'react';
import type React from 'react';
import type { AutoLoggingChannel } from 'hyperion-autologging/src/ALChannel';
import { ALSurfaceVisibilityController } from 'hyperion-autologging/src/ALSurfaceVisibilityController';
import { normalizeVisibilitySample } from 'hyperion-autologging/src/ALSurfaceVisibilityContract';
import type {
  ALReactNativePlugin,
  ALReactNativeRuntimeContext,
} from './ALRuntime';
import type {
  ALReactNativeEventMap,
  ALSurfaceVisibilityEventData,
} from './ALTypes';
import type { ALSurfaceDataNode } from './ALSurfaceData';
import { useSurface } from './ALSurfaceContext';
import {
  observeSurfaceCommits,
  type SurfaceVisibilityCommit,
} from './ALSurfaceLifecycle';
import type {
  ALSurfaceVisibilityEnvironment,
  ALVisibilityHost,
  ALVisibilityObservation,
  ALVisibilityTarget,
} from './ALVisibilityEnvironment';
import type { ALVisibilityViewport } from './ALVisibilityViewport';
import { useVisibilityHandler, useVisibilityRef } from './ALVisibilityBindings';

export type {
  ALSurfaceVisibilityCapability,
  ALVisibilityRect,
  ALVisibilitySample,
} from 'hyperion-autologging/src/ALSurfaceVisibilityContract';
export type {
  ALSurfaceVisibilityEnvironment,
  ALVisibilityHost,
  ALVisibilityObservation,
  ALVisibilityTarget,
} from './ALVisibilityEnvironment';
export type { ALSurfaceVisibilityEventData } from './ALTypes';

declare const __DEV__: boolean;
const EMPTY_VIEWPORTS: readonly ALVisibilityViewport[] = Object.freeze([]);

interface SurfaceState {
  commit: SurfaceVisibilityCommit | null;
  controller: ALSurfaceVisibilityController | null;
  readonly targets: Set<TargetState>;
}
interface TargetState {
  readonly surface: SurfaceState;
  readonly target: ALVisibilityTarget;
  readonly viewports: readonly ALVisibilityViewport[];
  observation: ALVisibilityObservation | null;
  unsubscribe: (() => void)[];
  generation: number;
}

class VisibilityRuntime {
  private readonly surfaces = new Map<ALSurfaceDataNode, SurfaceState>();
  private readonly pending = new Set<TargetState>();
  private readonly dirty = new Set<SurfaceState>();
  private queued = false;
  private active = false;
  private environmentStarted = false;
  private measuring = true;
  private subscriptions = 0;
  private unsubscribeLifecycle: (() => void) | null = null;

  constructor(
    private readonly environment: ALSurfaceVisibilityEnvironment,
    private readonly channel: AutoLoggingChannel<ALReactNativeEventMap>,
    private readonly context: ALReactNativeRuntimeContext
  ) {}

  private surface(data: ALSurfaceDataNode): SurfaceState {
    let state = this.surfaces.get(data);
    if (state == null) {
      state = { commit: null, controller: null, targets: new Set() };
      this.surfaces.set(data, state);
    }
    return state;
  }
  private queue(): void {
    if (this.queued || !this.active) return;
    this.queued = true;
    void Promise.resolve().then(() => {
      this.queued = false;
      if (!this.active) return;
      for (const target of this.pending) {
        this.pending.delete(target);
        if (
          target.surface.commit == null ||
          target.surface.controller == null ||
          target.observation != null
        )
          continue;
        this.attach(target);
      }
      for (const surface of this.dirty) {
        this.dirty.delete(surface);
        const sample = surface.controller?.flush(),
          commit = surface.commit;
        if (sample == null || commit == null) continue;
        const event: ALSurfaceVisibilityEventData = {
          ...this.context.eventFactory.createEvent({
            eventTimestamp: sample.observedAt,
            metadata: commit.data.metadata,
            relatedEventIndex: commit.mountIndex,
          }),
          ...(sample.isIntersecting
            ? {
                event: 'surface_visible' as const,
                isIntersecting: true as const,
              }
            : {
                event: 'surface_hidden' as const,
                isIntersecting: false as const,
              }),
          surface: commit.data.nonInteractiveSurface,
          surfaceData: commit.data,
          intersectionEntry: sample,
          visibilityBasis: 'geometry',
        };
        this.channel.emit('al_surface_visibility_event', event);
        if (!this.active) return;
      }
    });
  }
  private attach(target: TargetState): void {
    const controller = target.surface.controller;
    if (controller == null) return;
    if (this.subscriptions === 0) {
      const lifecycle = this.context.getAppLifecycle();
      if (lifecycle != null) {
        this.measuring = lifecycle.getCurrentState() === 'active';
        this.environment.setActive(this.measuring);
        this.unsubscribeLifecycle = lifecycle.addListener((state) => {
          if (!this.active) return;
          this.measuring = state === 'active';
          this.environment.setActive(this.measuring);
          for (const surface of this.surfaces.values())
            surface.controller?.reset();
        });
      }
    }
    const generation = ++target.generation;
    controller.add(target);
    try {
      target.observation = this.environment.observeTarget(
        target.target,
        (sample) => {
          if (
            !this.active ||
            !this.measuring ||
            generation !== target.generation
          )
            return;
          const normalized = normalizeVisibilitySample(sample);
          if (normalized == null) return;
          target.surface.controller?.update(target, normalized);
          this.dirty.add(target.surface);
          this.queue();
        }
      );
      this.subscriptions++;
      for (const viewport of target.viewports) {
        target.unsubscribe.push(
          viewport.subscribe(() => target.observation?.invalidate())
        );
      }
    } catch {
      this.detach(target);
    }
  }
  private detach(target: TargetState): void {
    target.generation++;
    for (const unsubscribe of target.unsubscribe) {
      try {
        unsubscribe();
      } catch {
        /* Continue releasing other registrations. */
      }
    }
    target.unsubscribe = [];
    if (target.observation != null) {
      try {
        target.observation.remove();
      } catch {
        /* Already detached logically. */
      }
      target.observation = null;
      this.subscriptions--;
    }
    target.surface.controller?.remove(target);
    if (this.subscriptions === 0) {
      this.unsubscribeLifecycle?.();
      this.unsubscribeLifecycle = null;
    }
  }
  commit(value: SurfaceVisibilityCommit): void {
    const threshold = value.threshold;
    const enabled =
      threshold != null &&
      threshold > 0 &&
      threshold <= 1 &&
      Number.isFinite(threshold);
    if (
      threshold != null &&
      threshold !== 0 &&
      !enabled &&
      typeof __DEV__ !== 'undefined' &&
      __DEV__
    )
      console.warn(
        'Invalid surface visibility threshold; observation disabled.'
      );
    if (!enabled && !this.surfaces.has(value.data)) return;
    const state = this.surface(value.data);
    if (state.commit?.threshold !== threshold) {
      for (const target of state.targets) this.detach(target);
      state.controller = enabled
        ? new ALSurfaceVisibilityController(threshold)
        : null;
    }
    state.commit = value;
    if (enabled && state.controller == null)
      state.controller = new ALSurfaceVisibilityController(threshold);
    for (const target of state.targets) this.pending.add(target);
    this.queue();
  }
  remove(data: ALSurfaceDataNode): void {
    const state = this.surfaces.get(data);
    if (state == null) return;
    state.commit = null;
    for (const target of state.targets) {
      this.pending.delete(target);
      this.detach(target);
    }
    this.dirty.delete(state);
    this.surfaces.delete(data);
  }
  register(
    data: ALSurfaceDataNode,
    target: ALVisibilityTarget,
    viewports: readonly ALVisibilityViewport[]
  ): ALVisibilityObservation {
    const surface = this.surface(data);
    const state: TargetState = {
      surface,
      target,
      viewports,
      observation: null,
      unsubscribe: [],
      generation: 0,
    };
    surface.targets.add(state);
    this.pending.add(state);
    this.queue();
    return {
      invalidate: () => state.observation?.invalidate(),
      remove: () => {
        this.pending.delete(state);
        this.detach(state);
        surface.targets.delete(state);
        if (surface.targets.size === 0 && surface.commit == null)
          this.surfaces.delete(data);
        this.dirty.add(surface);
        this.queue();
      },
    };
  }
  start(): void {
    this.environment.start(this.context.now);
    this.environmentStarted = true;
    this.active = true;
    this.queue();
  }
  dispose(): void {
    this.active = false;
    for (const surface of this.surfaces.values())
      for (const target of surface.targets) this.detach(target);
    try {
      if (this.environmentStarted) this.environment.dispose();
    } finally {
      this.environmentStarted = false;
      this.surfaces.clear();
      this.pending.clear();
      this.dirty.clear();
      this.unsubscribeLifecycle?.();
      this.unsubscribeLifecycle = null;
    }
  }
}

let visibilityRuntime: VisibilityRuntime | null = null;

export function reactNativeSurfaceVisibility<
  EventMap extends ALReactNativeEventMap = ALReactNativeEventMap
>(options: {
  readonly environment: ALSurfaceVisibilityEnvironment;
}): ALReactNativePlugin<EventMap> {
  return {
    name: 'react-native-surface-visibility',
    dependencies: ['react-native-surfaces'],
    install(channel, context) {
      const environment = options.environment;
      for (const method of [
        'start',
        'setActive',
        'observeTarget',
        'dispose',
      ] as const) {
        if (typeof environment?.[method] !== 'function')
          throw new Error(
            'Surface visibility requires a measurement environment.'
          );
      }
      const runtime = new VisibilityRuntime(
        environment,
        channel as unknown as AutoLoggingChannel<ALReactNativeEventMap>,
        context
      );
      const unsubscribe = observeSurfaceCommits(runtime);
      visibilityRuntime = runtime;
      return {
        start: () => runtime.start(),
        dispose() {
          unsubscribe();
          if (visibilityRuntime === runtime) visibilityRuntime = null;
          runtime.dispose();
        },
      };
    },
  };
}

export interface ALSurfaceVisibilityTargetOptions<
  Host extends ALVisibilityHost,
  Event
> {
  readonly ref?: React.Ref<Host>;
  readonly onLayout?: (event: Event) => unknown;
  readonly viewports?: readonly ALVisibilityViewport[];
}

export interface ALSurfaceVisibilityTargetResult<
  Host extends ALVisibilityHost,
  Event
> {
  readonly ref: React.RefCallback<Host>;
  readonly onLayout: (event: Event) => unknown;
}

export function useALSurfaceVisibilityTarget<
  Host extends ALVisibilityHost = ALVisibilityHost,
  Event = unknown
>(
  options: ALSurfaceVisibilityTargetOptions<Host, Event> = {}
): ALSurfaceVisibilityTargetResult<Host, Event> {
  const surface = useSurface();
  const viewports = options.viewports ?? EMPTY_VIEWPORTS;
  const [state] = useState(() => ({
    host: null as ALVisibilityHost | null,
    registeredHost: null as ALVisibilityHost | null,
    surface: null as ALSurfaceDataNode | null,
    runtime: null as VisibilityRuntime | null,
    observation: null as ALVisibilityObservation | null,
    viewports: EMPTY_VIEWPORTS,
    invalidate: () => state.observation?.invalidate(),
  }));
  const ref = useVisibilityRef(state, options.ref);
  const onLayout = useVisibilityHandler(state.invalidate, options.onLayout);
  useLayoutEffect(() => {
    const runtime = visibilityRuntime;
    if (
      state.observation != null &&
      state.surface === surface &&
      state.runtime === runtime &&
      state.registeredHost === state.host &&
      state.viewports.length === viewports.length &&
      state.viewports.every((viewport, i) => viewport === viewports[i])
    )
      return;
    state.observation?.remove();
    state.observation = null;
    state.surface = surface;
    state.runtime = runtime;
    state.registeredHost = state.host;
    state.viewports = viewports;
    if (surface != null && runtime != null && state.host != null) {
      state.observation = runtime.register(
        surface,
        {
          getHost: () => state.host,
          getClippingHosts: () =>
            state.viewports.map((viewport) => viewport.getHost()),
        },
        viewports
      );
    }
  });
  useLayoutEffect(
    () => () => {
      state.observation?.remove();
      state.observation = null;
    },
    [state]
  );
  return { ref, onLayout };
}

export default Object.freeze({
  reactNativeSurfaceVisibility,
  useALSurfaceVisibilityTarget,
});
