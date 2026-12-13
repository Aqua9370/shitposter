#!/usr/bin/env python3
"""Build compact Russian dictionaries for the Babylon meme generator.

Outputs:
  www/tatoeba_phrases.txt  - 20 000 deterministic, filtered Russian sentences
  www/grammar_dict.json    - nouns, adjectives and verbs with inflected forms

The Tatoeba source is read in place and is never copied into the repository.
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
WORDS_SOURCE = WWW / "10000-russian-words-cyrillic-only.txt"
PHRASES_OUT = WWW / "tatoeba_phrases.txt"
GRAMMAR_OUT = WWW / "grammar_dict.json"

PHRASE_LIMIT = 20_000
PHRASE_MIN_LEN = 14
PHRASE_MAX_LEN = 44
PHRASE_SELECT_MIN_LEN = 25
PHRASE_SELECT_MIN_WORDS = 4
PHRASE_SEED = 20_241_213

NOUN_LIMIT = 1_400
ADJECTIVE_LIMIT = 450
VERB_LIMIT = 350

CASES = ("nomn", "gent", "datv", "accs", "ablt", "loct")
GENDERS = ("masc", "femn", "neut")
GENDER_CODE = {"masc": "m", "femn": "f", "neut": "n"}

WORD_RE = re.compile(r"^[а-яё]+$")
SENTENCE_RE = re.compile(r"^[А-Яа-яЁё ,.!?:-]+$")
SENTENCE_WORD_RE = re.compile(r"[А-Яа-яЁё]+")
SPACE_RE = re.compile(r"\s+")


def log(message: str) -> None:
    print(message, flush=True)


def resolve_tatoeba_source() -> Path:
    if len(sys.argv) > 1:
        return Path(sys.argv[1]).expanduser()
    env_path = os.environ.get(TATOEBA_ENV, "").strip()
    if env_path:
        return Path(env_path).expanduser()
    raise SystemExit(
        "Tatoeba source path is not specified.\n"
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


def build_phrases(source: Path) -> tuple[int, int]:
    rng = random.Random(PHRASE_SEED)
    seen: set[str] = set()
    reservoir: list[str] = []
    eligible = 0
    valid = 0

    for text in iter_tatoeba(source):
        if not (PHRASE_MIN_LEN <= len(text) <= PHRASE_MAX_LEN):
            continue
        if not SENTENCE_RE.fullmatch(text):
            continue
        if len(SENTENCE_WORD_RE.findall(text)) < 2:
            continue

        valid += 1
        if text in seen:
            continue
        seen.add(text)

        # Prefer longer, more substantial phrases so the bundled file stays
        # close to the target size while still respecting the 14..44 range.
        if len(text) < PHRASE_SELECT_MIN_LEN:
            continue
        if len(SENTENCE_WORD_RE.findall(text)) < PHRASE_SELECT_MIN_WORDS:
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

    log(f"Tatoeba: valid={valid}, eligible={eligible}, written={len(phrases)}")
    return len(phrases), PHRASES_OUT.stat().st_size


def build_grammar() -> tuple[dict, int]:
    morph = pymorphy3.MorphAnalyzer()
    words = WORDS_SOURCE.read_text(encoding="utf-8").splitlines()

    nouns: list[list] = []
    adjectives: list[list] = []
    verbs: list[list] = []
    seen_nouns: set[str] = set()
    seen_adjectives: set[str] = set()
    seen_verbs: set[str] = set()

    for raw_word in words:
        word = raw_word.strip().lower()
        if len(word) < 3 or len(word) > 12:
            continue
        if not WORD_RE.fullmatch(word):
            continue

        parsed = morph.parse(word)[0]
        pos = parsed.tag.POS
        tags = parsed.tag.grammemes

        if pos == "NOUN" and len(nouns) < NOUN_LIMIT:
            if tags & {"Name", "Surn", "Patr", "Geox", "Orgn", "Trad", "Abbr"}:
                continue
            lemma = parsed.inflect({"nomn", "sing"})
            if lemma is None:
                continue
            gender = lemma.tag.gender
            if gender not in GENDER_CODE:
                continue
            animacy = "a" if "anim" in lemma.tag.grammemes else "i"
            forms = []
            for case in CASES:
                form = lemma.inflect({case, "sing"})
                if form is None:
                    break
                forms.append(form.word.lower())
            if len(forms) != len(CASES):
                continue
            key = forms[0]
            if key in seen_nouns:
                continue
            seen_nouns.add(key)
            nouns.append([GENDER_CODE[gender], animacy, forms])

        elif pos == "ADJF" and len(adjectives) < ADJECTIVE_LIMIT:
            if tags & {"Apro", "Anum", "Subx", "Name", "Surn", "Patr", "Geox", "Orgn", "Abbr"}:
                continue
            lemma = parsed.inflect({"nomn", "sing", "masc"})
            if lemma is None:
                continue
            by_gender = []
            ok = True
            for gender in GENDERS:
                forms = []
                for case in CASES:
                    grammemes = {case, gender, "sing"}
                    if gender == "masc" and case == "accs":
                        grammemes.add("inan")
                    form = lemma.inflect(grammemes)
                    if form is None:
                        ok = False
                        break
                    forms.append(form.word.lower())
                if not ok:
                    break
                by_gender.append(forms)
            if not ok:
                continue
            masculine_animate_accs = lemma.inflect({"accs", "masc", "sing", "anim"})
            if masculine_animate_accs is None:
                continue
            by_gender.append(masculine_animate_accs.word.lower())
            key = by_gender[0][0]
            if key in seen_adjectives:
                continue
            seen_adjectives.add(key)
            adjectives.append(by_gender)

        elif pos in {"VERB", "INFN"} and len(verbs) < VERB_LIMIT:
            if "tran" not in tags:
                continue
            infinitive = parsed.normal_form
            if not WORD_RE.fullmatch(infinitive) or not (3 <= len(infinitive) <= 12):
                continue
            if infinitive in seen_verbs:
                continue
            form3 = parsed.inflect({"VERB", "3per", "sing"})
            if form3 is None:
                base = morph.parse(infinitive)[0]
                form3 = base.inflect({"VERB", "3per", "sing"})
            if form3 is None:
                continue
            form_tags = form3.tag.grammemes
            if "3per" not in form_tags or "sing" not in form_tags:
                continue
            seen_verbs.add(infinitive)
            verbs.append([infinitive, form3.word.lower()])

        if (
            len(nouns) >= NOUN_LIMIT
            and len(adjectives) >= ADJECTIVE_LIMIT
            and len(verbs) >= VERB_LIMIT
        ):
            break

    if len(nouns) < 1_200:
        raise RuntimeError(f"Only {len(nouns)} nouns collected")
    if len(adjectives) < 400:
        raise RuntimeError(f"Only {len(adjectives)} adjectives collected")
    if len(verbs) < 300:
        raise RuntimeError(f"Only {len(verbs)} verbs collected")

    payload = {"n": nouns, "a": adjectives, "v": verbs}
    text = json.dumps(payload, ensure_ascii=False, separators=(",", ":"))
    GRAMMAR_OUT.write_text(text + "\n", encoding="utf-8", newline="\n")

    log(
        "Grammar: nouns={}, adjectives={}, verbs={}".format(
            len(nouns), len(adjectives), len(verbs)
        )
    )
    return payload, GRAMMAR_OUT.stat().st_size


def main() -> int:
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")

    source = resolve_tatoeba_source()
    phrase_count, phrase_size = build_phrases(source)
    payload, grammar_size = build_grammar()

    log(f"www/tatoeba_phrases.txt: {phrase_count} lines, {phrase_size} bytes")
    log(f"www/grammar_dict.json: {grammar_size} bytes")
    if grammar_size > 600 * 1024:
        log("WARNING: grammar_dict.json exceeds 600 KiB")
        return 1
    if not (1_200_000 <= phrase_size <= 1_500_000):
        log("WARNING: tatoeba_phrases.txt is outside the 1.2-1.5 MB target")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
