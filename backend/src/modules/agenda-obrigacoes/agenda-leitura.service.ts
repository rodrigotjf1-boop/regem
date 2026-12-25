import { Inject, Injectable } from '@nestjs/common';
import type { AuthUser } from '../../auth/auth-user';
import { agendaObrigacoesLigada } from '../../common/agenda-obrigacoes';
import { dataNoFusoDaLoja } from '../../common/data';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { lerPelaPorta } from '../convocacao/dto/oferta.dto';
import {
  cabecalhoDaAgenda, dataNaTela, deOndeNaTela, extrasNaTela, FILTRO_DE_QUEM, filtroDeLoja, filtrosPara, folhaNaTela, guiasNaTela, legendaPara, naLista, oQueENaTela, oQueFalta, pagamentoNaTela,
  provaDaObrigacao, quantoNaTela, seAtrasarNaTela,
} from './agenda-na-tela';
import { exigirAgenda, lerATrilha } from './agenda.comum';
import { acoesDaObrigacao, contarObrigacoes, filtrarObrigacoes, oQuePedeVoce, ordenarObrigacoes, periodosDaAgenda } from './agenda.regras';
import { faixaDaObrigacao, perguntaAoContador, saudacao } from './agenda.textos';
import { BaseDaAgenda, type Vista } from './base-da-agenda.service';
import { disseSim, perguntasDaAgenda } from './cadastro-da-agenda';
import { estadoDoContato, lerContador, lerMes, paraQuemVai } from './contador-e-mes';
import { mesDoDia, mesEscrito, mesSeguinte } from './datas-das-obrigacoes';
import { ListarAgendaDto } from './dto/agenda-obrigacoes.dto';
import { nomeCompleto, type Obrigacao } from './obrigacao-da-agenda';

const POR_PAGINA = 50;
/** O que cabe numa pergunta ao contador: o mesmo teto do que a pessoa pode mandar. */
export const LETRAS_DA_PERGUNTA = 600;

/** A lista e a gaveta de Financeiro › Impostos e obrigações. Só lê. */
@Injectable()
export class AgendaLeituraService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly base: BaseDaAgenda,
  ) {}

  async listar(user: AuthUser, unidade: string | null, consulta: unknown) {
    if (!agendaObrigacoesLigada()) return { ligada: false as const };
    const q = lerPelaPorta(ListarAgendaDto, consulta ?? {});
    const v = await this.base.vista(user, unidade);
    const { presidente, veValores, ajuste, cadastro, lojas, empresas } = v;
    const hoje = lojas.length === 1 ? lojas[0].hoje : v.hoje;
    const fuso = lojas[0]?.fuso ?? null;
    const varias = cadastro.empresas.length > 1;

    const vivas = v.obrigacoes.filter((o) => !o.fora);
    const daBusca = filtrarObrigacoes(vivas, q, hoje);
    const n = contarObrigacoes(daBusca);
    const achadas = ordenarObrigacoes(!q.situacao || q.situacao === 'todas' ? daBusca : daBusca.filter((o) => o.situacao === q.situacao));
    const pagina = Math.min(Number(q.pagina ?? 1), Math.max(1, Math.ceil(achadas.length / POR_PAGINA)));

    const contador = presidente ? await lerContador(this.db, user.tenantId) : null;
    const conferida = presidente ? (await lerMes(this.db, user.tenantId, mesDoDia(hoje))).conferida : null;
    const mesDele = conferida ? mesSeguinte(mesDoDia(v.hoje)) : mesDoDia(v.hoje);
    return {
      ligada: true as const,
      hoje,
      comecouEm: ajuste.comecouEm,
      presidente,
      veValores,
      cabecalho: cabecalhoDaAgenda(v, { empresas, varias, lojas, hoje, conferidoEm: conferida && dataNoFusoDaLoja(new Date(conferida.em), fuso), conferirComContador: ajuste.conferirComContador }),
      pede: oQuePedeVoce(vivas, presidente),
      filtros: filtrosPara(presidente, n),
      legenda: legendaPara(presidente),
      periodos: periodosDaAgenda(ajuste.comecouEm, hoje),
      quem: presidente ? FILTRO_DE_QUEM : [],
      lojas: presidente ? filtroDeLoja(cadastro, lojas) : [],
      itens: achadas.slice((pagina - 1) * POR_PAGINA, pagina * POR_PAGINA).map((o) => naLista(o, v)),
      total: achadas.length,
      pagina,
      porPagina: POR_PAGINA,
      /** O que a empresa precisa dizer uma vez. A do regime é do contador, e fica nos ajustes. */
      perguntas: this.semResposta(v),
      /** "De qual obrigação é", em "Enviar a guia": as que esperam uma, com qualquer filtro na lista. */
      comGuia: ordenarObrigacoes(vivas).filter((o) => acoesDaObrigacao(o, presidente).includes('enviar_guia')).map((o) => ({ id: o.id, nome: nomeCompleto(o), escopo: o.escopo })),
      faltam: oQueFalta({ empresas, varias, lojas, temContador: !!contador && estadoDoContato(contador, ajuste.contador) !== 'falta' }),
      /** "Mandar dezembro ao contador": o mês de hoje; conferido, o que vem. Nulo: a empresa não confere o mês com ele. */
      mesParaOContador: presidente && ajuste.conferirComContador ? { mes: mesDele, nome: mesEscrito(mesDele) } : null,
    };
  }

  private semResposta(v: Vista) {
    const lugares = new Set([...v.empresas.map((e) => e.lugar), ...(v.presidente ? v.lojas.map((l) => l.id) : [])]);
    return perguntasDaAgenda(v.cadastro, v.respostas).filter((p) => p.pergunta !== 'regime' && p.resposta === null && lugares.has(p.lugar));
  }

  /** A gaveta. A mesma resposta depois de cada gravação. */
  async abrir(user: AuthUser, unidade: string | null, id: string) {
    exigirAgenda();
    const { v, o } = await this.base.achar(user, unidade, id);
    const { presidente } = v;
    const acoes = acoesDaObrigacao(o, presidente);
    return {
      ...naLista(o, v),
      versao: o.linha?.versao ?? '0',
      hoje: o.hoje,
      presidente,
      veValores: v.veValores,
      faixa: faixaDaObrigacao(o, presidente, provaDaObrigacao(o)),
      ...oQueENaTela(o, v),
      data: dataNaTela(o),
      quanto: quantoNaTela(o, v),
      folha: folhaNaTela(o, v),
      guia: guiasNaTela(o, v),
      pagamento: pagamentoNaTela(o, v),
      extras: extrasNaTela(o, v, disseSim(v.respostas, o.empresa, 'consignado')),
      seAtrasar: seAtrasarNaTela(o),
      deOnde: deOndeNaTela(o, v, v.lojas.find((l) => l.id === o.lojaId)?.taxa ?? null, v.ajuste.conferirComContador),
      // A conta da empresa toda não é de loja nenhuma: com uma loja no seletor, Contas a pagar não a mostra.
      contaSoEmTodas: presidente && o.lojaId === null && unidade !== null && v.cadastro.lojas.length > 1,
      comprovanteRef: presidente ? (o.linha?.comprovanteRef ?? null) : null,
      reciboRef: presidente ? (o.linha?.reciboRef ?? null) : null,
      pergunta: acoes.includes('perguntar') ? await this.pergunta(user.tenantId, v, o) : null,
      oQueAconteceu: o.linha ? await lerATrilha(this.db, user, { obrigacaoId: o.linha.id }, { fuso: o.fuso, veValores: v.veValores }) : [],
      acoes,
    };
  }

  /** O texto pronto da pergunta, e para quem vai: a pessoa lê os dois, muda o texto e manda. */
  private async pergunta(tenantId: string, v: Vista, o: Obrigacao) {
    const contador = await lerContador(this.db, tenantId);
    const naoBate = o.parada === 'segurada' ? (o.guias.find((g) => g.agora === 'chegou' && g.resultado.situacao !== 'confere')?.resultado.motivos ?? []) : [];
    return {
      texto: perguntaAoContador(o, saudacao(v.ajuste.contador.quem ?? contador.nome, contador.empresa), naoBate).slice(0, LETRAS_DA_PERGUNTA),
      ...paraQuemVai(contador, v.ajuste.contador),
    };
  }
}

/** O corpo exato da gaveta. */
export type GavetaDaAgenda = Awaited<ReturnType<AgendaLeituraService['abrir']>>;
