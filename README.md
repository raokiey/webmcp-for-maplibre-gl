# MapLibre GL JS × WebMCP

[MapLibre GL JS](https://maplibre.org/maplibre-gl-js/docs/)で作成したWeb地図に、AIエージェントが使えるツールを追加するプラグインと、そのデモです。  
[WebMCP](https://developer.chrome.com/docs/ai/webmcp)という仕組みを使い、座標を指定した移動、ピンの検索、ポップアップの表示といった操作を、AIエージェントから直接行えるようにしています。  

<br/>

## デモ
### 全国8か所の地図
プラグインで15個のツールを登録した地図です。  
[デモページ](https://raokiey.github.io/webmcp-for-maplibre-gl/)  

### 地図を移動するツール
ツールを1つだけ自分で登録した、最小のサンプルです。  
[デモページ](https://raokiey.github.io/webmcp-for-maplibre-gl/examples/move-map/)  

<br/>

## 機能
- 地図の移動と、表示している範囲の確認  
- 表示している地物の検索と強調  
- サイトが用意したポップアップの表示  
- マーカーの追加・変更・削除  

ツールの一覧やオプションは、[`webmcp/README.md`](webmcp/README.md)をご覧ください。  

<br/>

## 注意事項
- __あくまで個人が趣味で開発したものです__  
- MapLibreの公式プラグインではありません  
- WebMCPは試験段階のため、仕様が変わると動かなくなる可能性があります  
- このツールを利用したことによって生じたいかなる損害についても、ツール作成者は責任を負いかねます  

<br/>

## 使い方
### デモを試す
#### ChatGPTデスクトップアプリで試す
内蔵ブラウザでデモのページを開き、ChatGPTに地図の操作を依頼します。  
例えば、次のように依頼できます。  
- 「那覇の国際通りへ移動して、ピンのポップアップを開いてください」  

#### Google Chromeで試す
1. Google Chromeで`chrome://flags/#enable-webmcp-testing`を開き、`Enabled`を選んで再起動します。  
2. デモのページを開きます。  
3. WebMCPに対応したAIエージェントに、地図の操作を依頼します。  

AIエージェントがなくても、開発者ツール（F12キー）のコンソールからツールを試すことができます。  

```js
// 登録されているツールの名前を表示する
const tools = await document.modelContext.getTools();
console.log(tools.map((tool) => tool.name));

// 那覇の国際通りへ移動する（全国8か所の地図の場合）
const jumpTo = tools.find((tool) => tool.name === 'maplibre_jump_to');
await document.modelContext.executeTool(jumpTo, { longitude: 127.6883, latitude: 26.2163, zoom: 16 });
```

設定をしていないChromeでも、地図は通常どおり使えます（ツールが登録されないだけです）。  

### 手元で動かす
VS CodeのLive Serverなどを使い、`localhost`のページとして開いてください。  
ファイルを直接開くと動きません。  

### 自分の地図に組み込む
プラグイン本体は[`webmcp/maplibre-webmcp.mjs`](webmcp/maplibre-webmcp.mjs)の1ファイルです。ほかのパッケージは不要です。  
組み込む手順は、[自分の地図に組み込む](webmcp/README.md#自分の地図に組み込む)にまとめています。  

<br/>

## 技術スタック

|役割|技術|
|:--|:--|
|地図表示|MapLibre GL JS 6.23.0（CDNから読み込み）|
|AIエージェント向けのツール|WebMCP|
|言語|JavaScript（ES Modules）、ビルド不要|
|背景地図|OpenStreetMap Japanのタイル|

<br/>

## ディレクトリ構成

```
.
├── index.html                  # 全国8か所の地図
├── main.js                     # 地図の作成とツールの登録
├── style.css
├── spots-map.mjs               # ピンの表示、ポップアップ、プラグインの登録
├── christmas-easter-egg.mjs    # クリスマスの追加ツール（プラグインとは別）
├── *.test.mjs                  # テスト（node --test で実行）
├── data/
│   └── landmarks.geojson       # 全国8か所の地点データ
├── webmcp/                     # プラグイン本体と説明
└── examples/
    └── move-map/               # 地図を移動するツールを1つだけ登録したサンプル
```

<br/>

## ライセンスについて
- ソースコード: [MIT](LICENSE)  

<br/>

## 使用しているデータの出典
- 背景地図: [OpenStreetMap Japan](https://tile.openstreetmap.jp/)のタイルを使用
- 地図に表示しているデータ: 一部の地点の座標は、[OpenStreetMap](https://www.openstreetmap.org/copyright)の検索結果をもとに調整しました。

<br/>

## 生成AIの活用について
このリポジトリのコードとドキュメントは、生成AI（Claude、ChatGPT）を活用して作成しました。  
動作はGoogle ChromeとChatGPTデスクトップアプリを用いて作成者が確認しました。

<br/>

## 更新履歴
|更新日|更新内容|
|:---|:---|
|2026/12/24|初版公開|
