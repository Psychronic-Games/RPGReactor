'use strict';
// Japanese text to speech: text becomes the phonemes Kokoro v1.0 was trained on, the way misaki's JAG2P writes them
// (its default cutlet path, which KPipeline(lang_code='j') takes), with kuromoji and a cut-down IPADIC in place of
// MeCab and unidic-lite (src/forge/VoiceoverStudio/g2p/ja.js, libs/kokoro/ja).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const root = path.join(__dirname, '..');
const DICT = path.join(root, 'libs/kokoro/ja');
const MODULE = path.join(root, 'src/forge/VoiceoverStudio/g2p/ja.js');
// One loader for every call: the dictionary is loaded once per loader.
const loadFile = async name => {
    const bytes = fs.readFileSync(path.join(DICT, name));
    return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
};
const load = () => import(pathToFileURL(MODULE).href);

// Made by misaki 0.7.4's JAG2P() (cutlet path; fugashi 1.5.2, unidic-lite 1.0.8) on 2026-12-12; read the same here.
const MATCHES = [
    ["こんにちは、世界！", "koɲɲiʨiβa, sekai!"],
    ["ありがとうございます。", "aɾʲiɡatoː ɡoʣaimasɨ."],
    ["今日はいい天気ですね。", "kʲoː βa iː teŋkʲi desɨ ne."],
    ["東京へ行きました。", "toːkʲoː e ikʲi maɕita."],
    ["コンピューターとインターネットを使います。", "kompʲɨːtaː to intaːneʔto o ʦɨkaimasɨ."],
    ["ちょっと待って！", "ʨoʔto maʔte!"],
    ["がっこうに行こう。", "ɡaʔkoː ɲi ikoː."],
    ["ラーメンを食べたいなあ。", "ɾaːmeɴ o tabe tai naː."],
    ["きっと大丈夫だよ。", "kʲiʔto daiʥoːbɯ da jo."],
    ["彼は３人の友達と遊んだ。", "kaɾe βa saɴ ɲiɴ no tomodaʨi to asonda."],
    ["この剣は1000ゴールドです。", "kono keɴ βaseɴ ɡoːɾɯdo desɨ."],
    ["勇者よ、魔王を倒してくれ！", "jɯːɕa jo, maoː o taoɕite kɯɾe!"],
    ["「はい」と彼女は言った。", "“hai” to kanoʥo βa iʔta."],
    ["ファイアーボールを唱えた！", "ɸaiaː boːɾɯ o tonaeta!"],
    ["ヴァイオリンとチェロの演奏会。", "baioɾʲiɴ to ʨeɾo no eɴsoːkai."],
    ["新幹線で大阪まで３時間かかります。", "ɕiŋkaɴseɴ de oːsaka made saɴ ʥikaɴ kakaɾʲimasɨ."],
    ["宿屋に泊まりますか？", "jadoja ɲi tomaɾʲimasɨ ka?"],
    ["HPが回復した。", "HP ɡa kaiɸɯkɯ ɕita."],
    ["おはよう、ＮＰＣのみなさん。", "ohajoː, NPC no mʲinasaɴ."],
    ["森の奥に古い城がある。", "moɾʲi no okɯ ɲi ɸɯɾɯi ɕiɾo ɡa aɾɯ."],
    ["すみません、トイレはどこですか？", "sɨmʲimaseɴ, toiɾe βa doko desɨ ka?"],
    ["ドラゴンが現れた！　戦う？　逃げる？", "doɾaɡoɴ ɡa aɾaβaɾeta! tatakaɯ? ɲiɡeɾɯ?"],
    ["一緒に冒険に出かけよう。", "iʔɕoɲi boːkeɴ ɲi dekakejoː."],
    ["この薬草は100円で、ポーションは250円です。", "kono jakɯsoː βa çakɯ eɴ de, poːɕoɴ βa ɲi çakɯ ɡoʥɨː eɴ desɨ."],
    ["村の人々は皆、優しかった。", "mɯɾa no çitobʲito βa mʲina, jasaɕikaʔta."],
    ["ﾊﾝｶｸｶﾀｶﾅもちゃんと読めますか？", "haŋkakɯkatakana mo ʨanto jome masɨ ka?"],
    ["ディスクとティーカップをフォークで叩く。", "dʲisɨkɯ to tʲiːkaʔpɯ o ɸoːkɯ de tatakɯ."],
    ["レベルが上がった！　攻撃力が5上がった。", "ɾebeɾɯ ɡa aɡaʔta! koːɡekʲi ɾʲokɯ ɡa ɡo aɡaʔta."],
    ["3.14は円周率です。", "saɴ. ʥɨːjoɴ βa eɴɕɨːɾʲiʦɨ desɨ."],
    ["先生、質問があります。", "seɴseː, ɕiʦɨmoɴ ɡa aɾʲimasɨ."],
    ["きれいな花が咲いている。", "kʲiɾeː na hana ɡa saite iɾɯ."],
    ["おいしいケーキを食べましょう。", "oiɕiː keːkʲi o tabe maɕoː."],
    ["王様は「宝を探してこい」と命じた。", "oːsama βa “takaɾa o saɡaɕite koi” to meːʥita."],
    ["ここから先は危険だ。気をつけろ。", "koko kaɾa sakʲi βa kʲikeɴ da. kʲi o ʦɨkeɾo."],
    ["お金が足りません。", "okane ɡa taɾʲi maseɴ."],
    ["敵が4体現れた！", "tekʲi ɡa joɴ tai aɾaβaɾeta!"],
    ["魔法使いはファイアを唱えた。", "mahoːʦɨkai βa ɸaia o tonaeta."],
    ["夜空に星がきらきらと輝いている。", "joʣoɾa ɲi hoɕi ɡa kʲiɾakʲiɾa to kaɡajaite iɾɯ."],
    ["「待ってくれ！」と叫んだが、もう遅かった。", "“maʔte kɯɾe!” to sakenda ɡa, moː osokaʔta."],
    ["わたしはゲームが大好きです！", "βataɕi βa ɡeːmɯ ɡa daisɨkʲi desɨ!"],
    ["約束を忘れないでね。", "jakɯsokɯ o βasɨɾenai de ne."],
    ["この扉は鍵がかかっている。", "kono tobʲiɾa βa kaɡʲi ɡa kakaʔte iɾɯ."],
    ["ポーションを3個買った。", "poːɕoɴ o saɴ ko kaʔta."],
    ["仲間になりたそうにこちらを見ている。", "nakama ɲi naɾʲi tasoː ɲi koʨiɾa o mʲite iɾɯ."],
    ["経験値を150ポイント獲得した。", "keːkeɴ ʨi o çakɯ ɡoʥɨː pointo kakɯtokɯ ɕita."],
    ["え？　本当ですか？", "e? hontoː desɨ ka?"],
    ["Hello world.", "Hello world."],
    ["！？", "!?"],
    ["時々、人々が集まる。", "tokʲidokʲi, çitobʲito ɡa aʦɨmaɾɯ."],
    ["3.5キロ", "saɴ. ɡo kʲiɾo"],
    ["（注意）ここは危ない。", "«ʨɨːi» koko βa abɯnai."],
    ["『星の王子さま』を読んだ。", "“hoɕi no oːʥi sama” o jonda."],
    ["ねえ、ちょっと聞いて！", "neː, ʨoʔto kʲiːte!"],
    ["ウィザードとクエスト", "βiʣaːdo to kɯesɨto"],
    ["テュール、デュエル、ツァー", "tʲɨːɾɯ, dʲɨeɾɯ, ʦaː"],
    ["今夜は満月だ😊", "koɴja βa maŋɡeʦɨ da"],
    ["第1章　はじまり", "dai iʨi ɕoː haʥimaɾʲi"],
    ["いってらっしゃい", "iʔteɾaʔɕai"],
    ["わーい", "βaːi"],
    ["えーと、", "eːto,"],
    ["まじで〜？", "maʥi de —?"],
    ["東京〜大阪", "toːkʲoː — oːsaka"],
    ["ありがと～", "aɾʲiɡato ~"],
    ["はあ…", "haː..."],
    ["答えは3000です。", "kotae βa saɴʣeɴ desɨ."],
    ["答えは10000です。", "kotae βa iʨi maɴ desɨ."],
    ["答えは12000です。", "kotae βa iʨi maɴ ɲi seɴ desɨ."],
    ["答えは55です。", "kotae βa ɡoʥɨː ɡo desɨ."],
    ["答えは99です。", "kotae βakʲɨː ʥɨːkʲɨː desɨ."],
    ["答えは7です。", "kotae βa nana desɨ."],
    ["答えは0です。", "kotae βa ʣeɾo desɨ."],
    ["答えは40です。", "kotae βa joɲʥɨː desɨ."],
    ["答えは987です。", "kotae βakʲɨː çakɯ haʨi ʥɨːnana desɨ."],
    ["答えは100000000です。", "kotae βa iʨi okɯ desɨ."],
    ["答えは1001です。", "kotae βaseɴ iʨi desɨ."],
];

// The same run, where the output here differs: [text, here, misaki, why]. Each is a dictionary difference (IPADIC
// against unidic-lite) a number, where misaki's MeCab cuts num2kana's kana mid-part and this keeps the parts whole, or 月 after a number.
const DIFFERS = [
    ["2024年12月25日にパーティーがあります。", "ɲi seɴ ɲiʥɨːjoɴ neɴ ʥɨːɲi ɡaʦɨ ɲiʥɨːɡo ɲiʨi ɲi paːtʲiː ɡa aɾʲimasɨ.", "ɲi seɴ ɲiʥɨːjoɴ neɴ ʥɨːɲi ʦɨkʲi ɲiʥɨːɡo ɲiʨi ɲi paːtʲiː ɡa aɾʲimasɨ.", "月 after a number is read ガツ here; misaki (and IPADIC) say ツキ"],
    ["私の名前はアキラです。", "βataɕi no namae βa akʲiɾa desɨ.", "βatakɯɕi no namae βa akʲiɾa desɨ.", "IPADIC reads 私 ワタシ, unidic ワタクシ"],
    ["本当に？　信じられない……", "hontoːɲi? ɕiɲʥi ɾaɾenai......", "hontoː ɲi? ɕiɲʥi ɾaɾenai......", "IPADIC has 本当に as one word: same sounds, one space fewer"],
    ["RPG Reactorへようこそ！", "RPG Reactor e joːkoso!", "RPG Reactor ejoː koso!", "IPADIC has ようこそ as one word; misaki's word list joins へよう: same sounds, space moved"],
    ["日本語の文章を音声に変換します。", "ɲihoŋɡo no bɯɴɕoː o oɴseː ɲi heŋkaɴ ɕi masɨ.", "ɲiʔpoŋɡo no bɯɴɕoː o oɴseː ɲi heŋkaɴ ɕi masɨ.", "IPADIC reads 日本語 ニホンゴ, unidic ニッポンゴ"],
    ["彼女は笑顔で「また明日ね」と言いました。", "kanoʥo βa eɡao de “mata aɕita ne” to iː maɕita.", "kanoʥo βa eɡao de “mata asɨ ne” to iː maɕita.", "IPADIC reads 明日 アシタ, unidic アス"],
    ["さんぽ、しんぶん、きんようび、こんや。", "sampo, ɕimbɯɴ, kʲiɴjoːbʲi, koɴ ja.", "sampo, ɕimbɯɴ, kʲiɴjoːbʲi, koɴja.", "IPADIC cuts こんや as こん|や: same sounds, one space more"],
    ["ゆっくりしていってね〜", "jɯʔkɯɾʲi ɕite iʔte ne —", "jɯʔkɯɾʲi ɕite iʔte neː", "unidic knows ね〜 as a word read ネー; IPADIC leaves 〜, which cutlet writes —"],
    ["この街の人口は123456789人だ。", "kono maʨi no ʥiŋkoː βa iʨi okɯ ɲi seɴ sambʲakɯ joɲʥɨː ɡo maɴ ɾokɯ seɴ nana çakɯ haʨi ʥɨːkʲɨː ɲiɴ da.", "kono maʨi no ʥiŋkoː βa iʨi okɯ ɲi seɴ sa ɴ bʲija kɯ joɲʥɨː ɡoma ɴ ɾokɯ seɴ nana çakɯ haʨi ʥɨːkʲɨː ɲiɴ da.", "numbers: misaki's MeCab cuts さんびゃく and ごまん mid-part (saɴ bʲija kɯ); here num2kana's parts stay whole"],
    ["私たちは北の山を越えて、海へ向かった。", "βataɕitaʨi βa kʲita no jama o koete, ɯmʲi e mɯkaʔta.", "βatakɯɕitaʨi βa kʲita no jama o koete, ɯmʲi e mɯkaʔta.", "IPADIC reads 私 ワタシ, unidic ワタクシ"],
    ["もう一度言ってください。", "moːiʨido iʔte kɯdasai.", "moː iʨido iʔte kɯdasai.", "IPADIC has もう一度 as one word: same sounds, one space fewer"],
    ["何をしているんですか？", "naɲi oɕi te iɾɯ ɴ desɨ ka?", "naɴ oɕi te iɾɯ ɴ desɨ ka?", "IPADIC reads 何 ナニ before を, unidic ナン"],
    ["明日の朝、出発しましょう。", "aɕita no asa, ɕɨʔpaʦɨ ɕi maɕoː.", "asɨ no asa, ɕɨʔpaʦɨ ɕi maɕoː.", "IPADIC reads 明日 アシタ, unidic アス"],
    ["彼の剣は伝説の鍛冶屋が作ったものだ。", "kaɾe no keɴ βa deɴseʦɨ no taɴjaja ɡa ʦɨkɯʔta mono da.", "kaɾe no keɴ βa deɴseʦɨ no kaʥija ɡa ʦɨkɯʔta mono da.", "IPADIC picks its entry 鍛冶 タンヤ here (鍛冶屋 alone reads カジヤ): a wrong reading"],
    ["少々お待ちください。", "ɕoːɕoː omaʨi kɯdasai.", "ɕoːɕoː o maʨi kɯdasai.", "IPADIC has お待ち as one word: same sounds, one space fewer"],
    ["東京タワーの高さは333メートルです。", "toːkʲoː taβaː no takasa βa sambʲakɯ saɲʥɨːsaɴ meːtoɾɯ desɨ.", "toːkʲoː taβaː no takasa βa saɴ bʲija kɯsa ɴ ʥɨː saɴ meːtoɾɯ desɨ.", "numbers: misaki's MeCab cuts さんびゃく mid-part (saɴ bʲija kɯ); here num2kana's parts stay whole"],
    ["ｱｲｳｴｵ、ｶﾞｷﾞｸﾞ。", "aiɯeo, ɡaɡʲiɡɯ.", "aiɯeo, ɡa ɡʲiɡɯ.", "unidic cuts ガ|ギグ, IPADIC keeps ガギグ: same sounds, one space fewer"],
    ["しゃしん、きゅうり、ぎゅうにゅう", "ɕaɕi ɴ, kʲɨːɾʲi, ɡʲɨːɲɨː", "ɕaɕiɴ, kʲɨːɾʲi, ɡʲɨːɲɨː", "IPADIC cuts しゃしん as しゃし|ん: same sounds, one space more"],
    ["すごーい！", "sɨɡoː i!", "sɨɡoːi!", "unidic knows すごーい; IPADIC cuts すご|ー|い, joined back only as far as すごー: one space more"],
    ["やった〜！", "jaʔta —!", "jaʔta!", "unidic knows やった〜 and drops 〜; IPADIC leaves 〜, which cutlet writes —"],
    ["うわぁぁぁ！", "ɯβaː!", "ɯβaː !", "misaki leaves a space before ! after the small ぁ it drops; here ぁぁぁ lengthens うわ and no space is left"],
    ["答えは333です。", "kotae βa sambʲakɯ saɲʥɨːsaɴ desɨ.", "kotae βa saɴ bʲija kɯsa ɴ ʥɨː saɴ desɨ.", "numbers: misaki's MeCab cuts さんびゃく mid-part (saɴ bʲija kɯ); here num2kana's parts stay whole"],
    ["答えは300です。", "kotae βa sambʲakɯ desɨ.", "kotae βa saɴ bʲija kɯ desɨ.", "numbers: misaki's MeCab cuts さんびゃく mid-part (saɴ bʲija kɯ); here num2kana's parts stay whole"],
    ["答えは600です。", "kotae βa ɾoʔpʲakɯ desɨ.", "kotae βa ɾoʔpʲija kɯ desɨ.", "numbers: misaki's MeCab cuts ろっぴゃく mid-part (ɾoʔpʲija kɯ); here num2kana's parts stay whole"],
    ["答えは800です。", "kotae βa haʔpʲakɯ desɨ.", "kotae βa haʔpʲi ja kɯ desɨ.", "numbers: misaki's MeCab cuts はっぴゃく mid-part (haʔpʲi ja kɯ); here num2kana's parts stay whole"],
    ["答えは8000です。", "kotae βa haʔseɴ desɨ.", "kotae βa haʔse ɴ desɨ.", "numbers: misaki's MeCab cuts はっせん as はっ|せ|ん; here it stays whole"],
    ["答えは1500です。", "kotae βaseɴ ɡoçakɯ desɨ.", "kotae βa seŋɡo çakɯ desɨ.", "numbers: misaki's MeCab cuts せんご|ひゃく, here せん|ごひゃく (num2kana's parts, joined by misaki's word list): same sounds"],
    ["答えは20000000です。", "kotae βa ɲi semmaɴ desɨ.", "kotae βa ɲiseɴ maɴ desɨ.", "numbers: misaki's MeCab cuts にせん|まん, here に|せんまん (num2kana's parts, joined by misaki's word list): same sounds"],
    ["答えは4567です。", "kotae βa joɴ seɴ ɡoçakɯ ɾokɯ ʥɨːnana desɨ.", "kotae βa joɴ seŋɡo çakɯ ɾokɯ ʥɨːnana desɨ.", "numbers: misaki's MeCab cuts せんご|ひゃく, here せん|ごひゃく: same sounds"],
];

// misaki/num2kana.py Convert(n), hiragana.
const NUM2KANA = [
    ["0", "ゼロ"],
    ["7", "なな"],
    ["10", "じゅう"],
    ["11", "じゅういち"],
    ["20", "にじゅう"],
    ["55", "ごじゅうご"],
    ["99", "きゅうじゅうきゅう"],
    ["100", "ひゃく"],
    ["101", "ひゃくいち"],
    ["110", "ひゃくじゅう"],
    ["300", "さんびゃく"],
    ["333", "さんびゃくさんじゅうさん"],
    ["600", "ろっぴゃく"],
    ["800", "はっぴゃく"],
    ["987", "きゅうひゃくはちじゅうなな"],
    ["1000", "せん"],
    ["1001", "せんいち"],
    ["1010", "せんじゅう"],
    ["1500", "せんごひゃく"],
    ["3000", "さんぜん"],
    ["4567", "よんせんごひゃくろくじゅうなな"],
    ["8000", "はっせん"],
    ["10000", "いちまん"],
    ["12000", "いちまんにせん"],
    ["100000", "じゅうまん"],
    ["1000000", "ひゃくまん"],
    ["10000000", "いっせんまん"],
    ["20000000", "にせんまん"],
    ["100000000", "いちおく"],
    ["123456789", "いちおくにせんさんびゃくよんじゅうごまんろくせんななひゃくはちじゅうきゅう"],
    ["999999999", "きゅうおくきゅうせんきゅうひゃくきゅうじゅうきゅうまんきゅうせんきゅうひゃくきゅうじゅうきゅう"],
    ["007", "なな"],
];

// What Kokoro v1.0's tokenizer keeps (its normalizer drops every other character), and what cutlet writes that it
// drops: « » for ( ), and ~ for ～ (which NFKC makes ASCII, passed through as it is).
const KOKORO = new Set(' !"$(),.:;?AIOQSTWYabcdefhijklmnopqrstuvwxyzæçðøŋœɐɑɒɔɕɖəɚɛɜɟɡɣɤɥɨɪɯɰɲɳɴɸɹɻɽɾʁʂʃʈʊʋʌʎʒʔʝʣʤʥʦʧʨʰʲˈˌː̃βθχᵊᵝᵻ—“”…→↓↗↘ꭧ«»~');

test('Japanese comes out as misaki writes it for Kokoro', async () => {
    const { phonemizeJapanese } = await load();
    for (const [text, want] of MATCHES) assert.equal(await phonemizeJapanese(text, { loadFile }), want, text);
});

test('where IPADIC and unidic part ways, the reading here is the one recorded, and the reason is known', async () => {
    const { phonemizeJapanese } = await load();
    for (const [text, want, misaki, why] of DIFFERS) {
        assert.notEqual(want, misaki, text);
        assert.ok(why, text);
        assert.equal(await phonemizeJapanese(text, { loadFile }), want, `${text} (${why})`);
    }
});

test('numbers are read as num2kana reads them, and past nine digits one digit at a time', async () => {
    const { numberToKana, phonemizeJapanese } = await load();
    for (const [digits, kana] of NUM2KANA) assert.equal(numberToKana(digits), kana, digits);
    // num2kana returns an English error message past nine digits (and misaki then fails an assertion).
    assert.equal(numberToKana('1234567890'), 'いちにさんよんごろくななはちきゅうゼロ');
    assert.equal(await phonemizeJapanese('1234567890円', { loadFile }), 'iʨi ɲi saɴ joɴ ɡo ɾokɯ nana haʨi kʲɨː ʣeɾo eɴ');
    // full-width digits and counters after them: 年 ネン, 月 ガツ, 日 ニチ, 人 ニン (misaki says トシ, ツキ, ヒ for the first three)
    assert.equal(await phonemizeJapanese('２０２４年３月５日、３人', { loadFile }), 'ɲi seɴ ɲiʥɨːjoɴ neɴ saɴ ɡaʦɨ ɡo ɲiʨi, saɴ ɲiɴ');
});

test('every phoneme is one Kokoro reads, and nothing is said for empty text', async () => {
    const { phonemizeJapanese } = await load();
    for (const [text, want] of [...MATCHES, ...DIFFERS]) {
        if (/[A-Za-z]/.test(text.normalize('NFKC'))) continue; // Latin letters pass through as they are
        for (const ch of want) assert.ok(KOKORO.has(ch), `${text}: ${ch} (U+${ch.codePointAt(0).toString(16)})`);
    }
    assert.equal(await phonemizeJapanese('', { loadFile }), '');
    assert.equal(await phonemizeJapanese(' \n　', { loadFile }), '');
});

test('the module runs in a worker, and every file it loads ships in libs/kokoro/ja', () => {
    const source = fs.readFileSync(MODULE, 'utf8');
    assert.doesNotMatch(source, /\brequire\(|from ['"]node:|\bprocess\.|\bdocument\.|\bwindow\./);
    const files = [...source.matchAll(/'([\w.]+\.(?:dat|txt)\.gz)'/g)].map(m => m[1]);
    assert.ok(files.length >= 13, files.join(' '));
    for (const file of files) assert.ok(fs.existsSync(path.join(DICT, file)), file);
    const core = fs.readFileSync(path.join(DICT, 'kuromoji-core.mjs'), 'utf8');
    assert.doesNotMatch(core, /\brequire\(['"]|XMLHttpRequest|\bfs\./);
});
