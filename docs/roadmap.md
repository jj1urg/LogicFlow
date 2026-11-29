---
type: roadmap
title: LogicFlow エコシステム開発ロードマップ & リポジトリ構成方針
description: LogicFlow 本体・VSCode 拡張・Power Simulator の 3 プロダクト構想、技術方針、段階的開発フェーズ、およびリポジトリ分離／モノレポ移行戦略
tags: [roadmap, strategy, ecosystem, vscode, rust, tauri, monorepo, logicflow]
generated:
  by: agent/antigravity
  at: 2026-11-29T22:20:00+09:00
---

# LogicFlow エコシステム開発ロードマップ

本ドキュメントは、現行の LogicFlow が培った **「直感的な GUI 回路描画・4 値リアルタイム可視化・ライブ内部ポップアップ」** というコア資産を活かしつつ、用途ごとに無理なく発展させるための **3 プロダクト構成** と **開発ロードマップ・リポジトリ構成方針** を定義します。

現行 LogicFlow 本体のスコープ境界は [`scope.md`](./scope.md) を参照してください。

---

## 1. 3 プロダクトの役割分担

1 つのアプリに全機能を詰め込んで肥大化させるのではなく、ユーザー体験と技術要件の異なる 3 つのプロダクトとして役割を明確に分離します。

| プロダクト                          | 立ち位置・コア価値                                                                                                                                                 | 主な入力・操作                                                        | 想定プラットフォーム                                       |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------- | ---------------------------------------------------------- |
| **LogicFlow**（現行）               | レッドストーンのように気軽に組めて 4 値信号の動きが直感的に分かるモダン GUI ツール＋軽量 HDL 連携                                                                  | GUI での作図・実験が主体（学習・試作・構造理解）                      | Web (Cloudflare Workers) / PWA                             |
| **LogicFlow Visualizer for VSCode** | Markdown / Typst Preview のように、記述中の Verilog/SV の回路構造を隣でリアルタイム合成・視覚化・即席シミュレーションできる拡張（モダンで気軽な DigitalJS 目指し） | VSCode 上の `.v` / `.sv` 編集（複数ファイル自動監視・保存時即時反映） | VSCode Extension (Extension Host + Webview)                |
| **LogicFlow Power Simulator**       | `iverilog + vvp + VCD` 相当の検証フローを統合し、LogicFlow の GUI 可視化（波形 × 回路図タイムトラベル）で信号の流れを把握できる本格 HDL シミュレータ               | HDL・テストベンチインポート主体（遅延・シミュレーション構文対応）     | ネイティブデスクトップ (Tauri) + CLI（将来 WASM 展開も可） |

---

## 2. 各プロダクトの設計方針

### 2.1 LogicFlow（現行本体）

- [`scope.md`](./scope.md) の方針を維持し、「気軽に組んでリアルタイムに見える」軽快さと完成度を最優先とする。
- 今後は大きな方向転換よりもバグ修正・操作性磨き・安定化を進め、`v1.0` 相当の完成度を目指す。
- [`architecture.md`](./architecture.md) で定めた `src/core/`（DOM 非依存の純粋 TS）と `src/canvas/`（Canvas 2D 描画）の疎結合を保ち、他プロダクトへ切り出しやすい状態を維持する。

### 2.2 LogicFlow Visualizer for VSCode

- **既存資産の最大活用**: VSCode Webview 上で LogicFlow の `core` + `canvas`（角丸配線・4 値カラー・ライブ内部ポップアップ・ウォッチ／波形）をそのまま動かし、現行 LogicFlow の操作感を VSCode へ持ち込む。
- **HDL 特化コンポーネントカタログの拡張**: 基本ゲート群は共通のまま、RTL 展開時に構造を簡潔・可読に保つための **RTL マクロブロック**（減算器 `SUB`、乗算器 `MUL`、シフタ `SHIFT`、比較器、ビットスライス／連結／符号拡張、`CASE_MUX`、非同期リセット付き FF 等）を段階的に追加する。
- **ポート自動操作 UI**: テストベンチが無い単体 RTL でも即座に動作確認できるよう、トップモジュールの外部ポートを自動検出し、仮想スイッチ・クロック・数値入力コントロールを提供する。

### 2.3 LogicFlow Power Simulator

- **差別化体験（波形 × 回路図タイムトラベル）**: 従来の波形ビューア単独デバッグの課題を解消し、タイムライン（VCD 相当のイベント履歴）を任意の時刻へシークすると、その瞬間の回路図全体・ライブ内部ポップアップが 4 値カラーでリアルタイムに再現される体験を目指す。
- **Rust コア + 既存 TS/Canvas UI のハイブリッド構成**:
  - シミュレーションコア（SV パーサ・エラボレータ・離散イベントシミュレータ）を **OS/FS 非依存の Pure Rust クレート** として実装する。
  - ネイティブ実行（CLI / Tauri デスクトップアプリ）ではマルチスレッドと高速 I/O で大規模回路を高速に実行しつつ、同じ Rust コアを **WASM ビルド** して Web 版や VSCode 拡張の裏側へ流用できる設計とする。
  - UI 描画層は LogicFlow の Canvas 2D 資産を共有し、ネイティブ GUI をゼロから再実装するコストを避ける。
- **物理タイミング・遅延・外部 IP の線引き**:
  - **対応対象**: テストベンチ構文（`initial`, `forever`, NBA `<=`, `$display` 等）、論理遅延（`#delay`, `` `timescale ``）を扱う離散イベントキュー（Active / Inactive / NBA リージョン）、簡易伝搬遅延によるグリッチ・ハザード観察。
  - **非対応（スコープ外）**: ベンダ固有 IP の再現、FPGA 配置配線 (P&R) 依存の実測静的タイミング解析 (STA / `.xdc` / `.sdf`)、SPICE 相当のアナログ電気特性解析。

---

## 3. リポジトリ構成・モノレポ戦略

Web 版と VSCode 拡張のコード重複（フォーク分岐による保守コスト増）を防ぎつつ、Rust ネイティブビルドの重さを現行 Web リポジトリへ持ち込まない **ハイブリッド構成** を採用する。

```text
① LogicFlow リポジトリ（TypeScript モノレポ：軽量・高速）
├── packages/
│   ├── core/          # 4値シミュレータ・A*ルータ・HDL合成（純粋TS）
│   └── canvas-ui/     # Canvas 2D描画・ライブポップアップ・波形UI
└── apps/
    ├── web/           # 現行 LogicFlow（Cloudflare Workers 配信対象: apps/web/dist）
    └── vscode/        # LogicFlow Visualizer for VSCode（Extension + Webview）

② logicflow-power-sim リポジトリ（新規独立リポジトリ：Rust + Tauri）
├── crates/            # Pure Rust シミュレータコア（CLI / ネイティブ / WASM）
└── app/               # Tauri デスクトップアプリ（UI描画は ① の packages/canvas-ui を参照）
```

### 運用・移行ルール

- **モノレポ化は着手時に実施**: 今すぐディレクトリ構造を変更せず、現行構成のまま LogicFlow 本体を磨き上げる。VSCode 拡張の開発に着手するタイミングで `packages/` + `apps/` 構成へ移行する。
- **リリース・タグ分離**:
  - ① の Web 本体は現行どおり `vx.y.0` / `vx.y.z`（[`versioning.md`](./versioning.md) 準拠）を維持し、Cloudflare Workers は `apps/web/dist` を配信する。
  - VSCode 拡張は `vscode-v0.1.0` のようにプレフィックス付きタグで独立リリースする。
  - ② の Power Simulator は別リポジトリで独自のバージョン・README・Win/Mac/Linux 向け GitHub Releases CI を管理する。

---

## 4. 段階的開発フェーズ

常に実用可能な成果物を手元に残しながら技術資産を次フェーズへ継承するため、以下の順序で進める。

1. **Phase 1 — LogicFlow 本体 安定化（現在）**
   - バグ修正・操作性改善・テスト拡充を継続し、`v1.0` 相当の完成度を目指す。
   - `src/core/` と `src/canvas/` の責務分離を維持する。
2. **Phase 2 — LogicFlow Visualizer for VSCode 開発**
   - 現行リポジトリを TS モノレポ（`packages/` + `apps/`）へ再編し、`apps/vscode` を追加する。
   - 現行 TS エンジン＋Canvas でリアルタイム RTL プレビュー＆対話シミュレーションを実現する。
   - このフェーズで **RTL 特化コンポーネントカタログ** と **大規模 RTL 自動レイアウト** を実戦投入して洗練する。
3. **Phase 3 — LogicFlow Power Simulator 開発（長期）**
   - 別リポジトリにて Pure Rust の SV テストベンチ／離散イベントシミュレータ（`#delay`・VCD 出力対応）を CLI エンジンとして構築する。
   - Phase 2 で鍛えた RTL 可視化 UI を Tauri 経由で接続し、**波形シーク × 回路図タイムトラベル** を実現する。
   - 成熟した Rust コアは WASM 経由で VSCode 拡張（Phase 2）の裏側へも段階的に統合可能とする。
