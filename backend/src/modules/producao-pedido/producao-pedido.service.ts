import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
  ServiceUnavailableException,
} from '@nestjs/common';
import { Cron, Interval } from '@nestjs/schedule';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { and, desc, eq, inArray, is, isNotNull, isNull, ne, or, sql, type SQL } from 'drizzle-orm';
import { PgTransaction } from 'drizzle-orm/pg-core';
import { linhasDoRecadoNaCozinha, origemDoCartaoPeloTipo } from '../pedido-alterado/pedido-alterado';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { PREFIXO_BALCAO, rotuloSenha, senhaNaVia } from '../../common/senha-origem';
import {
  adicionaisDoCanalPorItem,
  codigosDasEscolhasDoCanal,
  escolhasDoCanalQueFaltam,
  escolhasDoTexto,
  linhasDasEscolhas,
  textoDasEscolhasNoItem,
  SEPARADOR_ESCOLHAS,
  separarEscolhas,
  textoDasEscolhas,
  type Escolha,
} from '../../common/adicionais';
import {
  canalNaVia,
  codigoDoCanal,
  ehDoTotem,
  linhaDoPedido,
  perfilDeProducao,
  senhaEhONumeroDoPedido,
  tipoDoPedido,
  tipoNaProducao,
} from '../../common/via-do-pedido';
import { inicioDoPreparo, preparoDoTipo } from '../../common/pedido-agendado';
import { ehCanceladoPeloCliente } from '../../common/cancelamento-pelo-cliente';
import { textoDaObservacao } from '../../common/observacao-do-pedido';
import { taxaNaVia } from '../../common/taxa-na-via';
import { bebidasDoItem } from '../../common/bebida-na-via';
import { caixaAltaNaVia, textoNaVia } from '../../common/texto-na-via';
import {
  MARCA_DO_RECADO,
  comAsNotas,
  itensDoRecado,
  notaDoRecado,
  notasDoRecado,
  type RecadoNaCozinha,
  type RecadoParaACozinha,
} from '../../common/recado-a-cozinha';
import {
  equipamento,
  produtoDestinoProducao,
  setorDestinoProducao,
  complementoDestinoProducao,
  opcaoDestinoProducao,
  complementoOpcao,
  complementoGrupo,
  complemento,
  producaoPedido,
  producaoPedidoItem,
  impressaoJob,
  kdsCorConfig,
  kdsTelaAjuste,
  senhaContador,
  setor,
  comanda,
  comandaItem,
  comandaItemComplemento,
  produto,
  produtoComboItem,
  deliveryConfig,
  pedidoExterno,
} from '../../db/schema';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { AUMENTO_MAXIMO, AVISO_NAO_FISCAL, perfilEfetivo, subirNivelDaFonte } from '../delivery/cupom-perfis';
import { edgeAtivo, lojasComEdgeAtivo, type LojasComEdgeAtivo } from '../../common/edge-ativo';
import { canaisDosKds, canalDaOrigem, cartoesDoCanal, equipamentoRecebeAOrigem, kdsRecebeAOrigem, sqlCanalDoKds, type CanalDaCozinha } from '../../common/canal-do-kds';
import { COMUM, PAPEL, planejarTrocaDeCanal, semelhancaDasMarcas, type CartaoNaTroca } from './troca-de-canal';
import { alvosDoDocumento, lojaDaRegra, regrasDaLoja, viaDaRetiradaNaEntrega, type DocumentoParaImprimir } from '../../common/regras-impressao';
import { destinoDoPapel, enfileirarComandoEdge, servidorDoPapel } from '../../common/edge-comando';
import { garantirImpressoraDaLoja } from '../../common/impressora-da-loja';
import {
  documentoDoTrabalho,
  impressoraRecebeProducao,
  impressoraServeAoDocumento,
  motivoDaImpressoraQueNaoServe,
  motivoDaImpressoraSemProducao,
  type LinguagemDaImpressora,
} from './documento-da-impressora';
import { conferirDestinosDeProducao } from '../../common/destino-producao';
import { idConfigDaLoja, uuidDeChave } from '../../common/id-deterministico';
import { ESTADOS_IMPRESSORA, MARCA_REIMPRESSAO, tentativaDoAviso } from '../../common/impressao-marca';
import { type JobImpressao } from '../../common/impressao-destino';
import { fichaNaoGravada, gravarFichasDaEtapa } from './fichas-da-etapa';
import { kdsQueAindaImprimiriam } from './via-que-esperava-o-kds';
import { VERSAO_DO_TRABALHO, ehDeEtiqueta, etiquetaDeTeste, listaDeFilasDoWindows, versaoVista } from './fila-impressao-regras';
import { RETRATO_DO_PAINEL, lerFilaRecente, lerTotaisDaFila } from './fila-do-painel';
import { repetirNoImpasse } from '../../common/repetir-no-impasse';
import { dataHoraNoFuso, hojeISO, horaNoFuso } from '../../common/data';
import { comecoDoExpediente, expedienteDeHoje, INICIO_DO_EXPEDIENTE_SQL } from '../../common/expediente';
import { ehServidorLocal } from '../../common/modo';
import { instanteDe } from '../../common/fuso-sql';
import { SONS_DO_ALTERADO, SOM_DO_ALTERADO_PADRAO, type SomDoAlterado } from '../pedido-alterado/pedido-alterado';
import { logisticaDasComandas } from '../delivery/logistica-canal';
import { ChegadaService } from '../chegada/chegada.service';
import { PedidoTravaService } from '../pedido-trava/pedido-trava.service';
import { ModuloService } from '../modulo/modulo.service';
import {
  linhasDaViaDoRepetido,
  marcaAbertaDaComanda,
  type MarcaDoRepetido,
  marcasDosPedidos,
  textoDoKds,
} from '../pedido-repetido/pedido-repetido';
import { NIVEIS_DA_PLATAFORMA, autorizarPorSenhaDeGestor } from '../../common/autorizacao-gestor';
import { TIPOS_DE_AVISO, avisosDoKds, lerAvisosDoKds } from '../../common/avisos-do-kds';
import { aberturaDoKds, lerAberturaDoKds, mudancasDaAbertura, semCarimbo } from '../../common/abertura-do-kds';
import { codigoRepetido, codigosDoKds, lerCodigosDoKds, mudancasDosCodigos, type CodigosDoKds } from '../../common/codigos-do-kds';
import { chaveDaRota, chaveDoVaiDaLoja, conferirRota, diferencasDaRota, rotaDaLoja } from '../../common/rota-kds';
import {
  comVaiDaLoja,
  conferirProximoKds,
  kdsQueChegamA,
  lerEstacoes,
  proximoEfetivo,
  recebeDeOutroKds,
  type LadoDaTela,
  type TelaDaCorrente,
} from '../../common/fluxo-kds';
import {
  correnteDosKds as correnteDosKdsComum,
  correntesDasLojas,
  empresaDeUmaLoja,
  gravarVaiDaLoja,
  lerVaiDaLoja,
  temVaiDoKdsDaRede,
  tirarVaiDoKdsDaRede,
} from '../../common/vai-da-loja';
import { ACOES_KDS, type AtorKds } from './kds-auditoria';
import { VISTO_DO_CANCELADO, sqlVistoCobreAlteracao, sqlVistoCobreCancelado, vistoCobreAlteracao } from '../../common/visto-do-kds';
import { consolidarCopiasDaLinha } from './itens-do-despacho';
import { CARTAO_ALTERADO, lerRevisaoDoPedido, mesmaRevisao, revisaoDoPedido, sqlMesmaRevisao } from './revisao-do-cartao';
import { type CartaoVisto } from './finalizar-todos';
import { fluxoDaLoja, motivoSemProximaEtapa, proximaEtapa } from '../../common/etapas-do-kds';
import type { PassoDoPedido } from '../../common/pagamento-pelo-cliente';
import { cartaoDoTipoVigente, origemPeloTipoDoPedido } from './tipo-vigente';
import { lerQuemLeva, type DespachanteDoKds, type EntregaNoDespacho, type EntregadorNoDespacho } from './despachante-do-kds';

/* eslint-disable @typescript-eslint/no-explicit-any */

const logImpressao = new Logger('Impressao'); // P4 — logs do expurgo da fila

// Item pronto para roteamento (montado pela venda a partir da comanda).
/**
 * O "produto" de um item de canal que não casou com nenhum cadastro (código PDV sem produto): vai para a cozinha com o
 * nome que o canal mandou, sem destino marcado nem setor — no papel, a impressora padrão. Sem id: nada de estoque nem de
 * destino por produto. Antes o item ficava fora do cartão do KDS (auditoria do KDS, 11/11/2026; regra do ERR-257).
 */
export function produtoDoCanalSemCadastro(descricao: string) {
  return { id: null, nome: descricao, tipo: null, vaiParaProducao: true, setorProducaoId: null, tempoPreparoMin: null };
}

export interface ItemProducao {
  produto: any; // linha de produto (precisa: id, vaiParaProducao, setorProducaoId, tempoPreparoMin)
  descricao: string;
  quantidade: number;
  complementosTexto?: string | null;
  observacao?: string | null;
  comandaItemId?: string | null;
  opcaoIds?: string[]; // opções/complementos escolhidos (roteamento por opção/etapa — mig 127/Fase 1)
  // As escolhas gravadas (tipo + nome). Com elas, a via tira da descrição a lista que o nosso cardápio escreve no fim
  // ("X-Burger (2x Bacon)") e destaca as escolhas numa linha própria — e, desde 29/12/2026, o cartão do KDS também (`itemNoCartao`).
  escolhas?: Escolha[];
  combo?: string[]; // itens do combo na via ("2x Batata frita") — preenchido na hora da via (`marcarCombos`)
  // Entrou numa alteração do pedido (mig 362): a via de "PEDIDO ALTERADO" marca a linha com "<< NOVO".
  novo?: boolean;
}

/** A marca do item que entrou numa alteração, no fim da linha da via (cozinha e entregador). */
const MARCA_NOVO = ' << NOVO';

/**
 * O cartão alterado (mig 362) que a cozinha ainda não viu: o aviso grande e o som ficam até o "Visto" DESTA alteração (o Visto
 * de uma alteração mais velha, dado depois pelo relógio, não cobre a nova — KDS-R1-02, mig 536: `common/visto-do-kds.ts`).
 */
export const alteracaoNaoVista = (p: {
  alteradoEm?: Date | string | null;
  vistoEm?: Date | string | null;
  vistoEvento?: string | null;
  vistoRevisao?: Date | string | null;
}) => p.alteradoEm != null && !vistoCobreAlteracao(p, p.alteradoEm);

/** O item tirado numa alteração que a cozinha ainda não viu: fica no cartão, riscado, até o "Visto" daquela alteração. */
const tiradoAindaNaoVisto = (p: any, i: any) =>
  i.status === 'removido' && i.mudouEm != null && p.alteradoEm != null && !vistoCobreAlteracao(p, i.mudouEm);


/** O pedido do canal que já saiu da loja (ou acabou): a trava do cliente não segura mais nada. */
const JA_SAIU = new Set(['despachado', 'entregue', 'concluido', 'cancelado']);

// Item da venda que NÃO vai para a produção (a lata, o item sem produto ligado): a via completa o lista em letra pequena,
// depois de "TAMBEM NO PEDIDO", para quem embala conferir o pedido inteiro.
export interface ItemForaDaProducao {
  quantidade: number;
  descricao: string;
}

/** A descrição e as escolhas de um item NA VIA: com as escolhas gravadas, a lista do fim da descrição vira linha própria. */
export function itemNaVia(it: { descricao?: string | null; complementosTexto?: string | null; escolhas?: Escolha[] | null }): {
  descricao: string;
  escolhas: string | null;
} {
  if (Array.isArray(it.escolhas) && it.escolhas.length) return separarEscolhas(it.descricao, it.escolhas);
  return { descricao: String(it.descricao ?? ''), escolhas: it.complementosTexto ?? null };
}

/**
 * A descrição e as escolhas de um item NO CARTÃO DO KDS (pedido do dono, 29/12/2026): a cozinha lê as escolhas em vermelho, numa
 * linha própria, e o pedido do nosso cardápio chegava com elas entre parênteses no nome ("TRIO X-BURG (Batata Frita - Grande)") —
 * só o papel as separava. Quando a lista está no fim do nome, ela sai de lá e vira a linha; o item que já tem a linha própria
 * (balcão, iFood, 99, Anota AI, totem) fica como estava.
 */
export function itemNoCartao(it: { descricao?: string | null; complementosTexto?: string | null; escolhas?: Escolha[] | null }): {
  descricao: string;
  complementosTexto: string | null;
} {
  const inteira = String(it.descricao ?? '');
  const texto = it.complementosTexto || null;
  if (!it.escolhas?.length) return { descricao: inteira, complementosTexto: texto };
  const { descricao, escolhas } = separarEscolhas(inteira, it.escolhas);
  if (descricao === inteira) return { descricao: inteira, complementosTexto: texto ?? escolhas };
  // A lista saiu do nome; o que o texto do canal trazia a mais (o que falta conferir) continua depois dela.
  return { descricao, complementosTexto: texto && texto !== escolhas ? [escolhas, texto].join(SEPARADOR_ESCOLHAS) : escolhas };
}

/**
 * O número do pedido de canal ligado a uma venda — o do painel do delivery ("PEDIDO #10"). A via de produção impressa
 * DEPOIS do aceite (servidor da loja, etapa do KDS) não o tem no cartão; busca pela venda (índice da mig 297). Venda sem
 * pedido de canal (balcão, mesa) = null.
 */
export async function numeroDoPedidoDaVenda(db: any, tenantId: string, comandaId: string): Promise<number | null> {
  const r: any = await db.execute(sql`
    select numero from pedido_externo
     where tenant_id = ${tenantId} and comanda_id = ${comandaId} and numero is not null
     order by criado_em desc
     limit 1`);
  const n = (r.rows ?? r)[0]?.numero;
  return n != null ? Number(n) : null;
}

// Item da MESMA venda que sai em outro lugar: a via "pedido completo" o mostra em letra pequena, com o destino (forma da
// impressora, mig 335 — Cozinha em estações, entrega 3).
export interface OutroItemDaVia {
  quantidade: number;
  descricao: string;
  destino: string; // os KDS e impressoras para onde ele vai ("Chapa, Bar"); vazio = sem destino conhecido
}

/** A linha de um item de outro lugar na via "pedido completo": "1x Refrigerante lata (Despacho)". */
export function linhaDoOutroItem(o: OutroItemDaVia): string {
  return `${Number(o.quantidade)}x ${o.descricao}${o.destino ? ` (${o.destino})` : ''}`;
}
/** O título do bloco dos itens de outro lugar (sem acento, como o resto da via sem perfil). */
export const TITULO_OUTROS_ITENS = '--- TAMBEM NO PEDIDO ---';

// Um destino resolvido para um produto.
interface Destino {
  equipamentoId: string | null;
  tipo: string; // kds | impressora
  setorId: string | null;
}

// O que o roteamento de UMA venda já leu (DES-R1-27): os destinos próprios de cada produto (lidos juntos, antes dos itens) e
// o padrão de cada setor e as impressoras da loja (lidos na 1ª vez que um item precisou). Vive só durante um `rotearProducao`.
interface DestinosDaVenda {
  origem: string | null; // a origem da venda: o KDS de outro canal não é destino dela (`common/canal-do-kds.ts`)
  proprios: Map<string, Destino[]>;
  doSetor: Map<string, Destino[]>;
  impressoras?: Destino[];
}

// Os destinos das OPÇÕES escolhidas na venda (achado lateral do DES-R1-27): as linhas das duas leituras — a da opção e a da
// etapa (mig 127) —, cada uma com a chave da opção escolhida (`complemento_opcao.id`), na ordem da leitura por item de antes.
interface DestinosDasOpcoes {
  daOpcao: { opcao: string; destino: Destino }[];
  daEtapa: { opcao: string; destino: Destino }[];
}

// A chave de um uuid para comparar em memória como o Postgres compara: o banco devolve minúsculo e com hífens; a venda pode
// mandar o id da opção como veio da tela.
const chaveDoUuid = (id: unknown) => String(id).toLowerCase().replace(/[{}-]/g, '');

// Equipamento que serve a LOJA da venda: o dela ou o sem loja (cadastro de rede / empresa de
// uma loja). Sem loja na venda → não filtra. As impressoras de todas as lojas convivem no mesmo
// cadastro (e descem para todos os servidores locais): sem este filtro, o destino de um produto
// da rede apontava a venda da loja B para o forno da loja A — reproduzido.
function lojaOuRede(unidadeId: string | null | undefined) {
  return unidadeId ? or(eq(equipamento.unidadeId, unidadeId), isNull(equipamento.unidadeId))! : undefined;
}

// A impressão é de uma impressora ligada nesta ESTAÇÃO de impressão (mig 324). A estação só
// confirma, devolve ou dá erro no que é dela: uma estação com defeito não solta a fila da outra.
function daEstacao(estacaoId: string, tenantId: string): SQL {
  return sql`impressao_job.equipamento_id in (select id from equipamento
                where estacao_id = ${estacaoId}::uuid and tenant_id = ${tenantId})`;
}

// A reserva é DESTA tentativa (IMP-R3-02/R3-01/R1-04, rodada 3 — `common/impressao-marca.ts`): com a marca, a reserva exata
// (`<quem>#<tentativa>`); sem ela (o PC antigo), só o `quem` — o que vem antes do `#`.
function daReserva(quem: string, tentativa: string | null): SQL {
  return tentativa ? sql`claim_por = ${`${quem}#${tentativa}`}` : sql`split_part(claim_por, '#', 1) = ${quem}`;
}

// IMP-R6-03 (auditoria da Impressão, rodada 6, 01/12/2026): o trabalho na fila (`j`) que a impressora (`e`) NÃO imprime MAIS — o
// cupom gravado para a bobina e a impressora que depois passou a ser etiquetadora ZPL/EPL. A MESMA matriz da reimpressão
// (`documento-da-impressora.ts`): o documento pelo `@ETIQUETA`/via, a linguagem como o renderizador decide.
const LINGUAGENS: LinguagemDaImpressora[] = ['escpos', 'zpl', 'epl'];
const linguaNoSql = sql`(case when lower(coalesce(e.linguagem_etiqueta, '')) in ('zpl', 'epl') then lower(e.linguagem_etiqueta) else 'escpos' end)`;
const naoServeAo = (doc: 'cupom' | 'producao') => {
  const nao = LINGUAGENS.filter((l) => !impressoraServeAoDocumento(doc, l));
  return nao.length ? sql`${linguaNoSql} in (${sql.join(nao.map((l) => sql`${l}`), sql`, `)})` : sql`false`;
};
const TRABALHO_QUE_NAO_SERVE = sql`(coalesce(j.conteudo, '') not like '@ETIQUETA%'
  and (case when j.via = 'producao' then ${naoServeAo('producao')} else ${naoServeAo('cupom')} end))`;
// O motivo, com o TEXTO da regra (`motivoDaImpressoraQueNaoServe`): o nome entra no lugar da marca.
const motivoNoSql = (doc: 'cupom' | 'producao') => {
  const um = (l: string) =>
    sql`(case when coalesce(e.nome, '') = '' then ${motivoDaImpressoraQueNaoServe(doc, null, l)}::text
              else replace(${motivoDaImpressoraQueNaoServe(doc, '\u0001', l)}::text, ${'\u0001'}::text, e.nome) end)`;
  return sql`(case when ${linguaNoSql} = 'epl' then ${um('epl')} else ${um('zpl')} end)`;
};
const MOTIVO_DO_QUE_NAO_SERVE = sql`(case when j.via = 'producao' then ${motivoNoSql('producao')} else ${motivoNoSql('cupom')} end)`;

// Status válidos, em ordem de avanço.
const JANELA_ACAO_MIN = 30; // atendente pode agir até 30min após "pronto"
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** A via da retirada "na entrega" pedida sem um PDV com impressora de cupom (o aceite, a rotina, um PC que não é PDV). */
export const AVISO_DA_RETIRADA_SEM_PDV =
  'A via da retirada sai na impressora do PDV que entrega ou cobra, e este PC não é um PDV com impressora de cupom: ' +
  'nada saiu. Escolha a "Impressora de cupom" do PDV em Configurações › Equipamentos.';

/** Os nomes entre aspas, ligados com "e": "A" · "A" e "B" · "A", "B" e "C" (o aviso do papel do caixa). */
function nomesEmTexto(nomes: string[]): string {
  const xs = nomes.map((n) => `"${String(n ?? '').trim() || 'sem nome'}"`);
  return xs.length <= 1 ? (xs[0] ?? '') : `${xs.slice(0, -1).join(', ')} e ${xs[xs.length - 1]}`;
}

/** Os avisos de uma resposta juntos (o de antes e o novo), sem perder nenhum; nenhum = null. */
function juntarAvisos(...avisos: (string | null | undefined)[]): string | null {
  const xs = avisos.map((a) => String(a ?? '').trim()).filter(Boolean);
  return xs.length ? xs.join(' ') : null;
}
/** Quantas opções do produto o simulador da Rota confere (KDS-R1-50); as de fora são contadas em `opcoesDeFora`. */
const LIMITE_DE_OPCOES_NO_SIMULADOR = 60;
// A fila do KDS mostra só os cartões abertos das últimas 12 horas (menos encomenda ainda por fazer): sem o corte, os
// cartões esquecidos se acumulavam do mais antigo para o mais novo e o pedido de agora ia parar no fim de 900 cartões
// (auditoria do KDS, 20/10/2026; o cartão também passou a fechar quando o pedido sai da loja — mig 330).
const JANELA_FILA_HORAS = 12;
// As tabelas dos servidores das lojas (`edge_status`, `edge_heartbeat`) já foram vistas neste banco: na nuvem elas existem
// sempre, e o KDS para de conferir a cada leitura da fila (`abertoPelaNuvemComServidor`).
let tabelasDosServidoresVistas = false;

// As linhas que abrem a via de produção com ONDE o cliente come: "VIAGEM" (texto aprovado pelo dono em 09/10/2026) e
// "MESA" para o "Comer aqui" do totem (pedido do dono de 21/12/2026: "o detalhe se é mesa ou viagem não está saindo na
// comanda… aumentar o tamanho com mais destaque" — a palavra é a dele). Até então só a viagem saía, e em letra dupla
// (na via padrão, nem centralizada pelo `@`): o pedido do totem é quase sempre "comer aqui" e a via saía sem nada. Agora
// as duas saem no MAIOR tamanho da impressora (4x), centralizadas e em negrito; sem os asteriscos para caber numa linha
// no papel de 58 mm (8 letras em 4x). Sem a escolha (balcão sem o botão, mesa, canal), não sai linha nenhuma.
export const MARCA_VIAGEM = '@CBD4 VIAGEM';
export const MARCA_MESA = '@CBD4 MESA';
export function marcaDoConsumo(consumo: unknown): string | null {
  if (consumo === 'viagem') return MARCA_VIAGEM;
  if (consumo === 'local') return MARCA_MESA;
  return null;
}

// Fila ANTIGA da estação de impressão (mig 326, decisão do dono 15/10/2026): acima disto o cupom
// espera a decisão no painel do PC em vez de sair sozinho.
export const MINUTOS_FILA_ANTIGA = 10;

/**
 * As duas primeiras linhas que dizem algo do cupom, sem a marcação de impressão (`@CB`, `@LR…|…`,
 * QR, código de barras, gaveta, linhas só de traço) — para o painel da estação mostrar QUAL pedido
 * está esperando decisão.
 */
export function resumoDoCupom(conteudo: unknown): string {
  const uteis: string[] = [];
  for (const bruta of String(conteudo ?? '').split(/\r?\n/)) {
    if (/^@(QR:|BARCODE:|ETIQUETA|GAVETA)/.test(bruta)) continue;
    const t = bruta
      .replace(/^@LR/, '')
      .replace(/^@((?:[CRBS]|D[2-4]?)+)(?: |\b)/, '')
      .replace(/\|/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    if (!t || /^[-=_*.\s]+$/.test(t)) continue;
    uteis.push(t);
    if (uteis.length === 2) break;
  }
  return uteis.join(' · ').slice(0, 90);
}

@Injectable()
export class ProducaoPedidoService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly auditoria: AuditoriaService,
    private readonly events: EventEmitter2,
    // "Cheguei" na retirada (mig 354): a etiqueta "Cliente chegou" no cartão. Opcional: os testes montam sem ela.
    @Optional() private readonly chegadaInj?: ChegadaService,
    // O módulo KDS ligado para a loja (plano + liga/desliga). Opcional: os testes montam sem ele.
    @Optional() private readonly moduloInj?: ModuloService,
    // A trava do pedido enquanto o cliente altera (mig 517). Opcional: os testes montam sem ela (o "Pronto" segue livre).
    @Optional() private readonly travas?: PedidoTravaService,
  ) {}

  // O "Quem leva?" do KDS de despacho (AE-8): quem despacha o pedido do canal é o `DeliveryService`, que depende deste serviço
  // (o contrário seria circular) — ele se apresenta ao subir (`despachante-do-kds.ts`).
  private despachante?: DespachanteDoKds;

  definirDespachante(d: DespachanteDoKds): void {
    this.despachante = d;
  }

  /**
   * A trava do pedido enquanto o cliente altera (mig 517, TR-2): o pedido de canal da venda `comandaId` (o cartão se liga
   * ao pedido pela venda) com a trava valendo → 409 `PEDIDO_EM_ALTERACAO`. Venda sem pedido de canal (balcão, mesa): nada.
   */
  // Dentro de uma transação (`tx`), o pedido do canal fica travado para leitura (`for share`) até o fim dela: o
  // `PedidoTravaService.travar` trava a MESMA linha para gravar, então a trava não nasce entre esta conferência e a
  // gravação de quem chamou ("Pronto" do KDS, "Despachar" do despacho — auditoria do KDS, rodada 2, KDS-R2-05).
  // `passo` (TR-9): quem está pagando no Pix segura só a saída. O "Despachar" do KDS de despacho é a saída do pedido de entrega; na
  // retirada, "Pronto: chamar a senha" ainda é o pronto. O pedido que já saiu (ou acabou) não espera mais ninguém.
  private async exigirPedidoSemTrava(
    tenantId: string,
    comandaId: string | null | undefined,
    tx?: any,
    passo: PassoDoPedido | 'despacho' = 'sair',
  ): Promise<void> {
    if (!this.travas || !comandaId) return;
    const exec = tx ?? this.db;
    const r: any = await exec.execute(sql`
      select id, tipo, status from pedido_externo where tenant_id = ${tenantId}::uuid and comanda_id = ${comandaId}::uuid
       order by criado_em desc, id limit 1
       ${tx ? sql`for share` : sql``}`);
    const pe = (Array.isArray(r) ? r : (r?.rows ?? []))[0];
    if (!pe || JA_SAIU.has(String(pe.status))) return;
    const doPasso: PassoDoPedido = passo === 'despacho' ? (pe.tipo === 'entrega' ? 'sair' : 'pronto') : passo;
    await this.travas.exigirSemTrava(tenantId, String(pe.id), exec, doPasso);
  }

  private chegadaLocal?: ChegadaService;
  private get chegada(): ChegadaService {
    return this.chegadaInj ?? (this.chegadaLocal ??= new ChegadaService(this.db));
  }

  private moduloLocal?: ModuloService;
  private get modulos(): ModuloService {
    return this.moduloInj ?? (this.moduloLocal ??= new ModuloService(this.db, this.auditoria));
  }

  // O módulo KDS está ligado para a loja? Desligado (pelo presidente ou fora do plano), nenhuma tela da loja abre a fila
  // (403) — então a venda não pode contar com KDS nenhum: nada de estações nem de adiar a via. Antes os itens marcados num
  // KDS não saíam em papel e a cozinha não recebia nada (auditoria do KDS, 11/11/2026, R2). Na dúvida (falha ao ler),
  // vale ligado — o comportamento de antes.
  // Dentro de uma TRANSAÇÃO (a da venda, a da alteração), a leitura vai por ela (V136, achado lateral do DES-R1-27): pelo banco
  // do serviço ela pedia OUTRA conexão ao pool, e com o pool tomado por vendas esperava uma que só outra venda devolveria. E
  // num SAVEPOINT: a falha desfaz só a leitura e a transação segue com o "vale ligado" — sem ele, ficaria abortada (25P02) e a
  // venda cairia. Quem decide mais de uma regra pelo módulo na mesma transação lê UMA vez e passa o resultado (`kdsLigado`).
  // E numa consulta só: o savepoint e o release são idas ao banco no caminho de TODA venda (na nuvem, ~115–200 ms cada). Com a
  // loja, a leitura é o `ativoNasLojas` — o plano, a linha da loja e a da rede numa consulta, a mesma precedência do `ativo`
  // (que faz 3) —, e a venda fica nas 3 idas de antes: savepoint + 1 + release. A venda sem loja decide pela rede, pelo `ativo`.
  private async kdsLigadoNaLoja(tenantId: string, unidadeId: string | null, db?: any): Promise<boolean> {
    try {
      if (!is(db, PgTransaction)) return await this.modulos.ativo(tenantId, unidadeId, 'kds');
      return await db.transaction(async (sp: any) =>
        unidadeId
          ? ((await this.modulos.ativoNasLojas(tenantId, [unidadeId], 'kds', sp)).get(unidadeId) ?? true)
          : this.modulos.ativo(tenantId, null, 'kds', sp),
      );
    } catch (e: any) {
      new Logger('KDS').warn(`módulo KDS da loja não lido (vale ligado): ${e?.message ?? e}`);
      return true;
    }
  }

  /**
   * A via de PRODUÇÃO espera o KDS (sai quando a cozinha avança o cartão, não na venda)? Só com a opção "adiar até o KDS" do
   * cupom ligada, fora do modo estações, com o módulo KDS ligado e com um KDS "armado" (`imprime_ao_avancar`) ativo na loja
   * (ou da rede) — senão sai na venda (não perde o ticket). UMA regra para a venda (`criarPedidos`), a via refeita
   * (`gravarViasMaterializadas`) e o simulador da Rota da cozinha, que dizia "sai em papel na hora da venda" com a impressão
   * adiada (auditoria do KDS, rodada 2, KDS-R1-30).
   * O KDS armado tem de aceitar o CANAL da venda (21/12/2026): a ficha da etapa só sai por um KDS do canal do cartão
   * (`fichasDaEtapa`), então a entrega numa loja com só o despacho do balcão armado não espera KDS nenhum — a via sai na venda
   * (ERR-436: quem adia e quem imprime depois decidem pelos mesmos dados).
   */
  private async producaoAdiadaAteOKds(
    db: any,
    tenantId: string,
    unidadeId: string | null,
    estacoes: boolean,
    adiar: boolean,
    origem: string | null,
    kdsLigado?: boolean,
  ): Promise<boolean> {
    if (estacoes || !adiar || !(kdsLigado ?? (await this.kdsLigadoNaLoja(tenantId, unidadeId, db)))) return false;
    const armados = await db
      .select({ id: equipamento.id })
      .from(equipamento)
      .where(
        and(
          eq(equipamento.tenantId, tenantId),
          eq(equipamento.tipo, 'kds'),
          eq(equipamento.ativo, true),
          eq(equipamento.imprimeAoAvancar, true),
          unidadeId ? or(eq(equipamento.unidadeId, unidadeId), isNull(equipamento.unidadeId))! : sql`true`,
          equipamentoRecebeAOrigem(origem),
        ),
      )
      .limit(1);
    return armados.length > 0;
  }

  /**
   * A VIA COMPLETA da RETIRADA de canal espera o KDS? (pedido do dono, 24/12/2026: "pedidos de retirada … entram no kds montagem
   * balcão e só vão imprimir depois de pronto e apertado no kds despacho".) Só com a via da retirada "na entrega" (Impressoras ›
   * Onde cada documento sai), fora do modo estações, com o módulo KDS ligado e um KDS do balcão que imprime ao avançar NUMA
   * impressora ligada da loja — é ele que imprime a ficha do pedido (`fichasDaEtapa`). Sem esse KDS, a via sai na chegada, como
   * sempre: o pacote nunca fica sem papel. A retirada de canal é a venda do balcão com o modelo de produção do delivery
   * (`perfilDeProducao` — o aceite manda a retirada à produção do BALCÃO). As vias direcionadas (o produto com impressora própria)
   * não mudam. UMA regra para a venda (`criarPedidos`), a venda refeita no servidor da loja (`gravarViasMaterializadas`) e a via
   * do pedido alterado (`viasDaAlteracao`): quem adia e quem imprime depois decidem pelos mesmos dados (ERR-436).
   */
  private async completaDaRetiradaEsperaOKds(
    db: any,
    tenantId: string,
    unidadeId: string | null,
    ctx: { origem?: string | null; plataforma?: string | null },
    estacoes: boolean,
    kdsLigado?: boolean,
  ): Promise<boolean> {
    // A venda do PDV, a mesa, o totem e a entrega nem leem a regra.
    if (ctx.origem !== 'balcao' || perfilDeProducao(ctx.origem, ctx.plataforma) !== 'producao_delivery') return false;
    if (estacoes || !viaDaRetiradaNaEntrega(await regrasDaLoja(db, tenantId, unidadeId))) return false;
    if (!(kdsLigado ?? (await this.kdsLigadoNaLoja(tenantId, unidadeId, db)))) return false;
    const comPapel = await db
      .select({ id: equipamento.id })
      .from(equipamento)
      .where(
        and(
          eq(equipamento.tenantId, tenantId),
          eq(equipamento.tipo, 'kds'),
          eq(equipamento.ativo, true),
          eq(equipamento.imprimeAoAvancar, true),
          unidadeId ? or(eq(equipamento.unidadeId, unidadeId), isNull(equipamento.unidadeId))! : sql`true`,
          equipamentoRecebeAOrigem(ctx.origem),
          sql`exists (select 1 from equipamento i
                       where i.tenant_id = ${equipamento.tenantId} and i.id = ${equipamento.impressoraDestinoId}
                         and i.tipo = 'impressora' and i.ativo
                         ${unidadeId ? sql`and (i.unidade_id is null or i.unidade_id = ${unidadeId})` : sql``})`,
        ),
      )
      .limit(1);
    return comPapel.length > 0;
  }

  /** A chegada do cliente da retirada em cada cartão (pela comanda). Informação a mais — nunca derruba a fila. */
  private async comChegada<T extends { comandaId?: string | null }>(
    tenantId: string,
    unidadeId: string | null,
    pedidos: T[],
  ): Promise<(T & { chegada: any })[]> {
    const mapa = await this.chegada
      .porComanda(tenantId, unidadeId, pedidos.map((p) => p.comandaId as string).filter(Boolean))
      .catch(() => new Map());
    return pedidos.map((p) => ({ ...p, chegada: (p.comandaId && mapa.get(p.comandaId)) || null }));
  }

  // ===== Roteamento =====
  // Resolve os destinos de um produto NA LOJA DA VENDA: (1) destinos próprios; (2) padrão do
  // setor; (3) legado (setor sem device); (4) genérico (sem setor).
  // `unidadeId` = loja da venda (só equipamentos dela ou sem loja). `setorLocal` = o setor do
  // produto já traduzido para a loja (ver `setorNaLoja`) — undefined = usa o do produto.
  // `daVenda` = o que esta venda já leu (DES-R1-27, auditoria de desempenho, rodada 2): os destinos próprios de TODOS os
  // produtos dela, numa consulta só (`destinosDosProdutos`), e o padrão de cada setor e as impressoras da loja, lidos na 1ª
  // vez que um item precisou. Antes eram até duas consultas por item (24 produtos = 25 idas ao banco). A regra é a mesma.
  private async resolverDestinos(
    tx: any,
    tenantId: string,
    p: any,
    unidadeId: string | null,
    setorLocal: string | null | undefined,
    daVenda: DestinosDaVenda,
  ): Promise<Destino[]> {
    const setorProd = setorLocal !== undefined ? setorLocal : p?.setorProducaoId;
    // (1) destinos explícitos do produto — o item de canal sem cadastro (sem id) não tem destino próprio
    const proprios = !p?.id ? [] : (daVenda.proprios.get(String(p.id)) ?? []);
    if (proprios.length) return proprios;

    // (2) padrão do setor do produto (o setor desta loja)
    if (setorProd) {
      let doSetor = daVenda.doSetor.get(setorProd);
      if (!doSetor) {
        doSetor = (
          await tx
            .select({
              equipamentoId: equipamento.id,
              tipo: equipamento.tipo,
              setorId: equipamento.setorId,
            })
            .from(setorDestinoProducao)
            .innerJoin(
              equipamento,
              eq(equipamento.id, setorDestinoProducao.equipamentoId),
            )
            .where(
              and(
                eq(setorDestinoProducao.tenantId, tenantId),
                eq(setorDestinoProducao.setorId, setorProd),
                eq(equipamento.tenantId, tenantId), // o equipamento DESTA empresa (ver `destinosDosProdutos`)
                eq(equipamento.ativo, true),
                lojaOuRede(unidadeId),
                equipamentoRecebeAOrigem(daVenda.origem),
              ),
            )
        ).map(this.normalizaDestino) as Destino[];
        daVenda.doSetor.set(setorProd, doSetor);
      }
      if (doSetor.length) return doSetor;
      // (3) legado: setor sem device → pedido de KDS filtrável por setor
      return [{ equipamentoId: null, tipo: 'kds', setorId: setorProd }];
    }
    // (3b) impressora ÚNICA da loja vira destino automático: se a loja só tem uma
    // impressora ativa e nada foi definido, não faz sentido exigir configuração.
    // Conta as DA LOJA (antes contava as da empresa: a loja sem impressora herdava a da outra).
    daVenda.impressoras ??= (
      await tx
        .select({
          equipamentoId: equipamento.id,
          tipo: equipamento.tipo,
          setorId: equipamento.setorId,
        })
        .from(equipamento)
        .where(
          and(
            eq(equipamento.tenantId, tenantId),
            eq(equipamento.tipo, 'impressora'),
            eq(equipamento.ativo, true),
            lojaOuRede(unidadeId),
          ),
        )
    ).map(this.normalizaDestino) as Destino[];
    if (daVenda.impressoras.length === 1) return daVenda.impressoras;
    // (4) genérico
    return [{ equipamentoId: null, tipo: 'kds', setorId: null }];
  }

  // Os destinos PRÓPRIOS de todos os produtos de uma venda numa consulta só (DES-R1-27): por produto, a MESMA régua da leitura
  // por produto de antes — equipamento ativo, da loja ou da rede (`lojaOuRede`) — e a MESMA ordem: a física da tabela de
  // destinos (`ctid`), a que a leitura por produto devolvia (sem `order by`, pelo índice do produto). Não dá para ordenar por
  // `created_at, id`: a lista marcada entra numa gravação só (`setDestinosProduto`), o `created_at` empata e o id é sorteado. A
  // ordem pesa: o 1º KDS do item é o 1º cartão da venda em estações, e a via "completa" lista os outros destinos nela. Roda no
  // `tx` de quem chama (V136).
  // A empresa vale no DESTINO e no EQUIPAMENTO (regra multi-tenant): antes só a linha do destino era conferida, e um destino
  // desta empresa apontando para a impressora "da rede" de OUTRA empresa (dado antigo — o cadastro recusa desde o
  // `conferirDestinosDeProducao`) mandava a via para lá. Agora ele sai da rota como um equipamento desligado e o item cai na
  // reserva. A mesma régua no padrão do setor e nos destinos das opções.
  // O CANAL do KDS também (21/12/2026): o KDS que só atende o balcão não é destino da entrega, e o contrário — sai da rota
  // como um equipamento desligado (`equipamentoRecebeAOrigem`), nas quatro leituras de destino.
  private async destinosDosProdutos(
    tx: any,
    tenantId: string,
    produtoIds: unknown[],
    unidadeId: string | null,
    origem: string | null,
  ): Promise<Map<string, Destino[]>> {
    const porProduto = new Map<string, Destino[]>();
    const ids = [...new Set(produtoIds.filter(Boolean).map(String))];
    if (!ids.length) return porProduto;
    const linhas: { produtoId: string; equipamentoId: string; tipo: string; setorId: string | null }[] = await tx
      .select({
        produtoId: produtoDestinoProducao.produtoId,
        equipamentoId: equipamento.id,
        tipo: equipamento.tipo,
        setorId: equipamento.setorId,
      })
      .from(produtoDestinoProducao)
      .innerJoin(equipamento, eq(equipamento.id, produtoDestinoProducao.equipamentoId))
      .where(
        and(
          eq(produtoDestinoProducao.tenantId, tenantId),
          inArray(produtoDestinoProducao.produtoId, ids),
          eq(equipamento.tenantId, tenantId),
          eq(equipamento.ativo, true),
          lojaOuRede(unidadeId),
          equipamentoRecebeAOrigem(origem),
        ),
      )
      .orderBy(sql`${produtoDestinoProducao}.ctid`);
    for (const l of linhas) {
      const lista = porProduto.get(l.produtoId) ?? [];
      lista.push(this.normalizaDestino(l));
      porProduto.set(l.produtoId, lista);
    }
    return porProduto;
  }

  // Destinos PRÓPRIOS das opções/complementos escolhidos num item (mig 127). A
  // partir dos `opcaoIds` resolve DOIS níveis, de forma ADITIVA e deduplicada:
  //   (1) destino da OPÇÃO (opcao_destino_producao.opcaoId = complemento_opcao.id);
  //   (2) destino da ETAPA/complemento reutilizável — opção → grupo →
  //       origem_complemento_id → complemento_destino_producao.complementoId.
  // Vazio = o item herda o roteamento do produto (comportamento atual). NÃO remove
  // o destino do produto: os destinos daqui SOMAM (a cozinha do produto continua,
  // e a impressora específica da opção/etapa também recebe). Roda na tx da venda.
  // EM LOTE (achado lateral do DES-R1-27, auditoria de desempenho, rodada 2): a venda lê as linhas das opções de TODOS os itens
  // em duas consultas (`destinosDasOpcoesDaVenda`, no `tx` de quem chama — V136) e monta a lista de cada item em memória
  // (`destinosDasOpcoesDoItem`); eram duas consultas por item com opção. A ordem é a da leitura por item, que não tinha
  // `order by`: as linhas de uma opção na ordem física da tabela de destinos — a de todo plano medido (pelo índice da opção, por
  // bitmap ou varrendo), como no `destinosDosProdutos` — e as opções de um item na ordem física delas, a da leitura por item com
  // volume (bitmap pela chave); no banco pequeno ela andava pelo índice do sync (`updated_at`, `id`), que dá a mesma ordem
  // enquanto as opções não são editadas depois de criadas.
  private async destinosDasOpcoesDaVenda(
    tx: any,
    tenantId: string,
    opcaoIds: unknown[],
    unidadeId: string | null,
    origem: string | null,
  ): Promise<DestinosDasOpcoes> {
    const lidos: DestinosDasOpcoes = { daOpcao: [], daEtapa: [] };
    const ids = [...new Set(opcaoIds.filter(Boolean).map(String))];
    if (!ids.length) return lidos;
    const linha = (l: { opcao: string; equipamentoId: string; tipo: string; setorId: string | null }) => ({
      opcao: chaveDoUuid(l.opcao),
      destino: this.normalizaDestino(l),
    });
    // (1) destino da OPÇÃO escolhida. Atenção: opcao_destino_producao.opcao_id
    // referencia a OPÇÃO REUTILIZÁVEL do catálogo (`opcao.id`), não a
    // complemento_opcao materializada — ligam por complemento_opcao.origem_opcao_id.
    lidos.daOpcao = (
      await tx
        .select({ opcao: complementoOpcao.id, equipamentoId: equipamento.id, tipo: equipamento.tipo, setorId: equipamento.setorId })
        .from(complementoOpcao)
        .innerJoin(opcaoDestinoProducao, eq(opcaoDestinoProducao.opcaoId, complementoOpcao.origemOpcaoId))
        .innerJoin(equipamento, eq(equipamento.id, opcaoDestinoProducao.equipamentoId))
        .where(
          and(
            eq(complementoOpcao.tenantId, tenantId),
            inArray(complementoOpcao.id, ids),
            eq(equipamento.tenantId, tenantId), // o equipamento DESTA empresa (ver `destinosDosProdutos`)
            eq(equipamento.ativo, true),
            lojaOuRede(unidadeId),
            equipamentoRecebeAOrigem(origem),
          ),
        )
        .orderBy(sql`${complementoOpcao}.ctid`, sql`${opcaoDestinoProducao}.ctid`)
    ).map(linha);
    // (2) destino da ETAPA/complemento reutilizável (via grupo → origem_complemento_id)
    lidos.daEtapa = (
      await tx
        .select({ opcao: complementoOpcao.id, equipamentoId: equipamento.id, tipo: equipamento.tipo, setorId: equipamento.setorId })
        .from(complementoOpcao)
        .innerJoin(complementoGrupo, eq(complementoGrupo.id, complementoOpcao.grupoId))
        .innerJoin(
          complementoDestinoProducao,
          eq(complementoDestinoProducao.complementoId, complementoGrupo.origemComplementoId),
        )
        .innerJoin(equipamento, eq(equipamento.id, complementoDestinoProducao.equipamentoId))
        .where(
          and(
            eq(complementoOpcao.tenantId, tenantId),
            inArray(complementoOpcao.id, ids),
            eq(equipamento.tenantId, tenantId), // o equipamento DESTA empresa (ver `destinosDosProdutos`)
            eq(equipamento.ativo, true),
            lojaOuRede(unidadeId),
            equipamentoRecebeAOrigem(origem),
          ),
        )
        .orderBy(sql`${complementoOpcao}.ctid`, sql`${complementoDestinoProducao}.ctid`)
    ).map(linha);
    return lidos;
  }

  // A lista de UM item, do que a venda leu: primeiro os destinos da OPÇÃO, depois os da ETAPA, sem repetir equipamento e tipo —
  // a mesma regra da leitura por item de antes.
  private destinosDasOpcoesDoItem(lidos: DestinosDasOpcoes, opcaoIds: string[] | undefined): Destino[] {
    const ids = new Set((opcaoIds ?? []).filter(Boolean).map(chaveDoUuid));
    const out: Destino[] = [];
    if (!ids.size) return out;
    const seen = new Set<string>();
    for (const l of [...lidos.daOpcao, ...lidos.daEtapa]) {
      if (!ids.has(l.opcao)) continue;
      const d = l.destino;
      const k = `${d.equipamentoId}|${d.tipo}`;
      if (d.equipamentoId && !seen.has(k)) {
        seen.add(k);
        out.push(d);
      }
    }
    return out;
  }

  // Os destinos das opções de UMA lista (o simulador da Rota pergunta opção por opção): a leitura da venda só com ela.
  private async destinosPorOpcoes(
    tx: any,
    tenantId: string,
    opcaoIds: string[] | undefined,
    unidadeId: string | null = null,
    origem: string | null = null,
  ): Promise<Destino[]> {
    return this.destinosDasOpcoesDoItem(await this.destinosDasOpcoesDaVenda(tx, tenantId, opcaoIds ?? [], unidadeId, origem), opcaoIds);
  }

  // O SETOR do produto traduzido para a loja da venda.
  // Setor é POR LOJA (setor.unidade_id), mas o catálogo é da REDE e o produto aponta um setor
  // só — o de uma das lojas. Numa empresa com 2 lojas, a "Cozinha" da Pizza é a Cozinha da loja
  // A; vendida na loja B, o roteamento procurava impressoras da Cozinha da A.
  // Regra: setor da própria loja (ou sem loja) → ele mesmo; setor de OUTRA loja → o setor desta
  // loja com o MESMO NOME (sem diferenciar maiúsculas/espaços); sem equivalente → null (o item
  // é tratado como "sem setor" e cai na impressora padrão da loja, em vez de não sair).
  // `cache` evita repetir a consulta para cada item da mesma venda.
  private async setorNaLoja(
    tx: any,
    tenantId: string,
    setorId: string | null | undefined,
    unidadeId: string | null,
    cache: Map<string, string | null>,
  ): Promise<string | null> {
    if (!setorId) return null;
    if (!unidadeId) return setorId;
    if (cache.has(setorId)) return cache.get(setorId)!;
    const r: any = await tx.execute(sql`
      select coalesce(
        (select s.id from setor s where s.id = ${setorId} and s.tenant_id = ${tenantId}
            and (s.unidade_id = ${unidadeId} or s.unidade_id is null)),
        (select eq.id from setor s
           join setor eq on eq.tenant_id = s.tenant_id and eq.unidade_id = ${unidadeId}
                        and lower(btrim(eq.nome)) = lower(btrim(s.nome))
          where s.id = ${setorId} and s.tenant_id = ${tenantId}
          order by eq.id limit 1)
      ) as id`);
    const id = ((r.rows ?? r)[0]?.id as string | null) ?? null;
    cache.set(setorId, id);
    return id;
  }

  // COZINHA EM ESTAÇÕES (entrega 1, decisão do dono em 21/10/2026): a loja passa a ter um cartão por KDS quando algum
  // KDS ativo dela (ou da rede) tem produtos ou setores escolhidos — no "Configurar este KDS" ou no Direcionamento. Sem
  // isso, tudo segue como antes: um cartão por venda, sem destino, e as vias de sempre.
  // POR CANAL (pedido do dono, 21/12/2026): conta só o KDS que recebe a venda daquele canal. A loja marca primeiro os KDS do
  // balcão e a entrega continua no modo comum — antes o 1º produto marcado num KDS do balcão tirava a entrega da Montagem do
  // delivery (que ainda não tinha marcado nada) e a mandava ao papel. Uma consulta responde os dois canais.
  private async estacoesPorCanal(
    db: any,
    tenantId: string,
    unidadeId: string | null,
    kdsLigado?: boolean,
  ): Promise<Record<CanalDaCozinha, boolean>> {
    if (!(kdsLigado ?? (await this.kdsLigadoNaLoja(tenantId, unidadeId, db)))) return { balcao: false, delivery: false };
    const r: any = await db.execute(sql`
      select coalesce(bool_or(k.canal is distinct from 'delivery'), false) as balcao,
             coalesce(bool_or(k.canal is distinct from 'balcao'), false) as delivery
        from (select ${sqlCanalDoKds(sql`e.id`, sql`e.tenant_id`)} as canal
                from equipamento e
               where e.tenant_id = ${tenantId} and e.tipo = 'kds' and e.ativo
                 ${unidadeId ? sql`and (e.unidade_id = ${unidadeId} or e.unidade_id is null)` : sql``}
                 and (exists (select 1 from produto_destino_producao d where d.tenant_id = e.tenant_id and d.equipamento_id = e.id)
                      or exists (select 1 from setor_destino_producao d where d.tenant_id = e.tenant_id and d.equipamento_id = e.id))) k`);
    const l = (r.rows ?? r)[0];
    return { balcao: l?.balcao === true, delivery: l?.delivery === true };
  }

  /** A venda desta origem vai em estações (um cartão por KDS)? */
  private async modoEstacoes(
    db: any,
    tenantId: string,
    unidadeId: string | null,
    origem: string | null,
    kdsLigado?: boolean,
  ): Promise<boolean> {
    return (await this.estacoesPorCanal(db, tenantId, unidadeId, kdsLigado))[canalDaOrigem(origem)];
  }

  // Roteamento das VIAS DE PRODUÇÃO de uma venda — UMA implementação para a venda local
  // (`criarPedidos`) e para a venda da nuvem materializada no servidor local
  // (`materializarProducaoLocal`); antes eram duas cópias "a manter em sincronia".
  // Para cada item, os destinos SOMAM (dedup por impressora):
  //  (a) destinos do produto/setor (resolverDestinos) — só equipamentos da loja;
  //  (a2) destinos das opções/complementos escolhidos — só da loja;
  //  (b) impressoras de produção da loja que atendem o setor (setores_atendidos);
  //  (c) item sem setor (ou sem setor equivalente nesta loja) e sem destino → padrão da loja.
  // Item com setor DESTA loja que só vai para KDS continua sem via (decisão da loja).
  // Em ESTAÇÕES (`estacoes`): o item vai ao cartão de cada KDS que o marcou (produto, setor ou opção) e só sai em papel
  // numa impressora escolhida para ele — o KDS substitui o papel; o item que nenhum KDS marcou sai como sempre e, sem
  // impressora nenhuma, na PADRÃO da loja (a reserva da cozinha), mesmo com setor. `kds` = KDS → itens do cartão dele.
  // `origem` = a da venda (21/12/2026): o KDS de outro canal não é destino — o balcão, o totem e a retirada vão só aos KDS do
  // balcão, a entrega só aos do delivery; o item que ficou sem KDS do canal segue a mesma reserva (setor, papel, padrão).
  private async rotearProducao(
    db: any,
    tenantId: string,
    unidadeId: string | null,
    daProducao: ItemProducao[],
    estacoes: boolean,
    origem: string | null,
    kdsLigado?: boolean, // o módulo KDS que quem chama já leu na transação dele; sem ele, lido aqui se um item precisar
  ): Promise<{
    impressoras: Map<string, Set<ItemProducao>>;
    padraoId: string | null;
    kds: Map<string, ItemProducao[]>;
    opcoes: DestinosDasOpcoes;
  }> {
    // Impressoras de PRODUÇÃO ativas da loja — para `setores_atendidos` e a PADRÃO (fallback).
    const printers: any[] = await db
      .select({
        id: equipamento.id,
        setoresAtendidos: equipamento.setoresAtendidos,
        padrao: equipamento.padrao,
      })
      .from(equipamento)
      .where(
        and(
          eq(equipamento.tenantId, tenantId),
          eq(equipamento.tipo, 'impressora'),
          eq(equipamento.ativo, true),
          eq(equipamento.fazProducao, true), // mig 167 (antes: papel null|'producao')
          // Da loja OU sem loja ("da rede"). Era `unidade_id = loja` ESTRITO: a impressora
          // cadastrada sem loja — comum em empresa de uma loja, e o que o cupom já aceitava —
          // nunca recebia a via da cozinha. Reproduzido (set/2026): venda da Matriz saía só com
          // o cupom, embora a impressora fosse a padrão e atendesse o setor do produto.
          lojaOuRede(unidadeId),
        ),
      )
      // Com duas padrão (uma da loja e uma da rede), a DA LOJA vence.
      .orderBy(sql`${equipamento.unidadeId} is null`);
    const padraoId: string | null = printers.find((p) => p.padrao)?.id ?? null;
    // A via de produção só em impressora de produção (pedido do dono, 24/12/2026): o destino explícito que aponta a impressora
    // do caixa (sem "Faz produção") não recebe — o item segue para as do setor e para a padrão. A loja sem nenhuma de produção
    // continua como sempre (`impressoraRecebeProducao`).
    const deProducao = new Set<string>(printers.map((p) => p.id));
    const recebeProducao = (id: string) => impressoraRecebeProducao(deProducao.has(id), deProducao.size > 0);
    const impressoras = new Map<string, Set<ItemProducao>>();
    const addImp = (eqId: string, it: ItemProducao) => {
      const s = impressoras.get(eqId) ?? new Set<ItemProducao>();
      s.add(it);
      impressoras.set(eqId, s);
    };
    const kds = new Map<string, ItemProducao[]>();
    const setores = new Map<string, string | null>();
    let semKds: boolean | undefined;
    const kdsDesligado = async () => (semKds ??= !(kdsLigado ?? (await this.kdsLigadoNaLoja(tenantId, unidadeId, db))));
    // Os destinos próprios de todos os produtos da venda numa consulta só, antes dos itens (DES-R1-27).
    const daVenda: DestinosDaVenda = {
      origem,
      proprios: await this.destinosDosProdutos(db, tenantId, daProducao.map((it) => it.produto?.id), unidadeId, origem),
      doSetor: new Map(),
    };
    // E os destinos das opções escolhidas em todos os itens, em duas (achado lateral do DES-R1-27) — as etiquetas usam o mesmo.
    const opcoes = await this.destinosDasOpcoesDaVenda(db, tenantId, daProducao.flatMap((it) => it.opcaoIds ?? []), unidadeId, origem);
    for (const it of daProducao) {
      let roteado = false;
      const setor = await this.setorNaLoja(db, tenantId, it.produto?.setorProducaoId, unidadeId, setores);
      const destinos = [
        // (a) destinos explícitos do produto/setor → equipamento
        ...(await this.resolverDestinos(db, tenantId, it.produto, unidadeId, setor, daVenda)),
        // (a2) destinos próprios das OPÇÕES/COMPLEMENTOS escolhidos (mig 127/Fase 1): SOMAM ao
        // destino do produto — um adicional direcionado (ex.: bebida → bar) também recebe a via.
        ...this.destinosDasOpcoesDoItem(opcoes, it.opcaoIds),
      ];
      for (const d of destinos) {
        if (d.tipo === 'impressora' && d.equipamentoId) {
          if (!recebeProducao(d.equipamentoId)) {
            logImpressao.warn(`via de produção: o destino ${d.equipamentoId} não faz produção (é de caixa) — o item segue para o setor e a padrão`);
            continue;
          }
          addImp(d.equipamentoId, it);
          roteado = true;
        }
      }
      if (estacoes) {
        const telas = [...new Set(destinos.filter((d) => d.tipo === 'kds' && d.equipamentoId).map((d) => d.equipamentoId as string))];
        for (const id of telas) kds.set(id, [...(kds.get(id) ?? []), it]);
        if (telas.length) continue; // o KDS substitui o papel: sem setores_atendidos nem a padrão
      }
      // (b) impressoras que atendem o setor do produto (setores_atendidos)
      if (setor) {
        for (const pr of printers) {
          const sa = Array.isArray(pr.setoresAtendidos) ? pr.setoresAtendidos : [];
          if (sa.includes(setor)) {
            addImp(pr.id, it);
            roteado = true;
          }
        }
      }
      // (c) fallback: sem impressora → PADRÃO. Sem estações: só o item sem setor (ou sem equivalente nesta loja); em
      // estações, todo item que nenhum KDS marcou (a reserva da cozinha). O item com setor que só ia para o KDS fica sem
      // papel por decisão da loja — MAS só com o KDS ligado: com o módulo KDS desligado nenhuma tela mostra, e ele cai na
      // padrão (auditoria do KDS, 11/11/2026, R2). O módulo só é lido quando um item chega aqui.
      if (!roteado && padraoId && (estacoes || !setor || (await kdsDesligado()))) addImp(padraoId, it);
    }
    return { impressoras, padraoId, kds, opcoes };
  }

  // As ETIQUETAS de produto personalizado da venda (Fase 5): o item com opção de uma etapa marcada "gera etiqueta"
  // (imprime_etiqueta) ganha uma etiqueta extra (senha/nº + item + complemento/obs) para colar no produto, na impressora da
  // etapa/opção (mig 127/Fase 1); sem destino próprio, nas impressoras de produção do item; por último, na padrão. UMA
  // implementação para a venda (`criarPedidos`) e para o servidor da loja (`gravarViasMaterializadas`). As opções que geram
  // etiqueta de TODOS os itens numa consulta só, e os destinos delas do que o roteamento já leu (`rota.opcoes`) — eram uma
  // consulta por item com opção e mais duas por item com etiqueta (achado lateral do DES-R1-27). Os itens na ordem da venda.
  private async etiquetasDaVenda(
    db: any,
    tenantId: string,
    daProducao: ItemProducao[],
    rota: { impressoras: Map<string, Set<ItemProducao>>; padraoId: string | null; opcoes: DestinosDasOpcoes },
  ): Promise<{ it: ItemProducao; alvos: string[] }[]> {
    const ids = [...new Set(daProducao.flatMap((it) => it.opcaoIds ?? []).filter(Boolean))];
    if (!ids.length) return [];
    const geram = new Set(
      (
        await db
          .select({ id: complementoOpcao.id })
          .from(complementoOpcao)
          .innerJoin(complementoGrupo, eq(complementoGrupo.id, complementoOpcao.grupoId))
          .innerJoin(complemento, eq(complemento.id, complementoGrupo.origemComplementoId))
          .where(
            and(
              eq(complementoOpcao.tenantId, tenantId),
              inArray(complementoOpcao.id, ids),
              eq(complemento.imprimeEtiqueta, true),
            ),
          )
      ).map((f: { id: string }) => chaveDoUuid(f.id)),
    );
    const out: { it: ItemProducao; alvos: string[] }[] = [];
    for (const it of daProducao) {
      const marcadas = (it.opcaoIds ?? []).filter((id) => id && geram.has(chaveDoUuid(id)));
      if (!marcadas.length) continue;
      let alvos = this.destinosDasOpcoesDoItem(rota.opcoes, marcadas)
        .filter((d) => d.tipo === 'impressora' && d.equipamentoId)
        .map((d) => d.equipamentoId as string);
      if (!alvos.length) alvos = [...rota.impressoras.entries()].filter(([, s]) => s.has(it)).map(([eqId]) => eqId);
      if (!alvos.length && rota.padraoId) alvos = [rota.padraoId];
      if (alvos.length) out.push({ it, alvos: [...new Set(alvos)] });
    }
    return out;
  }

  // As VIAS DE PRODUÇÃO da venda, uma por impressora, na FORMA de cada uma (mig 335, Cozinha em estações, entrega 3) —
  // UMA implementação para a venda local (`criarPedidos`) e para a venda da nuvem no servidor da loja
  // (`materializarProducaoLocal`). 'itens' = só os itens dela (como sempre); 'completo' = também os itens da venda que
  // saem em outro lugar, com o destino de cada um (os KDS e as outras impressoras para onde ele vai, pelo roteamento).
  // No lançamento da mesa/comanda, a "venda" é o que foi lançado agora (o resto já saiu antes).
  private async viasDeProducao(
    db: any,
    tenantId: string,
    daProducao: ItemProducao[],
    rota: { impressoras: Map<string, Set<ItemProducao>>; kds: Map<string, ItemProducao[]> },
    ctx: any,
    numero: number | null,
    pp: { perfil: any; cabecalho?: string; rodape?: string } | null,
  ): Promise<{ equipamentoId: string; conteudo: string }[]> {
    const ids = [...new Set([...rota.impressoras.keys(), ...rota.kds.keys()])];
    const equips: { id: string; nome: string; forma: string }[] = ids.length
      ? await db
          .select({ id: equipamento.id, nome: equipamento.nome, forma: equipamento.formaProducao })
          .from(equipamento)
          .where(and(eq(equipamento.tenantId, tenantId), inArray(equipamento.id, ids)))
      : [];
    const nome = new Map(equips.map((e) => [e.id, e.nome]));
    const forma = new Map(equips.map((e) => [e.id, e.forma]));
    // Para onde vai cada item: os KDS (estações) e as impressoras, na ordem do roteamento.
    const destinos = new Map<ItemProducao, string[]>();
    const marcar = (id: string, it: ItemProducao) => destinos.set(it, [...(destinos.get(it) ?? []), id]);
    for (const [id, its] of rota.kds) for (const it of its) marcar(id, it);
    for (const [id, its] of rota.impressoras) for (const it of its) marcar(id, it);
    const vias: { equipamentoId: string; conteudo: string }[] = [];
    for (const [equipamentoId, its] of rota.impressoras) {
      const outros: OutroItemDaVia[] =
        forma.get(equipamentoId) === 'completo'
          ? daProducao
              .filter((it) => !its.has(it))
              .map((it) => ({
                quantidade: it.quantidade,
                descricao: it.descricao,
                destino: [
                  ...new Set(
                    (destinos.get(it) ?? [])
                      .filter((id) => id !== equipamentoId)
                      .map((id) => nome.get(id))
                      .filter((n): n is string => !!n),
                  ),
                ].join(', '),
              }))
          : [];
      vias.push({ equipamentoId, conteudo: this.renderTicket(ctx, Array.from(its), numero, pp, outros) });
    }
    return vias;
  }

  // VIA COMPLETA da venda (pedido do dono, 23/10/2026: "a via de produção é uma só e completa com o pedido"): o pedido
  // inteiro numa via — os itens da produção, com adicionais e itens do combo em destaque, e, em letra pequena, o resto da
  // venda — nas impressoras marcadas no modelo de produção (Configurações › Impressoras e cupons › Perfis de cupom). É a
  // via que vai colada na embalagem: o cabeçalho (senha, nº do pedido no canal, nome) liga o pacote ao pedido. Sai na
  // hora, como a via do caixa — o "adiar até o KDS" vale para as vias direcionadas. Sem impressora marcada (ou só as que
  // saíram de uso), não sai, como antes. Quem chama grava e tira estas impressoras das vias direcionadas.
  private async viasCompletas(
    db: any,
    tenantId: string,
    unidadeId: string | null,
    daProducao: ItemProducao[],
    resto: ItemForaDaProducao[],
    ctx: any,
    numero: number | null,
    pp: { perfil: any; cabecalho?: string; rodape?: string } | null,
  ): Promise<{ equipamentoId: string; conteudo: string }[]> {
    const marcadas = [...new Set<string>((pp?.perfil?.impressoras ?? []).filter((id: unknown) => typeof id === 'string' && UUID_RE.test(id)))];
    if (!pp || !marcadas.length) return [];
    // Em uso e desta loja (ou da rede): a marcada que saiu de uso, ou é de outra loja, fica de fora.
    const emUso: { id: string }[] = await db
      .select({ id: equipamento.id })
      .from(equipamento)
      .where(
        and(
          eq(equipamento.tenantId, tenantId),
          eq(equipamento.tipo, 'impressora'),
          eq(equipamento.ativo, true),
          inArray(equipamento.id, marcadas),
          lojaOuRede(unidadeId),
        ),
      );
    // E de produção (pedido do dono, 24/12/2026): a impressora do caixa marcada no modelo de produção não recebe a via.
    const recebe = await this.quemRecebeProducao(db, tenantId, unidadeId);
    const ids = marcadas.filter((id) => emUso.some((e) => e.id === id) && recebe(id));
    for (const id of marcadas)
      if (emUso.some((e) => e.id === id) && !recebe(id))
        logImpressao.warn(`via completa: a impressora ${id} marcada no modelo de produção não faz produção (é de caixa) — fica de fora`);
    if (!ids.length) return [];
    const outros: OutroItemDaVia[] = resto.map((o) => ({ quantidade: Number(o.quantidade), descricao: o.descricao, destino: '' }));
    const conteudo = this.renderTicket(ctx, daProducao, numero, pp, outros);
    return ids.map((equipamentoId) => ({ equipamentoId, conteudo }));
  }

  // Itens de COMBO na via (pedido do dono, 23/10/2026: "produtos e subprodutos quando combos"): uma consulta para todos
  // os combos da venda; cada item de combo ganha as linhas dos componentes, já multiplicadas pela quantidade do item
  // ("2x Combo" → "2x Batata frita"). Só o papel: o cartão do KDS não muda.
  private async marcarCombos(db: any, tenantId: string, itens: ItemProducao[]): Promise<void> {
    const ids = [...new Set(itens.filter((it) => it.produto?.tipo === 'combo' && it.produto?.id).map((it) => String(it.produto.id)))];
    if (!ids.length) return;
    const comps: { combo: string; nome: string; q: string | number }[] = await db
      .select({ combo: produtoComboItem.comboProdutoId, nome: produto.nome, q: produtoComboItem.quantidade })
      .from(produtoComboItem)
      .innerJoin(produto, eq(produto.id, produtoComboItem.componenteProdutoId))
      .where(
        and(
          eq(produtoComboItem.tenantId, tenantId),
          inArray(produtoComboItem.comboProdutoId, ids),
          isNull(produtoComboItem.deletedAt), // componente retirado do combo (mig 242)
        ),
      )
      .orderBy(produtoComboItem.createdAt, produtoComboItem.id);
    for (const it of itens) {
      if (it.produto?.tipo !== 'combo') continue;
      const linhas = comps
        .filter((c) => c.combo === it.produto.id)
        .map((c) => `${Number(((Number(c.q) || 1) * (Number(it.quantidade) || 1)).toFixed(3))}x ${c.nome}`);
      if (linhas.length) it.combo = linhas;
    }
  }

  private normalizaDestino = (d: any): Destino => ({
    equipamentoId: d.equipamentoId ?? null,
    tipo: d.tipo === 'impressora' ? 'impressora' : 'kds',
    setorId: d.setorId ?? null,
  });

  // Cria os pedidos duráveis (um por destino) para os itens de uma venda/comanda.
  // Roda DENTRO da transação da venda. Devolve payloads para emitir após o commit.
  async criarPedidos(
    tx: any,
    ctx: {
      tenantId: string;
      unidadeId?: string | null;
      comandaId: string;
      origem: string;
      mesa?: string | null;
      senha?: number | null;
      senhaPrefixo?: string | null; // origem da senha (mig 275): B balcão, D delivery
      plataforma?: string | null;
      senhaPlataforma?: string | null;
      setorId?: string | null; // setor do card (ex.: setor do delivery)
      emitidoDe?: string | null; // ponto de salão que emitiu (cabeçalho cozinha, mig 133)
      consumo?: string | null; // 'local' | 'viagem' (mig 310) — cartão da cozinha e alto da via
      cliente?: string | null; // nome do cliente (canal, totem) — só na via impressa
      tipoPedido?: string | null; // DELIVERY | RETIRADA | ENCOMENDA (pedido de canal) — só na via impressa
      pedidoNumero?: number | string | null; // nº do pedido de canal no painel ("PEDIDO #10") — só na via impressa
      // Pedido IGUAL ainda sem o "São dois pedidos" (mig 360): o aviso no alto da via — só na via impressa.
      repetido?: { deNumero: number | null; deEm: string | null } | null;
    },
    itens: ItemProducao[],
    // O resto da venda (o que não vai para a produção): só a via completa o mostra. Ver `viasCompletas`.
    foraDaProducao: ItemForaDaProducao[] = [],
  ): Promise<any[]> {
    const daProducao = itens.filter((it) => it.produto?.vaiParaProducao);
    if (!daProducao.length) return [];
    // O que veio na lista mas não vai para a produção também é "resto da venda".
    const resto = [
      ...itens.filter((it) => !it.produto?.vaiParaProducao).map((it) => ({ quantidade: it.quantidade, descricao: it.descricao })),
      ...foraDaProducao,
    ];

    // Cartões da venda. Sem estações (como sempre): 1 pedido de produção por venda (senha ÚNICA) — todos os itens de
    // produção num único card de KDS sem destino, sem quebrar por setor; as impressoras configuradas recebem suas vias.
    // Cada KDS recebe só o canal dele (`common/canal-do-kds.ts`), e as estações se decidem para o canal desta venda.
    // EM ESTAÇÕES (entrega 1): um cartão por KDS, com os itens que aquele KDS marcou, e os itens que nenhum KDS marcou
    // num cartão de PAPEL (`destino_tipo = 'impressora'`): não aparece em KDS nenhum, dá ao servidor da loja o cabeçalho
    // das vias (materializarProducaoLocal) e aparece no painel de produção do PDV. Todos com o MESMO número da venda.
    // Impressoras de PRODUÇÃO ativas da unidade — para roteamento por `setores_atendidos` (upgrade) e para a impressora
    // PADRÃO (fallback). NÃO remove o roteamento por produto/setor (`resolverDestinos`), só o complementa.
    // O módulo KDS da loja UMA vez, pela transação da venda (V136, achado lateral do DES-R1-27): as estações, a reserva do item
    // com setor e o "adiar até o KDS" decidem pela mesma leitura — eram até três, cada uma por outra conexão do pool.
    const kdsLigado = await this.kdsLigadoNaLoja(ctx.tenantId, ctx.unidadeId ?? null, tx);
    const estacoes = await this.modoEstacoes(tx, ctx.tenantId, ctx.unidadeId ?? null, ctx.origem, kdsLigado);
    const { impressoras, padraoId, kds, opcoes } = await this.rotearProducao(
      tx,
      ctx.tenantId,
      ctx.unidadeId ?? null,
      daProducao,
      estacoes,
      ctx.origem,
      kdsLigado,
    );
    const grupos: { destino: string | null; tipo: 'kds' | 'impressora'; itens: ItemProducao[] }[] = [];
    if (estacoes) {
      for (const [destino, its] of kds) grupos.push({ destino, tipo: 'kds', itens: its });
      const naTela = new Set([...kds.values()].flat());
      const papel = daProducao.filter((it) => !naTela.has(it));
      if (papel.length) grupos.push({ destino: null, tipo: 'impressora', itens: papel });
    } else {
      grupos.push({ destino: null, tipo: 'kds', itens: daProducao });
    }

    const numero = await this.proximoNumero(tx, ctx.tenantId, ctx.unidadeId);
    const cartoes: any[] = [];
    for (const g of grupos) {
      const tempo = g.itens.reduce((mx, it) => Math.max(mx, Number(it.produto?.tempoPreparoMin) || 0), 0);
      const [cartao] = await tx
        .insert(producaoPedido)
        .values({
          tenantId: ctx.tenantId,
          unidadeId: ctx.unidadeId ?? null,
          comandaId: ctx.comandaId,
          destinoEquipamentoId: g.destino,
          destinoTipo: g.tipo,
          setorId: ctx.setorId ?? null,
          numero,
          senha: ctx.senha ?? null,
          senhaPrefixo: ctx.senhaPrefixo ?? null,
          origem: ctx.origem,
          plataforma: ctx.plataforma ?? null,
          senhaPlataforma: ctx.senhaPlataforma ?? null,
          mesa: ctx.mesa ?? null,
          consumo: ctx.consumo ?? null,
          status: 'recebido',
          tempoPreparoMin: tempo || null,
        })
        .returning();
      await tx.insert(producaoPedidoItem).values(
        g.itens.map((it) => ({
          tenantId: ctx.tenantId,
          pedidoId: cartao.id,
          comandaItemId: it.comandaItemId ?? null,
          ...itemNoCartao(it),
          quantidade: String(it.quantidade),
          observacao: it.observacao ?? null,
          // O tempo do item ao entrar (mig 536, KDS-R4-05): a alteração recalcula o prazo do cartão sem o catálogo de depois.
          tempoPreparoMin: Number(it.produto?.tempoPreparoMin) || null,
        })),
      );
      cartoes.push(cartao);
    }
    // As vias e etiquetas ligam a um cartão da venda: o de papel, se houver; senão o primeiro.
    const ped = cartoes.find((c) => c.destinoTipo === 'impressora') ?? cartoes[0];
    // Config de cupom da loja: perfil de produção (Fase 3b) + política de adiar (Fase 6).
    const cfgCupom = await this.carregarConfigCupom(tx, ctx.tenantId, ctx.unidadeId ?? null);
    // Pedido de canal (entrega ou retirada) usa o modelo do delivery; balcão, mesa e totem, o do balcão.
    const idProd = perfilDeProducao(ctx.origem, ctx.plataforma);
    const ppProd = cfgCupom.override[idProd]
      ? { perfil: perfilEfetivo(idProd, cfgCupom.override[idProd]), cabecalho: cfgCupom.cabecalho, rodape: cfgCupom.rodape }
      : null;
    // Fase 6 — adiar a via de produção até o KDS? Só adia se houver KDS "armado"
    // (imprime_ao_avancar) ativo na unidade — senão imprime no registro (não perde o ticket).
    // Em estações não se adia: o item de KDS já não sai em papel, e o de papel não tem KDS que o imprima depois.
    // Com o módulo KDS desligado nenhum KDS abre: adiar a via deixaria a cozinha sem papel (R2). A regra mora em
    // `producaoAdiadaAteOKds` — a MESMA que o simulador da Rota mostra (KDS-R1-30).
    const emitirProducaoAgora = !(await this.producaoAdiadaAteOKds(
      tx,
      ctx.tenantId,
      ctx.unidadeId ?? null,
      estacoes,
      cfgCupom.adiarProducao,
      ctx.origem ?? null,
      kdsLigado,
    ));
    // Venda feita na NUVEM para loja com servidor local ATIVO: as vias e etiquetas NÃO são
    // gravadas aqui — o servidor da loja gera as dele quando a comanda desce
    // (EdgeImpressaoProcessor → materializarProducaoLocal). A cópia da nuvem ficava órfã (ninguém
    // lê a fila da nuvem nessa loja) e, com um agente de impressão instalado junto, saía EM DOBRO.
    // No próprio servidor local `edgeAtivo` é sempre false. Pela transação da venda (V136): pelo banco do serviço era outra
    // conexão do pool. Sem `catch`, como antes: a falha dessa leitura derruba a venda nos dois jeitos.
    const imprimeNesteBanco = !(await edgeAtivo(tx, ctx.tenantId, ctx.unidadeId ?? null));
    if (imprimeNesteBanco) await this.marcarCombos(tx, ctx.tenantId, daProducao);
    // A via completa sai na hora, nas impressoras marcadas no modelo de produção — menos a da retirada que espera o KDS do
    // balcão (`completaDaRetiradaEsperaOKds`, pedido do dono de 24/12/2026).
    const completas =
      imprimeNesteBanco && !(await this.completaDaRetiradaEsperaOKds(tx, ctx.tenantId, ctx.unidadeId ?? null, ctx, estacoes, kdsLigado))
        ? await this.viasCompletas(tx, ctx.tenantId, ctx.unidadeId ?? null, daProducao, resto, ctx, numero, ppProd)
        : [];
    for (const via of completas)
      await tx.insert(impressaoJob).values({
        tenantId: ctx.tenantId,
        unidadeId: ctx.unidadeId ?? null,
        equipamentoId: via.equipamentoId,
        pedidoId: ped.id,
        comandaId: ctx.comandaId, // liga à venda (idempotência do materializador do edge)
        via: 'producao',
        conteudo: via.conteudo,
      });
    // Vias de produção por impressora (uma por equipamento), quando houver — na forma de cada impressora (mig 335). A
    // impressora que já recebeu a via completa não recebe a direcionada: seria o mesmo pedido duas vezes.
    if (emitirProducaoAgora && imprimeNesteBanco) {
      for (const via of await this.viasDeProducao(tx, ctx.tenantId, daProducao, { impressoras, kds }, ctx, numero, ppProd)) {
        if (completas.some((c) => c.equipamentoId === via.equipamentoId)) continue;
        await tx.insert(impressaoJob).values({
          tenantId: ctx.tenantId,
          unidadeId: ctx.unidadeId ?? null,
          equipamentoId: via.equipamentoId,
          pedidoId: ped.id,
          comandaId: ctx.comandaId, // liga à venda (idempotência do materializador do edge)
          via: 'producao',
          conteudo: via.conteudo,
        });
      }
    }

    // Fase 5 — ETIQUETA de produto personalizado: quando o item tem opção de uma
    // etapa marcada "gera etiqueta" (imprime_etiqueta), sai uma etiqueta extra
    // (senha/nº + item + complemento/obs) para colar no produto. Roteada pela
    // impressora da etapa (mig 127/Fase 1); sem destino próprio, cai nas impressoras
    // de produção do item; por último, na padrão (`etiquetasDaVenda`).
    const etiquetas = imprimeNesteBanco ? await this.etiquetasDaVenda(tx, ctx.tenantId, daProducao, { impressoras, padraoId, opcoes }) : [];
    for (const { it, alvos } of etiquetas) {
      const conteudo = this.renderEtiquetaItem(ctx, it, numero);
      for (const eqId of alvos) {
        await tx.insert(impressaoJob).values({
          tenantId: ctx.tenantId,
          unidadeId: ctx.unidadeId ?? null,
          equipamentoId: eqId,
          pedidoId: ped.id,
          comandaId: ctx.comandaId, // liga à venda (idempotência do materializador do edge)
          via: 'etiqueta',
          conteudo,
        });
      }
    }
    return cartoes.map((c) => ({
      tenantId: ctx.tenantId,
      unidadeId: ctx.unidadeId ?? null,
      setorId: ctx.setorId ?? null,
      destinoEquipamentoId: c.destinoEquipamentoId ?? null,
      destinoTipo: c.destinoTipo,
      pedidoId: c.id,
      tipo: 'novo',
    }));
  }

  // ===== S3b — Materializa as VIAS DE PRODUÇÃO no EDGE =====
  // Uma venda registrada no MODO NUVEM desce com o `producao_pedido` (KDS), mas as
  // vias de produção (cozinha/setores) não saem: as impressoras são LOCAIS do edge.
  // Aqui, no edge, reconstruímos os itens de produção a partir da comanda que desceu
  // e enfileiramos as vias na(s) impressora(s) local(is) — ESPELHANDO o roteamento de
  // `criarPedidos` (mantê-los em sincronia). O pedido de produção NÃO é recriado (já
  // desceu). O job leva `comandaId` → o processador do edge não reprocessa.
  /**
   * A cozinha ainda ESPERA o cartão desta venda (IMP-R2-02 (a), auditoria da Impressão, rodada 3, 30/11/2026)? Verdade quando o
   * cartão (`producao_pedido`) ainda não desceu da nuvem e a venda TEM item de cozinha (o mesmo critério de `contextoDaComanda`:
   * produto que vai para a produção, ou o item do canal sem cadastro). Sem item de cozinha não há cartão a esperar.
   */
  async cozinhaEsperaOCartao(tenantId: string, comandaId: string): Promise<boolean> {
    const r: any = await this.db.execute(sql`
      select not exists (select 1 from producao_pedido where tenant_id = ${tenantId} and comanda_id = ${comandaId})
             and exists (select 1 from comanda_item ci
                           left join produto p on p.id = ci.produto_id and p.tenant_id = ci.tenant_id
                          where ci.tenant_id = ${tenantId} and ci.comanda_id = ${comandaId}
                            and (p.id is null or p.vai_para_producao)) as espera`);
    return !!(r.rows ?? r)[0]?.espera;
  }

  async materializarProducaoLocal(tenantId: string, comandaId: string): Promise<number> {
    const c = await this.contextoDaComanda(tenantId, comandaId);
    if (!c || !c.daProducao.length) return 0;
    const { ped, daProducao, resto, ctx, numero } = c;
    const db = this.db;

    // Mesmo roteamento da venda local (uma implementação só), com a mesma regra das estações: o cartão de cada KDS já
    // desceu da nuvem; aqui sai só o papel.
    const estacoes = await this.modoEstacoes(db, tenantId, ctx.unidadeId ?? null, ctx.origem);
    const { impressoras, padraoId, kds, opcoes } = await this.rotearProducao(db, tenantId, ctx.unidadeId ?? null, daProducao, estacoes, ctx.origem);
    return this.gravarViasMaterializadas(tenantId, comandaId, ped, daProducao, resto, ctx, numero, { impressoras, padraoId, kds, opcoes }, estacoes);
  }

  /**
   * A venda como ela está agora, para refazer as vias de produção: o primeiro cartão (o cabeçalho), os itens de produção
   * montados da comanda (produto + escolhas gravadas), o resto da venda e o contexto do cabeçalho. Uma implementação para
   * o servidor da loja (`materializarProducaoLocal`) e para a via do pedido ALTERADO (`viasDaAlteracao`, mig 362).
   */
  private async contextoDaComanda(tenantId: string, comandaId: string) {
    // O cartão MAIS ANTIGO da venda dá o cabeçalho (número, senha, origem): com estações há vários, e `limit(1)` sem ordem
    // podia pegar qualquer um (V33; auditoria do KDS, 11/11/2026). A ORIGEM é a do TIPO VIGENTE (a regra do KDS-R6-03, que já
    // valia no cartão novo e no despacho): ela agora decide também o caminho da via (o canal do KDS), e o cartão mais antigo
    // pode ser um cancelado de antes da troca retirada ↔ entrega.
    const cartoes = await this.db
      .select()
      .from(producaoPedido)
      .where(and(eq(producaoPedido.comandaId, comandaId), eq(producaoPedido.tenantId, tenantId)))
      .orderBy(producaoPedido.criadoEm, producaoPedido.id);
    const ped = cartoes[0];
    if (!ped) return null;
    const origem = (cartaoDoTipoVigente(cartoes) ?? ped).origem;

    // Reconstrói os ItemProducao a partir da comanda (produto + complementos que desceram). O resto da venda (sem
    // produto, ou que não vai para a produção) só aparece na via completa.
    // IMP-R2-06 (auditoria da Impressão, rodada 2, 29/11/2026): a via refeita aqui perdia o adicional do CANAL sem vínculo (o
    // "Queijo extra" que a via do aceite levou) e o tipo ENCOMENDA virava RETIRADA. O pedido de canal da venda dá os dois — a
    // mesma regra da via do caixa (`adicionaisDoCanalPorItem`) e do aceite (`tipoDoPedido`). Os itens na ordem gravada.
    const cis = await this.db
      .select()
      .from(comandaItem)
      .where(and(eq(comandaItem.comandaId, comandaId), eq(comandaItem.tenantId, tenantId)))
      .orderBy(comandaItem.createdAt, comandaItem.id);
    const [pedCanal] = await this.db
      .select({ canal: pedidoExterno.canal, tipo: pedidoExterno.tipo, retiradaTipo: pedidoExterno.retiradaTipo, itens: pedidoExterno.itens })
      .from(pedidoExterno)
      .where(and(eq(pedidoExterno.tenantId, tenantId), eq(pedidoExterno.comandaId, comandaId)))
      .orderBy(desc(pedidoExterno.criadoEm), desc(pedidoExterno.id))
      .limit(1);
    const doCanalPorItem = pedCanal && !ehDoTotem(pedCanal.canal) ? adicionaisDoCanalPorItem(cis, pedCanal.itens) : [];
    // Os produtos e as escolhas gravadas de TODOS os itens numa consulta cada (DES-R1-28, auditoria de desempenho, rodada 2):
    // eram duas por item — 24 itens com 32 adicionais faziam 53 idas ao banco; agora são 7. A mesma régua de antes: o produto
    // pelo id e pela empresa (o excluído também: a leitura por item não olhava `deleted_at`); as escolhas só dos itens que vão
    // para a cozinha, cada uma no seu item na ordem em que o banco a devolve (a mesma de antes: a leitura por item não tinha
    // `order by`, e o único índice que serve ao filtro é o do item, `idx_cic_item` — por ele, por bitmap ou varrendo a tabela,
    // as escolhas de um item saem na ordem física, como no DES-R1-07); e os itens na ordem gravada, com o mesmo `i`.
    const idsDosProdutos = [...new Set(cis.map((ci) => ci.produtoId).filter((id): id is string => !!id))];
    const produtoPorId = new Map(
      (idsDosProdutos.length
        ? await this.db
            .select()
            .from(produto)
            .where(and(inArray(produto.id, idsDosProdutos), eq(produto.tenantId, tenantId)))
        : []
      ).map((p) => [p.id, p] as const),
    );
    const produtoDoItem = (ci: (typeof cis)[number]) => (ci.produtoId ? produtoPorId.get(ci.produtoId) : undefined);
    // Fora da cozinha = tem produto e ele não vai para a produção; o item sem cadastro vai (a mesma regra do laço abaixo).
    const foraDaCozinha = (p: ReturnType<typeof produtoDoItem>) => !!p && !p.vaiParaProducao;
    const codigosDoCanal = codigosDasEscolhasDoCanal(pedCanal?.itens);
    const escolhasDoItem = new Map<string, { opcaoId: string | null; tipo: string; nome: string; codigo: string | null; origem: string | null }[]>(
      cis.filter((ci) => !foraDaCozinha(produtoDoItem(ci))).map((ci) => [ci.id, []]),
    );
    if (escolhasDoItem.size) {
      const gravadas = await this.db
        .select({
          comandaItemId: comandaItemComplemento.comandaItemId,
          opcaoId: comandaItemComplemento.opcaoId,
          tipo: comandaItemComplemento.tipo,
          nome: comandaItemComplemento.nome,
          // O elo com o nome que o app usa (ERR-2018), como na via do caixa e do entregador (`itensDaViaCliente`).
          codigo: complementoOpcao.codigoPdv,
          origem: complementoOpcao.origemExterna,
        })
        .from(comandaItemComplemento)
        .leftJoin(complementoOpcao, and(eq(complementoOpcao.id, comandaItemComplemento.opcaoId), eq(complementoOpcao.tenantId, tenantId)))
        .where(inArray(comandaItemComplemento.comandaItemId, [...escolhasDoItem.keys()]));
      for (const s of gravadas)
        escolhasDoItem.get(s.comandaItemId)?.push({ opcaoId: s.opcaoId, tipo: s.tipo, nome: s.nome, codigo: s.codigo, origem: s.origem });
    }
    const daProducao: ItemProducao[] = [];
    const resto: ItemForaDaProducao[] = [];
    for (const [i, ci] of cis.entries()) {
      const p = produtoDoItem(ci);
      // O item do canal sem cadastro (sem produto) vai à cozinha como na venda da nuvem (`produtoDoCanalSemCadastro`).
      if (foraDaCozinha(p)) {
        resto.push({ quantidade: Number(ci.quantidade), descricao: ci.descricao });
        continue;
      }
      const comps = escolhasDoItem.get(ci.id) ?? [];
      let compTexto = textoDasEscolhas(comps, ci.descricao);
      let escolhas: { tipo: string | null; nome: string }[] = comps.map((s) => ({ tipo: s.tipo, nome: s.nome }));
      const faltam = escolhasDoCanalQueFaltam(doCanalPorItem[i] ?? null, comps, codigosDoCanal);
      if (faltam) {
        compTexto = [compTexto, faltam].filter(Boolean).join(SEPARADOR_ESCOLHAS);
        if (comps.length) escolhas = [...escolhas, ...escolhasDoTexto(faltam)];
      }
      daProducao.push({
        produto: p ?? produtoDoCanalSemCadastro(ci.descricao),
        descricao: ci.descricao,
        quantidade: Number(ci.quantidade),
        complementosTexto: compTexto,
        observacao: ci.observacao,
        comandaItemId: ci.id,
        opcaoIds: comps.map((s) => s.opcaoId).filter(Boolean) as string[],
        escolhas,
      });
    }
    // O recado do cliente pelo chat do iFood e da 99 (CH-9) mora só no item do CARTÃO: a venda é do servidor da loja, e a nuvem
    // não escreve nela. A via refeita leva as notas — ela manda "Descarte TODAS as vias anteriores", e a anterior era a única que
    // as tinha. Toda nota marca o cartão como alterado: sem cartão alterado, nenhuma leitura a mais.
    if (cartoes.some((c) => c.alteradoEm)) {
      const comNota = await this.db
        .select({ comandaItemId: producaoPedidoItem.comandaItemId, observacao: producaoPedidoItem.observacao })
        .from(producaoPedidoItem)
        .where(
          and(
            eq(producaoPedidoItem.tenantId, tenantId),
            inArray(
              producaoPedidoItem.pedidoId,
              cartoes.map((c) => c.id),
            ),
            sql`${producaoPedidoItem.observacao} like ${`%${MARCA_DO_RECADO} %`}`,
          ),
        )
        .orderBy(producaoPedidoItem.id);
      for (const n of comNota)
        for (const it of daProducao)
          if (n.comandaItemId && it.comandaItemId === n.comandaItemId) it.observacao = comAsNotas(it.observacao, notasDoRecado(n.observacao));
    }
    // O nome do cliente vem da venda (o canal e o totem gravam; a venda do PDV não tem).
    const [venda] = await this.db
      .select({ cliente: comanda.cliente })
      .from(comanda)
      .where(and(eq(comanda.id, comandaId), eq(comanda.tenantId, tenantId)));

    const ctx: any = {
      tenantId,
      unidadeId: ped.unidadeId ?? null,
      comandaId,
      origem,
      mesa: ped.mesa ?? null,
      senha: ped.senha ?? null,
      senhaPrefixo: ped.senhaPrefixo ?? null,
      plataforma: ped.plataforma ?? null,
      senhaPlataforma: ped.senhaPlataforma ?? null,
      setorId: ped.setorId ?? null,
      consumo: ped.consumo ?? null,
      cliente: venda?.cliente ?? null,
      // Pedido de canal: o número do painel ("PEDIDO #10") — aqui a venda já está ligada ao pedido.
      pedidoNumero: await numeroDoPedidoDaVenda(this.db, tenantId, comandaId),
      // DELIVERY/RETIRADA/ENCOMENDA, como o aceite manda (IMP-R2-06); sem pedido de canal, a regra de sempre (`tipoNaProducao`).
      tipoPedido: pedCanal && !ehDoTotem(pedCanal.canal) ? tipoDoPedido(pedCanal) : null,
    };
    return { ped, daProducao, resto, ctx, numero: (ped.numero ?? null) as number | null };
  }

  // As vias (e etiquetas) que o servidor da loja grava para a venda que desceu — o resto de `materializarProducaoLocal`.
  private async gravarViasMaterializadas(
    tenantId: string,
    comandaId: string,
    ped: any,
    daProducao: ItemProducao[],
    resto: ItemForaDaProducao[],
    ctx: any,
    numero: number | null,
    rota: { impressoras: Map<string, Set<ItemProducao>>; padraoId: string | null; kds: Map<string, ItemProducao[]>; opcoes: DestinosDasOpcoes },
    estacoes: boolean,
  ): Promise<number> {
    const db = this.db;
    const { impressoras, kds } = rota;

    const cfgCupom = await this.carregarConfigCupom(db, tenantId, ctx.unidadeId ?? null);
    const idProd = perfilDeProducao(ctx.origem, ctx.plataforma); // o mesmo modelo da venda local
    const ppProd = cfgCupom.override[idProd]
      ? { perfil: perfilEfetivo(idProd, cfgCupom.override[idProd]), cabecalho: cfgCupom.cabecalho, rodape: cfgCupom.rodape }
      : null;
    // Adiar até o KDS? Só se houver KDS armado (imprime_ao_avancar) — igual a criarPedidos (em estações, não se adia).
    const emitirProducaoAgora = !(await this.producaoAdiadaAteOKds(db, tenantId, ctx.unidadeId ?? null, estacoes, cfgCupom.adiarProducao, ctx.origem ?? null));

    // IMP-R2-02 (auditoria da Impressão, rodada 2, conferência de 30/11/2026): as vias entravam uma a uma — a 1ª (Chapa)
    // gravada e a 2ª (Bar) falhando deixava a produção pela METADE; a volta seguinte via "produção já na fila" e o Bar nunca
    // recebia. Agora todas as vias (completas, direcionadas e etiquetas) entram JUNTAS, numa gravação só, como a alteração do
    // pedido (IMP-R1-31): o documento "produção" é todos os destinos ou nenhum, e a volta refaz todos.
    const linhas: (typeof impressaoJob.$inferInsert)[] = [];
    // `clock_timestamp()` por linha: numa gravação só, o `now()` empataria todas — e na mesma impressora a etiqueta podia sair
    // antes da via de produção (a fila pega por `criado_em`). Assim a ordem é a de sempre (V9/ERR-379).
    const linha = (equipamentoId: string, via: 'producao' | 'etiqueta', conteudo: string) =>
      linhas.push({
        tenantId, unidadeId: ctx.unidadeId ?? null, equipamentoId, pedidoId: ped.id, comandaId, via, conteudo,
        criadoEm: sql`clock_timestamp()` as any,
      });
    // A via completa (na hora) e as direcionadas — a impressora da completa não recebe a direcionada (igual a criarPedidos).
    await this.marcarCombos(db, tenantId, daProducao);
    // A retirada que espera o KDS do balcão não tem a via completa na chegada (a mesma regra da venda — `completaDaRetiradaEsperaOKds`).
    const completas = (await this.completaDaRetiradaEsperaOKds(db, tenantId, ctx.unidadeId ?? null, ctx, estacoes))
      ? []
      : await this.viasCompletas(db, tenantId, ctx.unidadeId ?? null, daProducao, resto, ctx, numero, ppProd);
    for (const via of completas) linha(via.equipamentoId, 'producao', via.conteudo);
    if (emitirProducaoAgora) {
      for (const via of await this.viasDeProducao(db, tenantId, daProducao, { impressoras, kds }, ctx, numero, ppProd)) {
        if (completas.some((c) => c.equipamentoId === via.equipamentoId)) continue;
        linha(via.equipamentoId, 'producao', via.conteudo);
      }
    }

    // Etiquetas de produto personalizado (mesma regra da venda local — `etiquetasDaVenda`).
    for (const { it, alvos } of await this.etiquetasDaVenda(db, tenantId, daProducao, rota)) {
      const conteudo = this.renderEtiquetaItem(ctx, it, numero);
      for (const eqId of alvos) linha(eqId, 'etiqueta', conteudo);
    }
    // Uma instrução só: o Postgres grava todas as linhas ou nenhuma (IMP-R2-02).
    if (linhas.length) await db.insert(impressaoJob).values(linhas);
    return linhas.length;
  }

  // VIA DE PRODUÇÃO (cozinha) — sem valores; senha e observações/adicionais em
  // destaque. O worker do edge converte para ESC/POS.
  // Config de cupom da loja (override dos perfis + cabeçalho/rodapé do layout).
  private async carregarConfigCupom(
    db: any,
    tenantId: string,
    unidadeId: string | null,
  ): Promise<{ override: Record<string, any>; cabecalho?: string; rodape?: string; adiarProducao: boolean }> {
    const rows = await db
      .select({
        unidadeId: deliveryConfig.unidadeId,
        cupomPerfis: deliveryConfig.cupomPerfis,
        cupomLayout: deliveryConfig.cupomLayout,
        adiar: deliveryConfig.adiarProducaoAteKds,
      })
      .from(deliveryConfig)
      .where(
        and(
          eq(deliveryConfig.tenantId, tenantId),
          unidadeId
            ? or(eq(deliveryConfig.unidadeId, unidadeId), isNull(deliveryConfig.unidadeId))
            : isNull(deliveryConfig.unidadeId),
        ),
      );
    const cfg = rows.find((r: any) => r.unidadeId === unidadeId) ?? rows.find((r: any) => r.unidadeId == null);
    const layout = (cfg?.cupomLayout as any) ?? {};
    return {
      override: ((cfg?.cupomPerfis as any) ?? {}) as Record<string, any>,
      cabecalho: typeof layout.cabecalho === 'string' ? layout.cabecalho : undefined,
      rodape: typeof layout.rodape === 'string' ? layout.rodape : undefined,
      adiarProducao: !!cfg?.adiar,
    };
  }

  // Perfil de produção EFETIVO (Fase 3b). Gated por OVERRIDE: só devolve perfil
  // quando a loja customizou `producao_balcao`/`producao_delivery` — senão null, e
  // a via de produção mantém o layout legado (zero impacto em produção).
  private async carregarPerfilProducao(
    db: any,
    tenantId: string,
    unidadeId: string | null,
    origem?: string | null,
    plataforma?: string | null,
  ): Promise<{ perfil: any; cabecalho?: string; rodape?: string } | null> {
    const id = perfilDeProducao(origem, plataforma);
    const cfg = await this.carregarConfigCupom(db, tenantId, unidadeId);
    if (!cfg.override[id]) return null; // não customizado → mantém o legado
    return { perfil: perfilEfetivo(id, cfg.override[id]), cabecalho: cfg.cabecalho, rodape: cfg.rodape };
  }

  // Cupom de operação de CAIXA (sangria/suprimento/fechamento; o comprovante de cancelamento) — Fase 3. Renderiza
  // pelo perfil da loja (padrão se não customizado) e enfileira nas impressoras do perfil; sem elas, na de cupom do
  // terminal. Quem chama trata a falha sem quebrar a operação — e devolve o resultado para a tela avisar.
  // `documento` (pedido do dono, 22/12/2026): 'caixa_delivery' no papel do caixa do delivery — a lista de "Onde cada documento
  // sai" vem antes do perfil; sem ela, o caminho de sempre. Feito na nuvem numa loja com servidor, vai por comando a ele.
  async imprimirCupomCaixa(
    tenantId: string,
    unidadeId: string | null,
    terminalId: string | null,
    perfilId: 'sangria' | 'suprimento' | 'fechamento' | 'cancelamento',
    dados: any,
    comandaId: string | null = null,
    opcoes: { documento?: DocumentoParaImprimir } = {},
  ): Promise<{ enfileirados: number; aviso: string | null }> {
    const cfg = await this.carregarConfigCupom(this.db, tenantId, unidadeId);
    const perfil = perfilEfetivo(perfilId, cfg.override[perfilId]);
    // O nome da loja sai pelo campo `nomeLoja` do perfil (não repetir no cabeçalho).
    const conteudo = this.renderCupomPerfil(
      perfil,
      { nomeLoja: cfg.cabecalho, dataHora: dataHoraNoFuso(), ...dados },
      undefined,
      cfg.rodape,
    );
    return this.enfileirarViaCliente(tenantId, unidadeId, comandaId, conteudo, terminalId, null, 'caixa', perfil.impressoras, {
      documento: opcoes.documento,
      peloServidorDaLoja: true,
    });
  }

  // Papel do caixa montado fora daqui — o acerto do entregador e a lista de pedidos do relatório (frente 2, AE-12 e AE-15):
  // quem monta já passou cada texto de fora por `textoNaVia`; aqui entra só o nome da loja no alto (a 1ª linha do cabeçalho
  // do layout, também por `textoNaVia`). Sai onde sai o FECHAMENTO do turno (as impressoras do perfil "fechamento"; sem
  // elas, a de cupom do terminal — a regra de sempre). Quem chama devolve o resultado para a tela avisar.
  // `documento`: o acerto do entregador e a lista do relatório são papel do caixa do DELIVERY ('caixa_delivery', 22/12/2026).
  async imprimirTextoNoCaixa(
    tenantId: string,
    unidadeId: string | null,
    terminalId: string | null,
    linhas: string[],
    opcoes: { documento?: DocumentoParaImprimir } = {},
  ): Promise<{ enfileirados: number; aviso: string | null }> {
    const cfg = await this.carregarConfigCupom(this.db, tenantId, unidadeId);
    const perfil = perfilEfetivo('fechamento', cfg.override['fechamento']);
    const loja = String(cfg.cabecalho ?? '')
      .split(/\r?\n/)
      .map((s) => textoNaVia(s).trim())
      .find(Boolean);
    const conteudo = [...(loja ? [`@C ${loja}`] : []), ...linhas].join('\n');
    const r = await this.enfileirarViaCliente(tenantId, unidadeId, null, conteudo, terminalId, null, 'caixa', perfil.impressoras, {
      documento: opcoes.documento,
      peloServidorDaLoja: true,
    });
    return { enfileirados: r.enfileirados, aviso: r.aviso };
  }

  // `outros` (impressora na forma "pedido completo", mig 335): os itens da mesma venda que saem em outro lugar. Com eles,
  // os itens desta impressora saem em negrito e os outros em letra pequena, com o destino, depois de "TAMBEM NO PEDIDO".
  private renderTicket(
    ctx: any,
    its: any[],
    numero?: number | null,
    pp?: { perfil: any; cabecalho?: string; rodape?: string } | null,
    outros?: OutroItemDaVia[],
  ): string {
    const completo = !!outros?.length;
    // Mesa ou viagem (mig 310; as duas desde 21/12/2026): a cozinha embala diferente — a marca vai no ALTO da via, antes
    // de tudo, no maior tamanho (`marcaDoConsumo`).
    const marcaConsumo = marcaDoConsumo(ctx.consumo);
    // Pedido IGUAL ainda sem o "São dois pedidos" (mig 360): o aviso vai no ALTO, antes de tudo — como a viagem, não é
    // campo de perfil (não pode ser desligado sem querer).
    const repetido = ctx.repetido ? linhasDaViaDoRepetido(ctx.repetido) : '';
    // Pedido ALTERADO (mig 362): "PEDIDO ALTERADO / Descarte TODAS as vias anteriores" e o que mudou, no ALTO de tudo —
    // texto pronto de `linhasDoAlteradoNaCozinha`, como a marca de viagem não é campo de perfil.
    const alterado = typeof ctx.alterado === 'string' ? ctx.alterado : '';
    // Pedido de canal: DELIVERY/RETIRADA no lugar de "BALCAO", e o nº do pedido no canal ("iFood #8F2A").
    const tipo = tipoNaProducao(ctx);
    // O do cardápio sai só "Regem": o número dele é um só e já está no "PEDIDO #46" (24/12/2026).
    const canais = canalNaVia(ctx.plataforma, ctx.senhaPlataforma, ctx.pedidoNumero);
    const canal = canais.plataforma;
    // Fase 3b — via de produção por PERFIL (quando a loja customizou). Sem valores.
    if (pp?.perfil) {
      // O perfil escolhe e ordena os campos; a marca de mesa ou viagem não é campo de perfil (não pode ser
      // desligada sem querer): entra por cima, centralizada, em negrito e no maior tamanho.
      return alterado + repetido + (marcaConsumo ? `${marcaConsumo}\n` : '') + this.renderCupomPerfil(
        pp.perfil,
        {
          senha: ctx.senha,
          senhaPrefixo: ctx.senhaPrefixo ?? null,
          mesa: ctx.mesa,
          tipoPedido: tipo,
          cliente: ctx.cliente || undefined,
          // A via de produção leva só o que a cozinha e a embalagem usam (pedido do dono, 23/10/2026): o texto do
          // cabeçalho só sai pelo campo "Nome da loja" (desligado no padrão), e o rodapé não sai.
          nomeLoja: pp.cabecalho,
          dataHora: dataHoraNoFuso(),
          ticket: numero ? `#${numero}` : undefined,
          // Pedido de canal: o número do PAINEL ("PEDIDO #10" — `pedido_externo.numero`), não o da cozinha (outro
          // contador). Sem ele, não sai: um número diferente do painel confunde quem embala.
          pedidoRegem: tipo ? ctx.pedidoNumero ?? undefined : numero || undefined,
          ...canais,
          emitidoDe: ctx.emitidoDe ?? undefined,
          itens: its,
          outros: completo ? outros : undefined,
          // Produção NÃO mostra valores (mostrarValoresItem fica desligado).
        },
      );
    }
    const linha = '--------------------------------';
    const cab = ctx.mesa ? `MESA ${ctx.mesa}` : tipo ?? 'BALCAO';
    const l: string[] = alterado ? [...alterado.trimEnd().split('\n'), '*** PRODUCAO ***'] : ['*** PRODUCAO ***'];
    if (repetido) l.push(...repetido.trimEnd().split('\n'));
    if (marcaConsumo) l.push(marcaConsumo);
    const pedido = tipo ? linhaDoPedido(ctx.pedidoNumero) : undefined;
    if (pedido) {
      // PEDIDO DE CANAL (pedido do dono, 28/10/2026): o número do painel em destaque, o do canal logo abaixo e menor, e a
      // senha pequena no fim — ela segue no cartão do KDS, e é por ela que a cozinha liga o papel ao cartão.
      l.push(`@CBD ${pedido}`);
      if (canal) l.push(`@C ${canal}`);
      l.push(`@B ${cab}`);
      if (ctx.cliente) l.push(`@B ${textoNaVia(ctx.cliente)}`);
      // A senha do delivery é o próprio número do pedido (24/12/2026): já está no alto, não repete.
      if (ctx.senha && !senhaEhONumeroDoPedido(ctx.senha, ctx.senhaPrefixo, ctx.pedidoNumero))
        l.push(`@S ${senhaNaVia(ctx.senha, ctx.senhaPrefixo)}`);
    } else {
      if (ctx.senha) l.push(`>>> ${senhaNaVia(ctx.senha, ctx.senhaPrefixo)} <<<`);
      l.push(`${cab}${numero ? ` · #${numero}` : ''}`);
      if (tipo && canal) l.push(`@B ${canal}`);
      if (ctx.cliente) l.push(`@B ${textoNaVia(ctx.cliente)}`);
    }
    // Sub-PDV salão (mig 133): cabeçalho de onde o pedido foi emitido.
    if (ctx.emitidoDe) l.push(`EMITIDO: ${textoNaVia(ctx.emitidoDe)}`);
    l.push(linha);
    // O texto do pedido nunca vira comando da impressora (ERR-334): cada pedaço passa por `textoNaVia`.
    for (const it of its) {
      const { descricao, escolhas } = itemNaVia(it);
      l.push(`${completo ? '@B ' : ''}${Number(it.quantidade)}x ${textoNaVia(descricao)}${it.novo ? MARCA_NOVO : ''}`);
      // Item do combo, adicional e observação em CAIXA ALTA (16/11/2026).
      for (const c of it.combo ?? []) l.push(`  - ${caixaAltaNaVia(c)}`);
      // Cada escolha na sua linha, recuada e em negrito: no combo, a batata e a bebida não passam batidas.
      for (const e of linhasDasEscolhas(escolhas, it.quantidade)) l.push(`@B   ${caixaAltaNaVia(e)}`);
      if (it.observacao) l.push(`  ** OBS: ${caixaAltaNaVia(it.observacao)}`);
    }
    // Pedido completo: o que sai em outro lugar, pequeno e só a linha do item (sem complemento nem observação — é para a
    // cozinha saber o que mais vai no pedido, não para fazer).
    if (completo) {
      l.push(`@S ${TITULO_OUTROS_ITENS}`);
      for (const o of outros!) l.push(`@S ${textoNaVia(linhaDoOutroItem(o))}`);
    }
    l.push(linha);
    l.push(dataHoraNoFuso());
    return l.join('\n');
  }

  // VIA DO CLIENTE (cupom) — com valores, atendente, hora e senha em destaque.
  // layout (mig 131): { cabecalho, rodape, mostrarSenha, mostrarItens,
  // mostrarComplementos, mostrarValoresItem, mostrarTotal, mostrarPagamento,
  // mostrarAtendente, mostrarData } — toggles com DEFAULT LIGADO (vazio = padrão).
  renderViaCliente(
    dados: {
      senha?: number | null;
      senhaPrefixo?: string | null; // origem da senha (mig 275)
      mesa?: string | null;
      itens: { quantidade: number; descricao: string; precoUnitario: number; complementosTexto?: string | null }[];
      total: number;
      taxaServicoPct?: number | string | null; // os 10% da venda: saem à parte, com "(opcional)" (`taxa-na-via.ts`)
      forma?: string | null;
      atendente?: string | null;
    },
    layout?: any,
    perfilCaixa?: { campos: any[] } | null,
  ): string {
    const L = layout ?? {};
    const taxa = taxaNaVia(dados.total, dados.taxaServicoPct, dados.itens);
    // Fase 3 — se houver perfil (caixa), o cupom sai por perfil (ordem/alinhamento/
    // negrito). O nome da loja usa o cabeçalho configurado; o rodapé vai no fim.
    if (perfilCaixa?.campos?.length) {
      return this.renderCupomPerfil(
        perfilCaixa,
        {
          senha: dados.senha,
          senhaPrefixo: dados.senhaPrefixo ?? null,
          itens: dados.itens,
          subtotal: taxa ? taxa.subtotal : dados.total,
          taxaServico: taxa,
          totalGeral: dados.total,
          pagamento: dados.forma,
          operador: dados.atendente,
          dataHora: dataHoraNoFuso(),
          nomeLoja: (typeof L.cabecalho === 'string' && L.cabecalho.trim()) || undefined,
          mostrarValoresItem: L.mostrarValoresItem !== false,
          fiscal: false,
        },
        undefined,
        typeof L.rodape === 'string' ? L.rodape : undefined,
      );
    }
    const on = (k: string) => L[k] !== false; // default ligado
    const linha = '--------------------------------';
    const money = (n: number) =>
      Number(n || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
    const cab = typeof L.cabecalho === 'string' && L.cabecalho.trim() ? L.cabecalho.trim() : 'REGEM';
    const l: string[] = [cab, 'Cupom - via do cliente'];
    if (dados.senha && on('mostrarSenha')) l.push(`>>> SENHA ${dados.senha} <<<`);
    l.push(linha);
    if (on('mostrarItens')) {
      for (const it of dados.itens) {
        const sub = Number(it.precoUnitario) * Number(it.quantidade);
        l.push(`${Number(it.quantidade)}x ${textoNaVia(it.descricao)}`);
        if (it.complementosTexto && on('mostrarComplementos')) l.push(`   ${textoNaVia(textoDasEscolhasNoItem(it.complementosTexto, it.quantidade))}`);
        if (on('mostrarValoresItem')) l.push(`   ${money(sub)}`);
      }
      l.push(linha);
    }
    if (on('mostrarTotal')) {
      if (taxa) l.push(`Subtotal: ${money(taxa.subtotal)}`, `${taxa.rotulo}: ${money(taxa.valor)}`);
      l.push(`TOTAL: ${money(dados.total)}`);
    }
    if (dados.forma && on('mostrarPagamento')) l.push(`Pagamento: ${dados.forma}`);
    if (dados.atendente && on('mostrarAtendente')) l.push(`Atendente: ${textoNaVia(dados.atendente)}`);
    if (on('mostrarData')) l.push(dataHoraNoFuso());
    // A via do cliente não é a nota: o aviso sai sempre, centralizado e em negrito (`AVISO_NAO_FISCAL`).
    l.push(`@CB ${AVISO_NAO_FISCAL}`);
    if (typeof L.rodape === 'string' && L.rodape.trim()) {
      l.push(linha);
      l.push(L.rodape.trim());
    }
    return l.join('\n');
  }

  // Fase 3 — render por PERFIL de cupom (caixa/entregador/produção): honra ordem,
  // visibilidade, alinhamento (@C/@R) e negrito (@B) de cada campo. Cabeçalho/rodapé
  // do cupom_layout entram centralizados. QR do entregador vira '@QR:<dados>'.
  renderCupomPerfil(
    perfil: {
      campos: {
        key: string;
        visivel: boolean;
        negrito: boolean;
        alinhamento: string;
        tamanho?: string; // legado: 'grande' == escala 2
        escala?: number; // magnificação 1..4 (1 = normal)
        mini?: boolean; // fonte pequena (Font B) — régua "Pequena"/"Média"
        comp?: { negrito?: boolean; escala?: number; mini?: boolean }; // estilo dos complementos (só em itens)
        obs?: { negrito?: boolean; escala?: number; mini?: boolean }; // estilo da observação (só em itens)
        agrupado?: boolean;
      }[];
      id?: string;
      aumento?: number; // o cupom inteiro maior: passos da régua de tamanhos (16/11/2026 — `cupom-perfis.ts`)
    },
    dados: any,
    cabecalho?: string,
    rodape?: string,
  ): string {
    const money = (n: any) =>
      Number(n || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
    const sep = '--------------------------------';
    const mostra = (key: string) => perfil.campos.some((c) => c.key === key && c.visivel);
    // A senha do delivery É o número do pedido (pedido do dono, 24/12/2026: "como pedidos nao tem numeros iguais nao tem logica
    // ter dois numeros"): com a senha e o "PEDIDO #N" à vista no modelo e o mesmo número, ele sai UMA vez — no campo que sai
    // MAIOR na via (a escala, depois a letra normal × a pequena, depois o negrito) e, no empate, no que vem primeiro na ordem do
    // modelo. O padrão da produção fica com o "PEDIDO #N" grande no alto; o do entregador, com a senha grande no alto.
    const campoVisivel = (key: string) => perfil.campos.find((c) => c.key === key && c.visivel);
    const tamanhoNaVia = (c: { escala?: number; tamanho?: string; mini?: boolean; negrito?: boolean }) => {
      const esc = c.escala && c.escala >= 2 ? Math.min(4, Math.floor(c.escala)) : c.tamanho === 'grande' ? 2 : 1;
      return esc * 4 + (c.mini ? 0 : 2) + (c.negrito ? 1 : 0);
    };
    const campoSenha = campoVisivel('senha');
    const campoPedido = campoVisivel('pedidoRegem');
    const mesmoNumero =
      !!campoSenha &&
      !!campoPedido &&
      !!linhaDoPedido(dados.pedidoRegem) &&
      senhaEhONumeroDoPedido(dados.senha, dados.senhaPrefixo, dados.pedidoRegem);
    const ficaOPedido =
      mesmoNumero &&
      (tamanhoNaVia(campoPedido!) > tamanhoNaVia(campoSenha!) ||
        (tamanhoNaVia(campoPedido!) === tamanhoNaVia(campoSenha!) &&
          perfil.campos.indexOf(campoPedido!) < perfil.campos.indexOf(campoSenha!)));
    const semSenhaRepetida = ficaOPedido;
    const semPedidoRepetido = mesmoNumero && !ficaOPedido;
    // O pedido feito no Regem tem um número só, e o canal sai sem ele ("Regem") quando o "PEDIDO #46" ou a senha 46 está à
    // vista. Na loja que tirou os dois do modelo, o número continua ao lado do canal ("Regem 46"): a via nunca sai sem ele.
    const numeroAVista =
      (!!campoPedido && !!linhaDoPedido(dados.pedidoRegem)) ||
      (!!campoSenha && senhaEhONumeroDoPedido(dados.senha, dados.senhaPrefixo, dados.pedidoRegem));
    const canal: string | undefined = numeroAVista ? dados.plataforma : (dados.plataformaComNumero ?? dados.plataforma);
    // Texto em várias linhas (cabeçalho e rodapé são caixas de texto): cada linha leva o estilo do campo.
    const linhasDe = (t: unknown) => String(t ?? '').split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
    // A retirada recebida no caixa da loja (pedido do dono, 26/12/2026): a forma cobrada e, na linha de baixo, quem recebeu.
    const pagoNoCaixa = () => [`Pago em ${textoNaVia(dados.pagoNoCaixa)}`, 'Pagamento recebido caixa'];
    const linhaDaTaxa = () => (dados.taxaServico ? [`${dados.taxaServico.rotulo}: ${money(dados.taxaServico.valor)}`] : []);
    // Texto (uma ou mais linhas) de cada campo a partir dos dados. [] = não imprime.
    const CAMPO: Record<string, () => string[]> = {
      // "9 - DELIVERY" (16/11 e 20/12/2026); no cupom do delivery, o canal e o nº do pedido nele logo abaixo da senha.
      senha: () => {
        if (dados.senha == null || dados.senha === '' || semSenhaRepetida) return [];
        const linha = senhaNaVia(dados.senha, dados.senhaPrefixo);
        return perfil.id === 'entregador' && canal ? [linha, textoNaVia(canal)] : [linha];
      },
      tipoFiscal: () => [dados.fiscal ? 'CUPOM FISCAL' : 'CUPOM NAO FISCAL'],
      nomeLoja: () => linhasDe(dados.nomeLoja),
      dataHora: () => [dados.dataHora ?? dataHoraNoFuso()],
      ticket: () => (dados.ticket ? [`Ticket ${dados.ticket}`] : []),
      // Pedido de canal não é "venda balcão" (a via do delivery saía assim): diz o tipo, se o perfil já não o mostra.
      vendaBalcao: () => (!dados.tipoPedido ? ['Venda balcao'] : mostra('tipoPedido') ? [] : [String(dados.tipoPedido)]),
      tipoPedido: () => (dados.tipoPedido ? [String(dados.tipoPedido)] : []),
      operador: () => (dados.operador ? [`Operador: ${textoNaVia(dados.operador)}`] : []),
      // itens é tratado à parte no loop (estilo por linha: nome/complemento/obs/valor).
      // A taxa de serviço da venda (`taxa-na-via.ts`) logo abaixo do subtotal; no modelo sem o subtotal, logo acima do total.
      // Não é campo do modelo: a loja que cobra a taxa não a esconde da conta do cliente.
      subtotal: () => (dados.subtotal != null ? [`Subtotal: ${money(dados.subtotal)}`, ...linhaDaTaxa()] : []),
      // Pedido de canal: uma linha por quem bancou (a loja, a entrega grátis do canal) — via do delivery, 29/11/2026.
      desconto: () =>
        Array.isArray(dados.descontos) && dados.descontos.length
          ? dados.descontos.map((d: any) => `${textoNaVia(d.rotulo)}: -${money(d.valor)}`)
          : dados.desconto
            ? [`Desconto: -${money(dados.desconto)}`]
            : [],
      totalGeral: () => (dados.totalGeral != null ? [...(mostra('subtotal') ? [] : linhaDaTaxa()), `TOTAL: ${money(dados.totalGeral)}`] : []),
      pagamento: () => {
        const ls: string[] = [];
        // A retirada paga no caixa já disse a forma no lugar do "PAGO - NADA A COBRAR"; no modelo sem esse campo, diz aqui.
        if (dados.pagoNoCaixa) return mostra('cobrarCliente') ? [] : pagoNoCaixa();
        if (dados.pagamento) ls.push(`Pagamento: ${dados.pagamento}`);
        // O troco tem campo próprio (em destaque); sem ele no perfil, sai aqui, como sempre.
        if (dados.troco && !mostra('troco')) ls.push(`Troco para ${money(dados.troco)}`);
        return ls;
      },
      // Dinheiro na entrega: com quanto o cliente paga e quanto troco o entregador leva (a conta do app do entregador).
      troco: () =>
        dados.troco
          ? [`Troco para ${money(dados.troco)}`, ...(dados.trocoLevar ? [`LEVAR TROCO: ${money(dados.trocoLevar)}`] : [])]
          : [],
      avisoFiscal: () => (dados.fiscal ? [] : [AVISO_NAO_FISCAL]),
      // No cupom do delivery com a senha à vista, o canal já saiu embaixo dela — não repete (a senha que não sai por ser o
      // número do pedido não leva o canal: ele sai aqui).
      plataforma: () =>
        !canal ||
        (perfil.id === 'entregador' && mostra('senha') && !semSenhaRepetida && dados.senha != null && dados.senha !== '')
          ? []
          : [textoNaVia(canal)],
      // "PEDIDO #10" — o número do painel do delivery (pedido do dono, 28/10/2026: é por ele que se procura o pedido). A senha à
      // vista ANTES dele com o mesmo número já o mostrou (a senha do delivery É o número do pedido desde 24/12/2026).
      pedidoRegem: () => {
        const t = linhaDoPedido(dados.pedidoRegem);
        return t && !semPedidoRepetido ? [t] : [];
      },
      // Produção (Fase 3b): mesa/balcão, origem e sub-PDV emissor.
      mesa: () => [dados.mesa ? `MESA ${textoNaVia(dados.mesa)}` : 'BALCAO'],
      emitidoDe: () => (dados.emitidoDe ? [`Emitido: ${textoNaVia(dados.emitidoDe)}`] : []),
      origemPedido: () => (dados.origemPedido ? [textoNaVia(dados.origemPedido)] : []),
      // Texto do cliente (ERR-334): nunca vira comando da impressora. O endereço vem em linhas (rua, bairro, referência):
      // cada uma limpa — a quebra que o cliente pôs na referência não abre linha nova.
      cliente: () => (dados.cliente ? [textoNaVia(dados.cliente)] : []),
      endereco: () => (dados.endereco ? String(dados.endereco).split('\n').map(textoNaVia).filter(Boolean) : []),
      // A observação GERAL do pedido (mig 346): uma linha, já limpa ao gravar; o "OBS:" na frente também impede que o
      // texto do cliente comece a linha (a impressora lê marcas no começo da linha).
      observacao: () => {
        const t = textoDaObservacao(dados.observacao);
        return t ? [`OBS: ${t.toLocaleUpperCase('pt-BR')}`] : []; // em caixa alta (16/11/2026)
      },
      // O 0800 do iFood com o localizador do pedido logo abaixo: a central pede o código a quem liga (ERR-2020).
      telefone: () => [
        ...(dados.telefone ? [textoNaVia(dados.telefone)] : []),
        ...(dados.localizador ? [textoNaVia(dados.localizador)] : []),
      ],
      // A entrega, logo em seguida o desconto dela (pedido do dono, 26/12/2026) e as taxas extras do pedido com o rótulo gravado
      // ("Taxa de servico" do iFood, gorjeta).
      taxaEntrega: () => [
        ...(dados.taxaEntrega != null ? [`Entrega: ${money(dados.taxaEntrega)}`] : []),
        ...(Array.isArray(dados.descontosDaEntrega) ? dados.descontosDaEntrega.map((d: any) => `${textoNaVia(d.rotulo)}: -${money(d.valor)}`) : []),
        ...(Array.isArray(dados.taxasExtras) ? dados.taxasExtras.map((t: any) => `${textoNaVia(t.rotulo)}: ${money(t.valor)}`) : []),
      ],
      // Pago online: o entregador não cobra nada — "COBRAR R$ 0,00" parecia defeito. O que saiu de graça (o prêmio do plano, o
      // cupom ou o cashback cobriu tudo) ninguém pagou: só "NADA A COBRAR" (pedido do dono, 25/12/2026).
      cobrarCliente: () =>
        dados.pagoNoCaixa
          ? pagoNoCaixa()
          : dados.cobrarCliente == null
            ? []
            : Number(dados.cobrarCliente) > 0
              ? [`COBRAR ${money(dados.cobrarCliente)}`]
              : [dados.semCusto ? 'NADA A COBRAR' : 'PAGO - NADA A COBRAR'],
      bandeiras: () => (dados.bandeiras ? [`Bandeira: ${dados.bandeiras}`] : []),
      // Só no pedido que leva bebida alcoólica: quem entrega pede o documento.
      documento: () => (Array.isArray(dados.documento) ? dados.documento.map(textoNaVia) : []),
      // O pacote da entrega (mig 628): o que os pratos contêm e as duas frases, separado do pagamento por um traço.
      pacote: () => (Array.isArray(dados.pacote) && dados.pacote.length ? ['-'.repeat(24), ...dados.pacote.map(textoNaVia)] : []),
      qrcode: () => (dados.qrData ? [`@QR:${dados.qrData}`] : []),
      // Movimentos de caixa (Fase 3 — sangria/suprimento/fechamento)
      tipoMovimento: () => (dados.tipoMovimento ? [String(dados.tipoMovimento)] : []),
      valorMovimento: () => (dados.valorMovimento != null ? [`Valor: ${money(dados.valorMovimento)}`] : []),
      motivo: () => (dados.motivo ? [`Motivo: ${textoNaVia(dados.motivo)}`] : []),
      autorizadoPor: () => (dados.autorizadoPor ? [`Autorizado por: ${textoNaVia(dados.autorizadoPor)}`] : []),
      atendente: () => (dados.atendente ? [`Atendente: ${textoNaVia(dados.atendente)}`] : []),
      // Cancelamento: o que a pessoa escolheu para os insumos já gastos (mig 128).
      destinoInsumos: () =>
        dados.reaproveitado == null
          ? []
          : [dados.reaproveitado ? 'Insumos: REAPROVEITADOS (voltam ao estoque)' : 'Insumos: PERDA (saem do estoque)'],
      turno: () => (dados.turno != null ? [`Turno ${dados.turno}`] : []),
      terminal: () => (dados.terminal ? [`Terminal: ${dados.terminal}`] : []),
      // No fechamento, a conta do turno inteiro (27/12/2026): a abertura, as vendas e as saídas; a sangria e o suprimento vêm embaixo.
      aberturaValor: () => [
        ...(dados.aberturaValor != null ? [`Abertura: ${money(dados.aberturaValor)}`] : []),
        ...(dados.vendasTotal != null ? [`Vendas: ${money(dados.vendasTotal)}`] : []),
        ...(dados.outrasSaidasTotal != null ? [`Outras saidas: -${money(dados.outrasSaidasTotal)}`] : []),
      ],
      // O FECHAMENTO POR FORMA (frente do caixa, 22/12/2026): cada forma com o esperado, o contado e a diferença; a que ficou
      // em branco sai "NAO CONFERIDO" (nunca contado R$ 0,00). O nome da forma própria da loja passa por `textoNaVia`.
      // `totalPorForma` (as linhas prontas de antes) segue para quem ainda manda assim.
      totalPorForma: () =>
        Array.isArray(dados.porForma)
          ? dados.porForma.flatMap((f: any) => [
              `${textoNaVia(f?.rotulo ?? f?.chave ?? '')}:`,
              `  Esperado: ${money(f?.esperado)}`,
              ...(f?.contado == null
                ? ['  NAO CONFERIDO']
                : [`  Contado: ${money(f.contado)}`, `  Diferenca: ${Number(f.diferenca) > 0 ? '+' : ''}${money(f.diferenca)}`]),
            ])
          : Array.isArray(dados.totalPorForma)
            ? dados.totalPorForma
            : [],
      // Os pedidos de DIAS ANTERIORES recebidos neste turno (frente do caixa, 22/12/2026): quantos e quanto entrou por eles.
      recebidosOutroDia: () =>
        dados.recebidosOutroDia && Number(dados.recebidosOutroDia.pedidos) > 0
          ? [
              'Pedidos de dias anteriores:',
              `${Number(dados.recebidosOutroDia.pedidos)} recebido${Number(dados.recebidosOutroDia.pedidos) === 1 ? '' : 's'} - ${money(dados.recebidosOutroDia.valor)}`,
            ]
          : [],
      // O que foi recebido no turno e NÃO entra na contagem (o Pix transferido, 27/12/2026): quem confere o papel não o procura na gaveta.
      foraDoCaixa: () =>
        Array.isArray(dados.foraDoCaixa) && dados.foraDoCaixa.length
          ? [
              'Fora do caixa:',
              ...dados.foraDoCaixa.map(
                (f: any) => `${textoNaVia(f?.rotulo ?? '')}: ${money(f?.valor)} (${Number(f?.vendas)} venda${Number(f?.vendas) === 1 ? '' : 's'})`,
              ),
            ]
          : [],
      sangriasTotal: () =>
        dados.sangriasTotal != null
          ? [
              `Sangrias: -${money(dados.sangriasTotal)}`,
              ...(Array.isArray(dados.sangriasPorTipo) ? dados.sangriasPorTipo : []).map((x: any) => `  ${textoNaVia(x?.nome ?? '')}: ${money(x?.valor)} (${Number(x?.vezes)})`),
            ]
          : [],
      suprimentosTotal: () => (dados.suprimentosTotal != null ? [`Suprimentos: +${money(dados.suprimentosTotal)}`] : []),
      // Com o detalhe por forma, o total compara só as formas CONTADAS (o esperado delas, o contado e a diferença); o esperado
      // das que ficaram em branco sai à parte, em "Nao conferido".
      esperado: () => (dados.esperado != null ? [`${Array.isArray(dados.porForma) ? 'Esperado contado' : 'Esperado'}: ${money(dados.esperado)}`] : []),
      informado: () =>
        dados.informado != null ? [`${Array.isArray(dados.porForma) ? 'Contado' : 'Informado'}: ${money(dados.informado)}`] : [],
      diferenca: () => [
        ...(dados.resultado ? [String(dados.resultado)] : []),
        ...(dados.diferenca != null ? [`Diferenca: ${Number(dados.diferenca) > 0 && Array.isArray(dados.porForma) ? '+' : ''}${money(dados.diferenca)}`] : []),
        ...(dados.naoConferidoValor != null ? [`Nao conferido: ${money(dados.naoConferidoValor)}`] : []),
      ],
      assinatura: () => ['', '______________________', 'Assinatura'],
    };
    const out: string[] = [];
    for (const t of linhasDe(cabecalho)) out.push(`@C ${t}`);
    // Fase 4 — pseudo-campos de layout (_espaco/_tracejado), fonte grande (@D) e
    // agrupar dois campos na mesma linha (esq | dir, via token @LR).
    // Escala 1..4 de um estilo (compat: tamanho 'grande' == 2).
    const escOf = (o: any): number =>
      o?.escala && o.escala >= 2 ? Math.min(4, Math.floor(o.escala)) : o?.tamanho === 'grande' ? 2 : 1;
    // Monta o token de flags (@C/@R/@B/@S/@D…) de um estilo. @D=2× (edges antigos
    // entendem); @D3/@D4 = 3×/4× (requer escpos atualizado). @S = fonte pequena.
    const flagStr = (align: string, negrito: boolean, mini: boolean, esc: number): string =>
      (align === 'centro' ? 'C' : align === 'direita' ? 'R' : '') +
      (negrito ? 'B' : '') +
      (mini ? 'S' : '') +
      (esc >= 3 ? `D${esc}` : esc === 2 ? 'D' : '');
    // O CUPOM INTEIRO MAIOR (16/11/2026): cada linha sobe `aumento` degraus da régua da térmica (`cupom-perfis.ts`) — o
    // caixa um (Normal → Média), a produção dois (Normal → Grande). Só marcas que o programa da loja já entende.
    const subir = Math.max(0, Math.min(AUMENTO_MAXIMO, Math.floor(Number(perfil.aumento) || 0)));
    const estilo = (align: string, negrito: boolean, mini: boolean, esc: number): string => {
      const s = subirNivelDaFonte(mini, esc, subir);
      return flagStr(align, negrito, s.mini, s.escala);
    };
    let prev: { idx: number; text: string } | null = null;
    for (const c of perfil.campos) {
      if (!c.visivel) continue;

      // ITENS: cada linha tem estilo próprio — complementos e observação podem ficar
      // maiores/negrito para não passarem batidos na cozinha (c.comp / c.obs).
      if (c.key === 'itens') {
        if (!(dados.itens ?? []).length) continue;
        // Via "pedido completo" (mig 335): os itens desta impressora em negrito; os de outro lugar depois, pequenos.
        const outros: OutroItemDaVia[] = Array.isArray(dados.outros) ? dados.outros : [];
        const fNome = estilo(c.alinhamento, !!c.negrito || outros.length > 0, !!c.mini, escOf(c));
        const fComp = c.comp ? estilo(c.alinhamento, !!c.comp.negrito, !!c.comp.mini, escOf(c.comp)) : fNome;
        const fObs = c.obs ? estilo(c.alinhamento, !!c.obs.negrito, !!c.obs.mini, escOf(c.obs)) : fNome;
        const put = (f: string, t: string) => out.push(f ? `@${f} ${t}` : t);
        // A bebida em negrito na via que vai com o entregador (pedido do dono, 02/01/2027), no tamanho que a loja escolheu para a linha.
        const fNomeBebida = estilo(c.alinhamento, true, !!c.mini, escOf(c));
        const fCompBebida = c.comp ? estilo(c.alinhamento, true, !!c.comp.mini, escOf(c.comp)) : fNomeBebida;
        out.push(sep);
        for (const it of dados.itens ?? []) {
          // Os adicionais numa linha própria, no estilo deles; os itens do combo logo abaixo do combo.
          const { descricao, escolhas } = itemNaVia(it);
          const combo: string[] = Array.isArray(it.combo) ? it.combo : [];
          const linhas = linhasDasEscolhas(escolhas, it.quantidade);
          const bebida = dados.destacarBebidas ? bebidasDoItem(descricao, combo, linhas) : null;
          // O item que entrou numa alteração do pedido (mig 362) sai marcado — na cozinha e na via do entregador.
          put(bebida?.nome ? fNomeBebida : fNome, `${Number(it.quantidade)}x ${textoNaVia(descricao)}${it.novo ? MARCA_NOVO : ''}`);
          // Item do combo, adicional e observação em CAIXA ALTA (16/11/2026) — o nome do produto fica como está.
          combo.forEach((c, k) => put(bebida?.combo[k] ? fCompBebida : fComp, `   - ${caixaAltaNaVia(c)}`));
          // Uma escolha por linha (pedido do dono, 28/10/2026): no combo, a batata e a bebida cada uma na sua.
          linhas.forEach((e, k) => put(bebida?.escolhas[k] ? fCompBebida : fComp, `   ${caixaAltaNaVia(e)}`));
          if (it.observacao) put(fObs, `   OBS: ${caixaAltaNaVia(it.observacao)}`);
          if (dados.mostrarValoresItem) put(fNome, `   ${money(Number(it.precoUnitario) * Number(it.quantidade))}`);
        }
        if (outros.length) {
          const fOutro = flagStr(c.alinhamento, false, true, 1);
          put(fOutro, TITULO_OUTROS_ITENS);
          for (const o of outros) put(fOutro, textoNaVia(linhaDoOutroItem(o)));
        }
        out.push(sep);
        prev = null;
        continue;
      }

      let linhas: string[];
      if (c.key === '_espaco') linhas = [''];
      else if (c.key === '_tracejado') linhas = ['-'.repeat(24)]; // linha divisória (centralizável)
      else {
        linhas = CAMPO[c.key]?.() ?? [];
        if (!linhas.length) continue;
      }
      const simples = linhas.length === 1 && !linhas[0].startsWith('@QR:');
      // O aviso de que o papel não é a nota (`AVISO_NAO_FISCAL`) tem destaque por lei: sempre em negrito e na linha dele —
      // a linha agrupada (`@LR`) sai sem estilo, então ele não junta com o de cima nem recebe o de baixo, e o perfil
      // gravado pela loja sem negrito não o tira.
      const destaque = c.key === 'avisoFiscal';
      if (c.agrupado && prev && simples && !destaque) {
        out[prev.idx] = `@LR${prev.text}|${linhas[0]}`; // junta com a linha anterior
        prev = null;
        continue;
      }
      const flags = estilo(c.alinhamento, !!c.negrito || destaque, !!c.mini, escOf(c));
      for (const t of linhas) {
        if (t.startsWith('@QR:')) out.push(t); // QR: linha própria (o escpos centraliza)
        else out.push(flags ? `@${flags} ${t}` : t);
      }
      prev = simples && !destaque ? { idx: out.length - 1, text: linhas[0] } : null;
    }
    const fim = linhasDe(rodape);
    if (fim.length) {
      out.push(sep);
      for (const t of fim) out.push(`@C ${t}`);
    }
    return out.join('\n');
  }

  // ETIQUETA de produto personalizado (Fase 5) — sai numa impressora térmica de
  // bobina (não é a etiquetadora de estoque): senha/nº + item + complemento/obs,
  // para colar no produto. Usa os tokens legados (*** *** / >>> <<<) que o escpos
  // já destaca (centralizado, negrito, fonte dupla).
  private renderEtiquetaItem(ctx: any, it: any, numero?: number | null): string {
    const l: string[] = ['*** COLAR NO PRODUTO ***'];
    if (ctx.senha) l.push(`>>> ${senhaNaVia(ctx.senha, ctx.senhaPrefixo)} <<<`);
    else if (numero) l.push(`>>> #${numero} <<<`);
    l.push(`${Number(it.quantidade)}x ${textoNaVia(it.descricao)}`);
    if (it.complementosTexto) l.push(caixaAltaNaVia(textoDasEscolhasNoItem(it.complementosTexto, it.quantidade)));
    if (it.observacao) l.push(`OBS: ${caixaAltaNaVia(it.observacao)}`);
    return l.join('\n');
  }

  // Uma impressora só tem "alvo" imprimível se: rede → tem IP (host); local → tem
  // nome no Windows (dispositivo). Sem isso, o job nasceria fadado ao erro.
  private alvoValido(p: { conexao?: string | null; host?: string | null; dispositivo?: string | null }) {
    return p.conexao === 'local' ? !!p.dispositivo : !!p.host;
  }

  // Enfileira a via do cliente (cupom). Prioridade:
  //  0) alvo preferido explícito (reimprimir "Imprimir em…");
  //  1) impressora amarrada ao terminal de PDV (impressora_padrao_id);
  //  2) impressoras de CUPOM (faz_cupom) da UNIDADE (ou de rede, unidade nula);
  //  3) fallback: qualquer impressora ativa com alvo válido (nunca deixa sem sair).
  // Só enfileira em impressoras com ALVO VÁLIDO — nunca cria job fadado ao erro
  // (mig 167). Devolve { enfileirados, aviso } para o front sinalizar config faltando.
  //
  // REIMPRESSÃO (`opcoes.reimpressao`, ERR-247): sai num lugar SÓ. Antes, sem impressora escolhida,
  // a reimpressão pedida no PC do delivery caía em (2) e saía em TODAS as de cupom (a USB do PC e as
  // do servidor). Agora: a escolhida; senão a de cupom do PC que pediu (terminal pareado); senão onde
  // a via desta venda saiu antes; senão a regra de sempre — e dela, só a primeira.
  //
  // REGRA DO DOCUMENTO (`opcoes.documento`, mig 327 — "onde cada documento sai"): a via do balcão,
  // a do delivery e a comanda do entregador saem nas impressoras escolhidas para elas, com as vias
  // de cada uma (`impressao_job.vias`). Sem regra, o caminho de sempre (decisão 1A).
  async enfileirarViaCliente(
    tenantId: string,
    unidadeId: string | null,
    comandaId: string | null,
    conteudo: string,
    terminalId?: string | null,
    // Uma impressora (o "Imprimir em…" da reimpressão) ou a LISTA (a via do pedido alterado, IMP-R1-31 da rodada 3: o caixa e o
    // entregador que já imprimiram recebem a via nova na MESMA gravação — antes eram chamadas separadas e a falha da 2ª deixava
    // só o caixa com o endereço novo).
    alvoPreferido?: string | string[] | null,
    via: string = 'cliente',
    impressorasPerfil?: string[] | null, // S5 — impressoras direcionadas ao perfil deste cupom
    // `junto`: outras vias que entram na MESMA gravação (a cozinha do pedido alterado — IMP-R1-31, rodada 4); `juntoGravado` diz
    // que entraram (nas saídas antes da gravação, não entram: quem pediu grava sozinho).
    // `peloServidorDaLoja`: o papel do CAIXA (fechamento, sangria, suprimento, cancelamento, acerto do entregador) — nada desce
    // da nuvem que o refaça no servidor da loja (a venda desce e é refeita lá; o comprovante não).
    // `primeiroNoPdv`: a via sai na impressora do PDV que cobrou, antes das direcionadas ao perfil (o totem em dinheiro).
    opcoes: {
      reimpressao?: boolean;
      documento?: DocumentoParaImprimir;
      terminalDoPdv?: string | null;
      junto?: (typeof impressaoJob.$inferInsert)[];
      peloServidorDaLoja?: boolean;
      primeiroNoPdv?: boolean;
    } = {},
  ): Promise<{ enfileirados: number; aviso: string | null; impressoras: string[]; equipamentos?: string[]; juntoGravado?: boolean; peloServidorDaLoja?: number }> {
    // Loja com servidor local ATIVO: a impressora está na rede dela e quem imprime é o worker
    // do servidor (a venda feita na nuvem desce e o EdgeImpressaoProcessor gera o cupom lá).
    // O job da nuvem ficava 'pendente' até o expurgo de 2 dias sem ninguém consumir — e, se a
    // loja tivesse também um agente de nuvem instalado, a mesma venda saía DUAS vezes (duas
    // filas, sem nada que as ligue). No próprio servidor local `edgeAtivo` é sempre false.
    //
    // O papel do CAIXA feito na nuvem (pedido do dono, 22/12/2026: o PC do caixa passou a usar a nuvem e o comprovante do
    // fechamento não saiu) não tem quem o refaça no servidor: aqui ele devolvia "sai pelo servidor" e nada saía. Agora a escolha
    // da impressora é a de sempre (os ids são os mesmos nos dois bancos) e o trabalho vai por COMANDO ao servidor da loja de cada
    // impressora (`enfileirarComandoEdge` 'imprimir', como a etiqueta — `gravarOuEncaminharImpressao`); o servidor grava com o id
    // do comando + a impressora e confere a impressora de novo (ativa e da loja dele) antes de aceitar (V155). A impressora de uma
    // loja sem servidor ligado fica na fila da nuvem, como sempre.
    let comServidor: LojasComEdgeAtivo | null = null;
    if (opcoes.peloServidorDaLoja && !opcoes.reimpressao) {
      comServidor = await lojasComEdgeAtivo(this.db, tenantId);
    } else if (await edgeAtivo(this.db, tenantId, unidadeId)) {
      return {
        enfileirados: 0,
        aviso: 'Esta loja imprime pelo servidor local — o cupom sai por ele (para reimprimir, use o app da loja).',
        impressoras: [],
      };
    }
    const cols = {
      id: equipamento.id,
      nome: equipamento.nome,
      conexao: equipamento.conexao,
      host: equipamento.host,
      dispositivo: equipamento.dispositivo,
      fazProducao: equipamento.fazProducao, // P3 — não jogar cupom do cliente na cozinha
      fazCupom: equipamento.fazCupom,
      linguagemEtiqueta: equipamento.linguagemEtiqueta, // IMP-R5-01: a etiquetadora ZPL/EPL não imprime o cupom
      unidadeId: equipamento.unidadeId, // a loja da impressora: o servidor dela recebe o papel do caixa feito na nuvem
    };
    type Imp = {
      id: string;
      nome: string;
      conexao: string | null;
      host: string | null;
      dispositivo: string | null;
      fazProducao?: boolean | null;
      fazCupom?: boolean | null;
      linguagemEtiqueta?: string | null;
      unidadeId?: string | null;
    };
    // IMP-R5-01 (auditoria da Impressão, rodada 5, 01/12/2026): o cupom (texto ESC/POS) nunca vai para uma etiquetadora ZPL/EPL —
    // a Zebra/Argox não imprime nada e o painel dizia "enviado". A MESMA regra do "Reimprimir" da fila (`documento-da-impressora.ts`)
    // vale em TODA escolha daqui: a impressora escolhida no "Imprimir em…" (recusa com 409, nada enfileirado), a lista da via do
    // pedido alterado, a onde saiu antes, a do terminal, a da regra do documento, as do perfil, as de cupom e o último recurso
    // (pula as que não servem; sem nenhuma, o aviso de sempre).
    const documento = documentoDoTrabalho(String(conteudo ?? '').slice(0, 9), via);
    const serve = (p: Imp) => impressoraServeAoDocumento(documento, p.linguagemEtiqueta);
    let printers: Imp[] = [];
    // Uma impressora desta empresa, ativa e que imprime o documento (as listas abaixo são do mesmo jeito).
    const impressoraAtiva = async (id: string | null | undefined): Promise<Imp[]> => {
      if (!id) return [];
      const achadas: Imp[] = await this.db
        .select(cols)
        .from(equipamento)
        .where(and(eq(equipamento.id, id), eq(equipamento.tenantId, tenantId), eq(equipamento.tipo, 'impressora'), eq(equipamento.ativo, true)));
      return achadas.filter(serve);
    };

    // (0) alvo preferido explícito (override do reimprimir) — ou a lista, na ordem dada (as fora de uso ficam de fora).
    if (Array.isArray(alvoPreferido)) {
      const ids = [...new Set(alvoPreferido.filter((x) => typeof x === 'string' && UUID_RE.test(x)))];
      const achadas: Imp[] = ids.length
        ? await this.db
            .select(cols)
            .from(equipamento)
            .where(and(inArray(equipamento.id, ids), eq(equipamento.tenantId, tenantId), eq(equipamento.tipo, 'impressora'), eq(equipamento.ativo, true)))
        : [];
      // A via do pedido alterado vai às que já tinham a via — menos a etiquetadora (a via de antes também não saiu nela).
      printers = ids.map((id) => achadas.find((p) => p.id === id)).filter((p): p is Imp => !!p && serve(p));
    } else if (alvoPreferido) {
      // A impressora que a pessoa ESCOLHEU ("Imprimir em…") não imprime o cupom: recusa (409), nada enfileirado — como o
      // "Reimprimir" da fila. Cair em outra impressora calado sairia num lugar que ninguém pediu.
      const [escolhida]: Imp[] = await this.db
        .select(cols)
        .from(equipamento)
        .where(and(eq(equipamento.id, alvoPreferido), eq(equipamento.tenantId, tenantId), eq(equipamento.tipo, 'impressora'), eq(equipamento.ativo, true)));
      if (escolhida && !serve(escolhida))
        throw new ConflictException({
          statusCode: 409,
          code: 'IMPRESSORA_NAO_SERVE',
          message: motivoDaImpressoraQueNaoServe(documento, escolhida.nome, escolhida.linguagemEtiqueta),
        });
      printers = escolhida ? [escolhida] : [];
    }

    // A impressora de cupom do terminal de PDV (impressora_padrao_id), se ele é desta empresa e ativo.
    const doTerminal = async (id: string | null | undefined = terminalId): Promise<Imp[]> => {
      if (!id) return [];
      const [term] = await this.db
        .select({ imp: equipamento.impressoraPadraoId })
        .from(equipamento)
        .where(and(eq(equipamento.id, id), eq(equipamento.tenantId, tenantId), eq(equipamento.tipo, 'pdv'), eq(equipamento.ativo, true)));
      return impressoraAtiva(term?.imp);
    };
    // Vias por impressora quando a regra do documento escolheu (vazio = as da impressora).
    const viasDaRegra = new Map<string, number>();

    // Reimpressão: o PC que pediu; senão onde a via desta venda saiu antes (a última IMPRESSA;
    // sem nenhuma impressa, a última enviada).
    if (!printers.length && opcoes.reimpressao) {
      printers = await doTerminal();
      if (!printers.length && comandaId) {
        const [antes] = await this.db
          .select({ equipamentoId: impressaoJob.equipamentoId })
          .from(impressaoJob)
          .where(and(eq(impressaoJob.tenantId, tenantId), eq(impressaoJob.comandaId, comandaId), eq(impressaoJob.via, via), sql`${impressaoJob.equipamentoId} is not null`))
          .orderBy(sql`(${impressaoJob.status} = 'impresso') desc`, desc(impressaoJob.criadoEm), desc(impressaoJob.id))
          .limit(1);
        printers = await impressoraAtiva(antes?.equipamentoId);
      }
    }

    // Regra do documento: as impressoras escolhidas (em uso, desta empresa), com as vias de cada uma.
    // A impressora do PDV entra no balcão quando a regra pede ("Impressora do PDV que vendeu").
    // A via da RETIRADA "na entrega" (pedido do dono, 24/12/2026): SÓ na impressora do PDV que entregou ou cobrou — nem a lista da
    // regra, nem a reserva das de cupom: a de antes saía no caixa do servidor, longe de quem entrega. Sem PDV com impressora de
    // cupom (o aceite, a rotina, o PC que não é PDV), não sai, com o motivo — a via sai quando um PDV entregar.
    let soNoPdv = false;
    if (!printers.length && opcoes.documento && !opcoes.reimpressao) {
      // O "Caixa do delivery" lê-se SEMPRE da linha da rede (`lojaDaRegra`, achado 1 da revisão de 22/12/2026): a mesma onde a
      // tela grava, qualquer que seja a loja da operação (o fechamento sem loja, o cancelamento e o acerto com a loja do pedido).
      const regras = await regrasDaLoja(this.db, tenantId, lojaDaRegra(opcoes.documento, unidadeId));
      if (opcoes.documento === 'retirada' && viaDaRetiradaNaEntrega(regras)) {
        soNoPdv = true;
        printers = await doTerminal(opcoes.terminalDoPdv ?? terminalId);
        if (!printers.length) return { enfileirados: 0, aviso: AVISO_DA_RETIRADA_SEM_PDV, impressoras: [] };
      }
      const doPdv = opcoes.documento === 'balcao' && regras.balcao?.pdv ? (await doTerminal(opcoes.terminalDoPdv ?? terminalId))[0]?.id ?? null : null;
      let alvos = soNoPdv ? null : alvosDoDocumento(regras, opcoes.documento, doPdv);
      // O comprovante do cancelamento na loja que só escolheu o "Caixa do delivery": continua saindo lá, como saía até 02/01/2027.
      if (!alvos && opcoes.documento === 'cancelamento_delivery')
        alvos = alvosDoDocumento(await regrasDaLoja(this.db, tenantId, lojaDaRegra('caixa_delivery', unidadeId)), 'caixa_delivery', null);
      if (alvos) {
        const achadas: Imp[] = await this.db
          .select(cols)
          .from(equipamento)
          .where(and(inArray(equipamento.id, alvos.map((a) => a.id)), eq(equipamento.tenantId, tenantId), eq(equipamento.tipo, 'impressora'), eq(equipamento.ativo, true)));
        // Na ordem da regra; a que saiu de uso depois de escolhida fica de fora.
        printers = alvos.map((a) => achadas.find((p) => p.id === a.id)).filter((p): p is Imp => !!p && serve(p));
        for (const a of alvos) viasDaRegra.set(a.id, a.vias);
      }
    }

    // IMP-R4-05 (auditoria da Impressão, rodada 4, 30/11/2026): a via ALTERADA vai às impressoras que já tinham a via (a LISTA —
    // o destino), e a quantidade de cada uma se resolve à parte: a da regra do documento; a que não está mais na regra, a que a
    // via original levou. Antes, com a lista, a regra nem era lida e a via saía com as da impressora — o caixa com 2 na regra
    // recebia 1.
    if (Array.isArray(alvoPreferido) && printers.length && opcoes.documento && !opcoes.reimpressao) {
      for (const a of alvosDoDocumento(await regrasDaLoja(this.db, tenantId, lojaDaRegra(opcoes.documento, unidadeId)), opcoes.documento, null) ?? [])
        viasDaRegra.set(a.id, a.vias);
      const semRegra = printers.filter((p) => !viasDaRegra.has(p.id)).map((p) => p.id);
      if (semRegra.length && comandaId) {
        const antes = await this.db
          .select({ equipamentoId: impressaoJob.equipamentoId, vias: impressaoJob.vias })
          .from(impressaoJob)
          .where(and(eq(impressaoJob.tenantId, tenantId), eq(impressaoJob.comandaId, comandaId), eq(impressaoJob.via, via), inArray(impressaoJob.equipamentoId, semRegra), isNotNull(impressaoJob.vias)))
          .orderBy(desc(impressaoJob.criadoEm), desc(impressaoJob.id));
        for (const x of antes) if (x.equipamentoId && !viasDaRegra.has(x.equipamentoId)) viasDaRegra.set(x.equipamentoId, Number(x.vias));
      }
    }

    // A via que sai para quem acabou de COBRAR (o totem em dinheiro, ERR-2022 — pedido do dono, 26/12/2026: "foi recebido no
    // atendimento 2, porém a via saiu no atendimento 1"): a do PDV que recebeu vence as direcionadas ao perfil "caixa", que na loja
    // apontam para um PDV só. O PDV sem impressora de cupom segue o caminho de sempre, abaixo.
    if (!printers.length && opcoes.primeiroNoPdv && !opcoes.reimpressao) printers = await doTerminal(opcoes.terminalDoPdv ?? terminalId);

    // (0.5) impressoras DIRECIONADAS ao perfil deste cupom (S5). Quando o perfil tem
    // impressoras associadas, elas mandam — o fallback abaixo (terminal/faz_cupom) só
    // entra se nenhuma for válida (config trocada). Vias saem de cada impressora.
    if (!printers.length && impressorasPerfil?.length) {
      printers = (await this.db
        .select(cols)
        .from(equipamento)
        .where(
          and(
            inArray(equipamento.id, impressorasPerfil),
            eq(equipamento.tenantId, tenantId),
            eq(equipamento.tipo, 'impressora'),
            eq(equipamento.ativo, true),
            lojaOuRede(unidadeId), // perfil da REDE pode listar impressoras das duas lojas
          ),
        )).filter(serve);
    }

    // (1) impressora do terminal, se configurada e válida.
    if (!printers.length && terminalId && !opcoes.reimpressao) printers = await doTerminal();

    // (2) impressoras de cupom (faz_cupom) da unidade (ou de rede, unidade nula).
    if (!printers.length) {
      const conds = [
        eq(equipamento.tenantId, tenantId),
        eq(equipamento.tipo, 'impressora'),
        eq(equipamento.fazCupom, true),
        eq(equipamento.ativo, true),
      ];
      if (unidadeId)
        conds.push(
          or(eq(equipamento.unidadeId, unidadeId), isNull(equipamento.unidadeId))!,
        );
      // A etiquetadora marcada "faz cupom" (cadastro errado — a loja do dono tinha a de etiquetas marcada) fica de fora.
      printers = ((await this.db.select(cols).from(equipamento).where(and(...conds))) as Imp[]).filter(serve);
    }

    // Só as com alvo imprimível.
    let validos = printers.filter((p) => this.alvoValido(p));
    let aviso: string | null = null;
    // A via da retirada na entrega não cai em outra impressora (abaixo, a 1ª disponível): a do PDV sem o endereço fica com o motivo.
    if (soNoPdv && !validos.length)
      return {
        enfileirados: 0,
        aviso: `A impressora deste PDV (${printers[0]?.nome ?? 'sem nome'}) está sem o endereço (IP ou nome no Windows): a via da retirada não saiu. Corrija em Configurações › Equipamentos.`,
        impressoras: [],
      };

    // (3) fallback: nenhuma cupom válida → usa a 1ª impressora ativa com alvo
    // válido (prefere local/USB). Evita "não sai nada" quando o cupom não foi
    // configurado, e avisa o gestor para arrumar depois.
    if (!validos.length) {
      const conds = [
        eq(equipamento.tenantId, tenantId),
        eq(equipamento.tipo, 'impressora'),
        eq(equipamento.ativo, true),
      ];
      if (unidadeId)
        conds.push(
          or(eq(equipamento.unidadeId, unidadeId), isNull(equipamento.unidadeId))!,
        );
      const todas: Imp[] = await this.db.select(cols).from(equipamento).where(and(...conds));
      // P3 — prefere impressora que NÃO seja só de produção (evita cupom do cliente na cozinha);
      // depois local/USB. Se sobrar só produção, usa mesmo assim, mas com aviso mais forte.
      // IMP-R5-01: o último recurso pula a etiquetadora ZPL/EPL (sem nenhuma que sirva, o aviso de "sem impressora").
      const disponiveis = todas.filter((p) => this.alvoValido(p) && serve(p)).sort((a, b) => {
        const soProdA = a.fazProducao && !a.fazCupom ? 1 : 0;
        const soProdB = b.fazProducao && !b.fazCupom ? 1 : 0;
        if (soProdA !== soProdB) return soProdA - soProdB;
        return (a.conexao === 'local' ? -1 : 0) - (b.conexao === 'local' ? -1 : 0);
      });
      if (disponiveis.length) {
        const p0 = disponiveis[0];
        validos = [p0];
        aviso =
          p0.fazProducao && !p0.fazCupom
            ? 'Nenhuma impressora de cupom configurada — usei uma impressora de PRODUÇÃO. Configure uma impressora de cupom.'
            : 'Nenhuma impressora de cupom configurada — usei a primeira impressora disponível.';
      } else {
        return {
          enfileirados: 0,
          aviso: 'Nenhuma impressora com alvo válido — configure o IP (rede) ou o nome no Windows (local) da impressora de cupom.',
          impressoras: [],
        };
      }
    }

    // Reimpressão que caiu na regra de sempre (o PC não é terminal e a via nunca saiu): uma só, pelo
    // nome — e diz qual, e como fazer sair no PC certo.
    if (opcoes.reimpressao && validos.length > 1) {
      validos = [...validos].sort((a, b) => String(a.nome).localeCompare(String(b.nome), 'pt-BR')).slice(0, 1);
      aviso = `Reimpressão enviada só para a ${validos[0].nome}. Para sair na impressora deste PC, pareie o PC como terminal de PDV e escolha a impressora de cupom dele.`;
    }

    // O papel do caixa feito na nuvem: a impressora com servidor ligado na loja dela recebe por comando, e a UM servidor só
    // (`destinoDoPapel` + `servidorDoPapel` — achado 6 da revisão de 22/12/2026: a impressora sem loja virava um comando por
    // servidor da empresa e o papel saía uma vez em cada); a de loja sem servidor, na fila da nuvem (o agente dos caixas). Tudo
    // numa transação: ou vão todos, ou nenhum.
    // As VIAS da regra vão no comando (achado 4: o servidor gravava a quantidade do cadastro da impressora); o servidor da loja
    // ainda sem o `.zip` ignora o campo e imprime as do cadastro, como antes.
    // A resposta diz que FOI AO SERVIDOR, não que saiu (achado 3): quem imprime — e pode recusar (a impressora desativada lá, a
    // que ainda não desceu) — é ele; a tela mostra o aviso, nunca "impresso".
    if (comServidor?.ativo) {
      const servidorDe = new Map<string, string>();
      const semLojaNoCadastro: string[] = [];
      for (const p of validos) {
        const destino = destinoDoPapel(p.unidadeId, unidadeId, comServidor);
        if (!destino) continue;
        if ('ambigua' in destino) {
          semLojaNoCadastro.push(p.nome);
          continue;
        }
        const servidor = await servidorDoPapel(this.db, tenantId, destino.loja);
        if (servidor) servidorDe.set(p.id, servidor);
      }
      if (semLojaNoCadastro.length)
        aviso = juntarAvisos(
          aviso,
          `${semLojaNoCadastro.length === 1 ? 'A impressora' : 'As impressoras'} ${nomesEmTexto(semLojaNoCadastro)} ${
            semLojaNoCadastro.length === 1 ? 'não tem' : 'não têm'
          } loja no cadastro e há servidor da loja ligado em mais de uma loja: escolha a loja em Equipamentos para o papel sair pelo servidor dela.`,
        );
      const peloServidor = validos.filter((p) => servidorDe.has(p.id));
      if (peloServidor.length) {
        const naNuvem = validos.filter((p) => !servidorDe.has(p.id));
        await this.db.transaction(async (tx: any) => {
          for (const p of peloServidor) {
            const n = await enfileirarComandoEdge(tx, tenantId, 'imprimir', {
              equipamentoId: servidorDe.get(p.id)!,
              exato: true,
              solicitadoPor: 'nuvem',
              dados: { equipamentoId: p.id, via, conteudo, comandaId: comandaId ?? null, pedidoId: null, vias: viasDaRegra.get(p.id) ?? null },
            });
            // O servidor escolhido saiu do cadastro entre a escolha e a gravação: nada vai (a transação desfaz) e quem chamou avisa.
            if (n !== 1) throw new Error('o servidor da loja mudou durante o envio do papel — tente de novo');
          }
          if (naNuvem.length)
            await tx.insert(impressaoJob).values(
              naNuvem.map((p) => ({ tenantId, unidadeId, equipamentoId: p.id, pedidoId: null, comandaId: comandaId ?? null, via, conteudo, vias: viasDaRegra.get(p.id) ?? null })),
            );
        });
        const nomes = peloServidor.map((p) => p.nome);
        return {
          enfileirados: validos.length,
          aviso: juntarAvisos(
            aviso,
            `Enviado ao servidor da loja para imprimir ${nomes.length === 1 ? 'na impressora' : 'nas impressoras'} ${nomesEmTexto(nomes)}: confira se o papel saiu.`,
          ),
          impressoras: validos.map((p) => p.nome),
          equipamentos: validos.map((p) => p.id),
          peloServidorDaLoja: peloServidor.length,
        };
      }
    }

    // Um comando para todas (a regra pode ter várias impressoras) — e, na via do pedido ALTERADO, também as da cozinha (`junto`,
    // IMP-R1-31 da rodada 4): a falha da via do caixa não deixa mais a produção alterada sem nenhuma via do cliente.
    await this.db.insert(impressaoJob).values([
      ...(opcoes.junto ?? []),
      ...validos.map((p) => ({
        tenantId,
        unidadeId,
        equipamentoId: p.id,
        pedidoId: null,
        comandaId: comandaId ?? null, // liga à venda (idempotência do materializador do edge)
        via,
        conteudo,
        vias: viasDaRegra.get(p.id) ?? null, // as da regra; vazio = as da impressora
      })),
    ]);
    return {
      enfileirados: validos.length,
      aviso,
      impressoras: validos.map((p) => p.nome),
      equipamentos: validos.map((p) => p.id),
      ...(opcoes.junto?.length ? { juntoGravado: true } : {}),
    };
  }

  // ===== Fila de impressão (worker do edge; auth por token servidor_local) =====
  // Devolve host/porta da impressora junto (o worker não precisa de outra chamada).
  // Reserva ATÔMICA (claim/lease, mig 221) + entrega da fila ao worker (edge/nuvem). O
  // `for update skip locked` impede dois consumidores pegarem o MESMO job (fim do duplo-print);
  // marca 'enviando' + lease de 120s na entrega — se o worker morrer no meio, o job só volta a
  // ser pegável quando a lease vence (não reimprime a cada ciclo se o ACK falhar). F2: filtro
  // pela unidade do edge (+ os "da rede", unidade_id null). Vias por tipo (mig 168).
  //
  // MÁQUINA DO AGENTE (mig 267): numa loja com dois caixas, os dois agentes usam o mesmo token
  // e a fila entregava qualquer job a qualquer um — medido: 20 de 30 jobs de impressora USB
  // foram para a máquina errada (lá a impressora não existe, ou sai no balcão errado). A
  // impressora de REDE continua indo para qualquer agente (todos alcançam o IP); a USB só vai
  // para a máquina dona (`agente_maquina`) ou, enquanto ela não foi aprendida, para o agente que
  // tem uma impressora com aquele nome instalada. Agente antigo (sem se identificar) segue como
  // antes.
  //
  // LOTE de 5 (era 20): a reserva é de 120 s e um job com a impressora fora do ar leva até
  // ~25 s — com 20, do 5º em diante a reserva vencia no meio do lote e outro agente repegava.
  async jobsPendentes(
    tenantId: string,
    unidadeId: string | null = null,
    agente: {
      maquina?: string | null;
      dispositivos?: string[] | null;
      excluir?: string[] | null;
      estacaoId?: string | null;
    } = {},
    limite = 5,
  ) {
    const filtro = unidadeId
      ? sql`and (j.unidade_id = ${unidadeId} or j.unidade_id is null)`
      : sql``;
    // ESTAÇÃO de impressão (mig 324): pega SÓ as impressoras ligadas nela — quem decide é o
    // cadastro (`estacao_id`), não o nome no Windows. Todo o resto (agente antigo, servidor da
    // loja) deixa de pegar as impressoras que têm estação: sairiam no Windows errado.
    const estacaoId = agente.estacaoId || null;
    // Fila ANTIGA (mig 326, decisão do dono): para a estação, o cupom com mais de 10 min só sai
    // liberado por quem está no PC — imprimir sozinho um pedido que já foi feito à mão o repete.
    const filtroEstacao = estacaoId
      ? sql`and e.estacao_id = ${estacaoId}::uuid
            and (j.criado_em >= now() - make_interval(mins => ${MINUTOS_FILA_ANTIGA}) or j.liberado_em is not null)`
      : sql`and e.estacao_id is null`;
    const maquina = estacaoId ? `estacao:${estacaoId}` : agente.maquina?.trim() || null;
    // IMP-R4-04 (rodada 4, 30/11/2026): a lista era cortada nas 100 primeiras — o PC com 101 filas do Windows e a impressora USB
    // recém-cadastrada na 101ª nunca recebia o trabalho dela (duas consultas devolviam zero). Agora vale a lista inteira, sem
    // repetidos, até `MAX_FILAS_DO_WINDOWS`, num parâmetro só (o tamanho não muda a consulta — um jsonb; o drizzle abre a lista
    // do JS em um parâmetro por item).
    const dispositivos = listaDeFilasDoWindows(agente.dispositivos);
    // Nome instalado no Windows do agente (Get-Printer). Lista vazia = nenhuma USB aqui.
    const instalada = dispositivos?.length
      ? sql`e.dispositivo in (select jsonb_array_elements_text(${JSON.stringify(dispositivos)}::jsonb))`
      : sql`false`;
    const filtroMaquina = !maquina || estacaoId
      ? sql``
      : dispositivos
        ? sql`and (e.conexao is distinct from 'local'
                   or e.agente_maquina = ${maquina}
                   or (e.agente_maquina is null
                       and ${instalada}))`
        : sql`and (e.conexao is distinct from 'local'
                   or e.agente_maquina = ${maquina}
                   or e.agente_maquina is null)`;
    // Impressoras que o agente NÃO quer agora: as que ele está imprimindo (cada impressora tem a
    // sua fila lá) e as "fora do ar" (disjuntor). Só ids válidos — o resto é descartado.
    const excluir = (Array.isArray(agente.excluir) ? agente.excluir : [])
      .filter((x) => typeof x === 'string' && /^[0-9a-f-]{36}$/i.test(x))
      .slice(0, 200);
    const filtroExcluir = excluir.length
      ? sql`and (j.equipamento_id is null or j.equipamento_id not in (${sql.join(excluir.map((x) => sql`${x}::uuid`), sql`, `)}))`
      : sql``;
    // IMP-R6-03 (auditoria da Impressão, rodada 6, 01/12/2026): o cupom gravado em ESC/POS para a bobina e a impressora que depois
    // passou a ser etiquetadora ZPL/EPL — a reserva o entregava assim mesmo e o PC mandava ESC/POS à Zebra/Argox. A capacidade
    // é conferida AGORA, antes de entregar: o que ela não imprime mais não é reservado e fica com ERRO e o motivo (o que fazer),
    // para o "Reimprimir" do painel mandar a uma impressora que serve (o cupom continua recuperável).
    const naoServe: any = await this.db.execute(sql`
      update impressao_job j
         set status = 'erro', claim_por = null, claim_ate = null, erro = ${MOTIVO_DO_QUE_NAO_SERVE}
        from equipamento e
       where e.id = j.equipamento_id
         and j.tenant_id = ${tenantId}
         and ((j.status = 'pendente' and (j.claim_ate is null or j.claim_ate < now()))
              or (j.status = 'enviando' and j.claim_ate < now()))
         and ${TRABALHO_QUE_NAO_SERVE}
         ${filtro}
         ${filtroEstacao}
         ${filtroMaquina}
      returning j.id`);
    const encerrados = (naoServe.rows ?? naoServe).length;
    if (encerrados) logImpressao.warn(`${encerrados} trabalho(s) numa impressora que não os imprime mais (etiquetadora) — com erro, para reimprimir em outra`);
    const r: any = await this.db.execute(sql`
      with alvo as (
        select j.id from impressao_job j
        left join equipamento e on e.id = j.equipamento_id
        where j.tenant_id = ${tenantId}
          and ((j.status = 'pendente' and (j.claim_ate is null or j.claim_ate < now()))
               or (j.status = 'enviando' and j.claim_ate < now()))
          and not ${TRABALHO_QUE_NAO_SERVE}
          ${filtro}
          ${filtroEstacao}
          ${filtroMaquina}
          ${filtroExcluir}
        order by j.criado_em asc
        limit ${limite}
        for update of j skip locked
      ),
      claimed as (
        update impressao_job
        -- A TENTATIVA desta reserva (IMP-R3-02, rodada 3): '<quem>#<16 letras>'. O PC devolve a marca em cada aviso e o
        -- servidor aceita só a transição dela (a resposta repetida ou atrasada de outra tentativa não vale).
        set status = 'enviando',
            claim_por = ${maquina ?? 'cloud'}::text || '#' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 16),
            claim_ate = now() + interval '120 seconds',
            -- IMP-R1-03 (conferência da rodada 2): o enviando com a reserva VENCIDA tem o resultado desconhecido (o papel
            -- pode ter saído e a confirmação se perdido) — volta com a marca de reimpressão, como no servidor da loja
            -- (edge/impressao-fila.mjs › SQL_RESERVAR). No SET, "status" é o valor de antes. Etiqueta sem marca; uma vez só.
            conteudo = case
              when status <> 'enviando' or conteudo like '@ETIQUETA%' or conteudo like '@CB *** REIMPRESS%' then conteudo
              else ${MARCA_REIMPRESSAO}::text || E'\\n' || '@C entrega anterior sem confirmação' || E'\\n' || conteudo
            end
        where id in (select id from alvo)
        returning id, equipamento_id, pedido_id, via, conteudo, tentativas, criado_em, vias, claim_por
      )
      select c.id, c.equipamento_id as "equipamentoId", c.pedido_id as "pedidoId",
             c.conteudo, c.tentativas, c.criado_em as "criadoEm", split_part(c.claim_por, '#', 2) as tentativa,
             e.conexao, e.host, e.porta, e.dispositivo, e.largura, e.codepage,
             -- DANFE, etiqueta e teste: UMA via (antes seguiam as vias gerais da impressora).
             -- As vias do JOB (regra do documento, mig 327) vencem as da impressora.
             case
               when c.vias is not null then c.vias
               when c.via = 'cliente' then coalesce(e.vias_cliente, e.vias)
               when c.via = 'producao' then coalesce(e.vias_producao, e.vias)
               when c.via in ('fiscal', 'etiqueta', 'teste') then 1
               else e.vias end as vias,
             e.ativo,
             e.nome as impressora, e.linguagem_etiqueta as linguagem
      from claimed c
      left join equipamento e on e.id = c.equipamento_id
      order by c.criado_em asc`);
    return (r.rows ?? r) as any[];
  }

  // Agentes vistos recentemente, por empresa: máquina → impressoras do Windows + quando.
  // Só serve para NÃO aprender a máquina errada quando duas máquinas têm uma impressora com o
  // MESMO nome (ex.: "ELGIN i8" nos dois caixas) — aí a primeira que imprimisse ficaria dona.
  // Em memória por processo, poucas linhas por loja; some sozinho em 10 min.
  private readonly agentesVistos = new Map<string, Map<string, { dispositivos: string[]; em: number }>>();

  registrarAgente(tenantId: string, maquina?: string | null, dispositivos?: string[] | null) {
    const m = maquina?.trim();
    if (!m || !Array.isArray(dispositivos)) return;
    let porMaquina = this.agentesVistos.get(tenantId);
    if (!porMaquina) this.agentesVistos.set(tenantId, (porMaquina = new Map()));
    // A MESMA lista que a fila usa (IMP-R4-04): o nome repetido na 101ª fila de outro caixa também impede fixar a máquina errada.
    porMaquina.set(m, { dispositivos: listaDeFilasDoWindows(dispositivos) ?? [], em: Date.now() });
    if (this.agentesVistos.size > 20_000) {
      const corte = Date.now() - 10 * 60_000;
      for (const [t, mm] of this.agentesVistos) {
        for (const [k, v] of mm) if (v.em < corte) mm.delete(k);
        if (!mm.size) this.agentesVistos.delete(t);
      }
    }
  }

  private nomeRepetidoEmOutraMaquina(tenantId: string, maquina: string, dispositivo: string) {
    const corte = Date.now() - 10 * 60_000;
    for (const [m, v] of this.agentesVistos.get(tenantId) ?? []) {
      if (m !== maquina && v.em >= corte && v.dispositivos.includes(dispositivo)) return true;
    }
    return false;
  }

  async marcarImpresso(tenantId: string, jobId: string, maquina?: string | null, estacaoId?: string | null, incerta?: unknown) {
    // IMP-R4-03 (auditoria da Impressão, rodada 4, 30/11/2026): a confirmação REPETIDA de um cupom já impresso (a resposta da 1ª
    // se perdeu e o agente reenviou) gravava de novo e passava pela saúde da impressora — zerava as falhas e tirava o aviso que a
    // falha de OUTRO cupom tinha posto nela (e trocava "sem resposta" por "pronta"). Agora só a 1ª confirmação (a TRANSIÇÃO para
    // impresso, na gravação) mexe na saúde; a repetição responde `repetido` (o recibo segue idempotente para o PC).
    const [job] = await this.db
      .update(impressaoJob)
      .set({ status: 'impresso', impressoEm: new Date(), claimPor: null, claimAte: null })
      .where(
        and(
          eq(impressaoJob.id, jobId),
          eq(impressaoJob.tenantId, tenantId),
          ne(impressaoJob.status, 'impresso'),
          estacaoId ? daEstacao(estacaoId, tenantId) : undefined,
        ),
      )
      .returning({ equipamentoId: impressaoJob.equipamentoId });
    if (!job) {
      const [ja] = await this.db
        .select({ status: impressaoJob.status })
        .from(impressaoJob)
        .where(and(eq(impressaoJob.id, jobId), eq(impressaoJob.tenantId, tenantId), estacaoId ? daEstacao(estacaoId, tenantId) : undefined));
      if (ja?.status === 'impresso') return { ok: true, repetido: true };
    }
    if (estacaoId && !job) throw new NotFoundException('Impressão não encontrada nas impressoras desta estação.');
    // Aprende a máquina dona da impressora USB na primeira impressão CONFIRMADA (mig 267) —
    // a loja não configura nada. Não aprende quando outra máquina tem o mesmo nome instalado.
    // A estação não aprende: a impressora dela já está no cadastro (`estacao_id`).
    await this.registrarEstadoImpressora(job?.equipamentoId ?? null, true, null);
    // IMP-R3-03 (rodada 3): o AGENTE entregou e a impressora não confirmou — saiu (não se repete), mas a impressora fica com o
    // aviso "confira a via" (`sem_resposta`), como a estação anota na batida; o próximo cupom certo dele tira o aviso.
    if (!estacaoId) await this.anotarEntregaDoAgente(job?.equipamentoId ?? null, incerta);
    const m = estacaoId ? undefined : maquina?.trim();
    if (m && job?.equipamentoId) {
      const [imp] = await this.db
        .select({ conexao: equipamento.conexao, dispositivo: equipamento.dispositivo, agenteMaquina: equipamento.agenteMaquina })
        .from(equipamento)
        .where(and(eq(equipamento.id, job.equipamentoId), eq(equipamento.tenantId, tenantId)));
      if (imp?.conexao === 'local' && !imp.agenteMaquina && imp.dispositivo) {
        if (this.nomeRepetidoEmOutraMaquina(tenantId, m, imp.dispositivo)) {
          logImpressao.warn(
            `impressora "${imp.dispositivo}" instalada em mais de um caixa — não fixei a máquina; renomeie uma delas no Windows`,
          );
        } else {
          await this.db
            .update(equipamento)
            .set({ agenteMaquina: m })
            .where(
              and(
                eq(equipamento.id, job.equipamentoId),
                eq(equipamento.tenantId, tenantId),
                isNull(equipamento.agenteMaquina),
              ),
            );
        }
      }
    }
    return { ok: true };
  }

  // `definitivo` = erro de CONFIGURAÇÃO (sem IP, sem nome no Windows): não adianta tentar de
  // novo — antes eram 5 rodadas em ~5 min até cair em 'erro'.
  // `parcial` (IMP-R1-07 da auditoria de Impressão, 28/11/2026): a estação/o agente imprimiu parte das vias e o resto falhou —
  // o cupom volta com a marca de reimpressão (o conjunto sai de novo, marcado, como o interrompido), contando a tentativa.
  async marcarErro(
    tenantId: string,
    jobId: string,
    erro?: string,
    definitivo = false,
    estacaoId?: string | null,
    parcial = false,
    maquina?: string | null,
    tentativaDoPc?: string | null,
  ) {
    const motivo = (erro ?? 'falha').slice(0, 400);
    // A estação só dá erro em impressão das impressoras dela.
    const dono = estacaoId ? sql` and ${daEstacao(estacaoId, tenantId)}` : sql``;
    // IMP-R1-04 (auditoria da Impressão, rodada 2, 29/11/2026): o erro ATRASADO de quem já perdeu a reserva reabria o trabalho
    // — o "impresso" que outra máquina confirmou voltava a "pendente" e saía de novo; e a reserva VIGENTE de outra máquina era
    // solta no meio da impressão.
    // Rodada 3 (IMP-R3-02 e IMP-R1-04, 30/11/2026): o erro só vale para o trabalho ainda RESERVADO (`enviando`) — o erro
    // reenviado (a resposta do 1º se perdeu) contava de novo a cada POST e esgotava as tentativas, e o erro tardio reabria o
    // erro DEFINITIVO que outro PC deu. Com a marca da tentativa (`tentativa`, o PC novo), só a reserva DAQUELA tentativa; sem
    // ela, só a reserva de quem manda (a estação, ou o agente que diz a máquina — o que vem antes do `#`). O agente antigo, que
    // não diz a máquina, segue valendo para qualquer reserva em curso. A reserva fica anotada depois do erro: a repetição da
    // mesma tentativa é reconhecida ("repetido") sem contar outra vez.
    const quem = estacaoId ? `estacao:${estacaoId}` : maquina?.trim() || null;
    const tentativa = quem ? tentativaDoAviso(tentativaDoPc) : null;
    // IMP-R1-04 (rodada 4, 30/11/2026 — instalação mista): o aviso no formato ANTIGO (sem a máquina) valia para qualquer reserva
    // em curso e soltava a de um agente IDENTIFICADO (B) no meio da impressão. Agora ele só vale para a reserva feita também sem
    // identificação (a do agente antigo, `cloud#…`, ou a anterior à marca, sem `claim_por`); a do identificado vence no prazo dela.
    const daTentativa = quem
      ? sql` and status = 'enviando' and ${daReserva(quem, tentativa)}`
      : sql` and status = 'enviando' and (claim_por is null or split_part(claim_por, '#', 1) = 'cloud')`;
    let r: any;
    if (definitivo) {
      r = await this.db.execute(sql`
        update impressao_job set tentativas = tentativas + 1, erro = ${motivo}, status = 'erro', claim_ate = null
         where id = ${jobId} and tenant_id = ${tenantId}${dono}${daTentativa}
        returning equipamento_id`);
    } else {
      // Auto-retry (P2): re-enfileira 'pendente' com backoff crescente (reusa claim_ate como "não
      // pegar antes de") até 5 rounds; depois 'erro' terminal (reimpressão manual). CASE atômico.
      r = await this.db.execute(sql`
        update impressao_job set
          tentativas = tentativas + 1,
          erro = ${motivo},
          status = case when tentativas + 1 < 5 then 'pendente' else 'erro' end,
          claim_ate = case when tentativas + 1 < 5 then now() + (interval '30 seconds' * (tentativas + 1)) else null end,
          conteudo = case
            when not ${parcial}::boolean or conteudo like '@ETIQUETA%' or conteudo like '@CB *** REIMPRESS%' then conteudo
            else ${MARCA_REIMPRESSAO}::text || E'\\n' || '@C cupom interrompido (parou no meio das vias)' || E'\\n' || conteudo
          end
        where id = ${jobId} and tenant_id = ${tenantId}${dono}${daTentativa}
        returning equipamento_id`);
    }
    const linha = (r.rows ?? r)[0];
    if (!linha) {
      // O trabalho existe (desta estação), mas já terminou ou está com outra máquina: o erro atrasado é ignorado — o
      // resultado que vale é o de quem tem a vez. Não existe: a estação recebe o 404 de sempre. A MESMA tentativa que já deu
      // o erro (a resposta se perdeu e o PC repetiu): reconhecida, sem contar de novo (IMP-R3-02).
      const ainda: any = await this.db.execute(sql`
        select status, claim_por from impressao_job where id = ${jobId} and tenant_id = ${tenantId}${dono}`);
      const atual = (ainda.rows ?? ainda)[0];
      if (atual && quem && tentativa && atual.status !== 'enviando' && atual.claim_por === `${quem}#${tentativa}`)
        return { ok: true, repetido: true };
      if (atual) return { ok: true, ignorado: true };
    }
    if (estacaoId && !linha) throw new NotFoundException('Impressão não encontrada nas impressoras desta estação.');
    await this.registrarEstadoImpressora(linha?.equipamento_id ?? null, false, motivo);
    return { ok: true };
  }

  /**
   * RENOVA A RESERVA antes de enviar (IMP-R2-10, conferência da rodada 2, 30/11/2026): a estação e o agente pedem isto antes da
   * 1ª via e a cada 60 s. Só renova o trabalho ainda `enviando`, com a reserva DESTE PC (`estacao:<id>` ou a máquina do agente)
   * e ainda VÁLIDA — a mesma regra do `SQL_RENOVAR` do servidor da loja. `{ ok: false }` = não é mais deste PC (venceu, outro
   * pegou, já terminou): ele não imprime. Responde sempre 200 — o 404 fica para o servidor antigo sem a rota.
   */
  async renovarReserva(tenantId: string, jobId: string, maquina?: string | null, estacaoId?: string | null, tentativaDoPc?: string | null) {
    if (!UUID_RE.test(String(jobId ?? ''))) return { ok: false };
    const quem = estacaoId ? `estacao:${estacaoId}` : maquina?.trim() || 'cloud';
    const dono = estacaoId ? sql` and ${daEstacao(estacaoId, tenantId)}` : sql``;
    // Rodada 3 (IMP-R3-02): com a marca, só a reserva DESTA tentativa (a mesma máquina que pegou o cupom de novo não renova a
    // reserva nova com o pedido da tentativa antiga).
    const r: any = await this.db.execute(sql`
      update impressao_job set claim_ate = now() + interval '120 seconds'
       where id = ${jobId} and tenant_id = ${tenantId} and status = 'enviando'
         and ${daReserva(quem, tentativaDoAviso(tentativaDoPc))} and claim_ate > now()${dono}
      returning id`);
    return { ok: (r.rows ?? r).length > 0 };
  }

  // Devolve o job à fila SEM gastar tentativa — o agente abriu o disjuntor da impressora e
  // estes esperavam a vez dela. Só um job que está reservado ('enviando').
  // Só quem RESERVOU devolve (claim_por = máquina do agente): um agente com defeito não pode
  // soltar o job que outro está imprimindo — ele seria repegado e sairia em dobro. Com a marca da tentativa (rodada 3), só a
  // reserva dela.
  async devolverJob(tenantId: string, jobId: string, maquina?: string | null, estacaoId?: string | null, tentativaDoPc?: string | null) {
    // A estação reserva como `estacao:<id>` (jobsPendentes): só ela devolve o que reservou.
    const quem = estacaoId ? `estacao:${estacaoId}` : maquina?.trim() || 'cloud';
    await this.db.execute(sql`
      update impressao_job set status = 'pendente', claim_por = null, claim_ate = null
       where id = ${jobId} and tenant_id = ${tenantId} and status = 'enviando'
         and ${daReserva(quem, tentativaDoAviso(tentativaDoPc))}`);
    return { ok: true };
  }

  // ESTAÇÃO (mig 324): o cupom PAROU NO MEIO (sem papel, tampa aberta, papel preso). Volta para a
  // fila sem gastar tentativa e com a marca de reimpressão no topo, uma vez só — a mesma regra do
  // servidor da loja (edge/impressao-fila.mjs › SQL_INTERROMPIDO). Etiqueta não leva marca (o
  // conteúdo dela começa com @ETIQUETA, que define o formato). Só a estação que reservou.
  async marcarInterrompido(tenantId: string, jobId: string, motivo: unknown, estacaoId: string, tentativaDoPc?: string | null) {
    const m = String(motivo ?? '').trim().slice(0, 80) || 'parou no meio';
    const tentativa = tentativaDoAviso(tentativaDoPc);
    const r: any = await this.db.execute(sql`
      update impressao_job set
         status = 'pendente', claim_ate = null, -- a reserva fica anotada: o aviso repetido da mesma tentativa é reconhecido
         erro = 'interrompido: ' || ${m}::text,
         conteudo = case
           when conteudo like '@ETIQUETA%' or conteudo like '@CB *** REIMPRESS%' then conteudo
           else ${MARCA_REIMPRESSAO}::text || E'\\n' || '@C cupom interrompido (' || ${m}::text || ')' || E'\\n' || conteudo
         end
       where id = ${jobId} and tenant_id = ${tenantId} and status = 'enviando'
         and ${daReserva(`estacao:${estacaoId}`, tentativa)} and ${daEstacao(estacaoId, tenantId)}
      returning id`);
    if (!(r.rows ?? r).length) {
      // O aviso repetido da MESMA tentativa (a resposta do 1º se perdeu): já valeu — reconhecido, sem 404 (rodada 3).
      const ainda: any = await this.db.execute(sql`
        select status, claim_por from impressao_job where id = ${jobId} and tenant_id = ${tenantId} and ${daEstacao(estacaoId, tenantId)}`);
      const atual = (ainda.rows ?? ainda)[0];
      if (atual && tentativa && atual.status !== 'enviando' && atual.claim_por === `estacao:${estacaoId}#${tentativa}`) return { ok: true, repetido: true };
      throw new NotFoundException('Impressão não encontrada nas impressoras desta estação.');
    }
    return { ok: true };
  }

  // ESTAÇÃO (mig 325): a batida de cada minuto — versão, nome do PC, as impressoras que o Windows
  // dele tem, e o que cada impressora DESTA estação respondeu (sem papel, tampa aberta…). Uma
  // gravação do sinal + UMA consulta para os estados (só das impressoras ligadas nela; o "desde
  // quando" só muda quando o estado muda). Nada disso sincroniza: é estado de operação.
  async batidaEstacao(tenantId: string, unidadeId: string | null, estacaoId: string, dto: any) {
    const texto = (v: unknown, max: number) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null);
    const impressoras = Array.isArray(dto?.impressoras)
      ? dto.impressoras.filter((s: unknown) => typeof s === 'string' && s.trim()).map((s: string) => s.trim().slice(0, 200)).slice(0, 50)
      : [];
    await this.db.execute(sql`
      insert into estacao_status (equipamento_id, tenant_id, unidade_id, versao, maquina, impressoras, visto_em)
      values (${estacaoId}, ${tenantId}, ${unidadeId}, ${texto(dto?.versao, 40)}, ${texto(dto?.maquina, 120)},
              ${JSON.stringify(impressoras)}::jsonb, now())
      on conflict (equipamento_id) do update set
         tenant_id = excluded.tenant_id, unidade_id = excluded.unidade_id, versao = excluded.versao,
         maquina = excluded.maquina, impressoras = excluded.impressoras, visto_em = now()`);
    const validos = (Array.isArray(dto?.estados) ? dto.estados : [])
      .filter(
        (x: any) =>
          x && typeof x.equipamentoId === 'string' && /^[0-9a-f-]{36}$/i.test(x.equipamentoId) &&
          (ESTADOS_IMPRESSORA as readonly string[]).includes(x.estado),
      )
      .slice(0, 50)
      .map((x: any) => ({ equipamento_id: x.equipamentoId, estado: x.estado, detalhe: texto(x.detalhe, 200) }));
    if (validos.length) {
      await this.db.execute(sql`
        insert into impressora_status as s (equipamento_id, tenant_id, unidade_id, estado, estado_em, estado_detalhe, atualizado_em)
        select e.id, e.tenant_id, e.unidade_id, x.estado, now(), x.detalhe, now()
          from jsonb_to_recordset(${JSON.stringify(validos)}::jsonb) as x(equipamento_id uuid, estado text, detalhe text)
          join equipamento e on e.id = x.equipamento_id
         where e.tenant_id = ${tenantId} and e.estacao_id = ${estacaoId}::uuid
        on conflict (equipamento_id) do update set
           estado_em      = case when s.estado is distinct from excluded.estado then now() else s.estado_em end,
           estado         = excluded.estado,
           estado_detalhe = excluded.estado_detalhe,
           atualizado_em  = now()`);
    }
    // As impressoras ligadas nesta estação — o painel do PC mostra cada uma, mesmo antes do
    // primeiro cupom (teste, pausar). Só o que a estação precisa para imprimir; nada de token.
    // IMP-R6-06 (rodada 6): com o que o "Testar" do ícone precisa para escolher o documento como o painel e o Mister (a etiquetadora
    // recebe a etiqueta de teste): o que cada uma faz e o modelo da etiqueta da empresa (`modeloEtiqueta`, o mesmo do painel).
    const r: any = await this.db.execute(sql`
      select e.id, e.nome, e.conexao, e.host, e.porta, e.dispositivo, e.largura, e.codepage,
             e.linguagem_etiqueta as linguagem, e.faz_etiqueta as "fazEtiqueta", e.faz_cupom as "fazCupom",
             e.faz_producao as "fazProducao"
        from equipamento e
       where e.tenant_id = ${tenantId} and e.estacao_id = ${estacaoId}::uuid
         and e.tipo = 'impressora' and e.ativo
       order by e.nome`);
    return { ok: true, impressoras: r.rows ?? r, modeloEtiqueta: await this.modeloDaEtiqueta(tenantId) };
  }

  // ===== Fila ANTIGA da estação (mig 326, decisão do dono 15/10/2026) =====
  // Cupom com mais de 10 min (a impressora ou o PC ficou fora) não sai sozinho: o painel da estação
  // mostra a lista e quem está no PC decide — imprimir (todos ou os escolhidos) ou descartar.
  // A ÚLTIMA lista da fila antiga que cada estação LEU (IMP-R2-04, rodada 3): a estação antiga manda "todos" sem os ids — o
  // servidor relia a lista NA HORA da confirmação e, com uma liberação no meio, o lote mudava e o 101º (que ninguém viu) entrava.
  // Em memória do processo, por estação (poucas por loja); vale 15 min. Criado sob demanda (o serviço montado sem construtor
  // nos testes não roda os inicializadores de campo).
  private listaLidaDaEstacao?: Map<string, { ids: string[]; em: number }>;
  private get listasLidas() {
    return (this.listaLidaDaEstacao ??= new Map());
  }

  async retidosDaEstacao(tenantId: string, estacaoId: string) {
    const r: any = await this.db.execute(sql`
      select j.id, j.equipamento_id as "equipamentoId", e.nome as impressora, j.via,
             j.criado_em as "criadoEm", left(j.conteudo, 600) as conteudo
        from impressao_job j join equipamento e on e.id = j.equipamento_id
       where j.tenant_id = ${tenantId} and e.estacao_id = ${estacaoId}::uuid
         and j.liberado_em is null
         and j.criado_em < now() - make_interval(mins => ${MINUTOS_FILA_ANTIGA})
         and (j.status = 'pendente' or (j.status = 'enviando' and j.claim_ate < now()))
       order by j.criado_em asc
       limit 100`);
    const lista = (r.rows ?? r).map((x: any) => ({
      id: x.id,
      equipamentoId: x.equipamentoId,
      impressora: x.impressora,
      via: x.via,
      criadoEm: x.criadoEm,
      resumo: resumoDoCupom(x.conteudo),
    }));
    this.listasLidas.set(`${tenantId}:${estacaoId}`, { ids: lista.map((x: any) => String(x.id)), em: Date.now() });
    if (this.listasLidas.size > 5_000) this.listasLidas.delete(this.listasLidas.keys().next().value as string);
    return lista;
  }

  /** `imprimir` libera (sai na hora); `descartar` tira da fila (situação `descartado`). Sem `ids`: imprimir = os 100 da lista lida; descartar = 409. */
  async decidirRetidos(tenantId: string, estacaoId: string, dto: any) {
    const acao = dto?.acao;
    if (acao !== 'imprimir' && acao !== 'descartar') throw new BadRequestException('Ação inválida: imprimir ou descartar.');
    let ids = Array.isArray(dto?.ids)
      ? dto.ids.filter((x: unknown) => typeof x === 'string' && /^[0-9a-f-]{36}$/i.test(x)).slice(0, 200)
      : null;
    // DESCARTAR sem ids = os cupons que a lista da estação mostra (os 100 mais antigos — `retidosDaEstacao`), nunca a fila
    // inteira: a pergunta dizia "descartar 100" e o servidor descartava 101 (IMP-R2-04 da auditoria da Impressão, rodada 2).
    // A estação nova manda os ids da lista; esta regra vale para a que ainda não foi atualizada.
    // IMPRIMIR sem ids também (DP-1 da conferência da rodada 2, 30/11/2026): o "Imprimir todos" liberava a fila antiga INTEIRA —
    // o 101º, o 300º e os que entraram depois da leitura —, o risco que a fila antiga existe para evitar.
    // Rodada 3 (IMP-R2-04, 30/11/2026): "a lista que a estação mostra" é a que ela LEU por último (`listaLidaDaEstacao`), não uma
    // releitura na hora — com uma liberação no meio, a releitura trazia o 101º que ninguém viu. Sem a lista lida (o servidor
    // reiniciou, passou de 15 min): recusa e pede para abrir a lista de novo.
    // Rodada 4 (IMP-R2-04, 30/11/2026): nem a lista LIDA basta para DESCARTAR — a estação relê a cada 30 s e, com a confirmação
    // aberta, a releitura trocava a lista: o descarte sem ids levava o 101º que o diálogo não mostrava. Descartar (o que não
    // volta) só com os ids que o diálogo mostrou; a estação antiga (sem ids) recebe a recusa que pede para atualizar.
    if (!ids && acao === 'descartar')
      throw new ConflictException(
        'Para descartar, este PC precisa mandar os cupons que a lista mostrou: atualize a estação de impressão (ou descarte um a um).',
      );
    if (!ids) {
      const lida = this.listasLidas.get(`${tenantId}:${estacaoId}`);
      if (!lida || Date.now() - lida.em > 15 * 60_000)
        throw new ConflictException('Atualize a lista da fila antiga e decida de novo (a lista que este PC mostra é antiga).');
      ids = lida.ids;
    }
    if (!ids.length) return { feitos: 0 };
    const soEstes = sql`and j.id in (${sql.join(ids.map((x: string) => sql`${x}::uuid`), sql`, `)})`;
    // O liberado que estava `enviando` com a reserva vencida (o papel pode ter saído e a confirmação se perdido) sai com a marca
    // de reimpressão — como na reserva (IMP-R1-03). Etiqueta sem marca; uma vez só. No SET, "status" é o valor de antes.
    const efeito =
      acao === 'imprimir'
        ? sql`liberado_em = now(), status = 'pendente', claim_ate = null, claim_por = null,
              conteudo = case
                when j.status <> 'enviando' or j.conteudo like '@ETIQUETA%' or j.conteudo like '@CB *** REIMPRESS%' then j.conteudo
                else ${MARCA_REIMPRESSAO}::text || E'\\n' || '@C entrega anterior sem confirmação' || E'\\n' || j.conteudo
              end`
        : sql`status = 'descartado', erro = 'descartado na estação (fila antiga)', claim_ate = null, claim_por = null`;
    const r: any = await this.db.execute(sql`
      update impressao_job j set ${efeito}
        from equipamento e
       where e.id = j.equipamento_id and j.tenant_id = ${tenantId} and e.estacao_id = ${estacaoId}::uuid
         and j.liberado_em is null
         and j.criado_em < now() - make_interval(mins => ${MINUTOS_FILA_ANTIGA})
         and (j.status = 'pendente' or (j.status = 'enviando' and j.claim_ate < now()))
         ${soEstes}
      returning j.id`);
    const feitos: string[] = (r.rows ?? r).map((x: any) => String(x.id));
    // Liberado continua 'pendente' (o gatilho só avisa quando a situação MUDA): acorda a espera da
    // estação na hora, em vez de no fim dela (até 25 s).
    if (acao === 'imprimir' && feitos.length) {
      await this.db.execute(sql`select pg_notify('impressao_nova', ${feitos[0]})`).catch(() => undefined);
    }
    if (feitos.length) {
      await this.auditoria
        .registrar({
          tenantId,
          atorId: null,
          atorPerfil: 'estacao',
          tipo: 'config',
          acao: acao === 'imprimir' ? 'liberou_fila_antiga' : 'descartou_fila_antiga',
          entidadeTipo: 'equipamento',
          entidadeId: estacaoId,
          origem: 'terminal',
          detalhe: { quantos: feitos.length, ids: feitos.slice(0, 50) },
        })
        .catch((e: any) => logImpressao.warn(`auditoria da fila antiga falhou: ${e?.message ?? e}`));
    }
    return { feitos: feitos.length };
  }

  // Estado da impressora (mig 269) — última impressão certa, última falha, falhas seguidas. É o
  // mesmo registro que o worker do servidor local grava no banco dele. Best-effort.
  private async registrarEstadoImpressora(equipamentoId: string | null, saiu: boolean, erro: string | null) {
    if (!equipamentoId) return;
    try {
      await this.db.execute(sql`
        insert into impressora_status as s
               (equipamento_id, tenant_id, unidade_id, ultimo_ok_em, ultima_falha_em, ultimo_erro, falhas_seguidas, atualizado_em)
        select e.id, e.tenant_id, e.unidade_id,
               case when ${saiu} then now() end,
               case when ${saiu} then null else now() end,
               case when ${saiu} then null else ${erro ?? 'falha'}::text end,
               case when ${saiu} then 0 else 1 end,
               now()
          from equipamento e where e.id = ${equipamentoId}
        on conflict (equipamento_id) do update set
           ultimo_ok_em    = coalesce(excluded.ultimo_ok_em, s.ultimo_ok_em),
           ultima_falha_em = coalesce(excluded.ultima_falha_em, s.ultima_falha_em),
           ultimo_erro     = case when ${saiu} then s.ultimo_erro else excluded.ultimo_erro end,
           falhas_seguidas = case when ${saiu} then 0 else s.falhas_seguidas + 1 end,
           atualizado_em   = now()`);
    } catch {
      /* banco sem a mig 269: segue sem o estado */
    }
  }

  // A entrega incerta do AGENTE (IMP-R3-03): `incerta` (texto) → `sem_resposta` com o detalhe; o cupom certo seguinte tira só o
  // aviso que ESTA regra pôs. A impressora da estação não passa aqui (o estado dela vem da batida). Best-effort.
  private async anotarEntregaDoAgente(equipamentoId: string | null, incerta: unknown) {
    if (!equipamentoId) return;
    const detalhe = typeof incerta === 'string' && incerta.trim() ? incerta.trim().slice(0, 200) : null;
    try {
      if (detalhe) {
        await this.db.execute(sql`
          insert into impressora_status as s (equipamento_id, tenant_id, unidade_id, estado, estado_em, estado_detalhe, atualizado_em)
          select e.id, e.tenant_id, e.unidade_id, 'sem_resposta', now(), ${detalhe}::text, now()
            from equipamento e where e.id = ${equipamentoId} and e.estacao_id is null
          on conflict (equipamento_id) do update set
             estado_em = case when s.estado is distinct from 'sem_resposta' then now() else s.estado_em end,
             estado = 'sem_resposta', estado_detalhe = excluded.estado_detalhe, atualizado_em = now()`);
      } else {
        await this.db.execute(sql`
          update impressora_status set estado = 'pronta', estado_em = now(), estado_detalhe = null, atualizado_em = now()
           where equipamento_id = ${equipamentoId} and estado = 'sem_resposta'
             and equipamento_id in (select id from equipamento where estacao_id is null)`);
      }
    } catch {
      /* banco sem a mig 324: segue sem o estado */
    }
  }

  // AVISOS DE ROTEAMENTO (rede com 2+ lojas): produtos de produção cujo setor é de OUTRA loja e
  // que, nesta loja, não têm setor de mesmo nome — a via deles cai na impressora padrão da loja
  // (`setorNaLoja`). Sem este aviso, renomear "Cozinha" para "Cozinha Central" numa loja mudaria
  // o destino sem ninguém saber. Usuário com loja vê só a dele.
  async avisosRoteamento(tenantId: string, unidadeId: string | null = null) {
    const r: any = await this.db.execute(sql`
      select u.id as "unidadeId", u.nome as loja, p.id as "produtoId", p.nome as produto,
             s.nome as setor
        from produto p
        join setor s on s.id = p.setor_producao_id and s.unidade_id is not null
        join unidade u on u.tenant_id = p.tenant_id and u.id <> s.unidade_id
                      and u.deleted_at is null -- (unidade NÃO tem coluna ativo — era 500 em todo lugar)
       where p.tenant_id = ${tenantId} and p.vai_para_producao and p.ativo is not false
         ${unidadeId ? sql`and u.id = ${unidadeId}` : sql``}
         and not exists (
           select 1 from setor x
            where x.tenant_id = p.tenant_id and x.unidade_id = u.id and x.deleted_at is null
              and lower(btrim(x.nome)) = lower(btrim(s.nome)))
       order by u.nome, s.nome, p.nome
       limit 200`);
    return r.rows ?? r;
  }

  // Estado das impressoras para o painel: da loja do usuário (ou todas, sem loja). Só leitura.
  //  • última impressão certa / sem responder (impressora_status, mig 269);
  //  • FILA PARADA: quantos tickets esperam e desde quando — mostra o que o estado não mostra
  //    (disjuntor aberto há 20 min; impressora USB de um caixa desligado, que ninguém tentou);
  //  • loja com SERVIDOR LOCAL: a fila e o estado vivem lá. A nuvem usa a saúde mais recente que
  //    o servidor enviou (edge_status.saude) — antes a tela da nuvem ficava vazia para essas lojas.
  async estadoImpressoras(tenantId: string, unidadeId: string | null = null) {
    let base: any[];
    try {
      const r: any = await this.db.execute(sql`
        select e.id, e.nome, e.unidade_id as "unidadeId", s.ultimo_ok_em as "ultimoOkEm",
               s.ultima_falha_em as "ultimaFalhaEm", s.ultimo_erro as "ultimoErro",
               coalesce(s.falhas_seguidas, 0) as "falhasSeguidas",
               (s.falhas_seguidas > 0 and (s.ultimo_ok_em is null or s.ultima_falha_em > s.ultimo_ok_em)) as "semResponder",
               s.estado, s.estado_detalhe as "estadoDetalhe", s.estado_em as "estadoEm", e.estacao_id as "estacaoId",
               f.pendentes, f.mais_antigo as "maisAntigoEm"
          from equipamento e
          left join impressora_status s on s.equipamento_id = e.id
          left join lateral (
            select count(*)::int as pendentes, min(j.criado_em) as mais_antigo
              from impressao_job j
             where j.equipamento_id = e.id and j.status in ('pendente', 'enviando')
          ) f on true
         where e.tenant_id = ${tenantId} and e.tipo = 'impressora' and e.ativo
           ${unidadeId ? sql`and (e.unidade_id = ${unidadeId} or e.unidade_id is null)` : sql``}
         order by e.nome`);
      base = (r.rows ?? r).map((x: any) => ({
        ...x,
        semResponder: !!x.semResponder,
        pendentes: Number(x.pendentes ?? 0),
        origem: 'nuvem',
      }));
    } catch (e: any) {
      // IMP-R1-25 (auditoria da Impressão, rodada 3, 30/11/2026): QUALQUER falha virava "lista vazia" com sucesso — a leitura
      // presa atrás de uma trava (o prazo de 150 ms estourava) devolvia [] e a tela trocava o mapa por "sem estado" como se fosse
      // uma leitura boa. Só o banco SEM a tabela/coluna (mig 269/324) é "nada a mostrar"; o resto é "não li agora" (503, com log
      // — V11): a tela fica com a última leitura boa.
      if (e?.code === '42P01' || e?.code === '42703') return [];
      logImpressao.warn(`estado das impressoras: a leitura falhou (${e?.code ? `[${e.code}] ` : ''}${e?.message ?? e})`);
      throw new ServiceUnavailableException('Não consegui ler o estado das impressoras agora. Tente de novo em instantes.');
    }
    if (ehServidorLocal()) return base;
    // Saúde recente dos servidores locais da empresa (da loja, se o usuário tem loja).
    let saudes: any[] = [];
    try {
      const r: any = await this.db.execute(sql`
        select saude from edge_status
         where tenant_id = ${tenantId} and recebido_em >= now() - interval '10 minutes'
           ${unidadeId ? sql`and (unidade_id = ${unidadeId} or unidade_id is null)` : sql``}`);
      // Uma saúde ilegível (texto que não é JSON) fica de fora sozinha — não vira "não li" da tela inteira.
      const lida = (s: any) => {
        try {
          return typeof s === 'string' ? JSON.parse(s) : s;
        } catch {
          return null;
        }
      };
      saudes = (r.rows ?? r).map((x: any) => lida(x.saude)).filter(Boolean);
    } catch (e: any) {
      // IMP-R1-25 (rodada 4, 30/11/2026): QUALQUER falha aqui era "sem servidor da loja" — presa atrás de uma trava de 100 ms, a
      // leitura da saúde estourava o prazo e a resposta saía 200 SEM o alerta da impressora (com → sem → com, a cada leitura).
      // Só a base sem a tabela/coluna (42P01/42703 — a que não guarda a saúde) fica com o que a nuvem sabe; o resto é "não li"
      // (503, com log — V37/V11): a tela guarda a última leitura boa.
      if (e?.code !== '42P01' && e?.code !== '42703') {
        logImpressao.warn(`estado das impressoras: a saúde do servidor da loja não foi lida (${e?.code ? `[${e.code}] ` : ''}${e?.message ?? e})`);
        throw new ServiceUnavailableException('Não consegui ler o estado das impressoras agora. Tente de novo em instantes.');
      }
    }
    if (!saudes.length) return base;
    const porId = new Map(base.map((x) => [x.id, x]));
    for (const sd of saudes) {
      for (const f of Array.isArray(sd.filaPorImpressora) ? sd.filaPorImpressora : []) {
        const x = porId.get(f.id);
        if (x) Object.assign(x, { pendentes: Number(f.pendentes ?? 0), maisAntigoEm: f.maisAntigoEm ?? null, origem: 'servidor_local' });
      }
      for (const m of Array.isArray(sd.impressorasSemResponder) ? sd.impressorasSemResponder : []) {
        const x = m.id ? porId.get(m.id) : base.find((b) => b.nome === m.nome);
        if (x) Object.assign(x, { semResponder: true, ultimaFalhaEm: m.desde ?? null, ultimoErro: m.erro ?? null, origem: 'servidor_local' });
      }
      // O que a impressora RESPONDEU (mig 324): sem papel, tampa aberta, papel preso…
      for (const a of Array.isArray(sd.impressorasComAviso) ? sd.impressorasComAviso : []) {
        const x = a.id ? porId.get(a.id) : null;
        if (x) Object.assign(x, { estado: a.estado ?? null, estadoDetalhe: a.detalhe ?? null, estadoEm: a.desde ?? null, origem: 'servidor_local' });
      }
    }
    return base;
  }

  // Fila recente para o painel (status + impressora). Gestor logado. Usuário com loja vê só a
  // fila DELA (e os jobs sem loja) — antes o gerente da loja A via a fila da loja B.
  //
  // O que PEDE AÇÃO não divide limite com o histórico: vêm TODAS as que estão na fila e as que
  // falharam (o expurgo já as limita no tempo; teto de segurança de `LIMITE_VIVAS`), mais as
  // `limite` impressas mais recentes. Eram "as 40 mais recentes de qualquer situação": num dia de
  // movimento, a que falhou saía do painel atrás de 40 impressões e não dava mais para reimprimir.
  //
  // IMP-R4-12 (auditoria da Impressão, rodada 4, 30/11/2026): "o que pede ação" eram as 300 mais recentes que NÃO estavam
  // impressas — os DESCARTADOS da fila antiga da estação entravam nelas; 300 descartes recentes tiravam o cupom com erro do
  // painel ("nenhuma falha", nenhum "Reimprimir"). Agora pede ação = na fila (pendente/enviando) ou com erro; os descartados vão
  // ao histórico, como as impressas (os `limite` mais recentes). Os totais REAIS de cada situação vêm de `totaisDaFila` (a tela
  // diz "mostrando N de M" quando o que pede ação passa do teto). `versao` (IMP-R3-01, rodada 4): a versão de cada trabalho, que o
  // "Reimprimir" devolve.
  async filaRecente(tenantId: string, unidadeId: string | null = null, limite = 40) {
    // IMP-R6-11 (rodada 6): os grupos lidos no MESMO retrato do banco (`fila-do-painel.ts`) — nunca o mesmo id em dois grupos.
    return this.db.transaction((tx: any) => lerFilaRecente(tx, tenantId, unidadeId, limite), RETRATO_DO_PAINEL);
  }

  /** Os totais REAIS de cada situação da fila (IMP-R4-12), com o mesmo filtro de loja do painel — uma consulta só. */
  async totaisDaFila(tenantId: string, unidadeId: string | null = null) {
    return lerTotaisDaFila(this.db, tenantId, unidadeId);
  }

  /**
   * A lista do painel E os totais no MESMO retrato do banco (IMP-R6-11, auditoria da Impressão, rodada 6, 01/12/2026): o painel
   * lia os grupos em consultas separadas e os totais depois — um "Reimprimir" ou a falha que o PC informou entre duas leituras
   * dava a lista vazia com "1 na fila" nos totais, ou o mesmo id como "enviando" e como "erro". Agora tudo numa transação
   * `repeatable read` só de leitura; os tetos de cada situação e o filtro de loja continuam os mesmos.
   */
  async filaComTotais(tenantId: string, unidadeId: string | null = null, limite = 40) {
    return this.db.transaction(
      async (tx: any) => ({
        itens: await lerFilaRecente(tx, tenantId, unidadeId, limite),
        totais: await lerTotaisDaFila(tx, tenantId, unidadeId),
      }),
      RETRATO_DO_PAINEL,
    );
  }

  // P4 — expurgo da fila de impressão (não cresce pra sempre). Roda no backend da NUVEM E no do
  // EDGE — cada um limpa a SUA fila local (impressao_job é por-banco). Mantém 'impresso' 3 dias
  // (histórico do painel), 'erro' e 'descartado' (fila antiga, mig 326) 14 dias (diagnóstico) e
  // órfãos 'pendente'/'enviando' 2 dias.
  // ONDE RODA: nos DOIS lados (ERR-075) — a fila de impressão é de cada banco; cada um limpa a sua.
  // IMP-R1-22 (auditoria de Impressão, 28/11/2026): o cupom RETIDO da estação (a fila antiga, mig 326 — impressora de uma
  // estação, ainda não liberado) espera a decisão de quem está no PC (imprimir ou descartar); a regra dos 2 dias o apagava
  // calado — a loja fechada no fim de semana voltava com o painel vazio. Agora ele fica até a decisão, com um teto de 30 dias
  // (a estação que sumiu de vez não segura a fila para sempre).
  @Cron('17 4 * * *')
  async expurgarFilaImpressao() {
    try {
      const r: any = await this.db.execute(sql`
        delete from impressao_job j
        where (j.status = 'impresso' and j.impresso_em < now() - interval '3 days')
           or (j.status in ('erro', 'descartado') and j.criado_em < now() - interval '14 days')
           -- IMP-R2-03 (rodada 2, 29/11/2026): o cupom antigo LIBERADO agora (imprimir na estação) tem o prazo contado da
           -- liberação, não da criação — antes ele saía da fila no corte do dia enquanto a estação o imprimia, e a
           -- confirmação não achava mais o trabalho. E a reserva VIGENTE (alguém imprimindo agora) nunca é apagada.
           or (j.status in ('pendente', 'enviando')
               and not (j.status = 'enviando' and j.claim_ate > now())
               and (j.liberado_em < now() - interval '2 days'
                    or (j.liberado_em is null and j.criado_em < now() - interval '2 days'
                        and (j.criado_em < now() - interval '30 days'
                             or not exists (select 1 from equipamento e where e.id = j.equipamento_id and e.estacao_id is not null)))))`);
      const n = Number(r.rowCount ?? r.rows?.length ?? 0);
      if (n) logImpressao.log(`expurgo: ${n} jobs antigos removidos da fila`);
    } catch (e: any) {
      logImpressao.warn(`expurgo falhou: ${e?.message ?? e}`);
    }
  }

  // O modelo da etiqueta da empresa (o padrão) — o tamanho que a etiquetadora usa. Sem modelo salvo, ou numa base sem a tabela, o
  // padrão do montador (40x40). Só leitura.
  private async modeloDaEtiqueta(tenantId: string): Promise<any | null> {
    try {
      const r: any = await this.db.execute(sql`
        select tamanho, campos, codigo_tipo as "codigoTipo", modelo
          from etiqueta_template where tenant_id = ${tenantId} and padrao limit 1`);
      return (r.rows ?? r)[0] ?? null;
    } catch (e: any) {
      if (e?.code === '42P01' || e?.code === '42703') return null;
      throw e;
    }
  }

  // Enfileira uma página de teste para a impressora (botão do painel). O worker
  // do edge converte o texto em ESC/POS e imprime — valida IP/porta/papel na hora.
  async enfileirarTeste(tenantId: string, equipamentoId: string) {
    // F10 — com edge ativo, a impressora está na LAN (a nuvem não a alcança direto).
    // Em vez de um aviso morto, dispara um COMANDO REMOTO: o servidor local recebe no
    // próximo ciclo e imprime um teste em TODAS as impressoras configuradas nele. Sem
    // sincronizar impressao_job/equipamento — reusa o canal edge_comando (mesmo do
    // rollback). O `equipamentoId` clicado é ignorado (a config de impressora vive no
    // edge; a nuvem não tem os ids dele) — testa todas, que é o que valida "imprime?".
    // A loja da impressora clicada vem primeiro (IMP-R1-11): o servidor ativo de OUTRA filial não desvia o teste desta.
    const [clicada] = await this.db
      .select({
        unidadeId: equipamento.unidadeId,
        tipo: equipamento.tipo,
        nome: equipamento.nome,
        fazEtiqueta: equipamento.fazEtiqueta,
        fazCupom: equipamento.fazCupom,
        fazProducao: equipamento.fazProducao,
        linguagemEtiqueta: equipamento.linguagemEtiqueta,
      })
      .from(equipamento)
      .where(and(eq(equipamento.tenantId, tenantId), eq(equipamento.id, equipamentoId)));
    // IMP-R4-11 (rodada 4): a impressora DEDICADA a etiquetas (ZPL/EPL, ou a de bobina que só faz etiqueta) recebe uma ETIQUETA de
    // teste — antes ia o texto de cupom em ESC/POS e a resposta dizia "enviado" (`fila-impressao-regras.ts`).
    const etiqueta = clicada?.tipo === 'impressora' && ehDeEtiqueta(clicada) ? etiquetaDeTeste(await this.modeloDaEtiqueta(tenantId), clicada, hojeISO()) : null;
    if (await edgeAtivo(this.db, tenantId, clicada?.unidadeId ?? null)) {
      if (etiqueta) {
        // Para o servidor da loja, pelo comando "imprimir" (o mesmo da etiqueta de validade feita na nuvem): ele grava o trabalho na
        // fila dele e o worker imprime pela linguagem da impressora. O "testar_impressora" monta o teste de cupom lá.
        await enfileirarComandoEdge(this.db, tenantId, 'imprimir', {
          unidadeId: clicada?.unidadeId ?? null,
          solicitadoPor: 'nuvem',
          dados: { equipamentoId, via: 'teste', conteudo: etiqueta, comandaId: null, pedidoId: null },
        });
        return {
          ok: true,
          edge: true,
          etiqueta: true,
          aviso: 'Servidor local ativo — enviei uma etiqueta de teste desta impressora para ele. Ela sai em alguns segundos.',
        };
      }
      // Vai para o servidor da LOJA da impressora clicada (mig 269) — antes ia para a empresa e
      // quem buscava primeiro testava (numa rede com duas lojas, podia ser a outra).
      await enfileirarComandoEdge(this.db, tenantId, 'testar_impressora', {
        unidadeId: clicada?.unidadeId ?? null,
        solicitadoPor: 'nuvem',
        dados: { equipamentoId }, // só a impressora clicada (antes testava todas da loja)
      });
      return {
        ok: true,
        edge: true,
        aviso:
          'Servidor local ativo — enviei o teste desta impressora para ele. ' +
          'O papel sai em alguns segundos (no próximo ciclo do servidor).',
      };
    }
    const [imp] = await this.db
      .select({
        unidadeId: equipamento.unidadeId,
        nome: equipamento.nome,
        host: equipamento.host,
        porta: equipamento.porta,
        largura: equipamento.largura,
      })
      .from(equipamento)
      .where(
        and(
          eq(equipamento.tenantId, tenantId),
          eq(equipamento.id, equipamentoId),
          eq(equipamento.tipo, 'impressora'),
        ),
      );
    if (!imp) throw new NotFoundException('Impressora não encontrada');
    if (etiqueta) {
      const [jobEtq] = await this.db
        .insert(impressaoJob)
        .values({ tenantId, unidadeId: imp.unidadeId ?? null, equipamentoId, pedidoId: null, via: 'teste', conteudo: etiqueta })
        .returning({ id: impressaoJob.id });
      return { ok: true, jobId: jobEtq.id, etiqueta: true };
    }
    const linha = '-'.repeat(Number(imp.largura) === 58 ? 32 : 48);
    const conteudo = [
      '*** TESTE REGEM ***',
      linha,
      `Impressora: ${imp.nome}`,
      `IP: ${imp.host ?? '(sem IP)'}:${imp.porta ?? 9100}`,
      `Largura: ${imp.largura ?? 80}mm`,
      dataHoraNoFuso(),
      linha,
      'Se leu isto, a impressora esta OK.',
    ].join('\n');
    const [job] = await this.db
      .insert(impressaoJob)
      .values({
        tenantId,
        unidadeId: imp.unidadeId ?? null,
        equipamentoId,
        pedidoId: null,
        via: 'teste',
        conteudo,
      })
      .returning();
    return { ok: true, jobId: job.id };
  }

  // Reenfileira um job com erro (gestor). `equipamentoId` opcional ("Imprimir em…")
  // reroteia o job para outra impressora com alvo válido (mig 167).
  // IMP-R3-01 (auditoria da Impressão, rodada 3, 30/11/2026): a reimpressão aceitava QUALQUER situação — dois gestores com o
  // diálogo do mesmo cupom com erro aberto: o 1º reimprimia; o 2º confirmava o diálogo antigo com o cupom já com o agente A
  // (`enviando`) ou logo depois de impresso, e o trabalho voltava a `pendente` — B pegava o MESMO cupom e saía em dobro. Agora só
  // o ERRO que a pessoa viu: a situação `erro` e, quando a tela manda, o número de tentativas que ela mostrava. Mudou → 409
  // ("outro operador já retomou"), e a tela relê a fila.
  async reimprimir(
    tenantId: string,
    jobId: string,
    equipamentoId?: string | null,
    unidadeId: string | null = null,
    visto: { tentativas?: unknown; versao?: unknown } | null = null,
  ) {
    // A loja do trabalho vem PRIMEIRO (IMP-R1-11 da auditoria da Impressão, 28/11/2026): a pergunta "a empresa tem servidor
    // ativo?" fazia o servidor da filial A barrar a reimpressão da filial B, que imprime pela nuvem.
    const [jobLoja] = await this.db
      .select({
        unidadeId: impressaoJob.unidadeId,
        // O documento e a impressora de agora (IMP-R5-01): a reimpressão confere se o destino imprime este documento.
        via: impressaoJob.via,
        equipamentoId: impressaoJob.equipamentoId,
        inicio: sql<string>`left(${impressaoJob.conteudo}, 9)`,
      })
      .from(impressaoJob)
      .where(and(eq(impressaoJob.id, jobId), eq(impressaoJob.tenantId, tenantId)));
    // F10 — com o servidor da LOJA DO TRABALHO ativo, a reimpressão é feita por ele (evita job órfão).
    if (await edgeAtivo(this.db, tenantId, jobLoja?.unidadeId ?? null)) {
      return { ok: false, edge: true, aviso: 'Esta loja usa servidor local (edge). Reimprima pelo servidor local.' };
    }
    const set: {
      status: string;
      erro: null;
      claimPor: null;
      claimAte: null;
      tentativas: number;
      equipamentoId?: string;
    } = {
      status: 'pendente',
      erro: null,
      claimPor: null,
      claimAte: null,
      // Reimprimir recomeça a contagem: antes o job voltava com as 5 tentativas gastas e, na
      // primeira falha, ia direto para 'erro' sem as novas tentativas com espera.
      tentativas: 0,
    };
    let escolhida: { nome: string | null; linguagemEtiqueta: string | null } | null = null;
    if (equipamentoId) {
      const [imp] = await this.db
        .select({
          id: equipamento.id,
          nome: equipamento.nome,
          conexao: equipamento.conexao,
          host: equipamento.host,
          dispositivo: equipamento.dispositivo,
          linguagemEtiqueta: equipamento.linguagemEtiqueta,
        })
        .from(equipamento)
        .where(
          and(
            eq(equipamento.id, equipamentoId),
            eq(equipamento.tenantId, tenantId),
            eq(equipamento.tipo, 'impressora'),
            eq(equipamento.ativo, true),
          ),
        );
      if (!imp) throw new NotFoundException('Impressora não encontrada');
      if (!this.alvoValido(imp))
        throw new BadRequestException('Impressora sem alvo — configure o IP (rede) ou o nome no Windows (local).');
      // "Imprimir em…" só para impressora da loja do job.
      await garantirImpressoraDaLoja(this.db, tenantId, imp.id, jobLoja?.unidadeId ?? null);
      set.equipamentoId = imp.id;
      escolhida = imp;
    }
    // IMP-R5-01 (auditoria da Impressão, rodada 5, 01/12/2026): o destino tem de IMPRIMIR este documento. O servidor conferia
    // atividade, endereço e loja, mas não o formato: o cupom com erro ia para a etiquetadora ZPL/EPL escolhida, o PC gerava
    // ESC/POS (ESC @ …) e a Zebra/Argox não imprimia nada — com o painel dizendo "reenviado". Agora a MESMA regra da tela
    // (`documento-da-impressora.ts`): incompatível → 409 e o trabalho segue com erro. Vale também para "a mesma impressora" (o
    // cupom que já tinha ido parar na etiquetadora). Só para quem enxerga o trabalho (o de outra loja continua 404, abaixo).
    if (jobLoja && (!unidadeId || !jobLoja.unidadeId || jobLoja.unidadeId === unidadeId)) {
      const documento = documentoDoTrabalho(jobLoja.inicio, jobLoja.via);
      const [atual] =
        escolhida || !jobLoja.equipamentoId
          ? []
          : await this.db
              .select({ nome: equipamento.nome, linguagemEtiqueta: equipamento.linguagemEtiqueta })
              .from(equipamento)
              .where(and(eq(equipamento.id, jobLoja.equipamentoId), eq(equipamento.tenantId, tenantId)));
      const destino = escolhida ?? atual ?? null;
      if (destino && !impressoraServeAoDocumento(documento, destino.linguagemEtiqueta))
        throw new ConflictException({
          statusCode: 409,
          code: 'IMPRESSORA_NAO_SERVE',
          message: motivoDaImpressoraQueNaoServe(documento, destino.nome, destino.linguagemEtiqueta),
        });
      // A via de produção não se reimprime na impressora do caixa (pedido do dono, 24/12/2026: "via de produção nao pode ser
      // reimpressa em via de caixa"). Vale para a escolhida e para "a mesma impressora" — a via que saiu no caixa antes de a
      // loja tirar o "Faz produção" dele. Mesma regra da tela (`impressoraRecebeProducao`); a loja sem nenhuma de produção, livre.
      const idDoDestino = escolhida ? set.equipamentoId : jobLoja.equipamentoId;
      if (destino && documento === 'producao') {
        const recebe = await this.quemRecebeProducao(this.db, tenantId, jobLoja.unidadeId ?? null);
        if (!recebe(idDoDestino))
          throw new ConflictException({
            statusCode: 409,
            code: 'IMPRESSORA_NAO_SERVE',
            message: motivoDaImpressoraSemProducao(destino.nome),
          });
      }
    }
    const daLoja = and(
      eq(impressaoJob.id, jobId),
      eq(impressaoJob.tenantId, tenantId),
      // Usuário com loja só reimprime job da própria loja (ou sem loja).
      unidadeId ? or(eq(impressaoJob.unidadeId, unidadeId), isNull(impressaoJob.unidadeId)) : undefined,
    );
    const tentativasVistas = Number.isInteger(visto?.tentativas) ? Number(visto!.tentativas) : null;
    // A VERSÃO do trabalho que o diálogo mostrava (IMP-R3-01, rodada 4): a reimpressão que terminou em OUTRO erro definitivo com o
    // MESMO contador (zera e volta a 1) passava pela conferência das tentativas — a confirmação antiga reabria o cupom e um
    // terceiro o reservava. A versão muda a cada gravação da linha (`fila-impressao-regras.ts`); a tela antiga manda só as tentativas.
    const versao = versaoVista(visto?.versao);
    const [feito] = await this.db
      .update(impressaoJob)
      .set(set)
      .where(
        and(
          daLoja,
          // Só o erro que a pessoa viu (IMP-R3-01): na mesma gravação, para dois "Reimprimir" juntos valer um só.
          eq(impressaoJob.status, 'erro'),
          tentativasVistas !== null ? eq(impressaoJob.tentativas, tentativasVistas) : undefined,
          versao !== null ? sql`${VERSAO_DO_TRABALHO} = ${versao}` : undefined,
        ),
      )
      .returning({ id: impressaoJob.id });
    if (!feito) {
      const [existe] = await this.db.select({ id: impressaoJob.id }).from(impressaoJob).where(daLoja);
      if (existe) throw new ConflictException('Outro operador já retomou esta impressão (ou ela mudou de situação). A fila foi atualizada.');
      throw new NotFoundException('Job de impressão não encontrado');
    }
    return { ok: true };
  }

  // Nº sequencial de exibição por unidade e expediente (recomeça às 6h da manhã, não à meia-noite — `common/expediente.ts`).
  private async proximoNumero(
    tx: any,
    tenantId: string,
    unidadeId?: string | null,
  ): Promise<number> {
    // Fase 7 — trava por (tenant, unidade) na transação: sem isto, dois PDVs/canais
    // registrando ao mesmo tempo leem o mesmo max(numero) e DUPLICAM o número do card.
    // O advisory lock serializa só esta chave; libera no fim da transação da venda.
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtext(${`pnum:${tenantId}:${unidadeId ?? ''}`})::bigint)`,
    );
    // O "dia" é o da OPERAÇÃO (fuso escrito na consulta — ERR-120): com `criado_em::date = current_date` a nuvem (sessão
    // UTC) zerava a numeração às 21h de Brasília e o servidor da loja contava outro dia (auditoria do KDS, 11/11/2026).
    // Desde o começo do expediente (6h) no fuso da operação, como intervalo (o índice por data serve).
    const r: any = await tx.execute(sql`
      select coalesce(max(numero), 0) + 1 as n
      from producao_pedido
      where tenant_id = ${tenantId}
        and criado_em >= ${INICIO_DO_EXPEDIENTE_SQL}
        and unidade_id is not distinct from ${unidadeId ?? null}
    `);
    return Number((r.rows ?? r)[0].n) || 1;
  }

  // ===== Senha central (atômica, com reset diário/semanal) =====
  // Puxa a próxima senha da unidade travando a linha (dois PDVs não duplicam).
  //
  // PREFIXO POR ORIGEM (mig 275): cada origem tem a PRÓPRIA sequência — balcão `B`,
  // delivery `D`. Antes era um contador só por loja, e quando a internet caía os dois
  // lados continuavam atendendo (o PDV local no balcão, a nuvem no delivery): cada um
  // incrementava o seu e os dois chegavam ao mesmo número. Com sequências separadas a
  // duplicidade fica impossível por construção, sem ninguém precisar conversar.
  async proximaSenha(
    tx: any,
    tenantId: string,
    unidadeId?: string | null,
    prefixo: string = PREFIXO_BALCAO,
  ): Promise<number> {
    // O dia de TRABALHO (6h às 6h, no fuso da loja), nunca UTC nem o dia do calendário: a senha virava à meia-noite, no meio do turno
    // (pedido do dono, 02/01/2027). O contador que nasce de madrugada já nasce no expediente da noite.
    const hoje = expedienteDeHoje();
    await tx.execute(sql`
      insert into senha_contador (tenant_id, unidade_id, prefixo, ultimo_reset)
      values (${tenantId}, ${unidadeId ?? null}, ${prefixo}, ${hoje}::date)
      on conflict (tenant_id, coalesce(unidade_id, '00000000-0000-0000-0000-000000000000'::uuid), prefixo)
      do nothing
    `);
    // `ultimo_reset::text` de propósito: lido como Date, o driver devolve MEIA-NOITE DO FUSO
    // DO SERVIDOR, e comparar isso com a data da operação erra um dia dependendo do fuso em
    // que o processo roda. Como texto 'AAAA-MM-DD', a comparação é a mesma em qualquer lugar.
    const cur: any = await tx.execute(sql`
      select id, valor, periodo, ultimo_reset::text as "ultimoReset"
      from senha_contador
      where tenant_id = ${tenantId} and unidade_id is not distinct from ${unidadeId ?? null}
        and prefixo = ${prefixo}
      for update
    `);
    const row = (cur.rows ?? cur)[0];
    // O período vem do ajuste do KDS (loja → empresa; sincroniza, mig 332); o do contador só vale sem ajuste.
    const periodo = await this.periodoSenhaDe(tx, tenantId, unidadeId ?? null, row.periodo);
    const reset = this.precisaReset(periodo, row.ultimoReset, hoje);
    // A SENHA NÃO REPETE NO PERÍODO, VENHA DE QUAL LADO VIER (auditoria do KDS, 11/11/2026, O13 — o achado nº 5 de 20/10).
    // O contador é de cada máquina e não sincroniza (DESCARTAVEL no sync-daemon: por última-escrita andaria para trás), e
    // o prefixo por origem (mig 275) não basta: a série D é numerada pelo servidor da loja (ele aceita os pedidos de canal
    // quando está ligado) e pela nuvem (quando ele cai) — cada um com o seu contador, os dois chegavam ao mesmo D-47 no
    // dia. Os cartões e as vendas sincronizam: o número sai acima do maior já usado no período nesta loja e nesta origem,
    // como a série fiscal se refaz pelo maior número emitido. Sobra só a janela do sync (até ~1 min antes da queda).
    const maior = await this.maiorSenhaUsada(tx, tenantId, unidadeId ?? null, prefixo, this.inicioDoPeriodoDaSenha(periodo, hoje));
    // Zerado depois da meia-noite pela versão de antes, o contador diz "amanhã": volta ao expediente de agora, para zerar às 6h.
    const marcar = reset || String(row.ultimoReset ?? '') > hoje;
    const valor = Math.max((reset ? 0 : Number(row.valor)) + 1, maior + 1);
    await tx.execute(sql`
      update senha_contador
      set valor = ${valor},
          ultimo_reset = ${marcar ? sql`${hoje}::date` : sql`ultimo_reset`},
          updated_at = now()
      where id = ${row.id}
    `);
    return valor;
  }

  /**
   * O dia de trabalho ('AAAA-MM-DD', das 6h às 6h) em que começa o período da senha: o dia, a segunda-feira da semana ou — no "nunca",
   * que não zera — dois dias atrás (a janela de uma queda do servidor da loja; mais longe que isso o contador desta
   * máquina já passou do que o outro lado usou).
   */
  private inicioDoPeriodoDaSenha(periodo: string, hoje: string): string {
    if (periodo === 'semanal') return this.inicioSemanaISO(hoje);
    if (periodo === 'nunca') {
      const d = new Date(`${String(hoje).slice(0, 10)}T12:00:00Z`);
      d.setUTCDate(d.getUTCDate() - 2);
      return d.toISOString().slice(0, 10); // seguro: a data foi montada em UTC, ao meio-dia
    }
    return String(hoje).slice(0, 10);
  }

  /**
   * A maior senha desta origem já usada nesta loja desde o início do período — nos cartões da cozinha e nas vendas, que
   * sincronizam entre a nuvem e o servidor da loja (o contador, não). O limite de tempo vai também no `updated_at` (o que
   * foi criado no período foi gravado nele): a consulta anda pelo índice do sync (`tenant_id, updated_at`), só pelas linhas
   * do período; o `offset 0` impede o banco de trocar isso por uma volta para trás no índice da senha, que passaria por
   * todos os números altos dos dias anteriores.
   */
  private async maiorSenhaUsada(tx: any, tenantId: string, unidadeId: string | null, prefixo: string, inicio: string): Promise<number> {
    const desde = instanteDe(comecoDoExpediente(inicio));
    const r: any = await tx.execute(sql`
      select greatest(
        (select max(senha) from (
           select senha from producao_pedido
            where tenant_id = ${tenantId} and unidade_id is not distinct from ${unidadeId} and senha_prefixo = ${prefixo}
              and updated_at >= ${desde} and criado_em >= ${desde} and senha is not null
           offset 0) p),
        (select max(senha) from (
           select senha from comanda
            where tenant_id = ${tenantId} and unidade_id is not distinct from ${unidadeId} and senha_prefixo = ${prefixo}
              and updated_at >= ${desde} and created_at >= ${desde} and senha is not null
           offset 0) c)
      ) as maior`);
    return Number((r.rows ?? r)[0]?.maior ?? 0) || 0;
  }

  // Segunda-feira da semana de uma data 'AAAA-MM-DD'. A conta é feita ao MEIO-DIA UTC: a
  // data não tem hora, e qualquer outra âncora escorrega um dia em algum fuso.
  private inicioSemanaISO(iso: string): string {
    const d = new Date(`${String(iso).slice(0, 10)}T12:00:00Z`);
    const dow = (d.getUTCDay() + 6) % 7; // segunda = 0
    d.setUTCDate(d.getUTCDate() - dow);
    return d.toISOString().slice(0, 10); // aqui é seguro: a data foi montada em UTC
  }

  /**
   * Virou o dia (ou a semana) da OPERAÇÃO desde o último reset?
   *
   * ⚠️ Isto já errou: comparava a data gravada pelo banco com `new Date().toISOString()`, que é
   * a data em UTC. O Brasil é UTC−3, então das 21h à meia-noite as duas discordavam e o
   * contador concluía "virou o dia" a CADA pedido — todo pedido do horário de pico saía com a
   * senha 1 (ERR-087). As duas pontas da comparação têm de vir do mesmo relógio: o da loja.
   */
  private precisaReset(periodo: string, ultimoReset: any, hoje: string): boolean {
    if (periodo === 'nunca') return false;
    const ur = String(ultimoReset ?? '').slice(0, 10);
    if (!ur) return false; // sem data gravada não há o que zerar
    if (periodo === 'semanal') return this.inicioSemanaISO(ur) < this.inicioSemanaISO(hoje);
    return ur < hoje; // diario (padrão) — comparação de texto AAAA-MM-DD
  }

  async getSenhaConfig(tenantId: string, unidadeId?: string | null) {
    const [row] = await this.db
      .select({ periodo: senhaContador.periodo, valor: senhaContador.valor })
      .from(senhaContador)
      .where(
        and(
          eq(senhaContador.tenantId, tenantId),
          unidadeId
            ? eq(senhaContador.unidadeId, unidadeId)
            : sql`unidade_id is null`,
        ),
      );
    return {
      periodo: await this.periodoSenhaDe(this.db, tenantId, unidadeId ?? null, row?.periodo ?? null),
      atual: row?.valor ?? 0,
    };
  }

  async setSenhaPeriodo(
    tenantId: string,
    unidadeId: string | null,
    periodo: string,
    ator?: AtorKds,
  ) {
    const p = ['diario', 'semanal', 'nunca'].includes(periodo) ? periodo : 'diario';
    const antes = (await this.getSenhaConfig(tenantId, unidadeId)).periodo;
    // Grava no ajuste do KDS da loja (ou da empresa, como a tela faz), que sincroniza: o contador de cada máquina — o do
    // servidor da loja inclusive — lê o período dali (mig 332). Antes ia para uma linha do contador da nuvem, que o
    // servidor da loja nunca via. id pela chave (mig 339): a linha que a nuvem e o servidor da loja criam é a MESMA. Dois
    // únicos (o id e empresa+loja): cria se não existe ("não faz nada" vale para qualquer um) e grava pela chave — dois
    // salvamentos juntos não duplicam nem dão 23505 (ERR-391).
    await this.db.execute(sql`
      insert into kds_cor_config (id, tenant_id, unidade_id, senha_periodo)
      values (${idConfigDaLoja('kds_cor_config', tenantId, unidadeId)}, ${tenantId}, ${unidadeId}, ${p})
      on conflict do nothing`);
    await this.db.execute(sql`
      update kds_cor_config set senha_periodo = ${p}, updated_at = now()
       where tenant_id = ${tenantId} and unidade_id is not distinct from ${unidadeId}::uuid`);
    if (antes !== p) {
      await this.auditoria.registrar({
        tenantId,
        unidadeId,
        atorId: ator?.id ?? null,
        atorPerfil: ator?.perfil ?? null,
        tipo: 'config',
        acao: 'alterou_periodo_senha',
        entidadeTipo: 'kds',
        detalhe: { antes, depois: p },
      });
    }
    return { periodo: p };
  }

  // Ajuste do KDS (cores e etapas) da LOJA; sem ajuste próprio, o da EMPRESA. A tela de ajustes grava sem loja, e a
  // leitura exata pela loja caía no padrão — o "verde até 6 min" salvo virava 5 (auditoria do KDS, 20/10/2026). No
  // máximo uma linha de cada (índice único por empresa e loja). Colunas nomeadas: a leitura não depende da mig 332.
  private async ajusteKdsDe(tenantId: string, unidadeId?: string | null) {
    const rows = await this.db
      .select({
        unidadeId: kdsCorConfig.unidadeId,
        verdeAteMin: kdsCorConfig.verdeAteMin,
        amareloAteMin: kdsCorConfig.amareloAteMin,
        usaPreparo: kdsCorConfig.usaPreparo,
        usaEntregue: kdsCorConfig.usaEntregue,
      })
      .from(kdsCorConfig)
      .where(
        and(
          eq(kdsCorConfig.tenantId, tenantId),
          unidadeId ? sql`(unidade_id = ${unidadeId} or unidade_id is null)` : sql`unidade_id is null`,
        ),
      );
    return (unidadeId ? rows.find((r) => r.unidadeId === unidadeId) : undefined) ?? rows.find((r) => r.unidadeId == null);
  }

  // Período da senha que vale para o contador: o da loja, senão o da empresa (ajuste do KDS, mig 332 — sincroniza), senão
  // o do próprio contador. Lido por `to_jsonb` para não quebrar a venda num banco ainda sem a coluna.
  private async periodoSenhaDe(q: any, tenantId: string, unidadeId: string | null, doContador: string | null) {
    const r: any = await q.execute(sql`
      select unidade_id is null as "daEmpresa", to_jsonb(k) ->> 'senha_periodo' as periodo
        from kds_cor_config k
       where k.tenant_id = ${tenantId}
         and (k.unidade_id is null ${unidadeId ? sql`or k.unidade_id = ${unidadeId}` : sql``})
    `);
    const ajustes = ((r.rows ?? r) as any[]).filter((a) => ['diario', 'semanal', 'nunca'].includes(a.periodo));
    return (
      (unidadeId ? ajustes.find((a) => !a.daEmpresa)?.periodo : undefined) ??
      ajustes.find((a) => a.daEmpresa)?.periodo ??
      doContador ??
      'diario'
    );
  }

  // ===== Etapas do KDS por unidade (recebido e pronto sempre; preparo/entregue opcionais) =====
  private async etapasDe(tenantId: string, unidadeId?: string | null) {
    const row = await this.ajusteKdsDe(tenantId, unidadeId);
    const usaPreparo = row?.usaPreparo ?? true;
    const usaEntregue = row?.usaEntregue ?? true;
    const fluxo = fluxoDaLoja({ usaPreparo, usaEntregue });
    return { usaPreparo, usaEntregue, fluxo };
  }

  // Existe um KDS de entrega ativo (para rota pronto → entrega)?
  private async temKdsEntrega(
    tenantId: string,
    unidadeId?: string | null,
  ): Promise<boolean> {
    const rows = await this.db
      .select({ id: equipamento.id })
      .from(equipamento)
      .where(
        and(
          eq(equipamento.tenantId, tenantId),
          eq(equipamento.tipo, 'kds'),
          eq(equipamento.escopo, 'entrega'),
          eq(equipamento.ativo, true),
          // Da loja OU sem loja (rede) — era estrito: KDS de entrega cadastrado sem loja era ignorado.
          lojaOuRede(unidadeId ?? null),
        ),
      );
    return rows.length > 0;
  }

  // Emite os eventos de novos pedidos (chamado após o commit da venda).
  emitirNovos(payloads: any[]) {
    for (const p of payloads) this.events?.emit('producao.evento', p);
  }

  // ===== Consulta =====
  private async comItens(tenantId: string, pedidos: any[], opts: { tirados?: boolean } = {}) {
    if (!pedidos.length) return [];
    const itens = await this.db
      .select()
      .from(producaoPedidoItem)
      .where(
        and(
          eq(producaoPedidoItem.tenantId, tenantId),
          inArray(
            producaoPedidoItem.pedidoId,
            pedidos.map((p) => p.id),
          ),
        ),
      );
    // Item tirado da comanda (`removido`) sai do cartão ativo e do resumo de itens: a cozinha não faz o que foi removido,
    // e o cartão ganha a etiqueta "Alterado" (removerItemComanda). No cartão CANCELADO os itens ficam (riscados na tela):
    // é o que diz à cozinha o que parar (auditoria do KDS, 20/10/2026).
    // No KDS (`tirados`), o item TIRADO numa alteração do pedido (mig 362) fica no cartão, riscado ("Tirar"), até a
    // cozinha tocar em "Visto" — quem já começou a fazer precisa ver o que parar. O tirado pelo PDV (sem `mudouEm`) sai.
    // Os itens se agrupam pelo pedido numa passada (DES-R1-06): antes cada cartão filtrava a lista inteira (300 cartões × 1.500
    // itens = 450.000 leituras a cada leitura da fila). Dentro do cartão, a ordem é a do resultado do banco, como no filtro.
    const porPedido = new Map<string, (typeof itens)[number][]>();
    for (const i of itens) {
      const doPedido = porPedido.get(i.pedidoId);
      if (doPedido) doPedido.push(i);
      else porPedido.set(i.pedidoId, [i]);
    }
    return pedidos.map((p) => ({
      ...p,
      itens: (porPedido.get(p.id) ?? []).filter(
        (i) => p.status === 'cancelado' || i.status !== 'removido' || (!!opts.tirados && tiradoAindaNaoVisto(p, i)),
      ),
    }));
  }

  // Fila do KDS por CANAL: 'delivery' (courier) x 'balcao' (salão/balcão + retirada
  // e consumo local vindos de plataformas). Mostra os pedidos ativos
  // (recebido/preparo/pronto) + cancelados recentes (riscados por um tempo).
  async filaKds(
    tenantId: string,
    opts: { setorId?: string; unidadeId?: string; canal?: string; equipamentoId?: string } = {},
  ) {
    const cores = await this.getCores(tenantId, opts.unidadeId);
    const conds = [
      eq(producaoPedido.tenantId, tenantId),
      eq(producaoPedido.destinoTipo, 'kds'),
    ];
    if (opts.unidadeId) conds.push(eq(producaoPedido.unidadeId, opts.unidadeId));
    // Canal: delivery (courier) | balcao (local/retirada) | todos (KDS único — mescla
    // balcão + delivery, p/ cozinhas menores).
    // 'todos' (ou vazio) → sem filtro de origem. A MESMA régua do roteamento (`common/canal-do-kds.ts`).
    const doCanal = cartoesDoCanal(opts.canal);
    if (doCanal) conds.push(doCanal as any);
    if (opts.equipamentoId) {
      // Fase E: o KDS operado filtra pela CADEIA — cards roteados para ele (destino)
      // OU ainda não roteados (destino null) do seu setor (entrada). Ignora setorId.
      const [ekds] = await this.db
        .select({ setorId: equipamento.setorId, unidadeId: equipamento.unidadeId })
        .from(equipamento)
        .where(and(eq(equipamento.id, opts.equipamentoId), eq(equipamento.tenantId, tenantId)));
      const setorKds = ekds?.setorId ?? null;
      const doSetor = setorKds ? sql`and (setor_id = ${setorKds} or setor_id is null)` : sql``;
      const ehId = UUID_RE.test(String(opts.equipamentoId));
      if (ehId && !opts.unidadeId && ekds && !ekds.unidadeId) {
        // O KDS da REDE aberto SEM loja (o aparelho da rede, quem vê "todas as lojas") — auditoria do KDS, rodada 2,
        // KDS-R2-02: o "começo de corrente" se decidia pelo cadastro, sem o "vai para" de cada filial. Com a Chapa (rede) →
        // Montagem (rede) só na filial B, a Montagem mostrava o cartão novo de B antes de a Chapa terminar (e podia concluí-
        // lo pulando a Chapa — o R6 de 11/11 de volta); e, ao contrário, nunca via o cartão novo da filial em que ela é o
        // começo. Agora o cartão sem destino entra só se este KDS é o começo da corrente NA LOJA DO CARTÃO.
        const lojas = ((await this.db.execute(sql`select id from unidade where tenant_id = ${tenantId} and deleted_at is null`)) as any);
        const ids = ((lojas.rows ?? lojas) as any[]).map((l) => String(l.id));
        const correntes = await correntesDasLojas(this.db, tenantId, ids);
        const comeco = ids.filter((l) => !recebeDeOutroKds(correntes.get(l)!, opts.equipamentoId!, l));
        const semLojaComeco = !recebeDeOutroKds(await this.correnteDosKds(tenantId, null), opts.equipamentoId, null);
        const daLoja = comeco.length ? sql`unidade_id in (${sql.join(comeco.map((l) => sql`${l}::uuid`), sql`, `)})` : sql`false`;
        conds.push(
          sql`(destino_equipamento_id = ${opts.equipamentoId} or (destino_equipamento_id is null ${doSetor}
                and (${daLoja} ${semLojaComeco ? sql`or unidade_id is null` : sql``})))` as any,
        );
      } else {
        // O KDS que RECEBE de outro ("vai para" de um KDS ligado aponta para ele) só vê o que já passou por lá. Sem isso, no
        // modo comum (sem estações) o cartão sem destino aparecia no KDS2 antes de o KDS1 terminar, e o KDS2 podia concluir
        // pulando o KDS1 e o despacho (auditoria do KDS, 11/11/2026, R6). O começo da corrente segue vendo o cartão novo.
        const recebeDeOutro = ehId
          ? recebeDeOutroKds(await this.correnteDosKds(tenantId, opts.unidadeId ?? null), opts.equipamentoId, opts.unidadeId ?? null)
          : false;
        // O cartão SEM setor (a venda do balcão, a mesa e o totem nascem assim no modo comum) é de todo começo de corrente —
        // o mesmo que o simulador da Rota mostra. Antes o KDS com setor só via o cartão do PRÓPRIO setor e o do balcão não
        // chegava a nenhuma Chapa (auditoria do KDS, rodada 2, KDS-R1-01).
        conds.push(
          recebeDeOutro
            ? (eq(producaoPedido.destinoEquipamentoId, opts.equipamentoId) as any)
            : (sql`(destino_equipamento_id = ${opts.equipamentoId} or (destino_equipamento_id is null ${doSetor}))` as any),
        );
      }
    } else if (opts.setorId) {
      conds.push(eq(producaoPedido.setorId, opts.setorId));
    }
    // Ativos das últimas 12 horas (encomenda cujo horário ainda não passou fica, como antes) + cancelados recentes.
    conds.push(this.janelaDaFila() as any);
    const pedidos = await this.db
      .select()
      .from(producaoPedido)
      .where(and(...conds))
      .orderBy(producaoPedido.criadoEm);
    const comItens = await this.comItens(tenantId, pedidos, { tirados: true });
    // Pedido da 99 com entregador da plataforma (mig 294): o KDS mostra quem vem buscar e se já
    // chegou, e o código de coleta. Informação a mais — nunca derruba a fila.
    const logistica = await logisticaDasComandas(
      this.db,
      tenantId,
      pedidos.filter((p) => p.comandaId && /99/.test(String(p.plataforma ?? ''))).map((p) => p.comandaId as string),
    ).catch((e: any) => {
      new Logger('KDS').warn(`logística do canal no KDS: ${e?.message ?? e}`);
      return new Map();
    });
    const comLogistica = logistica.size
      ? comItens.map((p: any) => ({ ...p, logistica: (p.comandaId && logistica.get(p.comandaId)) || null }))
      : comItens;
    // Pedido IGUAL ainda sem o "São dois pedidos" (mig 360): o "Repetido?" no cartão. Informação a mais — nunca
    // derruba a fila (V11: fica no log).
    const marcas: MarcaDoRepetido[] = await marcasDosPedidos(this.db, tenantId, {
      comandaIds: pedidos.map((p) => p.comandaId),
    }).catch((e: any) => {
      new Logger('KDS').warn(`pedido igual no KDS: ${e?.message ?? e}`);
      return [] as MarcaDoRepetido[];
    });
    const abertas = new Map(marcas.filter((m) => !m.ok && m.comandaId).map((m) => [m.comandaId as string, m]));
    // Pedido ALTERADO (mig 362): o endereço que mudou (etiqueta "Endereço mudou" para quem despacha) e o som do aviso.
    // Informação a mais — nunca derruba a fila.
    const enderecos = await this.enderecoMudouNasComandas(
      tenantId,
      pedidos.map((p) => p.comandaId).filter((c): c is string => !!c),
    ).catch((e: any) => {
      new Logger('KDS').warn(`endereço mudou no KDS: ${e?.message ?? e}`);
      return new Map<string, string>();
    });
    // C9: a troca de tipo (retirada ↔ entrega) — "AGORA É ENTREGA/RETIRADA" no aviso. Informação a mais: nunca derruba a fila.
    const tipos = await this.tipoMudouNasComandas(
      tenantId,
      pedidos.map((p) => p.comandaId).filter((c): c is string => !!c),
    ).catch((e: any) => {
      new Logger('KDS').warn(`troca de tipo no KDS: ${e?.message ?? e}`);
      return new Map<string, { para: string; em: string }>();
    });
    const encomendas = await this.encomendaDasComandas(
      tenantId,
      pedidos.map((p) => p.comandaId).filter((c): c is string => !!c),
    ).catch((e: any) => {
      new Logger('KDS').warn(`horário da encomenda no KDS: ${e?.message ?? e}`);
      return new Map<string, { para: string; comeca: string | null; agendado: boolean }>();
    });
    // A trava do pedido enquanto o cliente altera (mig 517): a faixa "CLIENTE ALTERANDO" e o "Pronto" bloqueado.
    const travas = await this.travasDasComandas(
      tenantId,
      pedidos.map((p) => p.comandaId).filter((c): c is string => !!c),
    ).catch((e: any) => {
      new Logger('KDS').warn(`trava do pedido no KDS: ${e?.message ?? e}`);
      return new Map<string, { ate: string; quer: string }>();
    });
    const comRepetido = (comLogistica as any[]).map((p) => {
      const m = p.comandaId ? abertas.get(p.comandaId) : undefined;
      const trava = p.comandaId ? travas.get(p.comandaId) : undefined;
      return {
        ...p,
        repetido: m ? { deNumero: m.deNumero, deEm: m.deEm, texto: textoDoKds(m) } : null,
        travadoAte: trava?.ate ?? null,
        travaQuer: trava?.quer ?? null,
        alteracaoNaoVista: alteracaoNaoVista(p),
        enderecoMudouEm: (p.comandaId && enderecos.get(p.comandaId)) || null,
        tipoMudou: (p.comandaId && tipos.get(p.comandaId)) || null,
        encomendaPara: (p.comandaId && encomendas.get(p.comandaId)?.para) || null,
        // Pedido agendado (mig 455, G3/G4): o começo do preparo (tempo de entrega/retirada antes do horário) e a etiqueta.
        encomendaComeca: (p.comandaId && encomendas.get(p.comandaId)?.comeca) || null,
        encomendaAgendado: !!(p.comandaId && encomendas.get(p.comandaId)?.agendado),
      };
    });
    // Sem a leitura, os códigos do teclado NÃO vão (a tela fica com os últimos que leu, nunca com os de fábrica — V37).
    const ajustes: { alteradoSom: SomDoAlterado; codigos?: CodigosDoKds } = await this.ajustesDaTela(tenantId, opts.unidadeId ?? null).catch(
      () => ({ alteradoSom: SOM_DO_ALTERADO_PADRAO }),
    );
    return {
      cores: { ...cores, ...ajustes },
      pedidos: await this.comChegada(tenantId, opts.unidadeId ?? null, comRepetido),
      nuvemComServidor: await this.abertoPelaNuvemComServidor(tenantId, opts.unidadeId ?? null),
    };
  }

  /**
   * A trava do pedido enquanto o cliente altera (mig 517), por comanda (o cartão se liga ao pedido pela venda): até quando
   * e o que o cliente quer. UMA consulta para a fila inteira, e a MESMA régua do "Pronto" (`PedidoTravaService`).
   */
  private async travasDasComandas(tenantId: string, comandaIds: string[]): Promise<Map<string, { ate: string; quer: string }>> {
    const mapa = new Map<string, { ate: string; quer: string }>();
    if (!this.travas || !comandaIds.length) return mapa;
    const r: any = await this.db.execute(sql`
      select id::text as id, comanda_id::text as comanda from pedido_externo
       where tenant_id = ${tenantId}::uuid
         and status not in ('despachado', 'entregue', 'concluido', 'cancelado')
         and comanda_id in (${sql.join([...new Set(comandaIds)].map((c) => sql`${c}::uuid`), sql`, `)})`);
    const linhas = (r.rows ?? r) as any[];
    const travas = await this.travas.travasAtivas(tenantId, linhas.map((x) => String(x.id)));
    for (const x of linhas) {
      const t = travas.get(String(x.id));
      if (t) mapa.set(String(x.comanda), { ate: t.ate, quer: t.quer });
    }
    return mapa;
  }

  /**
   * O horário marcado do pedido (encomenda, pedido agendado do canal), por comanda. O cartão começa a contar o tempo 30 min
   * antes dele e não fica "atrasado" antes disso (auditoria do KDS, 11/11/2026, O10) — a regra mora na tela
   * (`lib/kds-fila.ts`); o servidor só manda o horário.
   */
  /**
   * O horário marcado de cada comanda (encomenda ou pedido agendado). Pedido AGENDADO (mig 455, G3/G4): o começo do preparo
   * é o tempo de entrega (ou de retirada) da loja antes do horário — `comeca` — e o cartão diz "Agendado"; a encomenda
   * segue com os 30 min da tela (`comeca` nulo).
   */
  private async encomendaDasComandas(
    tenantId: string,
    comandaIds: string[],
  ): Promise<Map<string, { para: string; comeca: string | null; agendado: boolean }>> {
    if (!comandaIds.length) return new Map();
    const r: any = await this.db.execute(sql`
      select distinct on (pe.comanda_id) pe.comanda_id::text as comanda, pe.agendamento as para, pe.tipo,
             (pe.retirada_tipo = 'agendado') as agendado, cc.tempo_entrega_min, cc.tempo_retirada_min
        from pedido_externo pe
        left join lateral (
          -- A herança é loja → empresa (a config sem loja) → padrão (V59). A config de OUTRA filial nunca vale (KDS-R1-15:
          -- o prazo de 90 min só da filial B adiantava o preparo do agendado da filial A).
          select c.tempo_entrega_min, c.tempo_retirada_min from cardapio_config c
           where c.tenant_id = pe.tenant_id
             and (c.unidade_id is not distinct from pe.unidade_id or c.unidade_id is null)
           order by (c.unidade_id is not distinct from pe.unidade_id) desc, (c.unidade_id is null) desc
           limit 1
        ) cc on true
       where pe.tenant_id = ${tenantId} and pe.agendamento is not null
         and pe.comanda_id in (${sql.join([...new Set(comandaIds)].map((c) => sql`${c}::uuid`), sql`, `)})
       order by pe.comanda_id, pe.agendamento desc`);
    return new Map(
      ((r.rows ?? r) as any[]).map((x) => {
        const para = new Date(x.para);
        const agendado = x.agendado === true;
        const comeca = agendado
          ? inicioDoPreparo(para, preparoDoTipo({ tempoEntregaMin: x.tempo_entrega_min, tempoRetiradaMin: x.tempo_retirada_min }, x.tipo)).toISOString()
          : null;
        return [String(x.comanda), { para: para.toISOString(), comeca, agendado }];
      }),
    );
  }

  /**
   * KDS aberto pela INTERNET numa loja com o servidor ligado (auditoria do KDS, 11/11/2026, R15): quem aceita e imprime é o
   * servidor da loja, e a via da etapa que a nuvem grava fica sem quem imprima. A tela avisa para abrir pela rede da loja.
   * No servidor da loja é sempre false. Informação a mais — nunca derruba a fila. Banco sem as tabelas dos servidores (o
   * do CI, o de desenvolvimento): false, conferido ANTES — o erro de tabela que não existe estragaria a transação de quem
   * chamou. Na nuvem elas sempre existem: vistas uma vez, não se confere de novo.
   *
   * `paraGravar` (o portão do salvar da Rota da cozinha — lateral A-L1 do EDGE-R3-09, V37/V153): ali a falha da leitura NÃO
   * vale "sem servidor" — abria o portão e a nuvem gravava a rota de uma loja com o servidor ligado. Só a ausência comprovada
   * (as tabelas que não existem, 42P01) vale false; a falha de passagem repete a leitura uma vez e, se continuar, 503 com o
   * motivo (nada gravado) e um `warn` com o código.
   */
  private async abertoPelaNuvemComServidor(tenantId: string, unidadeId: string | null, paraGravar = false): Promise<boolean> {
    if (ehServidorLocal()) return false;
    let falha: any = null;
    for (let tentativa = 1; tentativa <= 2; tentativa++) {
      try {
        if (!tabelasDosServidoresVistas) {
          const r: any = await this.db.execute(sql`
            select to_regclass(current_schema() || '.edge_status') is not null
               and to_regclass(current_schema() || '.edge_heartbeat') is not null as tem`);
          if (!(r.rows ?? r)[0]?.tem) return false;
          tabelasDosServidoresVistas = true;
        }
        return await edgeAtivo(this.db, tenantId, unidadeId);
      } catch (e: any) {
        if (!paraGravar) {
          new Logger('KDS').warn(`servidor da loja no KDS: ${e?.message ?? e}`);
          return false;
        }
        if ((e?.code ?? e?.cause?.code) === '42P01') return false; // a tabela não existe: sem servidor, comprovado
        falha = e;
        if (tentativa < 2) await new Promise((r) => setTimeout(r, 200));
      }
    }
    new Logger('KDS').warn(
      `servidor da loja no KDS não lido (duas tentativas) — a rota da cozinha não se salva: ` +
        `${falha?.code ?? falha?.cause?.code ?? ''} ${falha?.message ?? falha}`,
    );
    throw new ServiceUnavailableException(
      'Não consegui conferir agora se o servidor da loja está ligado; a rota não foi salva. Tente de novo em instantes.',
    );
  }

  // ===== Pedido ALTERADO (mig 362) =====

  /** Quando o endereço do pedido mudou pela última vez (por comanda), para a etiqueta "Endereço mudou" do cartão. */
  private async enderecoMudouNasComandas(tenantId: string, comandaIds: string[]): Promise<Map<string, string>> {
    if (!comandaIds.length) return new Map();
    const r: any = await this.db.execute(sql`
      select comanda_id::text as comanda, max(created_at) as em
        from pedido_alteracao
       where tenant_id = ${tenantId} and situacao = 'aplicada'
         and comanda_id in (${sql.join([...new Set(comandaIds)].map((c) => sql`${c}::uuid`), sql`, `)})
         and jsonb_typeof(mudanca -> 'endereco') = 'object'
       group by comanda_id`);
    return new Map(((r.rows ?? r) as any[]).map((x) => [String(x.comanda), new Date(x.em).toISOString()]));
  }

  /**
   * C9 (RE-6/RE-8, protótipo `mockups/regem-retirada-entrega.html`): a última troca de tipo aplicada (por comanda) — o cartão
   * mostra "AGORA É ENTREGA" ou "AGORA É RETIRADA" no aviso do pedido alterado até o "Visto".
   * `em` = a REVISÃO da troca no cartão (KDS-R5-03): o `alterado_em` que ela gravou (`mudanca.tipo.em`, o mesmo `agora`), que a
   * tela compara com o recibo do Visto (`visto_revisao`, mig 533). O `created_at` da linha é outro relógio (o começo da transação,
   * ou a hora do pedido feito pela nuvem): só vale para a troca gravada antes desta rodada, sem a revisão.
   */
  private async tipoMudouNasComandas(tenantId: string, comandaIds: string[]): Promise<Map<string, { para: string; em: string }>> {
    if (!comandaIds.length) return new Map();
    // A ÚLTIMA troca APLICADA (auditoria do KDS, rodada 6 — KDS-R6-04): pela revisão que ela gravou no cartão (`mudanca.tipo.em`,
    // o `agora` de quem a aplicou), não pela criação da linha — a "pedida" pela nuvem nasce com o relógio DELA: a entrega
    // aplicada na loja às 19h17 com criação 19h22 vencia a retirada das 19h18, e a faixa dizia "entrega" (ou nada, com o
    // Visto das 19h17). Sem a revisão (a troca de antes da rodada 5), vale a criação; no empate, a criação e o id.
    const r: any = await this.db.execute(sql`
      select distinct on (comanda_id) comanda_id::text as comanda, mudanca -> 'tipo' ->> 'para' as para,
             mudanca -> 'tipo' ->> 'em' as revisao, created_at as em
        from pedido_alteracao
       where tenant_id = ${tenantId} and situacao = 'aplicada'
         and comanda_id in (${sql.join([...new Set(comandaIds)].map((c) => sql`${c}::uuid`), sql`, `)})
         and jsonb_typeof(mudanca -> 'tipo') = 'object'
       order by comanda_id,
                coalesce(case when mudanca -> 'tipo' ->> 'em' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T'
                              then (mudanca -> 'tipo' ->> 'em')::timestamptz end, created_at) desc,
                created_at desc, id desc`);
    const revisaoDa = (x: any): string => {
      const rev = typeof x.revisao === 'string' ? new Date(x.revisao) : null;
      return rev && !Number.isNaN(rev.getTime()) ? rev.toISOString() : new Date(x.em).toISOString();
    };
    return new Map(
      ((r.rows ?? r) as any[])
        .filter((x) => x.para === 'entrega' || x.para === 'retirada')
        .map((x) => [String(x.comanda), { para: String(x.para), em: revisaoDa(x) }]),
    );
  }

  /** O som do KDS no pedido alterado: o da loja, senão o da empresa, senão o padrão (1 minuto) — V59. */
  async somDoAlterado(tenantId: string, unidadeId: string | null): Promise<SomDoAlterado> {
    return (await this.ajustesDaTela(tenantId, unidadeId)).alteradoSom;
  }

  /**
   * O que a tela do KDS recebe junto das cores, numa leitura só: o som do pedido alterado (da loja, senão da empresa) e os
   * códigos do teclado (mig 599, SÓ os da linha da empresa — um código vale para todos os KDS dela).
   */
  private async ajustesDaTela(tenantId: string, unidadeId: string | null): Promise<{ alteradoSom: SomDoAlterado; codigos: CodigosDoKds }> {
    // `to_jsonb` para a leitura não quebrar num banco ainda sem a coluna (a fila do KDS não pode cair por isso).
    const r: any = await this.db.execute(sql`
      select unidade_id is null as "daEmpresa", to_jsonb(k) ->> 'alterado_som' as som, to_jsonb(k) -> 'codigos' as codigos
        from kds_cor_config k
       where k.tenant_id = ${tenantId}
         and (k.unidade_id is null ${unidadeId ? sql`or k.unidade_id = ${unidadeId}` : sql``})`);
    const linhas = (r.rows ?? r) as any[];
    const validos = linhas.filter((a) => (SONS_DO_ALTERADO as readonly string[]).includes(a.som));
    const alteradoSom = ((unidadeId ? validos.find((a) => !a.daEmpresa)?.som : undefined) ??
      validos.find((a) => a.daEmpresa)?.som ??
      SOM_DO_ALTERADO_PADRAO) as SomDoAlterado;
    return { alteradoSom, codigos: codigosDoKds(linhas.find((a) => a.daEmpresa)?.codigos) };
  }

  // ===== Os códigos do teclado do KDS (pedido do dono, 20/12/2026; mig 599) =====

  /** Os códigos que valem hoje nesta empresa (Configurações › Produção & KDS › "Códigos do teclado"). */
  async codigosDoTeclado(tenantId: string): Promise<{ codigos: CodigosDoKds }> {
    return { codigos: (await this.ajustesDaTela(tenantId, null)).codigos };
  }

  /**
   * Salva os códigos do teclado na linha da EMPRESA (nunca numa da loja: a da loja vence a da empresa inteira nas cores —
   * ERR-450). Só a coluna deles e só as chaves que vieram, mescladas no banco com a linha travada (V16, V82); dois iguais
   * recusam, conferidos contra os que já estavam. Audita o que mudou e avisa as telas.
   */
  async salvarCodigosDoTeclado(tenantId: string, ator: AtorKds | undefined, unidadeAtual: string | null, dto: unknown) {
    const lido = lerCodigosDoKds(dto);
    if (!lido.ok) throw new BadRequestException(lido.erro);
    const { depois, mudou } = await this.db.transaction(async (tx: any) => {
      await tx.execute(sql`
        insert into kds_cor_config (id, tenant_id, unidade_id)
        values (${idConfigDaLoja('kds_cor_config', tenantId, null)}, ${tenantId}, null)
        on conflict do nothing`);
      const r: any = await tx.execute(sql`
        select to_jsonb(k) -> 'codigos' as codigos from kds_cor_config k
         where k.tenant_id = ${tenantId} and k.unidade_id is null for update`);
      const antes = codigosDoKds((r.rows ?? r)[0]?.codigos);
      const depois: CodigosDoKds = { ...antes, ...lido.codigos };
      const repetido = codigoRepetido(depois);
      if (repetido) throw new BadRequestException(repetido);
      const mudou = mudancasDosCodigos(antes, depois);
      if (mudou.length)
        await tx.execute(sql`
          update kds_cor_config
             set codigos = coalesce(case when jsonb_typeof(codigos) = 'object' then codigos end, '{}'::jsonb)
                           || ${JSON.stringify(lido.codigos)}::jsonb,
                 updated_at = now()
           where tenant_id = ${tenantId} and unidade_id is null`);
      return { depois, mudou };
    });
    if (mudou.length) {
      await this.auditoria.registrar({
        tenantId,
        unidadeId: unidadeAtual,
        atorId: ator?.id ?? null,
        atorPerfil: ator?.perfil ?? null,
        tipo: 'config',
        acao: 'configurou_codigos_kds',
        entidadeTipo: 'kds',
        detalhe: { mudou },
      });
      this.events?.emit('kds.telas.mudou', { tenantId });
    }
    return { codigos: depois, mudou: mudou.length > 0 };
  }

  /** Grava o som do pedido alterado no ajuste do KDS da loja (ou da empresa), que sincroniza. Audita a mudança. */
  async salvarSomDoAlterado(tenantId: string, unidadeId: string | null, som: SomDoAlterado, ator?: AtorKds) {
    const antes = await this.somDoAlterado(tenantId, unidadeId);
    // Dois únicos (o id da chave e empresa+loja): cria se não existe e grava pela chave (ERR-391).
    await this.db.execute(sql`
      insert into kds_cor_config (id, tenant_id, unidade_id, alterado_som)
      values (${idConfigDaLoja('kds_cor_config', tenantId, unidadeId)}, ${tenantId}, ${unidadeId}, ${som})
      on conflict do nothing`);
    await this.db.execute(sql`
      update kds_cor_config set alterado_som = ${som}, updated_at = now()
       where tenant_id = ${tenantId} and unidade_id is not distinct from ${unidadeId}::uuid`);
    if (antes !== som) {
      await this.auditoria.registrar({
        tenantId,
        unidadeId,
        atorId: ator?.id ?? null,
        atorPerfil: ator?.perfil ?? null,
        tipo: 'config',
        acao: 'alterou_som_pedido_alterado',
        entidadeTipo: 'kds',
        detalhe: { antes, depois: som },
      });
    }
    return { som };
  }

  /**
   * A mudança do pedido NA COZINHA, dentro da transação da alteração (`DeliveryService.alterar`):
   * • o item TIRADO fica no cartão marcado `removido` com `mudou_em` (riscado, "Tirar", até o "Visto"); o cartão que fica
   *   sem nada é cancelado (a cozinha recebe o "Cancelado" de sempre);
   * • o item POSTO entra no cartão do MESMO destino que ainda está em produção (`recebido`/`preparo`), marcado `novo`;
   *   sem esse cartão (o de antes já ficou pronto, ou o item vai para uma estação que não tinha nada), nasce um cartão
   *   com o mesmo número, a mesma senha e o mesmo canal — o pedido só fica pronto quando ele ficar (`comandaTodaPronta`);
   * • cada cartão mexido ganha `alterado_em` e a etiqueta "Alterado" (`obs`): o aviso grande fica até o "Visto".
   * Não grava via (quem chama decide as vias) e devolve os avisos para emitir DEPOIS do commit.
   */
  async aplicarAlteracaoNaCozinha(
    tx: any,
    a: { tenantId: string; unidadeId: string | null; comandaId: string; postos: ItemProducao[]; tirados: string[]; agora: Date },
  ): Promise<{ eventos: any[]; cartoes: string[] }> {
    const eventos: any[] = [];
    const tocados = new Set<string>();
    const aviso = (c: any, tipo: string) =>
      eventos.push({
        tenantId: a.tenantId,
        unidadeId: c.unidadeId,
        setorId: c.setorId,
        destinoEquipamentoId: c.destinoEquipamentoId,
        destinoTipo: c.destinoTipo,
        pedidoId: c.id,
        tipo,
      });
    // Os cartões da venda PRESOS até o fim (KDS-R6-01, rodada 6): o "Pronto" que gravasse entre esta leitura e a gravação
    // abaixo deixava a batata entrar num cartão que acabara de ficar pronto (a leitura dizia "em preparo"). Presos, o toque
    // espera a alteração e confere a revisão nova (409); ou já gravou, e aqui o cartão aparece pronto (a batata abre outro).
    const cartoes: any[] = await tx
      .select()
      .from(producaoPedido)
      .where(and(eq(producaoPedido.tenantId, a.tenantId), eq(producaoPedido.comandaId, a.comandaId)))
      .orderBy(producaoPedido.criadoEm, producaoPedido.id) // a mesma ordem da retirada pelo PDV (KDS-R6-02): sem impasse
      .for('update');

    // 1. O que sai.
    if (a.tirados.length) {
      const saem: { id: string; pedidoId: string }[] = await tx
        .update(producaoPedidoItem)
        .set({ status: 'removido', mudouEm: a.agora })
        .where(
          and(
            eq(producaoPedidoItem.tenantId, a.tenantId),
            inArray(producaoPedidoItem.comandaItemId, a.tirados),
            sql`${producaoPedidoItem.status} <> 'removido'`,
          ),
        )
        .returning({ id: producaoPedidoItem.id, pedidoId: producaoPedidoItem.pedidoId });
      for (const pedidoId of [...new Set(saem.map((s) => s.pedidoId))]) {
        const c = cartoes.find((x) => x.id === pedidoId);
        if (!c || c.status === 'cancelado') continue;
        const r: any = await tx.execute(sql`
          select count(*)::int as n from producao_pedido_item where pedido_id = ${pedidoId} and status <> 'removido'`);
        const resta = Number((r.rows ?? r)[0]?.n ?? 0);
        if (resta === 0) {
          await tx.update(producaoPedido).set({ status: 'cancelado', canceladoEm: a.agora }).where(eq(producaoPedido.id, pedidoId));
          c.status = 'cancelado';
          aviso(c, 'cancelado');
        } else if (c.status !== 'entregue') {
          await tx.update(producaoPedido).set({ obs: 'ALTERADO', alteradoEm: a.agora }).where(eq(producaoPedido.id, pedidoId));
          tocados.add(pedidoId);
        }
      }
    }

    // 2. O que entra — pelo mesmo roteamento da venda (com as estações).
    const daProducao = a.postos.filter((it) => it.produto?.vaiParaProducao);
    if (daProducao.length) {
      // O módulo KDS uma vez, pela transação da alteração (V136 — como na venda).
      const kdsLigado = await this.kdsLigadoNaLoja(a.tenantId, a.unidadeId, tx);
      // O cabeçalho de todos os cartões da venda é o mesmo. Sem cartão nenhum (o PRIMEIRO item de cozinha entrou agora numa
      // venda que só tinha bebida), o cabeçalho vem da venda e do pedido — antes nascia "delivery", sem senha nem prefixo,
      // e a retirada D-17 sumia do balcão e da TV (auditoria do KDS, rodada 2, KDS-R1-08).
      // A ORIGEM é a do TIPO VIGENTE (auditoria do KDS, rodada 6 — KDS-R6-03): o cartão em andamento mais antigo. Era o mais
      // antigo de todos — com um cancelado às 16h00 (que guarda a origem de antes da troca de tipo) e o vivo às 16h01, a
      // retirada que virou entrega ganhava a batata nascendo "balcão". Sem cartão em andamento (todos cancelados ou
      // entregues), a origem pelo tipo do pedido de agora. Antes do roteamento: a origem decide os KDS (o canal de cada um).
      const vigente = cartaoDoTipoVigente(cartoes);
      let modelo: any = vigente ?? cartoes[0] ?? null;
      if (!vigente) {
        const venda = await this.cabecalhoDaVenda(tx, a.tenantId, a.comandaId);
        modelo = modelo ? { ...modelo, origem: origemPeloTipoDoPedido(modelo.origem, venda?.tipo) } : venda;
      }
      const origem: string = modelo?.origem ?? 'delivery';
      const estacoes = await this.modoEstacoes(tx, a.tenantId, a.unidadeId, origem, kdsLigado);
      const { kds } = await this.rotearProducao(tx, a.tenantId, a.unidadeId, daProducao, estacoes, origem, kdsLigado);
      const grupos: { destino: string | null; tipo: 'kds' | 'impressora'; itens: ItemProducao[] }[] = [];
      if (estacoes) {
        for (const [destino, its] of kds) grupos.push({ destino, tipo: 'kds', itens: its });
        const naTela = new Set([...kds.values()].flat());
        const papel = daProducao.filter((it) => !naTela.has(it));
        if (papel.length) grupos.push({ destino: null, tipo: 'impressora', itens: papel });
      } else {
        grupos.push({ destino: null, tipo: 'kds', itens: daProducao });
      }
      for (const g of grupos) {
        let alvo = [...cartoes]
          .reverse()
          .find(
            (c) =>
              c.destinoTipo === g.tipo &&
              (c.destinoEquipamentoId ?? null) === g.destino &&
              ['recebido', 'preparo'].includes(c.status),
          );
        if (!alvo) {
          const [novo] = await tx
            .insert(producaoPedido)
            .values({
              tenantId: a.tenantId,
              unidadeId: modelo?.unidadeId ?? a.unidadeId,
              comandaId: a.comandaId,
              destinoEquipamentoId: g.destino,
              destinoTipo: g.tipo,
              setorId: modelo?.setorId ?? null,
              numero: modelo?.numero ?? (await this.proximoNumero(tx, a.tenantId, a.unidadeId)),
              senha: modelo?.senha ?? null,
              senhaPrefixo: modelo?.senhaPrefixo ?? null,
              origem,
              plataforma: modelo?.plataforma ?? null,
              senhaPlataforma: modelo?.senhaPlataforma ?? null,
              mesa: modelo?.mesa ?? null,
              consumo: modelo?.consumo ?? null,
              status: 'recebido',
              obs: 'ALTERADO',
              alteradoEm: a.agora,
              tempoPreparoMin: g.itens.reduce((mx, it) => Math.max(mx, Number(it.produto?.tempoPreparoMin) || 0), 0) || null,
            })
            .returning();
          cartoes.push(novo);
          alvo = novo;
          aviso(novo, 'novo');
        } else {
          await tx.update(producaoPedido).set({ obs: 'ALTERADO', alteradoEm: a.agora }).where(eq(producaoPedido.id, alvo.id));
          tocados.add(alvo.id);
        }
        await tx.insert(producaoPedidoItem).values(
          g.itens.map((it) => ({
            tenantId: a.tenantId,
            pedidoId: alvo!.id,
            comandaItemId: it.comandaItemId ?? null,
            ...itemNoCartao(it),
            quantidade: String(it.quantidade),
            observacao: it.observacao ?? null,
            status: 'novo',
            mudouEm: a.agora,
            tempoPreparoMin: Number(it.produto?.tempoPreparoMin) || null,
          })),
        );
      }
    }
    // O PRAZO DO CARTÃO MEXIDO (auditoria do KDS, rodada 4 — KDS-R4-05): o chá de 5 min com o prato de 25 acrescentado por
    // alteração ficava com "Preparo 5 min / passou 5" e entrava nos atrasados (o tempo só se calculava ao nascer). Na MESMA
    // transação, cada cartão mexido que segue vivo grava o MAIOR tempo dos itens vivos (acréscimo e retirada), pela mesma conta
    // de quando nasce; o tempo de cada item é o gravado nele (o item de antes da 536, sem ele: o do produto).
    if (tocados.size) await this.recalcularPrazoDosCartoes(tx, a.tenantId, [...tocados]);
    for (const id of tocados) {
      const c = cartoes.find((x) => x.id === id);
      if (c && !eventos.some((e) => e.pedidoId === id)) aviso(c, 'atualizado');
    }
    return { eventos, cartoes: [...new Set([...tocados, ...eventos.map((e) => e.pedidoId)])] };
  }

  /** KDS-R4-05: o prazo dos cartões = o MAIOR tempo dos itens vivos (o do item; sem ele, o do produto), como ao nascer. */
  private async recalcularPrazoDosCartoes(tx: any, tenantId: string, ids: string[]): Promise<void> {
    await tx.execute(sql`
      update producao_pedido p
         set tempo_preparo_min = (
               select nullif(max(coalesce(i.tempo_preparo_min, pr.tempo_preparo_min, 0)), 0)
                 from producao_pedido_item i
                 left join comanda_item ci on ci.id = i.comanda_item_id and ci.tenant_id = i.tenant_id
                 left join produto pr on pr.id = ci.produto_id and pr.tenant_id = i.tenant_id
                where i.pedido_id = p.id and i.status <> 'removido')
       where p.tenant_id = ${tenantId} and p.id in ${ids} and p.status <> 'cancelado'`);
  }

  /**
   * O PEDIDO QUE TROCOU DE TIPO TROCA DE KDS (RE-8 da C9 — retirada ↔ entrega; o dono, 30/11/2026: "quando uma retirada virar
   * entrega, o pedido também tem que mudar de KDS, e vice-versa"). Quem separa o KDS do balcão (e a TV de senhas) do KDS do
   * delivery é a ORIGEM do cartão (`filaKds`, o canal da tela): os cartões ainda abertos da venda passam de balcão para
   * delivery (ou o contrário), com o aviso de alterado (`obs`, `alterado_em`) — chegam na outra tela com o destaque e o som até
   * o "Visto". Na MESMA gravação da alteração (o `tx` dela), onde ela for aplicada (nuvem ou servidor da loja). Só balcão ↔
   * delivery: mesa e totem ficam. O pronto que ainda não saiu também muda (a retirada pronta que virou entrega espera o
   * entregador no delivery). Os avisos às telas vão depois do commit (`emitirNovos`): cada KDS relê a sua fila.
   *
   * COM UM KDS POR CANAL (21/12/2026) o cartão também muda de KDS: o que está num KDS que não atende o canal novo vai para o
   * equivalente do canal novo, com os itens roteados de novo pela origem nova (`moverParaOCanalNovo`) — antes ele só trocava de
   * origem e ficava escondido no KDS antigo, segurando o "pronto". `paraPapel` = os itens da venda que ficaram sem KDS no canal
   * novo: quem chama manda a via deles à cozinha.
   */
  async trocarOrigemDaVenda(
    tx: any,
    a: { tenantId: string; comandaId: string; tipo: 'entrega' | 'retirada'; agora: Date },
  ): Promise<{ eventos: any[]; cartoes: string[]; paraPapel: string[] }> {
    const para = origemDoCartaoPeloTipo(a.tipo);
    const de = para === 'balcao' ? 'delivery' : 'balcao';
    // Os cartões da venda PRESOS até o fim, na mesma ordem da alteração (KDS-R6-01): o "Pronto" que gravasse no meio perderia a etapa.
    await tx
      .select({ id: producaoPedido.id })
      .from(producaoPedido)
      .where(and(eq(producaoPedido.tenantId, a.tenantId), eq(producaoPedido.comandaId, a.comandaId)))
      .orderBy(producaoPedido.criadoEm, producaoPedido.id)
      .for('update');
    const mudados: any[] = await tx
      .update(producaoPedido)
      .set({ origem: para, obs: 'ALTERADO', alteradoEm: a.agora })
      .where(
        and(
          eq(producaoPedido.tenantId, a.tenantId),
          eq(producaoPedido.comandaId, a.comandaId),
          eq(producaoPedido.origem, de),
          sql`${producaoPedido.status} not in ('entregue', 'cancelado')`,
        ),
      )
      .returning();
    const mudanca = await this.moverParaOCanalNovo(tx, { tenantId: a.tenantId, origem: para, agora: a.agora, cartoes: mudados });
    const eventos = mudanca.cartoes.map((c) => ({
      tenantId: a.tenantId,
      unidadeId: c.unidadeId,
      setorId: c.setorId,
      destinoEquipamentoId: c.destinoEquipamentoId,
      destinoTipo: c.destinoTipo,
      pedidoId: c.id,
      tipo: mudanca.novosNoKds.has(c.id) ? 'novo' : 'atualizado', // para o KDS novo é um cartão novo: ele apita (como em `passarAdiante`)
    }));
    return { eventos, cartoes: mudanca.cartoes.map((c) => c.id as string), paraPapel: mudanca.paraPapel };
  }

  /**
   * Os cartões abertos da venda que trocou de canal, no KDS certo (a conta é de `troca-de-canal.ts`; aqui se lê e se grava, tudo
   * na transação de quem chama). Devolve todos os cartões mexidos como ficaram. Sem KDS que atenda um canal só (a loja de sempre),
   * uma consulta e nada muda.
   */
  private async moverParaOCanalNovo(
    tx: any,
    a: { tenantId: string; origem: string; agora: Date; cartoes: any[] },
  ): Promise<{ cartoes: any[]; novosNoKds: Set<string>; paraPapel: string[] }> {
    const nada = { cartoes: a.cartoes, novosNoKds: new Set<string>(), paraPapel: [] as string[] };
    // Os cartões de KDS, na ordem da venda. O de PAPEL fica: a via dele já saiu.
    const abertos = a.cartoes
      .filter((c) => c.destinoTipo === 'kds')
      .sort((x, y) => new Date(x.criadoEm).getTime() - new Date(y.criadoEm).getTime() || (x.id < y.id ? -1 : 1));
    if (!abertos.length) return nada;
    const canais = await canaisDosKds(tx, a.tenantId);
    if (!canais.size) return nada;
    const recebe = (kds: string) => kdsRecebeAOrigem(canais.get(kds), a.origem);
    const loja: string | null = abertos[0].unidadeId ?? null;
    const kdsLigado = await this.kdsLigadoNaLoja(a.tenantId, loja, tx);
    const estacoes = await this.modoEstacoes(tx, a.tenantId, loja, a.origem, kdsLigado);

    const itens: any[] = await tx
      .select()
      .from(producaoPedidoItem)
      .where(
        and(
          eq(producaoPedidoItem.tenantId, a.tenantId),
          inArray(producaoPedidoItem.pedidoId, abertos.map((c) => c.id)),
          ne(producaoPedidoItem.status, 'removido'),
        ),
      )
      .orderBy(producaoPedidoItem.pedidoId, producaoPedidoItem.id);
    // A linha da venda (`comandaItemId`) é a mesma nos vários cartões; o item sem ela (legado), ou repetido no cartão, é uma linha só dele.
    const doCartao = new Map<string, Map<string, any>>(abertos.map((c) => [c.id, new Map()]));
    for (const i of itens) {
      const m = doCartao.get(i.pedidoId)!;
      m.set(i.comandaItemId && !m.has(i.comandaItemId) ? i.comandaItemId : `item:${i.id}`, i);
    }

    const noCartao: CartaoNaTroca[] = abertos.map((c) => {
      const passou = lerEstacoes(c.estacoes).map((p) => p.kds);
      const destino: string | null = c.destinoEquipamentoId ?? null;
      return {
        id: c.id,
        sai: destino ? !recebe(destino) : estacoes, // o cartão comum fica no modo comum e se divide quando o canal novo é por estações
        etapa: c.status,
        estacao: passou[0] ?? destino,
        cobre: destino ? [destino, ...passou] : [COMUM],
        linhas: [...doCartao.get(c.id)!.keys()],
      };
    });
    // Nada sai e nenhum KDS do canal novo é por estações: a venda segue nos mesmos cartões.
    if (!estacoes && !noCartao.some((c) => c.sai)) return nada;

    // O roteamento das linhas pela origem nova — o MESMO da venda: o produto e as opções de cada uma, em duas leituras.
    const linhas = new Map<string, any>();
    for (const m of doCartao.values()) for (const [chave, i] of m) if (!linhas.has(chave)) linhas.set(chave, i);
    const daVenda = [...linhas.values()].map((i) => i.comandaItemId).filter(Boolean) as string[];
    const produtos = new Map<string, any>();
    const opcoes = new Map<string, string[]>();
    if (estacoes && daVenda.length) {
      const ps: any[] = await tx
        .select({ item: comandaItem.id, produto })
        .from(comandaItem)
        .innerJoin(produto, and(eq(produto.id, comandaItem.produtoId), eq(produto.tenantId, comandaItem.tenantId)))
        .where(and(eq(comandaItem.tenantId, a.tenantId), inArray(comandaItem.id, daVenda)));
      for (const p of ps) produtos.set(p.item, p.produto);
      const os: any[] = await tx
        .select({ item: comandaItemComplemento.comandaItemId, opcaoId: comandaItemComplemento.opcaoId })
        .from(comandaItemComplemento)
        .where(inArray(comandaItemComplemento.comandaItemId, daVenda));
      for (const o of os) if (o.opcaoId) opcoes.set(o.item, [...(opcoes.get(o.item) ?? []), o.opcaoId]);
    }
    const destinos = new Map<string, string[]>();
    if (estacoes) {
      const porItem = new Map<ItemProducao, string>();
      const daProducao = [...linhas].map(([chave, i]): ItemProducao => {
        const it: ItemProducao = {
          produto: produtos.get(i.comandaItemId) ?? produtoDoCanalSemCadastro(i.descricao),
          descricao: i.descricao,
          quantidade: Number(i.quantidade),
          comandaItemId: i.comandaItemId,
          opcaoIds: opcoes.get(i.comandaItemId) ?? [],
        };
        porItem.set(it, chave);
        return it;
      });
      const { kds } = await this.rotearProducao(tx, a.tenantId, loja, daProducao, true, a.origem, kdsLigado);
      for (const [id, its] of kds) for (const it of its) destinos.set(porItem.get(it)!, [...(destinos.get(porItem.get(it)!) ?? []), id]);
      for (const chave of linhas.keys()) if (!destinos.has(chave)) destinos.set(chave, [PAPEL]);
    } else for (const chave of linhas.keys()) destinos.set(chave, [COMUM]);

    // O KDS equivalente: o que marcou os mesmos produtos e setores (uma leitura para os antigos e os novos).
    const marcas = new Map<string, Set<string>>();
    const alvos = [...new Set([...destinos.values()].flat().filter((d) => d !== PAPEL && d !== COMUM))];
    if (alvos.length) {
      const ids = [...new Set([...alvos, ...noCartao.map((c) => c.estacao).filter((x): x is string => !!x)])];
      const lista = sql.join(ids.map((i) => sql`${i}::uuid`), sql`, `);
      const r: any = await tx.execute(sql`
        select equipamento_id as kds, 'p:' || produto_id as marca from produto_destino_producao
         where tenant_id = ${a.tenantId} and equipamento_id in (${lista})
        union all
        select equipamento_id, 's:' || setor_id from setor_destino_producao
         where tenant_id = ${a.tenantId} and equipamento_id in (${lista})`);
      for (const m of (r.rows ?? r) as any[]) marcas.set(String(m.kds), (marcas.get(String(m.kds)) ?? new Set<string>()).add(String(m.marca)));
    }
    const plano = planejarTrocaDeCanal({
      cartoes: noCartao,
      destinos,
      semelhanca: (antigo, novo) => (antigo ? semelhancaDasMarcas(marcas.get(antigo), marcas.get(novo)) : 0),
    });
    if (!plano.passos.length && !plano.absorvidos.length) return nada;

    // O cartão que já tinha passado por uma estação segue adiante no fluxo novo o mesmo tanto de passos; onde o fluxo novo é mais
    // curto, ele para na última estação dela "em preparo" — quem confirma que está pronto é a cozinha, nunca a troca.
    const corrente = await this.correnteDosKds(a.tenantId, loja, tx);
    const andar = (inicio: string | null, passos: number) => {
      let kds = inicio;
      for (let i = 0; i < passos; i++) {
        const proximo: string | null = kds ? proximoEfetivo(corrente, kds, loja) : null;
        if (!proximo || !recebe(proximo)) return { kds, faltou: true };
        kds = proximo;
      }
      return { kds, faltou: false };
    };

    const porId = new Map<string, any>(abertos.map((c) => [c.id, c]));
    const mexidos = new Map<string, any>();
    const paraPapel: string[] = [];
    const novosNoKds = new Set<string>();
    for (const p of plano.passos) {
      const base = porId.get(p.cartao);
      const sai = noCartao.find((c) => c.id === p.cartao)!.sai;
      const papel = p.destino === PAPEL;
      const { kds, faltou } = papel ? { kds: null, faltou: false } : andar(p.destino === COMUM ? null : p.destino, sai ? lerEstacoes(base.estacoes).length : 0);
      const status = papel ? 'recebido' : faltou && p.etapa === 'recebido' ? 'preparo' : p.etapa;
      const campos = {
        destinoEquipamentoId: kds,
        destinoTipo: papel ? 'impressora' : 'kds',
        status,
        iniciadoEm: status === 'recebido' ? null : (base.iniciadoEm ?? a.agora),
        prontoEm: status === 'pronto' ? (base.prontoEm ?? a.agora) : null,
        origem: a.origem,
        obs: 'ALTERADO',
        alteradoEm: a.agora,
      };
      let cartao: any;
      if (p.copia) {
        const { id: _id, createdAt: _c, updatedAt: _u, vistoEm: _v, vistoPor: _p, vistoEvento: _e, vistoRevisao: _r, ...igual } = base;
        [cartao] = await tx
          .insert(producaoPedido)
          // A hora do pedido pelo banco: a cópia em JS perde os microssegundos e passaria à frente do cartão de onde veio.
          .values({
            ...igual,
            ...campos,
            estacoes: sai ? (base.estacoes ?? []) : [],
            criadoEm: sql`(select o.criado_em from producao_pedido o where o.id = ${base.id} and o.tenant_id = ${a.tenantId})`,
          })
          .returning();
      } else {
        [cartao] = await tx.update(producaoPedido).set(campos).where(eq(producaoPedido.id, base.id)).returning();
        // A linha que não é deste KDS sai do cartão sem o "Tirar" (sem `mudou_em`): ela segue noutro cartão, não foi cancelada.
        const ficam = new Set(p.linhas.filter((l) => l.de === base.id).map((l) => doCartao.get(base.id)!.get(l.linha).id));
        const saem = [...doCartao.get(base.id)!.values()].map((i) => i.id).filter((id) => !ficam.has(id));
        if (saem.length) await tx.update(producaoPedidoItem).set({ status: 'removido', mudouEm: null }).where(inArray(producaoPedidoItem.id, saem));
      }
      const copiadas = p.linhas.filter((l) => p.copia || l.de !== base.id).map((l) => doCartao.get(l.de)!.get(l.linha));
      if (copiadas.length)
        await tx
          .insert(producaoPedidoItem)
          .values(copiadas.map(({ id: _id, updatedAt: _u, ...i }: any) => ({ ...i, pedidoId: cartao.id })));
      if (papel) paraPapel.push(...p.linhas.map((l) => linhas.get(l.linha)!.comandaItemId).filter(Boolean));
      else novosNoKds.add(cartao.id);
      mexidos.set(cartao.id, cartao);
    }
    // O cartão absorvido fecha SEM pedir "Ciente": nada foi cancelado, os itens dele estão nos outros cartões.
    if (plano.absorvidos.length) {
      const fechados: any[] = await tx
        .update(producaoPedido)
        .set({ status: 'cancelado', canceladoEm: a.agora, vistoEm: a.agora, vistoPor: null, vistoEvento: VISTO_DO_CANCELADO, vistoRevisao: a.agora })
        .where(inArray(producaoPedido.id, plano.absorvidos))
        .returning();
      for (const c of fechados) mexidos.set(c.id, c);
    }
    if (novosNoKds.size) await this.recalcularPrazoDosCartoes(tx, a.tenantId, [...novosNoKds]);
    return { cartoes: [...a.cartoes.filter((c) => !mexidos.has(c.id)), ...mexidos.values()], novosNoKds, paraPapel };
  }

  /**
   * O cabeçalho do cartão quando a venda ainda não tem cartão: a senha e a série da VENDA (a comanda guarda as duas, mig
   * 275) e, no pedido de canal, a origem pela regra do aceite (retirada → balcão; entrega → delivery), a plataforma e o
   * número do canal. Sem pedido de canal, é balcão. KDS-R1-08.
   */
  private async cabecalhoDaVenda(tx: any, tenantId: string, comandaId: string): Promise<any> {
    const r: any = await tx.execute(sql`
      select c.senha, c.senha_prefixo, c.mesa, c.unidade_id, pe.tipo, pe.canal, pe.display_id, pe.numero
        from comanda c
        left join lateral (select tipo, canal, display_id, numero from pedido_externo
                            where tenant_id = c.tenant_id and comanda_id = c.id
                            order by criado_em desc, id limit 1) pe on true
       where c.tenant_id = ${tenantId}::uuid and c.id = ${comandaId}::uuid`);
    const v = (r.rows ?? r)[0];
    if (!v) return null;
    const PLAT: Record<string, string> = { cardapio: 'Cardápio', ifood: 'iFood', totem: 'Totem' };
    const doCanal = !!v.canal;
    return {
      unidadeId: v.unidade_id ?? null,
      setorId: null,
      numero: null,
      senha: v.senha ?? null,
      senhaPrefixo: v.senha_prefixo ?? null,
      origem: doCanal ? (v.tipo === 'retirada' ? 'balcao' : 'delivery') : v.mesa ? 'mesa' : 'balcao',
      plataforma: doCanal ? (PLAT[v.canal] ?? v.canal) : null,
      senhaPlataforma: doCanal ? codigoDoCanal(v.canal, v.display_id, v.numero) : null, // como o aceite: só o código que é de lá
      mesa: v.mesa ?? null,
      consumo: null,
      tipo: v.tipo ?? null, // o tipo do pedido de canal agora (KDS-R6-03): a origem do cartão novo quando nenhum está em andamento
    };
  }

  /**
   * As vias de produção da venda COMO ESTÁ AGORA, com o destaque do pedido alterado no alto e o "<< NOVO" nos itens que
   * entraram — uma por impressora, pelo mesmo roteamento da venda (via completa + direcionadas). Não grava: quem chama
   * escolhe as impressoras (as que já imprimiram o pedido e as que agora têm item novo — decisão 5A). `semAsQueEsperamOKds`: a
   * via direcionada que só sai quando o cartão avança no KDS fica de fora — é ele que a imprime, com o que estiver no cartão.
   */
  async viasDaAlteracao(
    tenantId: string,
    comandaId: string,
    o: { alterado: string; novos: Set<string>; semAsQueEsperamOKds?: boolean },
  ): Promise<{ equipamentoId: string; conteudo: string; temNovo: boolean; completa: boolean }[]> {
    const c = await this.contextoDaComanda(tenantId, comandaId);
    if (!c) return [];
    const { daProducao, resto, ctx, numero } = c;
    for (const it of daProducao) if (it.comandaItemId && o.novos.has(it.comandaItemId)) it.novo = true;
    ctx.alterado = o.alterado;
    const db = this.db;
    const estacoes = await this.modoEstacoes(db, tenantId, ctx.unidadeId ?? null, ctx.origem);
    const rota = await this.rotearProducao(db, tenantId, ctx.unidadeId ?? null, daProducao, estacoes, ctx.origem);
    const cfgCupom = await this.carregarConfigCupom(db, tenantId, ctx.unidadeId ?? null);
    const idProd = perfilDeProducao(ctx.origem, ctx.plataforma);
    const ppProd = cfgCupom.override[idProd]
      ? { perfil: perfilEfetivo(idProd, cfgCupom.override[idProd]), cabecalho: cfgCupom.cabecalho, rodape: cfgCupom.rodape }
      : null;
    await this.marcarCombos(db, tenantId, daProducao);
    // A retirada que espera o KDS do balcão: a ficha sai no KDS, nunca a via completa alterada (a mesma regra da venda).
    const completas = (await this.completaDaRetiradaEsperaOKds(db, tenantId, ctx.unidadeId ?? null, ctx, estacoes))
      ? []
      : await this.viasCompletas(db, tenantId, ctx.unidadeId ?? null, daProducao, resto, ctx, numero, ppProd);
    const esperamOKds =
      !!o.semAsQueEsperamOKds &&
      (await this.producaoAdiadaAteOKds(db, tenantId, ctx.unidadeId ?? null, estacoes, cfgCupom.adiarProducao, ctx.origem ?? null));
    const direcionadas = esperamOKds
      ? []
      : (await this.viasDeProducao(db, tenantId, daProducao, rota, ctx, numero, ppProd)).filter(
          (v) => !completas.some((x) => x.equipamentoId === v.equipamentoId),
        );
    const temNovo = (equipamentoId: string, completa: boolean) =>
      completa ? daProducao.some((it) => it.novo) : [...(rota.impressoras.get(equipamentoId) ?? [])].some((it) => it.novo);
    return [
      ...completas.map((v) => ({ ...v, temNovo: temNovo(v.equipamentoId, true), completa: true })),
      ...direcionadas.map((v) => ({ ...v, temNovo: temNovo(v.equipamentoId, false), completa: false })),
    ];
  }

  /**
   * O RECADO DO CLIENTE À COZINHA (CH-9; o porquê de cada regra em `common/recado-a-cozinha.ts`): o que ele pediu pelo chat do
   * iFood ou da 99 sem mudar preço nem item ("sem cebola", "manda ketchup"), com o pedido ainda sendo feito.
   *
   *  1. numa transação: `gravar` (o recado na tela da loja; `false` = já estava lá, e nada se repete) e, nos cartões em produção,
   *     a nota no item e o aviso de pedido alterado, com o som e o "Visto" de sempre;
   *  2. depois dela, a via nova em cada impressora que recebe o pedido, com a nota. O papel vem depois de propósito: se ele falhar,
   *     o recado já está gravado, e `papel` diz o que houve.
   *
   * `onde: 'cozinha'` só quando a cozinha tem como ver: um KDS ligado na loja ou o papel mandado. Sem cartão em produção (tudo
   * pronto, ou a venda ainda não nasceu), o recado fica na tela da loja — a frase ao cliente é outra.
   */
  async recadoDoClienteNaCozinha(o: RecadoParaACozinha): Promise<RecadoNaCozinha> {
    const { tenantId, comandaId } = o;
    if (!comandaId) return { onde: 'loja', jaEstava: !(await o.gravar(this.db)), papel: 'sem_impressora' };
    const hora = horaNoFuso(o.agora);
    const feito = await repetirNoImpasse(() =>
      this.db.transaction(async (tx: any) => {
        if (!(await o.gravar(tx))) return { jaEstava: true, cartoes: [] as any[], itens: [] as { descricao: string }[], pedidoTodo: true, texto: o.texto };
        // Os cartões PRESOS na ordem de sempre (KDS-R6-01 e 02): o "Pronto" que chegar agora espera e confere a revisão nova (409);
        // o que já gravou aparece pronto aqui, e o recado fica na tela da loja.
        const cartoes: any[] = await tx
          .select({
            id: producaoPedido.id,
            status: producaoPedido.status,
            unidadeId: producaoPedido.unidadeId,
            setorId: producaoPedido.setorId,
            destinoEquipamentoId: producaoPedido.destinoEquipamentoId,
          })
          .from(producaoPedido)
          .where(and(eq(producaoPedido.tenantId, tenantId), eq(producaoPedido.comandaId, comandaId)))
          .orderBy(producaoPedido.criadoEm, producaoPedido.id)
          .for('update');
        const emProducao = cartoes.filter((c) => c.status === 'recebido' || c.status === 'preparo');
        const itens: { id: string; cartaoId: string; descricao: string; complementosTexto: string | null }[] = emProducao.length
          ? await tx
              .select({
                id: producaoPedidoItem.id,
                cartaoId: producaoPedidoItem.pedidoId,
                descricao: producaoPedidoItem.descricao,
                complementosTexto: producaoPedidoItem.complementosTexto,
              })
              .from(producaoPedidoItem)
              .where(
                and(
                  eq(producaoPedidoItem.tenantId, tenantId),
                  inArray(
                    producaoPedidoItem.pedidoId,
                    emProducao.map((c) => c.id),
                  ),
                  ne(producaoPedidoItem.status, 'removido'),
                ),
              )
              .orderBy(producaoPedidoItem.id)
          : [];
        const alvo = itensDoRecado(itens, o.item);
        // O item que não está em nenhum cartão em produção vai escrito no recado: a cozinha lê o que o cliente disse.
        const doItem = alvo.pedidoTodo ? textoNaVia(o.item ?? '') : '';
        const texto = doItem ? `${doItem}: ${o.texto}` : o.texto;
        if (alvo.itens.length) {
          const nota = notaDoRecado({ hora, texto, pedidoTodo: alvo.pedidoTodo });
          await tx
            .update(producaoPedidoItem)
            .set({
              observacao: sql`case when coalesce(btrim(${producaoPedidoItem.observacao}), '') = '' then ${nota}::text
                                  else btrim(${producaoPedidoItem.observacao}) || '; ' || ${nota}::text end`,
            })
            .where(
              and(
                eq(producaoPedidoItem.tenantId, tenantId),
                inArray(
                  producaoPedidoItem.id,
                  alvo.itens.map((i) => i.id),
                ),
              ),
            );
        }
        const tocados = emProducao.filter((c) => alvo.itens.some((i) => i.cartaoId === c.id));
        if (tocados.length)
          await tx
            .update(producaoPedido)
            .set({
              obs: 'ALTERADO',
              // Nunca antes da alteração que já está no cartão (o relógio de quem a gravou pode estar adiantado): o aviso volta.
              alteradoEm: sql`greatest(${o.agora.toISOString()}::timestamptz,
                                       coalesce(${producaoPedido.alteradoEm}, '-infinity'::timestamptz) + interval '1 millisecond')`,
            })
            .where(
              and(
                eq(producaoPedido.tenantId, tenantId),
                inArray(
                  producaoPedido.id,
                  tocados.map((c) => c.id),
                ),
              ),
            );
        return { jaEstava: false, cartoes: tocados, itens: alvo.itens, pedidoTodo: alvo.pedidoTodo, texto };
      }),
    );
    if (feito.jaEstava) return { onde: (await this.cozinhaTemORecado(tenantId, comandaId, o.texto)) ? 'cozinha' : 'loja', jaEstava: true, papel: 'sem_impressora' };
    if (!feito.cartoes.length) return { onde: 'loja', jaEstava: false, papel: 'sem_impressora' };
    for (const c of feito.cartoes)
      this.events?.emit('producao.evento', {
        tenantId,
        unidadeId: c.unidadeId,
        setorId: c.setorId,
        destinoEquipamentoId: c.destinoEquipamentoId,
        pedidoId: c.id,
        tipo: 'atualizado',
      });
    const unidadeId: string | null = feito.cartoes[0].unidadeId ?? null;
    let papel: RecadoNaCozinha['papel'];
    try {
      papel = await this.papelDoRecado(tenantId, comandaId, unidadeId, linhasDoRecadoNaCozinha({ hora, texto: feito.texto, itens: feito.itens.map((i) => i.descricao), pedidoTodo: feito.pedidoTodo }));
    } catch (e: any) {
      papel = 'nao_saiu';
      new Logger('ProducaoPedido').warn(`o recado do cliente está no cartão, mas a via não foi mandada (venda ${comandaId}): ${e?.message ?? e}`);
    }
    const temQuemVeja = papel === 'enviado' || (await this.temKdsLigado(tenantId, unidadeId));
    return { onde: temQuemVeja ? 'cozinha' : 'loja', jaEstava: false, papel };
  }

  /** O recado repetido: a primeira vez pôs a nota num cartão da venda, ou ela ficou só na tela da loja? */
  private async cozinhaTemORecado(tenantId: string, comandaId: string, texto: string): Promise<boolean> {
    const [ja] = await this.db
      .select({ id: producaoPedidoItem.id })
      .from(producaoPedidoItem)
      .innerJoin(producaoPedido, and(eq(producaoPedido.id, producaoPedidoItem.pedidoId), eq(producaoPedido.tenantId, tenantId)))
      .where(
        and(
          eq(producaoPedidoItem.tenantId, tenantId),
          eq(producaoPedido.comandaId, comandaId),
          sql`position(${texto}::text in coalesce(${producaoPedidoItem.observacao}, '')) > 0`,
        ),
      )
      .limit(1);
    return !!ja;
  }

  /** Algum KDS que a loja usa (módulo ligado e uma tela ativa, da loja ou da rede)? */
  private async temKdsLigado(tenantId: string, unidadeId: string | null): Promise<boolean> {
    const [kds] = await this.db
      .select({ id: equipamento.id })
      .from(equipamento)
      .where(
        and(
          eq(equipamento.tenantId, tenantId),
          eq(equipamento.tipo, 'kds'),
          eq(equipamento.ativo, true),
          unidadeId ? or(eq(equipamento.unidadeId, unidadeId), isNull(equipamento.unidadeId))! : sql`true`,
        ),
      )
      .limit(1);
    return !!kds && (await this.kdsLigadoNaLoja(tenantId, unidadeId));
  }

  /**
   * A via nova do pedido, com o recado, em cada impressora que o recebe na produção. Feita na nuvem: a impressora de loja com
   * servidor ligado recebe por comando, a UM servidor (`destinoDoPapel` e `servidorDoPapel`, a regra do papel do caixa); a de loja sem
   * servidor, na fila da nuvem. Ou vão todas, ou nenhuma.
   */
  private async papelDoRecado(tenantId: string, comandaId: string, unidadeId: string | null, alterado: string): Promise<RecadoNaCozinha['papel']> {
    const vias = await this.viasDaAlteracao(tenantId, comandaId, { alterado, novos: new Set(), semAsQueEsperamOKds: true });
    if (!vias.length) return 'sem_impressora';
    const impressoras = await this.db
      .select({ id: equipamento.id, unidadeId: equipamento.unidadeId })
      .from(equipamento)
      .where(
        and(
          eq(equipamento.tenantId, tenantId),
          eq(equipamento.ativo, true),
          inArray(
            equipamento.id,
            vias.map((v) => v.equipamentoId),
          ),
        ),
      );
    const vivos = await lojasComEdgeAtivo(this.db, tenantId);
    // null = a fila da nuvem (a loja sem servidor ligado); a impressora sem loja, com servidor em mais de uma, não tem para onde ir.
    const servidorDe = new Map<string, string | null>();
    for (const p of impressoras) {
      const destino = destinoDoPapel(p.unidadeId, unidadeId, vivos);
      if (destino && 'ambigua' in destino) continue;
      servidorDe.set(p.id, destino ? await servidorDoPapel(this.db, tenantId, destino.loja) : null);
    }
    const envios = vias.filter((v) => servidorDe.has(v.equipamentoId));
    if (!envios.length) return 'nao_saiu';
    await this.db.transaction(async (tx: any) => {
      const naNuvem = envios.filter((v) => !servidorDe.get(v.equipamentoId));
      for (const v of envios) {
        const servidor = servidorDe.get(v.equipamentoId);
        if (!servidor) continue;
        const n = await enfileirarComandoEdge(tx, tenantId, 'imprimir', {
          equipamentoId: servidor,
          exato: true,
          solicitadoPor: 'nuvem',
          dados: { equipamentoId: v.equipamentoId, via: 'producao', conteudo: v.conteudo, comandaId, pedidoId: null, vias: null },
        });
        if (n !== 1) throw new Error('o servidor da loja mudou durante o envio do papel');
      }
      if (naNuvem.length)
        await tx
          .insert(impressaoJob)
          .values(naNuvem.map((v) => ({ tenantId, unidadeId, equipamentoId: v.equipamentoId, pedidoId: null, comandaId, via: 'producao', conteudo: v.conteudo, vias: null })));
    });
    return 'enviado';
  }

  /**
   * "Visto" no cartão alterado: o aviso grande e o som param; o item tirado sai do cartão. E o "Ciente" no cartão
   * CANCELADO (16/11/2026 — pedido do dono: ficava 30 min preso na tela, sem botão e sem a senha): ele sai da fila na
   * hora (`janelaDaFila`). Idempotente.
   */
  // `evento` = o que a tela VIU e está confirmando: 'cancelado' ou a hora da alteração (`alteradoEm` do cartão lido).
  // Antes o "Visto" carimbava "agora" no cartão do jeito que ele estivesse: o "Visto" de uma ALTERAÇÃO que chegava depois do
  // CANCELAMENTO tirava o cancelado da fila sem ninguém ter visto, o "Visto" repetido apagava uma alteração mais nova, e o
  // segundo toque trocava quem viu (auditoria do KDS, rodada 2, KDS-R1-02). Agora: só vale para o evento que a tela viu e
  // que ainda é o atual; o primeiro "Visto" de cada evento fica com o autor; o repetido responde o que já está gravado.
  async marcarVisto(tenantId: string, cartaoId: string, quem: { nome?: string | null } = {}, evento?: unknown) {
    const ev = typeof evento === 'string' ? evento.trim() : '';
    let doEvento: any = or(isNotNull(producaoPedido.alteradoEm), eq(producaoPedido.status, 'cancelado'));
    if (ev === 'cancelado') doEvento = eq(producaoPedido.status, 'cancelado');
    else if (ev) {
      const viu = new Date(ev);
      if (ev.length > 40 || Number.isNaN(viu.getTime())) throw new BadRequestException('Evento do "Visto" inválido.');
      // A tela viu esta alteração (ou uma mais nova): a atual não pode ser posterior ao que ela viu (1 ms de folga: o JSON
      // leva milissegundos, o banco guarda microssegundos). Cancelado não se confirma pelo "Visto" de uma alteração.
      doEvento = sql`(${producaoPedido.status} <> 'cancelado' and ${producaoPedido.alteradoEm} is not null
                      and ${producaoPedido.alteradoEm} < ${viu.toISOString()}::timestamptz + interval '1 millisecond')`;
    }
    // O evento atual (a alteração ou o cancelamento mais recente) ainda sem "Visto".
    const eventoAtual = sql`greatest(
        coalesce(${producaoPedido.alteradoEm}, '-infinity'::timestamptz),
        case when ${producaoPedido.status} = 'cancelado'
             then coalesce(${producaoPedido.canceladoEm}, ${producaoPedido.criadoEm}) else '-infinity'::timestamptz end)`;
    // O Visto vale para o EVENTO que confirmou (auditoria do KDS, rodada 4 — KDS-R1-02, mig 536): grava o tipo ('cancelado' no
    // cartão cancelado, 'alteracao' no vivo) e a revisão (a hora da alteração de AGORA — a que a tela viu, conferida acima — ou
    // a do cancelamento). Antes era só a hora: o Visto das 21h19 (relógio da loja sem conexão) de uma alteração das 21h14
    // "cobria" a alteração ou o cancelamento das 21h17 da nuvem ao reconectar. "Ainda não visto" = o Visto gravado não é o deste
    // evento (`common/visto-do-kds.ts`, a mesma regra da fila e da mescla do sync).
    const cancelado = sql.raw(`producao_pedido.status = 'cancelado'`);
    const aindaNaoVisto = sql.raw(
      `(case when producao_pedido.status = 'cancelado' then not ${sqlVistoCobreCancelado('producao_pedido')}
             else not ${sqlVistoCobreAlteracao('producao_pedido', 'producao_pedido.alterado_em')} end)`,
    );
    // O "Visto" NUNCA fica antes do evento que ele confirma (de passagem DP-K1): o cancelamento/a alteração chegam com a hora
    // do relógio de QUEM os gravou (a nuvem 1 min adiantada, pelo sync), e o "agora" daqui ficava "antes" — o cancelado não
    // saía da fila (a tela dizia que saiu e ele voltava) e cada toque trocava o autor. Vale o maior dos dois.
    const [c] = await this.db
      .update(producaoPedido)
      .set({
        vistoEm: sql`greatest(clock_timestamp(), ${eventoAtual})`,
        vistoPor: quem.nome ?? null,
        vistoEvento: sql`case when ${cancelado} then 'cancelado' else 'alteracao' end`,
        vistoRevisao: sql`case when ${cancelado} then coalesce(${producaoPedido.canceladoEm}, ${producaoPedido.criadoEm}) else ${producaoPedido.alteradoEm} end`,
      })
      .where(and(eq(producaoPedido.tenantId, tenantId), eq(producaoPedido.id, cartaoId), doEvento, aindaNaoVisto))
      .returning();
    if (!c) {
      const [atual] = await this.db
        .select()
        .from(producaoPedido)
        .where(and(eq(producaoPedido.tenantId, tenantId), eq(producaoPedido.id, cartaoId), doEvento));
      // O mesmo evento já confirmado (outro toque, outra tela): responde o "Visto" gravado, sem trocar o autor.
      if (atual?.vistoEm) return { ok: true, vistoEm: atual.vistoEm, vistoPor: atual.vistoPor };
      const [existe] = await this.db
        .select({ status: producaoPedido.status })
        .from(producaoPedido)
        .where(and(eq(producaoPedido.tenantId, tenantId), eq(producaoPedido.id, cartaoId)));
      // Com o evento: o cartão mudou depois da leitura (cancelado, alterado de novo). Sem ele (a tela antiga), a resposta
      // de sempre — o cartão vivo e sem alteração não tem "Visto".
      if (existe && ev) throw new ConflictException('O cartão mudou depois que a tela leu (cancelado ou alterado de novo). A tela vai atualizar.');
      throw new NotFoundException('Cartão alterado ou cancelado não encontrado.');
    }
    this.events?.emit('producao.evento', {
      tenantId,
      unidadeId: c.unidadeId,
      setorId: c.setorId,
      destinoEquipamentoId: c.destinoEquipamentoId,
      pedidoId: c.id,
      tipo: 'atualizado',
    });
    return { ok: true, vistoEm: c.vistoEm, vistoPor: c.vistoPor };
  }

  /**
   * Avisa o KDS que os cartões da comanda mudaram SEM mudar de etapa (o "São dois pedidos" do pedido igual, mig 360):
   * a tela relê o cartão. Cartão entregue ou cancelado não muda.
   */
  async avisarCartoesDaComanda(tenantId: string, comandaId: string | null | undefined) {
    if (!comandaId) return;
    const cartoes = await this.db
      .select({
        id: producaoPedido.id,
        unidadeId: producaoPedido.unidadeId,
        setorId: producaoPedido.setorId,
        destinoEquipamentoId: producaoPedido.destinoEquipamentoId,
        status: producaoPedido.status,
      })
      .from(producaoPedido)
      .where(and(eq(producaoPedido.tenantId, tenantId), eq(producaoPedido.comandaId, comandaId)));
    for (const p of cartoes) {
      if (['cancelado', 'entregue'].includes(p.status)) continue;
      this.events?.emit('producao.evento', {
        tenantId,
        unidadeId: p.unidadeId,
        setorId: p.setorId,
        destinoEquipamentoId: p.destinoEquipamentoId,
        pedidoId: p.id,
        tipo: 'atualizado',
      });
    }
  }

  // Fila do PDV (atendente): ativos + concluídos recentes (janela de ação).
  async filaPdv(tenantId: string, opts: { unidadeId?: string } = {}) {
    const conds = [eq(producaoPedido.tenantId, tenantId)];
    if (opts.unidadeId) conds.push(eq(producaoPedido.unidadeId, opts.unidadeId));
    const pedidos = await this.db
      .select()
      .from(producaoPedido)
      .where(
        and(
          ...conds,
          sql`(${this.ativosNaJanela()}
               or (status in ('entregue','cancelado')
                   and coalesce(pronto_em, criado_em) > now() - interval '${sql.raw(
                     String(JANELA_ACAO_MIN),
                   )} minutes'))`,
        ),
      )
      .orderBy(desc(producaoPedido.criadoEm))
      .limit(100);
    const comItens = await this.comItens(tenantId, pedidos);
    // Enriquece p/ o painel do gestor: nome do setor + vínculo com a comanda.
    const setorIds = [...new Set(pedidos.map((p) => p.setorId).filter(Boolean))];
    const comandaIds = [...new Set(pedidos.map((p) => p.comandaId).filter(Boolean))];
    const setores = setorIds.length
      ? await this.db.select({ id: setor.id, nome: setor.nome }).from(setor).where(inArray(setor.id, setorIds as string[]))
      : [];
    const comandas = comandaIds.length
      ? await this.db
          .select({ id: comanda.id, cliente: comanda.cliente, total: comanda.total, mesa: comanda.mesa, status: comanda.status })
          .from(comanda)
          .where(inArray(comanda.id, comandaIds as string[]))
      : [];
    const sMap = new Map(setores.map((s) => [s.id, s.nome]));
    const cMap = new Map(comandas.map((c) => [c.id, c]));
    return comItens.map((p: any) => ({
      ...p,
      setorNome: p.setorId ? sMap.get(p.setorId) ?? null : null,
      comanda: p.comandaId ? cMap.get(p.comandaId) ?? null : null,
    }));
  }

  private async carregar(tenantId: string, pedidoId: string) {
    const [p] = await this.db
      .select()
      .from(producaoPedido)
      .where(
        and(
          eq(producaoPedido.id, pedidoId),
          eq(producaoPedido.tenantId, tenantId),
        ),
      );
    if (!p) throw new NotFoundException('Pedido de produção não encontrado');
    return p;
  }

  /**
   * O KDS físico (token do aparelho, `KdsAparelhoGuard`) só mexe no cartão da LOJA dele — ou no sem loja (V4). O cartão de
   * outra loja da mesma empresa responde como inexistente (não diz que existe).
   */
  async conferirCartaoDaLoja(tenantId: string, cartaoId: string, unidadeId: string | null): Promise<void> {
    const p = await this.carregar(tenantId, cartaoId);
    if (unidadeId && p.unidadeId && p.unidadeId !== unidadeId) {
      throw new NotFoundException('Pedido de produção não encontrado');
    }
  }

  // ===== Transições =====
  // Avança o pedido para a próxima etapa HABILITADA da unidade. Só avança.
  // 'entregue' só pelo KDS de entrega quando existe um — e quem diz se a tela é o KDS de entrega é o CADASTRO dela, não o
  // que a tela manda (auditoria do KDS, 11/11/2026: a tela mandava sempre 'entrega' e qualquer KDS concluía o pedido,
  // tirando a senha da TV antes de o cliente retirar). `_escopoDaTela` fica na assinatura só pelos chamadores antigos.
  // `de` = a etapa que a tela VIU: o toque só vale se o cartão ainda está nela. Sem isso, o segundo toque de um toque
  // duplo (ou a tela velha de outro aparelho) relia a etapa nova e avançava mais uma — Iniciar virava Pronto e o "pronto"
  // ia ao delivery (auditoria do KDS, 11/11/2026).
  // `revisao` = a revisão do CONTEÚDO que a tela mostrava (o `alteradoEm` do cartão lido; null = sem alteração — KDS-R6-01,
  // rodada 6): a alteração que pôs a batata no mesmo cartão depois da leitura não sai pronta junto com o hambúrguer. Ausente
  // (a tela antiga), a gravação ainda confere a revisão que o servidor leu.
  // `destinoVisto` = a ESTAÇÃO em que a tela viu o cartão (o `destinoEquipamentoId` lido; null = sem estação) — o
  // "Finalizar todos" a manda (KDS-R1-43): a tela sem "Este KDS" não tem o `equipamentoId` para conferir, e o cartão que
  // outra tela passou à estação seguinte (de novo "recebido") casava com a etapa vista. Ausente, como antes.
  // `lado` = a metade da tela dividida em que o cartão estava ('par' ou 'impar'; ausente = a tela inteira ou a tela antiga):
  // fica na passagem gravada no "Pronto", para dizer em qual das duas bancadas ele foi feito. Não decide nada aqui.
  // Tudo o que é conferido aqui contra a LEITURA vale na gravação: a condição exige a etapa, a estação e a revisão lidas.
  async avancar(
    tenantId: string,
    atorId: string,
    pedidoId: string,
    _escopoDaTela?: string,
    equipamentoId?: string, // KDS que operou o avanço (Fase E — roteamento p/ o próximo)
    de?: string,
    revisao?: string | null,
    destinoVisto?: string | null,
    lado?: LadoDaTela,
  ) {
    const p = await this.carregar(tenantId, pedidoId);
    if (p.status === 'cancelado')
      throw new BadRequestException('Pedido cancelado não avança.');
    if (de !== undefined && de !== null && de !== '' && de !== p.status)
      throw new ConflictException('O cartão já mudou de etapa.');
    if (destinoVisto !== undefined && (destinoVisto ?? null) !== (p.destinoEquipamentoId ?? null))
      throw new ConflictException('Este cartão já passou para outro KDS.');
    if (revisao !== undefined && !mesmaRevisao(p.alteradoEm, revisao)) throw new ConflictException(CARTAO_ALTERADO);
    // A venda foi desfeita (cancelada no painel, pelo canal ou pelo totem) e o card ficou para
    // trás: o cancelamento veio da nuvem e a cozinha tocou no card antes de o sincronismo
    // chegar, ou o aviso à produção falhou. Card de pedido cancelado não avança — sai da fila.
    if (p.comandaId) {
      const venda = await this.situacaoDaVenda(tenantId, p.comandaId);
      if (venda && (venda.comandaCancelada || venda.pedidoCancelado)) {
        await this.cancelarPorComanda(tenantId, null, p.comandaId, 'pedido cancelado');
        throw new BadRequestException('Pedido cancelado: o card saiu da fila.');
      }
    }
    // A tela estava velha: o cartão já passou para outro KDS. Não mexe — senão o toque atrasado do KDS anterior avançaria
    // o cartão no KDS seguinte (Cozinha em estações, entrega 2).
    if (equipamentoId && p.destinoEquipamentoId && p.destinoEquipamentoId !== equipamentoId)
      throw new ConflictException('Este cartão já passou para outro KDS.');
    const { fluxo } = await this.etapasDe(tenantId, p.unidadeId);
    // A próxima etapa pela ORDEM fixa, parando na seguinte que a loja usa (KDS-R1-44): o cartão que estava "em preparo"
    // quando a loja desligou a etapa sai para "pronto" — antes a etapa dele não estava no fluxo e a resposta era "Pedido
    // já concluído." com o cartão preso. A mesma regra do botão da tela (`proximaAcaoNaEstacao`, V74).
    const novo = proximaEtapa(fluxo, p.status);
    if (!novo) throw new BadRequestException(motivoSemProximaEtapa(p.status));
    if (
      novo === 'entregue' &&
      !(await this.ehKdsDeEntrega(tenantId, equipamentoId)) &&
      (await this.temKdsEntrega(tenantId, p.unidadeId))
    ) {
      throw new BadRequestException('A entrega é concluída no KDS de entrega.');
    }
    // PASSAGEM NO PRONTO (Cozinha em estações, entrega 2; decisão do dono em 21/10/2026): a estação onde o cartão está (o
    // destino dele; no cartão sem destino, o KDS que tocou) manda o cartão para o "próximo KDS" quando ele fica PRONTO
    // ali, e ele começa lá como recebido. Antes pulava no primeiro toque (Iniciar) e chegava ao seguinte já em preparo.
    const estacao = p.destinoEquipamentoId ?? equipamentoId ?? null;
    if (novo === 'pronto' && estacao) {
      const proximo = await this.proximoDaEstacao(tenantId, estacao, p.unidadeId ?? null);
      if (proximo) return this.passarAdiante(tenantId, p, estacao, proximo, lado);
    }
    const patch: any = { status: novo };
    // O começo do preparo é o PRIMEIRO: o cartão que passou de estação não perde a hora em que a cozinha começou.
    if (novo === 'preparo' && !p.iniciadoEm) patch.iniciadoEm = new Date();
    if (novo === 'pronto') patch.prontoEm = new Date();
    if (novo === 'entregue') patch.entregueEm = new Date();
    // Gravação condicional: dois toques ao mesmo tempo (duas telas, ou o duplo toque) não avançam duas etapas — e o cartão
    // tem de estar AINDA na estação lida. Sem o destino na condição, o "Iniciar" atrasado da Chapa (calculado quando o
    // cartão estava nela) casava com o cartão que já tinha passado à Montagem, também "recebido", e o punha em preparo lá
    // (auditoria do KDS, rodada 2, KDS-R1-19).
    // E o CONTEÚDO lido (KDS-R6-01, rodada 6): a alteração que pôs um item no cartão entre a leitura (e a ficha preparada
    // com ela) e esta gravação deixava as duas linhas prontas com uma ficha só do hambúrguer. A revisão na condição: o
    // cartão alterado no meio fica na etapa e a tela relê.
    const condicao = and(
      eq(producaoPedido.id, pedidoId),
      eq(producaoPedido.status, p.status),
      p.destinoEquipamentoId ? eq(producaoPedido.destinoEquipamentoId, p.destinoEquipamentoId) : isNull(producaoPedido.destinoEquipamentoId),
      sqlMesmaRevisao(producaoPedido.alteradoEm, p.alteradoEm),
    );
    // A trava do pedido enquanto o cliente altera (mig 517, TR-2): o "Pronto" final da cozinha espera o cliente conferir
    // a mudança (a passagem entre estações, acima, segue). Sem isto, o cartão ficaria pronto e o pedido não — o reflexo
    // no Delivery recusaria calado e ninguém tentaria de novo quando a trava acabasse. A conferência e a gravação vão na
    // MESMA transação, com o pedido do canal travado para leitura (`for share`) — o `travar` trava a mesma linha para
    // gravar: a trava criada entre a leitura e a gravação não deixa mais o cartão "pronto" com o pedido travado (KDS-R2-05).
    // Impressão guiada por etapa (mig 129): se o KDS deste pedido está configurado
    // para imprimir ao chegar nesta etapa, o ticket sai agora (e não no PDV). `equipamentoId` = o KDS que tocou: o cartão
    // sem destino nem setor (o comum, sem estações) não tinha como achar o KDS e o ticket nunca saía (R1).
    // IMP-R4-01 (auditoria da Impressão, rodada 4, 30/11/2026): as fichas eram gravadas DEPOIS do avanço e a falha de uma só ia
    // ao log — com duas impressoras, a 2ª ficha falhava, o cartão ficava pronto com uma e o toque repetido recebia 409. Agora as
    // fichas são preparadas aqui e gravadas NA MESMA TRANSAÇÃO da etapa nova: ou o cartão avança com todas, ou nada muda (503,
    // "toque de novo") e o toque seguinte grava todas (`fichas-da-etapa.ts`).
    const fichas = await this.fichasDaEtapa(tenantId, p, novo, undefined, equipamentoId).catch((e) => {
      throw fichaNaoGravada(p, novo, e);
    });
    let gravandoFichas = false;
    const feito =
      (novo === 'pronto' && p.comandaId) || fichas.length
        ? await repetirNoImpasse(() =>
            this.db.transaction(async (tx: any) => {
              gravandoFichas = false;
              if (novo === 'pronto' && p.comandaId) await this.exigirPedidoSemTrava(tenantId, p.comandaId, tx, 'pronto');
              const r = await tx.update(producaoPedido).set(patch).where(condicao).returning({ id: producaoPedido.id });
              if (r.length && fichas.length) {
                gravandoFichas = true;
                await gravarFichasDaEtapa(tx, fichas);
              }
              return r;
            }),
          ).catch((e: any) => {
            throw gravandoFichas ? fichaNaoGravada(p, novo, e) : e;
          })
        : await this.db.update(producaoPedido).set(patch).where(condicao).returning({ id: producaoPedido.id });
    if (!feito.length) throw await this.recusaDoToque(tenantId, p);
    this.events?.emit('producao.evento', {
      tenantId,
      unidadeId: p.unidadeId,
      setorId: p.setorId,
      destinoEquipamentoId: p.destinoEquipamentoId,
      pedidoId,
      tipo: 'status',
      status: novo,
    });
    // Reflexo no Painel de delivery: quando a produção fica 'pronto', o pedido de
    // delivery ligado à mesma comanda sobe para 'pronto' no listview (ouvido no
    // DeliveryService). Idempotente lá (só se ainda estiver 'confirmado').
    if (novo === 'pronto' && p.comandaId) {
      this.events?.emit('producao.pronto', { tenantId, comandaId: p.comandaId });
    }
    return { ok: true, status: novo };
  }

  /**
   * O pedido ficou PRONTO pela mão de quem está na loja, FORA do KDS — o "Pronto" do painel do Delivery ou do PDV ›
   * Retirada (auditoria do KDS, 11/11/2026, O11): os cartões de KDS da comanda que ainda estavam "a iniciar" ou "em
   * preparo" ficam prontos também. Antes eles ficavam para trás: a TV de senhas mostrava "Preparando" para quem já podia
   * retirar, e o tempo de preparo não era medido. Gravação condicional (só os que ainda não terminaram). Não reavisa o painel
   * (foi ele quem chamou). O reflexo do CANAL não passa por aqui. Devolve quantos cartões mudaram.
   * A VIA QUE ESPERAVA O KDS SAI AQUI (ERR-2021, pedido do dono, 26/12/2026): com a via adiada na chegada, só o toque no KDS a
   * imprimia, e o "Pronto" do Painel ou da Retirada deixava o lanche pronto sem papel. Ela é gravada na MESMA transação dos
   * cartões (IMP-R4-01): se a gravação falha, eles continuam abertos no KDS e o toque lá imprime. A via que já saiu na venda não
   * sai de novo.
   */
  async prontoPeloPedido(tenantId: string, comandaId: string): Promise<number> {
    const agora = new Date();
    const abertos = and(
      eq(producaoPedido.tenantId, tenantId),
      eq(producaoPedido.comandaId, comandaId),
      eq(producaoPedido.destinoTipo, 'kds'),
      inArray(producaoPedido.status, ['recebido', 'preparo']),
    );
    const lidos = await this.db.select().from(producaoPedido).where(abertos);
    if (!lidos.length) return 0;
    const fichas = await this.fichasQueEsperavamOKds(tenantId, comandaId, lidos, 'pronto');
    const feitos = await repetirNoImpasse(() =>
      this.db.transaction(async (tx: any) => {
        const r: { id: string; unidadeId: string | null; setorId: string | null; destinoEquipamentoId: string | null }[] = await tx
          .update(producaoPedido)
          .set({ status: 'pronto', prontoEm: agora, updatedAt: agora })
          .where(abertos)
          .returning({
            id: producaoPedido.id,
            unidadeId: producaoPedido.unidadeId,
            setorId: producaoPedido.setorId,
            destinoEquipamentoId: producaoPedido.destinoEquipamentoId,
          });
        // Só a ficha do cartão que ESTA gravação fechou: o que o KDS terminou no meio já saiu com a dele.
        const fechados = new Set(r.map((c) => c.id));
        await gravarFichasDaEtapa(tx, fichas.filter((f) => fechados.has(String(f.pedidoId))));
        return r;
      }),
    );
    for (const c of feitos)
      this.events?.emit('producao.evento', {
        tenantId,
        unidadeId: c.unidadeId,
        setorId: c.setorId,
        destinoEquipamentoId: c.destinoEquipamentoId,
        pedidoId: c.id,
        tipo: 'status',
        status: 'pronto',
      });
    return feitos.length;
  }

  /**
   * As fichas que o KDS ainda ia imprimir destes cartões (ERR-2021 — `via-que-esperava-o-kds.ts`), prontas para gravar. Só
   * quando a via foi ADIADA na chegada, pelas mesmas duas regras de quem adia (ERR-436); a loja em que a via já saiu na venda não
   * recebe outra. Uma por impressora, a do despacho primeiro, com o mesmo texto da ficha da etapa. Quem monta a ficha nunca segura
   * quem chamou: o que não deu para montar fica no log.
   */
  private async fichasQueEsperavamOKds(
    tenantId: string,
    comandaId: string,
    cartoes: (typeof producaoPedido.$inferSelect)[],
    ate: 'pronto' | 'entregue',
  ): Promise<JobImpressao[]> {
    try {
      const unidadeId = cartoes[0]?.unidadeId ?? null;
      const armados = (
        await this.db
          .select({
            id: equipamento.id,
            etapa: equipamento.imprimeNoStatus,
            escopo: equipamento.escopo,
            canal: sql<string | null>`${sqlCanalDoKds(sql`${equipamento.id}`, sql`${equipamento.tenantId}`)}`,
          })
          .from(equipamento)
          .where(
            and(
              eq(equipamento.tenantId, tenantId),
              eq(equipamento.tipo, 'kds'),
              eq(equipamento.ativo, true),
              eq(equipamento.imprimeAoAvancar, true),
              lojaOuRede(unidadeId),
            ),
          )
          .orderBy(equipamento.id)
      ).filter((k) => kdsRecebeAOrigem(k.canal, cartoes[0]?.origem ?? null));
      if (!armados.length) return [];
      const c = await this.contextoDaComanda(tenantId, comandaId);
      if (!c?.daProducao.length) return [];
      const loja = c.ctx.unidadeId ?? null;
      const origem = c.ctx.origem ?? null;
      const estacoes = await this.modoEstacoes(this.db, tenantId, loja, origem);
      const esperava =
        (await this.completaDaRetiradaEsperaOKds(this.db, tenantId, loja, c.ctx, estacoes)) ||
        (await this.producaoAdiadaAteOKds(
          this.db,
          tenantId,
          loja,
          estacoes,
          (await this.carregarConfigCupom(this.db, tenantId, loja)).adiarProducao,
          origem,
        ));
      if (!esperava) return [];
      const corrente = await this.correnteDosKds(tenantId, unidadeId);
      const doPedido = await this.cartoesDaConferencia(tenantId, comandaId, cartoes.map((p) => p.id), []);
      const fichas: JobImpressao[] = [];
      const impressoras = new Set<string>();
      for (const p of cartoes) {
        let caminho: string[] | null = null;
        if (p.destinoEquipamentoId) {
          caminho = [p.destinoEquipamentoId];
          for (let k = proximoEfetivo(corrente, p.destinoEquipamentoId, unidadeId); k && !caminho.includes(k); k = proximoEfetivo(corrente, k, unidadeId))
            caminho.push(k);
        }
        for (const k of kdsQueAindaImprimiriam(p, armados, caminho, ate)) {
          const noKds = { ...p, destinoEquipamentoId: k.id };
          const novas = (await this.fichasDaEtapa(tenantId, noKds, String(k.etapa), k.escopo === 'despacho' ? doPedido : undefined, k.id)).filter(
            (f) => !impressoras.has(String(f.equipamentoId)),
          );
          for (const f of novas) impressoras.add(String(f.equipamentoId));
          fichas.push(...novas);
          // O cartão sem destino sai UMA vez (a mesma regra da ficha da etapa): no primeiro KDS que tem impressora.
          if (!caminho && novas.length) break;
        }
      }
      return fichas;
    } catch (e: any) {
      new Logger('KDS').warn(`a via que esperava o KDS não foi montada (comanda ${comandaId}): ${e?.message ?? e}`);
      return [];
    }
  }

  /**
   * O pedido SAIU sem nunca ficar pronto no KDS (ERR-2021): o "Entregar" da retirada, a conclusão pelo Painel ou o canal que
   * finalizou fecham o cartão direto, e a via que esperava o KDS nunca saía. Aqui ela sai, uma vez por cartão e impressora — o id do
   * trabalho vem dos dois (V42), então repetir não imprime de novo. Só no banco que imprime (na nuvem com o servidor da loja ligado, é ele
   * quem faz, em até um minuto — `viasDoQueSaiuSemPronto`). Nunca segura a entrega. Devolve quantas gravou.
   */
  async viaDoQueSaiuSemPronto(tenantId: string, comandaId: string): Promise<number> {
    try {
      const cartoes = await this.db
        .select()
        .from(producaoPedido)
        .where(
          and(
            eq(producaoPedido.tenantId, tenantId),
            eq(producaoPedido.comandaId, comandaId),
            eq(producaoPedido.destinoTipo, 'kds'),
            eq(producaoPedido.status, 'entregue'),
            isNull(producaoPedido.prontoEm),
          ),
        );
      if (!cartoes.length || (await edgeAtivo(this.db, tenantId, cartoes[0].unidadeId ?? null))) return 0;
      // A situação de antes de sair: em preparo, se a cozinha começou (a etapa do começo já tinha imprimido); senão, a iniciar. A
      // ficha de quem imprime na ENTREGA fica de fora: o próprio KDS a imprime ao entregar.
      const antes = cartoes.map((p) => ({ ...p, status: p.iniciadoEm ? 'preparo' : 'recebido' }));
      const fichas = await this.fichasQueEsperavamOKds(tenantId, comandaId, antes, 'pronto');
      let gravadas = 0;
      for (const f of fichas) {
        const r = await this.db
          .insert(impressaoJob)
          .values({
            id: uuidDeChave('via-do-que-saiu-sem-pronto', tenantId, f.pedidoId, f.equipamentoId),
            tenantId,
            unidadeId: f.unidadeId ?? null,
            equipamentoId: f.equipamentoId,
            pedidoId: f.pedidoId ?? null,
            comandaId: f.comandaId ?? null,
            via: f.via,
            conteudo: f.conteudo,
          })
          .onConflictDoNothing()
          .returning({ id: impressaoJob.id });
        gravadas += r.length;
      }
      return gravadas;
    } catch (e: any) {
      new Logger('KDS').warn(`a via do pedido que saiu sem o pronto não foi gravada (comanda ${comandaId}): ${e?.message ?? e}`);
      return 0;
    }
  }

  private vendoOsQueSairam = false;
  // ONDE RODA: só no servidor da loja — é ele que imprime, e o pedido concluído na nuvem (o canal finalizou, o Painel aberto fora da
  // loja) fecha o cartão daqui pela sincronização, sem passar por serviço nenhum (ERR-2021). Na loja só da nuvem, a via sai na hora.
  // `soEmpresas` = só estas empresas (o teste).
  @Interval(60_000)
  async viasDoQueSaiuSemPronto(soEmpresas?: string[]): Promise<number> {
    if (!ehServidorLocal() || this.vendoOsQueSairam) return 0;
    this.vendoOsQueSairam = true;
    try {
      const filtro = soEmpresas?.length ? sql`and em.id in (${sql.join(soEmpresas.map((t) => sql`${t}::uuid`), sql`, `)})` : sql``;
      // Os que saíram há pouco: pela data de mudança (a que o índice da sincronização cobre) e pela de entrega. O que já imprimiu
      // depois de sair não volta à lista.
      const r: any = await this.db.execute(sql`
        select pp.tenant_id, pp.comanda_id
          from empresa em
          join producao_pedido pp on pp.tenant_id = em.id and pp.updated_at > now() - interval '15 minutes'
         where pp.status = 'entregue' and pp.pronto_em is null and pp.destino_tipo = 'kds' and pp.comanda_id is not null
           and pp.entregue_em > now() - interval '15 minutes' ${filtro}
           and exists (select 1 from equipamento e
                        where e.tenant_id = pp.tenant_id and e.tipo = 'kds' and e.ativo and e.imprime_ao_avancar)
           and exists (select 1 from pedido_externo pe
                        where pe.tenant_id = pp.tenant_id and pe.comanda_id = pp.comanda_id
                          and pe.canal is distinct from 'totem' and pe.canal is distinct from 'gogem' and pe.status <> 'cancelado')
         group by pp.tenant_id, pp.comanda_id`);
      let gravadas = 0;
      for (const l of (r.rows ?? r) as { tenant_id: string; comanda_id: string }[])
        gravadas += await this.viaDoQueSaiuSemPronto(l.tenant_id, l.comanda_id);
      return gravadas;
    } catch (e: any) {
      new Logger('KDS').warn(`as vias dos pedidos que saíram sem o pronto não foram conferidas (tenta na próxima volta): ${e?.message ?? e}`);
      return 0;
    } finally {
      this.vendoOsQueSairam = false;
    }
  }

  // O "quando ficar pronto, vai para" da estação. Segue a CORRENTE até o primeiro KDS de cozinha ligado: um KDS desligado
  // ou revogado no meio (Chapa → Montagem desligada → Despacho) é pulado — antes a Chapa "terminava ali", o pronto ia ao
  // canal e o despacho mostrava o pedido como já despachado (auditoria do KDS, 11/11/2026, R9). A tela de ENTREGA (só
  // senhas) nunca recebe pedido em andamento: lá o cartão chegava "recebido", não aceitava toque e o pedido ficava preso
  // (R3) — vale como "termina aqui". Um círculo antigo no cadastro não trava (cada KDS é visitado uma vez).
  // `loja` = a loja do CARTÃO: o KDS da rede segue o "vai para" daquela loja e o KDS de outra loja nunca é destino (KDS-R2-02).
  private async proximoDaEstacao(tenantId: string, estacaoId: string, loja: string | null = null): Promise<string | null> {
    if (!UUID_RE.test(String(estacaoId))) return null;
    return proximoEfetivo(await this.correnteDosKds(tenantId, loja), estacaoId, loja);
  }

  // As telas de KDS da empresa como a corrente precisa (regras em `common/fluxo-kds`). Com `loja`, o KDS da rede segue o
  // "vai para" daquela loja (`vaiDaLoja`, KDS-R2-02).
  private async correnteDosKds(tenantId: string, loja: string | null = null, db: any = this.db): Promise<Map<string, TelaDaCorrente>> {
    // A mesma montagem da revogação do KDS (`common/vai-da-loja`).
    return correnteDosKdsComum(db, tenantId, loja);
  }

  /**
   * O "vai para" POR LOJA dos KDS da rede (auditoria do KDS, rodada 2, KDS-R2-02): {kdsDaRede: próximo | null}, guardado na
   * linha da EMPRESA de `kds_cor_config.rota`, chave `vai:<loja>` (a mesma linha e o mesmo cuidado da rota da loja — V59,
   * nunca uma linha da loja criada só para isso). Vazio = a loja segue o cadastro do KDS. Leitura que nunca derruba quem chama.
   */
  private async vaiDaLoja(tenantId: string, loja: string, db: any = this.db): Promise<Record<string, string | null>> {
    return lerVaiDaLoja(db, tenantId, loja);
  }

  // O KDS que tocou é a tela de ENTREGA (só senhas)? Decide pelo cadastro — nunca pelo que a tela manda.
  private async ehKdsDeEntrega(tenantId: string, equipamentoId?: string | null): Promise<boolean> {
    if (!equipamentoId || !UUID_RE.test(String(equipamentoId))) return false;
    const [k] = await this.db
      .select({ escopo: equipamento.escopo })
      .from(equipamento)
      .where(and(eq(equipamento.tenantId, tenantId), eq(equipamento.id, equipamentoId), eq(equipamento.tipo, 'kds')));
    return k?.escopo === 'entrega';
  }

  // A impressora é uma impressora LIGADA desta empresa, da loja do pedido ou da rede?
  private async impressoraServe(tenantId: string, impressoraId: string, unidadeId: string | null): Promise<boolean> {
    if (!UUID_RE.test(String(impressoraId))) return false;
    const [i] = await this.db
      .select({ id: equipamento.id })
      .from(equipamento)
      .where(
        and(
          eq(equipamento.tenantId, tenantId),
          eq(equipamento.id, impressoraId),
          eq(equipamento.tipo, 'impressora'),
          eq(equipamento.ativo, true),
          lojaOuRede(unidadeId),
        ),
      );
    return !!i;
  }

  /**
   * A VIA DE PRODUÇÃO SÓ EM IMPRESSORA DE PRODUÇÃO (pedido do dono, 24/12/2026 — `impressoraRecebeProducao`). Lê as impressoras
   * de produção da loja — ligadas, com "Faz produção", da loja ou da rede: a mesma régua do roteamento (`rotearProducao`) — e
   * devolve a conferência de cada uma: a de produção recebe; a de caixa só quando a loja não tem nenhuma de produção.
   */
  private async quemRecebeProducao(db: any, tenantId: string, unidadeId: string | null): Promise<(id: string | null | undefined) => boolean> {
    const deProducao: { id: string }[] = await db
      .select({ id: equipamento.id })
      .from(equipamento)
      .where(
        and(
          eq(equipamento.tenantId, tenantId),
          eq(equipamento.tipo, 'impressora'),
          eq(equipamento.ativo, true),
          eq(equipamento.fazProducao, true),
          lojaOuRede(unidadeId),
        ),
      );
    const ids = new Set(deProducao.map((e) => e.id));
    return (id) => impressoraRecebeProducao(!!id && ids.has(id), ids.size > 0);
  }

  // A estação marcou PRONTO e tem "próximo KDS": o cartão passa para lá e começa como recebido, e a passagem fica no
  // cartão (`estacoes`, mig 334) para o despacho mostrar o andamento. Não é o pronto do PEDIDO: nada vai ao canal nem ao
  // painel de delivery — o aviso de pronto sai quando o pedido termina (no último KDS ou no despacho). `lado` (a metade da tela
  // dividida em que o cartão estava) vai junto na passagem: diz em qual das duas bancadas ele foi feito.
  private async passarAdiante(tenantId: string, p: any, estacao: string, proximoLido: string, lado?: LadoDaTela) {
    const passagens = [...lerEstacoes(p.estacoes), { kds: estacao, pronto: new Date().toISOString(), ...(lado ? { lado } : {}) }];
    // A estação imprime ao marcar pronto, se o ajuste DELA pede (a etapa é dela). IMP-R4-01 (rodada 4): a ficha é preparada aqui e
    // gravada NA transação da passagem — antes ela era gravada depois e a falha deixava o cartão na estação seguinte sem a ficha.
    const fichas = await this.fichasDaEtapa(tenantId, { ...p, destinoEquipamentoId: estacao }, 'pronto').catch((e) => {
      throw fichaNaoGravada(p, 'pronto', e);
    });
    let gravandoFichas = false;
    // O destino ainda LIGADO na gravação (de passagem DP-K3): o "Pronto" calculava o próximo KDS e gravava depois — se o
    // `revogar` dele confirmasse no meio, o cartão parava no KDS desligado, fora de todas as filas (o sintoma do R1-05).
    // O destino fica preso para leitura (`for share`, que conflita com o UPDATE do `revogar`): ou a passagem grava antes
    // (e o `revogar` leva o cartão adiante), ou ela vê o desligado e recalcula o próximo de verdade.
    const proximo = await this.db.transaction(async (tx: any) => {
      const ligado = async (id: string) => {
        const r: any = await tx.execute(sql`
          select 1 from equipamento where tenant_id = ${tenantId} and id = ${id}::uuid and ativo and revogado_em is null for share`);
        return (r.rows ?? r).length > 0;
      };
      let destino: string | null = proximoLido;
      if (!(await ligado(destino))) {
        destino = await this.proximoDaEstacao(tenantId, estacao, p.unidadeId ?? null);
        if (!destino || !(await ligado(destino)))
          throw new ConflictException('A estação seguinte acabou de ser desligada. A tela vai atualizar: toque de novo.');
      }
      const feito = await tx
        .update(producaoPedido)
        .set({ status: 'recebido', destinoEquipamentoId: destino, estacoes: passagens })
        .where(
          and(
            eq(producaoPedido.id, p.id),
            eq(producaoPedido.status, p.status),
            p.destinoEquipamentoId ? eq(producaoPedido.destinoEquipamentoId, p.destinoEquipamentoId) : isNull(producaoPedido.destinoEquipamentoId),
            // O conteúdo lido (KDS-R6-01): a batata posta no cartão depois da leitura não passa à estação seguinte como feita aqui.
            sqlMesmaRevisao(producaoPedido.alteradoEm, p.alteradoEm),
          ),
        )
        .returning({ id: producaoPedido.id });
      if (!feito.length) throw await this.recusaDoToque(tenantId, p, tx);
      if (fichas.length) {
        gravandoFichas = true;
        await gravarFichasDaEtapa(tx, fichas);
      }
      return destino;
    }).catch((e: any) => {
      throw gravandoFichas ? fichaNaoGravada(p, 'pronto', e) : e;
    });
    // Para o KDS seguinte é um cartão novo: ele apita (cada tela confere se o cartão é dela).
    this.events?.emit('producao.evento', {
      tenantId,
      unidadeId: p.unidadeId,
      setorId: p.setorId,
      destinoEquipamentoId: proximo,
      pedidoId: p.id,
      tipo: 'novo',
    });
    return { ok: true, status: 'recebido', passouPara: proximo };
  }

  /**
   * O toque que não gravou (a condição da etapa, do destino e da revisão não casou): diz por quê — o cartão ainda na mesma
   * etapa e estação com outra revisão foi ALTERADO depois da leitura (KDS-R6-01); o resto é a etapa que já mudou.
   */
  private async recusaDoToque(tenantId: string, p: any, db: any = this.db): Promise<ConflictException> {
    const [agora] = await db
      .select({ status: producaoPedido.status, destino: producaoPedido.destinoEquipamentoId, alteradoEm: producaoPedido.alteradoEm })
      .from(producaoPedido)
      .where(and(eq(producaoPedido.tenantId, tenantId), eq(producaoPedido.id, p.id)));
    const mesmaEtapa = agora && agora.status === p.status && (agora.destino ?? null) === (p.destinoEquipamentoId ?? null);
    return new ConflictException(mesmaEtapa && !mesmaRevisao(agora.alteradoEm, p.alteradoEm) ? CARTAO_ALTERADO : 'O cartão já mudou de etapa.');
  }

  // Limpa a fila do KDS: avança TODOS os cards ativos até saírem (concluir ou migrar
  // para o próximo KDS). Uma requisição só (o KDS não dispara um POST por card).
  // `avancar` tem efeito por card (roteia p/ próximo KDS, imprime na etapa, reflete no
  // delivery) — não dá pra bulkar cru; então rodamos os cards em PARALELO com limite
  // de concorrência (era sequencial: 150 cards × até 6 passos × ~5 queries em série
  // estourava o timeout do proxy e limpava parcial).
  async limparFila(
    tenantId: string,
    atorId: string,
    opts: {
      setorId?: string;
      unidadeId?: string;
      canal?: string;
      equipamentoId?: string;
      ids?: string[];
      vistos?: CartaoVisto[];
    } = {},
    atorPerfil?: string,
  ) {
    const { pedidos } = await this.filaKds(tenantId, opts);
    // `ids` = os cartões que a tela mostra: com o sub-filtro "Totens" (ou uma etapa) escolhido, o "Finalizar todos"
    // finalizava também o PDV e as mesas que a tela escondia (auditoria do KDS, 11/11/2026). Sem `ids` (tela antiga),
    // a fila inteira, como antes. Sempre dentro da fila deste KDS.
    // `vistos` (KDS-R1-43, a tela de hoje): a etapa, a estação e a revisão de cada cartão como a tela os mostrava. O 1º
    // avanço confere as três NA GRAVAÇÃO (`avancar` com `de`, `revisao` e `destinoVisto`): a tela filtrada em "A iniciar"
    // levava a "entregue" o cartão que a outra tela tinha acabado de iniciar. O que mudou fica onde está, como "parado".
    const daTela = opts.vistos ? new Set(opts.vistos.map((c) => c.id)) : opts.ids ? new Set(opts.ids) : null;
    const visto = new Map((opts.vistos ?? []).map((c) => [c.id, c]));
    const ativos = (pedidos as any[]).filter(
      (p) => p.status !== 'cancelado' && p.status !== 'entregue' && (!daTela || daTela.has(p.id)),
    );
    let avancados = 0;
    // O RESULTADO POR CARTÃO (auditoria do KDS, rodada 3, KDS-R3-04): `avancados` conta as ETAPAS (um cartão que passou
    // por 3 dá 3) e a tela dizia "3 pedidos finalizados" para um pedido só — e "1 pedido finalizado" quando a trava do cliente
    // segurou o cartão em preparo. Agora cada cartão diz onde terminou: concluído, cancelado, encaminhado ao próximo KDS ou
    // PARADO nesta tela, com o motivo da recusa que o segurou.
    type Fim = { id: string; situacao: 'concluido' | 'cancelado' | 'encaminhado' | 'parado'; motivo?: string };
    const resultados: Fim[] = [];
    // Avança um card até ele sair desta fila (concluído/cancelado ou roteado p/ outro KDS).
    const finalizarUm = async (p: any) => {
      let motivo: string | undefined;
      // Este lote avançou o cartão pelo menos uma vez? O que ele NÃO avançou nunca conta como concluído nem encaminhado POR
      // ele (KDS-R1-43): a outra tela que o concluiu no meio não vira "1 pedido finalizado" aqui.
      let andou = false;
      const v = visto.get(p.id);
      for (let i = 0; i < 6; i++) {
        let novo: string;
        try {
          // O 1º avanço confere o que a tela viu; os seguintes continuam de onde o servidor deixou (é o "até sair daqui").
          const r = i === 0 && v
            ? await this.avancar(tenantId, atorId, p.id, 'entrega', opts.equipamentoId, v.de, v.revisao, v.destino)
            : await this.avancar(tenantId, atorId, p.id, 'entrega', opts.equipamentoId);
          novo = (r as any)?.status;
          andou = true;
          avancados++; // JS single-thread: ++ é seguro mesmo com Promise.all
        } catch (e: any) {
          motivo = typeof e?.message === 'string' && e.message ? e.message : 'Não avançou.';
          break; // já concluído ou não avança mais
        }
        if (novo === 'entregue' || novo === 'cancelado') break;
        // Roteou para outro KDS? (destino diferente do KDS operado → saiu desta fila).
        if (opts.equipamentoId) {
          const [atual] = await this.db
            .select({ destino: producaoPedido.destinoEquipamentoId })
            .from(producaoPedido)
            .where(eq(producaoPedido.id, p.id));
          if (atual?.destino && atual.destino !== opts.equipamentoId) break;
        }
      }
      const [fim] = await this.db
        .select({ status: producaoPedido.status, destino: producaoPedido.destinoEquipamentoId })
        .from(producaoPedido)
        .where(eq(producaoPedido.id, p.id));
      // O cancelado é cancelado (o canal cancelou: o próprio `avancar` tira o cartão — KDS-R3-04, rodada 4); o resto só
      // conta como concluído/encaminhado se ESTE lote andou com ele (KDS-R1-43).
      if (fim?.status === 'cancelado') resultados.push({ id: p.id, situacao: 'cancelado' });
      else if (!andou) resultados.push({ id: p.id, situacao: 'parado', motivo: motivo ?? 'Não avançou.' });
      else if (fim?.status === 'entregue') resultados.push({ id: p.id, situacao: 'concluido' });
      else if (opts.equipamentoId && fim?.destino && fim.destino !== opts.equipamentoId) resultados.push({ id: p.id, situacao: 'encaminhado' });
      else resultados.push({ id: p.id, situacao: 'parado', motivo: motivo ?? 'Não avançou.' });
    };
    // Lotes concorrentes (limite < pool de conexões p/ não esgotar).
    const CONC = 8;
    for (let i = 0; i < ativos.length; i += CONC) {
      await Promise.all(ativos.slice(i, i + CONC).map(finalizarUm));
    }
    // O cartão que a tela MANDOU e que já não está vivo nesta fila (outra tela o concluiu, passou adiante, ou o canal o
    // cancelou depois da leitura) também tem resultado — nunca some calado da resposta (KDS-R1-43/51), e nunca conta como
    // finalizado por este lote.
    if (daTela) {
      const tratados = new Set(ativos.map((p) => p.id));
      const fora = [...daTela].filter((id) => !tratados.has(id));
      if (fora.length) {
        // A rota só deixa passar uuid (`lerPedidoDoFinalizar`); quem chama o serviço direto pode mandar outra coisa.
        const consultaveis = fora.filter((id) => UUID_RE.test(String(id)));
        const agora = consultaveis.length
          ? await this.db
              .select({ id: producaoPedido.id, status: producaoPedido.status, destino: producaoPedido.destinoEquipamentoId })
              .from(producaoPedido)
              .where(and(eq(producaoPedido.tenantId, tenantId), inArray(producaoPedido.id, consultaveis)))
          : [];
        const porId = new Map(agora.map((c: any) => [String(c.id), c]));
        for (const id of fora) {
          const c: any = porId.get(id);
          if (c?.status === 'cancelado') resultados.push({ id, situacao: 'cancelado' });
          else if (c?.status === 'entregue') resultados.push({ id, situacao: 'parado', motivo: 'O pedido já foi concluído em outra tela.' });
          else if (c && opts.equipamentoId && c.destino && c.destino !== opts.equipamentoId)
            resultados.push({ id, situacao: 'parado', motivo: 'Este cartão já passou para outro KDS.' });
          else resultados.push({ id, situacao: 'parado', motivo: 'O cartão não está mais na fila deste KDS.' });
        }
      }
    }
    const quantos = (s: Fim['situacao']) => resultados.filter((r) => r.situacao === s).length;
    // Limpar a tela inteira é a ação de maior consequência do KDS: UM registro, com quem fez,
    // em qual KDS e quais senhas saíram (até 60) — não um registro por card.
    if (ativos.length) {
      await this.auditoria.registrar({
        tenantId,
        unidadeId: opts.unidadeId ?? null,
        atorId,
        atorPerfil: atorPerfil ?? null,
        tipo: 'producao',
        acao: 'limpou_fila_kds',
        origem: 'kds',
        entidadeTipo: 'kds',
        entidadeId: opts.equipamentoId ?? null,
        detalhe: {
          cards: ativos.length,
          avancos: avancados,
          concluidos: quantos('concluido'),
          // KDS-R3-04, rodada 4: o cancelado no meio do lote é contado à parte (não é um "finalizado").
          cancelados: quantos('cancelado'),
          encaminhados: quantos('encaminhado'),
          parados: quantos('parado'),
          canal: opts.canal ?? 'todos',
          kds: (await this.nomesDeEquipamentos(tenantId, opts.equipamentoId ? [opts.equipamentoId] : []))[0] ?? null,
          setor: await this.nomeDoSetor(tenantId, opts.setorId),
          senhas: ativos.slice(0, 60).map((p) => rotuloSenha(p.senha, p.senhaPrefixo) || (p.mesa ? `mesa ${p.mesa}` : `nº ${p.numero ?? '?'}`)),
        },
      });
    }
    // `avancados` (as etapas) fica para a tela antiga; a nova lê as contagens por cartão. `cartoes` = os cartões com
    // resultado (os que a tela mandou, inclusive o que já tinha saído da fila — KDS-R1-43).
    return {
      ok: true,
      avancados,
      cartoes: resultados.length,
      concluidos: quantos('concluido'),
      cancelados: quantos('cancelado'),
      encaminhados: quantos('encaminhado'),
      parados: quantos('parado'),
      resultados,
    };
  }

  // ===== Histórico do KDS (auditoria) =====
  /** O que a tela do KDS mostra em "Histórico": as ações de consequência, da loja ou da rede. */
  historicoKds(tenantId: string, unidadeId?: string | null, limite = 60) {
    return this.auditoria.listarPorAcoes(tenantId, ACOES_KDS, { unidadeId: unidadeId ?? null, limite });
  }

  /** Nomes dos equipamentos da empresa, na ordem dos ids (o que não existe fica de fora). */
  private async nomesDeEquipamentos(tenantId: string, ids: string[]): Promise<string[]> {
    if (!ids.length) return [];
    const rows = await this.db
      .select({ id: equipamento.id, nome: equipamento.nome })
      .from(equipamento)
      .where(and(eq(equipamento.tenantId, tenantId), inArray(equipamento.id, ids)));
    return ids.map((id) => rows.find((r) => r.id === id)?.nome).filter((n): n is string => !!n);
  }

  private async nomeDoSetor(tenantId: string, setorId?: string | null): Promise<string | null> {
    if (!setorId) return null;
    const [r] = await this.db.select({ nome: setor.nome }).from(setor).where(and(eq(setor.tenantId, tenantId), eq(setor.id, setorId)));
    return r?.nome ?? null;
  }

  // Enfileira o ticket quando o pedido AVANÇA para a etapa configurada no KDS.
  // O KDS pode ser o destino explícito do pedido ou, no legado (sem equipamento),
  // qualquer KDS ativo do mesmo setor com a regra ligada. `cartoes`: os cartões cujos itens vão no ticket (o despacho
  // imprime o pedido inteiro num ticket só); sem ele, só os do próprio cartão.
  private async imprimirNaEtapa(tenantId: string, p: any, novoStatus: string, cartoes?: string[], kdsQueTocou?: string | null) {
    await gravarFichasDaEtapa(this.db, await this.fichasDaEtapa(tenantId, p, novoStatus, cartoes, kdsQueTocou));
  }

  // As fichas da etapa PREPARADAS (o texto e a impressora de cada uma), sem gravar: o avanço do KDS, a passagem entre estações e
  // as duas ações do despacho as gravam na MESMA transação da etapa nova (IMP-R4-01 — o despacho na rodada 5; `fichas-da-etapa.ts`).
  private async fichasDaEtapa(
    tenantId: string,
    p: any,
    novoStatus: string,
    cartoes?: string[],
    kdsQueTocou?: string | null,
  ): Promise<JobImpressao[]> {
    const fichas: JobImpressao[] = [];
    const cond = [
      eq(equipamento.tenantId, tenantId),
      eq(equipamento.tipo, 'kds'),
      eq(equipamento.ativo, true),
      eq(equipamento.imprimeAoAvancar, true),
      eq(equipamento.imprimeNoStatus, novoStatus),
    ];
    const daLoja = lojaOuRede(p.unidadeId);
    if (daLoja) cond.push(daLoja);
    if (p.destinoEquipamentoId) cond.push(eq(equipamento.id, p.destinoEquipamentoId));
    else if (p.setorId) cond.push(eq(equipamento.setorId, p.setorId));
    let kdss = await this.db
      .select({
        id: equipamento.id,
        impressoraDestinoId: equipamento.impressoraDestinoId,
        canal: sql<string | null>`${sqlCanalDoKds(sql`${equipamento.id}`, sql`${equipamento.tenantId}`)}`,
      })
      .from(equipamento)
      .where(and(...cond))
      .orderBy(equipamento.id);
    // Cartão sem destino nem setor (o comum, sem estações: o balcão, a mesa e o totem nascem assim). A venda NÃO imprimiu
    // a via porque a loja tem um KDS "armado" (`criarPedidos`, adiar a produção) — então o ticket tem de sair aqui, UMA vez:
    // pelo KDS que tocou, se ele imprime nesta etapa, senão pelo primeiro KDS da loja que imprime nela. Antes a função
    // voltava sem imprimir e a cozinha ficava sem o papel (auditoria do KDS, 11/11/2026, R1).
    // A reserva só vale entre os KDS do CANAL do cartão (21/12/2026, a régua de `canal-do-kds.ts`): com o despacho do balcão
    // armado no "pronto", o "Pronto" da entrega dado na Montagem do delivery imprimia o pedido de entrega na impressora do
    // balcão. Nenhum KDS armado do canal = não imprime. O KDS que tocou, armado, continua vencendo.
    if (!p.destinoEquipamentoId && !p.setorId) {
      const doToque = kdsQueTocou ? kdss.find((k: any) => k.id === kdsQueTocou) : undefined;
      kdss = doToque ? [doToque] : kdss.filter((k: any) => kdsRecebeAOrigem(k.canal, p.origem)).slice(0, 1);
    }
    if (!kdss.length) return fichas;

    // O item tirado da comanda não sai no ticket (como já não aparece no cartão — ERR-260).
    // IMP-R6-02 (auditoria da Impressão, rodada 6, 01/12/2026): a ficha do pedido INTEIRO (o despacho junta os cartões) somava as
    // cópias da MESMA linha da venda — o hambúrguer que passa pela Chapa e pela Montagem está nos dois cartões, e a ficha mandava
    // embalar "1x Burger" duas vezes enquanto a tela do despacho mostrava uma. Agora a MESMA regra da tela
    // (`consolidarCopiasDaLinha`, KDS-R4-01): as cópias da linha (`comandaItemId`) viram uma; duas linhas de verdade continuam duas;
    // o item sem a linha (legado) fica como está; e o "Tirar" de uma cópia vale para todas (por isso o removido é lido e sai
    // depois de juntar). A ficha de UM cartão (a da estação) não muda: cada linha aparece nele uma vez.
    const itens = consolidarCopiasDaLinha(
      await this.db
        .select()
        .from(producaoPedidoItem)
        .where(cartoes?.length ? inArray(producaoPedidoItem.pedidoId, cartoes) : eq(producaoPedidoItem.pedidoId, p.id)),
    ).filter((i) => i.status !== 'removido');
    if (!itens.length) return fichas;
    const ctx: any = {
      tenantId,
      unidadeId: p.unidadeId,
      comandaId: p.comandaId,
      setorId: p.setorId,
      senha: p.senha,
      // A origem da senha (B balcão, D delivery — mig 275): sem ela o ticket da etapa saía "SENHA 12" em vez de "B-12".
      senhaPrefixo: p.senhaPrefixo ?? null,
      origem: p.origem,
      plataforma: p.plataforma,
      senhaPlataforma: p.senhaPlataforma,
      mesa: p.mesa,
      consumo: p.consumo,
      cliente: p.comandaId
        ? (await this.db.select({ cliente: comanda.cliente }).from(comanda).where(and(eq(comanda.id, p.comandaId), eq(comanda.tenantId, tenantId))))[0]?.cliente ?? null
        : null,
      pedidoNumero: p.comandaId ? await numeroDoPedidoDaVenda(this.db, tenantId, p.comandaId) : null,
      // Pedido IGUAL ainda sem o "São dois pedidos" (mig 360): o ticket da etapa também avisa.
      repetido: await marcaAbertaDaComanda(this.db, tenantId, p.comandaId),
    };
    const ppEtapa = await this.carregarPerfilProducao(this.db, tenantId, p.unidadeId, p.origem, p.plataforma);
    const conteudo = this.renderTicket(
      ctx,
      itens.map((i) => ({
        descricao: i.descricao,
        quantidade: Number(i.quantidade),
        complementosTexto: i.complementosTexto ?? undefined,
        observacao: i.observacao ?? undefined,
      })),
      p.numero ?? 0,
      ppEtapa,
    );
    // IMP-R3-04 (auditoria da Impressão, rodada 3, 30/11/2026): dois KDS ativos no mesmo setor com a mesma impressora (ou um com
    // ela escolhida e o outro herdando a do setor) gravavam DUAS fichas iguais nela num avanço só. Uma via por impressora
    // distinta — as cópias são as configuradas na impressora.
    const jaGravadas = new Set<string>();
    // A ficha é a via de produção: só em impressora de produção (pedido do dono, 24/12/2026 — `impressoraRecebeProducao`).
    const recebe = await this.quemRecebeProducao(this.db, tenantId, p.unidadeId ?? null);
    for (const k of kdss) {
      // Sem impressora explícita, cai na padrão do setor do pedido — DA LOJA do pedido. A escolhida só vale se ainda é uma
      // impressora ligada da empresa, da loja do pedido (ou da rede): desligada, excluída ou de outra loja, o ticket iria
      // para onde ninguém pega (R10) — fica no log e cai na do setor.
      let alvo = k.impressoraDestinoId;
      if (alvo && !(await this.impressoraServe(tenantId, alvo, p.unidadeId ?? null))) {
        new Logger('KDS').warn(`ticket da etapa: a impressora escolhida no KDS ${k.id} não está ligada nesta loja — usando a do setor`);
        alvo = null;
      }
      // IMP-R6-07 (auditoria da Impressão, rodada 6, 01/12/2026): a ficha de produção é texto ESC/POS. A impressora da etapa já
      // configurada como etiquetadora ZPL/EPL recebia a ficha (o despacho confirmava a etapa e o PC mandava ESC/POS à Zebra). A
      // reimpressão já conferia a matriz documento × linguagem; a criação da ficha não. Agora a escolhida que não serve RECUSA a
      // etapa (409, nada muda — a ficha é preparada antes da transação) com o motivo e onde trocar; a padrão do setor é a 1ª
      // que serve — só as que não servem, a mesma recusa.
      if (alvo) {
        const [escolhida] = await this.db
          .select({ nome: equipamento.nome, linguagemEtiqueta: equipamento.linguagemEtiqueta })
          .from(equipamento)
          .where(and(eq(equipamento.tenantId, tenantId), eq(equipamento.id, alvo)));
        if (escolhida && !impressoraServeAoDocumento('producao', escolhida.linguagemEtiqueta)) throw this.fichaSemImpressoraQueServe(escolhida);
      }
      // Depois da etiquetadora (que continua recusando a etapa, acima): a escolhida que é do caixa (sem "Faz produção") não recebe
      // a ficha — fica no log e cai na do setor e, sem ela, na padrão de produção da loja (abaixo). A loja que tira o "Faz produção"
      // da impressora depois de escolhê-la no KDS não fica sem a ficha do pacote (pedido do dono, 24/12/2026).
      let eraDoCaixa = false;
      if (alvo && !recebe(alvo)) {
        new Logger('KDS').warn(`ticket da etapa: a impressora escolhida no KDS ${k.id} não faz produção (é de caixa) — usando a do setor ou a padrão de produção`);
        alvo = null;
        eraDoCaixa = true;
      }
      if (!alvo && p.setorId) {
        const doSetor = await this.db
          .select({ id: equipamento.id, nome: equipamento.nome, linguagemEtiqueta: equipamento.linguagemEtiqueta })
          .from(equipamento)
          .where(
            and(
              eq(equipamento.tenantId, tenantId),
              eq(equipamento.tipo, 'impressora'),
              eq(equipamento.ativo, true),
              eq(equipamento.setorId, p.setorId),
              lojaOuRede(p.unidadeId),
            ),
          )
          .orderBy(equipamento.createdAt, equipamento.id)
          .limit(50);
        const queServem = doSetor.filter((i) => impressoraServeAoDocumento('producao', i.linguagemEtiqueta));
        if (!queServem.length && doSetor.length) throw this.fichaSemImpressoraQueServe(doSetor[0]);
        // E, entre as que imprimem a via, a de produção: a do caixa (sem "Faz produção") fica de fora como se não fosse do setor
        // (pedido do dono, 24/12/2026). O setor que só tem a do caixa manda a ficha para a padrão de produção (abaixo).
        const serve = queServem.find((i) => recebe(i.id));
        if (!serve && queServem.length) eraDoCaixa = true;
        alvo = serve?.id ?? null;
      }
      if (!alvo && eraDoCaixa) alvo = await this.padraoDeProducao(tenantId, p.unidadeId ?? null);
      if (!alvo || jaGravadas.has(alvo)) continue;
      jaGravadas.add(alvo);
      // KDS avançado pela nuvem numa loja com servidor local: vai por comando para ele (na gravação — `gravarOuEncaminharImpressao`).
      fichas.push({
        tenantId,
        unidadeId: p.unidadeId ?? null,
        equipamentoId: alvo,
        pedidoId: p.id,
        comandaId: p.comandaId ?? null,
        via: 'producao',
        conteudo,
      });
    }
    return fichas;
  }

  /**
   * A impressora PADRÃO de produção da loja (a reserva da cozinha — a mesma do roteamento, `rotearProducao`): ligada, com "Faz
   * produção" e "padrão", da loja ou da rede (a da loja vence), e que imprime a via de produção (não a etiquetadora). null = não há.
   */
  private async padraoDeProducao(tenantId: string, unidadeId: string | null): Promise<string | null> {
    const padroes: { id: string; linguagemEtiqueta: string | null }[] = await this.db
      .select({ id: equipamento.id, linguagemEtiqueta: equipamento.linguagemEtiqueta })
      .from(equipamento)
      .where(
        and(
          eq(equipamento.tenantId, tenantId),
          eq(equipamento.tipo, 'impressora'),
          eq(equipamento.ativo, true),
          eq(equipamento.fazProducao, true),
          eq(equipamento.padrao, true),
          lojaOuRede(unidadeId),
        ),
      )
      .orderBy(sql`${equipamento.unidadeId} is null`, equipamento.id);
    return padroes.find((i) => impressoraServeAoDocumento('producao', i.linguagemEtiqueta))?.id ?? null;
  }

  /** A recusa da etapa cuja ficha iria para uma etiquetadora (IMP-R6-07): 409 com o motivo e onde trocar; o cartão não anda. */
  private fichaSemImpressoraQueServe(imp: { nome: string | null; linguagemEtiqueta: string | null }) {
    return new ConflictException({
      statusCode: 409,
      code: 'IMPRESSORA_NAO_SERVE',
      message: `${motivoDaImpressoraQueNaoServe('producao', imp.nome, imp.linguagemEtiqueta)} O cartão não avançou: troque a impressora de destino deste KDS em Equipamentos › Configurar.`,
    });
  }

  // PDV (atendente) cancela o pedido em produção e avisa o KDS. Respeita a janela.
  async cancelarPedido(
    tenantId: string,
    atorId: string,
    atorPerfil: string,
    pedidoId: string,
    motivo?: string,
  ) {
    const p = await this.carregar(tenantId, pedidoId);
    if (p.status === 'cancelado')
      throw new BadRequestException('Pedido já cancelado.');
    // Card de pedido de canal (delivery, retirada, totem) não se cancela sozinho: o pedido
    // continuaria valendo — "confirmado" para sempre, sem cozinha e com a venda de pé. Quem
    // cancela é o pedido (estorna a venda, avisa o canal e tira este card daqui). Com o pedido
    // já cancelado ou concluído, o card pode sair.
    if (p.comandaId) {
      const venda = await this.situacaoDaVenda(tenantId, p.comandaId);
      if (venda?.pedidoAtivo)
        throw new BadRequestException(
          'Este card é de um pedido de delivery, retirada ou totem: cancele o pedido em Delivery → Painel ou em PDV → Retirada / Encomendas. O cancelamento do pedido estorna a venda, avisa o canal e tira o card da cozinha.',
        );
    }
    // Janela: livre enquanto não entregue; até 30min após pronto se já entregue.
    if (p.status === 'entregue') {
      const base = p.prontoEm ?? p.criadoEm;
      const limite = new Date(base).getTime() + JANELA_ACAO_MIN * 60000;
      if (Date.now() > limite)
        throw new BadRequestException(
          'Fora da janela de ação (30min após conclusão).',
        );
    }
    await this.db
      .update(producaoPedido)
      .set({
        status: 'cancelado',
        canceladoEm: new Date(),
        canceladoPorId: atorId,
        obs: motivo ?? p.obs,
      })
      .where(eq(producaoPedido.id, pedidoId));
    await this.auditoria.registrar({
      tenantId,
      atorId,
      atorPerfil,
      tipo: 'producao',
      acao: 'cancelou_pedido_producao',
      entidadeTipo: 'producao_pedido',
      entidadeId: pedidoId,
      unidadeId: p.unidadeId ?? null,
      // a senha entra para o histórico do KDS dizer QUAL pedido foi cancelado
      detalhe: { motivo, mesa: p.mesa, senha: rotuloSenha(p.senha, p.senhaPrefixo) || null },
    });
    this.events?.emit('producao.evento', {
      tenantId,
      unidadeId: p.unidadeId,
      setorId: p.setorId,
      destinoEquipamentoId: p.destinoEquipamentoId,
      pedidoId,
      tipo: 'cancelado',
      // C12: o KDS diz "Cancelado pelo cliente" — só a marca, nunca o texto do cliente (o aviso vai à sala da empresa).
      peloCliente: ehCanceladoPeloCliente(motivo),
    });
    return { ok: true };
  }

  // A venda de um card e o pedido de canal ligado a ela (se houver): a venda foi cancelada? o
  // pedido foi cancelado? o pedido ainda está valendo? Uma consulta — o card só guarda a comanda.
  private async situacaoDaVenda(tenantId: string, comandaId: string) {
    const r: any = await this.db.execute(sql`
      select c.status = 'cancelada' as "comandaCancelada",
             count(pe.id)::int as pedidos,
             coalesce(bool_or(pe.status not in ('cancelado', 'concluido')), false) as "pedidoAtivo",
             coalesce(bool_and(pe.status = 'cancelado'), false) as "pedidoCancelado"
        from comanda c
        left join pedido_externo pe on pe.comanda_id = c.id and pe.tenant_id = c.tenant_id
       where c.id = ${comandaId} and c.tenant_id = ${tenantId}
       group by c.status`);
    const linha = (r.rows ?? r)[0];
    if (!linha) return null;
    return {
      comandaCancelada: !!linha.comandaCancelada,
      pedidoAtivo: !!linha.pedidoAtivo,
      pedidoCancelado: !!linha.pedidoCancelado,
    };
  }

  // A cozinha já começou algum card desta comanda? (decide se "perda" tem o que baixar.)
  // Sem card nenhum (loja sem KDS, ou produto sem destino de produção) o aceite é o início:
  // a cozinha trabalha pela via impressa. Em estações, o cartão de PAPEL é a mesma coisa: começou no aceite.
  async producaoIniciada(tenantId: string, comandaId: string): Promise<boolean> {
    const r: any = await this.db.execute(sql`
      select count(*) filter (where destino_tipo = 'kds' and status <> 'cancelado')::int as cards,
             count(*) filter (where status <> 'cancelado'
                                and (destino_tipo <> 'kds' or status in ('preparo', 'pronto', 'entregue')))::int as iniciados
        from producao_pedido
       where tenant_id = ${tenantId} and comanda_id = ${comandaId}`);
    const linha = (r.rows ?? r)[0];
    return Number(linha?.cards ?? 0) === 0 || Number(linha?.iniciados ?? 0) > 0;
  }

  // Todos os cards da comanda (fora os cancelados) já estão prontos ou entregues?
  // Pedido com item acrescentado depois do aceite tem mais de um card — e, em estações, um por KDS. Só os de KDS
  // contam: o cartão de PAPEL (`destino_tipo = 'impressora'`) não passa por tela nenhuma e seguraria o pedido.
  // `db`: a transação de quem chama — o reflexo do pronto no pedido relê DEPOIS de travar o pedido (KDS-R2-05, DP-K2).
  // `algumPronto`: exige um cartão de KDS pronto ou entregue (quem não veio de um "Pronto" — a trava que acabou — não sobe
  // um pedido sem cozinha nem um com tudo cancelado).
  async comandaTodaPronta(tenantId: string, comandaId: string, db: any = this.db, o: { algumPronto?: boolean } = {}): Promise<boolean> {
    const r: any = await db.execute(sql`
      select count(*) filter (where status not in ('cancelado', 'pronto', 'entregue'))::int as n,
             count(*) filter (where status in ('pronto', 'entregue'))::int as prontos
        from producao_pedido
       where tenant_id = ${tenantId} and comanda_id = ${comandaId} and destino_tipo = 'kds'`);
    const l = (r.rows ?? r)[0];
    return Number(l?.n ?? 0) === 0 && (!o.algumPronto || Number(l?.prontos ?? 0) > 0);
  }

  // O pedido já foi ENTREGUE ao cliente por outro caminho (o canal finalizou a retirada): os cartões ainda abertos da venda
  // saem da cozinha como entregues — o mesmo que o gatilho da mig 330 faz quando o pedido muda para concluído, mas sem mudar
  // o pedido (a retirada a pagar segue no balcão para cobrar). Idempotente: só mexe no que está aberto. Devolve quantos.
  // (auditoria do KDS, 11/11/2026: 610 retiradas da Anota Aí em 60 dias ficaram com o cartão aberto para sempre).
  async fecharCartoesEntregues(tenantId: string, comandaId: string): Promise<number> {
    const fechados = await this.db
      .update(producaoPedido)
      // `updated_at` escrito (como o gatilho da mig 330): é a data nova que leva o cartão fechado ao outro lado do sync.
      .set({ status: 'entregue', entregueEm: new Date(), updatedAt: new Date() })
      .where(
        and(
          eq(producaoPedido.tenantId, tenantId),
          eq(producaoPedido.comandaId, comandaId),
          inArray(producaoPedido.status, ['recebido', 'preparo', 'pronto']),
        ),
      )
      .returning({
        id: producaoPedido.id,
        unidadeId: producaoPedido.unidadeId,
        setorId: producaoPedido.setorId,
        destinoEquipamentoId: producaoPedido.destinoEquipamentoId,
      });
    for (const c of fechados) {
      this.events?.emit('producao.evento', {
        tenantId,
        unidadeId: c.unidadeId,
        setorId: c.setorId,
        destinoEquipamentoId: c.destinoEquipamentoId,
        pedidoId: c.id,
        tipo: 'status',
        status: 'entregue',
      });
    }
    // A via que esperava o KDS destes cartões (ERR-2021).
    if (fechados.length) await this.viaDoQueSaiuSemPronto(tenantId, comandaId);
    return fechados.length;
  }

  private reconciliandoSaidos = false;
  /**
   * O CARTÃO ABERTO DE UM PEDIDO QUE JÁ SAIU DA LOJA (auditoria do KDS, rodada 3, KDS-R1-04). Os gatilhos das migs 330 e 521
   * fecham o cartão em qualquer ordem — menos na CORRIDA: o cartão gravado numa transação ainda aberta e o despacho (ou o
   * pedido que chega já despachado pela sincronização) confirmado por outra no meio. Cada uma não via a gravação da outra:
   * o pedido saiu, o cartão ficou "recebido"/"em preparo" e repetir o despacho não mudava nada (a situação não muda, o
   * gatilho não dispara). Esta volta reconcilia pela MESMA regra dos gatilhos (o canal do totem pelos dois nomes fica de
   * fora — V56): os cartões abertos cujo pedido já saiu vão a 'entregue', com a data de mudança (o fechamento chega ao outro
   * lado do sync), e as telas recebem o aviso. Sem migration: o gatilho continua sendo o caminho de sempre; aqui só o resto.
   */
  // ONDE RODA: nos DOIS lados (ERR-075) — a corrida acontece em cada banco (o servidor da loja e a nuvem gravam cartões e
  // recebem despachos); 'entregue' é estado final dos dois lados do sync (V60), então as duas voltas convergem.
  // `soEmpresas` = só estas empresas (o teste; a volta agendada passa por todas).
  @Interval(60_000)
  async fecharCartoesDePedidoQueSaiu(soEmpresas?: string[]): Promise<number> {
    if (this.reconciliandoSaidos) return 0;
    this.reconciliandoSaidos = true;
    try {
      const filtro = soEmpresas?.length ? sql`and c.tenant_id in (${sql.join(soEmpresas.map((t) => sql`${t}::uuid`), sql`, `)})` : sql``;
      const r: any = await this.db.execute(sql`
        update producao_pedido pp
           set status = 'entregue', entregue_em = coalesce(pp.entregue_em, now()), updated_at = now()
         where pp.id in (
                 select c.id from producao_pedido c
                  -- Pela SITUAÇÃO, sem janela de tempo (auditoria do KDS, rodada 4 — KDS-R1-04): a janela de 3 dias deixava o cartão
                  -- de 80 h (a loja que ficou dias sem conexão e devolveu o cartão em preparo de um pedido que já saiu) em preparo
                  -- para sempre. A pendência real é o filtro (V84): só o cartão em andamento de um pedido que já saiu; o lote segue
                  -- limitado a 500 e o próximo minuto pega o resto.
                  where c.status in ('recebido', 'preparo', 'pronto') and c.comanda_id is not null ${filtro}
                    and exists (select 1 from pedido_externo pe
                                 where pe.tenant_id = c.tenant_id and pe.comanda_id = c.comanda_id
                                   and pe.canal is distinct from 'totem' and pe.canal is distinct from 'gogem'
                                   and pe.status in ('despachado', 'entregue', 'concluido'))
                  order by c.criado_em
                  limit 500
                  for update skip locked)
           and pp.status in ('recebido', 'preparo', 'pronto')
        returning pp.id, pp.tenant_id, pp.unidade_id, pp.setor_id, pp.destino_equipamento_id`);
      const fechados = (r.rows ?? r) as any[];
      for (const c of fechados) {
        this.events?.emit('producao.evento', {
          tenantId: c.tenant_id,
          unidadeId: c.unidade_id ?? null,
          setorId: c.setor_id ?? null,
          destinoEquipamentoId: c.destino_equipamento_id ?? null,
          pedidoId: c.id,
          tipo: 'status',
          status: 'entregue',
        });
      }
      if (fechados.length) new Logger('KDS').warn(`${fechados.length} cartão(ões) de pedido que já saiu fechado(s) pela reconciliação (KDS-R1-04).`);
      return fechados.length;
    } catch (e: any) {
      new Logger('KDS').warn(`reconciliação dos cartões de pedido que já saiu não rodou (tenta na próxima volta): ${e?.message ?? e}`);
      return 0;
    } finally {
      this.reconciliandoSaidos = false;
    }
  }

  // Cancela TODOS os pedidos de produção de uma comanda (ao cancelar o cupom):
  // marca 'cancelado' e avisa o KDS por cada destino.
  async cancelarPorComanda(
    tenantId: string,
    atorId: string | null,
    comandaId: string,
    motivo?: string,
  ) {
    const pedidos = await this.db
      .select()
      .from(producaoPedido)
      .where(
        and(
          eq(producaoPedido.tenantId, tenantId),
          eq(producaoPedido.comandaId, comandaId),
        ),
      );
    for (const p of pedidos) {
      if (p.status === 'cancelado') continue;
      await this.db
        .update(producaoPedido)
        .set({
          status: 'cancelado',
          canceladoEm: new Date(),
          canceladoPorId: atorId,
          obs: motivo ?? p.obs,
        })
        .where(eq(producaoPedido.id, p.id));
      this.events?.emit('producao.evento', {
        tenantId,
        unidadeId: p.unidadeId,
        setorId: p.setorId,
        destinoEquipamentoId: p.destinoEquipamentoId,
        pedidoId: p.id,
        tipo: 'cancelado',
        peloCliente: ehCanceladoPeloCliente(motivo), // C12: só a marca, nunca o texto do cliente
      });
    }
    return { cancelados: pedidos.filter((p) => p.status !== 'cancelado').length };
  }

  // Item removido de uma comanda aberta (PDV): marca o item nos pedidos de
  // produção como 'removido' e cancela o pedido se ficar sem itens.
  // NA TRANSAÇÃO DE QUEM TIRA (auditoria do KDS, rodada 6 — KDS-R6-02): o PDV apagava a linha da venda, gravava, e só depois
  // mexia na cozinha — uma interrupção no meio deixava zero linhas na comanda, a linha viva no cartão em preparo, e a
  // repetição recebia 404 (o item já não existia). Agora `db` = a transação do PDV: a linha sai da venda e do cartão juntas,
  // ou nada muda (e repetir tira de novo). Os cartões ficam presos na ordem da alteração do pedido (criação, id) antes de
  // mexer nos itens. Devolve os avisos às telas, que quem chama emite DEPOIS do commit (`emitirNovos`). Idempotente: o
  // item já removido não muda nada.
  async removerItemComanda(tenantId: string, comandaItemId: string, db: any = this.db): Promise<any[]> {
    const alvo: { pedidoId: string }[] = await db
      .select({ pedidoId: producaoPedidoItem.pedidoId })
      .from(producaoPedidoItem)
      .where(
        and(
          eq(producaoPedidoItem.tenantId, tenantId),
          eq(producaoPedidoItem.comandaItemId, comandaItemId),
          ne(producaoPedidoItem.status, 'removido'),
        ),
      );
    if (!alvo.length) return [];
    const cartoes: any[] = await db
      .select()
      .from(producaoPedido)
      .where(and(eq(producaoPedido.tenantId, tenantId), inArray(producaoPedido.id, [...new Set(alvo.map((i) => i.pedidoId))])))
      .orderBy(producaoPedido.criadoEm, producaoPedido.id)
      .for('update');
    await db
      .update(producaoPedidoItem)
      .set({ status: 'removido' })
      .where(
        and(
          eq(producaoPedidoItem.tenantId, tenantId),
          eq(producaoPedidoItem.comandaItemId, comandaItemId),
          ne(producaoPedidoItem.status, 'removido'),
        ),
      );
    const eventos: any[] = [];
    for (const ped of cartoes) {
      const restam: any = await db.execute(sql`
        select count(*)::int as n from producao_pedido_item
        where pedido_id = ${ped.id} and status <> 'removido'
      `);
      const n = Number((restam.rows ?? restam)[0].n);
      if (n === 0 && ped.status !== 'cancelado') {
        await db
          .update(producaoPedido)
          .set({ status: 'cancelado', canceladoEm: new Date() })
          .where(eq(producaoPedido.id, ped.id));
      } else if (n > 0 && !['cancelado', 'entregue'].includes(ped.status)) {
        // Sobrou item: o removido sai da lista do cartão (comItens) e o cartão mostra "Alterado" — quem já começou a
        // fazer precisa perceber a mudança. Mesma marca do pedido de canal alterado (aplicarAlteracaoNaCozinha, mig 362).
        await db
          .update(producaoPedido)
          .set({ obs: 'ALTERADO' })
          .where(eq(producaoPedido.id, ped.id));
      }
      eventos.push({
        tenantId,
        unidadeId: ped.unidadeId,
        setorId: ped.setorId,
        destinoEquipamentoId: ped.destinoEquipamentoId,
        pedidoId: ped.id,
        tipo: n === 0 ? 'cancelado' : 'status',
      });
    }
    return eventos;
  }

  // ===== Config (gerência/presidente) =====
  destinosDoProduto(tenantId: string, produtoId: string) {
    return this.db
      .select()
      .from(produtoDestinoProducao)
      .where(
        and(
          eq(produtoDestinoProducao.tenantId, tenantId),
          eq(produtoDestinoProducao.produtoId, produtoId),
        ),
      );
  }

  async setDestinosProduto(
    tenantId: string,
    produtoId: string,
    equipamentoIds: string[],
    ator?: AtorKds,
  ) {
    // Conferido ANTES de apagar: a recusa (revogado, de outra empresa) não deixa o produto sem destino.
    const lista = await conferirDestinosDeProducao(this.db, tenantId, equipamentoIds);
    // Tirar os antigos e pôr os novos NUMA transação (auditoria do KDS, rodada 2, KDS-R2-06): antes eram duas gravações
    // soltas — uma falha na inclusão (queda, recusa do banco) deixava o produto SEM destino nenhum, e o encaminhamento que
    // funcionava (a batata na Chapa) sumia. Agora, ou troca inteiro, ou fica como estava.
    // E com o PRODUTO travado, lendo o "antes" já dentro (rodada 3, KDS-R3-03): dois gestores quase juntos no produto ainda
    // sem KDS — um escolheu só a Chapa, o outro só a Montagem — apagavam "nada" e incluíam cada um o seu; ficavam os DOIS e a
    // venda de 1 unidade ia à Chapa E à Montagem. Agora a segunda troca espera a primeira e substitui o que ela gravou.
    const antes = await this.db.transaction(async (tx: any) => {
      await tx.execute(sql`select 1 from produto where tenant_id = ${tenantId}::uuid and id = ${produtoId}::uuid for no key update`);
      const deste = and(eq(produtoDestinoProducao.tenantId, tenantId), eq(produtoDestinoProducao.produtoId, produtoId));
      const lidos: string[] = (await tx.select({ id: produtoDestinoProducao.equipamentoId }).from(produtoDestinoProducao).where(deste)).map(
        (r: any) => r.id,
      );
      // Sai só o destino que não continua e entra só o novo: a linha que fica NÃO é regravada. Apagar e reinserir o mesmo par
      // criava uma linha de id novo que, no sync, chegava ao outro lado antes da exclusão da antiga e batia no índice único
      // (produto, destino) — ignorada para sempre; depois a exclusão apagava a antiga e o destino sumia daquele lado (ERR-1316).
      const sair = lidos.filter((id) => !lista.includes(id));
      const entrar = lista.filter((id) => !lidos.includes(id));
      if (sair.length) await tx.delete(produtoDestinoProducao).where(and(deste, inArray(produtoDestinoProducao.equipamentoId, sair)));
      if (entrar.length) {
        await tx.insert(produtoDestinoProducao).values(entrar.map((equipamentoId) => ({ tenantId, produtoId, equipamentoId })));
      }
      return lidos;
    });
    const [prod] = await this.db.select({ nome: produto.nome }).from(produto).where(and(eq(produto.tenantId, tenantId), eq(produto.id, produtoId)));
    await this.auditarDestinos(tenantId, ator, 'produto', produtoId, prod?.nome ?? null, antes, lista);
    return this.destinosDoProduto(tenantId, produtoId);
  }

  // ===== Cozinha em estações (entrega 1): as telas de KDS da loja e os produtos de cada uma =====
  // As telas de KDS ativas da loja (e da rede) — para o "Este KDS" do aparelho da cozinha, de quem tem o módulo (a lista
  // de equipamentos pede gerente: o cozinheiro ficava sem escolher a tela).
  // `proximoKdsId` = o "quando ficar pronto, vai para" de cada uma (entrega 2): a tela mostra "Pronto → Montagem" e de quem
  // cada KDS recebe. `mapa` = o painel do Delivery mandou esta tela mostrar o mapa dos entregadores (entrega 5, mig 338).
  // `avisos` = os avisos que cada tela recebe (mig 408; onda 2 da auditoria do KDS): o salvo por cima do padrão do tipo de
  // tela. Lido por `to_jsonb` para a lista não cair num servidor de loja ainda sem a 403 (vale o padrão).
  async telasDeKds(tenantId: string, unidadeId: string | null) {
    const telas = await this.db
      .select({
        id: equipamento.id,
        nome: equipamento.nome,
        escopo: equipamento.escopo,
        // A loja de cada KDS (nula = da rede): o cadastro de alertas mostra só os KDS da loja do alerta (mig 409).
        unidadeId: equipamento.unidadeId,
        setorId: equipamento.setorId,
        proximoKdsId: equipamento.proximoKdsId,
        mapa: sql<boolean>`coalesce(${kdsTelaAjuste.mostraMapa}, false)`,
        avisosSalvos: sql<unknown>`to_jsonb(${kdsTelaAjuste}) -> 'avisos'`,
        // Como a tela abre (mig 547), também por `to_jsonb`: o servidor de loja ainda sem a coluna devolve nulo (o aparelho escolhe).
        aberturaSalva: sql<unknown>`to_jsonb(${kdsTelaAjuste}) -> 'abertura'`,
      })
      .from(equipamento)
      .leftJoin(kdsTelaAjuste, and(eq(kdsTelaAjuste.id, equipamento.id), eq(kdsTelaAjuste.tenantId, equipamento.tenantId)))
      .where(and(eq(equipamento.tenantId, tenantId), eq(equipamento.tipo, 'kds'), eq(equipamento.ativo, true), lojaOuRede(unidadeId)))
      .orderBy(equipamento.nome);
    // O "vai para" do KDS da rede NESTA loja (KDS-R2-02): a tela mostra "Pronto → Montagem" com o destino desta loja.
    const vai = unidadeId ? await this.vaiDaLoja(tenantId, unidadeId) : {};
    return telas.map(({ avisosSalvos, aberturaSalva, ...t }) => ({
      ...comVaiDaLoja(t.id, t, vai),
      avisos: avisosDoKds(t.escopo, avisosSalvos),
      abertura: aberturaDoKds(t.escopo, aberturaSalva),
    }));
  }

  /**
   * Os avisos que ESTE KDS recebe (aba "Avisos" do ⚙ do KDS; onda 2 da auditoria do KDS, A13). Grava só a coluna `avisos`
   * da linha do KDS em `kds_tela_ajuste` (o `mostra_mapa` é do painel do Delivery — V82), audita o antes e o depois e
   * avisa as telas para relerem. Tipo ausente fica como está (V16).
   */
  async salvarAvisosDoKds(tenantId: string, ator: AtorKds | undefined, equipamentoId: string, dto: unknown, unidadeAtual: string | null) {
    const lido = lerAvisosDoKds(dto);
    if (!lido.ok) throw new BadRequestException(lido.erro);
    const k = await this.kdsDaEmpresa(tenantId, equipamentoId);
    if (unidadeAtual && k.unidadeId && k.unidadeId !== unidadeAtual) throw new NotFoundException('KDS não encontrado.');
    // Ler, juntar e gravar com a linha TRAVADA (auditoria do KDS, rodada 2, KDS-R1-29): duas abas salvando avisos diferentes
    // ao mesmo tempo liam o mesmo "antes" e a última gravava a lista inteira — o que a outra desligou (Estoque) voltava ligado.
    // A tela manda só o que mudou; aqui o "antes" é relido sob a trava, então cada salvar soma a sua mudança à do outro (V82).
    const { antes, depois } = await this.db.transaction(async (tx: any) => {
      await tx.execute(sql`insert into kds_tela_ajuste (id, tenant_id) values (${k.id}::uuid, ${tenantId}::uuid) on conflict (id) do nothing`);
      const r: any = await tx.execute(sql`
        select to_jsonb(a) -> 'avisos' as avisos from kds_tela_ajuste a
         where a.id = ${k.id} and a.tenant_id = ${tenantId} for update`);
      const antes = avisosDoKds(k.escopo, (r.rows ?? r)[0]?.avisos);
      const depois = { ...antes, ...lido.avisos };
      await tx.execute(sql`
        update kds_tela_ajuste set avisos = ${JSON.stringify(depois)}::jsonb
         where id = ${k.id}::uuid and tenant_id = ${tenantId}::uuid`);
      return { antes, depois };
    });
    const mudou = TIPOS_DE_AVISO.filter((t) => antes[t] !== depois[t]);
    if (mudou.length) {
      await this.auditoria.registrar({
        tenantId,
        unidadeId: k.unidadeId ?? unidadeAtual,
        atorId: ator?.id ?? null,
        atorPerfil: ator?.perfil ?? null,
        tipo: 'config',
        acao: 'configurou_avisos_kds',
        entidadeTipo: 'kds',
        entidadeId: k.id,
        detalhe: { kds: k.nome, ligou: mudou.filter((t) => depois[t]), desligou: mudou.filter((t) => !depois[t]) },
      });
      // A tela ligada neste servidor relê a lista e passa a filtrar na hora (a do outro lado, pelo sync).
      this.events?.emit('kds.telas.mudou', { tenantId });
    }
    return { id: k.id, avisos: depois, mudou: mudou.length > 0 };
  }

  // ===== Como cada KDS abre (pedido do dono, 02/12/2026; mig 547) =====
  // Configurações › Produção & KDS › Telas de KDS: o presidente (e o gerente com `kds_abertura`) escolhe como cada tela
  // carrega ao iniciar — só opções que a tela já tinha (`common/abertura-do-kds.ts`). Fica em `kds_tela_ajuste.abertura`
  // (sincroniza) e chega à tela pela lista das telas (logado) e pela fila do KDS físico (token) — as duas portas (ERR-802).

  /**
   * Salva como ESTE KDS abre (ou `{ abertura: null }`: deixa o aparelho escolher). Grava só a coluna `abertura` da linha do
   * KDS (V82: o mapa e os avisos são de outros escritores), lida e gravada com a linha travada; o que não veio fica como
   * estava (V16) — na primeira vez, sem escolha (ERR-1301: cada aparelho usa o dele). Audita o que mudou e avisa as telas.
   */
  async salvarAberturaDoKds(
    tenantId: string,
    ator: AtorKds | undefined,
    nomeDoAtor: string | null,
    equipamentoId: string,
    dto: unknown,
    unidadeAtual: string | null,
  ) {
    const k = await this.kdsDaEmpresa(tenantId, equipamentoId);
    if (unidadeAtual && k.unidadeId && k.unidadeId !== unidadeAtual) throw new NotFoundException('KDS não encontrado.');
    const lido = lerAberturaDoKds(dto, k.escopo);
    if (!lido.ok) throw new BadRequestException(lido.erro);
    const { antes, depois } = await this.db.transaction(async (tx: any) => {
      await tx.execute(sql`insert into kds_tela_ajuste (id, tenant_id) values (${k.id}::uuid, ${tenantId}::uuid) on conflict (id) do nothing`);
      const r: any = await tx.execute(sql`
        select to_jsonb(a) -> 'abertura' as abertura from kds_tela_ajuste a
         where a.id = ${k.id} and a.tenant_id = ${tenantId} for update`);
      const antes = aberturaDoKds(k.escopo, (r.rows ?? r)[0]?.abertura);
      if (lido.abertura === null) {
        if (antes) await tx.execute(sql`update kds_tela_ajuste set abertura = null where id = ${k.id}::uuid and tenant_id = ${tenantId}::uuid`);
        return { antes, depois: null };
      }
      const escolhas = { ...(antes ? semCarimbo(antes) : {}), ...lido.abertura };
      if (!Object.keys(escolhas).length) throw new BadRequestException('Escolha ao menos uma opção.');
      if (antes && !mudancasDaAbertura(k.escopo, antes, escolhas).length) return { antes, depois: antes };
      // Quem salvou e quando saem do SERVIDOR (a tela nunca manda): o KDS ligado mostra "atualizada por …" e aplica pela data.
      const depois = { ...escolhas, em: new Date().toISOString(), por: nomeDoAtor || null };
      await tx.execute(sql`
        update kds_tela_ajuste set abertura = ${JSON.stringify(depois)}::jsonb
         where id = ${k.id}::uuid and tenant_id = ${tenantId}::uuid`);
      return { antes, depois };
    });
    const mudancas = mudancasDaAbertura(k.escopo, antes, depois);
    if (mudancas.length) {
      await this.auditoria.registrar({
        tenantId,
        unidadeId: k.unidadeId ?? unidadeAtual,
        atorId: ator?.id ?? null,
        atorPerfil: ator?.perfil ?? null,
        tipo: 'config',
        acao: 'configurou_abertura_kds',
        entidadeTipo: 'kds',
        entidadeId: k.id,
        detalhe: { kds: k.nome, aparelhoEscolhe: depois === null, mudou: mudancas },
      });
      // A tela ligada neste servidor relê a lista (ou a fila, o KDS físico) e aplica na hora; a do outro lado, pelo sync.
      this.events?.emit('kds.telas.mudou', { tenantId });
    }
    return { id: k.id, abertura: depois, mudou: mudancas.length > 0 };
  }

  /** Como o KDS do aparelho (token) abre — vai junto com a fila dele (o KDS físico não lê a lista das telas). */
  async aberturaDoAparelho(tenantId: string, equipamentoId: string) {
    const r: any = await this.db.execute(sql`
      select e.escopo, to_jsonb(a) -> 'abertura' as abertura
        from equipamento e
        left join kds_tela_ajuste a on a.id = e.id and a.tenant_id = e.tenant_id
       where e.tenant_id = ${tenantId}::uuid and e.id = ${equipamentoId}::uuid`);
    const l = (r.rows ?? r)[0];
    return l ? aberturaDoKds(l.escopo, l.abertura) : null;
  }

  /**
   * Os avisos que o KDS do aparelho (token) recebe — vão junto com a fila dele (auditoria do KDS, rodada 1 de 03/12/2026,
   * KDS-R1-49). O KDS físico não lê a lista das telas: pedia os pendentes com os tipos do PADRÃO e, ao vivo, decidia por eles
   * — numa estação de preparo com "Gestão" ligado e "Farol" desligado, mostrava e tocava o do Farol e descartava o de Gestão.
   * A MESMA regra da lista das telas (`telasDeKds`): o salvo (mig 408) por cima do padrão do tipo de tela, lido por `to_jsonb`
   * (servidor de loja ainda sem a coluna: o padrão do tipo).
   */
  async avisosDoAparelho(tenantId: string, equipamentoId: string) {
    const r: any = await this.db.execute(sql`
      select e.escopo, to_jsonb(a) -> 'avisos' as avisos
        from equipamento e
        left join kds_tela_ajuste a on a.id = e.id and a.tenant_id = e.tenant_id
       where e.tenant_id = ${tenantId}::uuid and e.id = ${equipamentoId}::uuid`);
    const l = (r.rows ?? r)[0];
    return l ? avisosDoKds(l.escopo, l.avisos) : null;
  }

  /**
   * "Liberar com a senha do gerente" na tela do KDS (decisão do dono, 02/12/2026: a cozinha não muda o que o presidente
   * configurou sem o login de gerente). Vale a senha de quem é presidente ou gerente e ainda tem acesso (a mesma régua da
   * disputa do iFood — `NIVEIS_DA_PLATAFORMA`). A liberação vale só naquela tela, até fechar; aqui só se confere e audita.
   */
  async liberarTelaDoKds(tenantId: string, equipamentoId: string, senha: unknown, quemPede: { id: string | null; perfil: string | null; nome: string | null }) {
    const k = await this.kdsDaEmpresa(tenantId, equipamentoId);
    // As senhas erradas contam em quem pede (AG0, A21): a pessoa logada, ou o próprio KDS (a tela sem pessoa).
    const liberou = await autorizarPorSenhaDeGestor(
      this.db,
      tenantId,
      typeof senha === 'string' ? senha : null,
      quemPede.id ?? `equipamento:${equipamentoId}`,
      NIVEIS_DA_PLATAFORMA,
    );
    await this.auditoria.registrar({
      tenantId,
      unidadeId: k.unidadeId ?? null,
      atorId: liberou.id,
      atorPerfil: null,
      tipo: 'config',
      acao: 'liberou_tela_kds',
      entidadeTipo: 'kds',
      entidadeId: k.id,
      detalhe: { kds: k.nome, liberadoPor: liberou.nome, naTelaDe: quemPede.nome, naTelaDeId: quemPede.id, perfilNaTela: quemPede.perfil },
    });
    return { liberadoPor: liberou.nome };
  }

  // ===== A Rota da cozinha (onda 2 da auditoria do KDS — R3, R7, R9, R11; mig 410) =====
  // Configurações › Rota da cozinha: a corrente inteira num lugar só (KDS1 → KDS2 → imprime → TV), na ordem de cada cozinha.
  // A ORDEM e os NOMES das etapas ficam em `kds_cor_config.rota` da linha da EMPRESA, uma chave por loja; quem move o
  // cartão continua sendo o "vai para" de cada KDS, que a edição grava. Regras puras em `common/rota-kds.ts`.

  /** A loja da rota: a escolhida no topo; sem escolha, a única loja da empresa; com várias, pede para escolher (V86). */
  private async lojaDaRota(tenantId: string, unidadeAtual: string | null): Promise<string | null> {
    if (unidadeAtual) return unidadeAtual;
    const r: any = await this.db.execute(sql`select id from unidade where tenant_id = ${tenantId} and deleted_at is null limit 2`);
    const lojas = (r.rows ?? r) as any[];
    if (lojas.length > 1) throw new BadRequestException('Escolha a loja no topo da tela para ver a Rota da cozinha dela.');
    return lojas[0]?.id ?? null;
  }

  /** A empresa tem mais de uma loja (não excluída)? Aí o KDS da rede tem o "vai para" de cada loja (KDS-R2-02). */
  private async empresaTemVariasLojas(tenantId: string): Promise<boolean> {
    const r: any = await this.db.execute(sql`select count(*)::int as n from (select 1 from unidade where tenant_id = ${tenantId} and deleted_at is null limit 2) x`);
    return Number((r.rows ?? r)[0]?.n ?? 0) > 1;
  }

  /** Os KDS de preparo e de despacho da loja (e os da rede), ligados ou desligados — a tela de entrega e a de avisos não são etapa. */
  // O "vai para" do KDS da rede é o DESTA loja quando ela tem um (`vaiDaLoja`, KDS-R2-02).
  // O REVOGADO no caminho entra, desligado (auditoria do KDS, rodada 2, KDS-R1-09): no app o único "desligar" de um KDS é
  // Revogar (`ativo = false` E `revogado_em`). Antes a Rota não o listava: com A → B (revogado) → C, montava A e C juntos na
  // 1ª etapa, a tela trocava o "vai para" de A por "termina aqui" e o 1º salvar (até só renomear) cortava a Montagem — a
  // operação, que pula o desligado (`proximoEfetivo`), levava a C. Agora o revogado que um KDS vivo ALCANÇA pelo "vai para"
  // (um atrás do outro, só por revogados) vem com `revogado: true` e `ativo: false` — a Rota o põe na etapa dele, pulado,
  // como o desligado. O revogado solto (ninguém vivo manda para ele) continua fora, para a lista não juntar KDS antigos.
  private async kdsDaRota(tenantId: string, loja: string | null, db: any = this.db) {
    const vai = loja ? await this.vaiDaLoja(tenantId, loja, db) : {};
    const r: any = await db.execute(sql`
      select e.id, e.nome, e.escopo, e.ativo, e.proximo_kds_id as "proximoKdsId", e.unidade_id as "unidadeId",
             e.imprime_ao_avancar as "imprimeAoAvancar", e.imprime_no_status as "imprimeNoStatus",
             e.impressora_destino_id as "impressoraDestinoId", i.nome as "impressora",
             (e.revogado_em is not null) as revogado, ${sqlCanalDoKds(sql`e.id`, sql`e.tenant_id`)} as canal,
             (select count(*)::int from produto_destino_producao d where d.tenant_id = e.tenant_id and d.equipamento_id = e.id) as produtos
        from equipamento e
        left join equipamento i on i.id = e.impressora_destino_id and i.tenant_id = e.tenant_id
       where e.tenant_id = ${tenantId} and e.tipo = 'kds'
         and coalesce(e.escopo, 'producao') in ('producao', 'despacho')
         ${loja ? sql`and (e.unidade_id is null or e.unidade_id = ${loja}::uuid)` : sql``}
       order by e.nome`);
    const todos = ((r.rows ?? r) as any[]).map((k) =>
      comVaiDaLoja(
        String(k.id),
        { ...k, escopo: k.escopo ?? 'producao', revogado: k.revogado === true, ativo: k.ativo === true && k.revogado !== true },
        vai,
      ),
    );
    const porId = new Map(todos.map((k) => [String(k.id), k]));
    const fica = new Set(todos.filter((k) => !k.revogado).map((k) => String(k.id)));
    for (const k of todos) {
      if (k.revogado) continue;
      const vistos = new Set<string>([String(k.id)]);
      let a: string | null = k.proximoKdsId ?? null;
      while (a && !vistos.has(a)) {
        vistos.add(a);
        const t = porId.get(a);
        if (!t || !t.revogado) break;
        fica.add(a);
        a = t.proximoKdsId ?? null;
      }
    }
    return todos.filter((k) => fica.has(String(k.id)));
  }

  async rotaDaCozinha(tenantId: string, unidadeAtual: string | null) {
    const loja = await this.lojaDaRota(tenantId, unidadeAtual);
    const kds = await this.kdsDaRota(tenantId, loja);
    // A rota da loja mora na linha da EMPRESA, uma chave por loja (ver `salvarRotaDaCozinha`). `to_jsonb`: a leitura não
    // quebra num banco ainda sem a mig 410.
    const r: any = await this.db.execute(sql`
      select to_jsonb(k) -> 'rota' -> ${chaveDaRota(loja)}::text as rota from kds_cor_config k
       where k.tenant_id = ${tenantId} and k.unidade_id is null`);
    const etapas = rotaDaLoja((r.rows ?? r)[0]?.rota ?? null, kds);
    const t: any = await this.db.execute(sql`
      select id, nome from equipamento
       where tenant_id = ${tenantId} and tipo = 'tela_senhas' and ativo = true and revogado_em is null
         ${loja ? sql`and (unidade_id is null or unidade_id = ${loja}::uuid)` : sql``}
       order by nome`);
    // A impressora PADRÃO de produção da loja (a da loja vence a da rede — a mesma ordem do `rotearProducao`): no modo
    // estações, o item que nenhum KDS marcou e nenhuma impressora atende sai nela.
    const pd: any = await this.db.execute(sql`
      select id, nome from equipamento
       where tenant_id = ${tenantId} and tipo = 'impressora' and ativo = true and faz_producao = true and padrao = true
         ${loja ? sql`and (unidade_id is null or unidade_id = ${loja}::uuid)` : sql``}
       order by unidade_id is null limit 1`);
    // O produto marcado em mais de um KDS da rota sai nos dois (o aviso "Produto em dois KDS sai nos dois"). Contam só os KDS
    // LIGADOS — a mesma régua do roteamento da venda (`resolverDestinos`: `ativo`; o revogado também fica desligado). Antes
    // a Chapa ligada + o Bar desligado davam "sai nos dois" e a venda saía só na Chapa (KDS-R1-52). O vínculo com o KDS
    // desligado vem à parte (`desligados`): a tela diz que ele não recebe enquanto estiver desligado.
    // POR CANAL (21/12/2026): a batata na Fritadeira do balcão e na do delivery NÃO sai nas duas — cada venda tem um canal. Só
    // conta a repetição entre KDS que recebem a mesma venda, e vêm só os KDS do canal em que ela acontece.
    const ids = kds.map((k) => k.id);
    const dup: any = ids.length
      ? await this.db.execute(sql`
          select produto, desligados,
                 case when cardinality(balcao) > 1 and cardinality(delivery) > 1 then ligados
                      when cardinality(balcao) > 1 then balcao else delivery end as kds
            from (
              select p.id, p.nome as produto,
                     coalesce(array_agg(distinct x.kds) filter (where x.ligado), '{}') as ligados,
                     coalesce(array_agg(distinct x.kds) filter (where x.ligado and x.canal is distinct from 'delivery'), '{}') as balcao,
                     coalesce(array_agg(distinct x.kds) filter (where x.ligado and x.canal is distinct from 'balcao'), '{}') as delivery,
                     coalesce(array_agg(distinct x.kds) filter (where not x.ligado), '{}') as desligados
                from (select d.produto_id, d.tenant_id, d.equipamento_id::text as kds, (e.ativo and e.revogado_em is null) as ligado,
                             ${sqlCanalDoKds(sql`e.id`, sql`e.tenant_id`)} as canal
                        from produto_destino_producao d
                        join equipamento e on e.id = d.equipamento_id and e.tenant_id = d.tenant_id
                       where d.tenant_id = ${tenantId} and d.equipamento_id in (${sql.join(ids.map((i) => sql`${i}::uuid`), sql`, `)})) x
                join produto p on p.id = x.produto_id and p.tenant_id = x.tenant_id and p.deleted_at is null
               group by p.id, p.nome) y
           where cardinality(balcao) > 1 or cardinality(delivery) > 1
           order by produto, id limit 20`)
      : { rows: [] };
    // Na nuvem, com o servidor da loja ligado, o fluxo se ajusta no próprio servidor (como o "lugar no fluxo" do KDS).
    const doServidor = await this.abertoPelaNuvemComServidor(tenantId, loja);
    const estacoesPorCanal = await this.estacoesPorCanal(this.db, tenantId, loja);
    return {
      loja,
      etapas,
      kds,
      tvs: (t.rows ?? t) as { id: string; nome: string }[],
      // Modo estações (algum KDS ligado marcou produto ou setor) × modo comum (o pedido inteiro no começo da corrente).
      // `estacoesPorCanal`: o balcão pode estar em estações e a entrega ainda no modo comum (o canal de cada KDS).
      estacoes: estacoesPorCanal.balcao || estacoesPorCanal.delivery,
      estacoesPorCanal,
      padrao: ((pd.rows ?? pd)[0] ?? null) as { id: string; nome: string } | null,
      duplicados: ((dup.rows ?? dup) as any[]).map((d) => ({
        produto: String(d.produto),
        kds: (d.kds ?? []).map(String) as string[],
        desligados: (d.desligados ?? []).map(String) as string[],
      })),
      editavel: !doServidor,
      motivo: doServidor ? 'Com o servidor da loja ligado, a rota se ajusta no próprio servidor (abra o Regem pela rede da loja).' : null,
    };
  }

  /**
   * "Por onde o pedido passa?" da Rota da cozinha: o roteamento DE VERDADE de um produto nesta loja (`rotearProducao`,
   * o mesmo da venda — produto, setor e opção), e daí a corrente de cada KDS que o recebe pelo "vai para" (pulando o
   * desligado, `proximoEfetivo`). No modo comum, o pedido inteiro começa nos KDS ligados que ninguém alimenta.
   * Com KDS de um canal só (21/12/2026), o balcão e a entrega podem ter caminhos diferentes: `porCanal` traz os dois quando
   * diferem (os campos de cima são os do balcão).
   */
  async simularRotaDoProduto(tenantId: string, unidadeAtual: string | null, produtoId: string) {
    const loja = await this.lojaDaRota(tenantId, unidadeAtual);
    if (!UUID_RE.test(String(produtoId ?? ''))) throw new BadRequestException('Escolha um produto.');
    const [p] = await this.db
      .select({
        id: produto.id,
        nome: produto.nome,
        vaiParaProducao: produto.vaiParaProducao,
        setorProducaoId: produto.setorProducaoId,
        tempoPreparoMin: produto.tempoPreparoMin,
      })
      .from(produto)
      .where(and(eq(produto.tenantId, tenantId), eq(produto.id, produtoId), isNull(produto.deletedAt)));
    if (!p) throw new NotFoundException('Produto não encontrado.');
    const porCanalDaLoja = await this.estacoesPorCanal(this.db, tenantId, loja);
    if (!p.vaiParaProducao)
      return {
        produto: { id: p.id, nome: p.nome },
        vaiParaProducao: false,
        estacoes: porCanalDaLoja.balcao || porCanalDaLoja.delivery,
        caminhos: [],
        impressoras: [],
      };
    const canais = await canaisDosKds(this.db, tenantId);
    const corrente = await this.correnteDosKds(tenantId, loja);
    const daRota = (await this.kdsDaRota(tenantId, loja)).map((k) => k.id);
    // A via de produção sai na venda ou espera o KDS avançar? A MESMA regra da venda (KDS-R1-30).
    const cfgCupom = await this.carregarConfigCupom(this.db, tenantId, loja);
    // A corrente de um KDS: ele e os próximos de verdade (o desligado no meio é pulado; um círculo antigo não trava).
    const caminho = (inicio: string) => {
      const passos = [inicio];
      let a = proximoEfetivo(corrente, inicio, loja);
      while (a && !passos.includes(a)) {
        passos.push(a);
        a = proximoEfetivo(corrente, a, loja);
      }
      return passos;
    };
    // AS OPÇÕES DO PRODUTO (KDS-R1-50): a venda soma os destinos da opção escolhida aos do produto (`destinosPorOpcoes`,
    // mig 127) — o Lanche na Chapa com a opção no Bar vai à Chapa E ao Bar —, e o simulador mostrava só a Chapa. Para cada
    // opção do produto que tem destino próprio (ou da etapa), o MESMO `rotearProducao` da venda com a opção escolhida; o que
    // ele dá a mais que o produto sozinho (KDS que começam e papel) vai em `porOpcao` (V74: a mesma regra dos dois lados).
    const opcoes: any = await this.db.execute(sql`
      select o.id, o.nome, g.nome as grupo, count(*) over () as total
        from complemento_opcao o
        join complemento_grupo g on g.id = o.grupo_id and g.tenant_id = o.tenant_id and g.deleted_at is null
       where o.tenant_id = ${tenantId} and g.produto_id = ${p.id}::uuid and o.deleted_at is null
       order by g.ordem, g.nome, o.ordem, o.nome, o.id
       limit ${LIMITE_DE_OPCOES_NO_SIMULADOR}`);
    const listaDeOpcoes = (opcoes.rows ?? opcoes) as any[];
    const totalDeOpcoes = Number(listaDeOpcoes[0]?.total ?? 0);
    // O caminho do produto numa venda deste canal: o do produto e o que cada opção acrescenta.
    const noCanal = async (canal: CanalDaCozinha) => {
      const estacoes = porCanalDaLoja[canal];
      const r = await this.rotearProducao(this.db, tenantId, loja, [{ produto: p, descricao: p.nome, quantidade: 1 }], estacoes, canal);
      const inicios = estacoes
        ? [...r.kds.keys()]
        : daRota.filter((id) => {
            const t = corrente.get(id);
            return (
              !!t && t.ativo && !t.revogado && t.escopo !== 'despacho' && !recebeDeOutroKds(corrente, id, loja) && kdsRecebeAOrigem(canais.get(id), canal)
            );
          });
      const papelEsperaOKds = await this.producaoAdiadaAteOKds(this.db, tenantId, loja, estacoes, cfgCupom.adiarProducao, canal);
      const porOpcao: { opcao: { id: string; nome: string; grupo: string }; caminhos: { inicio: string; passos: string[] }[]; impressoras: string[] }[] = [];
      for (const o of listaDeOpcoes) {
        // Sem destino próprio nem da etapa, a opção herda o caminho do produto: nada a mais (e poupa o roteamento inteiro).
        if (!(await this.destinosPorOpcoes(this.db, tenantId, [String(o.id)], loja, canal)).length) continue;
        const comOpcao = await this.rotearProducao(
          this.db,
          tenantId,
          loja,
          [{ produto: p, descricao: p.nome, quantidade: 1, opcaoIds: [String(o.id)] }],
          estacoes,
          canal,
        );
        const kdsAMais = estacoes ? [...comOpcao.kds.keys()].filter((k) => !r.kds.has(k)) : [];
        const papelAMais = [...comOpcao.impressoras.keys()].filter((i) => !r.impressoras.has(i));
        if (!kdsAMais.length && !papelAMais.length) continue;
        porOpcao.push({
          opcao: { id: String(o.id), nome: String(o.nome), grupo: String(o.grupo ?? '') },
          caminhos: kdsAMais.map((k) => ({ inicio: k, passos: caminho(k) })),
          impressoras: papelAMais,
        });
      }
      return {
        estacoes,
        caminhos: inicios.map((k) => ({ inicio: k, passos: caminho(k) })),
        impressoras: [...r.impressoras.keys()],
        padraoId: r.padraoId,
        papelEsperaOKds,
        porOpcao,
      };
    };
    const doBalcao = await noCanal('balcao');
    // Nenhum KDS atende um canal só: o caminho é o mesmo, sem rotear de novo.
    const daEntrega = canais.size ? await noCanal('delivery') : doBalcao;
    const diferem = JSON.stringify(doBalcao) !== JSON.stringify(daEntrega);
    const todasAsImpressoras = [...new Set([doBalcao, daEntrega].flatMap((c) => [...c.impressoras, ...c.porOpcao.flatMap((x) => x.impressoras)]))];
    const nomes: any = todasAsImpressoras.length
      ? await this.db.execute(sql`
          select id, nome from equipamento
           where tenant_id = ${tenantId} and id in (${sql.join(todasAsImpressoras.map((i) => sql`${i}::uuid`), sql`, `)})`)
      : { rows: [] };
    const impressora = new Map(
      ((nomes.rows ?? nomes) as any[]).map((i) => [String(i.id), { id: String(i.id), nome: String(i.nome), padrao: i.id === doBalcao.padraoId }]),
    );
    const comNomes = (lista: string[]) => lista.map((i) => impressora.get(i)).filter((i): i is { id: string; nome: string; padrao: boolean } => !!i);
    const paraATela = ({ padraoId: _padrao, ...c }: typeof doBalcao) => ({
      ...c,
      impressoras: comNomes(c.impressoras),
      // O que cada opção acrescenta ao caminho do produto (vazio = nenhuma opção muda o caminho).
      porOpcao: c.porOpcao.map((x) => ({ ...x, impressoras: comNomes(x.impressoras) })),
    });
    return {
      produto: { id: p.id, nome: p.nome },
      vaiParaProducao: true,
      ...paraATela(doBalcao),
      ...(diferem
        ? {
            porCanal: [
              { canal: 'balcao' as const, ...paraATela(doBalcao) },
              { canal: 'delivery' as const, ...paraATela(daEntrega) },
            ],
          }
        : {}),
      // Mais opções do que o simulador confere: diz, nunca "nenhuma muda" calado (V39).
      opcoesDeFora: Math.max(0, totalDeOpcoes - listaDeOpcoes.length),
    };
  }

  /**
   * Salva a Rota da cozinha: a ordem e os nomes das etapas (na linha da loja) e o "vai para" de cada KDS que mudou — numa
   * transação, com a conferência de `conferirRota` (despacho só na última etapa, "vai para" só para uma etapa depois,
   * nada em círculo) antes da 1ª gravação (V86). Audita o que mudou e avisa as telas.
   */
  async salvarRotaDaCozinha(tenantId: string, ator: AtorKds | undefined, unidadeAtual: string | null, dto: any) {
    const loja = await this.lojaDaRota(tenantId, unidadeAtual);
    if (await this.abertoPelaNuvemComServidor(tenantId, loja, true))
      throw new ForbiddenException('Com o servidor da loja ligado, a rota se ajusta no próprio servidor (abra o Regem pela rede da loja).');
    const kds = await this.kdsDaRota(tenantId, loja);
    const nome = (id: string) => kds.find((k) => k.id === id)?.nome ?? 'KDS';
    const conf = conferirRota(dto?.etapas, dto?.vai, kds, nome);
    if (conf.motivos.length) throw new BadRequestException(conf.motivos.join(' '));
    const mudou = kds
      .filter((k) => (conf.vai[k.id] ?? null) !== (k.proximoKdsId ?? null))
      .map((k) => ({ id: k.id, kds: k.nome, antes: k.proximoKdsId ? nome(k.proximoKdsId) : null, depois: conf.vai[k.id] ? nome(conf.vai[k.id]!) : null }));
    // O KDS da REDE numa empresa com VÁRIAS lojas ganha o "vai para" só DESTA loja (auditoria do KDS, rodada 2, KDS-R2-02): o
    // cadastro dele é um só, e a filial A mandá-lo para um KDS dela desviava o cartão da filial B para lá. Com uma loja só, o
    // cadastro (como sempre — a tela de Equipamentos mostra o mesmo).
    const variasLojas = !!loja && (await this.empresaTemVariasLojas(tenantId));
    const daRede = new Set(kds.filter((k) => !k.unidadeId).map((k) => String(k.id)));
    await this.db.transaction(async (tx: any) => {
      // Na linha da EMPRESA, uma chave por loja — NUNCA numa linha da loja: nas cores do KDS a linha da loja vence a da
      // empresa INTEIRA (`ajusteKdsDe`), e uma linha criada só para a rota (verde 5, amarelo 10) passaria por cima das cores
      // que a empresa ajustou. A linha da empresa com os padrões não muda nada (a tela de senhas a cria do mesmo jeito).
      // Cada loja grava só a sua chave, mesclando no banco (V82); dois únicos — cria se não existe e grava pela chave (ERR-391).
      await tx.execute(sql`
        insert into kds_cor_config (id, tenant_id, unidade_id)
        values (${idConfigDaLoja('kds_cor_config', tenantId, null)}, ${tenantId}, null)
        on conflict do nothing`);
      // A linha travada: dois salvamentos da rota da empresa vão um depois do outro (KDS-R2-09).
      const cfg: any = await tx.execute(sql`
        select to_jsonb(k) -> 'rota' -> ${chaveDaRota(loja)}::text as rota from kds_cor_config k
         where k.tenant_id = ${tenantId} and k.unidade_id is null for update`);
      // A rota mudou DEPOIS que esta tela a abriu? Recusa com o que mudou (KDS-R2-09: a 2ª aba só renomeava uma etapa e
      // desfazia, calada, o "vai para" que a 1ª tinha acabado de salvar). Tela antiga (sem `base`): como antes.
      const guardada = (cfg.rows ?? cfg)[0]?.rota ?? null;
      if (dto?.base) {
        const kdsAgora = await this.kdsDaRota(tenantId, loja, tx);
        const dif = diferencasDaRota(dto.base, rotaDaLoja(guardada, kdsAgora), kdsAgora, nome);
        if (dif.length)
          throw new ConflictException(
            `A rota mudou em outra tela depois que você a abriu (${dif.join('; ')}). Nada foi gravado: abra a rota de novo e refaça a sua mudança.`,
          );
      } else if (guardada) {
        // A TELA ANTERIOR AO KDS-R2-09 (sem a leitura que ela abriu): duas abas antigas, a 1ª mudou o "vai para" e a 2ª só
        // renomeou a etapa mandando a rota inteira que tinha lido — a rota voltava, calada (rodada 3). E SÓ RENOMEAR também
        // perdia (rodada 4): [Chapa, Final] → [Grelha, Final] numa aba e → [Chapa, Expedição] na outra; a 2ª gravação trocava a
        // lista inteira e o "Grelha" sumia — sem a leitura, não há como saber qual etapa a tela mudou. Com a rota JÁ guardada,
        // a tela sem a leitura não grava: 409 com a rota gravada, para recarregar e refazer (a 1ª configuração, sem nada
        // guardado, segue valendo). V149.
        const kdsAgora = await this.kdsDaRota(tenantId, loja, tx);
        throw new ConflictException({
          message:
            'Esta tela da Rota da cozinha está desatualizada (é de antes da última atualização do Regem). Nada foi gravado: recarregue a página (F5) e refaça a mudança.',
          gravada: { etapas: rotaDaLoja(guardada, kdsAgora), vai: Object.fromEntries(kdsAgora.map((k) => [k.id, k.proximoKdsId ?? null])) },
        });
      }
      const vaiDaLoja: Record<string, string | null> = {};
      // A empresa que VOLTOU a ter uma loja só (de passagem P-02): a Rota grava no cadastro, mas o `vai:<loja>` antigo do
      // KDS da rede continuava vencendo — a tela voltava com o destino velho ("salvei e não ficou"). O KDS da rede que muda
      // pelo cadastro perde o "vai para" antigo desta loja.
      const tirarDoVai: string[] = [];
      for (const m of mudou) {
        if (variasLojas && daRede.has(String(m.id))) {
          vaiDaLoja[m.id] = conf.vai[m.id] ?? null;
          continue;
        }
        if (daRede.has(String(m.id))) tirarDoVai.push(String(m.id));
        await tx
          .update(equipamento)
          .set({ proximoKdsId: conf.vai[m.id] ?? null })
          .where(and(eq(equipamento.tenantId, tenantId), eq(equipamento.id, m.id)));
      }
      const chaveVai = loja ? chaveDoVaiDaLoja(loja) : null;
      if (chaveVai)
        for (const id of tirarDoVai)
          await tx.execute(sql`
            update kds_cor_config set rota = rota #- array[${chaveVai}::text, ${id}::text], updated_at = now()
             where tenant_id = ${tenantId} and unidade_id is null and jsonb_typeof(rota -> ${chaveVai}::text) = 'object'
               and rota -> ${chaveVai}::text ? ${id}::text`);
      await tx.execute(sql`
        update kds_cor_config
           set rota = coalesce(case when jsonb_typeof(rota) = 'object' then rota end, '{}'::jsonb)
                      || jsonb_build_object(${chaveDaRota(loja)}::text, ${JSON.stringify(conf.etapas)}::jsonb)
                      ${
                        chaveVai && Object.keys(vaiDaLoja).length
                          ? sql`|| jsonb_build_object(${chaveVai}::text,
                                   coalesce(case when jsonb_typeof(rota -> ${chaveVai}::text) = 'object' then rota -> ${chaveVai}::text end, '{}'::jsonb)
                                   || ${JSON.stringify(vaiDaLoja)}::jsonb)`
                          : sql``
                      },
               updated_at = now()
         where tenant_id = ${tenantId} and unidade_id is null`);
    });
    await this.auditoria.registrar({
      tenantId,
      unidadeId: loja,
      atorId: ator?.id ?? null,
      atorPerfil: ator?.perfil ?? null,
      tipo: 'config',
      acao: 'configurou_rota_kds',
      origem: 'kds',
      entidadeTipo: 'kds',
      detalhe: {
        etapas: conf.etapas.map((e) => ({ nome: e.nome || null, kds: e.kds.map(nome) })),
        mudou: mudou.map(({ kds: k, antes, depois }) => ({ kds: k, antes, depois })),
      },
    });
    this.events?.emit('kds.telas.mudou', { tenantId });
    return this.rotaDaCozinha(tenantId, unidadeAtual);
  }

  private async kdsDaEmpresa(tenantId: string, equipamentoId: string) {
    if (!UUID_RE.test(String(equipamentoId))) throw new NotFoundException('KDS não encontrado.');
    const [k] = await this.db
      .select({
        id: equipamento.id,
        nome: equipamento.nome,
        tipo: equipamento.tipo,
        ativo: equipamento.ativo,
        escopo: equipamento.escopo,
        unidadeId: equipamento.unidadeId,
        proximoKdsId: equipamento.proximoKdsId,
      })
      .from(equipamento)
      .where(and(eq(equipamento.tenantId, tenantId), eq(equipamento.id, equipamentoId)));
    if (!k || k.tipo !== 'kds') throw new NotFoundException('KDS não encontrado.');
    return k;
  }

  // Os produtos que este KDS mostra (= os destinos de produção que apontam para ele — os mesmos do Direcionamento).
  async produtosDoKds(tenantId: string, equipamentoId: string) {
    await this.kdsDaEmpresa(tenantId, equipamentoId);
    const rows = await this.db
      .select({ produtoId: produtoDestinoProducao.produtoId })
      .from(produtoDestinoProducao)
      .where(and(eq(produtoDestinoProducao.tenantId, tenantId), eq(produtoDestinoProducao.equipamentoId, equipamentoId)));
    return { produtoIds: rows.map((r) => r.produtoId) };
  }

  // Grava a lista inteira de produtos do KDS ("Configurar este KDS"): entra o marcado, sai o desmarcado — numa transação
  // só, sem tocar nos outros destinos de cada produto (a impressora do bar continua). Os destinos sincronizam nos dois
  // sentidos (o apagado vai por `sync_exclusao`).
  async setProdutosDoKds(tenantId: string, equipamentoId: string, produtoIds: unknown, ator?: AtorKds) {
    const k = await this.kdsDaEmpresa(tenantId, equipamentoId);
    if (!k.ativo) throw new BadRequestException('Este KDS está desligado. Ligue-o em Configurações › Equipamentos antes de escolher os produtos.');
    if (!Array.isArray(produtoIds)) throw new BadRequestException('Mande a lista de produtos deste KDS.');
    const filtrados = produtoIds.filter((x): x is string => typeof x === 'string' && UUID_RE.test(x));
    if (filtrados.length !== produtoIds.length) throw new BadRequestException('A lista de produtos tem um item que não é produto.');
    const ids = [...new Set(filtrados)];
    const validos = ids.length
      ? (
          await this.db
            .select({ id: produto.id })
            .from(produto)
            .where(and(eq(produto.tenantId, tenantId), inArray(produto.id, ids), isNull(produto.deletedAt)))
        ).map((p) => p.id)
      : [];
    if (validos.length !== ids.length) throw new BadRequestException('Algum produto da lista não é desta empresa ou foi excluído.');
    const mudou = await this.db.transaction(async (tx: any) => {
      const deste = and(eq(produtoDestinoProducao.tenantId, tenantId), eq(produtoDestinoProducao.equipamentoId, equipamentoId));
      const antes: string[] = (await tx.select({ produtoId: produtoDestinoProducao.produtoId }).from(produtoDestinoProducao).where(deste)).map(
        (r: any) => r.produtoId,
      );
      const sair = antes.filter((id) => !validos.includes(id));
      const entrar = validos.filter((id) => !antes.includes(id));
      if (sair.length) await tx.delete(produtoDestinoProducao).where(and(deste, inArray(produtoDestinoProducao.produtoId, sair)));
      if (entrar.length)
        await tx
          .insert(produtoDestinoProducao)
          .values(entrar.map((produtoId) => ({ tenantId, produtoId, equipamentoId })))
          .onConflictDoNothing();
      return { entraram: entrar.length, sairam: sair.length };
    });
    if (mudou.entraram || mudou.sairam) {
      await this.auditoria.registrar({
        tenantId,
        atorId: ator?.id ?? null,
        atorPerfil: ator?.perfil ?? null,
        tipo: 'config',
        acao: 'configurou_produtos_kds',
        entidadeTipo: 'kds',
        entidadeId: equipamentoId,
        detalhe: { kds: k.nome, produtos: validos.length, ...mudou },
      });
    }
    return { produtoIds: validos, ...mudou };
  }

  // ===== Cozinha em estações (entrega 2): o lugar do KDS no fluxo e o KDS de despacho =====
  // "Configurar este KDS" › Lugar no fluxo: ESTAÇÃO de preparo (com "quando ficar pronto, vai para": outro KDS ou termina
  // aqui) ou KDS de DESPACHO (vê o pedido inteiro; é a última etapa). Campo ausente mantém (V16). Com o servidor da loja
  // ligado, o ajuste se faz nele — a nuvem recusa, como os outros ajustes de equipamento (o cadastro sincroniza nos dois
  // sentidos por data, e a cópia da loja venceria).
  async setFluxoDoKds(tenantId: string, equipamentoId: string, dto: any, ator?: AtorKds, unidadeAtual: string | null = null) {
    const k = await this.kdsDaEmpresa(tenantId, equipamentoId);
    if (!k.ativo) throw new BadRequestException('Este KDS está desligado. Ligue-o em Configurações › Equipamentos antes de ajustar o fluxo.');
    // A loja DESTE KDS decide (auditoria do edge R1, lateral do EDGE-R1-76): o servidor da loja A não trava o fluxo do KDS da
    // loja B. O KDS sem loja (da rede) continua pela empresa inteira (V4/V53).
    if (await edgeAtivo(this.db, tenantId, k.unidadeId ?? null)) {
      throw new ForbiddenException(
        'Com o servidor da loja ligado, o lugar do KDS no fluxo se ajusta no próprio servidor (abra este KDS pela rede da loja).',
      );
    }
    const papelAntes = k.escopo === 'despacho' ? 'despacho' : 'estacao';
    const papel = dto?.papel === undefined ? papelAntes : dto.papel;
    if (papel !== 'estacao' && papel !== 'despacho') throw new BadRequestException('Escolha: estação de preparo ou KDS de despacho.');
    // O KDS da REDE numa empresa com VÁRIAS lojas (auditoria do KDS, rodada 2, KDS-R2-02): a gaveta "Configurar este KDS"
    // gravava o "vai para" no cadastro único — na filial A que já tinha o dela nada mudava ("salvou e não ficou"), e a
    // filial B passava a mandar os cartões para o KDS escolhido em A (de outra loja = terminavam ali). Agora o "vai para"
    // dele é o DESTA loja (`vai:<loja>`, o mesmo da Rota da cozinha); o papel (estação × despacho) continua do cadastro.
    if (!k.unidadeId && dto?.proximoKdsId !== undefined && papel === 'estacao' && (await this.empresaTemVariasLojas(tenantId)))
      return this.setVaiDoKdsDaRedeNaLoja(tenantId, k, papel, papelAntes, dto.proximoKdsId || null, unidadeAtual, ator);
    let proximo: string | null = dto?.proximoKdsId === undefined ? k.proximoKdsId ?? null : dto.proximoKdsId || null;
    if (papel === 'despacho') {
      if (dto?.proximoKdsId) throw new BadRequestException('O KDS de despacho é a última etapa: ele não manda o pedido para outro KDS.');
      proximo = null;
    }
    // Só o "vai para" que MUDA se confere (mudar só o papel não reprova um destino antigo que segue igual).
    if (proximo && proximo !== (k.proximoKdsId ?? null))
      await conferirProximoKds(this.db, tenantId, { id: k.id, unidadeId: k.unidadeId ?? null }, proximo);
    // Estação: o despacho volta a ser de produção; os outros escopos (entrega, avisos) ficam como estão.
    const escopo = papel === 'despacho' ? 'despacho' : k.escopo === 'despacho' ? 'producao' : k.escopo;
    // O KDS da rede numa empresa que VOLTOU a ter uma loja só (rodada 3, KDS-R2-02): o `vai:<loja>` de quando havia várias
    // ainda vencia o cadastro — a gaveta salvava, e a rota e o avanço seguiam o destino antigo. O cadastro passa a valer: o
    // "vai para" guardado por filial sai junto, na mesma transação.
    const vaiVelho = !k.unidadeId && (await empresaDeUmaLoja(this.db, tenantId)) && (await temVaiDoKdsDaRede(this.db, tenantId, k.id));
    if (escopo === k.escopo && proximo === (k.proximoKdsId ?? null) && !vaiVelho) return { papel, proximoKdsId: proximo, mudou: false };
    await this.db.transaction(async (tx: any) => {
      await tx
        .update(equipamento)
        .set({ escopo, proximoKdsId: proximo })
        .where(and(eq(equipamento.tenantId, tenantId), eq(equipamento.id, k.id)));
      if (vaiVelho) await tirarVaiDoKdsDaRede(tx, tenantId, k.id);
    });
    const [vaiAntes, vaiDepois] = await Promise.all([
      this.nomesDeEquipamentos(tenantId, k.proximoKdsId ? [k.proximoKdsId] : []),
      this.nomesDeEquipamentos(tenantId, proximo ? [proximo] : []),
    ]);
    await this.auditoria.registrar({
      tenantId,
      unidadeId: k.unidadeId ?? null,
      atorId: ator?.id ?? null,
      atorPerfil: ator?.perfil ?? null,
      tipo: 'config',
      acao: 'configurou_fluxo_kds',
      origem: 'kds',
      entidadeTipo: 'kds',
      entidadeId: k.id,
      detalhe: {
        kds: k.nome,
        antes: { papel: papelAntes, vaiPara: vaiAntes[0] ?? null },
        depois: { papel, vaiPara: vaiDepois[0] ?? null },
      },
    });
    return { papel, proximoKdsId: proximo, mudou: true };
  }

  /**
   * O "vai para" do KDS da rede SÓ na loja escolhida (KDS-R2-02): compara com o que vale NESTA loja (o `vai:<loja>` ou o
   * cadastro), confere o destino como se o KDS fosse da loja (da loja ou da rede, nunca de outra filial; sem círculo pelo
   * "vai para" dela) e grava só a chave desta loja, mesclando no banco (V82). O cadastro e as outras filiais não mudam.
   */
  private async setVaiDoKdsDaRedeNaLoja(
    tenantId: string,
    k: { id: string; nome: string; escopo: string | null; proximoKdsId: string | null },
    papel: string,
    papelAntes: string,
    proximo: string | null,
    unidadeAtual: string | null,
    ator?: AtorKds,
  ) {
    if (!unidadeAtual)
      throw new BadRequestException(
        'Este KDS é da rede e o "vai para" dele vale por loja: escolha a loja no topo da tela para ajustar o dela.',
      );
    const lj: any = UUID_RE.test(String(unidadeAtual))
      ? await this.db.execute(sql`select 1 from unidade where tenant_id = ${tenantId} and id = ${unidadeAtual}::uuid and deleted_at is null`)
      : { rows: [] };
    if (!(lj.rows ?? lj).length) throw new BadRequestException('A loja escolhida não é desta empresa.'); // V86
    const vai = await this.vaiDaLoja(tenantId, unidadeAtual);
    const antes = comVaiDaLoja(k.id, { proximoKdsId: k.proximoKdsId ?? null, unidadeId: null }, vai).proximoKdsId ?? null;
    if (proximo && proximo !== antes) await conferirProximoKds(this.db, tenantId, { id: k.id, unidadeId: unidadeAtual }, proximo, vai);
    if (proximo === antes) return { papel, proximoKdsId: proximo, mudou: false };
    await this.db.transaction(async (tx: any) => {
      if (k.escopo === 'despacho')
        await tx.update(equipamento).set({ escopo: 'producao' }).where(and(eq(equipamento.tenantId, tenantId), eq(equipamento.id, k.id)));
      await gravarVaiDaLoja(tx, tenantId, unidadeAtual, { [k.id]: proximo });
    });
    const [vaiAntes, vaiDepois] = await Promise.all([
      this.nomesDeEquipamentos(tenantId, antes ? [antes] : []),
      this.nomesDeEquipamentos(tenantId, proximo ? [proximo] : []),
    ]);
    await this.auditoria.registrar({
      tenantId,
      unidadeId: unidadeAtual,
      atorId: ator?.id ?? null,
      atorPerfil: ator?.perfil ?? null,
      tipo: 'config',
      acao: 'configurou_fluxo_kds',
      origem: 'kds',
      entidadeTipo: 'kds',
      entidadeId: k.id,
      detalhe: {
        kds: k.nome,
        soNestaLoja: true,
        antes: { papel: papelAntes, vaiPara: vaiAntes[0] ?? null },
        depois: { papel, vaiPara: vaiDepois[0] ?? null },
      },
    });
    this.events?.emit('kds.telas.mudou', { tenantId });
    return { papel, proximoKdsId: proximo, mudou: true };
  }

  // Cartão que a fila do KDS mostra: os abertos das últimas 12 horas (a encomenda cujo horário ainda não passou fica) e os
  // cancelados recentes (riscados por um tempo) — até alguém dar "Ciente" neles (o Visto DO CANCELAMENTO; o de uma alteração
  // não conta, nem dado depois pelo relógio — KDS-R1-02, mig 536). A MESMA janela na fila de cada KDS e na do despacho.
  private janelaDaFila(): SQL {
    return sql`(${this.ativosNaJanela()}
           or (status = 'cancelado'
               and coalesce(cancelado_em, criado_em) > now() - interval '${sql.raw(String(JANELA_ACAO_MIN))} minutes'
               and not ${sql.raw(sqlVistoCobreCancelado('producao_pedido'))}))`;
  }

  // Os cartões EM ANDAMENTO que ainda contam: das últimas 12 h (ou a encomenda cujo horário ainda não passou). A mesma
  // regra no KDS e na fila de produção do PDV — nesta, o cartão de papel (que só fecha pelo KDS) aparecia "em produção"
  // ou "atrasado" para sempre (auditoria do KDS, 11/11/2026).
  private ativosNaJanela(): SQL {
    return sql`(status in ('recebido','preparo','pronto')
            and (criado_em > now() - interval '${sql.raw(String(JANELA_FILA_HORAS))} hours'
                 or exists (select 1 from pedido_externo pe
                             where pe.tenant_id = producao_pedido.tenant_id and pe.comanda_id = producao_pedido.comanda_id
                               and pe.agendamento > now() - interval '${sql.raw(String(JANELA_FILA_HORAS))} hours')))`;
  }

  // KDS DE DESPACHO: um cartão por PEDIDO (comanda), com o andamento de cada estação e os itens de todas. Entra o pedido
  // que tem cartão a caminho deste despacho (a estação dele, seguindo o "vai para", chega aqui) ou já nele; os outros
  // cartões do mesmo pedido entram no andamento — o que termina noutra estação ("termina aqui") conta quando fica pronto.
  async filaDespacho(tenantId: string, equipamentoId: string, opts: { unidadeId?: string; canal?: string } = {}) {
    const k = await this.kdsDaEmpresa(tenantId, equipamentoId);
    if (k.escopo !== 'despacho') throw new BadRequestException('Este KDS não é de despacho.');
    if (opts.unidadeId && k.unidadeId && k.unidadeId !== opts.unidadeId) throw new NotFoundException('KDS não encontrado.');
    const unidadeId = opts.unidadeId ?? k.unidadeId ?? null;
    // Com os códigos do teclado (mig 599), como na fila das estações: sem a leitura, não vão.
    const codigos = await this.codigosDoTeclado(tenantId).catch(() => ({}));
    const cores = { ...(await this.getCores(tenantId, unidadeId ?? undefined)), ...codigos };
    // Todos os KDS da empresa: o nome de cada estação (até a desligada, que ainda tem cartão) e o caminho até aqui.
    const telas = await this.db
      .select({ id: equipamento.id, nome: equipamento.nome, proximoKdsId: equipamento.proximoKdsId })
      .from(equipamento)
      .where(and(eq(equipamento.tenantId, tenantId), eq(equipamento.tipo, 'kds')));
    const nomes = new Map<string, string>(telas.map((t) => [t.id, t.nome]));
    // O caminho pelo "vai para" DESTA loja: o KDS da rede segue o ajuste da loja (KDS-R2-02). O "termina aqui" (vazio) da
    // corrente da loja VALE — antes o `??` caía no cadastro da rede e o despacho da filial que escolheu "termina aqui" ainda
    // listava a Chapa (auditoria do KDS, rodada 4 — KDS-R4-04). O cadastro só vale para a estação que a corrente não tem.
    const caminhoAte = (corrente: Map<string, TelaDaCorrente>) => [
      ...kdsQueChegamA(
        k.id,
        new Map(telas.map((t) => [t.id, corrente.has(t.id) ? (corrente.get(t.id)!.proximoKdsId ?? null) : (t.proximoKdsId ?? null)])),
      ),
    ];
    const corrente = await this.correnteDosKds(tenantId, unidadeId);
    const rota = caminhoAte(corrente);
    const conds: any[] = [
      eq(producaoPedido.tenantId, tenantId),
      eq(producaoPedido.destinoTipo, 'kds'),
      isNotNull(producaoPedido.comandaId),
      this.janelaDaFila(),
    ];
    if (unidadeId) {
      conds.push(inArray(producaoPedido.destinoEquipamentoId, rota));
      conds.push(eq(producaoPedido.unidadeId, unidadeId));
    } else {
      // O despacho da REDE aberto sem loja (KDS-R2-02): o caminho até ele é o de CADA filial (o "vai para" dela); o cartão
      // entra pelo caminho da loja dele — antes valia o cadastro para todas. O cartão sem loja segue o cadastro.
      const lojas: any = await this.db.execute(sql`select id from unidade where tenant_id = ${tenantId} and deleted_at is null`);
      const ids = ((lojas.rows ?? lojas) as any[]).map((l) => String(l.id));
      const correntes = await correntesDasLojas(this.db, tenantId, ids);
      conds.push(
        or(
          and(isNull(producaoPedido.unidadeId), inArray(producaoPedido.destinoEquipamentoId, rota)),
          ...ids.map((l) => and(eq(producaoPedido.unidadeId, l), inArray(producaoPedido.destinoEquipamentoId, caminhoAte(correntes.get(l)!)))),
        ),
      );
    }
    const doCanal = cartoesDoCanal(opts.canal);
    if (doCanal) conds.push(doCanal);
    const base = await this.db.selectDistinct({ comandaId: producaoPedido.comandaId }).from(producaoPedido).where(and(...conds));
    const comandaIds = base.map((b) => b.comandaId).filter((x): x is string => !!x);
    if (!comandaIds.length) return { cores, pedidos: [], nuvemComServidor: await this.abertoPelaNuvemComServidor(tenantId, unidadeId) };
    const cartoes = await this.db
      .select()
      .from(producaoPedido)
      .where(and(eq(producaoPedido.tenantId, tenantId), eq(producaoPedido.destinoTipo, 'kds'), inArray(producaoPedido.comandaId, comandaIds)));
    const comItens = await this.comItens(tenantId, cartoes);
    const porComanda = new Map<string, any[]>();
    for (const c of comItens) porComanda.set(c.comandaId, [...(porComanda.get(c.comandaId) ?? []), c]);
    // O item que nenhum KDS marcou fica num cartão de PAPEL da comanda (`destino_tipo = 'impressora'`): ele entra na
    // conferência do despacho — antes a sobremesa que só tinha a via em papel sumia da lista (auditoria do KDS, rodada 2,
    // KDS-R1-07). Não muda a situação do pedido (o papel não anda pelo KDS).
    const papel = await this.db
      .select()
      .from(producaoPedido)
      .where(
        and(
          eq(producaoPedido.tenantId, tenantId),
          eq(producaoPedido.destinoTipo, 'impressora'),
          inArray(producaoPedido.comandaId, comandaIds),
          ne(producaoPedido.status, 'cancelado'),
        ),
      );
    const papelPorComanda = new Map<string, any[]>();
    for (const c of await this.comItens(tenantId, papel)) papelPorComanda.set(c.comandaId, [...(papelPorComanda.get(c.comandaId) ?? []), c]);
    const pedidos = [...porComanda.values()]
      .map((grupo) => this.pedidoDoDespacho(grupo, k.id, nomes, papelPorComanda.get(grupo[0].comandaId) ?? []))
      // O canal do despacho pela origem do TIPO VIGENTE (KDS-R6-03): o cartão cancelado de antes da troca de tipo (ainda na
      // janela) punha a retirada que virou entrega também no despacho do balcão — e a entrega que virou retirada no do delivery.
      .filter((p) => kdsRecebeAOrigem(opts.canal, p.origem))
      .sort((a, b) => new Date(a.criadoEm).getTime() - new Date(b.criadoEm).getTime());
    // Pedido da 99 com entregador da plataforma (mig 294): o despacho também mostra quem vem buscar. Nunca derruba a fila.
    const logistica = await logisticaDasComandas(
      this.db,
      tenantId,
      pedidos.filter((p) => /99/.test(String(p.plataforma ?? ''))).map((p) => p.comandaId as string),
    ).catch((e: any) => {
      new Logger('KDS').warn(`logística do canal no despacho: ${e?.message ?? e}`);
      return new Map();
    });
    // A trava do pedido enquanto o cliente altera (mig 517): a faixa no pedido inteiro e o "Despachar" bloqueado.
    const travas = await this.travasDasComandas(tenantId, comandaIds).catch((e: any) => {
      new Logger('KDS').warn(`trava do pedido no despacho: ${e?.message ?? e}`);
      return new Map<string, { ate: string; quer: string }>();
    });
    // O "a receber" do pedido de entrega da loja (AE-8): o cartão mostra o que o entregador cobra e o troco que leva, e o
    // "Entregue ao entregador" pergunta quem leva. Uma leitura só para a fila inteira; nunca derruba a fila (sem ela, o cartão
    // fica como antes e o KDS não pergunta).
    const entregas = await this.entregasDoDespacho(
      tenantId,
      pedidos.filter((p) => p.origem === 'delivery').map((p) => p.comandaId as string),
    );
    const comLogistica = pedidos.map((p) => ({
      ...p,
      logistica: logistica.get(p.comandaId) ?? null,
      travadoAte: travas.get(p.comandaId)?.ate ?? null,
      travaQuer: travas.get(p.comandaId)?.quer ?? null,
      entrega: entregas.get(p.comandaId) ?? null,
    }));
    return {
      cores,
      pedidos: await this.comChegada(tenantId, unidadeId, comLogistica),
      nuvemComServidor: await this.abertoPelaNuvemComServidor(tenantId, unidadeId),
    };
  }

  /** O "a receber" dos pedidos de entrega das comandas (AE-8). Sem o despachante ou com a leitura falhando: vazio, com o motivo no log. */
  private async entregasDoDespacho(tenantId: string, comandaIds: string[]): Promise<Map<string, EntregaNoDespacho>> {
    if (!this.despachante || !comandaIds.length) return new Map();
    return this.despachante.entregasDasComandas(tenantId, comandaIds).catch((e: any) => {
      new Logger('KDS').warn(`a receber dos pedidos de entrega no despacho: ${e?.message ?? e}`);
      return new Map<string, EntregaNoDespacho>();
    });
  }

  /**
   * Os entregadores do "Quem leva?" do KDS de despacho (AE-8): os mesmos do Painel, com o que está em rota com cada um. Só para
   * um KDS de despacho desta empresa. Sem o despachante (um teste que monta só a produção): 503, nunca a lista vazia calada.
   */
  async entregadoresDoDespacho(tenantId: string, equipamentoId: string): Promise<{ entregadores: EntregadorNoDespacho[] }> {
    const k = await this.kdsDaEmpresa(tenantId, equipamentoId);
    if (k.escopo !== 'despacho') throw new BadRequestException('Este KDS não é de despacho.');
    if (!this.despachante) throw new ServiceUnavailableException('A lista de entregadores não está disponível agora. Tente de novo.');
    return { entregadores: await this.despachante.entregadores(tenantId) };
  }

  /** O "Quem leva?" do "Entregue ao entregador", antes de gravar. Sem o despachante: 503 (nada muda; o toque seguinte refaz). */
  private async conferirQuemLeva(tenantId: string, comandaId: string, entregadorId: string | null): Promise<{ pedidoId: string } | null> {
    if (!this.despachante) throw new ServiceUnavailableException('O despacho do pedido não está disponível agora. Toque de novo.');
    return this.despachante.conferirQuemLeva(tenantId, comandaId, entregadorId);
  }

  // Monta o pedido do despacho a partir dos cartões de KDS da comanda.
  //  situacao: 'preparando' (falta estação) | 'pronto_para_despachar' (tudo no despacho, esperando) | 'pronto' (despachado
  //  ou chamado, esperando a entrega) | 'entregue' | 'cancelado' (todos os cartões cancelados).
  //  estacoes: cada estação do pedido uma vez, na ordem em que aparece — 'feito', 'na_fila' (recebido) ou 'preparando';
  //  `desde` = quando o cartão chegou nela (para os minutos). `falta` = as que ainda têm cartão aberto.
  private pedidoDoDespacho(cartoes: any[], despachoId: string, nomes: Map<string, string>, papel: any[] = []) {
    const ordem = [...cartoes].sort((a, b) => new Date(a.criadoEm).getTime() - new Date(b.criadoEm).getTime());
    const ref = ordem[0];
    // A origem do pedido é a do TIPO VIGENTE (KDS-R6-03, rodada 6 — a mesma regra do cartão novo do adicional): o cartão em
    // andamento mais antigo. Era a do mais antigo de todos — o cancelado das 16h00 da retirada que virou entrega fazia o
    // despacho dizer "Pronto: chame a senha no balcão".
    const doTipo = cartaoDoTipoVigente(ordem) ?? ref;
    const vivos = ordem.filter((c) => c.status !== 'cancelado');
    const aberto = (c: any) => c.status === 'recebido' || c.status === 'preparo';
    const pendentes = vivos.filter((c) => c.destinoEquipamentoId !== despachoId && aberto(c));
    const esperando = vivos.filter((c) => c.destinoEquipamentoId === despachoId && aberto(c));
    const situacao = !vivos.length
      ? 'cancelado'
      : pendentes.length
        ? 'preparando'
        : esperando.length
          ? 'pronto_para_despachar'
          : vivos.some((c) => c.status === 'pronto')
            ? 'pronto'
            : 'entregue';
    type Passo = { kds: string; nome: string; estado: 'feito' | 'preparando' | 'na_fila'; desde: string | null; forcado: boolean };
    const peso = { feito: 0, preparando: 1, na_fila: 2 } as const;
    const passos = new Map<string, Passo>();
    const marcar = (kds: string, estado: Passo['estado'], desde: string | null, forcado = false) => {
      const atual = passos.get(kds);
      if (!atual) passos.set(kds, { kds, nome: nomes.get(kds) ?? 'KDS', estado, desde, forcado });
      else if (peso[estado] > peso[atual.estado]) passos.set(kds, { ...atual, estado, desde });
      else if (forcado) atual.forcado = true;
    };
    const iso = (d: any) => (d ? new Date(d).toISOString() : null);
    for (const c of vivos) {
      const feitas = lerEstacoes(c.estacoes);
      for (const ps of feitas) marcar(ps.kds, 'feito', ps.pronto, ps.forcado === true);
      if (c.destinoEquipamentoId && c.destinoEquipamentoId !== despachoId) {
        const desde = feitas.length ? feitas[feitas.length - 1].pronto : iso(c.criadoEm);
        marcar(c.destinoEquipamentoId, c.status === 'recebido' ? 'na_fila' : c.status === 'preparo' ? 'preparando' : 'feito', desde);
      }
    }
    const estacoes = [...passos.values()];
    return {
      id: ref.id,
      comandaId: ref.comandaId,
      numero: ref.numero,
      senha: ref.senha,
      senhaPrefixo: ref.senhaPrefixo,
      mesa: ref.mesa,
      origem: doTipo.origem,
      plataforma: ref.plataforma,
      senhaPlataforma: ref.senhaPlataforma,
      consumo: ref.consumo,
      criadoEm: ref.criadoEm,
      status: situacao === 'cancelado' ? 'cancelado' : situacao === 'preparando' || situacao === 'pronto_para_despachar' ? 'preparo' : 'pronto',
      tempoPreparoMin: vivos.reduce((mx, c) => Math.max(mx, Number(c.tempoPreparoMin) || 0), 0) || null,
      alterado: vivos.some((c) => c.obs === 'ALTERADO'),
      situacao,
      estacoes,
      falta: estacoes.filter((e) => e.estado !== 'feito').map((e) => e.nome),
      // No cancelado, os itens ficam (riscados na tela): é o que diz ao despacho o que não pôr na sacola. A MESMA linha da venda
      // em dois cartões (o item que vai a duas estações) entra UMA vez (KDS-R4-01, `consolidarCopiasDaLinha`).
      itens: consolidarCopiasDaLinha([
        ...(vivos.length ? vivos : ordem).flatMap((c) => c.itens ?? []),
        // Os itens só de papel (KDS-R1-07): marcados, para a tela poder mostrar que não passaram por KDS nenhum.
        ...(vivos.length ? papel : []).flatMap((c) => (c.itens ?? []).map((i: any) => ({ ...i, soPapel: true }))),
      ]),
      cartoes: ordem.map((c) => ({ id: c.id, status: c.status, destinoEquipamentoId: c.destinoEquipamentoId })),
      // A revisão do pedido que esta leitura mostra (KDS-R6-01): a tela a manda de volta no "Despachar"/"Entregue".
      revisao: revisaoDoPedido([...cartoes, ...papel]),
    };
  }

  // Ação do despacho sobre o PEDIDO inteiro (uma requisição para todos os cartões):
  //  · 'pronto' = "Despachar" (delivery) / "Pronto: chamar a senha" (balcão): os cartões que esperam no despacho ficam
  //    prontos — e aí sai o pronto do pedido (canal, painel de delivery, totem). Só com todas as estações prontas; com
  //    estação faltando, só com `forcar` e a SENHA de um gestor ("Despachar assim mesmo"), que fica na auditoria.
  //  · 'entregue' = "Entregue": o pedido pronto sai do despacho.
  async acaoDespacho(tenantId: string, ator: AtorKds, equipamentoId: string, dto: any, unidadeAtual?: string | null) {
    const k = await this.kdsDaEmpresa(tenantId, equipamentoId);
    if (k.escopo !== 'despacho') throw new BadRequestException('Este KDS não é de despacho.');
    const comandaId = dto?.comandaId;
    if (typeof comandaId !== 'string' || !UUID_RE.test(comandaId)) throw new BadRequestException('Pedido inválido.');
    const acao = dto?.acao;
    if (acao !== 'pronto' && acao !== 'entregue') throw new BadRequestException('Ação inválida: pronto ou entregue.');
    // AE-8: quem leva o pedido de entrega vem no "Entregue ao entregador" (o KDS de antes não manda nada: só os cartões).
    const quemLeva = lerQuemLeva(dto);
    if (acao === 'pronto' && quemLeva !== undefined) throw new BadRequestException('Quem leva se escolhe no "Entregue ao entregador".');
    // A REVISÃO do pedido (KDS-R6-01, rodada 6): a que a tela mostrava e a lida aqui, ANTES dos cartões e da ficha — a batata
    // que a alteração pôs no cartão que esperava no despacho saía pronta com o hambúrguer, e a ficha só tinha o hambúrguer.
    // Mudou (item posto ou tirado, cartão novo ou cancelado, troca de tipo) até a gravação: nada muda e a tela relê.
    const revisaoDaTela = lerRevisaoDoPedido(dto);
    const revisaoLida = await this.revisaoDaComanda(this.db, tenantId, comandaId);
    if (revisaoDaTela !== undefined && revisaoDaTela !== revisaoLida) throw new ConflictException(CARTAO_ALTERADO);
    const loja = ator?.perfil === 'presidente' ? null : unidadeAtual ?? null;
    const cartoes = (
      await this.db
        .select()
        .from(producaoPedido)
        .where(and(eq(producaoPedido.tenantId, tenantId), eq(producaoPedido.comandaId, comandaId), eq(producaoPedido.destinoTipo, 'kds')))
    ).filter((c) => (!k.unidadeId || c.unidadeId === k.unidadeId) && (!loja || !c.unidadeId || c.unidadeId === loja));
    if (!cartoes.length) throw new NotFoundException('Pedido não encontrado neste despacho.');
    const venda = await this.situacaoDaVenda(tenantId, comandaId);
    if (venda && (venda.comandaCancelada || venda.pedidoCancelado)) {
      await this.cancelarPorComanda(tenantId, null, comandaId, 'pedido cancelado');
      throw new BadRequestException('Pedido cancelado: saiu da fila.');
    }
    const vivos = cartoes.filter((c) => c.status !== 'cancelado');
    if (!vivos.length) throw new BadRequestException('Pedido cancelado: saiu da fila.');
    const aberto = (c: any) => c.status === 'recebido' || c.status === 'preparo';
    const agora = new Date();

    const daqui = (c: any) => (!k.unidadeId || c.unidadeId === k.unidadeId) && (!loja || !c.unidadeId || c.unidadeId === loja);
    if (acao === 'entregue') {
      if (vivos.some(aberto)) throw new ConflictException('Despache o pedido antes de entregar.');
      const lidos = vivos.filter((c) => c.status === 'pronto');
      if (!lidos.length) throw new ConflictException('O pedido já foi entregue.');
      // AE-8: o pedido de entrega que sai com quem leva — conferido ANTES de gravar (V86: o pedido a receber sem quem leva, o
      // entregador de outra empresa, a trava do cliente). O pedido do canal sai DEPOIS dos cartões (abaixo).
      const saida = quemLeva === undefined ? null : await this.conferirQuemLeva(tenantId, comandaId, quemLeva.entregadorId);
      // O despacho com "imprimir ao despachar/entregar" (etapa 'entregue') imprime aqui — o pedido inteiro num ticket só.
      // Antes a ação "Entregue" não chamava a impressão e o ajuste nunca tinha efeito (auditoria do KDS, 11/11/2026, R5).
      // IMP-R4-01 no despacho (auditoria da Impressão, rodada 5, 01/12/2026): a ficha era gravada DEPOIS da transação e a falha
      // só ia ao log — com a fila recusando, o "Entregue" respondia sucesso, o pedido saía sem a ficha e o toque repetido
      // recebia 409. Agora a ficha é preparada aqui e gravada NA transação da entrega (`fichas-da-etapa.ts`, o MESMO do avanço
      // comum): ou o pedido sai com ela, ou nada muda (503, "toque de novo").
      const naViaDaEntrega = await this.cartoesDaConferencia(tenantId, comandaId, lidos.map((c) => c.id), []);
      const fichasDaEntrega = await this.fichasDaEtapa(tenantId, { ...lidos[0], destinoEquipamentoId: k.id }, 'entregue', naViaDaEntrega).catch(
        (e) => {
          throw fichaNaoGravada(lidos[0], 'entregue', e);
        },
      );
      let gravandoFichas = false;
      // NA TRANSAÇÃO, o conjunto de cartões de AGORA (auditoria do KDS, rodada 3, KDS-R3-01): a leitura acima viu o hambúrguer
      // pronto; antes da gravação a alteração do pedido pôs o suco no Bar — e o "Entregue" confirmava um cartão e deixava o
      // outro "recebido" na mesma comanda. Agora: o pedido do canal e a comanda travados (a MESMA ordem do "Pronto" e da
      // alteração), o despacho conferido ligado e os cartões RELIDOS; só entrega se TODOS os vivos estão prontos.
      const prontos = await repetirNoImpasse(() =>
        this.db.transaction(async (tx: any) => {
          gravandoFichas = false;
          // Sem quem leva (a retirada, o KDS de versão anterior), só aqui a trava é conferida: o pedido não sai com o cliente
          // pagando ou mudando (TR-2 e TR-9). Com quem leva, o `conferirQuemLeva` já conferiu — e a trava pode ter nascido depois.
          await this.exigirPedidoSemTrava(tenantId, comandaId, tx);
          const agoraNaComanda = await this.prenderODespacho(tx, tenantId, comandaId, k);
          const vivosAgora = agoraNaComanda.filter((c) => c.status !== 'cancelado' && daqui(c));
          const abertos = vivosAgora.filter(aberto);
          if (abertos.length) {
            const nomes = [...new Set(await this.nomesDeEquipamentos(tenantId, [...new Set(abertos.map((c) => c.destinoEquipamentoId).filter(Boolean))] as string[]))];
            throw new ConflictException(`O pedido mudou enquanto você entregava. Falta: ${nomes.join(', ') || 'uma estação'}.`);
          }
          const aEntregar = vivosAgora.filter((c) => c.status === 'pronto');
          if (!aEntregar.length) throw new ConflictException('O pedido já foi entregue.');
          // A ficha preparada leva os cartões LIDOS: se o conjunto mudou até aqui (um entregue por outra tela, um cancelado),
          // ela não é a deste pedido — nada muda e a tela relê (o toque seguinte prepara a ficha certa).
          const lidosIds = new Set(lidos.map((c) => c.id));
          if (fichasDaEntrega.length && (aEntregar.length !== lidosIds.size || aEntregar.some((c) => !lidosIds.has(c.id))))
            throw new ConflictException('O pedido mudou enquanto você entregava. A tela vai atualizar.');
          // A revisão do pedido com a comanda presa (KDS-R6-01): item tirado ou troca de tipo depois da leitura (a ficha e a
          // tela eram do pedido de antes).
          if ((await this.revisaoDaComanda(tx, tenantId, comandaId)) !== revisaoLida) throw new ConflictException(CARTAO_ALTERADO);
          for (const c of aEntregar) {
            const r = await tx
              .update(producaoPedido)
              .set({ status: 'entregue', entregueEm: agora })
              .where(and(eq(producaoPedido.id, c.id), eq(producaoPedido.status, 'pronto')))
              .returning({ id: producaoPedido.id });
            if (!r.length) throw new ConflictException('O pedido mudou enquanto você entregava. A tela vai atualizar.');
          }
          if (fichasDaEntrega.length) {
            gravandoFichas = true;
            await gravarFichasDaEtapa(tx, fichasDaEntrega);
          }
          return aEntregar;
        }),
      ).catch((e: any) => {
        throw gravandoFichas ? fichaNaoGravada(lidos[0], 'entregue', e) : e;
      });
      for (const c of prontos) {
        this.events?.emit('producao.evento', {
          tenantId, unidadeId: c.unidadeId, setorId: c.setorId, destinoEquipamentoId: c.destinoEquipamentoId, pedidoId: c.id, tipo: 'status', status: 'entregue',
        });
      }
      // O pedido do canal sai com quem leva (o MESMO `despachar` do Painel). Os cartões já saíram do despacho: o que não deu
      // volta na resposta com o motivo (o Painel despacha) — nunca um "ok" calado.
      if (quemLeva === undefined) return { ok: true, situacao: 'entregue', cartoes: prontos.length };
      const despacho = saida ? await this.despachante!.despacharPeloKds(tenantId, saida.pedidoId, quemLeva.entregadorId) : null;
      return { ok: true, situacao: 'entregue', cartoes: prontos.length, despacho };
    }

    const esperando = vivos.filter((c) => c.destinoEquipamentoId === k.id && aberto(c));
    const pendentes = vivos.filter((c) => c.destinoEquipamentoId !== k.id && aberto(c));
    if (!esperando.length && !pendentes.length) throw new ConflictException('O pedido já está pronto.');
    // A trava do pedido enquanto o cliente altera (mig 517, TR-2): o despacho espera o cliente conferir a mudança.
    await this.exigirPedidoSemTrava(tenantId, comandaId, undefined, 'despacho');
    const nomesFaltando = pendentes.length
      ? [...new Set(await this.nomesDeEquipamentos(tenantId, [...new Set(pendentes.map((c) => c.destinoEquipamentoId).filter(Boolean))] as string[]))]
      : [];
    let liberou: { id: string; nome: string } | null = null;
    if (pendentes.length) {
      if (dto?.forcar !== true) throw new ConflictException(`Falta: ${nomesFaltando.join(', ') || 'uma estação'}.`);
      liberou = await autorizarPorSenhaDeGestor(this.db, tenantId, dto?.senha, ator?.id ?? `equipamento:${equipamentoId}`);
    }
    const mover = [...esperando, ...pendentes];
    // O despacho imprime ao ficar pronto, se o ajuste dele pede — o pedido INTEIRO num ticket só: os cartões que vieram
    // agora, os que já estavam prontos noutra estação (o suco que o Bar terminou) e os de papel (o que nenhum KDS mostra).
    // Antes iam só os cartões movidos agora e a conferência saía sem a bebida (auditoria do KDS, rodada 2, KDS-R1-06/07).
    // IMP-R4-01 no despacho (auditoria da Impressão, rodada 5, 01/12/2026): a ficha era gravada DEPOIS da transação e a falha
    // só ia ao log — com a fila recusando, o "Despachar" respondia sucesso, o pedido ficava pronto sem a ficha e o toque
    // repetido recebia 409. Agora a ficha é preparada aqui e gravada NA transação do despacho (`fichas-da-etapa.ts`, o MESMO
    // do avanço comum): ou o pedido fica pronto com ela, ou nada muda (503, "toque de novo"). O conjunto movido é o lido — a
    // transação recusa cartão novo e cada gravação confere a situação e a estação lidas.
    const naVia = await this.cartoesDaConferencia(tenantId, comandaId, mover.map((c) => c.id), vivos.filter((c) => c.status === 'pronto').map((c) => c.id));
    const fichasDoDespacho = await this.fichasDaEtapa(tenantId, { ...mover[0], destinoEquipamentoId: k.id }, 'pronto', naVia).catch((e) => {
      throw fichaNaoGravada(mover[0], 'pronto', e);
    });
    let gravandoFichas = false;
    await repetirNoImpasse(() =>
      this.db.transaction(async (tx: any) => {
        gravandoFichas = false;
        // O pedido do canal travado para leitura (a trava do cliente não nasce agora — KDS-R2-05) e a comanda travada para
        // gravar, NESTA ordem (a alteração do pedido trava o pedido e depois a comanda): a alteração confirmada que pôs um
        // cartão novo na comanda depois da leitura acima espera ou já entrou — e aqui os cartões são relidos. Antes o despacho
        // confirmava "pronto" com a batata nova em preparo na Chapa (auditoria do KDS, rodada 2, KDS-R2-03).
        await this.exigirPedidoSemTrava(tenantId, comandaId, tx, 'despacho');
        const agoraNaComanda = await this.prenderODespacho(tx, tenantId, comandaId, k);
        const conhecidos = new Set(mover.map((c) => c.id));
        const novos = agoraNaComanda.filter((c) => aberto(c) && !conhecidos.has(c.id) && daqui(c));
        if (novos.length) {
          const nomes = [...new Set(await this.nomesDeEquipamentos(tenantId, [...new Set(novos.map((c) => c.destinoEquipamentoId).filter(Boolean))] as string[]))];
          throw new ConflictException(`O pedido mudou enquanto você despachava. Falta: ${nomes.join(', ') || 'uma estação'}.`);
        }
        // A revisão do pedido com a comanda presa (KDS-R6-01): o item posto num cartão JÁ CONHECIDO (a batata no cartão que
        // esperava aqui) não passava pela conferência dos cartões novos acima.
        if ((await this.revisaoDaComanda(tx, tenantId, comandaId)) !== revisaoLida) throw new ConflictException(CARTAO_ALTERADO);
        for (const c of mover) {
          const set: any = { status: 'pronto', prontoEm: agora };
          if (c.destinoEquipamentoId !== k.id) {
            // Forçado: o cartão que estava numa estação vem para o despacho, e a passagem fica marcada como forçada.
            set.destinoEquipamentoId = k.id;
            set.estacoes = c.destinoEquipamentoId
              ? [...lerEstacoes(c.estacoes), { kds: c.destinoEquipamentoId, pronto: agora.toISOString(), forcado: true }]
              : lerEstacoes(c.estacoes);
          }
          // A situação E a estação que a leitura viu (KDS-R2-03, rodada 3): o cartão que um desligar mandou a outra estação
          // entre a leitura e aqui não fica "pronto" lá.
          const r = await tx
            .update(producaoPedido)
            .set(set)
            .where(
              and(
                eq(producaoPedido.id, c.id),
                eq(producaoPedido.status, c.status),
                sql`${producaoPedido.destinoEquipamentoId} is not distinct from ${c.destinoEquipamentoId ?? null}::uuid`,
              ),
            )
            .returning({ id: producaoPedido.id });
          if (!r.length) throw new ConflictException('O pedido mudou enquanto você despachava. A tela vai atualizar.');
        }
        if (fichasDoDespacho.length) {
          gravandoFichas = true;
          await gravarFichasDaEtapa(tx, fichasDoDespacho);
        }
      }),
    ).catch((e: any) => {
      throw gravandoFichas ? fichaNaoGravada(mover[0], 'pronto', e) : e;
    });
    for (const c of mover) {
      this.events?.emit('producao.evento', {
        tenantId, unidadeId: c.unidadeId, setorId: c.setorId, destinoEquipamentoId: k.id, pedidoId: c.id, tipo: 'status', status: 'pronto',
      });
    }
    // O pronto do PEDIDO: um aviso só para a comanda (o ouvinte confere a comanda inteira — ERR-148). Vários avisos ao
    // mesmo tempo fariam o pedido do canal subir para pronto em dobro.
    this.events?.emit('producao.pronto', { tenantId, comandaId });
    if (liberou) {
      const ref = cartoes[0];
      await this.auditoria.registrar({
        tenantId,
        unidadeId: ref.unidadeId ?? null,
        atorId: ator?.id ?? null,
        atorPerfil: ator?.perfil ?? null,
        tipo: 'producao',
        acao: 'forcou_despacho_kds',
        origem: 'kds',
        entidadeTipo: 'kds',
        entidadeId: k.id,
        detalhe: {
          kds: k.nome,
          pedido: rotuloSenha(ref.senha, ref.senhaPrefixo) || (ref.mesa ? `mesa ${ref.mesa}` : `nº ${ref.numero ?? '?'}`),
          faltavam: nomesFaltando,
          autorizadoPor: liberou.nome,
        },
      });
    }
    return { ok: true, situacao: 'pronto', cartoes: mover.length, forcado: !!liberou };
  }

  /**
   * A parte comum das duas ações do despacho, DENTRO da transação (auditoria do KDS, rodada 3 — KDS-R3-01 e R2-03): trava o
   * pedido do canal (leitura) e a comanda (gravação), nesta ordem — a mesma da alteração do pedido, que trava o pedido e
   * depois grava o cartão novo na comanda —, confere que ESTE despacho continua ligado (travando a linha dele: o desligar
   * espera, ou já desligou e aqui se vê) e devolve os cartões de KDS da comanda como estão agora.
   */
  private async prenderODespacho(tx: any, tenantId: string, comandaId: string, k: { id: string; nome: string | null }): Promise<any[]> {
    await tx.execute(sql`
      select 1 from pedido_externo where tenant_id = ${tenantId}::uuid and comanda_id = ${comandaId}::uuid for share`);
    await tx.execute(sql`select 1 from comanda where tenant_id = ${tenantId}::uuid and id = ${comandaId}::uuid for update`);
    const r: any = await tx.execute(sql`
      select ativo, revogado_em from equipamento where tenant_id = ${tenantId}::uuid and id = ${k.id}::uuid for share`);
    const eq0 = (Array.isArray(r) ? r : (r?.rows ?? []))[0];
    if (!eq0 || !eq0.ativo || eq0.revogado_em)
      throw new ConflictException(
        `O ${k.nome ?? 'despacho'} foi desligado agora e os pedidos dele seguiram para outra estação. Nada foi confirmado — a tela vai atualizar.`,
      );
    return tx
      .select()
      .from(producaoPedido)
      .where(and(eq(producaoPedido.tenantId, tenantId), eq(producaoPedido.comandaId, comandaId), eq(producaoPedido.destinoTipo, 'kds')));
  }

  /** A revisão do pedido (KDS-R6-01) pelos cartões da venda como estão AGORA — a mesma conta da fila do despacho. */
  private async revisaoDaComanda(db: any, tenantId: string, comandaId: string): Promise<string> {
    const linhas = await db
      .select({ id: producaoPedido.id, alteradoEm: producaoPedido.alteradoEm, status: producaoPedido.status, destinoTipo: producaoPedido.destinoTipo })
      .from(producaoPedido)
      .where(and(eq(producaoPedido.tenantId, tenantId), eq(producaoPedido.comandaId, comandaId)));
    return revisaoDoPedido(linhas);
  }

  /**
   * Os cartões que entram na conferência do despacho (a via do pedido inteiro): os da ação, os já prontos noutra estação e
   * os de PAPEL da comanda (`destino_tipo = 'impressora'` — o item que nenhum KDS marcou só existe ali). Cancelado fica fora.
   * Auditoria do KDS, rodada 2, KDS-R1-06/07.
   */
  private async cartoesDaConferencia(tenantId: string, comandaId: string, daAcao: string[], prontos: string[]): Promise<string[]> {
    const papel = await this.db
      .select({ id: producaoPedido.id })
      .from(producaoPedido)
      .where(
        and(
          eq(producaoPedido.tenantId, tenantId),
          eq(producaoPedido.comandaId, comandaId),
          eq(producaoPedido.destinoTipo, 'impressora'),
          ne(producaoPedido.status, 'cancelado'),
        ),
      );
    return [...new Set([...daAcao, ...prontos, ...papel.map((c: any) => c.id as string)])];
  }

  /** Registro único de "mudou para onde este produto/setor manda a produção" — só se mudou. */
  private async auditarDestinos(
    tenantId: string,
    ator: AtorKds | undefined,
    alvo: 'produto' | 'setor',
    alvoId: string,
    nome: string | null,
    antes: string[],
    depois: string[],
  ) {
    const mesma = antes.length === depois.length && [...antes].sort().join() === [...depois].sort().join();
    if (mesma) return;
    await this.auditoria.registrar({
      tenantId,
      atorId: ator?.id ?? null,
      atorPerfil: ator?.perfil ?? null,
      tipo: 'config',
      acao: 'alterou_destinos_producao',
      entidadeTipo: alvo,
      entidadeId: alvoId,
      detalhe: {
        alvo,
        nome,
        antes: await this.nomesDeEquipamentos(tenantId, antes),
        depois: await this.nomesDeEquipamentos(tenantId, depois),
      },
    });
  }

  destinosDoSetor(tenantId: string, setorId: string) {
    return this.db
      .select()
      .from(setorDestinoProducao)
      .where(
        and(
          eq(setorDestinoProducao.tenantId, tenantId),
          eq(setorDestinoProducao.setorId, setorId),
        ),
      );
  }

  async setDestinosSetor(
    tenantId: string,
    setorId: string,
    equipamentoIds: string[],
    ator?: AtorKds,
  ) {
    // Conferido ANTES de apagar: a recusa (revogado, de outra empresa) não deixa o setor sem destino.
    const lista = await conferirDestinosDeProducao(this.db, tenantId, equipamentoIds);
    // A mesma régua do destino do produto (auditoria do KDS, rodadas 2 e 3 — KDS-R2-06 e R3-03): numa transação, com o setor
    // travado e o "antes" lido dentro — uma falha não deixa o setor sem destino, e duas trocas juntas não somam os dois.
    const antes = await this.db.transaction(async (tx: any) => {
      await tx.execute(sql`select 1 from setor where tenant_id = ${tenantId}::uuid and id = ${setorId}::uuid for no key update`);
      const deste = and(eq(setorDestinoProducao.tenantId, tenantId), eq(setorDestinoProducao.setorId, setorId));
      const lidos: string[] = (await tx.select({ id: setorDestinoProducao.equipamentoId }).from(setorDestinoProducao).where(deste)).map(
        (r: any) => r.id,
      );
      // Só a diferença, como no produto (ERR-1316): em 03/12 a troca "MONTAGEM BALCAO" → "MONTAGEM BALCAO + DESPACHO" apagou e
      // reinseriu a MONTAGEM BALCAO; a linha nova chegou à nuvem antes da exclusão da antiga, bateu no índice (setor, destino) e
      // ficou só na loja.
      const sair = lidos.filter((id) => !lista.includes(id));
      const entrar = lista.filter((id) => !lidos.includes(id));
      if (sair.length) await tx.delete(setorDestinoProducao).where(and(deste, inArray(setorDestinoProducao.equipamentoId, sair)));
      if (entrar.length) {
        await tx.insert(setorDestinoProducao).values(entrar.map((equipamentoId) => ({ tenantId, setorId, equipamentoId })));
      }
      return lidos;
    });
    await this.auditarDestinos(tenantId, ator, 'setor', setorId, await this.nomeDoSetor(tenantId, setorId), antes, lista);
    return this.destinosDoSetor(tenantId, setorId);
  }

  async getCores(tenantId: string, unidadeId?: string | null) {
    const row = await this.ajusteKdsDe(tenantId, unidadeId);
    return {
      verdeAteMin: row?.verdeAteMin ?? 5,
      amareloAteMin: row?.amareloAteMin ?? 10,
      usaPreparo: row?.usaPreparo ?? true,
      usaEntregue: row?.usaEntregue ?? true,
    };
  }

  async setCores(
    tenantId: string,
    unidadeId: string | null,
    dto: {
      verdeAteMin?: number;
      amareloAteMin?: number;
      usaPreparo?: boolean;
      usaEntregue?: boolean;
    },
    ator?: AtorKds,
  ) {
    const atual = await this.getCores(tenantId, unidadeId);
    const [row] = await this.db
      .select({ id: kdsCorConfig.id })
      .from(kdsCorConfig)
      .where(
        and(
          eq(kdsCorConfig.tenantId, tenantId),
          unidadeId
            ? eq(kdsCorConfig.unidadeId, unidadeId)
            : sql`unidade_id is null`,
        ),
      );
    const vals = {
      verdeAteMin: dto.verdeAteMin != null ? Number(dto.verdeAteMin) : atual.verdeAteMin,
      amareloAteMin:
        dto.amareloAteMin != null ? Number(dto.amareloAteMin) : atual.amareloAteMin,
      usaPreparo: dto.usaPreparo != null ? !!dto.usaPreparo : atual.usaPreparo,
      usaEntregue: dto.usaEntregue != null ? !!dto.usaEntregue : atual.usaEntregue,
    };
    if (row) {
      await this.db
        .update(kdsCorConfig)
        .set({ ...vals, updatedAt: new Date() })
        .where(eq(kdsCorConfig.id, row.id));
    } else {
      // id pela chave (mig 339): a linha que a nuvem e o servidor da loja criam é a MESMA. Outro salvamento pode criá-la
      // ao mesmo tempo (dois únicos — ERR-391): "não faz nada" e grava por cima pela chave.
      const criada = await this.db
        .insert(kdsCorConfig)
        .values({ id: idConfigDaLoja('kds_cor_config', tenantId, unidadeId), tenantId, unidadeId, ...vals })
        .onConflictDoNothing()
        .returning({ id: kdsCorConfig.id });
      if (!criada.length)
        await this.db
          .update(kdsCorConfig)
          .set({ ...vals, updatedAt: new Date() })
          .where(and(eq(kdsCorConfig.tenantId, tenantId), unidadeId ? eq(kdsCorConfig.unidadeId, unidadeId) : isNull(kdsCorConfig.unidadeId)));
    }
    // Etapas e cores mudam o que a cozinha vê e por onde o pedido passa: fica na auditoria.
    const mudou = (Object.keys(vals) as (keyof typeof vals)[]).filter((k) => vals[k] !== atual[k]);
    if (mudou.length) {
      await this.auditoria.registrar({
        tenantId,
        unidadeId,
        atorId: ator?.id ?? null,
        atorPerfil: ator?.perfil ?? null,
        tipo: 'config',
        acao: 'alterou_etapas_kds',
        entidadeTipo: 'kds',
        detalhe: { antes: atual, depois: vals, mudou },
      });
    }
    return vals;
  }
}
