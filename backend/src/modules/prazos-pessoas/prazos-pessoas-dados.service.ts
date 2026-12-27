import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { lerPelaPorta } from '../convocacao/dto/oferta.dto';
import { diasEntre } from './contas-dos-prazos';
import { exigirSemCorpo, GravarDadosDto, lerDadosDitos, type DadosDitos } from './dto/prazos-pessoas.dto';
import { oQueFalta, oQueFaltaEscrito, type Contrato, type DadoQueFalta } from './linhas-dos-prazos';
import { casar, FRASE_DE_FORA, lerPlanilha, PlanilhaRecusada, type CampoDaPlanilha, type LinhaDaPlanilha } from './planilha-da-contabilidade';
import {
  anotar, conflito, ehPresidente, exigirDisponivel, exigirPresidente, exigirQueGrave, linhas, naoAchei, naVezDaEmpresa, oQueVe, podeGravar, podeMexer, proibido, quemFaz,
  recusa, type Executor, type Quem, type Visao,
} from './prazos-pessoas.comum';
import { lerEquipe, lerLojas, versaoDosDados, type Dado, type DadosDaPessoa, type EquipeLida, type PessoaLida } from './prazos-pessoas.leitura';
import { diaBr, nomes, ONDE, plural, primeiroNome } from './textos';

/** Com tantos dias de casa ninguém está mais na experiência: o 90º é o último. */
const EXPERIENCIA_CABE_ATE = 89;
const PRIMEIRO_DIA_POSSIVEL = '1950-01-01';
/** Quantos nomes a trilha de uma gravação leva. A contagem é sempre a inteira. */
const NOMES_NA_TRILHA = 50;

/** Cada dado que se diz de uma pessoa, com o nome que o histórico guarda. */
export type CampoDito = CampoDaPlanilha;

export interface PessoaNaTela {
  id: string;
  nome: string;
  funcao: string;
  loja: string;
  versao: string;
  /** O contrato foi feito no Regem: o dia, o contrato e o salário vêm dele. */
  daContratacao: boolean;
  /** O que quem pede pode mexer nesta pessoa. Vazia: só leitura. */
  pode: CampoDito[];
  admissao: Dado<string>;
  contrato: Dado<Contrato>;
  /** Centavos. Nulo para quem não vê valores. */
  salario: Dado<number> | null;
  ferias: DadosDaPessoa['ferias'];
  falta: DadoQueFalta[];
  /** "o dia da admissão e o salário". Vazio: nada falta. */
  faltaTexto: string;
}

/**
 * OS TRÊS DADOS DE CADA PESSOA (DP-2): o dia em que entrou, o contrato e o salário, mais as últimas férias. Digitados aqui, trazidos da
 * planilha da contabilidade ou lidos do contrato feito no Regem, cada um diz de onde veio. Dá para gravar pela metade e voltar depois.
 */
@Injectable()
export class PrazosPessoasDadosService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly auditoria: AuditoriaService,
  ) {}

  /** Todos numa tela só: quem está pronto e o que falta de cada um. */
  async ler(u: AuthUser, unidade: string | null, agora = new Date()) {
    exigirDisponivel();
    return this.naTela(u, await oQueVe(this.db, u, unidade), agora);
  }

  /**
   * Grava os que vieram, todos ou nenhum. Só o que veio muda. O pedido igual ao que já está gravado não grava de novo e dá certo: é a
   * rede que repetiu. Quem mudou depois que a tela abriu volta com o que é agora (409).
   */
  async gravar(u: AuthUser, unidade: string | null, corpo: unknown, agora = new Date()) {
    exigirDisponivel();
    exigirQueGrave(u);
    const { origem = 'informado', pessoas } = lerPelaPorta(GravarDadosDto, corpo);
    const ditos = lerDadosDitos(pessoas);
    const presidente = ehPresidente(u);
    if (!presidente && (origem === 'planilha' || ditos.some((d) => d.salarioCentavos !== undefined)))
      throw proibido('O salário e a planilha da contabilidade são só com o presidente.', 'SO_PRESIDENTE');
    // O presidente grava em quem escolheu, esteja qual loja estiver na tela: a planilha é da empresa inteira.
    const doPedido = presidente ? null : unidade;

    const gravados = await naVezDaEmpresa(this.db, u.tenantId, async (tx) => {
      const visao = await oQueVe(tx, u, doPedido);
      const lida = await lerEquipe(tx, visao, await lerLojas(tx, u.tenantId, agora), agora, ditos.map((d) => d.id));
      const mudancas = this.oQueMuda(u, lida, ditos, origem);
      if (!mudancas.length) return 0;
      await this.guardar(tx, u.tenantId, quemFaz(u), mudancas);
      const nomes = mudancas.map((m) => m.x.p.nome);
      await anotar(
        this.auditoria, tx, u, 'dados',
        { quantos: nomes.length, pessoas: nomes.slice(0, NOMES_NA_TRILHA), dados: [...new Set(mudancas.flatMap((m) => m.campos))].sort(), origem },
        { ...(mudancas.length === 1 ? { colaboradorId: mudancas[0].x.p.id, unidadeId: mudancas[0].x.loja.id } : {}), soPresidente: mudancas.some((m) => m.campos.includes('salario')) },
      );
      return mudancas.length;
    });
    return { gravados, ...(await this.naTela(u, await oQueVe(this.db, u, unidade), agora)) };
  }

  /** O que cada pedido muda, com toda recusa antes da primeira gravação. */
  private oQueMuda(u: AuthUser, lida: EquipeLida, ditos: readonly DadosDitos[], origem: 'informado' | 'planilha'): Mudanca[] {
    const porId = new Map(lida.pessoas.map((x) => [x.p.id, x]));
    const mudancas: Mudanca[] = [];
    const mudaram: PessoaLida[] = [];
    for (const dito of ditos) {
      const x = porId.get(dito.id);
      // De outra loja, de outra empresa, que saiu ou que nunca existiu: a mesma resposta.
      if (!x || x.p.saiuEm) throw naoAchei('Esta pessoa não está na equipe de hoje.', 'PESSOA_NAO_ENCONTRADA');
      const m = aplicar(x, dito, origem);
      if (!m.campos.length) continue;
      if (!podeMexer(u, { id: x.p.id, nivel: x.nivel })) throw proibido(`Os dados de ${x.p.nome} são com o presidente.`, 'NIVEL');
      if (dito.versao !== versaoDosDados(x.p.id, x.dados)) {
        mudaram.push(x);
        continue;
      }
      const impede = oQueImpede(m);
      if (impede) throw impede.code === 'DA_CONTRATACAO' ? conflito(impede.message, impede.code) : recusa(impede.message, impede.code);
      mudancas.push(m);
    }
    if (mudaram.length)
      throw conflito(
        `${mudaram.length === 1 ? `Os dados de ${mudaram[0].p.nome} mudaram` : `Os dados de ${mudaram.length} pessoas mudaram`} depois que você abriu. Nada foi gravado: confira de novo.`,
        'DADOS_MUDARAM',
        { pessoas: mudaram.map((x) => pessoaNaTela(u, x)) },
      );
    return mudancas;
  }

  /**
   * Uma instrução para todos, e um evento por pessoa: quais dados foram ditos, nunca o valor. A linha é gravada inteira, como a leitura a
   * entende: o que ela já não considera (de antes de uma saída, ou no lugar do que o contrato feito aqui diz) sai junto.
   */
  private async guardar(tx: Executor, tenantId: string, quem: Quem, mudancas: readonly Mudanca[]): Promise<void> {
    const registros = mudancas.map(({ x, depois: d, campos }) => ({
      id: x.p.id, admissao: d.admissao.valor, admissao_origem: d.admissao.origem, contrato: d.contrato.valor, contrato_origem: d.contrato.origem,
      salario: d.salario?.valor ?? null, salario_origem: d.salario?.origem ?? null, com_salario: d.salario !== null,
      ferias: d.ferias.ultimas, nunca_tirou: d.ferias.nuncaTirou, ferias_origem: d.ferias.origem,
      campos, chave: `falta:${x.p.id}`, dia: x.loja.hoje, so_presidente: campos.every((c) => c === 'salario'),
    }));
    const lote = sql`jsonb_to_recordset(${JSON.stringify(registros)}::jsonb) as x(id uuid, admissao date, admissao_origem text, contrato text, contrato_origem text,
      salario int, salario_origem text, com_salario boolean, ferias date, nunca_tirou boolean, ferias_origem text, campos text[], chave text, dia date, so_presidente boolean)`;
    await tx.execute(sql`
      insert into prazo_pessoa_dados
             (tenant_id, colaborador_id, admissao, admissao_origem, contrato, contrato_origem, salario_centavos, salario_origem, ultimas_ferias, nunca_tirou,
              ferias_origem, atualizado_por, atualizado_por_nome)
      select ${tenantId}::uuid, x.id, x.admissao, x.admissao_origem, x.contrato, x.contrato_origem, x.salario, x.salario_origem, x.ferias, x.nunca_tirou,
             x.ferias_origem, ${quem.id}::uuid, ${quem.nome}::text
        from ${lote}
       order by x.id
      on conflict (colaborador_id) do update
         set admissao = excluded.admissao, admissao_origem = excluded.admissao_origem, contrato = excluded.contrato, contrato_origem = excluded.contrato_origem,
             ultimas_ferias = excluded.ultimas_ferias, nunca_tirou = excluded.nunca_tirou, ferias_origem = excluded.ferias_origem,
             atualizado_em = clock_timestamp(), atualizado_por = excluded.atualizado_por, atualizado_por_nome = excluded.atualizado_por_nome`);
    // O salário vai à parte: quem não o vê não o leu, e a gravação dele não pode apagar o que o presidente disse.
    if (registros.some((r) => r.com_salario))
      await tx.execute(sql`
        update prazo_pessoa_dados d set salario_centavos = x.salario, salario_origem = x.salario_origem
          from ${lote} where d.tenant_id = ${tenantId}::uuid and d.colaborador_id = x.id and x.com_salario`);
    await tx.execute(sql`
      insert into prazo_pessoa_evento (tenant_id, colaborador_id, tipo, chave, acao, dia, campos, so_presidente, quem_id, quem_nome, perfil)
      select ${tenantId}::uuid, x.id, 'falta', x.chave, 'dados', x.dia, x.campos, x.so_presidente, ${quem.id}::uuid, ${quem.nome}::text, ${quem.perfil}::text
        from ${lote} order by x.id`);
  }

  private async naTela(u: AuthUser, visao: Visao, agora: Date) {
    const lojas = await lerLojas(this.db, u.tenantId, agora);
    const lida = await lerEquipe(this.db, visao, lojas, agora);
    const pessoas = lida.pessoas.filter((x) => !x.p.saiuEm).map((x) => pessoaNaTela(u, x));
    const faltam = pessoas.filter((p) => p.falta.length).length;
    return {
      hoje: lojas.de(visao.unidade).hoje, comValores: visao.comValores,
      contagem: { todos: pessoas.length, prontos: pessoas.length - faltam, faltam }, pessoas, foraDaLista: foraDaLista(lida),
    };
  }

  // ─── A planilha da contabilidade ─────────────────────────────────────────────────────

  /**
   * A prévia da planilha: quem casou, o que ela diz de cada um e o que já estava dito diferente. Nada é gravado: o sim da pessoa volta pela
   * gravação dos dados, com o que ela marcou.
   */
  async previa(u: AuthUser, arquivo: { buffer: Buffer; originalname: string } | undefined, corpo?: unknown, agora = new Date()) {
    exigirDisponivel();
    exigirPresidente(u);
    exigirSemCorpo(corpo);
    if (!arquivo?.buffer?.length) throw recusa('Escolha a planilha da contabilidade.', 'PLANILHA_FALTA');
    const lojas = await lerLojas(this.db, u.tenantId, agora);
    const lida = this.abrir(arquivo, lojas.de(null).hoje);
    const equipe = (await lerEquipe(this.db, await oQueVe(this.db, u, null), lojas, agora)).pessoas.filter((x) => !x.p.saiuEm);
    // O CPF só serve para casar: ele não sai daqui.
    const cpfs = new Map(
      linhas(await this.db.execute(sql`select colaborador_id::text as id, cpf from colaborador_dados_pessoais where tenant_id = ${u.tenantId}::uuid and cpf is not null`)).map(
        (l) => [String(l.id), String(l.cpf)],
      ),
    );
    const casadas = casar(lida.linhas, equipe.map((x) => ({ id: x.p.id, nome: x.p.nome, cpf: cpfs.get(x.p.id) ?? null })));
    const porId = new Map(equipe.map((x) => [x.p.id, x]));
    const casaram = casadas.filter((c) => c.pessoa).map((c) => linhaDaPrevia(c.linha, porId.get(c.pessoa!)!, c.por!));
    const naPlanilha = new Set(casadas.map((c) => c.pessoa));
    const com = (situacao: SituacaoDoCampo): number => casaram.filter((l) => l.campos.some((c) => c.situacao === situacao)).length;
    return {
      colunas: lida.colunas,
      casaram,
      naoCasaram: casadas.filter((c) => c.motivo).map((c) => ({ linha: c.linha.linha, nome: c.linha.nome, motivo: c.motivo!, texto: FRASE_DE_FORA[c.motivo!] })),
      foraDaPlanilha: equipe.filter((x) => !naPlanilha.has(x.p.id)).map((x) => ({ id: x.p.id, nome: x.p.nome, faltaTexto: textoDoQueFalta(x) })),
      resumo: { linhas: lida.linhas.length, casaram: casaram.length, naoCasaram: lida.linhas.length - casaram.length, comNovidade: com('novo'), diferentes: com('diferente') },
    };
  }

  private abrir(arquivo: { buffer: Buffer; originalname: string }, hoje: string) {
    try {
      return lerPlanilha(arquivo.buffer, arquivo.originalname ?? '', hoje);
    } catch (e) {
      if (e instanceof PlanilhaRecusada) throw recusa(e.message, 'PLANILHA_INVALIDA');
      throw e;
    }
  }
}

// ─── As contas, sem banco ───────────────────────────────────────────────────────────

interface Mudanca {
  x: PessoaLida;
  depois: DadosDaPessoa;
  campos: CampoDito[];
}

const VAZIO = { valor: null, origem: null } as const;
/** O que está guardado aqui: o que vem do contrato ou se deduz do cadastro não é daqui, e não se grava. */
const guardado = <T>(d: Dado<T>): Dado<T> => (d.origem === 'informado' || d.origem === 'planilha' ? d : VAZIO);

/** Os dados com o que a pessoa disse, e quais mudaram de verdade. */
function aplicar(x: PessoaLida, dito: Omit<DadosDitos, 'id' | 'versao'>, origem: 'informado' | 'planilha'): Mudanca {
  const antes = x.dados;
  const campos: CampoDito[] = [];
  const novo = <T>(campo: CampoDito, atual: Dado<T>, valor: T | null | undefined): Dado<T> => {
    // O que o Regem só deduziu do cadastro ("mais de 90 dias de casa") passa a ser dito quando a pessoa o confirma.
    const confirmou = atual.origem === 'cadastro' && valor !== null;
    if (valor === undefined || (valor === atual.valor && !confirmou)) return guardado(atual);
    campos.push(campo);
    return valor === null ? VAZIO : { valor, origem };
  };
  const admissao = novo('admissao', antes.admissao, dito.admissao);
  const contrato = novo('contrato', antes.contrato, dito.contrato);
  const salario = antes.salario === null ? null : novo('salario', antes.salario, dito.salarioCentavos);

  let { ferias } = antes;
  const f = dito.nuncaTirou === true
    ? { ultimas: null, nuncaTirou: true }
    : { ultimas: dito.ultimasFerias === undefined ? ferias.ultimas : dito.ultimasFerias, nuncaTirou: dito.nuncaTirou === false || dito.ultimasFerias ? false : ferias.nuncaTirou };
  if (f.ultimas !== ferias.ultimas || f.nuncaTirou !== ferias.nuncaTirou) {
    campos.push('ferias');
    ferias = { ...f, origem: f.ultimas || f.nuncaTirou ? origem : null };
  }
  return { x, depois: { admissao, contrato, salario, ferias }, campos };
}

/** O que cada dado novo tem de respeitar. A gravação e a prévia da planilha dizem a mesma coisa (V74). */
function oQueImpede({ x, campos, depois }: Mudanca): { message: string; code: string } | null {
  const { p, dados, loja: { hoje } } = x;
  const nome = primeiroNome(p.nome);
  if (campos.some((c) => c !== 'ferias' && dados[c]?.origem === 'contratacao'))
    return { message: `${p.nome} entrou pela Contratação: o dia, o contrato e o salário vêm do contrato. Veja em ${ONDE.contratacao.texto}.`, code: 'DA_CONTRATACAO' };
  const admissao = depois.admissao.valor ?? (dados.admissao.origem === 'contratacao' ? dados.admissao.valor : null);
  if (campos.includes('admissao') && admissao) {
    if (admissao > hoje) return { message: `O dia em que ${nome} entrou é depois de hoje. Confira o ano.`, code: 'ADMISSAO_INVALIDA' };
    if (admissao < PRIMEIRO_DIA_POSSIVEL) return { message: `Confira o ano em que ${nome} entrou.`, code: 'ADMISSAO_INVALIDA' };
  }
  if (depois.contrato.valor === 'experiencia' && (campos.includes('contrato') || campos.includes('admissao')) && admissao && diasEntre(admissao, hoje) > EXPERIENCIA_CABE_ATE)
    return { message: `${nome} entrou em ${diaBr(admissao)}: com mais de 90 dias de casa, a experiência já acabou. Marque CLT, sem prazo.`, code: 'CONTRATO_INVALIDO' };
  const { ultimas } = depois.ferias;
  if (ultimas && (campos.includes('ferias') || campos.includes('admissao'))) {
    if (ultimas > hoje) return { message: `As últimas férias de ${nome} são as que já começaram. As próximas se combinam em Escolher a data.`, code: 'FERIAS_INVALIDAS' };
    if (admissao && ultimas <= admissao) return { message: `${nome} entrou em ${diaBr(admissao)}: as últimas férias têm de ser depois desse dia.`, code: 'FERIAS_INVALIDAS' };
  }
  return null;
}

const faltaDe = ({ p, loja, dados }: PessoaLida): DadoQueFalta[] => oQueFalta(p, dados.salario !== null, loja.hoje);
const textoDoQueFalta = (x: PessoaLida): string => (faltaDe(x).length ? oQueFaltaEscrito(faltaDe(x)) : '');

export function pessoaNaTela(u: AuthUser, x: PessoaLida): PessoaNaTela {
  const { p, loja, nivel, dados } = x;
  const doContrato = (c: 'admissao' | 'contrato' | 'salario'): boolean => dados[c]?.origem === 'contratacao';
  const mexe = podeGravar(u) && podeMexer(u, { id: p.id, nivel });
  return {
    id: p.id, nome: p.nome, funcao: p.funcao, loja: loja.nome, versao: versaoDosDados(p.id, dados),
    daContratacao: doContrato('admissao') && doContrato('contrato'),
    pode: mexe ? (['admissao', 'contrato', 'salario', 'ferias'] as const).filter((c) => c === 'ferias' || (dados[c] !== null && !doContrato(c))) : [],
    admissao: dados.admissao, contrato: dados.contrato, salario: dados.salario, ferias: dados.ferias, falta: faltaDe(x), faltaTexto: textoDoQueFalta(x),
  };
}

/**
 * Quem está no cadastro como empregado e não aparece: a tela diz quem, por quê e onde se arruma, em vez de sumir com ele. O acesso de
 * presidente só o presidente lê: para os outros papéis ele nem sai do banco.
 */
export function foraDaLista({ bloqueados, presidentes }: Pick<EquipeLida, 'bloqueados' | 'presidentes'>) {
  const um = (lista: readonly string[], sim: string, nao: string): string => (lista.length === 1 ? sim : nao);
  return [
    {
      motivo: 'bloqueado' as const, quantos: bloqueados.length, quem: nomes(bloqueados), onde: ONDE.desligamento,
      texto: `${plural(bloqueados.length, 'pessoa está', 'pessoas estão')} com o acesso bloqueado e sem a saída registrada: os prazos ${um(bloqueados, 'dela', 'delas')} não aparecem aqui.`,
    },
    {
      motivo: 'presidente' as const, quantos: presidentes.length, quem: nomes(presidentes), onde: ONDE.colaboradores,
      texto: `${plural(presidentes.length, 'pessoa com o acesso de presidente fica', 'pessoas com o acesso de presidente ficam')} fora: quem é sócio não tem estes prazos. ${um(presidentes, 'Se ela é empregada, mude a função dela', 'Se alguma é empregada, mude a função dela')} em ${ONDE.colaboradores.texto}: o acesso acompanha.`,
    },
  ].filter((x) => x.quantos > 0);
}

/** `novo`: não havia nada dito. `diferente`: havia, e a pessoa escolhe. `do_contrato`: vale o do contrato feito no Regem. */
export type SituacaoDoCampo = 'novo' | 'igual' | 'diferente' | 'do_contrato';

function linhaDaPrevia(l: LinhaDaPlanilha, x: PessoaLida, por: 'cpf' | 'nome') {
  const { dados } = x;
  const deAntes: Record<CampoDito, Dado<string | number> | null> = {
    admissao: dados.admissao, contrato: dados.contrato, salario: dados.salario, ferias: { valor: dados.ferias.ultimas, origem: dados.ferias.origem },
  };
  const campos = (Object.keys(deAntes) as CampoDito[]).flatMap((campo) => {
    const para = l[campo];
    const atual = deAntes[campo];
    if (para === null || atual === null) return [];
    // "Ainda não tirou férias" também é um dado dito: vem sem o dia, e com a origem.
    const situacao: SituacaoDoCampo =
      atual.valor === para ? 'igual' : atual.origem === 'contratacao' ? 'do_contrato' : atual.origem === null || atual.origem === 'cadastro' ? 'novo' : 'diferente';
    return [{ campo, de: atual.valor, para, situacao }];
  });
  const muda = (campo: CampoDito): boolean => campos.some((c) => c.campo === campo && (c.situacao === 'novo' || c.situacao === 'diferente'));
  const seGravar = aplicar(
    x,
    {
      ...(muda('admissao') && { admissao: l.admissao }), ...(muda('contrato') && { contrato: l.contrato }), ...(muda('salario') && { salarioCentavos: l.salario }),
      ...(muda('ferias') && { ultimasFerias: l.ferias }),
    },
    'planilha',
  );
  return {
    linha: l.linha, nome: l.nome, por, pessoa: { id: x.p.id, nome: x.p.nome, funcao: x.p.funcao, loja: x.loja.nome }, versao: versaoDosDados(x.p.id, dados),
    campos, naoLidos: l.naoLidos,
    /** Gravando tudo como veio, isto não passaria: a tela mostra antes do sim. */
    problema: seGravar.campos.length ? (oQueImpede(seGravar)?.message ?? null) : null,
  };
}
