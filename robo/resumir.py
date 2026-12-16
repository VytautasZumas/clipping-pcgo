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
LOTE = 6           # atos por chamada (lotes menores = resposta não corta)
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
    "não invente nem opine. Responda apenas com JSON no formato {\"<id>\": \"<resumo>\", ...}, usando como chave "
    "exatamente o número que aparece em 'id=' de cada ato, sem texto extra."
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


INICIO = time.time()
LIMITE_S = 6 * 60  # o passo tem 8 min no GitHub: para de chamar a IA antes e grava o que fez
MODELO_USADO = [MODELO]


def tempo_esgotado():
    return time.time() - INICIO > LIMITE_S


def trocar_modelo():
    """Se o modelo sumiu (404), procura outro 'flash-lite' ou 'flash' disponível para a chave."""
    try:
        r = requests.get("https://generativelanguage.googleapis.com/v1beta/models?pageSize=200",
                         headers={"x-goog-api-key": CHAVE}, timeout=60)
        r.raise_for_status()
        nomes = [m["name"].split("/")[-1] for m in r.json().get("models", [])
                 if "generateContent" in m.get("supportedGenerationMethods", [])]
    except Exception as e:
        print("  não consegui listar modelos:", str(e)[:200])
        return False
    prefer = ["gemini-flash-lite-latest", "gemini-flash-latest"]
    for pad in (r"^gemini-[\d.]+-flash-lite$", r"^gemini-[\d.]+-flash$"):
        prefer += sorted((n for n in nomes if re.match(pad, n)), reverse=True)
    for c in prefer:
        if c in nomes and c != MODELO_USADO[0]:
            print(f"  modelo {MODELO_USADO[0]} indisponível; usando {c}")
            MODELO_USADO[0] = c
            return True
    return False


def ler_json(texto):
    """Lê a resposta mesmo se vier com texto em volta ou cortada no meio."""
    try:
        return json.loads(texto)
    except json.JSONDecodeError:
        pass
    m = re.search(r"[\[{].*[\]}]", texto, re.S)
    if m:
        try:
            return json.loads(m.group(0))
        except json.JSONDecodeError:
            pass
    # resposta cortada: aproveita os pares "id": "resumo" completos
    pares = dict(re.findall(r'"(?:id=)?(\d{3,})"\s*:\s*"((?:[^"\\]|\\.)*)"', texto))
    if pares:
        return {k: json.loads(f'"{v}"') for k, v in pares.items()}
    print("  resposta não-JSON do Gemini:", texto[:300])
    return {}


def gemini(instrucao, texto):
    corpo = {
        "systemInstruction": {"parts": [{"text": instrucao}]},
        "contents": [{"role": "user", "parts": [{"text": texto}]}],
        "generationConfig": {"temperature": 0.1, "responseMimeType": "application/json",
                             "maxOutputTokens": 8192},
    }
    trocou = False
    for tentativa in range(5):
        url = f"https://generativelanguage.googleapis.com/v1beta/models/{MODELO_USADO[0]}:generateContent"
        try:
            r = requests.post(url, json=corpo, headers={"x-goog-api-key": CHAVE}, timeout=120)
        except requests.RequestException as e:  # rede instável: espera e tenta de novo
            print("  rede:", str(e)[:150])
            time.sleep(15 * (tentativa + 1))
            continue
        if r.status_code == 404 and not trocou:
            trocou = True
            if trocar_modelo():
                continue
        if r.status_code in (429, 500, 502, 503, 504):
            if tentativa == 4 or tempo_esgotado():
                break
            time.sleep(20 * (tentativa + 1))
            continue
        if r.status_code >= 400:
            raise RuntimeError(f"HTTP {r.status_code}: {r.text[:300]}")
        j = r.json()
        cand = (j.get("candidates") or [{}])[0]
        partes = (cand.get("content") or {}).get("parts") or []
        texto_resp = "".join(p.get("text", "") for p in partes)
        if not texto_resp:
            print("  Gemini não devolveu texto (motivo:", cand.get("finishReason") or j.get("promptFeedback"), ")")
            return {}
        if cand.get("finishReason") not in (None, "STOP"):
            print("  resposta incompleta do Gemini, motivo:", cand.get("finishReason"))
        return ler_json(texto_resp)
    raise RuntimeError(f"Gemini indisponível (HTTP {r.status_code})")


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


def gravar(caminho, dia):
    tmp = caminho + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(dia, f, ensure_ascii=False, separators=(",", ":"))
    os.replace(tmp, caminho)


def aplicar(a, s):
    if isinstance(s, str) and s.strip():
        a["resumo"] = re.sub(r"\s+", " ", s).strip()[:300]
        return True
    return False


def resumir_dia(caminho):
    with open(caminho, encoding="utf-8") as f:
        dia = json.load(f)
    pend = [a for a in dia["atos"] if "resumo" not in a and not a.get("falhou") and relevante(a)]
    feitos = 0
    for i in range(0, len(pend), LOTE):
        if tempo_esgotado():
            print("  tempo do passo quase no fim: o restante fica para a próxima rodada")
            break
        lote = pend[i:i + LOTE]
        try:
            res = chamar(lote)
        except Exception as e:  # não derruba o robô por causa do resumo
            print("  falha no Gemini:", str(e)[:300])
            res = {}
        faltam = [a for a in lote if not aplicar(a, res.get(str(a["id"])))]
        feitos += len(lote) - len(faltam)
        if faltam:
            print(f"  {len(faltam)} ato(s) sem resumo no lote: tentando um a um")
        for a in faltam:  # tenta de novo, um a um
            if tempo_esgotado():
                break
            time.sleep(4)
            try:
                if aplicar(a, chamar([a]).get(str(a["id"]))):
                    feitos += 1
            except Exception as e:
                print("  falha no Gemini (individual):", str(e)[:200])
        if feitos:
            gravar(caminho, dia)  # grava a cada lote: se o passo for interrompido, não perde nada
        time.sleep(4)  # respeita o limite por minuto do nível gratuito
    pendentes = sum(1 for a in dia["atos"] if "resumo" not in a and relevante(a))
    return feitos, pendentes


def destacar_dia(caminho):
    with open(caminho, encoding="utf-8") as f:
        dia = json.load(f)
    resumos = [a["resumo"] for a in dia["atos"] if a.get("resumo")]
    if not resumos or dia.get("destaque_n") == len(resumos) or tempo_esgotado():
        return False
    try:
        d = gemini(INSTRUCAO_DESTAQUE, "\n".join(f"- {r}" for r in resumos))
    except Exception as e:
        print("  falha no destaque:", str(e)[:200])
        return False
    if isinstance(d, dict):
        d = d.get("destaque") or next((v for v in d.values() if isinstance(v, str)), "")
    if not isinstance(d, str) or not d.strip():
        return False
    dia["destaque"], dia["destaque_n"] = re.sub(r"\s+", " ", d).strip()[:320], len(resumos)
    gravar(caminho, dia)
    return True


def main(argv):
    if not CHAVE:
        print("GEMINI_API_KEY não configurada: resumos desativados.")
        return
    arquivos = [f"{d}.json" for d in argv] if argv else sorted(
        (f for f in os.listdir(DADOS) if re.match(r"\d{4}-\d{2}-\d{2}\.json$", f)), reverse=True)
    pend_recentes = 0
    for n, f in enumerate(arquivos):
        caminho = os.path.join(DADOS, f)
        try:
            feitos, pend = resumir_dia(caminho)
            if feitos:
                print(f[:10], f"{feitos} resumo(s) gerado(s) com {MODELO_USADO[0]}")
            if pend:
                print(f[:10], f"{pend} ato(s) ainda sem resumo (nova tentativa na próxima rodada)")
            if n < 4:
                pend_recentes += pend
            if destacar_dia(caminho):
                print(f[:10], "destaque do dia gerado")
        except Exception as e:  # um dia com problema não impede os outros
            print(f[:10], "ERRO:", str(e)[:300])
    # anota no status da página se a IA está em dia (só para quem mantém o robô)
    st_path = os.path.join(DADOS, "status.json")
    try:
        with open(st_path, encoding="utf-8") as fh:
            st = json.load(fh)
        st["ia_pendentes"] = pend_recentes
        with open(st_path, "w", encoding="utf-8") as fh:
            json.dump(st, fh, ensure_ascii=False)
    except Exception:
        pass
    if pend_recentes:
        print(f"::warning::{pend_recentes} ato(s) recentes ainda sem resumo da IA (o clipping usa o trecho)")

if __name__ == "__main__":
    main(sys.argv[1:])
