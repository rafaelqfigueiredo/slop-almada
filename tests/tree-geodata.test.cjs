const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const test = require('node:test');
const { Script } = require('node:vm');
const { gunzipSync, gzipSync } = require('node:zlib');
const { loadModule } = require('./helpers/module.cjs');

const compressed = readFileSync(join(__dirname, '../js/tree-geodata.bin.gz'));
const source = readFileSync(join(__dirname, '../js/tree-geodata.js'), 'utf8')
  .replace('import.meta.url', JSON.stringify('https://example.test/city/js/tree-geodata.js'))
  .replace(/^export const /gm, 'const ');
const script = new Script(`(async () => { ${source}\nreturn { REAL_TREES, TREE_CROWNS }; })()`);

function loadTrees(bytes = compressed, status = 200) {
  return script.runInNewContext({ URL, Response, DecompressionStream, Float32Array,
    fetch: async url => {
      assert.equal(url.href, 'https://example.test/city/js/tree-geodata.bin.gz');
      return new Response(bytes, { status });
    }
  });
}
const trees = loadTrees();

test('survey tree locations are unique, quantized and inside the world', async () => {
  const { REAL_TREES } = await trees;
  assert.ok(REAL_TREES instanceof Float32Array);
  assert.equal(REAL_TREES.length, 6248 * 2);
  const { WORLD_BOUNDS } = loadModule(readFileSync(join(__dirname, '../js/world-config.js'), 'utf8'));
  const seen = new Set();
  for (let i = 0; i < REAL_TREES.length; i += 2) {
    const x = REAL_TREES[i], z = REAL_TREES[i + 1];
    assert.ok(Number.isInteger(x * 2) && Number.isInteger(z * 2));
    assert.ok(x >= WORLD_BOUNDS.minX && x <= WORLD_BOUNDS.maxX && z >= WORLD_BOUNDS.minZ && z <= WORLD_BOUNDS.maxZ);
    const key = `${x},${z}`;
    assert.ok(!seen.has(key), 'Quantized locations must not create duplicate trees.');
    seen.add(key);
  }
});

test('canopy crowns carry plausible quantized heights and radii for most trees', async () => {
  const { REAL_TREES, TREE_CROWNS } = await trees;
  assert.ok(TREE_CROWNS instanceof Float32Array);
  assert.equal(TREE_CROWNS.length, REAL_TREES.length);
  let measured = 0;
  for (let i = 0; i < TREE_CROWNS.length; i += 2) {
    const height = TREE_CROWNS[i], radius = TREE_CROWNS[i + 1];
    assert.ok(Number.isInteger(height * 2) && height >= 0 && height <= 127.5);
    assert.ok(Number.isInteger(radius * 2) && radius >= 0 && radius <= 15.5);
    assert.ok(height === 0 || height >= 2.5, 'a measured crown is at least the canopy threshold');
    if (height > 0) measured++;
  }
  assert.ok(measured > TREE_CROWNS.length / 4, 'the LiDAR canopy measures most trees');
});

test('tree data reports HTTP and gzip failures', async () => {
  await assert.rejects(loadTrees(compressed, 404), /Tree data request failed: 404/);
  await assert.rejects(loadTrees(Buffer.from('not gzip')));
});

test('tree data rejects damaged headers, truncated streams and trailing bytes', async () => {
  const data = gunzipSync(compressed);
  const badVersion = Buffer.from(data);
  badVersion[3]++;
  const badOffset = Buffer.from(data);
  badOffset.writeUInt32LE(data.length, 8);
  const badCount = Buffer.from(data);
  badCount.writeUInt32LE(data.length, 4);
  const overlong = Buffer.from(data);
  overlong.fill(128, 12, 17);
  for (const invalid of [data.subarray(0, 8), badVersion, badOffset, badCount, overlong,
    data.subarray(0, data.length - 1), Buffer.concat([data, Buffer.from([0])])]) {
    await assert.rejects(loadTrees(gzipSync(invalid)), /Invalid tree data/);
  }
});
