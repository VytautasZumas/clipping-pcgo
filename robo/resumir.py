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
        return json.loads(r.json()["candidates"][0]["content"]["parts"][0]["text"])
    r.raise_for_status()


def chamar(lote):
    partes = [f"### ATO id={a['id']}\nÓrgão: {' > '.join(a['cam'])}\n{a['txt'][:MAX_CHARS]}" for a in lote]
    return gemini(INSTRUCAO, "\n\n".join(partes))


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
            print("  falha no Gemini:", str(e)[:200])
            break
        for a in lote:
            s = res.get(str(a["id"]))
            if isinstance(s, str) and s.strip():
                a["resumo"] = re.sub(r"\s+", " ", s).strip()[:300]
                feitos += 1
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
