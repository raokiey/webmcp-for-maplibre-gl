// Command: node --test
import assert from 'node:assert/strict';
import test from 'node:test';
import { registerMapLibreTools } from './maplibre-webmcp.mjs';

test('地物のツールは、移動後の描画を待ってから実行する', async () => {
  let rendered = [{ id: 1, layer: { id: 'spots' }, properties: { name: '移動前' } }];
  const highlighted = [];
  const map = {
    getLayer: (id) => ({ id, type: 'circle', source: id }),
    queryRenderedFeatures: () => rendered,
    setFeatureState: ({ id }) => highlighted.push(id),
    triggerRepaint() {},
    once(type, listener) {
      setTimeout(() => {
        rendered = [{ id: 2, layer: { id: 'spots' }, properties: { name: '移動後' } }];
        listener();
      }, 10);
    },
  };
  const tools = {};
  await registerMapLibreTools(map, {
    context: { registerTool: (tool) => { tools[tool.name] = tool; } },
    publicLayers: ['spots'],
    attributeAllowlist: { spots: ['name'] },
  });
  const run = async (name, input) => JSON.parse(await tools[`maplibre_${name}`].execute(input));

  const { features } = await run('list_features', {});
  assert.deepEqual(features.map(({ properties }) => properties.name), ['移動後']);

  assert.match((await run('set_feature_state', { layerId: 'spots', featureId: 1 })).error, /not currently rendered/);
  assert.equal((await run('set_feature_state', { layerId: 'spots', featureId: 2 })).highlighted, true);
  assert.deepEqual(highlighted, [2]);
});

test('公開レイヤーの絞り込みでは、許可した属性だけを使える', async () => {
  let filter;
  const map = {
    getLayer: (id) => ({ id, type: 'circle', source: id }),
    getFilter: () => filter,
    setFilter: (_, value) => { filter = value ?? undefined; },
  };
  const tools = {};
  await registerMapLibreTools(map, {
    context: { registerTool: (tool) => { tools[tool.name] = tool; } },
    publicLayers: ['shops'],
    writableLayers: ['shops', 'private'],
    attributeAllowlist: { shops: ['name'] },
  });
  const run = (value, layerId = 'shops') =>
    JSON.parse(tools.maplibre_set_layer.execute({ layerId, filter: value }));

  for (const rejected of [
    ['==', ['get', 'secret'], 'gold'],
    ['==', 'secret', 'gold'],
    ['in', 'secret', 'gold', 'silver'],
    ['has', 'secret'],
    ['!has', 'secret'],
    ['all', ['==', 'name', 'A'], ['>', 'secret', 1]],
    ['==', ['get', ['concat', 'sec', 'ret']], 'gold'],
    ['==', ['get', 'secret', ['properties']], 'gold'],
    ['filter-==', 'secret', 'gold'],
  ]) {
    assert.match(run(rejected).error ?? '', /only attributes the site allowed/, JSON.stringify(rejected));
    assert.equal(filter, undefined);
  }
  for (const accepted of [
    ['==', ['get', 'name'], 'A'],
    ['==', 'name', 'A'],
    ['in', 'A', ['get', 'name']],
    ['match', ['get', 'name'], ['A', 'B'], true, false],
    ['==', '$type', 'Point'],
    null,
  ]) {
    assert.equal(run(accepted).ok, true, JSON.stringify(accepted));
  }
  // No feature search on a non-public layer, hence no restriction
  assert.equal(run(['==', ['get', 'secret'], 'gold'], 'private').ok, true);
});
