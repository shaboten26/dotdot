# dotdot — Pixel Art Studio (v3.2.2)

**dotdot** は、ブラウザローカル保存（IndexedDB）＆完全オフライン動作（PWA）を軸にしながら、PC・スマートフォン・タブレット間の **1対1 WebRTC 直接共有（サーバー保存ゼロ）** にも対応した、親指操作ファースト＆PCワークスペースフル対応の本格ドット絵・ピクセルアニメーション制作スタジオです。

アカウント登録不要で今すぐ描き始められます。レトロなドット絵の質感（完全影ゼロ設計・2px枠線・落ち着いた発色・`DotGothic16` ドットフォント統一・`<PixelSlider />` / `<PixelSelect />` / `<PixelCheckbox />` カスタムUI統一）を守りながら、省メモリ・高速な **1バイト・インデックスカラー基盤** と最大 **`512×512`px キャンバス** による快適な制作体験を提供します。

---

## URL・リポジトリ・ブランチ構成

- **本番環境 (Cloudflare Workers)**: `https://dotdot.shaboten.workers.dev`
- **製品紹介ページ (`/about/`)**: `https://dotdot.shaboten.workers.dev/about/`
- **GitHub リポジトリ**: `https://github.com/shaboten26/dotdot`
  - **`main` ブランチ**: 全機能・全テスト検証済みの統合安定版（v3.2.2）
  - **`dev` ブランチ**: 継続開発・段階統合ブランチ（保持）
  - **`feature/music` ブランチ**: 音楽変換実験ブランチ（分離保持）

---

## 最新アップデート（v3.2.2）の主な変更点

### 0-A. v3.2.2 選択内容の変形・拡大縮小（Transform Selected Pixels）＆ 書き出し中表示 ＆ SEO/OGP・製品紹介ページ公開準備
- **選択範囲内の描画内容（ピクセルデータ）の変形・拡大縮小機能（`Transform Selected Pixels / Scale Selection Content`）**:
  - 選択範囲の枠やマスクそのものを広げる（Grow Selection）のではなく、**選択範囲の中に実際に描画されている不透明ドット（`!== TRANSPARENT_INDEX`）だけをタイトなバウンディングボックスとして抽出して変形・拡大縮小**する設計に刷新しました（描画ドットが0個の空選択・背景選択では選択枠だけが拡大されることはなく、ワンタップで「選択反転して絵を選択」できるガード導線も搭載）。
  - 選択直後のコンパクトバー（`SelectionReadyBar`）は **「移動・変形」** と **「選択解除」** の2ボタンのみを維持。
  - **移動・変形バー（`ActiveMoveBar`）** では、`<PixelSlider />`（`25%〜400%`、1%刻み、プリセット付き、描画ドット基準の中心アンカー拡大縮小）に加え、dotpict ライクな **「タッチで変形」（キャンバス上の四隅ピクセルハンドルをドラッグして拡大縮小・比率固定対応）** や **左右反転・上下反転・90°回転**、**1px移動** を非破壊で何度でも組み合わせ、**「確定」で1ステップの Undo 履歴として反映**できます。
  - **選択ツール詳細ポップオーバー（`ToolDetailPopover`）** 内の `<PixelSlider />` もキャンバス上の描画ドットへリアルタイムプレビューされるよう連動させました。
- **「書き出し中……」進行表示の追加**: 統合書き出しモーダル（PNG / PSD / GIF / APNG / WebM / MP4 / 連番ZIP / スプライトシート / `.aseprite` / `.dotdot`）、個別出力モーダル、環境パックZIP出力のすべてで、重いエンコード処理の前に描画フレームを挟んで「書き出し中……」バナーとボタン状態を確実に表示するようにしました。
- **検索エンジン・OGP・製品紹介ページ (`/about/`)・`llms.txt` 整備**:
  - `public/robots.txt`、`public/sitemap.xml`、`public/llms.txt`、`public/ogp.png`、および静的製品紹介ページ `public/about/index.html` を追加し、Google Search Console 所有権確認メタタグ（`google-site-verification`）と Open Graph / Twitter Card メタタグを `index.html` に設定しました。
  - ルート単位・大型モーダル単位の遅延読み込み（Code Splitting）と未使用フォント削除による初期バンドル軽量化、およびライト系全6テーマの WCAG AA（4.5:1 以上）コントラスト改善を行いました。

### 0-B. v3.2.1 UX改善5項目 ＆ 品質・互換性監査対応
- **レイヤーグループへのドラッグ格納＆ルート取出し**: レイヤー／グループ行をドラッグしてグループ中央にドロップするだけでフォルダ内へ格納でき、グループ外へ出すルートドロップゾーンにも対応しました。
- **レイヤー／タイムライン追加ボタンの表記簡潔化**: レイヤー追加ボタンを `レイヤー`、フレーム追加ボタンを `フレーム` に統一し、「追加」文字を削減しました。
- **出力導線の整理（`.dotdot` 専用ボタン化 ＆ Aseprite統合）**: 編集メニュー・作品詳細の専用ボタンを **「dotdot出力 (.dotdot)」** に置き換え、Aseprite (`.aseprite`) は通常の **「画像を出力 / アニメーションを出力」** モーダル内からシームレスに出力できるよう統合しました。
- **チュートリアルのスポットライト＆発光表示修正**: 新規作成モーダル上でも解説カードが暗転背景より最前面（`Portal` + 発光枠）で表示され、編集画面でも「描く」ボタンがスポットライトでくり抜かれて発光するように修正しました。
- **アニメーションタグ範囲指定の `<PixelSlider />` 化**: キーボード数値入力の不安定さを解消し、開始フレーム・終了フレームをドット絵スライダーで直感的に指定できるようにしました。
- **互換性・堅牢性強化（監査対応）**: PSD グループディバイダ（標準 `lsct` / 6階層以上 `lsdk` + 4バイト境界 `luni`）、`.dotdot` 履歴タグ完全保持＆破損/未知バージョン耐性、PNG/GIF/WebGPUカメラの `512×512` 残存256px制限解除、動画コーデック対応判定と正直なエラー表示を強化しました。

### 1. 独自プロジェクト形式 `.dotdot` の追加 (`src/engine/dotdotFile.ts`)
- 8バイト識別ヘッダ（`DOTDOT01`）＋圧縮アーカイブ構造の **dotdot 独自プロジェクト形式 (`.dotdot`)** に対応しました。
- レイヤー、**レイヤーグループ階層**、1バイトインデックス画素バッファ、**リンクセル共有構造**、固定インデックスパレット（`colorTable` / `displayOrder`）、**アニメーションタグ**、および **Undo/Redo 履歴スタック** まで単一ファイルで完全保存・再読み込みできます。

### 2. キャンバスサイズ上限を最大 `512×512`px まで拡張
- 新規作成、キャンバスサイズ変更（9方向アンカー）、カスタムサイズプリセット、WebGPUカメラ取り込み、PNG/GIF/Aseprite/`.dotdot` 読み込み、環境パックZIP、WebRTC P2P共有のすべてで **最大 `512×512`px** のキャンバスに対応しました。

### 3. レイヤーグループ機能 ＆ 静止画 Adobe Photoshop `PSD` 出力 (`src/engine/layerGroup.ts`, `src/engine/psdExport.ts`)
- レイヤーパネル・タイムラインに **階層レイヤーグループ（フォルダ作成・折りたたみ/展開・インデント表示・所属グループ変更・グループ単位の不透明度＆合成モード＆一括移動・グループ解除）** を実装しました。
- 静止画出力に **PSD (`.psd`)** を追加し、レイヤー名（UTF-16 `luni`）・レイヤーグループ階層（`lsct` / 深階層 `lsdk` セクションディバイダ）・不透明度・合成モード・クリッピングマスク・統合プレビュー画像を保持したまま Photoshop / CLIP STUDIO PAINT / Procreate / Krita / GIMP 等へ受け渡せます。

### 4. アニメーションタグ機能（タイムライン設定から表示切替＆範囲再生・範囲出力）
- タイムラインの「設定」（`AnimationSettingsModal`）から **「タイムラインにアニメーションタグを表示」** を切り替えられ、常時表示で画面を圧迫せずに必要なときだけタグバーを展開・編集（タグ名・開始/終了フレーム・再生方向・タグ色）できます。
- タグをクリックするとそのフレーム区間のみをループ再生でき、アニメーション書き出し時にも特定タグ範囲のみを指定して出力できます。

### 5. Aseprite (`.ase` / `.aseprite`) のレイヤーグループ＆アニメーションタグ完全連携
- Aseprite ファイル読み込み時に **レイヤーグループ階層 (`0x2004`, `layerType=1`, `childLevel`)** と **アニメーションタグ (`0x2018` + `0x2020` ユーザーデータ色)** をそのまま dotdot へ反映します（タグが含まれる場合はタイムラインのタグ表示も自動でONになります）。また `.aseprite` 書き出し時にもグループ階層とアニメーションタグを出力します。

### 6. アニメーション出力に `APNG`・`WebM`・`MP4` を追加 (`src/engine/apngEncoder.ts`, `src/engine/videoExport.ts`)
- **APNG (`.png`)**: 256色制限のないフルカラー32bit RGBA透過・ミリ秒単位フレーム遅延対応のロスレスアニメーションPNG出力。
- **WebM (`.webm`) / MP4 (`.mp4`)**: SNS投稿や動画編集ソフトへの持ち込みに便利な、にじみゼロ（ニアレストネイバー拡大）の動画書き出しに対応しました。

### 7. ギャラリー＆チュートリアル UX の改善
- **「新しく描く」ボタンを横幅全体 (`w-full`) に拡大** し、その直下に「並べ替え」と「作品タイル表示サイズ（極小 / 小 / 標準 / 大）」をすっきり配置しました。
- ギャラリーヘッダーの常時チュートリアルボタンを廃止し（初回訪問時の自動開始＋設定画面からの再表示に整理）、チュートリアル実行中は **操作対象のボタン／キャンバス以外を暗転させるスポットライト演出 (`TutorialSpotlightBackdrop`)** により光っている箇所がひと目で分かるようになりました。

---

## 主要制作・入出力機能一覧

- **1バイト・インデックスカラーエンジン (`indexed-v1`)**: セル・レイヤーを1ピクセル1バイト (`0..254` 不透明色最大255色 + `255` 透明色) で保持。`colorTable` と `displayOrder` の分離によりパレット並び替えで絵の色が崩れません。
- **パレット編集1ステップUndo統合 & `280×280` 大型色相環 (`PixelColorWheel`)**
- **レイヤーグループ階層合成 & 後付けリンクセル (`LinkCelModal`) & アニメーションタグ**
- **シンメトリー編集（左右・上下・4方向対称）& タイルプレビュー（3×3 / 5×5）& シームレス端折り返し編集 & 白黒表示プレビュー**
- **WebGPU リアルタイムカメラドット絵取り込み (`CameraCaptureModal`)**
- **1対1 WebRTC P2P デバイス間通信 (`RtcSignalingRoom` Hibernatable Durable Objects・サーバー保存ゼロ)**
- **多形式インポート / エクスポート**:
  - **読み込み**: `.dotdot` / PNG / GIF89a・87a / Aseprite (`.ase` / `.aseprite` グループ＆タグ対応) 自動判別ワンボタンインポート、Lospec 公式 API パレット読込、環境パック ZIP
  - **静止画書き出し**: PNG / **PSD (`.psd`)** / SVG / WebP / BMP / JPEG / ICO / Aseprite (`.aseprite`) / **`.dotdot`**
  - **アニメーション書き出し**: GIF89a / **APNG (`.png`)** / **WebM (`.webm`)** / **MP4 (`.mp4`)** / アニメーションSVG / スプライトシート (PNG + JSON) / 連番PNG ZIP / Aseprite (`.aseprite`) / **`.dotdot`**

---

## ルーティング・API エンドポイント一覧

| パス | 種別 | 説明 |
| :--- | :--- | :--- |
| `/` | SPA (`GalleryPage`) | ホーム（横幅いっぱい「新しく描く」ボタン・その下に並べ替え＆表示サイズ切替・カメラ取込・統合読込・WebRTC「他のデバイスと通信」・`?rtc=` 招待自動接続） |
| `/project/:id` | SPA (`ProjectDetailPage`) | 作品閲覧画面（複数フレーム自動再生・全体収め表示・多形式出力・「他のデバイスに共有」・「編集する」） |
| `/editor/:id`, `/editor` | SPA (`EditorPage`) | ドット絵・アニメ制作画面（最大512×512描画・レイヤーグループ・アニメーションタグ・PCドック/フローティングパネル・ショートカット・WebRTC共有） |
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
```
