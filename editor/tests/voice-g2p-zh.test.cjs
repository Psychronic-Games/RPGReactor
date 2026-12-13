'use strict';
// Mandarin text to Kokoro phonemes (src/forge/VoiceoverStudio/g2p/zh.js): what misaki's ZHG2P (version None, the path
// Kokoro v1.0 was trained on) writes, with cn2an's numbers and jieba's word cutting ported exactly and readings from
// pinyin-pro in place of pypinyin. Every difference from misaki below is a reading, and each says why.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const root = path.join(__dirname, '..');
const moduleUrl = pathToFileURL(path.join(root, 'src/forge/VoiceoverStudio/g2p/zh.js')).href;
const load = () => import(moduleUrl);

// Made by misaki 0.9.4's ZHG2P() (jieba 0.42.1, pypinyin 0.55.0, cn2an 0.5.24) on 2026-12-12:
// [text, misaki] when zh.js writes the same, [text, misaki, zh.js, why] when it does not.
const MISAKI = [
    ["你好，世界！", "ni↓xau↓, ʂɨ↘ʨje↘!"],
    ["我们一起去银行取钱吧。", "wo↓mən i↘ʨʰi↓ ʨʰy↘ i↗nxa↗ŋ ʨʰy↓ʨʰjɛ↗n pa."],
    ["他长大以后想当一名医生。", "tʰa→ ꭧa↓ŋta↘ i↓xou↘ ɕja↓ŋta→ŋ i→mi↗ŋ i→ʂə→ŋ."],
    ["这本书我还没看完，明天还给你。", "ꭧɤ↘ pə↓nʂu→ wo↓ xai↗ mei↗ kʰa↘n wa↗n, mi↗ŋtʰjɛ→n xwa↗nkei↓ ni↓."],
    ["你说得对，我得走了。", "ni↓ ʂwo→tɤ↗twei↘, wo↓ tɤ↗ ʦou↓ lɤ."],
    ["他跑得很快，我追不上他。", "tʰa→ pʰau↓ tɤ↗ xə↓nkʰwai↘, wo↓ ꭧwei→pu↘ʂa↘ŋ tʰa→."],
    ["行人请走人行道。", "ɕi↗ŋɻə↗n ʨʰi↓ŋ ʦou↓ ɻə↗nɕi↗ŋtau↘."],
    ["今天天气很好，我们去公园散步吧？", "ʨi→ntʰjɛ→ntʰjɛ→nʨʰi↘ xə↓n xau↓, wo↓mən ʨʰy↘ kʊ→ŋɥɛ↗n sa↘npu↘ pa?"],
    ["我今年25岁。", "wo↓ ʨi→nnjɛ↗n ɚ↘ʂɨ↗u↓swei↘."],
    ["2024年3月15日是星期五。", "ɚ↘li↗ŋɚ↘ sɨ↘njɛ↗n sa→nɥe↘ ʂɨ↗u↓ɻɨ↘ ʂɨ↘ ɕi→ŋʨʰi→u↓."],
    ["这件衣服打8.5折，便宜了30%。", "ꭧɤ↘ʨjɛ↘n i→fu↗ ta↓ pa→tjɛ↓n u↓ꭧɤ↗, pʰjɛ↗ni lɤ pai↓fə→nꭧɨ→sa→nʂɨ↗.",
        "ꭧɤ↘ʨjɛ↘n i→fu ta↓ pa→tjɛ↓n u↓ꭧɤ↗, pʰjɛ↗ni lɤ pai↓fə→nꭧɨ→sa→nʂɨ↗.", "衣服 yi1 fu5: pinyin-pro has the neutral tone; pypinyin fu2"],
    ["他的身高是1.75米。", "tʰa→ tɤ ʂə→nkau→ ʂɨ↘ i↘tjɛ↓n ʨʰi→u↓ mi↓."],
    ["全国有14亿人口。", "ʨʰɥɛ↗nkwo↗ jou↓ ʂɨ↗sɨ↘ i↘ ɻə↗nkʰou↓."],
    ["「你在哪里？」她问道。", "“ni↓ ʦai↘ na↓li↓? ” tʰa→ wə↘ntau↘."],
    ["苹果、香蕉、橘子都是水果。", "pʰi↗ŋkwo↓, ɕja→ŋʨjau→, ʨy↗ʦɨ tou→ ʂɨ↘ ʂwei↓kwo↓."],
    ["我喜欢用iPhone拍照。", "wo↓ ɕi↓xwa→n jʊ↘ŋiPhonepʰai→ꭧau↘.",
        "wo↓ ɕi↓xwan jʊ↘ŋiPhonepʰai→ꭧau↘.", "喜欢 xi3 huan5: pinyin-pro has the neutral tone; pypinyin huan1"],
    ["時間就是金錢。", "ʂɨ↗ʨjɛ→n ʨjou↘ʂɨ↘ ʨi→nʨʰjɛ↗n."],
    ["這個問題很難回答。", "ꭧɤ↘kɤ↘ wə↘ntʰi↗ xə↓n na↗n xwei↗ta↗.",
        "ꭧɤ↘kɤ wə↘ntʰi↗ xə↓n na↗n xwei↗ta↗.", "這個 zhe4 ge5: pinyin-pro has the neutral tone; pypinyin ge4"],
    ["我們明天見！", "wo↓mən mi↗ŋtʰjɛ→n ʨjɛ↘n!"],
    ["臺灣的夜市非常熱鬧。", "tʰai↗ wa→ntɤ je↘ʂɨ↘ fei→ꭧʰa↗ŋ ɻɤ↘nau↘."],
    ["他在銀行工作了十年。", "tʰa→ ʦai↘ i↗nɕi↗ŋ kʊ→ŋʦwo↘ lɤ ʂɨ↗njɛ↗n.",
        "tʰa→ ʦai↘ i↗nxa↗ŋ kʊ→ŋʦwo↘ lɤ ʂɨ↗njɛ↗n.", "銀行: pypinyin reads the Traditional word yin2 xing2; read through 银行 it is yin2 hang2"],
    ["我买了很多东西。", "wo↓ mai↓ lɤ xə↓ntwo→ tʊ→ŋɕi→."],
    ["妈妈，你看那个孩子在干什么呢？", "ma→ma→, ni↓ kʰa↘n na↘kɤ xai↗ʦɨ ʦai↘ ka↘nʂə↗nmɤ nɤ?",
        "ma→ma, ni↓ kʰa↘n na↘kɤ xai↗ʦɨ ʦai↘ ka↘nʂə↗nmɤ nɤ?", "妈妈 ma1 ma5: pinyin-pro has the neutral tone; pypinyin ma1 ma1"],
    ["重要的事情说三遍。", "ꭧʊ↘ŋjau↘ tɤ ʂɨ↘ʨʰi↗ŋ ʂwo→ sa→npjɛ↘n."],
    ["勇者打倒了魔王，拯救了世界。", "jʊ↓ŋꭧɤ↓ ta↓tau↓ lɤ mwo↗wa↗ŋ, ꭧə↓ŋʨjou↘ lɤ ʂɨ↘ʨje↘."],
    ["欢迎来到冒险者公会！", "xwa→ni↗ŋ lai↗tau↘ mau↘ɕjɛ↓nꭧɤ↓ kʊ→ŋxwei↘!"],
    ["第3章：黑暗森林", "ti↘sa→nꭧa→ŋ: xei→a↘n sə→nli↗n"],
    ["这把剑需要1000金币。", "ꭧɤ↘ pa↓ ʨjɛ↘n ɕy→jau↘ i→ʨʰjɛ→n ʨi→npi↘."],
    ["你确定要退出游戏吗？", "ni↓ ʨʰɥe↘ti↘ŋ jau↘ tʰwei↘ꭧʰu→ jou↗ɕi↘ ma?"],
    ["音乐让人快乐。", "i→nɥe↘ ɻa↘ŋ ɻə↗n kʰwai↘lɤ↘."],
    ["我觉得睡觉很重要。", "wo↓ ʨɥe↗tɤ ʂwei↘ʨjau↘ xə↓n ꭧʊ↘ŋjau↘."],
    ["差不多了，别着急；慢慢来。", "ꭧʰa↘putwo→ lɤ, pje↗ꭧau↗ʨi↗; ma↘nma↘nlai↗."],
    ["一个人，一天，一起，不要，不对。", "i↗kɤ↘ ɻə↗n, i→tʰjɛ→n, i↘ʨʰi↓, pu↗jau↘, pu↘ twei↘."],
    ["儿子和女儿都在家里。", "ɚ↗ʦɨ xɤ↗ ny↓ɚ↗ tou→ ʦai↘ ʨja→li↓."],
    ["小明的成绩提高了12.5%，考了第1名。", "ɕjau↓mi↗ŋ tɤ ꭧʰə↗ŋʨi↘ tʰi↗kau→ lɤ pai↓fə→nꭧɨ→ʂɨ↗ ɚ↘tjɛ↓nu↓, kʰau↓lɤ ti↘i↘mi↗ŋ.",
        "ɕjau↓mi↗ŋ tɤ ꭧʰə↗ŋʨi↘ tʰi↗kau→ lɤ pai↓fə→nꭧɨ→ʂɨ↗ ɚ↘tjɛ↓nu↓, kʰau↓lɤ ti↘i→mi↗ŋ.", "第一名: pypinyin has yi4; an ordinal keeps yi1, so 第一… words are left out of YI_BU_WORDS"],
    ["这条路很长，我们走了很长时间。", "ꭧɤ↘tʰjau↗ lu↘ xə↓nꭧa↓ŋ, wo↓mən ʦou↓ lɤ xə↓n ꭧa↓ŋʂɨ↗ʨjɛ→n.",
        "ꭧɤ↘tʰjau↗ lu↘ xə↓nꭧʰa↗ŋ, wo↓mən ʦou↓ lɤ xə↓n ꭧʰa↗ŋʂɨ↗ʨjɛ→n.", "很长, 长时间: pypinyin zhang3 (to grow); pinyin-pro chang2 (long)"],
    ["电话号码是13812345678。", "tjɛ↘nxwa↘xau↘ma↓ ʂɨ↘ i↘pai↓sa→nʂɨ↗pa→ i↘ i→ʨʰjɛ→nɚ↘pai↓ sa→nʂɨ↗sɨ↘wa↘n u↓ʨʰjɛ→n ljou↘pai↓ ʨʰi→ʂɨ↗pa→."],
    ["现在是下午3点20分。", "ɕjɛ↘nʦai↘ ʂɨ↘ ɕja↘u↓ sa→ntjɛ↓n ɚ↘ʂɨ↗fə→n."],
    ["温度是-5度，我有3/4的把握。", "wə→ntu↘ ʂɨ↘ fu↘ u↓tu↘, wo↓ jou↓ sɨ↘fə→nꭧɨ→sa→n tɤ pa↓wo↘."],
    ["大约有3-5个人。", "ta↘ɥe→ jou↓sa→ntau↘ u↓kɤ↘ ɻə↗n."],
    ["一九四九年十月一日。", "i→ʨjou↓sɨ↘ʨjou↓njɛ↗n ʂɨ↗ɥe↘ i→ɻɨ↘."],
    ["请问，火车站怎么走？", "ʨʰi↓ŋwə↘n, xwo↓ꭧʰɤ→ꭧa↘n ʦə↓nmɤ ʦou↓?"],
    ["請問，火車站怎麼走？", "ʨʰi↓ŋwə↘n, xwo↓ꭧʰɤ→ ꭧa↘n ʦə↓nmɤ ʦou↓?"],
    ["妳們好嗎？", "ni↓ mən xau↓ ma?"],
    ["歡迎光臨！後來他就離開了。", "xwa→ni↗ŋ kwa→ŋli↗n! xou↘ lai↗ tʰa→ ʨjou↘ li↗kʰai→ lɤ."],
    ["長老說，龍住在山上。", "ꭧa↓ŋ lau↓ ʂwo→, lʊ↗ŋꭧu↘ ʦai↘ ʂa→nʂa↘ŋ."],
    ["艾莉丝和卡洛斯前往苍穹之塔。", "ai↘li↘sɨ→ xɤ↗ kʰa↓lwo↘sɨ→ ʨʰjɛ↗nwa↓ŋ ʦʰa→ŋʨʰjʊ↗ŋ ꭧɨ→tʰa↓."],
    ["连接中断，正在重试…", "ljɛ↗nʨje→ ꭧʊ→ŋtwa↘n, ꭧə↘ŋʦai↘ ꭧʊ↘ŋʂɨ↘…",
        "ljɛ↗nʨje→ ꭧʊ→ŋtwa↘n, ꭧə↘ŋʦai↘ ꭧʰʊ↗ŋʂɨ↘…", "重试: pypinyin zhong4; pinyin-pro chong2 (try again)"],
    ["你已加入队伍。", "ni↓ i↓ ʨja→ɻu↘ twei↘u↓.",
        "ni↓ i↓ ʨja→ɻu↘ twei↘u.", "队伍 dui4 wu5: pinyin-pro has the neutral tone; pypinyin wu3"],
    ["正在載入角色建立工具…", "ꭧə↘ŋʦai↘ ʦai↘ɻu↘ ʨɥe↗sɤ↘ ʨjɛ↘nli↘ kʊ→ŋʨy↘…"],
    ["无法连接到伺服器。", "u↗fa↓ ljɛ↗nʨje→ tau↘ ʦʰɨ↘fu↗ʨʰi↘."],
    ["骑士拔出了长剑，冲向敌人。", "ʨʰi↗ʂɨ↘ pa↗ꭧʰu→ lɤ ꭧʰa↗ŋʨjɛ↘n, ꭧʰʊ→ŋɕja↘ŋ ti↗ɻə↗n."],
    ["OK！", "OK!"],
    ["Hello，世界。", "Hello, ʂɨ↘ʨje↘."],
    ["第１２章", "ti↘ʂɨ↗ɚ↘ꭧa→ŋ"],
    ["版本2.0发布了，共有1,000名玩家。", "pa↓npə↓n ɚ↘tjɛ↓n li↗ŋ fa→pu↘ lɤ, kʊ↘ŋjou↓ i→,li↗ŋmi↗ŋ wa↗nʨja→."],
];

// cn2an 0.5.24 transform(text, 'an2cn'), quirks included (10年, 1,000, 17 digits).
const AN2CN = [
    ["0", "零"], ["7", "七"], ["10", "十"], ["15", "十五"],
    ["20", "二十"], ["100", "一百"], ["101", "一百零一"], ["110", "一百一十"],
    ["1000", "一千"], ["1001", "一千零一"], ["1010", "一千零一十"], ["10000", "一万"],
    ["10001", "一万零一"], ["100000", "十万"], ["100010", "十万零一十"], ["1000000", "一百万"],
    ["10000000", "一千万"], ["100000000", "一亿"], ["100000001", "一亿零一"], ["1234567890123456", "一千二百三十四万五千六百七十八亿九千零一十二万三千四百五十六"],
    ["12345678901234567", "12345678901234567"], ["007", "七"], ["0.5", "零点五"], ["3.14159", "三点一四一五九"],
    ["1.0", "一点零"], ["-5", "负五"], ["-0.25", "负零点二五"], ["5%", "百分之五"],
    ["-3.5%", "百分之负三点五"], ["100%", "百分之一百"], ["1999年", "一九九九年"], ["2024年5月1日", "二零二四年五月一日"],
    ["10年", "一零年"], ["3月", "三月"], ["12日", "十二日"], ["3-5个", "三到五个"],
    ["1.5-2公斤", "一点五到二公斤"], ["1/3", "三分之一"], ["3/4", "四分之三"], ["37℃", "三十七摄氏度"],
    ["２０２４年", "二零二四年"], ["５个", "五个"], ["第3章", "第三章"], ["A-1", "A负一"],
    ["v1.2.3", "v一点二.三"], ["3.14.15", "三点一四.十五"], ["12:30", "十二:三十"], ["1,000", "一,零"],
    ["1e5", "一e五"], ["现在是2024年12月12日下午3点", "现在是二零二四年十二月十二日下午三点"], ["他跑了42.195公里", "他跑了四十二点一九五公里"], ["打了9折", "打了九折"],
    ["有1/2的人", "有二分之一的人"], ["第100000名", "第十万名"], ["共计108,000元", "共计一百零八,零元"], ["零下-10℃", "零下-十摄氏度"],
    ["增长了-2.5%", "增长了百分之负二点五"], ["200～300人", "二百～三百人"], ["3万人", "三万人"], ["2.5亿", "二点五亿"],
];

// misaki ZHG2P.py2ipa for one syllable of every pinyin final and initial pypinyin knows (U+032F removed, as
// legacy_call does): 'tone3 phonemes|...'.
const SYLLABLES = (
    "a1 a→|ai2 ai↗|an3 a↓n|ang4 a↘ŋ|ao5 au|ba1 pa→|bai2 pai↗|ban3 pa↓n|bang4 pa↘ŋ|bao5 pau|bei1 pei→|"
    + "ben2 pə↗n|beng3 pə↓ŋ|bi4 pi↘|bian5 pjɛn|biang1 pja→ŋ|biao2 pjau↗|bie3 pje↓|bin4 pi↘n|bing5 piŋ|"
    + "bo1 pwo→|bong2 pʊ↗ŋ|bu3 pu↓|ca4 ʦʰa↘|cai5 ʦʰai|can1 ʦʰa→n|cang2 ʦʰa↗ŋ|cao3 ʦʰau↓|ce4 ʦʰɤ↘|cei5 ʦʰei|"
    + "cen1 ʦʰə→n|ceng2 ʦʰə↗ŋ|cha3 ꭧʰa↓|chai4 ꭧʰai↘|chan5 ꭧʰan|chang1 ꭧʰa→ŋ|chao2 ꭧʰau↗|che3 ꭧʰɤ↓|"
    + "chen4 ꭧʰə↘n|cheng5 ꭧʰəŋ|chi1 ꭧʰɨ→|chong2 ꭧʰʊ↗ŋ|chou3 ꭧʰou↓|chu4 ꭧʰu↘|chua5 ꭧʰwa|chuai1 ꭧʰwai→|"
    + "chuan2 ꭧʰwa↗n|chuang3 ꭧʰwa↓ŋ|chui4 ꭧʰwei↘|chun5 ꭧʰwən|chuo1 ꭧʰwo→|ci2 ʦʰɨ↗|cong3 ʦʰʊ↓ŋ|cou4 ʦʰou↘|"
    + "cu5 ʦʰu|cuan1 ʦʰwa→n|cui2 ʦʰwei↗|cun3 ʦʰwə↓n|cuo4 ʦʰwo↘|da5 ta|dai1 tai→|dan2 ta↗n|dang3 ta↓ŋ|"
    + "dao4 tau↘|de5 tɤ|dei1 tei→|den2 tə↗n|deng3 tə↓ŋ|di4 ti↘|dia5 tja|dian1 tjɛ→n|diao2 tjau↗|die3 tje↓|"
    + "din4 ti↘n|ding5 tiŋ|diu1 tjou→|dong2 tʊ↗ŋ|dou3 tou↓|du4 tu↘|duan5 twan|dui1 twei→|dun2 twə↗n|"
    + "duo3 two↓|e4 ɤ↘|ei5 ei|en1 ə→n|eng2 ə↗ŋ|er3 ɚ↓|fa4 fa↘|fan5 fan|fang1 fa→ŋ|fei2 fei↗|fen3 fə↓n|"
    + "feng4 fə↘ŋ|fiao5 fjau|fo1 fwo→|fou2 fou↗|fu3 fu↓|ga4 ka↘|gai5 kai|gan1 ka→n|gang2 ka↗ŋ|gao3 kau↓|"
    + "ge4 kɤ↘|gei5 kei|gen1 kə→n|geng2 kə↗ŋ|gong3 kʊ↓ŋ|gou4 kou↘|gu5 ku|gua1 kwa→|guai2 kwai↗|guan3 kwa↓n|"
    + "guang4 kwa↘ŋ|gui5 kwei|gun1 kwə→n|guo2 kwo↗|ha3 xa↓|hai4 xai↘|han5 xan|hang1 xa→ŋ|hao2 xau↗|he3 xɤ↓|"
    + "hei4 xei↘|hen5 xən|heng1 xə→ŋ|hm2 hm↗|hng3 hŋ↓|hong4 xʊ↘ŋ|hou5 xou|hu1 xu→|hua2 xwa↗|huai3 xwai↓|"
    + "huan4 xwa↘n|huang5 xwaŋ|hui1 xwei→|hun2 xwə↗n|huo3 xwo↓|ji4 ʨi↘|jia5 ʨja|jian1 ʨjɛ→n|jiang2 ʨja↗ŋ|"
    + "jiao3 ʨjau↓|jie4 ʨje↘|jin5 ʨin|jing1 ʨi→ŋ|jiong2 ʨjʊ↗ŋ|jiu3 ʨjou↓|ju4 ʨy↘|juan5 ʨɥɛn|jue1 ʨɥe→|"
    + "jun2 ʨy↗n|ka3 kʰa↓|kai4 kʰai↘|kan5 kʰan|kang1 kʰa→ŋ|kao2 kʰau↗|ke3 kʰɤ↓|kei4 kʰei↘|ken5 kʰən|"
    + "keng1 kʰə→ŋ|kong2 kʰʊ↗ŋ|kou3 kʰou↓|ku4 kʰu↘|kua5 kʰwa|kuai1 kʰwai→|kuan2 kʰwa↗n|kuang3 kʰwa↓ŋ|"
    + "kui4 kʰwei↘|kun5 kʰwən|kuo1 kʰwo→|la2 la↗|lai3 lai↓|lan4 la↘n|lang5 laŋ|lao1 lau→|le2 lɤ↗|lei3 lei↓|"
    + "len4 lə↘n|leng5 ləŋ|li1 li→|lia2 lja↗|lian3 ljɛ↓n|liang4 lja↘ŋ|liao5 ljau|lie1 lje→|lin2 li↗n|"
    + "ling3 li↓ŋ|liu4 ljou↘|lo5 lwo|long1 lʊ→ŋ|lou2 lou↗|lu3 lu↓|luan4 lwa↘n|lun5 lwən|luo1 lwo→|lv2 ly↗|"
    + "lve3 lɥe↓|m4 m↘|ma5 ma|mai1 mai→|man2 ma↗n|mang3 ma↓ŋ|mao4 mau↘|me5 mɤ|mei1 mei→|men2 mə↗n|"
    + "meng3 mə↓ŋ|mi4 mi↘|mian5 mjɛn|miao1 mjau→|mie2 mje↗|min3 mi↓n|ming4 mi↘ŋ|miu5 mjou|mo1 mwo→|"
    + "mou2 mou↗|mu3 mu↓|n4 n↘|na5 na|nai1 nai→|nan2 na↗n|nang3 na↓ŋ|nao4 nau↘|ne5 nɤ|nei1 nei→|nen2 nə↗n|"
    + "neng3 nə↓ŋ|ng4 ŋ↘|ni5 ni|nia1 nja→|nian2 njɛ↗n|niang3 nja↓ŋ|niao4 njau↘|nie5 nje|nin1 ni→n|"
    + "ning2 ni↗ŋ|niu3 njou↓|nong4 nʊ↘ŋ|nou5 nou|nu1 nu→|nuan2 nwa↗n|nun3 nwə↓n|nuo4 nwo↘|nv5 ny|nve1 nɥe→|"
    + "o2 ɔ↗|ou3 ou↓|pa4 pʰa↘|pai5 pʰai|pan1 pʰa→n|pang2 pʰa↗ŋ|pao3 pʰau↓|pei4 pʰei↘|pen5 pʰən|peng1 pʰə→ŋ|"
    + "pi2 pʰi↗|pian3 pʰjɛ↓n|piao4 pʰjau↘|pie5 pʰje|pin1 pʰi→n|ping2 pʰi↗ŋ|po3 pʰwo↓|pou4 pʰou↘|pu5 pʰu|"
    + "qi1 ʨʰi→|qia2 ʨʰja↗|qian3 ʨʰjɛ↓n|qiang4 ʨʰja↘ŋ|qiao5 ʨʰjau|qie1 ʨʰje→|qin2 ʨʰi↗n|qing3 ʨʰi↓ŋ|"
    + "qiong4 ʨʰjʊ↘ŋ|qiu5 ʨʰjou|qu1 ʨʰy→|quan2 ʨʰɥɛ↗n|que3 ʨʰɥe↓|qun4 ʨʰy↘n|ran5 ɻan|rang1 ɻa→ŋ|rao2 ɻau↗|"
    + "re3 ɻɤ↓|ren4 ɻə↘n|reng5 ɻəŋ|ri1 ɻɨ→|rong2 ɻʊ↗ŋ|rou3 ɻou↓|ru4 ɻu↘|rua5 ɻwa|ruan1 ɻwa→n|rui2 ɻwei↗|"
    + "run3 ɻwə↓n|ruo4 ɻwo↘|sa5 sa|sai1 sai→|san2 sa↗n|sang3 sa↓ŋ|sao4 sau↘|se5 sɤ|sen1 sə→n|seng2 sə↗ŋ|"
    + "sha3 ʂa↓|shai4 ʂai↘|shan5 ʂan|shang1 ʂa→ŋ|shao2 ʂau↗|she3 ʂɤ↓|shei4 ʂei↘|shen5 ʂən|sheng1 ʂə→ŋ|"
    + "shi2 ʂɨ↗|shou3 ʂou↓|shu4 ʂu↘|shua5 ʂwa|shuai1 ʂwai→|shuan2 ʂwa↗n|shuang3 ʂwa↓ŋ|shui4 ʂwei↘|"
    + "shun5 ʂwən|shuo1 ʂwo→|si2 sɨ↗|song3 sʊ↓ŋ|sou4 sou↘|su5 su|suan1 swa→n|sui2 swei↗|sun3 swə↓n|"
    + "suo4 swo↘|ta5 tʰa|tai1 tʰai→|tan2 tʰa↗n|tang3 tʰa↓ŋ|tao4 tʰau↘|te5 tʰɤ|tei1 tʰei→|teng2 tʰə↗ŋ|"
    + "ti3 tʰi↓|tian4 tʰjɛ↘n|tiao5 tʰjau|tie1 tʰje→|ting2 tʰi↗ŋ|tong3 tʰʊ↓ŋ|tou4 tʰou↘|tu5 tʰu|tuan1 tʰwa→n|"
    + "tui2 tʰwei↗|tun3 tʰwə↓n|tuo4 tʰwo↘|wa5 wa|wai1 wai→|wan2 wa↗n|wang3 wa↓ŋ|wei4 wei↘|wen5 wən|"
    + "weng1 wə→ŋ|wo2 wo↗|wong3 ʊ↓ŋ|wu4 u↘|xi5 ɕi|xia1 ɕja→|xian2 ɕjɛ↗n|xiang3 ɕja↓ŋ|xiao4 ɕjau↘|xie5 ɕje|"
    + "xin1 ɕi→n|xing2 ɕi↗ŋ|xiong3 ɕjʊ↓ŋ|xiu4 ɕjou↘|xu5 ɕy|xuan1 ɕɥɛ→n|xue2 ɕɥe↗|xun3 ɕy↓n|ya4 ja↘|yan5 jɛn|"
    + "yang1 ja→ŋ|yao2 jau↗|ye3 je↓|yi4 i↘|yin5 in|ying1 i→ŋ|yo2 wo↗|yong3 jʊ↓ŋ|you4 jou↘|yu5 y|yuan1 ɥɛ→n|"
    + "yue2 ɥe↗|yun3 y↓n|za4 ʦa↘|zai5 ʦai|zan1 ʦa→n|zang2 ʦa↗ŋ|zao3 ʦau↓|ze4 ʦɤ↘|zei5 ʦei|zen1 ʦə→n|"
    + "zeng2 ʦə↗ŋ|zha3 ꭧa↓|zhai4 ꭧai↘|zhan5 ꭧan|zhang1 ꭧa→ŋ|zhao2 ꭧau↗|zhe3 ꭧɤ↓|zhei4 ꭧei↘|zhen5 ꭧən|"
    + "zheng1 ꭧə→ŋ|zhi2 ꭧɨ↗|zhong3 ꭧʊ↓ŋ|zhou4 ꭧou↘|zhu5 ꭧu|zhua1 ꭧwa→|zhuai2 ꭧwai↗|zhuan3 ꭧwa↓n|"
    + "zhuang4 ꭧwa↘ŋ|zhui5 ꭧwei|zhun1 ꭧwə→n|zhuo2 ꭧwo↗|zi3 ʦɨ↓|zong4 ʦʊ↘ŋ|zou5 ʦou|zu1 ʦu→|zuan2 ʦwa↗n|"
    + "zui3 ʦwei↓|zun4 ʦwə↘n|zuo5 ʦwo|ê1 ɛ→|"
).split('|').filter(Boolean).map(entry => entry.split(' '));

test('Chinese text comes out as misaki writes it for Kokoro, apart from the readings noted', async () => {
    const { phonemizeChinese } = await load();
    for (const [text, misaki, ours, why] of MISAKI) {
        if (ours === undefined) assert.equal(await phonemizeChinese(text), misaki, text);
        else {
            assert.ok(why, text);
            assert.notEqual(ours, misaki, text);
            assert.equal(await phonemizeChinese(text), ours, `${text} (${why})`);
            // the words, spaces and punctuation are misaki's; only syllables differ
            assert.equal(ours.split(' ').length, misaki.split(' ').length, text);
        }
    }
    assert.equal(await phonemizeChinese(''), '');
    assert.equal(await phonemizeChinese('  \n '), '');
});

test('numbers become Chinese numerals as cn2an an2cn writes them', async () => {
    const { an2cnTransform } = await load();
    for (const [text, expected] of AN2CN) assert.equal(an2cnTransform(text), expected, text);
});

test('pinyin syllables become misaki\'s phonemes', async () => {
    const { syllableToPhonemes } = await load();
    assert.ok(SYLLABLES.length > 400);
    for (const [tone3, expected] of SYLLABLES) assert.equal(syllableToPhonemes(tone3), expected, tone3);
    // pinyin-pro's spellings of the same syllables: ü for v, 0 for the neutral tone
    assert.equal(syllableToPhonemes('lü3'), syllableToPhonemes('lv3'));
    assert.equal(syllableToPhonemes('le0'), syllableToPhonemes('le5'));
    assert.equal(syllableToPhonemes('xyz1'), '');
});

test('the data files can be handed in through options.loadFile', async () => {
    const fresh = await import(`${moduleUrl}?loadFile`);
    const asked = [];
    const loadFile = async name => {
        asked.push(name);
        const bytes = fs.readFileSync(path.join(root, 'libs/kokoro/zh', name));
        return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
    };
    assert.equal(await fresh.phonemizeChinese('你好，世界！', { loadFile }), 'ni↓xau↓, ʂɨ↘ʨje↘!');
    assert.deepEqual(asked.sort(), ['jieba-dict.txt.gz', 'jieba-hmm.json.gz']);
});
