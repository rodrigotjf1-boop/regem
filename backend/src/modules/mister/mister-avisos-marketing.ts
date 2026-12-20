import { dataNoFusoDaLoja, FUSO_OPERACAO, somarDias } from '../../common/data';
import { fusoValido } from '../../common/relogio-no-fuso';
import { linkDoLiame } from '../integracao-api/marketing-resumo.regras';
import { DIAS_DO_AVISO_DO_PLANO, HORA_DO_AVISO_DO_PLANO, ehAvisoDoMarketing, type Situacao, type TipoDeAviso } from './mister-avisos.regras';
import { DIAS_DO_RESUMO_VELHO, diaDaDecisao, diaDoPlano, haQuanto, noDiaDoPlano, quando, ultimoDiaDoPlano } from './mister-marketing';

/* eslint-disable @typescript-eslint/no-explicit-any */

// OS AVISOS DO MARKETING DO LIAME NO MISTER (PC11c do `docs/plano-mister-marketing.md`; protótipo P49
// `mockups/regem-mister-marketing.html`, decisões D-PC-44 e D-PC-46) — as regras puras. O SQL fica em
// `mister-marketing.leitura.ts` (`lerMarketingParaAvisos`); a volta, em `mister-avisos.service.ts`. Nada aqui lê banco ou relógio.
//
//  • Quatro avisos vêm do Liame, pela rota do resumo com o tipo "aviso" (PC11a): a REFERÊNCIA que o Liame manda é a chave. O
//    aviso aberto no Liame abre UM episódio no Mister (o índice único parcial de `mister_aviso`); o Liame manda "fechado" → a
//    linha sai da leitura e a volta fecha com o "Resolvido". A mesma referência que o Liame já fechou NÃO abre de novo: o Liame
//    usa uma referência nova para um caso novo (`jaFechadasPeloLiame`).
//  • O quinto é do Regem: "o Liame parou de mandar o resumo" — a loja liberada sem resumo (da semana ou do dia) há mais de 8 dias,
//    contados do último resumo gerado pelo Liame ou da liberação, o que for mais novo. Fecha sozinho quando um resumo chega.
//  • Só da loja LIBERADA agora (V130: o acesso do Liame vivo, a ligação viva, a permissão `marketing.resumo.enviar`, a loja e a
//    empresa vivas) — quem decide é a leitura. O aviso já aberto de uma loja que deixou de valer fecha CALADO (a volta).
//  • Texto fixo (o grupo não está entre os escritos pelo Mister): cada número é o que o Liame mandou, com a data dele (V132), e o
//    link só se for do endereço do Liame (D-PC-47).
//  • O plano acabando (AG0, B4 do plano dos agentes da DMS): o `prazo` que o Liame manda é o INSTANTE em que o plano acaba — a
//    meia-noite que abre o dia seguinte ao último. A mensagem diz o ÚLTIMO dia ("acaba no domingo, 27/12"), no fuso da loja; o
//    aviso só abre a partir das 9h da loja (`HORA_DO_AVISO_DO_PLANO`) — o Liame o abre à meia-noite; e o que o Liame fecha depois
//    do fim (o plano acabou sem o próximo) fecha calado: nada se resolveu.
//    AG3 (D-AG-19): o Liame manda cedo (14 dias antes), com o `decidir_ate` — o dia até quando pedir o próximo sem perder a folga das
//    peças. O Mister segura até 7 dias antes do último dia (`DIAS_DO_AVISO_DO_PLANO`); se o dia de decidir chegar antes disso, vale
//    ele. A volta do caso (o próximo pedido foi recusado ou falhou) não espera os 7 dias: a pessoa já estava cuidando disso.
//    Se o próximo plano é pedido e depois recusado ou falha, o Liame manda o aviso de novo com uma referência nova (B5): um
//    episódio novo, uma mensagem nova.

/** D-PC-46: com 8 dias sem resumo, o Mister avisa — a mesma régua do "velho" do resumo da semana. */
export const DIAS_SEM_RESUMO_DO_LIAME = DIAS_DO_RESUMO_VELHO;
const MS_DIA = 24 * 3_600_000;

/** O tipo do aviso no Liame (o formato da PC11a) → o tipo do aviso no Mister. */
export const TIPO_DO_AVISO_DO_LIAME: Readonly<Record<string, TipoDeAviso>> = {
  conta_desconectada: 'marketing_conta_desconectada',
  publicacao_falhou: 'marketing_publicacao_falhou',
  aprovacao_vencendo: 'marketing_aprovacao_vencendo',
  plano_acabando: 'marketing_plano_acabando',
};
/** Os quatro tipos que o Liame abre e fecha pela referência. */
export const TIPOS_DO_LIAME: readonly TipoDeAviso[] = Object.values(TIPO_DO_AVISO_DO_LIAME);

/** Uma loja liberada agora (a régua de `lerMarketingParaAvisos`). */
export interface LojaLiberadaDoMarketing {
  tenantId: string;
  unidadeId: string;
  loja: string;
  /**
   * Liberada por um acesso DA LOJA (não só pelo da empresa inteira). O resumo é por loja ligada (D-PC-42): só o acesso da loja
   * manda resumo — "o Liame parou" só vale com ele (ausente = sim, nos testes).
   */
  daLoja?: boolean;
  /** Quando o acesso da loja com a permissão nasceu (a liberação mais nova). */
  liberadoEm: Date | null;
  /** O resumo (da semana ou do dia) mais novo, pela hora em que o Liame o gerou. */
  ultimoResumo: Date | null;
}
/** Um aviso que o Liame mandou e ainda está aberto, de uma loja liberada agora. */
export interface AvisoAbertoDoLiame {
  tenantId: string;
  unidadeId: string;
  loja: string;
  /** A referência que o Liame mandou (a chave do aviso). */
  referencia: string;
  geradoEm: Date;
  /** O campo `aviso` do formato (`AvisoDoMarketing`), já conferido pela porta. */
  aviso: Record<string, unknown>;
  /** O fuso cadastrado da loja (`unidade.timezone`): o dia da mensagem e a hora do aviso. Ausente ou inválido: o da operação. */
  fuso?: string | null;
}
export interface MarketingParaOsAvisos {
  lojas: LojaLiberadaDoMarketing[];
  avisos: AvisoAbertoDoLiame[];
  /**
   * As lojas (`empresa|loja`) com mais avisos abertos no Liame do que a leitura traz (`AVISOS_DO_LIAME_POR_LOJA`): o aviso do
   * Liame aberto no Mister que não veio NÃO fechou — fica como está até caber na leitura.
   */
  lojasNoTeto?: string[];
}

export const chaveDoAvisoDoLiame = (unidadeId: string, referencia: string): string => `liame:${unidadeId}:${referencia}`;
export const chaveDoLiameParou = (unidadeId: string): string => `liame:parou:${unidadeId}`;

/** "O gerente vê o marketing da loja dele" (D-PC-43): o presidente recebe sempre; o gerente, só com o ajuste ligado AGORA. */
export function recebeOAvisoDoMarketing(tipo: string, nivel: string, gerenteVeOMarketing: boolean): boolean {
  if (!ehAvisoDoMarketing(tipo)) return true;
  return nivel === 'presidente' || (nivel === 'gerente' && gerenteVeOMarketing);
}

const texto = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null);
const inteiro = (v: unknown): number | null => (typeof v === 'number' && Number.isInteger(v) && v >= 0 ? v : null);
const instante = (v: unknown): Date | null => {
  if (typeof v !== 'string' || !v) return null;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? null : d;
};

const fusoDaLoja = (fuso: string | null | undefined): string => (fusoValido(fuso) ? fuso : FUSO_OPERACAO);

/** B4: antes das 9h da loja, o aviso do plano acabando ainda não abre (a hora do relógio da loja, 0 a 23). */
export function antesDaHoraDoAvisoDoPlano(agora: Date, fuso?: string | null): boolean {
  const hora = Number(new Intl.DateTimeFormat('en-GB', { timeZone: fusoDaLoja(fuso), hour: 'numeric', hourCycle: 'h23' }).format(agora));
  return hora < HORA_DO_AVISO_DO_PLANO;
}

/**
 * AG3 (D-AG-19): ainda é cedo para avisar do plano acabando? O Liame manda 14 dias antes; o Mister começa 7 dias antes do ÚLTIMO dia,
 * ou no dia de decidir, o que vier primeiro (dias do calendário da loja). Sem prazo legível, não é cedo: avisa, como antes.
 */
export function cedoParaOAvisoDoPlano(aviso: Record<string, unknown> | null | undefined, agora: Date, fuso?: string | null): boolean {
  const prazo = instante((aviso as any)?.prazo);
  if (!prazo) return false;
  const seteAntes = somarDias(ultimoDiaDoPlano(prazo, fuso), -DIAS_DO_AVISO_DO_PLANO);
  const decidir = diaDaDecisao((aviso as any)?.decidir_ate);
  const comeca = decidir && decidir < seteAntes ? decidir : seteAntes;
  return dataNoFusoDaLoja(agora, fusoDaLoja(fuso)) < comeca;
}

/**
 * A volta do caso (B5): o próximo plano foi pedido e depois recusado, cancelado ou falhou. O Liame manda a mesma chave com o número
 * do episódio no fim (`plano-acabando:<id>:1`, `:2`…); o primeiro aviso vai sem número.
 */
export const ehVoltaDoPlano = (referencia: string): boolean => /:\d{1,6}$/.test(referencia);

/** B4: o plano já acabou (o `prazo` do aviso guardado passou)? Sem prazo legível, não. */
function planoJaAcabou(dados: Record<string, unknown> | null | undefined, agora: Date): boolean {
  const prazo = instante((dados as any)?.prazo);
  return prazo !== null && prazo.getTime() <= agora.getTime();
}

const CONTA_CURTA: Record<string, string> = { instagram: 'conta do Instagram', facebook: 'conta do Facebook', meta: 'conta da Meta' };
const PUBLICACAO: Record<string, string> = {
  foto: 'Uma foto aprovada não saiu',
  carrossel: 'Um carrossel aprovado não saiu',
  reels: 'Um Reels aprovado não saiu',
  stories: 'Um Stories aprovado não saiu',
  video: 'Um vídeo aprovado não saiu',
};

/**
 * O aviso aberto do Liame → a situação do Mister (null: tipo que este Regem não conhece ou sem a data). `agora`: com ele, o dia de
 * decidir que já passou não entra na mensagem.
 */
export function situacaoDoAvisoDoLiame(a: AvisoAbertoDoLiame, agora?: Date): Situacao | null {
  const v = a.aviso ?? {};
  const tipoDoLiame = String((v as any).tipo ?? '');
  const tipo = TIPO_DO_AVISO_DO_LIAME[tipoDoLiame];
  const desde = instante((v as any).desde);
  if (!tipo || !desde) return null;
  const prazo = instante((v as any).prazo);
  const conta = texto((v as any).conta);
  const formato = texto((v as any).formato);
  const tentativas = inteiro((v as any).tentativas);
  const quantidade = inteiro((v as any).quantidade);
  const link = typeof (v as any).link === 'string' && linkDoLiame((v as any).link) ? String((v as any).link) : null;
  const noLiame = link ? `no Liame: ${link}` : 'no Liame';
  // O título no jeito dos outros avisos ("<loja> · <o quê>"), com o "marketing" do protótipo P49; cada número e cada data são
  // os que o Liame mandou (V132) — nada é contado aqui.
  let titulo: string;
  let detalhe: string;
  let ultimoDia: string | null = null;
  let decidirAte: string | null = null;
  switch (tipo) {
    case 'marketing_conta_desconectada': {
      const curta = (conta && CONTA_CURTA[conta]) ?? 'conta do Instagram ou da Meta';
      titulo = `${a.loja} · marketing: a ${curta} desconectou do Liame`;
      detalhe = `Desde ${quando(desde)}. Os posts programados e as campanhas param até ligar de novo. Ligue a conta de novo ${noLiame}.`;
      break;
    }
    case 'marketing_publicacao_falhou': {
      const oQue =
        quantidade !== null && quantidade > 1 ? `${quantidade} postagens aprovadas não saíram` : ((formato && PUBLICACAO[formato]) ?? 'Um post aprovado não saiu');
      const vezes = tentativas !== null && tentativas > 0 ? `; o Liame tentou de novo ${tentativas} ${tentativas === 1 ? 'vez' : 'vezes'}` : '';
      titulo = `${a.loja} · marketing: publicação que não saiu`;
      detalhe = `${oQue} na hora marcada${vezes} (aviso do Liame de ${quando(desde)}). Veja ${noLiame}.`;
      break;
    }
    case 'marketing_aprovacao_vencendo': {
      const quem =
        quantidade !== null && quantidade > 0 ? `${quantidade} ${quantidade === 1 ? 'postagem espera' : 'postagens esperam'}` : 'Um lote de posts ou uma campanha espera';
      titulo = `${a.loja} · marketing: aprovação vencendo no Liame`;
      detalhe = `${quem} a sua aprovação no Liame${prazo ? ` até ${quando(prazo)}` : ', e o prazo vence nas próximas horas'}. Sem aprovação, nada sai. Aprove ${noLiame}.`;
      break;
    }
    default: {
      // B4: o ÚLTIMO dia do plano (o prazo é a meia-noite seguinte a ele), sem a hora — "acaba às 00:00 do dia 28" lia-se como
      // "acaba no dia 28", um dia depois do certo.
      ultimoDia = prazo ? ultimoDiaDoPlano(prazo, a.fuso) : null;
      // AG3 (D-AG-19): o segundo prazo, o de decidir — só enquanto dá tempo (o dia que o Liame mandou, nunca contado aqui).
      decidirAte = diaDaDecisao((v as any).decidir_ate);
      const aTempo = decidirAte && (!agora || dataNoFusoDaLoja(agora, fusoDaLoja(a.fuso)) <= decidirAte) ? ` Para os posts seguintes saírem a tempo, decida até ${diaDoPlano(decidirAte)}.` : '';
      titulo = `${a.loja} · marketing: o plano de conteúdo acaba sem o próximo`;
      detalhe = `O plano de conteúdo acaba ${ultimoDia ? `${noDiaDoPlano(ultimoDia)},` : 'nos próximos dias'} e não há o próximo pedido no Liame. Depois disso, nada fica programado.${aTempo} Peça o próximo plano ${noLiame}.`;
    }
  }
  return {
    tenantId: a.tenantId,
    unidadeId: a.unidadeId,
    tipo,
    chave: chaveDoAvisoDoLiame(a.unidadeId, a.referencia),
    titulo,
    detalhe,
    dados: {
      liberado: true,
      origem: 'liame',
      referencia: a.referencia,
      tipoDoLiame,
      desde: desde.toISOString(),
      ...(prazo ? { prazo: prazo.toISOString() } : {}),
      ...(ultimoDia ? { ultimoDia } : {}),
      ...(decidirAte ? { decidirAte } : {}),
      ...(conta ? { conta } : {}),
      ...(formato ? { formato } : {}),
      ...(tentativas !== null ? { tentativas } : {}),
      ...(quantidade !== null ? { quantidade } : {}),
    },
  };
}

/** A loja liberada sem resumo há mais de 8 dias → o aviso "o Liame parou de mandar o resumo" (null: ainda não). */
export function situacaoDoLiameParou(l: LojaLiberadaDoMarketing, agora: Date): Situacao | null {
  if (l.daLoja === false) return null;
  const base = [l.ultimoResumo, l.liberadoEm].filter((d): d is Date => d instanceof Date && !Number.isNaN(d.getTime()));
  if (!base.length) return null;
  const desde = new Date(Math.max(...base.map((d) => d.getTime())));
  if (agora.getTime() - desde.getTime() <= DIAS_SEM_RESUMO_DO_LIAME * MS_DIA) return null;
  const detalhe = l.ultimoResumo
    ? `O último resumo do Liame é de ${quando(l.ultimoResumo)} (${haQuanto(l.ultimoResumo, agora)}). Até voltar, o Mister responde com os números daquela data, sempre dizendo a data.`
    : `A permissão do resumo foi liberada ${quando(l.liberadoEm!)} e nenhum resumo chegou até agora.`;
  return {
    tenantId: l.tenantId,
    unidadeId: l.unidadeId,
    tipo: 'marketing_liame_parou',
    chave: chaveDoLiameParou(l.unidadeId),
    titulo: `${l.loja} · marketing: o Liame parou de mandar o resumo`,
    detalhe: `${detalhe} Confira no Liame, em Contas conectadas › Regem.`,
    dados: { liberado: true, origem: 'regem', ...(l.ultimoResumo ? { ultimoResumo: l.ultimoResumo.toISOString() } : {}), ...(l.liberadoEm ? { liberadoEm: l.liberadoEm.toISOString() } : {}) },
  };
}

/**
 * As situações do marketing de agora: os avisos abertos do Liame (menos as referências que o Liame já fechou — `empresa|chave`)
 * e o "parou" de cada loja liberada. As lojas que deixaram de valer não entram aqui (a volta fecha o aviso delas calado).
 * B4: o plano acabando que ainda NÃO está aberto no Mister (`abertasNoMister`, `empresa|chave`) espera as 9h da loja e, na AG3, os
 * 7 dias antes do fim; o já aberto
 * segue — senão, de madrugada, ele sumiria daqui e a volta o fecharia com um "Resolvido" falso. Depois do fim (o prazo passou),
 * nenhum entra: o "vai acabar" que o Liame ainda manda atrasado não abre com um dia que já passou, e o aberto a volta fecha calado.
 */
export function situacoesDoMarketing(
  lido: MarketingParaOsAvisos,
  agora: Date,
  jaFechadasPeloLiame: ReadonlySet<string>,
  abertasNoMister: ReadonlySet<string> = new Set(),
): Situacao[] {
  const fora: Situacao[] = [];
  for (const a of lido.avisos) {
    const s = situacaoDoAvisoDoLiame(a, agora);
    if (!s || jaFechadasPeloLiame.has(`${s.tenantId}|${s.chave}`)) continue;
    if (s.tipo === 'marketing_plano_acabando') {
      if (planoJaAcabou(s.dados, agora)) continue;
      if (!abertasNoMister.has(`${s.tenantId}|${s.chave}`)) {
        if (antesDaHoraDoAvisoDoPlano(agora, a.fuso)) continue;
        if (!ehVoltaDoPlano(a.referencia) && cedoParaOAvisoDoPlano(a.aviso, agora, a.fuso)) continue;
      }
    }
    fora.push(s);
  }
  for (const l of lido.lojas) {
    const s = situacaoDoLiameParou(l, agora);
    if (s) fora.push(s);
  }
  return fora;
}

/** Um aviso do marketing aberto no Mister agora (a linha de `mister_aviso`). */
export interface AvisoDoMarketingAberto {
  tenantId: string;
  unidadeId: string | null;
  tipo: TipoDeAviso;
  chave: string;
  titulo: string;
  detalhe: string | null;
  dados?: Record<string, unknown> | null;
}

/**
 * As situações do marketing que a volta dos avisos recebe (o passo 14), com o que já está aberto no Mister:
 *  • `desligado` (o marketing no Mister desligado, `MISTER_MARKETING`): os abertos voltam SEM a liberação — a volta os fecha
 *    calados, sem o "Resolvido" (nada se resolveu);
 *  • `nao_li` (a leitura falhou ou o banco não tem as tabelas): os abertos voltam como estavam — "não li" nunca é "sumiu" (V37), e
 *    nada fecha com um "Resolvido" falso;
 *  • lido: as situações de agora; o aberto de uma loja que deixou de valer (a permissão tirada, a ligação revogada, a loja ou a
 *    empresa apagada) volta sem a liberação e fecha calado; o da loja que vale e sumiu (o Liame mandou "fechado", ou o resumo
 *    chegou) fica de fora — a volta fecha com o "Resolvido". B4: o plano acabando aberto DEPOIS do prazo (o plano acabou sem o
 *    próximo — o Liame fecha à meia-noite, ou ainda o manda atrasado) volta sem a liberação: fecha calado, sem um "Resolvido" falso
 *    de madrugada — também na loja que passou do teto da leitura (o fim do plano não depende do que o Liame mandou).
 */
export function situacoesDoMarketingNaVolta(
  abertos: readonly AvisoDoMarketingAberto[],
  lido: MarketingParaOsAvisos | 'nao_li' | 'desligado',
  agora: Date,
  jaFechadasPeloLiame: ReadonlySet<string>,
): Situacao[] {
  const comoEstava = (a: AvisoDoMarketingAberto, liberado: boolean): Situacao => ({
    tenantId: a.tenantId,
    unidadeId: a.unidadeId,
    tipo: a.tipo,
    chave: a.chave,
    titulo: a.titulo,
    // Os avisos do marketing nascem com o detalhe escrito (texto, nunca nulo); o nulo de uma linha antiga volta vazio.
    detalhe: a.detalhe ?? '',
    dados: { ...(a.dados ?? {}), liberado },
  });
  const doMarketing = abertos.filter((a) => ehAvisoDoMarketing(a.tipo));
  if (lido === 'desligado') return doMarketing.map((a) => comoEstava(a, false));
  if (lido === 'nao_li') return doMarketing.map((a) => comoEstava(a, (a.dados as any)?.liberado === true));
  const fora = situacoesDoMarketing(lido, agora, jaFechadasPeloLiame, new Set(doMarketing.map((a) => `${a.tenantId}|${a.chave}`)));
  const liberadas = new Set(lido.lojas.map((l) => `${l.tenantId}|${l.unidadeId}`));
  const comAcessoDaLoja = new Set(lido.lojas.filter((l) => l.daLoja !== false).map((l) => `${l.tenantId}|${l.unidadeId}`));
  const produzidas = new Set(fora.map((s) => `${s.tenantId}|${s.tipo}|${s.chave}`));
  const noTeto = new Set(lido.lojasNoTeto ?? []);
  for (const a of doMarketing) {
    if (produzidas.has(`${a.tenantId}|${a.tipo}|${a.chave}`)) continue;
    const k = `${a.tenantId}|${a.unidadeId ?? ''}`;
    const vale = a.tipo === 'marketing_liame_parou' ? comAcessoDaLoja.has(k) : liberadas.has(k);
    if (!vale) fora.push(comoEstava(a, false));
    // B4: o plano acabou sem o próximo (o Liame fechou depois do fim, ou o manda atrasado): fecha calado — nada se resolveu.
    else if (a.tipo === 'marketing_plano_acabando' && planoJaAcabou(a.dados, agora)) fora.push(comoEstava(a, false));
    // O aviso do Liame da loja que passou do teto da leitura: não se sabe se fechou — fica aberto como estava (nunca "Resolvido").
    else if (a.tipo !== 'marketing_liame_parou' && noTeto.has(k)) fora.push(comoEstava(a, true));
  }
  return fora;
}
