/**
 * Copyright (c) Meta Platforms, Inc. and affiliates. All Rights Reserved.
 */

import {
  createVisibilitySample,
  normalizeVisibilitySample,
} from '../src/ALSurfaceVisibilityContract';
import { ALSurfaceVisibilityController } from '../src/ALSurfaceVisibilityController';

const root = { x: 0, y: 0, width: 100, height: 100 };
const sample = (ratio: number) => {
  const value = createVisibilitySample(
    { ...root, x: (1 - ratio) * 100 },
    root,
    [],
    1000
  );
  if (value == null) throw new Error('Expected valid sample.');
  return value;
};

test('intersection, not threshold qualification, controls visible/hidden', () => {
  const controller = new ALSurfaceVisibilityController(0.5);
  const token = {};
  controller.add(token);
  expect(controller.flush()).toBeNull();
  expect(
    [0, 0.2, 0.6, 0.3, 0].map((ratio) => {
      controller.update(token, sample(ratio));
      return controller.flush()?.isIntersecting;
    })
  ).toEqual([false, true, true, true, false]);
  controller.update(token, sample(0));
  expect(controller.flush()).toBeNull();
});

test('aggregates targets in registration order and forgets removed targets', () => {
  const controller = new ALSurfaceVisibilityController(0.5);
  const a = {},
    b = {};
  controller.add(a);
  controller.add(b);
  controller.update(b, sample(0.8));
  controller.update(a, sample(0.2));
  expect(controller.flush()?.intersectionRatio).toBe(0.2);
  controller.update(b, sample(0));
  expect(controller.flush()).toBeNull();
  controller.update(b, sample(0.8));
  expect(controller.flush()?.isIntersecting).toBe(true);
  controller.remove(a);
  expect(controller.flush()).toBeNull();
  controller.update(b, sample(0));
  expect(controller.flush()?.isIntersecting).toBe(false);
  controller.remove(b);
  controller.update(b, sample(1));
  expect(controller.flush()).toBeNull();
});

test('clips geometry against every viewport and rejects invalid measurements', () => {
  const result = createVisibilitySample(
    root,
    root,
    [
      { ...root, width: 50 },
      { ...root, height: 50 },
    ],
    1000
  );
  expect(result?.intersectionRatio).toBe(0.25);
  expect(
    createVisibilitySample({ ...root, width: NaN }, root, [], 1000)
  ).toBeNull();
  expect(
    createVisibilitySample({ ...root, width: 0 }, root, [], 1000)
      ?.isIntersecting
  ).toBe(false);
  expect(
    normalizeVisibilitySample({ ...sample(1), target: {} } as never)
  ).toEqual(sample(1));
  expect(
    normalizeVisibilitySample({ ...sample(1), intersectionRatio: NaN })
  ).toBeNull();
});
