/**
 * Copyright (c) Meta Platforms, Inc. and affiliates. All Rights Reserved.
 */

import type { ALSurfaceDataNode } from './ALSurfaceData';

export interface SurfaceVisibilityCommit {
  readonly data: ALSurfaceDataNode;
  readonly threshold?: number;
  readonly mountIndex?: number;
}

interface Observer {
  commit(value: SurfaceVisibilityCommit): void;
  remove(data: ALSurfaceDataNode): void;
}
let observer: Observer | null = null;

export function observeSurfaceCommits(value: Observer): () => void {
  if (observer != null)
    throw new Error('Surface visibility is already installed.');
  observer = value;
  return () => {
    if (observer === value) observer = null;
  };
}

export function commitSurfaceVisibility(
  data: ALSurfaceDataNode,
  threshold?: number,
  mountIndex?: number
): void {
  if (observer != null) observer.commit({ data, threshold, mountIndex });
}

export function removeSurfaceVisibility(data: ALSurfaceDataNode): void {
  observer?.remove(data);
}
