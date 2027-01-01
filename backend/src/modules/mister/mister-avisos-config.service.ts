import { BadRequestException, Inject, Injectable, Optional } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { AuthUser } from '../../auth/auth-user';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { contasConferidasLigada } from '../../common/contas-conferidas';
import { notasSefazDisponivel } from '../notas-compra/notas-compra.regras';
import { ehAvisoDeNotaDeCompra } from './mister-avisos-notas-compra';
import { avisoDasComprasLigado, ehAvisoDasCompras } from './mister-avisos-compras';
import { conferenciaFiscalDisponivel } from '../fiscal-conferencia/fiscal-conferencia.comum';
import { ehAvisoDoFiscal } from './mister-avisos-fiscal';
import { leitorLigado } from '../vencimentos/leitor/leitor.regras';
import { fiscalizacaoLigada } from '../../common/fiscalizacao-ligada';
import { ehAvisoDaFiscalizacao } from './mister-avisos-fiscalizacao';
import { agendaObrigacoesLigada } from '../../common/agenda-obrigacoes';
import { ehAvisoDaAgenda } from './mister-avisos-agenda';
import { caixa90DiasLigado } from '../../common/caixa-90-dias';
import { contratosDaLojaLigado } from '../../common/contratos-da-loja';
import { ehAvisoDoCaixa } from './mister-avisos-caixa';
import { ehAvisoDoContrato } from './mister-avisos-contratos';
import { avisoDoSalaoLigado, ehAvisoDoSalao } from './mister-avisos-salao';
import { sugestoesDeForaLigadas } from '../../common/sugestoes-de-fora';
import { sistemasLigados } from './de-fora/banco';
import { doTipo, ehAvisoDeFora, tipoDoAviso } from './de-fora/catalogo';
import { avisoDaPecaLigado, ehAvisoDaPeca } from './pecas/pecas';
import { campanhasComTeto } from '../../common/campanhas-com-teto';
import { ehAvisoDasCampanhas } from './mister-avisos-campanhas';
import { misterAutorizacoesLigado } from '../../common/mister-autorizacoes';
import { ehAvisoDasAutorizacoes } from './autorizacoes/aviso';
import { vagasEmOrdem } from '../../common/vagas-em-ordem';
import { ehAvisoDasVagas } from './mister-avisos-vagas';
import { ehAvisoDoLeitor } from './mister-avisos-leitor';
import { conciliacaoDisponivel } from '../conciliacao/conciliacao.regras';
import { ehAvisoDaConciliacao } from './mister-avisos-recebiveis';
import { governoDisponivel } from '../governo/governo.comum';
import { comACaixaDoTrabalho, ehAvisoDoGoverno } from './mister-avisos-governo';
import { saudeESegurancaDisponivel } from '../saude-trabalho/saude-trabalho.comum';
import { ehAvisoDaSaude } from './mister-avisos-saude';
import { segurancaDosAlimentosDisponivel } from '../../common/seguranca-dos-alimentos';
import { ehAvisoDaCozinha } from './mister-avisos-cozinha';
import { prazosDasPessoasDisponivel } from '../prazos-pessoas/prazos-pessoas.comum';
import { ehAvisoDosPrazos } from './mister-avisos-prazos';
import { pacoteDisponivel } from '../pacote-contador/pacote.comum';
import { ehAvisoDoPacote } from './mister-avisos-pacote';
import { lucroDoPratoLigado } from '../../common/lucro-do-prato';
import { ehAvisoDasTaxas } from './mister-avisos-taxas';
import { lojasNosAplicativosLigado } from '../../common/lojas-nos-aplicativos';
import { ehAvisoDosAplicativos } from './mister-avisos-aplicativos';
import { avaliacoesComResposta } from '../../common/avaliacoes-com-resposta';
import { ehAvisoDaReputacao } from './mister-avisos-reputacao';
import { ehAvisoObrigatorio } from './mister-travas';
import { Destino, NOME_DO_DESTINO, RegraDoAviso, TIPOS_DE_AVISO, TipoDeAviso, conferirRegras, destinosAceitos, ehTipoDeAviso, regraQueVale, tiposNaTela } from './mister-avisos.regras';

/* eslint-disable @typescript-eslint/no-explicit-any */

// PARA ONDE VAI CADA AVISO (mig 419): a escolha da empresa, tipo por tipo. Sem escolha, vale o padrão aprovado pelo dono em
// 14/11/2026 (`mister-avisos.regras.ts`). Só o presidente muda (o controlador); a tela manda só os tipos que mudaram e cada
// um vai inteiro. Só na nuvem: no servidor da loja a tabela não existe.

const linhas = (r: any) => (r?.rows ?? r ?? []) as any[];
const semTabela = (e: any) => e?.code === '42P01' || e?.code === '42703';

export interface AvisoNaTela {
  tipo: TipoDeAviso;
  grupo: string;
  titulo: string;
  descricao: string;
  jaFunciona: boolean;
  /** Para onde este aviso pode ir: a tela oferece só estes (o servidor recusa os outros). */
  destinosAceitos: Destino[];
  regra: RegraDoAviso;
  /** A empresa ainda não mudou este aviso: vale o padrão. */
  padrao: boolean;
  /** Não desliga, e os destinos do padrão não saem (a tela mostra o cadeado no lugar da chave). */
  obrigatorio: boolean;
}

@Injectable()
export class MisterAvisosConfigService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    @Optional() private readonly auditoria?: AuditoriaService,
  ) {}

  /** As regras salvas da empresa (tipo → regra), sem o padrão. Banco sem a 419 = nada salvo. */
  async salvas(tenantId: string): Promise<Map<TipoDeAviso, Partial<RegraDoAviso>>> {
    try {
      const lidas = linhas(
        await this.db.execute(sql`
          select tipo, ligado, destinos, escala_min as "escalaMin", escala_para as "escalaPara", parametro, valores::float8[] as valores
            from mister_aviso_regra where tenant_id = ${tenantId}::uuid`),
      );
      const m = new Map<TipoDeAviso, Partial<RegraDoAviso>>();
      for (const l of lidas)
        if (ehTipoDeAviso(l.tipo))
          m.set(l.tipo, {
            ligado: l.ligado,
            destinos: l.destinos ?? [],
            escalaMin: l.escalaMin ?? null,
            escalaPara: l.escalaPara ?? [],
            parametro: l.parametro ?? null,
            // Os valores do alerta de gasto (mig 446); nos outros tipos, nada.
            ...(l.valores ? { valores: l.valores.map(Number) } : {}),
          });
      return m;
    } catch (e: any) {
      if (semTabela(e)) return new Map();
      throw e;
    }
  }

  /** As regras que valem para várias empresas de uma vez (a rotina dos avisos): empresa → tipo → regra. */
  async regrasDe(tenantIds: string[]): Promise<Map<string, Map<TipoDeAviso, RegraDoAviso>>> {
    const fora = new Map<string, Map<TipoDeAviso, RegraDoAviso>>();
    if (!tenantIds.length) return fora;
    let lidas: any[] = [];
    try {
      lidas = linhas(
        await this.db.execute(sql`
          select tenant_id::text as "tenantId", tipo, ligado, destinos, escala_min as "escalaMin", escala_para as "escalaPara", parametro,
                 valores::float8[] as valores
            from mister_aviso_regra
           where tenant_id in (${sql.join(
             tenantIds.map((t) => sql`${t}::uuid`),
             sql`, `,
           )})`),
      );
    } catch (e: any) {
      if (!semTabela(e)) throw e;
    }
    for (const t of tenantIds) {
      const m = new Map<TipoDeAviso, RegraDoAviso>();
      for (const tipo of TIPOS_DE_AVISO) {
        const l = lidas.find((x) => x.tenantId === t && x.tipo === tipo.tipo);
        m.set(
          tipo.tipo,
          regraQueVale(
            tipo.tipo,
            l ? { ligado: l.ligado, destinos: l.destinos, escalaMin: l.escalaMin, escalaPara: l.escalaPara, parametro: l.parametro, ...(l.valores ? { valores: l.valores.map(Number) } : {}) } : null,
          ),
        );
      }
      fora.set(t, m);
    }
    return fora;
  }

  /** O que a tela "Avisos e relatórios" mostra. */
  async daTela(tenantId: string): Promise<{ avisos: AvisoNaTela[]; destinos: { id: string; nome: string }[] }> {
    const salvas = await this.salvas(tenantId);
    const deFora = sugestoesDeForaLigadas() ? await sistemasLigados(this.db, tenantId) : null;
    return {
      destinos: Object.entries(NOME_DO_DESTINO).map(([id, nome]) => ({ id, nome })),
      // Os avisos das notas de compra (N3), do fiscal do restaurante (FR4), das contas a pagar (C3), do leitor de documentos (LD3), da
      // conciliação (CN5), da agenda de obrigações (O3) e de quando o fiscal chega (QF1) só aparecem com a chave de cada um ligada (`NOTAS_SEFAZ`,
      // `FISCAL_CONFERENCIA`, `CONTAS_CONFERIDAS`, `LEITOR_DE_PAPEIS`, `CONCILIACAO`, `AGENDA_OBRIGACOES` e `FISCALIZACAO`).
      avisos: tiposNaTela(contasConferidasLigada()).filter(
        (t) =>
          (!ehAvisoDeNotaDeCompra(t.tipo) || notasSefazDisponivel()) &&
          // Compras e fornecedores (F5) e o prato que ficou mais caro (LP-7): cada um com a chave dele, `COMPRAS_PRONTAS` e `LUCRO_DO_PRATO`.
          (!ehAvisoDasCompras(t.tipo) || avisoDasComprasLigado(t.tipo)) &&
          (!ehAvisoDoFiscal(t.tipo) || conferenciaFiscalDisponivel()) &&
          (!ehAvisoDoLeitor(t.tipo) || leitorLigado()) &&
          (!ehAvisoDaFiscalizacao(t.tipo) || fiscalizacaoLigada()) &&
          (!ehAvisoDaConciliacao(t.tipo) || conciliacaoDisponivel()) &&
          (!ehAvisoDaAgenda(t.tipo) || agendaObrigacoesLigada()) &&
          // Caixa dos próximos dias (CX2): só com `CAIXA_90_DIAS` ligada.
          (!ehAvisoDoCaixa(t.tipo) || caixa90DiasLigado()) &&
          // Contratos da loja (CX5): só com `CONTRATOS_DA_LOJA` ligada.
          (!ehAvisoDoContrato(t.tipo) || contratosDaLojaLigado()) &&
          // Regras do salão e treino da equipe (ST5): cada um com a chave da área dele.
          (!ehAvisoDoSalao(t.tipo) || avisoDoSalaoLigado(t.tipo)) &&
          // As peças da pasta `pecas`: cada aviso com a chave da peça dele.
          (!ehAvisoDaPeca(t.tipo) || avisoDaPecaLigado(t.tipo)) &&
          // O que os outros sistemas avisam: só o de um sistema ligado nesta empresa com a permissão.
          (!ehAvisoDeFora(t.tipo) || !!deFora?.has(doTipo(tipoDoAviso(t.tipo)).sistema)) &&
          // Campanhas com teto (CV1): só com `CAMPANHAS_COM_TETO` ligada.
          (!ehAvisoDasCampanhas(t.tipo) || campanhasComTeto()) &&
          // O que o Mister pode fazer sem perguntar (AG12): só com `MISTER_AUTORIZACOES` ligada.
          (!ehAvisoDasAutorizacoes(t.tipo) || misterAutorizacoesLigado()) &&
          // Vagas em ordem (CV5): só com `VAGAS_EM_ORDEM` ligada.
          (!ehAvisoDasVagas(t.tipo) || vagasEmOrdem()) &&
          // Certidões e caixas do governo (G3): só com `CERTIDOES_E_CAIXAS` ligada.
          (!ehAvisoDoGoverno(t.tipo) || governoDisponivel()) &&
          // Saúde e segurança (SS1): só com `SAUDE_E_SEGURANCA` ligada.
          (!ehAvisoDaSaude(t.tipo) || saudeESegurancaDisponivel()) &&
          // Segurança dos alimentos (S5): só com `SEGURANCA_DOS_ALIMENTOS` ligada.
          (!ehAvisoDaCozinha(t.tipo) || segurancaDosAlimentosDisponivel()) &&
          // Prazos das pessoas e gorjeta (D5): só com `PRAZOS_DAS_PESSOAS` ligada.
          (!ehAvisoDosPrazos(t.tipo) || prazosDasPessoasDisponivel()) &&
          // Pacote do contador (P5): só com `PACOTE_DO_CONTADOR` ligada.
          (!ehAvisoDoPacote(t.tipo) || pacoteDisponivel()) &&
          // As taxas, o vale e as contas de consumo (LP5): só com `LUCRO_DO_PRATO` ligada.
          (!ehAvisoDasTaxas(t.tipo) || lucroDoPratoLigado()) &&
          // Lojas nos aplicativos (AP5): só com `LOJAS_NOS_APLICATIVOS` ligada.
          (!ehAvisoDosAplicativos(t.tipo) || lojasNosAplicativosLigado()) &&
          // Avaliações e quem teve problema (RC5): só com `AVALIACOES_COM_RESPOSTA` ligada.
          (!ehAvisoDaReputacao(t.tipo) || avaliacoesComResposta()),
      ).map((t) => ({
        tipo: t.tipo,
        grupo: t.grupo,
        titulo: t.titulo,
        descricao: comACaixaDoTrabalho(t, governoDisponivel()).descricao,
        jaFunciona: t.jaFunciona,
        destinosAceitos: destinosAceitos(t.tipo),
        regra: regraQueVale(t.tipo, salvas.get(t.tipo)),
        padrao: !salvas.has(t.tipo),
        obrigatorio: ehAvisoObrigatorio(t.tipo),
      })),
    };
  }

  /** Salva os tipos que mudaram (todos ou nenhum: uma gravação só) e audita o que mudou. */
  async salvar(user: AuthUser, dto: unknown) {
    const r = conferirRegras(dto);
    if ('erro' in r) throw new BadRequestException(r.erro);
    const antes = await this.salvas(user.tenantId);
    await this.db.execute(sql`
      insert into mister_aviso_regra (tenant_id, tipo, ligado, destinos, escala_min, escala_para, parametro, valores, alterado_por, atualizado_em)
      select ${user.tenantId}::uuid, x.tipo, x.ligado, x.destinos, x."escalaMin", x."escalaPara", x.parametro, x.valores, ${user.colaboradorId}::uuid, now()
        from jsonb_to_recordset(${JSON.stringify(r.map((x) => ({ tipo: x.tipo, ...x.regra })))}::jsonb)
             as x(tipo text, ligado boolean, destinos text[], "escalaMin" integer, "escalaPara" text[], parametro integer, valores numeric[])
      on conflict (tenant_id, tipo) do update
         set ligado = excluded.ligado, destinos = excluded.destinos, escala_min = excluded.escala_min, escala_para = excluded.escala_para,
             parametro = excluded.parametro, valores = excluded.valores, alterado_por = excluded.alterado_por, atualizado_em = now()`);
    await this.auditoria?.registrar({
      tenantId: user.tenantId,
      atorId: user.colaboradorId,
      atorPerfil: user.categoria,
      tipo: 'config',
      acao: 'mister_avisos_alterados',
      entidadeTipo: 'mister_aviso_regra',
      entidadeId: user.tenantId,
      detalhe: { mudou: r.map((x) => ({ tipo: x.tipo, antes: regraQueVale(x.tipo, antes.get(x.tipo)), depois: x.regra })) },
    });
    return this.daTela(user.tenantId);
  }
}
