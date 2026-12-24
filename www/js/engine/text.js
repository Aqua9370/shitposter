// Deterministic text generation and caption layout.
import {
  FONT_STACK,
  TEXT_MAX_WIDTH,
  LETTERS,
  ALPHABET,
  BASE,
  LOWER_OFFSET,
  MAX_CAPTION_CHARS,
  WORD_COUNTS,
  LONG_TEXT_MODES,
  DEFAULT_DICTIONARY,
  GRAMMAR_RECENT_LIMIT,
  GRAMMAR_CACHE_LIMIT,
  WIDTH,
  HEIGHT
} from "../config.js";
import { state } from "../state.js";
import { createRandInt } from "./prng.js";

  function upperText(text) {
    const value = String(text == null ? "" : text);
    try {
      return value.toLocaleUpperCase("ru-RU");
    } catch (error) {
      return value.toUpperCase();
    }
  }

  function babylonText(seedValue) {
    let value = BigInt(seedValue) + 1n;
    const digits = [];
    for (let i = 0; i < 24; i += 1) {
      const digit = Number((value - 1n) % BASE);
      digits.push(ALPHABET[digit]);
      value = (value - 1n) / BASE;
      if (value === 0n) {
        break;
      }
    }
    const text = digits.reverse().join("").trim();
    return text || "А";
  }

  function noiseLetters(seedString, salt) {
    const randInt = createRandInt(seedString, salt);
    const length = randInt(8, 18);
    const chars = [];
    for (let i = 0; i < length; i += 1) {
      const mayAddSpace = i > 0 && i < length - 1 && chars[i - 1] !== " ";
      if (mayAddSpace && randInt(1, 100) <= 14) {
        chars.push(" ");
      } else {
        chars.push(LETTERS[randInt(0, LETTERS.length - 1)]);
      }
    }
    return chars.join("").replace(/\s+/g, " ").trim();
  }

  function dictionaryLine(seedString, salt) {
    const randInt = createRandInt(seedString, salt);
    const source = state.dictionary.length > 0 ? state.dictionary : DEFAULT_DICTIONARY;
    const count = randInt(1, 3);
    const parts = [];
    for (let i = 0; i < count; i += 1) {
      parts.push(source[randInt(0, source.length - 1)]);
    }
    let text = parts.join(" ").replace(/\s+/g, " ").trim();
    if (text.length > 64) {
      text = text.slice(0, 63) + "…";
    }
    return text;
  }

  function normalizeWordCount(value) {
    const count = Number(value);
    return WORD_COUNTS.has(count) ? count : 0;
  }

  function stripTrailingPeriod(text) {
    let value = String(text == null ? "" : text).replace(/\s+$/, "");
    if (value.endsWith(".") && !value.endsWith("..")) {
      value = value.slice(0, -1).replace(/\s+$/, "");
    }
    return value;
  }

  function dictionaryWordsLine(seedString, salt, count) {
    const randInt = createRandInt(seedString, salt);
    const source = state.dictionary.length > 0 ? state.dictionary : DEFAULT_DICTIONARY;
    const parts = [];
    let best = null;
    for (let attempt = 0; attempt < 12; attempt += 1) {
      parts.length = 0;
      for (let i = 0; i < count; i += 1) {
        parts.push(source[randInt(0, source.length - 1)]);
      }
      const text = parts.join(" ").replace(/\s+/g, " ").trim();
      if (!best || text.length < best.length) {
        best = text;
      }
      if (text.length <= MAX_CAPTION_CHARS) {
        best = text;
        break;
      }
    }
    return best || "А";
  }

  const GRAMMAR_CASE_INDEX = Object.freeze({
    NOM: 0,
    GEN: 1,
    DAT: 2,
    ACC: 3,
    ABL: 4,
    ABLT: 4,
    LOC: 5,
    LOCT: 5
  });

  const GRAMMAR_GENDER_INDEX = Object.freeze({ m: 0, f: 1, n: 2 });

  const GRAMMAR_PREPOSITIONS = Object.freeze([
    Object.freeze({
      caseIndex: GRAMMAR_CASE_INDEX.LOC,
      words: Object.freeze(["в", "на", "о", "при"])
    }),
    Object.freeze({
      caseIndex: GRAMMAR_CASE_INDEX.GEN,
      words: Object.freeze(["без", "возле", "после", "ради", "среди", "из", "для", "против", "мимо"])
    }),
    Object.freeze({
      caseIndex: GRAMMAR_CASE_INDEX.DAT,
      words: Object.freeze(["к", "по"])
    }),
    Object.freeze({
      caseIndex: GRAMMAR_CASE_INDEX.ACC,
      words: Object.freeze(["про", "через", "сквозь", "в"])
    }),
    Object.freeze({
      caseIndex: GRAMMAR_CASE_INDEX.ABLT,
      words: Object.freeze(["с", "над", "под", "перед", "между"])
    })
  ]);

  function isLongTextMode(value) {
    return LONG_TEXT_MODES.has(value);
  }

  function buildGrammarIndex(data) {
    if (!data || typeof data !== "object") {
      return null;
    }
    const nouns = { m: [], f: [], n: [], all: [] };
    const adjectives = { m: [], f: [], n: [] };
    const adverbs = [];
    const verbs = [];
    const verbsTran = [];
    const verbsIntr = [];

    if (Array.isArray(data.n)) {
      data.n.forEach((item) => {
        if (!Array.isArray(item) || item.length < 3) {
          return;
        }
        const gender = item[0];
        const animacy = item[1];
        const forms = item[2];
        if (!nouns[gender] || (animacy !== "anim" && animacy !== "inan")) {
          return;
        }
        if (!Array.isArray(forms) || forms.length !== 6) {
          return;
        }
        if (forms.some((form) => typeof form !== "string" || form.length === 0)) {
          return;
        }
        nouns[gender].push(item);
        nouns.all.push(item);
      });
    }

    if (Array.isArray(data.a)) {
      data.a.forEach((item) => {
        if (!Array.isArray(item) || item.length < 4) {
          return;
        }
        if (!Array.isArray(item[0]) || item[0].length !== 6) {
          return;
        }
        if (!Array.isArray(item[1]) || item[1].length !== 6) {
          return;
        }
        if (!Array.isArray(item[2]) || item[2].length !== 6) {
          return;
        }
        if (typeof item[3] !== "string" || item[3].length === 0) {
          return;
        }
        adjectives.m.push(item);
        adjectives.f.push(item);
        adjectives.n.push(item);
      });
    }

    if (Array.isArray(data.adv)) {
      data.adv.forEach((item) => {
        if (typeof item === "string" && item.length > 0) {
          adverbs.push(item);
        }
      });
    }

    if (Array.isArray(data.v)) {
      data.v.forEach((item) => {
        if (!Array.isArray(item) || item.length < 5) {
          return;
        }
        if (typeof item[0] !== "string" || item[0].length === 0) {
          return;
        }
        if (typeof item[1] !== "string" || item[1].length === 0) {
          return;
        }
        if (!Array.isArray(item[2]) || item[2].length !== 3) {
          return;
        }
        if (item[2].some((form) => typeof form !== "string" || form.length === 0)) {
          return;
        }
        if (item[3] !== null && (typeof item[3] !== "string" || item[3].length === 0)) {
          return;
        }
        if (item[4] !== "tran" && item[4] !== "intr") {
          return;
        }
        verbs.push(item);
        if (item[4] === "tran") {
          verbsTran.push(item);
        } else {
          verbsIntr.push(item);
        }
      });
    }

    const names = { all: [], m: [], f: [] };
    if (Array.isArray(data.names)) {
      data.names.forEach((item) => {
        if (!Array.isArray(item) || item.length < 3) {
          return;
        }
        const gender = item[0];
        const animacy = item[1];
        const forms = item[2];
        if (gender !== "m" && gender !== "f") {
          return;
        }
        if (animacy !== "anim") {
          return;
        }
        if (!Array.isArray(forms) || forms.length !== 6) {
          return;
        }
        if (forms.some((form) => typeof form !== "string" || form.length === 0)) {
          return;
        }
        const entry = {
          gender,
          forms,
          rootKey: typeof item[3] === "string" ? item[3] : ""
        };
        names[gender].push(entry);
        names.all.push(entry);
      });
    }

    return { nouns, adjectives, adverbs, verbs, verbsTran, verbsIntr, names };
  }

  function grammarRootKey(word) {
    const clean = String(word == null ? "" : word)
      .toLowerCase()
      .replace(/[^а-яё]/g, "");
    if (!clean) {
      return "";
    }
    return clean.length >= 4 ? clean.slice(0, 3) : clean;
  }

  function grammarReserve(used, word) {
    const key = grammarRootKey(word);
    if (!key || used.has(key)) {
      return false;
    }
    used.add(key);
    return true;
  }

  function grammarPick(list, randInt) {
    if (!Array.isArray(list) || list.length === 0) {
      return null;
    }
    return list[randInt(0, list.length - 1)];
  }

  function grammarNameEntry(index, randInt, used) {
    const pool = index && index.names ? index.names.all : null;
    if (!Array.isArray(pool) || pool.length === 0) {
      return null;
    }
    for (let attempt = 0; attempt < 14; attempt += 1) {
      const candidate = pool[randInt(0, pool.length - 1)];
      const key = candidate.rootKey || grammarRootKey(candidate.forms[0]);
      if (grammarReserve(used, key)) {
        return candidate;
      }
    }
    const fallback = pool[randInt(0, pool.length - 1)];
    used.add(fallback.rootKey || grammarRootKey(fallback.forms[0]));
    return fallback;
  }

  function grammarNP(index, randInt, caseIndex, allowAdj, used, forceName) {
    if (!index || !Array.isArray(index.nouns.all) || index.nouns.all.length === 0) {
      return null;
    }
    let noun = null;
    let usedName = null;
    if (forceName) {
      usedName = grammarNameEntry(index, randInt, used);
      if (usedName) {
        noun = [usedName.gender, "anim", usedName.forms];
      }
    }
    if (!noun) {
      for (let attempt = 0; attempt < 10; attempt += 1) {
        const candidate = index.nouns.all[randInt(0, index.nouns.all.length - 1)];
        if (grammarReserve(used, candidate[2][0])) {
          noun = candidate;
          break;
        }
      }
    }
    if (!noun) {
      return null;
    }

    const gender = noun[0];
    const genderIndex = GRAMMAR_GENDER_INDEX[gender];
    let adjectiveForm = null;
    if (
      allowAdj &&
      index.adjectives[gender] &&
      index.adjectives[gender].length > 0 &&
      randInt(1, 100) <= 65
    ) {
      for (let attempt = 0; attempt < 8; attempt += 1) {
        const adjective = index.adjectives[gender][randInt(0, index.adjectives[gender].length - 1)];
        if (!grammarReserve(used, adjective[0][0])) {
          continue;
        }
        if (gender === "m" && caseIndex === GRAMMAR_CASE_INDEX.ACC) {
          adjectiveForm = noun[1] === "anim" ? adjective[3] : adjective[0][3];
        } else {
          adjectiveForm = adjective[genderIndex][caseIndex];
        }
        break;
      }
    }

    const nounForm = noun[2][caseIndex];
    const text = adjectiveForm ? adjectiveForm + " " + nounForm : nounForm;
    return {
      text,
      gender,
      first: (adjectiveForm || nounForm).split(" ")[0],
      isName: Boolean(usedName)
    };
  }

  function grammarPrepositionWord(preposition, nextWord) {
    const lower = String(nextWord == null ? "" : nextWord).toLowerCase();
    if (preposition === "о" && /^[аеёиоуэюя]/.test(lower)) {
      return "об";
    }
    if (
      (preposition === "с" || preposition === "к" || preposition === "под" ||
        preposition === "над" || preposition === "перед") &&
      /^мн/.test(lower)
    ) {
      return preposition + "о";
    }
    if (preposition === "с" && /^[сз][бвгджзклмнпрстфхцчшщ]/.test(lower)) {
      return "со";
    }
    if (preposition === "в" && /^(вс|мн)/.test(lower)) {
      return "во";
    }
    if (preposition === "из" && /^(вс|мн)/.test(lower)) {
      return "изо";
    }
    if (preposition === "к" && /^вс/.test(lower)) {
      return "ко";
    }
    return preposition;
  }

  function grammarPP(index, randInt, used, forceName) {
    const group = grammarPick(GRAMMAR_PREPOSITIONS, randInt);
    if (!group) {
      return null;
    }
    const preposition = group.words[randInt(0, group.words.length - 1)];
    const np = grammarNP(index, randInt, group.caseIndex, true, used, forceName);
    if (!np) {
      return null;
    }
    const prepositionWord = grammarPrepositionWord(preposition, np.first);
    return {
      text: prepositionWord + " " + np.text,
      first: prepositionWord
    };
  }

  function grammarAdverb(index, randInt, used) {
    if (!Array.isArray(index.adverbs) || index.adverbs.length === 0) {
      return null;
    }
    for (let attempt = 0; attempt < 8; attempt += 1) {
      const word = index.adverbs[randInt(0, index.adverbs.length - 1)];
      if (grammarReserve(used, word)) {
        return word;
      }
    }
    return null;
  }

  function grammarVerb(index, randInt, management, used) {
    let pool = index.verbs;
    if (management === "tran" && index.verbsTran.length > 0) {
      pool = index.verbsTran;
    } else if (management === "intr" && index.verbsIntr.length > 0) {
      pool = index.verbsIntr;
    }
    if (!Array.isArray(pool) || pool.length === 0) {
      return null;
    }
    for (let attempt = 0; attempt < 10; attempt += 1) {
      const verb = pool[randInt(0, pool.length - 1)];
      if (grammarReserve(used, verb[0])) {
        return verb;
      }
    }
    return null;
  }

  function grammarVerbWord(verb, past, gender) {
    if (past) {
      return verb[2][GRAMMAR_GENDER_INDEX[gender]];
    }
    return verb[1];
  }

  function grammarStructureSubjectVerbTail(index, randInt, used, forceName) {
    const subject = grammarNP(index, randInt, GRAMMAR_CASE_INDEX.NOM, true, used, forceName);
    if (!subject) {
      return null;
    }
    const verb = grammarVerb(index, randInt, null, used);
    if (!verb) {
      return null;
    }
    const past = randInt(1, 100) <= 55;
    const verbWord = grammarVerbWord(verb, past, subject.gender);
    const adverb = randInt(1, 100) <= 35 ? grammarAdverb(index, randInt, used) : null;
    const tail = verb[4] === "tran"
      ? grammarNP(index, randInt, GRAMMAR_CASE_INDEX.ACC, true, used, false)
      : grammarPP(index, randInt, used, false);
    if (!tail) {
      return null;
    }
    return subject.text + (adverb ? " " + adverb : "") + " " + verbWord + " " + tail.text;
  }

  function grammarStructureInfinitive(index, randInt, used, forceName) {
    const adverb = randInt(1, 100) <= 35 ? grammarAdverb(index, randInt, used) : null;
    const verb = grammarVerb(index, randInt, null, used);
    if (!verb) {
      return null;
    }
    const imperative = Boolean(verb[3]) && randInt(1, 100) <= 55;
    const verbWord = imperative ? verb[3] : verb[0];
    const parts = [];
    if (adverb) {
      parts.push(adverb);
    }
    parts.push(verbWord);

    if (verb[4] === "tran") {
      const object = grammarNP(index, randInt, GRAMMAR_CASE_INDEX.ACC, true, used, forceName);
      if (!object) {
        return null;
      }
      parts.push(object.text);
      if (randInt(1, 100) <= 45) {
        const pp = grammarPP(index, randInt, used, false);
        if (pp) {
          parts.push(pp.text);
        }
      }
    } else {
      const pp = grammarPP(index, randInt, used, forceName);
      if (!pp) {
        return null;
      }
      parts.push(pp.text);
    }
    return parts.join(" ");
  }

  function grammarStructureBarePair(index, randInt, used, forceName) {
    const subject = grammarNP(index, randInt, GRAMMAR_CASE_INDEX.NOM, true, used, forceName);
    if (!subject) {
      return null;
    }
    const pp = grammarPP(index, randInt, used, false);
    if (!pp) {
      return null;
    }
    return subject.text + " " + pp.text;
  }

  function grammarStructureInverted(index, randInt, used, forceName) {
    const subject = grammarNP(index, randInt, GRAMMAR_CASE_INDEX.NOM, true, used, forceName);
    if (!subject) {
      return null;
    }
    const pp = grammarPP(index, randInt, used, false);
    if (!pp) {
      return null;
    }
    const verb = grammarVerb(index, randInt, "intr", used);
    if (!verb) {
      return null;
    }
    const past = randInt(1, 100) <= 60;
    const verbWord = grammarVerbWord(verb, past, subject.gender);
    const adverb = randInt(1, 100) <= 35 ? grammarAdverb(index, randInt, used) : null;
    return pp.text + (adverb ? " " + adverb : "") + " " + verbWord + " " + subject.text;
  }

  function grammarStructureInstrumental(index, randInt, used, forceName) {
    const subject = grammarNP(index, randInt, GRAMMAR_CASE_INDEX.NOM, true, used, forceName);
    if (!subject) {
      return null;
    }
    const withPreposition = randInt(1, 100) <= 50;
    const verb = grammarVerb(index, randInt, withPreposition ? null : "intr", used);
    if (!verb) {
      return null;
    }
    const past = randInt(1, 100) <= 55;
    const verbWord = grammarVerbWord(verb, past, subject.gender);
    const instrument = grammarNP(index, randInt, GRAMMAR_CASE_INDEX.ABLT, true, used, false);
    if (!instrument) {
      return null;
    }
    let preposition = "";
    if (withPreposition) {
      preposition = grammarPrepositionWord("с", instrument.first) + " ";
    }
    return subject.text + " " + verbWord + " " + preposition + instrument.text;
  }

  function grammarStructureConjunction(index, randInt, used, forceName) {
    if (randInt(1, 100) <= 50) {
      const adverb = grammarAdverb(index, randInt, used);
      if (!adverb) {
        return null;
      }
      const pp = grammarPP(index, randInt, used, forceName);
      if (!pp) {
        return null;
      }
      return adverb + " " + pp.text;
    }

    const first = grammarNP(index, randInt, GRAMMAR_CASE_INDEX.NOM, true, used, forceName);
    if (!first) {
      return null;
    }
    const conjunction = ["и", "но", "пока", "когда"][randInt(0, 3)];
    const second = grammarNP(index, randInt, GRAMMAR_CASE_INDEX.NOM, true, used, false);
    if (!second) {
      return null;
    }
    const verb = grammarVerb(index, randInt, "intr", used);
    if (!verb) {
      return null;
    }
    const past = randInt(1, 100) <= 55;
    const verbWord = grammarVerbWord(verb, past, second.gender);
    return first.text + ", " + conjunction + " " + second.text + " " + verbWord;
  }

  const GRAMMAR_STRUCTURES = Object.freeze([
    grammarStructureSubjectVerbTail,
    grammarStructureInfinitive,
    grammarStructureBarePair,
    grammarStructureInverted,
    grammarStructureInstrumental,
    grammarStructureConjunction
  ]);

  function grammarBuildLine(structureIndex, index, randInt, used, forceName) {
    const builder = GRAMMAR_STRUCTURES[structureIndex];
    return builder ? builder(index, randInt, used, forceName) : null;
  }

  function grammarGenerateLine(index, randInt, used, structureChoices, forbiddenFirst, forceName) {
    let best = null;
    for (let attempt = 0; attempt < 32; attempt += 1) {
      const local = new Set(used);
      const structureIndex = structureChoices[randInt(0, structureChoices.length - 1)];
      const text = grammarBuildLine(structureIndex, index, randInt, local, forceName);
      if (!text) {
        continue;
      }
      const clean = text.replace(/\s+/g, " ").trim();
      if (!clean) {
        continue;
      }
      const first = clean.split(" ")[0];
      if (forbiddenFirst && first === forbiddenFirst) {
        continue;
      }
      if (clean.length < 14 || clean.length > 46) {
        if (!best || Math.abs(clean.length - 30) < Math.abs(best.text.length - 30)) {
          best = { text: clean, used: local };
        }
        continue;
      }
      return { text: clean, used: local };
    }
    return best;
  }

  function grammarFixedNoun(index, randInt, caseIndex, used, forceName) {
    if (!index || !index.nouns || !Array.isArray(index.nouns.all) || index.nouns.all.length === 0) {
      return null;
    }
    if (forceName) {
      const name = grammarNameEntry(index, randInt, used);
      if (name) {
        const form = name.forms[caseIndex];
        return {
          text: form,
          gender: name.gender,
          animacy: "anim",
          first: form,
          isName: true
        };
      }
    }
    for (let attempt = 0; attempt < 12; attempt += 1) {
      const noun = index.nouns.all[randInt(0, index.nouns.all.length - 1)];
      if (!grammarReserve(used, noun[2][0])) {
        continue;
      }
      return {
        text: noun[2][caseIndex],
        gender: noun[0],
        animacy: noun[1],
        first: noun[2][caseIndex],
        isName: false
      };
    }
    return null;
  }

  function grammarFixedAdjective(index, randInt, gender, caseIndex, animacy, used) {
    const pool = index.adjectives && index.adjectives[gender];
    if (!Array.isArray(pool) || pool.length === 0) {
      return null;
    }
    for (let attempt = 0; attempt < 10; attempt += 1) {
      const adjective = pool[randInt(0, pool.length - 1)];
      if (!grammarReserve(used, adjective[0][0])) {
        continue;
      }
      const form = gender === "m" && caseIndex === GRAMMAR_CASE_INDEX.ACC
        ? (animacy === "anim" ? adjective[3] : adjective[0][3])
        : adjective[GRAMMAR_GENDER_INDEX[gender]][caseIndex];
      return form;
    }
    return null;
  }

  function grammarFixedAdjNoun(index, randInt, caseIndex, used, forceName) {
    const noun = grammarFixedNoun(index, randInt, caseIndex, used, forceName);
    if (!noun) {
      return null;
    }
    const adjective = grammarFixedAdjective(index, randInt, noun.gender, caseIndex, noun.animacy, used);
    if (!adjective) {
      return null;
    }
    return {
      text: adjective + " " + noun.text,
      gender: noun.gender,
      first: adjective,
      isName: Boolean(noun.isName)
    };
  }

  function grammarFixedPP(index, randInt, used, allowAdj, forceName) {
    const group = grammarPick(GRAMMAR_PREPOSITIONS, randInt);
    if (!group) {
      return null;
    }
    const preposition = group.words[randInt(0, group.words.length - 1)];
    const np = allowAdj
      ? grammarFixedAdjNoun(index, randInt, group.caseIndex, used, forceName)
      : grammarFixedNoun(index, randInt, group.caseIndex, used, forceName);
    if (!np) {
      return null;
    }
    const prepositionWord = grammarPrepositionWord(preposition, np.first);
    return {
      text: prepositionWord + " " + np.text,
      first: prepositionWord,
      isName: Boolean(np.isName)
    };
  }

  function grammarFixedVerb(index, randInt, management, used) {
    return grammarVerb(index, randInt, management, used);
  }

  function grammarFixedInfinitive(verb, randInt) {
    if (!verb) {
      return null;
    }
    return Boolean(verb[3]) && randInt(1, 100) <= 45 ? verb[3] : verb[0];
  }

  function grammarFixedOne(index, randInt, used, forceName) {
    if (forceName) {
      const noun = grammarFixedNoun(index, randInt, GRAMMAR_CASE_INDEX.NOM, used, true);
      return noun ? noun.text : null;
    }
    if (randInt(0, 1) === 0) {
      const noun = grammarFixedNoun(index, randInt, GRAMMAR_CASE_INDEX.NOM, used, false);
      return noun ? noun.text : null;
    }
    const verb = grammarFixedVerb(index, randInt, null, used);
    return grammarFixedInfinitive(verb, randInt);
  }

  function grammarFixedTwo(index, randInt, used, forceName) {
    const variant = randInt(0, 4);
    if (variant === 0) {
      const phrase = grammarFixedAdjNoun(index, randInt, GRAMMAR_CASE_INDEX.NOM, used, forceName);
      return phrase ? phrase.text : null;
    }
    if (variant === 1) {
      const first = grammarFixedNoun(index, randInt, GRAMMAR_CASE_INDEX.NOM, used, forceName);
      if (!first) {
        return null;
      }
      const second = grammarFixedNoun(index, randInt, GRAMMAR_CASE_INDEX.GEN, used, false);
      return second ? first.text + " " + second.text : null;
    }
    if (variant === 2) {
      const subject = grammarFixedNoun(index, randInt, GRAMMAR_CASE_INDEX.NOM, used, forceName);
      if (!subject) {
        return null;
      }
      const verb = grammarFixedVerb(index, randInt, null, used);
      if (!verb) {
        return null;
      }
      const past = randInt(1, 100) <= 55;
      return subject.text + " " + grammarVerbWord(verb, past, subject.gender);
    }
    if (variant === 3) {
      if (forceName) {
        const pp = grammarFixedPP(index, randInt, used, false, true);
        return pp ? pp.text : null;
      }
      const adverb = grammarAdverb(index, randInt, used);
      if (!adverb) {
        return null;
      }
      const verb = grammarFixedVerb(index, randInt, null, used);
      const verbWord = grammarFixedInfinitive(verb, randInt);
      return verbWord ? adverb + " " + verbWord : null;
    }
    const verb = grammarFixedVerb(index, randInt, "tran", used);
    const verbWord = grammarFixedInfinitive(verb, randInt);
    if (!verbWord) {
      return null;
    }
    const object = grammarFixedNoun(index, randInt, GRAMMAR_CASE_INDEX.ACC, used, forceName);
    return object ? verbWord + " " + object.text : null;
  }

  function grammarFixedThree(index, randInt, used, forceName) {
    const variant = randInt(0, 4);
    if (variant === 0) {
      const pp = grammarFixedPP(index, randInt, used, false, false);
      if (!pp) {
        return null;
      }
      const noun = grammarFixedNoun(index, randInt, GRAMMAR_CASE_INDEX.NOM, used, forceName);
      return noun ? pp.text + " " + noun.text : null;
    }
    if (variant === 1) {
      const noun = grammarFixedNoun(index, randInt, GRAMMAR_CASE_INDEX.NOM, used, forceName);
      if (!noun) {
        return null;
      }
      const pp = grammarFixedPP(index, randInt, used, false, false);
      return pp ? noun.text + " " + pp.text : null;
    }
    if (variant === 2) {
      const subject = grammarFixedAdjNoun(index, randInt, GRAMMAR_CASE_INDEX.NOM, used, forceName);
      if (!subject) {
        return null;
      }
      const verb = grammarFixedVerb(index, randInt, null, used);
      if (!verb) {
        return null;
      }
      const past = randInt(1, 100) <= 55;
      return subject.text + " " + grammarVerbWord(verb, past, subject.gender);
    }
    if (variant === 3) {
      const subject = grammarFixedNoun(index, randInt, GRAMMAR_CASE_INDEX.NOM, used, forceName);
      if (!subject) {
        return null;
      }
      const adverb = grammarAdverb(index, randInt, used);
      if (!adverb) {
        return null;
      }
      const verb = grammarFixedVerb(index, randInt, null, used);
      if (!verb) {
        return null;
      }
      const past = randInt(1, 100) <= 55;
      return subject.text + " " + adverb + " " + grammarVerbWord(verb, past, subject.gender);
    }
    const verb = grammarFixedVerb(index, randInt, "tran", used);
    const verbWord = grammarFixedInfinitive(verb, randInt);
    if (!verbWord) {
      return null;
    }
    const object = grammarFixedAdjNoun(index, randInt, GRAMMAR_CASE_INDEX.ACC, used, forceName);
    return object ? verbWord + " " + object.text : null;
  }

  function grammarFixedFour(index, randInt, used, forceName) {
    const variant = randInt(0, 3);
    if (variant === 0) {
      const subject = grammarFixedAdjNoun(index, randInt, GRAMMAR_CASE_INDEX.NOM, used, forceName);
      if (!subject) {
        return null;
      }
      const pp = grammarFixedPP(index, randInt, used, false, false);
      return pp ? subject.text + " " + pp.text : null;
    }
    if (variant === 1) {
      const subject = grammarFixedAdjNoun(index, randInt, GRAMMAR_CASE_INDEX.NOM, used, forceName);
      if (!subject) {
        return null;
      }
      const adverb = grammarAdverb(index, randInt, used);
      if (!adverb) {
        return null;
      }
      const verb = grammarFixedVerb(index, randInt, null, used);
      if (!verb) {
        return null;
      }
      const past = randInt(1, 100) <= 55;
      return subject.text + " " + adverb + " " + grammarVerbWord(verb, past, subject.gender);
    }
    if (variant === 2) {
      const subject = grammarFixedNoun(index, randInt, GRAMMAR_CASE_INDEX.NOM, used, forceName);
      if (!subject) {
        return null;
      }
      const verb = grammarFixedVerb(index, randInt, "tran", used);
      if (!verb) {
        return null;
      }
      const past = randInt(1, 100) <= 55;
      const verbWord = grammarVerbWord(verb, past, subject.gender);
      const object = grammarFixedAdjNoun(index, randInt, GRAMMAR_CASE_INDEX.ACC, used, false);
      return object ? subject.text + " " + verbWord + " " + object.text : null;
    }
    const pp = grammarFixedPP(index, randInt, used, true, false);
    if (!pp) {
      return null;
    }
    const noun = grammarFixedNoun(index, randInt, GRAMMAR_CASE_INDEX.NOM, used, forceName);
    return noun ? pp.text + " " + noun.text : null;
  }

  const GRAMMAR_FIXED_STRUCTURES = Object.freeze({
    1: Object.freeze([grammarFixedOne]),
    2: Object.freeze([grammarFixedTwo]),
    3: Object.freeze([grammarFixedThree]),
    4: Object.freeze([grammarFixedFour])
  });

  function grammarGenerateFixedLine(index, randInt, used, wordCount, forbiddenFirst, forceName) {
    const builders = GRAMMAR_FIXED_STRUCTURES[wordCount];
    if (!Array.isArray(builders) || builders.length === 0) {
      return null;
    }
    for (let attempt = 0; attempt < 64; attempt += 1) {
      const local = new Set(used);
      const text = builders[randInt(0, builders.length - 1)](index, randInt, local, forceName);
      if (!text) {
        continue;
      }
      const clean = text.replace(/\s+/g, " ").trim();
      const words = clean ? clean.split(" ") : [];
      if (words.length !== wordCount) {
        continue;
      }
      const first = words[0];
      if (forbiddenFirst && first === forbiddenFirst) {
        continue;
      }
      return { text: clean, used: local, first };
    }
    return null;
  }

  function grammarFixedPhrasePair(seedString) {
    const withNames = Boolean(state.grammarWithNames);
    const cacheKey = String(seedString) + "|w:" + state.wordsTop + ":" + state.wordsBottom +
      "|names:" + (withNames ? "1" : "0");
    const cached = state.grammarFixedPhraseCache.get(cacheKey);
    if (cached) {
      return cached;
    }

    const index = state.grammarIndex;
    const fallback = () => ({
      top: state.wordsTop
        ? dictionaryWordsLine(seedString, 0x6772616d, state.wordsTop)
        : dictionaryLine(seedString, 0x6772616d),
      bottom: state.wordsBottom
        ? dictionaryWordsLine(seedString, 0x6772626d, state.wordsBottom)
        : dictionaryLine(seedString, 0x6772626d)
    });
    if (
      !index ||
      index.verbs.length === 0 ||
      index.adverbs.length === 0 ||
      index.nouns.all.length === 0 ||
      index.adjectives.m.length === 0
    ) {
      return fallback();
    }

    const topChoices = [0, 1, 2, 4, 5];
    const bottomChoices = [0, 1, 2, 3, 4, 5];
    let pair = null;
    let first = "";
    for (let attempt = 0; attempt < 32; attempt += 1) {
      const attemptSeed = attempt === 0
        ? seedString
        : String(seedString) + "|grammar|w|" + state.wordsTop + ":" + state.wordsBottom + "|" + attempt;
      const randInt = createRandInt(attemptSeed, 0x70616465);
      const top = state.wordsTop
        ? grammarGenerateFixedLine(index, randInt, new Set(), state.wordsTop, null, withNames)
        : grammarGenerateLine(index, randInt, new Set(), topChoices, null, withNames);
      if (!top) {
        continue;
      }
      const candidateFirst = top.text.split(" ")[0];
      if (state.grammarFixedRecentFirst.includes(candidateFirst)) {
        continue;
      }
      const bottom = state.wordsBottom
        ? grammarGenerateFixedLine(index, randInt, top.used, state.wordsBottom, candidateFirst, withNames)
        : grammarGenerateLine(index, randInt, top.used, bottomChoices, candidateFirst, withNames);
      if (!bottom) {
        continue;
      }
      first = candidateFirst;
      pair = { top: top.text, bottom: bottom.text };
      break;
    }

    if (!pair) {
      pair = fallback();
      first = pair.top.split(" ")[0];
    }
    pair = {
      top: stripTrailingPeriod(pair.top),
      bottom: stripTrailingPeriod(pair.bottom)
    };

    state.grammarFixedRecentFirst.push(first);
    while (state.grammarFixedRecentFirst.length > GRAMMAR_RECENT_LIMIT) {
      state.grammarFixedRecentFirst.shift();
    }
    state.grammarFixedPhraseCache.set(cacheKey, pair);
    while (state.grammarFixedPhraseCache.size > GRAMMAR_CACHE_LIMIT) {
      const oldest = state.grammarFixedPhraseCache.keys().next();
      if (oldest.done) {
        break;
      }
      state.grammarFixedPhraseCache.delete(oldest.value);
    }
    return pair;
  }


  function grammarPhrasePair(seedString) {
    const withNames = Boolean(state.grammarWithNames);
    const cacheKey = String(seedString) + "|names:" + (withNames ? "1" : "0");
    const cached = state.grammarPhraseCache.get(cacheKey);
    if (cached) {
      return cached;
    }

    const index = state.grammarIndex;
    const fallback = () => ({
      top: dictionaryLine(seedString, 0x6772616d),
      bottom: dictionaryLine(seedString, 0x6772626d)
    });
    if (
      !index ||
      index.verbs.length === 0 ||
      index.adverbs.length === 0 ||
      index.nouns.all.length === 0 ||
      index.adjectives.m.length === 0
    ) {
      return fallback();
    }

    const topChoices = [0, 1, 2, 4, 5];
    const bottomChoices = [0, 1, 2, 3, 4, 5];
    let pair = null;
    let first = "";
    for (let attempt = 0; attempt < 24; attempt += 1) {
      const attemptSeed = attempt === 0
        ? seedString
        : String(seedString) + "|grammar|" + attempt;
      const randInt = createRandInt(attemptSeed, 0x70616465);
      const top = grammarGenerateLine(index, randInt, new Set(), topChoices, null, withNames);
      if (!top) {
        continue;
      }
      const candidateFirst = top.text.split(" ")[0];
      if (state.grammarRecentFirst.includes(candidateFirst)) {
        continue;
      }
      const bottom = grammarGenerateLine(
        index,
        randInt,
        top.used,
        bottomChoices,
        candidateFirst,
        withNames
      );
      if (!bottom) {
        continue;
      }
      first = candidateFirst;
      pair = { top: top.text, bottom: bottom.text };
      break;
    }

    if (!pair) {
      pair = fallback();
      first = pair.top.split(" ")[0];
    }
    pair = {
      top: stripTrailingPeriod(pair.top),
      bottom: stripTrailingPeriod(pair.bottom)
    };

    state.grammarRecentFirst.push(first);
    while (state.grammarRecentFirst.length > GRAMMAR_RECENT_LIMIT) {
      state.grammarRecentFirst.shift();
    }
    state.grammarPhraseCache.set(cacheKey, pair);
    while (state.grammarPhraseCache.size > GRAMMAR_CACHE_LIMIT) {
      const oldest = state.grammarPhraseCache.keys().next();
      if (oldest.done) {
        break;
      }
      state.grammarPhraseCache.delete(oldest.value);
    }
    return pair;
  }

  function tatoebaPhrasePair(seedString) {
    const phrases = state.tatoebaPhrases;
    const fallback = () => ({
      top: dictionaryLine(seedString, 0x74617431),
      bottom: dictionaryLine(seedString, 0x74617432)
    });
    if (!Array.isArray(phrases) || phrases.length < 2) {
      return fallback();
    }
    const topRand = createRandInt(seedString, 0x74617461);
    const bottomRand = createRandInt(seedString, 0x74617462);
    const topIndex = topRand(0, phrases.length - 1);
    let bottomIndex = bottomRand(0, phrases.length - 1);
    if (bottomIndex === topIndex) {
      bottomIndex = (bottomIndex + 1) % phrases.length;
    }
    return {
      top: stripTrailingPeriod(phrases[topIndex]),
      bottom: stripTrailingPeriod(phrases[bottomIndex])
    };
  }

  function punsCapitalize(text) {
    const value = String(text == null ? "" : text).trim();
    if (!value) {
      return "";
    }
    return value.charAt(0).toUpperCase() + value.slice(1);
  }

  const PUNS_TYPE_WEIGHTS = Object.freeze([
    Object.freeze({ key: "paronyms", weight: 24 }),
    Object.freeze({ key: "prefix_split", weight: 20 }),
    Object.freeze({ key: "false_roots", weight: 22 }),
    Object.freeze({ key: "homonyms", weight: 14 }),
    Object.freeze({ key: "curated", weight: 20 })
  ]);

  const PUNS_HOMONYM_LABELS = Object.freeze({
    nv: Object.freeze(["существительное", "глагол"]),
    advn: Object.freeze(["наречие", "существительное"]),
    an: Object.freeze(["прилагательное", "существительное"])
  });

  function punsPickType(randInt) {
    const roll = randInt(1, 100);
    let total = 0;
    for (let i = 0; i < PUNS_TYPE_WEIGHTS.length; i += 1) {
      total += PUNS_TYPE_WEIGHTS[i].weight;
      if (roll <= total) {
        return PUNS_TYPE_WEIGHTS[i].key;
      }
    }
    return "curated";
  }

  function punsValidForms(forms) {
    return Array.isArray(forms) &&
      forms.length === 6 &&
      forms.every((form) => typeof form === "string" && form.length > 0);
  }

  function punsParonymPair(entry, randInt) {
    if (!Array.isArray(entry)) {
      return null;
    }
    let formsA = null;
    let formsB = null;
    if (entry[0] === "n") {
      if (
        typeof entry[1] !== "string" ||
        !punsValidForms(entry[2]) ||
        typeof entry[3] !== "string" ||
        !punsValidForms(entry[4])
      ) {
        return null;
      }
      formsA = entry[2];
      formsB = entry[4];
    } else if (entry[0] === "w") {
      if (typeof entry[1] !== "string" || typeof entry[2] !== "string") {
        return null;
      }
      const wordA = entry[1];
      const wordB = entry[2];
      formsA = [wordA, wordA, wordA, wordA, wordA, wordA];
      formsB = [wordB, wordB, wordB, wordB, wordB, wordB];
    } else {
      return null;
    }
    if (randInt(0, 1) === 1) {
      const swap = formsA;
      formsA = formsB;
      formsB = swap;
    }
    const template = randInt(0, 3);
    if (template === 0) {
      return {
        top: punsCapitalize("Это не " + formsA[0]),
        bottom: punsCapitalize("Это " + formsB[0])
      };
    }
    if (template === 1) {
      return {
        top: punsCapitalize("Хотел " + formsA[3]),
        bottom: punsCapitalize("А получил " + formsB[3])
      };
    }
    if (template === 2) {
      return {
        top: punsCapitalize("Искал " + formsA[3]),
        bottom: punsCapitalize("Нашёл " + formsB[3])
      };
    }
    return {
      top: punsCapitalize("Вместо " + formsA[1] + " —"),
      bottom: punsCapitalize(formsB[0])
    };
  }

  function punsPrefixPair(entry) {
    if (!Array.isArray(entry) || entry.length < 3) {
      return null;
    }
    const full = String(entry[0] == null ? "" : entry[0]).trim();
    const prep = String(entry[1] == null ? "" : entry[1]).trim();
    const rest = String(entry[2] == null ? "" : entry[2]).trim();
    if (!full || !prep || !rest) {
      return null;
    }
    return {
      top: punsCapitalize(full),
      bottom: punsCapitalize(prep + " " + rest)
    };
  }

  function punsFalseRootPair(entry, randInt) {
    if (!Array.isArray(entry) || entry.length < 4) {
      return null;
    }
    const adjective = String(entry[0] == null ? "" : entry[0]).trim();
    const forms = entry[2];
    const noun = String(entry[3] == null ? "" : entry[3]).trim();
    if (!adjective || !noun || !punsValidForms(forms)) {
      return null;
    }
    const template = randInt(0, 3);
    if (template === 0) {
      return {
        top: punsCapitalize("Не " + adjective + ","),
        bottom: punsCapitalize("а " + noun)
      };
    }
    if (template === 1) {
      return {
        top: punsCapitalize(noun + " —"),
        bottom: punsCapitalize("вот кто " + adjective)
      };
    }
    if (template === 2) {
      return {
        top: punsCapitalize("Вместо " + forms[1] + " —"),
        bottom: punsCapitalize(noun)
      };
    }
    return {
      top: punsCapitalize("Кто " + adjective + "?"),
      bottom: punsCapitalize(noun + "!")
    };
  }

  function punsHomonymPair(entry, randInt) {
    if (!Array.isArray(entry) || entry.length < 4) {
      return null;
    }
    const kind = String(entry[0] == null ? "" : entry[0]);
    const word = String(entry[1] == null ? "" : entry[1]).trim();
    const normB = String(entry[3] == null ? "" : entry[3]).trim();
    const labels = PUNS_HOMONYM_LABELS[kind];
    if (!word || !labels) {
      return null;
    }
    const labelA = labels[0];
    const labelB = labels[1];
    const tail = normB && normB.toLowerCase() !== word.toLowerCase() ? normB : labelB;
    const template = randInt(0, 3);
    if (template === 0) {
      return {
        top: punsCapitalize(word + " — " + labelA),
        bottom: punsCapitalize("или " + tail + "?")
      };
    }
    if (template === 1) {
      return {
        top: punsCapitalize(word + " — это " + labelA),
        bottom: punsCapitalize("а может, " + labelB + "?")
      };
    }
    if (template === 2) {
      return {
        top: punsCapitalize(word + "?"),
        bottom: punsCapitalize("то " + labelA + ", то " + labelB)
      };
    }
    return {
      top: punsCapitalize("Слово " + word),
      bottom: punsCapitalize(labelA + " или " + labelB + "?")
    };
  }

  function punsCuratedPair(entry) {
    if (!Array.isArray(entry) || entry.length < 2) {
      return null;
    }
    const top = String(entry[0] == null ? "" : entry[0]).trim();
    const bottom = String(entry[1] == null ? "" : entry[1]).trim();
    if (!top || !bottom) {
      return null;
    }
    return { top, bottom };
  }

  function punsBuildPair(type, entry, randInt) {
    if (type === "paronyms") {
      return punsParonymPair(entry, randInt);
    }
    if (type === "prefix_split") {
      return punsPrefixPair(entry);
    }
    if (type === "false_roots") {
      return punsFalseRootPair(entry, randInt);
    }
    if (type === "homonyms") {
      return punsHomonymPair(entry, randInt);
    }
    if (type === "curated") {
      return punsCuratedPair(entry);
    }
    return null;
  }

  function punsPhrasePair(seedString) {
    const cacheKey = String(seedString);
    const cached = state.punsPhraseCache.get(cacheKey);
    if (cached) {
      return cached;
    }

    const fallback = () => ({
      top: stripTrailingPeriod(dictionaryLine(seedString, 0x70756e31)),
      bottom: stripTrailingPeriod(dictionaryLine(seedString, 0x70756e32))
    });
    const data = state.punsData;
    if (!data || typeof data !== "object") {
      return fallback();
    }

    let pair = null;
    let signature = "";
    for (let attempt = 0; attempt < 24; attempt += 1) {
      const attemptSeed = attempt === 0
        ? seedString
        : String(seedString) + "|puns|" + attempt;
      const randInt = createRandInt(attemptSeed, 0x70756e73);
      const type = punsPickType(randInt);
      const pool = data[type];
      if (!Array.isArray(pool) || pool.length === 0) {
        continue;
      }
      const entry = pool[randInt(0, pool.length - 1)];
      const raw = punsBuildPair(type, entry, randInt);
      if (!raw) {
        continue;
      }
      const top = stripTrailingPeriod(String(raw.top).replace(/\s+/g, " ").trim());
      const bottom = stripTrailingPeriod(String(raw.bottom).replace(/\s+/g, " ").trim());
      if (!top || !bottom) {
        continue;
      }
      if (top.length + bottom.length + 1 > MAX_CAPTION_CHARS) {
        continue;
      }
      const candidateSignature = top + "\u0001" + bottom;
      if (state.punsRecent.includes(candidateSignature)) {
        continue;
      }
      pair = { top, bottom };
      signature = candidateSignature;
      break;
    }

    if (!pair) {
      return fallback();
    }

    state.punsRecent.push(signature);
    while (state.punsRecent.length > GRAMMAR_RECENT_LIMIT) {
      state.punsRecent.shift();
    }
    state.punsPhraseCache.set(cacheKey, pair);
    while (state.punsPhraseCache.size > GRAMMAR_CACHE_LIMIT) {
      const oldest = state.punsPhraseCache.keys().next();
      if (oldest.done) {
        break;
      }
      state.punsPhraseCache.delete(oldest.value);
    }
    return pair;
  }

  function getMemeText(seedString) {
    if (state.mode === "babylon") {
      const seed = BigInt(seedString);
      if (!state.wordsTop && !state.wordsBottom) {
        return {
          top: babylonText(seed),
          bottom: babylonText(seed + LOWER_OFFSET)
        };
      }
      return {
        top: state.wordsTop
          ? dictionaryWordsLine(seedString, 0x1d1c7, state.wordsTop)
          : babylonText(seed),
        bottom: state.wordsBottom
          ? dictionaryWordsLine(seedString, 0x2e2d8, state.wordsBottom)
          : babylonText(seed + LOWER_OFFSET)
      };
    }

    if (state.mode === "letters") {
      return {
        top: noiseLetters(seedString, 0x51f15e),
        bottom: noiseLetters(seedString, 0x7a3c91)
      };
    }

    if (state.mode === "grammar") {
      if (!state.wordsTop && !state.wordsBottom) {
        return grammarPhrasePair(seedString);
      }
      return grammarFixedPhrasePair(seedString);
    }

    if (state.mode === "tatoeba") {
      return tatoebaPhrasePair(seedString);
    }

    if (state.mode === "puns") {
      return punsPhrasePair(seedString);
    }

    if (!state.wordsTop && !state.wordsBottom) {
      return {
        top: dictionaryLine(seedString, 0x1d1c7),
        bottom: dictionaryLine(seedString, 0x2e2d8)
      };
    }
    return {
      top: state.wordsTop
        ? dictionaryWordsLine(seedString, 0x1d1c7, state.wordsTop)
        : dictionaryLine(seedString, 0x1d1c7),
      bottom: state.wordsBottom
        ? dictionaryWordsLine(seedString, 0x2e2d8, state.wordsBottom)
        : dictionaryLine(seedString, 0x2e2d8)
    };
  }

  function fontString(size) {
    return "bold " + size + "px " + FONT_STACK;
  }

  function ellipsizeLine(ctx, line, maxWidth) {
    let result = line;
    while (result.length > 0 && ctx.measureText(result + "…").width > maxWidth) {
      result = result.slice(0, -1);
    }
    return result.replace(/\s+$/, "") + "…";
  }

  function wrapWords(ctx, text, maxWidth, maxLines) {
    const words = text.split(" ");
    const lines = [];
    let line = "";

    for (let i = 0; i < words.length; i += 1) {
      const word = words[i];
      const candidate = line ? line + " " + word : word;
      if (ctx.measureText(candidate).width <= maxWidth) {
        line = candidate;
        continue;
      }
      if (line) {
        lines.push(line);
        line = "";
      }
      if (ctx.measureText(word).width <= maxWidth) {
        line = word;
        continue;
      }
      let part = "";
      const characters = Array.from(word);
      for (let j = 0; j < characters.length; j += 1) {
        const character = characters[j];
        if (part && ctx.measureText(part + character).width > maxWidth) {
          lines.push(part);
          part = character;
        } else {
          part += character;
        }
      }
      line = part;
    }

    if (line) {
      lines.push(line);
    }
    if (lines.length === 0) {
      lines.push("");
    }

    if (maxLines && lines.length > maxLines) {
      const kept = lines.slice(0, maxLines);
      const rest = lines.slice(maxLines).join(" ");
      kept[maxLines - 1] = ellipsizeLine(ctx, (kept[maxLines - 1] + " " + rest).trim(), maxWidth);
      return kept;
    }
    return lines;
  }

  function normalizeCaption(text) {
    let clean = upperText(text).replace(/\s+/g, " ").trim();
    clean = stripTrailingPeriod(clean);
    if (!clean) {
      clean = "ПРОБЕЛ";
    }
    if (clean.length > MAX_CAPTION_CHARS) {
      clean = clean.slice(0, MAX_CAPTION_CHARS - 1) + "…";
    }
    return clean;
  }

  function layoutCaption(ctx, text, options) {
    const opts = options && typeof options === "object" ? options : {};
    const longText = Boolean(opts.longText);
    const clean = normalizeCaption(text);

    if (longText) {
      for (let size = 42; size >= 24; size -= 2) {
        ctx.font = fontString(size);
        const lines = wrapWords(ctx, clean, TEXT_MAX_WIDTH, 0);
        if (lines.length <= 3) {
          return {
            fontSize: size,
            lines,
            lineHeight: Math.round(size * 1.06),
            longText: true
          };
        }
      }

      const fontSize = 24;
      ctx.font = fontString(fontSize);
      let lines = wrapWords(ctx, clean, TEXT_MAX_WIDTH, 3);
      lines = lines.map((line) => (
        ctx.measureText(line).width > TEXT_MAX_WIDTH ? ellipsizeLine(ctx, line, TEXT_MAX_WIDTH) : line
      ));
      return {
        fontSize,
        lines,
        lineHeight: Math.round(fontSize * 1.06),
        longText: true
      };
    }

    for (let size = 48; size >= 26; size -= 2) {
      ctx.font = fontString(size);
      if (ctx.measureText(clean).width <= TEXT_MAX_WIDTH) {
        return { fontSize: size, lines: [clean], lineHeight: Math.round(size * 1.08), longText: false };
      }
    }

    const fontSize = 26;
    ctx.font = fontString(fontSize);
    let lines = wrapWords(ctx, clean, TEXT_MAX_WIDTH, 2);
    lines = lines.map((line) => (
      ctx.measureText(line).width > TEXT_MAX_WIDTH ? ellipsizeLine(ctx, line, TEXT_MAX_WIDTH) : line
    ));
    return { fontSize, lines, lineHeight: Math.round(fontSize * 1.15), longText: false };
  }

  function drawCaption(ctx, layout, anchor) {
    const lines = layout.lines;
    const lineHeight = layout.lineHeight;
    let startY;
    if (layout.longText) {
      const centerY = anchor === "top" ? 76 : 524;
      startY = centerY - ((lines.length - 1) * lineHeight) / 2;
    } else {
      startY = anchor === "top"
        ? 60
        : HEIGHT - 60 - (lines.length - 1) * lineHeight;
    }

    ctx.save();
    ctx.font = fontString(layout.fontSize);
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.lineJoin = "round";
    ctx.lineWidth = 6;
    ctx.strokeStyle = "#000000";
    ctx.fillStyle = "#FFFFFF";

    for (let i = 0; i < lines.length; i += 1) {
      ctx.strokeText(lines[i], WIDTH / 2, startY + i * lineHeight);
    }
    for (let i = 0; i < lines.length; i += 1) {
      ctx.fillText(lines[i], WIDTH / 2, startY + i * lineHeight);
    }

    ctx.restore();
  }

export {
  upperText,
  babylonText,
  noiseLetters,
  dictionaryLine,
  normalizeWordCount,
  dictionaryWordsLine,
  isLongTextMode,
  buildGrammarIndex,
  grammarPhrasePair,
  grammarFixedPhrasePair,
  tatoebaPhrasePair,
  punsPhrasePair,
  getMemeText,
  fontString,
  ellipsizeLine,
  wrapWords,
  normalizeCaption,
  layoutCaption,
  drawCaption
};
