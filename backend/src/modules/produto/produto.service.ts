import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { and, eq, inArray, isNotNull, isNull, notInArray, sql } from 'drizzle-orm';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import {
  complemento,
  complementoItem,
  produtoComplemento,
  opcao,
  produto,
  produtoVariacao,
  produtoComboItem,
  produtoFaixaPreco,
  produtoSugestao,
  complementoGrupo,
  complementoOpcao,
  categoriaProduto,
  complementoDestinoProducao,
  opcaoDestinoProducao,
  produtoDestinoProducao,
  equipamento,
} from '../../db/schema';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { EdgeFlashSyncService } from '../sync/edge-flash-sync.service';
import { lojasAtivas, pausasPorProduto } from '../../common/pausa-loja';
import {
  ehTrava,
  emQueLojas,
  exigirLivreEmTodasAsLojas,
  exigirQueNaoEstejaTravado,
  ondeEstaTravado,
  opcoesDosForaDeVenda,
  produtosForaDeVenda,
  recusaForaDeVenda,
  sqlForaDeVendaEmTodas,
  sqlTrava,
  travaValeAqui,
} from '../../common/fora-de-venda';
import { conferirDestinosDeProducao, destinosDeProducaoConferidos } from '../../common/destino-producao';
import { FichasService } from '../fichas/fichas.service';
import { exigirUnidade, unidadeOuPadrao } from '../estoque/unidades';
import { arredondarEstoque, chaveUnidade, fatorParaEstoque, unidadesDoProduto } from '../../common/conversao-unidade';
import { exigirBooleano } from '../../common/exigir';
import { regraDaEtapa } from '../../common/adicionais';
import { alergenosDoProduto, lerMarcacaoDeAlergenos, seloQueContradiz, type MarcacaoDeAlergenos } from '../../common/alergenos';
import { lerAlergenosDoCardapio } from '../cardapio/alergenos-do-cardapio';
import { linhaDaConferencia } from '../cardapio/conferencia-dos-avisos';
import { type EstadoDaConferencia, estadoDaConferencia } from '../cardapio/estado-da-conferencia';
import { mudancaDasMarcas, marcasGravadas, recusarNaoPelosInsumos } from './avisos-do-produto';
import { origensForaDeVenda } from '../cardapio/opcao-fora-de-venda';
import { ifoodPeloOrzuniLigado, precoIfoodDoPedido } from '../../common/ifood-pelo-orzuni';
import { VERSAO_MINIMA_PRECOS_NA_99, preco99DoPedido, precosNa99Ligado } from '../../common/precos-na-99';
import { ehServidorLocal } from '../../common/modo';
import { lerAlcool, type Alcool } from '../../common/avisos-do-prato';
import { respostaGravada, type RespostaDaBebida } from '../../common/bebida-pela-internet';
import { codigosDoCadastro, mesmosCodigos, type Codigos, type CorrecaoFiscal } from '../../common/codigos-fiscais';
import { repetirNoImpasse } from '../../common/repetir-no-impasse';
import { AlvoIfood, RespostaEnvios, ehIdDoAlvo, enviosDoAlvo, enviosDoAlvoPelaNuvem } from '../orzuni/envios-do-alvo';
import { RespostaEnviosDa99, ehIdDoProduto99, enviosDa99, enviosDa99PelaNuvem } from '../integracoes/food99/food99-envios';
import { CreateCategoriaDto } from './dto/create-categoria.dto';
import { CreateProdutoDto } from './dto/create-produto.dto';
import {
  type CanalDePreco,
  exigirCanalDePausa,
  exigirCanalDePausaDoProduto,
  exigirCanalDePreco,
  exigirCanalDePrecoDaOpcao,
  exigirIdDaOpcao,
  exigirIdDoProduto,
  preco99DoCanal,
  precoCardapioDoCanal,
  precoDaOpcaoNoApp,
  precoDeVendaDoPedido,
  precoIfoodDoCanal,
  precoNoGrupoDoPedido,
} from './produto-canais';
import { conferirPrecoBalcao, precoCardapioDoPedido, recusaDaPromocaoNoCardapio } from '../../common/preco-do-canal';
import { fraseDosAtrasados, servidoresAtrasados } from '../../common/servidores-da-empresa';
import { codigoLimpo, codigosRecusados, lerTrocasDeCodigo, type RecusaDeCodigo, type TrocaDeCodigo } from './codigos-pdv';
import { agruparProdutosDosCombos, criarResolvedorDeCusto, type ParteDoCombo } from './custo-do-combo';
import { precoPromocionalDoPedido } from '../../common/preco-promocional';
import {
  categoriaExcluida,
  categoriasExtrasDosProdutos,
  conferirCategoriasExtrasLidas,
  FRASE_JUNTAR_SO_NA_NUVEM,
  lerListaDeCategorias,
  tirarPrincipalDasExtras,
  trocarCategoriasExtras,
  VERSAO_MINIMA_CATEGORIAS_EXTRAS,
} from './categorias-extras';
import { juntarCopia, lerParesParaJuntar } from './juntar-copias';

/** Quem fez a mudança (para a auditoria). */
type Ator = { id: string | null; perfil: string | null };
const duasCasas = (v: unknown): string | null => (v === null || v === undefined || v === '' ? null : Number(v).toFixed(2));

/** Os preços a mudar num produto. `visto`: o preço que a pessoa tinha na tela, em centavos; quem não o manda não confere (o lápis). */
export type PedidoDePrecos = { id: unknown; precos: readonly { canal: unknown; valor: unknown; visto?: number | null }[] };
export type PrecosConferidos = { id: string; pares: { canal: CanalDePreco; para: string | null; visto?: number | null }[] };
/** O que mudou de fato: o preço igual ao de hoje não está aqui. */
export type PrecosMudados = { id: string; nome: string; mudaram: { canal: CanalDePreco; de: string | null; para: string | null }[] };

/** A mudança de preço de uma variação que casou (mig 609), para a auditoria de → para. */
type MudancaDePrecoDaVariacao = { variacaoId: string; nome: string; canal: 'regem' | 'cardapio'; de: string | null; para: string | null };

const nomeDaVariacao = (s: unknown) => String(s ?? '').trim().toLowerCase();

/**
 * Casa as variações pedidas com as de hoje (V171): primeiro pelo `id` que a tela leu (da mesma lista), depois pelo nome (sem
 * diferença de maiúsculas e espaços) entre as que sobraram; cada uma casa com uma só. A pedida sem par é nova (`atual` nulo).
 */
export function casarVariacoes<A extends { id: string; nome: string }, P extends { id?: string | null; nome: string }>(
  atuais: readonly A[],
  pedidas: readonly P[],
): { pedida: P; atual: A | null }[] {
  const livres = new Map(atuais.map((a) => [a.id, a]));
  const pares: { pedida: P; atual: A | null }[] = pedidas.map((p) => {
    const a = p.id ? livres.get(p.id) : undefined;
    if (a) livres.delete(a.id);
    return { pedida: p, atual: a ?? null };
  });
  for (const par of pares) {
    if (par.atual) continue;
    const a = [...livres.values()].find((x) => nomeDaVariacao(x.nome) === nomeDaVariacao(par.pedida.nome));
    if (a) {
      livres.delete(a.id);
      par.atual = a;
    }
  }
  return pares;
}

// Linhas por INSERT na materialização (o Postgres aceita até 65.535 parâmetros por comando).
const LOTE_MATERIALIZAR = 1000;

/** O ajuste dos alérgenos que a tela manda (mig 454): null limpa; a marcação passa pela regra comum (fora da lista = 400). */
function ajusteDeAlergenos(v: Record<string, unknown> | null | undefined): MarcacaoDeAlergenos | null {
  if (v == null) return null;
  try {
    return lerMarcacaoDeAlergenos(v);
  } catch (e) {
    throw new BadRequestException((e as Error)?.message ?? 'Alérgenos inválidos.');
  }
}

/**
 * O teto de uma alteração em MASSA de opções (custo, exclusão): acima dele a lista é recusada com 400 ANTES de alterar (EST-R1-49,
 * V39) — antes o `slice(0, 5000)` cortava calado e a 5.001ª ficava intacta com "sucesso". A tela manda em lotes deste tamanho
 * (`frontend/src/lib/opcoes-em-massa.ts`, o mesmo número; o `check:estoque-telas` compara).
 */
export const OPCOES_MASSA_MAX = 5000;
const ID_DE_OPCAO = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Os ids DISTINTOS da alteração em massa, conferidos (lista de ids, no máximo `OPCOES_MASSA_MAX`) — senão 400, sem alterar nada. */
function idsDaMassaDeOpcoes(ids: unknown): string[] {
  if (ids === undefined || ids === null) return [];
  if (!Array.isArray(ids)) throw new BadRequestException('Mande a lista das opções escolhidas (ids).');
  const alvo = [...new Set(ids.filter((x) => x !== null && x !== undefined && x !== ''))];
  if (alvo.some((x) => typeof x !== 'string' || !ID_DE_OPCAO.test(x)))
    throw new BadRequestException('A lista tem um id de opção inválido. Nada foi alterado.');
  if (alvo.length > OPCOES_MASSA_MAX)
    throw new BadRequestException(
      `São ${alvo.length} opções; o limite por vez é ${OPCOES_MASSA_MAX}. Nada foi alterado — mande em partes de até ${OPCOES_MASSA_MAX}.`,
    );
  return alvo as string[];
}

/* eslint-disable @typescript-eslint/no-explicit-any */
@Injectable()
export class ProdutoService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly auditoria: AuditoriaService,
    private readonly flash: EdgeFlashSyncService,
    private readonly fichas: FichasService,
  ) {}

  // ----- iFood pelo Orzuni (mig 369) -----
  /** O direito `ifood_pelo_orzuni` está ligado nesta empresa? (a tela mostra os campos só assim) */
  ifoodPeloOrzuni(tenantId: string): Promise<boolean> {
    return ifoodPeloOrzuniLigado(this.db, tenantId);
  }

  /** Para os testes: o fetch da leitura pela nuvem no servidor da loja. */
  buscarNaNuvem: typeof fetch = fetch;

  /**
   * O "último envio ao iFood" do produto ou da opção, por loja (R2b; mig 370). A fila só existe na NUVEM: no servidor
   * da loja, pede à nuvem — sem conexão, a tela diz isso (V37). Direito desligado: lista vazia.
   */
  async ifoodEnvios(tenantId: string, alvo: AlvoIfood, refId: string): Promise<RespostaEnvios> {
    if (!ehIdDoAlvo(refId)) throw new BadRequestException('Item inválido.');
    if (!(await ifoodPeloOrzuniLigado(this.db, tenantId))) return { envios: [], semConexao: false };
    if (ehServidorLocal()) return enviosDoAlvoPelaNuvem(tenantId, alvo, refId, this.buscarNaNuvem);
    return { envios: await enviosDoAlvo(this.db, tenantId, alvo, refId), semConexao: false };
  }

  /**
   * Os campos do iFood que o pedido manda gravar. Ausente = não mexe (V16: a tela que regrava a opção inteira para
   * pausar não pode apagar o preço). Conferidos SEMPRE — valor inválido é recusado com o motivo — e só entram na
   * gravação com o direito ligado; desligado, ficam de fora em silêncio (a tela nem os mostra).
   */
  private async camposIfood(
    tenantId: string,
    dto: { precoIfood?: unknown; noIfood?: unknown },
    comMarcador: boolean,
  ): Promise<{ precoIfood?: string | null; noIfood?: boolean }> {
    const preco = precoIfoodDoPedido(dto?.precoIfood);
    const marcador = comMarcador && dto?.noIfood !== undefined ? exigirBooleano(dto.noIfood, 'noIfood') : undefined;
    if (preco === undefined && marcador === undefined) return {};
    if (!(await ifoodPeloOrzuniLigado(this.db, tenantId))) return {};
    const out: { precoIfood?: string | null; noIfood?: boolean } = {};
    if (preco !== undefined) out.precoIfood = preco;
    if (marcador !== undefined) out.noIfood = marcador;
    return out;
  }

  // ----- A 99 (mig 401; R3 F2) -----
  /** O direito `precos_na_99` está ligado nesta empresa? (a tela mostra os campos da 99 só assim) */
  precosNa99(tenantId: string): Promise<boolean> {
    return precosNa99Ligado(this.db, tenantId);
  }

  /**
   * O "último envio à 99" do produto, por loja (mig 402). A fila só existe na NUVEM: no servidor da loja, pede à nuvem
   * — sem conexão, a tela diz isso (V37). Direito desligado: lista vazia.
   */
  async food99Envios(tenantId: string, refId: string): Promise<RespostaEnviosDa99> {
    if (!ehIdDoProduto99(refId)) throw new BadRequestException('Produto inválido.');
    if (!(await precosNa99Ligado(this.db, tenantId))) return { envios: [], semConexao: false };
    if (ehServidorLocal()) return enviosDa99PelaNuvem(tenantId, refId, this.buscarNaNuvem);
    return { envios: await enviosDa99(this.db, tenantId, refId), semConexao: false };
  }

  /**
   * Os campos da 99 do PRODUTO que o pedido manda gravar (a regra dos do iFood): ausente = não mexe (V16); conferidos
   * SEMPRE — valor inválido é recusado com o motivo — e só entram na gravação com o direito `precos_na_99` ligado;
   * desligado, ficam de fora em silêncio (a tela nem os mostra).
   */
  private async campos99(
    tenantId: string,
    dto: { preco99?: unknown; na99?: unknown },
  ): Promise<{ preco99?: string | null; na99?: boolean }> {
    const preco = preco99DoPedido(dto?.preco99);
    const marcador = dto?.na99 !== undefined ? exigirBooleano(dto.na99, 'na99') : undefined;
    if (preco === undefined && marcador === undefined) return {};
    if (!(await precosNa99Ligado(this.db, tenantId))) return {};
    const out: { preco99?: string | null; na99?: boolean } = {};
    if (preco !== undefined) out.preco99 = preco;
    if (marcador !== undefined) out.na99 = marcador;
    return out;
  }

  // ----- Gestão do catálogo › Produtos e preços (R3 F1; regras em `produto-canais.ts`) -----

  /**
   * O preço de UM canal, com auditoria (de → para). `regem` = o preço de venda (balcão e cardápio digital); `ifood` = o
   * preço no iFood (só com o direito `ifood_pelo_orzuni`; o envio vai pela fila do Orzuni — o gatilho da mig 370/399 vê
   * a coluna mudar); `99food` = o preço na 99 (mig 401, só com o direito `precos_na_99`). Igual ao que está gravado: não
   * grava nem audita (`mudou: false`).
   */
  async precoDoCanal(tenantId: string, idBruto: string, canalBruto: unknown, valor: unknown, ator: Ator) {
    const id = exigirIdDoProduto(idBruto);
    const canal = exigirCanalDePreco(canalBruto);
    const para =
      canal === 'regem'
        ? precoDeVendaDoPedido(valor)
        : canal === 'cardapio'
          ? precoCardapioDoCanal(valor)
          : canal === 'ifood'
            ? precoIfoodDoCanal(valor)
            : preco99DoCanal(valor);
    if (canal === 'ifood' && !(await ifoodPeloOrzuniLigado(this.db, tenantId))) {
      throw new ConflictException('O iFood pelo Orzuni não está ligado nesta empresa: o preço do iFood não pode ser mudado pelo Regem.');
    }
    if (canal === '99food' && !(await precosNa99Ligado(this.db, tenantId))) {
      throw new ConflictException('O preço na 99 não está ligado nesta empresa: ele não pode ser mudado pelo Regem.');
    }
    // A coluna de cada canal (nome fixo, nunca vindo do pedido).
    const coluna = sql.raw(
      canal === 'regem' ? 'preco_venda' : canal === 'cardapio' ? 'preco_cardapio' : canal === 'ifood' ? 'preco_ifood' : 'preco_99',
    );
    // O preço e a promoção conferidos JUNTOS (PROMO-R1-04): baixar só o de venda abaixo da promoção deixava a vitrine em "de
    // R$ 15 por R$ 20" e o checkout cobrava os R$ 20. A conferência vai na própria gravação, com a linha travada. Desde a mig
    // 609 a promoção se mede contra o preço do CARDÁPIO DIGITAL (P-5): mudar o do balcão só pesa quando o do cardápio está em
    // branco; mudar o do cardápio pesa com o novo (ou, em branco, com o do balcão).
    const parValido =
      canal === 'regem'
        ? sql`and (antes.promo is null or antes.cardapio is not null or antes.promo < ${para}::numeric)`
        : canal === 'cardapio'
          ? sql`and (antes.promo is null or antes.promo < coalesce(${para}::numeric, antes.venda))`
          : sql``;
    const r: any = await this.db.execute(sql`
      with antes as (
        select id, nome, ${coluna}::text as de, preco_promocional as promo, preco_venda as venda, preco_cardapio as cardapio
          from produto where id = ${id} and tenant_id = ${tenantId} and deleted_at is null
         for update)
      update produto p
         set ${coluna} = ${para}::numeric,
             updated_at = now()
        from antes
       where p.id = antes.id
         and p.${coluna} is distinct from ${para}::numeric
         ${parValido}
      returning antes.nome, antes.de`);
    const [mudado] = r?.rows ?? r ?? [];
    if (!mudado) {
      // Nada gravado: o produto não existe (404), a promoção dele não é menor que o preço novo (400, com o motivo) ou o valor
      // é o mesmo (sem auditoria).
      const [existe] = await this.db
        .select({
          id: produto.id,
          precoVenda: produto.precoVenda,
          precoCardapio: produto.precoCardapio,
          precoPromocional: produto.precoPromocional,
        })
        .from(produto)
        .where(and(eq(produto.id, id), eq(produto.tenantId, tenantId), isNull(produto.deletedAt)));
      if (!existe) throw new NotFoundException('Produto não encontrado');
      const recusa =
        canal === 'regem'
          ? recusaDaPromocaoNoCardapio(para, existe.precoCardapio, existe.precoPromocional)
          : canal === 'cardapio'
            ? recusaDaPromocaoNoCardapio(existe.precoVenda, para, existe.precoPromocional)
            : null;
      if (recusa) throw new BadRequestException(recusa);
      return { canal, valor: para, mudou: false };
    }
    void this.flash.flashProdutos([id]);
    await this.auditoria.registrar({
      tenantId,
      atorId: ator.id,
      atorPerfil: ator.perfil,
      tipo: 'cadastro',
      acao: 'mudou_preco_do_canal',
      entidadeTipo: 'produto',
      entidadeId: id,
      // `preco_venda` é numeric sem escala ("39.9"): o "de" sai com 2 casas, como o "para".
      detalhe: { nome: mudado.nome, canal, de: duasCasas(mudado.de), para },
    });
    return { canal, valor: para, mudou: true };
  }

  /**
   * Os preços de VÁRIOS canais do mesmo produto numa gravação só (3ª revisão de 22/12/2026, achados 3 e 4): o Mister com "30 no
   * balcão e 35 no cardápio digital". Tudo ou nada (V118): a linha travada, o par balcão × cardápio conferido no ESTADO FINAL pela
   * MESMA função da edição na tela (`recusaDaPromocaoNoCardapio`, V74) — nunca canal a canal contra o estado do meio, que recusava
   * um par válido (o balcão abaixo da promoção com o cardápio indo para cima dela) ou deixava o balcão gravado com o cardápio
   * recusado —, e uma instrução só grava todos. Cada valor e cada canal conferidos como na `precoDoCanal` (a mesma regra da rota
   * da Gestão); qualquer recusa (400 com o motivo, 404, 409 do canal desligado) não grava nada. Audita o "de → para" de cada canal
   * que mudou, como a `precoDoCanal`. Devolve os canais gravados (o igual ao de hoje não grava nem audita).
   */
  async precosDosCanais(
    tenantId: string,
    idBruto: string,
    pedidos: readonly { canal: unknown; valor: unknown }[],
    ator: Ator,
  ): Promise<{ mudaram: CanalDePreco[] }> {
    const conferidos = await this.conferirPrecos(tenantId, [{ id: idBruto, precos: pedidos }]);
    const mudados = await this.db.transaction((tx: any) => this.gravarPrecos(tx, tenantId, conferidos));
    await this.avisarPrecos(tenantId, mudados, ator);
    return { mudaram: mudados.flatMap((p) => p.mudaram.map((m) => m.canal)) };
  }

  // A mesma gravação em três passos, para quem muda os preços de vários produtos na transação dele (o lucro de cada prato, mig 645):
  // conferir antes dela, gravar nela e avisar depois do commit.

  /** Cada produto, canal e valor pela regra da Gestão do catálogo, e o canal ligado na empresa. Não grava nada. */
  async conferirPrecos(tenantId: string, pedidos: readonly PedidoDePrecos[]): Promise<PrecosConferidos[]> {
    const conferidos = pedidos.map(({ id: idBruto, precos }): PrecosConferidos => {
      const id = exigirIdDoProduto(idBruto);
      if (!Array.isArray(precos) || !precos.length) throw new BadRequestException('Informe ao menos um preço.');
      const pares: PrecosConferidos['pares'] = [];
      for (const p of precos) {
        const canal = exigirCanalDePreco(p?.canal);
        if (pares.some((x) => x.canal === canal)) throw new BadRequestException('O mesmo canal veio duas vezes: mande um preço por canal.');
        const para =
          canal === 'regem'
            ? precoDeVendaDoPedido(p.valor)
            : canal === 'cardapio'
              ? precoCardapioDoCanal(p.valor)
              : canal === 'ifood'
                ? precoIfoodDoCanal(p.valor)
                : preco99DoCanal(p.valor);
        pares.push({ canal, para, visto: p.visto });
      }
      return { id, pares };
    });
    if (new Set(conferidos.map((p) => p.id)).size !== conferidos.length) throw new BadRequestException('O mesmo produto veio duas vezes.');
    const pede = (canal: CanalDePreco) => conferidos.some((p) => p.pares.some((x) => x.canal === canal));
    if (pede('ifood') && !(await ifoodPeloOrzuniLigado(this.db, tenantId))) {
      throw new ConflictException('O iFood pelo Orzuni não está ligado nesta empresa: o preço do iFood não pode ser mudado pelo Regem.');
    }
    if (pede('99food') && !(await precosNa99Ligado(this.db, tenantId))) {
      throw new ConflictException('O preço na 99 não está ligado nesta empresa: ele não pode ser mudado pelo Regem.');
    }
    return conferidos;
  }

  /**
   * Tudo ou nada, na transação de quem chama: as linhas travadas sempre na mesma ordem (V114), o preço que a pessoa viu (`visto`) contra o
   * de agora (409 `PRECO_MUDOU`, com o de agora de cada um), a promoção no estado final e uma instrução só para todos.
   */
  async gravarPrecos(tx: any, tenantId: string, pedidos: readonly PrecosConferidos[]): Promise<PrecosMudados[]> {
    const centavos = (v: unknown) => (v === null || v === undefined || v === '' ? null : Math.round(Number(v) * 100));
    const r: any = await tx.execute(sql`
      select id::text as id, nome, preco_venda::text as regem, preco_cardapio::text as cardapio, preco_ifood::text as ifood, preco_99::text as "99food",
             preco_promocional::text as promo
        from produto
       where id in (${sql.join(pedidos.map((p) => sql`${p.id}::uuid`), sql`, `)}) and tenant_id = ${tenantId} and deleted_at is null
       order by id
         for update`);
    const deHoje = new Map(((r?.rows ?? r ?? []) as Record<string, string | null>[]).map((p) => [p.id!, p]));
    const linha = (id: string) => {
      const p = deHoje.get(id.toLowerCase());
      if (!p) throw new NotFoundException('Produto não encontrado');
      return p;
    };
    // O zero de um cadastro antigo fora do balcão é o mesmo que em branco: é assim que a tela o mostra.
    const agora = (id: string, canal: CanalDePreco) => (canal === 'regem' ? centavos(linha(id)[canal]) : centavos(linha(id)[canal]) || null);
    const mudaramNoMeio = pedidos.flatMap((p) =>
      p.pares
        .filter((x) => x.visto !== undefined && agora(p.id, x.canal) !== x.visto)
        .map((x) => ({ id: p.id, nome: String(linha(p.id).nome), canal: x.canal, agora: agora(p.id, x.canal) })),
    );
    if (mudaramNoMeio.length)
      throw new ConflictException({ message: 'Um preço mudou depois que você abriu esta tela. Nada foi mudado: confira os de agora.', code: 'PRECO_MUDOU', details: mudaramNoMeio });

    const mudados = pedidos.map((p): PrecosMudados => {
      const antes = linha(p.id);
      const final = (c: CanalDePreco) => {
        const par = p.pares.find((x) => x.canal === c);
        return par ? par.para : antes[c];
      };
      // O par como vai FICAR (P-5: a promoção se mede contra o cardápio digital; em branco, contra o balcão).
      if (p.pares.some((x) => x.canal === 'regem' || x.canal === 'cardapio')) {
        const recusa = recusaDaPromocaoNoCardapio(final('regem'), final('cardapio'), antes.promo);
        if (recusa) throw new BadRequestException(pedidos.length > 1 ? `${antes.nome}: ${recusa}` : recusa);
      }
      const mudaram = p.pares.filter((x) => centavos(antes[x.canal]) !== centavos(x.para)).map(({ canal, para }) => ({ canal, de: duasCasas(antes[canal]), para }));
      return { id: p.id, nome: String(antes.nome), mudaram };
    });
    const novos = mudados
      .filter((p) => p.mudaram.length)
      .map((p) => ({ id: p.id, ...Object.fromEntries(p.mudaram.flatMap((m) => [[`muda_${m.canal}`, true], [m.canal, m.para]])) }));
    if (novos.length)
      await tx.execute(sql`
        update produto p
           set preco_venda = case when n.muda_regem then n.regem else p.preco_venda end,
               preco_cardapio = case when n.muda_cardapio then n.cardapio else p.preco_cardapio end,
               preco_ifood = case when n.muda_ifood then n.ifood else p.preco_ifood end,
               preco_99 = case when n."muda_99food" then n."99food" else p.preco_99 end,
               updated_at = now()
          from jsonb_to_recordset(${JSON.stringify(novos)}::jsonb)
               as n(id uuid, muda_regem boolean, regem numeric, muda_cardapio boolean, cardapio numeric, muda_ifood boolean, ifood numeric, "muda_99food" boolean, "99food" numeric)
         where p.id = n.id and p.tenant_id = ${tenantId}`);
    return mudados;
  }

  /**
   * Depois do commit: a loja recebe os produtos na hora, e cada preço que mudou tem a sua linha na trilha, todas numa gravação só.
   * `origem`: a tela que mudou, quando não é a Gestão.
   */
  async avisarPrecos(tenantId: string, mudados: readonly PrecosMudados[], ator: Ator, origem?: string): Promise<void> {
    const ids = mudados.filter((p) => p.mudaram.length).map((p) => p.id);
    if (ids.length) void this.flash.flashProdutos(ids);
    await this.auditoria.registrarVarias(
      mudados.flatMap((p) =>
        p.mudaram.map((m) => ({
          tenantId,
          atorId: ator.id,
          atorPerfil: ator.perfil,
          tipo: 'cadastro',
          acao: 'mudou_preco_do_canal',
          entidadeTipo: 'produto',
          entidadeId: p.id,
          detalhe: { nome: p.nome, canal: m.canal, de: m.de, para: m.para, ...(origem ? { origem } : {}) },
        })),
      ),
    );
  }

  /**
   * A pausa de UM canal, com auditoria. `regem` liga ou desliga o balcão e o cardápio digital juntos (decisão 12); `ifood`
   * e `99food` põem ou tiram SÓ aquele canal de `canais_pausados`, na própria instrução (a lista nunca é regravada
   * inteira: o totem também mexe nela). Já no estado pedido: não grava nem audita.
   *
   * Reativar o produto TIRADO DE VENDA na loja em uso é recusado: só o PIN o devolve (`common/fora-de-venda.ts`). Fora de venda só em outra
   * loja, o canal volta para as demais e `lojasForaDeVenda` diz onde ele segue fora.
   */
  async pausaDoCanal(tenantId: string, idBruto: string, canalBruto: unknown, pausadoBruto: unknown, ator: Ator, unidadeAtual: string | null = null) {
    const id = exigirIdDoProduto(idBruto);
    // Os da Gestão e, desde a F7, os outros canais de integração do Cadastros (`canais_pausados`, um por vez).
    const canal = exigirCanalDePausaDoProduto(canalBruto);
    const pausado = exigirBooleano(pausadoBruto, 'pausado');
    const preso = pausado ? null : await exigirQueNaoEstejaTravado(this.db, tenantId, unidadeAtual, id);
    const seguem = preso ? { lojasForaDeVenda: preso.lojas.map((l) => l.nome) } : {};
    const lista = sql`coalesce(p.canais_pausados, '[]'::jsonb)`;
    const r: any = await this.db.execute(
      canal === 'regem'
        ? sql`
          update produto p
             set disponivel_balcao = ${!pausado}, disponivel_cardapio = ${!pausado}, updated_at = now()
           where p.id = ${id} and p.tenant_id = ${tenantId} and p.deleted_at is null
             and (p.disponivel_balcao is distinct from ${!pausado} or p.disponivel_cardapio is distinct from ${!pausado})
          returning p.nome, p.disponivel_balcao, p.disponivel_cardapio, p.canais_pausados`
        : sql`
          update produto p
             set canais_pausados = ${pausado ? sql`${lista} || jsonb_build_array(${canal}::text)` : sql`${lista} - ${canal}::text`},
                 updated_at = now()
           where p.id = ${id} and p.tenant_id = ${tenantId} and p.deleted_at is null
             and jsonb_exists(${lista}, ${canal}::text) is distinct from ${pausado}
          returning p.nome, p.disponivel_balcao, p.disponivel_cardapio, p.canais_pausados`,
    );
    const [mudado] = r?.rows ?? r ?? [];
    const estado = async () => {
      const [p] = await this.db
        .select({
          disponivelBalcao: produto.disponivelBalcao,
          disponivelCardapio: produto.disponivelCardapio,
          canaisPausados: produto.canaisPausados,
        })
        .from(produto)
        .where(and(eq(produto.id, id), eq(produto.tenantId, tenantId), isNull(produto.deletedAt)));
      return p;
    };
    if (!mudado) {
      const p = await estado();
      if (!p) throw new NotFoundException('Produto não encontrado');
      return { canal, pausado, mudou: false, ...p, ...seguem };
    }
    void this.flash.flashProdutos([id]);
    await this.auditoria.registrar({
      tenantId,
      atorId: ator.id,
      atorPerfil: ator.perfil,
      tipo: 'cadastro',
      acao: pausado ? 'pausou_produto_no_canal' : 'reativou_produto_no_canal',
      entidadeTipo: 'produto',
      entidadeId: id,
      detalhe: { nome: mudado.nome, canal },
    });
    return {
      canal,
      pausado,
      mudou: true,
      disponivelBalcao: mudado.disponivel_balcao,
      disponivelCardapio: mudado.disponivel_cardapio,
      canaisPausados: mudado.canais_pausados,
      ...seguem,
    };
  }

  /**
   * "Pausar os N drinques" (mig 635): a bebida que a loja separou para conferência sai de venda nos canais que a prévia mostrou, em todos os
   * produtos que a levam, numa gravação só. Cada canal como na `pausaDoCanal`: `regem` desliga o balcão e o cardápio digital; o outro entra em
   * `canais_pausados`, sem regravar a lista. O que já estava pausado não grava nem audita. Um produto que não existe mais recusa todos.
   */
  async pausarVarios(tenantId: string, pedidos: readonly { id: string; canais: readonly unknown[] }[], ator: Ator) {
    const pares = pedidos.map((p) => ({ id: exigirIdDoProduto(p.id), canais: [...new Set(p.canais.map(exigirCanalDePausaDoProduto))] }));
    if (!pares.length) throw new BadRequestException('Escolha ao menos um produto.');
    const mudaram = await repetirNoImpasse(() =>
      this.db.transaction(async (tx: any) => {
        const r: any = await tx.execute(sql`
          select id::text as id, nome, disponivel_balcao or disponivel_cardapio as a_venda, coalesce(canais_pausados, '[]'::jsonb) as pausados
            from produto
           where tenant_id = ${tenantId} and deleted_at is null and id in (${sql.join(pares.map((p) => sql`${p.id}::uuid`), sql`, `)})
           order by id for update`);
        const hoje = new Map(((r?.rows ?? r ?? []) as any[]).map((l) => [String(l.id), l]));
        if (pares.some((p) => !hoje.has(p.id.toLowerCase())))
          throw new NotFoundException({ statusCode: 404, code: 'PRODUTO_NAO_ENCONTRADO', message: 'Um destes produtos não está mais no cardápio. Nada foi pausado: abra de novo.' });
        const mudam = pares
          .map((p) => {
            const h = hoje.get(p.id.toLowerCase());
            const pausados: string[] = Array.isArray(h.pausados) ? h.pausados : [];
            return { id: p.id, nome: String(h.nome), canais: p.canais.filter((c) => (c === 'regem' ? h.a_venda === true : !pausados.includes(c))) };
          })
          .filter((p) => p.canais.length);
        if (mudam.length)
          await tx.execute(sql`
            update produto p
               set disponivel_balcao = p.disponivel_balcao and not v.regem,
                   disponivel_cardapio = p.disponivel_cardapio and not v.regem,
                   canais_pausados = case when v.outros = '[]'::jsonb then p.canais_pausados else coalesce(p.canais_pausados, '[]'::jsonb) || v.outros end,
                   updated_at = now()
              from (values ${sql.join(
                mudam.map((p) => sql`(${p.id}::uuid, ${p.canais.includes('regem')}::boolean, ${JSON.stringify(p.canais.filter((c) => c !== 'regem'))}::jsonb)`),
                sql`, `,
              )}) as v(id, regem, outros)
             where p.id = v.id and p.tenant_id = ${tenantId}`);
        return mudam;
      }),
    );
    if (mudaram.length) void this.flash.flashProdutos(mudaram.map((p) => p.id));
    for (const p of mudaram)
      for (const canal of p.canais)
        await this.auditoria.registrar({
          tenantId,
          atorId: ator.id,
          atorPerfil: ator.perfil,
          tipo: 'cadastro',
          acao: 'pausou_produto_no_canal',
          entidadeTipo: 'produto',
          entidadeId: p.id,
          detalhe: { nome: p.nome, canal },
        });
    return { mudaram: mudaram.map((p) => ({ id: p.id, canais: p.canais })), jaPausados: pares.length - mudaram.length };
  }

  // ----- Gestão do catálogo › Complementos (R3 F3a; regras em `produto-canais.ts`) -----

  /**
   * A pausa por canal do complemento grava `opcao.canais_pausados` (mig 401), que só existe no servidor da loja com o
   * `.zip` que a traz: antes disso, a loja subiria a lista vazia por cima da nuvem na próxima edição da opção (o caso da
   * 369). Na nuvem, então, só com TODOS os servidores de loja da empresa nessa versão; o próprio servidor da loja que roda
   * este código já está nela. Devolve o motivo (ou null = pode).
   */
  private async pausaDoComplementoBloqueada(tenantId: string): Promise<string | null> {
    if (ehServidorLocal()) return null;
    const atrasados = await servidoresAtrasados(this.db, tenantId, VERSAO_MINIMA_PRECOS_NA_99);
    return atrasados.length
      ? `A pausa por canal do complemento precisa do servidor da loja atualizado: ${fraseDosAtrasados(atrasados, VERSAO_MINIMA_PRECOS_NA_99)}.`
      : null;
  }

  /**
   * Os grupos de complementos do catálogo (as etapas) com as opções: o preço NO GRUPO (Regem), o código, o "Em falta", a
   * pausa de cada canal e o preço de cada app (um por código), e os produtos que usam o grupo — uma consulta para a aba
   * "Complementos" de Produtos e preços. Opção apagada fica de fora. `pausaBloqueada` = o motivo de a pausa por canal
   * não valer ainda nesta empresa (null = vale).
   */
  async gestaoDosComplementos(tenantId: string) {
    const r: any = await this.db.execute(sql`
      select c.id, c.nome, c.ativo,
             coalesce((select json_agg(json_build_object('id', p.id, 'nome', p.nome) order by p.nome)
                         from produto_complemento pc
                         join produto p on p.id = pc.produto_id and p.deleted_at is null
                        where pc.complemento_id = c.id and pc.tenant_id = c.tenant_id and pc.deleted_at is null), '[]') as produtos,
             coalesce(json_agg(json_build_object(
               'opcaoId', o.id, 'nome', o.nome, 'codigoPdv', o.codigo_pdv, 'preco', ci.preco::text, 'ordem', ci.ordem,
               'esgotado', o.esgotado, 'ativo', o.ativo, 'canaisPausados', o.canais_pausados,
               'precoIfood', o.preco_ifood::text, 'preco99', o.preco_99::text, 'imagemRef', o.imagem_ref)
               order by ci.ordem, o.nome) filter (where o.id is not null), '[]') as opcoes
        from complemento c
        left join complemento_item ci on ci.complemento_id = c.id and ci.tenant_id = c.tenant_id and ci.deleted_at is null
        left join opcao o on o.id = ci.opcao_id and o.tenant_id = c.tenant_id and o.deleted_at is null
       where c.tenant_id = ${tenantId} and c.deleted_at is null
       group by c.id
       order by c.nome`);
    return { grupos: (r.rows ?? r) as any[], pausaBloqueada: await this.pausaDoComplementoBloqueada(tenantId) };
  }

  /**
   * A pausa de UM canal do complemento (a opção do catálogo, em todos os grupos), com auditoria: põe ou tira SÓ aquele
   * canal de `opcao.canais_pausados`, na própria instrução (nunca regrava a lista nem passa pelo PATCH da opção, que
   * substitui a linha inteira e refaz os grupos dos produtos). 'ifood' só com o iFood pelo Orzuni ligado (vai pela fila
   * do Orzuni — mig 403); '99food' só com o preço e a pausa na 99 ligados. Já no estado pedido: não grava nem audita.
   */
  async pausaDaOpcaoNoCanal(tenantId: string, idBruto: string, canalBruto: unknown, pausadoBruto: unknown, ator: Ator) {
    const id = exigirIdDaOpcao(idBruto);
    const canal = exigirCanalDePausa(canalBruto);
    const pausado = exigirBooleano(pausadoBruto, 'pausado');
    if (canal === 'ifood' && !(await ifoodPeloOrzuniLigado(this.db, tenantId))) {
      throw new ConflictException('O iFood pelo Orzuni não está ligado nesta empresa: a pausa do iFood não pode ser mudada pelo Regem.');
    }
    if (canal === '99food' && !(await precosNa99Ligado(this.db, tenantId))) {
      throw new ConflictException('O preço e a pausa na 99 não estão ligados nesta empresa: a pausa da 99 não pode ser mudada pelo Regem.');
    }
    const bloqueio = await this.pausaDoComplementoBloqueada(tenantId);
    if (bloqueio) throw new ConflictException(bloqueio);
    const lista = sql`coalesce(o.canais_pausados, '[]'::jsonb)`;
    const r: any = await this.db.execute(sql`
      update opcao o
         set canais_pausados = ${pausado ? sql`${lista} || jsonb_build_array(${canal}::text)` : sql`${lista} - ${canal}::text`},
             updated_at = now()
       where o.id = ${id} and o.tenant_id = ${tenantId} and o.deleted_at is null
         and jsonb_exists(${lista}, ${canal}::text) is distinct from ${pausado}
      returning o.nome, o.canais_pausados, o.esgotado`);
    const [mudado] = r?.rows ?? r ?? [];
    if (!mudado) {
      const [atual] = await this.db
        .select({ canaisPausados: opcao.canaisPausados, esgotado: opcao.esgotado })
        .from(opcao)
        .where(and(eq(opcao.id, id), eq(opcao.tenantId, tenantId), isNull(opcao.deletedAt)));
      if (!atual) throw new NotFoundException('Complemento não encontrado');
      return { canal, pausado, mudou: false, canaisPausados: atual.canaisPausados, esgotado: atual.esgotado };
    }
    await this.auditoria.registrar({
      tenantId,
      atorId: ator.id,
      atorPerfil: ator.perfil,
      tipo: 'cadastro',
      acao: pausado ? 'pausou_complemento_no_canal' : 'reativou_complemento_no_canal',
      entidadeTipo: 'opcao',
      entidadeId: id,
      detalhe: { nome: mudado.nome, canal },
    });
    return { canal, pausado, mudou: true, canaisPausados: mudado.canais_pausados, esgotado: mudado.esgotado };
  }

  /**
   * A FOTO do complemento (R3 G3 — Gestão do catálogo › Complementos): só `opcao.imagem_ref`, na própria instrução, com
   * auditoria — nunca pelo PATCH da opção, que regrava a linha inteira. Vazio tira a foto. O endereço é o que o envio de
   * foto do Regem devolve (o armazenamento da nuvem ou o do servidor da loja): `http(s)://…` ou `/…`, até 1000 letras.
   */
  async fotoDaOpcao(tenantId: string, idBruto: string, fotoBruta: unknown, ator: Ator) {
    const id = exigirIdDaOpcao(idBruto);
    if (fotoBruta !== null && typeof fotoBruta !== 'string') throw new BadRequestException('Foto inválida.');
    const foto = String(fotoBruta ?? '').trim() || null;
    if (foto && (foto.length > 1000 || !/^(https?:\/\/|\/)\S+$/i.test(foto))) throw new BadRequestException('Foto inválida: use a que o Regem guardou.');
    const r: any = await this.db.execute(sql`
      update opcao o set imagem_ref = ${foto}, updated_at = now()
       where o.id = ${id} and o.tenant_id = ${tenantId} and o.deleted_at is null and o.imagem_ref is distinct from ${foto}
      returning o.nome`);
    const [mudado] = r?.rows ?? r ?? [];
    if (!mudado) {
      const [atual] = await this.db
        .select({ id: opcao.id })
        .from(opcao)
        .where(and(eq(opcao.id, id), eq(opcao.tenantId, tenantId), isNull(opcao.deletedAt)));
      if (!atual) throw new NotFoundException('Complemento não encontrado');
      return { imagemRef: foto, mudou: false };
    }
    await this.auditoria.registrar({
      tenantId,
      atorId: ator.id,
      atorPerfil: ator.perfil,
      tipo: 'cadastro',
      acao: foto ? 'trocou_foto_do_complemento' : 'tirou_foto_do_complemento',
      entidadeTipo: 'opcao',
      entidadeId: id,
      detalhe: { nome: mudado.nome },
    });
    return { imagemRef: foto, mudou: true };
  }

  /** A FOTO do produto (mig 646, "Arrumar nos aplicativos"): só `produto.imagem_ref`, na própria instrução, como na `fotoDaOpcao`. */
  async fotoDoProduto(tenantId: string, idBruto: string, fotoBruta: unknown, ator: Ator) {
    const id = exigirIdDoProduto(idBruto);
    const foto = typeof fotoBruta === 'string' ? fotoBruta.trim() : '';
    if (!foto || foto.length > 1000 || !/^(https?:\/\/|\/)\S+$/i.test(foto)) throw new BadRequestException('Foto inválida: use a que o Regem guardou.');
    const r: any = await this.db.execute(sql`
      update produto p set imagem_ref = ${foto}, updated_at = now()
       where p.id = ${id} and p.tenant_id = ${tenantId} and p.deleted_at is null and p.imagem_ref is distinct from ${foto}
      returning p.nome`);
    const [mudado] = r?.rows ?? r ?? [];
    if (!mudado) {
      const [atual] = await this.db
        .select({ id: produto.id })
        .from(produto)
        .where(and(eq(produto.id, id), eq(produto.tenantId, tenantId), isNull(produto.deletedAt)));
      if (!atual) throw new NotFoundException('Produto não encontrado');
      return { imagemRef: foto, mudou: false };
    }
    void this.flash.flashProdutos([id]);
    await this.auditoria.registrar({
      tenantId,
      atorId: ator.id,
      atorPerfil: ator.perfil,
      tipo: 'cadastro',
      acao: 'trocou_foto_do_produto',
      entidadeTipo: 'produto',
      entidadeId: id,
      detalhe: { nome: mudado.nome },
    });
    return { imagemRef: foto, mudou: true };
  }

  /**
   * É BEBIDA ALCOÓLICA? (mig 666; Cadastros › Cardápio › "Bebida alcoólica".) A resposta vai para `bebida_alcoolica`, que a regra da internet e a
   * via do entregador leem. A marca "contém álcool" (mig 628) anda junto só quando muda o que o prato já diz, e quem responde pelos insumos
   * continua respondendo por eles: o "não" que um insumo desmente é recusado, como no editar. `visto` = a resposta que a tela mostrou.
   */
  async marcarBebida(tenantId: string, idBruto: string, resposta: RespostaDaBebida, visto: RespostaDaBebida | null, ator: Ator) {
    const id = exigirIdDoProduto(idBruto);
    const [avisos, porOutros, [antes]] = await Promise.all([
      lerAlergenosDoCardapio(this.db, tenantId, { produtoIds: [id], sempre: true }),
      this.respondePelosInsumos(tenantId, id, {}),
      this.db
        .select({ nome: produto.nome, alcool: produto.alcool, bebida: produto.bebidaAlcoolica })
        .from(produto)
        .where(and(eq(produto.id, id), eq(produto.tenantId, tenantId), isNull(produto.deletedAt))),
    ]);
    if (!antes) throw new NotFoundException('Produto não encontrado');
    const lido = avisos.get(id);
    const de = respostaGravada(antes.bebida ?? null, lido?.alcool ?? null);
    const mudouNoMeio = () => new ConflictException({ message: 'Alguém mudou este produto agora há pouco. Olhe de novo.', code: 'MUDOU' });
    if (de !== visto) throw mudouNoMeio();
    if (resposta === 'nao' && lido?.respostasDoAlcool.some((r) => r.alcool === 'sim'))
      throw new ConflictException({
        message: 'Um insumo deste produto está marcado com álcool. Mude em Estoque › Produtos, ou responda que é comida com álcool.',
        code: 'ALCOOL_PELOS_INSUMOS',
      });
    const era = lerAlcool(antes.alcool);
    const alcool: Alcool = resposta !== 'nao' ? (lido?.alcool === 'sim' ? era : 'sim') : !porOutros ? 'nao' : era === 'sim' ? null : era;
    const bebida = resposta === 'tem';
    if (antes.bebida === bebida && era === alcool) return { nome: antes.nome, resposta, mudou: false };
    const mudado = await this.db
      .update(produto)
      .set({ bebidaAlcoolica: bebida, alcool, updatedAt: new Date() })
      .where(
        and(
          eq(produto.id, id),
          eq(produto.tenantId, tenantId),
          isNull(produto.deletedAt),
          sql`${produto.alcool} is not distinct from ${antes.alcool} and ${produto.bebidaAlcoolica} is not distinct from ${antes.bebida}`,
        ),
      )
      .returning({ id: produto.id });
    if (!mudado.length) throw mudouNoMeio();
    void this.flash.flashProdutos([id]);
    await this.auditoria.registrar({
      tenantId,
      atorId: ator.id,
      atorPerfil: ator.perfil,
      tipo: 'cadastro',
      acao: 'marcou_bebida_do_produto',
      entidadeTipo: 'produto',
      entidadeId: id,
      detalhe: { nome: antes.nome, de, para: resposta, ...(era !== alcool ? { alcool: { de: era, para: alcool } } : {}) },
    });
    return { nome: antes.nome, resposta, mudou: true };
  }

  /**
   * O preço do complemento num APP (um por código, em todos os grupos), com auditoria (de → para): 'ifood' =
   * `opcao.preco_ifood` (só com o iFood pelo Orzuni; vai pela fila do Orzuni — o gatilho da 370 vê a coluna), '99food' =
   * `opcao.preco_99` (só com o preço e a pausa na 99). Vazio limpa (o Regem deixa de mexer no preço de lá); zero vale.
   */
  async precoDaOpcaoNoCanal(tenantId: string, idBruto: string, canalBruto: unknown, valor: unknown, ator: Ator) {
    const id = exigirIdDaOpcao(idBruto);
    const canal = exigirCanalDePrecoDaOpcao(canalBruto);
    const para = precoDaOpcaoNoApp(valor, canal);
    if (canal === 'ifood' && !(await ifoodPeloOrzuniLigado(this.db, tenantId))) {
      throw new ConflictException('O iFood pelo Orzuni não está ligado nesta empresa: o preço do iFood não pode ser mudado pelo Regem.');
    }
    if (canal === '99food' && !(await precosNa99Ligado(this.db, tenantId))) {
      throw new ConflictException('O preço na 99 não está ligado nesta empresa: ele não pode ser mudado pelo Regem.');
    }
    // A coluna de cada canal (nome fixo, nunca vindo do pedido).
    const coluna = sql.raw(canal === 'ifood' ? 'preco_ifood' : 'preco_99');
    const r: any = await this.db.execute(sql`
      with antes as (
        select id, nome, ${coluna}::text as de
          from opcao where id = ${id} and tenant_id = ${tenantId} and deleted_at is null
         for update)
      update opcao o
         set ${coluna} = ${para}::numeric,
             updated_at = now()
        from antes
       where o.id = antes.id
         and o.${coluna} is distinct from ${para}::numeric
      returning antes.nome, antes.de`);
    const [mudado] = r?.rows ?? r ?? [];
    if (!mudado) {
      const [existe] = await this.db
        .select({ id: opcao.id })
        .from(opcao)
        .where(and(eq(opcao.id, id), eq(opcao.tenantId, tenantId), isNull(opcao.deletedAt)));
      if (!existe) throw new NotFoundException('Complemento não encontrado');
      return { canal, valor: para, mudou: false };
    }
    await this.auditoria.registrar({
      tenantId,
      atorId: ator.id,
      atorPerfil: ator.perfil,
      tipo: 'cadastro',
      acao: 'mudou_preco_do_complemento_no_canal',
      entidadeTipo: 'opcao',
      entidadeId: id,
      detalhe: { nome: mudado.nome, canal, de: duasCasas(mudado.de), para },
    });
    return { canal, valor: para, mudou: true };
  }

  /**
   * O preço do complemento NUM GRUPO do Regem (`complemento_item.preco` — o que o balcão e o cardápio digital cobram
   * quando ele aparece nesse grupo), com auditoria (de → para), e os produtos do grupo refeitos (o preço materializado em
   * `complemento_opcao.preco_delta`). Igual ao gravado: não grava, não refaz, não audita.
   */
  async precoDaOpcaoNoGrupo(tenantId: string, grupoBruto: string, opcaoBruta: string, valor: unknown, ator: Ator) {
    const complementoId = exigirIdDaOpcao(grupoBruto, 'Grupo de complementos inválido.');
    const opcaoId = exigirIdDaOpcao(opcaoBruta);
    const para = precoNoGrupoDoPedido(valor);
    const r: any = await this.db.execute(sql`
      with antes as (
        select ci.id, ci.preco::text as de, o.nome, c.nome as grupo
          from complemento_item ci
          join complemento c on c.id = ci.complemento_id and c.tenant_id = ci.tenant_id and c.deleted_at is null
          join opcao o on o.id = ci.opcao_id and o.tenant_id = ci.tenant_id and o.deleted_at is null
         where ci.complemento_id = ${complementoId} and ci.opcao_id = ${opcaoId} and ci.tenant_id = ${tenantId}
           and ci.deleted_at is null
         for update of ci)
      update complemento_item x
         set preco = ${para}::numeric, updated_at = now()
        from antes
       where x.id = antes.id and x.preco is distinct from ${para}::numeric
      returning antes.nome, antes.grupo, antes.de`);
    const linhas: any[] = r?.rows ?? r ?? [];
    if (!linhas.length) {
      const e: any = await this.db.execute(sql`
        select 1 from complemento_item ci join complemento c on c.id = ci.complemento_id and c.deleted_at is null
         where ci.complemento_id = ${complementoId} and ci.opcao_id = ${opcaoId} and ci.tenant_id = ${tenantId}
           and ci.deleted_at is null limit 1`);
      if (!(e?.rows ?? e ?? []).length) throw new NotFoundException('Complemento não encontrado neste grupo');
      return { valor: para, mudou: false };
    }
    await this.reMaterializarPorComplemento(tenantId, complementoId);
    const [m] = linhas;
    await this.auditoria.registrar({
      tenantId,
      atorId: ator.id,
      atorPerfil: ator.perfil,
      tipo: 'cadastro',
      acao: 'mudou_preco_do_complemento_no_grupo',
      entidadeTipo: 'complemento',
      entidadeId: complementoId,
      // `complemento_item.preco` é numeric sem escala ("4.5"): o "de" sai com 2 casas, como o "para" (ERR-446).
      detalhe: { grupo: m.grupo, nome: m.nome, opcaoId, de: duasCasas(m.de), para },
    });
    return { valor: para, mudou: true };
  }

  // ----- Ligação direta com um produto do estoque (mig 309) -----
  // "Na hora de ligar é só perguntar se vai calcular valor unitário ou do fardo" (dono,
  // 08/10/2026). A unidade escolhida tem de ser a do estoque ou uma das conversões do cadastro
  // dele; devolve o que GRAVAR: a unidade (null = a do estoque) e o fator — quanto da unidade do
  // estoque vale 1 da escolhida (fardo de 12, por unidade → 1/12).
  private async vinculoComEstoque(
    tenantId: string,
    itemId: string | null | undefined,
    unidade: string | null | undefined,
  ): Promise<{ unidade: string | null; fator: number }> {
    const escolhida = String(unidade ?? '').trim();
    if (!itemId || !escolhida) return { unidade: null, fator: 1 };
    const u = (await this.fichas.unidadesDosItens(tenantId, [itemId])).get(itemId);
    if (!u) throw new BadRequestException('Produto do estoque não encontrado.');
    const fator = fatorParaEstoque(escolhida, u.unidade, u.conversoes);
    if (fator == null) {
      const nomes = unidadesDoProduto(u.unidade, u.conversoes).map((x) => x.unidade);
      const validas = nomes.length > 1 ? `${nomes.slice(0, -1).join(', ')} ou ${nomes[nomes.length - 1]}` : nomes[0];
      throw new BadRequestException(
        `"${escolhida}" não é uma unidade deste produto do estoque. Escolha ${validas}.`,
      );
    }
    // Só a PRÓPRIA unidade do estoque grava "sem unidade". Outra unidade que hoje vale 1 (1 caixa = 1 unidade) guarda o nome: a
    // reconversão (`EstoqueService.reconverterVinculos`) só refaz as ligações com unidade gravada — sem ele, a embalagem que
    // passava a 12 deixava a venda baixando 1 unidade por caixa (EST-R1-26).
    if (chaveUnidade(escolhida) === chaveUnidade(u.unidade)) return { unidade: null, fator: 1 };
    return { unidade: escolhida, fator: arredondarEstoque(fator) };
  }

  // ----- Categorias (hierárquicas) -----
  listarCategorias(tenantId: string) {
    return this.db
      .select()
      .from(categoriaProduto)
      .where(and(eq(categoriaProduto.tenantId, tenantId), isNull(categoriaProduto.deletedAt)));
  }

  async criarCategoria(tenantId: string, dto: CreateCategoriaDto & { descricao?: string; imagemRef?: string; disponibilidade?: any }) {
    // Nova categoria entra no fim da ordem (fallback = ordem de cadastro).
    const r: any = await this.db.execute(sql`
      select coalesce(max(ordem), -1) + 1 as prox from categoria_produto where tenant_id = ${tenantId}
    `);
    const prox = Number((r.rows ?? r)[0]?.prox ?? 0);
    const [row] = await this.db
      .insert(categoriaProduto)
      .values({
        tenantId,
        nome: dto.nome,
        parentId: dto.parentId,
        descricao: dto.descricao ?? null,
        imagemRef: dto.imagemRef ?? null,
        disponibilidade: this.sanitizarDisponibilidade(dto.disponibilidade),
        ordem: dto.ordem ?? prox,
      })
      .returning();
    return row;
  }

  // Normaliza as janelas de disponibilidade: [{ dias:[0..6], inicio:'HH:MM', fim:'HH:MM' }].
  private sanitizarDisponibilidade(v: any): any {
    if (!Array.isArray(v)) return [];
    const hhmm = (s: any) => (/^\d{2}:\d{2}$/.test(String(s)) ? String(s) : null);
    return v
      .map((j: any) => ({
        dias: Array.isArray(j?.dias) ? j.dias.map((d: any) => Number(d)).filter((d: number) => d >= 0 && d <= 6) : [],
        inicio: hhmm(j?.inicio) ?? '00:00',
        fim: hhmm(j?.fim) ?? '23:59',
      }))
      .filter((j: any) => j.dias.length > 0);
  }

  async atualizarCategoria(tenantId: string, id: string, dto: any) {
    const set: any = {};
    if (dto.nome != null) set.nome = dto.nome;
    if (dto.descricao !== undefined) set.descricao = dto.descricao || null;
    if (dto.imagemRef !== undefined) set.imagemRef = dto.imagemRef || null;
    if (dto.disponibilidade !== undefined) set.disponibilidade = this.sanitizarDisponibilidade(dto.disponibilidade);
    if (dto.ativo != null) set.ativo = !!dto.ativo;
    if (dto.parentId !== undefined) set.parentId = dto.parentId || null;
    set.updatedAt = new Date(); // LWW p/ o sync bidirecional (P3)
    const [row] = await this.db
      .update(categoriaProduto)
      .set(set)
      .where(and(eq(categoriaProduto.id, id), eq(categoriaProduto.tenantId, tenantId)))
      .returning();
    if (!row) throw new NotFoundException('Categoria não encontrada');
    return row;
  }

  // Reordena por arrastar: aplica a ordem conforme a posição na lista de ids.
  async reordenarCategorias(tenantId: string, ids: string[]) {
    const agora = new Date();
    for (let i = 0; i < ids.length; i++) {
      await this.db
        .update(categoriaProduto)
        .set({ ordem: i, updatedAt: agora }) // updatedAt p/ a reordenação subir no sync (P3)
        .where(and(eq(categoriaProduto.id, ids[i]), eq(categoriaProduto.tenantId, tenantId)));
    }
    return { ok: true };
  }

  async excluirCategoria(tenantId: string, id: string) {
    await this.db.transaction(async (tx) => {
      // "Também aparece em" (mig 610): as ligações com esta categoria saem, e o produto que a tinha como PRINCIPAL passa à
      // primeira categoria viva do "Também aparece em" dele (continua à venda onde a loja o pôs).
      await categoriaExcluida(tx, tenantId, id);
      // Solta os produtos que ficaram sem outra categoria (não apaga os produtos) e remove a categoria.
      await tx.execute(sql`
        update produto set categoria_id = null, updated_at = now() where tenant_id = ${tenantId} and categoria_id = ${id}
      `);
      // Soft-delete p/ a exclusão propagar ao edge/nuvem pelo sync (P3).
      await tx
        .update(categoriaProduto)
        .set({ deletedAt: new Date(), updatedAt: new Date() })
        .where(and(eq(categoriaProduto.id, id), eq(categoriaProduto.tenantId, tenantId)));
    });
    return { ok: true };
  }

  // ----- Opções (catálogo reutilizável, Fase 2) -----
  // veCustoDaFicha: quem pede pode ver custo de ficha técnica (a mesma regra de GET /fichas).
  // veFinanceiro: quem pede pode ver custo de estoque (a mesma regra do custo do produto).
  async listarOpcoes(tenantId: string, veCustoDaFicha = false, veFinanceiro = false, atual: string | null = null) {
    // Traz a opção + nome da ficha/insumo ligado (para exibir o tipo com clareza).
    const res: any = await this.db.execute(sql`
      select o.id, o.nome, o.codigo_pdv as "codigoPdv", o.preco_ifood as "precoIfood", o.descricao,
             o.preco_99 as "preco99", o.canais_pausados as "canaisPausados",
             o.imagem_ref as "imagemRef", o.tipo, o.preco_custo as "precoCusto",
             o.controla_estoque as "controlaEstoque", o.ficha_id as "fichaId",
             o.item_id as "itemId", o.produto_ref_id as "produtoRefId",
             o.item_unidade as "itemUnidade", i.unidade_medida as "itemUnidadeEstoque",
             i.custo_medio as "itemCustoMedio",
             o.padrao_marcada as "padraoMarcada", o.ativo, o.esgotado,
             f.nome as "fichaNome", i.nome as "itemNome",
             (select count(*)::int from complemento_item ci where ci.opcao_id = o.id and ci.deleted_at is null) as "usado"
      from opcao o
      -- Ficha EXCLUÍDA não conta como vínculo: ela não baixa estoque na venda (acumularFicha),
      -- então a tela não pode mostrar o adicional como ligado a ela.
      left join ficha_tecnica f on f.id = o.ficha_id and f.deleted_at is null
      left join item_estoque i on i.id = o.item_id
      where o.tenant_id = ${tenantId} and o.deleted_at is null
      order by o.nome
    `);
    const rows = (res.rows ?? res) as any[];
    // "A ficha é o custo" (dono, 08/10/2026): o adicional ligado a uma ficha técnica custa o
    // que UMA porção dela custa — é essa porção que a venda baixa do estoque. O "preço de
    // custo" digitado segue valendo para as opções sem ficha.
    const temFicha = rows.some((o) => o.tipo === 'ficha' && o.fichaNome);
    const custoDaFicha = veCustoDaFicha && temFicha ? await this.fichas.custoPorPorcao(tenantId, atual) : {};
    // Adicional ligado DIRETO a um insumo: o que sai do estoque a cada escolha é 1 da unidade
    // escolhida na ligação (`itemFator` unidades de estoque) e o custo é o custo médio × o fator.
    const insumos = rows.filter((o) => o.tipo === 'insumo' && o.itemId);
    const unidades = insumos.length
      ? await this.fichas.unidadesDosItens(tenantId, insumos.map((o) => o.itemId))
      : new Map<string, { unidade: string; conversoes: any[] }>();
    return rows.map((o) => {
      const c = o.tipo === 'ficha' && o.fichaNome ? custoDaFicha[o.fichaId] : undefined;
      const u = o.tipo === 'insumo' && o.itemId ? unidades.get(o.itemId) : undefined;
      const itemFator = u ? fatorParaEstoque(o.itemUnidade, u.unidade, u.conversoes) ?? 1 : null;
      const medio = o.itemCustoMedio != null ? Number(o.itemCustoMedio) : null;
      const { itemCustoMedio: _fora, ...resto } = o; // o custo médio cru não sai daqui
      void _fora;
      return {
        ...resto,
        // O "preço de custo" digitado é valor em R$: só para quem vê valores (ERR-162).
        precoCusto: veFinanceiro ? resto.precoCusto : null,
        // null = sem ficha ligada, ou quem pede não vê custo de ficha. Em centavos, como o
        // "custo por porção" da tela de fichas — o mesmo número nos dois lugares.
        custoFicha: c ? Number(c.balcao.toFixed(2)) : null,
        itemFator,
        // null = sem insumo ligado, ou quem pede não vê valores.
        custoItem: veFinanceiro && itemFator != null && medio != null ? Number((medio * itemFator).toFixed(4)) : null,
      };
    });
  }

  // ----- Complementos (etapas reutilizáveis, Fase 3) -----
  async listarComplementos(tenantId: string) {
    const res: any = await this.db.execute(sql`
      select c.id, c.nome, c.regra, c.obrigatorio, c.min, c.max, c.canais, c.ativo,
             c.imprime_etiqueta as "imprimeEtiqueta",
             coalesce(json_agg(
               json_build_object('opcaoId', ci.opcao_id, 'preco', ci.preco, 'ordem', ci.ordem,
                                 'padraoMarcada', ci.padrao_marcada, 'nome', o.nome,
                                 'codigoPdv', o.codigo_pdv)
               order by ci.ordem
             ) filter (where ci.id is not null), '[]') as itens
      from complemento c
      left join complemento_item ci on ci.complemento_id = c.id and ci.deleted_at is null
      left join opcao o on o.id = ci.opcao_id
      where c.tenant_id = ${tenantId} and c.deleted_at is null
      group by c.id
      order by c.nome
    `);
    return res.rows ?? res;
  }

  // Fingerprint de um grupo p/ dedup "idêntico": nome + min/max/obrig + conjunto de
  // opções (nome:preço:código), ordenado → insensível à ordem das opções.
  private fpGrupo(
    nome: string,
    min: number | null,
    max: number | null,
    obrig: boolean,
    ops: { nome: any; codigo: any; preco: any }[],
  ) {
    const n = (s: any) => String(s ?? '').trim().toLowerCase();
    const opsFp = ops
      .map((o) => `${n(o.nome)}:${(Number(o.preco) || 0).toFixed(2)}:${n(o.codigo)}`)
      .sort()
      .join('|');
    return `${n(nome)}#${min ?? 0}#${max ?? ''}#${obrig ? 1 : 0}#${opsFp}`;
  }

  // Sobe os complementos que vieram DIRETO no motor (complemento_grupo com
  // origem_complemento_id nulo — imports Anota Aí/Cardápio Web e o editor antigo do
  // produto) para o CATÁLOGO reutilizável (complemento/opcao/complemento_item), com
  // dedup por conteúdo idêntico, e "adota" o grupo do motor (carimba a origem) para
  // que apareça na aba Complementos e vire reutilizável — sem duplicar pro cliente.
  // Idempotente: rodar 2× não recria nada (os já adotados saem do filtro origem-nula).
  async promoverComplementosParaCatalogo(tenantId: string) {
    const n = (s: any) => String(s ?? '').trim().toLowerCase();
    const opcaoKey = (nome: any, codigo: any) => `${n(nome)}|${n(codigo)}`;

    // dedup de opção (aba Opções) por (nome, código) — pré-carrega o catálogo atual.
    const opcaoMap = new Map<string, string>();
    for (const o of await this.db
      .select({ id: opcao.id, nome: opcao.nome, codigoPdv: opcao.codigoPdv })
      .from(opcao)
      .where(and(eq(opcao.tenantId, tenantId), isNull(opcao.deletedAt)))) {
      opcaoMap.set(opcaoKey(o.nome, o.codigoPdv), o.id);
    }

    // dedup de complemento (grupo) por fingerprint — pré-carrega o catálogo atual.
    const compMap = new Map<string, string>();
    const catComps = await this.db
      .select()
      .from(complemento)
      .where(and(eq(complemento.tenantId, tenantId), isNull(complemento.deletedAt)));
    for (const c of catComps) {
      const its = await this.db
        .select({ nome: opcao.nome, codigoPdv: opcao.codigoPdv, preco: complementoItem.preco })
        .from(complementoItem)
        .innerJoin(opcao, eq(opcao.id, complementoItem.opcaoId))
        .where(and(eq(complementoItem.complementoId, c.id), isNull(complementoItem.deletedAt)));
      const fp = this.fpGrupo(c.nome, c.min, c.max, c.obrigatorio, its.map((x) => ({ nome: x.nome, codigo: x.codigoPdv, preco: x.preco })));
      if (!compMap.has(fp)) compMap.set(fp, c.id);
    }

    // grupos do motor ainda "soltos" (não materializados de nenhum complemento).
    const grupos = await this.db
      .select()
      .from(complementoGrupo)
      .where(and(eq(complementoGrupo.tenantId, tenantId), isNull(complementoGrupo.origemComplementoId), isNull(complementoGrupo.deletedAt)))
      .orderBy(complementoGrupo.produtoId, complementoGrupo.ordem);

    let criados = 0;
    let reusados = 0;
    let vinculados = 0;
    for (const g of grupos) {
      const ops = await this.db
        .select()
        .from(complementoOpcao)
        .where(and(eq(complementoOpcao.grupoId, g.id), isNull(complementoOpcao.deletedAt)))
        .orderBy(complementoOpcao.ordem);
      const fp = this.fpGrupo(g.nome, g.min, g.max, g.obrigatorio, ops.map((o) => ({ nome: o.nome, codigo: o.codigoPdv, preco: o.precoDelta })));

      let compId = compMap.get(fp);
      if (!compId) {
        const regra = g.max === 1 ? 'uma' : 'varias_sem_repeticao';
        const [novo] = await this.db
          .insert(complemento)
          .values({ tenantId, nome: g.nome, regra, obrigatorio: g.obrigatorio, min: g.min ?? 0, max: g.max ?? null })
          .returning();
        compId = novo.id;
        for (const [i, o] of ops.entries()) {
          const k = opcaoKey(o.nome, o.codigoPdv);
          let opId = opcaoMap.get(k);
          if (!opId) {
            const [no] = await this.db
              .insert(opcao)
              .values({
                tenantId,
                nome: o.nome,
                codigoPdv: o.codigoPdv ?? null,
                controlaEstoque: o.controlaEstoque ?? false,
                itemId: o.itemId ?? null,
                produtoRefId: o.produtoRefId ?? null,
                padraoMarcada: o.padraoMarcada ?? false,
              })
              .returning();
            opId = no.id;
            opcaoMap.set(k, opId);
          }
          await this.db.insert(complementoItem).values({
            tenantId,
            complementoId: compId,
            opcaoId: opId,
            preco: String(o.precoDelta ?? '0'),
            padraoMarcada: o.padraoMarcada ?? false,
            ordem: i,
          });
        }
        compMap.set(fp, compId);
        criados++;
      } else {
        reusados++;
      }

      // vincula produto ↔ complemento (se ainda não vinculado).
      const jaLig = await this.db
        .select({ id: produtoComplemento.id })
        .from(produtoComplemento)
        .where(and(eq(produtoComplemento.tenantId, tenantId), eq(produtoComplemento.produtoId, g.produtoId), eq(produtoComplemento.complementoId, compId), isNull(produtoComplemento.deletedAt)));
      if (!jaLig.length) {
        await this.db.insert(produtoComplemento).values({ tenantId, produtoId: g.produtoId, complementoId: compId, ordem: g.ordem ?? 0 });
        vinculados++;
      }

      // adota o grupo do motor: agora é a materialização deste complemento (evita
      // recriar/duplicar) e carimba a origem nas opções p/ re-materialização coerente.
      const agora = new Date();
      await this.db.update(complementoGrupo).set({ origemComplementoId: compId, updatedAt: agora }).where(eq(complementoGrupo.id, g.id));
      for (const o of ops) {
        const opId = opcaoMap.get(opcaoKey(o.nome, o.codigoPdv));
        if (opId) await this.db.update(complementoOpcao).set({ origemOpcaoId: opId, updatedAt: agora }).where(eq(complementoOpcao.id, o.id));
      }
    }
    return { gruposProcessados: grupos.length, complementosCriados: criados, complementosReusados: reusados, produtosVinculados: vinculados };
  }

  private complementoVals(dto: any) {
    const regra = ['uma', 'varias_sem_repeticao', 'varias_com_repeticao'].includes(dto?.regra) ? dto.regra : 'uma';
    const obrigatorio = !!dto?.obrigatorio;
    // 'uma' = radio (máx 1). Vários = min/max configuráveis.
    const max = regra === 'uma' ? 1 : dto?.max != null && dto.max !== '' ? Number(dto.max) : null;
    const min = regra === 'uma' ? (obrigatorio ? 1 : 0) : Math.max(obrigatorio ? 1 : 0, Number(dto?.min) || 0);
    const canaisOk = ['delivery', 'balcao', 'mesa_publico', 'mesa_interno'];
    const canais = Array.isArray(dto?.canais) ? dto.canais.filter((x: any) => canaisOk.includes(x)) : canaisOk;
    return {
      nome: String(dto?.nome ?? '').trim(),
      regra,
      obrigatorio,
      min,
      max,
      canais,
      ativo: dto?.ativo != null ? !!dto.ativo : true,
      imprimeEtiqueta: !!dto?.imprimeEtiqueta, // gera etiqueta do item (mig 168, Fase 5)
    };
  }

  private async salvarItensComplemento(tenantId: string, complementoId: string, itens: any[]) {
    // Soft-delete dos itens antigos (a exclusão precisa propagar pelo sync — P3).
    await this.db
      .update(complementoItem)
      .set({ deletedAt: new Date(), updatedAt: new Date() })
      .where(and(eq(complementoItem.complementoId, complementoId), isNull(complementoItem.deletedAt)));
    const validos = (itens ?? []).filter((it) => it?.opcaoId);
    if (validos.length) {
      await this.db.insert(complementoItem).values(
        validos.map((it, i) => ({
          tenantId,
          complementoId,
          opcaoId: it.opcaoId,
          preco: it.preco != null && it.preco !== '' ? String(Number(it.preco) || 0) : '0',
          padraoMarcada: !!it.padraoMarcada, // pré-marcada nesta etapa (mig 126)
          ordem: it.ordem != null ? Number(it.ordem) : i,
        })),
      );
    }
  }

  async criarComplemento(tenantId: string, dto: any) {
    const vals = this.complementoVals(dto);
    if (!vals.nome) throw new NotFoundException('Informe o nome do complemento.');
    const [row] = await this.db.insert(complemento).values({ tenantId, ...vals }).returning();
    await this.salvarItensComplemento(tenantId, row.id, dto?.itens ?? []);
    return row;
  }

  async atualizarComplemento(tenantId: string, id: string, dto: any) {
    const vals = this.complementoVals(dto);
    const [row] = await this.db
      .update(complemento)
      .set({ ...vals, updatedAt: new Date() })
      .where(and(eq(complemento.id, id), eq(complemento.tenantId, tenantId)))
      .returning();
    if (!row) throw new NotFoundException('Complemento não encontrado');
    if (dto?.itens !== undefined) await this.salvarItensComplemento(tenantId, id, dto.itens);
    // Propaga para os produtos que usam este complemento (materialização de verdade).
    await this.reMaterializarPorComplemento(tenantId, id);
    return row;
  }

  async excluirComplemento(tenantId: string, id: string) {
    // Materializado sai dos produtos que usavam este complemento.
    const alvos = await this.db
      .select({ produtoId: produtoComplemento.produtoId })
      .from(produtoComplemento)
      .where(and(eq(produtoComplemento.tenantId, tenantId), eq(produtoComplemento.complementoId, id), isNull(produtoComplemento.deletedAt)));
    const agora = new Date();
    // Soft-delete em cascata manual (o sync só propaga exclusão por deleted_at — P3):
    // ligação produto↔complemento, os itens do complemento e o próprio complemento.
    await this.db
      .update(produtoComplemento)
      .set({ deletedAt: agora, updatedAt: agora })
      .where(and(eq(produtoComplemento.tenantId, tenantId), eq(produtoComplemento.complementoId, id)));
    await this.db
      .update(complementoItem)
      .set({ deletedAt: agora, updatedAt: agora })
      .where(and(eq(complementoItem.tenantId, tenantId), eq(complementoItem.complementoId, id)));
    await this.db
      .update(complemento)
      .set({ deletedAt: agora, updatedAt: agora })
      .where(and(eq(complemento.id, id), eq(complemento.tenantId, tenantId)));
    await this.materializarProdutos(tenantId, alvos.map((a) => a.produtoId));
    return { ok: true };
  }

  // ----- Produto ↔ complementos (etapas) + materialização (Fase 4) -----
  // A materialização regenera os grupos/opções do MOTOR (complemento_grupo/opcao)
  // a partir dos complementos reutilizáveis ligados ao produto. Só mexe nos grupos
  // com `origem_complemento_id` (os manuais do editor antigo ficam intactos).
  async materializarProduto(tenantId: string, produtoId: string) {
    await this.materializarProdutos(tenantId, [produtoId]);
    return { ok: true };
  }

  // A mesma regeração para VÁRIOS produtos de uma vez: uma transação e ~10 idas ao banco, qualquer
  // que seja a quantidade de produtos, etapas e opções. Antes era um produto por vez e uma linha por
  // vez — salvar a opção "Carne 120 gr" (9 produtos, 19 etapas, 108 linhas) dava ~250 idas ao banco,
  // uns 40 s com o banco em Oregon (ERR-245). O que se grava é o mesmo.
  // `dentroDe`: a transação de quem chama (a troca de códigos), para o código e a regeração valerem juntos.
  async materializarProdutos(tenantId: string, produtoIds: string[], dentroDe?: unknown) {
    const ids = [...new Set((produtoIds ?? []).filter(Boolean))];
    if (!ids.length) return;
    const idsSql = sql.join(ids.map((id) => sql`${id}::uuid`), sql`, `);
    await ((dentroDe ?? this.db) as DrizzleDB).transaction(async (tx) => {
      // Trava os produtos: duas gravações ao mesmo tempo (a opção e a etapa, dois gestores) não
      // recriam os grupos duas vezes — a segunda espera e regera sobre o que a primeira deixou.
      await tx.execute(sql`select id from produto where tenant_id = ${tenantId} and id in (${idsSql}) order by id for update`);

      // 1) Soft-delete dos grupos materializados anteriores e das opções deles — soft para a
      //    remoção/regeração propagar ao EDGE pelo sync; updated_at junto (cursor do push, P3).
      const agora = new Date();
      await tx.execute(sql`
        with grupos as (
          update complemento_grupo set deleted_at = ${agora}, updated_at = ${agora}
           where tenant_id = ${tenantId} and produto_id in (${idsSql})
             and origem_complemento_id is not null and deleted_at is null
          returning id)
        update complemento_opcao set deleted_at = ${agora}, updated_at = ${agora}
         where grupo_id in (select id from grupos) and deleted_at is null`);

      // 2) Os complementos ligados (na ordem definida), os complementos e as opções deles.
      const ligados = await tx
        .select({ produtoId: produtoComplemento.produtoId, complementoId: produtoComplemento.complementoId })
        .from(produtoComplemento)
        .where(and(eq(produtoComplemento.tenantId, tenantId), inArray(produtoComplemento.produtoId, ids), isNull(produtoComplemento.deletedAt)))
        .orderBy(produtoComplemento.produtoId, produtoComplemento.ordem, produtoComplemento.id);
      const compIds = [...new Set(ligados.map((l) => l.complementoId))];
      if (!compIds.length) return;
      const comps = await tx
        .select()
        .from(complemento)
        .where(and(eq(complemento.tenantId, tenantId), inArray(complemento.id, compIds), isNull(complemento.deletedAt)));
      const compPorId = new Map(comps.map((c) => [c.id, c]));
      const ativos = comps.filter((c) => c.ativo !== false).map((c) => c.id);
      if (!ativos.length) return;
      // Opções ligadas ao complemento → opções do grupo (com o link de estoque da opção).
      const itens = await tx
        .select({
          complementoId: complementoItem.complementoId,
          preco: complementoItem.preco,
          padraoItem: complementoItem.padraoMarcada,
          opcaoId: opcao.id,
          nome: opcao.nome,
          tipo: opcao.tipo,
          itemId: opcao.itemId,
          itemUnidade: opcao.itemUnidade,
          produtoRefId: opcao.produtoRefId,
          codigoPdv: opcao.codigoPdv,
          controlaEstoque: opcao.controlaEstoque,
          padraoOpcao: opcao.padraoMarcada,
        })
        .from(complementoItem)
        .innerJoin(opcao, eq(opcao.id, complementoItem.opcaoId))
        .where(and(eq(complementoItem.tenantId, tenantId), inArray(complementoItem.complementoId, ativos), isNull(complementoItem.deletedAt), isNull(opcao.deletedAt)))
        .orderBy(complementoItem.complementoId, complementoItem.ordem, complementoItem.id);
      const itensPorComp = new Map<string, typeof itens>();
      for (const it of itens) itensPorComp.set(it.complementoId, [...(itensPorComp.get(it.complementoId) ?? []), it]);
      // Unidade e conversões dos insumos ligados: a quantidade que sai do estoque é gravada na
      // unidade DELE (mig 309) — 1 unidade de um bacon em kg (1 kg = 72) = 0,01389 kg.
      // Pela conexão desta transação (`tx`), não por outra do pool — a mesma espera circular do EST-R1-64 (V136).
      const unidadesDosInsumos = await this.fichas.unidadesDosItens(
        tenantId,
        itens.map((it) => (it.tipo === 'insumo' ? it.itemId : null)),
        tx,
      );

      // 3) Um grupo por etapa ativa (a ordem conta as etapas puladas, como sempre) e as opções dele.
      const grupos: (typeof complementoGrupo.$inferInsert)[] = [];
      const ordemNoProduto = new Map<string, number>();
      for (const lig of ligados) {
        const i = ordemNoProduto.get(lig.produtoId) ?? 0;
        ordemNoProduto.set(lig.produtoId, i + 1);
        const comp = compPorId.get(lig.complementoId);
        if (!comp || comp.ativo === false) continue;
        grupos.push({
          tenantId,
          produtoId: lig.produtoId,
          nome: comp.nome,
          tipo: 'adicionar', // etapa de escolha/adição (motor)
          min: comp.min ?? 0,
          max: comp.max ?? null,
          obrigatorio: comp.obrigatorio ?? false,
          ordem: i,
          origemComplementoId: comp.id,
        });
      }
      const grupoDe = new Map<string, string>();
      for (let k = 0; k < grupos.length; k += LOTE_MATERIALIZAR) {
        const criados = await tx
          .insert(complementoGrupo)
          .values(grupos.slice(k, k + LOTE_MATERIALIZAR))
          .returning({ id: complementoGrupo.id, produtoId: complementoGrupo.produtoId, ordem: complementoGrupo.ordem });
        for (const g of criados) grupoDe.set(`${g.produtoId}:${g.ordem}`, g.id);
      }
      const opcoes: (typeof complementoOpcao.$inferInsert)[] = [];
      for (const g of grupos) {
        const grupoId = grupoDe.get(`${g.produtoId}:${g.ordem}`) as string;
        for (const [j, it] of (itensPorComp.get(g.origemComplementoId as string) ?? []).entries()) {
          // mig 126 — discriminador: SEM código PDV a opção é INFORMATIVA (observação:
          // "ponto de carne", "talheres"): não baixa estoque, não soma preço e não
          // carrega link de estoque. COM código PDV é item real.
          const informativa = !(it.codigoPdv ?? '').trim();
          opcoes.push({
            tenantId,
            grupoId,
            nome: it.nome,
            precoDelta: informativa ? '0' : it.preco != null ? String(it.preco) : '0',
            // Link de baixa por tipo de opção: insumo→item; simples/ficha→produto (se houver).
            itemId: informativa ? null : it.tipo === 'insumo' ? it.itemId ?? null : null,
            produtoRefId: informativa ? null : it.tipo !== 'insumo' ? it.produtoRefId ?? null : null,
            quantidade: String(this.quantidadeDoInsumo(it, unidadesDosInsumos)),
            codigoPdv: informativa ? null : it.codigoPdv,
            controlaEstoque: informativa ? false : !!it.controlaEstoque,
            // Pré-marcada: o item da etapa manda; se não, o padrão da própria opção.
            padraoMarcada: !!(it.padraoItem || it.padraoOpcao),
            ordem: j,
            origemOpcaoId: it.opcaoId,
          });
        }
      }
      for (let k = 0; k < opcoes.length; k += LOTE_MATERIALIZAR) await tx.insert(complementoOpcao).values(opcoes.slice(k, k + LOTE_MATERIALIZAR));
    });
  }

  // Os produtos que usam algum destes complementos (uma consulta).
  private async produtosDosComplementos(tenantId: string, complementoIds: string[]): Promise<string[]> {
    const ids = [...new Set(complementoIds.filter(Boolean))];
    if (!ids.length) return [];
    const alvos = await this.db
      .select({ produtoId: produtoComplemento.produtoId })
      .from(produtoComplemento)
      .where(and(eq(produtoComplemento.tenantId, tenantId), inArray(produtoComplemento.complementoId, ids), isNull(produtoComplemento.deletedAt)));
    return [...new Set(alvos.map((a) => a.produtoId))];
  }

  // Quanto da unidade do ESTOQUE sai a cada vez que a opção é escolhida. Sem insumo ligado, sem
  // unidade escolhida ou com unidade que o insumo não tem mais: 1 (o comportamento de sempre).
  private quantidadeDoInsumo(
    it: { tipo: string; itemId: string | null; itemUnidade: string | null },
    unidades: Map<string, { unidade: string; conversoes: any[] }>,
  ): number {
    if (it.tipo !== 'insumo' || !it.itemId || !it.itemUnidade) return 1;
    const u = unidades.get(it.itemId);
    const fator = u ? fatorParaEstoque(it.itemUnidade, u.unidade, u.conversoes) : null;
    return fator == null ? 1 : arredondarEstoque(fator);
  }

  // ----- Direcionamento do catálogo (tela em massa: produto → KDS/impressora) -----
  // Lista os produtos com os destinos JÁ definidos + os campos usados nos filtros
  // (categoria, setor, preparado×pronto). Sem destino = herda setor/impressora única.
  async listarDirecionamento(tenantId: string) {
    const res: any = await this.db.execute(sql`
      select p.id, p.nome, p.tipo, p.ficha_id as "fichaId",
             p.categoria_id as "categoriaId", c.nome as "categoriaNome",
             p.setor_producao_id as "setorProducaoId", s.nome as "setorNome",
             p.disponivel_cardapio as "disponivelCardapio",
             p.disponivel_balcao as "disponivelBalcao",
             p.vai_para_producao as "vaiParaProducao",
             coalesce(
               (select json_agg(d.equipamento_id) from produto_destino_producao d
                 where d.produto_id = p.id and d.tenant_id = p.tenant_id),
               '[]'
             ) as destinos
      from produto p
      left join categoria_produto c on c.id = p.categoria_id
      left join setor s on s.id = p.setor_producao_id
      where p.tenant_id = ${tenantId} and p.deleted_at is null and p.ativo = true
      order by c.nome nulls last, p.nome
    `);
    return (res.rows ?? res).map((r: any) => ({
      ...r,
      destinos: Array.isArray(r.destinos) ? r.destinos.filter(Boolean) : [],
      // "Preparado" = tem ficha técnica (explode ao vender). Sem ficha = pronto/revenda.
      preparado: !!r.fichaId,
    }));
  }

  // Grava o direcionamento de VÁRIOS produtos de uma vez.
  //  modo 'substituir' = troca os destinos; 'adicionar' = soma aos existentes.
  //
  // Uma transação e duas consultas, qualquer que seja a quantidade de produtos. Antes era um laço
  // (apagar, ler e inserir POR produto, sem transação): "marcar todos" virava centenas de idas ao
  // banco e, se uma falhasse no meio, parte dos produtos ficava sem destino nenhum. Só entra o que
  // é DESTA empresa: o produto pelo `tenant_id` e o destino tem de ser KDS ou impressora dela.
  async setDirecionamentoLote(
    tenantId: string,
    produtoIds: string[],
    equipamentoIds: string[],
    modo: 'substituir' | 'adicionar' = 'substituir',
    ator?: { id: string | null; perfil: string | null },
  ) {
    const lista = (v: unknown): string[] => [...new Set((Array.isArray(v) ? v : []).filter((x): x is string => typeof x === 'string' && !!x))];
    const produtos = lista(produtoIds);
    const equipamentos = lista(equipamentoIds);
    if (!produtos.length) throw new BadRequestException('Selecione ao menos um produto.');
    const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    if (![...produtos, ...equipamentos].every((x) => UUID.test(x))) throw new BadRequestException('Produto ou destino inválido.');
    // KDS ou impressora desta empresa e em uso (o fora de uso é recusado pelo nome); os nomes vão
    // para a auditoria — uma consulta só.
    const destinos = await destinosDeProducaoConferidos(this.db, tenantId, equipamentos);

    const alterados = await this.db.transaction(async (tx) => {
      if (modo === 'substituir') {
        // Sai só o destino que não continua: a linha que fica não é regravada.
        await tx
          .delete(produtoDestinoProducao)
          .where(
            and(
              eq(produtoDestinoProducao.tenantId, tenantId),
              inArray(produtoDestinoProducao.produtoId, produtos),
              equipamentos.length ? notInArray(produtoDestinoProducao.equipamentoId, equipamentos) : undefined,
            ),
          );
      }
      // A quantidade CONFIRMADA (IMP-R1-20 da auditoria da Impressão, 28/11/2026): só os produtos vivos desta empresa contam e
      // ganham destino — o excluído no meio da seleção (ou o de outra empresa) fica de fora, e a tela anuncia o que o servidor
      // gravou ("salvo em 1 de 2"), nunca a seleção inteira.
      const doTenant: any = await tx.execute(sql`
        select count(*)::int as n from produto p
         where p.tenant_id = ${tenantId} and p.deleted_at is null
           and p.id in (${sql.join(produtos.map((id) => sql`${id}::uuid`), sql`, `)})`);
      if (equipamentos.length) {
        // Produto × destino que ainda não existe; o índice único (produto, destino) segura a corrida.
        await tx.execute(sql`
          insert into produto_destino_producao (tenant_id, produto_id, equipamento_id)
          select p.tenant_id, p.id, e.id
            from produto p
            join equipamento e on e.tenant_id = p.tenant_id
           where p.tenant_id = ${tenantId} and p.deleted_at is null
             and p.id in (${sql.join(produtos.map((id) => sql`${id}::uuid`), sql`, `)})
             and e.id in (${sql.join(equipamentos.map((id) => sql`${id}::uuid`), sql`, `)})
          on conflict (produto_id, equipamento_id) do nothing`);
      }
      return Number((doTenant.rows ?? doTenant)[0]?.n ?? 0);
    });

    await this.auditoria.registrar({
      tenantId,
      atorId: ator?.id ?? null,
      atorPerfil: ator?.perfil ?? '',
      tipo: 'cadastro',
      acao: 'direcionou_produtos',
      entidadeTipo: 'produto',
      entidadeId: null,
      detalhe: { produtos: alterados, modo, destinos: destinos.map((d) => d.nome) },
    });
    return { ok: true, produtos: alterados, destinos: equipamentos.length };
  }

  // ----- Destinos próprios de COMPLEMENTO e OPÇÃO (mig 127) -----
  // Vazio = herda do produto (padrão). Preenchido = prevalece sobre o do produto.
  async getComplementoDestinos(tenantId: string, complementoId: string) {
    const rows = await this.db
      .select({ equipamentoId: complementoDestinoProducao.equipamentoId })
      .from(complementoDestinoProducao)
      .where(
        and(
          eq(complementoDestinoProducao.tenantId, tenantId),
          eq(complementoDestinoProducao.complementoId, complementoId),
        ),
      );
    return rows.map((r) => r.equipamentoId);
  }

  async setComplementoDestinos(tenantId: string, complementoId: string, ids: string[]) {
    // Conferido ANTES de apagar: a recusa não deixa o complemento sem destino.
    const lista = await conferirDestinosDeProducao(this.db, tenantId, ids);
    await this.db
      .delete(complementoDestinoProducao)
      .where(
        and(
          eq(complementoDestinoProducao.tenantId, tenantId),
          eq(complementoDestinoProducao.complementoId, complementoId),
        ),
      );
    if (lista.length) {
      await this.db.insert(complementoDestinoProducao).values(
        lista.map((equipamentoId) => ({ tenantId, complementoId, equipamentoId })),
      );
    }
    return { ok: true };
  }

  async getOpcaoDestinos(tenantId: string, opcaoId: string) {
    const rows = await this.db
      .select({ equipamentoId: opcaoDestinoProducao.equipamentoId })
      .from(opcaoDestinoProducao)
      .where(
        and(eq(opcaoDestinoProducao.tenantId, tenantId), eq(opcaoDestinoProducao.opcaoId, opcaoId)),
      );
    return rows.map((r) => r.equipamentoId);
  }

  async setOpcaoDestinos(tenantId: string, opcaoId: string, ids: string[]) {
    // Conferido ANTES de apagar (antes não conferia nada: aceitava PDV, revogado, de outra empresa).
    const lista = await conferirDestinosDeProducao(this.db, tenantId, ids);
    await this.db
      .delete(opcaoDestinoProducao)
      .where(
        and(eq(opcaoDestinoProducao.tenantId, tenantId), eq(opcaoDestinoProducao.opcaoId, opcaoId)),
      );
    if (lista.length) {
      await this.db.insert(opcaoDestinoProducao).values(
        lista.map((equipamentoId) => ({ tenantId, opcaoId, equipamentoId })),
      );
    }
    return { ok: true };
  }

  async getProdutoComplementos(tenantId: string, produtoId: string) {
    return this.db
      .select({ complementoId: produtoComplemento.complementoId, ordem: produtoComplemento.ordem })
      .from(produtoComplemento)
      .where(and(eq(produtoComplemento.tenantId, tenantId), eq(produtoComplemento.produtoId, produtoId), isNull(produtoComplemento.deletedAt)))
      .orderBy(produtoComplemento.ordem);
  }

  async setProdutoComplementos(tenantId: string, produtoId: string, ids: string[]) {
    // Soft-delete das ligações antigas (a troca precisa propagar pelo sync — P3).
    await this.db
      .update(produtoComplemento)
      .set({ deletedAt: new Date(), updatedAt: new Date() })
      .where(and(eq(produtoComplemento.tenantId, tenantId), eq(produtoComplemento.produtoId, produtoId), isNull(produtoComplemento.deletedAt)));
    const lista = (ids ?? []).filter(Boolean);
    if (lista.length) {
      await this.db.insert(produtoComplemento).values(
        lista.map((complementoId, i) => ({ tenantId, produtoId, complementoId, ordem: i })),
      );
    }
    await this.materializarProduto(tenantId, produtoId);
    return { ok: true };
  }

  // Reaplica a materialização em todos os produtos que usam um complemento (de uma vez).
  private async reMaterializarPorComplemento(tenantId: string, complementoId: string) {
    await this.materializarProdutos(tenantId, await this.produtosDosComplementos(tenantId, [complementoId]));
  }

  // Reaplica em todos os produtos cujos complementos usam uma opção — cada produto UMA vez, mesmo
  // que duas etapas dele tenham a opção (antes era refeito uma vez por etapa).
  private async reMaterializarPorOpcao(tenantId: string, opcaoId: string) {
    await this.materializarProdutos(tenantId, await this.produtosDasOpcoes(tenantId, [opcaoId]));
  }

  // Os produtos que têm alguma destas opções numa etapa ligada (uma consulta).
  private async produtosDasOpcoes(tenantId: string, opcaoIds: string[]): Promise<string[]> {
    const ids = [...new Set(opcaoIds.filter(Boolean))];
    if (!ids.length) return [];
    const alvos = await this.db
      .selectDistinct({ produtoId: produtoComplemento.produtoId })
      .from(produtoComplemento)
      .innerJoin(complementoItem, and(eq(complementoItem.complementoId, produtoComplemento.complementoId), eq(complementoItem.tenantId, produtoComplemento.tenantId)))
      .where(and(eq(produtoComplemento.tenantId, tenantId), inArray(complementoItem.opcaoId, ids), isNull(complementoItem.deletedAt), isNull(produtoComplemento.deletedAt)));
    return alvos.map((a) => a.produtoId);
  }

  private opcaoVals(dto: any) {
    const tipo = ['simples', 'ficha', 'insumo'].includes(dto?.tipo) ? dto.tipo : 'simples';
    return {
      nome: String(dto?.nome ?? '').trim(),
      codigoPdv: dto?.codigoPdv?.trim() || null,
      descricao: dto?.descricao?.trim() || null,
      imagemRef: dto?.imagemRef || null,
      tipo,
      precoCusto: dto?.precoCusto != null && dto.precoCusto !== '' ? String(Number(dto.precoCusto) || 0) : '0',
      controlaEstoque: !!dto?.controlaEstoque,
      // Só guarda a referência do tipo escolhido (evita lixo dos outros tipos).
      fichaId: tipo === 'ficha' ? dto?.fichaId || null : null,
      itemId: tipo === 'insumo' ? dto?.itemId || null : null,
      produtoRefId: tipo === 'simples' ? dto?.produtoRefId || null : null,
      // mig 126 — pré-marcada por padrão (ex.: "Talheres? Sim"). Útil sobretudo nas
      // opções informativas (sem código PDV), que servem de observação ao preparo.
      padraoMarcada: !!dto?.padraoMarcada,
      ativo: dto?.ativo != null ? !!dto.ativo : true,
      esgotado: dto?.esgotado != null ? !!dto.esgotado : false,
    };
  }

  // podeCusto: quem chama pode ver/alterar valores em R$ (a rota passa `ver_financeiro`). Sem
  // isso o custo digitado é ignorado ao gravar e não volta na resposta.
  async criarOpcaoCatalogo(tenantId: string, dto: any, podeCusto = true) {
    const vals = this.opcaoVals(dto);
    if (!vals.nome) throw new NotFoundException('Informe o nome da opção.');
    if (!podeCusto) vals.precoCusto = '0';
    // Preço no iFood (mig 369): um por opção = por código PDV; só com o direito ligado.
    const ifood = await this.camposIfood(tenantId, dto, false);
    const { unidade: itemUnidade } = await this.vinculoComEstoque(tenantId, vals.itemId, dto?.itemUnidade);
    const [row] = await this.db.insert(opcao).values({ tenantId, ...vals, ...ifood, itemUnidade }).returning();
    return podeCusto ? row : { ...row, precoCusto: null };
  }

  async atualizarOpcao(tenantId: string, id: string, dto: any, podeCusto = true) {
    const vals: Record<string, any> = this.opcaoVals(dto);
    // O custo só muda quando quem salva pode ver valores E mandou o campo. Ausente (ou vazio)
    // mantém o que estava: a tela de quem não vê o custo recebe nulo e devolve nulo — pausar a
    // opção por ela zerava o custo.
    const mandouCusto = dto?.precoCusto != null && dto.precoCusto !== '';
    if (!podeCusto || !mandouCusto) delete vals.precoCusto;
    // Preço no iFood (mig 369): ausente mantém (a pausa pela lista regrava a opção sem ele).
    Object.assign(vals, await this.camposIfood(tenantId, dto, false));
    // Unidade da ligação com o insumo: quem não manda o campo (telas que regravam a opção
    // inteira para mudar "esgotado", por exemplo) mantém a que estava — se o insumo é o mesmo.
    let unidadePedida = dto?.itemUnidade;
    if (unidadePedida === undefined && vals.itemId) {
      const [atual] = await this.db
        .select({ itemId: opcao.itemId, itemUnidade: opcao.itemUnidade })
        .from(opcao)
        .where(and(eq(opcao.id, id), eq(opcao.tenantId, tenantId)));
      if (atual?.itemId === vals.itemId) unidadePedida = atual.itemUnidade;
    }
    const { unidade: itemUnidade } = await this.vinculoComEstoque(tenantId, vals.itemId, unidadePedida);
    const [row] = await this.db
      .update(opcao)
      .set({ ...vals, itemUnidade, updatedAt: new Date() })
      .where(and(eq(opcao.id, id), eq(opcao.tenantId, tenantId)))
      .returning();
    if (!row) throw new NotFoundException('Opção não encontrada');
    // Nome/preço-custo/estoque da opção mudou → repropaga aos produtos afetados.
    await this.reMaterializarPorOpcao(tenantId, id);
    return podeCusto ? row : { ...row, precoCusto: null };
  }

  async excluirOpcao(tenantId: string, id: string) {
    // Soft-delete p/ propagar a exclusão pelo sync (P3). Rematerializa quem a usava.
    await this.db
      .update(opcao)
      .set({ deletedAt: new Date(), updatedAt: new Date() })
      .where(and(eq(opcao.id, id), eq(opcao.tenantId, tenantId)));
    await this.reMaterializarPorOpcao(tenantId, id);
    return { ok: true };
  }

  // Coleta os complementos que usam qualquer uma das opções (para rematerializar
  // UMA vez por complemento, não uma vez por opção).
  private async complementosDeOpcoes(tenantId: string, ids: string[]): Promise<string[]> {
    if (!ids.length) return [];
    const comps = await this.db
      .select({ complementoId: complementoItem.complementoId })
      .from(complementoItem)
      .where(and(eq(complementoItem.tenantId, tenantId), inArray(complementoItem.opcaoId, ids), isNull(complementoItem.deletedAt)));
    return [...new Set(comps.map((c) => c.complementoId))];
  }

  // Exclusão em MASSA: um único UPDATE (soft-delete) + rematerializa os complementos
  // afetados uma vez cada. Evita centenas de requisições/queries do delete 1-a-1.
  async excluirOpcoesMassa(tenantId: string, ids: unknown) {
    const alvo = idsDaMassaDeOpcoes(ids); // acima do teto: 400 antes de alterar (EST-R1-49)
    if (!alvo.length) return { ok: true, excluidas: 0 };
    const comps = await this.complementosDeOpcoes(tenantId, alvo); // antes de apagar
    const res = await this.db
      .update(opcao)
      .set({ deletedAt: new Date(), updatedAt: new Date() })
      .where(and(eq(opcao.tenantId, tenantId), inArray(opcao.id, alvo), isNull(opcao.deletedAt)))
      .returning({ id: opcao.id });
    await this.materializarProdutos(tenantId, await this.produtosDosComplementos(tenantId, comps));
    return { ok: true, excluidas: res.length };
  }

  // Preço de custo em MASSA: um único UPDATE + rematerializa os afetados.
  async precoCustoOpcoesMassa(tenantId: string, ids: unknown, precoCusto: unknown) {
    const alvo = idsDaMassaDeOpcoes(ids); // acima do teto: 400 antes de alterar (EST-R1-49)
    if (!alvo.length) return { ok: true, atualizadas: 0 };
    // O valor exato que a tela manda (V158): sem valor, texto ou negativo é 400 — o `Number(x) || 0` da rota ZERAVA o custo de
    // todas as opções escolhidas.
    const n = typeof precoCusto === 'string' && precoCusto.trim() !== '' ? Number(precoCusto) : precoCusto;
    if (typeof n !== 'number' || !Number.isFinite(n) || n < 0)
      throw new BadRequestException('Informe um preço de custo válido (zero ou mais). Nada foi alterado.');
    const valor = String(n);
    const res = await this.db
      .update(opcao)
      .set({ precoCusto: valor, updatedAt: new Date() })
      .where(and(eq(opcao.tenantId, tenantId), inArray(opcao.id, alvo), isNull(opcao.deletedAt)))
      .returning({ id: opcao.id });
    await this.materializarProdutos(tenantId, await this.produtosDasOpcoes(tenantId, alvo));
    return { ok: true, atualizadas: res.length };
  }

  /**
   * O código PDV de vários produtos e opções, direto da lista (Cadastros › Cardápio). Uma transação: ou tudo entra, ou nada,
   * e a recusa diz a linha. Cada troca confere o código que a tela leu. Código que está em OUTRO produto é recusado mesmo que
   * ele também mude neste pedido: a troca cruzada (A↔B) passa aqui, mas o sync aplica linha a linha, bate no índice único do
   * outro lado e descarta a linha em silêncio. Quem troca faz em dois passos, e o `updated_at` mantém a ordem.
   */
  async trocarCodigosPdv(tenantId: string, corpo: unknown, ator: Ator) {
    const { trocas, recusas: doPedido } = lerTrocasDeCodigo(corpo);
    if (doPedido.length) throw codigosRecusados(doPedido);
    if (!trocas.length) return { ok: true, alterados: 0, produtos: 0, opcoes: 0 };

    const deProduto = trocas.filter((t) => t.tipo === 'produto');
    const deOpcao = trocas.filter((t) => t.tipo === 'opcao');
    const usamAsOpcoes = await this.produtosDasOpcoes(tenantId, deOpcao.map((t) => t.id));
    const linhas = (r: any): any[] => (Array.isArray(r) ? r : (r?.rows ?? []));
    const idsSql = (ids: string[]) => sql.join(ids.map((id) => sql`${id}::uuid`), sql`, `);
    const valores = (l: TrocaDeCodigo[]) => sql.join(l.map((t) => sql`(${t.id}::uuid, ${t.para}::text)`), sql`, `);
    const nomes = new Map<string, string>();

    try {
      await this.db.transaction(async (tx) => {
        // A ordem das travas é a de quem salva uma opção: a opção, depois os produtos (por id).
        const opcoesAtuais = deOpcao.length
          ? linhas(await tx.execute(sql`
              select id, nome, codigo_pdv as codigo from opcao
               where tenant_id = ${tenantId} and deleted_at is null and id in (${idsSql(deOpcao.map((t) => t.id))})
               order by id for update`))
          : [];
        const paraTravar = [...new Set([...deProduto.map((t) => t.id), ...usamAsOpcoes])];
        const produtosAtuais = paraTravar.length
          ? linhas(await tx.execute(sql`
              select id, nome, codigo from produto
               where tenant_id = ${tenantId} and deleted_at is null and id in (${idsSql(paraTravar)})
               order by id for update`))
          : [];

        const atual = new Map<string, { nome: string; codigo: string | null }>();
        for (const o of opcoesAtuais) atual.set(`opcao:${o.id}`, o);
        for (const p of produtosAtuais) atual.set(`produto:${p.id}`, p);
        const recusas: RecusaDeCodigo[] = [];
        for (const t of trocas) {
          const a = atual.get(`${t.tipo}:${t.id}`);
          if (!a) {
            recusas.push({ tipo: t.tipo, id: t.id, motivo: 'este item não existe mais' });
            continue;
          }
          nomes.set(`${t.tipo}:${t.id}`, a.nome);
          if (codigoLimpo(a.codigo) !== t.de)
            recusas.push({ tipo: t.tipo, id: t.id, motivo: `"${a.nome}" mudou enquanto você editava: o código agora é ${codigoLimpo(a.codigo) ?? 'vazio'}` });
        }

        const novosDeProduto = deProduto.filter((t) => t.para);
        if (novosDeProduto.length) {
          const codigos = sql.join(novosDeProduto.map((t) => sql`${t.para}`), sql`, `);
          const emUso = linhas(await tx.execute(sql`
            select id, nome, btrim(codigo) as codigo from produto
             where tenant_id = ${tenantId} and deleted_at is null and btrim(codigo) in (${codigos})`));
          const variacoes = linhas(await tx.execute(sql`
            select v.nome, p.nome as produto, btrim(v.codigo) as codigo
              from produto_variacao v join produto p on p.id = v.produto_id and p.deleted_at is null
             where v.tenant_id = ${tenantId} and v.deleted_at is null and btrim(v.codigo) in (${codigos})`));
          for (const t of novosDeProduto) {
            const outro = emUso.find((p) => p.codigo === t.para && String(p.id) !== t.id);
            const variacao = variacoes.find((v) => v.codigo === t.para);
            if (outro) recusas.push({ tipo: 'produto', id: t.id, motivo: `o código ${t.para} ainda está em "${outro.nome}": troque o de lá e salve primeiro` });
            else if (variacao) recusas.push({ tipo: 'produto', id: t.id, motivo: `o código ${t.para} já está na variação "${variacao.nome}" de "${variacao.produto}"` });
          }
        }
        if (recusas.length) throw codigosRecusados(recusas);

        const agora = new Date();
        if (deOpcao.length) {
          await tx.execute(sql`
            update opcao o set codigo_pdv = v.para, updated_at = ${agora}
              from (values ${valores(deOpcao)}) as v(id, para)
             where o.id = v.id and o.tenant_id = ${tenantId}`);
          // Depois de gravar, para a troca entre duas opções valer: o canal acha a opção pelo código DENTRO do produto
          // (`resolverComplementosPorCodigo`), então duas opções do mesmo produto não podem ter o mesmo.
          const novos = deOpcao.filter((t) => t.para);
          if (novos.length && usamAsOpcoes.length) {
            const codigos = sql.join(novos.map((t) => sql`${t.para}`), sql`, `);
            const repetidos = linhas(await tx.execute(sql`
              with daqui as (
                select pc.produto_id, btrim(o.codigo_pdv) as codigo, o.id::text as chave, o.nome
                  from produto_complemento pc
                  join complemento c on c.id = pc.complemento_id and c.tenant_id = pc.tenant_id
                       and c.deleted_at is null and c.ativo is not false
                  join complemento_item ci on ci.complemento_id = c.id and ci.tenant_id = c.tenant_id and ci.deleted_at is null
                  join opcao o on o.id = ci.opcao_id and o.deleted_at is null
                 where pc.tenant_id = ${tenantId} and pc.deleted_at is null
                   and pc.produto_id in (${idsSql(usamAsOpcoes)}) and btrim(o.codigo_pdv) in (${codigos})
                union all
                select g.produto_id, btrim(co.codigo_pdv), co.id::text, co.nome
                  from complemento_grupo g
                  join complemento_opcao co on co.grupo_id = g.id and co.deleted_at is null
                 where g.tenant_id = ${tenantId} and g.deleted_at is null and g.origem_complemento_id is null
                   and g.produto_id in (${idsSql(usamAsOpcoes)}) and btrim(co.codigo_pdv) in (${codigos})
              )
              select d.codigo, p.nome as produto, array_agg(distinct d.nome) as nomes
                from daqui d join produto p on p.id = d.produto_id
               group by d.codigo, p.nome
              having count(distinct d.chave) > 1`));
            for (const r of repetidos) {
              for (const t of novos.filter((x) => x.para === r.codigo))
                recusas.push({ tipo: 'opcao', id: t.id, motivo: `o código ${r.codigo} ficaria em mais de uma opção de "${r.produto}" (${(r.nomes as string[]).join(', ')})` });
            }
            if (recusas.length) throw codigosRecusados(recusas);
          }
        }
        if (deProduto.length) {
          await tx.execute(sql`
            update produto p set codigo = v.para, updated_at = ${agora}
              from (values ${valores(deProduto)}) as v(id, para)
             where p.id = v.id and p.tenant_id = ${tenantId}`);
        }
        // Sem código a opção vira observação (não cobra nem baixa): a venda lê a cópia regerada aqui.
        await this.materializarProdutos(tenantId, usamAsOpcoes, tx);
      });
    } catch (e: any) {
      // Outra pessoa gravou o mesmo código de produto no meio: o índice único segura e a tela diz por quê.
      if ((e?.code ?? e?.cause?.code) === '23505')
        throw codigosRecusados(deProduto.map((t) => ({ tipo: t.tipo, id: t.id, motivo: `o código ${t.para ?? ''} acabou de ser usado em outro produto` })));
      throw e;
    }

    if (deProduto.length) void this.flash.flashProdutos(deProduto.map((t) => t.id));
    await this.auditoria.registrar({
      tenantId,
      atorId: ator.id,
      atorPerfil: ator.perfil ?? '',
      tipo: 'cadastro',
      acao: 'trocou_codigo_pdv',
      entidadeTipo: 'catalogo',
      entidadeId: null,
      detalhe: { origem: 'cadastros_cardapio', trocas: trocas.map((t) => ({ ...t, nome: nomes.get(`${t.tipo}:${t.id}`) ?? null })) },
    });
    return { ok: true, alterados: trocas.length, produtos: deProduto.length, opcoes: deOpcao.length };
  }

  /**
   * Os códigos fiscais (NCM, CFOP, CSOSN e a classificação do IBS e da CBS) de um ou mais produtos — a porta da conferência fiscal. A
   * gravação mora aqui para levar o que toda mudança do cadastro leva: o `updated_at`, por onde ela desce à loja, e o aviso rápido.
   *
   * O que a tela mostrou (`de`) é conferido com os produtos JÁ travados: um que mudou recusa a operação inteira, com os códigos de
   * agora. `antes` abre a transação: pega a vez de quem chama e devolve o resultado se a mesma tentativa já foi feita (nada muda).
   * `depois` grava o que acompanha a correção (o histórico, a auditoria): entra junto ou volta tudo. No impasse a transação se repete
   * inteira, então os dois só mexem no banco, e só pelo `tx`.
   */
  async corrigirCodigosFiscais<T>(
    tenantId: string,
    correcoes: CorrecaoFiscal[],
    passos: { antes: (tx: any) => Promise<T | null>; depois: (tx: any) => Promise<T> },
  ): Promise<{ feito: T; repetido: boolean }> {
    const linhas = (r: any): any[] => (Array.isArray(r) ? r : (r?.rows ?? []));
    const ids = correcoes.map((c) => c.id);
    const novos = correcoes.map((c) => ({
      id: c.id, ncm: c.para.ncm ?? null, cfop: c.para.cfop ?? null, csosn: c.para.csosn ?? null, cclasstrib: c.para.cClassTrib ?? null,
    }));

    const r = await repetirNoImpasse(() =>
      this.db.transaction(async (tx) => {
        const jaFeito = await passos.antes(tx);
        if (jaFeito) return { feito: jaFeito, repetido: true };

        const atuais = linhas(await tx.execute(sql`
          select id::text as id, nome, ncm, cfop, csosn, ibscbs_cclass_trib as "cClassTrib" from produto
           where tenant_id = ${tenantId} and deleted_at is null and id in (${sql.join(ids.map((id) => sql`${id}::uuid`), sql`, `)})
           order by id for update`));
        const agoraEm = new Map(atuais.map((a) => [a.id as string, { nome: String(a.nome), codigos: codigosDoCadastro(a as Codigos) }]));
        const mudaram = correcoes.filter((c) => {
          const a = agoraEm.get(c.id);
          return !a || !mesmosCodigos(a.codigos, c.de);
        });
        if (mudaram.length)
          throw new ConflictException({
            message:
              mudaram.length === 1
                ? 'O produto mudou depois que você abriu. Nada foi corrigido: confira os códigos de agora.'
                : `${mudaram.length} produtos mudaram depois que você abriu. Nada foi corrigido: confira os códigos de agora.`,
            code: 'PRODUTO_MUDOU',
            // Sem os códigos = o produto não existe mais.
            details: { produtos: mudaram.map((c) => ({ id: c.id, nome: agoraEm.get(c.id)?.nome ?? null, codigos: agoraEm.get(c.id)?.codigos ?? null })) },
          });

        await tx.execute(sql`
          update produto p
             set ncm = coalesce(v.ncm, p.ncm), cfop = coalesce(v.cfop, p.cfop), csosn = coalesce(v.csosn, p.csosn),
                 ibscbs_cclass_trib = coalesce(v.cclasstrib, p.ibscbs_cclass_trib), updated_at = ${new Date()}
            from jsonb_to_recordset(${JSON.stringify(novos)}::jsonb) as v(id uuid, ncm text, cfop text, csosn text, cclasstrib text)
           where p.id = v.id and p.tenant_id = ${tenantId}`);
        return { feito: await passos.depois(tx), repetido: false };
      }),
    );
    if (!r.repetido) void this.flash.flashProdutos(ids);
    return r;
  }

  // ----- Produtos -----
  // verFin: o perfil pode ver valores financeiros? Só então o custo (custo efetivo
  // derivado da ficha / item de estoque / override) é devolvido — senão vem null.
  async listar(tenantId: string, verFin = false, atual: string | null = null) {
    const res: any = await this.db.execute(sql`
      select p.id, p.codigo, p.nome, p.descricao, p.tipo,
             p.unidade_medida as "unidadeMedida", p.preco_venda as "precoVenda",
             p.preco_cardapio as "precoCardapio",
             p.preco_custo as "precoCusto", p.controla_estoque as "controlaEstoque",
             p.validade_dias as "validadeDias", p.vai_para_producao as "vaiParaProducao",
             p.controla_validade as "controlaValidade",
             p.validade_fechado_dias as "validadeFechadoDias",
             p.validade_aberto_dias as "validadeAbertoDias",
             p.disponivel_cardapio as "disponivelCardapio",
             p.pausado_estoque as "pausadoEstoque", p.pausa_motivo as "pausaMotivo",
             p.permite_negativo as "permiteNegativo",
             p.disponivel_balcao as "disponivelBalcao",
             p.canais_pausados as "canaisPausados",
             p.preco_ifood as "precoIfood", p.no_ifood as "noIfood",
             p.preco_99 as "preco99", p.na_99 as "na99",
             p.ativo, p.categoria_id as "categoriaId", p.ficha_id as "fichaId",
             p.item_id as "itemId", p.item_unidade as "itemUnidade", p.item_fator as "itemFator",
             p.setor_producao_id as "setorProducaoId", p.imagem_ref as "imagemRef",
             c.nome as "categoriaNome", f.nome as "fichaNome",
             ie.nome as "itemNome", ie.custo_medio as "itemCustoMedio", ie.unidade_medida as "itemUnidadeEstoque"
      from produto p
      left join categoria_produto c on c.id = p.categoria_id
      left join ficha_tecnica f on f.id = p.ficha_id
      left join item_estoque ie on ie.id = p.item_id
      where p.tenant_id = ${tenantId} and p.deleted_at is null
      order by p.nome
    `);
    const rows0 = (res.rows ?? res) as any[];
    // Pausa por estoque POR LOJA (mig 260). `pausadoEstoque` = pausado na loja escolhida; em
    // "todas as lojas", pausado em alguma delas, com `lojasPausadas` dizendo em quais.
    // Empresa sem loja cadastrada: o campo antigo do produto.
    // "Também aparece em" (mig 610): as outras categorias de cada produto, numa leitura só — o PDV, o garçom e a Gestão do
    // catálogo mostram o produto também nelas.
    const [lojas, pausas, extras] = await Promise.all([
      lojasAtivas(this.db, tenantId),
      pausasPorProduto(this.db, tenantId),
      categoriasExtrasDosProdutos(this.db, tenantId),
    ]);
    const rows = rows0.map((p0) => {
      const p = { ...p0, categoriasExtras: extras.get(String(p0.id)) ?? [] };
      // O produto TIRADO DE VENDA (`common/fora-de-venda.ts`) ganha `foraDeVenda` e, em "todas as lojas", em quais. Os outros não ganham
      // campo nenhum.
      if (!lojas.length)
        return { ...p, lojasPausadas: [], ...(p.pausadoEstoque === true && ehTrava(p.pausaMotivo) ? { foraDeVenda: true, lojasForaDeVenda: [] } : {}) };
      const emQuais = pausas.get(p.id) ?? [];
      const fora = emQuais.filter((l) => l.foraDeVenda && (!atual || l.id === atual));
      return {
        ...p,
        pausadoEstoque: atual ? emQuais.some((l) => l.id === atual) : emQuais.length > 0,
        lojasPausadas: lojas.length > 1 && !atual ? emQuais.map((l) => l.nome) : [],
        ...(fora.length ? { foraDeVenda: true, lojasForaDeVenda: lojas.length > 1 && !atual ? fora.map((l) => l.nome) : [] } : {}),
      };
    });
    // Custo derivado: só quem pode ver financeiro recebe os valores.
    if (!verFin) {
      return rows.map((p) => ({
        ...p,
        precoCusto: null,
        itemCustoMedio: null,
        custoEfetivo: null,
        custoEfetivoDelivery: null,
        custoFonte: null,
      }));
    }
    const [fichaCusto, dosCombos] = await Promise.all([this.fichas.custoPorPorcao(tenantId, atual), this.lerProdutosDosCombos(tenantId)]);
    const porId = new Map<string, any>(rows.map((p) => [String(p.id), p]));
    // Prioridade: override manual → (combo com produtos: a soma deles) → custo da ficha → custo médio do item de estoque.
    const custoDe = criarResolvedorDeCusto({
      manual: (id) => {
        const p = porId.get(id);
        const override = p && p.precoCusto != null && p.precoCusto !== '' ? Number(p.precoCusto) : null;
        return override != null ? { balcao: override, delivery: override } : null;
      },
      cadastro: (id) => {
        const p = porId.get(id);
        if (!p) return null;
        const fc = p.fichaId ? fichaCusto[p.fichaId] : null;
        if (fc) return { custo: { balcao: fc.balcao, delivery: fc.delivery }, fonte: 'ficha' };
        // Custo de UMA unidade vendida: o custo médio do item × quanto dele sai por venda (mig 309). Industrializado não
        // tem embalagem própria na ficha: o mesmo no balcão e no delivery.
        const itemMedio = p.itemCustoMedio != null ? Number(p.itemCustoMedio) * (Number(p.itemFator) || 1) : null;
        return itemMedio != null ? { custo: { balcao: itemMedio, delivery: itemMedio }, fonte: 'estoque' } : null;
      },
      ehCombo: (id) => porId.get(id)?.tipo === 'combo',
      produtosDosCombos: dosCombos,
    });
    return rows.map((p) => {
      const r = custoDe(String(p.id));
      return {
        ...p,
        custoEfetivo: r ? r.custo.balcao : null,
        custoEfetivoDelivery: r ? r.custo.delivery : null,
        custoFonte: r ? r.fonte : null,
      };
    });
  }

  /** Os produtos de cada combo (vivos), com a quantidade — o que a venda baixa (`acumularProduto`). */
  private async lerProdutosDosCombos(tenantId: string): Promise<Map<string, ParteDoCombo[]>> {
    const r: any = await this.db.execute(sql`
      select combo_produto_id::text as combo, componente_produto_id::text as componente, quantidade
        from produto_combo_item
       where tenant_id = ${tenantId} and deleted_at is null`);
    return agruparProdutosDosCombos((r?.rows ?? r) as any[]);
  }

  // Mapa produtoId → custo EFETIVO (balcão), pela MESMA prioridade do listar
  // (override manual → custo da ficha → custo médio do item de estoque). Reusado
  // pelos relatórios (curva ABC com colunas de custo e lucro) e pela API de integração. O custo da
  // ficha é o da loja pedida (sem loja: o do cadastro). Custo NÃO LANÇADO fica FORA do mapa: item que
  // soma zero e ficha com ALGUM ingrediente sem custo (a soma dela daria margem falsa) não têm custo
  // conhecido, e a integração manda `custo_centavos: null`. O zero que alguém digitou no `preco_custo`
  // foi informado de propósito e continua valendo.
  async custoEfetivoMapa(tenantId: string, unidadeId: string | null = null): Promise<Record<string, number>> {
    // A REVENDA (produto ligado direto a um insumo) vale pelo custo médio DA LOJA (mig 257), como a venda e a ficha (EST-C-02
    // da revisão de 25/11/2026): antes era o do cadastro — com R$ 3 no cadastro e R$ 7 na loja A, a Curva ABC da loja A dizia R$ 3.
    // Sem loja escolhida (ou sem custo próprio da loja), o do cadastro. O fator (o fardo vendido por unidade) continua.
    const res: any = await this.db.execute(sql`
      select p.id, p.tipo, p.preco_custo as "precoCusto", p.ficha_id as "fichaId",
             coalesce(iu.custo_medio, ie.custo_medio) * p.item_fator as "itemCustoMedio"
      from produto p
      left join item_estoque ie on ie.id = p.item_id
      left join item_estoque_unidade iu
        on iu.item_id = p.item_id and iu.deleted_at is null and ${unidadeId ? sql`iu.unidade_id = ${unidadeId}::uuid` : sql`false`}
      where p.tenant_id = ${tenantId} and p.deleted_at is null
    `);
    const rows = (res.rows ?? res) as any[];
    const [fichaCusto, dosCombos] = await Promise.all([this.fichas.custoPorPorcao(tenantId, unidadeId), this.lerProdutosDosCombos(tenantId)]);
    const porId = new Map<string, any>(rows.map((p) => [String(p.id), p]));
    // A mesma prioridade do listar; aqui o custo do cadastro só vale CONHECIDO (> 0 e ficha completa). O combo com produtos é
    // a soma deles — com algum produto sem custo conhecido, o combo fica fora do mapa (sem soma parcial).
    const custoDe = criarResolvedorDeCusto({
      manual: (id) => {
        const p = porId.get(id);
        const override = p && p.precoCusto != null && p.precoCusto !== '' ? Number(p.precoCusto) : null;
        return override != null && Number.isFinite(override) ? { balcao: override, delivery: override } : null;
      },
      cadastro: (id) => {
        const p = porId.get(id);
        if (!p) return null;
        const fc = p.fichaId ? fichaCusto[p.fichaId] : null;
        const itemMedio = p.itemCustoMedio != null ? Number(p.itemCustoMedio) : null;
        const custo = fc ? (fc.balcaoCompleto === false ? null : fc.balcao) : itemMedio;
        if (custo == null || !Number.isFinite(custo) || !(custo > 0)) return null;
        return { custo: { balcao: custo, delivery: custo }, fonte: fc ? 'ficha' : 'estoque' };
      },
      ehCombo: (id) => porId.get(id)?.tipo === 'combo',
      produtosDosCombos: dosCombos,
    });
    const out: Record<string, number> = {};
    for (const p of rows) {
      const r = custoDe(String(p.id));
      if (r && Number.isFinite(r.custo.balcao)) out[p.id] = r.custo.balcao;
    }
    return out;
  }

  // L-CAT-2 — Snapshot de catálogo para integração externa autenticada por
  // dispositivo (totem GoGeM), keyed por código PDV (produto.codigo) e
  // codigoPdv da opção. Somente leitura; tenant sempre do dispositivo.
  // SET-BASED: leituras em lote (categorias + produtos + grupos + opções, e a
  // foto e a venda das opções), nunca 2×N. O poller do GoGeM chama isto a cada 5 min por loja com timeout
  // de 15s — a versão N+1 (um `complementosDe` por produto, e cada um relendo
  // TODAS as opções do tenant) estourava o timeout/gateway (aborted/502/500).
  async catalogoParaSync(tenantId: string, unidadeId: string | null) {
    const [categorias, produtos] = await Promise.all([
      this.listarCategorias(tenantId),
      this.listar(tenantId),
    ]);
    const produtoIds = (produtos as any[]).map((p) => p.id);
    const grupos: any[] = produtoIds.length
      ? await this.db
          .select()
          .from(complementoGrupo)
          .where(
            and(
              eq(complementoGrupo.tenantId, tenantId),
              inArray(complementoGrupo.produtoId, produtoIds),
              isNull(complementoGrupo.deletedAt),
            ),
          )
          .orderBy(complementoGrupo.ordem)
      : [];
    const grupoIds = grupos.map((g) => g.id);
    const opcoes: any[] = grupoIds.length
      ? await this.db
          .select()
          .from(complementoOpcao)
          .where(
            and(
              eq(complementoOpcao.tenantId, tenantId),
              inArray(complementoOpcao.grupoId, grupoIds),
              isNull(complementoOpcao.deletedAt),
            ),
          )
          .orderBy(complementoOpcao.ordem)
      : [];
    // Índices em memória (a ordem já vem do SQL).
    const gruposPorProduto = new Map<string, any[]>();
    for (const g of grupos) {
      const lista = gruposPorProduto.get(g.produtoId);
      if (lista) lista.push(g);
      else gruposPorProduto.set(g.produtoId, [g]);
    }
    const opcoesPorGrupo = new Map<string, any[]>();
    for (const o of opcoes) {
      const lista = opcoesPorGrupo.get(o.grupoId);
      if (lista) lista.push(o);
      else opcoesPorGrupo.set(o.grupoId, [o]);
    }
    // A FOTO e a VENDA de cada opção (pedido do dono, 09/12/2026: "incluir as fotos dos adicionais e opções" no totem): a
    // mesma foto do balcão e do cardápio digital (`fotosDasOpcoes`: a da opção de origem, senão a do produto do mesmo código
    // PDV) e a mesma régua de "fora de venda" do cardápio (`origensForaDeVenda`: a opção de origem desativada, esgotada,
    // apagada ou pausada no Regem — V74). Duas leituras a mais cada, no lote — o poller do GoGeM tem 15 s.
    const origensDasOpcoes = [...new Set(opcoes.map((o) => o.origemOpcaoId).filter(Boolean))] as string[];
    const origensDasEtapas = [...new Set(grupos.map((g) => g.origemComplementoId).filter(Boolean))] as string[];
    const [fotosDasOpcoes, foraDeVenda, etapasDeOrigem] = await Promise.all([
      this.fotosDasOpcoes(tenantId, opcoes),
      origensForaDeVenda(this.db, tenantId, origensDasOpcoes),
      origensDasEtapas.length
        ? this.db
            .select({ id: complemento.id, regra: complemento.regra })
            .from(complemento)
            .where(and(eq(complemento.tenantId, tenantId), inArray(complemento.id, origensDasEtapas)))
        : Promise.resolve([] as { id: string; regra: string }[]),
    ]);
    const regraDaOrigem = new Map(etapasDeOrigem.map((c) => [c.id, c.regra]));
    // Pausa por estoque DA LOJA do dispositivo (mig 260); sem loja, o campo antigo.
    const pausasCat = unidadeId ? await pausasPorProduto(this.db, tenantId) : null;
    // O TIRADO DE VENDA (`common/fora-de-venda.ts`): o da loja do dispositivo ou, sem loja, o de alguma. A opção que é o produto sai junto.
    const tirados = pausasCat
      ? new Set([...pausasCat].filter(([, onde]) => onde.some((l) => l.id === unidadeId && l.foraDeVenda)).map(([id]) => id))
      : await produtosForaDeVenda(this.db, tenantId, null);
    const opcoesTiradas = await opcoesDosForaDeVenda(this.db, tenantId, tirados);
    const itens = (produtos as any[]).map((p) => {
      const gruposDoProduto = gruposPorProduto.get(p.id) ?? [];
      return {
        id: p.id,
        codigo: p.codigo,
        nome: p.nome,
        descricao: p.descricao,
        // URL pública da foto (Supabase) — o `imagem_ref` já é reescrito para a
        // URL pública pelo reconcile de mídia; o GoGeM grava direto em imagemUrl.
        imagem: p.imagemRef ?? null,
        precoVenda: p.precoVenda,
        categoriaId: p.categoriaId,
        disponivelCardapio: p.disponivelCardapio,
        disponivelBalcao: p.disponivelBalcao,
        // Canais de delivery pausados p/ este produto — o consumidor do sync
        // (Orzuni→iFood, GoGeM) esconde/pausa o item no canal correspondente.
        canaisPausados: p.canaisPausados ?? [],
        // Pausado por estoque (esgotado) — o GoGeM reflete como indisponível.
        pausadoEstoque: pausasCat
          ? (pausasCat.get(p.id) ?? []).some((l) => l.id === unidadeId)
          : (p.pausadoEstoque ?? false) || tirados.has(p.id),
        ativo: p.ativo,
        grupos: gruposDoProduto.map((g) => ({
          id: g.id,
          nome: g.nome,
          tipo: g.tipo,
          min: g.min,
          max: g.max,
          obrigatorio: g.obrigatorio,
          ordem: g.ordem,
          // uma | varias_sem_repeticao | varias_com_repeticao (a mesma do cardápio digital). Só em 'varias_com_repeticao' o cliente
          // escolhe a mesma opção mais de uma vez — o combo de 4 sanduíches com 3 opções saía "Esgotado" no totem (26/12/2026).
          regra: regraDaEtapa(g.origemComplementoId ? regraDaOrigem.get(g.origemComplementoId) : null, g.max),
          opcoes: (opcoesPorGrupo.get(g.id) ?? []).map((o) => ({
            id: o.id,
            nome: o.nome,
            precoDelta: o.precoDelta,
            codigoPdv: o.codigoPdv,
            ordem: o.ordem,
            // URL pública da foto da opção (como a `imagem` do produto) ou null.
            imagem: fotosDasOpcoes.get(o.id) ?? null,
            // false = fora de venda no Regem; o totem não mostra a opção.
            disponivel: !(o.origemOpcaoId && foraDeVenda.has(o.origemOpcaoId)) && !opcoesTiradas.has(o.id),
          })),
        })),
      };
    });
    return {
      geradoEm: new Date().toISOString(),
      categorias,
      produtos: itens,
    };
  }

  /**
   * Pausa/despausa um produto para um CANAL (ex.: 'gogem'/'totem'), casando por
   * `codigo` (de-para PDV). Usado pela integração de totem (GoGeM→Regem) via
   * X-Sync-Token: pausar no GoGeM adiciona o canal em `canais_pausados`, e some
   * do totem; despausar remove. Não mexe em `disponivel_cardapio` (não afeta os
   * outros canais). Flash-sync reflete no cardápio online.
   */
  async pausarCanalPorCodigo(
    tenantId: string,
    codigo: string,
    canal: string,
    pausar: boolean,
  ) {
    const [p] = await this.db
      .select({ id: produto.id, canaisPausados: produto.canaisPausados })
      .from(produto)
      .where(and(eq(produto.tenantId, tenantId), eq(produto.codigo, codigo)));
    if (!p)
      throw new NotFoundException(
        `Produto com código "${codigo}" não encontrado.`,
      );

    const atuais: string[] = Array.isArray(p.canaisPausados)
      ? (p.canaisPausados as string[]).map(String)
      : [];
    const set = new Set(atuais);
    if (pausar) set.add(canal);
    else set.delete(canal);
    const canaisPausados = [...set];

    await this.db
      .update(produto)
      .set({ canaisPausados })
      .where(and(eq(produto.id, p.id), eq(produto.tenantId, tenantId)));
    void this.flash.flashProdutos([p.id]);
    return { codigo, canal, pausado: pausar, canaisPausados };
  }

  // `comCusto: false` (quem só vende — Balcão, Mesa, Delivery — sem "Ver valores em R$"): o custo manual não sai. Os outros
  // campos são os mesmos. Padrão `true`: os chamadores internos e o editor do cadastro seguem como antes.
  // `unidadeAtual`: a loja em uso (nula = todas), para o TIRADO DE VENDA: o produto vem com `foraDeVenda` e a opção que é um deles não vem.
  async getOne(tenantId: string, id: string, opcoes: { comCusto?: boolean; unidadeAtual?: string | null } = {}) {
    const comCusto = opcoes.comCusto !== false;
    const [p] = await this.db
      .select()
      .from(produto)
      .where(and(eq(produto.id, id), eq(produto.tenantId, tenantId)));
    if (!p) throw new NotFoundException('Produto não encontrado');
    const variacoes = await this.db
      .select()
      .from(produtoVariacao)
      .where(and(eq(produtoVariacao.produtoId, id), isNull(produtoVariacao.deletedAt)));
    const combo = await this.db
      .select()
      .from(produtoComboItem)
      .where(and(eq(produtoComboItem.comboProdutoId, id), isNull(produtoComboItem.deletedAt)));
    const tirados = await produtosForaDeVenda(this.db, tenantId, opcoes.unidadeAtual ?? null);
    const opcoesTiradas = await opcoesDosForaDeVenda(this.db, tenantId, tirados);
    // Para VENDER (balcão, comandas, seletor do PDV): sem a opção pausada no Regem (R3 F3a) e sem a que é um produto tirado de venda.
    const lidos = await this.complementosDe(tenantId, id, { paraVender: true });
    const complementos = opcoesTiradas.size ? lidos.map((g) => ({ ...g, opcoes: g.opcoes.filter((o) => !opcoesTiradas.has(o.id)) })) : lidos;
    const faixas = await this.db
      .select()
      .from(produtoFaixaPreco)
      .where(eq(produtoFaixaPreco.produtoId, id))
      .orderBy(produtoFaixaPreco.ordem);
    const sugestoes = await this.sugestoesDe(tenantId, id);
    // "Também aparece em" (mig 610): o que a tela lê e devolve como `categoriasExtrasAntes` ao salvar.
    const categoriasExtras = (await categoriasExtrasDosProdutos(this.db, tenantId, [id])).get(id) ?? [];
    return {
      ...p,
      ...(comCusto ? {} : { precoCusto: null }),
      ...(tirados.has(p.id) ? { foraDeVenda: true } : {}),
      variacoes,
      combo,
      complementos,
      faixas,
      sugestoes,
      categoriasExtras,
    };
  }

  /**
   * O "Juntar a cópia" na nuvem só com TODOS os servidores de loja da empresa na versão que lê o "Também aparece em"
   * (`VERSAO_MINIMA_CATEGORIAS_EXTRAS`): o servidor antigo recebe a cópia inativa (o `produto` desce desde sempre) e não recebe
   * a linha extra — o produto sumiria da categoria da cópia no PDV e no garçom da loja até o `.zip`. Pôr o "Também aparece em"
   * à mão segue valendo (só acrescenta). NO SERVIDOR DA LOJA o "Juntar" é recusado (`JUNTAR_SO_NA_NUVEM`): a inativação da
   * cópia sobe à nuvem e desce aos servidores das OUTRAS lojas da empresa, e só a nuvem sabe a versão de cada um (a
   * `edge_status` é dela); o prêmio do Clube, que a recusa dos usos confere, também só existe lá (V37: "não li" ≠ "ok").
   * Não há pedido à nuvem aqui de propósito: o caminho pronto (o token do sync) fala pela MÁQUINA, e o "Juntar" é de uma
   * pessoa, auditado com ela. Devolve o código e o motivo (ou null = pode).
   */
  private async juntarBloqueado(tenantId: string): Promise<{ code: string; message: string } | null> {
    if (ehServidorLocal()) return { code: 'JUNTAR_SO_NA_NUVEM', message: FRASE_JUNTAR_SO_NA_NUVEM };
    const atrasados = await servidoresAtrasados(this.db, tenantId, VERSAO_MINIMA_CATEGORIAS_EXTRAS);
    return atrasados.length
      ? {
          code: 'SERVIDOR_DA_LOJA_ATRASADO',
          message: `O "Juntar" precisa do servidor da loja atualizado: ${fraseDosAtrasados(atrasados, VERSAO_MINIMA_CATEGORIAS_EXTRAS)}. Até lá, ponha a categoria no "Também aparece em" do original à mão.`,
        }
      : null;
  }

  /**
   * As cópias sem código que podem ser juntadas ao original (VC-8, `juntar-copias.ts`), cada uma com o efeito do "Juntar" e
   * onde ainda é usada, e `juntarBloqueado` = o motivo de o "Juntar" não valer ainda nesta empresa (null = vale).
   */
  async copiasParaJuntar(tenantId: string) {
    const [pares, bloqueio] = [await lerParesParaJuntar(this.db, tenantId), await this.juntarBloqueado(tenantId)];
    return { pares, juntarBloqueado: bloqueio?.message ?? null };
  }

  /**
   * Junta uma cópia ao original: a categoria dela vira "Também aparece em" do original, o canal em que só ela vendia passa ao
   * original e ela é inativada (nunca apagada). `corpo` = `{ originalId, esperado }` (o efeito que o diálogo mostrou — V141).
   */
  async juntarCopia(tenantId: string, copiaId: string, corpo: unknown, ator: Ator) {
    const bloqueio = await this.juntarBloqueado(tenantId);
    if (bloqueio) throw new ConflictException(bloqueio);
    const r = await juntarCopia(this.db as any, this.auditoria, tenantId, copiaId, corpo, ator);
    if (!r.repetido) void this.flash.flashProdutos([r.original.id, r.copia.id]);
    return r;
  }

  /**
   * "Reativar" o produto inativo (a cópia que o "Juntar ao original" inativou — mig 610): ação PRÓPRIA, auditada com o "de →
   * para" (V57) na mesma transação, e não o PATCH genérico — que não aceita `ativo`: inativar é só pelo "Juntar", que confere
   * onde o produto é usado. Volta só o `ativo`; o "Onde vende" fica como o "Juntar" deixou (a loja marca onde ele volta a
   * vender). Gravação condicional (`ativo = false`, a linha travada): dois toques, uma gravação; o já ativo devolve
   * `repetido` sem gravar (a resposta do 1º se perdeu — V149).
   */
  async reativarProduto(tenantId: string, id: string, ator: Ator, unidadeAtual: string | null = null) {
    const r = await this.db.transaction(async (tx: any) => {
      const lidas: any = await tx.execute(sql`
        select id::text as id, nome, codigo, ativo from produto
         where tenant_id = ${tenantId} and id = ${id} and deleted_at is null
         for update`);
      const [p] = lidas?.rows ?? lidas ?? [];
      if (!p) throw new NotFoundException('Produto não encontrado');
      if (p.ativo !== false) return { id: p.id as string, ativo: true as const, repetido: true };
      await exigirQueNaoEstejaTravado(tx, tenantId, unidadeAtual, p.id); // tirado de venda: só o PIN o devolve
      await tx.execute(sql`update produto set ativo = true, updated_at = now() where tenant_id = ${tenantId} and id = ${id} and ativo = false`);
      await this.auditoria.registrarNaTransacao(tx, {
        tenantId,
        atorId: ator.id,
        atorPerfil: ator.perfil,
        tipo: 'cadastro',
        acao: 'reativou_produto',
        entidadeTipo: 'produto',
        entidadeId: p.id,
        detalhe: { nome: p.nome, codigo: p.codigo ?? null, de: { ativo: false }, para: { ativo: true } },
      });
      return { id: p.id as string, ativo: true as const, repetido: false };
    });
    if (!r.repetido) void this.flash.flashProdutos([id]);
    return r;
  }

  // Duplica um produto: clona o registro + variações, combo, links de complemento,
  // faixas de preço e destinos de produção. O código PDV é zerado (o usuário
  // reatribui) e o nome ganha "(cópia)". Ficha/item de estoque são referências —
  // apenas apontam para os mesmos, não duplicam a ficha nem o insumo.
  async duplicar(tenantId: string, id: string) {
    const [orig]: any = await this.db
      .select()
      .from(produto)
      .where(and(eq(produto.id, id), eq(produto.tenantId, tenantId), isNull(produto.deletedAt)));
    if (!orig) throw new NotFoundException('Produto não encontrado');
    await exigirLivreEmTodasAsLojas(this.db, tenantId, [orig.id]); // tirado de venda: a cópia venderia o mesmo prato, sem a trava
    /* eslint-disable @typescript-eslint/no-unused-vars */
    const { id: _i, createdAt: _c, updatedAt: _u, deletedAt: _d, ...rest } = orig;
    /* eslint-enable @typescript-eslint/no-unused-vars */
    const [novo] = await this.db
      .insert(produto)
      // Sem código PDV a cópia não se liga ao iFood: nasce fora do cardápio de lá (mig 369).
      .values({ ...rest, nome: `${orig.nome} (cópia)`, codigo: null, noIfood: false, na99: false })
      .returning();

    // `chave` = propriedade JS que aponta pro produto pai (a coluna Drizzle usa
    // snake_case, mas o insert recebe a chave camelCase da linha selecionada).
    const clonar = async (tabela: any, coluna: any, chave: string) => {
      // Ignora linha já excluída (mig 242) — senão duplicar o produto ressuscitaria a
      // variação/componente que o lojista tinha apagado. `deleted_at` também não pode
      // ser copiado para a cópia nova.
      const vivo = (tabela as any).deletedAt ? isNull((tabela as any).deletedAt) : undefined;
      const linhas: any[] = await this.db
        .select()
        .from(tabela)
        .where(vivo ? and(eq(coluna, id), vivo) : eq(coluna, id));
      if (!linhas.length) return;
      await this.db.insert(tabela).values(
        linhas.map((l) => {
          const { id: _x, deletedAt: _d, ...r } = l;
          return { ...r, [chave]: novo.id };
        }),
      );
    };
    await clonar(produtoVariacao, produtoVariacao.produtoId, 'produtoId');
    await clonar(produtoComboItem, produtoComboItem.comboProdutoId, 'comboProdutoId');
    await clonar(produtoComplemento, produtoComplemento.produtoId, 'produtoId');
    await clonar(produtoFaixaPreco, produtoFaixaPreco.produtoId, 'produtoId');
    await clonar(produtoDestinoProducao, produtoDestinoProducao.produtoId, 'produtoId');
    // "Também aparece em" (mig 610, VC-7): a cópia aparece nas mesmas categorias — com o id da chave dela.
    const extras = (await categoriasExtrasDosProdutos(this.db, tenantId, [id])).get(id) ?? [];
    if (extras.length) await trocarCategoriasExtras(this.db, tenantId, novo.id, novo.categoriaId ?? null, extras);
    return { ...novo, categoriasExtras: extras };
  }

  // IDs dos produtos sugeridos ("Peça também") vinculados a este produto.
  // Reativa um produto esgotado SEM dar entrada no estoque: liga "permite negativo"
  // (não bloqueia mais por saldo — contagem negativa) e o tira da pausa. Desmarcar
  // (ativo=false) volta ao controle normal. O controle de estoque (baixa) continua,
  // por isso o saldo do insumo fica negativo (informativo).
  // O produto TIRADO DE VENDA na loja em uso é recusado (só o PIN o devolve); fora de venda só em outra loja, ela fica como está.
  async permiteNegativo(tenantId: string, id: string, ativo: boolean, unidadeAtual: string | null = null) {
    const patch: Record<string, unknown> = { permiteNegativo: ativo, updatedAt: new Date() };
    if (ativo) {
      patch.pausadoEstoque = false;
      patch.pausaMotivo = null;
      patch.disponivelCardapio = true;
    }
    // O cadastro e a pausa de TODAS as lojas na MESMA transação, tudo pelo `tx` (EST-R1-27; V122, V136): eram duas gravações
    // soltas, e a falha entre elas deixava o produto liberado (contagem negativa) com as lojas ainda pausadas — o cardápio da
    // loja seguia escondendo o que a tela dizia "reativado". Na vez do recálculo das pausas (a mesma trava do `setAutoPausa` e
    // do `sincronizarEsgotados`): o recálculo que corre junto espera e já lê o produto liberado, sem pausar de novo.
    let lojasForaDeVenda: string[] = [];
    const lojasLiberadas = await this.db.transaction(async (tx: any) => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`pausa-estoque:${tenantId}`}), 0)`);
      const preso = ativo ? await exigirQueNaoEstejaTravado(tx, tenantId, unidadeAtual, id) : null;
      lojasForaDeVenda = preso ? preso.lojas.map((l) => l.nome) : [];
      const [row] = await tx
        .update(produto)
        .set(patch)
        .where(and(eq(produto.id, id), eq(produto.tenantId, tenantId)))
        .returning({ id: produto.id });
      if (!row) throw new NotFoundException('Produto não encontrado');
      if (!ativo) return 0;
      // A reativação vale para o produto inteiro: tira a pausa por estoque de TODAS as lojas. `updated_at` anda (também pelo
      // gatilho de carimbo da mig 260) para a pausa desfeita descer ao servidor da loja.
      const res: any = await tx.execute(sql`
        update produto_pausa_estoque pe set pausado = false, motivo = null, updated_at = now()
         where pe.tenant_id = ${tenantId} and pe.produto_id = ${id} and pe.pausado = true and not ${sqlTrava('pe')}
        returning pe.deleted_at`);
      return ((res?.rows ?? res) as any[]).filter((x) => x.deleted_at == null).length;
    });
    // O resultado conferido DEPOIS do commit: o que ficou gravado, não o que se pediu.
    const [confirmado] = await this.db
      .select({ permiteNegativo: produto.permiteNegativo })
      .from(produto)
      .where(and(eq(produto.id, id), eq(produto.tenantId, tenantId)));
    // Reativar/despausar reflete no cardápio online já (bloqueio/liberação do item).
    void this.flash.flashProdutos([id]);
    return { ok: true, permiteNegativo: confirmado?.permiteNegativo ?? ativo, lojasLiberadas, ...(lojasForaDeVenda.length ? { lojasForaDeVenda } : {}) };
  }

  async sugestoesDe(tenantId: string, produtoId: string) {
    const rows = await this.db
      .select({ sugeridoId: produtoSugestao.sugeridoId })
      .from(produtoSugestao)
      .where(and(eq(produtoSugestao.tenantId, tenantId), eq(produtoSugestao.produtoId, produtoId)))
      .orderBy(produtoSugestao.ordem);
    return rows.map((r) => r.sugeridoId);
  }

  // Substitui as sugestões vinculadas ao produto — só o que mudou (ERR-2034): a que continua no mesmo lugar não é tocada; a que
  // muda de lugar é recriada (a tabela viaja pela data em que a linha nasceu, sem `updated_at`). Numa transação, com o produto
  // travado: uma falha no meio não deixa o produto sem sugestão.
  async setSugestoes(tenantId: string, produtoId: string, sugeridoIds: string[]) {
    const limpos = [...new Set((sugeridoIds ?? []).filter((s) => s && s !== produtoId))];
    await this.db.transaction(async (tx: any) => {
      await tx.execute(sql`select 1 from produto where tenant_id = ${tenantId}::uuid and id = ${produtoId}::uuid for no key update`);
      const deste = and(eq(produtoSugestao.tenantId, tenantId), eq(produtoSugestao.produtoId, produtoId));
      const lidas: { id: string; sugeridoId: string; ordem: number }[] = await tx
        .select({ id: produtoSugestao.id, sugeridoId: produtoSugestao.sugeridoId, ordem: produtoSugestao.ordem })
        .from(produtoSugestao)
        .where(deste);
      const ficam = new Set(lidas.filter((l) => limpos[l.ordem] === l.sugeridoId).map((l) => l.sugeridoId));
      const sair = lidas.filter((l) => !ficam.has(l.sugeridoId)).map((l) => l.id);
      const entrar = limpos.map((sugeridoId, ordem) => ({ tenantId, produtoId, sugeridoId, ordem })).filter((l) => !ficam.has(l.sugeridoId));
      if (sair.length) await tx.delete(produtoSugestao).where(and(deste, inArray(produtoSugestao.id, sair)));
      if (entrar.length) await tx.insert(produtoSugestao).values(entrar);
    });
  }

  // ===== Faixas de preço por volume (B2B) =====
  faixasDe(tenantId: string, produtoId: string) {
    return this.db
      .select()
      .from(produtoFaixaPreco)
      .where(
        and(
          eq(produtoFaixaPreco.tenantId, tenantId),
          eq(produtoFaixaPreco.produtoId, produtoId),
        ),
      )
      .orderBy(produtoFaixaPreco.ordem);
  }

  async setFaixas(
    tenantId: string,
    produtoId: string,
    faixas: { qtdMin: number; preco?: number; descontoPct?: number }[],
  ) {
    await this.db
      .delete(produtoFaixaPreco)
      .where(
        and(
          eq(produtoFaixaPreco.tenantId, tenantId),
          eq(produtoFaixaPreco.produtoId, produtoId),
        ),
      );
    if (faixas?.length) {
      await this.db.insert(produtoFaixaPreco).values(
        faixas
          .filter((f) => Number(f.qtdMin) > 0)
          .map((f, i) => ({
            tenantId,
            produtoId,
            qtdMin: Number(f.qtdMin),
            preco: String(Number(f.preco) || 0),
            // Modo atacado % (mig 184): guarda o desconto da faixa quando informado.
            descontoPct:
              f.descontoPct == null || Number.isNaN(Number(f.descontoPct))
                ? null
                : String(Math.min(Math.max(Number(f.descontoPct), 0), 100)),
            ordem: i,
          })),
      );
    }
    return this.faixasDe(tenantId, produtoId);
  }

  // ===== Complementos (opcionais/adicionais) =====
  async complementosDe(tenantId: string, produtoId: string, modo: { paraVender?: boolean } = {}) {
    const grupos = await this.db
      .select()
      .from(complementoGrupo)
      .where(
        and(
          eq(complementoGrupo.tenantId, tenantId),
          eq(complementoGrupo.produtoId, produtoId),
          isNull(complementoGrupo.deletedAt),
        ),
      )
      .orderBy(complementoGrupo.ordem);
    if (!grupos.length) return [];
    // Só as opções DESTES grupos — sem o filtro a query varria todas as opções
    // do tenant a cada chamada (índice: complemento_opcao(grupo_id)).
    const opcoes = await this.db
      .select()
      .from(complementoOpcao)
      .where(
        and(
          eq(complementoOpcao.tenantId, tenantId),
          inArray(
            complementoOpcao.grupoId,
            grupos.map((g) => g.id),
          ),
          isNull(complementoOpcao.deletedAt),
        ),
      )
      .orderBy(complementoOpcao.ordem);
    // A regra da etapa ("pode repetir a mesma opção?") mora no complemento reutilizável de
    // origem — o grupo do produto não a guarda. É por ela que o balcão e a mesa mostram − n +
    // (a venda só conta a repetição onde a regra permite). Grupo sem origem: não repete.
    const origens = [...new Set(grupos.map((g) => g.origemComplementoId).filter(Boolean))] as string[];
    const regras = origens.length
      ? await this.db
          .select({ id: complemento.id, regra: complemento.regra })
          .from(complemento)
          .where(and(eq(complemento.tenantId, tenantId), inArray(complemento.id, origens)))
      : [];
    const regraDaOrigem = new Map(regras.map((c) => [c.id, c.regra]));
    // Para VENDER (`paraVender`: a leitura do balcão, das comandas e do seletor do PDV), a pausa do complemento SÓ no
    // Regem (R3 F3a: 'regem' em `opcao.canais_pausados`) tira a opção, como tira do cardápio digital
    // (`opcaoForaDeVenda`). O editor do Cadastros vê tudo. O "Em falta" segue como sempre foi aqui.
    const origensOpc = modo.paraVender ? ([...new Set(opcoes.map((x) => x.origemOpcaoId).filter(Boolean))] as string[]) : [];
    const pausadasNoRegem = new Set(
      origensOpc.length
        ? (
            await this.db
              .select({ id: opcao.id })
              .from(opcao)
              .where(
                and(eq(opcao.tenantId, tenantId), inArray(opcao.id, origensOpc), sql`jsonb_exists(${opcao.canaisPausados}, 'regem')`),
              )
          ).map((o) => o.id)
        : [],
    );
    // A FOTO de cada opção para quem VENDE (pedido do dono, 17/11/2026: "se os itens tiverem foto no cadastro, puxar e
    // colocar ao lado do nome"): a da opção de origem (Cadastros › Cardápio › Opções — a mesma do cardápio digital); sem
    // ela, a do produto com o mesmo código PDV. O editor do Cadastros segue como era.
    const fotos = modo.paraVender ? await this.fotosDasOpcoes(tenantId, opcoes) : null;
    return grupos.map((g) => ({
      ...g,
      regra:
        (g.origemComplementoId && regraDaOrigem.get(g.origemComplementoId)) ||
        (g.max === 1 ? 'uma' : 'varias_sem_repeticao'),
      opcoes: opcoes
        .filter((o) => o.grupoId === g.id && !(o.origemOpcaoId && pausadasNoRegem.has(o.origemOpcaoId)))
        .map((o) => (fotos ? { ...o, imagemRef: fotos.get(o.id) ?? null } : o)),
    }));
  }

  /** A foto de cada opção (por id): a da opção de origem; sem ela, a do produto do mesmo código PDV. Duas leituras, no lote. */
  private async fotosDasOpcoes(
    tenantId: string,
    opcoes: { id: string; origemOpcaoId: string | null; codigoPdv: string | null }[],
  ): Promise<Map<string, string>> {
    const origens = [...new Set(opcoes.map((o) => o.origemOpcaoId).filter(Boolean))] as string[];
    const daOrigem = new Map<string, string>();
    if (origens.length) {
      const rs = await this.db
        .select({ id: opcao.id, imagemRef: opcao.imagemRef })
        .from(opcao)
        .where(and(eq(opcao.tenantId, tenantId), inArray(opcao.id, origens), isNotNull(opcao.imagemRef)));
      for (const r of rs) if (r.imagemRef?.trim()) daOrigem.set(r.id, r.imagemRef);
    }
    const codigoDe = (o: { codigoPdv: string | null }) => (o.codigoPdv ?? '').trim();
    const codigos = [
      ...new Set(opcoes.filter((o) => !(o.origemOpcaoId && daOrigem.has(o.origemOpcaoId))).map(codigoDe).filter(Boolean)),
    ];
    const doProduto = new Map<string, string>();
    if (codigos.length) {
      const rs = await this.db
        .select({ codigo: produto.codigo, imagemRef: produto.imagemRef })
        .from(produto)
        .where(and(eq(produto.tenantId, tenantId), inArray(produto.codigo, codigos), isNull(produto.deletedAt), isNotNull(produto.imagemRef)))
        // código repetido em dois produtos (V57): fica sempre o mesmo (o primeiro pela ordem), nunca um a cada leitura
        .orderBy(produto.codigo, produto.id);
      for (const r of rs) if (r.codigo && r.imagemRef?.trim() && !doProduto.has(r.codigo)) doProduto.set(r.codigo, r.imagemRef);
    }
    const fotos = new Map<string, string>();
    for (const o of opcoes) {
      const foto = (o.origemOpcaoId && daOrigem.get(o.origemOpcaoId)) || doProduto.get(codigoDe(o));
      if (foto) fotos.set(o.id, foto);
    }
    return fotos;
  }

  async criarGrupo(
    tenantId: string,
    produtoId: string,
    dto: {
      nome: string;
      tipo: 'remover' | 'adicionar' | 'escolha';
      min?: number;
      max?: number;
      obrigatorio?: boolean;
    },
  ) {
    const tipo = ['remover', 'adicionar', 'escolha'].includes(dto.tipo)
      ? dto.tipo
      : 'adicionar';
    const [dono] = await this.db
      .select({ id: produto.id })
      .from(produto)
      .where(and(eq(produto.id, produtoId), eq(produto.tenantId, tenantId), isNull(produto.deletedAt)));
    if (!dono) throw new NotFoundException('Produto não encontrado.');
    const [g] = await this.db
      .insert(complementoGrupo)
      .values({
        tenantId,
        produtoId,
        nome: dto.nome,
        tipo,
        min: dto.min ?? 0,
        max: dto.max,
        obrigatorio: dto.obrigatorio ?? false,
      })
      .returning();
    return g;
  }

  // O grupo do produto que veio de uma ETAPA do catálogo ainda ligada a ele (`origem_complemento_id`). Ele é montado
  // a partir do catálogo a cada mudança lá: opção criada ou apagada aqui seria desfeita na próxima montagem — e a
  // opção criada aqui nasceria sem código PDV (informativa: não cobra nem baixa). Grupo de etapa que o produto não usa
  // mais (sobra) conta como grupo do produto.
  private async etapaLigadaDoGrupo(tenantId: string, g: { produtoId: string; origemComplementoId: string | null }) {
    if (!g.origemComplementoId) return null;
    const [ligada] = await this.db
      .select({ nome: complemento.nome })
      .from(produtoComplemento)
      .innerJoin(complemento, eq(complemento.id, produtoComplemento.complementoId))
      .where(
        and(
          eq(produtoComplemento.tenantId, tenantId),
          eq(produtoComplemento.produtoId, g.produtoId),
          eq(produtoComplemento.complementoId, g.origemComplementoId),
          isNull(produtoComplemento.deletedAt),
        ),
      );
    return ligada ? ligada.nome ?? 'do catálogo' : null;
  }

  private async grupoDaEmpresa(tenantId: string, grupoId: string) {
    const [g] = await this.db
      .select({ id: complementoGrupo.id, produtoId: complementoGrupo.produtoId, origemComplementoId: complementoGrupo.origemComplementoId })
      .from(complementoGrupo)
      .where(and(eq(complementoGrupo.id, grupoId), eq(complementoGrupo.tenantId, tenantId), isNull(complementoGrupo.deletedAt)));
    if (!g) throw new NotFoundException('Grupo de complementos não encontrado.');
    return g;
  }

  /**
   * Opção num grupo PRÓPRIO do produto (aba Complementos › Opcionais & adicionais). Grupo de etapa do catálogo: 409 —
   * a opção dele se edita em Cadastros › Cardápio › Opções. O CÓDIGO PDV é o que a venda do canal procura (o
   * adicional do iFood/Anota Aí/99 casa por ele) e o que faz a opção valer: sem código ela é informativa (mig 126)
   * e não cobra nem baixa estoque; "Controlar estoque" só vale com código. Um código liga a UMA opção do produto —
   * a venda do canal casa por código dentro do produto, e dois iguais deixariam a baixa ao acaso.
   */
  async criarOpcao(
    tenantId: string,
    grupoId: string,
    dto: {
      nome: string;
      precoDelta?: number;
      fichaIngredienteId?: string;
      itemId?: string;
      produtoRefId?: string;
      quantidade?: number;
      codigoPdv?: string | null;
      controlaEstoque?: boolean;
    },
  ) {
    const g = await this.grupoDaEmpresa(tenantId, grupoId);
    const etapa = await this.etapaLigadaDoGrupo(tenantId, g);
    if (etapa)
      throw new ConflictException(
        `Este grupo vem da etapa "${etapa}" do catálogo: as opções dele se editam em Cadastros › Cardápio › Opções. Criada aqui, a opção seria desfeita na próxima atualização.`,
      );
    if (dto.codigoPdv != null && typeof dto.codigoPdv !== 'string') throw new BadRequestException('Código PDV inválido.');
    const codigoPdv = (dto.codigoPdv ?? '').trim() || null;
    if (codigoPdv && codigoPdv.length > 60) throw new BadRequestException('O código PDV vai até 60 caracteres.');
    if (dto.controlaEstoque != null && typeof dto.controlaEstoque !== 'boolean')
      throw new BadRequestException('"Controlar estoque" deve ser ligado ou desligado.');
    return this.db.transaction(async (tx: any) => {
      // Trava o PRODUTO (V24): duas opções novas com o mesmo código, em grupos do mesmo produto, esperam uma pela outra —
      // a conferência abaixo vale para o produto inteiro, e o código não tem índice único (o produto está no grupo).
      await tx.execute(sql`select 1 from produto where id = ${g.produtoId} for update`);
      if (codigoPdv) {
        const [repetida] = await tx
          .select({ nome: complementoOpcao.nome })
          .from(complementoOpcao)
          .innerJoin(complementoGrupo, eq(complementoGrupo.id, complementoOpcao.grupoId))
          .where(
            and(
              eq(complementoOpcao.tenantId, tenantId),
              eq(complementoGrupo.produtoId, g.produtoId),
              sql`btrim(${complementoOpcao.codigoPdv}) = ${codigoPdv}`,
              isNull(complementoOpcao.deletedAt),
              isNull(complementoGrupo.deletedAt),
            ),
          );
        if (repetida)
          throw new ConflictException(`O código PDV ${codigoPdv} já está na opção "${repetida.nome}" deste produto. Um código liga a uma opção só.`);
      }
      const [o] = await tx
        .insert(complementoOpcao)
        .values({
          tenantId,
          grupoId,
          nome: dto.nome,
          precoDelta: dto.precoDelta != null ? String(dto.precoDelta) : '0',
          fichaIngredienteId: dto.fichaIngredienteId,
          itemId: dto.itemId,
          produtoRefId: dto.produtoRefId,
          quantidade: dto.quantidade != null ? String(dto.quantidade) : '1',
          codigoPdv,
          controlaEstoque: !!codigoPdv && dto.controlaEstoque === true,
        })
        .returning();
      return o;
    });
  }

  async removerGrupo(tenantId: string, grupoId: string) {
    // Grupo de etapa do catálogo ainda ligada: sai desmarcando a etapa (apagado aqui, voltaria na próxima montagem).
    const [g] = await this.db
      .select({ produtoId: complementoGrupo.produtoId, origemComplementoId: complementoGrupo.origemComplementoId })
      .from(complementoGrupo)
      .where(and(eq(complementoGrupo.id, grupoId), eq(complementoGrupo.tenantId, tenantId), isNull(complementoGrupo.deletedAt)));
    const etapa = g ? await this.etapaLigadaDoGrupo(tenantId, g) : null;
    if (etapa)
      throw new ConflictException(
        `Este grupo vem da etapa "${etapa}" do catálogo: para tirá-lo do produto, desmarque a etapa em "Etapas do produto (complementos)", nesta mesma aba.`,
      );
    // Soft-delete (deleted_at) para a remoção propagar ao edge pelo sync (P2).
    const agora = new Date();
    await this.db
      .update(complementoOpcao)
      .set({ deletedAt: agora })
      .where(eq(complementoOpcao.grupoId, grupoId));
    await this.db
      .update(complementoGrupo)
      .set({ deletedAt: agora })
      .where(
        and(
          eq(complementoGrupo.id, grupoId),
          eq(complementoGrupo.tenantId, tenantId),
        ),
      );
    return { ok: true };
  }

  async removerOpcao(tenantId: string, opcaoId: string) {
    // Opção de etapa do catálogo ainda ligada: se tira em Cadastros › Cardápio (apagada aqui, voltaria na próxima montagem).
    const [o] = await this.db
      .select({ produtoId: complementoGrupo.produtoId, origemComplementoId: complementoGrupo.origemComplementoId })
      .from(complementoOpcao)
      .innerJoin(complementoGrupo, eq(complementoGrupo.id, complementoOpcao.grupoId))
      .where(and(eq(complementoOpcao.id, opcaoId), eq(complementoOpcao.tenantId, tenantId), isNull(complementoOpcao.deletedAt)));
    const etapa = o ? await this.etapaLigadaDoGrupo(tenantId, o) : null;
    if (etapa)
      throw new ConflictException(
        `Esta opção vem da etapa "${etapa}" do catálogo: ela se tira em Cadastros › Cardápio › Complementos (ou desmarque a etapa em "Etapas do produto (complementos)").`,
      );
    await this.db
      .update(complementoOpcao)
      .set({ deletedAt: new Date() })
      .where(
        and(
          eq(complementoOpcao.id, opcaoId),
          eq(complementoOpcao.tenantId, tenantId),
        ),
      );
    return { ok: true };
  }

  // A categoria organiza o catálogo de vendas (cardápio digital + balcão/PDV), por
  // isso é OBRIGATÓRIA no produto. Insumos internos não são `produto` — vivem em
  // item_estoque, com categoria própria (categoria_item).
  private exigirCategoria(categoriaId?: string | null) {
    if (!categoriaId) {
      throw new BadRequestException(
        'Selecione uma categoria: ela organiza o produto no cardápio digital e no balcão/PDV.',
      );
    }
  }

  /**
   * O código PDV de uma VARIAÇÃO não pode repetir o de um produto nem o de outra variação (INT-R1-07, V57). O aceite do canal
   * liga pelo código do produto antes do da variação; com o mesmo código nos dois, o pedido de um ia para o outro (comanda, KDS,
   * ficha, relatório). O índice do banco só protege produto × produto. Conferido ANTES de gravar (V86): a variação nova
   * (`variacoes`, edição completa) e o código novo do produto (`codigoDoProduto`, quando muda) contra o resto do catálogo.
   */
  private async conferirCodigosDasVariacoes(
    tenantId: string,
    produtoId: string | null,
    o: { codigoDoProduto?: string | null; codigoMudou: boolean; variacoes?: { nome?: string; codigo?: string | null }[] },
  ) {
    const limpo = (c: unknown) => {
      const s = String(c ?? '').trim();
      return s || null;
    };
    const linhas = (r: any): any[] => (Array.isArray(r) ? r : (r?.rows ?? []));
    const codProduto = limpo(o.codigoDoProduto);
    const vars = (o.variacoes ?? []).map((v) => ({ nome: String(v.nome ?? '').trim() || 'sem nome', codigo: limpo(v.codigo) })).filter((v) => v.codigo);
    const recusa = (m: string) => {
      throw new ConflictException(`${m}. Um código PDV liga a um item só: troque um dos dois em Cadastros › Produtos.`);
    };
    const vistos = new Map<string, string>();
    for (const v of vars) {
      if (vistos.has(v.codigo!)) recusa(`O código ${v.codigo} está nas variações "${vistos.get(v.codigo!)}" e "${v.nome}"`);
      vistos.set(v.codigo!, v.nome);
      if (codProduto && v.codigo === codProduto) recusa(`O código ${v.codigo} da variação "${v.nome}" é o do próprio produto`);
    }
    const outroProduto = produtoId ? sql`and p.id <> ${produtoId}` : sql``;
    if (vars.length) {
      const lista = sql.join(vars.map((v) => sql`${v.codigo}`), sql`, `);
      const produtos = linhas(await this.db.execute(sql`
        select p.nome, btrim(p.codigo) as codigo from produto p
         where p.tenant_id = ${tenantId} and p.deleted_at is null and btrim(p.codigo) in (${lista}) ${outroProduto}
         limit 1`));
      if (produtos.length) recusa(`O código ${produtos[0].codigo} já é o do produto "${produtos[0].nome}"`);
      const variacoes = linhas(await this.db.execute(sql`
        select v.nome, p.nome as produto, btrim(v.codigo) as codigo
          from produto_variacao v join produto p on p.id = v.produto_id and p.deleted_at is null
         where v.tenant_id = ${tenantId} and v.deleted_at is null and btrim(v.codigo) in (${lista}) ${outroProduto}
         limit 1`));
      if (variacoes.length) recusa(`O código ${variacoes[0].codigo} já está na variação "${variacoes[0].nome}" de "${variacoes[0].produto}"`);
    }
    if (codProduto && o.codigoMudou) {
      const variacoes = linhas(await this.db.execute(sql`
        select v.nome, p.nome as produto from produto_variacao v join produto p on p.id = v.produto_id and p.deleted_at is null
         where v.tenant_id = ${tenantId} and v.deleted_at is null and btrim(v.codigo) = ${codProduto} ${outroProduto}
         limit 1`));
      if (variacoes.length) recusa(`O código ${codProduto} já está na variação "${variacoes[0].nome}" de "${variacoes[0].produto}"`);
    }
  }

  /**
   * O SETOR DO PRODUTO NOVO (pedido do dono, 24/12/2026: "ainda vou cadastrar produtos, deixe a opção dele default para quando
   * houver novos cadastros ja fique com a config similar a dos novos"). O produto criado sem o "Setor de produção (KDS)" — o que
   * chega pela planilha, pelo Mister ou pela porta sem o campo — nasce como os outros da MESMA categoria estão: o setor que a
   * maioria dos produtos ativos dela usa, e "sem setor" também conta (a categoria das bebidas que não vão à cozinha continua sem
   * setor); a categoria ainda sem produto segue a maioria da loja inteira. No empate, um setor vence o "sem setor" e, entre
   * setores, o de menor id. O setor apagado conta como "sem setor". A tela abre o cadastro novo com o mesmo setor já escolhido
   * (`lib/setor-do-produto-novo.ts`, a mesma régua; o `check:setor-do-produto-novo` compara) e manda `null` quando a pessoa
   * escolhe "nenhum". A loja sem produto nenhum: sem setor, como antes.
   */
  private async setorDosOutrosProdutos(tenantId: string, categoriaId: string | null | undefined): Promise<string | null> {
    const cat = typeof categoriaId === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(categoriaId) ? categoriaId : null;
    const r: any = await this.db.execute(sql`
      with ativos as (
        select p.categoria_id, s.id as setor
          from produto p
          left join setor s on s.id = p.setor_producao_id and s.tenant_id = p.tenant_id and s.deleted_at is null
         where p.tenant_id = ${tenantId}
           and p.deleted_at is null
           and p.ativo is not false
      ), base as (
        select setor from ativos where categoria_id = ${cat}::uuid
        union all
        select setor from ativos where not exists (select 1 from ativos where categoria_id = ${cat}::uuid)
      )
      select setor::text as id
        from base
       group by setor
       order by count(*) desc, setor nulls last
       limit 1`);
    return ((r?.rows ?? r ?? [])[0]?.id as string | undefined) ?? null;
  }

  async criar(
    tenantId: string,
    atorId: string,
    atorPerfil: string,
    dto: CreateProdutoDto,
  ) {
    this.exigirCategoria(dto.categoriaId);
    // "Também aparece em" (mig 610): conferida a forma antes de gravar; o resto (principal na lista, categoria de outra empresa)
    // na transação, antes de qualquer outra coisa dela valer.
    const categoriasExtras = lerListaDeCategorias(dto.categoriasExtras) ?? [];
    await this.conferirCodigosDasVariacoes(tenantId, null, { codigoDoProduto: dto.codigo, codigoMudou: true, variacoes: dto.variacoes });
    const vinculo = await this.vinculoComEstoque(tenantId, dto.itemId, dto.itemUnidade);
    // Preço no iFood e "está no iFood" (mig 369): só com o direito ligado; senão ficam no padrão.
    const ifood = await this.camposIfood(tenantId, dto, true);
    // Preço na 99 e "está na 99" (mig 401): só com o direito `precos_na_99` ligado; senão ficam no padrão.
    const na99 = await this.campos99(tenantId, dto);
    // O preço promocional (PROMO-R1-03/04): maior que zero e menor que o preço de venda — o validador aceitava −5 e o cardápio
    // tratava o item como crédito. Conferido antes de gravar, com o motivo para o gestor.
    const promocional = precoPromocionalDoPedido(dto.precoPromocional);
    // Os dois preços (mig 609): o do balcão (zero vale — o brinde —, negativo não, V109) e o do cardápio digital (P-11: maior
    // que zero; vazio = o do balcão). A promoção se mede contra o do cardápio (P-5).
    conferirPrecoBalcao(dto.precoVenda);
    const precoCardapio = precoCardapioDoPedido(dto.precoCardapio);
    for (const v of dto.variacoes ?? []) {
      conferirPrecoBalcao(v.precoVenda, `O preço no balcão da variação "${v.nome}"`);
      precoCardapioDoPedido(v.precoCardapio, `O preço no cardápio digital da variação "${v.nome}"`);
    }
    const recusaDoPar = recusaDaPromocaoNoCardapio(dto.precoVenda, precoCardapio, promocional);
    if (recusaDoPar) throw new BadRequestException(recusaDoPar);
    // Sem o setor (o campo AUSENTE — `null` é "nenhum", escolhido), o produto que vai para a produção nasce no setor dos outros.
    const setorProducaoId =
      dto.setorProducaoId !== undefined || dto.vaiParaProducao === false
        ? dto.setorProducaoId
        : await this.setorDosOutrosProdutos(tenantId, dto.categoriaId);
    recusarNaoPelosInsumos(dto.alcool, !!dto.fichaId || !!dto.itemId || !!dto.combo?.length);
    if (dto.combo?.length) await exigirLivreEmTodasAsLojas(this.db, tenantId, dto.combo.map((c) => c.componenteProdutoId));
    const row = await this.db.transaction(async (tx) => {
      const [p] = await tx
        .insert(produto)
        .values({
          tenantId,
          unidadeId: dto.unidadeId,
          codigo: dto.codigo,
          nome: dto.nome,
          descricao: dto.descricao,
          categoriaId: dto.categoriaId,
          fichaId: dto.fichaId,
          itemId: dto.itemId, // item de estoque de revenda (fonte de custo)
          itemUnidade: vinculo.unidade,
          itemFator: String(vinculo.fator),
          tipo: dto.tipo ?? 'simples',
          unidadeMedida: unidadeOuPadrao(dto.unidadeMedida, 'Unidade do produto'),
          precoVenda: String(dto.precoVenda),
          precoCardapio: precoCardapio ?? null,
          precoCusto: dto.precoCusto != null ? String(dto.precoCusto) : undefined,
          controlaEstoque: dto.controlaEstoque ?? true,
          validadeDias: dto.validadeDias,
          controlaValidade: dto.controlaValidade ?? false,
          validadeFechadoDias: dto.validadeFechadoDias,
          validadeAbertoDias: dto.validadeAbertoDias,
          vaiParaProducao: dto.vaiParaProducao ?? true,
          setorProducaoId,
          tempoPreparoMin: dto.tempoPreparoMin,
          ncm: dto.ncm,
          cfop: dto.cfop,
          cest: dto.cest,
          origem: dto.origem,
          csosn: dto.csosn,
          cstIcms: dto.cstIcms,
          unidadeTrib: dto.unidadeTrib,
          aliqIcms: dto.aliqIcms != null ? String(dto.aliqIcms) : undefined,
          ibscbsCClassTrib: dto.ibscbsCClassTrib ?? null, // null = a sugestão pela família (mig 601)
          precoPromocional: promocional ?? undefined,
          selos: dto.selos ?? [],
          alergenosAjuste: ajusteDeAlergenos(dto.alergenosAjuste) ?? null,
          alcool: dto.alcool ?? null, // null = ninguém disse (mig 628)
          cru: dto.cru ?? null,
          canaisPausados: dto.canaisPausados ?? [],
          disponivelCardapio: dto.disponivelCardapio ?? true,
          disponivelBalcao: dto.disponivelBalcao ?? true,
          destaque: dto.destaque ?? false,
          atacadoAtivo: dto.atacadoAtivo ?? false,
          vendaMultiplo: dto.vendaMultiplo,
          duracaoMin: dto.duracaoMin,
          gtin: dto.gtin,
          cstPis: dto.cstPis,
          aliqPis: dto.aliqPis != null ? String(dto.aliqPis) : undefined,
          cstCofins: dto.cstCofins,
          aliqCofins: dto.aliqCofins != null ? String(dto.aliqCofins) : undefined,
          imagemRef: dto.imagemRef,
          ...ifood,
          ...na99,
        })
        .returning();

      if (dto.variacoes?.length) {
        await tx.insert(produtoVariacao).values(
          dto.variacoes.map((v) => ({
            tenantId,
            produtoId: p.id,
            nome: v.nome,
            codigo: v.codigo,
            precoVenda: String(v.precoVenda),
            precoCardapio: precoCardapioDoPedido(v.precoCardapio) ?? null,
            fatorFicha: v.fatorFicha != null ? String(v.fatorFicha) : '1',
            atributos: v.atributos ?? {},
          })),
        );
      }
      if (dto.combo?.length) {
        await tx.insert(produtoComboItem).values(
          dto.combo.map((c) => ({
            tenantId,
            comboProdutoId: p.id,
            componenteProdutoId: c.componenteProdutoId,
            quantidade: c.quantidade != null ? String(c.quantidade) : '1',
          })),
        );
      }
      if (categoriasExtras.length) await trocarCategoriasExtras(tx, tenantId, p.id, p.categoriaId ?? null, categoriasExtras);
      return { ...p, categoriasExtras };
    });

    await this.auditoria.registrar({
      tenantId,
      atorId,
      atorPerfil,
      tipo: 'cadastro',
      acao: 'cadastrou_produto',
      entidadeTipo: 'produto',
      entidadeId: row.id,
      detalhe: {
        nome: row.nome,
        preco: Number(row.precoVenda),
        // O preço no cardápio digital, quando a pessoa deu um (mig 609); sem ele, vale o do balcão.
        ...(row.precoCardapio != null ? { precoCardapio: Number(row.precoCardapio) } : {}),
      },
    });
    if (dto.sugestoes !== undefined) await this.setSugestoes(tenantId, row.id, dto.sugestoes);
    return row;
  }

  // Edição PARCIAL: cada campo só muda quando veio (o `set` pula o ausente).
  /**
   * A6 (mig 454): o selo "S/ glúten" ou "S/ lactose" que contradiz os alérgenos do produto é recusado. `selos` ausente =
   * os gravados; `ajuste` ausente = o gravado. A conta é a mesma do cardápio (`lerAlergenosDoCardapio`).
   */
  private async conferirSelosComAlergenos(tenantId: string, id: string, selos?: string[], ajuste?: MarcacaoDeAlergenos | null) {
    const [lidos, atual] = await Promise.all([
      lerAlergenosDoCardapio(this.db, tenantId, { produtoIds: [id], sempre: true }),
      selos === undefined
        ? this.db.select({ selos: produto.selos }).from(produto).where(and(eq(produto.id, id), eq(produto.tenantId, tenantId)))
        : Promise.resolve([{ selos }]),
    ]);
    const deste = lidos.get(id);
    if (!deste) return;
    const conta = alergenosDoProduto(deste.folhas, ajuste !== undefined ? ajuste : deste.ajuste);
    const recusa = seloQueContradiz(atual[0]?.selos, conta);
    if (recusa) throw new BadRequestException(recusa);
  }

  /**
   * A conferência dos avisos ao cliente (Cadastros › Cardápio › Avisos ao cliente) e a gaveta do produto: cada produto ativo com a
   * situação, de onde vem, o que contém, pode conter e não se sabe, glúten, lactose, álcool e prato cru, o que falta, o texto que o
   * cliente lê e as folhas (o insumo e a marcação dele) — set-based, uma leitura por empresa. Mais a frase de cautela da loja e a faixa
   * com a regra do estado dela.
   */
  async alergenosDoCardapio(tenantId: string, unidadeAtual: string | null, produtoId?: string) {
    const [lidos, prods, cautela, estado] = await Promise.all([
      lerAlergenosDoCardapio(this.db, tenantId, { sempre: true, ...(produtoId ? { produtoIds: [produtoId] } : {}) }),
      this.db.execute(sql`
        select p.id, p.nome, p.selos, p.ncm, p.ficha_id as "fichaId", p.item_id as "itemId", p.tipo, c.nome as categoria,
               p.preco_venda as "precoVenda"
          from produto p left join categoria_produto c on c.id = p.categoria_id
         where p.tenant_id = ${tenantId}::uuid and p.deleted_at is null and p.ativo = true
           ${produtoId ? sql`and p.id = ${produtoId}::uuid` : sql``}
         order by c.nome nulls last, p.nome`),
      this.db.execute(sql`
        select alergenos_cautela from cardapio_config
         where tenant_id = ${tenantId}::uuid ${unidadeAtual ? sql`and (unidade_id = ${unidadeAtual}::uuid or unidade_id is null)` : sql``}
         order by (unidade_id is null) limit 1`),
      estadoDaConferencia(this.db, tenantId, unidadeAtual),
    ]);
    const linhas = (r: any): any[] => (Array.isArray(r) ? r : (r?.rows ?? []));
    const produtos = linhas(prods).map((p: any) => {
      const a = lidos.get(String(p.id));
      return {
        id: p.id,
        nome: p.nome,
        categoria: p.categoria ?? null,
        precoVenda: Number(p.precoVenda ?? 0),
        tipo: p.tipo,
        temFicha: !!p.fichaId,
        revenda: !p.fichaId && !!p.itemId,
        ...linhaDaConferencia({ nome: String(p.nome ?? ''), ncm: p.ncm ?? null }, a, estado.dia),
        seloContradiz: a ? seloQueContradiz(p.selos, a) : null,
      };
    });
    return {
      produtos,
      fraseDeCautela: linhas(cautela)[0]?.alergenos_cautela ?? null,
      // A faixa conta a lista inteira: na leitura de um prato só ela não tem o que dizer.
      faixa: produtoId ? null : this.faixaDaConferencia(estado, produtos),
      ...estado.paraATela,
    };
  }

  private faixaDaConferencia(estado: EstadoDaConferencia, produtos: { aviso: string }[]) {
    const quantos = (aviso: string) => produtos.filter((p) => p.aviso === aviso).length;
    return estado.faixa({ sem: quantos('sem'), conferir: quantos('conferir') });
  }

  /**
   * O produto TIRADO DE VENDA (`common/fora-de-venda.ts`) na edição: ligar de novo um canal dele ("Retomar", o canal que sai dos pausados)
   * é recusado, porque a tela diria "no ar" com ele fora de venda; mudar o preço, a foto ou a ficha segue. E um produto tirado de venda não
   * ENTRA num combo (a parte que já estava lá fica). Sem trava nenhuma, é uma leitura curta só quando a edição mexe nisso.
   */
  private async recusarReligarForaDeVenda(
    tenantId: string,
    id: string,
    dto: Partial<CreateProdutoDto> & { ativo?: boolean },
    unidadeAtual: string | null,
  ): Promise<void> {
    const mexeNosCanais = dto.disponivelBalcao === true || dto.disponivelCardapio === true || dto.ativo === true || Array.isArray(dto.canaisPausados);
    const partes = (dto.combo ?? []).map((c) => String(c.componenteProdutoId).toLowerCase());
    if (!mexeNosCanais && !partes.length) return;
    const onde = await ondeEstaTravado(this.db, tenantId, [...new Set([String(id).toLowerCase(), ...partes])]);
    if (!onde.size) return;
    const deste = onde.get(String(id).toLowerCase());
    if (mexeNosCanais && deste && travaValeAqui(deste, unidadeAtual)) {
      const [p] = await this.db
        .select({
          disponivelBalcao: produto.disponivelBalcao,
          disponivelCardapio: produto.disponivelCardapio,
          canaisPausados: produto.canaisPausados,
          ativo: produto.ativo,
        })
        .from(produto)
        .where(and(eq(produto.id, id), eq(produto.tenantId, tenantId)));
      const ficam = new Set((Array.isArray(dto.canaisPausados) ? dto.canaisPausados : []).map(String));
      const pausadosHoje = Array.isArray(p?.canaisPausados) ? (p.canaisPausados as unknown[]).map(String) : [];
      const religa =
        !!p &&
        ((dto.disponivelBalcao === true && p.disponivelBalcao === false) ||
          (dto.disponivelCardapio === true && p.disponivelCardapio === false) ||
          (dto.ativo === true && p.ativo === false) ||
          (Array.isArray(dto.canaisPausados) && pausadosHoje.some((c) => !ficam.has(c))));
      if (religa) throw recusaForaDeVenda([{ id, nome: deste.nome }], emQueLojas(deste));
    }
    const travadas = partes.filter((c) => onde.has(c));
    if (!travadas.length) return;
    const r: any = await this.db.execute(sql`
      select componente_produto_id::text as id from produto_combo_item
       where tenant_id = ${tenantId}::uuid and combo_produto_id = ${id}::uuid and deleted_at is null`);
    const jaEstavam = new Set(((r?.rows ?? r) as any[]).map((x) => String(x.id)));
    await exigirLivreEmTodasAsLojas(this.db, tenantId, travadas.filter((c) => !jaEstavam.has(c)));
  }

  /**
   * `podeValores`: quem chama tem "Ver valores em R$" (a rota passa; fechado por padrão — V48). Vale para o preço das VARIAÇÕES,
   * conferido contra o de hoje dentro da troca (o do produto a rota já confere antes). `unidadeAtual`: a loja em uso (nula = todas),
   * para o produto tirado de venda.
   */
  async atualizar(
    tenantId: string,
    id: string,
    dto: Partial<CreateProdutoDto> & { versao?: string | null; categoriasExtrasAntes?: string[]; ativo?: boolean },
    ator?: Ator,
    podeValores = false,
    unidadeAtual: string | null = null,
  ) {
    // Se o campo veio no payload, não pode vir vazio (limpar categoria é proibido).
    if (dto.categoriaId !== undefined) this.exigirCategoria(dto.categoriaId);
    // "Também aparece em" (mig 610): ausente = não mexe; com a lista que a tela leu, conferida na transação (409 se mudou).
    const categoriasExtras = lerListaDeCategorias(dto.categoriasExtras);
    const categoriasExtrasAntes = lerListaDeCategorias(dto.categoriasExtrasAntes, 'categoriasExtrasAntes');
    // Os dois preços (mig 609) conferidos ANTES de gravar qualquer coisa (V86): o do balcão sem negativo (V109), o do cardápio
    // digital maior que zero ou vazio (P-11: vazio = o do balcão; ausente mantém), e os das variações enviadas.
    conferirPrecoBalcao(dto.precoVenda);
    const precoCardapio = precoCardapioDoPedido(dto.precoCardapio);
    for (const v of dto.variacoes ?? []) {
      conferirPrecoBalcao(v.precoVenda, `O preço no balcão da variação "${v.nome}"`);
      precoCardapioDoPedido(v.precoCardapio, `O preço no cardápio digital da variação "${v.nome}"`);
    }
    await this.recusarReligarForaDeVenda(tenantId, id, dto, unidadeAtual);
    const mudaPreco = dto.precoVenda !== undefined || precoCardapio !== undefined;
    const patch: any = { updatedAt: new Date() };
    const set = (k: string, v: any) => {
      if (v !== undefined) patch[k] = v;
    };
    set('codigo', dto.codigo);
    set('nome', dto.nome);
    set('descricao', dto.descricao);
    set('categoriaId', dto.categoriaId);
    set('fichaId', dto.fichaId);
    set('itemId', dto.itemId); // item de estoque de revenda (fonte de custo)
    // Unidade da ligação com o estoque (mig 309). Mexeu no item ou na unidade → o fator é
    // refeito; trocou só o item, a unidade volta para a do estoque dele.
    if (dto.itemId !== undefined || dto.itemUnidade !== undefined) {
      const [atual] = await this.db
        .select({ itemId: produto.itemId, itemUnidade: produto.itemUnidade })
        .from(produto)
        .where(and(eq(produto.id, id), eq(produto.tenantId, tenantId)));
      if (!atual) throw new NotFoundException('Produto não encontrado');
      const itemId = dto.itemId !== undefined ? dto.itemId : atual.itemId;
      const mudouItem = dto.itemId !== undefined && (dto.itemId ?? null) !== (atual.itemId ?? null);
      const unidade = dto.itemUnidade !== undefined ? dto.itemUnidade : mudouItem ? null : atual.itemUnidade;
      const vinculo = await this.vinculoComEstoque(tenantId, itemId, unidade);
      patch.itemUnidade = vinculo.unidade;
      patch.itemFator = String(vinculo.fator);
    }
    set('tipo', dto.tipo);
    if (dto.unidadeMedida !== undefined) patch.unidadeMedida = exigirUnidade(dto.unidadeMedida, 'Unidade do produto');
    if (dto.precoVenda !== undefined) patch.precoVenda = String(dto.precoVenda);
    if (precoCardapio !== undefined) patch.precoCardapio = precoCardapio; // null = volta a valer o do balcão
    if (dto.precoCusto !== undefined)
      patch.precoCusto = dto.precoCusto != null ? String(dto.precoCusto) : null;
    set('controlaEstoque', dto.controlaEstoque);
    set('validadeDias', dto.validadeDias);
    set('controlaValidade', dto.controlaValidade);
    set('validadeFechadoDias', dto.validadeFechadoDias);
    set('validadeAbertoDias', dto.validadeAbertoDias);
    set('vaiParaProducao', dto.vaiParaProducao);
    set('setorProducaoId', dto.setorProducaoId);
    set('tempoPreparoMin', dto.tempoPreparoMin);
    set('ncm', dto.ncm);
    set('cfop', dto.cfop);
    set('cest', dto.cest);
    set('origem', dto.origem);
    set('csosn', dto.csosn);
    set('cstIcms', dto.cstIcms);
    set('unidadeTrib', dto.unidadeTrib);
    if (dto.aliqIcms !== undefined)
      patch.aliqIcms = dto.aliqIcms != null ? String(dto.aliqIcms) : null;
    // IBS/CBS (mig 601): ausente mantém, null volta à sugestão pela família (a lista já foi conferida no DTO).
    if (dto.ibscbsCClassTrib !== undefined) patch.ibscbsCClassTrib = dto.ibscbsCClassTrib ?? null;
    // O preço promocional (PROMO-R1-03): ausente mantém, null/vazio tira a promoção, o resto só maior que zero (V109).
    const promocional = precoPromocionalDoPedido(dto.precoPromocional);
    if (promocional !== undefined) patch.precoPromocional = promocional;
    // Mudou um dos preços ou a promoção: o par é conferido JUNTO na gravação, com o que ficou na linha (PROMO-R1-04) — contra o
    // preço do cardápio digital, ou o do balcão quando ele está em branco (P-5).
    const conferirPar = mudaPreco || promocional !== undefined;
    set('selos', dto.selos);
    // Alérgenos (mig 454): o ajuste à mão (A3 — ausente mantém, null limpa) e a recusa do selo "S/ glúten" ou "S/ lactose" que
    // contradiz o cadastro (A6), conferida ANTES de gravar (V86).
    if (dto.alergenosAjuste !== undefined) patch.alergenosAjuste = ajusteDeAlergenos(dto.alergenosAjuste);
    if (dto.selos !== undefined || dto.alergenosAjuste !== undefined)
      await this.conferirSelosComAlergenos(tenantId, id, dto.selos, dto.alergenosAjuste !== undefined ? (patch.alergenosAjuste as MarcacaoDeAlergenos | null) : undefined);
    // Contém álcool e cru ou mal passado (mig 628): ausente mantém, null = ninguém disse. O "não" do prato que responde pelos insumos
    // é recusado, com a ligação como ela vai ficar.
    set('alcool', dto.alcool);
    set('cru', dto.cru);
    if (dto.alcool === 'nao') recusarNaoPelosInsumos(dto.alcool, await this.respondePelosInsumos(tenantId, id, dto));
    const mudaAvisos = dto.alcool !== undefined || dto.cru !== undefined || dto.alergenosAjuste !== undefined;
    set('canaisPausados', dto.canaisPausados);
    set('disponivelCardapio', dto.disponivelCardapio);
    set('disponivelBalcao', dto.disponivelBalcao);
    set('destaque', dto.destaque);
    set('atacadoAtivo', dto.atacadoAtivo);
    set('vendaMultiplo', dto.vendaMultiplo);
    set('duracaoMin', dto.duracaoMin);
    set('gtin', dto.gtin);
    set('cstPis', dto.cstPis);
    if (dto.aliqPis !== undefined)
      patch.aliqPis = dto.aliqPis != null ? String(dto.aliqPis) : null;
    set('cstCofins', dto.cstCofins);
    if (dto.aliqCofins !== undefined)
      patch.aliqCofins = dto.aliqCofins != null ? String(dto.aliqCofins) : null;
    set('imagemRef', dto.imagemRef);
    // Preço no iFood e "está no iFood" (mig 369): ausente mantém; só com o direito ligado.
    Object.assign(patch, await this.camposIfood(tenantId, dto, true));
    // Preço na 99 e "está na 99" (mig 401): ausente mantém; só com o direito `precos_na_99` ligado.
    Object.assign(patch, await this.campos99(tenantId, dto));

    // Código de variação × código de produto (INT-R1-07), antes de gravar qualquer coisa (V86).
    if (dto.variacoes !== undefined || dto.codigo !== undefined) {
      let codigoDoProduto: string | null | undefined = dto.codigo;
      if (codigoDoProduto === undefined) {
        const [a] = await this.db
          .select({ codigo: produto.codigo })
          .from(produto)
          .where(and(eq(produto.id, id), eq(produto.tenantId, tenantId)));
        codigoDoProduto = a?.codigo ?? null;
      }
      await this.conferirCodigosDasVariacoes(tenantId, id, {
        codigoDoProduto,
        codigoMudou: dto.codigo !== undefined,
        variacoes: dto.variacoes,
      });
    }

    // DESLIGAR o controle de estoque tira a pausa por estoque na hora — a do produto e a de TODAS as lojas, como o
    // "Reativar estoque" (`permiteNegativo`). Produto que não controla estoque nunca esgota por saldo (`computeEsgotados`),
    // mas a pausa só saía no próximo `sincronizarEsgotados`, que roda numa baixa de estoque — e, na loja com servidor
    // local, só no servidor: desligado pela nuvem com a loja fechada, o produto seguia "esgotado" (ERR-635).
    // O produto TIRADO DE VENDA continua fora (a trava não é do estoque): a linha dele por loja não é tocada, e o "em todas as lojas" só
    // sai de quem não está fora de venda em todas.
    const desligouEstoque = dto.controlaEstoque === false;
    if (desligouEstoque) {
      const presoEmTodas = sqlForaDeVendaEmTodas('produto');
      patch.pausadoEstoque = sql`case when ${presoEmTodas} then ${produto.pausadoEstoque} else false end`;
      patch.pausaMotivo = sql`case when ${presoEmTodas} then ${produto.pausaMotivo} end`;
    }
    // A VERSÃO que a tela leu, ao trocar o combo (EST-R2-05, conferência da R2, 30/11/2026): a 2ª edição ao mesmo tempo esperava
    // a 1ª e gravava por cima sem avisar — a composição que a 1ª pessoa salvou sumia. Com a versão, o `update` só acha o produto
    // que ainda está como a tela leu (o carimbo grava com milissegundos; a tela recebe o mesmo valor em JSON); mudou no meio = 409.
    const conferirVersao = !!dto.versao && dto.combo !== undefined;
    let marcasAntes: ReturnType<typeof marcasGravadas> | null = null;
    const { row, pausasLiberadas, precosAntes, precosDasVariacoes } = await this.db.transaction(async (tx: any) => {
      if (mudaAvisos) {
        const [m] = await tx
          .select({ alcool: produto.alcool, cru: produto.cru, alergenosAjuste: produto.alergenosAjuste })
          .from(produto)
          .where(and(eq(produto.id, id), eq(produto.tenantId, tenantId)))
          .for('update');
        marcasAntes = m ? marcasGravadas(m) : null;
      }
      // Os preços de antes, com a linha travada (mig 609, P-6): a mudança de preço por aqui ganha a MESMA auditoria de → para da
      // Gestão do catálogo (`mudou_preco_do_canal`).
      const [antes] = mudaPreco
        ? await tx
            .select({ precoVenda: produto.precoVenda, precoCardapio: produto.precoCardapio })
            .from(produto)
            .where(and(eq(produto.id, id), eq(produto.tenantId, tenantId)))
            .for('update')
        : [null];
      // "Também aparece em" (mig 610): a lista que a tela leu se confere com a linha do produto travada e a principal ainda a de
      // antes (a leitura tira a principal da lista — conferir depois de trocá-la acusaria mudança onde não houve).
      if (categoriasExtras !== undefined && categoriasExtrasAntes !== undefined) {
        await tx.execute(sql`select id from produto where tenant_id = ${tenantId} and id = ${id} for update`);
        await conferirCategoriasExtrasLidas(tx, tenantId, id, categoriasExtrasAntes);
      }
      const [r] = await tx
        .update(produto)
        .set(patch)
        .where(
          and(
            eq(produto.id, id),
            eq(produto.tenantId, tenantId),
            conferirVersao ? sql`abs(extract(epoch from (${produto.updatedAt} - ${dto.versao}::timestamptz))) < 0.001` : undefined,
          ),
        )
        .returning();
      if (!r && conferirVersao) {
        const [existe] = await tx.select({ id: produto.id }).from(produto).where(and(eq(produto.id, id), eq(produto.tenantId, tenantId)));
        if (existe) throw new ConflictException('O produto mudou enquanto você editava (outra pessoa salvou o combo). Abra de novo para ver o que mudou.');
      }
      if (!r) throw new NotFoundException('Produto não encontrado');
      // O par como ficou gravado (a linha está travada pelo `update`): a promoção que não é menor desfaz a edição inteira.
      const recusaDoPar = conferirPar ? recusaDaPromocaoNoCardapio(r.precoVenda, r.precoCardapio, r.precoPromocional) : null;
      if (recusaDoPar) throw new BadRequestException(recusaDoPar);
      let liberadas: string[] = [];
      if (desligouEstoque) {
        // `updated_at` anda (também pelo gatilho de carimbo da mig 262) para a pausa desfeita descer ao servidor da loja.
        const res: any = await tx.execute(sql`
          update produto_pausa_estoque pe set pausado = false, motivo = null, updated_at = now()
           where pe.tenant_id = ${tenantId} and pe.produto_id = ${id} and pe.pausado = true and pe.deleted_at is null and not ${sqlTrava('pe')}
          returning pe.id`);
        liberadas = ((res?.rows ?? res) as any[]).map((x) => String(x.id));
      }
      // Substitui variações/combo quando enviados (edição completa) — DENTRO da transação, depois do `update` do produto, que
      // TRAVA a linha dele (EST-R2-05): antes a troca rodava fora, em gravações soltas. Duas edições do combo ao mesmo tempo
      // misturavam as composições (as duas retiradas e depois as duas inclusões: 2 latas + 4 unidades, que ninguém salvou) e a
      // venda que lia no meio via o combo VAZIO e não baixava nada. Agora a segunda edição espera a primeira terminar e parte
      // do resultado dela; a venda vê a composição de antes ou a de depois, inteira.
      // SOFT-delete (mig 242): as duas tabelas sincronizam para o servidor local por delta
      // de linha. Delete físico some da nuvem e NÃO some do edge — a variação/componente
      // antigo continuaria lá e a baixa da ficha sairia errada. As variações casam e mudam no lugar (V171, mig 609).
      const precosDasVariacoes = dto.variacoes ? await this.trocarVariacoes(tx, tenantId, id, dto.variacoes, podeValores) : [];
      if (dto.combo) await this.trocarComponentes(tx, tenantId, id, dto.combo);
      // "Também aparece em" (mig 610), com a linha do produto travada pelo `update`: a lista mandada (conferida contra a lida),
      // ou — só a principal mudou — a nova principal sai da lista.
      if (categoriasExtras !== undefined) {
        const gravadas = await trocarCategoriasExtras(tx, tenantId, id, r.categoriaId ?? null, categoriasExtras);
        return { row: { ...r, categoriasExtras: gravadas }, pausasLiberadas: liberadas, precosAntes: antes, precosDasVariacoes };
      }
      if (dto.categoriaId !== undefined) await tirarPrincipalDasExtras(tx, tenantId, id, r.categoriaId ?? null);
      return { row: r, pausasLiberadas: liberadas, precosAntes: antes, precosDasVariacoes };
    });
    // Flash-sync: edição local reflete no cardápio ONLINE em segundos (edge → nuvem).
    void this.flash.flashProdutos([id]);
    if (pausasLiberadas.length) void this.flash.flashPausas?.(pausasLiberadas);
    // A auditoria de → para de cada preço que mudou de verdade (mig 609, P-6), depois do commit — a mesma da Gestão do catálogo.
    if (precosAntes) {
      const mudancas = [
        { canal: 'regem', de: duasCasas(precosAntes.precoVenda), para: duasCasas(row.precoVenda), veio: dto.precoVenda !== undefined },
        { canal: 'cardapio', de: duasCasas(precosAntes.precoCardapio), para: duasCasas(row.precoCardapio), veio: precoCardapio !== undefined },
      ].filter((m) => m.veio && m.de !== m.para);
      for (const m of mudancas)
        await this.auditoria.registrar({
          tenantId,
          atorId: ator?.id ?? null,
          atorPerfil: ator?.perfil ?? null,
          tipo: 'cadastro',
          acao: 'mudou_preco_do_canal',
          entidadeTipo: 'produto',
          entidadeId: id,
          detalhe: { nome: row.nome, canal: m.canal, de: m.de, para: m.para, origem: 'cadastros' },
        });
    }
    // A trilha dos avisos ao cliente (mig 628): quem mudou o quê, só quando mudou de verdade.
    const avisosMudados = marcasAntes ? mudancaDasMarcas(marcasAntes, marcasGravadas(row)) : null;
    if (avisosMudados)
      await this.auditoria.registrar({
        tenantId,
        atorId: ator?.id ?? null,
        atorPerfil: ator?.perfil ?? null,
        tipo: 'cadastro',
        acao: 'mudou_avisos_do_prato',
        entidadeTipo: 'produto',
        entidadeId: id,
        detalhe: { nome: row.nome, ...avisosMudados },
      });
    // E o de cada variação que casou e mudou de preço (achados 3 e 7 da revisão): o mesmo registro, com a variação.
    for (const m of precosDasVariacoes)
      await this.auditoria.registrar({
        tenantId,
        atorId: ator?.id ?? null,
        atorPerfil: ator?.perfil ?? null,
        tipo: 'cadastro',
        acao: 'mudou_preco_do_canal',
        entidadeTipo: 'produto',
        entidadeId: id,
        detalhe: { nome: row.nome, variacao: m.nome, variacaoId: m.variacaoId, canal: m.canal, de: m.de, para: m.para, origem: 'cadastros' },
      });
    if (dto.sugestoes !== undefined) await this.setSugestoes(tenantId, id, dto.sugestoes);
    return row;
  }

  /** Depois desta edição, este prato responde sobre o álcool pelos insumos (ficha, item de revenda) ou pelos produtos do combo? */
  private async respondePelosInsumos(tenantId: string, id: string, dto: { fichaId?: string | null; itemId?: string | null; combo?: unknown[] }): Promise<boolean> {
    const r: any = await this.db.execute(sql`
      select p.ficha_id is not null as ficha, p.item_id is not null as item,
             exists (select 1 from produto_combo_item x where x.tenant_id = p.tenant_id and x.combo_produto_id = p.id and x.deleted_at is null) as combo
        from produto p where p.id = ${id}::uuid and p.tenant_id = ${tenantId}::uuid`);
    const g = (r.rows ?? r)[0] ?? {};
    const vai = (veio: unknown, gravado: unknown) => (veio !== undefined ? !!veio : gravado === true);
    return vai(dto.fichaId, g.ficha) || vai(dto.itemId, g.item) || vai(dto.combo ? dto.combo.length : undefined, g.combo);
  }

  /**
   * Troca as variações do produto, na transação de quem chama — CASANDO cada uma com a de hoje e atualizando NO LUGAR (V171; mig
   * 609, achado 2 da revisão de 22/12/2026): pelo `id` que a tela leu e, sem ele, pelo nome. A que não casou é nova; a de hoje que
   * ficou sem par sai (soft-delete, mig 242 — a exclusão desce ao servidor da loja). Antes, toda edição apagava e recriava as
   * variações: o id mudava a cada salvar e o preço do cardápio digital só vivia na linha de agora.
   *
   * Os preços (o do balcão e o do cardápio digital) pedem "Ver valores em R$" (`podeValores`): sem ele, uma variação que muda de
   * preço, ou uma nova (ela nasce com preço), recusa a edição inteira (403) — a mesma régua do preço do produto (achados 3 e 7).
   * Devolve a mudança de preço de cada variação que casou, para a auditoria de → para.
   */
  private async trocarVariacoes(
    tx: any,
    tenantId: string,
    id: string,
    variacoes: NonNullable<Partial<CreateProdutoDto>['variacoes']>,
    podeValores: boolean,
  ): Promise<MudancaDePrecoDaVariacao[]> {
    const atuais: { id: string; nome: string; codigo: string | null; precoVenda: string; precoCardapio: string | null; fatorFicha: string; atributos: unknown }[] =
      await tx
        .select({
          id: produtoVariacao.id,
          nome: produtoVariacao.nome,
          codigo: produtoVariacao.codigo,
          precoVenda: produtoVariacao.precoVenda,
          precoCardapio: produtoVariacao.precoCardapio,
          fatorFicha: produtoVariacao.fatorFicha,
          atributos: produtoVariacao.atributos,
        })
        .from(produtoVariacao)
        .where(and(eq(produtoVariacao.produtoId, id), eq(produtoVariacao.tenantId, tenantId), isNull(produtoVariacao.deletedAt)))
        .orderBy(produtoVariacao.createdAt, produtoVariacao.id)
        .for('update');
    const pares = casarVariacoes(atuais, variacoes);
    const semValores = () =>
      new ForbiddenException('Seu perfil não tem "Ver valores em R$": quem tem pode mudar o preço das variações ou acrescentar uma variação.');
    const mudancas: MudancaDePrecoDaVariacao[] = [];
    const atualizacoes: { id: string; patch: Record<string, unknown> }[] = [];
    for (const { pedida, atual } of pares) {
      if (!atual) {
        if (!podeValores) throw semValores();
        continue;
      }
      const balcao = duasCasas(pedida.precoVenda);
      // O do cardápio digital AUSENTE mantém o de hoje (V16); `null`/vazio volta a valer o do balcão da variação.
      const cardapio = pedida.precoCardapio === undefined ? duasCasas(atual.precoCardapio) : duasCasas(precoCardapioDoPedido(pedida.precoCardapio) ?? null);
      const precos = [
        { canal: 'regem' as const, de: duasCasas(atual.precoVenda), para: balcao },
        { canal: 'cardapio' as const, de: duasCasas(atual.precoCardapio), para: cardapio },
      ].filter((m) => m.de !== m.para);
      if (precos.length && !podeValores) throw semValores();
      for (const m of precos) mudancas.push({ variacaoId: atual.id, nome: pedida.nome, ...m });
      const patch: Record<string, unknown> = {};
      if (pedida.nome !== atual.nome) patch.nome = pedida.nome;
      if ((pedida.codigo ?? null) !== (atual.codigo ?? null)) patch.codigo = pedida.codigo ?? null;
      if (balcao !== duasCasas(atual.precoVenda)) patch.precoVenda = String(pedida.precoVenda);
      if (cardapio !== duasCasas(atual.precoCardapio)) patch.precoCardapio = cardapio;
      if (pedida.fatorFicha !== undefined) {
        const fator = pedida.fatorFicha != null ? String(pedida.fatorFicha) : '1';
        if (Number(fator) !== Number(atual.fatorFicha)) patch.fatorFicha = fator;
      }
      if (pedida.atributos !== undefined && JSON.stringify(pedida.atributos ?? {}) !== JSON.stringify(atual.atributos ?? {}))
        patch.atributos = pedida.atributos ?? {};
      if (Object.keys(patch).length) atualizacoes.push({ id: atual.id, patch: { ...patch, updatedAt: new Date() } });
    }
    const casadas = new Set(pares.filter((p) => p.atual).map((p) => p.atual!.id));
    const sairam = atuais.filter((a) => !casadas.has(a.id)).map((a) => a.id);
    if (sairam.length)
      await tx
        .update(produtoVariacao)
        .set({ deletedAt: new Date() })
        .where(and(eq(produtoVariacao.tenantId, tenantId), inArray(produtoVariacao.id, sairam)));
    for (const a of atualizacoes)
      await tx
        .update(produtoVariacao)
        .set(a.patch)
        .where(and(eq(produtoVariacao.id, a.id), eq(produtoVariacao.tenantId, tenantId)));
    const novas = pares.filter((p) => !p.atual).map((p) => p.pedida);
    if (novas.length)
      await tx.insert(produtoVariacao).values(
        novas.map((v) => ({
          tenantId,
          produtoId: id,
          nome: v.nome,
          codigo: v.codigo,
          precoVenda: String(v.precoVenda),
          // O preço da variação no cardápio digital (mig 609; vazio = o do balcão dela), já conferido no `atualizar`.
          precoCardapio: precoCardapioDoPedido(v.precoCardapio) ?? null,
          fatorFicha: v.fatorFicha != null ? String(v.fatorFicha) : '1',
          atributos: v.atributos ?? {},
        })),
      );
    return mudancas;
  }

  /** Troca os produtos do combo (soft-delete dos de hoje + os novos), na transação de quem chama (EST-R2-05). */
  private async trocarComponentes(tx: any, tenantId: string, id: string, combo: NonNullable<Partial<CreateProdutoDto>['combo']>) {
    await tx
      .update(produtoComboItem)
      .set({ deletedAt: new Date() })
      .where(
        and(
          eq(produtoComboItem.comboProdutoId, id),
          eq(produtoComboItem.tenantId, tenantId),
          isNull(produtoComboItem.deletedAt),
        ),
      );
    if (combo.length)
      await tx.insert(produtoComboItem).values(
        combo.map((c) => ({
          tenantId,
          comboProdutoId: id,
          componenteProdutoId: c.componenteProdutoId,
          quantidade: c.quantidade != null ? String(c.quantidade) : '1',
        })),
      );
  }

  async remover(tenantId: string, id: string) {
    const [row] = await this.db
      .update(produto)
      .set({ deletedAt: new Date() })
      .where(and(eq(produto.id, id), eq(produto.tenantId, tenantId)))
      .returning();
    if (!row) throw new NotFoundException('Produto não encontrado');
    return { ok: true };
  }
}
