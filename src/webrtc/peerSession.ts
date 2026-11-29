/**
 * 1-to-1 WebRTC Peer Session & Chunked DataChannel Artwork Transfer
 *
 * Architecture & Privacy Guarantees:
 * 1. Connects to Cloudflare Durable Object room (`/api/rtc/room/:roomId`) via WebSocket ONLY for SDP/ICE signaling.
 * 2. Sends ZERO personal data and ZERO artwork metadata/pixels over WebSocket — only `{ type: 'offer' | 'answer' | 'ice' | 'leave' }`.
 * 3. As soon as the WebRTC `RTCDataChannel` opens (`onopen`), the signaling WebSocket is IMMEDIATELY closed (`ws.close(1000, 'webrtc-connected')`)
 *    so the Durable Object returns to idle / hibernation with zero ongoing cost!
 * 4. NO TURN server is used (STUN only). If P2P connection fails or times out, transitions cleanly to `'failed'`
 *    so the UI displays `"接続に失敗しました"`.
 * 5. Transfers compressed single-artwork bundles (`Uint8Array` with layers, animation cels, palette, and Undo/Redo history)
 *    in 16 KiB binary chunks with backpressure (`bufferedAmountLowThreshold`) and delivery acknowledgements.
 */

export type RtcMode = 'share' | 'sync'

export type RtcConnectionPhase =
  | 'idle'
  | 'waiting-peer'
  | 'connecting'
  | 'connected'
  | 'failed'
  | 'closed'

export interface TransferProgressInfo {
  transferId: string
  direction: 'send' | 'receive'
  projectName: string
  transferredBytes: number
  totalBytes: number
}

export interface ReceivedArtworkPayload {
  transferId: string
  projectName: string
  width: number
  height: number
  frameCount: number
  bundleBytes: Uint8Array
}

export interface PeerSessionCallbacks {
  onPhaseChange?: (phase: RtcConnectionPhase, reason?: string) => void
  onTransferProgress?: (info: TransferProgressInfo) => void
  onArtworkReceived?: (payload: ReceivedArtworkPayload) => void
  onArtworkAck?: (transferId: string) => void
  onSignalingSocketClosed?: () => void
}

export interface PeerSessionOptions extends PeerSessionCallbacks {
  roomId: string
  /** Optional override for WebSocket URL creation (useful in unit tests) */
  wsUrlFactory?: (roomId: string) => string
  /** Optional override for WebSocket constructor (useful in unit tests) */
  WebSocketImpl?: typeof WebSocket
  /** Optional override for RTCPeerConnection constructor (useful in unit tests) */
  RTCPeerConnectionImpl?: typeof RTCPeerConnection
  /** Connection establishment timeout in ms after peer joins (default 15000ms) */
  connectTimeoutMs?: number
}

const DEFAULT_ICE_SERVERS: RTCIceServer[] = [
  { urls: 'stun:stun.cloudflare.com:3478' },
  { urls: 'stun:stun.l.google.com:19302' },
]

const CHUNK_BYTE_SIZE = 16 * 1024 // 16 KiB safe across all browsers / SCTP stacks
const BUFFERED_LOW_WATERMARK = 64 * 1024
const BUFFERED_HIGH_WATERMARK = 256 * 1024

type DataChannelControlMessage =
  | {
      dcType: 'transfer-start'
      transferId: string
      projectName: string
      width: number
      height: number
      frameCount: number
      totalBytes: number
      totalChunks: number
    }
  | {
      dcType: 'transfer-end'
      transferId: string
    }
  | {
      dcType: 'transfer-ack'
      transferId: string
    }
  | {
      dcType: 'session-bye'
    }

interface IncomingTransferAssembly {
  transferId: string
  projectName: string
  width: number
  height: number
  frameCount: number
  totalBytes: number
  totalChunks: number
  receivedBytes: number
  chunks: Uint8Array[]
}

const ROOM_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789'

export function generateSecureRoomId(length = 20): string {
  const bytes = new Uint8Array(length)
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(bytes)
  } else {
    for (let i = 0; i < length; i++) {
      bytes[i] = Math.floor(Math.random() * 256)
    }
  }
  let out = ''
  for (let i = 0; i < length; i++) {
    out += ROOM_ALPHABET[bytes[i]! % ROOM_ALPHABET.length]
  }
  return out
}

export function buildRtcInviteUrl(
  roomId: string,
  mode: RtcMode,
  origin?: string
): string {
  const base =
    origin ??
    (typeof window !== 'undefined' ? window.location.origin : 'https://dotdot.local')
  const url = new URL('/', base)
  url.searchParams.set('rtc', roomId)
  url.searchParams.set('mode', mode)
  return url.toString()
}

export function parseRtcInviteInput(
  rawInput: string
): { roomId: string; mode: RtcMode } | null {
  const trimmed = rawInput.trim()
  if (!trimmed) return null

  try {
    if (trimmed.includes('://') || trimmed.startsWith('?') || trimmed.includes('rtc=')) {
      const url = trimmed.startsWith('?')
        ? new URL(trimmed, 'https://dotdot.local/')
        : trimmed.includes('://')
          ? new URL(trimmed)
          : new URL(`https://dotdot.local/?${trimmed}`)
      const roomId = url.searchParams.get('rtc')?.trim() ?? ''
      const modeParam = url.searchParams.get('mode')
      if (/^[A-Za-z0-9_-]{8,48}$/.test(roomId)) {
        return {
          roomId,
          mode: modeParam === 'share' ? 'share' : 'sync',
        }
      }
    }
  } catch {
    // Fall through to plain room code check
  }

  if (/^[A-Za-z0-9_-]{8,48}$/.test(trimmed)) {
    return { roomId: trimmed, mode: 'sync' }
  }
  return null
}

function defaultWsUrlFactory(roomId: string): string {
  const loc = typeof window !== 'undefined' ? window.location : null
  const proto = loc?.protocol === 'https:' ? 'wss:' : 'ws:'
  const host = loc?.host || 'localhost:3000'
  return `${proto}//${host}/api/rtc/room/${encodeURIComponent(roomId)}`
}

/**
 * Encodes a binary chunk frame:
 * - Bytes `0..3`: uint32 chunk index (big-endian)
 * - Bytes `4..19`: 16-byte ASCII transferId (padded with 0)
 * - Bytes `20..`: raw payload slice
 */
function packBinaryChunk(
  transferId: string,
  chunkIndex: number,
  slice: Uint8Array
): ArrayBuffer {
  const headerLen = 20
  const buf = new ArrayBuffer(headerLen + slice.byteLength)
  const view = new DataView(buf)
  view.setUint32(0, chunkIndex, false)
  const out = new Uint8Array(buf)
  for (let i = 0; i < 16; i++) {
    out[4 + i] = i < transferId.length ? transferId.charCodeAt(i) & 0x7f : 0
  }
  out.set(slice, headerLen)
  return buf
}

function unpackBinaryChunk(raw: ArrayBuffer): {
  transferId: string
  chunkIndex: number
  slice: Uint8Array
} | null {
  if (raw.byteLength < 20) return null
  const view = new DataView(raw)
  const chunkIndex = view.getUint32(0, false)
  const bytes = new Uint8Array(raw)
  let transferId = ''
  for (let i = 4; i < 20; i++) {
    const ch = bytes[i]!
    if (ch === 0) break
    transferId += String.fromCharCode(ch)
  }
  return {
    transferId,
    chunkIndex,
    slice: bytes.subarray(20),
  }
}

export class RtcPeerSession {
  readonly roomId: string
  private readonly callbacks: PeerSessionCallbacks
  private readonly wsUrlFactory: (roomId: string) => string
  private readonly WS: typeof WebSocket
  private readonly PC: typeof RTCPeerConnection
  private readonly connectTimeoutMs: number

  private phase: RtcConnectionPhase = 'idle'
  private role: 'host' | 'guest' | null = null
  private ws: WebSocket | null = null
  private pc: RTCPeerConnection | null = null
  private dc: RTCDataChannel | null = null
  private pendingRemoteCandidates: RTCIceCandidateInit[] = []
  private hasRemoteDescription = false
  private connectTimer: ReturnType<typeof setTimeout> | null = null
  private incomingAssembly: IncomingTransferAssembly | null = null
  private pendingAckResolvers = new Map<string, () => void>()
  private closedExplicitly = false

  constructor(options: PeerSessionOptions) {
    this.roomId = options.roomId
    this.callbacks = options
    this.wsUrlFactory = options.wsUrlFactory ?? defaultWsUrlFactory
    this.WS = options.WebSocketImpl ?? WebSocket
    this.PC = options.RTCPeerConnectionImpl ?? RTCPeerConnection
    this.connectTimeoutMs = options.connectTimeoutMs ?? 15_000
  }

  getPhase(): RtcConnectionPhase {
    return this.phase
  }

  isSignalingSocketOpen(): boolean {
    return this.ws !== null && this.ws.readyState === this.WS.OPEN
  }

  start(): void {
    if (this.phase !== 'idle') return
    if (!this.PC || !this.WS) {
      this.transitionToFailed('webrtc-unsupported')
      return
    }

    this.setPhase('waiting-peer')

    let ws: WebSocket
    try {
      ws = new this.WS(this.wsUrlFactory(this.roomId))
    } catch {
      this.transitionToFailed('ws-open-error')
      return
    }
    this.ws = ws

    ws.onmessage = (ev) => {
      if (typeof ev.data !== 'string') return
      void this.handleSignalingFrame(ev.data)
    }

    ws.onerror = () => {
      if (this.phase !== 'connected' && !this.closedExplicitly) {
        this.transitionToFailed('ws-error')
      }
    }

    ws.onclose = () => {
      if (
        this.phase !== 'connected' &&
        this.phase !== 'failed' &&
        !this.closedExplicitly
      ) {
        this.transitionToFailed('ws-closed-before-rtc')
      }
    }
  }

  private async handleSignalingFrame(rawText: string): Promise<void> {
    let msg: Record<string, unknown>
    try {
      msg = JSON.parse(rawText) as Record<string, unknown>
    } catch {
      return
    }

    const type = msg.type
    if (type === 'error') {
      this.transitionToFailed(String(msg.code ?? 'signal-error'))
      return
    }

    if (type === 'joined') {
      this.role = msg.role === 'guest' ? 'guest' : 'host'
      if (msg.peerConnected === true) {
        // Guest joined an existing Host: wait for Host's offer while starting timeout
        this.setPhase('connecting')
        this.armConnectTimeout()
        this.ensurePeerConnection()
      } else {
        this.setPhase('waiting-peer')
      }
      return
    }

    if (type === 'peer-joined') {
      if (this.role === 'host') {
        this.setPhase('connecting')
        this.armConnectTimeout()
        await this.initiateHostOffer()
      }
      return
    }

    if (type === 'peer-left') {
      if (this.phase !== 'connected' && !this.closedExplicitly) {
        this.transitionToFailed('peer-left-during-handshake')
      }
      return
    }

    if (type === 'offer' && typeof msg.sdp === 'string') {
      this.setPhase('connecting')
      this.armConnectTimeout()
      await this.handleRemoteOffer(msg.sdp)
      return
    }

    if (type === 'answer' && typeof msg.sdp === 'string') {
      await this.handleRemoteAnswer(msg.sdp)
      return
    }

    if (type === 'ice' && typeof msg.candidate === 'string') {
      const candidateInit: RTCIceCandidateInit = {
        candidate: msg.candidate,
        sdpMid: typeof msg.sdpMid === 'string' ? msg.sdpMid : null,
        sdpMLineIndex:
          typeof msg.sdpMLineIndex === 'number' ? msg.sdpMLineIndex : null,
        ...(typeof msg.usernameFragment === 'string'
          ? { usernameFragment: msg.usernameFragment }
          : {}),
      }
      await this.handleRemoteIce(candidateInit)
    }
  }

  private ensurePeerConnection(): RTCPeerConnection {
    if (this.pc) return this.pc

    const pc = new this.PC({
      iceServers: DEFAULT_ICE_SERVERS,
    })
    this.pc = pc

    pc.onicecandidate = (ev) => {
      if (!ev.candidate || !ev.candidate.candidate) return
      // Send ONLY pure ICE candidate fields to Durable Object
      this.sendSignal({
        type: 'ice',
        candidate: ev.candidate.candidate,
        sdpMid: ev.candidate.sdpMid ?? null,
        sdpMLineIndex: ev.candidate.sdpMLineIndex ?? null,
        ...(ev.candidate.usernameFragment
          ? { usernameFragment: ev.candidate.usernameFragment }
          : {}),
      })
    }

    pc.onconnectionstatechange = () => {
      const st = pc.connectionState
      if (st === 'failed') {
        this.transitionToFailed('rtc-connection-failed')
      } else if (
        st === 'disconnected' ||
        st === 'closed'
      ) {
        if (this.phase === 'connected' && !this.closedExplicitly) {
          this.setPhase('closed', 'peer-disconnected')
        } else if (this.phase === 'connecting' && !this.closedExplicitly) {
          this.transitionToFailed('rtc-disconnected')
        }
      }
    }

    pc.oniceconnectionstatechange = () => {
      const iceSt = pc.iceConnectionState
      if (iceSt === 'failed') {
        this.transitionToFailed('ice-failed')
      }
    }

    pc.ondatachannel = (ev) => {
      this.attachDataChannel(ev.channel)
    }

    return pc
  }

  private async initiateHostOffer(): Promise<void> {
    try {
      const pc = this.ensurePeerConnection()
      const dc = pc.createDataChannel('dotdot-artwork-p2p', {
        ordered: true,
      })
      this.attachDataChannel(dc)

      const offer = await pc.createOffer()
      await pc.setLocalDescription(offer)
      if (!offer.sdp) {
        this.transitionToFailed('empty-offer-sdp')
        return
      }
      this.sendSignal({
        type: 'offer',
        sdp: offer.sdp,
      })
    } catch {
      this.transitionToFailed('offer-failed')
    }
  }

  private async handleRemoteOffer(sdp: string): Promise<void> {
    try {
      const pc = this.ensurePeerConnection()
      await pc.setRemoteDescription({ type: 'offer', sdp })
      this.hasRemoteDescription = true
      await this.flushPendingIceCandidates()

      const answer = await pc.createAnswer()
      await pc.setLocalDescription(answer)
      if (!answer.sdp) {
        this.transitionToFailed('empty-answer-sdp')
        return
      }
      this.sendSignal({
        type: 'answer',
        sdp: answer.sdp,
      })
    } catch {
      this.transitionToFailed('answer-failed')
    }
  }

  private async handleRemoteAnswer(sdp: string): Promise<void> {
    try {
      const pc = this.ensurePeerConnection()
      await pc.setRemoteDescription({ type: 'answer', sdp })
      this.hasRemoteDescription = true
      await this.flushPendingIceCandidates()
    } catch {
      this.transitionToFailed('set-remote-answer-failed')
    }
  }

  private async handleRemoteIce(candidate: RTCIceCandidateInit): Promise<void> {
    const pc = this.ensurePeerConnection()
    if (!this.hasRemoteDescription) {
      this.pendingRemoteCandidates.push(candidate)
      return
    }
    try {
      await pc.addIceCandidate(candidate)
    } catch {
      // Non-fatal candidate race
    }
  }

  private async flushPendingIceCandidates(): Promise<void> {
    if (!this.pc || this.pendingRemoteCandidates.length === 0) return
    const queued = this.pendingRemoteCandidates.splice(0)
    for (const cand of queued) {
      try {
        await this.pc.addIceCandidate(cand)
      } catch {
        // ignore
      }
    }
  }

  private attachDataChannel(dc: RTCDataChannel): void {
    this.dc = dc
    dc.binaryType = 'arraybuffer'
    try {
      dc.bufferedAmountLowThreshold = BUFFERED_LOW_WATERMARK
    } catch {
      // Optional in mock environments
    }

    dc.onopen = () => {
      this.clearConnectTimeout()
      // CRITICAL PRIVACY & COST RULE:
      // Immediately disconnect the Durable Object WebSocket once P2P DataChannel is established!
      this.closeSignalingSocketOnly()
      this.setPhase('connected')
    }

    dc.onmessage = (ev) => {
      this.handleDataChannelMessage(ev.data)
    }

    dc.onerror = () => {
      if (this.phase === 'connecting') {
        this.transitionToFailed('datachannel-error')
      }
    }

    dc.onclose = () => {
      if (this.phase === 'connected' && !this.closedExplicitly) {
        this.setPhase('closed', 'datachannel-closed')
      } else if (this.phase === 'connecting' && !this.closedExplicitly) {
        this.transitionToFailed('datachannel-closed-early')
      }
    }

    if (dc.readyState === 'open') {
      this.clearConnectTimeout()
      this.closeSignalingSocketOnly()
      this.setPhase('connected')
    }
  }

  private handleDataChannelMessage(data: unknown): void {
    if (typeof data === 'string') {
      let msg: DataChannelControlMessage
      try {
        msg = JSON.parse(data) as DataChannelControlMessage
      } catch {
        return
      }

      if (msg.dcType === 'transfer-start') {
        this.incomingAssembly = {
          transferId: msg.transferId,
          projectName: msg.projectName,
          width: msg.width,
          height: msg.height,
          frameCount: msg.frameCount,
          totalBytes: msg.totalBytes,
          totalChunks: msg.totalChunks,
          receivedBytes: 0,
          chunks: new Array<Uint8Array>(msg.totalChunks),
        }
        this.callbacks.onTransferProgress?.({
          transferId: msg.transferId,
          direction: 'receive',
          projectName: msg.projectName,
          transferredBytes: 0,
          totalBytes: msg.totalBytes,
        })
        return
      }

      if (msg.dcType === 'transfer-end') {
        const asm = this.incomingAssembly
        if (!asm || asm.transferId !== msg.transferId) return
        this.incomingAssembly = null

        const merged = new Uint8Array(asm.totalBytes)
        let offset = 0
        for (let i = 0; i < asm.totalChunks; i++) {
          const part = asm.chunks[i]
          if (!part) return
          merged.set(part, offset)
          offset += part.byteLength
        }
        if (offset !== asm.totalBytes) return

        this.sendDataChannelControl({
          dcType: 'transfer-ack',
          transferId: asm.transferId,
        })

        this.callbacks.onArtworkReceived?.({
          transferId: asm.transferId,
          projectName: asm.projectName,
          width: asm.width,
          height: asm.height,
          frameCount: asm.frameCount,
          bundleBytes: merged,
        })
        return
      }

      if (msg.dcType === 'transfer-ack') {
        const resolve = this.pendingAckResolvers.get(msg.transferId)
        if (resolve) {
          this.pendingAckResolvers.delete(msg.transferId)
          resolve()
        }
        this.callbacks.onArtworkAck?.(msg.transferId)
        return
      }

      if (msg.dcType === 'session-bye') {
        this.close()
      }
      return
    }

    if (data instanceof ArrayBuffer) {
      const unpacked = unpackBinaryChunk(data)
      const asm = this.incomingAssembly
      if (!unpacked || !asm || unpacked.transferId !== asm.transferId) return
      if (unpacked.chunkIndex >= asm.totalChunks) return

      const copy = new Uint8Array(unpacked.slice)
      asm.chunks[unpacked.chunkIndex] = copy
      asm.receivedBytes += copy.byteLength

      this.callbacks.onTransferProgress?.({
        transferId: asm.transferId,
        direction: 'receive',
        projectName: asm.projectName,
        transferredBytes: Math.min(asm.receivedBytes, asm.totalBytes),
        totalBytes: asm.totalBytes,
      })
    }
  }

  /**
   * Streams a serialized single-artwork bundle over the established WebRTC `RTCDataChannel`
   * and resolves once the remote peer acknowledges receipt (`transfer-ack`).
   */
  async sendArtworkBundle(payload: {
    bundleBytes: Uint8Array
    projectName: string
    width: number
    height: number
    frameCount: number
  }): Promise<string> {
    if (!this.dc || this.dc.readyState !== 'open') {
      throw new Error('RTCDataChannel is not open')
    }

    const dc = this.dc
    const transferId = generateSecureRoomId(12)
    const totalBytes = payload.bundleBytes.byteLength
    const totalChunks = Math.max(1, Math.ceil(totalBytes / CHUNK_BYTE_SIZE))

    const ackPromise = new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pendingAckResolvers.delete(transferId)
        reject(new Error('Transfer acknowledgement timed out'))
      }, 30_000)
      this.pendingAckResolvers.set(transferId, () => {
        clearTimeout(timer)
        resolve()
      })
    })

    this.sendDataChannelControl({
      dcType: 'transfer-start',
      transferId,
      projectName: payload.projectName,
      width: payload.width,
      height: payload.height,
      frameCount: payload.frameCount,
      totalBytes,
      totalChunks,
    })

    let sentBytes = 0
    for (let idx = 0; idx < totalChunks; idx++) {
      const start = idx * CHUNK_BYTE_SIZE
      const end = Math.min(totalBytes, start + CHUNK_BYTE_SIZE)
      const slice = payload.bundleBytes.subarray(start, end)

      if (
        typeof dc.bufferedAmount === 'number' &&
        dc.bufferedAmount > BUFFERED_HIGH_WATERMARK
      ) {
        await new Promise<void>((resolve) => {
          const onLow = () => {
            dc.removeEventListener?.('bufferedamountlow', onLow)
            resolve()
          }
          if (typeof dc.addEventListener === 'function') {
            dc.addEventListener('bufferedamountlow', onLow)
            setTimeout(onLow, 50)
          } else {
            setTimeout(resolve, 15)
          }
        })
      }

      dc.send(packBinaryChunk(transferId, idx, slice))
      sentBytes += slice.byteLength

      this.callbacks.onTransferProgress?.({
        transferId,
        direction: 'send',
        projectName: payload.projectName,
        transferredBytes: sentBytes,
        totalBytes,
      })
    }

    this.sendDataChannelControl({
      dcType: 'transfer-end',
      transferId,
    })

    await ackPromise
    return transferId
  }

  private sendDataChannelControl(msg: DataChannelControlMessage): void {
    if (!this.dc || this.dc.readyState !== 'open') return
    try {
      this.dc.send(JSON.stringify(msg))
    } catch {
      // ignore
    }
  }

  private sendSignal(payload: Record<string, unknown>): void {
    if (!this.ws || this.ws.readyState !== this.WS.OPEN) return
    try {
      this.ws.send(JSON.stringify(payload))
    } catch {
      // ignore
    }
  }

  private closeSignalingSocketOnly(): void {
    if (!this.ws) return
    const socket = this.ws
    this.ws = null
    socket.onclose = null
    socket.onerror = null
    socket.onmessage = null
    try {
      if (
        socket.readyState === this.WS.OPEN ||
        socket.readyState === this.WS.CONNECTING
      ) {
        socket.close(1000, 'webrtc-datachannel-established')
      }
    } catch {
      // ignore
    }
    this.callbacks.onSignalingSocketClosed?.()
  }

  private armConnectTimeout(): void {
    this.clearConnectTimeout()
    this.connectTimer = setTimeout(() => {
      if (this.phase !== 'connected' && !this.closedExplicitly) {
        this.transitionToFailed('connect-timeout')
      }
    }, this.connectTimeoutMs)
  }

  private clearConnectTimeout(): void {
    if (this.connectTimer !== null) {
      clearTimeout(this.connectTimer)
      this.connectTimer = null
    }
  }

  private transitionToFailed(reason: string): void {
    if (this.phase === 'failed' || this.closedExplicitly) return
    this.clearConnectTimeout()
    this.cleanupTransports(false)
    this.setPhase('failed', reason)
  }

  private setPhase(next: RtcConnectionPhase, reason?: string): void {
    if (this.phase === next) return
    this.phase = next
    this.callbacks.onPhaseChange?.(next, reason)
  }

  private cleanupTransports(notifyBye: boolean): void {
    if (notifyBye && this.dc && this.dc.readyState === 'open') {
      this.sendDataChannelControl({ dcType: 'session-bye' })
    }
    this.closeSignalingSocketOnly()
    if (this.dc) {
      try {
        this.dc.onclose = null
        this.dc.onerror = null
        this.dc.onmessage = null
        this.dc.close()
      } catch {
        // ignore
      }
      this.dc = null
    }
    if (this.pc) {
      try {
        this.pc.onconnectionstatechange = null
        this.pc.oniceconnectionstatechange = null
        this.pc.onicecandidate = null
        this.pc.ondatachannel = null
        this.pc.close()
      } catch {
        // ignore
      }
      this.pc = null
    }
  }

  close(): void {
    if (this.closedExplicitly) return
    this.closedExplicitly = true
    this.clearConnectTimeout()
    this.cleanupTransports(true)
    for (const [, resolve] of this.pendingAckResolvers) {
      resolve()
    }
    this.pendingAckResolvers.clear()
    if (this.phase !== 'failed') {
      this.setPhase('closed', 'user-closed')
    }
  }
}
