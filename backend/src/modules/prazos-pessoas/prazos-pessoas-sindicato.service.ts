import { isDeepStrictEqual } from 'node:util';
import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { lerPelaPorta } from '../convocacao/dto/oferta.dto';
import { semDadoDePessoa } from '../vencimentos/leitor/dado-de-pessoa';
import { leitorLigado } from '../vencimentos/leitor/leitor.regras';
import { lerItensDigitados, type ItemDigitado } from './convencao';
import { convencaoDaLoja, lerConvencoes, lerPapeisDeConvencao, type ConvencaoLida } from './convencao.leitura';
import { lerHistoricoDaConvencao, type Historico } from './detalhes-da-gaveta';
import { ConferirConvencaoDto, GuardarConvencaoDto, MudarConvencaoDto, PassoDaConvencaoDto } from './dto/prazos-pessoas.dto';
import type { PassoDaConvencao } from './eventos-dos-prazos';
import { doMesmoToque, gravarEvento, pedidoUsado } from './eventos.gravacao';
import type { DataDaGaveta, Topo } from './gaveta-do-prazo';
import { ondeVale } from './linhas-dos-prazos';
import {
  anotar, conflito, ehPresidente, exigirDisponivel, exigirPresidente, linhas, listaPg, naoAchei, naVezDaEmpresa, oQueVe, quemFaz, recusa, UUID, type Executor,
} from './prazos-pessoas.comum';
import { lerLojas, lerPisos, type Lojas } from './prazos-pessoas.leitura';
import { lerODia } from './prazos-pessoas.service';
import {
  datasNaFicha, faixasDaConvencao, fichaDaConvencao, gruposDoFormulario, itemNaTela, oQueMaisElaManda, salariosContraOPiso, type GrupoDoFormulario, type ItemNaTela, type PisoNaTela,
} from './sindicato';
import { nomes, ONDE } from './textos';

// A CONVENÇÃO DO SINDICATO (DP-9): guardar, mudar, conferir campo a campo, anotar que a contabilidade confirmou e tirar. O que o leitor de
// documentos tirou do papel mora em Vencimentos; aqui ficam o papel escolhido, as lojas, o que foi digitado e quem conferiu. Nada dela
// vale para as contas antes da conferência, e o piso só muda em Pessoas › Contratação, com o "sim" do presidente.
//
// Só o presidente grava. A gerência lê a da loja dela: o que ela manda na rotina, sem nada em reais.

export interface ConvencaoNaTela {
  id: string;
  nome: string;
  versao: string;
  lojas: { ids: string[]; texto: string };
  conferida: boolean;
  confirmada: boolean;
  faixas: Topo[];
  ficha: ItemNaTela[];
  datas: DataDaGaveta[];
  /** Nula para quem não vê valores. */
  pisos: PisoNaTela[] | null;
  mais: ItemNaTela[];
  /** O papel guardado em Vencimentos: só o presidente o abre. */
  papel: { id: string; nome: string; temArquivo: boolean; pdf: boolean } | null;
  /** Tudo o que ela diz, para conferir campo a campo, e o que foi digitado, para mudar. */
  paraConferir: ItemNaTela[];
  digitados: ItemDigitado[];
  historico: Historico;
}
export interface FormularioDaConvencao {
  grupos: GrupoDoFormulario[];
  lojas: Array<{ id: string; nome: string; convencao: { id: string; nome: string } | null }>;
  /** Os papéis de convenção guardados em Vencimentos, com o que o leitor já tirou de cada um. `de`: a convenção que já usa o papel. */
  papeis: Array<{ id: string; nome: string; temArquivo: boolean; de: string | null; itens: ItemNaTela[] }>;
}
export interface SindicatoNaTela {
  hoje: string;
  comValores: boolean;
  podeMudar: boolean;
  /** O recado à contabilidade está ligado nos ajustes. */
  comRecado: boolean;
  leitorLigado: boolean;
  convencoes: ConvencaoNaTela[];
  semConvencao: Array<{ id: string; nome: string }>;
  /** Onde se anota o piso à mão. */
  ondeOsPisos: { texto: string; rota: string };
  formulario: FormularioDaConvencao | null;
}
export interface ConvencaoGravada {
  feito: true;
  repetido: boolean;
  id: string;
  sindicato: SindicatoNaTela;
}

class SindicatoMudou extends Error {}

interface Toque {
  acao: PassoDaConvencao;
  /** Nulo: é uma convenção nova. */
  id: string | null;
  versao: string | null;
  pedido: string;
  /** O mesmo toque de novo: o que está gravado é o que ele pede? Sem isto, basta ser a mesma ação. */
  igual?: (c: ConvencaoLida) => boolean;
}
interface Agora {
  c: ConvencaoLida | null;
  lojas: Lojas;
  hoje: string;
}

@Injectable()
export class PrazosPessoasSindicatoService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly auditoria: AuditoriaService,
  ) {}

  /** A convenção é da empresa: o presidente vê todas, seja qual for a loja escolhida em cima. A gerência, a da loja dela. */
  async ver(u: AuthUser, unidade: string | null, agora = new Date()): Promise<SindicatoNaTela> {
    exigirDisponivel();
    const pedida = await oQueVe(this.db, u, unidade);
    const { comValores } = pedida;
    const visao = { ...pedida, unidade: comValores ? null : pedida.unidade };
    const lojas = await lerLojas(this.db, u.tenantId, agora);
    const { hoje } = lojas.de(visao.unidade);
    const aparecem = visao.unidade ? lojas.todas.filter((l) => l.id === visao.unidade) : lojas.todas;
    const todas = await lerConvencoes(this.db, visao, lojas);
    const dela = (c: ConvencaoLida): boolean => pedida.unidade !== null && c.lojas.includes(pedida.unidade);
    const quais = visao.unidade ? todas.filter(dela) : [...todas].sort((a, b) => Number(dela(b)) - Number(dela(a)));
    const dia = comValores && quais.length ? await lerODia(this.db, visao, agora) : null;
    const pisos = dia ? await lerPisos(this.db, u.tenantId) : [];
    const pedem = new Set(dia?.linhas.filter((l) => l.tipo === 'piso').map((l) => l.colaboradorId!));

    const convencoes: ConvencaoNaTela[] = [];
    for (const c of quais) {
      const onde = { lojas: aparecem.filter((l) => c.lojas.includes(l.id!)).map((l) => l.nome), lojasDaEmpresa: aparecem.length };
      const daqui = dia?.equipe.pessoas.filter((x) => convencaoDaLoja(todas, x.loja.id, lojas)?.id === c.id) ?? [];
      convencoes.push({
        id: c.id, nome: c.nome, versao: c.versao, lojas: { ids: comValores ? c.lojas : aparecem.map((l) => l.id!).filter((id) => c.lojas.includes(id)), texto: ondeVale(onde) },
        conferida: c.conferida !== null, confirmada: c.confirmada !== null,
        faixas: faixasDaConvencao(c, onde, { id: u.colaboradorId, ehPresidente: ehPresidente(u) }, hoje),
        ficha: fichaDaConvencao(c, onde), datas: datasNaFicha(c.itens, hoje), pisos: dia ? salariosContraOPiso(c, daqui, pedem, pisos, hoje) : null, mais: oQueMaisElaManda(c.itens),
        papel: comValores && c.papel ? { id: c.papel.id, nome: c.papel.nome, temArquivo: c.papel.temArquivo, pdf: c.papel.pdf } : null,
        paraConferir: comValores ? c.itens.map(itemNaTela) : [], digitados: c.digitados,
        historico: await lerHistoricoDaConvencao(this.db, u, visao, c.id, hoje, agora),
      });
    }
    return {
      hoje, comValores, podeMudar: ehPresidente(u), comRecado: ehPresidente(u) && visao.ajustes.prepararRecado, leitorLigado: leitorLigado(), convencoes,
      semConvencao: aparecem.filter((l) => !todas.some((c) => c.lojas.includes(l.id!))).map((l) => ({ id: l.id!, nome: l.nome })),
      ondeOsPisos: ONDE.pisos, formulario: ehPresidente(u) ? await this.formulario(u.tenantId, lojas, todas) : null,
    };
  }

  private async formulario(tenantId: string, lojas: Lojas, todas: readonly ConvencaoLida[]): Promise<FormularioDaConvencao> {
    return {
      grupos: gruposDoFormulario(),
      lojas: lojas.todas.map((l) => {
        const c = todas.find((x) => x.lojas.includes(l.id!));
        return { id: l.id!, nome: l.nome, convencao: c ? { id: c.id, nome: c.nome } : null };
      }),
      papeis: (await lerPapeisDeConvencao(this.db, tenantId)).map((p) => ({ ...p, itens: p.itens.map(itemNaTela) })),
    };
  }

  async guardar(u: AuthUser, unidade: string | null, corpo: unknown, agora = new Date()): Promise<ConvencaoGravada> {
    this.exigir(u);
    return this.salvar(u, unidade, null, null, lerPelaPorta(GuardarConvencaoDto, corpo), agora);
  }

  async mudar(u: AuthUser, unidade: string | null, convencao: string, corpo: unknown, agora = new Date()): Promise<ConvencaoGravada> {
    this.exigir(u);
    const id = idDaConvencao(convencao);
    const d = lerPelaPorta(MudarConvencaoDto, corpo);
    return this.salvar(u, unidade, id, d.versao, d, agora);
  }

  private async salvar(u: AuthUser, unidade: string | null, id: string | null, versao: string | null, d: GuardarConvencaoDto, agora: Date): Promise<ConvencaoGravada> {
    const nome = semDadoDePessoa(d.nome.replace(/\s+/g, ' ').trim());
    if (!nome) throw recusa('Dê um nome à convenção. Exemplo: Convenção do Rio.', 'NOME_FALTA');
    const papel = d.papelId?.toLowerCase() ?? null;
    const lojasDitas = d.lojas.map((x) => x.toLowerCase());
    const mesmas = (l: readonly string[]): boolean => l.length === lojasDitas.length && lojasDitas.every((x) => l.includes(x));
    // O dia só serve para saber se uma data digitada faz sentido: o da operação basta, antes de abrir a vez.
    const itens = lerItensDigitados(d.itens, (await lerLojas(this.db, u.tenantId, agora)).de(null).hoje);
    if ('erro' in itens) throw recusa(itens.erro, 'ITEM_INVALIDO');
    const igual = (c: ConvencaoLida): boolean => c.nome === nome && (c.papel?.id ?? null) === papel && mesmas(c.lojas) && isDeepStrictEqual(c.digitados, itens.itens);

    return this.fazer(u, unidade, { acao: id ? 'mudou' : 'guardou', id, versao, pedido: d.pedido, igual }, agora, async (tx, { c, lojas, hoje }) => {
      const escolhidas = lojas.todas.filter((l) => lojasDitas.includes(l.id!));
      if (escolhidas.length !== lojasDitas.length) throw recusa('Uma das lojas marcadas não é mais da empresa. Atualize a tela.', 'LOJA_INVALIDA');
      if (papel) {
        const achado = (await lerPapeisDeConvencao(tx, u.tenantId)).find((p) => p.id === papel);
        if (!achado) throw naoAchei('Este papel não está mais em Vencimentos.', 'PAPEL_NAO_ENCONTRADO');
        if (achado.de && achado.de !== c?.id) throw conflito('Este papel já é o de outra convenção guardada aqui.', 'PAPEL_DE_OUTRA');
      }
      const quem = quemFaz(u);
      const corpo = JSON.stringify(itens.itens);
      // A contabilidade confirmou aquele papel, para aquelas lojas: outro papel ou mais uma loja pedem a confirmação de novo.
      const confirmaDeNovo = c !== null && ((c.papel?.id ?? null) !== papel || lojasDitas.some((x) => !c.lojas.includes(x)));
      const [gravada] = linhas(
        c
          ? await tx.execute(sql`
              update prazo_pessoa_convencao
                 set nome = ${nome}, papel_id = ${papel}::uuid, itens = ${corpo}::jsonb, atualizado_em = clock_timestamp(), atualizado_por = ${quem.id}::uuid, atualizado_por_nome = ${quem.nome}
                     ${confirmaDeNovo ? sql`, confirmada_em = null, confirmada_por = null, confirmada_por_nome = null` : sql``}
               where id = ${c.id}::uuid and tenant_id = ${u.tenantId}::uuid and apagada_em is null
              returning id::text as id`)
          : await tx.execute(sql`
              insert into prazo_pessoa_convencao (tenant_id, nome, papel_id, itens, guardada_em, criado_por, criado_por_nome, atualizado_por, atualizado_por_nome)
              values (${u.tenantId}::uuid, ${nome}, ${papel}::uuid, ${corpo}::jsonb, ${hoje}::date, ${quem.id}::uuid, ${quem.nome}, ${quem.id}::uuid, ${quem.nome})
              returning id::text as id`),
      );
      const de = sql`${gravada.id}::uuid`;
      const marcadas = sql`${listaPg(lojasDitas)}::uuid[]`;
      await tx.execute(sql`delete from prazo_pessoa_convencao_loja where tenant_id = ${u.tenantId}::uuid and convencao_id = ${de} and unidade_id <> all(${marcadas})`);
      // Uma loja segue uma convenção só: a que estava em outra passa para esta.
      await tx.execute(sql`
        insert into prazo_pessoa_convencao_loja (unidade_id, tenant_id, convencao_id)
        select x, ${u.tenantId}::uuid, ${de} from unnest(${marcadas}) x
        on conflict (unidade_id) do update set convencao_id = excluded.convencao_id, desde = clock_timestamp()
          where prazo_pessoa_convencao_loja.convencao_id <> excluded.convencao_id`);
      return { id: gravada.id, detalhe: { nome, lojas: escolhidas.map((l) => l.nome), comPapel: papel !== null, itens: itens.itens.map((i) => i.chave) } };
    });
  }

  /** "Conferi tudo": vale para o que está escrito agora, e só com todos os itens marcados. */
  async conferir(u: AuthUser, unidade: string | null, convencao: string, corpo: unknown, agora = new Date()): Promise<ConvencaoGravada> {
    this.exigir(u);
    const id = idDaConvencao(convencao);
    const { versao, pedido, conferidos } = lerPelaPorta(ConferirConvencaoDto, corpo);
    return this.fazer(u, unidade, { acao: 'conferiu', id, versao, pedido }, agora, async (tx, { c }) => {
      const { itens, resumo, nome } = c!;
      if (!itens.length) throw conflito('Preencha a convenção antes de conferir.', 'SEM_ITENS');
      const faltam = itens.filter((i) => !conferidos.includes(i.chave));
      if (faltam.length) throw recusa(`Falta conferir: ${nomes(faltam.map((i) => i.rotulo), 5)}.`, 'FALTA_CONFERIR');
      if (conferidos.length !== itens.length) throw recusa('Há um item que esta convenção não tem. Atualize a tela.', 'FALTA_CONFERIR');
      const quem = quemFaz(u);
      await tx.execute(sql`
        update prazo_pessoa_convencao
           set conferida_em = ${agora.toISOString()}::timestamptz, conferida_por = ${quem.id}::uuid, conferida_por_nome = ${quem.nome}, conferida_resumo = ${resumo}, atualizado_em = clock_timestamp()
         where id = ${id}::uuid and tenant_id = ${u.tenantId}::uuid`);
      return { id, detalhe: { nome, itens: itens.length } };
    });
  }

  /** A contabilidade respondeu que é esta: quem anota é o presidente. */
  async confirmada(u: AuthUser, unidade: string | null, convencao: string, corpo: unknown, agora = new Date()): Promise<ConvencaoGravada> {
    this.exigir(u);
    const id = idDaConvencao(convencao);
    const { versao, pedido } = lerPelaPorta(PassoDaConvencaoDto, corpo);
    return this.fazer(u, unidade, { acao: 'confirmou', id, versao, pedido }, agora, async (tx, { c }) => {
      if (!c!.lojas.length) throw conflito('Marque primeiro em quais lojas ela vale.', 'SEM_LOJA');
      if (c!.confirmada) throw conflito('Já está anotado que a contabilidade confirmou.', 'JA_CONFIRMADA');
      const quem = quemFaz(u);
      await tx.execute(sql`
        update prazo_pessoa_convencao
           set confirmada_em = ${agora.toISOString()}::timestamptz, confirmada_por = ${quem.id}::uuid, confirmada_por_nome = ${quem.nome}, atualizado_em = clock_timestamp()
         where id = ${id}::uuid and tenant_id = ${u.tenantId}::uuid`);
      return { id, detalhe: { nome: c!.nome } };
    });
  }

  /** Sai daqui e das contas. O papel continua em Vencimentos, e o piso que o presidente anotou, na Contratação. */
  async apagar(u: AuthUser, unidade: string | null, convencao: string, corpo: unknown, agora = new Date()): Promise<ConvencaoGravada> {
    this.exigir(u);
    const id = idDaConvencao(convencao);
    const { versao, pedido } = lerPelaPorta(PassoDaConvencaoDto, corpo);
    return this.fazer(u, unidade, { acao: 'apagou', id, versao, pedido }, agora, async (tx, { c, lojas }) => {
      const quem = quemFaz(u);
      await tx.execute(sql`delete from prazo_pessoa_convencao_loja where tenant_id = ${u.tenantId}::uuid and convencao_id = ${id}::uuid`);
      await tx.execute(sql`
        update prazo_pessoa_convencao set apagada_em = ${agora.toISOString()}::timestamptz, atualizado_em = clock_timestamp(), atualizado_por = ${quem.id}::uuid, atualizado_por_nome = ${quem.nome}
         where id = ${id}::uuid and tenant_id = ${u.tenantId}::uuid`);
      return { id, detalhe: { nome: c!.nome, lojas: lojas.todas.filter((l) => c!.lojas.includes(l.id!)).map((l) => l.nome) } };
    });
  }

  private exigir(u: AuthUser): void {
    exigirDisponivel();
    exigirPresidente(u);
  }

  /** Na vez da empresa: o mesmo toque de novo, a versão que a pessoa viu e só então a gravação, o histórico e a trilha. */
  private async fazer(
    u: AuthUser, unidade: string | null, t: Toque, agora: Date, gravar: (tx: Executor, a: Agora) => Promise<{ id: string; detalhe: Record<string, unknown> }>,
  ): Promise<ConvencaoGravada> {
    try {
      const { id, repetido } = await naVezDaEmpresa(this.db, u.tenantId, async (tx) => {
        const lojas = await lerLojas(tx, u.tenantId, agora);
        const abrir = async (qual: string): Promise<ConvencaoLida | null> => (await lerConvencoes(tx, { tenantId: u.tenantId, comValores: true }, lojas, qual))[0] ?? null;
        const e = await doMesmoToque(tx, u, t.pedido);
        if (e) {
          const dele = e.chave.split(':')[1];
          if (e.tipo !== 'convencao' || e.acao !== t.acao || (t.id && t.id !== dele)) throw pedidoUsado();
          const c = t.igual ? await abrir(dele) : null;
          if (t.igual && !(c && t.igual(c))) throw pedidoUsado();
          return { id: dele, repetido: true };
        }
        const c = t.id ? await abrir(t.id) : null;
        if (t.id && !c) throw naoAchei('Esta convenção não está mais guardada.', 'CONVENCAO_NAO_ENCONTRADA');
        if (c && c.versao !== t.versao) throw new SindicatoMudou('A convenção mudou depois que você abriu. Nada foi gravado: confira de novo.');
        const { hoje } = lojas.de(null);
        const { id: gravada, detalhe } = await gravar(tx, { c, lojas, hoje });
        await gravarEvento(tx, u, { tipo: 'convencao', chave: `convencao:${gravada}`, acao: t.acao, convencaoId: gravada, dia: hoje, pedido: t.pedido });
        await anotar(this.auditoria, tx, u, `convencao_${t.acao}`, detalhe);
        return { id: gravada, repetido: false };
      });
      return { feito: true, repetido, id, sindicato: await this.ver(u, unidade, agora) };
    } catch (e) {
      if (!(e instanceof SindicatoMudou)) throw e;
      throw conflito(e.message, 'SINDICATO_MUDOU', { sindicato: await this.ver(u, unidade, agora) });
    }
  }
}

function idDaConvencao(v: unknown): string {
  const id = String(v ?? '').toLowerCase();
  if (!UUID.test(id)) throw naoAchei('Esta convenção não está mais guardada.', 'CONVENCAO_NAO_ENCONTRADA');
  return id;
}
