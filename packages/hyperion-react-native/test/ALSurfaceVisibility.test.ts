/**
 * Copyright (c) Meta Platforms, Inc. and affiliates. All Rights Reserved.
 */

import React from 'react';
import TestRenderer, { act } from 'react-test-renderer';
import { createAutoLoggingChannel } from 'hyperion-autologging/src/ALChannel';
import { createVisibilitySample } from 'hyperion-autologging/src/ALSurfaceVisibilityContract';
import * as AutoLogging from '../src/AutoLogging';
import { ALSurface, reactNativeSurfaces } from '../src/ALSurface';
import {
  reactNativeSurfaceVisibility,
  useALSurfaceVisibilityTarget,
} from '../src/ALSurfaceVisibility';
import type {
  ALSurfaceVisibilityEnvironment,
  ALVisibilitySample,
} from '../src/ALSurfaceVisibility';
import type {
  ALReactNativeEventMap,
  ALSurfaceVisibilityEventData,
} from '../src/ALTypes';
import { reactNativeAppLifecycle } from '../src/ALAppLifecycle';
import type { AppStateStatus } from '../src/IReactNative';

(
  globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;
const root = { x: 0, y: 0, width: 100, height: 100 };
const sample = (ratio: number) => {
  const value = createVisibilitySample(
    { ...root, x: (1 - ratio) * 100 },
    root,
    [],
    1700000000000
  );
  if (value == null) throw new Error('Expected valid sample.');
  return value;
};

function fakeEnvironment() {
  const notifications: ((sample: ALVisibilitySample) => void)[] = [];
  const removals: jest.Mock[] = [];
  const environment: ALSurfaceVisibilityEnvironment = {
    start: jest.fn(),
    setActive: jest.fn(),
    dispose: jest.fn(),
    observeTarget: jest.fn((_target, notify) => {
      notifications.push(notify);
      const remove = jest.fn();
      removals.push(remove);
      return { remove, invalidate: jest.fn() };
    }),
  };
  return { environment, notifications, removals };
}

describe('committed native surface visibility', () => {
  let renderer: TestRenderer.ReactTestRenderer | undefined;
  beforeEach(() => {
    const original = console.error;
    jest.spyOn(console, 'error').mockImplementation((...args: unknown[]) => {
      if (String(args[0]).includes('react-test-renderer is deprecated')) return;
      original(...args);
    });
  });
  afterEach(async () => {
    await act(async () => {
      renderer?.unmount();
    });
    renderer = undefined;
    AutoLogging.dispose();
    jest.restoreAllMocks();
  });
  function Target() {
    const binding = useALSurfaceVisibilityTarget();
    return React.createElement('host', binding);
  }
  async function mount(element: React.ReactElement) {
    await act(async () => {
      renderer = TestRenderer.create(element, {
        createNodeMock: () => ({ measureInWindow: jest.fn() }),
      });
    });
  }
  const surface = (
    child: React.ReactNode,
    threshold = 0.5,
    trackMount = true
  ) =>
    React.createElement(
      ALSurface,
      {
        name: 'card',
        capability: { trackVisibilityThreshold: threshold },
        trackMount,
      },
      child
    );

  test('publishes initial/threshold notifications with a real mount relationship', async () => {
    const fake = fakeEnvironment(),
      events: ALSurfaceVisibilityEventData[] = [],
      indexes: number[] = [];
    const channel = createAutoLoggingChannel<ALReactNativeEventMap>();
    channel.addListener('al_surface_mutation_event', (event) =>
      indexes.push(event.eventIndex)
    );
    channel.addListener('al_surface_visibility_event', (event) => {
      events.push(event);
      indexes.push(event.eventIndex);
    });
    AutoLogging.init({
      channel,
      plugins: [reactNativeSurfaces(), reactNativeSurfaceVisibility(fake)],
    });
    await mount(surface(React.createElement(Target)));
    for (const ratio of [0, 0.2, 0.6, 0.3, 0, 0])
      await act(async () => fake.notifications[0](sample(ratio)));
    expect(events.map((event) => event.event)).toEqual([
      'surface_hidden',
      'surface_visible',
      'surface_visible',
      'surface_visible',
      'surface_hidden',
    ]);
    expect(indexes).toEqual([0, 1, 2, 3, 4, 5]);
    expect(events[0]).toEqual(
      expect.objectContaining({
        relatedEventIndex: 0,
        surface: 'card',
        eventTimestamp: 1700000000000,
        visibilityBasis: 'geometry',
      })
    );
    expect(events[0]).not.toHaveProperty('element');
  });

  test('does not invent mounts/indexes when mutation publication is disabled', async () => {
    const fake = fakeEnvironment(),
      events: ALSurfaceVisibilityEventData[] = [];
    const channel = createAutoLoggingChannel<ALReactNativeEventMap>();
    channel.addListener('al_surface_visibility_event', (event) =>
      events.push(event)
    );
    AutoLogging.init({
      channel,
      plugins: [
        reactNativeSurfaces({ publishMutations: false }),
        reactNativeSurfaceVisibility(fake),
      ],
    });
    await mount(surface(React.createElement(Target), 0.5, false));
    await act(async () => fake.notifications[0](sample(1)));
    expect(events[0].eventIndex).toBe(0);
    expect(events[0].relatedEventIndex).toBeUndefined();
    await act(async () => {
      renderer?.unmount();
    });
    renderer = undefined;
    await act(async () => fake.notifications[0](sample(0)));
    expect(events).toHaveLength(1);
    expect(fake.removals[0]).toHaveBeenCalledTimes(1);
  });

  test('StrictMode replay observes once and zero disables measurements', async () => {
    const fake = fakeEnvironment();
    AutoLogging.init({
      channel: createAutoLoggingChannel<ALReactNativeEventMap>(),
      plugins: [reactNativeSurfaces(), reactNativeSurfaceVisibility(fake)],
    });
    await mount(
      React.createElement(
        React.StrictMode,
        null,
        surface(React.createElement(Target))
      )
    );
    expect(fake.environment.observeTarget).toHaveBeenCalledTimes(1);
    await act(async () =>
      renderer?.update(surface(React.createElement(Target), 0))
    );
    expect(fake.environment.observeTarget).toHaveBeenCalledTimes(1);
  });

  test('omitting the visibility plugin leaves attached targets inert', async () => {
    AutoLogging.init({
      channel: createAutoLoggingChannel<ALReactNativeEventMap>(),
      plugins: [reactNativeSurfaces()],
    });
    await mount(surface(React.createElement(Target)));
    expect(renderer?.toJSON()).toEqual(
      expect.objectContaining({ type: 'host' })
    );
  });

  test('suspended targets register only after commit and keep their registration on rerender', async () => {
    const fake = fakeEnvironment();
    let resolve: (value: string) => void = () => undefined;
    const resource = new Promise<string>((accept) => {
      resolve = accept;
    });
    function SuspendedTarget() {
      const value = React.use(resource);
      const binding = useALSurfaceVisibilityTarget();
      return React.createElement('host', binding, value);
    }
    AutoLogging.init({
      channel: createAutoLoggingChannel<ALReactNativeEventMap>(),
      plugins: [reactNativeSurfaces(), reactNativeSurfaceVisibility(fake)],
    });
    const fixture = () =>
      surface(
        React.createElement(
          React.Suspense,
          { fallback: 'loading' },
          React.createElement(SuspendedTarget)
        )
      );
    await mount(fixture());
    expect(fake.environment.observeTarget).not.toHaveBeenCalled();
    await act(async () => resolve('ready'));
    expect(renderer?.toJSON()).toEqual(
      expect.objectContaining({ children: ['ready'] })
    );
    expect(fake.environment.observeTarget).toHaveBeenCalledTimes(1);
    await act(async () => renderer?.update(fixture()));
    expect(fake.environment.observeTarget).toHaveBeenCalledTimes(1);
  });

  test('coalesces multiple roots and preserves full non-interactive ancestry and metadata', async () => {
    const fake = fakeEnvironment(),
      events: ALSurfaceVisibilityEventData[] = [];
    const channel = createAutoLoggingChannel<ALReactNativeEventMap>();
    channel.addListener('al_surface_visibility_event', (event) =>
      events.push(event)
    );
    AutoLogging.init({
      channel,
      plugins: [reactNativeSurfaces(), reactNativeSurfaceVisibility(fake)],
    });
    await mount(
      React.createElement(
        ALSurface,
        { name: 'parent', metadata: { inherited: 'yes' } },
        React.createElement(
          ALSurface,
          { name: 'silent', nonInteractive: true },
          surface(
            React.createElement(
              React.Fragment,
              null,
              React.createElement(Target),
              React.createElement(Target)
            )
          )
        )
      )
    );
    await act(async () => {
      fake.notifications[0](sample(0));
      fake.notifications[1](sample(0.2));
    });
    expect(events).toHaveLength(1);
    expect(events[0]).toEqual(
      expect.objectContaining({
        surface: 'parent/silent/card',
        metadata: { inherited: 'yes' },
        isIntersecting: true,
      })
    );
    await act(async () => {
      fake.notifications[0](sample(0));
      fake.notifications[1](sample(0));
    });
    expect(events.map((event) => event.event)).toEqual([
      'surface_visible',
      'surface_hidden',
    ]);
  });

  test('reuses the injected AppState subscription and pauses without synthetic hidden events', async () => {
    const fake = fakeEnvironment();
    let listener: (state: AppStateStatus) => void = () => undefined;
    const remove = jest.fn(),
      subscribe = jest.fn((_type, value) => {
        listener = value;
        return { remove };
      });
    AutoLogging.init({
      channel: createAutoLoggingChannel<ALReactNativeEventMap>(),
      plugins: [
        reactNativeSurfaces(),
        reactNativeSurfaceVisibility(fake),
        reactNativeAppLifecycle({
          AppState: { currentState: 'background', addEventListener: subscribe },
        }),
      ],
    });
    await mount(surface(React.createElement(Target)));
    expect(subscribe).toHaveBeenCalledTimes(1);
    expect(fake.environment.setActive).toHaveBeenLastCalledWith(false);
    listener('active');
    expect(fake.environment.setActive).toHaveBeenLastCalledWith(true);
    listener('inactive');
    expect(fake.environment.setActive).toHaveBeenLastCalledWith(false);
    AutoLogging.dispose();
    expect(remove).toHaveBeenCalledTimes(1);
    expect(fake.environment.dispose).toHaveBeenCalledTimes(1);
  });

  test('requires surfaces and a real environment without partially initializing', () => {
    const channel = createAutoLoggingChannel<ALReactNativeEventMap>();
    expect(() =>
      AutoLogging.init({
        channel,
        plugins: [reactNativeSurfaceVisibility(fakeEnvironment())],
      })
    ).toThrow();
    expect(AutoLogging.isInitialized()).toBe(false);
    expect(() =>
      AutoLogging.init({
        channel,
        plugins: [
          reactNativeSurfaces(),
          reactNativeSurfaceVisibility({ environment: {} as never }),
        ],
      })
    ).toThrow('measurement environment');
    expect(AutoLogging.isInitialized()).toBe(false);
  });
});
