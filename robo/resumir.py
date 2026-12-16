#!/usr/bin/env python3
"""
Gera um resumo curto (1 frase) de cada ato ligado à Polícia Civil usando o Gemini.
O resumo é gravado no próprio JSON do dia (campo "resumo") e aparece na página e no PDF.

Precisa da variável GEMINI_API_KEY (segredo do repositório). Sem ela, não faz nada.
Modelo: variável GEMINI_MODEL (padrão: gemini-flash-lite-latest).

Uso: python robo/resumir.py            -> todos os dias que ainda têm atos sem resumo
     python robo/resumir.py 2026-12-11 -> só esse dia
"""
import json
import os
import re
import sys
import time
import unicodedata

import requests

RAIZ = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DADOS = os.path.join(RAIZ, "docs", "dados")
CHAVE = os.environ.get("GEMINI_API_KEY", "").strip()
MODELO = os.environ.get("GEMINI_MODEL", "").strip() or "gemini-flash-lite-latest"
LOTE = 12          # atos por chamada
MAX_CHARS = 5000   # texto de cada ato enviado ao modelo

# Mesmos termos padrão da página (docs/app.js). Só os atos que batem aqui são resumidos.
TERMOS = ["Polícia Civil", "PCGO", "PC/GO", "Delegacia-Geral", "Delegacia Geral", "DGPC",
          "Delegado de Polícia", "Delegada de Polícia", "Delegados de Polícia",
          "Agente de Polícia", "Agentes de Polícia", "Escrivão de Polícia", "Escrivães de Polícia",
          "Papiloscopista", "Polícia Judiciária"]

INSTRUCAO = (
    "Você recebe atos publicados no Diário Oficial do Estado de Goiás. Para CADA ato, escreva um resumo "
    "em português, em UMA frase objetiva de no máximo 220 caracteres, dizendo o que o ato faz e quem é "
    "afetado (nome e cargo, quando houver; se forem muitas pessoas, diga quantas). Use só o que está no texto; "
    "não invente nem opine. Responda apenas com JSON no formato {\"<id>\": \"<resumo>\", ...}."
)


def norm(s):
    return "".join(c for c in unicodedata.normalize("NFD", s) if unicodedata.category(c) != "Mn").lower()


TN = [norm(t) for t in TERMOS]


def relevante(a):
    alvo = norm(" ".join(a["cam"]) + " " + a["tit"] + " " + re.sub(r"\s+", " ", a.get("txt", "")))
    return any(t in alvo for t in TN)


INSTRUCAO_DESTAQUE = (
    "Você recebe os resumos dos atos do Diário Oficial de Goiás de um dia, todos ligados à Polícia Civil. "
    "Escreva o DESTAQUE DO DIA: uma ou duas frases curtas (máximo 240 caracteres) começando com 'Hoje:', "
    "agrupando e contando os atos por tipo (ex.: aposentadorias, nomeações, portarias da DGPC). "
    "Use só o que está nos resumos. Responda apenas com JSON: {\"destaque\": \"...\"}."
)


def gemini(instrucao, texto):
    corpo = {
        "systemInstruction": {"parts": [{"text": instrucao}]},
        "contents": [{"role": "user", "parts": [{"text": texto}]}],
        "generationConfig": {"temperature": 0.1, "responseMimeType": "application/json"},
    }
    url = f"https://generativelanguage.googleapis.com/v1beta/models/{MODELO}:generateContent"
    for tentativa in range(5):
        r = requests.post(url, json=corpo, headers={"x-goog-api-key": CHAVE}, timeout=120)
        if r.status_code in (429, 500, 503):
            time.sleep(20 * (tentativa + 1))
            continue
        r.raise_for_status()
        texto = r.json()["candidates"][0]["content"]["parts"][0]["text"]
        try:
            return json.loads(texto)
        except json.JSONDecodeError:
            m = re.search(r"[\[{].*[\]}]", texto, re.S)
            if m:
                return json.loads(m.group(0))
            print("  resposta não-JSON do Gemini:", texto[:300])
            return {}
    r.raise_for_status()


def normalizar(res):
    """Aceita as várias formas que o modelo às vezes devolve e retorna {id: resumo}."""
    saida = {}
    if isinstance(res, dict) and len(res) == 1 and not re.search(r"\d", next(iter(res))) \
            and isinstance(next(iter(res.values())), (list, dict)):
        res = next(iter(res.values()))  # ex.: {"resumos": [...]} ou {"atos": {...}}
    itens = res.items() if isinstance(res, dict) else []
    if isinstance(res, list):
        for o in res:
            if isinstance(o, dict):
                ident = o.get("id") or o.get("ato") or o.get("ID")
                txt = o.get("resumo") or o.get("summary") or o.get("texto")
                if ident is not None and isinstance(txt, str):
                    saida[re.sub(r"\D", "", str(ident))] = txt
        return saida
    for k, v in itens:
        if isinstance(v, dict):
            v = v.get("resumo") or v.get("summary") or ""
        if isinstance(v, str):
            saida[re.sub(r"\D", "", str(k))] = v
    return saida


def chamar(lote):
    partes = [f"### ATO id={a['id']}\nÓrgão: {' > '.join(a['cam'])}\n{a['txt'][:MAX_CHARS]}" for a in lote]
    bruto = gemini(INSTRUCAO, "\n\n".join(partes))
    res = normalizar(bruto)
    if not any(str(a["id"]) in res for a in lote):
        print("  Gemini respondeu sem os ids esperados:", json.dumps(bruto, ensure_ascii=False)[:300])
    return res


def resumir_dia(caminho):
    dia = json.load(open(caminho, encoding="utf-8"))
    pend = [a for a in dia["atos"] if "resumo" not in a and relevante(a)]
    if not pend:
        return 0
    feitos = 0
    for i in range(0, len(pend), LOTE):
        lote = pend[i:i + LOTE]
        try:
            res = chamar(lote)
        except Exception as e:  # não derruba o robô por causa do resumo
            print("  falha no Gemini:", str(e)[:300])
            break
        faltam = []
        for a in lote:
            s = res.get(str(a["id"]))
            if isinstance(s, str) and s.strip():
                a["resumo"] = re.sub(r"\s+", " ", s).strip()[:300]
                feitos += 1
            else:
                faltam.append(a)
        for a in faltam:  # tenta de novo, um a um
            time.sleep(4)
            try:
                s = chamar([a]).get(str(a["id"]))
            except Exception as e:
                print("  falha no Gemini (individual):", str(e)[:200])
                continue
            if isinstance(s, str) and s.strip():
                a["resumo"] = re.sub(r"\s+", " ", s).strip()[:300]
                feitos += 1
        if faltam:
            print(f"  {len(faltam)} ato(s) precisaram de nova tentativa")
        time.sleep(4)  # respeita o limite por minuto do nível gratuito
    with open(caminho, "w", encoding="utf-8") as f:
        json.dump(dia, f, ensure_ascii=False, separators=(",", ":"))
    return feitos


def destacar_dia(caminho):
    dia = json.load(open(caminho, encoding="utf-8"))
    resumos = [a["resumo"] for a in dia["atos"] if a.get("resumo")]
    if not resumos or dia.get("destaque_n") == len(resumos):
        return False
    try:
        d = gemini(INSTRUCAO_DESTAQUE, "\n".join(f"- {r}" for r in resumos)).get("destaque", "")
    except Exception as e:
        print("  falha no destaque:", str(e)[:200])
        return False
    if not d.strip():
        return False
    dia["destaque"], dia["destaque_n"] = re.sub(r"\s+", " ", d).strip()[:320], len(resumos)
    with open(caminho, "w", encoding="utf-8") as f:
        json.dump(dia, f, ensure_ascii=False, separators=(",", ":"))
    return True


def main(argv):
    if not CHAVE:
        print("GEMINI_API_KEY não configurada: resumos desativados.")
        return
    arquivos = [f"{d}.json" for d in argv] if argv else sorted(
        (f for f in os.listdir(DADOS) if re.match(r"\d{4}-\d{2}-\d{2}\.json$", f)), reverse=True)
    for f in arquivos:
        n = resumir_dia(os.path.join(DADOS, f))
        if n:
            print(f[:10], f"{n} resumo(s) gerado(s) com {MODELO}")
        if destacar_dia(os.path.join(DADOS, f)):
            print(f[:10], "destaque do dia gerado")


if __name__ == "__main__":
    main(sys.argv[1:])
