#!/usr/bin/env python3
"""
Robô do clipping: baixa TODOS os atos de uma edição do Diário Oficial de Goiás
e grava em docs/dados/AAAA-MM-DD.json. A página (docs/index.html) filtra pelos termos.

Uso:  python robo/coletar.py              -> hoje (horário de Brasília)
      python robo/coletar.py 2026-12-11   -> data específica
      python robo/coletar.py 2026-12-07 2026-12-11 -> intervalo
"""
import datetime as dt
import json
import os
import re
import sys
import time
from concurrent.futures import ThreadPoolExecutor

import requests
from bs4 import BeautifulSoup

BASE = "https://diariooficial.abc.go.gov.br"
UA = {"User-Agent": "Mozilla/5.0 (clipping-pcgo)"}
RAIZ = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DADOS = os.path.join(RAIZ, "docs", "dados")
MANTER_DIAS = 60  # apaga dados mais antigos que isso, para o repositório não crescer


def get(url):
    for t in range(4):
        try:
            r = requests.get(url, headers=UA, timeout=60)
            r.raise_for_status()
            return r
        except requests.RequestException:
            if t == 3:
                raise
            time.sleep(5 * (t + 1))


def edicoes(data):
    j = get(f"{BASE}/apifront/portal/edicoes/edicoes_from_data/{data.isoformat()}.json").json()
    return [] if j.get("erro") else sorted(j.get("itens") or [], key=lambda e: e["suplemento"])


def sumario(ed_id):
    soup = BeautifulSoup(get(f"{BASE}/portal/visualizacoes/view_html_diario/{ed_id}").text, "html.parser")
    out = []
    for a in soup.select("a.linkMateria"):
        cam = [li.find("span", class_="folder", recursive=False) for li in a.find_parents("li")]
        cam = [s.get_text(" ", strip=True) for s in cam if s][::-1]
        out.append({"id": a.get("identificador"), "pag": a.get("pagina") or "",
                    "tit": re.sub(r"\s+", " ", a.get_text(" ", strip=True)), "cam": cam})
    return out


def texto(mid, ed_id):
    soup = BeautifulSoup(get(f"{BASE}/apifront/portal/edicoes/publicacoes_ver_conteudo/{mid}/{ed_id}").content, "html.parser")
    for t in soup(["style", "script"]):
        t.decompose()
    linhas = [re.sub(r"[ \t\xa0]+", " ", l).strip() for l in soup.get_text("\n").split("\n")]
    return "\n".join(l for l in linhas if l)


def coletar(data):
    eds = edicoes(data)
    if not eds:
        return None
    atos = []
    for ed in eds:
        mats = sumario(ed["id"])
        with ThreadPoolExecutor(max_workers=6) as ex:
            txts = list(ex.map(lambda m: texto(m["id"], ed["id"]), mats))
        for m, t in zip(mats, txts):
            atos.append({**m, "ed": ed["id"], "sup": ed["suplemento"], "txt": t})
    return {"data": data.isoformat(), "numero": eds[0]["numero"],
            "edicoes": [{"id": e["id"], "suplemento": e["suplemento"], "paginas": e.get("paginas")} for e in eds],
            "atos": atos}


def atualizar_indice():
    datas = sorted((f[:10] for f in os.listdir(DADOS) if re.match(r"\d{4}-\d{2}-\d{2}\.json$", f)), reverse=True)
    limite = (dt.date.today() - dt.timedelta(days=MANTER_DIAS)).isoformat()
    for d in [d for d in datas if d < limite]:
        os.remove(os.path.join(DADOS, d + ".json"))
    datas = [d for d in datas if d >= limite]
    with open(os.path.join(DADOS, "indice.json"), "w", encoding="utf-8") as f:
        json.dump({"datas": datas}, f)


def main(argv):
    hoje = dt.datetime.now(dt.timezone(dt.timedelta(hours=-3))).date()
    if not argv:
        # confere também os 3 dias anteriores: suplementos às vezes saem tarde da noite
        datas = [hoje - dt.timedelta(days=i) for i in range(3, -1, -1)]
    elif len(argv) == 1:
        datas = [dt.date.fromisoformat(argv[0])]
    else:
        a, b = map(dt.date.fromisoformat, argv[:2])
        datas = [a + dt.timedelta(days=i) for i in range((b - a).days + 1)]
    os.makedirs(DADOS, exist_ok=True)
    for d in datas:
        destino = os.path.join(DADOS, d.isoformat() + ".json")
        if os.path.exists(destino):
            antes = len(json.load(open(destino, encoding="utf-8"))["edicoes"])
            if len(edicoes(d)) == antes:
                print(d, "já coletado")
                continue
            print(d, "saiu suplemento, coletando de novo")
        res = coletar(d)
        if not res:
            print(d, "sem edição publicada (ainda)")
            continue
        with open(destino, "w", encoding="utf-8") as f:
            json.dump(res, f, ensure_ascii=False, separators=(",", ":"))
        print(d, f"edição {res['numero']}: {len(res['atos'])} atos")
    atualizar_indice()
    # registra o horário desta rodada (mostrado na página como "Última coleta")
    agora = dt.datetime.now(dt.timezone(dt.timedelta(hours=-3))).isoformat(timespec="minutes")
    with open(os.path.join(DADOS, "status.json"), "w", encoding="utf-8") as f:
        json.dump({"ultima_coleta": agora}, f)


if __name__ == "__main__":
    main(sys.argv[1:])
