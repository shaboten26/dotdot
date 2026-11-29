import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import {
  isValidRoomId,
  MAX_SIGNALING_PEERS,
  parseAndSanitizeSignalingMessage,
} from '../../worker/signalingProtocol'
import {
  buildRtcInviteUrl,
  generateSecureRoomId,
  parseRtcInviteInput,
  RtcPeerSession,
} from '../webrtc/peerSession'
import {
  exportSingleProjectBundleBytes,
  importSingleProjectBundleBytes,
} from '../webrtc/projectBundle'
import {
  createNewProject,
  db,
  DotDotDatabase,
  initializeDatabase,
  loadProjectFull,
  saveProjectFull,
} from '../db/database'
import { createPixelBuffer, getPixel, setPixel } from '../engine/pixelBuffer'
import { HistoryManager } from '../engine/history'
import { App } from '../App'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

/**
 * In-memory Hibernatable Durable Object & WebRTC DataChannel harness
 * mirroring Cloudflare's `RtcSignalingRoom` WebSocket Hibernation semantics:
 * - Max 2 peers (`MAX_SIGNALING_PEERS = 2`), 3rd peer rejected with `ROOM_FULL`
 * - Strict signaling-only whitelist (`parseAndSanitizeSignalingMessage`); zero storage
 * - Mock `RTCPeerConnection` + `RTCDataChannel` verifying WebSocket auto-closure on DataChannel open
 */
class MockHibernatableSignalingBus {
  readonly rooms = new Map<string, MockSignalingSocket[]>()
  readonly relayedPayloads: string[] = []
  storageReads = 0
  storageWrites = 0

  connect(roomId: string): MockSignalingSocket {
    const sock = new MockSignalingSocket(this, roomId)
    queueMicrotask(() => {
      const list = this.rooms.get(roomId) ?? []
      if (list.length >= MAX_SIGNALING_PEERS) {
        sock.readyState = MockSignalingSocket.OPEN
        sock.onmessage?.({
          data: JSON.stringify({ type: 'error', code: 'ROOM_FULL' }),
        } as MessageEvent)
        sock.readyState = MockSignalingSocket.CLOSED
        sock.onclose?.({ code: 4009, reason: 'Room full' } as CloseEvent)
        return
      }

      const role = list.some((s) => s.role === 'host') ? 'guest' : 'host'
      sock.role = role
      sock.readyState = MockSignalingSocket.OPEN
      const peerAlreadyConnected = list.length === 1
      list.push(sock)
      this.rooms.set(roomId, list)

      sock.onopen?.(new Event('open'))
      sock.onmessage?.({
        data: JSON.stringify({
          type: 'joined',
          role,
          peerConnected: peerAlreadyConnected,
        }),
      } as MessageEvent)

      if (peerAlreadyConnected) {
        for (const peer of list) {
          if (peer !== sock) {
            peer.onmessage?.({
              data: JSON.stringify({ type: 'peer-joined' }),
            } as MessageEvent)
          }
        }
      }
    })
    return sock
  }

  handleClientFrame(sender: MockSignalingSocket, raw: string | ArrayBuffer) {
    const sanitized = parseAndSanitizeSignalingMessage(raw)
    if (!sanitized) {
      sender.onmessage?.({
        data: JSON.stringify({ type: 'error', code: 'INVALID_SIGNAL' }),
      } as MessageEvent)
      this.disconnect(sender, 1008, 'Invalid signal')
      return
    }

    if (sanitized.type === 'leave') {
      this.disconnect(sender, 1000, 'leave')
      return
    }

    const encoded = JSON.stringify(sanitized)
    this.relayedPayloads.push(encoded)

    const list = this.rooms.get(sender.roomId) ?? []
    for (const peer of list) {
      if (peer !== sender && peer.readyState === MockSignalingSocket.OPEN) {
        queueMicrotask(() => {
          peer.onmessage?.({ data: encoded } as MessageEvent)
        })
      }
    }
  }

  disconnect(target: MockSignalingSocket, code = 1000, reason = 'closed') {
    const list = this.rooms.get(target.roomId)
    if (list) {
      const next = list.filter((s) => s !== target)
      if (next.length === 0) {
        this.rooms.delete(target.roomId)
      } else {
        this.rooms.set(target.roomId, next)
        for (const peer of next) {
          if (peer.readyState === MockSignalingSocket.OPEN) {
            queueMicrotask(() => {
              peer.onmessage?.({
                data: JSON.stringify({ type: 'peer-left' }),
              } as MessageEvent)
            })
          }
        }
      }
    }
    if (target.readyState !== MockSignalingSocket.CLOSED) {
      target.readyState = MockSignalingSocket.CLOSED
      target.onclose?.({ code, reason } as CloseEvent)
    }
  }
}

class MockSignalingSocket {
  static readonly CONNECTING = 0
  static readonly OPEN = 1
  static readonly CLOSING = 2
  static readonly CLOSED = 3

  readonly CONNECTING = 0
  readonly OPEN = 1
  readonly CLOSING = 2
  readonly CLOSED = 3

  readyState = MockSignalingSocket.CONNECTING
  role: 'host' | 'guest' = 'host'
  onopen: ((ev: Event) => void) | null = null
  onmessage: ((ev: MessageEvent) => void) | null = null
  onerror: ((ev: Event) => void) | null = null
  onclose: ((ev: CloseEvent) => void) | null = null

  constructor(
    private readonly bus: MockHibernatableSignalingBus,
    readonly roomId: string
  ) {}

  send(data: string | ArrayBuffer) {
    this.bus.handleClientFrame(this, data)
  }

  close(code?: number, reason?: string) {
    this.bus.disconnect(this, code ?? 1000, reason ?? '')
  }
}

class MockDataChannel {
  binaryType: BinaryType = 'arraybuffer'
  readyState: RTCDataChannelState = 'connecting'
  bufferedAmount = 0
  bufferedAmountLowThreshold = 0
  peerChannel: MockDataChannel | null = null

  onopen: ((ev: Event) => void) | null = null
  onmessage: ((ev: MessageEvent) => void) | null = null
  onerror: ((ev: Event) => void) | null = null
  onclose: ((ev: Event) => void) | null = null

  send(data: string | ArrayBuffer) {
    const remote = this.peerChannel
    if (!remote || remote.readyState !== 'open') return
    const cloned =
      typeof data === 'string' ? data : data.slice(0)
    queueMicrotask(() => {
      remote.onmessage?.({ data: cloned } as MessageEvent)
    })
  }

  close() {
    if (this.readyState === 'closed') return
    this.readyState = 'closed'
    this.onclose?.(new Event('close'))
    if (this.peerChannel && this.peerChannel.readyState !== 'closed') {
      this.peerChannel.readyState = 'closed'
      this.peerChannel.onclose?.(new Event('close'))
    }
  }
}

function createMockRtcPeerConnectionPair(opts?: { shouldFailIce?: boolean }) {
  const pendingOffers = new Map<string, MockRtcPeerConnection>()
  let offerSeq = 1

  class MockRtcPeerConnection {
    connectionState: RTCPeerConnectionState = 'new'
    iceConnectionState: RTCIceConnectionState = 'new'
    localDescription: RTCSessionDescriptionInit | null = null
    remoteDescription: RTCSessionDescriptionInit | null = null
    localChannel: MockDataChannel | null = null
    remotePeer: MockRtcPeerConnection | null = null

    onicecandidate: ((ev: RTCPeerConnectionIceEvent) => void) | null = null
    onconnectionstatechange: (() => void) | null = null
    oniceconnectionstatechange: (() => void) | null = null
    ondatachannel: ((ev: RTCDataChannelEvent) => void) | null = null

    createDataChannel(_label: string): RTCDataChannel {
      const dc = new MockDataChannel()
      this.localChannel = dc
      return dc as unknown as RTCDataChannel
    }

    async createOffer(): Promise<RTCSessionDescriptionInit> {
      const token = `offer-${offerSeq++}`
      pendingOffers.set(token, this)
      return { type: 'offer', sdp: `v=0\r\no=- ${token} 2 IN IP4 127.0.0.1\r\n` }
    }

    async createAnswer(): Promise<RTCSessionDescriptionInit> {
      return { type: 'answer', sdp: 'v=0\r\no=- answer 2 IN IP4 127.0.0.1\r\n' }
    }

    async setLocalDescription(desc: RTCSessionDescriptionInit): Promise<void> {
      this.localDescription = desc
      queueMicrotask(() => {
        this.onicecandidate?.({
          candidate: {
            candidate: 'candidate:1 1 udp 2122260223 192.168.1.10 54321 typ host',
            sdpMid: '0',
            sdpMLineIndex: 0,
          },
        } as unknown as RTCPeerConnectionIceEvent)
      })
    }

    async setRemoteDescription(desc: RTCSessionDescriptionInit): Promise<void> {
      this.remoteDescription = desc
      if (desc.type === 'offer' && desc.sdp) {
        const match = /offer-\d+/.exec(desc.sdp)
        if (match) {
          const hostPc = pendingOffers.get(match[0])
          if (hostPc) {
            this.remotePeer = hostPc
            hostPc.remotePeer = this
          }
        }
      }

      if (desc.type === 'answer') {
        if (opts?.shouldFailIce) {
          queueMicrotask(() => {
            this.iceConnectionState = 'failed'
            this.connectionState = 'failed'
            this.oniceconnectionstatechange?.()
            this.onconnectionstatechange?.()
            if (this.remotePeer) {
              this.remotePeer.iceConnectionState = 'failed'
              this.remotePeer.connectionState = 'failed'
              this.remotePeer.oniceconnectionstatechange?.()
              this.remotePeer.onconnectionstatechange?.()
            }
          })
          return
        }

        const hostPc = this
        const guestPc = this.remotePeer
        if (hostPc.localChannel && guestPc) {
          const guestDc = new MockDataChannel()
          hostPc.localChannel.peerChannel = guestDc
          guestDc.peerChannel = hostPc.localChannel

          queueMicrotask(() => {
            hostPc.connectionState = 'connected'
            guestPc.connectionState = 'connected'
            guestPc.ondatachannel?.({
              channel: guestDc as unknown as RTCDataChannel,
            } as RTCDataChannelEvent)

            hostPc.localChannel!.readyState = 'open'
            guestDc.readyState = 'open'
            hostPc.localChannel!.onopen?.(new Event('open'))
            guestDc.onopen?.(new Event('open'))
          })
        }
      }
    }

    async addIceCandidate(_cand: RTCIceCandidateInit): Promise<void> {}

    close(): void {
      this.connectionState = 'closed'
      this.localChannel?.close()
    }
  }

  return MockRtcPeerConnection as unknown as typeof RTCPeerConnection
}

describe('feature/webrtc: Hibernatable 1-to-1 Signaling, Strict Zero-Data Privacy & DataChannel Artwork Transfer', () => {
  it('1. Signaling Protocol Whitelist: strictly rejects any personal data, project names, palettes, pixels, or binary frames', () => {
    expect(isValidRoomId(generateSecureRoomId(20))).toBe(true)
    expect(isValidRoomId('short')).toBe(false)
    expect(isValidRoomId('bad/room?id')).toBe(false)

    // Valid pure SDP offer & ICE candidate pass cleanly
    expect(
      parseAndSanitizeSignalingMessage(
        JSON.stringify({
          type: 'offer',
          sdp: 'v=0\r\no=- 12345 2 IN IP4 127.0.0.1\r\n',
        })
      )
    ).toEqual({
      type: 'offer',
      sdp: 'v=0\r\no=- 12345 2 IN IP4 127.0.0.1\r\n',
    })

    expect(
      parseAndSanitizeSignalingMessage(
        JSON.stringify({
          type: 'ice',
          candidate: 'candidate:1 1 udp 2122260223 192.168.1.2 50000 typ host',
          sdpMid: '0',
          sdpMLineIndex: 0,
        })
      )
    ).toEqual({
      type: 'ice',
      candidate: 'candidate:1 1 udp 2122260223 192.168.1.2 50000 typ host',
      sdpMid: '0',
      sdpMLineIndex: 0,
    })

    // ANY attempt to sneak artwork data, projectName, palette, or user info into signaling MUST be rejected (`null`)!
    expect(
      parseAndSanitizeSignalingMessage(
        JSON.stringify({
          type: 'offer',
          sdp: 'v=0\r\no=- 12345 2 IN IP4 127.0.0.1\r\n',
          projectName: 'Secret Cat',
        })
      )
    ).toBeNull()

    expect(
      parseAndSanitizeSignalingMessage(
        JSON.stringify({
          type: 'offer',
          sdp: 'v=0\r\no=- 12345 2 IN IP4 127.0.0.1\r\n',
          userId: 'user@example.com',
        })
      )
    ).toBeNull()

    expect(
      parseAndSanitizeSignalingMessage(new Uint8Array([1, 2, 3, 4]).buffer)
    ).toBeNull()
  })

  it('2. Preserves Layers, Linked Animation Cels, Palette (colorTable/displayOrder), AND Undo/Redo History over 1-to-1 WebRTC DataChannel, immediately closing Signaling WebSocket once connected', async () => {
    const senderDb = new DotDotDatabase(`rtc-sender-${Date.now()}`)
    const receiverDb = new DotDotDatabase(`rtc-receiver-${Date.now()}`)

    try {
      await initializeDatabase(senderDb)
      await initializeDatabase(receiverDb)

      // Create an artwork on Sender with custom palette, drawn pixels, 2 frames, AND an Undo history entry!
      const created = await createNewProject(
        {
          name: 'Moonlit Cat P2P',
          width: 12,
          height: 12,
          palette: {
            name: 'MoonPal',
            colors: ['#1A1528', '#F6C177', '#EB6F92'],
          },
        },
        senderDb
      )

      const loadedSender = (await loadProjectFull(created.project.id, senderDb))!
      const layer0 = loadedSender.layers[0]!
      const beforeBuf = new Uint8Array(layer0.data)
      const afterBuf = createPixelBuffer(12, 12)
      // Paint palette index 1 (`#F6C177`) at `(3, 4)` and palette index 2 (`#EB6F92`) at `(7, 8)`
      setPixel(afterBuf, 12, 12, 3, 4, 1)
      setPixel(afterBuf, 12, 12, 7, 8, 2)

      const histMgr = new HistoryManager(100)
      const firstCelId = Object.keys(loadedSender.timeline.celBuffers)[0]!
      histMgr.push({
        id: 'hist-stroke-1',
        label: 'Pen Stroke',
        timestamp: Date.now(),
        kind: 'pixel-diff',
        frameId: loadedSender.timeline.activeFrameId,
        pixelPatches: [
          {
            layerId: layer0.id,
            celId: firstCelId,
            indices: new Uint32Array([4 * 12 + 3, 8 * 12 + 7]),
            before: new Uint8Array([beforeBuf[4 * 12 + 3]!, beforeBuf[8 * 12 + 7]!]),
            after: new Uint8Array([1, 2]),
          },
        ],
      })

      const updatedLayers = [{ ...layer0, data: afterBuf }]
      const updatedTl = {
        ...loadedSender.timeline,
        celBuffers: {
          ...loadedSender.timeline.celBuffers,
          [firstCelId]: {
            ...loadedSender.timeline.celBuffers[firstCelId]!,
            data: new Uint8Array(afterBuf),
          },
        },
      }
      await saveProjectFull(
        {
          project: loadedSender.project,
          layers: updatedLayers,
          timeline: updatedTl,
          history: histMgr.serialize(),
        },
        senderDb
      )

      // Spin up in-memory Hibernatable Signaling Bus + Mock WebRTC PeerConnections
      const bus = new MockHibernatableSignalingBus()
      const MockPC = createMockRtcPeerConnectionPair()
      const roomId = generateSecureRoomId(20)

      const FakeWS = function (this: unknown, url: string) {
        const rid = decodeURIComponent(url.split('/').pop() ?? '')
        return bus.connect(rid)
      } as unknown as typeof WebSocket
      Object.assign(FakeWS, {
        CONNECTING: 0,
        OPEN: 1,
        CLOSING: 2,
        CLOSED: 3,
      })

      let hostWsClosed = false
      let guestWsClosed = false
      let receivedImportedId: string | null = null

      const hostSession = new RtcPeerSession({
        roomId,
        WebSocketImpl: FakeWS,
        RTCPeerConnectionImpl: MockPC,
        onSignalingSocketClosed: () => {
          hostWsClosed = true
        },
      })

      const guestSession = new RtcPeerSession({
        roomId,
        WebSocketImpl: FakeWS,
        RTCPeerConnectionImpl: MockPC,
        onSignalingSocketClosed: () => {
          guestWsClosed = true
        },
        onArtworkReceived: (payload) => {
          void (async () => {
            const imported = await importSingleProjectBundleBytes(
              payload.bundleBytes,
              receiverDb
            )
            receivedImportedId = imported.id
          })()
        },
      })

      hostSession.start()
      await waitFor(() => {
        expect(hostSession.getPhase()).toBe('waiting-peer')
      })

      guestSession.start()
      await waitFor(() => {
        expect(hostSession.getPhase()).toBe('connected')
        expect(guestSession.getPhase()).toBe('connected')
      })

      // CRITICAL CHECK 1: Once DataChannel opens, BOTH signaling WebSockets to Durable Object MUST be closed immediately!
      expect(hostWsClosed).toBe(true)
      expect(guestWsClosed).toBe(true)
      expect(hostSession.isSignalingSocketOpen()).toBe(false)
      expect(guestSession.isSignalingSocketOpen()).toBe(false)
      expect(bus.rooms.size).toBe(0)
      expect(bus.storageReads).toBe(0)
      expect(bus.storageWrites).toBe(0)

      // CRITICAL CHECK 2: Verify ZERO artwork names, colors, or pixels ever traversed the signaling WebSocket!
      for (const frame of bus.relayedPayloads) {
        expect(frame).not.toContain('Moonlit Cat P2P')
        expect(frame).not.toContain('MoonPal')
        expect(frame).not.toContain('#F6C177')
      }

      // Stream the artwork over P2P RTCDataChannel from Host -> Guest!
      const exported = await exportSingleProjectBundleBytes(
        created.project.id,
        senderDb
      )
      await hostSession.sendArtworkBundle(exported)

      await waitFor(() => {
        expect(receivedImportedId).not.toBeNull()
      })

      // Verify Receiver DB has the imported artwork as a NEW ID with exact pixels, palette, AND Undo history!
      expect(receivedImportedId).not.toBe(created.project.id)
      const loadedRecv = (await loadProjectFull(receivedImportedId!, receiverDb))!
      expect(loadedRecv.project.name).toBe('Moonlit Cat P2P')
      expect(loadedRecv.project.palette.colors).toEqual([
        '#1A1528',
        '#F6C177',
        '#EB6F92',
      ])
      expect(
        getPixel(loadedRecv.layers[0]!.data, 12, 12, 3, 4, loadedRecv.project.palette)
      ).toEqual({ r: 0xf6, g: 0xc1, b: 0x77, a: 255 })
      expect(
        getPixel(loadedRecv.layers[0]!.data, 12, 12, 7, 8, loadedRecv.project.palette)
      ).toEqual({ r: 0xeb, g: 0x6f, b: 0x92, a: 255 })
      expect(loadedRecv.history.undoStack).toHaveLength(1)
      expect(loadedRecv.history.undoStack[0]!.label).toBe('Pen Stroke')

      hostSession.close()
      guestSession.close()
    } finally {
      await senderDb.delete()
      await receiverDb.delete()
    }
  })

  it('3. Rejects 3rd connection (`1-to-1 only`) and transitions cleanly to `failed` when P2P / ICE fails (no TURN fallback)', async () => {
    const bus = new MockHibernatableSignalingBus()
    const FailingPC = createMockRtcPeerConnectionPair({ shouldFailIce: true })
    const roomId = generateSecureRoomId(20)

    const FakeWS = function (this: unknown, url: string) {
      const rid = decodeURIComponent(url.split('/').pop() ?? '')
      return bus.connect(rid)
    } as unknown as typeof WebSocket
    Object.assign(FakeWS, { CONNECTING: 0, OPEN: 1, CLOSING: 2, CLOSED: 3 })

    // Test 3rd peer rejection while 2 peers are in signaling handshake
    const HangingPC = class {
      createDataChannel() {
        return new MockDataChannel()
      }
      async createOffer() {
        return { type: 'offer', sdp: 'v=0\r\no=- hang 2 IN IP4 127.0.0.1\r\n' }
      }
      async createAnswer() {
        return { type: 'answer', sdp: 'v=0\r\no=- hang 2 IN IP4 127.0.0.1\r\n' }
      }
      async setLocalDescription() {}
      async setRemoteDescription() {}
      async addIceCandidate() {}
      close() {}
    } as unknown as typeof RTCPeerConnection

    const peer1 = new RtcPeerSession({
      roomId,
      WebSocketImpl: FakeWS,
      RTCPeerConnectionImpl: HangingPC,
    })
    const peer2 = new RtcPeerSession({
      roomId,
      WebSocketImpl: FakeWS,
      RTCPeerConnectionImpl: HangingPC,
    })
    const peer3 = new RtcPeerSession({
      roomId,
      WebSocketImpl: FakeWS,
      RTCPeerConnectionImpl: HangingPC,
    })

    peer1.start()
    peer2.start()
    await waitFor(() => {
      expect(peer2.getPhase()).toBe('connecting')
    })

    // 3rd peer must be rejected immediately (`failed`)
    peer3.start()
    await waitFor(() => {
      expect(peer3.getPhase()).toBe('failed')
    })
    peer1.close()
    peer2.close()

    // Test ICE failure without TURN -> cleanly transitions to `failed`
    const roomFail = generateSecureRoomId(20)
    const icePeerA = new RtcPeerSession({
      roomId: roomFail,
      WebSocketImpl: FakeWS,
      RTCPeerConnectionImpl: FailingPC,
    })
    const icePeerB = new RtcPeerSession({
      roomId: roomFail,
      WebSocketImpl: FakeWS,
      RTCPeerConnectionImpl: FailingPC,
    })
    icePeerA.start()
    icePeerB.start()
    await waitFor(() => {
      expect(icePeerA.getPhase()).toBe('failed')
      expect(icePeerB.getPhase()).toBe('failed')
    })
  })

  it('4. UI Flows: Gallery `他のデバイスと通信`, Detail & Editor `他のデバイスに共有` QR modals, and `接続に失敗しました` error display', async () => {
    await db.projects.clear()
    await db.layerPixels.clear()
    await db.celBuffers.clear()
    await db.histories.clear()
    await db.settings.clear()

    // Parse invite URLs & plain room codes accurately
    const sampleUrl = buildRtcInviteUrl('AbCdEfGh1234567890', 'share', 'https://dotdot.example')
    expect(parseRtcInviteInput(sampleUrl)).toEqual({
      roomId: 'AbCdEfGh1234567890',
      mode: 'share',
    })
    expect(parseRtcInviteInput('RoomCode9876543210')).toEqual({
      roomId: 'RoomCode9876543210',
      mode: 'sync',
    })

    // Mock WebSocket to simulate immediate failure when connecting to an unreachable room so we can verify `"接続に失敗しました"` in UI!
    const origWS = globalThis.WebSocket
    class MockUiWebSocket {
      static readonly CONNECTING = 0
      static readonly OPEN = 1
      static readonly CLOSING = 2
      static readonly CLOSED = 3
      readonly CONNECTING = 0
      readonly OPEN = 1
      readonly CLOSING = 2
      readonly CLOSED = 3
      readyState = 1
      onopen: (() => void) | null = null
      onmessage: ((ev: MessageEvent) => void) | null = null
      onerror: (() => void) | null = null
      onclose: (() => void) | null = null

      constructor(public url: string) {
        setTimeout(() => {
          if (this.url.includes('FAILROOM1234')) {
            this.onerror?.()
          } else {
            this.onmessage?.({
              data: JSON.stringify({
                type: 'joined',
                role: 'host',
                peerConnected: false,
              }),
            } as MessageEvent)
          }
        }, 5)
      }
      send() {}
      close() {
        this.readyState = 3
      }
    }
    globalThis.WebSocket = MockUiWebSocket as unknown as typeof WebSocket
    if (!globalThis.RTCPeerConnection) {
      globalThis.RTCPeerConnection = createMockRtcPeerConnectionPair()
    }

    try {
      const proj = await createNewProject({
        name: 'QR Test Sprite',
        width: 16,
        height: 16,
        palette: {
          name: 'TestPal',
          colors: ['#181422', '#FFE8F2'],
        },
      })

      window.history.pushState({}, '', '/')
      render(<App />)

      // A. Gallery header exposes `他のデバイスと通信` (`gallery-webrtc-sync-btn`)
      const syncBtn = await screen.findByTestId('gallery-webrtc-sync-btn')
      fireEvent.click(syncBtn)

      expect(await screen.findByTestId('webrtc-sync-modal')).toBeTruthy()
      expect(await screen.findByTestId('webrtc-sync-qr')).toBeTruthy()

      // Switch to Join tab and connect to `FAILROOM1234` -> displays exact message `"接続に失敗しました"`!
      fireEvent.click(screen.getByTestId('webrtc-sync-tab-join'))
      fireEvent.change(screen.getByTestId('webrtc-sync-room-input'), {
        target: { value: 'FAILROOM1234' },
      })
      fireEvent.click(screen.getByTestId('webrtc-sync-connect-btn'))
      await waitFor(() => {
        expect(screen.getByTestId('webrtc-sync-status-text').textContent).toBe(
          '接続に失敗しました'
        )
      })
      fireEvent.click(screen.getByTestId('webrtc-sync-close-btn'))

      // B. Navigate to Viewing Screen (`/project/:id`) -> `他のデバイスに共有` (`detail-webrtc-share-btn`) opens QR Share Modal!
      fireEvent.click(await screen.findByTestId(`gallery-tile-${proj.project.id}`))
      const detailShareBtn = await screen.findByTestId('detail-webrtc-share-btn')
      expect(detailShareBtn.textContent).toContain('他のデバイスに共有')
      fireEvent.click(detailShareBtn)

      expect(await screen.findByTestId('webrtc-share-modal')).toBeTruthy()
      const qrEl = await screen.findByTestId('webrtc-share-qr')
      expect(qrEl.getAttribute('data-qr-value')).toContain('mode=share')
      fireEvent.click(screen.getByTestId('webrtc-share-close-btn'))

      // C. Open Editor -> `≡` menu exposes `他のデバイスに共有` (`editor-webrtc-share-btn`)!
      fireEvent.click(screen.getByTestId('detail-open-editor-btn'))
      fireEvent.click(await screen.findByTestId('editor-menu-btn'))
      const editorShareBtn = await screen.findByTestId('editor-webrtc-share-btn')
      expect(editorShareBtn.textContent).toContain('他のデバイスに共有')
      fireEvent.click(editorShareBtn)
      expect(await screen.findByTestId('webrtc-share-modal')).toBeTruthy()
    } finally {
      globalThis.WebSocket = origWS
    }
  }, 15000)
})
