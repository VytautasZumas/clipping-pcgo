# Clipping PCGO

Clipping diário do **Diário Oficial do Estado de Goiás (DOE-GO)** com as publicações relacionadas à **Polícia Civil de Goiás**.

## Como funciona

1. **Robô (GitHub Actions)**: a cada 15 minutos das 7h às 8h30, às 9h e às 18h (horário de Goiânia), `robo/coletar.py` baixa todos os atos da edição do dia, pela API pública do DOE-GO, e salva em `docs/dados/AAAA-MM-DD.json`. Os dados dos últimos 60 dias ficam guardados.
2. **Página (GitHub Pages, pasta `docs/`)**: filtra os atos pelos termos de busca, mostra os resultados com o trecho destacado e o link oficial e gera o **PDF** com links clicáveis para enviar no WhatsApp.

O site do DOE-GO não aceita consultas feitas direto do navegador de outro site. Por isso o robô baixa os dados antes, e a página só filtra.

## Uso diário

- Abra a página, confira os resultados e toque em **Gerar PDF**. No celular, o PDF abre direto no compartilhamento (WhatsApp). No computador, ele é baixado.
- **Termos de busca**: toque em "Termos de busca" para adicionar ou remover palavras. Eles ficam salvos no aparelho. "Restaurar padrão" volta à lista original.
- **Outra data**: escolha no seletor.

## Rodar manualmente

Em **Actions → Coletar Diário Oficial → Run workflow**. Também é possível informar uma data.

Localmente:

```bash
pip install -r robo/requirements.txt
python robo/coletar.py 2026-12-11
cd docs && python -m http.server   # abre em http://localhost:8000
```

## Ativar o link (uma vez)

1. **Settings → General → Danger Zone → Change visibility → Public** (o GitHub Pages gratuito só funciona em repositório público; o conteúdo vem do Diário Oficial, que já é público).
2. **Settings → Pages → Source: Deploy from a branch → Branch: `main`, pasta `/docs` → Save**.
3. Em 1 ou 2 minutos, a página fica disponível em `https://<usuario>.github.io/clipping-pcgo/`.
