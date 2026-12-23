"""Regras do clipping (as mesmas da página): lidas de docs/regras.json."""
import json
import os
import re
import unicodedata

RAIZ = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
with open(os.path.join(RAIZ, "docs", "regras.json"), encoding="utf-8") as _f:
    R = json.load(_f)


def norm(s):
    s = "".join(c for c in unicodedata.normalize("NFD", s) if unicodedata.category(c) != "Mn").lower()
    return re.sub(r"\s+", " ", s)


TERMOS = [norm(t) for t in R["termos_padrao"]]
NORMAS = set(R["normas"])
VERBAS = re.compile(R["verbas"])
TEMAS = re.compile(R["temas_normas"])
EXCLUIR = re.compile(R["excluir_normas"])
CONTEXTO = re.compile(R["contexto_verbas"])
EXCLUIR_SEMPRE = re.compile(R["excluir_sempre"])


def classificar(a, termos=TERMOS):
    """None = fora; "termo" = bate nos termos; "norma" = legislação estadual; "verba" = verba + menção à PC."""
    alvo = norm(" ".join(a["cam"]) + " " + a["tit"] + " " + a.get("txt", ""))
    e_norma = bool(a["cam"]) and a["cam"][-1] in NORMAS
    if any(t in alvo for t in termos):
        return "norma" if e_norma else "termo"
    if e_norma:
        cabeca = norm(a["tit"] + " " + a.get("txt", "")[:350])
        if a.get("ia_pc") is not None:  # a IA já leu a norma e decidiu se vale para a PC
            return "norma" if a["ia_pc"] and not EXCLUIR_SEMPRE.search(cabeca) else None
        if not EXCLUIR.search(cabeca) and (TEMAS.search(alvo) or (VERBAS.search(alvo) and CONTEXTO.search(alvo))):
            return "norma"
        return None
    if VERBAS.search(alvo) and CONTEXTO.search(alvo):
        return "verba"
    return None
