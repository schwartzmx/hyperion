# React Native surface visibility (WIP)

Surface visibility is an opt-in plugin. It shares portable notification and geometry
contracts with the existing AutoLogging package; the web observer is unchanged.
It does not install JSX instrumentation, add native views, or discover React ancestors.

## Initialization

```tsx
import { Dimensions } from 'react-native';
import { AutoLogging } from 'hyperion-react-native/runtime';
import { reactNativeSurfaces } from 'hyperion-react-native/surfaces';
import { reactNativeSurfaceVisibility } from 'hyperion-react-native/surface-visibility';
import { createNativeVisibilityEnvironment } from 'hyperion-react-native/native-visibility';

AutoLogging.init({
  channel, // Application-owned AutoLogging channel.
  plugins: [
    reactNativeSurfaces(),
    reactNativeSurfaceVisibility({
      environment: createNativeVisibilityEnvironment({
        getRootBounds: () => ({ x: 0, y: 0, ...Dimensions.get('window') }),
        subscribeRootBounds: (invalidate) => {
          const subscription = Dimensions.addEventListener(
            'change',
            invalidate
          );
          return () => subscription.remove();
        },
      }),
    }),
  ],
});
```

Initialize before mounting targets. Omitting the plugin installs no measurement
environment, frames, or visibility subscriptions. An existing AppState lifecycle
plugin can pause measurement while inactive without another native AppState listener.
Without that lifecycle plugin, the application owns foreground eligibility.

## Attaching targets and clipping viewports

```tsx
import { View, ScrollView } from 'react-native';
import { ALSurface } from 'hyperion-react-native/surfaces';
import { useALSurfaceVisibilityTarget } from 'hyperion-react-native/surface-visibility';
import { useALVisibilityViewport } from 'hyperion-react-native/visibility-viewport';

function Card({ viewport }) {
  const target = useALSurfaceVisibilityTarget<View>({ viewports: [viewport] });
  return (
    <View ref={target.ref} onLayout={target.onLayout} collapsable={false} />
  );
}

function Screen() {
  const viewport = useALVisibilityViewport<View>();
  return (
    <View ref={viewport.ref} onLayout={viewport.onLayout} collapsable={false}>
      <ScrollView onScroll={viewport.onScroll} scrollEventThrottle={16}>
        <ALSurface name="card" capability={{ trackVisibilityThreshold: 0.5 }}>
          <Card viewport={viewport.viewport} />
        </ALSurface>
      </ScrollView>
    </View>
  );
}
```

The application supplies measurable hosts (`measureInWindow`) and every clipping
viewport, including outer scroll containers. Pass application `ref`, `onLayout`, or
`onScroll` callbacks in hook options to compose them. Their receivers, arguments,
return values, exceptions, and React 19 callback-ref cleanup remain intact.
Hooks retain stable callback identities with the latest committed callbacks.

Choose `collapsable={false}` when necessary to keep an actual native host. A
ScrollView composite ref is not assumed to expose View measurement methods. These
bindings do not manufacture native handles or add wrapper views. When automatic UI
observation includes `onScroll`, an attached scroll callback also participates in
that independently configured UI event family.

## Notification semantics

- A finite threshold greater than zero and at most one enables observation. Zero,
  missing, or invalid thresholds disable it, preserving current web zero behavior.
- Visibility means positive geometric intersection, not meeting the threshold.
  A 50% threshold can emit `surface_visible` at 20% intersection, then another
  visible notification when crossing 50%.
- Multiple committed targets aggregate as "any target intersects." The first
  registered intersecting target represents visible geometry; otherwise the first
  measured target represents hidden geometry. Notifications coalesce per JS turn.
- Threshold changes restart observation without manufacturing surface mount events.
- Unmount, disposal, missing native hosts, and backgrounding do not synthesize hidden
  notifications. Native callbacks from obsolete registrations are ignored.
- This is geometry, not occlusion, navigation focus, active-tab, or dwell-time tracking.
  Animation-only movement requires explicit adapter invalidation; there is no polling.

## Event shape

`al_surface_visibility_event` extends the existing indexed/timestamped event contract:

```ts
{
  event: 'surface_visible' | 'surface_hidden';
  isIntersecting: boolean; // Matches the event discriminant.
  surface: string; // Includes non-interactive ancestry.
  surfaceData: ALSurfaceDataNode;
  visibilityBasis: 'geometry';
  intersectionEntry: {
    observedAt: number; // Epoch milliseconds, also eventTimestamp.
    boundingClientRect: { x: number; y: number; width: number; height: number };
    intersectionRect: { x: number; y: number; width: number; height: number };
    rootBounds: { x: number; y: number; width: number; height: number } | null;
    intersectionRatio: number;
    isIntersecting: boolean;
  };
  eventTimestamp: number;
  eventIndex: number;
  metadata: SurfaceMetadata;
  relatedEventIndex?: number; // Only a mount event that was actually published.
}
```

Geometry contains scalar copies, never native objects or DOM fields. `getElements()`
remains the shared frozen empty collection. Surface metadata and lifecycle publication
remain independent of visibility. The subscriber owns transport and policy.

## Adapter and performance boundaries

The structural environment owns measurement, invalidation, and cancellation. The
provided adapter batches invalidations onto one animation frame, shares clipping-host
measurements within that frame, and permits at most one in-flight read per target.
It subscribes to viewport changes only with active targets. No `react-native` import
exists in the portable publisher or adapter.

Native asynchronous reads are not an atomic layout snapshot. Missing or failing reads
remain unknown until a later invalidation. JS timings exclude native layout/callback
latency; the Node synchronous benchmark is not a release-Hermes frame-time guarantee.
Existing runtime and complete-bundle budgets are not relaxed for this feature.

```sh
npm test --workspace hyperion-react-native -- --runInBand
npm run benchmark:runtime --workspace hyperion-react-native
npm run benchmark:visibility --workspace hyperion-react-native
npm run benchmark:visibility:hermes --workspace hyperion-react-native
npm run benchmark:split:ios --workspace hyperion-react-native-testapp
npm run build:mobile
```

New split entries have named exports and stable default objects for conditional loaders.
Load only required plugins. The aggregate entry intentionally includes all capabilities.
Generated JavaScript lives in root `dist-mobile`; it contains no source maps or Flow
declarations. This remains WIP until complete-bundle and release-device checks pass.

## Initial validation (December 1, 2026)

Web generation was byte-identical across all 19 baseline JavaScript artifacts.
Mobile unit tests, package/test-app type checks, targeted lint/format checks, and
web/mobile builds passed. The complete root test run failed only in an existing DOM
test whose external `example.com` request was denied by the host environment.

Existing UI benchmark results (Node development renderer; microseconds P95 except heap):

| Measurement                            | Before |  After | Existing ceiling |
| -------------------------------------- | -----: | -----: | ---------------: |
| Disabled JSX                           |  0.009 |  0.009 |                1 |
| Initialized, no UI plugin              |  0.058 |  0.010 |                1 |
| Non-interactable JSX                   |  0.196 |  0.114 |                3 |
| Wrapper installation                   |  0.020 |  0.022 |                8 |
| Cloned observed element                |  1.740 |  1.120 |               15 |
| Handler dispatch                       |  1.106 |  0.361 |               15 |
| Unique native event dispatch           |  1.092 |  0.912 |               15 |
| Render/commit                          | 24.944 | 24.717 |               60 |
| Incremental heap per UI wrapper, bytes |   2264 |   2313 |             4096 |

The final runtime rerun was isolated from native builds and bundle compilation.
No UI observation code was changed. Timing differences include ordinary benchmark
noise; these are not release-device results or claims of speed improvements.

The 200-target synchronous adapter benchmark measured 0.866 ms P95 per batch with
201 host measurements (200 targets and one shared clip). A 1,000-surface Node fixture
measured approximately 4,064 additional heap bytes per observed target and average
commit times of 17.34 us baseline / 27.95 us observed. These exceed the proposed
1,024-byte visibility bookkeeping target and need optimization before landing.

The visibility publisher, adapter, and viewport split profile adds 14,132 Metro
bytes and 26,742 Hermes bytes above the minimal runtime. Omitting the visibility
entries excludes its implementation marker. The complete fixture grew from 51,423
to 64,773 Metro bytes and from 79,423 to 104,660 Hermes bytes. Existing ceilings are
50,000 / 85,000 bytes; they remain unchanged and currently fail. The initial Hermes
baseline is a previously generated report; the final bytecode was freshly compiled.

The iOS native build and JS bundle build succeeded. The simulator fixture rendered
and showed its first native visibility event; scrolling/tapping validation remains
manual because automated UI access was denied. The reproducible optimized Hermes
CLI runner completed and measured 1.5 ms P95 for 200 synchronous targets, above the
proposed 1 ms frame budget. This excludes native layout and asynchronous callback
latency and is not a release-device scrolling result. Before landing: reduce adapter/binding allocation and split-bundle
size, then validate actual scrolling, callback latency, and frame timing on device.
