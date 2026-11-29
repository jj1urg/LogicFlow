---
type: memo
title: LogicFlow 改善メモ
description: LogicFlowの改善メモ
tags: [logicflow]
generated:
  by: person/jj1urg
---

# 人間のメモ

## about develop management

## about fixes

## aboud features

## 今後の展望
### 今まで通り
* LogicFlow
  * 今まで通り、「レッドストーンのように気軽に組めて、リアルタイムに4値信号の動きが直感的にわかるモダンなGUIツール」として開発を続ける
  * 気軽なツール、4値信号の動き、そして回路構造を直感的に理解する、の延長として、軽量なHDL連携
  * かなり洗練されてきているので、あとはバグ探しと機能修正探し

### 新規
* LogicFlow Visualizer for VSCode
  * Markdown Preview, Typst Preview, HTML Previewのような、HDLの構造をリアルタイムで論理合成し、その場でシミュレーションを行うことができるツール
  * 今までのLogicFlowが学習用も見据えた直感的なGUIシミュレーションツールなのに対し、本拡張機能はあくまでHDLの構造をプレビューし、視覚化を強力にサポートする
  * DigitalJSをもっと気軽にしたようなツールを目指したい
  * 基本的には開発中のLogicFlowの操作感をVSCodeに持ち込む
  * HDL特化の新しいコンポーネントカタログが必要？
* LogicFlow Power Simulator
  * HDLのシミュレーションを強力にサポート
    * HDLのシミュレーション用構文のサポート
    * シミュレーションに強くフォーカスし、手で論理回路を組むのではなくHDLインポート主体
    * icarus verilog + vvp + vcdを一つにまとめ、さらにLogicFlowで開発してきたGUI可視化で信号の流れを把握できるようなツール
    * 今までの基本論理コンポーネントではなく、HDL特化の新しいコンポーネントカタログが必要？
  * おそらくバックエンドをRust化
    * もはやネイティブアプリで開発しなければならないような気がするが、Web技術で使用できることも利点になる可能がある
  * ベンダIPは再現せず、あくまでHDLの範囲内でサポート
  * おそらく長丁場な開発になるのではなかろうか
  * ?物理タイミング解析までやるか
    * 遅延程度はサポートしたい
  * SPICE相当のアナログ電気特性の解析まではやらなくていいかもしれない