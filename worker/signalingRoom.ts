import { DurableObject } from 'cloudflare:workers'
import {
  MAX_SIGNALING_PEERS,
  parseAndSanitizeSignalingMessage,
  type PeerSlot,
  type ServerSignalingMessage,
} from './signalingProtocol'

/**
 * `RtcSignalingRoom` — Hibernatable WebSocket Durable Object for 1-to-1 WebRTC Signaling
 *
 * Key Guarantees:
 * - Uses `this.ctx.acceptWebSocket(server, [role])` + `webSocketMessage` / `webSocketClose` / `webSocketError`
 *   so Cloudflare automatically hibernates the Durable Object in memory-free sleep between signaling frames.
 * - Uses `this.ctx.setWebSocketAutoResponse` for lightweight ping/pong without waking the Durable Object!
 * - Strictly 1-to-1 (`MAX_SIGNALING_PEERS = 2`): rejects any 3rd connection with HTTP 409 (`ROOM_FULL`).
 * - NEVER reads or writes `this.ctx.storage` — zero persistence, zero logs of user/artwork data.
 * - Rejects binary frames and any JSON payload containing fields outside pure WebRTC SDP / ICE candidates.
 */
export class RtcSignalingRoom extends DurableObject<Record<string, unknown>> {
  constructor(ctx: DurableObjectState, env: Record<string, unknown>) {
    super(ctx, env)
    this.ctx.setWebSocketAutoResponse(
      new WebSocketRequestResponsePair('ping', 'pong')
    )
  }

  async fetch(request: Request): Promise<Response> {
    const upgradeHeader = request.headers.get('Upgrade')
    if (!upgradeHeader || upgradeHeader.toLowerCase() !== 'websocket') {
      return Response.json(
        { error: 'Expected WebSocket Upgrade' },
        { status: 426 }
      )
    }

    const activeSockets = this.ctx.getWebSockets()
    if (activeSockets.length >= MAX_SIGNALING_PEERS) {
      return Response.json(
        { error: 'Room is full (1-to-1 only)', code: 'ROOM_FULL' },
        { status: 409 }
      )
    }

    const existingHostSockets = this.ctx.getWebSockets('host')
    const assignedRole: PeerSlot =
      existingHostSockets.length === 0 ? 'host' : 'guest'

    const pair = new WebSocketPair()
    const client = pair[0]
    const server = pair[1]

    // Register with Hibernation API using role tag ('host' | 'guest') — NO personal identifiers!
    this.ctx.acceptWebSocket(server, [assignedRole])

    const peerAlreadyPresent = activeSockets.length === 1
    this.sendSignal(server, {
      type: 'joined',
      role: assignedRole,
      peerConnected: peerAlreadyPresent,
    })

    if (peerAlreadyPresent) {
      for (const peerWs of activeSockets) {
        this.sendSignal(peerWs, { type: 'peer-joined' })
      }
    }

    return new Response(null, {
      status: 101,
      webSocket: client,
    })
  }

  async webSocketMessage(
    ws: WebSocket,
    message: string | ArrayBuffer
  ): Promise<void> {
    const sanitized = parseAndSanitizeSignalingMessage(message)
    if (!sanitized) {
      this.sendSignal(ws, { type: 'error', code: 'INVALID_SIGNAL' })
      try {
        ws.close(1008, 'Invalid signaling payload')
      } catch {
        // ignore close error
      }
      return
    }

    if (sanitized.type === 'leave') {
      this.notifyPeerLeft(ws)
      try {
        ws.close(1000, 'Left signaling room')
      } catch {
        // ignore
      }
      return
    }

    // Relay strictly sanitized SDP / ICE frame to the single other peer in this 1-to-1 room
    const peers = this.ctx.getWebSockets().filter((peer) => peer !== ws)
    for (const peer of peers) {
      this.sendSignal(peer, sanitized)
    }
  }

  async webSocketClose(
    ws: WebSocket,
    code: number,
    reason: string,
    _wasClean: boolean
  ): Promise<void> {
    this.notifyPeerLeft(ws)
    try {
      ws.close(code, reason || 'Closed')
    } catch {
      // ignore if already closed
    }
  }

  async webSocketError(ws: WebSocket, _error: unknown): Promise<void> {
    this.notifyPeerLeft(ws)
    try {
      ws.close(1011, 'WebSocket error')
    } catch {
      // ignore
    }
  }

  private notifyPeerLeft(departingWs: WebSocket): void {
    const peers = this.ctx
      .getWebSockets()
      .filter((peer) => peer !== departingWs)
    for (const peer of peers) {
      this.sendSignal(peer, { type: 'peer-left' })
    }
  }

  private sendSignal(ws: WebSocket, payload: ServerSignalingMessage): void {
    try {
      ws.send(JSON.stringify(payload))
    } catch {
      // Ignore send errors on closing sockets
    }
  }
}
