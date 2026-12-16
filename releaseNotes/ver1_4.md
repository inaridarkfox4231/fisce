# ver 1.4  

## 1.4.0  
　カメラとライトが用意しやすくなったり、色んな更新があるんですが、最大の目玉はfoxGeometryToolsです。  
　長すぎて入れると長くなってしまうのでとりあえず別枠にしました。更新もそっちでおこなっていきます。  
　ここではそれ以外の内容について色々と説明したいと思います。  
　内容的にはジオメトリ関連を使いやすくするための仕様改善、カメラヘルパーの導入などですね。  

### coulour255, coulour3_255の導入  
coulourとcoulour3の値が0～255の整数になるバージョン。255倍してroundを取るだけの単純な処理。  
### Vecta.setの2D対応  
Vecta.setの引数が長さ2の配列の場合に第3成分が未定義になってしまうバグを修正。0が入るようにする。  
### CameraControllerクラスにgetCamera()  
CameraControllerは仕様変更で複数のカメラを扱えるようにする計画が、無くは無かったけど、CameraSystemManagerができたので正式に廃止。  
そこで管理する唯一のカメラを返す関数としてgetCameraを正式に実装。  
### InteractionクラスにgetCanvas()  
Interactionクラスはキャンバスを取得できなかったが、取得できるように仕様変更した。  
### CameraSystemのgetCamをgetCameraに名称変更  
おそらく使われなかったと思うが、getCamは中途半端だろう。getCameraに変更。  
### CameraSystemのeasySettingを廃止  
場合分けがパニックになるほど複雑で、残しておくとバグの温床になりかねないeasySettingを正式に廃止。そもそもこれは開発用で、供用すべきでなかった。  
利用にはcvs,cam,ccを用意することになる...が、ccを指定する場合cvsとcamはccから取るため、CameraControllerを用いるなら、ccのみでよい。  
### CameraSystemにcreateCameraとcreateControllerを導入  
CameraSystemからcamとccを作れるようにしました。createCameraはtype:'perse/ortho'で残りのパラメータは一緒。  
createControllerも一緒。  
### Render3Dの第二引数からcameraSystemを分離  
必須だし、いちいち「cameraSystem」って書くのが面倒なのでやめた。第二で確定引数。それで必要なのはカメラなのでカメラでOKにする。  
cameraSystemやcameraControllerも指定できるが、そこからカメラを取得する。後は全部同じ。保持するのはカメラだけ。カメラだけが必要。  
### Render3Dにcreateを導入  
内容は通常のコンストラクトと同じ。一気にbuildに行きたい場合。
### CameraControllerの第二引数のエラー処理  
無駄な{}を省いたが、これによるバグだと気づかないとデバッグで不便なのでエラー処理を追加。  

### LightRender3DにsetLightを導入  
setLightは第一引数のライトの種類に応じて第二引数のlocationにライトを入れてくれる処理です。  
なお第一引数を配列にし[{light:l0, location:0}, ...]とかするとまとめてぶちこめる。  
### Render3D.createToolsを導入  
createToolsはカメラ、コントローラー、ライトをまとめて生成できる。@camera,@standard,@pbrに分かれている。
カメラ：name, eye, center,top, fov, aspect, near, far. <perse>と<ortho>で指定。  
コントローラー：name, canvas, cameraName, rotationMode, topAxis. <controller>で指定。  
コントローラーには色んなオプションがあるがそういうのが欲しい場合は別途用意すればよく、柔軟に対応できる。  
ライト：directionalLightはname,direction,diffuseColor,specularColor,specularPowerなどなど。  
spotLightはposition,directionで指定する。まあいろいろ、いろいろ。  
戻り値はcameraとstandard,pbrで、それらに名前で指定したカメラやライトが入ってるので、  
```js
const tools = StandardLightRender3D.createTools(`
  @camera
    // perse/orthoでタイプを指定
    // 名前、eye,center,top,fov,aspect,near,far
    <perse> cam [0,0,6] [0,0,0] [0,1,0] 1 1 0.01 100;
    // 名前、canvas, カメラ名, 回転モード、topAxis
    <controller> cc cvs cam free [0,1,0]
  @standard
    <directional>
      // standardとpbrで違うが、standardの場合は名前、direcion,diffuseColor,specularColor,specularPowerです
      l [0,0,1] [0.25,0.5,1] [0.5,0.5,0.5] 40;
`, {cvs});
// camera,standard,pbrにそれぞれのオブジェクトが入っているので取り出します。
const {cam, cc} = tools.camera;
const {l} = tools.standard;
```
こんな感じで取り出す。  
### transform系のsnipetから「~N」を排除  
Nだけ変える場面がおそらく無いので、排除。  
### codeSnipetsのrotationMatrixをカット  
まあ使わんだろう。  
### codeSnipetsのimport禁止  
この後紹介するcodeLibraryもimport禁止。  
### codeSnipetsのtransformからローカル用の簡易関数を排除  
なんか色々あったと思うが、カットします。  
### transform系のsnipetを切り売り方式に変更  
今までは#snipet scaleとかするだけで使いもしない関数がじゃらじゃらと導入されたが、それを廃止。  
今後はscale,rotation,translation,rotationQのget,set,local,global,apply合計20通りを個別に指定する。  
心配せずともオーバーロードはすべて導入される。  
個別が可能になったのはlibという、複数の宣言があっても1箇所しか翻訳されない特殊な宣言を用いている。  
### CameraHelperを導入  
new CameraHelper(gl,cam)で作れるが、CameraSystemでglとhelper:true(default:false)を指定すると勝手に作ってくれる。  
updateでカメラの状態に応じて変更される。displayは内容的にはlines命令の線描画で、線の色はプログラムで自由に変更できる。  
csの場合、getCameraでCameraSystemからhelperを取得しdisplayで描画できる。csのupdateでhelperは自動的に更新される。  
なのでcsだと便利だが、個別にも運用可能なのが強い。  
NoLightRender3Dを想定している。デフォルトでは白色描画なので無修正で運用できる。  
### Render2Dなどにもcreateを導入  
内容はコンストラクタと一緒。  
### uniform型にSAMPLER_2D_SHADOWを導入  
uniformでこれを使おうとしたらエラーになった。SAMPLER_2D_SHADOWは特定の条件を満たす2Dのテクスチャを特定の方法で運用したい場合に便宜的に用いられる。  
つまりテクスチャの型ではなくあくまで「uniformの型」である。  
ついでに扱っていないuniform型が現れた場合のエラー処理を追加。こっぴどくハメられたのでもう懲りた。  
### glEnum, glTypedArray関連の拡張及び仕様変更  
shadowやframebuffer関連のgl定数が足りなかったので追加。さらにリストにない場合は変な処理をせず素直に「知らん！！」って返すようにした。  
そうしないと新規追加できないですからね。  

### modifyShaderSourceをProgramWrapperの関数に格上げ  
たとえばsnipetなどは今まではカスタムシェーダー系の関数でしか使えなかったが、今後は生シェーダーでも扱える。  
当然頭の空白続きを弾く処理もやってくれるので、空行の後から#versionを始めてもエラーを食らわずに済む。ストレス無いって最高。  
### executeProProcessをfirstFormattizeに改名  
まあ使ってなかったと思うけれど。  
改行区切りの配列を返す。コメントアウトを消す。タブと全角スペースを半角で置き換える、頭とおしりの無駄な空行を消す、そのくらい。  
### separateWithCommaを供用  
内容は文字列を,で区切るものだがその際に[]内の半角スペースを排除する。また、[]内の,は対象外。そういう利点がある。  
### createProcessをfoxParseに導入  
オブジェクトと関数名のあとで列挙、これを並べることでプロセスを作って並べて実行する仕組みを作れる。  
executorで作用主を指定したり、commandで関数名を固定したりできる。両方指定すると同じ関数で引数列挙を並べるだけにできる。  
### Render3Dの3種すべてでvGlobalPositionのところを分割  
globalPositionとvGlobalPositionに分離。これによりポストプロセスでglobalPositionを使って遊んだりできる。  
具体的には他のカメラによるビュープロジェクションに使う。  
### QCameraにgetViewProjを導入  
内容的にはviewとprojをこの順で適用するもの。prohMatrix * viewMatrixの形。  
これをvertex shaderのpostProcessでglobalPositionのvec4化に当てるとNDCが出る。  
これのx,y座標を加工して4次元とし、textureProjに入れれば、射影テクスチャマッピングができる。  

### foxGeometryの導入  
ついに自動メッシュが実装。内容が膨大すぎるので、別途紹介する。  
### MT4のrotation系で引数が2個の場合に軸を0,0,1にする  
2次元対応。2次元で扱う際にいちいち0,0,1とするのが面倒なので。  
### MT4にscale,translation,rotation,rotationQを導入  
ローカル処理のエイリアス。Geometryの方でこれを使いたいので。  
### ライトのsetterから「set_」を排除  
今までは
```js
l0.set_diffuseColor = 'red';
```
とかしていたと思うが、今後は
```js
l0.diffuseColor = 'red';
```
などと書いてよい。  
### Render3Dの3種すべてで「defaultAttribute」のオプションを追加  
position:true,normal:trueがデフォルト。falseにすると、アトリビュートの宣言がカットされ、positionとnormalのmain冒頭の宣言がデフォルト指定になる。  
つまりこの場合、独自に何らかのアトリビュートを用意するかなんかして、positionとnormalの基準値を用意する必要がある。uvからメッシュ構築してもいい。自由。  
もちろんこの場合独自に宣言する必要があるため、layoutにおける省略は許されない。  
positionにvec4を使ったうえでxyzでposition, などとしてもよい。  
### addVAOとsetVAOLayoutでdictの列挙を可能に  
addVAOはname,layout,dictでいいし、setVAOLayoutもlayout,dict,targetでいい。  
### WBOWrapperのgetProperDataにおいて、Vecta,Quarternion,MT4などの指定が可能に  
それぞれ自動的にコンバートされる。この恩恵はVAOWrapperの構築時にも助かるもので、dataで行列配列を指定しても、自動的に数配列にコンバートされる。  
### RenderSystemのbuild関数で第一引数が文字列の場合、第二引数にprogram指定を置くことが可能に  
従来は文字列を置いて名前にすることしかできなかったが、第一引数が文字列（＝ソースレイアウト）の場合に限りprogramObjectとして解釈されるようにした。  
おそらくもっとも使うオプションなので、頻繁に使えるようにハードルを下げることにした。

### parseDataを改造してAを利用可能にした  
A コントロール点のx,y 終点のx,y 半径を指定。本来のA命令は高性能ではあるが複雑怪奇なので、arcToに準じた内容で実装することにした。  
### createFSSを導入  
点列から滑らかなクォータニオンの列、もしくは点の位置情報を加味したトランスフォーム(MT4)の列を返す。  
なおyUpである。つまり曲線の進行方向にyが向く。たとえばyUpのトーラスに使うと、曲線を囲むようにトーラスが並ぶ。  
### parseSVGを導入  
parseDataは名前が中途半端、2Dしか対応してないなどの理由で廃止予定。parseSVGで今後は置き換えていきます。  
基本的にはparseDataと同じだが、第一引数がdataになったのと、dimension:3で3次元の点列も出せるようになったのが違いです。  
その際、L命令で始点が前の点と被るバグを直しました。あっちもこっちも直すのは手間なので、parseDataはもう管理せず、parseSVGを更新していきます。  
いずれ...いずれですが、Contourクラスに統合され、個別のグローバル関数もメソッドとして定式化されます。それまでの移行処置です。  

更新は以上です。  

## 1.4.1  
1.4.0でみつかったいくつかのバグを修正。他、いくつかの機能追加。  

### roundCuboidのdetailsのデフォルトを[1,1,1,1]に変更  
まあ1でもいいだろうってわけです。1,1,1,1の場合、角ばった感じになりますね。  
### Attributeのtypeにbooleanを追加  
なおデフォルトはfalseとする。名前の通りbool値で、セットする際は自動的にBooleanで変換され、代入される。  
おそらくこの後紹介するsubCopyと組み合わせてknifeやbisectで使うんだろう。  
### Geometryのgetterとしてv,aを用意  
vは単純にthis.verticesを返す。いちいち「vertices」って書きたくないときに便利。  
aは単純にObject.keys(this.types)を返す。まあアトリビュートの一覧があると便利だろう。  
### Geometryのsetterであるf,lについてflat(Infinity)に変更  
結局引数が完全フラットしか取れないのでは、addIBOの劣化になってしまうんで、フラトンしてから整形する場合もOKにした。  
fは3, lは2と決まっているので、問題なく処理できる。  
### createToolsでpbrの取得をする際のtypoを修正
なんとstandardの方になってました。コピペしたから気付かなかった。つまり1.4.0ではcreateToolsでPBRが使えない。致命的...
### createWeightAnimationsにおけるVAOWrapper関連の処理の仕様変更を反映  
まあfalseって普通に書いてありましたね。pointerとenableが。それを直しました。  
### Quarternionが無いせいでcreateFSSが使えない問題を解消  
つまり1.4.0ではcreateFSSが使えないわけです。あーあ...仕様上、Quarternionを導入してれば使えるが、まあそういう問題ではない。　　
というわけでcreateFSSは（意外にも）Quarternionを明示的に使う最初の関数になった。
### GeometryクラスにsubCopyを導入  
どう使うかというと、アトリビュート名と値を指定してアトリビュートがその値の頂点、またそれらの頂点のみからなる部分IBOを全て選んでジオメトリを作る。  
なお値のデフォルトは「true」であるゆえ、アトリビュート名だけ指定してそれがtrueのやつだけ抜き出す、という使い方もできる。  
フィルター関数でもいいんだろうが、それとmodify組み合わせてフラグを付与した後は同じ処理なので、要らんだろうと。そういうわけです。  
どうせアトリビュートなんていつでも破棄すればいいんで。
### Render3Dの関数であるcreateToolsをRenderSystemに格上げ
根っこクラスの関数に格上げです。理由は2つ。まず2Dでもレイマーチングなどでカメラを使う機会があるということ。もうひとつは、今後これを機能拡張して、  
textureやframebufferを作れるようにしていきたいんですね。そのための下準備です。

以上です。さっさとパッチ適用して安心したいです。またバグが見つかったら更新します。

## 1.4.2
1.4.1で見つかった不具合の改善、新しい関数（MT4のHingeとか）の導入、いくつかの機能の廃止（シェーダーの追記機能など）。

### Geometry3DにlocalTransform,globalTransformを実装  
たとえばGeometryBuilderのaddでこれを使っています。内容的には与えられた行列を右から左から掛けるものです。地味に無かったので。  
### PBRのシェーダーソースからPI,PI2を排除  
まあPI2なんでTAUと被らないんですがついでに。PIとPI2. 極力余計な定数を外部的に用意したくないので。  
### Geometry3D以降のcreateVAOで引数がglのみの場合の挙動を実装  
具体的には
```js
geom.createVAO(gl, `<vbo> p 3; n 3; \n <ibo> f;`,`<pointer> 0 p; 1 n; \n <ibo> f;`);
```
が実現する用に省略されます。まあテスト用に出したいだけの場合、これでいいじゃないかというわけです。粒度が欲しい場合に書き換えればいいというわけ。  
### Hingeの導入  
新しいトランスフォームです。とはいっても回転と平行移動の組み合わせです。  
回転とスケールはいずれも原点中心（globalの場合はglobal原点、localの場合はlocal座標系の原点）なんですが、それをいじれるんです。それだけですが、極めて有用です。  
localHinge,globalHinge,hinge(=localHinge,エイリアス)の3種が導入されます。位置と回転を指定します。つまり引数は2個です。  
位置はベクトルや配列で、回転は引数を配列形式で用意します（[0,0,1,Math.PI/2]とかそんな感じ）。そうすると位置の周りに回転します。  
localHingeは主に折り畳みアニメーションとかで活躍します。いちいち位置を指定するのが事実上困難だからです。  
globalHingeはサイコロなど、立体の回転で使います。座標系がコロコロ変わるためローカルでは位置を特定できないからです。  
なおcodeSnipetsにもHinge系を一通り用意しました。オーバーロードはvec3,vec3,floatとfloat7つ連続の2種類だけです。  
### MT4にlerpを実装  
活用事例があったので、一応。線形補間です。差が短い場合はlerpも有用だろうと。まあskinMeshでもやってるからね。  
### cone,hemiSphere,Cylinderにradiusを導入  
あった方が楽なので。たとえばCylinderで頭のcapの大きさの比率を変えずに伸び縮みすることすら困難なので導入しました。  
radiusとheightで大体色々表現できますね。  
### WBOWrapperのgetProperDataの配列ではない場合の挙動  
たとえばベクトルや行列の場合、それのみの長さ1の配列として扱われます。ピンポイントで変えたい場合にいちいち[]で囲む必要がなくなります。  
### glEnumにテクスチャ関連のエイリアスを追加  
2d,cube,2d_array,3dとmirror,clampですね。外堀から埋めていきます。  
### parseLinkDescriptionをfoxParseに導入  
たとえば1-2-[3,4]-5から[[1,2],[2,3],[2,4],[3,4],[3,5],[4,5]]を作る。なお重複のテストとかは一切なし。単純に構築するだけ。  
### TransformTreeとWeightedVerticesの廃止  
廃止。代わりに新しいTransformTreeを導入。  
### 新しいTransformTree  
base,local,global. baseは個々のtransformの初期位相。localはbaseから変形して個別にtransformを形成する。globalはその時点での全体のtransform.  
computeGlobalで梯子的に走査して全て構築できる。基本的にはHingeアニメーションとかで使う。  
buildではcountと<transform>と<link>を指定する。<transform>では数字と種類(t/r/s)と引数。そうしてTransformTreeの配列が返る。あとはよしなに。  
### parseDesignDescriptionからpathとflagを廃止  
使わないし、変な機能があると拡張の妨げになる。一応macroをオプションとして導入。これはdictの逆で、パース前に置き換えを実行する。  
一応TransformTreeで導入してある。  
### parseSVGを導入。従来のparseDataは廃止  
今後はparseSVGを使う。第一引数がデータ。  
### GridSpaceを導入  
2D/3Dのグリッド空間管理システム。不備がまだ多いが最低限の機能を果たすように用意した。buildではオフセットと簡易マップ、6bitまでのアイコン配置が使える。  
0~9,A~Z,a~z,!,?の64種類。getとsetで取得、更新。hasであるかどうか調べられる。removeで排除、など。  
### saveObjをGeometry3Dに導入  
nameが第一引数、第二引数はオプションで、uv:trueとするとuvを考慮する。  
### Sphereのdetailの2番目の下限を2に変更  
正八面体が作れないので。  

今回の更新は以上です。なおフレームバッファまで行ったら、それ以降の更新は行わない予定です。  

## 1.4.3
1.4.2で導入したGridSpaceの使い勝手の改善、いくつかの新しい機能。

### GridSpaceをfoxApplicationsに移動　　
　Vectaを使いたいので場所を移動した。  
### GridSpaceにentriesを追加  
　内容的には長さ2の配列の配列。つまり通常のentriesだが、キーは長さ3の配列、つまり座標配列である。なので使いやすい。  
### GridSpaceにmoduloを追加  
　長さ3の配列。setModuloで決めてもいいが、buildでmodulo:[2,3,4]とかそういう感じでも決められる。要するにループする。  
　正の数でも負の数でも0～m-1にクランプされる。hasやgetであってもクランプした値で判定される。  
　0の場合はモジュロを取らない。つまり座標によってループしたりしなかったりにできる。xはループしないけどyはループする、とかできる。  
　足りない部分は0埋め。  
### GridSpaceのbuildのオプションを移動  
　buildの第二引数をoptionsにした。破壊的変更。offset,modulo,yAlignを決める。offsetは長さ3の配列で決める。  
　足りない部分は0埋め。moduloはさっき説明した通り。yAlignはデフォルトはbottomでyが下から上だが、topにすると上から下になる。  
　2Dの場合はそっちの方がいいかもしれない。  
### GridSpaceのVecta対応  
　setする場合もgetする場合もVectaでもOKにした。removeもそう。しかしVectaの配列には対応してないです。  
　単純に対応ミスです。次のバージョンでは対応しています。  
　理由は配列を取る方がVectaのコピーを取るよりローコスト、つまり配列の場合はそういう使い方が多いだろうということ。  
　たとえば同じVectaを値を変えてその都度arrayを取るような方法で実現できるため、すべてVectaであるとして扱う場合はあまりなさそうだと。  
　でもあった方がいいので次のバージョンでは使えます。  
### RandomSystemの関数にrandomProbを追加  
　引数は2つの配列。candidatesとprobs. probsの対応する候補が該当する数の大きさの割合で選ばれる。  
　たとえば[a,b,c],[4,4,2]なら4:4:2で選ばれる。0を置くと選ばれないなど、柔軟に対応できる。  
### CameraControllerのパラメータにnoRotationを追加  
　フラグ。false/true. trueにすると回転は実行されず、回転の操作で平行移動する。ダブルスワイプや右クリックの処理は存在しない形になる。  
　2Dへの応用で必要かもしれないので。  

## 1.4.4
テクスチャ、フレームバッファの導入。ジオメトリ関連の追加メソッド（分割など）。  

### GridSpaceのVecta配列対応  
GridSpaceでset,removeの際にVectaの配列でもOKにした。前回の対応ミス。  
### domUtilsにShetchRunnerを導入  
まあ特に今のところできることは無いが...sketchにfireをかますといつものドムコンをやってくれる。  
またrunでloopFunctionをループ実行してくれる。getterのlooperでルーパーが取得できるので、それ使っていろいろやったりできる。  
### parseCmdToTextのCの処理のバグを修正  
parseCmdToTextはCの解釈がQと同じになっており、バグです。修正しました。  
文字のパスって普通MLQZなんですよ。Cが入ってるのは稀で...ごめんなさい。  
### GeometryにaddVertexを追加  
頂点追加関数。引数が無い場合は同じattribute setの頂点が単純に増えるだけ。  
オブジェクトで指定することも可能。一度に1つだけ追加できる。  
### Attributeの初期化でcolor系を白で初期化  
空配列はあり得ないだろうということで、白色にした。color3,color4,color3_255,color4_255の4種類。  
### MT3にlerpを実装  
MT3にもlerpを追加。MT4と同じもので、線形補間。  
### VertexとAttributeにlerpを導入  
getLerpedAttributeValueは2つのアトリビュートと割合から補間されたアトリビュートの「値」を計算して返す。  
getLerpedVertexValuesは2つのVertexの共通のアトリビュート（名前、型共に一致）に対して補間値を計算し、バリューの一覧のオブジェクトを返す。  
それぞれアトリビュートやVertexを返す形になってないのは結局必要なのが「それ」であってアトリビュートやVertexそのものではないため。  
### cut, knife, bisectをGeometry3Dに導入  
cutだが、元のジオメトリを点と平面で区切って、追加頂点を付与して、色々付与したものを作る。  
頂点の追加はIBOに基づいて行われる。辺の場合も、面の場合もそう。2か3だが。  
knifeは切れ目を入れてIBOもそれに応じて分割する。ジオメトリとしてはそのままである。  
bisectは配列の形で2つのジオメトリを出力する。法線方向と、逆方向。  
### Geometry3DにshowPositionsとshowNormalsを導入
それぞれpの一覧とnの一覧を出力するもの。  
### triangulateのoddのエイリアスにevenoddを追加  
まあ2Dだとevenoddだからなぁ。そういうわけでevenoddって書いちゃってもOKにすることになった。  
### Geometry3DにtessPlaneとtessBoardを導入  
第一引数はcontoursで、第二引数はオプションで、今のところruleとthicknessだけ。planeはruleだけ。さしあたりそれだけ。  
boardは厚みがある。側面は別メッシュで法線を取ってある。
### cube_pxなどのエイリアスにpxなどを追加  
cubeTextureでターゲット指定する際のcube_px,cube_nx,...などをpx,nx,...でも可とするエイリアスの追加。  
今回はこのように非破壊的な拡張変更が多いですね。  
### TextureWrapper系を実装  
Texture2DWrapper, TextureCubeWrapper, Texture2DArrayWrapper, Texture3DWrapperを導入。ついでにSamplerWrapper.  
サンプラーはサンプラで管理するのでそれについての機能は用意されていないです。  
SamplerWrapperを用意しないことで描画しても特にエラーが出ないんですがじきに慣れると思うので特に対策はしてません。  
いずれも作る際の引数はglとフォーマットタイプだけ。  
initですが、2Dの場合はソース指定できるんですが、それ以外はnull固定にしています。複数だとまとめて指定するのが面倒なのでそこはupdateで。  
initの引数はindexと、params. その内容はwidth,height,2Dの場合はsrc,premul,alignmentで3Dと2DArrayはdepthとかそんな感じ。  
updateの引数はindex,src,あとはおそらくpremulとalignmentしか使わないかも。  
alignmentは4バイト単位で採取するのを1,2,8にしたい場合に使う。  
SamplerWrapperはセッターでfilter,wrap,compareを指定する。  
generateMipmapでミップマップが作成される。これはそのときのテクスチャの内容に対して作成されるのでinitやupdateの後で実行しなければならない。   
filterのminでlinear_mipmap_linearすると適用される。  
### FramebufferWrapperを導入  
bind,unbind,attachTexture,attachRenderbufferがある。  
### VAOWrapper.createを引数列挙で実行可能にする
gl, count, layout, dictで作れるようにした。  

今回の更新は以上です。textureとfboに関してはいずれ、createToolsで作れるようにできればと思います。できるのか？  
まあいちいちなんとかWrapperって書くのめんどうなので、いずれそうなると思う。  

## 1.4.5  
前回の更新のちょっとしたバグの修正、createTextureTools, blendSnipet.  
### RenderSystemにcreateTextureToolsを追加  
第一引数はglでそれ以降は似たような感じ。layoutとdictで作る。  
texturesとsamplers.  
texturesはtexture,init,updateでtextureがまず名前、型、フォーマットタイプ。initは名前、index, あとはソース、配列形式で幅、premulとか。  
updateはlayerのみ用意。cubeや2d_arrayの場合にソースをハメるのに使える。ただこっちでハメなくてもいい場合は使わない。  
samplersはsampler,filter,wrap,compare,bindで、ここでバインドしちゃえば外に出す必要も無かったりする。  
もちろん出してもいいが。{texture,sampler}という形になり、ここから取る。  
### foxTessのimportをfoxApplicationsからfoxGeometryToolsに移動  
バグです。なので1.4.4ではtessPlaneとtessBoardが使えない。なんてこった。  
### setMatricesのoptionにtransform,dictを追加  
記述方法はGeometry3Dと同じです。resetが必要な場合は別途指示します。  
### blendSnipetを一通り用意  
multiplyとかscreenなど。クリッピングを0,1,2で指定できる。  
注意点としては、RGBについては乗算前であることが前提のため、テクスチャから採取したrgbaの場合はrgbをaで割る処理が必須になる。  
場合によってはrgbをaで割った後でさらに0～1でclampしないといけない場合もある。
表現などでアルファを別途決める場合にはそのように決めたアルファとRGB値だけで足りる（円から外を滑らかに透明にする場合など）。  
面倒なので、createBlendColorの中にfitという関数を用意した。fit(tex)を使えば問題なく処理できる。  
イメージ：add(fit(tex0), fit(tex1), 0); screen(color, fit(tex1)); など...
計算結果としてのvec4は乗算済みの内容なので、通常のone,one_minus_src_alphaの場合であれば、そのまま出力すれば足りる。  
createBlendColorはすべてのブレンドスニペットに含まれているので、常に使用可能...
なおscreen3とかmultiply3でRGB版です。

ちょっとまずいことになったので後で修正しますが、取り急ぎ使えることは使えます。

## 1.4.6
前回のblendSnipetで使い勝手の悪い部分があったので修正、新しいRenderSystemとしてRenderFilterの導入、など。

### blendSnipetで3が付いてるのを排除してoverloadに変更  
たとえばscreen3(rgb0, rgb1)とかやってたと思うんですが、やめました。普通にscreenです。  
知識不足で、引数リストさえ異なるのであればオーバーロードは可能なのでした。ごめんね。  
ついでにvec4バージョンで最後の0,1,2を除くバージョンも用意しました。無い場合は0になります（通常ブレンド）。  
使用上の注意  
vec3バージョンはあくまで不透明用です。不透明でいちいち1を追加するのが面倒な場合のための式なので、アルファが絡む場合には基本使えないです。  
もし使う場合、乗算済みのrgbをそのまま用いて、それが無い所は不透明の黒とみなしてブレンドすることになります。  
次に、vec4バージョンは乗算「無し」のrgbaを想定した式になっています。そのためfitでaを取り除く処理が必要です。  
結果の方は乗算済みなので、そのまま出力できますが、さらにブレンドする場合にはまたfitでaを除く必要があります。  
自由に色や透明度を決める場合は、自由に色を決めて、アルファをなんらかのグラデーションで用意して、別々でvec4として扱えばいいですね。  

### isampler2Dやusampler2Dなどのuniform型を追加  
いわゆるred_integerなどの整数値テクスチャを用いる場合、uniform型はisamplerやusamplerを用います。  
これを使うことで取得値がintやuintになります。なおfboに整数テクスチャをセットしてintやuintの出力で描画することもできます。  
なおprecision必須で、たとえばint32で扱う場合はhighを指定します。  

### FilterShaderとRenderFilterを導入  
Render2Dの変種だが、texture -> textureのレンダリングに特化している。
leftDown固定で、fsの方はiuv,idx,idyが存在し、texelFetchでピンポイントで隣接セルを参照できる。  
ただしshaderOptionでwidth,heightをセットするfboに合わせた場合。そうではなく自由に決めることもできる。  
それにはvec2のuSizeに数を入れてivec2(uv*uSize)とすればiuvを適切に上書きできる。  
同じセルを簡単に参照できるので、float texture swapにも使える。  

### MCSに新たにspline, scribbleLine, scribbleFillを追加  
MCSに新しい仲間が！splineはいわゆるスプライン曲線。複数の点を与えた時にそれらを滑らかにつなげる。  
閉曲線でも可能だが、始点と終点は重複できないので注意してね。重複しなければ滑らかなおにぎりができる。  
scribbleLineは雑に描いたような線ができる。なおアルゴリズムだが、mikuさんのこれを参考にしている：

https://zenn.dev/baroqueengine/articles/d0f0c4fd7ac41b

scribbleFillはcontoursに対して塗りつぶしを実行する。evenoddFillではあるが、nonzeroができないわけではなくて、  
たとえばlibtessとか使ってevenoddに落とせば可能。  

### Path2DWrapperとContext2DWrapperを導入  
待望の2Dcontextのラッパを用意しました。これ迷ったんですが、さすがに面倒になってきたので。  
とはいえ従来のメソッドでは2Dのcontextをそのまま使うものもあるので、そういうのも移植すればいいんだろうが、  
めんどうなのでしない。  
そもそもこれはコンテキストを生で使う場合の処理の簡易化のためのものですから、住み分けはできています。  
なのでこっちだけ使うか、あるいは併用するか、です。もちろん従来のコンテキストだけで完結する場合は特に要らないですね。  
Path2DWrapperも一応コンテキストで初期化する形なので、これ単体でも使えますが、Context2DWrapperにパスの保存機能があるので、  
それを使ってもいいですね。  
fillPathとstrokePathを追加しました。パスとルールを指定。パスダイレクトで描画するので、カレントパスに関わらずに描画を実行できる。  
blendでglobalCompositeOperationを決められる。まあ面倒だから。そういう面倒を解消するのが目的ゆえ、完全に互換することは目指してない。  
そもそも不可能だし。p5はそれやってるけど、ないわ。まずありえないのが二重管理。これ。  
コンテキストに行列を付随させるのは考えたけれど、やめた。面倒にしかならない。  
というわけでこの形になりました。おいおいバグとか見つかると思うんで、ちょっとずつやっていきます。  
lgとrgでそれぞれcreateLinearGradientとcreateRadialGradientのWrapperで、stopとかはダイレクトに指定できます。

もうすぐこの開発終わりですね。  

## 1.4.7
前回の新機能の不具合の修正、及びフィルター処理などの新機能の追加。あるいは細かいバグ対応など。  

### FilterShaderでtexelFetchを想定していたのを取りやめ  
iuv,idx,idyでtexelFetch想定で取得しようとしていました。これを廃止。  
それで、dx,dyなどで取得するようにしました。uvもそのまま。作る際にサイズを指定することもできるが、uniformが一般的。  
uSizeでsetUniformで長さ2の配列で指定する。  
compressionの場合は、0.5/uSizeを引くととびとびでアクセスできる。  
理由はtexelFetchだとテクスチャのフィルターやラップが機能しないため。  

### splineのoptionにroughLengthとroughFactorを追加  
roughLength=0だが、これを大きくすると、その範囲で雑に点を取り、雑な線になる。いわゆるscribbleCurveみたいなことをするための機能。  

### Texture2DWrapperのinitにHTMLImageElementを追加  
非対応でした。ゆえにロード画像が使えませんでした。困るなぁ。  

### FilterRendererをfoxApplicationsに導入  
いわゆるフィルター処理。作る際にサイズを指定し、そのサイズで色々実行する。ソースとデストは個別にサイズを決められる。  
srcSize(w,h)とかdstSize(w,h)である。grayやinvertがある。texturesに長さ2や3のテクスチャの配列（blurの場合は3）を指定する。  
2つ目の引数はoptionでtextureを使う際のindex（デフォルトは0）とかthresholdのパラメータなどを決める。  
仕様の都合上、blurにおいてはsrcもdstも同じサイズであることが要求される。  
buildでカスタムフィルターを用意し、applyFilterで手動実行したりできる。  
blendについては基本的にオフで実行することが想定されているので完全上書きですね。  
いずれコールバックも用意するかもしれないが、今のところはtextureの中身を上書きする関数という位置付けです。  
もし要望があれば応じます。  

### Context2DWrapperにcircle, squareを追加  
arcの半径までのバージョンで円、rectの横幅までのバージョンでsquareを追加。  

### Context2DWrapperにcreatePattern, applyPatternTransformを追加  
createPatternではimgとリピートを決める（repeatデフォルト）。applyPatternTransformはパターンとtransformを引数に取る。  
transformは配列でもいいしMT3でもいいしプロセス記述でもいい。  

### Context2DWrapperにdrawImageを追加  
imgの他、optionでsrcとdstを配列で指定する。それぞれのデフォルトは0,0,img.width,img.heightである。  

### createTextureToolsにrenderbuffersとframebuffersを追加  
renderbuffers: renderbufferのみ。internalFormat,width,heightまとめて決めちゃう。  
framebuffers: framebuffer, attachRenderbuffer, attachTexture, attachTextureLayerの4つ。  
つまりレンダーバッファのアタッチまでくらいなら文字列で完結させられる。  

### showInfoLogDetailにおけるエラー行表示のバグを解消  
なんと、modify前のソースを送ってたんですね...そのせいでエラー行が適切に表示されなかった。  
うすうす勘づいてはいたんだけど...  
これで安心ですね。  

### EasyConsoleのいくつかの変更  
backgroundColorに文字列を許した。leftもrightも同じ色になる。  
noConfig. これを指定すると左上のconfigが消える。  
switchActiveState. これによりactive状態を切り替えられる。コピペする際は止めないといけない。そんなところ。  

今回は以上です。

## 1.4.8  
いくつかのバグの修正、新しいrandom関数の追加（円盤とか球）。  

### Context2DWrapperでオフスクリーンのコンテキストが未対応だったのを修正  
オフスクリーンキャンバスは対応してたんですが、コンテキストが別クラスなのを忘れてて、コンテキスト単体ではラッパを作れません。  
それを修正しました。  

### Context2DWrapperにclearRectを追加  
内容は一緒。戻り値がthisだとchainで書けるのでそこは常に利点なんよな。  

### RandomSystemに円、球の分布を追加  
randomCircle（円周上、半径のみ指定）、randomDisc（円盤内、半径とファクター）、  
randomSphere（球面上、半径のみ指定）、randomBall（球内、半径とファクター）。  
factorは1がデフォルトで、1より大きいと中心に寄り、1より小さいと外側に寄る。  

### TEXTURE_TOOL_DESIGNでindexがなぜか'0'になってたのを0に修正  
文字列じゃねーだろってわけで。ただ直接の影響は無かったです。  

### textToContoursで半角スペースの扱いが雑だったのを修正  
実は1.2.3のときに変更した影響で、textToContoursは1.2.3以降、スペースの入った文字列を変換できなかった。  
理由だが、1.2.3の変更でparseCmdToTextにおいて思考停止で'Z'を後ろに付与していたのをやめて内部でZを付与するようにしたのね。  
それにより、スペース記号が来た場合の処理が「'Z'を返す」になってたのが、何にも返らなくなった。空文字。まあ当然だが。  
それに対してtextToContoursで「'Z'単独の場合はcontinue」とかいう雑な処理をしてたのね。それで事なきを得ていたんだよね。  
だからバグっちゃったっていう、アホみたいな経緯。  
そもそもスペース記号の場合は処理をしなければいいので、そういう風に修正しました。  

今回はこれで以上となります。
