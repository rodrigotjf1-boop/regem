import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { sql } from 'drizzle-orm';
import { servidorDaLojaParadoHa } from '../../common/edge-ativo';
import { DRIZZLE, type DrizzleDB } from '../../db/drizzle.module';
import { pilhaSemOsDados } from '../contas-a-pagar/contas-pelo-mister.service';
import { relogioDaLoja } from '../cozinha/cozinha-contas';
import { codigoDoErro } from '../governo/governo.comum';
import { instante } from '../seguranca-alimentos/alimentos.comum';
import type { AlimentosParaAvisarService, EmpresaQueAvisa, LojaQueAvisa, Volta } from '../seguranca-alimentos/para-avisar.service';
import { AVISOS_DA_COZINHA, comoFica, DIA_MS, doAssunto, osAbertos, type AssuntoDaCozinha } from './mister-avisos-cozinha';
import type { Situacao } from './mister-avisos.regras';
import { naHoraDaRegra, naHoraDoCadastro, situacoesDaRegra, situacoesDoCadastro } from './mister-cozinha-avisos-cadastro';
import { situacoesDosCasos, situacoesDosRecolhidos } from './mister-cozinha-avisos-casos';
import { situacoesDasMedidas } from './mister-cozinha-avisos-medidas';
import { leituraDosAvisos, linhas } from './mister-cozinha.comum';
import { semTabela, type VistoDaEmpresa } from './mister-fiscal-avisos.service';

/** Até onde se olha o que já fechou. O aberto conta sempre, tenha a idade que tiver: esquecido, ele fecharia e abriria outro. */
const DIAS_LEMBRADOS = 120;
/** As medidas abrem vários por dia, e só interessa a ocorrência que cabe na janela lida (oito dias). */
const DIAS_DAS_MEDIDAS = 9;

type Vistos = readonly VistoDaEmpresa[];
interface NaVolta {
  s: AlimentosParaAvisarService;
  v: Volta;
  empresas: EmpresaQueAvisa[];
  lojas: LojaQueAvisa[];
  /** As empresas com mais de uma loja: o aviso delas diz de qual. */
  comVarias: ReadonlySet<string>;
}

/**
 * A FONTE DOS AVISOS DA COZINHA E DOS ALIMENTOS (fase S5), lida a cada volta de `mister-avisos.service.ts`. O que se lê, e de quanto em quanto
 * tempo, é da peça (`AlimentosParaAvisarService`); o que cada aviso diz e quando sai está em `mister-cozinha-avisos-*.ts`. A loja, o caso ou a
 * empresa que não deu para ler agora fica com os avisos como estão (V37): não fecham e não lembram.
 */
@Injectable()
export class MisterCozinhaAvisosService {
  private readonly logger = new Logger('MisterAvisos');

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    @Optional() private readonly moduleRef?: ModuleRef,
  ) {}

  /** Com a peça desligada, nada: o aviso que estava aberto fecha calado. */
  async situacoes(soEmpresas: string[] | undefined, agora: Date): Promise<Situacao[]> {
    const s = leituraDosAvisos(this.moduleRef);
    if (!s) return [];
    let empresas: EmpresaQueAvisa[] | null = null;
    try {
      empresas = await s.empresas(soEmpresas);
    } catch (e) {
      if (semTabela(e)) return [];
      this.naoLi('as empresas', e);
    }
    // Sem saber o que está aberto nada se decide: a falha daqui sobe, e a volta inteira espera a próxima.
    const vistos = await this.vistos(empresas?.map((e) => e.id) ?? soEmpresas, agora.getTime());
    if (!empresas) return osAbertos(vistos);

    const p: NaVolta = {
      s, v: { agora: agora.getTime(), todas: !soEmpresas }, empresas, lojas: empresas.flatMap((e) => e.lojas),
      comVarias: new Set(empresas.filter((e) => e.lojas.length > 1).map((e) => e.id)),
    };
    const partes: { oQue: string; assuntos: AssuntoDaCozinha[]; ler: (dele: Vistos) => Promise<Situacao[]> }[] = [
      { oQue: 'as medidas', assuntos: ['fora', 'faltou'], ler: (dele) => this.dasMedidas(p, dele) },
      { oQue: 'os recolhidos', assuntos: ['recolhido'], ler: (dele) => this.dosRecolhidos(p, dele) },
      { oQue: 'os casos de quem passou mal', assuntos: ['caso', 'surto', 'voltar'], ler: (dele) => this.dosCasos(p, dele) },
      { oQue: 'a regra nova do estado', assuntos: ['regra'], ler: (dele) => this.daRegra(p, dele) },
      { oQue: 'o cadastro', assuntos: ['etiqueta', 'prato'], ler: (dele) => this.doCadastro(p, dele) },
    ];
    const fora: Situacao[] = [];
    // Um assunto que falha não segura os outros.
    for (const { oQue, assuntos, ler } of partes) {
      const dele = doAssunto(vistos, ...assuntos);
      try {
        fora.push(...(await ler(dele)));
      } catch (e) {
        if (semTabela(e)) continue;
        this.naoLi(oQue, e);
        fora.push(...osAbertos(dele));
      }
    }
    return fora;
  }

  // ─── Cada assunto ──────────────────────────────────────────────────────────

  private async dasMedidas({ s, v, lojas, comVarias }: NaVolta, vistos: Vistos): Promise<Situacao[]> {
    const { lidos } = await s.cozinhas(lojas, v);
    return this.cada('as medidas', lojas.filter((l) => l.mede), porLoja(vistos), async (loja, dela) => {
      const r = lidos.get(loja.id);
      if (!r) return null;
      const ver = (parada: boolean, vezes: ReadonlyMap<string, number>) =>
        situacoesDasMedidas({ tenantId: loja.tenantId, r, variasLojas: comVarias.has(loja.tenantId), vistos: dela, parada, vezes });
      const primeira = ver(false, new Map());
      if (!primeira.contar.length && !primeira.dependeDaLoja) return primeira.situacoes;
      // Só o que vai abrir ou lembrar agora pede estas duas leituras. Sem a contagem do mês, a frase dela não sai.
      const vezes = primeira.contar.length
        ? await s.vezesNoMes(loja, primeira.contar, v.agora).catch((e: unknown) => (this.naoLi('as vezes do mês', e), new Map<string, number>()))
        : new Map<string, number>();
      return ver(primeira.dependeDaLoja && (await servidorDaLojaParadoHa(this.db, loja.tenantId, loja.id)) !== null, vezes).situacoes;
    });
  }

  private async dosRecolhidos({ s, v, lojas, comVarias }: NaVolta, vistos: Vistos): Promise<Situacao[]> {
    const { lidos, naoLidos } = await s.recolhidos(lojas, v);
    return this.cada('os recolhidos', lojas, porLoja(vistos), (loja, dela) => {
      const r = lidos.get(loja.id);
      // A loja que não está em nenhuma das duas listas não comprou nada do que foi recolhido.
      if (!r) return naoLidos.includes(loja.id) ? null : [];
      return situacoesDosRecolhidos({ ...r, tenantId: loja.tenantId, loja, variasLojas: comVarias.has(loja.tenantId), relogio: relogioDaLoja(loja.fuso), agora: v.agora, vistos: dela });
    });
  }

  private async dosCasos({ s, v, empresas, comVarias }: NaVolta, vistos: Vistos): Promise<Situacao[]> {
    const { lidos, naoLidos } = await s.casos(empresas.map((e) => e.id), v);
    return this.cada('os casos de quem passou mal', empresas, porEmpresa(vistos), (e, dela) => {
      const ditas = situacoesDosCasos({ tenantId: e.id, variasLojas: comVarias.has(e.id), casos: lidos.filter((c) => c.tenantId === e.id), agora: v.agora, vistos: dela });
      const jaDita = new Set(ditas.map((x) => x.chave));
      // O caso que não se leu não some da lista só porque os outros foram lidos.
      return [...ditas, ...dela.filter((a) => a.aberto && !jaDita.has(a.chave) && naoLidos.includes(String(a.dados.caso))).map(comoFica)];
    });
  }

  /** Lê as lojas que estão na hora de receber, e as que têm um aviso aberto para manter em dia. */
  private async daRegra({ s, v, lojas }: NaVolta, vistos: Vistos): Promise<Situacao[]> {
    const comAviso = new Set(vistos.filter((a) => a.aberto && a.unidadeId).map((a) => a.unidadeId!));
    const daVez = lojas.filter((l) => comAviso.has(l.id) || naHoraDaRegra(relogioDaLoja(l.fuso), v.agora));
    const { lidos } = await s.regras(daVez, comAviso, v);
    return this.cada('a regra nova do estado', daVez, porLoja(vistos), (loja, dela) => {
      const r = lidos.get(loja.id);
      return r ? situacoesDaRegra({ ...r, tenantId: loja.tenantId, loja, relogio: relogioDaLoja(loja.fuso), agora: v.agora, vistos: dela }) : null;
    });
  }

  /** O cadastro é da empresa inteira; a hora é a da primeira loja dela. */
  private async doCadastro({ s, v, empresas, comVarias }: NaVolta, vistos: Vistos): Promise<Situacao[]> {
    const relogio = (e: EmpresaQueAvisa) => relogioDaLoja(e.lojas[0]?.fuso ?? null);
    const comAviso = new Set(vistos.filter((a) => a.aberto).map((a) => a.tenantId));
    const daVez = empresas.filter((e) => comAviso.has(e.id) || naHoraDoCadastro(relogio(e), v.agora));
    const etiquetas = await s.etiquetas(daVez, comAviso, v);
    const pratos = await s.pratos(daVez, comAviso, v);
    return this.cada('o cadastro', daVez, porEmpresa(vistos), (e, dela) =>
      situacoesDoCadastro({
        tenantId: e.id, relogio: relogio(e), agora: v.agora, etiquetas: etiquetas.lidos.get(e.id) ?? null, variasLojas: comVarias.has(e.id), pratos: pratos.lidos.get(e.id) ?? [],
        naoLeu: { etiquetas: !etiquetas.lidos.has(e.id), pratos: !pratos.lidos.has(e.id) }, vistos: dela,
      }),
    );
  }

  // ─── O que é de todos ──────────────────────────────────────────────────────

  /** Um de cada vez: o que não foi lido (`null`), ou não deu certo, fica com os avisos como estavam. */
  private async cada<I extends { id: string }>(
    oQue: string, itens: readonly I[], vistos: ReadonlyMap<string, VistoDaEmpresa[]>, montar: (item: I, dele: Vistos) => Situacao[] | null | Promise<Situacao[] | null>,
  ): Promise<Situacao[]> {
    const fora: Situacao[] = [];
    for (const item of itens) {
      const dele = vistos.get(item.id) ?? [];
      try {
        fora.push(...((await montar(item, dele)) ?? osAbertos(dele)));
      } catch (e) {
        this.logger.error(`avisos da cozinha: ${oQue} (${item.id}) — o aviso não foi montado: ${codigoDoErro(e)}`, pilhaSemOsDados(e));
        fora.push(...osAbertos(dele));
      }
    }
    return fora;
  }

  private naoLi(oQue: string, e: unknown): void {
    this.logger.warn(`avisos da cozinha: ${oQue} — não li nesta volta: ${codigoDoErro(e)}`);
  }

  private async vistos(empresas: readonly string[] | undefined, agora: number): Promise<VistoDaEmpresa[]> {
    if (empresas && !empresas.length) return [];
    return linhas(
      await this.db.execute(sql`
        select tenant_id::text as "tenantId", unidade_id::text as "unidadeId", tipo, chave, situacao = 'aberto' as aberto, titulo, case when situacao = 'aberto' then detalhe end as detalhe,
               coalesce(dados, '{}'::jsonb) as dados, to_char(aberto_em at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as "abertoEm"
          from mister_aviso
         where tipo in (${sql.join(AVISOS_DA_COZINHA.map((t) => sql`${t}`), sql`, `)})
           and (situacao = 'aberto'
                or (aberto_em > ${instante(agora - DIAS_LEMBRADOS * DIA_MS)} and (tipo <> 'cozinha_medida' or aberto_em > ${instante(agora - DIAS_DAS_MEDIDAS * DIA_MS)})))
           ${empresas ? sql`and tenant_id = any(${`{${empresas.join(',')}}`}::uuid[])` : sql``}`),
    ).map((a) => ({ ...a, unidadeId: a.unidadeId ?? null, detalhe: a.detalhe ?? null, dados: a.dados ?? {} }) as VistoDaEmpresa);
  }
}

function porChave(vistos: Vistos, chave: (a: VistoDaEmpresa) => string | null): Map<string, VistoDaEmpresa[]> {
  const mapa = new Map<string, VistoDaEmpresa[]>();
  for (const a of vistos) {
    const k = chave(a);
    if (!k) continue;
    const dela = mapa.get(k);
    if (dela) dela.push(a);
    else mapa.set(k, [a]);
  }
  return mapa;
}
const porLoja = (vistos: Vistos): Map<string, VistoDaEmpresa[]> => porChave(vistos, (a) => a.unidadeId);
const porEmpresa = (vistos: Vistos): Map<string, VistoDaEmpresa[]> => porChave(vistos, (a) => a.tenantId);
