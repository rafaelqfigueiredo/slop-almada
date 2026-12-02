import assert from 'node:assert/strict';
import test from 'node:test';
import { conditionStreets, smoothProfile, sampleAlong } from '../js/terrain-conditioning.js';

function slopedGrid(crossSlope) {
  const cols = 40, rows = 20, step = 8;
  const heights = Float32Array.from({ length: cols * rows }, (_, i) => 20 + Math.floor(i / cols) * step * crossSlope);
  return { cols, rows, step, minX: 0, minZ: 0, heights };
}

const heightAt = (grid, heights, x, z) => heights[Math.round(z / grid.step) * grid.cols + Math.round(x / grid.step)];

test('a moving average flattens a bump and keeps a straight ramp', () => {
  const bump = Array.from({ length: 41 }, (_, i) => (i === 20 ? 10 : 0));
  const smooth = smoothProfile(bump);
  assert.ok(smooth[20] < 1);
  assert.ok(Math.abs(smooth.reduce((a, b) => a + b) - 10) < 2);
  const ramp = Array.from({ length: 41 }, (_, i) => i * 0.5);
  assert.ok(Math.abs(smoothProfile(ramp)[20] - 10) < 1e-9);
});

test('street samples are spaced evenly and include both ends', () => {
  const samples = sampleAlong([[0, 0], [30, 0], [30, 10]], 4);
  assert.deepEqual(samples[0], { x: 0, z: 0 });
  assert.deepEqual(samples[samples.length - 1], { x: 30, z: 10 });
  assert.ok(samples.length >= 10 && samples.length <= 12);
});

test('conditioning at least halves the cross slope beside a street and leaves distant ground alone', () => {
  const grid = slopedGrid(0.2);
  const street = { width: 6, points: [[16, 80], [300, 80]] };
  const conditioned = conditionStreets(grid, [street]);
  const left = heightAt(grid, conditioned, 160, 72), right = heightAt(grid, conditioned, 160, 88);
  const before = Math.abs(heightAt(grid, grid.heights, 160, 72) - heightAt(grid, grid.heights, 160, 88));
  assert.ok(Math.abs(left - right) < before / 2, `${left} vs ${right}`);
  assert.ok(Math.abs(heightAt(grid, conditioned, 160, 80) - 20 - 80 * 0.2) < 0.01);
  assert.equal(heightAt(grid, conditioned, 160, 8), heightAt(grid, grid.heights, 160, 8));
});

test('conditioning does not touch the ground under stairs', () => {
  const grid = slopedGrid(0.2);
  const conditioned = conditionStreets(grid, [{ width: 2, steps: true, points: [[16, 80], [300, 80]] }]);
  assert.deepEqual(conditioned, grid.heights);
});

test('conditioning leaves the source grid unchanged', () => {
  const grid = slopedGrid(0.2);
  const before = Float32Array.from(grid.heights);
  conditionStreets(grid, [{ width: 6, points: [[16, 80], [300, 80]] }]);
  assert.deepEqual(grid.heights, before);
});
