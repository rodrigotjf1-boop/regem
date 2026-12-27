import { Inject, Injectable } from '@nestjs/common';
import { and, eq, sql } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { repetirNoImpasse } from '../../common/repetir-no-impasse';
import { DRIZZLE, type DrizzleDB } from '../../db/drizzle.module';
import { fichaTecnica, produto } from '../../db/schema';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { conflito, type Executor, linhas, naoAchei, recusar, UUID } from '../cozinha/cozinha.comum';
import { estadoDaTela } from '../cozinha/estado-da-tela';
import type { FonteDoPrazo, PrazoDaEtiquetaDto } from './dto/prazo-da-etiqueta.dto';
import { fichaViva, produtoVivo } from './etiqueta-validade.service';
import {
  conferirPrazo,
  DICA_DA_TROCA,
  emDias,
  type EtiquetaDoCadastro,
  etiquetaGravada,
  etiquetaParaGravar,
  faixaDaEtiqueta,
  fontesDosPrazos,
  type LinhaDoPrazo,
  linhaDoPrazo,
  OPCOES_DE_TIPO,
  type PrazoConferido,
  type UsoDaEtiqueta,
} from './prazo-da-etiqueta';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O PRAZO DA ETIQUETA CONTRA O MÁXIMO DO ESTADO, com o banco (fase S2 da "Segurança dos alimentos", SA-7). A conta é a de
// `prazo-da-etiqueta.ts`; aqui se lê o cadastro e se grava a troca que a pessoa confirmou. Roda igual na nuvem e no servidor da loja.
//
// NADA AQUI TRAVA A IMPRESSÃO: a geração (`EtiquetaValidadeService.criar`) não pergunta por este serviço. Quem avisa é a tela.
//
// O PRAZO É DO CADASTRO DA EMPRESA (o produto e a ficha valem para todas as lojas); o máximo é o do estado da loja escolhida.

export interface PrazoNaTela extends LinhaDoPrazo {
  fonte: FonteDoPrazo;
  id: string;
  nome: string;
}

/** O produto ou a ficha, com os dois prazos que a geração usa. */
interface Cadastro {
  fonte: FonteDoPrazo;
  id: string;
  nome: string;
  etiqueta: EtiquetaDoCadastro;
  dias: Record<UsoDaEtiqueta, number | null>;
  /** Comprado pronto (sem ficha, ligado a um insumo que não é feito aqui): fechado, a data é a do fabricante. */
  compradoPronto: boolean;
}

const USOS: readonly UsoDaEtiqueta[] = ['fechado', 'aberto'];
const numero = (v: unknown): number | null => (v === null || v === undefined ? null : Number(v));
/** Quem pede atenção vem primeiro; depois, o que passaria do prazo se fosse o que o nome lembra. */
const ordem = (p: LinhaDoPrazo): number => (p.pedeAtencao ? 0 : p.sugestao?.passa ? 1 : 2);
const alfabetica = new Intl.Collator('pt-BR', { sensitivity: 'base', numeric: true });

@Injectable()
export class PrazosDaEtiquetaService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly auditoria: AuditoriaService,
  ) {}

  /** O que a lista (Estoque › Etiquetas e Cadastros › Cardápio) e a gaveta de gerar mostram, já em texto. */
  async ler(tenantId: string, atual: string | null) {
    const { uf, hoje } = await estadoDaTela(this.db, tenantId, atual, 'etiqueta_pronta');
    const cadastros = await this.cadastros(this.db, tenantId);
    const { lojas, avisar } = await this.ajuste(tenantId, atual);
    const conferidos: PrazoConferido[] = [];
    const prazos: PrazoNaTela[] = [];
    for (const c of cadastros)
      for (const uso of USOS) {
        if (c.dias[uso] === null) continue;
        const { conferido, linha } = linhaDoPrazo(c.nome, { dias: c.dias[uso], uso, etiqueta: c.etiqueta, uf, hoje, compradoPronto: c.compradoPronto });
        conferidos.push(conferido);
        prazos.push({ fonte: c.fonte, id: c.id, nome: c.nome, ...linha });
      }
    prazos.sort((a, b) => ordem(a) - ordem(b) || alfabetica.compare(a.nome, b.nome) || (a.fonte < b.fonte ? 1 : a.fonte > b.fonte ? -1 : 0) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0) || USOS.indexOf(a.uso) - USOS.indexOf(b.uso));
    return {
      faixa: { ...faixaDaEtiqueta(conferidos, uf, hoje), fontes: fontesDosPrazos(conferidos) },
      /** O ajuste "Avisar na impressão da etiqueta". A lista mostra sempre; só o aviso da hora de imprimir obedece a ele. */
      avisarAoImprimir: avisar,
      /** Com mais de uma loja, a troca vale para todas, e a tela diz isso. */
      variasLojas: lojas > 1,
      opcoesDeTipo: OPCOES_DE_TIPO,
      dicaDaTroca: DICA_DA_TROCA,
      prazos,
    };
  }

  /** A mudança que a pessoa confirmou: o prazo proposto, "é do fabricante" ou o tipo da comida. Vale para as próximas etiquetas. */
  async mudar(u: AuthUser, atual: string | null, fonte: FonteDoPrazo, id: string, dto: PrazoDaEtiquetaDto) {
    if ([dto.para, dto.fabricante, dto.tipo].filter((v) => v !== undefined).length !== 1) recusar('Mande uma mudança por vez: o prazo, "é do fabricante" ou o tipo da comida.', 'CORPO_INVALIDO');
    const doPrazo = dto.tipo === undefined;
    if (doPrazo ? dto.uso === undefined || dto.de === undefined : dto.uso !== undefined || dto.de !== undefined)
      recusar(doPrazo ? 'Diga de qual prazo se trata (fechado ou aberto) e quantos dias a tela mostrou.' : 'O tipo da comida vale para os dois prazos: mande só o tipo.', 'CORPO_INVALIDO');
    await repetirNoImpasse(() =>
      this.db.transaction(async (tx) => {
        const c = await this.travado(tx, u.tenantId, fonte, id);
        const uso = dto.uso as UsoDaEtiqueta;
        if (doPrazo && c.dias[uso] !== dto.de)
          throw conflito(
            c.dias[uso] === null ? `O prazo de "${c.nome}" foi tirado do cadastro enquanto você olhava.` : `O prazo de "${c.nome}" mudou enquanto você olhava: agora são ${emDias(c.dias[uso] as number)}. Confira e tente de novo.`,
            'PRAZO_MUDOU',
            { dias: c.dias[uso] },
          );
        const etiqueta: EtiquetaDoCadastro = { tipo: c.etiqueta.tipo, fabricante: { ...c.etiqueta.fabricante } };
        const patch: Record<string, unknown> = {};
        if (dto.tipo !== undefined) etiqueta.tipo = dto.tipo;
        else if (dto.fabricante !== undefined) etiqueta.fabricante[uso] = dto.fabricante ? (dto.de as number) : null;
        else {
          // Só o número que o Regem propõe para esta loja, agora: esta porta encurta o prazo até o máximo, e não é outro cadastro de prazo.
          const { uf, hoje } = await estadoDaTela(tx as unknown as Executor, u.tenantId, atual, 'etiqueta_pronta');
          const { mudarPara } = conferirPrazo({ dias: c.dias[uso], uso, etiqueta: c.etiqueta, uf, hoje, compradoPronto: c.compradoPronto });
          if (mudarPara !== dto.para)
            throw conflito(mudarPara === null ? `O prazo de "${c.nome}" já está dentro do máximo. Confira na lista.` : `O máximo para "${c.nome}" agora é de ${emDias(mudarPara)}. Confira e tente de novo.`, 'MAXIMO_MUDOU', { mudarPara });
          patch[fonte === 'ficha' && uso === 'fechado' ? 'validadeDias' : uso === 'fechado' ? 'validadeFechadoDias' : 'validadeAbertoDias'] = dto.para;
          etiqueta.fabricante[uso] = null;
        }
        const tabela: any = fonte === 'produto' ? produto : fichaTecnica;
        await tx
          .update(tabela)
          .set({ ...patch, etiqueta: etiquetaParaGravar(etiqueta), updatedAt: new Date() })
          .where(and(eq(tabela.id, c.id), eq(tabela.tenantId, u.tenantId)));
        await this.auditoria.registrarNaTransacao(tx, {
          tenantId: u.tenantId,
          atorId: u.colaboradorId,
          atorPerfil: u.categoria,
          tipo: 'estoque',
          acao: 'mudou_prazo_da_etiqueta',
          unidadeId: atual && UUID.test(atual) ? atual : null,
          entidadeTipo: fonte === 'produto' ? 'produto' : 'ficha_tecnica',
          entidadeId: c.id,
          detalhe: {
            nome: c.nome,
            ...(dto.tipo !== undefined ? { tipo: { antes: c.etiqueta.tipo, depois: dto.tipo } } : { uso, dias: { antes: dto.de, depois: dto.para ?? dto.de } }),
            ...(dto.fabricante !== undefined ? { fabricante: dto.fabricante } : {}),
          },
        });
      }),
    );
    return this.ler(u.tenantId, atual);
  }

  // ───────────────────────────────────────────── o banco ───────────────────────────────

  /** As colunas do produto, com o prazo fechado que a geração usa (`fonteDaGeracao`: o da etiqueta, senão o antigo). */
  private readonly doProduto = {
    id: produto.id,
    nome: produto.nome,
    fechado: sql<number | null>`coalesce(${produto.validadeFechadoDias}, ${produto.validadeDias})`,
    aberto: produto.validadeAbertoDias,
    etiqueta: produto.etiqueta,
    // As colunas do produto vão com o nome da tabela: dentro do `exists` há outras com o mesmo nome.
    compradoPronto: sql<boolean>`(produto.tipo <> 'combo' and produto.ficha_id is null and produto.item_id is not null
      and not exists (select 1 from item_estoque ie join ficha_tecnica f on f.id = ie.ficha_id and f.tenant_id = ie.tenant_id and f.deleted_at is null
                       where ie.id = produto.item_id and ie.tenant_id = produto.tenant_id))`,
  };
  private readonly daFicha = {
    id: fichaTecnica.id,
    nome: fichaTecnica.nome,
    fechado: fichaTecnica.validadeDias,
    aberto: fichaTecnica.validadeAbertoDias,
    etiqueta: fichaTecnica.etiqueta,
    compradoPronto: sql<boolean>`false`,
  };
  private cadastroDe(fonte: FonteDoPrazo, l: any): Cadastro {
    return {
      fonte,
      id: String(l.id),
      nome: String(l.nome),
      etiqueta: etiquetaGravada(l.etiqueta),
      dias: { fechado: numero(l.fechado), aberto: numero(l.aberto) },
      compradoPronto: l.compradoPronto === true,
    };
  }

  /** Os mesmos que a gaveta "Gerar etiqueta" oferece (`produtoVivo` e `fichaViva`, a régua da lista e da geração). */
  private async cadastros(ex: DrizzleDB, tenantId: string): Promise<Cadastro[]> {
    const produtos = await ex.select(this.doProduto).from(produto).where(and(eq(produto.tenantId, tenantId), produtoVivo()));
    const fichas = await ex.select(this.daFicha).from(fichaTecnica).where(and(eq(fichaTecnica.tenantId, tenantId), fichaViva()));
    return [...produtos.map((l) => this.cadastroDe('produto', l)), ...fichas.map((l) => this.cadastroDe('ficha', l))];
  }

  /** O cadastro com a linha travada até o fim da transação; o que saiu da lista enquanto a tela estava aberta é recusado com o motivo. */
  private async travado(tx: any, tenantId: string, fonte: FonteDoPrazo, id: string): Promise<Cadastro> {
    const [l] =
      fonte === 'produto'
        ? await tx
            .select({ ...this.doProduto, viva: sql<boolean>`coalesce((${produtoVivo()}), false)` })
            .from(produto)
            .where(and(eq(produto.id, id), eq(produto.tenantId, tenantId)))
            .for('no key update')
        : await tx
            .select({ ...this.daFicha, viva: sql<boolean>`coalesce((${fichaViva()}), false)` })
            .from(fichaTecnica)
            .where(and(eq(fichaTecnica.id, id), eq(fichaTecnica.tenantId, tenantId)))
            .for('no key update');
    if (!l) throw naoAchei(fonte === 'produto' ? 'Produto não encontrado.' : 'Ficha técnica não encontrada.', 'FONTE_NAO_ENCONTRADA');
    if (l.viva !== true) throw conflito(`"${l.nome}" não está mais na lista das etiquetas. Atualize a lista.`, 'FONTE_INDISPONIVEL');
    return this.cadastroDe(fonte, l);
  }

  /** O ajuste da loja escolhida; em "Todas as lojas", ligado se alguma avisa. Sem linha, o de fábrica (avisa). */
  private async ajuste(tenantId: string, atual: string | null): Promise<{ lojas: number; avisar: boolean }> {
    const escolhida = atual && UUID.test(atual) ? atual : null;
    const [l] = linhas(
      await this.db.execute(sql`
        select count(*)::int as lojas,
               coalesce(bool_or(coalesce(c.avisar_etiqueta, true)) filter (where ${escolhida}::uuid is null or u.id = ${escolhida}::uuid), true) as avisar
          from unidade u
          left join cozinha_config c on c.tenant_id = u.tenant_id and c.unidade_id = u.id
         where u.tenant_id = ${tenantId}::uuid and u.deleted_at is null`),
    );
    return { lojas: Number(l?.lojas ?? 0), avisar: l?.avisar !== false };
  }
}
