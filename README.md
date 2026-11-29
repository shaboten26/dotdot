# dotdot — Pixel Art Studio (v3.1.0)

**dotdot** は、ブラウザローカル保存（IndexedDB）＆完全オフライン動作（PWA）を軸にしながら、PC・スマートフォン・タブレット間の **1対1 WebRTC 直接共有（サーバー保存ゼロ）** にも対応した、親指操作ファースト＆PCワークスペースフル対応の本格ドット絵・ピクセルアニメーション制作スタジオです。

アカウント登録不要で今すぐ描き始められます。レトロなドット絵の質感（完全影ゼロ設計・2px枠線・落ち着いた発色・`DotGothic16` ドットフォント統一・`<PixelSlider />` / `<PixelSelect />` / `<PixelCheckbox />` カスタムUI統一）を守りながら、省メモリ・高速な **1バイト・インデックスカラー基盤** による快適な制作体験を提供します。

---

## URL・リポジトリ・ブランチ構成

- **本番環境 (Cloudflare Workers)**: `https://dotdot.shaboten.workers.dev`
- **GitHub リポジトリ**: `https://github.com/shaboten26/dotdot`
  - **`main` ブランチ**: 全機能・全テスト検証済みの統合安定版
  - **`dev` ブランチ**: 継続開発・段階統合ブランチ（保持）
  - **`feature/music` ブランチ**: 音楽変換実験ブランチ（分離保持）

---

## 最新アップデート（v3.1.0）の主な変更点

### 1. 初回オンボーディング・インタラクティブ使い方チュートリアル (`TutorialGuideCard`)
- 初めてアプリを開いた際、実際の画面操作を邪魔しないレトロピクセル調ガイドカードとボタンハイライト（`tutorial-spotlight-btn`）で、**①「新しく描く」をクリック → ②サイズとパレットを選んで「作成する」 → ③キャンバスにドットを描画 → ④自動保存と書き出しメニュー案内** までの4ステップを直感的にナビゲートします。
- ギャラリー上部の「使い方ガイド」ボタンまたは設定画面の「使い方チュートリアルをもう一度見る」からいつでも再実行でき、任意のタイミングで「スキップ」も可能です。

### 2. パレット編集セッションの履歴まとめ（色相環・スライダー操作で1ステップUndo化）
- パレットシート（`PaletteSheet`）を開いて `280×280` 大型色相環（`PixelColorWheel`）や HSV / RGB スライダー・HEX入力・パレット並び替え・色追加・未使用色整理などを何度連続で操作しても、**パレットシートを閉じた時点で変更全体を「たった1回分の Undo 履歴」としてまとめて確定**します。
- リアルタイムの作品プレビューおよび自動保存はそのまま即座に反映され、パレットを開いて色を選んだだけ（パレット自体の変更なし）で閉じた場合は無駄な履歴を一切積みません。

### 3. ギャラリー画面のレイアウト改善・UIブラッシュアップ
- ギャラリー画面の「新しく描く」ボタンを上部のタイトルバーから外し、**作品の表示サイズ切替（極小 / 小 / 標準 / 大）・ソート選択が並ぶツールバー行の左端へコンパクトに配置**しました。
- 「PCキーボードショートカット設定」をはじめとする長いボタン・見出し・メニュー項目・ショートカット一覧に `min-w-0` + `truncate`（`…` 省略表示）およびツールチップ（`title`）を徹底し、小さい画面や拡大UIプリセットでも枠外へ文字が飛び出さない設計に統一しました。
- 非破壊グレースケール表示時のバッジ文言を「白黒表示中」からすっきりした **「白黒表示」** へ変更しました。

### 4. 1対1 WebRTC P2P デバイス間通信 & Hibernatable Durable Objects シグナリング（v3.0〜v3.1 統合）
- **ゼロデータ・低コストシグナリング (`worker/signalingRoom.ts`)**: Cloudflare Durable Objects の **WebSocket Hibernation API** を採用し、1対1（最大2台）の WebRTC 接続確立に必要な最小限の SDP / ICE 候補のみをホワイトリスト検証して中継します。作品データや個人情報は Durable Objects へ一切送信・保存されず、`RTCDataChannel` 開通と同時に WebSocket を即時切断します（STUNのみ使用・TURN不使用、失敗時は「接続に失敗しました」と表示）。
- **単一作品のQRコード共有 (`WebRtcShareModal`) & ギャラリー双方向同期 (`WebRtcSyncModal`)**: レイヤー・アニメーションセル・固定インデックスパレット・**Undo/Redo履歴まで完全保持**したまま別デバイスへ直接P2P転送できます。
- **Worker Previews 対応 (`wrangler.jsonc`)**: 本番 `durable_objects` に加え `previews.durable_objects` バインディングを定義し、ブランチごとの Cloudflare Worker Preview 環境でも隔離された Durable Object 名前空間がそのまま動作します。

### 5. PCワークスペース（ドック固定／自由移動パネル）＆カスタムキーボードショートカット
- 横幅 `900px` 以上のPC画面では、**レイヤーパネル**と**リアルタイムプレビューパネル**をそれぞれ「右ドック固定 / 左ドック固定 / フローティング（ドラッグ移動＆幅リサイズ） / 非表示」から自由に配置できます。
- 全21アクションの **PCキーボードショートカット設定**（単体キーおよび `Ctrl/Cmd`・`Shift`・`Alt` 組み合わせ、重複キー自動入れ替え、初期値リセット対応）を搭載しています。

---

## 主要制作・入出力機能一覧

- **1バイト・インデックスカラーエンジン (`indexed-v1`)**: セル・レイヤーを1ピクセル1バイト (`0..254` 不透明色最大255色 + `255` 透明色) で保持し、メモリ使用量を従来の約1/4に削減。`colorTable` と `displayOrder` の分離によりパレット並び替えで絵の色が崩れません。
- **非連続／隣接切替対応グラデーション塗り & 重ね掛け対応**: 塗りつぶしツールのグラデーションモードは同色ドット全体への一括適用と隣接領域のみ適用を切り替えられ、何度でも上から綺麗にグラデーションを重ね掛けできます。
- **静止画（1フレーム）× アニメーション（Nフレーム）統合セルアーキテクチャ & 後付けリンクセル (`LinkCelModal`)**
- **シンメトリー編集（左右・上下・4方向対称）& タイルプレビュー（3×3 / 5×5）& シームレス端折り返し編集**
- **非破壊プレビュー補助**: 左右／上下反転プレビューおよび Rec.709 明度ベースの**白黒表示**（実データ・書き出し画像はカラーのままで明度バランスを確認可能）
- **WebGPU リアルタイムカメラドット絵取り込み (`CameraCaptureModal`)**: 完全端末内処理でカメラ映像をリアルタイム減色＆Bayerディザ変換してドット絵作品化
- **多形式インポート / エクスポート**:
  - **読み込み**: PNG / GIF89a・87a / 8bpp Aseprite (`.ase` / `.aseprite`) 自動判別ワンボタンインポート、Lospec 公式 API パレット読込、環境パック ZIP (v2/v1)
  - **書き出し**: PNG / SVG / WebP / BMP / JPEG / ICO / GIF89a / アニメーションSVG / スプライトシート (PNG + JSON) / 連番PNG ZIP / Aseprite (`.aseprite`) / 環境パック ZIP

---

## ルーティング・API エンドポイント一覧

| パス | 種別 | 説明 |
| :--- | :--- | :--- |
| `/` | SPA (`GalleryPage`) | ホーム（作品一覧・下段左「新しく描く」・表示サイズ切替・使い方ガイド・カメラ取込・統合読込・WebRTC「他のデバイスと通信」・`?rtc=` 招待自動接続） |
| `/project/:id` | SPA (`ProjectDetailPage`) | 作品閲覧画面（複数フレーム自動再生・全体収め表示・多形式出力・「他のデバイスに共有」・「編集する」） |
| `/editor/:id`, `/editor` | SPA (`EditorPage`) | ドット絵・アニメ制作画面（1バイトインデックス描画・PCドック/フローティングパネル・ショートカット・1ステップUndoパレット編集・WebRTC共有） |
| `/settings` | SPA (`SettingsPage`) | テーマ（ライト6種×ダーク6種）・10言語設定・UIサイズ・PCワークスペース＆ショートカット設定・使い方チュートリアル再表示・環境パックZIP・利用規約／プライバシーポリシー／OSSライセンス |
| `/api/health` | Worker API | Cloudflare Workers 稼働・`RTC_SIGNALING` バインディング状態確認 JSON |
| `/api/rtc/room/:roomId` | Worker + Durable Object | 1対1 WebRTC シグナリング用 Hibernatable WebSocket エンドポイント（SDP/ICEのみ中継・保存データゼロ） |

---

## データ構造・プライバシー設計

- **ブラウザローカル保存**: IndexedDB (`Dexie` `DotDotDatabase` **v5**) — `projects`, `celBuffers`, `layerPixels`, `histories`, `migrationStates`, `palettes`, `settings`
- **サーバー保存ゼロ**: Cloudflare Durable Objects (`RtcSignalingRoom`) は `ctx.storage` を一切読み書きせず、WebRTC P2P 接続確立後に WebSocket を即時切断します。
- **Cookieレス統計**: 匿名のページ表示統計のみ Cloudflare Web Analytics（Cookie不使用・個人追跡なし）を利用しています。

---

## 開発・テスト・デプロイ手順

```bash
# TypeScript 厳格型チェック（フロントエンド + Cloudflare Worker）
npm run typecheck

# Vitest 単体・結合・UI E2E テスト一括実行
npm test

# 本番ビルド（PWAアイコン生成 → TypeScript/Viteビルド → オフラインSW dist/sw.js 生成）
npm run build

# ローカル開発プレビュー（Cloudflare Workers + Durable Objects ローカル起動）
npm run preview

# Cloudflare Workers 本番デプロイ
npm run deploy

# ブランチごとの Cloudflare Worker Preview デプロイ
npx wrangler preview
```
