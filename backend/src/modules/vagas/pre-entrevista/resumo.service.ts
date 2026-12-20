/* eslint-disable @typescript-eslint/no-explicit-any */
import { Inject, Injectable, Logger } from '@nestjs/common';
import { Interval } from '@nestjs/schedule';
import { sql } from 'drizzle-orm';
import { DRIZZLE, DrizzleDB } from '../../../db/drizzle.module';
import { ehServidorLocal } from '../../../common/modo';
import { AVISO_DO_TEXTO_DE_FORA, comoDado, semMarcas, tirarMarcas } from '../../../common/texto-de-fora';
import { IaEmpresaService } from '../../ia/ia-empresa.service';
import { modeloDoAtendente } from '../../atendente/atendente.regras';
import { paginaDaLinha } from '../vagas';
import { primeiroNome } from './perguntas';

const linhas = (r: any): any[] => r?.rows ?? r ?? [];

/** Quantas fichas por rodada (uma por vez — V129: o teto do dia da empresa é conferido pelo serviço da IA antes de cada uma). */
export const FICHAS_POR_RODADA = 5;
/** A ficha cujo resumo falhou espera isto antes de tentar de novo (a marca fica no `where` — V84). */
export const MINUTOS_ENTRE_TENTATIVAS = 30;
/** Só as fichas concluídas nestes dias entram (a que falha sempre — sem chave de IA — para de tentar sozinha). */
export const DIAS_PARA_RESUMIR = 7;
/** O prazo total de cada resumo (V106). */
export const PRAZO_DO_RESUMO_MS = 20_000;
/**
 * O teto do resumo (ERR-593): o raciocínio do modelo 5.5 conta no `max_tokens` — com 300 o resumo sairia cortado. 1.500 com o
 * esforço baixo (2 a 4 frases); só se paga o que sai. A resposta cortada pelo teto não grava (fica para a próxima tentativa).
 */
export const SAIDA_DO_RESUMO_DA_PRE = { maxTokens: 1_500, esforco: 'low' } as const;

/** A instrução do resumo: só o que a pessoa respondeu, nunca dado sensível (o protótipo, "Resumo IA"). */
export const INSTRUCAO_DO_RESUMO = [
  'Você resume, para a gerente de uma loja de alimentação, as respostas de um candidato numa pré-entrevista de emprego.',
  'Escreva em português do Brasil, em 2 a 4 frases curtas, na terceira pessoa, usando só o primeiro nome do candidato.',
  'Use SÓ o que está nas respostas: não invente, não avalie, não recomende contratar ou não, não dê nota.',
  'NUNCA registre dado sensível, mesmo que apareça nas respostas: saúde, doença, deficiência, gravidez, filhos, religião, origem, raça, cor, sexo, estado civil, opinião política, sindicato, antecedentes ou número de documento.',
  'Na adaptação para a entrevista, diga só que a pessoa pediu uma adaptação e que está na ficha — sem o motivo.',
  AVISO_DO_TEXTO_DE_FORA,
].join(' ');

const TEXTO_DO_VALOR: Record<string, Record<string, string>> = {
  tipo_vaga: { horista: 'o intermitente', fixa: 'só vaga fixa (CLT)', tanto: 'o intermitente ou a vaga fixa' },
  turno: { dia: 'de dia', noite: 'à noite', tanto: 'de dia ou à noite' },
  experiencia: { sim: 'já trabalhou na função', primeiro: 'ainda não trabalhou na função', outra: 'trabalhou em outra função' },
  tempo_ate_loja: { ate_15: 'até 15 minutos', '15_30': 'de 15 a 30 minutos', '30_60': 'de 30 minutos a 1 hora', mais_60: 'mais de 1 hora' },
  volta_noite: { tem: 'tem condução na volta', nao_tem: 'não tem condução na volta', nao_sei: 'não sabe se tem condução na volta' },
  ctps_digital: { tem: 'tem', nao_tem: 'não tem', nao_sei: 'não sabe se tem' },
};

/** As respostas da ficha em texto, para a IA — sem telefone, sem bairro, sem protocolo (só o que ajuda a decidir a vaga). */
export function respostasParaOResumo(c: any, nomesDasFuncoes: Record<string, string> = {}): string {
  const v = (campo: string) => TEXTO_DO_VALOR[campo]?.[String(c[campo] ?? '')] ?? null;
  const pre = c.pre_respostas && typeof c.pre_respostas === 'object' ? c.pre_respostas : {};
  const funcoes = (c.funcoes ?? []).map((f: string) => nomesDasFuncoes[f] ?? f).join(', ');
  const linhasDoTexto = [
    `Primeiro nome: ${semMarcas(primeiroNome(c.nome), 40) || '(não disse)'}`,
    funcoes ? `Função: ${funcoes}` : null,
    v('experiencia') ? `Experiência: ${v('experiencia')}` : null,
    pre.experiencia ? `O que contou da experiência: ${comoDado('candidato', pre.experiencia, 600)}` : null,
    (c.dias ?? []).length ? `Dias: ${(c.dias ?? []).join(', ')}` : pre.dias ? `Dias: ${comoDado('candidato', pre.dias, 200)}` : null,
    v('turno') ? `Turno: ${v('turno')}` : null,
    c.maior_de_18 === true ? '18 anos ou mais: sim' : c.maior_de_18 === false ? '18 anos ou mais: não' : null,
    v('tipo_vaga') ? `Tipo de vaga: ${v('tipo_vaga')}` : null,
    v('tempo_ate_loja') ? `Tempo até a loja: ${v('tempo_ate_loja')}` : null,
    c.conducoes === 0 ? 'Conduções: vai a pé ou de bicicleta' : c.conducoes ? `Conduções: ${c.conducoes === 1 ? '1' : '2 ou mais'}` : null,
    pre.gasto ? `Gasto por dia com a condução: ${comoDado('candidato', pre.gasto, 100)}` : null,
    v('volta_noite') ? `Volta do turno: ${v('volta_noite')}` : null,
    v('ctps_digital') ? `Carteira de Trabalho Digital: ${v('ctps_digital')}` : null,
    c.conta_banco === true ? 'Conta em banco no nome: tem' : c.conta_banco === false ? 'Conta em banco no nome: não tem' : null,
    c.adaptacao ? 'Adaptação para a entrevista: pediu (o motivo está na ficha)' : null,
  ];
  return linhasDoTexto.filter(Boolean).join('\n');
}

/**
 * O RESUMO DA PRÉ-ENTREVISTA PELA IA (frente 1 da contratação, mig 580; o protótipo, "Resumo IA: menos de R$ 0,01 por
 * ficha"). Só nas lojas que ligaram em Pessoas › Contratação › Ajustes (`contratacao_ajuste.resumo_ia`, nasce desligado —
 * regra do dono: custo mínimo). Uma ficha por vez, poucas por rodada, só com as respostas (nunca o telefone). A falha marca
 * a tentativa em `pre_resumo_em` (sem resumo) e a ficha volta depois de 30 minutos, até 7 dias depois de concluída.
 */
@Injectable()
export class PreEntrevistaResumoService {
  private readonly log = new Logger('PreEntrevistaResumo');
  private rodando = false;

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly ia: IaEmpresaService,
  ) {}

  // ONDE RODA: só na nuvem — as fichas e o ajuste são tabelas só da nuvem (mig 389/580); no servidor da loja o corpo sai.
  @Interval(60_000)
  async rotina(): Promise<void> {
    if (ehServidorLocal() || this.rodando) return;
    this.rodando = true;
    try {
      await this.rodada();
    } catch (e: any) {
      if (e?.code !== '42P01') this.log.warn(`o resumo das pré-entrevistas não rodou — ${String(e?.message ?? e).slice(0, 200)}`);
    } finally {
      this.rodando = false;
    }
  }

  /** Uma rodada: as fichas da vez, uma por vez. `soDaEmpresa` só nos testes (V32). Devolve quantas ganharam o resumo. */
  async rodada(opcoes: { soDaEmpresa?: string; limite?: number } = {}): Promise<number> {
    const limite = Math.max(1, Math.min(opcoes.limite ?? FICHAS_POR_RODADA, 20));
    const fichas = linhas(
      await this.db.execute(sql`
        select c.*, c.id::text as id_texto, c.pre_resumo_em::text as resumo_em_texto, c.pre_concluida_em::text as concluida_texto
          from candidato c
          join contratacao_ajuste a on a.tenant_id = c.tenant_id and a.unidade_id = c.unidade_id and a.resumo_ia = true
          join empresa emp on emp.id = c.tenant_id and emp.deleted_at is null
         where c.pre_concluida_em is not null
           and c.pre_concluida_em > now() - make_interval(days => ${DIAS_PARA_RESUMIR}::int)
           and c.pre_resumo is null
           and (c.pre_resumo_em is null or c.pre_resumo_em < now() - make_interval(mins => ${MINUTOS_ENTRE_TENTATIVAS}::int))
           ${opcoes.soDaEmpresa ? sql`and c.tenant_id = ${opcoes.soDaEmpresa}` : sql``}
         order by c.pre_resumo_em nulls first, c.pre_concluida_em
         limit ${limite}`),
    );
    let feitos = 0;
    for (const c of fichas) if (await this.resumir(c)) feitos++;
    return feitos;
  }

  private async resumir(c: any): Promise<boolean> {
    // A vez desta ficha: marca a tentativa antes de chamar a IA (outra réplica não pega a mesma — gravação condicional).
    const vez = linhas(
      await this.db.execute(sql`
        update candidato set pre_resumo_em = clock_timestamp()
         where id = ${c.id_texto} and tenant_id = ${c.tenant_id} and pre_resumo is null
           and pre_resumo_em is not distinct from ${c.resumo_em_texto ?? null}::timestamptz
        returning id`),
    );
    if (!vez.length) return false;
    try {
      const [pg] = linhas(await this.db.execute(sql`select * from vaga_pagina where tenant_id = ${c.tenant_id} and unidade_id = ${c.unidade_id}`));
      const nomes: Record<string, string> = {};
      for (const f of paginaDaLinha(pg).funcoes) nomes[f.codigo] = f.nome;
      const r = await this.ia.pedir(String(c.tenant_id), {
        recurso: 'pre_entrevista_resumo',
        modelo: modeloDoAtendente(),
        ...SAIDA_DO_RESUMO_DA_PRE,
        prazoMs: PRAZO_DO_RESUMO_MS,
        system: INSTRUCAO_DO_RESUMO,
        messages: [{ role: 'user', content: `As respostas do candidato:\n${respostasParaOResumo(c, nomes)}` }],
      });
      if (r?.parou === 'max_tokens') {
        this.log.warn(`resumo da pré-entrevista cortado pelo teto (empresa ${String(c.tenant_id).slice(0, 8)}, ERR-593) — tenta de novo depois.`);
        return false;
      }
      const resumo = tirarMarcas(String(r?.texto ?? '')).trim().slice(0, 1200);
      if (!resumo) return false;
      // Só grava se a ficha ainda está como estava (concluída e sem resumo): a pré-entrevista refeita no meio não ganha o
      // resumo da antiga.
      const ok = linhas(
        await this.db.execute(sql`
          update candidato set pre_resumo = ${resumo}, pre_resumo_em = clock_timestamp()
           where id = ${c.id_texto} and tenant_id = ${c.tenant_id} and pre_resumo is null
             and pre_concluida_em = ${c.concluida_texto}::timestamptz
          returning id`),
      );
      return ok.length > 0;
    } catch (e: any) {
      this.log.warn(`resumo da pré-entrevista não saiu (empresa ${String(c.tenant_id).slice(0, 8)}): ${String(e?.motivo ?? e?.message ?? e).slice(0, 160)}`);
      return false;
    }
  }
}
