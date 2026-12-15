#!/usr/bin/env python3
"""Build compact Russian dictionaries for the Babylon meme generator.

Outputs:
  www/tatoeba_phrases.txt  - 100 000 deterministic Russian sentences with
                             randomized names and no trailing full stops
  www/grammar_dict.json    - nouns, adjectives, adverbs, verbs and a names
                             section with inflected forms

The Tatoeba source is read in place and is never copied into the repository.
Its path can be passed as the first CLI argument or via TATOEBA_TSV. When it
is not given, the script looks for rus_sentences.tsv in the user's
Downloads/Telegram Desktop folder.
"""

from __future__ import annotations

import hashlib
import json
import os
import random
import re
import sys
from pathlib import Path

import pymorphy3


ROOT = Path(__file__).resolve().parent.parent
WWW = ROOT / "www"
TATOEBA_ENV = "TATOEBA_TSV"
DEFAULT_TATOEBA = Path.home() / "Downloads" / "Telegram Desktop" / "rus_sentences.tsv"
WORDS_SOURCE = WWW / "10000-russian-words-cyrillic-only.txt"
PHRASES_OUT = WWW / "tatoeba_phrases.txt"
GRAMMAR_OUT = WWW / "grammar_dict.json"

PHRASE_LIMIT = 100_000
PHRASE_MIN_LEN = 14
PHRASE_MAX_LEN = 44
PHRASE_SELECT_MIN_LEN = 25
PHRASE_SELECT_MIN_WORDS = 4
PHRASE_SEED = 20_241_213

NAME_MALE_LIMIT = 50
NAME_FEMALE_LIMIT = 50
CITY_LIMIT = 25

NOUN_LIMIT = 2_500
ADJECTIVE_LIMIT = 800
ADVERB_LIMIT = 250
VERB_LIMIT = 700
VERB_TRAN_LIMIT = 350
VERB_INTR_LIMIT = 350

CASES = ("nomn", "gent", "datv", "accs", "ablt", "loct")
GENDERS = ("masc", "femn", "neut")
GENDER_CODE = {"masc": "m", "femn": "f", "neut": "n"}
ANIMACY_CODE = {"anim": "anim", "inan": "inan"}

WORD_RE = re.compile(r"^[а-яё]+$")
SENTENCE_RE = re.compile(r"^[А-Яа-яЁё ,.!?:;-]+$")
SENTENCE_WORD_RE = re.compile(r"[А-Яа-яЁё]+")
SPACE_RE = re.compile(r"\s+")

MALE_NAMES = (
    "Олег", "Артём", "Глеб", "Кирилл", "Ваня", "Гоша", "Карл", "Боб",
    "Марк", "Джек", "Гарри", "Пит", "Сэм", "Тони", "Фрэнк", "Ганс",
    "Пьер", "Луи", "Хуан", "Диего", "Рафаэль", "Лео", "Оливер", "Джеймс",
    "Генри", "Александр", "Алексей", "Андрей", "Антон", "Борис", "Вадим",
    "Василий", "Виктор", "Владимир", "Геннадий", "Георгий", "Григорий",
    "Даниил", "Денис", "Дмитрий", "Евгений", "Егор", "Захар", "Игорь",
    "Илья", "Константин", "Лев", "Леонид", "Максим", "Матвей", "Михаил",
    "Никита", "Николай", "Павел", "Пётр", "Роман", "Руслан", "Сергей",
    "Степан", "Тимофей", "Фёдор", "Юрий", "Ярослав", "Богдан", "Тимур",
    "Артур", "Эрик", "Эдвард", "Феликс", "Оскар",
)

FEMALE_NAMES = (
    "Эмили", "Николь", "Мишель", "Дженнифер", "Грейс", "Изабель",
    "Вика", "Настя", "Даша", "Маша", "Света", "Лиза", "Алиса", "Ева",
    "Эмма", "Хлоя", "Анна", "Алина", "Алла", "Анастасия", "Валентина",
    "Вера", "Вероника", "Виктория", "Галина", "Дарья", "Диана", "Евгения",
    "Екатерина", "Елена", "Елизавета", "Жанна", "Зоя", "Инна", "Ирина",
    "Карина", "Кира", "Кристина", "Лариса", "Лидия", "Любовь", "Людмила",
    "Маргарита", "Марина", "Мария", "Милана", "Надежда", "Наталья", "Нина",
    "Оксана", "Ольга", "Полина", "София", "Таисия", "Тамара", "Татьяна",
    "Ульяна", "Юлия", "Яна", "Сара", "Агата", "Аделина",
    "Ариадна", "Белла", "Василиса", "Диляра", "Есения", "Злата", "Ия",
    "Камила", "Лейла", "Мелания", "Мирра", "Нелли", "Оливия", "Регина",
    "Роза", "Снежана", "Стефания", "Фаина", "Эльвира",
)

CITY_NAMES = (
    "Лондон", "Париж", "Берлин", "Рим", "Мадрид", "Каир", "Пекин",
    "Дубай", "Сидней", "Стамбул", "Амстердам", "Лиссабон", "Мюнхен",
    "Гамбург", "Дрезден", "Цюрих", "Стокгольм", "Будапешт", "Милан",
    "Неаполь", "Брюссель", "Копенгаген", "Дублин", "Эдинбург",
    "Ливерпуль", "Манчестер", "Бирмингем", "Вена", "Прага", "Москва",
    "Барселона", "Варшава", "Женева", "Венеция", "Флоренция", "Токио",
    "Осло", "Торонто", "Чикаго", "Хельсинки",
)

# Tatoeba's educational cast. These tokens are replaced with a random name
# (or city) instead of being dropped from the corpus.
TEMPLATE_MALE_LEMMAS = (
    "том", "джон", "билл", "питер", "майк", "пол", "джордж", "рон",
    "стив", "джим",
)
TEMPLATE_FEMALE_LEMMAS = (
    "мэри", "джейн", "сьюзен", "элис", "люси", "линда", "карен", "эми",
)
TEMPLATE_CITY_LEMMAS = ("бостон",)

NOUN_EXCLUDED = {"Name", "Surn", "Patr", "Geox", "Orgn", "Trad", "Abbr"}
ADJECTIVE_EXCLUDED = NOUN_EXCLUDED | {"Apro", "Anum", "Subx"}
ADVERB_EXCLUDED = {"Ques", "Approx"}

PREPOSITION_CASES = {
    "у": {"gent"},
    "от": {"gent"},
    "до": {"gent"},
    "без": {"gent"},
    "для": {"gent"},
    "из": {"gent"},
    "около": {"gent"},
    "возле": {"gent"},
    "после": {"gent"},
    "ради": {"gent"},
    "среди": {"gent"},
    "против": {"gent"},
    "мимо": {"gent"},
    "кроме": {"gent"},
    "вместо": {"gent"},
    "к": {"datv"},
    "ко": {"datv"},
    "по": {"datv", "loct"},
    "благодаря": {"datv"},
    "согласно": {"datv"},
    "вопреки": {"datv"},
    "про": {"accs"},
    "через": {"accs"},
    "сквозь": {"accs"},
    "над": {"ablt"},
    "перед": {"ablt"},
    "между": {"ablt"},
    "о": {"loct"},
    "об": {"loct"},
    "обо": {"loct"},
    "при": {"loct"},
}

CASE_FALLBACK_ORDER = ("nomn", "accs", "gent", "datv", "ablt", "loct")


def log(message: str) -> None:
    print(message, flush=True)


def resolve_tatoeba_source() -> Path:
    if len(sys.argv) > 1:
        return Path(sys.argv[1]).expanduser()
    env_path = os.environ.get(TATOEBA_ENV, "").strip()
    if env_path:
        return Path(env_path).expanduser()
    if DEFAULT_TATOEBA.exists():
        return DEFAULT_TATOEBA
    raise SystemExit(
        "Tatoeba source path is not specified and the default file was not found:\n"
        f"  {DEFAULT_TATOEBA}\n"
        "Pass it as the first argument or set the TATOEBA_TSV environment variable.\n"
        "Example: python scripts/build_dicts.py /path/to/rus_sentences.tsv"
    )


def iter_tatoeba(path: Path):
    if not path.exists():
        raise FileNotFoundError(f"Tatoeba source not found: {path}")

    with path.open("r", encoding="utf-8", errors="replace") as handle:
        for line in handle:
            raw = line.rstrip("\r\n")
            if not raw:
                continue

            columns = raw.split("\t")
            if len(columns) >= 3:
                if columns[1].strip().lower() != "rus":
                    continue
                text = "\t".join(columns[2:])
            elif len(columns) == 2:
                text = columns[1]
            else:
                continue

            text = (
                text.replace("\ufeff", "")
                .replace("\u00a0", " ")
                .replace("\u200b", "")
                .replace("…", "...")
            )
            text = SPACE_RE.sub(" ", text).strip()
            yield text


def capitalize_form(word: str) -> str:
    value = word.strip()
    if not value:
        return value
    return value[0].upper() + value[1:]


def root_key(word: str) -> str:
    clean = re.sub(r"[^а-яё]", "", word.lower())
    if not clean:
        return ""
    return clean[:3] if len(clean) >= 4 else clean


def inflect_named(word: str, morph: pymorphy3.MorphAnalyzer, gender: str) -> list[str] | None:
    want = "masc" if gender == "m" else "femn"
    candidates = [
        parsed
        for parsed in morph.parse(word)
        if parsed.tag.POS == "NOUN" and parsed.tag.gender == want
    ]
    candidates.sort(key=lambda parsed: (0 if "Name" in parsed.tag.grammemes else 1, -parsed.score))
    for parsed in candidates:
        lemma = parsed.inflect({"nomn", "sing"})
        if lemma is None:
            continue
        forms: list[str] = []
        for case in CASES:
            form = lemma.inflect({case, "sing"})
            if form is None:
                break
            forms.append(form.word.lower())
        if len(forms) != len(CASES):
            continue
        if forms[0] != word.lower():
            continue
        if not valid_forms(forms):
            continue
        return forms
    return None


def inflect_plain(word: str, morph: pymorphy3.MorphAnalyzer) -> list[str] | None:
    candidates = [parsed for parsed in morph.parse(word) if parsed.tag.POS == "NOUN"]
    candidates.sort(key=lambda parsed: -parsed.score)
    for parsed in candidates:
        lemma = parsed.inflect({"nomn", "sing"})
        if lemma is None:
            continue
        forms: list[str] = []
        for case in CASES:
            form = lemma.inflect({case, "sing"})
            if form is None:
                break
            forms.append(form.word.lower())
        if len(forms) != len(CASES):
            continue
        if forms[0] != word.lower():
            continue
        if not valid_forms(forms):
            continue
        return forms
    return None


def build_names(morph: pymorphy3.MorphAnalyzer) -> tuple[list[list], dict[str, list[dict]]]:
    section: list[list] = []
    pools: dict[str, list[dict]] = {"m": [], "f": []}
    for gender, source, limit in (
        ("m", MALE_NAMES, NAME_MALE_LIMIT),
        ("f", FEMALE_NAMES, NAME_FEMALE_LIMIT),
    ):
        collected = 0
        for name in source:
            if collected >= limit:
                break
            forms = inflect_named(name, morph, gender)
            if forms is None:
                continue
            forms = [capitalize_form(form) for form in forms]
            section.append([gender, "anim", forms, root_key(forms[0])])
            pools[gender].append({
                "forms": forms,
                "indeclinable": len({form.lower() for form in forms}) == 1,
            })
            collected += 1
        if collected < limit:
            raise RuntimeError(f"Only {collected} {gender} names collected")
    return section, pools


def build_city_pool(morph: pymorphy3.MorphAnalyzer) -> list[dict]:
    pool: list[dict] = []
    for name in CITY_NAMES:
        if len(pool) >= CITY_LIMIT:
            break
        forms = inflect_plain(name, morph)
        if forms is None:
            continue
        forms = [capitalize_form(form) for form in forms]
        pool.append({
            "forms": forms,
            "indeclinable": len({form.lower() for form in forms}) == 1,
        })
    if len(pool) < CITY_LIMIT:
        raise RuntimeError(f"Only {len(pool)} cities collected")
    return pool


def build_template_forms(morph: pymorphy3.MorphAnalyzer) -> dict[str, dict]:
    mapping: dict[str, dict] = {}
    groups = (
        ("m", TEMPLATE_MALE_LEMMAS, "m"),
        ("f", TEMPLATE_FEMALE_LEMMAS, "f"),
        ("city", TEMPLATE_CITY_LEMMAS, None),
    )
    for category, lemmas, gender in groups:
        for lemma in lemmas:
            word = lemma.capitalize()
            forms = inflect_named(word, morph, gender) if gender else inflect_plain(word, morph)
            if forms is None:
                continue
            indeclinable = len({form.lower() for form in forms}) == 1
            for index, form in enumerate(forms):
                entry = mapping.setdefault(form, {
                    "category": category,
                    "lemma": lemma,
                    "cases": set(),
                    "indeclinable": indeclinable,
                })
                entry["cases"].add(CASES[index])
    return mapping


def resolve_case(candidate_cases: set[str], prev_word: str, next_word: str, is_first: bool) -> str:
    if len(candidate_cases) == 1:
        return next(iter(candidate_cases))

    prev = prev_word.lower()
    next_lower = next_word.lower()

    allowed = PREPOSITION_CASES.get(prev)
    if allowed:
        matched = candidate_cases & allowed
        if len(matched) == 1:
            return next(iter(matched))
        if matched:
            if prev in {"в", "на"}:
                for case in ("loct", "accs"):
                    if case in matched:
                        return case
            if prev in {"с", "со"}:
                for case in ("ablt", "gent"):
                    if case in matched:
                        return case
            if prev in {"за", "под"}:
                for case in ("ablt", "accs"):
                    if case in matched:
                        return case
            return min(matched, key=CASE_FALLBACK_ORDER.index)

    if prev in {"в", "на"}:
        for case in ("loct", "accs"):
            if case in candidate_cases:
                return case
    if prev in {"с", "со"}:
        for case in ("ablt", "gent"):
            if case in candidate_cases:
                return case
    if prev in {"за", "под"}:
        for case in ("ablt", "accs"):
            if case in candidate_cases:
                return case

    if next_lower in {
        "нравится", "нравятся", "нравился", "нравилась", "хочется",
        "кажется", "нужно", "можно", "следует", "придётся", "стоит",
    } and "datv" in candidate_cases:
        return "datv"

    if is_first and "nomn" in candidate_cases:
        return "nomn"

    if next_lower.endswith((
        "ет", "ит", "ют", "ят", "ал", "ял", "ил", "ул", "ёл",
        "ла", "ло", "ли", "лся", "лась", "лось", "лись",
    )) and "nomn" in candidate_cases:
        return "nomn"

    if prev.endswith((
        "л", "ла", "ло", "ли", "ю", "у", "ешь", "ишь", "ем", "им",
        "ете", "ите", "ет", "ит", "ют", "ят",
    )) and "accs" in candidate_cases:
        return "accs"

    for case in CASE_FALLBACK_ORDER:
        if case in candidate_cases:
            return case
    return next(iter(candidate_cases))


def choose_replacement(pool: list[dict], rng: random.Random, indeclinable: bool) -> dict:
    matching = [item for item in pool if bool(item["indeclinable"]) == indeclinable]
    source = matching if matching else pool
    return source[rng.randrange(0, len(source))]


def replace_template_names(
    text: str,
    rng: random.Random,
    template_map: dict[str, dict],
    name_pools: dict[str, list[dict]],
    city_pool: list[dict],
) -> tuple[str, bool]:
    tokens = list(SENTENCE_WORD_RE.finditer(text))
    if not tokens:
        return text, False

    pieces: list[str] = []
    last_end = 0
    chosen: dict[str, dict] = {}
    changed = False

    for index, match in enumerate(tokens):
        token = match.group(0)
        if not token or not token[0].isupper():
            continue
        entry = template_map.get(token.lower())
        if entry is None:
            continue

        prev_word = tokens[index - 1].group(0) if index > 0 else ""
        next_word = tokens[index + 1].group(0) if index + 1 < len(tokens) else ""
        case = resolve_case(entry["cases"], prev_word, next_word, index == 0)

        key = entry["lemma"]
        if key not in chosen:
            if entry["category"] == "city":
                pool = city_pool
            else:
                pool = name_pools[entry["category"]]
            chosen[key] = choose_replacement(pool, rng, bool(entry["indeclinable"]))
        forms = chosen[key]["forms"]
        replacement = forms[CASES.index(case)]

        pieces.append(text[last_end:match.start()])
        pieces.append(replacement)
        last_end = match.end()
        changed = True

    if not changed:
        return text, False
    pieces.append(text[last_end:])
    return "".join(pieces), True


def make_phrase_rng(text: str) -> random.Random:
    digest = hashlib.blake2b(text.encode("utf-8"), digest_size=8).digest()
    return random.Random(PHRASE_SEED ^ int.from_bytes(digest, "little"))


def strip_trailing_period(text: str) -> str:
    value = text.rstrip()
    if value.endswith(".") and not value.endswith(".."):
        value = value[:-1].rstrip()
    return value


def build_phrases(
    source: Path,
    morph: pymorphy3.MorphAnalyzer,
    name_pools: dict[str, list[dict]],
    city_pool: list[dict],
) -> tuple[int, int, list[str]]:
    template_map = build_template_forms(morph)
    template_re = re.compile(
        r"(?<![А-Яа-яЁё])(?:"
        + "|".join(re.escape(form[:1].upper() + form[1:]) for form in sorted(template_map))
        + r")(?![А-Яа-яЁё])"
    ) if template_map else None

    rng = random.Random(PHRASE_SEED)
    seen: set[str] = set()
    reservoir: list[str] = []
    eligible = 0
    valid = 0
    replaced = 0

    for raw_text in iter_tatoeba(source):
        if not raw_text:
            continue
        text = strip_trailing_period(raw_text)
        if template_re is not None and template_re.search(text):
            text, changed = replace_template_names(
                text, make_phrase_rng(raw_text), template_map, name_pools, city_pool
            )
            if changed:
                replaced += 1
                text = strip_trailing_period(text)
        if not (PHRASE_MIN_LEN <= len(text) <= PHRASE_MAX_LEN):
            continue
        if not SENTENCE_RE.fullmatch(text):
            continue
        words = SENTENCE_WORD_RE.findall(text)
        if len(words) < 2:
            continue

        valid += 1
        if text in seen:
            continue
        seen.add(text)

        # Prefer longer, more substantial phrases so the bundled file stays
        # close to the target size while still respecting the 14..44 range.
        if len(text) < PHRASE_SELECT_MIN_LEN:
            continue
        if len(words) < PHRASE_SELECT_MIN_WORDS:
            continue

        eligible += 1
        if len(reservoir) < PHRASE_LIMIT:
            reservoir.append(text)
        else:
            index = rng.randrange(eligible)
            if index < PHRASE_LIMIT:
                reservoir[index] = text

    if len(reservoir) < PHRASE_LIMIT:
        raise RuntimeError(
            f"Only {len(reservoir)} eligible phrases found, need {PHRASE_LIMIT}"
        )

    phrases = sorted(reservoir)
    with PHRASES_OUT.open("w", encoding="utf-8", newline="\n") as handle:
        for phrase in phrases:
            handle.write(phrase + "\n")

    if template_re is not None:
        leftover = sum(len(template_re.findall(phrase)) for phrase in phrases)
        if leftover:
            raise RuntimeError(f"Template names remained in output: {leftover}")

    examples = [phrases[0], phrases[len(phrases) // 2], phrases[-1]]
    log(
        "Tatoeba: valid={}, eligible={}, names_replaced={}, written={}".format(
            valid, eligible, replaced, len(phrases)
        )
    )
    return len(phrases), PHRASES_OUT.stat().st_size, examples



def valid_forms(forms: list[str]) -> bool:
    return bool(forms) and all(
        isinstance(form, str)
        and form
        and len(form) <= 24
        and WORD_RE.fullmatch(form) is not None
        for form in forms
    )


def try_noun(word: str, morph: pymorphy3.MorphAnalyzer) -> list | None:
    for parsed in morph.parse(word):
        if parsed.tag.POS != "NOUN":
            continue
        if parsed.tag.grammemes & NOUN_EXCLUDED:
            continue
        lemma = parsed.inflect({"nomn", "sing"})
        if lemma is None:
            continue
        if lemma.tag.grammemes & NOUN_EXCLUDED:
            continue
        gender = lemma.tag.gender
        if gender not in GENDER_CODE:
            continue
        animacy = "anim" if "anim" in lemma.tag.grammemes else "inan"
        forms: list[str] = []
        for case in CASES:
            form = lemma.inflect({case, "sing"})
            if form is None:
                break
            forms.append(form.word.lower())
        if len(forms) != len(CASES) or not valid_forms(forms):
            continue
        return [GENDER_CODE[gender], ANIMACY_CODE[animacy], forms]
    return None


def try_adjective(word: str, morph: pymorphy3.MorphAnalyzer) -> list | None:
    for parsed in morph.parse(word):
        if parsed.tag.POS != "ADJF":
            continue
        if parsed.tag.grammemes & ADJECTIVE_EXCLUDED:
            continue
        base = parsed.inflect({"nomn", "sing", "masc"})
        if base is None or "masc" not in base.tag.grammemes:
            continue
        by_gender: list[list[str]] = []
        ok = True
        for gender in GENDERS:
            forms: list[str] = []
            for case in CASES:
                grammemes = {case, gender, "sing"}
                if gender == "masc" and case == "accs":
                    grammemes.add("inan")
                form = base.inflect(grammemes)
                if form is None:
                    ok = False
                    break
                forms.append(form.word.lower())
            if not ok:
                break
            if not valid_forms(forms):
                ok = False
                break
            by_gender.append(forms)
        if not ok:
            continue
        masculine_animate_accs = base.inflect({"accs", "masc", "sing", "anim"})
        if masculine_animate_accs is None:
            continue
        animate_form = masculine_animate_accs.word.lower()
        if not valid_forms([animate_form]):
            continue
        by_gender.append(animate_form)
        return by_gender
    return None


def try_adverb(word: str, morph: pymorphy3.MorphAnalyzer) -> str | None:
    for parsed in morph.parse(word):
        if parsed.tag.POS != "ADVB":
            continue
        if parsed.tag.grammemes & ADVERB_EXCLUDED:
            continue
        form = parsed.normal_form.lower()
        if valid_forms([form]):
            return form
    return None


def try_verb(word: str, morph: pymorphy3.MorphAnalyzer) -> list | None:
    for parsed in morph.parse(word):
        if parsed.tag.POS not in {"INFN", "VERB"}:
            continue
        tags = parsed.tag.grammemes
        if "tran" in tags:
            management = "tran"
        elif "intr" in tags:
            management = "intr"
        else:
            continue
        infinitive = parsed.normal_form.lower()
        if not valid_forms([infinitive]) or not (3 <= len(infinitive) <= 14):
            continue

        base = None
        for candidate in morph.parse(infinitive):
            if candidate.tag.POS not in {"INFN", "VERB"}:
                continue
            if candidate.normal_form.lower() != infinitive:
                continue
            candidate_tags = candidate.tag.grammemes
            if management == "tran" and "tran" in candidate_tags:
                base = candidate
                break
            if management == "intr" and "intr" in candidate_tags:
                base = candidate
                break
        if base is None:
            continue

        present = base.inflect({"VERB", "3per", "sing"})
        if present is None:
            continue
        present_tags = present.tag.grammemes
        if "3per" not in present_tags or "sing" not in present_tags:
            continue

        past: list[str] = []
        past_ok = True
        for gender in GENDERS:
            form = base.inflect({"VERB", "past", gender, "sing"})
            if form is None or gender not in form.tag.grammemes:
                past_ok = False
                break
            past.append(form.word.lower())
        if not past_ok or not valid_forms(past):
            continue

        imperative = base.inflect({"VERB", "impr", "sing"})
        imperative_word = None
        if imperative is not None and "impr" in imperative.tag.grammemes:
            candidate = imperative.word.lower()
            if valid_forms([candidate]):
                imperative_word = candidate

        forms = [infinitive, present.word.lower(), past, imperative_word, management]
        if not valid_forms(forms[:2] + past):
            continue
        return forms
    return None


def build_grammar(
    morph: pymorphy3.MorphAnalyzer,
    names_section: list[list],
) -> tuple[dict, int]:
    words = WORDS_SOURCE.read_text(encoding="utf-8").splitlines()

    nouns: list[list] = []
    adjectives: list[list] = []
    adverbs: list[str] = []
    verbs_tran: list[list] = []
    verbs_intr: list[list] = []
    seen_nouns: set[str] = set()
    seen_adjectives: set[str] = set()
    seen_adverbs: set[str] = set()
    seen_verbs: set[str] = set()

    for raw_word in words:
        word = raw_word.strip().lower()
        if len(word) < 3 or len(word) > 14:
            continue
        if not WORD_RE.fullmatch(word):
            continue

        if len(nouns) < NOUN_LIMIT:
            noun = try_noun(word, morph)
            if noun is not None:
                key = noun[2][0]
                if key not in seen_nouns:
                    seen_nouns.add(key)
                    nouns.append(noun)

        if len(adjectives) < ADJECTIVE_LIMIT:
            adjective = try_adjective(word, morph)
            if adjective is not None:
                key = adjective[0][0]
                if key not in seen_adjectives:
                    seen_adjectives.add(key)
                    adjectives.append(adjective)

        if len(adverbs) < ADVERB_LIMIT:
            adverb = try_adverb(word, morph)
            if adverb is not None and adverb not in seen_adverbs:
                seen_adverbs.add(adverb)
                adverbs.append(adverb)

        verb_quota_open = (
            len(verbs_tran) < VERB_TRAN_LIMIT or len(verbs_intr) < VERB_INTR_LIMIT
        )
        if verb_quota_open:
            verb = try_verb(word, morph)
            if verb is not None:
                key = verb[0]
                if key not in seen_verbs:
                    if verb[4] == "tran" and len(verbs_tran) < VERB_TRAN_LIMIT:
                        seen_verbs.add(key)
                        verbs_tran.append(verb)
                    elif verb[4] == "intr" and len(verbs_intr) < VERB_INTR_LIMIT:
                        seen_verbs.add(key)
                        verbs_intr.append(verb)

        if (
            len(nouns) >= NOUN_LIMIT
            and len(adjectives) >= ADJECTIVE_LIMIT
            and len(adverbs) >= ADVERB_LIMIT
            and len(verbs_tran) >= VERB_TRAN_LIMIT
            and len(verbs_intr) >= VERB_INTR_LIMIT
        ):
            break

    if len(nouns) < NOUN_LIMIT:
        raise RuntimeError(f"Only {len(nouns)} nouns collected")
    if len(adjectives) < ADJECTIVE_LIMIT:
        raise RuntimeError(f"Only {len(adjectives)} adjectives collected")
    if len(adverbs) < ADVERB_LIMIT:
        raise RuntimeError(f"Only {len(adverbs)} adverbs collected")
    if len(verbs_tran) + len(verbs_intr) < VERB_LIMIT:
        raise RuntimeError(
            f"Only {len(verbs_tran) + len(verbs_intr)} verbs collected"
        )
    if len(verbs_tran) < VERB_TRAN_LIMIT or len(verbs_intr) < VERB_INTR_LIMIT:
        raise RuntimeError(
            f"Verb split is unbalanced: tran={len(verbs_tran)}, intr={len(verbs_intr)}"
        )

    nouns.sort(key=lambda item: item[2][0])
    adjectives.sort(key=lambda item: item[0][0])
    adverbs.sort()
    verbs = sorted(verbs_tran + verbs_intr, key=lambda item: item[0])

    payload = {"n": nouns, "a": adjectives, "adv": adverbs, "v": verbs, "names": names_section}
    text = json.dumps(payload, ensure_ascii=False, separators=(",", ":"))
    GRAMMAR_OUT.write_text(text + "\n", encoding="utf-8", newline="\n")

    log(
        "Grammar: nouns={}, adjectives={}, adverbs={}, verbs={} (tran={}, intr={}), names={}".format(
            len(nouns),
            len(adjectives),
            len(adverbs),
            len(verbs),
            len(verbs_tran),
            len(verbs_intr),
            len(names_section),
        )
    )
    return payload, GRAMMAR_OUT.stat().st_size


def main() -> int:
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")

    morph = pymorphy3.MorphAnalyzer()
    names_section, name_pools = build_names(morph)
    city_pool = build_city_pool(morph)
    source = resolve_tatoeba_source()
    phrase_count, phrase_size, examples = build_phrases(source, morph, name_pools, city_pool)
    payload, grammar_size = build_grammar(morph, names_section)

    www_size = sum(path.stat().st_size for path in WWW.rglob("*") if path.is_file())
    log(f"www/tatoeba_phrases.txt: {phrase_count} lines, {phrase_size} bytes")
    log(f"www/grammar_dict.json: {grammar_size} bytes, names={len(payload.get('names', []))}")
    log(f"www/ total: {www_size} bytes ({www_size / (1024 * 1024):.2f} MiB)")
    for example in examples:
        log(f"example: {example}")
    if phrase_count != PHRASE_LIMIT:
        log(f"ERROR: expected {PHRASE_LIMIT} phrases, got {phrase_count}")
        return 1
    if grammar_size > 900 * 1024:
        log("ERROR: grammar_dict.json exceeds 900 KiB")
        return 1
    if www_size >= 20 * 1024 * 1024:
        log("ERROR: www/ exceeds 20 MiB")
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
