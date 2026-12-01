/**
 * Copyright (c) Meta Platforms, Inc. and affiliates. All Rights Reserved.
 * @jest-environment jsdom
 */

import { Channel } from 'hyperion-channel';
import { ALSurfaceData } from '../src/ALSurfaceData';
import type { IALFlowlet } from '../src/ALFlowletManager';
import { publish, type InitOptions } from '../src/ALSurfaceVisibilityPublisher';

test('web keeps observer threshold scheduling distinct from event intersection', () => {
  const observers: {
    callback: IntersectionObserverCallback;
    threshold: number;
  }[] = [];
  const original = globalThis.IntersectionObserver;
  globalThis.IntersectionObserver = class {
    constructor(
      callback: IntersectionObserverCallback,
      options: IntersectionObserverInit
    ) {
      observers.push({ callback, threshold: options.threshold as number });
    }
    observe() {
      /* Browser observation is driven explicitly in this fixture. */
    }
    unobserve() {
      /* No native observer resource is allocated. */
    }
  } as unknown as typeof IntersectionObserver;
  try {
    const channel = new Channel() as InitOptions['channel'];
    publish({ channel });
    const element = document.createElement('div');
    const data = new ALSurfaceData(
      'visible-test',
      'visible-test',
      ALSurfaceData.root,
      'visible-test-full',
      {} as IALFlowlet,
      {},
      {},
      undefined,
      'data-al-surface',
      'visible-test'
    );
    const mutation = {
      event: 'mount_component',
      eventIndex: 123,
      element,
      surfaceData: data,
      capability: { trackVisibilityThreshold: 0.5 },
      metadata: {},
    } as never;
    data.setMutationEvent(mutation);
    channel.emit('al_surface_mutation_event', mutation);
    expect(observers[0].threshold).toBe(0.5);
    const events: unknown[] = [];
    channel.addListener('al_surface_visibility_event', (event) =>
      events.push(event)
    );
    for (const ratio of [0.2, 0.6]) {
      observers[0].callback(
        [
          {
            target: element,
            time: performance.now(),
            isIntersecting: true,
            intersectionRatio: ratio,
          } as IntersectionObserverEntry,
        ],
        {} as IntersectionObserver
      );
    }
    expect(events).toHaveLength(2);
    expect(events[0]).toEqual(
      expect.objectContaining({
        event: 'surface_visible',
        relatedEventIndex: 123,
        element,
        surface: 'visible-test-full',
      })
    );
    expect(data.getVisibilityEvent()).toBeNull();
    const zeroMutation = {
      ...(mutation as object),
      capability: { trackVisibilityThreshold: 0 },
    } as never;
    data.setMutationEvent(zeroMutation);
    channel.emit('al_surface_mutation_event', zeroMutation);
    expect(observers).toHaveLength(1);
  } finally {
    globalThis.IntersectionObserver = original;
  }
});
