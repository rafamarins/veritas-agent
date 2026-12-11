"""Tokenize English, translated guide terms and Han bigrams for search."""

import re
import unicodedata

_STOP_WORDS = """
a an the at or our of to in for by it is my us i me was am are and have has those can
could would should how when why which what that this with about from home house property
buying buyer tell please said ask asked does do did know take there also other checks check
any important next specific confirm really need having only mentioned says might kind type
la se da de um uma o ao minha na em e y del por para una como los las que dos das meu casa sobre
"""
_STOP = set(_STOP_WORDS.split())

_SYNONYMS = {
    word: canonical
    for canonical, words in {
        "council": "conselho",
        "insurance": "seguro coverage insure cover",
        "lawyer": "lawyers advogado abogado solicitor",
        "auction": "leilao subasta",
        "inspection": "vistoria inspecao inspeccion inspector inspections",
        "report": "relatorio",
        "viewing": "visita visitar",
        "garage": "garagem garaje",
        "deposit": "deposito",
        "roof": "telhado",
        "consent": "permisos consents",
        "approval": "approvals",
        "alteration": "alterations conversion",
        "record": "records",
        "agent": "agents",
        "leak": "leaky",
    }.items()
    for word in words.split()
}
_SUBSTITUTIONS = (
    (r"open (?:home|house)|home visit", "viewing"),
    (
        r"\b(property fil(?:e|es)|council (?:records?|files?))\b",
        r"\g<0> councilrecord consent plans",
    ),
    (r"\b(converted|conversion|conversions|alterations)\b", r"\g<0> alteration consent"),
    (r"\b(flooding|floods)\b", "flood"),
    (r"where (?:should i|do i|to) start|first steps", "journey"),
    (r"signed off|sign.off", "signoff consent completion"),
    ("code compliance certificate", "code compliance certificate ccc"),
    ("land information memorandum", "land information memorandum lim"),
)
_HAN = re.compile(r"[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\U00020000-\U000323af]+")


def terms(value: str) -> tuple[str, ...]:
    plain = "".join(
        c
        for c in unicodedata.normalize("NFD", value.lower())
        if not unicodedata.category(c).startswith("M")
    )
    for pattern, replacement in _SUBSTITUTIONS:
        plain = re.sub(pattern, replacement, plain)
    tokens = re.findall(r"[a-z0-9]+", plain)
    for run in _HAN.findall(plain):
        tokens.extend(run[i : i + 2] for i in range(len(run) - 1))
    return tuple(
        dict.fromkeys(_SYNONYMS.get(t, t) for t in tokens if len(t) > 1 and t not in _STOP)
    )
