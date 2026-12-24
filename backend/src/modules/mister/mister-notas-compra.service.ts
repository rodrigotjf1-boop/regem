import { HttpException, Inject, Injectable, Logger, OnModuleInit, Optional } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { sql } from 'drizzle-orm';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import type { AuthUser } from '../../auth/auth-user';
import { dataNoFuso, horaNoFuso } from '../../common/data';
import { instanteDe } from '../../common/fuso-sql';
import { uuidDeChave } from '../../common/id-deterministico';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { SITUACOES_DA_LISTA } from '../notas-compra/dto/notas-compra.dto';
import { notasSefazDisponivel, type NotaParaOMister } from '../notas-compra/notas-compra.regras';
import { NotasCompraService } from '../notas-compra/notas-compra.service';
import { dataNaTela } from '../vencimentos/vencimentos.regras';
import { enderecoDoApp } from './link-de-conferencia';
import { ACOES } from './mister-acoes';
import {
  COMO_LER_O_RECADO,
  TEXTOS_DA_NOTA_NO_MISTER,
  doFornecedorDito,
  motivoDito,
  numerosDitos,
  orientacaoDasNotas,
  palavrasDitas,
  type ParametrosDaNota,
} from './mister-acoes-notas-compra';
import { pinDaPagina } from './mister-aprovacao.service';
import { MisterAvisosConfigService } from './mister-avisos-config.service';
import {
  PREFIXO_DA_NOTA,
  adiarAteODiaSeguro,
  botoesDaNota,
  chaveDaDiferenca,
  chaveDoDesconhecido,
  chaveDoPedido,
  ehAvisoDeNotaDeCompra,
  lerBotaoDaNota,
  linhasQueCabem,
  notaPodeIrA,
  textoDeFora,
} from './mister-avisos-notas-compra';
import { MisterEntradaService, type QuemTocou } from './mister-entrada.service';
import { type EscopoDoMister, MisterFerramentasService, type ResultadoDaFerramenta } from './mister-ferramentas.service';
import { MisterNumeroService } from './mister-numero.service';
import { MisterPreferenciaService } from './mister-preferencia.service';
import { MisterPropostasService } from './mister-propostas.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// AS NOTAS DE COMPRA PELA CONVERSA (fase N3; protótipo `mockups/regem-notas-de-compra-sefaz.html`, "No celular", NS-3 a NS-8).
// O Mister lê e responde sempre pelo MESMO serviço da tela (`NotasCompraService`, achado na hora pelo `ModuleRef`: o módulo das
// notas é só da nuvem e não entra aqui — ERR-321), com a régua de quem vê o quê de lá.
//  • A consulta `notas_de_compra`: a lista e a nota aberta, o texto do fornecedor tratado como DADO (limpo e cortado).
//  • `confirmar_notas` e `nao_conheco_nota` (pela conversa ou pelo botão do aviso): só o presidente, sempre com o PIN de
//    aprovação pela página do link; o serviço da tela confere de novo a proposta autorizada e a versão de cada nota.
//  • Os botões dos avisos (`ncp:`): "Confirmar" (o link do PIN), "Agora não" (volta no último dia seguro), "Ver a nota",
//    "Conheço", "Contei errado" e "Não chegou" (anotados no aviso, que fecha) e, para o gerente que pediu para responder,
//    "Pode avisar" (o presidente recebe a nota pronta) e "Deixa".
//  • Tudo calado com `NOTAS_SEFAZ` desligada: a consulta recusa, a ação recusa e o botão diz que não está ligado.

/** A pessoa como o serviço da tela a vê (a auditoria das respostas anota "mister" pela proposta). */
type PessoaDaNota = AuthUser & { porOnde: 'whatsapp' };

const linhas = (r: any): any[] => r?.rows ?? r ?? [];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const reais = (v: number) => `R$ ${v.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const primeiroNome = (nome: unknown) => textoDeFora(String(nome ?? '').trim().split(/\s+/)[0] ?? '', 30);
const minuscula = (s: string) => (s ? s[0].toLowerCase() + s.slice(1) : s);
/** A loja da nota na conversa: até 40 letras. */
const daLoja = (loja: unknown) => textoDeFora(loja, 40) || 'loja';
/** O botão tocado no "Para você" (a tela) não tem mensagem do WhatsApp. */
const porOnde = (quem: QuemTocou): 'whatsapp' | 'tela' => (quem.wamid ? 'whatsapp' : 'tela');

export const TEXTOS_DO_TOQUE_DA_NOTA = {
  naoESeu: 'Esse botão não vale para você: responder à SEFAZ é do presidente.',
  jaRespondido: 'Esse aviso já foi respondido. O que vale está em Estoque › Notas de compra.',
  outraLoja: 'Essa nota é de outra loja.',
  nenhumaServe: 'Nenhuma dessas notas pode ser confirmada agora: alguma mudou, foi respondida ou deixou de bater. Confira em Estoque › Notas de compra.',
  emAndamento: 'Essa confirmação já foi autorizada e está em andamento; o resultado chega na conversa.',
  semLink: 'Não consegui mandar o link do PIN agora. Toque de novo em "Confirmar" daqui a pouco.',
  depois: (dia: string) => `Combinado. Volto a falar dela em ${dia}, o último dia seguro.`,
  depoisVarias: (dia: string) => `Combinado. Volto a falar de cada uma no último dia seguro dela (a primeira, em ${dia}).`,
  ver: 'A nota está em Estoque › Notas de compra.',
  verVarias: 'As notas estão em Estoque › Notas de compra.',
  conheco:
    'Anotado: você conhece a compra. Para responder à SEFAZ, abra a nota em Estoque › Notas de compra; para as próximas notas casarem com o pedido, cadastre o fornecedor em Cadastros › Fornecedores.',
  chegou: 'Anotado: chegou tudo e a contagem do recebimento ficou errada. Corrija o recebimento em Estoque › Recebimento para a nota bater com o que chegou.',
  faltouGerente: 'Anotado: parte da nota não chegou. Aviso o presidente para falar com o fornecedor antes de responder à SEFAZ.',
  /** O presidente desligou esse aviso: dizer "avisei" seria mentira. */
  faltouSemAviso: 'Anotado: parte da nota não chegou. O presidente não recebe esse aviso por aqui: combine com ele antes de ele responder à SEFAZ.',
  faltouPresidente: 'Anotado. Fale com o fornecedor antes de confirmar: depois de confirmar, ele não consegue mais cancelar a nota.',
  ofertaAoGerente: (nota: string) => `Quer que eu avise o presidente que a ${nota} bateu com o pedido e com o que chegou e está pronta para ele responder?`,
  avisar: (nota: string) => `Combinado: aviso o presidente que a ${nota} está pronta para responder.`,
  jaAvisado: (nota: string) => `O presidente já vai receber o aviso da ${nota}.`,
  naoRecebe: (nota: string) => `O presidente não recebe esse aviso por aqui. Conte a ele que a ${nota} está pronta para responder.`,
  naoPronta: (nota: string) => `A ${nota} não está mais pronta para confirmar (mudou ou deixou de bater). Confira em Estoque › Notas de compra.`,
  deixa: 'Combinado, não aviso.',
  falhou: 'Não consegui tratar o toque agora. Tente de novo em instantes.',
} as const;

/** O que a loja respondeu ao aviso da nota, em palavras (a anotação que se lê antes de responder à SEFAZ). */
const ANOTACAO: Record<string, string> = {
  chegou: 'chegou tudo; a contagem do recebimento ficou errada',
  faltou: 'parte da nota não chegou: falar com o fornecedor antes de confirmar',
  conheco: 'a loja conhece esta compra',
};

/**
 * O desfecho da confirmação, nota por nota: primeiro as que ficaram sem confirmar, cada uma com o motivo; depois as confirmadas.
 * Com 50 notas ainda cabe na mensagem do WhatsApp (4.096 letras): o que não coube vira "e mais N".
 */
export function textoDoLote(resultados: { id: string; situacao: string; frase: string }[], rotulos: Record<string, string>): string {
  const rotulo = (id: string) => rotulos[id] ?? 'nota';
  const feitas = resultados.filter((x) => x.situacao === 'registrada');
  const outras = resultados.filter((x) => x.situacao !== 'registrada');
  const porque = linhasQueCabem(outras.map((x) => `• ${rotulo(x.id)}: ${x.frase}`), 2_000, 50);
  if (!feitas.length) return `nenhuma nota foi confirmada na SEFAZ.\n${porque}`;
  const abre =
    feitas.length === 1
      ? 'Confirmei 1 nota na SEFAZ; agora o fornecedor não consegue mais cancelar essa nota.'
      : `Confirmei ${feitas.length} notas na SEFAZ; agora os fornecedores não conseguem mais cancelar essas notas.`;
  const quais = linhasQueCabem(feitas.map((x) => `• ${rotulo(x.id)}`), 3_300 - abre.length - porque.length, 50);
  return outras.length ? `${abre}\n${outras.length === 1 ? 'Ficou 1 sem confirmar' : `Ficaram ${outras.length} sem confirmar`}:\n${porque}\nConfirmadas:\n${quais}` : `${abre}\n${quais}`;
}

/** O que a lista da tela diz de cada nota, em palavras para a IA. */
function situacaoEmPalavras(i: any): string {
  if (i.resposta) return `respondida: ${String(i.resposta.nome ?? i.resposta.tipo)}`;
  if (i.situacaoSefaz === 'cancelada') return 'cancelada pelo fornecedor';
  if (i.situacaoSefaz === 'denegada') return 'denegada na SEFAZ';
  if (i.somosDestinatario === false) return 'de outro destinatário';
  if (i.emAndamento) return 'resposta em andamento';
  const c = i.casamento;
  if (!c) return 'sem conferência com o pedido';
  if (c.situacao === 'casou') return c.pronta ? 'bateu com o pedido e com o que chegou (pronta para confirmar)' : 'casou com o pedido; falta conferir o que chegou';
  if (c.situacao === 'diferenca') return 'com diferença entre a nota, o pedido e o que chegou';
  if (c.situacao === 'sem_pedido') return 'sem pedido';
  if (c.situacao === 'desconhecido') return 'fornecedor fora do cadastro';
  return String(c.situacao);
}

@Injectable()
export class MisterNotasCompraService implements OnModuleInit {
  private readonly logger = new Logger(MisterNotasCompraService.name);

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly ferramentas: MisterFerramentasService,
    private readonly propostas: MisterPropostasService,
    private readonly numero: MisterNumeroService,
    @Optional() private readonly entrada?: MisterEntradaService,
    @Optional() private readonly preferencia?: MisterPreferenciaService,
    @Optional() private readonly auditoria?: AuditoriaService,
    @Optional() private readonly moduleRef?: ModuleRef,
    @Optional() private readonly regras?: MisterAvisosConfigService,
  ) {}

  onModuleInit(): void {
    this.entrada?.registrarBotao(PREFIXO_DA_NOTA, (id, quem) => this.tocou(id, quem));
    this.ferramentas.registrarNotasDeCompra((e, en, loja) => this.consulta(e, en, loja));
  }

  /** O serviço da tela, achado na hora (o módulo das notas é só da nuvem; sem ele, tudo recusa). */
  private notas(): NotasCompraService | null {
    try {
      return this.moduleRef?.get(NotasCompraService, { strict: false }) ?? null;
    } catch {
      return null;
    }
  }

  private pessoa(e: EscopoDoMister): PessoaDaNota {
    return {
      tenantId: e.tenantId,
      colaboradorId: e.colaboradorId,
      categoria: e.nivel,
      unidadeId: e.nivel === 'presidente' ? null : (e.presa ?? null),
      nome: e.nome ?? null,
      permissoes: e.permissoes,
      porOnde: 'whatsapp',
    } as unknown as PessoaDaNota;
  }

  /** A loja do pedido à tela: o presidente vê as lojas da empresa; o gerente, a dele (a régua de `lojasVisiveis`). */
  private unidade(e: EscopoDoMister): string | null {
    return e.nivel === 'presidente' ? null : (e.presa ?? null);
  }

  /** Quem responde à SEFAZ precisa do PIN de APROVAÇÃO, como na tela (V169); a página do link confere o PIN, mas não o cria. */
  private async faltaOPin(e: EscopoDoMister): Promise<boolean> {
    return (await pinDaPagina(this.db, e.tenantId, e.colaboradorId, 'tela')).tipo === 'criar';
  }

  /** O presidente recebe este aviso? Ele pode ter desligado em Mister › Avisos e relatórios — e aí não se diz "avisei". */
  private async presidenteRecebe(tenantId: string, tipo: 'nota_compra_faltou' | 'nota_compra_prontas'): Promise<boolean> {
    if (!this.regras) return true;
    const r = (await this.regras.regrasDe([tenantId])).get(tenantId)?.get(tipo);
    return !r || (r.ligado && r.destinos.includes('presidente'));
  }

  /** "nota 48213 da Frios da Serra · Loja Centro" — o rótulo de uma nota na conversa (o texto de fora já limpo). */
  private rotulo(n: { numero: string | null; fornecedor: string; loja: string }): string {
    return `nota ${n.numero ?? 'sem número'} da ${textoDeFora(n.fornecedor) || 'fornecedor sem nome'} · ${daLoja(n.loja)}`;
  }

  /** A linha da nota na proposta e na página do PIN (com o valor para quem vê valores). */
  private linhaDaNota(n: NotaParaOMister, comValor: boolean): string {
    return `${textoDeFora(n.fornecedor) || 'fornecedor sem nome'} · nota ${n.numero ?? 'sem número'} · ${daLoja(n.loja)}${comValor && n.valor != null ? ` · ${reais(n.valor)}` : ''}`;
  }

  // ───────────────────────────── a consulta ─────────────────────────────

  /**
   * As notas da lista da tela que a pessoa disse: pelo número ("48.213") ou, sem número, pelo fornecedor ("a do hortifruti"), nos
   * últimos 90 dias e sem depender de acento. Mais de uma com o mesmo número: as palavras ditas escolhem o fornecedor.
   */
  private async ditasNaLista(
    s: NotasCompraService,
    user: PessoaDaNota,
    unidade: string | null,
    dito: string,
    doFiltro: Record<string, string>,
  ): Promise<{ achadas: any[]; observacao: string | null }> {
    const nome = (i: any) => i.emitente?.nome;
    const palavras = palavrasDitas(dito);
    const ditos = numerosDitos(dito);
    // "330 da Distribuidora 2000": o número pode ser qualquer um dos ditos; o de um dígito só, quando é o único.
    for (const n of ditos.length > 1 ? ditos.filter((x) => x.length > 1) : ditos) {
      const r = await s.listar(user, unidade, { busca: n, ...doFiltro }, { tudo: true });
      const doNumero = (r.itens as any[]).filter((i) => i.numero === n);
      if (!doNumero.length) continue;
      const achadas = doFornecedorDito(doNumero, nome, palavras);
      return achadas.length === 1 ? { achadas, observacao: null } : { achadas: achadas.length ? achadas : doNumero, observacao: TEXTOS_DA_NOTA_NO_MISTER.variasAchadas(achadas.length || doNumero.length) };
    }
    if (!palavras.length) return { achadas: [], observacao: null };
    const r = await s.listar(user, unidade, { periodo: '90', ...doFiltro }, { tudo: true });
    // "Chegou a nota do hortifruti?": as mais novas primeiro.
    const achadas = doFornecedorDito(r.itens as any[], nome, palavras).sort((a, b) => new Date(b.emitidaEm ?? 0).getTime() - new Date(a.emitidaEm ?? 0).getTime());
    return { achadas, observacao: achadas.length ? TEXTOS_DA_NOTA_NO_MISTER.doFornecedor(achadas.length, ditos.length > 0) : null };
  }

  /** O que a loja respondeu aos avisos desta nota ("Contei errado", "Não chegou", "Conheço") — fica no próprio aviso, fechado. */
  private async anotadas(tenantId: string, notaId: string): Promise<{ anotacao: string; quem?: string; dia: string }[]> {
    const lidas = linhas(
      await this.db.execute(sql`
        select dados ->> 'resposta' as resposta, dados ->> 'respondidoPorNome' as nome, resolvido_em as em
          from mister_aviso
         where tenant_id = ${tenantId}::uuid and aberto_em > now() - interval '120 days' and situacao = 'resolvido'
           and tipo in ('nota_compra_diferenca', 'nota_compra_desconhecido') and chave in (${chaveDaDiferenca(notaId)}, ${chaveDoDesconhecido(notaId)})
           and dados ->> 'respondidoEm' is not null
         order by resolvido_em desc limit 5`),
    );
    return lidas
      .filter((l) => ANOTACAO[l.resposta])
      .map((l) => ({ anotacao: ANOTACAO[l.resposta], ...(l.nome ? { quem: primeiroNome(l.nome) } : {}), dia: dataNaTela(dataNoFuso(new Date(l.em))) }));
  }

  /**
   * `notas_de_compra`: a lista (os últimos 90 dias, a régua de quem vê o quê da tela) ou, com o número ou o fornecedor, a nota
   * aberta — os itens contra o pedido e o que chegou e o recado do fornecedor, como DADO. Valor só para quem vê valores agora (o
   * PIN da sessão).
   */
  async consulta(e: EscopoDoMister, en: Record<string, unknown>, loja: { atual: string | null; nome: string }): Promise<ResultadoDaFerramenta> {
    const recusa = (erro: string): ResultadoDaFerramenta => ({ ok: false, dados: { erro } });
    const s = this.notas();
    if (!s || !notasSefazDisponivel()) return recusa(TEXTOS_DA_NOTA_NO_MISTER.indisponivel);
    const user = this.pessoa(e);
    const unidade = this.unidade(e);
    const lidoAs = horaNoFuso(new Date());
    const doFiltro: Record<string, string> = loja.atual ? { unidadeId: loja.atual } : {};
    const valor = (v: unknown) => (e.verValores && typeof v === 'number' ? { valor: v } : {});
    const semValor = (t: string) => (e.verValores ? t : t.replace(/R\$\s?[\d.,]+/g, '(valor)'));
    const resumo = (i: any) => ({
      numero: i.numero ?? null,
      fornecedor: textoDeFora(i.emitente?.nome, 60) || 'sem nome',
      loja: daLoja(i.loja),
      ...(i.emitidaEm ? { emitidaEm: dataNaTela(dataNoFuso(new Date(i.emitidaEm))) } : {}),
      ...valor(i.valor),
      ...(i.ultimoDiaSeguro ? { ultimoDiaSeguro: dataNaTela(i.ultimoDiaSeguro) } : {}),
      ...(i.prazo ? { prazo: dataNaTela(i.prazo) } : {}),
      ...(i.passouDoDiaSeguro ? { passouDoUltimoDiaSeguro: true } : {}),
      situacao: situacaoEmPalavras(i),
    });
    const orientacao = orientacaoDasNotas(e.nivel);
    try {
      const dito = typeof en.notaDeCompra === 'string' ? en.notaDeCompra.trim().slice(0, 120) : '';
      if (dito) {
        const { achadas, observacao } = await this.ditasNaLista(s, user, unidade, dito, doFiltro);
        if (!achadas.length) return { ok: true, dados: { loja: loja.nome, lidoAs, nota: null, observacao: TEXTOS_DA_NOTA_NO_MISTER.naoAchadaNaLista } };
        if (achadas.length > 1) return { ok: true, dados: { loja: loja.nome, lidoAs, achei: achadas.slice(0, 10).map(resumo), observacao, orientacao } };
        const d: any = await s.detalhe(user, unidade, String(achadas[0].id));
        const anotadas = await this.anotadas(e.tenantId, String(achadas[0].id));
        // Com pedido, os itens como o casamento os ligou; sem pedido, os da nota (o casamento não tem com que comparar a quantidade).
        const doPedido: any[] = d.casamento?.pedido ? (d.casamento.itens ?? []) : [];
        const itens: any[] = doPedido.length ? doPedido : (d.itens ?? []);
        const daNota = (q: unknown, un: unknown) => [typeof q === 'number' ? q.toLocaleString('pt-BR', { maximumFractionDigits: 3 }) : '', textoDeFora(un, 12)].filter(Boolean).join(' ');
        return {
          ok: true,
          dados: {
            loja: loja.nome,
            lidoAs,
            nota: resumo(d),
            ...(observacao ? { observacao } : {}),
            ...(d.casamento
              ? {
                  comOPedido: {
                    pedido: d.casamento.pedido?.nome ? textoDeFora(d.casamento.pedido.nome, 60) : null,
                    recebido: d.casamento.pedido ? !!d.casamento.pedido.recebido : null,
                    diferenca: d.casamento.diferenca ? semValor(textoDeFora(d.casamento.diferenca, 400)) : null,
                  },
                }
              : {}),
            itens: itens.slice(0, 20).map((it) =>
              doPedido.length
                ? {
                    item: textoDeFora(it.descricao, 80) || 'sem descrição',
                    produto: it.produto ? textoDeFora(it.produto, 60) : null,
                    // Sem a conta da unidade (a dúvida, o item fora do pedido), a quantidade vai como veio escrita na nota.
                    ...(it.naNota == null ? { comoVeioNaNota: daNota(it.quantidadeNaNota, it.unidadeNaNota) } : { naNota: it.naNota }),
                    noPedido: it.noPedido,
                    chegou: it.chegou,
                    unidade: it.unidade,
                    situacao: it.situacao,
                  }
                : { item: textoDeFora(it.descricao, 80) || 'sem descrição', comoVeioNaNota: daNota(it.quantidade, it.unidade), ...valor(it.valorTotal) },
            ),
            ...(itens.length > 20 ? { maisItens: itens.length - 20 } : {}),
            fornecedor: { noCadastro: !!d.fornecedor?.cadastrado, notasConfirmadasAntes: Number(d.fornecedor?.notasConfirmadas ?? 0) },
            ...(d.recado
              ? {
                  recadoDoFornecedor: { texto: textoDeFora(d.recado, 300), comoLer: COMO_LER_O_RECADO },
                }
              : {}),
            respostas: (d.respostas as any[]).map((r) => ({ resposta: r.nome, situacao: r.situacao, ...(r.pedidaPorNome ? { quem: primeiroNome(r.pedidaPorNome) } : {}) })),
            ...(anotadas.length ? { anotadoPelaLoja: anotadas } : {}),
            orientacao,
          },
        };
      }
      const situacao = typeof en.situacao === 'string' && (SITUACOES_DA_LISTA as readonly string[]).includes(en.situacao) ? en.situacao : 'todas';
      const r: any = await s.listar(user, unidade, { situacao, periodo: '90', ...doFiltro });
      const c = r.contagens ?? {};
      const notas = (r.itens as any[]).slice(0, 15).map(resumo);
      return {
        ok: true,
        dados: {
          loja: loja.nome,
          lidoAs,
          periodo: 'as notas emitidas nos últimos 90 dias',
          quantas: {
            todas: c.todas ?? 0,
            bateram: c.casou ?? 0,
            comDiferenca: c.diferenca ?? 0,
            semPedido: c.sem_pedido ?? 0,
            fornecedorForaDoCadastro: c.desconhecido ?? 0,
            prazoChegando: c.prazo_chegando ?? 0,
            respondidas: c.respondidas ?? 0,
          },
          notas,
          ...(Number(r.total ?? 0) > notas.length ? { observacao: `São ${r.total} notas neste filtro: aqui vão as ${notas.length} primeiras, as que pedem resposta antes.` } : {}),
          orientacao,
        },
      };
    } catch (err: any) {
      if (err instanceof HttpException) return recusa(String((err.getResponse() as any)?.message ?? err.message).slice(0, 240));
      throw err;
    }
  }

  // ───────────────────────────── propor (pela porta `propor_acao`) ─────────────────────────────

  /** A nota pelo número entre as que ainda pedem resposta (das lojas com a busca ligada), lida de novo agora. */
  private async acharPendente(
    s: NotasCompraService,
    e: EscopoDoMister,
    nota: string,
    loja: { atual: string | null },
  ): Promise<{ nota: NotaParaOMister } | { erro: string }> {
    const ditos = numerosDitos(nota);
    if (!ditos.length) return { erro: TEXTOS_DA_NOTA_NO_MISTER.digaANota };
    const { notas, naoLidas } = await s.paraOMister([e.tenantId]);
    if (naoLidas.length) return { erro: 'Não consegui ler as notas de compra agora. Tente de novo em instantes.' };
    // Sem loja no cadastro, numa empresa de várias, a pessoa não vê nota nenhuma (a régua de "Estoque › Notas de compra").
    const daLojaCerta = (n: NotaParaOMister) => (!loja.atual || n.unidadeId === loja.atual) && (e.nivel === 'presidente' || e.lojaUnica || (!!e.presa && n.unidadeId === e.presa));
    const doNumero = notas.filter((n) => n.numero !== null && ditos.includes(n.numero) && daLojaCerta(n));
    if (!doNumero.length) return { erro: TEXTOS_DA_NOTA_NO_MISTER.naoAchada };
    // "48213 da Frios da Serra": as palavras ditas além do número separam o fornecedor.
    const doNome = doNumero.length > 1 ? doFornecedorDito(doNumero, (n) => n.fornecedor, palavrasDitas(nota)) : doNumero;
    const achadas = doNome.length ? doNome : doNumero;
    if (achadas.length > 1)
      return { erro: `${TEXTOS_DA_NOTA_NO_MISTER.variasAchadas(achadas.length)} São: ${achadas.slice(0, 5).map((n) => `${textoDeFora(n.fornecedor, 40) || 'sem nome'} (${daLoja(n.loja)})`).join('; ')}.` };
    const [agora] = await s.notasAgoraParaOMister(e.tenantId, [achadas[0].id]);
    return agora ? { nota: agora } : { erro: TEXTOS_DA_NOTA_NO_MISTER.naoAchada };
  }

  /**
   * A conferência das duas ações, sem gravar nada: a nota pelo número, confirmar só a que bateu (a régua do lote da tela), e o
   * motivo do "Não conheço" que a PESSOA disse (V132). A versão da nota vai na proposta: a que mudou depois volta sem resposta.
   */
  async preparar(
    e: EscopoDoMister,
    c: ParametrosDaNota,
    loja: { atual: string | null; nome: string },
    falas: string[],
  ): Promise<{ unidadeId: string | null; parametros: Record<string, unknown>; resumo: string; alvo: string } | { erro: string }> {
    const s = this.notas();
    if (!s || !notasSefazDisponivel()) return { erro: TEXTOS_DA_NOTA_NO_MISTER.indisponivel };
    if (e.nivel !== 'presidente') return { erro: TEXTOS_DA_NOTA_NO_MISTER.soPresidente };
    if (await this.faltaOPin(e)) return { erro: TEXTOS_DA_NOTA_NO_MISTER.crieOPin };
    const achada = await this.acharPendente(s, e, c.nota, loja);
    if ('erro' in achada) return achada;
    const n = achada.nota;
    const linha = this.linhaDaNota(n, true);
    const base = { linhas: [linha], valorTotal: n.valor, rotulos: { [n.id]: this.rotulo(n) } };
    if (c.acao === 'confirmar_notas') {
      if (!n.pronta) return { erro: TEXTOS_DA_NOTA_NO_MISTER.naoPronta };
      return { unidadeId: n.unidadeId, parametros: { ...base, notas: [{ id: n.id, versao: n.versao }] }, resumo: TEXTOS_DA_NOTA_NO_MISTER.resumoConfirmar([linha]), alvo: `nota:${n.id}:${n.versao}` };
    }
    if (!motivoDito(c.motivo, falas)) return { erro: TEXTOS_DA_NOTA_NO_MISTER.motivoNaoDito };
    return {
      unidadeId: n.unidadeId,
      parametros: { ...base, notaId: n.id, versao: n.versao, motivo: c.motivo },
      resumo: TEXTOS_DA_NOTA_NO_MISTER.resumoNaoConheco(linha, c.motivo),
      alvo: `nota:${n.id}:${n.versao}:nao_conheco`,
    };
  }

  /**
   * O gerente pediu para responder (a recusa do perfil): a oferta de avisar o presidente, só da nota que bateu, com os botões
   * "Pode avisar" e "Deixa" (pela API oficial; pela conexão por QR Code não há botão e fica só a recusa).
   */
  async ofertaAoGerente(
    e: EscopoDoMister,
    en: Record<string, unknown>,
    loja: { atual: string | null; nome: string },
  ): Promise<{ texto: string; botoes: { id: string; titulo: string }[]; chave: string } | null> {
    const s = this.notas();
    if (!s || !notasSefazDisponivel() || e.nivel !== 'gerente' || en.acao !== 'confirmar_notas') return null;
    if ((await this.numero.ler()).provedor === 'evolution') return null;
    const achada = await this.acharPendente(s, e, typeof en.notaDeCompra === 'string' ? en.notaDeCompra : '', loja);
    if ('erro' in achada || !achada.nota.pronta || !(await this.presidenteRecebe(e.tenantId, 'nota_compra_prontas'))) return null;
    const n = achada.nota;
    return {
      texto: TEXTOS_DO_TOQUE_DA_NOTA.ofertaAoGerente(this.rotulo(n)),
      botoes: [
        { id: `${PREFIXO_DA_NOTA}avisar:${n.id}`, titulo: 'Pode avisar' },
        { id: `${PREFIXO_DA_NOTA}deixa:${n.id}`, titulo: 'Deixa' },
      ],
      chave: `oferta-da-nota:${n.id}`,
    };
  }

  // ───────────────────────────── fazer (depois do PIN) ─────────────────────────────

  /** A resposta à SEFAZ pelo MESMO serviço da tela, que confere a proposta autorizada e a versão; o texto diz cada nota. */
  async executar(p: { id: string; tenantId: string; procedimento: string; parametros: any }, e: EscopoDoMister): Promise<{ feita: boolean; texto: string }> {
    const s = this.notas();
    if (!s) return { feita: false, texto: 'as notas de compra não estão disponíveis agora. Nada foi enviado à SEFAZ.' };
    const user = this.pessoa(e);
    const rotulos: Record<string, string> = p.parametros?.rotulos && typeof p.parametros.rotulos === 'object' ? p.parametros.rotulos : {};
    try {
      if (p.procedimento === 'nao_conheco_nota') {
        const r = await s.responderPelaProposta(user, p.id);
        const rot = rotulos[String(p.parametros?.notaId ?? '')] ?? 'a nota';
        return r.situacao === 'registrada' ? { feita: true, texto: `${r.frase} (${rot})` } : { feita: false, texto: `${minuscula(r.frase)} (${rot})` };
      }
      const r = await s.confirmarPelaProposta(user, p.id);
      return { feita: r.confirmadas > 0, texto: textoDoLote(r.resultados, rotulos) };
    } catch (err: any) {
      // Nenhuma pôde ser confirmada: o serviço recusa inteiro, com o motivo de cada nota.
      const cada = err instanceof HttpException ? (err.getResponse() as any)?.details?.resultados : null;
      if (Array.isArray(cada) && cada.length) return { feita: false, texto: textoDoLote(cada, rotulos) };
      const m = String((err instanceof HttpException ? (err.getResponse() as any)?.message : null) ?? err?.message ?? 'o serviço recusou')
        .replace(/[.\s]+$/, '')
        .slice(0, 240);
      if (!(err instanceof HttpException)) this.logger.error(`a resposta da proposta ${p.id} às notas de compra falhou — ${m}`, err?.stack);
      return { feita: false, texto: `${minuscula(m)}.${/nada foi enviado/i.test(m) ? '' : ' Nada foi enviado à SEFAZ.'}` };
    }
  }

  // ───────────────────────────── os botões dos avisos ─────────────────────────────

  /**
   * Os botões `ncp:` (no WhatsApp e no "Para você"). Quem toca é conferido AGORA: o vínculo da empresa do aviso, o perfil de
   * hoje (`notaPodeIrA`), o botão que o aviso mostra a esta pessoa agora e a loja do gerente.
   */
  async tocou(botaoId: string, quem: QuemTocou): Promise<boolean> {
    const b = lerBotaoDaNota(botaoId);
    const empresas = quem.vinculos.map((v) => v.tenantId);
    if (!b || !empresas.length) return false;
    if (b.acao === 'avisar' || b.acao === 'deixa') return this.tocouNaOferta(b.acao, b.alvo, quem);
    let a: any;
    try {
      [a] = linhas(
        await this.db.execute(sql`
          select id::text as id, tenant_id::text as "tenantId", unidade_id::text as "unidadeId", tipo, chave, situacao, dados
            from mister_aviso
           where id = ${b.alvo}::uuid and tenant_id in (${sql.join(empresas.map((t) => sql`${t}::uuid`), sql`, `)})`),
      );
    } catch (err: any) {
      if (err?.code === '42P01') return false;
      throw err;
    }
    if (!a || !ehAvisoDeNotaDeCompra(a.tipo)) return false;
    const v = quem.vinculos.find((x) => x.tenantId === a.tenantId)!;
    const e = await this.ferramentas.escopoDaTela(v.tenantId, v.colaboradorId);
    if (!e || !notaPodeIrA(a, e.nivel)) return this.falarE(quem.telefone, TEXTOS_DO_TOQUE_DA_NOTA.naoESeu);
    if (a.situacao !== 'aberto') return this.falarE(quem.telefone, TEXTOS_DO_TOQUE_DA_NOTA.jaRespondido);
    if (!botoesDaNota(a, e.nivel).some((x) => x.id.toLowerCase() === botaoId.toLowerCase())) return this.falarE(quem.telefone, TEXTOS_DO_TOQUE_DA_NOTA.naoESeu);
    if (e.nivel !== 'presidente' && !e.lojaUnica && (e.semLoja || (a.unidadeId && e.presa !== a.unidadeId))) return this.falarE(quem.telefone, TEXTOS_DO_TOQUE_DA_NOTA.outraLoja);
    const s = this.notas();
    if (!s || !notasSefazDisponivel()) return this.falarE(quem.telefone, TEXTOS_DA_NOTA_NO_MISTER.indisponivel);
    try {
      switch (b.acao) {
        case 'conf':
          return await this.confirmarPeloToque(s, a, e, quem.telefone);
        case 'depois':
          return await this.depoisPeloToque(a, e, quem.telefone);
        case 'ver': {
          const ids: string[] = a.tipo === 'nota_compra_prontas' ? (Array.isArray(a.dados?.notas) ? a.dados.notas.map((r: any) => String(r?.id ?? '')) : []) : [String(a.dados?.notaId ?? '')];
          const uma = ids.length === 1 && UUID.test(ids[0]) ? `&nota=${ids[0]}` : '';
          const texto = ids.length === 1 ? TEXTOS_DO_TOQUE_DA_NOTA.ver : TEXTOS_DO_TOQUE_DA_NOTA.verVarias;
          return this.falarE(quem.telefone, texto, { titulo: 'Abrir no Regem', url: `${enderecoDoApp()}/operacao?aba=notas${uma}` });
        }
        default: {
          const resposta = b.acao === 'conheco' ? 'conheco' : b.acao === 'chegou' ? 'chegou' : 'faltou';
          if (!(await this.fecharComResposta(a, e, resposta, quem))) return this.falarE(quem.telefone, TEXTOS_DO_TOQUE_DA_NOTA.jaRespondido);
          if (resposta !== 'faltou') return this.falarE(quem.telefone, TEXTOS_DO_TOQUE_DA_NOTA[resposta]);
          if (e.nivel === 'presidente') return this.falarE(quem.telefone, TEXTOS_DO_TOQUE_DA_NOTA.faltouPresidente);
          const avisa = await this.presidenteRecebe(e.tenantId, 'nota_compra_faltou');
          return this.falarE(quem.telefone, avisa ? TEXTOS_DO_TOQUE_DA_NOTA.faltouGerente : TEXTOS_DO_TOQUE_DA_NOTA.faltouSemAviso);
        }
      }
    } catch (err: any) {
      this.logger.error(`o botão da nota de compra não foi tratado — ${String(err?.message ?? err).slice(0, 200)}`, err?.stack);
      return this.falarE(quem.telefone, TEXTOS_DO_TOQUE_DA_NOTA.falhou);
    }
  }

  /**
   * "Confirmar" (as N que bateram, ou a do último dia seguro): só as notas que o aviso mostrou, na MESMA versão e ainda prontas
   * (lidas agora); a proposta de PIN com elas (uma por aviso e pessoa — a repetida renova a mesma) e o link da página do PIN.
   */
  private async confirmarPeloToque(s: NotasCompraService, a: any, e: EscopoDoMister, telefone: string): Promise<boolean> {
    if (await this.faltaOPin(e)) return this.falarE(telefone, TEXTOS_DA_NOTA_NO_MISTER.crieOPin);
    const refs: { id: string; versao: string }[] = (
      a.tipo === 'nota_compra_prontas' ? (Array.isArray(a.dados?.notas) ? a.dados.notas : []) : [{ id: a.dados?.notaId, versao: a.dados?.versao }]
    )
      .filter((r: any) => typeof r?.id === 'string' && UUID.test(r.id) && typeof r?.versao === 'string')
      .map((r: any) => ({ id: r.id.toLowerCase(), versao: r.versao }));
    const agora = refs.length ? await s.notasAgoraParaOMister(e.tenantId, refs.map((r) => r.id)) : [];
    const servem = refs.map((r) => agora.find((n) => n.id === r.id && n.versao === r.versao && n.pronta)).filter((n): n is NotaParaOMister => !!n);
    if (!servem.length) return this.falarE(telefone, TEXTOS_DO_TOQUE_DA_NOTA.nenhumaServe);
    const comValor = servem.filter((n) => n.valor != null);
    const parametros = {
      acao: 'confirmar_notas',
      nota: servem.map((n) => n.numero ?? 'sem número').join(', '),
      motivo: null,
      notas: servem.map((n) => ({ id: n.id, versao: n.versao })),
      linhas: servem.map((n) => this.linhaDaNota(n, true)),
      valorTotal: comValor.length ? Math.round(comValor.reduce((t, n) => t + (n.valor as number) * 100, 0)) / 100 : null,
      rotulos: Object.fromEntries(servem.map((n) => [n.id, this.rotulo(n)])),
      colaboradorId: e.colaboradorId,
      nivel: e.nivel,
      avisoId: a.id,
    };
    const p = await this.propostas.gravarDaConversa(
      e.tenantId,
      null,
      uuidDeChave('mister:nota:conf:', e.tenantId, ':', e.colaboradorId, ':', a.id),
      'confirmar_notas',
      'pin',
      parametros,
      ACOES.confirmar_notas.prazoMin,
    );
    if (!p) return this.falarE(telefone, TEXTOS_DO_TOQUE_DA_NOTA.emAndamento);
    const url = await this.propostas.enviarLink(p.id, e.colaboradorId, telefone, TEXTOS_DA_NOTA_NO_MISTER.linkDoLote(servem.length, horaNoFuso(new Date(p.venceEm))));
    if (!url) await this.falar(telefone, TEXTOS_DO_TOQUE_DA_NOTA.semLink);
    return true;
  }

  /** "Agora não": este aviso fica calado; quem volta a falar da nota, no último dia seguro, é o aviso obrigatório das 9h. */
  private async depoisPeloToque(a: any, e: EscopoDoMister, telefone: string): Promise<boolean> {
    const quando = adiarAteODiaSeguro(a.dados);
    if (!quando || !this.preferencia) return this.falarE(telefone, TEXTOS_DO_TOQUE_DA_NOTA.falhou);
    const [l] = linhas(await this.db.execute(sql`select to_char(${instanteDe(`${quando.ate}T08:30:00`)} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') as em`));
    await this.preferencia.calar(e, { escopo: 'caso', alvo: a.id, motivo: 'agora_nao', ate: new Date(l.em) });
    await this.preferencia.anotar(e, { sinal: 'adiou', onde: 'whatsapp', assunto: a.tipo, ref: a.id });
    const varias = Array.isArray(a.dados?.notas) && a.dados.notas.length > 1;
    return this.falarE(telefone, TEXTOS_DO_TOQUE_DA_NOTA[varias ? 'depoisVarias' : 'depois'](dataNaTela(quando.fala)));
  }

  /**
   * "Conheço", "Contei errado" e "Não chegou": a resposta fica anotada no PRÓPRIO aviso, que fecha (gravação condicional: o
   * segundo toque acha o aviso fechado). O "Não chegou" de quem não é o presidente vira o aviso a ele (a fonte lê a anotação).
   */
  private async fecharComResposta(a: any, e: EscopoDoMister, resposta: 'conheco' | 'chegou' | 'faltou', quem: QuemTocou): Promise<boolean> {
    const anotado = JSON.stringify({ resposta, respondidoPor: e.colaboradorId, respondidoPorNome: primeiroNome(e.nome), respondidoNivel: e.nivel });
    const [l] = linhas(
      await this.db.execute(sql`
        update mister_aviso
           set situacao = 'resolvido', resolvido_em = clock_timestamp(),
               dados = coalesce(dados, '{}'::jsonb) || ${anotado}::jsonb || jsonb_build_object('respondidoEm', clock_timestamp())
         where id = ${a.id}::uuid and tenant_id = ${a.tenantId}::uuid and situacao = 'aberto'
        returning id::text as id`),
    );
    if (!l) return false;
    const notaId = typeof a.dados?.notaId === 'string' && UUID.test(a.dados.notaId) ? a.dados.notaId : null;
    await this.auditoria?.registrar({
      tenantId: a.tenantId,
      atorId: e.colaboradorId,
      atorPerfil: e.nivel,
      tipo: 'mister',
      acao: 'mister_nota_compra_respondida_no_aviso',
      unidadeId: a.unidadeId ?? null,
      entidadeTipo: notaId ? 'nota_compra' : 'mister_aviso',
      entidadeId: notaId ?? a.id,
      origem: porOnde(quem),
      detalhe: { tipo: a.tipo, resposta, aviso: a.id },
    });
    return true;
  }

  /**
   * "Pode avisar" e "Deixa" (a oferta ao gerente): a nota das empresas de quem tocou, da loja dele e ainda pronta. "Pode avisar"
   * grava a marca fechada `pedido:<nota>` (uma por nota a cada 7 dias — a repetida não duplica), e a fonte dos avisos manda ao
   * presidente o aviso daquela nota, uma vez.
   */
  private async tocouNaOferta(acao: 'avisar' | 'deixa', notaId: string, quem: QuemTocou): Promise<boolean> {
    let n: any;
    try {
      [n] = linhas(
        await this.db.execute(sql`
          select id::text as id, tenant_id::text as "tenantId", unidade_id::text as "unidadeId" from nota_compra
           where id = ${notaId}::uuid and tenant_id in (${sql.join(quem.vinculos.map((v) => sql`${v.tenantId}::uuid`), sql`, `)})`),
      );
    } catch (err: any) {
      if (err?.code === '42P01') return false;
      throw err;
    }
    if (!n) return false;
    const v = quem.vinculos.find((x) => x.tenantId === n.tenantId)!;
    const e = await this.ferramentas.escopoDaTela(v.tenantId, v.colaboradorId);
    if (!e || (e.nivel !== 'presidente' && e.nivel !== 'gerente')) return this.falarE(quem.telefone, TEXTOS_DO_TOQUE_DA_NOTA.naoESeu);
    if (acao === 'deixa') return this.falarE(quem.telefone, TEXTOS_DO_TOQUE_DA_NOTA.deixa);
    if (e.nivel !== 'presidente' && !e.lojaUnica && (e.semLoja || e.presa !== n.unidadeId)) return this.falarE(quem.telefone, TEXTOS_DO_TOQUE_DA_NOTA.outraLoja);
    const s = this.notas();
    if (!s || !notasSefazDisponivel()) return this.falarE(quem.telefone, TEXTOS_DA_NOTA_NO_MISTER.indisponivel);
    try {
      const [agora] = await s.notasAgoraParaOMister(e.tenantId, [n.id]);
      if (!agora?.pronta) return this.falarE(quem.telefone, TEXTOS_DO_TOQUE_DA_NOTA.naoPronta(agora ? this.rotulo(agora) : 'nota'));
      const nome = this.rotulo(agora);
      if (!(await this.presidenteRecebe(e.tenantId, 'nota_compra_prontas'))) return this.falarE(quem.telefone, TEXTOS_DO_TOQUE_DA_NOTA.naoRecebe(nome));
      const quemPediu = primeiroNome(e.nome) || 'O gerente';
      const dados = JSON.stringify({ pedido: true, notaId: agora.id, por: e.colaboradorId, porNome: quemPediu });
      const [marca] = linhas(
        await this.db.execute(sql`
          insert into mister_aviso (tenant_id, unidade_id, tipo, chave, situacao, titulo, dados, resolvido_em)
          select ${e.tenantId}::uuid, ${agora.unidadeId}::uuid, 'nota_compra_prontas', ${chaveDoPedido(agora.id)}, 'resolvido',
                 ${`${quemPediu} pediu para avisar o presidente da ${nome}`}, ${dados}::jsonb, clock_timestamp()
           where not exists (
             select 1 from mister_aviso
              where tenant_id = ${e.tenantId}::uuid and tipo = 'nota_compra_prontas' and chave = ${chaveDoPedido(agora.id)}
                and aberto_em > clock_timestamp() - interval '7 days')
          returning id::text as id`),
      );
      if (marca)
        await this.auditoria?.registrar({
          tenantId: e.tenantId,
          atorId: e.colaboradorId,
          atorPerfil: e.nivel,
          tipo: 'mister',
          acao: 'mister_nota_compra_avisar_presidente',
          unidadeId: agora.unidadeId,
          entidadeTipo: 'nota_compra',
          entidadeId: agora.id,
          origem: porOnde(quem),
          detalhe: {},
        });
      return this.falarE(quem.telefone, marca ? TEXTOS_DO_TOQUE_DA_NOTA.avisar(nome) : TEXTOS_DO_TOQUE_DA_NOTA.jaAvisado(nome));
    } catch (err: any) {
      this.logger.error(`o "Pode avisar" da nota de compra não foi tratado — ${String(err?.message ?? err).slice(0, 200)}`, err?.stack);
      return this.falarE(quem.telefone, TEXTOS_DO_TOQUE_DA_NOTA.falhou);
    }
  }

  private async falar(telefone: string, texto: string, link?: { titulo: string; url: string }): Promise<void> {
    try {
      await this.numero.enviar(telefone, { texto, ...(link ? { link } : {}) });
    } catch (err: any) {
      this.logger.warn(`a resposta da nota de compra não saiu para ***${telefone.slice(-4)} — ${err?.message ?? err}`);
    }
  }

  /** Fala e devolve "tratado" (o botão era nosso). */
  private async falarE(telefone: string, texto: string, link?: { titulo: string; url: string }): Promise<true> {
    await this.falar(telefone, texto, link);
    return true;
  }
}
