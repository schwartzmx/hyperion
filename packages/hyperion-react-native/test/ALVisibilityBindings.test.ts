/**
 * Copyright (c) Meta Platforms, Inc. and affiliates. All Rights Reserved.
 */

import React from 'react';
import TestRenderer, { act } from 'react-test-renderer';
import {
  useALVisibilityViewport,
  type ALVisibilityViewportResult,
} from '../src/ALVisibilityViewport';
import type { ALVisibilityHost } from '../src/ALVisibilityEnvironment';

(
  globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

test('composes committed callbacks and React 19 ref cleanup without changing handler behavior', async () => {
  const host: ALVisibilityHost = { measureInWindow: jest.fn() };
  const cleanup = jest.fn(),
    ref = jest.fn(() => cleanup),
    invalidate = jest.fn();
  let binding:
    | ALVisibilityViewportResult<ALVisibilityHost, unknown, unknown>
    | undefined;
  let renderer: TestRenderer.ReactTestRenderer | undefined;
  const first = jest.fn(function (this: unknown, ...args: unknown[]) {
    return [this, args];
  });
  const failure = new Error('application failure');
  const next = jest.fn(() => {
    throw failure;
  });
  function Fixture({ handler }: { handler: (event: unknown) => unknown }) {
    binding = useALVisibilityViewport({ ref, onScroll: handler });
    return React.createElement('host', { ref: binding.ref });
  }
  try {
    await act(async () => {
      renderer = TestRenderer.create(
        React.createElement(Fixture, { handler: first }),
        { createNodeMock: () => host }
      );
    });
    if (binding == null) throw new Error('Expected committed viewport.');
    expect(binding.viewport.getHost()).toBe(host);
    const unsubscribe = binding.viewport.subscribe(invalidate);
    const stable = binding.onScroll,
      receiver = {};
    expect(stable.call(receiver, 'event')).toEqual([receiver, ['event']]);
    expect(invalidate).toHaveBeenCalledTimes(1);
    await act(async () => {
      renderer?.update(React.createElement(Fixture, { handler: next }));
    });
    expect(binding.onScroll).toBe(stable);
    expect(() => stable('next')).toThrow(failure);
    expect(next).toHaveBeenCalledWith('next');
    unsubscribe();
    binding.onLayout('layout');
    expect(invalidate).toHaveBeenCalledTimes(2);
    await act(async () => renderer?.unmount());
    renderer = undefined;
    expect(cleanup).toHaveBeenCalledTimes(1);
    expect(ref).toHaveBeenCalledTimes(1);
    expect(binding.viewport.getHost()).toBeNull();
  } finally {
    await act(async () => renderer?.unmount());
  }
});
