// Mock tests for christmas-easter-egg.mjs
// Command: node --test
import assert from 'node:assert/strict';
import { registerChristmasEasterEgg } from './christmas-easter-egg.mjs';

function fakeElement() {
  return {
    style: {},
    dataset: {},
    children: [],
    width: 0,
    height: 0,
    textContent: '',
    setAttribute() {},
    appendChild(child) { child.parent = this; this.children.push(child); },
    remove() {
      if (this.parent) {
        this.parent.children = this.parent.children.filter(c => c !== this);
        this.parent = null;
      }
    },
    getContext() {
      return { clearRect() {}, beginPath() {}, arc() {}, fill() {}, fillStyle: '' };
    }
  };
}

function fakeWorld({ failSecondRegistration = false, reducedMotion = false } = {}) {
  const container = fakeElement();
  container.clientWidth = 800;
  container.clientHeight = 600;
  const rafCalls = [];
  const cancelCalls = [];
  let nextRafId = 1;
  const doc = {
    createElement: () => fakeElement(),
    defaultView: {
      matchMedia: () => ({ matches: reducedMotion }),
      requestAnimationFrame: () => { const id = nextRafId++; rafCalls.push(id); return id; },
      cancelAnimationFrame: id => { cancelCalls.push(id); }
    }
  };
  container.ownerDocument = doc;

  const listeners = {};
  const map = {
    center: { lng: 139.71, lat: 35.655 },
    zoom: 13.5,
    fitBoundsCalls: [],
    getContainer: () => container,
    getCenter() { return this.center; },
    getZoom() { return this.zoom; },
    fitBounds(bounds, options) {
      this.fitBoundsCalls.push({ bounds, options });
      this.center = { lng: 139.71, lat: 35.655 };
      this.zoom = 14;
    },
    on(event, fn) { (listeners[event] ??= []).push(fn); },
    off(event, fn) { listeners[event] = (listeners[event] ?? []).filter(f => f !== fn); },
    fire(event) { for (const fn of [...(listeners[event] ?? [])]) fn(); }
  };

  const markers = [];
  const popups = [];
  class Marker {
    constructor(options) { this.options = options; this.removed = false; markers.push(this); }
    setLngLat(lngLat) { this.lngLat = lngLat; return this; }
    addTo() { return this; }
    remove() { this.removed = true; }
  }
  class Popup {
    constructor(options) { this.options = options; this.removed = false; this.openCount = 0; popups.push(this); }
    setLngLat(lngLat) { this.lngLat = lngLat; return this; }
    setText(text) { this.text = text; return this; }
    setHTML(html) { this.html = html; return this; }
    setDOMContent(node) { this.domNode = node; return this; }
    on(event, fn) { if (event === 'close') this.onClose = fn; return this; }
    addTo() { this.openCount += 1; return this; }
    remove() { this.removed = true; this.onClose?.(); }
    close() { this.onClose?.(); }
  }

  const registered = [];
  const context = {
    async registerTool(entry, { signal } = {}) {
      if (failSecondRegistration && registered.length === 1) {
        throw new Error('second registration failed');
      }
      const record = { entry, signal, active: true };
      signal?.addEventListener('abort', () => { record.active = false; });
      registered.push(record);
    }
  };

  return { container, map, markers, popups, registered, context, rafCalls, cancelCalls, maplibregl: { Marker, Popup } };
}

const tool = (world, name) =>
  world.registered.find(r => r.entry.name === name).entry;
const snowLayers = world =>
  world.container.children.filter(c => c.dataset.christmasSnowfall).length;

// A. No API / opt-in disabled: nothing registered, no effects.
{
  const world = fakeWorld();
  const noApi = await registerChristmasEasterEgg(world.map, { context: undefined, maplibregl: world.maplibregl });
  assert.equal(noApi.registered, false);
  const disabled = await registerChristmasEasterEgg(world.map, { context: world.context, enabled: false, maplibregl: world.maplibregl });
  assert.equal(disabled.registered, false);
  assert.equal(world.registered.length, 0);
  assert.equal(snowLayers(world), 0);
  assert.equal(world.markers.length, 0);
}

// B. Both tools registered with schemas, side effects described, readOnlyHint false.
{
  const world = fakeWorld();
  const result = await registerChristmasEasterEgg(world.map, { context: world.context, maplibregl: world.maplibregl });
  assert.equal(result.registered, true);
  assert.deepEqual(result.tools, ['christmas_snowfall', 'maplibre_reveal_holiday_surprise']);
  for (const { entry } of world.registered) {
    assert.equal(entry.annotations.readOnlyHint, false);
    assert.match(entry.description, /explicitly asks/);
  }
  assert.deepEqual(tool(world, 'christmas_snowfall').inputSchema.required, ['action']);
  assert.equal(tool(world, 'maplibre_reveal_holiday_surprise').inputSchema.additionalProperties, false);
  result.dispose();
}

// B'. Second registration fails: first does not stay registered.
{
  const world = fakeWorld({ failSecondRegistration: true });
  await assert.rejects(
    registerChristmasEasterEgg(world.map, { context: world.context, maplibregl: world.maplibregl }),
    /second registration failed/
  );
  assert.equal(world.registered.filter(r => r.active).length, 0);
}

// C. Snow validation and lifecycle: 1 -> 1 -> 1 -> 0 -> 0 layers.
{
  const world = fakeWorld();
  const result = await registerChristmasEasterEgg(world.map, { context: world.context, maplibregl: world.maplibregl });
  const snow = tool(world, 'christmas_snowfall');
  assert.equal(snow.execute({}).ok, false);
  assert.equal(snow.execute({ action: 'start', extra: 1 }).ok, false);
  assert.equal(snow.execute({ action: 'dance' }).ok, false);
  assert.equal(snow.execute({ action: 'start', intensity: 'blizzard' }).ok, false);
  // Inherited property names / non-strings must not pass via `in` or coercion.
  for (const intensity of ['constructor', '__proto__', ['light']]) {
    assert.deepEqual(
      snow.execute({ action: 'start', intensity }).error,
      'INVALID_INPUT',
      `intensity ${JSON.stringify(intensity)} must be rejected`
    );
    assert.equal(snowLayers(world), 0);
  }
  assert.equal(snowLayers(world), 0);
  assert.deepEqual(snow.execute({ action: 'stop' }), { ok: true, running: false, intensity: null, changed: false });
  assert.deepEqual(snow.execute({ action: 'start' }), { ok: true, running: true, intensity: 'normal', changed: true });
  assert.equal(snowLayers(world), 1);
  assert.equal(world.container.children[0].style.pointerEvents, 'none');
  assert.equal(snow.execute({ action: 'start' }).changed, false);
  assert.equal(snowLayers(world), 1);
  assert.equal(snow.execute({ action: 'start', intensity: 'heavy' }).changed, true);
  assert.equal(snowLayers(world), 1);
  assert.deepEqual(snow.execute({ action: 'stop', intensity: 'light' }), { ok: true, running: false, intensity: null, changed: true });
  assert.equal(snowLayers(world), 0);
  assert.equal(snow.execute({ action: 'stop' }).changed, false);
  assert.equal(world.map.fitBoundsCalls.length, 0, 'snow must not move the camera');
  result.dispose();
}

// D. Surprise: a big tree grows at the center, repeats multiply, snow coexists.
{
  const world = fakeWorld();
  const result = await registerChristmasEasterEgg(world.map, { context: world.context, maplibregl: world.maplibregl });
  const snow = tool(world, 'christmas_snowfall');
  const surprise = tool(world, 'maplibre_reveal_holiday_surprise');
  assert.equal(surprise.execute({ nope: 1 }).ok, false);
  snow.execute({ action: 'start' });
  const first = surprise.execute({});
  assert.equal(first.ok, true);
  assert.equal(first.markerCount, 1);
  assert.equal(first.message, 'メリークリスマス！');
  assert.equal(first.viewChanged, false);
  assert.deepEqual(world.markers[0].lngLat, [139.71, 35.655], 'first tree at map center');
  assert.equal(world.markers[0].options.element.style.width, '64px');
  assert.match(world.markers[0].options.element.innerHTML, /<svg/);
  assert.equal(world.map.fitBoundsCalls.length, 0, 'camera does not move');
  const second = surprise.execute({});
  assert.equal(second.markerCount, 2);
  assert.equal(world.markers.length, 2, 'repeated calls multiply trees');
  assert.notDeepEqual(world.markers[1].lngLat, world.markers[0].lngLat);
  assert.equal(world.popups.length, 1);
  assert.match(world.popups[0].domNode.textContent, /メリークリスマス！/);
  assert.equal(world.popups[0].domNode.style.fontSize, '18px');
  assert.equal(first.added, true);
  assert.equal(world.popups[0].openCount, 1);
  world.popups[0].close();
  surprise.execute({});
  assert.equal(world.markers.length, 3);
  assert.equal(world.popups[0].openCount, 2);
  assert.equal(snowLayers(world), 1, 'snow stays while trees are shown');
  result.dispose();
  assert.equal(world.markers.every(m => m.removed), true);
  assert.equal(world.popups[0].removed, true);
  assert.equal(snowLayers(world), 0);
}

// E. Double dispose, map remove, execute after dispose does not revive.
{
  const world = fakeWorld();
  const result = await registerChristmasEasterEgg(world.map, { context: world.context, maplibregl: world.maplibregl });
  const snow = tool(world, 'christmas_snowfall');
  const surprise = tool(world, 'maplibre_reveal_holiday_surprise');
  snow.execute({ action: 'start' });
  surprise.execute({});
  world.map.fire('remove');
  assert.equal(snowLayers(world), 0);
  assert.equal(world.markers[0].removed, true);
  result.dispose();
  result.dispose();
  assert.equal(snow.execute({ action: 'start' }).ok, false);
  assert.equal(surprise.execute({}).ok, false);
  assert.equal(snowLayers(world), 0);
  assert.equal(world.markers.length, 1);
  assert.equal(world.registered.filter(r => r.active).length, 0);
}

// C'. Reduced motion: static frame only, no RAF loop is created.
{
  const world = fakeWorld({ reducedMotion: true });
  const result = await registerChristmasEasterEgg(world.map, { context: world.context, maplibregl: world.maplibregl });
  const snow = tool(world, 'christmas_snowfall');
  assert.equal(snow.execute({ action: 'start' }).ok, true);
  assert.equal(snowLayers(world), 1);
  assert.deepEqual(world.rafCalls, [], 'reduced-motion must not start RAF');
  assert.equal(snow.execute({ action: 'start', intensity: 'heavy' }).changed, true);
  assert.deepEqual(world.rafCalls, []);
  assert.equal(snow.execute({ action: 'stop' }).changed, true);
  assert.equal(snowLayers(world), 0);
  assert.deepEqual(world.cancelCalls, [], 'no RAF id to cancel under reduced-motion');
  result.dispose();
}

// C''. RAF ids are cancelled on density change, stop, and dispose.
{
  const world = fakeWorld();
  const result = await registerChristmasEasterEgg(world.map, { context: world.context, maplibregl: world.maplibregl });
  const snow = tool(world, 'christmas_snowfall');
  snow.execute({ action: 'start' });
  assert.deepEqual(world.rafCalls, [1]);
  snow.execute({ action: 'start', intensity: 'heavy' });
  assert.deepEqual(world.cancelCalls, [1], 'density change cancels previous RAF');
  assert.deepEqual(world.rafCalls, [1, 2]);
  snow.execute({ action: 'stop' });
  assert.deepEqual(world.cancelCalls, [1, 2], 'stop cancels current RAF');
  snow.execute({ action: 'start' });
  assert.deepEqual(world.rafCalls, [1, 2, 3]);
  result.dispose();
  assert.deepEqual(world.cancelCalls, [1, 2, 3], 'dispose cancels current RAF');
  assert.equal(snowLayers(world), 0);
}

// D'. Pre-existing DOM element / marker are kept; only owned effects are removed.
{
  const world = fakeWorld();
  const existingElement = fakeElement();
  existingElement.dataset.existing = 'true';
  world.container.appendChild(existingElement);
  const existingMarker = { removed: false, remove() { this.removed = true; } };
  const result = await registerChristmasEasterEgg(world.map, { context: world.context, maplibregl: world.maplibregl });
  tool(world, 'christmas_snowfall').execute({ action: 'start' });
  tool(world, 'maplibre_reveal_holiday_surprise').execute({});
  assert.equal(world.container.children.includes(existingElement), true);
  result.dispose();
  assert.equal(world.container.children.includes(existingElement), true, 'existing element stays');
  assert.equal(existingMarker.removed, false, 'existing marker stays');
  assert.equal(snowLayers(world), 0);
  assert.equal(world.markers[0].removed, true, 'owned marker is removed');
}

// D''. 50-tree cap: added flags, pointerEvents, positions stay in view,
// and a custom message is shown as text (never parsed as HTML).
{
  const world = fakeWorld();
  // Pixel-space project/unproject: center is (400, 300) in an 800x600 box,
  // and lng/lat simply carry the pixel coordinates for the assertions.
  world.map.project = () => ({ x: 400, y: 300 });
  world.map.unproject = ([x, y]) => ({ lng: x, lat: y });
  const existingMarker = new world.maplibregl.Marker({});
  const existingPopup = new world.maplibregl.Popup({});
  const result = await registerChristmasEasterEgg(world.map, {
    context: world.context,
    maplibregl: world.maplibregl,
    message: '<b>カスタム</b>'
  });
  const surprise = tool(world, 'maplibre_reveal_holiday_surprise');
  assert.match(surprise.description, /maximum of 50/);
  let last;
  for (let i = 0; i < 52; i += 1) {
    last = surprise.execute({});
    assert.equal(last.added, i < 50, `call ${i + 1} added flag`);
  }
  assert.equal(last.markerCount, 50);
  const owned = world.markers.slice(1);
  assert.equal(owned.length, 50);
  assert.equal(owned.every(m => m.options.element.style.pointerEvents === 'none'), true);
  for (const marker of owned.slice(1)) {
    const [x, y] = marker.lngLat;
    assert.ok(x >= 32 && x <= 768 && y >= 42 && y <= 558, `tree center in view: ${x},${y}`);
  }
  assert.equal(new Set(owned.map(m => m.lngLat.join(','))).size, 50, 'no stacked duplicates');
  const ownedPopup = world.popups[1];
  assert.equal(ownedPopup.domNode.textContent, '🎁 <b>カスタム</b> 🎁');
  assert.equal(ownedPopup.html, undefined, 'custom message is not set as HTML');
  assert.equal(last.message, '<b>カスタム</b>', 'returned message matches the popup');
  result.dispose();
  assert.equal(existingMarker.removed, false);
  assert.equal(existingPopup.removed, false);
  assert.equal(owned.every(m => m.removed), true);
  assert.equal(ownedPopup.removed, true);
}

console.log('christmas-easter-egg mock tests: PASS');
