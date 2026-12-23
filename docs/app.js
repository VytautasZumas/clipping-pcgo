/* Clipping DOE-GO · Polícia Civil — página que filtra os atos do dia e gera o PDF */
const BASE = "https://diariooficial.abc.go.gov.br";
// reserva: a lista oficial está em regras.json (carregada ao abrir a página)
let TERMOS_PADRAO = [
  "Polícia Civil", "Policial Civil", "Policiais Civis", "PCGO", "PC/GO", "Delegacia-Geral", "Delegacia Geral", "DGPC",
  "Delegado de Polícia", "Delegada de Polícia", "Delegados de Polícia",
  "Agente de Polícia", "Agentes de Polícia", "Escrivão de Polícia", "Escrivães de Polícia",
  "Papiloscopista", "Polícia Judiciária"
];
const ASSUNTOS = [
  ["Aposentadoria/pensão", /aposentadoria|pensao|inatividade|goiasprev/],
  ["Convênio/cooperação", /termo de cooperacao|acordo de cooperacao|convenio/],
  ["Curso/capacitação", /\bcursos?\b|capacita|ensino a distancia/],
  ["Vacância", /vacancia/],
  ["Nomeação/posse", /\bnomea|\bposse\b/],
  ["Exoneração", /exonera/],
  ["Gratificação/função", /gratifica/],
  ["Remoção/lotação", /remocao|remove|lotacao|designa/],
  ["Licitação/contrato", /licita|pregao|extrato do contrato|termo aditivo|contratac/],
  ["Verbas/benefícios", /ajuda de custo|\bac ?[1-5]\b|servico extraordinario|auxilio[- ]alimentacao|adicional noturno|insalubridade|periculosidade|\bbonus\b|\bdiarias\b|\bsubsidio|data[- ]base|revisao geral anual|abono de permanencia|licenca[- ]premio|ipasgo/],
  ["Orçamento/crédito", /credito (especial|suplementar|adicional|extraordinario)|orcamentari|suplementa/],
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

/* Regras compartilhadas com o robô (docs/regras.json): legislação estadual e verbas */
let RG = null;
function usarRegras(j) {
  RG = { normas: new Set(j.normas), verbas: new RegExp(j.verbas), temas: new RegExp(j.temas_normas),
         excluir: new RegExp(j.excluir_normas), contexto: new RegExp(j.contexto_verbas), excluirSempre: new RegExp(j.excluir_sempre) };
}
const TIPO_NORMA = { "Leis Ordinárias": "Lei", "Leis Complementares": "Lei Complementar", "Emendas Constitucionais": "Emenda Constitucional", "Decretos Numerados": "Decreto" };

/* Filtra os atos do dia. Entra: o que bate nos termos; leis/decretos/emendas de interesse
   (vão para "Legislação estadual", campo leg); e atos com verbas dos servidores que citam a PC. */
function filtrar(dia, termos) {
  const tn = termos.map(norm).filter(Boolean);
  const res = [];
  for (const a of dia.atos) {
    const plano = (a.txt || "").replace(/\s+/g, " ");
    const alvo = norm(a.cam.join(" ") + " " + a.tit + " " + plano);
    const achados = tn.filter(t => alvo.includes(t));
    const eNorma = !!RG && RG.normas.has(a.cam[a.cam.length - 1]);
    let leg = false, verba = null;
    if (RG) {
      const mv = alvo.match(RG.verbas);
      if (eNorma) {
        const cabeca = norm((a.tit + " " + (a.txt || "").slice(0, 350)).replace(/\s+/g, " "));
        leg = achados.length > 0 || (typeof a.ia_pc === "boolean" ? a.ia_pc && !RG.excluirSempre.test(cabeca)  // a IA já decidiu se vale para a PC
          : !RG.excluir.test(cabeca) && (RG.temas.test(alvo) || (!!mv && RG.contexto.test(alvo))));
      } else if (!achados.length && mv && RG.contexto.test(alvo)) verba = mv[0];
    }
    if (!achados.length && !leg && !verba) continue;
    const pn = norm(plano);
    const busca = achados.length ? tn : verba ? [verba] : [];
    let pos = Math.min(...busca.map(t => pn.indexOf(t)).filter(i => i >= 0));
    if (!isFinite(pos)) pos = 0;
    let ini = Math.max(0, pos - 160), fim = Math.min(plano.length, pos + 300);
    if (ini > 0) ini = plano.indexOf(" ", ini) + 1;
    if (fim < plano.length) fim = plano.lastIndexOf(" ", fim);
    const trecho = (ini > 0 ? "… " : "") + plano.slice(ini, fim).trim() + (fim < plano.length ? " …" : "");
    res.push({
      id: String(a.id), ato: tituloAto(a), assunto: leg ? TIPO_NORMA[a.cam[a.cam.length - 1]] : assunto(a), orgao: orgao(a.cam), pag: a.pag, sup: a.sup,
      trecho, resumo: a.resumo || "", termos: achados, leg,
      link: `${BASE}/apifront/portal/edicoes/imprimir_materia/${a.id}/${a.ed}`,
      linkEdicao: `${BASE}/portal/visualizacoes/html/${a.ed}/#e:${a.ed}/#m:${a.id}`,
      daPC: norm(a.cam.join(" ")).includes("policia civil"),
    });
  }
  res.sort((x, y) => (y.daPC - x.daPC));
  return res;
}

/* Monta a sequência do clipping: legislação estadual, suplemento da véspera e edição de hoje */
function secoes(dia, res, ant) {
  const leg = (ant && ant.leg) || [], supl = (ant && ant.res) || [], out = [];
  leg.forEach((r, i) => out.push({ r, sec: i ? null : ["LEGISLAÇÃO ESTADUAL", "Leis, decretos e emendas de interesse"] }));
  supl.forEach((r, i) => out.push({ r, sec: i ? null : ["SAIU DEPOIS DO ÚLTIMO CLIPPING", `Suplemento de ${br(ant.data)}`] }));
  const comBlocos = out.length > 0;
  res.forEach((r, i) => out.push({ r, sec: i || !comBlocos ? null : ["EDIÇÃO DE HOJE", br(dia.data)] }));
  return { itens: out, semHoje: comBlocos && !res.length };
}

/* ---------- PDF (jsPDF) ---------- */
function pdfSafe(s) { // fontes padrão do PDF só têm Latin-1
  return s.replace(/[›»]/g, ">").replace(/…/g, "...").replace(/[–—]/g, "-").replace(/[“”]/g, '"').replace(/[‘’]/g, "'")
          .replace(/[^\x00-\xff]/g, "");
}

/* PDF pensado para celular: página estreita e contínua (uma só página longa), letras grandes */
function gerarPDF(JsPDF, dia, res, brasao, ant) {
  const W = 90, M = 5, P = 4.5, CW = W - 2 * M, TW = CW - 2 * P - 1.5;
  const OURO = [191, 163, 90], PRETO = [10, 10, 10], AZ = [11, 61, 145], CINZA = [93, 102, 115], LINHA = [222, 225, 230], FUNDO = [244, 245, 247];
  const LH = pt => pt * 0.3528 * 1.28; // altura de linha em mm
  const S = { meta: 8.5, tit: 12.5, tre: 10.5, btn: 10.5 };
  const CAB = 46;

  // 1ª passada: mede tudo para saber a altura total da página
  const med = new JsPDF({ unit: "mm", format: [W, 300] });
  // atos do suplemento da véspera (saíram depois do último clipping) vêm primeiro
  const { itens, semHoje } = secoes(dia, res, ant);
  const lista = itens.map(x => x.r);
  const SH = 14; // altura do título de seção
  const blocos = lista.map((r, i) => {
    med.setFont("helvetica", "bold"); med.setFontSize(S.meta);
    const tag = pdfSafe(r.assunto);
    med.setFont("helvetica", "normal");
    const meta = med.splitTextToSize(pdfSafe(`${r.orgao}${r.pag ? " · pág. " + r.pag : ""}${r.sup ? " · Suplemento" : ""}`), TW);
    med.setFont("helvetica", "bold"); med.setFontSize(S.tit);
    const tit = med.splitTextToSize(pdfSafe(`${i + 1}. ${r.ato}`), TW);
    med.setFont("helvetica", "normal"); med.setFontSize(S.tre);
    let tr = pdfSafe(r.resumo || r.trecho); if (tr.length > 230) tr = tr.slice(0, tr.lastIndexOf(" ", 230)) + " ...";
    const tre = med.splitTextToSize(tr, TW);
    const rot = r.resumo ? 1 : 0; // linha "Resumo automático"
    const h = P + LH(S.meta) * (1 + meta.length) + 1.5 + LH(S.tit) * tit.length + 1.5 + LH(S.tre) * tre.length + 2 + 10 + P + rot * LH(S.meta);
    const sec = itens[i].sec;
    return { r, tag, meta, tit, tre, h, rot, sec };
  });
  const corpo = (blocos.length ? blocos.reduce((s, b) => s + b.h + 4 + (b.sec ? SH : 0), 0) : 40) + (semHoje ? SH + 12 : 0);
  // "Destaque do dia": resumo geral no topo (gerado pelo robô com IA, quando houver)
  let dest = null, dH = 0;
  const textoDest = dia.destaque || destaqueSimples(res);
  if (textoDest && res.length) {
    med.setFont("helvetica", "bold"); med.setFontSize(11.5);
    dest = med.splitTextToSize(pdfSafe(textoDest), CW - 2 * P);
    dH = P + LH(S.meta) + 1 + LH(11.5) * dest.length + P - 3;
  }
  const H = CAB + 6 + (dest ? dH + 5 : 0) + corpo + 14;
  // limite do formato PDF (~5 m de página): num dia com muitíssimos atos, usa o PDF paginado
  if (H > 5000) return gerarPDFA4(JsPDF, dia, res, brasao, ant);

  const doc = new JsPDF({ unit: "mm", format: [W, H] });
  doc.setFillColor(...FUNDO); doc.rect(0, 0, W, H, "F");
  // cabeçalho
  doc.setFillColor(...PRETO); doc.rect(0, 0, W, CAB, "F");
  doc.setFillColor(...OURO); doc.rect(0, CAB, W, 1.2, "F");
  let X = M;
  if (brasao) { doc.addImage(brasao, "PNG", M, 7, 21, 27.8); X = M + 25; }
  doc.setTextColor(255, 255, 255);
  doc.setFont("helvetica", "normal"); doc.setFontSize(7.5); doc.text("CLIPPING · DIÁRIO OFICIAL DE GOIÁS", X, 12);
  doc.setFont("helvetica", "bold"); doc.setFontSize(16); doc.text(["Polícia Civil do", "Estado de Goiás"], X, 19.5);
  doc.setFont("helvetica", "normal"); doc.setFontSize(9.5);
  doc.text(`${br(dia.data)}  ·  Edição nº ${dia.numero}`, X, 34);
  const badge = lista.length ? `${lista.length} publicação(ões)` : "Nada encontrado";
  doc.setFont("helvetica", "bold"); doc.setFontSize(9);
  const bw = doc.getTextWidth(badge) + 7;
  doc.setFillColor(...OURO); doc.roundedRect(X, 36.8, bw, 5.6, 2.8, 2.8, "F");
  doc.setTextColor(17, 17, 17); doc.text(badge, X + 3.5, 40.7);

  let y = CAB + 6;
  if (dest) {
    doc.setFillColor(255, 248, 225); doc.setDrawColor(...OURO); doc.setLineWidth(0.5);
    doc.roundedRect(M, y, CW, dH, 2.5, 2.5, "FD");
    let yy = y + P + LH(S.meta) * 0.8;
    doc.setFont("helvetica", "bold"); doc.setFontSize(S.meta); doc.setTextColor(150, 120, 40);
    doc.text("DESTAQUE DO DIA", M + P, yy); yy += LH(S.meta) + 1;
    doc.setFontSize(11.5); doc.setTextColor(17, 17, 17);
    doc.text(dest, M + P, yy);
    y += dH + 5;
  }
  if (!blocos.length) {
    doc.setFont("helvetica", "normal"); doc.setFontSize(11); doc.setTextColor(...CINZA);
    doc.text(doc.splitTextToSize("Nenhuma publicação relacionada aos termos de busca nesta edição.", CW), W / 2, y + 14, { align: "center" });
  }
  const secao = (t1, t2) => {
    doc.setFont("helvetica", "bold"); doc.setFontSize(9.5); doc.setTextColor(17, 17, 17);
    doc.text(t1, M + 1, y + 4.5);
    doc.setFont("helvetica", "normal"); doc.setFontSize(8.5); doc.setTextColor(...CINZA);
    doc.text(t2, M + 1, y + 8.6);
    doc.setFillColor(...OURO); doc.rect(M, y + 10.4, CW, 0.6, "F");
    y += SH;
  };
  for (const b of blocos) {
    if (b.sec) secao(...b.sec);
    doc.setDrawColor(...LINHA); doc.setLineWidth(0.3); doc.setFillColor(255, 255, 255);
    doc.roundedRect(M, y, CW, b.h, 2.5, 2.5, "FD");
    doc.setFillColor(...OURO); doc.rect(M, y + 2, 1.5, b.h - 4, "F");
    const x = M + P + 1.5;
    let yy = y + P + LH(S.meta) * 0.8;
    doc.setFont("helvetica", "bold"); doc.setFontSize(S.meta); doc.setTextColor(...AZ);
    doc.text(b.tag, x, yy); yy += LH(S.meta);
    doc.setFont("helvetica", "normal"); doc.setTextColor(...CINZA);
    doc.text(b.meta, x, yy); yy += LH(S.meta) * b.meta.length + 1.5;
    doc.setFont("helvetica", "bold"); doc.setFontSize(S.tit); doc.setTextColor(17, 17, 17);
    yy += LH(S.tit) * 0.15;
    doc.text(b.tit, x, yy); yy += LH(S.tit) * b.tit.length + 1.5;
    if (b.rot) {
      doc.setFont("helvetica", "bold"); doc.setFontSize(S.meta); doc.setTextColor(150, 120, 40);
      doc.text("RESUMO AUTOMÁTICO", x, yy); yy += LH(S.meta) + 0.6;
    }
    doc.setFont("helvetica", "normal"); doc.setFontSize(S.tre); doc.setTextColor(48, 54, 61);
    doc.text(b.tre, x, yy); yy += LH(S.tre) * (b.tre.length - 1) + 3;
    // botão grande e tocável
    const bx = x, by = yy, bW = CW - 2 * P - 1.5, bH = 9;
    doc.setFillColor(...PRETO); doc.roundedRect(bx, by, bW, bH, 2, 2, "F");
    doc.setFont("helvetica", "bold"); doc.setFontSize(S.btn); doc.setTextColor(...OURO);
    doc.text("Abrir publicação oficial  >", bx + bW / 2, by + 5.9, { align: "center" });
    doc.link(bx, by, bW, bH, { url: b.r.link });
    y += b.h + 4;
  }
  if (semHoje) {
    secao("EDIÇÃO DE HOJE", br(dia.data));
    doc.setFont("helvetica", "normal"); doc.setFontSize(10); doc.setTextColor(...CINZA);
    doc.text("Nenhuma publicação nesta edição.", M + 1, y + 5);
  }
  doc.setFont("helvetica", "normal"); doc.setFontSize(7); doc.setTextColor(...CINZA);
  doc.text(doc.splitTextToSize("Gerado automaticamente a partir de diariooficial.abc.go.gov.br. Confira sempre o texto oficial.", CW), W / 2, H - 9, { align: "center" });
  doc.setProperties({ title: `Clipping DOE-GO · Polícia Civil · ${br(dia.data)}` });
  return doc;
}

/* PDF para computador/impressão: A4, várias páginas */
function gerarPDFA4(JsPDF, dia, res, brasao, ant, fmt) {
  const { itens, semHoje } = secoes(dia, res, ant);
  const F = Object.assign({ W: 210, H: 297, M: 15, tit: 10, tre: 9, lnk: 8.5, titulo: 15, max: 420 }, fmt || {});
  const doc = new JsPDF({ unit: "mm", format: [F.W, F.H] });
  const W = F.W, H = F.H, M = F.M, CW = W - 2 * M, P = 4, TW = CW - 2 * P - 2;
  const OURO = [191, 163, 90], PRETO = [10, 10, 10], AZ = [11, 61, 145], CINZA = [93, 102, 115], LINHA = [222, 225, 230];
  const LH = pt => pt * 0.3528 * 1.3;
  const S = { meta: 7.5, tit: F.tit, tre: F.tre, lnk: F.lnk };
  let pag = 1;
  const rodape = () => {
    doc.setFont("helvetica", "normal"); doc.setFontSize(7.5); doc.setTextColor(...CINZA);
    doc.text(doc.splitTextToSize("Gerado automaticamente a partir de diariooficial.abc.go.gov.br. Confira sempre o texto oficial.", CW - 15)[0], M, H - 10);
    doc.text(`pág. ${pag}`, W - M, H - 10, { align: "right" });
  };
  const miniCab = () => {
    doc.setFillColor(...PRETO); doc.rect(0, 0, W, 12, "F");
    doc.setFillColor(...OURO); doc.rect(0, 12, W, 0.8, "F");
    doc.setFont("helvetica", "bold"); doc.setFontSize(9); doc.setTextColor(255, 255, 255);
    doc.text(`Clipping DOE-GO · Polícia Civil do Estado de Goiás · ${br(dia.data)}`, M, 7.8);
  };
  // cabeçalho da 1ª página (compacto)
  doc.setFillColor(...PRETO); doc.rect(0, 0, W, 26, "F");
  doc.setFillColor(...OURO); doc.rect(0, 26, W, 0.8, "F");
  let X = M;
  if (brasao) { doc.addImage(brasao, "PNG", M, 3.5, 14.3, 19); X = M + 18.5; }
  doc.setTextColor(255, 255, 255);
  doc.setFont("helvetica", "normal"); doc.setFontSize(7); doc.text("CLIPPING · DIÁRIO OFICIAL DO ESTADO DE GOIÁS", X, 8.5);
  doc.setFont("helvetica", "bold"); doc.setFontSize(F.titulo); doc.text("Polícia Civil do Estado de Goiás", X, 15.5);
  doc.setFont("helvetica", "normal"); doc.setFontSize(9); doc.text(`Edição nº ${dia.numero}  ·  ${extenso(dia.data)}`, X, 21.5);
  const total = itens.length;
  const badge = total ? `${total} publicação(ões)` : "Nada encontrado";
  doc.setFont("helvetica", "bold"); doc.setFontSize(8);
  const bw = doc.getTextWidth(badge) + 6;
  doc.setFillColor(...OURO); doc.roundedRect(W - M - bw, 18, bw, 5, 2.5, 2.5, "F");
  doc.setTextColor(17, 17, 17); doc.text(badge, W - M - bw + 3, 21.5);
  rodape();
  let y = 33;
  const novaPagina = () => { doc.addPage(); pag++; miniCab(); rodape(); y = 20; };

  if (res.length) {
    const td = pdfSafe(dia.destaque || destaqueSimples(res));
    doc.setFont("helvetica", "bold"); doc.setFontSize(10);
    const linhas = doc.splitTextToSize(td, CW - 2 * P);
    const h = P + LH(S.meta) + 1 + LH(10) * linhas.length + P - 3;
    doc.setFillColor(255, 248, 225); doc.setDrawColor(...OURO); doc.setLineWidth(0.5);
    doc.roundedRect(M, y, CW, h, 2.5, 2.5, "FD");
    let yy = y + P + LH(S.meta) * 0.8;
    doc.setFontSize(S.meta); doc.setTextColor(150, 120, 40); doc.text("DESTAQUE DO DIA", M + P, yy);
    yy += LH(S.meta) + 1; doc.setFontSize(10); doc.setTextColor(17, 17, 17); doc.text(linhas, M + P, yy);
    y += h + 5;
  } else if (!itens.length) {
    doc.setFont("helvetica", "normal"); doc.setFontSize(12); doc.setTextColor(...CINZA);
    doc.text("Nenhuma publicação relacionada aos termos de busca nesta edição.", W / 2, 80, { align: "center" });
  }
  const secao = (t1, t2) => {
    if (y + 30 > H - 18) novaPagina();
    doc.setFont("helvetica", "bold"); doc.setFontSize(9.5); doc.setTextColor(17, 17, 17);
    doc.text(t1, M + 1, y + 5); const w1 = doc.getTextWidth(t1);
    doc.setFont("helvetica", "normal"); doc.setFontSize(8); doc.setTextColor(...CINZA);
    doc.text(t2, M + 1 + w1 + 4, y + 5);
    doc.setFillColor(...OURO); doc.rect(M, y + 7, CW, 0.5, "F");
    y += 10;
  };
  itens.forEach(({ r, sec }, i) => {
    if (sec) secao(...sec);
    doc.setFont("helvetica", "normal"); doc.setFontSize(S.meta);
    const meta = pdfSafe(`${r.assunto}  ·  ${r.orgao}${r.pag ? " · pág. " + r.pag : ""}${r.sup ? " · Suplemento" : ""}`);
    doc.setFont("helvetica", "bold"); doc.setFontSize(S.tit);
    const tit = doc.splitTextToSize(pdfSafe(`${i + 1}. ${r.ato}`), TW);
    doc.setFont("helvetica", "normal"); doc.setFontSize(S.tre);
    let tr = pdfSafe(r.resumo || r.trecho); if (tr.length > F.max) tr = tr.slice(0, tr.lastIndexOf(" ", F.max)) + " ...";
    const tre = doc.splitTextToSize(tr, TW);
    const rot = r.resumo ? 1 : 0;
    const h = P + LH(S.meta) + 1.5 + LH(S.tit) * tit.length + 1 + rot * (LH(S.meta) + 0.6) + LH(S.tre) * tre.length + 2 + LH(S.lnk) + P - 2;
    if (y + h > H - 18) novaPagina();
    doc.setDrawColor(...LINHA); doc.setLineWidth(0.3); doc.setFillColor(255, 255, 255);
    doc.roundedRect(M, y, CW, h, 2, 2, "FD");
    doc.setFillColor(...OURO); doc.rect(M, y + 2, 1.4, h - 4, "F");
    const x = M + P + 2;
    let yy = y + P + LH(S.meta) * 0.6;
    doc.setFont("helvetica", "normal"); doc.setFontSize(S.meta); doc.setTextColor(...CINZA);
    doc.text(doc.splitTextToSize(meta, TW)[0], x, yy); yy += LH(S.meta) + 1.5;
    doc.setFont("helvetica", "bold"); doc.setFontSize(S.tit); doc.setTextColor(17, 17, 17);
    doc.text(tit, x, yy); yy += LH(S.tit) * tit.length + 1;
    if (rot) { doc.setFont("helvetica", "bold"); doc.setFontSize(S.meta); doc.setTextColor(150, 120, 40); doc.text("RESUMO AUTOMÁTICO", x, yy); yy += LH(S.meta) + 0.6; }
    doc.setFont("helvetica", "normal"); doc.setFontSize(S.tre); doc.setTextColor(48, 54, 61);
    doc.text(tre, x, yy); yy += LH(S.tre) * tre.length + 2;
    doc.setFont("helvetica", "bold"); doc.setFontSize(S.lnk); doc.setTextColor(...AZ);
    const lt = "Abrir publicação oficial >";
    doc.textWithLink(lt, x, yy, { url: r.link });
    doc.setDrawColor(...AZ); doc.setLineWidth(0.25); doc.line(x, yy + 0.8, x + doc.getTextWidth(lt), yy + 0.8);
    y += h + 3;
  });
  if (semHoje) {
    secao("EDIÇÃO DE HOJE", br(dia.data));
    doc.setFont("helvetica", "normal"); doc.setFontSize(10.5); doc.setTextColor(...CINZA);
    doc.text("Nenhuma publicação nesta edição.", M + 1, y + 4);
  }
  doc.setProperties({ title: `Clipping DOE-GO · Polícia Civil · ${br(dia.data)}` });
  return doc;
}

/* Destaque sem IA (reserva): conta os atos por assunto */
function destaqueSimples(res) {
  if (!res.length) return "";
  const c = {}; res.forEach(r => (c[r.assunto] = (c[r.assunto] || 0) + 1));
  const nomes = { "Aposentadoria/pensão": ["aposentadoria/pensão", "aposentadorias/pensões"], "Curso/capacitação": ["ato de curso/capacitação", "atos de curso/capacitação"],
    "Nomeação/posse": ["nomeação/posse", "nomeações/posses"], "Exoneração": ["exoneração", "exonerações"], "Gratificação/função": ["ato de gratificação", "atos de gratificação"],
    "Remoção/lotação": ["remoção/lotação", "remoções/lotações"], "Licitação/contrato": ["licitação/contrato", "licitações/contratos"], "Verbas/benefícios": ["ato sobre verbas/benefícios", "atos sobre verbas/benefícios"], "Lei": ["lei", "leis"], "Decreto": ["decreto", "decretos"], "Orçamento/crédito": ["ato de orçamento/crédito", "atos de orçamento/crédito"],
    "Disciplinar": ["ato disciplinar", "atos disciplinares"], "Convênio/cooperação": ["convênio/cooperação", "convênios/cooperações"], "Vacância": ["vacância", "vacâncias"], "Outros atos": ["outro ato", "outros atos"] };
  const partes = Object.entries(c).sort((a, b) => b[1] - a[1]).map(([k, n]) => `${n} ${(nomes[k] || [k, k])[n > 1 ? 1 : 0]}`);
  return "Hoje: " + (partes.length > 1 ? partes.slice(0, -1).join(", ") + " e " + partes.at(-1) : partes[0]) + ".";
}

function textoWhatsApp(dia, res, ant) {
  const curto = (t, n) => (t.length > n ? t.slice(0, t.lastIndexOf(" ", n)) + "…" : t);
  const { itens, semHoje } = secoes(dia, res, ant);
  const EMO = { "LEGISLAÇÃO ESTADUAL": "📜", "SAIU DEPOIS DO ÚLTIMO CLIPPING": "🌙", "EDIÇÃO DE HOJE": "📰" };
  const L = [
    "📰 *CLIPPING DOE-GO*",
    "*Polícia Civil do Estado de Goiás*",
    `🗓️ ${br(dia.data)} · Edição nº ${dia.numero}`,
    "",
  ];
  const item = (r, n) => {
    L.push("━━━━━━━━━━", "");
    L.push(`*${n}. ${r.ato}*`);
    L.push(`🏷️ ${r.assunto} · ${r.orgao}${r.pag ? " · pág. " + r.pag : ""}${r.sup ? " · Suplemento" : ""}`);
    L.push(r.resumo ? `📝 ${r.resumo}` : `📄 _${curto(r.trecho, 280)}_`);
    L.push(`🔗 ${r.link}`, "");
  };
  if (res.length) L.push(`📌 *Destaque do dia:* ${dia.destaque || destaqueSimples(res)}`, "");
  let n = 0;
  itens.forEach(({ r, sec }) => {
    if (sec) L.push(`${EMO[sec[0]] || "▪️"} *${sec[0]}* (${sec[1]})`, "");
    item(r, ++n);
  });
  if (semHoje) L.push(`📰 *EDIÇÃO DE HOJE* (${br(dia.data)})`, "", "Nenhuma publicação nesta edição.", "");
  if (!itens.length) L.push("Nenhuma publicação relacionada à Polícia Civil nesta edição.", "");
  L.push("━━━━━━━━━━", "_Gerado automaticamente a partir do Diário Oficial. Confira sempre o texto oficial._");
  return L.join("\n");
}

if (typeof module !== "undefined") { try { usarRegras(require("./regras.json")); } catch (e) {} }
if (typeof module !== "undefined") module.exports = { secoes, usarRegras, filtrar, gerarPDF, gerarPDFA4, textoWhatsApp, destaqueSimples };

/* ---------- Interface ---------- */
if (typeof document !== "undefined") {
  const $ = id => document.getElementById(id);
  const CHAVE = "clipping-pcgo-termos";
  let termos, dia = null, res = [], datas = [], anterior = null, ant = null;
  try { termos = JSON.parse(localStorage.getItem(CHAVE)) || TERMOS_PADRAO.slice(); } catch (e) { termos = TERMOS_PADRAO.slice(); }
  const salvar = () => { try { localStorage.setItem(CHAVE, JSON.stringify(termos)); } catch (e) {} };

  /* Publicações tiradas do clipping: guardadas por edição (data), só neste aparelho */
  const CHAVE_OC = "clipping-pcgo-ocultos";
  let ocultos = {}, verOcultos = true;
  try { ocultos = JSON.parse(localStorage.getItem(CHAVE_OC)) || {}; } catch (e) { ocultos = {}; }
  const ocSet = () => new Set(ocultos[dia.data] || []);
  function alternarOculto(id) {
    const s = ocSet(); s.has(id) ? s.delete(id) : s.add(id);
    if (s.size) ocultos[dia.data] = [...s]; else delete ocultos[dia.data];
    // limpa marcações de edições com mais de 15 dias
    const lim = new Date(Date.now() - 15 * 864e5).toISOString().slice(0, 10);
    for (const d of Object.keys(ocultos)) if (d < lim) delete ocultos[d];
    try { localStorage.setItem(CHAVE_OC, JSON.stringify(ocultos)); } catch (e) {}
    render();
  }
  /* O que vai para o PDF e o texto: sem as marcadas; destaque refeito se tirou alguma */
  function selecao() {
    const s = ocSet(), vis = r => !s.has(r.id);
    const resV = res.filter(vis);
    const antV = ant ? { ...ant, res: ant.res.filter(vis), leg: ant.leg.filter(vis) } : null;
    const tirouHoje = resV.length < res.length;
    const diaV = tirouHoje ? { ...dia, destaque: "" } : dia;
    return { diaV, resV, antV };
  }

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
    const todos = filtrar(dia, termos);
    res = todos.filter(r => !r.leg);
    const antTodos = anterior ? filtrar(anterior, termos).filter(r => r.sup) : [];
    ant = { data: anterior ? anterior.data : null, res: antTodos.filter(r => !r.leg), leg: [...todos.filter(r => r.leg), ...antTodos.filter(r => r.leg)] };
    $("sub").textContent = `Edição nº ${dia.numero} · ${extenso(dia.data)}`;
    // aviso para não mandar a edição de ontem achando que é a de hoje
    const hoje = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(new Date());
    const aviso = dia.data !== hoje && datas[0] === dia.data
      ? `<div class="aviso">⚠️ A edição de hoje (${br(hoje)}) ainda não saiu ou não foi coletada. Você está vendo a de ${br(dia.data)}.</div>` : "";
    const oc = ocSet(), { diaV, resV, antV } = selecao();
    const nOc = [...ant.leg, ...ant.res, ...res].filter(r => oc.has(r.id)).length;
    $("resumo").innerHTML = aviso + (resV.length ? `<div class="destaque"><span>Destaque do dia</span>${esc(diaV.destaque || destaqueSimples(resV))}</div>` : "")
      + esc(`${resV.length + antV.res.length + antV.leg.length} publicação(ões) no clipping, entre ${dia.atos.length} atos da edição.`)
      + (nOc ? ` <span class="ocultas">${nOc} fora do clipping · <button type="button" class="link-oc" id="verOc">${verOcultos ? "esconder" : "mostrar"}</button></span>` : "");
    const card = r => {
      const fora = oc.has(r.id);
      if (fora && !verOcultos) return "";
      return `<article class="card${fora ? " fora" : ""}">
      <button type="button" class="olho" data-oc="${esc(r.id)}" aria-pressed="${fora}" title="${fora ? "Voltar para o clipping" : "Tirar do clipping (PDF e texto)"}" aria-label="${fora ? "Voltar para o clipping" : "Tirar do clipping"}">${fora ? "🙈" : "👁"}</button>
      <div class="org">${fora ? `<span class="tag tag-fora">fora do clipping</span>` : ""}<span class="tag">${esc(r.assunto)}</span>${esc(r.orgao)}${r.pag ? " · pág. " + esc(r.pag) : ""}${r.sup ? " · Suplemento" : ""}</div>
      <div class="ato">${esc(r.ato)}</div>
      ${r.resumo ? `<p class="resumo-ia"><span>Resumo automático</span>${esc(r.resumo)}</p>` : ""}
      <p class="trecho">${destacar(r.trecho)}</p>
      <a href="${esc(r.link)}" target="_blank" rel="noopener">Abrir publicação oficial ↗</a> <a class="sec" href="${esc(r.linkEdicao)}" target="_blank" rel="noopener">ver na edição</a></article>`;
    };
    const ICO = { "LEGISLAÇÃO ESTADUAL": "📜 Legislação estadual", "SAIU DEPOIS DO ÚLTIMO CLIPPING": "🌙 Saiu depois do último clipping", "EDIÇÃO DE HOJE": "Edição de hoje" };
    const { itens, semHoje } = secoes(dia, res, ant);
    $("lista").innerHTML = itens.map(({ r, sec }) => (sec ? `<h2 class="secao">${ICO[sec[0]]} <small>${esc(sec[1])}</small></h2>` : "") + card(r)).join("")
      + (semHoje ? `<h2 class="secao">Edição de hoje <small>${br(dia.data)}</small></h2><div class="vazio">Nenhuma publicação nesta edição.</div>` : "")
      + (itens.length ? "" : `<div class="vazio">Nenhuma publicação com esses termos nesta edição.</div>`);
  }

  $("lista").addEventListener("click", e => {
    const b = e.target.closest("button[data-oc]"); if (b) alternarOculto(b.dataset.oc);
  });
  $("resumo").addEventListener("click", e => {
    if (e.target.id === "verOc") { verOcultos = !verOcultos; render(); }
  });

  async function carregar(data) {
    $("lista").innerHTML = `<div class="vazio">Carregando edição de ${br(data)}…</div>`;
    const r = await fetch(`dados/${data}.json`, { cache: "no-cache" });
    if (!r.ok) { $("lista").innerHTML = `<div class="vazio">Não foi possível carregar a edição de ${br(data)}. Recarregue a página.</div>`; return; }
    dia = await r.json();
    const prev = datas[datas.indexOf(data) + 1];
    anterior = null;
    if (prev) { try { anterior = await (await fetch(`dados/${prev}.json`, { cache: "no-cache" })).json(); } catch (e) {} }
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

  async function baixarPDF(formato) {
    if (!dia) return;
    const J = window.jspdf.jsPDF, b = await brasaoDataURL();
    const { diaV, resV, antV } = selecao();
    const doc = formato === "celular" ? gerarPDF(J, diaV, resV, b, antV) : gerarPDFA4(J, diaV, resV, b, antV);
    // ex.: clipping-pcgo-2026-12-16-edicao-24927-celular.pdf
    const nome = `clipping-pcgo-${dia.data}-edicao-${dia.numero}-${formato}.pdf`;
    const arquivo = new File([doc.output("blob")], nome, { type: "application/pdf" });
    if (navigator.canShare && navigator.canShare({ files: [arquivo] }) && matchMedia("(pointer:coarse)").matches) {
      try { await navigator.share({ files: [arquivo], title: nome }); return; } catch (e) { if (e.name === "AbortError") return; }
    }
    doc.save(nome);
  }
  $("pdf").addEventListener("click", () => baixarPDF("celular"));
  $("pdfA4").addEventListener("click", () => baixarPDF("computador"));

  $("copiar").addEventListener("click", async () => {
    if (!dia) return; const b = $("copiar");
    try { await navigator.clipboard.writeText((({ diaV, resV, antV }) => textoWhatsApp(diaV, resV, antV))(selecao())); b.textContent = "Copiado ✓"; }
    catch (e) { b.textContent = "Não foi possível copiar"; }
    setTimeout(() => (b.textContent = "Copiar texto"), 2500);
  });

  async function mostrarColeta() {
    try {
      const st = await (await fetch("dados/status.json", { cache: "no-cache" })).json();
      const t = new Date(st.ultima_coleta); if (isNaN(t)) return;
      const f = new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" }).formatToParts(t);
      const p = Object.fromEntries(f.map(x => [x.type, x.value]));
      const atraso = Date.now() - t.getTime() > 26 * 3600 * 1000;
      const foraDoAr = (st.erros_coleta || []).length > 0;
      const el = $("coleta");
      el.querySelector("span").textContent = `Última coleta em ${p.day}/${p.month}/${p.year} às ${p.hour}h${p.minute}` + (atraso ? " · robô atrasado" : foraDoAr ? " · Diário Oficial não respondeu, nova tentativa na próxima rodada" : "");
      el.classList.toggle("atraso", atraso || foraDoAr); el.hidden = false;
    } catch (e) {}
  }

  // termos novos que entram também para quem já tinha salvo a própria lista
  const NOVOS = { 2: ["Policial Civil", "Policiais Civis"] };
  function migrarTermos(versao) {
    let v = +(localStorage.getItem(CHAVE + "-v") || 1);
    if (localStorage.getItem(CHAVE)) {
      for (; v < versao; v++) for (const t of NOVOS[v + 1] || []) if (!termos.some(x => norm(x) === norm(t))) termos.push(t);
      salvar();
    }
    try { localStorage.setItem(CHAVE + "-v", String(versao)); } catch (e) {}
  }

  (async () => {
    try {
      const j = await (await fetch("regras.json", { cache: "no-cache" })).json();
      usarRegras(j);
      if (j.verbas_rotulos) {
        $("chipsVerbas").innerHTML = j.verbas_rotulos.map(t => `<span class="chip fixo">${esc(t)}</span>`).join("");
        $("auto").hidden = false;
      }
      if (!localStorage.getItem(CHAVE)) termos = j.termos_padrao.slice();
      TERMOS_PADRAO = j.termos_padrao.slice();
      migrarTermos(j.versao || 1);
    } catch (e) { /* sem regras: filtra só pelos termos */ }
    chips();
    mostrarColeta();
    try {
      const idx = await (await fetch("dados/indice.json", { cache: "no-cache" })).json();
      datas = idx.datas;
      $("data").innerHTML = idx.datas.map(d => `<option value="${d}">${br(d)}</option>`).join("");
      if (idx.datas.length) await carregar(idx.datas[0]);
      else $("lista").innerHTML = `<div class="vazio">Ainda não há edições coletadas.</div>`;
    } catch (e) {
      $("sub").textContent = "Não foi possível carregar os dados.";
    }
  })();
}
