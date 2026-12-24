// Spot pins, popups, and WebMCP plugin registration
import { registerMapLibreTools, HIGHLIGHT_STATE_KEY } from './webmcp/maplibre-webmcp.mjs';

const SPOTS_ID = 'spots';
const PIN_IMAGE_ID = 'spots-pin';
const HIGHLIGHT_LAYER_ID = 'spots-highlight';
// Display size in CSS px; pin tip at the bottom edge for an exact coordinate match
const PIN_WIDTH = 28;
const PIN_HEIGHT = 36;
const PIN_PIXEL_RATIO = 2;

/**
 * GeoJSON retrieval for the spots
 * @returns {Promise<object>} FeatureCollection
 */
export async function loadSpots() {
  const response = await fetch('./data/landmarks.geojson');
  if (!response.ok) {
    throw new Error(`GeoJSONの取得に失敗しました（HTTP ${response.status}）。`);
  }
  return response.json();
}

/**
 * Pin image creation
 * Image instead of the 📍 emoji, for lack of guaranteed emoji glyphs in the map font
 * @returns {ImageData} Pin image
 */
function createPinImage() {
  const canvas = document.createElement('canvas');
  canvas.width = PIN_WIDTH * PIN_PIXEL_RATIO;
  canvas.height = PIN_HEIGHT * PIN_PIXEL_RATIO;
  const context = canvas.getContext('2d');
  context.scale(PIN_PIXEL_RATIO, PIN_PIXEL_RATIO);

  // Teardrop body
  context.beginPath();
  context.moveTo(14, 36);
  context.bezierCurveTo(11, 28, 2, 22, 2, 13);
  context.arc(14, 13, 12, Math.PI, 0);
  context.bezierCurveTo(26, 22, 17, 28, 14, 36);
  context.closePath();
  context.fillStyle = '#3FB1CE'; // Same color as the default MapLibre marker
  context.fill();

  // White center dot
  context.beginPath();
  context.arc(14, 13, 4.5, 0, Math.PI * 2);
  context.fillStyle = '#ffffff';
  context.fill();

  return context.getImageData(0, 0, canvas.width, canvas.height);
}

/**
 * Source and layers for the spots; call only after map load
 * Layer instead of the default Marker, for WebMCP feature search on rendered layers only
 * @param {object} map Target MapLibre map
 * @param {object} geojson FeatureCollection of the spots
 */
export function addSpotsLayer(map, geojson) {
  map.addImage(PIN_IMAGE_ID, createPinImage(), { pixelRatio: PIN_PIXEL_RATIO });
  map.addSource(SPOTS_ID, { type: 'geojson', data: geojson });
  // Circle below highlighted pins only, via the state key reserved for the plugin
  map.addLayer({
    id: HIGHLIGHT_LAYER_ID,
    type: 'circle',
    source: SPOTS_ID,
    paint: {
      'circle-radius': 18,
      'circle-color': '#b3261e',
      'circle-opacity': [
        'case',
        ['boolean', ['feature-state', HIGHLIGHT_STATE_KEY], false],
        0.4,
        0,
      ],
    },
  });
  map.addLayer({
    id: SPOTS_ID,
    type: 'symbol',
    source: SPOTS_ID,
    layout: {
      // Constant pin visibility, even over basemap labels
      'icon-image': PIN_IMAGE_ID,
      'icon-anchor': 'bottom',
      'icon-allow-overlap': true,
    },
  });
}

/**
 * Spot name popup, one at a time; same opening process for a pin click and the WebMCP tool
 * @param {object} map Target MapLibre map
 * @param {object} maplibregl MapLibre module
 * @param {object} geojson FeatureCollection of the spots
 * @returns {(id: number) => boolean} Popup opening by spot ID; false for an unknown ID
 */
export function addSpotPopups(map, maplibregl, geojson) {
  const spots = new Map(geojson.features.map((feature) => [feature.id, feature]));
  let popup;

  const open = (id) => {
    // Original coordinates, for lack of precision in rendered ones at low zoom
    const spot = spots.get(id);
    if (!spot) return false;
    popup?.remove();
    // Upward offset by the pin height, with the pin tip at the coordinate
    popup = new maplibregl.Popup({ offset: PIN_HEIGHT })
      .setLngLat(spot.geometry.coordinates)
      .setText(spot.properties.name)
      .addTo(map);
    return true;
  };

  map.on('click', SPOTS_ID, (event) => { open(event.features[0].id); });
  map.on('mouseenter', SPOTS_ID, () => { map.getCanvas().style.cursor = 'pointer'; });
  map.on('mouseleave', SPOTS_ID, () => { map.getCanvas().style.cursor = ''; });

  return open;
}

/**
 * WebMCP tool registration; no exception on missing support or failure, for uninterrupted map use
 * @param {object} map Target MapLibre map
 * @param {object} maplibregl MapLibre module
 * @param {(id: number) => boolean} openSpotPopup Return value of addSpotPopups()
 * @returns {Promise<{registered: boolean, error?: string}>} Registration result
 */
export async function registerSpotsTools(map, maplibregl, openSpotPopup) {
  try {
    return await registerMapLibreTools(map, {
      maplibregl,
      publicLayers: [SPOTS_ID],
      attributeAllowlist: { [SPOTS_ID]: ['name'] },
      allowGeometry: true,
      // Site popups by feature ID instead of free-text popups by the AI agent
      groups: { popup: false },
      openFeaturePopup: (feature) => openSpotPopup(feature.id),
    });
  } catch (error) {
    return { registered: false, error: String(error?.message ?? error) };
  }
}

/**
 * On-screen message for a map style or spot data load error
 */
export function showSpotsError() {
  const message = document.getElementById('map-error');
  message.textContent = '地図または地点データを読み込めませんでした。時間をおいて、ページを再読み込みしてください。';
  message.hidden = false;
}
