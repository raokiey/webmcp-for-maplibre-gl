// Explicit ES module import, for lack of a global variable in v6
import * as maplibregl from 'https://unpkg.com/maplibre-gl@6.23.0/dist/maplibre-gl.mjs';
import {
  addSpotPopups, addSpotsLayer, loadSpots, registerSpotsTools, showSpotsError,
} from './spots-map.mjs';
import { registerChristmasEasterEgg } from './christmas-easter-egg.mjs';

const map = new maplibregl.Map({
  container: 'map',
  style: 'https://tile.openstreetmap.jp/styles/osm-bright-ja/style.json',
  center: [138, 37], // Center for a view of roughly all of Japan
  zoom: 4,
});

// Zoom buttons only at the top right, without a compass
map.addControl(new maplibregl.NavigationControl({
  showZoom: true,
  showCompass: false,
}), 'top-right');

// Immediate listener, for a map load earlier than the data retrieval
// Failure only for errors before the style load; later errors, such as a single tile, not fatal
const mapLoaded = new Promise((resolve, reject) => {
  const onError = (event) => reject(event.error);
  map.on('error', onError);
  map.once('style.load', () => map.off('error', onError));
  map.once('load', resolve);
});

/**
 * Spot display and WebMCP tool registration
 * On-screen message in Japanese on a retrieval failure
 */
async function initialize() {
  let openSpotPopup;
  try {
    const [geojson] = await Promise.all([loadSpots(), mapLoaded]);
    addSpotsLayer(map, geojson);
    openSpotPopup = addSpotPopups(map, maplibregl, geojson);
  } catch (error) {
    console.error('地図または地点データを読み込めませんでした。', error);
    showSpotsError();
    return;
  }

  const registration = await registerSpotsTools(map, maplibregl, openSpotPopup);
  if (registration.error) {
    console.warn('WebMCPツールを登録できませんでした。地図は通常どおり使えます。', registration.error);
  } else if (!registration.registered) {
    console.info('このブラウザーはWebMCPに対応していません。地図は通常どおり使えます。');
  }

  await registerChristmasEasterEgg(map, { maplibregl }).catch((error) => {
    console.warn('隠し機能を登録できませんでした。地図は通常どおり使えます。', error);
  });
}

initialize();
