/**
 * Zero-Data 1-to-1 WebRTC Signaling Protocol
 *
 * PRIVACY & SECURITY INVARIANTS:
 * 1. Strictly 1-to-1 (at most 2 WebSockets in any Durable Object room; 3rd peer is rejected).
 * 2. Uses Cloudflare Durable Object WebSocket Hibernation API (`ctx.acceptWebSocket` / `webSocketMessage` / `webSocketClose` / `webSocketError`)
 *    so the Durable Object hibernates at near-zero cost while waiting for peer scan or ICE exchange, and uses ZERO durable storage (`ctx.storage` is never written!).
 * 3. STRICTLY FORBIDDEN from carrying or storing any personal data or artwork data (project names, palettes, pixel buffers, history, device names, user IDs).
 *    Every message is strictly validated against a minimal whitelist of WebRTC SDP (`offer` / `answer`), ICE candidate (`ice`), and lifecycle (`leave`) fields.
 */

export const MAX_SIGNALING_PEERS = 2
export const MAX_SIGNALING_MESSAGE_BYTES = 16_384
export const ROOM_ID_REGEX = /^[A-Za-z0-9_-]{8,48}$/

export type PeerSlot = 'host' | 'guest'

export type ClientSignalingMessage =
  | {
      type: 'offer'
      sdp: string
    }
  | {
      type: 'answer'
      sdp: string
    }
  | {
      type: 'ice'
      candidate: string
      sdpMid: string | null
      sdpMLineIndex: number | null
      usernameFragment?: string | null
    }
  | {
      type: 'leave'
    }

export type ServerSignalingMessage =
  | {
      type: 'joined'
      role: PeerSlot
      peerConnected: boolean
    }
  | {
      type: 'peer-joined'
    }
  | {
      type: 'peer-left'
    }
  | {
      type: 'offer'
      sdp: string
    }
  | {
      type: 'answer'
      sdp: string
    }
  | {
      type: 'ice'
      candidate: string
      sdpMid: string | null
      sdpMLineIndex: number | null
      usernameFragment?: string | null
    }
  | {
      type: 'error'
      code: 'ROOM_FULL' | 'INVALID_SIGNAL'
    }

const ALLOWED_KEYS_BY_TYPE: Record<ClientSignalingMessage['type'], ReadonlySet<string>> = {
  offer: new Set(['type', 'sdp']),
  answer: new Set(['type', 'sdp']),
  ice: new Set(['type', 'candidate', 'sdpMid', 'sdpMLineIndex', 'usernameFragment']),
  leave: new Set(['type']),
}

/**
 * Validates and sanitizes an incoming WebSocket frame so ONLY pure WebRTC SDP / ICE signaling
 * can ever pass through the Durable Object. Any extra fields (such as project names, pixels,
 * palettes, metadata, or binary frames) are rejected immediately.
 */
export function parseAndSanitizeSignalingMessage(
  raw: string | ArrayBuffer
): ClientSignalingMessage | null {
  if (typeof raw !== 'string') {
    // Binary frames are strictly rejected on the signaling WebSocket
    return null
  }
  if (raw.length === 0 || raw.length > MAX_SIGNALING_MESSAGE_BYTES) {
    return null
  }

  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return null
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return null
  }

  const record = parsed as Record<string, unknown>
  const msgType = record.type
  if (
    msgType !== 'offer' &&
    msgType !== 'answer' &&
    msgType !== 'ice' &&
    msgType !== 'leave'
  ) {
    return null
  }

  const allowedKeys = ALLOWED_KEYS_BY_TYPE[msgType]
  for (const key of Object.keys(record)) {
    if (!allowedKeys.has(key)) {
      // Reject any unexpected / metadata / artwork / personal fields!
      return null
    }
  }

  if (msgType === 'offer' || msgType === 'answer') {
    const sdp = record.sdp
    if (
      typeof sdp !== 'string' ||
      sdp.length < 10 ||
      sdp.length > 14_000 ||
      !sdp.startsWith('v=0')
    ) {
      return null
    }
    return { type: msgType, sdp }
  }

  if (msgType === 'ice') {
    const candidate = record.candidate
    const sdpMid = record.sdpMid ?? null
    const sdpMLineIndex = record.sdpMLineIndex ?? null
    const usernameFragment = record.usernameFragment

    if (typeof candidate !== 'string' || candidate.length > 2048) {
      return null
    }
    if (sdpMid !== null && (typeof sdpMid !== 'string' || sdpMid.length > 64)) {
      return null
    }
    if (
      sdpMLineIndex !== null &&
      (typeof sdpMLineIndex !== 'number' ||
        !Number.isInteger(sdpMLineIndex) ||
        sdpMLineIndex < 0 ||
        sdpMLineIndex > 16)
    ) {
      return null
    }
    if (
      usernameFragment !== undefined &&
      usernameFragment !== null &&
      (typeof usernameFragment !== 'string' || usernameFragment.length > 128)
    ) {
      return null
    }

    return {
      type: 'ice',
      candidate,
      sdpMid,
      sdpMLineIndex,
      ...(usernameFragment !== undefined ? { usernameFragment } : {}),
    }
  }

  return { type: 'leave' }
}

export function isValidRoomId(roomId: string): boolean {
  return ROOM_ID_REGEX.test(roomId)
}
