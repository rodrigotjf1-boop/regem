// ROTEIRO — Vencimentos, fases V1 e V3 (protótipo `mockups/regem-vencimentos.html`, VD-1 a VD-9; migs 602 e 605). A API é
// simulada (nada de banco nem de loja real; os nomes são de exemplo). Confere:
//  • a lista "Papéis e prazos": o título com a contagem, as situações com o número que o SERVIDOR contou, cada linha com as
//    duas datas (o último dia seguro com "passou há"/"faltam", o vencimento ou "Sem validade"/"—"), o papel de saúde só com
//    a pessoa; as situações, a busca, o tipo e a loja indo ao servidor; o vazio filtrado com "Limpar os filtros";
//  • a gaveta do papel: a faixa da situação, o papel (número, órgão, as duas datas, "a DMS sugere"), o arquivo, quem cuida e
//    quem abre, os papéis anteriores e "O que aconteceu"; "Estou resolvendo", "Abrir pedido de manutenção", "Já renovei" (a
//    baixa só com o comprovante e a data nova, o multipart que sai, o papel novo aberto) e "Apagar" (o DELETE no id); o erro
//    da gaveta com "Tentar de novo";
//  • "Guardar um papel": o que falta no rodapé, a folga que acompanha o tipo, a prévia do último dia seguro, o corpo que sai
//    (só os campos preenchidos e o arquivo), o papel reservado que nasce em "Só presidente e C&O", o papel de saúde só com a
//    pessoa e a data (sem o arquivo — VD-9);
//  • a foto primeiro (fase V2): a loja antes, "Tirar foto" (a câmera) e "Escolher arquivo", "Lendo o papel…", os campos com o
//    que a foto mostrou e "Li … Confira com ele na mão", a leitura que NÃO grava nada (só a loja e a foto vão), o "Guardar" com
//    o conferido e a foto junto; a foto que não deu (sem a data, não é um papel da loja, a leitura parada) com "Tirar outra
//    foto" e "Digitar os campos"; o papel de saúde lido, que tira a foto da gaveta; o reservado lido pelo gerente; o erro da
//    leitura; "Não tenho o papel aqui"; e o link `?papel=` do Mister abrindo a gaveta do papel;
//  • "Editar" com o registro JÁ SALVO, os valores como voltam do banco (ERR-227): cada campo carregado, a data e a folga que
//    cabem no campo, e o PUT só com o que mudou (V16);
//  • "O que esta loja precisa ter": a loja escolhida antes da lista, as marcas indo ao servidor, "Guardar o papel" que abre o
//    guardar com a loja e o tipo;
//  • a regra da cidade (V3): o prazo, onde vale, a conferência e a norma com o endereço oficial na gaveta do papel, no guardar e
//    na lista do que a loja precisa ter; a folga sugerida que acompanha a loja e o tipo só enquanto a pessoa não mexeu; "Usar
//    esta data" na baixa, sem preencher nada sozinha; o papel sem regra e a loja sem cidade dizem por quê;
//  • os estados: carregando, erro com "Tentar de novo" (a lista e as opções) e o vazio com os dois caminhos;
//  • o gerente: sem os papéis reservados nem o tipo deles, sem "Apagar" e sem "Quem abre o arquivo", com a dica;
//  • as 16 larguras: a lista, uma situação ligada, a gaveta do papel, "Já renovei" e "Apagar" por cima dela, "Editar", o
//    guardar (comum e de saúde), "O que esta loja precisa ter", os três estados e a vista do gerente — cada peça ABERTA na
//    hora da medida (ERR-347), sem barra para o lado, nada fora da janela, nenhum texto vazando ou esmagado (V45, ERR-1748,
//    ERR-1822: as linhas contadas pelo Range) e o Esc fechando só a de cima (ERR-275); e a troca de largura com o diálogo
//    aberto (ERR-347).
import { responder, tokenFalso, umaLinha } from './comum.mjs';

const PRESIDENTE = tokenFalso({ cat: 'presidente', perfil: 'presidente', nome: 'Marcos Exemplo' });
const GERENTE = tokenFalso({ cat: 'gerente', perfil: 'gerente', nome: 'Elaine Exemplo' });
const FOTOS = [375, 1280];
const HOJE = '2026-12-21';
const AGORA = '2026-12-21T13:00:00.000Z';

// As regras da cidade como o servidor manda à loja (só a que está valendo; a folga nula = a do tipo).
const regra = (r) => ({ onde: 'Brasil', prazoTipo: 'meses', prazo: '12 meses', folga: 30, norma: 'Ipem-PR e Inmetro, manutenção de extintores', normaUrl: 'https://norma.exemplo.test/extintores', observacao: null, conferidaEm: '2026-12-21', proxima: '2027-12-21', ...r });
const DO_BRASIL = {
  extintores: regra({ observacao: 'Além da manutenção de 12 meses, o cilindro é testado a cada 5 anos.' }),
};
const DO_RIO = {
  ...DO_BRASIL,
  // A folga da regra (20) é outra que a do tipo (15): prova que a da cidade vence.
  caixa_dagua: regra({ onde: 'Rio de Janeiro, RJ', prazo: '6 meses', folga: 20, norma: 'RDC 216/2004, item 4.4.4', normaUrl: 'https://norma.exemplo.test/rdc-216-de-2004/um-endereco-bem-comprido-para-ver-a-quebra-da-linha', proxima: '2027-06-21' }),
  licenca_sanitaria: regra({ onde: 'Rio de Janeiro, RJ', prazoTipo: 'ultimo_dia_util', prazo: 'Último dia útil de abril', folga: 60, norma: 'Decreto Rio 57.501/2026, art. 9º, § 1º', proxima: '2027-04-30' }),
  avcb: regra({ onde: 'RJ (estado)', prazo: '5 anos', folga: 90, norma: 'Regularização no Corpo de Bombeiros Militar do Estado', normaUrl: null, proxima: '2031-12-21' }),
};
const LOJAS = [
  { id: 'u1', nome: 'Loja Centro', hoje: HOJE, cidade: 'Rio de Janeiro, RJ', regras: DO_RIO },
  { id: 'u2', nome: 'Loja Avenida Principal', hoje: HOJE, cidade: 'Niterói, RJ', regras: { ...DO_BRASIL, avcb: DO_RIO.avcb } },
];
const SEM_CIDADE = 'O Regem não sabe a cidade desta loja, e sem ela nenhuma regra entra na conta. A cidade sai de Financeiro › Configuração ou do endereço em Configurações › Loja.';
const SEM_REGRA = 'Ainda não há regra da DMS para este papel aqui: vale a data escrita no papel.';
const COM_NORMA = ['licenca', 'seguranca', 'higiene', 'taxa'];
/** A regra e o porquê de não haver, como o serviço devolve (contrato, seguro e saúde não têm nem uma coisa nem outra). */
function regraDe(S, lojaId, tipo) {
  if (!COM_NORMA.includes(tipoDe(tipo).categoria)) return { regra: null, semRegra: null };
  if (S.semCidade) return { regra: null, semRegra: 'O Regem não sabe a cidade desta loja: vale a data escrita no papel.' };
  const r = lojaDe(lojaId).regras[tipo] ?? null;
  return { regra: r, semRegra: r ? null : SEM_REGRA };
}
const PESSOAS = [
  { id: 'c1', nome: 'Ana Exemplo', unidadeId: 'u1' },
  { id: 'c2', nome: 'Bruno Exemplo de Souza Albuquerque', unidadeId: 'u2' },
  { id: 'c3', nome: 'Carla Exemplo', unidadeId: null },
];
// A tabela da DMS (a mesma de `vencimentos.regras.ts`).
const TIPOS = [
  { tipo: 'alvara', nome: 'Alvará de funcionamento', categoria: 'licenca', folga: 60, precisa: 'Alvará de funcionamento' },
  { tipo: 'avcb', nome: 'Licença dos bombeiros (AVCB)', categoria: 'licenca', folga: 90, precisa: 'Licença dos bombeiros' },
  { tipo: 'licenca_sanitaria', nome: 'Licença sanitária', categoria: 'licenca', folga: 60, precisa: 'Licença sanitária' },
  { tipo: 'caixa_dagua', nome: "Limpeza da caixa-d'água", categoria: 'higiene', folga: 15, precisa: "Limpeza da caixa-d'água" },
  { tipo: 'pragas', nome: 'Controle de pragas', categoria: 'higiene', folga: 15, precisa: 'Controle de pragas' },
  { tipo: 'extintores', nome: 'Extintores', categoria: 'seguranca', folga: 30, precisa: 'Extintores' },
  { tipo: 'pmoc', nome: 'Plano do ar-condicionado (PMOC)', categoria: 'higiene', folga: 30, precisa: 'Plano do ar-condicionado (PMOC)' },
  { tipo: 'mesa_calcada', nome: 'Autorização de mesa na calçada', categoria: 'licenca', folga: 30, precisa: 'Autorização de mesa na calçada' },
  { tipo: 'ecad', nome: 'Música na loja (Ecad)', categoria: 'taxa', folga: 15, precisa: 'Música na loja (Ecad)' },
  { tipo: 'coifa', nome: 'Limpeza da coifa e do duto', categoria: 'seguranca', folga: 30 },
  { tipo: 'gas', nome: 'Mangueira e regulador do gás', categoria: 'seguranca', folga: 30 },
  { tipo: 'curso_cozinha', nome: 'Curso do responsável pela cozinha', categoria: 'higiene', folga: 30 },
  { tipo: 'termometro', nome: 'Calibração do termômetro', categoria: 'higiene', folga: 30 },
  { tipo: 'taxa_prefeitura', nome: 'Taxa anual da prefeitura', categoria: 'taxa', folga: 15 },
  { tipo: 'seguro', nome: 'Seguro', categoria: 'contrato_seguro', folga: 30 },
  { tipo: 'aluguel', nome: 'Contrato do aluguel', categoria: 'contrato_seguro', folga: 90 },
  { tipo: 'auto_infracao', nome: 'Auto de infração', categoria: 'auto_infracao', folga: 5 },
  { tipo: 'socio', nome: 'Papel de sócio', categoria: 'socio', folga: 30 },
  { tipo: 'saude', nome: 'Papel de saúde', categoria: 'saude', folga: 15 },
  { tipo: 'outro', nome: 'Outro papel', categoria: 'outro', folga: 30 },
];
const CATEGORIAS = [
  { id: 'licenca', nome: 'Licença' },
  { id: 'seguranca', nome: 'Segurança' },
  { id: 'higiene', nome: 'Higiene' },
  { id: 'taxa', nome: 'Taxa' },
  { id: 'contrato_seguro', nome: 'Contrato e seguro' },
  { id: 'auto_infracao', nome: 'Auto de infração' },
  { id: 'socio', nome: 'Papel de sócio' },
  { id: 'saude', nome: 'Saúde' },
  { id: 'outro', nome: 'Outro' },
];
const RESERVADAS = ['contrato_seguro', 'auto_infracao', 'socio'];

// ── as contas de data do papel (as mesmas de `partes.ts` e do servidor) ──────────────────────────────────────────────
const diaDoCalendario = (iso) => {
  const [a, m, d] = iso.split('-').map(Number);
  return Date.UTC(a, m - 1, d) / 86_400_000;
};
const somarDias = (iso, n) => new Date((diaDoCalendario(iso) + n) * 86_400_000).toISOString().slice(0, 10);
const dataCheia = (iso) => (iso ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}` : '—');
/** A situação — a mesma ordem do `sqlSituacao` do servidor. */
function situacaoDe(p) {
  if (p.marca === 'faltando') return 'faltando';
  if (!p.venceEm) return 'em_dia';
  if (p.andamentoDesde) return 'andamento';
  if (p.venceEm < HOJE) return 'vencido';
  const seguro = somarDias(p.venceEm, -p.folgaDias);
  if (seguro < HOJE) return 'passou';
  if (seguro <= somarDias(HOJE, 30)) return 'chegando';
  return 'em_dia';
}

const papel = (p) => ({
  unidadeId: 'u1', numero: null, orgao: null, observacao: null, colaboradorId: null, venceEm: null, marca: 'guardado', quemAbre: 'loja',
  quemCuidaId: null, andamentoDesde: null, andamentoPorNome: null, arquivo: null, manutencaoPedida: false, substituidoEm: null,
  historico: [], trilha: [], apagado: false, ...p,
});
const trilha = (acao, frase, quem, em) => ({ acao, frase, quem, em });

/** Os papéis da empresa de exemplo — cada situação da lista, um reservado de cada lado e um de saúde. */
function papeisDeExemplo() {
  return [
    papel({ id: 'p-alv', tipo: 'alvara', categoria: 'licenca', nome: 'Alvará de funcionamento', numero: '2024/000123', orgao: 'Prefeitura', venceEm: '2026-12-10', folgaDias: 60, quemCuidaId: 'c1',
      trilha: [trilha('guardou', 'Guardou o papel com o arquivo.', 'Ana Exemplo', '2025-12-02T14:10:00.000Z')], arquivo: { nome: 'alvara.pdf', mime: 'application/pdf', bytes: 182_000 } }),
    // O registro de valores compridos, como voltam do banco (ERR-227): número com barra e pontos, órgão e observação longos,
    // a folga diferente da que a DMS sugere, dois papéis anteriores e a trilha cheia.
    papel({
      id: 'p-ext', tipo: 'extintores', categoria: 'seguranca', nome: 'Extintores', numero: 'Selo do Inmetro 2026/0045118-77',
      orgao: 'Empresa de recarga e manutenção de extintores de exemplo', observacao: 'Recarga dos 6 extintores do salão e da cozinha; o técnico pede para deixar o acesso ao depósito livre no dia.',
      venceEm: '2027-01-15', folgaDias: 45, quemCuidaId: 'c1', arquivo: { nome: 'extintores-recarga-2026.pdf', mime: 'application/pdf', bytes: 245_760 },
      historico: [
        { id: 'p-ext-2025', venceEm: '2026-01-15', substituidoEm: '2026-01-10T15:00:00.000Z', temArquivo: true, apagado: false },
        { id: 'p-ext-2024', venceEm: '2025-01-15', substituidoEm: '2025-01-08T15:00:00.000Z', temArquivo: true, apagado: true },
      ],
      trilha: [
        trilha('guardou', 'Guardou o papel com o arquivo.', 'Ana Exemplo', '2026-01-10T15:00:00.000Z'),
        trilha('editou', 'Mudou: a folga, o órgão.', 'Marcos Exemplo', '2026-03-02T12:30:00.000Z'),
        trilha('abriu_arquivo', 'Abriu o arquivo.', 'Elaine Exemplo', '2026-11-30T18:45:00.000Z'),
      ],
    }),
    papel({ id: 'p-avcb', unidadeId: 'u2', tipo: 'avcb', categoria: 'licenca', nome: 'Licença dos bombeiros (AVCB)', numero: 'AVCB 2023/0098877-41', orgao: 'Corpo de Bombeiros Militar do Estado',
      venceEm: '2027-03-25', folgaDias: 90, quemCuidaId: 'c2', arquivo: { nome: 'avcb.pdf', mime: 'application/pdf', bytes: 1_572_864 } }),
    papel({ id: 'p-pragas', tipo: 'pragas', categoria: 'higiene', nome: 'Controle de pragas', orgao: 'Dedetizadora de exemplo', venceEm: '2027-01-05', folgaDias: 15, andamentoDesde: '2026-12-18T12:00:00.000Z', andamentoPorNome: 'Ana Exemplo' }),
    papel({ id: 'p-pmoc', unidadeId: 'u2', tipo: 'pmoc', categoria: 'higiene', nome: 'Plano do ar-condicionado (PMOC)', marca: 'faltando', folgaDias: 30,
      trilha: [trilha('precisa_ter', 'Marcou que a loja precisa ter.', 'Marcos Exemplo', '2026-12-15T13:00:00.000Z')] }),
    papel({ id: 'p-seguro', tipo: 'seguro', categoria: 'contrato_seguro', nome: 'Seguro', numero: 'Apólice 77.123.456', orgao: 'Seguradora de exemplo', venceEm: '2027-09-30', folgaDias: 30, quemAbre: 'presidente' }),
    papel({ id: 'p-socio', tipo: 'socio', categoria: 'socio', nome: 'Papel de sócio', folgaDias: 30, quemAbre: 'presidente' }),
    papel({ id: 'p-saude', tipo: 'saude', categoria: 'saude', nome: 'Papel de saúde', colaboradorId: 'c1', venceEm: '2027-02-10', folgaDias: 15 }),
    papel({ id: 'p-ecad', tipo: 'ecad', categoria: 'taxa', nome: 'Música na loja (Ecad)', venceEm: '2027-11-30', folgaDias: 15 }),
  ];
}

const lojaDe = (id) => LOJAS.find((l) => l.id === id);
const pessoaDe = (id) => PESSOAS.find((x) => x.id === id) ?? null;
const tipoDe = (t) => TIPOS.find((x) => x.tipo === t);
function comoNaLista(p) {
  return {
    id: p.id, unidadeId: p.unidadeId, loja: lojaDe(p.unidadeId).nome, tipo: p.tipo, categoria: p.categoria, categoriaNome: CATEGORIAS.find((c) => c.id === p.categoria).nome,
    nome: p.nome, numero: p.numero, orgao: p.orgao, pessoa: p.categoria === 'saude' ? (pessoaDe(p.colaboradorId)?.nome ?? null) : null, venceEm: p.venceEm,
    diaSeguro: p.venceEm ? somarDias(p.venceEm, -p.folgaDias) : null, folgaDias: p.folgaDias, situacao: situacaoDe(p), quemAbre: p.quemAbre, quemCuidaId: p.quemCuidaId,
    quemCuida: pessoaDe(p.quemCuidaId)?.nome ?? null, emAndamento: !!p.andamentoDesde, temArquivo: !!p.arquivo, hoje: HOJE,
  };
}
function comoNoDetalhe(S, p) {
  const l = comoNaLista(p);
  const daCidade = regraDe(S, p.unidadeId, p.tipo);
  const loja = lojaDe(p.unidadeId).nome;
  return {
    ...l, observacao: p.observacao, colaboradorId: p.colaboradorId, folgaDaDms: daCidade.regra?.folga ?? tipoDe(p.tipo)?.folga ?? null, ...daCidade, situacao: p.substituidoEm ? null : l.situacao, marca: p.marca,
    quemAbreNaTela: p.quemAbre === 'presidente' ? 'Só presidente e C&O' : `Presidente, C&O e o gerente da ${loja}`, andamentoDesde: p.andamentoDesde, andamentoPorNome: p.andamentoPorNome,
    arquivo: p.categoria === 'saude' ? null : p.arquivo, manutencaoPedida: p.manutencaoPedida, substituidoEm: p.substituidoEm,
    deOndeVemOPrazo: p.venceEm ? 'A data escrita no papel.' : 'O papel não tem data de vencimento.', historico: p.historico, trilha: p.trilha,
  };
}

/** O corpo do envio: o multipart lido campo a campo (o arquivo vira nome e tamanho) ou o JSON. */
function camposDoEnvio(req) {
  const buf = req.postDataBuffer();
  if (!buf || !buf.length) return {};
  const fronteira = /boundary=(.+)$/.exec(req.headers()['content-type'] ?? '')?.[1];
  if (!fronteira) return JSON.parse(buf.toString('utf8') || '{}');
  const campos = {};
  for (const parte of buf.toString('latin1').split(`--${fronteira}`)) {
    const m = /name="([^"]+)"(?:; filename="([^"]*)")?[\s\S]*?\r\n\r\n([\s\S]*)\r\n$/.exec(parte);
    if (!m) continue;
    campos[m[1]] = m[2] !== undefined ? { arquivo: m[2], bytes: m[3].length } : Buffer.from(m[3], 'latin1').toString('utf8');
  }
  return campos;
}

function servidor(nivel = 'presidente') {
  return {
    nivel, papeis: papeisDeExemplo(), pedidos: [], envios: [], novos: 0,
    // O "precisa" de cada loja (o que não está aqui fica sem marca).
    precisa: { u1: { alvara: 'guardado', extintores: 'guardado', pragas: 'guardado', ecad: 'guardado', mesa_calcada: 'nao_se_aplica' }, u2: { avcb: 'guardado', pmoc: 'faltando' } },
    atrasoLista: 0, falharLista: 0, falharOpcoes: 0, falharDetalhe: 0, vazia: false, semCidade: false,
    // V2: o que cada leitura da foto devolve, na ordem (vazia = o papel lido de exemplo) e a espera dela.
    leituras: [], atrasoLeitura: 0,
  };
}
// V2: o que `POST /vencimentos/ler` devolve (o `paraATela` do servidor). Nada é gravado na leitura.
const LIDO_DE_EXEMPLO = {
  situacao: 'lido', tipo: 'avcb', numero: 'AVCB 000000', orgao: 'Corpo de Bombeiros do Estado', venceEm: '2027-04-18',
  dataEscrita: '18/04/2027', ondeLeu: 'no canto de baixo do papel', motivo: null,
};
const LIDO_SEM_DATA = {
  situacao: 'lido', tipo: 'avcb', numero: 'AVCB 000000', orgao: null, venceEm: null, dataEscrita: null, ondeLeu: null, motivo: 'a parte de baixo saiu tremida',
};
const SAUDE_LIDA = { situacao: 'saude' };
const NAO_E_PAPEL = { situacao: 'nao_e_papel', motivo: 'uma foto de um prato de comida' };
const SEM_LEITURA = { situacao: 'sem_leitura', motivo: 'A empresa chegou ao limite de fotos lidas hoje. Preencha os campos: a foto vai junto ao guardar.' };
const SO_PRESIDENTE = { situacao: 'so_presidente', motivo: 'Contrato, seguro, auto de infração e papel de sócio ficam com o presidente e o C&O. Nada foi guardado.' };
const veOPapel = (S, p) => S.nivel === 'presidente' || (!RESERVADAS.includes(p.categoria) && p.quemAbre === 'loja' && p.unidadeId === 'u1');
function listaDoServidor(S, q) {
  let base = S.vazia ? [] : S.papeis.filter((p) => !p.apagado && !p.substituidoEm && veOPapel(S, p));
  const cat = q.get('categoria');
  const loja = q.get('unidadeId');
  const busca = (q.get('busca') ?? '').toLowerCase();
  if (cat) base = base.filter((p) => p.categoria === cat);
  if (loja) base = base.filter((p) => p.unidadeId === loja);
  if (busca) base = base.filter((p) => [p.nome, p.numero, p.orgao].some((x) => (x ?? '').toLowerCase().includes(busca)));
  const linhas = base.map(comoNaLista);
  const contagens = { todos: linhas.length, vencido: 0, passou: 0, chegando: 0, andamento: 0, faltando: 0, em_dia: 0 };
  for (const l of linhas) contagens[l.situacao]++;
  const sit = q.get('situacao');
  const itens = (sit ? linhas.filter((l) => l.situacao === sit) : linhas).sort(
    (a, b) => (a.diaSeguro ?? '9999').localeCompare(b.diaSeguro ?? '9999') || a.nome.localeCompare(b.nome) || a.id.localeCompare(b.id),
  );
  const lojas = S.nivel === 'presidente' ? LOJAS : [LOJAS[0]];
  return { itens, total: itens.length, contagens, lojas: lojas.map(({ id, nome }) => ({ id, nome })) };
}
function opcoesDoServidor(S) {
  const presidente = S.nivel === 'presidente';
  return {
    nivel: S.nivel,
    lojas: presidente ? LOJAS : [LOJAS[0]],
    tipos: TIPOS.filter((t) => presidente || !RESERVADAS.includes(t.categoria)).map(({ tipo, nome, categoria, folga }) => ({ tipo, nome, categoria, folga, soPresidente: RESERVADAS.includes(categoria) })),
    categorias: CATEGORIAS.filter((c) => presidente || !RESERVADAS.includes(c.id)),
    pessoas: presidente ? PESSOAS : PESSOAS.filter((p) => p.unidadeId !== 'u2'),
    limiteDoArquivo: 10 * 1024 * 1024,
  };
}

// ── as medidas (V45) — as mesmas do `ponto-oficial.mjs` ──────────────────────────────────────────────────────────────
/** Nenhuma barra lateral, nada fora da janela, nenhum texto vazando da própria caixa (ERR-1748), na `main` e nos painéis. */
export const medir = (page) =>
  page.evaluate(() => {
    const achados = [];
    const doc = document.documentElement;
    if (doc.scrollWidth > doc.clientWidth + 1) achados.push(`página ${doc.scrollWidth}>${doc.clientWidth}`);
    for (const el of document.querySelectorAll('body *')) {
      if (!el.getClientRects().length) continue;
      const cs = getComputedStyle(el);
      if ((cs.overflowX === 'auto' || cs.overflowX === 'scroll') && el.scrollWidth > el.clientWidth + 1) {
        if (el.classList.contains('faixa-abas') && window.innerWidth < 640) continue;
        achados.push(`rola ${el.tagName.toLowerCase()}.${String(el.className).slice(0, 50)} ${el.scrollWidth}>${el.clientWidth}`);
      }
    }
    for (const el of document.querySelectorAll('main *, [role="dialog"] *, [role="alertdialog"] *')) {
      if (!el.getClientRects().length || el.closest('.faixa-abas')) continue;
      const r = el.getBoundingClientRect();
      if (r.width > 1 && r.right > window.innerWidth + 1) achados.push(`passa ${el.tagName.toLowerCase()} "${(el.textContent ?? '').trim().slice(0, 24)}" ${Math.round(r.right)}>${window.innerWidth}`);
      const cs = getComputedStyle(el);
      if (
        /^(SPAN|P|B|STRONG|DD|DT|TD|TH|LABEL|H1|H2|H3|A|LI|LEGEND|BUTTON)$/.test(el.tagName) &&
        el.children.length === 0 &&
        el.scrollWidth > el.clientWidth + 1 &&
        cs.overflowX === 'visible' &&
        cs.display !== 'inline' &&
        el.clientWidth > 0 &&
        (el.textContent ?? '').trim()
      )
        achados.push(`vaza "${(el.textContent ?? '').trim().slice(0, 24)}" ${el.scrollWidth}>${el.clientWidth}`);
    }
    for (const d of document.querySelectorAll('[role="dialog"], [role="alertdialog"]')) {
      const r = d.getBoundingClientRect();
      if (r.left < -1 || r.right > window.innerWidth + 1) achados.push(`painel fora da tela ${Math.round(r.left)}..${Math.round(r.right)}`);
    }
    return [...new Set(achados)];
  });

/**
 * Texto esmagado (ERR-1822, LIC-958): (a) a palavra de letras partida em duas linhas — cada pedaço entre hífens: depois do hífen
 * de "e-mail" a quebra é a comum do navegador, como no `conferencia-fiscal.mjs`; (b) 3 linhas ou mais com até 2 palavras
 * por linha — as linhas contadas pelos topos dos retângulos de um `Range` sobre o TEXTO, nunca pela altura da caixa.
 */
export const esmagados = (page, sel) =>
  page.evaluate((s) => {
    const achados = [];
    for (const raiz of document.querySelectorAll(s)) {
      const porElemento = new Map();
      const w = document.createTreeWalker(raiz, NodeFilter.SHOW_TEXT);
      while (w.nextNode()) {
        const t = w.currentNode;
        const el = t.parentElement;
        if (!el || !t.textContent.trim() || !el.getClientRects().length || el.closest('.sr-only') || el.closest('option, select')) continue;
        if (!porElemento.has(el)) porElemento.set(el, []);
        porElemento.get(el).push(t);
      }
      for (const [el, nos] of porElemento) {
        const topos = [];
        let palavras = 0;
        for (const t of nos) {
          const r = document.createRange();
          r.selectNodeContents(t);
          for (const c of r.getClientRects()) if (c.width > 0 && c.height > 0) topos.push(c.top);
          for (const m of t.textContent.matchAll(/\S+/g)) {
            palavras++;
            const limpo = m[0].replace(/^[("“'«]+|[)"”'».,;:!?]+$/g, '');
            if (!/^[A-Za-zÀ-ÿ-]{4,}$/.test(limpo)) continue;
            const ini = m.index + m[0].indexOf(limpo);
            for (const pedaco of limpo.matchAll(/[^-]{2,}/g)) {
              const rr = document.createRange();
              rr.setStart(t, ini + pedaco.index);
              rr.setEnd(t, ini + pedaco.index + pedaco[0].length);
              const tops = [...rr.getClientRects()].filter((c) => c.width > 0).map((c) => Math.round(c.top));
              if (new Set(tops).size > 1) achados.push(`palavra partida "${limpo}"`);
            }
          }
        }
        const altura = parseFloat(getComputedStyle(el).lineHeight) || 18;
        topos.sort((a, b) => a - b);
        let linhas = topos.length ? 1 : 0;
        for (let i = 1; i < topos.length; i++) if (topos[i] - topos[i - 1] > altura / 2) linhas++;
        if (linhas >= 3 && palavras / linhas <= 2) achados.push(`esmagado "${(el.textContent ?? '').trim().slice(0, 30)}" ${linhas} linhas em ${Math.round(el.getBoundingClientRect().width)} px`);
      }
    }
    return [...new Set(achados)];
  }, sel);

/**
 * ERR-227: a data e o número carregados do banco cabem inteiros no campo — a largura do texto mostrado (a data como o
 * navegador a escreve, dd/mm/aaaa) com o preenchimento, a borda e o ícone do calendário ou as setas do número.
 */
export const camposCortados = (page, sel) =>
  page.evaluate((s) => {
    const achados = [];
    const c = document.createElement('canvas').getContext('2d');
    for (const el of document.querySelectorAll(`${s} input[type="date"], ${s} input[type="number"]`)) {
      if (!el.getClientRects().length || !el.value) continue;
      const cs = getComputedStyle(el);
      c.font = `${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
      const [a, m, d] = el.value.split('-');
      const mostrado = el.type === 'date' ? `${d}/${m}/${a}` : el.value;
      const precisa = c.measureText(mostrado).width + parseFloat(cs.paddingLeft) + parseFloat(cs.paddingRight) + parseFloat(cs.borderLeftWidth) + parseFloat(cs.borderRightWidth) + (el.type === 'date' ? 28 : 18);
      if (el.offsetWidth + 0.5 < precisa) achados.push(`campo cortado "${mostrado}" ${el.offsetWidth}<${Math.ceil(precisa)}`);
    }
    return achados;
  }, sel);

/** O texto (uma linha) até ter todos os trechos, ou o prazo. */
export async function chega(loc, trechos, prazo = 8000) {
  const fim = Date.now() + prazo;
  let t = '';
  for (;;) {
    t = ((await loc.textContent({ timeout: 1000 }).catch(() => '')) ?? '').replace(/\s+/g, ' ');
    const faltam = trechos.filter((x) => !t.includes(x));
    if (!faltam.length) return { ok: true, t, faltam };
    if (Date.now() > fim) return { ok: false, t, faltam };
    await new Promise((r) => setTimeout(r, 120));
  }
}
/** Espera uma condição sobre o servidor simulado (o pedido que a tela tem de fazer). */
export async function chegaNoServidor(cond, prazo = 6000) {
  const fim = Date.now() + prazo;
  while (Date.now() < fim) {
    if (cond()) return true;
    await new Promise((r) => setTimeout(r, 80));
  }
  return cond();
}

const PDF = { name: 'comprovante-recarga.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n') };
const FOTO = { name: 'extintor.jpg', mimeType: 'image/jpeg', buffer: Buffer.alloc(1500, 0xff) };
const PAPEL = { name: 'avcb-loja.jpg', mimeType: 'image/jpeg', buffer: Buffer.alloc(1500, 0xff) };
// V2: o link do Mister leva o id do banco (uuid).
const UUID_DO_LINK = '6f1c2d3e-4b5a-4c6d-8e7f-90a1b2c3d4e5';
const UUID_DE_FORA = '0a0b0c0d-1e1f-4a2b-8c3d-4e5f60718293';

export default async function roteiroVencimentos({ nav, base, ok, foto, larguras }) {
  /** Abre `/vencimentos` com a API simulada. `S` guarda o que a tela pediu e manda o que cada rota devolve agora. */
  async function abrir(w, { S = servidor(), token = PRESIDENTE, espera = '#venc-titulo' } = {}) {
    const ctx = await nav.newContext({ viewport: { width: w, height: w < 700 ? 820 : 900 }, locale: 'pt-BR', timezoneId: 'America/Sao_Paulo', hasTouch: w < 900 });
    await ctx.addInitScript((jwt) => localStorage.setItem('regen_token', jwt), token);
    const page = await ctx.newPage();
    const erros = [];
    page.on('pageerror', (e) => erros.push(String(e?.message ?? e)));
    await page.route('**/socket.io/**', (r) => r.abort());
    await page.route('**/api/v1/**', async (route) => {
      const req = route.request();
      const u = new URL(req.url());
      const p = u.pathname.replace(/^.*\/api\/v1/, '');
      const metodo = req.method();
      S.pedidos.push(`${metodo} ${p}${u.search}`);
      if (p === '/modulos/meus') return responder(route, {});
      if (p === '/vencimentos/opcoes') {
        if (S.falharOpcoes > 0) {
          S.falharOpcoes--;
          return responder(route, { statusCode: 500, message: 'Falha de exemplo' }, 500);
        }
        return responder(route, opcoesDoServidor(S));
      }
      if (p === '/vencimentos' && metodo === 'GET') {
        if (S.atrasoLista > 0) {
          const ms = S.atrasoLista;
          S.atrasoLista = 0;
          await new Promise((r) => setTimeout(r, ms));
        }
        if (S.falharLista > 0) {
          S.falharLista--;
          return responder(route, { statusCode: 500, message: 'Falha de exemplo' }, 500);
        }
        return responder(route, listaDoServidor(S, u.searchParams));
      }
      if (p === '/vencimentos/ler' && metodo === 'POST') {
        S.envios.push({ rota: 'POST /vencimentos/ler', c: camposDoEnvio(req) });
        if (S.atrasoLeitura > 0) {
          const ms = S.atrasoLeitura;
          S.atrasoLeitura = 0;
          await new Promise((r) => setTimeout(r, ms));
        }
        const l = S.leituras.shift() ?? LIDO_DE_EXEMPLO;
        if (l.erro) return responder(route, { statusCode: 400, message: l.erro, code: 'VENCIMENTO_ARQUIVO_INVALIDO' }, 400);
        return responder(route, l);
      }
      if (p === '/vencimentos' && metodo === 'POST') {
        const c = camposDoEnvio(req);
        S.envios.push({ rota: 'POST /vencimentos', c });
        const t = tipoDe(c.tipo);
        const novo = papel({
          id: `p-novo-${++S.novos}`, unidadeId: c.unidadeId, tipo: t.tipo, categoria: t.categoria, nome: c.nome || t.nome, numero: c.numero ?? null, orgao: c.orgao ?? null,
          observacao: c.observacao ?? null, colaboradorId: c.colaboradorId ?? null, venceEm: c.venceEm ?? null, folgaDias: Number(c.folgaDias ?? t.folga), quemCuidaId: c.quemCuidaId ?? null,
          quemAbre: RESERVADAS.includes(t.categoria) ? 'presidente' : (c.quemAbre ?? 'loja'),
          arquivo: c.arquivo ? { nome: c.arquivo.arquivo, mime: 'image/jpeg', bytes: c.arquivo.bytes } : null,
          trilha: [trilha('guardou', c.arquivo ? 'Guardou o papel com o arquivo.' : 'Anotou a data, sem o arquivo.', 'Marcos Exemplo', AGORA)],
        });
        S.papeis.push(novo);
        const seguro = novo.venceEm ? somarDias(novo.venceEm, -novo.folgaDias) : null;
        return responder(route, { id: novo.id, venceEm: novo.venceEm, diaSeguro: seguro, folgaDias: novo.folgaDias, nome: novo.nome, avisoEm: seguro }, 201);
      }
      if (p === '/vencimentos/precisa' && metodo === 'GET') {
        const loja = u.searchParams.get('unidadeId') ?? 'u1';
        return responder(route, {
          loja: { id: loja, nome: lojaDe(loja).nome, cidade: S.semCidade ? null : lojaDe(loja).cidade },
          semCidade: S.semCidade ? SEM_CIDADE : null,
          itens: TIPOS.filter((t) => t.precisa).map((t) => ({ tipo: t.tipo, nome: t.precisa, estado: S.precisa[loja]?.[t.tipo] ?? null, ...regraDe(S, loja, t.tipo) })),
        });
      }
      if (p === '/vencimentos/precisa' && metodo === 'POST') {
        const c = camposDoEnvio(req);
        S.envios.push({ rota: 'POST /vencimentos/precisa', c });
        S.precisa[c.unidadeId] = { ...(S.precisa[c.unidadeId] ?? {}), [c.tipo]: c.marca };
        return responder(route, { tipo: c.tipo, estado: c.marca }, 201);
      }
      const m = p.match(/^\/vencimentos\/([^/]+)(\/[a-z]+)?$/);
      if (m) {
        const [, id, sub] = m;
        const alvo = S.papeis.find((x) => x.id === id);
        if (!alvo || !veOPapel(S, alvo)) return responder(route, { statusCode: 404, code: 'VENCIMENTO_NAO_ENCONTRADO', message: 'Papel não encontrado.' }, 404);
        if (!sub && metodo === 'GET') {
          if (S.falharDetalhe > 0) {
            S.falharDetalhe--;
            return responder(route, { statusCode: 500, message: 'Falha de exemplo' }, 500);
          }
          return responder(route, comoNoDetalhe(S, alvo));
        }
        if (!sub && metodo === 'PUT') {
          const c = camposDoEnvio(req);
          S.envios.push({ rota: `PUT /vencimentos/${id}`, c });
          const mudou = Object.keys(c);
          for (const k of mudou) alvo[k] = k === 'folgaDias' ? Number(c[k]) : c[k] || null;
          return responder(route, { id, mudou });
        }
        if (!sub && metodo === 'DELETE') {
          S.envios.push({ rota: `DELETE /vencimentos/${id}`, c: {} });
          alvo.apagado = true;
          return responder(route, { ok: true });
        }
        if (sub === '/resolvendo' && metodo === 'POST') {
          S.envios.push({ rota: `POST /vencimentos/${id}/resolvendo`, c: camposDoEnvio(req) });
          alvo.andamentoDesde = AGORA;
          alvo.andamentoPorNome = 'Marcos Exemplo';
          alvo.trilha = [...alvo.trilha, trilha('estou_resolvendo', 'Marcou "Estou resolvendo".', 'Marcos Exemplo', AGORA)];
          return responder(route, { ok: true }, 201);
        }
        if (sub === '/manutencao' && metodo === 'POST') {
          S.envios.push({ rota: `POST /vencimentos/${id}/manutencao`, c: {} });
          alvo.manutencaoPedida = true;
          return responder(route, { jaAberto: false }, 201);
        }
        if (sub === '/renovar' && metodo === 'POST') {
          const c = camposDoEnvio(req);
          S.envios.push({ rota: `POST /vencimentos/${id}/renovar`, c });
          alvo.substituidoEm = AGORA;
          const novo = papel({
            ...alvo, id: `${id}-renovado`, venceEm: c.venceEm, substituidoEm: null, andamentoDesde: null, andamentoPorNome: null, manutencaoPedida: false,
            arquivo: c.arquivo ? { nome: c.arquivo.arquivo, mime: 'application/pdf', bytes: c.arquivo.bytes } : alvo.arquivo,
            historico: [{ id: alvo.id, venceEm: alvo.venceEm, substituidoEm: AGORA, temArquivo: !!alvo.arquivo, apagado: false }, ...alvo.historico],
            trilha: [trilha('renovou', `Deu baixa com o comprovante. Vence agora em ${dataCheia(c.venceEm)}.`, 'Marcos Exemplo', AGORA)],
          });
          S.papeis.push(novo);
          return responder(route, { id: novo.id, venceEm: novo.venceEm, diaSeguro: somarDias(novo.venceEm, -novo.folgaDias) }, 201);
        }
      }
      return responder(route, metodo === 'GET' ? [] : {});
    });
    await page.goto(base + '/vencimentos');
    await page.waitForSelector(espera, { timeout: 20000 });
    return { ctx, page, erros, S };
  }

  const main = (page) => page.locator('main');
  const gavetaDe = (page, nome) => page.getByRole('dialog', { name: nome, exact: true });
  const alerta = (page, nome) => page.getByRole('alertdialog', { name: nome, exact: true });
  const consultas = (S) => S.pedidos.filter((x) => x.startsWith('GET /vencimentos?') || x === 'GET /vencimentos');
  const listaPronta = (page, nome = 'Extintores') => chega(main(page), [nome, 'Papéis e prazos']);
  /** O resumo abaixo do título ("9 papéis", "1 papel"). */
  const resumo = async (page) => ((await page.locator('#venc-titulo + p').textContent({ timeout: 1000 }).catch(() => '')) ?? '').replace(/\s+/g, ' ').trim();
  const resumoChega = async (page, txt, prazo = 6000) => {
    const fim = Date.now() + prazo;
    while (Date.now() < fim) {
      if ((await resumo(page)) === txt) return true;
      await new Promise((r) => setTimeout(r, 100));
    }
    return (await resumo(page)) === txt;
  };
  /** Os botões de um painel pelo nome exato. */
  const botao = (loc, nome) => loc.getByRole('button', { name: nome, exact: true });
  /** V2: o papel novo começa pela foto — "Não tenho o papel aqui" leva aos campos, como antes. */
  const paraOsCampos = async (g) => {
    await botao(g, 'Não tenho o papel aqui: quero só anotar a data').click();
    await g.getByLabel('Que papel é', { exact: true }).waitFor({ state: 'visible', timeout: 5000 }).catch(() => null);
  };
  /** V2: o botão abre o seletor de arquivo do aparelho (a câmera no celular) e a foto escolhida vai à leitura. */
  const escolherFoto = async (page, g, nome, arquivo = PAPEL) => {
    const [fc] = await Promise.all([page.waitForEvent('filechooser', { timeout: 5000 }), botao(g, nome).click()]);
    await fc.setFiles(arquivo);
  };
  /** O botão liberado até o prazo: o aviso some quando a leitura RECOMEÇA; quem prova o fim dela é o botão (ERR-1843). */
  const libera = async (loc, prazo = 5000) => {
    const fim = Date.now() + prazo;
    while (Date.now() < fim) {
      if (await loc.isEnabled().catch(() => false)) return true;
      await new Promise((r) => setTimeout(r, 100));
    }
    return loc.isEnabled().catch(() => false);
  };

  /** Mede o que está aberto: nenhuma barra, nada fora, nenhum texto esmagado, e a peça visível na hora (ERR-347). */
  async function medirAberto(page, w, rotulo, peca, selEsmagado) {
    const visivel = await peca.isVisible().catch(() => false);
    const m = await medir(page);
    ok(visivel && m.length === 0, `${w}: ${rotulo} aberto — nenhuma barra lateral e nada fora da janela (visível: ${visivel}) ${m.slice(0, 3).join(' | ')}`);
    const e = await esmagados(page, selEsmagado);
    ok(e.length === 0, `${w}: ${rotulo} — nenhum texto esmagado ${e.slice(0, 3).join(' | ')}`);
  }
  /** Foto de cada parte de uma peça (depois de rolar até ela — a página inteira não rola o Shell). */
  async function fotosDasPartes(loc, sel, nome, w) {
    if (!FOTOS.includes(w)) return;
    const partes = loc.locator(sel);
    const n = await partes.count();
    for (let i = 0; i < n; i++) {
      await partes.nth(i).scrollIntoViewIfNeeded().catch(() => null);
      await partes.nth(i).screenshot({ path: foto(`venc-${nome}-${w}-${i + 1}.png`) }).catch(() => null);
    }
  }

  // ══ 1. a lista, as situações e os filtros (presidente, duas lojas) ═══════════════════════════════════════════════
  {
    const { ctx, page, erros, S } = await abrir(1280);
    let r = await listaPronta(page);
    ok(r.ok, `a lista chega (${umaLinha(r.t)})`);
    ok(consultas(S)[0] === 'GET /vencimentos?limite=200', `a primeira leitura sem filtro (${consultas(S)[0]})`);
    r = await chega(main(page), ['Papéis e prazos', '9 papéis']);
    ok(r.ok, `o título com a contagem (falta: ${r.faltam.join(' | ')})`);
    const fichas = umaLinha(await page.locator('main [role="group"][aria-label="Situação"]').innerText(), 400);
    ok(/Todos[\s/]*9.*Vencidos[\s/]*1.*Passaram do dia seguro[\s/]*1.*Chegando[\s/]*1.*Em andamento[\s/]*1.*Faltando[\s/]*1.*Em dia[\s/]*4/.test(fichas), `as situações com o número que o servidor contou (${fichas})`);
    r = await chega(main(page), [
      'Alvará de funcionamento', 'Loja Centro · Prefeitura', '11/10/2026', 'passou há 71 dias', '10/12/2026',
      'Extintores', '01/12/2026', 'passou há 20 dias', '15/01/2027',
      'Licença dos bombeiros (AVCB)', 'Loja Avenida Principal · Corpo de Bombeiros Militar do Estado', '25/12/2026', 'faltam 4 dias', '25/03/2027', 'Bruno Exemplo de Souza Albuquerque',
      'Controle de pragas', '21/12/2026', 'hoje', 'Em andamento',
      'Plano do ar-condicionado (PMOC)', 'Sem data', 'Faltando',
      'Papel de sócio', 'Sem validade', 'Papel de saúde', 'Ana Exemplo · Loja Centro',
    ]);
    ok(r.ok, `cada linha com as duas datas, quanto falta, quem cuida e o apoio (falta: ${r.faltam.join(' | ')})`);
    ok(!/Contratos, seguros e papéis de sócio não aparecem/.test(r.t), 'o presidente não lê a dica do gerente');
    // A ordem é a do servidor (o último dia seguro): o alvará vencido primeiro, o sem data por último.
    // (Pelo "Abrir" de cada linha: vale na tabela e nos cartões.)
    const nomes = await page.locator('main button[aria-label^="Abrir: "]').evaluateAll((bs) => bs.map((b) => b.getAttribute('aria-label').slice(7)));
    ok(/^Alvará/.test(nomes[0] ?? '') && /^Plano do ar/.test(nomes.at(-1) ?? '') && nomes.length === 9, `a ordem que o servidor mandou (${nomes.join(' | ')})`);
    await page.screenshot({ path: foto('venc-lista-1280.png') });

    // As situações vão ao servidor, e a ficha ligada é a única pressionada.
    await botao(page.locator('main [role="group"][aria-label="Situação"]'), 'Vencidos 1').click();
    ok(await chegaNoServidor(() => consultas(S).includes('GET /vencimentos?situacao=vencido&limite=200')), `"Vencidos" vai ao servidor (${consultas(S).at(-1)})`);
    // O total do título é o da situação ligada (o servidor conta: `total = contagens[situacao]`).
    ok(await resumoChega(page, '1 papel'), `"Vencidos": o título com "1 papel" (${await resumo(page)})`);
    r = await chega(main(page), ['Alvará de funcionamento']);
    ok(r.ok && !r.t.includes('Extintores'), `"Vencidos" mostra só o vencido (${umaLinha(r.t, 300)})`);
    const ligadas = (await page.locator('main [role="group"][aria-label="Situação"] button[aria-pressed="true"]').allTextContents()).map((t) => t.replace(/\s+/g, ' ').trim());
    ok(ligadas.join() === 'Vencidos 1', `a ficha "Vencidos" ligada sozinha (${ligadas.join(' | ')})`);
    await botao(page.locator('main [role="group"][aria-label="Situação"]'), 'Vencidos 1').click();
    await listaPronta(page);

    // A busca espera parar de digitar (uma letra a cada 40 ms, menos que a espera de 300 ms) e vai ao servidor uma vez.
    await page.locator('#venc-busca').pressSequentially('bombeiros', { delay: 40 });
    ok(await chegaNoServidor(() => consultas(S).includes('GET /vencimentos?busca=bombeiros&limite=200')), `a busca vai ao servidor (${consultas(S).at(-1)})`);
    ok(await resumoChega(page, '1 papel'), `a busca: o título com "1 papel" (${await resumo(page)})`);
    r = await chega(main(page), ['Licença dos bombeiros (AVCB)']);
    ok(r.ok && !r.t.includes('Extintores'), 'a busca mostra só o AVCB');
    const pelaBusca = consultas(S).filter((c) => c.includes('busca='));
    ok(pelaBusca.length === 1, `uma leitura pela busca, não uma por letra (${pelaBusca.join(' | ')})`);
    await page.fill('#venc-busca', '');
    await listaPronta(page);

    // O tipo e a loja.
    await page.selectOption('#venc-tipo', 'seguranca');
    ok(await chegaNoServidor(() => consultas(S).includes('GET /vencimentos?categoria=seguranca&limite=200')), `o tipo vai ao servidor (${consultas(S).at(-1)})`);
    const tiposNaTela = await page.locator('#venc-tipo option').allInnerTexts();
    ok(tiposNaTela.join('|') === 'Todos os tipos|Licença|Segurança|Higiene|Taxa|Contrato e seguro|Auto de infração|Papel de sócio|Saúde|Outro', `o filtro de tipo com as categorias do servidor (${tiposNaTela.join(' | ')})`);
    await page.selectOption('#venc-loja', 'u2');
    ok(await chegaNoServidor(() => consultas(S).includes('GET /vencimentos?categoria=seguranca&unidadeId=u2&limite=200')), `a loja vai ao servidor junto com o tipo (${consultas(S).at(-1)})`);
    r = await chega(main(page), ['Nenhum papel nesta situação', 'Mude a situação, a busca ou o tipo.', 'Limpar os filtros']);
    ok(r.ok, `o vazio filtrado com "Limpar os filtros" (falta: ${r.faltam.join(' | ')})`);
    const antes = consultas(S).length;
    await botao(main(page), 'Limpar os filtros').click();
    ok(await chegaNoServidor(() => consultas(S).length > antes && consultas(S).at(-1) === 'GET /vencimentos?limite=200'), `"Limpar os filtros" lê de novo sem filtro (${consultas(S).at(-1)})`);
    r = await chega(main(page), ['Extintores', '9 papéis']);
    ok(r.ok && (await page.inputValue('#venc-tipo')) === '' && (await page.inputValue('#venc-loja')) === '', 'a lista inteira de volta, com os filtros limpos');
    ok(erros.length === 0, `sem erro de script (${erros.join(' | ')})`);
    await ctx.close();
  }

  // ══ 2. a gaveta do papel e as ações (presidente) ═══════════════════════════════════════════════════════════════
  {
    const { ctx, page, erros, S } = await abrir(1280);
    await listaPronta(page);
    await page.getByRole('button', { name: 'Abrir: Extintores · Loja Centro', exact: true }).click();
    const g = gavetaDe(page, 'Extintores');
    await g.waitFor({ state: 'visible', timeout: 8000 }).catch(() => null);
    let r = await chega(g, [
      'Loja Centro · Segurança', 'O último dia seguro foi 01/12/2026', 'O papel ainda vale até 15/01/2027, mas o tempo normal de resolver já não cabe.',
      'Recarga dos 6 extintores do salão e da cozinha', 'O papel', 'Número', 'Selo do Inmetro 2026/0045118-77', 'Órgão ou empresa', 'Empresa de recarga e manutenção de extintores de exemplo',
      'Vence em', '15/01/2027 (faltam 25 dias)', 'Último dia seguro', '01/12/2026 · 45 dias antes (a DMS sugere 30)', 'De onde vem o prazo', 'A data escrita no papel.',
      'Tipo', 'Segurança', 'Ver o arquivo', 'extintores-recarga-2026.pdf · 240 KB. A abertura fica anotada.',
      'A regra da cidade', 'Prazo', '12 meses', 'Onde vale', 'Brasil', 'Norma', 'Ipem-PR e Inmetro, manutenção de extintores', 'Conferida em', '21/12/2026',
      'o cilindro é testado a cada 5 anos.', 'Vale a data escrita no papel. A regra só ajuda a conferir.',
      'Quem cuida e quem abre', 'Ana Exemplo', 'Presidente, C&O e o gerente da Loja Centro',
      'Papéis anteriores', 'Vencia em 15/01/2026 · renovado em 10/01/2026', 'Vencia em 15/01/2025 · renovado em 08/01/2025 · apagado',
      'O que aconteceu', 'Guardou o papel com o arquivo. — Ana Exemplo, 10/01/2026', 'Mudou: a folga, o órgão. — Marcos Exemplo',
    ]);
    ok(r.ok, `a gaveta do papel com a faixa, as duas datas, o arquivo, quem cuida, os anteriores e a trilha (falta: ${r.faltam.join(' | ')})`);
    ok((await g.getByRole('button', { name: 'Abrir', exact: true }).count()) === 1, 'só o papel anterior não apagado tem "Abrir"');
    const norma = g.getByRole('link', { name: /Ipem-PR e Inmetro/ });
    ok(
      (await norma.getAttribute('href')) === 'https://norma.exemplo.test/extintores' && (await norma.getAttribute('target')) === '_blank' && /noopener/.test((await norma.getAttribute('rel')) ?? ''),
      'a norma abre o endereço oficial noutra aba',
    );
    const rodape = await g.locator('button').allInnerTexts();
    ok(['Apagar', 'Editar', 'Estou resolvendo', 'Abrir pedido de manutenção', 'Já renovei'].every((b) => rodape.includes(b)), `o rodapé do presidente num papel de segurança (${rodape.join(' | ')})`);
    await page.screenshot({ path: foto('venc-gaveta-1280.png') });

    // "Estou resolvendo": vai ao servidor, a faixa vira "Em andamento" e o botão sai.
    await botao(g, 'Estou resolvendo').click();
    ok(await chegaNoServidor(() => S.envios.some((e) => e.rota === 'POST /vencimentos/p-ext/resolvendo')), '"Estou resolvendo" vai ao servidor');
    r = await chega(g, ['Em andamento', 'Marcos Exemplo disse em 21/12/2026 que está resolvendo. Continua contando até o comprovante chegar.', 'Marcou "Estou resolvendo".']);
    ok(r.ok, `a faixa "Em andamento" com quem e quando (falta: ${r.faltam.join(' | ')})`);
    ok((await botao(g, 'Estou resolvendo').count()) === 0, 'o botão "Estou resolvendo" sai depois de marcado');
    // "Abrir pedido de manutenção": vai ao servidor e o papel diz onde está o pedido.
    await botao(g, 'Abrir pedido de manutenção').click();
    ok(await chegaNoServidor(() => S.envios.some((e) => e.rota === 'POST /vencimentos/p-ext/manutencao')), '"Abrir pedido de manutenção" vai ao servidor');
    r = await chega(g, ['Há um pedido de manutenção ligado a este papel (Tarefas › Pedidos de manutenção).']);
    ok(r.ok && (await botao(g, 'Abrir pedido de manutenção').count()) === 0, 'o pedido aparece na gaveta e o botão sai');

    // "Já renovei": a baixa só com o comprovante e a data nova.
    await botao(g, 'Já renovei').click();
    const d = gavetaDe(page, 'Dar baixa com o comprovante');
    await d.waitFor({ state: 'visible', timeout: 5000 }).catch(() => null);
    r = await chega(d, ['Extintores · Loja Centro', 'O papel novo (foto ou PDF)', 'Vence em', 'Sem o papel, use "Estou resolvendo": o item continua contando.']);
    ok(r.ok, `o diálogo da baixa (falta: ${r.faltam.join(' | ')})`);
    ok(await botao(d, 'Dar baixa').isDisabled(), '"Dar baixa" travado sem o comprovante e a data');
    ok((await d.locator('input[type="date"]').getAttribute('min')) === '2026-12-22', 'a data nova só depois do hoje da loja (min 22/12/2026)');
    r = await chega(d, ['Pela regra (12 meses · Brasil), a próxima data é 21/12/2027. Vale a data escrita no papel novo.']);
    ok(r.ok && (await d.locator('input[type="date"]').inputValue()) === '', `a regra propõe a próxima data, e o campo continua vazio (falta: ${r.faltam.join(' | ')})`);
    await botao(d, 'Usar esta data').click();
    ok((await d.locator('input[type="date"]').inputValue()) === '2027-12-21' && (await botao(d, 'Data usada').isDisabled()), '"Usar esta data" preenche o campo');
    await d.locator('input[type="date"]').fill('2028-01-15');
    ok(await botao(d, 'Dar baixa').isDisabled(), '"Dar baixa" travado com a data e sem o comprovante (VD-3)');
    await d.locator('input[type="file"]').setInputFiles(PDF);
    r = await chega(d, ['comprovante-recarga.pdf · 1 KB']);
    ok(r.ok && !(await botao(d, 'Dar baixa').isDisabled()), 'com o comprovante e a data, "Dar baixa" liberado');
    await botao(d, 'Dar baixa').click();
    ok(await chegaNoServidor(() => S.envios.some((e) => e.rota === 'POST /vencimentos/p-ext/renovar')), 'a baixa vai ao servidor');
    const baixa = S.envios.find((e) => e.rota === 'POST /vencimentos/p-ext/renovar')?.c ?? {};
    ok(baixa.venceEm === '2028-01-15' && baixa.arquivo?.arquivo === 'comprovante-recarga.pdf' && Object.keys(baixa).sort().join() === 'arquivo,venceEm', `o multipart da baixa só com a data e o arquivo (${JSON.stringify(baixa)})`);
    r = await chega(g, ['Vence em', '15/01/2028', 'Vencia em 15/01/2027 · renovado em 21/12/2026', 'Deu baixa com o comprovante. Vence agora em 15/01/2028.']);
    ok(r.ok && (await d.isHidden()), `depois da baixa, a gaveta mostra o papel novo com o anterior no histórico (falta: ${r.faltam.join(' | ')})`);

    // "Apagar" (só o presidente): o diálogo e o DELETE no id do papel novo.
    await botao(g, 'Apagar').click();
    const a = alerta(page, 'Apagar este papel?');
    await a.waitFor({ state: 'visible', timeout: 5000 }).catch(() => null);
    r = await chega(a, ['Extintores · Loja Centro. O arquivo sai do Regem agora e o papel sai da lista e dos avisos. A anotação de que ele foi apagado fica no histórico.']);
    ok(r.ok, `o diálogo de apagar diz o que acontece (${umaLinha(r.t, 300)})`);
    await botao(a, 'Apagar o papel').click();
    ok(await chegaNoServidor(() => S.envios.some((e) => e.rota === 'DELETE /vencimentos/p-ext-renovado')), `o DELETE no id do papel (${S.envios.map((e) => e.rota).join(' | ')})`);
    await g.waitFor({ state: 'hidden', timeout: 5000 }).catch(() => null);
    ok(await g.isHidden(), 'apagado, a gaveta fecha');
    r = await chega(main(page), ['8 papéis']);
    ok(r.ok, `a lista relida sem o papel apagado (${umaLinha(r.t, 200)})`);

    // A gaveta que não leu: a mensagem e "Tentar de novo".
    S.falharDetalhe = 1;
    await page.getByRole('button', { name: 'Abrir: Alvará de funcionamento · Loja Centro', exact: true }).click();
    const ga = page.locator('[role="dialog"]').last();
    await ga.locator('[role="alert"]').waitFor({ state: 'visible', timeout: 5000 }).catch(() => null);
    ok(/Falha de exemplo/.test(await ga.locator('[role="alert"]').innerText().catch(() => '')), 'a gaveta que não leu mostra o erro');
    await botao(ga, 'Tentar de novo').click();
    r = await chega(gavetaDe(page, 'Alvará de funcionamento'), ['Venceu em 10/12/2026', 'A loja está sem este papel em dia.', 'A regra da cidade', SEM_REGRA]);
    ok(r.ok, `"Tentar de novo" abre o papel, com a faixa do vencido (falta: ${r.faltam.join(' | ')})`);
    await page.keyboard.press('Escape');

    // O faltando: "Não se aplica" e "Guardar o papel" no rodapé, sem "Já renovei".
    await page.getByRole('button', { name: 'Abrir: Plano do ar-condicionado (PMOC) · Loja Avenida Principal', exact: true }).click();
    const gf = gavetaDe(page, 'Plano do ar-condicionado (PMOC)');
    r = await chega(gf, ['Faltando', 'A loja marcou que precisa ter, e ninguém guardou ainda.', 'Não se aplica', 'Guardar o papel', 'Marcou que a loja precisa ter.']);
    ok(r.ok && (await botao(gf, 'Já renovei').count()) === 0 && (await botao(gf, 'Editar').count()) === 0, `o papel faltando com o rodapé dele (falta: ${r.faltam.join(' | ')})`);
    await botao(gf, 'Guardar o papel').click();
    const gg = gavetaDe(page, 'Guardar um papel');
    await gg.waitFor({ state: 'visible', timeout: 5000 }).catch(() => null);
    ok((await gg.getByLabel('Loja', { exact: true }).inputValue()) === 'u2' && (await botao(gg, 'Tirar foto').isEnabled()), '"Guardar o papel" abre na foto, com a loja do faltando');
    await paraOsCampos(gg);
    ok((await gg.getByLabel('Loja', { exact: true }).inputValue()) === 'u2' && (await gg.getByLabel('Que papel é', { exact: true }).inputValue()) === 'pmoc', '"Guardar o papel" abre o guardar com a loja e o tipo do faltando');
    ok(erros.length === 0, `sem erro de script (${erros.join(' | ')})`);
    await ctx.close();
  }

  // ══ 3. guardar um papel (o comum, o reservado e o de saúde) ════════════════════════════════════════════════════
  {
    const { ctx, page, erros, S } = await abrir(1280);
    await listaPronta(page);
    await botao(main(page), 'Guardar um papel').click();
    const g = gavetaDe(page, 'Guardar um papel');
    await g.waitFor({ state: 'visible', timeout: 5000 }).catch(() => null);
    let r = await chega(g, ['De que loja é?', 'A foto ou o PDF', 'Escolha a loja primeiro.', 'Não tenho o papel aqui: quero só anotar a data']);
    ok(r.ok && (await botao(g, 'Tirar foto').isDisabled()) && (await botao(g, 'Escolher arquivo').isDisabled()), `o papel novo começa pela foto; sem a loja, os dois botões travados (falta: ${r.faltam.join(' | ')})`);
    await paraOsCampos(g);
    r = await chega(g, ['Que papel é e de que loja', 'Escolha a loja do papel.']);
    ok(r.ok && (await botao(g, 'Guardar').isDisabled()), `sem a loja: o rodapé diz o que falta e "Guardar" travado (falta: ${r.faltam.join(' | ')})`);
    await g.getByLabel('Loja', { exact: true }).selectOption('u1');
    r = await chega(g, ['Escolha que papel é.']);
    ok(r.ok, 'sem o tipo: "Escolha que papel é."');
    await g.getByLabel('Que papel é', { exact: true }).selectOption('extintores');
    r = await chega(g, ['A foto ou o PDF', 'O que está escrito no papel', 'O último dia seguro', 'Quem cuida e quem abre', 'Anote a data do papel ou escolha a foto.',
      'Foto (JPG, PNG, WebP) ou PDF, até 10 MB.', 'Contrato, seguro, auto de infração e papel de sócio já nascem em "Só presidente e C&O".']);
    ok(r.ok, `com o tipo, as partes do papel aparecem (falta: ${r.faltam.join(' | ')})`);
    ok((await g.getByLabel('Quantos dias antes', { exact: true }).inputValue()) === '30', 'a folga acompanha o tipo (30 nos extintores)');
    const folgaNoCampo = () => g.getByLabel('Quantos dias antes', { exact: true }).inputValue();
    await g.getByLabel('Que papel é', { exact: true }).selectOption('caixa_dagua');
    r = await chega(g, ['A regra da cidade', '6 meses · Rio de Janeiro, RJ · conferida em 21/12/2026', 'RDC 216/2004, item 4.4.4', 'Vale a data escrita no papel. A regra só ajuda a conferir.']);
    ok(r.ok && (await folgaNoCampo()) === '20', `a folga da regra da cidade (20) vence a do tipo (15) (${await folgaNoCampo()}; falta: ${r.faltam.join(' | ')})`);
    await g.getByLabel('Loja', { exact: true }).selectOption('u2');
    ok((await folgaNoCampo()) === '15' && !(await g.innerText()).includes('A regra da cidade'), `noutra loja, sem a regra daqui: a folga volta à do tipo e a regra some (${await folgaNoCampo()})`);
    await g.getByLabel('Quantos dias antes', { exact: true }).fill('12');
    await g.getByLabel('Loja', { exact: true }).selectOption('u1');
    ok((await folgaNoCampo()) === '12', 'a folga que a pessoa escreveu não muda ao trocar a loja');
    await g.getByLabel('Que papel é', { exact: true }).selectOption('extintores');
    ok((await folgaNoCampo()) === '12', 'nem ao trocar o tipo');
    await g.getByLabel('Quantos dias antes', { exact: true }).fill('30');
    ok((await g.getByLabel('Nome do papel', { exact: true }).getAttribute('placeholder')) === 'Extintores', 'o nome do tipo como sugestão');
    const quemAbre = g.getByLabel('Quem abre o arquivo', { exact: true });
    ok((await quemAbre.inputValue()) === 'loja' && (await quemAbre.locator('option').allInnerTexts()).join('|') === 'Presidente, C&O e o gerente da Loja Centro|Só presidente e C&O', 'quem abre nasce na loja, com o nome dela');
    await g.getByLabel('Vence em', { exact: true }).fill('2027-06-30');
    r = await chega(g, ['31/05/2027, 30 dias antes. É a folga que a DMS sugere para este papel.', 'Nada é guardado antes de você salvar.']);
    ok(r.ok, `a prévia do último dia seguro (falta: ${r.faltam.join(' | ')})`);
    await g.getByLabel('Quantos dias antes', { exact: true }).fill('40');
    r = await chega(g, ['21/05/2027, 40 dias antes. A DMS sugere 30.']);
    ok(r.ok, 'a folga mudada muda a prévia e diz a sugestão da DMS');
    await g.getByLabel('Quantos dias antes', { exact: true }).fill('400');
    r = await chega(g, ['Quantos dias antes: um número de 0 a 365.']);
    ok(r.ok && (await botao(g, 'Guardar').isDisabled()), 'a folga fora de 0 a 365 trava "Guardar"');
    await g.getByLabel('Quantos dias antes', { exact: true }).fill('30');
    await g.getByLabel('Número', { exact: true }).fill('Selo 2027/000777');
    await g.getByLabel('Órgão ou empresa', { exact: true }).fill('Empresa de exemplo');
    await g.getByLabel('Quem cuida', { exact: true }).selectOption('c1');
    await g.getByLabel('O papel (opcional)', { exact: true }).setInputFiles(FOTO);
    r = await chega(g, ['extintor.jpg · 1 KB']);
    ok(r.ok, 'o arquivo escolhido com o nome e o tamanho');
    await botao(g, 'Guardar').click();
    ok(await chegaNoServidor(() => S.envios.some((e) => e.rota === 'POST /vencimentos')), 'o papel vai ao servidor');
    const novo = S.envios.find((e) => e.rota === 'POST /vencimentos')?.c ?? {};
    const chaves = Object.keys(novo).sort().join();
    ok(
      chaves === 'arquivo,folgaDias,numero,orgao,quemAbre,quemCuidaId,tipo,unidadeId,venceEm' && novo.unidadeId === 'u1' && novo.tipo === 'extintores' && novo.venceEm === '2027-06-30' &&
        novo.folgaDias === '30' && novo.quemCuidaId === 'c1' && novo.quemAbre === 'loja' && novo.numero === 'Selo 2027/000777' && novo.arquivo?.arquivo === 'extintor.jpg',
      `o multipart só com o preenchido e o arquivo (${JSON.stringify(novo)})`,
    );
    r = await chega(g, ['Extintores: guardado', 'Vence em 30/06/2027. Se ninguém resolver, o aviso sai em 31/05/2027.', 'Guardar outro', 'Ver o papel']);
    ok(r.ok, `guardado: o que acontece e os dois caminhos (falta: ${r.faltam.join(' | ')})`);
    r = await chega(main(page), ['10 papéis']);
    ok(r.ok, 'a lista relida com o papel novo');

    // O reservado: "Quem abre" travado em "Só presidente e C&O".
    await botao(g, 'Guardar outro').click();
    await paraOsCampos(g);
    await g.getByLabel('Que papel é', { exact: true }).selectOption('seguro');
    const qa = g.getByLabel('Quem abre o arquivo', { exact: true });
    ok((await qa.inputValue()) === 'presidente' && (await qa.isDisabled()), 'o seguro nasce em "Só presidente e C&O", sem mudar (VD-2)');

    // O de saúde: só a pessoa e a data; nenhum arquivo.
    await g.getByLabel('Que papel é', { exact: true }).selectOption('saude');
    r = await chega(g, ['Papel de saúde não fica no Regem', 'Exame e atestado não são guardados, nem a foto. Anote só de quem é e a data em que vence.', 'Escolha de quem é o papel de saúde.',
      'Na lista, aparece só "Papel de saúde" e a data, sem dizer qual exame.', 'Guardar só a data']);
    ok(r.ok, `o papel de saúde com o aviso e o botão próprio (falta: ${r.faltam.join(' | ')})`);
    ok((await g.locator('input[type="file"]').count()) === 0 && (await g.getByLabel('Quem abre o arquivo', { exact: true }).count()) === 0, 'o de saúde sem o arquivo e sem "Quem abre" (VD-9)');
    await g.getByLabel('De quem é', { exact: true }).selectOption('c1');
    await g.getByLabel('Vence em', { exact: true }).fill('2027-04-30');
    await botao(g, 'Guardar só a data').click();
    ok(await chegaNoServidor(() => S.envios.filter((e) => e.rota === 'POST /vencimentos').length === 2), 'a data de saúde vai ao servidor');
    const saude = S.envios.filter((e) => e.rota === 'POST /vencimentos')[1]?.c ?? {};
    ok(Object.keys(saude).sort().join() === 'colaboradorId,folgaDias,tipo,unidadeId,venceEm' && saude.colaboradorId === 'c1' && saude.folgaDias === '15', `o corpo do papel de saúde sem arquivo, número nem nome (${JSON.stringify(saude)})`);
    r = await chega(g, ['Data guardada. Nenhum papel foi salvo.']);
    ok(r.ok, 'o de saúde diz que só a data foi guardada');
    ok(erros.length === 0, `sem erro de script (${erros.join(' | ')})`);
    await ctx.close();
  }

  // ══ 3b. guardar pela foto (V2): a leitura preenche, a pessoa confere, só o "Guardar" grava ══════════════════════════
  {
    const S = servidor();
    S.atrasoLeitura = 1500;
    const { ctx, page, erros } = await abrir(1280, { S });
    await listaPronta(page);
    await botao(main(page), 'Guardar um papel').click();
    const g = gavetaDe(page, 'Guardar um papel');
    await g.waitFor({ state: 'visible', timeout: 5000 }).catch(() => null);
    await g.getByLabel('Loja', { exact: true }).selectOption('u2');
    let r = await chega(g, ['Foto (JPG, PNG, WebP) ou PDF, até 10 MB. A IA da empresa lê o papel uma vez, só para preencher os campos: você confere tudo antes de guardar.']);
    ok(r.ok && (await botao(g, 'Tirar foto').isEnabled()) && (await botao(g, 'Escolher arquivo').isEnabled()), `com a loja, a foto liberada e quem lê (falta: ${r.faltam.join(' | ')})`);
    ok((await g.locator('input[type="file"][capture="environment"]').count()) === 1, '"Tirar foto" abre a câmera no celular');
    await escolherFoto(page, g, 'Tirar foto');
    r = await chega(g, ['Lendo o papel…', 'Leva uns segundos.']);
    ok(r.ok && (await g.locator('[aria-busy="true"]').count()) === 1, `lendo, com a espera anunciada (falta: ${r.faltam.join(' | ')})`);
    r = await chega(g, ['O que eu li', 'Li "18/04/2027" no canto de baixo do papel. Confira com ele na mão.', 'avcb-loja.jpg · 1 KB · vai junto ao guardar', '18/01/2027, 90 dias antes.', 'Nada é guardado antes de você salvar.']);
    ok(r.ok, `os campos com o que a foto mostrou e a dica de conferir (falta: ${r.faltam.join(' | ')})`);
    const leu = S.envios.find((e) => e.rota === 'POST /vencimentos/ler')?.c ?? {};
    ok(Object.keys(leu).sort().join() === 'arquivo,unidadeId' && leu.unidadeId === 'u2' && leu.arquivo?.arquivo === 'avcb-loja.jpg', `a leitura leva só a loja e a foto (${JSON.stringify(leu)})`);
    ok(!S.envios.some((e) => e.rota === 'POST /vencimentos'), 'a leitura não guarda nada');
    const valor = (rotulo) => g.getByLabel(rotulo, { exact: true }).inputValue();
    ok(
      (await valor('Que papel é')) === 'avcb' && (await valor('Número')) === 'AVCB 000000' && (await valor('Órgão ou empresa')) === 'Corpo de Bombeiros do Estado' && (await valor('Vence em')) === '2027-04-18' && (await valor('Quantos dias antes')) === '90',
      'o tipo, o número, o órgão, a data e a folga do tipo preenchidos',
    );
    // A pessoa confere com o papel na mão e corrige a data: vai o que ela conferiu.
    await g.getByLabel('Vence em', { exact: true }).fill('2027-04-19');
    r = await chega(g, ['19/01/2027, 90 dias antes.']);
    ok(r.ok, 'a data corrigida muda o último dia seguro');
    await botao(g, 'Guardar').click();
    ok(await chegaNoServidor(() => S.envios.some((e) => e.rota === 'POST /vencimentos')), 'só o "Guardar" grava');
    const novo = S.envios.find((e) => e.rota === 'POST /vencimentos')?.c ?? {};
    ok(
      Object.keys(novo).sort().join() === 'arquivo,folgaDias,numero,orgao,quemAbre,tipo,unidadeId,venceEm' && novo.unidadeId === 'u2' && novo.tipo === 'avcb' && novo.venceEm === '2027-04-19' &&
        novo.numero === 'AVCB 000000' && novo.folgaDias === '90' && novo.arquivo?.arquivo === 'avcb-loja.jpg',
      `vai o conferido, com a foto junto (${JSON.stringify(novo)})`,
    );
    r = await chega(g, ['Licença dos bombeiros (AVCB): guardado', 'Vence em 19/04/2027. Se ninguém resolver, o aviso sai em 19/01/2027.']);
    ok(r.ok, `guardado pela foto (falta: ${r.faltam.join(' | ')})`);

    // A foto sem a data: "Não consegui ler a data deste papel", e "Digitar os campos" segue com a foto e o que deu para ler.
    await botao(g, 'Guardar outro').click();
    S.leituras = [LIDO_SEM_DATA];
    await escolherFoto(page, g, 'Escolher arquivo');
    r = await chega(g, ['Não consegui ler a data deste papel', 'A parte de baixo saiu tremida. Você pode tirar outra foto ou digitar a data.']);
    ok(r.ok && (await botao(g, 'Tirar outra foto').count()) === 1 && (await botao(g, 'Digitar os campos').count()) === 1, `a foto que não deu, com os dois caminhos (falta: ${r.faltam.join(' | ')})`);
    await botao(g, 'Digitar os campos').click();
    r = await chega(g, ['avcb-loja.jpg · 1 KB · vai junto ao guardar', 'Sem data de vencimento (papel sem validade), deixe em branco: fica guardado, sem aviso.']);
    ok(r.ok && (await valor('Número')) === 'AVCB 000000' && (await valor('Vence em')) === '' && !(await g.innerText()).includes('Confira com ele na mão'), `"Digitar os campos" com a foto e o número, sem a data (falta: ${r.faltam.join(' | ')})`);

    // O papel de saúde lido: a foto sai da gaveta e só a data pode ser anotada (VD-9).
    await botao(g, 'Voltar').click();
    S.leituras = [SAUDE_LIDA];
    await escolherFoto(page, g, 'Tirar foto');
    r = await chega(g, ['Este papel parece ser um exame ou atestado', 'Papel de saúde não fica no Regem: a leitura parou aí e a foto não foi guardada. Anote só a data em que ele vence.', 'Guardar só a data']);
    ok(r.ok && (await valor('Que papel é')) === 'saude' && (await g.locator('input[type="file"]').count()) === 0, `o de saúde lido, sem a foto na gaveta (falta: ${r.faltam.join(' | ')})`);
    await g.getByLabel('De quem é', { exact: true }).selectOption('c2');
    await g.getByLabel('Vence em', { exact: true }).fill('2027-05-31');
    await botao(g, 'Guardar só a data').click();
    ok(await chegaNoServidor(() => S.envios.filter((e) => e.rota === 'POST /vencimentos').length === 2), 'a data de saúde vai ao servidor');
    const saude = S.envios.filter((e) => e.rota === 'POST /vencimentos')[1]?.c ?? {};
    ok(Object.keys(saude).sort().join() === 'colaboradorId,folgaDias,tipo,unidadeId,venceEm', `o de saúde lido vai sem a foto, sem número nem órgão (${JSON.stringify(saude)})`);

    // Não é um papel da loja: "Tirar outra foto" volta à foto.
    await botao(g, 'Guardar outro').click();
    S.leituras = [NAO_E_PAPEL];
    await escolherFoto(page, g, 'Tirar foto');
    r = await chega(g, ['Esta foto não parece um papel da loja', 'Uma foto de um prato de comida. Você pode tirar outra foto, com o papel inteiro e de frente, ou digitar os campos.']);
    ok(r.ok, `a foto que não é um papel da loja (falta: ${r.faltam.join(' | ')})`);
    await botao(g, 'Tirar outra foto').click();
    r = await chega(g, ['A foto ou o PDF', 'Não tenho o papel aqui: quero só anotar a data']);
    ok(r.ok, '"Tirar outra foto" volta à foto');

    // A leitura parada (o limite do dia): os campos com o motivo e a foto junto.
    S.leituras = [SEM_LEITURA];
    await escolherFoto(page, g, 'Escolher arquivo');
    r = await chega(g, [SEM_LEITURA.motivo, 'Que papel é e de que loja', 'Escolha que papel é.']);
    ok(r.ok, `sem a leitura, os campos com o motivo (falta: ${r.faltam.join(' | ')})`);
    await g.getByLabel('Que papel é', { exact: true }).selectOption('extintores');
    r = await chega(g, ['avcb-loja.jpg · 1 KB · vai junto ao guardar']);
    ok(r.ok, 'e a foto junto, ao escolher o papel');

    // A leitura recusada (o arquivo não é foto nem PDF): o motivo do servidor, e a foto de novo.
    await botao(g, 'Voltar').click();
    S.leituras = [{ erro: 'O arquivo não é foto (JPG, PNG, WebP) nem PDF.' }];
    await escolherFoto(page, g, 'Escolher arquivo');
    const recusa = page.getByText('O arquivo não é foto (JPG, PNG, WebP) nem PDF.', { exact: true });
    await recusa.waitFor({ state: 'visible', timeout: 6000 }).catch(() => null);
    r = await chega(g, ['A foto ou o PDF', 'Tirar foto']);
    ok((await recusa.count()) > 0 && r.ok, 'a recusa da leitura diz o motivo e volta à foto');
    ok(S.envios.filter((e) => e.rota === 'POST /vencimentos').length === 2, 'nenhuma leitura gravou nada');
    ok(erros.length === 0, `sem erro de script (${erros.join(' | ')})`);
    await ctx.close();
  }

  // ══ 3c. o link do Mister: `/vencimentos?papel=<id>` abre a gaveta do papel ═════════════════════════════════════════
  {
    const { ctx, page, erros, S } = await abrir(1280);
    await listaPronta(page);
    // O id do link é o do banco (uuid): o papel de exemplo ganha um.
    const ext = S.papeis.find((p) => p.id === 'p-ext');
    ext.id = UUID_DO_LINK;
    await page.goto(`${base}/vencimentos?papel=${UUID_DO_LINK}`);
    const gl = gavetaDe(page, ext.nome);
    await gl.waitFor({ state: 'visible', timeout: 8000 }).catch(() => null);
    let r = await chega(gl, ['Já renovei']);
    ok(r.ok && S.pedidos.includes(`GET /vencimentos/${UUID_DO_LINK}`), 'o link abre a gaveta do papel, lido no servidor');
    await page.keyboard.press('Escape');
    // O papel que a pessoa não vê (ou que não existe): o servidor diz 404 e a gaveta mostra a mensagem dele.
    await page.goto(`${base}/vencimentos?papel=${UUID_DE_FORA}`);
    const gx = gavetaDe(page, 'Papel');
    await gx.waitFor({ state: 'visible', timeout: 8000 }).catch(() => null);
    r = await chega(gx, ['Papel não encontrado.', 'Tentar de novo']);
    ok(r.ok, `o papel que não se vê: a mensagem do servidor (falta: ${r.faltam.join(' | ')})`);
    // O que não é um id não vai ao servidor.
    const antes = S.pedidos.length;
    await page.goto(`${base}/vencimentos?papel=..%2Fopcoes`);
    await listaPronta(page);
    ok((await page.getByRole('dialog').count()) === 0 && !S.pedidos.slice(antes).some((x) => /^GET \/vencimentos\/[^?]/.test(x) && !x.startsWith('GET /vencimentos/opcoes')), 'o link sem um id de papel não abre nada');
    ok(erros.length === 0, `sem erro de script (${erros.join(' | ')})`);
    await ctx.close();
  }

  // ══ 4. editar o papel JÁ SALVO, com os valores como voltam do banco (ERR-227) ═════════════════════════════════════
  {
    const { ctx, page, erros, S } = await abrir(1280);
    await listaPronta(page);
    await page.getByRole('button', { name: 'Abrir: Extintores · Loja Centro', exact: true }).click();
    await chega(gavetaDe(page, 'Extintores'), ['Já renovei']);
    await botao(gavetaDe(page, 'Extintores'), 'Editar').click();
    const g = gavetaDe(page, 'Editar: Extintores');
    await g.waitFor({ state: 'visible', timeout: 5000 }).catch(() => null);
    const valores = {
      nome: await g.getByLabel('Nome do papel', { exact: true }).inputValue(),
      numero: await g.getByLabel('Número', { exact: true }).inputValue(),
      orgao: await g.getByLabel('Órgão ou empresa', { exact: true }).inputValue(),
      vence: await g.getByLabel('Vence em', { exact: true }).inputValue(),
      folga: await g.getByLabel('Quantos dias antes', { exact: true }).inputValue(),
      quem: await g.getByLabel('Quem cuida', { exact: true }).inputValue(),
      obs: await g.getByLabel('Observação', { exact: true }).inputValue(),
    };
    ok(
      valores.nome === 'Extintores' && valores.numero === 'Selo do Inmetro 2026/0045118-77' && valores.orgao === 'Empresa de recarga e manutenção de extintores de exemplo' &&
        valores.vence === '2027-01-15' && valores.folga === '45' && valores.quem === 'c1' && valores.obs.startsWith('Recarga dos 6 extintores'),
      `cada campo carregado como o banco devolveu (${JSON.stringify(valores)})`,
    );
    let r = await chega(g, ['Segurança · Loja Centro', 'Trocar o arquivo (opcional)', 'Guardado: extintores-recarga-2026.pdf. Sem arquivo novo, ele continua.', '01/12/2026, 45 dias antes. A DMS sugere 30.']);
    ok(r.ok, `a edição diz o arquivo guardado e a prévia com a folga do papel (falta: ${r.faltam.join(' | ')})`);
    const cortados = await camposCortados(page, '[role="dialog"]');
    ok(cortados.length === 0, `a data e a folga do banco cabem inteiras no campo ${cortados.join(' | ')}`);
    await g.getByLabel('Órgão ou empresa', { exact: true }).fill('Outra empresa de exemplo');
    await botao(g, 'Salvar').click();
    ok(await chegaNoServidor(() => S.envios.some((e) => e.rota === 'PUT /vencimentos/p-ext')), 'a edição vai ao servidor');
    const put = S.envios.find((e) => e.rota === 'PUT /vencimentos/p-ext')?.c ?? {};
    ok(Object.keys(put).join() === 'orgao' && put.orgao === 'Outra empresa de exemplo', `o PUT só com o que mudou (V16) (${JSON.stringify(put)})`);
    r = await chega(gavetaDe(page, 'Extintores'), ['Outra empresa de exemplo']);
    ok(r.ok, 'salvo, volta à gaveta do papel com o valor novo');
    ok(erros.length === 0, `sem erro de script (${erros.join(' | ')})`);
    await ctx.close();
  }

  // ══ 5. "O que esta loja precisa ter" ════════════════════════════════════════════════════════════════════════════
  {
    const { ctx, page, erros, S } = await abrir(1280);
    await listaPronta(page);
    await botao(main(page), 'O que esta loja precisa ter').click();
    const g = gavetaDe(page, 'O que esta loja precisa ter');
    await g.waitFor({ state: 'visible', timeout: 5000 }).catch(() => null);
    let r = await chega(g, ['O prazo e a norma de cada papel vêm das regras conferidas para a cidade.', 'Escolha a loja para ver a lista dela.', 'Não é parecer jurídico. Quem diz quem é dispensado é a prefeitura ou o estado.']);
    ok(r.ok && !S.pedidos.some((x) => x.startsWith('GET /vencimentos/precisa')), `com duas lojas, pede a loja antes de ler (falta: ${r.faltam.join(' | ')})`);
    await g.getByLabel('Loja', { exact: true }).selectOption('u2');
    ok(await chegaNoServidor(() => S.pedidos.includes('GET /vencimentos/precisa?unidadeId=u2')), 'a lista da loja escolhida vai ao servidor');
    r = await chega(g, ['Loja Avenida Principal · Niterói, RJ', 'Licença dos bombeiros', 'Guardado', 'Plano do ar-condicionado (PMOC)', 'Faltando', "Limpeza da caixa-d'água", 'Preciso ter', 'Não se aplica']);
    ok(r.ok, `a loja com a cidade, e cada papel com a marca e os botões dela (falta: ${r.faltam.join(' | ')})`);
    const linhaDe = (t) => g.locator('li', { hasText: t });
    r = await chega(linhaDe('Licença dos bombeiros'), ['5 anos · RJ (estado) · conferida em 21/12/2026', 'Regularização no Corpo de Bombeiros Militar do Estado']);
    ok(r.ok && (await linhaDe('Licença dos bombeiros').getByRole('link').count()) === 0, `o papel com a regra: prazo, onde vale, conferência e a norma (sem o endereço, sem link) (falta: ${r.faltam.join(' | ')})`);
    r = await chega(linhaDe("Limpeza da caixa-d'água"), [SEM_REGRA]);
    ok(r.ok, 'o papel sem regra aqui diz que vale a data do papel');
    ok((await botao(linhaDe('Licença dos bombeiros'), 'Preciso ter').count()) === 0, 'o guardado não oferece marca');
    await botao(linhaDe("Limpeza da caixa-d'água"), 'Preciso ter').click();
    ok(await chegaNoServidor(() => S.envios.some((e) => e.rota === 'POST /vencimentos/precisa')), '"Preciso ter" vai ao servidor');
    const marca = S.envios.find((e) => e.rota === 'POST /vencimentos/precisa')?.c ?? {};
    ok(marca.unidadeId === 'u2' && marca.tipo === 'caixa_dagua' && marca.marca === 'faltando' && Object.keys(marca).length === 3, `o corpo da marca (${JSON.stringify(marca)})`);
    r = await chega(linhaDe("Limpeza da caixa-d'água"), ['Faltando', 'Guardar o papel']);
    ok(r.ok, 'a linha relida como "Faltando", com "Guardar o papel"');
    await botao(linhaDe('Plano do ar-condicionado'), 'Guardar o papel').click();
    const gg = gavetaDe(page, 'Guardar um papel');
    await gg.waitFor({ state: 'visible', timeout: 5000 }).catch(() => null);
    await paraOsCampos(gg);
    ok(
      (await g.isHidden()) && (await gg.getByLabel('Loja', { exact: true }).inputValue()) === 'u2' && (await gg.getByLabel('Que papel é', { exact: true }).inputValue()) === 'pmoc',
      '"Guardar o papel" troca a lista pelo guardar, com a loja e o tipo',
    );
    ok(erros.length === 0, `sem erro de script (${erros.join(' | ')})`);
    await ctx.close();
  }

  // A loja sem a cidade: a lista diz por quê uma vez, com o caminho, e nenhuma linha repete.
  {
    const S = servidor();
    S.semCidade = true;
    const { ctx, page, erros } = await abrir(375, { S });
    await listaPronta(page);
    await botao(main(page), 'O que esta loja precisa ter').click();
    const g = gavetaDe(page, 'O que esta loja precisa ter');
    await g.waitFor({ state: 'visible', timeout: 5000 }).catch(() => null);
    await g.getByLabel('Loja', { exact: true }).selectOption('u1');
    const r = await chega(g, [SEM_CIDADE, 'Extintores', 'Preciso ter']);
    ok(r.ok && !r.t.includes('O Regem não sabe a cidade desta loja: vale') && !r.t.includes('conferida em'), `sem a cidade: o motivo e onde preencher, uma vez só (falta: ${r.faltam.join(' | ')})`);
    await medirAberto(page, 375, 'a lista da loja sem cidade', g, '[role="dialog"]');
    await page.screenshot({ path: foto('venc-sem-cidade-375.png') });
    ok(erros.length === 0, `sem erro de script (${erros.join(' | ')})`);
    await ctx.close();
  }

  // ══ 6. os estados: carregando, erro com "Tentar de novo" e o vazio ══════════════════════════════════════════════
  {
    const S = servidor();
    S.atrasoLista = 2500;
    S.falharLista = 1;
    S.falharOpcoes = 1;
    const { ctx, page, erros } = await abrir(1280, { S, espera: '#venc-titulo' });
    ok(await page.locator('main [aria-busy="true"]').isVisible().catch(() => false), 'carregando: a lista ocupada');
    ok((await page.locator('main [role="status"]', { hasText: 'Carregando os papéis…' }).count()) === 1, 'carregando: o aviso para o leitor de tela');
    ok((await resumo(page)) === '—', `carregando: "—" no lugar da contagem, nunca "0 papéis" (${await resumo(page)})`);
    const alertaOpcoes = page.locator('main [role="alert"]', { hasText: 'Não consegui ler as lojas e os tipos de papel.' });
    await alertaOpcoes.waitFor({ state: 'visible', timeout: 5000 }).catch(() => null);
    ok(await alertaOpcoes.isVisible(), 'as opções que não vieram: o aviso com "Tentar de novo"');
    ok((await botao(main(page), 'Guardar um papel').isDisabled()) && (await botao(main(page), 'O que esta loja precisa ter').isDisabled()), 'sem as opções, "Guardar" e "O que precisa ter" travados');
    const alertaLista = page.locator('main [role="alert"]', { hasText: 'Não consegui abrir os vencimentos agora.' });
    await alertaLista.waitFor({ state: 'visible', timeout: 6000 }).catch(() => null);
    let r = await chega(alertaLista, ['Não consegui abrir os vencimentos agora. Os avisos do último dia seguro continuam saindo.', 'Tentar de novo']);
    ok(r.ok && !(await main(page).innerText()).includes('Nenhum papel guardado'), 'a lista que não leu: a mensagem, nunca o vazio (V37)');
    ok((await resumo(page)) === '—', `a lista que não leu: "—" no lugar da contagem, nunca "0 papéis" (${await resumo(page)})`);
    S.vazia = true;
    await botao(alertaLista, 'Tentar de novo').click();
    r = await chega(main(page), ['Nenhum papel guardado ainda', 'Comece pela lista do que uma loja precisa ter, ou guarde a foto de um papel.', 'Ver o que esta loja precisa ter', '0 papéis']);
    ok(r.ok, `"Tentar de novo" lê de novo e o vazio diz por onde começar (falta: ${r.faltam.join(' | ')})`);
    // O vazio sem as opções: os botões dele também esperam — ativos, o clique não fazia nada e a gaveta abria sozinha depois.
    const guardarDoVazio = botao(main(page), 'Guardar um papel').last();
    const precisaDoVazio = botao(main(page), 'Ver o que esta loja precisa ter');
    ok((await botao(main(page), 'Guardar um papel').count()) === 2 && (await guardarDoVazio.isDisabled()) && (await precisaDoVazio.isDisabled()), 'o vazio sem as opções: "Ver o que esta loja precisa ter" e "Guardar um papel" travados também');
    await botao(alertaOpcoes, 'Tentar de novo').click();
    await alertaOpcoes.waitFor({ state: 'hidden', timeout: 5000 }).catch(() => null);
    ok((await libera(botao(main(page), 'Guardar um papel').first())) && (await libera(guardarDoVazio)) && (await libera(precisaDoVazio)), 'as opções lidas de novo liberam os botões');
    await botao(main(page), 'Ver o que esta loja precisa ter').click();
    ok(await gavetaDe(page, 'O que esta loja precisa ter').isVisible().catch(() => false), 'do vazio, "Ver o que esta loja precisa ter" abre a lista');
    ok(erros.length === 0, `sem erro de script (${erros.join(' | ')})`);
    await ctx.close();
  }

  // A lista veio e as opções não: abrir um papel não depende delas; só "Editar" espera.
  {
    const S = servidor();
    S.falharOpcoes = 1;
    const { ctx, page, erros } = await abrir(1280, { S });
    await listaPronta(page);
    const alertaOpcoes = page.locator('main [role="alert"]', { hasText: 'Não consegui ler as lojas e os tipos de papel.' });
    await alertaOpcoes.waitFor({ state: 'visible', timeout: 5000 }).catch(() => null);
    const abrirExtintores = page.getByRole('button', { name: /^Abrir: Extintores/ });
    await abrirExtintores.click();
    const g = gavetaDe(page, 'Extintores');
    let r = await chega(g, ['O último dia seguro foi 01/12/2026', 'Já renovei', 'Editar']);
    ok(r.ok, `sem as opções, "Abrir" mostra o papel (falta: ${r.faltam.join(' | ')})`);
    ok((await botao(g, 'Editar').isDisabled()) && (await botao(g, 'Já renovei').isEnabled()), 'sem as opções, "Editar" espera e "Já renovei" funciona');
    await page.keyboard.press('Escape');
    await g.waitFor({ state: 'hidden', timeout: 4000 }).catch(() => null);
    await botao(alertaOpcoes, 'Tentar de novo').click();
    ok(await libera(botao(main(page), 'Guardar um papel')), 'as opções lidas de novo liberam "Guardar um papel"');
    await abrirExtintores.click();
    r = await chega(g, ['Editar', 'Apagar']);
    ok(r.ok && (await libera(botao(g, 'Editar'))), 'com as opções, "Editar" libera e o presidente vê "Apagar"');
    ok(erros.length === 0, `sem erro de script (${erros.join(' | ')})`);
    await ctx.close();
  }

  // ══ 7. o gerente: sem os papéis reservados ══════════════════════════════════════════════════════════════════════
  {
    const { ctx, page, erros, S } = await abrir(1280, { S: servidor('gerente'), token: GERENTE });
    let r = await listaPronta(page);
    r = await chega(main(page), ['Extintores', 'Papel de saúde', 'Contratos, seguros e papéis de sócio não aparecem para o gerente.']);
    ok(r.ok && !/Seguro\b|Papel de sócio|Loja Avenida Principal|bombeiros/.test(r.t.replace('Contratos, seguros e papéis de sócio não aparecem para o gerente.', '')), `o gerente sem os reservados nem a outra loja, com a dica (${umaLinha(r.t, 300)})`);
    const tipos = await page.locator('#venc-tipo option').allInnerTexts();
    ok(!tipos.some((t) => /Contrato|Auto de infração|Papel de sócio/.test(t)), `o filtro de tipo sem as categorias reservadas (${tipos.join(' | ')})`);
    ok((await page.locator('#venc-loja').count()) === 0, 'uma loja só: sem o filtro de loja');
    await page.getByRole('button', { name: 'Abrir: Extintores · Loja Centro', exact: true }).click();
    const g = gavetaDe(page, 'Extintores');
    await chega(g, ['Já renovei']);
    ok((await botao(g, 'Apagar').count()) === 0 && (await botao(g, 'Editar').count()) === 1, 'o gerente sem "Apagar" (VD-7)');
    await botao(g, 'Editar').click();
    const ge = gavetaDe(page, 'Editar: Extintores');
    await ge.waitFor({ state: 'visible', timeout: 5000 }).catch(() => null);
    ok((await ge.getByLabel('Quem abre o arquivo', { exact: true }).count()) === 0 && !(await ge.innerText()).includes('já nascem em'), 'o gerente não escolhe quem abre o arquivo');
    await page.keyboard.press('Escape');
    await botao(main(page), 'Guardar um papel').click();
    const gg = gavetaDe(page, 'Guardar um papel');
    await gg.waitFor({ state: 'visible', timeout: 5000 }).catch(() => null);
    // V2: a foto de um papel reservado lida pelo gerente — o servidor não devolve nenhum campo, só a frase (VD-2).
    S.leituras = [SO_PRESIDENTE];
    await escolherFoto(page, gg, 'Tirar foto');
    let rr = await chega(gg, ['Este papel fica com o presidente', SO_PRESIDENTE.motivo, 'Tirar outra foto']);
    ok(rr.ok && (await botao(gg, 'Digitar os campos').count()) === 0, `o reservado lido pelo gerente para aí, sem "Digitar os campos" (falta: ${rr.faltam.join(' | ')})`);
    await botao(gg, 'Tirar outra foto').click();
    rr = await chega(gg, ['A foto ou o PDF']);
    ok(rr.ok && (await gg.getByLabel('Loja', { exact: true }).count()) === 0, 'o gerente volta à foto, sem escolher a loja (uma só)');
    await paraOsCampos(gg);
    const opcoesDeTipo = await gg.getByLabel('Que papel é', { exact: true }).locator('option').allInnerTexts();
    ok(!opcoesDeTipo.some((t) => /Seguro|Contrato do aluguel|Auto de infração|Papel de sócio/.test(t)) && (await gg.getByLabel('Loja', { exact: true }).count()) === 0, `o gerente guarda só os tipos dele, na loja dele (${opcoesDeTipo.length} opções)`);
    ok(!S.pedidos.some((x) => /p-seguro|p-socio/.test(x)), 'nenhum pedido aos papéis reservados');
    ok(erros.length === 0, `sem erro de script (${erros.join(' | ')})`);
    await ctx.close();
  }

  // ══ 8. trocar a largura com o diálogo aberto (ERR-347) ═════════════════════════════════════════════════════════
  {
    const { ctx, page, erros } = await abrir(1440);
    await listaPronta(page);
    await page.getByRole('button', { name: 'Abrir: Extintores · Loja Centro', exact: true }).click();
    const g = gavetaDe(page, 'Extintores');
    await chega(g, ['Já renovei']);
    await botao(g, 'Já renovei').click();
    const d = gavetaDe(page, 'Dar baixa com o comprovante');
    await d.waitFor({ state: 'visible', timeout: 5000 }).catch(() => null);
    for (const w of [375, 1440, 320]) {
      await page.setViewportSize({ width: w, height: w < 700 ? 820 : 900 });
      await page.waitForTimeout(250);
      // Trocar de arranjo pode fechar a peça (ERR-347): se fechou, reabre — a medida só vale com ela aberta.
      if (!(await d.isVisible())) {
        ok(false, `${w}: o diálogo "Dar baixa" fechou ao trocar a largura`);
        if (!(await g.isVisible())) await page.getByRole('button', { name: 'Abrir: Extintores · Loja Centro', exact: true }).click();
        await botao(g, 'Já renovei').click();
        await d.waitFor({ state: 'visible', timeout: 5000 }).catch(() => null);
      }
      await medirAberto(page, `${w} (trocando a largura)`, 'o diálogo "Dar baixa" por cima da gaveta', d, '[role="dialog"]');
    }
    ok(erros.length === 0, `sem erro de script (${erros.join(' | ')})`);
    await ctx.close();
  }

  // ══ 9. as 16 larguras ═══════════════════════════════════════════════════════════════════════════════════════════
  for (const w of larguras) {
    // ── o presidente: a lista, a situação, a gaveta e o que abre por cima dela, editar, guardar e o "precisa" ──
    {
      const { ctx, page, erros, S } = await abrir(w);
      let r = await listaPronta(page);
      ok(r.ok, `${w}: a lista chega`);
      await medirAberto(page, w, 'a lista com as situações e os filtros', main(page), 'main');
      if (FOTOS.includes(w)) await page.screenshot({ path: foto(`venc-lista-${w}.png`) });
      if (w === 375) await fotosDasPartes(main(page), 'ul[aria-label="Papéis e prazos"] > li', 'cartao', w);

      await botao(page.locator('main [role="group"][aria-label="Situação"]'), 'Passaram do dia seguro 1').click();
      ok(await resumoChega(page, '1 papel'), `${w}: a situação ligada filtra (${await resumo(page)})`);
      await medirAberto(page, w, 'a lista com uma situação ligada', main(page), 'main');
      await botao(page.locator('main [role="group"][aria-label="Situação"]'), 'Passaram do dia seguro 1').click();
      await chega(main(page), ['9 papéis', 'Alvará']);

      // a gaveta do papel (o de valores compridos, com todos os botões)
      await page.getByRole('button', { name: 'Abrir: Extintores · Loja Centro', exact: true }).click();
      const g = gavetaDe(page, 'Extintores');
      r = await chega(g, ['O que aconteceu', 'A regra da cidade', 'Já renovei', 'Abrir pedido de manutenção']);
      ok(r.ok, `${w}: a gaveta do papel abre inteira (falta: ${r.faltam.join(' | ')})`);
      await medirAberto(page, w, 'a gaveta do papel', g, '[role="dialog"]');
      if (FOTOS.includes(w)) await page.screenshot({ path: foto(`venc-gaveta-${w}.png`) });
      await fotosDasPartes(g, 'section', 'gaveta', w);

      // por cima dela: "Já renovei" e "Apagar", cada um aberto nesta largura, e o Esc fecha só ele
      for (const [rotulo, abrirCom, peca] of [
        ['o diálogo "Dar baixa"', () => botao(g, 'Já renovei').click(), gavetaDe(page, 'Dar baixa com o comprovante')],
        ['o diálogo "Apagar este papel?"', () => botao(g, 'Apagar').click(), alerta(page, 'Apagar este papel?')],
      ]) {
        await abrirCom();
        await peca.waitFor({ state: 'visible', timeout: 5000 }).catch(() => null);
        await medirAberto(page, w, rotulo, peca, '[role="dialog"], [role="alertdialog"]');
        if (FOTOS.includes(w)) await page.screenshot({ path: foto(`venc-${rotulo.includes('Apagar') ? 'apagar' : 'baixa'}-${w}.png`) });
        await page.keyboard.press('Escape');
        await peca.waitFor({ state: 'hidden', timeout: 4000 }).catch(() => null);
        ok((await peca.isHidden()) && (await g.isVisible()), `${w}: o Esc fecha só ${rotulo} (ERR-275)`);
      }

      // "Editar" com o registro salvo (ERR-227)
      await botao(g, 'Editar').click();
      const ge = gavetaDe(page, 'Editar: Extintores');
      r = await chega(ge, ['Guardado: extintores-recarga-2026.pdf', 'A DMS sugere 30.']);
      ok(r.ok, `${w}: "Editar" abre com o papel salvo`);
      await medirAberto(page, w, '"Editar" com os valores do banco', ge, '[role="dialog"]');
      const cortados = await camposCortados(page, '[role="dialog"]');
      ok(cortados.length === 0, `${w}: a data e a folga do banco cabem no campo ${cortados.join(' | ')}`);
      if (FOTOS.includes(w)) await fotosDasPartes(ge, 'section', 'editar', w);
      await page.keyboard.press('Escape');
      await ge.waitFor({ state: 'hidden', timeout: 4000 }).catch(() => null);

      // "Guardar um papel": o comum preenchido e o de saúde
      await botao(main(page), 'Guardar um papel').click();
      const gg = gavetaDe(page, 'Guardar um papel');
      await gg.waitFor({ state: 'visible', timeout: 5000 }).catch(() => null);
      await gg.getByLabel('Loja', { exact: true }).selectOption('u2');
      // V2: a foto, a foto que não deu e os campos com o que a foto mostrou.
      r = await chega(gg, ['A foto ou o PDF', 'Não tenho o papel aqui: quero só anotar a data']);
      ok(r.ok, `${w}: o guardar começa pela foto`);
      await medirAberto(page, w, '"Guardar um papel": a foto', gg, '[role="dialog"]');
      S.leituras = [LIDO_SEM_DATA];
      await escolherFoto(page, gg, 'Escolher arquivo');
      r = await chega(gg, ['Não consegui ler a data deste papel', 'Digitar os campos']);
      ok(r.ok, `${w}: a foto que não deu`);
      await medirAberto(page, w, '"Guardar um papel": a foto que não deu', gg, '[role="dialog"]');
      await botao(gg, 'Tirar outra foto').click();
      S.leituras = [LIDO_DE_EXEMPLO];
      await escolherFoto(page, gg, 'Tirar foto');
      r = await chega(gg, ['O que eu li', 'Li "18/04/2027" no canto de baixo do papel. Confira com ele na mão.']);
      ok(r.ok, `${w}: os campos com o que a foto mostrou`);
      ok((await gg.getByLabel('Que papel é', { exact: true }).inputValue()) === 'avcb', `${w}: o tipo lido`);
      await gg.getByLabel('Vence em', { exact: true }).fill('2027-08-31');
      await gg.getByLabel('Quem cuida', { exact: true }).selectOption('c2');
      r = await chega(gg, ['02/06/2027, 90 dias antes.', '5 anos · RJ (estado) · conferida em 21/12/2026', 'Presidente, C&O e o gerente da Loja Avenida Principal']);
      ok(r.ok, `${w}: o guardar preenchido (falta: ${r.faltam.join(' | ')})`);
      await medirAberto(page, w, '"Guardar um papel" preenchido', gg, '[role="dialog"]');
      if (FOTOS.includes(w)) await fotosDasPartes(gg, 'section', 'guardar', w);
      await gg.getByLabel('Que papel é', { exact: true }).selectOption('saude');
      r = await chega(gg, ['Papel de saúde não fica no Regem', 'Guardar só a data']);
      ok(r.ok, `${w}: o guardar do papel de saúde`);
      await medirAberto(page, w, '"Guardar um papel" de saúde', gg, '[role="dialog"]');
      await page.keyboard.press('Escape');
      await gg.waitFor({ state: 'hidden', timeout: 4000 }).catch(() => null);

      // "O que esta loja precisa ter", com a loja escolhida
      await botao(main(page), 'O que esta loja precisa ter').click();
      const gp = gavetaDe(page, 'O que esta loja precisa ter');
      await gp.waitFor({ state: 'visible', timeout: 5000 }).catch(() => null);
      await gp.getByLabel('Loja', { exact: true }).selectOption('u2');
      r = await chega(gp, ["Limpeza da caixa-d'água", 'Plano do ar-condicionado (PMOC)', 'Guardar o papel', 'Não é parecer jurídico.']);
      ok(r.ok, `${w}: "O que esta loja precisa ter" com a lista da loja`);
      await medirAberto(page, w, '"O que esta loja precisa ter"', gp, '[role="dialog"]');
      // A loja com mais regras (e o endereço comprido da norma).
      await gp.getByLabel('Loja', { exact: true }).selectOption('u1');
      r = await chega(gp, ['Loja Centro · Rio de Janeiro, RJ', '6 meses · Rio de Janeiro, RJ · conferida em 21/12/2026', 'Decreto Rio 57.501/2026']);
      ok(r.ok, `${w}: a lista com as regras da cidade (falta: ${r.faltam.join(' | ')})`);
      await medirAberto(page, w, '"O que esta loja precisa ter" com as regras da cidade', gp, '[role="dialog"]');
      if (FOTOS.includes(w)) await fotosDasPartes(gp, 'li', 'precisa', w);
      await page.keyboard.press('Escape');
      ok(erros.length === 0, `${w}: sem erro de script (${erros.join(' | ')})`);
      await ctx.close();
    }

    // ── os estados: carregando, erro com "Tentar de novo" (a lista e as opções) e o vazio ──
    {
      const S = servidor();
      S.atrasoLista = 2500;
      S.falharLista = 1;
      S.falharOpcoes = 1;
      const { ctx, page, erros } = await abrir(w, { S });
      const ocupada = page.locator('main [aria-busy="true"]');
      await medirAberto(page, w, 'o carregando', ocupada, 'main');
      const alertaLista = page.locator('main [role="alert"]', { hasText: 'Não consegui abrir os vencimentos agora.' });
      await alertaLista.waitFor({ state: 'visible', timeout: 6000 }).catch(() => null);
      await page.locator('main [role="alert"]', { hasText: 'Não consegui ler as lojas' }).waitFor({ state: 'visible', timeout: 4000 }).catch(() => null);
      await medirAberto(page, w, 'o erro da lista e das opções com "Tentar de novo"', alertaLista, 'main');
      if (FOTOS.includes(w)) await page.screenshot({ path: foto(`venc-erro-${w}.png`) });
      S.vazia = true;
      await botao(alertaLista, 'Tentar de novo').click();
      const vazio = page.locator('main', { hasText: 'Nenhum papel guardado ainda' });
      await vazio.waitFor({ state: 'visible', timeout: 5000 }).catch(() => null);
      await medirAberto(page, w, 'o vazio', page.getByText('Nenhum papel guardado ainda', { exact: true }), 'main');
      if (FOTOS.includes(w)) await page.screenshot({ path: foto(`venc-vazio-${w}.png`) });
      ok(erros.length === 0, `${w}: estados sem erro de script (${erros.join(' | ')})`);
      await ctx.close();
    }

    // ── o gerente ──
    {
      const { ctx, page, erros } = await abrir(w, { S: servidor('gerente'), token: GERENTE });
      const r = await chega(main(page), ['Extintores', 'Contratos, seguros e papéis de sócio não aparecem para o gerente.']);
      ok(r.ok && !/Seguro\b|Papel de sócio|Loja Avenida Principal/.test(r.t.replace('Contratos, seguros e papéis de sócio não aparecem para o gerente.', '')), `${w}: o gerente sem os reservados, com a dica`);
      await medirAberto(page, w, 'a lista do gerente', main(page), 'main');
      if (FOTOS.includes(w)) await page.screenshot({ path: foto(`venc-gerente-${w}.png`) });
      ok(erros.length === 0, `${w}: gerente sem erro de script (${erros.join(' | ')})`);
      await ctx.close();
    }
  }
}
