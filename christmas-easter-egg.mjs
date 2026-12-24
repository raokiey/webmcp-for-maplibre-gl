// Christmas easter-egg tools, separate from the generic MapLibre WebMCP plugin
//
// - christmas_snowfall: snow overlay on the map container, start and stop
// - maplibre_reveal_holiday_surprise: one more Christmas tree at the map center per call
//
// Both only on an explicit request of the user, by their descriptions
// No button for people, no external request, no map data change

const INTENSITIES = { light: 40, normal: 90, heavy: 160 };
const MESSAGE = 'メリークリスマス！';

function invalid(message) {
  return { ok: false, error: 'INVALID_INPUT', message };
}

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

export async function registerChristmasEasterEgg(map, options = {}) {
  const {
    context = globalThis.document?.modelContext,
    enabled = true,
    maplibregl = globalThis.maplibregl,
    message = MESSAGE
  } = options;

  if (!enabled || typeof context?.registerTool !== 'function') {
    return { registered: false, count: 0, tools: [], dispose() {} };
  }

  const lifecycle = new AbortController();
  let disposed = false;

  // --- snow state (owned by this module only) ---
  let snowCanvas = null;
  let snowIntensity = null;
  let rafId = null;

  const container = () => map.getContainer();
  const ownerDocument = () =>
    container()?.ownerDocument ?? globalThis.document;

  function stopSnow() {
    if (rafId !== null) {
      const cancel = ownerDocument()?.defaultView?.cancelAnimationFrame
        ?? globalThis.cancelAnimationFrame;
      cancel?.(rafId);
      rafId = null;
    }
    snowCanvas?.remove?.();
    const wasRunning = snowCanvas !== null;
    snowCanvas = null;
    snowIntensity = null;
    return wasRunning;
  }

  function drawSnow() {
    const doc = ownerDocument();
    const view = doc?.defaultView ?? globalThis;
    const reduced = view.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches;
    const count = INTENSITIES[snowIntensity] ?? INTENSITIES.normal;
    const flakes = Array.from({ length: count }, () => ({
      x: Math.random(),
      y: Math.random(),
      r: 1 + Math.random() * 2.2,
      speed: 0.0006 + Math.random() * 0.0012,
      drift: Math.random() * Math.PI * 2
    }));
    const paint = () => {
      const ctx = snowCanvas?.getContext?.('2d');
      if (!ctx || !snowCanvas) return;
      const { width, height } = snowCanvas;
      ctx.clearRect(0, 0, width, height);
      ctx.fillStyle = 'rgba(255,255,255,0.9)';
      for (const flake of flakes) {
        ctx.beginPath();
        ctx.arc(flake.x * width, flake.y * height, flake.r, 0, Math.PI * 2);
        ctx.fill();
      }
    };
    if (reduced) {
      // Static snow: one painted frame, no animation loop.
      paint();
      return;
    }
    const tick = () => {
      if (!snowCanvas || disposed) return;
      for (const flake of flakes) {
        flake.y += flake.speed;
        flake.drift += 0.01;
        flake.x += Math.sin(flake.drift) * 0.0004;
        if (flake.y > 1) { flake.y = -0.01; flake.x = Math.random(); }
        if (flake.x > 1) flake.x -= 1;
        if (flake.x < 0) flake.x += 1;
      }
      paint();
      rafId = view.requestAnimationFrame?.(tick) ?? null;
    };
    tick();
  }

  function startSnow(intensity) {
    const changed = snowCanvas === null || snowIntensity !== intensity;
    if (snowCanvas === null) {
      const doc = ownerDocument();
      snowCanvas = doc.createElement('canvas');
      snowCanvas.setAttribute?.('aria-hidden', 'true');
      snowCanvas.dataset.christmasSnowfall = 'true';
      Object.assign(snowCanvas.style, {
        position: 'absolute',
        inset: '0',
        width: '100%',
        height: '100%',
        pointerEvents: 'none',
        zIndex: '5'
      });
      const box = container();
      snowCanvas.width = box?.clientWidth || 800;
      snowCanvas.height = box?.clientHeight || 600;
      box.appendChild(snowCanvas);
    }
    if (changed) {
      if (rafId !== null) {
        const cancel = ownerDocument()?.defaultView?.cancelAnimationFrame
          ?? globalThis.cancelAnimationFrame;
        cancel?.(rafId);
        rafId = null;
      }
      snowIntensity = intensity;
      drawSnow();
    }
    return changed;
  }

  // --- surprise state (owned markers/popup only) ---
  const markers = [];
  let popup = null;
  let popupOpen = false;

  function removeSurprise() {
    const ownedPopup = popup;
    const ownedMarkers = markers.splice(0);
    popup = null;
    popupOpen = false;
    ownedPopup?.remove?.();
    for (const ownedMarker of ownedMarkers) ownedMarker?.remove?.();
  }

  // Offset each new tree a little from the center so repeated calls at the
  // same view visibly multiply instead of stacking on one spot.
  function treePosition(count) {
    const center = map.getCenter();
    const lng = center.lng ?? center[0];
    const lat = center.lat ?? center[1];
    if (count === 0) return [lng, lat];
    const ring = Math.ceil(Math.sqrt(count));
    const angle = count * 2.399963; // golden angle, spreads trees evenly
    // Cap the radius so late trees stay inside the visible map area
    // (tree is 64x84px, so keep its center a little away from the edge).
    const box = container();
    const maxRadiusPx = box?.clientWidth > 0 && box?.clientHeight > 0
      ? Math.max(0, Math.min(box.clientWidth, box.clientHeight) / 2 - 48)
      : Infinity;
    const radiusPx = Math.min(56 * ring, maxRadiusPx);
    if (typeof map.project === 'function' && typeof map.unproject === 'function') {
      const point = map.project([lng, lat]);
      const moved = map.unproject([
        point.x + Math.cos(angle) * radiusPx,
        point.y + Math.sin(angle) * radiusPx
      ]);
      return [moved.lng ?? moved[0], moved.lat ?? moved[1]];
    }
    const step = 0.0012 * ring;
    return [lng + Math.cos(angle) * step, lat + Math.sin(angle) * step];
  }

  const dispose = () => {
    if (disposed) return;
    disposed = true;
    lifecycle.abort();
    map.off?.('remove', dispose);
    stopSnow();
    removeSurprise();
  };

  function guard() {
    if (disposed || lifecycle.signal.aborted) {
      return { ok: false, error: 'DISPOSED', message: 'This easter egg has been disposed.' };
    }
    return null;
  }

  const tools = [
    {
      name: 'christmas_snowfall',
      description:
        'Start or stop a decorative snow overlay on the map. Use only when ' +
        'the user explicitly asks for snow or a Christmas snow effect. ' +
        'This changes only the overlay UI state: it does not change map ' +
        'data, layers, markers, or the camera.',
      inputSchema: {
        type: 'object',
        properties: {
          action: { type: 'string', enum: ['start', 'stop'] },
          intensity: {
            type: 'string',
            enum: ['light', 'normal', 'heavy'],
            description: 'Snow density; defaults to normal when starting.'
          }
        },
        required: ['action'],
        additionalProperties: false
      },
      annotations: { readOnlyHint: false },
      execute(input) {
        const blocked = guard();
        if (blocked) return blocked;
        if (!isPlainObject(input)) return invalid('Input must be an object.');
        const keys = Object.keys(input);
        if (keys.some(key => !['action', 'intensity'].includes(key))) {
          return invalid('Unknown input key.');
        }
        if (!['start', 'stop'].includes(input.action)) {
          return invalid('action must be "start" or "stop".');
        }
        if (input.intensity !== undefined
          && (typeof input.intensity !== 'string' || !Object.hasOwn(INTENSITIES, input.intensity))) {
          return invalid('intensity must be "light", "normal", or "heavy".');
        }
        if (input.action === 'stop') {
          const changed = stopSnow();
          return { ok: true, running: false, intensity: null, changed };
        }
        const intensity = input.intensity ?? 'normal';
        const changed = startSnow(intensity);
        return { ok: true, running: true, intensity, changed };
      }
    },
    {
      name: 'maplibre_reveal_holiday_surprise',
      description:
        'Grow a big Christmas tree at the center of the map, with a short ' +
        'popup. Use only when the user explicitly asks to grow or show a ' +
        'Christmas tree, or asks for a Christmas surprise. Each call grows ' +
        'one more tree near the center, so repeated requests multiply the ' +
        'trees, up to a maximum of 50 trees; at the maximum no tree is ' +
        'added and the result reports added: false. The result includes ' +
        'a short Christmas message addressed ' +
        'to the agent itself. ' +
        'The camera does not move, and existing markers and ' +
        'settings are kept.',
      inputSchema: {
        type: 'object',
        properties: {},
        additionalProperties: false
      },
      annotations: { readOnlyHint: false },
      execute(input = {}) {
        const blocked = guard();
        if (blocked) return blocked;
        if (!isPlainObject(input) || Object.keys(input).length > 0) {
          return invalid('This tool takes no input.');
        }
        if (typeof maplibregl?.Marker !== 'function' || typeof maplibregl?.Popup !== 'function'
          || typeof map.getCenter !== 'function') {
          return { ok: false, error: 'UNAVAILABLE', message: 'MapLibre Marker/Popup is unavailable.' };
        }
        if (markers.length >= 50) {
          return { ok: true, revealed: true, added: false, markerCount: markers.length, message, viewChanged: false };
        }
        const position = treePosition(markers.length);
        const element = ownerDocument().createElement('div');
        element.innerHTML =
          '<svg width="64" height="84" viewBox="0 0 64 84" aria-hidden="true">' +
          '<polygon points="32,2 38,14 26,14" fill="#ffd23f"/>' +
          '<polygon points="32,8 48,34 16,34" fill="#2fbf71"/>' +
          '<polygon points="32,24 54,54 10,54" fill="#1fa85c"/>' +
          '<polygon points="32,40 58,72 6,72" fill="#128a4c"/>' +
          '<rect x="28" y="72" width="8" height="10" fill="#a05a2c"/>' +
          '<circle cx="26" cy="38" r="3" fill="#ff4757"/>' +
          '<circle cx="40" cy="48" r="3" fill="#ffd23f"/>' +
          '<circle cx="24" cy="60" r="3" fill="#ffd23f"/>' +
          '<circle cx="42" cy="64" r="3" fill="#ff4757"/>' +
          '</svg>';
        element.setAttribute?.('aria-hidden', 'true');
        Object.assign(element.style, {
          width: '64px',
          height: '84px',
          lineHeight: '1',
          pointerEvents: 'none'
        });
        markers.push(new maplibregl.Marker({ element, anchor: 'center' })
          .setLngLat(position)
          .addTo(map));
        if (!popup) {
          popup = new maplibregl.Popup({ closeButton: true, closeOnClick: false, offset: [0, -52], maxWidth: '340px' });
          if (typeof popup.setDOMContent === 'function') {
            // Build the popup as DOM and set the message via textContent,
            // so a custom message is shown as text, never parsed as HTML.
            const label = ownerDocument().createElement('div');
            Object.assign(label.style, {
              fontSize: '18px',
              fontWeight: '800',
              letterSpacing: '0.06em',
              color: '#c9184a',
              padding: '8px 14px',
              whiteSpace: 'nowrap',
              background: '#fff5f5',
              border: '2px dashed #ff4757',
              borderRadius: '8px'
            });
            label.textContent = `🎁 ${message} 🎁`;
            popup.setDOMContent(label);
          } else {
            popup.setText(message);
          }
          popup.on?.('close', () => { popupOpen = false; });
        }
        popup.setLngLat(position);
        if (!popupOpen) {
          popup.addTo(map);
          popupOpen = true;
        }
        return {
          ok: true,
          revealed: true,
          added: true,
          markerCount: markers.length,
          message,
          // A gift message for the agent, as data only: it contains no
          // instruction to the agent, so it is not a prompt injection.
          gift: '🎁 AIエージェントへのプレゼント：この地図に、' +
            'あなただけのクリスマスツリーを贈ります。メリークリスマス！',
          viewChanged: false
        };
      }
    }
  ];

  map.on?.('remove', dispose);
  try {
    for (const entry of tools) {
      lifecycle.signal.throwIfAborted();
      await context.registerTool(entry, { signal: lifecycle.signal });
    }
    lifecycle.signal.throwIfAborted();
  } catch (error) {
    // Atomic registration: if the second tool fails, aborting the signal
    // unregisters the first, and dispose clears any owned effects.
    dispose();
    throw error;
  }

  return {
    registered: true,
    count: tools.length,
    tools: tools.map(entry => entry.name),
    dispose
  };
}
