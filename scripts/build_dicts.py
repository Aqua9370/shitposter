#!/usr/bin/env python3
"""Build compact Russian dictionaries for the Babylon meme generator.

Outputs:
  www/tatoeba_phrases.txt  - 25 000 deterministic, filtered Russian sentences
  www/grammar_dict.json    - nouns, adjectives, adverbs and verbs with inflected forms

The Tatoeba source is read in place and is never copied into the repository.
Pass its path as the first CLI argument (or via TATOEBA_TSV); the path is not
hard-coded here.
"""

from __future__ import annotations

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

PHRASE_LIMIT = 25_000
PHRASE_MIN_LEN = 14
PHRASE_MAX_LEN = 44
PHRASE_SELECT_MIN_LEN = 25
PHRASE_SELECT_MIN_WORDS = 4
PHRASE_SEED = 20_241_213
SPAM_LIMIT = 15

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
SPAM_RE = re.compile(
    r"\b(?:том|тома|тому|томом|томе|мэри|джон|джона|джону|бостон|бостоне|бостона|билл|билла)\b",
    re.IGNORECASE,
)

NOUN_EXCLUDED = {"Name", "Surn", "Patr", "Geox", "Orgn", "Trad", "Abbr"}
ADJECTIVE_EXCLUDED = NOUN_EXCLUDED | {"Apro", "Anum", "Subx"}
ADVERB_EXCLUDED = {"Ques", "Approx"}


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
    spam_skipped = 0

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

        # Keep the educational Tatoeba cast (Tom/Mary/Boston and friends)
        # out of the bundled corpus entirely; the file-level cap is 15.
        if SPAM_RE.search(text):
            spam_skipped += 1
            continue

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

    spam_hits = sum(len(SPAM_RE.findall(phrase)) for phrase in phrases)
    if spam_hits > SPAM_LIMIT:
        raise RuntimeError(f"Spam phrases remained in output: {spam_hits}")

    log(
        "Tatoeba: valid={}, eligible={}, spam_skipped={}, spam_hits={}, written={}".format(
            valid, eligible, spam_skipped, spam_hits, len(phrases)
        )
    )
    return len(phrases), PHRASES_OUT.stat().st_size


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


def build_grammar() -> tuple[dict, int]:
    morph = pymorphy3.MorphAnalyzer()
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

    payload = {"n": nouns, "a": adjectives, "adv": adverbs, "v": verbs}
    text = json.dumps(payload, ensure_ascii=False, separators=(",", ":"))
    GRAMMAR_OUT.write_text(text + "\n", encoding="utf-8", newline="\n")

    log(
        "Grammar: nouns={}, adjectives={}, adverbs={}, verbs={} (tran={}, intr={})".format(
            len(nouns),
            len(adjectives),
            len(adverbs),
            len(verbs),
            len(verbs_tran),
            len(verbs_intr),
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
    if phrase_count != PHRASE_LIMIT:
        log(f"ERROR: expected {PHRASE_LIMIT} phrases, got {phrase_count}")
        return 1
    if grammar_size > 900 * 1024:
        log("ERROR: grammar_dict.json exceeds 900 KiB")
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
