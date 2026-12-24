#!/usr/bin/env python3
"""Build compact Russian pun dictionary for the Babylon meme generator.

Reads (without modifying):
  www/grammar_dict.json
  www/10000-russian-words-cyrillic-only.txt

Writes:
  www/puns_dict.json with five sections:
    paronyms     - words at Levenshtein distance 1 with different lemmas
    prefix_split - wordforms split into preposition + standalone word
    false_roots  - adjective/word <-> embedded or similar-starting noun
    homonyms     - nontrivial homoforms (n+v, adv+n, a+n)
    curated      - hand-picked short two-line puns
"""

from __future__ import annotations

import json
import re
import sys
from collections import defaultdict
from pathlib import Path

import pymorphy3

ROOT = Path(__file__).resolve().parent.parent
WWW = ROOT / "www"
GRAMMAR_IN = WWW / "grammar_dict.json"
WORDS_IN = WWW / "10000-russian-words-cyrillic-only.txt"
PUNS_OUT = WWW / "puns_dict.json"

MAX_PUNS_BYTES = 800 * 1024
MAX_WWW_BYTES = 20 * 1024 * 1024

WORD_RE = re.compile(r"^[а-яё]+$")
CASES = ("nomn", "gent", "datv", "accs", "ablt", "loct")
GENDER_CODE = {"masc": "m", "femn": "f", "neut": "n"}
NOUN_EXCLUDED = {"Name", "Surn", "Patr", "Geox", "Orgn", "Trad", "Abbr"}
ADJECTIVE_EXCLUDED = NOUN_EXCLUDED | {"Apro", "Anum", "Subx"}

PREPOSITIONS = (
    "под", "над", "без", "про", "при",
    "на", "за", "по", "до", "от", "из",
    "с", "в", "к", "о", "у",
)

PARONYM_LIMIT = 2200
PARONYM_NOUN_LIMIT = 900
PREFIX_SPLIT_LIMIT = 2600
FALSE_ROOTS_LIMIT = 1400
HOMONYM_LIMIT = 1400

EXTRA_NOUN_LEMMAS = ("крупа", "вино", "подвал", "облако")

CURATED_PUNS = [
    ["Великие Луки", "Не такие уж и великие"],
    ["Крупный город", "Город круп"],
    ["Напасть на пасть", "Вот такая напасть"],
    ["Сутками", "С утками"],
    ["Дети спят", "Или спятили?"],
    ["Сидишь в телеге?", "Нет, батя лошадь продал"],
    ["Стрелял из лука", "Лук был недоволен"],
    ["Три класса", "Класс — это комната"],
    ["Косил косой косой", "Коса оказалась острой"],
    ["Мой кот — ветеринар", "Лечит только хвосты"],
    ["Замок закрыт", "А замок — нет"],
    ["Стою на стрёме", "Стрёма устала"],
    ["Пью чай с лимоном", "Лимон не против"],
    ["Телефон сел", "А я встал"],
    ["Купил пельмени", "Они не варятся в голове"],
    ["Учил язык", "Язык устал"],
    ["Взял себя в руки", "Потом отпустил"],
    ["Держу слово", "Оно тяжёлое"],
    ["Ветер в голове", "Голова проветрилась"],
    ["Сделал ноги", "Ноги обиделись"],
    ["Потерял голову", "Чем теперь думать?"],
    ["Всё в порядке", "Порядок устал"],
    ["Ничего не понимаю", "Привыкай"],
    ["Муха не пролетала", "Она в отпуске"],
    ["Слово не воробей", "Воробей поспорил"],
    ["Не рой другому яму", "Яма уже есть"],
    ["Пила упала", "И пила пила"],
    ["Труба зовёт", "Труба устала"],
    ["Идёт дождь", "А он куда идёт?"],
    ["Конь не валялся", "Он в отпуске"],
    ["Ёлки-палки", "Лесорубы плачут"],
    ["Сел в лужу", "Лужа не против"],
    ["Держи карман шире", "Карман порвался"],
    ["Не бей баклуши", "Баклуши не виноваты"],
    ["Втирать очки", "Очки запотели"],
    ["Как по маслу", "Масло кончилось"],
    ["Хоть кол на голове теши", "Кол не лезет"],
    ["От горшка два вершка", "Горшок маловат"],
    ["Съел собаку", "Собака недовольна"],
    ["На каждом шагу", "Шаги закончились"],
    ["Сбить с толку", "Толк убежал"],
    ["С глазу на глаз", "Один глаз нервничает"],
    ["Зарубить на носу", "Нос болит"],
    ["Совать нос", "Нос устал"],
    ["Язык без костей", "Кости обижены"],
    ["Кот в мешке", "Кот выбрался"],
    ["Тянуть кота за хвост", "Кот против"],
    ["Денег куры не клюют", "Куры сыты"],
    ["Когда рак свистнет", "Рак уже свистит"],
    ["Белая ворона", "Ворона красится"],
    ["Стреляный воробей", "Воробей золотой"],
    ["Дело в шляпе", "Шляпа не против"],
    ["Горизонт завален", "Горизонт не в курсе"],
    ["Отфутболить", "Мяч уже в офсайде"],
    ["Парадокс", "Пара доксов"],
    ["Топить за команду", "Команда не тонет"],
    ["Включить дурака", "Дурак уже включён"],
    ["Синий экран", "Экран синеет"],
    ["Безлимитный интернет", "Лимит не согласен"],
    ["Ключ к успеху", "Ключ потерян"],
    ["Точка зрения", "Зрение устало"],
    ["Поле чудес", "Поле не в курсе"],
    ["У страха глаза велики", "Страх стесняется"],
    ["Поднять тост", "Тост тяжёлый"],
    ["Наврал с три короба", "Короб зато полный"],
    ["Держаться в тени", "Тень недовольна"],
    ["Голова кругом", "Круг обиделся"],
    ["Сбить с пути", "Путь устал"],
    ["Плыть по течению", "Течение против"],
    ["Встать не с той ноги", "Нога не виновата"],
    ["Заварить кашу", "Каша готова"],
    ["Ломать голову", "Голова уцелела"],
    ["Вешать лапшу", "Лапша упала"],
    ["Филькина грамота", "Филька обиделся"],
    ["Заморить червячка", "Червячок бессмертен"],
    ["Тише едешь", "Дальше будешь"],
    ["Новгород", "Новый город"],
    ["Белгород", "Белый город"],
    ["Краснодар", "Красный дар"],
    ["Владивосток", "Владей востоком"],
]


def log(message: str) -> None:
    print(message, flush=True)


def valid_word(word: str, min_len: int = 1, max_len: int = 24) -> bool:
    return min_len <= len(word) <= max_len and WORD_RE.fullmatch(word) is not None


def main_norm(morph: pymorphy3.MorphAnalyzer, word: str, cache: dict) -> str:
    cached = cache.get(word)
    if cached is not None:
        return cached
    parsed = morph.parse(word)
    value = parsed[0].normal_form.lower() if parsed else word
    cache[word] = value
    return value


def parse_pos_set(morph: pymorphy3.MorphAnalyzer, word: str, cache: dict) -> set[str]:
    cached = cache.get(word)
    if cached is not None:
        return cached
    result = set()
    for parsed in morph.parse(word)[:4]:
        pos = parsed.tag.POS
        if pos == "NOUN":
            result.add("NOUN")
        elif pos == "ADJF":
            result.add("ADJF")
        elif pos in {"INFN", "VERB"}:
            result.add("VERB")
        elif pos == "ADVB":
            result.add("ADVB")
    cache[word] = result
    return result


def is_verb_true(parsed) -> bool:
    return parsed.tag.POS in {"INFN", "VERB"}


def noun_entry_from_parse(morph: pymorphy3.MorphAnalyzer, word: str):
    for parsed in morph.parse(word):
        if parsed.tag.POS != "NOUN":
            continue
        if parsed.tag.grammemes & NOUN_EXCLUDED:
            continue
        lemma = parsed.inflect({"nomn", "sing"})
        if lemma is None or lemma.word.lower() != word:
            continue
        gender = GENDER_CODE.get(lemma.tag.gender)
        if gender is None:
            continue
        forms = []
        for case in CASES:
            form = lemma.inflect({case, "sing"})
            if form is None:
                return None
            forms.append(form.word.lower())
        if forms[0] != word or any(not valid_word(form) for form in forms):
            return None
        return gender, forms
    return None


def adjective_forms_from_parse(morph: pymorphy3.MorphAnalyzer, word: str):
    for parsed in morph.parse(word):
        if parsed.tag.POS != "ADJF":
            continue
        if parsed.tag.grammemes & ADJECTIVE_EXCLUDED:
            continue
        base = parsed.inflect({"nomn", "sing", "masc"})
        if base is None:
            continue
        forms = []
        for case in CASES:
            form = base.inflect({case, "masc", "sing"})
            if form is None:
                return None
            forms.append(form.word.lower())
        if forms[0] != word or any(not valid_word(form) for form in forms):
            return None
        return "m", forms
    return None


def build_paronyms(grammar, morph):
    noun_by_lemma = {item[2][0]: [item[0], item[2]] for item in grammar.get("n", [])}
    adjective_by_lemma = {item[0][0]: ["m", item[0]] for item in grammar.get("a", [])}
    verb_infs = {item[0] for item in grammar.get("v", [])}
    adverbs = set(grammar.get("adv", []))

    words_raw = [
        line.strip().lower()
        for line in WORDS_IN.read_text(encoding="utf-8").splitlines()
        if line.strip()
    ]
    word_rank = {}
    for rank, word in enumerate(words_raw):
        if valid_word(word, 2, 24) and word not in word_rank:
            word_rank[word] = rank

    candidates: set[str] = set()
    for lemma in noun_by_lemma:
        if valid_word(lemma, 5, 16):
            candidates.add(lemma)
    for lemma in adjective_by_lemma:
        if valid_word(lemma, 5, 16):
            candidates.add(lemma)
    for lemma in verb_infs:
        if valid_word(lemma, 5, 16):
            candidates.add(lemma)
    for adverb in adverbs:
        if valid_word(adverb, 5, 16):
            candidates.add(adverb)

    norm_cache: dict[str, str] = {}
    pos_cache: dict[str, set[str]] = {}
    for word in words_raw:
        if len(word) < 5 or len(word) > 16 or not WORD_RE.fullmatch(word):
            continue
        if word in noun_by_lemma or word in adjective_by_lemma or word in verb_infs or word in adverbs:
            candidates.add(word)
            continue
        parsed = morph.parse(word)
        if not parsed:
            continue
        best = parsed[0]
        normalized = best.normal_form.lower()
        if (
            best.tag.POS in {"NOUN", "ADJF", "INFN", "VERB", "ADVB"}
            and valid_word(normalized, 5, 16)
        ):
            candidates.add(normalized)

    cand_set = sorted(candidates)
    log(f"Paronyms: candidate lemmas={len(cand_set)}")

    def lemma_rank(word: str) -> int:
        return min(word_rank.get(word, 100000), 100000)

    deletion_map: dict[str, list[str]] = defaultdict(list)
    wildcard_map: dict[str, list[str]] = defaultdict(list)
    for word in cand_set:
        for index in range(len(word)):
            deletion_map[word[:index] + word[index + 1:]].append(word)
            wildcard_map[word[:index] + "\u0000" + word[index + 1:]].append(word)

    pair_set: set[tuple[str, str]] = set()
    for variant, group in deletion_map.items():
        if variant in candidates:
            for word in group:
                if word == variant:
                    continue
                pair_set.add((variant, word) if variant < word else (word, variant))
    for group in wildcard_map.values():
        if len(group) < 2:
            continue
        for i in range(len(group)):
            for j in range(i + 1, len(group)):
                a, b = group[i], group[j]
                pair_set.add((a, b) if a < b else (b, a))

    def trivial_verb_pair(a: str, b: str) -> bool:
        pos_a = parse_pos_set(morph, a, pos_cache)
        pos_b = parse_pos_set(morph, b, pos_cache)
        if "VERB" not in pos_a or "VERB" not in pos_b:
            return False
        for suffix in ("ться", "ть"):
            if a.endswith(suffix) and b.endswith(suffix):
                sa = a[: -len(suffix)]
                sb = b[: -len(suffix)]
                if (
                    len(sa) == len(sb)
                    and len(sa) > 0
                    and sa[:-1] == sb[:-1]
                    and {sa[-1], sb[-1]} <= {"а", "и", "е", "я"}
                ):
                    return True
        verb_prefixes = (
            "обез", "пред", "пере", "воз", "вз", "низ", "под", "раз", "из",
            "до", "об", "от", "по", "на", "за", "про", "при", "с", "в", "у",
            "вы", "о", "вс",
        )
        for long_word, short_word in ((a, b), (b, a)):
            if not long_word.endswith(short_word):
                continue
            prefix = long_word[: len(long_word) - len(short_word)]
            if prefix and prefix in verb_prefixes and len(short_word) >= 4:
                return True
        return False

    def get_noun(word: str):
        if word in noun_by_lemma:
            return noun_by_lemma[word]
        return noun_entry_from_parse(morph, word)

    ranked_pairs = []
    for a, b in pair_set:
        if len(a) < 5 or len(b) < 5 or a == b:
            continue
        if abs(len(a) - len(b)) > 1:
            continue
        norm_a = main_norm(morph, a, norm_cache)
        norm_b = main_norm(morph, b, norm_cache)
        if norm_a == norm_b:
            continue
        if trivial_verb_pair(a, b):
            continue
        ranked_pairs.append((max(lemma_rank(a), lemma_rank(b)), a, b))
    ranked_pairs.sort(key=lambda item: (item[0], item[1], item[2]))
    log(f"Paronyms: valid pairs={len(ranked_pairs)}")

    entries = []
    noun_entries = 0
    plain_entries = 0
    for _rank, a, b in ranked_pairs:
        if len(entries) >= PARONYM_LIMIT:
            break
        noun_a = get_noun(a)
        noun_b = get_noun(b)
        if (
            noun_a is not None
            and noun_b is not None
            and noun_entries < PARONYM_NOUN_LIMIT
        ):
            entries.append([
                "n",
                noun_a[0], noun_a[1],
                noun_b[0], noun_b[1],
            ])
            noun_entries += 1
        else:
            entries.append(["w", a, b])
            plain_entries += 1
    log(f"Paronyms: entries={len(entries)} (nouns={noun_entries}, plain={plain_entries})")
    return entries


def build_prefix_split(grammar, morphology_words):
    form_to_norms: dict[str, set[str]] = defaultdict(set)

    def add_form(form: str, norm: str) -> None:
        form = form.lower()
        if valid_word(form, 2, 24):
            form_to_norms[form].add(norm)

    for item in grammar.get("n", []):
        lemma = item[2][0]
        for form in item[2]:
            add_form(form, lemma)
    for item in grammar.get("a", []):
        lemma = item[0][0]
        for gender_forms in item[:3]:
            for form in gender_forms:
                add_form(form, lemma)
    for item in grammar.get("v", []):
        lemma = item[0]
        values = [item[0], item[1]] + list(item[2])
        if item[3]:
            values.append(item[3])
        for form in values:
            if form:
                add_form(form, lemma)
    for adverb in grammar.get("adv", []):
        add_form(adverb, adverb)

    word_rank = {}
    for word, norm, rank in morphology_words:
        if valid_word(word, 2, 24):
            add_form(word, norm)
            if word not in word_rank or rank < word_rank[word]:
                word_rank[word] = rank

    results: dict[tuple[str, str, str], tuple[int, int, str, str, str]] = {}
    full_forms = sorted(form_to_norms.keys(), key=lambda form: (len(form), form))
    for full in full_forms:
        if len(full) < 5:
            continue
        full_norms = form_to_norms.get(full)
        if not full_norms:
            continue
        for prep in PREPOSITIONS:
            if not full.startswith(prep):
                continue
            rest = full[len(prep):]
            if len(rest) < 4 or rest not in form_to_norms:
                continue
            rest_norms = form_to_norms[rest]
            if not rest_norms:
                continue
            primary_full = sorted(full_norms)[0]
            primary_rest = sorted(rest_norms)[0]
            if primary_full == primary_rest:
                continue
            if full_norms & rest_norms and len(full_norms) == 1:
                continue
            key = (prep, primary_full, primary_rest)
            score = min(
                word_rank.get(full, 50000),
                word_rank.get(rest, 50000),
            ) + len(full) * 10 + (0 if len(rest) >= 5 else 20000)
            candidate = (score, len(full), full, prep, rest)
            previous = results.get(key)
            if previous is None or candidate < previous:
                results[key] = candidate
            break

    ordered = sorted(results.values(), key=lambda item: (item[0], item[1], item[2], item[3], item[4]))
    entries = [[full, prep, rest] for _score, _len, full, prep, rest in ordered[:PREFIX_SPLIT_LIMIT]]
    required = [["сутками", "с", "утками"], ["напасть", "на", "пасть"]]
    existing = {tuple(item) for item in entries}
    for item in required:
        if tuple(item) not in existing:
            entries.append(item)
    log(f"Prefix split: forms={len(form_to_norms)}, entries={len(entries)}")
    return entries


def build_false_roots(grammar, morphology_nouns, morphology_adjectives, word_rank):
    noun_by_lemma = {item[2][0]: [item[0], item[2]] for item in grammar.get("n", [])}
    adjective_by_lemma = {item[0][0]: ["m", item[0]] for item in grammar.get("a", [])}

    noun_lemmas = set(noun_by_lemma)
    for lemma in morphology_nouns:
        if valid_word(lemma, 4, 16):
            noun_lemmas.add(lemma)
    for extra in EXTRA_NOUN_LEMMAS:
        if not valid_word(extra, 4, 16):
            continue
        for parsed in MORPH.parse(extra):
            if parsed.tag.POS == "NOUN" and parsed.normal_form.lower() == extra:
                noun_lemmas.add(extra)
                break

    adjective_lemmas = set(adjective_by_lemma)
    for lemma in morphology_adjectives:
        if valid_word(lemma, 5, 16):
            adjective_lemmas.add(lemma)

    prefix_bucket: dict[str, list[str]] = defaultdict(list)
    for noun in sorted(noun_lemmas):
        if len(noun) >= 4:
            prefix_bucket[noun[:4]].append(noun)

    suffix_filter_re = re.compile(r"(ск|ическ|альн|ист|очн)")
    cognate_remainders = {
        "ск", "ическ", "альн", "ист", "очн",
        "ов", "ев", "ан", "ян", "енн", "онн", "лив", "чив",
    }
    adj_endings = ("ый", "ий", "ой", "ая", "яя", "ое", "ее", "ые", "ие")
    noun_endings = ("ами", "ями", "ого", "его", "ому", "ему", "ыми", "ими", "ах", "ях",
                    "ов", "ев", "ей", "ой", "ий", "ый", "ая", "яя", "ое", "ее", "ые", "ие",
                    "а", "я", "о", "е", "и", "ы", "у", "ю", "ь", "й")

    def strip_adj(word: str) -> str:
        for ending in adj_endings:
            if word.endswith(ending) and len(word) > len(ending) + 2:
                return word[: -len(ending)]
        return word

    def strip_noun(word: str) -> str:
        for ending in noun_endings:
            if word.endswith(ending) and len(word) > len(ending) + 2:
                return word[: -len(ending)]
        return word

    results = []
    seen = set()
    for adjective in sorted(adjective_lemmas):
        adj_stem = strip_adj(adjective)
        if suffix_filter_re.search(adj_stem):
            continue
        candidates: list[str] = []
        if len(adjective) >= 4:
            candidates.extend(prefix_bucket.get(adjective[:4], []))
        for start in range(len(adjective) - 3):
            for end in range(start + 4, len(adjective) + 1):
                piece = adjective[start:end]
                if piece in noun_lemmas and piece != adjective:
                    candidates.append(piece)
        if not candidates:
            continue
        for noun in sorted(set(candidates)):
            if noun == adjective:
                continue
            common = 0
            while common < min(len(adjective), len(noun)) and adjective[common] == noun[common]:
                common += 1
            if common < 4 and noun not in adjective:
                continue
            noun_stem = strip_noun(noun)
            if noun_stem and adj_stem == noun_stem:
                continue
            if noun and adj_stem.startswith(noun) and adj_stem[len(noun):] in cognate_remainders:
                continue
            if noun_stem and adj_stem.startswith(noun_stem) and adj_stem[len(noun_stem):] in cognate_remainders:
                continue
            if (adjective, noun) in seen:
                continue
            seen.add((adjective, noun))
            score = min(
                word_rank.get(adjective, 50000),
                word_rank.get(noun, 50000),
            )
            results.append((score, adjective, noun))

    results.sort(key=lambda item: (item[0], item[1], item[2]))
    entries = []
    per_adjective: dict[str, int] = defaultdict(int)
    for _score, adjective, noun in results:
        if len(entries) >= FALSE_ROOTS_LIMIT:
            break
        if per_adjective[adjective] >= 3:
            continue
        adj_entry = adjective_by_lemma.get(adjective)
        if adj_entry is None:
            adj_entry = adjective_forms_from_parse_cached(adjective)
        if adj_entry is None:
            continue
        per_adjective[adjective] += 1
        entries.append([adjective, adj_entry[0], adj_entry[1], noun])
    log(f"False roots: lemmas={len(adjective_lemmas)}, entries={len(entries)}")
    return entries


def adjective_forms_from_parse_cached(adjective: str):
    cached = ADJ_FORMS_CACHE.get(adjective)
    if cached is not None:
        return cached
    value = adjective_forms_from_parse(MORPH, adjective)
    ADJ_FORMS_CACHE[adjective] = value
    return value


def build_homonyms(grammar):
    n_forms: dict[str, set[str]] = defaultdict(set)
    adj_forms: dict[str, set[str]] = defaultdict(set)
    v_forms: dict[str, set[str]] = defaultdict(set)
    adv_forms: dict[str, set[str]] = defaultdict(set)

    for item in grammar.get("n", []):
        lemma = item[2][0]
        for form in item[2]:
            n_forms[form].add(lemma)
    for item in grammar.get("a", []):
        lemma = item[0][0]
        for gender_forms in item[:3]:
            for form in gender_forms:
                adj_forms[form].add(lemma)
        if isinstance(item[3], str) and item[3]:
            adj_forms[item[3]].add(lemma)
    for item in grammar.get("v", []):
        lemma = item[0]
        values = [item[0], item[1]] + list(item[2])
        if item[3]:
            values.append(item[3])
        for form in values:
            if form:
                v_forms[form].add(lemma)
    for adverb in grammar.get("adv", []):
        adv_forms[adverb].add(adverb)

    nv_words = sorted(set(n_forms) & set(v_forms))
    advn_words = sorted(set(adv_forms) & set(n_forms))
    an_words = sorted(set(adj_forms) & set(n_forms))

    entries = []
    seen = set()
    seen_words = set()

    def add(kind: str, word: str, norm_a: str, norm_b: str) -> None:
        if word in seen_words or len(word) < 3:
            return
        key = (kind, word, norm_a, norm_b)
        if key in seen:
            return
        seen.add(key)
        seen_words.add(word)
        entries.append([kind, word, norm_a, norm_b])

    for word in sorted(nv_words, key=lambda item: (len(item), item)):
        if len(entries) >= HOMONYM_LIMIT:
            break
        norm_n = sorted(n_forms[word])[0]
        norm_v = sorted(v_forms[word])[0]
        add("nv", word, norm_n, norm_v)

    for word in sorted(an_words, key=lambda item: (len(item), item)):
        if len(entries) >= HOMONYM_LIMIT:
            break
        norm_adj = sorted(adj_forms[word])[0]
        norm_n = sorted(n_forms[word])[0]
        if norm_adj == norm_n:
            continue
        if norm_adj.startswith(norm_n) or norm_n.startswith(norm_adj):
            continue
        add("an", word, norm_adj, norm_n)

    for word in sorted(advn_words, key=lambda item: (len(item), item)):
        if len(entries) >= HOMONYM_LIMIT:
            break
        norm_adv = sorted(adv_forms[word])[0]
        norm_n = sorted(n_forms[word])[0]
        if norm_adv == norm_n:
            continue
        add("advn", word, norm_adv, norm_n)

    log(
        f"Homonyms: raw n+v={len(nv_words)}, adv+n={len(advn_words)}, "
        f"a+n={len(an_words)}, entries={len(entries)}"
    )
    return entries


def build_curated():
    result = []
    seen = set()
    for pair in CURATED_PUNS:
        if not isinstance(pair, list) or len(pair) != 2:
            continue
        top = str(pair[0]).strip()
        bottom = str(pair[1]).strip()
        if not top or not bottom:
            continue
        if top.endswith(".") and not top.endswith(".."):
            top = top[:-1].rstrip()
        if bottom.endswith(".") and not bottom.endswith(".."):
            bottom = bottom[:-1].rstrip()
        if len(top) + len(bottom) + 1 > 120:
            raise RuntimeError(f"Curated pun is too long: {top} / {bottom}")
        key = (top, bottom)
        if key in seen:
            continue
        seen.add(key)
        result.append([top, bottom])
    if not 50 <= len(result) <= 80:
        raise RuntimeError(f"Curated pun count out of range: {len(result)}")
    log(f"Curated: entries={len(result)}")
    return result


MORPH = pymorphy3.MorphAnalyzer()
ADJ_FORMS_CACHE = {}


def collect_morphology(morph, grammar):
    words_raw = [
        line.strip().lower()
        for line in WORDS_IN.read_text(encoding="utf-8").splitlines()
        if line.strip()
    ]
    morphology_words = []
    morphology_nouns = set()
    morphology_adjectives = set()
    adj_rank: dict[str, int] = {}

    for rank, word in enumerate(words_raw):
        if not valid_word(word, 2, 24):
            continue
        parsed = morph.parse(word)
        if not parsed:
            continue
        best = parsed[0]
        normalized = best.normal_form.lower()
        if not valid_word(normalized, 2, 24):
            continue
        morphology_words.append((word, normalized, rank))
        pos = best.tag.POS
        if pos in {"NOUN", "ADJF", "INFN", "VERB", "ADVB"}:
            for lexeme_form in best.lexeme:
                form_word = lexeme_form.word.lower()
                if form_word != word and valid_word(form_word, 2, 24):
                    morphology_words.append((form_word, normalized, rank))
        if pos == "NOUN" and valid_word(normalized, 4, 16):
            morphology_nouns.add(normalized)
        if pos == "ADJF" and valid_word(normalized, 5, 16):
            morphology_adjectives.add(normalized)
            if normalized not in adj_rank:
                adj_rank[normalized] = rank

    for item in grammar.get("a", []):
        lemma = item[0][0]
        if valid_word(lemma, 5, 16):
            morphology_adjectives.add(lemma)
            if lemma not in adj_rank:
                adj_rank[lemma] = 50000
    return morphology_words, morphology_nouns, morphology_adjectives, adj_rank


def main() -> int:
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")

    grammar = json.loads(GRAMMAR_IN.read_text(encoding="utf-8"))
    morph = MORPH
    morphology_words, morphology_nouns, morphology_adjectives, adj_rank = collect_morphology(morph, grammar)

    paronyms = build_paronyms(grammar, morph)
    prefix_split = build_prefix_split(grammar, morphology_words)
    false_roots = build_false_roots(grammar, morphology_nouns, morphology_adjectives, adj_rank)
    homonyms = build_homonyms(grammar)
    curated = build_curated()

    payload = {
        "paronyms": paronyms,
        "prefix_split": prefix_split,
        "false_roots": false_roots,
        "homonyms": homonyms,
        "curated": curated,
    }
    text = json.dumps(payload, ensure_ascii=False, separators=(",", ":")) + "\n"
    PUNS_OUT.write_text(text, encoding="utf-8", newline="\n")
    puns_size = PUNS_OUT.stat().st_size

    section_sizes = {}
    for key, value in payload.items():
        section_sizes[key] = len(
            json.dumps(value, ensure_ascii=False, separators=(",", ":"))
        )
    log(
        "puns_dict.json sections: "
        + ", ".join(f"{key}={count} ({section_sizes[key]} B)" for key, count in (
            ("paronyms", len(paronyms)),
            ("prefix_split", len(prefix_split)),
            ("false_roots", len(false_roots)),
            ("homonyms", len(homonyms)),
            ("curated", len(curated)),
        ))
    )
    log(f"www/puns_dict.json: {puns_size} bytes ({puns_size / 1024:.1f} KiB)")
    www_size = sum(path.stat().st_size for path in WWW.rglob("*") if path.is_file())
    log(f"www/ total: {www_size} bytes ({www_size / (1024 * 1024):.2f} MiB)")

    if puns_size > MAX_PUNS_BYTES:
        log(f"ERROR: puns_dict.json exceeds {MAX_PUNS_BYTES} bytes")
        return 1
    if www_size >= MAX_WWW_BYTES:
        log("ERROR: www/ exceeds 20 MiB")
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
