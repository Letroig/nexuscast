/**
 * ICE Server Configuration (STUN + TURN)
 *
 * Ensures friends on different networks (including Brazilian CGNAT / Symmetric NAT)
 * can always connect seamlessly via WebRTC.
 *
 * Priority:
 *  1. Metered.ca Open Relay / Free TURN API (if METERED_APP_NAME & METERED_API_KEY env vars set)
 *  2. Custom TURN server (if TURN_URLS, TURN_USERNAME, TURN_CREDENTIAL env vars set)
 *  3. Reliable public STUN servers (Google, Cloudflare, Twilio) — works for ~80% of NATs
 */

const DEFAULT_STUN_SERVERS = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
  { urls: 'stun:stun2.l.google.com:19302' },
  { urls: 'stun:stun.cloudflare.com:3478' },
  { urls: 'stun:global.stun.twilio.com:3478' },
];

let cachedMeteredIce = null;
let cachedMeteredExpiresAt = 0;

export async function getIceServers() {
  const servers = [...DEFAULT_STUN_SERVERS];
  let hasTurn = false;

  // 1. Custom TURN from environment variables (Coturn, Cloudflare Calls, Twilio, etc.)
  if (process.env.TURN_URLS) {
    const urls = process.env.TURN_URLS.split(',')
      .map((u) => u.trim())
      .filter(Boolean);
    if (urls.length > 0) {
      const entry = { urls };
      if (process.env.TURN_USERNAME) entry.username = process.env.TURN_USERNAME;
      if (process.env.TURN_CREDENTIAL) entry.credential = process.env.TURN_CREDENTIAL;
      servers.push(entry);
      hasTurn = true;
    }
  }

  // 2. Metered.ca TURN API (free 50GB/mo tier, great for friends across CGNAT)
  const meteredApp = process.env.METERED_APP_NAME;
  const meteredKey = process.env.METERED_API_KEY;
  if (meteredApp && meteredKey) {
    try {
      const now = Date.now();
      if (cachedMeteredIce && now < cachedMeteredExpiresAt) {
        servers.push(...cachedMeteredIce);
        hasTurn = true;
      } else {
        const resp = await fetch(
          `https://${meteredApp}.metered.live/api/v1/turn/credentials?apiKey=${encodeURIComponent(meteredKey)}`,
          { signal: AbortSignal.timeout(4000) }
        );
        if (resp.ok) {
          const data = await resp.json();
          if (Array.isArray(data) && data.length > 0) {
            cachedMeteredIce = data;
            cachedMeteredExpiresAt = now + 10 * 60 * 1000; // 10 min cache
            servers.push(...data);
            hasTurn = true;
          }
        }
      }
    } catch (err) {
      console.warn('[ICE] Failed to fetch Metered TURN credentials:', err.message);
    }
  }

  return {
    iceServers: servers,
    hasTurn,
    iceCandidatePoolSize: 10,
  };
}
