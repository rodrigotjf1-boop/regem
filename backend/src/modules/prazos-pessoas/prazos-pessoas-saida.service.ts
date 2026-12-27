import { Inject, Injectable } from '@nestjs/common';
import type { AuthUser } from '../../auth/auth-user';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { lerPelaPorta } from '../convocacao/dto/oferta.dto';
import { campoDaSaida, dialogoDaProtecao, saidaNoDia, type ContaNaTela, type SaidaCalculada } from './antes-de-desligar';
import { convencaoDaLoja, paraAGaveta } from './convencao.leitura';
import { anotarProtecao } from './datas-da-pessoa.gravacao';
import type { CampoDeDia, DialogoDaAcao } from './dialogos-da-gaveta';
import { ProtecaoDto, SaidaDto } from './dto/prazos-pessoas.dto';
import { doMesmoToque, gravarEvento, pedidoUsado } from './eventos.gravacao';
import {
  anotar, conflito, exigirDisponivel, exigirPresidente, idDaPessoa, naoAchei, naVezDaEmpresa, oQueVe, recusa, versaoDe, type Executor,
} from './prazos-pessoas.comum';
import type { PessoaLida } from './prazos-pessoas.leitura';
import { cartaoDaPessoa, lerODia, type CartaoDaPessoa, type ODia } from './prazos-pessoas.service';
import type { Fonte } from './regras-dos-prazos';
import { diaBr } from './textos';

// "ANTES DE DESLIGAR" (DP-7) e a PROTEÇÃO (DP-8). Só o presidente abre, uma pessoa por vez, e cada consulta com um dia fica na trilha, sem
// o valor e fora do alcance da gerência. A proteção é uma data: o motivo não é perguntado, não tem campo e não tem coluna.

export interface ProtecaoNaTela {
  /** Nula: ninguém anotou, ou ela já passou. */
  ate: string | null;
  versao: string;
  dialogo: DialogoDaAcao;
}
export interface SaidaNaTela {
  hoje: string;
  pessoa: CartaoDaPessoa;
  campo: CampoDeDia;
  dia: string | null;
  semConta: SaidaCalculada['semConta'];
  /** Nula sem o dia, ou quando não dá para calcular. */
  conta: ContaNaTela | null;
  /** O recado que pede a conta certa à contabilidade está ligado nos ajustes. */
  comRecado: boolean;
  protecao: ProtecaoNaTela;
  fontes: Fonte[];
}

@Injectable()
export class PrazosPessoasSaidaService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly auditoria: AuditoriaService,
  ) {}

  /** Quem se escolhe na tela: só o nome, em ordem de nome, sem nada ao lado que compare. */
  async pessoas(u: AuthUser, unidade: string | null, agora = new Date()): Promise<{ pessoas: CartaoDaPessoa[] }> {
    exigirDisponivel();
    exigirPresidente(u);
    const dia = await lerODia(this.db, await oQueVe(this.db, u, unidade), agora);
    return { pessoas: dia.equipe.pessoas.filter((x) => !x.p.saiuEm).map(cartaoDaPessoa) };
  }

  async ver(u: AuthUser, unidade: string | null, pessoa: string, consulta: unknown, agora = new Date()): Promise<SaidaNaTela> {
    exigirDisponivel();
    exigirPresidente(u);
    const { dia = null } = lerPelaPorta(SaidaDto, consulta);
    const { dia: oDia, x } = await this.abrir(this.db, u, unidade, idDaPessoa(pessoa), agora);
    const { p, loja } = x;
    const campo = campoDaSaida(loja.hoje);
    if (dia && (dia < campo.min || dia > campo.max)) throw recusa(`${campo.rotulo}: escolha um dia de ${diaBr(campo.min)} a ${diaBr(campo.max)}.`, 'DIA_FORA');
    const c = convencaoDaLoja(oDia.convencoes, loja.id, oDia.lojas);
    const vale = paraAGaveta(c);
    const calculada: SaidaCalculada = dia
      ? saidaNoDia(p, loja, { dataBase: vale ? c!.valores.dataBase : null, homologaDepoisDe: vale?.homologaDepoisDe ?? null, convencao: vale?.nome ?? '' }, dia)
      : { semConta: null, conta: null, fontes: [] };
    // Sem a trilha, a conta não aparece.
    if (calculada.conta)
      await this.db.transaction((tx) => anotar(this.auditoria, tx, u, 'antes_de_desligar', { quem: p.nome, dia }, { colaboradorId: p.id, unidadeId: loja.id, soPresidente: true }));
    return {
      hoje: loja.hoje, pessoa: cartaoDaPessoa(x), campo: { ...campo, valor: dia }, dia, ...calculada,
      comRecado: oDia.visao.ajustes.prepararRecado, protecao: protecaoNaTela(x),
    };
  }

  /** Até quando ela tem proteção, ou nulo para tirar a data. */
  async proteger(u: AuthUser, unidade: string | null, pessoa: string, corpo: unknown, agora = new Date()): Promise<{ feito: true; repetido: boolean; protecao: ProtecaoNaTela }> {
    exigirDisponivel();
    exigirPresidente(u);
    const id = idDaPessoa(pessoa);
    const { ate, versao, pedido } = lerPelaPorta(ProtecaoDto, corpo);
    const chave = `saida:${id}`;
    const repetido = await naVezDaEmpresa(this.db, u.tenantId, async (tx) => {
      const e = await doMesmoToque(tx, u, pedido);
      if (e) {
        if (e.acao !== 'protecao' || e.chave !== chave || e.dia !== ate) throw pedidoUsado();
        return true;
      }
      const { x } = await this.abrir(tx, u, unidade, id, agora);
      const agoraE = protecaoNaTela(x);
      if (agoraE.versao !== versao) throw conflito('A proteção desta pessoa mudou depois que você abriu. Nada foi gravado: confira de novo.', 'PROTECAO_MUDOU', { protecao: agoraE });
      const { min, max, rotulo } = agoraE.dialogo.dia!;
      if (ate && (ate < min || ate > max)) throw recusa(`${rotulo}: escolha um dia de ${diaBr(min)} a ${diaBr(max)}.`, 'DIA_FORA');
      if (!ate && !x.p.protegidaAte) throw recusa('Não há proteção anotada para tirar.', 'DIA_FALTA');
      await anotarProtecao(tx, u, id, ate);
      await gravarEvento(tx, u, { tipo: 'saida', chave, acao: 'protecao', colaboradorId: id, dia: ate, pedido, soPresidente: true });
      await anotar(this.auditoria, tx, u, 'protecao', { quem: x.p.nome, ate }, { colaboradorId: id, unidadeId: x.loja.id, soPresidente: true });
      return false;
    });
    return { feito: true, repetido, protecao: protecaoNaTela((await this.abrir(this.db, u, unidade, id, agora)).x) };
  }

  private async abrir(ex: Executor, u: AuthUser, unidade: string | null, id: string, agora: Date): Promise<{ dia: ODia; x: PessoaLida }> {
    const dia = await lerODia(ex, await oQueVe(ex, u, unidade), agora, [id]);
    const x = dia.equipe.pessoas.find((y) => y.p.id === id && !y.p.saiuEm);
    if (!x) throw naoAchei('Esta pessoa já saiu ou não está na equipe de hoje.', 'PESSOA_NAO_ENCONTRADA');
    return { dia, x };
  }
}

const protecaoNaTela = ({ p, loja }: PessoaLida): ProtecaoNaTela => {
  const dialogo = dialogoDaProtecao(p.protegidaAte, loja.hoje);
  return { ate: dialogo.dia!.valor, versao: versaoDe(['protecao', p.id, p.protegidaAte]), dialogo };
};
