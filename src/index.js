/**
 * fisce.js<br>
 * npm github test.<br>
 * GitHub repository: {@link https://github.com/inaridarkfox4231/fisce}
 * @module fisce
 * @copyright 2026
 * @author fisce
 * @license ISC
 * @version 1.4.6
 */

(function (global, factory) {
  typeof exports === "object" && typeof module !== "undefined"
    ? factory(exports)
    : typeof define === "function" && define.amd
    ? define(["exports"], factory)
    : ((global = global || self), factory((global.fisce = {})));
})(this, function (exports) {
  "use strict";

  /*
    今後の移植予定
    FisceToyBoxのスライス処理。tessはlibtessでやるのですべて無視。

    板ポリ芸やライティング、shaderの改変機構、テクスチャ関連、VAO関連
    1.1.0～1.1.15
    Tessellation関連を追加。0と1はバグってるので使うなら2以降で。最新は15.
    1.2.0～
    Sequencer関連が落ち着いたのでマイナー更新。
    時計関連はClockだけ残して後は削除。
    1.3.0～
    createShaderProgramとuniformXを廃止、VAOWrapperの導入
    カスタムシェーダー
    もちろん直書きも従来通り可能。ProgramWrapperの使用により、uniformのセットがめっちゃ楽になったよ。
    writeやbuildなどによりシェーダーカスタマイズが楽になった
    1.4.0～
    foxGeometryToolsの導入。あらゆるジオメトリを楽々作成。vao作るのも簡単。
  */

  // ------------------------------------------------------------------------------------------------------------------------------------------ //
  // パーサー。基本的に内部でしか使わないが、供用も出来るようにしておく。
  // parseDesignDescription
  // parseVariable;
  // いずれいろんなパーサーが増えるといいですね。parseVariableは使いまわしが効くと思う．
  const foxParse = (function(){
    const parser = {};

    // コメントなどをカットする。タブを半角スペースにしたりする。最終的に改行で区切り、配列を出力する。
    // 最初のフォーマッタイズであり、あらゆるパースプロセスの基本となる。
    function firstFormattize(code = ""){
      let result = code;
      // 全角スペースがあったら半角スペースにする
      result = result.replaceAll("　", " ");
      // タブがあったら半角スペース2つ分にする
      result = result.replaceAll(/\t/g, "  ");
      // まず改行記号をエスケープ変換して一行にする
      result = result.replaceAll("\n", "\\n");
      // スターコメントの中身を排除する
      result = result.replaceAll(/(?<=\/\*).*?(?=\*\/)/g, "");
      // 無意味な改行を追加し、行コメント記号から改行エスケープまでの部分を排除する。
      result = result.concat("\\n").replaceAll(/(?<=\/\/).*?(?=\\n)/g, "");
      // セミコロンは残す
      // コメント記号の残骸を削除。半角スペースは残す。
      result = result.replaceAll(/\/\*\*\//g,"").replaceAll(/\/\//g,"");
      // おわり。
      // \\nでsplitして配列を返す。空行を弾く仕様だったが、別に不要なのでやめよう。
      // 好きにスペースを空けたいときに不便だろう。
      const array = result.split("\\n");
      // 冒頭と末尾の空行の連続を排除
      for(let i=array.length-1; i>=0; i--){
        if(array[i].trim().length > 0) break;
        array.splice(i, 1);
      }
      array.reverse();
      for(let i=array.length-1; i>=0; i--){
        if(array[i].trim().length > 0) break;
        array.splice(i, 1);
      }
      array.reverse();
      // 出力
      return array;
    }

    /*
      designの記述方法
      design = {layout:{}, flagDefinition:{}}
      layout:{ category0:{ tag0:{}, tag1:{}, ... }, category1:{ tag0:{}, ... } }
      tagには2種類。type:'enum'は列挙する。keysとvaluesでデフォルトを用意する。
      keys:['key0','key1','key2'],values:[0,1,2]
      とするとデフォルトが{key0:0,key1:1,key2:2}となり、半角スペース区切りで並べると左から順に上書きされる。
      なお、,で区切ってkey2:999とかするとピンポイントでプロパティをいじれる。いじる順は並べる順で順に上書き。
      要するに全部プロパティごとに指定もできるし、列挙でまとめて、もできる。
      たとえばshaderのuniformとかの場合普通に宣言するように「type,name」なので列挙の方が楽な場合もあるわけ。
      type:'text'はテキスト記述。自動左詰めされる。「# ～～～」はコメント形式「// ～～～」になる。
      dict機能
      dict:{a:[0,1,2],b:'usagi'}とかあると列挙定義のaやbがこれになる。なおaやbそのままで提示したい場合は'a'とか'b'と書けば文字列扱いになる。

      記述方法の例
      @category0
      <tag0>
      0 1 2; // セミコロンで記述
      <tag1>
      今日はとてもいい天気 # うそこけ！
      @category1
      <tag2> float vVal; // 列挙のタグは同じ行の記述が可能

      使い方
      const result = parseDesignDescription(code, design = {layout:{}}, options = {dict:{}})
    */

    // layout[currentCategory][currentTag]にtype(enum/text),keys,valuesが入ってる。
    // enumの場合はkeysとvaluesが入っているがtextの場合は入ってないです。
    // macroを追加。内容は逐次replaceAllで置き換えるだけ。
    // macroは何でもありなので、変な記述をするとバグる。注意。dictと違い先に適用する。
    function parseDesignDescription(code = "", design = {}, options = {}){
      const {layout = {}} = design;
      const {dict = {}, macro = {}} = options;

      const result = {};

      // 名前の採取
      const categoryNames = Object.keys(layout);
      const tagNames = {};
      for(const category of categoryNames){
        tagNames[category] = Object.keys(layout[category]);
        result[category] = {};
      }
      // 一行ずつ見ていく
      let currentCategory = "";
      let currentTag = "";

      // 最初の整形
      const array = firstFormattize(code);
      // マクロ
      const applyMacro = (s) => {
        let result = s;
        for(const [key, value] of Object.entries(macro)){
          result = result.replaceAll(key, value);
        }
        return result;
      }

      // resultの計算ここから
      for(let i=0; i<array.length; i++){
        const s = applyMacro(array[i]);

        // 「@~~~」だけの行。trimして「@~~~」のみになる場合だけ認識
        const categoryCheck = s.trim().match(/(?<=^@).*(?=$)/);
        if(categoryCheck !== null){
          const categoryName = categoryCheck[0];
          if(!categoryNames.includes(categoryName)){
            console.error("invalid category name.");
            break;
          }
          currentCategory = categoryName;
          // さらにタグかぶりを防ぐためタグも初期化する
          currentTag = "";
          continue;
        }

        // 「<~~~>」の行。tagにはフラグを_で付与できる。_の後ろの1つだけ。なお<>のうしろに定義を置ける。
        // あとこの時点でなんらかのカテゴリーに入っていることが想定されている。
        const tagCheck = s.trim().match(/(?<=^\<).*(?=\>)/);
        if(tagCheck !== null){
          const tagName = tagCheck[0];
          if(!tagNames[currentCategory].includes(tagName)){
            console.error("parseDesignDescription: invalid tag name.");
            break;
          }
          currentTag = tagName;
          if(result[currentCategory][currentTag] === undefined){
            // contentだけ。
            result[currentCategory][currentTag] = {content:[]};
          }
          // 同じ行になんか書いてあったらそれも入れる感じ
          const sameLineDescription = s.trim().replace(/(?<=^\<).*(?=\>)/, "").replace("<>", "");
          if(sameLineDescription !== ""){
            result[currentCategory][currentTag].content.push(sameLineDescription);
          }
          continue;
        }

        if(currentCategory === "")continue;
        if(currentTag === "")continue;

        result[currentCategory][currentTag].content.push(s);
      }
      // resultの計算ここまで

      const parsed = {};

      for(const [category, categoryValue] of Object.entries(result)){
        parsed[category] = {};
        for(const [tag, tagValue] of Object.entries(categoryValue)){
          // content, layoutMetaData, dict.
          parsed[category][tag] = parseTagDescription(tagValue, layout[category][tag], dict);
        }
      }

      return parsed;
    }

    // フラグ廃止

    // enum, textの他に, linkを追加
    function parseTagDescription(tagData, layoutMetaData, dict = {}){
      const {content} = tagData;
      const {type} = layoutMetaData;
      const result = {};
      if(type === 'enum'){
        const properContent = [];
        // 「;」で区切る。あとでtrimして扱う。空行は無視される。
        for(const line of content){
          properContent.push(...line.split(";"));
        }
        result.content = parseEnumTagDescription(properContent, layoutMetaData, dict);
        return result;
      }
      if(type === 'text'){
        // 主にshader記述用
        result.content = parseTextTagDescription(content);
        return result;
      }
      if(type === 'link'){
        // 1行ずつlinkで解釈する
        result.content = [];
        for(const line of content){
          result.content.push(...parseLinkDescription(line));
        }
        return result;
      }
    }

    // 記述の仕方には2通りある。
    // key名:value名
    // 半角スペース区切りでa b c ...
    // 混在させる場合は「,」で区切る。
    // つまりピンポイントで値を決めてもいいし順繰りに指定するのもありというわけ
    // なおkey名にpathは使えないですね...まあ使うこともないか。予約語なんてどんな環境にもあるからね。

    // 提案なんだけど、配列内で「,」って使用可能じゃん。セパレータなのに。
    // 「 」も使用可能にしてくれませんかね？その、可読性が...パースでなくしちゃえばいいと思うんだけど。
    // separateWithCommaで消しちゃえばいいと思う。
    function parseEnumTagDescription(content, metaData, dict){
      const result = [];
      const {keys = [], values = []} = metaData;
      for(const line of content){
        // 空行無視
        if(line.trim().length === 0) continue;
        // keysに従って順番に...
        const props = {};
        for(let i=0; i<keys.length; i++){
          props[keys[i]] = values[i];
        }
        // 「,」で区切る処理。内容的には配列内の「,」と区別するための面倒な処理。
        const descriptions = separateWithComma(line);
        for(let i=0; i<descriptions.length; i++){
          const description = descriptions[i].trim();
          if(description.match(/:/) !== null){
            const defs = description.split(":").map(s => s.trim()).filter(s => s.length > 0);
            props[defs[0]] = parseVariable(defs[1], dict);
          }else{
            const splitted = description.split(" ").map(s => s.trim()).filter(s => s.length > 0);
            for(let k=0; k<Math.min(keys.length, splitted.length); k++){
              props[keys[k]] = parseVariable(splitted[k], dict);
            }
          }
        }
        result.push(props);
      }
      return result;
    }

    // '@'を使わない正規品
    // この時に配列内の半角スペースを排除することで、配列で半角スペースを使えるようにする。
    // ','が無い場合、単に配列表記内の' 'をなくすだけの処理となり、長さ1の配列が返る。
    function separateWithComma(s){
      let parenthesisCount = 0;
      const properSplitted = [];
      let t = "";
      for(let i=0; i<s.length; i++){
        const letter = s[i];
        if(letter === '['){ parenthesisCount++; t += '['; continue; }
        if(letter === ']'){ parenthesisCount--; t += ']'; continue; }
        if(letter === ','){
          if(parenthesisCount === 0){
            // 外側の「,」はセパレータ
            properSplitted.push(t);
            t = "";
          }else{
            // 内側の「,」は通常の「,」とみなす
            t += ',';
          }
          continue;
        }
        // []内部の半角スペースを無視
        if(parenthesisCount > 0 && letter === ' '){ continue; }
        t += letter;
      }
      if(t !== ""){ properSplitted.push(t); }
      return properSplitted;
    }

    // @使うインチキをやめた正規品
    // 調べる順
    // 文字列->特殊ケース->数->配列
    function parseVariable(s, dict = {}){
      // 文字列の場合
      const isSingleQuote = s.match(/(?<=^\').*(?=\'$)/);
      if(isSingleQuote !== null){ return isSingleQuote[0]; }
      const isDoubleQuote = s.match(/(?<=^\").*(?=\"$)/);
      if(isDoubleQuote !== null){ return isDoubleQuote[0]; }
      const isBackQuote = s.match(/(?<=^\`).*(?=\`$)/);
      if(isBackQuote !== null){ return isBackQuote[0]; }

      // 特殊ケース
      if(s === "true"){ return true; }
      if(s === "false"){ return false; }
      if(s === "NaN"){ return NaN; }
      if(s === "null"){ return null; }
      if(s === "undefined"){ return undefined; }
      if(s === "Infinity"){ return Infinity; }
      if(s === "-Infinity"){ return -Infinity; }

      // 数の場合
      const isNumber = s.match(/^[0-9xeob\+\-\.].*$/);
      if((isNumber !== null) && !isNaN(Number(s))){ return Number(s); }

      // 配列の場合
      const isParenthesis = s.match(/(?<=^\[).*(?=\]$)/);
      // 配列でないなら処理は終わり
      if(isParenthesis === null){
        return applyDict(s, dict);
      }else{
        const t = isParenthesis[0];

        let parenthesisCount = 0;
        let parenthesisIsValid = true;
        const properSplitted = [];
        let ss = "";

        for(let i=0; i<t.length; i++){
          const letter = t[i];
          if(letter==='['){
            parenthesisCount++;
            ss += '[';
            continue;
          }
          if(letter===']'){
            parenthesisCount--;
            // 負になる可能性があるのはここだけ
            if(parenthesisCount < 0){
              parenthesisIsValid = false;
              break;
            }
            ss += ']';
            continue;
          }
          if(letter===','){
            if(parenthesisCount === 0){
              // 外部の「,」はセパレータとみなす
              // 確定
              properSplitted.push(ss);
              ss = "";
            }else{
              // 内部の「,」は普通に「,」とみなす
              ss += ',';
            }
            continue;
          }
          ss += letter;
        }
        // 最後にできたssも確定させる
        if(ss !== ""){
          properSplitted.push(ss);
        }

        // 配列もどきの場合（例：'[[0,1,2]'）
        // parenthesisCountが0でない -> そのまま文字列出力
        // parenthesisIsValidがfalse -> そのまま文字列出力
        if(parenthesisCount !== 0){ return applyDict(s, dict); }
        if(!parenthesisIsValid){ return applyDict(s, dict); }

        // 各々の成分に再帰処理
        return properSplitted.map((x) => parseVariable(x, dict));
      }

      // それ以外。
      return applyDict(s, dict);
    }

    /*
     const a = {b:{c:0,d:1,hohoho:999}};
     console.log(a['b']['c']); // 0
     存在しない場合にnullを返す改訂版
     const value = 'b.hohoho'.split('.').reduce((cur, next) => {
       if(cur === null || cur[next] === undefined){ return null; }
       return cur[next];
     }, a);
     console.log(value); // 999
    */

    // まあdictが先だろ。普通pathなんか使わんし。あると便利だけど。
    function applyDict(s, dict = {}){
      // dictを見る
      const dictCheck = s.split('.').reduce((cur, next) => {
        if(cur === null || cur[next] === undefined){ return null; }
        return cur[next];
      }, dict);
      if(dictCheck !== null){
        return dictCheck;
      }
      // path？なにそれ。おいしいの？おいら潜るの好き。
      // 通常文字列
      return s;
    }

    function parseTextTagDescription(lines){
      // ホワイトスペースの最小値を確認
      let whiteSpaceCount = Infinity;
      for(let i=0; i<lines.length; i++){
        const line = lines[i];
        if(line.trim() === '') continue;
        whiteSpaceCount = Math.min(whiteSpaceCount, line.match(/^\s*/)[0].length);
      }
      const modifiedLines = [];
      // 頭から最小分のスペースを削除。いわゆる「左詰め」
      const spaceRemover = new RegExp(`^\\s{${whiteSpaceCount}}`);
      for(let i=0; i<lines.length; i++){
        const line = lines[i];
        if(line.trim().length === 0){ modifiedLines.push(''); continue; }
        const modifiedLine = line.replace(spaceRemover, '');
        modifiedLines.push(modifiedLine);
      }
      // くっつける
      const reducedText = modifiedLines.reduce((s, t) => s.concat(t).concat('\n'), ``);
      // コメント化
      const result = reducedText.replaceAll(/(?<=.*)# .*(?=$|\n)/g, (t) => t.replace('#', '//'));
      return result;
    }

    // createProcess.
    // 記法
    // ,または;区切りの半角スペース区切りで記述。ただし配列内の半角スペースは利用可能。
    // 第一引数が関数の実行主、第二引数が関数名、それ以降は引数列となり関数にぶち込まれる。
    // それらを指定順に実行する関数が返される。自動実行機能は無いので、その場で実行してほしい場合は()をつけること。
    // オプション
    // dict, executor, command.
    // dict: 中身を翻訳する機能。いつものやつ。オブジェクトの翻訳はこれが無いと無理だが、後述するオプションによっては省略可能。
    // executor: 関数実行主。コマンド列の第一引数（実行主）がすべて一緒の場合にはこれで代用し省略できる。
    // command: 関数名。コマンド列の第二引数（関数名）がすべて一緒の場合にはこれで代用し省略できる。
    // レアケースだろうが第二引数だけ省略するパターンも存在するだろう。
    function createProcess(processDescription, options = {}){
      const {dict = {}, executor = null, command = null} = options;

      const array = firstFormattize(processDescription);
      const commands = [];
      for(let i=0; i<array.length; i++){
        const splitted = array[i].split(';');
        commands.push(...splitted);
      }

      const functions = [];
      for(let i=0; i<commands.length; i++){
        const com0 = commands[i];
        const com1 = separateWithComma(com0);
        for(let k=0; k<com1.length; k++){
          const args = com1[k].split(' ').map(s => s.trim()).filter(s => s.length > 0).map(v => parseVariable(v, dict));
          // executorがいる場合は、頭に付ける。これにより想定上はexecutorから始まるわけ。
          if(executor !== null){
            args.unshift(executor);
          }
          // commandがある場合は、頭から次の位置に付ける。insertionにはspliceを使う（とても便利）。
          if(command !== null){
            args.splice(1, 0, command);
          }
          if(typeof(args[0]) !== 'object'){
            console.error('invalid executor.');
            continue;
          }
          if(typeof(args[1]) !== 'string'){
            console.error('invalid command name.');
            continue;
          }
          functions.push((function(){
            args[0][args[1]](...args.slice(2));
          }));
        }
      }

      const executeFunction = () => { for(let i=0; i<functions.length; i++){ functions[i](); } };
      return executeFunction;
    }

    // リンク表記パース
    // 1-2-3, 4-5, 6-[7,8,9]-10
    // ->
    // [1,2],[2,3],[4,5],[6,7],[6,8].[6,9],[7,10],[8,10],[9,10]
    // なお循環や重複のチェックは特にしない。自己責任で。
    // セミコロンは「,」扱い。
    function parseLinkDescription(linkLayout = ``){
      const layout = linkLayout
        .replaceAll('\t', ' ')
        .replaceAll('　',' ')
        .replaceAll(';', ',')
        .replaceAll('\n', ',');
      const parsed = separateWithComma(layout).map(s => s.trim()).filter(s => s.length > 0);
      const result = [];
      for(const eachDescription of parsed){
        const sequence = eachDescription.split('-').map(s => s.trim()).filter(s => s.length > 0).map(s => parseVariable(s));
        if(sequence.length < 2){ continue; }
        if(!sequence.every(x => (typeof(x) === 'number' || Array.isArray(x)))){ console.error("invalud link description"); continue; }
        for(let k=0; k<sequence.length-1; k++){
          const l = sequence[k];
          const r = sequence[k+1];
          const ll = (typeof(l) === 'number' ? [l] : l);
          const rr = (typeof(r) === 'number' ? [r] : r);
          for(const i of ll){
            for(const j of rr){
              result.push([i, j]);
            }
          }
        }
      }
      return result;
    }

    parser.firstFormattize = firstFormattize;
    parser.parseDesignDescription = parseDesignDescription;
    parser.separateWithComma = separateWithComma;
    parser.parseVariable = parseVariable;
    parser.createProcess = createProcess;
    parser.parseLinkDescription = parseLinkDescription;

    return parser;
  })();

  // ------------------------------------------------------------------------------------------------------------------------------------------ //
  const foxErrors = (function(){
    const errors = {};

    // 2種類のエラーキャッチャーを用意する
    // ErrorCatcher: 単数を取り、関数で判定し、結果がfalseの場合にエラーを出し、trueなら値をそのまま返す。
    // CompareErrorCatcher: 単数と判定対象を取り、それらを元に関数で判定し、結果がfalseの場合にエラーを出し、trueなら以下略。
    // throw: エラーをスローするだけ。メインループ内ではこっちを使う。
    // catchError: ループ外で使いたい場合はプロセスをラップして使う。
    // なぜラップする必要があるかというと、try構文内でエラーが出ないとキャッチできないからですね。だから関数渡し。

    // successとfailureは関数、又は文字列。successの場合のみ第一引数にprocessの結果を取れる。
    // messageの代わりにcallbackって書いていい？いいよ。
    function catchError(process, callback = {}){
      const {success = null, failure = null} = callback;
      try{
        const value = process();
        if(success !== null){
          switch(typeof(success)){
            case 'string': console.log(success); break;
            case 'function': success(value); break;
          }
        }
        return true;
      }catch(e){
        // CustomErrorの場合だけ独自処理
        if(e.name === 'CustomError'){
          console.error(e.message);
        }else{
          console.error(`予期せぬエラー：${e}`);
        }
      }
      if(failure !== null){
        switch(typeof(failure)){
          case 'string': console.log(failure); break;
          case 'function': failure(); break;
        }
      }
      return false;
    }

    class ErrorCatcher extends Error{
      constructor(message, value){
        // messageで初期化するとmessageプロパティに自動的に入る
        super(message);
        this.value = value;
      }
      static validate(value){ return true; }
      static throw(process, message = ""){
        const value = (typeof process === 'function' ? process() : process);
        const check = this.validate(value);
        if(check){ return; }
        throw new this(message, value);
      }
    }

    class UndefinedErrorCatcher extends ErrorCatcher{
      constructor(message, value){
        super(message, value);
        this.name = 'CustomError';
        this.message = `Undefined Error!\n${this.message}`;
      }
      static validate(value){
        // 配列の場合は全ての成分をチェックする
        if(Array.isArray(value)){ return value.every((x) => x !== undefined); }
        return value !== undefined;
      }
    }

    class NaNErrorCatcher extends ErrorCatcher{
      constructor(message, value){
        super(message, value);
        this.name = 'CustomError';
        this.message = `NaN Error!\n${this.message}`;
      }
      static validate(value){
        // 配列の場合は全ての成分をチェックする
        if(Array.isArray(value)){ return value.every((x) => !isNaN(x)); }
        return !isNaN(value);
      }
    }

    class NullErrorCatcher extends ErrorCatcher{
      constructor(message, value){
        super(message, value);
        this.name = 'CustomError';
        this.message = `Null Error!\n${this.message}`;
      }
      static validate(value){
        // nullかどうか見るだけ。
        return value !== null;
      }
    }

    class CompareErrorCatcher extends Error{
      constructor(message, value, target){
        super(message);
        this.value = value;
        this.target = target;
      }
      static validate(value, target){ return true; }
      static throw(process, target, message = ""){
        const value = (typeof process === 'function' ? process() : process);
        const check = this.validate(value, target);
        if(check){ return; }
        throw new this(message, value, target);
      }
    }

    class TypeErrorCatcher extends CompareErrorCatcher{
      constructor(message, value, target){
        super(message, value, target);
        this.name = 'CustomError';
        this.message = `${JSON.stringify(value)}は${target}型ではないです\n${this.message}`;
      }
      static validate(value, target){ return typeof(value) === target; }
    }

    class ClassErrorCatcher extends CompareErrorCatcher{
      constructor(message, value, target){
        super(message, value, target);
        this.name = 'CustomError';
        this.message = `${JSON.stringify(value)}は${target.name}クラスではないです\n${this.message}`;
      }
      static validate(value, target){ return (value instanceof target); }
    }

    // WebGLのgetErrorのラッパ関数。単にErrorだと分かりにくいのでgetWebGLErrorとする。
    // 結局これしか取得できないので、このまま供用してしまおう。メッセージ出ないんですよ...
    // codeとinfoに分かれているのはcodeを見て0ならスルー、0でないならそこで切る、といったことができると嬉しいので。
    function getWebGLError(gl){
      const errCode = gl.getError();
      switch(errCode){
        case gl.NO_ERROR:
          return {code:gl.NO_ERROR, info: "NO_ERROR: エラーはありません"};
        case gl.INVALID_ENUM:
          return {code:gl.INVALID_ENUM, info: "INVALID_ENUM: 不正な値が設定されました"};
        case gl.INVALID_VALUE:
          return {code:gl.INVALID_VALUE, info: "INVALID_VALUE: 値の範囲が不正です"};
        case gl.INVALID_OPERATION:
          return {code:gl.INVALID_OPERATION, info:"INVALID_OPERATION: その処理は許可されていません"};
        case gl.INVALID_FRAMEBUFFER_OPERATION:
          return {code:gl.INVALID_FRAMEBUFFER_OPERATION, info: "INVALID_FRAMEBUFFER_OPERATION: framebufferの設定に問題がある可能性があります"};
        case gl.OUT_OF_MEMORY:
          return {code:gl.OUT_OF_MEMORY, info: "OUT_OF_MEMORY: メモリ不足です"};
        case gl.CONTEXT_LOST_WEBGL:
          return {code:gl.CONTEXT_LOST_WEBGL, info: "CONTEXT_LOST_WEBGL: コンテキストが破棄されました"};
      }
      return ""; // empty string
    }

    errors.catchError = catchError;
    errors.ErrorCatcher = ErrorCatcher;
    errors.UndefinedErrorCatcher = UndefinedErrorCatcher;
    errors.NaNErrorCatcher = NaNErrorCatcher;
    errors.NullErrorCatcher = NullErrorCatcher;
    errors.CompareErrorCatcher = CompareErrorCatcher;
    errors.TypeErrorCatcher = TypeErrorCatcher;
    errors.ClassErrorCatcher = ClassErrorCatcher;

    errors.getWebGLError = getWebGLError;

    return errors;
  })();

  const foxConstants = (function(){
    const constants = {};
    constants.DPR = window.devicePixelRatio;
    constants.WIW = window.innerWidth;
    constants.WIH = window.innerHeight;
    constants.PI = Math.PI;
    constants.TAU = Math.PI*2;
    constants.HALF_PI = Math.PI*0.5;

    return constants;
  })();

  const foxMathTools = (function(){
    const tools = {};

    // fract
    // 対象となる数からそれ以下の最大の整数を減じたものを返す
    // fract(2.31): 0.31
    // fract(-0.44): 0.56
    function fract(t){
      return t - Math.floor(t);
    }

    // clamp
    // 第一引数に最小値、第二引数に設定値、第三引数に最大値を取る。数直線のイメージ。
    // cssを参考にしました。
    // clamp(-2, -3.14, 1): -2
    // clamp(-2, 4.9, 1): 1
    // clamp(-2, -0.5, 1): -0.5
    // clamp(2.5, [0, 1, 2, 3, 4, 5], 3.5): [2.5, 2.5, 2.5, 3, 3.5, 3.5]
    function clamp(minValue, targetValue, maxValue){
      // minValue > maxValueの場合は逆にして適用する
      if(minValue > maxValue){
        return clamp(maxValue, targetValue, minValue);
      }
      // 配列の場合は各成分に適用する
      if(Array.isArray(targetValue)){
        const result = [];
        for(let i=0; i<targetValue.length; i++){
          result.push(clamp(minValue, targetValue[i], maxValue));
        }
        return result;
      }
      // 数字の場合
      return Math.max(minValue, Math.min(maxValue, targetValue));
    }

    class RandomSystem{
      constructor(){
        this.seed = -1;
        this.val = 0;
        // m is basically chosen to be large (as it is the max period)
        // and for its relationships to a and c
        this.m = 4294967296;
        // a - 1 should be divisible by m's prime factors
        this.a = 1664525;
        // c and m should be co-prime
        this.c = 1013904223;
      }
      setSeed(seed){
        // seed値を決める。
        if(seed === undefined){
          this.seed = ((Math.random() * this.m) >>> 0);
        }else{
          this.seed = (seed >>> 0);
        }
        this.val = this.seed;
      }
      breakSeed(){
        // seedを解除する
        this.seed = -1;
        this.val = 0;
      }
      rdm(){
        // 「次の値」を返す。
        if(this.seed >= 0){
          this.val = (this.a * this.val + this.c) % this.m;
          return this.val / this.m;
        }
        return Math.random();
      }
      random(...args){
        // とりあえず引数無し、引数1つ、引数2つ、引数が配列、でいいですね。
        // 引数無し：通常random, 引数1つ：0～その数、
        // 引数2つ：それらの間、引数配列：その中のどれか。
        switch(args.length){
          case 0:
            return this.rdm();
          case 1:
            if(typeof args[0] === 'number'){
              return this.rdm() * args[0];
            }else if(Array.isArray(args[0])){
              const l = args[0].length;
              return args[0][Math.floor(this.rdm()*l) % l];
            }
            return null;
          case 2:
            if(typeof args[0] === 'number' && typeof args[1] === 'number'){
              return args[0] + this.rdm() * (args[1] - args[0]);
            }
            return null;
        }
        return null;
      }
      randomInt(...args){
        // 引数無し：0を返す。
        // 引数1つ：それをMath.floorしてnとし0,1,...,n-1のどれかを返す
        // nが負の時はたとえば-4なら0,-1,-2,-3のどれかを返すことにする
        // 引数2つ：小さい方と大きい方をmin,maxとしmin,min+1,...,max-1のどれかを返す
        // min===maxであればそれを返す
        switch(args.length){
          case 0: return 0;
          case 1:
            const n = Math.floor(args[0]);
            if(n === 0) return 0;
            if(n < 0){ -(Math.floor(-n*this.rdm()) % (-n)); }
            return Math.floor(n * this.rdm()) % n;
          case 2:
            const nMin = Math.min(args[0], args[1]);
            const nMax = Math.max(args[0], args[1]);
            if(nMin === nMax){ return nMin; }
            const nDiff = nMax - nMin;
            const diff = Math.floor(nDiff*this.rdm()) % nDiff;
            return nMin + diff;
        }
      }
      randomP(array = [], n = 1){
        if(array.length === 0){ return null; }
        // n<1の場合はnullを返す。nはfloorを取る。
        // arrayから重複を許してn個取って配列を返す。
        if(n < 1){ return null; }
        const count = Math.floor(n);
        const result = [];
        for(let i=0; i<count; i++){
          result.push(this.random(array));
        }
        return result;
      }
      randomC(array = [], n = 1){
        if(array.length === 0){ return null; }
        // n<1の場合はnullを返す。nはfloorを取る。
        // arrayから「重複を許さず」n個取って配列を返す。
        // nはarray.lengthで頭を抑える。
        if(n < 1){ return null; }
        let count = Math.min(Math.floor(n), array.length);
        const result = [];
        const candidate = array.slice();
        while(count > 0){
          const index = (Math.floor(this.rdm() * candidate.length)) % candidate.length;
          const c = candidate.splice(index, 1)[0];
          result.push(c);
          count--;
        }
        return result;
      }
      randomProb(candidates = [], probs = []){
        // candidatesが長さ0の場合は通常のランダム
        if(candidates.length === 0){ return this.random(); }
        // probが無い場合は等確率
        if(probs.length === 0){ return this.random(candidates); }

        const properProbs = [];
        // 足りない部分は0埋め
        for(let i=0; i<candidates.length; i++){
          if(i < probs.length){
            properProbs.push(probs[i]);
          }else{
            properProbs.push(0);
          }
        }

        // ようやく長さが揃いました
        const sum = properProbs.reduce((x,y)=>x+y, 0);
        const r = this.random(sum);
        let currentTotal = 0;
        for(let i=0; i<candidates.length-1; i++){
          // properProbs[i]が0の場合はスルーしよう。
          if(properProbs[i] === 0){ continue; }
          // 0でない場合にtotalを更新する
          currentTotal += properProbs[i];
          if(r < currentTotal){ return candidates[i]; }
        }
        // 理屈の上ではすべて0の場合は末尾が返るわけだが、この関数を使うのにそれは無いだろう。
        return candidates.at(-1);
      }
      shuffle(a, immutable = false){
        // デフォルトは「変える」。
        // 変えない場合は新しいそれを返す。
        const b = Array.from(a, (x, i) => { return {value:x, seed:this.rdm()}; });
        b.sort((u, v) => u.seed - v.seed);
        const c = b.map(u => u.value);
        if(immutable){ return c; }
        for(let i=0; i<a.length; i++){ a[i] = c[i]; }
        return a;
      }
    }

    // いずれutilに加えるつもり
    class Noise3D{
      constructor(){
        this.perlin = null;
        this.size = 4095; // 2^12-1
        this.yWrapByte = 4;
        this.yWrap = (1 << this.yWrapByte);
        this.zWrapByte = 8;
        this.zWrap = (1 << this.zWrapByte);
        this.octaves = 4;
        this.ampFallOff = 0.5;
        this.seed = undefined;
      }
      setSeed(seed){
        /* seed値を決めてperlinを設定する */
        /* これにより得られる値はseedの値で完全に決まる */
        // m is basically chosen to be large (as it is the max period)
        // and for its relationships to a and c
        const m = 4294967296;
        // a - 1 should be divisible by m's prime factors
        const a = 1664525;
        // c and m should be co-prime
        const c = 1013904223;
        let val;
        if(seed === undefined){
          val = ((Math.random() * m) >>> 0);
        }else{
          val = (seed >>> 0);
        }
        this.seed = val;
        this.perlin = new Array(this.size + 1);
        for(let i = 0; i < this.perlin.length; i++){
          val = (a * val + c) % m;
          this.perlin[i] = val / m;
        }
      }
      getSeed(){
        return this.seed;
      }
      setDetail(lod, fallOff){
        if(lod > 0){
          this.octaves = Math.min(Math.max(2, Math.floor(lod)), 8);
        }
        if(fallOff > 0){
          this.ampFallOff = Math.min(Math.max(fallOff, 0.01), 0.99);
        }
      }
      scaledCosine(x){ return 0.5 * (1.0 - Math.cos(Math.PI * x)); }
      get1(x){
        return this.get3(x, 0, 0);
      }
      get2(x, y){
        return this.get3(x, y, 0);
      }
      get3(x, y, z){
        if(this.perlin == null){
          this.perlin = new Array(this.size + 1);
          for(let i = 0; i < this.perlin.length; i++){
            this.perlin[i] = Math.random();
          }
        }
        if(x < 0){ x = -x; }
        if(y < 0){ y = -y; }
        if(z < 0){ z = -z; }
        let xi = Math.floor(x);
        let yi = Math.floor(y);
        let zi = Math.floor(z);
        let xf = x - xi;
        let yf = y - yi;
        let zf = z - zi;
        let rxf, ryf;
        let r = 0;
        let ampl = 0.5;
        let n1, n2, n3;
        for(let o = 0; o < this.octaves; o++){
          let of = xi + (yi << this.yWrapByte) + (zi << this.zWrapByte);
          rxf = this.scaledCosine(xf);
          ryf = this.scaledCosine(yf);

          n1 = this.perlin[of & this.size];
          n1 += rxf * (this.perlin[(of + 1) & this.size] - n1);
          // of0とof1を割合rxfで足し合わせる（rxfが0のときof0みたいな）
          n2 = this.perlin[(of + this.yWrap) & this.size];
          n2 += rxf * (this.perlin[(of + this.yWrap + 1) & this.size] - n2);
          // of16とof17を割合rxfで足し合わせる
          n1 += ryf * (n2 - n1);
          // 得られたn1とn2を割合ryfで足し合わせる

          of += this.zWrap;
          // ofに256を足して・・・

          n2 = this.perlin[of & this.size];
          n2 += rxf * (this.perlin[(of + 1) & this.size] - n2);
          // of256とof257を割合rxfで足し合わせる
          n3 = this.perlin[(of + this.yWrap) & this.size];
          n3 += rxf * (this.perlin[(of + this.yWrap + 1) & this.size] - n3);
          // of272とof273を割合rxfで足し合わせる
          n2 += ryf * (n3 - n2);
          // 得られた結果を割合ryfで足し合わせる

          n1 += this.scaledCosine(zf) * (n2 - n1);
          // これらを、割合rzfで足し合わせる

          r += n1 * ampl;
          ampl *= this.ampFallOff;

          xi <<= 1;
          xf *= 2;
          yi <<= 1;
          yf *= 2;
          zi <<= 1;
          zf *= 2;
          if(xf >= 1.0){ xi++; xf--; }
          if(yf >= 1.0){ yi++; yf--; }
          if(zf >= 1.0){ zi++; zf--; }
        }
        return r;
      }
    }


    // いずれutilに加えるつもり
    class Noise4D{
      constructor(){
        this.perlin = null;
        this.size = 65535; // 2^16-1
        this.yWrapByte = 4;
        this.yWrap = (1 << this.yWrapByte);
        this.zWrapByte = 8;
        this.zWrap = (1 << this.zWrapByte);
        this.wWrapByte = 12;
        this.wWrap = (1 << this.wWrapByte);
        this.octaves = 4;
        this.ampFallOff = 0.5;
        this.seed = undefined;
      }
      setSeed(seed){
        /* seed値を決めてperlinを設定する */
        /* これにより得られる値はseedの値で完全に決まる */
        // m is basically chosen to be large (as it is the max period)
        // and for its relationships to a and c
        const m = 4294967296;
        // a - 1 should be divisible by m's prime factors
        const a = 1664525;
        // c and m should be co-prime
        const c = 1013904223;
        let val;
        if(seed === undefined){
          val = ((Math.random() * m) >>> 0);
        }else{
          val = (seed >>> 0);
        }
        this.seed = val;
        this.perlin = new Array(this.size + 1);
        for(let i = 0; i < this.perlin.length; i++){
          val = (a * val + c) % m;
          this.perlin[i] = val / m;
        }
      }
      getSeed(){
        return this.seed;
      }
      setDetail(lod, fallOff){
        if(lod > 0){
          this.octaves = Math.min(Math.max(2, Math.floor(lod)), 8);
        }
        if(fallOff > 0){
          this.ampFallOff = Math.min(Math.max(fallOff, 0.01), 0.99);
        }
      }
      scaledCosine(x){ return 0.5 * (1.0 - Math.cos(Math.PI * x)); }
      get1(x){
        return this.get4(x, 0, 0, 0);
      }
      get2(x, y){
        return this.get4(x, y, 0, 0);
      }
      get3(x, y, z){
        return this.get4(x, y, z, 0);
      }
      get4(x, y, z, w){
        if(this.perlin == null){
          this.perlin = new Array(this.size + 1);
          for(let i = 0; i < this.perlin.length; i++){
            this.perlin[i] = Math.random();
          }
        }
        if(x < 0){ x = -x; }
        if(y < 0){ y = -y; }
        if(z < 0){ z = -z; }
        if(w < 0){ w = -w; }
        let xi = Math.floor(x);
        let yi = Math.floor(y);
        let zi = Math.floor(z);
        let wi = Math.floor(w);
        let xf = x - xi;
        let yf = y - yi;
        let zf = z - zi;
        let wf = w - wi;
        let rxf, ryf;
        let r = 0;
        let ampl = 0.5;
        let n1, n2, n3, n4;
        for(let o = 0; o < this.octaves; o++){
          let of = xi + (yi << this.yWrapByte) + (zi << this.zWrapByte) + (wi << this.wWrapByte);
          rxf = this.scaledCosine(xf);
          ryf = this.scaledCosine(yf);

          n1 = this.perlin[of & this.size];
          n1 += rxf * (this.perlin[(of + 1) & this.size] - n1);
          // of0とof1を割合rxfで足し合わせる（rxfが0のときof0みたいな）
          n2 = this.perlin[(of + this.yWrap) & this.size];
          n2 += rxf * (this.perlin[(of + this.yWrap + 1) & this.size] - n2);
          // of16とof17を割合rxfで足し合わせる
          n1 += ryf * (n2 - n1);
          // 得られたn1とn2を割合ryfで足し合わせる

          of += this.zWrap;
          // ofに256を足して・・・

          n2 = this.perlin[of & this.size];
          n2 += rxf * (this.perlin[(of + 1) & this.size] - n2);
          // of256とof257を割合rxfで足し合わせる
          n3 = this.perlin[(of + this.yWrap) & this.size];
          n3 += rxf * (this.perlin[(of + this.yWrap + 1) & this.size] - n3);
          // of272とof273を割合rxfで足し合わせる
          n2 += ryf * (n3 - n2);
          // 得られた結果を割合ryfで足し合わせる

          n1 += this.scaledCosine(zf) * (n2 - n1);
          // これらを、割合rzfで足し合わせる

          of -= this.zWrap; // ここで一旦zWrapを引かないと網羅できない
          of += this.wWrap;

          n2 = this.perlin[of & this.size];
          n2 += rxf * (this.perlin[(of + 1) & this.size] - n2);
          // of0とof1を割合rxfで足し合わせる（rxfが0のときof0みたいな）
          n3 = this.perlin[(of + this.yWrap) & this.size];
          n3 += rxf * (this.perlin[(of + this.yWrap + 1) & this.size] - n3);
          // of16とof17を割合rxfで足し合わせる
          n2 += ryf * (n3 - n2);

          of += this.zWrap; // 改めて足す

          n3 = this.perlin[of & this.size];
          n3 += rxf * (this.perlin[(of + 1) & this.size] - n3);
          // of256とof257を割合rxfで足し合わせる
          n4 = this.perlin[(of + this.yWrap) & this.size];
          n4 += rxf * (this.perlin[(of + this.yWrap + 1) & this.size] - n4);
          // of272とof273を割合rxfで足し合わせる
          n3 += ryf * (n4 - n3);
          // 得られた結果を割合ryfで足し合わせる

          n2 += this.scaledCosine(zf) * (n3 - n2);

          n1 += this.scaledCosine(wf) * (n2 - n1);

          // おそらく4次元の場合、この一連の処理をof+=4096したうえで実行する。

          // そして、2つの結果を割合rwfで足し合わせることになるので、
          // 単純に考えて計算負荷は2倍ですかね・・そもそも2次元ノイズであれば
          // これ半分になるので（最初に得られるn1でおしまい）

          // n1を得ることができたらあとは水増しですかね。
          // なおn1が得られた後でn2とn3が空くので、n4と合わせて一連の処理を
          // 実行することができて、最終的にできるn2をn1と・・って流れに
          // なると思う。知らないけどね。んー。それもやらないとなのかな・・
          // 大変すぎてつら。
          r += n1 * ampl;
          ampl *= this.ampFallOff;

          xi <<= 1;
          xf *= 2;
          yi <<= 1;
          yf *= 2;
          zi <<= 1;
          zf *= 2;
          wi <<= 1;
          wf *= 2;
          if(xf >= 1.0){ xi++; xf--; }
          if(yf >= 1.0){ yi++; yf--; }
          if(zf >= 1.0){ zi++; zf--; }
          if(wf >= 1.0){ wi++; wf--; }
        }
        return r;
      }
    }

    tools.fract = fract;
    tools.clamp = clamp;
    tools.RandomSystem = RandomSystem;
    tools.Noise3D = Noise3D;
    tools.Noise4D = Noise4D;

    return tools;
  })();

  // 色関連。主にWebGL用。hslで2種類あるのは、補間の仕方に流儀があるため（softLightとoverlay）
  // 黒と白の間をどう補間するかっていうめんどくさい話があるのよ。
  const foxColor = (function(){
    const color = {};

    const {clamp} = foxMathTools;

    const presetColors = {
      aliceblue:[0.9411764705882353, 0.9725490196078431, 1],
      antiquewhite:[0.9803921568627451, 0.9215686274509803, 0.8431372549019608],
      aqua:[0, 1, 1],
      aquamarine:[0.4980392156862745, 1, 0.8313725490196079],
      azure:[0.9411764705882353, 1, 1],
      beige:[0.9607843137254902, 0.9607843137254902, 0.8627450980392157],
      bisque:[1, 0.8941176470588236, 0.7686274509803922],
      black:[0, 0, 0],
      blanchedalmond:[1, 0.9215686274509803, 0.803921568627451],
      blue:[0, 0, 1],
      blueviolet:[0.5411764705882353, 0.16862745098039217, 0.8862745098039215],
      brown:[0.6470588235294118, 0.16470588235294117, 0.16470588235294117],
      burlywood:[0.8705882352941177, 0.7215686274509804, 0.5294117647058824],
      cadetblue:[0.37254901960784315, 0.6196078431372549, 0.6274509803921569],
      chartreuse:[0.4980392156862745, 1, 0],
      chocolate:[0.8235294117647058, 0.4117647058823529, 0.11764705882352941],
      coral:[1, 0.4980392156862745, 0.3137254901960784],
      cornflowerblue:[0.39215686274509803, 0.5843137254901961, 0.9294117647058824],
      cornsilk:[1, 0.9725490196078431, 0.8627450980392157],
      crimson:[0.8627450980392157, 0.0784313725490196, 0.23529411764705882],
      cyan:[0, 1, 1],
      darkblue:[0, 0, 0.5450980392156862],
      darkcyan:[0, 0.5450980392156862, 0.5450980392156862],
      darkgoldenrod:[0.7215686274509804, 0.5254901960784314, 0.043137254901960784],
      darkgray:[0.6627450980392157, 0.6627450980392157, 0.6627450980392157],
      darkgreen:[0, 0.39215686274509803, 0],
      darkgrey:[0.6627450980392157, 0.6627450980392157, 0.6627450980392157],
      darkkhaki:[0.7411764705882353, 0.7176470588235294, 0.4196078431372549],
      darkmagenta:[0.5450980392156862, 0, 0.5450980392156862],
      darkolivegreen:[0.3333333333333333, 0.4196078431372549, 0.1843137254901961],
      darkorange:[1, 0.5490196078431373, 0],
      darkorchid:[0.6, 0.19607843137254902, 0.8],
      darkred:[0.5450980392156862, 0, 0],
      darksalmon:[0.9137254901960784, 0.5882352941176471, 0.47843137254901963],
      darkseagreen:[0.5607843137254902, 0.7372549019607844, 0.5607843137254902],
      darkslateblue:[0.2823529411764706, 0.23921568627450981, 0.5450980392156862],
      darkslategray:[0.1843137254901961, 0.30980392156862746, 0.30980392156862746],
      darkslategrey:[0.1843137254901961, 0.30980392156862746, 0.30980392156862746],
      darkturquoise:[0, 0.807843137254902, 0.8196078431372549],
      darkviolet:[0.5803921568627451, 0, 0.8274509803921568],
      deeppink:[1, 0.0784313725490196, 0.5764705882352941],
      deepskyblue:[0, 0.7490196078431373, 1],
      dimgray:[0.4117647058823529, 0.4117647058823529, 0.4117647058823529],
      dimgrey:[0.4117647058823529, 0.4117647058823529, 0.4117647058823529],
      dodgerblue:[0.11764705882352941, 0.5647058823529412, 1],
      firebrick:[0.6980392156862745, 0.13333333333333333, 0.13333333333333333],
      floralwhite:[1, 0.9803921568627451, 0.9411764705882353],
      forestgreen:[0.13333333333333333, 0.5450980392156862, 0.13333333333333333],
      fuchsia:[1, 0, 1],
      gainsboro:[0.8627450980392157, 0.8627450980392157, 0.8627450980392157],
      ghostwhite:[0.9725490196078431, 0.9725490196078431, 1],
      gold:[1, 0.8431372549019608, 0],
      goldenrod:[0.8549019607843137, 0.6470588235294118, 0.12549019607843137],
      gray:[0.5019607843137255, 0.5019607843137255, 0.5019607843137255],
      green:[0, 0.5019607843137255, 0],
      greenyellow:[0.6784313725490196, 1, 0.1843137254901961],
      grey:[0.5019607843137255, 0.5019607843137255, 0.5019607843137255],
      honeydew:[0.9411764705882353, 1, 0.9411764705882353],
      hotpink:[1, 0.4117647058823529, 0.7058823529411765],
      indianred:[0.803921568627451, 0.3607843137254902, 0.3607843137254902],
      indigo:[0.29411764705882354, 0, 0.5098039215686274],
      ivory:[1, 1, 0.9411764705882353],
      khaki:[0.9411764705882353, 0.9019607843137255, 0.5490196078431373],
      lavender:[0.9019607843137255, 0.9019607843137255, 0.9803921568627451],
      lavenderblush:[1, 0.9411764705882353, 0.9607843137254902],
      lawngreen:[0.48627450980392156, 0.9882352941176471, 0],
      lemonchiffon:[1, 0.9803921568627451, 0.803921568627451],
      lightblue:[0.6784313725490196, 0.8470588235294118, 0.9019607843137255],
      lightcoral:[0.9411764705882353, 0.5019607843137255, 0.5019607843137255],
      lightcyan:[0.8784313725490196, 1, 1],
      lightgoldenrodyellow:[0.9803921568627451, 0.9803921568627451, 0.8235294117647058],
      lightgray:[0.8274509803921568, 0.8274509803921568, 0.8274509803921568],
      lightgreen:[0.5647058823529412, 0.9333333333333333, 0.5647058823529412],
      lightgrey:[0.8274509803921568, 0.8274509803921568, 0.8274509803921568],
      lightpink:[1, 0.7137254901960784, 0.7568627450980392],
      lightsalmon:[1, 0.6274509803921569, 0.47843137254901963],
      lightseagreen:[0.12549019607843137, 0.6980392156862745, 0.6666666666666666],
      lightskyblue:[0.5294117647058824, 0.807843137254902, 0.9803921568627451],
      lightslategray:[0.4666666666666667, 0.5333333333333333, 0.6],
      lightslategrey:[0.4666666666666667, 0.5333333333333333, 0.6],
      lightsteelblue:[0.6901960784313725, 0.7686274509803922, 0.8705882352941177],
      lightyellow:[1, 1, 0.8784313725490196],
      lime:[0, 1, 0],
      limegreen:[0.19607843137254902, 0.803921568627451, 0.19607843137254902],
      linen:[0.9803921568627451, 0.9411764705882353, 0.9019607843137255],
      magenta:[1, 0, 1],
      maroon:[0.5019607843137255, 0, 0],
      mediumaquamarine:[0.4, 0.803921568627451, 0.6666666666666666],
      mediumblue:[0, 0, 0.803921568627451],
      mediumorchid:[0.7294117647058823, 0.3333333333333333, 0.8274509803921568],
      mediumpurple:[0.5764705882352941, 0.4392156862745098, 0.8588235294117647],
      mediumseagreen:[0.23529411764705882, 0.7019607843137254, 0.44313725490196076],
      mediumslateblue:[0.4823529411764706, 0.40784313725490196, 0.9333333333333333],
      mediumspringgreen:[0, 0.9803921568627451, 0.6039215686274509],
      mediumturquoise:[0.2823529411764706, 0.8196078431372549, 0.8],
      mediumvioletred:[0.7803921568627451, 0.08235294117647059, 0.5215686274509804],
      midnightblue:[0.09803921568627451, 0.09803921568627451, 0.4392156862745098],
      mintcream:[0.9607843137254902, 1, 0.9803921568627451],
      mistyrose:[1, 0.8941176470588236, 0.8823529411764706],
      moccasin:[1, 0.8941176470588236, 0.7098039215686275],
      navajowhite:[1, 0.8705882352941177, 0.6784313725490196],
      navy:[0, 0, 0.5019607843137255],
      oldlace:[0.9921568627450981, 0.9607843137254902, 0.9019607843137255],
      olive:[0.5019607843137255, 0.5019607843137255, 0],
      olivedrab:[0.4196078431372549, 0.5568627450980392, 0.13725490196078433],
      orange:[1, 0.6470588235294118, 0],
      orangered:[1, 0.27058823529411763, 0],
      orchid:[0.8549019607843137, 0.4392156862745098, 0.8392156862745098],
      palegoldenrod:[0.9333333333333333, 0.9098039215686274, 0.6666666666666666],
      palegreen:[0.596078431372549, 0.984313725490196, 0.596078431372549],
      paleturquoise:[0.6862745098039216, 0.9333333333333333, 0.9333333333333333],
      palevioletred:[0.8588235294117647, 0.4392156862745098, 0.5764705882352941],
      papayawhip:[1, 0.9372549019607843, 0.8352941176470589],
      peachpuff:[1, 0.8549019607843137, 0.7254901960784313],
      peru:[0.803921568627451, 0.5215686274509804, 0.24705882352941178],
      pink:[1, 0.7529411764705882, 0.796078431372549],
      plum:[0.8666666666666667, 0.6274509803921569, 0.8666666666666667],
      powderblue:[0.6901960784313725, 0.8784313725490196, 0.9019607843137255],
      purple:[0.5019607843137255, 0, 0.5019607843137255],
      rebeccapurple:[0.4, 0.2, 0.6],
      red:[1, 0, 0],
      rosybrown:[0.7372549019607844, 0.5607843137254902, 0.5607843137254902],
      royalblue:[0.2549019607843137, 0.4117647058823529, 0.8823529411764706],
      saddlebrown:[0.5450980392156862, 0.27058823529411763, 0.07450980392156863],
      salmon:[0.9803921568627451, 0.5019607843137255, 0.4470588235294118],
      sandybrown:[0.9568627450980393, 0.6431372549019608, 0.3764705882352941],
      seagreen:[0.1803921568627451, 0.5450980392156862, 0.3411764705882353],
      seashell:[1, 0.9607843137254902, 0.9333333333333333],
      sienna:[0.6274509803921569, 0.3215686274509804, 0.17647058823529413],
      silver:[0.7529411764705882, 0.7529411764705882, 0.7529411764705882],
      skyblue:[0.5294117647058824, 0.807843137254902, 0.9215686274509803],
      slateblue:[0.41568627450980394, 0.35294117647058826, 0.803921568627451],
      slategray:[0.4392156862745098, 0.5019607843137255, 0.5647058823529412],
      slategrey:[0.4392156862745098, 0.5019607843137255, 0.5647058823529412],
      snow:[1, 0.9803921568627451, 0.9803921568627451],
      springgreen:[0, 1, 0.4980392156862745],
      steelblue:[0.27450980392156865, 0.5098039215686274, 0.7058823529411765],
      tan:[0.8235294117647058, 0.7058823529411765, 0.5490196078431373],
      teal:[0, 0.5019607843137255, 0.5019607843137255],
      thistle:[0.8470588235294118, 0.7490196078431373, 0.8470588235294118],
      tomato:[1, 0.38823529411764707, 0.2784313725490196],
      turquoise:[0.25098039215686274, 0.8784313725490196, 0.8156862745098039],
      violet:[0.9333333333333333, 0.5098039215686274, 0.9333333333333333],
      wheat:[0.9607843137254902, 0.8705882352941177, 0.7019607843137254],
      white:[1, 1, 1],
      whitesmoke:[0.9607843137254902, 0.9607843137254902, 0.9607843137254902],
      yellow:[1, 1, 0],
      yellowgreen:[0.6039215686274509, 0.803921568627451, 0.19607843137254902],
    }

    // HSVをRGBにしてくれる関数. ただし0～1で指定してね
    function hsv2rgb(h, s, v){
      h = clamp(h, 0, 1);
      s = clamp(s, 0, 1);
      v = clamp(v, 0, 1);
      let _r = clamp(0, Math.abs(((6 * h) % 6) - 3) - 1, 1);
      let _g = clamp(0, Math.abs(((6 * h + 4) % 6) - 3) - 1, 1);
      let _b = clamp(0, Math.abs(((6 * h + 2) % 6) - 3) - 1, 1);
      _r = _r * _r * (3 - 2 * _r);
      _g = _g * _g * (3 - 2 * _g);
      _b = _b * _b * (3 - 2 * _b);
      const result = {};
      result.r = v * (1 - s + s * _r);
      result.g = v * (1 - s + s * _g);
      result.b = v * (1 - s + s * _b);
      return result;
    }

    // 直接配列の形で返したい場合はこちら
    function hsvArray(h, s, v){
      const obj = hsv2rgb(h, s, v);
      return [obj.r, obj.g, obj.b];
    }

    // softLight関数
    function _softLight(sr, sg, sb, dr, dg, db){
      const func = (s, d) => {
        if(s < 0.5){
          return 2*s*d + d*d*(1-2*s);
        }
        return 2*d*(1-s) + Math.sqrt(d)*(2*s-1);
      }
      return {r:func(sr,dr), g:func(sg,dg), b:func(sb,db)};
    }

    // overlay関数
    function _overlay(sr, sg, sb, dr, dg, db){
      const func = (s, d) => {
        if(d < 0.5){
          return 2*s*d;
        }
        return 2*(s+d-s*d) - 1;
      }
      return {r:func(sr,dr), g:func(sg,dg), b:func(sb,db)};
    }

    // softLightを使ったhsl2rgb関数
    function hsl2rgb_soft(h, s, l){
      const hsv = hsv2rgb(h, s, 1);
      l = clamp(0, l, 1);
      return _softLight(hsv.r, hsv.g, hsv.b, l, l, l);
    }

    function hslArray_soft(h, s, l){
      const obj = hsl2rgb_soft(h, s, l);
      return [obj.r, obj.g, obj.b];
    }

    // overlayを使ったhsl2rgb関数
    function hsl2rgb_overlay(h, s, l){
      const hsv = hsv2rgb(h, s, 1);
      l = clamp(0, l, 1);
      return _overlay(hsv.r, hsv.g, hsv.b, l, l, l);
    }

    function hslArray_overlay(h, s, l){
      const obj = hsl2rgb_overlay(h, s, l);
      return [obj.r, obj.g, obj.b];
    }

    // 長さ4未満の指定を4に揃える
    // たとえばrgbだけしか指定しなくてもalphaを1にしてくれる
    function _validateColorInput(col, defaultValue = 1){
      switch(col.length){
        case 0:
          return [defaultValue, defaultValue, defaultValue, defaultValue];
        case 1:
          return [col[0], col[0], col[0], defaultValue];
        case 2:
          return [col[0], col[0], col[0], col[1]];
        case 3:
          return [col[0], col[1], col[2], defaultValue];
      }
      // 4以上の場合は初めの4つでいい
      return col.slice(0, 4);
    }

    // "AA445512"とかそういうのを変換する
    // parseInt("AA",16)とかするみたい。
    function _parseHexToColor(hexString){
      const result = [];
      for(let i=0; i<8; i+=2){
        const h = hexString.slice(i, i+2);
        result.push(parseInt(hexString.slice(i, i+2), 16)/255);
      }
      return result;
    }

    // 色生成関数
    // 結果は常に長さ4の配列になる
    function coulour(...args){
      // argumentsは配列では無いので、配列にする処理が必要。
      const arg = [...arguments];
      if (typeof arg[0] === 'number') {
        // 第一引数が数の場合はそれ以降も数であるとみなす。エラー処理は特に無し。
        return clamp(0, _validateColorInput(arg), 1);
      } else if (Array.isArray(arg[0])) {
        // 配列の場合は配列をそのまま使う。この場合2つ目以降があっても無視される。
        return coulour(...arg[0]);
      } else if (typeof arg[0] === 'string') {
        const identifier = arg[0];

        // 16進数指定を使う場合は文字列以外の情報は使用しない。
        if (identifier[0] === '#') {
          const h = arg[0].slice(1);
          switch(h.length){
            case 0: // default is white.
              return [1,1,1,1];
            case 1: // 16段階グレースケール, 不透明
              return _parseHexToColor(h[0]+h[0]+h[0]+h[0]+h[0]+h[0]+"FF");
            case 2: // 16段階グレースケール, アルファ
              return _parseHexToColor(h[0]+h[0]+h[0]+h[0]+h[0]+h[0]+h[1]+h[1]);
            case 3: // 16段階RGB, 不透明
              return _parseHexToColor(h[0]+h[0]+h[1]+h[1]+h[2]+h[2]+"FF");
            case 4: // 16段階RGB, アルファ
              return _parseHexToColor(h[0]+h[0]+h[1]+h[1]+h[2]+h[2]+h[3]+h[3]);
            case 5: // 16段階RGB, 256段階アルファ
              return _parseHexToColor(h[0]+h[0]+h[1]+h[1]+h[2]+h[2]+h[3]+h[4]);
            case 6: // 256段階RGB, 不透明
              return _parseHexToColor(h+"FF");
            case 7: // 256段階RGB, 16段階アルファ
              return _parseHexToColor(h+h[6]);
            default: // 256段階RGB, アルファ
              return _parseHexToColor(h);
          }
        }

        // 以降、頭以外の引数からなる配列を取ったものを使う
        // ただしarg[1]が配列の場合はそれを使う。たとえば("rgb255", [36, 49, 163])のような使い方。
        // それもできた方がいいでしょう。でないといちいち("rgb255", ...someArrayObject) のように書かなければならないので。
        const col = (Array.isArray(arg[1]) ? arg[1] : arg.slice(1));

        // preset指定を使う場合
        const presetColor = presetColors[identifier];
        if (presetColor !== undefined) {
          // alphaが未指定、または第2引数がinvalidの場合は不透明とする
          if (col.length === 0 || (typeof col[0] !== 'number')) {
            // この場合alphaは1とする
            return [...presetColor, 1];
          } else {
            return [...presetColor, clamp(0, col[0], 1)];
          }
        }

        // hsvなどの色指定を使う場合
        const data = _validateColorInput(col, (identifier === "rgb255" ? 255 : 1));
        // この時点で長さ4なので問題ないね。
        switch(identifier){
          case "rgb":
            // そのまま返す
            return clamp(0, data, 1);
          case "rgb255":
            // 255で割る
            return data.map((x) => clamp(0, x/255, 1));
          case "hsv":
            const hsvColor = hsvArray(...data.slice(0, 3));
            hsvColor.push(data[3]);
            return hsvColor;
          case "hsl":
          case "hsl_soft":
            const hslColor_soft = hslArray_soft(...data.slice(0, 3));
            hslColor_soft.push(data[3]);
            return hslColor_soft;
          case "hsl_overlay":
            const hslColor_overlay = hslArray_overlay(...data.slice(0, 3));
            hslColor_overlay.push(data[3]);
            return hslColor_overlay;
        }
      }
      return [1,1,1,1]; // default is white.
    }

    // 長さ3のrgb形式もあった方がいいよねって話。PBR実装するにあたり用意しました。
    function coulour3(...args){
      return coulour(...args).slice(0, 3);
    }

    function coulour_255(...args){
      const col = coulour(...args);
      for(let i=0; i<4; i++){ col[i] = Math.round(col[i]*255); }
      return col;
    }

    function coulour3_255(...args){
      const col = coulour(...args).slice(0, 3);
      for(let i=0; i<3; i++){ col[i] = Math.round(col[i]*255); }
      return col;
    }

    color.presetColors = presetColors; // 色パレット
    color.hsv2rgb = hsv2rgb;
    color.hsvArray = hsvArray;
    color.hsl2rgb_soft = hsl2rgb_soft;
    color.hslArray_soft = hslArray_soft;
    color.hsl2rgb_overlay = hsl2rgb_overlay;
    color.hslArray_overlay = hslArray_overlay;
    color.coulour = coulour; // 汎用色指定関数
    color.coulour3 = coulour3; // ...の、RGB版
    color.coulour_255 = coulour_255; // ...の、255倍版
    color.coulour3_255 = coulour3_255; // ...の、RGBの255倍版

    return color;
  })();

  const domUtils = (function(){
    const {catchError, TypeErrorCatcher} = foxErrors;
    const utils = {};

    // コンフィグもこの方が楽だろう
    function configElement(elem, options = {}){
      const {style = {}, attr = {}} = options;
      for(const key of Object.keys(style)){
        elem.style.setProperty(key, style[key]);
      }
      for(const key of Object.keys(attr)){
        elem.setAttribute(key, attr[key]);
      }
    }

    function createElement(name, options = {}){
      const elem = document.createElement(name);
      configElement(elem, options);
      return elem;
    }

    function createCanvas(w, h, options = {}){
      const {id = "", dpr = 1} = options;

      const idTest = catchError(() => { TypeErrorCatcher.throw(id, 'string', `id type must be string.`); });
      const dprTest = catchError(() => { TypeErrorCatcher.throw(dpr, 'number', `dpr type must be string.`); });
      if(!idTest || !dprTest){
        console.error('createCanvas failure.');
        return null;
      }

      const cvs = (function(){
        if(id === ""){
          const c = createElement("canvas", options);
          return c;
        }else{
          const c = document.getElementById(id);
          configElement(c, options);
          return c;
        }
      })();
      cvs.setAttribute("width", w * dpr);
      cvs.setAttribute("height", h * dpr);
      cvs.style.setProperty("width", `${w}px`);
      cvs.style.setProperty("height", `${h}px`);
      return cvs;
    }

    // 必要かわかんないけどOffscreenCanvasを作る関数
    // DOMとして使わないならこっちの方がいいかも？
    function createOffscreen(w, h){
      const wTest = catchError(() => {TypeErrorCatcher.throw(w, 'number', `createOffscreen: w type must be number.`);});
      const hTest = catchError(() => {TypeErrorCatcher.throw(h, 'number', `createOffscreen: h type must be number.`);});
      if(!wTest || !hTest){
        console.error('createOffscreen failure.');
        return null;
      }
      return new OffscreenCanvas(w, h);
    }

    // SketchLooper
    // loopだけ（今のところ）
    // 関数は後からでも設定できる
    class SketchLooper{
      constructor(params = {}){
        const {loop = () => {}, safe = false, errorCountLimit = 16, interval = 0} = params;
        this.loopFunction = loop;
        this.safe = safe; // 関数内でErrorが発生したら処理を止める
        this.errorCount = 0;
        this.errorCountLimit = errorCountLimit; // デフォルトでは16回まで。
        this.isLooping = false;
        this.properFrameCount = 0; // 0ベースのカウンタ。ループが実行された場合にそのループ内で処理を実行後に増加させる
        this.animationID = -1; // キャンセル用
        this.lastTimeStump = null;
        this.elapsedMilliSeconds = 0;
        this.properElapsedMilliSeconds = 0;
        this.interval = Math.max(0, Math.floor(interval)); // 実行間隔。0の場合は本来の仕様。たとえば200とすると1秒に5回くらい。
        this.mainFunction = (function(timeStump){
          // elapsedの計算
          if(this.lastTimeStump === null){
            this.lastTimeStump = timeStump;
          }else{
            this.elapsedMilliSeconds = timeStump - this.lastTimeStump;
            this.lastTimeStump = timeStump;
          }

          let executeFlag = false;
          this.properElapsedMilliSeconds += this.elapsedMilliSeconds;
          if(this.interval === 0){
            executeFlag = true;
          }else if(this.properElapsedMilliSeconds > this.interval){
            this.properElapsedMilliSeconds -= this.interval;
            if(this.properElapsedMilliSeconds > this.interval){
              this.properElapsedMilliSeconds = 0;
            }
            executeFlag = true;
          }

          // Errorが出力された場合にループを止める実験
          try{
            // 第一引数はカウンタ、第二引数にstumpを渡す。第三引数にthis？
            if(executeFlag){ this.loopFunction(this.properFrameCount, timeStump, this); }
          }catch(e){
            this.errorCount++;
            // safe:trueの場合、エラーを出してから処理を止める。
            // CustomErrorの場合だけ独自処理
            if(e.name === 'CustomError'){
              console.error(e.message);
            }else{
              console.error(`予期せぬエラー：${e}`);
            }

            if(this.safe || this.errorCount === this.errorCountLimit){
              this.pause();
              this.errorCount = 0;
            }
          }
          if(executeFlag){ this.properFrameCount++; }

          // ループ実行中の場合は継続。loopFunction内部でpauseしてもここで実行されてしまうと無意味。
          // なのでループの実行中かどうかはきちんと確かめる必要がある。
          if(this.isLooping){
            this.animationID = window.requestAnimationFrame(this.mainFunction);
          }
        }).bind(this);
      }
      setLoop(loop){
        this.loopFunction = loop;
        return this;
      }
      execute(){
        if(this.isLooping) return; // 重ね掛け回避
        // エクスキュート
        window.requestAnimationFrame(this.mainFunction);
        this.isLooping = true;
        this.elaspedMilliSeconds = 0;
        this.properElapsedMilliSeconds = 0;
        this.lastTimeStump = null;
      }
      pause(){
        if(!this.isLooping) return; // 重ね掛け回避
        // ポーズ
        window.cancelAnimationFrame(this.animationID);
        this.isLooping = false;
      }
      getElapsed(){
        // 0かもしくは経過ミリ秒数
        return this.elapsedMilliSeconds;
      }
      loopSwitch(){
        // 使う場合はthisを特定するためにbindを使うのを忘れずに。
        if(this.isLooping){
          this.pause();
        }else{
          this.execute();
        }
      }
    }

    // fireでサクッとドムコン
    // runでサクッと恒常ループ
    // looperでサクッとルーパー取得
    class SketchRunner{
      constructor(params = {}){
        this.sketchLooper = new SketchLooper(params);
      }
      get looper(){
        return this.sketchLooper;
      }
      fire(sketch){
        document.addEventListener('DOMContentLoaded', sketch);
      }
      run(loopFunction){
        this.looper.setLoop(loopFunction);
        this.looper.execute();
      }
      static create(){
        return new this(...arguments);
      }
    }

    class EasyConsole{
      constructor(options = {}){
        const {
          maxHeight = '30%',
          backgroundColor = {},
          color:defaultTextColor = 'white'
        } = options;
        const {
          left:leftBackgroundColor = `rgba(0,0,0,1.0)`,
          right:rightBackgroundColor = `rgba(0,0,128,0.8)`
        } = backgroundColor;

        const p = createElement('p', {style:{
          'font-family':"'メイリオ', 'Meiryo', sans-serif",
          'font-size':'18px',
          'line-height':'26px',
          position:'fixed',
          color:defaultTextColor,
          background:`linear-gradient(to right, ${leftBackgroundColor}, ${rightBackgroundColor}`,
          margin:0,
          padding:'10px',
          left:0,
          bottom:0,
          height:'fit-content',
          'max-height': maxHeight,
          overflow:'auto',
          'overflow-wrap':'anywhere', // 改行
          'scrollbar-width':'none',
          display:'block',
        }});

        document.body.appendChild(p);

        const cfg = createElement('div',{
          style:{
            padding:'1px 4px',
            position:'fixed',
            left:0,
            top:0,
            background:'linear-gradient(to right, rgba(0,0,0,0.9), rgba(0,0,128,0.9))',
            color:'white'
          }
        });

        const cb_visible = createElement('div');
        const cb_active = createElement('div');
        const cb_clear = createElement('div');

        const input_visible = createElement('input', {
          style:{margin:'1px'},
          attr:{type:'checkbox', id:'visible', checked:''}
        });
        const label_visible = createElement('label', {
          style:{
            margin:'5px',
            'font-family':"'メイリオ', 'Meiryo', sans-serif",
            'font-size':'18px',
            'font-style':'italic',
            'user-select':'none'
          },
          attr:{for:'visible'}
        });
        label_visible.innerText = 'visible';

        const input_active = createElement('input', {
          style:{margin:'1px'},
          attr:{type:'checkbox', id:'active', checked:''}
        });
        const label_active = createElement('label', {
          style:{
            margin:'5px',
            'font-family':"'メイリオ', 'Meiryo', sans-serif",
            'font-size':'18px',
            'font-style':'italic',
            'user-select':'none'
          },
          attr:{for:'active'}
        });
        label_active.innerText = 'active';

        const button_clear = createElement('button', {
          style:{
            width:'64px',
            height:'30px',
            margin:'5px',
            'font-family':"'メイリオ', 'Meiryo', sans-serif",
            'font-size':'18px',
            'font-style':'italic',
            'user-select':'none',
            background:`rgb(0,96,64)`,
            color:'white'
          }
        });
        button_clear.innerText = 'clear';

        cb_visible.appendChild(input_visible);
        cb_visible.appendChild(label_visible);
        cb_active.appendChild(input_active);
        cb_active.appendChild(label_active);
        cb_clear.appendChild(button_clear);
        cfg.appendChild(cb_visible);
        cfg.appendChild(cb_active);
        cfg.appendChild(cb_clear);
        document.body.appendChild(cfg);

        this.p = p;
        this.content = ``;
        this.active = true;

        const cb0 = input_visible;
        cb0.addEventListener("change", (e) => {
          if(cb0.checked){
            this.show();
          }else{
            this.hide();
          }
        });
        const cb1 = input_active;
        cb1.addEventListener("change", (e) => {
          if(cb1.checked){
            this.activate();
          }else{
            this.inActivate();
          }
        });
        const cb2 = button_clear;
        cb2.addEventListener('click', (e) => {this.clear();});
      }
      show(){
        this.p.style.display = "block";
        this.updateText();
      }
      hide(){
        this.p.style.display = "none";
      }
      activate(){
        this.active = true;
      }
      inActivate(){
        this.active = false;
      }
      updateText(){
        // innerHTMLでないと色を変えられないので変更
        this.p.innerHTML = `${this.content.replaceAll('\n', '<br>')}`;
        // 更新時にスクロールする
        this.p.scrollTop = this.p.scrollHeight - this.p.offsetHeight;
      }
      clear(){
        this.content = ``;
        this.updateText();
      }
      addText(txt, style = {}){
        if(!this.active)return;
        const spanTag = EasyConsole.createStyledSpanTag(style);
        this.content = `${this.content}${spanTag}${txt.toString()}</span>\n`;
        this.updateText();
      }
      writeText(txt, style = {}){
        if(!this.active)return;
        const spanTag = EasyConsole.createStyledSpanTag(style);
        this.content = `${spanTag}${txt.toString()}</span>\n`;
        this.updateText();
      }
      getContent(){
        // タグ情報とか欲しいならこっち
        return this.content;
      }
      getText(){
        // pタグのinnerTextを取得してそれを返す仕組みにすればいいんだよな
        // 色情報とかはgetContentで取ればいい
        return this.p.innerText;
      }
      static createStyledSpanTag(style = {}){
        const styles = Object.keys(style);
        let styleDescription = '';
        for(const styleName of styles){
          if(EasyConsole.styleList[styleName] === undefined){ continue; }
          const properStyleName = EasyConsole.styleList[styleName];
          styleDescription += `${properStyleName}:${style[styleName]};`;
        }
        if(styleDescription.length > 0){
          return `<span style='${styleDescription}'>`;
        }
        return '<span>';
      }
    }
    // 今のところいじれるのはcolor,fontWeight,fontFamily,fontStyle,fontSizeの5つ。このくらいでいいと思うよ。
    EasyConsole.styleList = {
      color:'color', fontWeight:'font-weight', fontFamily:'font-family', fontSize:'font-size', fontStyle:'font-style'
    };

    utils.configElement = configElement;
    utils.createElement = createElement;
    utils.createCanvas = createCanvas;
    utils.createOffscreen = createOffscreen;
    utils.SketchLooper = SketchLooper;
    utils.SketchRunner = SketchRunner;
    utils.EasyConsole = EasyConsole;

    return utils;
  })();

  // ------------------------------------------------------------------------------------------------------------------------------------------ //

  // utility. ユーティリティ。DamperやClockなどはここ。色関連も。文字列とかはこっちかもしれない。
  // ローディング関連もここに集めよう。他のあれこれが必要なく独立しているものは全部ここ。
  const foxUtils = (function(){
    const {NaNErrorCatcher} = foxErrors;
    const utils = {};

    // Damper.
    // 減衰を表現するためのツール
    // 生成時に個別に名前の列挙で用意して各々のagentに名前でアクセスして使う。actionで値を加算する。基本的にインタラクションで実行する。
    // 加算する際のfactorを決めることができるし上限値と下限値も決められる。これらは速度に当たる。要はactionとはapplyForceである。
    // setMainでそれらの値で何をするのかを登録し(this引数)、executeで毎フレーム実行する。updateは個別の処理だが
    // applyAllでまとめて指定することもできる。pause/startで一時的に値の更新や減衰が起きないようにできる。
    // isActive()でいずれかのdamperがvalue0かどうか調べられる。falseなら全部0ということ。
    class Damper{
      constructor(){
        this.dampers = {};
        const args = [...arguments];
        if(args.length > 0){
          for(const name of args){
            this.regist(name);
          }
        }
        this.main = (t) => {}; // 引数は自分
      }
      regist(name = "default"){
        // name:管理用ネーム
        // upper/lowerRange:作用値の限界
        // actionCoeff:作用させる際の係数. デフォルトは1. なので場合によっては不要。
        // dampCoeff:毎フレームの減衰値
        // threshold:ゼロとみなす閾値
        // value:取得すべき値
        // pause:一時的にactionとupdateをしないようにできる
        this.dampers[name] = {
          name, upperRange:Infinity, lowerRange:-Infinity,
          actionCoeff:1, dampCoeff:0.85, threshold:1e-6,
          value:0, pause:false
        }
        return this;
      }
      getValue(name){
        // 値の取得。これをexecute内で実行することでmainFunctionを実行する形。
        const damp = this.dampers[name];
        if(damp === undefined) return;
        return damp.value;
      }
      config(name, params = {}){
        const damp = this.dampers[name];
        if(damp === undefined) return;
        const keywords = [
          "upperRange", "lowerRange", "actionCoeff", "dampCoeff", "threshold"
        ];
        // 未定義でないものだけ更新
        for(const keyword of keywords){
          if(params[keyword] !== undefined){
            damp[keyword] = params[keyword];
          }
        }
        return this;
      }
      setMain(mainFunction){
        this.main = mainFunction;
        return this;
      }
      execute(){
        // 引数は自分
        this.main(this);
        return this;
      }
      action(name, inputValue = 0){
        // 値で更新する（不定期）
        const damp = this.dampers[name];
        if(damp === undefined) return;
        if(damp.pause) return;
        damp.value += inputValue * damp.actionCoeff;
        return this;
      }
      update(name){
        // 減衰、閾値によるリセット判定（毎フレーム）
        const damp = this.dampers[name];
        if(damp === undefined) return;
        if(damp.pause) return;
        damp.value *= damp.dampCoeff;
        damp.value = Math.max(Math.min(damp.value, damp.upperRange), damp.lowerRange);
        if(Math.abs(damp.value) < damp.threshold){
          damp.value = 0;
        }
        return this;
      }
      reset(name){
        // 強制的に0にする
        const damp = this.dampers[name];
        if(damp === undefined) return;
        damp.value = 0;
        return this;
      }
      pause(name){
        // 動作停止
        const damp = this.dampers[name];
        if(damp === undefined) return;
        if(damp.pause) return;
        damp.pause = true;
        return this;
      }
      start(name){
        // 動作再開
        const damp = this.dampers[name];
        if(damp === undefined) return;
        if(!damp.pause) return;
        damp.pause = false;
        return this;
      }
      applyAll(actionName, targets = []){
        // targetsで適用範囲を配列形式で決められる。未指定の場合はすべて。
        if(targets.length === 0){
          for(const name of Object.keys(this.dampers)){
            this[actionName](name);
          }
        }else{
          for(const name of targets){
            this[actionName](name);
          }
        }
        return this;
      }
      isActive(){
        for(const name of Object.keys(this.dampers)){
          const damp = this.dampers[name];
          if(Math.abs(damp.value) > 0) return true;
        }
        return false;
      }
    }

    // ArrayWrapper
    // 普通に作れる。fromとofは以降のメソッドに継承される。
    // 作った後で中身をそのまま出力しないと面倒なことになるので一工夫してる。
    class ArrayWrapper extends Array{
      constructor(){
        super(...arguments);
      }
      static from(){
        // fromで配列を作った後、それを持つLoopArrayを構成すればいい。
        const b = Array.from(...arguments);
        const c = new this();
        c.push(...b);
        return c;
      }
      static of(){
        // fromで配列を作った後、それを持つLoopArrayを構成すればいい。
        // もしこれを元に作ってしまうと例の問題が発生してしまう。
        const b = Array.of(...arguments);
        const c = new this();
        c.push(...b);
        return c;
      }
    }

    // indexに自由に整数を指定でき、いわゆる「mod」でindexを割り出して出力する。
    // シンプルだが状況によっては非常に強力
    class LoopArray extends ArrayWrapper{
      constructor(){
        super(...arguments);
      }
      get(index){
        if(this.length === 0){ return null; }
        const L = this.length;
        if(index > 0){
          return this[index % L];
        }else if(index < 0){
          return this[(L - (-index % L)) % L];
        }
        return this[0];
      }
      static from(){
        return super.from(...arguments);
      }
      static of(){
        return super.of(...arguments);
      }
    }

    // resetの際にtrueを指定すると延々と値を出力し続ける
    // loopがfalseの場合はresetしない限りnull出すだけの代物になる
    // 区切りが分かることが重要
    // 旧SweepArrayの役割はこれが果たせるので、廃止する。
    class RoundRobinArray extends ArrayWrapper{
      constructor(){
        super(...arguments);
        this.loop = false;
        this.index = 0;
        this.returnable = false; // 終了フラグ
      }
      reset(loop = false){
        this.loop = loop;
        this.index = 0;
        if(this.length > 0){
          this.returnable = true;
        }
      }
      pick(){
        if(this.length === 0){ return null; }
        const L = this.length;
        if(this.index >= L){
          return null;
        }
        const v = this[this.index];
        this.index++;
        if(this.index >= L){
          if(this.loop){
            // ここはloop前提のため、引数にtrueを指定しなければならない。
            // 止まってしまう。事前に気づけて良かった。
            this.reset(true);
          }else{
            // loopでないなら終了した場合にフラグを折る
            this.returnable = false;
          }
        }
        return v;
      }
      isReturnable(){
        return this.returnable;
      }
      static from(){
        return super.from(...arguments);
      }
      static of(){
        return super.of(...arguments);
      }
    }

    // RandomChoiceArray.
    // 通常の配列と同じように作れる。fromやtoでも作れる。
    // resetでランダムindex配列が生成されそれに従って順繰りに取られていく
    // resetの際にtrueを指定すると際限なくランダム値を出し続ける
    class RandomChoiceArray extends ArrayWrapper{
      constructor(){
        super(...arguments);
        this.loop = false;
        this.indices = [];
        this.returnable = false; // 終了フラグ
      }
      reset(loop = false){
        this.loop = loop;
        this.indices.length = 0;
        const L = this.length;
        if(L === 0) return;
        // 長さが1以上の場合にフラグを立てる
        this.returnable = true;
        // 雑にシャッフル。普通にやるわ。
        const src = Array.from(".".repeat(L), (x, i) => { return {value:i, seed:Math.random()}; });
        src.sort((a, b) => a.seed - b.seed);
        this.indices = src.map(u => u.value);
      }
      pick(){
        if(this.length === 0){ return null; }
        if(this.indices.length === 0){
          return null;
        }
        const v = this[this.indices.pop()];
        if(this.indices.length === 0){
          if(this.loop){
            // ここはloop前提のため、引数にtrueを指定しなければならない。
            // 止まってしまう。事前に気づけて良かった。
            this.reset(true);
          }else{
            // loopでないなら終了した場合にフラグを折る
            this.returnable = false;
          }
        }
        return v;
      }
      isReturnable(){
        return this.returnable;
      }
      static from(){
        return super.from(...arguments);
      }
      static of(){
        return super.of(...arguments);
      }
    }

    // 備考
    // SweepArrayはRoundRobinArrayに含まれるので廃止
    // BooleanArrayはeveryとsomeで同じことができるので廃止
    // CrossReferenceArrayのコンストラクタについては、あれは空っぽ前提で運用する（Gunも同様）ので、
    // 当面はArrayWrapperの枠組みで取り扱う必要は無い。
    // addに相当するメソッドも廃止。pushでいい。restのような余計な変数も不要。

    // CrossReferenceArray.
    class CrossReferenceArray extends Array{
      constructor(){
        super();
      }
      add(){
        const elements = (Array.isArray(arguments[0]) ? arguments[0] : [...arguments]);
        for(const e of elements){
          this.push(e);
          e.belongingArray = this; // 所属配列への参照
        }
      }
      remove(element){
        let index = this.indexOf(element, 0);
        // indexOfはelementが未定義の場合-1を返す。みつからなくても-1を返す。
        // そしてsplice(-1,1)でも要素は排除されるのでまずい。-1の場合は何もせず抜ける。
        if(index < 0){ return; }
        this.splice(index, 1); // elementを配列から排除する
      }
      loop(methodName, args = []){
        if(this.length === 0){ return; }
        // methodNameには"update"とか"display"が入る。まとめて行う処理。
        for(let i = 0; i < this.length; i++){
          this[i][methodName](...args);
        }
      }
      loopReverse(methodName, args = []){
        if(this.length === 0){ return; }
        // 逆から行う。排除とかこうしないとエラーになる。もうこりごり。
        for(let i = this.length - 1; i >= 0; i--){
          this[i][methodName](...args);
        }
      }
      clear(){
        this.length = 0;
      }
    }

    // life:寿命。mode:autoの場合に消えるまでの時間として使う。
    // progress:寿命の進行。0->1と増える。
    // elapsed:経過時間。discreteの場合はカウント、continuousの場合は経過ミリ秒
    // type:カウント制か時間制か
    // mode:manualの場合、こっちで明示的にkillする必要がある。もちろんkillしないでずーっと飛び回らせる選択肢もある。
    // それ以外のパラメータを自由に設定し、メソッド内で使える。
    // 役に立つかわかんないけどpause/start/switchActiveStateを追加。何らかの使い道はあるでしょう。
    // delayとvanishを追加。delayは正規のprogress前の処理。progressは-1～0と推移。
    // vanishは正規のprogress後の処理。progressは1～2と推移。remove判定はlife+vanishまでとする。
    class Bullet{
      constructor(params = {}){
        this.life = 1; // 寿命
        this.delay = 0; // ディレイを追加。
        this.vanish = 0; // 余り。たとえば30の場合life+30で消える。
        this.type = 'discrete'; // discrete/continuous
        this.mode = 'auto'; // auto/manual
        this.group = 'default'; // groupによって処理を分けたい場合。
        // 要はこのタイミングでしか上書きできないということ。上記6種類のみ可能。
        // あと独自パラメータについても予約されてるこれらに関しては不可とする。特にバリデーションはしない。好きに。
        for(const [key, value] of Object.entries(params.construct)){
          this[key] = value; // 黒魔術
          // delayは負の数禁止
          if(key === 'delay'){ this[key] = Math.max(0, value); }
          // vanishも負の数禁止
          if(key === 'vanish'){ this[key] = Math.max(0, value); }
        }
        // progressとelapsedは上書きされると困るのでこっちで定義する。
        this.elapsed = -this.delay;
        this.timeStump = window.performance.now() + this.delay;
        this.pauseTimeStump = 0; // pause用
        // progressですが...elapsedが負の場合は逆progressとする。つまり-1～0ということ。
        this.progress = (this.delay > 0 ? this.elapsed / this.delay : this.elapsed / this.life);

        const {init = () => {}, update = () => {}, display = () => {}, remove = () => {}} = params;
        init(this);
        this.updateFunction = update;
        this.displayFunction = display;
        this.removeFunction = remove;

        this.active = true; // pause用
        // methodsの中を見る
        const {methods = {}} = params;
        // この中身は関数...のものだけフェッチして、keyが名前で、valueはthisをbindする形で登録される。
        for(const [name, func] of Object.entries(methods)){
          if(typeof func !== 'function') continue;
          //this[name] = () => { func(this); };
          // Bulletのカスタム関数を個別で呼び出す場合「に限り」、オブジェクト形式で引数を渡せるようにする
          this[name] = (customParameters = {}) => { func(this, customParameters); };
        }
        //if(this.type === 'continuous'){ this.timeStump = window.performance.now(); }
      }
      calcProgress(){
        // 処理は異なる
        if(this.type === 'continuous'){
         this.elapsed = window.performance.now() - this.timeStump;
        }
        if(this.type === 'discrete'){
          this.elapsed++;
        }
        // delayやvanishが正の場合は特別な処理でprogressを扱いやすくする
        if(this.delay > 0 && (this.elapsed < 0)){
          this.progress = this.elapsed / this.delay;
        }else if(this.vanish > 0 && (this.life < this.elapsed)){
          this.progress = 1 + (this.elapsed - this.life) / this.vanish;
        }else{
          this.progress = this.elapsed / this.life;
        }
      }
      update(){
        // activeでない場合は実行しない
        if(!this.active) return;
        this.updateFunction(this);
        this.calcProgress();
      }
      display(){
        // activeでなくても実行されることが想定されているので、実行内容に注意してください
        this.displayFunction(this);
      }
      remove(){
        // activeでない場合は実行しない
        if(!this.active) return;
        if(this.mode === 'manual') return;
        //if(this.progress < 1) return;
        // vanishの分の猶予を用意して表現に使う
        if(this.elapsed < this.life + this.vanish) return;
        this.removeFunction(this);
        this.kill();
      }
      kill(){
        // activeでなくともkillは実行できる
        // gunのremoveを使わないように仕様変更
        const gun = this.belongingArray;
        const index = gun.indexOf(this, 0);
        if(index < 0){ return; }
        gun.splice(index, 1);
        //this.belongingArray.remove(this);
      }
      pause(){
        // 重ね掛け回避
        if(!this.active) return;
        this.active = false;
        // discreteの場合、特にすることは無い
        if(this.type === 'continuous'){
          this.pauseTimeStump = window.performance.now();
        }
      }
      start(){
        // 重ね掛け回避
        if(this.active) return;
        this.active = true;
        // discreteの場合、特にすることは無い。
        if(this.type === 'continuous'){
          this.timeStump += window.performance.now() - this.pauseTimeStump;
        }
      }
      switchActiveState(){
        // switch active state.
        if(this.active){
          this.pause();
        }else{
          this.start();
        }
      }
      gun(){
        // 親にアクセスして自分の情報からなんか作らせたい場合があるかもしれないですね。
        // 他のgunかもしれないけれど。分裂とか表現したい場合に使う。
        return this.belongingArray;
      }
    }

    // registWeaponは文字通り、いわゆるfactory（オブジェクトを生成する関数の俗称）のみ登録可とする
    // fireは文字列と引数族からなるが引数はBulletでも設計図でもごちゃまぜの配列でもいい
    // 文字列の場合は関数(weapon)を呼び出してそれで作る
    // それとは別にfireSingle,fireMulti,fireBulletsはオブジェクト、オブジェクト配列、配列限定のエラー処理無しの簡易版
    // fireWeaponSingle, fireWeaponMulti, fireWeaponBulletsはそのweapon版。
    // 使うのは用途を明示したい場合、もしくは場合分けがネックになる場合。
    // ...
    // たとえばBulletが親のGunにアクセスして自身の位置情報を元にさらなるBulletを生成したりできる。
    // 余談だが、なぜBulletを渡すこともできるかというと、コードサイドでBulletを保持してmanual modeにして
    // 勝手な都合でkillしたり出来るからである。柔軟に何でもできるように作られている。
    // ...
    // 仕様変更でfire系がBulletを返すようにした。理由はBulletクラスを使わなくてもBulletを扱いたい場合があるため。
    // Bulletに直接命令を下したい場合に不便なのだ。
    class Gun extends CrossReferenceArray{
      constructor(params = {}){
        super();
        this.muzzle = true; // 銃口が開いている状態。
        this.weapons = {};
      }
      muzzleOn(){
        this.muzzle = true;
      }
      muzzleOff(){
        this.muzzle = false;
      }
      switchMuzzle(){
        this.muzzle = !this.muzzle;
      }
      registWeapon(key = 'fire', weapon = ()=>{}){
        if(typeof weapon !== 'function'){
          console.error("登録できるのは関数のみです");
          return;
        }
        this.weapons[key] = weapon;
      }
      fire(){
        // 銃口が閉じていたら発砲しない
        if(!this.muzzle) return null;

        // 戻り値をBulletにするように仕様変更
        const args = [...arguments];
        if(args[0] === null) return;
        const target = args[0];

        if(typeof target === 'string'){
          // 文字列の場合はそこからweapon(関数)を引き出す
          const weapon = this.weapons[target];
          if(weapon === undefined) return;
          args.shift();
          return this.fire(weapon, ...args);
        }else if(typeof target === 'function'){
          // 関数が戻すのはオブジェクトか、Bulletか、その配列。
          // 引数だけ出して再帰
          // なお第二引数で生成したりできる
          if(args[1] === undefined){
            const b = target();
            return this.fire(b);
          }else{
    		    args.shift();
            const b = target(...args);
            return this.fire(b);
          }
        }else{
          // 結局すべてここに帰着される
          // 要するに第一引数にオブジェクト配列を置いたりできる
          // いろんな書き方ができるかと思います
          if(Array.isArray(target)){
            const bullets = [];
            for(const b of target){
              if(b === null) continue;
              if(b instanceof Bullet){
                //this.add(b);
                bullets.push(b);
              }else{
                //this.add(new Bullet(b));
                bullets.push(new Bullet(b));
              }
              this.add(bullets);
              return bullets;
            }
          }else{
            if(target instanceof Bullet){
              this.add(target);
              return target;
            }else{
              const newBullet = new Bullet(target);
              this.add(newBullet);
              return newBullet;
            }
          }
        }
      }
      fireSingle(obj){
        // 銃口が閉じていたら発砲しない
        if(!this.muzzle) return null;

        // Bulletの設計図1つのみ。
        const newBullet = new Bullet(obj);
        //this.add(new Bullet(obj));
        this.add(newBullet);
        return newBullet;
      }
      fireMulti(data){
        // 銃口が閉じていたら発砲しない
        if(!this.muzzle) return null;

        // Bulletの設計図の配列。
        const bullets = [];
        for(const obj of data){
          bullets.push(new Bullet(obj));
          //this.add(new Bullet(obj));
        }
        this.add(bullets);
        return bullets;
      }
      fireBullets(bullets){
        // 銃口が閉じていたら発砲しない
        if(!this.muzzle) return null;

        // Bulletの配列。事前に作っておきたい場合向け。
        this.add(bullets);
        return bullets;
      }
      fireWeaponSingle(name){
        // 銃口が閉じていたら発砲しない
        if(!this.muzzle) return null;

        // 武器を使う。引数は設計図が1つ。
        const args = [...arguments];
        args.shift();
        const obj = this.weapons[name](...args);
        const newBullet = new Bullet(obj);
        this.add(newBullet);
        return newBullet;
      }
      fireWeaponMulti(name){
        // 銃口が閉じていたら発砲しない
        if(!this.muzzle) return null;

        // 武器を使う。引数は設計図の配列。Bulletは1つも無し。
        const args = [...arguments];
        args.shift();
        const objs = this.weapons[name](...args);
        const bullets = [];
        for(const obj of objs){
          //this.add(new Bullet(obj));
          bullets.push(new Bullet(obj));
        }
        this.add(bullets);
        return bullets;
      }
      fireWeaponBullets(name){
        // 銃口が閉じていたら発砲しない
        if(!this.muzzle) return null;

        // 武器を使う。戻り値はすべてBullet. 事前に作っておきたい場合向け。
        const args = [...arguments];
        args.shift();
        const bullets = this.weapons[name](...args);
        this.add(bullets);
        return bullets;
      }
      remove(groupName){
        if(arguments.length === 0){
          // ここもおそらくloopReverseでないと意図した挙動にならない可能性がある
          this.loopReverse("remove");
          return;
        }
        if(typeof(groupName) === 'string'){
          // 複数まとめて削除するときはloopReverse, これ鉄則。
          for(let k=this.length-1; k>=0; k--){
            if(this[k].group !== groupName) continue;
            this.splice(k, 1);
          }
        }else{
          // groupNameのところに要素がある場合はCrossReferenceArrayのそれと同じ処理とする
          const index = this.indexOf(groupName, 0);
          if(index >= 0){
            this.splice(index, 1);
          }
        }
      }
      execute(method, groupName){
        // bulletに設定したメソッドを適用する形。なんでもあり。
        if(arguments.length === 0) return;
        if(arguments.length === 1){
          this.loopReverse(method);
          return;
        }
        // 逆順で適用する
        for(let i=this.length-1; i>=0; i--){
          const b = this[i];
          if(b.group !== groupName) continue;
          if(b[method] === undefined) continue;
          b[method]();
        }
      }
      getBullets(groupName = ""){
        // 指定したグループのBulletをまとめて取得
        if(arguments.length === 0){
          return this;
        }
        return this.filter((b) => (b.group === groupName));
      }
      count(groupName = ""){
        // 指定したグループのBulletの個数を取得
        return this.getBullets(...arguments).length;
      }
    }

    // killも追加で。
    const derivedMethodsFromBullet = ["display", "update", "pause", "start", "switchActiveState", "kill"];
    for(const method of derivedMethodsFromBullet){
      Gun.prototype[method] = (function(groupName){
        // この場合thisはGunのインスタンスになる。
        // 引数が無い場合は全てに適用する
        if(arguments.length === 0){
          // killだけはloopReverseでないと意図した挙動にならない。
          // 他のメソッドはリバーシブルなので全部loopReverseにしてしまえばいい。
          this.loopReverse(method);
          return;
        }
        // 引数がある場合はグループに対して適用する
        if(typeof(groupName) === 'string'){
          // こっちもリバースにしろや！！！これでkillも含めて全てに適用できる。
          for(let i=this.length-1; i>=0; i--){
            const b = this[i];
            if(b.group !== groupName) continue;
            b[method]();
          }
        }
      });
    }

    // Tree.
    // 親はparentで子はSweepArrayで管理。要するに走査前提。ヒエラルキー前提。一応、depthも備えてある。
    // scanningのstatic関数があり、これを使って色々できる仕組み。
    class Tree{
      constructor(){
        this.childs = new RoundRobinArray();
        //this.childs = new SweepArray();
        this.parent = null;
        this.depth = 0;
      }
      initialize(){
        this.childs.length = 0;
        this.parent = null;
        this.depth = 0;
        return this;
      }
      setDepth(d){
        this.depth = d;
        return this;
      }
      getDepth(){
        return this.depth;
      }
      setParent(p){
        this.parent = p;
        return this;
      }
      getParent(){
        return this.parent;
      }
      addChild(c){
        this.childs.push(c);
        c.setParent(this);
        return this;
      }
      pick(){
        return this.childs.pick();
      }
      reset(){
        this.childs.reset();
        return this;
      }
      getIndex(){
        return this.childs.index;
      }
      static scan(nodeTree, action = {}){
        const {firstArrived = () => {}, lastArrived = () => {}} = action;

        let curTree = nodeTree;

        const stuck = [];
        while(true){
          // 最初に到達したときになんかやりたい
          if(curTree.getIndex() === 0){
            firstArrived(curTree);
          }
          const nextTree = curTree.pick();
          if(nextTree === null){
            // nextTreeがnullというのは要するにどんづまりなので、
            // 結果に依らずこのときのcurTreeはresetしていいと思う
            curTree.reset();
            lastArrived(curTree); // こっちのような気がするし、多分そう。
            // lastArrivedの方はskin-meshにも出てこないし問題ないはず
            if(stuck.length === 0){
              break;
            }else{
              // 最後に到達したときになんかやりたい
              //lastArrived(curTree);
              curTree = stuck.pop();
            }
          }else{
            stuck.push(curTree);
            curTree = nextTree;
          }
        }
      }
    }

    // Vertice.
    // グラフという概念の「頂点」の抽象化。自分の観点から見た場合の。それは自分の中ではプレツリー（木の前段階）なので、
    // treeを持たせてある。というかtreeにヒエラルキーを与える関数を付随させている。通常ヒエラルキーはaddChildで動的に構成するが、
    // グラフ構造を援用して構築できるようにもした方がいい。connectedはEdgeの集合。
    // イベントを追加しました。
    // --createTreeのイベント挿入--
    // finishEvent: curのみで、最後（＝最初）の頂点
    // confirmEvent: 辺確定時。新しい辺の根元と先っちょがcurとnext,つなぐ辺がedge.
    // removeEvent: 辺消去時。消去する辺の根元がcurで先っちょがnextで消す辺がedge.
    // backEvent: 出戻り時。元の頂点がcurで行き先がnext.edgeは無し。
    // --createHierarchyのイベント挿入--
    // finishEvent: createTreeと同じ
    // setDepthEvent: curでその頂点。depthを記録する。
    // forwardEvent: createTreeの辺確定と同じ感じ
    // backEvent: createTreeのバックと同じ感じ
    class Vertice{
      constructor(tree = new Tree()){
        this.dirtyFlag = false;
        //this.connected = new RandomChoiceArray();
        //this.branches = new SweepArray();
        this.connected = new RandomChoiceArray();
        this.branches = new RoundRobinArray();
        this.tree = tree;
        // ヒエラルキー用プロパティ。
        // ヒエラルキーを作るたびにまとめて更新されるので特にリセットする必要は
        // 無いと思う
        this.parent = null;
        this.parentBranch = null;
      }
      setTree(tree){
        this.tree = tree;
        return this;
      }
      initialize(){
        this.connected.length = 0;
        this.connected.reset();
        return this;
      }
      branchInitialize(){
        this.branches.length = 0;
        this.branches.reset();
        return this;
      }
      treeInitialize(){
        this.tree.initialize();
        this.tree.reset();
        return this;
      }
      regist(e){
        // addを使うことで追加のたびにrestが更新される。
        //this.connected.add(e);
        // pushでええんや。
        this.connected.push(e);
        return this;
      }
      reset(){
        // dirtyFlagをリセットする
        this.dirtyFlag = false;
        // connectedとbranchesもリセットする
        this.connected.reset();
        this.branches.reset();
        return this;
      }
      checked(){
        // チェックしたかどうかを調べる
        return this.dirtyFlag;
      }
      check(){
        // dirtyFlagをオンにする
        this.dirtyFlag = true;
        return this;
      }
      static createTree(nodeVertice, params = {}){
        // removeEventに改名
        const {finishEvent = ()=>{}, removeEvent = ()=>{}, confirmEvent = ()=>{}, backEvent = ()=>{}} = params;
        let curVertice = nodeVertice;
        curVertice.check();

        const stuck = [];
        while(true){
          const connectedEdge = curVertice.connected.pick();
          if(connectedEdge === null){
            // ここのタイミングでリセット可能
            curVertice.connected.reset();
            if(stuck.length === 0){
              // ここで終了時イベント
              finishEvent({cur:curVertice, next:null, edge:null});
              break;
            }else{
              const backVertice = stuck.pop();
              backEvent({cur:curVertice, next:backVertice, edge:null});
              curVertice = backVertice;
            }
          }else{
            const edgeIsAlreadyChecked = connectedEdge.checked();
            connectedEdge.check();
            const nextVertice = connectedEdge.getOppositeVertice(curVertice);
            if(nextVertice.checked()){
              // 辺消去時イベントは辺が消去されるタイミングでのみ実行する
              if(!edgeIsAlreadyChecked){
                removeEvent({cur:curVertice, next:nextVertice, edge:connectedEdge});
              }
              continue;
            }
            curVertice.branches.push(connectedEdge);
            nextVertice.branches.push(connectedEdge);
            nextVertice.check();
            stuck.push(curVertice);
            // connectedEdgeがnullでないなら辺確定時イベントを実行する
            confirmEvent({cur:curVertice, next:nextVertice, edge:connectedEdge});
            curVertice = nextVertice;
          }
        }
      }
      static createHierarchy(nodeVertice, params = {}){
        const {finishEvent = ()=>{}, setDepthEvent = ()=>{}, backEvent = ()=>{}, forwardEvent = ()=>{}} = params;

        let curVertice = nodeVertice;
        curVertice.check();
        curVertice.parent = null;
        curVertice.parentBranch = null;

        let curDepth = 0;

        const stuck = [];
        while(true){
          if(curVertice.branches.index === 0){
            // 初回訪問時にdepthを記録する
            curVertice.tree.setDepth(curDepth);
            setDepthEvent({cur:curVertice, depth:curDepth});
          }
          const branch = curVertice.branches.pick();
          if(branch === null){
            // ここでリセットできる
            curVertice.branches.reset();
            if(stuck.length === 0){
              finishEvent({cur:curVertice, next:null, edge:null});
              break;
            }else{
              const backVertice = stuck.pop();
              backEvent({cur:curVertice, next:backVertice, edge:null});
              curVertice = backVertice;
              curDepth--;
            }
          }else{
            //e.check(); // checkするのはVerticeだけでOKです。
            const nextVertice = branch.getOppositeVertice(curVertice);
            if(nextVertice.checked()){
              continue;
            }
            nextVertice.check();

            curVertice.tree.addChild(nextVertice.tree);
            nextVertice.parent = curVertice;
            nextVertice.parentBranch = branch;

            stuck.push(curVertice);
            forwardEvent({cur:curVertice, next:nextVertice, edge:branch});
            curVertice = nextVertice;
            curDepth++;
          }
        }
      }
    }

    // Edgeはグラフ理論における「辺」でVertice同士をつなぐもの。これがないと木を構築できない。
    class Edge{
      constructor(v0, v1){
        this.dirtyFlag = false;
        this.vertices = [v0, v1];
        v0.regist(this);
        v1.regist(this);
      }
      getVertices(){
        return this.vertices;
      }
      getOppositeVertice(v){
        if(v === this.vertices[0]){
          return this.vertices[1];
        }else if(v === this.vertices[1]){
          return this.vertices[0];
        }
        return null;
      }
      reset(){
        this.dirtyFlag = false;
        return this;
      }
      checked(){
        return this.dirtyFlag;
      }
      check(){
        this.dirtyFlag = true;
        return this;
      }
    }

    function _bitSeparate16(n){
      n = ((n<<8)|n) & 0x00ff00ff;
      n = ((n<<4)|n) & 0x0f0f0f0f;
      n = ((n<<2)|n) & 0x33333333;
      n = ((n<<1)|n) & 0x55555555;
      return n;
    }

    function morton16(a,b){
      const m = _bitSeparate16(a);
      const n = _bitSeparate16(b);
      return m|(n<<1);
    }

    function morton16Symmetry(a, b){
      return morton16(Math.min(a, b), Math.max(a, b));
    }

    /*
      union findの基本的な使い方
      queryは整数の列ですね
      nは総数です
      queryは長さ2の整数組の配列です
      その長さ2の両者がつながり、結果的にすべてまとまる仕組みです
      それだけの処理です
      まとまりはuf.uf（ユニオンファインド配列）を見ると分かります
      lvに代表の通し番号が入ってます。グループの通し番号ですね。
      グループの総数はuf.countに入ってますね
      uf.repで代表indexの配列を取得できます
      uf.mem[lv]でlv番のグループのすべてのindexを取得できますね
      以上です
    */
    function unionFind(n, query){
      let parent = [];
      let rank = [];
      for(let i = 0; i < n; i++){
        parent.push(i);
        rank.push(0);
      }
      function Find(a){
        if(parent[a] == a){
          return a;
        }else{
          parent[a] = Find(parent[a]);
          return parent[a];
        }
      }
      function Union(a, b){
        let aRoot = Find(a);
        let bRoot = Find(b);
        if(rank[aRoot] > rank[bRoot]){
          parent[bRoot] = aRoot;
        }else if(rank[bRoot] > rank[aRoot]){
          parent[aRoot] = bRoot;
        }else if(aRoot != bRoot){
          parent[bRoot] = aRoot;
          rank[aRoot] = rank[aRoot] + 1;
        }
      }
      for(let i = 0; i < 2; i++){
        for(let q of query){
          Union(q[0], q[1]);
        }
      }
      let uf = [];
      for(let i = 0; i < n; i++){
        uf.push({id:i, pt:parent[i]});
      }
      uf.sort((x, y) => {
        if(x.pt < y.pt){ return -1; }
        if(x.pt > y.pt){ return 1; }
        return 0;
      });
      uf[0].lv = 0;
      let count = 1;
      for(let i = 1; i < n; i++){
        if(uf[i].pt == uf[i-1].pt){
          uf[i].lv = uf[i-1].lv;
        }else{
          uf[i].lv = uf[i-1].lv + 1;
          count++;
        }
      }
      uf.sort((x, y) => {
        if(x.id < y.id){ return -1; }
        if(x.id > y.id){ return 1; }
        return 0;
      });
      // 代表系の集合もあると便利だと思う。
      const represents = new Array(count);
      const members = new Array(count);
      for(let i=0; i<members.length;i++) members[i] = [];
      for(let x of uf){
        represents[x.lv] = x.pt;
        members[x.lv].push(x.id);
      }
      // uf:ユニオンファインド配列。
      // 各indexにはptとlvへの参照が入ってる
      // countは島の数
      // repはレベルからptへの参照。これあるだけでだいぶ違うと思う。
      // memは各々の島のメンバーの配列。これもあると便利そう。下処理でやるのは
      // 大変だし。つけるかどうかオプションにするかは応相談。
      return {uf:uf, count:count, rep:represents, mem:members};
    }

    // loopのデフォルトは...ですね。falseがいいですねタブンネ。
    // 200 -> non-loop200count, 200l -> loop200count,
    // 200ms -> non-loop200milliseconds, 200msl -> loop200milliseconds.
    class Clock{
      constructor(params = {}){
        const {
          duration = Infinity, type = 'discrete', loop = false
        } = params;
        this.duration = duration;
        this.type = type;
        this.elapsed = 0;
        this.timeStump = window.performance.now();
        this.pauseTimeStump = 0;
        this.active = true;
        this.loop = loop;
      }
      reset(){
        this.elapsed = 0;
        this.active = true;
        this.pauseTimeStump = 0;
        if(this.type === 'continuous'){
          this.timeStump = window.performance.now();
        }
      }
      update(){
        if(!this.active) return;
        switch(this.type){
          case 'discrete':
            this.elapsed++;
            break;
          case 'continuous':
            this.elapsed = window.performance.now() - this.timeStump;
            break;
        }
        if(this.elapsed >= this.duration){
          this.reset();
          if(!this.loop){ this.pause(); }
          return true;
        }
        return false;
      }
      pause(){
        if(!this.active) return;
        if(this.type === 'continuous'){
          this.pauseTimeStump = window.performance.now();
        }
        this.active = false;
      }
      start(){
        if(this.active) return;
        if(this.type === 'continuous'){
          this.timeStump += window.performance.now() - this.pauseTimeStump;
        }
        this.active = true;
      }
      switchActiveState(){
        if(this.active){
          this.pause();
        }else{
          this.start();
        }
      }
      getElapsed(){
        return this.elapsed;
      }
      getProgress(){
        return this.elapsed/this.duration;
      }
      getElapsedScaled(scale = 1000){
        const result = this.getElapsed()/scale;
        NaNErrorCatcher.throw(result, 'getElapsedScaled');
        return result;
      }
      getElapsedDiscrete(scale = 1000, modulo = 0){
        const n = Math.floor(this.getElapsed()/scale);
        modulo = Math.max(0, Math.floor(modulo));
        if(modulo === 0){
          NaNErrorCatcher.throw(n, 'getElapsedDiscrete');
          return n;
        }
        const result = n % modulo;
        NaNErrorCatcher.throw(result, 'getElapsedDiscrete');
        return result;
      }
      getElapsedSeparate(scale = 1000, modulo = 0){
        const x = this.getElapsedScaled(scale);
        const n = Math.floor(x);
        const f = x - n;
        NaNErrorCatcher.throw(f, 'getElapsedSeparate');

        modulo = Math.max(0, Math.floor(modulo));
        if(modulo === 0){
          NaNErrorCatcher.throw(n, 'getElapsedSeparate');
          return {floor:n, fract:f};
        }
        NaNErrorCatcher.throw(n % modulo, 'getElapsedSeparate');
        return {floor:n % modulo, fract:f};
      }
      static create(s){
        // たとえば60とすれば60フレームのdiscreteのClockが生成される。
        if(typeof s === 'number'){
          return Clock.create(s.toString());
        }
        // たとえば'-1ms'でcontinuousのInfinityになる。'-1'だとdiscreteのInfinityになる。
        // '200ms'とか'80'と指定する。
        if(s.match(/^[\+\-]{0,1}[0-9]+(|ms|msl|l)$/) === null){
    		  return new Clock();
    	  }
        const t = Number(s.match(/^[\+\-]{0,1}[0-9]+/)[0]);
        const duration = (t < 0 ? Infinity : t);
        const type = (s.match(/ms/) === null ? 'discrete' : 'continuous');
        const loop = (s.match(/l/) === null ? false : true);
        return new Clock({ duration, type, loop });
      }
    }

    // それ以外は廃止。

    // Sequencer.
    class SpotEvent{
      constructor(params = {}){
        const {
          key = 0, name = "", action = () => {}, priority = 0
        } = params;
        this.key = key;
        this.name = name;
        this.action = action;
        this.priority = priority;
      }
      execute(){
        // actionの戻り値を返す
        // thisを渡す。keyも含めてすべて使えるように。
        return this.action(this);
      }
    }
    // BandEventは廃止。

    // Sequencer.
    // stepはギリギリ残す...んー...んー...
    class Sequencer{
      constructor(params = {}){
        const {
          type = 'discrete',
          loop = false, duration = 1000, step = 1,
          hidden = "none", hiddenFunction = () => {}, usePriority = false
        } = params;
        this.type = type; // discrete/continuous
        this.waitingSpotEvents = []; // 待ち状態
        this.finishedSpotEvents = []; // 実行済み
        this.elapsed = 0;
        this.duration = duration; // 可変とする。1000でも200でも48000でも何でも。何なら途中で変更も可能。
        this.active = false; // pauseの挙動がDiscreteとContinuousで違うのです。
        this.loop = loop; // オートリセット
        this.step = step; // 刻み幅. 評価の際にkeyに掛ける。

        this.usePriority = usePriority;

        this.timeStump = 0;
        this.pauseTimeStump = 0;

        // 画面遷移の際にpauseを実行する場合にhiddenを"pause"にする。
        // resetしてからpauseしたい場合は"reset"にする。（pauseは必須）
        if(hidden !== "none"){
          document.addEventListener("visibilitychange", () => {
            // hiddenがcustomの場合は勝手に決める。document.hiddenは隠れるときtrueを返す。
            if(hidden === "custom"){
              hiddenFunction(document.hidden);
              return;
            }
            if(!this.active) return;
            if(document.hidden){
              if(hidden === "reset"){ this.reset(); }
              if(hidden === "reset" || hidden === "pause"){
                this.pause();
              }
            }
          });
        }
      }
      reset(){
        // Discrete: elapsedを0にする...delayを考慮していじるかもしれないが。
        // Continuous: timeStumpをwindow.performance.now()にしてelapsedを0にする
        // finishedのspotEventをすべてwaitingに移してkeyでsortする。
        // bandEventsを空にする
        // activeをtrueにする
        this.waitingSpotEvents.push(...this.finishedSpotEvents);
        this.sortSpotEvents();
        this.finishedSpotEvents = [];
        this.active = true;
        switch(this.type){
          case 'discrete': this.elapsed = 0; break;
          case 'continuous':
            this.timeStump = window.performance.now(); // delay廃止
            this.elapsed = 0;
            break;
        }
      }
      pause(){
        // 重ね掛け回避。
        if(!this.active) return;
        // activeをfalseにする
        // Discrete: 何もしない
        // Continuous: pauseTimeStumpを記録する
        this.active = false;
        if(this.type === 'continuous'){
          this.pauseTimeStump = window.performance.now();
        }
      }
      start(){
        // 重ね掛け回避
        if(this.active) return;
        // activeをtrueにする
        // Discrete: 何もしない
        // Continuous: 現在時刻とpauseTimeStumpとの差をtimeStumpに加える
        this.active = true;
        if(this.type === 'continuous'){
          this.timeStump += window.performance.now() - this.pauseTimeStump;
        }
      }
      switchActiveState(){
        // switch active state.
        if(this.active){
          this.pause();
        }else{
          this.start();
        }
      }
      clockUpdate(){
        // Discrete: 増やすだけ
        // Continuous: 時刻を取得してtimeStumpと比較する
        switch(this.type){
          case 'discrete': this.elapsed++; break;
          case 'continuous': this.elapsed = window.performance.now() - this.timeStump; break;
        }
      }
      update(){
        if(!this.active) return;
        // waitingSpotEventsを順に見て行ってelapsed以下のものを実行し
        // finishedの方に移すだけ。sort済みなので頭から見て行く
        // elapsed < keyでbreakする。もしくは配列の長さが0ならbreakする。while(length>0){ elapsed < key -> break; etc... }
        // etcといっても実行したのち配列から外してfinishedにぶち込むだけ

        while(this.waitingSpotEvents.length > 0){
          if(this.elapsed < this.waitingSpotEvents[0].key * this.step) break;
          const event = this.waitingSpotEvents.shift();
          event.execute();

          this.finishedSpotEvents.push(event);
        }

        // これは最後
        this.clockUpdate();

        // もしバックやスキップをするならタイミングはここしかない

        // オートループ
        if(this.elapsed >= this.duration){
          this.active = false;
          if(this.loop) this.reset();
        }
      }
      getElapsed(){
        // 単純にelapsedを取得するだけの関数
        return this.elapsed;
      }
      getProgress(){
        return this.elapsed / this.duration;
      }
      sortSpotEvents(){
        this.waitingSpotEvents.sort((e0, e1) => {
          if(e0.key < e1.key){ return -1; }
          else if(e0.key > e1.key){ return 1; }
          // 同じ優先順位でusePriorityがtrueの場合はそれも考慮する
          if(this.usePriority){
            if(e0.priority < e1.priority){ return -1; }
            else if(e0.priority > e1.priority){ return 1; }
          }
          return 0;
        });
      }
      addEvents(){
        const eventObjects = (Array.isArray(arguments[0]) ? arguments[0] : [...arguments]);
        // Eventをここに入れるケースなんてあるか？オブジェクトオンリーでよくない？
        // どうせ使わない...イベント単体で扱う機会がない気がする。
        // Bulletは単体でも仕事できるけどEventはSequencerの中でないと生きられないんで
        // そうしましょ。個別に扱う機会が無いと思う
        // ついでにelapsedに従ってwaitingに入れたりfinishedに入れたりしよう。
        // 動的更新の実験やりたい
        for(const data of eventObjects){
          const {shape = 'spot', key = 0} = data;
          const e = new SpotEvent(data);
          if(shape === 'spot'){
            // 動的更新を考慮してelapsedに従ってどっちに入れるか決める
            if(key < this.elapsed){
              this.finishedSpotEvents.push(e)
            }else{
              this.waitingSpotEvents.push(e);
            }
          }
        }
        this.sortSpotEvents();
      }
      deleteEvent(name){
        Sequencer.deleteEventFromArray(name, this.waitingSpotEvents);
        Sequencer.deleteEventFromArray(name, this.finishedSpotEvents);
      }
      isActive(){
        // 無いと不整合だろう。
        return this.active;
      }
      static deleteEventFromArray(name = "", array = []){
        // nameで検索し、同じ名前のそれをすべて排除。
        for(let k=array.length-1; k>=0; k--){
          if(name === array[k].name){
            array.splice(k, 1);
          }
        }
      }
    }

    // Score parsing.

    function firstParse(s, autoParse = false){
      // 全角スペースがあったら半角スペースにする
      const t_2 = s.replaceAll("　", " ");
      // タブがあったら半角スペース2つ分にする
      const t_1 = t_2.replaceAll(/\t/g, "  ");
      // まず改行記号をエスケープ変換して一行にする
      const t0 = t_1.replaceAll("\n", "\\n");
      // スターコメントの中身を排除する
      const t1 = t0.replaceAll(/(?<=\/\*).*?(?=\*\/)/g, "");
      // 無意味な改行を追加し、行コメント記号から改行エスケープまでの部分を排除する。
      const t2 = t1.concat("\\n").replaceAll(/(?<=\/\/).*?(?=\\n)/g, "");
      // セミコロンを改行にする。コメントアウトのあとで変換しないとコメント内の;が引っかかる罠（怖い）
      const t3 = t2.replaceAll(";", "\\n");
      // コメント記号の残骸と半角スペースを削除
      const t4 = t3.replaceAll(/\/\*\*\//g,"").replaceAll(/\/\//g,"").replaceAll(" ", "");
      // 改行の後に「|」が連続している場合は同じパートとみなす。空白から始めたい場合は「.」を置けばいいのでそれで。
      // たとえば各パートが長くて一列に書きたくない場合にこれを使える。
      const t5 = t4.replaceAll("\\n|", "|");
      // おわり。
      // \\nでsplitして配列を返す。その際、空文字列の行を排除する。
      const array = t5.split("\\n").filter(s=>s.length > 0);
      return secondParse(array, autoParse);
    }

    // 繰り返しを導入。
    // ()内部の定義に関してはisValidScoreを使いました
    function applyRepeatSymbol(s){
      // ちょっとズルをします。というか()内部で指定された記号以外の記号を使うことは認められていません。
      const result = s.replaceAll(/\([A-Za-z0-9\[\]\{\}\^_\+\-\.]*?\)\*?[0-9]{1,}/g, (part) => {
      	const repeatString = part.match(/(?<=\().*?(?=\))/)[0];
      	const repeatCount = Number(part.match(/(?<=\*).*(?=$)/)[0]);
      	return repeatString.repeat(repeatCount);
      });
      // sample: "A44(CD)*7Ghtl(8K5)*4__)*98__(E33)*(8UI)*3^8UJL()*4W";
      //console.log(result); // A44CDCDCDCDCDCDCDGhtl8K58K58K58K5__)*98__(E33)*8UI8UI8UI^8UJLW
      return result;
    }

    // パース関数。文字列であることを明示したい場合は括弧を使ってください。以上。
    function parseValue(s){
      // 文字列の場合
      const isSingleQuote = s.match(/(?<=^\').*(?=\'$)/);
      if(isSingleQuote !== null){ return isSingleQuote[0]; }
      const isDoubleQuote = s.match(/(?<=^\").*(?=\"$)/);
      if(isDoubleQuote !== null){ return isDoubleQuote[0]; }
      const isBackQuote = s.match(/(?<=^\`).*(?=\`$)/);
      if(isBackQuote !== null){ return isBackQuote[0]; }

      // 特殊ケース
      if(s === "true"){ return true; }
      if(s === "false"){ return false; }
      if(s === "NaN"){ return NaN; }
      if(s === "null"){ return null; }
      if(s === "undefined"){ return undefined; }
      if(s === "Infinity"){ return Infinity; }
      if(s === "-Infinity"){ return -Infinity; }

      // 数の場合
      const isNumber = s.match(/^[0-9xeob\+\-\.].*$/);
      if((isNumber !== null) && !isNaN(Number(s))){ return Number(s); }

      // 配列の場合
      const isParenthesis = s.match(/(?<=^\[).*(?=\]$)/);
      // 配列でないなら処理は終わり
      if(isParenthesis === null){
        return s;
      }else{
        const t = isParenthesis[0];

        let parenthesisCount = 0;
        let parenthesisIsValid = true;

        let ss="";
        for(let i=0; i<t.length; i++){
          const letter = t[i];
          if(letter==='['){
            parenthesisCount++;
            ss += '[';
            continue;
          }
        	if(letter===']'){
            parenthesisCount--;
            // 負になる可能性があるのはここだけ
            if(parenthesisCount < 0){
              parenthesisIsValid = false;
              break;
            }
            ss += ']';
            continue;
          }
        	if(letter===','){
        		if(parenthesisCount === 0){
              ss += ',';
            }else{
              ss += '@';
            }
            continue;
        	}
          ss += letter;
        }

        // parenthesisCountが0でない -> そのまま文字列出力
        // parenthesisIsValidがfalse -> そのまま文字列出力
        if(parenthesisCount !== 0){ return s; }
        if(!parenthesisIsValid){ return s; }

        // ,で区切った後で@を,で復元する
        const properSplitted = ss.split(',');
        const modified = properSplitted.map(u => u.replaceAll('@', ','));
        return modified.map((x) => parseValue(x));
      }

      // それ以外。
      return s;
    }

    // ユーザー定義で変数を用意し、そのあとに@で内容を続けることで、
    // 局所的に一時変数を使う小技をやりたいので、そのための関数。
    // あ！！しまった、@が無い場合は...そのまま返してください...ごめんなさい。
    // @が無い場合は従来通りなのでそのまま返します。@がある場合に、ユーザー定義部分をパースします。
    // ごめんなさいです。
    // autoParseがtrueの場合は引数を自動でパースしてくれる（はず）
    function parseUserDefines(s, autoParse = false){
      // @が存在しない場合はsをvalueとして出力する
      if(s.match(/@/) === null){
        return {value:s, userDefines:{}};
      }
      // sの想定形状：a=0,b=1,c=2@helloWorld
      const afterAtMark = s.match(/(?<=@).*?(?=$)/);
      const value = (afterAtMark === null ? "" : afterAtMark[0]);
      const beforeAtMark = s.match(/(?<=^).*?(?=@)/);
      if(beforeAtMark === null){
        return {value, userDefines:{}};
      }
      // &の方がいい気がするけれど...
      // 例：a=1&b=2&c=3@helloworld
      // というわけで「&」に仕様変更。
      const allDefines = beforeAtMark[0].split('&');
      const userDefines = {};
      //if(allDefines !== null){
      for(const defineBlock of allDefines){
        const left = defineBlock.match(/(?<=^).+(?=\=)/);
        const right = defineBlock.match(/(?<=\=).+(?=$)/);
        if(left===null||right===null)continue;
        // autoParseの時はこうする
        if(autoParse){
          userDefines[left[0]] = parseValue(right[0]);
        }else{
          userDefines[left[0]] = right[0];
        }
      }
      //}
      return { value, userDefines };
    }

    function secondParse(a, autoParse = false){
      const result = [];
      const varDict = {};
      const macroDict = {};

      for(let i=0; i<a.length; i++){
        const target = a[i];
        if(target === "") continue; // 念のため
        // step定義の場合（step:「1以上の整数」）
        if(target.match(/^step\=[1-9]{1}[0-9]*$/) !== null){
          result.push({type:"step", value:Number(target.split("=")[1])});
          continue;
        }
        // beat定義の場合（beat:「1以上の整数」）
        if(target.match(/^beat\=[1-9]{1}[0-9]*$/) !== null){
          result.push({type:"beat", value:Number(target.split("=")[1])});
          continue;
        }
        // mode定義の場合（mode: 'even'ないしは'step'のみ可能で、それ以外なら無効）
        // 判定に「.+」を使うと定義がmode=で始まっている場合にバグる。注意。なので厳格に決めてしまう。
        // evenとstepを定義する以外のことは、一切しない。@とかも無し。
        if(target.match(/^mode\=step$/) !== null || target.match(/^mode\=even$/) !== null){
          const modeDefine = target.split("=")[1];
          result.push({type:"mode", value:modeDefine});
          continue;
        }
        // #lib, #endlib, #mod, #endmodの場合
        // #libは空っぽを許さない。
        if(target.match(/(?<=^#lib).+(?=$)/) !== null){
          result.push({type:"lib", value:target.split("#lib")[1]});
          continue;
        }
        // endlibは空っぽを許す。一応余地を残す。空っぽを許すだけ。
        if(target.match(/(?<=^#endlib).*(?=$)/) !== null){
          result.push({type:"endlib", value:target.split("#endlib")[1]});
          continue;
        }
        // #modは空っぽを許さない。
        if(target.match(/(?<=^#mod).+(?=$)/) !== null){
          result.push({type:"mod", value:target.split("#mod")[1]});
          continue;
        }
        // endmodは空っぽを許す。一応余地を残す。許すだけ。
        if(target.match(/(?<=^#endmod).*(?=$)/) !== null){
          result.push({type:"endmod", value:target.split("#endmod")[1]});
          continue;
        }
        // macroの場合
        if(target.match(/macro.+\=.+$/) !== null){
          const macroDef = target.match(/(?<=macro).*(?=$)/)[0];
          const macroDefines = macroDef.split("=");
          macroDict[macroDefines[0]] = macroDefines[1];
          continue;
        }
        // varの場合
        if(target.match(/var.+\=.+$/) !== null){
          const varDef = target.match(/(?<=var).*(?=$)/)[0];
          const varDefines = varDef.split("=");
          varDict[varDefines[0]] = varDefines[1];
          continue;
        }
        // ようやく「楽譜」の場合
        const scoreArrays = []; // 結果的に長さ0ならresultに入れない
        const scores = target.split("|");
        for(const score of scores){
          // まずmacroでreplaceAllする。全てはそれから。
          let s = score;
          for (const [key, value] of Object.entries(macroDict)) {
            s = s.replaceAll(key, value);
          }
          // 繰り返しを適用する
          // (AH)*3 -> AHAHAHのような、繰り返し記号のパーシングを実行する
          s = applyRepeatSymbol(s);

          // もしパートからユーザー定義部分を取り出す処理をしたいならここでやる。
          // fifthParseの内容を改変し、末尾に{type:'info', symbolCount:シンボル数...冒頭のbeginSplitのcountからわかる}を付与。
          // そこにユーザー定義のuserDefinesを追加する
          // valueは文字列sとしてthird以降のパースに使う
          const parsedUserDefines = parseUserDefines(s, autoParse);
          const content = parsedUserDefines.value;
          const userDefines = parsedUserDefines.userDefines;

          // ここから先は別メソッドに依存する。nullもしくは配列を返してもらう。
          // 若干内容変更。offsetに割合が入ってる。valueに文字列が入ってる。
          const parsed0 = thirdParse(content);
          if(parsed0 === null){ console.error("第一パースに失敗"); continue; }
          const parsed1 = fourthParse(parsed0);
          if(parsed1 === null){ console.error("第二パースに失敗"); continue; }
          const parsedScore = fifthParse(parsed1, varDict);
          if(parsedScore === null){ console.error("最終パースに失敗"); continue; }
          if(parsedScore.length === 0) continue;

          // infoBlockにuserDefinesを付与する
          const infoBlock = parsedScore.pop();
          infoBlock.userDefines = userDefines;
          parsedScore.push(infoBlock);

          scoreArrays.push(parsedScore);
        }
        if(scoreArrays.length === 0) continue;
        result.push({type:"score", value:scoreArrays});
      }
      if(result.length === 0){ return null; }
      return result;
    }

    function thirdParse(s){
      if(s === ""){
        console.error("からっぽ！");
        return null;
      }

    	//if(s.match(/^[A-Za-z0-9\[\]\{\}\^_\+\-\.]*$/d) === null){
      if(!ScoreParser.isValidScore(s)){
        // 調べる場所を統一することで、あちこち変更することになるのを防ぐ
        console.error(`${s}: 使用文字が不正`);
        return null;
      }

    	let unionCheckCount = 0;
    	let splitCheckCount = 0;

      const result = [];
    	let temp = "";

    	for(let i=0; i<s.length; i++){
    		const letter = s[i];
    		// A~Zの場合
    		if(letter.match(/[A-Z]{1}/) !== null){
    			if(temp.length > 0){
    				result.push({type:"note", value:temp, offset:0});
    			}
    			temp = letter;
    			continue;
    		}
    		// .の場合
    		if(letter === "."){
    			if(temp.length > 0){
    				result.push({type:"note", value:temp, offset:0});
    			}
    			result.push({type:"note", value:".", offset:0});
    			temp = "";
    			continue;
    		}
        // 括弧記号の場合は入れてしまう。ただしtemp.length > 0とする。
        if(letter.match(/[\[\]\{\}]{1}/) !== null && temp.length > 0){
          result.push({type:"note", value:temp, offset:0});
          temp = "";
        }
    		// {の場合
    		if(letter === "{"){
          // もし[]の最中であれば不正
          if(unionCheckCount > 0){
            console.error("[]の中に{}を入れないこと");
            return null;
          }
    			splitCheckCount++;
    			result.push({type:"beginSplit", count:0, interval:0, offset:0});
    			continue;
    		}
        // }の場合
    		if(letter === "}"){
          // もし[]の最中であれば不正
          if(unionCheckCount > 0){
            console.error("[]の中に{}を入れないこと");
            return null;
          }
    			splitCheckCount--;
    			if(splitCheckCount < 0){ console.error("{}の並びが不正"); return null; }
    			result.push({type:"closeSplit"});
    			continue;
    		}
        // [の場合
    		if(letter === "["){
    			unionCheckCount++;
    			if(unionCheckCount > 1){ console.error("[]の並びが不正"); return null; }
    			result.push({type:"beginUnion", count:0, offset:0});
    			continue;
    		}
        // ]の場合
    		if(letter === "]"){
    			unionCheckCount--;
    			if(unionCheckCount < 0){ console.error("[]の並びが不正"); return null; }
          result.push({type:"closeUnion"});
          continue;
    		}
        // それ以外。ここでは確定しない。
        if(temp.length > 0){
          temp += letter;
        }
    	}
      // checkCountはいずれも0でなければならない
      if(unionCheckCount !== 0){ console.error("[]の個数が不正"); return null; }
      if(splitCheckCount !== 0){ console.error("{}の個数が不正"); return null; }
      // この時点でtemp.length > 0なら入れる
      if(temp.length > 0){
        result.push({type:"note", value:temp, offset:0})
      }
      // 最後に頭とおしりを{}で囲む
      result.unshift({type:"beginSplit", count:0, interval:0, offset:0});
      result.push({type:"closeSplit"});
      return result;
    }

    // 先にcountを定めてしまう。その内部に存在するユニットの個数。
    function fourthParse(s){
      // []や()のbeginを入れる
      const pStuck = [];
      // atでよいようです：https://developer.mozilla.org/ja/docs/Web/JavaScript/Reference/Global_Objects/Array/at#配列の末尾の値を返す
      //const tail = (a) => a[a.length-1];

      for(let i=0; i<s.length; i++){
        const target = s[i];
        if(target.type === "note"){
          //tail(pStuck).count++;
          pStuck.at(-1).count++;
          continue;
        }
        if(target.type === "beginSplit" || target.type === "beginUnion"){
          pStuck.push(target);
          continue;
        }
        if(target.type === "closeSplit" || target.type === "closeUnion"){
          const pLast = pStuck.pop();
          if(pLast.count > 0 && pStuck.length > 0){
            //tail(pStuck).count++;
            pStuck.at(-1).count++;
          }
          continue;
        }
      }
      // countが0の括弧がある場合は認めない
      const beginElements = s.filter((t) => (t.type === "beginSplit" || t.type === "endSplit"));
      if(beginElements.some((t) => t.count === 0)){
        console.error("{}や[]の連続があります");
        return null;
      }
      return s;
    }

    // 最後に各noteのoffsetを計算する
    // 1を分割していく。いくつで分割するかという、その割合でoffsetを定めていく。
    // ついでにdictで必要なら置き換える(varDict)
    function fifthParse(s, dict = {}){
      let currentOffset = 0;
      let currentInterval = 1;
      let unionIsOpen = false;
      const pStuck = [];
      //const tail = (a) => a[a.length-1]; // 不要でした

      for(let i=0; i<s.length; i++){
        const target = s[i];
        if(target.type === "note"){
          target.offset = currentOffset;
          if(!unionIsOpen){
            currentOffset += currentInterval;
          }
          continue;
        }
        if(target.type === "beginSplit"){
          target.offset = currentOffset;
          target.interval = currentInterval;
          currentInterval = currentInterval / target.count;
          pStuck.push(target);
          continue;
        }
        if(target.type === "closeSplit"){
          const pLast = pStuck.pop();
          currentOffset = pLast.offset + pLast.interval;
          currentInterval = pLast.interval;
          continue;
        }
        if(target.type === "beginUnion"){
          target.offset = currentOffset;
          unionIsOpen = true;
          pStuck.push(target);
          continue;
        }
        if(target.type === "closeUnion"){
          const pLast = pStuck.pop();
          currentOffset = pLast.offset + currentInterval;
          unionIsOpen = false;
          continue;
        }
      }

      // s[0]はこっちで用意したbeginSplitで、countにシンボルカウントが入っている。
      // すなわちシンボルの個数である。6つなら6, 8つなら8.
      //console.log(s[0].type, s[0].count);
      const symbolCount = s[0].count;

      // "note"以外は不要...
      const result = s.filter((t) => (t.type === "note"));
      // 必要ならvarDictで翻訳する
      for(const target of result){
        if(dict[target.value] !== undefined){
          target.value = dict[target.value];
        }
      }
      // 末尾にinfoという形でシンボルカウントの情報を付与する
      result.push({type:'info', symbolCount:symbolCount});
      return result;
    }

    // EventSeed系のクラスを廃止

    // 楽譜翻訳機
    class ScoreParser{
      constructor(options = {}){
        this.libs = {};
        this.mods = {};
        this.eventSeeds = {};
        this.sequencers = {};
        const {autoParse = false} = options;
        this.autoParse = autoParse;
      }
      addEventSeed(name = "", data){
        // dataは関数/object.
        // objectの場合はそれによりEventSeedを作る。まあparamsですね。
        // 関数の場合はpresetsを引数に取りそれがparamsを作る。shapeはspotがデフォルトなので、
        // SpotEventSeedを作るのであれば指定する必要は無い。
        this.eventSeeds[name] = data;
      }
      addLib(name, libFunction = (code, step, beat) => {}){
        this.libs[name] = libFunction;
      }
      addMod(name, modFunction = (code, step, beat) => {}){
        this.mods[name] = modFunction;
      }
      applyFunction(code, presets = {}, funcs = {}, value = ""){
        // modないしはlibを適用するパート。funcsにthis.modsやthis.libsが入る
        // なぜなら関数を引き出すためのproperなmodNameやlibNameが後から計算されるので。
        // それはvalueが「a=0,b=1,c=2@name」という形をしていて、この「name」です。

        // parseUserDefinesを使う。これを使うと@以降をvalue,@以前を引数定義として取得できる。
        // 引数定義は,区切りで=で指定する。いずれも文字列である。
        const parsedValue = parseUserDefines(value, this.autoParse);
        const functionName = parsedValue.value;
        const userArguments = parsedValue.userDefines;

        // 関数名でライブラリを検索
        const func = funcs[functionName];
        // 無ければスルー
        if(func === undefined){ return null; }
        //if(funcs[value] === undefined){ return null; }
        const {step, beat, codeOffset, partIndex, blockIndex} = presets;
        // とりあえずpresetsからデータを取り出して、以降追加していく。
        const data = {
          step:step, beat:beat, codeOffset:codeOffset, partIndex:partIndex, blockIndex:blockIndex
        };
        // Object.entriesを使ってユーザー定義の引数を登録
        for(const [name, arg] of Object.entries(userArguments)){
          data[name] = arg;
        }
        // データからいろいろ取得
        return func(code, data);
      }
      createEventSeed(code, presets = {}, mods = [], libs = []){
        // あ...そうか...
        // modでcodeをいじってそれを解釈するから、presetそのままではダメなんだ。
        // codeだけこっちで改変しないといけないんだ。ああ～～～～～...
        // だからこっちでcodeだけいじる必要があるわけね。
        // すべてオブジェクトにするのはやめよう。codeだけ分離して、それ以外を使おう。

        // "."の場合はnullを返す
        if(code === "."){
          return null;
        }
        // まずcodeでeventSeedsを引き出せるか調べる。引き出せるならそこで終わり。
        // eventSeedsの中身はobject, もしくはpresetsからobjectを生成する関数に制限する。
        if(this.eventSeeds[code] !== undefined){
          const seed = this.eventSeeds[code];
          const recipe = (typeof seed === 'function' ? seed(presets) : seed);
          return recipe;
          // 変なものが指定されている場合
          return null;
        }
        // それが無い場合、まずmods一覧を見て行き、適用できるのがあったら適用する
        // modは適用できるだけ適用する。nullが返る場合は据え置きとし、次に行く。
        // なお運用順は逆順。
        let properCode = code;
        // 適用順を逆にする。これにより、最後に入れたものが優先される。
        for(let i=mods.length-1; i>=0; i--){

          const modName = mods[i];
          // ここで渡すのはproperCodeですね...
          // modが1回までっていう前提で書いてたからcodeって書いちゃってたわ。最悪だ。
          const modifiedCode = this.applyFunction(properCode, presets, this.mods, modName);
          // modifiedCodeがnullの場合は、properCodeを更新せず、次のmodに向かう。
          if (modifiedCode === null) continue;
          // nullでない場合に更新する。こうして最後まで適用し続ける。
          properCode = modifiedCode;
          //break;
        }
        // それが終わったらlibを適用していく。適用できるのは最初にヒットした1つだけ。
        let resultSeed = null;
        // 適用順を逆にする。これにより、最後に入れたものが優先される。
        for(let i=libs.length-1; i>=0; i--){

          const libName = libs[i];
          const seed = this.applyFunction(properCode, presets, this.libs, libName);

          if (seed === null) continue;
          // このseedについてはrecipe一択とする。つまりshapeがあり、EventSeedのデータがある。
          // 今のところSpotEventSeedのみで、actionと、あればpriority. 以上。他にできない限り、shapeは不要。
          resultSeed = seed; // ここでは保留。
          if(resultSeed !== null) break;
        }
        // nullでない時に抜けてしまうのでlibが適用できるのであればnullではないその値が返る。
        // 適用できず終わった場合、nullが返る。
        return resultSeed;
      }
      createEventSeedArray(parsedScore){
        // parsedScoreを元にeventSeed配列を作る。
        // stepだけ保持する。libの適用に使うので。それ以外は使わないでそのまま。
        // この時点でlib,endlib,mod,endmodは破棄される。今後追加するが、if,endif,let,calc,goto,anchorは破棄されない。
        // まあ今は不要だわね。
        const result = [];
        const currentMods = [];
        const currentLibs = [];
        let currentStep = 0;
        let currentBeat = 0; // beatも使えるようにしよう。
        let blockIndex = 0; // 小節番号（0ベース）
        for(let i=0; i<parsedScore.length; i++){
          const {type, value} = parsedScore[i];
          if(type === "lib"){
            if(currentLibs.indexOf(value) < 0){
              currentLibs.push(value);
            }
            continue;
          }
          if(type === "endlib"){
            // 仕様変更により、最後に入れたものを排除する。引数(value)は無意味。
            /*
            const libIndex = currentLibs.indexOf(value);
            if(libIndex >= 0){
              currentLibs.splice(libIndex, 1);
            }
            */
            currentLibs.pop();
            continue;
          }
          if(type === "mod"){
            if(currentMods.indexOf(value) < 0){
              currentMods.push(value);
            }
            continue;
          }
          if(type === "endmod"){
            // 仕様変更により、最後に入れたものを排除する。引数(value)は無意味。
            /*
            const modIndex = currentMods.indexOf(value);
            if(modIndex >= 0){
              currentMods.splice(modIndex, 1);
            }
            */
            currentMods.pop();
            continue;
          }
          if(type === "beat"){
            result.push({type:"beat", value:value});
            currentBeat = value;
            continue;
          }
          if(type === "step"){
            result.push({type:"step", value:value});
            currentStep = value;
            continue;
          }
          if(type === "mode"){
            // ここではmode情報を使わないのでcurrentを保つ必要は無い
            result.push({type:"mode", value:value});
            continue;
          }
          if(type === "score"){
            // まずvalueはこの時配列で、各成分は同じ小節の別パート。基本的に1つ。2つか3つの場合もある。
            // それにアタッチする。その中身は...
            // 実はoffsetが計算済みなので、あとでそれを使ってkeyを計算するんだが、要するにもう配列要素は無いです。
            // なのでseedを新しく用意してeventSeedを付与して終わりです。つまりvalueをそのまま使えばよろしい。
            //for(const eachScore of value){
            for(let l=0; l<value.length; l++){
              const eachScore = value[l];
              // infoは使いますね...stepとbeatは上書きされる可能性がある。
              const infoBlock = eachScore.pop();
              // なのでそれを保持しておく。
              const {step, beat} = infoBlock.userDefines;
              // そしてこのパース限定での値を決定してそっちを使う。
              // 一時的なので、小節が終わったら破棄される。
              const temporaryStep = ((step !== undefined) && !(isNaN(Number(step))) ? Number(step) : currentStep);
              const temporaryBeat = ((beat !== undefined) && !(isNaN(Number(beat))) ? Number(beat) : currentBeat);

              //console.log(infoBlock);
              // infoBlock以外の部分についてseedにeventSeedを設定する
              for(let k=0; k<eachScore.length; k++){
                const target = eachScore[k];
                // code: 対象文字列（modで改変する可能性があるので分離）
                // step: 定義したstep, たとえば音の長さの基準
                // beat: 定義したbeat, step*beatで小節の長さになる(evenの場合...)（discrete:フレーム数、continuous:ミリ秒数）
                // codeOffset: パート内での割合、事前に計算したもの
                // partIndex: パート番号
                // blockIndex: 小節の通し番号
                const code = target.value;
                const presets = {
                  step:temporaryStep, beat:temporaryBeat,
                  codeOffset:target.offset, partIndex:l, blockIndex:blockIndex
                };
                // これだけ！！
                target.seed = this.createEventSeed(code, presets, currentMods, currentLibs);
                //target.seed = this.createEventSeed(target.value, currentStep, currentBeat, currentMods, currentLibs)
              }
              // 終わったらinfoBlockを戻す
              eachScore.push(infoBlock);
            }
            blockIndex++; // 小節番号を増やす
            result.push({type:"score", value:value});
          }
        }
        // 現段階ではstep, beat, scoreだけっすね。
        return result;
      }
      createEventArray(eventSeedArray){
        // seedArrayから作る。
        let eventId = 0;
        let currentStep = 250; // デフォルト。ScoreParserのデフォはcontinuousなので'250ms'.
        let currentBeat = 4; // デフォルト。4beat. つまり1秒。
        let currentMode = 'even'; // デフォルト。発火タイミングはstep*beatをシンボル数で均等割りする。
        let currentOffset = 0;
        const events = [];
        for(let i=0; i<eventSeedArray.length; i++){
          const {type, value} = eventSeedArray[i];
          if(type === "step"){
            currentStep = value;
            continue;
          }
          if(type === "beat"){
            currentBeat = value;
            continue;
          }
          if(type === "mode"){
            currentMode = value;
            continue;
          }
          if(type === "score"){
            // valueの全ての成分は同じオフセットから計算される。小節の長さはすべてbeat*stepで計算される。
            // しかし局所offsetは既に計算されているので、key = currentOffset + beat*step*offsetで終わりです。

            let MAX_PART_LENGTH = 0;
            //const PART_LENGTH = currentBeat * currentStep;

            for(let l=0; l<value.length; l++){
              const eachScore = value[l];
              // infoBlockを先にはじいておく
              // この中にuserDefines（ユーザー定義変数,stepとかbeatとか）と、
              // symbolCount（用意したシンボルの個数）が入ってる
              const infoBlock = eachScore.pop();
              //console.log(infoBlock);
              const {userDefines = {}, symbolCount} = infoBlock;
              const {step, beat, mode} = userDefines;

              const temporaryStep = ((step !== undefined) && !(isNaN(Number(step))) ? Number(step) : currentStep);
              const temporaryBeat = ((beat !== undefined) && !(isNaN(Number(beat))) ? Number(beat) : currentBeat);
              const temporaryMode = (mode !== undefined ? mode : currentMode); // 'even'/'step'

              // temporaryModeが'even'の場合はstep*beatで計算する。'step'の場合はstep*symbolCountで計算する
              const PART_LENGTH = (temporaryMode === 'step' ? temporaryStep * symbolCount : temporaryStep * temporaryBeat);
              // 一番長いのに合わせる
              MAX_PART_LENGTH = Math.max(MAX_PART_LENGTH, PART_LENGTH);

              // どのスコアも計算方法は同じ
              for(let k=0; k<eachScore.length; k++){
                const target = eachScore[k];
                // nullの場合はスルー
                if(target.seed === null) continue;
                // offsetからキーを計算する
                const key = currentOffset + PART_LENGTH * target.offset;
                // shapeで分ける。とりあえずspotしかない。
                const {shape = 'spot'} = target.seed;
                if(shape === 'spot'){
                  events.push(new SpotEvent({
                    key:key, name:`event_${eventId++}`, action:target.seed.action, priority:target.seed.priority
                  }));
                }
                //events.push(target.seed.create(key, `event_${eventId++}`));
              }
            }
            // おわりです。
            currentOffset += MAX_PART_LENGTH;
            //currentOffset += PART_LENGTH;
          }
        }
        return {events:events, duration:currentOffset};
      }
      createSequencer(score, params = {}){
        // 音楽の再生などで画面遷移の際にポーズしたい場合は
        // hiddenを"pause"にする。リセットもしたい場合は"reset".
        const {
          name = "sequencer", type = "continuous",
          loop = false, showInfo = {},
          hidden = "none", hiddenFunction = () => {}, usePriority = false
        } = params;
        const {
          parsed : showParsed = false, eventSeeds : showEventSeeds = false, events : showEvents = false
        } = showInfo;
        // 各scoreに対してeventArrayを作る。
        const scores = (Array.isArray(score) ? score : [score]);
        const events = [];
        let duration = 0;
        // durationはそれぞれのスコアのMAXを取る
        for(const eachScore of scores){
          const a0 = ScoreParser.Parse(eachScore, this.autoParse);
          if(showParsed){ console.log(a0); }
          const a1 = this.createEventSeedArray(a0);
          if(showEventSeeds){ console.log(a1); }
          const eventArray = this.createEventArray(a1);
          if(showEvents){ console.log(eventArray); }
          events.push(...eventArray.events);
          duration = Math.max(duration, eventArray.duration);
        }
        // typeで分ける。
        const seq = new Sequencer({
          type, loop, duration, hidden, hiddenFunction, usePriority
        });

        seq.addEvents(events);
        this.sequencers[name] = seq;
        // そのまま使いたい場合のためにseqを返す感じで。はい。OKですね。はい。...
        return seq;
      }
      isActive(name){
        // activeかどうかをnameで取得する関数
        const sequencer = this.sequencers[name];
        if(sequencer === undefined){ return; }
        return sequencer.active;
      }
      static Parse(score, autoParse = false){
        // firstParse.
        return firstParse(score, autoParse);
      }
      static isValidScore(scoreString){
        // スコア表示に適する文字の並びかどうか調べるだけ。
        // アルファベットの大文字かもしくは.を含まない場合もアウト
        // （いずれかが含まれていれば一応形にはなる）
        if(scoreString.match(/[A-Z\.]/) === null){ return false; }
        // 今のところ使える文字はここまで
        return (scoreString.match(/^[A-Za-z0-9\[\]\{\}\^_\+\-\.]*$/d) !== null);
      }
    }

    // できるの？？
    // SequencerのメソッドをScoreParserに移植する
    // 何でもかんでもってわけではなく、作った後でresetとかそういうのをする時のあれだけでいいかなと。
    // 別に作るシーケンサーが1つならそれそのまま使えばいいんだけど、複数必要な場合が、無いとは言い切れないので。
    // それに他の場面でこういうことが実質的に必要になるかもしれないので。
    const derivedMethodsFromSequencer = ["reset", "pause", "start", "switchActiveState", "update"];
    for(const method of derivedMethodsFromSequencer){
      ScoreParser.prototype[method] = (function(name){
        // この場合thisはScoreParserのインスタンスになる。
        // 引数が無い場合は全てに適用されることにしよう
        if(arguments.length === 0){
          for(const sequencer of Object.values(this.sequencers)){
            sequencer[method]();
          }
          return;
        }
        // 存在しなかったら抜ける
        if(this.sequencers[name] === undefined){ return; }
        // 存在したら適用。
        this.sequencers[name][method]();
      });
    }

    // Easing.
    // 基本10種のeaseIn,easeOut,easeInOutがデフォルト、それに加えてlinear,zero,one合計33
    // に加えて、カスタム機能も整備
    // 好きに関数をカスタマイズして名前を付けて再利用できる
    // loop,reverse,reverseLoop,clampの4種類
    // 関数を直接ほしい場合はget,適用したいだけならapplyと、使い分けられる。
    class Easing{
      constructor(){
        this.funcs = {};
        this.initialize();
      }
      initialize(){
        this.regist("linear", x => x); // これは特別。

        // まずSineとかQuadのInバージョンを作り...
        // funcs.easeIn~~~はそのまま
        // funcs.easeOut~~~はそれを加工
        // funcs.easeInOut~~~も別の手法で加工
        // 一通りできたらそれをさらに加工してRevを作る流れ。
        const baseFuncs = {};
        baseFuncs.Sine = x => 1-Math.cos(0.5*Math.PI*x);
        baseFuncs.Quad = x => x*x;
        baseFuncs.Cubic = x => x*x*x;
        baseFuncs.Quart = x => x*x*x*x;
        baseFuncs.Quint = x => x*x*x*x*x;
        baseFuncs.Expo = x => (x > 0 ? Math.pow(2, 10*(x-1)) : 0);
        baseFuncs.Circ = x => 1-Math.sqrt(1-x*x);
        baseFuncs.Back = x => 2.7*x*x*x - 1.7*x*x;
        baseFuncs.Elastic = x => {
          if(x>0 && x<1){
            const c4 = (2 * Math.PI) / 3;
            return -Math.pow(2, 10 * x - 10) * Math.sin((x * 10 - 10.75) * c4);
          }
          if(x>0){ return 1; }
          return 0;
        }
        const easeOutBounce = x => {
          const n1 = 7.5625;
          const d1 = 2.75;
          if(x < 1 / d1){
            return n1 * x * x;
          }else if (x < 2 / d1){
            return n1 * (x -= 1.5 / d1) * x + 0.75;
          }else if (x < 2.5 / d1){
            return n1 * (x -= 2.25 / d1) * x + 0.9375;
          }
          return n1 * (x -= 2.625 / d1) * x + 0.984375;
        }
        baseFuncs.Bounce = x => 1-easeOutBounce(1-x);
        for(let funcName of Object.keys(baseFuncs)){
          const f = baseFuncs[funcName];
          this.regist("easeIn"+funcName, f);
          this.regist("easeOut"+funcName, (x => 1-f(1-x)));
          this.regist("easeInOut"+funcName, (x => (x < 0.5 ? 0.5*f(2*x) : 1-0.5*f(2*(1-x)))));
        }
        this.regist("zero", (x => 0));
        this.regist("one", (x => 1));
      }
      regist(name, func){
        if (typeof func === "function") {
          // 関数の場合は直接。
          this.funcs[name] = func;
          return;
        }
        // パラメータ指定
        this.funcs[name] = this.compositeMulti(func);
      }
      get(name){
        // 関数が欲しい場合
        return this.funcs[name];
      }
      apply(name, value){
        // 直接値が欲しい場合
        return this.funcs[name](value);
      }
      parseFunc(f){
        if (typeof f === "string") {
          if (typeof this.funcs[f] === "function") {
            return this.funcs[f];
          }
        }
        if (typeof f === "function") return f;
        // 未定義の場合はlinearが返る
        return x => x;
      }
      toClamp(f){
        return Easing.toClamp(this.parseFunc(f));
      }
      toLoop(f){
        return Easing.toLoop(this.parseFunc(f));
      }
      toReverseLoop(f){
        return Easing.toReverseLoop(this.parseFunc(f));
      }
      toReverse(f){
        return Easing.toReverse(this.parseFunc(f));
      }
      compositeMulti(params = {}){
        const {f = [x=>x]} = params;
        for(let k=0; k<f.length; k++){
          f[k] = this.parseFunc(f[k]);
        }
        return Easing.compositeMulti(params);
      }
      static toClamp(f){
        // 0～1でclampする
        return (x) => f(Math.max(0, Math.min(1, x)));
      }
      static toLoop(f){
        // 元の0～1の関数を延々と
        return (x) => f(((x % 1) + 1) % 1);
      }
      static toReverseLoop(f){
        // 元の0～1から0～1～0～1～...
        // 元の関数をForwardBackしたものをLoopしたもの
        return (x) => {
          const t = (((x/2) % 1) + 1) % 1;
          if (t < 0.5) return f(2*t);
          return f(2-2*t);
        }
      }
      static toReverse(f){
        // 1～0にするだけ
        return (x) => f(1-x);
      }
      static composite(f, g, t, v){
        // 0～tでf, t～1でgという関数を作る。
        // 取る値はf,gともに0～1を想定しており
        // 途中でvになって最後が1ですね
        return (x) => {
          if (x < t) return f(x/t) * v;
          return v + (1-v)*g((x-t)/(1-t));
        }
      }
      static compositeMulti(params = {}){
        // 関数列fの長さをNとすると
        // 時間間隔列tは長さN+1で値の列vも長さN+1を想定
        // tは0から1までの間を単調増加で指定
        // vはそれに対応するように値を用意する
        // f,t,vから0～1に対し値を返す関数を作る
        // 各々のfは0～1ベースの関数であることが想定されている
        // 取る値の範囲も0～1になっているかどうかは問わない（ずっと0とかでもいい）
        // 整合性が取れるかどうかはvの指定次第
        const {f = [x=>x], t = [0,1], v = [0,1]} = params;
        const {loopType = "clamp"} = params;
        const resultFunction = (x) => {
          //x = clamp(x, 0, 1); // optionで選べるようにするかも？
          for(let k=1; k<t.length; k++){
            if (x < t[k]){
              const factor = f[k-1]((x - t[k-1]) / (t[k] - t[k-1]));
              return v[k-1] + (v[k] - v[k-1]) * factor;
            }
          }
          return v[v.length - 1]; // xが1の場合
        }
        switch(loopType){
          case "clamp":
            return Easing.toClamp(resultFunction);
          case "loop":
            return Easing.toLoop(resultFunction);
          case "reverseLoop":
            return Easing.toReverseLoop(resultFunction);
          case "reverse":
            return Easing.toReverse(resultFunction);
        }
        return resultFunction;
      }
    }

    // -------------------------------------------- //
    // ResourceLoaderはいずれ廃止されます。
    // 代替関数群
    async function loadBlob(response, execute){
      // blobの取得。executeが未定義の場合は従来通りblob()で取得する。
      if(typeof execute === 'undefined'){
        return response.blob();
      }

      const contentLength = response.headers.get('Content-Length');

      // このresponse.bodyってのがReadableStreamなんだって
      const reader = response.body.getReader();

      let receivedLength = 0;
      let chunks = [];

      while (true) {
        const { done, value } = await reader.read();

        if (done) {
          break;
        }

        chunks.push(value);
        receivedLength += value.length;

        // 進捗状況の計算
        const progress = (receivedLength / contentLength);
        if(typeof execute === 'function'){
          execute({
            progress:progress, chunk:value.length, total:contentLength
          });
        }
      }

      // チャンクを結合
      let chunksAll = new Uint8Array(receivedLength);
      let position = 0;
      for (let chunk of chunks) {
        chunksAll.set(chunk, position);
        position += chunk.length;
      }

      const blob = new Blob([chunksAll]);

      return blob;
    }

    async function loadImage(url, execute){
      // HTMLImageElement
      const response = await fetch(url);
      if(!response.ok){
        throw new Error(`response.status: ${response.status}`);
      }

      const blob = await loadBlob(response, execute);

      const dlurl = URL.createObjectURL(blob)
      const img = new Image(); // HTMLImageElementのコンストラクタ
      img.src = dlurl;
      await img.decode(); // HTMLImageElementなのでdecode()
      return img;
    }

    async function loadText(url){
      // text string
      const response = await fetch(url);
      if(!response.ok){
        throw new Error(`response.status: ${response.status}`);
      }
      const txt = response.text(); // テキストデータが欲しい時はこれ
      return txt;
    }

    async function loadJSON(url){
      // json object
      const response = await fetch(url);
      if(!response.ok){
        throw new Error(`response.status: ${response.status}`);
      }
      const json = response.json(); // jsonデータが欲しい時はこれ
      return json;
    }

    async function loadAudio(url, execute){
      // HTMLAudioElement
      const response = await fetch(url);
      if(!response.ok){
        throw new Error(`response.status: ${response.status}`);
      }

      const blob = await loadBlob(response, execute);

      const dlurl = URL.createObjectURL(blob)
      const audio = document.createElement('audio');
      audio.src = dlurl; // decodeはHTMLImageElementのためのもの。
      return audio;
    }

    async function loadVideo(url, execute){
      // HTMLVideoElement
      const response = await fetch(url);
      if(!response.ok){
        throw new Error(`response.status: ${response.status}`);
      }

      const blob = await loadBlob(response, execute);

      const dlurl = URL.createObjectURL(blob)
      const video = document.createElement('video');
      video.src = dlurl;
      return video;
    }

    async function loadArrayBuffer(url){
      // ArrayBufferの形でほしい場合。たとえばAudioの場合など。
      const response = await fetch(url);
      if(!response.ok){
        throw new Error(`response.status: ${response.status}`);
      }
      const ab = response.arrayBuffer(); // ArrayBufferデータが欲しいとき
      return ab;
    }

    async function loadFontFile(url, name){
      const fontFile = new FontFace(name, `url(${url})`);
      await fontFile.load();
      return fontFile;
    }

    // -------------------------------- //

    // loadImageData
    // 基本的にlilにぶち込んで使う
    // なのでnullでなくなったら画像を使うなど、適宜工夫してください。これが実行された後、しばらくしてから出来る感じです。
    function loadImageData(callback = (img) => {}){
      const fileTag = document.createElement("input");
      fileTag.setAttribute("type", "file");

      fileTag.addEventListener("change", function (e) {
        const file = e.target.files;
        const reader = new FileReader();
        // ファイルが無かった場合は何もしない。
        if(file.length===0) return;

        const fileType = file[0].name.split(".").pop();
        if(fileType !== "png" && fileType !== "jpg" && fileType !== "jpeg" && fileType !== "PNG" && fileType !== "JPG" && fileType !== "JPEG"){
          console.log("failure. please select png, jpg, or jpeg file.");
          return;
        }

        //ファイルが複数読み込まれた際に、1つめを選択
        reader.readAsDataURL(file[0]);

        //ファイルが読み込めたら
        reader.onload = function () {
          console.log("load image success");
          const src = reader.result;
          const img = new Image();
          img.src = src;
          img.onload = function(){
            callback(img);
          }
          fileTag.remove();
        };
      }, false);
      fileTag.click();
    }

    function loadJsonData(callback = (jsn) => {}){
      const fileTag = document.createElement("input");
      fileTag.setAttribute("type", "file");
        //const clickEvent = new Event("change");
      fileTag.addEventListener("change", function (e) {
        const file = e.target.files;
        const reader = new FileReader();
        // ファイルが無かった場合は何もしない。
        if(file.length===0) return;

        const fileType = file[0].name.split(".").pop();
        if(fileType !== "json" && fileType !== "JSON"){
          console.log("failure. please select json file.");
          return;
        }

        //ファイルが複数読み込まれた際に、1つめを選択
        reader.readAsText(file[0]);

        //ファイルが読み込めたら
        reader.onload = function () {
          const jsn = reader.result;
          const parsedData = JSON.parse(jsn);
          console.log(`load json success`);
          callback(parsedData);
          fileTag.remove();
        };
      }, false);

      // clickイベントを発火させるには単純にclick()でいいんですね
      fileTag.click();
    }

    function loadTextData(callback = (txt) => {}){
      const fileTag = document.createElement("input");
      fileTag.setAttribute("type", "file");
        //const clickEvent = new Event("change");
      fileTag.addEventListener("change", function (e) {
        const file = e.target.files;
        const reader = new FileReader();
        // ファイルが無かった場合は何もしない。
        if(file.length===0) return;

        const fileType = file[0].name.split(".").pop();
        if(fileType !== "txt"){
          console.log("failure. please select txt file.");
          return;
        }

        //ファイルが複数読み込まれた際に、1つめを選択
        reader.readAsText(file[0]);

        //ファイルが読み込めたら
        reader.onload = function () {
          const txt = reader.result;
          console.log(`load text success`);
          callback(txt);
          fileTag.remove();
        };
      }, false);

      // clickイベントを発火させるには単純にclick()でいいんですね
      fileTag.click();
    }

    // '.'でsplitして1番を取る。長さ0ならpngとする。
    function _getFilenameData(name){
      if(typeof name !== 'string'){
        // TODO: エラーの理由
        console.error("ファイル名が文字列でないため処理できません");
        return null;
      }

      const splitted = name.split(".");
      if(splitted.length === 0){
        // TODO: エラーの理由
        console.error("空文字である可能性があります");
        return null;
      }

      const properName = splitted[0];
      if(splitted.length === 1){
        return {mime:'image/png', filename:`${properName}.png`};
      }

      switch(splitted[1]){
        case "png":
        case "PNG":
          return {mime:'image/png', filename:`${properName}.png`};
        case "jpg":
        case "JPG":
          return {mime:'image/jpeg', filename:`${properName}.jpg`};
        case "jpeg":
        case "JPEG":
          return {mime:'image/jpeg', filename:`${properName}.jpeg`};
        case "avif":
        case "AVIF":
          return {mime:'image/avif', filename:`${properName}.avif`};
      }
      // TODO: エラーの理由
      console.error("拡張子が対応していません");
      return null;
    }

    // 一時的にaタグを作りdownload属性を設定する。イベントを発火させることでダウンロードが実行される。
    function _downloadURI(filename, uri){
      const link = document.createElement('a');
      link.download = filename;
      link.href = uri;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
    }

    // シンプルなキャンバス保存用の関数。
    // デフォルトはpngとする
    // 非同期関数にしました。理由はOffscreenCanvasに対応させるためです。
    async function saveCanvas(cvs, name = 'canvasFile'){
      const data = await _getFilenameData(name);
      if(data === null){
        console.log("save failure...");
        return false;
      }

      // offscreenCanvasの場合
      // https://developer.mozilla.org/ja/docs/Web/API/OffscreenCanvas/convertToBlob
      let datauri;
      if(cvs instanceof HTMLCanvasElement){
        datauri = await cvs.toDataURL(data.mime);
      }else if(cvs instanceof OffscreenCanvas){
        // OffscreenCanvasのconvertToBlobはPromiseを返すので直接的なやり方ではURLを取得できません。
        // awaitを使って非同期関数内でPromiseの結果をダイレクトに取得します。
        const blob = await cvs.convertToBlob({type:data.mime});
        datauri = await URL.createObjectURL(blob);
      }else{
        console.error("サポートされていない形式です");
        return false;
      }

      _downloadURI(data.filename, datauri);
      // saveが終わったら破棄する
      URL.revokeObjectURL(datauri);
      return true;
    }

    // textデータの保存
    async function saveText(data, name = 'textFile', postFix = 'txt'){
      // 一時的にaタグを作る
      const link = document.createElement("a");
      // encodeする
      link.href = "data:text/plain," + encodeURIComponent(data);
      link.download = `${name}.${postFix}`;
      link.click();
      link.remove();
    }

    // JSONデータの保存
    async function saveJSON(obj, name = 'jsonFile'){
      // JSON形式にする
      const data = await JSON.stringify(obj);
      // 一時的にaタグを作る
      const link = document.createElement("a");
      // encodeする
      link.href = "data:text/plain," + encodeURIComponent(data);
      link.download = `${name}.json`;
      link.click();
      link.remove();
    }

    // 関数の概要
    // amountsは0から始まる単調増加列
    // prgが0か1か
    // prgが0ならindex=0のratio=0
    // prgが1ならindexは末尾でratio=0
    // それ以外の場合はa[i]<=prg*total<a[i+1]であるようなiをindexとしてratioの計算をする
    // iは条件を満たすもののうち最大のものとする
    // a[i]とa[i+1]の間のどこに位置するかのratioを返す形
    // 汎用関数
    function mapAmount(amounts, prg){
      // ああこれでいいか。amountsとprg. 末尾にtotalが入ってるんだよね。
      if(prg <= 0){
        return {index:0, ratio:0};
      }
      if(prg >= 1){
        return {index:amounts.length-1, ratio:0};
      }
      const total = amounts[amounts.length-1];
      const s = total*prg;
      let index = 0;
      // 二分法で高速化できる...
      for(let k=amounts.length-1; k>=0; k--){
        if(amounts[k] <= s){ index = k; break; }
      }
      if(index >= amounts.length-1){
        return {index:amounts.length-1, ratio:0};
      }
      const leftAmount = amounts[index];
      const rightAmount = amounts[index+1];
      if(leftAmount < rightAmount){
        return {index:index, ratio:(s - leftAmount)/(rightAmount - leftAmount)};
      }
      return {index:index, ratio:0};
    }

    // bdは欲しいがalignmentは不要という場合に使う
    function getTextBoundingRect(ctx, txt, x, y){
      const m = ctx.measureText(txt);
      const AL = m.actualBoundingBoxLeft;
      const AR = m.actualBoundingBoxRight;
      const AT = m.actualBoundingBoxAscent;
      const AB = m.actualBoundingBoxDescent;
      return {x:x-AL, y:y-AT, w:AL+AR, h:AT+AB};
    }

    // alignmentにbdが活用される必要は無い。両者は独立していていい。互いに連携する必要は無いだろう。

    // (x,y)をleft,center,rightまたはtop,center,bottomのどこに揃えたいかを取得するもの
    // たとえば(x,y)を入力値としleft,topを指定するとx,yがleft,topになるようなx,yが出力される。
    function getTextAlign(ctx, txt, x, y, xAlign='center', yAlign='center'){
      const m = ctx.measureText(txt);
      const AL = m.actualBoundingBoxLeft;
      const AR = m.actualBoundingBoxRight;
      const AT = m.actualBoundingBoxAscent;
      const AB = m.actualBoundingBoxDescent;
      const result = {};
      switch(xAlign){
        case 'left':
          result.x = x+AL; break;
        case 'center':
          result.x = x+(AL-AR)/2; break;
        case 'right':
          result.x = x-AR; break;
      }
      switch(yAlign){
        case 'top':
          result.y = y+AT; break;
        case 'center':
          result.y = y+(AT-AB)/2; break;
        case 'bottom':
          result.y = y-AB; break;
      }
      return result;
    }

    // segmenterの一般的な作り方
    // const segmenter = new Intl.Segmenter('ja', {granularity:'grapheme'});
    // 参考：https://qiita.com/axoloto210/items/a1e81e989f1f2f8e1795
    // 'grapheme'を'word'や'sentence'にすると面白いらしいです。

    // こっちは残そうか。
    function getPartialText(segmenter, txt, prg=1){
      if(prg<=0) return "";
      if(prg>=1) return txt;
      const letters = [...segmenter.segment(txt)].map(s => s.segment);

      let result = "";
      // ここでroundを使うのはいい考えだと思う。
      for(let i=0; i < Math.round(prg*letters.length); i++){ result += letters[i]; }
      return result;
    }

    // まあこうなるわな。
    // ctx, segmenterで始まってるのは...クラス化します？ん～。
    // まあこれも別に排除しなくてもいいか。
    // segmenterはごめんなさいって感じだけどね。だからあんま使わないとは思うよ。
    function drawPartialText(ctx, segmenter, txt, x, y, prg=1, options = {}){
      if(prg <= 0) return;
      if(prg >= 1){ drawText(ctx, txt, x, y, options); return; }

      const partialText = getPartialText(segmenter, txt, prg);

      drawText(ctx, partialText, x, y, options);
    }

    // 改行
    function drawText(ctx, txt, x, y, options = {}){
      if(txt === "") return;

      const {xAlign = "center", yAlign = "center", leading = 1.5, commands = ["fill"]} = options;
      const texts = txt.split('\n');

      // 空行の場合はどうするか？空行が無いなら、空行ではないのは事前にもう確かめてあるんで
      // ...改行記号だけの場合？知らん。やめろ。
      // 空行ではない行のheightの平均で決めればいい。
      // だからalignsとheightsの計算は思考停止mapは使わない方がいいかもね。

      const aligns = [];
      const heights = [];
      for(let i=0; i<texts.length; i++){
        if(texts[i] === ""){
          aligns.push(null); heights.push(null); continue;
        }
        // どうせだからhが0の場合も排除するか
        const bd = getTextBoundingRect(ctx, texts[i], x, y);
        if(bd.h === 0){
          aligns.push(null); heights.push(null); continue;
        }
        // bd.h > 0の場合だけ入れましょう
        aligns.push(getTextAlign(ctx, texts[i], x, y, xAlign, "top"));
        heights.push(bd.h);
      }

      // まあ改行だけとか空行だけとかそういう意味不明なケースは排除しましょう
      if(aligns.every((align) => align === null)) return;

      // meanHeightの方がいいかもしれないんでmeanHeight使うかな。知らんけども。
      let nonNullTextCount = 0;
      let heightSum = 0;
      for(let i=0; i<heights.length; i++){
        if(heights[i] !== null){
          nonNullTextCount++;
          heightSum += heights[i];
        }
      }
      const meanHeight = heightSum/nonNullTextCount;

      let textHeight = 0;
      for(let i=0; i<heights.length; i++){
        const h = (heights[i] !== null ? heights[i] : meanHeight);
        textHeight += h;
        if(i < heights.length-1){
          textHeight += h * (leading - 1);
        }
      }

      let yOffset = 0;
      switch(yAlign){
        case "top":
          yOffset = 0; break;
        case "center":
          yOffset = -textHeight*0.5; break;
        case "bottom":
          yOffset = -textHeight; break;
      }
      // 描画関数ここで。
      const execute = (t, x, y) => {
        for(let m=0; m<commands.length; m++){
          switch(commands[m]){
            case "fill":
              ctx.fillText(t, x, y); break;
            case "stroke":
              ctx.strokeText(t, x, y); break;
          }
        }
      }
      for(let i=0; i<texts.length; i++){
        let leftSpaceOffset = 0;
        let rightSpaceOffset = 0;
        let isSpaceOnly = true;
        for(let k=0; k<texts[i].length; k++){
          const sp = texts[i][k];
          if(sp === " "){ leftSpaceOffset += meanHeight*0.5; }
          else if(sp === "　"){ leftSpaceOffset += meanHeight; }
          else{
            isSpaceOnly = false; break;
          }
        }
        for(let k=texts[i].length-1; k>=0; k--){
          const sp = texts[i][k];
          if(sp === " "){ rightSpaceOffset += meanHeight*0.5; }
          else if(sp === "　"){ rightSpaceOffset += meanHeight; }
          else{
            isSpaceOnly = false; break;
          }
        }
        // この時点でisSpaceOnlyがtrueの場合、空行ということになるが...
        // なおスペースが無くて""であっても空行になる。
        if(isSpaceOnly){
          yOffset += meanHeight * leading;
          continue;
        }
        execute(
          texts[i],
          aligns[i].x + (xAlign !== 'right' ? leftSpaceOffset : 0) - (xAlign !== 'left' ? rightSpaceOffset : 0),
          aligns[i].y + yOffset
    	);
        yOffset += meanHeight * leading;
      }
      // おわり？
    }

    // Measurable Texts
    // アラインメントをオリジナルテキストを元に取得したうえで
    // パーシャルテキストを用意する形ですかね...
    // length？
    // Segmenterに基づいて長さを決めてamount列をってしないとまずいかもしれないですね
    // というのも、
    // Segmenterを使わないとamountの列を作れないんですが
    // 描画時にもこれを使うと二度手間になってしまうんで
    // graphemeに分ける処理をinitの1回だけにしたいがために
    // ...っていうね。だからセンテンスに分けるよりその方がいいですよね。
    // まあテキストを分割する機会がそもそもあんまないけど。
    // じゃあさっさと終わらせよう。
    class MTS{
      constructor(txt = ""){
        this.txt = txt;
        this.heights = [];
        this.graphemesArray = []; // graphemesのArray.
        this.texts = []; // そういえばこれも要るんだった。なぜ？yAlignがおかしくなるから。
        this.lengthAmountArray = []; // 2,3,4,5から...とかそういう。
        this.meanHeight = 0;
        this.segmenter = new Intl.Segmenter('ja', {granularity:'grapheme'});
        this.init();
      }
      add(txt){
        this.txt += `\n${txt}`;
        return this;
      }
      set(txt){
        this.txt = txt;
        return this;
      }
      initHeights(ctx){
        // heights関連だけ描画時にやるか。コンテキストが必要な部分だけ描画時にやろう。
        this.heights = [];
        this.meanHeight = 0;

        // 各成分を見て空っぽならnullを入れる...
        for(let i=0; i<this.texts.length; i++){
          if(this.texts[i] === ""){
            this.heights.push(null); continue;
          }
          // どうせだからhが0の場合も排除するか
          // ここには と　だけの場合も含まれる（space only）
          const bd = getTextBoundingRect(ctx, this.texts[i], 0, 0);
          if(bd.h === 0){
            this.heights.push(null);
            // この場合は空行にしてしまおう
            this.texts[i] = "";
            continue;
          }
          // bd.h > 0の場合
          this.heights.push(bd.h);
        }

        // nullしかない場合はここで切る
        if(this.heights.every((h) => h === null)){
          this.heights = [];
          this.txt = "";
          return;
        }

        // meanHeightの方がいいかもしれないんでmeanHeight使うかな。知らんけども。
        // nullのみの場合は弾いてあるのでnonNullTextCount>=1は保証されている
        let nonNullTextCount = 0;
        let heightSum = 0;
        for(let i=0; i<this.heights.length; i++){
          if(this.heights[i] !== null){
            nonNullTextCount++;
            heightSum += this.heights[i];
          }
        }

        this.meanHeight = heightSum/nonNullTextCount;
      }
      init(options = {}){
        // this.txtは既に用意されているとする

        this.graphemesArray = [];
        this.texts = [];
        this.lengthAmountArray = [0];

        // 空文字の場合は何もしない
        if(this.txt === "") return this;
        // まず改行で区切る
        this.texts = this.txt.split('\n');

        // height関連は描画時にやる。

        // あとはamountを計算してprogressの際に使えるようにする...
        // そのためにまずgraphemeに分ける
        for(let i=0; i<this.texts.length; i++){
          const row = this.texts[i];
          this.graphemesArray[i] = [...this.segmenter.segment(row)].map(s => s.segment);
        }
        // grapheme単位での文字の個数に基づいたamountsを作る形
        for(let i=0; i<this.texts.length; i++){
          this.lengthAmountArray[i+1] = this.lengthAmountArray[i] + this.graphemesArray[i].length;
        }
        // これで一通り作業は終了
        return this;
      }
      execute(ctx, txt, x, y, commands = ["fill"]){
        for(let m=0; m<commands.length; m++){
          switch(commands[m]){
            case "fill":
              ctx.fillText(txt, x, y); break;
            case "stroke":
              ctx.strokeText(txt, x, y); break;
          }
        }
      }
      display(ctx, x, y, prg = 1, options = {}){
        // height関連の処理
        this.initHeights(ctx);

        if(this.txt === "") return;

        const {
          xAlign = 'center', yAlign = 'center', leading = 1.5, commands = ["fill"],
          fillStyle = "", strokeStyle = ""
        } = options;


        // prgを元に描画範囲を決める
        const m = mapAmount(this.lengthAmountArray, prg);

        // 描画するテキストを決める
        const targetRows = [];
        for(let i=0; i<m.index; i++){
          const graphemes = this.graphemesArray[i];
          let s = "";
          for(let k=0; k<graphemes.length; k++){ s += graphemes[k]; }
          targetRows.push(s);
        }

        // m.index < this.lengthAmountArray.length-1 である場合、残りを入れる...
        if(m.index < this.lengthAmountArray.length - 1){
          let s = "";
          const finalGraphemes = this.graphemesArray[m.index];
          for(let k=0; k<Math.round(m.ratio * finalGraphemes.length); k++){
            s += finalGraphemes[k];
          }
          targetRows.push(s);
        }

        // targetRowsの長さに応じてtotalHeightを決める。
        let totalHeight = 0;
        for(let i=0; i<targetRows.length; i++){
          const h = (this.heights[i] !== null ? this.heights[i] : this.meanHeight);
          totalHeight += h;
          if(i < targetRows.length-1){
            totalHeight += h * (leading - 1);
          }
        }

        // totalHeightとyAlignからyOffsetが決まる
        let yOffset = 0;
        switch(yAlign){
          case 'top':
            yOffset = 0; break;
          case 'center':
            yOffset = -totalHeight*0.5; break;
          case 'bottom':
            yOffset = -totalHeight; break;
        }
        // targetRowsを元にalignsを用意する
        // しかしyAlignはホールテキストを使う必要がある
        // そうしないといわゆる「がたつき」が起きてしまうので
        const aligns = [];
        for(let i=0; i<targetRows.length; i++){
          // このように、2種類のアラインメントを組み合わせる。
          const partialAlign = getTextAlign(ctx, targetRows[i], x, y, xAlign, 'top');
          const totalAlign = getTextAlign(ctx, this.texts[i], x, y, xAlign, 'top');
          aligns.push({x:partialAlign.x, y:totalAlign.y});
        }

        // 色とかconfigはここでやるか。全体適用だからな。
        if(fillStyle !== ""){
          ctx.fillStyle = fillStyle;
        }
        if(strokeStyle !== ""){
          ctx.strokeStyle = strokeStyle;
        }
        // configは関数。位置とか臨時で変えたい場合用。
        if(typeof options.config === 'function'){
          options.config(ctx);
        }
        // サンドイッチは必要ないでしょう。煩雑になる。
        // 結局それは、スケッチの方向性としてステートマシンで行くのかステートレスで行くのかっていうことになる。
        // 2DはWebGLと一緒でステートマシンなので、ステートレスは疑似的にしか実現できない。それでもその方が都合がいい場合は、こうするというわけ。

        for(let i=0; i<targetRows.length; i++){
          const row = targetRows[i];
          let leftSpaceOffset = 0;
          let rightSpaceOffset = 0;
          let isSpaceOnly = true;
          for(let k=0; k<row.length; k++){
            const sp = row[k];
            if(sp === " "){ leftSpaceOffset += this.meanHeight*0.5; }
            else if(sp === "　"){ leftSpaceOffset += this.meanHeight; }
            else{
              isSpaceOnly = false; break;
            }
          }
          for(let k=row.length-1; k>=0; k--){
            const sp = row[k];
            if(sp === " "){ rightSpaceOffset += this.meanHeight*0.5; }
            else if(sp === "　"){ rightSpaceOffset += this.meanHeight; }
            else{
              isSpaceOnly = false; break;
            }
          }

          // この時点でisSpaceOnlyがtrueの場合、空行ということになるが...
          // なおスペースが無くて""であっても空行になる。
          if(isSpaceOnly){
            yOffset += this.meanHeight * leading;
            continue;
          }
          this.execute(
            ctx, row,
            aligns[i].x + (xAlign !== 'right' ? leftSpaceOffset : 0) - (xAlign !== 'left' ? rightSpaceOffset : 0),
            aligns[i].y + yOffset,
            commands
    	  );
          // meanHeightかheights[i]かで悩むんだけどどうしようね。
          // meanHeightの定義を考えるなら全体の長さは変わらないですから、これでいきましょう。
          yOffset += this.meanHeight * leading;
        }
      }
      displayAll(ctx, x, y, options = {}){
        // context忘れてた
        this.display(ctx, x, y, 1, options = {});
      }
    }

    // getPerformanceLevel.
    // 戻り値は'low'もしくは'high'とする
    function getPerformanceLevel(){
      const nav = window.navigator;

      if (nav.platform !== undefined) {
        // platformが定義されている場合
        switch (nav.platform) {
          case "Win32": // Windowsだったら
          case "MacIntel": // OS Xだったら
            return "high";
          case "iPhone": // iPhoneだったら
          default:
            // その他の端末も
            return "low";
        }
      } else if (nav.userAgentData !== undefined) {
        // userAgentDataが利用可能な場合
        if (nav.userAgentData.mobile) {
          return "low";
        } else {
          return "high";
        }
      }
      // いずれでもなければ安全のためlowにする
      return "low";
    }

    // Damper. 減衰器。
    utils.Damper = Damper;

    // Array関連
    utils.ArrayWrapper = ArrayWrapper;
    utils.LoopArray = LoopArray;
    utils.RoundRobinArray = RoundRobinArray;
    utils.RandomChoiceArray = RandomChoiceArray;

    // CrossReferenceArray関連
    utils.CrossReferenceArray = CrossReferenceArray;
    utils.Bullet = Bullet;
    utils.Gun = Gun;

    // Tree関連
    utils.Tree = Tree;
    utils.Vertice = Vertice;
    utils.Edge = Edge;

    // Tree関連の補助関数
    utils.morton16 = morton16; // 16bit符号なし整数の対を単整数と紐付ける。
    utils.morton16Symmetry = morton16Symmetry;
    utils.unionFind = unionFind; // unionFindです

    // Clock関連. Clock以外は廃止
    utils.Clock = Clock;

    // Sequencer関連. Sequencerはtypeで分けるように変更.
    // さらにSpotEventSeed以外を廃止
    utils.Sequencer = Sequencer;
    utils.SpotEvent = SpotEvent;
    utils.ScoreParser = ScoreParser;

    utils.parseValue = parseValue; // 一応。使うかどうか知らないけど。

    // Easing.
    utils.Easing = Easing;

    // loading関連
    //utils.ResourceLoader = ResourceLoader;
    utils.loadBlob = loadBlob;
    utils.loadImage = loadImage;
    utils.loadText = loadText;
    utils.loadJSON = loadJSON;
    utils.loadAudio = loadAudio;
    utils.loadVideo = loadVideo;
    utils.loadArrayBuffer = loadArrayBuffer;
    utils.loadFontFile = loadFontFile;
    // 以下3つはconfigにぶち込むと楽々リソースをロードできるので便利
    utils.loadImageData = loadImageData;
    utils.loadTextData = loadTextData;
    utils.loadJsonData = loadJsonData;

    // save関連
    utils.saveCanvas = saveCanvas;
    utils.saveText = saveText;
    utils.saveJSON = saveJSON;

    // 分類できない補助関数
    utils.mapAmount = mapAmount;

    // text関連のユーティリティ
    utils.getTextBoundingRect = getTextBoundingRect;
    utils.getTextAlign = getTextAlign;
    utils.getPartialText = getPartialText;
    utils.drawPartialText = drawPartialText;
    utils.drawText = drawText;
    utils.MTS = MTS; // Measurable Texts.

    // その他、パフォーマンスレベルの取得など。
    utils.getPerformanceLevel = getPerformanceLevel;

    return utils;
  })();

  // ------------------------------------------------------------------------------------------------------------------------------------------ //

  // foxIA. インタラクション関連。
  const foxIA = (function(){
    const ia = {};

    class PointerPrototype{
      constructor(){
        this.id = -1;
        this.parent = null; // 親のInteractionクラス。KAとかいろいろ応用できそう
        this.x = 0;
        this.y = 0;
        this.dx = 0;
        this.dy = 0;
        this.prevX = 0;
        this.prevY = 0;
        this.rect = {width:0, height:0, left:0, top:0};
        this.button = -1; // マウス用ボタン記録。-1:タッチですよ！の意味
      }
      mouseInitialize(e, rect, parent = null){
        this.x = e.clientX - rect.left;
        this.y = e.clientY - rect.top;
        this.parent = parent;
        const {width, height, left, top} = rect;
        this.rect = {width, height, left, top};
        this.prevX = this.x;
        this.prevY = this.y;
        this.button = e.button; // 0:left, 1:center, 2:right
      }
      mouseDownAction(e){
      }
      mouseUpdate(e){
        this.prevX = this.x;
        this.prevY = this.y;
        this.dx = (e.clientX - this.rect.left - this.x);
        this.dy = (e.clientY - this.rect.top - this.y);
        this.x = e.clientX - this.rect.left;
        this.y = e.clientY - this.rect.top;
      }
      mouseMoveAction(e){
      }
      mouseUpAction(e){
      }
      touchInitialize(t, rect, parent = null){
        this.id = t.identifier;
        this.x = t.clientX - rect.left; // 要するにmouseX的なやつ
        this.y = t.clientY - rect.top; // 要するにmouseY的なやつ
        this.parent = parent;
        const {width, height, left, top} = rect;
        this.rect = {width, height, left, top};
        this.prevX = this.x;
        this.prevY = this.y;
      }
      updateCanvasData(rect){
        // マウスでもタッチでも実行する
        const prevLeft = this.rect.left;
        const prevTop = this.rect.top;
        const {width, height, left, top} = rect;
        this.rect = {width, height, left, top};
        this.x += prevLeft - left;
        this.y += prevTop - top;
        this.prevX += prevLeft - left;
        this.prevY += prevTop - top;
      }
      touchStartAction(t){
      }
      touchUpdate(t){
        this.prevX = this.x;
        this.prevY = this.y;
        this.dx = (t.clientX - this.rect.left - this.x);
        this.dy = (t.clientY - this.rect.top - this.y);
        this.x = t.clientX - this.rect.left;
        this.y = t.clientY - this.rect.top;
      }
      touchMoveAction(t){
      }
      touchEndAction(t){
      }
    }

    // pointerの生成関数で初期化する。なければPointerPrototypeが使われる。
    // 一部のメソッドはオプションで用意するかしないか決めることにしましょう
    // mouseLeaveとかdoubleClickとか場合によっては使わないでしょう
    // そこらへん
    // canvasで初期化できるようにするか～。で、factoryはoptionsに含めてしまおう。
    // 特に指定が無ければ空っぽのoptionsでやればいい。factoryが欲しい、clickやdblclickを有効化したい場合に
    // optionsを書けばいいわね。
    // setFactoryは必要になったら用意しましょ
    // 仕様変更(20240923): factoryがnullを返す場合はpointerを生成しない。かつ、タッチエンド/マウスアップの際に
    // pointersが空の場合は処理を実行しない。これにより、factoryで分岐処理を用意することで、ポインターの生成が実行されないようにできる。
    class Interaction{
      constructor(canvas, options = {}){
        this.canvas = canvas; // なんか知らないけど持たせてもいいんじゃないの？
        this.pointers = [];
        this.factory = ((t) => new PointerPrototype());
        // leftとtopがwindowのサイズ変更に対応するために必要
        // コンストラクタでは出来ませんね。初期化時の処理。
        this.rect = {width:0, height:0, left:0, top:0};
        this.tapCount = 0; // ダブルタップ判定用
        this.firstTapped = {x:0, y:0};
        // コンストラクタで初期化しましょ
        this.initialize(canvas, options);
      }
      getCanvas(){
        // なんか必要になったので用意する
        return this.canvas;
      }
      initialize(canvas, options = {}){
        // 念のためpointersを空にする
        this.pointers = [];
        // factoryを定義
        const {factory = ((t) => new PointerPrototype())} = options;
        this.factory = factory;
        // 横幅縦幅を定義
        // touchの場合はこうしないときちんとキャンバス上の座標が取得できない
        // どうもrectからwidthとheightが出る？じゃあそれでいいですね。pixelDensityによらない、css上の値。
        const {width, height, left, top} = canvas.getBoundingClientRect();
        this.rect = {width, height, left, top};
        // 右クリック時のメニュー表示を殺す
        // 一応デフォルトtrueのオプションにするか...（あんま意味ないが）
        const {preventOnContextMenu = true} = options;
        if(preventOnContextMenu){
          // スケッチと文章が混在する場合に外側のメニューまで禁止するのはまずいので。
          //document.oncontextmenu = (e) => { e.preventDefault(); }
          canvas.oncontextmenu = (e) => { e.preventDefault(); }
        }
        // touchのデフォルトアクションを殺す
        //canvas.style["touch-action"] = "none";
        // イベントリスナー
        // optionsになったのね。じゃあそうか。passiveの規定値はfalseのようです。指定する必要、ないのか。
        // そして1回のみの場合はonceをtrueにするようです。
        // たとえば警告なんかに使えるかもしれないですね。ていうか明示した方がいいのか。
        // 以降はdefaultIAと名付ける、これがtrueデフォルトで、falseにするとこれらを用意しないようにできる。
        // たとえば考えにくいけどホイールしか要らないよって場合とか。
        const {defaultIA = true, wheel = true} = options;
        if (defaultIA) {
          // マウス
          canvas.addEventListener('mousedown', this.mouseDownAction.bind(this), {passive:false});
          window.addEventListener('mousemove', this.mouseMoveAction.bind(this), {passive:false});
          window.addEventListener('mouseup', this.mouseUpAction.bind(this), {passive:false});
          // タッチ（ダブルタップは無いので自前で実装）
          canvas.addEventListener('touchstart', this.touchStartAction.bind(this), {passive:false});
          window.addEventListener('touchmove', this.touchMoveAction.bind(this), {passive:false});
          window.addEventListener('touchend', this.touchEndAction.bind(this), {passive:false});
        }
        // ホイールはキャンバス外で実行することはまずないですね...canvasでいいかと。
        if (wheel) { canvas.addEventListener('wheel', this.wheelAction.bind(this), {passive:false}); }

        // リサイズの際にleftとtopが変更されるのでそれに伴ってleftとtopを更新する
        window.addEventListener('resize', (function(){
          this.updateCanvasData();
        }).bind(this));
        window.addEventListener('scroll', (function(){
          this.updateCanvasData();
        }).bind(this));

        // options. これらは基本パソコン環境前提なので（スマホが関係ないので）、オプションとします。
        const {
          mouseenter = false, mouseleave = false, click = false, dblclick = false,
          keydown = false, keyup = false
        } = options;
        // マウスの出入り
        if (mouseenter) { canvas.addEventListener('mouseenter', this.mouseEnterAction.bind(this), {passive:false}); }
        if (mouseleave) { canvas.addEventListener('mouseleave', this.mouseLeaveAction.bind(this), {passive:false}); }
        // クリック
        if (click) { canvas.addEventListener('click', this.clickAction.bind(this), {passive:false}); }
        if (dblclick) { canvas.addEventListener('dblclick', this.doubleClickAction.bind(this), {passive:false}); }
        // キー(keypressは非推奨とのこと）
        // いわゆる押しっぱなしの時の処理についてはフラグの切り替えのために両方必要になるわね
        if (keydown) { window.addEventListener('keydown', this.keyDownAction.bind(this), {passive:false}); }
        if (keyup) { window.addEventListener('keyup', this.keyUpAction.bind(this), {passive:false}); }
      }
      getRect(){
        return this.rect;
      }
      updateCanvasData(){
        // これでいいはず。おかしいと思ったわ。いいんかな...いいんかな？
        // 多分今までおとがめなしだけだっただけだと思う。
        const newRect = this.canvas.getBoundingClientRect();
        // 対象のキャンバスを更新
        const {width, height, left, top} = newRect;
        this.rect = {width, height, left, top};
        for(const p of this.pointers){ p.updateCanvasData(newRect); }
      }
      mouseDownAction(e){
        this.mouseDownPointerAction(e);
        this.mouseDownDefaultAction(e);
      }
      mouseDownPointerAction(e){
        const p = this.factory(this);
        if (p === null) return; // factoryがnullを返す場合はpointerを生成しない
        p.mouseInitialize(e, this.rect, this);
        p.mouseDownAction(e);
        this.pointers.push(p);
      }
      mouseDownDefaultAction(e){
        // Interactionサイドの実行内容を書く
      }
      mouseMoveAction(e){
        this.mouseMovePointerAction(e);
        // なぜmovementを使っているかというと、
        // このアクションはポインターが無関係だから（ポインターが無くても実行される）
        // まずいのはわかってるけどね...
        // マウスダウン時のPointerの位置の計算についてはmovementが出てこないので
        // マウスダウン時しか要らない場合は使わないのもあり。
        this.mouseMoveDefaultAction(e.movementX, e.movementY, e.clientX - this.rect.left, e.clientY - this.rect.top);
      }
      mouseMovePointerAction(e){
        // pointerが生成されなかった場合は処理を実行しない
        if(this.pointers.length === 0){ return; }
        const p = this.pointers[0];
        p.mouseUpdate(e);
        p.mouseMoveAction(e);
      }
      mouseMoveDefaultAction(dx, dy, x, y){
        // Interactionサイドの実行内容を書く
      }
      mouseUpAction(e){
        this.mouseUpPointerAction(e);
        this.mouseUpDefaultAction(e);
      }
      mouseUpPointerAction(e){
        // pointerが生成されなかった場合は処理を実行しない
        if(this.pointers.length === 0){ return; }
        // ここで排除するpointerに何かさせる...
        const p = this.pointers[0];
        p.mouseUpAction(e);
        this.pointers.pop();
      }
      mouseUpDefaultAction(e){
        // Interactionサイドの実行内容を書く
      }
      mouse(e){
        // ホイールのイベントなどで正確なマウス座標が欲しい場合に有用
        // マウス限定なのでイベント内部などマウスが関係する処理でしか使わない方がいいです
        return {x:e.clientX - this.rect.left, y:e.clientY - this.rect.top};
      }
      wheelAction(e){
        // Interactionサイドの実行内容を書く
        // e.deltaXとかe.deltaYが使われる。下にホイールするとき正の数、上にホイールするとき負の数。
        // 速くホイールすると大きな数字が出る。おそらく仕様によるもので-1000～1000の100の倍数になった。0.01倍して使うといいかもしれない。
        // 当然だが、拡大縮小に使う場合は対数を使った方が挙動が滑らかになるしスケールにもよらないのでおすすめ。
      }
      clickAction(){
        // Interactionサイドの実行内容を書く。クリック時。左クリック。
      }
      mouseEnterAction(){
        // Interactionサイドの実行内容を書く。enter時。
      }
      mouseLeaveAction(){
        // Interactionサイドの実行内容を書く。leave時。
      }
      doubleClickAction(){
        // Interactionサイドの実行内容を書く。ダブルクリック時。
      }
      doubleTapAction(){
        // Interactionサイドの実行内容を書く。ダブルタップ時。自前で実装するしかないようです。初めて知った。
      }
      touchStartAction(e){
        this.touchStartPointerAction(e);
        this.touchStartDefaultAction(e);

        // 以下、ダブルタップ用
        // マルチタップ時にはイベントキャンセル（それはダブルタップではない）
        if(this.pointers.length > 1){ this.tapCount = 0; return; }
        // シングルタップの場合、0ならカウントを増やしつつ350ms後に0にするカウントダウンを開始
        // ただし、factoryがnullを返すなど、pointerが生成されないならば、実行しない。
        // pointerが無い以上、ダブルタップの判定が出来ないので。
        if(this.pointers.length === 0){ return; }
        if(this.tapCount === 0){
          // thisをbindしないとおかしなことになると思う
          setTimeout((function(){ this.tapCount = 0; }).bind(this), 350);
          this.tapCount++;
          this.firstTapped.x = this.pointers[0].x;
          this.firstTapped.y = this.pointers[0].y;
        } else {
          this.tapCount++;
          // 最初のタップした場所とあまりに離れている場合はダブルとみなさない
          // 25くらいあってもいい気がしてきた
          const {x, y} = this.pointers[0];
          if(Math.hypot(this.firstTapped.x - x, this.firstTapped.y - y) > 25){ this.tapCount = 0; return; }
          if(this.tapCount === 2){
            this.doubleTapAction();
            this.tapCount = 0;
          }
        }
      }
      touchStartPointerAction(e){
        e.preventDefault();
        // targetTouchesを使わないとcanvas外のタッチオブジェクトを格納してしまう
        const currentTouches = e.targetTouches; // touchオブジェクトの配列
        const newPointers = [];
        // 新入りがいないかどうか調べていたら増やす感じですね
        // targetTouchesのうちでpointersに入ってないものを追加する処理です
        // 入ってないかどうかはidで調べます
        for (let i = 0; i < currentTouches.length; i++){
          let equalFlag = false;
          for (let j = 0; j < this.pointers.length; j++){
            if (currentTouches[i].identifier === this.pointers[j].id){
              equalFlag = true;
              break;
            }
          }
          if(!equalFlag){
            const p = this.factory(this);
            if (p === null) return; // factoryがnullを返す場合はpointerを生成しない
            p.touchInitialize(currentTouches[i], this.rect, this);
            p.touchStartAction(currentTouches[i]);
            newPointers.push(p);
          }
        }
        this.pointers.push(...newPointers);
      }
      touchStartDefaultAction(e){
        // Interactionサイドの実行内容を書く。touchがスタートした時
      }
      touchMoveAction(e){
        // pointerごとにupdateする
        this.touchMovePointerAction(e);
        if (this.pointers.length === 1) {
          // swipe.
          const p0 = this.pointers[0];
          this.touchSwipeAction(
            p0.x - p0.prevX, p0.y - p0.prevY, p0.x, p0.y, p0.prevX, p0.prevY
          );
        } else if (this.pointers.length > 1) {
          // pinch in/out.
          const p = this.pointers[0];
          const q = this.pointers[1];
          // pとqから重心の位置と変化、距離の変化を
          // 計算して各種アクションを実行する
          const gx = (p.x + q.x) * 0.5;
          const gPrevX = (p.prevX + q.prevX) * 0.5;
          const gy = (p.y + q.y) * 0.5;
          const gPrevY = (p.prevY + q.prevY) * 0.5;
          const gDX = gx - gPrevX;
          const gDY = gy - gPrevY;
          const curDistance = Math.hypot(p.x - q.x, p.y - q.y);
          const prevDistance = Math.hypot(p.prevX - q.prevX, p.prevY - q.prevY)
          // 今の距離 - 前の距離
          const diff = curDistance - prevDistance;
          // 今の距離 / 前の距離
          const ratio = curDistance / prevDistance;
          // 差も比も使えると思ったので仕様変更
          this.touchPinchInOutAction(diff, ratio, gx, gy, gPrevX, gPrevY);
          this.touchMultiSwipeAction(gDX, gDY, gx, gy, gPrevX, gPrevY);
          // rotateは一応用意するが、使うかどうかはその都度決めましょう
          const angle = Interaction.calculateRotationAngle(q.prevX-p.prevX, q.prevY-p.prevY, q.x-p.x, q.y-p.y);
          this.touchRotateAction(angle);
        }
      }
      touchMovePointerAction(e){
        // pointerが生成されなかった場合は処理を実行しない
        if(this.pointers.length === 0){ return; }
        //e.preventDefault();
        const currentTouches = e.targetTouches;
        for (let i = 0; i < currentTouches.length; i++){
          const t = currentTouches[i];
          for (let j = 0; j < this.pointers.length; j++){
            if (t.identifier === this.pointers[j].id){
              const p = this.pointers[j];
              p.touchUpdate(t);
              p.touchMoveAction(t);
            }
          }
        }
      }
      touchSwipeAction(dx, dy, x, y, px, py){
        // Interactionサイドの実行内容を書く。
        // dx,dyが変位。
      }
      touchPinchInOutAction(diff, ratio, x, y, px, py){
        // Interactionサイドの実行内容を書く。
        // diffは距離の変化。正の場合大きくなる。ratioは距離の比。
      }
      touchMultiSwipeAction(dx, dy, x, y, px, py){
        // Interactionサイドの実行内容を書く。
        // dx,dyは重心の変位。
      }
      touchRotateAction(angle){
        // prevP-->prevQをp-->qにする回転角度で何かしら実行する
      }
      touchEndAction(e){
        // End時のアクション。
        this.touchEndPointerAction(e);
        this.touchEndDefaultAction(e);
      }
      touchEndPointerAction(e){
        // pointerが生成されなかった場合は処理を実行しない
        if(this.pointers.length === 0){ return; }
        const changedTouches = e.changedTouches;
        for (let i = 0; i < changedTouches.length; i++){
          for (let j = this.pointers.length-1; j >= 0; j--){
            if (changedTouches[i].identifier === this.pointers[j].id){
              // ここで排除するpointerに何かさせる...
              const p = this.pointers[j];
              p.touchEndAction(changedTouches[i]);
              this.pointers.splice(j, 1);
            }
          }
        }
      }
      touchEndDefaultAction(e){
        // Interactionサイドの実行内容を書く。touchEndが発生した場合。
        // とはいえ難しいだろうので、おそらくpointersが空っぽの時とかそういう感じになるかと。
      }
      keyDownAction(e){
        // Interactionサイドの実行内容を書く。
        // キーが押されたとき
      }
      keyUpAction(e){
        // Interactionサイドの実行内容を書く。
        // キーが離れた時
        //console.log(e.code);
      }
      resizeAction(){
        // リサイズ時の処理。
      }
      getPointers(){
        return this.pointers;
      }
      static calculateRotationAngle(a, b, c, d){
        // ベクトル(a,b)をベクトル(c,d)にする回転の向きを正の向きとする。
        return Math.atan2(a*d-b*c, a*c+b*d);
      }
    }

    // addEventの方がよさそう
    // add
    // clear
    // addとclearでよいです
    // addでイベントを追加しclearですべて破棄します
    // addで登録するイベント名をリスナーに合わせました（有効化オプションもこれになってるので倣った形です）
    // 一応touchStartとdbltapと複数登録用意しました、が、一応デスクトップでの運用が主なので、
    // 本格的にやるならCCみたいに継承してね。
    class Inspector extends Interaction{
      constructor(canvas, options = {}){
        super(canvas, options);
        this.functions = {
          mousedown:[],
          mousemove:[],
          mouseup:[],
          wheel:[],
          click:[],
          mouseenter:[],
          mouseleave:[],
          dblclick:[],
          keydown:[],
          keyup:[],
          touchstart:[], // スマホだとclickが発動しないので代わりに。
          touchend:[], // タッチエンドあった方がいい？
          dbltap:[] // doubleTapですね。これも用意しておきましょ。
        };
      }
      execute(name, args){
        for (const func of this.functions[name]){
          func(...args);
        }
      }
      add(name, func){
        // 複数のインタラクションを同時に設定できるようにする
        if (typeof name === 'string') {
          this.functions[name].push(func);
        } else if (Array.isArray(name)) {
          for (const functionName of name) {
            this.functions[functionName].push(func);
          }
        }
      }
      clear(name){
        this.functions[name] = [];
      }
      mouseDownDefaultAction(e){
        this.execute("mousedown", arguments);
      }
      mouseMoveDefaultAction(dx, dy, x, y){
        this.execute("mousemove", arguments);
      }
      mouseUpDefaultAction(e){
        this.execute("mouseup", arguments);
      }
      wheelAction(e){
        this.execute("wheel", arguments);
      }
      clickAction(){
        this.execute("click", arguments);
      }
      mouseEnterAction(){
        this.execute("mouseenter", arguments);
      }
      mouseLeaveAction(){
        this.execute("mouseleave", arguments);
      }
      doubleClickAction(){
        this.execute("dblclick", arguments);
      }
      doubleTapAction(){
        this.execute("dbltap", arguments);
      }
      keyDownAction(e){
        this.execute("keydown", arguments);
      }
      keyUpAction(e){
        this.execute("keyup", arguments);
      }
      touchStartDefaultAction(e){
        this.execute("touchstart", arguments);
      }
      touchEndDefaultAction(e){
        this.execute("touchend", arguments);
      }
    }

    // これクラス化しよ？？Locaterがいい。
    // 簡易版。毎フレームupdateする。pointersを調べて末尾を取る。末尾なので、常に新規が採用される。
    // 位置情報を更新する。x,y,dx,dyを使う。また関数を導入できる。
    // 発動時、移動時、activeを前提として常時、終了時のアクションが存在する。終了時はタッチの場合、
    // pointersが空になるとき。なぜなら常に新規で更新されるので。
    // 取得するときclampとnormalizeのoptionを設けるようにしました。
    // factorを設けてすぐに値が変わらないようにできる仕組みを導入しました。
    // 自由に変えられるようにするかどうかは応相談...できるだけ軽量で行きたいので。
    // mouseFreeUpdateにより、マウスの場合にマウス移動で位置更新がされるようにするオプションを追加
    class Locater extends Interaction{
      constructor(canvas, options = {}){
        super(canvas, options);
        this.active = false;
        this.x = 0;
        this.y = 0;
        this.dx = 0;
        this.dy = 0;
        // 位置情報を滑らかに変化させたいときはoptionsでfactorを定義する。
        const {factor = 1} = options;
        this.factor = factor;
        // マウス操作の場合、位置情報をマウス移動に伴って変化させたい場合もあるでしょう。
        // mouseFreeUpdateのoptionを設けてそれが実現されるようにします
        const {mouseFreeUpdate = false} = options;
        this.mouseFreeUpdate = mouseFreeUpdate;
        // 関数族
        this.actions = {}; // activate, inActivate, move.
        // 関数のデフォルト。
        this.actions.activate = (e) => {};
        this.actions.move = (x, y, dx, dy) => {};
        this.actions.update = (x, y, dx, dy) => {};
        this.actions.inActivate = (e) => {};
        // ボタン.
        this.button = -1;
      }
      positionUpdate(x, y, dx, dy){
        // 位置情報の更新を関数化する
        // 急に変化させたくない場合に徐々に変化させる選択肢を設ける
        const factor = this.factor;
        this.x += (x - this.x) * factor;
        this.y += (y - this.y) * factor;
        this.dx += (dx - this.dx) * factor;
        this.dy += (dy - this.dy) * factor;
      }
      update(){
        if (this.pointers.length > 0) {
          // 末尾（新規）を採用する。
          // マウス操作でmouseFreeUpdateの場合これが実行されないようにするには、結局pointer.length>0ということは
          // もうactivateされててbutton>=0であるから、タッチならここが-1だから、そこで判定できる。そこで、
          // (this.button >= 0 && this.mouseFreeUpdate)の場合にキャンセルさせる。この場合!を使った方が分かりやすい。
          // 「マウスアクションにおいてmouseFreeUpdateの場合はactive時にはpositionをupdateしない」という日本語の翻訳になる。
          // buttonを使うことでタッチとマウスの処理を分けられるわけ。
          if (!(this.button >= 0 && this.mouseFreeUpdate)) {
            const p = this.pointers[this.pointers.length - 1];
            this.positionUpdate(p.x, p.y, p.dx, p.dy);
          }
        }
        if (this.active) {
          this.actions.update(this.x, this.y, this.dx, this.dy);
        }
      }
      setAction(name, func){
        // オブジェクト記法に対応
        if (typeof name === 'string') {
          this.actions[name] = func;
        } else if (typeof name === 'object') {
          for(const _name of Object.keys(name)){
            const _func = name[_name];
            this.actions[_name] = _func;
          }
        }
      }
      isActive(){
        return this.active;
      }
      getPos(options = {}){
        const {clamp = false, normalize = false} = options;
        const {width:w, height:h} = this.rect;
        // clampのoptionsがある場合は先にclampしてから正規化する。
        // dxとdyはclampの必要がない。
        const result = {x:this.x, y:this.y, dx:this.dx, dy:this.dy};
        if (clamp) {
          result.x = Math.max(0, Math.min(w, result.x));
          result.y = Math.max(0, Math.min(h, result.y));
        }
        // 正規化して0～1の値を返せるようにする。
        if (normalize) {
          result.x /= w;
          result.y /= h;
          result.dx /= w;
          result.dy /= h;
        }
        return result;
      }
      mouseDownDefaultAction(e){
        // ボタン. 0:left, 1:center, 2:right
        this.button = e.button;
        this.active = true;
        this.actions.activate(e); // e.buttonで処理分けた方が楽だわ。タッチの場合は常に-1だけどね。
      }
      mouseMoveDefaultAction(dx, dy, x, y){
        // mouseFreeUpdateがtrueであれば常に位置更新がされるようにする
        // タッチの場合ここは実行されないため、mouseFreeUpdateがtrueでも問題ない。
        if (this.mouseFreeUpdate) {
          // ああここか
          // xとyをそのまま使っちゃってる
          // ...
          this.positionUpdate(x, y, dx, dy);
        }
        if(this.active){
          this.actions.move(x, y, dx, dy);
        }
      }
      mouseUpDefaultAction(e){
        // activateされていないなら各種の処理は不要
        if (!this.active) return;
        this.active = false;
        this.actions.inActivate(e);
        // ボタンリセット
        this.button = -1;
      }
      touchStartDefaultAction(e){
        this.active = true;
        this.actions.activate(e);
      }
      touchSwipeAction(dx, dy, x, y, px, py){
        if (this.active) {
          this.actions.move(x, y, dx, dy);
        }
      }
      touchEndDefaultAction(e){
        // ここ、タッチポインタが一つでも外れるとオフになる仕様なんだけど、
        // タッチポインタ、末尾採用にしたから、全部空の時だけ発動でいいよ。
        // 空っぽになる場合、この時点でちゃんと空っぽだから。
        // ここもactiveでないのに実行されてしまうようですね...防いでおくか。
        if (this.active && this.pointers.length === 0) {
          this.active = false;
          this.actions.inActivate(e);
        }
      }
    }

    // キーを押したとき(activate), キーを押しているとき(update), キーを離したとき(inActivate),
    // それぞれに対してイベントを設定する。
    // 改変でキーコードが分かるようにするわ（どう使うか？showKeyCode:trueしたうえで使いたいキーをたたくだけ。）

    // キーごとにただひとつ生成されるagent
    // プロパティを持たせることで処理に柔軟性を持たせることができる。
    // もちろんすべてのagentが共通のプロパティを持つ必要はないが、
    // そこはメソッドで無視すればいいだけ。
    class KeyAgent{
      constructor(code){
        this.code = code;
        // tは親のKeyActionで、すなわちそれを受け取る。
        // 他のキーのactive状態などを分岐処理に利用できる。
        this.activateFunction = (t,a)=>{};
        this.updateFunction = (t,a)=>{};
        this.inActivateFunction = (t,a)=>{};
        this.active = false;
      }
      isActive(){
        return this.active;
      }
      activate(t){
        this.activateFunction(t, this);
        this.active = true;
      }
      update(t){
        this.updateFunction(t, this);
      }
      inActivate(t){
        this.inActivateFunction(t, this);
        this.active = false;
      }
      registAction(actionType, func){
        if(typeof actionType)
        this[actionType.concat("Function")] = func;
      }
    }

    // 改善案（同時押し対応）
    // isActiveが未定義の場合nullを返しているところをfalseを返すようにする
    // さらにactivate,update,inActivateの関数登録で引数を持たせられるようにする。その内容は第一引数で、
    // thisである。どう使うかというとたとえば(e)=>{if(e.isActive){~~~}}といった感じで「これこれのキーが押されている場合～～」
    // っていう、いわゆる同時押し対応をできるようにする。その際、たとえばBを押しながらAのときに、Bを押すだけの処理が存在しないと
    // isActiveがnullを返してしまうので、先のように変更したいわけです。
    // 改良版KeyAction.
    // agentをクラス化することでさらに複雑な処理を可能にする.
    // うん
    // PointerPrototypeで遊びたいので
    // オフにするのはやめましょ
    class KeyAction extends Interaction{
      constructor(canvas, options = {}){
        // keydown,keyupは何も指定せずともlistenerが登録されるようにする
        // こういう使い方もあるのだ（superの宣言箇所は任意！）
        options.keydown = true;
        options.keyup = true;
        super(canvas, options);
        this.keys = {};
        this.options = {
          showKeyCode:false, autoRegist:true
        }
        // keyAgentFactoryはcodeを引数に取る
        // codeごとに異なる毛色のagentが欲しい場合に有用
        const {keyAgentFactory = (code) => new KeyAgent(code)} = options;
        this.keyAgentFactory = keyAgentFactory;
        // showKeyCode: デフォルトはfalse. trueの場合、キーをたたくとコンソールにe.codeが表示される
        // autoRegist: デフォルトはtrue. trueの場合、キーをたたくと自動的にkeyActionObjectがそれに対して生成される。
      }
      enable(...args){
        // 各種オプションを有効化します。
        const arg = [...arguments];
        for (const name of arg) {
          this.options[name] = true;
        }
        return this;
      }
      disable(...args){
        // 各種オプションを無効化します。
        const arg = [...arguments];
        for (const name of arg) {
          this.options[name] = false;
        }
        return this;
      }
      registAction(code, actions = {}){
        if (typeof code === 'string') {
          const agent = this.keys[code];
          if (agent === undefined) {
            // 存在しない場合は、空っぽのアクションが生成される。指定がある場合はそれが設定される。
            //const result = {};
            const newAgent = this.keyAgentFactory(code);
            const {
              activate = (t,a) => {},
              update = (t,a) => {},
              inActivate = (t,a) => {}
            } = actions;
            newAgent.registAction("activate", activate);
            newAgent.registAction("update", update);
            newAgent.registAction("inActivate", inActivate);
            this.keys[code] = newAgent;
          } else {
            // 存在する場合、actionsで指定されたものだけ上書きされる。
            for (const actionType of Object.keys(actions)) {
              //agent[actionType] = actions[actionType];
              agent.registAction(actionType, actions[actionType]);
            }
          }
        } else if (typeof code === 'object') {
          // まとめて登録する場合。registActionsなんか要らんですよ。
          for(const name of Object.keys(code)) {
            this.registAction(name, code[name]);
          }
        }
        return this;
      }
      isActive(code){
        const agent = this.keys[code];
        if (agent === undefined) return false; // 未定義の場合はfalse.
        return agent.isActive();
      }
      keyDownAction(e){
        if (this.options.showKeyCode) {
          // showKeyCodeがonの場合、e.codeを教えてくれる。
          console.log(e.code);
        }
        // 何らかのキーが押されると、その瞬間に空っぽのアクションからなる
        // オブジェクトが生成される。それによりactive判定が可能になる。
        if (this.options.autoRegist) {
          this.registAction(e.code);
        }
        const agent = this.keys[e.code];
        if(agent === undefined || agent.isActive())return;
        agent.activate(this);
      }
      update(){
        for(const name of Object.keys(this.keys)){
          const agent = this.keys[name];
          if(agent.isActive()){
            agent.update(this); // this.isActiveなどの処理を可能にする。
          }
        }
      }
      keyUpAction(e){
        const agent = this.keys[e.code];
        if(agent===undefined || !agent.isActive()) return;
        agent.inActivate(this);
      }
    }

    // Commander.
    // PointerPrototypeの継承でなんかやりたいけどいちいち書くのめんどくさい、
    // 別にプロパティ持たせる気はなくて、this.xやthis.yでぐりぐりしたいだけなんだ...
    // って時に便利です。きちんと設計したい場合は自由度の高い通常のやり方を用いましょう。
    // pointerdown, pointermove, pointerupを使うと個別に処理を書くのをサボれます。
    class Commander extends Interaction{
      constructor(cvs, options = {}, commands = {}){
        options.factory = () => {
          return new Soldier(commands);
        }
        super(cvs, options);
      }
    }

    // Soldier.
    // これを継承すればpointerdownやpointerupをパラメータありで使うことができる。
    // Brushにはこっちの方が適任かもしれない。
    // e(event)で統一して問題ないです。混乱するんでやめよう。
    class Soldier extends PointerPrototype{
      constructor(commands = {}){
        super();
        const {
          mousedown = (e,p) => {},
          mousemove = (e,p) => {},
          mouseup = (e,p) => {},
          touchstart = (e,p) => {},
          touchmove = (e,p) => {},
          touchend = (e,p) => {},
          pointerdown,
          pointermove,
          pointerup
        } = commands;
        this.mousedown = (pointerdown === undefined ? mousedown : pointerdown);
        this.mousemove = (pointermove === undefined ? mousemove : pointermove);
        this.mouseup = (pointerup === undefined ? mouseup : pointerup);
        this.touchstart = (pointerdown === undefined ? touchstart : pointerdown);
        this.touchmove = (pointermove === undefined ? touchmove : pointermove);
        this.touchend = (pointerup === undefined ? touchend : pointerup);
      }
      mouseDownAction(e){
        this.mousedown(e, this);
      }
      mouseMoveAction(e){
        this.mousemove(e, this);
      }
      mouseUpAction(e){
        this.mouseup(e, this);
      }
      touchStartAction(e){
        this.touchstart(e, this);
      }
      touchMoveAction(e){
        this.touchmove(e, this);
      }
      touchEndAction(e){
        this.touchend(e, this);
      }
    }

    ia.Interaction = Interaction;
    ia.PointerPrototype = PointerPrototype;
    ia.Inspector = Inspector;
    ia.Locater = Locater;
    ia.KeyAgent = KeyAgent; // 追加(20240923)
    ia.KeyAction = KeyAction;
    ia.Commander = Commander; // 追加(20241020)
    ia.Soldier = Soldier; // 追加(20241020)

    return ia;
  })();

  // ------------------------------------------------------------------------------------------------------------------------------------------ //

  // foxAudio.
  const foxAudio = (function(){
    const audio = {};

    class AudioPlayer{
      constructor(){
        this.initializeFinished = false;
        this.actx = undefined;
        this.noiseBuffers = {};
        this.periodicWaves = {};
        this.audioBuffers = {};
        this.frequencyFunctions = {};
        this.gainFunctions = {};
        this.analyser = null;
        this.dataArray = null;
        this.arrayType = "uint"; // "uint"/"float"
        this.scale = "Cmajor"; // scale.
      }
      setScale(scaleName){
        // なんらかのテスト（候補になければ設定しない）
        // Cmajorとか色々入ってる。それ以外を許さない。
        if(!AudioPlayer.scales.includes(scaleName)){ return; }
        this.scale = scaleName;
      }
      async initialize(callback = (async function(){}), options = {}){
        if(this.actx !== undefined){ return; }
        this.actx = new AudioContext();
        // 長さ1秒のデフォルトを用意しておく
        this.createWhiteNoiseBuffer(1, "white_1");
        this.createPinkNoiseBuffer(1, "pink_1");
        this.createBrownNoiseBuffer(1, "brown_1");

        this.registFrequencyFunction("default", AudioPlayer.defaultFrequencyFunction);
        this.registGainFunction("default", AudioPlayer.defaultADSR);
        this.registGainFunction("reverb_curve0", AudioPlayer.reverb_curve0);
        await callback();
        // 最初のインタラクションで初期化だけしたい場合のためにフラグを設ける
        this.initializeFinished = true;
      }
      async presetInitialize(options = {}){
        // 別立てにするわ。使いたい場合は別に用意してね。awaitで。
        const {
          createPresetNoises = false, createPresetWaveTables = false,
          showAvailable = false
        } = options;
        // preset noiseを作る場合はtrueにする。
        // 1,0.5,0.25,0.125すべて用意しよう。1,2,3,4でいいですね。
        if(createPresetNoises){
          this.createWhiteNoiseBuffer(0.5, "white_2");
          this.createWhiteNoiseBuffer(0.25, "white_3");
          this.createWhiteNoiseBuffer(0.125, "white_4");
          this.createPinkNoiseBuffer(0.5, "pink_2");
          this.createPinkNoiseBuffer(0.25, "pink_3");
          this.createPinkNoiseBuffer(0.125, "pink_4");
          this.createBrownNoiseBuffer(0.5, "brown_2");
          this.createBrownNoiseBuffer(0.25, "brown_3");
          this.createBrownNoiseBuffer(0.125, "brown_4");
        }
        // preset waveTableを作る場合はtrueにする。
        // 以下のあれこれが使用可能。throatyとか面白いですよ。
        if(createPresetWaveTables){
          for(const [key, value] of Object.entries(AudioPlayer.presetWaveTables)){
            this.registPeriodicWave(key, value.real, value.imag);
          }
        }
        if(showAvailable){
          console.log(`
available noises: length: 0.5, 0.25, 0.125
  white_2, white_3, white_4, pink_2, pink_3, pink_4, brown_2, brown_3, brown_4
          `);
          console.log(`
available waveTables:
'warm_Triangle', 'dropped_Square', 'bass_Amp360', 'bass_Sub_Dub', 'brass',
'celeste', 'chorus_Strings', 'ethnic_33', 'organ_3', 'phoneme_bah', 'throaty'
          `);
        }
      }
      initAnalyser(options = {}){
        // fftSizeは2^5～2^15の2ベキ
        const {
          fftSize = 2048, arrayType = "uint"
        } = options;
        this.analyser = this.actx.createAnalyser();
        const bufferSize = fftSize/2;
        // "uint"または"float"を指定できる。
        this.arrayType = arrayType;
        // 型付配列を用意する
        switch(arrayType){
          case "uint":
            this.dataArray = new Uint8Array(bufferSize); break;
          case "float":
            this.dataArray = new Float32Array(bufferSize); break;
          default:
            this.dataArray = null;
        }
      }
      getAnalyseData(analyseType = "time"){
        // 準備出来ていないならばnullを返す
        if(this.analyser === null || this.dataArray === null){
          return null;
        }
        // analyseTypeは"time"/"freq"を指定できる。
        // 基本的にはこれを毎フレーム実行してデータを取得する。
        switch(`${this.arrayType}_${analyseType}`){
          case "uint_time":
            this.analyser.getByteTimeDomainData(this.dataArray); break;
          case "float_time":
            this.analyser.getFloatTimeDomainData(this.dataArray); break;
          case "uint_freq":
            this.analyser.getByteFrequencyData(this.dataArray); break;
          case "float_freq":
            this.analyser.getFloatFrequencyData(this.dataArray); break;
          default:
            return null;
        }
        return this.dataArray;
      }
      createWhiteNoiseBuffer(duration = 1, name = "white_1"){
        const {actx} = this;

        const bufferSize = Math.round(actx.sampleRate * duration);
        const noiseBuffer = new AudioBuffer({
          length: bufferSize,
          sampleRate: actx.sampleRate,
        });
        // ホワイトノイズ
        const data = noiseBuffer.getChannelData(0);
        for (let i = 0; i < bufferSize; i++) {
          data[i] = Math.random() * 2 - 1;
        }
        this.noiseBuffers[name] = {buffer:noiseBuffer, duration:duration};
        this.audioBuffers[`noise_${name}`] = noiseBuffer; // audioBufferにも登録
      }
      createPinkNoiseBuffer(duration = 1, name = "pink_1"){
        // cf: https://github.com/processing/p5.js/blob/v1.11.11/lib/addons/p5.sound.js#L5579
        const {actx} = this;

        const bufferSize = Math.round(actx.sampleRate * duration);
        const noiseBuffer = new AudioBuffer({
          length: bufferSize,
          sampleRate: actx.sampleRate,
        });
        const data = noiseBuffer.getChannelData(0);
        let b0, b1, b2, b3, b4, b5, b6;
        b0 = b1 = b2 = b3 = b4 = b5 = b6 = 0.0;

        for (let i = 0; i < bufferSize; i++) {
          const white = Math.random() * 2 - 1;
          b0 = 0.99886 * b0 + white * 0.0555179;
          b1 = 0.99332 * b1 + white * 0.0750759;
          b2 = 0.969 * b2 + white * 0.153852;
          b3 = 0.8665 * b3 + white * 0.3104856;
          b4 = 0.55 * b4 + white * 0.5329522;
          b5 = -0.7616 * b5 - white * 0.016898;
          data[i] = b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362;
          data[i] *= 0.11;

          b6 = white * 0.115926;
        }

        this.noiseBuffers[name] = {buffer:noiseBuffer, duration:duration};
        this.audioBuffers[`noise_${name}`] = noiseBuffer; // audioBufferにも登録
      }
      createBrownNoiseBuffer(duration = 1, name = "brown_1"){
        // cf: https://github.com/processing/p5.js/blob/v1.11.11/lib/addons/p5.sound.js#L5604
        const {actx} = this;

        const bufferSize = Math.round(actx.sampleRate * duration);
        const noiseBuffer = new AudioBuffer({
          length: bufferSize,
          sampleRate: actx.sampleRate,
        });
        const data = noiseBuffer.getChannelData(0);
        let lastOut = 0.0;

        for (let i = 0; i < bufferSize; i++) {
          const white = Math.random() * 2 - 1;
          data[i] = (lastOut + 0.02 * white) / 1.02;
          lastOut = data[i];
          data[i] *= 3.5;
        }

        this.noiseBuffers[name] = {buffer:noiseBuffer, duration:duration};
        this.audioBuffers[`noise_${name}`] = noiseBuffer; // audioBufferにも登録
      }
      createNoises(params = {}){
        // まとめて色んな長さのバッファを用意します
        const {white = {}, pink = {}, brown = {}} = params;
        for(const [name, duration] of Object.entries(white)){
          this.createWhiteNoiseBuffer(duration, name);
        }
        for(const [name, duration] of Object.entries(pink)){
          this.createPinkNoiseBuffer(duration, name);
        }
        for(const [name, duration] of Object.entries(brown)){
          this.createBrownNoiseBuffer(duration, name);
        }
      }
      playSimpleNoise(name = "white_1", volume = 1, useFilter = false, filters = [{type:"bandpass", frequency:2000, gain:0, q:1}]){
        // 簡易版
        this.playNoise({
          name:name, volume:volume, useFilter:useFilter, filters:filters
        });
      }
      playNoise(params = {}){
        const {actx} = this;
        const {name = "white_1"} = params;

        const noiseBuffer = this.noiseBuffers[name];
        const {buffer, duration} = noiseBuffer;

        // filtersで複数定義できるようにする
        const {
          volume = 1, useFilter = false,
          filters = [{type:"bandpass", frequency:2000, gain:0, q:1}],
          gainFunction = AudioPlayer.reverb_curve0,
          useAnalyser = false
        } = params;

        const source = new AudioBufferSourceNode(actx, {buffer: buffer });
        const gainNode = actx.createGain();

        // ここでfilter
        let filterFlags;
        if(typeof useFilter === 'boolean'){
          // bool値の場合はフィルターの個数だけ同じ値を用意する
          filterFlags = new Array(filters.length);
          filterFlags.fill(useFilter);
        }else if(Array.isArray(useFilter)){
          // 配列の場合は指定する明確な意思があるので足りない部分はfalseで埋めてしまう
          filterFlags = useFilter;
          for(let i=filterFlags.length; i<filters.length; i++){
            filterFlags.push(false);
          }
        }else{
          // 解釈できないなら全部falseでいい
          filterFlags = new Array(filters.length);
          filterFlags.fill(false);
        }
        const properFilters = [];
        for(let i=0; i<filters.length; i++){
          if(filterFlags[i]){
            // trueの物だけ入れる
            properFilters.push(filters[i]);
          }
        }
        // つないでいく
        if(properFilters.length === 0){
          source.connect(gainNode);
        }else{
          let lastTargetNode = source;
          for(let i=0; i<properFilters.length; i++){
            const filterParameters = properFilters[i];
            const biquadFilterNode = new BiquadFilterNode(this.actx);
            const {type = 'bandpass', frequency = 2000, gain = 0, q = 1} = filterParameters;
            // frequencyは文字列OKとする
            biquadFilterNode.type = type;
            biquadFilterNode.frequency.value = (typeof(frequency) === 'string' ? this.getFreq(frequency) : frequency);
            biquadFilterNode.gain.value = gain;
            biquadFilterNode.Q.value = q;
            lastTargetNode.connect(biquadFilterNode);
            lastTargetNode = biquadFilterNode;
          }
          lastTargetNode.connect(gainNode);
        }
        // あとは同じ

        // gainFunctionをいじるのは簡易版はやめましょ
        //gainFunction(actx, gainNode.gain, volume, duration);
        if(typeof gainFunction === 'string'){
          if(this.gainFunctions[gainFunction] !== undefined){
            this.gainFunctions[gainFunction](actx, gainNode.gain, volume, duration);
          }
        }else if(typeof gainFunction === 'function'){
          gainFunction(actx, gainNode.gain, volume, duration);
        }

        // 最終接続
        if(this.analyser !== null && useAnalyser){
          gainNode.connect(this.analyser);
          this.analyser.connect(actx.destination);
        }else{
          gainNode.connect(actx.destination);
        }
        //connectFunction(actx, gainNode);

        source.start();
      }
      registPeriodicWave(name = "wave", realPart = [0,1], imagPart = [0,1]){
        const wave = new PeriodicWave(this.actx, {
          real: realPart,
          imag: imagPart,
        });
        this.periodicWaves[name] = wave;
      }
      async registPeriodicWaveFromJSON(name, url){
        // getJSONの移植
        const response = await fetch(url);
        if(!response.ok){
          throw new Error(`response.status: ${response.status}`);
        }
        // jsonへの変換
        const json = await response.json();
        this.registPeriodicWave(name, json.real, json.imag);
      }
      registGainFunction(name = "default", func = (actx, gain, volume, duration) => {}){
        this.gainFunctions[name] = func;
      }
      registFrequencyFunction(name = "default", func = (actx, freq) => {}){
        // まあ何でもありっていう。
        this.frequencyFunctions[name] = func;
      }
      registDoppler(name = "doppler", intervals = [], stops = []){
        // シンプルなdoppler関数の登録
        this.frequencyFunctions[name] = AudioPlayer.createDoppler(intervals, stops);
      }
      registVibrato(name = "vibrato", params = {}){
        // シンプルなvibrato関数の登録
        this.frequencyFunctions[name] = AudioPlayer.createVibrato(params);
      }
      playSimpleOscillator(frequency = 440, type = "square", volume = 1, duration = 1, name = "", frequencyFunction = AudioPlayer.defaultFrequencyFunction){
        this.playOscillator({
          frequency, type, volume, duration, name, frequencyFunction
        });
      }
      playOscillator(params = {}){
        // frequency, type, volume, duration, customの場合はname. いずれ登録関数を作る。ファイル名から登録できるようにする。
        // 一応frequencyFunctionとか用意するのもいいかと思います。ん～...actxを入れる？
        const {actx} = this;
        // ""の場合はまあ、customではないということ。
        const {name = ""} = params;

        // frequencyに配列を許す形で仕様変更。並べるだけ。フィルタ...？
        const {
          frequency = 440, type = "square", volume = 1, duration = 1,
          frequencyFunction = AudioPlayer.defaultFrequencyFunction,
          gainFunction = AudioPlayer.reverb_curve0,
          useAnalyser = false, convolverBuffer = "",
          useFilter = false, filterParameters = {}
        } = params;

        const frequencies = [];
        if(Array.isArray(frequency)){
          for(const f of frequency){
            if(typeof f === 'string'){ frequencies.push(this.getFreq(f)); }else{ frequencies.push(f); }
          }
        }else if(typeof frequency === 'string'){
          frequencies.push(this.getFreq(frequency));
        }else{
          frequencies.push(frequency);
        }
        //const properFrequency = (typeof(frequency) === 'string' ? this.getFreq(frequency) : frequency);
        const oscillators = [];
        for(const f of frequencies){
          // typeなどは後で決める
          const oscillatorOptions = { frequency:f };
          if(type === "sine" || type === "triangle" || type === "square" || type === "sawtooth"){
            // 基本四種の場合
            oscillatorOptions.type = type;
          }else if(type === "custom"){
            // customの場合はnameで判断（後方互換性のために残す）
            if(name !== "" && this.periodicWaves[name] !== undefined){
              oscillatorOptions.type = 'custom';
              oscillatorOptions.periodicWave = this.periodicWaves[name];
            }
          }else{
            // いずれでもない場合は、それをcustom periodicの名称とみなす。
            // たとえばcelesteがあったとして、type:'celeste'とするだけでそれが選ばれる。
            if(type !== "" && this.periodicWaves[type] !== undefined){
              oscillatorOptions.type = 'custom';
              oscillatorOptions.periodicWave = this.periodicWaves[type];
            }
          }
          oscillators.push(new OscillatorNode(actx, oscillatorOptions));
        }

        const gainNode = actx.createGain();

        const biquadFilterNode = new BiquadFilterNode(this.actx);
        // frequencyは文字列OKとする
        const filterType = (filterParameters.type !== undefined ? filterParameters.type : "bandpass");
        const filterFrequency = (filterParameters.frequency !== undefined ? filterParameters.frequency : 2000);
        const {gain = 0, q = 1} = filterParameters;
        biquadFilterNode.type = filterType;
        biquadFilterNode.frequency.value = (typeof filterFrequency === 'string' ? this.getFreq(filterFrequency) : filterFrequency);
        biquadFilterNode.gain.value = gain;
        biquadFilterNode.Q.value = q;

        if(convolverBuffer !== ""){
          const convolverNode = actx.createConvolver();
          convolverNode.buffer = this.audioBuffers[convolverBuffer];
          for(const osc of oscillators){ osc.connect(convolverNode); }
          if(!useFilter){
            convolverNode.connect(gainNode);
          }else{
            convolverNode.connect(biquadFilterNode);
            biquadFilterNode.connect(gainNode);
          }
        }else{
          for(const osc of oscillators){
            if(!useFilter){
              osc.connect(gainNode);
            }else{
              osc.connect(biquadFilterNode);
              biquadFilterNode.connect(gainNode);
            }
          }
        }

        // 振動数をいじる場合。関数群から出せるようにする
        // 配列を許す。中身は文字列でも関数でもOK.
        const frequencyFunctions = (Array.isArray(frequencyFunction) ? frequencyFunction : [frequencyFunction]);
        for(const ff of frequencyFunctions){
          if(typeof ff === 'string'){
            if(this.frequencyFunctions[ff] !== undefined){
              for(const osc of oscillators){ this.frequencyFunctions[ff](actx, osc.frequency); }
            }
          }else if(typeof ff === 'function'){
            for(const osc of oscillators){ ff(actx, osc.frequency); }
          }
        }

        // gainFunctionをいじるのは簡易版はやめましょ
        if(typeof gainFunction === 'string'){
          if(this.gainFunctions[gainFunction] !== undefined){
            this.gainFunctions[gainFunction](actx, gainNode.gain, volume, duration);
          }
        }else if(typeof gainFunction === 'function'){
          gainFunction(actx, gainNode.gain, volume, duration);
        }

        // 最終接続
        const compressor = actx.createDynamicsCompressor();
        gainNode.connect(compressor);

        if(this.analyser !== null && useAnalyser){
          compressor.connect(this.analyser);
          this.analyser.connect(actx.destination);
        }else{
          compressor.connect(actx.destination);
        }

        // まとめて...
        for(const osc of oscillators){
          osc.start();
          osc.stop(actx.currentTime + duration);
        }
      }
      async registAudioBuffer(name, url){
        // getArrayBufferの移植
        const response = await fetch(url);
        if(!response.ok){
          throw new Error(`response.status: ${response.status}`);
        }
        // ArrayBufferの取得。awaitが無いとエラーになる場合がある
        const soundArrayBuffer = await response.arrayBuffer();
        // AudioBufferにdecodeする
        const buffer = await this.actx.decodeAudioData(soundArrayBuffer);
        this.audioBuffers[name] = buffer;
      }
      playAudioBuffer(params = {}){
        const {actx} = this;
        const {
          name = "", volume = 1,
          gainFunction = AudioPlayer.defaultGainFunction,
          useAnalyser = false, convolverBuffer = ""
        } = params;

        if (name === "" || this.audioBuffers[name] === undefined) return;

        const src = new AudioBufferSourceNode(actx, {buffer: this.audioBuffers[name] });
        // 最終接続

        const gainNode = actx.createGain();

        if(convolverBuffer !== ""){
          const convolverNode = actx.createConvolver();
          convolverNode.buffer = this.audioBuffers[convolverBuffer];
          src.connect(convolverNode);
          convolverNode.connect(gainNode);
        }else{
          src.connect(gainNode);
        }

        // 音量設定
        gainFunction(actx, gainNode.gain, volume);

        if(this.analyser !== null && useAnalyser){
          gainNode.connect(this.analyser);
          this.analyser.connect(actx.destination);
        }else{
          gainNode.connect(actx.destination);
        }

        src.start();
      }
      getFreq(code){
        // なんかする。たとえばC,F,Gに+を付けたりする。nだと付かないし+-があればそれは優先される。
        // いずれ導入するかも。
        // 先にA0～G7に+-nを付けたものかどうか調べる
        if(code.match(/^[A-G]{1}[0-7]{1}[\+\-n]{0,1}$/) === null){
          return 440; // 440エラー
        }
        let properCode = code;
        // +-nが無い場合にスケールを適用する
        if(code.match(/^[A-G]{1}[0-7]{1}$/) !== null){
          properCode = AudioPlayer[`apply${this.scale}`](code);
        }
        return AudioPlayer.frequencyDict[properCode];
      }
      static standardParseCode(code, step){
        // はじめに....
        // fpを追加する。fで*1.5倍, pで0.66倍。強さ。
        // 調べる場所を統一して変更しやすくする
        if(!AudioPlayer.isValidCode(code)){ return null; }
        // A+とかA-とかAnとかAの部分を抜き出す
        const codeTop = code.match(/^[A-G]{1}[\+\-n]{0,1}/)[0];
        const cap = codeTop.match(/^[A-G]{1}/)[0];
        const symbol = codeTop.split(/[A-G]{1}/)[1];
        // 意外とこういう関数が無いので...
        const cnt = (u) => (u === null ? 0 : u.length);
        // ^の数だけ上げて_の数だけ下げる。たとえばA5ならA^^と表現する。F5ならF^^ですね。逆にG2だったらG_となる。
        const level = Math.max(0, Math.min(7, 3 + cnt(code.match(/\^/g)) - cnt(code.match(/_/g))));

        const finalCode = cap + level.toString() + symbol;

        // sの数だけ長さを0.5倍、lの数だけ長さを2倍。基準はstep. さらにdの数だけ1.5倍する
        const duration = step * Math.pow(2, -cnt(code.match(/s/g)) + cnt(code.match(/l/g))) * Math.pow(1.5, cnt(code.match(/d/g)));
        // pの数だけ0.666倍、fの数だけ1.5倍の強さにする
        const volume = Math.pow(1.5, -cnt(code.match(/p/g)) + cnt(code.match(/f/g)));
        // まあいいや。
        return {code:finalCode, duration:duration, volume:volume};
      }
      static parseChord(code, step, type = "square"){
        // stepはミリ秒指定である。typeを指定する。
        if(!AudioPlayer.isValidChord(code)){ return null; }
        const properCode = code.replace(/(major|minor|dim|aug)[7]{0,1}/, "");
        const codeResult = AudioPlayer.standardParseCode(properCode, step);
        const baseFreq = AudioPlayer.frequencyDict[codeResult.code];
        const c = code.match(/(major|minor|dim|aug)[7]{0,1}/);
        if(c === null){
          return {frequency:[baseFreq], duration:codeResult.duration/1000, volume:codeResult.volume, type};
        }
        const chordDict = {
          "major":[4,7], "minor":[3,7], "dim":[3,6], "aug":[4,8],
          "major7":[4,7,11], "minor7":[3,7,10], "dim7":[3,6,9], "aug7":[4,8,10]
        };
        const chords = chordDict[c[0]];
        const freqArray = [baseFreq];
        for(let i=0; i<chords.length; i++){
          freqArray.push(baseFreq * Math.pow(2, chords[i]/12));
        }
        return {frequency:freqArray, duration:codeResult.duration/1000, volume:codeResult.volume, type};
      }
      static isValidCode(code){
        // standardParseCodeに適合するかどうかを調べるだけ。
        // 適合するならtrueを返す。
        // dの数を無制限にし、さらに^_以降は順序不問とする。
        return code.match(/^[A-G]{1}[\+\-n]{0,1}[\^_sldfp]*$/) !== null;
        //return code.match(/^[A-G]{1}[\+\-n]{0,1}[\^_]*[sl]*d?[fp]*$/) !== null;
      }
      static isValidChord(code){
        // 似てるけどChordです。
        return code.match(/^[A-G]{1}[\+\-]{0,1}(|major|minor|dim|aug)[7]{0,1}[\^_sldfp]*$/) !== null;
      }
    }

    const gainArray_reverb_curve0 = [0.009739309394669462, 0.4553566201670681, 0.7004461410918874, 0.8352453776005381, 0.9093849576802959, 0.9501617267241628, 0.9725889496982896, 0.9849239223340592, 0.9356777262173562, 0.8888938399064884, 0.844449147911164, 0.8022266905156058, 0.7621153559898255, 0.7240095881903342, 0.6878091087808175, 0.6534186533417765, 0.6207477206746876, 0.5897103346409532, 0.5602248179089055, 0.5322135770134603, 0.5056028981627873, 0.48032275325464785, 0.45630661559191543, 0.43349128481231963, 0.41181672057170365, 0.39122588454311846, 0.3716645903159625, 0.35308136080016433, 0.3354272927601561, 0.31865592812214827, 0.3027231317160408, 0.2875869751302388, 0.2732076263737268, 0.25954724505504045, 0.24656988280228842, 0.23424138866217398, 0.22252931922906527, 0.211402853267612, 0.20083271060423138, 0.1907910750740198, 0.1812515213203188, 0.17218894525430284, 0.1635794979915877, 0.1554005230920083, 0.14763049693740787, 0.14024897209053747, 0.1332365234860106, 0.12657469731171006, 0.12024596244612455, 0.11423366432381832, 0.1085219811076274, 0.10309588205224603, 0.09794108794963372, 0.09304403355215203, 0.08839183187454443, 0.0839722402808172, 0.07977362826677634, 0.07578494685343752, 0.07199569951076565, 0.06839591453522736, 0.06497611880846599, 0.061727312868042686, 0.05864094722464055, 0.05570889986340852, 0.05292345487023809, 0.050277282126726185, 0.04776341802038987, 0.045375247119370375, 0.043106484763401856, 0.04095116052523176, 0.03890360249897017, 0.036958422374021666, 0.03511050125532058, 0.03335497619255455, 0.03168722738292682, 0.03010286601378048, 0.028597722713091453, 0.02716783657743688, 0.025809444748565034, 0.024518972511136782, 0.023293023885579942, 0.022128372691300944, 0.021021954056735896, 0.0199708563538991, 0.018972313536204145, 0.018023697859393936, 0.01712251296642424, 0.016266387318103027, 0.015453067952197875, 0.01468041455458798, 0.013946393826858581, 0.013249074135515652, 0.01258662042873987, 0.011957289407302875, 0.01135942493693773, 0.010791453690090843, 0.010251881005586301, 0];

    AudioPlayer.reverb_curve0 = (actx, gain, attackLevel = 1.0, duration = 1.0) => {
      const a = gainArray_reverb_curve0.map(x => x*attackLevel);
      gain.setValueCurveAtTime(a, actx.currentTime, duration);
    }

    // 基本的なADSR
    // sustainLevelRatio:0.2, attackRatio:0.04, sustainRatio:0.15, decayRatio:0.45.
    // attackRatioの間にvolumeまで上げて、sustainLevelまで下げて、sustainRatioだけ保って、decayRatioで落とす。
    // って思ったけどちょっといじって0.2->0.1としました。いいでしょ。
    AudioPlayer.defaultADSR = (actx, gain, attackLevel = 1.0, duration = 1.0) => {
      gain.setValueAtTime(0, actx.currentTime);
      /*
      gain.linearRampToValueAtTime(attackLevel, actx.currentTime + duration*0.04);
      gain.linearRampToValueAtTime(attackLevel*0.2, actx.currentTime + duration*0.4);
      gain.linearRampToValueAtTime(attackLevel*0.08, actx.currentTime + duration*0.55);
      gain.linearRampToValueAtTime(0, actx.currentTime + duration);
      */
      // こうすることでほぼdurationの長さの間に音が消える...だって0.08だからね。
      // こうした方が音の長さの感覚としてはしっくりくると思うんだよね。
      // これノイズとかでも使ってるからあっちも変えないとだわね。
      const multiplier = 2;
      gain.linearRampToValueAtTime(attackLevel, actx.currentTime + duration*0.04 * multiplier);
      gain.linearRampToValueAtTime(attackLevel*0.2, actx.currentTime + duration*0.4 * multiplier);
      gain.linearRampToValueAtTime(attackLevel*0.08, actx.currentTime + duration*0.55 * multiplier);
      gain.linearRampToValueAtTime(0, actx.currentTime + duration * multiplier);
    }
    AudioPlayer.defaultFilterFunction = (actx, filterNode, type, frequency, gain, q) => {
      filterNode.type = type;
      filterNode.frequency.value = frequency;
      filterNode.gain.value = gain;
      filterNode.Q.value = q;
    }
    // なんかcubaseがA3=440らしいのでそれに合わせる。midiはまた違うらしい。
    const notes = [
      "A0", "B0", "C0", "D0", "E0", "F0", "G0",
      "A1", "B1", "C1", "D1", "E1", "F1", "G1",
      "A2", "B2", "C2", "D2", "E2", "F2", "G2",
      "A3", "B3", "C3", "D3", "E3", "F3", "G3",
      "A4", "B4", "C4", "D4", "E4", "F4", "G4",
      "A5", "B5", "C5", "D5", "E5", "F5", "G5",
      "A6", "B6", "C6", "D6", "E6", "F6", "G6",
      "A7", "B7", "C7", "D7", "E7", "F7", "G7"
    ];
    const noteKeys = [
       0,  2,  3,  5,  7,  8, 10,
      12, 14, 15, 17, 19, 20, 22,
      24, 26, 27, 29, 31, 32, 34,
      36, 38, 39, 41, 43, 44, 46,
      48, 50, 51, 53, 55, 56, 58,
      60, 62, 63, 65, 67, 68, 70,
      72, 74, 75, 77, 79, 80, 82,
      84, 86, 87, 89, 91, 92, 94
    ];
    const frequencyDict = {};
    const noteKeyDict = {};
    // ナチュラルを追加する。ナチュラルは臨時記号の一種で、無印と違って調号の影響を受けないので重要である。
    // A, An, A+, A-. AとAnは同じ音の高さだが、Aは調号により+-が付く可能性がある。
    for(let i=0; i<56; i++){
      frequencyDict[notes[i]] = 55*Math.pow(2, noteKeys[i]/12);
      frequencyDict[`${notes[i]}n`] = 55*Math.pow(2, noteKeys[i]/12);
      frequencyDict[`${notes[i]}+`] = 55*Math.pow(2, (noteKeys[i]+1)/12);
      frequencyDict[`${notes[i]}-`] = 55*Math.pow(2, (noteKeys[i]-1)/12);
      noteKeyDict[notes[i]] = noteKeys[i];
      noteKeyDict[`${notes[i]}n`] = noteKeys[i];
      noteKeyDict[`${notes[i]}+`] = noteKeys[i]+1;
      noteKeyDict[`${notes[i]}-`] = noteKeys[i]-1;
    }
    const intervalDict = {};
    for(let i=-48; i<=48; i++){
      intervalDict[i] = Math.pow(2, i/12);
    }
    AudioPlayer.frequencyDict = frequencyDict;
    AudioPlayer.noteKeyDict = noteKeyDict;
    AudioPlayer.defaultFrequencyFunction = (actx, freq) => {};
    AudioPlayer.defaultGainFunction = (actx, gain, volume) => {
      gain.setValueAtTime(volume, actx.currentTime);
    };
    // -36～36（3オクターブ）の範囲で上げたり下げたりする。12で丁度1オクターブですね。
    AudioPlayer.createDoppler = (intervals = [], stops = []) => { return (function(actx, freq){
      const defaultFrequency = freq.value;
      for(let i=0; i<intervals.length; i++){
        if(intervals[i] === undefined || stops[i] === undefined) break;
        if(typeof intervals[i] !== 'number' || typeof stops[i] !== 'number') break;

        const intervalFactor = Math.max(-48, Math.min(48, Math.floor(intervals[i])));
        freq.linearRampToValueAtTime(defaultFrequency * intervalDict[intervals[i]], actx.currentTime + stops[i]);
      }
    }); };
    AudioPlayer.createVibrato = (params = {}) => {
      const {frequency = 10, type = "square", amplitude = 40, duration = 1} = params;
      return (function(actx, freq){
      const lfo = new OscillatorNode(actx, { frequency:frequency, type:type });
      const lfoGain = actx.createGain();
      lfoGain.gain.value = amplitude;
      lfo.connect(lfoGain); lfoGain.connect(freq);
      lfo.start();
      lfo.stop(actx.currentTime + duration);
    }); }
    AudioPlayer.scales = [
      "Cmajor", "Gmajor", "Dmajor", "Amajor", "Emajor", "Bmajor", "Fsharpmajor", "Csharpmajor",
      "Fmajor", "Bflatmajor", "Eflatmajor", "Aflatmajor", "Dflatmajor", "Gflatmajor", "Cflatmajor",
      "Aminor", "Eminor", "Bminor", "Fsharpminor", "Csharpminor", "Gsharpminor", "Dsharpminor", "Asharpminor",
      "Dminor", "Gminor", "Cminor", "Fminor", "Bflatminor", "Eflatminor", "Aflatminor"
    ];
    AudioPlayer.applyCmajor = (s) => { return s; };
    AudioPlayer.applyGmajor = (s) => { return (s.match(/[F]/) !== null ? s.concat("+") : s); };
    AudioPlayer.applyDmajor = (s) => { return (s.match(/[FC]/) !== null ? s.concat("+") : s); };
    AudioPlayer.applyAmajor = (s) => { return (s.match(/[FCG]/) !== null ? s.concat("+") : s); };
    AudioPlayer.applyEmajor = (s) => { return (s.match(/[FCGD]/) !== null ? s.concat("+") : s); };
    AudioPlayer.applyBmajor = (s) => { return (s.match(/[FCGDA]/) !== null ? s.concat("+") : s); };
    AudioPlayer.applyFsharpmajor = (s) => { return (s.match(/[FCGDAE]/) !== null ? s.concat("+") : s); };
    AudioPlayer.applyCsharpmajor = (s) => { return (s.match(/[FCGDAEB]/) !== null ? s.concat("+") : s); };

    AudioPlayer.applyFmajor = (s) => { return (s.match(/[B]/) !== null ? s.concat("-") : s); };
    AudioPlayer.applyBflatmajor = (s) => { return (s.match(/[BE]/) !== null ? s.concat("-") : s); };
    AudioPlayer.applyEflatmajor = (s) => { return (s.match(/[BEA]/) !== null ? s.concat("-") : s); };
    AudioPlayer.applyAflatmajor = (s) => { return (s.match(/[BEAD]/) !== null ? s.concat("-") : s); };
    AudioPlayer.applyDflatmajor = (s) => { return (s.match(/[BEADG]/) !== null ? s.concat("-") : s); };
    AudioPlayer.applyGflatmajor = (s) => { return (s.match(/[BEADGC]/) !== null ? s.concat("-") : s); };
    AudioPlayer.applyCflatmajor = (s) => { return (s.match(/[BEADGCF]/) !== null ? s.concat("-") : s); };

    AudioPlayer.applyAminor = AudioPlayer.applyCmajor;
    AudioPlayer.applyEminor = AudioPlayer.applyGmajor;
    AudioPlayer.applyBminor = AudioPlayer.applyDmajor;
    AudioPlayer.applyFsharpminor = AudioPlayer.applyAmajor;
    AudioPlayer.applyCsharpminor = AudioPlayer.applyEmajor;
    AudioPlayer.applyGsharpminor = AudioPlayer.applyBmajor;
    AudioPlayer.applyDsharpminor = AudioPlayer.applyFsharpmajor;
    AudioPlayer.applyAsharpminor = AudioPlayer.applyCsharpmajor;

    AudioPlayer.applyDminor = AudioPlayer.applyFmajor;
    AudioPlayer.applyGminor = AudioPlayer.applyBflatmajor;
    AudioPlayer.applyCminor = AudioPlayer.applyEflatmajor;
    AudioPlayer.applyFminor = AudioPlayer.applyAflatmajor;
    AudioPlayer.applyBflatminor = AudioPlayer.applyDflatmajor;
    AudioPlayer.applyEflatminor = AudioPlayer.applyGflatmajor;
    AudioPlayer.applyAflatminor = AudioPlayer.applyCflatmajor;

    /*
      waveTable.
      source: https://github.com/GoogleChromeLabs/web-audio-samples/tree/main/src/demos/wavetable-synth/wave-tables
    */
    AudioPlayer.presetWaveTables = {
      warm_Triangle:{"real":[0,0.63662,0,0.212207,0,0.127324,0,0.090946,0,0.070736,0,0.057875,0,0.048971,0,0.042441,0,0.037448,0,0.033506,0,0.030315,0,0.027679,0,0.025465,0,0.023579,0,0.021952,0,0.020536,0,0.019292,0,0.018189,0,0.017206,0,0.016324,0,0.015527,0,0.014805,0,0.014147,0,0.013545,0,0.012992,0,0.012483,0,0.012012,0,0.011575,0,0.011169,0,0.01079,0,0.010436,0,0.010105,0,0.009794,0,0.009502,0,0.009226,0,0.008966,0,0.008721,0,0.008488,0,0.008268,0,0.008058,0,0.00786,0,0.00767,0,0.00749,0,0.007317,0,0.007153,0,0.006996,0,0.006845,0,0.006701,0,0.006563,0,0.006431,0,0.006303,0,0.006181,0,0.006063,0,0.00595,0,0.005841,0,0.005735,0,0.005634,0,0.005536,0,0.005441,0,0.00535,0,0.005261,0,0.005176,0,0.005093,0,0.005013,0,0.004935,0,0.00486,0,0.004787,0,0.004716,0,0.004647,0,0.00458,0,0.004515,0,0.004452,0,0.00439,0,0.004331,0,0.004273,0,0.004216,0,0.004161,0,0.004107,0,0.004055,0,0.004004,0,0.003954,0,0.003906,0,0.003858,0,0.003812,0,0.003767,0,0.003723,0,0.00368,0,0.003638,0,0.003597,0,0.003557,0,0.003517,0,0.003479,0,0.003441,0,0.003404,0,0.003368,0,0.003333,0,0.003299,0,0.003265,0,0.003232,0,0.003199,0,0.003167,0,0.003136,0,0.003105,0,0.003075,0,0.003046,0,0.003017,0,0.002989,0,0.002961,0,0.002934,0,0.002907,0,0.002881,0,0.002855,0,0.002829,0,0.002804,0,0.00278,0,0.002756,0,0.002732,0,0.002709,0,0.002686,0,0.002664,0,0.002642,0,0.00262,0,0.002598,0,0.002577,0,0.002557,0,0.002536,0,0.002516,0,0.002497,0,0.002477,0,0.002458,0,0.002439,0,0.002421,0,0.002402,0,0.002384,0,0.002367,0,0.002349,0,0.002332,0,0.002315,0,0.002298,0,0.002282,0,0.002266,0,0.00225,0,0.002234,0,0.002218,0,0.002203,0,0.002188,0,0.002173,0,0.002158,0,0.002144,0,0.002129,0,0.002115,0,0.002101,0,0.002087,0,0.002074,0,0.00206,0,0.002047,0,0.002034,0,0.002021,0,0.002008,0,0.001996,0,0.001983,0,0.001971,0,0.001959,0,0.001947,0,0.001935,0,0.001923,0,0.001912,0,0.0019,0,0.001889,0,0.001878,0,0.001867,0,0.001856,0,0.001845,0,0.001835,0,0.001824,0,0.001814,0,0.001803,0,0.001793,0,0.001783,0,0.001773,0,0.001763,0,0.001754,0,0.001744,0,0.001735,0,0.001725,0,0.001716,0,0.001707,0,0.001698,0,0.001689,0,0.00168,0,0.001671,0,0.001662,0,0.001654,0,0.001645,0,0.001637,0,0.001628,0,0.00162,0,0.001612,0,0.001604,0,0.001596,0,0.001588,0,0.00158,0,0.001572,0,0.001564,0,0.001557,0,0.001549,0,0.001541,0,0.001534,0,0.001527,0,0.001519,0,0.001512,0,0.001505,0,0.001498,0,0.001491,0,0.001484,0,0.001477,0,0.00147,0,0.001463,0,0.001457,0,0.00145,0,0.001444,0,0.001437,0,0.001431,0,0.001424,0,0.001418,0,0.001412,0,0.001405,0,0.001399,0,0.001393,0,0.001387,0,0.001381,0,0.001375,0,0.001369,0,0.001363,0,0.001357,0,0.001352,0,0.001346,0,0.00134,0,0.001335,0,0.001329,0,0.001324,0,0.001318,0,0.001313,0,0.001307,0,0.001302,0,0.001297,0,0.001291,0,0.001286,0,0.001281,0,0.001276,0,0.001271,0,0.001266,0,0.001261,0,0.001256,0,0.001251,0,0.001246,0,0.001241,0,0.001236,0,0.001231,0,0.001227,0,0.001222,0,0.001217,0,0.001213,0,0.001208,0,0.001203,0,0.001199,0,0.001194,0,0.00119,0,0.001186,0,0.001181,0,0.001177,0,0.001172,0,0.001168,0,0.001164,0,0.00116,0,0.001155,0,0.001151,0,0.001147,0,0.001143,0,0.001139,0,0.001135,0,0.001131,0,0.001127,0,0.001123,0,0.001119,0,0.001115,0,0.001111,0,0.001107,0,0.001103,0,0.0011,0,0.001096,0,0.001092,0,0.001088,0,0.001085,0,0.001081,0,0.001077,0,0.001074,0,0.00107,0,0.001066,0,0.001063,0,0.001059,0,0.001056,0,0.001052,0,0.001049,0,0.001045,0,0.001042,0,0.001039,0,0.001035,0,0.001032,0,0.001028,0,0.001025,0,0.001022,0,0.001019,0,0.001015,0,0.001012,0,0.001009,0,0.001006,0,0.001003,0,0.000999,0,0.000996,0,0.000993,0,0.00099,0,0.000987,0,0.000984,0,0.000981,0,0.000978,0,0.000975,0,0.000972,0,0.000969,0,0.000966,0,0.000963,0,0.00096,0,0.000957,0,0.000954,0,0.000952,0,0.000949,0,0.000946,0,0.000943,0,0.00094,0,0.000938,0,0.000935,0,0.000932,0,0.000929,0,0.000927,0,0.000924,0,0.000921,0,0.000919,0,0.000916,0,0.000913,0,0.000911,0,0.000908,0,0.000906,0,0.000903,0,0.0009,0,0.000898,0,0.000895,0,0.000893,0,0.00089,0,0.000888,0,0.000885,0,0.000883,0,0.000881,0,0.000878,0,0.000876,0,0.000873,0,0.000871,0,0.000869,0,0.000866,0,0.000864,0,0.000861,0,0.000859,0,0.000857,0,0.000855,0,0.000852,0,0.00085,0,0.000848,0,0.000845,0,0.000843,0,0.000841,0,0.000839,0,0.000837,0,0.000834,0,0.000832,0,0.00083,0,0.000828,0,0.000826,0,0.000824,0,0.000821,0,0.000819,0,0.000817,0,0.000815,0,0.000813,0,0.000811,0,0.000809,0,0.000807,0,0.000805,0,0.000803,0,0.000801,0,0.000799,0,0.000797,0,0.000795,0,0.000793,0,0.000791,0,0.000789,0,0.000787,0,0.000785,0,0.000783,0,0.000781,0,0.000779,0,0.000777,0,0.000775,0,0.000774,0,0.000772,0,0.00077,0,0.000768,0,0.000766,0,0.000764,0,0.000762,0,0.000761,0,0.000759,0,0.000757,0,0.000755,0,0.000753,0,0.000752,0,0.00075,0,0.000748,0,0.000746,0,0.000745,0,0.000743,0,0.000741,0,0.000739,0,0.000738,0,0.000736,0,0.000734,0,0.000733,0,0.000731,0,0.000729,0,0.000728,0,0.000726,0,0.000724,0,0.000723,0,0.000721,0,0.000719,0,0.000718,0,0.000716,0,0.000715,0,0.000713,0,0.000711,0,0.00071,0,0.000708,0,0.000707,0,0.000705,0,0.000703,0,0.000702,0,0.0007,0,0.000699,0,0.000697,0,0.000696,0,0.000694,0,0.000693,0,0.000691,0,0.00069,0,0.000688,0,0.000687,0,0.000685,0,0.000684,0,0.000682,0,0.000681,0,0.000679,0,0.000678,0,0.000677,0,0.000675,0,0.000674,0,0.000672,0,0.000671,0,0.000669,0,0.000668,0,0.000667,0,0.000665,0,0.000664,0,0.000662,0,0.000661,0,0.00066,0,0.000658,0,0.000657,0,0.000656,0,0.000654,0,0.000653,0,0.000652,0,0.00065,0,0.000649,0,0.000648,0,0.000646,0,0.000645,0,0.000644,0,0.000642,0,0.000641,0,0.00064,0,0.000639,0,0.000637,0,0.000636,0,0.000635,0,0.000633,0,0.000632,0,0.000631,0,0.00063,0,0.000628,0,0.000627,0,0.000626,0,0.000625,0,0.000624,0,0.000622,0,0.000621,0,0.00062,0,0.000619,0,0.000617,0,0.000616,0,0.000615,0,0.000614,0,0.000613,0,0.000612,0,0.00061,0,0.000609,0,0.000608,0,0.000607,0,0.000606,0,0.000605,0,0.000603,0,0.000602,0,0.000601,0,0.0006,0,0.000599,0,0.000598,0,0.000597,0,0.000596,0,0.000594,0,0.000593,0,0.000592,0,0.000591,0,0.00059,0,0.000589,0,0.000588,0,0.000587,0,0.000586,0,0.000585,0,0.000584,0,0.000582,0,0.000581,0,0.00058,0,0.000579,0,0.000578,0,0.000577,0,0.000576,0,0.000575,0,0.000574,0,0.000573,0,0.000572,0,0.000571,0,0.00057,0,0.000569,0,0.000568,0,0.000567,0,0.000566,0,0.000565,0,0.000564,0,0.000563,0,0.000562,0,0.000561,0,0.00056,0,0.000559,0,0.000558,0,0.000557,0,0.000556,0,0.000555,0,0.000554,0,0.000553,0,0.000552,0,0.000551,0,0.00055,0,0.000549,0,0.000548,0,0.000547,0,0.000546,0,0.000546,0,0.000545,0,0.000544,0,0.000543,0,0.000542,0,0.000541,0,0.00054,0,0.000539,0,0.000538,0,0.000537,0,0.000536,0,0.000535,0,0.000535,0,0.000534,0,0.000533,0,0.000532,0,0.000531,0,0.00053,0,0.000529,0,0.000528,0,0.000527,0,0.000527,0,0.000526,0,0.000525,0,0.000524,0,0.000523,0,0.000522,0,0.000521,0,0.000521,0,0.00052,0,0.000519,0,0.000518,0,0.000517,0,0.000516,0,0.000515,0,0.000515,0,0.000514,0,0.000513,0,0.000512,0,0.000511,0,0.000511,0,0.00051,0,0.000509,0,0.000508,0,0.000507,0,0.000506,0,0.000506,0,0.000505,0,0.000504,0,0.000503,0,0.000502,0,0.000502,0,0.000501,0,0.0005,0,0.000499,0,0.000499,0,0.000498,0,0.000497,0,0.000496,0,0.000495,0,0.000495,0,0.000494,0,0.000493,0,0.000492,0,0.000492,0,0.000491,0,0.00049,0,0.000489,0,0.000489,0,0.000488,0,0.000487,0,0.000486,0,0.000486,0,0.000485,0,0.000484,0,0.000483,0,0.000483,0,0.000482,0,0.000481,0,0.00048,0,0.00048,0,0.000479,0,0.000478,0,0.000478,0,0.000477,0,0.000476,0,0.000475,0,0.000475,0,0.000474,0,0.000473,0,0.000473,0,0.000472,0,0.000471,0,0.000471,0,0.00047,0,0.000469,0,0.000468,0,0.000468,0,0.000467,0,0.000466,0,0.000466,0,0.000465,0,0.000464,0,0.000464,0,0.000463,0,0.000462,0,0.000462,0,0.000461,0,0.00046,0,0.00046,0,0.000459,0,0.000458,0,0.000458,0,0.000457,0,0.000456,0,0.000456,0,0.000455,0,0.000454,0,0.000454,0,0.000453,0,0.000452,0,0.000452,0,0.000451,0,0.000451,0,0.00045,0,0.000449,0,0.000449,0,0.000448,0,0.000447,0,0.000447,0,0.000446,0,0.000446,0,0.000445,0,0.000444,0,0.000444,0,0.000443,0,0.000442,0,0.000442,0,0.000441,0,0.000441,0,0.00044,0,0.000439,0,0.000439,0,0.000438,0,0.000438,0,0.000437,0,0.000436,0,0.000436,0,0.000435,0,0.000435,0,0.000434,0,0.000433,0,0.000433,0,0.000432,0,0.000432,0,0.000431,0,0.00043,0,0.00043,0,0.000429,0,0.000429,0,0.000428,0,0.000428,0,0.000427,0,0.000426,0,0.000426,0,0.000425,0,0.000425,0,0.000424,0,0.000424,0,0.000423,0,0.000422,0,0.000422,0,0.000421,0,0.000421,0,0.00042,0,0.00042,0,0.000419,0,0.000419,0,0.000418,0,0.000417,0,0.000417,0,0.000416,0,0.000416,0,0.000415,0,0.000415,0,0.000414,0,0.000414,0,0.000413,0,0.000413,0,0.000412,0,0.000412,0,0.000411,0,0.00041,0,0.00041,0,0.000409,0,0.000409,0,0.000408,0,0.000408,0,0.000407,0,0.000407,0,0.000406,0,0.000406,0,0.000405,0,0.000405,0,0.000404,0,0.000404,0,0.000403,0,0.000403,0,0.000402,0,0.000402,0,0.000401,0,0.000401,0,0.0004,0,0.0004,0,0.000399,0,0.000399,0,0.000398,0,0.000398,0,0.000397,0,0.000397,0,0.000396,0,0.000396,0,0.000395,0,0.000395,0,0.000394,0,0.000394,0,0.000393,0,0.000393,0,0.000392,0,0.000392,0,0.000391,0,0.000391,0,0.00039,0,0.00039,0,0.000389,0,0.000389,0,0.000388,0,0.000388,0,0.000387,0,0.000387,0,0.000387,0,0.000386,0,0.000386,0,0.000385,0,0.000385,0,0.000384,0,0.000384,0,0.000383,0,0.000383,0,0.000382,0,0.000382,0,0.000381,0,0.000381,0,0.000381,0,0.00038,0,0.00038,0,0.000379,0,0.000379,0,0.000378,0,0.000378,0,0.000377,0,0.000377,0,0.000376,0,0.000376,0,0.000376,0,0.000375,0,0.000375,0,0.000374,0,0.000374,0,0.000373,0,0.000373,0,0.000373,0,0.000372,0,0.000372,0,0.000371,0,0.000371,0,0.00037,0,0.00037,0,0.000369,0,0.000369,0,0.000369,0,0.000368,0,0.000368,0,0.000367,0,0.000367,0,0.000367,0,0.000366,0,0.000366,0,0.000365,0,0.000365,0,0.000364,0,0.000364,0,0.000364,0,0.000363,0,0.000363,0,0.000362,0,0.000362,0,0.000362,0,0.000361,0,0.000361,0,0.00036,0,0.00036,0,0.000359,0,0.000359,0,0.000359,0,0.000358,0,0.000358,0,0.000357,0,0.000357,0,0.000357,0,0.000356,0,0.000356,0,0.000355,0,0.000355,0,0.000355,0,0.000354,0,0.000354,0,0.000353,0,0.000353,0,0.000353,0,0.000352,0,0.000352,0,0.000352,0,0.000351,0,0.000351,0,0.00035,0,0.00035,0,0.00035,0,0.000349,0,0.000349,0,0.000348,0,0.000348,0,0.000348,0,0.000347,0,0.000347,0,0.000347,0,0.000346,0,0.000346,0,0.000345,0,0.000345,0,0.000345,0,0.000344,0,0.000344,0,0.000344,0,0.000343,0,0.000343,0,0.000342,0,0.000342,0,0.000342,0,0.000341,0,0.000341,0,0.000341,0,0.00034,0,0.00034,0,0.00034,0,0.000339,0,0.000339,0,0.000338,0,0.000338,0,0.000338,0,0.000337,0,0.000337,0,0.000337,0,0.000336,0,0.000336,0,0.000336,0,0.000335,0,0.000335,0,0.000335,0,0.000334,0,0.000334,0,0.000333,0,0.000333,0,0.000333,0,0.000332,0,0.000332,0,0.000332,0,0.000331,0,0.000331,0,0.000331,0,0.00033,0,0.00033,0,0.00033,0,0.000329,0,0.000329,0,0.000329,0,0.000328,0,0.000328,0,0.000328,0,0.000327,0,0.000327,0,0.000327,0,0.000326,0,0.000326,0,0.000326,0,0.000325,0,0.000325,0,0.000325,0,0.000324,0,0.000324,0,0.000324,0,0.000323,0,0.000323,0,0.000323,0,0.000322,0,0.000322,0,0.000322,0,0.000321,0,0.000321,0,0.000321,0,0.00032,0,0.00032,0,0.00032,0,0.000319,0,0.000319,0,0.000319,0,0.000318,0,0.000318,0,0.000318,0,0.000318,0,0.000317,0,0.000317,0,0.000317,0,0.000316,0,0.000316,0,0.000316,0,0.000315,0,0.000315,0,0.000315,0,0.000314,0,0.000314,0,0.000314,0,0.000313,0,0.000313,0,0.000313,0,0.000313,0,0.000312,0,0.000312,0,0.000312,0,0.000311,0,0.000311],"imag":[0,-0.63662,0,-0.212207,0,-0.127324,0,-0.090946,0,-0.070736,0,-0.057875,0,-0.048971,0,-0.042441,0,-0.037448,0,-0.033506,0,-0.030315,0,-0.027679,0,-0.025465,0,-0.023579,0,-0.021952,0,-0.020536,0,-0.019292,0,-0.018189,0,-0.017206,0,-0.016324,0,-0.015527,0,-0.014805,0,-0.014147,0,-0.013545,0,-0.012992,0,-0.012483,0,-0.012012,0,-0.011575,0,-0.011169,0,-0.01079,0,-0.010436,0,-0.010105,0,-0.009794,0,-0.009502,0,-0.009226,0,-0.008966,0,-0.008721,0,-0.008488,0,-0.008268,0,-0.008058,0,-0.00786,0,-0.00767,0,-0.00749,0,-0.007317,0,-0.007153,0,-0.006996,0,-0.006845,0,-0.006701,0,-0.006563,0,-0.006431,0,-0.006303,0,-0.006181,0,-0.006063,0,-0.00595,0,-0.005841,0,-0.005735,0,-0.005634,0,-0.005536,0,-0.005441,0,-0.00535,0,-0.005261,0,-0.005176,0,-0.005093,0,-0.005013,0,-0.004935,0,-0.00486,0,-0.004787,0,-0.004716,0,-0.004647,0,-0.00458,0,-0.004515,0,-0.004452,0,-0.00439,0,-0.004331,0,-0.004273,0,-0.004216,0,-0.004161,0,-0.004107,0,-0.004055,0,-0.004004,0,-0.003954,0,-0.003906,0,-0.003858,0,-0.003812,0,-0.003767,0,-0.003723,0,-0.00368,0,-0.003638,0,-0.003597,0,-0.003557,0,-0.003517,0,-0.003479,0,-0.003441,0,-0.003404,0,-0.003368,0,-0.003333,0,-0.003299,0,-0.003265,0,-0.003232,0,-0.003199,0,-0.003167,0,-0.003136,0,-0.003105,0,-0.003075,0,-0.003046,0,-0.003017,0,-0.002989,0,-0.002961,0,-0.002934,0,-0.002907,0,-0.002881,0,-0.002855,0,-0.002829,0,-0.002804,0,-0.00278,0,-0.002756,0,-0.002732,0,-0.002709,0,-0.002686,0,-0.002664,0,-0.002642,0,-0.00262,0,-0.002598,0,-0.002577,0,-0.002557,0,-0.002536,0,-0.002516,0,-0.002497,0,-0.002477,0,-0.002458,0,-0.002439,0,-0.002421,0,-0.002402,0,-0.002384,0,-0.002367,0,-0.002349,0,-0.002332,0,-0.002315,0,-0.002298,0,-0.002282,0,-0.002266,0,-0.00225,0,-0.002234,0,-0.002218,0,-0.002203,0,-0.002188,0,-0.002173,0,-0.002158,0,-0.002144,0,-0.002129,0,-0.002115,0,-0.002101,0,-0.002087,0,-0.002074,0,-0.00206,0,-0.002047,0,-0.002034,0,-0.002021,0,-0.002008,0,-0.001996,0,-0.001983,0,-0.001971,0,-0.001959,0,-0.001947,0,-0.001935,0,-0.001923,0,-0.001912,0,-0.0019,0,-0.001889,0,-0.001878,0,-0.001867,0,-0.001856,0,-0.001845,0,-0.001835,0,-0.001824,0,-0.001814,0,-0.001803,0,-0.001793,0,-0.001783,0,-0.001773,0,-0.001763,0,-0.001754,0,-0.001744,0,-0.001735,0,-0.001725,0,-0.001716,0,-0.001707,0,-0.001698,0,-0.001689,0,-0.00168,0,-0.001671,0,-0.001662,0,-0.001654,0,-0.001645,0,-0.001637,0,-0.001628,0,-0.00162,0,-0.001612,0,-0.001604,0,-0.001596,0,-0.001588,0,-0.00158,0,-0.001572,0,-0.001564,0,-0.001557,0,-0.001549,0,-0.001541,0,-0.001534,0,-0.001527,0,-0.001519,0,-0.001512,0,-0.001505,0,-0.001498,0,-0.001491,0,-0.001484,0,-0.001477,0,-0.00147,0,-0.001463,0,-0.001457,0,-0.00145,0,-0.001444,0,-0.001437,0,-0.001431,0,-0.001424,0,-0.001418,0,-0.001412,0,-0.001405,0,-0.001399,0,-0.001393,0,-0.001387,0,-0.001381,0,-0.001375,0,-0.001369,0,-0.001363,0,-0.001357,0,-0.001352,0,-0.001346,0,-0.00134,0,-0.001335,0,-0.001329,0,-0.001324,0,-0.001318,0,-0.001313,0,-0.001307,0,-0.001302,0,-0.001297,0,-0.001291,0,-0.001286,0,-0.001281,0,-0.001276,0,-0.001271,0,-0.001266,0,-0.001261,0,-0.001256,0,-0.001251,0,-0.001246,0,-0.001241,0,-0.001236,0,-0.001231,0,-0.001227,0,-0.001222,0,-0.001217,0,-0.001213,0,-0.001208,0,-0.001203,0,-0.001199,0,-0.001194,0,-0.00119,0,-0.001186,0,-0.001181,0,-0.001177,0,-0.001172,0,-0.001168,0,-0.001164,0,-0.00116,0,-0.001155,0,-0.001151,0,-0.001147,0,-0.001143,0,-0.001139,0,-0.001135,0,-0.001131,0,-0.001127,0,-0.001123,0,-0.001119,0,-0.001115,0,-0.001111,0,-0.001107,0,-0.001103,0,-0.0011,0,-0.001096,0,-0.001092,0,-0.001088,0,-0.001085,0,-0.001081,0,-0.001077,0,-0.001074,0,-0.00107,0,-0.001066,0,-0.001063,0,-0.001059,0,-0.001056,0,-0.001052,0,-0.001049,0,-0.001045,0,-0.001042,0,-0.001039,0,-0.001035,0,-0.001032,0,-0.001028,0,-0.001025,0,-0.001022,0,-0.001019,0,-0.001015,0,-0.001012,0,-0.001009,0,-0.001006,0,-0.001003,0,-0.000999,0,-0.000996,0,-0.000993,0,-0.00099,0,-0.000987,0,-0.000984,0,-0.000981,0,-0.000978,0,-0.000975,0,-0.000972,0,-0.000969,0,-0.000966,0,-0.000963,0,-0.00096,0,-0.000957,0,-0.000954,0,-0.000952,0,-0.000949,0,-0.000946,0,-0.000943,0,-0.00094,0,-0.000938,0,-0.000935,0,-0.000932,0,-0.000929,0,-0.000927,0,-0.000924,0,-0.000921,0,-0.000919,0,-0.000916,0,-0.000913,0,-0.000911,0,-0.000908,0,-0.000906,0,-0.000903,0,-0.0009,0,-0.000898,0,-0.000895,0,-0.000893,0,-0.00089,0,-0.000888,0,-0.000885,0,-0.000883,0,-0.000881,0,-0.000878,0,-0.000876,0,-0.000873,0,-0.000871,0,-0.000869,0,-0.000866,0,-0.000864,0,-0.000861,0,-0.000859,0,-0.000857,0,-0.000855,0,-0.000852,0,-0.00085,0,-0.000848,0,-0.000845,0,-0.000843,0,-0.000841,0,-0.000839,0,-0.000837,0,-0.000834,0,-0.000832,0,-0.00083,0,-0.000828,0,-0.000826,0,-0.000824,0,-0.000821,0,-0.000819,0,-0.000817,0,-0.000815,0,-0.000813,0,-0.000811,0,-0.000809,0,-0.000807,0,-0.000805,0,-0.000803,0,-0.000801,0,-0.000799,0,-0.000797,0,-0.000795,0,-0.000793,0,-0.000791,0,-0.000789,0,-0.000787,0,-0.000785,0,-0.000783,0,-0.000781,0,-0.000779,0,-0.000777,0,-0.000775,0,-0.000774,0,-0.000772,0,-0.00077,0,-0.000768,0,-0.000766,0,-0.000764,0,-0.000762,0,-0.000761,0,-0.000759,0,-0.000757,0,-0.000755,0,-0.000753,0,-0.000752,0,-0.00075,0,-0.000748,0,-0.000746,0,-0.000745,0,-0.000743,0,-0.000741,0,-0.000739,0,-0.000738,0,-0.000736,0,-0.000734,0,-0.000733,0,-0.000731,0,-0.000729,0,-0.000728,0,-0.000726,0,-0.000724,0,-0.000723,0,-0.000721,0,-0.000719,0,-0.000718,0,-0.000716,0,-0.000715,0,-0.000713,0,-0.000711,0,-0.00071,0,-0.000708,0,-0.000707,0,-0.000705,0,-0.000703,0,-0.000702,0,-0.0007,0,-0.000699,0,-0.000697,0,-0.000696,0,-0.000694,0,-0.000693,0,-0.000691,0,-0.00069,0,-0.000688,0,-0.000687,0,-0.000685,0,-0.000684,0,-0.000682,0,-0.000681,0,-0.000679,0,-0.000678,0,-0.000677,0,-0.000675,0,-0.000674,0,-0.000672,0,-0.000671,0,-0.000669,0,-0.000668,0,-0.000667,0,-0.000665,0,-0.000664,0,-0.000662,0,-0.000661,0,-0.00066,0,-0.000658,0,-0.000657,0,-0.000656,0,-0.000654,0,-0.000653,0,-0.000652,0,-0.00065,0,-0.000649,0,-0.000648,0,-0.000646,0,-0.000645,0,-0.000644,0,-0.000642,0,-0.000641,0,-0.00064,0,-0.000639,0,-0.000637,0,-0.000636,0,-0.000635,0,-0.000633,0,-0.000632,0,-0.000631,0,-0.00063,0,-0.000628,0,-0.000627,0,-0.000626,0,-0.000625,0,-0.000624,0,-0.000622,0,-0.000621,0,-0.00062,0,-0.000619,0,-0.000617,0,-0.000616,0,-0.000615,0,-0.000614,0,-0.000613,0,-0.000612,0,-0.00061,0,-0.000609,0,-0.000608,0,-0.000607,0,-0.000606,0,-0.000605,0,-0.000603,0,-0.000602,0,-0.000601,0,-0.0006,0,-0.000599,0,-0.000598,0,-0.000597,0,-0.000596,0,-0.000594,0,-0.000593,0,-0.000592,0,-0.000591,0,-0.00059,0,-0.000589,0,-0.000588,0,-0.000587,0,-0.000586,0,-0.000585,0,-0.000584,0,-0.000582,0,-0.000581,0,-0.00058,0,-0.000579,0,-0.000578,0,-0.000577,0,-0.000576,0,-0.000575,0,-0.000574,0,-0.000573,0,-0.000572,0,-0.000571,0,-0.00057,0,-0.000569,0,-0.000568,0,-0.000567,0,-0.000566,0,-0.000565,0,-0.000564,0,-0.000563,0,-0.000562,0,-0.000561,0,-0.00056,0,-0.000559,0,-0.000558,0,-0.000557,0,-0.000556,0,-0.000555,0,-0.000554,0,-0.000553,0,-0.000552,0,-0.000551,0,-0.00055,0,-0.000549,0,-0.000548,0,-0.000547,0,-0.000546,0,-0.000546,0,-0.000545,0,-0.000544,0,-0.000543,0,-0.000542,0,-0.000541,0,-0.00054,0,-0.000539,0,-0.000538,0,-0.000537,0,-0.000536,0,-0.000535,0,-0.000535,0,-0.000534,0,-0.000533,0,-0.000532,0,-0.000531,0,-0.00053,0,-0.000529,0,-0.000528,0,-0.000527,0,-0.000527,0,-0.000526,0,-0.000525,0,-0.000524,0,-0.000523,0,-0.000522,0,-0.000521,0,-0.000521,0,-0.00052,0,-0.000519,0,-0.000518,0,-0.000517,0,-0.000516,0,-0.000515,0,-0.000515,0,-0.000514,0,-0.000513,0,-0.000512,0,-0.000511,0,-0.000511,0,-0.00051,0,-0.000509,0,-0.000508,0,-0.000507,0,-0.000506,0,-0.000506,0,-0.000505,0,-0.000504,0,-0.000503,0,-0.000502,0,-0.000502,0,-0.000501,0,-0.0005,0,-0.000499,0,-0.000499,0,-0.000498,0,-0.000497,0,-0.000496,0,-0.000495,0,-0.000495,0,-0.000494,0,-0.000493,0,-0.000492,0,-0.000492,0,-0.000491,0,-0.00049,0,-0.000489,0,-0.000489,0,-0.000488,0,-0.000487,0,-0.000486,0,-0.000486,0,-0.000485,0,-0.000484,0,-0.000483,0,-0.000483,0,-0.000482,0,-0.000481,0,-0.00048,0,-0.00048,0,-0.000479,0,-0.000478,0,-0.000478,0,-0.000477,0,-0.000476,0,-0.000475,0,-0.000475,0,-0.000474,0,-0.000473,0,-0.000473,0,-0.000472,0,-0.000471,0,-0.000471,0,-0.00047,0,-0.000469,0,-0.000468,0,-0.000468,0,-0.000467,0,-0.000466,0,-0.000466,0,-0.000465,0,-0.000464,0,-0.000464,0,-0.000463,0,-0.000462,0,-0.000462,0,-0.000461,0,-0.00046,0,-0.00046,0,-0.000459,0,-0.000458,0,-0.000458,0,-0.000457,0,-0.000456,0,-0.000456,0,-0.000455,0,-0.000454,0,-0.000454,0,-0.000453,0,-0.000452,0,-0.000452,0,-0.000451,0,-0.000451,0,-0.00045,0,-0.000449,0,-0.000449,0,-0.000448,0,-0.000447,0,-0.000447,0,-0.000446,0,-0.000446,0,-0.000445,0,-0.000444,0,-0.000444,0,-0.000443,0,-0.000442,0,-0.000442,0,-0.000441,0,-0.000441,0,-0.00044,0,-0.000439,0,-0.000439,0,-0.000438,0,-0.000438,0,-0.000437,0,-0.000436,0,-0.000436,0,-0.000435,0,-0.000435,0,-0.000434,0,-0.000433,0,-0.000433,0,-0.000432,0,-0.000432,0,-0.000431,0,-0.00043,0,-0.00043,0,-0.000429,0,-0.000429,0,-0.000428,0,-0.000428,0,-0.000427,0,-0.000426,0,-0.000426,0,-0.000425,0,-0.000425,0,-0.000424,0,-0.000424,0,-0.000423,0,-0.000422,0,-0.000422,0,-0.000421,0,-0.000421,0,-0.00042,0,-0.00042,0,-0.000419,0,-0.000419,0,-0.000418,0,-0.000417,0,-0.000417,0,-0.000416,0,-0.000416,0,-0.000415,0,-0.000415,0,-0.000414,0,-0.000414,0,-0.000413,0,-0.000413,0,-0.000412,0,-0.000412,0,-0.000411,0,-0.00041,0,-0.00041,0,-0.000409,0,-0.000409,0,-0.000408,0,-0.000408,0,-0.000407,0,-0.000407,0,-0.000406,0,-0.000406,0,-0.000405,0,-0.000405,0,-0.000404,0,-0.000404,0,-0.000403,0,-0.000403,0,-0.000402,0,-0.000402,0,-0.000401,0,-0.000401,0,-0.0004,0,-0.0004,0,-0.000399,0,-0.000399,0,-0.000398,0,-0.000398,0,-0.000397,0,-0.000397,0,-0.000396,0,-0.000396,0,-0.000395,0,-0.000395,0,-0.000394,0,-0.000394,0,-0.000393,0,-0.000393,0,-0.000392,0,-0.000392,0,-0.000391,0,-0.000391,0,-0.00039,0,-0.00039,0,-0.000389,0,-0.000389,0,-0.000388,0,-0.000388,0,-0.000387,0,-0.000387,0,-0.000387,0,-0.000386,0,-0.000386,0,-0.000385,0,-0.000385,0,-0.000384,0,-0.000384,0,-0.000383,0,-0.000383,0,-0.000382,0,-0.000382,0,-0.000381,0,-0.000381,0,-0.000381,0,-0.00038,0,-0.00038,0,-0.000379,0,-0.000379,0,-0.000378,0,-0.000378,0,-0.000377,0,-0.000377,0,-0.000376,0,-0.000376,0,-0.000376,0,-0.000375,0,-0.000375,0,-0.000374,0,-0.000374,0,-0.000373,0,-0.000373,0,-0.000373,0,-0.000372,0,-0.000372,0,-0.000371,0,-0.000371,0,-0.00037,0,-0.00037,0,-0.000369,0,-0.000369,0,-0.000369,0,-0.000368,0,-0.000368,0,-0.000367,0,-0.000367,0,-0.000367,0,-0.000366,0,-0.000366,0,-0.000365,0,-0.000365,0,-0.000364,0,-0.000364,0,-0.000364,0,-0.000363,0,-0.000363,0,-0.000362,0,-0.000362,0,-0.000362,0,-0.000361,0,-0.000361,0,-0.00036,0,-0.00036,0,-0.000359,0,-0.000359,0,-0.000359,0,-0.000358,0,-0.000358,0,-0.000357,0,-0.000357,0,-0.000357,0,-0.000356,0,-0.000356,0,-0.000355,0,-0.000355,0,-0.000355,0,-0.000354,0,-0.000354,0,-0.000353,0,-0.000353,0,-0.000353,0,-0.000352,0,-0.000352,0,-0.000352,0,-0.000351,0,-0.000351,0,-0.00035,0,-0.00035,0,-0.00035,0,-0.000349,0,-0.000349,0,-0.000348,0,-0.000348,0,-0.000348,0,-0.000347,0,-0.000347,0,-0.000347,0,-0.000346,0,-0.000346,0,-0.000345,0,-0.000345,0,-0.000345,0,-0.000344,0,-0.000344,0,-0.000344,0,-0.000343,0,-0.000343,0,-0.000342,0,-0.000342,0,-0.000342,0,-0.000341,0,-0.000341,0,-0.000341,0,-0.00034,0,-0.00034,0,-0.00034,0,-0.000339,0,-0.000339,0,-0.000338,0,-0.000338,0,-0.000338,0,-0.000337,0,-0.000337,0,-0.000337,0,-0.000336,0,-0.000336,0,-0.000336,0,-0.000335,0,-0.000335,0,-0.000335,0,-0.000334,0,-0.000334,0,-0.000333,0,-0.000333,0,-0.000333,0,-0.000332,0,-0.000332,0,-0.000332,0,-0.000331,0,-0.000331,0,-0.000331,0,-0.00033,0,-0.00033,0,-0.00033,0,-0.000329,0,-0.000329,0,-0.000329,0,-0.000328,0,-0.000328,0,-0.000328,0,-0.000327,0,-0.000327,0,-0.000327,0,-0.000326,0,-0.000326,0,-0.000326,0,-0.000325,0,-0.000325,0,-0.000325,0,-0.000324,0,-0.000324,0,-0.000324,0,-0.000323,0,-0.000323,0,-0.000323,0,-0.000322,0,-0.000322,0,-0.000322,0,-0.000321,0,-0.000321,0,-0.000321,0,-0.00032,0,-0.00032,0,-0.00032,0,-0.000319,0,-0.000319,0,-0.000319,0,-0.000318,0,-0.000318,0,-0.000318,0,-0.000318,0,-0.000317,0,-0.000317,0,-0.000317,0,-0.000316,0,-0.000316,0,-0.000316,0,-0.000315,0,-0.000315,0,-0.000315,0,-0.000314,0,-0.000314,0,-0.000314,0,-0.000313,0,-0.000313,0,-0.000313,0,-0.000313,0,-0.000312,0,-0.000312,0,-0.000312,0,-0.000311,0,-0.000311]},
      dropped_Square:{"real":[0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0],"imag":[0,0.079577,0,0.106103,0,0.063662,0,0.045473,0,0.035368,0,0.028937,0,0.024485,0,0.021221,0,0.018724,0,0.016753,0,0.015158,0,0.01384,0,0.012732,0,0.011789,0,0.010976,0,0.010268,0,0.009646,0,0.009095,0,0.008603,0,0.008162,0,0.007764,0,0.007403,0,0.007074,0,0.006773,0,0.006496,0,0.006241,0,0.006006,0,0.005787,0,0.005584,0,0.005395,0,0.005218,0,0.005053,0,0.004897,0,0.004751,0,0.004613,0,0.004483,0,0.00436,0,0.004244,0,0.004134,0,0.004029,0,0.00393,0,0.003835,0,0.003745,0,0.003659,0,0.003577,0,0.003498,0,0.003423,0,0.003351,0,0.003282,0,0.003215,0,0.003152,0,0.00309,0,0.003032,0,0.002975,0,0.00292,0,0.002868,0,0.002817,0,0.002768,0,0.002721,0,0.002675,0,0.002631,0,0.002588,0,0.002546,0,0.002506,0,0.002468,0,0.00243,0,0.002393,0,0.002358,0,0.002323,0,0.00229,0,0.002258,0,0.002226,0,0.002195,0,0.002165,0,0.002136,0,0.002108,0,0.00208,0,0.002054,0,0.002027,0,0.002002,0,0.001977,0,0.001953,0,0.001929,0,0.001906,0,0.001883,0,0.001861,0,0.00184,0,0.001819,0,0.001798,0,0.001778,0,0.001759,0,0.001739,0,0.001721,0,0.001702,0,0.001684,0,0.001667,0,0.001649,0,0.001632,0,0.001616,0,0.0016,0,0.001584,0,0.001568,0,0.001553,0,0.001538,0,0.001523,0,0.001509,0,0.001494,0,0.001481,0,0.001467,0,0.001453,0,0.00144,0,0.001427,0,0.001415,0,0.001402,0,0.00139,0,0.001378,0,0.001366,0,0.001355,0,0.001343,0,0.001332,0,0.001321,0,0.00131,0,0.001299,0,0.001289,0,0.001278,0,0.001268,0,0.001258,0,0.001248,0,0.001239,0,0.001229,0,0.00122,0,0.00121,0,0.001201,0,0.001192,0,0.001183,0,0.001175,0,0.001166,0,0.001157,0,0.001149,0,0.001141,0,0.001133,0,0.001125,0,0.001117,0,0.001109,0,0.001101,0,0.001094,0,0.001086,0,0.001079,0,0.001072,0,0.001065,0,0.001058,0,0.001051,0,0.001044,0,0.001037,0,0.00103,0,0.001024,0,0.001017,0,0.001011,0,0.001004,0,0.000998,0,0.000992,0,0.000985,0,0.000979,0,0.000973,0,0.000968,0,0.000962,0,0.000956,0,0.00095,0,0.000945,0,0.000939,0,0.000933,0,0.000928,0,0.000923,0,0.000917,0,0.000912,0,0.000907,0,0.000902,0,0.000897,0,0.000892,0,0.000887,0,0.000882,0,0.000877,0,0.000872,0,0.000867,0,0.000863,0,0.000858,0,0.000853,0,0.000849,0,0.000844,0,0.00084,0,0.000835,0,0.000831,0,0.000827,0,0.000823,0,0.000818,0,0.000814,0,0.00081,0,0.000806,0,0.000802,0,0.000798,0,0.000794,0,0.00079,0,0.000786,0,0.000782,0,0.000778,0,0.000774,0,0.000771,0,0.000767,0,0.000763,0,0.00076,0,0.000756,0,0.000753,0,0.000749,0,0.000745,0,0.000742,0,0.000739,0,0.000735,0,0.000732,0,0.000728,0,0.000725,0,0.000722,0,0.000719,0,0.000715,0,0.000712,0,0.000709,0,0.000706,0,0.000703,0,0.0007,0,0.000697,0,0.000693,0,0.00069,0,0.000687,0,0.000685,0,0.000682,0,0.000679,0,0.000676,0,0.000673,0,0.00067,0,0.000667,0,0.000665,0,0.000662,0,0.000659,0,0.000656,0,0.000654,0,0.000651,0,0.000648,0,0.000646,0,0.000643,0,0.00064,0,0.000638,0,0.000635,0,0.000633,0,0.00063,0,0.000628,0,0.000625,0,0.000623,0,0.00062,0,0.000618,0,0.000616,0,0.000613,0,0.000611,0,0.000609,0,0.000606,0,0.000604,0,0.000602,0,0.000599,0,0.000597,0,0.000595,0,0.000593,0,0.000591,0,0.000588,0,0.000586,0,0.000584,0,0.000582,0,0.00058,0,0.000578,0,0.000576,0,0.000574,0,0.000571,0,0.000569,0,0.000567,0,0.000565,0,0.000563,0,0.000561,0,0.000559,0,0.000557,0,0.000556,0,0.000554,0,0.000552,0,0.00055,0,0.000548,0,0.000546,0,0.000544,0,0.000542,0,0.00054,0,0.000539,0,0.000537,0,0.000535,0,0.000533,0,0.000531,0,0.00053,0,0.000528,0,0.000526,0,0.000524,0,0.000523,0,0.000521,0,0.000519,0,0.000518,0,0.000516,0,0.000514,0,0.000513,0,0.000511,0,0.000509,0,0.000508,0,0.000506,0,0.000504,0,0.000503,0,0.000501,0,0.0005,0,0.000498,0,0.000497,0,0.000495,0,0.000494,0,0.000492,0,0.00049,0,0.000489,0,0.000487,0,0.000486,0,0.000484,0,0.000483,0,0.000482,0,0.00048,0,0.000479,0,0.000477,0,0.000476,0,0.000474,0,0.000473,0,0.000472,0,0.00047,0,0.000469,0,0.000467,0,0.000466,0,0.000465,0,0.000463,0,0.000462,0,0.000461,0,0.000459,0,0.000458,0,0.000457,0,0.000455,0,0.000454,0,0.000453,0,0.000452,0,0.00045,0,0.000449,0,0.000448,0,0.000446,0,0.000445,0,0.000444,0,0.000443,0,0.000441,0,0.00044,0,0.000439,0,0.000438,0,0.000437,0,0.000435,0,0.000434,0,0.000433,0,0.000432,0,0.000431,0,0.00043,0,0.000428,0,0.000427,0,0.000426,0,0.000425,0,0.000424,0,0.000423,0,0.000422,0,0.00042,0,0.000419,0,0.000418,0,0.000417,0,0.000416,0,0.000415,0,0.000414,0,0.000413,0,0.000412,0,0.000411,0,0.00041,0,0.000409,0,0.000408,0,0.000407,0,0.000405,0,0.000404,0,0.000403,0,0.000402,0,0.000401,0,0.0004,0,0.000399,0,0.000398,0,0.000397,0,0.000396,0,0.000395,0,0.000394,0,0.000393,0,0.000392,0,0.000392,0,0.000391,0,0.00039,0,0.000389,0,0.000388,0,0.000387,0,0.000386,0,0.000385,0,0.000384,0,0.000383,0,0.000382,0,0.000381,0,0.00038,0,0.000379,0,0.000378,0,0.000378,0,0.000377,0,0.000376,0,0.000375,0,0.000374,0,0.000373,0,0.000372,0,0.000371,0,0.000371,0,0.00037,0,0.000369,0,0.000368,0,0.000367,0,0.000366,0,0.000365,0,0.000365,0,0.000364,0,0.000363,0,0.000362,0,0.000361,0,0.00036,0,0.00036,0,0.000359,0,0.000358,0,0.000357,0,0.000356,0,0.000356,0,0.000355,0,0.000354,0,0.000353,0,0.000353,0,0.000352,0,0.000351,0,0.00035,0,0.000349,0,0.000349,0,0.000348,0,0.000347,0,0.000346,0,0.000346,0,0.000345,0,0.000344,0,0.000343,0,0.000343,0,0.000342,0,0.000341,0,0.00034,0,0.00034,0,0.000339,0,0.000338,0,0.000338,0,0.000337,0,0.000336,0,0.000335,0,0.000335,0,0.000334,0,0.000333,0,0.000333,0,0.000332,0,0.000331,0,0.000331,0,0.00033,0,0.000329,0,0.000328,0,0.000328,0,0.000327,0,0.000326,0,0.000326,0,0.000325,0,0.000324,0,0.000324,0,0.000323,0,0.000323,0,0.000322,0,0.000321,0,0.000321,0,0.00032,0,0.000319,0,0.000319,0,0.000318,0,0.000317,0,0.000317,0,0.000316,0,0.000315,0,0.000315,0,0.000314,0,0.000314,0,0.000313,0,0.000312,0,0.000312,0,0.000311,0,0.000311,0,0.00031,0,0.000309,0,0.000309,0,0.000308,0,0.000308,0,0.000307,0,0.000306,0,0.000306,0,0.000305,0,0.000305,0,0.000304,0,0.000303,0,0.000303,0,0.000302,0,0.000302,0,0.000301,0,0.000301,0,0.0003,0,0.000299,0,0.000299,0,0.000298,0,0.000298,0,0.000297,0,0.000297,0,0.000296,0,0.000296,0,0.000295,0,0.000294,0,0.000294,0,0.000293,0,0.000293,0,0.000292,0,0.000292,0,0.000291,0,0.000291,0,0.00029,0,0.00029,0,0.000289,0,0.000289,0,0.000288,0,0.000288,0,0.000287,0,0.000287,0,0.000286,0,0.000285,0,0.000285,0,0.000284,0,0.000284,0,0.000283,0,0.000283,0,0.000282,0,0.000282,0,0.000281,0,0.000281,0,0.00028,0,0.00028,0,0.000279,0,0.000279,0,0.000278,0,0.000278,0,0.000278,0,0.000277,0,0.000277,0,0.000276,0,0.000276,0,0.000275,0,0.000275,0,0.000274,0,0.000274,0,0.000273,0,0.000273,0,0.000272,0,0.000272,0,0.000271,0,0.000271,0,0.00027,0,0.00027,0,0.00027,0,0.000269,0,0.000269,0,0.000268,0,0.000268,0,0.000267,0,0.000267,0,0.000266,0,0.000266,0,0.000265,0,0.000265,0,0.000265,0,0.000264,0,0.000264,0,0.000263,0,0.000263,0,0.000262,0,0.000262,0,0.000262,0,0.000261,0,0.000261,0,0.00026,0,0.00026,0,0.000259,0,0.000259,0,0.000259,0,0.000258,0,0.000258,0,0.000257,0,0.000257,0,0.000256,0,0.000256,0,0.000256,0,0.000255,0,0.000255,0,0.000254,0,0.000254,0,0.000254,0,0.000253,0,0.000253,0,0.000252,0,0.000252,0,0.000252,0,0.000251,0,0.000251,0,0.00025,0,0.00025,0,0.00025,0,0.000249,0,0.000249,0,0.000248,0,0.000248,0,0.000248,0,0.000247,0,0.000247,0,0.000247,0,0.000246,0,0.000246,0,0.000245,0,0.000245,0,0.000245,0,0.000244,0,0.000244,0,0.000244,0,0.000243,0,0.000243,0,0.000242,0,0.000242,0,0.000242,0,0.000241,0,0.000241,0,0.000241,0,0.00024,0,0.00024,0,0.00024,0,0.000239,0,0.000239,0,0.000238,0,0.000238,0,0.000238,0,0.000237,0,0.000237,0,0.000237,0,0.000236,0,0.000236,0,0.000236,0,0.000235,0,0.000235,0,0.000235,0,0.000234,0,0.000234,0,0.000234,0,0.000233,0,0.000233,0,0.000233,0,0.000232,0,0.000232,0,0.000231,0,0.000231,0,0.000231,0,0.00023,0,0.00023,0,0.00023,0,0.000229,0,0.000229,0,0.000229,0,0.000229,0,0.000228,0,0.000228,0,0.000228,0,0.000227,0,0.000227,0,0.000227,0,0.000226,0,0.000226,0,0.000226,0,0.000225,0,0.000225,0,0.000225,0,0.000224,0,0.000224,0,0.000224,0,0.000223,0,0.000223,0,0.000223,0,0.000222,0,0.000222,0,0.000222,0,0.000222,0,0.000221,0,0.000221,0,0.000221,0,0.00022,0,0.00022,0,0.00022,0,0.000219,0,0.000219,0,0.000219,0,0.000218,0,0.000218,0,0.000218,0,0.000218,0,0.000217,0,0.000217,0,0.000217,0,0.000216,0,0.000216,0,0.000216,0,0.000216,0,0.000215,0,0.000215,0,0.000215,0,0.000214,0,0.000214,0,0.000214,0,0.000213,0,0.000213,0,0.000213,0,0.000213,0,0.000212,0,0.000212,0,0.000212,0,0.000212,0,0.000211,0,0.000211,0,0.000211,0,0.00021,0,0.00021,0,0.00021,0,0.00021,0,0.000209,0,0.000209,0,0.000209,0,0.000208,0,0.000208,0,0.000208,0,0.000208,0,0.000207,0,0.000207,0,0.000207,0,0.000207,0,0.000206,0,0.000206,0,0.000206,0,0.000205,0,0.000205,0,0.000205,0,0.000205,0,0.000204,0,0.000204,0,0.000204,0,0.000204,0,0.000203,0,0.000203,0,0.000203,0,0.000203,0,0.000202,0,0.000202,0,0.000202,0,0.000202,0,0.000201,0,0.000201,0,0.000201,0,0.000201,0,0.0002,0,0.0002,0,0.0002,0,0.0002,0,0.000199,0,0.000199,0,0.000199,0,0.000199,0,0.000198,0,0.000198,0,0.000198,0,0.000198,0,0.000197,0,0.000197,0,0.000197,0,0.000197,0,0.000196,0,0.000196,0,0.000196,0,0.000196,0,0.000195,0,0.000195,0,0.000195,0,0.000195,0,0.000194,0,0.000194,0,0.000194,0,0.000194,0,0.000194,0,0.000193,0,0.000193,0,0.000193,0,0.000193,0,0.000192,0,0.000192,0,0.000192,0,0.000192,0,0.000191,0,0.000191,0,0.000191,0,0.000191,0,0.00019,0,0.00019,0,0.00019,0,0.00019,0,0.00019,0,0.000189,0,0.000189,0,0.000189,0,0.000189,0,0.000188,0,0.000188,0,0.000188,0,0.000188,0,0.000188,0,0.000187,0,0.000187,0,0.000187,0,0.000187,0,0.000186,0,0.000186,0,0.000186,0,0.000186,0,0.000186,0,0.000185,0,0.000185,0,0.000185,0,0.000185,0,0.000185,0,0.000184,0,0.000184,0,0.000184,0,0.000184,0,0.000183,0,0.000183,0,0.000183,0,0.000183,0,0.000183,0,0.000182,0,0.000182,0,0.000182,0,0.000182,0,0.000182,0,0.000181,0,0.000181,0,0.000181,0,0.000181,0,0.000181,0,0.00018,0,0.00018,0,0.00018,0,0.00018,0,0.00018,0,0.000179,0,0.000179,0,0.000179,0,0.000179,0,0.000179,0,0.000178,0,0.000178,0,0.000178,0,0.000178,0,0.000178,0,0.000177,0,0.000177,0,0.000177,0,0.000177,0,0.000177,0,0.000176,0,0.000176,0,0.000176,0,0.000176,0,0.000176,0,0.000175,0,0.000175,0,0.000175,0,0.000175,0,0.000175,0,0.000174,0,0.000174,0,0.000174,0,0.000174,0,0.000174,0,0.000173,0,0.000173,0,0.000173,0,0.000173,0,0.000173,0,0.000173,0,0.000172,0,0.000172,0,0.000172,0,0.000172,0,0.000172,0,0.000171,0,0.000171,0,0.000171,0,0.000171,0,0.000171,0,0.00017,0,0.00017,0,0.00017,0,0.00017,0,0.00017,0,0.00017,0,0.000169,0,0.000169,0,0.000169,0,0.000169,0,0.000169,0,0.000169,0,0.000168,0,0.000168,0,0.000168,0,0.000168,0,0.000168,0,0.000167,0,0.000167,0,0.000167,0,0.000167,0,0.000167,0,0.000167,0,0.000166,0,0.000166,0,0.000166,0,0.000166,0,0.000166,0,0.000166,0,0.000165,0,0.000165,0,0.000165,0,0.000165,0,0.000165,0,0.000165,0,0.000164,0,0.000164,0,0.000164,0,0.000164,0,0.000164,0,0.000163,0,0.000163,0,0.000163,0,0.000163,0,0.000163,0,0.000163,0,0.000162,0,0.000162,0,0.000162,0,0.000162,0,0.000162,0,0.000162,0,0.000161,0,0.000161,0,0.000161,0,0.000161,0,0.000161,0,0.000161,0,0.000161,0,0.00016,0,0.00016,0,0.00016,0,0.00016,0,0.00016,0,0.00016,0,0.000159,0,0.000159,0,0.000159,0,0.000159,0,0.000159,0,0.000159,0,0.000158,0,0.000158,0,0.000158,0,0.000158,0,0.000158,0,0.000158,0,0.000158,0,0.000157,0,0.000157,0,0.000157,0,0.000157,0,0.000157,0,0.000157,0,0.000156,0,0.000156,0,0.000156,0,0.000156,0,0.000156,0,0.000156,0,0.000156]},
      bass_Amp360:{"real":[0,0.498544,-0.052193,-0.019862,-0.002256,0.001649,-0.000894,0.000596,0.00024,-0.000181,0.000325,-0.000088,0.000022,0.000033,-0.000049,0.000039,-0.000038,0.000036,0.000001,0.000004,-0.000007,0.000006,-0.000014,0.000022,-0.000013,-0.000012,0.000006,0.000004,-0.000005,0.000002,-0.000002,-0.000006,0.000001,0.000016,-0.000019,0.000003,0.000004,0.000007,-0.000007,-0.000004,0,0.000001,0.00001,-0.000007,0.000002,0.000001,-0.000001,-0.000006,0.000013,-0.000003,0.000009,-0.000013,0.000001,0.000002,0.000011,-0.000006,0.000001,0.000003,-0.000009,-0.000009,-0.000006,-0.000006,-0.000004,-0.000001,-0.000007,0.000004,0.000009,-0.000001,0.000006,0.000012,0.000003,0.000004,0.000006,-0.000004,-0.000001,0.000001,-0.000008,0.000002,-0.000007,-0.000011,0.000003,0.000003,-0.000009,-0.000004,-0.000004,-0.000006,0.000002,-0.000004,0.000009,0.000005,0.000002,0.000003,-0.000001,0,0.000001,0,-0.000009,0.000006,-0.000006,0,-0.000008,0.000001,-0.000001,-0.000004,0.000003,0,-0.000002,0.000002,0,0.000001,0.000006,-0.000004,-0.000005,0.000005,-0.000002,-0.000004,-0.000015,-0.000009,-0.000005,-0.000003,-0.000007,0.000002,0.000001,0.000002,0.000001,-0.000004,-0.000003,-0.000004,0.000003,0.000004,-0.000007,-0.000002,0.000002,-0.000002,-0.000001,-0.000005,-0.000005,-0.000006,0.000004,-0.000006,-0.000008,-0.000003,0.000002,-0.000002,0.000001,-0.000004,-0.000011,-0.000001,-0.000011,0.000003,-0.000007,0,-0.000011,-0.000007,0.000005,-0.000005,-0.000007,0.000004,-0.000004,-0.000003,-0.000001,-0.000002,-0.000002,-0.000005,0.000001,-0.000001,-0.000004,-0.000003,-0.000005,-0.000009,-0.000008,0.000005,0.000001,0.000004,-0.000007,-0.000001,0.000003,-0.000008,-0.000005,-0.000002,-0.000005,0.000002,-0.000011,-0.000001,-0.000007,-0.000011,-0.00001,-0.000012,-0.000005,-0.000006,-0.000007,0.000001,-0.000001,0,0.000004,-0.000006,-0.000001,-0.000001,-0.000009,-0.000006,-0.000008,0.000002,-0.000015,-0.000002,-0.00001,-0.000002,-0.000006,0.000002,-0.000006,-0.000006,0.000005,-0.000004,-0.000001,-0.000006,-0.000008,-0.000003,-0.000012,-0.000004,-0.000003,0,-0.000006,-0.000006,-0.000012,-0.000007,-0.000013,-0.000012,-0.000011,-0.000012,-0.000013,-0.000007,-0.000014,-0.000006,-0.000004,-0.000009,-0.000009,-0.000003,-0.000001,-0.000001,0.000003,0.000002,0.000009,0.000007,0.000012,0.000011,0.000012,0.000012,0.000012,0.000011,0.000011,0.00001,0.000009,0.000009,0.000008,0.000007,0.000007,0.000006,0.000006,0.000005,0.000005,0.000005,0.000004,0.000004,0.000004,0.000004,0.000004,0.000004,0.000004,0.000003,0.000003,0.000003,0.000003,0.000003,0.000003,0.000003,0.000003,0.000003,0.000003,0.000003,0.000003,0.000002,0.000002,0.000002,0.000002,0.000002,0.000002,0.000002,0.000002,0.000002,0.000002,0.000002,0.000002,0.000002,0.000002,0.000002,0.000002,0.000002,0.000002,0.000002,0.000002,0.000002,0.000002,0.000002,0.000002,0.000002,0.000002,0.000002,0.000002,0.000002,0.000002,0.000002,0.000002,0.000001,0.000001,0.000001,0.000001,0.000001,0.000001,0.000001,0.000001,0.000001,0.000001,0.000001,0.000001,0.000001,0.000001,0.000001,0.000001,0.000001,0.000001,0.000001,0.000001,0.000001,0.000001,0.000001,0.000001,0.000001,0.000001,0.000001,0.000001,0.000001,0.000001,0.000001,0.000001,0.000001,0.000001,0.000001,0.000001,0.000001,0.000001,0.000001,0.000001,0.000001,0.000001,0.000001,0.000001,0.000001,0.000001,0.000001,0.000001,0.000001,0.000001,0.000001,0.000001,0.000001,0.000001,0.000001,0.000001,0.000001,0.000001,0.000001,0.000001,0.000001,0.000001,0.000001,0.000001,0.000001,0.000001,0.000001,0.000001,0.000001,0.000001,0.000001,0.000001,0.000001,0.000001,0.000001,0.000001,0.000001,0.000001,0.000001,0.000001,0.000001,0.000001,0.000001,0.000001,0.000001,0.000001,0.000001,0.000001,0.000001,0.000001,0.000001,0.000001,0.000001,0.000001,0.000001,0.000001,0.000001,0.000001,0.000001,0.000001,0.000001,0.000001,0.000001,0.000001,0.000001,0.000001,0.000001,0.000001,0.000001,0.000001,0.000001,0.000001,0.000001,0.000001,0.000001,0.000001,0.000001,0.000001,0.000001,0.000001,0.000001,0.000001,0.000001,0.000001,0.000001,0.000001,0.000001,0.000001,0.000001,0.000001,0.000001,0.000001,0.000001,0.000001,0.000001,0.000001,0.000001,0.000001,0.000001,0.000001,0.000001,0,0.000001,0.000001,0.000001,0,0,0.000001,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0],"imag":[0,-0.038133,0.172877,-0.018249,0.007476,-0.00245,0.001892,-0.001804,0.00105,-0.000623,0.000246,-0.000137,-0.000017,0.000031,0.000002,-0.000037,0.000031,-0.00001,0.000033,-0.00002,0.000003,0.000005,0,-0.000014,0.000015,-0.000002,0.000011,-0.000006,-0.000014,-0.000008,0.000002,0.000001,-0.000001,0.000009,0.000002,-0.000006,0.000008,-0.000006,-0.000004,-0.000006,-0.000006,-0.000006,-0.000007,-0.000005,-0.000002,0.000008,-0.000005,-0.000003,0.00001,0.000007,0.000002,0.000003,-0.000004,0.00001,0,0.000003,-0.000002,0.000005,-0.000003,0.000001,0.000004,-0.000009,-0.000001,-0.000007,-0.000002,-0.000009,-0.000001,0.000001,0,0.00001,-0.000012,-0.000005,0.00001,-0.000005,0.000001,0.000005,0.000003,0.000005,0.000006,-0.000001,-0.000009,0.000002,0.000002,-0.000006,0.00001,-0.00001,-0.000004,-0.000001,0,0.000007,-0.000007,-0.000001,0,-0.000005,-0.000001,0,0.000006,-0.000008,0.000005,-0.000006,0.000001,-0.000005,-0.000002,-0.000001,0.000002,-0.000002,0.000001,-0.000002,-0.000001,0.000001,0.000004,0.000006,0.000007,0,0.000004,0.000001,-0.000001,-0.000003,0.000001,-0.000001,-0.000002,0.000006,0,-0.000001,0,0.000008,0.000001,-0.000003,-0.000004,0.000006,-0.000007,-0.000005,0,0,-0.000003,0.000007,0.000003,0.000002,0.000007,-0.000008,0.000001,0.000003,-0.000004,0.000002,0,0.00001,-0.000001,0.000001,0.000005,-0.000006,0.000001,0.000009,0,0.000007,0.000009,0.000003,0.000005,0.000001,0,0,0.000002,0.000005,0.000004,-0.000001,0.000002,0.000013,0.000006,0.000004,0.000007,0.000001,0.000004,-0.000005,0.000005,-0.000001,-0.000001,-0.000007,0.000007,-0.000002,-0.000006,0.000002,0,0.000007,-0.000002,0.00001,-0.000004,0.000004,0.000004,-0.000008,-0.000002,-0.000006,0.000005,0.000007,0.000001,0.000007,0.000007,0.000005,0.000007,0.000005,0.000003,0.000002,0.000005,0.000004,0.000001,0,0.000003,0.000008,0.000007,0.000004,-0.000004,0.000007,-0.000002,0.000001,0,0.000006,-0.000005,0.000008,-0.000007,-0.000001,-0.000003,-0.000004,0.000006,-0.000004,0.000006,0.000005,0.000005,0.000006,0.000001,0.000005,0.000007,0.000008,0.000011,0.000009,0.00002,0.000021,0.000013,0.000026,0.000018,0.00002,0.000015,0.000021,0.000018,0.000016,0.000015,0.000014,0.00001,0.000009,0.000007,0.000006,0.000004,0.000003,0.000002,0.000002,0.000001,0.000001,0.000001,0.000001,0.000001,0.000001,0.000001,0.000001,0.000001,0.000001,0.000001,0.000001,0.000001,0.000001,0.000001,0.000001,0.000001,0.000001,0.000001,0.000001,0.000001,0.000001,0.000001,0.000001,0.000001,0.000001,0.000001,0.000001,0.000001,0.000001,0.000001,0,0.000001,0.000001,0.000001,0,0,0.000001,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0]},
      bass_Sub_Dub:{"real":[0,-0.087481,-0.008727,0.015668,-0.000741,-0.002277,-0.0016,-0.00405,-0.001203,-0.003604,-0.001386,-0.00309,-0.001163,-0.002088,-0.001024,-0.001233,-0.000737,-0.000601,-0.000461,-0.00017,-0.000188,-0.000004,-0.000007,0.000086,0.000105,0.00005,0.000133,0.000031,0.000092,-0.000011,0.00004,-0.000004,-0.000029,-0.000005,-0.000058,0.000015,-0.000067,0.000019,-0.000047,0.000027,-0.000011,0.000016,0.000018,0.000004,0.000032,0.000002,0.000031,-0.000006,0.000013,-0.000011,-0.000003,-0.000012,-0.000019,-0.000015,-0.000031,-0.00001,-0.00002,-0.000009,-0.000014,-0.00001,0.000004,0.000001,0.000013,0.000001,0.000017,0.000008,0.000019,0.000009,0.000012,0.000008,0.000005,0.000005,0.000001,0.000008,-0.000007,-0.000004,0,-0.000006,-0.000001,-0.000002,0.000002,-0.000002,0.000005,0.000004,0.000004,0.000009,0.000002,0.000008,0.000003,0.000009,0.000004,0.000006,-0.000001,0.000001,0.000002,-0.000002,0,-0.000005,0.000001,-0.000002,0,-0.000004,0.000002,0,0.000002,0.000004,0.000003,0.000006,0.000005,0.000007,0.000003,0.000005,0.000002,-0.000002,0.000001,-0.000002,0,-0.000001,-0.000004,-0.000003,0.000004,0,0.000001,-0.000001,0,0.000005,0,0.000003,0.000001,0.000002,0.000005,0.000001,-0.000002,0.000001,0.000003,0,-0.000002,0,-0.000002,0,0,0.000003,0.000001,0.000003,0.000001,0.000003,0.000005,0.000001,0.000003,0.000003,0.000002,0.000001,0.000003,0.000001,0,0.000002,0.000001,0.000002,0,0.000004,-0.000001,-0.000002,0.000002,-0.000001,0,0.000003,0.000002,0.000002,0.000001,0.000001,0.000002,-0.000001,0.000002,0.000002,0.000003,0.000002,0.000002,0.000002,-0.000003,0.000002,-0.000001,-0.000001,0.000001,0.000002,0.000001,0.000001,-0.000001,0.000002,0.000003,0.000002,0,0.000003,0.000001,0,0,0.000002,0.000001,0.000003,0.000001,-0.000001,0.000004,0,0.000001,-0.000001,0.000001,-0.000002,-0.000001,0.000002,-0.000001,0.000002,0.000001,0,0,0.000001,0,0.000001,-0.000001,0.000001,0,-0.000001,0,-0.000001,0.000003,-0.000001,0.000002,0.000001,0,0,-0.000002,-0.000001,0.000001,0,-0.000001,0,0.000002,0.000002,0.000002,0.000001,-0.000001,-0.000002,0.000002,-0.000001,0.000005,0.000003,0.000002,0.000002,0,-0.000001,-0.000001,0,0.000003,-0.000002,0.000003,0.000001,0.000002,0,0,0.000005,0,0.000001,0,0.000001,0.000001,0,-0.000002,0.000003,0,0.000001,0.000001,-0.000001,0.000001,0.000004,0,0,0.000002,0.000002,0.000002,0,0,-0.000002,0.000001,0,0.000002,0.000002,0.000002,0.000002,0.000005,0.000002,-0.000002,0.000003,0,0.000001,0.000002,0.000002,-0.000002,-0.000002,0.000002,0.000003,0,-0.000001,0.000004,-0.000001,0.000002,-0.000003,0,0.000003,-0.000001,0.000002,0.000003,0.000001,0,0.000005,0.000002,0,0,0.000001,0.000001,0.000001,0,0,0.000003,0.000001,0.000001,0.000003,0,0.000004,0.000004,0.000001,0.000001,-0.000001,0.000002,0.000002,0.000001,0.000001,0.000003,0,0.000003,0.000001,0.000001,0.000002,0.000005,0.000001,0.000004,0.000004,0.000002,0.000003,0.000004,0.000002,0.000003,-0.000001,0.000002,0,0.000001,0,0.000002,0,0,0,0.000001,0,-0.000001,-0.000001,0,-0.000001,-0.000002,-0.000001,-0.000002,-0.000001,-0.000002,-0.000002,-0.000002,-0.000002,-0.000002,-0.000002,-0.000002,-0.000001,-0.000001,-0.000001,-0.000001,-0.000001,-0.000001,-0.000001,-0.000001,-0.000001,-0.000001,-0.000001,-0.000001,-0.000001,-0.000001,-0.000001,-0.000001,-0.000001,-0.000001,-0.000001,-0.000001,-0.000001,-0.000001,-0.000001,-0.000001,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0],"imag":[0,0.492288,0.009944,0.032169,0.001931,0.019775,0.001332,0.00657,0.001131,0.004102,0.00065,0.000918,0.000445,0.000083,0.000082,-0.000726,-0.000113,-0.00063,-0.000292,-0.000559,-0.000277,-0.000299,-0.000256,-0.000153,-0.000139,-0.000007,-0.000037,0.000032,0.000048,0.000041,0.00009,0.000033,0.00009,0.000007,0.000059,0.000009,0.000029,0.000004,-0.000003,0.000013,-0.000016,0.000022,-0.000006,0.00003,0.000007,0.000024,0.00003,0.000031,0.000037,0.000023,0.000037,0.000021,0.000029,0.000019,0.000009,0.000007,-0.000006,0.000005,-0.000013,-0.000003,-0.000015,-0.000009,-0.000008,-0.000008,0,-0.000008,0.000008,-0.000003,0.000017,0.000005,0.00001,0.00001,0.000008,0.000012,0.000004,0.00001,-0.000004,0.000004,-0.000002,0.000006,-0.000003,-0.000001,-0.000002,-0.000003,0.000004,-0.000003,0.000004,0.000002,0.000006,0.000006,0.000008,0.000007,0.000004,0.000005,0.000004,0.000005,0,0.000002,-0.000001,-0.000001,-0.000001,-0.000002,0,-0.000002,0.000002,-0.000002,0,0,-0.000001,0.000001,0.000001,0.000004,0.000002,0,0.000005,0.000002,0.000002,0.000001,-0.000001,-0.000002,-0.000003,-0.000002,0,-0.000002,-0.000003,0,-0.000004,0.000002,-0.000003,-0.000001,0.000002,0.000001,-0.000002,0,0.000001,-0.000002,0.000003,-0.000002,0,0,-0.000001,-0.000005,-0.000002,-0.000003,-0.000002,-0.000002,-0.000001,0.000001,-0.000002,0.000001,-0.000001,-0.000002,0.000002,0.000001,0.000004,-0.000001,0.000002,-0.000003,-0.000001,-0.000001,0.000001,0.000001,-0.000003,0,-0.000002,0.000002,-0.000001,-0.000002,0,0,0.000001,-0.000002,-0.000002,0.000001,0.000002,0.000001,0,-0.000001,-0.000001,0,-0.000001,0.000001,-0.000002,0.000001,-0.000001,-0.000001,0.000001,-0.000003,0,-0.000001,0.000001,-0.000001,0.000001,0,0,-0.000001,0.000003,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000002,0,0.000001,-0.000001,0,-0.000001,0.000001,0.000003,-0.000003,0,0.000001,0,0,0.000001,0,-0.000001,-0.000001,0,0.000001,-0.000002,-0.000001,-0.000002,-0.000002,0,-0.000001,0,-0.000001,0.000001,-0.000001,-0.000001,-0.000002,-0.000002,-0.000001,0.000001,0.000003,-0.000001,0.000003,0,-0.000003,-0.000002,-0.000002,0.000001,-0.000001,0.000002,0,-0.000003,-0.000001,-0.000001,0.000001,-0.000002,-0.000002,0,-0.000001,0,-0.000002,0.000001,-0.000002,0,-0.000002,0,-0.000001,-0.000001,0.000001,0.000002,-0.000004,0,-0.000001,0.000001,0.000002,-0.000002,0.000002,-0.000001,-0.000002,0.000001,0,0.000001,0,-0.000002,-0.000002,0,0.000001,0,0,-0.000001,0.000001,0,-0.000002,0.000001,0,-0.000003,0.000002,-0.000001,-0.000001,0.000001,0,-0.000001,0.000001,0.000001,-0.000001,0,0,-0.000002,-0.000003,-0.000002,-0.000001,0,0,-0.000001,0.000002,0.000001,0.000002,0.000002,0.000001,-0.000001,0,0.000002,0.000002,-0.000002,-0.000002,0.000001,-0.000001,0,0.000001,-0.000001,0.000002,0,-0.000001,0.000001,-0.000001,-0.000004,0.000002,0,0,-0.000002,0,-0.000001,0,-0.000002,-0.000002,-0.000002,-0.000001,-0.000002,-0.000001,0,0,-0.000002,-0.000001,-0.000002,-0.000003,-0.000003,-0.000003,-0.000003,-0.000004,-0.000004,-0.000002,-0.000003,-0.000003,-0.000002,-0.000002,-0.000001,-0.000002,-0.000002,-0.000002,-0.000001,-0.000002,-0.000002,-0.000002,-0.000001,-0.000001,-0.000001,-0.000001,-0.000001,-0.000001,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0]},
      brass:{"real":[0,-0.051411,-0.085181,-0.45332,-0.042603,0.04083,-0.204758,0.02603,-0.147721,-0.007584,-0.07638,-0.003137,-0.064948,0.003745,0.120424,-0.002757,0.016572,0.001757,0.005585,0.001412,-0.011589,-0.001676,-0.010206,-0.005745,0.002632,-0.001359,-0.001483,-0.003481,-0.005393,0.003601,0.004419,-0.002671,0.001664,0.001878,-0.003127,-0.003645,-0.002282,0.00249,0.000949,0.002633,0.000153,-0.000786,-0.000054,0.00141,0.001927,-0.001851,0.000077,0.001024,-0.000413,-0.001542,0.001697,0.00068,-0.001677,-0.000879,0.001588,-0.001163,-0.001416,0.001599,0.001367,-0.001552,-0.001309,0.001185,0.001161,0.001016,-0.001293,-0.000196,0.000959,-0.000821,0.001153,0.001188,0.001041,0.000318,-0.001352,0.001337,0.001352,-0.001001,-0.000867,-0.000503,0.00075,-0.00049,0.001242,-0.000144,0.000558,0.001006,0.000314,-0.001167,0.001112,0.000935,0.000987,0.000888,-0.001061,-0.000059,0.001039,0.001154,0.000665,0.001027,-0.001083,0.001052,0.000776,0.000295,-0.000945,0.000866,0.000894,0.000694,-0.000524,0.000199,0.001024,-0.000996,-0.000056,0.001027,0.000764,0.000793,-0.000985,0.000179,0.000968,0.000549,-0.000967,0.000655,-0.000677,-0.000977,0.000936,-0.000254,-0.000167,0.000703,0.000134,-0.000266,-0.000774,-0.000891,0.000514,0.000874,0.00071,0.000771,0.000837,-0.00025,0.00048,0.000178,-0.000902,0.00075,0.000911,0.000907,-0.000625,0.000592,0.000491,0.000866,0.000511,-0.000084,0.000799,0.000597,0.000879,0.000869,0.000822,0.000618,-0.00007,-0.000006,0.000857,0.000695,-0.000365,0.00055,0.000638,0.000077,-0.000568,0.00071,0.000839,0.000761,0.000202,0.000632,-0.00065,-0.000464,0.000665,0.000825,-0.000102,0.000763,0.0004,0.000587,-0.000623,0.00078,-0.000363,0.000494,0.000198,0.000797,0.000797,0.000726,0.00044,0.000572,0.00073,0.000789,0.000294,0.000721,0.000679,-0.000756,-0.000439,0.000544,0.000088,0.00082,0.000736,0.000641,0.000673,0.000458,0.000783,-0.000781,-0.000762,0.000649,0.000075,0.000591,-0.00016,0.000431,-0.000469,-0.00047,-0.000557,-0.00057,-0.000559,-0.000653,-0.000726,-0.00076,-0.00076,-0.000758,-0.000773,-0.000775,-0.00077,-0.000758,-0.000768,-0.000767,-0.00076,-0.000741,-0.00076,-0.00076,-0.00075,-0.000726,-0.000752,-0.000753,-0.000739,-0.000711,-0.000744,-0.000747,-0.00073,-0.000697,-0.000737,-0.00074,-0.00072,-0.000685,-0.00073,-0.000734,-0.000712,-0.000717,-0.00077,-0.000773,-0.000748,-0.000705,-0.000763,-0.000767,-0.00074,-0.000695,-0.000757,-0.00076,-0.000732,-0.000685,-0.000751,-0.000754,-0.000725,-0.000676,-0.000745,-0.000747,-0.000717,-0.000668,-0.000739,-0.000741,-0.000711,-0.00066,-0.000733,-0.000735,-0.000704,-0.000652,-0.000728,-0.000729,-0.000698,-0.000645,-0.000723,-0.000723,-0.000692,-0.000638,-0.000718,-0.000717,-0.000686,-0.000632,-0.000713,-0.000711,-0.000681,-0.000626,-0.000708,-0.000706,-0.000676,-0.00062,-0.000703,-0.0007,-0.00067,-0.000614,-0.000698,-0.000695,-0.000665,-0.000608,-0.000694,-0.000689,-0.000661,-0.000603,-0.000689,-0.000684,-0.000658,-0.000598,-0.000685,-0.000679,-0.00065,-0.000593,-0.00068,-0.000674,-0.000648,-0.00059,-0.000677,-0.000669,-0.000644,-0.000585,-0.000672,-0.000664,-0.00064,-0.000581,-0.000668,-0.000659,-0.000635,-0.000576,-0.000664,-0.000655,-0.000633,-0.000572,-0.00066,-0.00065,-0.00063,-0.000568,-0.000657,-0.000645,-0.000626,-0.000564,-0.000653,-0.000641,-0.000621,-0.00056,-0.000649,-0.000637,-0.000619,-0.000557,-0.000646,-0.000632,-0.000614,-0.000553,-0.000642,-0.000628,-0.000611,-0.00055,-0.000639,-0.000624,-0.000608,-0.000547,-0.000635,-0.00062,-0.000606,-0.000543,-0.000632,-0.000597,-0.000584,-0.000524,-0.000609,-0.000594,-0.000581,-0.000521,-0.000606,-0.00059,-0.000578,-0.000518,-0.000603,-0.000586,-0.000576,-0.000515,-0.0006,-0.000582,-0.000573,-0.000512,-0.000597,-0.000579,-0.000569,-0.000509,-0.000594,-0.000575,-0.000567,-0.000507,-0.000591,-0.000572,-0.000565,-0.000504,-0.000588,-0.000568,-0.000562,-0.000501,-0.000585,-0.000566,-0.00056,-0.000499,-0.000582,-0.000562,-0.000557,-0.000497,-0.00058,-0.000559,-0.000555,-0.000495,-0.000577,-0.000556,-0.000553,-0.000492,-0.000574,-0.000552,-0.000549,-0.000489,-0.000572,-0.000549,-0.000547,-0.000487,-0.000569,-0.000546,-0.000546,-0.000484,-0.000566,-0.000544,-0.000543,-0.000483,-0.000564,-0.000541,-0.00054,-0.000479,-0.000561,-0.000537,-0.000541,-0.000477,-0.000559,-0.000535,-0.000537,-0.000476,-0.000556,-0.000531,-0.000537,-0.000468,-0.000553,-0.000529,-0.000542,-0.000471,-0.000551,-0.000528,-0.000528,-0.000463,-0.000467,-0.00045,-0.000454,-0.00041,-0.000469,-0.000445,-0.000453,-0.000397,-0.000467,-0.000445,-0.000451,-0.000398,-0.000465,-0.000443,-0.000448,-0.000395,-0.000463,-0.00044,-0.000447,-0.000396,-0.000461,-0.000438,-0.000445,-0.000393,-0.000459,-0.000436,-0.000444,-0.000391,-0.000457,-0.000434,-0.000442,-0.000389,-0.000456,-0.000432,-0.00044,-0.000388,-0.000454,-0.00043,-0.000439,-0.000387,-0.000452,-0.000428,-0.000438,-0.000386,-0.00045,-0.000426,-0.000435,-0.000383,-0.000449,-0.000424,-0.000434,-0.000383,-0.000447,-0.000422,-0.00043,-0.00038,-0.000445,-0.000419,-0.000431,-0.00038,-0.000443,-0.000417,-0.000435,-0.000376,-0.000442,-0.000416,-0.000427,-0.000376,-0.00044,-0.000415,-0.000424,-0.000374,-0.000438,-0.000414,-0.000425,-0.000374,-0.000437,-0.000412,-0.000423,-0.000372,-0.000435,-0.00041,-0.000422,-0.000371,-0.000434,-0.000408,-0.000421,-0.000369,-0.000432,-0.000406,-0.00042,-0.000368,-0.00043,-0.000404,-0.000418,-0.000367,-0.000429,-0.000402,-0.000417,-0.000365,-0.000427,-0.000402,-0.000415,-0.000365,-0.000426,-0.000399,-0.000415,-0.000364,-0.000424,-0.000398,-0.000412,-0.000362,-0.000423,-0.000396,-0.000411,-0.000361,-0.000421,-0.000395,-0.00041,-0.000359,-0.00042,-0.000393,-0.000409,-0.000358,-0.000419,-0.000391,-0.000408,-0.000357,-0.000417,-0.00039,-0.000407,-0.000356,-0.000416,-0.000389,-0.000405,-0.000355,-0.000414,-0.000387,-0.000404,-0.000353,-0.000413,-0.000385,-0.000402,-0.000352,-0.000412,-0.000384,-0.000401,-0.000352,-0.00041,-0.000383,-0.000401,-0.00035,-0.000409,-0.000327,-0.000342,-0.000299,-0.00035,-0.000326,-0.000342,-0.000299,-0.000349,-0.000325,-0.00034,-0.000298,-0.000347,-0.000324,-0.000339,-0.000297,-0.000346,-0.000322,-0.00034,-0.000295,-0.000345,-0.000321,-0.000336,-0.000294,-0.000344,-0.00032,-0.000335,-0.000295,-0.000343,-0.00032,-0.000335,-0.000293,-0.000342,-0.000317,-0.000336,-0.000293,-0.000341,-0.000316,-0.000333,-0.000292,-0.00034,-0.000315,-0.000333,-0.000291,-0.000339,-0.000315,-0.000333,-0.00029,-0.000338,-0.000313,-0.000331,-0.000289,-0.000337,-0.000313,-0.00033,-0.000288,-0.000336,-0.000312,-0.000329,-0.000287,-0.000335,-0.000309,-0.000328,-0.000286,-0.000334,-0.000309,-0.000327,-0.000286,-0.000333,-0.000308,-0.000326,-0.000285,-0.000332,-0.000308,-0.000325,-0.000285,-0.000331,-0.000307,-0.000324,-0.000283,-0.00033,-0.000305,-0.000323,-0.000283,-0.000329,-0.000305,-0.000322,-0.000282,-0.000328,-0.000304,-0.000322,-0.000281,-0.000327,-0.000303,-0.000321,-0.00028,-0.000326,-0.000302,-0.00032,-0.00028,-0.000325,-0.000301,-0.00032,-0.000279,-0.000324,-0.000299,-0.000319,-0.000279,-0.000324,-0.000299,-0.000318,-0.000278,-0.000323,-0.000298,-0.000317,-0.000277,-0.000322,-0.000297,-0.000316,-0.000276,-0.000321,-0.000296,-0.000315,-0.000276,-0.00032,-0.000295,-0.000314,-0.000274,-0.000319,-0.000294,-0.000314,-0.000275,-0.000318,-0.000293,-0.000314,-0.000273,-0.000318,-0.000292,-0.000313,-0.000273,-0.000317,-0.000292,-0.000312,-0.000272,-0.000316,-0.000291,-0.000311,-0.000272,-0.000315,-0.00029,-0.000309,-0.000271,-0.000314,-0.000289,-0.000311,-0.00027,-0.000313,-0.000287,-0.00031,-0.00027,-0.000313,-0.000287,-0.000307,-0.000267,-0.000312,-0.000286,-0.000308,-0.000268,-0.000311,-0.000286,-0.000306,-0.000267,-0.00031,-0.000284,-0.000306,-0.000267,-0.000309,-0.000284,-0.000305,-0.000266,-0.000309,-0.000284,-0.000304,-0.000265,-0.000308,-0.000282,-0.000304,-0.000266,-0.000307,-0.000281,-0.000302,-0.000264,-0.000306,-0.000281,-0.000302,-0.000264,-0.000306,-0.00028,-0.000302,-0.000263,-0.000305,-0.000279,-0.0003,-0.000262,-0.000304,-0.000279,-0.0003,-0.000262,-0.000303,-0.000278,-0.000299,-0.000262,-0.000303,-0.000278,-0.000299,-0.000261,-0.000302,-0.000276,-0.000298,-0.000261,-0.000301,-0.000275,-0.000297,-0.00026,-0.0003,-0.000273,-0.000297,-0.000261,-0.0003,-0.000273,-0.000298,-0.000257,-0.000299,-0.000273,-0.000296,-0.000258,-0.000298,-0.000273,-0.000294,-0.000257,-0.000298,-0.000272,-0.000293,-0.000257,-0.000297,-0.000272,-0.000294,-0.000254,-0.000296,-0.00027,-0.000293,-0.000255,-0.000295,-0.000272,-0.000292,-0.000253,-0.000295,-0.000269,-0.000292,-0.000253,-0.000294,-0.000269,-0.000291,-0.000253,-0.000294,-0.000268,-0.00029,-0.000254,-0.000293,-0.000268,-0.00029,-0.000253,-0.000292,-0.000267,-0.000289,-0.00025,-0.000292,-0.000264,-0.000289,-0.000252,-0.000291,-0.000265,-0.000286,-0.000247,-0.00029,-0.000264,-0.000289,-0.000252,-0.00029,-0.000266,-0.000282,-0.000249,-0.000288,-0.000264,-0.000285,-0.000265,-0.000288,-0.000268,-0.000283,-0.00022,-0.000254,-0.000243,-0.000252,-0.000221,-0.000254,-0.000234,-0.000253,-0.000217,-0.000253,-0.00023,-0.000249,-0.000219,-0.000253,-0.000233,-0.000246,-0.000218,-0.000252,-0.00023,-0.000249,-0.000219,-0.000252,-0.000229,-0.00025,-0.000217,-0.000251,-0.00023,-0.000249,-0.000216,-0.000251,-0.000227,-0.000248,-0.000217,-0.00025,-0.000229,-0.000248,-0.000216,-0.00025,-0.000227,-0.000248,-0.000216,-0.000249,-0.000227,-0.000245,-0.000214,-0.000249,-0.000225,-0.000247,-0.000215,-0.000248,-0.000227,-0.000246,-0.000214,-0.000248,-0.000225,-0.000246,-0.000215,-0.000247,-0.000223,-0.000244,-0.000214,-0.000246,-0.000224,-0.000244,-0.000214,-0.000246,-0.000223,-0.000245,-0.000212,-0.000246,-0.000223,-0.000244,-0.000213,-0.000245,-0.000221,-0.000243,-0.000212,-0.000244,-0.000221,-0.000243,-0.000213,-0.000244,-0.000222,-0.000242,-0.000211,-0.000244,-0.000221,-0.000241,-0.000209,-0.000243,-0.000222,-0.000241,-0.00021,-0.000243,-0.00022,-0.00024,-0.000211,-0.000242,-0.00022,-0.00024,-0.000209,-0.000242,-0.000218,-0.000241,-0.00021,-0.000241,-0.000218,-0.000239,-0.000209,-0.000241,-0.000218,-0.000238,-0.000207,-0.00024,-0.000217,-0.000238,-0.000207,-0.00024,-0.000215,-0.000239,-0.000206,-0.000239,-0.000217,-0.000235,-0.000206,-0.000239,-0.000215,-0.000238,-0.000207,-0.000238,-0.000216,-0.000236,-0.000206,-0.000238,-0.000215,-0.000236,-0.000206,-0.000237,-0.000215,-0.000236,-0.000206,-0.000237,-0.000215,-0.000235,-0.000205,-0.000237,-0.000215,-0.000235,-0.000205,-0.000236,-0.000214,-0.000234,-0.000203,-0.000236,-0.000213,-0.000234,-0.000203,-0.000235,-0.000213,-0.000234,-0.000203,-0.000235,-0.000213,-0.000233,-0.000203,-0.000234,-0.000212,-0.000233,-0.000204,-0.000234,-0.000212,-0.000232,-0.000203,-0.000233,-0.000212,-0.000232,-0.000202,-0.000233,-0.00021,-0.000232,-0.000201,-0.000233,-0.000212,-0.000231,-0.000204,-0.000232,-0.00021,-0.00023,-0.000201,-0.000232,-0.000209,-0.000231,-0.000202,-0.000231,-0.000211,-0.00023,-0.000201,-0.000231,-0.000209,-0.00023,-0.000201,-0.000231,-0.000208,-0.000229,-0.0002,-0.00023,-0.000208,-0.000229,-0.0002,-0.00023,-0.000208,-0.000228,-0.0002,-0.000229,-0.000207,-0.000228,-0.0002,-0.000229,-0.000206,-0.000227,-0.0002,-0.000229,-0.000206,-0.000228,-0.000198,-0.000228,-0.000205,-0.000227,-0.000199,-0.000228,-0.000205,-0.000227,-0.000199,-0.000227,-0.000205,-0.000226,-0.000198,-0.000227,-0.000205,-0.000226,-0.000197,-0.000227,-0.000201,-0.000226,-0.000198,-0.000226,-0.000205,-0.000225,-0.000196,-0.000226,-0.000203,-0.000224,-0.000196,-0.000225,-0.000203,-0.000225,-0.000196,-0.000225,-0.000202,-0.000224,-0.000195,-0.000225,-0.000203,-0.000224,-0.000195,-0.000224,-0.000201,-0.000223,-0.000195,-0.000224,-0.000202,-0.000223,-0.000195,-0.000223,-0.00019,-0.000209,-0.000183,-0.00021,-0.000189,-0.000209,-0.000182,-0.000209,-0.000188,-0.000209,-0.000182,-0.000209,-0.000188,-0.000208,-0.000182,-0.000209,-0.000187,-0.000208,-0.000182,-0.000208,-0.000188,-0.000207,-0.000181,-0.000208,-0.000188,-0.000207,-0.000181,-0.000208,-0.000186,-0.000207,-0.00018,-0.000207,-0.000187,-0.000207,-0.000181,-0.000207,-0.000185,-0.000206,-0.000181,-0.000207,-0.000185,-0.000206,-0.000179,-0.000206,-0.000186,-0.000205,-0.00018,-0.000206,-0.000185,-0.000205,-0.000179,-0.000206,-0.000185,-0.000205,-0.000178,-0.000205,-0.000185,-0.000204,-0.000179,-0.000205,-0.000184,-0.000204,-0.000178,-0.000205,-0.000183,-0.000204,-0.000179,-0.000204,-0.000184,-0.000204,-0.000177,-0.000204,-0.000183,-0.000203,-0.000177,-0.000204,-0.000183,-0.000203,-0.000177,-0.000203,-0.000183,-0.000202,-0.000177,-0.000203,-0.000183,-0.000202,-0.000179,-0.000203,-0.000182,-0.000202,-0.000176,-0.000202,-0.000181,-0.000202,-0.000177,-0.000202,-0.000184,-0.000201,-0.000176,-0.000202,-0.00018,-0.000201,-0.000176,-0.000201,-0.000181,-0.0002,-0.000175,-0.000201,-0.000181,-0.000199,-0.000174,-0.000201,-0.000179,-0.0002,-0.000174,-0.000201,-0.000181,-0.0002,-0.000175,-0.0002,-0.000181,-0.000199,-0.000174,-0.0002,-0.000181,-0.000198,-0.000173,-0.0002,-0.000178,-0.000199,-0.000174,-0.000199,-0.000179,-0.000198,-0.000174,-0.000199,-0.000181,-0.000198,-0.000174,-0.000199,-0.000179,-0.000198,-0.000173,-0.000198,-0.000177,-0.000198,-0.000174,-0.000198,-0.000176,-0.000198,-0.000173,-0.000198,-0.000176,-0.000197,-0.000173,-0.000198,-0.000176,-0.000197,-0.000174,-0.000197,-0.000176,-0.000196,-0.000172,-0.000197,-0.000176,-0.000197,-0.000171,-0.000197,-0.000176,-0.000196,-0.000168,-0.000196,-0.000182,-0.000196,-0.000171,-0.000196,-0.000174,-0.000196,-0.000173,-0.000196,-0.000176,-0.000191,-0.000172,-0.000196,-0.000171,-0.000194,-0.000171,-0.000195,-0.000176,-0.000195,-0.000169,-0.000195,-0.000174,-0.000194,-0.000166,-0.000195,-0.000174,-0.000194,-0.000168,-0.000194,-0.00017,-0.000194,-0.000169,-0.000194,-0.000174,-0.000193,-0.000169,-0.000194,-0.000174,-0.000193,-0.000169,-0.000194,-0.000173,-0.000192,-0.000168,-0.000193,-0.000175,-0.000192,-0.000167,-0.000193,-0.000173,-0.000192,-0.000167,-0.000193,-0.000171,-0.000191,-0.000167,-0.000192,-0.000173,-0.000192,-0.000171,-0.000192,-0.000172,-0.000191,-0.000167,-0.000192,-0.000171,-0.000191,-0.000168,-0.000192,-0.000171,-0.000191,-0.000167,-0.000191,-0.000171,-0.000191,-0.000167,-0.000191,-0.000171,-0.000191,-0.000166,-0.000191,-0.00017,-0.00019,-0.000167,-0.000191,-0.000171,-0.00019,-0.000166,-0.00019,-0.00017,-0.00019,-0.000165,-0.00019,-0.00017,-0.00019,-0.000166,-0.00019,-0.00015,-0.000167,-0.000146,-0.000168,-0.000151,-0.000167,-0.000146,-0.000167,-0.00015,-0.000167,-0.000148,-0.000167,-0.00015,-0.000167,-0.000147,-0.000167,-0.000149,-0.000167,-0.000147,-0.000167,-0.000149,-0.000166,-0.000146,-0.000167,-0.000149,-0.000166,-0.000144,-0.000166,-0.000148,-0.000166,-0.000146,-0.000166,-0.000148,-0.000165,-0.000145,-0.000166,-0.000148,-0.000166,-0.000146,-0.000166,-0.000149,-0.000165,-0.000145,-0.000165,-0.000145,-0.000165,-0.000145,-0.000165,-0.000148,-0.000165,-0.000145,-0.000165,-0.000145,-0.000165,-0.000144,-0.000165,-0.000148,-0.000164,-0.000145,-0.000165,-0.000147,-0.000164,-0.000144,-0.000164,-0.000147,-0.000164,-0.000145,-0.000164,-0.000148,-0.000164,-0.000143,-0.000164,-0.000147,-0.000163,-0.000144,-0.000164,-0.000146,-0.000163,-0.000144,-0.000163,-0.000145,-0.000163,-0.000142,-0.000163,-0.000148,-0.000163,-0.000142,-0.000163,-0.000144,-0.000163,-0.00014,-0.000163,-0.000145,-0.000162,-0.000142,-0.000163,-0.000144,-0.000162,-0.000142,-0.000162,-0.000145,-0.000162,-0.000141,-0.000162,-0.000145,-0.000162,-0.000142,-0.000162,-0.000144,-0.000162,-0.000142,-0.000162,-0.000145,-0.000162,-0.000143,-0.000162,-0.000144,-0.000161,-0.000141,-0.000161,-0.000144,-0.000161,-0.000143,-0.000161,-0.000144,-0.000161,-0.000141,-0.000161,-0.000143,-0.000161,-0.000142,-0.000161,-0.000143,-0.000161,-0.00014,-0.000161,-0.000142,-0.00016,-0.000141,-0.00016,-0.000143,-0.00016,-0.000141,-0.00016,-0.000143,-0.00016,-0.00014,-0.00016,-0.000145,-0.000159,-0.000141,-0.00016,-0.000143,-0.000159,-0.000139,-0.00016,-0.000143,-0.000159,-0.000139,-0.000159,-0.000141,-0.000159,-0.000139,-0.000159,-0.000143,-0.000159,-0.000139,-0.000159,-0.000141,-0.000159,-0.00014,-0.000159,-0.00014,-0.000158,-0.000138,-0.000159,-0.000141,-0.000158,-0.000138,-0.000158,-0.000143,-0.000158,-0.000139,-0.000158,-0.000141,-0.000158,-0.000137,-0.000158,-0.000142,-0.000158,-0.000138,-0.000158,-0.000141,-0.000157,-0.000138,-0.000158,-0.00014,-0.000157,-0.000138,-0.000157,-0.000139,-0.000157,-0.000138,-0.000157,-0.000141,-0.000157,-0.000139,-0.000157,-0.000139,-0.000156,-0.000139,-0.000157,-0.000138,-0.000157,-0.000137,-0.000157,-0.000138,-0.000156,-0.000137,-0.000156,-0.000139,-0.000156,-0.000138,-0.000156,-0.000139,-0.000156,-0.000137,-0.000156,-0.000139,-0.000156,-0.000138,-0.000156,-0.000139,-0.000155,-0.000136,-0.000156,-0.000138,-0.000156,-0.000136,-0.000155,-0.000139,-0.000155,-0.000137,-0.000155,-0.000139,-0.000155,-0.000136,-0.000155,-0.000138,-0.000155,-0.000138,-0.000155,-0.000139,-0.000155,-0.000136,-0.000155,-0.000138,-0.000155,-0.000137,-0.000155,-0.000137,-0.000154,-0.000136,-0.000154,-0.000137,-0.000154,-0.000135,-0.000154,-0.000137,-0.000154,-0.000135,-0.000154,-0.000137,-0.000154,-0.000134,-0.000154,-0.000136,-0.000154,-0.000135,-0.000154,-0.000137,-0.000154,-0.000136,-0.000154,-0.000136,-0.000153,-0.000135,-0.000153,-0.000137,-0.000153,-0.000135,-0.000153,-0.000136,-0.000153,-0.000134,-0.000153,-0.000136,-0.000153,-0.000134,-0.000153,-0.000137,-0.000153,-0.000133,-0.000153,-0.000136,-0.000153,-0.000134,-0.000153,-0.000135,-0.000152,-0.000133,-0.000152,-0.000135,-0.000152,-0.000134,-0.000152,-0.000134,-0.000152,-0.000134,-0.000152,-0.000135,-0.000152,-0.000134,-0.000152,-0.000134,-0.000152,-0.000134,-0.000152,-0.000135,-0.000151,-0.000131,-0.000151,-0.000134,-0.000151,-0.000134,-0.000151,-0.000136,-0.000151,-0.000134,-0.000151,-0.000136,-0.000151,-0.000134,-0.000151,-0.000133,-0.000151,-0.000133,-0.000151,-0.000134,-0.000151,-0.000133,-0.000151,-0.000133,-0.00015,-0.000132,-0.00015,-0.000132,-0.00015,-0.000134,-0.00015,-0.000125,-0.000149,-0.000135,-0.00015,-0.000131,-0.00015,-0.000135,-0.00015,-0.000132,-0.00015,-0.000132,-0.00015,-0.000133,-0.00015,-0.000133,-0.00015,-0.000131,-0.000149,-0.000132,-0.000149,-0.000134,-0.000149,-0.000131,-0.000149,-0.000133,-0.000149,-0.000131,-0.000149,-0.000135,-0.000149,-0.000133,-0.000149,-0.000133,-0.000149,-0.00013,-0.000149,-0.000131,-0.000149,-0.000131,-0.000149,-0.000131,-0.000148,-0.00013,-0.000148,-0.000133,-0.000148,-0.00013,-0.000148,-0.000132,-0.000148,-0.000129,-0.000148,-0.000132,-0.000148,-0.00013,-0.000148,-0.000131,-0.000148,-0.00013,-0.000148,-0.000131,-0.000148,-0.000131,-0.000148,-0.000123,-0.000139,-0.000124,-0.000139,-0.000125,-0.000139,-0.000123,-0.000139,-0.000123,-0.000139,-0.000122,-0.000138,-0.00012,-0.000138,-0.000123,-0.000138,-0.000124,-0.000138,-0.000123,-0.000138,-0.000123,-0.000138,-0.000122,-0.000138,-0.000123,-0.000138,-0.000121,-0.000138,-0.000123,-0.000138,-0.000122,-0.000138,-0.000122,-0.000137,-0.000123,-0.000138,-0.000122,-0.000137,-0.000121,-0.000137,-0.000122,-0.000137,-0.000121,-0.000137,-0.000121,-0.000137,-0.000121,-0.000137,-0.000122,-0.000137,-0.000122,-0.000137,-0.000123,-0.000137,-0.000121,-0.000137,-0.000121,-0.000137,-0.000121,-0.000137,-0.000121,-0.000137,-0.00012,-0.000137,-0.000122,-0.000136,-0.000121,-0.000136,-0.000121,-0.000136,-0.00012,-0.000136,-0.00012,-0.000136,-0.00012,-0.000136,-0.000121,-0.000136,-0.000119,-0.000136,-0.00012,-0.000136,-0.00012,-0.000136,-0.000121,-0.000136,-0.00012,-0.000136,-0.000121,-0.000136,-0.00012,-0.000136,-0.000121,-0.000136,-0.000119,-0.000136,-0.00012,-0.000135,-0.00012,-0.000135,-0.00012,-0.000135,-0.00012,-0.000135,-0.000119,-0.000135,-0.000119,-0.000135,-0.000119,-0.000135,-0.00012,-0.000135,-0.00012,-0.000135,-0.00012,-0.000135,-0.000119,-0.000135,-0.00012,-0.000135,-0.000119,-0.000135,-0.000118,-0.000135,-0.00012,-0.000134,-0.000119,-0.000134,-0.00012,-0.000134,-0.000119,-0.000134,-0.000119,-0.000134,-0.000119,-0.000134,-0.000119,-0.000134,-0.000119,-0.000134,-0.000118,-0.000134,-0.000118,-0.000134,-0.000119,-0.000134,-0.000117,-0.000134,-0.000118,-0.000134,-0.000118,-0.000134,-0.000117,-0.000134,-0.000118,-0.000133,-0.000118,-0.000133,-0.000119,-0.000133,-0.000118,-0.000133,-0.000118,-0.000133,-0.000118,-0.000133,-0.000119,-0.000133,-0.000117,-0.000133,-0.000115,-0.000133,-0.000111,-0.000133,-0.000115],"imag":[0,0.123894,0.15737,0.210952,-0.07615,-0.145613,-0.004471,-0.011613,0.068694,0.033905,0.119128,-0.001508,-0.005879,0.004987,-0.012356,-0.002032,0.002838,0.00564,0.016947,0.003254,0.012119,0.001022,0.001041,-0.006764,0.006971,0.006519,0.00636,-0.005381,0.001966,0.003007,0.000692,-0.003329,-0.003718,0.003545,0.00201,-0.000368,-0.002096,0.001772,0.002863,0.000002,-0.002596,0.002207,0.002314,-0.001802,-0.0009,0.000999,0.002079,0.001643,-0.00187,0.001103,0.000801,0.00173,-0.000759,0.001411,-0.000436,0.001145,-0.000783,0.000123,-0.000812,0.000273,-0.000854,0.000925,-0.000936,-0.001076,0.000695,0.001443,0.001081,0.001177,-0.000836,-0.000766,-0.000941,0.001357,0.000295,0.000319,0.000193,-0.000853,-0.000977,0.001197,-0.00105,-0.001184,-0.000282,0.001258,0.001128,-0.000743,-0.001203,0.000408,-0.000523,-0.000786,-0.000708,-0.000819,-0.000563,-0.001193,0.000575,-0.000254,-0.000883,-0.000393,0.00015,0.000278,-0.000755,-0.001036,0.000505,0.000622,0.000572,-0.000796,-0.000911,0.001027,0.000188,0.000287,0.00103,-0.000007,-0.000679,-0.000637,-0.000238,0.000992,0.000265,-0.000835,0.000238,0.000743,0.000718,0.00011,-0.000285,0.000941,-0.000956,0.000664,-0.000953,0.000921,0.00056,-0.000334,0.000796,0.000358,-0.000616,-0.000532,0.000413,0.000896,0.000792,-0.000906,0.000177,-0.000526,0.000062,-0.000074,-0.000657,-0.000682,0.000754,0.000233,-0.000733,-0.000887,-0.000387,-0.000653,-0.000071,0.000132,-0.000301,-0.000616,-0.000867,-0.000867,-0.000111,-0.000509,-0.000777,-0.000656,0.000567,-0.000847,-0.00063,-0.000458,-0.000078,0.000355,0.000813,-0.000546,-0.00052,-0.000688,-0.000492,-0.000013,-0.000816,0.000302,0.000713,-0.000567,0.000523,0.000223,0.000722,-0.000637,-0.000779,-0.000085,0.000069,-0.000329,-0.000663,-0.00055,-0.000304,0.000003,-0.00073,0.00031,-0.000389,-0.000343,-0.000701,-0.000621,-0.000819,0.000044,-0.00036,0.000507,0.00046,0.000671,0.00021,-0.000212,-0.000265,-0.000476,-0.000799,-0.000541,-0.000783,-0.00067,-0.000642,-0.000639,-0.000562,-0.000546,-0.000555,-0.000437,-0.000294,-0.000183,-0.000175,-0.000178,-0.000076,0.00001,-0.000071,-0.000143,-0.000044,0.000041,-0.000093,-0.000185,-0.000064,0.000037,-0.00012,-0.000218,-0.000077,0.000038,-0.00014,-0.000242,-0.000086,0.00004,-0.000155,-0.00026,-0.000093,0.000043,-0.000168,-0.000275,-0.000097,0.000048,-0.000178,-0.000304,-0.000106,0.000056,-0.000197,-0.000314,-0.000108,0.000061,-0.000204,-0.000322,-0.000109,0.000067,-0.000211,-0.000329,-0.00011,0.000072,-0.000214,-0.000334,-0.00011,0.000077,-0.000218,-0.000338,-0.00011,0.000082,-0.000221,-0.000341,-0.000109,0.000087,-0.000224,-0.000344,-0.000108,0.000092,-0.000225,-0.000346,-0.000107,0.000096,-0.000226,-0.000348,-0.000106,0.000101,-0.000227,-0.000349,-0.000105,0.000105,-0.000228,-0.000349,-0.000103,0.000109,-0.000227,-0.00035,-0.000103,0.000113,-0.000228,-0.00035,-0.000101,0.000116,-0.000228,-0.000351,-0.000101,0.00012,-0.000227,-0.00035,-0.000098,0.000123,-0.00022,-0.00035,-0.000097,0.000126,-0.00023,-0.000349,-0.000097,0.00013,-0.000224,-0.000346,-0.000093,0.000131,-0.000222,-0.000347,-0.000092,0.000135,-0.00022,-0.000345,-0.000091,0.000137,-0.000221,-0.000345,-0.00009,0.00014,-0.000214,-0.000344,-0.00009,0.000143,-0.000211,-0.000343,-0.000086,0.000145,-0.000211,-0.000341,-0.000085,0.000146,-0.000213,-0.00034,-0.000084,0.000148,-0.000208,-0.000338,-0.000083,0.00015,-0.000209,-0.000337,-0.000081,0.000152,-0.000207,-0.000336,-0.00008,0.000154,-0.000206,-0.000334,-0.000079,0.000155,-0.000202,-0.000334,-0.000078,0.000153,-0.000194,-0.000322,-0.000074,0.000154,-0.000194,-0.00032,-0.000073,0.000155,-0.000191,-0.000319,-0.000072,0.000157,-0.000188,-0.000318,-0.00007,0.00016,-0.000185,-0.000316,-0.00007,0.000159,-0.000188,-0.000316,-0.000068,0.00016,-0.000184,-0.000313,-0.000068,0.00016,-0.000182,-0.000312,-0.000067,0.000163,-0.00018,-0.000311,-0.000065,0.000162,-0.000178,-0.00031,-0.000065,0.000164,-0.000176,-0.000307,-0.000063,0.000165,-0.000175,-0.000305,-0.000062,0.000166,-0.000173,-0.000304,-0.000061,0.000167,-0.000173,-0.000303,-0.000059,0.000168,-0.000171,-0.000302,-0.00006,0.000168,-0.000168,-0.000302,-0.00006,0.000168,-0.000167,-0.000297,-0.00006,0.000166,-0.000169,-0.000299,-0.000058,0.00017,-0.000157,-0.000297,-0.000057,0.000168,-0.00016,-0.000294,-0.000054,0.000172,-0.00015,-0.000303,-0.00006,0.000171,-0.00012,-0.000293,-0.00006,0.000166,-0.000164,-0.000301,-0.000074,0.000144,-0.000131,-0.000233,-0.000046,0.000154,-0.000127,-0.000251,-0.000044,0.000148,-0.000126,-0.000245,-0.000042,0.000148,-0.000128,-0.000246,-0.000043,0.00015,-0.000126,-0.000241,-0.000043,0.000149,-0.000125,-0.000242,-0.000043,0.000148,-0.000122,-0.000242,-0.000042,0.000149,-0.000123,-0.000241,-0.000041,0.00015,-0.000123,-0.000239,-0.000039,0.000149,-0.000119,-0.000238,-0.000039,0.000149,-0.000117,-0.000236,-0.00004,0.00015,-0.00012,-0.000237,-0.000038,0.000151,-0.000115,-0.000234,-0.000038,0.00015,-0.000123,-0.000235,-0.000039,0.000154,-0.000115,-0.000233,-0.000036,0.000153,-0.00009,-0.000235,-0.000039,0.000152,-0.000117,-0.000233,-0.000038,0.000151,-0.000119,-0.000232,-0.000039,0.000148,-0.000111,-0.00023,-0.000037,0.000149,-0.000111,-0.000229,-0.000037,0.00015,-0.00011,-0.000228,-0.000036,0.000149,-0.000107,-0.000227,-0.000034,0.00015,-0.000105,-0.000227,-0.000035,0.000152,-0.000105,-0.000225,-0.000033,0.000151,-0.000104,-0.000225,-0.000034,0.000148,-0.000104,-0.000223,-0.000033,0.000151,-0.000099,-0.000222,-0.000033,0.00015,-0.000104,-0.000222,-0.000032,0.000151,-0.0001,-0.000221,-0.000032,0.000149,-0.000101,-0.000221,-0.000032,0.000151,-0.000098,-0.00022,-0.000032,0.000151,-0.000098,-0.000219,-0.000032,0.000151,-0.000095,-0.000218,-0.000031,0.00015,-0.000096,-0.000216,-0.00003,0.000149,-0.000096,-0.000216,-0.00003,0.00015,-0.000096,-0.000216,-0.00003,0.00015,-0.000096,-0.000214,-0.00003,0.000149,-0.00009,-0.000214,-0.00003,0.000128,-0.00008,-0.000183,-0.000025,0.000128,-0.000076,-0.000182,-0.000025,0.000128,-0.000078,-0.000181,-0.000025,0.000128,-0.000075,-0.00018,-0.000024,0.000128,-0.000067,-0.000181,-0.000025,0.000127,-0.000079,-0.000181,-0.000025,0.000129,-0.000078,-0.000177,-0.000024,0.000125,-0.000076,-0.000178,-0.000023,0.000129,-0.000067,-0.000177,-0.000023,0.000129,-0.000074,-0.000176,-0.000023,0.000128,-0.000072,-0.000175,-0.000024,0.000126,-0.000066,-0.000176,-0.000021,0.000127,-0.00007,-0.000176,-0.000022,0.000126,-0.000069,-0.000175,-0.000021,0.000127,-0.00007,-0.000175,-0.000022,0.00013,-0.000068,-0.000174,-0.000022,0.000128,-0.000067,-0.000172,-0.00002,0.000126,-0.000068,-0.000172,-0.000021,0.000126,-0.000067,-0.000171,-0.000021,0.000125,-0.000068,-0.000171,-0.000021,0.000127,-0.000067,-0.00017,-0.00002,0.000125,-0.000069,-0.00017,-0.00002,0.000126,-0.000065,-0.00017,-0.000021,0.000126,-0.000066,-0.000169,-0.000019,0.000126,-0.000063,-0.000167,-0.000019,0.000124,-0.000061,-0.000168,-0.00002,0.000126,-0.000062,-0.000165,-0.000019,0.000125,-0.000062,-0.000166,-0.000019,0.000126,-0.000063,-0.000166,-0.000018,0.000125,-0.000059,-0.000166,-0.000019,0.000125,-0.00006,-0.000164,-0.000018,0.000125,-0.000061,-0.000165,-0.000019,0.000126,-0.00006,-0.000163,-0.000017,0.000126,-0.000056,-0.000164,-0.000017,0.000125,-0.000055,-0.000162,-0.000018,0.000124,-0.000055,-0.000161,-0.000017,0.000123,-0.000057,-0.00016,-0.000017,0.000124,-0.000059,-0.00016,-0.000017,0.000123,-0.000046,-0.000161,-0.000016,0.000127,-0.000049,-0.000159,-0.000016,0.000124,-0.000058,-0.000162,-0.000016,0.000124,-0.000051,-0.000159,-0.000016,0.000122,-0.000055,-0.000158,-0.000017,0.000125,-0.000053,-0.000157,-0.000016,0.000123,-0.000052,-0.000157,-0.000016,0.000122,-0.000055,-0.000157,-0.000017,0.000123,-0.00005,-0.000155,-0.000015,0.000125,-0.000053,-0.000157,-0.000016,0.000123,-0.000049,-0.000156,-0.000014,0.000123,-0.000049,-0.000155,-0.000016,0.000124,-0.000054,-0.000155,-0.000015,0.000121,-0.000049,-0.000155,-0.000015,0.000122,-0.00005,-0.000153,-0.000014,0.00012,-0.000048,-0.000154,-0.000014,0.000122,-0.000045,-0.000151,-0.000013,0.000123,-0.000048,-0.000152,-0.000015,0.000125,-0.000045,-0.000148,-0.000013,0.000124,-0.000035,-0.000154,-0.000015,0.000123,-0.000042,-0.00015,-0.000014,0.000121,-0.000049,-0.00015,-0.000013,0.000122,-0.000049,-0.00015,-0.000013,0.00012,-0.00004,-0.000153,-0.000014,0.000122,-0.000043,-0.000151,-0.000015,0.000116,-0.000048,-0.000152,-0.000014,0.00012,-0.000043,-0.00015,-0.000015,0.00012,-0.000045,-0.00015,-0.000012,0.00012,-0.000044,-0.000147,-0.000012,0.000119,-0.00004,-0.000148,-0.00001,0.00012,-0.000042,-0.000151,-0.000014,0.000124,-0.000038,-0.000146,-0.000011,0.000119,-0.000055,-0.000154,-0.000015,0.000121,-0.000025,-0.000144,-0.000014,0.000115,-0.000067,-0.000148,-0.000024,0.000118,-0.000045,-0.000116,-0.000014,0.000107,-0.000052,-0.000129,-0.000015,0.000076,-0.000038,-0.000126,-0.000005,0.0001,-0.000023,-0.000131,-0.000013,0.000106,-0.000046,-0.000126,-0.000013,0.000099,-0.000057,-0.000128,-0.000008,0.000105,-0.000042,-0.000125,-0.000007,0.000104,-0.000028,-0.000127,-0.00001,0.000102,-0.000033,-0.000129,-0.000008,0.000106,-0.000033,-0.000126,-0.000011,0.000102,-0.000031,-0.000125,-0.000012,0.000103,-0.000025,-0.000125,-0.000011,0.000103,-0.000042,-0.000128,-0.000011,0.000105,-0.000031,-0.000124,-0.000009,0.000101,-0.000031,-0.000125,-0.00001,0.000104,-0.000029,-0.000123,-0.000009,0.000107,-0.00004,-0.000123,-0.00001,0.000104,-0.000032,-0.000123,-0.00001,0.000103,-0.000026,-0.000124,-0.000008,0.000103,-0.000031,-0.000122,-0.00001,0.000105,-0.000034,-0.000122,-0.00001,0.000105,-0.00003,-0.00012,-0.00001,0.000102,-0.000033,-0.000122,-0.000009,0.000102,-0.000031,-0.000125,-0.000009,0.0001,-0.000034,-0.000122,-0.00001,0.000102,-0.000035,-0.00012,-0.000008,0.000102,-0.000027,-0.000122,-0.000009,0.000104,-0.000022,-0.000119,-0.00001,0.000102,-0.000031,-0.00012,-0.000007,0.000102,-0.000033,-0.000122,-0.00001,0.000104,-0.000032,-0.000122,-0.000009,0.000106,-0.000022,-0.000122,-0.000009,0.000101,-0.000047,-0.000121,-0.000011,0.000103,-0.000023,-0.000119,-0.000007,0.0001,-0.000034,-0.000119,-0.000009,0.000102,-0.000028,-0.000119,-0.000008,0.000101,-0.000029,-0.000118,-0.000008,0.000099,-0.000028,-0.000118,-0.000009,0.000099,-0.000028,-0.000117,-0.000008,0.000101,-0.000027,-0.000121,-0.000009,0.000101,-0.00003,-0.000119,-0.000007,0.000101,-0.000027,-0.000118,-0.000009,0.000099,-0.000025,-0.000118,-0.000008,0.0001,-0.000027,-0.000116,-0.000009,0.0001,-0.00003,-0.000116,-0.000009,0.000097,-0.000027,-0.000116,-0.000007,0.000101,-0.000024,-0.000117,-0.000008,0.000097,-0.000025,-0.000111,-0.000009,0.000098,-0.00003,-0.000115,-0.000009,0.0001,-0.000023,-0.000114,-0.000006,0.000096,-0.000024,-0.000114,-0.000007,0.000099,-0.000023,-0.000114,-0.000007,0.0001,-0.000028,-0.000114,-0.000007,0.000098,-0.000022,-0.000113,-0.000007,0.000098,-0.000023,-0.000112,-0.000008,0.000098,-0.000025,-0.000112,-0.000007,0.000099,-0.000025,-0.000112,-0.000006,0.000098,-0.000019,-0.000114,-0.000007,0.0001,-0.000019,-0.000112,-0.000007,0.000099,-0.00002,-0.00011,-0.000006,0.000098,-0.000024,-0.000111,-0.000007,0.000097,-0.000021,-0.000112,-0.000005,0.000104,-0.000019,-0.00011,-0.000007,0.000095,-0.000022,-0.000112,-0.000008,0.000099,-0.000023,-0.000112,-0.000008,0.000097,-0.000016,-0.00011,-0.000007,0.000099,-0.000022,-0.000111,-0.000005,0.000097,-0.00002,-0.000111,-0.000005,0.000098,-0.000023,-0.00011,-0.000006,0.000097,-0.000021,-0.00011,-0.000006,0.00009,-0.000019,-0.000103,-0.000005,0.000091,-0.000018,-0.000104,-0.000005,0.000093,-0.000014,-0.000102,-0.000006,0.000091,-0.00002,-0.000103,-0.000005,0.000092,-0.000019,-0.000102,-0.000007,0.000091,-0.000023,-0.000103,-0.000005,0.000089,-0.000019,-0.000102,-0.000006,0.000092,-0.000017,-0.000103,-0.000004,0.00009,-0.000016,-0.0001,-0.000005,0.000092,-0.000016,-0.0001,-0.000006,0.000092,-0.000013,-0.000103,-0.000005,0.00009,-0.000018,-0.000101,-0.000005,0.00009,-0.000021,-0.000102,-0.000007,0.000091,-0.000015,-0.000102,-0.000005,0.000088,-0.000019,-0.0001,-0.000004,0.000091,-0.000019,-0.000102,-0.000005,0.000091,-0.000016,-0.0001,-0.000005,0.000088,-0.000015,-0.000102,-0.000007,0.00009,-0.00002,-0.000101,-0.000007,0.000089,-0.00002,-0.0001,-0.000004,0.000088,-0.000022,-0.0001,-0.000005,0.000088,-0.00002,-0.000096,-0.000005,0.00009,-0.000012,-0.0001,-0.000006,0.00009,-0.000008,-0.000098,-0.000005,0.000083,-0.000024,-0.000099,-0.000006,0.000092,-0.000017,-0.000099,-0.000007,0.000089,-0.000021,-0.000099,-0.000005,0.000087,-0.000029,-0.0001,-0.000005,0.00009,-0.000014,-0.0001,-0.000006,0.000086,-0.000018,-0.000098,-0.000006,0.000086,-0.000019,-0.000099,-0.000005,0.000085,-0.000024,-0.0001,-0.000005,0.00009,-0.000014,-0.000098,-0.000006,0.000087,-0.000017,-0.000098,-0.000005,0.000084,-0.000015,-0.000097,-0.000004,0.000087,-0.000012,-0.000097,-0.000006,0.000089,-0.000015,-0.000096,-0.000003,0.00009,-0.000009,-0.000097,-0.000004,0.000089,-0.00002,-0.000095,-0.000003,0.00009,-0.000012,-0.000093,-0.000003,0.000089,-0.000016,-0.000097,-0.000005,0.000089,-0.000009,-0.000098,-0.000005,0.000088,-0.000014,-0.000102,-0.000002,0.000074,-0.000012,-0.000096,0.000012,0.000091,-0.000007,-0.000092,-0.000003,0.000086,-0.000043,-0.000094,0,0.000095,-0.00002,-0.000094,-0.000005,0.000084,-0.000005,-0.000098,0,0.000089,-0.000019,-0.000101,-0.000006,0.000087,-0.000012,-0.000098,-0.000005,0.000095,-0.000016,-0.000096,-0.000007,0.000085,-0.000019,-0.000096,-0.000005,0.000086,-0.000014,-0.000094,-0.000004,0.000086,-0.000024,-0.000096,-0.000003,0.000082,-0.000017,-0.000096,-0.000003,0.000086,-0.000023,-0.000096,-0.000004,0.000088,-0.000026,-0.000097,-0.000003,0.000084,0,-0.000087,-0.000007,0.000085,-0.000016,-0.000095,-0.000002,0.000088,-0.000018,-0.000093,-0.000004,0.000086,-0.00001,-0.000093,-0.000003,0.000087,-0.000012,-0.000094,-0.000004,0.000086,-0.000012,-0.000094,-0.000005,0.000087,-0.000013,-0.000093,-0.000005,0.000085,-0.000017,-0.000093,-0.000005,0.000085,-0.000013,-0.000094,-0.000002,0.000085,-0.000011,-0.000093,-0.000005,0.000076,-0.00001,-0.000082,-0.000003,0.000073,-0.000013,-0.000082,-0.000002,0.000075,-0.00001,-0.000078,-0.000005,0.000074,-0.000008,-0.000079,-0.000002,0.000075,-0.000007,-0.000079,-0.000003,0.000075,-0.000007,-0.000079,-0.000001,0.000074,-0.00001,-0.000084,-0.000003,0.000075,-0.00001,-0.00008,-0.000001,0.000075,-0.000016,-0.00008,-0.000001,0.000075,-0.000007,-0.000078,-0.000004,0.000073,-0.000007,-0.000079,-0.000002,0.000079,-0.000009,-0.000079,-0.000001,0.000072,-0.00001,-0.000079,-0.000002,0.000078,-0.00001,-0.00008,-0.000002,0.000073,-0.000011,-0.000078,-0.000001,0.000073,-0.000009,-0.000079,-0.000004,0.000074,-0.000011,-0.000078,-0.000004,0.000071,-0.000009,-0.00008,-0.000001,0.000073,-0.000013,-0.000078,-0.000002,0.000074,-0.000005,-0.000077,-0.000003,0.000075,0.000002,-0.00008,-0.000002,0.000069,-0.00001,-0.00008,-0.000002,0.000077,0.000001,-0.000084,-0.000002,0.000075,-0.000011,-0.00008,-0.000001,0.000075,-0.000003,-0.000079,-0.000004,0.000073,-0.000012,-0.00008,-0.000001,0.000073,-0.000006,-0.000077,-0.000002,0.000073,-0.000007,-0.000078,-0.000002,0.000072,-0.000006,-0.000075,-0.000002,0.000073,-0.00001,-0.000079,-0.000003,0.000073,-0.000008,-0.000075,-0.000002,0.000072,-0.000006,-0.000077,-0.000002,0.000073,-0.000006,-0.000075,-0.000003,0.000073,-0.000003,-0.000078,-0.000002,0.000074,-0.000008,-0.000076,-0.000002,0.000072,-0.00001,-0.000077,-0.000002,0.000073,-0.000004,-0.000078,-0.000003,0.000067,-0.000011,-0.000076,-0.000002,0.000072,-0.000007,-0.000078,-0.000002,0.000071,-0.000006,-0.000077,-0.000002,0.000074,0,-0.000078,-0.000002,0.00007,-0.000009,-0.000077,-0.000002,0.000073,-0.000004,-0.000076,-0.000002,0.000074,-0.000008,-0.000078,-0.000001,0.000073,-0.000004,-0.000078,-0.000002,0.000068,-0.000005,-0.000075,-0.000003,0.000072,-0.000013,-0.000078,-0.000002,0.00007,-0.00001,-0.000077,-0.000002,0.000072,-0.000009,-0.000076,-0.000002,0.000072,-0.000005,-0.000075,-0.000002,0.000073,-0.000006,-0.000075,-0.000002,0.00007,-0.000003,-0.000073,-0.000002,0.000073,-0.000013,-0.000073,-0.000003,0.000074,-0.000006,-0.000077,0.000001,0.000073,-0.000009,-0.000076,-0.000002,0.000072,-0.000008,-0.000074,-0.000003,0.000072,-0.000007,-0.000074,-0.000003,0.000072,-0.000003,-0.000073,-0.000003,0.000071,-0.000011,-0.000076,0.000001,0.000072,-0.000002,-0.000075,-0.000004,0.00007,-0.000003,-0.000074,-0.000002,0.00007,-0.000007,-0.000075,-0.000002,0.000072,-0.000004,-0.000071,-0.000001,0.000069,-0.000008,-0.000074,-0.000002,0.00007,-0.000004,-0.000073,0,0.000072,-0.000007,-0.000074,-0.000002,0.00007,-0.000002,-0.000074,0,0.000071,0,-0.000074,-0.000002,0.00007,-0.000003,-0.000076,-0.000001,0.000073,-0.000007,-0.000074,-0.000003,0.00007,-0.000002,-0.000071,-0.000002,0.000072,-0.00001,-0.000073,-0.000001,0.000069,-0.000009,-0.000072,-0.000002,0.00007,-0.000004,-0.000075,-0.000001,0.00007,-0.000008,-0.000074,-0.000002,0.000069,0.000002,-0.000076,-0.000002,0.00007,-0.000001,-0.000073,0,0.000071,-0.000002,-0.000074,-0.000001,0.000071,-0.000009,-0.000072,0,0.000072,0.000004,-0.000071,-0.000001,0.00007,-0.000009,-0.000072,0,0.000071,-0.000004,-0.000072,-0.000002,0.000068,-0.000015,-0.000076,-0.000003,0.000071,-0.000008,-0.000071,-0.000004,0.000065,-0.000001,-0.00007,-0.000001,0.000066,-0.000005,-0.000069,0,0.000072,-0.000002,-0.00007,-0.000003,0.000068,-0.000006,-0.000071,-0.000002,0.000071,0.000005,-0.000073,-0.000004,0.000072,-0.000013,-0.000069,0,0.000084,0.000015,-0.000066,0.000001,0.000074,0.000007,-0.000065,-0.000001,0.000071,0.000001,-0.00007,0,0.000069,-0.000001,-0.000069,-0.000002,0.000073,-0.000006,-0.000071,-0.000007,0.000065,-0.000008,-0.000071,-0.000005,0.000068,-0.000014,-0.000071,-0.000004,0.000064,-0.000005,-0.000068,0.000001,0.000066,-0.000002,-0.000072,0,0.000071,0,-0.00007,-0.000001,0.00007,-0.000009,-0.000072,-0.000003,0.000066,-0.000008,-0.000072,-0.000001,0.000068,0.000001,-0.000073,-0.000002,0.000068,0.000001,-0.00007,0.000001,0.000069,-0.000004,-0.00007,-0.000003,0.000068,-0.000005,-0.000069,0.000001,0.000065,-0.000008,-0.000062,0,0.000061,0.000002,-0.000065,-0.000001,0.000064,-0.000004,-0.000065,0,0.000068,-0.000003,-0.000064,-0.000001,0.000062,-0.000002,-0.000063,-0.000002,0.000063,0.000002,-0.000064,0,0.000062,-0.000005,-0.000067,0,0.000062,-0.000005,-0.000065,-0.000001,0.000064,-0.000007,-0.000061,0.000001,0.000063,0.000008,-0.000066,0,0.000064,0.000003,-0.000065,0,0.000064,-0.000001,-0.000065,-0.000002,0.000062,0.000002,-0.000062,0,0.000059,0,-0.000064,-0.000003,0.000064,0.000005,-0.000063,-0.000001,0.000064,0.000001,-0.000065,0.000001,0.000062,-0.000007,-0.000064,0,0.000063,-0.000005,-0.000065,-0.000002,0.000065,-0.000005,-0.000064,-0.000001,0.000062,-0.000002,-0.000065,-0.000001,0.000064,0.000004,-0.000064,0,0.000061,-0.000004,-0.000064,0,0.000062,0.000001,-0.000064,-0.000001,0.000062,-0.000002,-0.000065,0,0.000062,0.000001,-0.000062,-0.000002,0.000063,0.000005,-0.000063,-0.000001,0.000064,0.000002,-0.000063,0,0.000064,0.000001,-0.000063,0.000001,0.000062,-0.000003,-0.000061,-0.000001,0.000062,0.000001,-0.000062,-0.000001,0.000064,-0.000002,-0.000064,0,0.000061,0,-0.000063,-0.000002,0.00006,0.000002,-0.000063,0,0.000062,0,-0.000063,-0.000002,0.000063,-0.000001,-0.000063,0,0.000064,0,-0.000063,0,0.000062,0.000003,-0.000064,0.000001,0.000063,-0.000001,-0.000062,-0.000001,0.000064,-0.000003,-0.000063,0.000002,0.000062,-0.000002,-0.000061,0,0.000061,0.000007,-0.000063,-0.000001,0.000062,0.000013,-0.00006,0.000002,0.000063,-0.000005,-0.000067,-0.000002,0.000074,0,-0.000066]},
      celeste:{"real":[0,0,-0.5,0.000521,-0.001138,0.000116,-0.001202,0.000081,-0.000772,0.000116,-0.000752,0.000144,-0.000122,0.000027,-0.000623,0.000121,-0.000085,0.000055,-0.000175,0.000053,-0.000051,0.000052,-0.000117,0.000071,-0.00007,0.000033,-0.000042,0.00005,-0.000015,0.000025,-0.00004,0.000082,-0.000201,0.000049,-0.000025,0.000009,-0.000111,0.000081,-0.000042,0.000029,-0.000033,0.000024,-0.000033,0.000023,-0.000069,0.000082,-0.000083,0.000053,-0.000127,0.000045,-0.00008,0.000034,-0.000053,0.000029,-0.00006,0.000036,-0.000083,0.000098,-0.000102,0.000046,-0.000067,0.000071,-0.000089,0.000128,-0.000191,0.000195,-0.000266,0.000291,-0.000274,0.000245,-0.000198,0.000147,-0.000104,0.000079,-0.000065,0.000057,-0.00005,0.000045,-0.000041,0.000038,-0.000035,0.000033,-0.00003,0.000029,-0.000027,0.000026,-0.000024,0.000023,-0.000022,0.000021,-0.00002,0.000019,-0.000019,0.000018,-0.000017,0.000017,-0.000016,0.000016,-0.000015,0.000015,-0.000014,0.000014,-0.000013,0.000013,-0.000013,0.000012,-0.000012,0.000012,-0.000011,0.000011,-0.000011,0.00001,-0.00001,0.00001,-0.00001,0.000009,-0.000009,0.000009,-0.000009,0.000009,-0.000009,0.000008,-0.000008,0.000008,-0.000008,0.000008,-0.000007,0.000007,-0.000007,0.000007,-0.000007,0.000007,-0.000007,0.000007,-0.000006,0.000006,-0.000006,0.000006,-0.000006,0.000006,-0.000006,0.000006,-0.000006,0.000005,-0.000005,0.000005,-0.000005,0.000005,-0.000005,0.000005,-0.000005,0.000005,-0.000005,0.000005,-0.000005,0.000005,-0.000005,0.000004,-0.000004,0.000004,-0.000004,0.000004,-0.000004,0.000004,-0.000004,0.000004,-0.000004,0.000004,-0.000004,0.000004,-0.000004,0.000004,-0.000004,0.000004,-0.000003,0.000003,-0.000003,0.000003,-0.000003,0.000003,-0.000003,0.000003,-0.000003,0.000003,-0.000003,0.000003,-0.000003,0.000003,-0.000003,0.000003,-0.000003,0.000003,-0.000003,0.000003,-0.000003,0.000003,-0.000003,0.000003,-0.000003,0.000003,-0.000003,0.000003,-0.000003,0.000003,-0.000003,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,0,0.000001,-0.000001,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0],"imag":[0,0.002302,-0.000003,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,-0.000001,0,0,0,-0.000001,0.000001,-0.000001,0.000001,-0.000002,0.000002,-0.000002,0.000002,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0]},
      chorus_Strings:{"real":[0,-0.056752,-0.485551,0.414947,0.037289,-0.089027,0.041126,0.025816,-0.000195,-0.002759,-0.019563,0.00088,-0.017563,-0.002858,0.001327,-0.000568,-0.000064,-0.000954,-0.000392,-0.000428,0.001213,-0.001126,-0.00021,0.000262,0.000032,-0.00007,-0.000023,0.000035,0.000059,0.000468,0.000205,-0.000136,-0.000039,-0.000018,-0.000028,-0.000004,0.000003,-0.000003,-0.000021,0.000005,-0.000025,0.000053,0.000015,-0.00005,0.000002,-0.000012,-0.000002,-0.000014,0.000017,-0.000003,0.000029,-0.000006,-0.000044,0.000007,-0.000008,0.000016,0.000002,-0.000013,0.000005,-0.000003,0.000003,0.00001,0.000027,-0.000035,-0.000101,-0.000019,0.000009,-0.00001,0.000003,0.000011,-0.000029,-0.000005,0.000114,-0.000078,0.000039,0.000011,0.000036,0.000031,0.000054,0.000061,-0.000064,0.000327,-0.00001,0.000235,0.000073,0.000036,-0.000122,-0.000153,0.000127,0.000054,-0.000419,0.000104,0.000044,0.000009,-0.000056,0.000209,-0.000268,-0.00017,0.000243,-0.000112,-0.000111,-0.000019,-0.000009,0.000143,0.000004,0.000175,0.000143,-0.00002,0.000004,-0.000012,0.000025,0.000021,0.000004,-0.000028,0.000018,0.000012,-0.000003,0,-0.000002,0.000007,-0.000005,-0.000007,-0.000021,-0.000014,0.000003,0.000002,-0.000005,0.000004,-0.000002,0,0.000002,-0.000002,0,0,-0.000002,-0.000004,0.000003,0.000001,-0.000001,0,0.000003,-0.000001,0.000001,-0.000001,0,0.000005,0,0.000001,-0.000003,0.000001,0.000002,-0.000002,0.000001,0.000001,0,-0.000001,0.000006,0.000013,0.000005,-0.000005,0.000001,0.000003,-0.000003,-0.000002,0.000005,-0.000015,0.000007,-0.000012,-0.000001,-0.000004,-0.000009,-0.000012,-0.000051,0.000005,-0.000039,-0.000005,-0.000021,-0.00001,0,0.000018,-0.000004,0.000016,-0.000013,0.000046,0.000007,-0.00001,-0.000006,0.000022,-0.000007,0.00002,0.000046,-0.000035,0.000024,0.00002,0,0.000001,-0.000019,-0.000011,-0.000016,-0.000049,0.000006,-0.000007,-0.000005,0.000003,-0.000009,0.000003,0.000001,0.000003,-0.000015,-0.000001,0.000002,-0.000002,-0.000006,0.000002,0.000007,0.000011,0.000002,0.000007,-0.000003,0.000003,-0.000002,0.000001,0.000003,-0.000002,0.000002,-0.000002,0.000004,-0.000001,0.000002,0.000002,-0.000001,0.000002,0.000001,-0.000001,-0.000001,-0.000001,0,0,-0.000001,0.000001,0,0.000002,-0.000001,0,0.000002,-0.000001,0,0,-0.000001,-0.000003,-0.000002,-0.000001,0.000003,0.000001,0,0,0.000005,0.000001,0.000001,0,0.000006,0.000003,0,0.000005,0.000001,0.000031,0.000017,0.000007,0.000013,0.000002,0,-0.000007,-0.000011,0.000024,-0.000017,-0.00001,0.00001,-0.000009,0.000006,0.000005,0,-0.000027,0.000004,-0.000006,0,-0.000012,-0.000014,0.000007,0.000003,0.000002,0.000015,0.000003,0.000022,-0.00001,0.000004,0.000021,-0.000008,0.000003,-0.000002,0.000003,-0.000008,0.000013,0.000003,-0.000006,0.000001,0.000001,-0.000002,-0.000004,-0.000005,-0.000002,-0.000005,-0.000003,-0.000002,-0.000002,-0.000002,-0.000002,-0.000002,-0.000002,-0.000002,-0.000002,-0.000002,-0.000001,-0.000001,-0.000001,-0.000001,-0.000001,-0.000001,-0.000001,-0.000001,-0.000001,-0.000001,-0.000001,-0.000001,-0.000001,-0.000001,-0.000001,-0.000001,-0.000001,-0.000001,-0.000001,-0.000001,-0.000001,-0.000001,-0.000001,-0.000001,-0.000001,-0.000001,-0.000001,-0.000001,-0.000001,-0.000001,-0.000001,-0.000001,-0.000001,-0.000001,-0.000001,-0.000001,-0.000001,-0.000001,-0.000001,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0],"imag":[0,-0.142044,0.119331,0.086961,0.000519,0.061124,-0.008195,0.003663,-0.001992,-0.005229,-0.003499,0.00294,0.003171,0.011203,0.000387,0.000902,-0.000191,0.00055,0.000462,-0.000264,0.000833,-0.000158,-0.000038,0.00001,-0.000177,-0.000061,0.000129,-0.000167,-0.000071,0.000171,0.000137,0.000078,-0.000051,-0.00005,0.00002,-0.000047,0.000034,-0.000004,-0.000042,0.000003,-0.000015,0.000026,-0.000001,-0.000013,-0.000018,-0.000034,0.000007,0.000008,-0.000019,-0.000026,0.000006,-0.000003,-0.000002,0.000005,0.000001,-0.000013,-0.000006,0.000008,-0.000017,0.000007,-0.000013,-0.000012,0.000045,0.00003,0,0.000001,-0.000025,0.000014,0.000002,-0.000019,-0.000026,0.000002,0.000055,0.000005,-0.000011,0.000013,0.000047,0.000005,0.00005,-0.000079,0.000168,0.000223,-0.000042,0.000065,-0.000034,0.000025,-0.00002,-0.000176,0.000346,0.00008,-0.000175,0.000179,0.000005,-0.000024,-0.000009,0.000154,-0.000257,-0.000065,0.000019,-0.00003,-0.00007,-0.000003,0.000012,0.0001,-0.00009,0.000048,-0.000144,-0.000059,-0.000035,-0.000013,0.000005,-0.00002,0.000007,-0.000052,0.000022,0,-0.000001,0.00001,-0.000002,-0.000005,0.000008,0.00001,-0.000013,-0.000016,0.000005,0.000004,0.000003,0.000002,0.000004,0.000001,-0.000002,0.000002,-0.000001,0.000005,-0.000005,-0.000002,0.000003,-0.000001,0.000004,0,0,0,0.000003,-0.000003,-0.000001,0.000001,-0.000001,-0.000001,0.000001,0,0,0.000003,-0.000001,0.000003,0.000002,-0.00001,-0.000008,0.000004,0,0.000002,-0.000002,0.000001,0,0.000008,0.000005,-0.000024,0.000004,0,0.000003,-0.000012,-0.000008,-0.000021,0.000012,0.000012,-0.000053,0.000033,-0.00002,-0.000005,-0.000025,-0.000005,0.000059,-0.00008,-0.000061,0.000082,-0.00004,-0.000005,0.000008,0.000024,-0.000082,0.000067,0.000053,-0.00004,0.000008,0.000019,0.000008,0.00001,-0.00003,0.000042,-0.000014,0.000015,0.000017,0.000012,0.000019,-0.000008,0.000004,-0.000003,0.000018,-0.000012,0.000005,0,-0.000013,0.000007,0.000002,-0.000002,-0.000004,0,0.000006,-0.00001,-0.000008,0.000001,-0.000003,-0.000001,-0.000002,-0.000001,0,0.000001,-0.000003,0,0.000002,-0.000002,0,-0.000002,0,-0.000001,0,-0.000002,0.000001,0.000001,0,0,0,0,-0.000001,0,-0.000002,0,-0.000002,-0.000001,0.000004,0.000004,-0.000002,-0.000001,0,0.000001,-0.000003,0,-0.000001,-0.000007,0.000011,-0.000002,0.000002,-0.000004,0.000005,0.000006,0.00001,0.000008,-0.000015,0.000015,-0.000022,0,0.000002,0.000014,0.000007,-0.000018,0.000021,0.000039,-0.000032,0.000008,0,-0.000002,-0.000021,0.000035,-0.000016,-0.000036,0.000022,-0.000007,-0.000005,-0.000003,-0.000007,0.000008,-0.000023,-0.000009,0,-0.000014,-0.000006,-0.000016,-0.000005,-0.000003,-0.000003,-0.000009,-0.000001,-0.000003,-0.000005,0.000002,-0.000006,-0.000004,-0.000003,-0.000003,-0.000002,-0.000002,-0.000001,0,-0.000001,-0.000001,-0.000001,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0]},
      ethnic_33:{"real":[0,-0.867611,0.328068,0.139449,0.063681,-0.180347,-0.107318,0.02568,-0.195668,-0.162557,-0.17598,0.121916,0.024771,-0.097123,0.062144,-0.005063,-0.151144,-0.358389,-0.016781,-0.028287,0.014708,0.066692,-0.005924,-0.024762,0.007058,-0.021288,-0.015686,-0.0104,0.002762,0.006183,-0.004794,0.00689,0.006268,-0.015178,-0.015342,-0.072055,0.035109,0.00109,0.010667,-0.001808,-0.002684,-0.006622,0.013941,0.011645,-0.005769,-0.003513,-0.015747,-0.004779,0.008298,0.000533,-0.002409,-0.002894,0.003932,0.04675,-0.016478,0.003333,-0.004184,-0.000497,0.003726,0.002107,-0.007549,0.003077,-0.006366,-0.00022,-0.002142,0.00021,-0.003421,-0.004822,-0.001397,-0.00046,0.002735,-0.002267,-0.00142,-0.001985,-0.011486,-0.002439,-0.001589,0.024558,0.001752,-0.001668,-0.000005,0.001741,0.00131,0.000778,-0.001206,0.002049,0.000503,-0.001847,0.003654,-0.000961,0.006906,0.000515,-0.00021,-0.000792,-0.000095,-0.0021,0.000327,-0.000608,0.003331,-0.000441,-0.000576,0.001806,0.000094,0.000112,-0.000114,0.000368,0.00035,-0.000563,-0.000773,0.002585,-0.000974,0.000508,0.000779,-0.000553,0.000914,-0.001332,0.000314,0.000624,-0.000659,-0.000096,0.00083,-0.000233,-0.000603,0.000491,0.000011,-0.000979,-0.000926,0.000202,0.000639,0.000108,-0.000108,-0.000706,0.000346,-0.000127,-0.000335,0.000294,-0.000149,0.000022,-0.000158,0.000208,-0.000403,0.000272,0.000302,0.000454,-0.000678,-0.000637,0.000087,-0.000065,0.000065,0.000015,-0.000081,0.000089,0.000132,0.000023,-0.000005,-0.000019,0.000102,-0.000059,0.00009,0.000098,0.000064,-0.000091,-0.000024,0.000182,0.000091,-0.000137,-0.000021,-0.000177,0.000501,0.000633,-0.00037,-0.000246,-0.000409,0.000465,0.000281,0.000314,-0.000022,0.000063,-0.000269,0.000096,0.000148,-0.000145,0.000412,0.000271,0.000037,-0.000383,-0.000325,0.00024,0.000458,0.000262,0.000062,0.000096,0.000072,-0.000157,0.000119,0.00042,-0.000315,-0.000194,0.000142,-0.0002,0.000103,-0.000173,-0.000146,0.000473,-0.000524,0.000095,-0.000011,-0.000211,-0.00018,-0.00011,-0.00001,0.000096,-0.000415,0.000133,0.000059,-0.000607,0.000038,-0.000013,0.000528,-0.000041,0.000077,-0.000129,-0.000129,-0.001255,-0.000036,-0.000448,0.000186,-0.00005,-0.000227,0.000304,0.000013,0.000031,-0.00015,-0.000039,0.000266,0.000264,-0.002439,-0.000403,0.000043,0.000553,0.00034,0.000281,0.000199,-0.000229,-0.000106,0.00034,0.000287,0.000334,-0.000132,-0.000013,-0.000034,0.000253,-0.000918,0.000816,-0.000477,-0.001332,-0.000369,0.000314,-0.000629,0.001364,-0.001412,-0.001414,-0.000947,0.001043,0.00069,-0.00145,0.001128,0.001508,0.000425,0.000497,-0.001362,-0.000767,0.000968,0.000892,0.000883,-0.001317,0.001587,-0.001788,0.00213,0.00108,0.002059,0.001364,-0.002122,-0.001687,0.001852,0.002171,0.002003,-0.000353,0.00201,0.00269,0.002175,0.002046,-0.00005,0.001711,0.001021,-0.001577,0.002725,0.002176,0.002361,-0.002857,0.002776,0.000838,-0.002115,0.002408,0.002769,0.000293,0.002835,-0.001176,0.001161,0.001226,-0.001721,-0.001767,-0.001729,-0.002033,-0.003013,-0.002362,-0.002609,-0.002523,-0.002859,-0.00271,-0.002879,-0.002929,-0.002871,-0.002907,-0.002991,-0.003175,-0.003095,-0.0031,-0.003163,-0.003156,-0.003057,-0.003047,-0.003127,-0.003127,-0.003016,-0.003001,-0.003095,-0.003104,-0.00298,-0.002959,-0.003066,-0.003083,-0.002946,-0.003105,-0.003231,-0.003257,-0.0031,-0.003064,-0.003207,-0.003238,-0.00307,-0.00303,-0.003182,-0.003222,-0.003037,-0.002994,-0.003259,-0.003304,-0.003108,-0.003054,-0.003237,-0.003288,-0.003079,-0.003023,-0.00322,-0.003272,-0.003055,-0.002989,-0.003197,-0.003257,-0.003029,-0.002966,-0.003178,-0.003242,-0.003198,-0.003122,-0.00336,-0.003434,-0.003175,-0.003094,-0.003343,-0.003419,-0.003151,-0.003072,-0.003324,-0.003406,-0.003133,-0.003044,-0.003311,-0.003396,-0.003114,-0.00302,-0.003292,-0.003381,-0.003088,-0.003,-0.003275,-0.003366,-0.003072,-0.00298,-0.003261,-0.003354,-0.003148,-0.003052,-0.003346,-0.003448,-0.003122,-0.003026,-0.003331,-0.003434,-0.003116,-0.003012,-0.003317,-0.00342,-0.003091,-0.002992,-0.003302,-0.003409,-0.003077,-0.002969,-0.003292,-0.003397,-0.003059,-0.002952,-0.003271,-0.003384,-0.003046,-0.002936,-0.003262,-0.003373,-0.003036,-0.002915,-0.003248,-0.003362,-0.003018,-0.002899,-0.003237,-0.003349,-0.003009,-0.002798,-0.003126,-0.003239,-0.002904,-0.002782,-0.003113,-0.003226,-0.002888,-0.002769,-0.003102,-0.003217,-0.002878,-0.002754,-0.002996,-0.003107,-0.002776,-0.002658,-0.002988,-0.003098,-0.002767,-0.002643,-0.002976,-0.003087,-0.002754,-0.002629,-0.002967,-0.003078,-0.002745,-0.002622,-0.002954,-0.003065,-0.002734,-0.002613,-0.002943,-0.003056,-0.002723,-0.0026,-0.002933,-0.003047,-0.002714,-0.002585,-0.002922,-0.003036,-0.002706,-0.002575,-0.002914,-0.003025,-0.002697,-0.002565,-0.002905,-0.003016,-0.002683,-0.002552,-0.002897,-0.003006,-0.002674,-0.002547,-0.002884,-0.002996,-0.002662,-0.002536,-0.002873,-0.002985,-0.002651,-0.002526,-0.002867,-0.002977,-0.002667,-0.002511,-0.002857,-0.002966,-0.002643,-0.002507,-0.002845,-0.002958,-0.002627,-0.002494,-0.002841,-0.002949,-0.002633,-0.002486,-0.002831,-0.002937,-0.002619,-0.002477,-0.00282,-0.002928,-0.002612,-0.002467,-0.002812,-0.00292,-0.002599,-0.00246,-0.002803,-0.002912,-0.002589,-0.002453,-0.002792,-0.002902,-0.002585,-0.002444,-0.002786,-0.002892,-0.002575,-0.002434,-0.002775,-0.002883,-0.002574,-0.002421,-0.002771,-0.002873,-0.002564,-0.002418,-0.002756,-0.002864,-0.002553,-0.002408,-0.00275,-0.002855,-0.002551,-0.002399,-0.002742,-0.002847,-0.002548,-0.002389,-0.002738,-0.002836,-0.002537,-0.002385,-0.002726,-0.002827,-0.002531,-0.002378,-0.00272,-0.002819,-0.002517,-0.002373,-0.002628,-0.002726,-0.002439,-0.002287,-0.002621,-0.002717,-0.002429,-0.002286,-0.002614,-0.002709,-0.002427,-0.002274,-0.002608,-0.002701,-0.002417,-0.002272,-0.002601,-0.002691,-0.002416,-0.002263,-0.002593,-0.002683,-0.002418,-0.00227,-0.002583,-0.002675,-0.002403,-0.002256,-0.002572,-0.002668,-0.002394,-0.002246,-0.002567,-0.002658,-0.002403,-0.002241,-0.002558,-0.002651,-0.002379,-0.002239,-0.002555,-0.002643,-0.002392,-0.002234,-0.002549,-0.002634,-0.002374,-0.002226,-0.002548,-0.002627,-0.002375,-0.002214,-0.00254,-0.002619,-0.002359,-0.002217,-0.002525,-0.002612,-0.002356,-0.002213,-0.002522,-0.002604,-0.002348,-0.002193,-0.002504,-0.002596,-0.002352,-0.002193,-0.002509,-0.002587,-0.002342,-0.002187,-0.002496,-0.002582,-0.002339,-0.002182,-0.00249,-0.002572,-0.002359,-0.002179,-0.002492,-0.002566,-0.002329,-0.002175,-0.00249,-0.002558,-0.002402,-0.002145,-0.002496,-0.00255,-0.002331,-0.002077,-0.002522,-0.002543,-0.002289,-0.002133,-0.002467,-0.002536,-0.002309,-0.002171,-0.002461,-0.002528,-0.002412,-0.002071,-0.002442,-0.002521,-0.002419,-0.0022,-0.002458,-0.002514,-0.002298,-0.002139,-0.002434,-0.002507,-0.002131,-0.002135,-0.002436,-0.002499,-0.002288,-0.002131,-0.002427,-0.002492,-0.002303,-0.002122,-0.002422,-0.002485,-0.002281,-0.002105,-0.002415,-0.002478,-0.002278,-0.002106,-0.002407,-0.002471,-0.002263,-0.002118,-0.002403,-0.002464,-0.002268,-0.002102,-0.002395,-0.002457,-0.002257,-0.002082,-0.002385,-0.00245,-0.00224,-0.002097,-0.002383,-0.002443,-0.002198,-0.002099,-0.002375,-0.002437,-0.00224,-0.002077,-0.002371,-0.00243,-0.002237,-0.00208,-0.002361,-0.002422,-0.002238,-0.002061,-0.00236,-0.002416,-0.002234,-0.002063,-0.002353,-0.00241,-0.002224,-0.002057,-0.002353,-0.002403,-0.002212,-0.002073,-0.002345,-0.002397,-0.002205,-0.00205,-0.002337,-0.002391,-0.00221,-0.002055,-0.002332,-0.002385,-0.002221,-0.002038,-0.002327,-0.002378,-0.002218,-0.002042,-0.002321,-0.002372,-0.00221,-0.002029,-0.002317,-0.002365,-0.002202,-0.002047,-0.002313,-0.002357,-0.002186,-0.002024,-0.002305,-0.002353,-0.002178,-0.002041,-0.002298,-0.002345,-0.002187,-0.002022,-0.002298,-0.002341,-0.002193,-0.002012,-0.00229,-0.002334,-0.002193,-0.002015,-0.002284,-0.002327,-0.002152,-0.002008,-0.002278,-0.002321,-0.002168,-0.002001,-0.002277,-0.002316,-0.002165,-0.002002,-0.002271,-0.00231,-0.002161,-0.002002,-0.002268,-0.002303,-0.002156,-0.001992,-0.002261,-0.002298,-0.002153,-0.002003,-0.002254,-0.002294,-0.002163,-0.001985,-0.00225,-0.002286,-0.002158,-0.001987,-0.002244,-0.002281,-0.002139,-0.001968,-0.00224,-0.002274,-0.00214,-0.001969,-0.002234,-0.002267,-0.002136,-0.001968,-0.002227,-0.002263,-0.002129,-0.001962,-0.002226,-0.002257,-0.002135,-0.001963,-0.002221,-0.002251,-0.002128,-0.001957,-0.002215,-0.002247,-0.002125,-0.001956,-0.002211,-0.002242,-0.002113,-0.00195,-0.002206,-0.002234,-0.002113,-0.00195,-0.002202,-0.00223,-0.002112,-0.001951,-0.002196,-0.002223,-0.002111,-0.001945,-0.002193,-0.002219,-0.002102,-0.001922,-0.00219,-0.002212,-0.002097,-0.001932,-0.002183,-0.002208,-0.002091,-0.001928,-0.002178,-0.002202,-0.002093,-0.001922,-0.002175,-0.002199,-0.002082,-0.001911,-0.002168,-0.002192,-0.002085,-0.001917,-0.002167,-0.002186,-0.002074,-0.00193,-0.00216,-0.002182,-0.002075,-0.001908,-0.002156,-0.002177,-0.002072,-0.001914,-0.002151,-0.002174,-0.002076,-0.001902,-0.002148,-0.002169,-0.002066,-0.001901,-0.002144,-0.002162,-0.002071,-0.001886,-0.002139,-0.002156,-0.002061,-0.00191,-0.002137,-0.002151,-0.002054,-0.001895,-0.00213,-0.002148,-0.002043,-0.00189,-0.002129,-0.00214,-0.002042,-0.00189,-0.002123,-0.002136,-0.002049,-0.001883,-0.002122,-0.002132,-0.002045,-0.001879,-0.002115,-0.002127,-0.002054,-0.001882,-0.002111,-0.00212,-0.002048,-0.001875,-0.002104,-0.002117,-0.002047,-0.001873,-0.002101,-0.002113,-0.002036,-0.001882,-0.002096,-0.002108,-0.002035,-0.001868,-0.002095,-0.002101,-0.002026,-0.001863,-0.002092,-0.002099,-0.002018,-0.001863,-0.00209,-0.002094,-0.002016,-0.001862,-0.002081,-0.002086,-0.002016,-0.001849,-0.00208,-0.002084,-0.002009,-0.001857,-0.002076,-0.002079,-0.002011,-0.001837,-0.00207,-0.002072,-0.002009,-0.001852,-0.002065,-0.00207,-0.002011,-0.001844,-0.002064,-0.002067,-0.002003,-0.00184,-0.00206,-0.002064,-0.002003,-0.001813,-0.002055,-0.002054,-0.00199,-0.001822,-0.002048,-0.002053,-0.00199,-0.001821,-0.002047,-0.002043,-0.002,-0.001838,-0.002045,-0.002046,-0.001966,-0.001802,-0.002038,-0.002036,-0.001961,-0.001819,-0.002037,-0.002038,-0.001994,-0.001818,-0.002032,-0.002031,-0.002024,-0.001815,-0.002026,-0.002022,-0.001968,-0.001814,-0.002024,-0.002029,-0.001975,-0.001811,-0.002023,-0.002021,-0.001963,-0.001807,-0.002019,-0.002012,-0.001954,-0.001798,-0.001952,-0.001947,-0.001901,-0.001742,-0.00195,-0.001949,-0.001901,-0.001744,-0.001947,-0.001939,-0.001896,-0.001727,-0.001942,-0.001934,-0.001897,-0.001743,-0.001936,-0.001934,-0.001896,-0.001723,-0.001936,-0.001929,-0.001875,-0.001741,-0.001934,-0.001921,-0.001892,-0.001724,-0.001929,-0.001919,-0.001892,-0.001737,-0.001927,-0.001919,-0.001876,-0.001727,-0.001921,-0.001909,-0.001872,-0.00172,-0.001918,-0.001907,-0.001869,-0.001715,-0.001915,-0.001905,-0.001865,-0.001713,-0.001913,-0.001901,-0.001865,-0.001718,-0.00191,-0.001896,-0.001863,-0.001715,-0.001906,-0.001894,-0.001854,-0.001719,-0.001903,-0.001894,-0.001857,-0.001706,-0.001901,-0.001889,-0.001865,-0.001694,-0.001895,-0.001883,-0.001858,-0.001693,-0.001891,-0.001875,-0.001852,-0.001696,-0.001891,-0.001872,-0.001842,-0.001697,-0.001887,-0.001871,-0.001849,-0.00169,-0.001885,-0.001868,-0.001836,-0.001698,-0.001879,-0.001864,-0.001845,-0.001699,-0.001878,-0.001859,-0.001839,-0.001696,-0.001874,-0.001858,-0.001839,-0.00168,-0.001873,-0.001854,-0.001833,-0.00169,-0.001867,-0.001846,-0.001835,-0.001684,-0.001866,-0.001845,-0.001831,-0.00168,-0.001861,-0.001841,-0.001819,-0.001675,-0.00186,-0.001841,-0.001824,-0.001664,-0.001857,-0.00183,-0.00182,-0.001676,-0.001855,-0.001833,-0.001822,-0.001677,-0.001849,-0.001826,-0.001809,-0.00168,-0.001845,-0.001824,-0.001811,-0.001663,-0.001843,-0.00182,-0.001811,-0.001646,-0.001842,-0.001818,-0.001816,-0.001654,-0.001838,-0.001811,-0.001802,-0.001649,-0.001835,-0.001806,-0.001802,-0.001664,-0.001834,-0.001805,-0.001796,-0.00146,-0.001618,-0.001595,-0.001579,-0.001457,-0.001614,-0.001596,-0.001586,-0.001461,-0.001614,-0.001589,-0.001592,-0.001464,-0.001609,-0.001586,-0.001588,-0.001448,-0.001608,-0.00159,-0.001584,-0.001467,-0.001608,-0.001576,-0.001582,-0.001463,-0.001602,-0.00158,-0.001581,-0.001451,-0.001599,-0.001577,-0.00158,-0.001448,-0.001594,-0.001571,-0.001576,-0.001458,-0.001596,-0.001567,-0.001571,-0.001438,-0.001593,-0.001563,-0.001561,-0.001441,-0.001591,-0.00156,-0.001571,-0.001441,-0.00159,-0.001562,-0.001557,-0.001443,-0.001588,-0.001558,-0.00155,-0.001435,-0.001585,-0.001557,-0.001545,-0.001444,-0.001582,-0.00156,-0.001553,-0.001445,-0.001579,-0.001545,-0.001561,-0.001435,-0.00158,-0.001551,-0.001528,-0.00142,-0.001573,-0.001546,-0.001551,-0.001429,-0.001571,-0.001538,-0.001527,-0.001434,-0.001568,-0.001529,-0.001553,-0.001422,-0.001568,-0.001525,-0.001543,-0.001409,-0.001567,-0.001536,-0.00152,-0.001417,-0.001563,-0.001533,-0.001549,-0.00142,-0.00156,-0.001537,-0.001551,-0.001416,-0.001554,-0.00153,-0.001531,-0.001413,-0.001556,-0.001531,-0.001527,-0.001422,-0.001552,-0.001518,-0.001533,-0.001399,-0.001552,-0.001516,-0.001526,-0.001407,-0.001546,-0.001507,-0.001523,-0.001409,-0.001547,-0.001509,-0.00153,-0.001414,-0.001545,-0.001528,-0.001534,-0.001401,-0.001544,-0.001507,-0.001531,-0.001445,-0.00154,-0.001463,-0.001524,-0.001392,-0.001519,-0.001441,-0.00151,-0.001389,-0.00153,-0.001503,-0.001535,-0.001403,-0.001535,-0.001497,-0.001523,-0.001445,-0.00152,-0.001505,-0.001525,-0.001448,-0.001532,-0.001455,-0.001508,-0.001422,-0.001523,-0.001496,-0.001501,-0.001305,-0.001526,-0.001484,-0.001505,-0.001405,-0.001524,-0.00149,-0.001517,-0.001388,-0.001522,-0.001487,-0.001499,-0.001397,-0.001517,-0.001478,-0.001499,-0.001367,-0.001516,-0.00148,-0.001491,-0.0014,-0.001513,-0.001476,-0.001491,-0.001383,-0.001513,-0.001476,-0.001487,-0.001388,-0.001511,-0.001479,-0.001489,-0.00135,-0.001508,-0.001463,-0.001504,-0.001298,-0.001502,-0.00146,-0.001504,-0.001369,-0.001502,-0.001472,-0.001488,-0.001367,-0.0015,-0.001481,-0.001499,-0.001357,-0.001501,-0.001467,-0.001466,-0.001358,-0.001498,-0.001439,-0.001486,-0.001355,-0.001495,-0.00146,-0.001477,-0.00137,-0.001492,-0.001455,-0.001477,-0.001367,-0.001492,-0.001461,-0.001485,-0.001355,-0.001486,-0.001446,-0.00148,-0.001354,-0.001487,-0.001444,-0.001475,-0.001357,-0.001484,-0.001439,-0.00147,-0.001327,-0.001485,-0.001432,-0.001477,-0.00136,-0.00148,-0.001434,-0.001453,-0.001354,-0.001478,-0.001439,-0.001469,-0.001335,-0.00148,-0.001436,-0.001468,-0.001341,-0.001476,-0.001438,-0.001447,-0.001353,-0.001473,-0.001436,-0.001456,-0.001337,-0.001472,-0.001428,-0.001462,-0.001339,-0.001469,-0.001431,-0.001457,-0.00134,-0.001468,-0.001424,-0.001457,-0.00134,-0.001465,-0.001427,-0.001462,-0.001336,-0.001464,-0.001421,-0.001442,-0.001345,-0.00146,-0.001423,-0.001455,-0.001343,-0.001461,-0.001405,-0.001449,-0.001341,-0.001458,-0.001405,-0.001453,-0.001335,-0.001455,-0.00141,-0.001444,-0.001331,-0.001454,-0.00141,-0.001448,-0.001335,-0.001453,-0.001406,-0.001433,-0.001333,-0.001448,-0.001396,-0.001435,-0.001331,-0.001447,-0.001413,-0.001439,-0.001343,-0.001448,-0.001405,-0.00144,-0.001327,-0.001446,-0.001396,-0.001438,-0.001339,-0.001445,-0.001398,-0.001437,-0.001335,-0.001442,-0.001385,-0.001436,-0.001324,-0.001439,-0.001398,-0.001432,-0.001318,-0.001436,-0.001384,-0.001429,-0.001338,-0.001436,-0.001394,-0.001431,-0.0013,-0.001433,-0.001393,-0.001424,-0.00132,-0.00143,-0.001402,-0.001426,-0.001322,-0.00143,-0.001389,-0.001425,-0.001314,-0.001427,-0.001371,-0.00142,-0.00131,-0.001428,-0.001382,-0.001421,-0.001315,-0.001425,-0.001361,-0.00141,-0.001314,-0.001423,-0.001363,-0.001417,-0.001319,-0.001421,-0.001368,-0.001406,-0.001322,-0.00142,-0.00137,-0.001415,-0.001308,-0.001417,-0.001362,-0.001413,-0.0013,-0.001417,-0.001375,-0.001408,-0.001313,-0.001415,-0.00136,-0.001401,-0.001301,-0.001414,-0.001368,-0.00141,-0.001299,-0.001411,-0.00136,-0.001409,-0.001301,-0.001409,-0.001365,-0.001399,-0.001305,-0.001407,-0.001354,-0.001396,-0.001285,-0.001405,-0.001347,-0.00139,-0.001295,-0.001405,-0.00136,-0.001399,-0.001301,-0.001404,-0.001352,-0.001392,-0.00129,-0.001402,-0.001352,-0.001388,-0.001308,-0.001399,-0.001343,-0.001393,-0.001305,-0.001397,-0.001337,-0.001393,-0.001294,-0.001395,-0.001344,-0.001389,-0.001292,-0.001394,-0.001338,-0.001389,-0.001284,-0.001393,-0.001336,-0.001387,-0.001286,-0.00139,-0.001332,-0.001384,-0.001131,-0.001229,-0.001175,-0.001224,-0.001146,-0.001227,-0.001179,-0.001226,-0.001128,-0.001226,-0.001171,-0.001224,-0.001122,-0.001224,-0.001174,-0.001222,-0.001133,-0.001222,-0.001201,-0.001223,-0.001125,-0.00122,-0.001183,-0.001217,-0.001099,-0.001219,-0.001201,-0.001217,-0.001123,-0.001216,-0.001181,-0.001218,-0.001108,-0.001217,-0.001161,-0.001203,-0.001096,-0.001205,-0.001185,-0.001194,-0.001149,-0.0012,-0.001187,-0.001204,-0.001124,-0.001213,-0.001122,-0.001192,-0.001125,-0.001208,-0.00119,-0.001208,-0.001146,-0.001211,-0.001196,-0.001182,-0.001171,-0.001209,-0.001119,-0.001196,-0.001091,-0.001207,-0.001104,-0.001157,-0.001068,-0.001203,-0.001169,-0.001194,-0.001119,-0.001205,-0.001149,-0.001172,-0.001117,-0.001204,-0.001161,-0.001203,-0.001085,-0.001201,-0.001125,-0.001188,-0.00111,-0.001201,-0.001152,-0.001195,-0.001082,-0.001199,-0.001165,-0.001193,-0.001134,-0.001194,-0.00114,-0.001191,-0.001139,-0.001197,-0.001195,-0.001189,-0.001071,-0.001106,-0.00113,-0.001189,-0.001103,-0.001194,-0.00113,-0.001193,-0.001133,-0.001193,-0.001144,-0.001174,-0.001141,-0.001191,-0.00104,-0.001187,-0.00109,-0.001189,-0.00116,-0.001189,-0.001124,-0.001187,-0.001079,-0.001179,-0.001127,-0.001187,-0.001131,-0.001185,-0.001083,-0.001186,-0.001123,-0.00117,-0.001102,-0.001183,-0.001141,-0.001183,-0.001111,-0.001183,-0.001098,-0.001126,-0.001118,-0.001182,-0.001137,-0.001182,-0.001105,-0.001179,-0.001147,-0.001177,-0.001113,-0.001176,-0.001136,-0.001165,-0.001086,-0.001177,-0.001121,-0.001176,-0.001056,-0.001176,-0.001165,-0.001176,-0.001105,-0.001173,-0.001138,-0.00117,-0.001104,-0.001174,-0.001095,-0.001164,-0.00109,-0.001171,-0.001146,-0.001158,-0.001097,-0.001151,-0.001119,-0.00117,-0.0011,-0.00117,-0.001065,-0.001165,-0.001104,-0.001168,-0.00115,-0.001162,-0.001116,-0.001167,-0.001149,-0.001167,-0.001107,-0.001167,-0.001091,-0.001161,-0.001106,-0.001165,-0.001088,-0.001116,-0.001048,-0.001164,-0.001084,-0.001161,-0.00107,-0.001161,-0.001083,-0.001132,-0.001073,-0.00109,-0.00107,-0.001149,-0.001057,-0.001158,-0.001109,-0.001149,-0.001086,-0.001158,-0.001097,-0.00115,-0.001035,-0.001158,-0.001099,-0.001155,-0.0011,-0.001155,-0.00112,-0.001155,-0.001108,-0.001154,-0.001155,-0.001154,-0.001082,-0.001123,-0.00109,-0.001144,-0.001068,-0.001151,-0.001078,-0.001141,-0.001094,-0.001149,-0.001114,-0.001147,-0.001081,-0.001151,-0.000999,-0.00113,-0.001032,-0.001144,-0.001129,-0.001145,-0.001076,-0.001147,-0.001053,-0.00114,-0.001107,-0.001147,-0.001076,-0.001146,-0.00106,-0.001144,-0.001097,-0.00114,-0.001084,-0.001144,-0.001093,-0.000957,-0.001133,-0.001142,-0.001059,-0.001117,-0.001049,-0.00114,-0.001051,-0.001139,-0.001089,-0.001138,-0.0011,-0.00111,-0.001087,-0.001139,-0.0011,-0.001139,-0.001057,-0.001136,-0.001061,-0.001034,-0.000961,-0.001137,-0.001124,-0.001131,-0.001084,-0.001134,-0.001062,-0.001047,-0.001055,-0.001132,-0.001105,-0.001134,-0.001085,-0.001134,-0.001076,-0.001133,-0.001064,-0.001131,-0.000883,-0.001132,-0.001114,-0.00113,-0.001066,-0.001131,-0.001059,-0.00113,-0.001078,-0.001128,-0.00103,-0.001095,-0.001017,-0.001094,-0.001082,-0.001094,-0.001053,-0.001093,-0.001033,-0.001093,-0.001053,-0.00109,-0.001044,-0.001091,-0.001002,-0.001082,-0.00105,-0.001091,-0.00103,-0.00109,-0.001,-0.001086,-0.001011,-0.001088,-0.001025,-0.001088,-0.001037,-0.001088,-0.001,-0.001084,-0.000995,-0.001072,-0.00101,-0.001086,-0.001025,-0.001086,-0.000986,-0.001085,-0.001046,-0.001085,-0.00102,-0.00108,-0.000948,-0.001083,-0.001068,-0.001083,-0.001083,-0.001082,-0.001016,-0.001081,-0.000994,-0.001061,-0.001026,-0.001081,-0.001063,-0.001073,-0.001007,-0.001079,-0.001035,-0.001076,-0.000861,-0.001072,-0.00104,-0.001077,-0.000987,-0.001062,-0.001063,-0.001067,-0.001059,-0.001069,-0.000976,-0.001074,-0.001031,-0.001075,-0.001036,-0.001073,-0.001066,-0.001057,-0.000995,-0.000724,-0.001048,-0.001051,-0.000994,-0.001073,-0.001045,-0.001069,-0.001013,-0.001072,-0.001025],"imag":[0,-0.497243,0.018673,-0.020198,-0.017604,-0.430734,0.488347,-0.157997,-0.023562,0.260166,0.076547,0.124548,0.01569,0.070011,0.057046,-0.01783,-0.032054,0.083384,-0.011498,-0.047527,-0.003573,0.110977,-0.006572,0.006369,0.00763,0.001274,0.004114,-0.009236,0.000347,0.00093,0.004793,-0.003242,0.015217,0.037997,-0.00386,0.015361,0.014582,0.001194,0.005652,0.000463,-0.007904,-0.000293,0.00921,-0.013974,-0.006174,-0.006603,0.014409,0.003326,-0.004958,0.004583,0.00883,-0.009965,-0.002324,-0.037972,0.013709,0.005383,-0.005886,-0.002452,-0.000305,-0.002838,0.000542,-0.000667,0.002558,-0.000528,-0.003103,0.000582,0.001331,0.001201,0.005073,-0.002067,-0.000744,-0.002453,0.004466,0.008069,-0.009327,-0.001561,-0.006064,-0.002048,0.000781,-0.000858,-0.001096,0.000545,0.000719,0.000675,0.001862,0.00112,-0.00112,-0.00195,0.000839,-0.000938,-0.002301,-0.00161,-0.001311,-0.000934,-0.002205,0.001769,0.001188,-0.000577,-0.00041,-0.001239,0.001265,-0.001105,0.000534,0.000084,-0.001053,-0.000357,-0.000989,-0.001426,-0.000273,0.000981,0.000951,-0.000112,-0.000047,-0.000612,0.000828,-0.001537,0.000381,-0.000968,0.00064,0.000567,0.000455,-0.000374,-0.000633,0.00105,0.001184,-0.000106,-0.000103,-0.000525,-0.000327,-0.000055,0.000708,0.000173,-0.000066,0.000259,-0.000115,-0.00009,0.000234,-0.000299,0.000142,0.000701,0.000784,-0.00052,0.000193,-0.00052,0.00029,0.000448,-0.000103,-0.000102,-0.000335,0.000021,0.000142,0.000055,-0.000044,0.000113,0.000146,0.000098,0.000058,-0.000026,0.00001,0.000109,0.000077,0.000051,0.000039,0.000156,0.000058,-0.000233,-0.00017,-0.000126,-0.000047,-0.000045,-0.000231,0.000226,-0.000321,0.000305,0.000487,0.00006,-0.00032,0,-0.000052,-0.000099,0.000117,0.000026,-0.000122,0.000228,-0.000024,-0.000004,-0.000123,-0.000248,-0.000399,0.000292,0.000486,-0.000293,-0.000254,0.000197,0.000148,0.000095,-0.000256,0.000184,-0.000635,0.00038,-0.00015,0.000129,0.000024,0.000075,0.000548,0.000029,-0.000315,-0.000201,0.000002,-0.000206,0.000047,0.00015,-0.000116,0.000309,-0.000154,0.000334,-0.000049,0.000184,0.00023,-0.000446,-0.000186,-0.000176,-0.000149,0.000213,0.000029,0.000493,-0.00022,-0.000142,0.000205,0.00022,0.000266,0.000121,0.000077,-0.000119,-0.000065,0.000332,0.00124,-0.000203,-0.000139,-0.001462,0.000301,0.000314,-0.000219,-0.000098,-0.000252,0.000218,-0.000047,-0.000133,-0.000012,-0.000323,-0.000052,-0.000091,-0.000042,-0.000419,-0.000781,0.000569,-0.001397,-0.001408,0.001295,0.000453,-0.00025,0.000224,-0.00107,0.000972,0.001245,0.00057,-0.00107,0.000366,-0.00149,-0.001621,-0.001005,0.001505,-0.001444,-0.001488,-0.00149,0.001283,0.000922,0.001287,-0.000545,-0.001911,0.000747,0.00171,-0.000511,-0.001379,-0.001142,-0.000048,-0.00083,0.002135,0.000791,-0.001165,-0.001958,-0.002085,0.002916,0.002356,-0.002721,-0.002436,-0.000982,-0.001905,-0.001661,0.000379,0.000759,-0.002748,0.001937,-0.00155,-0.000709,-0.002839,-0.000282,-0.00259,-0.002592,-0.002557,-0.002248,-0.002205,-0.00223,-0.002452,-0.001017,-0.002122,-0.001801,-0.001912,-0.001346,-0.001617,-0.001279,-0.001147,-0.001273,-0.001177,-0.000927,-0.000984,-0.001199,-0.001172,-0.000972,-0.000978,-0.001241,-0.001251,-0.001019,-0.001005,-0.001287,-0.00131,-0.001055,-0.001013,-0.001321,-0.001356,-0.001078,-0.001015,-0.001352,-0.001484,-0.001168,-0.001078,-0.00146,-0.001522,-0.001178,-0.001073,-0.001477,-0.001546,-0.001189,-0.001062,-0.0015,-0.001575,-0.00123,-0.001086,-0.001551,-0.001645,-0.001233,-0.001075,-0.001565,-0.001662,-0.001223,-0.001063,-0.001572,-0.001684,-0.001233,-0.001049,-0.001581,-0.001688,-0.00123,-0.001033,-0.001683,-0.00181,-0.001304,-0.001079,-0.001686,-0.00182,-0.001296,-0.001065,-0.00169,-0.001822,-0.001293,-0.001043,-0.001686,-0.001831,-0.001277,-0.001011,-0.001681,-0.001836,-0.001274,-0.001001,-0.001692,-0.001835,-0.00127,-0.000987,-0.001684,-0.001835,-0.001257,-0.000967,-0.001736,-0.001891,-0.001289,-0.000969,-0.001746,-0.001899,-0.001281,-0.000955,-0.00172,-0.001889,-0.001269,-0.000939,-0.00173,-0.001889,-0.001258,-0.000917,-0.001721,-0.001894,-0.001239,-0.000897,-0.001718,-0.001889,-0.001246,-0.000882,-0.001708,-0.001884,-0.001225,-0.000859,-0.001693,-0.001886,-0.001216,-0.000834,-0.001692,-0.001882,-0.0012,-0.000822,-0.001676,-0.001818,-0.001154,-0.000767,-0.00162,-0.001815,-0.001147,-0.00076,-0.001617,-0.001807,-0.001135,-0.000731,-0.001605,-0.001803,-0.001092,-0.000704,-0.001555,-0.001743,-0.001072,-0.00068,-0.001543,-0.001741,-0.001065,-0.000664,-0.001538,-0.001736,-0.001051,-0.00064,-0.001526,-0.001722,-0.001047,-0.00064,-0.001518,-0.001713,-0.001039,-0.000614,-0.001511,-0.001709,-0.001027,-0.000595,-0.0015,-0.001708,-0.00102,-0.000581,-0.001488,-0.001699,-0.001004,-0.000572,-0.001478,-0.001691,-0.00099,-0.000553,-0.001478,-0.001689,-0.000976,-0.000538,-0.001469,-0.001674,-0.000977,-0.000526,-0.001466,-0.001669,-0.000969,-0.000519,-0.00146,-0.001661,-0.00095,-0.00049,-0.001405,-0.001663,-0.000943,-0.000485,-0.001425,-0.001647,-0.000943,-0.000461,-0.001429,-0.001646,-0.000916,-0.000446,-0.001395,-0.001637,-0.000911,-0.000446,-0.001396,-0.00163,-0.000908,-0.000429,-0.001386,-0.001626,-0.000897,-0.000412,-0.001386,-0.001615,-0.000889,-0.000382,-0.001381,-0.001605,-0.000887,-0.000375,-0.001367,-0.001601,-0.000869,-0.00037,-0.001362,-0.001596,-0.000867,-0.000361,-0.001342,-0.001596,-0.000846,-0.000356,-0.001337,-0.001581,-0.00086,-0.000336,-0.001335,-0.001578,-0.000843,-0.000324,-0.001318,-0.001573,-0.000833,-0.000302,-0.001301,-0.001569,-0.000811,-0.000312,-0.001301,-0.001557,-0.000816,-0.000307,-0.001291,-0.00155,-0.000803,-0.00029,-0.001296,-0.00154,-0.000778,-0.000255,-0.001239,-0.001497,-0.000769,-0.000249,-0.001238,-0.001482,-0.000758,-0.000234,-0.001221,-0.001483,-0.000746,-0.000226,-0.001221,-0.001469,-0.000736,-0.000236,-0.001203,-0.001467,-0.000731,-0.000221,-0.001179,-0.001439,-0.000736,-0.000213,-0.001188,-0.001444,-0.000741,-0.000186,-0.001188,-0.001444,-0.000726,-0.000201,-0.001148,-0.001435,-0.000726,-0.000173,-0.001178,-0.001422,-0.000704,-0.000168,-0.001131,-0.001415,-0.000696,-0.000176,-0.00115,-0.001412,-0.000666,-0.000158,-0.001127,-0.001415,-0.000663,-0.000151,-0.001143,-0.001394,-0.000688,-0.000128,-0.00113,-0.001384,-0.000668,-0.000123,-0.001127,-0.001402,-0.000703,-0.000108,-0.0011,-0.001387,-0.000651,-0.000131,-0.001103,-0.001381,-0.00067,-0.00006,-0.00109,-0.001374,-0.000661,-0.000103,-0.001025,-0.001363,-0.000623,-0.000063,-0.001075,-0.001356,-0.000598,-0.000078,-0.000877,-0.001389,-0.000535,-0.000065,-0.001032,-0.001474,-0.000342,-0.000065,-0.001105,-0.001379,-0.000598,0.000035,-0.001045,-0.001303,-0.00059,-0.000055,-0.000754,-0.001445,-0.000633,-0.00005,-0.000703,-0.001223,-0.000535,-0.000005,-0.001015,-0.001313,-0.000605,0.000008,-0.001316,-0.001306,-0.000568,-0.000028,-0.001002,-0.001299,-0.000573,-0.000018,-0.000947,-0.001301,-0.000565,0.000018,-0.000982,-0.001314,-0.000565,-0.000018,-0.000972,-0.001299,-0.000568,0.000005,-0.000987,-0.001266,-0.000552,0.000015,-0.000959,-0.001279,-0.000557,0.000025,-0.000967,-0.001299,-0.00057,0.000013,-0.000989,-0.001261,-0.00055,0.000062,-0.001065,-0.001244,-0.000554,0.000034,-0.000956,-0.001269,-0.000542,0.000049,-0.000945,-0.001251,-0.000554,0.000083,-0.000927,-0.001269,-0.000529,0.00007,-0.000919,-0.001254,-0.000534,0.000057,-0.000927,-0.001251,-0.000503,0.000075,-0.000938,-0.001212,-0.000508,0.000083,-0.000938,-0.001239,-0.000518,0.000073,-0.00091,-0.001217,-0.00051,0.00006,-0.000866,-0.001233,-0.000502,0.000073,-0.000858,-0.001215,-0.0005,0.000073,-0.00086,-0.001225,-0.000489,0.000093,-0.000863,-0.001182,-0.000482,0.00014,-0.000888,-0.00121,-0.000489,0.000104,-0.000891,-0.001168,-0.000492,0.000142,-0.000852,-0.00119,-0.000464,0.000101,-0.000822,-0.001194,-0.000472,0.000117,-0.000803,-0.001178,-0.000471,0.000145,-0.000893,-0.001179,-0.000474,0.000145,-0.000837,-0.001178,-0.000451,0.000127,-0.000829,-0.001166,-0.000451,0.000137,-0.000824,-0.001155,-0.000438,0.000153,-0.000821,-0.00116,-0.000443,0.000137,-0.000811,-0.00113,-0.000448,0.000124,-0.000769,-0.00115,-0.00044,0.000155,-0.000767,-0.001135,-0.00044,0.000145,-0.000803,-0.001157,-0.000435,0.000166,-0.000785,-0.001145,-0.000435,0.000184,-0.000779,-0.001137,-0.000445,0.000176,-0.000782,-0.001135,-0.000422,0.000184,-0.000751,-0.001124,-0.00042,0.000187,-0.000753,-0.001123,-0.000422,0.000174,-0.000746,-0.001114,-0.000417,0.000174,-0.000764,-0.001114,-0.000414,0.000205,-0.000748,-0.001103,-0.000409,0.000184,-0.000736,-0.001091,-0.000409,0.00021,-0.000723,-0.001091,-0.000396,0.000199,-0.000733,-0.001122,-0.000389,0.000215,-0.000733,-0.001093,-0.000396,0.00021,-0.000736,-0.001091,-0.000396,0.000212,-0.000712,-0.001091,-0.000383,0.000197,-0.00073,-0.0011,-0.000399,0.000218,-0.000707,-0.001079,-0.000372,0.000228,-0.000722,-0.001047,-0.000388,0.000218,-0.000707,-0.001076,-0.000379,0.000218,-0.0007,-0.001056,-0.000379,0.000205,-0.000672,-0.001067,-0.000372,0.000199,-0.000688,-0.00106,-0.000366,0.000228,-0.000658,-0.001076,-0.000369,0.000234,-0.000671,-0.001024,-0.000353,0.000241,-0.000677,-0.001041,-0.000366,0.000228,-0.000697,-0.00104,-0.00034,0.000257,-0.000684,-0.001032,-0.00035,0.000247,-0.000649,-0.001033,-0.000331,0.000247,-0.000648,-0.001031,-0.00034,0.000251,-0.000603,-0.001018,-0.000341,0.00027,-0.000607,-0.001021,-0.000356,0.000257,-0.000594,-0.001015,-0.000347,0.000254,-0.000616,-0.000989,-0.000347,0.000257,-0.000603,-0.001005,-0.000328,0.000276,-0.000617,-0.001005,-0.000315,0.00026,-0.00063,-0.000996,-0.000302,0.000267,-0.00062,-0.000989,-0.000331,0.000289,-0.000607,-0.001005,-0.000311,0.000276,-0.000613,-0.00098,-0.000308,0.00028,-0.000594,-0.001008,-0.000321,0.000302,-0.000584,-0.000972,-0.000324,0.000279,-0.000562,-0.000977,-0.000305,0.000273,-0.000575,-0.000976,-0.000302,0.000266,-0.000562,-0.001017,-0.000305,0.000308,-0.000591,-0.000991,-0.000327,0.000286,-0.000575,-0.000986,-0.000302,0.000324,-0.000523,-0.000945,-0.000289,0.000273,-0.000626,-0.001002,-0.000308,0.000318,-0.000629,-0.000964,-0.000289,0.000273,-0.000498,-0.000957,-0.000295,0.000299,-0.000337,-0.000954,-0.000308,0.000331,-0.000565,-0.000947,-0.000299,0.000254,-0.000527,-0.000944,-0.000276,0.000279,-0.000553,-0.000944,-0.000273,0.000318,-0.000571,-0.000953,-0.000283,0.000308,-0.00052,-0.000919,-0.000271,0.000274,-0.000505,-0.000906,-0.000268,0.000314,-0.000508,-0.000932,-0.000274,0.000321,-0.000492,-0.000893,-0.000286,0.000296,-0.000479,-0.000922,-0.000265,0.000302,-0.000542,-0.000881,-0.000249,0.00033,-0.000467,-0.000906,-0.000258,0.000321,-0.000452,-0.000872,-0.000252,0.000299,-0.000499,-0.000884,-0.000265,0.000339,-0.000501,-0.000891,-0.000265,0.000327,-0.000498,-0.000893,-0.000258,0.000318,-0.000498,-0.000888,-0.000243,0.000324,-0.000486,-0.000871,-0.000243,0.00033,-0.00048,-0.000869,-0.000246,0.000321,-0.000498,-0.000853,-0.00024,0.000297,-0.000476,-0.000872,-0.000232,0.00031,-0.000428,-0.000887,-0.000249,0.000323,-0.000441,-0.000882,-0.000253,0.000349,-0.000454,-0.00087,-0.000231,0.000349,-0.00048,-0.000859,-0.000232,0.000336,-0.000436,-0.000865,-0.000223,0.000332,-0.000475,-0.000842,-0.000245,0.000336,-0.000423,-0.000834,-0.000227,0.000345,-0.000437,-0.000833,-0.000231,0.000331,-0.000419,-0.000855,-0.000214,0.000336,-0.000432,-0.00083,-0.000231,0.000358,-0.000411,-0.000833,-0.000218,0.000349,-0.00041,-0.000834,-0.000227,0.000353,-0.000449,-0.000837,-0.00021,0.000336,-0.000414,-0.000852,-0.000205,0.000376,-0.000415,-0.000821,-0.000201,0.000345,-0.000393,-0.000812,-0.000222,0.000363,-0.000437,-0.000798,-0.000227,0.000354,-0.000415,-0.000825,-0.000218,0.000362,-0.000401,-0.000852,-0.000205,0.000354,-0.000358,-0.000829,-0.000205,0.000375,-0.00041,-0.000833,-0.00021,0.00038,-0.000397,-0.000795,-0.000183,0.000371,-0.000411,-0.000722,-0.000181,0.000321,-0.00039,-0.000722,-0.000189,0.000301,-0.000347,-0.000707,-0.000166,0.000324,-0.000305,-0.000695,-0.000185,0.000328,-0.000313,-0.000722,-0.000174,0.000293,-0.000321,-0.000676,-0.000151,0.000348,-0.000316,-0.000679,-0.000178,0.000317,-0.000309,-0.000698,-0.000182,0.000317,-0.000301,-0.000699,-0.000201,0.000332,-0.000305,-0.000671,-0.000166,0.00034,-0.000317,-0.000707,-0.00017,0.000347,-0.000352,-0.000695,-0.000158,0.000348,-0.000293,-0.000688,-0.000139,0.000328,-0.000348,-0.000679,-0.000143,0.000332,-0.000367,-0.00069,-0.000143,0.000328,-0.000375,-0.000664,-0.00015,0.000297,-0.000332,-0.000657,-0.000158,0.000359,-0.000274,-0.000671,-0.000108,0.00032,-0.000413,-0.000698,-0.000162,0.000328,-0.000305,-0.000672,-0.000162,0.000355,-0.000398,-0.000657,-0.000162,0.000382,-0.000263,-0.000676,-0.000143,0.000386,-0.000305,-0.000699,-0.000116,0.000332,-0.000394,-0.000676,-0.000139,0.000332,-0.000243,-0.000664,-0.000151,0.000301,-0.000216,-0.000667,-0.000181,0.000325,-0.000316,-0.000668,-0.000143,0.000305,-0.000324,-0.000641,-0.000153,0.000353,-0.00028,-0.000686,-0.000126,0.000354,-0.000305,-0.000664,-0.00017,0.00038,-0.00031,-0.000654,-0.000131,0.000362,-0.000258,-0.000637,-0.000131,0.000258,-0.000214,-0.000659,-0.000113,0.00035,-0.000222,-0.00055,-0.000127,0.000498,-0.000249,-0.000668,-0.000275,0.00055,-0.000314,-0.000668,-0.000184,0.000336,-0.000126,-0.000634,-0.000113,0.000354,-0.00021,-0.000524,-0.000227,0.000305,-0.000175,-0.00051,-0.000087,0.000485,-0.000275,-0.000571,-0.000162,0.000327,-0.000301,-0.000799,-0.000105,0.000371,-0.000266,-0.000602,-0.000109,0.000332,-0.00017,-0.000633,-0.0001,0.000336,-0.000275,-0.000607,-0.00014,0.000366,-0.000262,-0.000668,-0.000127,0.000349,-0.000296,-0.000589,-0.000131,0.000354,-0.000283,-0.000624,-0.000109,0.000345,-0.000292,-0.000607,-0.000105,0.000323,-0.000271,-0.000682,-0.000109,0.00038,-0.000144,-0.000773,-0.000157,0.000385,-0.000122,-0.000632,-0.000135,0.000323,-0.00024,-0.000633,-0.000135,0.000267,-0.000127,-0.00065,-0.000092,0.000327,-0.000331,-0.000642,-0.000105,0.000427,-0.000205,-0.000643,-0.000109,0.00034,-0.000253,-0.000606,-0.000122,0.00035,-0.00024,-0.000607,-0.0001,0.000314,-0.000162,-0.000628,-0.000149,0.000371,-0.000188,-0.000625,-0.000113,0.000371,-0.000214,-0.000615,-0.000118,0.000379,-0.000231,-0.000672,-0.000083,0.000397,-0.000162,-0.000597,-0.000122,0.000385,-0.000301,-0.000607,-0.000118,0.000357,-0.000196,-0.000641,-0.000052,0.000358,-0.000188,-0.000625,-0.000096,0.000341,-0.000302,-0.000593,-0.000105,0.000341,-0.00024,-0.000625,-0.000096,0.000367,-0.000183,-0.000615,-0.000109,0.000345,-0.000209,-0.000607,-0.000092,0.000367,-0.000192,-0.000602,-0.0001,0.000345,-0.000135,-0.000607,-0.000092,0.000363,-0.000262,-0.000581,-0.000113,0.000345,-0.000157,-0.00058,-0.000083,0.000406,-0.000196,-0.000581,-0.000087,0.000397,-0.00014,-0.000589,-0.000105,0.000371,-0.000205,-0.000594,-0.000087,0.000367,-0.000157,-0.00058,-0.000083,0.000371,-0.000245,-0.000581,-0.000122,0.000401,-0.000222,-0.00058,-0.000109,0.000327,-0.000179,-0.000545,-0.000074,0.000353,-0.000153,-0.00058,-0.000074,0.00038,-0.000157,-0.000545,-0.000057,0.000367,-0.000144,-0.00055,-0.000079,0.000406,-0.000144,-0.000572,-0.000087,0.00035,-0.000157,-0.000581,-0.0001,0.000397,-0.000166,-0.000529,-0.00007,0.00035,-0.000135,-0.000611,-0.000092,0.000349,-0.000183,-0.000564,-0.000109,0.000301,-0.000148,-0.000554,-0.000083,0.000349,-0.000136,-0.000567,-0.000105,0.000406,-0.00017,-0.000572,-0.000057,0.000362,-0.00014,-0.000555,-0.000079,0.000428,-0.000214,-0.000554,-0.000083,0.000415,-0.000148,-0.000537,-0.000092,0.000393,-0.000218,-0.000524,-0.000066,0.000379,-0.000127,-0.000554,-0.000087,0.0004,-0.000125,-0.000567,-0.00006,0.000344,-0.000158,-0.000533,-0.00007,0.000394,-0.000204,-0.000557,-0.000046,0.000357,-0.000107,-0.000557,-0.00007,0.000381,-0.000098,-0.000548,-0.00007,0.000357,-0.000177,-0.000534,-0.000079,0.000389,-0.00019,-0.000575,-0.000093,0.000409,-0.000213,-0.000548,-0.000056,0.000353,-0.00013,-0.00053,-0.000005,0.000376,-0.000181,-0.000552,-0.000046,0.000372,-0.000195,-0.000501,-0.00006,0.000395,-0.000139,-0.000506,-0.000074,0.000409,-0.000116,-0.000529,-0.000079,0.00038,-0.000139,-0.00053,-0.000074,0.000395,-0.00013,-0.000543,-0.000042,0.000394,-0.00013,-0.000534,-0.00007,0.000404,-0.000139,-0.000484,-0.000049,0.000362,-0.000111,-0.000444,-0.000053,0.000345,-0.000066,-0.000484,-0.000041,0.000366,-0.00007,-0.000493,-0.000058,0.000349,-0.000074,-0.000464,-0.00007,0.000234,-0.000033,-0.00048,-0.000074,0.000308,-0.000107,-0.000533,-0.00007,0.000217,-0.000086,-0.000476,-0.000094,0.000303,-0.000035,-0.000506,-0.000044,0.000367,-0.000187,-0.000528,-0.00017,0.000275,-0.000232,-0.000397,0.000192,0.000258,-0.000157,-0.000459,-0.000031,0.000463,-0.000227,-0.000453,-0.000105,0.000231,-0.0001,-0.000394,-0.000031,0.000188,-0.000262,-0.000306,-0.000026,0.000459,-0.000175,-0.000519,-0.000057,0.000489,-0.000345,-0.000562,-0.000092,0.000297,-0.000171,-0.00045,0.000017,0.000363,-0.00028,-0.00045,-0.000031,0.000319,0.000026,-0.000519,-0.000057,0.000423,-0.000179,-0.000459,-0.000017,0.00034,-0.000118,-0.000519,-0.000044,0.000284,-0.000118,-0.000388,-0.0001,0.000367,-0.000131,-0.000371,0.000017,-0.00007,-0.000131,-0.000531,0.000455,0.000388,-0.000118,-0.000458,-0.000017,0.000384,0.000048,-0.000375,0.000017,0.000336,-0.000209,-0.000345,-0.000031,0.000581,-0.000096,-0.000479,-0.000057,0.000266,-0.000022,-0.000388,-0.000061,0.000498,-0.000148,-0.000376,-0.000028,0.000362,-0.000073,-0.000486,-0.000039,0.00038,-0.000189,-0.000436,0.000061,0.000317,-0.000061,-0.000408,-0.000045,0.00044,-0.000362,-0.000386,-0.000022,0.000323,0.000006,-0.000418,-0.000061,0.00028,0.000089,-0.000392,-0.000095,0.000317,-0.000184,-0.000457,-0.00005,0.000362,-0.000067,-0.00052,-0.000039,0.000167,-0.000039,-0.000402,-0.000073,0.000296,0.000106,-0.000401,-0.000022,0.000424,-0.00015,-0.000436,-0.000067,0.000251,-0.000185,-0.000412,0.000218,0.000345,-0.000061,-0.000402,0.000028,0.000485,-0.000111,-0.000385,-0.000045,0.000212,-0.000128,-0.000346,0.00005,0.000206,-0.000011,-0.000369,-0.000017,0.000414,-0.000106,-0.000369,0.000017,0.000418,-0.000335,-0.000507,-0.000022,0.000425,-0.000084,-0.000457,0.000061,0.000424,-0.000262,-0.000447,-0.000402,0.000451,0.000167,-0.000481,-0.000072,0.00034,-0.000162,-0.000407,0.000062,0.000373,-0.00014,-0.00052,0.000011,0.000363,0.000067,-0.000358,-0.000061,0.00029,-0.000061,-0.00033,0.00005,0.000022,0.000045,-0.000402,0.000268,0.00038,-0.000151,-0.000436,-0.000061,0.000408,0.000162,-0.000363,0.000084,0.00029,-0.0001,-0.000396,-0.000006,0.00057,-0.000212,-0.000507,-0.000112,0.000212,-0.000089,-0.000401,-0.000056,0.000457,-0.000134,-0.000302,0.000022,0.000396,0.000006,-0.000435,-0.000056,0.000329,-0.000112,-0.000369,-0.000039,0.00034,-0.000627,-0.000156,0.000056,0.000429,-0.00024,-0.000452,0.000078,0.000447,0.000078,-0.000341,-0.000084,0.000302,0.000262,-0.000345,-0.000039,0.000296,0,-0.000425,-0.000084,0.000413,0.000475,-0.000609,-0.000017,0.000173,0.000117,-0.000341,-0.000078,0.000403,0.00044,-0.000419,-0.000089,0.000257,0.000017,-0.00033,-0.000034,0.000357,-0.000045,-0.00039,0.000061,0.00071,0,-0.000201,0.000067,0.000379,-0.000006,-0.000396,0.000028,0.000341,-0.000073,-0.000374,0.000038,0.000406,-0.000022,-0.000162,-0.000005,0.000297,-0.000038,-0.000357,0,0.000292,0.000076,-0.000319,0.000054,0.000433,0.000141,-0.000298,0.000011,0.000358,0,-0.000433,-0.000086,0.000406,0.00006,-0.000369,-0.000027,0.00033,-0.000022,-0.000427,0.000087,0.000438,-0.000179,-0.0004,0.000043,0.000358,-0.000016,-0.000455,0.000016,0.000287,-0.000011,-0.000367,0.000092,0.000526,0.000032,-0.000184,-0.000022,0.000011,-0.000038,-0.000373,-0.000038,0.000427,0.000211,-0.000342,0.000016,0.000195,0.000125,-0.00039,-0.000038,0.000309,-0.000087,-0.00065,-0.000124,0.000287,-0.000049,-0.000434,0.000184,0.000179,-0.000152,-0.000195,0.00013,0.000455,-0.000076,-0.000309,0.000043,0.000288,-0.000076,-0.000141,-0.000195,0.000406,-0.000794,-0.000232,0.000217,0.000405,0,-0.000244,0.000092,0.000352,-0.000011,-0.000314]},
      organ_3:{"real":[0,0,-0.06072,0.030357,-0.015136,0.006684,-0.003512,0.002544,-0.002455,0.002315,-0.001264,0.004643,-0.000089,0.000353,-0.000165,0.000152,-0.000145,0.000184,-0.000123,0.000216,-0.000135,0.000222,-0.000219,0.000066,-0.000701,0.000387,-0.000125,0.000341,-0.000117,0.004817,-0.000568,0.003995,-0.000035,0.000438,-0.00028,0.000426,-0.000038,0.000078,-0.000108,0.000272,-0.000161,0.000111,-0.000165,0.000191,-0.000156,0.000209,-0.000072,0.000054,-0.000111,0.001741,-0.000161,0.001192,-0.000127,0.000053,-0.000044,0.000062,-0.000095,0.00002,-0.000102,0.000148,-0.000051,0.00015,-0.0001,0.000096,-0.000095,0.000115,-0.000081,0.000062,-0.000022,0.000134,-0.00008,0.000184,-0.000018,0.000023,-0.000044,0.000049,-0.000057,0.000024,-0.000033,0.000035,-0.000057,0.000031,-0.000044,0.000043,-0.00001,0.000004,-0.000062,0.000016,-0.00005,0.000062,-0.000051,0.00009,-0.000036,0.000029,-0.00005,0.000029,-0.000025,0.000035,-0.000036,0.000031,-0.000028,0.000038,-0.000064,0.000014,-0.000031,0.000025,-0.000042,0.000032,-0.000045,0.000076,-0.000025,0.000021,-0.000029,0.000057,-0.000019,0.000003,-0.000039,0.000062,-0.000035,0.000027,-0.000024,0.000003,-0.000051,0.000041,-0.000047,0.000043,-0.000039,0.000036,-0.000045,0.000025,-0.000067,0.000029,-0.000021,0.000022,-0.000038,0.000047,-0.000029,0.000021,-0.000037,0.000022,-0.000047,0.000017,-0.000051,0.000041,-0.000031,0.000025,-0.000013,0.000018,-0.000041,0.000015,-0.000018,0.000015,-0.000022,0.00003,-0.00003,0.000021,-0.000027,0.000044,-0.000023,0.000019,-0.000024,0.00001,-0.00002,0.000045,-0.000038,0.000014,-0.000017,0.000022,-0.000025,0.00002,-0.00001,0.000025,-0.000004,0.000008,-0.000013,0.000012,-0.000028,0.000023,-0.000022,0.000027,-0.000008,0.000021,-0.000016,0.000007,-0.000022,0.000025,-0.000008,0.000005,-0.000005,0.000024,-0.000025,0.000015,-0.000017,0.000015,-0.000012,0.000027,-0.000023,0.000033,-0.000004,0.000018,-0.000026,0.000013,-0.000012,0.000017,-0.000021,0.000004,-0.000015,0.000013,-0.000002,0.000018,-0.000011,0.000009,-0.000016,0.000007,-0.000009,0.000007,-0.000009,0.00001,-0.000018,0.000027,-0.000011,0.000009,-0.000012,0.000015,-0.000019,0.000006,-0.000008,0.00001,-0.000007,0.000013,-0.000005,0.000008,-0.000018,0.000016,-0.000015,0.000007,-0.000011,0.000018,-0.000012,0.00001,-0.000019,0.000008,-0.000008,0.000005,-0.000001,0.000016,-0.000008,0.000011,-0.000002,0.000008,-0.000013,0.000019,-0.000005,0.00001,-0.000012,0.000015,-0.000016,0.000017,-0.000013,0.000007,-0.000013,0.000022,-0.000012,0.000015,-0.000012,0.00001,-0.000009,0.000016,-0.000012,0.000007,-0.000008,0.000011,-0.000007,0.000015,-0.000005,0.000008,-0.000001,0.000009,-0.000015,0.000001,-0.000012,0.000013,-0.000012,0.000007,-0.000013,0.000011,-0.000013,0.000006,-0.000008,0.000012,-0.000005,0.000004,-0.000005,0.000006,-0.000013,0.000012,-0.00001,0.000006,-0.000007,0.000016,-0.00001,0.000006,-0.000006,0.000007,-0.000007,0.000009,-0.000009,0.000009,-0.000008,0.000009,-0.000008,0.000008,-0.000008,0.000007,-0.000008,0.000008,-0.000008,0.000008,-0.000008,0.000008,-0.000008,0.000008,-0.000008,0.000007,-0.000007,0.000007,-0.000007,0.000007,-0.000007,0.000007,-0.000007,0.000007,-0.000007,0.000007,-0.000007,0.000007,-0.000007,0.000007,-0.000007,0.000007,-0.000007,0.000007,-0.000007,0.000007,-0.000007,0.000007,-0.000007,0.000007,-0.000007,0.000007,-0.000007,0.000007,-0.000007,0.000007,-0.000007,0.000007,-0.000007,0.000007,-0.000007,0.000007,-0.000007,0.000007,-0.000007,0.000007,-0.000007,0.000007,-0.000006,0.000006,-0.000006,0.000006,-0.000006,0.000006,-0.000006,0.000006,-0.000006,0.000006,-0.000006,0.000006,-0.000006,0.000006,-0.000006,0.000006,-0.000006,0.000006,-0.000006,0.000006,-0.000006,0.000006,-0.000006,0.000006,-0.000006,0.000006,-0.000006,0.000006,-0.000006,0.000006,-0.000006,0.000006,-0.000006,0.000006,-0.000006,0.000006,-0.000006,0.000006,-0.000006,0.000006,-0.000006,0.000006,-0.000006,0.000006,-0.000006,0.000006,-0.000006,0.000006,-0.000006,0.000006,-0.000006,0.000006,-0.000006,0.000006,-0.000006,0.000006,-0.000006,0.000006,-0.000006,0.000006,-0.000005,0.000005,-0.000005,0.000005,-0.000005,0.000005,-0.000005,0.000005,-0.000005,0.000005,-0.000005,0.000005,-0.000005,0.000005,-0.000005,0.000005,-0.000005,0.000005,-0.000005,0.000005,-0.000005,0.000005,-0.000005,0.000005,-0.000005,0.000005,-0.000005,0.000005,-0.000005,0.000005,-0.000005,0.000005,-0.000005,0.000005,-0.000005,0.000005,-0.000005,0.000005,-0.000005,0.000005,-0.000005,0.000005,-0.000005,0.000005,-0.000005,0.000005,-0.000005,0.000005,-0.000005,0.000005,-0.000005,0.000005,-0.000005,0.000005,-0.000005,0.000005,-0.000005,0.000005,-0.000005,0.000005,-0.000005,0.000005,-0.000005,0.000005,-0.000005,0.000005,-0.000005,0.000005,-0.000005,0.000005,-0.000005,0.000005,-0.000005,0.000005,-0.000005,0.000005,-0.000005,0.000005,-0.000005,0.000004,-0.000004,0.000004,-0.000004,0.000004,-0.000004,0.000004,-0.000004,0.000004,-0.000004,0.000004,-0.000004,0.000004,-0.000004,0.000004,-0.000004,0.000004,-0.000004,0.000004,-0.000004,0.000004,-0.000004,0.000004,-0.000004,0.000004,-0.000004,0.000004,-0.000004,0.000004,-0.000004,0.000004,-0.000004,0.000004,-0.000004,0.000004,-0.000004,0.000004,-0.000004,0.000004,-0.000004,0.000004,-0.000004,0.000004,-0.000004,0.000004,-0.000004,0.000004,-0.000004,0.000004,-0.000004,0.000004,-0.000004,0.000004,-0.000004,0.000004,-0.000004,0.000004,-0.000004,0.000004,-0.000004,0.000004,-0.000004,0.000004,-0.000004,0.000004,-0.000004,0.000004,-0.000004,0.000004,-0.000004,0.000004,-0.000004,0.000004,-0.000004,0.000004,-0.000004,0.000004,-0.000004,0.000004,-0.000004,0.000004,-0.000004,0.000004,-0.000004,0.000004,-0.000004,0.000004,-0.000004,0.000004,-0.000004,0.000004,-0.000004,0.000004,-0.000004,0.000004,-0.000004,0.000004,-0.000004,0.000004,-0.000003,0.000003,-0.000003,0.000003,-0.000003,0.000003,-0.000003,0.000003,-0.000003,0.000003,-0.000003,0.000003,-0.000003,0.000003,-0.000003,0.000003,-0.000003,0.000003,-0.000003,0.000003,-0.000003,0.000003,-0.000003,0.000003,-0.000003,0.000003,-0.000003,0.000003,-0.000003,0.000003,-0.000003,0.000003,-0.000003,0.000003,-0.000003,0.000003,-0.000003,0.000003,-0.000003,0.000003,-0.000003,0.000003,-0.000003,0.000003,-0.000003,0.000003,-0.000003,0.000003,-0.000003,0.000003,-0.000003,0.000003,-0.000003,0.000003,-0.000003,0.000003,-0.000003,0.000003,-0.000003,0.000003,-0.000003,0.000003,-0.000003,0.000003,-0.000003,0.000003,-0.000003,0.000003,-0.000003,0.000003,-0.000003,0.000003,-0.000003,0.000003,-0.000003,0.000003,-0.000003,0.000003,-0.000003,0.000003,-0.000003,0.000003,-0.000003,0.000003,-0.000003,0.000003,-0.000003,0.000003,-0.000003,0.000003,-0.000003,0.000003,-0.000003,0.000003,-0.000003,0.000003,-0.000003,0.000003,-0.000003,0.000003,-0.000003,0.000003,-0.000003,0.000003,-0.000003,0.000003,-0.000003,0.000003,-0.000003,0.000003,-0.000003,0.000003,-0.000003,0.000003,-0.000003,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002],"imag":[0,0.168526,0,0,0,0,0,0,0,0,0,0.000001,0,0,0,0,0,0,0,0,0,0,0,0,-0.000001,0,0,0,0,0.000006,-0.000001,0.000006,0,0.000001,0,0.000001,0,0,0,0.000001,0,0,0,0.000001,0,0.000001,0,0,0,0.000006,-0.000001,0.000005,-0.000001,0,0,0,0,0,-0.000001,0.000001,0,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0,0,0.000001,-0.000001,0.000001,0,0,0,0,0,0,0,0,-0.000001,0,0,0,0,0,-0.000001,0,-0.000001,0.000001,-0.000001,0.000001,0,0,-0.000001,0,0,0,-0.000001,0,0,0.000001,-0.000001,0,-0.000001,0,-0.000001,0.000001,-0.000001,0.000001,0,0,-0.000001,0.000001,0,0,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000002,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000002,0.000001,-0.000001,0.000001,0,0.000001,-0.000001,0.000001,-0.000001,0,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000002,-0.000001,0.000001,-0.000001,0,-0.000001,0.000002,-0.000002,0.000001,-0.000001,0.000001,-0.000001,0.000001,0,0.000001,0,0,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,0,0.000001,-0.000001,0,-0.000001,0.000001,0,0,0,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000002,-0.000001,0.000002,0,0.000001,-0.000002,0.000001,-0.000001,0.000001,-0.000001,0,-0.000001,0.000001,0,0.000001,-0.000001,0.000001,-0.000001,0,-0.000001,0,-0.000001,0.000001,-0.000001,0.000002,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0,-0.000001,0.000001,-0.000001,0.000001,0,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000002,-0.000001,0.000001,-0.000002,0.000001,-0.000001,0,0,0.000001,-0.000001,0.000001,0,0.000001,-0.000001,0.000002,-0.000001,0.000001,-0.000001,0.000001,-0.000002,0.000002,-0.000001,0.000001,-0.000001,0.000002,-0.000001,0.000002,-0.000001,0.000001,-0.000001,0.000002,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000002,-0.000001,0.000001,0,0.000001,-0.000002,0,-0.000001,0.000001,-0.000001,0.000001,-0.000002,0.000001,-0.000002,0.000001,-0.000001,0.000001,-0.000001,0,-0.000001,0.000001,-0.000002,0.000002,-0.000001,0.000001,-0.000001,0.000002,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000003,0.000002,-0.000003,0.000003,-0.000003,0.000003,-0.000003,0.000003,-0.000003,0.000003,-0.000003,0.000003,-0.000003,0.000003,-0.000003,0.000003,-0.000003,0.000003,-0.000003,0.000003,-0.000003,0.000003,-0.000003,0.000003,-0.000003,0.000003,-0.000003,0.000003,-0.000003,0.000003,-0.000003,0.000003,-0.000003,0.000003,-0.000003,0.000003,-0.000003,0.000003,-0.000003,0.000003,-0.000003,0.000003,-0.000003,0.000003,-0.000003,0.000003,-0.000003,0.000003,-0.000003,0.000003,-0.000003,0.000003,-0.000003,0.000003,-0.000003,0.000003,-0.000003,0.000003,-0.000003,0.000003,-0.000003,0.000003,-0.000003,0.000003,-0.000003,0.000003,-0.000003,0.000003,-0.000003,0.000003,-0.000003,0.000003,-0.000003,0.000003,-0.000003,0.000003,-0.000003,0.000003,-0.000003,0.000003,-0.000003,0.000003,-0.000003,0.000003,-0.000003,0.000003,-0.000003,0.000003,-0.000003,0.000003,-0.000003,0.000003,-0.000003,0.000003,-0.000003,0.000003,-0.000003,0.000003,-0.000003,0.000003,-0.000003,0.000003,-0.000003,0.000003,-0.000003,0.000003,-0.000003,0.000003,-0.000003,0.000003,-0.000003,0.000003,-0.000003,0.000003,-0.000003,0.000003,-0.000003,0.000003,-0.000003,0.000003,-0.000003,0.000003,-0.000003,0.000003,-0.000003,0.000003,-0.000003,0.000003,-0.000003,0.000003,-0.000003,0.000003,-0.000003,0.000003,-0.000003,0.000003,-0.000003,0.000003,-0.000003,0.000003,-0.000003,0.000003,-0.000003,0.000003,-0.000003,0.000003,-0.000003,0.000003,-0.000003,0.000003,-0.000003,0.000003,-0.000003,0.000003,-0.000003,0.000003,-0.000003,0.000003,-0.000003,0.000003,-0.000003,0.000003,-0.000003,0.000003,-0.000003,0.000003,-0.000003,0.000003,-0.000003,0.000003,-0.000003,0.000003,-0.000003,0.000003,-0.000003,0.000003,-0.000003,0.000003,-0.000003,0.000003,-0.000003,0.000003,-0.000003,0.000003,-0.000003,0.000003,-0.000003,0.000003,-0.000003,0.000003,-0.000003,0.000003,-0.000003,0.000003,-0.000003,0.000003,-0.000003,0.000003,-0.000003,0.000003,-0.000003,0.000003,-0.000003,0.000003,-0.000003,0.000003,-0.000003,0.000003,-0.000003,0.000003,-0.000003,0.000003,-0.000003,0.000003,-0.000003,0.000003,-0.000003,0.000003,-0.000003,0.000003,-0.000003,0.000003,-0.000003,0.000003,-0.000003,0.000003,-0.000003,0.000003,-0.000003,0.000003,-0.000003,0.000003,-0.000003,0.000003,-0.000003,0.000003,-0.000003,0.000003,-0.000003,0.000003,-0.000003,0.000003,-0.000003,0.000003,-0.000003,0.000003,-0.000003,0.000003,-0.000003,0.000003,-0.000003,0.000003,-0.000003,0.000003,-0.000003,0.000003,-0.000003,0.000003,-0.000003,0.000003,-0.000003,0.000003,-0.000003,0.000003,-0.000003,0.000003,-0.000003,0.000003,-0.000003,0.000003,-0.000003,0.000003,-0.000003,0.000003,-0.000003,0.000003,-0.000003,0.000003,-0.000003,0.000003,-0.000003,0.000003,-0.000003,0.000003,-0.000003,0.000003,-0.000003,0.000003,-0.000003,0.000003,-0.000003,0.000003,-0.000003,0.000003,-0.000003,0.000003,-0.000003,0.000003,-0.000003,0.000003,-0.000003,0.000003,-0.000003,0.000003,-0.000003,0.000003,-0.000003,0.000003,-0.000003,0.000003,-0.000003,0.000003,-0.000003,0.000003,-0.000003,0.000003,-0.000003,0.000003,-0.000003,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000002,0.000002,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,-0.000001,0.000001,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0]},
      phoneme_bah:{"real":[0,0.1181,-0.122473,0.127844,-0.073143,0.043407,0.094315,-0.380653,-0.07653,0.247847,0.055678,-0.0735,0.027287,-0.007281,0.002293,0.002653,-0.003439,0.003164,-0.002488,-0.000529,0.000312,-0.004436,0.003399,-0.002844,-0.004209,0.008726,-0.009305,-0.00434,0.005352,-0.00308,-0.000313,0.000893,-0.000714,0.000653,-0.00133,-0.000277,-0.001315,-0.000592,0.001653,-0.001996,0.00073,0.000286,0.002766,-0.002375,-0.000298,0.002836,-0.001338,0.000144,-0.000428,0.000332,0.000254,0.000018,0.000424,0.000078,0.000044,-0.000245,0.000004,-0.000172,-0.000193,-0.00037,-0.000259,-0.000744,0.00204,-0.000487,0.000788,0.000204,-0.00032,0.000625,0.000203,0.000871,-0.000536,-0.000118,-0.001229,0.000178,0.000025,0.000068,0.00118,-0.001866,0.002409,0.001452,-0.000102,0.000393,0.000268,-0.000143,-0.000188,-0.000509,0.000254,0.000001,0.000078,0.000259,0.000141,-0.000158,0.000351,0.000264,0.000703,0.000726,-0.000166,0.000226,-0.000128,-0.001574,-0.000317,-0.000194,-0.000385,0.000664,-0.000329,0.000386,-0.000636,0.000185,0.000509,0.000183,0.000013,0.000019,-0.00027,0.000004,0.000003,-0.000179,0.000063,-0.000062,-0.000049,-0.000002,-0.000034,-0.000149,0.000003,-0.000106,-0.000008,-0.000125,-0.000044,-0.000051,0.000043,-0.000046,0.00014,-0.000033,0.000256,0.000992,0.000265,-0.00087,-0.000217,-0.000095,0.000243,0.000139,0.000044,-0.000117,0.000017,0.000183,-0.000117,-0.000066,0.000232,-0.000134,-0.0003,0.00013,0.000168,-0.00002,-0.000048,-0.000135,0.000066,-0.000106,-0.000262,0.000236,0.000028,-0.000052,0.0001,-0.000041,0.000013,0.000037,0.000007,0.000089,0.000034,-0.00003,0.000015,0.000003,0.000121,-0.000226,0.000063,0.000056,0.000005,0.000035,-0.000003,-0.000032,-0.000045,-0.000002,-0.000003,0.000007,-0.000033,0.000076,-0.000038,-0.000033,-0.000004,0.000013,0.000009,-0.000054,-0.000016,0.000023,-0.000051,0.000024,-0.000003,0.000029,0.000014,0.00001,0.000012,-0.000004,0.000035,-0.00002,0.000017,-0.000013,-0.000007,-0.000027,0.000009,-0.000011,-0.000017,0.000038,0.000002,-0.000017,0.000015,0.000029,-0.000006,-0.000013,0.000023,-0.000036,0.000006,0.000009,-0.000019,-0.000031,0.000022,0.000025,-0.00002,-0.000005,-0.00003,0.00008,-0.00001,0.000022,-0.000021,0.000023,-0.000016,-0.000026,-0.000012,0.000026,-0.000038,-0.000002,0.000016,0.00004,-0.000017,0.000004,0.000019,-0.00002,0.000008,-0.000009,0.000025,-0.000008,-0.000012,-0.000001,0.000023,-0.000084,-0.000049,0.000003,0.000017,-0.000064,-0.000058,0.00003,-0.000004,-0.000013,0.000019,-0.000037,0.000003,-0.000019,-0.000027,0.000095,-0.00004,-0.000068,0.000087,0.000029,-0.00005,-0.000013,0.000076,-0.000016,-0.000095,-0.000049,0.000092,0.000061,-0.000059,0.000025,0.000006,-0.000047,0.000003,-0.000017,-0.000007,-0.000019,0.000029,-0.000043,0.000028,0.00019,0.000079,0.000014,-0.000015,-0.000008,-0.000023,0.000011,0,-0.000022,0.000042,0.000022,-0.000044,0.000004,0.000007,0.000014,-0.000011,-0.000006,-0.000005,0.000003,-0.000008,0.000009,-0.00003,-0.000009,0.000001,-0.000001,0.000004,0.000002,-0.000004,0.000012,0.000003,0.000004,0.000005,-0.000002,0.000002,-0.000002,0,0,-0.000001,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0],"imag":[0,0.01765,-0.135608,-0.085553,0.017943,-0.161677,0.246113,0.324196,-0.153988,0.01488,0.161826,-0.015453,-0.017178,0.001352,-0.012638,0.003186,-0.003899,-0.00125,0.00204,-0.004354,0.002918,-0.002945,-0.001665,0.005463,-0.007636,0.001501,0.003049,-0.006986,0.001681,0.004434,-0.001035,0.000091,-0.001278,-0.000864,-0.000414,-0.0037,0.003329,0.002739,-0.000697,0.000461,0.001086,0.002305,0.002276,-0.001753,-0.00027,0.000578,-0.000425,0.000048,0.000163,-0.000624,-0.000044,-0.000119,0.000171,-0.0003,0.000266,-0.000065,0.000092,-0.000014,-0.000022,-0.000158,0.000109,-0.000397,0.000295,-0.000157,-0.000147,-0.000546,-0.000585,-0.000457,-0.000471,0.000244,-0.000013,0.00044,-0.000118,0.000368,0.000637,-0.000241,0.001319,0.001021,-0.002161,-0.000773,-0.000839,-0.00036,-0.000103,0.000128,0.000382,-0.000294,-0.000278,0.000158,0.000006,0.000308,0.00024,0.000276,-0.00038,-0.000187,-0.000448,0.001617,-0.00052,-0.00094,0.000173,0.000375,-0.000532,0.000673,-0.000591,0.000949,0.000478,0.00041,0.000754,-0.000214,0.000159,0.000062,-0.000145,0.000005,0.000006,-0.000532,0.00013,-0.000128,0.000175,0.000005,0.00006,-0.000107,-0.00004,-0.000064,-0.000025,-0.000251,0.000062,0.00007,0.000033,-0.000008,0.000152,-0.00007,0.000002,-0.000121,-0.000208,0.000344,0.001123,-0.000015,-0.000218,0.000194,-0.000076,-0.000016,-0.000051,-0.000006,-0.000127,0.000024,0.000078,-0.000268,0.000214,0.000457,-0.000124,-0.000198,-0.000088,-0.000098,-0.000076,0.000027,-0.000157,0.000136,-0.000148,-0.000077,0.000306,-0.000037,-0.000045,-0.000013,-0.000127,0.000032,-0.000047,-0.000042,-0.000013,-0.000069,-0.000032,-0.000091,0.000058,0.000054,-0.000164,0.000029,0.000006,-0.000018,-0.000013,0.000041,-0.000015,0.000031,-0.00006,0.000035,-0.000011,-0.000043,0.000042,0.000034,0.000016,-0.000043,0.000028,-0.000007,-0.000003,-0.000018,0.000028,-0.00004,0.000015,-0.000028,0.000091,-0.000023,0.000011,-0.00003,0.000008,0.000033,-0.000014,-0.000003,0.000003,0,-0.000026,0.000017,-0.000017,-0.000007,0.000018,0.000013,-0.000016,-0.000001,0.000039,-0.000011,0,-0.000011,-0.00001,0.000006,-0.000028,0.000013,-0.00003,0.000041,-0.000028,0.000015,0,0.000011,0.000017,-0.000008,0.000016,-0.000029,0.000017,0.000005,-0.000047,0.000016,0.000007,-0.000008,-0.000002,-0.000018,0.000026,-0.000016,0.000006,-0.000014,0.000009,-0.000031,-0.00002,-0.000015,0.000001,0.000001,0.000023,0.000066,-0.000112,-0.000033,0.000037,0.000118,-0.000027,-0.000005,0.000041,-0.000002,0.000025,0.000004,-0.000016,0.000022,-0.000034,0.000009,0.000095,-0.00007,-0.000028,0.000108,0.000013,-0.000107,-0.000036,0.000105,0.000019,-0.000093,-0.000036,0.000069,-0.000016,-0.000041,0.000046,0.000007,-0.000021,0.000021,0.000028,0.000068,0.000032,-0.00008,-0.000208,0.000032,0.000155,0.000069,-0.000005,0.000022,-0.000009,0.000003,-0.000003,0.000004,-0.00002,0.000009,-0.000019,0.000024,-0.000024,-0.000013,-0.000026,0.000022,-0.000013,-0.000012,-0.000001,0.000006,0.000004,-0.000008,0.000001,0,0.000003,0.000011,0.000001,-0.000007,0.000001,-0.000004,0.000005,-0.000002,0,-0.000001,-0.000003,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0]},
      throaty:{"real":[0,0,-0.194984,0.024486,-0.005329,0.001841,-0.001442,0.001335,-0.001597,0.002315,-0.003376,0.004513,-0.004321,0.005474,-0.00615,0.005942,-0.006918,0.006712,-0.00943,0.009179,-0.008948,0.008733,-0.010578,0.010347,-0.01013,0.010554,-0.01035,0.010157,-0.009975,0.009802,-0.009638,0.009481,-0.009333,0.006557,-0.00646,0.006367,-0.006278,0.004556,-0.004496,0.004438,-0.003224,0.003184,-0.003146,0.002667,-0.002637,0.002607,-0.002579,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0],"imag":[0,0,-0.000001,0,0,0,0,0,0,0,-0.000001,0.000001,-0.000001,0.000001,-0.000002,0.000002,-0.000003,0.000003,-0.000005,0.000005,-0.000005,0.000006,-0.000008,0.000008,-0.000009,0.00001,-0.00001,0.000011,-0.000012,0.000012,-0.000013,0.000014,-0.000014,0.000011,-0.000011,0.000012,-0.000012,0.000009,-0.00001,0.00001,-0.000008,0.000008,-0.000008,0.000007,-0.000008,0.000008,-0.000008,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0]}
    };
    // 'warm_Triangle', 'dropped_Square', 'bass_Amp360', 'bass_Sub_Dub', 'brass',
    // 'celeste', 'chorus_Strings', 'ethnic_33', 'organ_3', 'phoneme_bah', 'throaty'
    AudioPlayer.presetWaveTableLists = Object.keys(AudioPlayer.presetWaveTables);

    audio.AudioPlayer = AudioPlayer;

    return audio;
  })();

  // ------------------------------------------------------------------------------------------------------------------------------------------ //

  const foxTess = (function(){
    // special thanks: https://github.com/brendankenny/libtess.js
    /*
     Copyright 2000, Silicon Graphics, Inc. All Rights Reserved.
     Copyright 2015, Google Inc. All Rights Reserved.

     Permission is hereby granted, free of charge, to any person obtaining a copy
     of this software and associated documentation files (the "Software"), to
     deal in the Software without restriction, including without limitation the
     rights to use, copy, modify, merge, publish, distribute, sublicense, and/or
     sell copies of the Software, and to permit persons to whom the Software is
     furnished to do so, subject to the following conditions:

     The above copyright notice including the dates of first publication and
     either this permission notice or a reference to http://oss.sgi.com/projects/FreeB/
     shall be included in all copies or substantial portions of the Software.

     THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
     IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
     FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL
     SILICON GRAPHICS, INC. BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY,
     WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR
     IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.

     Original Code. The Original Code is: OpenGL Sample Implementation,
     Version 1.2.1, released January 26, 2000, developed by Silicon Graphics,
     Inc. The Original Code is Copyright (c) 1991-2000 Silicon Graphics, Inc.
     Copyright in any portions created by third parties is as indicated
     elsewhere herein. All Rights Reserved.
    */
    const tess = {};

    let tessy, tessEnums, tessRules, tessTypes;

    const tessCallbacks = {
      vertex:(data, polyVertArray) => {},
      begin:(type) => {},
      error:(errno) => {},
      combine:(coords, data, weight) => {},
      edge:(flag) => {}
    };

    function initTessy(lib){

      tessy = new lib.GluTesselator();
      tessy.loops = [];
      tessy.size = 2; // 準備。
      tessEnums = lib.gluEnum;
      tessRules = lib.windingRule;
      tessTypes = lib.primitiveType;

      // function called for each vertex of tesselator output
      function cb_vertex(data, polyVertArray) {
        // こっちはしっかりsize長さで取得できるよ。
        tessCallbacks.vertex(data, polyVertArray);
        polyVertArray.push(...data.slice(0, tessy.size));
        if(tessy.loops.length > 0){
          tessy.loops[tessy.loops.length-1].push(...data.slice(0, tessy.size));
        }
      }
      function cb_begin(type) {
        // ここで区切りがつくので、ここで区切るたびにcontourを分離すればいいみたいです。
        tessCallbacks.begin(type);
        if(type === tessTypes.GL_LINE_LOOP){
          tessy.loops.push([]);
        }
      }
      function cb_error(errno) {
        tessCallbacks.error(errno);
        console.error(`error number: ${errno}`);
      }
      // callback for when segments intersect and must be split
      // coordsはサイズの個数でいいっぽい
      // 与えられる段階では長さ3みたいなので、適宜増やす必要がある。dataはちゃんとsize長さの配列が入ってる。
      function cb_combine(coords, data, weight) {
        tessCallbacks.combine(coords, data, weight);
        return coords.slice(0, tessy.size);
      }
      function cb_edge(flag) {
        tessCallbacks.edge(flag);
      }

      tessy.gluTessCallback(tessEnums.GLU_TESS_VERTEX_DATA, cb_vertex);
      tessy.gluTessCallback(tessEnums.GLU_TESS_BEGIN, cb_begin);
      tessy.gluTessCallback(tessEnums.GLU_TESS_ERROR, cb_error);
      tessy.gluTessCallback(tessEnums.GLU_TESS_COMBINE, cb_combine);
      tessy.gluTessCallback(tessEnums.GLU_TESS_EDGE_FLAG, cb_edge);
    }

    // combineのcallbackで使う補助関数。
    function tessLerp(coords, data, weight, n, name = ""){
      if(name === ""){
        coords[n] = data[0][n]*weight[0] + data[1][n]*weight[1] + data[2][n]*weight[2] + data[3][n]*weight[3];
        return;
      }
      coords[n][name] = data[0][n][name]*weight[0] + data[1][n][name]*weight[1] + data[2][n][name]*weight[2] + data[3][n][name]*weight[3];
    }

    /*
      step1: 点列を生成（id:通し番号、rep:代表）
      step2: x,yでsort
      step3: idからソート後の位置を取得する辞書を作る
      step4: マージ後の点列を作ると同時にその元を代表として元の点列に登録する
      step5: 辞書を使ってid -> ソート後の位置 -> そこにある点 -> の、代表 -> の、idという形でindex配列を生成
      step6: v:マージ後の点列、f:indicesという形で出力。マージ後の点列のidもなんかの役には立つだろう。おわり。
    */
    // size=2の場合がデフォルト。size>2の場合はそのデータは別に使わないが...
    // 0,1がいっしょであれば同じ値になることが保証されているので、一つ取ればOKだと思います。
    function _mergeVerts(data, size = 2){
      const points = [];
      for(let k=0; k < data.length; k+=size){
        // 追加分はまとめてzにぶち込む
        const newP = {x:data[k], y:data[k+1], z:data.slice(k+2, k+size), id:points.length, rep:null};
        points.push(newP);
      }

      points.sort((p, q) => {
        if(p.x < q.x){
          return -1;
        }
        if(p.x == q.x && p.y < q.y){
          return -1;
        }
        return 0;
      });

      const idDict = new Array(points.length);
      for(let k=0; k < points.length; k++){
        idDict[points[k].id] = k;
      }

      const mergedPoints = [];
      const registPoint = (p, flag) => {
        if(flag){
          // zも全部一緒なので一つ取ればOK
          const newP = {x:p.x, y:p.y, z:p.z, id:mergedPoints.length};
          p.rep = newP;
          mergedPoints.push(newP);
          return;
        }
        const rep = mergedPoints[mergedPoints.length-1];
        p.rep = rep;
      }
      for(let k=0; k < points.length; k++){
        if(k === 0){
          registPoint(points[0], true);
        }else{
          const cur = points[k];
          const prev = points[k-1];
          if(cur.x !== prev.x || cur.y !== prev.y){
            registPoint(points[k], true);
          }else{
            registPoint(points[k], false);
          }
        }
      }

      const faceIndices = [];
      for(let k=0; k < points.length; k++){
        faceIndices.push(points[idDict[k]].rep.id);
      }

      return {v:mergedPoints, f:faceIndices};
    }

    function triangulate(contours, options = {}) {
      const {boundaryOnly = false, rule = "odd", showPerformance = false, merge = false, size = 2} = options;
      // libtess will take 3d verts and flatten to a plane for tesselation
      // since only doing 2d tesselation here, provide z=1 normal to skip
      // iterating over verts only to get the same answer.
      // comment out to test normal-generation code
      tessy.gluTessNormal(0, 0, 1);
      tessy.size = size; // triangulateのたびにsizeを設定してTessyで使う

      const startTime0 = window.performance.now();
      const triangleVerts = [];
      tessy.gluTessBeginPolygon(triangleVerts);

      for (let i = 0; i < contours.length; i++) {
        tessy.gluTessBeginContour();
        const contour = contours[i];
        for (let j = 0; j < contour.length; j += size) {
          // coordsはサイズの個数でいいっぽい
          const coords = contour.slice(j, j+size);
          tessy.gluTessVertex(coords, coords);
        }
        tessy.gluTessEndContour();
      }

      if(showPerformance){
        console.log(`preparation elapsed:${window.performance.now()-startTime0} milli seconds.`);
      }
      const startTime1 = window.performance.now();

      tessy.loops.length = 0;

      switch(rule){
        case "odd": // evenodd. 奇数のみ。
        case "evenodd": // エイリアス
          tessy.gluTessProperty(tessEnums.GLU_TESS_WINDING_RULE, tessRules.GLU_TESS_WINDING_ODD); break;
        case "nonzero": // 0でない場合（一部のフォントパスなどはこれを使う）
          tessy.gluTessProperty(tessEnums.GLU_TESS_WINDING_RULE, tessRules.GLU_TESS_WINDING_NONZERO); break;
        case "positive": // 正のみ
          tessy.gluTessProperty(tessEnums.GLU_TESS_WINDING_RULE, tessRules.GLU_TESS_WINDING_POSITIVE); break;
        case "negative": // 負のみ
          tessy.gluTessProperty(tessEnums.GLU_TESS_WINDING_RULE, tessRules.GLU_TESS_WINDING_NEGATIVE); break;
        case "abs_geq_two": // 絶対値が2以上
          tessy.gluTessProperty(tessEnums.GLU_TESS_WINDING_RULE, tessRules.GLU_TESS_WINDING_ABS_GEQ_TWO); break;
      }

      tessy.gluTessProperty(tessEnums.GLU_TESS_BOUNDARY_ONLY, boundaryOnly);
      tessy.gluTessEndPolygon();

      if(showPerformance){
        console.log(`tessellation elapsed:${window.performance.now()-startTime1} milli seconds.`);
      }

      if(boundaryOnly){
        const result = [];
        for(const eachLoop of tessy.loops){
          result.push(eachLoop.slice());
        }
        return result;
      }

      if(merge){
        // マージする。重複点排除。boundaryの場合は不要。{v,f}
        // vは{x,y,id}の形でマージ後の点列が入ってる。fはそれに準じる形で三角形のindexの配列、つまり面の数は不変。点が減るだけ。
        // sizeを渡す。
        return _mergeVerts(triangleVerts, size);
      }

      return triangleVerts;
    }

    tess.tessy = tessy;
    tess.tessEnums = tessEnums;
    tess.tessRules = tessRules;
    tess.tessTypes = tessTypes;
    tess.initTessy = initTessy; // 必須。libtessを渡して初期化する。
    tess.tessLerp = tessLerp; // combineのcallbackで使う。
    tess.tessCallbacks = tessCallbacks;
    tess.triangulate = triangulate;

    return tess;
  })();

  // ------------------------------------------------------------------------------------------------------------------------------------------ //

  // fox3Dtools. VectaやMT4など。
  const fox3Dtools = (function(){
    const tools = {};

    // --------------------------------- Vecta --------------------------------- //

    // ベクトル。3次元でいいと思う。必要最低限の機能だけ用意する。
    class Vecta{
      constructor(a=0,b=0,c=0){
        if(Array.isArray(a)){
          // aが配列の場合だけ可能にするか。足りない部分は0埋めしましょう。
          this.x = (a[0] !== undefined ? a[0] : 0);
          this.y = (a[1] !== undefined ? a[1] : 0);
          this.z = (a[2] !== undefined ? a[2] : 0);
        }else{
          this.x = a;
          this.y = b;
          this.z = c;
        }
      }
      set(){
        // 列挙、単数、ベクトル、配列が可能。値をセットする。
        const res = Vecta.validate(...arguments);
        this.x = res.x; this.y = res.y; this.z = res.z;
        return this;
      }
      copy(){
        // 自分のコピーを返す
        return new Vecta(this.x, this.y, this.z);
      }
      show(directConsole = false, threshold = 0){
        // 閾値でチェックして絶対値がそれ未満であれば0とする
        const properX = (Math.abs(this.x) < threshold ? 0 : this.x);
        const properY = (Math.abs(this.y) < threshold ? 0 : this.y);
        const properZ = (Math.abs(this.z) < threshold ? 0 : this.z);
        // trueの場合は直接コンソールに出す
        const info = `${properX}, ${properY}, ${properZ}`;
        if(directConsole){
          console.log(info);
        }
        return info;
      }
      array(){
        // 成分を配列形式で返す。
        return [this.x, this.y, this.z];
      }
      add(){
        // 和を取る
        const res = Vecta.validate(...arguments);
        if(res.im){
          return new Vecta(this.x + res.x, this.y + res.y, this.z + res.z);
        }
        this.x += res.x;  this.y += res.y;  this.z += res.z;
        return this;
      }
      sub(){
        const res = Vecta.validate(...arguments);
        if(res.im){
          return new Vecta(this.x - res.x, this.y - res.y, this.z - res.z);
        }
        this.x -= res.x;  this.y -= res.y;  this.z -= res.z;
        return this;
      }
      mult(){
        const res = Vecta.validate(...arguments);
        if(res.im){
          return new Vecta(this.x * res.x, this.y * res.y, this.z * res.z);
        }
        this.x *= res.x;  this.y *= res.y;  this.z *= res.z;
        return this;
      }
      div(){
        const res = Vecta.validate(...arguments);
        // ゼロ割は雑に回避
        if(Math.abs(res.x) < Number.EPSILON){ res.x = Number.EPSILON; }
        if(Math.abs(res.y) < Number.EPSILON){ res.y = Number.EPSILON; }
        if(Math.abs(res.z) < Number.EPSILON){ res.z = Number.EPSILON; }

        if(res.im){
          return new Vecta(this.x / res.x, this.y / res.y, this.z / res.z);
        }
        this.x /= res.x;  this.y /= res.y;  this.z /= res.z;
        return this;
      }
      cross(){
        const res = Vecta.validate(...arguments);
        if(res.im){
          return this.copy().cross(res.x, res.y, res.z, false);
        }
        const {x,y,z} = this;
        this.x = y * res.z - z * res.y;
        this.y = z * res.x - x * res.z;
        this.z = x * res.y - y * res.x;
        return this;
      }
      angleBetween(v){
        // 絶対値
        // vはベクトル想定。余計な仕様を作りたくない。
        const crossMag = this.cross(v, true).mag();
        const dotValue = this.dot(v);
        const theta = Math.atan2(crossMag, dotValue);
        return theta;
      }
      angleTo(){
        // axisから見た場合の符号付き角度。axisは成分指定可能（列挙のみ）。
        // axisがゼロベクトルもしくは未定義の場合は(0,0,1)とする
        // vはベクトル想定。ベクトルを2つも取るのでvはベクトルでないとさすがに無理。
        const res = Vecta.validateForAngleTo(...arguments);
        const sign = Math.sign(this.cross(res.v, true).dot(res.axis));
        const theta = this.angleBetween(res.v);
        return (sign < 0 ? sign : 1) * theta;
      }
      rotate(){
        // axisの周りにangleだけ回転。axisは成分指定可能（列挙のみ）
        // axisがゼロベクトルの場合は(0,0,1)とする
        // 素直にロドリゲス掛けるだけです。GLSLとか意味不明なこと考えなくていいです。
        const args = [...arguments];
        if(args.length === 1 && typeof(args[0]) === 'number'){
          // 引数が1つの場合は軸を0,0,1としそれを角度として扱う。変化させる。
          this.rotate(0, 0, 1, args[0], false);
          return this;
        }else if(args.length === 2 && typeof(args[0]) === 'number'){
          // 引数が2つの場合は軸を0,0,1としそれらを角度、immutableとして扱う。
          return this.rotate(0, 0, 1, args[0], args[1]);
        }
        const res = Vecta.validateForScalar(...args);
        if(res.x*res.x + res.y*res.y + res.z*res.z < Number.EPSILON){
          res.x = 0; res.y = 0; res.z = 0;
        }
        if(res.im){
          return this.copy().rotate(res.x, res.y, res.z, res.s, false);
        }
        // res.imがfalseの場合は自分を変化させる
        const axis = new Vecta(res.x, res.y, res.z);
        axis.normalize();
        const C = Math.cos(res.s);
        const OC = 1-Math.cos(res.s);
        const S = Math.sin(res.s);
        const {x, y, z} = axis;
        const mat = [
          C + OC*x*x, OC*x*y - S*z, OC*x*z + S*y,
          OC*x*y + S*z, C + OC*y*y, OC*y*z - S*x,
          OC*x*z - S*y, OC*y*z + S*x, C + OC*z*z
        ];
        const x1 = mat[0]*this.x + mat[1]*this.y + mat[2]*this.z;
        const y1 = mat[3]*this.x + mat[4]*this.y + mat[5]*this.z;
        const z1 = mat[6]*this.x + mat[7]*this.y + mat[8]*this.z;
        this.set(x1, y1, z1);
        return this;
      }
      addScalar(){
        // 要するにvの定数倍を足すとかそういう処理
        // かゆいところに手を伸ばすための関数
        const res = Vecta.validateForScalar(...arguments);
        if(res.im){
          return new Vecta(
            this.x + res.x * res.s, this.y + res.y * res.s, this.z + res.z * res.s
          );
        }
        this.x += res.x * res.s;
        this.y += res.y * res.s;
        this.z += res.z * res.s;
        return this;
      }
      lerp(){
        // 対象と補間割合。割合が0なら自分、1なら相手。
        const res = Vecta.validateForScalar(...arguments);
        if(res.im){
          return this.copy().lerp(res.x, res.y, res.z, res.s, false);
        }
        const {x,y,z} = this;
        this.x = (1-res.s) * x + res.s * res.x;
        this.y = (1-res.s) * y + res.s * res.y;
        this.z = (1-res.s) * z + res.s * res.z;
        return this;
      }
      slerp(){
        // lerpと引数仕様は同じ。円補間。大きさは乗算補間。
        const res = Vecta.validateForScalar(...arguments);
        if(res.im){
          return this.copy().slerp(res.x, res.y, res.z, res.s, false);
        }
        const ratio = res.s;
        const vMag = this.magSq();
        const w = Vecta.create(res.x, res.y, res.z);
        const wMag = w.magSq();
        // 片方がゼロの場合は線型補間
        if(vMag < Number.EPSILON || wMag < Number.EPSILON){
          this.lerp(w, ratio);
          return this;
        }
        const axis = this.cross(w, true);
        if(axis.magSq() < Number.EPSILON){
          // 2次元ならば(0,0,1)が採用されるようにしよう。
          if(this.z === 0 && w.z === 0){
            axis.set(0,0,1);
          }else{
            axis.set(Vecta.getOrtho(this));
          }
        }
        axis.normalize();
        // 角度は線形補間、大きさは乗算補間
        const angle = this.angleTo(w, axis) * ratio;
        const magnitude = Math.pow(this.mag(), 1-ratio) * Math.pow(w.mag(), ratio);
        this.normalize();
        const v3 = axis.cross(this, true);
        const result = this.mult(Math.cos(angle)).addScalar(v3, Math.sin(angle)).mult(magnitude);
        return this;
      }
      dot(){
        // 引数は割と自由で。1,2,3とかでもできるようにしましょ。
        const res = Vecta.validate(...arguments);
        return this.x * res.x + this.y * res.y + this.z * res.z;
      }
      dist(){
        const res = Vecta.validate(...arguments);
        return Math.hypot(this.x - res.x, this.y - res.y, this.z - res.z);
      }
      mag(){
        return Math.sqrt(this.magSq());
      }
      magSq(){
        return this.x * this.x + this.y * this.y + this.z * this.z;
      }
      normalize(){
        const m = this.mag();
        if(m < Number.EPSILON){
          // ゼロの場合はゼロベクトルにする
          return new Vecta(0,0,0);
        }
        return this.div(m);
      }
      static create(){
        const res = Vecta.validate(...arguments);
        return new Vecta(res.x, res.y, res.z);
      }
      static validate(){
        // 長さ1,3の場合はfalseを追加
        const args = [...arguments];
        if(args.length === 1){
          return Vecta.validate(args[0], false);
        } else if(args.length === 3){
          // 2次元対応するか。数、数、booleanの場合は3つ目を0にする
          if(typeof(args[0]) === 'number' && typeof(args[1]) === 'number' && typeof(args[2]) === 'boolean'){
            return Vecta.validate(args[0], args[1], 0, args[2]);
          }
          return Vecta.validate(args[0], args[1], args[2], false);
        }else if(args.length === 2){
          // 長さ2の場合はベクトルか数か配列。数の場合は全部一緒。
          // ただし数が2個の場合は3つ目を0としfalseで確定させる
          if(args[0] instanceof Vecta){
            return {x:args[0].x, y:args[0].y, z:args[0].z, im: args[1]};
          }else if(typeof(args[0]) === 'number'){
            if(typeof(args[1]) === 'number'){
              // いわゆる2次元対応。この手のミスが目立ってきたので。
              return {x:args[0], y:args[1], z:0, im:false};
            }else{
              return {x:args[0], y:args[0], z:args[0], im:args[1]};
            }
          }else if(Array.isArray(args[0])){
            // 足りない部分は0で埋める
            const x = (args[0][0] !== undefined ? args[0][0] : 0);
            const y = (args[0][1] !== undefined ? args[0][1] : 0);
            const z = (args[0][2] !== undefined ? args[0][2] : 0);
            return {x, y, z, im:args[1]};
          }
        }else if(args.length === 4){
          // 長さ4の場合は数限定。
          if(typeof(args[0]) === 'number'){
            return {x:args[0], y:args[1], z:args[2], im:args[3]};
          }
        }
        return {x:0, y:0, z:0, im:false}
      }
      static validateForAngleTo(){
        const args = [...arguments];
        if(args.length === 2){
          // 長さ2の場合は2つ目がベクトルならゼロの場合にそれを回避する
          if(args[1] instanceof Vecta){
            if(args[1].magSq() < Number.EPSILON){
              return {v:args[0], axis:new Vecta(0,0,1)};
            }
            return {v:args[0], axis:args[1]};
          }else if(Array.isArray(args[1])){
            return Vecta.validateForAngleTo(args[0], new Vecta(args[1][0], args[1][1], args[1][2]));
          }
        }else if(args.length === 4){
          // 長さ4の場合は後半の3つの数でベクトルを作る
          if(typeof(args[1]) === 'number'){
            return Vecta.validateForAngleTo(args[0], new Vecta(args[1], args[2], args[3]));
          }
        }
        return {v:args[0], axis:new Vecta(0,0,1)};
      }
      static validateForScalar(){
        // 想定してるのはaxis,angleもしくはvector,scalar
        const args = [...arguments];
        // 長さ2,4の場合はfalseを追加
        if(args.length === 2){
          return Vecta.validateForScalar(args[0], args[1], false);
        }else if(args.length === 4){
          return Vecta.validateForScalar(args[0], args[1], args[2], args[3], false);
        }else if(args.length === 3){
          // 長さ3の場合は...ベクトルか配列。
          if(typeof(args[1]) === 'number'){
            if(args[0] instanceof Vecta){
              return {x:args[0].x, y:args[0].y, z:args[0].z, s:args[1], im:args[2]};
            }else if(Array.isArray(args[0])){
              return {x:args[0][0], y:args[0][1], z:args[0][2], s:args[1], im:args[2]};
            }
          }
        }else if(args.length === 5){
          // 長さ5の場合は数でベクトルを作る。
          if(typeof(args[0]) === 'number' && typeof(args[3]) === 'number'){
            return {x:args[0], y:args[1], z:args[2], s:args[3], im:args[4]};
          }
        }
        return {x:0, y:0, z:0, s:0, im:false};
      }
      static getOrtho(v){
        // 雑に直交する単位ベクトルを取る。slerpはこれがあると楽。
        if(v.magSq() < Number.EPSILON){
          return Vecta.create(0,0,1);
        }
        if(Math.abs(v.x) > 0){
          return Vecta.create(v.y, -v.x, 0).normalize();
        }
        return Vecta.create(0, v.z, -v.y).normalize();
      }
      static random2D(){
        // ランダムで円周上の単位ベクトルを取る
        const t = Math.random()*Math.PI*2;
        return Vecta.create(Math.cos(t), Math.sin(t));
      }
      static random3D(){
        // ランダムで球面上の単位ベクトルを取る
        const s = Math.acos(1-Math.random()*2);
        const t = Math.random()*Math.PI*2;
        return Vecta.create(Math.sin(s)*Math.cos(t), Math.sin(s)*Math.sin(t), Math.cos(s));
      }
      static random3Dvariation(axis, angle, directionFunc){
        // 関数部分以外は一緒なので統一する
        if(axis.magSq()<Number.EPSILON){
          axis = new Vecta(0,0,1);
        }
        const zVec = axis.copy().normalize();
        const xVec = Vecta.getOrtho(zVec);
        const yVec = zVec.cross(xVec, true);
        const properAngle = Math.max(Math.min(angle, Math.PI), 0);

        const s = directionFunc(Math.random(), properAngle);

        const t = Math.random()*Math.PI*2;
        return new Vecta().addScalar(zVec, Math.cos(s)).addScalar(xVec, Math.sin(s)*Math.cos(t)).addScalar(yVec, Math.sin(s)*Math.sin(t));
      }
      static random3Dinside(axis, angle){
        // axis方向、angleより内側の球面上からランダムに取得する。
        return Vecta.random3Dvariation(axis, angle, (rdm, properAngle) => {
          return Math.acos(1-rdm*(1-Math.cos(properAngle)));
        });
      }
      static random3Doutside(axis, angle){
        // axis方向、angleより外側の球面上からランダムに取得する。
        return Vecta.random3Dvariation(axis, angle, (rdm, properAngle) => {
          return Math.acos(Math.cos(properAngle) - (1+Math.cos(properAngle))*rdm);
        });
      }
      static assert(v, w, threshold = 0, directConsole = false){
        // v,wはベクトルもしくは長さ3の配列とする。比較してtrue/falseを返す。
        // 閾値で緩和する。
        const vA = (v instanceof Vecta ? v.array() : v);
        const wA = (w instanceof Vecta ? w.array() : w);
        for(let i=0; i<3; i++){
          if(Math.abs(vA[i] - wA[i]) > threshold){
            console.log(`${i}: ${vA[i]}, ${wA[i]}`);
            if(directConsole){ console.log(false); }
            return false;
          }
        }
        if(directConsole){ console.log(true); }
        return true;
      }
    }

    // --------------------------------- Quarternion --------------------------------- //

    // https://qiita.com/inaba_darkfox/items/53230babef4e163ede3d
    class Quarternion{
      constructor(w = 1, x = 0, y = 0, z = 0){
        if(Array.isArray(w)){
          // wが配列の場合だけ、用意するか。1,0,0,0をデフォとして用意する。不要かもだけど。
          this.w = (typeof(w[0]) === 'number' ? w[0] : 1);
          this.x = (typeof(w[1]) === 'number' ? w[1] : 0);
          this.y = (typeof(w[2]) === 'number' ? w[2] : 0);
          this.z = (typeof(w[3]) === 'number' ? w[3] : 0);
        }else{
          this.w = w;
          this.x = x;
          this.y = y;
          this.z = z;
        }
      }
      set(w, x, y, z){
        // クォータニオンか配列の場合は列挙の場合に帰着させる
        const args = [...arguments];
        if(args[0] instanceof Quarternion){
          return this.set(args[0].w, args[0].x, args[0].y, args[0].z);
        }else if(Array.isArray(args[0])){
          return this.set(args[0][0], args[0][1], args[0][2], args[0][3]);
        }
        // 列挙の場合
        this.w = w;
        this.x = x;
        this.y = y;
        this.z = z;
        return this;
      }
      setFromAA(axis, angle){
        // 軸の指定方法はベクトルが基本だが、配列か列挙でも可
        if(Array.isArray(axis)){
          axis = new Vecta(axis[0], axis[1], axis[2]);
        }else if(arguments.length === 4){
          axis = new Vecta(arguments[0], arguments[1], arguments[2]);
          angle = arguments[3];
        }
        // 元のベクトルが変化しないようにする
        axis = axis.copy().normalize();
        const s = Math.sin(angle/2);
        this.set(Math.cos(angle/2), s*axis.x, s*axis.y, s*axis.z);
        return this;
      }
      setFromV(v){
        // ベクトルか配列か列挙。基本はベクトル。
        if(Array.isArray(v)){
          v = new Vecta(v[0], v[1], v[2]);
        }else if(arguments.length === 3){
          v = new Vecta(arguments[0], arguments[1], arguments[2]);
        }
        this.set(0, v.x, v.y, v.z);
        return this;
      }
      setFromAxes(x, y, z){
        // 正規直交基底から出す。正規直交基底でないと失敗する。
        // 3つの引数はすべてベクトル限定とする。列ベクトル。
        // 参考：https://github.com/mrdoob/three.js/blob/r172/src/math/Quaternion.js#L294

        const {x:a, y:d, z:g} = x;
        const {x:b, y:e, z:h} = y;
        const {x:c, y:f, z:i} = z;
        // a  b  c
        // d  e  f
        // g  h  i
        const trace = a + e + i;
        // 角度がPIに近いと割り算ができないが、
        // traceが正ならそれは起きえない。
        if(trace > 0){
          // ここだけあっちと違う計算だが、意味的に分かりやすいので。
          const w = Math.sqrt((trace + 1) / 4);
          const factor = 0.25/w;
          this.set(w, (h - f)*factor, (c - g)*factor, (d - b)*factor)
        }else{
          if(a > e && a > i){
            // aが最大の場合
            const s = 2 * Math.sqrt(1 + a - e - i);
            this.set((h - f) / s, 0.25 * s, (b + d) / s, (c + g) / s);
          }else if(e > i){
            // eが最大の場合
            const s = 2 * Math.sqrt(1 + e - i - a);
            this.set((c - g) / s, (b + d) / s, 0.25 * s, (f + h) / s);
          }else{
            // iが最大の場合
            const s = 2 * Math.sqrt(1 + i - a - e);
            this.set((d - b) / s, (c + g) / s, (f + h) / s, 0.25 * s);
          }
        }
        return this;
      }
      copy(){
        return new Quarternion(this.w, this.x, this.y, this.z);
      }
      show(directConsole = false, threshold = 0){
        // 閾値でチェックして絶対値がそれ未満であれば0とする
        const properW = (Math.abs(this.w) < threshold ? 0 : this.w);
        const properX = (Math.abs(this.x) < threshold ? 0 : this.x);
        const properY = (Math.abs(this.y) < threshold ? 0 : this.y);
        const properZ = (Math.abs(this.z) < threshold ? 0 : this.z);
        // trueの場合は直接コンソールに出す
        const info = `${properW}, ${properX}, ${properY}, ${properZ}`;
        if(directConsole){
          console.log(info);
        }
        return info;
      }
      array(){
        // 成分を配列形式で返す
        return [this.w, this.x, this.y, this.z];
      }
      init(){
        // 性質的には行列なので、initがあってもいいと思う。
        return this.set(1,0,0,0);
      }
      mult(s = 1, immutable = false){
        // 定数倍
        if(immutable){
          return this.copy().mult(s, false);
        }
        this.w *= s;
        this.x *= s;
        this.y *= s;
        this.z *= s;
        return this;
      }
      multQ(q, immutable = false){
        // クォータニオンの右乗算
        if(immutable){
          return this.copy().multQ(q, false);
        }
        const {w:d, x:a, y:b, z:c} = this;
        this.w = d * q.w - a * q.x - b * q.y - c * q.z;
        this.x = d * q.x + a * q.w + b * q.z - c * q.y;
        this.y = d * q.y + b * q.w + c * q.x - a * q.z;
        this.z = d * q.z + c * q.w + a * q.y - b * q.x;
        return this;
      }
      localRotate(){
        // VectaのvalidateForScalar使う。
        // 切り売り出来なくなるけどそもそもVecta前提だから問題ない。右乗算。
        const res = Vecta.validateForScalar(...arguments); // x,y,z,s,im
        if(res.im){
          return this.copy().localRotate(res.x, res.y, res.z, res.s);
        }
        // 以下はデフォルト。
        const aa = Quarternion.getFromAA(res.x, res.y, res.z, res.s);
        return this.multQ(aa);
      }
      globalRotate(){
        // VectaのvalidateForScalar使う。
        // 切り売り出来なくなるけどそもそもVecta前提だから問題ない。左乗算。
        const res = Vecta.validateForScalar(...arguments); // x,y,z,s,im
        if(res.im){
          return this.copy().globalRotate(res.x, res.y, res.z, res.s);
        }
        // 以下はデフォルト。
        const aa = Quarternion.getFromAA(res.x, res.y, res.z, res.s);
        // aaに自分を右から掛けてそれを自分とする形
        aa.multQ(this);
        return this.set(aa);
      }
      conj(immutable = false){
        // 共役
        if(immutable){
          return this.copy().conj(false);
        }
        this.x *= -1;
        this.y *= -1;
        this.z *= -1;
        return this;
      }
      applyV(){
        // 引数はベクトルとは限らないため、仕様上imは無視する。常に新しいベクトル。
        // vに適用する。軸と角度。回転演算になる。
        // 具体的にはq * v * \bar{q} を計算してx,y,zを取るだけ。
        const res = Vecta.validate(...arguments);
        const q = this.copy();
        const vq = new Quarternion(0, res.x, res.y, res.z);
        const qConj = q.conj(true); // ここのqは変えちゃまずいのでtrueです。
        // qは変えちゃってOK
        q.multQ(vq).multQ(qConj);
        return new Vecta(q.x, q.y, q.z);
      }
      mag(){
        // 大きさ
        return Math.sqrt(this.magSq());
      }
      magSq(){
        // 大きさの二乗
        return this.x*this.x + this.y*this.y + this.z*this.z + this.w*this.w;
      }
      normalize(){
        // 正規化
        const m = this.mag();
        if(m < Number.EPSILON){
          // 0の正規化はゼロとする
          return new Quarternion(0,0,0,0);
        }
        return this.mult(1/m);
      }
      pow(a){
        // この関数自体は補助関数なのでimmutableは不要かと思う
        const m = this.magSq();
        if(m < Number.EPSILON){
          // 0のべき乗は0とする
          return Quarternion(0,0,0,0);
        }
        // ここで排除してしまう。
        if(this.w < 0){
          this.mult(-1);
        }
        const n = Math.sqrt(m);
        const c = this.w/n;
        const s = Math.sqrt(m - this.w*this.w)/n;
        const t = Math.atan2(s, c); // 0～PI/2
        const multiplier = Math.pow(n, a);
        if(Math.abs(t) < Number.EPSILON){
          this.w = (this.w/n)*multiplier;
          this.x = (this.x/n)*multiplier;
          this.y = (this.y/n)*multiplier;
          this.z = (this.z/n)*multiplier;
          return this;
        }
        const ax = (this.x/n)/s;
        const ay = (this.y/n)/s;
        const az = (this.z/n)/s;
        const phi = a*t;
        this.w = Math.cos(phi)*multiplier;
        this.x = Math.sin(phi)*ax*multiplier;
        this.y = Math.sin(phi)*ay*multiplier;
        this.z = Math.sin(phi)*az*multiplier; // zがyになってたよ。
        return this;
      }
      slerp(q1, ratio, immutable = false){
        if(immutable){
          // copy()の「()」を忘れました。unit testではこういうのもチェックするんですが....
          return this.copy().slerp(q1, ratio, false);
        }
        // qは要するにq1*(thisの逆元). これを0～1乗して補間するだけ。
        const m = this.magSq();
        if(m < Number.EPSILON){
          // 0との補間は考えられないのでオールゼロでいいと思う. 線形補間とは違うので。
          // 実数では0の0でない値でのベキはすべてゼロなので妥当な判断。
          return new Quarternion(0,0,0,0);
        }
        const q = q1.multQ(this.conj(true), true).mult(1/m);
        return q.pow(ratio).multQ(this);
        // 右乗算の場合。どっちがいいのかは知らない。
        //const q = this.conj(true).multQ(q1).mult(1/m);
        //return this.copy().multQ(q.pow(ratio));
        // これでいいかどうかは知らんです。
        // 参考：クォータニオンのべき乗、これは単位限定だけどね。なお右乗算。
        // https://zenn.dev/mebiusbox/books/132b654aa02124/viewer/2966c7
      }
      getAxes(){
        // 単位クォータニオンの場合は3本の軸ベクトルを順繰りに用意する関数になる。
        // 行列的にはこれらは列ベクトルで、配置的には転置となっている。
        // クォータニオンに3本の列ベクトルという別の姿があるイメージ。1to1ではないが。
        // ax,ay,azでまとめてもいいが、手間なので別メソッドにしましょう。
        const {w,x,y,z} = this;
        return {
          x:new Vecta(2*w*w-1 + 2*x*x, 2*(x*y + z*w), 2*(x*z - y*w)),
          y:new Vecta(2*(x*y - z*w), 2*w*w-1 + 2*y*y, 2*(y*z + x*w)),
          z:new Vecta(2*(x*z + y*w), 2*(y*z - x*w), 2*w*w-1 + 2*z*z)
        }
      }
      ax(){
        // 個別にx軸のベクトルが欲しい用
        const {w,x,y,z} = this;
        return new Vecta(2*w*w-1 + 2*x*x, 2*(x*y + z*w), 2*(x*z - y*w));
      }
      ay(){
        // 個別にy軸のベクトルが欲しい用
        const {w,x,y,z} = this;
        return new Vecta(2*(x*y - z*w), 2*w*w-1 + 2*y*y, 2*(y*z + x*w));
      }
      az(){
        // 個別にz軸のベクトルが欲しい用
        const {w,x,y,z} = this;
        return new Vecta(2*(x*z + y*w), 2*(y*z - x*w), 2*w*w-1 + 2*z*z);
      }
      static create(){
        // 第一引数がQuarternionの場合はコピーを返す。
        // 第一引数が配列 -> ばらしてもう一度
        // 第一引数が数 -> すべて数とみなし通常生成
        // 第一引数がベクトル -> 引数個数が1,2,3に応じて作り方を変える。2の場合、第二引数は数。
        // いずれでもない場合、1を返す。
        const args = [...arguments];
        if(args[0] instanceof Quarternion){
          return args[0].copy();
        }
        if(Array.isArray(args[0])){
          // 第二引数がnumberの場合に限り、getFromAAを適用する。
          // 引数個数が1であるなら、再帰。
          if(typeof(args[1]) === 'number'){
            return this.getFromAA(args[0], args[1]);
          }
          return this.create(...args[0]);
        }
        if(typeof(args[0]) === 'number'){
          return new this(...args);
        }
        if(args[0] instanceof Vecta){
          switch(args.length){
            case 1:
              return this.getFromV(args[0]);
            case 2:
              if(typeof(args[1]) === 'number'){
                return this.getFromAA(args[0], args[1]);
              }
              break;
            case 3:
              if(args[1] instanceof Vecta && args[2] instanceof Vecta){
                return this.getFromAxes(args[0], args[1], args[2]);
              }
              break;
          }
        }
        return new this();
      }
      static getFromAA(){
        // 軸の指定方法は3種類
        return (new Quarternion()).setFromAA(...arguments);
      }
      static getFromV(){
        return (new Quarternion()).setFromV(...arguments);
      }
      static getFromAxes(){
        // 正規直交基底から出す。正規直交基底でないと失敗する。
        // 3つの引数はすべてベクトル限定とする。列ベクトル。
        // 参考：https://github.com/mrdoob/three.js/blob/r172/src/math/Quaternion.js#L294
        return (new Quarternion()).setFromAxes(...arguments);
      }
      static assert(p, q, threshold = 0, directConsole = false){
        // p,qはクォータニオンもしくは長さ4の配列とする。比較してtrue/falseを返す。
        // 閾値で緩和する。
        const pA = (p instanceof Quarternion ? p.array() : p);
        const qA = (q instanceof Quarternion ? q.array() : q);
        for(let i=0; i<4; i++){
          if(Math.abs(pA[i] - qA[i]) > threshold){
            console.log(`${i}: ${pA[i]}, ${qA[i]}`);
            if(directConsole){ console.log(false); }
            return false;
          }
        }
        if(directConsole){ console.log(true); }
        return true;
      }
    }

    // --------------------------------- MT4 --------------------------------- //

    // 4次正方行列。必要最低限の内容。
    class MT4{
      constructor(){
        // 列挙または配列。
        const args = [...arguments];
        this.m = new Float32Array(16);
        // DataViewの場合は事故なので先に弾いておく
        if(args.length === 0 || args[0] instanceof DataView){
          // 空っぽの場合
          for(let i=0; i<16; i++){
            this.m[i] = (i%5===0 ? 1 : 0); // 単位行列
          }
        }else if(args.length === 9){
          // 3x3の場合（単位行列でベースを作って左上だけ上書きする）
          for(let i=0; i<16; i++){
            this.m[i] = (i%5===0 ? 1 : 0); // 単位行列
          }
          for(let y=0; y<3; y++){
            for(let x=0; x<3; x++){
              this.m[4*y+x] = args[3*y+x];
            }
          }
        }else{
          // 4x4の場合も含めて「その他」
          // args[0]が配列の場合はそれを採用する形。残りは0とする。
          // これだと型付配列に対応できないのでArrayBuffer.isViewで判定する
          const data = (Array.isArray(args[0]) || ArrayBuffer.isView(args[0]) ? args[0] : args);
          for(let i=0; i<16; i++){
            if(i<data.length){
              this.m[i] = data[i];
            }else{
              this.m[i] = 0;
            }
          }
        }
      }
      set(n){
        if(Array.isArray(n)){
          if(n.length === 9){
            // 9の場合は左上の3x3におく
            for(let i=0; i<16; i++){
              this.m[i] = (i%5===0 ? 1 : 0); // 単位行列
            }
            // 左上だけ上書き
            for(let y=0; y<3; y++){
              for(let x=0; x<3; x++){
                this.m[4*y+x] = n[3*y+x];
              }
            }
          }else{
            // 0埋めしてるけど基本16想定
            for(let i=0; i<16; i++){
              if(i < n.length){ this.m[i] = n[i]; }else{ this.m[i] = 0; }
            }
          }
          return this;
        }else if(typeof(arguments[0]) === 'number'){
          // 列挙の場合
          const args = [...arguments];
          return this.set(args);
        }
        // 最後に、普通に行列の場合
        for(let i=0; i<16; i++){ this.m[i] = n.m[i]; }
        return this;
      }
      copy(){
        const m = new MT4();
        return m.set(this);
      }
      show(directConsole = false, threshold = 0){
        // 閾値でチェックして絶対値がそれ未満であれば0とする
        const showValues = [];
        for(let i=0; i<16; i++){
          showValues.push(Math.abs(this.m[i]) < threshold ? 0 : this.m[i]);
        }
        // trueの場合は直接コンソールに出す
        const info = `${showValues[0]}, ${showValues[1]}, ${showValues[2]}, ${showValues[3]}, \n${showValues[4]}, ${showValues[5]}, ${showValues[6]}, ${showValues[7]}, \n${showValues[8]}, ${showValues[9]}, ${showValues[10]}, ${showValues[11]}, \n${showValues[12]}, ${showValues[13]}, ${showValues[14]}, ${showValues[15]}`;
        if(directConsole){
          console.log(info);
        }
        return info;
      }
      array(){
        // Float32Arrayではなく通常のArray形式で成分配列を返す。一列につなげたりするのに便利かと。Float32はpushとか使えないし。
        const a = new Array(16);
        for(let i=0; i<16; i++){ a[i] = this.m[i]; }
        return a;
      }
      init(defaultScalar = 1){
        // スカラー行列で初期化（デフォルトは1です）
        this.set([
          defaultScalar,0,0,0,
          0,defaultScalar,0,0,
          0,0,defaultScalar,0,
          0,0,0,defaultScalar
        ]);
        return this;
      }
      add(n, immutable = false){
        // 和
        if(immutable){
          return this.copy().add(n, false);
        }
        const target = (Array.isArray(n) ? n : n.m);
        for(let i=0; i<16; i++){
          this.m[i] += target[i];
        }
        return this;
      }
      addScalar(n, k, immutable = false){
        // スカラー倍を足す
        if(immutable){
          return this.copy().addScalar(n, k, false);
        }
        const target = (Array.isArray(n) ? n : n.m);
        for(let i=0; i<16; i++){
          this.m[i] += k * target[i];
        }
        return this;
      }
      sub(n, immutable = false){
        // 差
        if(immutable){
          return this.copy().sub(n, false);
        }
        const target = (Array.isArray(n) ? n : n.m);
        for(let i=0; i<16; i++){
          this.m[i] -= target[i];
        }
        return this;
      }
      mult(k, immutable = false){
        // 単純なスカラー倍。まあ使わないかもだが。
        if(immutable){
          return this.copy().mult(k, false);
        }
        for(let i=0; i<16; i++){
          this.m[i] *= k;
        }
        return this;
      }
      lerp(n, ratio=0, immutable = false){
        // 対象の行列nに対して線形補間を実行する。
        // 不要だと思われていたが、フルネセレ列の隣接行列の補間とかで割と活躍できるっぽいので実装。
        if(immutable){
          return this.copy().lerp(n, ratio, false);
        }
        const target = (Array.isArray(n) ? n : n.m);
        for(let i=0; i<16; i++){
          this.m[i] = (1-ratio)*this.m[i] + ratio*target[i];
        }
        return this;
      }
      applyP(v, immutable = false){
        // 位置なのでp. 戻り値はベクトルなのでmultをやめてapplyに変更。
        // pは3次元ベクトルでx,y,z成分を持つ
        if(immutable){
          // 不変
          return this.applyP(v.copy(), false);
        }
        const {x:a, y:b, z:c} = v;
        v.x = this.m[0]*a + this.m[1]*b + this.m[2]*c + this.m[3];
        v.y = this.m[4]*a + this.m[5]*b + this.m[6]*c + this.m[7];
        v.z = this.m[8]*a + this.m[9]*b + this.m[10]*c + this.m[11];
        return v;
      }
      applyN(v, immutable = false){
        // Vの第四成分が0のバージョン。Nとあるのは法線を意識してる。
        // ライティングとかで使うと思う
        if(immutable){
          // 不変
          return this.applyN(v.copy(), false);
        }
        const {x:a, y:b, z:c} = v;
        v.x = this.m[0]*a + this.m[1]*b + this.m[2]*c;
        v.y = this.m[4]*a + this.m[5]*b + this.m[6]*c;
        v.z = this.m[8]*a + this.m[9]*b + this.m[10]*c;
        return v;
      }
      multM(n, immutable = false){
        // nのところには配列も入れられるようにする。ただし長さは16限定とする。
        if(immutable){
          // 不変
          return this.copy().multM(n, false);
        }
        const target = (Array.isArray(n) ? n : n.m);
        const m2 = new Array(16);
        for(let i=0; i<16; i++){ m2[i] = this.m[i]; }
        for(let k=0; k<4; k++){
          for(let i=0; i<4; i++){
            this.m[4*k+i] = m2[4*k]*target[i] + m2[4*k+1]*target[i+4] + m2[4*k+2]*target[i+8] + m2[4*k+3]*target[i+12];
          }
        }
        return this;
      }
      inverseMultM(n, immutable = false){
        // 逆乗算。逆というか左乗算。
        if(immutable){
          // 不変
          return this.copy().inverseMultM(n, false);
        }
        const target = (Array.isArray(n) ? n : n.m);
        const m2 = new Array(16);
        for(let i=0; i<16; i++){ m2[i] = this.m[i]; }
        for(let k=0; k<4; k++){
          for(let i=0; i<4; i++){
            this.m[4*k+i] = target[4*k]*m2[i] + target[4*k+1]*m2[i+4] + target[4*k+2]*m2[i+8] + target[4*k+3]*m2[i+12];
          }
        }
        return this;
      }
      transpose(immutable = false){
        if(immutable){
          return this.copy().transpose(false);
        }
        let swapper;
        for(let k=0; k<4; k++){
          for(let i=k+1; i<4; i++){
            swapper = this.m[4*k+i];
            this.m[4*k+i] = this.m[4*i+k];
            this.m[4*i+k] = swapper;
          }
        }
        return this;
      }
      get3x3(){
        // 3x3部分の行列を取得する。
        const result = new Float32Array(9);
        const indices = [0,1,2,4,5,6,8,9,10];
        for(let i=0; i<9; i++){
          result[i] = this.m[indices[i]];
        }
        return result;
      }
      getInverseTranspose3x3(){
        // 3x3部分の転置行列の逆行列を型付の配列3x3, つまり長さ9で提供する。
        // modelやview * modelにこれをかますとそういう行列を得る。
        // なお、こっちではmodelのあとにviewをかますのを「view*model」と表現する
        // glsl内部と順番が逆だが特に意識することはないだろう。

        const n = new Array(9).fill(0);
        n[0] = this.m[0]; n[1] = this.m[4]; n[2] = this.m[8];
        n[3] = this.m[1]; n[4] = this.m[5]; n[5] = this.m[9];
        n[6] = this.m[2]; n[7] = this.m[6]; n[8] = this.m[10];
        // nを転置するのは終わってるので逆行列を取って終わり。
        // n[0] n[1] n[2]  48-57  27-18  15-24
        // n[3] n[4] n[5]  56-38  08-26  23-05
        // n[6] n[7] n[8]  37-46  16-07  04-13
        const result = new Float32Array(9);
        const det = n[0]*n[4]*n[8] + n[1]*n[5]*n[6] + n[2]*n[3]*n[7] - n[2]*n[4]*n[6] - n[1]*n[3]*n[8] - n[0]*n[5]*n[7];
        const indices = [4,8,5,7, 2,7,1,8, 1,5,2,4,
                         5,6,3,8, 0,8,2,6, 2,3,0,5,
                         3,7,4,6, 1,6,0,7, 0,4,1,3];
        for(let i=0; i<9; i++){
          const offset = i*4;
          const a0 = indices[offset];
          const a1 = indices[offset+1];
          const a2 = indices[offset+2];
          const a3 = indices[offset+3];
          result[i] = (n[a0] * n[a1] - n[a2] * n[a3]) / det;
        }
        return result;
      }
      invert(immutable = false){
        // 4x4の逆行列
        if(immutable){
          return this.copy().invert(false);
        }
        // ここで計算
        const cofactors = [];
        for(let i=0; i<16; i++){
          cofactors.push(MT4.getCofactor(this, i));
        }
        const determinantValue = cofactors[0]*this.m[0]+cofactors[1]*this.m[1]+cofactors[2]*this.m[2]+cofactors[3]*this.m[3];
        for(let i=0; i<16; i++){
          this.m[i] = cofactors[i]/determinantValue;
        }
        this.transpose(false);
        return this;
      }
      localScale(a=1,b=1,c=1){
        // 引数が1個なら全部一緒
        if(arguments.length === 1){
          b = a; c = a;
        }
        // a,0,0,0, 0,b,0,0, 0,0,c,0, 0,0,0,1を右から掛ける。各々の軸を定数倍。
        return this.multM([a,0,0,0, 0,b,0,0, 0,0,c,0, 0,0,0,1]);
      }
      globalScale(a=1,b=1,c=1){
        // 引数が1個なら全部一緒
        if(arguments.length === 1){
          b = a; c = a;
        }
        // a,0,0,0, 0,b,0,0, 0,0,c,0, 0,0,0,1を左から掛ける。大域原点中心に拡大。
        return this.inverseMultM([a,0,0,0, 0,b,0,0, 0,0,c,0, 0,0,0,1]);
      }
      localTranslation(a=0,b=0,c=0){
        // 引数は配列やベクトルも可能とする。
        if(Array.isArray(a)){
          this.localTranslation(a[0], a[1], a[2]);
          return this;
        }else if(a instanceof Vecta){
          this.localTranslation(a.x, a.y, a.z);
          return this;
        }
        // 1,0,0,a, 0,1,0,b, 0,0,1,c, 0,0,0,1を右から掛ける。軸のa,b,c倍で局所原点を...
        return this.multM([1,0,0,a, 0,1,0,b, 0,0,1,c, 0,0,0,1]);
      }
      globalTranslation(a=0,b=0,c=0){
        // 引数は配列やベクトルも可能とする。
        if(Array.isArray(a)){
          this.globalTranslation(a[0], a[1], a[2]);
          return this;
        }else if(a instanceof Vecta){
          this.globalTranslation(a.x, a.y, a.z);
          return this;
        }
        // 1,0,0,a, 0,1,0,b, 0,0,1,c, 0,0,0,1を左から掛ける。
        // 局所原点の平行移動。
        return this.inverseMultM([1,0,0,a, 0,1,0,b, 0,0,1,c, 0,0,0,1]);
      }
      localRotation(axis, angle){
        // 回転行列を右から掛ける。例えば0,1,0だったらローカルy軸周りの回転
        const rot = MT4.getRotationMatrix(...arguments);
        return this.multM(rot);
      }
      globalRotation(axis, angle){
        // 回転行列を左から掛ける。グローバル。大域原点周りの回転。
        const rot = MT4.getRotationMatrix(...arguments);
        return this.inverseMultM(rot);
      }
      localRotationQ(w=1, x=0, y=0, z=0){
        // 単位クォータニオン限定。wはQuarternion可
        const rot = MT4.getRotationMatrixQ(...arguments);
        return this.multM(rot);
      }
      globalRotationQ(w=1, x=0, y=0, z=0){
        // 単位クォータニオン限定。wはQuarternion可
        const rot = MT4.getRotationMatrixQ(...arguments);
        return this.inverseMultM(rot);
      }
      setScale(a=1,b=1,c=1){
        return this.init().localScale(...arguments);
      }
      setTranslation(a=0, b=0, c=0){
        return this.init().localTranslation(...arguments);
      }
      setRotation(axis, angle){
        return this.init().localRotation(...arguments);
      }
      setRotationQ(w=1, x=0, y=0, z=0){
        // 単位クォータニオン限定。wはQuarternion可
        return this.init().localRotationQ(...arguments);
      }
      translation(){
        // localTranslationのエイリアス
        this.localTranslation(...arguments);
        return this;
      }
      rotation(){
        // localRotationのエイリアス
        this.localRotation(...arguments);
        return this;
      }
      scale(){
        // localScaleのエイリアス
        this.localScale(...arguments);
        return this;
      }
      rotationQ(){
        // localRotationQのエイリアス
        this.localRotationQ(...arguments);
        return this;
      }
      localHinge(translation = [], rotation = []){
        // translationでの指定をもとに点を決め、rotationをその点を基準にして実行する。
        // つまり軸がその点を通る。rotationの一般化。
        // localなので基準はローカル軸。
        const origin = Vecta.create();
        if(Array.isArray(translation)){ origin.set(translation); }
        else if(translation instanceof Vecta){ origin.set(translation); }
        else if(typeof translation === 'number'){ origin.set(translation, translation, translation); }
        const originInv = origin.mult(-1, true);
        // ローカルは1 -> -1の順。
        this.localTranslation(origin);
        if(Array.isArray(rotation)){
          this.localRotation(...rotation);
        }else if(rotation instanceof Quarternion){
          this.localRotationQ(rotation); // しれっとQ
        }else{
          this.localRotation(rotation);
        }
        this.localTranslation(originInv);
        return this;
      }
      globalHinge(translation = [], rotation = []){
        // globalなので基準はグローバル軸。
        const origin = Vecta.create();
        if(Array.isArray(translation)){ origin.set(translation); }
        else if(translation instanceof Vecta){ origin.set(translation); }
        else if(typeof translation === 'number'){ origin.set(translation, translation, translation); }
        const originInv = origin.mult(-1, true);
        // グローバルは-1 -> 1の順
        this.globalTranslation(originInv);
        if(Array.isArray(rotation)){
          this.globalRotation(...rotation);
        }else if(rotation instanceof Quarternion){
          this.globalRotationQ(rotation); // しれっとQ
        }else{
          this.globalRotation(rotation);
        }
        this.globalTranslation(origin);
        return this;
      }
      hinge(){
        // localHingeのエイリアス
        this.localHinge(...arguments);
        return this;
      }
      setPerseProjection(fov, aspect, near, far){
        // パース射影行列。
        const factor = 1/Math.tan(fov/2);
        this.set([
          factor/aspect, 0, 0, 0,
          0, factor, 0, 0,
          0, 0, (near+far)/(near-far), 2*near*far/(near-far),
          0, 0, -1, 0
        ]);
        return this;
      }
      setOrthoProjection(width, height, near, far){
        // 平行投影射影行列
        // '_'をwidthとheightに付けていたのはとあるライブラリのglobal変数に忖度してたんです
        // もう不要ですね
        this.set([
          2/width, 0, 0, 0,
          0, 2/height, 0, 0,
          0, 0, -2/(far-near), -(far+near)/(far-near),
          0, 0, 0, 1
        ]);
        return this;
      }
      setMatrixFromQuarternion(q){
        // qのノルムでスケール。
        // 正規化して回転行列
        // 順に掛ける
        // 単位クォータニオン前提でもいいんだけどなんかもったいないので
        const s = q.mag();
        if(s < Number.EPSILON){
          return new MT4();
        }
        const qRot = q.copy().mult(1/s);
        const axes = qRot.getAxes();
        this.set(
          axes.x.x, axes.y.x, axes.z.x, 0,
          axes.x.y, axes.y.y, axes.z.y, 0,
          axes.x.z, axes.y.z, axes.z.z, 0,
          0, 0, 0, 1
        );
        const scaleMat = MT4.getScale(s);
        this.multM(scaleMat);
        return this;
      }
      static create(){
        // 特殊ケースの場合は特殊な生成を適用する
        // 通常の、数を16個用意するとか、長さ9や16の配列を使う場合は普通に生成する
        const args = [...arguments];
        if(Array.isArray(args[0])){
          // 配列、数ならばgetRotationMatrix
          if(typeof(args[1]) === 'number'){
            return this.getRotationMatrix(args[0], args[1]);
          }
          // それ以外の場合は配列を元に通常生成
          return new this(...args);
        }
        // Vecta,数の場合もgetRotationMatrix
        if(args[0] instanceof Vecta && typeof(args[1]) === 'number'){
          return this.getRotationMatrix(args[0], args[1]);
        }
        // 第一引数がQuarternionの場合
        if(args[0] instanceof Quarternion){
          return this.getRotationMatrixQ(args[0]);
        }
        // 数で長さ4以下の場合
        if(typeof(args[0]) === 'number' && args.length <= 4){
          return this.getRotationMatrixQ(...args);
        }
        // それ以外は普通に作る
        return new this(...arguments);
      }
      static getRotationMatrix(axis, angle){
        // 引数が1個の場合には数である場合に(0,0,1)固定にするか
        if(arguments.length === 1 && typeof(axis) === 'number'){
          return this.getRotationMatrix(0, 0, 1, axis);
        }
        // 回転行列部分だけ取り出すか
        // 軸の指定方法は3種類
        if(Array.isArray(axis)){
          axis = new Vecta(axis[0], axis[1], axis[2]);
        }else if(arguments.length === 4){
          axis = new Vecta(arguments[0], arguments[1], arguments[2]);
          angle = arguments[3];
        }
        // 元のベクトルが変化しないようにする
        axis = axis.copy().normalize();
        // axisはベクトル。angleは角度。
        const C = Math.cos(angle);
        const OC = 1-Math.cos(angle);
        const S = Math.sin(angle);
        const {x, y, z} = axis;
        return new MT4(
          C + OC*x*x, OC*x*y - S*z, OC*x*z + S*y, 0,
          OC*x*y + S*z, C + OC*y*y, OC*y*z - S*x, 0,
          OC*x*z - S*y, OC*y*z + S*x, C + OC*z*z, 0,
          0, 0, 0, 1
        );
      }
      static getRotationMatrixQ(w=1, x=0, y=0, z=0){
        // wがQuarternionの場合はw.w,w.x,w.y,w.zで引数4つに落とす
        // このあと「~~Q」という関数をいくつか用意するんですが、
        // すべて「単位クォータニオン限定」です。
        // 要するにgltfのための関数群です。
        if (w instanceof Quarternion){
          return MT4.getRotationMatrixQ(w.w, w.x, w.y, w.z);
        }
        return new MT4(
          2*w*w-1 + 2*x*x, 2*(x*y - z*w), 2*(x*z + y*w), 0,
          2*(x*y + z*w), 2*w*w-1 + 2*y*y, 2*(y*z - x*w), 0,
          2*(x*z - y*w), 2*(y*z + x*w), 2*w*w-1 + 2*z*z, 0,
          0, 0, 0, 1
        );
      }
      // 引数のバリエーションが豊富でいちいちバリデーション掛けた方が負荷が大きい場合は
      // immutableをstaticで用意した方がいい。ベクトルとは事情が違う。こっちは関数も
      // 少ないし。臨機応変ということ。
      static getScale(){
        return (new MT4()).setScale(...arguments);
      }
      static getRotation(){
        return (new MT4()).setRotation(...arguments);
      }
      static getRotationQ(){
        return (new MT4()).setRotationQ(...arguments);
      }
      static getTranslation(){
        return (new MT4()).setTranslation(...arguments);
      }
      static getPerseProjection(){
        // パース射影行列。
        return (new MT4()).setPerseProjection(...arguments);
      }
      static getOrthoProjection(){
        // 平行投影射影行列。
        return (new MT4()).setOrthoProjection(...arguments);
      }
      static getMatrixFromQuarternion(){
        return (new MT4()).setMatrixFromQuarternion(...arguments);
      }
      static getCofactor(m, c = 0){
        // mの余因子を取得する関数
        // たとえばc=1の場合、左上から右に1,下に0のところでクロスで切断して
        // 符号は-1となりますね
        m = (m instanceof MT4 ? m.m : m);
        // mは16配列
        const a=c%4;
        const b=(c/4)|0;
        // 例：a=2,b=1の場合は2+4でpivotは6です
        // a=1,b=3の場合は4*3+1=13がpivotです～
        const detSign = 1-2*((a+b)&1);
        const u=[];
        for(let i=0;i<16;i++){
          if((i%4)===a || ((i/4)|0)===b)continue;
          u.push(m[i]);
        }
        return (u[0]*u[4]*u[8] + u[1]*u[5]*u[6] + u[2]*u[3]*u[7] - u[0]*u[5]*u[7] - u[1]*u[3]*u[8] - u[2]*u[4]*u[6])*detSign;
      }
      static assert(m, n, threshold = 0, directConsole = false){
        // mとnはMT4もしくは長さ16の配列とする。比較してtrue/falseを返す。
        // 閾値で緩和する。
        const mA = (m instanceof MT4 ? m.array() : m);
        const nA = (n instanceof MT4 ? n.array() : n);
        for(let i=0; i<4; i++){
          if(Math.abs(mA[i] - nA[i]) > threshold){
            console.log(`${i}: ${mA[i]}, ${nA[i]}`);
            if(directConsole){ console.log(false); }
            return false;
          }
        }
        if(directConsole){ console.log(true); }
        return true;
      }
    }

    // --------------------------------- QCamera --------------------------------- //

    // 射影は考慮しない。ビューのみ。なおデフォルトはyUpとする。上記のクラスを総動員する。
    // north → topに名称変更。これを使ってaxesを構成する。stateはeyeとcenterとノルム付きクォータニオン。理由は補間を楽にやるため。
    // カメラワークの汎用関数を導入。一般的に扱う。グローバル/ローカル乗算、視点と注視点どっちを固定するかのoption.
    // vRoidHubのような制限付きorbitControlは手動で構成することにした。またはそういうクラスを作ってもいいかもしれない。ただ自由が欲しい。

    // 射影行列は必要だということになった
    // ただしstateには含めず独立させる
    // 逆行列をセットで保持する
    // 取得するとき両方取得できるようにしておく
    // あとスクリーン座標関連のメソッドを充実させる感じで
    class QCamera{
      constructor(params = {}){
        // paramsではeye, center, topを配列やベクトルで定義する感じ。あとは要らない。
        this.eye = new Vecta();
        this.center = new Vecta();
        this.front = new Vecta();
        this.side = new Vecta();
        this.up = new Vecta();
        this.q = new Quarternion();
        this.view = new MT4();

        this.initialize(params);

        // projは別に設定する
        this.proj = new MT4();
        this.invProj = new MT4();

        this.states = {};
        this.saveState("default");
      }
      initialize(params = {}){
        // 据え置きは認めないものとする。
        // proj要らないや。やめよ。setProjに一任する。
        const {
          eye = [0,1,3], center = [0,0,0], top = [0,1,0]
        } = params;
        this.eye.set(eye);
        this.center.set(center);
        const topAxis = Vecta.create(top);
        this.setAxesFromParam(topAxis);
        this.setQuarternionFromAxes();
        this.setView();
        // fovとかパラメータで設定できるようにもする。継承で。
        return this;
      }
      setViewParam(params = {}){
        // 据え置きが無いとどう考えても不便なので用意します。
        // viewだけ。projは別にいい。setProjで遊ぶんで。topは保持できないんでご了承。
        const {
          eye = this.eye, center = this.center, top = [0,1,0]
        } = params;
        // 改変したうえでぶちこむ。
        this.initialize({eye, center, top});
        return this;
      }
      getParam(){
        return {eye:this.eye, center:this.center};
      }
      getAxes(){
        return {side:this.side, up:this.up, front:this.front};
      }
      getQuarternion(){
        return this.q;
      }
      setAxesFromParam(topAxis){
        // frontはeyeからcenterを引いたのち正規化する
        this.front.set(this.eye).sub(this.center).normalize();
        // 引数のベクトルは「上」を定めるもの。
        this.side.set(topAxis).cross(this.front).normalize(); // これでいいと思う。
        this.up.set(this.front).cross(this.side); // これでいいですね。
        // front,side,upがz,x,yに当たる。
        // crossのnon-immutableも使いどころあるじゃん。
        return this;
      }
      setAxesFromQuarternion(){
        // 当然だが単位クォータニオンでないと失敗する
        const axes = this.q.getAxes();
        this.side.set(axes.x);
        this.up.set(axes.y);
        this.front.set(axes.z);
        return this;
      }
      setQuarternionFromAxes(){
        // 直交行列からクォータニオンを出す例の方法
        // https://github.com/mrdoob/three.js/blob/r172/src/math/Quaternion.js#L294
        this.q = Quarternion.getFromAxes(this.side, this.up, this.front);
        return this;
      }
      setView(){
        // front, side, upから行列を作るだけ。
        // 意味は内積で軸成分を算出するところをイメージすれば分かりやすいかと
        this.view.set([
          this.side.x, this.side.y, this.side.z, 0,
          this.up.x, this.up.y, this.up.z, 0,
          this.front.x, this.front.y, this.front.z, 0,
          0, 0, 0, 1
        ]);
        this.view.multM([
          1, 0, 0, -this.eye.x,
          0, 1, 0, -this.eye.y,
          0, 0, 1, -this.eye.z,
          0, 0, 0, 1
        ]);
      }
      getView(){
        return this.view;
      }
      setProj(params = {}){
        // projという形で射影行列かそのソースが与えられているならそれをセットする。
        // そういう形式にする。継承では別の形を取る。
        const {proj} = params;
        if(proj !== undefined && (Array.isArray(proj) || proj instanceof MT4)){
          this.proj.set(proj);
          this.invProj.set(this.proj.invert(true));
        }
        return this;
      }
      getProj(invert = false){
        if(invert){ return this.invProj; }
        return this.proj;
      }
      getViewProj(){
        // viewProjection行列を取る。内容的にはビューしてからプロジェクションする。
        // これをpostProcessにおいてglobalPosition（の1.0付与版）に適用すると、別カメラのNDCをサクッと入手できる...はず。
        return this.proj.copy().multM(this.view);
      }
      cameraWork(params = {}){
        // qRotは作用子、globalは左乗算（falseで右乗算）、
        // centerFixedは注視点固定（falseで視点固定）
        // 網羅はしてないけどとりあえずこんなもんで。
        const {qRot, global = true, centerFixed = true} = params;
        const newQ = (global ? qRot.multQ(this.q, true) : this.q.multQ(qRot, true));
        this.q.set(newQ);
        this.setAxesFromQuarternion();
        const d = this.eye.dist(this.center);
        if(centerFixed){
          this.eye.set(this.center).addScalar(this.front, d);
        }else{
          this.center.set(this.eye).addScalar(this.front, -d);
        }
        this.setView();
        return this;
      }
      rotateCenterFixed(){
        // グローバル軸周り回転（注視点固定）
        const res = QCamera.validate(...arguments);
        const qRot = Quarternion.getFromAA(res.v, res.delta);
        return this.cameraWork({
          qRot:qRot, global:true, centerFixed:true
        });
      }
      rotateEyeFixed(){
        // グローバル軸周り回転（視点固定）
        const res = QCamera.validate(...arguments);
        const qRot = Quarternion.getFromAA(res.v, res.delta);
        return this.cameraWork({
          qRot:qRot, global:true, centerFixed:false
        });
      }
      spin(delta){
        // ローカルのup周りの回転（注視点固定）
        return this.cameraWork({
          qRot:Quarternion.getFromAA(0,1,0,delta), global:false, centerFixed:true
        });
      }
      pan(delta){
        // ローカルのup周りの回転（視点固定）
        return this.cameraWork({
          qRot:Quarternion.getFromAA(0,1,0,delta), global:false, centerFixed:false
        });
      }
      angle(delta){
        // ローカルのside周りの回転（注視点固定）
        return this.cameraWork({
          qRot:Quarternion.getFromAA(1,0,0,delta), global:false, centerFixed:true
        });
      }
      tilt(delta){
        // ローカルのside周りの回転（視点固定）
        return this.cameraWork({
          qRot:Quarternion.getFromAA(1,0,0,delta), global:false, centerFixed:false
        });
      }
      roll(delta){
        // ローカルのfront軸周りの回転
        return this.cameraWork({
          qRot:Quarternion.getFromAA(0,0,1,delta), global:false
        });
      }
      lookAt(){
        // centerがベクトルに一致するように、eyeとcenterを平行移動する。
        // 列挙と配列もOKである。
        const newCenter = QCamera.validate(...arguments).v;
        // newCenterはベクトル
        const difference = newCenter.sub(this.center);
        this.center.add(difference);
        this.eye.add(difference);
        this.setView();
        return this;
      }
      move(){
        // v.xだけside,v.yだけup,v.zだけfront方向にeyeとcenterを平行移動する。
        // ベクトルの他、列挙と配列がOKである。
        const v = QCamera.validate(...arguments).v;
        // vはベクトル
        const difference = new Vecta().addScalar(this.side, v.x).addScalar(this.up, v.y).addScalar(this.front, v.z);
        this.center.add(difference);
        this.eye.add(difference);
        this.setView();
        return this;
      }
      moveNDC(dx, dy){
        // dx, dyはNDCベースの変位. centerをその分だけ平行移動して、lookAtで一致させる。
        const centerNDC = this.getNDCFromGlobal(this.center);
        centerNDC.add(dx, dy, 0);
        const newCenter = this.getGlobalFromNDC(centerNDC.x, centerNDC.y, this.center);
        this.lookAt(newCenter);
        return this;
      }
      zoom(ratio, centerFixed = true){
        // ratioは正の数。これで割る。距離を。たとえば2倍拡大なら2で割る。
        // ビューの軸やクォータニオンの変化はありません。
        const d = this.eye.dist(this.center);
        if(centerFixed){
          this.eye.set(this.center).addScalar(this.front, d/ratio);
        }else{
          this.center.set(this.eye).addScalar(this.front, -d/ratio);
        }
        this.setView();
        return this;
      }
      saveState(stateName = "default"){
        const d = this.eye.dist(this.center);
        // eyeとノルム付きクォータニオンで復元できる。コピー取らないと更新されちゃうよ！
        this.states[stateName] = {
          eye:this.eye.copy(), center:this.center.copy(), q:this.q.mult(d, true)
        };
        return this;
      }
      loadState(stateName = "default"){
        const {eye, center, q} = this.states[stateName];
        this.q.set(q).normalize(); // 正規化する。
        this.setAxesFromQuarternion();
        this.eye.set(eye);
        this.center.set(center);
        this.setView();
        return this;
      }
      lerpState(fromStateName, toStateName, amt = 0){
        // 目と中心を結ぶ線分を動かしてその間の点で軌跡が短いものを取って、
        // それとqの補間から色々決める。
        // amtが0と1のときだけloadStateでやる。
        if(amt === 0){
          this.loadState(fromStateName);
          return this;
        }else if(amt === 1){
          this.loadState(toStateName);
          return this;
        }
        const {eye:fromEye, center:fromCenter, q:fromQ} = this.states[fromStateName];
        const {eye:toEye, center:toCenter, q:toQ} = this.states[toStateName];
        const eyeDiff = fromEye.copy().sub(toEye);
        const diffDiff = fromEye.copy().sub(toEye).sub(fromCenter).add(toCenter);
        const divider = diffDiff.magSq(); // magSqで書き直し
        let ratio = 1; // default.
        // dividerはfromのベクトルとtoのベクトルの差を表すもの
        // これが小さいならどこを中心にとっても大差ない。
        if (divider > Number.EPSILON){
          ratio = eyeDiff.dot(diffDiff) / divider;
          ratio = Math.max(0, Math.min(ratio, 1));
        }
        // これが補間された重心で、このあとでこれとratioと補間されたfrontを使って
        // eyeとcenterの位置を決める。
        const lerpedMedium = fromEye.copy().lerp(fromCenter, ratio).lerp(toEye.copy().lerp(toCenter, ratio), amt);
        // クォータニオンを補間する（fromQが変化しないようにtrueを指定）
        const lerpedQ = fromQ.slerp(toQ, amt, true);
        // ノルムと単位を分ける
        const lerpedDist = lerpedQ.mag();
        lerpedQ.mult(1/lerpedDist);
        this.q.set(lerpedQ);
        this.setAxesFromQuarternion();
        // eyeとcenterの更新
        this.eye.set(this.front).mult(ratio * lerpedDist).add(lerpedMedium);
        this.center.set(this.front).mult((ratio-1) * lerpedDist).add(lerpedMedium);
        // northは廃止されました
        this.setView();
        return this;
      }
      getNDCFromGlobal(v){
        // global点からNDCを計算するだけ。view, proj.
        // 引数はとりあえずベクトル限定でいいかと。
        const u = this.view.applyP(v, true);
        const p = this.proj.m;
        const divider = p[12]*u.x + p[13]*u.y + p[14]*u.z + p[15];
        this.proj.applyP(u);
        u.div(divider);
        // u.x, u.yがNDCで、u.zは-1～1の深度値。0.5倍して0.5を足すと正式な深度値
        // になる。0が最も近くで、1が最も遠い。
        return u;
      }
      getGlobalFromNDC(x1, y1, v){
        // x1,y1はNDCで、この点をNDCとするグローバル点のうち、vと同じview-zを持つ
        // ものを返す。まずvのview-zを取得する。次いで、目的のviewベクトルのうち
        // zと1は分かっているので、それを解とするinvProj係数の方程式を作ることで
        // 深度値と除数を算出。それらよりviewベクトルを作り、最終的にglobalまで
        // もっていく。
        // この式でいいかどうかは知らんです。式いじってたらこうなった。
        const ip = this.invProj.m;
        const z = this.view.applyP(v, true).z;
        const a = ip[8]*x1 + ip[9]*y1 + ip[11];
        const b = ip[10];
        const c = ip[12]*x1 + ip[13]*y1 + ip[15];
        const d = ip[14];
        const z1 = (a-c*z)/(d*z-b);
        const w = (d*z-b)/(a*d-b*c);
        const x = w*(ip[0]*x1 + ip[1]*y1 + ip[2]*z1 + ip[3]);
        const y = w*(ip[4]*x1 + ip[5]*y1 + ip[6]*z1 + ip[7]);
        // 最終的にglobalまでもっていく
        const result = this.eye.copy().addScalar(this.side, x).addScalar(this.up, y).addScalar(this.front, z);
        // できたかも。
        return result;
      }
      static validate(){
        // ベクトルに関しては数の列挙と配列とベクトルを許す。それと回転角。
        const args = [...arguments];
        if(args.length === 1){
          // 引数の個数が1の場合は0を補う
          return QCamera.validate(args[0], 0);
        }else if(args.length === 3){
          // 引数の個数が3の場合は0を補う
          return QCamera.validate(args[0], args[1], args[2], 0);
        }else if(args.length === 4 && typeof(args[0]) === 'number'){
          // 引数の個数が4の場合は始めの3つでベクトル
          return {v:new Vecta(args[0], args[1], args[2]), delta:args[3]};
        }else if(arguments.length === 2){
          // 引数の個数が2の場合は配列かベクトルからベクトル
          if(args[0] instanceof Vecta){
            return {v:args[0], delta:args[1]};
          }else if(Array.isArray(args[0])){
            return {v:new Vecta(args[0][0], args[0][1], args[0][2]), delta:args[1]};
          }
        }
        return {v:new Vecta(0,1,0), delta:0};
      }
    }

    // perseの射影を生成時に用意できる便利版
    class QCameraPerse extends QCamera{
      constructor(params = {}){
        super(params);
        this.fov = 1;
        this.aspect = 1;
        this.near = 0.1;
        this.far = 10;
        this.setProj(params);
      }
      setProj(params = {}){
        const {
          fov = this.fov, aspect = this.aspect,
          near = this.near, far = this.far
        } = params;
        this.fov = fov;
        this.aspect = aspect;
        this.near = near;
        this.far = far;
        this.proj.setPerseProjection(fov, aspect, near, far);
        this.invProj.set(this.proj.invert(true));
        return this;
      }
      static create(params = {}){
        return new this(params);
      }
    }

    // orthoの射影を生成時に用意できる便利版
    class QCameraOrtho extends QCamera{
      constructor(params = {}){
        super(params);
        this.width = 4;
        this.height = 4;
        this.near = 0.1;
        this.far = 10;
        this.setProj(params);
      }
      setProj(params = {}){
        const {
          width:w = this.width, height:h = this.height,
          near = this.near, far = this.far
        } = params;
        this.width = w;
        this.height = h;
        this.near = near;
        this.far = far;
        this.proj.setOrthoProjection(w, h, near, far);
        this.invProj.set(this.proj.invert(true));
        return this;
      }
      static create(params = {}){
        return new this(params);
      }
    }

    // --------------------------------- MT3 --------------------------------- //

    class MT3{
      constructor(){
        // 列挙または配列。
        const args = [...arguments];
        this.m = new Float32Array(9);
        // DataViewの場合は事故なので、ここで弾いておく。
        if(args.length === 0 || args[0] instanceof DataView){
          // 空っぽの場合
          for(let i=0; i<9; i++){
            this.m[i] = (i%4===0 ? 1 : 0); // 単位行列
          }
        }else if(args.length === 4){
          // 2x2の場合（単位行列でベースを作って左上だけ上書きする）
          for(let i=0; i<9; i++){
            this.m[i] = (i%4===0 ? 1 : 0); // 単位行列
          }
          for(let y=0; y<2; y++){
            for(let x=0; x<2; x++){
              this.m[3*y+x] = args[2*y+x];
            }
          }
        }else{
          // 3x3の場合も含めて「その他」
          // args[0]が配列の場合はそれを採用する形。残りは0とする。
          // ああ型付配列はArray.isArrayだとだめか？
          // isViewでいいや。DataViewの場合はそもそも作れないからな。
          const data = (Array.isArray(args[0]) || ArrayBuffer.isView(args[0]) ? args[0] : args);
          for(let i=0; i<9; i++){
            if(i<data.length){
              this.m[i] = data[i];
            }else{
              this.m[i] = 0;
            }
          }
        }
      }
      set(n){
        if(Array.isArray(n)){
          if(n.length === 4){
            // 4の場合は左上の2x2におく
            for(let i=0; i<9; i++){
              this.m[i] = (i%4===0 ? 1 : 0); // 単位行列
            }
            // 左上だけ上書き
            for(let y=0; y<2; y++){
              for(let x=0; x<2; x++){
                this.m[3*y+x] = n[2*y+x];
              }
            }
          }else{
            // 0埋めしてるけど基本9想定
            for(let i=0; i<9; i++){
              if(i < n.length){ this.m[i] = n[i]; }else{ this.m[i] = 0; }
            }
          }
          return this;
        }else if(typeof(arguments[0]) === 'number'){
          // 列挙の場合
          const args = [...arguments];
          return this.set(args);
        }
        // 最後に、普通に行列の場合
        for(let i=0; i<9; i++){ this.m[i] = n.m[i]; }
        return this;
      }
      copy(){
        const m = new MT3();
        return m.set(this);
      }
      show(directConsole = false, threshold = 0){
        // 閾値でチェックして絶対値がそれ未満であれば0とする
        const showValues = [];
        for(let i=0; i<9; i++){
          showValues.push(Math.abs(this.m[i]) < threshold ? 0 : this.m[i]);
        }
        // trueの場合は直接コンソールに出す
        const info = `${showValues[0]}, ${showValues[1]}, ${showValues[2]}, \n${showValues[3]}, ${showValues[4]}, ${showValues[5]}, \n${showValues[6]}, ${showValues[7]}, ${showValues[8]}`;
        if(directConsole){
          console.log(info);
        }
        return info;
      }
      convert(){
        // まあ要らないんだけど0,3,1,4,2,5の配列を返すんです。要らないけど。
        return [this.m[0], this.m[3], this.m[1], this.m[4], this.m[2], this.m[5]];
      }
      array(){
        // Float32Arrayではなく通常のArray形式で成分配列を返す。一列につなげたりするのに便利かと。Float32はpushとか使えないし。
        const a = new Array(9);
        for(let i=0; i<9; i++){ a[i] = this.m[i]; }
        return a;
      }
      init(){
        // 単位行列で初期化
        this.set([1,0,0, 0,1,0, 0,0,1]);
        return this;
      }
      add(n, immutable = false){
        // 和
        if(immutable){
          return this.copy().add(n, false);
        }
        const target = (Array.isArray(n) ? n : n.m);
        for(let i=0; i<9; i++){
          this.m[i] += target[i];
        }
        return this;
      }
      sub(n, immutable = false){
        // 差
        if(immutable){
          return this.copy().sub(n, false);
        }
        const target = (Array.isArray(n) ? n : n.m);
        for(let i=0; i<9; i++){
          this.m[i] -= target[i];
        }
        return this;
      }
      lerp(n, ratio=0, immutable = false){
        // MT4と同じようなlerpをMT3にも導入
        if(immutable){
          return this.copy().lerp(n, ratio, false);
        }
        const target = (Array.isArray(n) ? n : n.m);
        for(let i=0; i<9; i++){
          this.m[i] = (1-ratio)*this.m[i] + ratio*target[i];
        }
        return this;
      }
      applyP(v, immutable = false){
        // vは3次元ベクトルでx,y,z成分を持つ
        // {x,y,z}なら何でもあり。
        if(immutable){
          // 不変
          return this.applyP(v.copy(), false);
        }
        const {x:a, y:b, z:c} = v;
        v.x = this.m[0]*a + this.m[1]*b + this.m[2]*c;
        v.y = this.m[3]*a + this.m[4]*b + this.m[5]*c;
        v.z = this.m[6]*a + this.m[7]*b + this.m[8]*c;
        return v;
      }
      multM(n, immutable = false){
        // nのところには配列も入れられるようにする。ただし長さは9限定とする。
        if(immutable){
          // 不変
          return this.copy().multM(n, false);
        }
        const target = (Array.isArray(n) ? n : n.m);
        const m2 = new Array(9);
        for(let i=0; i<9; i++){ m2[i] = this.m[i]; }
        for(let k=0; k<3; k++){
          for(let i=0; i<3; i++){
            this.m[3*k+i] = m2[3*k]*target[i] + m2[3*k+1]*target[i+3] + m2[3*k+2]*target[i+6];
          }
        }
        return this;
      }
      inverseMultM(n, immutable = false){
        // nのところには配列も入れられるようにする。ただし長さは9限定とする。
        if(immutable){
          // 不変
          return this.copy().inverseMultM(n, false);
        }
        const target = (Array.isArray(n) ? n : n.m);
        const m2 = new Array(9);
        for(let i=0; i<9; i++){ m2[i] = this.m[i]; }
        for(let k=0; k<3; k++){
          for(let i=0; i<3; i++){
            this.m[3*k+i] = target[3*k]*m2[i] + target[3*k+1]*m2[i+3] + target[3*k+2]*m2[i+6];
          }
        }
        return this;
      }
      transpose(immutable = false){
        if(immutable){
          return this.copy().transpose(false);
        }
        let swapper;
        for(let k=0; k<3; k++){
          for(let i=k+1; i<3; i++){
            swapper = this.m[3*k+i];
            this.m[3*k+i] = this.m[3*i+k];
            this.m[3*i+k] = swapper;
          }
        }
        return this;
      }
      invert(immutable = false){
        if(immutable){
          return this.copy().invert(false);
        }
        const n = this.array();
        const det = n[0]*n[4]*n[8] + n[1]*n[5]*n[6] + n[2]*n[3]*n[7] - n[2]*n[4]*n[6] - n[1]*n[3]*n[8] - n[0]*n[5]*n[7];
        const indices = [4,8,5,7, 2,7,1,8, 1,5,2,4,
                         5,6,3,8, 0,8,2,6, 2,3,0,5,
                         3,7,4,6, 1,6,0,7, 0,4,1,3];
        for(let i=0; i<9; i++){
          const offset = i*4;
          const a0 = indices[offset];
          const a1 = indices[offset+1];
          const a2 = indices[offset+2];
          const a3 = indices[offset+3];
          this.m[i] = (n[a0] * n[a1] - n[a2] * n[a3]) / det;
        }
        return this;
      }
      localScale(a=1,b=1){
        // 引数が1つなら全部一緒
        if(arguments.length === 1){
          b = a;
        }
        // a,0,0,0,b,0,0,0,1を右から掛ける。局所原点に対してa倍、b倍される
        return this.multM([a,0,0,0,b,0,0,0,1]);
      }
      globalScale(a=1,b=1){
        // 引数が1つなら全部一緒
        if(arguments.length === 1){
          b = a;
        }
        // a,0,0,0,b,0,0,0,1を左から掛ける。大域原点中心で成分ごとに拡大される。
        return this.inverseMultM([a,0,0,0,b,0,0,0,1]);
      }
      localTranslation(a=0,b=0){
        // 1,0,a,0,1,b,0,0,1を右から掛ける。局所原点にa*ex+b*eyが足される。
        return this.multM([1,0,a,0,1,b,0,0,1]);
      }
      globalTranslation(a=0,b=0){
        // 1,0,a,0,1,b,0,0,1を左から掛ける。局所原点が(a,b)だけ移動する。
        return this.inverseMultM([1,0,a,0,1,b,0,0,1]);
      }
      localRotation(t=0){
        // cos(t),-sin(t),0,sin(t),cos(t),0,0,0,1を右から掛ける。
        // 座標軸が局所原点中心にtだけ回転する。
        const c = Math.cos(t);
        const s = Math.sin(t);
        return this.multM([c,-s,0,s,c,0,0,0,1]);
      }
      globalRotation(t=0){
        // cos(t),-sin(t),0,sin(t),cos(t),0,0,0,1を左から掛ける。
        // 座標軸が大域原点中心にtだけ回転する。
        const c = Math.cos(t);
        const s = Math.sin(t);
        return this.inverseMultM([c,-s,0,s,c,0,0,0,1]);
      }
      setScale(a=1,b=1){
        return this.init().localScale(...arguments);
      }
      setTranslation(a=0,b=0,c=0){
        return this.init().localTranslation(...arguments);
      }
      setRotation(t=0){
        return this.init().localRotation(...arguments);
      }
      scale(){
        return this.localScale(...arguments);
      }
      translation(){
        return this.localTranslation(...arguments);
      }
      rotation(){
        return this.localRotation(...arguments);
      }
      static create(){
        // MT4のような多彩な生成方法はないんで、単純に引数生成でいいです。
        return new this(...arguments);
      }
      static getScale(){
        return this.create().setScale(...arguments);
      }
      static getRotation(){
        return this.create().setRotation(...arguments);
      }
      static getTranslation(){
        return this.create().setTranslation(...arguments);
      }
    }

    tools.Vecta = Vecta;
    tools.Quarternion = Quarternion;
    tools.MT4 = MT4;
    tools.QCamera = QCamera;
    tools.QCameraPerse = QCameraPerse;
    tools.QCameraOrtho = QCameraOrtho;
    tools.MT3 = MT3;

    return tools;
  })();

  // ------------------------------------------------------------------------------------------------------------------------------------------ //

  const webglUtils = (function(){
    const utils = {};
    const {UndefinedErrorCatcher, TypeErrorCatcher} = foxErrors;
    const {parseDesignDescription} = foxParse;
    const {Vecta, MT3, MT4, Quarternion} = fox3Dtools;
    const {createOffscreen} = domUtils;

    const {getTextAlign} = foxUtils;

    // gl定数
    const gls = {
      "depth_buffer_bit": 256,
      "stencil_buffer_bit": 1024,
      "color_buffer_bit": 16384,
      "points": 0,
      "lines": 1,
      "line_loop": 2,
      "line_strip": 3,
      "triangles": 4,
      "triangle_strip": 5,
      "triangle_fan": 6,
      "zero": 0,
      "one": 1,
      "src_color": 768,
      "one_minus_src_color": 769,
      "src_alpha": 770,
      "one_minus_src_alpha": 771,
      "dst_alpha": 772,
      "one_minus_dst_alpha": 773,
      "dst_color": 774,
      "one_minus_dst_color": 775,
      "src_alpha_saturate": 776,
      "constant_color": 32769,
      "one_minus_constant_color": 32770,
      "constant_alpha": 32771,
      "one_minus_constant_alpha": 32772,
      "func_add": 32774,
      "func_subtract": 32778,
      "func_reverse_subtract": 32779,
      "static_draw": 35044,
      "stream_draw": 35040,
      "dynamic_draw": 35048,
      "array_buffer": 34962,
      "element_array_buffer": 34963,
      "buffer_size": 34660,
      "buffer_usage": 34661,
      "current_vertex_attrib": 34342,
      "vertex_attrib_array_enabled": 34338,
      "vertex_attrib_array_size": 34339,
      "vertex_attrib_array_stride": 34340,
      "vertex_attrib_array_type": 34341,
      "vertex_attrib_array_normalized": 34922,
      "vertex_attrib_array_pointer": 34373,
      "vertex_attrib_array_buffer_binding": 34975,
      "cull_face": 2884,
      "front": 1028,
      "back": 1029,
      "front_and_back": 1032,
      "blend": 3042,
      "depth_test": 2929,
      "dither": 3024,
      "polygon_offset_fill": 32823,
      "sample_alpha_to_coverage": 32926,
      "sample_coverage": 32928,
      "scissor_test": 3089,
      "stencil_test": 2960,
      "byte": 5120,
      "unsigned_byte": 5121,
      "short": 5122,
      "unsigned_short": 5123,
      "int": 5124,
      "unsigned_int": 5125,
      "float": 5126,
      "depth_component": 6402,
      "alpha": 6406,
      "rgb": 6407,
      "rgba": 6408,
      "luminance": 6409,
      "luminance_alpha": 6410,
      "unsigned_short_4_4_4_4": 32819,
      "unsigned_short_5_5_5_1": 32820,
      "unsigned_short_5_6_5": 33635,
      "fragment_shader": 35632,
      "vertex_shader": 35633,
      "compile_status": 35713,
      "delete_status": 35712,
      "link_status": 35714,
      "validate_status": 35715,
      "attached_shaders": 35717,
      "active_attributes": 35721,
      "active_uniforms": 35718,
      "max_vertex_attribs": 34921,
      "max_vertex_uniform_vectors": 36347,
      "max_varying_vectors": 36348,
      "max_combined_texture_image_units": 35661,
      "max_vertex_texture_image_units": 35660,
      "max_texture_image_units": 34930,
      "max_fragment_uniform_vectors": 36349,
      "shader_type": 35663,
      "shading_language_version": 35724,
      "current_program": 35725,
      "never": 512,
      "less": 513,
      "equal": 514,
      "lequal": 515,
      "greater": 516,
      "notequal": 517,
      "gequal": 518,
      "always": 519,
      "keep": 7680,
      "replace": 7681,
      "incr": 7682,
      "decr": 7683,
      "invert": 5386,
      "incr_wrap": 34055,
      "decr_wrap": 34056,
      "nearest": 9728,
      "linear": 9729,
      "nearest_mipmap_nearest": 9984,
      "linear_mipmap_nearest": 9985,
      "nearest_mipmap_linear": 9986,
      "linear_mipmap_linear": 9987,
      "texture_mag_filter": 10240,
      "texture_min_filter": 10241,
      "texture_wrap_s": 10242,
      "texture_wrap_t": 10243,
      "texture_2d": 3553,
      "texture": 5890,
      "texture_cube_map": 34067,
      "texture_binding_cube_map": 34068,
      "texture_cube_map_positive_x": 34069,
      "texture_cube_map_negative_x": 34070,
      "texture_cube_map_positive_y": 34071,
      "texture_cube_map_negative_y": 34072,
      "texture_cube_map_positive_z": 34073,
      "texture_cube_map_negative_z": 34074,
      "max_cube_map_texture_size": 34076,
      "texture0": 33984,
      "texture1": 33985,
      "texture2": 33986,
      "texture3": 33987,
      "texture4": 33988,
      "texture5": 33989,
      "texture6": 33990,
      "texture7": 33991,
      "texture8": 33992,
      "texture9": 33993,
      "texture10": 33994,
      "texture11": 33995,
      "texture12": 33996,
      "texture13": 33997,
      "texture14": 33998,
      "texture15": 33999,
      "texture16": 34000,
      "texture17": 34001,
      "texture18": 34002,
      "texture19": 34003,
      "texture20": 34004,
      "texture21": 34005,
      "texture22": 34006,
      "texture23": 34007,
      "texture24": 34008,
      "texture25": 34009,
      "texture26": 34010,
      "texture27": 34011,
      "texture28": 34012,
      "texture29": 34013,
      "texture30": 34014,
      "texture31": 34015,
      "active_texture": 34016,
      "repeat": 10497,
      "clamp_to_edge": 33071,
      "mirrored_repeat": 33648,
      "float_vec2": 35664,
      "float_vec3": 35665,
      "float_vec4": 35666,
      "int_vec2": 35667,
      "int_vec3": 35668,
      "int_vec4": 35669,
      "bool": 35670,
      "bool_vec2": 35671,
      "bool_vec3": 35672,
      "bool_vec4": 35673,
      "float_mat2": 35674,
      "float_mat3": 35675,
      "float_mat4": 35676,
      "sampler_2d": 35678,
      "sampler_cube": 35680,
      "red": 6403,
      "rgb8": 32849,
      "rgba8": 32856,
      "rgb10_a2": 32857,
      "texture_3d": 32879,
      "texture_wrap_r": 32882,
      "texture_min_lod": 33082,
      "texture_max_lod": 33083,
      "texture_base_level": 33084,
      "texture_max_level": 33085,
      "texture_compare_mode": 34892,
      "texture_compare_func": 34893,
      "srgb": 35904,
      "srgb8": 35905,
      "srgb8_alpha8": 35907,
      "compare_ref_to_texture": 34894,
      "rgba32f": 34836,
      "rgb32f": 34837,
      "rgba16f": 34842,
      "rgb16f": 34843,
      "texture_2d_array": 35866,
      "texture_binding_2d_array": 35869,
      "r11f_g11f_b10f": 35898,
      "rgb9_e5": 35901,
      "rgba32ui": 36208,
      "rgb32ui": 36209,
      "rgba16ui": 36214,
      "rgb16ui": 36215,
      "rgba8ui": 36220,
      "rgb8ui": 36221,
      "rgba32i": 36226,
      "rgb32i": 36227,
      "rgba16i": 36232,
      "rgb16i": 36233,
      "rgba8i": 36238,
      "rgb8i": 36239,
      "red_integer": 36244,
      "rgb_integer": 36248,
      "rgba_integer": 36249,
      "r8": 33321,
      "rg8": 33323,
      "r16f": 33325,
      "r32f": 33326,
      "rg16f": 33327,
      "rg32f": 33328,
      "r8i": 33329,
      "r8ui": 33330,
      "r16i": 33331,
      "r16ui": 33332,
      "r32i": 33333,
      "r32ui": 33334,
      "rg8i": 33335,
      "rg8ui": 33336,
      "rg16i": 33337,
      "rg16ui": 33338,
      "rg32i": 33339,
      "rg32ui": 33340,
      "r8_snorm": 36756,
      "rg8_snorm": 36757,
      "rgb8_snorm": 36758,
      "rgba8_snorm": 36759,
      "rgb10_a2ui": 36975,
      "texture_immutable_format": 37167,
      "texture_immutable_levels": 33503,
      "float_mat2x3": 35685,
      "float_mat2x4": 35686,
      "float_mat3x2": 35687,
      "float_mat3x4": 35688,
      "float_mat4x2": 35689,
      "float_mat4x3": 35690,
      "unsigned_int_vec2": 36294,
      "unsigned_int_vec3": 36295,
      "unsigned_int_vec4": 36296,
      "unsigned_normalized": 35863,
      "signed_normalized": 36764,
      "depth_component24": 33190,
      "stream_read": 35041,
      "stream_copy": 35042,
      "static_read": 35045,
      "static_copy": 35046,
      "dynamic_read": 35049,
      "dynamic_copy": 35050,
      "depth_component32f": 36012,
      "depth32f_stencil8": 36013,
      "invalid_index": 4294967295,
      "timeout_ignored": -1,
      "max_client_wait_timeout_webgl": 37447,
      "sampler_3d": 35679,
      "sampler_2d_shadow": 35682,
      "sampler_2d_array": 36289,
      "sampler_2d_array_shadow": 36292,
      "sampler_cube_shadow": 36293,
      "int_sampler_2d": 36298,
      "int_sampler_3d": 36299,
      "int_sampler_cube": 36300,
      "int_sampler_2d_array": 36303,
      "unsigned_int_sampler_2d": 36306,
      "unsigned_int_sampler_3d": 36307,
      "unsigned_int_sampler_cube": 36308,
      "unsigned_int_sampler_2d_array": 36311,
      "max_samples": 36183,
      "sampler_binding": 35097,
      "framebuffer": 36160,
      "renderbuffer": 36161,
      "rgba4": 32854,
      "rgb5_a1": 32855,
      "rgb565": 36194,
      "depth_component16": 33189,
      "stencil_index8": 36168,
      "depth_stencil": 34041,
      "renderbuffer_width": 36162,
      "renderbuffer_height": 36163,
      "renderbuffer_internal_format": 36164,
      "renderbuffer_red_size": 36176,
      "renderbuffer_green_size": 36177,
      "renderbuffer_blue_size": 36178,
      "renderbuffer_alpha_size": 36179,
      "renderbuffer_depth_size": 36180,
      "renderbuffer_stencil_size": 36181,
      "framebuffer_attachment_object_type": 36048,
      "framebuffer_attachment_object_name": 36049,
      "framebuffer_attachment_texture_level": 36050,
      "framebuffer_attachment_texture_cube_map_face": 36051,
      "color_attachment0": 36064,
      "depth_attachment": 36096,
      "stencil_attachment": 36128,
      "depth_stencil_attachment": 33306,
      "none": 0,
      "framebuffer_complete": 36053,
      "framebuffer_incomplete_attachment": 36054,
      "framebuffer_incomplete_missing_attachment": 36055,
      "framebuffer_incomplete_dimensions": 36057,
      "framebuffer_unsupported": 36061,
      "framebuffer_binding": 36006,
      "renderbuffer_binding": 36007,
      "max_renderbuffer_size": 34024,
      "invalid_framebuffer_operation": 1286,
      "framebuffer_attachment_color_encoding": 33296,
      "framebuffer_attachment_component_type": 33297,
      "framebuffer_attachment_red_size": 33298,
      "framebuffer_attachment_green_size": 33299,
      "framebuffer_attachment_blue_size": 33300,
      "framebuffer_attachment_alpha_size": 33301,
      "framebuffer_attachment_depth_size": 33302,
      "framebuffer_attachment_stencil_size": 33303,
      "framebuffer_default": 33304,
      "depth24_stencil8": 35056,
      "draw_framebuffer_binding": 36006,
      "read_framebuffer": 36008,
      "draw_framebuffer": 36009,
      "read_framebuffer_binding": 36010,
      "renderbuffer_samples": 36011,
      "framebuffer_attachment_texture_layer": 36052,
      "framebuffer_incomplete_multisample": 36182,
      "unsigned_int_2_10_10_10_rev": 33640,
      "unsigned_int_10f_11f_11f_rev": 35899,
      "unsigned_int_5_9_9_9_rev": 35902,
      "float_32_unsigned_int_24_8_rev": 36269,
      "unsigned_int_24_8": 34042,
      "half_float": 5131,
      "rg": 33319,
      "rg_integer": 33320,
      "int_2_10_10_10_rev": 36255,
      "max_draw_buffers": 34852,
      "draw_buffer0": 34853,
      "draw_buffer1": 34854,
      "draw_buffer2": 34855,
      "draw_buffer3": 34856,
      "draw_buffer4": 34857,
      "draw_buffer5": 34858,
      "draw_buffer6": 34859,
      "draw_buffer7": 34860,
      "draw_buffer8": 34861,
      "draw_buffer9": 34862,
      "draw_buffer10": 34863,
      "draw_buffer11": 34864,
      "draw_buffer12": 34865,
      "draw_buffer13": 34866,
      "draw_buffer14": 34867,
      "draw_buffer15": 34868,
      "max_color_attachments": 36063,
      "color_attachment1": 36065,
      "color_attachment2": 36066,
      "color_attachment3": 36067,
      "color_attachment4": 36068,
      "color_attachment5": 36069,
      "color_attachment6": 36070,
      "color_attachment7": 36071,
      "color_attachment8": 36072,
      "color_attachment9": 36073,
      "color_attachment10": 36074,
      "color_attachment11": 36075,
      "color_attachment12": 36076,
      "color_attachment13": 36077,
      "color_attachment14": 36078,
      "color_attachment15": 36079,
      "cube_px": 34069,
      "cube_nx": 34070,
      "cube_py": 34071,
      "cube_ny": 34072,
      "cube_pz": 34073,
      "cube_nz": 34074,
      "ubyte": 5121,
      "ushort": 5123,
      "uint": 5125,
      "mat2x3": 35685,
      "mat2x4": 35686,
      "mat3x2": 35687,
      "mat3x4": 35688,
      "mat4x2": 35689,
      "mat4x3": 35690,
      "vec2": 35664,
      "vec3": 35665,
      "vec4": 35666,
      "ivec2": 35667,
      "ivec3": 35668,
      "ivec4": 35669,
      "bvec2": 35671,
      "bvec3": 35672,
      "bvec4": 35673,
      "mat2": 35674,
      "mat3": 35675,
      "mat4": 35676,
      "sampler2D": 35678,
      "sampler3D": 35679,
      "samplerCube": 35680,
      "sampler2DArray": 36289,
      "DBB": 256,
      "SBB": 1024,
      "CBB": 16384,
      "clamp": 33071,
      "mirror": 33648,
      "2d": 3553,
      "cube": 34067,
      "3d": 32879,
      "2d_array": 35866,
      "px": 34069,
      "nx": 34070,
      "py": 34071,
      "ny": 34072,
      "pz": 34073,
      "nz": 34074
    };

    // 運用上は「glEnum」という関数にしよう。そんで、数の場合はそのまま。
    // defaultValueは廃止。理由は新規追加がしにくくなるから。
    function glEnum(value = ''){
      // 数の場合はそのまま返す
      if(typeof(value) === 'number'){ return value; }
      // stringの場合は検索して返す。
      // 見つからない場合はエラーを返す。null.
      if(typeof(value) === 'string'){
        const v = gls[value];
        if(v !== undefined){ return v; }
        console.error('glEnum: invalid key.');
        return null;
      }
      console.error('glEnum: invalid type.')
      return null;
    }
    // 運用事例：const drawCallEnum = glEnum(drawCall);

    const glt = {
      Int8Array:Int8Array,
      Uint8Array:Uint8Array,
      Uint8ClampedArray:Uint8ClampedArray,
      Int16Array:Int16Array,
      Uint16Array:Uint16Array,
      Int32Array:Int32Array,
      Uint32Array:Uint32Array,
      Float32Array:Float32Array,
      Float64Array:Float64Array,
      BigInt64Array:BigInt64Array,
      BigUint64Array:BigUint64Array,
      TypedArray:Object.getPrototypeOf(Float32Array),
      isTypedArray: (value) => { return Object.getPrototypeOf(value) === glt.TypedArray; }
    };

    // 'Float32Array' -> Float32Array
    // defaultValueは廃止。理由は新規追加がしにくくなるから。
    function glTypedArray(value = ''){
      // 型付配列の場合はそのまま返す
      if(glt.isTypedArray(value)){ return value; }
      // 文字列の場合は調べてそれを返す。
      if(typeof(value) === 'string'){
        const v = glt[value];
        if(v !== undefined){ return v; }
        console.error('glTypedArray: invalid key.');
        return null;
      }
      console.error('glTypedArray: invalid type.');
      return null;
    }

    class UniformWrapper{
      constructor(gl, pg, uniform, location){
        this.gl = gl;
        this.pg = pg;
        this.name = uniform.name;
        // uniformBlock関連の場合locationがnullになるので、それを回避するために引数にlocationを追加しました。
        this.location = location;
        //this.location = gl.getUniformLocation(pg, this.name);
        // typeはここでvec3とかmat2x4とかにする。
        this.type = UniformWrapper.parseUniformType(gl, uniform.type);
        // size. 1,2,3,4とか。samplerは1でいいっすね。matは2x3とかにする。つまり文字列。サイズ文字列。
        // uniform.sizeははっきり言って使い道が無いので無視。typeはパース後の文字列を使う。当然ですが。
        this.size = UniformWrapper.parseUniformSize(gl, this.type);
        const splittedName = this.name.split(".");
        const tail = splittedName.at(-1);
        // 配列かどうか
        this.isArray = (tail.match(/[0]/) !== null);
        // 行列かどうか（行列はいずれにせよ配列を使うんで、バリデーションで失敗するのを防ぐ）
        this.isMatrix = (this.type.match(/mat/) !== null);
        // 関数登録
        this.uniformFunction = UniformWrapper.getUniformFunction(gl, this.location, this.size, this.type, this.isArray);
      }
      setValue(value){
        // 配列が来るんで、ばらすかどうか決める。
        // 構造体の場合はObjectを指定するが、ここにObjectが来ることはない。
        // なお行列の場合は配列「ではない」場合でも配列を用意するので、そこだけ注意する。サンプラはそもそも配列にできない。
        if(this.isArray || this.isMatrix){
          this.uniformFunction(value);
        }else{
          this.uniformFunction(...value);
        }
      }
      show(){
        const detail = `name:${this.name}, size:${this.size}, type:${this.type}, isArray:${this.isArray}, isMatrix:${this.isMatrix}`;
        console.log(detail);
        return detail;
      }
      getValue(index = 0){
        // 値取得の関数があったはずなので一応用意しとく。
        // 配列の場合、まとめて取得することはできない。ロケーションをあらかじめ用意しておくのは冗長なので、その場で取得する。
        if(this.isArray){
          const properName = this.name.replace(/(?<=.*)\[[0-9]{1}\](?=$)/, `[${index}]`);
          const tmpLocation = this.gl.getUniformLocation(this.pg, properName);
          return this.gl.getUniform(this.pg, tmpLocation);
        }else{
          return this.gl.getUniform(this.pg, this.location);
        }
        return null;
      }
      static create(gl, pg, uniform, location){
        return new this(gl, pg, uniform, location);
      }
      static parseUniformType(gl, type){
        switch(type){
          case gl.FLOAT: return 'float1';
          case gl.FLOAT_VEC2: return 'float2';
          case gl.FLOAT_VEC3: return 'float3';
          case gl.FLOAT_VEC4: return 'float4';
          case gl.INT: return 'int1';
          case gl.INT_VEC2: return 'int2';
          case gl.INT_VEC3: return 'int3';
          case gl.INT_VEC4: return 'int4';
          case gl.UNSIGNED_INT: return 'uint1';
          case gl.UNSIGNED_INT_VEC2: return 'uint2';
          case gl.UNSIGNED_INT_VEC3: return 'uint3';
          case gl.UNSIGNED_INT_VEC4: return 'uint4';
          case gl.BOOL: return 'bool1';
          case gl.BOOL_VEC2: return 'bool2';
          case gl.BOOL_VEC3: return 'bool3';
          case gl.BOOL_VEC4: return 'bool4';
          case gl.SAMPLER_2D: return 'sampler2D';
          case gl.SAMPLER_3D: return 'sampler3D';
          case gl.SAMPLER_CUBE: return 'samplerCube';
          case gl.SAMPLER_2D_ARRAY: return 'sampler2DArray';
          case gl.SAMPLER_2D_SHADOW: return 'sampler2DShadow'; // sampler2DShadowを追加
          case gl.INT_SAMPLER_2D: return 'isampler2D'; // isampler2Dを追加
          case gl.INT_SAMPLER_CUBE: return 'isamplerCube'; // isamplerCubeを追加
          case gl.INT_SAMPLER_2D_ARRAY: return 'isampler2DArray'; // isampler2DArrayを追加
          case gl.INT_SAMPLER_3D: return 'isampler3D'; // isampler3Dを追加
          case gl.UNSIGNED_INT_SAMPLER_2D: return 'usampler2D'; // usampler2Dを追加
          case gl.UNSIGNED_INT_SAMPLER_CUBE: return 'usamplerCube'; // usamplerCubeを追加
          case gl.UNSIGNED_INT_SAMPLER_2D_ARRAY: return 'usampler2DArray'; // usampler2DArrayを追加
          case gl.UNSIGNED_INT_SAMPLER_3D: return 'usampler3D'; // usampler3Dを追加
          case gl.FLOAT_MAT2: return 'mat2';
          case gl.FLOAT_MAT3: return 'mat3';
          case gl.FLOAT_MAT4: return 'mat4';
          case gl.FLOAT_MAT2x3: return 'mat2x3';
          case gl.FLOAT_MAT2x4: return 'mat2x4';
          case gl.FLOAT_MAT3x2: return 'mat3x2';
          case gl.FLOAT_MAT3x4: return 'mat3x4';
          case gl.FLOAT_MAT4x2: return 'mat4x2';
          case gl.FLOAT_MAT4x3: return 'mat4x3';
        }
        console.error(`parseUniformType: parse type failed... I can't parse this type, sorry.`);
        return 'null';
      }
      static parseUniformSize(gl, type){
        // samplerは1で。
        if(type.match(/sampler/) !== null){ return '1'; }
        // matはそれ以降
        if(type.match(/mat/) !== null){
          return type.match(/(?<=mat).*/)[0];
        }
        // 他の場合は単純に数を取る
        const numbers = type.match(/[0-9]{1}/);
        if(numbers === null){
          console.error(`parseUniformSize: parse size failed...`);
          return null;
        }
        return numbers[0];
      }
      static getUniformFunction(gl, location, size, type, isArray = false){
        if(type.match(/float/) !== null){
          if(!isArray){
            switch(size){
              case '1': return (v0) => { gl.uniform1f(location, v0); }
              case '2': return (v0, v1) => { gl.uniform2f(location, v0, v1); }
              case '3': return (v0, v1, v2) => { gl.uniform3f(location, v0, v1, v2); }
              case '4': return (v0, v1, v2, v3) => { gl.uniform4f(location, v0, v1, v2, v3); }
            }
          }else{
            switch(size){
              case '1': return (data) => { gl.uniform1fv(location, data); }
              case '2': return (data) => { gl.uniform2fv(location, data); }
              case '3': return (data) => { gl.uniform3fv(location, data); }
              case '4': return (data) => { gl.uniform4fv(location, data); }
            }
          }
        }
        if(type.match(/int/) !== null || type.match(/bool/) !== null){
          if(!isArray){
            switch(size){
              case '1': return (i0) => { gl.uniform1i(location, i0); }
              case '2': return (i0, i1) => { gl.uniform2i(location, i0, i1); }
              case '3': return (i0, i1, i2) => { gl.uniform3i(location, i0, i1, i2); }
              case '4': return (i0, i1, i2, i3) => { gl.uniform4i(location, i0, i1, i2, i3); }
            }
          }else{
            switch(size){
              case '1': return (data) => { gl.uniform1iv(location, data); }
              case '2': return (data) => { gl.uniform2iv(location, data); }
              case '3': return (data) => { gl.uniform3iv(location, data); }
              case '4': return (data) => { gl.uniform4iv(location, data); }
            }
          }
        }
        if(type.match(/uint/) !== null){
          if(!isArray){
            switch(size){
              case '1': return (ui0) => { gl.uniform1ui(location, ui0); }
              case '2': return (ui0, ui1) => { gl.uniform2ui(location, ui0, ui1); }
              case '3': return (ui0, ui1, ui2) => { gl.uniform3ui(location, ui0, ui1, ui2); }
              case '4': return (ui0, ui1, ui2, ui3) => { gl.uniform4ui(location, ui0, ui1, ui2, ui3); }
            }
          }else{
            switch(size){
              case '1': return (data) => { gl.uniform1uiv(location, data); }
              case '2': return (data) => { gl.uniform2uiv(location, data); }
              case '3': return (data) => { gl.uniform3uiv(location, data); }
              case '4': return (data) => { gl.uniform4uiv(location, data); }
            }
          }
        }
        if(type.match(/sampler/) !== null){
          return (i0) => { gl.uniform1i(location, i0); }
        }
        if(type.match(/mat/) !== null){
          switch(size){
            case '2': return (data) => { gl.uniformMatrix2fv(location, false, data); }
            case '3': return (data) => { gl.uniformMatrix3fv(location, false, data); }
            case '4': return (data) => { gl.uniformMatrix4fv(location, false, data); }
            case '2x3': return (data) => { gl.uniformMatrix2x3fv(location, false, data); }
            case '2x4': return (data) => { gl.uniformMatrix2x4fv(location, false, data); }
            case '3x2': return (data) => { gl.uniformMatrix3x2fv(location, false, data); }
            case '3x4': return (data) => { gl.uniformMatrix3x4fv(location, false, data); }
            case '4x2': return (data) => { gl.uniformMatrix4x2fv(location, false, data); }
            case '4x3': return (data) => { gl.uniformMatrix4x3fv(location, false, data); }
          }
        }
        console.error(`getUniformFunction: get function failed...`);
        return () => {};
      }
    }

    // shader library. snipetsで使う関数を適宜補うための関数群。ユーザーが直接指定することは無い、裏方の役割。
    // 仕様は単純で、基本codeSnipetsと同じ単純置き換えだが、シェーダー内で一番上にあるもののみ置き換えられ、それ以降はすべて無視される。
    // つまり同じ宣言は一番上の一つしか変換されず、それ以降の同じ宣言はすべて破棄される。
    // さしあたり、get系のtransformを一通り。
    const codeLibrary = {
'libraryTest': `
// これはcodeLibraryのテストです
`,
'coreScale':`
mat4 coreScale(in vec3 s){
  return mat4(s.x, 0.0, 0.0, 0.0, 0.0, s.y, 0.0, 0.0, 0.0, 0.0, s.z, 0.0, 0.0, 0.0, 0.0, 1.0);
}
`,
'coreTranslation':`
mat4 coreTranslation(in vec3 t){
  return mat4(1.0, 0.0, 0.0, t.x, 0.0, 1.0, 0.0, t.y, 0.0, 0.0, 1.0, t.z, 0.0, 0.0, 0.0, 1.0);
}
`,
'coreRotation':`
mat4 coreRotation(in vec3 axis, in float t){
  return mat4(
    cos(t) + (1.0-cos(t))*axis.x*axis.x, (1.0-cos(t))*axis.x*axis.y - sin(t)*axis.z, (1.0-cos(t))*axis.z*axis.x +sin(t)*axis.y, 0.0,
    (1.0-cos(t))*axis.x*axis.y + sin(t)*axis.z, cos(t) + (1.0-cos(t))*axis.y*axis.y, (1.0-cos(t))*axis.y*axis.z - sin(t)*axis.x, 0.0,
    (1.0-cos(t))*axis.z*axis.x - sin(t)*axis.y, (1.0-cos(t))*axis.y*axis.z + sin(t)*axis.x, cos(t) + (1.0-cos(t))*axis.z*axis.z, 0.0,
    0.0, 0.0, 0.0, 1.0
  );
}
`,
'coreRotationQ':`
mat4 coreRotationQ(in vec4 q){
  return mat4(
    2.0*q.w*q.w-1.0+2.0*q.x*q.x, 2.0*(q.x*q.y-q.z*q.w), 2.0*(q.x*q.z+q.y*q.w), 0.0,
    2.0*(q.x*q.y+q.z*q.w), 2.0*q.w*q.w-1.0+2.0*q.y*q.y, 2.0*(q.y*q.z-q.x*q.w), 0.0,
    2.0*(q.x*q.z-q.y*q.w), 2.0*(q.y*q.z+q.x*q.w), 2.0*q.w*q.w-1.0+2.0*q.z*q.z, 0.0,
    0.0, 0.0, 0.0, 1.0
  );
}
`,
'coreHinge':`
mat4 coreHinge(in vec3 origin, in vec3 axis, in float t){
  mat4 beginT = mat4(1.0, 0.0, 0.0, -origin.x, 0.0, 1.0, 0.0, -origin.y, 0.0, 0.0, 1.0, -origin.z, 0.0, 0.0, 0.0, 1.0);
  mat4 endT = mat4(1.0, 0.0, 0.0, origin.x, 0.0, 1.0, 0.0, origin.y, 0.0, 0.0, 1.0, origin.z, 0.0, 0.0, 0.0, 1.0);
  mat4 rot = mat4(
    cos(t) + (1.0-cos(t))*axis.x*axis.x, (1.0-cos(t))*axis.x*axis.y - sin(t)*axis.z, (1.0-cos(t))*axis.z*axis.x +sin(t)*axis.y, 0.0,
    (1.0-cos(t))*axis.x*axis.y + sin(t)*axis.z, cos(t) + (1.0-cos(t))*axis.y*axis.y, (1.0-cos(t))*axis.y*axis.z - sin(t)*axis.x, 0.0,
    (1.0-cos(t))*axis.z*axis.x - sin(t)*axis.y, (1.0-cos(t))*axis.y*axis.z + sin(t)*axis.x, cos(t) + (1.0-cos(t))*axis.z*axis.z, 0.0,
    0.0, 0.0, 0.0, 1.0
  );
  return beginT * rot * endT;
}
`,
'createBlendColor':`
vec4 fit(in vec4 tex){
  vec4 result = tex;
  if(result.a > 0.0){ result.rgb /= result.a; }
  result = clamp(result, vec4(0.0), vec4(1.0));
  return result;
}
vec4 createBlendColor(in vec3 blend_color, in vec4 src, in vec4 dst, in int type){
  vec3 src_color = dst.a * blend_color + (1.0 - dst.a) * src.rgb;
  if (type == 0) {
    // 通常のblend(source-over)
    return vec4(
      src.a * src_color + (1.0 - src.a) * dst.a * dst.rgb,
      src.a + dst.a - src.a * dst.a
    );
  }
  if (type == 1) {
    // clip_onバージョン(source-atop)
    return vec4(
      src.a * src_color * dst.a + (1.0 - src.a) * dst.a * dst.rgb,
      dst.a
    );
  }
  if (type == 2) {
    // clip_offバージョン(source-in)
    return vec4(
      src.a * src_color * dst.a,
      src.a * dst.a
    );
  }
  return vec4(1.0);
}
`,
'blendUtils':`
float b_max(in vec3 c) { return max(max(c.r, c.g), c.b); }
float b_min(in vec3 c) { return min(min(c.r, c.g), c.b); }
float b_lum(in vec3 c) { return c.r * 0.3 + c.g * 0.59 + c.b * 0.11; }
float b_sat(in vec3 c) { return b_max(c) - b_min(c); }
vec3 b_clipColor(in vec3 c) {
  float l = b_lum(c);
  vec2 uv = vec2(b_min(c), b_max(c));
  if (uv.x < 0.0) {
    c = vec3(l) + vec3(l) * vec3(c - l) / (l - uv.x);
  }
  if (uv.y > 1.0) {
    c = vec3(l) + vec3(1.0 - l) * vec3(c - l) / (uv.y - l);
  }
  return c;
}
vec3 b_setLum(in vec3 c, in float l){
  float d = l - b_lum(c);
  return b_clipColor(c + vec3(d));
}
vec3 b_setSat(in vec3 c, in float s) {
  float cMax = b_max(c);
  float cMin = b_min(c);
  float cMid = c.r + c.g + c.b - cMax - cMin;
  if (cMax > cMin) {
    float mid = ((cMid - cMin) / (cMax - cMin)) * s;
    if (c.r >= max(c.g, c.b)) {
      if (c.g >= c.b) { return vec3(s, mid, 0.0); }
      else { return vec3(s, 0.0, mid); }
    } else if (c.g >= max(c.b, c.r)) {
      if (c.b >= c.r) { return vec3(0.0, s, mid); }
      else { return vec3(mid, s, 0.0); }
    } else {
      if (c.r >= c.g) { return vec3(mid, 0.0, s); }
      else { return vec3(0.0, mid, s); }
    }
  }
  return vec3(0.0);
}
`
    };

    // shader snipets. ユーザーが使いたい関数を指定する。基本的には関数ごと切り分けられているが、一部まとめられているのもある。
    const codeSnipets = {
'snipetTest':`
// これはcodeSnipetsのテストです
`,
'hsv2rgb':`
vec3 hsv2rgb(in vec3 color){
  vec3 rgb = clamp(abs(mod(color.x * 6.0 + vec3(0.0, 4.0, 2.0), 6.0) - 3.0) - 1.0, 0.0, 1.0);
  rgb = rgb * rgb * (3.0 - 2.0 * rgb);
  return color.z * mix(vec3(1.0), rgb, color.y);
}
vec3 hsv2rgb(in float r, in float g, in float b){ return hsv2rgb(vec3(r, g, b)); }
`,
'transform':`
void applyTransformP(inout vec3 p, in mat4 tf){
  p = (vec4(p, 1.0) * tf).xyz;
}
void applyTransform(inout vec3 p, inout vec3 n, in mat4 tf){
  p = (vec4(p, 1.0) * tf).xyz;
  n = (vec4(n, 0.0) * inverse(transpose(tf))).xyz;
}
`,
'getScale':`
#lib coreScale;
mat4 getScale(in vec3 s){
  return coreScale(s);
}
mat4 getScale(in float sx, in float sy, in float sz){
  return coreScale(vec3(sx, sy, sz));
}
mat4 getScale(in float s){
  return coreScale(vec3(s));
}
`,
'localScale':`
#lib coreScale;
void localScale(inout mat4 m, in vec3 s){
  m = coreScale(s) * m;
}
void localScale(inout mat4 m, in float sx, in float sy, in float sz){
  m = coreScale(vec3(sx, sy, sz)) * m;
}
void localScale(inout mat4 m, in float s){
  m = coreScale(vec3(s)) * m;
}
`,
'globalScale':`
#lib coreScale;
void globalScale(inout mat4 m, in vec3 s){
  m *= coreScale(s);
}
void globalScale(inout mat4 m, in float sx, in float sy, in float sz){
  m *= coreScale(vec3(sx, sy, sz));
}
void globalScale(inout mat4 m, in float s){
  m *= coreScale(vec3(s));
}
`,
'setScale':`
#lib coreScale;
void setScale(inout mat4 m, in vec3 s){
  m = coreScale(s);
}
void setScale(inout mat4 m, in float sx, in float sy, in float sz){
  m = coreScale(vec3(sx, sy, sz));
}
void setScale(inout mat4 m, in float s){
  m = coreScale(vec3(s));
}
`,
'applyScaleP':`
#lib coreScale;
void applyScaleP(inout vec3 p, in vec3 s){
  p = (vec4(p, 1.0) * coreScale(s)).xyz;
}
void applyScaleP(inout vec3 p, in float sx, in float sy, in float sz){
  p = (vec4(p, 1.0) * coreScale(vec3(sx, sy, sz))).xyz;
}
void applyScaleP(inout vec3 p, in float s){
  p = (vec4(p, 1.0) * coreScale(vec3(s))).xyz;
}
`,
'applyScale':`
#lib coreScale;
void applyScale(inout vec3 p, inout vec3 n, in vec3 s){
  mat4 tf = coreScale(s);
  p = (vec4(p, 1.0) * tf).xyz;
  n = (vec4(n, 0.0) * inverse(transpose(tf))).xyz;
}
void applyScale(inout vec3 p, inout vec3 n, in float sx, in float sy, in float sz){
  mat4 tf = coreScale(vec3(sx, sy, sz));
  p = (vec4(p, 1.0) * tf).xyz;
  n = (vec4(n, 0.0) * inverse(transpose(tf))).xyz;
}
void applyScale(inout vec3 p, inout vec3 n, in float s){
  mat4 tf = coreScale(vec3(s));
  p = (vec4(p, 1.0) * tf).xyz;
  n = (vec4(n, 0.0) * inverse(transpose(tf))).xyz;
}
`,
'getTranslation':`
#lib coreTranslation;
mat4 getTranslation(in vec3 t){
  return coreTranslation(t);
}
mat4 getTranslation(in float tx, in float ty, in float tz){
  return coreTranslation(vec3(tx, ty, tz));
}
`,
'localTranslation':`
#lib coreTranslation;
void localTranslation(inout mat4 m, in vec3 t){
  m = coreTranslation(t) * m;
}
void localTranslation(inout mat4 m, in float tx, in float ty, in float tz){
  m = coreTranslation(vec3(tx, ty, tz)) * m;
}
`,
'globalTranslation':`
#lib coreTranslation;
void globalTranslation(inout mat4 m, in vec3 t){
  m *= coreTranslation(t);
}
void globalTranslation(inout mat4 m, in float tx, in float ty, in float tz){
  m *= coreTranslation(vec3(tx, ty, tz));
}
`,
'setTranslation':`
#lib coreTranslation;
void setTranslation(inout mat4 m, in vec3 t){
  m = coreTranslation(t);
}
void setTranslation(inout mat4 m, in float tx, in float ty, in float tz){
  m = coreTranslation(vec3(tx, ty, tz));
}
`,
'applyTranslationP':`
#lib coreTranslation;
void applyTranslationP(inout vec3 p, in vec3 t){
  p = (vec4(p, 1.0) * coreTranslation(t)).xyz;
}
void applyTranslationP(inout vec3 p, in float tx, in float ty, in float tz){
  p = (vec4(p, 1.0) * coreTranslation(vec3(tx, ty, tz))).xyz;
}
`,
'applyTranslation':`
#lib coreTranslation;
void applyTranslation(inout vec3 p, inout vec3 n, in vec3 t){
  mat4 tf = coreTranslation(t);
  p = (vec4(p, 1.0) * tf).xyz;
  // nは何にもしない
}
void applyTranslation(inout vec3 p, inout vec3 n, in float tx, in float ty, in float tz){
  mat4 tf = coreTranslation(vec3(tx, ty, tz));
  p = (vec4(p, 1.0) * tf).xyz;
  // nは何にもしない
}
`,
'getRotation':`
#lib coreRotation;
mat4 getRotation(in vec3 axis, in float t){
  return coreRotation(axis, t);
}
mat4 getRotation(in vec4 axisAndT){
  return coreRotation(axisAndT.xyz, axisAndT.w);
}
mat4 getRotation(in float rx, in float ry, in float rz, in float t){
  return coreRotation(vec3(rx, ry, rz), t);
}
mat4 getRotation(in float t){
  return coreRotation(vec3(0.0, 0.0, 1.0), t);
}
`,
'localRotation':`
#lib coreRotation;
void localRotation(inout mat4 m, in vec3 axis, in float t){
  m = coreRotation(axis, t) * m;
}
void localRotation(inout mat4 m, in vec4 axisAndT){
  m = coreRotation(axisAndT.xyz, axisAndT.w) * m;
}
void localRotation(inout mat4 m, in float rx, in float ry, in float rz, in float t){
  m = coreRotation(vec3(rx, ry, rz), t) * m;
}
void localRotation(inout mat4 m, in float t){
  m = coreRotation(vec3(0.0, 0.0, 1.0), t) * m;
}
`,
'globalRotation':`
#lib coreRotation;
void globalRotation(inout mat4 m, in vec3 axis, in float t){
  m *= coreRotation(axis, t);
}
void globalRotation(inout mat4 m, in vec4 axisAndT){
  m *= coreRotation(axisAndT.xyz, axisAndT.w);
}
void globalRotation(inout mat4 m, in float rx, in float ry, in float rz, in float t){
  m *= coreRotation(vec3(rx, ry, rz), t);
}
void globalRotation(inout mat4 m, in float t){
  m *= coreRotation(vec3(0.0, 0.0, 1.0), t);
}
`,
'setRotation':`
#lib coreRotation;
void setRotation(inout mat4 m, in vec3 axis, in float t){
  m = coreRotation(axis, t);
}
void setRotation(inout mat4 m, in vec4 axisAndT){
  m = coreRotation(axisAndT.xyz, axisAndT.w);
}
void setRotation(inout mat4 m, in float rx, in float ry, in float rz, in float t){
  m = coreRotation(vec3(rx, ry, rz), t);
}
void setRotation(inout mat4 m, in float t){
  m = coreRotation(vec3(0.0, 0.0, 1.0), t);
}
`,
'applyRotationP':`
#lib coreRotation;
void applyRotationP(inout vec3 p, in vec3 axis, in float t){
  p = (vec4(p, 1.0) * coreRotation(axis, t)).xyz;
}
void applyRotationP(inout vec3 p, in vec4 axisAndT){
  p = (vec4(p, 1.0) * coreRotation(axisAndT.xyz, axisAndT.w)).xyz;
}
void applyRotationP(inout vec3 p, in float rx, in float ry, in float rz, in float t){
  p = (vec4(p, 1.0) * coreRotation(vec3(rx, ry, rz), t)).xyz;
}
void applyRotationP(inout vec3 p, in float t){
  p = (vec4(p, 1.0) * coreRotation(vec3(0.0, 0.0, 1.0), t)).xyz;
}
`,
'applyRotation':`
#lib coreRotation;
void applyRotation(inout vec3 p, inout vec3 n, in vec3 axis, in float t){
  mat4 tf = coreRotation(axis, t);
  p = (vec4(p, 1.0) * tf).xyz;
  // nはイントラ不要
  n = (vec4(n, 0.0) * tf).xyz;
}
void applyRotation(inout vec3 p, inout vec3 n, in vec4 axisAndT){
  mat4 tf = coreRotation(axisAndT.xyz, axisAndT.w);
  p = (vec4(p, 1.0) * tf).xyz;
  // nはイントラ不要
  n = (vec4(n, 0.0) * tf).xyz;
}
void applyRotation(inout vec3 p, inout vec3 n, in float rx, in float ry, in float rz, in float t){
  mat4 tf = coreRotation(vec3(rx, ry, rz), t);
  p = (vec4(p, 1.0) * tf).xyz;
  // nはイントラ不要
  n = (vec4(n, 0.0) * tf).xyz;
}
void applyRotation(inout vec3 p, inout vec3 n, in float t){
  mat4 tf = coreRotation(vec3(0.0, 0.0, 1.0), t);
  p = (vec4(p, 1.0) * tf).xyz;
  // nはイントラ不要
  n = (vec4(n, 0.0) * tf).xyz;
}
`,
'getHinge':`
#lib coreHinge;
mat4 getHinge(in vec3 origin, in vec3 axis, in float t){
  return coreHinge(origin, axis, t);
}
mat4 getHinge(in float x, in float y, in float z, in float ax, in float ay, in float az, in float t){
  return coreHinge(vec3(x, y, z), vec3(ax, ay, az), t);
}
`,
'localHinge':`
#lib coreHinge;
void localHinge(inout mat4 m, in vec3 origin, in vec3 axis, in float t){
  m = coreHinge(origin, axis, t) * m;
}
void localHinge(inout mat4 m, in float x, in float y, in float z, in float ax, in float ay, in float az, in float t){
  m = coreHinge(vec3(x, y, z), vec3(ax, ay, az), t) * m;
}
`,
'globalHinge':`
#lib coreHinge;
void globalHinge(inout mat4 m, in vec3 origin, in vec3 axis, in float t){
  m *= coreHinge(origin, axis, t);
}
void globalHinge(inout mat4 m, in float x, in float y, in float z, in float ax, in float ay, in float az, in float t){
  m *= coreHinge(vec3(x, y, z), vec3(ax, ay, az), t);
}
`,
'setHinge':`
#lib coreHinge;
void setHinge(inout mat4 m, in vec3 origin, in vec3 axis, in float t){
  m = coreHinge(origin, axis, t);
}
void setHinge(inout mat4 m, in float x, in float y, in float z, in float ax, in float ay, in float az, in float t){
  m = coreHinge(vec3(x, y, z), vec3(ax, ay, az), t);
}
`,
'applyHingeP':`
#lib coreHinge;
void applyHingeP(inout vec3 p, in vec3 origin, in vec3 axis, in float t){
  p = (vec4(p, 1.0) * coreHinge(origin, axis, t)).xyz;
}
void applyHingeP(inout vec3 p, in float x, in float y, in float z, in float ax, in float ay, in float az, in float t){
  p = (vec4(p, 1.0) * coreHinge(vec3(x, y, z), vec3(ax, ay, az), t)).xyz;
}
`,
'applyHinge':`
#lib coreHinge;
void applyHinge(inout vec3 p, inout vec3 n, in vec3 origin, in vec3 axis, in float t){
  mat4 tf = coreHinge(origin, axis, t);
  p = (vec4(p, 1.0) * tf).xyz;
  // nはイントラ不要。スケール絡まないので。
  n = (vec4(n, 0.0) * tf).xyz;
}
void applyHinge(inout vec3 p, inout vec3 n, in float x, in float y, in float z, in float ax, in float ay, in float az, in float t){
  mat4 tf = coreHinge(vec3(x, y, z), vec3(ax, ay, az), t);
  p = (vec4(p, 1.0) * tf).xyz;
  // nはイントラ不要。スケール絡まないので。
  n = (vec4(n, 0.0) * tf).xyz;
}
`,
'getRotationQ':`
#lib coreRotationQ;
mat4 getRotationQ(in vec4 q){
  return coreRotationQ(q);
}
mat4 getRotationQ(in float x, in float y, in float z, in float w){
  return coreRotationQ(vec4(x, y, z, w));
}
`,
'localRotationQ':`
#lib coreRotationQ;
void localRotationQ(inout mat4 m, in vec4 q){
  m = coreRotationQ(q) * m;
}
void localRotationQ(inout mat4 m, in float x, in float y, in float z, in float w){
  m = coreRotationQ(vec4(x, y, z, w)) * m;
}
`,
'globalRotationQ':`
#lib coreRotationQ;
void globalRotationQ(inout mat4 m, in vec4 q){
  m *= coreRotationQ(q);
}
void globalRotationQ(inout mat4 m, in float x, in float y, in float z, in float w){
  m *= coreRotationQ(vec4(x, y, z, w));
}
`,
'setRotationQ':`
#lib coreRotationQ;
void setRotationQ(inout mat4 m, in vec4 q){
  m = coreRotationQ(q);
}
void setRotationQ(inout mat4 m, in float x, in float y, in float z, in float w){
  m = coreRotationQ(vec4(x, y, z, w));
}
`,
'applyRotationQP':`
#lib coreRotationQ;
void applyRotationQP(inout vec3 p, in vec4 q){
  p = (vec4(p, 1.0) * coreRotationQ(q)).xyz;
}
void applyRotationQP(inout vec3 p, in float x, in float y, in float z, in float w){
  p = (vec4(p, 1.0) * coreRotationQ(vec4(x, y, z, w))).xyz;
}
`,
'applyRotationQ':`
#lib coreRotationQ;
void applyRotationQ(inout vec3 p, inout vec3 n, in vec4 q){
  mat4 tf = coreRotationQ(q);
  p = (vec4(p, 1.0) * tf).xyz;
  // nはイントラ不要
  n = (vec4(n, 0.0) * tf).xyz;
}
void applyRotationQ(inout vec3 p, inout vec3 n, in float x, in float y, in float z, in float w){
  mat4 tf = coreRotationQ(vec4(x, y, z, w));
  p = (vec4(p, 1.0) * tf).xyz;
  // nはイントラ不要
  n = (vec4(n, 0.0) * tf).xyz;
}
`,
'quarternion':`
vec4 multQ(in vec4 q1, in vec4 q2){
  // 外でのq2, q1の順に掛け算する。そうしないと回転としての取り扱いで不整合が出るので。
  float w = q2.w * q1.w - q2.x * q1.x - q2.y * q1.y - q2.z * q1.z;
  float x = q2.w * q1.x + q2.x * q1.w + q2.y * q1.z - q2.z * q1.y;
  float y = q2.w * q1.y + q2.y * q1.w + q2.z * q1.x - q2.x * q1.z;
  float z = q2.w * q1.z + q2.z * q1.w + q2.x * q1.y - q2.y * q1.x;
  return vec4(x, y, z, w);
}
vec4 conjQ(in vec4 q){
  return vec4(-q.x, -q.y, -q.z, q.w);
}
vec4 getQuarternionFromAA(in vec3 axis, in float angle){
  return vec4(sin(angle*0.5)*normalize(axis), cos(angle*0.5));
}
vec4 getQuarternionFromAA(in vec4 v){
  return getQuarternionFromAA(v.xyz, v.w);
}
vec4 getQuarternionFromAA(in float x, in float y, in float z, in float angle){
  return getQuarternionFromAA(vec3(x, y, z), angle);
}
vec4 powQ(in vec4 q, in float a, in float threshold){
  float m = dot(q, q);
  if(m < threshold){
    return vec4(0.0);
  }
  if(q.w < 0.0){
    q *= -1.0;
  }
  float n = sqrt(m);
  float c = q.w/n;
  float s = sqrt(m - q.w*q.w)/n;
  float t = atan(s, c); // 0～PI/2
  float multiplier = pow(n, a);
  if(abs(t) < threshold){
    q.w = (q.w/n)*multiplier;
    q.x = (q.x/n)*multiplier;
    q.y = (q.y/n)*multiplier;
    q.z = (q.z/n)*multiplier;
    return q;
  }
  vec3 axis = (q.xyz/n)/s;
  float phi = a*t;
  return multiplier * vec4(sin(phi)*axis, cos(phi));
}
vec3 applyV(in vec4 q, in vec3 v){
  // そとではq*v*(conj(q))なので逆に並べればいい
  vec4 vq = vec4(v, 0.0);
  vec4 q0 = multQ(conjQ(q), vq);
  vec4 q1 = multQ(q0, q);
  return q1.xyz;
}
vec4 powQ(in vec4 q, in float a){
  return powQ(q, a, 1e-10);
}
vec4 slerpQ(in vec4 q1, in vec4 q2, in float r, in float threshold){
  float m = dot(q1, q1);
  if(m < threshold){
    return vec4(0.0);
  }
  // multQが逆になっているので掛ける順序を逆にする
  vec4 q = multQ(conjQ(q1), q2) * (1.0/m);
  return multQ(q1, powQ(q, r, threshold));
}
vec4 slerpQ(in vec4 q1, in vec4 q2, in float r){
  return slerpQ(q1, q2, r, 1e-10);
}
`,
'blend':`
#lib createBlendColor;
vec4 blend(in vec4 src, in vec4 dst){
  // 通常のvec4同士のブレンド
  return vec4(
    src.a * src.rgb + (1.0 - src.a) * dst.a * dst.rgb,
    src.a + dst.a - src.a * dst.a
  );
}
`,
'clip_on':`
#lib createBlendColor;
vec4 clip_on(in vec4 src, in vec4 dst){
  // onなので対象がクリップされていて、そこに色を置くイメージ。
  // つまり対象はいわゆる透過画像であることが想定される。
  // srcをdstに置く。dstのところだけに色を置く。dst.a=1.0のところはblendと同じ。
  return vec4(
    src.a * src.rgb * dst.a + dst.a * dst.rgb * (1.0 - src.a),
    dst.a
  );
}
`,
'clip_off':`
#lib createBlendColor;
vec4 clip_off(in vec4 src, in vec4 dst){
  // offなので、透過画像でくりぬく、切り取るとかそういうイメージ。
  // つまり乗せる方が透過画像であることが想定されるが、
  // 乗せられる方も不透明でなければ描画されない。
  return vec4(
    src.a * src.rgb * dst.a,
    src.a * dst.a
  );
}
`,
'xor':`
#lib createBlendColor;
vec4 xor(in vec4 src, in vec4 dst){
  // 両方が不透明な場合にそこが排除される。排他描画。
  return vec4(
    src.a * src.rgb * (1.0 - dst.a) + dst.a * dst.rgb * (1.0 - src.a),
    src.a + dst.a - 2.0*src.a*dst.a
  );
}
`,
'erase':`
#lib createBlendColor;
vec4 erase(in vec4 src, in vec4 dst){
  // 消しゴム。
  // 乗せる方が不透明なほどそこが消える。もちろん描画先の透明度も反映される。
  return vec4(
    dst.a * dst.rgb * (1.0 - src.a),
    dst.a * (1.0 - src.a)
  );
}
`,
'add':`
#lib createBlendColor;
vec4 add(in vec4 src, in vec4 dst){
  // いわゆる加算合成。
  return vec4(
    src.a * src.rgb + dst.a * dst.rgb,
    min(1.0, src.a + dst.a)
  );
}
`,
'multiply':`
#lib createBlendColor;
vec4 multiply(in vec4 src, in vec4 dst, in int type){
  // 乗算
  vec3 blend_color = src.rgb * dst.rgb;
  return createBlendColor(blend_color, src, dst, type);
}
vec4 multiply(in vec4 src, in vec4 dst){
  return multiply(src, dst, 0);
}
vec3 multiply(in vec3 src, in vec3 dst){
  return multiply(vec4(src, 1.0), vec4(dst, 1.0), 0).rgb;
}
vec3 multiply(in float sr, in float sg, in float sb, in float dr, in float dg, in float db){
  return multiply(vec4(sr, sg, sb, 1.0), vec4(dr, dg, db, 1.0), 0).rgb;
}
`,
'screen':`
#lib createBlendColor;
vec4 screen(in vec4 src, in vec4 dst, in int type){
  // スクリーン
  vec3 blend_color = src.rgb + dst.rgb - src.rgb * dst.rgb;
  return createBlendColor(blend_color, src, dst, type);
}
vec4 screen(in vec4 src, in vec4 dst){
  return screen(src, dst, 0);
}
vec3 screen(in vec3 src, in vec3 dst){
  return screen(vec4(src, 1.0), vec4(dst, 1.0), 0).rgb;
}
vec3 screen(in float sr, in float sg, in float sb, in float dr, in float dg, in float db){
  return screen(vec4(sr, sg, sb, 1.0), vec4(dr, dg, db, 1.0), 0).rgb;
}
`,
'hard_light':`
#lib createBlendColor;
vec4 hard_light(in vec4 src, in vec4 dst, in int type){
  // ハードライト
  vec3 blend_color;
  blend_color.r = (src.r < 0.5 ? 2.0 * src.r * dst.r : 2.0 * (src.r + dst.r - src.r * dst.r) - 1.0);
  blend_color.g = (src.g < 0.5 ? 2.0 * src.g * dst.g : 2.0 * (src.g + dst.g - src.g * dst.g) - 1.0);
  blend_color.b = (src.b < 0.5 ? 2.0 * src.b * dst.b : 2.0 * (src.b + dst.b - src.b * dst.b) - 1.0);
  return createBlendColor(blend_color, src, dst, type);
}
vec4 hard_light(in vec4 src, in vec4 dst){
  return hard_light(src, dst, 0);
}
vec3 hard_light(in vec3 src, in vec3 dst){
  return hard_light(vec4(src, 1.0), vec4(dst, 1.0), 0).rgb;
}
vec3 hard_light(in float sr, in float sg, in float sb, in float dr, in float dg, in float db){
  return hard_light(vec4(sr, sg, sb, 1.0), vec4(dr, dg, db, 1.0), 0).rgb;
}
`,
'overlay':`
#lib createBlendColor;
vec4 overlay(in vec4 src, in vec4 dst, in int type){
  // オーバーレイ。その色に近づける感じ。白黒固定。
  vec3 blend_color;
  blend_color.r = (dst.r < 0.5 ? 2.0 * src.r * dst.r : 2.0 * (src.r + dst.r - src.r * dst.r) - 1.0);
  blend_color.g = (dst.g < 0.5 ? 2.0 * src.g * dst.g : 2.0 * (src.g + dst.g - src.g * dst.g) - 1.0);
  blend_color.b = (dst.b < 0.5 ? 2.0 * src.b * dst.b : 2.0 * (src.b + dst.b - src.b * dst.b) - 1.0);
  return createBlendColor(blend_color, src, dst, type);
}
vec4 overlay(in vec4 src, in vec4 dst){
  return overlay(src, dst, 0);
}
vec3 overlay(in vec3 src, in vec3 dst){
  return overlay(vec4(src, 1.0), vec4(dst, 1.0), 0).rgb;
}
vec3 overlay(in float sr, in float sg, in float sb, in float dr, in float dg, in float db){
  return overlay(vec4(sr, sg, sb, 1.0), vec4(dr, dg, db, 1.0), 0).rgb;
}
`,
'darken':`
#lib createBlendColor;
vec4 darken(in vec4 src, in vec4 dst, in int type){
  // 暗い方に合わせる
  vec3 blend_color = min(src.rgb, dst.rgb);
  return createBlendColor(blend_color, src, dst, type);
}
vec4 darken(in vec4 src, in vec4 dst){
  return darken(src, dst, 0);
}
vec3 darken(in vec3 src, in vec3 dst){
  return darken(vec4(src, 1.0), vec4(dst, 1.0), 0).rgb;
}
vec3 darken(in float sr, in float sg, in float sb, in float dr, in float dg, in float db){
  return darken(vec4(sr, sg, sb, 1.0), vec4(dr, dg, db, 1.0), 0).rgb;
}
`,
'lighten':`
#lib createBlendColor;
vec4 lighten(in vec4 src, in vec4 dst, in int type){
  // 明るい方に合わせる
  vec3 blend_color = max(src.rgb, dst.rgb);
  return createBlendColor(blend_color, src, dst, type);
}
vec4 lighten(in vec4 src, in vec4 dst){
  return lighten(src, dst, 0);
}
vec3 lighten(in vec3 src, in vec3 dst){
  return lighten(vec4(src, 1.0), vec4(dst, 1.0), 0).rgb;
}
vec3 lighten(in float sr, in float sg, in float sb, in float dr, in float dg, in float db){
  return lighten(vec4(sr, sg, sb, 1.0), vec4(dr, dg, db, 1.0), 0).rgb;
}
`,
'dodge':`
#lib createBlendColor;
vec4 dodge(in vec4 src, in vec4 dst, in int type){
  // 白く焼く
  vec3 blend_color;
  blend_color.r = (src.r < 1.0 ? min(1.0, dst.r / (1.0 - src.r)) : 1.0);
  blend_color.g = (src.g < 1.0 ? min(1.0, dst.g / (1.0 - src.g)) : 1.0);
  blend_color.b = (src.b < 1.0 ? min(1.0, dst.b / (1.0 - src.b)) : 1.0);
  return createBlendColor(blend_color, src, dst, type);
}
vec4 dodge(in vec4 src, in vec4 dst){
  return dodge(src, dst, 0);
}
vec3 dodge(in vec3 src, in vec3 dst){
  return dodge(vec4(src, 1.0), vec4(dst, 1.0), 0).rgb;
}
vec3 dodge(in float sr, in float sg, in float sb, in float dr, in float dg, in float db){
  return dodge(vec4(sr, sg, sb, 1.0), vec4(dr, dg, db, 1.0), 0).rgb;
}
`,
'burn':`
#lib createBlendColor;
vec4 burn(in vec4 src, in vec4 dst, in int type){
  // 黒焦げにする
  vec3 blend_color;
  blend_color.r = (src.r > 0.0 ? 1.0 - min(1.0, (1.0 - dst.r) / src.r) : 0.0);
  blend_color.g = (src.g > 0.0 ? 1.0 - min(1.0, (1.0 - dst.g) / src.g) : 0.0);
  blend_color.b = (src.b > 0.0 ? 1.0 - min(1.0, (1.0 - dst.b) / src.b) : 0.0);
  return createBlendColor(blend_color, src, dst, type);
}
vec4 burn(in vec4 src, in vec4 dst){
  return burn(src, dst, 0);
}
vec3 burn(in vec3 src, in vec3 dst){
  return burn(vec4(src, 1.0), vec4(dst, 1.0), 0).rgb;
}
vec3 burn(in float sr, in float sg, in float sb, in float dr, in float dg, in float db){
  return burn(vec4(sr, sg, sb, 1.0), vec4(dr, dg, db, 1.0), 0).rgb;
}
`,
'difference':`
#lib createBlendColor;
vec4 difference(in vec4 src, in vec4 dst, in int type){
  // 差の絶対値
  vec3 blend_color = abs(src.rgb - dst.rgb);
  return createBlendColor(blend_color, src, dst, type);
}
vec4 difference(in vec4 src, in vec4 dst){
  return difference(src, dst, 0);
}
vec3 difference(in vec3 src, in vec3 dst){
  return difference(vec4(src, 1.0), vec4(dst, 1.0), 0).rgb;
}
vec3 difference(in float sr, in float sg, in float sb, in float dr, in float dg, in float db){
  return difference(vec4(sr, sg, sb, 1.0), vec4(dr, dg, db, 1.0), 0).rgb;
}
`,
'soft_light':`
#lib createBlendColor;
vec4 soft_light(in vec4 src, in vec4 dst, in int type){
  // ソフトライト。滑らかなオーバーレイ
  vec3 sub_blend_color;
  sub_blend_color.r = (dst.r < 0.25 ? ((16.0 * dst.r - 12.0) * dst.r + 4.0) * dst.r : sqrt(dst.r));
  sub_blend_color.g = (dst.g < 0.25 ? ((16.0 * dst.g - 12.0) * dst.g + 4.0) * dst.g : sqrt(dst.g));
  sub_blend_color.b = (dst.b < 0.25 ? ((16.0 * dst.b - 12.0) * dst.b + 4.0) * dst.b : sqrt(dst.b));
  vec3 blend_color;
  blend_color.r = (src.r < 0.5 ? dst.r - (1.0 - 2.0 * src.r) * dst.r * (1.0 - dst.r) : dst.r + (2.0 * src.r - 1.0) * (sub_blend_color.r - dst.r));
  blend_color.g = (src.g < 0.5 ? dst.g - (1.0 - 2.0 * src.g) * dst.g * (1.0 - dst.g) : dst.g + (2.0 * src.g - 1.0) * (sub_blend_color.g - dst.g));
  blend_color.b = (src.b < 0.5 ? dst.b - (1.0 - 2.0 * src.b) * dst.b * (1.0 - dst.b) : dst.b + (2.0 * src.b - 1.0) * (sub_blend_color.b - dst.b));
  return createBlendColor(blend_color, src, dst, type);
}
vec4 soft_light(in vec4 src, in vec4 dst){
  return soft_light(src, dst, 0);
}
vec3 soft_light(in vec3 src, in vec3 dst){
  return soft_light(vec4(src, 1.0), vec4(dst, 1.0), 0).rgb;
}
vec3 soft_light(in float sr, in float sg, in float sb, in float dr, in float dg, in float db){
  return soft_light(vec4(sr, sg, sb, 1.0), vec4(dr, dg, db, 1.0), 0).rgb;
}
`,
'exclusion':`
#lib createBlendColor;
vec4 exclusion(in vec4 src, in vec4 dst, in int type){
  // 排他。xorに似ているがブレンドをする。
  vec3 blend_color = src.rgb + dst.rgb - 2.0 * src.rgb * dst.rgb;
  return createBlendColor(blend_color, src, dst, type);
}
vec4 exclusion(in vec4 src, in vec4 dst){
  return exclusion(src, dst, 0);
}
vec3 exclusion(in vec3 src, in vec3 dst){
  return exclusion(vec4(src, 1.0), vec4(dst, 1.0), 0).rgb;
}
vec3 exclusion(in float sr, in float sg, in float sb, in float dr, in float dg, in float db){
  return exclusion(vec4(sr, sg, sb, 1.0), vec4(dr, dg, db, 1.0), 0).rgb;
}
`,
'hue':`
#lib createBlendColor;
#lib blendUtils;
vec4 hue(in vec4 src, in vec4 dst, in int type){
  // 乗せる方の色相「だけ」採用し、地の方は彩度と明度を保つ。
  // そのためモノクロに乗せても明るくならない。彩度が低いので。
  vec3 blend_color = b_setLum(b_setSat(src.rgb, b_sat(dst.rgb)), b_lum(dst.rgb));
  return createBlendColor(blend_color, src, dst, type);
}
vec4 hue(in vec4 src, in vec4 dst){
  return hue(src, dst, 0);
}
vec3 hue(in vec3 src, in vec3 dst){
  return hue(vec4(src, 1.0), vec4(dst, 1.0), 0).rgb;
}
vec3 hue(in float sr, in float sg, in float sb, in float dr, in float dg, in float db){
  return hue(vec4(sr, sg, sb, 1.0), vec4(dr, dg, db, 1.0), 0).rgb;
}
`,
'saturation':`
#lib createBlendColor;
#lib blendUtils;
vec4 saturation(in vec4 src, in vec4 dst, in int type){
  // 乗せる方の彩度を採用し、色相と明度は保つ。
  // 色合いと明るさだけ保持して、色の鮮やかさだけいじる感じ。0にするとモノクロ。
  vec3 blend_color = b_setLum(b_setSat(dst.rgb, b_sat(src.rgb)), b_lum(dst.rgb));
  return createBlendColor(blend_color, src, dst, type);
}
vec4 saturation(in vec4 src, in vec4 dst){
  return saturation(src, dst, 0);
}
vec3 saturation(in vec3 src, in vec3 dst){
  return saturation(vec4(src, 1.0), vec4(dst, 1.0), 0).rgb;
}
vec3 saturation(in float sr, in float sg, in float sb, in float dr, in float dg, in float db){
  return saturation(vec4(sr, sg, sb, 1.0), vec4(dr, dg, db, 1.0), 0).rgb;
}
`,
'tone':`
#lib createBlendColor;
#lib blendUtils;
vec4 tone(in vec4 src, in vec4 dst, in int type){
  // 乗せる方の色相と彩度を採用し、明度は保つ。
  // hueと違い彩度も採用するため、モノクロを着色できる。
  vec3 blend_color = b_setLum(src.rgb, b_lum(dst.rgb));
  return createBlendColor(blend_color, src, dst, type);
}
vec4 tone(in vec4 src, in vec4 dst){
  return tone(src, dst, 0);
}
vec3 tone(in vec3 src, in vec3 dst){
  return tone(vec4(src, 1.0), vec4(dst, 1.0), 0).rgb;
}
vec3 tone(in float sr, in float sg, in float sb, in float dr, in float dg, in float db){
  return tone(vec4(sr, sg, sb, 1.0), vec4(dr, dg, db, 1.0), 0).rgb;
}
`,
'luminosity':`
#lib createBlendColor;
#lib blendUtils;
vec4 luminosity(in vec4 src, in vec4 dst, in int type){
  // 乗せる方の明度だけ採用する。色相と彩度は保つ。
  vec3 blend_color = b_setLum(dst.rgb, b_lum(src.rgb));
  return createBlendColor(blend_color, src, dst, type);
}
vec4 luminosity(in vec4 src, in vec4 dst){
  return luminosity(src, dst, 0);
}
vec3 luminosity(in vec3 src, in vec3 dst){
  return luminosity(vec4(src, 1.0), vec4(dst, 1.0), 0).rgb;
}
vec3 luminosity(in float sr, in float sg, in float sb, in float dr, in float dg, in float db){
  return luminosity(vec4(sr, sg, sb, 1.0), vec4(dr, dg, db, 1.0), 0).rgb;
}
`
    };

    class ProgramWrapper{
      constructor(gl, params = {}){
        this.gl = gl;
        // nameを付けることでバグっているshaderを探しやすくする
        const {
          vs, fs, name = "default", layout = {},
          outVaryings = [], separate = true, uboLayout = {}
        } = params;
        this.vs = vs;
        this.fs = fs;
        this.vsShader = null;
        this.fsShader = null;
        this.name = name;
        this.layout = layout;
        this.outVaryings = outVaryings;
        this.separate = separate;
        this.uboLayout = uboLayout;
        this.uniforms = {}; // uniform
        this.attributes = {}; // attribute
        this.program = null;
      }
      compile(options = {}){
        const {gl, vs, fs} = this;
        const {showVertexShader = false, showFragmentShader = false} = options;

        // modify.
        const modifiedVertexShaderSource = ProgramWrapper.modifyShaderSource(vs);
        const modifiedFragmentShaderSource = ProgramWrapper.modifyShaderSource(fs);

        // modifyしたあとで出力する
        if(showVertexShader){ console.log(modifiedVertexShaderSource); }
        if(showFragmentShader){ console.log(modifiedFragmentShaderSource); }

        const vsShader = gl.createShader(gl.VERTEX_SHADER);
        gl.shaderSource(vsShader, modifiedVertexShaderSource);
        gl.compileShader(vsShader);

        if(!gl.getShaderParameter(vsShader, gl.COMPILE_STATUS)){
          console.log(`${name}:create vertex shader failed...`);
          const infoLog = gl.getShaderInfoLog(vsShader);
          console.error(infoLog);
          ProgramWrapper.showInfoLogDetail(vs, infoLog);
          return this;
        }
        this.vsShader = vsShader;

        const fsShader = gl.createShader(gl.FRAGMENT_SHADER);
        gl.shaderSource(fsShader, modifiedFragmentShaderSource);
        gl.compileShader(fsShader);

        if(!gl.getShaderParameter(fsShader, gl.COMPILE_STATUS)){
          console.log(`${name}:create fragment shader failed...`);
          const infoLog = gl.getShaderInfoLog(fsShader);
          console.error(infoLog);
          ProgramWrapper.showInfoLogDetail(fs, infoLog);
          return this;
        }
        this.fsShader = fsShader;

        return this;
      }
      attach(){
        const {gl, vsShader, fsShader} = this;
        const program = gl.createProgram();
        gl.attachShader(program, vsShader);
        gl.attachShader(program, fsShader);
        this.program = program;
        return this;
      }
      link(){
        const {gl, program, layout, outVaryings, separate} = this;

        // この辺の処理はアタッチしてからリンクするまでに実行する
        ProgramWrapper.setAttributeLayout(gl, program, layout);
        ProgramWrapper.setOutVaryings(gl, program, outVaryings, separate);

        gl.linkProgram(this.program);

        if(!gl.getProgramParameter(program, gl.LINK_STATUS)){
          console.log(`${this.name}: link failed...`);
          const infoLog = gl.getProgramInfoLog(program);
          console.error(infoLog);
          return this;
        }
        console.log(`${this.name} created successfully.`);

        // この処理はリンク済みでなければ実行できない！知らんかったわ。
        // あとから変更できるようにインスタンスメソッドにしよう。
        this.setUBOLayout();

        return this;
      }
      registActiveUniforms(options = {}){
        const {gl, program} = this;
        const {showUniforms = false} = options;

        this.uniforms = {};
        // active uniformの個数を取得。
        const numActiveUniforms = gl.getProgramParameter(program, gl.ACTIVE_UNIFORMS);
        if(showUniforms){
          console.log(`active uniform count:${numActiveUniforms}`);
        }
        for(let i=0; i<numActiveUniforms; i++){
          const u = gl.getActiveUniform(program, i);
          const loc = gl.getUniformLocation(program, u.name);
          // uniformBlock関連の場合ここはnullになるので、とばす。いずれUBOの仕様も作るが...
          if(loc === null){ continue; }
          // nullではないlocにより、UniformWrapperを構築する。まあnullじゃ何もできんからな。
          const uniform = new UniformWrapper(gl, program, u, loc);
          if(uniform.isArray){
            // 末尾の[0]を取り除いてできる名前で登録
            const properName = uniform.name.replace(/(?<=.*)\[[0-9]{1}\](?=$)/, ``);
            this.uniforms[properName] = uniform;
          }else{
            this.uniforms[u.name] = uniform;
          }
          if(showUniforms){ uniform.show(); }
        }
        return this;
      }
      registActiveAttributes(options = {}){
        const {gl, program} = this;
        const {showAttributes = false} = options;

        this.attributes = {};
        // active attributeの個数を取得。
        const numActiveAttributes = gl.getProgramParameter(program, gl.ACTIVE_ATTRIBUTES);
        if(showAttributes){
          console.log(`active attribute count:${numActiveAttributes}`);
        }
        for(let i=0; i<numActiveAttributes; i++){
          // 取得は難しくない。uniformと似てる。なおiはただの通し番号で、ロケーションとか関係ない。
          const attribute = gl.getActiveAttrib(program, i);
          const location = gl.getAttribLocation(program, attribute.name);
          const attrType = ProgramWrapper.parseAttributeType(gl, attribute.type);
          const isInteger = ProgramWrapper.integerAttributeTypes.includes(attrType);
          if(showAttributes){
            console.log(`name:${attribute.name}, location:${location}, type:${attrType}, isInteger:${isInteger}`);
          }

          this.attributes[name] = {name:attribute.name, location:location, type:attrType, isInteger:isInteger};
        }
        return this;
      }
      setUBOLayout(uboLayout){
        if(arguments.length === 0){
          // 引数が無い場合は自前のそれを使う
          this.setUBOLayout(this.uboLayout);
          return;
        }else{
          // 引数によりuboLayoutを更新する
          this.uboLayout = {};
          for(const [name, index] of Object.entries(uboLayout)){
            this.uboLayout[name] = index;
          }
        }
        const gl = this.gl;
        for(const [name, index] of Object.entries(uboLayout)){
          const ubi = gl.getUniformBlockIndex(this.program, name);
          gl.uniformBlockBinding(this.program, ubi, index);
        }
      }
      createProgram(options = {}){
        // まとめてやる
        const {
          showVertexShader = false, showFragmentShader = false,
          showUniforms = false, showAttributes = false
        } = options;
        this.compile({showVertexShader, showFragmentShader});
        this.attach();
        this.link();
        this.registActiveUniforms({showUniforms});
        this.registActiveAttributes({showAttributes});
        return this;
      }
      use(){
        this.gl.useProgram(this.program);
        return this;
      }
      clear(){
        this.gl.useProgram(null);
        return this;
      }
      setValue(name, value){
        // ダイレクトにセットするための簡易関数
        // 存在しない場合は何もしない。
        if(this.uniforms[name] === undefined){ return this; }
        this.uniforms[name].setValue(value);
        return this;
      }
      setUniform(name){
        const {gl, program} = this;
        const args = [...arguments].slice(1);
        const arg = args[0];
        if(typeof(arg) === 'number' || typeof(arg) === 'boolean'){
          return this.setValue(name, args);
          //this.uniforms[name].setValue(args);
          //return this;
        }
        if(arg instanceof Vecta || arg instanceof MT3 || arg instanceof MT4 || arg instanceof Quarternion){
          const flattened = args.reduce((u, v) => { u.push(...v.array()); return u; }, []);
          //this.uniforms[name].setValue(flattened);
          //return this;
          return this.setValue(name, flattened);
        }
        if(ArrayBuffer.isView(arg) && !(arg instanceof DataView)){
          //this.uniforms[name].setValue(arg);
          //return this;
          return this.setValue(name, arg);
        }
        if(Array.isArray(arg)){
          const x = arg[0];
          if(typeof(x) === 'number' || typeof(x) === 'boolean'){
            //this.uniforms[name].setValue(x);
            //return this;
            return this.setValue(name, arg);
          }
          if(x instanceof Vecta || x instanceof MT3 || x instanceof MT4 || x instanceof Quarternion){
            const flattened = arg.reduce((u, v) => { u.push(...v.array()); return u; }, []);
            //this.uniforms[name].setValue(flattened);
            //return this;
            this.setValue(name, flattened);
          }
          if(typeof(x) === 'object'){
            for(let i=0; i<arg.length; i++){
              for(const [key, value] of Object.entries(arg[i])){
                this.setUniform(`${name}[${i}].${key}`, value);
              }
            }
            return this;
          }
        }
        if(typeof(arg) === 'object'){
          for(const [key, value] of Object.entries(arg)){
            this.setUniform(`${name}.${key}`, value);
          }
        }
        return this;
      }
      getUniform(name, index = 0){
        // 構造体の場合は末端まで全て指定します
        return this.uniforms[name].getValue(index);
      }
      show(){
        for(const uniform of Object.values(this.uniforms)){
          uniform.show();
        }
        for(const attribute of Object.values(this.attributes)){
          console.log(`name:${attribute.name}, location:${attribute.location}, type:${attribute.type}, isInteger:${attribute.isInteger}`);
        }
        return this;
      }
      getShaderSource(type = 'both'){
        // ソースの取得
        const {gl, program} = this;
        if(program === null) return null;

        const shaders = gl.getAttachedShaders(program);
        switch(type){
          case 'vs':
            return gl.getShaderSource(shaders[0]);
          case 'fs':
            return gl.getShaderSource(shaders[1]);
          default:
            return {vs:gl.getShaderSource(shaders[0]), fs:gl.getShaderSource(shaders[1])};
        }
        return null;
      }
      static create(gl, params = {}){
        return new this(gl, params);
      }
      static build(gl, params = {}){
        const pg = new this(gl, params);
        pg.createProgram(params);
        return pg;
      }
      static setAttributeLayout(gl, pg, layout = {}){
        for(const [name, index] of Object.entries(layout)){
          gl.bindAttribLocation(pg, index, name);
        }
      }
      static setOutVaryings(gl, pg, outVaryings = [], separate = true){
        if(outVaryings.length === 0) return;
        gl.transformFeedbackVaryings(pg, outVaryings, (separate ? gl.SEPARATE_ATTRIBS : gl.INTERLEAVED_ATTRIBS));
      }
      static parseAttributeType(gl, type){
        // プログラム内での名称
        switch(type){
          case gl.FLOAT: return 'float';
          case gl.FLOAT_VEC2: return 'vec2';
          case gl.FLOAT_VEC3: return 'vec3';
          case gl.FLOAT_VEC4: return 'vec4';
          case gl.INT: return 'int';
          case gl.INT_VEC2: return 'ivec2';
          case gl.INT_VEC3: return 'ivec3';
          case gl.INT_VEC4: return 'ivec4';
          case gl.UNSIGNED_INT: return 'uint';
          case gl.UNSIGNED_INT_VEC2: return 'uvec2';
          case gl.UNSIGNED_INT_VEC3: return 'uvec3';
          case gl.UNSIGNED_INT_VEC4: return 'uvec4';
          case gl.FLOAT_MAT2: return 'mat2';
          case gl.FLOAT_MAT3: return 'mat3';
          case gl.FLOAT_MAT4: return 'mat4';
          case gl.FLOAT_MAT2x3: return 'mat2x3';
          case gl.FLOAT_MAT2x4: return 'mat2x4';
          case gl.FLOAT_MAT3x2: return 'mat3x2';
          case gl.FLOAT_MAT3x4: return 'mat3x4';
          case gl.FLOAT_MAT4x2: return 'mat4x2';
          case gl.FLOAT_MAT4x3: return 'mat4x3';
        }
        return 'null';
      }
      static getCurrentShaderSource(gl, type = 'vs'){
        // このプログラムとは全く無関係な、他の枠組みで動いているプログラムのソースを横取りする関数
        // もちろんこっちのでも可だが、そのプログラムは動いている必要がある。動いてなければ取れない
        const program = gl.getParameter(gl.CURRENT_PROGRAM);
        if(program === null){
          console.error("no current Program.");
          return null;
        }

        const shaders = gl.getAttachedShaders(program);
        switch(type){
          case 'vs':
            return gl.getShaderSource(shaders[0]);
          case 'fs':
            return gl.getShaderSource(shaders[1]);
          default:
            return {vs:gl.getShaderSource(shaders[0]), fs:gl.getShaderSource(shaders[1])};
        }
        console.error("invalid type.");
        return null;
      }
      static showInfoLogDetail(src, infoLog){
        // エラーの箇所を赤字にしたうえで全文表示
        const errors = infoLog.split('\n');
        const errorLineNumbers = errors.map(line => { return Number(line.split(':')[2]); }).filter((n) => !isNaN(n));

        const lines = src.split('\n');
        const styles = [];
        for(let i=0; i<lines.length; i++){
          if(errorLineNumbers.includes(i+1)){
            lines[i] = '%c' + lines[i] + '%c';
            styles.push('color:red;', 'color:black;');
          }
        }
        const outputText = lines.reduce((s, t) => s.concat('\n').concat(t), '');
        console.log(outputText, ...styles);
      }
      static modifyShaderSource(source = ""){
        // 他にもあるかもしれないのでその辺
        // 「#snipet ~~~;」を探す
        // 「~~~」をsnipetsで置き換える。おわり。
        let src = source.replaceAll(/#snipet .+;/g, (target) => {
      		const splitted = target.split(" "); // 「 」の後ろを取る
      		if(splitted.length < 2){ console.error("no snipet definition."); return ""; }
      		const name = splitted[1].replace(";", ""); // ;を切る
      		const snipet = codeSnipets[name];
      		if(snipet === undefined){ console.error("invalid snipet definition."); return ""; }
      		return snipet;
      	});

        // #snipetsを全て置き換えた段階で、#libを排除する。
        // 複数の定義がある場合、最初の定義をlib関数で置き換え、それ以降の同じlibの宣言はカットする。そういう仕様。
        // はじめに、「/#lib +*;/」でヒットする全ての箇所を整形する。invalidな定義ならカット、ライブラリを検索できないならカット。
        // そして半角スペースは1つにする。
        const libraryNames = Object.keys(codeLibrary);
        src = src.replaceAll(/#lib .+;/g, (target) => {
          const splitted = target.split(" ").map(s=>s.trim()).filter(s=>s.length>0);
          if(splitted.length < 2){ return ''; }
          const name = splitted[1].replace(";", ""); // ;を切る
          if(libraryNames.includes(name)){ return `#lib ${name};`; }
          return '';
        });
        const getLibName = (s) => s.split(" ")[1].replace(';', '');
        // いずれなくすけれど...
        let debug = 9999;
        while(debug-- > 0){
          const checkLib = src.match(/#lib .+;/);
          if(checkLib === null) break;
          const libName = getLibName(checkLib[0]);
          // 見つかった一番上だけ変える
          src = src.replace(/#lib .+;/, codeLibrary[libName]);
          // そして、それ以降の同じ宣言をすべて排除する
          src = src.replaceAll(/#lib .+;/g, (target) => {
            const name = getLibName(target);
            if(name === libName) return '';
            return target;
          });
        }
        // 以上です。

        // ここのタイミングでどうでもいい空行を消す
        let blancFlag = true;
        // linesに改名。blancsはおかしいでしょ。
        const lines = src.split(/\r?\n/);
        // 後ろから空行を見て行ってすべて消す
        for(let i=lines.length-1; i>=0; i--){
          const line = lines[i];
          if(line.trim().length === 0){ lines.pop(); }else{ break; }
        }
        // ルール：1. 冒頭の空行はカット。2. 空行が2行以上続くなら1行にする。
        // インデントは当面は考えなくていいです
        let result = "";
        for(let i=0; i<lines.length; i++){
          const line = lines[i];
          if(line.trim().length === 0){
            if(blancFlag){ continue; }
            result += line.trim().concat('\n');
            blancFlag = true;
          }else{
            result += line.concat('\n');
            blancFlag = false;
          }
        }
        return result;
        //return modifiedShaderSource;
      }
    }
    ProgramWrapper.integerAttributeTypes = ['int', 'ivec2', 'ivec3', 'ivec4', 'uint', 'uvec2', 'uvec3', 'uvec4'];

    // WBOのWrapper. 動的更新などをやりやすくする。
    // VBOWrapperとIBOWrapperっていう風に分けた方がいいかもですね。そうですね...
    // というのもregistIndexBufferでそういう風なことをしているので。面倒だろう。lengthとtypeはVBOには不要なので。
    // 逆にIBOの方はstrideやoffsetと無縁なので、まとめて扱うのはやや難ありかな、という話。
    // target2種類しかないんで、bindBufferBaseTFF/UBO作りましょう
    // なおIBOはこれを使えません。残念。
    class WBOWrapper{
      constructor(gl){
        this.gl = gl;
        this.buf = gl.createBuffer();
        this.target = null;
        this.byteLength = 0; // initのたびに書き換える。
      }
      bind(target){
        this.gl.bindBuffer(target, this.buf);
        return this;
      }
      unbind(target){
        this.gl.bindBuffer(target, null);
        return this;
      }
      bindBufferBaseTFF(index){
        this.gl.bindBufferBase(this.gl.TRANSFORM_FEEDBACK_BUFFER, index, this.buf);
        return this;
      }
      unbindBufferBaseTFF(index){
        this.gl.bindBufferBase(this.gl.TRANSFORM_FEEDBACK_BUFFER, index, null);
        return this;
      }
      bindBufferBaseUBO(index){
        this.gl.bindBufferBase(this.gl.UNIFORM_BUFFER, index, this.buf);
        return this;
      }
      unbindBufferBaseUBO(index){
        this.gl.bindBufferBase(this.gl.UNIFORM_BUFFER, index, null);
        return this;
      }
      init(target, data = null, options = {}){
        // dataがnullの場合は何にもしない
        if(data === null){ return this; }

        // bufferDataを実行する。
        const {gl, buf} = this;

        WBOWrapper.initBuffer(gl, buf, target, data, options);
        // initのたびにbyteLengthを更新する
        this.byteLength = WBOWrapper.getBufferSize(gl, buf, target);
        return this;
      }
      update(target, data = null, options = {}){
        // dataがnullの場合は何にもしない
        if(data === null){ return this; }

        // bufferSubDataを実行する。
        const {gl, buf} = this;

        WBOWrapper.updateBuffer(gl, buf, target, data, options);
        return this;
      }
      output(target, data = null, options = {}){
        // dataがnullの場合は何にもしない
        if(data === null){ return this; }

        // getBufferSubDataを実行する。
        const {gl, buf} = this;

        WBOWrapper.outputBuffer(gl, buf, target, data, options);
        return this;
      }
      show(target, options = {}){
        // getBufferSubDataにより中身を確認する。
        const {gl, buf} = this;

        return WBOWrapper.showBuffer(gl, buf, target, options);
      }
      static convertToArray(data){
        // dataが配列であることを前提とし、適切に配列化したものを返す。
        if(!Array.isArray(data)){
          // 配列でない場合も許そうか。その場合は単独配列の形で再パースしよう。
          // おそらく行列1個しか使わないとか、そういう場合しか使わないかもだが。
          // あるいは特定の1箇所だけ行列やベクトル、単数で置き換える場合。1個だけの場合に[]でくくるのが冗長な場合。
          return WBOWrapper.convertToArray([data]);
          return [];
        }
        // 長さ0の場合のエラーは特に出さないとする。
        if(data.length === 0){ return []; }
        const sample = data[0];
        // 0番が数の場合が普通である。ほとんどはここで終わりだろう。そのまま返す。
        if(typeof(sample) === 'number'){
          if(!data.every(x => typeof(x) === 'number')){
            console.error('convertToArray: all elements must be type number.');
            return [];
          }
          // そのまま返す。
          return data;
        }
        // 0番が配列の場合、全て配列とみなし、シャロー配列化を適用。
        if(Array.isArray(sample)){
          if(!data.every(a => Array.isArray(a))){
            console.error('convertToArray: all elements must be array.');
            return [];
          }
          return data.flat();
        }
        // 特殊なオブジェクトの場合
        const result = [];
        // Vecta. 普通にarrayをかます。
        if(sample instanceof Vecta){
          if(!data.every(v => v instanceof Vecta)){
            console.error('convertToArray: all elements must be Vecta class instance.');
            return [];
          }
          for(let i=0; i<data.length; i++){ result.push(...data[i].array()); }
          return result;
        }
        // Quarternionの場合、GPU上ではx,y,z,wで扱うので、そこだけ注意。arrayはw,x,y,zで返すので、使わない。
        if(sample instanceof Quarternion){
          if(!data.every(q => q instanceof Quarternion)){
            console.error('convertToArray: all elements must be Quarternion class instance.');
            return [];
          }
          for(let i=0; i<data.length; i++){
            result.push(data[i].x, data[i].y, data[i].z, data[i].w);
          }
          return result;
        }
        // MT3の場合。array()でOK.
        if(sample instanceof MT3){
          if(!data.every(v => v instanceof MT3)){
            console.error('convertToArray: all elements must be Matrix-3 class instance.');
            return [];
          }
          for(let i=0; i<data.length; i++){ result.push(...data[i].array()); }
          return result;
        }
        // MT4の場合。array()でOK.
        if(sample instanceof MT4){
          if(!data.every(v => v instanceof MT4)){
            console.error('convertToArray: all elements must be Matrix-4 class instance.');
            return [];
          }
          for(let i=0; i<data.length; i++){ result.push(...data[i].array()); }
          return result;
        }
        // なんかよくわからんの場合
        console.error('convertToArray: something wrong.');
        return [];
      }
      static getProperData(data, arrayType = Float32Array){
        // arrayTypeは文字列OKにしよう
        const properArrayType = glTypedArray(arrayType);

        // dataがDataViewもしくは型付配列の場合、arrayTypeは無視され、そのままdataが返る
        if(ArrayBuffer.isView(data)){ return data; }
        // 通常配列の場合はarrayTypeに応じた型付配列が返る
        // なお内容がベクトルや行列の場合などは然るべくコンバートされる仕組み
        // 配列判定は中でやってるのでここでやる必要ないっすね。エラーを出してくれないので不便。
        // ついでに、MT4とかの場合のために単独配列にする処理を追加しよう。あんま使わないかもだが。
        //if(Array.isArray(data)){
          const convertedData = WBOWrapper.convertToArray(data);
          return new properArrayType(convertedData);
        //}
        // まあなんか返すか
        return new Uint8Array(1);
      }
      static create(gl, target = null, data = null, options = {}){
        const wbo = new this(gl);
        if(target === null){
          return wbo;
        }
        wbo.init(target, data, options);
        return wbo;
      }
      static getBufferSize(gl, buf, target){
        // バイト数を取得するだけ。該当ターゲットのバッファはクリアされる。
        gl.bindBuffer(target, buf);
        const byteLength = gl.getBufferParameter(target, gl.BUFFER_SIZE);
        gl.bindBuffer(target, null);
        return byteLength;
      }
      static initBuffer(gl, buf, target, data = null, options = {}){
        // 一般のWebGLBufferを対象とする初期化関数

        const {offset = -1, size = -1, usage = gl.STATIC_DRAW, arrayType = Float32Array} = options;

        // usageは文字列OKにしよう
        const properUsage = glEnum(usage);
        // arrayTypeも文字列OKにしよう
        const properArrayType = glTypedArray(arrayType);

        gl.bindBuffer(target, buf);

        if(typeof(data) === 'number'){
          // 数の場合はメモリ確保だけ
          gl.bufferData(target, data, properUsage);
        }else if(data instanceof WebGLBuffer){
          // WebGLBufferの場合はメモリを同じバイト数だけ確保して丸ごとコピーする
          gl.bindBuffer(gl.COPY_READ_BUFFER, data);
          const byteLength = gl.getBufferParameter(gl.COPY_READ_BUFFER, gl.BUFFER_SIZE);
          gl.bufferData(target, byteLength, properUsage);
          gl.copyBufferSubData(gl.COPY_READ_BUFFER, target, 0, 0, byteLength);
          gl.bindBuffer(gl.COPY_READ_BUFFER, null);
        }else{
          // 型付配列の場合はそのまま
          // 通常配列の場合はarrayTypeに基づいて生成する
          const properData = WBOWrapper.getProperData(data, properArrayType);
          if(properData === null){
            gl.bindBuffer(target, null);
            return;
          }
          if(offset < 0){
            gl.bufferData(target, properData, properUsage);
          }else if(size < 0){
            gl.bufferData(target, properData, properUsage, offset);
          }else{
            gl.bufferData(target, properData, properUsage, offset, size);
          }
        }
        gl.bindBuffer(target, null);
        return;
      }
      static updateBuffer(gl, buf, target, data = null, options = {}){
        // 一般のWebGLBufferを対象とする更新関数

        // sizeはdataの方の範囲指定ですね。indexか、もしくはバイト単位。DataViewでなければindexですね。
        const {offset = {}, size = -1, arrayType = Float32Array} = options;
        const {cpu = 0, gpu = 0} = offset;

        // arrayTypeは文字列OKにしよう
        const properArrayType = glTypedArray(arrayType);

        gl.bindBuffer(target, buf);
        const properData = WBOWrapper.getProperData(data, properArrayType);
        if(properData === null){
          gl.bindBuffer(target, null);
          return;
        }
        if(size < 0){
          gl.bufferSubData(target, gpu, properData, cpu);
        }else{
          gl.bufferSubData(target, gpu, properData, cpu, size);
        }
        gl.bindBuffer(target, null);
        return;
      }
      static outputBuffer(gl, buf, target, data = null, options = {}){
        // 一般のWebGLBufferを対象とする取得関数

        // sizeはdataの方の範囲指定で、どのくらいの長さをデータで置き換えるかっていう、それの指定。
        const {offset = {}, size = -1, arrayType = Float32Array} = options;
        const {cpu = 0, gpu = 0} = offset;

        // arrayTypeは文字列OKにしよう
        const properArrayType = glTypedArray(arrayType);

        gl.bindBuffer(target, buf);
        const properData = WBOWrapper.getProperData(data, properArrayType);
        if(properData === null){
          gl.bindBuffer(target, null);
          return;
        }
        if(size < 0){
          gl.getBufferSubData(target, gpu, properData, cpu);
        }else{
          gl.getBufferSubData(target, gpu, properData, cpu, size);
        }
        gl.bindBuffer(target, null);
        return;
      }
      static showBuffer(gl, buf, target, options = {}){
        // 一般のWebGLBufferを対象とする中身を見せる関数

        // arrayTypeオンリーなのでsizeも配列の長さオンリーとする。バイト長はarrayTypeから出す。
        // offsetはgpuサイドのバイト長に限定します。だってcpuサイドは0固定だからね。
        const {arrayType = Float32Array, byteOffset = 0, size = -1} = options;
        gl.bindBuffer(target, buf);

        // arrayTypeは文字列OKにしよう
        const properArrayType = glTypedArray(arrayType);

        const bytesPerElement = properArrayType.BYTES_PER_ELEMENT;
        const properSize = (size < 0 ? gl.getBufferParameter(target, gl.BUFFER_SIZE) / bytesPerElement : size);
        const data = new properArrayType(properSize);

        if(size < 0){
          gl.getBufferSubData(target, byteOffset, data, 0);
        }else{
          gl.getBufferSubData(target, byteOffset, data, 0, properSize);
        }

        gl.bindBuffer(target, null);
        let result = "";
        for(let i=0; i<data.length; i++){
          result += data[i].toString();
          if(i < data.length-1){ result += ", "; }
        }
        console.log(result);
        return data;
      }
    }

    // init～showの個別定義は廃止
    class VBOWrapper extends WBOWrapper{
      constructor(gl){
        super(gl);
        this.target = gl.ARRAY_BUFFER;
      }
      bind(){
        super.bind(this.target);
        return this;
      }
      unbind(){
        super.unbind(this.target);
        return this;
      }
      init(data, options = {}){ super.init(this.target, data, options); return this; }
      update(data, options = {}){ super.update(this.target, data, options); return this; }
      output(data, options = {}){ super.output(this.target, data, options); return this; }
      show(options = {}){ return super.show(this.target, options); }
      static create(gl, data = null, options = {}){
        // 作成と同時に初期化できるようにする
        const vbo = new this(gl);
        if(data === null){
          return vbo;
        }
        vbo.init(data, options);
        return vbo;
        //return new this(gl);
      }
    }

    // init～showの個別定義は廃止
    class IBOWrapper extends WBOWrapper{
      constructor(gl){
        super(gl);
        this.target = gl.ELEMENT_ARRAY_BUFFER;
        this.length = 0;
        this.type = gl.UNSIGNED_SHORT;
      }
      setParam(data = [], count = 0){
        // dataは配列、もしくは配列の長さ
        this.length = (typeof(data) === 'number' ? data : data.length);
        this.type = (count <= 65536 ? this.gl.UNSIGNED_SHORT : this.gl.UNSIGNED_INT);
        return this;
      }
      bind(){
        super.bind(this.target);
        return this;
      }
      unbind(){
        super.unbind(this.target);
        return this;
      }
      init(data, options = {}){ super.init(this.target, data, options); return this; }
      update(data, options = {}){ super.update(this.target, data, options); return this; }
      output(data, options = {}){ super.output(this.target, data, options); return this; }
      show(options = {}){ return super.show(this.target, options); }
      static create(gl, data = null, options = {}){
        // 作成と同時に初期化できるようにする
        const ibo = new this(gl);
        if(data === null){
          return ibo;
        }
        ibo.init(data, options);
        return ibo;
      }
    }

    // とりあえずこれだけ特別扱いでbindBufferBaseとunbindBufferBaseを用意しておきます
    // まあUBOだけね
    // TFFBOWrapperは作りません。おそらく使う機会が無いです。
    class UBOWrapper extends WBOWrapper{
      constructor(gl){
        super(gl);
        this.target = gl.UNIFORM_BUFFER;
      }
      bind(){
        super.bind(this.target);
        return this;
      }
      unbind(){
        super.unbind(this.target);
        return this;
      }
      bindBufferBase(index){ super.bindBufferBaseUBO(index); return this; }
      unbindBufferBase(index){ super.unbindBufferBaseUBO(index); return this; }
      init(data, options = {}){ super.init(this.target, data, options); return this; }
      update(data, options = {}){ super.update(this.target, data, options); return this; }
      output(data, options = {}){ super.output(this.target, data, options); return this; }
      show(options = {}){ return super.show(this.target, options); }
      static create(gl, data = null, options = {}){
        // 作成と同時に初期化できるようにする
        const ubo = new this(gl);
        if(data === null){
          return ubo;
        }
        ubo.init(data, options);
        return ubo;
      }
    }

    // VAO関連
    // VAOのWrapperを作ろう。その関数としてcreateVAOを移植すればいい。
    // vaoにあんまあれこれくっつけるくらいならその方がいいでしょ。
    // registVBOとregistIBOはこれのstaticとする。createも追加しよう。
    // そしてジオメトリはこれを出力するのだ。
    // modifyは面倒なのでやめて、個別にbind～unbindしよう。
    // initVBO/initIBOは無ければ作る仕様に変更
    // インターリーブに対応するための仕様変更
    // getVBO/getIBO
    // VAOを作る場合、こっちサイドでvboやiboを作るんで、たとえばTFOとかと絡めたい場合、
    // こっちからvboを抽出する必要があるんで、それをね。無い場合はnullを返す。
    // ついでにcountを持たせよう。これで色々便利になると思う。getCountで取得。
    // ...
    // count固定にするか？別にいいと思うけど。その場合IBOとかの処理でcountが引数から消えるんで、若干破壊的になるが、
    // 1.3.0以前はVAOWrapper無かったんで、そこまで問題にはならないだろ。なくしちゃえ。
    class VAOWrapper{
      constructor(gl, params = {}){
        this.gl = gl;
        //this.vao = gl.createVertexArray();
        this.vaos = {}
        this.vbos = {};
        this.ibos = {};
        this.tfos = {};
        // programと同じようにする。1つしかvaoを扱わない場合、defaultで固定。
        const {name = 'default', count, vbo = {}, ibo = {}, layout = [], dict = {}} = params;
        // countが既定値0の場合、undefinedだと0で初期化されてしまうので、
        // 問題を防ぐために未定義とする。
        UndefinedErrorCatcher.throw(count, 'constructor: count is undefined.');
        TypeErrorCatcher.throw(count, 'number', 'constructor: count type must be number.');
        this.count = count; // VAOWrapperがcountを持ってればいいんよな。

        const defaultVAO = gl.createVertexArray();
        this.vaos[name] = {vao:defaultVAO, ibo:null};
        this.currentVAO = null;

        // もしlayoutが文字列の場合は別メソッドで全部用意する
        // targetはデフォルト。つまり上で用意したvaoをそのままいじる。
        if(typeof(layout) === 'string'){
          // ああそうかnameで「'default'」ではない名前を付けられるんだったわ
          // あんまやるべきではないかもね...まあ一応できるようにしましょう
          this.setVAOLayout({layout, dict}, name);
          return;
        }

        // nameで「'default'」ではない名前を付けられるの忘れてたわ。馬鹿。
        this.bind(name);
        // VBOの準備
        for(const [key, value] of Object.entries(vbo)){
          this.initVBO(key, value.data, value);
        }
        // IBOの準備
        for(const [key, value] of Object.entries(ibo)){
          this.initIBO(key, value.data, value);
          // IBOは最後に作ったものが暫定的に採用される
          this.bindIBO(key, null);
        }

        // VBOLayoutを作る
        if(Array.isArray(layout)){
          this.setVBOLayout(layout, null);
        }
        this.unbind();
      }
      addVAO(name, params = {}){
        // vaoを加える。nameはstringでなければならない。
        TypeErrorCatcher.throw(name, 'string', 'addVAO: vao name type must be string.');

        // paramsがstringの場合はそれをlayoutとする。
        // さらに次の引数があるなら、dictであることを許そう。
        if(typeof(params) === 'string'){
          const args = [...arguments];
          if(args.length < 3){
            this.addVAO(name, {layout:args[1]});
          }else if(typeof(args[2]) === 'object'){
            this.addVAO(name, {layout:args[1], dict:args[2]});
          }else{
            console.error('addVAO: if string-string, args 2 must be dict object.');
          }
          return this;
        }
        // vaoを作る。
        const anotherVAO = this.gl.createVertexArray();
        // 同じ名前の場合は上書き
        this.vaos[name] = {vao:anotherVAO, ibo:null};
        // 作ったばっかりのvaoをnameで指定する
        this.setVAOLayout(params, name);

        return this;
      }
      /*
      setVAO(name = ''){
        // 破棄
        if(this.vaos[name] === undefined){ console.log("vao not found."); return this; }
        this.currentVAO = this.vaos[name];
        return this;
      }
      */
      bind(target = 'default'){
        // nullの場合は何もしない。
        if(target === null){ return this; }
        // nullでない場合に文字列でなければエラーを出す
        TypeErrorCatcher.throw(target, 'string', 'bind: target type must be null or string.');
        // vaoが見つからないときにエラーを出す
        UndefinedErrorCatcher.throw(this.vaos[target], `bind: vao ${target} not found.`);

        this.currentVAO = this.vaos[target];
        this.gl.bindVertexArray(this.currentVAO.vao);
        return this;
      }
      unbind(target = 'default'){
        // nullの場合は何もしない。
        // nullでないときになんか追加で処理するかは未定。
        if(target === null){ return this; }
        this.gl.bindVertexArray(null);
        this.currentVAO = null;
        return this;
      }
      getVBO(name){
        TypeErrorCatcher.throw(name, 'string', 'getVBO: name type must be string.');
        UndefinedErrorCatcher.throw(this.vbos[name], `getVBO: vbo ${name} not found.`);
        return this.vbos[name];
      }
      getIBO(name){
        TypeErrorCatcher.throw(name, 'string', 'getIBO: name type must be string.');
        UndefinedErrorCatcher.throw(this.ibos[name], `getIBO: ibo ${name} not found.`);
        return this.ibos[name];
      }
      getCount(){
        return this.count;
      }
      initVBO(name, data, params = {}){
        // dataはWBOに合わせて分けて記述。paramsが不要な場合に面倒なので。
        // nameはstringにしろ
        TypeErrorCatcher.throw(name, 'string', 'initVBO: vbo name type must be string.');
        // 無ければ作る。
        if(this.vbos[name] === undefined){
          this.vbos[name] = new VBOWrapper(this.gl);
        }
        const vbo = this.vbos[name];
        const {
          usage = this.gl.STATIC_DRAW, arrayType = Float32Array
        } = params;

        // WBOWrapperの方でusageとarrayTypeをいいように解釈するんで、ここでのパースは不要。
        // ここの「data」ですけどVecta,Quarternionの場合に...直したい...な～とか。もしくはMT4.またはMT3.
        // まあ実行するならここじゃないな。WBOのコア部分。
        vbo.init(data, {usage, arrayType});

        return this;
      }
      setVBOLayout(vboLayout = [], target = 'default'){
        //if(modify){ this.bind(); }
        this.bind(target);
        for(let index = 0; index < vboLayout.length; index++){
          const params = vboLayout[index];
          // null/undefinedの場合はスルー
          if(params === null || params === undefined){ continue; }
          this.setIndexedVBOLayout(index, params, null);
        }
        this.unbind(target);
        return this;
      }
      setIndexedVBOLayout(index = 0, params = {}, target = 'default'){
        // おそらくほとんど使われないが、配列でnullを頭に並べるのが気になるんで、
        // paramsがindexを持っている場合にはそれを採用する形にしようか。まあ使わないだろうけど。
        const {gl} = this;
        this.bind(target);
        const {
          index:customIndex = -1, // 手動でindexを決めたい場合
          buffer = '',
          size = 3, type = this.gl.FLOAT, normalized = false, stride = 0, offset = 0, isInteger = false,
          divisor = 0, enable = true
        } = params;
        // paramsがindexを持っているならそれに従う
        const properIndex = (customIndex < 0 ? index : customIndex);

        // 専用関数で書き換える
        this.pointer(properIndex, {buffer, size, type, normalized, stride, offset, isInteger}, null);
        this.divisor(properIndex, divisor, null);
        if(enable){
          this.enable(properIndex, null);
        }else{
          this.disable(properIndex, null);
        }

        this.unbind(target);
        return this;
      }
      setVAOLayout(params = {}, target = 'default'){
        // paramsがstringの場合にはlayoutをそれとする
        // 次がobjectであるならdictとみなそう
        if(typeof(params) === 'string'){
          const args = [...arguments];
          if(typeof(args[1]) === 'object'){
            if(args.length < 3){
              this.setVAOLayout({layout:args[0], dict:args[1]});
            }else{
              this.setVAOLayout({layout:args[0], dict:args[1]}, args[2]);
            }
          }else{
            if(args.length < 2){
              this.setVAOLayout({layout:args[0]});
            }else{
              this.setVAOLayout({layout:args[0]}, args[1]);
            }
          }
          return this;
        }
        const {layout = ``, dict = {}} = params;
        const parsed = VAOWrapper.parse(layout, dict);

        // bufferとlayoutに分かれてる。bufferのvboとiboのcontentで個別に、
        // nameだけ切り離して残りで作る。
        // layoutの方も同様でpointerはindexだけ切り離してbufferで名前であと残りで作る
        // divisorとenableについても同じようにする

        this.bind(target);

        const {vbo = null, ibo = null} = parsed.buffer;
        if(vbo !== null){
          for(const data of vbo.content){
            this.initVBO(data.name, data.data, data);
          }
        }
        if(ibo !== null){
          for(const data of ibo.content){
            this.initIBO(data.name, data.data, data);
            // IBOは最後に作ったものが暫定的に採用される
            this.bindIBO(data.name, null);
          }
        }

        const {pointer = null, divisor = null, enable = null, ibo:iboSpecification = null} = parsed.layout;
        if(pointer !== null){
          for(const data of pointer.content){
            this.pointer(data.index, data, null);
            // pointerと同時に基本的にenableにする。
            // もし何らかの理由であとからdisableにしたい場合に<enable>タグでfalseを指定する
            // divisorと違ってデフォルトでは利用できないのでこの仕様は必須
            this.enable(data.index, null);
          }
        }
        if(divisor !== null){
          // divisorのデフォルトは0である。指定がある場合のみ、逐次的に上書きする。
          for(const data of divisor.content){
            this.divisor(data.index, data.divisor, null);
          }
        }
        if(enable !== null){
          // 基本的に使われないが、指示がある場合のみ特定のindexに対して実行する。
          // デフォルトでfalseにしたところをenableする、もしくは何らかの理由でdisableにするときに使う
          for(const data of enable.content){
            if(data.enable){
              this.enable(data.index, null);
            }else{
              this.disable(data.index, null);
            }
          }
        }
        // たとえば<ibo> f;とでも書いておくと、自動的にiboとしてはfが使われる形になる。
        if(iboSpecification !== null){
          const iboName = iboSpecification.content[0].ibo;
          if(this.ibos[iboName] !== undefined){
            this.bindIBO(iboName, null);
          }
        }

        this.unbind(target);
        //if(modify){ this.unbind(); }
        return this;
      }
      initIBO(name, data, params = {}){
        // dataは分ける。
        TypeErrorCatcher.throw(name, 'string', 'initIBO: ibo name type must be string.');
        // 無ければ作る
        if(this.ibos[name] === undefined){
          this.ibos[name] = new IBOWrapper(this.gl);
        }
        const ibo = this.ibos[name];
        // byteLengthを追加。WebGLBufferをソースとする場合にも正しくlengthを計算するため。
        // 用途は限定的。言ってしまうとscanのため。
        const {
          usage = this.gl.STATIC_DRAW, byteLength = 0
        } = params;

        const arrayType = (this.count <= 65536 ? Uint16Array : Uint32Array);
        if(typeof(data) === 'number'){
          // dataが配列の長さの場合
          ibo.init(data*arrayType.BYTES_PER_ELEMENT, {usage, arrayType});
        }else{
          // dataが配列の場合、もしくはWebGLBufferの場合
          ibo.init(data, {usage, arrayType});
        }
        if(byteLength === 0){
          ibo.setParam(data, this.count);
        }else{
          // byteLengthはwebGLBufferをsourceとする場合に指定する。その場合、この式でlengthを計算する
          const properLength = byteLength / (this.count <= 65536 ? 2 : 4);
          ibo.setParam(properLength, this.count);
        }

        return this;
      }
      bindIBO(name, target = 'default'){
        // setIBO改めbindIBOにしましょう。
        // modifyがtrueの場合にサンドイッチする。これはvaoのバインド中に呼び出すことが多いので、そのようにする。
        TypeErrorCatcher.throw(name, 'string', 'bindIBO: name type must be string.');
        UndefinedErrorCatcher.throw(this.ibos[name], `bindIBO: ibo ${name} not found.`);
        //if(this.ibos[name] === undefined){ throw new Error('ibo not found'); return this; }
        const ibo = this.ibos[name];
        //if(modify){ this.bind(); }
        this.bind(target);

        ibo.bind();
        // ここでカレントがnullではない場合にセットする
        if(this.currentVAO !== null){
          this.currentVAO.ibo = ibo;
        }
        //if(modify){ this.unbind(); }
        this.unbind(target);
        return this;
      }
      unbindIBO(target = 'default'){
        // IBOをクリアする処理。VAOはIBOのみ、バインド状態を記録できる。
        // 現状それをクリアする方法が無いので、用意する。用途は今のところ不明。
        //if(modify){ this.bind(); }
        this.bind(target);
        this.gl.bindBuffer(this.gl.ELEMENT_ARRAY_BUFFER, null);
        // ここでカレントがnullではない場合にはずす
        if(this.currentVAO !== null){
          this.currentVAO.ibo = null;
        }
        //if(modify){ this.unbind(); }
        this.unbind(target);
        return this;
      }
      pointer(index, params = {}, target = 'default'){
        // index主体に書き換える。vboの名前はbufferという形でparamsに含める
        const {buffer = ""} = params;
        UndefinedErrorCatcher.throw(this.vbos[buffer], `pointer: vbo ${buffer} not found.`);
        //if(this.vbos[buffer] === undefined){ throw new Error('vbo not found'); return this; }
        const vbo = this.vbos[buffer];

        const {
          size = 3, type = this.gl.FLOAT, normalized = false, stride = 0, offset = 0,
          isInteger = false
        } = params;
        // typeは文字列OKにしよう
        const properType = glEnum(type);

        //if(modify){ this.bind(); }
        this.bind(target);
        vbo.bind();
        // isIntegerをtrueにすると整数で登録できる
        if(!isInteger){
          this.gl.vertexAttribPointer(index, size, properType, normalized, stride, offset);
        }else{
          this.gl.vertexAttribIPointer(index, size, properType, stride, offset);
        }
        vbo.unbind();
        //if(modify){ this.unbind(); }
        this.unbind(target);

        return this;
      }
      divisor(index = 0, divisor = 0, target = 'default'){
        //if(modify){ this.bind(); }
        this.bind(target);
        this.gl.vertexAttribDivisor(index, divisor);
        //if(modify){ this.unbind(); }
        this.unbind(target);
        return this;
      }
      enable(index = 0, target = 'default'){
        //if(modify){ this.bind(); }
        this.bind(target);
        this.gl.enableVertexAttribArray(index);
        //if(modify){ this.unbind(); }
        this.unbind(target);
        return this;
      }
      disable(index = 0, target = 'default'){
        //if(modify){ this.bind(); }
        this.bind(target);
        this.gl.disableVertexAttribArray(index);
        //if(modify){ this.unbind(); }
        this.unbind(target);
        return this;
      }
      updateVBO(name, data, options = {}){
        TypeErrorCatcher.throw(name, 'string', 'updateVBO: name type must be string.');
        UndefinedErrorCatcher.throw(this.vbos[name], `updateVBO: vbo ${name} not found.`);
        //if(this.vbos[name] === undefined){ throw new Error('vbo not found'); return this; }
        this.vbos[name].update(data, options);
        return this;
      }
      updateIBO(name, data, options = {}){
        TypeErrorCatcher.throw(name, 'string', 'updateIBO: name type must be string.');
        UndefinedErrorCatcher.throw(this.ibos[name], `updateIBO: ibo ${name} not found.`);
        //if(this.ibos[name] === undefined){ throw new Error('ibo not found'); return this; }
        this.ibos[name].update(data, options);
        return this;
      }
      outputVBO(name, data, options = {}){
        TypeErrorCatcher.throw(name, 'string', 'outputVBO: name type must be string.');
        UndefinedErrorCatcher.throw(this.vbos[name], `outputVBO: vbo ${name} not found.`);
        //if(this.vbos[name] === undefined){ throw new Error('vbo not found'); return this; }
        this.vbos[name].output(data, options);
        return this;
      }
      outputIBO(name, data, options = {}){
        TypeErrorCatcher.throw(name, 'string', 'outputIBO: name type must be string.');
        UndefinedErrorCatcher.throw(this.ibos[name], `outputIBO: ibo ${name} not found.`);
        //if(this.ibos[name] === undefined){ throw new Error('ibo not found'); return this; }
        this.ibos[name].output(data, options);
        return this;
      }
      showVBO(name, options = {}){
        TypeErrorCatcher.throw(name, 'string', 'showVBO: name type must be string.');
        UndefinedErrorCatcher.throw(this.vbos[name], `showVBO: vbo ${name} not found.`);
        //if(this.vbos[name] === undefined){ throw new Error('vbo not found'); return null; }
        return this.vbos[name].show(options);
      }
      showIBO(name, options = {}){
        TypeErrorCatcher.throw(name, 'string', 'showIBO: name type must be string.');
        UndefinedErrorCatcher.throw(this.ibos[name], `showIBO: ibo ${name} not found.`);
        //if(this.ibos[name] === undefined){ throw new Error('ibo not found'); return null; }
        return this.ibos[name].show(options);
      }
      drawArrays(drawCall = 'triangles', options = {}){
        // size,offsetはあっちで言うところのcountとfirstです。countはインスタンスカウントです。
        // sizeに頂点数などを指定します。sizeが未指定の場合、頂点数（自身のカウント）が使われます。
        // 通常、sizeがいじられることは無いので、countってどっちだ！？とかなることは無いです。
        const {count = 0, offset = 0, size = this.count} = options;
        const drawCallEnum = glEnum(drawCall);
        if(count === 0){
          this.gl.drawArrays(drawCallEnum, offset, size);
        }else{
          this.gl.drawArraysInstanced(drawCallEnum, offset, size, count);
        }
        return this;
      }
      drawElements(drawCall = 'triangles', options = {}){
        // nameをなくす。currentVAO.iboで描画する。
        //if(this.ibos[name] === undefined){ console.log('ibo not found'); return this; }
        if(this.currentVAO === null){ throw new Error('drawElements: vao null'); return this; }
        //const ibo = this.ibos[name];
        const ibo = this.currentVAO.ibo;
        if(ibo === null){ throw new Error('drawElements: ibo null'); return this; }
        const {count = 0, offset = 0, size = ibo.length, type = ibo.type} = options;
        //const properDrawCall = VAOWrapper.parseDrawCall(this.gl, drawCall);
        // glEnum使いましょう
        const drawCallEnum = glEnum(drawCall);
        if(count === 0){
          this.gl.drawElements(drawCallEnum, size, type, offset);
        }else{
          this.gl.drawElementsInstanced(drawCallEnum, size, type, offset, count);
        }
        return this;
      }
      registTFO(name, bufferDescription = ''){
        const {gl} = this;
        TypeErrorCatcher.throw(name, 'string', 'registTFO: name type must be string.');
        // 文字列指定の場合は,で名前を区切る。半角スペースの長さは任意。左から順に連番。
        if(typeof(bufferDescription) === 'string'){
          const bufferNames = bufferDescription.split(',').map(s => s.trim()).filter(s => s.length > 0);
          this.registTFO(name, bufferNames);
          return this;
        }
        // もしくは、配列でvbo名を並べる。
        if(!Array.isArray(bufferDescription)){ return this; }
        const tfo = gl.createTransformFeedback();
        let tfoIndex = 0;
        gl.bindTransformFeedback(gl.TRANSFORM_FEEDBACK, tfo);
        for(let i=0; i<bufferDescription.length; i++){
          const vbo = this.vbos[bufferDescription[i]];
          if(vbo === undefined){ continue; }
          gl.bindBufferBase(gl.TRANSFORM_FEEDBACK_BUFFER, tfoIndex, vbo.buf);
          tfoIndex++;
        }
        gl.bindTransformFeedback(gl.TRANSFORM_FEEDBACK, null);
        this.tfos[name] = tfo;
        return this;
      }
      bindTFO(name){
        TypeErrorCatcher.throw(name, 'string', 'bindTFO: name type must be string.');
        UndefinedErrorCatcher.throw(this.tfos[name], `bindTFO: tfo ${name} not found.`);
        //if(this.tfos[name] === undefined){ console.log('tfo not found'); return this; }
        this.gl.bindTransformFeedback(this.gl.TRANSFORM_FEEDBACK, this.tfos[name]);
        return this;
      }
      unbindTFO(){
        this.gl.bindTransformFeedback(this.gl.TRANSFORM_FEEDBACK, null);
        return this;
      }
      static parse(vaoLayout = "", dict = {}){
        return parseDesignDescription(vaoLayout, this.VAO_DESIGN, {dict});
      }
      static create(gl, params = {}){
        // gl, count, layout, dictでも作れるようにしよう。
        if(typeof params === 'object'){
          return new this(gl, params);
        }
        if(typeof params === 'number'){
          const args = [...arguments];
          const count = args[1];
          const layout = (args[2] === undefined ? `` : args[2]);
          const dict = (args[3] === undefined ? {} : args[3]);
          if(layout === ``){
            console.error(`VAOWrapper create: no layout description.`);
            return null;
          }
          return new this(gl, {count, layout, dict});
        }
        console.error(`VAOWrapper create: invalid parameters.`);
        return null;
      }
      static scan(gl, options = {}){
        // iboName: 紐付けられているIBOがある場合、それの名前を指定する。デフォルトは'f'にしよう。混乱するので。
        // もし線とかで使いたいなら適宜'l'とかにして！ほぼ面で使うと思うよ！
        // showVAAState: VAAの状態を表示するオプション
        // scanOnly: showVAAStateと同時にtrueにすることで、VAAの状態を確認するだけの関数になる。
        const {
          iboName = 'f', showVAAState = false, scanOnly = false,
          showArrayBuffer = false, showIndexBuffer = false
        } = options;

        // 一応バージョンチェック
        const isWebGL1 = (gl.getParameter(gl.VERSION).match(/WebGL 1.0/) !== null);
        if(isWebGL1){
          console.error('WebGL1には対応していません。内容の取得のみできます。');
        }

        // そのタイミングでのVAAの状態からVAOWrapperを生成する
        // その都合上、そのときbindされているVAOが無い場合は良いが、ある場合は後で復元する
        // それも取得すれば大丈夫
        // 一応取得し、nullでない場合は最後にこれを戻す
        // WebGL1の場合この機能は使えないので、ここでnullして切ってしまおう。
        const curVAO = (isWebGL1 ? null : gl.getParameter(gl.VERTEX_ARRAY_BINDING));

        // 順に取得していく。まずスロット数の上限を取得（基本16）
        const vaaCount = gl.getParameter(gl.MAX_VERTEX_ATTRIBS);
        const vboData = {};
        const iboData = {};
        const vaaLayout = Array(vaaCount).fill(null); // 基本長さ16
        let properVAOcount = 0;
        for(let index = 0; index < vaaCount; index++){
          const buffer = gl.getVertexAttrib(index, gl.VERTEX_ATTRIB_ARRAY_BUFFER_BINDING);
          if(buffer === null){
            // バッファが無い場合はスルー。
            if(showVAAState){ console.log(`${index}: null`); }
            continue;
          }
          gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
          const bufferSize = gl.getBufferParameter(gl.ARRAY_BUFFER, gl.BUFFER_SIZE);
          const bufferUsage = gl.getBufferParameter(gl.ARRAY_BUFFER, gl.BUFFER_USAGE);
          gl.bindBuffer(gl.ARRAY_BUFFER, null);
          const size = gl.getVertexAttrib(index, gl.VERTEX_ATTRIB_ARRAY_SIZE);
          const type = gl.getVertexAttrib(index, gl.VERTEX_ATTRIB_ARRAY_TYPE);
          const normalized = gl.getVertexAttrib(index, gl.VERTEX_ATTRIB_ARRAY_NORMALIZED);
          const stride = gl.getVertexAttrib(index, gl.VERTEX_ATTRIB_ARRAY_STRIDE);
          const offset = gl.getVertexAttribOffset(index, gl.VERTEX_ATTRIB_ARRAY_POINTER);
          // WebGL1ではisIntegerは計算できない
          const isInteger = (isWebGL1 ? null : gl.getVertexAttrib(index, gl.VERTEX_ATTRIB_ARRAY_INTEGER));
          // WebGL1ではdivisorは拡張機能で取得する。
          const divisor = (function(){
            if(isWebGL1){
              // 拡張機能で取得
              const ext = gl.getExtension("ANGLE_instanced_arrays");
              if(ext === null) return null;
              return gl.getVertexAttrib(index, ext.VERTEX_ATTRIB_ARRAY_DIVISOR_ANGLE);
            }
            // WebGL2の場合は普通に取得
            return gl.getVertexAttrib(index, gl.VERTEX_ATTRIB_ARRAY_DIVISOR);
          })();
          const enabled = gl.getVertexAttrib(index, gl.VERTEX_ATTRIB_ARRAY_ENABLED);

          if(showArrayBuffer){
            const properArrayType = VAOWrapper.getAttributeArrayType(type);
            WBOWrapper.showBuffer(gl, buffer, gl.ARRAY_BUFFER, {arrayType:properArrayType});
          }

          const attributeTypeByteLength = VAOWrapper.getAttributeTypeByteLength(type);
          const arrayCount = bufferSize / (attributeTypeByteLength*size);
          // countを追加
          if(showVAAState){ console.log(`${index}: count:${arrayCount}, size:${size}, type:${type}, normalized:${normalized}, stride:${stride}, offset:${offset}, isInteger:${isInteger}, divisor:${divisor}, enabled:${enabled}`); }

          // vbo名はindex番号で暫定的に決める
          // なお構築に際してはenableなものしか採用しないとする（現状の仕様では頂点数が異なる場合は併用できない）
          if(enabled){
            vboData[`vbo_${index}`] = {data:buffer, usage:bufferUsage};
            vaaLayout[index] = {buffer:`vbo_${index}`, size, type, normalized, stride, offset, isInteger, divisor, enabled};
          }

          // インスタンスアトリビュートは無視。足りないのも無視。enabledでなければ無視。
          // あくまで「その状態での描画に寄与している内容をコピーする」ので。
          // enabledのものはすべて同じ...が想定されている。
          // まあ頂点数の異なるvboを併用して描画するのは異常な状況だろう。

          // webgl1ではdivisorは拡張機能ですが取れるようにしました
          // webgl1かつextが機能しない場合だけnullとなります。問題ないですね。
          if((divisor === null || divisor === 0) && enabled){ properVAOcount = arrayCount; }
        }
        if(showVAAState){ console.log(`vaoCount:${properVAOcount}`); }

        // 情報を格納していく。
        // binding buffer(wboかnull), type, size, normalize, stride, offset, isInteger, divisor, enabled
        // cf: https://www.fisce.net/webGL/article/article4-11/
        // countについてだが、まずバッファのバイト数とデータのtypeやsizeからスロットごとに割り出す。
        // そしてインスタンスアトリビュートを考慮し、それらの最大値を取る形。最大値ならとりあえず安全だと思われる。
        // もちろんバッファの存在しないスロットは無視する。

        // バッファが無い、IBOだけのVAOも存在するのでそれでも可能。何にもない場合は空っぽができるだけ。

        // 次にIBOのチェック。nullでなければコピーを作りバインドする形。名前のデフォルトは'f'でいいっすね。
        const curIBO = gl.getParameter(gl.ELEMENT_ARRAY_BUFFER_BINDING);
        if(curIBO !== null){
          // WebGLBufferからiboを作る場合、初期化の都合上、byteLengthパラメータが必須
          // これは取得できる。なにせこのときbindされているからな。
          iboData[iboName] = {
            data:curIBO, byteLength:gl.getBufferParameter(gl.ELEMENT_ARRAY_BUFFER, gl.BUFFER_SIZE)
          };

          if(showIndexBuffer){
            // iboの名前も出そうね。
            console.log(`iboName:${iboName}`);
            WBOWrapper.showBuffer(gl, curIBO, gl.ELEMENT_ARRAY_BUFFER, {arrayType:(properVAOcount <= 65536 ? Uint16Array : Uint32Array)});
            // 見せる過程でバッファをクリアしてしまうので、戻しておく。
            gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, curIBO);
          }
        }else{
          if(showIndexBuffer){ console.log(`no index buffer.`); }
        }

        if(scanOnly){
          // scanしたいだけの場合は、ここで離脱する。
          return null;
        }
        // WebGL1の場合もここで切る
        if(isWebGL1) return null;

        // 情報が揃ったのでVAOWrapperを生成する。その過程で、最初に紐付けられていたVAOはクリアされてしまう。
        // const vao = this.create(gl, {...})...
        const vao = this.create(gl, {count:properVAOcount, vbo:vboData, ibo:iboData, layout:vaaLayout});

        // なので、もしそれがあったのなら、最後に復元する。
        if(curVAO !== null){
          gl.bindVertexArray(curVAO);
        }
        return vao;
      }
      static showVAA(gl, options = {}){
        // 面倒な場合のための簡易版。showArrayBufferとshowIndexBufferのみ追加指定できる。glだけからVAAの状態をのぞき見できる。
        const {showArrayBuffer = false, showIndexBuffer = false} = options;
        this.scan(gl, {scanonly:true, showVAAState:true, showArrayBuffer, showIndexBuffer});
      }
      static getAttributeTypeByteLength(type){
        // アトリビュートタイプのバイト長を取得する。typeはenumもしくは文字列、いずれも可。
        // アトリビュートのtypeは10種類しかない。
        // BYTE, SHORT, UNSIGNED_BYTE, UNSIGNED_SHORT, FLOAT, HALF_FLOAT, INT, UNSIGNED_INT
        // 残り2つはマイナーなので省く。バイト長：1,2,1,2,4,2,4,4(,4,4).
        switch(glEnum(type)){
          case glEnum('byte'):
          case glEnum('unsigned_byte'):
            return 1;
          case glEnum('short'):
          case glEnum('unsigned_short'):
          case glEnum('half_float'):
            return 2;
          case glEnum('float'):
          case glEnum('int'):
          case glEnum('unsigned_int'):
            return 4;
        }
        // default.
        return 4;
      }
      static getAttributeArrayType(type){
        // attributeのtypeに応じた適切なarrayTypeを取得する
        switch(glEnum(type)){
          case glEnum('float'): return Float32Array;
          case glEnum('half_float'): return Float16Array;
          case glEnum('byte'): return Int8Array;
          case glEnum('unsigned_byte'): return Uint8Array;
          case glEnum('short'): return Int16Array;
          case glEnum('unsigned_short'): return Uint16Array;
          case glEnum('int'): return Int32Array;
          case glEnum('unsigned_int'): return Uint32Array;
        }
        // default.
        return Float32Array;
      }
    }

    // @bufferのname,あと@layoutのbufferについては文字列前提とし、パースはしない。
    // iboのパラメータにbyteLengthを追加。これはWebGLBufferのIBOから作る際にsetParamを実行するのに使う。
    // これがないとdrawElementsを実行する際に不具合が生じる。まあこっちで使うことはあんまないかもな...
    VAOWrapper.VAO_DESIGN = {
      layout:{
        buffer:{
          vbo:{
            type:'enum',
            keys:['name', 'data', 'usage', 'arrayType'],
            values:['v', [], 'static_draw', 'Float32Array']
          },
          ibo:{
            type:'enum',
            keys:['name', 'data', 'byteLength'],
            values:['f', [], 0]
          }
        },
        layout:{
          pointer:{
            type:'enum',
            keys:['index', 'buffer', 'size', 'type', 'normalized', 'stride', 'offset', 'isInteger'],
            values:[0, 'v', 3, 'float', false, 0, 0, false]
          },
          divisor:{
            type:'enum',
            keys:['index', 'divisor'],
            values:[0, 0]
          },
          enable:{
            type:'enum',
            keys:['index', 'enable'],
            values:[0, true]
          },
          ibo:{
            type:'enum',
            keys:['ibo'],
            values:['']
          }
        }
      }
    };

    class TextureWrapper{
      constructor(gl, target = '2d', formatType = 'rgba'){
        this.gl = gl;
        this.texture = gl.createTexture();
        this.target = glEnum(target);
        // この辺はもうこの時点でgl定数にするのもありかもしれない
        const {internalFormat, format, type} = TextureWrapper.formats[formatType];

        this.internalFormat = glEnum(internalFormat);
        this.format = glEnum(format);
        this.type = glEnum(type);

        this.width = 1;
        this.height = 1;
        this.depth = 1;
      }
      init(index = 0, params = {}){}
      bind(index = 0){
        this.gl.activeTexture(this.gl.TEXTURE0 + index);
        this.gl.bindTexture(this.target, this.texture);
        return this;
      }
      unbind(index = 0){
        // 自分のindexでしか使えないようにする
        this.gl.activeTexture(this.gl.TEXTURE0 + index);
        this.gl.bindTexture(this.target, null);
        return this;
      }
      generateMipmap(index = 0){
        this.bind(index);
        this.gl.generateMipmap(this.target);
      }
      store(callback, storeOption = {}){
        const {gl} = this;
        const {premul = true, alignment = 4} = storeOption;
        if(premul){
          gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
        }
        if(alignment !== 4){
          gl.pixelStorei(gl.UNPACK_ALIGNMENT, alignment);
        }
        callback();
        if(premul){
          gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
        }
        if(alignment !== 4){
          gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
        }
      }
      static createSampleScreen(txt, size){
        const offscreen = createOffscreen(size, size);
        const ctx = offscreen.getContext('2d');
        const gd = ctx.createLinearGradient(0, 0, 0, size);
        gd.addColorStop(0, 'black');
        gd.addColorStop(1, 'white');
        ctx.fillStyle = gd;
        ctx.fillRect(0, 0, size, size);
        ctx.fillStyle = 'white';
        ctx.font = `italic ${Math.round(size/4)}px georgia`;
        const ta = getTextAlign(ctx, txt, size/2, size/2);
        ctx.fillText(txt, ta.x, ta.y);
        ctx.globalCompositeOperation = 'soft-light';
        ctx.fillStyle = 'navy';
        ctx.fillRect(0,0,size,size);
        return offscreen;
      }
    }

    TextureWrapper.formats = {
      rgb: {internalFormat:'rgb', format:'rgb', type:'unsigned_byte'},
      rgb565: {internalFormat:'rgb', format:'rgb', type:'unsigned_short_5_6_5'},
      rgba: {internalFormat:'rgba', format:'rgba', type:'unsigned_byte'},
      rgba4444: {internalFormat:'rgba', format:'rgba', type:'unsigned_short_4_4_4_4'},
      rgba5551: {internalFormat:'rgba', format:'rgba', type:'unsigned_short_5_5_5_1'},
      luminance:{internalFormat:'luminance', format:'luminance', type:'unsigned_byte'},
      luminance_alpha:{internalFormat:'luminance_alpha', format:'luminance_alpha', type:'unsigned_byte'},
      alpha:{internalFormat:'alpha', format:'alpha', type:'unsigned_byte'},
      r8:{internalFormat:'r8', format:'red', type:'unsigned_byte'},
      rgba32f: {internalFormat:'rgba32f', format:'rgba', type:'float'},
      rgba16f: {internalFormat:'rgba16f', format:'rgba', type:'half_float'},
      r32f: {internalFormat:'r32f', format:'red', type:'float'},
      rgba8ui:{internalFormat:'rgba8ui', format:'rgba_integer', type:'unsigned_byte'},
      rgba8i:{internalFormat:'rgba8i', format:'rgba_integer', type:'byte'},
      rgba16ui:{internalFormat:'rgba16ui', format:'rgba_integer', type:'unsigned_short'},
      rgba16i:{internalFormat:'rgba16i', format:'rgba_integer', type:'short'},
      rgba32ui:{internalFormat:'rgba8ui', format:'rgba_integer', type:'unsigned_int'},
      rgba32i:{internalFormat:'rgba8i', format:'rgba_integer', type:'int'},
      r8ui:{internalFormat:'r8ui', format:'red_integer', type:'unsigned_byte'},
      r8i:{internalFormat:'r8i', format:'red_integer', type:'byte'},
      r16ui:{internalFormat:'r16ui', format:'red_integer', type:'unsigned_short'},
      r16i:{internalFormat:'r16i', format:'red_integer', type:'short'},
      r32ui:{internalFormat:'r32ui', format:'red_integer', type:'unsigned_int'},
      r32i:{internalFormat:'r32i', format:'red_integer', type:'int'},
      rg32ui:{internalFormat:'rg32ui', format:'rg_integer', type:'unsigned_int'},
      rg32i:{internalFormat:'rg32i', format:'rg_integer', type:'int'},
      rgb32ui:{internalFormat:'rgb32ui', format:'rgb_integer', type:'unsigned_int'},
      rgb32i:{internalFormat:'rgb32i', format:'rgb_integer', type:'int'},
      depth16:{internalFormat:'depth_component16', format:'depth_component', type:'unsigned_short'},
      depth24:{internalFormat:'depth_component24', format:'depth_component', type:'unsigned_int'},
      depth32: {internalFormat:'depth_component32f', format:'depth_component', type:'float'},
      depth_24_stencil_8:{internalFormat:'depth24_stencil8', format:'depth_stencil', type:'unsigned_int_24_8'},
      depth_32_stencil_8:{internalFormat:'depth32f_stencil8', format:'depth_stencil', type:'float_32_unsigned_int_24_8_rev'}
    };

    // 2Dはこれで。
    class Texture2DWrapper extends TextureWrapper{
      constructor(gl, formatType = 'rgba'){
        super(gl, '2d', formatType);
      }
      init(index = 0, params = {}){

        const {gl, target, texture} = this;
        gl.activeTexture(gl.TEXTURE0 + index);
        gl.bindTexture(target, texture);
        const {src = null, width = null, height = null, premul = true, alignment = 4} = params;

        const size = {width:1, height:1};
        // どっちかnullの場合はどっちもnullとみなす
        if(width === null || height === null){
          if(src !== null){
            if(src instanceof HTMLCanvasElement || src instanceof OffscreenCanvas){
              size.width = src.width;
              size.height = src.height;
            }else if(src instanceof HTMLVideoElement){
              size.width = src.videoWidth;
              size.height = src.videoHeight;
            }else{
              console.error('initTexture2D: cannot compute source size.');
            }
          }else{
            console.error('initTexture2D: nothing size data.');
          }
        }else{
          const w = Number(width);
          const h = Number(height);
          if(isNaN(w) || isNaN(h)){ console.error('initTexture2D: invalid size description.'); }
          else{
            size.width = w;
            size.height = h;
          }
        }
        this.width = size.width;
        this.height = size.height;

        const {internalFormat, format, type} = this;
        /*
        if(premul){
          gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
        }
        gl.texImage2D(gl.TEXTURE_2D, 0, internalFormat, this.width, this.height, 0, format, type, src);
        if(premul){
          gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
        }
        */
        this.store(() => {
          gl.texImage2D(gl.TEXTURE_2D, 0, internalFormat, this.width, this.height, 0, format, type, src);
        }, {premul, alignment});

        return this;
      }
      update(index = 0, src = null, params = {}){
        const {gl} = this;

        // texSubImage2D. ソースを当てはめるだけ。基本は。
        const {x = 0, y = 0, width = this.width, height = this.height, premul = true, alignment = 4} = params;
        this.bind(index);
        this.width = width;
        this.height = height;
/*
        if(premul){
         gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
        }
        gl.texSubImage2D(this.target, 0, x, y, width, height, this.format, this.type, src);
        if(premul){
         gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
        }
*/
        this.store(() => {
          gl.texSubImage2D(this.target, 0, x, y, width, height, this.format, this.type, src);
        }, {premul, alignment});

        return this;
      }
      static create(gl, formatType = 'rgba'){
        return new this(...arguments);
      }
      static createSample(gl, index = 0, params = {}){
        const {size = 256} = params;
        const offscreen = TextureWrapper.createSampleScreen('F', size);
        const tex = new this(gl);
        tex.init(index, {src:offscreen});
        return tex;
      }
    }

    class TextureCubeWrapper extends TextureWrapper{
      constructor(gl, formatType = 'rgba'){
        super(gl, 'cube', formatType);
      }
      init(index = 0, params = {}){

        const {gl} = this;
        gl.activeTexture(gl.TEXTURE0 + index);
        gl.bindTexture(this.target, this.texture);

        const {width = 1, height = 1} = params;
        this.width = width;
        this.height = height;

        const targetEnums = ['cube_px', 'cube_py', 'cube_pz', 'cube_nx', 'cube_ny', 'cube_nz'];
        const {internalFormat, format, type} = this;
        for(const e of targetEnums){
          gl.texImage2D(glEnum(e), 0, internalFormat, width, height, 0, format, type, null);
        }

        return this;
      }
      updateLayer(index = 0, src = null, layer = 'cube_px', params = {}){
        const {gl} = this;

        const targetLayer = glEnum(layer);
        const {x = 0, y = 0, width = this.width, height = this.height, premul = true, alignment = 4} = params;
        this.bind(index);
        /*
        if(premul){
          gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
        }
        this.gl.texSubImage2D(targetLayer, 0, x, y, width, height, this.format, this.type, src);
        if(premul){
          gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
        }
        */
        this.store(() => {
          gl.texSubImage2D(targetLayer, 0, x, y, width, height, this.format, this.type, src);
        }, {premul, alignment});

        return this;
      }
      static create(gl, formatType = 'rgba'){
        return new this(...arguments);
      }
      static createSample(gl, index = 0, params = {}){
        const {size = 256} = params;
        // F_PX, F_NX, F_PY, F_NY, F_PZ, F_NZ.
        const offscreens = {};
        const texts = {px:'F_PX', nx:'F_NX', py:'F_PY', ny:'F_NY', pz:'F_PZ', nz:'F_NZ'};
        for(const [key, value] of Object.entries(texts)){
          offscreens[key] = TextureWrapper.createSampleScreen(value, size);
        }
        const tex = new this(gl);
        tex.init(index, {width:size, height:size});
        for(const [key, value] of Object.entries(offscreens)){
          tex.updateLayer(index, value, key);
        }
        return tex;
      }
    }

    class Texture2DArrayWrapper extends TextureWrapper{
      constructor(gl, formatType = 'rgba'){
        super(gl, '2d_array', formatType);
      }
      init(index = 0, params = {}){
        const {gl} = this;
        gl.activeTexture(gl.TEXTURE0 + index);
        gl.bindTexture(this.target, this.texture);

        const {width = 1, height = 1, depth = 1} = params;
        this.width = width;
        this.height = height;
        this.depth = depth;

        const {internalFormat, format, type} = this;
        gl.texImage3D(gl.TEXTURE_2D_ARRAY, 0, this.internalFormat, width, height, depth, 0, this.format, this.type, null);

        return this;
      }
      updateLayer(index = 0, src = null, layer = 0, params = {}){
        const {gl} = this;

        const {x = 0, y = 0, width = this.width, height = this.height, depth = 1, premul = true, alignment = 4} = params;
        this.bind(index);
        /*
        if(premul){
          gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
        }
        gl.texSubImage3D(this.target, 0, x, y, layer, width, height, depth, this.format, this.type, src);
        if(premul){
          gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
        }
        */

        this.store(() => {
          gl.texSubImage3D(this.target, 0, x, y, layer, width, height, depth, this.format, this.type, src);
        }, {premul, alignment});

        return this;
      }
      static create(gl, formatType = 'rgba'){
        return new this(...arguments);
      }
      static createSample(gl, index = 0, params = {}){
        const {size = 256, count = 6} = params;
        // F_0, F_1, ...
        const offscreens = [];
        for(let i=0; i<count; i++){
          offscreens.push(TextureWrapper.createSampleScreen(`F_${i}`, size));
        }
        const tex = new this(gl);
        tex.init(index, {width:size, height:size, depth:count});
        for(let i=0; i<count; i++){
          tex.updateLayer(index, offscreens[i], i);
        }
        return tex;
      }
    }

    class Texture3DWrapper extends TextureWrapper{
      constructor(gl, formatType = 'rgba'){
        super(gl, '3d', formatType);
      }
      init(index = 0, params = {}){

        const {gl} = this;
        gl.activeTexture(gl.TEXTURE0 + index);
        gl.bindTexture(this.target, this.texture);

        const {width = 1, height = 1, depth = 1} = params;
        this.width = width;
        this.height = height;
        this.depth = depth;

        const {internalFormat, format, type} = this;
        gl.texImage3D(gl.TEXTURE_3D, 0, this.internalFormat, width, height, depth, 0, this.format, this.type, null);

        return this;
      }
      updateLayer(index = 0, src = null, layer = 0, params = {}){
        const {gl} = this;

        const {x = 0, y = 0, width = this.width, height = this.height, depth = 1, premul = true, alignment = 4} = params;
        this.bind(index);

        /*
        if(premul){
          gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
        }
        gl.texSubImage3D(this.target, 0, x, y, layer, width, height, depth, this.format, this.type, src);
        if(premul){
          gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
        }
        */

        this.store(() => {
          gl.texSubImage3D(this.target, 0, x, y, layer, width, height, depth, this.format, this.type, src);
        }, {premul, alignment});

        return this;
      }
      static create(gl, formatType = 'rgba'){
        return new this(...arguments);
      }
      static createSample(gl, index = 0, params = {}){
        const {size = 256, count = 6} = params;
        // F_0, F_1, ...
        const offscreens = [];
        for(let i=0; i<count; i++){
          offscreens.push(TextureWrapper.createSampleScreen(`F_${i}`, size));
        }
        const tex = new this(gl);
        tex.init(index, {width:size, height:size, depth:count});
        for(let i=0; i<count; i++){
          tex.updateLayer(index, offscreens[i], i);
        }
        return tex;
      }
    }

    // よく考えたら保持しなくていいパラメータを保持する必要ないわな。二重管理したところでメリットが無いなら無駄なだけ。
    // indexは保持しなくていいです。複数のスロットにセットする場合もあるからです。
    class SamplerWrapper{
      constructor(gl){
        this.gl = gl;
        this.sampler = gl.createSampler();
      }
      set filter(data){
        for(const [key, value] of Object.entries(data)){
          // 'linear', 'nearest', mipmap系4種とかそういうの
          if(key === 'min'){ this.gl.samplerParameteri(this.sampler, this.gl.TEXTURE_MIN_FILTER, glEnum(value)); }
          if(key === 'mag'){ this.gl.samplerParameteri(this.sampler, this.gl.TEXTURE_MAG_FILTER, glEnum(value)); }
        }
      }
      set wrap(data){
        for(const [key, value] of Object.entries(data)){
          // 'mirror','clamp','repeat'
          if(key === 's'){ this.gl.samplerParameteri(this.sampler, this.gl.TEXTURE_WRAP_S, glEnum(value)); }
          if(key === 't'){ this.gl.samplerParameteri(this.sampler, this.gl.TEXTURE_WRAP_T, glEnum(value)); }
          if(key === 'r'){ this.gl.samplerParameteri(this.sampler, this.gl.TEXTURE_WRAP_R, glEnum(value)); }
        }
      }
      set compare(data){
        for(const [key, value] of Object.entries(data)){
          // 通常はcompare_ref_to_textureとlequal.
          if(key === 'mode'){ this.gl.samplerParameteri(smp1, this.gl.TEXTURE_COMPARE_MODE, glEnum(value)); }
          if(key === 'func'){ this.gl.samplerParameteri(smp1, this.gl.TEXTURE_COMPARE_FUNC, glEnum(value)); }
        }
      }
      bind(index){
        this.gl.bindSampler(index, this.sampler);
        return this;
      }
      unbind(index){
        this.gl.bindSampler(index, null);
        return this;
      }
      static create(gl, params = {}){
        const newSampler = new this(gl);
        const {filter = {}, wrap = {}, compare = {}} = params;
        newSampler.filter = filter;
        newSampler.wrap = wrap;
        newSampler.compare = compare;
        return newSampler;
      }
    }

    class RenderbufferWrapper{
      constructor(gl){
        this.gl = gl;
        this.renderbuffer = gl.createRenderbuffer();
      }
      init(internalFormat, width=1, height=1){
        const {gl} = this;
        gl.bindRenderbuffer(gl.RENDERBUFFER, this.renderbuffer);
        gl.renderbufferStorage(gl.RENDERBUFFER, glEnum(internalFormat), width, height);
        gl.bindRenderbuffer(gl.RENDERBUFFER, null);
        return this;
      }
      static create(gl){
        return new this(gl);
      }
    }

    class FramebufferWrapper{
      constructor(gl){
        this.gl = gl;
        this.framebuffer = gl.createFramebuffer();
      }
      bind(){
        this.gl.bindFramebuffer(this.gl.FRAMEBUFFER, this.framebuffer);
        return this;
      }
      unbind(){
        this.gl.bindFramebuffer(this.gl.FRAMEBUFFER, null);
        return this;
      }
      attachRenderbuffer(rb, attachment = 'depth_attachment'){
        const {gl} = this;
        this.bind();
        gl.framebufferRenderbuffer(gl.FRAMEBUFFER, glEnum(attachment), gl.RENDERBUFFER, rb.renderbuffer);
        this.unbind();
        return this;
      }
      attachTexture(tex, target = '2d', attachment = 'color_attachment0'){
        // targetは'2d'とか'px'が入るっぽいです
        const {gl} = this;
        this.bind();
        gl.framebufferTexture2D(gl.FRAMEBUFFER, glEnum(attachment), glEnum(target), tex.texture, 0);
        this.unbind();
        return this;
      }
      attachTextureLayer(tex, layer = 0, attachment = 'color_attachment0'){
        // targetの代わりにlayerです。2D_ARRAYとかだと番号が入るのでしょうか。分からんね。
        const {gl} = this;
        this.bind();
        gl.framebufferTextureLayer(gl.FRAMEBUFFER, glEnum(attachment), tex.texture, 0, layer);
        this.unbind();
        return this;
      }
      readPixels(x=0, y=0, w=1, h=1, pixels=[], formats = {}){
        // カラーアタッチメントの0番しか認めない。これが前提。デプスは無理だし、MRTも機能するのは0だけ。

        // x,y,w,hで範囲を決める
        // pixelsは配列の長さ、配列、もしくはダイレクトに型付配列。
        // そこにぶち込む処理をここではやる。その結果を返す。typeとformatはformatsで指定する。format:'rgba',type:'unsigned_byte'デフォルト。
        // なお'float'で運用するにはext必須。
        // 戻り値がpixelsなので2回目以降はこれをそのまま使うことになる。
        // 最初から用意してあるのであれば戻り値は要らず、その都度書き換えられるだけである。数や配列の場合はデータの再利用はできない。
        const {gl} = this;
        // format一覧。
        // alpha, rgb, rgba,
        // red, rg, red_integer, rg_integer, rgb_integer, rgba_integer.
        const {format = 'rgba', type = 'unsigned_byte'} = formats;

        if(typeof(pixels) === 'number'){
          // 数の場合はその長さの配列で。
          return this.readPixels(x, y, w, h, Array(pixels), formats);
        }

        if(Array.isArray(pixels)){
          switch(type){
            case 'float':
              return this.readPixels(x, y, w, h, new Float32Array(pixels), formats);
            case 'unsigned_byte':
              return this.readPixels(x, y, w, h, new Uint8Array(pixels), formats);
            case 'unsigned_short':
            case 'unsigned_short_5_6_5':
            case 'unsigned_short_4_4_4_4':
            case 'unsigned_short_5_5_5_1':
              return this.readPixels(x, y, w, h, new Uint16Array(pixels), formats);
            case 'byte':
              return this.readPixels(x, y, w, h, new Int8Array(pixels), formats);
            case 'int':
              return this.readPixels(x, y, w, h, new Int32Array(pixels), formats);
            case 'half_float':
              return this.readPixels(x, y, w, h, new Float16Array(pixels), formats);
            case 'unsigned_int':
            case 'unsigned_int_10f_11f_11f_rev':
            case 'unsigned_int_5_9_9_9_rev':
              return this.readPixels(x, y, w, h, new Uint32Array(pixels), formats);
          }
          console.error('readPixels: invalid type.');
          return pixels;
        }

        this.bind();
        gl.readPixels(x, y, w, h, glEnum(format), glEnum(type), pixels);
        this.unbind();
        return pixels;
      }
      static create(gl){
        return new this(gl);
      }
    }

    // glConstants
    utils.glEnum = glEnum;
    utils.glTypedArray = glTypedArray;

    // uniform/program wrapper
    utils.UniformWrapper = UniformWrapper;
    utils.ProgramWrapper = ProgramWrapper;

    // WebglBuffer wrapper & VAO
    utils.WBOWrapper = WBOWrapper;
    utils.VBOWrapper = VBOWrapper;
    utils.IBOWrapper = IBOWrapper;
    utils.UBOWrapper = UBOWrapper;
    utils.VAOWrapper = VAOWrapper;

    // texture.
    utils.Texture2DWrapper = Texture2DWrapper;
    utils.TextureCubeWrapper = TextureCubeWrapper;
    utils.Texture2DArrayWrapper = Texture2DArrayWrapper;
    utils.Texture3DWrapper = Texture3DWrapper;
    utils.SamplerWrapper = SamplerWrapper;
    utils.RenderbufferWrapper = RenderbufferWrapper;
    utils.FramebufferWrapper = FramebufferWrapper;

    return utils;
  })();

// ------------------------------------------------------------------------------------------- //

  // ジオメトリ関連の道具箱
  const foxGeometryTools = (function(){
    const geometryTools = {};
    const {parseDesignDescription, createProcess} = foxParse;
    const {Vecta, Quarternion, MT3, MT4} = fox3Dtools;
    const {coulour, coulour3, coulour_255, coulour3_255} = foxColor;
    const {VAOWrapper} = webglUtils;

    const {unionFind, saveText} = foxUtils;
    const {clamp} = foxMathTools;

    const {triangulate} = foxTess;

    // これだけ。とりあえず...
    class Attribute{
      constructor(type, value){
        this.type = type;
        this.value = null;
        this.init();
        if(value !== undefined){
          this.setValue(value);
        }
      }
      init(){
        this.value = Attribute.getInitialAttributeValue(this.type);
      }
      setValue(value){
        Attribute.setAttributeValue(this, value);
      }
      getValue(){
        return this.value;
      }
      static create(){
        return new this(...arguments);
      }
      static getInitialAttributeValue(type){
        switch(type){
          case 'number':
            return 0;
          case 'vector':
            return Vecta.create();
          case 'quarternion':
            return Quarternion.create();
          case 'matrix3':
            return MT3.create();
          case 'matrix4':
            return MT4.create();
          case 'array':
            return [];
          case 'color3':
            return [1,1,1];
          case 'color4':
            return [1,1,1,1];
          case 'color3_255':
            return [255,255,255];
          case 'color4_255':
            return [255,255,255,255];
          case 'string':
            return '';
          case 'variant':
            return null;
          case 'boolean':
            return false;
        }
        console.error(`getInitialAttributeValue/${type}: invalid type.`);
        return null;
      }
      static setAttributeValue(attribute, v){
        // 横着
        switch(attribute.type){
          case 'number':
            // Number化して代入
            attribute.value = Number(v);
            return;
          case 'boolean':
            // Boolean化して代入
            attribute.value = Boolean(v);
          case 'array':
            // vは配列とする。vの長さに合わせる。
            for(let i=0; i<v.length; i++){
              attribute.value[i] = v[i];
            }
            return;
          case 'vector':
          case 'quarternion':
          case 'matrix3':
          case 'matrix4':
            attribute.value.set(v);
            return;
          case 'color3':
            attribute.value = coulour3(v);
            return;
          case 'color4':
            attribute.value = coulour(v);
            return;
          case 'color3_255':
            attribute.value = coulour3_255(v);
            return;
          case 'color4_255':
            attribute.value = coulour_255(v);
            return;
          case 'string':
            attribute.value = v.toString();
            return;
          case 'variant':
            // 直接代入
            attribute.value = v;
            return;
        }
        console.error(`setAttributeValue/${attribute.type}, ${v}: invalid specification.`);
      }
      static convertToArray(attribute){
        const {type, value} = attribute;
        // stringとvariantは配列にできない
        switch(type){
          case 'number':
            return [value];
          case 'boolean':
            // 0/1で返す
            return [(value ? 1 : 0)];
          case 'vector':
          case 'quarternion':
          case 'matrix3':
          case 'matrix4':
            return value.array();
          case 'array':
          case 'color3':
          case 'color4':
          case 'color3_255':
          case 'color4_255':
            return value;
          case 'string':
          case 'variant':
            console.error(`convertToArray/${type}: string/variant cannot use to create vao.`);
            return null;
        }
        console.error(`convertToArray/${type}: invalid type.`);
        return null;
      }
      static getLerpedArray(array0, array1, ratio=0){
        const newArray = Array(Math.min(array0.length, array1.length));
        for(let i=0; i<newArray.length; i++){
          newArray[i] = (1-ratio)*array0[i] + ratio*array1[i];
        }
        return newArray;
      }
      static getLerpedAttributeValue(attr0, attr1, ratio = 0){
        // 出すのは値のみとしよう。
        if(attr0.type !== attr1.type){ return null; }
        const {type} = attr0;
        const v0 = attr0.value;
        const v1 = attr1.value;
        switch(type){
          case 'number':
            return (1-ratio)*v0 + ratio*v1;
          case 'vector':
            return v0.lerp(v1, ratio, true);
          case 'quarternion':
            return v0.slerp(v1, ratio, true);
          case 'matrix3':
          case 'matrix4':
            return v0.lerp(v1, ratio, true);
          case 'array':
            // 短い方に合わせる
            const newArray = Attribute.getLerpedArray(v0, v1, ratio);
            return newArray;
          case 'color3':
          case 'color4':
            const newArrayForColor = Attribute.getLerpedArray(v0, v1, ratio);
            for(let i=0; i<newArrayForColor.length; i++){
              newArrayForColor[i] = Math.min(1, Math.max(newArrayForColor[i], 0));
            }
            return newArrayForColor;
          case 'color3_255':
          case 'color4_255':
            const newArrayForColor255 = Attribute.getLerpedArray(v0, v1, ratio);
            for(let i=0; i<newArrayForColor255.length; i++){
              newArrayForColor255[i] = Math.min(255, Math.max(newArrayForColor255[i], 0));
              newArrayForColor255[i] = Math.round(newArrayForColor255[i]);
            }
            return newArrayForColor255;
          case 'boolean':
          case 'string':
          case 'variant':
            // 補間できない場合
            return v0;
        }
        return null;
      }
    }

    class Vertex{
      constructor(params = {}){
        this.attrs = {};
        const {index = 0, types = {}} = params;
        this.index = index;
        for(const [name, type] of Object.entries(types)){
          this.addAttribute(name, type);
        }
      }
      setIndex(i){
        // indexをセットする関数。
        this.index = i;
        return this;
      }
      addAttribute(name, type){
        // すでに存在する場合は上書きされて元の値は破棄される
        this.attrs[name] = Attribute.create(type);
        return this;
      }
      removeAttribute(name){
        delete this.attrs[name];
        return this;
      }
      setValue(name, value){
        if(this.attrs[name] === undefined){ console.error(`setValue: no ${name} attribute.`); return this; }
        this.attrs[name].setValue(value);
        return this;
      }
      getValue(name){
        if(this.attrs[name] === undefined){ console.error(`getValue: no ${name} attribute.`); return; }
        return this.attrs[name].getValue();
      }
      setValues(values = {}){
        for(const [name, value] of Object.entries(values)){
          this.attrs[name].setValue(value);
        }
        return this;
      }
      set p(value){
        if(this.attrs.p === undefined){ console.error(`setter: attribute p not found.`); return; }
        this.setValue('p', value);
      }
      set n(value){
        if(this.attrs.n === undefined){ console.error(`setter: attribute n not found.`); return; }
        this.setValue('n', value);
      }
      set uv(value){
        if(this.attrs.uv === undefined){ console.error(`setter: attribute uv not found.`); return; }
        this.setValue('uv', value);
      }
      set vc(value){
        if(this.attrs.vc === undefined){ console.error(`setter: attribute vc not found.`); return; }
        this.setValue('vc', value);
      }
      get p(){
        if(this.attrs.p === undefined){ console.error(`getter: attribute p not found.`); return; }
        return this.getValue('p');
      }
      get n(){
        if(this.attrs.n === undefined){ console.error(`getter: attribute n not found.`); return; }
        return this.getValue('n');
      }
      get uv(){
        if(this.attrs.uv === undefined){ console.error(`getter: attribute uv not found.`); return; }
        return this.getValue('uv');
      }
      get vc(){
        if(this.attrs.vc === undefined){ console.error(`getter: attribute vc not found.`); return; }
        return this.getValue('vc');
      }
      set a(values){
        // 汎用設定関数。たとえばv.a={p:[0,0,0],n:[0,0,1],...}でおわり。
        for(const [name, attribute] of Object.entries(values)){
          this.setValue(name, attribute);
        }
      }
      get a(){
        // 内容的にはsetの逆に当たる。たとえば{p:[0,0,0],n:[0,0,1],...}が返る。
        // なおset aとget aを組み合わせるとアトリビュートのコピー処理が一瞬で終わる。
        const attributes = {};
        for(const name of Object.keys(this.attrs)){ attributes[name] = this.getValue(name); }
        return attributes;
      }
      static create(params = {}){
        return new this(params);
      }
      static getLerpedVertexValues(v0, v1, ratio=0){
        // 値だけ出すか。
        const values = {};
        for(const [name0, attr0] of Object.entries(v0.attrs)){
          for(const [name1, attr1] of Object.entries(v1.attrs)){
            if(name0 !== name1 || attr0.type !== attr1.type){ continue; }
            const lerpedValue = Attribute.getLerpedAttributeValue(attr0, attr1, ratio);
            values[name0] = lerpedValue;
          }
        }
        // アトリビュートセットはすでに用意されているんで、これぶち込むだけ。セッターで。
        return values;
      }
    }

    class Geometry{
      constructor(params = {}){
        const {count = 0, types = {}} = params;
        this.count = count;
        this.vertices = [];
        for(let i=0; i<count; i++){
          this.vertices.push(Vertex.create({index:i, types:types}));
        }
        this.ibos = {};
        // typesを保持させる。addやremoveの際に増減させる。単なる文字列のリスト。
        this.types = {};
        for(const [name, type] of Object.entries(types)){
          this.types[name] = type;
        }
        // vao生成デスクリプタの履歴機能は廃止
      }
      init(){
        // verticesはすっからかんになるがtypesは残る
        // iboは全て空っぽになるが名前は残る
        this.count = 0;
        this.vertices.length = 0;
        for(const ibo of Object.values(this.ibos)){
          ibo.length = 0;
        }
        // 以下、3D.
      }
      copy(){
        // ああなるほど。
        // だからGeometry -> new Geometry, Geometry3D -> new Geometry3D, GeometryBuilder -> new GeometryBuilder
        // そういうことですね。
        const g = new this.constructor({count:this.count, types:this.types});
        // this.typesでアトリビュートの名前を取ろう
        const attributeNames = Object.keys(this.types);

        // modifyでいいじゃん。一行で終わる。
        g.modify((v) => { v.a = this.vertices[v.index].a; });

        for(const [iboName, ibo] of Object.entries(this.ibos)){
          g.ibos[iboName] = [];
          for(let k=0; k<ibo.length; k++){
            const fragment = [];
            for(let i=0; i<ibo[k].length; i++){
              fragment.push(ibo[k][i]);
            }
            g.ibos[iboName].push(fragment);
          }
        }

        return g;
      }
      subCopy(attribute = null, value = true){
        // attributeがvalueのものだけ抜き出してGeometryを作り、それを返す関数。
        if(attribute === null){ return this.copy(); }
        if(typeof(attribute) !== 'string'){
          console.error('subCopy: invalid attribute.'); return null;
        }
        if(!this.a.includes(attribute)){
          console.error(`subCopy: this geometry has no attribute ${attribute}.`); return null;
        }

        // ここから先はこのattributeをgeomが持っていると仮定する。
        const subVertices = this.v.filter((v) => v.getValue(attribute) === value);
        const geom = new this.constructor({count:subVertices.length, types:this.types});

        // geomのverticesにsubVerticesの内容をぶち込んでいくが、indexも同時にコピーする。
        // IBOについても、自身のIBOでsubVerticesに出てくるものだけで構成されているものをfilterで取り揃える。
        // 最後にresetIndicesで帳尻合わせをする
        geom.modify((v) => {
          const targetVertex = subVertices[v.index];
          v.setIndex(targetVertex.index);
          // コピーが一瞬なんだが...こわ...
          v.a = targetVertex.a;
        });
        for(const [iboName, ibo] of Object.entries(this.ibos)){
          const subIBO = ibo.filter(fragment => fragment.every((index) => this.v[index].getValue(attribute) === value));
          geom.addIBO(iboName, subIBO);
        }
        geom.resetIndices();
        return geom;
      }
      addAttribute(name, type){
        for(const v of this.vertices){ v.addAttribute(name, type); }
        // typeのリストに加える
        this.types[name] = type;
        return this;
      }
      removeAttribute(name){
        if(arguments.length > 1){
          const args = [...arguments];
          for(const eachName of args){ this.removeAttribute(eachName); }
          return this;
        }
        for(const v of this.vertices){ v.removeAttribute(name); }
        // typeのリストから排除する
        delete this.types[name];
        return this;
      }
      setValue(index, name, value){
        if(!Object.keys(this.types).includes(name)){
          console.error(`setValue: no ${name} attribute.`);
        }
        // おそらくほぼ使われないかな...modifyが有能すぎて。
        this.vertices[index].setValue(name, value);
        return this;
      }
      setUniformValue(name, value){
        // すべての頂点に同じ値を設定する。要するに頂点グループのようなものか。
        // 法線マージの際のグルーピングが主な用途だが、色んな事に使えるだろう。
        if(!Object.keys(this.types).includes(name)){
          console.error(`setUniformValue: no ${name} attribute.`);
        }
        for(const v of this.vertices){
          v.setValue(name, value);
        }
        return this;
      }
      setValues(index, values = {}){
        this.vertices[index].setValues(values);
        return this;
      }
      modify(modifyFunction = (v) => {}){
        // まとめて
        for(const v of this.vertices){
          modifyFunction(v);
        }
        return this;
      }
      modifyIndexed(index, modifyFunction = (v) => {}){
        // 個別
        modifyFunction(this.vertices[index]);
        return this;
      }
      addVertex(attrs = {}){
        // 頂点の追加。そのときのアトリビュートの一覧で自動的に初期化される。
        const newVertex = Vertex.create({index:this.count, types:this.types});
        // attrsの設定が無ければ何にも設定されない。あればその内容で初期化できる。
        newVertex.a = attrs;
        this.vertices.push(newVertex);
        // countを増やす。
        this.count++;
        return this;
      }
      addIBO(name, ibo = []){
        // iboはダイレクトアタッチでいいと思う。配列をはめる。
        // もしかしたらフォーマットとしてすべての成分は同じ長さの配列、というのがあるので、それをチェックするかもしれない。
        // もっというと2と3以外ありえないので、2か3でなければエラーを出すかも。
        // 例外的に名前だけ指定して空配列を作る使い方もありとする。だから「add」IBOである。
        this.ibos[name] = ibo;
        return this;
      }
      removeIBO(name){
        if(arguments.length > 1){
          const args = [...arguments];
          for(const eachName of args){ this.removeIBO(eachName); }
          return this;
        }
        // IBOを無くす処理。compositeで使いそう。
        delete this.ibos[name];
        return this;
      }
      renameIBO(oldName, newName){
        // IBOの改名処理。何に使うかは知らない。
        if(oldName === newName){ return this; }
        if(this.ibos[oldName] === undefined){ console.error('renameIBO: ibo not found.'); return this; }
        const ibo = this.ibos[oldName];
        const newIBO = [];
        for(let i=0; i<ibo.length; i++){
          newIBO.push(ibo[i].slice());
        }
        this.addIBO(newName, newIBO);
        this.removeIBO(oldName);
        return this;
      }
      get v(){
        // 単純にthis.verticesを返すだけ。ありそうでなかったので追加しておく。
        return this.vertices;
      }
      get a(){
        // this.typesにObject.keysをかました結果が返る。たとえば['p','n','uv','grid']とかそういうの。
        // 場合によっては便利かも？
        return Object.keys(this.types);
      }
      set f(data = []){
        // fとl限定でセッターを用意する
        // 3区切りで放り込む形
        // dataが配列の配列のような形であっても機能するよう、限界フラットを取る。
        const flattened = data.flat(Infinity);
        this.ibos.f = [];
        for(let i=0; i<flattened.length/3; i++){
          this.ibos.f.push(flattened.slice(3*i, 3*(i+1)));
        }
      }
      set l(data = []){
        // fとl限定でセッターを用意する
        // 2区切りで放り込む形
        // こちらもaddIBOと同じく配列の配列でもOKにしよう
        const flattened = data.flat(Infinity);
        this.ibos.l = [];
        for(let i=0; i<flattened.length/2; i++){
          this.ibos.l.push(flattened.slice(2*i, 2*(i+1)));
        }
      }
      get f(){
        // fとl限定でゲッターを用意する
        return this.ibos.f;
      }
      get l(){
        // fとl限定でゲッターを用意する
        return this.ibos.l;
      }
      resetIndices(){
        // indexをリセットする。verticesの並びをsortしてindexMapを作りIBOに設定する。
        // 手順としてはthis.verticesをindex順にsortして通し番号でindexMapを作ってIBOに適用して終わり。
        // 具体的には頂点を排除して欠番が出た場合に生じるIBOの不整合を是正するのに使う。
        const indexMap = Array(this.count).fill(0);
        this.vertices.sort((v0,v1) => v0.index - v1.index);
        for(let i=0; i<this.vertices.length; i++){ indexMap[this.vertices[i].index] = i; }
        // index修正
        for(let i=0; i<this.vertices.length; i++){ this.vertices[i].index = i; }
        // ibo修正
        for(const ibo of Object.values(this.ibos)){
          for(const fragment of ibo){
            for(let k=0; k<fragment.length; k++){
              fragment[k] = indexMap[fragment[k]];
            }
          }
        }
        // count修正
        this.count = this.vertices.length;
        return this;
      }
      convertAttributesToArray(name, size){
        // 3Dでない場合は普通に配列化して並べるだけ。3Dの方はちょっと変える。
        // なお現行の仕様では2Dでジオメトリを扱う場合でも3Dとみなして扱う必要があるんですが、
        // transformに2Dも3Dもないし、描画に使うのであればどっちでもいいでしょ。
        // 現行の仕様なら出力時にvec2もvec3も自由に選べるので全く問題ない。
        const data = [];
        for(let i=0; i<this.vertices.length; i++){
          const attr = this.vertices[i].attrs[name];
          const array = Attribute.convertToArray(attr);
          for(let k=0; k<size; k++){
            data.push(array[k]);
          }
        }
        return data;
      }
      createVAO(gl, buffer = ``, layout = ``){
        // @bufferは省略可能にする。
        const properBufferDescription = (buffer.match(/@buffer/) === null ? `@buffer\n`.concat(buffer) : buffer);

        const result = parseDesignDescription(properBufferDescription, Geometry.GEOMETRY_BUFFER_DESIGN);
        const {vbo = null, ibo = null} = result.buffer;
        const vbos = {};
        const ibos = {};
        if(vbo !== null){
          for(const data of vbo.content){
            const {name, size, type, usage} = data;
            // 通常と3Dで分岐処理
            const geometryData = this.convertAttributesToArray(name, size);
            const arrayType = VAOWrapper.getAttributeArrayType(type);
            vbos[name] = {data:geometryData, usage, arrayType};
          }
        }
        if(ibo !== null){
          for(const data of ibo.content){
            // flatして一本にする
            ibos[data.name] = {data:this.ibos[data.name].flat()};
          }
        }
        // これでそろったので...
        const vao = VAOWrapper.create(gl, {count:this.count, vbo:vbos, ibo:ibos});
        // 判定にはlayoutDescription（加工前）を使う。
        if(layout.length > 0){
          // @layoutは省略可能にする
          const properLayoutDescription = (layout.match(/@layout/) === null ? `@layout\n`.concat(layout) : layout);
          vao.setVAOLayout(properLayoutDescription);
        }
        // 終わったらしいです。運用テストしよう。
        return vao;
      }
      composite(geom){
        if(arguments.length > 1){
          const args = [...arguments];
          for(let i=0; i<args.length; i++){
            this.composite(args[i]);
          }
          return this;
        }
        // まず、geom.countが0の場合はいきなり終了する。
        if(geom.count === 0){
          return this;
        }
        // 始めよう。
        // Geometryサイドではくっつけるところまでやる。3Dの方でgeomのtransformMatrixを付け加えられた頂点と法線に適用する。
        // 先に不要な頂点とiboをカットする
        // uvとかあっても使わなければ蓄積していくだけですね。要らないならユーザーサイドで自由に消せるので問題ない。自由、自由、自由。
        // iboの比較処理は0番が取得できない場合はOKとする。長さ0の場合という意味。
        const removeAttributes = [];
        const removeIBOs = [];
        const {types, ibos} = geom;
        for(const [name, type] of Object.entries(this.types)){
          if(!Object.keys(types).includes(name)){ removeAttributes.push(name); continue; }
          // この時点でgeomに同じ名前のアトリビュートがあることが保証される。
          // typeが違う場合、compositeできないので破棄する。
          if(type !== types[name]){ removeAttributes.push(name); continue; }
        }
        this.removeAttribute(...removeAttributes);
        for(const [name, ibo] of Object.entries(this.ibos)){
          if(!Object.keys(ibos).includes(name)){ removeIBOs.push(name); continue; }
          // この時点でgeomに同じ名前のiboがあることが保証されている。
          // 基本的には0番を見て比較するが、両者のうち少なくとも一方が長さ0の場合に限り、おとがめなしとする。
          if(ibo.length === 0 || ibos[name].length === 0){ continue; }
          // いずれも0番が取得できるのであれば、その長さが違う場合は、削除対象とする。
          if(ibo[0].length !== ibos[name][0].length){ removeIBOs.push(name); continue; }
        }
        this.removeIBO(...removeIBOs);
        // カットが終わったらくっつけていく。なお対象のgeomはびくともしないので問題ない。
        // 出現するアトリビュートも既にあるものしかないんで、単純にこっちのtypesで初期化して、setして、おわり。
        // 最後にindexいじって終了。
        // iboもくっつけてthis.countを足すだけ。
        // 仕上げでthis.countにgeom.countを足す。

        // 頂点の増設。typesは修正済み。
        for(let i=0; i<geom.count; i++){
          const v = geom.vertices[i];
          const newVertex = new Vertex({index:i+this.count, types:this.types});
          for(const name of Object.keys(this.types)){
            newVertex.setValue(name, v.getValue(name));
          }
          this.vertices.push(newVertex);
        }
        // iboの増設。同じものしか出てこないように修正済み。向こうしか持ってないものは無視される。こっちしか持ってないものも然り。
        // 例外的に、いずれかが長さ0の場合は許容される。
        // たとえば？
        // あらかじめ名前を変えておいて、ibo違いであっちが描画されたりこっちが描画されたりするようにする...くらいしか思いつかんな。
        // つまりgeomにf1とかいうiboがあったとして、直前にaddIBO('f1')しておくと、geomのiboがそのままセパレートでくっつくわけ。
        // こっちはfで引き続き持っておくと、fを使った場合こっちだけ描画され、f1を使った場合geomだけ描画される。何に使うかは知らない。
        // もちろんユーザーが何もしなければf1は付与されず、何も起きない。それはユーザーに委ねるべきだろう。
        for(const [name, ibo] of Object.entries(this.ibos)){
          const otherIBO = geom.ibos[name];
          for(let k=0; k<otherIBO.length; k++){
            ibo.push(otherIBO[k].map((i) => i+this.count));
          }
        }

        // countの更新
        this.count += geom.count;
        // ここまで。ここから先は3Dの追加処理。
        return this;
      }
      static create(params = {}){
        // 数を入れると数をcountとするプレーンなジオメトリが生成される
        // 3Dなら3Dが生成される
        if(typeof(params) === 'number'){
          return new this({count:params});
        }
        return new this(params);
      }
      static build(layout = ``, dict = {}){
        // 簡易生成。3Dの場合、pとnはベクトルで用意される。
        // @build <attribute> <ibo> という形で指定する
        // attribute: name, data, size, type
        // ibo: name, data, size
        // @buildは省略可能にしよう。
        const properLayout = (layout.match(/@build/) === null ? `@build\n`.concat(layout) : layout);
        const result = parseDesignDescription(properLayout, Geometry.GEOMETRY_BUILD_DESIGN, {dict});
        const {attribute = null, ibo = null} = result.build;
        const counts = {};
        const types = {};
        const sources = {};
        const sizes = {};
        // atttibuteがnullの場合、countすら作れないので、nullを返す。
        if(attribute === null){ console.error('build: no attribute.'); return null; }
        for(const attr of attribute.content){
          const {name, data, size, type} = attr;
          // number,string,variantでもエラーを出さないこととするが、0番だけ使う。
          counts[name] = Math.ceil(data.length/size);
          sources[name] = data;
          sizes[name] = size;
          types[name] = type;
          if(this.is3D){
            // is3Dでp,nの場合はvectorがdefaultになる。
            if(name === 'p' || name === 'n'){ types[name] = 'vector'; }
          }
        }
        const attributeNames = Object.keys(counts);
        const count = Math.max(...Object.values(counts));
        const geom = new this({count, types});
        // データをはめていく。
        for(let i=0; i<count; i++){
          for(const name of attributeNames){
            const value = sources[name].slice(i*sizes[name], (i+1)*sizes[name]);
            // 足りない部分は0埋め。
            if(value.length < sizes[name]){
              for(let k=0; k<sizes[name]-value.length; k++){ value.push(0); }
            }
            const type = types[name];
            // number,boolean,string,variantはsizeによらず0番のみ使用
            if(type === 'number' || type === 'boolean' || type === 'string' || type === 'variant'){
              geom.setValue(i, name, value[0]);
            }else{
              geom.setValue(i, name, value);
            }
          }
        }
        // あとはiboか。
        if(ibo !== null){
          for(const iboData of ibo.content){
            const {name, data, size} = iboData;
            // dataをsize個ずつ取って配列にする
            const source = [];
            const dataCount = Math.ceil(data.length/size);
            for(let i=0; i<dataCount; i++){
              const fragment = data.slice(i*size, (i+1)*size);
              if(fragment.length < size){
                for(let k=0; k<size-fragment.length; k++){ fragment.push(0); }
              }
              source.push(fragment);
            }
            geom.addIBO(name, source);
          }
        }
        // 一応できました
        return geom;
      }
    }
    Geometry.is3D = false;

    // 法線は用意はするが、もちろん使わないこともできる。
    // だってcreateVAOで指定しなきゃいいだけだからね。
    // pとnが前提のいくつかのメソッドを追加していく形になると思います。
    // modelはscale,rotation,translationでローカル限定で、いじっていく形で、applyTransformでinitしつつpとnをいじる形でいいです。
    // 生成するための座標軸が動いていくイメージ。
    // fも固定で追加しておく。普通に上書きしてOK. もうiboは配列上書きで。それしかできんし。
    class Geometry3D extends Geometry{
      constructor(params = {}){
        super(params);
        this.addAttribute('p', 'vector');
        this.addAttribute('n', 'vector');
        this.ibos.f = [];
        this.transformMatrix = MT4.create();
        this.transformHistory = [];
      }
      showPositions(){
        this.modify((v) => { v.p.show(true); });
        return this;
      }
      showNormals(){
        this.modify((v) => { v.n.show(true); });
        return this;
      }
      init(){
        // 上記の処理に加え、transformもリセットし、historyもクリアする。
        super.init();
        this.initTransform();
        this.transformHistory.length = 0;
      }
      initTransform(){
        this.transformMatrix.init();
        return this;
      }
      getTransform(){
        return this.transformMatrix;
      }
      applyTransform(){
        // initFlagは今のところ必要性を感じないので見送り。
        // 法線行列をmodify内部で作ると負荷が凄いので、外で作ります。当然。
        const normalMatrix = MT3.create(this.transformMatrix.getInverseTranspose3x3());
        this.modify((v) => {
          // vのp,nはゲッターで取れるのでこれでいいはず
          this.transformMatrix.applyP(v.p);
          normalMatrix.applyP(v.n);
        });
        // applyが終わったらきちんとinitします。
        this.initTransform();
        return this;
      }
      pushTransform(){
        // いわゆるpush.
        this.transformHistory.push(this.transformMatrix.copy());
        return this;
      }
      popTransform(){
        // いわゆるpop.
        if(this.transformHistory.length === 0){ return this; }
        const latestTransform = this.transformHistory.pop();
        this.transformMatrix.set(latestTransform);
        return this;
      }
      transform(process = ``, dict = {}){
        // transformでまとめて実行できるようにしよう。なおapplyは実行しない。transformMatrixをいじるだけ。
        createProcess(process, {dict:dict, executor:this})();
        return this;
      }
      localTransform(m){
        // transformMatrixにmを「右から」掛ける。ローカル座標系に基づいた変換。
        this.transfromMatrix.multM(m);
        return this;
      }
      globalTransform(m){
        // transformMatrixにmを「左から」掛ける。グローバル座標系に基づいた変換。
        this.transformMatrix.inverseMultM(m);
        return this;
      }
      copy(options = {}){
        // 3Dの場合は普通にコピーしたうえで、transformMatrixをコピーする。
        // apply:trueの場合はできたあとでtransformをapplyする。そのままvao出力したりcompositeで材料に使うことを想定。
        // デフォルトはfalseです。まあfalseで運用することが多いでしょう。作る->composite/vao出力の間にワンクッションするかしないかの違い。
        // ワンクッションがデフォルトというわけ。ダイレクトに作っちゃう方がパターンとしては少ないだろうという。

        const {apply = false} = options;
        const copyGeometry = super.copy();
        copyGeometry.transformMatrix.set(this.transformMatrix);
        // 冷静に考えたらhistoryをコピーするのはおかしいだろう。なのでhistoryはコピーしないものとする。

        if(apply){ copyGeometry.applyTransform(); }
        return copyGeometry;
      }
      convertAttributesToArray(name, size){
        // 3Dの場合は事前にnormalMatrixを作っておき、もしnameが'p'/'n'であるなら、
        // pとnの場合に然るべくtransformを実行する。
        // 何故丸ごと書き換えるかというと結局normalMatrixをいちいち用意するのが手間だから
        // 頂点の個数分、同じ行列を計算するのはありえないだろう。
        const normalMatrix = MT3.create(this.transformMatrix.getInverseTranspose3x3());
        const data = [];
        const tmpVector = Vecta.create();
        for(let i=0; i<this.vertices.length; i++){
          const attr = this.vertices[i].attrs[name];
          // 避難させる
          if(name === 'p' || name === 'n'){ tmpVector.set(attr.value); }
          // transformを適用する
          if(name === 'p'){ this.transformMatrix.applyP(attr.value); }
          else if(name === 'n'){ normalMatrix.applyP(attr.value); }
          const array = Attribute.convertToArray(attr);
          for(let k=0; k<size; k++){
            data.push(array[k]);
          }
          // 戻す
          if(name === 'p' || name === 'n'){ attr.value.set(tmpVector); }
        }
        return data;
      }
      createVAO(gl, buffer = ``, layout = ``){
        if(arguments.length === 1){
          // 3Dでなおかつ引数がglのみの場合に限り、p,n,fのデフォルト設定が適用されるようにするか。
          // まあこっちの方が便利な場合もあるだろう。
          return super.createVAO(gl, `<vbo> p 3; n 3; \n <ibo> f;`, `<pointer> 0 p; 1 n; \n <ibo> f;`);
        }
        return super.createVAO(gl, buffer, layout);
      }
      merge(options = {}){
        const {threshold = 1e-6, compare = null} = options;
        // unionFindで頂点をまとめる。マージはまずthresholdの...マンハッタンで調べた方が負荷が低い。
        // マンハッタンで調べてアウトなら無視、ヒットした場合のみユークリッドで調べてペアになったら放り込む。
        const pairs = [];
        for(let i=0; i<this.vertices.length; i++){
          const v0 = this.vertices[i];
          const p0 = v0.getValue('p');
          for(let k=i+1; k<this.vertices.length; k++){
            const v1 = this.vertices[k];
            const p1 = v1.getValue('p');
            // compareに文字列が設定されている場合、まずそのアトリビュートを比較し、一致しなければまとめない。
            if(compare !== null){ if(v0.getValue(compare) !== v1.getValue(compare)){ continue; } }
            // compareが同じか、もしくは未設定の場合に、位置で比較する。
            if(Math.abs(p0.x-p1.x) + Math.abs(p0.y-p1.y) + Math.abs(p0.z-p1.z) > threshold){ continue; }
            if(p0.dist(p1) < threshold){ pairs.push([i,k]); }
          }
        }
        const uf = unionFind(this.count, pairs);

        // pとn（未定義）だけのGeometry3Dを生成する。なおibosは後で作る。
        // (Geometry3Dの継承ができたので、コンストラクタで書き換え)
        const g = this.constructor.create(uf.count);
        // uf.ufは長さthis.countの配列でlvがそのままindexMapになっている。そのまま作ればいい。
        // indexMapでthis.ibosをそのまま翻訳してgのibosを作ることができる。
        // repを使えば簡単に元のpのデータをコピーできる。
        const indexMap = Array(this.count);
        for(let i=0; i<this.count; i++){
          indexMap[i] = uf.uf[i].lv;
        }
        for(const [iboName, ibo] of Object.entries(this.ibos)){
          const copyIBO = [];
          for(let k=0; k<ibo.length; k++){
            copyIBO.push(ibo[k].map(index => indexMap[index]));
          }
          g.addIBO(iboName, copyIBO);
        }
        g.modify((v) => { v.p = this.vertices[uf.rep[v.index]].p; });

        // mergeの際に重複辺ができてしまうのを回避するコードも検討したが、保留とする。
        // なおmergeはまっさらなものができる。何が言いたいかというとtransformは無視される。
        // これfaceNormalsと絡めると混乱する人がいると思うので説明するね。
        // まず基本的にfaceNormalsをmerge:trueで実行する場合、mergedGeometryはtransform未適用のGeometryをmergeしたものとなる。
        // そしてそこから法線を抽出するため、法線は適用前のものに設定される。そしてそのあとでtransformにより法線計算が為される。
        // しかし先にapplyTransformで法線をいじってからmergeする場合もあるだろう。法線は再計算される。結果が異なることはあるか？
        // おそらく無い。
        // おそらく無いが、無難なのはapplyTransformしてからmergeする場合だろうと思う。おそらく後で変換するより正確な結果が期待できる。

        // geomとindexMapを返すね
        return {geom:g, indexMap};
      }
      flatten(options = {}){
        // fが存在しない場合、計算のしようがないので、自分自身を返す。
        if(this.ibos.f === undefined){
          // mapでiのみを使う場合であっても、0など何らかの値で初期化しないとエラーを食らうので注意。
          const trivialIndexMap = Array(this.count).fill(0).map((e,i,a) => i);
          return {geom:this.copy(), indexMap:trivialIndexMap};
        }

        // flatNormals:trueの場合、faceNormalsが実行される。使ってください...これデフォルトでもいいか？
        // use caseとしてどうもflatNormalsであることを要求することが多いっぽいんで、trueデフォルトにしようか。
        const {flatNormals = true} = options;

        // this.ibos.fの情報に基づきすべての三角形をバラバラにする処理。
        // アトリビュートはすべてderiveされる。indexMapも然るべく通し番号で作られる。mergeに比べるとかなり楽ちん。
        const vertexCount = this.ibos.f.length*3;
        // ああここcountのみだとまずいですね。
        const g = this.constructor.create({count:vertexCount, types:this.types});
        // fをflatしたものがそのままindexMapになる
        const indexMap = this.ibos.f.flat();
        // それに基づいてすべてのアトリビュートがderiveされる。頂点も法線もすべて。
        const attributeNames = Object.keys(this.types);
        g.modify((v) => {
          const targetVertex = this.vertices[indexMap[v.index]];
          // こう書くと一瞬やで！
          v.a = targetVertex.a;
        });
        // g自身のibosはfのみ作られ、普通に0,1,2,...するだけ。他のiboがあっても無視される。まあせいぜいlしかないが。
        // なぜかといえばfに基づいて頂点を分裂させるため、他のIBOとのシナジーが無い。
        // たとえば線にしても、両端が分裂した場合、どういう組み合わせで線を引いたらいいのかわかんないだろう。なので破棄するしかない。
        // 説明不足でした。ごめんね。
        for(let i=0; i<this.ibos.f.length; i++){
          g.ibos.f.push([3*i, 3*i+1, 3*i+2]);
        }

        // flatNormalsの場合、flatなnormalたちが生成される。
        if(flatNormals){ g.faceNormals(); }
        return {geom:g, indexMap};
      }
      faceNormals(options = {}){
        // face情報からnormalベクトルを生成するのでfaceNormalsという名前になりました。
        // 手順
        // この処理で角度を算出するのになぜangleBetweenを使わないかというと外と中で計算が重複するから。
        // mergeにcompareが追加されたので、ここにも追加します。mergeしないなら不要なoption.
        const {
          areaThreshold = 1e-6, normalizeThreshold = 1e-6,
          merge = false, mergeThreshold = 1e-6, compare = null
        } = options;

        if(merge){
          // mergeの場合、まずこれのマージを作り、merge:falseでfaceNormalsを実行する。
          // おわったらindexMapを元にnormal情報を引き戻す。おわり。
          const {geom, indexMap} = this.merge({threshold:mergeThreshold, compare});
          geom.faceNormals({areaThreshold, normalizeThreshold, merge:false});
          this.modify((v) => v.n = geom.vertices[indexMap[v.index]].n);
          return this;
        }

        // step1: normals.
        const normals = Array(this.count);
        for(let i=0; i<this.count; i++){ normals[i] = Vecta.create(); }
        // step2: vectors.
        const v0 = Vecta.create();
        const v1 = Vecta.create();
        const v2 = Vecta.create();
        const v01 = Vecta.create();
        const v02 = Vecta.create();
        const v12 = Vecta.create();
        const v012 = Vecta.create();
        // step3: scan faces（あっちと違って面ごとに分かれてるので楽ちんです）
        if(this.ibos.f.length === 0){ console.error('faceNormals: no faces.'); return this; }
        for(const f of this.ibos.f){
          v0.set(this.vertices[f[0]].p);
          v1.set(this.vertices[f[1]].p);
          v2.set(this.vertices[f[2]].p);
          v01.set(v1).sub(v0);
          v02.set(v2).sub(v0);
          v12.set(v2).sub(v1);
          v012.set(v01).cross(v02); // crossがnon-immutableで機能する珍しい例。まあここで変化しなかったら困るわ。
          const area = v012.mag();
          if (area < areaThreshold) {
            continue; // 0割回避
          }
          const angle0 = Math.atan2(area, v01.dot(v02));   // 0におけるなす角
          const angle1 = Math.atan2(area, -v01.dot(v12));  // 1におけるなす角
          const angle2 = Math.atan2(area, v02.dot(v12));   // 2におけるなす角
          v012.normalize();
          // addScalarは当時からあった。
          normals[f[0]].addScalar(v012, angle0);
          normals[f[1]].addScalar(v012, angle1);
          normals[f[2]].addScalar(v012, angle2);
        }
        // step4: normalize.
        this.modify((v) => {
          const n = normals[v.index];
          // 段階に分けるのはnormalizeを使ってしまうと二度手間になるため
          const magnitude = n.mag();
          if(magnitude > normalizeThreshold){
            n.div(magnitude);
            v.n = n;
          }
        });
        // faceNormalsはnormalを上書きするだけの処理なので、ここで終わりです。
        return this;
      }
      composite(geom){
        if(arguments.length > 1){
          const args = [...arguments];
          for(let i=0; i<args.length; i++){
            this.composite(args[i]);
          }
          return this;
        }
        const count = this.count;
        // この過程でcountが更新される。
        super.composite(geom);
        // geomのtransformMatrixをapplyする。ただし追加頂点に対してのみ、である。
        // そしてこっちのtransformがあっても無視。つまりcompositeをtransform込みで実行したうえで、
        // 最終的にはこっちのtransformが全体にかかる形となる。
        const transformMatrix = geom.getTransform();
        // ああここgeomですね
        const normalMatrix = MT3.create(geom.transformMatrix.getInverseTranspose3x3());
        this.modify((v) => {
          if(v.index >= count){
            transformMatrix.applyP(v.p);
            normalMatrix.applyP(v.n);
          }
        });
        // 当然だが、他のあれこれが影響することはないので、これで処理は終わり。
        return this;
      }
      cut(pointVector = [0,0,0], normalVector = [1,0,0], threshold = 1e-9){
        // 自分のコピーを頂点とiboだけもつ形で生成し適切にattributeを付与し追加頂点の情報を付与してそれを返す
        const p = Vecta.create(pointVector);
        const n = Vecta.create(normalVector).normalize();
        const g = this.copy();
        // p以外のアトリビュートを破棄する
        // Geometryのgetterである「a」はアトリビュート名の一覧を返すのでそれを使う。p以外をなくすわけですね。
        const attrs = g.a;
        for(const attrName of attrs){
          if(attrName === 'p'){ continue; }
          g.removeAttribute(attrName);
        }
        // OK!
        // iboを見ていくが、先にMapを作るんだわ。重複防ぐためにね。
        const vertexMap = new Map();
        // setでminIndex+maxIndexってやるわけだ。そんでね。内容は頂点ですね。やってみよう。
        // さてと。さっさと終わらせよう。
        g.addAttribute('pointValue', 'number');
        g.modify(v => {
          // 関数化しなくていいだろ別に。
          // v.p-pとnの内積を取るだけ。正ならn側、負ならnと反対側。
          const innerProduct = (v.p.x-p.x)*n.x + (v.p.y-p.y)*n.y + (v.p.z-p.z)*n.z;
          const pointValue = (Math.abs(innerProduct) < threshold ? 0 : innerProduct);
          //const pointValue = getPointValueForPlane(v.p, p, n, threshold);
          // 0か正の数か負の数が入る
          v.a = {pointValue:pointValue};
        });
        // Mapに頂点組に対して新しい頂点を格納していく

        // iboの頂点の組に対して2つずつ取るわけだが、それを順番に見て、pointValueの符号が違っていたらその間に頂点を追加する。
        // 位置は決めず、両端の頂点のindexと、対応するpointValueだけ記録する。...？？indexだけでもいいのか。まあそうか。
        g.addAttribute('indices', 'array');
        // 既存の頂点に関しては空っぽのままとする。
        // 頂点追加の関数addVertexを急遽作りました。無いんかい！
        // 頂点を追加したのち、iboの成分は書き換えられるわけだが、既に存在している場合、作る過程はカットされ、iboの改変のみが行われる。
        // まあMapって普通set,get,hasしか使わんからな。

        // a,bからキーを作る
        const getKeyString = (a, b) => `${Math.min(a, b)},${Math.max(a, b)}`;

        // a,bの間に点を追加してgeomに加える処理は無かった場合に実行する。ある場合はそれを使う。加えてindexを返す。
        const separateSegment = (geom, a, b) => {
          const keyString = getKeyString(a, b);
          if(vertexMap.has(keyString)){
            const middleVertex = vertexMap.get(keyString);
            return middleVertex.index;
          }else{
            // pointValueは0. 平面上にある想定なので。
            geom.addVertex({indices:[a, b], pointValue:0});
            const newVertex = geom.v.at(-1);
            vertexMap.set(keyString, newVertex);
            return newVertex.index;
          }
          return 0;
        }

        // segment一般に対する処理。辺と面で重複する分割が現れた場合にはどっちか一方で頂点を取り、使いまわす。
        const createSeparatedSegments = (geom, segment) => {
          if(segment.length === 2){
            const [a, b] = segment;
            const va = geom.v[a];
            const vb = geom.v[b];
            const {pointValue:aValue} = va.a;
            const {pointValue:bValue} = vb.a;
            if(aValue*bValue < 0){
              const middleIndex = separateSegment(geom, a, b);
              return [[a, middleIndex], [middleIndex, b]];
            }else{
              return [[a, b]];
            }
          }
          if(segment.length === 3){
            // すべて0以上か0以下の場合は弾く。
            const [a, b, c] = segment;
            const va = geom.v[a];
            const vb = geom.v[b];
            const vc = geom.v[c];
            const {pointValue:aValue} = va.a;
            const {pointValue:bValue} = vb.a;
            const {pointValue:cValue} = vc.a;
            if(Math.max(aValue, bValue, cValue) <= 0 || Math.min(aValue, bValue, cValue) >= 0){
              // 1と-1が混在しない場合を先に排除する
              return [[a, b, c]];
            }else if(aValue*bValue*cValue === 0){
              // cValueが0の場合に帰着させる
              if(aValue === 0){ return createSeparatedSegments(geom, [b, c, a]); }
              if(bValue === 0){ return createSeparatedSegments(geom, [c, a, b]); }
              // aとbの間に1つ取る
              const middleIndex = separateSegment(g, a, b);
              return [[a, middleIndex, c], [c, middleIndex, b]];
            }else{
              // 1と-1が混在する場合。うち2つは同じ符号になっている。どの2つかで分ける。
              // aとcが同符号の場合に帰着させる。
              if(aValue*bValue > 0){ return createSeparatedSegments(geom, [b, c, a]); }
              if(bValue*cValue > 0){ return createSeparatedSegments(geom, [c, a, b]); }

              const middleIndexAB = separateSegment(geom, a, b);
              const middleIndexBC = separateSegment(geom, b, c);
              return [
                [a, middleIndexAB, c],
                [c, middleIndexAB, middleIndexBC],
                [middleIndexAB, b, middleIndexBC]
              ];
            }
          }
          return [segment];
        }

        for(const ibo of Object.values(g.ibos)){
          // 逆サーチして、分裂する成分の配列を排除しつつ、新しい配列を別枠で管理して順にpushしていき、後で丸ごと追加すればいいと思う。
          const newSegments = [];

          // ...
          for(const segment of ibo){
            // segmentは長さ2または3の配列である。
            // 2の場合は(a,b)でなんかやる。3の場合はa,b,cだとして(a,b),(b,c),(c,a)で同じことをする。
            // 2の場合は1,-1ケースしかないが3の場合は1,-1,1/-1/0で3通りある。めんどう...つまり追加頂点は2つの場合と3つの場合があるのね。
            // そのあとの場合分けも何かと面倒です...まあここが一番面倒で、ここさえクリアすれば後は単純作業だけど。
            newSegments.push(...createSeparatedSegments(g, segment));
          }
          ibo.length = 0;
          ibo.push(...newSegments);
        }

        // う～ん。
        // やることとしてはiboの書き換えと頂点の追加だけですね。位置とかも特に決めるわけではない。
        return g;
      }
      knife(pointVector = [0,0,0], normalVector = [1,0,0], options = {}){
        // cutのジオメトリを元にしてこっちのジオメトリに頂点とiboを追加する
        const {threshold = 1e-9, keepPointValue = false} = options;

        const cutGeom = this.cut(pointVector, normalVector, threshold);
        // 追加頂点にはこれといって属性を追加しないので、そのまま増やす。
        // 据え置き頂点はindexが対応している
        // 追加頂点はブランクで生成したものに値を付与するので中身はどうでもいい
        const newVertexCount = cutGeom.count-this.count;
        for(let i=0; i<newVertexCount; i++){
          this.addVertex();
        }

        // indicesが空っぽかどうか見て長さ2の配列だったら補間してセットする。おわり。
        this.modify((v) => {
          const {indices} = cutGeom.v[v.index].a;
          if(indices.length === 0){ return; }
          const {pointValue:valueA} = cutGeom.v[indices[0]].a;
          const {pointValue:valueB} = cutGeom.v[indices[1]].a;
          // vaとvbで補間してvにセット
          const va = this.v[indices[0]];
          const vb = this.v[indices[1]];
          const ratio = Math.abs(valueA)/(Math.abs(valueA) + Math.abs(valueB));
          v.a = Vertex.getLerpedVertexValues(va, vb, ratio);
        });

        // pointValueが補間値になってしまっては困るので、
        // 補間作業が終わってから必要に応じて付与する
        if(keepPointValue){
          this.addAttribute('pointValue', 'number');
          this.modify((v) => {
            const {pointValue:cutGeomPointValue} = cutGeom.v[v.index].a;
            v.a = {pointValue:cutGeomPointValue};
          })
        }

        for(const [iboName, ibo] of Object.entries(cutGeom.ibos)){
          this.ibos[iboName].length = 0;
          this.ibos[iboName].push(...ibo);
        }
      }
      bisect(pointVector = [0,0,0], normalVector = [1,0,0], options = {}){
        // cutのジオメトリを元にして2種類のジオメトリを生成する
        const {threshold = 1e-9, keepPointValue = false} = options;

        const knifedGeom = this.copy();
        knifedGeom.knife(pointVector, normalVector, {threshold, keepPointValue:true});
        knifedGeom.addAttribute('flag', 'boolean');
        const upper = knifedGeom;
        const lower = upper.copy();

        upper.modify((v) => {
          const {pointValue} = v.a;
          v.a = {flag:(pointValue >= 0)};
        });
        const upperGeometry = upper.subCopy('flag');
        upperGeometry.removeAttribute('flag');

        lower.modify((v) => {
          const {pointValue} = v.a;
          v.a = {flag:(pointValue <= 0)};
        });
        const lowerGeometry = lower.subCopy('flag');
        lowerGeometry.removeAttribute('flag');

        if(!keepPointValue){
          upperGeometry.removeAttribute('pointValue');
          lowerGeometry.removeAttribute('pointValue');
        }

        return [upperGeometry, lowerGeometry];
      }
      async saveObj(name = 'geometry3d', options = {}){
        // uvがあるかどうかで分ける
        // 一応p,n,f前提とする。p,n,fとp,n,f,uv以外は対象外とする。
        const {uv = false} = options;
        const descriptions = {p:``, n:``, uv:``, f:``};
        const vertices = this.v;
        for(let i=0; i<vertices.length; i++){
          const v = vertices[i];
          descriptions.p += `v ${v.p.x} ${v.p.y} ${v.p.z}\n`;
          descriptions.n += `vn ${v.n.x} ${v.n.y} ${v.n.z}\n`;
          if(uv){ descriptions.uv += `vt ${v.uv[0]} ${v.uv[1]}\n`; }
        }
        for(let i=0; i<this.f.length; i++){
          const face = this.f[i];
          // 1ベースなので1を足す
          const a = face[0]+1;
          const b = face[1]+1;
          const c = face[2]+1;
          descriptions.f += (uv ? `f ${a}/${a}/${a} ${b}/${b}/${b} ${c}/${c}/${c}\n` : `f ${a}//${a} ${b}//${b} ${c}//${c}\n`);
        }
        const preDeclaration = `# vertex count: ${vertices.length}\n# face count: ${this.f.length}\n`;
        const result = preDeclaration.concat(descriptions.p).concat(descriptions.n).concat(descriptions.uv).concat(descriptions.f);
        await saveText(result, name, 'obj');
      }
      static quad(params = {}){
        const quad = createQuad(this, params);
        // なぜquadのみここにfaceNormalsがあるかというと、quadが根っこで、そのうえにplane,halfPlane,各種meshがあるためです。
        // それゆえ内部でやってしまうとどうしたって二度手間になる。だから「quadとして表現する」という明確な意思がある場合だけ、
        // ここで法線計算して提供しようってわけです。なおその場合transform計算におけるnormal計算は無視されます。まあ非線形だしな。
        // 結局あの時点でnは0,0,1でしかないため、どうしたって正確な値にはなりません。
        // これ以降いくつかメッシュが出てきますが、hemiSphereやconeなどの一部のメッシュはfaceNormalsせず、然るべき正確な値を設定しています。
        quad.faceNormals();
        return quad;
      }
      static plane(params = {}){
        const plane = createPlane(this, params);
        return plane;
      }
      static halfPlane(params = {}){
        const halfPlane = createHalfPlane(this, params);
        return halfPlane;
      }
      static torus(params = {}){
        const torus = createTorus(this, params);
        return torus;
      }
      static sphere(params = {}){
        const sphere = createSphere(this, params);
        return sphere;
      }
      static cube(params = {}){
        const cube = createCube(this, params);
        return cube;
      }
      static circle(params = {}){
        const circle = createCircle(this, params);
        return circle;
      }
      static cone(params = {}){
        const cone = createCone(this, params);
        return cone;
      }
      static hemiSphere(params = {}){
        const hemiSphere = createHemiSphere(this, params);
        return hemiSphere;
      }
      static cylinder(params = {}){
        const cylinder = createCylinder(this, params);
        return cylinder;
      }
      static quadStrip(params = {}){
        const quadStrip = createQuadStrip(this, params);
        return quadStrip;
      }
      static rotoid(params = {}){
        const rotoid = createRotoid(this, params);
        return rotoid;
      }
      static transformSurface(params = {}){
        const transformSurface = createTransformSurface(this, params);
        return transformSurface;
      }
      static roundCuboid(params = {}){
        const roundCuboid = createRoundCuboid(this, params);
        return roundCuboid;
      }
      static triangleFan(params = {}){
        const triangleFan = createTriangleFan(this, params);
        return triangleFan;
      }
      static tessPlane(contours, options){
        // triangulateでv,fを出す（p,f）
        // p,fに言い換えてgeometryを作る。nは0,0,1で統一
        // 出力
        const {rule = 'odd'} = options;
        const res = triangulate(contours, {rule:rule, merge:true, size:2});

        const g = Geometry3D.create(res.v.length);
        g.modify((v) => {
          const p = res.v[v.index];
          v.p = [p.x, p.y, 0];
          v.n = [0,0,1];
        });
        g.f = res.f;

        return g;
      }
      static tessBoard(contours, options){
        // 同じようにやる。法線は0,0,1と0,0,-1でそれぞれ作る
        // それとは別に境界線の方も...こっちはnonzeroかevenoddか選べるようにしよう。とにかく線を出せればいい
        // 帯を作り、あとは帯単位でfaceNormals()を実行する
        // 位置を適当にずらし、compositeで全部くっつけて出力する。以前はこれができなかったのでダイレクトにやるしかなかった。
        // いちいちoffset+=ってやってるのはcompositeです。面倒......

        const {rule = 'odd', thickness = 1} = options;
        const res = triangulate(contours, {rule:rule, merge:true, size:2});
        const loops = triangulate(contours, {rule:rule, boundaryOnly:true, size:2});

        const gUpper = Geometry3D.create(res.v.length);
        gUpper.modify((v) => {
          const p = res.v[v.index];
          v.p = [p.x, p.y, thickness*0.5];
          v.n = [0,0,1];
        });
        gUpper.f = res.f;

        const gLower = Geometry3D.create(res.v.length);
        gLower.modify((v) => {
          const p = res.v[v.index];
          v.p = [p.x, p.y, -thickness*0.5];
          v.n = [0,0,-1];
        });
        // fをいじる
        const lowerF = [];
        for(let i=0; i<res.f.length; i+=3){ lowerF.push(res.f[i], res.f[i+2], res.f[i+1]); }
        gLower.f = lowerF;

        // 最後に側面を作ってcompositeしておわり
        // 曲線の向きはz+から見て反時計回りなので、面の向きとしては上、下、次の上、次いで次の上、下、次の下ですね。
        const lineVertices = [];
        const lineIndices = [];
        for(let i=0; i<loops.length; i++){
          const eachLoop = loops[i];
          const loopLength = Math.floor(eachLoop.length/2);
          const offset = Math.floor(lineIndices.length/2);
          for(let k=0; k<loopLength; k++){
            lineVertices.push(eachLoop[2*k], eachLoop[2*k+1]);
            lineIndices.push(k + offset, ((k+1)%loopLength) + offset);
          }
        }

        // 2で割って2倍するので結局そのままでいいね
        const gSide = Geometry3D.create(lineVertices.length);
        gSide.modify((v) => {
          // 偶数が上で奇数が下
          const n = Math.floor(v.index/2);
          const position = lineVertices.slice(2*n, 2*n+2);
          if(v.index % 2 === 0){
            v.p = [...position, thickness*0.5];
          }else{
            v.p = [...position, -thickness*0.5];
          }
        });
        // 側面のインデックスを作る
        const sideFaces = [];
        for(let i=0; i<lineIndices.length; i+=2){
          const a = lineIndices[i];
          const b = lineIndices[i+1];
          sideFaces.push(2*a, 2*a+1, 2*b, 2*b, 2*a+1, 2*b+1);
        }
        gSide.f = sideFaces;
        // 側面の法線を計算する
        gSide.faceNormals();

        const g = gUpper.copy().composite(gLower).composite(gSide);

        return g;
      }
    }
    Geometry3D.is3D = true;

    // builder. save,load,add,buildを加えただけ。
    // 名称はGeometryBuilderでいいっすね。3D要らないか。
    class GeometryBuilder extends Geometry3D{
      constructor(params = {}){
        super(params);
        this.slot = Array(4);
      }
      set save(geom){ this.slot[0] = geom.copy(); }
      set save0(geom){ this.slot[0] = geom.copy(); }
      set save1(geom){ this.slot[1] = geom.copy(); }
      set save2(geom){ this.slot[2] = geom.copy(); }
      set save3(geom){ this.slot[3] = geom.copy(); }
      get load(){ return this.slot[0].copy(); }
      get load0(){ return this.slot[0].copy(); }
      get load1(){ return this.slot[1].copy(); }
      get load2(){ return this.slot[2].copy(); }
      get load3(){ return this.slot[3].copy(); }
      add(geom){
        // geomをcompositeするが、自身のtransformMatrixをgeomのtransformMatrixに左から掛けてからやる。
        // なのでpushしたあとgetして左から掛けて(inverseMultM)あとでpopすることで影響が出ないようにする
        // 行列を掛けたタイミングでcompositeでつなげる
        geom.pushTransform();
        //const tf = geom.getTransform();
        //tf.inverseMultM(this.transformMatrix);
        geom.globalTransform(this.transformMatrix);
        this.composite(geom);
        geom.popTransform();
        return this;
      }
      build(buildFunction = () => {}){
        // ここで自分自身を好きにいじる。内容的にはaddが基本だがinit/save/loadも使うしtransformも頻繁に使うんだろう
        buildFunction(this);
        // builderのtransformは自身に掛けられるものではないので、
        // 最後に切ってしまおう。
        this.initTransform();
      }
    }
    // これでGeometryBuilderもbuildを使えるはず...
    GeometryBuilder.is3D = true;

    // transformMatrixに適用する。すべてchainable.
    const derivedMethodsFromMT4 = [
      'setTranslation', 'setRotation', 'setRotationQ', 'setScale',
      'localTranslation', 'localRotation', 'localRotationQ', 'localScale',
      'globalTranslation', 'globalRotation', 'globalRotationQ', 'globalScale',
      'translation', 'rotation', 'rotationQ', 'scale',
      'localHinge', 'globalHinge', 'hinge'
    ];
    for(const method of derivedMethodsFromMT4){
      Geometry3D.prototype[method] = (function(){
        this.transformMatrix[method](...arguments);
        return this;
      });
    }

    // こんなもんでいいです
    Geometry.GEOMETRY_BUFFER_DESIGN = {
      layout:{
        buffer:{
          vbo:{
            type:'enum',
            keys:['name', 'size', 'type', 'usage'],
            values:['p', 3, 'float', 'static_draw']
          },
          ibo:{
            type:'enum',
            keys:['name'],
            values:['']
          }
        }
      }
    }

    // 即席でGeometryが欲しい場合用
    // typeで許されるのはstring,variant以外のすべて。dataはlengthで長さを取得できる配列なら何でも可とする。
    // つまり配列または数で初期化できるものに限る。なお'number'の場合サイズは自動的に1にされる。
    // またクラスがis3Dの場合、p,nに関しては自動的にvectorとなる。3のところは2が可能である。
    Geometry.GEOMETRY_BUILD_DESIGN = {
      layout:{
        build:{
          attribute:{
            type:'enum',
            keys:['name', 'data', 'size', 'type'],
            values:['p', [], 3, 'array']
          },
          ibo:{
            type:'enum',
            keys:['name', 'data', 'size'],
            values:['f', [], 3]
          }
        }
      }
    }

    // meshのための汎用関数

    // 範囲に基づいてdetail指定を解釈する。オブジェクト指定は廃止。すべて同じ場合に数で指定するのみとする。
    // 指定のない範囲は0が然るべくclampされて埋まる。
    function createDetails(data, ranges = [[1,Infinity]]){
      const detailCount = ranges.length;
      const properData = Array(detailCount);
      if(typeof(data) === 'number'){
        properData.fill(data);
      }else if(Array.isArray(data)){
        for(let i=0; i<detailCount; i++){
          if(i < data.length){ properData[i] = data[i] }else{ properData[i] = 0; }
        }
      }
      const result = Array(detailCount).fill(0);
      for(let i=0; i<detailCount; i++){
        result[i] = clamp(ranges[i][0], properData[i], ranges[i][1]);
      }
      return result;
    }

    // 数の並びやベクトルの並びをベクトルの並びに解釈する。
    function createVectors(data, size=1){
      const result = Array(size);
      // 初期化
      for(let i=0; i<size; i++){ result[i] = Vecta.create(); }
      if(!Array.isArray(data)){
        // 配列でないなら無視
        return result;
      }
      if(data.every((d) => typeof(d) === 'number')){
        // size*2以下の場合は2次元解釈
        // size*3以下の場合は3次元解釈
        // 余計な数値は無視
        if(data.length <= size*2){
          for(let i=0; i<size; i++){
            const x = (2*i < data.length ? data[2*i] : 0);
            const y = (2*i+1 < data.length ? data[2*i+1] : 0);
            result[i].set(x, y);
          }
        }else{
          for(let i=0; i<size; i++){
            const x = (3*i < data.length ? data[3*i] : 0);
            const y = (3*i+1 < data.length ? data[3*i+1] : 0);
            const z = (3*i+2 < data.length ? data[3*i+2] : 0);
            result[i].set(x, y, z);
          }
        }
      }else if(data.every((d) => Array.isArray(d)) || data.every((d) => d instanceof Vecta)){
        // 配列またはVectaの場合
        for(let i=0; i<Math.min(size,data.length); i++){
          result[i].set(data[i]);
        }
      }
      // 数でもベクトルでもないなら無視
      return result;
    }

    // meshes. いろいろ。

    // quad. とりあえずこっちか。quadからplaneを定義すればいいと思う。
    // lineはnone:なし,lattice:正方形並び、lurd: 左上から右下、ruld:右上から左下、cross:両方。
    function createQuad(geometry3DClass, params = {}){
      const {positions = [-1,-1,1,-1,-1,1,1,1], details = [1,1], line = 'none', transform = ``, dict = {}} = params;
      // positionに使えるのは数、ベクトル、配列、なんでもあり。
      // cornerの指定は左下、右下、左上、右上の順のイメージで指定する。
      const corners = createVectors(positions, 4);
      // detailは数の並び、もしくは一括で数。
      const [dx, dy] = createDetails(details, [[1, 4096], [1, 4096]]);

      const geom = geometry3DClass.create({count:(dx+1)*(dy+1), types:{grid:'array', uv:'array'}});
      geom.modify((v) => {v.setValue('grid', [v.index % (dx+1), Math.floor(v.index / (dx+1))])});

      const [vLD, vRD, vLU, vRU] = corners;

      geom.modify((v) => {
        const [x, y] = v.getValue('grid');
        const rx = x/dx;
        const ry = y/dy;
        v.uv = [rx, 1-ry, 0];
        const pd = vLD.lerp(vRD, rx, true);
        const pu = vLU.lerp(vRU, rx, true);
        v.p = pd.lerp(pu, ry);
        // 一応デフォルトで0,0,1を付与しておく
        v.n = [0,0,1];
      });

      // あとは全部一緒。
      const faces = [];
      const lines = [];
      // vが右上隅でない限り全ての場合に対して処理する
      // gridアトリビュート便利っすね
      for(const v of geom.vertices){
        const [x, y] = v.getValue('grid');
        if(x<dx && y<dy){
          const ld = v.index;
          const rd = v.index+1;
          const lu = v.index+dx+1;
          const ru = v.index+dx+2;
          faces.push(ld, rd, lu, lu, rd, ru);
          if(line === 'lattice' || line === 'lurd' || line === 'ruld' || line === 'cross'){
            lines.push(ld, rd, ld, lu);
          }
          if(line === 'lurd'){ lines.push(lu, rd); }
          if(line === 'ruld'){ lines.push(ru, ld); }
          if(line === 'cross'){ lines.push(lu, rd, ld, ru); }
        }
        if(x===dx && y<dy){
          if(line === 'lattice' || line === 'lurd' || line === 'ruld' || line === 'cross'){
            lines.push(v.index, v.index+dx+1);
          }
        }
        if(y===dy && x<dx){
          if(line === 'lattice' || line === 'lurd' || line === 'ruld' || line === 'cross'){
            lines.push(v.index, v.index+1);
          }
        }
      }
      geom.f = faces;
      // 法線は後で計算する。なぜなら再利用して別のメッシュを作る場合に不便だから。
      // planeで切る場合はmethod内で事後的に計算する。

      if(line !== 'none'){ geom.l = lines; }
      if(transform.length > 0){
        geom.transform(transform, dict).applyTransform();
      }
      return geom;
    }

    // 無修正の場合p,n,uv,fのディテール1,1の±1が生成される。zUpでx,yが±1である。
    function createPlane(geometry3DClass, params = {}){
      // シャローコピーを取る
      const paramsCopy = {};
      for(const key of Object.keys(params)){
        paramsCopy[key] = params[key];
      }
      // positionsを追加
      paramsCopy.positions = [-1,-1,0, 1,-1,0, -1,1,0, 1,1,0];
      return createQuad(geometry3DClass, paramsCopy);
    }

    // ハーフプレーンという概念。線は半分、面は三角形。upper,lower,bothの3種類。このベースクラスはおそらく使われない。
    // detailは横は1minで縦はupper,lowerは1minでbothは2min. transformやdictはでてこない。素材なので。
    // 最後のfaceNormalsもしない。基本このままでは使わない。法線はデフォルトで0,0,1が入ってる。
    // 好きにいじれるよう、リストには入れておく。後はお好きなように。
    // upperHalf:trueまたはlowerHalf:trueのときの一番右の三角形の右側は、xSideHalf:falseであればカットしない方がいいと思う。
    // 細かいんだけどね。ワイヤーフレーム表現を使っていきたいならこういう重箱の隅は突いた方がいい。
    function createHalfPlane(geometry3DClass, params = {}){
      const {upperHalf = true, lowerHalf = true, xSideHalf = true, ySideHalf = true, details = [3,3], line = 'none'} = params;
      // detailを横で1,縦で1または2に制限
      const limit = (upperHalf && lowerHalf ? 2 : 1);
      const properDetails = createDetails(details, [[1, 4096], [limit, 4096]]);
      // このdetailsとlineで...
      const geom = createPlane(geometry3DClass, {details:properDetails, line});
      const [dx, dy] = properDetails;
      // upperHalf:
      // fとlからindexが(dx+1)*dy以上のものを含むやつをカット。
      // grid[1]がdyの点を走査。pとuvを右にずらす。ついでにfとlになんか追加する。頂点1つにつき1個ずつ。
      // lowerHalf:
      // fとlからindexがdx以下の物を含むやつをカット
      // grid[1]が0の点を走査。pとuvを右にずらす。fとlになんか追加。
      // 最後に然るべく頂点を最大で2個へらす
      // resetIndices()でおわり。
      // f,lはgetterがあるんで...ibosは不要です。なんならユーザーも自由にget/setできますよ。
      let iboF = geom.f;
      let iboL = (geom.l !== undefined ? geom.l : null);
      const useLine = (iboL !== null);

      if(upperHalf){
        iboF = iboF.filter((fragment) => fragment.every(i => i < (dx+1)*dy));
        if(useLine){ iboL = iboL.filter((fragment) => fragment.every(i => i < (dx+1)*dy)); }
      }
      if(lowerHalf){
        iboF = iboF.filter((fragment) => fragment.every(i => i > dx));
        if(useLine){ iboL = iboL.filter((fragment) => fragment.every(i => i > dx)); }
      }
      // 右端もカットするか。xSideHalfというオプションで、カットするかどうか決められる。
      if(useLine && xSideHalf){ iboL = iboL.filter((fragment) => fragment.some(i => (i % (dx+1) !== dx))); }
      // 上端も。この辺は線を描画しないなら関係ない話なので、あんま使う機会はないと思う。
      // someでfilteringすると上端の辺だけ消える。everyでfilteringすると上端を含む辺がすべて消える。つまりupperHalfの場合は無駄な処理。
      // また、下側を外すメリットは存在しない。これを使うのは基本的に上下で丸める場合なので、片方をはじくだけで足りる。
      if(useLine && ySideHalf){ iboL = iboL.filter((fragment) => fragment.some(i => (i < (dx+1)*dy))); }
      geom.addIBO('f', iboF);
      if(useLine){ geom.addIBO('l', iboL); }
      geom.modify((v) => {
        const grid = v.getValue('grid');
        // 隅っこは無視
        if(upperHalf && grid[1] === dy && grid[0] < dx){
          v.p.add(1/dx, 0, 0);
          v.uv[0] += 0.5/dx;
          if(useLine){
            iboL.push([v.index, v.index-dx-1]);
            // もしxSideHalf:falseならば、一番右の三角形は両側必要だろう。
            if(!xSideHalf && grid[0]===dx-1){
              iboL.push([v.index, v.index-dx]);
            }
          }
          iboF.push([v.index, v.index-dx-1, v.index-dx]);
        }
        // 隅っこは無視
        if(lowerHalf && grid[1] === 0 && grid[0] < dx){
          v.p.add(1/dx, 0, 0);
          v.uv[0] += 0.5/dx;
          if(useLine){
            iboL.push([v.index, v.index+dx+1]);
            // もしxSideHalf:falseならば、一番右の三角形は両側必要だろう。
            if(!xSideHalf && grid[0]===dx-1){
              iboL.push([v.index, v.index+dx+2]);
            }
          }
          iboF.push([v.index, v.index+dx+2, v.index+dx+1]);
        }
      });
      // 隅っこの頂点をカット
      if(upperHalf){ geom.vertices.splice(dx + (dx+1)*dy, 1); }
      if(lowerHalf){ geom.vertices.splice(dx, 1); }
      // 頂点カットしたら忘れずにresetIndices
      geom.resetIndices();

      return geom;
    }

    // torus.
    // yUpのトーラスを作る。yUpの方がすっきりするので。detailのデフォルトは24,16にしましょう。
    // radiusは軸半径を1とした場合のtubeの半径。1の場合、くっつくみたいになる。通常は0.4くらいを指定する。
    function createTorus(geometry3DClass, params = {}){
      const {radius = 0.4, details = [24,16], line = 'none', transform = ``, dict = {}} = params;
      // detailは共に3以上とする。
      const properDetails = createDetails(details, [[3, 4096], [3, 4096]]);
      // まずplaneを作ろう。transformは無視。ここで使うものではない。lineは無視しないけど。HalfPlaneで作ろう。
      const geom = createHalfPlane(geometry3DClass, {
        details:properDetails, upperHalf:false, lowerHalf:false, line
      });
      // 軸指定のベクトルと、帯の上の位置を決めるベクトル。
      const axisX = Vecta.create(0,0,1);
      const axisY = Vecta.create(1,0,0);
      const surfaceX = Vecta.create();
      const surfaceY = Vecta.create(0,1,0);
      // modifyさんよろしく
      geom.modify((v) => {
        const {x, y} = v.p;
        const theta = x * Math.PI;
        v.p.set(axisX).mult(Math.cos(theta)).addScalar(axisY, Math.sin(theta));
        surfaceX.set(0,0,1).rotate(0,1,0,theta);
        const phi = y * Math.PI;
        v.p.addScalar(surfaceX, radius*Math.cos(phi)).addScalar(surfaceY, radius*Math.sin(phi));
      });

      // transformは法線計算の前に実行する
      if(transform.length > 0){
        geom.transform(transform, dict).applyTransform();
      }

      // 法線計算する。メッシュが途切れているのでmergeが必須です。
      geom.faceNormals({merge:true});

      return geom;
    }

    // sphere. 球です。detail制限は共に3でいいっすね。
    function createSphere(geometry3DClass, params = {}){
      const {details = [24,24], line = 'none', transform = ``, dict = {}} = params;
      const properDetails = createDetails(details, [[3, 4096], [2, 4096]]);
      const geom = createHalfPlane(geometry3DClass, {
        details:properDetails, line,
        upperHalf:true, lowerHalf:true, xSideHalf:true, ySideHalf:true
      });
      // modifyの仕方...yUpだとして0,0,1と1,0,0で、原点をyでずらす。
      const axisX = Vecta.create(0,0,1);
      const axisY = Vecta.create(1,0,0);
      geom.modify((v) => {
        const {x, y} = v.p;
        const theta = y*Math.PI*0.5;
        const phi = x*Math.PI;
        v.p.set(0, Math.sin(theta), 0).addScalar(axisX, Math.cos(theta)*Math.cos(phi)).addScalar(axisY, Math.cos(theta)*Math.sin(phi));
      });

      // transformは法線計算の前に実行する
      if(transform.length > 0){
        geom.transform(transform, dict).applyTransform();
      }

      // 法線計算する。メッシュが途切れているのでmergeが必須です。
      geom.faceNormals({merge:true});

      return geom;
    }

    // 立方体だけ作る。一般のboxはtransformで簡単に作れるので不要。
    // 法線mergeはoptionとし、基本的にはflat24で作る。uvは一応0,1,2,3,4,5で作る。
    // detailはx,y,zの3つで、たとえばxDetailに関してy,zの面が影響受けるみたいな。min1max4096でいいっすね。
    function createCube(geometry3DClass, params = {}){
      // cubeはcubemap彩色の都合上、autoNormalとし、デフォルトtrueで、mergeしない計算でやる。
      // cubemapしたい場合はautoNormal:falseにしてあとでmergeで法線計算する...しかし事前計算したところで結果は同じ。
      // autoNormalのデフォルトをtrueにすれば、ユーザーがこれを明示的にfalseにすることで、法線の計算し忘れを回避しやすくなる。
      const {details = [1,1,1], line = 'none', transform = ``, dict = {}, autoNormal = true} = params;

      // 図を描いてもいいが...ベクトルでやってみようか？一応書いておく。いつもの。
      //       +Y
      // -Z -X +Z +X
      //       -Y
      // まず面のベクトルそれぞれについて「上」はどっちだ？y以外はすべて「+Y」だ。そして+Yは-Zであり、-Yは+Zだ。意外と単純。
      // これらを「Y」とし、また面の垂直は「Z」とするなら、残りの1つは「YcrossZ」で出るだろう。
      // これを「X」とすれば、あとはZにX,Yの(-1,-1),(1,-1),(-1,1),(1,1)をそれぞれ加えて4点を出して、quadでいけるってわけさ。
      const axisDict = {'+X':Vecta.create(1,0,0), '+Y':Vecta.create(0,1,0), '+Z':Vecta.create(0,0,1)};
      for(const [key, value] of Object.entries(axisDict)){ axisDict[key.replace('+','-')] = value.mult(-1, true); }
      const fronts = ['+X', '-X', '+Y', '-Y', '+Z', '-Z'].map((name) => axisDict[name]);
      const ups = ['+Y', '+Y', '-Z', '+Z', '+Y', '+Y'].map((name) => axisDict[name]);
      const sides = ups.map((v, index) => v.cross(fronts[index], true));
      // 次にxのdetailはy,zに影響し、すべて「x」のdetail扱い。
      // yのdetailはz,xに影響し、すべて「y」のdetail扱い。
      // zのdetailは特殊で、x,yに影響するが、xの場合はx扱い、yの場合はy扱いである。

      const [dx, dy, dz] = createDetails(details, [[1,4096],[1,4096],[1,4096]]);
      const recipes = [];
      const getCorner = (i, a, b) => fronts[i].copy().addScalar(sides[i], a).addScalar(ups[i], b);
      for(let i=0; i<6; i++){
        const recipe = {};
        recipe.positions = [getCorner(i,-1,-1), getCorner(i,1,-1), getCorner(i,-1,1), getCorner(i,1,1)];
        if(i===0||i===1){ recipe.details = [dz, dy]; }
        if(i===2||i===3){ recipe.details = [dx, dz]; }
        if(i===4||i===5){ recipe.details = [dx, dy]; }
        recipe.line = line;
        recipes.push(recipe);
      }
      // quadを作る。
      const quads = recipes.map((recipe) => createQuad(geometry3DClass, recipe));
      // uvの第3成分に0～5を振る。2DArray彩色などで使える。それにはuvをsize:3で登録する。
      for(let i=0; i<6; i++){
        quads[i].modify((v) => { v.uv[2] = i; });
      }
      // あとはcompositeする。
      const geom = quads.reduce((g0, g1) => g0.composite(g1));

      // transformは法線計算の前に実行する
      if(transform.length > 0){
        geom.transform(transform, dict).applyTransform();
      }

      // 法線計算する。autoNormalの場合にmerge無しで計算する。
      if(autoNormal){
        geom.faceNormals();
      }

      return geom;
    }

    // 仕様上はyUpでzxの円。後ろから前。半径1でuvは正方形で覆う。detailは横が最低3で縦が最低1ですね。
    // invertをtrueにすると、切り込みが下に来る。これはlowerHalfのHalfPlaneを使えば簡単に作れる。
    function createCircle(geometry3DClass, params = {}){
      const {details = [24,8], line = 'none', transform = ``, dict = {}, invert = false} = params;
      const [dx, dy] = createDetails(details, [[3, 4096], [1, 4096]]);
      // 頭が混乱しそうだが、invertでもupperHalfを使うんです。
      const geom = createHalfPlane(geometry3DClass, {
        details:[dx,dy], line,
        upperHalf:true, lowerHalf:false, xSideHalf:true, ySideHalf:false
      });
      // もともとのuvも利用価値があるので残しておこう
      geom.addAttribute('defaultUV', 'array');
      const vx = Vecta.create(0,0,1);
      const vy = Vecta.create(1,0,0);
      // invertの場合、軸ベクトルを真反対にする。他は一緒。
      if(invert){
        vx.mult(-1);
        vy.mult(-1);
      }
      geom.modify((v) => {
        const {x, y} = v.p;
        const radius = (1-y)/2;
        const theta = Math.PI*x;
        v.p = vx.mult(Math.cos(theta), true).addScalar(vy, Math.sin(theta)).mult(radius);
        v.setValue('defaultUV', v.uv); // 記録しておく
        v.uv = [(1+v.p.x)/2, (1+v.p.z)/2, 0];
        v.n = [0,1,0];
      });

      // transformがあれば適用する。法線にも適用される。circleはここまででいいと思う。
      if(transform.length > 0){
        geom.transform(transform, dict).applyTransform();
      }
      // なので、staticのcircleでも法線計算はしない。これはhemiSphereも同じで。接合する際は、やるけど。
      return geom;
    }

    // 円錐
    // halfPlaneのupperHalfでyUpで原点中心で作る。底面の半径を1で固定し、heightで高さ指定。たとえば1:2ならheight=2. あとはtransform次第。
    // 切れ込みは後ろ。後ろでないと駄目だろ。
    // 底面もオプションで作る。切れ目の線は後ろにあるので、invertのcircleを使えば一瞬。
    // detailは最大3つ指定する。1つ目が横で、これはcircleのxと共用。2つ目が縦方向、3つ目はcircleの縦で、circleが無いなら使われない。
    // circleの有無はcap:true/falseで指定する。cylinderの場合のupperCap,lowerCapからcapだけ取った形。
    // 法線は...見た目的には、「側面を用意する」->「一旦計算」->「円を付ける（正確なフラット法線）」->必要ならtransform
    // でいいと思います。やっぱ全部マージだとあんま綺麗じゃないんですよ。これで行こう。

    // 半径の設定が面倒という要望があったので半径を実装する。高さを半径で割っておき、transform前にスケールする。
    function createCone(geometry3DClass, params = {}){
      const {
        height:coneHeight = 1, radius:coneRadius = 1,
        details = [24,1,1], line = 'none', transform = ``, dict = {}, cap = false
      } = params;
      const [dx, dy0, dy1] = createDetails(details, [[3,4096], [1,4096], [1,4096]]);
      const geom = createHalfPlane(geometry3DClass, {
        details:[dx, dy0], line,
        upperHalf:true, lowerHalf:false, xSideHalf:true, ySideHalf:false
      });
      // heightをconeHeight/coneRadiusで設定し、あとでconeRadiusでスケールする。
      const height = coneHeight/coneRadius;
      // 法線はまともにやると死ぬのでmergeでサクッと。だからここでは用意しない。
      geom.modify((v) => {
        const {x, y} = v.p;
        // v.yは-1～1を0～heightにmapping. 残りは半径と角度から適当に。
        v.p.y = height * (1+y)/2;
        const radius = (1-y)/2;
        const theta = Math.PI*x;
        v.p.z = radius * Math.cos(theta);
        v.p.x = radius * Math.sin(theta);
        // uvはそのままでOKです
      });

      // 法線に関しては側面をマージ取得したのち底面はフラット、それでデフォルトとしましょう。見栄え重視。
      geom.faceNormals({merge:true});

      if(cap){
        // これはinvertで下に切れ込みがある。これをx軸でPI回転してハメる。
        const circle = createCircle(geometry3DClass, {details:[dx, dy1], line, invert:true, transform:`rotation 1 0 0 ${Math.PI}`});
        // uvの三つ目を1にしておこう。つまり0や1で切り替えてテクスチャをハメられる。
        circle.modify((v) => { v.uv[2] = 1; });
        geom.composite(circle);
      }

      // 作り終わったのでconeRadiusでスケーリングしてapplyTransformで確定させる
      geom.scale(coneRadius).applyTransform();

      // transform.
      if(transform.length > 0){
        geom.transform(transform, dict).applyTransform();
      }

      return geom;
    }

    // 半球
    // 敢えて底面をふさぐオプションは設けない。円でふさぎたかったら好きに。circleはあるのだし。
    // あくまでキャップ用とします。法線計算は無し。球と違って開いてるため、正確な値にならない（縁で曲がってしまう）

    // こっちもあった方がいい？半径。一応実装するか。
    function createHemiSphere(geometry3DClass, params = {}){
      const {details = [24,8], radius = 1, line = 'none', transform = ``, dict = {}, invert = false} = params;
      const [dx, dy] = createDetails(details, [[3, 4096], [1, 4096]]);
      const geom = createHalfPlane(geometry3DClass, {
        details:[dx, dy], line,
        upperHalf:true, lowerHalf:false, xSideHalf:true, ySideHalf:false
      });
      geom.addAttribute('defaultUV', 'array');
      const axisX = Vecta.create(0,0,1);
      const axisY = Vecta.create(1,0,0);
      // invertの場合、軸ベクトルを真反対にする。他は一緒。
      if(invert){
        axisX.mult(-1);
        axisY.mult(-1);
      }
      geom.modify((v) => {
        const {x, y} = v.p;
        const theta = ((1+y)/2)*Math.PI*0.5;
        const phi = x*Math.PI;
        v.p.set(0, Math.sin(theta), 0).addScalar(axisX, Math.cos(theta)*Math.cos(phi)).addScalar(axisY, Math.cos(theta)*Math.sin(phi));
        v.setValue('defaultUV', v.uv);
        v.uv = [(1+v.p.x)/2, (1+v.p.z)/2, 0];
        // nはまあpと一緒なのでそういうふうにしとくか
        v.n = v.p;
      });

      // 作るうえでは半径1の方が作りやすいんで、後からスケーリングする流れにしたい。
      geom.scale(radius).applyTransform();

      // transformがあれば適用する。法線も線形変換が適用される。
      if(transform.length > 0){
        geom.transform(transform, dict).applyTransform();
      }
      // まあ法線計算は...球と違うからな。やめた方がいいだろうな。
      return geom;
    }

    // 円柱
    // 半径1固定で、yUpで、原点から上に伸びる。heightで高さ。あとはtransformで好き勝手。
    // halfPlaneのxSideHalfOnlyで作る。これも切れ目は後ろに取る。2枚の円もそうする。compositeでサクッと。
    // 上面の円はそのまま。下面の円は下切込みで反転。円錐と一緒ですね。
    // uv[2]だが、片方の場合は1, 両方の場合は上から順に1,2. まあそこだけですね。難しいのは。
    // こっちも底面は別計算にするか。
    // detailですが、全部で最大で4つですね。横方向、縦方向、そして追加分。追加分はdy1については上面のみと下面のみの場合で
    // 役割が変わるので注意です。ある方のdetailになります。uvの0,1,2も然るべく...然るべく...

    // modifiableTubeは使わないことにして、代わりにこっちに「offset」を追加する。内容的には下から上に0～1.
    // ただしcap部分は0と1でuniformとする。これは内容的にはいわゆるIBMに当たる。
    // upperCap,lowerCap = 'none'/'butt'/'round'(mdnがbutt,roundでやってたので)...デフォルトはnoneとする。
    // buttの場合にcircleで埋めて、roundの場合に球で埋める形。なおoffsetは下側0,上側1.

    // あんまパラメータ増やしたくないが仕方ないのでradiusを実装します。内容的にはconeと同じことをします。
    function createCylinder(geometry3DClass, params = {}){
      const {
        height:cylinderHeight = 1, radius:cylinderRadius = 1,
        details = [24,1,16,16], line = 'none', transform = ``, dict = {}, upperCap = 'none', lowerCap = 'none'
      } = params;
      // あらかじめheightをcylinderHeight/cylinderRadiusで定義しておき、最後にcylinderRadiusでスケールする。
      const height = cylinderHeight/cylinderRadius;
      const [dx, dy0, dy1, dy2] = createDetails(details, [[3,4096],[1,4096],[1,4096],[1,4096]]);
      const geom = createHalfPlane(geometry3DClass, {
        details:[dx, dy0], line,
        upperHalf:false, lowerHalf:false, xSideHalf:true, ySideHalf:false
      });
      // offset追加しよう
      geom.addAttribute('offset', 'number');
      geom.modify((v) => {
        const {x, y} = v.p;
        v.p.y = height * (1+y)/2;
        const theta = Math.PI*x;
        v.p.z = Math.cos(theta);
        v.p.x = Math.sin(theta);
        // uvはそのままでOKです
        // 1-uv[1]の形でoffsetを付与する。これはmodifyに使う。
        v.setValue('offset', 1-v.uv[1]);
        v.n = [v.p.x, 0, v.p.z];
      });
      // まあ法線はダイレクトでいいか。位置情報からyを切るだけ。

      // 以下はupperCapまたはlowerCapが'none'でない場合
      if(upperCap !== 'none' || lowerCap !== 'none'){
        const upperDetail = dy1; // upperが無いなら無意味。あるならdy1.
        const lowerDetail = (upperCap !== 'none' ? dy2 : dy1); // upperが無いなら必然的にlowerがdy1となるな。あるならdy2.その場合lowerが無いなら無意味。
        const upperUVlayer = 1;
        const lowerUVlayer = (upperCap !== 'none' ? 2 : 1); // upperが無いなら1. あるなら2.
        const upperOffset = 1; // offsetは一律1
        const lowerOffset = 0; // offsetは一律0

        const upperGeom = (function(){
          if(upperCap === 'butt'){
            return createCircle(geometry3DClass, {details:[dx, upperDetail], line, transform:`translation 0 ${height} 0;`});
          }
          if(upperCap === 'round'){
            return createHemiSphere(geometry3DClass, {details:[dx, upperDetail], line, transform:`translation 0 ${height} 0;`});
          }
          return null;
        })();

        if(upperGeom !== null){
          upperGeom.addAttribute('offset', 'number');
          upperGeom.modify((v) => { v.uv[2] = upperUVlayer; });
          upperGeom.setUniformValue('offset', upperOffset);
          geom.composite(upperGeom);
        }

        const lowerGeom = (function(){
          if(lowerCap === 'butt'){
            return createCircle(geometry3DClass, {details:[dx, lowerDetail], line, transform:`rotation 1 0 0 ${Math.PI}`, invert:true});
          }
          if(lowerCap === 'round'){
            return createHemiSphere(geometry3DClass, {details:[dx, lowerDetail], line, transform:`rotation 1 0 0 ${Math.PI}`, invert:true});
          }
          return null;
        })();

        if(lowerGeom !== null){
          lowerGeom.addAttribute('offset', 'number');
          lowerGeom.modify((v) => { v.uv[2] = lowerUVlayer; });
          lowerGeom.setUniformValue('offset', lowerOffset);
          geom.composite(lowerGeom);
        }
        // おつかれさま。
      }

      // じゃあここでcylinderRadius倍すればいいっすね。
      geom.scale(cylinderRadius).applyTransform();

      // transform.
      if(transform.length > 0){
        geom.transform(transform, dict).applyTransform();
      }
      // マージ法線計算とかそういうことはしない。

      return geom;
    }

    // quadStrip.
    // 2dか3dかが重要になるのはdataがすべて数の場合である。その場合に2ないしは3で割ってそれを割り出す形。
    // merge法線でいいですかね。flat欲しい場合はあとで...適用して...
    // detailはやや特殊で、最初の0番がずっと横方向(x)で、それ以降は縦のdetailを延々と指定していく。
    // uv忘れてた。まあ通し番号かな。螺旋とかだったらおそらく使わないか？まあいいか。工夫次第だろう。
    function createQuadStrip(geometry3DClass, params = {}){
      const {positions = [-1,-1,1,-1,-1,1,1,1], dimension = 2, details = [1,1], line = 'none', transform = ``, dict = {}} = params;
      // sizeの計算はdata[0]から雑に。数の並びの場合のみ、dimensionが考慮される。
      // つまりVecta配列やarray配列の場合はそのままdata.lengthを元に計算される。
      const size = (function(){
        if(typeof(positions[0]) === 'number'){
          const properDimension = Math.round(clamp(2, dimension, 3));
          const s0 = 2*Math.floor((positions.length/properDimension)/2);
          return Math.max(s0, 4);
        }
        const s1 = 2*Math.floor(positions.length/2);
        return Math.max(s1, 4);
      })();
      const vectors = createVectors(positions, size);
      const detailArray = [];
      for(let i=0; i<size/2; i++){ detailArray.push([1, 4096]); }
      const properDetails = createDetails(details, detailArray);
      // この時点で偶数個ですから、2つずつ取っていって、quadを作っていきます。
      const quads = [];
      for(let i=0; i<properDetails.length-1; i++){
        const quad = createQuad(geometry3DClass, {
          positions:[vectors[2*i], vectors[2*i+1], vectors[2*i+2], vectors[2*i+3]],
          details:[properDetails[0], properDetails[i+1]], line
        });
        // とりあえず0,1,2...入れといて。
        quad.modify((v) => { v.uv[2] = i; })
        quads.push(quad);
      }
      const geom = quads.reduce((g0, g1) => g0.composite(g1));

      if(transform.length > 0){
        geom.transform(transform, dict).applyTransform();
      }
      geom.faceNormals({merge:true});

      return geom;
    }
    // uvもいい加減テストしないとなぁ

    // rotoid. xy平面内の点列を引数とする。なおx正の範囲にあることを想定している。x<0に侵入する場合の挙動は保証しない。
    // 点列の進行方向を下から上にすると綺麗に法線が付く
    // upperHalf: 終点が固定の場合にこれをtrueにする。
    // lowerHalf: 始点が固定の場合にこれをtrueにする。
    // xSideHalf: 線の話。初めと終わりで同じ点列の場合はtrueにするとちょっとエコだけど別に不要っすよ
    // ySideHalf: 線の話。閉曲線かつノンノンハーフの場合はtrueにするとちょっとエコだけど別に不要っすよ
    // detailは単独にするか。半径方向だけにしよう。
    // あ～pointsはVecta配列です。特にテストはしません。
    function createRotoid(geometry3DClass, params = {}){
      const {
        points = [],
        upperHalf = false, lowerHalf = false, xSideHalf = true, ySideHalf = false, range = Math.PI*2,
        details = [4], line = 'none', transform = ``, dict = {}} = params;
      const [dx] = createDetails(details, [[3, 4096]]);
      // pointsは2次元Vecta配列で第3成分は考慮されず、かつx>=0であることを想定している。
      // そうでない場合の挙動は考慮しない。
      // pointsも長さ1以下の場合の挙動は考えないとする。
      if(points.length < 2){ return null; }
      const geom = createHalfPlane(geometry3DClass, {
        details:[dx, points.length-1], line,
        upperHalf, lowerHalf, xSideHalf, ySideHalf
      });
      // gridが確か0～detailYまで用意されてるんで、それを使って点列から位置を計算する。
      geom.modify((v) => {
        const [gx, gy] = v.getValue('grid');
        const {x, y} = v.p;
        const q = points[gy];
        const theta = x*range*0.5;
        v.p = [q.x*Math.sin(theta), q.y, q.x*Math.cos(theta)];
      });

      if(transform.length > 0){
        geom.transform(transform, dict).applyTransform();
      }
      geom.faceNormals({merge:true});

      return geom;
    }

    // Rotoidの一般化: transformSurface.
    // 実験的機能なので過信はできないけど、自由度はかなり高いです。
    // pointsはVecta列です。transformsはMT4列です。それ以外は不可です。

    // upperHalf: 終点がtransformで動かない場合にこれをtrueにする。
    // lowerHalf: 始点がtransformで動かない場合にこれをtrueにする。
    // xSideHalf: 線の話。初めと終わりで同じ点列の場合はtrueにするとちょっとエコだけど別に不要っすよ
    // ySideHalf: 線の話。閉曲線かつノンノンハーフの場合はtrueにするとちょっとエコだけど別に不要っすよ
    // 例: トーラスはノンノンハーフっすよ
    // イメージ：pointsはxを前から見てz->y, transformはyを上から見てz->xの向きです。それでうまくいきます。
    // ハーフパラメータは手動にしました
    // ...
    // 協議の結果「autoNormal:true/false」で。つまり法線計算しない場合にautoNormal:falseとするわけ。
    // autoNormalのデフォルトをtrueにすれば、ユーザーがこれを明示的にfalseにすることで、法線の計算し忘れを回避しやすくなる。
    function createTransformSurface(geometry3DClass, params = {}){
      const {
        points = [], transforms = [],
        upperHalf = false, lowerHalf = false, xSideHalf = false, ySideHalf = false,
        line = 'none', transform = ``, dict = {}, autoNormal = true
      } = params;
      if(transforms.length < 2 || points.length < 2){ return null; }

      const geom = createHalfPlane(geometry3DClass, {
        details:[transforms.length-1, points.length-1], line,
        upperHalf, lowerHalf, xSideHalf, ySideHalf
      });

      // xでtransformを決めてyで点列を操る。複数あってもいいんだろうが、他のメッシュの作り方と違ってしまい、
      // 混乱の原因になるので、1つに絞った方がいい。たとえばこれは形だけ見ればtorusの構成方法の一般化に当たる。
      geom.modify((v) => {
        const {x, y} = v.p;
        const transformIndex = Math.round(((x+1)/2) * (transforms.length-1));
        const pointIndex = Math.round(((y+1)/2) * (points.length-1));
        v.p = transforms[transformIndex].applyP(points[pointIndex].copy());
      });

      if(transform.length > 0){
        geom.transform(transform, dict).applyTransform();
      }

      // 自動法線計算を切れるようにする
      // とはいえいくらでも再計算は可能なのでまあ、好きに。
      if(autoNormal){
        geom.faceNormals({merge:true});
      }

      return geom;
    }

    // roundCuboid.
    // 丸っこい直方体を作ろう。
    // detailsはx,y,z,radiusの順に指定。sizeは大きさです。
    // 通常のcuboidと違ってスケール変換で別の形を作れないので、全て指定する必要があります。
    // 角は正式には三角形でやるんだけど横着してる。いずれ変更するかもね。
    function createRoundCuboid(geometry3DClass, params = {}){
      const {size = [1,1,1], radius = 0.2, details = [10,10,10,10], line = 'none', transform = ``, dict = {}} = params;
      const [CBX, CBY, CBZ] = createDetails(size, [[0,4096], [0,4096], [0,4096]]);
      // ここは1,1,1,1でいいか。
      const [DTX, DTY, DTZ, DTA] = createDetails(details, [[1,4096], [1,4096], [1,4096], [1,4096]]);
      const CBR = radius;

      // ベース点列は下から上、奥->手前->奥、円弧->直線->円弧
      const points = [];
      for(let i=0; i<DTA; i++){
        const t = -Math.PI*0.5*(DTA-i)/DTA;
        points.push(Vecta.create(0, -CBY/2+CBR*Math.sin(t), CBR*Math.cos(t)));
      }
      for(let i=0; i<DTY;i++){
        const prg = i/DTY;
        points.push(Vecta.create(0, -CBY/2 + CBY*prg, CBR));
      }
      for(let i=0; i<=DTA; i++){
        const t = Math.PI*0.5*i/DTA;
        points.push(Vecta.create(0, CBY/2+CBR*Math.sin(t), CBR*Math.cos(t)));
      }
      const createEdgeFace = (from, to, rotation = 0, detail = 10) => {
        const tfs = [];
        for(let x=0; x<=detail; x++){
          const prg = x/detail;
          tfs.push(MT4.getTranslation(from.lerp(to, prg, true)).localRotation(0,1,0,rotation));
        }
        // この段階での法線計算はやめとこう
        const tfGeom = geometry3DClass.transformSurface({
          line, points:points, transforms:tfs, autoNormal:false
        });
        return tfGeom;
      }
      const createCornerFace = (from, to, corner, detail = 10) => {
        const tfs = [];
        for(let x=0; x<=detail; x++){
          const prg = x/detail;
          tfs.push(MT4.getTranslation(corner).localRotation(0, 1, 0, from*(1-prg)+to*prg));
        }
        // この段階での法線計算はやめとこう
        const tfGeom = geometry3DClass.transformSurface({
          line, points:points, transforms:tfs, upperHalf:true, lowerHalf:true, autoNormal:false
        });
        return tfGeom;
      }
      const geom = createEdgeFace(Vecta.create(-CBX/2, 0, CBZ/2), Vecta.create(CBX/2, 0, CBZ/2), 0, DTX);
      geom.composite(createEdgeFace(Vecta.create(CBX/2, 0, CBZ/2), Vecta.create(CBX/2, 0, -CBZ/2), Math.PI/2, DTZ));
      geom.composite(createEdgeFace(Vecta.create(CBX/2, 0, -CBZ/2), Vecta.create(-CBX/2, 0, -CBZ/2), Math.PI, DTX));
      geom.composite(createEdgeFace(Vecta.create(-CBX/2, 0, -CBZ/2), Vecta.create(-CBX/2, 0, CBZ/2), Math.PI*3/2, DTZ));
      geom.composite(createCornerFace(0, Math.PI/2, Vecta.create(CBX/2, 0, CBZ/2), DTA));
      geom.composite(createCornerFace(Math.PI/2, Math.PI, Vecta.create(CBX/2, 0, -CBZ/2), DTA));
      geom.composite(createCornerFace(-Math.PI, -Math.PI/2, Vecta.create(-CBX/2, 0, -CBZ/2), DTA));
      geom.composite(createCornerFace(-Math.PI/2, 0, Vecta.create(-CBX/2, 0, CBZ/2), DTA));
      geom.composite(geometry3DClass.plane({line, details:[DTX, DTZ]}).translation(0,CBY/2+CBR,0).rotation(1,0,0,-Math.PI/2).scale(CBX/2, CBZ/2));
      geom.composite(geometry3DClass.plane({line, details:[DTX, DTZ]}).translation(0,-CBY/2-CBR,0).rotation(1,0,0,Math.PI/2).scale(CBX/2, CBZ/2));

      if(transform.length > 0){
        geom.transform(transform, dict).applyTransform();
      }
      geom.faceNormals({merge:true});

      return geom;
    }

    // triangleFan.
    // circleからの派生で書くことにした。uvはまあ、知らん。内容的にはcircleもしくはhemiSphereのmodify. 以上じゃ。
    // p = points[round(uv.x*(points.length-1))];
    // c + (p-c)*uv.yで出る。
    // circleとhemiSphereにdefaultUVを追加（もともとのUV）
    // これだけだとつまんないのでradiusExponentで1-uvyを累乗できるようにしました
    function createTriangleFan(geometry3DClass, params = {}){
      const {
        details = [4], points = [], center = Vecta.create(), radiusExponent = 1,
        line = 'none', transform = ``, dict = {}, invert=false} = params;
      if(points.length < 2){ return null; }
      const dx = points.length-1;
      const [dy] = createDetails(details, [[2, 4096]]);
      const geom = createCircle(geometry3DClass, {details:[dx, dy], line, invert});

      // defaultUVを使う
      // radiusExponentは1より小さいと中心付近で滑らかになる。1より大きいとその逆。
      geom.modify((v) => {
        const [uvx, uvy] = v.getValue('defaultUV');
        const index = Math.round(uvx*dx);
        const point = points[index];
        v.p = center.mult(Math.pow(1-uvy, radiusExponent), true).addScalar(point, uvy);
      });

      if(transform.length > 0){
        geom.transform(transform, dict).applyTransform();
      }
      geom.faceNormals({merge:true});

      return geom;
    }

    geometryTools.Attribute = Attribute;
    geometryTools.Vertex = Vertex;
    geometryTools.Geometry = Geometry;
    geometryTools.Geometry3D = Geometry3D;
    geometryTools.GeometryBuilder = GeometryBuilder;

    return geometryTools;
  })();

  // ------------------------------------------------------------------------------------------------------------------------------------------ //
  // foxApplication.
  // CameraControllerなどはここに属する。上記3つと違って切り売りができない。
  // 多分テッセレーションとかもここ？
  // foxParseでシェーダー解釈してみる

  const foxApplications = (function(){
    const applications = {};

    const {parseDesignDescription, parseLinkDescription, firstFormattize, createProcess} = foxParse;
    const {TypeErrorCatcher} = foxErrors;
    const {
      glEnum, glTypedArray, ProgramWrapper, WBOWrapper, VBOWrapper, UBOWrapper, IBOWrapper, VAOWrapper,
      Texture2DWrapper, TextureCubeWrapper, Texture2DArrayWrapper, Texture3DWrapper, SamplerWrapper
    } = webglUtils;
    const {
      Easing, Damper, Tree, saveCanvas, getTextAlign, getTextBoundingRect, mapAmount, Gun,
      loadImage, loadArrayBuffer, loadJSON
    } = foxUtils;
    const {Interaction, Inspector} = foxIA;
    const {Vecta, MT3, MT4, Quarternion, QCameraPerse, QCameraOrtho} = fox3Dtools;
    const {coulour3} = foxColor;

    const {Geometry, Geometry3D, GeometryBuilder} = foxGeometryTools;

    // よく分からないおもちゃ
    // GridSpace.
    // Map機能を援用したグリッドスペースジェネレータ
    // 簡単なものです
    class GridSpace{
      constructor(){
        this.map = new Map();
        this.defaultValue = 0;
        this.modulo = [0,0,0];
      }
      setDefaultValue(v){
        this.defaultValue = v;
        return this;
      }
      setModulo(data){
        // dataは配列のみ
        for(let i=0; i<3; i++){
          if(i < data.length){
            this.modulo[i] = data[i];
          }else{
            this.modulo[i] = 0;
          }
        }
        return this;
      }
      mod(x){
        // mod(1,2,3)とかmod([4,5,6])とかmod(Vecta.create(7,8,9))とかそういうの
        if(typeof(x) === 'number'){
          const args = [...arguments];
          return this.mod(args);
        }
        if(x instanceof Vecta){
          return this.mod(x.array());
        }
        // 配列の配列である場合。
        if(Array.isArray(x)){
          // すべての成分が配列でなければならない
          if(x.every(a => Array.isArray(a))){
            return x.map(a => this.mod(a));
          }
        }
        const result = [];
        for(let i=0; i<3; i++){
          const modulo = this.modulo[i];
          if(i < x.length){
            const n = Math.round(x[i]);
            if(modulo === 0){
              result.push(n);
            }else if(n < 0){
              result.push((modulo-((-n) % modulo)) % modulo);
            }else{
              result.push(n % modulo);
            }
          }else{
            result.push(0);
          }
        }
        return result;
      }
      set(){
        const args = [...arguments];
        const parsed = GridSpace.parseSetArguments(args);
        const {data, v} = parsed;
        const moduloData = this.mod(data);
        for(const [x,y,z] of moduloData){
          this.map.set(`${x},${y},${z}`, v);
        }
        return this;
      }
      get(x, y, z){
        if(Array.isArray(x)){
          return this.get(...x);
        }else if(x instanceof Vecta){
          return this.get(x.x, x.y, x.z);
        }
        const [px, py, pz] = this.mod(x, y, z);
        const v = this.map.get(`${px},${py},${pz}`);
        if(v === undefined){ return this.defaultValue; }
        return v;
      }
      has(x, y, z){
    	  if(Array.isArray(x)){
          return this.has(...x);
        }else if(x instanceof Vecta){
          return this.has(x.x, x.y, x.z);
        }
        const [px, py, pz] = this.mod(x,y,z);
    	  return this.map.has(`${px},${py},${pz}`);
    	}
      entries(){
        // 文字列を配列に変換し、長さ3の配列と値の組である長さ2の配列の配列を返す。
        const result = [];
        for(const [key, value] of this.map.entries()){
          const nums = key.split(',').map(x => Number(x));
          result.push([nums, value]);
        }
        return result;
      }
      keys(v){
        // keyの一覧を返す。vが指定されている場合、その値の物だけ選ぶ。
        const result = [];
        const targetValue = v;
        for(const key of this.map.keys()){
          const nums = key.split(',').map(x => Number(x));
          if(targetValue !== undefined){
            if(this.get(...nums) !== targetValue){ continue; }
          }
          result.push(nums);
        }
        return result;
      }
      remove(){
        const args = [...arguments];
        args.push(0);
        const data = GridSpace.parseSetArguments(args).data;
        const moduloData = this.mod(data);
        for(const [x,y,z] of moduloData){
          this.map.delete(`${x},${y},${z}`);
        }
        return this;
      }
      show(){
        for(const [key, value] of this.map.entries()){
          console.log(`${key}: ${value}`);
        }
        return this;
      }
      static parseLetterCode(n){
        // nは0,1,2,...,A,B,C,...,a,b,c,...,!,?及び.のコード。
        if(n === 46){ return -1; }
        if(n >= 48 && n <= 57){ return n-48; }
        if(n >= 65 && n <= 90){ return n-65+10; }
        if(n >= 97 && n <= 122){ return n-97+36; }
        if(n === 33){ return 62; }
        if(n === 63){ return 63; }
        return -1;
      }
      static parseSetArguments(data){
        if(typeof(data[0]) === 'number'){
          // 列挙
          if(!data.every(x => typeof(x) === 'number')){
            console.error(`parseArguments: not number.`);
            return {data:[[0,0,0]],v:0};
          }
          switch(data.length){
            case 0: return {data:[[0,0,0]],v:0};
            case 1: return {data:[[data[0],0,0]],v:0};
            case 2: return {data:[[data[0],0,0]],v:data[1]};
            case 3: return {data:[[data[0],data[1],0]],v:data[2]};
            default:
              return {data:[[data[0],data[1],data[2]]],v:data[3]};
          }
        }else if(Array.isArray(data[0])){
          // 配列、ないしは配列の配列、ないしはVectaの配列。
          if(typeof(data[0][0]) === 'number' && typeof(data[1]) === 'number'){
            return {data:[data[0]], v:data[1]};
          }else if(Array.isArray(data[0][0]) && typeof(data[1]) === 'number'){
            return {data:data[0], v:data[1]};
          }else if(data[0][0] instanceof Vecta && typeof(data[1]) === 'number'){
            return {data:data[0].map(v => v.array()), v:data[1]};
          }
        }else if(data[0] instanceof Vecta){
          // Vecta対応
          if(typeof(data[1]) === 'number'){
            return {data:[data[0].array()], v:data[1]};
          }
        }
        return {data:[[0,0,0]],v:0};
      }
      static build(layout, options = {}){
        // .でブランクを表す。
        if(!Array.isArray(layout)){
          return this.build([layout], options);
        }
        // 左上(0,0)にしたい場合はyAlignを'top'にする
        const {offset = [0,0,0], yAlign = 'bottom', modulo = [0,0,0]} = options;
        const offsetX = (offset[0] !== undefined ? offset[0] : 0);
        const offsetY = (offset[1] !== undefined ? offset[1] : 0);
        const offsetZ = (offset[2] !== undefined ? offset[2] : 0);

        if(typeof(layout[0]) !== 'string'){ return null; }
        const result = new this();
        // ここで必要なら[8,0,0]とかが採用される
        result.setModulo(modulo);
        // 以下、値を入れていく
        for(let z=0; z<layout.length; z++){
          const coordZ = offsetZ + z;
          const formatted = firstFormattize(layout[z]).map(u => u.split('|')).flat(Infinity);
          for(let y=0; y<formatted.length; y++){
            const s = formatted[y].trim().replaceAll(' ', '').replaceAll('　','');
            for(let x=0; x<s.length; x++){
              const coordX = offsetX + x;
              const coordY = offsetY + (yAlign === 'bottom' ? (formatted.length - y - 1) : (yAlign === 'top' ? y : 0));
              const v = GridSpace.parseLetterCode(s.charCodeAt(x));
              if(v >= 0){
                result.set(coordX, coordY, coordZ, v);
              }
            }
          }
        }
        return result;
      }
    }

    // isActiveを追加。カメラが動いてるときだけ更新するなどの用途がある。
    // configも追加。操作性をいじるための機能。actionCoeffを変更できる。デフォルトは1. thresholdも0.01とかでいいかもだしな。
    // moveはmoveNDCでないとまずいでしょう

    // options使わんからやめちゃおう。デフォルトでいいよ。邪魔。ダブルクリックも別途処理でいいし。
    class CameraController extends Interaction{
      constructor(canvas, params = {}){
        super(canvas, {});
        const {cam} = params;
        this.mouseScaleFactor = 0.0001;
        this.mouseRotationFactor = 0.001;
        this.mouseTranslationFactor = 0.0008;
        this.touchScaleFactor = 0.00025;
        this.touchRotationFactor = 0.001;
        this.touchTranslationFactor = 0.00085;
        this.topAxis = new Vecta(0,1,0);
        this.upperBound = 0.01;
        this.lowerBound = 0.01;
        this.rotationMode = "free"; // none, free, axis

        this.rotationMouseButton = 0; // マウスで操作する場合の回転に使うボタン（デフォルト左）
        this.translationMouseButton = 2; // マウスで操作する場合の平行移動に使うボタン（デフォルト右）

        this.noRotation = false; // これをtrueにするとrotationでtranslationが実行され、rotationは実行されない。

        this.setParam(params);

        this.cam = cam;
        // ここでチェック入れるか
        if(!(cam instanceof QCameraPerse) && !(cam instanceof QCameraOrtho)){
          console.error('camera undefined. constructor has been modified, sorry.');
        }
        this.dmp = new Damper(
          "rotationX", "rotationY", "scale", "translationX", "translationY"
        );
        this.dmp.setMain((t) => {
          this.cam.zoom(Math.pow(10, t.getValue("scale")));
          const rx = t.getValue("rotationX");
          const ry = t.getValue("rotationY");
          const angle = Math.hypot(rx, ry);
          if(angle > Number.EPSILON){
            switch(this.rotationMode){
              case "free":
                this.freeRotation(rx, ry, angle); break;
              case "axis":
                this.axisRotation(rx, ry); break;
            }
          }
          const tx = t.getValue("translationX");
          const ty = t.getValue("translationY");
          //this.cam.move(-tx, ty, 0);
          // aspect比が変わっても平行移動がおかしくならないようにする
          const aspectFactor = (this.cam.aspect !== undefined ? this.cam.aspect : this.cam.width/this.cam.height);
          if(aspectFactor > 1){
            this.cam.moveNDC(-tx/aspectFactor, ty);
          }else{
            this.cam.moveNDC(-tx, ty*aspectFactor);
          }
          //this.cam.moveNDC(-tx, ty);
        });
      }
      getCamera(){
        // カメラを返す。
        return this.cam;
      }
      axisRotation(rx, ry){
        // topAxisの周りにrxだけglobal回転
        // sideの周りにryだけlocal回転
        // ただしtopAxisとfrontの角度を調べてboundで制限する
        this.cam.rotateCenterFixed(this.topAxis, -rx);
        const front = this.cam.getAxes().front;
        const between = front.angleBetween(this.topAxis);
        // between-ryをupperBoundとPI-lowerBoundの範囲に抑える
        // 抑えた値からbetweenを引く
        const nextBetween = Math.min(Math.max(between - ry, this.upperBound), Math.PI - this.lowerBound);
        const properDiff = nextBetween - between;
        this.cam.angle(properDiff);
      }
      freeRotation(rx, ry, angle){
        const center = this.cam.getParam().center;
        const front = this.cam.getAxes().front;
        const toPos = this.cam.getGlobalFromNDC(rx, -ry, center);
        const rotationAxis = toPos.sub(center).normalize();
        rotationAxis.rotate(front, -Math.PI*0.5);
        this.cam.rotateCenterFixed(rotationAxis, angle);
      }
      setParam(params = {}){
        // おかしなものをいじられないようにする. dmpとかいじられるとまずいので。
        const paramList = [
          "mouseScaleFactor", "mouseRotationFactor", "mouseTranslationFactor",
          "touchScaleFactor", "touchRotationFactor", "touchTranslationFactor",
          "topAxis", "upperBound", "lowerBound", "rotationMode",
          "rotationMouseButton", "translationMouseButton",
          "noRotation"
        ];
        for(const param of Object.keys(params)){
          if (paramList.indexOf(param) < 0) continue;
          this[param] = params[param];
        }
      }
      update(){
        this.dmp.execute();
        this.dmp.applyAll("update");
      }
      pause(){
        this.dmp.applyAll("pause");
      }
      start(){
        this.dmp.applyAll("start");
      }
      reset(){
        this.dmp.applyAll("reset");
      }
      mouseMoveDefaultAction(dx,dy,x,y){
        // 回転・平行移動
        if(this.pointers.length === 0) return;
        const btn = this.pointers[0].button;

        if(!this.noRotation){
          if(btn === this.rotationMouseButton){
            // 左の場合
            this.dmp.action("rotationX", dx * this.mouseRotationFactor);
            this.dmp.action("rotationY", dy * this.mouseRotationFactor);
          }
          if(btn === this.translationMouseButton){
            // 右の場合
            this.dmp.action("translationX", dx * this.mouseTranslationFactor);
            this.dmp.action("translationY", dy * this.mouseTranslationFactor);
          }
        }else{
          // noRotationの場合はいずれのボタンであっても平行移動のみ実行
          this.dmp.action("translationX", dx * this.mouseTranslationFactor);
          this.dmp.action("translationY", dy * this.mouseTranslationFactor);
        }
      }
      wheelAction(e){
        // 画面が一緒に動くのを防ぐ
        e.preventDefault();
        // 拡大縮小
        this.dmp.action("scale", -e.deltaY * this.mouseScaleFactor);
      }
      touchSwipeAction(dx, dy, x, y, px, py){
        // Interactionサイドの実行内容を書く。
        // dx,dyが変位。
        // 回転
        // noRotationの場合、こっちで平行移動。
        if(!this.noRotation){
          this.dmp.action("rotationX", dx * this.touchRotationFactor);
          this.dmp.action("rotationY", dy * this.touchRotationFactor);
        }else{
          this.dmp.action("translationX", dx * this.touchTranslationFactor);
          this.dmp.action("translationY", dy * this.touchTranslationFactor);
        }
      }
      touchPinchInOutAction(diff, ratio, x, y, px, py){
        // Interactionサイドの実行内容を書く。
        // diffは距離の変化。正の場合大きくなる。ratioは距離の比。
        // 拡大縮小
        this.dmp.action("scale", diff * this.touchScaleFactor);
      }
      touchMultiSwipeAction(dx, dy, x, y, px, py){
        // Interactionサイドの実行内容を書く。
        // dx,dyは重心の変位。
        // 平行移動
        // noRotationの場合はこれを封じる。不要だしな。マウスと違って分かれないので。
        if(!this.noRotation){
          this.dmp.action("translationX", dx * this.touchTranslationFactor);
          this.dmp.action("translationY", dy * this.touchTranslationFactor);
        }
      }
      config(name, params = {}){
        // nameの候補："rotationX", "rotationY", "scale", "translationX", "translationY"
        // たとえばscaleをいじるなら CC.config("scale",{threshold:0.1}); とかする
        this.dmp.config(name, params);
      }
      isActive(){
        return this.dmp.isActive();
      }
      static create(){
        // create関数
        return new this(...arguments);
      }
    }

    // TransformTreeArrayは廃止。IBMがおかしい。ので。うまくいかない。
    // TFTreeは有用なので残す。改名してTransformTreeとする。

    class TransformTree extends Tree{
      constructor(base = MT4.create()){
        super();
        this.globalMatrix = MT4.create();
        this.baseMatrix = base.copy()
        this.localMatrix = base.copy();
      }
      get global(){
        return this.globalMatrix;
      }
      get local(){
        return this.localMatrix;
      }
      get base(){
        return this.baseMatrix;
      }
      set global(m){
        this.globalMatrix.set(m);
      }
      set local(m){
        this.localMatrix.set(m);
      }
      set base(m){
        this.baseMatrix.set(m);
      }
      initializeLocalMatrix(){
        this.local = this.base;
      }
      static computeGlobal(nodeTree, options = {}){
        // reset optionはglobal計算後にlocalをbaseで上書きする
        const {reset = false} = options;
        const matrixStuck = [];
        const currentMatrix = MT4.create();
        Tree.scan(nodeTree, {
          firstArrived:(curTree)=>{
            matrixStuck.push(currentMatrix.copy());
            currentMatrix.multM(curTree.local);
            curTree.global = currentMatrix;
          },
          lastArrived:(curTree)=>{
            const m = matrixStuck.pop();
            currentMatrix.set(m);
            if(reset){
              curTree.initializeLocalMatrix();
            }
          }
        });
      }
      static build(count = 1, treeLayout = ``, options = {}){
        // treeLayoutにはindexとともにトランスフォーム情報が入ってる
        // countで列の長さが決まるのでそれに従う形。
        // linkLayoutでseparateWithCommaで...する。
        // @treeは省略できるようにするか。あってもいいけど。
        const properTreeLayout = (treeLayout.match(/@tree/) !== null ? treeLayout : `@tree \n`.concat(treeLayout));
        const trees = Array(count);
        for(let i=0; i<count; i++){ trees[i] = new this(); }
        // optionsは今のところdictとmacroの2つだけ。
        const parsedTreeLayout = parseDesignDescription(properTreeLayout, TransformTree.TREE_DESIGN, options);
        //  const parsedLinkLayout = parseLinkDescription(linkLayout);

        const {transform = null, link = null} = parsedTreeLayout.tree;
        if(transform !== null){
          for(const data of transform.content){
            const target = trees[data.index].base;
            switch(data.type){
              case 't':
                target.localTranslation(data.x, data.y, data.z); break;
              case 'r':
                target.localRotation(data.x, data.y, data.z, data.angle); break;
              case 's':
                target.localScale(data.x, data.y, data.z); break;
            }
          }
        }
        if(link !== null){
          for(const pair of link.content){
            trees[pair[0]].addChild(trees[pair[1]]);
          }
        }
        for(const tree of trees){ tree.initializeLocalMatrix(); }
        return trees;
      }
    }

    // @treeは必ずつける。んで...
    // <transform>だけですね。今のところ。
    // 用意した順に適用される。t,r,sでtranslation,rotation,scaleのエイリアスとする。
    // おそらくscaleはほぼ使わないだろうからrotationに合わせて1,0,0,0デフォでいいだろ
    // linkもできるんだろうか
    TransformTree.TREE_DESIGN = {
      layout:{
        tree:{
          transform:{
            type:'enum',
            keys:['index', 'type', 'x', 'y', 'z', 'angle'],
            values:[0, 't', 1, 0, 0, 0]
          },
          link:{
            type:'link'
          }
        }
      }
    }

    // TRSprototype.
    // いわゆるTransformのTRSモデル。local部分を個別にいじる感じですね。
    class TRSprototype{
      constructor(matrixFactory = () => {}){
        this.base = matrixFactory();
        this.localT = matrixFactory();
        this.localR = matrixFactory();
        this.localS = matrixFactory();
        this.global = matrixFactory();
      }
      setBase(){
        this.base.set(...arguments);
        this.global.set(this.base);
        return this;
      }
      init(){
        this.localT.init();
        this.localR.init();
        this.localS.init();
        this.global.set(this.base);
        return this;
      }
      applyLocal(){
        this.base.multM(this.localT).multM(this.localR).multM(this.localS);
        this.localT.init();
        this.lcoalR.init();
        this.localS.init();
        return this;
      }
      computeGlobal(){
        this.global.set(this.base)
                   .multM(this.localT).multM(this.localR).multM(this.localS);
        return this;
      }
      mat(matName = "base"){
        return this[matName];
      }
    }

    // 2次元Transformクラス
    class TRS3 extends TRSprototype{
      constructor(base = new MT3()){
        super(() => {return new MT3()});
        this.setBase(base)
      }
      convert(){
        return this.global.convert();
      }
      getLocalPosition(x, y){
        // globalを適用した結果(x,y)になる点の位置ベクトルを算出する（z成分は1）
        return this.global.invert(true).applyP(new Vecta(x,y,1));
      }
    }

    // 3次元Transformクラス（整備中）。そのうち必要になったらでいいかと。
    class TRS4 extends TRSprototype{
      constructor(base = new MT4()){
        super(() => {return new MT4()});
        this.setBase(base);
      }
    }

    // TRS3のController
    // 具体的な使い方としては画面サイズの大きさのTRSを用意してそれを動かす形
    // Viewer用なので通常のTRS3の操作にはもしかすると向いてないかもしれないですね
    class TRS3Controller extends Interaction{
      constructor(canvas, options = {}, params = {}){
        options.keydown = true;
        options.keyup = true;
        options.dblclick = true;
        super(canvas, options);

        this.TRSset = {};
        this.currentTRS = null;
        this.currentTRSName = ""; // 無いと不便

        this.scaleFlag = false; // スタイラスペンでもスケールをいじれるようにする
        this.translationFlag = false; // spaceキー（
        this.rotationFlag = false; // Rキー

        this.mouseScaleFactor = 0.0001;
        this.mouseRotationFactor = 0.0005;
        this.mouseTranslationFactor = 0.0003;
        this.stylusScaleFactor = 0.0001;
        this.stylusTranslationFactor = 0.0006;
        this.stylusRotationFactor = 0.0007;
        this.touchScaleFactor = 0.00025;
        this.touchTranslationFactor = 0.0015;
        this.touchRotationFactor = 0.1;

        this.multiTouchStump = 0;
        this.multiTouchThreshold = 30; // ms

        this.setParam(params);

        this.dmp = new Damper("translationX", "translationY", "rotation", "scale");
        this.dmp.setMain((d) => {
          // dがactiveでないなら処理する必要は無い。
          if(!d.isActive()) return;
          // activeのときだけ行列の更新を実行する
          this.currentTRS.mat("localS").localScale(Math.pow(10, d.getValue("scale")));
          this.currentTRS.mat("localR").localRotation(d.getValue("rotation"));
          this.currentTRS.mat("localT").localTranslation(
            d.getValue("translationX"), d.getValue("translationY")
          );
          this.currentTRS.computeGlobal();
        });
      }
      setParam(params = {}){
        // おかしなものをいじられないようにする. dmpとかいじられるとまずいので。
        const paramList = [
          "mouseScaleFactor", "mouseRotationFactor", "mouseTranslationFactor",
          "stylusScaleFactor", "stylusRotationFactor", "stylusTranslationFactor",
          "touchScaleFactor", "touchRotationFactor", "touchTranslationFactor",
          "multiTouchThreshold"
        ];
        for(const param of Object.keys(params)){
          if (paramList.indexOf(param) < 0) continue;
          this[param] = params[param];
        }
      }
      setFlag(type, flag = true){
        //
        this[`${type}Flag`] = flag;
        return this;
      }
      registTRS(name, trs){
        this.TRSset[name] = trs;
        this.currentTRS = trs;
        this.currentTRSName = name;
        return this;
      }
      setTRS(name){
        this.currentTRS = this.TRSset[name];
        this.currentTRSName = name;
        this.dmp.applyAll("reset");
        return this;
      }
      getTRS(name){
        return this.TRSset[name];
      }
      getCurrentTRSName(){
        return this.currentTRSName;
      }
      convert(){
        // あったら便利かもしれない。
        return this.currentTRS.convert();
      }
      mouseMoveDefaultAction(dx,dy,x,y){
        // 平行移動と回転
        if(this.pointers.length === 0) return;
        const btn = this.pointers[0].button;
        if(btn === 0){
          // 左で両方やる
          if(this.translationFlag){
            this.dmp.action("translationX", dx * this.mouseTranslationFactor);
            this.dmp.action("translationY", dy * this.mouseTranslationFactor);
          }
          if(this.rotationFlag){
            this.dmp.action("rotation", dx * this.mouseRotationFactor);
          }
        }
      }
      touchSwipeAction(dx, dy, x, y, px, py){
        // Interactionサイドの実行内容を書く。
        // dx,dyが変位。
        if(this.translationFlag){
          this.dmp.action("translationX", dx * this.stylusTranslationFactor);
          this.dmp.action("translationY", dy * this.stylusTranslationFactor);
        }
        if(this.rotationFlag){
          this.dmp.action("rotation", dx * this.stylusRotationFactor);
        }
        if(this.scaleFlag){
          this.dmp.action("scale", dx * this.stylusScaleFactor);
        }
      }
      touchStartDefaultAction(){
        // マルチタッチ時に色々設定する
        if(this.pointers.length === 1){
          this.multiTouchStump = window.performance.now();
        }
        if(this.pointers.length === 2){
          this.setFlag("translation", true);
          const elapsedTime = window.performance.now() - this.multiTouchStump;
          // 同時タッチで回転、ディレイタッチで拡縮
          if(elapsedTime < this.multiTouchThreshold){
            this.setFlag("rotation", true);
          }else{
            this.setFlag("scale", true);
          }
        }
      }
      touchEndDefaultAction(){
        if(this.pointers.length === 0){
          this.multiTouchStump = 0;
          this.setFlag("translation", false);
          this.setFlag("rotation", false);
          this.setFlag("scale", false);
        }
      }
      touchPinchInOutAction(diff, ratio, x, y, px, py){
        // diffは距離の変化。正の場合大きくなる。ratioは距離の比。
        // タッチで拡縮やるならこれを使いましょう
        if(this.scaleFlag){
          this.dmp.action("scale", diff * this.touchScaleFactor);
        }
      }
      touchMultiSwipeAction(dx, dy, x, y, px, py){
        // dx,dyは重心の変位。
        // タッチで平行移動やるならこれを使いましょう
        if(this.translationFlag){
          this.dmp.action("translationX", dx * this.touchTranslationFactor);
          this.dmp.action("translationY", dy * this.touchTranslationFactor);
        }
      }
      touchRotateAction(angle){
        // 回転
        if(this.rotationFlag){
          this.dmp.action("rotation", angle * this.touchRotationFactor);
        }
      }
      wheelAction(e){
        // 画面が一緒に動くのを防ぐ
        e.preventDefault();
        this.dmp.action("scale", -e.deltaY * this.mouseScaleFactor);
      }
      update(){
        this.dmp.execute();
        this.dmp.applyAll("update");
      }
      keyDownAction(e){
        // キーが押されたとき
        switch(e.code){
          case "Space": this.setFlag("translation", true); break;
          case "KeyR": this.setFlag("rotation", true); break;
          case "KeyS": this.setFlag("scale", true); break;
        }
        this.setFlag(e.code, true);
      }
      keyUpAction(e){
        // キーが離れた時
        switch(e.code){
          case "Space": this.setFlag("translation", false); break;
          case "KeyR": this.setFlag("rotation", false); break;
          case "KeyS": this.setFlag("scale", false); break;
        }
      }
      doubleClickAction(){
        // ダブルクリック時。
        this.currentTRS.init();
      }
      doubleTapAction(){
        // ダブルタップ時。
        this.currentTRS.init();
      }
      config(name, params = {}){
        // nameの候補："rotation", "scale", "translationX", "translationY"
        // たとえばscaleをいじるなら CC.config("scale",{threshold:0.1}); とかする
        this.dmp.config(name, params);
      }
      isActive(){
        return this.dmp.isActive();
      }
    }

    // evenlySpacing. 均等割り。
    // pointsを改変する形であり、返すわけではない。
    // partitionが指定されている場合、minLengthが指定されていても無視して、その個数になるように塩梅する。
    // partitionが未定義の場合はfisceToyBoxと一緒でminLengthに従う。
    // つまり両方未定義の場合はminLength=1で今まで通り。
    // 逆に両方定義済みならpartitionが優先される。partitionは1以上になるように修正される場合がある。
    // showDetail:trueの場合、戻り値は{minL,maxL}が計算された値で返る。
    // falseの場合はどっちもlが返る。要するに雑ということ。
    function evenlySpacing(points, options = {}){
      const {partitionType = "custom", partition, minLength = 1, closed = false, showDetail = false} = options;

      // closedの場合はおしりに頭を付ける
      // そして最後におしりを外す
      const q = points.slice();
      if(closed){ q.push(q[0].copy()); }

      // まず全長を計算する
      let totalLength = 0;
      let N = 0;
      let l = 0;
      for(let i=0; i<q.length-1; i++){ totalLength += q[i].dist(q[i+1]); }

      if(partitionType !== 'custom'){
        // partitionTypeにcustom以外の値が指定されている場合、auto,even,oddに応じてNとlを決める。
        const pointCount = points.length;
        N = (closed ? pointCount : pointCount-1);
        switch(partitionType){
          case "auto": break;
          case "even":
            if(N % 2 === 1){ N++; } break;
          case "odd":
            if(N % 2 === 0){ N++; } break;
          default:
            console.error("use auto/even/odd/custom type.");
            return null;
        }
        l = totalLength/N;
      }else if(partition !== undefined){
        // 'custom'で、かつpartitionが定義されている場合は、それでNを決めてlはそれとtotalLengthで決める
        N = Math.max(1, Math.floor(partition));
        l = totalLength/N;
      }else{
        // partitionも未定義の場合、minLengthを使う。デフォルトは1. これでNを決めてそこからlを決める。
        N = Math.floor(totalLength/minLength) + 1;
        l = totalLength/N;
      }

      // lを基準の長さとして分けていく。まず頭を採用する。次の点と差を取る。これの累積を
      // 取っていってlを超えるようならそこで比率を計算しlerpして加えて差分を新しい
      // elapsedとする。
      let elapsed = 0;
      const prev = q[0].copy();
      const next = new Vecta();
      const result = [q[0]];
      for(let i=1; i<q.length; i++){
        next.set(q[i]);
        const d = prev.dist(next);
        if(elapsed + d < l){
          elapsed += d;
          prev.set(next);
          continue;
        }
        // prevとnextをratio:(l-elapsed)/dで分割。

        // この時点でelapsedはlより小さいことが想定されている。が...
        // 厳密にやるならelapsed+d>=lであるからして
        // (l*m-elapsed)/dによるlerpをelapsed+d>=m*lであるすべてのmに対して実行し
        // elapsedにd-m*lを足して終わりにする. m*l <= elapsed+d < (m+1)*lなので
        // 0<=elapsed+d-m*l<lである。
        // 数学のお時間です。
        // mの想定される上限値というのはおおよそ(elapsed+d)/lですが、
        // elapsedはl以下が想定されているし、dはtotalLength以下。
        // そしてd/lというのはtotalLength/lで抑えられる。これは何か。Nである。つまり？
        // mがN+1より大きくなることは「ありえない」。安全のためN+2をとっても、
        // せいぜいそのくらい。だからm>N+2になったらbreakしていい。
        // 無限ループにはならない。その場合はもうelapsedを0にしよう。
        let m=1;
        while(elapsed + d >= m*l){
          const newPoint = prev.lerp(next, (m*l - elapsed)/d, true);
          result.push(newPoint);
          m++;
          if(m > N+2) break;
        }
        elapsed += d-(m-1)*l;
        if(m > N+2) elapsed = 0;
        prev.set(next);
      }
      // 最後の点が入ったり入んなかったりするのがめんどくさい。
      // そこで
      // 最後の点についてはもう入れてしまって
      // 末尾とその一つ前がl/2より小さいときにカットする。
      result.push(q[q.length-1].copy());
      if(result[result.length-1].dist(result[result.length-2]) < l/2){
        result.pop();
      }
      // closedの場合は末尾をカットする
      if(closed){ result.pop(); }

      points.length = 0;
      points.push(...result);

      if(showDetail){
        let minL = Infinity;
        let maxL = -Infinity;
        for(let i=0; i<points.length; i++){
          if(!closed && i===points.length-1) break;
          const d = points[i].dist(points[(i+1)%points.length]);
          minL = Math.min(d, minL);
          maxL = Math.max(d, maxL);
        }
        console.log(`minL:${minL}, maxL:${maxL}`);
        // showDetailの場合はきちんと計算して返す
        return {minL, maxL};
      }
      // そうでない場合は単純にlを返す。まあそこまで外れてはいない。
      return {minL:l, maxL:l};
    }
    // これで決定版でいいと思います。

    function evenlySpacingAll(contours, options = {}){
      for(const contour of contours){
        evenlySpacing(contour, options);
      }
    }

    // クワドベジエライズ
    // 中点を取り、もともとの点を制御点とする
    // openの場合は0のみ残し、0-1点と直線でつなぐ
    // そしてL'-LとLを直線でつなぐ
    // closedの場合は0-1からスタートし、最後に0=Lを制御点とし、L'-Lと0-1をベジエでつなぐ
    // 感じですね。
    // これも改変なので、返す形ではない。
    function quadBezierize(points, options = {}){
      const {detail = 4, closed = false} = options;
      const subPoints = [];
      for(let i=0; i<points.length-1; i++){
        subPoints.push(points[i].lerp(points[i+1], 0.5, true));
      }
      if (closed) {
        subPoints.push(points[points.length-1].lerp(points[0], 0.5, true));
      }
      const result = [];
      if (!closed) {
        result.push(points[0]);
        result.push(subPoints[0]);
        for(let k=1; k<subPoints.length; k++){
          const p = subPoints[k-1];
          const q = points[k];
          const r = subPoints[k];
          for(let m=1; m<=detail; m++){
            const t = m/detail;
            result.push(new Vecta(
              (1-t)*(1-t)*p.x + 2*t*(1-t)*q.x + t*t*r.x,
              (1-t)*(1-t)*p.y + 2*t*(1-t)*q.y + t*t*r.y,
              (1-t)*(1-t)*p.z + 2*t*(1-t)*q.z + t*t*r.z
            ));
          }
        }
        result.push(points[points.length-1]);
      } else {
        result.push(subPoints[0]);
        for(let k=1; k<=subPoints.length; k++){
          const p = subPoints[k-1];
          const q = points[k%subPoints.length];
          const r = subPoints[k%subPoints.length];
          for(let m=1; m<=detail; m++){
            const t = m/detail;
            if(m===detail&&k===subPoints.length)continue;
            result.push(new Vecta(
              (1-t)*(1-t)*p.x + 2*t*(1-t)*q.x + t*t*r.x,
              (1-t)*(1-t)*p.y + 2*t*(1-t)*q.y + t*t*r.y,
              (1-t)*(1-t)*p.z + 2*t*(1-t)*q.z + t*t*r.z
            ));
          }
        }
      }
      points.length = 0;
      points.push(...result);
    }

    function quadBezierizeAll(contours, options = {}){
      for(const contour of contours){
        quadBezierize(contour, options);
      }
    }

    // smoothing.
    // customの場合はminLengthを使う。それ以外の場合は点の個数を使う。
    // auto,even,oddの場合は、間隔の個数が偶数や奇数になるように点の数に基づいて指定する。
    // factorはcustomの場合はminLengthをそれで割る。autoなどの場合は掛ける。closedは共通。以上。
    function smoothing(points, options = {}){
      const {partitionType = 'custom', minLength = 1, closed = false, detail = 4, factor = 0.5, showDetail = false} = options;

      if(partitionType !== 'custom'){
        const pointCount = points.length;
        let properPartition = (closed ? pointCount : pointCount-1);
        switch(partitionType){
          case 'auto': break;
          case 'even': if(properPartition % 2 === 1){ properPartition++; } break;
          case 'odd': if(properPartition % 2 === 0){ properPartition++; } break;
          default:
            console.error("use auto/even/odd/custom type.");
            return false;
        }
        evenlySpacing(points, {partition:properPartition*factor, closed, showDetail});
        quadBezierize(points, {detail, closed});
        evenlySpacing(points, {partition:properPartition, closed, showDetail});
      }else{
        evenlySpacing(points, {minLength:minLength/factor, closed, showDetail});
        quadBezierize(points, {detail, closed});
        evenlySpacing(points, {minLength:minLength, closed, showDetail});
      }
      return true;
    }

    // smoothingAll.
    function smoothingAll(contours, options = {}){
      for(const contour of contours){
        smoothing(contour, options);
      }
    }

    // 連続する点しか見ない簡易版です
    function mergePoints(points, options = {}){
      const {threshold = 0.000001, closed = false, showDetail = false} = options;

      let middlePointCount = 0;
      let tailPointCount = 0;

      for(let i = points.length-1; i >= 1; i--){
        const p = points[i];
        const q = points[i-1];
        const d = p.dist(q);
        if (d < threshold){
          middlePointCount++;
          if(showDetail){ console.log(`middle merged: ${d}`); }
          points.splice(i,1);
        }
      }
      if (closed) {
        // 頭に戻る場合はそれも排除する
        const d = points[0].dist(points[points.length-1]);
        if (d < threshold) {
          tailPointCount++;
          if(showDetail){ console.log(`tail merged: ${d}`); }
          points.pop();
        }
      }
      if(showDetail){
        console.log(`middle: ${middlePointCount} merged | tail: ${tailPointCount} merged`);
      }
    }

    // こっちも。なお、頂点のマージはこれとは別に用意したいところですね。mergeVertices？
    function mergePointsAll(contours, options = {}){
      for(let contour of contours) {
        mergePoints(contour, options);
      }
    }

    // 実験機能。特にバグが無いならparseDataに取って替えられます。
    // 3次元にも対応できるSVG翻訳機です。
    // dataは別でいいだろ。必須なんだから別にすべきだろ。
    function parseSVG(data = `M 0 0`, options = {}){
      const {dimension = 2, bezierDetail2 = 8, bezierDetail3 = 5, arcDetail = 8,  parseScale = 1, lineSegmentLength = 1} = options;
      // こうしないと...厳密にはタブとかも で置き換えないとまずいか。ん～...
      const cmdData = data.replaceAll(`\t`, ' ').replaceAll('\n', ' ').split(" ").map(s => s.trim()).filter(s => s.length > 0);
      const result = [];
      const subData = [];

      // dimensionによって要求される数の個数が違う。なお省略不可。
      // 個人的には,を使って省略できるようになってもいいとは思ってるけどね。
      // M: 2/3
      // L: 2/3
      // Q: 4/6
      // C: 6/9
      // A: 5/7
      // Z: 0/0
      // スマートな方法で書き直そうかと思ったけれど、冷静に考えたら、
      // 最後がalphabetで終わるかそうでないかの場合分けが絶望的に面倒だなこれ...やめよ。
      const paramCount = {'M':[2,3], 'L':[2,3], 'Q':[4,6], 'C':[6,9], 'A':[5,7], 'Z':[0,0]};
      const commands = [];
      for(let i=0; i<cmdData.length; i++){
        const command = cmdData[i].match(/[A-Z]{1}/);
        if(command !== null){
          const count = paramCount[command][dimension-2]; // 0か1.
          const params = cmdData.slice(i+1, i+1+count).map(n => Number(n)).map((x) => parseScale * x);
          if(params.some((n) => isNaN(n))){ console.error(`parseSVG: None Error!!`); }
          commands.push({cmd:command[0], params});
        }
        // 別にiを増やす必要は無い。勝手にスルーされる。
      }

      const lastPoint = Vecta.create();

      for(let i=0; i<commands.length; i++){
        const {cmd, params} = commands[i];
        switch(cmd){
          case 'M':
            if (subData.length>0) result.push(subData.slice());
            subData.length = 0;
            subData.push(Vecta.create(params));
            break;
          case 'L':
            const nextPointL = Vecta.create(params);
            const lineLengthL = lastPoint.dist(nextPointL);
            // 細かいことだけどスタートをlineSegmentLengthにしないと点が重複してしまうんだよな
            // これ以降のLメソッドもすべて修正してある
            for(let lengthSum = lineSegmentLength; lengthSum<lineLengthL; lengthSum += lineSegmentLength){
              subData.push(lastPoint.lerp(nextPointL, lengthSum/lineLengthL, true));
            }
            subData.push(nextPointL);
            break;
          case 'Q':
            const ctrQ = Vecta.create(params.slice(0, dimension));
            const nextPointQ = Vecta.create(params.slice(dimension, 2*dimension));
            for(let k=1; k<=bezierDetail2; k++){
              const t = k/bezierDetail2;
              const vectorQ = lastPoint.mult((1-t)*(1-t), true).addScalar(ctrQ, 2*t*(1-t)).addScalar(nextPointQ, t*t);
              subData.push(vectorQ);
            }
            break;
          case 'C':
            const ctrC0 = Vecta.create(params.slice(0, dimension));
            const ctrC1 = Vecta.create(params.slice(dimension, 2*dimension));
            const nextPointC = Vecta.create(params.slice(2*dimension, 3*dimension));
            for(let k=1; k<=bezierDetail3; k++){
              const t = k/bezierDetail3;
              const vectorC = lastPoint.mult((1-t)*(1-t)*(1-t), true).addScalar(ctrC0, 3*t*(1-t)*(1-t)).addScalar(ctrC1, 3*t*t*(1-t)).addScalar(nextPointC, t*t*t);
              subData.push(vectorC);
            }
            break;
          case 'A':
            // arcToのような円弧
            const ctrA = Vecta.create(params.slice(0, dimension));
            const nextPointA = Vecta.create(params.slice(dimension, 2*dimension));
            const radius = Math.min(params[2*dimension], lastPoint.dist(ctrA), ctrA.dist(nextPointA));
            const dir01 = ctrA.sub(lastPoint, true).normalize();
            const dir12 = nextPointA.sub(ctrA, true).normalize();

            // ここは絶対値だ。なぜ絶対値かと言えば、回転を軸ベクトルでやるようになったからだ。
            // だから符号付きだと相殺してバグってしまうのだ。angleBetweenだ。
            const angle = dir01.angleBetween(dir12);
            const middleA0 = ctrA.addScalar(dir01, -radius, true);
            const middleA1 = ctrA.addScalar(dir12, radius, true);
            // p2 -> middle0 -> middle1 -> r2の順に訪問する。
            const u = dir01.mult((
              Math.abs(angle) < Number.EPSILON ? 2*radius/arcDetail : 2*radius*Math.sin(angle*0.5/arcDetail)/Math.tan(angle*0.5)
            ), true);
            // 3次元でも使えるようにするには軸ベクトルの計算が必要になる
            // 回転方向はdir01 cross dir12で決める。0の場合は便宜上0,0,1とする。
            const rotationAxis = dir01.cross(dir12, true);
            //rotationAxis.show(true);
            if(rotationAxis.magSq() < 1e-12){ rotationAxis.set(0,0,1); }
            u.rotate(rotationAxis, angle*0.5/arcDetail);
            // ここからだが、MCSと違ってp2 -> middle0は直線で、detailが要るんで、Lとみなす。
            const preLength = lastPoint.dist(middleA0);
            for(let lengthSum = lineSegmentLength; lengthSum<preLength; lengthSum += lineSegmentLength){
              subData.push(lastPoint.lerp(middleA0, lengthSum/preLength, true));
            }
            subData.push(middleA0);
            // 円弧
            const curPoint = middleA0.copy();
            for(let k=1; k<arcDetail; k++){
              curPoint.add(u);
              subData.push(curPoint.copy());
              u.rotate(rotationAxis, angle/arcDetail);
            }
            subData.push(middleA1);
            // 直線
            const postLength = middleA1.dist(nextPointA);
            for(let lengthSum = lineSegmentLength; lengthSum<postLength; lengthSum += lineSegmentLength){
              subData.push(middleA1.lerp(nextPointA, lengthSum/postLength, true));
            }
            subData.push(nextPointA);
            break;
          case 'Z':
            // 最初の点を追加するんだけど、subData[0]を直接ぶち込むと
            // 頭とおしりが同じベクトルになってしまうので、
            // copy()を取らないといけないんですね
            // Lでつなぎます。
            const nextPointZ = subData[0].copy();
            const lineLengthZ = lastPoint.dist(nextPointZ);
            for(let lengthSum = lineSegmentLength; lengthSum<lineLengthZ; lengthSum += lineSegmentLength){
              subData.push(lastPoint.lerp(nextPointZ, lengthSum/lineLengthZ, true));
            }
            subData.push(nextPointZ);
            break;
        }
        lastPoint.set(subData[subData.length-1]);
      }
      // Mが出てこない場合はパス終了
      result.push(subData.slice());
      return result;
    }

    // 閉曲線(closed)前提
    // 色々考えた結果evenlyは2回やるのがいいということになった。
    // 返すのはVectaの閉路の配列の配列
    function getSVGContours(params = {}){
      const {
        svgData = "M 0 0 L 1 0 L 1 1 L 0 1 Z", scaleFactor = 200,
        bezierDetail2 = 8, bezierDetail3 = 5, lineSegmentLengthRatio = 1/64,
        minLengthRatio = 1/50, mergeThresholdRatio = 1e-9, showDetail = false
      } = params;
      const svgContours = parseSVG(svgData, {
        parseScale:scaleFactor,
        bezierDetail2:bezierDetail2, bezierDetail3:bezierDetail3,
        lineSegmentLength:scaleFactor*lineSegmentLengthRatio
      });

      mergePointsAll(svgContours, {threshold:scaleFactor*mergeThresholdRatio, closed:true, showDetail});
      evenlySpacingAll(svgContours, {minLength:scaleFactor*minLengthRatio, closed:true, showDetail});
      mergePointsAll(svgContours, {threshold:scaleFactor*mergeThresholdRatio, closed:true, showDetail});
      evenlySpacingAll(svgContours, {minLength:scaleFactor*minLengthRatio, closed:true, showDetail});

      return svgContours;
    }

    // font.getPath()で得られるパスデータのcommandプロパティをテキストに
    // 翻訳する。本来は不要かもしれないがこれによりこれとは別の汎用関数が
    // 利用可能になるのでこういった手順を踏んでいる。
    // バグ対応！
    // 全部閉路なのでZは要らないですね...
    // というかまあこれでいいでしょう。なお、前後の半角はトリミングされるようです。
    // CがQと一緒になってたので直しました。Cめったに出てこないんで間違えても仕方ないですね。
    function parseCmdToText(cmd){
      let result = "";
      //for(let i=0; i<cmd.length-1; i++){
      for(let i=0; i < cmd.length; i++){
        const command = cmd[i];
        const {x, y, x1, y1, x2, y2} = command;
        switch(command.type){
          case "M":
            result += `M ${x} ${y} `;
            break;
          case "Q":
            result += `Q ${x1} ${y1} ${x} ${y} `;
            break;
          case "L":
            result += `L ${x} ${y} `;
            break;
          case "C":
            result += `C ${x1} ${y1} ${x2} ${y2} ${x} ${y} `;
            break;
          case "Z":
            result += `Z `;
            break;
          }
        }
      //result += "Z";
      return result;
    }

    // これVectaの配列であるcontourの配列であるcontoursが対象
    // 何が言いたいかというと2次元想定なのです
    // 汎用性を考えると厳しいがtextContoursならこれで充分
    function getBoundingBoxOfContours(contours){

      let _minX = Infinity;
      let _minY = Infinity;
      let _maxX = -Infinity;
      let _maxY = -Infinity;

      for(let contour of contours){
        for(let p of contour){
          _minX = Math.min(p.x, _minX);
          _minY = Math.min(p.y, _minY);
          _maxX = Math.max(p.x, _maxX);
          _maxY = Math.max(p.y, _maxY);
        }
      }
      return {x:_minX, y:_minY, w:_maxX-_minX, h:_maxY-_minY};
    }

    // こっちも2次元想定の内容ですね
    // 要はzがすべて0なら汎用性はあるということ
    function alignmentContours(contours, options = {}){
      const {
        position = {x:0,y:0}, alignV = "center", alignH = "center"
      } = options;

      const tb = getBoundingBoxOfContours(contours);

      const factorW = (alignV === "left" ? 0 : (alignV === "right" ? 1 : 0.5));
      const factorH = (alignH === "top" ? 0 : (alignH === "bottom" ? 1 : 0.5));
      const deltaX = tb.x+ tb.w*factorW - position.x;
      const deltaY = tb.y + tb.h*factorH - position.y;

      for(const contour of contours){
        for(const p of contour){
          p.x -= deltaX;
          p.y -= deltaY;
        }
      }
    }

    // fontはopentypeのparseでarrayBufferをparseした結果としてのfont objectであります。
    // ちなみにITALICとかはfont-familyの話です。こっちは関係ない！
    function getTextContours(params = {}){
      const {
        font, targetText = "A", textScale = 320, position = {x:0,y:0},
        alignV = "center", alignH = "center",
        bezierDetail2 = 8, bezierDetail3 = 5, lineSegmentLengthRatio = 1/64,
        minLengthRatio = 1/50, mergeThresholdRatio = 1e-9, showDetail = false,
        separateLetter = false, separateLine = false, textLeadingRatio = 1.25
      } = params;

      // ここをgetPathにするかgetPathsにするかという話。
      // さらに行ごとに場合も考える必要がある。
      // アイデアとしてはalignmentContoursは最初"left","top"で実行し
      // textLeadingに従って左上詰めで用意したうえで全体のcontoursまでもっていき
      // 以降は指定されたalignV,alignHでいじればいいんじゃないかと思う。

      const texts = targetText.split("\n");
      // 一応、中身がない場合。
      if(texts.length === 0){ return [[]]; }
      const indents = new Array(texts.length);
      indents.fill(0);
      for(let i=0; i<texts.length; i++){
        const eachText = texts[i];
        for(let k=0; k<eachText.length; k++){
          if(eachText[k] === ' '){ indents[i] += textScale*0.5; }
          else if(eachText[k] === '　'){ indents[i] += textScale; }
          else{ break; }
        }
      }

      // 全部Pathsでやればすべてに対応できる。それでいいだろ。
      const textContoursLines = [];
      for(let i=0; i<texts.length; i++){
        const paths = font.getPaths(texts[i], 0, 0, textScale);
        const textContoursLetters = [];
        for(let k=0; k<paths.length; k++){
          const cmd = paths[k].commands;
          const cmdText = parseCmdToText(cmd);
          // スペースの場合...parseDataをいじってもいいだろうが、
          // 多分無視するのが一番いい
          // getPathsはスペースも含めて位置を調整してくれるのでそこは問題ない
          if(cmdText==="Z") continue;
          const letterContours = parseSVG(cmdText, {
            bezierDetail2:bezierDetail2, bezierDetail3:bezierDetail3,
            lineSegmentLength:lineSegmentLengthRatio*textScale
          });
          textContoursLetters.push(letterContours);
        }
        textContoursLines.push(textContoursLetters);
      }
      // lineごとにcontourの集合にまとめる
      const contoursLines = new Array(texts.length);
      for(let i=0; i<texts.length; i++){
        contoursLines[i] = textContoursLines[i].flat();
        alignmentContours(contoursLines[i], {position:{x:0,y:0}, alignV:"left", alignH:"top"});
      }
      // textReadingRatioを計算してアラインメントする
      let currentYOffset = 0;
      for(let i=0; i<texts.length; i++){
        const ctrs = contoursLines[i];
        // からっぽのときは...
        if(ctrs.length === 0){
          // textScaleを暫定的なbd.hとみなし、それを使うことにする。
          currentYOffset += textScale * textLeadingRatio;
          continue;
        }
        // indentを反映させる
        alignmentContours(ctrs, {position:{x:indents[i], y:currentYOffset}, alignV:"left", alignH:"top"});
        const bd = getBoundingBoxOfContours(ctrs);

        currentYOffset += bd.h * textLeadingRatio;
      }
      // 全体のflatをする。以降は従来の処理。
      const allContours = contoursLines.flat();

      alignmentContours(allContours, {position, alignV, alignH});

      mergePointsAll(allContours, {
        threshold:mergeThresholdRatio*textScale, closed:true, showDetail
      });
      evenlySpacingAll(allContours, {
        minLength:minLengthRatio*textScale, closed:true, showDetail
      });

      if(separateLetter && separateLine){
        // 行ごとに、文字ごとに分かれたcontoursが入っている。一番ネストが深い。
        return textContoursLines;
      }
      if(separateLetter && !separateLine){
        // 文字ごとバラバラで返る。行については分かれてない。
        return textContoursLines.flat();
      }
      if(!separateLetter && separateLine){
        // 行ごとに分かれているが行ごとにcontour配列になっており文字ごとにはなってない
        return contoursLines;
      }

      // で、両方falseのケース
      return allContours;
    }

    // createFSS.
    // フルネセレのシステム。入力点列は少なくとも1階微分可能程度の滑らかさがあることが要求される。それなら綺麗に出力される。
    // 滑らかに変化する座標系の列をクォータニオン配列もしくはトランスフォーム行列の配列（output:'mt4'）で出力する。
    // 注意：closedの場合、頭とおしりは重複して用意しないこと。
    // pointsはVecta配列
    // output: qの場合はquarternion配列が返る。mt4の場合はmt4配列が返る。
    // yUpにします。つまり曲線方向はy軸正方向。真上に行く。x,y,z -> z,x,yとなる。
    // 解説
    // closedの場合に何をしてるかというと、まず点列に頭とおしりを重複で用意しないことを要請したうえで、
    // 最後までやったあとで頭の点に一旦戻って0-1のFSSを「そこまでの流れに基づいて」計算したものを余分に1個追加してるんですね。
    // そのうえでそれと正規の0番を比較してずれを検出、それに基づいて全体のFSSをちょっとずつ回すんですね。
    // それによって結果的に頭とおしりが滑らかにつながり、くびれができなくなる。余分な点は最後に破棄されます。
    // なおnon-closedの場合は末尾だけ計算を避け、処理の後で末尾に関しては1個前をコピーして付け加えていますね。
    // 結果的に、入力点列と「同じ長さ」のQ/MT4列が生成されるというわけです。
    // ※もしContourクラスでclosedの場合、破棄する必要は無く、普通に最後まで計算し、同じように修正して吐き出す、でいいと思います。
    function createFSS(points, options = {}){
      const {closed = false, showDetail = false, output = 'q'} = options;

      const y0 = points[1].sub(points[0], true).normalize();
      const z0 = Vecta.getOrtho(y0);
      const x0 = y0.cross(z0, true);

      const result = [Quarternion.getFromAxes(x0, y0, z0)]; // ここ修正したらおかしいでしょ
      const currentTangent = y0.copy();

      // closedの場合に最初の点と重複させる（意図的に）
      for(let i=1; i <= points.length; i++){
        // non-closedの場合は直前で切る
        if(!closed && i === points.length-1) break;
        // closedの場合は最終的に始点を参照する
        const nextTangent = points[(i+1)%points.length].sub(points[i%points.length], true).normalize();
        const axis = currentTangent.cross(nextTangent, true);
        if(axis.magSq() < Number.EPSILON){
          result.push(result[result.length-1].copy());
          currentTangent.set(nextTangent);
          continue;
        }else{
          axis.normalize();
          // axisのまわりに回転させる角度の計算
          const differenceAngle = currentTangent.angleBetween(nextTangent, axis);
          // globalRotateを使う。q0は直前でしたね。バカ...
          const q0 = result[result.length-1];
          const q1 = q0.globalRotate(axis, differenceAngle, true);

          result.push(q1);
          currentTangent.set(nextTangent);
        }
      }

      if(!closed){
        // 同じものを重複して置く
        result.push(result[result.length-1].copy());
      }

      if(closed){
        const diff = result[0].conj(true).multQ(result[result.length-1]);
        // x,y成分が0（ほぼ0）ですね。OKです。角度...
        if(showDetail){ console.log(`difference of begin~end: ${diff.show()}`); }

        // ああそうか
        // まず角度の算出にはtheta/2なので2倍すると
        // そんでもってマイナスで正解だと
        // OKです
        // TAUに近い場合におかしくなるのを防ぐために、wが負の時は-1を掛ける
        if(diff.w < 0){ diff.mult(-1); }
        const diffAngle = Math.atan2(diff.y, diff.w)*2;
        if(showDetail){ console.log(`angle difference: ${diffAngle}`); }
        // そういうわけでこれを...600で割って...
        // i番を-i*diffAngle/600だけzの周りに回す。ローカルで。
        for(let i=0; i<=points.length; i++){
          result[i].localRotate(0,1,0,-i*diffAngle/points.length);
        }
        // 末尾は要らないので弾く
        result.pop();
      }

      // じゃあmt4用意するか。
      if(output === 'q'){ return result; }
      if(output === 'mt4'){
        const resultMatrices = [];
        for(let i=0; i<points.length; i++){
          resultMatrices.push(MT4.getTranslation(points[i]).localRotationQ(result[i]));
        }
        return resultMatrices;
      }
      // デフォルト。outputが変な定義の場合もq扱いとする。
      return result;
    }

    // MCS, scribbleFillのためのユーティリティ一覧

    function _getCenterOfContour(contour = []){
      if(contour.length === 0){
        return Vecta.create(0,0);
      }
      const L = contour.length;
      const xs = contour.map(v=>v.x);
      const ys = contour.map(v=>v.y);
      const xSum = xs.reduce((x0,x1)=>x0+x1);
      const ySum = ys.reduce((y0,y1)=>y0+y1);
      return Vecta.create(xSum/L, ySum/L);
    }

    function _getCenterOfContours(contours = []){
      if(contours.length === 0){
        return Vecta.create(0,0);
      }
      const L = contours.length;
      const centers = contours.map((contour) => _getCenterOfContour(contour));
      const centerSum = centers.reduce((c0,c1) => c0.add(c1, true));
      centerSum.div(L);
      return centerSum;
    }

    function _getBoundingCircleOfContour(contour = []){
      if(contour.length === 0){
        return {r:0, c:Vecta.create(0,0)};
      }
      const c = _getCenterOfContour(contour);
      const rs = contour.map((v) => v.dist(c));
      const rMax = Math.max(...rs);
      return {r:rMax, c:c};
    }

    function _getBoundingCircleOfContours(contours = []){
      if(contours.length === 0){
        return {r:0, c:Vecta.create(0,0)};
      }
      const c = _getCenterOfContours(contours);
      const vectors = contours.flat();
      const rs = vectors.map(v => v.dist(c));
      const rMax = Math.max(...rs);
      return {r:rMax, c:c};
    }

    // 列挙版。まあ分けるのではなくまとめた方がいいだろうね。
    function _getCrossPoint(a, b, c, d, threshold = Number.EPSILON){
      const calcDet = (_a, _b, _c, _d) => {
        return (_a.x - _b.x)*(_c.y - _d.y) - (_a.y - _b.y)*(_c.x - _d.x);
      }
      const divider = calcDet(a,b,c,d);
      const ratioA = calcDet(a,c,c,d)/divider;
      const ratioC = calcDet(a,c,a,b)/divider;
      const intersectionA = a.lerp(b, ratioA, true);
      const intersectionC = c.lerp(d, ratioC, true);
      // いいよ別に
      // 平行な場合だけ弾いて
      // 平行でないなら
      // 用途の都合上、負だとまずい場合に弾く形でいいかと思います。

      // dividerが0になるのはa-bとc-dが平行の場合。この場合算出不可能となる。
      if(Math.abs(divider) < threshold){ return {flag:'invalid'}; }

      // pには交差点を入れる
      const flag = (ratioA < 0 || ratioC < 0 ? 'disjoint' : 'cross');
      return {
        flag:flag, intersections:[
          {type:"insert_ab", p:intersectionA, ratio:ratioA},
          {type:"insert_cd", p:intersectionC, ratio:ratioC}
        ]
      }
    }

    function _getIntersectionVectors(contours = [], angle = -Math.PI*0.25, gap = 6){
      if(contours.length === 0){
        return [];
      }
      // step0: bdCircleを取る
      // step1: angle+90°の逆方向radius*2に起点を取る(p)
      // step2: 法線単位ベクトルを取る(n)
      // step3: 直交するベクトルも取る(u)
      // step4: index列を作る
      // step5: それを元に端点列を作る
      // step6: 交点を取得して整数単位でぶち込む
      // step7: ratioでsortする
      // step8: 出力
      const boundingCircle = _getBoundingCircleOfContours(contours);

      const {r, c} = boundingCircle;
      const u = Vecta.create(Math.cos(angle), Math.sin(angle));
      const n = Vecta.create(Math.cos(angle+Math.PI*0.5), Math.sin(angle+Math.PI*0.5));
      const p = Vecta.create(c.x - n.x * r * 2, c.y - n.y * r * 2);
      const indexedContours = [];
      let minIndex = Infinity;
      let maxIndex = -Infinity;
      for(const contour of contours){
        const result = [];
        for(let i=0; i<contour.length; i++){
          const v = contour[i];
          const index = Math.floor(v.copy().sub(p).dot(n)/gap);
          result.push({v, index});
          minIndex = Math.min(minIndex, index);
          maxIndex = Math.max(maxIndex, index);
        }
        indexedContours.push(result);
      }
      minIndex--;
      maxIndex++;

      const intersections = [];
      for(let k=minIndex; k<=maxIndex; k++){ intersections[k] = []; }
      const lineEdges = [];
      for(let k=minIndex; k<=maxIndex; k++){
        const q = n.copy().mult(gap*k).add(p);
        const from = q.copy().add(u.x*r*2, u.y*r*2);
        const to = q.copy().add(-u.x*r*2, -u.y*r*2);
        lineEdges[k] = {from, to};
      }

     const registIntersections = (a, b, m, n) => {
       // m<n前提
        if(m===n){ return; }
        for(let k=m+1; k<=n; k++){
          const {from, to} = lineEdges[k];
          const res = _getCrossPoint(from, to, a, b);
          if(res.flag === 'invalid'){ continue; }
          const targetInfo = res.intersections[0];
          intersections[k].push({p:targetInfo.p, ratio:targetInfo.ratio});
        }
      }
      for(const indexedContour of indexedContours){
        for(let i=0; i<indexedContour.length; i++){
          const prev = indexedContour[i];
          const next = indexedContour[(i+1)%indexedContour.length];
          if(prev.index === next.index)continue;
          if(prev.index < next.index){
            registIntersections(prev.v, next.v, prev.index, next.index);
          }else{
            registIntersections(next.v, prev.v, next.index, prev.index);
          }
        }
      }
      for(let k=minIndex; k<=maxIndex; k++){
        intersections[k].sort((data0, data1) => data0.ratio - data1.ratio);
      }
      const result = [];
      for(let k=minIndex; k<=maxIndex; k++){
        if(intersections[k].length > 0){
          result.push(intersections[k].map(data => data.p));
        }
      }
      return result;
    }

    // Measurable Contours.
    // addで追加してinitで初期化してdisplayで描画
    // displayParallelで並行描画
    class MCS{
      constructor(data = [], dimension = 2){
        this.contours = [];
        this.set(data, dimension);
        this.lengthAmountsArray = [];
        this.totalLengthArray = []; // contourの長さそれぞれの配列
        this.totalLengthAmounts = [];
        this.entireLength = 0; // 全体の長さの総和。totalLengthArrayのreduceSum.
        this.path = null;
        this.init();
      }
      createPath(){
        // contoursをもとにpath2Dを作る
        const path = new Path2D();
        for(let i=0; i<this.contours.length; i++){
          const contour = this.contours[i];
          for(let k=0; k<contour.length; k++){
            const p = contour[k];
            if(k===0){ path.moveTo(p.x, p.y); }else{ path.lineTo(p.x, p.y); }
          }
        }
        this.path = path;
      }
      add(data = [], dimension = 2){
        // 配列だとして0番が数字->そこからベクトルを作る、ベクトル->そのまま使う
        if(data.length === 0) return;
        if(data[0] instanceof Vecta){
          this.contours.push(data);
          return this;
        }
        if(typeof data[0] === 'number'){
          const contour = [];
          for(let k=0; k<data.length; k+=dimension){
            contour.push(Vecta.create(data.slice(k, k+dimension)));
          }
          this.contours.push(contour);
        }
        return this;
      }
      set(data = [], dimension = 2){
        // contoursの初期化を実行する。既存のそれに足していくならaddを使う。
        this.contours = [];
        if(data.length === 0) return;
        // data[0]が配列の場合
        if(Array.isArray(data[0])){
          for(let i=0; i<data.length; i++){
            this.add(data[i], dimension);
          }
          return this;
        }
        // data[0]が配列でない、単独contourの場合。
        this.add(data, dimension);
        return this;
      }
      init(){
        this.lengthAmountsArray = [];
        this.totalLengthArray = []; // contourの長さそれぞれの配列
        this.entireLength = 0; // 全体の長さの総和。totalLengthArrayのreduceSum.
        // contoursの各成分に対し、lengthAmountsを作ってセットする。
        for(let k=0; k<this.contours.length; k++){
          const contour = this.contours[k];
          const lengthAmounts = [0];
          let totalLength = 0;
          for(let i=1; i<contour.length; i++){
            const d = contour[i].dist(contour[i-1]);
            totalLength += d;
            lengthAmounts[i] = lengthAmounts[i-1] + d;
          }
          this.lengthAmountsArray.push(lengthAmounts);
          this.totalLengthArray.push(totalLength);
          this.entireLength += totalLength;
        }
        // たとえばcontourが3本の場合、長さは4になる。0,1,2,3. 累積の記録。
        this.totalLengthAmounts = [0];
        for(let k=0; k<this.totalLengthArray.length; k++){
          this.totalLengthAmounts[k+1] = this.totalLengthAmounts[k] + this.totalLengthArray[k];
        }
        // pathを作る
        this.createPath();
        return this;
      }
      mapping(prg){
        // どのcontourのどの頂点までかって言うのを計算する
        // ratioが正の場合に追加すればいいですね
        // たとえば頂点が0,1,2,3,4とある場合に最後がratio=0なら0,1,2,3,4でおわりですが
        // indexが3でratioが0.5なら3と4の中間点を追加するわけです
        const contourCount = this.contours.length;
        const m0 = mapAmount(this.totalLengthAmounts, prg);
        if(m0.index >= contourCount){
          return {index:contourCount-1, contourIndex:this.contours[contourCount-1].length-1, ratio:0};
        }
        const targetContour = this.contours[m0.index];
        const m1 = mapAmount(this.lengthAmountsArray[m0.index], m0.ratio);
        if(m1.index >= targetContour.length-1){
          return {index:m0.index, contourIndex:targetContour.length-1, ratio:0};
        }
        return {index:m0.index, contourIndex:m1.index, ratio:m1.ratio};
      }
      mappingParallel(prg){
        // contourごとに進捗を計算する
        // それぞれについて同じことをする
        const progressData = [];
        for(let i=0; i<this.contours.length; i++){
          const contour = this.contours[i];
          const m = mapAmount(this.lengthAmountsArray[i], prg);
          if(m.index >= contour.length-1){
            progressData.push({index:contour.length-1, ratio:0});
            continue;
          }
          progressData.push({index:m.index, ratio:m.ratio});
        }
        return progressData;
      }
      drawContours(ctx, prg){
        // closedについてですが
        // 使わないことにします
        // 使わない方がすっきりする
        // 構成時にあれする方向で行きましょうね
        const m = this.mapping(prg);
        // contourのうち、m.indexより小さいもの：すべてかく
        // m.indexのところで、m.contourIndexまですべてかく
        // m.contourIndex < contour.length-1であるならば...次のものとratioでlerpして一つ追加する。
        for(let k=0; k<m.index; k++){
          const contour = this.contours[k];
          for(let i=0; i<contour.length; i++){
            const p = contour[i];
            if(i===0){ ctx.moveTo(p.x, p.y); }else{ ctx.lineTo(p.x, p.y); }
          }
        }
        const finalContour = this.contours[m.index];
        for(let i=0; i<=m.contourIndex; i++){
          const p = finalContour[i];
          if(i===0){ ctx.moveTo(p.x, p.y); }else{ ctx.lineTo(p.x, p.y); }
        }
        if(m.contourIndex < finalContour.length-1){
          const left = finalContour[m.contourIndex];
          const right = finalContour[m.contourIndex+1];
          const lerped = left.lerp(right, m.ratio, true);
          //const lerped = left.copy().mult(1-m.ratio).addScalar(right, m.ratio);
          ctx.lineTo(lerped.x, lerped.y);
        }
      }
      drawContoursParallel(ctx, prg){
        const mArray = this.mappingParallel(prg);
        for(let i=0; i<this.contours.length; i++){
          const contour = this.contours[i];
          const m = mArray[i];
          for(let k=0; k<=m.index; k++){
            const p = contour[k];
            if(k===0){ ctx.moveTo(p.x, p.y); }else{ ctx.lineTo(p.x, p.y); }
          }
          if(m.index < contour.length-1){
            const left = contour[m.index];
            const right = contour[m.index+1];
            const lerped = left.lerp(right, m.ratio, true);
            //const lerped = left.copy().mult(1-m.ratio).addScalar(right, m.ratio);
            ctx.lineTo(lerped.x, lerped.y);
          }
        }
      }
      execute(ctx, options = {}, usePath = false){
        // せいぜいruleくらいは作るか
        // defaultはevenoddにするか
        const {commands = ["stroke"], rule = 'evenodd', fillStyle = "", strokeStyle = ""} = options;
        if(fillStyle !== ""){
          ctx.fillStyle = fillStyle;
        }
        if(strokeStyle !== ""){
          ctx.strokeStyle = strokeStyle;
        }

        for(let k=0; k<commands.length; k++){
          switch(commands[k]){
            case "stroke":
              if(usePath){
                ctx.stroke(this.path);
              }else{
                ctx.stroke();
              }
              break;
            case "fill":
              if(usePath){
                ctx.fill(this.path, rule);
              }else{
                ctx.fill(rule);
              }
              break;
          }
        }
      }
      display(ctx, prg, options = {}){
        // configがあれば実行する
        if(typeof options.config === 'function'){ options.config(ctx); }

        // せいぜいruleくらいは作るか
        ctx.beginPath();
        this.drawContours(ctx, prg);

        this.execute(ctx, options);
        return this;
      }
      displayParallel(ctx, prg, options = {}){
        // configがあれば実行する
        if(typeof options.config === 'function'){ options.config(ctx); }

        ctx.beginPath();
        this.drawContoursParallel(ctx, prg);

        this.execute(ctx, options);
        return this;
      }
      displayAll(ctx, options = {}){
        // configがあれば実行する
        if(typeof options.config === 'function'){ options.config(ctx); }

        // 全部書くときは普通にpathを使う
        // usePath:true
        this.execute(ctx, options, true);
      }
      polygon(data = []){
        const polygonData = MCS.polygon(data);
        this.add(polygonData);
        return this;
      }
      rect(data = [], options = {}){
        const rectData = MCS.rect(data, options);
        this.add(rectData);
        return this;
      }
      roundRect(data = [], options = {}){
        const roundRectData = MCS.roundRect(data, options);
        this.add(roundRectData);
        return this;
      }
      square(data = [], options = {}){
        const squareData = MCS.square(data, options);
        this.add(squareData);
        return this;
      }
      roundSquare(data = [], options = {}){
        const roundSquareData = MCS.roundSquare(data, options);
        this.add(roundSquareData);
        return this;
      }
      arc(data = [], options = {}){
        const arcData = MCS.arc(data, options);
        this.add(arcData);
        return this;
      }
      ellipse(data = [], options = {}){
        const ellipseData = MCS.ellipse(data, options);
        this.add(ellipseData);
        return this;
      }
      circle(data = [], options = {}){
        const circleData = MCS.circle(data, options);
        this.add(circleData);
        return this;
      }
      quadratic(data = [], options = {}){
        const qData = MCS.quadratic(data, options);
        this.add(qData);
        return this;
      }
      bezier(data = [], options = {}){
        const bData = MCS.bezier(data, options);
        this.add(bData);
        return this;
      }
      svg(s = "M 0 0", options = {}){
        // svgの場合はcontoursなのでsetですね。
        const contours = MCS.svg(s, options);
        this.set(contours);
        return this;
      }
      spline(data = [], options = {}){
        this.add(MCS.spline(data, options));
        return this;
      }
      scribbleLine(data = [], options = {}){
        this.add(MCS.scribbleLine(data, options));
        return this;
      }
      scribbleFill(contours = [], options = {}){
        const result = MCS.scribbleFill(contours, options);
        for(let i=0; i<result.length; i++){ this.add(result[i]); }
        return this;
      }
      static create(){
        return new this(...arguments);
      }
      static convertToVectors(coords = [], dimension = 2){
        // ベクトル列かcoordsかで紛糾していますが、
        // ベクトル列->加工やinspectに便利
        // coords->テッセレーション時にそのまま使える
        // どっちも役割あるんでわからんですね。
        const result = [];
        for(let k=0; k<coords.length; k+=dimension){
          result.push(Vecta.create(coords.slice(k, k+dimension)));
        }
        return result;
      }
      static convertToCoords(vectors = [], dimension = 2){
        // どっちも役割あるならどっちも作って戻り値はベクトルで統一すればいいでしょ。
        const result = [];
        for(let k=0; k<vectors.length; k++){
          const v = vectors[k];
          if(dimension === 2){ result.push(v.x, v.y); }
          if(dimension === 3){ result.push(v.x, v.y, v.z); }
        }
        return result;
      }
      static polygon(data = []){
        return this.points(data, {closed:true});
      }
      static points(data = [], options = {}){
        const {closed = true} = options;
        if(data.length === 0){ return []; }
        if(typeof data[0] !== 'number'){ return []; }
        const properCoords = data.slice();
        if(closed){
          properCoords.push(data[0], data[1]);
        }
        return this.convertToVectors(properCoords);
      }
      static calcRectCoords(data = [], options = {}){
        // 丸形で流用するため。
        const {mode = 'corner', clockwise = true} = options;
        switch(mode){
          case "corner":
            const x0 = data[0];
            const y0 = data[1];
            const w0 = data[2];
            const h0 = data[3];
            if(clockwise){
               return [x0, y0, x0+w0, y0, x0+w0, y0+h0, x0, y0+h0];
            }else{
                return [x0, y0, x0, y0+h0, x0+w0, y0+h0, x0+w0, y0];
            }
            break;
          case "corners":
            const a1 = Math.min(data[0], data[2]);
            const b1 = Math.min(data[1], data[3]);
            const c1 = Math.max(data[0], data[2]);
            const d1 = Math.max(data[1], data[3]);
            if(clockwise){
              return [a1, b1, c1, b1, c1, d1, a1, d1];
            }else{
              return [a1, b1, a1, d1, c1, d1, c1, b1];
            }
            break;
          case "center":
              const a2 = data[0] - data[2]*0.5;
              const b2 = data[1] - data[3]*0.5;
              const c2 = data[0] + data[2]*0.5;
              const d2 = data[1] + data[3]*0.5;
          if(clockwise){
                 return [a2, b2, c2, b2, c2, d2, a2, d2];
              }else{
                  return [a2, b2, a2, d2, c2, d2, c2, b2];
              }
             break;
          case "radius":
              const a3 = data[0] - data[2];
              const b3 = data[1] - data[3];
              const c3 = data[0] + data[2];
              const d3 = data[1] + data[3];
          if(clockwise){
                 return [a3, b3, c3, b3, c3, d3, a3, d3];
              }else{
                  return [a3, b3, a3, d3, c3, d3, c3, b3];
              }
             break;
        }
        return [];
      }
      static rect(data = [], options = {}){
        const {closed = true} = options;

        if(data.length === 0){ return []; }
        if(typeof data[0] !== 'number'){ return []; }
        const properCoords = [];
        properCoords.push(...MCS.calcRectCoords(data, options));

        if(closed){
          properCoords.push(properCoords[0], properCoords[1]);
        }
        return this.convertToVectors(properCoords);
      }
      static roundRect(data = [], options = {}){
        // closedはtrueでいいです。
        const {clockwise = true, detail = 50, radius = 5} = options;
        if(data.length === 0){ return []; }

        // 配列の場合は長さ0ならすべて0で長さ1以上で4未満の場合は最後を重複させる
        // 順番は頂点をめぐる順なのでcounterClockwiseだと逆指定になる
        const radiusArray = new Array(4);
        if(typeof radius === 'number'){
         for(let k=0; k<4; k++){ radiusArray[k] = radius; }
        }else if(Array.isArray(radius)){
          for(let k=0; k<4; k++){
            if(radius.length === 0){ radiusArray[k] = 0; }
            else if(k >= radius.length){
              radiusArray[k] = radius[radius.length-1];
            }else{
              radiusArray[k] = radius[k];
            }
          }
        }

        if(typeof data[0] !== 'number'){ return []; }
        const rectCoords = MCS.calcRectCoords(data, options);
        const v = [];
        for(let i=0; i<8; i+=2){
          v.push(Vecta.create(rectCoords[i], rectCoords[i+1]));
        }
        const la = v[0].dist(v[1]); // clockwiseなら横幅、counterClockwiseなら縦幅
        const lb = v[1].dist(v[2]); // clockwiseなら縦幅、counterClockwiseなら横幅
        const maxRadius = Math.min(la, lb) * 0.5;

        //const r = Math.max(0, Math.min(maxRadius, radius));
        for(let k=0; k<4; k++){
          // 0～maxRadiusでclampする
          radiusArray[k] = Math.max(0, Math.min(maxRadius, radiusArray[k]));
        }

        const w = [];
        // 点を取った後は回転で補間するんで半径は出てきません
        w.push(v[0].lerp(v[1], radiusArray[0]/la, true));
        w.push(v[0].lerp(v[1], 1-radiusArray[1]/la, true));
        w.push(v[1].lerp(v[2], radiusArray[1]/lb, true));
        w.push(v[1].lerp(v[2], 1-radiusArray[2]/lb, true));
        w.push(v[2].lerp(v[3], radiusArray[2]/la, true));
        w.push(v[2].lerp(v[3], 1-radiusArray[3]/la, true));
        w.push(v[3].lerp(v[0], radiusArray[3]/lb, true));
        w.push(v[3].lerp(v[0], 1-radiusArray[0]/lb, true));
        // 0-1, 2-3, 4-5, 6-7 は直線でいい
        // 1-2, 3-4, 5-6, 7-0が円弧となる
        const c = [];
        for(let i=0; i<4; i++){
          const w0 = w[2*i+1];
          const w1 = w[(2*i+2)%8];
          // 対称差は可読性が落ちるのであんま使いたくない。
          const cornerVector = (((i%2===0) && clockwise) || ((i%2===1) && !clockwise) ? Vecta.create(w0.x, w1.y) : Vecta.create(w1.x, w0.y));
          c.push(cornerVector);
        }
        const result = [];
        for(let k=0; k<4; k++){
          result.push(w[2*k], w[2*k+1]);

          const arrow = w[2*k+1].sub(c[k], true);
          for(let j=1; j<=detail; j++){
            const angle = (Math.PI*0.5*j/detail) * (clockwise ? 1 : -1);
            result.push(arrow.rotate(angle, true).add(c[k]));
          }
        }
        // アルゴリズムに問題が無ければ最初の点まできっちり入るはずです。つまりclosed前提。
        return result;
      }
      static square(data = [], options = {}){
        // 引数が1個減るだけ
        // なおcornersの場合は意図しない挙動になる。まあどうでもいい。使うなってだけの話。
        return this.rect([data[0], data[1], data[2], data[2]], options);
      }
      static roundSquare(data = [], options = {}){
        // 引数が1個減るだけ
        // なおcornersの場合は意図しない挙動になる。まあどうでもいい。使うなってだけの話。
        return this.roundRect([data[0], data[1], data[2], data[2]], options);
      }
      static arc(data = [], options = {}){
        // radius/diam
        const {detail = 200, start = 0, band = Math.PI*2, mode = "radius", clockwise = true, closed = true} = options;
        if(data.length === 0){ return []; }
        if(typeof data[0] !== 'number'){ return []; }
        const x = data[0];
        const y = data[1];
        const radiusX = (mode === 'radius' ? data[2] : data[2]/2);
        const radiusY = (mode === 'radius' ? data[3] : data[3]/2);
        const properCoords = [];
        for(let i=0; i<detail; i++){
          const angle = start + (clockwise ? 1 : -1) * band*i/detail;
          properCoords.push(x + radiusX * Math.cos(angle), y + radiusY * Math.sin(angle));
        }
        if(closed){
          properCoords.push(properCoords[0], properCoords[1]);
        }
        return this.convertToVectors(properCoords);
      }
      static ellipse(data = [], options = {}){
        const properOptions = {};
        for(const [key, value] of Object.entries(options)){ properOptions[key] = value; }
        properOptions.band = Math.PI*2;
        return this.arc(data, properOptions);
      }
      static circle(data = [], options = []){
        return this.ellipse([data[0], data[1], data[2], data[2]], options);
      }
      static quadratic(data = [], options = {}){
        // イメージ的には3つ...2次元で。どうしようね。まあ3次元でもいいか。
        const {dimension = 2, detail = 50} = options;
        const vectors = [];
        for(let i=0; i<data.length; i+=dimension){
          vectors.push(Vecta.create(data.slice(i, i+dimension)));
        }
        const result = [];
        for(let i=0; i<=detail; i++){
          const t = i/detail;
          result.push(vectors[0].copy().mult((1-t)*(1-t)).addScalar(vectors[1], 2*t*(1-t)).addScalar(vectors[2], t*t));
        }
        return result;
      }
      static bezier(data = [], options = {}){
        // イメージ的には3つ...2次元で。どうしようね。まあ3次元でもいいか。
        const {dimension = 2, detail = 50} = options;
        const vectors = [];
        for(let i=0; i<data.length; i+=dimension){
          vectors.push(Vecta.create(data.slice(i, i+dimension)));
        }
        const result = [];
        for(let i=0; i<=detail; i++){
          const t = i/detail;
          result.push(vectors[0].copy().mult((1-t)*(1-t)*(1-t)).addScalar(vectors[1], 3*t*(1-t)*(1-t)).addScalar(vectors[2], 3*t*t*(1-t)).addScalar(vectors[3], t*t*t));
        }
        return result;
      }
      static svg(s = "M 0 0", options = {}){
        // quadraticDetail: QとT用。
        // bezierDetail: CとS用。
        // arcDetail: A用。
        const {quadraticDetail = 20, bezierDetail = 20, arcDetail = 20, parseScale = 1} = options;
        // svgのみcontoursを作るんで、使うならaddではなくsetっすね
        const cmdData = s.split(" ");
        const result = [];
        // 内部的にiを増やすのが気に食わないのであれば...どうしましょうね。
        const commands = [];
        let currentCommand = "";
        const currentCoords = [];
        for(let i=0; i<cmdData.length; i++){
          const cmd = cmdData[i];
          if(cmd.match(/[A-Z]{1}/) !== null){
            if(currentCommand !== ""){
              commands.push({command:currentCommand, data:currentCoords.slice()});
              currentCoords.length = 0;
            }
            currentCommand = cmd;
          }else{
            currentCoords.push(Number(cmd));
          }
        }
        // あ、最後忘れてたわ。
        if(currentCommand !== ""){
          commands.push({command:currentCommand, data:currentCoords.slice()});
          currentCoords.length = 0;
        }

        // これでいいっすね。Zの場合は空っぽっす。
        const contour = [];
        const lastPoint = Vecta.create();
        const lastControlPoint = Vecta.create();
        let lastCommand = "";
        for(let k=0; k<commands.length; k++){
          const {command, data} = commands[k];
          switch(command){
            case "M":
              lastCommand = "M";
              if(contour.length > 0){
                // 完成なので、入れます。
                result.push(contour.slice());
                contour.length = 0;
              }
              contour.push(Vecta.create(...data).mult(parseScale));
              break;
            case "L":
              lastCommand = "L";
              contour.push(Vecta.create(...data).mult(parseScale));
              break;
            case "Q":
              lastCommand = "Q";
              const q0 = lastPoint;
              const q1 = Vecta.create(data.slice(0,2)).mult(parseScale);
              const q2 = Vecta.create(data.slice(2,4)).mult(parseScale);
              lastControlPoint.set(q1);
              for(let k=1; k<=quadraticDetail; k++){
                const t = k/quadraticDetail;
                const q = q0.copy().mult((1-t)*(1-t)).addScalar(q1, 2*t*(1-t)).addScalar(q2, t*t);
                contour.push(q);
              }
              break;
            case "C":
              lastCommand = "C";
              const c0 = lastPoint;
              const c1 = Vecta.create(data.slice(0,2)).mult(parseScale);
              const c2 = Vecta.create(data.slice(2,4)).mult(parseScale);
              const c3 = Vecta.create(data.slice(4,6)).mult(parseScale);
              lastControlPoint.set(c2);
              for(let k=1; k<=bezierDetail; k++){
                const t = k/bezierDetail;
                const c = c0.copy().mult((1-t)*(1-t)*(1-t)).addScalar(c1, 3*t*(1-t)*(1-t)).addScalar(c2, 3*t*t*(1-t)).addScalar(c3, t*t*t);
                contour.push(c);
              }
              break;
            case "H":
              lastCommand = "H";
              // horizontal:水平。x座標。
              contour.push(Vecta.create(data[0], lastPoint.y).mult(parseScale));
              break;
            case "V":
              lastCommand = "V";
              // vertical:垂直。y座標。
              contour.push(Vecta.create(lastPoint.x, data[0]).mult(parseScale));
              break;
            case "T":
              // 簡易版Q. さっきの制御点の対蹠点が制御点になる。前がQかTでなければLと同じ。
              // Qに色々つなげていくための物なので、Q-T-T-...のような使い方が想定される。
              if(lastCommand !== "Q" && lastCommand !== "T"){
                lastCommand = "L";
                contour.push(Vecta.create(...data).mult(parseScale));
              }else{
                lastCommand = "T";
                const q0 = lastPoint;
                const q1 = q0.copy().mult(2).sub(lastControlPoint);
                const q2 = Vecta.create(...data).mult(parseScale);
                lastControlPoint.set(q1);
                for(let k=1; k<=quadraticDetail; k++){
                  const t = k/quadraticDetail;
                  const q = q0.copy().mult((1-t)*(1-t)).addScalar(q1, 2*t*(1-t)).addScalar(q2, t*t);
                  contour.push(q);
                }
              }
              break;
            case "S":
              // 簡易版C. さっきの2番目の制御点の対蹠点が1番目の制御点になる。前がCかSでなければQと同じ。
              // Cに色々つなげていくための物なので、C-S-S-...のような使い方が想定される。
              if(lastCommand !== "C" && lastCommand !== "S"){
                lastCommand = "Q";
                const q0 = lastPoint;
                const q1 = Vecta.create(data.slice(0,2)).mult(parseScale);
                const q2 = Vecta.create(data.slice(2,4)).mult(parseScale);
                lastControlPoint.set(q1);
                for(let k=1; k<=quadraticDetail; k++){
                  const t = k/quadraticDetail;
                  const q = q0.copy().mult((1-t)*(1-t)).addScalar(q1, 2*t*(1-t)).addScalar(q2, t*t);
                  contour.push(q);
                }
              }else{
                lastCommand = "S";
                const c0 = lastPoint;
                const c1 = c0.copy().mult(2).sub(lastControlPoint);
                const c2 = Vecta.create(data.slice(0,2)).mult(parseScale);
                const c3 = Vecta.create(data.slice(2,4)).mult(parseScale);
                lastControlPoint.set(c2);
                for(let k=1; k<=bezierDetail; k++){
                  const t = k/bezierDetail;
                  const c = c0.copy().mult((1-t)*(1-t)*(1-t)).addScalar(c1, 3*t*(1-t)*(1-t)).addScalar(c2, 3*t*t*(1-t)).addScalar(c3, t*t*t);
                  contour.push(c);
                }
              }
              break;
            case "A":
              // 本家はややこしいのでarcToと同じとする。
              // つまりx,y,x1,y1,r. 最初の点とx1,y1でx,yに近い方の距離とrでminを取ってproperとし、円弧でつなげる。
              lastCommand = "A";
              const a0 = lastPoint;
              const a1 = Vecta.create(data.slice(0,2)).mult(parseScale);
              const a2 = Vecta.create(data.slice(2,4)).mult(parseScale);
              const r0 = data[4]*parseScale;
              const r = Math.min(Math.min(a0.dist(a1), a1.dist(a2)), r0);
              const v01 = a1.sub(a0, true).normalize();
              const v12 = a2.sub(a1, true).normalize();
              const angle = v01.angleTo(v12);
              const b0 = a1.addScalar(v01, -r, true);
              const b1 = a1.addScalar(v12, r, true);
              // a0 -> b0 -> b1 -> a2 で作る。b0 -> b1 は円弧。
              // 中心を割り出す計算だと破綻するので、角度を元に計算した方がよい。
              // ごめんなさいangleは絶対値を取って評価します
              const u = v01.mult((Math.abs(angle) < Number.EPSILON ? 2*r/arcDetail : 2*r*Math.sin(angle*0.5/arcDetail)/Math.tan(angle*0.5)), true);
              u.rotate(angle*0.5/arcDetail);
              contour.push(b0);
              const bCur = b0.copy();
              for(let k=1; k<arcDetail; k++){
                bCur.add(u);
                contour.push(bCur.copy());
                u.rotate(angle/arcDetail);
              }
              contour.push(b1);
              contour.push(a2);
              break;
            case "Z":
              // 始点を入れるだけ。
              lastCommand = "Z";
              contour.push(contour[0].copy());
              break;
          }
          lastPoint.set(contour[contour.length-1]);
        }
        // 最後です。
        result.push(contour.slice());
        return result;
      }
      static spline(coords = [], options = {}){
        const {detail = 20, closed = false, factor = 0.5} = options;
      	// step1: non-closedの場合は頭とおしりを重複させて+2
      	// closedの場合はおしりに頭を付けてから頭とおしりをループさせるので+3
      	// step2: 距離の0.5乗をすべて算出して累積和を作る。
      	// step3: 1～N-2の範囲で区分ごとに点を作っていく
      	// 1-2, 2-3, ..., N-3-N-2ですね。つまりN-3個。
      	// なおラストの点はそのまま入れるので重複を防ぐために0～detail-1のように取り、最後にN-2を一つ足して完成させる。
      	// この「N-2」はnon-closedでは末尾、closedでは追加した先頭である。
      	// 処理の内容は上記の_splineである。ここに4つずつぶち込んで然るべく計算する。
      	// non-closedの場合N=L+2ですから、N-3=L-1で辺の個数はL-1
      	// closedの場合N=L+3ですから、N-3=Lで辺の個数はLで点の数Lと一致する。

        // coordsはVecta配列でもOKにしよう。座標列挙でもいいけどどっちもOKにしよう。
        const data = (typeof coords[0] === 'number' ? this.convertToVectors(coords) : coords);

      	const ps = data.slice();
      	if(closed){
      		ps.unshift(data[data.length-1]);
      		ps.push(data[0], data[1]);
      	}else{
      		ps.unshift(data[0]);
      		ps.push(data[data.length-1]);
      	}
      	const ds = []
      	for(let i=0; i<ps.length-1; i++){
      		ds.push(ps[i].dist(ps[i+1]));
      	}
         const ts = [0];
      	for(let i=0; i<ps.length-1; i++){
      		// ここでts[i+1] = ts[i] + 1; とするとp5と全く同じ曲線になる。
      		// 要するにts[i]=iで、つまりiをそのまま採用するというわけですね。
      		ts[i+1] = ts[i] + Math.pow(ds[i], factor);
      	}
      	const N = ps.length;
      	const result = [];

         const vMap = (v, w, t, t0, t1) => {
      		const r = (t0<t1 ? (t-t0)/(t1-t0) : 0);
      		return v.lerp(w, r, true);
      	}

      	for(let i=1; i<N-2; i++){
      		for(let k=0; k<detail; k++){
      			const t = (1-k/detail)*ts[i] + (k/detail)*ts[i+1];
      			const as = [];
      			for(let h=0; h<3; h++){
      	        as[h] = vMap(ps[i+h-1], ps[i+h], t, ts[i+h-1], ts[i+h]);
               }
      			const bs = [];
      			for(let h=0; h<2; h++){
      				bs[h] = vMap(as[h], as[h+1], t, ts[i+h-1], ts[i+h+1]);
      			}
      			const c = vMap(bs[0], bs[1], t, ts[i], ts[i+1]);
      			result.push(c);
      		}
      	}
      	if(!closed){
      		result.push(data[data.length-1]);
      	}else{
          result.push(data[0]);
        }
      	return result;
      }
      static scribbleLine(coords = [], options = {}){
        // たとえば[40,40,200,200]みたいに指定する。
        // roughFactor: 雑さ
        // unitLength: 間隔
        // double: 2本引く
        const {unitLength = 50, roughFactor = 0.3, double = true} = options;

        // coordsはVecta配列でもOKにしよう。座標列挙でもいいけどどっちもOKにしよう。
        const data = (typeof coords[0] === 'number' ? this.convertToVectors(coords) : coords);

        if(data.length < 2){ return data; }
      	const from = data[0];
      	const to = data[1];
      	const properData = [from];
      	const L = to.dist(from);
      	const partition = Math.max(1, Math.floor(L/unitLength)) + 1;
      	const ratio = 1/partition;
      	const rough = ratio * roughFactor;
      	const roughHalf = rough*0.5;

      	for(let r=ratio; r<1; r+=ratio){
      		// はみ出さないようにsinのファクターを掛ける
      		properData.push(from.lerp(to, r + rough*(Math.random()*2-1)*(Math.sin(Math.PI*r)), true));
      	}

        const randomCircle = (c, r) => {
        	const radius = Math.sqrt(Math.random()*Math.sqrt(r*r));
        	const angle = Math.PI*2*Math.random();
        	return Vecta.create(c.x + radius * Math.cos(angle), c.y + radius * Math.sin(angle));
        }

      	properData.push(to);
      	const result = [];
      	const resultHalf = [];
      	for(let i=0; i<properData.length; i++){
      		const p = properData[i];
      		result.push(randomCircle(p, rough*L));
      		resultHalf.push(randomCircle(p, roughHalf*L));
      	}
      	if(double){
          // resultHalfの向きを逆にする
          resultHalf.reverse();
         	return [
      		  ...this.spline(result, options),
      		  ...this.spline(resultHalf, options)
      	  ];
      	}
      	return this.spline(result, options);
      }
      static scribbleFill(contours = [], options = {}){
        // contoursはVectaの配列の配列前提とする。
        // angle = 0, gap = 6, unitLength = 50, roughFactor = 0.3, double = true.
        const {
          angle = 0, gap = 6,
          unitLength = 50, roughFactor = 0.3, double = true,
          detail = 5
        } = options;
        // Vecta配列の配列の他、2次元であることを前提として、列挙でもOKとした。
        const properContours = [];
        for(let i=0; i<contours.length; i++){
          const contour = contours[i];
          if(typeof contour[0] === 'number'){
            const properContour = [];
            for(let k=0; k<contour.length; k+=2){
              properContour.push(Vecta.create(contour[k], contour[k+1]));
            }
            properContours.push(properContour);
          }else if(contour[0] instanceof Vecta){
            properContours.push(contour);
          }
        }
        const linesArray = _getIntersectionVectors(properContours, angle, gap);
        const result = [];
        for(let i=0; i < linesArray.length; i++){
          const lines = linesArray[i];
          for(let k=0; k<lines.length; k+=2){
		        result.push(this.scribbleLine([lines[k], lines[k+1]], {unitLength, roughFactor, double, detail}));
	        }
        }
        return result;
      }
      static create(){
        return new this();
      }
    }

    // 普通に考えたらパラレルのパラレルとかも考えられるんだろうが
    // まあどうでもいいな...
    // まあつくるかな...（馬鹿）
    // パラレルのパラレルというのはそれぞれがパラレルの流儀で描画されるということです
    // おわかり？？？めんどうだな...
    class MCSArray{
      constructor(data = []){
        this.mcss = [];
        this.entireLengthAmountsArray = [];
        for(let i=0; i<data.length; i++){
          if(data[i] instanceof MCS){
            this.mcss.push(data[i]);
          }
        }
        this.init();
      }
      add(mcs){
        this.mcss.push(mcs);
        return this;
      }
      set(mcs){
        this.mcss.length = 0;
        this.mcss.push(mcs);
        return this;
      }
      init(){
        if(this.mcss.length === 0) return this;
        this.entireLengthAmountsArray = [0];
        for(let k=0; k<this.mcss.length; k++){
          this.entireLengthAmountsArray[k+1] = this.entireLengthAmountsArray[k] + this.mcss[k].entireLength;
        }
        return this;
      }
      display(ctx, prg, optionsArray = [], options = {}){
        const {parallel = false} = options;

        const properOptionsArray = [];
        for(let k=0; k<this.mcss.length; k++){
          if(optionsArray[k] === undefined){
            properOptionsArray.push({});
          }else{
            properOptionsArray.push(optionsArray[k]);
          }
        }

        if(this.mcss.length === 0) return;
        const m = mapAmount(this.entireLengthAmountsArray, prg);

        for(let k=0; k<m.index; k++){
          this.mcss[k].displayAll(ctx, properOptionsArray[k]);
        }
        if(m.index < this.mcss.length){
          if(parallel){
            this.mcss[m.index].displayParallel(ctx, m.ratio, properOptionsArray[m.index]);
          }else{
            this.mcss[m.index].display(ctx, m.ratio, properOptionsArray[m.index]);
          }
        }
      }
      displayParallel(ctx, prg, optionsArray = [], options = {}){
        const {parallel = false} = options;

        const properOptionsArray = [];
        for(let k=0; k<this.mcss.length; k++){
          if(optionsArray[k] === undefined){
            properOptionsArray.push({});
          }else{
            properOptionsArray.push(optionsArray[k]);
          }
        }

        // parallelなので当然こうなる
        for(let k=0; k<this.mcss.length; k++){
          if(parallel){
            this.mcss[k].displayParallel(ctx, prg, properOptionsArray[k]);
          }else{
            this.mcss[k].display(ctx, prg, properOptionsArray[k]);
          }
        }
      }
      displayAll(ctx, optionsArray = [], options = {}){
        // まあこうなる
        this.display(ctx, 1, optionsArray, options);
      }
    }

    // saveめんどくさい。fireを用意しよう。lilの時に役に立つ。fireとexecuteで完結する。フラグ要らない。
    // さらに保存の際の名前をconfigなどから決められる。もちろん不要ならexecuteで決める形。柔軟性が大事。
    // easySave:trueがデフォルトでdblclickでsaveできるがそうでない場合も必要だろうと思うので無しにできるようにする。
    // これfalseにしちゃったらEasyの意味が無いので。そもそもサムネ生成のための簡易機能だしな。
    class EasyCanvasSaver{
      constructor(cvs, options = {}){
        const {easySave = true} = options;
        this.target = cvs;
        this.active = false;
        this.interaction = null; // easySaveでなければ用意しないようにする
        if(easySave){
          this.interaction = new Inspector(cvs, {dblclick:true});
          this.interaction.add("dblclick", (function(){ this.fire(); }).bind(this));
          this.interaction.add("dbltap", (function(){ this.fire(); }).bind(this));
        }
        this.saveName = "sketch";
      }
      fire(){
        this.active = true;
      }
      setName(name){
        // 保存の際の名前を手動で決めることができる。利用の際はexecuteの引数を空にする。
        this.saveName = name;
      }
      execute(name = ""){
        // 保存の際の名前はここで決めたnameが優先される。
        // 引数が""の場合は、this.saveNameが使用される（引数が空の場合含む）
        if(!this.active){ return; }
        if(name === ""){
          saveCanvas(this.target, this.saveName);
        }else{
          saveCanvas(this.target, name);
        }
        this.active = false;
      }
    }

    // SkinMesh解釈のための簡易版
    class BoneTree extends Tree{
      constructor(ibm = new MT4()){
        super();
        this.ibm = ibm;
        this.local = new MT4();
        this.global = new MT4();
      }
      static computeGlobal(nodeTree){
        const matStuck = [];
        const curMat = new MT4();
        // シンプルにnodeTreeから始まって次々とlocalを掛けていく形
        // 自分のlocalまで掛けて最後にibmを掛けるとglobalが完成する
        Tree.scan(nodeTree, {
          firstArrived:(t) => {
            matStuck.push(curMat.copy());
            curMat.multM(t.local);
            t.global.set(curMat).multM(t.ibm);
          },
          lastArrived:(t) => {
            curMat.set(matStuck.pop());
          }
        });
      }
    }

    // createGltf.
    // gl, url, optionsから作る。
    async function createGltf(url, options = {}){
      //const gltfjson = await ResourceLoader.getJSON(url);
      const gltfjson = await loadJSON(url);
      return new Gltf(gltfjson, options);
    }

    // createGlb.
    // glbから作る。
    // 「BIN 」のあとが単独のバイナリデータになっているのでそれを取得し、
    // 前半のJSONパートと合わせて解釈する
    async function createGlb(url, options = {}){
      //const bin = await ResourceLoader.getArrayBuffer(url);
      const bin = await loadArrayBuffer(url);
      const ua = new Uint8Array(bin);
      // バイナリ文字列に変換する
      const hexString = ua.toHex();
      // BINの開始位置を取得する
      //const jsonStartIndex = hexString.indexOf("4a534f4e")/2+4; // 「JSON」
      const binaryStartIndex = hexString.indexOf("42494e00")/2+4; // 「BIN 」

      // バイトデータを取得する
      const BYTE_LENGTH = ua.length-binaryStartIndex;
      // これが出力先
      const ab = new ArrayBuffer(BYTE_LENGTH);
      // Uint8Arrayを使ってデータを入力する
      const inputter = new Uint8Array(ab);
      for(let k=0; k<BYTE_LENGTH; k++){ inputter[k] = ua[k+binaryStartIndex]; }

      const jsonPart = hexString.split("42494e00")[0]; // BINの前まで
      const jsonStart = jsonPart.indexOf('7b')/2; // 「{」
      const jsonEnd = jsonPart.lastIndexOf('7d')/2+1; // 「}」

      // jsonのデータを取得する
      let jsonString = "";
      for(let i=jsonStart; i<jsonEnd; i++){ jsonString += String.fromCharCode(ua[i]); }
      // jsonに変換
      const jsonData = JSON.parse(jsonString);

      //console.log(`jsonStartIndex:${jsonStartIndex}, binaryStartIndex:${binaryStartIndex}`);
      const {fps} = options;
      return new Gltf(jsonData, {fps:fps, arrayBuffer:ab});
    }

    // class Gltf.
    // optionsは今のところ、fpsだけ。24とか60とか。
    // 非同期のloadTexturesでimagesがあればtexturesに色々入ってgetTextureで取得
    // createVAOはoptionsを持ちここでidやlocationを指定。
    // arrayBufferオプションがnullでない場合（glbから作る場合）は、それを採用する。そうでなければgltfから。
    class Gltf{
      constructor(gltfjson, options = {}){
        // fpsは事前に設定する
        const {fps = 24, arrayBuffer = null} = options;
        this.fps = fps;
        this.gltf = gltfjson;
        this.buffers = [];
        if(arrayBuffer === null){
          this.encodeBuffers();
        }else{
          this.buffers.push(arrayBuffer);
        }
        this.bufferViews = [];
        this.encodeBufferViews();
        this.nodes = [];
        this.encodeNodes();
        this.materials = [];
        this.encodeMaterials();
        this.meshes = [];
        this.rootTrees = []; // rootMeshのtree集合
        this.encodeMeshes();
        this.skins = [];
        this.encodeSkins();
        this.animations = {
          weight:[], transform:[], skinMesh:[]
        };
        this.encodeAnimations();
        // textureは外的にloadTexturesを呼び出して設定する
        this.textures = [];
        // 例：const gltf = new Gltf(...); await gltf.loadTextures();
      }
      show(code = ''){
        if(code === ''){
          this.show('bufferView, node, material, mesh, skin, animation');
          return;
        }
        const keywords = code.split(',').map(t => t.trim());
        for(const keyword of keywords){
          switch(keyword){
            case 'bufferView':
              console.log('--- bufferView ---');
              console.dir(this.bufferViews);
              break;
            case 'node':
              console.log('--- node ---');
              console.dir(this.nodes);
              break;
            case 'material':
              console.log('--- material ---');
              console.dir(this.materials);
              break;
            case 'mesh':
              console.log('--- mesh ---');
              console.dir(this.meshes);
              break;
            case 'skin':
              console.log('--- skin ---');
              console.dir(this.skins);
              break;
            case 'animation':
              console.log('--- animation ---');
              console.dir(this.animations);
              break;
          }
        }
      }
      encodeBuffers(){
        // ここは何をしているかというと、結局ArrayBuffer自体に読み書き機能が無いので、
        // ArrayBufferに読み書きするためのインタフェースとしてUint8Arrayを用意し、
        // そっちにbase64をバイナリ文字列に変換したものを1バイトずつ入れることで
        // 結果的にArrayBufferにデータが格納されるというわけである、ということみたいです。
        const {buffers} = this.gltf;
        for(let i=0; i<buffers.length; i++){
          const buffer = buffers[i];
          const {byteLength, uri} = buffer;
          const ab = new ArrayBuffer(byteLength);
          const ua = new Uint8Array(ab);
          const bin = uri.split(',')[1];
          const byteString = atob(bin);
          for (let i = 0; i < byteString.length; i++) {
            ua[i] = byteString.charCodeAt(i);
          }
          this.buffers.push(ab);
        }
      }
      encodeBufferViews(){
        // bufferViewsとaccessorsは1:1ではないが...そうね
        // 対応していないものについてはUint8Arrayになるようにしましょうかね
        const {bufferViews, accessors} = this.gltf;
        const types = new Array(bufferViews.length);
        types.fill(5121);

        // accessorにある場合はその型で作る。
        for(const accessor of accessors){
          types[accessor.bufferView] = accessor.componentType;
        }
        // typeに基づいて型付配列に落とす
        for(let i=0; i<bufferViews.length; i++){
          const bufferView = bufferViews[i];
          const {buffer, byteOffset, byteLength} = bufferView;
          // 型付配列の場合、長さは配列としての長さのため、4や2で割る必要がある。
          switch (types[i]){
            case 5126: // FLOAT (4byte)
              this.bufferViews.push(new Float32Array(this.buffers[buffer], byteOffset, byteLength/4));
              break;
            case 5125: // UNSIGNED_INT (4byte)
              this.bufferViews.push(new Uint32Array(this.buffers[buffer], byteOffset, byteLength/4));
              break;
            case 5123: // UNSIGNED_SHORT (2byte)
              this.bufferViews.push(new Uint16Array(this.buffers[buffer], byteOffset, byteLength/2));
              break;
            case 5121: // UNSIGNED_BYTE (1byte)
              this.bufferViews.push(new Uint8Array(this.buffers[buffer], byteOffset, byteLength));
              break;
            default: // UNSIGNED_BYTE (1byte, default)
              console.log(`${types[i]}には対応していません。暫定的にUint8Arrayで作成します。`);
              this.bufferViews.push(new Uint8Array(this.buffers[buffer], byteOffset, byteLength));
              break;
          }
        }
      }
      encodeNodes(){
        // nodeの翻訳。nodeにはmesh,bone,armature, それ以外だとlightなども場合によっては含まれるらしいがとりあえずどうでもいい
        // index, name, children, parent, mesh(if exist), skin(if exist), tf(t, r, s)
        const nodes = this.gltf.nodes;
        for(let i=0, len=nodes.length; i<len; i++){
          const node = nodes[i];
          const nodeObject = {
            index:i, name:node.name, parent:-1
          }
          nodeObject.children = (node.children !== undefined ? node.children : []);
          nodeObject.mesh = (node.mesh !== undefined ? node.mesh : -1);
          nodeObject.skin = (node.skin !== undefined ? node.skin : -1);
          const tf = {t:[], r:[], s:[]};
          // meshのアニメーションでもskinのアニメーションでも使う。length===0でundefinedのフラグとする。
          if(node.translation !== undefined){ tf.t.push(...node.translation); }
          if(node.rotation !== undefined){ tf.r.push(...node.rotation); }
          if(node.scale !== undefined){ tf.s.push(...node.scale); }
          nodeObject.tf = tf;
          this.nodes.push(nodeObject);
        }
        // parent登録
        for(let i=0,len=this.nodes.length; i<len; i++){
          const children = this.nodes[i].children;
          for(let k=0; k<children.length; k++){
            const child = this.nodes[children[k]];
            child.parent = i;
          }
        }
        // 確認用
        //console.log(this.nodes);
      }
      encodeMaterials(){
        // materialの翻訳
        const materials = this.gltf.materials;
        if(materials === undefined) return;
        for(let i=0; i<materials.length; i++){
          const material = materials[i];
          const {normalTexture = {}, pbrMetallicRoughness = {}, emissiveFactor = [0,0,0], emissiveTexture = {}} = material;
          const {
            baseColorFactor = [1,1,1], baseColorTexture = {},
            metallicFactor = 0, roughnessFactor = 0, metallicRoughnessTexture = {}
          } = pbrMetallicRoughness;
          const {index:nIndex = -1, texCoord:nTexCoord = 0} = normalTexture;
          const {index:eIndex = -1, texCoord:eTexCoord = 0} = emissiveTexture;
          const {index:cIndex = -1, texCoord:cTexCoord = 0} = baseColorTexture;
          const {index:mrIndex = -1, texCoord:mrTexCoord = 0} = metallicRoughnessTexture;
          this.materials.push({
            normalTexture:{index:nIndex, texCoord:nTexCoord},
            emissiveFactor, emissiveTexture:{index:eIndex, texCoord:eTexCoord},
            pbr:{
              baseColorFactor, baseColorTexture:{index:cIndex, texCoord:cTexCoord},
              metallicFactor, roughnessFactor,
              metallicRoughnessTexture:{index:mrIndex, texCoord:mrTexCoord}
            }
          });
        }
        // 確認用
        //console.log(this.materials);
      }
      encodeMeshes(){
        // meshesの翻訳。各mesh: {primitives:[], index, nodeIndex, node, tree:BoneTree何か}
        // node, nodeIndex, treeはあとで設定する。
        const meshes = this.gltf.meshes;
        const acc = this.gltf.accessors;
        const sizeDict = {
          "SCALAR":1, "VEC2":2, "VEC3":3, "VEC4":4, "MAT2":4, "MAT3":9, "MAT4":16
        }
        const createAttr = (accData) => {
          return {
            data:this.bufferViews[accData.bufferView],
            type:accData.componentType,
            count:accData.count,
            size:sizeDict[accData.type],
            normalized:(accData.normalized !== undefined ? accData.normalized : false)
          }
        }

        for(let i=0; i<meshes.length; i++){
          const mesh = meshes[i];
          const {name, primitives, weights} = mesh;
          // BoneTreeはIBMを今回使わないのでデフォルトで生成
          const eachMesh = {name:name, primitives:[], index:i, tree:new BoneTree(), children:[], parent:-1};
          // weightsはある場合、ただの配列。primitive関係なく一様に適用される。
          eachMesh.weights = (weights !== undefined ? weights : []);
          // 先にprimitiveを翻訳する。
          for(let k=0; k<primitives.length; k++){
            const primitive = primitives[k];
            const {attributes, indices, material, targets} = primitive;
            const eachPrimitive = {attributes:{}, targets:[]};
            eachPrimitive.material = (material !== undefined ? this.materials[material] : null);
            for(const name of Object.keys(attributes)){
              const attr = attributes[name];
              eachPrimitive.attributes[name] = createAttr(acc[attr]);
            }
            eachPrimitive.indices = {
              data:this.bufferViews[acc[indices].bufferView],
              type:acc[indices].componentType,
              count:acc[indices].count
            }
            if(targets !== undefined){
              for(let l=0; l<targets.length; l++){
                const target = targets[l];
                const eachTarget = {};
                for(const name of Object.keys(target)){
                  const attr = target[name];
                  eachTarget[name] = createAttr(acc[attr]);
                }
                eachPrimitive.targets.push(eachTarget);
              }
            }
            eachMesh.primitives.push(eachPrimitive);
          }
          this.meshes.push(eachMesh);
        }
        // nodeを設定する。
        for(const node of this.nodes){
          if(node.mesh < 0) continue;
          const mesh = this.meshes[node.mesh];
          mesh.nodeIndex = node.index;
          mesh.node = node;
          mesh.skin = node.skin; // -1か0以上かで翻訳済み
          const defaultLocal = Gltf.createNodeMatrix(node);
          mesh.tree.local = defaultLocal;
        }
        // 親子関係を構築する（mesh間の）
        for(const mesh of this.meshes){
          const node = mesh.node;
          const children = node.children;
          for(const child of children){
            const childNode = this.nodes[child];
            if(childNode.mesh < 0) continue;
            const childMesh = this.meshes[childNode.mesh];
            // treeの間に親子関係を構築する
            mesh.tree.addChild(childMesh.tree);
            // meshの間の親子関係を構築しておく（rootを探るのに使う）
            mesh.children.push(childMesh.index);
            childMesh.parent = mesh.index;
          }
        }
        // 親のmeshを探してtreeを取得しrootTreesに放り込んでいく
        // parentが-1のやつすべてなので簡単です
        // ...
        for(const mesh of this.meshes){
          if(mesh.parent < 0){ this.rootTrees.push(mesh.tree); }
        }

        // 確認用
        //console.log(this.meshes);
      }
      encodeSkins(){
        // 関連するskinに番号を付与する。animationサイドにskin属性を付けたいので。
        // skinsにアーマチュアが含まれないことを仮定していますが、
        // どうもそういう例は不自然なようで、対応させることもできるらしいんですが、興味無いのでどうでもいいです。
        // くだらない遊びに付き合ってる暇はない。

        // 各々のskinはどうあるべきか？
        const skins = this.gltf.skins;
        // 無ければスルー！
        if(skins === undefined) return;
        // dictはboneのindexの逆引き用
        const dict = new Array(this.nodes.length);
        // -1で初期化
        dict.fill(-1);
        // 最初の準備。boneの基本形を作る。
        for(let i=0,len=skins.length; i<len; i++){
          const skin = skins[i];
          const ibmData = this.bufferViews[this.gltf.accessors[skin.inverseBindMatrices].bufferView];
          const joints = skins[i].joints;
          const bones = []; // jointsを入れていく。
          for(let k=0; k<joints.length; k++){
            // ibmでBoneTree作っちゃおう。rootのBoneTreeも後で作る（空っぽ）
            const m = ibmData.slice(k*16, (k+1)*16);
            const ibm = new MT4(
              m[0], m[4], m[8], m[12],
              m[1], m[5], m[9], m[13],
              m[2], m[6], m[10], m[14],
              m[3], m[7], m[11], m[15]
            );
            const node = this.nodes[joints[k]];
            node.skin = i; // skin付与
            const nodeIndex = node.index;
            const bone = {
              index:k, nodeIndex:nodeIndex, node:node, children:[], parent:-1, tree:new BoneTree(ibm)
            };
            bones.push(bone);
            dict[nodeIndex] = k;
          }
          this.skins.push({bones:bones, root:null, meshes:[]});
        }

        // rootの算出。
        for(let i=0,len=this.skins.length; i<len; i++){
          const bones = this.skins[i].bones;
          let curNode = this.nodes[bones[0].nodeIndex];
          let debug=0;
          while(true){
            // 多分不要だけどデバッグ用
            if(debug++>999999){ console.error("something wrong."); break; }
            const parentNode = this.nodes[curNode.parent];
            const parentIndex = dict[curNode.parent];
            curNode = parentNode;
            if(parentIndex < 0) break;
          }
          // 末尾に入れる
          const root = {index:bones.length, nodeIndex:curNode.index, node:curNode, children:[], parent:-1, tree:new BoneTree(new MT4())}
          bones.push(root);
          curNode.skin = i; // skin付与
          dict[curNode.index] = bones.length-1;
          // rootを末尾...アーマチュアとして定義する
          this.skins[i].root = root;
        }
        // BoneTreeの間の親子関係を作る。
        for(let i=0,len=this.skins.length; i<len; i++){
          const bones = this.skins[i].bones;
          for(let k=0; k<bones.length; k++){
            const bone = bones[k];
            const node = bone.node;
            for(const child of node.children){
              if(dict[child] < 0) continue;
              // ペアリング(tree)
              const childBone = bones[dict[child]];
              bone.tree.addChild(childBone.tree);
              // ペアリング(bone)
              bone.children.push(dict[child]);
              childBone.parent = k;
            }
          }
        }
        // meshesを用意する。
        // nodeを一通りさらってmeshとskinが両方>=0である場合に放り込む。
        for(const node of this.nodes){
          if(node.mesh >= 0 && node.skin >= 0){
            this.skins[node.skin].meshes.push(node.mesh);
          }
        }

        // 確認用
        //console.log(this.skins);
      }
      encodeAnimations(){
        const animations = this.gltf.animations;
        // 無ければ何にもしない
        if(animations === undefined) return;

        // pathの1つが"weights"であるならweightAnimation
        // pathが"weights"ではなく、対象ノードの1つがmesh属性を持つならtransformAnimation
        // そうでなければskinMeshAnimationであり、その場合あらゆるnodeが対象で、すべてboneである。
        // "weight"じゃなくて"weights"でした。

        for(let i=0, len=animations.length; i<len; i++){
          const animation = animations[i];
          const channel0 = animation.channels[0];
          const node0 = this.nodes[channel0.target.node];
          const path0 = channel0.target.path;
          const mesh0 = node0.mesh;
          if(path0 === "weights"){
            //console.log("-----weight-----");
            const animation_weight = this.parseWeightAnimation(animation);
            animation_weight.mesh = mesh0;
            this.animations.weight.push(animation_weight);
          }else if(mesh0 >= 0){
            //console.log("-----transform-----");
            const animation_transform = this.parseTransformAnimation(animation);
            animation_transform.mesh = mesh0;
            this.animations.transform.push(animation_transform);
          }else{
            //console.log("-----skinMesh-----");
            const animation_skinMesh = this.parseSkinMeshAnimation(animation);
            // encodeSkinsが終わっていればnode0にはskinが設定されているはず。
            animation_skinMesh.skin = node0.skin; // 0とか1になるはず
            this.animations.skinMesh.push(animation_skinMesh);
          }
        }
        // 確認用
        //console.log(this.animations);
      }
      parseWeightAnimation(animation){
        // 1つだけ。
        const channel = animation.channels[0];
        // この中にinputとoutputがあって...
        const sampler = animation.samplers[channel.sampler];
        // framesを計算する
        const frames = Gltf.calcFrames(this.bufferViews, this.gltf.accessors, animation, this.fps);

        // dataとframesで構成される。
        const outputData = Gltf.calcOutputData(this.bufferViews, this.gltf.accessors, sampler, frames);
        // dataにはフレームごとの配列の配列が入っている
        // framesにはフレーム数が入っている
        return outputData;
      }
      parseTransformAnimation(animation){
        // framesを計算する
        const frames = Gltf.calcFrames(this.bufferViews, this.gltf.accessors, animation, this.fps);

        // 最大で3つある。targetのnodeはいくつあっても全部同じ。
        const channels = animation.channels;
        const node = this.nodes[channels[0].target.node];
        const nodeTF = node.tf;
        // nodeのtransformをanimationのtransformで（あれば）上書きする。そしてtfのt,r,sに当てはめる。
        const animationTF = {};

        for(let i=0; i<channels.length; i++){
          const channel = channels[i];
          const sampler = animation.samplers[channel.sampler];

          const outputData = Gltf.calcOutputData(this.bufferViews, this.gltf.accessors, sampler, frames);
          animationTF[channel.target.path] = outputData.data;
        }

        // animationがあればそっちが優先。無ければすべてnodeで埋める。それも無ければデフォルト。
        const t = Gltf.createTransform(animationTF.translation, nodeTF.t, [0,0,0], frames);
        const r = Gltf.createTransform(animationTF.rotation, nodeTF.r, [0,0,0,1], frames);
        const s = Gltf.createTransform(animationTF.scale, nodeTF.s, [1,1,1], frames);

        // rはx,y,z,wの順なので、w,x,y,zに直す。
        for(let i=0; i<r.length; i++){
          const eachData = r[i].slice();
          r[i] = [eachData[3], eachData[0], eachData[1], eachData[2]];
        }
        // t,r,sの順に並べて構築する
        const data = Gltf.createTransformArray(t, r, s, frames);
        return {data, frames};
      }
      parseSkinMeshAnimation(animation){
        // 先にinputのデータを計算する
        const frames = Gltf.calcFrames(this.bufferViews, this.gltf.accessors, animation, this.fps);
        //console.log(inputData);
        //const frames = inputData.frames;
        // channelはboneごと、transformごとに色々ある。
        const channels = animation.channels;
        // なのでboneとなるnodeごとにまとめる。最終的にこのデータはboneのnodeIndexから参照される。そしてtreeのlocalにその都度当てはめられる。
        const channelGroups = new Array(this.nodes.length);
        for(let i=0; i<this.nodes.length; i++){ channelGroups[i] = []; }
        for(const channel of channels){
          const node = channel.target.node;
          channelGroups[node].push(channel);
        }
        // framesは全部同じ...はず。
        //let frames;
        // nodeごとにさっきと同じような処理をする。結果を格納する。
        const result = new Array(this.nodes.length);
        for(let i=0; i<this.nodes.length; i++){
          const node = this.nodes[i];
          const subChannels = channelGroups[i];
          const nodeTF = node.tf;
          const animationTF = {};
          for(let i=0; i<subChannels.length; i++){
            const subChannel = subChannels[i];
            const sampler = animation.samplers[subChannel.sampler];

            const outputData = Gltf.calcOutputData(this.bufferViews, this.gltf.accessors, sampler, frames);
            animationTF[subChannel.target.path] = outputData.data;
            //frames = outputData.frames; // 全部一緒
          }
          // animationがあればそっちが優先。無ければすべてnodeで埋める。それも無ければデフォルト。
          const t = Gltf.createTransform(animationTF.translation, nodeTF.t, [0,0,0], frames);
          const r = Gltf.createTransform(animationTF.rotation, nodeTF.r, [0,0,0,1], frames);
          const s = Gltf.createTransform(animationTF.scale, nodeTF.s, [1,1,1], frames);

          // rはx,y,z,wの順なので、w,x,y,zに直す。
          for(let i=0; i<r.length; i++){
            const eachData = r[i].slice();
            r[i] = [eachData[3], eachData[0], eachData[1], eachData[2]];
          }
          // t,r,sの順に並べて構築する
          const data = Gltf.createTransformArray(t, r, s, frames);
          result[i] = data;
        }
        // animationはnodeの情報が無ければ完成しない。あとから参照するのは無駄なので、
        // もうこの時点で行列にしてしまった方が合理的。
        return {data:result, frames};
      }
      createVAO(gl, options = {}){
        // VAOWrapperを作ろう
        // meshesの翻訳データに基づいて作る
        // bufferは一通り用意するが、locationで指定されたものだけをpointerでVAAに落とす。
        // COLOR_1とかTEXCOORD_1とかも使えるようになる。
        // faceは使う場合は文字列で名前を指定する。nullにすると使われない。そういう場合もある。
        // bufferOnlyのオプションでバッファだけ用意し、レイアウトはこっちで決めたりできる。
        // その場合はcreateVBOLayoutと併用して使うデータを取得して色々決める。

        const {meshId = 0, primitiveId = 0, location = {}, face = 'f', bufferOnly = false} = options;
        const primitive = this.meshes[meshId].primitives[primitiveId];
        const {attributes, indices} = primitive;

        // POSITIONとかいろいろ入ってる。indexBuffer関連はINDICESを使おう。
        const attributeNames = Object.keys(location);

        let count;
        const buffer = {};
        // vaoのソースを作る
        let vaoSource = `@buffer \n <vbo> \n`;
        for(const [name, attribute] of Object.entries(attributes)){
          buffer[name] = attribute.data;
          // countはこれでいいのかって感じだけど同じメッシュでこれ違ってたら問題なのでいいかと
          count = attribute.count;
          vaoSource += `${name} buffer.${name};\n`;
        }
        vaoSource += `<ibo> \n`;
        if(face !== null){
          vaoSource += `${face} indices.data;\n`;
        }

        // bufferOnlyの場合、バッファだけ用意して、空っぽのVAOを作る。
        // たとえば同じバッファ群から複数のVAOを生成するのに使う。
        // locationが未指定の場合もそうしよう。これ以降の処理ができないからね。
        if(bufferOnly || Object.keys(location).length === 0){
          return VAOWrapper.create(gl, {
            count:count,
            layout:vaoSource,
            dict:{buffer:buffer, indices:indices}
          });
        }

        // 以下はbufferOnlyではなく、locationから一気にVAOを作ってしまう場合（デフォルト）
        // createVBOLayoutの重複呼び出しを避けるための処理
        // locationが未指定の場合は実行されず、これの一つ前までで終了とする。
        const vboLayout = this.createVBOLayout(gl, meshId, primitiveId);

        vaoSource += `@layout \n <pointer> \n`;
        for(const [name, index] of Object.entries(location)){
          vaoSource += `${index} ${vboLayout[name]};\n`;
        }

        return VAOWrapper.create(gl, {
          count:count,
          layout:vaoSource,
          dict:{buffer:buffer, indices:indices}
        });
      }
      createVBOLayout(gl, options = {}){
        // vboのlayout「だけ」を作る関数。他の情報は不要。
        const {meshId = 0, primitiveId = 0} = options;
        const primitive = this.meshes[meshId].primitives[primitiveId];
        const {attributes, indices} = primitive;
        const result = {};

        for(const [name, attribute] of Object.entries(attributes)){
          // typeのところは5126とか許されるよ。知らんかったかな？
          const {size, type, normalized} = attribute;
          const isInteger = (!normalized && (type === 5125 || type === 5213 || type === 5121));
          result[name] = ` ${name} ${size} ${type} ${normalized} 0 0 ${isInteger}`;
        }
        return result;
      }
      createTransformAnimations(gl, options = {}){
        // meshのtreeのglobalを取得できるようにするか。アクセスできるようにしよう。
        // modelでいいっすね
        // 流れとしては「update(frame)で更新」→「更新しつくしたうえでcomputeMeshGlobal()」
        // →「該当するmeshのmodel行列を取り出してセットする」
        const animations = this.animations.transform;
        const {meshId = 0, includeData = false} = options;
        const mesh = this.meshes[meshId];
        const transformAnimations = [];

        for(const animation of animations){
          if(animation.mesh !== meshId) continue;
          const {data, frames} = animation;
          // dataとframes. dataはMT4の配列でnodeのそれを上書きして構築するのがもう終わってる。
          // だからlocalに設定するだけ。
          // なお、個別にlocalを更新した後でmeshのglobalを一括して更新するんで、
          // それはGltfの関数として個別に用意するといいと思う。computeMeshGlobal()とかする。
          // 整数版
          const update = (frame) => {
            mesh.tree.local.set(data[frame % frames]);
          }
          // 1.1.10～frameに非整数を許して、補間出来るようにする。
          // 小数版
          const updateFloat = (frame) => {
            const currentFrame = Math.floor(frame);
            const fraction = frame - currentFrame;
            const nextFrame = currentFrame + 1;
            // ゼロ行列で初期化する。そのあとaddScalarで補間する。
            mesh.tree.local.init(0).addScalar(data[currentFrame % frames], 1-fraction).addScalar(data[nextFrame % frames], fraction);
          }
          const result = {update, updateFloat, frames};
          if(includeData){
            result.data = data;
          }
          transformAnimations.push(result);
        }

        return {animations:transformAnimations, model:mesh.tree.global};
      }
      computeMeshGlobal(){
        // rootTreesのtreeそれぞれに対してcomputeGlobalを実行する
        for(const root of this.rootTrees){
          BoneTree.computeGlobal(root);
        }
        // これで動くのかしら。まあ別にこれはできなくてもいいか。できたほうがいい？？
      }
      createWeightAnimations(gl, options = {}){
        // VBOWrapperで書き直そう
        // locationにターゲットattrの情報を入れる
        // POSITIONとかNORMALです
        // doubleってやると補間が可能になる
        // loopの時とそうでないときの場合分けはCPUでやる

        const {meshId = 0, primitiveId = 0, location = {}, includeData = false, double = false} = options;
        const primitive = this.meshes[meshId].primitives[primitiveId];
        const {targets} = primitive;
        const weightNum = targets.length;

        // 基本的にPOSITIONとNORMALだが、POSITIONのみの場合もある。他のAttrでも大丈夫かどうかは未検証
        // しかし4とかFloat32とか使ってるんでまあ、位置と法線だけかな...
        const attributeNames = Object.keys(location);
        // attributeが1つなら1つずらすだけでいいでしょう。2とは限らないのでこれをおく。
        // これの分だけスロットをずらせばよい。
        const attributeNum = attributeNames.length;
        const validAttributes = {};

        // POSITIONだけか、又はNORMALも。dataだけ配列で置き換える。バッファはこれを元に作る。
        for(const name of attributeNames){
          if(targets[0][name] === undefined) continue;
          // ターゲットとするアトリビュートの情報を取得しているっぽい
          const attr0 = targets[0][name];
          const eachTargets = {
            name:name,
            location:location[name], size:attr0.size, type:attr0.type,
            normalized:attr0.normalized, count:attr0.count
          };
          const data = [];
          for(let i=0; i<targets.length; i++){
            data.push(targets[i][name].data);
          }
          eachTargets.data = data;
          // 以降に登場する「attr」というのはここで構成した「valid attribute」である。
          validAttributes[name] = eachTargets;
        }

        const animations = this.animations.weight;
        const weightAnimations = [];

        for(let i=0, len=animations.length; i<len; i++){
          const animation = animations[i];
          if(animation.mesh !== meshId) continue;

          const outputData = animation.data;
          const frames = animation.frames;

          // ここにvとnか、もしくはvだけを入れる。更新処理もこれに従って構築する。
          // フレームごとのvやnのデータの配列を最終的に出力する形。
          const morphAttributes = {};
          for(const name of attributeNames){
            const attr = validAttributes[name];

            const morphAttr = {};
            const morphData = [];
            const data = attr.data;
            const WEIGHT_NUM = data.length;
            const VERTEX_NUM = data[0].length;
            // フレーム数分のデータを順繰りに登録していく
            // 内容は重み付き計算の済んだ型付配列がフレーム数だけある形
            for(let k=0; k<frames; k++){
              const lerpedData = new Array(VERTEX_NUM);
              lerpedData.fill(0);
              for(let l=0; l<WEIGHT_NUM; l++){
                const w = outputData[k][l];
                if(w===0){continue;}
                for(let m=0; m<VERTEX_NUM; m++){
                  lerpedData[m] += w * data[l][m];
                }
              }
              morphData.push(new Float32Array(lerpedData));
            }
            // そしてvalid attributeとしてのattrがmorphAttrに登録される仕組み。
            morphAttr.attr = attr;
            morphAttr.name = attr.name;
            morphAttr.data = morphData;

            // この時点ではバイト長だけ記録しといて、あとでバッファを作る形にする。
            // モーフattrの名前はユーザーサイドで決めて更新などに使う。
            const BYTE_LENGTH = morphData[0].length*4;
            morphAttr.dataByteLength = BYTE_LENGTH;

            morphAttributes[attr.name] = morphAttr;
          }

          // init時にここにモーフ用の登録名を登録して、bindやupdateの際にユーザーがいちいち
          // 名前を指定しなくてもいいようにする
          const morphVBONames = {};

          // バッファの初期化
          // ターゲット名に対してユーザーがモーフアトリビュートの名前を決める
          // doubleの場合は自動的に__shifted__が付与されて使われるのでメインだけ決める形
          // ロケーションは[attributeNum]とびになる
          // 例：{POSITION:'POSITION_MORPH', NORMAL:'NORMAL_MORPH'}
          // 複数のアニメーションで同じ名前を使っても問題ない
          // その場合は切り替えごとにユーザーが初期化する
          // 最初に全てのアニメで異なる名前でVBOを用意して初期化するのであればいちいち呼び出す必要は無い
          // つまり同じVBOで中身だけとっかえひっかえするか、予め全部作っておいて切り替えるか、ユーザーが決めるわけ。
          // もっともcreateBufferに比べればbufferDataはそこまでの負荷ではないけど...まあ違う名前を指定した方が無難っすね。
          const init = (vao, vboNames) => {
            for(const [name, morphAttr] of Object.entries(morphAttributes)){
              // 名前を記録
              const vboName = vboNames[name];
              morphVBONames[name] = vboName;
              // vaoのinitVBO関数で初期化する。doubleの場合は2つ分用意する。名前は自動的に「`${name}__shifted__`」で決まる
              vao.initVBO(vboName, morphAttr.dataByteLength, {usage:'dynamic_draw'});
              if(double){
                vao.initVBO(`${vboName}__shifted__`, morphAttr.dataByteLength, {usage:'dynamic_draw'});
              }
            }
          }

          // バッファのバインド。vaoに別のアニメをセットしたいときにこれを使う。
          const bind = (vao) => {
            vao.bind();
            for(const [name, morphAttr] of Object.entries(morphAttributes)){
              const vboName = morphVBONames[name];
              //gl.vertexAttribPointer(attr.location, attr.size, attr.type, attr.normalized, 0, 0);
              //gl.enableVertexAttribArray(attr.location);
              const attr = morphAttr.attr;

              vao.pointer(attr.location, {
                buffer:vboName, size:attr.size, type:attr.type, normalized:attr.normalized
              }, null);
              vao.enable(attr.location, null);
              if(double){
                vao.pointer(attr.location + attributeNum, {
                  buffer:`${vboName}__shifted__`, size:attr.size, type:attr.type, normalized:attr.normalized
                }, null);
                vao.enable(attr.location + attributeNum, null);
              }
            }
            vao.unbind();
          }

          // バッファの更新。アニメを動かす。
          const update = (vao, frame) => {
            for(const [name, morphAttr] of Object.entries(morphAttributes)){
              const vboName = morphVBONames[name];
              vao.updateVBO(vboName, morphAttr.data[frame % frames]);
              if(double){
                vao.updateVBO(`${vboName}__shifted__`, morphAttr.data[(frame + 1) % frames]);
              }
            }
          }

          const result = {init, bind, update, frames};
          // includeData:trueとするとanimationごとにdataが入る。
          // 型付配列がフレーム数分入ってる。
          if(includeData){
            result.data = {};
            for(const morphAttr of Object.values(morphAttributes)){
              result.data[morphAttr.name] = morphAttr.data;
            }
          }
          weightAnimations.push(result);
        }
        // なぜanimationsという形にするかというと、拡張の余地を用意しておかないとのちのち困る可能性があるから。
        return {animations:weightAnimations};
      }
      createSkinMeshAnimations(gl, options = {}){
        // さてやろうか
        const animations = this.animations.skinMesh;
        // skinごとにanimationを作り格納する
        // meshedを付与するのは属するそれらをすべて動かすので
        // boneの個数を付与するのはshaderで使うから（UBOの行列の個数）
        // bind/unbindはこっちで作ったUBOをスロットに入れたり出したりする関数
        // レイアウトはユーザーサイドでやる(UBO関係ないので)
        // updateはこっちで作ったUBOにこっちで管理してる行列データを動的更新でぶち込む関数
        // あとはTFFとかはユーザーがやる

        const {skinId = 0, double = false, includeData = false} = options;
        const skin = this.skins[skinId];
        const {bones, root, meshes} = skin;
        const boneNum = bones.length-1;

        const skinMeshAnimations = [];

        for(let i=0; i<animations.length; i++){
          const animation = animations[i];
          if(animation.skin !== skinId) continue;

          // data: nodeごとにフレーム数分の行列が入っている
          // frames: フレーム数
          const {data, frames} = animation;

          // 行列群を作る。フレーム数分だけ作る。
          // JOINTSとフレームで参照し、WEIGHTSを掛けて重み付き平均でskinMatrixを出す。
          const matrixArrays = [];

          for(let f=0; f<frames; f++){
            const mArray = [];
            for(let i=0; i<bones.length-1; i++){
              const t = bones[i].tree;
              const n = bones[i].nodeIndex;
              if(data[n] === undefined) continue;
              const localMatrix = data[n][f];
              t.local.set(localMatrix);
            }
            BoneTree.computeGlobal(root.tree);
            for(let i=0; i<bones.length-1; i++){
              mArray.push(...bones[i].tree.global.m);
            }
            const matrixArray = new Float32Array(mArray);
            matrixArrays.push(matrixArray);
          }

          // なので、次の仕事はそれが格納されているUBOを作ることである。
          // ユーザーはUBOを介して間接的に行列データにアクセスする。
          // なお includeData:true とするとmatrixDataにアクセスできるようになる
          if(!double){
            // UBOはフレームごとに1個だけ使う。ぶつ切り。
            const curUBO = UBOWrapper.create(gl, boneNum*64, {usage:'dynamic_draw', arrayType:'Float32Array'});

            // curUBOを指定したindexに入れたり出したり、あと内容をframeに応じてupdateする関数群
            const bind = (index) => {
              // double間違いチェック
              if(Array.isArray(index)){
                console.error("is double animation?");
                return;
              }
              curUBO.bindBufferBase(index);
            }
            const unbind = (index) => {
              curUBO.unbindBufferBase(index);
            }
            const update = (frame) => {
              curUBO.update(matrixArrays[frame % frames]);
            }

            const result = {frames, bind, unbind, update};
            if(includeData){ result.data = matrixArrays; } // データが必要な場合
            skinMeshAnimations.push(result);
          }else{
            // UBOは次のフレームと補間するために2個使う。ループしない場合、最後のフレームの次が無いので工夫が要る。
            const prevUBO = UBOWrapper.create(gl, boneNum*64, {usage:'dynamic_draw', arrayType:'Float32Array'});
            const nextUBO = UBOWrapper.create(gl, boneNum*64, {usage:'dynamic_draw', arrayType:'Float32Array'});

            // 2つ分やる。updateは(frame+1)%framesとなっているが、ノンループの場合これを最終フレームに対して実行するのはタブー。
            // ユーザーが避けてください。
            const bind = (indices) => {
              // double間違いチェック
              if(typeof(indices) === 'number'){
                console.error("is single animation?");
                return;
              }
              prevUBO.bindBufferBase(indices[0]);
              nextUBO.bindBufferBase(indices[1]);
            }
            const unbind = (indices) => {
              prevUBO.unbindBufferBase(indices[0]);
              nextUBO.unbindBufferBase(indices[1]);
            }
            const update = (frame) => {
              prevUBO.update(matrixArrays[frame % frames]);
              nextUBO.update(matrixArrays[(frame+1) % frames]);
            }

            const result = {frames, bind, unbind, update};
            if(includeData){ result.data = matrixArrays; } // データが必要な場合
            skinMeshAnimations.push(result);
          }

        }
        // animationsだけ分けて、共通のboneNumとmeshesとは別にする。
        // meshesに属するすべてのメッシュを動かす。boneNumはシェーダーで使う。
        return {animations:skinMeshAnimations, boneNum, root, meshes};

        // skinMeshAnimationsの流れ
        // 動かすメッシュにVAOのcount分のskinMatrixAttributeを用意し
        // それをTFFで更新する。UBO関連はユーザーがレイアウトを作り、0や1にハメる。
        // そのindexをこれを使って呼び出すとこっちで動かしてるUBOが反応するのでユーザーが直接UBOに触れる必要は無い
        // doubleの場合も同様
        // TFFで更新されたskinMatrixによりメッシュを動かす流れ
      }
      async loadTextures(){
        const {images} = this.gltf;
        if(images === undefined) return;

        for(let i=0; i<images.length; i++){
          const img = images[i];
          // Uint8Arrayをバイト文字列に変換する
          const ua = this.bufferViews[img.bufferView];

          let byteString = "";
          for (let k = 0, len = ua.byteLength; k < len; k++) {
            byteString += String.fromCharCode(ua[k]);
          }
          // base64Stringを生成
          const base64String = window.btoa(byteString);
          // URLを生成

          const mime = img.mimeType;
          const url = `data:${mime};base64,${base64String}`;
          //const texture = await ResourceLoader.getImage(url);
          const texture = await loadImage(url);
          this.textures.push(texture);
        }
      }
      getTexture(id = 0){
        return this.textures[id];
      }
      static calcFrames(data, acc, animation, fps){
        // channelのinputをすべて出してminのminとmaxのmaxで以下略
        let inputMin = Infinity;
        let inputMax = -Infinity;
        for(const channel of animation.channels){
          const sampler = animation.samplers[channel.sampler];
          const input = acc[sampler.input];
          inputMin = Math.min(inputMin, input.min[0]);
          inputMax = Math.max(inputMax, input.max[0]);
        }
        const frames = Math.round((inputMax-inputMin)*fps) + 1;
        return frames;
      }
      static calcOutputData(data, acc, sampler, frames){
        const {input, output} = sampler;
        const size = data[acc[output].bufferView].length / data[acc[input].bufferView].length;

        const outputData = data[acc[output].bufferView];
        const outputArray = [];
        for(let m=0; m<outputData.length; m+=size){
          outputArray.push(new Array(...outputData.slice(m, m+size)));
        }

        if(outputArray.length < frames){
          const result = [];
          for(let f=0; f<frames; f++){
            result.push(outputArray[0]);
          }
          return {data:result, frames};
        }
        return {data:outputArray, frames};
      }
      static createEmptyArray(data, frames = 1){
        // dataは配列。通常の配列にする。長さframesで用意する。
        const result = [];
        for(let i=0; i<frames; i++){
          result.push(new Array(...data));
        }
        return result;
      }
      static createTransform(aData, nData, defaultData, frames = 1){
        // animationサイドのデータがあるならそれを採用。
        // 無い場合はnodeのtransformで埋める
        // それも無ければdefaultDataで埋める。
        if(aData !== undefined){
          return aData;
        }
        if(nData.length > 0){
          return Gltf.createEmptyArray(nData, frames);
        }
        return Gltf.createEmptyArray(defaultData, frames);
      }
      static createNodeMatrix(node){
        // node単位で行列を計算する処理
        // skinMeshはアーマチュアにトランスフォームが設定されている場合があり、それを反映させるためのもの。
        // rotationはダイレクトに変えてしまおう
        const tf = node.tf;
        const t = (tf.t.length > 0 ?  tf.t : [0,0,0]);
        const r = (tf.r.length > 0 ? [tf.r[3], tf.r[0], tf.r[1], tf.r[2]] : [1,0,0,0]);
        const s = (tf.s.length > 0 ? tf.s : [1,1,1]);
        const m = new MT4();
        m.localTranslation(...t).localRotationQ(...r).localScale(...s);
        return m;
      }
      static createTransformArray(t, r, s, frames = 1){
        // t,r,sの配列は全部同じ長さ(frames)
        // localを順繰りに適用してMT4の配列を作ります。
        const result = new Array(frames);
        for(let k=0; k<frames; k++){
          const m = new MT4();
          m.localTranslation(...t[k]);
          m.localRotationQ(...r[k]);
          m.localScale(...s[k]);
          result[k] = m;
        }
        return result;
      }
    }

    // 単位行列
    Gltf.IDENTITY = new MT4();

    // ShaderPrototype, RenderSystem.
    // ShaderとProgramで名前を分けよう。
    // declaration: 定数などの宣言、UBOとかも。
    // global: 関数定義など。snipetなど。
    // main: 用意された変数の改変
    // outlet: fsのみ。出力出口
    // post: vsはミラー処理など。fsはポストエフェクト
    // output: vsは知らん。fsは出力の仕方を変える
    class ShaderPrototype{
      constructor(options = {}){
        const {name = 'default'} = options;
        this.vs = "";
        this.fs = "";
        this.name = name;
        this.programCount = 0;

        // descriptor.
        // 個々のShaderPrototypeにおいて上書きされる可能性がある。
        // 具体的にはvsのoutputなど。
        this.initialDescriptors = {
          vs:{
            declaration:"",
            global:"",
            main:"",
            post:"",
            output:""
          },
          fs:{
            declaration:"",
            global:"",
            outlet:"out vec4 fragColor;",
            main:"",
            post:"",
            output:"fragColor = color;"
          }
        }
        this.descriptors = {vs:{}, fs:{}};

        for(const key of Object.keys(this.initialDescriptors.vs)){
          this.descriptors.vs[key] = "";
        }
        for(const key of Object.keys(this.initialDescriptors.fs)){
          this.descriptors.fs[key] = "";
        }
        // ここで初期化する。RenderFreeの場合は上のやつがそのまま使われる。
        // それ以外については状況に応じていろいろ。再設定するのが基本。
        this.initDescriptors();

        // variales.
        this.variables = {
          precisions:{vs:{}, fs:{float:'high'}},
          varyings:{},
          attributes:{},
          uniforms:{vs:{}, fs:{}}
        }
        // constやUBOなどは現時点ではdeclarationに書いてねっていう段階です。
      }
      initDescriptors(target = "", name = ""){
        // 引数無しの場合はすべて初期化
        if(target === ""){
          this.initDescriptors("vs");
          this.initDescriptors("fs");
          return this;
        }
        // targetがvsでもなく、fsでもない場合は、実行されない
        if(target !== "vs" && target !== "fs"){
          console.error("invalid target");
          return this;
        }

        // 引数1個の場合はそれぞれすべて初期化
        if(name === ""){
          for(const key of Object.keys(this.descriptors[target])){
            this.descriptors[target][key] = this.initialDescriptors[target][key];
          }
          return this;
        }
        if(this.descriptors[target][name] === undefined) return this;
        // そうでなければ初期化リストで初期化
        this.descriptors[target][name] = this.initialDescriptors[target][name];
        return this;
      }
      setInitialDescriptors(code = ""){
        // 同じように書いて、デスクリプタの初期状態をいじる。なおwriteModeやdeclaration系はあっても無視される。
        const result = ShaderPrototype.parse(code);
        // 記述があったもののみ上書きされる仕組み。
        for(const key of Object.keys(result.vs)){
          if(this.initialDescriptors.vs[key] === undefined){ continue; }
          this.initialDescriptors.vs[key] = result.vs[key].content;
        }
        for(const key of Object.keys(result.fs)){
          if(this.initialDescriptors.fs[key] === undefined){ continue; }
          this.initialDescriptors.fs[key] = result.fs[key].content;
        }
        return this;
      }
      write(code = "", options = {}){
        const {showResult = false} = options;
        // 初期化は定義されているもののみに対して行う
        // <>定義のみで中身が空っぽならば初期化だけされる感じ。今後追加バージョンも用意するかも（attribute_aとか_wとか）
        // 汎用パーサーで書き換えてみる
        const result = ShaderPrototype.parse(code);
        if(showResult){ console.log(result); }

        // フラグは用いないことになった。

        // descriptors
        for(const key of Object.keys(this.descriptors.vs)){
          const descriptor = result.vs[key];
          if(descriptor !== undefined){
            // 上書きしか使ってないので上書きでいいっす。
            this.descriptors.vs[key] = descriptor.content;
          }
        }
        for(const key of Object.keys(this.descriptors.fs)){
          const descriptor = result.fs[key];
          if(descriptor !== undefined){
            // 上書きでいいっしょ
            this.descriptors.fs[key] = descriptor.content;
          }
        }

        // こっちはinitフラグのみ意味を持つ。なぜなら同じ名前、もしくは型の場合は自動上書きなので。
        const {varying:commonVarying} = result.common;
        const {precision:vsPrecision, attribute:vsAttribute, uniform:vsUniform} = result.vs;
        const {precision:fsPrecision, uniform:fsUniform} = result.fs;

        // varyings
        if(commonVarying !== undefined){
          for(const varying of commonVarying.content){
            this.variables.varyings[varying.name] = varying.type;
          }
        }
        // precisions (vs)
        if(vsPrecision !== undefined){
          for(const precision of vsPrecision.content){
            this.variables.precisions.vs[precision.type] = precision.precision;
          }
        }
        // attributes
        if(vsAttribute !== undefined){
          for(const attribute of vsAttribute.content){
            this.variables.attributes[attribute.name] = {location:attribute.location, type:attribute.type};
          }
        }
        // uniforms (vs)
        if(vsUniform !== undefined){
          for(const uniform of vsUniform.content){
            this.variables.uniforms.vs[uniform.name] = uniform.type;
          }
        }
        // precisions (fs)
        if(fsPrecision !== undefined){
          for(const precision of fsPrecision.content){
            this.variables.precisions.fs[precision.type] = precision.precision;
          }
        }
        // uniforms (fs)
        if(fsUniform !== undefined){
          for(const uniform of fsUniform.content){
            this.variables.uniforms.fs[uniform.name] = uniform.type;
          }
        }
        return this;
      }
      createPreDeclaration(){
        const result = {
          vs:{precision:``, varying:``, attribute:``, uniform:``},
          fs:{precision:``, varying:``, uniform:``}
        };
        for(const [type, precision] of Object.entries(this.variables.precisions.vs)){
          result.vs.precision += `precision ${precision}p ${type};\n`;
        }
        for(const [type, precision] of Object.entries(this.variables.precisions.fs)){
          result.fs.precision += `precision ${precision}p ${type};\n`;
        }
        for(const [name, type] of Object.entries(this.variables.varyings)){
          result.vs.varying += `out ${type} ${name};\n`;
          result.fs.varying += `in ${type} ${name};\n`;
        }
        for(const [name, value] of Object.entries(this.variables.attributes)){
          result.vs.attribute += `layout (location = ${value.location}) in ${value.type} ${name};\n`;
        }
        for(const [name, type] of Object.entries(this.variables.uniforms.vs)){
          result.vs.uniform += `uniform ${type} ${name};\n`;
        }
        for(const [name, type] of Object.entries(this.variables.uniforms.fs)){
          result.fs.uniform += `uniform ${type} ${name};\n`;
        }
        return result;
      }
      createShader(){
        const decl = this.createPreDeclaration();
        const {vs:v, fs:f} = this.descriptors;

        this.vs =`
#version 300 es
${decl.vs.precision}

${v.declaration}

${decl.vs.attribute}
${decl.vs.uniform}
${decl.vs.varying}

${v.global}

void main(){
  ${v.main.replaceAll(/\n/g, "\n  ")}
  ${v.post.replaceAll(/\n/g, "\n  ")}
  ${v.output.replaceAll(/\n/g, "\n  ")}
}
`;

        this.fs =`
#version 300 es
${decl.fs.precision}

${f.declaration}

${decl.fs.uniform}
${decl.fs.varying}

${f.global}

${f.outlet}

void main(){
  vec4 color = vec4(1.0);

  ${f.main.replaceAll(/\n/g, "\n  ")}

  ${f.post.replaceAll(/\n/g, "\n  ")}
  ${f.output.replaceAll(/\n/g, "\n  ")}
}
`;
      }
      createProgram(gl, params = {}){
        const defaultName = `${this.name}_${this.programCount++}`;
        const {
          name = defaultName, layout = {}, outVaryings = [], separate = true, uboLayout = {},
          showVertexShader = false, showFragmentShader = false,
          showUniforms = false, showAttributes = false
        } = params;

        // ここにあったmodifyShaderSourceのコードはProgramWrapperに委譲されました
        // エラー処理やソース開示もProgramWrapperのcompile関数内で実行されます

        const program = ProgramWrapper.create(gl, {
          vs:this.vs, fs:this.fs,
          name, layout, outVaryings, separate, uboLayout
        });
        program.createProgram({
          showVertexShader, showFragmentShader,
          showUniforms, showAttributes
        });
        return program;
      }
      static parse(code = ""){
        return parseDesignDescription(code, this.SHADER_DESIGN);
      }
    }

    // シェーダー解釈の場合のデザイン
    ShaderPrototype.SHADER_DESIGN = {
      layout:{
        common:{
          varying:{
            type:'enum', keys:['type', 'name'], values:['float', 'vHoge']
          }
        },
        vs:{
          precision:{
            type:'enum', keys:['precision', 'type'], values:['high', 'float']
          },
          attribute:{
            type:'enum', keys:['location', 'type', 'name'], values:[0, 'float', 'aHoge']
          },
          uniform:{
            type:'enum', keys:['type', 'name'], values:['float', 'uHoge']
          },
          declaration:{ type:'text' },
          global:{ type:'text' },
          main:{ type:'text' },
          post:{ type:'text' },
          output:{ type:'text' }
        },
        fs:{
          precision:{
            type:'enum', keys:['precision', 'type'], values:['high', 'float']
          },
          uniform:{
            type:'enum', keys:['type', 'name'], values:['float', 'uHoge']
          },
          declaration:{ type:'text' },
          global:{ type:'text' },
          outlet:{ type:'text' },
          main:{ type:'text' },
          post:{ type:'text' },
          output:{ type:'text' }
        }
      }
    };

    // 板ポリ芸。
    // 一番楽なのは順番とか適当で...宣言？
    // 宣言と外部コードとメインコードで全部、でいいっすね。
    // って思ったけど面倒だな。もうglobalとmainだけでいいや！！
    // vs/fsとGlobal/MainProcessは分けなくてもいいんですが、可読性のために分けています。
    // まああのあれ、fsしかいじらない場合もあるだろうし。
    // alignか...
    // center_yUp, center_yDown, leftUp, leftDownくらいかなぁ。
    // (0,0)を中心に置いてyが上か下か、コーナーは±1.
    // それと左上(0,0)もしくは左下(0,0)ですね。そしてデフォルトは 'leftUp' にする、と。
    // textureから取るときとかそうしますし。
    // original_uvは廃止。positionに改名。自由にいじってください。
    class PlaneShader extends ShaderPrototype{
      constructor(options = {}){
        super(options);
        const {align = 'leftUp'} = options;
        this.align = align;

        this.initialDescriptors.vs.output = `gl_Position = vec4(position, depth, 1.0);`;
        this.initDescriptors();
      }
      createShader(){
        // 純粋な板ポリ芸を書く。vUvをvaryingとして渡す。以下略。いじってもいい。基本は左上(0,0)で右下(1,1)です。uvですし。
        // 変更点と留意点
        // Precisionを導入。vsは要らんのだけど、fsの方でテクスチャとかで必要になるかも。
        // vsMainProcessでいじれるプリセット変数はvec2のuvとfloatのdepthです。
        // uvはvUvとしてfsに送られます。
        // fsMainProcessでいじれるプリセットはvec4のcolorのみです。
        // いずれもプリセットだけなので、Globalであれこれして導入したものについては自由にあれこれできます。
        const decl = this.createPreDeclaration();
        const {vs:v, fs:f} = this.descriptors;
        this.vs =`
#version 300 es
${decl.vs.precision}

const vec2[4] pos = vec2[](
  vec2(-1.0, -1.0), vec2(1.0, -1.0), vec2(-1.0, 1.0), vec2(1.0, 1.0)
);
out vec2 vUv;

${v.declaration}

${decl.vs.attribute}
${decl.vs.uniform}
${decl.vs.varying}

${v.global}

void main(){
  vec2 uv = pos[gl_VertexID];
  vec2 position = uv; // positionだろ普通。それで、いじれるようにする。
  float depth = 0.0; // depthもいじれるように

  ${PlaneShader.aligns[this.align].replaceAll(/\n/g, "\n  ")}

  ${v.main.replaceAll(/\n/g, "\n  ")}

  vUv = uv; // uvをいじれるようにする
  ${v.post.replaceAll(/\n/g, "\n  ")}
  ${v.output.replaceAll(/\n/g, "\n  ")}
}
`;
        this.fs =`
#version 300 es
${decl.fs.precision}

${f.declaration}

in vec2 vUv;

${decl.fs.uniform}
${decl.fs.varying}

${f.global}

${f.outlet}

void main(){
  vec2 uv = vUv;
  vec4 color = vec4(1.0);

  ${f.main.replaceAll(/\n/g, "\n  ")}

  ${f.post.replaceAll(/\n/g, "\n  ")}
  ${f.output.replaceAll(/\n/g, "\n  ")}
}
`;
      }
    }

    PlaneShader.aligns = {
      center_yUp:``,
      center_yDown:
`uv.y = -uv.y;
`,
      leftUp:
`uv.y = -uv.y;
uv = 0.5 + 0.5 * uv;
      `,
      leftDown:
`uv = 0.5 + 0.5 * uv;
`
    };

    // フィルター処理用
    // alignmentはleftDown. texture -> texture前提なので。
    // 本来の使い道ではないけど、leftDown固定なので、float texture swapもこれでいける。その場合サイズも固定だし。
    // width,heightを決めるとfsでiuv,idx,idyが与えられ、texelFetchで自由に隣接を取れる。同じサイズの場合はこれでいいだろう。
    // 4x4->2x2->1x1などのcompressionの場合は可変サイズの方がいいと思う。その場合はidxとidyを借用しつつuniformでiuvを再定義する。
    class FilterShader extends ShaderPrototype{
      constructor(options = {}){
        super(options);
        // こうしよう。
        const {width = 1, height = 1} = options;
        this.width = width;
        this.height = height;

        // 2Dでしか使わないのでdepthは0固定でいいと思うが、まあいいか。いじらないけどね。
        this.initialDescriptors.vs.output = `gl_Position = vec4(position, depth, 1.0);`;
        this.initDescriptors();
      }
      createShader(){
        // PlaneShaderに似ているが、leftDown固定である。まあもちろんいじるのは自由だが。
        // というのもtexture -> textureが前提のため、ビューポートの関係で同じピクセル同士で移り合うようにしたいため。
        // もちろんcompressionでもいい。そこは自由。
        // widthとheightを作る際にshaderOptionで指定すると
        // iuvがfsで使える
        // texelFetchでidxとidyで隣接を取れる
        // width,heightを決めずにw,hを自由に取ってuvに掛けてivec2しても可。
        // 出力はvec4のcolorだが、いじる場合もある。

        const decl = this.createPreDeclaration();
        const {vs:v, fs:f} = this.descriptors;
        this.vs =`
#version 300 es
${decl.vs.precision}

const vec2[4] pos = vec2[](
  vec2(-1.0, -1.0), vec2(1.0, -1.0), vec2(-1.0, 1.0), vec2(1.0, 1.0)
);
out vec2 vUv;

${v.declaration}

${decl.vs.attribute}
${decl.vs.uniform}
${decl.vs.varying}

${v.global}

void main(){
  vec2 uv = pos[gl_VertexID];

  vec2 position = uv; // これもおそらくいじる機会は無い。
  float depth = 0.0; // depthをいじる機会は多分無い

  // leftDown.
  uv = 0.5 + 0.5*uv;

  ${v.main.replaceAll(/\n/g, "\n  ")}

  vUv = uv;
  ${v.post.replaceAll(/\n/g, "\n  ")}
  ${v.output.replaceAll(/\n/g, "\n  ")}
}
`;
        this.fs =`
#version 300 es
${decl.fs.precision}

${f.declaration}

in vec2 vUv;
const vec2 cSize = vec2(float(${this.width}), float(${this.height}));

${decl.fs.uniform}
${decl.fs.varying}

// 独自にiuvを作りたい場合用にvec2のuSizeを用意する。
// iuvはivec2(uv * uSize)で簡単に作れる。
uniform vec2 uSize;

${f.global}

${f.outlet}

void main(){
  vec2 uv = vUv;
  ivec2 iuv = ivec2(uv * cSize);
  ivec2 idx = ivec2(1, 0);
  ivec2 idy = ivec2(0, 1);

  vec4 color = vec4(1.0);

  ${f.main.replaceAll(/\n/g, "\n  ")}

  ${f.post.replaceAll(/\n/g, "\n  ")}
  ${f.output.replaceAll(/\n/g, "\n  ")}
}
`;
      }
    }

    class PointShader extends ShaderPrototype{
      constructor(options = {}){
        super(options);
        // outputのデフォルトをクリアしておこう。
        this.initialDescriptors.vs.output = "";
        this.initDescriptors();
      }
      createShader(){
        // ほぼプレーンに近いですが、点関連の変数を扱いやすくしておきます。
        const decl = this.createPreDeclaration();
        const {vs:v, fs:f} = this.descriptors;

        this.vs =`
#version 300 es
${decl.vs.precision}

${v.declaration}

${decl.vs.attribute}
${decl.vs.uniform}
${decl.vs.varying}

${v.global}

void main(){
  float pointSize = 1.0; // mainでいじってください
  ${v.main.replaceAll(/\n/g, "\n  ")}
  ${v.post.replaceAll(/\n/g, "\n  ")}
  ${v.output.replaceAll(/\n/g, "\n  ")}
  gl_PointSize = pointSize;
}
`;

        this.fs =`
#version 300 es
${decl.fs.precision}

${f.declaration}

${decl.fs.uniform}
${decl.fs.varying}

${f.global}

${f.outlet}

void main(){
  vec2 pointCoord = gl_PointCoord; // 好きに使って。
  vec4 color = vec4(1.0);

  ${f.main.replaceAll(/\n/g, "\n  ")}

  ${f.post.replaceAll(/\n/g, "\n  ")}
  ${f.output.replaceAll(/\n/g, "\n  ")}
}
`;
      }
    }

    class TFFShader extends ShaderPrototype{
      constructor(options = {}){
        super(options);
        // ラスタライザを無効化「しない」場合はfalseにしてください。まあ二重否定わかりづらいっすね
        // あとuseOutVaryingsはフラグメントシェーダでそれを使うかどうかです。これも基本使わないっすね
        const {rasterizerDiscard = true, useOutVaryings = false} = options;
        this.rasterizerDiscard = rasterizerDiscard;
        this.useOutVaryings = useOutVaryings;
        // outputのデフォルトだけでなく全部クリアしよう。fsのoutletとoutputも基本不要なので。使うなら作ってくれ。
        this.initialDescriptors.vs.output = "";
        this.initialDescriptors.fs.outlet = "";
        this.initialDescriptors.fs.output = "";
        this.initDescriptors();
      }
      createShader(){
        // ほぼプレーンに近いですね。しかしpositionやcolorは仕事しない場合もあるんで、まあシンプルです。究極にプレーン。
        const decl = this.createPreDeclaration();
        const {vs:v, fs:f} = this.descriptors;

        this.vs =`
#version 300 es
${decl.vs.precision}

${v.declaration}

${decl.vs.attribute}
${decl.vs.uniform}
${decl.vs.varying}

${v.global}

void main(){
  ${v.main.replaceAll(/\n/g, "\n  ")}
  ${v.post.replaceAll(/\n/g, "\n  ")}
  ${v.output.replaceAll(/\n/g, "\n  ")}
}
`;

        // ラスタライザが死んでるならoutletとoutputは不要っすね
        // outVaryingsもラスタライザが死んでるなら仕事ないっすね
        this.fs =`
#version 300 es
${(this.rasterizerDiscard ? "" : decl.fs.precision)}

${f.declaration}

${decl.fs.uniform}
${(!this.rasterizerDiscard && this.useOutVaryings ? decl.fs.varying : "")}

${f.global}

${(this.rasterizerDiscard ? "" : f.outlet)}

void main(){
  ${f.main.replaceAll(/\n/g, "\n  ")}

  ${f.post.replaceAll(/\n/g, "\n  ")}
  ${(this.rasterizerDiscard ? "" : f.output.replaceAll(/\n/g, "\n  "))}
}
`;
      }
    }

    // 一応共通部分作るか
    // currentShaderの役割：programを作るまで
    // currentProgramの役割：setUniformなどの都合
    class RenderSystem{
      constructor(gl){
        this.gl = gl;
        this.shaders = {};
        this.programs = {}; // こういうことですね。programsを別途用意し、マルチ出力を可能にする。
        this.shaderFactory = (options) => {};
        this.currentShader = null; // やっぱ使うか。addShaderで登録される。getShaderの際にも登録される。createShader,createProgramで参照。
        this.currentProgram = null; // currentProgramだけ残そう。useProgramで起動、clearProgramで破棄。ステートマシンの委譲。
      }
      addShader(options = {}){
        // nameはoptionsに含めよう。shaderにも同じ名前を付けたいので。
        // なお同じ名前の場合、新しいshaderで初期化される。
        const {name = 'default'} = options;
        const shader = this.shaderFactory(options);
        this.shaders[name] = shader;
        // shader作ったらcurrentにset.
        this.currentShader = shader;
        return this;
      }
      setShader(name = 'default'){
        // currentにsetするだけの関数
        if(this.shaders[name] === undefined){ console.log('shader not found'); return this; }
        this.currentShader = this.shaders[name];
        return this;
      }
      getShader(name = ''){
        // 取得するだけの関数。指定が無ければcurrentが返る
        if(name === ''){ return this.currentShader; }
        if(this.shaders[name] === undefined){ console.log('shader not found'); return null; }
        return this.shaders[name];
      }
      getShaderSource(name = '', type = 'both'){
        // source取得。プログラム名とvs/fsを指定。
        // bothがデフォルトで、{vs,fs}の形でオブジェクトが返る
        if(name === ''){ return this.currentProgram.getShaderSource(type); }
        if(this.programs[name] === undefined){ console.log('program not found'); return null; }
        return this.programs[name].getShaderSource(type);
      }
      getProgram(name = ''){
        // 取得するだけの関数。指定が無ければcurrentが返る
        if(name === ''){ return this.currentProgram; }
        if(this.programs[name] === undefined){ console.log('program not found'); return null; }
        return this.programs[name];
      }
      deleteShader(name = 'default'){
        if(this.shaders[name] === undefined){ console.log('shader not found'); return this; }
        // nameのやつを消す。
        delete this.shaders[name];
        return this;
      }
      deleteProgram(name = 'default_0'){
        if(this.programs[name] === undefined){ console.log('program not found'); return this; }
        // nameのやつを消す。
        delete this.programs[name];
        return this;
      }
      createShader(name = ''){
        // 指定が無ければcurrentでshaderを作る。中身を確定させる。
        if(name === ''){
          this.currentShader.createShader();
          return this;
        }
        this.shaders[name].createShader();
        return this;
      }
      createProgram(params = {}){
        // currentに対してprogramを作る。nameはparamsに含める
        const program = this.currentShader.createProgram(this.gl, params);
        this.programs[program.name] = program;
        return this;
      }
      build(buildParams = {}, name = ''){
        // もしlayout以外何にも要らないのであれば...それを文字列として第一引数に置けます。
        // 第二引数は基本無視ですが、buildParamsが文字列の場合のみ、プログラム名を指定できます。
        // いや、おそらく一番使うのはprogramですから、objectであればprogramとみなすことにしましょう。
        // 残りはおそらくほぼ使われないだろう。
        if(typeof(buildParams) === 'string'){
          const properParams = {layout:buildParams};
          if(typeof(name) === 'string' && name !== ''){
            // nameを指定して名前だけ付ける
            properParams.program = {name:name};
          }else if(typeof(name) === 'object'){
            // objectにするとそれはprogramとみなされる。他の2つは不要という場合。
            // layout以外が必要な場合でおそらく一番多いユースケース...情報取得、UBO,TFF,まあいろいろ。
            properParams.program = name;
          }
          this.build(properParams);
          return this;
        }

        // addShader～createProgramまで一気にやる。layoutだけ文字列。
        // シェーダー名が空っぽの場合、defaultが延々と書き換えられ、再利用できない。ほとんどそれで十分だが。
        // プログラム名はprogramでnameで指定。使い分けるならここで指定する。
        const {shader = {}, layout = ``, layoutOptions = {}, program = {}} = buildParams;
        this.addShader(shader); // このときに自動的にcurrentが作ったシェーダーになる
        this.getShader().write(layout, layoutOptions);
        this.createShader().createProgram(program);
        return this;
      }
      useProgram(name = 'default_0'){
        // 以前はcurrentShaderに付随するprogramを起動させるものだったが、それだとshader:programで1:1になってしまう。
        // それを避けるためにこのような仕組みになった。
        // 1つしかprogramが存在しないならば、名前はdefault_0で確定なので、指定は必要ない。そうでないなら指定する。
        if(this.programs[name] === undefined){ console.log('program not found'); return null; }
        const program = this.programs[name];
        // currentを切り替える
        this.currentProgram = program;
        program.use();
        //this.gl.useProgram(program);
        return this;
      }
      clearProgram(){
        this.gl.useProgram(null);
        this.currentProgram = null;
        return this;
      }
      flush(){
        this.gl.flush();
        return this;
      }
      setUniform(){
        // uniformXの簡易処理を実行する。引数はglとprogram以外のすべてで、uniformXの順番通り。
        //uniformX(this.gl, this.currentProgram, ...arguments);
        this.currentProgram.setUniform(...arguments);
        return this;
      }
      static createTools(layout = ``, dict = {}){
        // RenderSystemの関数に格上げ。いずれtextureとか作れるようにする。
        const result = parseDesignDescription(layout, RenderSystem.TOOL_DESIGN, {dict});
        // カメラとコントローラーとライトを全部作る
        const tools = {camera:{}, standard:{}, pbr:{}};

        const {perse = null, ortho = null, controller = null} = result.camera;
        if(perse !== null){
          for(const data of perse.content){
            TypeErrorCatcher.throw(data.name, 'string', 'createTools camera.perse: invalid name specification.');
            tools.camera[data.name] = new QCameraPerse(data);
          }
        }
        if(ortho !== null){
          for(const data of ortho.content){
            TypeErrorCatcher.throw(data.name, 'string', 'createTools camera.ortho: invalid name specification.');
            tools.camera[data.name] = new QCameraOrtho(data);
          }
        }
        // この時点でtoolsに登録されているカメラの情報を流用する形。それが無いと失敗する。
        if(controller !== null){
          for(const data of controller.content){
            TypeErrorCatcher.throw(data.name, 'string', 'createTools camera.controller: invalid name specification.');
            tools.camera[data.name] = new CameraController(data.canvas, {
              cam:tools.camera[data.cameraName], rotationMode:data.rotationMode, topAxis:data.topAxis
            });
          }
        }

        // レイアウトを別々にしないと色々まずいだろう。分けよう。
        const {directional:sd = null, point:sp = null, spot:ss = null, layout:sLayout = null} = result.standard;
        if(sd !== null){
          for(const l of sd.content){
            TypeErrorCatcher.throw(l.name, 'string', 'createTools standard.directional: invalid name specification.');
            tools.standard[l.name] = new StandardDirectionalLight(l);
          }
        }
        if(sp !== null){
          for(const l of sp.content){
            TypeErrorCatcher.throw(l.name, 'string', 'createTools standard.point: invalid name specification.');
            tools.standard[l.name] = new StandardPointLight(l);
          }
        }
        if(ss !== null){
          for(const l of ss.content){
            TypeErrorCatcher.throw(l.name, 'string', 'createTools standard.spot: invalid name specification.');
            tools.standard[l.name] = new StandardSpotLight(l);
          }
        }
        if(sLayout !== null){
          tools.standard.layout = [];
          for(const ll of sLayout.content){
            tools.standard.layout.push({
              light:tools.standard[ll.name], location:ll.location
            });
          }
        }

        const {directional:pd = null, point:pp = null, spot:ps = null, layout:pLayout = null} = result.pbr;
        if(pd !== null){
          for(const l of pd.content){
            TypeErrorCatcher.throw(l.name, 'string', 'createTools pbr.directional: invalid name specification.');
            tools.pbr[l.name] = new PBRDirectionalLight(l);
          }
        }
        if(pp !== null){
          for(const l of pp.content){
            TypeErrorCatcher.throw(l.name, 'string', 'createTools pbr.point: invalid name specification.');
            tools.pbr[l.name] = new PBRPointLight(l);
          }
        }
        if(ps !== null){
          for(const l of ps.content){
            TypeErrorCatcher.throw(l.name, 'string', 'createTools pbr.spot: invalid name specification.');
            tools.pbr[l.name] = new PBRSpotLight(l);
          }
        }
        if(pLayout !== null){
          tools.pbr.layout = [];
          for(const ll of pLayout.content){
            tools.pbr.layout.push({
              light:tools.pbr[ll.name], location:ll.location
            });
          }
        }

        return tools;
      }
      static createTextureTools(gl, layout = ``, dict = {}){
        const result = parseDesignDescription(layout, RenderSystem.TEXTURE_TOOL_DESIGN, {dict});
        const tools = {texture:{}, sampler:{}};

        const {texture = null, init = null, update = null} = result.textures;
        if(texture !== null){
          for(const data of texture.content){
            TypeErrorCatcher.throw(data.name, 'string', 'createTextureTools textures.texture: invalid name specification.');
            const textureType = data.type;
            switch(textureType){
              case '2d':
                tools.texture[data.name] = Texture2DWrapper.create(gl, data.formatType); break;
              case 'cube':
                tools.texture[data.name] = TextureCubeWrapper.create(gl, data.formatType); break;
              case '2d_array':
                tools.texture[data.name] = Texture2DArrayWrapper.create(gl, data.formatType); break;
              case '3d':
                tools.texture[data.name] = Texture3DWrapper.create(gl, data.formatType); break;
            }
          }
        }
        if(init !== null){
          for(const data of init.content){
            TypeErrorCatcher.throw(data.name, 'string', 'createTextureTools textures.init: invalid name specification.');
            const tex = tools.texture[data.name];
            tex.init(data.index, {
              src:data.src, width:data.size[0], height:data.size[1], depth:data.size[2],
              premul:data.premul, alignment:data.alignment
            });
          }
        }
        if(update !== null){
          for(const data of update.content){
            TypeErrorCatcher.throw(data.name, 'string', 'createTextureTools textures.update: invalid name specification.');
            const tex = tools.texture[data.name];
            tex.updateLayer(data.index, data.src, data.layer, {
              premul:data.premul, alignment:data.alignment
            });
          }
        }

        const {sampler = null, filter = null, wrap = null, compare = null, bind = null} = result.samplers;
        if(sampler !== null){
          for(const data of sampler.content){
            TypeErrorCatcher.throw(data.name, 'string', 'createTextureTools samplers.sampler: invalid name specification.');
            tools.sampler[data.name] = SamplerWrapper.create(gl);
          }
        }
        if(filter !== null){
          for(const data of filter.content){
            TypeErrorCatcher.throw(data.name, 'string', 'createTextureTools samplers.filter: invalid name specification.');
            tools.sampler[data.name].filter = {min:data.min, mag:data.mag};
          }
        }
        if(wrap !== null){
          for(const data of wrap.content){
            TypeErrorCatcher.throw(data.name, 'string', 'createTextureTools samplers.wrap: invalid name specification.');
            tools.sampler[data.name].wrap = {s:data.s, t:data.t, r:data.r};
          }
        }
        if(compare !== null){
          for(const data of compare.content){
            TypeErrorCatcher.throw(data.name, 'string', 'createTextureTools samplers.compare: invalid name specification.');
            tools.sampler[data.name].compare = {mode:data.mode, func:data.func};
          }
        }
        if(bind !== null){
          for(const data of bind.content){
            TypeErrorCatcher.throw(data.name, 'string', 'createTextureTools samplers.bind: invalid name specification.');
            tools.sampler[data.name].bind(data.index);
          }
        }

        return tools;
      }
    }

    // RenderSystemの関数に格上げ
    RenderSystem.TOOL_DESIGN = {
      layout:{
        camera:{
          perse:{
            type:'enum',
            keys:['name', 'eye', 'center', 'top', 'fov', 'aspect', 'near', 'far'],
            values:['perseCamera', [0,0,4], [0,0,0], [0,1,0], Math.PI/3, 1, 0.01, 100]
          },
          ortho:{
            type:'enum',
            keys:['name', 'eye', 'center', 'top', 'width', 'height', 'near', 'far'],
            values:['orthoCamera', [0,0,4], [0,0,0], [0,1,0], 8, 8, 0.01, 100]
          },
          controller:{
            type:'enum',
            keys:['name', 'canvas', 'cameraName', 'rotationMode', 'topAxis'],
            values:['controller', null, 'perseCamera', 'axis', [0,1,0]]
          }
        },
        standard:{
          directional:{
            type:'enum',
            keys:['name', 'direction', 'diffuseColor', 'specularColor', 'specularPower'],
            values:['sdl', [0,0,1], [0.5,0.5,0.5], [1,1,1], 20]
          },
          point:{
            type:'enum',
            keys:['name', 'position', 'diffuseColor', 'specularColor', 'specularPower', 'distance', 'decay'],
            values:['spl', [0,0,3], [0.5,0.5,0.5], [1,1,1], 20, 3, 1]
          },
          spot:{
            type:'enum',
            keys:['name', 'position', 'direction', 'diffuseColor', 'specularColor', 'specularPower', 'distance', 'decay', 'coneCos'],
            values:['ssl', [0,0,6], [0,0,1], [0.5,0.5,0.5], [1,1,1], 20, 6, 1, 0.95]
          },
          layout:{
            type:'enum',
            keys:['name', 'location'],
            values:['light', 0]
          }
        },
        pbr:{
          directional:{
            type:'enum',
            keys:['name', 'direction', 'color'],
            values:['pdl', [0,0,1], [0.5,0.5,0.5]]
          },
          point:{
            type:'enum',
            keys:['name', 'position', 'color', 'distance', 'decay'],
            values:['ppl', [0,0,3], [0.5,0.5,0.5], 20, 1]
          },
          spot:{
            type:'enum',
            keys:['name', 'position', 'direction', 'color', 'distance', 'decay', 'coneCos', 'penumbraCos'],
            values:['psl', [0,0,3], [0,0,1], [0.5,0.5,0.5], 10, 1, 0.5, 1]
          },
          layout:{
            type:'enum',
            keys:['name', 'location'],
            values:['light', 0]
          }
        }
      }
    };

    RenderSystem.TEXTURE_TOOL_DESIGN = {
      layout:{
        textures:{
          texture:{
            type:'enum',
            keys:['name', 'type', 'formatType'],
            values:['tex0', '2d', 'rgba']
          },
          init:{
            // ソースによる初期化は2Dのみ可能
            // 2darray,3dについては配列の長さを3にする
            type:'enum',
            keys:['name', 'index', 'src', 'size', 'premul', 'alignment'],
            values:['tex0', '0', null, [null, null, null], true, 4]
          },
          update:{
            // レイヤー系のみ
            type:'enum',
            keys:['name', 'index', 'src', 'layer', 'premul', 'alignment'],
            values:['tex0', '0', null, 0, true, 4]
          }
        },
        samplers:{
          sampler:{
            type:'enum',
            keys:['name'],
            values:['smp0']
          },
          filter:{
            type:'enum',
            keys:['name', 'min', 'mag'],
            values:['smp0', 'linear', 'linear']
          },
          wrap:{
            type:'enum',
            keys:['name', 's', 't', 'r'],
            values:['smp0', 'clamp', 'clamp', 'clamp']
          },
          compare:{
            type:'enum',
            keys:['name', 'mode', 'func'],
            values:['smp0', 'compare_ref_to_texture', 'lequal']
          },
          bind:{
            type:'enum',
            keys:['name', 'index'],
            values:['smp0', 0]
          }
        }
      }
    };

    // 何にもしないFree. vsのoutputは自前で用意する。どうにでもできる。
    // たとえば2Dで簡単なattribute描画したい場合などに使う
    class RenderFree extends RenderSystem{
      constructor(gl){
        super(gl);
        this.shaderFactory = (options) => { return new ShaderPrototype(options); }
        this.addShader();
      }
      static create(){
        return new this(...arguments);
      }
    }

    class Render2D extends RenderSystem{
      constructor(gl){
        super(gl);
        this.shaderFactory = (options) => { return new PlaneShader(options); };
        this.addShader();
      }
      render(options = {}){
        // triangle_stripで板ポリ芸。optionsはまずcountかなぁ。インスタンシングしたい。
        const gl = this.gl;
        const {count = 0} = options;
        if(count === 0){
          gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
        }else{
          gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, count);
        }
      }
      static create(){
        return new this(...arguments);
      }
    }

    class RenderFilter extends RenderSystem{
      constructor(gl){
        super(gl);
        this.shaderFactory = (options) => { return new FilterShader(options); };
        this.addShader();
      }
      render(){
        // triangle_stripで板ポリ芸。特にオプションは要らないだろ。
        const gl = this.gl;
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      }
      static create(){
        return new this(...arguments);
      }
    }

    class RenderPoints extends RenderSystem{
      constructor(gl){
        super(gl);
        this.shaderFactory = (options) => { return new PointShader(options); };
        this.addShader();
      }
      render(options = {}){
        // pointsで点描画。optionはoffsetとcount.
        const {offset = 0, count = 1} = options;
        const gl = this.gl;
        gl.drawArrays(gl.POINTS, offset, count);
      }
      static create(){
        return new this(...arguments);
      }
    }

    class RenderTFF extends RenderSystem{
      constructor(gl){
        super(gl);
        this.shaderFactory = (options) => { return new TFFShader(options); };
        this.addShader();
      }
      render(options = {}){
        // ラスタライザをこっちでも指定しようか
        // というのも結局デフォルトでtrueなのはこっちも一緒なんでね
        // なおArrays描画しかできないのでoffsetとcountだけでいいっす
        // わざわざプログラムから取得してあれこれするのも面倒だろう。まあプログラムに付与できるのが一番だが...
        // 付与してもいいんだけど無効化する機会がそもそもほぼ皆無なんで、そしてTFFでは基本無効化するんで、特に不便ではないだろ。

        // tffLayoutは最大長さ4の配列で、使わない場合はnullを指定します。てか欠番できたっけ？まあいいか。
        // drawCallは文字列でもいいし、gl定数でもいいです。

        // tffLayoutが空っぽでも、外部的にtfoを用いれば、問題なく処理を実行できます。
        // その処理はVAOがやるっぽいんで、まあ、その場合はtffLayoutは空っぽでもOKです。
        const {
          tffLayout = [],
          rasterizerDiscard = true, drawCall = 'points',
          offset = 0, count = 1} = options;
        const gl = this.gl;
        // glEnum使いましょう。デフォルトはPOINTSで。
        const drawCallEnum = glEnum(drawCall);

        for(let i=0; i<4; i++){
          if(i >= tffLayout.length){ break; }
          if(tffLayout[i] === null) continue;
          tffLayout[i].bindBufferBaseTFF(i);
        }
        gl.beginTransformFeedback(drawCallEnum);
        if(rasterizerDiscard){ gl.enable(gl.RASTERIZER_DISCARD); }
        gl.drawArrays(drawCallEnum, offset, count);
        if(rasterizerDiscard){ gl.disable(gl.RASTERIZER_DISCARD); }
        gl.endTransformFeedback();
        for(let i=0; i<4; i++){
          if(i >= tffLayout.length){ break; }
          if(tffLayout[i] === null) continue;
          tffLayout[i].unbindBufferBaseTFF(i);
        }
      }
      static create(){
        return new this(...arguments);
      }
    }

    // NoLightShader
    // noLightなのでライティング機構が無いです。
    // lightingの方でライトオフすることもできるんですが、
    // そもそも使わないのとオンオフするのは別なので
    // 具体的にはあれ、キューブマップとかああいうの。射影テクスチャでもいい。
    // normalはデフォルトでは不使用。
    class NoLightShader extends ShaderPrototype{
      constructor(options = {}){
        super(options);
        const {useNormal = false, defaultAttribute = {}} = options;
        const {position = true} = defaultAttribute;
        this.useNormal = useNormal;
        this.useDefaultPositionAttribute = position;

        this.initialDescriptors.vs.output = `gl_Position = normalDeviceCoordinate;`;
        this.initDescriptors();
      }
      createShader(){
        // noLightなのでpositionとnormalだけであとは...あってもいいけどライティングはしない
        // normalがあるかどうかで微妙な違いはあるけど。
        // positionは0番,normalは1番で固定。
        const decl = this.createPreDeclaration();
        const {vs:v, fs:f} = this.descriptors;
        this.vs =`
#version 300 es
${decl.vs.precision}

${v.declaration}

${(this.useDefaultPositionAttribute ? 'layout (location = 0) in vec3 aPosition;' : '')}
${(this.useNormal ? 'layout (location = 1) in vec3 aNormal;' : '')}
${decl.vs.attribute}

// positionの生データ,model変換後のposition,modelView変換後のposition
out vec3 vLocalPosition; out vec3 vGlobalPosition; out vec3 vViewPosition; out vec4 vNormalDeviceCoordinate;
// normalの生データ,model変換後のnormal,modelView変換後のnormal
${(this.useNormal ? 'out vec3 vLocalNormal; out vec3 vGlobalNormal; out vec3 vViewNormal;' : '')}
${decl.vs.varying}

uniform mat4 uModelMatrix;
uniform mat4 uModelViewMatrix;
uniform mat4 uProjMatrix;
${(this.useNormal ? 'uniform mat3 uNormalMatrix; uniform mat3 uModelNormalMatrix;' : '')}
${decl.vs.uniform}

${v.global}

void main(){
  vec3 position = ${(this.useDefaultPositionAttribute ? 'aPosition;' : 'vec3(0.0);')}
  ${(this.useNormal ? 'vec3 normal = aNormal;' : '')}

  // position,normalを改変するためのプリプロセス
  ${v.main.replaceAll(/\n/g, "\n  ")}

  // local -> model変換 -> global -> view変換 -> view
  vLocalPosition = position;
  vec3 globalPosition = (vec4(position, 1.0) * uModelMatrix).xyz;
  vGlobalPosition = globalPosition;
  vec4 viewModelPosition = vec4(position, 1.0) * uModelViewMatrix;
  vViewPosition = viewModelPosition.xyz;
  // NDCはいずれ...射影テクスチャか。あれでなんかする...なんかすると思う。
  vec4 normalDeviceCoordinate = viewModelPosition * uProjMatrix;
  // 送っちゃえ
  vNormalDeviceCoordinate = normalDeviceCoordinate;

  // これ以外の、たとえば影描画などの場合の特殊なNDCとかはmainで出来るんで、これはこれでいいですね。

  // local -> model変換 -> global -> view変換 -> view
  ${(this.useNormal ? 'vLocalNormal = normal;' : '')}
  ${(this.useNormal ? 'vGlobalNormal = normalize(normal * uModelNormalMatrix);' : '')}
  ${(this.useNormal ? 'vViewNormal = normalize(normal * uNormalMatrix);' : '')}

  ${v.post.replaceAll(/\n/g, "\n  ")}

  ${v.output.replaceAll(/\n/g, "\n  ")}
}
`;

        // 色は自由に決めてね
        this.fs =`
#version 300 es
${decl.fs.precision}

${f.declaration}

in vec3 vLocalPosition; in vec3 vGlobalPosition; in vec3 vViewPosition; in vec4 vNormalDeviceCoordinate;
${(this.useNormal ? 'in vec3 vLocalNormal; in vec3 vGlobalNormal; in vec3 vViewNormal;' : '')}
${decl.fs.varying}

${decl.fs.uniform}

${f.global}

${f.outlet}

void main(){
  vec4 color = vec4(1.0);

  // materialColorは無く、直接colorをいじる。
  ${f.main.replaceAll(/\n/g, "\n  ")}

  // 本来はここでライティング処理

  // そのあとポストプロセス（透明度とか？）
  ${f.post.replaceAll(/\n/g, "\n  ")}
  ${f.output.replaceAll(/\n/g, "\n  ")}
}
`;
      }
    }

    // Position & Normalでライティング（フォン）
    // 彩色はON/OFF可能(uniform経由でシステムから)
    // あー、3種類全部要るんだ。まあ用意してからでいいか。面倒だけど仕方ないね。
    class StandardLightingShader extends ShaderPrototype{
      constructor(options = {}){
        super(options);
        const {lightCounts = {}, defaultAttribute = {}} = options;
        const {directional = 4, point = 4, spot = 4} = lightCounts;
        const {position = true, normal = true} = defaultAttribute;
        this.directionalLightCount = directional;
        this.pointLightCount = point;
        this.spotLightCount = spot;
        this.useDefaultPositionAttribute = position;
        this.useDefaultNormalAttribute = normal;

        this.initialDescriptors.vs.output = `gl_Position = normalDeviceCoordinate;`;
        this.initDescriptors();
      }
      createShader(){
        const decl = this.createPreDeclaration();
        const {vs:v, fs:f} = this.descriptors;

        // 冒頭の空行はカットされるので、こういう書き方でOKです。バージョン宣言は冒頭に来ないとエラーを吐くので。
        this.vs =`
#version 300 es
${decl.vs.precision}

${v.declaration}

${(this.useDefaultPositionAttribute ? 'layout (location = 0) in vec3 aPosition;' : '')}
${(this.useDefaultNormalAttribute ? 'layout (location = 1) in vec3 aNormal;' : '')}

${decl.vs.attribute}

// positionの生データ,model変換後のposition,modelView変換後のposition
out vec3 vLocalPosition;
out vec3 vGlobalPosition;
out vec3 vViewPosition;
out vec4 vNormalDeviceCoordinate;

// normalの生データ,model変換後のnormal,modelView変換後のnormal
out vec3 vLocalNormal;
out vec3 vGlobalNormal;
out vec3 vViewNormal;

${decl.vs.varying}

uniform mat4 uModelMatrix;
uniform mat4 uModelViewMatrix;
uniform mat4 uProjMatrix;
uniform mat3 uNormalMatrix; uniform mat3 uModelNormalMatrix;
${decl.vs.uniform}

${v.global}

void main(){
  vec3 position = ${(this.useDefaultPositionAttribute ? 'aPosition;' : 'vec3(0.0);')}
  vec3 normal = ${(this.useDefaultNormalAttribute ? 'aNormal;' : 'vec3(0.0, 0.0, 1.0);')}

  // position,normalを改変するためのプリプロセス
  ${v.main.replaceAll(/\n/g, "\n  ")}

  // local -> model変換 -> global -> view変換 -> view
  vLocalPosition = position;
  vec3 globalPosition = (vec4(position, 1.0) * uModelMatrix).xyz;
  vGlobalPosition = globalPosition;
  vec4 viewModelPosition = vec4(position, 1.0) * uModelViewMatrix;
  vViewPosition = viewModelPosition.xyz;
  // NDCはいずれ...射影テクスチャか。あれでなんかする...なんかすると思う。
  vec4 normalDeviceCoordinate = viewModelPosition * uProjMatrix;
  // 送っちゃえ
  vNormalDeviceCoordinate = normalDeviceCoordinate;

  // local -> model変換 -> global -> view変換 -> view
  vLocalNormal = normal;
  vGlobalNormal = normalize(normal * uModelNormalMatrix);
  vViewNormal = normalize(normal * uNormalMatrix);

  ${v.post.replaceAll(/\n/g, "\n  ")}
  ${v.output.replaceAll(/\n/g, "\n  ")}
}
`;

        // ライティング関連のuniformを用意します。
        // 3種類。ついでにnoLight,これはデフォルトでfalseですから、問題ないんですが、
        // 仕様上はきちんとfalseを入れます。システムサイドでいじる。
        this.fs =`
#version 300 es
${decl.fs.precision}

${f.declaration}

in vec3 vLocalPosition;
in vec3 vGlobalPosition;
in vec3 vViewPosition;
in vec4 vNormalDeviceCoordinate;

in vec3 vLocalNormal;
in vec3 vGlobalNormal;
in vec3 vViewNormal;

${decl.fs.varying}

// ----------------------- StandardLight -----------------------//
#define DIRECTIONAL_LIGHT_COUNT_MAX ${this.directionalLightCount}
#define POINT_LIGHT_COUNT_MAX ${this.pointLightCount}
#define SPOT_LIGHT_COUNT_MAX ${this.spotLightCount}

struct punctualLight{
  vec3 diffuse;
  vec3 specular;
};

// 方向
struct directionalLight{
  vec3 direction;
  vec3 diffuseColor;
  vec3 specularColor;
  float specularPower;
};

// 位置と距離
struct pointLight{
  vec3 position;
  float distance;
  float decay;
  vec3 diffuseColor;
  vec3 specularColor;
  float specularPower;
};

// 位置と方向と距離
struct spotLight{
  vec3 direction;
  vec3 position;
  float distance;
  float decay;
  float coneCos;
  vec3 diffuseColor;
  vec3 specularColor;
  float specularPower;
};

// punctual light
uniform directionalLight uDirectionalLights[DIRECTIONAL_LIGHT_COUNT_MAX];
uniform pointLight uPointLights[POINT_LIGHT_COUNT_MAX];
uniform spotLight uSpotLights[SPOT_LIGHT_COUNT_MAX];

// light count
uniform int uDirectionalLightCount;
uniform int uPointLightCount;
uniform int uSpotLightCount;

uniform bool uNoLight;
uniform vec3 uAmbientColor;

${decl.fs.uniform}

punctualLight directional(in directionalLight light, in vec3 fromPointToEye, in vec3 viewNormal){
  // diffuse.
  vec3 l = normalize(light.direction);
  float diffuseFactor = max(0.1, dot(l, viewNormal));

  // specular.
  vec3 reflectedLight = reflect(-l, viewNormal); // 入射光に使う関数なので逆にする
  float specularFactor = pow(max(0.0, dot(reflectedLight, fromPointToEye)), light.specularPower);

  // 個別に用意
  punctualLight c;
  c.diffuse = light.diffuseColor * diffuseFactor;
  c.specular = light.specularColor * specularFactor;
  return c;
}

punctualLight point(in pointLight light, in vec3 fromPointToEye, in vec3 viewPosition, in vec3 viewNormal){
  // distance factor.
  float d = length(light.position - viewPosition);
  // 逆二乗則にしよう。それでdecayは係数にしよう。デフォルトは1で。
  float distanceFactor = light.decay * min(1.0, pow(light.distance/(1e-6 + d), 2.0));

  //  diffuse.
  vec3 l = normalize(light.position - viewPosition);
  float diffuseFactor = max(0.1, dot(l, viewNormal));

  // specular.
  vec3 reflectedLight = reflect(-l, viewNormal); // 入射光に使う関数なので逆にする
  float specularFactor = pow(max(0.0, dot(reflectedLight, fromPointToEye)), light.specularPower);

  // 個別に用意
  punctualLight c;
  float factor = distanceFactor;
  c.diffuse = factor * light.diffuseColor * diffuseFactor;
  c.specular = factor * light.specularColor * specularFactor;
  return c;
}

punctualLight spot(in spotLight light, in vec3 fromPointToEye, in vec3 viewPosition, in vec3 viewNormal){
  // distance factor.
  float d = length(light.position - viewPosition);
  // 逆二乗則にしよう。それでdecayは係数にしよう。デフォルトは1で。
  float distanceFactor = light.decay * min(1.0, pow(light.distance/(1e-6 + d), 2.0));

  // diffuse.
  vec3 l = normalize(light.position - viewPosition);
  float diffuseFactor = max(0.1, dot(l, viewNormal));

  // angle factor
  vec3 ld = normalize(light.direction);
  float angleFactor = smoothstep(light.coneCos, 1.0, dot(l, ld));

  // specular.
  vec3 reflectedLight = reflect(-l, viewNormal); // 入射光に使う関数なので逆にする
  float specularFactor = pow(max(0.0, dot(reflectedLight, fromPointToEye)), light.specularPower);

  // 個別に用意
  punctualLight c;
  float factor = distanceFactor * angleFactor;
  c.diffuse = factor * light.diffuseColor * diffuseFactor;
  c.specular = factor * light.specularColor * specularFactor;
  return c;
}
// ----------------------- StandardLightここまで -----------------------//

${f.global}

${f.outlet}

void main(){
  vec3 viewPosition = vViewPosition;
  vec3 fromPointToEye = normalize(-vViewPosition);
  vec3 viewNormal = normalize(vViewNormal);

  vec4 color = vec4(1.0);

  // materialColorの可能性は主に3つ。
  // 1. 単色(uniform) 2. 頂点色(varying) 3.テクスチャ彩色(varying & uniform, 様々な可能性)
  vec3 materialColor = vec3(1.0);

  // viewNormal(bump mapping)やmaterialColor(vertex color)をいじるパート
  ${f.main.replaceAll(/\n/g, "\n  ")}

  vec3 diffuse = vec3(0.0);
  vec3 specular = vec3(0.0);
  vec3 ambient = uAmbientColor;

  if(!uNoLight){
    for(int i=0; i<DIRECTIONAL_LIGHT_COUNT_MAX; i++){
      if(i == uDirectionalLightCount) break;
      punctualLight dl = directional(uDirectionalLights[i], fromPointToEye, viewNormal);
      diffuse += dl.diffuse;
      specular += dl.specular;
    }
    for(int i=0; i<POINT_LIGHT_COUNT_MAX; i++){
      if(i == uPointLightCount) break;
      punctualLight pl = point(uPointLights[i], fromPointToEye, viewPosition, viewNormal);
      diffuse += pl.diffuse;
      specular += pl.specular;
    }
    for(int i=0; i<SPOT_LIGHT_COUNT_MAX; i++){
      if(i == uSpotLightCount) break;
      punctualLight sl = spot(uSpotLights[i], fromPointToEye, viewPosition, viewNormal);
      diffuse += sl.diffuse;
      specular += sl.specular;
    }
    color.rgb = materialColor * diffuse + specular + ambient;
  }else{
    // noLightの場合はmaterialColorをそのまま使う
    color.rgb = materialColor + ambient;
  }

  // そのあとポストプロセス（透明度とか？）
  ${f.post.replaceAll(/\n/g, "\n  ")}
  ${f.output.replaceAll(/\n/g, "\n  ")}
}
`;
      }
    }

    // Position & Normalでライティング（PBR）
    // 彩色はON/OFF可能(uniform経由でシステムから)
    // Standardと仕組みが違うんですが、ここだけ...
    class PBRLightingShader extends ShaderPrototype{
      constructor(options = {}){
        super(options);
        const {lightCounts = {}, defaultAttribute = {}} = options;
        const {directional = 4, point = 4, spot = 4} = lightCounts;
        const {position = true, normal = true} = defaultAttribute;
        this.directionalLightCount = directional;
        this.pointLightCount = point;
        this.spotLightCount = spot;
        this.useDefaultPositionAttribute = position;
        this.useDefaultNormalAttribute = normal;

        this.initialDescriptors.vs.output = `gl_Position = normalDeviceCoordinate;`;
        this.initDescriptors();
      }
      createShader(){
        const decl = this.createPreDeclaration();
        const {vs:v, fs:f} = this.descriptors;

        this.vs =`
#version 300 es
${decl.vs.precision}

${v.declaration}

${(this.useDefaultPositionAttribute ? 'layout (location = 0) in vec3 aPosition;' : '')}
${(this.useDefaultNormalAttribute ? 'layout (location = 1) in vec3 aNormal;' : '')}
${decl.vs.attribute}

// positionの生データ,model変換後のposition,modelView変換後のposition
out vec3 vLocalPosition; out vec3 vGlobalPosition; out vec3 vViewPosition; out vec4 vNormalDeviceCoordinate;
// normalの生データ,model変換後のnormal,modelView変換後のnormal
out vec3 vLocalNormal; out vec3 vGlobalNormal; out vec3 vViewNormal;
${decl.vs.varying}

uniform mat4 uModelMatrix;
uniform mat4 uModelViewMatrix;
uniform mat4 uProjMatrix;
uniform mat3 uNormalMatrix; uniform mat3 uModelNormalMatrix;
${decl.vs.uniform}

${v.global}

void main(){
  vec3 position = ${(this.useDefaultPositionAttribute ? 'aPosition;' : 'vec3(0.0);')}
  vec3 normal = ${(this.useDefaultNormalAttribute ? 'aNormal;' : 'vec3(0.0, 0.0, 1.0);')}

  // position,normalを改変するためのプリプロセス
  ${v.main.replaceAll(/\n/g, "\n  ")}

  // local -> model変換 -> global -> view変換 -> view
  vLocalPosition = position;
  vec3 globalPosition = (vec4(position, 1.0) * uModelMatrix).xyz;
  vGlobalPosition = globalPosition;
  vec4 viewModelPosition = vec4(position, 1.0) * uModelViewMatrix;
  vViewPosition = viewModelPosition.xyz;
  // NDCはいずれ...射影テクスチャか。あれでなんかする...なんかすると思う。
  vec4 normalDeviceCoordinate = viewModelPosition * uProjMatrix;
  // 送っちゃえ
  vNormalDeviceCoordinate = normalDeviceCoordinate;

  // local -> model変換 -> global -> view変換 -> view
  vLocalNormal = normal;
  vGlobalNormal = normalize(normal * uModelNormalMatrix);
  vViewNormal = normalize(normal * uNormalMatrix);

  ${v.post.replaceAll(/\n/g, "\n  ")}
  ${v.output.replaceAll(/\n/g, "\n  ")}
}
`;

        this.fs =`
#version 300 es
${decl.fs.precision}

${f.declaration}

in vec3 vLocalPosition; in vec3 vGlobalPosition; in vec3 vViewPosition; in vec4 vNormalDeviceCoordinate;
in vec3 vLocalNormal; in vec3 vGlobalNormal; in vec3 vViewNormal;
${decl.fs.varying}

// ----------------------- PBRLight -----------------------//
// 使うものだけ
// PI,PI2は被るといけないので排除。EPSILONも当たり障りのない名前にする。
#define EPSILON_PBR 1e-6
#define saturate(a) clamp( a, 0.0, 1.0 ) // 計算で使う

#define DIRECTIONAL_LIGHT_COUNT_MAX ${this.directionalLightCount}
#define POINT_LIGHT_COUNT_MAX ${this.pointLightCount}
#define SPOT_LIGHT_COUNT_MAX ${this.spotLightCount}

// 入射光
struct IncidentLight {
  vec3 color;
  vec3 direction;
  bool visible;  // 光が届くときtrue
};

// 反射光（必要な分だけ）
struct ReflectedLight {
  vec3 directDiffuse;
  vec3 directSpecular;
};

// positionはvViewPositionそのままで
// normalはvViewNormalを正規化する
// viewDirは-positionの正規化
struct GeometricContext {
  vec3 position;
  vec3 normal;
  vec3 viewDir;
};

// specularRoughnessはroughnessそのまま
// diffuseColorとspecularColorをmetalnessから計算する
struct Material {
  vec3 diffuseColor;
  vec3 specularColor;
  float specularRoughness;
};

// ライトの構造体とライティングルーチン

// ライトについては送るときに
// 方向はview行列でview空間に落としておく
// 点光源とスポットライトもモデルビューで位置をビューに落としておくこと

// 平行光
struct directionalLight {
  vec3 direction;
  vec3 color;
};

// 点光源
struct pointLight {
  vec3 position;
  vec3 color;
  float distance;
  float decay;  // 減衰率
};

// スポットライト
// ざっくりいうと
// penumbraCosまでいくとあそこが1になるんですよ
// coneCosぎりぎりで0ですね
// smoothstepってのはそういうこと
// なお送る前にcosに変換していますね...
struct spotLight {
  vec3 position;
  vec3 direction;
  vec3 color;
  float distance;
  float decay;
  float coneCos;
  float penumbraCos;
};

// punctual light
uniform directionalLight uDirectionalLights[DIRECTIONAL_LIGHT_COUNT_MAX];
uniform pointLight uPointLights[POINT_LIGHT_COUNT_MAX];
uniform spotLight uSpotLights[SPOT_LIGHT_COUNT_MAX];

// light count
uniform int uDirectionalLightCount;
uniform int uPointLightCount;
uniform int uSpotLightCount;

// albedoはmaterialColor扱いにする形で。あとambientにしよう。
uniform float uMetallic;
uniform float uRoughness;

uniform vec3 uAmbientColor;
uniform bool uNoLight;

${decl.fs.uniform}

// 光が届くときにtrueを返す。pointLightとspotLightで使う
bool testLightInRange(const in float lightDistance, const in float cutoffDistance) {
  return any(bvec2(cutoffDistance == 0.0, lightDistance < cutoffDistance));
}

// 減衰を調べるコード
// 当然だが平行光に減衰の概念は適用されない
float punctualLightIntensityToIrradianceFactor(const in float lightDistance, const in float cutoffDistance, const in float decayExponent) {
  if (decayExponent > 0.0) {
    return pow(saturate(-lightDistance / cutoffDistance + 1.0), decayExponent);
  }

  return 1.0;
}

// 平行光の放射照度ファクター
// 平行なので必ず届くし、色と方向があるだけ。
void getDirectionalDirectLightIrradiance(const in directionalLight light, const in GeometricContext geometry, out IncidentLight directLight) {
  directLight.color = light.color;

  directLight.direction = light.direction;

  directLight.visible = true;
}

// 点光源の放射照度ファクター
// 位置により届くかどうかや減衰の度合いが決まる
// より点光源らしいふるまいとなっている
void getPointDirectLightIrradiance(const in pointLight light, const in GeometricContext geometry, out IncidentLight directLight) {
  vec3 L = light.position - geometry.position;
  directLight.direction = normalize(L);

  float lightDistance = length(L);
  if (testLightInRange(lightDistance, light.distance)) {
    directLight.color = light.color;
    directLight.color *= punctualLightIntensityToIrradianceFactor(lightDistance, light.distance, light.decay);
    directLight.visible = true;
  } else {
    directLight.color = vec3(0.0);
    directLight.visible = false;
  }
}

// coneCosで0, penumbraCosで1ですね。間で0～1ですね。つまり充分傘の内側に
// 居れば1だということ。

void getSpotDirectLightIrradiance(const in spotLight light, const in GeometricContext geometry, out IncidentLight directLight) {
  vec3 L = light.position - geometry.position;
  directLight.direction = normalize(L);

  float lightDistance = length(L);
  float angleCos = dot(directLight.direction, light.direction);

  if (all(bvec2(angleCos > light.coneCos, testLightInRange(lightDistance, light.distance)))) {
    float spotEffect = smoothstep(light.coneCos, light.penumbraCos, angleCos);
    directLight.color = light.color;
    directLight.color *= spotEffect * punctualLightIntensityToIrradianceFactor(lightDistance, light.distance, light.decay);
    directLight.visible = true;
  } else {
    directLight.color = vec3(0.0);
    directLight.visible = false;
  }
}

// BRDF関連のルーチン群

// Normalized Lambert
vec3 DiffuseBRDF(vec3 diffuseColor) {
  return diffuseColor / 3.14159265359;
}

vec3 F_Schlick(vec3 specularColor, vec3 H, vec3 V) {
  return (specularColor + (1.0 - specularColor) * pow(1.0 - saturate(dot(V,H)), 5.0));
}

float D_GGX(float a, float dotNH) {
  float a2 = a*a;
  float dotNH2 = dotNH*dotNH;
  float d = dotNH2 * (a2 - 1.0) + 1.0;
  return a2 / (3.14159265359 * d * d);
}

float G_Smith_Schlick_GGX(float a, float dotNV, float dotNL) {
  float k = a*a*0.5 + EPSILON_PBR;
  float gl = dotNL / (dotNL * (1.0 - k) + k);
  float gv = dotNV / (dotNV * (1.0 - k) + k);
  return gl*gv;
}

// Cook-Torrance
vec3 SpecularBRDF(const in IncidentLight directLight, const in GeometricContext geometry, vec3 specularColor, float roughnessFactor) {

  vec3 N = geometry.normal;
  vec3 V = geometry.viewDir;
  vec3 L = directLight.direction;

  float dotNL = saturate(dot(N,L));
  float dotNV = saturate(dot(N,V));
  vec3 H = normalize(L+V);
  float dotNH = saturate(dot(N,H));
  float dotVH = saturate(dot(V,H));
  float dotLV = saturate(dot(L,V));
  float a = roughnessFactor * roughnessFactor;

  float D = D_GGX(a, dotNH);
  float G = G_Smith_Schlick_GGX(a, dotNV, dotNL);
  vec3 F = F_Schlick(specularColor, V, H);
  return (F*(G*D))/(4.0*dotNL*dotNV+EPSILON_PBR);
}

// RenderEquations(RE)
void RE_Direct(const in IncidentLight directLight, const in GeometricContext geometry, const in Material material, inout ReflectedLight reflectedLight) {

  float dotNL = saturate(dot(geometry.normal, directLight.direction));
  vec3 irradiance = dotNL * directLight.color;

  // punctual light
  irradiance *= 3.14159265359;

  reflectedLight.directDiffuse += irradiance * DiffuseBRDF(material.diffuseColor);
  reflectedLight.directSpecular += irradiance * SpecularBRDF(directLight, geometry, material.specularColor, material.specularRoughness);
}
// ----------------------- PBRLightここまで -----------------------//

${f.global}

${f.outlet}
void main(){
  // この辺はStandardLightと一緒ですが、実は逆で、こっちからあっちに逆輸入したんですよね。
  // ややこしいのでこの辺に関してはStandardLightに表記を統一します。albedoは残します。厳密には違う概念なので。
  // たとえばbump mappnigでviewNormalをいじる場合、どちらの場合も「viewNormal」をいじります。
  vec3 viewPosition = vViewPosition;
  vec3 fromPointToEye = normalize(-vViewPosition);
  vec3 viewNormal = normalize(vViewNormal);

  vec4 color = vec4(1.0);

  // albedoの可能性は主に3つ。
  // 1. 単色(uniform) 2. 頂点色(varying) 3.テクスチャ彩色(varying & uniform, 様々な可能性)
  vec3 albedo = vec3(1.0);

  // viewNormal(bump mapping)やalbedo(vertex color)をいじるパート
  ${f.main.replaceAll(/\n/g, "\n  ")}

  // ここでコンテクストを用意する
  GeometricContext geometry;
  geometry.position = viewPosition; // こういうこと？
  geometry.viewDir = fromPointToEye;
  geometry.normal = viewNormal;

  vec3 diffuse = vec3(0.0);
  vec3 specular = vec3(0.0);
  vec3 ambient = uAmbientColor;

  // metallicが大きいとスペキュラ優先
  // 小さいとalbedo優先
  Material material;
  material.diffuseColor = mix(albedo, vec3(0.0), uMetallic);
  material.specularColor = mix(vec3(0.04), albedo, uMetallic);
  material.specularRoughness = uRoughness;

  // 以下、ライティング
  if(!uNoLight){
    // 入射光の構造体だけ作っておいて今からいじる
    IncidentLight directLight;
    // とはいえ間接的に使うだけで、resultは上記のreflectedLightだけども。
    // 要はメソッド内で内容をいじるために存在する媒体
    // 反射光を計算するために入射光が要るということ

    // コンストラクタで初期化
    ReflectedLight reflectedLight = ReflectedLight(vec3(0.0), vec3(0.0));

    // directional light
    for (int i=0; i<DIRECTIONAL_LIGHT_COUNT_MAX; ++i) {
      if (i >= uDirectionalLightCount) break;
      getDirectionalDirectLightIrradiance(uDirectionalLights[i], geometry, directLight);
      RE_Direct(directLight, geometry, material, reflectedLight);
    }

    // point light
    for (int i=0; i<POINT_LIGHT_COUNT_MAX; ++i) {
      if (i >= uPointLightCount) break;
      getPointDirectLightIrradiance(uPointLights[i], geometry, directLight);
      if (directLight.visible) {
        RE_Direct(directLight, geometry, material, reflectedLight);
      }
    }

    // spot light
    for (int i=0; i<SPOT_LIGHT_COUNT_MAX; ++i) {
      if (i >= uSpotLightCount) break;
      getSpotDirectLightIrradiance(uSpotLights[i], geometry, directLight);
      if (directLight.visible) {
        RE_Direct(directLight, geometry, material, reflectedLight);
      }
    }

    color.rgb = reflectedLight.directDiffuse + reflectedLight.directSpecular + ambient;
  }else{
    color.rgb = albedo + ambient;
  }

  // そのあとポストプロセス（透明度とか？）
  ${f.post.replaceAll(/\n/g, "\n  ")}
  ${f.output.replaceAll(/\n/g, "\n  ")}
}
`
      }
    }

    // リサイズモジュール
    // リサイズの際はこれを外部的に作り、カメラシステムに渡す。
    // checkFunctionの役割：画面サイズに対し、欲しいキャンバスの横と縦を返す。全画面ならそのまま返す。
    // projFunctionの役割：モジュールに対し、それのw,hに基づいて（基づかなくてもいいが）setProjの引数を構成して返す。
    class ResizeModule{
      constructor(w=1, h=1, dpr=1){
        this.w = w;
        this.h = h;
        this.dpr = dpr;
        this.checkFunction = (w, h) => { return {w:w, h:h}; };
        this.projFunction = (rm) => { return {aspect:rm.w/rm.h}; };
      }
      set set_check(func){
        this.checkFunction = func;
      }
      set set_proj(func){
        this.projFunction = func;
      }
      check(w, h){
        return this.checkFunction(w, h);
      }
      proj(){
        return this.projFunction(this);
      }
      update(newSize){
        this.w = newSize.w;
        this.h = newSize.h;
      }
      viewport(gl){
        gl.viewport(0, 0, this.w*this.dpr, this.h*this.dpr);
      }
    }

    // カメラヘルパー
    class CameraHelper{
      constructor(gl, cam){
        // glを管理する必要は無いんだよな。これはVAOが管理するものだから。Helperが持っていても使う機会がない。
        this.cam = null;
        this.vao = null;
        this.positionVectors = [];
        for(let i=0; i<9; i++){ this.positionVectors.push(Vecta.create()); }
        this.positions = new Float32Array(27);
        this.init(gl, cam);
      }
      init(gl, cam){
        this.cam = cam;
        this.updatePositions();
        const indices = [
          0,1,0,2,0,3,0,4, 1,5,2,6,3,7,4,8, 1,2,2,4,4,3,3,1, 5,6,6,8,8,7,7,5
        ];
        this.vao = VAOWrapper.create(gl, {
          count:9,
          layout:`
            @buffer
              <vbo> p positions;
              <ibo> l indices;
            @layout
              <pointer> 0 p;
              <ibo> l;
          `,
          dict:{indices, positions:this.positions}
        });
      }
      getClip(){
        if(this.cam instanceof QCameraPerse){
          const {fov, aspect, near, far} = this.cam;
          const nearH = near*Math.tan(fov/2);
          const nearW = nearH*aspect;
          const farH = far*Math.tan(fov/2);
          const farW = farH*aspect;
          return {nearW, nearH, farW, farH};
        }
        if(this.cam instanceof QCameraOrtho){
          const {width, height} = this.cam;
          // width,heightは差し渡しの長さなので0.5倍する
          return {nearW:width*0.5, nearH:height*0.5, farW:width*0.5, farH:height*0.5};
        }
        return {nearW:1, nearH:1, farW:1, farH:1};
      }
      updatePositions(){
        const {eye, up, side, front, near, far} = this.cam;
        for(let i=0; i<9; i++){
          this.positionVectors[i].set(eye);
        }
        // frontは手前向きなので-を付ける
        for(let i=1; i<=4; i++){ this.positionVectors[i].addScalar(front, -near); }
        for(let i=5; i<=8; i++){ this.positionVectors[i].addScalar(front, -far); }
        const {nearW, nearH, farW, farH} = this.getClip();
        const coeff = [[-1,-1],[1,-1],[-1,1],[1,1]];
        for(let i=0; i<4; i++){
          this.positionVectors[i+1].addScalar(side, nearW*coeff[i][0]).addScalar(up, nearH*coeff[i][1]);
          this.positionVectors[i+5].addScalar(side, farW*coeff[i][0]).addScalar(up, farH*coeff[i][1]);
        }
        for(let i=0; i<9; i++){
          this.positions[3*i] = this.positionVectors[i].x;
          this.positions[3*i+1] = this.positionVectors[i].y;
          this.positions[3*i+2] = this.positionVectors[i].z;
        }
      }
      update(){
        this.updatePositions();
        // この際にvaoはクリアされる。とはいえ基本VAOはバインドして用が済んだらクリアするんで、
        // このタイミングでVAOが何かしらbindされていることはおそらく無いだろう。問題ない。
        this.vao.updateVBO('p', this.positions);
      }
      display(){
        this.vao.bind();
        this.vao.drawElements('lines');
        this.vao.unbind();
      }
      static create(gl, cam){
        return new this(gl, cam);
      }
    }

    // カメラ部分を分離して、組み込む形にする。
    // キャンバスもカメラでしか使わないのでこっちでやる
    // Render3Dのupdateは廃止し、viewMatrixの準備はsetMatricesでやる。そうしないと複数のRender3Dを使い分ける際に不便。
    // こっちでupdateする。
    // さらにactiveを用意してactiveでない場合はautoReset内のリセットイベントが発生しないようにする
    // カメラの切り替え用。

    // canvasは必須ではないがccを楽に用意するなら必須
    // リサイズやリセットはccを外部的に用意すればいかようにもできる

    // autoReset廃止。reset:'none'/'manual'/'auto'.
    // 指定方法ざっくり。ccを使う場合：ccのみ。ccを使わない場合：リサイズしたいならcamとcvs(とrm), しないならcamだけ。
    // helperはglが無いと作れないので、helperを使う場合はきちんとglを渡す。なお保持はされず、作る際に使われるだけ。
    class CameraSystem{
      constructor(params = {}){
        // cvsは必須ではない。ただアスペクト比が考慮されないところだけが問題。
        // それが困る場合はきちんとカメラを整備する。
        const {
          cvs = null,
          cam = null, cc = null, //easySetting = 'default',
          reset = 'none', resizeModule = null,
          gl = null, helper = false
        } = params;

        // ccがnullでない場合はcamとcvsはccから決める。つまりccを使う場合camとcvsは未指定OK.
        if(cc !== null){
          this.cc = cc;
          this.cvs = cc.getCanvas();
          this.cam = cc.getCamera();
        }else{
          this.cc = null;
          this.cam = cam;
          // もしcvsがnullの場合、リサイズは期待できない。
          this.cvs = cvs;
        }
        // easySettingは廃止

        this.active = true;

        this.resetMode = reset;
        this.resetter = null;
        this.resetInteraction = null;
        this.easing = null;
        if(this.resetMode === 'manual' || this.resetMode === 'auto'){
          // リセットはGunで書こう。
          this.easing = new Easing();
          this.resetter = new Gun();
          this.resetter.registWeapon('reset', (cs, duration, easeType)=>{
            return {
              construct:{
                life:duration, type:'discrete', group:"reset"
              },
              init:(b)=>{
                cs.cam.saveState("tmp");
                cs.pause();
              },
              update:(b)=>{
                const prg = cs.easing.apply(easeType, b.progress);
                cs.cam.lerpState("tmp", "default", prg);
              },
              remove:(b)=>{
                cs.cam.loadState("default");
                cs.start();
                cs.reset();
              }
            }
          });

          if(this.resetMode === 'auto'){
            this.resetInteraction = new Inspector(this.cvs, {dblclick:true});
            this.resetInteraction.add("dblclick", () => { this.cameraReset(); });
            this.resetInteraction.add("dbltap", () => { this.cameraReset(); });
          }
        }

        // リサイズモジュールが設定されている場合はリサイズの際にこれが実行される。
        // this.cvsがnullの場合リサイズは不可能なので、その場合もここは用意されないものとする。(1.3.4～)
        this.resizeModule = resizeModule;
        if(this.resizeModule !== null && this.cvs !== null){
          window.addEventListener('resize', (e) => {
            this.resize(window.innerWidth, window.innerHeight);
          });
        }

        // helper:trueの場合、cameraからhelperが作られ、updateで更新される。
        // 作る際にglが用いられるが、管理されることはない。余計なプロパティがあるとバグの原因になる。
        this.helper = null;
        if(helper){
          this.helper = CameraHelper.create(gl, this.cam);
        }
      }
      pause(){
        if(this.cc === null){ return; }
        this.cc.pause();
      }
      start(){
        if(this.cc === null){ return; }
        this.cc.start();
      }
      reset(){
        if(this.cc === null){ return; }
        this.cc.reset();
      }
      cameraReset(duration = 20, easeType = 'easeInOutQuad'){
        // 移植。manualの場合はこれを手動で実行する。
        if(this.resetMode === 'none'){ return; }
        // countはresetグループのbulletの個数を数えます。無かったら作ります。
        // updateのあとremoveで破棄されて無くなります。そういうサイクル。
        if(this.resetter.count('reset') === 0){
          this.resetter.fire('reset', this, duration, easeType);
        }
      }
      resize(w, h){
        // モジュールが無ければ何にも起きないよ。
        if(this.resizeModule === null) return;
        // dprは事前に放り込んでおけ
        const {dpr} = this.resizeModule;

        const targetSize = this.resizeModule.check(w, h);
        // リサイズはモジュール単位で実行される。複数のカメラがあってもそれぞれのモジュールのw,hが未更新であれば
        // すべて問題なく実行される。cvsのサイズ変更は重複するが、それ以外の処理は個別にすべて実行される。
        // カメラごとに射影の仕組みが異なっていて問題ない。何が言いたいかというとモジュールはきちんと分けてね。
        if(this.resizeModule.w !== targetSize.w || this.resizeModule.h !== targetSize.h){
          this.cvs.width = dpr*targetSize.w;
          this.cvs.height = dpr*targetSize.h;
          this.cvs.style.width = `${targetSize.w}px`;
          this.cvs.style.height = `${targetSize.h}px`;
          this.resizeModule.update(targetSize);

          // キャンバスを修正したのでこのタイミングでupdateCanvasDataを実行する
          if(this.cc !== null){
            this.cc.updateCanvasData();
            this.cc.reset();
          }
          if(this.resetInteraction !== null){
            this.resetInteraction.updateCanvasData();
          }
          // カメラの修正
          this.cam.setProj(this.resizeModule.proj());
        }
      }
      activate(){
        this.active = true;
        return this;
      }
      inActivate(){
        this.active = false;
        return this;
      }
      getCamera(){
        return this.cam;
      }
      getCC(){
        return this.cc;
      }
      update(){
        if(!this.active) return;
        // CameraControllerのupdate
        // ビュー行列の更新はRender3Dに委譲
        // autoResetの場合はダブルクリックでリセットする
        if(this.resetMode === 'manual' || this.resetMode === 'auto'){
          // まあこんなもんです。楽ちん。
          this.resetter.update();
          this.resetter.remove();
        }
        // ccを使わない場合は何もしない。
        if(this.cc !== null){ this.cc.update(); }
        // helperを使わない場合は何もしない。
        if(this.helper !== null){ this.helper.update(); }
        return;
      }
      getHelper(){
        return this.helper;
      }
      static create(){
        return new this(...arguments);
      }
      static createCamera(params = {}){
        const {type = 'perse'} = params;
        if(type === 'perse'){ return QCameraPerse.create(params); }
        if(type === 'ortho'){ return QCameraOrtho.create(parmas); }
        console.error('invalid camera type.');
        return null;
      }
      static createController(cvs, params = {}){
        return CameraController.create(cvs, params);
      }
    }

    // カメラとオビコンはCameraSystemという形で別途用意して組み込む
    // そうしないと複数のRender3Dを使い分ける際に不便なので
    // camを確定引数にしよう。色々面倒だし。
    class Render3D extends RenderSystem{
      constructor(gl, cam = null, params = {}){
        super(gl);
        // CameraSystemかCameraControllerの場合はそこからカメラを取る。通常は普通にカメラをはめる。
        this.cam = null;
        if(cam instanceof CameraSystem){
          this.cam = cam.getCamera();
        }else if(cam instanceof CameraController){
          this.cam = cam.getCamera();
        }else if(cam instanceof QCameraPerse || cam instanceof QCameraOrtho){
          this.cam = cam;
        }
        // nullの場合はデフォルト
        // なおCameraSystemManagerを使う場合、敢えてデフォルトにして以降は随時使うカメラで置き換え、という場合もある。
        // その場合は引数はglしか要らないわけ。
        if(this.cam === null){
          this.cam = QCameraPerse.create();
        }

        // 事前に計算する必要ないと思う。どうせuniformセット時しか使わんし。
        // ライトのあれも使うのはカメラであって行列ではないし。だったらわざわざ事前に行列を設定する必要ないね。
        this.modelMatrix = new MT4();
        this.viewMatrix = new MT4();
        this.modelViewMatrix = new MT4();
        //this.viewMatrix = this.cam.getView();
        //this.modelViewMatrix = this.viewMatrix.multM(this.modelMatrix, true);
      }
      setCamera(cam){
        // 外部的にカメラをセットする。システムの場合はシステム内のカメラ。直接カメラをセットするのもあり。
        // たとえば複数の画面でカメラを切り替えるようなユースケースを想定している。
        // このタイミングでview行列を計算する必要が生じたなら仕様変更もありうる。今は不要。
        if(cam instanceof CameraSystem){
          this.cam = cam.getCamera();
        }else{
          this.cam = cam;
        }
        return this;
      }
      model(){
        // 好きに。
        return this.modelMatrix;
      }
      setMatrices(options = {}){
        // reset:trueとすることでセットした後で自動リセット
        const {reset = false, transform = ``, dict = {}} = options;

        // transformの記述がある場合はそれを実行する。なおresetは別途指示する。
        if(transform.length > 0){
          createProcess(transform, {dict:dict, executor:this.modelMatrix})();
        }

        const gl = this.gl;
        const pg = this.currentProgram;
        //const pg = this.currentShader.program;
        // viewMatrixはsetMatricesでやろう
        this.viewMatrix.set(this.cam.getView());
        this.modelViewMatrix.set(this.viewMatrix).multM(this.modelMatrix);

        pg.setUniform("uProjMatrix", this.cam.getProj());
        pg.setUniform("uModelMatrix", this.modelMatrix);
        pg.setUniform("uModelViewMatrix", this.modelViewMatrix);
        pg.setUniform("uNormalMatrix", this.modelViewMatrix.getInverseTranspose3x3());
        pg.setUniform("uModelNormalMatrix", this.modelMatrix.getInverseTranspose3x3());

        if(reset){ this.modelMatrix.init(); }

        return this;
      }
      static create(){
        return new this(...arguments);
      }
    }

    class NoLightRender3D extends Render3D{
      constructor(gl, cam = null, params = {}){
        super(gl, cam, params);
        this.shaderFactory = (options) => { return new NoLightShader(options); }
        this.addShader();
      }
      static create(){
        return new this(...arguments);
      }
    }

    // こんなもんかな。そうですね。ふぅ。良いと思う。
    // targetsは好きに勝手な名前を付けてください。aでもbでもleftでもrightでも好きに。
    class CameraSystemManager{
      constructor(params = {}){
        const {systems = {}, targets = {}} = params;
        this.targets = {};
        for(const [key, value] of Object.entries(targets)){
          this.targets[key] = value;
        }
        this.systems = {};
        for(const [key, value] of Object.entries(systems)){
          this.systems[key] = value;
        }
        // システムのデフォルトはnullとする
        this.currentSystem = null;
      }
      addTarget(key, target){
        this.targets[key] = target;
        return this;
      }
      removeTarget(key){
        delete this.targets[key];
        return this;
      }
      setSystem(key = ""){
        if(key === ""){ return this; }
        if(this.systems[key] === undefined){
          console.error('invalid camera system name.');
          return this;
        }
        this.currentSystem = this.systems[key];
        if(this.currentSystem === null){ return; }
        // ここで他のカメラシステムについて、オビコンの機能をpauseし、さらにリセッターを閉じる。
        // 銃口を閉じるにはmuzzleOffを使う。
        for(const [otherKey, system] of Object.entries(this.systems)){
          if(key === otherKey) continue;
          system.pause();
          if(system.resetter instanceof Gun){
            system.resetter.muzzleOff();
          }
        }
        // そして現行のシステムについてオビコンをstartさせ、リセッターの銃口を開く。
        // リセッターをGunで用意しているため、Gunにアクセスすればリセットを封じられるのは強み。
        this.currentSystem.start();
        if(this.currentSystem.resetter instanceof Gun){
          this.currentSystem.resetter.muzzleOn();
        }
        // targetすべてに現行のカメラシステムを適用
        for(const target of Object.values(this.targets)){
          target.setCamera(this.currentSystem);
        }
        return this;
      }
      addSystem(key, system){
        if(!(system instanceof CameraSystem)){
          console.error('invalid value.');
          return this;
        }
        this.systems[key] = system;
        return this;
      }
      removeSystem(key){
        // こうしないとObject.keysで取得されてしまう。
        delete this.systems[key];
        return this;
      }
      update(){
        if(this.currentSystem === null){ return; }
        this.currentSystem.update();
      }
      cameraReset(){
        // カレントのカメラを手動リセット
        if(this.currentSystem === null){ return; }
        this.currentSystem.cameraReset();
      }
    }

    // ------------------------light----------------------- //
    // setterから「set_」をどかそう。
    class PunctualLight{
      constructor(){
        this.active = true;
        this.viewMode = false; // trueにするとビュー補正をやめる。やめるので、ビュー視点での設定になる。directionとposition両方。
        this.props = {}; // ライトごとに異なるが大体似通ってるのでそれぞれにsetterを用意する。
        // なお、使わない内容でもsetterを呼び出せるが、バリデーションにより、何もセットされない。getterの場合はもちろんundefinedが返る。
      }
      activate(){
        this.active = true;
      }
      inActivate(){
        this.active = false;
      }
      switchActiveState(){
        this.active = !this.active;
      }
      isActive(){
        return this.active;
      }
      setViewMode(isViewMode = false){
        // true/falseで切り替え
        this.viewMode = isViewMode;
      }
      setProperties(props = {}){
        // constructorで自クラスにアクセスできる。もちろんプロパティも抽出できる。
        for(const key of this.constructor.Properties){
          if(props[key] === undefined) continue;
          this[key] = props[key];
        }
        return this;
      }
      setLight(pg, props = {}){
        const {cam = null, name = 'uLight'} = props;
        // 分かりにくいがこの関数内のthis.directionやthis.positionはgetterで出している。
        // メインループでも出しまくっている。
        const prevDirection = (this.direction instanceof Vecta ? this.direction.copy() : null);
        const prevPosition = (this.position instanceof Vecta ? this.position.copy() : null);

        if(cam !== null && !this.viewMode){
          const view = cam.getView();
          if(prevDirection !== null){ view.applyN(this.direction); }
          if(prevPosition !== null){ view.applyP(this.position); }
        }
        // thisをthis.propsに変更
        pg.setUniform(name, this.props);
        if(prevDirection !== null){ this.direction.set(prevDirection); }
        if(prevPosition !== null){ this.position.set(prevPosition); }
      }
      // setter.
      set direction(value){ this.props.direction.set(value); }
      set position(value){ this.props.position.set(value); }
      set distance(value){ this.props.distance = value; }
      set decay(value){ this.props.decay = value; }
      set coneCos(value){ this.props.coneCos = value; }
      set penumbraCos(value){ this.props.penumbraCos = value; }
      set color(value){ this.props.color = coulour3(value); }
      set diffuseColor(value){ this.props.diffuseColor = coulour3(value); }
      set specularColor(value){ this.props.specularColor = coulour3(value); }
      set specularPower(value){ this.props.specularPower = value; }
      // getter.
      get direction(){ return this.props.direction; }
      get position(){ return this.props.position; }
      get distance(){ return this.props.distance; }
      get decay(){ return this.props.decay; }
      get coneCos(){ return this.props.coneCos; }
      get penumbraCos(){ return this.props.penumbraCos; }
      get color(){ return this.props.color; }
      get diffuseColor(){ return this.props.diffuseColor; }
      get specularColor(){ return this.props.specularColor; }
      get specularPower(){ return this.props.specularPower; }
    }

    class StandardDirectionalLight extends PunctualLight{
      constructor(params = {}){
        super();
        this.props.direction = Vecta.create(0,0,1);
        this.props.diffuseColor = [0.5,0.5,0.5];
        this.props.specularColor = [1,1,1];
        this.props.specularPower = 20;
        this.setProperties(params);
      }
    }
    StandardDirectionalLight.Properties = ['direction', 'diffuseColor', 'specularColor', 'specularPower'];

    class StandardPointLight extends PunctualLight{
      constructor(props = {}){
        super();
        this.props.position = Vecta.create(0,0,3);
        this.props.distance = 3;
        this.props.decay = 1;
        this.props.diffuseColor = [0.5, 0.5, 0.5];
        this.props.specularColor = [1,1,1];
        this.props.specularPower = 20;
        this.setProperties(props);
      }
    }
    StandardPointLight.Properties = ['position', 'distance', 'decay', 'diffuseColor', 'specularColor', 'specularPower'];

    class StandardSpotLight extends PunctualLight{
      constructor(props = {}){
        super();
        this.props.direction = Vecta.create(0,0,1);
        this.props.position = Vecta.create(0,0,6);
        this.props.distance = 6;
        this.props.decay = 1;
        this.props.coneCos = 0.95;
        this.props.diffuseColor = [0.5, 0.5, 0.5];
        this.props.specularColor = [1,1,1];
        this.props.specularPower = 20;
        this.setProperties(props);
      }
    }
    StandardSpotLight.Properties = ['direction', 'position', 'distance', 'decay', 'coneCos', 'diffuseColor', 'specularColor', 'specularPower'];

    class PBRDirectionalLight extends PunctualLight{
      constructor(props = {}){
        super();
        this.props.direction = Vecta.create(0,0,1);
        this.props.color = [0.5, 0.5, 0.5];
        this.setProperties(props);
      }
    }
    PBRDirectionalLight.Properties = ['direction', 'color'];

    class PBRPointLight extends PunctualLight{
      constructor(props = {}){
        super();
        this.props.position = Vecta.create(0,0,3);
        this.props.distance = 20;
        this.props.decay = 1;
        this.props.color = [0.5,0.5,0.5];
        this.setProperties(props);
      }
    }
    PBRPointLight.Properties = ['position', 'distance', 'decay', 'color'];

    class PBRSpotLight extends PunctualLight{
      constructor(props = {}){
        super();
        this.props.direction = Vecta.create(0,0,1);
        this.props.position = Vecta.create(0,0,3);
        this.props.distance = 10;
        this.props.decay = 1;
        this.props.coneCos = 0.5;
        this.props.penumbraCos = 1;
        this.props.color = [0.5, 0.5, 0.5];
        this.setProperties(props);
      }
    }
    PBRSpotLight.Properties = ['direction', 'position', 'distance', 'decay', 'coneCos', 'penumbraCos', 'color'];
    // 処理の切り分けは済んでるので、これ以降の変更はありません。

    // lighting Renderers.

    class LightRender3D extends Render3D{
      constructor(gl, cam = null, params = {}){
        super(gl, cam, params);
        this.lights = {
          directional: Array(16).fill(null),
          point: Array(16).fill(null),
          spot: Array(16).fill(null)
        };
        this.ambientLight = [0.1, 0.1, 0.1];
        this.useLight = true;
      }
      setAmbient(...args){
        this.ambientLight = coulour3(...args);
        return this;
      }
      setDirectional(l, slotIndex = 0){
        // 同じスロットの場合は上書き
        this.lights.directional[slotIndex] = l;
        return this;
      }
      setPoint(l, slotIndex = 0){
        this.lights.point[slotIndex] = l;
        return this;
      }
      setSpot(l, slotIndex = 0){
        this.lights.spot[slotIndex] = l;
        return this;
      }
      setLight(l, slotIndex = 0){
        // lのところにArrayがある場合はlightとlocationを元にまとめて指定する
        if(Array.isArray(l)){
          for(const data of l){
            this.setLight(data.light, data.location);
          }
          return this;
        }
        // 通常の場合
        if(l instanceof StandardDirectionalLight || l instanceof PBRDirectionalLight){
          this.lights.directional[slotIndex] = l;
        }
        if(l instanceof StandardPointLight || l instanceof PBRPointLight){
          this.lights.point[slotIndex] = l;
        }
        if(l instanceof StandardSpotLight || l instanceof PBRSpotLight){
          this.lights.spot[slotIndex] = l;
        }
        return this;
      }
      lightOn(){
        this.useLight = true;
        return this;
      }
      lightOff(){
        this.useLight = false;
        return this;
      }
      switchLight(){
        this.useLight = !this.useLight;
        return this;
      }
      setPunctualLights(){
        const {cam} = this;
        const pg = this.currentProgram;

        let directionalLightCount = 0;
        for(let i=0; i<this.lights.directional.length; i++){
          const l = this.lights.directional[i];
          if(l === null) continue;
          if(!l.isActive()) continue;
          l.setLight(pg, {cam, name:`uDirectionalLights[${directionalLightCount}]`});

          directionalLightCount++;
        }
        pg.setUniform("uDirectionalLightCount", directionalLightCount);

        let pointLightCount = 0;
        for(let i=0; i<this.lights.point.length; i++){
          const l = this.lights.point[i];
          if(l === null) continue;
          if(!l.isActive()) continue;
          l.setLight(pg, {cam, name:`uPointLights[${pointLightCount}]`});

          pointLightCount++;
        }
        pg.setUniform("uPointLightCount", pointLightCount);

        let spotLightCount = 0;
        for(let i=0; i<this.lights.spot.length; i++){
          const l = this.lights.spot[i];
          if(l === null) continue;
          if(!l.isActive()) continue;
          l.setLight(pg, {cam, name:`uSpotLights[${spotLightCount}]`});

          spotLightCount++;
        }
        pg.setUniform("uSpotLightCount", spotLightCount);
      }
      setLights(){
        // uniform関連
        return this;
      }
    }

    /*
      違いは3種類のライトごとのプロパティと、
      PBRの場合はalbedoがあるので...なおalbedoがmaterialColorに相当する。
      なのでnoLightの場合はalbedoをそのままambientに足して出力する。
      そうです
      それでいいですね
    */

    // StandardLight
    class StandardLightRender3D extends LightRender3D{
      constructor(gl, cam = null, params = {}){
        super(gl, cam, params);
        this.shaderFactory = (options) => { return new StandardLightingShader(options); };
        this.addShader();
      }
      easyLight(viewMode = true){
        // viewModeのライトを勝手に作る。白色のdirectional. 面倒な場合のため。
        const l = new StandardDirectionalLight();
        l.setViewMode(viewMode);
        this.setDirectional(l, 0);
        return this;
      }
      setLights(){
        if(this.useLight){ this.setPunctualLights(); }

        const pg = this.currentProgram;

        pg.setUniform("uNoLight", !this.useLight);
        pg.setUniform("uAmbientColor", this.ambientLight);

        return this;
      }
      static create(){
        return new this(...arguments);
      }
    }

    // PBRLight
    class PBRLightRender3D extends LightRender3D{
      constructor(gl, cam = null, params = {}){
        super(gl, cam, params);
        this.shaderFactory = (options) => { return new PBRLightingShader(options); };
        this.addShader();
        this.pbrParams = {metallic:0.5, roughness:0.5};
      }
      metallic(v = 0.5){
        this.pbrParams.metallic = v;
        return this;
      }
      roughness(v = 0.5){
        this.pbrParams.roughness = v;
        return this;
      }
      easyLight(viewMode = true){
        // viewModeのライトを勝手に作る。白色のdirectional. 面倒な場合のため。
        const l = new PBRDirectionalLight();
        l.setViewMode(viewMode);
        this.setDirectional(l, 0);
        return this;
      }
      setLights(){
        if(this.useLight){ this.setPunctualLights(); }

        const pg = this.currentProgram;

        pg.setUniform("uNoLight", !this.useLight);
        pg.setUniform("uAmbientColor", this.ambientLight);

        pg.setUniform("uMetallic", this.pbrParams.metallic);
        pg.setUniform("uRoughness", this.pbrParams.roughness);

        return this;
      }
      static create(){
        return new this(...arguments);
      }
    }

    // Context2D関連
    class Path2DWrapper{
      constructor(ctx, commandString = ""){
        this.ctx = ctx;
        this.path = new Path2D();
        this.originVector = null;
        this.currentVector = null;
        if(commandString.length > 0){
          this.draw(commandString);
        }
      }
      get origin(){
        return this.originVector;
      }
      set origin(data){
        if(this.originVector === null){ this.originVector = Vecta.create(); }
        this.originVector.set(data);
      }
      get current(){
        return this.currentVector;
      }
      set current(data){
        if(this.currentVector === null){ this.currentVector = Vecta.create(); }
        this.currentVector.set(data);
      }
      moveTo(x, y){
        this.path.moveTo(...arguments);
        this.origin = [x, y];
        this.current = [x, y];
        return this;
      }
      lineTo(x, y){
        this.path.lineTo(...arguments);
        this.current = [x, y];
        return this;
      }
      arcTo(x1, y1, x2, y2, radius){
        this.path.arcTo(...arguments);
        // 本家のarcToは制御点まで行かないのでlineToを付け加える
        this.path.lineTo(x2, y2);
        this.current = [x2, y2];
        return this;
      }
      quadraticCurveTo(cpx, cpy, x, y){
        this.path.quadraticCurveTo(...arguments);
        this.current = [x, y];
        return this;
      }
      bezierCurveTo(cp1x, cp1y, cp2x, cp2y, x, y){
        this.path.bezierCurveTo(...arguments);
        this.current = [x, y];
        return this;
      }
      verticalTo(y){
        this.path.lineTo(this.current.x, y);
        this.current.y = y;
        return this;
      }
      horizontalTo(x){
        this.path.lineTo(x, this.current.y);
        this.current.x = x;
        return this;
      }
      closePath(){
        if(this.origin === null || this.current === null){ return this; }
        this.path.closePath();
        this.current = this.origin;
        return this;
      }
      rect(x, y, width, height){
        this.path.rect(...arguments);
        this.origin = [x, y];
        this.current = [x, y];
        return this;
      }
      roundRect(x, y, width, height, radius){
        this.path.roundRect(...arguments);
        const originX = x + (Array.isArray(radius) ? radius[0] : radius);
        this.origin = [originX, y];
        this.current = [originX, y];
        return this;
      }
      ellipse(x, y, radiusX, radiusY, rotation = 0, startAngle = 0, endAngle = Math.PI*2, options = {}){
        const args = [x, y, radiusX, radiusY, rotation, startAngle, endAngle];
        const edges = Path2DWrapper.getEllipseEdges(...args);
        const {counterclockwise = false, init = true} = options;
        args.push(counterclockwise);
        if(this.origin === null || init){
          this.moveTo(edges[0].x, edges[0].y);
        }
        this.path.ellipse(...args);
        this.current = edges[1];
        return this;
      }
      arc(x, y, radius, startAngle = 0, endAngle = Math.PI*2, options = {}){
        const args = [x, y, radius, startAngle, endAngle];
        const edges = Path2DWrapper.getArcEdges(...arguments);
        const {counterclockwise = false, init = true} = options;
        args.push(counterclockwise);
        if(this.origin === null || init){
          this.moveTo(edges[0].x, edges[0].y);
        }
        this.path.arc(...args);
        this.current = edges[1];
        return this;
      }
      draw(commandString = ``){
        const commands = Path2DWrapper.parseCommands(commandString);
        Path2DWrapper.executeCommands(this, commands);
        return this;
      }
      fill(rule = 'evenodd'){
        this.ctx.fill(this.path, rule);
        return this;
      }
      stroke(){
        this.ctx.stroke(this.path);
        return this;
      }
      static getEllipseEdges(x, y, radiusX, radiusY, rotation = 0, startAngle = 0, endAngle = Math.PI*2){
        const u = Vecta.create(radiusX*Math.cos(startAngle), radiusY*Math.sin(startAngle)).rotate(rotation).add(x, y);
        const v = Vecta.create(radiusX*Math.cos(endAngle), radiusY*Math.sin(endAngle)).rotate(rotation).add(x, y);
        return [u, v];
      }
      static getArcEdges(x, y, radius, startAngle = 0, endAngle = Math.PI*2){
        const u = Vecta.create(radius*Math.cos(startAngle), radius*Math.sin(startAngle)).add(x, y);
        const v = Vecta.create(radius*Math.cos(endAngle), radius*Math.sin(endAngle)).add(x, y);
        return [u, v];
      }
      static parseCommands(commandString = ``){
        const cmdData = commandString.replaceAll(`\t`, ' ').replaceAll('\n', ' ').split(" ").map(s => s.trim()).filter(s => s.length > 0);
        const commandCount = {
          M:2, L:2, Q:4, C:6, A:5, Z:0, V:1, H:1
        }
        const commands = [];
        for(let i=0; i<cmdData.length; i++){
          const command = cmdData[i].match(/[A-Z]{1}/);
          if(command !== null){
            const count = commandCount[command];
            const params = cmdData.slice(i+1, i+1+count).map(n => Number(n));
            if(params.some((n) => isNaN(n))){ console.error(`Path2DWrapper.parseCommands: None Error!!`); }
            commands.push({cmd:command[0], params});
          }
          // 別にiを増やす必要は無い。勝手にスルーされる。
        }
        return commands;
      }
      static executeCommands(target, commands = []){
        for(let i=0; i<commands.length; i++){
          const {cmd, params} = commands[i];
          switch(cmd){
            case 'M':
              target.moveTo(...params); break;
            case 'L':
              target.lineTo(...params); break;
            case 'Q':
              target.quadraticCurveTo(...params); break;
            case 'C':
              target.bezierCurveTo(...params); break;
            case 'A':
              target.arcTo(...params); break;
            case 'Z':
              target.closePath(); break;
            case 'V':
              target.verticalTo(...params); break;
            case 'H':
              target.horizontalTo(...params); break;
          }
        }
      }
    }

    class Context2DWrapper{
      constructor(ctx){
        this.ctx = ctx;
        this.paths = {};
        this.currentPath = null;
        this.originVector = null;
        this.currentVector = null;
      }
      get origin(){
        return this.originVector;
      }
      set origin(data){
        if(this.originVector === null){ this.originVector = Vecta.create(); }
        this.originVector.set(data);
      }
      get current(){
        return this.currentVector;
      }
      set current(data){
        if(this.currentVector === null){ this.currentVector = Vecta.create(); }
        this.currentVector.set(data);
      }
      get targetContext(){
        if(this.currentPath === null){ return this.ctx; }
        return this.currentPath;
      }
      setPath(name = 'path'){
        if(name === null){
          this.currentPath = null;
          return this;
        }
        if(this.paths[name] === undefined){
          this.paths[name] = new Path2DWrapper(this.ctx);
        }
        this.currentPath = this.paths[name];
        return this;
      }
      getPath(name = 'path'){
        return this.paths[name];
      }
      removePath(name = 'path'){
        delete this.paths[name];
        return this;
      }
      applyColor(target = 'fill', description = 'white'){
        switch(target){
          case 'fill': this.ctx.fillStyle = description; break;
          case 'stroke': this.ctx.strokeStyle = description; break;
        }
        return this;
      }
      fillColor(description = 'white'){
        return this.applyColor('fill', description);
      }
      strokeColor(description = 'white'){
        return this.applyColor('stroke', description);
      }
      colorMix(target = 'fill', method = 'srgb', colors = [], percentages = []){
        const properColors = (colors.length >= 2 ? colors.slice(0, 2) : ['black', 'white']);
        const properPercentages = (percentages.length >= 2 ? percentages.slice(0, 2) : [50, 50]);
        const description = `color-mix(in ${method}, ${properColors[0]} ${properPercentages[0]}%, ${properColors[1]} ${properPercentages[1]}%)`;
        return this.applyColor(target, description);
      }
      rgba(target = 'fill', r = 1, g = 1, b = 1, alpha = 1){
        const description = `rgba(${255*r} ${255*g} ${255*b} / ${alpha})`;
        return this.applyColor(target, description);
      }
      hsla(target = 'fill', h = 1, s = 1, l = 0.5, alpha = 1){
        const description = `hsla(${360*h} ${100*s}% ${100*l}% / ${alpha})`;
        return this.applyColor(target, description);
      }
      font(description = `italic 24px sans-serif`){
        this.ctx.font = description;
        return this;
      }
      setLineProperty(params = {}){
        for(const [key, value] of Object.entries(params)){
          switch(key){
            case 'width': this.ctx.lineWidth = value; break;
            case 'cap': this.ctx.lineCap = value; break;
            case 'join': this.ctx.lineJoin = value; break;
            case 'dash': this.ctx.setLineDash(value); break;
            case 'dashOffset': this.ctx.lineDashOffset = value; break;
          }
        }
        return this;
      }
      fillRect(){
        this.ctx.fillRect(...arguments);
        return this;
      }
      strokeRect(){
        this.ctx.strokeRect(...arguments);
        return this;
      }
      beginPath(){
        this.ctx.beginPath();
        return this;
      }
      moveTo(x, y){
        this.targetContext.moveTo(...arguments);
        if(this.currentPath !== null){ return this; }
        this.origin = [x, y];
        this.current = [x, y];
        return this;
      }
      lineTo(x, y){
        this.targetContext.lineTo(...arguments);
        if(this.currentPath !== null){ return this; }
        this.current = [x, y];
        return this;
      }
      arcTo(x1, y1, x2, y2, radius){
        this.targetContext.arcTo(...arguments);
        if(this.currentPath !== null){ return this; }
        // 本家のarcToは制御点まで行かないのでlineToを付け加える
        this.lineTo(x2, y2);
        this.current = [x2, y2];
        return this;
      }
      quadraticCurveTo(cpx, cpy, x, y){
        this.targetContext.quadraticCurveTo(...arguments);
        if(this.currentPath !== null){ return this; }
        this.current = [x, y];
        return this;
      }
      bezierCurveTo(cp1x, cp1y, cp2x, cp2y, x, y){
        this.targetContext.bezierCurveTo(...arguments);
        if(this.currentPath !== null){ return this; }
        this.current = [x, y];
        return this;
      }
      verticalTo(y){
        if(this.currentPath !== null){
          this.currentPath.verticalTo(y);
          return this;
        }
        this.ctx.lineTo(this.current.x, y);
        this.current.y = y;
        return this;
      }
      horizontalTo(x){
        if(this.currentPath !== null){
          this.currentPath.horizontalTo(x);
          return this;
        }
        this.ctx.lineTo(x, this.current.y);
        this.current.x = x;
        return this;
      }
      closePath(){
        if(this.origin === null || this.current === null){ return this; }
        this.targetContext.closePath();
        if(this.currentPath !== null){ return this; }
        this.current = this.origin;
        return this;
      }
      rect(x, y, width, height){
        this.targetContext.rect(...arguments);
        if(this.currentPath !== null){ return this; }
        this.origin = [x, y];
        this.current = [x, y];
        return this;
      }
      roundRect(x, y, width, height, radius){
        this.targetContext.roundRect(...arguments);
        if(this.currentPath !== null){ return this; }
        const originX = x + (Array.isArray(radius) ? radius[0] : radius);
        this.origin = [originX, y];
        this.current = [originX, y];
        return this;
      }
      ellipse(x, y, radiusX, radiusY, rotation = 0, startAngle = 0, endAngle = Math.PI*2, options = {}){
        if(this.currentPath !== null){
          this.currentPath.ellipse(...arguments);
          return this;
        }
        const args = [x, y, radiusX, radiusY, rotation, startAngle, endAngle];
        const edges = Path2DWrapper.getEllipseEdges(...args);
        const {counterclockwise = false, init = true} = options;
        args.push(counterclockwise);
        if(this.origin === null || init){
          this.moveTo(edges[0].x, edges[0].y);
        }
        this.ctx.ellipse(...args);
        this.current = edges[1];
        return this;
      }
      arc(x, y, radius, startAngle = 0, endAngle = Math.PI*2, options = {}){
        if(this.currentPath !== null){
          this.currentPath.arc(...arguments);
          return this;
        }
        const args = [x, y, radius, startAngle, endAngle];
        const edges = Path2DWrapper.getArcEdges(...arguments);
        const {counterclockwise = false, init = true} = options;
        args.push(counterclockwise);
        if(this.origin === null || init){
          this.moveTo(edges[0].x, edges[0].y);
        }
        this.ctx.arc(...args);
        this.current = edges[1];
        return this;
      }
      draw(commandString = ``){
        if(this.currentPath !== null){
          this.currentPath.draw(commandString);
          return this;
        }
        const commands = Path2DWrapper.parseCommands(commandString);
        Path2DWrapper.executeCommands(this, commands);
        return this;
      }
      fill(rule = 'evenodd'){
        if(this.currentPath !== null){
          this.currentPath.fill(rule);
          return this;
        }
        this.ctx.fill(rule);
        return this;
      }
      stroke(){
        if(this.currentPath !== null){
          this.currentPath.stroke();
          return this;
        }
        this.ctx.stroke();
        return this;
      }
      fillPath(path = null, rule = 'evenodd'){
        // パスダイレクト用
        if(path === null){
          this.ctx.fill(rule);
        }else{
          this.paths[path].fill(rule);
        }
        return this;
      }
      strokePath(path = null){
        // パスダイレクト用
        if(path === null){
          this.ctx.stroke();
        }else{
          this.paths[path].stroke();
        }
        return this;
      }
      fillText(txt, x, y, alignX = 'center', alignY = 'center'){
        const ta = getTextAlign(this.ctx, txt, x, y, alignX, alignY);
        this.ctx.fillText(txt, ta.x, ta.y);
        return this;
      }
      strokeText(txt, x, y, alignX = 'center', alignY = 'center'){
        const ta = getTextAlign(this.ctx, txt, x, y, alignX, alignY);
        this.ctx.strokeText(txt, ta.x, ta.y);
        return this;
      }
      createLinearGradient(x0 = 0, y0 = 0, x1 = 1, y1 = 1, stops = [], colors = []){
        const gd = this.ctx.createLinearGradient(x0, y0, x1, y1);
        for(let i=0; i<Math.min(stops.length, colors.length); i++){
          gd.addColorStop(stops[i], colors[i]);
        }
        return gd;
      }
      lg(){
        // エイリアス
        return this.createLinearGradient(...arguments);
      }
      createRadialGradient(x0 = 0, y0 = 0, r0 = 0, x1 = 1, y1 = 1, r1 = 1, stops = [], colors = []){
        const gd = this.ctx.createRadialGradient(x0, y0, r0, x1, y1, r1);
        for(let i=0; i<Math.min(stops.length, colors.length); i++){
          gd.addColorStop(stops[i], colors[i]);
        }
        return gd;
      }
      rg(){
        // エイリアス
        return this.createRadialGradient(...arguments);
      }
      setTransform(){
        this.ctx.setTransform(...arguments);
        return this;
      }
      init(){
        this.ctx.resetTransform();
        return this;
      }
      scale(x, y){
        if(arguments.length === 1){
          return this.scale(x, x);
        }
        this.ctx.scale(x, y);
        return this;
      }
      rotate(angle){
        this.ctx.rotate(angle);
        return this;
      }
      translate(x, y){
        this.ctx.translate(x, y);
        return this;
      }
      applyTransform(m){
        // mはMT3. MT3で管理したいとき用
        this.ctx.setTransform(...m.convert());
        return this;
      }
      execute(code = ``, dict = {}){
        if(code.length > 0){
          createProcess(code, {dict:dict, executor:this})();
        }
        return this;
      }
      blend(operation = 'source-over'){
        this.ctx.globalCompositeOperation = operation;
        return this;
      }
      static create(x, options = {}){
        // ラッパしか使わないならこっち
        if(x instanceof HTMLCanvasElement || x instanceof OffscreenCanvas){
          return new this(x.getContext('2d', options));
        }
        // 生のコンテキストを併用するならこっち
        if(x instanceof CanvasRenderingContext2D){
          return new this(x);
        }
        return null;
      }
    }

    // よくわからないおもちゃ
    applications.GridSpace = GridSpace;

    // 3D関連
    applications.CameraController = CameraController;
    //applications.WeightedVertice = WeightedVertice;
    applications.TransformTree = TransformTree;
    //applications.TransformTreeArray = TransformTreeArray;
    //applications.TFTree = TFTree;
    applications.BoneTree = BoneTree;
    applications.createGltf = createGltf;
    applications.createGlb = createGlb;
    applications.Gltf = Gltf;

    // Transform関連
    applications.TRS3 = TRS3;
    applications.TRS4 = TRS4;
    applications.TRS3Controller = TRS3Controller;

    // contours関連
    applications.evenlySpacing = evenlySpacing;
    applications.evenlySpacingAll = evenlySpacingAll;
    applications.quadBezierize = quadBezierize;
    applications.quadBezierizeAll = quadBezierizeAll;
    applications.smoothing = smoothing;
    applications.smoothingAll = smoothingAll;
    applications.mergePoints = mergePoints;
    applications.mergePointsAll = mergePointsAll;
    applications.getBoundingBoxOfContours = getBoundingBoxOfContours;
    applications.alignmentContours = alignmentContours;
    applications.MCS = MCS;
    applications.MCSArray = MCSArray;
    applications.createFSS = createFSS; // 追加。座標系取得用の関数。

    // Text関連
    //applications.parseData = parseData;
    applications.parseSVG = parseSVG;
    applications.parseCmdToText = parseCmdToText;
    applications.getSVGContours = getSVGContours;
    applications.getTextContours = getTextContours;

    // Shader.
    //applications.codeSnipets = codeSnipets; // 社外秘
    applications.ShaderPrototype = ShaderPrototype;
    applications.PlaneShader = PlaneShader;
    applications.FilterShader = FilterShader;
    applications.PointShader = PointShader;
    applications.TFFShader = TFFShader;
    applications.StandardLightingShader = StandardLightingShader;
    applications.PBRLightingShader = PBRLightingShader;

    // Renderer.
    applications.RenderSystem = RenderSystem;
    applications.RenderFree = RenderFree;
    applications.Render2D = Render2D;
    applications.RenderFilter = RenderFilter;
    applications.RenderPoints = RenderPoints;
    applications.RenderTFF = RenderTFF;
    applications.NoLightShader = NoLightShader;
    applications.ResizeModule = ResizeModule;
    applications.CameraSystem = CameraSystem;
    applications.CameraHelper = CameraHelper;
    applications.Render3D = Render3D;
    applications.CameraSystemManager = CameraSystemManager;
    applications.NoLightRender3D = NoLightRender3D;
    applications.LightRender3D = LightRender3D;
    applications.StandardLightRender3D = StandardLightRender3D;
    applications.PBRLightRender3D = PBRLightRender3D;

    // lights.
    applications.PunctualLight = PunctualLight;
    applications.StandardDirectionalLight = StandardDirectionalLight;
    applications.StandardPointLight = StandardPointLight;
    applications.StandardSpotLight = StandardSpotLight;
    applications.PBRDirectionalLight = PBRDirectionalLight;
    applications.PBRPointLight = PBRPointLight;
    applications.PBRSpotLight = PBRSpotLight;

    // エイリアス。PunctualLightの略記法としてLight.
    // SDL, SPL, SSL, PDL, PPL, PSL
    applications.Light = PunctualLight;
    applications.SDL = StandardDirectionalLight;
    applications.SPL = StandardPointLight;
    applications.SSL = StandardSpotLight;
    applications.PDL = PBRDirectionalLight;
    applications.PPL = PBRPointLight;
    applications.PSL = PBRSpotLight;

    // context2D関連
    applications.Path2DWrapper = Path2DWrapper;
    applications.Context2DWrapper = Context2DWrapper;

    // 簡易ツール
    applications.EasyCanvasSaver = EasyCanvasSaver;

    return applications;
  })();

  exports.foxParse = foxParse;
  exports.foxErrors = foxErrors;
  exports.foxConstants = foxConstants;
  exports.foxMathTools = foxMathTools;
  exports.foxColor = foxColor;
  exports.domUtils = domUtils;
  exports.foxUtils = foxUtils;
  exports.foxIA = foxIA;
  exports.foxAudio = foxAudio;
  exports.foxTess = foxTess;
  exports.fox3Dtools = fox3Dtools;
  exports.webglUtils = webglUtils;
  exports.foxGeometryTools = foxGeometryTools;
  exports.foxApplications = foxApplications;

  Object.defineProperty(exports, "__esModule", { value: true });
});
