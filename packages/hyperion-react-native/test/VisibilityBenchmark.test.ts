/**
 * Copyright (c) Meta Platforms, Inc. and affiliates. All Rights Reserved.
 */

import { createNativeVisibilityEnvironment } from '../src/ALNativeVisibilityEnvironment';
import type { ALVisibilityHost } from '../src/ALVisibilityEnvironment';
import { ALSurfaceVisibilityController } from 'hyperion-autologging/src/ALSurfaceVisibilityController';
import { performance } from 'node:perf_hooks';
import React from 'react';
import TestRenderer, { act } from 'react-test-renderer';
import { createAutoLoggingChannel } from 'hyperion-autologging/src/ALChannel';
import * as AutoLogging from '../src/AutoLogging';
import { ALSurface, reactNativeSurfaces } from '../src/ALSurface';
import {
  reactNativeSurfaceVisibility,
  useALSurfaceVisibilityTarget,
} from '../src/ALSurfaceVisibility';
import type { ALReactNativeEventMap } from '../src/ALTypes';

(
  globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

const benchmark =
  process.env.HYPERION_RUNTIME_BENCHMARK === '1' ? test : test.skip;

benchmark(
  'measures coalesced visibility CPU and adapter heap separately from native layout time',
  () => {
    const root = { x: 0, y: 0, width: 100, height: 100 };
    let frame: (() => void) | null = null,
      measurements = 0;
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

    const clip: ALVisibilityHost = {
      measureInWindow: (callback) => {
        measurements++;
        callback(0, 0, 100, 100);
      },
    };
    const controller = new ALSurfaceVisibilityController(0.5);
    environment.start(() => 1700000000000);
    const observations = Array.from({ length: 200 }, (_, index) => {
      const token = {},
        host: ALVisibilityHost = {
          measureInWindow: (callback) => {
            measurements++;
            callback(index % 100, 0, 100, 100);
          },
        };
      controller.add(token);
      return environment.observeTarget(
        { getHost: () => host, getClippingHosts: () => [clip] },
        (sample) => controller.update(token, sample)
      );
    });
    const samples: number[] = [];
    for (let batch = 0; batch < 100; batch++) {
      const started = performance.now();
      observations.forEach((observation) => observation.invalidate());
      const callback = frame;
      frame = null;
      callback?.();
      controller.flush();
      if (batch >= 20) samples.push((performance.now() - started) * 1000);
    }
    expect(measurements).toBe(201 * 100);
    samples.sort((a, b) => a - b);
    environment.dispose();
    console.log(
      JSON.stringify({
        visibility: {
          targets: 200,
          nodeSynchronousFrameP95Microseconds:
            samples[Math.floor(samples.length * 0.95)],
          nativeMeasurementsPerFrame: 201,
        },
      })
    );
  }
);

benchmark(
  'reports mounted visibility bindings and adapter memory above the same surface fixture',
  async () => {
    const gc = global.gc;
    if (gc == null) throw new Error('Run with --expose-gc.');
    const count = 1000;
    function BaseTarget() {
      return React.createElement('host');
    }
    function ObservedTarget() {
      return React.createElement('host', useALSurfaceVisibilityTarget());
    }
    const originalError = console.error;
    const errors = jest
      .spyOn(console, 'error')
      .mockImplementation((...args: unknown[]) => {
        if (!String(args[0]).includes('react-test-renderer is deprecated'))
          originalError(...args);
      });
    async function measure(observed: boolean) {
      const environment = createNativeVisibilityEnvironment({
        getRootBounds: () => ({ x: 0, y: 0, width: 100, height: 100 }),
        requestFrame: () => 1,
        cancelFrame: () => undefined,
      });
      AutoLogging.init({
        channel: createAutoLoggingChannel<ALReactNativeEventMap>(),
        plugins: [
          reactNativeSurfaces({ publishMutations: false }),
          reactNativeSurfaceVisibility({ environment }),
        ],
      });
      gc?.();
      const before = process.memoryUsage().heapUsed;
      let renderer: TestRenderer.ReactTestRenderer | undefined;
      const started = performance.now();
      await act(async () => {
        renderer = TestRenderer.create(
          React.createElement(
            React.Fragment,
            null,
            Array.from({ length: count }, (_, index) =>
              React.createElement(
                ALSurface,
                {
                  key: index,
                  name: `card-${index}`,
                  trackMount: false,
                  capability: observed
                    ? { trackVisibilityThreshold: 0.5 }
                    : undefined,
                },
                React.createElement(observed ? ObservedTarget : BaseTarget)
              )
            )
          ),
          { createNodeMock: () => ({ measureInWindow: () => undefined }) }
        );
      });
      const commitMicrosecondsPerElement =
        ((performance.now() - started) * 1000) / count;
      gc?.();
      const bytes = process.memoryUsage().heapUsed - before;
      await act(async () => renderer?.unmount());
      AutoLogging.dispose();
      return { bytes, commitMicrosecondsPerElement };
    }
    try {
      await measure(false);
      await measure(true);
      const baseline = await measure(false),
        observed = await measure(true);
      console.log(
        JSON.stringify({
          visibilityBindings: {
            environment: 'node-react-test-renderer-development',
            count,
            incrementalHeapBytesPerTarget:
              Math.max(0, observed.bytes - baseline.bytes) / count,
            baselineCommitMicrosecondsPerElement:
              baseline.commitMicrosecondsPerElement,
            observedCommitMicrosecondsPerElement:
              observed.commitMicrosecondsPerElement,
          },
        })
      );
    } finally {
      AutoLogging.dispose();
      errors.mockRestore();
    }
  }
);
