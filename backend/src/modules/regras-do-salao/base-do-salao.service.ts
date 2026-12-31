import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { DRIZZLE, type DrizzleDB } from '../../db/drizzle.module';
import { relogioDaLoja, type RelogioDaLoja } from '../cozinha/cozinha-contas';
import type { LugarDaLoja, Regra } from '../vencimento-regras/vencimento-regras';
import { VencimentoRegrasService } from '../vencimento-regras/vencimento-regras.service';
import { MARCAS_DO_ITEM, O_QUE_A_LOJA_FAZ, type MarcaDoItem, type Respostas } from './contas-do-salao';
import { regraDaqui, type RegraDaqui } from './regra-daqui';
import { linhas, listaPg, type Executor, type LojaVista } from './salao.comum';

/* eslint-disable @typescript-eslint/no-explicit-any */

export type ListaDaNoite = 'vespera' | 'dois_dias';
/** "Mandar o resumo" das cobranças: todo dia, toda segunda, ou só na tela. */
export type QuandoAvisar = 'dia' | 'semana' | 'tela';
export interface ConfigDoSalao {
  /** Nulo: ninguém contou ainda o que a loja faz. */
  respostas: Respostas | null;
  lotacao: number | null;
  fotoMeses: number;
  avisarPreco: boolean;
  avisarNaComanda: boolean;
  listaDaNoite: ListaDaNoite;
  baixarSom: string;
  recolherVaranda: string;
  reformaEm: string | null;
  avisarCobrancas: QuandoAvisar;
  /** Com quantos dias o Mister avisa do curso que vai vencer. */
  cursoDias: 60 | 30 | 15;
  /** Dizer quando um horário da escala fica sem ninguém com o curso. */
  conferirEscala: boolean;
  itens: { id: string; tipo: MarcaDoItem }[];
  /** 0: a loja ainda não tem linha. */
  versao: number;
}
export const CONFIG_DE_FABRICA: ConfigDoSalao = {
  respostas: null, lotacao: null, fotoMeses: 3, avisarPreco: true, avisarNaComanda: true, listaDaNoite: 'vespera', baixarSom: '22:00', recolherVaranda: '00:45', reformaEm: null, avisarCobrancas: 'semana', cursoDias: 60, conferirEscala: true, itens: [], versao: 0,
};

/** Uma loja com tudo o que as contas perguntam: o dia dela, o lugar, a regra de lá e o que ela contou. */
export interface LojaNoSalao {
  id: string;
  nome: string;
  relogio: RelogioDaLoja;
  /** O dia do calendário dela. */
  hoje: string;
  /** O dia do turno: à 01:00 ainda é a noite de ontem. */
  noite: string;
  lugar: LugarDaLoja | null;
  /** "São Paulo, SP", ou só o estado. Nulo: o Regem não sabe onde a loja fica, e nenhuma regra vale. */
  onde: string | null;
  config: ConfigDoSalao;
  regra(tipo: string): RegraDaqui | null;
}

const daLinha = (l: any): ConfigDoSalao => ({
  respostas: l.bebida === null ? null : (Object.fromEntries(O_QUE_A_LOJA_FAZ.map((f) => [f.id, l[f.id] === true])) as Respostas),
  lotacao: l.lotacao === null ? null : Number(l.lotacao),
  fotoMeses: Number(l.fotoMeses),
  avisarPreco: l.avisarPreco === true,
  avisarNaComanda: l.avisarNaComanda === true,
  listaDaNoite: l.listaDaNoite,
  baixarSom: l.baixarSom,
  recolherVaranda: l.recolherVaranda,
  reformaEm: l.reformaEm ?? null,
  avisarCobrancas: l.avisarCobrancas,
  cursoDias: Number(l.cursoDias) as ConfigDoSalao['cursoDias'],
  conferirEscala: l.conferirEscala === true,
  itens: (Array.isArray(l.itens) ? l.itens : []).filter((x: any) => typeof x?.id === 'string' && MARCAS_DO_ITEM.includes(x?.tipo)).map((x: any) => ({ id: x.id, tipo: x.tipo })),
  versao: Number(l.versao),
});

/** O que todo serviço do salão lê antes de contar: a loja, o lugar dela, as regras de lá e a configuração. Só lê. */
@Injectable()
export class BaseDoSalaoService {
  /** O relógio, num lugar só: as provas põem o delas. */
  agora: () => number = () => Date.now();

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly regras: VencimentoRegrasService,
  ) {}

  /** Todas as regras em uso, de todos os lugares. São da distribuição, sem dado de loja nenhuma. */
  asRegras(ex: Executor = this.db): Promise<Regra[]> {
    return this.regras.ligadas(ex);
  }

  async lojas(ex: Executor, tenantId: string, lojas: readonly Pick<LojaVista, 'id' | 'nome' | 'fuso'>[], regras?: readonly Regra[]): Promise<LojaNoSalao[]> {
    if (!lojas.length) return [];
    const todas = regras ?? (await this.asRegras(ex));
    const ids = lojas.map((l) => l.id);
    const lugares = await this.regras.lugaresDasLojas(tenantId, ids, todas, ex);
    const gravadas = new Map(
      linhas(
        await ex.execute(sql`
          select unidade_id::text as id, bebida, musica, varanda, quilo, ingresso, lotacao, foto_meses as "fotoMeses", avisar_preco as "avisarPreco", avisar_na_comanda as "avisarNaComanda",
                 lista_da_noite as "listaDaNoite", baixar_som as "baixarSom", recolher_varanda as "recolherVaranda", to_char(reforma_em, 'YYYY-MM-DD') as "reformaEm", avisar_cobrancas as "avisarCobrancas",
                 curso_dias as "cursoDias", conferir_escala as "conferirEscala", itens, versao
            from salao_config where tenant_id = ${tenantId}::uuid and unidade_id = any(${listaPg(ids)}::uuid[])`),
      ).map((l) => [String(l.id), daLinha(l)]),
    );
    const agora = this.agora();
    return lojas.map((l) => {
      const relogio = relogioDaLoja(l.fuso);
      const hoje = relogio.dia(agora);
      const { lugar, cidade } = lugares.get(l.id) ?? { lugar: null, cidade: null };
      return {
        id: l.id, nome: l.nome, relogio, hoje, noite: relogio.turno(agora), lugar, onde: cidade ?? lugar?.uf ?? null, config: gravadas.get(l.id) ?? CONFIG_DE_FABRICA,
        regra: (tipo) => regraDaqui(todas, tipo, lugar, hoje),
      };
    });
  }

  async uma(ex: Executor, tenantId: string, loja: Pick<LojaVista, 'id' | 'nome' | 'fuso'>): Promise<LojaNoSalao> {
    return (await this.lojas(ex, tenantId, [loja]))[0];
  }
}
