/**
 * Copyright (c) Meta Platforms, Inc. and affiliates. All Rights Reserved.
 */

const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const babel = require('@babel/core');

const packageRoot = path.resolve(__dirname, '..');
const source = path.join(__dirname, 'visibility-frame.mjs');
const output = path.join(packageRoot, 'dist', 'visibility-frame.benchmark.js');
const bytecode = path.join(
  packageRoot,
  'dist',
  'visibility-frame.benchmark.hbc'
);
const hermesDirectory = path.resolve(
  packageRoot,
  '../hyperion-react-native-testapp/node_modules/react-native/sdks/hermesc/osx-bin'
);

run(process.execPath, [
  path.resolve(packageRoot, '../../node_modules/rollup/dist/bin/rollup'),
  source,
  '--file',
  output,
  '--format',
  'iife',
  '--plugin',
  'node-resolve',
]);
const transformed = babel.transformFileSync(output, {
  babelrc: false,
  configFile: false,
  presets: [
    [
      require.resolve('@babel/preset-env'),
      { targets: { ie: '11' }, modules: false },
    ],
  ],
});
fs.writeFileSync(output, transformed.code);
run(path.join(hermesDirectory, 'hermesc'), [
  '-w',
  '-emit-binary',
  '-O',
  '-out',
  bytecode,
  output,
]);
run(path.join(hermesDirectory, 'hermes'), [bytecode]);

function run(command, args) {
  const result = spawnSync(command, args, {
    cwd: packageRoot,
    stdio: 'inherit',
  });
  if (result.error != null) throw result.error;
  if (result.status !== 0)
    throw new Error(
      `${path.basename(command)} failed (${result.signal ?? result.status}).`
    );
}
