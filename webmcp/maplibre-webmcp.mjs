// MapLibre GL JS WebMCP adapter (v0.1)
// No network calls or map creation; site-supplied map and explicit site choice
// of the layers open to changes or exposure to an AI agent

// Feature-state key reserved for the plugin highlight
export const HIGHLIGHT_STATE_KEY = '__maplibreWebMcpHighlight';

const VALUE = (minimum, maximum, description) => ({ type: 'number', minimum, maximum, description });
const LNG = VALUE(-180, 180, 'Longitude in decimal degrees');
const LAT = VALUE(-85.051129, 85.051129, 'Mercator latitude in decimal degrees');
const ZOOM = VALUE(0, 24, 'Map zoom level');
const BEARING = VALUE(-360, 360, 'Map bearing in degrees');
const PITCH = VALUE(0, 85, 'Map pitch in degrees');
const PAD = VALUE(0, 120, 'Requested margin in CSS pixels');
const DURATION = VALUE(0, 10000, 'Animation duration in milliseconds');
const STRING = description => ({ type: 'string', minLength: 1, description });
const BOOLEAN = description => ({ type: 'boolean', description });
const LIMIT = { type: 'integer', minimum: 1, maximum: 100, description: 'Maximum features to return (default 20, maximum 100)' };

const schema = (properties, required = []) => ({
  type: 'object', properties, required, additionalProperties: false
});
const out = value => JSON.stringify(value);
const has = (object, key) => Object.prototype.hasOwnProperty.call(object ?? {}, key);
const clone = value => value === undefined ? undefined : JSON.parse(JSON.stringify(value));

/**
 * Key-order-independent JSON text for value comparison
 * @param {*} value JSON-compatible value
 * @returns {string} Stable JSON text
 */
function stable(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stable).join(',')}]`;
  return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${stable(value[key])}`).join(',')}}`;
}
const equal = (a, b) => stable(a) === stable(b);
const validNumber = (value, field) => Number.isFinite(value) && value >= field.minimum && value <= field.maximum;
const byteLength = text => new TextEncoder().encode(text).length;

/**
 * Validated Set from a string array option
 * @param {string[]|undefined} value Option value
 * @param {string} optionName Option name for the error message
 * @returns {Set<string>} Unique strings; empty for an omitted option
 */
function stringSet(value, optionName) {
  if (value === undefined) return new Set();
  if (!Array.isArray(value) || value.some(item => typeof item !== 'string' || item.length === 0)) {
    throw new TypeError(`${optionName} must be an array of non-empty strings`);
  }
  return new Set(value);
}

/**
 * Validated attribute allowlist
 * @param {Object<string, string[]>|undefined} value Attribute names by layer ID
 * @returns {Map<string, Set<string>>} Allowed attribute names by layer ID
 */
function attributeAllowlist(value) {
  if (value === undefined) return new Map();
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new TypeError('attributeAllowlist must be an object keyed by layer ID');
  }
  const result = new Map();
  for (const [layerId, attributes] of Object.entries(value)) {
    result.set(layerId, stringSet(attributes, `attributeAllowlist.${layerId}`));
  }
  return result;
}

/**
 * Current camera state
 * @param {object} map Target MapLibre map
 * @returns {object} Center, zoom, bearing, pitch, and west-south-east-north bounds
 */
function viewState(map) {
  const center = map.getCenter();
  const bounds = map.getBounds();
  return {
    center: [center.lng, center.lat],
    zoom: map.getZoom(),
    bearing: map.getBearing(),
    pitch: map.getPitch(),
    bounds: [bounds.getWest(), bounds.getSouth(), bounds.getEast(), bounds.getNorth()]
  };
}

/**
 * Common form of the two MapLibre layer shapes: internal StyleLayer from
 * getLayer() (sourceLayer) and style-spec object from getStyle() ('source-layer')
 * @param {object|undefined} layer Layer in either shape
 * @returns {object|undefined} Normalized layer
 */
function normalizeLayer(layer) {
  if (!layer) return undefined;
  const sourceLayer = layer.sourceLayer ?? layer['source-layer'];
  return {
    id: layer.id,
    type: layer.type,
    ...(layer.source ? { source: layer.source } : {}),
    ...(sourceLayer ? { sourceLayer } : {})
  };
}

/**
 * Normalized layer lookup by ID
 * @param {object} map Target MapLibre map
 * @param {string} layerId Style layer ID
 * @returns {object|undefined} Normalized layer; undefined for an unknown ID
 */
function layerDefinition(map, layerId) {
  if (typeof map.getLayer === 'function') return normalizeLayer(map.getLayer(layerId));
  return normalizeLayer(map.getStyle?.()?.layers?.find(layer => layer.id === layerId));
}

/**
 * Live visibility or filter value of a layer
 * @param {object} map Target MapLibre map
 * @param {string} layerId Style layer ID
 * @param {'visibility'|'filter'} item Value kind
 * @returns {string|Array|null} Current value
 */
function currentLayerValue(map, layerId, item) {
  if (item === 'visibility') {
    return map.getLayoutProperty?.(layerId, 'visibility') ?? 'visible';
  }
  return clone(map.getFilter?.(layerId) ?? null);
}

/**
 * Visibility or filter update of a layer
 * @param {object} map Target MapLibre map
 * @param {string} layerId Style layer ID
 * @param {'visibility'|'filter'} item Value kind
 * @param {string|Array|null} value New value
 */
function applyLayerValue(map, layerId, item, value) {
  if (item === 'visibility') map.setLayoutProperty(layerId, 'visibility', value);
  else map.setFilter(layerId, clone(value));
}

const KEY_OPERATORS = new Set(['==', '!=', '<', '<=', '>', '>=', 'in', '!in']);

/**
 * Attribute check of a filter; otherwise a filter plus a feature search reveals hidden values
 * @param {*} filter MapLibre filter, legacy or expression form
 * @param {Set<string>} allowed Attribute names open to the AI agent
 * @returns {boolean} False for a disallowed or non-literal attribute name
 */
function usesOnlyAllowedAttributes(filter, allowed) {
  if (!Array.isArray(filter)) return true;
  const [operator, key, value] = filter;
  // Whole-object access and MapLibre-internal operators, such as filter-==
  if (operator === 'properties' || String(operator).startsWith('filter-')) return false;
  const readsKey = ['get', 'has', '!has'].includes(operator) ||
    // Legacy form, such as ['==', 'name', 'A']; an array value means the expression form
    (KEY_OPERATORS.has(operator) && typeof key === 'string' && !Array.isArray(value));
  if (readsKey && !allowed.has(key) && key !== '$type' && key !== '$id') return false;
  return filter.every(item => usesOnlyAllowedAttributes(item, allowed));
}

/**
 * Layer summary for tool responses
 * @param {object} map Target MapLibre map
 * @param {object} rawLayer Layer in either MapLibre shape
 * @param {Set<string>} writableLayers Layer IDs open to changes
 * @param {Set<string>} publicLayers Layer IDs open to feature access
 * @returns {object} Layer state and site permissions
 */
function layerSummary(map, rawLayer, writableLayers, publicLayers) {
  const layer = normalizeLayer(rawLayer);
  return {
    id: layer.id,
    type: layer.type,
    ...(layer.source ? { source: layer.source } : {}),
    ...(layer.sourceLayer ? { sourceLayer: layer.sourceLayer } : {}),
    visibility: currentLayerValue(map, layer.id, 'visibility'),
    filter: currentLayerValue(map, layer.id, 'filter'),
    writable: writableLayers.has(layer.id),
    public: publicLayers.has(layer.id)
  };
}

/**
 * Camera input validation
 * @param {object} input Tool input
 * @param {{duration?: boolean}} [options] Duration check for animated moves
 * @returns {string|null} Error message; null for valid input
 */
function validateCamera(input, { duration = false } = {}) {
  const { longitude, latitude, zoom, bearing, pitch, duration: durationValue } = input;
  if (!validNumber(longitude, LNG) || !validNumber(latitude, LAT) || !validNumber(zoom, ZOOM)) {
    return 'Supply valid longitude, latitude, and zoom.';
  }
  if (bearing !== undefined && !validNumber(bearing, BEARING)) return 'Supply a bearing from -360 to 360.';
  if (pitch !== undefined && !validNumber(pitch, PITCH)) return 'Supply a pitch from 0 to 85.';
  if (duration && durationValue !== undefined && !validNumber(durationValue, DURATION)) {
    return 'Supply a duration from 0 to 10000 milliseconds.';
  }
  return null;
}

/**
 * MapLibre camera options from tool input
 * @param {object} input Validated tool input
 * @param {object} [extra] Additional MapLibre options
 * @returns {object} Options for jumpTo or easeTo
 */
function cameraOptions(input, extra = {}) {
  return {
    center: [input.longitude, input.latitude],
    zoom: input.zoom,
    ...(input.bearing !== undefined ? { bearing: input.bearing } : {}),
    ...(input.pitch !== undefined ? { pitch: input.pitch } : {}),
    ...extra
  };
}

// Upper limit of the wait, for maps without an idle state, such as a hidden tab or endless animation
const RENDER_TIMEOUT_MS = 3000;

/**
 * Wait for the next idle state; rendered-feature queries right after a move
 * otherwise return the previous view or nothing
 * @param {object} map Target MapLibre map
 * @returns {Promise<boolean>} False on a timeout
 */
function waitForRender(map) {
  if (typeof map.once !== 'function') return Promise.resolve(true);
  return new Promise(resolve => {
    const onIdle = () => {
      clearTimeout(timer);
      resolve(true);
    };
    const timer = setTimeout(() => {
      map.off?.('idle', onIdle);
      resolve(false);
    }, RENDER_TIMEOUT_MS);
    map.once('idle', onIdle);
    // One more frame, for an idle event even on an already idle map
    map.triggerRepaint?.();
  });
}

// Fixed color set; no arbitrary color input
const MARKER_COLORS = {
  red: '#d64541', orange: '#e07b24', yellow: '#d9a400', green: '#1d6b4f',
  blue: '#2563eb', purple: '#7c3aed', gray: '#5b6470'
};
const MAX_MARKERS = 50;
const MAX_POPUPS = 50;
const validLngLat = input => validNumber(input.longitude, LNG) && validNumber(input.latitude, LAT);

/**
 * Camera tool set; only get_view under readOnly, regardless of group settings
 * @param {object} map Target MapLibre map
 * @param {object} deps Shared values from registerMapLibreTools
 * @param {(entry: object) => void} deps.add Tool list appender
 * @param {Function} deps.tool Tool definition factory with prefix and abort checks
 * @param {boolean} deps.readOnly Read-only tool registration flag
 */
function addCameraTools(map, { add, tool, readOnly }) {
  add(tool('get_view', 'Read the current map center, zoom, bearing, pitch, and geographic bounds.',
    {}, [], () => ({ view: viewState(map) }), true));

  if (!readOnly) {
    const moveProps = { longitude: LNG, latitude: LAT, zoom: ZOOM, bearing: BEARING, pitch: PITCH };
    add(tool('jump_to', 'Jump immediately to a longitude, latitude, and zoom level.',
      moveProps, ['longitude', 'latitude', 'zoom'],
      input => {
        const error = validateCamera(input);
        if (error) return { error };
        map.jumpTo(cameraOptions(input));
        return { view: viewState(map) };
      }, false));
    add(tool('ease_to', 'Ease the map to a longitude, latitude, and zoom level. viewAtAnimationStart (also returned as view) is read immediately after starting the animation, not when it finishes.',
      { ...moveProps, duration: DURATION }, ['longitude', 'latitude', 'zoom'],
      input => {
        const error = validateCamera(input, { duration: true });
        if (error) return { error };
        const duration = input.duration ?? 500;
        map.easeTo(cameraOptions(input, { duration }));
        const viewAtAnimationStart = viewState(map);
        return { view: viewAtAnimationStart, viewAtAnimationStart, duration };
      }, false));
    add(tool('fit_bounds', 'Fit a non-wrapping geographic rectangle in the map canvas and return its view.',
      { west: LNG, south: LAT, east: LNG, north: LAT, padding: PAD },
      ['west', 'south', 'east', 'north'],
      ({ west, south, east, north, padding = 32 }) => {
        if (!validNumber(west, LNG) || !validNumber(east, LNG) ||
            !validNumber(south, LAT) || !validNumber(north, LAT) ||
            west >= east || south >= north || !validNumber(padding, PAD)) {
          return { error: 'Use west < east, south < north, valid coordinates, and padding from 0 to 120.' };
        }
        const canvas = map.getContainer();
        const size = Math.min(canvas.clientWidth, canvas.clientHeight);
        if (size < 32) return { error: 'The map canvas is not large enough to fit a rectangle.' };
        const appliedPadding = Math.min(padding, Math.floor(size / 4));
        const rect = [[west, south], [east, north]];
        const fitOptions = { padding: appliedPadding, animate: false };
        if (!map.cameraForBounds(rect, fitOptions)) return { error: 'Cannot fit the rectangle in this map view.' };
        map.fitBounds(rect, fitOptions);
        return { view: viewState(map), appliedPadding };
      }, false));
  }
}

/**
 * Layer tool set
 * @param {object} map Target MapLibre map
 * @param {object} deps Shared values from registerMapLibreTools
 * @param {(entry: object) => void} deps.add Tool list appender
 * @param {Function} deps.tool Tool definition factory with prefix and abort checks
 * @param {boolean} deps.readOnly Read-only tool registration flag
 * @param {Set<string>} deps.writableLayers Layer IDs open to changes
 * @param {Set<string>} deps.publicLayers Layer IDs open to feature access
 * @param {Map<string, Set<string>>} deps.attributesByLayer Allowed attribute names by layer ID
 * @param {Map<string, object>} deps.layerRecords Original and last applied values by layer ID
 */
function addLayerTools(map, {
  add, tool, readOnly, writableLayers, publicLayers, attributesByLayer, layerRecords
}) {
  add(tool('list_layers', 'List style layers and whether the site allows changing or exposing each layer.',
    {}, [], () => ({
      layers: (map.getStyle?.()?.layers ?? []).map(layer =>
        layerSummary(map, layer, writableLayers, publicLayers))
    }), true));
  add(tool('get_layer', 'Read one style layer, including visibility and filter.',
    { layerId: STRING('Style layer ID') }, ['layerId'],
    ({ layerId }) => {
      if (typeof layerId !== 'string' || !layerId) return { error: 'Supply a layerId.' };
      const layer = layerDefinition(map, layerId);
      if (!layer) return { error: `Layer not found: ${layerId}` };
      return { layer: layerSummary(map, layer, writableLayers, publicLayers) };
    }, true));

  if (!readOnly && writableLayers.size > 0) {
    add(tool('set_layer',
      'Change visibility and/or filter only on a site-approved layer, or restore recorded values with reset:true. External site changes are reported as conflicts and are not overwritten. On a public layer, a filter may use only attributes the site allowed.',
      {
        layerId: STRING('Site-approved style layer ID'),
        visibility: { type: 'string', enum: ['visible', 'none'] },
        filter: { type: ['array', 'null'], description: 'MapLibre filter expression, or null for no filter' },
        reset: BOOLEAN('Restore values recorded before the first plugin change')
      }, ['layerId'],
      input => {
        const { layerId, visibility, reset } = input;
        if (typeof layerId !== 'string' || !layerId) return { error: 'Supply a layerId.' };
        if (!writableLayers.has(layerId)) return { error: `Layer is not writable: ${layerId}` };
        if (!layerDefinition(map, layerId)) return { error: `Layer not found: ${layerId}` };
        const requested = [];
        if (has(input, 'visibility')) requested.push('visibility');
        if (has(input, 'filter')) requested.push('filter');
        if (reset !== undefined && typeof reset !== 'boolean') return { error: 'reset must be a boolean.' };
        if (reset && requested.length) return { error: 'Do not combine reset:true with visibility or filter.' };
        if (!reset && requested.length === 0) return { error: 'Supply visibility, filter, or reset:true.' };
        if (has(input, 'visibility') && !['visible', 'none'].includes(visibility)) {
          return { error: 'visibility must be visible or none.' };
        }
        if (has(input, 'filter') && input.filter !== null && !Array.isArray(input.filter)) {
          return { error: 'filter must be an array or null.' };
        }
        if (publicLayers.has(layerId) &&
            !usesOnlyAllowedAttributes(input.filter, attributesByLayer.get(layerId) ?? new Set())) {
          return { error: 'filter may use only attributes the site allowed for this layer, with literal names.' };
        }

        let record = layerRecords.get(layerId);
        if (reset) {
          if (!record || Object.keys(record).length === 0) {
            return { layerId, reset: true, restored: {}, skipped: [], message: 'No recorded values to restore.' };
          }
          const restored = {};
          const skipped = [];
          for (const item of ['visibility', 'filter']) {
            const itemRecord = record[item];
            if (!itemRecord) continue;
            const current = currentLayerValue(map, layerId, item);
            if (itemRecord.conflict) {
              skipped.push({ item, reason: 'conflict', current });
              continue;
            }
            if (!equal(current, itemRecord.lastApplied)) {
              itemRecord.conflict = true;
              skipped.push({ item, reason: 'external-change', current });
              continue;
            }
            applyLayerValue(map, layerId, item, itemRecord.original);
            // Record removal only after a visible write-back; possible silent refusal
            // by MapLibre, such as an invalid filter
            const after = currentLayerValue(map, layerId, item);
            if (!equal(after, itemRecord.original)) {
              skipped.push({ item, reason: 'not-applied', current: after });
              continue;
            }
            restored[item] = clone(itemRecord.original);
            delete record[item];
          }
          if (Object.keys(record).length === 0) layerRecords.delete(layerId);
          return { layerId, reset: true, restored, skipped, ok: skipped.length === 0 };
        }

        if (!record) {
          record = {};
          layerRecords.set(layerId, record);
        }
        const previous = {};
        const applied = {};
        const conflicts = [];
        const rejected = [];
        for (const item of requested) {
          const current = currentLayerValue(map, layerId, item);
          previous[item] = clone(current);
          if (!record[item]) {
            record[item] = { original: clone(current), lastApplied: clone(current), conflict: false };
          }
          if (record[item].conflict) {
            conflicts.push({ item, reason: 'conflict', current });
            continue;
          }
          if (!equal(current, record[item].lastApplied)) {
            record[item].conflict = true;
            conflicts.push({ item, reason: 'external-change', current });
            continue;
          }
          const next = item === 'visibility' ? visibility : clone(input.filter);
          applyLayerValue(map, layerId, item, next);
          // Live value check after the change; refusal by MapLibre as rejected, with
          // the record untouched (neither success nor conflict)
          const after = currentLayerValue(map, layerId, item);
          if (!equal(after, next)) {
            rejected.push({ item, reason: 'not-applied', current: after });
            continue;
          }
          record[item].lastApplied = clone(next);
          applied[item] = clone(next);
        }
        return {
          layerId,
          ok: conflicts.length === 0 && rejected.length === 0,
          previous,
          applied,
          conflicts,
          rejected,
          current: {
            visibility: currentLayerValue(map, layerId, 'visibility'),
            filter: currentLayerValue(map, layerId, 'filter')
          }
        };
      }, false));
  }
}

/**
 * Feature tool set for rendered features on public layers
 * @param {object} map Target MapLibre map
 * @param {object} deps Shared values from registerMapLibreTools
 * @param {(entry: object) => void} deps.add Tool list appender
 * @param {Function} deps.tool Tool definition factory with prefix and abort checks
 * @param {boolean} deps.readOnly Read-only tool registration flag
 * @param {Set<string>} deps.publicLayers Layer IDs open to feature access
 * @param {Map<string, Set<string>>} deps.attributesByLayer Allowed attribute names by layer ID
 * @param {boolean} deps.allowGeometry Site permission for geometry responses
 * @param {number} deps.maxResponseBytes UTF-8 size limit of one response
 * @param {Function} [deps.openFeaturePopup] Site function for opening its own popup of a feature
 */
function addFeatureTools(map, {
  add, tool, readOnly, publicLayers, attributesByLayer, allowGeometry, maxResponseBytes, openFeaturePopup
}) {
  // Execution after rendering, with another abort check for a dispose during the wait
  const afterRender = execute => async (input, throwIfAborted) => {
    const settled = await waitForRender(map);
    throwIfAborted();
    return execute(input, settled);
  };
  const findRendered = ({ layerId, featureId }) => map.queryRenderedFeatures({ layers: [layerId] })
    .find(candidate => String(candidate.id) === String(featureId));
  const notRendered = featureId => ({
    error: `Feature is not currently rendered: ${featureId}. Move the map so that the feature is in view, then try again.`
  });

  const featureQuery = (input, { allowWhere, allowGeometryRequest, settled }) => {
    const { layerId, limit = 20, where, includeGeometry = false } = input;
    if (layerId !== undefined && (typeof layerId !== 'string' || !layerId)) {
      return { error: 'layerId must be a non-empty string.' };
    }
    if (layerId !== undefined && !publicLayers.has(layerId)) {
      return { error: `Layer is not public: ${layerId}` };
    }
    if (!Number.isInteger(limit) || limit < 1) return { error: 'limit must be a positive integer.' };
    if (where !== undefined) {
      if (!allowWhere) return { error: 'where is only available on query_features.' };
      if (!where || typeof where !== 'object' || Array.isArray(where) || Object.keys(where).length > 10 ||
          Object.values(where).some(value => !['string', 'number', 'boolean'].includes(typeof value) && value !== null)) {
        return { error: 'where must be an object with at most 10 primitive exact-match values.' };
      }
    }
    if (typeof includeGeometry !== 'boolean') return { error: 'includeGeometry must be a boolean.' };

    const requestedLayers = layerId ? [layerId] : [...publicLayers];
    const existingLayers = requestedLayers.filter(id => layerDefinition(map, id));
    const missingLayers = requestedLayers.filter(id => !existingLayers.includes(id));
    const rendered = existingLayers.length
      ? map.queryRenderedFeatures({ layers: existingLayers })
      : [];

    const seen = new Set();
    const matched = [];
    for (const feature of rendered) {
      const featureLayerId = feature.layer?.id;
      if (!publicLayers.has(featureLayerId)) continue;
      // Allowlist for matching as well as output: no evaluation of a disallowed
      // where key against the non-public value, hence no match on that layer
      const allowed = attributesByLayer.get(featureLayerId) ?? new Set();
      if (where && !Object.entries(where).every(([key, value]) =>
        allowed.has(key) && equal(feature.properties?.[key] ?? null, value))) {
        continue;
      }
      if (feature.id !== undefined && feature.id !== null) {
        const key = `${feature.source ?? ''}\u0000${feature.sourceLayer ?? ''}\u0000${String(feature.id)}`;
        if (seen.has(key)) continue;
        seen.add(key);
      }
      const properties = {};
      for (const key of allowed) {
        if (has(feature.properties ?? {}, key)) properties[key] = clone(feature.properties[key]);
      }
      const summary = {
        ...(feature.id !== undefined && feature.id !== null ? { id: feature.id } : {}),
        layerId: featureLayerId,
        ...(feature.source ? { source: feature.source } : {}),
        ...(feature.sourceLayer ? { sourceLayer: feature.sourceLayer } : {}),
        properties
      };
      if (allowGeometryRequest && includeGeometry && allowGeometry && feature.geometry) {
        summary.geometry = clone(feature.geometry);
      }
      matched.push(summary);
    }

    const appliedLimit = Math.min(limit, 100);
    const truncatedReasons = [];
    if (matched.length > appliedLimit) truncatedReasons.push('limit');
    const result = {
      features: matched.slice(0, appliedLimit),
      count: Math.min(matched.length, appliedLimit),
      matchedCount: matched.length,
      limit: appliedLimit,
      truncated: truncatedReasons.length > 0,
      truncatedReasons,
      geometryOmitted: false,
      geometryOmittedCount: 0,
      ...(missingLayers.length ? { missingLayers } : {}),
      notes: [
        'Only currently rendered features on site-approved public layers are searched; this is not a full dataset search.',
        'Features without an ID may be duplicated at tile boundaries.'
      ]
    };
    if (!settled) {
      result.notes.push('The map was still loading or moving, so results may be incomplete or outdated. Try again.');
    }
    if (allowGeometryRequest && includeGeometry && !allowGeometry) {
      result.geometryOmitted = true;
      result.geometryOmittedCount = result.features.length;
      result.notes.push('Geometry was requested but the site did not allow geometry responses.');
    }
    if (result.features.some(feature => feature.geometry)) {
      result.notes.push('Tile-derived geometry may be a fragment clipped at tile boundaries, not the complete original shape.');
    }

    // Size limit for the whole JSON response: geometry removal first, then rows
    // Reserved room for the truncatedReason field added after trimming
    const measuredBytes = () => byteLength(out(result)) +
      (result.truncatedReasons.length && !has(result, 'truncatedReason') ? 45 : 0);
    while (measuredBytes() > maxResponseBytes) {
      const geometryIndex = result.features.map((feature, index) => feature.geometry ? index : -1)
        .filter(index => index >= 0).pop();
      if (geometryIndex !== undefined) {
        delete result.features[geometryIndex].geometry;
        result.geometryOmitted = true;
        result.geometryOmittedCount += 1;
        continue;
      }
      if (result.features.length === 0) break;
      result.features.pop();
      result.count = result.features.length;
      if (!result.truncatedReasons.includes('response-size')) result.truncatedReasons.push('response-size');
      result.truncated = true;
    }
    result.count = result.features.length;
    result.truncated = result.truncatedReasons.length > 0;
    if (result.truncatedReasons.length) result.truncatedReason = result.truncatedReasons[0];
    return result;
  };

  const listProps = { layerId: STRING('Optional site-approved public layer ID'), limit: LIMIT };
  add(tool('list_features',
    'List currently rendered features on site-approved public layers only. This is not a full dataset search. Features without an ID may duplicate at tile boundaries.',
    listProps, [],
    afterRender((input, settled) =>
      featureQuery(input, { allowWhere: false, allowGeometryRequest: false, settled })), true));
  add(tool('query_features',
    'Query currently rendered features on site-approved public layers only, with optional exact property matches. Where keys are limited to attributes the site allowed for that layer; other keys never match. This is not a full dataset search. Geometry is returned only when both the site and the request allow it, and tile geometry may be clipped fragments.',
    {
      ...listProps,
      where: { type: 'object', additionalProperties: { type: ['string', 'number', 'boolean', 'null'] } },
      includeGeometry: BOOLEAN('Request geometry; still requires site permission')
    }, [],
    afterRender((input, settled) =>
      featureQuery(input, { allowWhere: true, allowGeometryRequest: true, settled })), true));

  if (!readOnly) {
    const stateTarget = input => {
      const { layerId, featureId } = input;
      if (typeof layerId !== 'string' || !layerId) return { error: 'Supply a layerId.' };
      if (!publicLayers.has(layerId)) return { error: `Layer is not public: ${layerId}` };
      if (!['string', 'number'].includes(typeof featureId) || featureId === '' ||
          (typeof featureId === 'number' && !Number.isFinite(featureId))) {
        return { error: 'Supply a stable string or number featureId.' };
      }
      const layer = layerDefinition(map, layerId);
      if (!layer) return { error: `Layer not found: ${layerId}` };
      if (!layer.source) return { error: `Layer has no source for feature state: ${layerId}` };
      return {
        layerId,
        target: {
          source: layer.source,
          ...(layer.sourceLayer ? { sourceLayer: layer.sourceLayer } : {}),
          id: featureId
        }
      };
    };
    const stateProps = {
      layerId: STRING('Site-approved public layer ID'),
      featureId: { type: ['string', 'number'], description: 'Stable feature ID (feature ID or promoteId)' }
    };
    add(tool('set_feature_state',
      'Set or clear this plugin\'s dedicated highlight state for a feature with a stable ID on a public layer. Setting requires a currently rendered feature. Other site feature-state keys are not touched.',
      { ...stateProps, highlighted: BOOLEAN('True to highlight, false to clear only the plugin highlight key') },
      ['layerId', 'featureId'],
      afterRender(input => {
        const resolved = stateTarget(input);
        if (resolved.error) return resolved;
        const highlighted = input.highlighted ?? true;
        if (typeof highlighted !== 'boolean') return { error: 'highlighted must be a boolean.' };
        // No error from MapLibre for an unknown ID, hence the check here
        if (highlighted && !findRendered(input)) return notRendered(input.featureId);
        if (highlighted) map.setFeatureState(resolved.target, { [HIGHLIGHT_STATE_KEY]: true });
        else map.removeFeatureState(resolved.target, HIGHLIGHT_STATE_KEY);
        return { layerId: resolved.layerId, featureId: input.featureId, highlighted };
      }), false));
    add(tool('remove_feature_state',
      'Remove only this plugin\'s dedicated highlight state key for a feature with a stable ID on a public layer.',
      stateProps, ['layerId', 'featureId'],
      input => {
        const resolved = stateTarget(input);
        if (resolved.error) return resolved;
        map.removeFeatureState(resolved.target, HIGHLIGHT_STATE_KEY);
        return { layerId: resolved.layerId, featureId: input.featureId, highlighted: false };
      }, false));
    // Site-owned content only; no text or position input from the AI agent
    if (openFeaturePopup) {
      add(tool('open_feature_popup',
        'Open the site\'s own popup for a currently rendered feature on a public layer. The site decides the popup content. Take featureId from the results of list_features or query_features.',
        stateProps, ['layerId', 'featureId'],
        afterRender(input => {
          const resolved = stateTarget(input);
          if (resolved.error) return resolved;
          const feature = findRendered(input);
          if (!feature) return notRendered(input.featureId);
          if (openFeaturePopup(feature) === false) {
            return { error: `The site has no popup for this feature: ${input.featureId}` };
          }
          return { layerId: resolved.layerId, featureId: feature.id, opened: true };
        }), false));
    }
  }
}

/**
 * Marker tool set for plugin-created markers only; fixed colors and plain-text labels, no HTML
 * @param {object} map Target MapLibre map
 * @param {object} deps Shared values from registerMapLibreTools
 * @param {(entry: object) => void} deps.add Tool list appender
 * @param {Function} deps.tool Tool definition factory with prefix and abort checks
 * @param {boolean} deps.readOnly Read-only tool registration flag
 * @param {object} deps.maplibregl MapLibre module with the Marker constructor
 * @param {Map<string, object>} deps.markers Plugin-created markers by plugin ID
 */
function addMarkerTools(map, { add, tool, readOnly, maplibregl, markers }) {
  let markerSeq = 0;
  const markerSummary = record => ({
    id: record.id, longitude: record.longitude, latitude: record.latitude,
    color: record.color, label: record.label
  });
  add(tool('list_markers', 'List markers created by this plugin only. Site markers are not included.',
    {}, [], () => ({ markers: [...markers.values()].map(markerSummary) }), true));
  if (!readOnly) {
    const buildElement = record => {
      // Owner document of the map first, for iframe safety
      let doc;
      try { doc = map.getContainer?.()?.ownerDocument; } catch { doc = undefined; }
      doc ??= globalThis.document;
      if (!doc?.createElement) return undefined;
      // Fixed-size dot box only, with a center anchor, for an exact dot position
      // Absolute label position on the right, without any shift of the dot
      const element = doc.createElement('div');
      element.style.cssText = 'position:relative;width:18px;height:18px';
      const dot = doc.createElement('span');
      dot.style.cssText = 'position:absolute;left:0;top:0;width:18px;height:18px;box-sizing:border-box;border-radius:50%;border:2px solid #fff;box-shadow:0 0 0 1px rgba(0,0,0,.35)';
      dot.style.background = MARKER_COLORS[record.color];
      const text = doc.createElement('span');
      text.style.cssText = 'position:absolute;left:calc(100% + 4px);top:50%;transform:translateY(-50%);white-space:nowrap;background:rgba(255,255,255,.92);padding:1px 6px;border-radius:8px;font-size:12px;font-weight:700;color:#1c2420';
      text.textContent = record.label;
      text.style.display = record.label ? '' : 'none';
      element.append(dot, text);
      record.dot = dot;
      record.labelElement = text;
      return element;
    };
    const refreshElement = record => {
      if (record.dot) record.dot.style.background = MARKER_COLORS[record.color];
      if (record.labelElement) {
        record.labelElement.textContent = record.label;
        record.labelElement.style.display = record.label ? '' : 'none';
      }
    };
    const markerProps = {
      longitude: LNG, latitude: LAT,
      color: { type: 'string', enum: Object.keys(MARKER_COLORS), description: 'Fixed marker color name (default blue)' },
      label: { type: 'string', maxLength: 40, description: 'Plain-text label, at most 40 characters' }
    };
    const validateMarkerFields = input => {
      if (input.color !== undefined && !has(MARKER_COLORS, input.color)) {
        return `color must be one of: ${Object.keys(MARKER_COLORS).join(', ')}.`;
      }
      if (input.label !== undefined && (typeof input.label !== 'string' || input.label.length > 40)) {
        return 'label must be plain text of at most 40 characters.';
      }
      return null;
    };
    add(tool('add_marker',
      'Add a marker managed by this plugin. Color is a fixed enumeration; label is plain text up to 40 characters. No HTML, image URLs, or arbitrary colors.',
      markerProps, ['longitude', 'latitude'],
      input => {
        if (!validLngLat(input)) return { error: 'Supply valid longitude and latitude.' };
        const error = validateMarkerFields(input);
        if (error) return { error };
        if (markers.size >= MAX_MARKERS) return { error: `Marker limit reached (${MAX_MARKERS}). Remove one first.` };
        const record = {
          id: `marker-${++markerSeq}`,
          longitude: input.longitude, latitude: input.latitude,
          color: input.color ?? 'blue', label: input.label ?? ''
        };
        const element = buildElement(record);
        record.marker = new maplibregl.Marker(element ? { element, anchor: 'center' } : { color: MARKER_COLORS[record.color] });
        record.marker.setLngLat([record.longitude, record.latitude]).addTo(map);
        markers.set(record.id, record);
        return { marker: markerSummary(record) };
      }, false));
    add(tool('set_marker',
      'Update a plugin-created marker by ID: position, fixed-enumeration color, and/or plain-text label (empty string clears the label).',
      { id: STRING('Plugin marker ID from add_marker or list_markers'), ...markerProps }, ['id'],
      input => {
        const record = markers.get(input.id);
        if (!record) return { error: `Marker not found (only plugin markers are managed): ${input.id}` };
        const hasLng = has(input, 'longitude');
        const hasLat = has(input, 'latitude');
        if (hasLng !== hasLat) return { error: 'Supply longitude and latitude together.' };
        if (hasLng && !validLngLat(input)) return { error: 'Supply valid longitude and latitude.' };
        const error = validateMarkerFields(input);
        if (error) return { error };
        if (!hasLng && input.color === undefined && input.label === undefined) {
          return { error: 'Supply position, color, or label to change.' };
        }
        if (hasLng) {
          record.longitude = input.longitude;
          record.latitude = input.latitude;
          record.marker.setLngLat([record.longitude, record.latitude]);
        }
        if (input.color !== undefined) record.color = input.color;
        if (input.label !== undefined) record.label = input.label;
        refreshElement(record);
        return { marker: markerSummary(record) };
      }, false));
    add(tool('remove_marker', 'Remove a plugin-created marker by ID.',
      { id: STRING('Plugin marker ID') }, ['id'],
      input => {
        const record = markers.get(input.id);
        if (!record) return { error: `Marker not found (only plugin markers are managed): ${input.id}` };
        record.marker.remove();
        markers.delete(record.id);
        return { removed: record.id };
      }, false));
  }
}

/**
 * Popup tool set for plugin-created popups only; plain text, no HTML
 * @param {object} map Target MapLibre map
 * @param {object} deps Shared values from registerMapLibreTools
 * @param {(entry: object) => void} deps.add Tool list appender
 * @param {Function} deps.tool Tool definition factory with prefix and abort checks
 * @param {boolean} deps.readOnly Read-only tool registration flag
 * @param {object} deps.maplibregl MapLibre module with the Popup constructor
 * @param {Map<string, object>} deps.popups Plugin-created popups by plugin ID
 */
function addPopupTools(map, { add, tool, readOnly, maplibregl, popups }) {
  let popupSeq = 0;
  const popupSummary = record => ({
    id: record.id, longitude: record.longitude, latitude: record.latitude, text: record.text
  });
  add(tool('list_popups', 'List popups created by this plugin only. Site popups are not included.',
    {}, [], () => ({ popups: [...popups.values()].map(popupSummary) }), true));
  if (!readOnly) {
    const popupProps = {
      longitude: LNG, latitude: LAT,
      text: { type: 'string', minLength: 1, maxLength: 500, description: 'Plain text only, at most 500 characters. HTML is shown as text.' }
    };
    const validateText = text =>
      typeof text !== 'string' || text.length === 0 || text.length > 500
        ? 'text must be plain text of 1 to 500 characters.' : null;
    add(tool('add_popup',
      'Add a popup managed by this plugin, with plain text up to 500 characters. HTML is never interpreted.',
      popupProps, ['longitude', 'latitude', 'text'],
      input => {
        if (!validLngLat(input)) return { error: 'Supply valid longitude and latitude.' };
        const error = validateText(input.text);
        if (error) return { error };
        if (popups.size >= MAX_POPUPS) return { error: `Popup limit reached (${MAX_POPUPS}). Remove one first.` };
        const record = {
          id: `popup-${++popupSeq}`,
          longitude: input.longitude, latitude: input.latitude, text: input.text
        };
        record.popup = new maplibregl.Popup({ closeButton: true, closeOnClick: false });
        // Management release on a manual close with the × button: removal from
        // list_popups and a free slot. Idempotent handler, hence safe overlap with
        // remove_popup and dispose(), whose remove() also fires 'close'
        record.popup.on?.('close', () => {
          if (popups.get(record.id) === record) popups.delete(record.id);
        });
        popups.set(record.id, record);
        record.popup.setLngLat([record.longitude, record.latitude]).setText(record.text).addTo(map);
        return { popup: popupSummary(record) };
      }, false));
    add(tool('set_popup',
      'Update a plugin-created popup by ID: position and/or plain text (1 to 500 characters).',
      { id: STRING('Plugin popup ID from add_popup or list_popups'), ...popupProps }, ['id'],
      input => {
        const record = popups.get(input.id);
        if (!record) return { error: `Popup not found (only plugin popups are managed): ${input.id}` };
        const hasLng = has(input, 'longitude');
        const hasLat = has(input, 'latitude');
        if (hasLng !== hasLat) return { error: 'Supply longitude and latitude together.' };
        if (hasLng && !validLngLat(input)) return { error: 'Supply valid longitude and latitude.' };
        if (input.text !== undefined) {
          const error = validateText(input.text);
          if (error) return { error };
        }
        if (!hasLng && input.text === undefined) return { error: 'Supply position or text to change.' };
        if (hasLng) {
          record.longitude = input.longitude;
          record.latitude = input.latitude;
          record.popup.setLngLat([record.longitude, record.latitude]);
        }
        if (input.text !== undefined) {
          record.text = input.text;
          record.popup.setText(record.text);
        }
        return { popup: popupSummary(record) };
      }, false));
    add(tool('remove_popup', 'Remove a plugin-created popup by ID.',
      { id: STRING('Plugin popup ID') }, ['id'],
      input => {
        const record = popups.get(input.id);
        if (!record) return { error: `Popup not found (only plugin popups are managed): ${input.id}` };
        // Deletion before remove(), for an empty 'close' handler run without a race
        popups.delete(record.id);
        record.popup.remove();
        return { removed: record.id };
      }, false));
  }
}

/**
 * WebMCP tool registration for an existing map
 * @param {object} map Target MapLibre map
 * @param {object} [options] Site permissions and settings; details in README.md
 * @returns {Promise<object>} Registration result with tool names, dispose, and reallowLayerItem
 */
export async function registerMapLibreTools(map, options = {}) {
  const {
    context = globalThis.document?.modelContext,
    prefix = 'maplibre',
    readOnly = false,
    groups = {},
    writableLayers: writableOption,
    publicLayers: publicOption,
    attributeAllowlist: attributeOption,
    allowGeometry = false,
    openFeaturePopup,
    maxResponseBytes: maxResponseOption = 64 * 1024,
    maplibregl = globalThis.maplibregl
  } = options;

  if (!/^[a-z][a-z0-9_]{0,30}$/.test(prefix)) throw new TypeError('Invalid tool prefix');
  if (!Number.isFinite(maxResponseOption) || maxResponseOption < 512) {
    throw new TypeError('maxResponseBytes must be at least 512');
  }
  // 256 KiB design maximum, regardless of the site option
  const maxResponseBytes = Math.min(Math.floor(maxResponseOption), 256 * 1024);
  const writableLayers = stringSet(writableOption, 'writableLayers');
  if (openFeaturePopup !== undefined && typeof openFeaturePopup !== 'function') {
    throw new TypeError('openFeaturePopup must be a function');
  }
  const publicLayers = stringSet(publicOption, 'publicLayers');
  const attributesByLayer = attributeAllowlist(attributeOption);
  const groupEnabled = name => groups?.[name] !== false;

  const layerRecords = new Map(); // Visibility and filter records by layer ID
  const markers = new Map(); // Plugin-created markers only, by plugin ID
  const popups = new Map(); // Plugin-created popups only, by plugin ID
  const clearLayerRecords = () => layerRecords.clear();

  // Site-side conflict release; no equivalent tool for the AI agent
  const reallowLayerItem = (layerId, item) => {
    const record = layerRecords.get(layerId);
    if (!record) return { layerId, reallowed: [] };
    const items = item ? [item] : ['visibility', 'filter'];
    if (items.some(name => !['visibility', 'filter'].includes(name))) {
      throw new TypeError('item must be visibility or filter');
    }
    const reallowed = [];
    for (const name of items) {
      if (!record[name]) continue;
      const current = currentLayerValue(map, layerId, name);
      record[name] = { original: clone(current), lastApplied: clone(current), conflict: false };
      reallowed.push(name);
    }
    return { layerId, reallowed };
  };

  if (typeof context?.registerTool !== 'function') {
    return { registered: false, count: 0, tools: [], dispose() {}, reallowLayerItem };
  }

  const lifecycle = new AbortController();
  let originalSetStyle = null;
  let wrappedSetStyle = null;
  const onStyleLoad = () => clearLayerRecords();
  const dispose = () => {
    lifecycle.abort();
    map.off?.('remove', dispose);
    map.off?.('style.load', onStyleLoad);
    if (wrappedSetStyle && map.setStyle === wrappedSetStyle) map.setStyle = originalSetStyle;
    clearLayerRecords();
    // Snapshot and clear before removal; protection against the 'close' handler,
    // which also deletes from the same Map
    const managedMarkers = [...markers.values()];
    const managedPopups = [...popups.values()];
    markers.clear();
    popups.clear();
    for (const record of managedMarkers) record.marker.remove?.();
    for (const record of managedPopups) record.popup.remove?.();
  };

  const tool = (name, description, properties, required, execute, readOnlyHint) => ({
    name: `${prefix}_${name}`,
    description,
    inputSchema: schema(properties, required),
    annotations: { readOnlyHint },
    execute(input, { signal } = {}) {
      const throwIfAborted = () => {
        signal?.throwIfAborted();
        lifecycle.signal.throwIfAborted();
      };
      throwIfAborted();
      const result = execute(input ?? {}, throwIfAborted);
      return result instanceof Promise ? result.then(out) : out(result);
    }
  });

  const tools = [];
  const add = entry => tools.push(entry);

  const common = { add, tool, readOnly };
  if (groupEnabled('camera')) addCameraTools(map, common);
  if (groupEnabled('layer')) {
    addLayerTools(map, { ...common, writableLayers, publicLayers, attributesByLayer, layerRecords });
  }
  // No feature tools without public layers
  if (groupEnabled('feature') && publicLayers.size > 0) {
    addFeatureTools(map, {
      ...common, publicLayers, attributesByLayer, allowGeometry, maxResponseBytes, openFeaturePopup
    });
  }
  if (groupEnabled('marker') && typeof maplibregl?.Marker === 'function') {
    addMarkerTools(map, { ...common, maplibregl, markers });
  }
  if (groupEnabled('popup') && typeof maplibregl?.Popup === 'function') {
    addPopupTools(map, { ...common, maplibregl, popups });
  }

  // Stale layer records after a style change; setStyle wrapper for immediate cleanup
  map.on?.('remove', dispose);
  map.on?.('style.load', onStyleLoad);
  if (typeof map.setStyle === 'function') {
    originalSetStyle = map.setStyle;
    wrappedSetStyle = function (...args) {
      const result = originalSetStyle.apply(this, args);
      clearLayerRecords();
      return result;
    };
    map.setStyle = wrappedSetStyle;
  }

  try {
    for (const entry of tools) {
      lifecycle.signal.throwIfAborted();
      await context.registerTool(entry, { signal: lifecycle.signal });
    }
    lifecycle.signal.throwIfAborted();
    return {
      registered: true,
      count: tools.length,
      tools: tools.map(entry => entry.name),
      dispose,
      reallowLayerItem
    };
  } catch (error) {
    dispose();
    throw error;
  }
}
