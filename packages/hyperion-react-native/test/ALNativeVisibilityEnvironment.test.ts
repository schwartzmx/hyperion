/**
 * Copyright (c) Meta Platforms, Inc. and affiliates. All Rights Reserved.
 */

import { createNativeVisibilityEnvironment } from '../src/ALNativeVisibilityEnvironment';
import type { ALVisibilityHost } from '../src/ALVisibilityEnvironment';

const root = { x: 0, y: 0, width: 100, height: 100 };

function scheduler() {
  let id = 0;
  const frames = new Map<number, () => void>();
  return {
    requestFrame: jest.fn((callback: () => void) => {
      frames.set(++id, callback);
      return id;
    }),
    cancelFrame: jest.fn((handle: number) => {
      frames.delete(handle);
    }),
    flush() {
      const batch = [...frames.values()];
      frames.clear();
      for (const callback of batch) callback();
    },
  };
}

test('coalesces invalidation, shares clipping measurements, and is idle without targets', () => {
  const frames = scheduler(),
    unsubscribe = jest.fn();
  const subscribeRootBounds = jest.fn(() => unsubscribe);
  const environment = createNativeVisibilityEnvironment({
    ...frames,
    getRootBounds: () => root,
    subscribeRootBounds,
  });
  environment.start(() => 1000);
  expect(frames.requestFrame).not.toHaveBeenCalled();
  expect(subscribeRootBounds).not.toHaveBeenCalled();
  const clip: ALVisibilityHost = {
    measureInWindow: jest.fn((callback) => callback(0, 0, 50, 100)),
  };
  const target: ALVisibilityHost = {
    measureInWindow: jest.fn((callback) => callback(0, 0, 100, 100)),
  };
  const a = jest.fn(),
    b = jest.fn();
  const one = environment.observeTarget(
    { getHost: () => target, getClippingHosts: () => [clip] },
    a
  );
  const two = environment.observeTarget(
    { getHost: () => target, getClippingHosts: () => [clip] },
    b
  );
  one.invalidate();
  one.invalidate();
  expect(frames.requestFrame).toHaveBeenCalledTimes(1);
  frames.flush();
  expect(clip.measureInWindow).toHaveBeenCalledTimes(1);
  expect(target.measureInWindow).toHaveBeenCalledTimes(1);
  expect(a.mock.calls[0][0].intersectionRatio).toBe(0.5);
  expect(b).toHaveBeenCalledTimes(1);
  one.remove();
  two.remove();
  expect(unsubscribe).toHaveBeenCalledTimes(1);
  environment.dispose();
});

test('ignores obsolete reads and resumes with a fresh measurement after background', () => {
  const frames = scheduler();
  const callbacks: Parameters<ALVisibilityHost['measureInWindow']>[0][] = [];
  const complete = () => {
    const callback = callbacks.shift();
    if (callback == null)
      throw new Error('Expected pending native measurement.');
    callback(0, 0, 100, 100);
  };
  const host: ALVisibilityHost = {
    measureInWindow: (callback) => {
      callbacks.push(callback);
    },
  };
  const emit = jest.fn();
  const environment = createNativeVisibilityEnvironment({
    ...frames,
    getRootBounds: () => root,
  });
  environment.start(() => 1000);
  const observation = environment.observeTarget(
    { getHost: () => host, getClippingHosts: () => [] },
    emit
  );
  frames.flush();
  observation.invalidate();
  complete();
  expect(emit).not.toHaveBeenCalled();
  frames.flush();
  environment.setActive(false);
  complete();
  expect(emit).not.toHaveBeenCalled();
  environment.setActive(true);
  frames.flush();
  complete();
  expect(emit).toHaveBeenCalledTimes(1);
  observation.invalidate();
  frames.flush();
  observation.remove();
  complete();
  expect(emit).toHaveBeenCalledTimes(1);
  environment.dispose();
});

test('measurement failures are unknown, not hidden, and explicit invalidation recovers', () => {
  const frames = scheduler(),
    emit = jest.fn();
  const host: ALVisibilityHost = {
    measureInWindow: jest.fn(() => {
      throw new Error('missing host');
    }),
  };
  const environment = createNativeVisibilityEnvironment({
    ...frames,
    getRootBounds: () => root,
  });
  environment.start(() => 1000);
  const observation = environment.observeTarget(
    { getHost: () => host, getClippingHosts: () => [] },
    emit
  );
  expect(() => frames.flush()).not.toThrow();
  expect(emit).not.toHaveBeenCalled();
  host.measureInWindow = (callback) => callback(0, 0, 100, 100);
  observation.invalidate();
  frames.flush();
  expect(emit).toHaveBeenCalledTimes(1);
  observation.remove();
  environment.dispose();
});
