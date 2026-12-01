/**
 * Copyright (c) Meta Platforms, Inc. and affiliates. All Rights Reserved.
 */

/* global print */
import { createNativeVisibilityEnvironment } from '../dist/ALNativeVisibilityEnvironment.js';
import { ALSurfaceVisibilityController } from '../../hyperion-autologging/src/ALSurfaceVisibilityController.js';

const root = { x: 0, y: 0, width: 100, height: 100 };
let frame = null;
const environment = createNativeVisibilityEnvironment({
  getRootBounds: () => root,
  requestFrame: (callback) => {
    frame = callback;
    return 1;
  },
  cancelFrame: () => {
    frame = null;
  },
});
const clip = { measureInWindow: (callback) => callback(0, 0, 100, 100) };
const controller = new ALSurfaceVisibilityController(0.5);
environment.start(Date.now);
const observations = Array.from({ length: 200 }, (_, index) => {
  const token = {};
  const host = {
    measureInWindow: (callback) => callback(index % 100, 0, 100, 100),
  };
  controller.add(token);
  return environment.observeTarget(
    { getHost: () => host, getClippingHosts: () => [clip] },
    (sample) => controller.update(token, sample)
  );
});
const samples = [];
for (let sample = 0; sample < 100; sample++) {
  const started = Date.now();
  for (let batch = 0; batch < 20; batch++) {
    observations.forEach((observation) => observation.invalidate());
    const callback = frame;
    frame = null;
    callback();
    controller.flush();
  }
  if (sample >= 20) samples.push((Date.now() - started) / 20);
}
samples.sort((a, b) => a - b);
environment.dispose();
print(
  JSON.stringify({
    environment: 'optimized-hermes-cli-synchronous-hosts',
    targets: 200,
    frameP95Milliseconds: samples[Math.floor(samples.length * 0.95)],
    excludesNativeMeasurementLatency: true,
  })
);
