/**
 * Copyright (c) Meta Platforms, Inc. and affiliates. All Rights Reserved.
 */

import type { ALVisibilitySample } from './ALSurfaceVisibilityContract';

/** One surface lifetime; target Map order is committed registration order. */
export class ALSurfaceVisibilityController {
  private readonly targets = new Map<object, ALVisibilitySample | null>();
  private reported: boolean | undefined;
  private candidate = false;

  constructor(private threshold: number) {}

  add(token: object): void {
    this.targets.set(token, null);
  }

  update(token: object, sample: ALVisibilitySample): void {
    if (!this.targets.has(token)) return;
    const previous = this.targets.get(token);
    if (
      sample.isIntersecting &&
      (previous == null ||
        previous.isIntersecting !== sample.isIntersecting ||
        previous.intersectionRatio >= this.threshold !==
          sample.intersectionRatio >= this.threshold)
    ) {
      this.candidate = true;
    }
    this.targets.set(token, sample);
  }

  remove(token: object): void {
    this.targets.delete(token);
    if (this.targets.size === 0) {
      this.reported = undefined;
      this.candidate = false;
    }
  }

  setThreshold(threshold: number): void {
    this.threshold = threshold;
    this.reset();
  }

  reset(): void {
    for (const token of this.targets.keys()) this.targets.set(token, null);
    // Resume must wait for fresh geometry rather than reuse pre-pause samples.
    this.candidate = false;
  }

  flush(): ALVisibilitySample | null {
    let first: ALVisibilitySample | null = null;
    let visible: ALVisibilitySample | null = null;
    for (const sample of this.targets.values()) {
      if (sample == null) continue;
      first ??= sample;
      if (sample.isIntersecting) {
        visible = sample;
        break;
      }
    }
    const sample = visible ?? first;
    if (sample == null) return null;
    const changed = this.reported !== sample.isIntersecting;
    const publish = changed || this.candidate;
    this.candidate = false;
    this.reported = sample.isIntersecting;
    return publish ? sample : null;
  }
}
