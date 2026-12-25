import type { NotaParaOMister } from '../notas-compra/notas-compra.regras';
import { somarDias } from '../../common/data';
import { fusoValido } from '../../common/dia-util';
import { dataNaTela } from '../vencimentos/vencimentos.regras';
import { diaDoAvisoDaLoja } from './mister-avisos-vencimentos';
import type { Situacao } from './mister-avisos.regras';

/* eslint-disable @typescript-eslint/no-explicit-any */

// AS NOTAS DE COMPRA NO MISTER (fase N3; protótipo `mockups/regem-notas-de-compra-sefaz.html`, "No celular", NS-4, NS-5,
// NS-7, NS-8). As regras puras dos avisos; quem lê o banco é a volta dos avisos (`mister-avisos.service.ts`, a fonte 19), com as
// notas que o serviço da tela entrega (`NotasCompraService.paraOMister`, a MESMA régua da lista).
//  • "Bateram" (NS-4): um aviso por empresa e por dia, às 9h da loja, só ao presidente — "Confirmar as N" (o PIN de aprovação
//    pela página do link), "Agora não" (volta no último dia seguro, nunca antes) e "Ver as notas". O lote aberto mantém a chave
//    e só encolhe: sai a nota que mudou, que deixou de bater ou que chegou ao último dia seguro (essa vai para o obrigatório).
//  • A diferença (NS-5): a pergunta ao gerente ("Contei errado" / "Não chegou" / "Ver a nota"); a resposta — daqui ou da gaveta da
//    tela — fica na nota (`nota_compra.anotacao`), e o "Não chegou" vira aviso ao presidente, para falar com o fornecedor antes de
//    confirmar.
//  • "Avisar o presidente" (NS-3): a nota que bateu vai a ele pronta para confirmar; a outra, com o que falta nela.
//  • O fornecedor desconhecido (NS-8): a pergunta ao presidente ("Conheço" / "Não conheço" / "Ver a nota"); o "Não conheço" só
//    PERGUNTA (o prefixo `perg:`): a IA pede o motivo e propõe a resposta com o PIN.
//  • O último dia seguro (NS-7): OBRIGATÓRIO (`mister-travas.ts`), texto fixo, às 9h da loja, um lembrete 6 horas depois, ao
//    presidente e ao gerente da loja — o gerente sem os botões de responder. Um aviso por loja com as notas do dia, nunca um por
//    nota; a nota respondida sai dele, e ele fecha calado com a última.
//  • Tudo calado com `NOTAS_SEFAZ` desligada ou sem a busca ligada na loja: a nota nem chega aqui, e o aviso aberto fecha.
//  • O texto da nota (o nome do fornecedor, os itens) é DADO de fora: entra limpo (sem endereço, sem e-mail) e cortado.

export const TIPOS_DE_NOTA_DE_COMPRA = [
  'nota_compra_prontas',
  'nota_compra_diferenca',
  'nota_compra_faltou',
  'nota_compra_desconhecido',
  'nota_compra_dia_seguro',
] as const;
export type TipoDeNotaDeCompra = (typeof TIPOS_DE_NOTA_DE_COMPRA)[number];
export const ehAvisoDeNotaDeCompra = (t: unknown): t is TipoDeNotaDeCompra => (TIPOS_DE_NOTA_DE_COMPRA as readonly string[]).includes(String(t));

/** Os que vão só ao presidente: responder à SEFAZ é dele (NS-3), e o "não chegou" do gerente é para ele decidir. */
export const NOTAS_SO_DO_PRESIDENTE: readonly TipoDeNotaDeCompra[] = ['nota_compra_prontas', 'nota_compra_faltou', 'nota_compra_desconhecido'];

/** O aviso desta nota pode ir a esta pessoa? Os outros tipos: sim (a régua deles é outra). A mesma no WhatsApp e no "Para você". */
export function notaPodeIrA(a: { tipo: string }, nivel: string | null | undefined): boolean {
  if (!ehAvisoDeNotaDeCompra(a.tipo)) return true;
  if ((NOTAS_SO_DO_PRESIDENTE as readonly string[]).includes(a.tipo)) return nivel === 'presidente';
  return nivel === 'presidente' || nivel === 'gerente';
}

/** A hora do lembrete do último dia seguro: 6 horas depois do aviso das 9h. */
export const HORA_DO_LEMBRETE_DA_NOTA = 15;
/** A pergunta nova (a diferença, o fornecedor desconhecido, o lote) só abre de dia; a que abriu continua. */
const HORA_DA_PRIMEIRA_PERGUNTA = 9;
const HORA_DA_ULTIMA_PERGUNTA = 21;
/** O lote do dia vai com até 50 notas (o mesmo teto da confirmação em lote); as outras ficam para o dia seguinte. */
const MAX_DO_LOTE = 50;
/** O pedido do gerente ("Pode avisar" na conversa, "Avisar o presidente" na tela) vale por 7 dias. */
const DIAS_DO_PEDIDO = 7;

/** O botão que o serviço das notas no Mister trata (`mister-notas-compra.service.ts`). */
export const PREFIXO_DA_NOTA = 'ncp:';
/** "Não conheço" só PERGUNTA: o mesmo prefixo de `PREFIXO_DA_PERGUNTA` (`mister-avisos.regras.ts`), que ninguém registra. */
export const BOTAO_NAO_CONHECO = 'perg:nao-conheco-nota';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export type AcaoDoBotaoDaNota = 'conf' | 'depois' | 'ver' | 'conheco' | 'chegou' | 'faltou' | 'avisar' | 'deixa';
const BOTAO = /^ncp:(conf|depois|ver|conheco|chegou|faltou|avisar|deixa):([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i;

/** O botão das notas: a ação e o alvo (o id do aviso; no "Pode avisar" e no "Deixa", o id da nota). */
export function lerBotaoDaNota(id: unknown): { acao: AcaoDoBotaoDaNota; alvo: string } | null {
  const m = BOTAO.exec(String(id ?? ''));
  return m ? { acao: m[1].toLowerCase() as AcaoDoBotaoDaNota, alvo: m[2].toLowerCase() } : null;
}

const botao = (acao: AcaoDoBotaoDaNota, alvo: string, titulo: string) => ({ id: `${PREFIXO_DA_NOTA}${acao}:${alvo}`, titulo });

/** As notas de que o aviso fala: a lista (as que bateram, as do último dia seguro) ou a única (as perguntas). */
export function notasDoAviso(dados: any): { id: string; versao: string; pronta: boolean }[] {
  const lista: any[] = Array.isArray(dados?.notas) ? dados.notas : [{ id: dados?.notaId, versao: dados?.versao }];
  return lista
    .filter((r) => typeof r?.id === 'string' && UUID.test(r.id))
    .map((r) => ({ id: r.id.toLowerCase(), versao: String(r.versao ?? ''), pronta: r.pronta === true }));
}

/** Os botões do aviso aberto para quem o recebe (no máximo 3, títulos de até 20 letras — o limite do WhatsApp). */
export function botoesDaNota(a: { id: string; tipo: string; dados?: any }, nivel: string): { id: string; titulo: string }[] {
  const presidente = nivel === 'presidente';
  const ver = botao('ver', a.id, 'Ver a nota');
  switch (a.tipo) {
    case 'nota_compra_prontas': {
      const n = notasDoAviso(a.dados).length;
      if (!presidente || !n) return [];
      return [
        botao('conf', a.id, n === 1 ? 'Confirmar' : `Confirmar as ${n}`),
        ...(typeof a.dados?.ultimoDiaSeguro === 'string' ? [botao('depois', a.id, 'Agora não')] : []),
        botao('ver', a.id, n === 1 ? 'Ver a nota' : 'Ver as notas'),
      ];
    }
    case 'nota_compra_diferenca':
      return presidente || nivel === 'gerente' ? [botao('chegou', a.id, 'Contei errado'), botao('faltou', a.id, 'Não chegou'), ver] : [];
    case 'nota_compra_faltou':
      return presidente ? [ver] : [];
    case 'nota_compra_desconhecido':
      return presidente ? [botao('conheco', a.id, 'Conheço'), { id: BOTAO_NAO_CONHECO, titulo: 'Não conheço' }, ver] : [];
    case 'nota_compra_dia_seguro': {
      const notas = notasDoAviso(a.dados);
      const uma = notas.length <= 1;
      const verEstas = uma ? ver : botao('ver', a.id, 'Ver as notas');
      if (nivel === 'gerente') return [verEstas];
      if (!presidente) return [];
      // Com várias, "Não conheço" não diz qual: ele fica para a conversa e para a tela.
      const prontas = notas.filter((n) => n.pronta).length;
      return [
        ...(prontas ? [botao('conf', a.id, uma ? 'Confirmar' : prontas === 1 ? 'Confirmar 1 nota' : `Confirmar as ${prontas}`)] : []),
        ...(uma ? [{ id: BOTAO_NAO_CONHECO, titulo: 'Não conheço' }] : []),
        verEstas,
      ];
    }
    default:
      return [];
  }
}

/**
 * Os botões que só existem na conversa: o "Não conheço" (a IA pergunta o motivo) e o "Agora não" (a tela "Para você" tem o dela).
 * Na tela eles não aparecem: o toque dali era recusado.
 */
export const botaoSoDaConversa = (id: string): boolean => id.startsWith('perg:') || id.startsWith(`${PREFIXO_DA_NOTA}depois:`);

/**
 * Pela conexão por QR Code o WhatsApp não tem botão: eles virariam uma lista "responda com o número", e o "1" autoriza a última
 * proposta aberta da pessoa — outra coisa. O aviso das notas sai sem os botões, com o lugar de responder.
 */
export const RESPONDA_NA_TELA = 'Para responder, abra Mister › Para você, no Regem.';

/** O texto e os botões do aviso como saem por esta conexão. Só o das notas muda, e só pelo QR Code (`semJanela`). */
export function avisoPelaConexao<B extends { id: string }>(a: { tipo: string }, texto: string, botoes: B[], semJanela: boolean): { texto: string; botoes: B[] } {
  if (!semJanela || !ehAvisoDeNotaDeCompra(a.tipo)) return { texto, botoes };
  // Só o "Ver a nota" não pede resposta: aí não há o que dizer no lugar dele.
  return { texto: botoes.some((b) => !b.id.startsWith(`${PREFIXO_DA_NOTA}ver:`)) ? `${texto}\n\n${RESPONDA_NA_TELA}` : texto, botoes: [] };
}

/**
 * "Agora não" numa nota (NS-4): o Mister volta a falar dela no último dia seguro (`fala`), nunca antes. Quem fala nesse dia é o
 * aviso obrigatório das 9h; por isso este aviso fica calado até o dia seguinte ao último dia seguro (no lote, ao da última nota)
 * — calado só até a véspera, ele voltava às 8h30 e o obrigatório saía meia hora depois, com a mesma nota.
 */
export function adiarAteODiaSeguro(dados: any): { fala: string; ate: string } | null {
  const data = (v: unknown) => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null);
  const fala = data(dados?.ultimoDiaSeguro);
  if (!fala) return null;
  const fim = data(dados?.ultimoDiaDoLote) ?? fala;
  return { fala, ate: somarDias(fim > fala ? fim : fala, 1) };
}

// ───────────────────────────── o texto que vem de fora ─────────────────────────────

const ENDERECO = /\b(?:https?:\/\/|www\.)\S+|\b[\w.+-]+@[\w-]+(?:\.[\w-]+)+|\b[a-z0-9-]+(?:\.[a-z0-9-]+)*\.(?:com|net|org|br|io|app|xyz|info|site|online|link|me|co)\b\S*/gi;
/** A razão social abreviada sem espaço ("IND.COM.LTDA", "J.R.COM.DE", "LTDA.ME") tem cara de endereço e não é. */
const ABREVIADO = /^(?:[a-z]|ind|com|imp|exp|rep|repr|dist|prod|serv|alim|beb|cia|ltda|eireli|epp)\.|\.me$/i;
// eslint-disable-next-line no-control-regex
const CONTROLE = /[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060-\u206f]/g;

/** O endereço sai; a abreviação fica, com um espaço depois de cada ponto — assim o celular nunca a transforma em link. */
const semEndereco = (m: string) => (!/[/@:]/.test(m) && !/^www\./i.test(m) && ABREVIADO.test(m) ? m.replace(/\.(?=\S)/g, '. ') : '[endereço tirado]');

/** O texto de fora (o nome do fornecedor, a frase do item) limpo para entrar num aviso: sem endereço, sem e-mail, numa linha. */
export function textoDeFora(t: unknown, max = 60): string {
  const limpo = String(t ?? '')
    .replace(CONTROLE, ' ')
    .replace(ENDERECO, semEndereco)
    .replace(/[*_~`]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  return limpo.length > max ? `${limpo.slice(0, max - 1).trimEnd()}…` : limpo;
}

/**
 * A mensagem com botões leva até 1.024 letras no WhatsApp, e o que passa é cortado no meio (a pergunta do fim sumia). O título e o
 * detalhe cabem aqui com folga para o que a volta põe em torno deles ("Lembrete", "Você pediu para eu voltar a falar disto").
 */
export const LETRAS_DO_AVISO = 940;

/** As linhas inteiras que cabem no espaço, até o máximo; as outras viram "• e mais N". */
export function linhasQueCabem(linhas: string[], espaco: number, maximo: number): string {
  const ficam: string[] = [];
  let usadas = '• e mais 999'.length;
  for (const l of linhas.slice(0, maximo)) {
    if (usadas + l.length + 1 > espaco) break;
    ficam.push(l);
    usadas += l.length + 1;
  }
  const faltam = linhas.length - ficam.length;
  return [...ficam, ...(faltam > 0 ? [`• e mais ${faltam}`] : [])].join('\n');
}

/** O detalhe do aviso: a abertura, as linhas que cabem e o fecho — o fecho é a pergunta, e nunca é ele que se corta. */
function detalheComLinhas(titulo: string, abertura: string, linhas: string[], fecho: string, maximo: number): string {
  const espaco = LETRAS_DO_AVISO - titulo.length - abertura.length - fecho.length - 6;
  return [abertura, linhasQueCabem(linhas, espaco, maximo), fecho].filter(Boolean).join('\n\n');
}

const reais = (v: number) => `R$ ${v.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
type DeQuemEANota = Pick<NotaParaOMister, 'numero' | 'fornecedor' | 'loja'>;
const nomeDaNota = (n: DeQuemEANota) => `nota ${n.numero ?? 'sem número'} da ${textoDeFora(n.fornecedor) || 'fornecedor sem nome'}`;
const daLoja = (n: DeQuemEANota) => textoDeFora(n.loja, 40) || 'loja';
/** "nota 48213 da Frios da Serra · Loja Centro" — o nome de uma nota na conversa e na tela (o texto de fora já limpo). */
export const rotuloDaNota = (n: DeQuemEANota) => `${nomeDaNota(n)} · ${daLoja(n)}`;
export const primeiroNome = (nome: unknown) => textoDeFora(String(nome ?? '').trim().split(/\s+/)[0] ?? '', 30);
const maiuscula = (s: string) => (s ? s[0].toUpperCase() + s.slice(1) : s);

function horaDaLoja(agora: Date, fuso: string | null | undefined): number {
  return Number(agora.toLocaleTimeString('en-GB', { timeZone: fusoValido(fuso), hour12: false }).slice(0, 2)) % 24;
}

// ───────────────────────────── as situações ─────────────────────────────

/** Um aviso destes tipos que já existiu (aberto ou fechado, dos últimos dias): o que a fonte precisa para não repetir. */
export interface AvisoDaNotaVisto {
  tenantId: string;
  tipo: string;
  chave: string;
  aberto: boolean;
  abertoEm: string;
  dados: any;
}

const chaveDaDiferenca = (notaId: string) => `nota_compra:${notaId}:diferenca`;
const chaveDoDesconhecido = (notaId: string) => `nota_compra:${notaId}:desconhecido`;
const chaveDoFaltou = (notaId: string) => `nota_compra:${notaId}:faltou`;
const chaveDoChamado = (notaId: string) => `nota_compra:${notaId}:chamou`;
export const chaveDoPedido = (notaId: string) => `pedido:${notaId}`;
/** O último dia seguro, por loja: `notas_dia_seguro:<loja>:<dia em que abriu>:<a primeira nota>`. */
const PREFIXO_DO_DIA_SEGURO = 'notas_dia_seguro:';

/** O que a loja disse do que chegou, para quem vai responder: só enquanto a nota não bate com o recebimento. */
function ditoPelaLoja(n: NotaParaOMister): { quem: string; faltou: boolean } | null {
  const a = n.anotacao;
  return n.pronta || !a || a.resposta === 'conheco' ? null : { quem: primeiroNome(a.porNome) || 'O gerente', faltou: a.resposta === 'faltou' };
}

/** O que falta na nota que o gerente pede ao presidente para ver. */
const FALTA_NA_NOTA: Record<string, string> = {
  casou: 'Ela casou com o pedido, e falta conferir o que chegou.',
  diferenca: 'Ela não bate com o pedido.',
  sem_pedido: 'Nenhum pedido bate com ela.',
  desconhecido: 'O fornecedor não está em Cadastros › Fornecedores.',
};

/**
 * O último dia seguro (NS-7): as notas da loja que chegaram nele e ainda pedem resposta, num aviso só. O aviso aberto mantém a chave
 * e só encolhe; a nota que chega nele depois abre outro — ela nunca entra calada num aviso que a pessoa já leu. O marco do lembrete
 * vira uma vez e não volta (o "dia" do aviso vira às 9h).
 */
function doUltimoDiaSeguro(notas: NotaParaOMister[], vistos: AvisoDaNotaVisto[], agora: Date): Situacao[] {
  const fora: Situacao[] = [];
  const porLoja = new Map<string, NotaParaOMister[]>();
  for (const n of notas) porLoja.set(n.unidadeId, [...(porLoja.get(n.unidadeId) ?? []), n]);
  for (const [unidadeId, daqui] of porLoja) {
    const { tenantId, fuso } = daqui[0];
    const dia = diaDoAvisoDaLoja(agora, fuso);
    const hora = horaDaLoja(agora, fuso);
    const prefixo = `${PREFIXO_DO_DIA_SEGURO}${unidadeId}:`;
    const aviso = (chave: string, lista: NotaParaOMister[]): Situacao => {
      const uma = lista.length === 1 ? lista[0] : null;
      const seguros = lista.map((n) => n.ultimoDiaSeguro as string).sort();
      const prazos = lista.map((n) => n.prazo).filter((p): p is string => !!p).sort();
      const prontas = lista.filter((n) => n.pronta).length;
      const passou = seguros[seguros.length - 1] < dia;
      let titulo: string;
      let detalhe: string;
      if (uma) {
        const dito = ditoPelaLoja(uma);
        titulo = `${maiuscula(rotuloDaNota(uma))}: ${passou ? `passou do último dia seguro para responder (${dataNaTela(seguros[0])})` : 'hoje é o último dia seguro para responder'}`;
        detalhe = [
          uma.prazo ? `Sem resposta, em ${dataNaTela(uma.prazo)} a compra passa a valer como feita.` : '',
          dito ? `${dito.quem} anotou que ${dito.faltou ? 'parte da nota não chegou: fale com o fornecedor antes de confirmar.' : 'chegou tudo e que a contagem do recebimento ficou errada.'}` : '',
          'Responder à SEFAZ é do presidente, com o PIN de aprovação: por aqui ou em Estoque › Notas de compra.',
        ]
          .filter(Boolean)
          .join(' ');
      } else {
        titulo = `${lista.length} notas de compra · ${daLoja(lista[0])}: ${passou ? 'passou do' : seguros[0] === dia ? 'hoje é o' : 'chegou o'} último dia seguro para responder`;
        const linhas = lista.map((n) => {
          const dito = ditoPelaLoja(n);
          return `• ${textoDeFora(n.fornecedor) || 'sem nome'} · nota ${n.numero ?? 'sem número'}${n.prazo ? ` · ${dataNaTela(n.prazo)}` : ''}${dito ? ` · ${dito.quem}: ${dito.faltou ? 'parte não chegou' : 'chegou tudo'}` : ''}`;
        });
        const onde =
          prontas === lista.length
            ? ': por aqui ou em Estoque › Notas de compra.'
            : prontas
              ? `. Por aqui, só ${prontas === 1 ? 'a que bateu' : `as ${prontas} que bateram`} com o pedido e com o que chegou; as outras, em Estoque › Notas de compra.`
              : ', em Estoque › Notas de compra.';
        detalhe = detalheComLinhas(titulo, 'Sem resposta, cada compra passa a valer como feita na data ao lado dela.', linhas, `Responder à SEFAZ é do presidente, com o PIN de aprovação${onde}`, 10);
      }
      return {
        tenantId,
        unidadeId,
        tipo: 'nota_compra_dia_seguro',
        chave,
        titulo,
        detalhe,
        dados: {
          notas: lista.map((n) => ({ id: n.id, versao: n.versao, pronta: n.pronta })),
          ultimoDiaSeguro: seguros[0],
          prazo: prazos[0] ?? null,
          marco: chave.slice(prefixo.length, prefixo.length + 10) < dia || hora >= HORA_DO_LEMBRETE_DA_NOTA || hora < HORA_DA_PRIMEIRA_PERGUNTA ? 'lembrete' : 'dia_seguro',
        },
      };
    };
    const livres = new Map(daqui.map((n) => [n.id, n]));
    for (const v of vistos.filter((x) => x.tenantId === tenantId && x.aberto && x.tipo === 'nota_compra_dia_seguro' && x.chave.startsWith(prefixo))) {
      const ficam = notasDoAviso(v.dados)
        .map((r) => livres.get(r.id))
        .filter((n): n is NotaParaOMister => !!n);
      if (!ficam.length) continue;
      ficam.forEach((n) => livres.delete(n.id));
      fora.push(aviso(v.chave, ficam));
    }
    const novas = [...livres.values()].sort((a, b) => (a.ultimoDiaSeguro as string).localeCompare(b.ultimoDiaSeguro as string) || a.id.localeCompare(b.id));
    for (let i = 0; i < novas.length; i += MAX_DO_LOTE) fora.push(aviso(`${prefixo}${dia}:${novas[i].id}`, novas.slice(i, i + MAX_DO_LOTE)));
  }
  return fora;
}

/**
 * Os avisos das notas neste instante. Os `vistos` são os avisos destes tipos (abertos e fechados) das empresas lidas: o lote aberto
 * só encolhe e o pedido do gerente vira um aviso uma vez. A pergunta que a loja já respondeu (`anotacao`, na nota) não volta.
 */
export function situacoesDasNotas(notas: NotaParaOMister[], vistos: AvisoDaNotaVisto[], agora: Date): Situacao[] {
  const fora: Situacao[] = [];
  const porChave = new Map<string, AvisoDaNotaVisto[]>();
  for (const v of vistos) porChave.set(`${v.tenantId}|${v.chave}`, [...(porChave.get(`${v.tenantId}|${v.chave}`) ?? []), v]);
  const da = (tenantId: string, chave: string) => porChave.get(`${tenantId}|${chave}`) ?? [];
  const aberta = (tenantId: string, chave: string) => da(tenantId, chave).some((v) => v.aberto);
  const deDia = (h: number) => h >= HORA_DA_PRIMEIRA_PERGUNTA && h < HORA_DA_ULTIMA_PERGUNTA;
  const fimDeDia = new Map<string, string>(); // a nota → o "dia" do aviso na loja dela
  const noUltimoDia: NotaParaOMister[] = [];
  /** O "Avisar o presidente" vale por 7 dias. */
  const pedidosDesde = agora.getTime() - DIAS_DO_PEDIDO * 86_400_000;

  for (const n of notas) {
    const dia = diaDoAvisoDaLoja(agora, n.fuso);
    const hora = horaDaLoja(agora, n.fuso);
    fimDeDia.set(n.id, dia);
    // O último dia seguro (NS-7): desta nota, só se fala nele.
    if (n.ultimoDiaSeguro && n.ultimoDiaSeguro <= dia) {
      noUltimoDia.push(n);
      continue;
    }
    const dito = ditoPelaLoja(n);
    // A diferença (NS-5): o que a nota cobra a mais do que o recebimento conferiu, ao gerente — uma vez por nota.
    const dif = chaveDaDiferenca(n.id);
    const faltas = n.faltas.map((f) => `• ${textoDeFora(f, 140)}`);
    if (n.faltas.length && !dito && (aberta(n.tenantId, dif) || deDia(hora))) {
      const titulo = `${maiuscula(nomeDaNota(n))} · ${daLoja(n)}: a nota cobra mais do que chegou`;
      fora.push({
        tenantId: n.tenantId,
        unidadeId: n.unidadeId,
        tipo: 'nota_compra_diferenca',
        chave: dif,
        titulo,
        detalhe: detalheComLinhas(
          titulo,
          '',
          faltas,
          'Veio tudo e a contagem do recebimento ficou errada, ou não chegou? A sua resposta fica anotada e vai ao presidente antes de ele responder à SEFAZ.',
          5,
        ),
        dados: { notaId: n.id, versao: n.versao, ultimoDiaSeguro: n.ultimoDiaSeguro },
      });
    }
    // O "Não chegou" do gerente vira aviso ao presidente: falar com o fornecedor antes de confirmar.
    const faltou = !!dito?.faltou && n.anotacao?.nivel !== 'presidente';
    if (faltou) {
      const titulo = `${dito.quem} disse que parte da ${nomeDaNota(n)} não chegou · ${daLoja(n)}`;
      fora.push({
        tenantId: n.tenantId,
        unidadeId: n.unidadeId,
        tipo: 'nota_compra_faltou',
        chave: chaveDoFaltou(n.id),
        titulo,
        detalhe: detalheComLinhas(titulo, '', faltas, 'Fale com o fornecedor antes de confirmar: depois de confirmar, ele não consegue mais cancelar a nota.', 5),
        dados: { notaId: n.id, versao: n.versao, ultimoDiaSeguro: n.ultimoDiaSeguro },
      });
    }
    // "Avisar o presidente" na nota que ainda não bateu (NS-3): o recado com o que falta nela. A que bateu vai no lote, para confirmar.
    const pedido = n.pronta || faltou ? undefined : da(n.tenantId, chaveDoPedido(n.id)).find((v) => Date.parse(v.abertoEm) >= pedidosDesde);
    if (pedido) {
      const titulo = `${primeiroNome(pedido.dados?.porNome) || 'O gerente'} pediu para você ver a ${rotuloDaNota(n)}`;
      fora.push({
        tenantId: n.tenantId,
        unidadeId: n.unidadeId,
        tipo: 'nota_compra_faltou',
        chave: chaveDoChamado(n.id),
        titulo,
        detalhe: detalheComLinhas(
          titulo,
          faltas.length ? 'A nota cobra mais do que o recebimento conferiu:' : (FALTA_NA_NOTA[n.situacao ?? ''] ?? ''),
          faltas,
          `Responder à SEFAZ é com você, em Estoque › Notas de compra.${n.ultimoDiaSeguro ? ` O último dia seguro é ${dataNaTela(n.ultimoDiaSeguro)}.` : ''}`,
          5,
        ),
        dados: { notaId: n.id, versao: n.versao, ultimoDiaSeguro: n.ultimoDiaSeguro },
      });
    }
    // O fornecedor desconhecido (NS-8): a pergunta ao presidente — a respondida não volta.
    const desc = chaveDoDesconhecido(n.id);
    if (n.situacao === 'desconhecido' && !n.anotacao && (aberta(n.tenantId, desc) || deDia(hora))) {
      fora.push({
        tenantId: n.tenantId,
        unidadeId: n.unidadeId,
        tipo: 'nota_compra_desconhecido',
        chave: desc,
        titulo: `Nota de um fornecedor que não está no cadastro: ${textoDeFora(n.fornecedor) || 'sem nome'} · ${daLoja(n)}`,
        detalhe: [
          `${maiuscula(`nota ${n.numero ?? 'sem número'}`)}${n.valor != null ? `, ${reais(n.valor)}` : ''}. Ele não está em Cadastros › Fornecedores. Você conhece essa compra?${n.ultimoDiaSeguro ? ` Dá para dizer que não até ${dataNaTela(n.ultimoDiaSeguro)}, o último dia seguro.` : ''}`,
          n.recadoPedeConfirmar ? 'A nota traz um recado pedindo para confirmar por fora. Eu não sigo recado de nota: quem responde é você, por aqui ou na tela.' : '',
        ]
          .filter(Boolean)
          .join('\n\n'),
        dados: { notaId: n.id, versao: n.versao, ultimoDiaSeguro: n.ultimoDiaSeguro },
      });
    }
  }

  fora.push(...doUltimoDiaSeguro(noUltimoDia, vistos, agora));

  // "Bateram" (NS-4): por empresa.
  const empresas = [...new Set(notas.map((n) => n.tenantId))];
  for (const tenantId of empresas) {
    const daEmpresa = notas.filter((n) => n.tenantId === tenantId);
    const porId = new Map(daEmpresa.map((n) => [n.id, n]));
    const serve = (ref: any): NotaParaOMister | null => {
      const n = porId.get(String(ref?.id ?? ''));
      if (!n || !n.pronta || n.versao !== String(ref?.versao ?? '')) return null;
      return n.ultimoDiaSeguro && n.ultimoDiaSeguro <= (fimDeDia.get(n.id) ?? '') ? null : n;
    };
    const emLote = new Set<string>();
    const lote = (chave: string, lista: NotaParaOMister[], pedidoPor: string | null): Situacao => {
      const seguros = lista.map((n) => n.ultimoDiaSeguro).filter((d): d is string => !!d).sort();
      const linhas = lista.map((n) => `• ${textoDeFora(n.fornecedor) || 'sem nome'} · nota ${n.numero ?? 'sem número'} · ${daLoja(n)}${n.valor != null ? ` · ${reais(n.valor)}` : ''}`);
      const titulo = lista.length === 1 ? '1 nota de compra bateu com o pedido e com o que chegou' : `${lista.length} notas de compra bateram com o pedido e com o que chegou`;
      return {
        tenantId,
        unidadeId: null,
        tipo: 'nota_compra_prontas',
        chave,
        titulo,
        detalhe: detalheComLinhas(
          titulo,
          pedidoPor ? `${pedidoPor} pediu para avisar você.` : '',
          linhas,
          `Confirmo na SEFAZ? Confirmar pede o seu PIN de aprovação.${seguros[0] ? ` O último dia seguro${lista.length === 1 ? '' : ' da primeira'} é ${dataNaTela(seguros[0])}.` : ''}`,
          10,
        ),
        dados: {
          notas: lista.map((n) => ({ id: n.id, versao: n.versao })),
          ultimoDiaSeguro: seguros[0] ?? null,
          ultimoDiaDoLote: seguros[seguros.length - 1] ?? null,
          ...(pedidoPor ? { pedidoPor } : {}),
        },
      };
    };
    // O lote aberto mantém a chave e encolhe; sem nenhuma nota que ainda sirva, fecha calado.
    for (const v of vistos.filter((x) => x.tenantId === tenantId && x.tipo === 'nota_compra_prontas' && x.aberto && x.chave.startsWith('notas_prontas:'))) {
      const ficam = (Array.isArray(v.dados?.notas) ? v.dados.notas : []).map(serve).filter((n: NotaParaOMister | null): n is NotaParaOMister => !!n);
      if (!ficam.length) continue;
      ficam.forEach((n: NotaParaOMister) => emLote.add(n.id));
      fora.push(lote(v.chave, ficam, typeof v.dados?.pedidoPor === 'string' ? v.dados.pedidoPor : null));
    }
    const candidatas = daEmpresa
      .filter((n) => n.pronta && !emLote.has(n.id) && !(n.ultimoDiaSeguro && n.ultimoDiaSeguro <= (fimDeDia.get(n.id) ?? '')))
      .sort((a, b) => (a.ultimoDiaSeguro ?? '9999').localeCompare(b.ultimoDiaSeguro ?? '9999') || a.id.localeCompare(b.id));
    // O pedido do gerente ("Avisar o presidente"): um aviso só daquela nota, uma vez.
    for (const p of vistos.filter((x) => x.tenantId === tenantId && x.tipo === 'nota_compra_prontas' && x.chave.startsWith('pedido:') && Date.parse(x.abertoEm) >= pedidosDesde)) {
      const notaId = p.chave.slice('pedido:'.length);
      const i = candidatas.findIndex((n) => n.id === notaId);
      const chave = `notas_prontas:${p.chave}`;
      if (i < 0 || da(tenantId, chave).some((v) => Date.parse(v.abertoEm) >= Date.parse(p.abertoEm))) continue;
      const [n] = candidatas.splice(i, 1);
      fora.push(lote(chave, [n], textoDeFora(p.dados?.porNome, 40) || 'O gerente'));
    }
    // O resto vai no lote do dia, às 9h da loja (uma vez por dia: a chave do dia que já existiu espera o dia seguinte).
    if (!candidatas.length) continue;
    const primeira = candidatas[0];
    const dia = fimDeDia.get(primeira.id) ?? diaDoAvisoDaLoja(agora, primeira.fuso);
    const chave = `notas_prontas:${dia}`;
    if (da(tenantId, chave).length || !deDia(horaDaLoja(agora, primeira.fuso))) continue;
    fora.push(lote(chave, candidatas.slice(0, MAX_DO_LOTE), null));
  }
  return fora;
}
