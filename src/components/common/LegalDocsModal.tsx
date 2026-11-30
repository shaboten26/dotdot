import { useState } from 'react'
import { APP_VERSION } from '../../db/database'
import { Modal } from './Modal'
import { DotDotAppIcon, DotDotWordmark } from './DotDotBrand'
import { useI18n } from '../../i18n/I18nContext'

export type LegalDocTab = 'terms' | 'privacy' | 'license'

interface LegalDocsModalProps {
  open: boolean
  initialTab?: LegalDocTab
  onClose: () => void
}

const OSS_PACKAGES = [
  {
    name: 'React & React DOM',
    license: 'MIT License',
    copyright: 'Copyright (c) Meta Platforms, Inc. and affiliates.',
  },
  {
    name: 'React Router',
    license: 'MIT License',
    copyright: 'Copyright (c) Remix Software Inc.',
  },
  {
    name: 'Dexie.js',
    license: 'Apache License 2.0',
    copyright: 'Copyright (c) David Fahlander',
  },
  {
    name: 'fflate',
    license: 'MIT License',
    copyright: 'Copyright (c) Arjun Barrett',
  },
  {
    name: 'qrcode',
    license: 'MIT License',
    copyright: 'Copyright (c) Ryan Day',
  },
  {
    name: 'jsQR',
    license: 'Apache License 2.0',
    copyright: 'Copyright (c) Cosmo Wolfe',
  },
  {
    name: 'Motion',
    license: 'MIT License',
    copyright: 'Copyright (c) Motion Division',
  },
  {
    name: 'Tailwind CSS',
    license: 'MIT License',
    copyright: 'Copyright (c) Tailwind Labs, Inc.',
  },
  {
    name: 'Silkscreen (@fontsource/silkscreen)',
    license: 'SIL Open Font License 1.1 (OFL-1.1)',
    copyright: 'Copyright (c) Jason Kottke',
  },
  {
    name: 'DotGothic16 (@fontsource/dotgothic16)',
    license: 'SIL Open Font License 1.1 (OFL-1.1)',
    copyright: 'Copyright (c) Fontworks Inc.',
  },
] as const

export function LegalDocsModal({
  open,
  initialTab = 'terms',
  onClose,
}: LegalDocsModalProps) {
  const { t, language } = useI18n()
  const [tab, setTab] = useState<LegalDocTab>(initialTab)

  return (
    <Modal
      open={open}
      title={t('sectionLegal')}
      onClose={onClose}
      maxWidthClass="max-w-lg"
    >
      <div className="space-y-3" data-testid="legal-docs-modal">
        <div className="flex items-center gap-2.5 p-2.5 bg-[var(--bg-elevated)] border-2 border-[var(--border-pixel)] min-w-0">
          <DotDotAppIcon
            size={28}
            className="border-2 border-[var(--border-pixel)] shrink-0"
          />
          <DotDotWordmark height={13} color="var(--accent-rose)" />
          <span className="ml-auto text-[11px] font-bold text-[var(--text-secondary)] truncate">
            Pixel Art Studio v{APP_VERSION}
          </span>
        </div>

        <div className="grid grid-cols-3 gap-1.5">
          <button
            type="button"
            onClick={() => setTab('terms')}
            title={t('termsTitle')}
            className={`min-h-[38px] min-w-0 px-2 text-xs font-bold overflow-hidden ${
              tab === 'terms' ? 'pixel-btn pixel-btn-active' : 'pixel-btn'
            }`}
            data-testid="legal-tab-terms"
          >
            <span className="block truncate">{t('termsTitle')}</span>
          </button>
          <button
            type="button"
            onClick={() => setTab('privacy')}
            title={t('privacyTitle')}
            className={`min-h-[38px] min-w-0 px-2 text-xs font-bold overflow-hidden ${
              tab === 'privacy' ? 'pixel-btn pixel-btn-active' : 'pixel-btn'
            }`}
            data-testid="legal-tab-privacy"
          >
            <span className="block truncate">{t('privacyTitle')}</span>
          </button>
          <button
            type="button"
            onClick={() => setTab('license')}
            title={t('licenseTitle')}
            className={`min-h-[38px] min-w-0 px-2 text-xs font-bold overflow-hidden ${
              tab === 'license' ? 'pixel-btn pixel-btn-active' : 'pixel-btn'
            }`}
            data-testid="legal-tab-license"
          >
            <span className="block truncate">{t('licenseTitle')}</span>
          </button>
        </div>

        <div className="p-3.5 bg-[var(--bg-elevated)] border-2 border-[var(--border-pixel)] max-h-[60dvh] overflow-y-auto text-xs leading-relaxed space-y-3">
          {tab === 'terms' && (
            <div className="space-y-2.5" data-testid="legal-content-terms">
              {language === 'ja' ? (
                <>
                  <h3 className="font-bold text-sm text-[var(--text-primary)]">
                    dotdot 利用規約（v{APP_VERSION}）
                  </h3>
                  <p className="text-[var(--text-secondary)]">
                    1. <strong>作品の権利帰属</strong>：本アプリ「dotdot」を用いて制作されたドット絵・アニメーション作品、ならびに書き出された各種ファイル（<code>.dotdot</code> 独自プロジェクト形式・PSD・PNG・APNG・GIF・WebM・MP4・SVG・WebP・BMP・JPEG・ICO・スプライトシート・Aseprite <code>.aseprite</code>・環境パック <code>.zip</code> 等）の著作権および商用・非商用利用権は、すべて制作者ご本人に帰属します。
                  </p>
                  <p className="text-[var(--text-secondary)]">
                    2. <strong>ローカル保存とバックアップの推奨</strong>：本アプリはアカウント登録不要のオフライン対応Webアプリ（PWA）であり、作品データ・パレット・履歴・ショートカット等の各種設定はご利用端末のブラウザ保存領域（IndexedDB）に保存されます。ブラウザのデータ消去・容量逼迫・端末故障等による消失を防ぐため、設定画面の「環境パック (.zip)」やデバイス間共有による定期的なバックアップを推奨します。
                  </p>
                  <p className="text-[var(--text-secondary)]">
                    3. <strong>デバイス間直接共有（WebRTC P2P通信）の利用</strong>：「他のデバイスと通信」「他のデバイスに共有」機能では、QRコードまたはルームコードを用いて1対1のP2P直接接続（WebRTC DataChannel）を確立し、作品データ（レイヤー・セル・パレット・Undo/Redo履歴を含む）を送受信します。招待リンクやQRコードは信頼できるご自身の端末・相手とのみ共有してください。ネットワーク環境（厳格なNAT・ファイアウォール等）によりSTUNのみでP2P接続できない場合は接続できないことがあります。
                  </p>
                  <p className="text-[var(--text-secondary)]">
                    4. <strong>カメラ取り込み・外部パレット（Lospec）の利用</strong>：カメラ取り込み機能で撮影する被写体の権利・肖像権、および Lospec 公式APIから読み込んだパレットの制作者表記・出典元を尊重してご利用ください。
                  </p>
                  <p className="text-[var(--text-secondary)]">
                    5. <strong>禁止事項・免責事項</strong>：シグナリングAPIへの不正アクセスや過剰な連続接続等の迷惑行為を禁止します。本アプリは現状有姿（AS-IS）で提供され、ブラウザ仕様変更・通信環境・ストレージ上限等に起因するデータ消失や損害について、開発者は法令上許容される範囲で責任を負いません。
                  </p>
                </>
              ) : language === 'ko' ? (
                <>
                  <h3 className="font-bold text-sm text-[var(--text-primary)]">
                    dotdot 이용약관 (v{APP_VERSION})
                  </h3>
                  <p className="text-[var(--text-secondary)]">
                    1. <strong>작품 권리 귀속</strong>: dotdot에서 제작한 모든 도트 그림·애니메이션 및 출력된 파일(.dotdot·PSD·PNG·APNG·GIF·WebM·MP4·SVG·WebP·Aseprite·환경 팩 ZIP 등)의 저작권과 상업적/비상업적 이용 권한은 전적으로 제작자 본인에게 귀속됩니다.
                  </p>
                  <p className="text-[var(--text-secondary)]">
                    2. <strong>로컬 저장 및 백업</strong>: 모든 데이터는 기기 내 브라우저 IndexedDB에 저장됩니다. 데이터 유실 방지를 위해 환경 팩(.zip) 정기 백업을 권장합니다.
                  </p>
                  <p className="text-[var(--text-secondary)]">
                    3. <strong>기기 간 P2P 공유(WebRTC)</strong>: QR 코드 및 룸 코드를 통한 1:1 WebRTC DataChannel 직접 전송 시 신뢰할 수 있는 기기/상대와만 코드를 공유해 주세요. 네트워크 환경에 따라 연결이 제한될 수 있습니다.
                  </p>
                  <p className="text-[var(--text-secondary)]">
                    4. <strong>카메라 및 외부 팔레트(Lospec)</strong>: 카메라 캡처 피사체의 권리 및 Lospec 팔레트 원작자·출처 표기를 존중하여 사용해 주세요.
                  </p>
                  <p className="text-[var(--text-secondary)]">
                    5. <strong>면책 조항</strong>: 본 앱은 현상 그대로(AS-IS) 제공되며 브라우저 저장소 초기화·네트워크 환경 등으로 인한 손실에 대해 책임을 지지 않습니다.
                  </p>
                </>
              ) : (
                <>
                  <h3 className="font-bold text-sm text-[var(--text-primary)]">
                    dotdot Terms of Service (v{APP_VERSION})
                  </h3>
                  <p className="text-[var(--text-secondary)]">
                    1. <strong>Ownership of Artworks</strong>: You retain 100% ownership and commercial/non-commercial rights to all pixel art, animations, and exported files (native <code>.dotdot</code>, PSD, PNG, APNG, GIF, WebM, MP4, SVG, WebP, BMP, JPEG, ICO, Sprite Sheets, Aseprite <code>.aseprite</code>, and Environment Pack <code>.zip</code>) created with dotdot.
                  </p>
                  <p className="text-[var(--text-secondary)]">
                    2. <strong>Local Storage &amp; Backups</strong>: dotdot is an account-free offline-capable PWA storing projects, palettes, histories, and workspace/shortcut preferences locally inside your browser&apos;s IndexedDB. Please export Environment Pack (.zip) backups regularly to guard against browser data clearing or device loss.
                  </p>
                  <p className="text-[var(--text-secondary)]">
                    3. <strong>1-to-1 WebRTC Device Sync &amp; Sharing</strong>: When using QR/room-code device sharing, artwork bundles (including layers, cels, palettes, and Undo/Redo history) transfer directly peer-to-peer via WebRTC DataChannel. Only share room codes/QR links with your own devices or trusted recipients. Strict NAT/firewall networks may prevent STUN-only P2P connections.
                  </p>
                  <p className="text-[var(--text-secondary)]">
                    4. <strong>Camera &amp; Lospec Palettes</strong>: Respect third-party rights when capturing camera images, and honor creator attributions on palettes imported via the official Lospec API.
                  </p>
                  <p className="text-[var(--text-secondary)]">
                    5. <strong>Acceptable Use &amp; Disclaimer</strong>: Automated abuse of the signaling endpoint is prohibited. This software is provided &quot;AS IS&quot; without warranties of any kind.
                  </p>
                </>
              )}
            </div>
          )}

          {tab === 'privacy' && (
            <div className="space-y-2.5" data-testid="legal-content-privacy">
              {language === 'ja' ? (
                <>
                  <h3 className="font-bold text-sm text-[var(--text-primary)]">
                    プライバシーポリシー（v{APP_VERSION}）
                  </h3>
                  <p className="text-[var(--text-secondary)]">
                    1. <strong>作品データのサーバー収集・保存ゼロ</strong>：dotdot はローカルファースト設計です。制作中のキャンバス画素、レイヤー、タイムライン、パレット、Undo/Redo履歴、UI・ショートカット設定、ならびにカメラ取り込み映像・QRスキャン映像はすべてお使いの端末内でのみ処理・保存（IndexedDB）され、開発者のサーバーへ送信・保存されることはありません。
                  </p>
                  <p className="text-[var(--text-secondary)]">
                    2. <strong>1対1 WebRTC 共有におけるゼロデータ・シグナリング</strong>：「他のデバイスと通信／共有」実行時のみ、接続確立用の最小限のWebRTC制御情報（SDP・ICE候補）を中継するため Cloudflare Durable Objects（Hibernatable WebSocket）へ一時接続します。シグナリングサーバーには作品データや個人情報を一切送信・永続化せず、P2P DataChannel 開通と同時にサーバーとの WebSocket 接続を即時切断します（なお、WebRTC P2P通信の性質上、接続相手の端末同士では通信経路確立のためIPアドレス等が直接やり取りされます）。
                  </p>
                  <p className="text-[var(--text-secondary)]">
                    3. <strong>Lospec パレット読み込み</strong>：お客様が明示的に「Lospec読込」を実行した場合に限り、指定パレット取得のため <code>https://lospec.com/palette-list/&lt;slug&gt;.json</code> へHTTPSリクエストを行います。
                  </p>
                  <p className="text-[var(--text-secondary)]">
                    4. <strong>アクセス解析（Cookieレス）と広告ゼロ</strong>：サービス品質向上のため、Cookieやローカルストレージを使用せず個人を特定・追跡しないプライバシー重視の <strong>Cloudflare Web Analytics</strong> を利用して匿名のページ表示統計のみを計測しています。第三者広告SDKや行動追跡Cookieは一切使用していません。
                  </p>
                </>
              ) : language === 'ko' ? (
                <>
                  <h3 className="font-bold text-sm text-[var(--text-primary)]">
                    개인정보처리방침 (v{APP_VERSION})
                  </h3>
                  <p className="text-[var(--text-secondary)]">
                    1. <strong>작품 데이터 서버 저장 없음</strong>: 모든 작품·레이어·프레임·팔레트·기록 및 카메라/QR 영상 처리는 기기 내에서만 수행되며 서버로 수집되지 않습니다.
                  </p>
                  <p className="text-[var(--text-secondary)]">
                    2. <strong>1:1 WebRTC 시그널링 보호</strong>: 기기 간 공유 시에만 WebRTC 연결 수립용 SDP/ICE 정보만 Cloudflare Durable Objects로 일시 중계하며, 작품 데이터나 개인정보는 전송·저장하지 않고 DataChannel 연결 즉시 WebSocket을 종료합니다.
                  </p>
                  <p className="text-[var(--text-secondary)]">
                    3. <strong>외부 요청 및 익명 분석</strong>: 사용자가 직접 실행할 때에만 <code>lospec.com</code> API에 연결하며, 쿠키를 사용하지 않는 프라이버시 중심의 Cloudflare Web Analytics 익명 통계만 사용합니다(광고·추적 쿠키 없음).
                  </p>
                </>
              ) : (
                <>
                  <h3 className="font-bold text-sm text-[var(--text-primary)]">
                    Privacy Policy (v{APP_VERSION})
                  </h3>
                  <p className="text-[var(--text-secondary)]">
                    1. <strong>Zero Cloud Artwork Collection</strong>: All artworks, cels, layers, palettes, settings, Undo/Redo histories, camera pixelation frames, and QR scans are processed and stored strictly inside your device&apos;s browser (IndexedDB). We never upload or store your artwork on any server.
                  </p>
                  <p className="text-[var(--text-secondary)]">
                    2. <strong>Zero-Data 1-to-1 WebRTC Signaling</strong>: When you initiate device sync/sharing, Cloudflare Durable Objects (Hibernatable WebSockets) relay strictly sanitized WebRTC SDP/ICE handshake messages with zero persistence and zero artwork/personal fields, closing the WebSocket immediately once the direct P2P DataChannel opens (standard WebRTC P2P connections exchange network candidates directly between the two participating devices).
                  </p>
                  <p className="text-[var(--text-secondary)]">
                    3. <strong>Lospec API &amp; Cookie-Free Web Analytics</strong>: External requests to <code>lospec.com</code> happen only when you explicitly import a palette. We use cookie-free, privacy-first Cloudflare Web Analytics solely for aggregate anonymous visit metrics—with zero ad SDKs and zero tracking cookies.
                  </p>
                </>
              )}
            </div>
          )}

          {tab === 'license' && (
            <div className="space-y-2.5" data-testid="legal-content-license">
              <div className="space-y-1">
                <h3 className="font-bold text-sm text-[var(--text-primary)]">
                  dotdot Source Code &amp; Open Source Licenses
                </h3>
                <p className="text-[var(--text-secondary)]">
                  Repository:{' '}
                  <a
                    href="https://github.com/shaboten26/dotdot"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="underline hover:text-[var(--accent-teal)] break-all"
                  >
                    https://github.com/shaboten26/dotdot
                  </a>
                </p>
              </div>

              <div className="space-y-2 pt-1">
                {OSS_PACKAGES.map((pkg) => (
                  <div
                    key={pkg.name}
                    className="p-2 bg-[var(--bg-surface)] border border-[var(--border-pixel)] space-y-0.5 min-w-0"
                  >
                    <div className="flex items-center justify-between gap-2 min-w-0">
                      <span className="font-bold text-[var(--text-primary)] truncate">
                        {pkg.name}
                      </span>
                      <span className="text-[10px] px-1.5 py-0.5 bg-[var(--bg-elevated)] border border-[var(--border-pixel)] font-mono shrink-0">
                        {pkg.license}
                      </span>
                    </div>
                    <div className="text-[11px] text-[var(--text-secondary)]">
                      {pkg.copyright}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        <div className="flex justify-end">
          <button
            type="button"
            onClick={onClose}
            className="pixel-btn pixel-btn-active min-h-[38px] px-4 text-xs font-bold"
            data-testid="legal-close-btn"
          >
            {t('close')}
          </button>
        </div>
      </div>
    </Modal>
  )
}
