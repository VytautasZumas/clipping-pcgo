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


class ForaDoAr(Exception):
    pass


def get(url):
    for t in range(4):
        try:
            r = requests.get(url, headers=UA, timeout=(15, 60))
            r.raise_for_status()
            return r
        except (requests.ConnectionError, requests.Timeout):
            if t >= 2:
                raise ForaDoAr(url)  # site do Diário fora do ar: não adianta insistir agora
            time.sleep(10 * (t + 1))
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


def texto_seguro(mid, ed_id):
    """Um ato que falha não derruba a coleta inteira."""
    try:
        return texto(mid, ed_id)
    except Exception as e:
        print(f"  texto do ato {mid} não baixou: {str(e)[:120]}")
        return None


def assinatura(data, eds=None):
    """Edições + ids do sumário: muda quando sai suplemento OU quando o sumário ganha atos."""
    eds = edicoes(data) if eds is None else eds
    return [[e["id"], sorted(m["id"] for m in sumario(e["id"]))] for e in eds]


def coletar(data):
    eds = edicoes(data)
    if not eds:
        return None
    atos = []
    for ed in eds:
        mats = sumario(ed["id"])
        with ThreadPoolExecutor(max_workers=6) as ex:
            txts = list(ex.map(lambda m: texto_seguro(m["id"], ed["id"]), mats))
        for m, t in zip(mats, txts):
            ato = {**m, "ed": ed["id"], "sup": ed["suplemento"], "txt": t or ""}
            if t is None:
                ato["falhou"] = 1  # texto não baixou: a próxima rodada tenta de novo
            atos.append(ato)
    if not atos:
        return None  # sumário vazio (edição ainda sendo montada): tenta na próxima rodada
    return {"data": data.isoformat(), "numero": eds[0]["numero"],
            "edicoes": [{"id": e["id"], "suplemento": e["suplemento"], "paginas": e.get("paginas")} for e in eds],
            "atos": atos}


def atualizar_indice():
    datas = sorted((f[:10] for f in os.listdir(DADOS) if re.match(r"\d{4}-\d{2}-\d{2}\.json$", f)), reverse=True)
    limite = (dt.datetime.now(dt.timezone(dt.timedelta(hours=-3))).date() - dt.timedelta(days=MANTER_DIAS)).isoformat()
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
    erros = []
    for d in datas:
        try:
            coletar_dia(d)
        except ForaDoAr:
            print(d, "o site do Diário Oficial não respondeu; tenta de novo na próxima rodada")
            erros.append(f"{d}: site do Diário Oficial fora do ar")
            break  # não insiste nos outros dias: a próxima rodada (15 min) tenta de novo
        except Exception as e:  # um dia com problema não impede os outros nem o registro da rodada
            print(d, "ERRO:", str(e)[:300])
            erros.append(f"{d}: {str(e)[:200]}")
    atualizar_indice()
    # registra o horário desta rodada (mostrado na página como "Última coleta")
    agora = dt.datetime.now(dt.timezone(dt.timedelta(hours=-3))).isoformat(timespec="minutes")
    caminho = os.path.join(DADOS, "status.json")
    try:
        st = json.load(open(caminho, encoding="utf-8"))
    except Exception:
        st = {}
    st.update({"ultima_coleta": agora, "erros_coleta": erros})
    with open(caminho, "w", encoding="utf-8") as f:
        json.dump(st, f, ensure_ascii=False)
    for e in erros:  # aviso no GitHub, sem marcar a rodada como falha (evita e-mail a cada 15 min)
        print(f"::warning::{e}")


def coletar_dia(d):
    destino = os.path.join(DADOS, d.isoformat() + ".json")
    velho = None
    if os.path.exists(destino):
        with open(destino, encoding="utf-8") as f:
            velho = json.load(f)
        eds = edicoes(d)
        falhas = any(a.get("falhou") for a in velho["atos"])
        if len(eds) == len(velho["edicoes"]) and not falhas:
            # mesma quantidade de edições: confere se o sumário ganhou atos depois da 1ª coleta
            ids_velhos = sorted(str(a["id"]) for a in velho["atos"])
            ids_novos = sorted(str(i) for _, ids in assinatura(d, eds) for i in ids)
            if ids_velhos == ids_novos:
                print(d, "já coletado")
                return
            print(d, "sumário mudou, coletando de novo")
        else:
            print(d, "texto com falha antes, coletando de novo" if falhas else "saiu suplemento, coletando de novo")
    res = coletar(d)
    if not res:
        print(d, "sem edição publicada (ainda)")
        return
    if velho:  # guarda resumos e destaque já feitos pela IA (não paga de novo nem perde)
        antigos = {str(a["id"]): a for a in velho["atos"]}
        for a in res["atos"]:
            v = antigos.get(str(a["id"]))
            if v and v.get("resumo") and v.get("txt") == a["txt"]:
                a["resumo"] = v["resumo"]
        for k in ("destaque", "destaque_n"):
            if k in velho:
                res[k] = velho[k]
    tmp = destino + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(res, f, ensure_ascii=False, separators=(",", ":"))
    os.replace(tmp, destino)
    falhas = sum(1 for a in res["atos"] if a.get("falhou"))
    print(d, f"edição {res['numero']}: {len(res['atos'])} atos" + (f" ({falhas} sem texto, nova tentativa na próxima rodada)" if falhas else ""))

if __name__ == "__main__":
    main(sys.argv[1:])
