# MapLibre GL JS用 WebMCPプラグイン（v0.1）

[MapLibre GL JS](https://maplibre.org/maplibre-gl-js/docs/)で作った地図に、AIエージェントが使えるツールを追加するプラグインです。「座標を指定して移動する」「ピンを名前で探す」「ピンのポップアップを開く」といった操作を、[WebMCP](https://developer.chrome.com/docs/ai/webmcp)のツールとして登録します。

- `maplibre-webmcp.mjs` 1ファイルだけで動きます。ほかのパッケージは不要です。
- 地図の作成、地名検索、外部APIの呼び出しは行いません。
- WebMCPに対応していないブラウザでは何も登録せず、地図は通常どおり使えます。

<br/>

## 注意事項
- __あくまで個人が趣味で開発したものです__  
- MapLibreの公式プラグインではありません  
- WebMCPは試験段階のため、仕様が変わると動かなくなる可能性があります  
- このツールを利用したことによって生じたいかなる損害についても、ツール作成者は責任を負いかねます  

<br/>

## 試し方

1. `maplibre-webmcp.mjs` をダウンロードし、同じフォルダーに次の `index.html` を作ります。

   ```html
   <!DOCTYPE html>
   <html lang="ja">
     <head>
       <meta charset="utf-8" />
       <meta name="viewport" content="width=device-width, initial-scale=1" />
       <title>MapLibre GL JS×WebMCPのサンプル</title>
       <link href="https://unpkg.com/maplibre-gl@6.23.0/dist/maplibre-gl.css" rel="stylesheet" />
       <style>
         body { margin: 0; }
         #map { height: 100vh; }
       </style>
     </head>
     <body>
       <div id="map"></div>
       <script type="module">
         import * as maplibregl from 'https://unpkg.com/maplibre-gl@6.23.0/dist/maplibre-gl.mjs';
         import { registerMapLibreTools } from './maplibre-webmcp.mjs';

         const map = new maplibregl.Map({
           container: 'map',
           style: 'https://tile.openstreetmap.jp/styles/osm-bright-ja/style.json',
           center: [139.7454, 35.6586],
           zoom: 14,
         });

         map.once('load', async () => {
           // 地物にはIDが必要
           map.addSource('spots', {
             type: 'geojson',
             data: {
               type: 'FeatureCollection',
               features: [{
                 type: 'Feature',
                 id: 4519,
                 properties: { name: '国際通り' },
                 geometry: { type: 'Point', coordinates: [127.6883, 26.2163] },
               }],
             },
           });
           map.addLayer({
             id: 'spots',
             type: 'circle',
             source: 'spots',
             paint: { 'circle-radius': 10, 'circle-color': '#b3261e' },
           });

           // 人のクリックとAIエージェントで、同じポップアップを開く
           let popup;
           const openPopup = (feature) => {
             popup?.remove(); // 前に開いたものを閉じる
             popup = new maplibregl.Popup()
               .setLngLat(feature.geometry.coordinates)
               .setText(feature.properties.name)
               .addTo(map);
           };
           map.on('click', 'spots', (event) => openPopup(event.features[0]));

           const registration = await registerMapLibreTools(map, {
             maplibregl,
             publicLayers: ['spots'],                  // AIエージェントに見せるレイヤー
             attributeAllowlist: { spots: ['name'] },  // AIエージェントに見せる属性
             openFeaturePopup: openPopup,
             groups: { popup: false },                 // 自由な文章を表示するツールは使わない
           });
           console.log(registration.registered, registration.tools);
         });
       </script>
     </body>
   </html>
   ```

2. Chromeで `chrome://flags/#enable-webmcp-testing` を開き、`Enabled` にして再起動します。
3. VS CodeのLive Serverなどを使い、`index.html` を `localhost` のページとして開きます。ファイルを直接開くと動きません。
4. 開発者ツールのコンソールに、登録されたツールの名前が表示されます。

公開するサイトで使う場合は、Chromeの[オリジントライアル](https://developer.chrome.com/docs/ai/webmcp)への登録が必要です。

<br/>

## 自分の地図に組み込む

すでにMapLibre GL JSで地図を作っている場合は、次の4ステップで組み込めます。

### 1. ファイルを置く

`maplibre-webmcp.mjs` を、地図のHTMLやJavaScriptと同じフォルダーなど、読み込める場所に置きます。

### 2. 読み込む

プラグインはES Modulesで書かれているので、`<script type="module">` の中か、モジュールとして読み込むJavaScriptファイルの中で `import` します。MapLibre GL JSも `import` で読み込み、次のステップでプラグインに渡します。

```js
import * as maplibregl from 'https://unpkg.com/maplibre-gl@6.23.0/dist/maplibre-gl.mjs';
import { registerMapLibreTools } from './maplibre-webmcp.mjs';
```

### 3. 地図の読み込みが終わってから登録する

```js
map.once('load', async () => {
  const registration = await registerMapLibreTools(map, { maplibregl });
  console.log(registration.registered, registration.tools);
});
```

これだけで、次の14個のツールが登録されます。

- 地図の移動（`jump_to` など）と、今の表示範囲の確認
- レイヤーの一覧と、各レイヤーの設定の確認
- プラグインが作るマーカーとポップアップの追加・変更・削除

この段階では、地図上のデータ（ピンなど）はAIエージェントに見えません。見せたいものは、次のステップで1つずつ許可します。

### 4. 必要な機能を足す

やりたいことに合わせて、オプションを足していきます。

| やりたいこと | 足すオプション |
| --- | --- |
| ピンなどのデータを、AIエージェントに探してもらう | `publicLayers` と `attributeAllowlist` |
| 自分のサイトのポップアップを、AIエージェントに開いてもらう | `openFeaturePopup` |
| レイヤーの表示・非表示や絞り込みを、AIエージェントに変えてもらう | `writableLayers` |
| AIエージェントに見るだけにしてもらう | `readOnly: true` |
| AIエージェントに文字を自由に表示させたくない | `groups: { popup: false }` |

例えば、お店のピンを表示している `shops` レイヤーがある場合は、次のように書きます。

```js
map.once('load', async () => {
  // 人がクリックしたときと、AIエージェントが開くときで、同じポップアップを使う
  let popup;
  const openPopup = (feature) => {
    popup?.remove(); // 前に開いたものを閉じる
    popup = new maplibregl.Popup()
      .setLngLat(feature.geometry.coordinates)
      .setText(feature.properties.name)
      .addTo(map);
  };
  map.on('click', 'shops', (event) => openPopup(event.features[0]));

  const registration = await registerMapLibreTools(map, {
    maplibregl,
    publicLayers: ['shops'],                              // 探してよいレイヤー
    attributeAllowlist: { shops: ['name', 'category'] },  // 見せてよい属性（それ以外は見えない）
    writableLayers: ['shops'],                            // 表示・非表示や絞り込みを変えてよいレイヤー
    openFeaturePopup: openPopup,                          // ポップアップを開く関数
  });
  console.log(registration.registered, registration.tools);
});
```

レイヤーのIDが分からないときは、コンソールで `map.getStyle().layers.map((layer) => layer.id)` を実行すると一覧を確認できます。

### 地物にIDを付ける

`set_feature_state`（強調）と `open_feature_popup`（ポップアップ）は、地物のIDを使って対象を指定します。IDがない地物は、この2つのツールで指定できません。

- GeoJSONの場合: 各地物に整数の `id` を書くか、ソースに `generateId: true` を付けます。`shop-a` のような文字列の `id` は使えません（別々の地物が同じものとして扱われ、検索結果から消えます）。文字列のIDは属性に入れ、ソースの `promoteId` でその属性を指定します。

  ```js
  map.addSource('shops', { type: 'geojson', data: './shops.geojson', generateId: true });
  ```

- ベクトルタイルの場合: ソースの `promoteId` で、IDとして使う属性を指定します。

### 強調の見た目を決める

`set_feature_state` は、地物に「強調中」という印を付けるだけです。見た目を変えるには、地図のスタイルにも設定が必要です。
次の例では、強調した地物の円を赤くします。

```js
import { registerMapLibreTools, HIGHLIGHT_STATE_KEY } from './maplibre-webmcp.mjs';

map.addLayer({
  id: 'shops',
  type: 'circle',
  source: 'shops',
  paint: {
    'circle-radius': 10,
    'circle-color': [
      'case',
      ['boolean', ['feature-state', HIGHLIGHT_STATE_KEY], false],
      '#b3261e', // 強調中
      '#3fb1ce', // ふだん
    ],
  },
});
```

### うまく動かないとき

| 症状 | 確認すること |
| --- | --- |
| `registered` が `false` になる | Chromeのフラグを有効にしたか。ページを `localhost` か HTTPS で開いているか |
| 探したいデータのツールがない | `publicLayers` に、データを表示しているレイヤーのIDを書いたか |
| 検索しても見つからない | そのデータが今、画面に表示されているか。検索の対象は、表示中のデータだけです |
| 検索結果に属性が出ない | `attributeAllowlist` に、その属性の名前を書いたか |
| ポップアップを開けない | 地物にIDがあるか。そのデータが画面に表示されているか |
| 強調しても見た目が変わらない | レイヤーのスタイルに `HIGHLIGHT_STATE_KEY` の設定を書いたか |

<br/>

## ツール

名前の先頭には `maplibre_` が付きます。

| グループ | ツール |
| --- | --- |
| camera | `get_view`、`jump_to`、`ease_to`、`fit_bounds` |
| layer | `list_layers`、`get_layer`、`set_layer` |
| feature | `list_features`、`query_features`、`set_feature_state`、`remove_feature_state`、`open_feature_popup` |
| marker | `list_markers`、`add_marker`、`set_marker`、`remove_marker` |
| popup | `list_popups`、`add_popup`、`set_popup`、`remove_popup` |

- 次のツールは、サイトが設定した場合だけ登録されます。
  - feature の全ツール: `publicLayers` を指定した場合
  - `open_feature_popup`: さらに `openFeaturePopup` を渡した場合
  - `set_layer`: `writableLayers` を指定した場合
- `set_layer` で変更できるのは、サイトが許可したレイヤーの表示・非表示（visibility）と絞り込み（filter）だけです。
- `list_features` と `query_features` は、許可したレイヤーのうち、画面に描画されている地物だけを対象にします。データ全体の検索ではありません。
- 地物を扱うツールは、地図の描画を最大3秒待ってから実行します。
- 検索の結果は、初期20件・最大100件です。応答が大きすぎる場合は省略し、`truncated` などで知らせます。

<br/>

## 登録の解除

`registerMapLibreTools` の戻り値を使います。地図を `map.remove()` で消したときは、自動で解除されます。

```js
const registration = await registerMapLibreTools(map, { maplibregl });
registration.registered; // 登録できたか（非対応のブラウザでは false）
registration.tools;      // 登録したツールの名前
registration.dispose();  // すべてのツールを解除し、プラグインが作ったマーカーとポップアップも消す
```

<br/>

## オプション

| オプション | 既定 | 説明 |
| --- | --- | --- |
| `readOnly` | `false` | `true` のとき取得系だけ登録します。グループの有効化より優先され、camera は `get_view` のみになります。 |
| `groups` | 全て有効 | `{ camera: false }` のようにグループ単位で無効化できます。 |
| `writableLayers` | `[]` | `set_layer` で変更を許可するレイヤーID。空なら `set_layer` 自体を登録しません。`publicLayers` にも含まれるレイヤーでは、`attributeAllowlist` で許可した属性だけを絞り込みに使えます。 |
| `publicLayers` | `[]` | 地物の列挙・検索・強調を許可するレイヤーID。空なら feature ツールを登録しません。 |
| `attributeAllowlist` | `{}` | レイヤーごとに返してよい属性名。`where` の条件キーにも同じ許可リストが適用され、未許可のキーでは一致しません。未設定のレイヤーでは属性を返しません。 |
| `allowGeometry` | `false` | geometry 返却をサイト側で許可します。AI側の `includeGeometry: true` と両方が必要です。 |
| `openFeaturePopup` | なし | 地物に対応するサイト自身のポップアップを開く関数。描画中の地物を引数に受け取り、開けないときは `false` を返します。渡した場合だけ `open_feature_popup` を登録します。 |
| `maxResponseBytes` | `65536` | feature 応答JSON全体の UTF-8 バイト上限。最大 `262144`（256 KiB）です。 |
| `prefix` | `'maplibre'` | ツール名の接頭辞。 |
| `maplibregl` | `globalThis.maplibregl` | `Marker` / `Popup` コンストラクタを持つオブジェクト。取得できない場合、marker / popup ツールは登録しません。 |
| `context` | `document.modelContext` | テストや別実装向けの注入ポイントです。 |

<br/>

## 安全のための制限
- 地物のデータを見せるのは、許可したレイヤーと属性だけです。geometryも、許可しない限り返しません。ただし、レイヤーの一覧と設定（ID、ソース名、表示状態、絞り込みの条件）は、許可していないレイヤーの分も見えます。見せたくない場合は `groups: { layer: false }` を指定します。  
- 変更できるのは、許可したレイヤーの表示・非表示と絞り込みだけです。サイト側があとから変えた値は、上書きしません。変更を再び許可するときは、サイトのコードで `registration.reallowLayerItem(layerId, item)` を呼びます。  
- 操作できるマーカーとポップアップは、プラグインが作ったものだけです（それぞれ最大50個）。  
- 文字はHTMLとして解釈しません。マーカーの色は決まった7色から選びます。  
- ポップアップを開くツールで、AIエージェントが指定できるのはレイヤーと地物のIDだけです。表示する内容はサイトが決めます。  

<br/>

## 確認した範囲と制限

- MapLibre GL JS 6.23.0 と Chrome 159 で、ツールの登録、移動、ピンの検索、ポップアップの表示を確認しました。
- ChatGPTデスクトップアプリ内のブラウザで、ChatGPTが移動・検索・ポップアップのツールを使えることを確認しました。
- それ以外のツール、MapLibre GL JSのほかのバージョン、ほかのAIエージェントでは、十分に確認していません。
- データソースの操作、レイヤーの追加と削除、スタイルの変更、経路検索、地名検索には対応していません。

<br/>

## 参考

- [WebMCP | Chrome for Developers](https://developer.chrome.com/docs/ai/webmcp)
- [MapLibre GL JS Map API](https://maplibre.org/maplibre-gl-js/docs/API/classes/Map/)

<br/>

## ライセンスについて
- ソースコード: [MIT](LICENSE)  

<br/>

## 使用しているデータの出典
- サンプルの背景地図: [OpenStreetMap Japan](https://tile.openstreetmap.jp/) のタイルを使用

<br/>

## 更新履歴
|更新日|更新内容|
|:---|:---|
|2026/12/24|初版公開|
