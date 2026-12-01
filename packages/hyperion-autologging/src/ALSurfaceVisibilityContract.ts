/**
 * Copyright (c) Meta Platforms, Inc. and affiliates. All Rights Reserved.
 */

import type { ALLoggableEvent, ALMetadataValue } from './ALCommonTypes';

export interface ALSurfaceVisibilityCapability {
  readonly trackVisibilityThreshold?: number;
}

export interface ALVisibilityRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface ALVisibilitySample {
  readonly observedAt: number;
  readonly boundingClientRect: ALVisibilityRect;
  readonly intersectionRect: ALVisibilityRect;
  readonly rootBounds: ALVisibilityRect | null;
  readonly intersectionRatio: number;
  readonly isIntersecting: boolean;
}

export type ALSurfaceVisibilityEventBase<
  SurfaceData,
  Value = ALMetadataValue
> = ALLoggableEvent<Value> & {
  readonly surface: string;
  readonly surfaceData: SurfaceData;
} & (
    | { readonly event: 'surface_visible'; readonly isIntersecting: true }
    | { readonly event: 'surface_hidden'; readonly isIntersecting: false }
  );

function copyRect(rect: ALVisibilityRect): ALVisibilityRect | null {
  const { x, y, width, height } = rect;
  return Number.isFinite(x) &&
    Number.isFinite(y) &&
    Number.isFinite(width) &&
    Number.isFinite(height) &&
    width >= 0 &&
    height >= 0 &&
    Number.isFinite(x + width) &&
    Number.isFinite(y + height) &&
    Number.isFinite(width * height)
    ? { x, y, width, height }
    : null;
}

export function createVisibilitySample(
  target: ALVisibilityRect,
  root: ALVisibilityRect,
  clips: readonly ALVisibilityRect[],
  observedAt: number
): ALVisibilitySample | null {
  const bounds = copyRect(target);
  const rootBounds = copyRect(root);
  if (bounds == null || rootBounds == null || !Number.isFinite(observedAt))
    return null;
  let left = Math.max(bounds.x, rootBounds.x);
  let top = Math.max(bounds.y, rootBounds.y);
  let right = Math.min(
    bounds.x + bounds.width,
    rootBounds.x + rootBounds.width
  );
  let bottom = Math.min(
    bounds.y + bounds.height,
    rootBounds.y + rootBounds.height
  );
  for (const clip of clips) {
    const rect = copyRect(clip);
    if (rect == null) return null;
    left = Math.max(left, rect.x);
    top = Math.max(top, rect.y);
    right = Math.min(right, rect.x + rect.width);
    bottom = Math.min(bottom, rect.y + rect.height);
  }
  const intersectionRect = {
    x: left,
    y: top,
    width: Math.max(0, right - left),
    height: Math.max(0, bottom - top),
  };
  const area = bounds.width * bounds.height;
  const intersectionArea = intersectionRect.width * intersectionRect.height;
  return {
    observedAt,
    boundingClientRect: bounds,
    rootBounds,
    intersectionRect,
    intersectionRatio: area === 0 ? 0 : Math.min(1, intersectionArea / area),
    isIntersecting: intersectionArea > 0,
  };
}

/** Copies only geometry fields, never opaque native objects or adapter extras. */
export function normalizeVisibilitySample(
  sample: ALVisibilitySample
): ALVisibilitySample | null {
  try {
    const bounds = copyRect(sample.boundingClientRect);
    const intersection = copyRect(sample.intersectionRect);
    const root = sample.rootBounds == null ? null : copyRect(sample.rootBounds);
    if (
      bounds == null ||
      intersection == null ||
      (sample.rootBounds != null && root == null) ||
      !Number.isFinite(sample.observedAt)
    )
      return null;
    const area = bounds.width * bounds.height;
    const visibleArea = intersection.width * intersection.height;
    if (
      visibleArea > area ||
      !Number.isFinite(sample.intersectionRatio) ||
      sample.intersectionRatio !== (area === 0 ? 0 : visibleArea / area) ||
      sample.isIntersecting !== visibleArea > 0
    )
      return null;
    return {
      observedAt: sample.observedAt,
      boundingClientRect: bounds,
      intersectionRect: intersection,
      rootBounds: root,
      intersectionRatio: sample.intersectionRatio,
      isIntersecting: sample.isIntersecting,
    };
  } catch {
    return null;
  }
}
