import { Inject, Injectable } from '@nestjs/common';
import { sql, type SQL } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { fusoValido } from '../../common/dia-util';
import { transacaoComDepois, type Depois } from '../../common/transacao-com-depois';
import { DRIZZLE, type DrizzleDB } from '../../db/drizzle.module';
import { AuditoriaService, SO_O_PRESIDENTE_LE } from '../auditoria/auditoria.service';
import { lerPelaPorta } from '../convocacao/dto/oferta.dto';
import { somarMeses } from '../vencimento-regras/vencimento-regras';
import type { ArquivoEnviado } from '../vencimentos/vencimentos.service';
import { arquivoConferido, VencimentosService } from '../vencimentos/vencimentos.service';
import { contaDoReajuste } from './contas-do-contrato';
import { lojasDaPessoa, type LojaDoContrato } from './contratos.banco';
import {
  type AcaoDoContrato, anotar, type Autor, conflito, cortar, type DetalheDaHistoria, type Executor, exigirDaLoja, exigirLigada, exigirPresidente, linhas, naoAchei, nomeDoAutor, pegarAVez,
  recusar, repetiuChave, TEXTOS, UUID,
} from './contratos.comum';
import { gerenteVeOContrato, type TipoDeContrato } from './contratos.regras';
import { ContratosDaLojaService } from './contratos.service';
import { mesNaFrase } from './contratos.textos';
import type { Contrato, DadosDoContrato } from './data-que-vale';
import {
  type CampoDosDados, CertificadoDto, ComVersao, ConferirDto, DataDto, type DadosDto, DOS_DADOS, ExclusividadeDto, GuardarDto, LembreteDto, MudarDto, PapelDto, QuedaDto, ReajusteDto,
} from './dto/contratos-da-loja.dto';

const TETO_DE_CONTRATOS = 200;
const QUEDAS_POR_MES = 60;
/** Os números que nascem na tela, e que por isso podem já ser de outra linha. */
const DOS_NUMEROS = ['contrato_loja_pkey', 'contrato_loja_reajuste_pkey', 'contrato_loja_queda_pkey'];

export interface Gravado {
  ok: true;
  id: string;
  versao: number;
  /** O mesmo pedido outra vez: nada foi feito de novo. */
  repetido?: true;
}
type Apaga<T> = { [K in keyof T]?: T[K] | null };
/** O que uma gravação muda no contrato. O que não veio fica como está. */
interface Muda {
  colunas?: Apaga<{ nome: string; comQuem: string; fornecedorId: string; valorCentavos: number; diaDoMes: number; comecaEm: string; acabaEm: string; papelFim: string; certificadoAte: string; papelId: string }>;
  /** A pessoa conferiu a data do fim agora. */
  conferiu?: boolean;
  encerrou?: boolean;
  /** Nulo apaga. */
  dados?: Apaga<DadosDoContrato>;
  acao: AcaoDoContrato;
  detalhe?: DetalheDaHistoria;
}
interface Passo {
  /** A versão que a tela mostrou. Sem ela, a gravação não depende do que está na tela (a queda da internet). */
  versao?: number;
  /** Vale para o contrato que já acabou para a loja. */
  noEncerrado?: boolean;
  /** Este pedido já foi feito? Com a mesma chave e outros dados, recusa aqui dentro. */
  jaFoi?: (tx: Executor, c: Contrato) => Promise<boolean>;
  /** Com a versão seguinte à da tela: o contrato já está como a pessoa pediu? */
  jaEsta?: (c: Contrato) => boolean;
  /** Confere e diz o que muda. Nulo: não há o que mudar. */
  fazer: (tx: Executor, c: Contrato) => Promise<Muda | null> | Muda | null;
}
interface Como {
  /** Quem faz: só o presidente, ou quem vê o contrato (o gerente, a internet e o emprestado da loja dele). */
  quem?: 'loja';
  /** Quem grava numa tabela que aponta para o contrato precisa da linha dele antes. */
  linhaAntes?: boolean;
}

const COLUNAS = {
  nome: ['nome', 'text'], comQuem: ['com_quem', 'text'], fornecedorId: ['fornecedor_id', 'uuid'], valorCentavos: ['valor_centavos', 'bigint'], diaDoMes: ['dia_do_mes', 'smallint'],
  comecaEm: ['comeca_em', 'date'], acabaEm: ['acaba_em', 'date'], papelFim: ['papel_fim', 'date'], certificadoAte: ['certificado_ate', 'date'], papelId: ['papel_id', 'uuid'],
} as const satisfies Record<keyof NonNullable<Muda['colunas']>, readonly [string, string]>;

export const autorDe = (u: AuthUser, origem?: 'mister'): Autor => ({ tenantId: u.tenantId, colaboradorId: u.colaboradorId, categoria: u.categoria, nome: u.nome ?? null, ...(origem ? { origem } : {}) });
const igual = (a: unknown, b: unknown): boolean => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/**
 * O QUE A PESSOA DIZ de um contrato: guardar, conferir a data com o papel, corrigir, conferir o boleto do reajuste, anotar a queda da internet e dizer
 * que acabou. Toda gravação na mesma ordem: a chave e o perfil; o corpo pela porta; a vez do contrato; já foi feito? (V149); a versão que a pessoa
 * viu (409 com a de agora); dá para fazer?; e só então grava, com a história na mesma transação e a auditoria depois dela.
 *
 * NADA daqui assina, renova, contrata, cancela ou paga: só muda o que o Regem sabe do contrato. O contrato que só existe em Vencimentos ganha a
 * linha dele na primeira gravação, com o id do papel.
 */
@Injectable()
export class ContratosGravacaoService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly leitura: ContratosDaLojaService,
    private readonly vencimentos: VencimentosService,
    private readonly auditoria: AuditoriaService,
  ) {}

  // ─── Guardar e mudar ───────────────────────────────────────────────────────────────────

  async guardar(user: AuthUser, unidade: string | null, corpo: unknown): Promise<Gravado> {
    exigirLigada();
    exigirPresidente(user);
    const d = lerPelaPorta(GuardarDto, corpo);
    const id = d.id.toLowerCase();
    const nome = cortar(d.nome, 80);
    if (!nome) recusar(TEXTOS.semNome, 'CORPO_INVALIDO');
    const ramo = d.tipo === 'servico' ? d.ramo! : null;
    if (d.tipo !== 'servico' && d.ramo) recusar('ramo: só o serviço tem ramo.', 'CORPO_INVALIDO');
    const { colunas, dados } = this.doCorpo(d, d.tipo);
    if (d.comecaEm && d.acabaEm && d.comecaEm > d.acabaEm) recusar(TEXTOS.comecoDepois, 'COMECO_DEPOIS');
    const autor = autorDe(user);
    return this.naVez(id, user.tenantId, async (tx, depois) => {
      const [ja] = linhas(
        await tx.execute(sql`
          select tipo, ramo, nome, unidade_id::text as loja, valor_centavos as valor, acaba_em::text as fim, versao from contrato_loja where id = ${id}::uuid and tenant_id = ${user.tenantId}::uuid`),
      );
      if (ja) {
        const mesmo = ja.tipo === d.tipo && (ja.ramo ?? null) === ramo && (ja.loja ?? null) === (d.lojaId?.toLowerCase() ?? null);
        // Depois da primeira mudança, o que está guardado já não é o que a tela mandou: a chave e o que o contrato é bastam.
        const igualAoPrimeiro = ja.nome === nome && (ja.fim ?? null) === (d.acabaEm ?? null) && (ja.valor === null ? null : Number(ja.valor)) === (d.valorCentavos ?? null);
        if (!mesmo || (Number(ja.versao) === 1 && !igualAoPrimeiro)) throw conflito(TEXTOS.outraCoisa, 'CHAVE_USADA');
        return { ok: true, id, versao: Number(ja.versao), repetido: true };
      }
      const lojas = await lojasDaPessoa(tx, user, unidade);
      if (d.lojaId && !lojas.some((l) => l.id === d.lojaId!.toLowerCase())) throw naoAchei('Loja não encontrada.', 'LOJA_NAO_ENCONTRADA');
      await this.conferirFornecedor(tx, user.tenantId, colunas.fornecedorId);
      const [{ n }] = linhas(await tx.execute(sql`select count(*)::int as n from contrato_loja where tenant_id = ${user.tenantId}::uuid and encerrado_em is null`));
      if (Number(n) >= TETO_DE_CONTRATOS) throw conflito(`Já são ${TETO_DE_CONTRATOS} contratos. Encerre os que acabaram antes de guardar outro.`, 'CONTRATOS_DEMAIS');
      // A data que a pessoa escreveu é a que ela leu no papel: já vale.
      const fim = d.acabaEm ?? null;
      await tx.execute(sql`
        insert into contrato_loja (id, tenant_id, unidade_id, tipo, ramo, nome, com_quem, fornecedor_id, valor_centavos, dia_do_mes, comeca_em, acaba_em, conferido_em, conferido_por, conferido_por_nome,
                                   dados, criado_por, criado_por_nome)
        values (${id}::uuid, ${user.tenantId}::uuid, ${d.lojaId ?? null}::uuid, ${d.tipo}, ${ramo}, ${nome}, ${colunas.comQuem ?? null}, ${colunas.fornecedorId ?? null}::uuid, ${colunas.valorCentavos ?? null},
                ${colunas.diaDoMes ?? null}, ${colunas.comecaEm ?? null}::date, ${fim}::date, ${fim ? sql`clock_timestamp()` : sql`null`}, ${fim ? user.colaboradorId : null}::uuid,
                ${fim ? nomeDoAutor(autor) : sql`null`}, ${JSON.stringify(semNulos(dados))}::jsonb, ${user.colaboradorId}::uuid, ${nomeDoAutor(autor)})`);
      await anotar(tx, autor, id, 'guardou');
      depois(() => this.auditar(autor, { id, tipo: d.tipo, ramo, lojaId: d.lojaId ?? null }, 'guardou', { tipo: d.tipo }));
      return { ok: true, id, versao: 1 };
    });
  }

  mudarDados(user: AuthUser, unidade: string | null, id: string, corpo: unknown): Promise<Gravado> {
    return this.mudar(user, unidade, id, () => {
      const { versao, ...d } = lerPelaPorta(MudarDto, corpo);
      const nome = d.nome === undefined ? undefined : cortar(d.nome, 80);
      if (nome === '') recusar(TEXTOS.semNome, 'CORPO_INVALIDO');
      const doContrato = (c: Contrato): Muda => {
        const { colunas, dados } = this.doCorpo(d, c.tipo);
        return { acao: 'mudou', colunas: { ...(nome === undefined ? {} : { nome }), ...colunas }, dados };
      };
      return {
        versao,
        jaEsta: (c) => !temMudanca(c, doContrato(c)),
        fazer: async (tx, c) => {
          const m = doContrato(c);
          if (d.comecaEm && c.acabaEm && d.comecaEm > c.acabaEm) recusar(TEXTOS.comecoDepois, 'COMECO_DEPOIS');
          await this.conferirFornecedor(tx, user.tenantId, m.colunas?.fornecedorId);
          return temMudanca(c, m) ? m : null;
        },
      };
    });
  }

  // ─── O papel ───────────────────────────────────────────────────────────────────────────

  /**
   * O papel do contrato que foi guardado sem ele: a foto ou o PDF, que vai para Vencimentos (só o presidente abre), ou um papel que já está lá. O
   * aditivo e o papel renovado se guardam em Vencimentos, e o contrato os acompanha sozinho.
   */
  async ligarPapel(user: AuthUser, unidade: string | null, id: string, corpo: unknown, arquivo?: ArquivoEnviado): Promise<Gravado> {
    exigirLigada();
    exigirPresidente(user);
    const d = lerPelaPorta(PapelDto, corpo ?? {});
    const enviado = arquivo?.buffer?.length ? arquivoConferido(arquivo) : null;
    if (!enviado === !d.papelId) recusar('Mande a foto ou o PDF do contrato.', 'SEM_ARQUIVO');
    const lojas = await lojasDaPessoa(this.db, user, unidade);
    const c = await this.leitura.achar(this.db, user, lojas, id);
    if (c.papel) {
      const [mesmo] = linhas(
        await this.db.execute(sql`select id::text as id from vencimento_papel where tenant_id = ${user.tenantId}::uuid and id = ${c.papel.id}::uuid and (id = ${d.papelId ?? null}::uuid or arquivo_sha256 = ${enviado?.hash ?? null})`),
      );
      if (mesmo) return { ok: true, id: c.id, versao: c.versao, repetido: true };
      throw conflito('Este contrato já tem o papel dele. O aditivo e o contrato novo se guardam em Vencimentos, no papel.', 'JA_TEM_PAPEL');
    }
    if (c.encerradoEm) throw conflito(TEXTOS.jaEncerrado, 'JA_ENCERRADO');
    if (!enviado) return this.porPapel(user, unidade, c.id, d.papelId!.toLowerCase());
    const loja = c.lojaId ?? d.lojaId?.toLowerCase() ?? (lojas.length === 1 ? lojas[0].id : null);
    if (!loja) recusar(TEXTOS.papelSoLojaCerta, 'ESCOLHA_A_LOJA');
    // O aluguel e o seguro têm tipo próprio em Vencimentos, e ficam só para o presidente; os outros vão como "outro papel", também só para ele.
    const tipo = c.tipo === 'aluguel' || c.tipo === 'seguro' ? c.tipo : 'outro';
    const dto = { unidadeId: loja, tipo, ...(tipo === 'outro' ? { nome: c.nome, quemAbre: 'presidente' } : {}), ...(c.acabaEm && c.conferido ? { venceEm: c.acabaEm } : {}) };
    // O papel e a ligação ficam juntos, ou nenhum dos dois fica.
    const junto: { gravado?: Gravado; fila: (() => Promise<unknown>)[] } = { fila: [] };
    const papel = await this.vencimentos.guardar(user, unidade, dto, arquivo, {
      dentro: async (tx, papelId) => {
        await pegarAVez(tx, user.tenantId, c.id);
        junto.gravado = await this.aplicar(tx, (f) => void junto.fila.push(f), user, lojas, c.id, this.comOPapel(user, papelId));
      },
    });
    // O mesmo arquivo já estava em Vencimentos: não vira outro papel, e é ele que se liga.
    if (!junto.gravado) return this.porPapel(user, unidade, c.id, papel.id);
    for (const f of junto.fila) await f();
    return junto.gravado;
  }

  private porPapel(user: AuthUser, unidade: string | null, id: string, papelId: string): Promise<Gravado> {
    return this.mudar(user, unidade, id, () => this.comOPapel(user, papelId));
  }
  private comOPapel(user: AuthUser, papelId: string): Passo {
    return {
      jaFoi: async (_tx, c) => c.papel?.id === papelId,
      fazer: async (tx, c) => {
        if (c.papel) throw conflito('Este contrato já tem o papel dele. O aditivo e o contrato novo se guardam em Vencimentos, no papel.', 'JA_TEM_PAPEL');
        const [p] = linhas(
          await tx.execute(sql`
            select p.tipo, p.unidade_id::text as loja, p.vence_em::text as vence from vencimento_papel p
             where p.id = ${papelId}::uuid and p.tenant_id = ${user.tenantId}::uuid and p.situacao = 'guardado' and p.apagado_em is null and p.substituido_em is null for share`),
        );
        if (!p || (c.lojaId && p.loja !== c.lojaId)) throw naoAchei('Este papel não está mais em Vencimentos.', 'PAPEL_NAO_ENCONTRADO');
        // O papel de sócio e o de saúde não são contrato de ninguém: ligados aqui, poderiam ir na pasta do advogado.
        if (['aluguel', 'seguro'].includes(c.tipo) ? p.tipo !== c.tipo : ['aluguel', 'seguro', 'socio', 'saude'].includes(p.tipo)) throw conflito(TEXTOS.naoCabe, 'NAO_CABE');
        // A data que a pessoa já tinha escrito continua valendo, enquanto o papel não disser outra.
        return { acao: 'guardou', detalhe: { papel: true }, colunas: { papelId, papelFim: c.conferido && p.vence === c.acabaEm ? c.acabaEm : null } };
      },
    };
  }

  // ─── As datas ──────────────────────────────────────────────────────────────────────────

  /** A pessoa viu a data com o papel ao lado, e disse qual das duas leituras é a certa. Se o papel de agora diz outra, ela precisa ver de novo. */
  conferir(user: AuthUser, unidade: string | null, id: string, corpo: unknown): Promise<Gravado> {
    return this.mudar(user, unidade, id, () => {
      const d = lerPelaPorta(ConferirDto, corpo);
      return {
        versao: d.versao,
        jaEsta: (c) => c.conferido && c.acabaEm === d.dia,
        fazer: (_tx, c) => {
          const f = c.doPapel.fim;
          if (!f || (f.dia !== d.dia && f.outroDia !== d.dia)) throw conflito('A data do papel mudou enquanto você olhava. Veja a de agora.', 'DATA_MUDOU');
          if (c.comecaEm && c.comecaEm > d.dia) recusar(TEXTOS.comecoDepois, 'COMECO_DEPOIS');
          if (c.doPapel.suspeito) throw conflito('Este papel ficou marcado como suspeito em Vencimentos. Confira por lá primeiro.', 'PAPEL_SUSPEITO');
          return { acao: 'conferiu', detalhe: { dia: d.dia }, colunas: { acabaEm: d.dia, papelFim: f.dia }, conferiu: true };
        },
      };
    });
  }

  corrigirData(user: AuthUser, unidade: string | null, id: string, corpo: unknown): Promise<Gravado> {
    return this.mudar(user, unidade, id, () => {
      const d = lerPelaPorta(DataDto, corpo);
      const qual = d.qual;
      if (qual === 'mes_reajuste' ? d.dia !== undefined : d.mes !== undefined) recusar('Mande só o dia, ou só o mês do reajuste.', 'CORPO_INVALIDO');
      return {
        versao: d.versao,
        jaEsta: (c) => (qual === 'fim' ? c.conferido && c.acabaEm === d.dia : qual === 'comeco' ? c.comecaEm === d.dia : c.mesDoReajuste === d.mes),
        fazer: (_tx, c): Muda => {
          if (qual === 'mes_reajuste') {
            if (c.tipo !== 'aluguel') throw conflito(TEXTOS.naoCabe, 'NAO_CABE');
            return { acao: 'corrigiu_data', detalhe: { qual, mes: d.mes! }, dados: { mesDoReajuste: d.mes! } };
          }
          const dia = d.dia!;
          const [comeco, fim] = qual === 'fim' ? [c.comecaEm, dia] : [dia, c.acabaEm];
          if (comeco && fim && comeco > fim) recusar(TEXTOS.comecoDepois, 'COMECO_DEPOIS');
          return qual === 'comeco'
            ? { acao: 'corrigiu_data', detalhe: { qual, dia }, colunas: { comecaEm: dia } }
            : { acao: 'corrigiu_data', detalhe: { qual, dia }, colunas: { acabaEm: dia, papelFim: c.doPapel.fim?.dia ?? null }, conferiu: true };
        },
      };
    });
  }

  lembrar(user: AuthUser, unidade: string | null, id: string, corpo: unknown): Promise<Gravado> {
    return this.mudar(user, unidade, id, () => {
      const d = lerPelaPorta(LembreteDto, corpo);
      return {
        versao: d.versao,
        jaEsta: (c) => (c.dados.lembrarEm ?? null) === d.dia,
        fazer: (_tx, c) => {
          if (c.tipo !== 'marca') throw conflito(TEXTOS.naoCabe, 'NAO_CABE');
          if (d.dia && d.dia <= c.hoje) recusar('Escolha um dia de amanhã em diante.', 'DIA_PASSADO');
          return { acao: 'lembrete', detalhe: { dia: d.dia }, dados: { lembrarEm: d.dia } };
        },
      };
    });
  }

  certificado(user: AuthUser, unidade: string | null, id: string, corpo: unknown): Promise<Gravado> {
    return this.mudar(user, unidade, id, () => {
      const d = lerPelaPorta(CertificadoDto, corpo);
      return {
        versao: d.versao,
        jaEsta: (c) => c.certificadoAte === d.ate,
        fazer: (_tx, c) => {
          if (c.ramo !== 'seguranca') throw conflito(TEXTOS.naoCabe, 'NAO_CABE');
          if (d.ate < c.hoje) recusar(TEXTOS.certificadoVencido, 'CERTIFICADO_VENCIDO');
          return { acao: 'certificado', detalhe: { dia: d.ate }, colunas: { certificadoAte: d.ate } };
        },
      };
    });
  }

  // ─── O boleto do reajuste (CX-12) ────────────────────────────────────────────────────────

  /** O aluguel de antes com o índice do contrato, contra o que veio. O índice, o mês dele e de onde saiu são da pessoa: nada aqui o busca. */
  conferirBoleto(user: AuthUser, unidade: string | null, id: string, corpo: unknown): Promise<Gravado> {
    return this.mudar(user, unidade, id, () => {
      const d = lerPelaPorta(ReajusteDto, corpo);
      const rid = d.id.toLowerCase();
      const indice = cortar(d.indice, 40);
      const fonte = cortar(d.fonte, 120);
      if (!indice || !fonte) recusar('Diga o índice e de onde você tirou a porcentagem.', 'CORPO_INVALIDO');
      const conta = contaDoReajuste(d);
      return {
        versao: d.versao,
        jaFoi: async (tx, c) => {
          const [r] = linhas(
            await tx.execute(sql`
              select contrato_id::text as contrato, to_char(mes, 'YYYY-MM') as mes, base_centavos as base, veio_centavos as veio, indice, indice_centesimos as pct, to_char(indice_mes, 'YYYY-MM') as "indiceMes",
                     fonte, desfeito_em is not null as desfeito from contrato_loja_reajuste where id = ${rid}::uuid and tenant_id = ${user.tenantId}::uuid`),
          );
          if (!r) return false;
          const mesmo = r.contrato === c.id && !r.desfeito && r.mes === d.mes && Number(r.base) === d.baseCentavos && Number(r.veio) === d.veioCentavos && r.indice === indice &&
            Number(r.pct) === d.indiceCentesimos && r.indiceMes === d.indiceMes && r.fonte === fonte;
          if (!mesmo) throw conflito(TEXTOS.outraCoisa, 'CHAVE_USADA');
          return true;
        },
        fazer: async (tx, c) => {
          if (c.tipo !== 'aluguel') throw conflito(TEXTOS.naoCabe, 'NAO_CABE');
          if (d.mes > somarMeses(`${c.hoje.slice(0, 7)}-01`, 1).slice(0, 7)) recusar(TEXTOS.mesDoBoleto, 'MES_DO_BOLETO');
          if (d.indiceMes >= d.mes) recusar(TEXTOS.mesDoIndice, 'MES_DO_INDICE');
          if (conta.certoCentavos !== d.certoCentavos) throw conflito('A conta mudou. Feche, abra de novo e confira.', 'CONTA_MUDOU');
          const novo = linhas(
            await tx.execute(sql`
              insert into contrato_loja_reajuste (id, tenant_id, contrato_id, mes, base_centavos, veio_centavos, certo_centavos, indice, indice_centesimos, indice_mes, fonte, por, por_nome)
              select ${rid}::uuid, ${user.tenantId}::uuid, ${c.id}::uuid, ${`${d.mes}-01`}::date, ${d.baseCentavos}, ${d.veioCentavos}, ${conta.certoCentavos}, ${indice}, ${d.indiceCentesimos},
                     ${`${d.indiceMes}-01`}::date, ${fonte}, ${user.colaboradorId}::uuid, ${nomeDoAutor(autorDe(user))}
               where not exists (select 1 from contrato_loja_reajuste where contrato_id = ${c.id}::uuid and mes = ${`${d.mes}-01`}::date and desfeito_em is null)
              returning id`),
          );
          if (!novo.length) throw conflito(`Já há uma conta do boleto de ${mesNaFrase(`${d.mes}-01`, c.hoje)}. Tire a de antes para fazer outra.`, 'JA_CONFERIDO');
          return {
            acao: 'anotou_boleto',
            detalhe: { mes: `${d.mes}-01` },
            // O que se paga por mês agora é o que veio no boleto. Tirada a conta, volta o de antes.
            colunas: { valorCentavos: d.veioCentavos },
            dados: { ...(c.indice ? {} : { indice }), ...(c.mesDoReajuste ? {} : { mesDoReajuste: Number(d.mes.slice(5, 7)) }) },
          };
        },
      };
    }, { linhaAntes: true });
  }

  desfazerBoleto(user: AuthUser, unidade: string | null, id: string, reajusteId: string, corpo: unknown): Promise<Gravado> {
    return this.mudar(user, unidade, id, () => {
      const d = lerPelaPorta(ComVersao, corpo);
      return {
        versao: d.versao,
        jaFoi: async (tx, c) =>
          UUID.test(reajusteId) && linhas(await tx.execute(sql`select 1 from contrato_loja_reajuste where id = ${reajusteId}::uuid and contrato_id = ${c.id}::uuid and tenant_id = ${user.tenantId}::uuid and desfeito_em is not null`)).length > 0,
        fazer: async (tx, c) => {
          const [r] = UUID.test(reajusteId)
            ? linhas(
                await tx.execute(sql`
                  update contrato_loja_reajuste set desfeito_em = clock_timestamp(), desfeito_por = ${user.colaboradorId}::uuid, desfeito_por_nome = ${nomeDoAutor(autorDe(user))}
                   where id = ${reajusteId}::uuid and contrato_id = ${c.id}::uuid and tenant_id = ${user.tenantId}::uuid and desfeito_em is null
                  returning mes::text as mes, base_centavos as base, veio_centavos as veio`),
              )
            : [];
          if (!r) throw naoAchei('Esta conta não está mais aqui.', 'CONTA_NAO_ENCONTRADA');
          return { acao: 'desfez_boleto', detalhe: { mes: r.mes }, colunas: c.valorCentavos === Number(r.veio) ? { valorCentavos: Number(r.base) } : {} };
        },
      };
    });
  }

  // ─── A proposta ────────────────────────────────────────────────────────────────────────

  fazerConta(user: AuthUser, unidade: string | null, id: string, corpo: unknown): Promise<Gravado> {
    return this.mudar(user, unidade, id, () => {
      const { versao, menosComissaoCentesimos, ...d } = lerPelaPorta(ExclusividadeDto, corpo);
      const conta = { ...d, ondeFica: cortar(d.ondeFica, 40), ondeSai: cortar(d.ondeSai, 40) };
      if (!conta.ondeFica || !conta.ondeSai) recusar('Diga onde a loja fica e de onde ela sai.', 'CORPO_INVALIDO');
      const mesma = (c: Contrato) => {
        const { em: _em, ...a } = c.dados.conta ?? { em: '' };
        return c.dados.menosComissaoCentesimos === menosComissaoCentesimos && Object.entries(conta).every(([k, v]) => (a as Record<string, unknown>)[k] === v);
      };
      return {
        versao,
        jaEsta: mesma,
        fazer: (_tx, c) => {
          if (c.tipo !== 'proposta') throw conflito(TEXTOS.naoCabe, 'NAO_CABE');
          return { acao: 'fez_conta', dados: { menosComissaoCentesimos, conta: { ...conta, em: c.hoje } } };
        },
      };
    });
  }

  // ─── As quedas da internet ───────────────────────────────────────────────────────────────

  /** Quem está na loja anota: o gerente também. A conta de todas é a base do desconto que se pede à operadora. */
  anotarQueda(user: AuthUser, unidade: string | null, id: string, corpo: unknown, agora = new Date()): Promise<Gravado> {
    return this.mudar(user, unidade, id, (lojas) => {
      const d = lerPelaPorta(QuedaDto, corpo);
      const qid = d.id.toLowerCase();
      if (d.das === d.ate) recusar(TEXTOS.quedaIgual, 'QUEDA_IGUAL');
      return {
        jaFoi: async (tx, c) => {
          const [q] = linhas(
            await tx.execute(sql`
              select contrato_id::text as contrato, dia::text as dia, to_char(das, 'HH24:MI') as das, to_char(ate, 'HH24:MI') as ate, tirada_em is not null as tirada from contrato_loja_queda where id = ${qid}::uuid and tenant_id = ${user.tenantId}::uuid`),
          );
          if (!q) return false;
          if (q.contrato !== c.id || q.tirada || q.dia !== d.dia || q.das !== d.das || q.ate !== d.ate) throw conflito(TEXTOS.outraCoisa, 'CHAVE_USADA');
          return true;
        },
        fazer: async (tx, c) => {
          if (c.ramo !== 'internet') throw conflito(TEXTOS.naoCabe, 'NAO_CABE');
          const hora = agora.toLocaleTimeString('en-GB', { timeZone: fusoValido(lojas.find((l) => l.id === c.lojaId)?.fuso), hour12: false }).slice(0, 5);
          // A queda que ainda não terminou se anota quando a internet volta.
          if (d.dia > c.hoje || (d.dia === c.hoje && (d.das > hora || d.ate > hora || d.ate < d.das))) recusar(TEXTOS.quedaAFrente, 'QUEDA_A_FRENTE');
          if (d.dia < somarMeses(c.hoje, -12)) recusar('Só dá para anotar as quedas dos últimos 12 meses.', 'QUEDA_ANTIGA');
          const mes = `${d.dia.slice(0, 7)}-01`;
          const [{ n, igual: repetida }] = linhas(
            await tx.execute(sql`
              select count(*) filter (where dia >= ${mes}::date and dia < ${somarMeses(mes, 1)}::date)::int as n, coalesce(bool_or(dia = ${d.dia}::date and das = ${d.das}::time), false) as igual
                from contrato_loja_queda where contrato_id = ${c.id}::uuid and tenant_id = ${user.tenantId}::uuid and tirada_em is null`),
          );
          if (repetida) throw conflito(TEXTOS.quedaRepetida, 'QUEDA_REPETIDA');
          if (Number(n) >= QUEDAS_POR_MES) throw conflito(TEXTOS.muitasQuedas, 'QUEDAS_DEMAIS');
          await tx.execute(sql`
            insert into contrato_loja_queda (id, tenant_id, contrato_id, dia, das, ate, por, por_nome)
            values (${qid}::uuid, ${user.tenantId}::uuid, ${c.id}::uuid, ${d.dia}::date, ${d.das}::time, ${d.ate}::time, ${user.colaboradorId}::uuid, ${nomeDoAutor(autorDe(user))})`);
          return { acao: 'anotou_queda', detalhe: { dia: d.dia, das: d.das, ate: d.ate } };
        },
      };
    }, { quem: 'loja', linhaAntes: true });
  }

  tirarQueda(user: AuthUser, unidade: string | null, id: string, quedaId: string): Promise<Gravado> {
    return this.mudar(user, unidade, id, () => ({
      jaFoi: async (tx, c) =>
        UUID.test(quedaId) && linhas(await tx.execute(sql`select 1 from contrato_loja_queda where id = ${quedaId}::uuid and contrato_id = ${c.id}::uuid and tenant_id = ${user.tenantId}::uuid and tirada_em is not null`)).length > 0,
      fazer: async (tx, c) => {
        const [q] = UUID.test(quedaId)
          ? linhas(
              await tx.execute(sql`
                update contrato_loja_queda set tirada_em = clock_timestamp(), tirada_por = ${user.colaboradorId}::uuid, tirada_por_nome = ${nomeDoAutor(autorDe(user))}
                 where id = ${quedaId}::uuid and contrato_id = ${c.id}::uuid and tenant_id = ${user.tenantId}::uuid and tirada_em is null
                returning dia::text as dia, to_char(das, 'HH24:MI') as das, to_char(ate, 'HH24:MI') as ate`),
            )
          : [];
        if (!q) throw naoAchei('Esta queda não está mais aqui.', 'QUEDA_NAO_ENCONTRADA');
        return { acao: 'tirou_queda', detalhe: { dia: q.dia, das: q.das, ate: q.ate } };
      },
    }), { quem: 'loja' });
  }

  // ─── Acabou, voltou ────────────────────────────────────────────────────────────────────

  encerrar(user: AuthUser, unidade: string | null, id: string, corpo: unknown): Promise<Gravado> {
    return this.mudar(user, unidade, id, () => ({
      versao: lerPelaPorta(ComVersao, corpo).versao,
      jaEsta: (c) => !!c.encerradoEm,
      fazer: () => ({ acao: 'encerrou', encerrou: true }),
    }));
  }
  voltar(user: AuthUser, unidade: string | null, id: string, corpo: unknown): Promise<Gravado> {
    return this.mudar(user, unidade, id, () => ({
      versao: lerPelaPorta(ComVersao, corpo).versao,
      noEncerrado: true,
      jaEsta: (c) => !c.encerradoEm,
      fazer: () => ({ acao: 'voltou', encerrou: false }),
    }));
  }

  // ───────────────────────────────────────────────── a gravação ────────────────────────────

  /** `passo` lê o corpo, já com a chave e o perfil conferidos. */
  private async mudar(user: AuthUser, unidade: string | null, idCru: string, passo: (lojas: readonly LojaDoContrato[]) => Passo, o: Como = {}): Promise<Gravado> {
    exigirLigada();
    if (o.quem === 'loja') exigirDaLoja(user);
    else exigirPresidente(user);
    if (!UUID.test(idCru)) throw naoAchei(TEXTOS.naoAchei, 'CONTRATO_NAO_ENCONTRADO');
    const id = idCru.toLowerCase();
    const lojas = await lojasDaPessoa(this.db, user, unidade);
    const p = passo(lojas);
    return this.naVez(id, user.tenantId, (tx, depois) => this.aplicar(tx, depois, user, lojas, id, p, o));
  }

  /** Numa transação que já tem a vez do contrato. */
  private async aplicar(tx: Executor, depois: Depois, user: AuthUser, lojas: readonly LojaDoContrato[], id: string, p: Passo, o: Como = {}): Promise<Gravado> {
    const autor = autorDe(user);
    const c = await this.leitura.achar(tx, user, lojas, id);
    const comoEsta = (): Gravado => ({ ok: true, id, versao: c.versao, repetido: true });
    if (await p.jaFoi?.(tx, c)) return comoEsta();
    if (p.versao !== undefined && c.versao !== p.versao) {
      if (c.versao === p.versao + 1 && p.jaEsta?.(c)) return comoEsta();
      throw conflito(TEXTOS.mudou, 'CONTRATO_MUDOU', { versao: c.versao });
    }
    if (!!c.encerradoEm !== !!p.noEncerrado) throw conflito(c.encerradoEm ? TEXTOS.jaEncerrado : TEXTOS.naoEncerrado, c.encerradoEm ? 'JA_ENCERRADO' : 'NAO_ENCERRADO');
    if (o.linhaAntes && !c.versao) await this.nascer(tx, autor, c);
    const m = await p.fazer(tx, c);
    if (!m) return comoEsta();
    const versao = await this.gravar(tx, autor, c, m);
    await anotar(tx, autor, id, m.acao, m.detalhe);
    depois(() => this.auditar(autor, c, m.acao, m.detalhe));
    return { ok: true, id, versao };
  }

  private async naVez(id: string, tenantId: string, f: (tx: DrizzleDB, depois: Depois) => Promise<Gravado>): Promise<Gravado> {
    try {
      return await transacaoComDepois(this.db, async (tx, depois) => {
        await pegarAVez(tx, tenantId, id);
        return f(tx, depois);
      });
    } catch (e) {
      if (repetiuChave(e, 'uq_contrato_loja_papel')) throw conflito(TEXTOS.papelDeOutro, 'PAPEL_DE_OUTRO');
      // O número que a tela sorteou já é de outra empresa: as leituras acima não o veem, e só o banco sabe.
      if (DOS_NUMEROS.some((n) => repetiuChave(e, n))) throw conflito(TEXTOS.outraCoisa, 'CHAVE_USADA');
      throw e;
    }
  }

  /** Quem grava em outra tabela que aponta para o contrato (a pasta) precisa da linha dele antes, com a vez já tomada. */
  async garantirLinha(tx: Executor, autor: Autor, c: Contrato): Promise<void> {
    if (!c.versao && c.papel) await this.nascer(tx, autor, c);
  }

  /** A linha do contrato que só existia em Vencimentos. Nada do papel se copia: o que ele diz continua sendo lido dele. */
  private async nascer(tx: Executor, autor: Autor, c: Contrato): Promise<void> {
    await tx.execute(sql`
      insert into contrato_loja (id, tenant_id, unidade_id, tipo, ramo, nome, papel_id, versao, criado_por, criado_por_nome)
      values (${c.id}::uuid, ${autor.tenantId}::uuid, ${c.lojaId}::uuid, ${c.tipo}, ${c.ramo}, ${c.nome}, ${c.papel!.id}::uuid, 0, ${autor.colaboradorId}::uuid, ${nomeDoAutor(autor)})
      on conflict (id) do nothing`);
  }

  private async gravar(tx: Executor, autor: Autor, c: Contrato, m: Muda): Promise<number> {
    if (!c.versao) await this.nascer(tx, autor, c);
    const sets: SQL[] = [sql`versao = versao + 1`, sql`updated_at = clock_timestamp()`];
    for (const [k, v] of Object.entries(m.colunas ?? {})) {
      const [coluna, tipo] = COLUNAS[k as keyof typeof COLUNAS];
      sets.push(sql`${sql.raw(coluna)} = ${v ?? null}::${sql.raw(tipo)}`);
    }
    if (m.conferiu) sets.push(sql`conferido_em = clock_timestamp()`, sql`conferido_por = ${autor.colaboradorId}::uuid`, sql`conferido_por_nome = ${nomeDoAutor(autor)}`);
    if (m.encerrou !== undefined)
      sets.push(
        ...(m.encerrou
          ? [sql`encerrado_em = clock_timestamp()`, sql`encerrado_por = ${autor.colaboradorId}::uuid`, sql`encerrado_por_nome = ${nomeDoAutor(autor)}`]
          : [sql`encerrado_em = null`, sql`encerrado_por = null`, sql`encerrado_por_nome = null`]),
      );
    if (m.dados && Object.keys(m.dados).length) sets.push(sql`dados = ${JSON.stringify(semNulos({ ...c.dados, ...m.dados }))}::jsonb`);
    const [l] = linhas(
      await tx.execute(sql`update contrato_loja set ${sql.join(sets, sql`, `)} where id = ${c.id}::uuid and tenant_id = ${autor.tenantId}::uuid returning versao`),
    );
    return Number(l.versao);
  }

  /** Os campos do corpo separados: os que são coluna e os que só um tipo tem. O campo de outro tipo é recusado pelo nome. */
  private doCorpo(d: DadosDto, tipo: TipoDeContrato): { colunas: NonNullable<Muda['colunas']>; dados: NonNullable<Muda['dados']> } {
    const dados: Record<string, unknown> = {};
    for (const campo of Object.keys(DOS_DADOS) as CampoDosDados[]) {
      const v = d[campo];
      if (v === undefined) continue;
      if (!(DOS_DADOS[campo] as readonly TipoDeContrato[]).includes(tipo)) recusar(`${campo}: não é deste tipo de contrato.`, 'CAMPO_DE_OUTRO');
      dados[campo] = typeof v === 'string' ? cortar(v, campo === 'indice' ? 40 : campo === 'onde' ? 80 : 200) || null : v;
    }
    const colunas: NonNullable<Muda['colunas']> = {};
    if (d.comQuem !== undefined) colunas.comQuem = d.comQuem === null ? null : cortar(d.comQuem, 120) || null;
    if (d.fornecedorId !== undefined) colunas.fornecedorId = d.fornecedorId?.toLowerCase() ?? null;
    if (d.valorCentavos !== undefined) colunas.valorCentavos = d.valorCentavos;
    if (d.diaDoMes !== undefined) colunas.diaDoMes = d.diaDoMes;
    if (d.comecaEm !== undefined) colunas.comecaEm = d.comecaEm;
    return { colunas, dados };
  }

  private async conferirFornecedor(tx: Executor, tenantId: string, fornecedorId: string | null | undefined): Promise<void> {
    if (!fornecedorId) return;
    const r = linhas(await tx.execute(sql`select 1 from fornecedor where id = ${fornecedorId}::uuid and tenant_id = ${tenantId}::uuid and deleted_at is null for share`));
    if (!r.length) throw naoAchei(TEXTOS.fornecedorDeFora, 'FORNECEDOR_NAO_ENCONTRADO');
  }

  /** Quem, o quê e quando. O valor e o texto nunca vão, e o contrato que é só do presidente só ele lê na trilha. */
  auditar(autor: Autor, c: Pick<Contrato, 'id' | 'tipo' | 'ramo' | 'lojaId'>, acao: AcaoDoContrato | AcaoDoRecado, detalhe: DetalheDaHistoria = {}): Promise<void> {
    return this.auditoria.registrar({
      tenantId: autor.tenantId, atorId: autor.colaboradorId, atorPerfil: autor.categoria, tipo: 'gestao', acao: `${gerenteVeOContrato(c) ? '' : SO_O_PRESIDENTE_LE}contrato_${acao}`, detalhe,
      ...(autor.origem ? { origem: autor.origem } : {}), unidadeId: c.lojaId, entidadeTipo: 'contrato_loja', entidadeId: c.id,
    });
  }
}

/** O que se faz com um recado que já tem número, ou com uma pasta que já foi: vai à trilha, e não à história do contrato. */
export type AcaoDoRecado = 'conferiu_recado' | 'respondeu_recado' | 'lembrou_pasta' | 'parou_pasta';

const semNulos = (o: object): Record<string, unknown> => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== null && v !== undefined));
/** Alguma coisa do pedido é diferente do que o contrato tem? */
function temMudanca(c: Contrato, m: Muda): boolean {
  const atual = c as unknown as Record<string, unknown>;
  // As garantias e o índice do papel também contam: escrever o que o papel já diz não muda nada, mas a resposta da pessoa fica guardada.
  return Object.entries(m.colunas ?? {}).some(([k, v]) => !igual(atual[k], v)) || Object.entries(m.dados ?? {}).some(([k, v]) => !igual((c.dados as Record<string, unknown>)[k], v));
}
