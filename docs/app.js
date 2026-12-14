/* Clipping DOE-GO · Polícia Civil — página que filtra os atos do dia e gera o PDF */
const BASE = "https://diariooficial.abc.go.gov.br";
const TERMOS_PADRAO = [
  "Polícia Civil", "PCGO", "PC/GO", "Delegacia-Geral", "Delegacia Geral", "DGPC",
  "Delegado de Polícia", "Delegada de Polícia", "Delegados de Polícia",
  "Agente de Polícia", "Agentes de Polícia", "Escrivão de Polícia", "Escrivães de Polícia",
  "Papiloscopista", "Polícia Judiciária"
];
const ASSUNTOS = [
  ["Aposentadoria/pensão", /aposentadoria|pensao|inatividade|goiasprev/],
  ["Curso/capacitação", /curso|capacita|ensino a distancia/],
  ["Nomeação/posse", /\bnomea|\bposse\b/],
  ["Exoneração", /exonera/],
  ["Gratificação/função", /gratifica/],
  ["Remoção/lotação", /remocao|remove|lotacao|designa/],
  ["Licitação/contrato", /licita|pregao|extrato do contrato|termo aditivo|contratac/],
  ["Orçamento", /orcamentari|suplementa/],
  ["Disciplinar", /sindicancia|processo administrativo disciplinar|\bpad\b|penalidade/],
];
const MESES = "janeiro fevereiro março abril maio junho julho agosto setembro outubro novembro dezembro".split(" ");

const norm = s => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
const esc = s => String(s).replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const extenso = iso => { const [a, m, d] = iso.split("-").map(Number); return `${d} de ${MESES[m - 1]} de ${a}`; };
const br = iso => iso.split("-").reverse().join("/");

function orgao(cam) {
  const c = cam.filter(x => x !== x.toUpperCase() || x.length < 6);
  return (c.length ? c.slice(0, 2) : cam.slice(-2)).join(" › ");
}

function tituloAto(a) {
  for (const l of a.txt.split("\n")) {
    if (l.length > 8 && /^(decreto|portaria|resolu|extrato|edital|aviso|ato|despacho|termo|instru|errata|lei)/.test(norm(l))) return l.slice(0, 160);
  }
  return a.tit;
}

function assunto(a) {
  const alvo = norm(a.tit + " " + a.txt.slice(0, 3000));
  for (const [nome, rx] of ASSUNTOS) if (rx.test(alvo)) return nome;
  return "Outros atos";
}

/* Filtra os atos do dia pelos termos. Devolve lista de resultados prontos para exibir. */
function filtrar(dia, termos) {
  const tn = termos.map(norm).filter(Boolean);
  const res = [];
  for (const a of dia.atos) {
    const plano = (a.txt || "").replace(/\s+/g, " ");
    const alvo = norm(a.cam.join(" ") + " " + a.tit + " " + plano);
    const achados = tn.filter(t => alvo.includes(t));
    if (!achados.length) continue;
    const pn = norm(plano);
    let pos = Math.min(...tn.map(t => pn.indexOf(t)).filter(i => i >= 0));
    if (!isFinite(pos)) pos = 0;
    let ini = Math.max(0, pos - 160), fim = Math.min(plano.length, pos + 300);
    if (ini > 0) ini = plano.indexOf(" ", ini) + 1;
    if (fim < plano.length) fim = plano.lastIndexOf(" ", fim);
    const trecho = (ini > 0 ? "… " : "") + plano.slice(ini, fim).trim() + (fim < plano.length ? " …" : "");
    res.push({
      ato: tituloAto(a), assunto: assunto(a), orgao: orgao(a.cam), pag: a.pag, sup: a.sup,
      trecho, termos: achados,
      link: `${BASE}/apifront/portal/edicoes/imprimir_materia/${a.id}/${a.ed}`,
      linkEdicao: `${BASE}/portal/visualizacoes/html/${a.ed}/#e:${a.ed}/#m:${a.id}`,
      daPC: norm(a.cam.join(" ")).includes("policia civil"),
    });
  }
  res.sort((x, y) => (y.daPC - x.daPC));
  return res;
}

/* ---------- PDF (jsPDF) ---------- */
function pdfSafe(s) { // fontes padrão do PDF só têm Latin-1
  return s.replace(/[›»]/g, ">").replace(/…/g, "...").replace(/[–—]/g, "-").replace(/[“”]/g, '"').replace(/[‘’]/g, "'")
          .replace(/[^\x00-\xff]/g, "");
}

function gerarPDF(JsPDF, dia, res, brasao) {
  const doc = new JsPDF({ unit: "mm", format: "a4" });
  const W = 210, H = 297, M = 15, CW = W - 2 * M;
  const AZ = [11, 61, 145], PRETO = [10, 10, 10], OURO = [191, 163, 90], CINZA = [93, 102, 115], LINHA = [227, 230, 234];
  let pag = 1;
  const rodape = () => {
    doc.setFont("helvetica", "normal"); doc.setFontSize(7); doc.setTextColor(...CINZA);
    doc.text("Gerado automaticamente a partir de diariooficial.abc.go.gov.br. Confira sempre o texto oficial.", M, H - 9);
    doc.text(`pág. ${pag}`, W - M, H - 9, { align: "right" });
  };
  // cabeçalho
  doc.setFillColor(...PRETO); doc.rect(0, 0, W, 44, "F");
  doc.setFillColor(...OURO); doc.rect(0, 44, W, 1.2, "F");
  let X = M;
  if (brasao) { doc.addImage(brasao, "PNG", M, 7, 23, 30.4); X = M + 29; }
  doc.setTextColor(255, 255, 255);
  doc.setFont("helvetica", "normal"); doc.setFontSize(8); doc.text("CLIPPING · DIÁRIO OFICIAL DO ESTADO DE GOIÁS", X, 13);
  doc.setFont("helvetica", "bold"); doc.setFontSize(22); doc.text("Polícia Civil de Goiás", X, 24);
  doc.setFont("helvetica", "normal"); doc.setFontSize(10.5); doc.text(`Edição nº ${dia.numero}  ·  ${extenso(dia.data)}`, X, 31);
  const badge = res.length ? `${res.length} publicação(ões)` : "Nada encontrado";
  doc.setFont("helvetica", "bold"); doc.setFontSize(9);
  const bw = doc.getTextWidth(badge) + 8;
  doc.setFillColor(...OURO); doc.roundedRect(X, 35.5, bw, 6, 3, 3, "F");
  doc.setTextColor(17, 17, 17); doc.text(badge, X + 4, 39.6);
  rodape();
  let y = 52;
  if (!res.length) {
    doc.setFont("helvetica", "normal"); doc.setFontSize(11); doc.setTextColor(...CINZA);
    doc.text("Nenhuma publicação relacionada aos termos de busca nesta edição.", W / 2, 80, { align: "center" });
  }
  res.forEach((r, i) => {
    doc.setFont("helvetica", "bold"); doc.setFontSize(10.5);
    const tit = doc.splitTextToSize(pdfSafe(`${i + 1}. ${r.ato}`), CW - 14);
    doc.setFont("helvetica", "normal"); doc.setFontSize(8.3);
    let tr = pdfSafe(r.trecho); if (tr.length > 300) tr = tr.slice(0, tr.lastIndexOf(" ", 300)) + " ...";
    const tre = doc.splitTextToSize(tr, CW - 14);
    const h = 16 + tit.length * 4.8 + tre.length * 3.8;
    if (y + h > H - 16) { doc.addPage(); pag++; rodape(); y = 16; }
    doc.setDrawColor(...LINHA); doc.setLineWidth(0.25); doc.setFillColor(255, 255, 255);
    doc.rect(M, y, CW, h, "FD");
    doc.setFillColor(...OURO); doc.rect(M, y, 1.2, h, "F");
    let yy = y + 6;
    doc.setFont("helvetica", "bold"); doc.setFontSize(7.5); doc.setTextColor(...AZ);
    doc.text(pdfSafe(r.assunto), M + 7, yy);
    const tw = doc.getTextWidth(pdfSafe(r.assunto));
    doc.setFont("helvetica", "normal"); doc.setTextColor(...CINZA);
    const meta = `  ·  ${r.orgao}${r.pag ? " · pág. " + r.pag : ""}${r.sup ? " · Suplemento" : ""}`;
    doc.text(doc.splitTextToSize(pdfSafe(meta), CW - 14 - tw)[0], M + 7 + tw, yy);
    yy += 5.5;
    doc.setFont("helvetica", "bold"); doc.setFontSize(10.5); doc.setTextColor(27, 31, 36);
    doc.text(tit, M + 7, yy); yy += tit.length * 4.8;
    doc.setFont("helvetica", "normal"); doc.setFontSize(8.3); doc.setTextColor(48, 54, 61);
    doc.text(tre, M + 7, yy); yy += tre.length * 3.8 + 2;
    doc.setFont("helvetica", "bold"); doc.setTextColor(...AZ);
    doc.textWithLink("Abrir publicação oficial >", M + 7, yy, { url: r.link });
    doc.setDrawColor(...AZ); doc.line(M + 7, yy + 0.7, M + 7 + doc.getTextWidth("Abrir publicação oficial >"), yy + 0.7);
    y += h + 4;
  });
  doc.setProperties({ title: `Clipping DOE-GO · Polícia Civil · ${br(dia.data)}` });
  return doc;
}

function textoWhatsApp(dia, res) {
  const L = [`*Clipping DOE-GO · Polícia Civil*`, `_${extenso(dia.data)} · Edição nº ${dia.numero}_`, ""];
  if (!res.length) L.push("Nenhuma publicação relacionada encontrada.");
  res.forEach((r, i) => { L.push(`*${i + 1}. ${r.ato}*`, `${r.assunto} · ${r.orgao}`, r.link, ""); });
  return L.join("\n");
}

if (typeof module !== "undefined") module.exports = { filtrar, gerarPDF, textoWhatsApp };

/* ---------- Interface ---------- */
if (typeof document !== "undefined") {
  const $ = id => document.getElementById(id);
  const CHAVE = "clipping-pcgo-termos";
  let termos, dia = null, res = [];
  try { termos = JSON.parse(localStorage.getItem(CHAVE)) || TERMOS_PADRAO.slice(); } catch (e) { termos = TERMOS_PADRAO.slice(); }
  const salvar = () => { try { localStorage.setItem(CHAVE, JSON.stringify(termos)); } catch (e) {} };

  function destacar(t) {
    let h = esc(t); const hn = norm(h); const spans = [];
    for (const termo of termos.map(norm)) { let i = hn.indexOf(termo); while (termo && i >= 0) { spans.push([i, i + termo.length]); i = hn.indexOf(termo, i + 1); } }
    spans.sort((a, b) => a[0] - b[0]);
    let out = "", last = 0;
    for (const [a, b] of spans) { if (a < last) continue; out += h.slice(last, a) + "<mark>" + h.slice(a, b) + "</mark>"; last = b; }
    return out + h.slice(last);
  }

  let _brasao = null;
  async function brasaoDataURL() {
    if (_brasao) return _brasao;
    try {
      const b = await (await fetch("brasao.png")).blob();
      _brasao = await new Promise(ok => { const r = new FileReader(); r.onload = () => ok(r.result); r.readAsDataURL(b); });
    } catch (e) { _brasao = null; }
    return _brasao;
  }

  function chips() {
    $("nterm").textContent = termos.length;
    $("chips").innerHTML = termos.map((t, i) => `<span class="chip">${esc(t)}<button type="button" data-i="${i}" aria-label="Remover ${esc(t)}">×</button></span>`).join("");
  }

  function render() {
    chips();
    if (!dia) return;
    res = filtrar(dia, termos);
    $("sub").textContent = `Edição nº ${dia.numero} · ${extenso(dia.data)}`;
    $("resumo").textContent = `${res.length} publicação(ões) entre ${dia.atos.length} atos da edição.`;
    $("lista").innerHTML = res.length ? res.map(r => `<article class="card">
      <div class="org"><span class="tag">${esc(r.assunto)}</span>${esc(r.orgao)}${r.pag ? " · pág. " + esc(r.pag) : ""}${r.sup ? " · Suplemento" : ""}</div>
      <div class="ato">${esc(r.ato)}</div>
      <p class="trecho">${destacar(r.trecho)}</p>
      <a href="${esc(r.link)}" target="_blank" rel="noopener">Abrir publicação oficial ↗</a> <a class="sec" href="${esc(r.linkEdicao)}" target="_blank" rel="noopener">ver na edição</a></article>`).join("")
      : `<div class="vazio">Nenhuma publicação com esses termos nesta edição.</div>`;
  }

  async function carregar(data) {
    $("lista").innerHTML = `<div class="vazio">Carregando edição de ${br(data)}…</div>`;
    const r = await fetch(`dados/${data}.json`, { cache: "no-cache" });
    dia = await r.json();
    render();
  }

  $("chips").addEventListener("click", e => {
    const b = e.target.closest("button[data-i]"); if (!b) return;
    termos.splice(+b.dataset.i, 1); salvar(); render();
  });
  $("form").addEventListener("submit", e => {
    e.preventDefault(); const v = $("novo").value.trim();
    if (v && !termos.some(t => norm(t) === norm(v))) { termos.push(v); salvar(); render(); }
    $("novo").value = "";
  });
  $("padrao").addEventListener("click", () => { termos = TERMOS_PADRAO.slice(); salvar(); render(); });
  $("data").addEventListener("change", e => carregar(e.target.value));

  $("pdf").addEventListener("click", async () => {
    if (!dia) return;
    const doc = gerarPDF(window.jspdf.jsPDF, dia, res, await brasaoDataURL());
    const nome = `clipping-pcgo-${dia.data}.pdf`;
    const arquivo = new File([doc.output("blob")], nome, { type: "application/pdf" });
    if (navigator.canShare && navigator.canShare({ files: [arquivo] }) && matchMedia("(pointer:coarse)").matches) {
      try { await navigator.share({ files: [arquivo], title: nome }); return; } catch (e) { if (e.name === "AbortError") return; }
    }
    doc.save(nome);
  });

  $("copiar").addEventListener("click", async () => {
    if (!dia) return; const b = $("copiar");
    try { await navigator.clipboard.writeText(textoWhatsApp(dia, res)); b.textContent = "Copiado ✓"; }
    catch (e) { b.textContent = "Não foi possível copiar"; }
    setTimeout(() => (b.textContent = "Copiar texto"), 2500);
  });

  (async () => {
    chips();
    try {
      const idx = await (await fetch("dados/indice.json", { cache: "no-cache" })).json();
      $("data").innerHTML = idx.datas.map(d => `<option value="${d}">${br(d)}</option>`).join("");
      if (idx.datas.length) await carregar(idx.datas[0]);
      else $("lista").innerHTML = `<div class="vazio">Ainda não há edições coletadas.</div>`;
    } catch (e) {
      $("sub").textContent = "Não foi possível carregar os dados.";
    }
  })();
}
