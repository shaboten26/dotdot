import { isValidRoomId } from './signalingProtocol'
import { RtcSignalingRoom } from './signalingRoom'

export { RtcSignalingRoom }

export interface Env {
  ASSETS: {
    fetch(request: Request): Promise<Response>
  }
  RTC_SIGNALING?: DurableObjectNamespace<RtcSignalingRoom>
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url)

    if (url.pathname === '/api/health') {
      return Response.json({
        ok: true,
        runtime: 'cloudflare-workers',
        webrtcSignaling: Boolean(env.RTC_SIGNALING),
      })
    }

    // 1-to-1 WebRTC Signaling WebSocket endpoint backed by Hibernatable Durable Object
    // Path: `/api/rtc/room/:roomId`
    const roomMatch = /^\/api\/rtc\/room\/([^/]+)$/.exec(url.pathname)
    if (roomMatch) {
      if (!env.RTC_SIGNALING) {
        return Response.json(
          {
            error:
              'RTC_SIGNALING Durable Object binding is missing (check wrangler.jsonc durable_objects / previews.durable_objects)',
          },
          { status: 503 }
        )
      }
      const roomId = decodeURIComponent(roomMatch[1] ?? '')
      if (!isValidRoomId(roomId)) {
        return Response.json(
          { error: 'Invalid room ID' },
          { status: 400 }
        )
      }
      const id = env.RTC_SIGNALING.idFromName(roomId)
      const stub = env.RTC_SIGNALING.get(id)
      return stub.fetch(request)
    }

    if (url.pathname.startsWith('/api/')) {
      return Response.json({ error: 'Not found' }, { status: 404 })
    }

    if (url.pathname === '/about') {
      const redirectUrl = new URL(request.url)
      redirectUrl.pathname = '/about/'
      return Response.redirect(redirectUrl.toString(), 301)
    }

    return env.ASSETS.fetch(request)
  },
}
