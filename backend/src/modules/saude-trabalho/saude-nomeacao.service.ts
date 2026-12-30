import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { dataNoFusoDaLoja, somarDias } from '../../common/data';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { exigirCorpoVazio } from '../conta-do-dia/acesso-da-conta';
import { lerPelaPorta } from '../convocacao/dto/oferta.dto';
import { DocumentoService } from '../documento/documento.service';
import { somarMeses } from '../vencimento-regras/vencimento-regras';
import { proximaNomeacao } from './contas-da-loja';
import { NomearDto, TreinoDaPrevencaoDto } from './dto/loja.dto';
import { diaBr } from './frases-da-saude';
import { conferirDia, pedidoUsado } from './gravacao-na-pessoa';
import type { LojaLida } from './loja.leitura';
import { O_QUE_ELA_FAZ } from './loja-na-tela';
import { abrirLoja, conferirVersaoDaLoja, lojaParaEla, naLoja, pessoaDaLoja, type AnotadoNaLoja } from './na-loja';
import { FONTES, LOJA } from './regras-da-saude';
import { SaudePinService } from './saude-pin.service';
import { anotar, conflito, exigirDisponivel, exigirQueGrave, exigirQueMexa, linhas, naoAchei, quemFaz, uuidOuNada, type Executor } from './saude-trabalho.comum';

/** O papel que fica em Documentos, com o nome dela: o que a loja escreve quando nomeia. */
export function papelDaNomeacao(d: { loja: string; nome: string; funcao: string; de: string; ate: string; por: string | null; em: string }): { titulo: string; texto: string } {
  return {
    titulo: `Pessoa da prevenção de acidentes: ${d.nome}`,
    texto: [
      `${d.loja} nomeia ${d.nome}${d.funcao ? ` (${d.funcao})` : ''} para ajudar na prevenção de acidentes, de ${diaBr(d.de)} a ${diaBr(d.ate)}.`,
      ['O que esta pessoa faz:', ...O_QUE_ELA_FAZ.map((x) => `- ${x}`)].join('\n'),
      `A nomeação é por escrito e se renova todo ano (${FONTES.nomeacao.nome}).`,
      `${d.por ? `Nomeação feita por ${d.por}` : 'Nomeação feita'}, em ${diaBr(d.em)}.`,
    ].join('\n\n'),
  };
}

/** A PESSOA DA PREVENÇÃO: nomear com o PIN, com o papel em Documentos na mesma transação, e o curso de 12 horas dela. */
@Injectable()
export class SaudeNomeacaoService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly auditoria: AuditoriaService,
    private readonly pin: SaudePinService,
  ) {}

  async nomear(u: AuthUser, unidade: string | null, loja: string, corpo: unknown, agora = new Date()): Promise<AnotadoNaLoja> {
    exigirDisponivel();
    exigirQueGrave(u);
    const d = lerPelaPorta(NomearDto, corpo);
    const dita = { pessoa: d.pessoa.toLowerCase(), de: d.de, pedido: d.pedido };
    const aberta = await abrirLoja(this.db, u, unidade, loja, agora);
    // O toque que a rede repetiu não gasta outra vez o PIN, e o que não pode ser não chega a pedi-lo.
    if (await this.mesmoToque(this.db, u, aberta.l, dita)) return { feito: 'Já estava anotado.', repetido: true, anotacao: null, loja: lojaParaEla(u, aberta) };
    this.conferir(u, aberta.l, dita, d.versao);
    await this.pin.conferir(u, 'nomeacao', d.pin);
    return naLoja(this.db, u, unidade, loja, agora, async (tx, l) => {
      const ja = await this.mesmoToque(tx, u, l, dita);
      if (ja) return { feito: 'Já estava anotado.', repetido: true, anotacao: ja };
      const { x, ate } = this.conferir(u, l, dita, d.versao);
      const quem = quemFaz(u);
      const papel = papelDaNomeacao({ loja: l.loja.nome, nome: x.p.nome, funcao: x.p.funcao, de: dita.de, ate, por: quem.nome, em: dataNoFusoDaLoja(agora, l.fuso) });
      const documentos = new DocumentoService(tx as DrizzleDB);
      const { id: documentoId } = await documentos.create(u.tenantId, { unidadeId: l.loja.id!, tipo: 'outro', titulo: papel.titulo, escopo: l.loja.nome, conteudo: { texto: papel.texto } });
      await documentos.publicar(u.tenantId, documentoId);
      // O curso que ela já fez continua valendo na nomeação seguinte.
      const [nova] = linhas(
        await tx.execute(sql`
          insert into sst_nomeacao (tenant_id, unidade_id, colaborador_id, de, treino_em, documento_id, pedido, anotado_por, anotado_por_nome)
          select ${u.tenantId}::uuid, ${l.loja.id}::uuid, ${x.p.id}::uuid, ${dita.de}::date,
                 (select max(o.treino_em) from sst_nomeacao o where o.tenant_id = ${u.tenantId}::uuid and o.colaborador_id = ${x.p.id}::uuid and o.desfeito_em is null),
                 ${documentoId}::uuid, ${dita.pedido}::uuid, ${quem.id}::uuid, ${quem.nome}
          returning id::text as id`),
      );
      await anotar(this.auditoria, tx, u, 'nomeacao', { pessoa: x.p.nome, de: dita.de, ate }, { colaboradorId: x.p.id, unidadeId: l.loja.id });
      return { feito: `${x.p.nome} é a pessoa da prevenção até ${diaBr(ate)}. Falta confirmar que leu.`, anotacao: nova.id };
    });
  }

  /** O dia do curso de 12 horas. O dia novo entra no lugar do anterior. */
  async treino(u: AuthUser, unidade: string | null, loja: string, nomeacao: string, corpo: unknown, agora = new Date()): Promise<AnotadoNaLoja> {
    exigirDisponivel();
    exigirQueGrave(u);
    const { dia } = lerPelaPorta(TreinoDaPrevencaoDto, corpo);
    return naLoja(this.db, u, unidade, loja, agora, async (tx, l) => {
      const n = this.aDeAgora(l, nomeacao);
      const { hoje } = l.loja;
      if (n.treinoEm === dia) return { feito: 'Já estava anotado.', repetido: true };
      conferirDia(dia, { de: somarDias(somarMeses(hoje, -LOJA.mesesDoTreinoDaPrevencao), 1), ate: hoje });
      await tx.execute(sql`update sst_nomeacao set treino_em = ${dia}::date where id = ${n.id}::uuid and tenant_id = ${u.tenantId}::uuid`);
      await anotar(this.auditoria, tx, u, 'treino_da_prevencao', { pessoa: n.nome, dia }, { colaboradorId: n.colaboradorId, unidadeId: l.loja.id });
      return { feito: `Anotado. Vale até ${diaBr(somarMeses(dia, LOJA.mesesDoTreinoDaPrevencao))}.` };
    });
  }

  /** "Nomeei errado": a nomeação sai, e o papel dela também. Volta a valer a de antes, se havia uma. */
  async desfazer(u: AuthUser, unidade: string | null, loja: string, nomeacao: string, corpo: unknown, agora = new Date()): Promise<AnotadoNaLoja> {
    exigirDisponivel();
    exigirQueGrave(u);
    exigirCorpoVazio(corpo);
    const id = uuidOuNada(nomeacao);
    return naLoja(this.db, u, unidade, loja, agora, async (tx, l) => {
      const [ja] = linhas(
        await tx.execute(sql`select 1 from sst_nomeacao where id = ${id}::uuid and tenant_id = ${u.tenantId}::uuid and unidade_id = ${l.loja.id}::uuid and desfeito_em is not null`),
      );
      if (ja) return { feito: 'Já estava desfeito.', repetido: true };
      const n = this.aDeAgora(l, nomeacao);
      const quem = quemFaz(u);
      await tx.execute(sql`update sst_nomeacao set desfeito_em = clock_timestamp(), desfeito_por = ${quem.id}::uuid, desfeito_por_nome = ${quem.nome} where id = ${n.id}::uuid`);
      if (n.documentoId) await new DocumentoService(tx as DrizzleDB).remove(u.tenantId, n.documentoId);
      await anotar(this.auditoria, tx, u, 'nomeacao_desfeita', { pessoa: n.nome, de: n.de }, { colaboradorId: n.colaboradorId, unidadeId: l.loja.id });
      return { feito: n.documentoId ? 'Desfeito. O papel saiu de Documentos.' : 'Desfeito.' };
    });
  }

  private aDeAgora(l: LojaLida, nomeacao: string) {
    if (l.nomeacao?.id !== String(nomeacao).toLowerCase()) throw naoAchei('Esta nomeação não é mais a de agora. Abra de novo.', 'ANOTACAO_NAO_ENCONTRADA');
    return l.nomeacao;
  }

  /** A pessoa é da loja, quem nomeia pode mexer nela, e o período é o que a tela mostrou. */
  private conferir(u: AuthUser, l: LojaLida, d: { pessoa: string; de: string }, versao: string) {
    conferirVersaoDaLoja(u, l, versao);
    if (l.conta.pessoas >= LOJA.pessoasDaComissao) throw conflito(`Com ${LOJA.pessoasDaComissao} pessoas ou mais, a loja elege uma comissão no lugar da pessoa nomeada.`, 'COMISSAO');
    const x = pessoaDaLoja(l, d.pessoa);
    exigirQueMexa(u, { id: x.p.id, nivel: x.nivel });
    const { de, ate } = proximaNomeacao(l.nomeacao, l.loja.hoje);
    if (d.de !== de) throw conflito(`A nomeação agora começa em ${diaBr(de)}. Nada foi gravado: confira de novo.`, 'LOJA_MUDOU', { loja: lojaParaEla(u, { l, lojas: [] }) });
    return { x, ate };
  }

  private async mesmoToque(ex: Executor, u: AuthUser, l: LojaLida, d: { pessoa: string; de: string; pedido: string }): Promise<string | null> {
    const [ja] = linhas(
      await ex.execute(sql`
        select id::text as id, unidade_id::text as loja, colaborador_id::text as pessoa, to_char(de, 'YYYY-MM-DD') as de, anotado_por::text as por from sst_nomeacao
         where tenant_id = ${u.tenantId}::uuid and pedido = ${d.pedido}::uuid limit 1`),
    );
    if (!ja) return null;
    if (ja.loja !== l.loja.id || ja.pessoa !== d.pessoa || ja.de !== d.de || ja.por !== quemFaz(u).id) throw pedidoUsado();
    return ja.id;
  }
}
