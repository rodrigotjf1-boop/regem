import { randomUUID } from 'node:crypto';
import { HttpException, Inject, Injectable, Logger, OnModuleInit, Optional } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { emQueLojas, fraseForaDeVenda, ondeEstaTravado, travaValeAqui } from '../../common/fora-de-venda';
import { uuidDeChave } from '../../common/id-deterministico';
import { hojeISO, horaNoFuso } from '../../common/data';
import { pausaVigenteDoCanal, type CanalDaPausa } from '../../common/pausa-do-canal';
import type { AuthUser } from '../../auth/auth-user';
import { podeFazer, recusaPeloPerfil } from './mister-acoes-perfil';
import { MOTIVO_DO_QR, comMotivo, motivoDoPerfil, type MotivoDaFerramenta } from './mister-motivo';
import { FEITO_MAX, PEDIDO_MAX, textoAprendido } from './mister-aprendizado';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { IaEmpresaService } from '../ia/ia-empresa.service';
import {
  ACAO_DA_CONFERENCIA,
  MAX_TOKENS_DA_CONFERENCIA,
  MODELO_DA_CONFERENCIA_DA_IMAGEM,
  PRAZO_DA_CONFERENCIA_MS,
  RECURSO_DA_CONFERENCIA_DA_IMAGEM,
  TEXTO_DA_IMAGEM_SEM_CONFERENCIA,
  textoDaImagemComNumerosAMais,
  conferirNumeros,
  instrucoesDaConferencia,
  lerConferencia,
  numerosParaConferir,
  numerosSemOrigem,
  origemDe,
  textoDaImagemConferida,
  textoDaImagemErrada,
  type ConferenciaDaImagem,
} from './mister-imagem-numeros';
import { DeliveryService } from '../delivery/delivery.service';
import { PausaDoCanalService } from '../delivery/pausa-do-canal.service';
import { ProdutoService } from '../produto/produto.service';
import { TarefaInstanciaService } from '../tarefa/tarefa-instancia.service';
import { TarefaDefService } from '../tarefa/tarefa-def.service';
import { treinoDaTarefa } from '../saude-trabalho/tarefa-da-maquina';
import { pedidoComoNoQuadro, semValoresNoTexto } from './mister-agente.regras';
import {
  ACOES,
  AcaoDoMister,
  CanalDoProduto,
  BOTOES_DA_IMAGEM,
  BOTOES_DO_DADO,
  TIPO_DO_DADO,
  ehDadoInformado,
  textoDoDadoGuardado,
  type AcaoDeDadoInformado,
  ParametrosDaAcao,
  type ProporcaoDaImagem,
  TEXTOS_DAS_ACOES,
  canaisDoProduto,
  conferirAcao,
  ehAcaoDoMister,
  imagemLigada,
  mesmaUnidade,
  quantidadeBr,
  resumoDoMovimento,
  resumoDoPreco,
  reaisDaAcao,
  canaisComOPreco,
  ondeOPreco,
  paresGravados,
  precosEOnde,
  precosPedidos,
  resolverPrecoPedido,
  type CanalDoPreco,
  type CanalPedidoDoPreco,
  type MudancaDePreco,
  type PrecoPedido,
  resumoDoHorario,
  type MudancaDeHorario,
  linhaDaConta,
  resumoDaBaixa,
  textoDaBaixaFeita,
  type BaixaDeConta,
  type DefinicaoDaAcao,
  type FormaDaBaixa,
  sigaDaAcao,
  nomeDoEstadoDaTarefa,
  nomesDosCanais,
  ondeOProduto,
  pedidoAndou,
  pedidoServe,
  produtoFicou,
  resumoDoPedido,
  ehCadastro,
  ehDaLoja,
} from './mister-acoes';
import { resumoDaConta, descontoDoCupom, reaisBr, resumoDoProduto, resumoDoFornecedor, resumoDaTroca, resumoDaFolga, diaComSemana, type ParametrosDaLoja } from './mister-acoes-loja';
import { EscalaService } from '../escala/escala.service';
import { resumoDaClassificacao, type ParametrosDaClassificacao } from './mister-acoes-banco';
import { excluidosAntesDeLancar, resumoDaContagem, soExcluidosNaContagem, type ParametrosDaContagem } from './mister-acoes-contagem';
import { escolherTipo, MOTIVO_MINIMO, nomeDoCaixa, resumoDaSangria, resumoDoFechamento, type ParametrosDoCaixa } from './mister-acoes-caixa';
import { acharEntregador, recusaDoAcerto, resumoDoPagamento, type LinhaDoAcerto, type ParametrosDoEntregador } from './mister-acoes-entregador';
import { marcacoesDoDia, resumoDoPonto, type ParametrosDoPonto } from './mister-acoes-ponto';
import { NOME_DO_CANAL, resumoDaPrevisao, resumoDaValidade, resumoDoEnvio, type ParametrosDaPrevisao, type ParametrosDaValidade, type ParametrosDoEnvio } from './mister-acoes-compra';
import { conferirPromocao, reaisCardapio, resumoDaPromocao, resumoDoProdutoNovo, type ParametrosDoCardapio } from './mister-acoes-cardapio';
const dataHoraCurta = (v: unknown): string => { const d = new Date(String(v)); return Number.isNaN(d.getTime()) ? '' : d.toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }).replace(',', ''); };
import { acharCampanhaDaLista, nomeDaCampanha, recusaDaRepeticao, resumoDaRepeticao, textoDoCusto, type LinhaDaCampanha, type ParametrosDaCampanha } from './mister-acoes-campanha';
import { agendadosParaDepois, pendenciasDoTurno } from '../delivery/pendencias-turno';
import { ModuleRef } from '@nestjs/core';
import type { ParametrosDeCadastro } from './mister-acoes-cadastro';
import { EscopoDoMister, MisterFerramentasService, ResultadoDaFerramenta } from './mister-ferramentas.service';
import { FornecedorService } from '../fornecedor/fornecedor.service';
import { ComprasService } from '../compras/compras.service';
import { FUSO_SQL } from '../../common/fuso-sql';
import { cnpjComMascara } from '../../common/cnpj';
import { sqlCnpjLimpo } from '../../common/cnpj-sql';
import { FalhaDoEnvioDoMister, MisterNumeroService } from './mister-numero.service';
import { MisterTravasService } from './mister-travas.service';
import { MisterEntradaService, type QuemTocou } from './mister-entrada.service';
import { dentroDaJanelaDoWhatsapp } from './mister-avisos.regras';
import { MODELO_DO_AVISO, parametrosDoAviso } from './mister-modelos';
import { pessoaVale } from './mister-vinculo.service';
import { BOTOES_DO_PEDIDO, PRAZO_DO_PEDIDO_MIN, PRAZO_DO_PRESIDENTE_MIN, PROCEDIMENTO_DO_PEDIDO, TEXTOS_DO_PEDIDO, pedirAoPresidenteLigado, quemPediu, resumoGuardado } from './mister-pedido';
import { botoesDaProposta } from './mister-procedimentos';
import { MisterPropostasService, type PropostaPendente } from './mister-propostas.service';
import { MisterConversaConfigService } from './mister-conversa-config.service';
import { BOTOES_DO_CONTADOR, TEXTOS_DO_FISCAL_NO_MISTER, ehAcaoFiscal, type ParametrosFiscais } from './mister-acoes-fiscal';
import { MisterFiscalService } from './mister-fiscal.service';
import { BOTOES_DO_PAPEL, TEXTOS_DO_VENCIMENTO, ehAcaoDoPapel, type ParametrosDoPapel } from './mister-acoes-vencimentos';
import { MisterVencimentosService } from './mister-vencimentos.service';
import { TEXTOS_DA_NOTA_NO_MISTER, ehAcaoDaNota, type ParametrosDaNota } from './mister-acoes-notas-compra';
import { MisterNotasCompraService } from './mister-notas-compra.service';
import { TEXTOS_DA_CONCILIACAO_NO_MISTER, ehAcaoDaConciliacao, type ParametrosDaConciliacao } from './mister-acoes-recebiveis';
import { MisterRecebiveisService } from './mister-recebiveis.service';
import { ehAcaoDoGoverno, perguntaDoGoverno, TEXTOS_DO_GOVERNO_NO_MISTER, type ParametrosDoGoverno } from './mister-acoes-governo';
import { botoesDoPedidoDoGoverno } from './mister-governo-conversa';
import { MisterGovernoService } from './mister-governo.service';
import { BOTOES_DOS_DADOS, ehAcaoDosDados, perguntaDosDados, TEXTOS_DOS_DADOS_NO_MISTER } from './mister-acoes-dados';
import { MisterDadosService } from './mister-dados.service';
import { BOTOES_DA_MANUTENCAO, ehAcaoDaManutencao, perguntaDaManutencao, querQueOPresidenteDecida, TEXTOS_DA_MANUTENCAO_NO_MISTER } from './mister-acoes-manutencao';
import { MisterManutencaoService } from './mister-manutencao.service';
import { primeiroNome } from './mister.regras';
import { pilhaSemOsDados } from '../contas-a-pagar/contas-pelo-mister.service';
import { codigoDoErro } from '../governo/governo.comum';
import { ehAcaoDosPrazos, perguntaDosPrazos, TEXTOS_DOS_PRAZOS_NO_MISTER, type ParametrosDosPrazos } from './mister-acoes-prazos';
import { botoesDoPedidoDosPrazos } from './mister-prazos-conversa';
import { MisterPrazosService, type MaisDoFeito } from './mister-prazos.service';
import { contaAcidente } from './mister-acidente-nao-fica';
import { BOTOES_DA_SAUDE, ehAcaoDaSaude, perguntaDaSaude, TEXTOS_DA_SAUDE_NO_MISTER } from './mister-acoes-saude';
import { MisterSaudeService } from './mister-saude.service';
import { BOTOES_DA_FISCALIZACAO, ehAcaoDaFiscalizacao, perguntaDaFiscalizacao, TEXTOS_DA_FISCALIZACAO_NO_MISTER } from './mister-acoes-fiscalizacao';
import { contaDoFiscal } from './mister-fiscal-nao-fica';
import { MisterFiscalizacaoService } from './mister-fiscalizacao.service';
import { BOTOES_DO_PACOTE, ehAcaoDoPacote, perguntaDoPacote, TEXTOS_DO_PACOTE_NO_MISTER, type ParametrosDoPacote } from './mister-acoes-pacote';
import { MisterPacoteService, recusaDoPacote } from './mister-pacote.service';
import { BOTOES_DA_RETIRADA, ehAcaoDaRetirada, perguntaDaRetirada, TEXTOS_DA_RETIRADA } from './mister-acoes-retirada';
import { BOTOES_DO_SALAO, ehAcaoDoSalao, ehDosTreinos, perguntaDoSalao, TEXTOS_DO_SALAO_NO_MISTER } from './mister-acoes-salao';
import { MisterSalaoService } from './mister-salao.service';
import { MisterPecasService, recusaDaPeca } from './pecas/mister-pecas.service';
import { botoesDaPeca, ehAcaoDaPeca, perguntaDaPeca, TEXTOS_DAS_PECAS } from './pecas/pecas';
import { MisterPrevisaoDoCaixaService } from './mister-previsao-do-caixa.service';
import { botoesDeCampanhaOuVaga, ehDeCampanhaOuVaga, perguntaDeCampanhaOuVaga, TEXTOS_DE_CAMPANHA_E_VAGA } from './mister-acoes-campanhas-vagas';
import { MisterVagasService } from './mister-vagas.service';
import { chaveDaMudanca, fraseDaVoltaDoPreco, gravacoesDoPreco, servicoDoPreco } from './mister-lucro-preco';
import { BOTOES_DOS_APLICATIVOS, ehAcaoDosAplicativos, perguntaDosAplicativos, TEXTOS_DOS_APLICATIVOS_NO_MISTER, type ParametrosDosAplicativos } from './mister-acoes-aplicativos';
import { MisterAplicativosService, recusaDosAplicativos } from './mister-aplicativos.service';
import { BOTOES_DA_REPUTACAO, ehAcaoDaReputacao, perguntaDaReputacao, TEXTOS_DA_REPUTACAO_NO_MISTER, type ParametrosDaReputacao } from './mister-acoes-reputacao';
import { MisterReputacaoService, recusaDaReputacao } from './mister-reputacao.service';
import { ehAcaoDaCozinha, perguntaDaCozinha, SO_DE_QUEM_MEDIU, TEXTOS_DA_COZINHA_NO_MISTER, type ParametrosDaCozinha } from './mister-acoes-cozinha';
import { botoesDoPedidoDaCozinha } from './mister-cozinha-conversa';
import { MisterCozinhaService } from './mister-cozinha.service';
import { MisterContasService } from './mister-contas.service';
import { comprasProntasLigada, CONTATO_PELAS_COMPRAS } from '../../common/compras-prontas';
import { contasConferidasLigada, RECUSAS_DA_CONTA } from '../../common/contas-conferidas';
import { NOME_DA_CATEGORIA } from '../contas-a-pagar/contas.regras';
import { GraphImagemService } from '../graph/graph-imagem.service';
import { EstoqueService } from '../estoque/estoque.service';
import { FinanceiroService } from '../financeiro/financeiro.service';
import { sqlUnidade } from '../../common/filtro-unidade';
import { colunasDoApelido, numeroProcurado, procurarPeloNumero } from '../../common/pedido-pelo-numero';
import { acharCampanha, gravarDadoInformado } from './mister-indicadores.leitura';
import { ifoodPeloOrzuniLigado } from '../../common/ifood-pelo-orzuni';
import { precosNa99Ligado } from '../../common/precos-na-99';
import { recusaDaPromocaoNoCardapio, sqlPrecoDoCardapio } from '../../common/preco-do-canal';
import {
  NOMES_DOS_DIAS,
  gravarHorariosDosDias,
  mesmaJanela,
  recusaDoHorario,
  situacaoDoDia,
  textoDaJanela,
  type ColunaDoHorario,
  type JanelaDoDia,
} from '../../common/horarios-da-loja';

/* eslint-disable @typescript-eslint/no-explicit-any */

// AS AÇÕES DO MISTER (versão 6, M6j; `mister-acoes.ts` tem o catálogo e as conferências). A ferramenta `propor_acao` confere
// a ação, a permissão do perfil (a MESMA da rota da tela) e o alvo, e grava a proposta de botão (`mister_proposta`, a mesma
// das F4.x) com QUEM pediu; o "Autorizar" dessa pessoa executa pelo MESMO serviço da tela e o efeito é conferido na hora,
// pelo estado que ficou. Sem migration: o procedimento da proposta é texto, e as ações entram no catálogo do código.

const linhas = (r: any) => (r?.rows ?? r ?? []) as any[];
const semTabela = (e: any) => ['42P01', '42703'].includes(e?.code) || ['42P01', '42703'].includes(e?.cause?.code);
const recusa = (erro: string): ResultadoDaFerramenta => ({ ok: false, dados: { erro } });
type AcaoDePedido = 'aceitar_pedido' | 'pedido_pronto' | 'despachar_pedido';
/** O padrão do `ilike` (o mesmo da busca das regras: o texto sem `%`, `_` e barra). */
const comoTexto = (texto: string) => `%${texto.replace(/[%_\\]/g, '')}%`;
const semAcento = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
/** Da busca, um só: o nome igual (sem acento e maiúscula) vence; senão, o único achado; senão, a pessoa escolhe. */
function escolherUm<T>(achados: any[], dito: string, nome: (a: any) => string, nenhum: string, varios: (nomes: string) => string, montar: (a: any) => T): T | { erro: string } {
  if (!achados.length) return { erro: nenhum };
  const iguais = achados.filter((a) => semAcento(nome(a)) === semAcento(dito));
  if (iguais.length === 1) return montar(iguais[0]);
  if (achados.length === 1) return montar(achados[0]);
  return { erro: varios(achados.map((a) => `"${nome(a)}"`).join(', ')) };
}
// A conferência do perfil (a frase de quem não tem a permissão, a conta do `PermissoesGuard`, o que o presidente pode) mora em
// `mister-acoes-perfil.ts`, pura: a avaliação usa a mesma (versão 10, C6).
const NOME_DA_SITUACAO: Record<string, string> = { novo: 'aguardando aceite', confirmado: 'em preparo', pronto: 'pronto', despachado: 'a caminho', concluido: 'concluído', entregue: 'entregue', cancelado: 'cancelado' };

/** A ação conferida, pronta para virar proposta (`propor_acao`) ou um passo do plano (V7c). */
export interface AcaoPreparada {
  acao: AcaoDoMister;
  def: DefinicaoDaAcao;
  unidadeId: string | null;
  parametros: Record<string, unknown>;
  resumo: string;
  /** O resumo sem o que é de uma pessoa: é o que vai à IA, à memória da conversa e à proposta. A mensagem com os botões mostra o inteiro. */
  paraAIa?: string;
  /** A chave do alvo: a mesma ação no mesmo alvo é a mesma proposta. */
  alvo: string;
}

@Injectable()
export class MisterAcoesService implements OnModuleInit {
  private readonly logger = new Logger('MisterAcoes');

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly ferramentas: MisterFerramentasService,
    private readonly propostas: MisterPropostasService,
    @Optional() private readonly numero?: MisterNumeroService,
    @Optional() private readonly delivery?: DeliveryService,
    @Optional() private readonly pausa?: PausaDoCanalService,
    @Optional() private readonly auditoria?: AuditoriaService,
    // Lote 2: a tarefa e o produto pelos MESMOS serviços das telas (Tarefas; a pausa do produto no cadastro).
    @Optional() private readonly tarefas?: TarefaInstanciaService,
    @Optional() private readonly produtos?: ProdutoService,
    // Lote 3: a definição da tarefa (a primeira etapa do "Nova tarefa" da tela).
    @Optional() private readonly defs?: TarefaDefService,
    // M6l: a imagem pelo DMS Graph (módulo só da nuvem).
    @Optional() private readonly imagens?: GraphImagemService,
    // Lote 7: o movimento pelo MESMO serviço de Estoque › Produtos.
    @Optional() private readonly estoque?: EstoqueService,
    // Lote 10: a baixa pelo MESMO serviço de Financeiro › Contas a pagar.
    @Optional() private readonly financeiro?: FinanceiroService,
    // Versão 9, O3: o fornecedor e o pedido de compra pelos MESMOS serviços das telas.
    @Optional() private readonly fornecedores?: FornecedorService,
    @Optional() private readonly compras?: ComprasService,
    // Versão 9, O5: o serviço dos cupons é achado na hora (o módulo do cardápio não entra neste, para não fechar um ciclo).
    @Optional() private readonly moduleRef?: ModuleRef,
    // Versão 9, O5 segunda parte: trocar a pessoa de um turno e dar folga pelo MESMO serviço da Escala (as regras da CLT dele).
    @Optional() private readonly escala?: EscalaService,
    // Versão 10, C10a: a IA da empresa lê a imagem gerada para conferir os números antes de ela ir à conversa.
    @Optional() private readonly ia?: IaEmpresaService,
    // Versão 10, C6b: o toque do presidente no modelo do pedido (fora das 24 horas) chega pela entrada do WhatsApp.
    @Optional() private readonly entrada?: MisterEntradaService,
    // Versão 10, C10c (mig 509): o ajuste "Imagem na conversa" de cada empresa.
    @Optional() private readonly conversa?: MisterConversaConfigService,
    @Optional() private readonly travas?: MisterTravasService, // o teto contra enxurrada (mig 592)
    // Vencimentos, fase V2: guardar o papel da foto e o "Estou resolvendo" pelo MESMO serviço da tela.
    @Optional() private readonly papeis?: MisterVencimentosService,
    // Notas de compra, fase N3: responder à SEFAZ (só o presidente, com o PIN) pelo MESMO serviço da tela.
    @Optional() private readonly notas?: MisterNotasCompraService,
    // Fiscal do restaurante, fase FR4: corrigir e mandar ao contador pelos MESMOS serviços da tela.
    @Optional() private readonly fiscal?: MisterFiscalService,
    // Contas a pagar conferidas, fase C3: lançar e dar baixa pela porta que confere quem recebe (só com `CONTAS_CONFERIDAS`).
    @Optional() private readonly contas?: MisterContasService,
    // Conciliação, fase CN5: aceitar a diferença e fechar o mês pelos MESMOS serviços da tela.
    @Optional() private readonly recebiveis?: MisterRecebiveisService,
    // Certidões e caixas do governo, fase G3: o "Já olhei", o Diário e o papel que chegou, pelos MESMOS serviços da tela.
    @Optional() private readonly governo?: MisterGovernoService,
    // Dados pessoais e câmeras da loja, fase CD4: o pedido e o caso que a pessoa dita, pelos MESMOS serviços da tela.
    @Optional() private readonly dadosDaLoja?: MisterDadosService,
    // Prazos das pessoas e gorjeta do mês, fase D5: o que se anota, decide e fecha, pelos MESMOS serviços da tela.
    @Optional() private readonly prazos?: MisterPrazosService,
    // Manutenção preventiva, fase M4: o que foi feito, o prazo, o conserto, a queda de luz e o aparelho novo, pelos MESMOS serviços das telas.
    @Optional() private readonly manutencao?: MisterManutencaoService,
    // Segurança dos alimentos, fase S5: a medida, a comida, o prazo, o lote, tirar de venda e o curso, pelos MESMOS serviços da tela.
    @Optional() private readonly cozinha?: MisterCozinhaService,
    // Saúde e segurança do trabalho, fase SS4: a ficha de quem se machucou e a tarefa da máquina, pelos MESMOS serviços das telas.
    @Optional() private readonly saude?: MisterSaudeService,
    // Pacote do contador, fase P5: o envio, a correção, a resposta e a cobrança, pelos MESMOS serviços da tela; e os dias em que alguém ficou fora, pelo do ponto.
    @Optional() private readonly pacote?: MisterPacoteService,
    // Quando o fiscal chega, fase QF4: a visita, o que a loja arruma e a pergunta a quem responde, pelos MESMOS serviços da tela.
    @Optional() private readonly fiscalizacao?: MisterFiscalizacaoService,
    // A loja certa em todos os aplicativos, fase AP5: arrumar, acertar e anotar, pelos MESMOS serviços das telas.
    @Optional() private readonly aplicativos?: MisterAplicativosService,
    // Caixa dos próximos dias, fase CX5: anotar o que foi uma retirada de sócio, pelo MESMO serviço da tela.
    @Optional() private readonly previsaoDoCaixa?: MisterPrevisaoDoCaixaService,
    // As avaliações com resposta e quem teve problema, fase RC5: publicar, mandar e decidir, pelos MESMOS serviços das telas.
    @Optional() private readonly reputacao?: MisterReputacaoService,
    // Regras do salão e treino da equipe (ST5): o que vai na mensagem e o que se grava depois do toque, pelos serviços das telas.
    @Optional() private readonly salao?: MisterSalaoService,
    // Campanhas com teto e vagas em ordem, fase CV5: a campanha escrita, o convite e o texto da vaga, pelos MESMOS serviços das telas.
    @Optional() private readonly campanhasEVagas?: MisterVagasService,
    // As peças da pasta `pecas`: o que vai na mensagem e o que se faz depois do toque, pelos MESMOS serviços das telas.
    @Optional() private readonly pecas?: MisterPecasService,
  ) {}

  onModuleInit(): void {
    this.ferramentas.registrarAcoes((e, en, loja) => this.propor(e, en, loja));
    this.propostas.registrarAcao((p) => this.executar(p));
    // Versão 10, C6b: o toque do gerente em "Pedir ao presidente" e o toque do presidente no modelo do pedido.
    this.propostas.registrarPedido((p) => this.encaminharPedido(p));
    this.entrada?.registrarToque('pedido', (id, quem) => this.mostrarPedidoPeloToque(id, quem));
  }

  // ───────────────────────────── propor ─────────────────────────────

  /** A ferramenta `propor_acao`. Nunca lança: o erro vira a frase que volta à IA. */
  async propor(e: EscopoDoMister, en: Record<string, unknown>, loja: { atual: string | null; nome: string }): Promise<ResultadoDaFerramenta> {
    try {
      const pronta = await this.preparar(e, en, loja);
      if ('erro' in pronta) {
        // Notas de compra (N3): o gerente não responde à SEFAZ — o Mister diz que é do presidente e oferece avisá-lo de que a nota
        // está pronta ("Pode avisar" / "Deixa"). Não passa pelo pedido ao presidente (C6b): a resposta continua sendo dele, com o PIN.
        if (pronta.motivo?.motivo === 'perfil' && e.nivel === 'gerente' && ehAcaoDaNota(en.acao) && this.notas) {
          const oferta = await this.notas.ofertaAoGerente(e, en, loja).catch((err: any) => {
            this.logger.warn(`o aviso ao presidente da nota não foi oferecido — ${String(err?.message ?? err).slice(0, 200)}`);
            return null;
          });
          return { ...(pronta.motivo ? comMotivo(pronta.erro, pronta.motivo) : recusa(pronta.erro)), ...(oferta ? { mensagens: [oferta] } : {}) };
        }
        // Fiscal do restaurante (FR4): o gerente pediu a correção. Quem corrige é o presidente, e a oferta é a da tela ("Pedir ao
        // presidente", com o produto e o que falta), não o pedido da ação inteira (C6b).
        if (pronta.motivo?.motivo === 'perfil' && e.nivel === 'gerente' && ehAcaoFiscal(en.acao)) {
          const oferta = await this.fiscal?.ofertaAoGerente(e, en, loja).catch((err: any) => {
            this.logger.warn(`o pedido de correção fiscal não foi oferecido — ${String(err?.message ?? err).slice(0, 200)}`);
            return null;
          });
          return { ...comMotivo(pronta.erro, pronta.motivo), ...(oferta ? { mensagens: [oferta] } : {}) };
        }
        // Conciliação (CN-13): os repasses e o banco são do presidente. O gerente recebe o motivo sem número nenhum e a oferta de avisar
        // que ele perguntou; o pedido da ação (C6b) levaria o recebível, que ele não vê.
        if (e.nivel === 'gerente' && ehAcaoDaConciliacao(en.acao) && this.recebiveis) return await this.recebiveis.aoGerente(e);
        // Certidões e caixas do governo (CG-12): o motivo, o que ela tem liberado e a oferta de avisar. O pedido da ação (C6b) não vai.
        if (e.nivel === 'gerente' && ehAcaoDoGoverno(en.acao) && this.governo) return await this.governo.aoGerente(e, en);
        // Prazos das pessoas (D5): o motivo basta. O pedido da ação (C6b) levaria ao presidente uma decisão sobre alguém escrita por outra pessoa. As da saúde,
        // igual: ele levaria o que aconteceu com quem se machucou. As do fiscal também: o papel é do presidente, e o gerente não pede nada sobre ele (QF-11).
        if (ehAcaoDosPrazos(en.acao) || ehAcaoDaSaude(en.acao) || ehAcaoDaFiscalizacao(en.acao)) return pronta.motivo ? comMotivo(pronta.erro, pronta.motivo) : recusa(pronta.erro);
        // Pacote do contador (P5): o motivo basta, e o que é só da tela vai com o link dela. O pedido da ação (C6b) não vai: o envio é decisão do presidente.
        if (ehAcaoDoPacote(en.acao)) return recusaDoPacote(pronta);
        // A retirada de um sócio (CX5): o motivo basta. O pedido da ação (C6b) levaria ao gerente o valor e o nome que o extrato mostra só ao presidente.
        if (ehAcaoDaRetirada(en.acao)) return pronta.motivo ? comMotivo(pronta.erro, pronta.motivo) : recusa(pronta.erro);
        // Campanhas e vagas (CV5): o motivo basta. O pedido da ação (C6b) levaria a outra pessoa os nomes de quem mandou a ficha.
        if (ehDeCampanhaOuVaga(en.acao)) return pronta.motivo ? comMotivo(pronta.erro, pronta.motivo) : recusa(pronta.erro);
        // O salão e os treinos (ST5): são da loja e do turno de quem está lá. O pedido ao presidente (C6b) não vai.
        if (ehAcaoDoSalao(en.acao)) return pronta.motivo ? comMotivo(pronta.erro, pronta.motivo) : recusa(pronta.erro);
        // As peças da pasta `pecas`: o motivo da área, com o link da tela. O pedido ao presidente, quando existe, é uma ação própria dela.
        if (ehAcaoDaPeca(en.acao)) return recusaDaPeca(pronta);
        // As lojas nos aplicativos (AP5): igual. O pedido da ação (C6b) levaria ao gerente o preço que ele não vê: ele pede pela tela.
        if (ehAcaoDosAplicativos(en.acao)) return recusaDosAplicativos(pronta);
        // As avaliações e a desculpa (RC5): igual. A desculpa que é do presidente, o gerente pede pela tela, onde o presidente vê o caso inteiro.
        if (ehAcaoDaReputacao(en.acao)) return recusaDaReputacao(pronta);
        // Versão 10, C6b: o gerente pediu o que o perfil dele não faz — se a MESMA ação passa como o presidente, o pedido a ele
        // vai junto da recusa ("Pedir ao presidente" e "Agora não", depois da resposta). Nasce desligado. A medida da cozinha e o que foi
        // feito com a comida ficam de fora: só quem mediu conta.
        const soDeQuemMediu = (SO_DE_QUEM_MEDIU as readonly unknown[]).includes(en.acao);
        if (pronta.motivo?.motivo === 'perfil' && e.nivel === 'gerente' && !soDeQuemMediu && pedirAoPresidenteLigado()) {
          const oferta = await this.ofertaDoPedido(e, en, loja).catch((err: any) => {
            this.logger.warn(`o pedido ao presidente não foi oferecido — ${String(err?.message ?? err).slice(0, 200)}`);
            return null;
          });
          if (oferta) return { ...comMotivo(pronta.erro, { ...pronta.motivo, caminhos: [TEXTOS_DO_PEDIDO.caminho(oferta.presidente), ...pronta.motivo.caminhos] }), mensagens: [oferta.mensagem] };
        }
        return pronta.motivo ? comMotivo(pronta.erro, pronta.motivo) : recusa(pronta.erro);
      }
      // Manutenção preventiva (M4): o gerente pode mudar o prazo, mas quer que o presidente decida. O pedido é o da C6b, e sem ele a pessoa sabe o caminho.
      if (e.nivel === 'gerente' && querQueOPresidenteDecida(pronta.acao, en)) return await this.levarAoPresidente(e, en, loja);
      const { acao, def, unidadeId, parametros: conferidos, resumo, alvo } = pronta;
      const paraAIa = pronta.paraAIa ?? resumo;
      // Versão 10, C7: o pedido nas palavras da pessoa e o "Vou fazer" ficam na proposta — é o que vira exemplo, se ela der certo.
      // As do governo e as da cozinha não viram exemplo, e a fala pode trazer o que a mensagem de um órgão diz, ou a saúde de alguém: não fica guardada.
      // As dos dados da loja, igual: ela traz o nome de quem pediu. As dos prazos da equipe também não: a fala pode contar da saúde de alguém, e o resumo
      // do recado é o recado inteiro. As da manutenção são de um aparelho e de um dia só. As do fiscal podem trazer o nome dele, ou o que alguém acha dele.
      // As do pacote, igual: a fala traz o que se responde ao escritório, ou por que alguém ficou fora. E a da retirada, que traz quanto cada sócio tirou.
      // As do salão e a da aula: a fala traz o nome de um colega, ou do vizinho que reclamou.
      // As dos aplicativos são de uma loja fechada, de um preço ou de um pedido só, e a fala pode trazer o nome do cliente que cancelou.
      // As das vagas levam o nome de quem mandou a ficha, e a de uma campanha é de um texto só.
      const dePessoa = ehAcaoDosPrazos(acao) || ehAcaoDaSaude(acao) || ehAcaoDoPacote(acao) || ehAcaoDaFiscalizacao(acao) || ehAcaoDaRetirada(acao) || ehDeCampanhaOuVaga(acao) || ehAcaoDoSalao(acao) || ehAcaoDaPeca(acao);
      // Nem a fala que conta que alguém se machucou, ou que fala do fiscal, seja qual for a ação que ela pediu.
      const dita = origemDe(en.__origem).falas[0];
      const fala = ehAcaoDoGoverno(acao) || ehAcaoDaCozinha(acao) || ehAcaoDosDados(acao) || dePessoa || ehAcaoDaManutencao(acao) || ehAcaoDosAplicativos(acao) || ehAcaoDaReputacao(acao) || contaAcidente(dita) || contaDoFiscal(dita) ? undefined : dita;
      const parametros = { ...conferidos, ...(fala ? { pedidoDaPessoa: textoAprendido(fala, PEDIDO_MAX) } : {}), ...(dePessoa ? {} : { resumoDaAcao: textoAprendido(paraAIa, FEITO_MAX) }) };
      const p = await this.gravar(e, acao, unidadeId, parametros, alvo);
      if (!p) return recusa('Essa mesma ação já foi autorizada e está em andamento; o resultado chega na conversa.');
      if (acao === 'pagar_conta' && contasConferidasLigada()) await this.contas?.umaBaixaSo(e, String(conferidos.tituloId), p.id);
      if (def.nivel === 'pin') {
        // A de PIN sai com o link "Abrir no Regem", depois da resposta (o agente chama `enviarLinkDaProposta`), nunca com botões.
        const proposta: PropostaPendente = { id: p.id, procedimento: acao, nivel: 'pin', pergunta: TEXTOS_DAS_ACOES.linkDaAcao(resumo, horaNoFuso(new Date(p.venceEm))), botoes: [] };
        return { ok: true, dados: { oQueVouFazer: resumo, siga: sigaDaAcao(acao) }, proposta };
      }
      return {
        ok: true,
        dados: {
          oQueVouFazer: paraAIa,
          siga: sigaDaAcao(acao),
        },
        mensagens: [this.mensagemDaProposta(acao, p.id, resumo, def.prazoMin, paraAIa, parametros)],
      };
    } catch (err: any) {
      if (semTabela(err)) return recusa('As ações do Mister ainda não estão disponíveis neste servidor.');
      // O erro do banco pode trazer o que ia ser gravado: nas dos dados da loja, o nome e o telefone de alguém; nas da saúde, quem se machucou; nas do fiscal, o nome dele; na da retirada, o do sócio.
      if (ehAcaoDosDados(en.acao) || ehAcaoDaSaude(en.acao) || ehAcaoDaFiscalizacao(en.acao) || ehAcaoDaManutencao(en.acao) || ehAcaoDoPacote(en.acao) || ehAcaoDaRetirada(en.acao) || ehDeCampanhaOuVaga(en.acao) || ehAcaoDoSalao(en.acao) || ehAcaoDosAplicativos(en.acao) || ehAcaoDaReputacao(en.acao) || ehAcaoDaPeca(en.acao)) this.logger.error(`a ação não foi proposta (${codigoDoErro(err)})`, pilhaSemOsDados(err));
      else this.logger.error(`a ação não foi proposta: ${String(err?.message ?? err).slice(0, 300)}`, err?.stack);
      return recusa('Não consegui preparar a ação agora.');
    }
  }

  /**
   * Toda a conferência da ação, sem gravar nada: o formato, a permissão do perfil, o alvo e o "o que vou fazer". É a porta
   * única: `propor_acao` passa por aqui e cada passo do plano (V7c) também, ao propor e de novo na hora de fazer. Pode lançar.
   * `falasConferidas`: o pedido que o gerente já fez chega ao presidente sem a conversa dele, e as falas foram conferidas quando ele pediu.
   */
  async preparar(e: EscopoDoMister, en: Record<string, unknown>, loja: { atual: string | null; nome: string }, falasConferidas = false): Promise<AcaoPreparada | { erro: string; motivo?: MotivoDaFerramenta; rota?: string }> {
    const recusa = (erro: string) => ({ erro });
    {
      if (e.nivel !== 'presidente' && e.nivel !== 'gerente') return { erro: TEXTOS_DAS_ACOES.soGestor, motivo: motivoDoPerfil('o presidente ou o gerente') };
      const c = conferirAcao(en.acao, en);
      if ('erro' in c) return recusa(c.erro);
      const def = ACOES[c.parametros.acao];
      // V7f: o dado da empresa inteira é do presidente da empresa inteira, com o PIN da sessão em dia; a permissão da rota; o
      // dinheiro com o PIN em dia; Banco e repasses só do presidente (V8-2). Versão 10, C6: com o motivo e os caminhos.
      const pelo = recusaPeloPerfil(e, c.parametros.acao);
      if (pelo) return pelo;
      if (c.parametros.acao === 'criar_imagem' && !imagemLigada()) return recusa(TEXTOS_DAS_ACOES.imagemDesligada);
      // Versão 10, C10c: com a instalação ligada, a imagem é da empresa que ligou "Imagem na conversa" (nasce desligado).
      if (c.parametros.acao === 'criar_imagem' && !(await this.imagemNaEmpresa(e.tenantId))) return recusa(TEXTOS_DAS_ACOES.imagemDesligadaNaEmpresa);
      // A de PIN vai pelo link, que também sai pela conexão por QR Code (escrito na mensagem).
      if (def.nivel === 'botao' && this.numero && (await this.numero.ler()).provedor === 'evolution')
        return {
          erro: ehAcaoDaCozinha(def.id) ? TEXTOS_DA_COZINHA_NO_MISTER.semBotao(def.id) : ehAcaoDoGoverno(def.id) ? TEXTOS_DO_GOVERNO_NO_MISTER.semBotao : ehAcaoDosDados(def.id) ? TEXTOS_DOS_DADOS_NO_MISTER.semBotao : ehAcaoDosPrazos(def.id) ? TEXTOS_DOS_PRAZOS_NO_MISTER.semBotao : ehAcaoDaManutencao(def.id) ? TEXTOS_DA_MANUTENCAO_NO_MISTER.semBotao : ehAcaoDaSaude(def.id) ? TEXTOS_DA_SAUDE_NO_MISTER.semBotao : ehAcaoDaFiscalizacao(def.id) ? TEXTOS_DA_FISCALIZACAO_NO_MISTER.semBotao : ehAcaoDoPacote(def.id) ? TEXTOS_DO_PACOTE_NO_MISTER.semBotao(def.id) : ehAcaoDaRetirada(def.id) ? TEXTOS_DA_RETIRADA.semBotao : ehDeCampanhaOuVaga(def.id) ? TEXTOS_DE_CAMPANHA_E_VAGA.semBotao(def.id) : ehAcaoDoSalao(def.id) ? TEXTOS_DO_SALAO_NO_MISTER.semBotao : ehAcaoDaPeca(def.id) ? TEXTOS_DAS_PECAS.semBotao(def.id) : ehAcaoDosAplicativos(def.id) ? TEXTOS_DOS_APLICATIVOS_NO_MISTER.semBotao(def.id) : ehAcaoDaReputacao(def.id) ? TEXTOS_DA_REPUTACAO_NO_MISTER.semBotao(def.id) : ehAcaoFiscal(def.id) ? TEXTOS_DO_FISCAL_NO_MISTER.semBotao : ehDadoInformado(def.id) ? TEXTOS_DAS_ACOES.dadoSemBotao : TEXTOS_DAS_ACOES.semBotao,
          motivo: MOTIVO_DO_QR,
        };
      if (ehAcaoDosPrazos(c.parametros.acao)) {
        // Prazos das pessoas e gorjeta do mês (D5): a pessoa, o prazo e as datas como a tela os mostra AGORA. A loja é a da pessoa, e a
        // proposta guarda só o que a mensagem mostra, nunca o que a IA mandou. Quem grava é o serviço da tela.
        if (!this.prazos) return recusa(TEXTOS_DOS_PRAZOS_NO_MISTER.indisponivel);
        const r = await this.prazos.preparar(e, c.parametros as ParametrosDosPrazos, loja);
        if ('erro' in r) return r;
        return {
          acao: c.parametros.acao, def, unidadeId: r.unidadeId, parametros: { ...r.parametros, colaboradorId: e.colaboradorId, nivel: e.nivel }, resumo: r.resumo,
          alvo: `${r.alvo}:${r.unidadeId ?? 'empresa'}`,
        };
      }
      if (ehAcaoDaRetirada(c.parametros.acao)) {
        // Caixa dos próximos dias (CX5): a retirada como o extrato a mostra AGORA, com o que a pessoa disse que ela foi. É da empresa inteira.
        if (!this.previsaoDoCaixa) return recusa(TEXTOS_DA_RETIRADA.indisponivel);
        const r = await this.previsaoDoCaixa.preparar(e, en, origemDe(en.__origem).falas);
        if ('erro' in r) return r;
        return { acao: c.parametros.acao, def, unidadeId: null, parametros: { ...r.parametros, colaboradorId: e.colaboradorId, nivel: e.nivel }, resumo: r.resumo, alvo: r.alvo };
      }
      if (ehDeCampanhaOuVaga(c.parametros.acao)) {
        // Campanhas e vagas (CV5): o texto, as pessoas e os horários como a tela os mostra AGORA, e a lei antes de tudo. A loja é a da vaga ou a da campanha.
        const { acao } = c.parametros;
        if (!this.campanhasEVagas) return recusa(TEXTOS_DE_CAMPANHA_E_VAGA.indisponivel(acao));
        const r = await this.campanhasEVagas.preparar(e, acao, en, loja);
        if ('erro' in r) return r;
        return { acao, def, unidadeId: r.unidadeId, parametros: { ...r.parametros, colaboradorId: e.colaboradorId, nivel: e.nivel }, resumo: r.resumo, alvo: r.alvo };
      }
      if (ehAcaoDoSalao(c.parametros.acao)) {
        // Regras do salão e treino da equipe (ST5): a noite, o som, a cobrança ou a aula como a tela os mostra AGORA. A loja é a da conversa, conferida lá.
        if (!this.salao) return recusa(ehDosTreinos(c.parametros.acao) ? TEXTOS_DO_SALAO_NO_MISTER.treinosIndisponivel : TEXTOS_DO_SALAO_NO_MISTER.salaoIndisponivel);
        const r = await this.salao.preparar(e, c.parametros.acao, en, loja);
        if ('erro' in r) return r;
        return { acao: c.parametros.acao, def, unidadeId: r.unidadeId, parametros: { ...r.parametros, colaboradorId: e.colaboradorId, nivel: e.nivel }, resumo: r.resumo, alvo: `${r.alvo}:${r.unidadeId}` };
      }
      if (ehAcaoDaPeca(c.parametros.acao)) {
        // As peças da pasta `pecas`: o que foi ditado, conferido pela área com a situação de AGORA. A proposta guarda só o que a mensagem mostra.
        const { acao } = c.parametros;
        if (!this.pecas) return recusa('Isto ainda não está disponível neste servidor.');
        const r = await this.pecas.preparar(e, acao, en, loja);
        if ('erro' in r) return r;
        return { acao, def, unidadeId: r.unidadeId, parametros: { ...r.parametros, colaboradorId: e.colaboradorId, nivel: e.nivel }, resumo: r.resumo, alvo: r.alvo };
      }
      if (ehAcaoDaSaude(c.parametros.acao)) {
        // Saúde e segurança (SS4): a pessoa, a ficha ou a tarefa como a tela as mostra AGORA. O que ela contou fica na proposta só até o toque, e à IA volta o
        // que se vai fazer sem o nome de ninguém.
        if (!this.saude) return recusa(TEXTOS_DA_SAUDE_NO_MISTER.indisponivel);
        const r = await this.saude.preparar(e, c.parametros.acao, en, loja, origemDe(en.__origem).falas);
        if ('erro' in r) return r;
        return {
          acao: c.parametros.acao, def, unidadeId: r.unidadeId, parametros: { ...r.parametros, colaboradorId: e.colaboradorId, nivel: e.nivel }, resumo: r.resumo, paraAIa: r.paraAIa,
          alvo: `${r.alvo}:${r.unidadeId}`,
        };
      }
      if (ehAcaoDaFiscalizacao(c.parametros.acao)) {
        // Quando o fiscal chega (QF4): a visita, o papel ou a lista da loja como a tela os mostra AGORA. O nome do fiscal e o que ele perguntou ficam na proposta
        // só até o toque, e à IA volta o que se vai fazer sem isso.
        if (!this.fiscalizacao) return recusa(TEXTOS_DA_FISCALIZACAO_NO_MISTER.indisponivel);
        const r = await this.fiscalizacao.preparar(e, c.parametros.acao, en, loja, origemDe(en.__origem).falas);
        if ('erro' in r) return r;
        return {
          acao: c.parametros.acao, def, unidadeId: r.unidadeId, parametros: { ...r.parametros, colaboradorId: e.colaboradorId, nivel: e.nivel }, resumo: r.resumo, paraAIa: r.paraAIa,
          alvo: `${r.alvo}:${r.unidadeId}`,
        };
      }
      if (ehAcaoDoPacote(c.parametros.acao)) {
        // Pacote do contador (P5): o mês, quem recebe e o que mudou como a tela os mostra AGORA; o afastamento, pela prévia do ponto. A proposta guarda só o que a
        // mensagem mostra, com a versão que ela viu.
        if (!this.pacote) return recusa(TEXTOS_DO_PACOTE_NO_MISTER.indisponivel);
        const r = await this.pacote.preparar(e, c.parametros as ParametrosDoPacote, loja);
        if ('erro' in r) return r;
        return {
          acao: c.parametros.acao, def, unidadeId: r.unidadeId, parametros: { ...r.parametros, colaboradorId: e.colaboradorId, nivel: e.nivel }, resumo: r.resumo,
          alvo: `${r.alvo}:${r.unidadeId ?? 'empresa'}`,
        };
      }
      if (ehAcaoDaReputacao(c.parametros.acao)) {
        // As avaliações e quem teve problema (RC5): o texto, a pessoa e o brinde como a tela os mostra AGORA. A proposta guarda o que a mensagem mostra, inteiro.
        if (!this.reputacao) return recusa(TEXTOS_DA_REPUTACAO_NO_MISTER.indisponivel);
        const r = await this.reputacao.preparar(e, c.parametros as ParametrosDaReputacao, loja);
        if ('erro' in r) return r;
        return {
          acao: c.parametros.acao, def, unidadeId: r.unidadeId, parametros: { ...r.parametros, colaboradorId: e.colaboradorId, nivel: e.nivel }, resumo: r.resumo,
          alvo: `${r.alvo}:${r.unidadeId ?? 'empresa'}`,
        };
      }
      if (ehAcaoDosAplicativos(c.parametros.acao)) {
        // As lojas nos aplicativos (AP5): o que está diferente e o pedido cancelado como a tela os mostra AGORA. A proposta guarda só o que a mensagem mostra.
        if (!this.aplicativos) return recusa(TEXTOS_DOS_APLICATIVOS_NO_MISTER.indisponivel);
        const r = await this.aplicativos.preparar(e, c.parametros as ParametrosDosAplicativos, loja);
        if ('erro' in r) return r;
        return {
          acao: c.parametros.acao, def, unidadeId: r.unidadeId, parametros: { ...r.parametros, colaboradorId: e.colaboradorId, nivel: e.nivel }, resumo: r.resumo,
          alvo: `${r.alvo}:${r.unidadeId ?? 'empresa'}`,
        };
      }
      // A loja: a da conversa (o gerente, a dele); a empresa de uma loja só, ela.
      const lojas = loja.atual ? [loja.atual] : e.lojas.map((l) => l.id);
      if (!lojas.length && !e.lojaUnica) return recusa(TEXTOS_DAS_ACOES.semPermissao);
      let unidadeId: string | null = loja.atual ?? (e.lojaUnica ? (e.lojas[0]?.id ?? null) : null);
      let resumo = c.resumo;
      const parametros: Record<string, unknown> = { ...c.parametros, colaboradorId: e.colaboradorId, nivel: e.nivel };
      let alvo: string = c.parametros.acao;
      let paraAIa: string | undefined;
      if (c.parametros.acao === 'aceitar_pedido' || c.parametros.acao === 'pedido_pronto' || c.parametros.acao === 'despachar_pedido') {
        const achado = await this.acharPedido(e.tenantId, c.parametros.numero, e.lojaUnica && !loja.atual ? null : lojas);
        if ('erro' in achado) return recusa(achado.erro);
        const fora = pedidoServe(c.parametros.acao, achado);
        if (fora) return recusa(fora);
        unidadeId = achado.unidadeId;
        parametros.pedidoId = achado.id;
        parametros.pedido = achado.nome;
        resumo = resumoDoPedido(c.parametros.acao, achado.nome);
        alvo = achado.id;
      } else if (c.parametros.acao === 'concluir_tarefa') {
        // Lote 2: a tarefa de HOJE (o dia da loja) pelo título, nas lojas da pessoa; a regra de foto da tela, já na pergunta.
        const t = await this.acharTarefa(e.tenantId, c.parametros.tarefa, e.lojaUnica && !loja.atual ? null : lojas);
        if ('erro' in t) return recusa(t.erro);
        if (t.estado === c.parametros.estado) return recusa(TEXTOS_DAS_ACOES.tarefaJaMarcada(nomeDoEstadoDaTarefa(t.estado)));
        if (this.tarefas && c.parametros.estado !== 'nao_feita') {
          const pol = await this.tarefas.politicaFoto(e.tenantId);
          if ((c.parametros.estado === 'feita' && pol.conclusao) || (c.parametros.estado === 'parcial' && pol.parcial)) return recusa(TEXTOS_DAS_ACOES.tarefaPedeFoto);
        }
        unidadeId = t.unidadeId;
        parametros.instanciaId = t.id;
        parametros.titulo = t.titulo;
        resumo = `Marcar a tarefa "${t.titulo}" como ${nomeDoEstadoDaTarefa(c.parametros.estado)}${c.parametros.justificativa ? ` (motivo: ${c.parametros.justificativa})` : ''}.`;
        alvo = t.id;
      } else if (c.parametros.acao === 'criar_tarefa') {
        // Lote 3: a loja da tarefa (a da conversa; a da empresa de uma loja só), a função pelo nome (a tela exige) e o
        // responsável, se dito, entre os ativos da loja.
        const u = loja.atual ?? (e.lojaUnica ? (e.lojas[0]?.id ?? null) : null);
        if (!u) return recusa(TEXTOS_DAS_ACOES.lojaDaTarefa);
        const f = await this.acharFuncao(e.tenantId, c.parametros.funcao);
        if ('erro' in f) return recusa(f.erro);
        let resp: { id: string; nome: string } | null = null;
        if (c.parametros.responsavel) {
          const r = await this.acharColaborador(e.tenantId, c.parametros.responsavel, u);
          if ('erro' in r) return recusa(r.erro);
          resp = r;
        }
        // A da máquina não cai para quem não tem o treino: a mesma régua de quem a cria pela tela, já na pergunta.
        const treino = await treinoDaTarefa(this.db, e.tenantId, { lojaId: u, titulo: c.parametros.titulo, dia: hojeISO(), horario: c.parametros.horario, donoId: resp?.id ?? null });
        if (treino && resp) return recusa(TEXTOS_DAS_ACOES.tarefaSemTreino(treino.porque));
        unidadeId = u;
        parametros.funcaoId = f.id;
        parametros.funcaoNome = f.nome;
        // `colaboradorId` é QUEM PEDIU (a régua do "Autorizar"): o responsável vai em outro campo.
        parametros.responsavelId = resp?.id ?? null;
        parametros.responsavelNome = resp?.nome ?? null;
        resumo = `Criar para hoje a tarefa "${c.parametros.titulo}"${c.parametros.horario ? ` às ${c.parametros.horario}` : ''}, da função ${f.nome}${resp ? `, para ${resp.nome}` : ', em aberto (sem responsável)'}.${treino ? ` ${treino.porque}` : ''}`;
        alvo = `${c.parametros.titulo}:${f.id}`;
      } else if (c.parametros.acao === 'pausar_produto' || c.parametros.acao === 'reativar_produto') {
        // Lote 2: o produto do cardápio pelo nome; sem canal dito, os canais em que ele está ("Pausar em todos" da tela).
        const pr = await this.acharProduto(e.tenantId, c.parametros.produto, e.lojaUnica && !loja.atual ? null : lojas);
        if ('erro' in pr) return recusa(pr.erro);
        // Tirado de venda na loja da conversa: só o PIN o devolve, e nunca por aqui (a mesma régua da tela).
        const preso = c.parametros.acao === 'reativar_produto' ? (await ondeEstaTravado(this.db, e.tenantId, [pr.id])).get(pr.id) : undefined;
        if (preso && travaValeAqui(preso, loja.atual)) return recusa(fraseForaDeVenda([{ nome: pr.nome }], emQueLojas(preso)));
        const canais = c.parametros.canais ?? canaisDoProduto(pr);
        parametros.produtoId = pr.id;
        parametros.nome = pr.nome;
        parametros.canais = canais;
        resumo = `${c.parametros.acao === 'pausar_produto' ? 'Pausar' : 'Reativar'} "${pr.nome}" ${ondeOProduto(canais)}.`;
        alvo = pr.id;
      } else if ((c.parametros.acao === 'pausar_canal' || c.parametros.acao === 'reabrir_canal') && c.parametros.canais.includes('cardapio') && this.pausa) {
        // O cardápio digital é de cada loja: quem diz qual é o serviço da tela (o cadastro do cardápio), já na pergunta.
        try {
          const l = await this.pausa.lojaDoCardapio(e.tenantId, unidadeId);
          if (!l.tem) return recusa('Esta loja não tem cardápio digital para pausar.');
        } catch {
          return recusa('A empresa tem mais de um cardápio digital: diga de qual loja é a pausa.');
        }
      }
      if (c.parametros.acao === 'movimentar_estoque') {
        // Lote 7: o produto pelo nome, a unidade que a pessoa disse e a loja do lançamento (cada loja tem o próprio estoque).
        const it = await this.acharItem(e.tenantId, c.parametros.item, e.lojaUnica && !loja.atual ? null : lojas);
        if ('erro' in it) return recusa(it.erro);
        if (typeof en.medidaDita === 'string' && en.medidaDita.trim() && !mesmaUnidade(en.medidaDita, it.unidade))
          return recusa(TEXTOS_DAS_ACOES.estoqueOutraUnidade(it.nome, it.unidade));
        const daLoja = loja.atual ?? it.unidadeId ?? (e.lojaUnica ? (e.lojas[0]?.id ?? null) : null);
        if (!daLoja && !e.lojaUnica) return recusa(TEXTOS_DAS_ACOES.estoquePedeLoja);
        const saldo = await this.saldoDoItem(e.tenantId, it.id, daLoja);
        unidadeId = daLoja;
        parametros.itemId = it.id;
        parametros.nomeDoItem = it.nome;
        parametros.unidadeDeMedida = it.unidade;
        resumo = resumoDoMovimento(c.parametros, { nome: it.nome, unidade: it.unidade, saldo, loja: e.lojaUnica ? null : (e.lojas.find((l) => l.id === daLoja)?.nome ?? null) });
        alvo = `${it.id}:${c.parametros.tipo}:${c.parametros.quantidade ?? c.parametros.saldoContado}`;
      }
      if (c.parametros.acao === 'mudar_preco') {
        // Lote 8: uma proposta por produto. Pedir outro preço troca a anterior, e o link dela para de valer — por isso o preço
        // diferente em cada canal vem numa proposta só, um par por canal (2ª revisão de 22/12/2026, achado 4).
        const m = await this.prepararPreco(e, c.parametros, e.lojaUnica && !loja.atual ? null : lojas);
        if ('erro' in m) return recusa(m.erro);
        unidadeId = m.unidadeId ?? unidadeId;
        parametros.produtoId = m.id;
        // Os canais já resolvidos pelo cadastro (o "no Regem" sem dizer qual vira o balcão — mig 609), cada um com o preço novo
        // dele: o que o PIN autoriza é a `mudanca` inteira, par a par.
        parametros.canais = m.mudanca.canais.map((x) => x.canal);
        parametros.precoNovo = m.mudanca.para;
        if (c.parametros.precos?.length) parametros.precos = m.mudanca.canais.map((x) => ({ canal: x.canal, precoNovo: x.para ?? m.mudanca.para }));
        parametros.mudanca = m.mudanca;
        resumo = resumoDoPreco(m.mudanca);
        alvo = m.id;
      }
      if (c.parametros.acao === 'mudar_horario') {
        // Lote 9: uma proposta por cardápio e horário. Pedir outro troca a anterior, e o link dela para de valer.
        const h = await this.prepararHorario(e, c.parametros, unidadeId);
        if ('erro' in h) return recusa(h.erro);
        unidadeId = h.unidadeDoCardapio ?? unidadeId;
        parametros.unidadeDoCardapio = h.unidadeDoCardapio;
        parametros.coluna = h.coluna;
        parametros.mudancaDeHorario = h.mudanca;
        resumo = resumoDoHorario(h.mudanca);
        alvo = `${h.unidadeDoCardapio ?? 'empresa'}:${h.coluna}`;
      }
      if (c.parametros.acao === 'pagar_conta') {
        // Lote 10: uma proposta por conta. Pedir de novo troca a anterior, e o link dela para de valer.
        const b = await this.prepararBaixa(e, c.parametros, loja.atual ?? e.presa ?? null);
        if ('erro' in b) return recusa(b.erro);
        unidadeId = b.unidadeId ?? unidadeId;
        parametros.tituloId = b.id;
        parametros.baixa = b.baixa;
        resumo = resumoDaBaixa(b.baixa);
        alvo = b.id;
      }
      if (ehDaLoja(c.parametros.acao)) {
        // Versão 9, O5: o cupom pelo código e o fornecedor da conta pelo nome, conferidos antes da pergunta.
        const r = await this.prepararDaLoja(e, c.parametros as ParametrosDaLoja, e.lojaUnica && !loja.atual ? null : lojas, loja.atual);
        if ('erro' in r) return recusa(r.erro);
        Object.assign(parametros, r.parametros);
        if (r.resumo) resumo = r.resumo;
        alvo = r.alvo;
        if (r.unidadeId !== undefined) unidadeId = r.unidadeId;
      }
      if (c.parametros.acao === 'classificar_banco') {
        // Versão 9, O5: o lançamento pelo dia e pelo valor (e um pedaço da descrição quando há dois), nas lojas da conversa.
        const x = c.parametros as ParametrosDaClassificacao;
        const doBanco = e.lojaUnica && !loja.atual ? null : lojas;
        const achados = linhas(
          await this.db.execute(sql`
            select l.id::text as id, l.unidade_id::text as "unidadeId", l.data::text as data, l.descricao, l.valor_centavos::bigint as valor
              from banco_lancamento l
             where l.tenant_id = ${e.tenantId}::uuid and l.data = ${x.dia}::date and abs(l.valor_centavos) = ${x.valorCentavos} and l.retificado_em is null
               ${x.trecho ? sql`and l.descricao ilike ${comoTexto(x.trecho.toUpperCase())}` : sql``}
               ${doBanco ? sql`and l.unidade_id in (${sql.join(doBanco.map((u) => sql`${u}::uuid`), sql`, `)})` : sql``}
             order by l.descricao
             limit 6`).catch((err: any) => {
            // Sem a tabela do extrato (a mig 499 ainda não entrou): nada a classificar, como sem lançamento.
            if (semTabela(err)) return [];
            throw err;
          }),
        );
        const reaisDe = (c: number) => `R$ ${(c / 100).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
        const diaBr = `${x.dia.slice(8, 10)}/${x.dia.slice(5, 7)}`;
        if (!achados.length) return recusa(TEXTOS_DAS_ACOES.lancamentoNaoAchado(reaisDe(x.valorCentavos), diaBr));
        if (achados.length > 1) return recusa(TEXTOS_DAS_ACOES.lancamentosDemais(achados.map((l) => `"${l.descricao}"`).join(', ')));
        const l = achados[0];
        Object.assign(parametros, { lancamentoId: l.id, data: l.data, descricao: String(l.descricao), valorCentavos: Number(l.valor) });
        resumo = resumoDaClassificacao({ data: l.data, descricao: String(l.descricao), valorCentavos: Number(l.valor) }, x.tipo, x.lembrar);
        alvo = `banco:${l.id}`;
        unidadeId = l.unidadeId;
      }
      if (c.parametros.acao === 'fechar_caixa' || c.parametros.acao === 'sangria') {
        // Etapa 1 (24/11): o caixa aberto das lojas da conversa (o do delivery é da empresa), de quem abriu, e as pendências do turno.
        const r = await this.prepararCaixa(e, c.parametros as ParametrosDoCaixa, e.lojaUnica && !loja.atual ? null : lojas);
        if ('erro' in r) return recusa(r.erro);
        Object.assign(parametros, r.parametros);
        resumo = r.resumo;
        alvo = r.alvo;
        unidadeId = r.unidadeId;
      }
      if (c.parametros.acao === 'pagar_entregador') {
        // Etapa 2 (24/11): o acerto do entregador pelo MESMO cálculo da tela (o período de cada um e as entregas sem acerto).
        const servico = await this.servicoDoEntregador();
        if (!servico) return recusa(TEXTOS_DAS_ACOES.entregadorIndisponivel);
        const achado = acharEntregador((await servico.fechamentoEntregadores(e.tenantId)) as LinhaDoAcerto[], (c.parametros as ParametrosDoEntregador).entregador);
        if ('erro' in achado) return recusa(achado.erro);
        const l = achado.linha;
        const nao = recusaDoAcerto(l);
        if (nao) return recusa(nao);
        Object.assign(parametros, { entregadorId: l.colaboradorId, nomeDoEntregador: l.nome, entregas: l.entregas, diaria: l.diaria, taxas: l.taxas, total: l.total, periodo: l.periodo });
        resumo = resumoDoPagamento(l);
        alvo = `entregador:${l.colaboradorId}`;
      }
      if (c.parametros.acao === 'pausar_campanha' || c.parametros.acao === 'repetir_campanha') {
        // Etapa 8 (24/11): a campanha de Delivery › Marketing (da empresa).
        const r = await this.prepararCampanha(e, c.parametros as ParametrosDaCampanha);
        if ('erro' in r) return recusa(r.erro);
        Object.assign(parametros, r.parametros);
        resumo = r.resumo;
        alvo = r.alvo;
      }
      if (c.parametros.acao === 'criar_categoria' || c.parametros.acao === 'criar_produto' || c.parametros.acao === 'promocao_do_produto') {
        // Etapa 7 (24/11): o cardápio pelo serviço de Cadastros › Cardápio.
        const r = await this.prepararCardapio(e, c.parametros as ParametrosDoCardapio, e.lojaUnica && !loja.atual ? null : lojas);
        if ('erro' in r) return recusa(r.erro);
        Object.assign(parametros, r.parametros);
        resumo = r.resumo;
        alvo = r.alvo;
      }
      if (c.parametros.acao === 'mudar_previsao') {
        // P3 de "Pedidos e recebimento" (25/11): a nova previsão pelo nome do pedido ou pelo fornecedor (a busca do envio).
        const r = await this.prepararPrevisao(e, c.parametros as ParametrosDaPrevisao, e.lojaUnica && !loja.atual ? null : lojas);
        if ('erro' in r) return recusa(r.erro);
        Object.assign(parametros, r.parametros);
        resumo = r.resumo;
        alvo = r.alvo;
        unidadeId = r.unidadeId ?? unidadeId;
      }
      if (c.parametros.acao === 'informar_validade') {
        // P1 de "Pedidos e recebimento" (25/11): a validade pendente pela conversa.
        const r = await this.prepararValidade(e, c.parametros as ParametrosDaValidade, e.lojaUnica && !loja.atual ? null : lojas);
        if ('erro' in r) return recusa(r.erro);
        Object.assign(parametros, r.parametros);
        resumo = r.resumo;
        alvo = r.alvo;
        unidadeId = r.unidadeId ?? unidadeId;
      }
      if (c.parametros.acao === 'pedido_enviado') {
        // Etapa 6 (24/11): o pedido de compra pelo nome ou pelo fornecedor (a mesma busca da exclusão).
        const r = await this.prepararEnvio(e, c.parametros as ParametrosDoEnvio, e.lojaUnica && !loja.atual ? null : lojas);
        if ('erro' in r) return recusa(r.erro);
        Object.assign(parametros, r.parametros);
        resumo = r.resumo;
        alvo = r.alvo;
        unidadeId = r.unidadeId ?? unidadeId;
      }
      if (c.parametros.acao === 'incluir_marcacao' || c.parametros.acao === 'desconsiderar_marcacao') {
        // Etapa 5 (24/11): a pessoa das lojas da conversa, as marcações do dia e a marcação certa (Portaria 671: nada se apaga).
        const r = await this.prepararPonto(e, c.parametros as ParametrosDoPonto, e.lojaUnica && !loja.atual ? null : lojas);
        if ('erro' in r) return recusa(r.erro);
        Object.assign(parametros, r.parametros);
        resumo = r.resumo;
        alvo = r.alvo;
        unidadeId = r.unidadeId ?? unidadeId;
      }
      if (c.parametros.acao === 'contar_estoque') {
        // Versão 9, O3: a lista de Estoque › Contagem (pelo nome, ou a única) e cada insumo dito achado NELA, na unidade dele.
        const r = await this.prepararContagem(e, c.parametros as ParametrosDaContagem, e.lojaUnica && !loja.atual ? null : lojas);
        if ('erro' in r) return recusa(r.erro);
        Object.assign(parametros, r.parametros);
        resumo = r.resumo;
        alvo = r.alvo;
        unidadeId = r.unidadeId;
      }
      if (ehCadastro(c.parametros.acao)) {
        // Versão 9, O3: o insumo, o fornecedor e o pedido pelo nome, conferidos antes da pergunta.
        const r = await this.prepararCadastro(e, c.parametros as ParametrosDeCadastro, e.lojaUnica && !loja.atual ? null : lojas);
        if ('erro' in r) return recusa(r.erro);
        Object.assign(parametros, r.parametros);
        resumo = r.resumo;
        alvo = r.alvo;
        if (r.unidadeId !== undefined) unidadeId = r.unidadeId;
      }
      if (ehDadoInformado(c.parametros.acao)) {
        // V7f: é da empresa, não de uma loja. O `toque` é a chave da gravação: cada pergunta tem a sua, e repetir o mesmo toque não
        // grava de novo. Informar outro valor é outra pergunta.
        const d = c.parametros as { acao: AcaoDeDadoInformado; centavos: number; dia: string; campanha: string | null };
        let campanhaId: string | null = null;
        if (d.acao === 'informar_custo_campanha') {
          const achada = await acharCampanha(this.db, e.tenantId, d.campanha ?? '');
          if (!achada) return recusa(TEXTOS_DAS_ACOES.dadoSemCampanha);
          campanhaId = achada.id;
        }
        unidadeId = null;
        parametros.campanhaId = campanhaId;
        parametros.toque = randomUUID();
        alvo = `${d.acao}:${d.centavos}:${d.dia}:${campanhaId ?? ''}`;
      }
      if (ehAcaoFiscal(c.parametros.acao)) {
        // Fiscal do restaurante (FR4): o produto, os confirmados e a mensagem como a tela os mostra AGORA, com as recusas da gravação.
        // Código, número e texto só com origem: a pessoa disse, ou a consulta desta pergunta trouxe (V132).
        if (!this.fiscal) return recusa(TEXTOS_DO_FISCAL_NO_MISTER.indisponivel);
        const r = await this.fiscal.preparar(e, c.parametros as ParametrosFiscais, loja, origemDe(en.__origem));
        if ('erro' in r) return recusa(r.erro);
        Object.assign(parametros, r.parametros);
        resumo = r.resumo;
        alvo = r.alvo;
        unidadeId = r.unidadeId;
      }
      if (ehAcaoDoPapel(c.parametros.acao)) {
        // Vencimentos, fase V2: o papel lido da foto desta pessoa (72 horas) com a correção que ELA disse (V132), ou o papel pelo
        // nome no "Estou resolvendo". A régua do que cada um vê (VD-2) é a do serviço da tela.
        if (!this.papeis) return recusa('Os vencimentos ainda não estão disponíveis neste servidor.');
        const r = await this.papeis.preparar(e, c.parametros as ParametrosDoPapel, loja, origemDe(en.__origem).falas);
        if ('erro' in r) return recusa(r.erro);
        Object.assign(parametros, r.parametros);
        resumo = r.resumo;
        alvo = r.alvo;
        unidadeId = r.unidadeId;
      }
      if (ehAcaoDaNota(c.parametros.acao)) {
        // Notas de compra (N3): a nota pelo número, entre as que ainda pedem resposta (a régua da tela); confirmar só a que bateu;
        // o motivo do "Não conheço" é o que a PESSOA disse (V132). Quem responde à SEFAZ é o serviço da tela, com esta proposta.
        if (!this.notas) return recusa(TEXTOS_DA_NOTA_NO_MISTER.indisponivel);
        const r = await this.notas.preparar(e, c.parametros as ParametrosDaNota, loja, origemDe(en.__origem).falas);
        if ('erro' in r) return recusa(r.erro);
        Object.assign(parametros, r.parametros);
        resumo = r.resumo;
        alvo = r.alvo;
        unidadeId = r.unidadeId;
      }
      if (ehAcaoDaConciliacao(c.parametros.acao)) {
        // Conciliação (CN5): o recebível que a consulta mostrou, com o motivo que a PESSOA disse (V132), ou o mês que já pode fechar. Quem
        // grava é o serviço da tela, com esta proposta.
        if (!this.recebiveis) return recusa(TEXTOS_DA_CONCILIACAO_NO_MISTER.indisponivel);
        const r = await this.recebiveis.preparar(e, c.parametros as ParametrosDaConciliacao, origemDe(en.__origem).falas);
        if ('erro' in r) return recusa(r.erro);
        Object.assign(parametros, r.parametros);
        resumo = r.resumo;
        alvo = r.alvo;
        unidadeId = r.unidadeId;
      }
      if (ehAcaoDoGoverno(c.parametros.acao)) {
        // Certidões e caixas do governo (G3): a caixa, a publicação ou a lista do Banco Central como estão agora, com o motivo que a
        // PESSOA disse (V132). Quem anota é o serviço da tela, com esta proposta.
        if (!this.governo) return recusa(TEXTOS_DO_GOVERNO_NO_MISTER.indisponivel);
        const r = await this.governo.preparar(e, c.parametros as ParametrosDoGoverno, origemDe(en.__origem).falas);
        if ('erro' in r) return recusa(r.erro);
        Object.assign(parametros, r.parametros);
        resumo = r.resumo;
        alvo = r.alvo;
        unidadeId = r.unidadeId;
      }
      if (ehAcaoDosDados(c.parametros.acao)) {
        // Dados pessoais e câmeras da loja (CD4): o pedido ou o caso que a PESSOA ditou (V132), com as recusas da tela. Quem grava é o serviço dela.
        if (!this.dadosDaLoja) return recusa(TEXTOS_DOS_DADOS_NO_MISTER.indisponivel);
        const r = await this.dadosDaLoja.preparar(e, c.parametros.acao, en, loja, origemDe(en.__origem).falas);
        if ('erro' in r) return recusa(r.erro);
        Object.assign(parametros, r.parametros);
        resumo = r.resumo;
        paraAIa = r.paraAIa;
        alvo = r.alvo;
        unidadeId = r.unidadeId;
      }
      if (ehAcaoDaManutencao(c.parametros.acao)) {
        // Manutenção preventiva (M4): o que a tela mostra com o que a PESSOA disse (V132), e as recusas da tela antes da pergunta. Quem grava é o serviço dela.
        if (!this.manutencao) return recusa(TEXTOS_DA_MANUTENCAO_NO_MISTER.indisponivel);
        const r = await this.manutencao.preparar(e, c.parametros.acao, en, loja, falasConferidas ? null : origemDe(en.__origem).falas);
        if ('erro' in r) return recusa(r.erro);
        Object.assign(parametros, r.parametros);
        resumo = r.resumo;
        alvo = r.alvo;
        unidadeId = r.unidadeId;
      }
      if (ehAcaoDaCozinha(c.parametros.acao)) {
        // Segurança dos alimentos (S5): a geladeira, a etiqueta, o recolhido, o prato ou a equipe como estão agora, com o número e as palavras
        // que a PESSOA disse (V126, V132). Quem grava é o serviço da tela, com esta proposta.
        if (!this.cozinha) return recusa(TEXTOS_DA_COZINHA_NO_MISTER.indisponivel);
        const r = await this.cozinha.preparar(e, c.parametros as ParametrosDaCozinha, loja, origemDe(en.__origem));
        if ('erro' in r) return recusa(r.erro);
        Object.assign(parametros, r.parametros);
        resumo = r.resumo;
        alvo = r.alvo;
        unidadeId = r.unidadeId;
      }
      // M6l: cada pedido de imagem é um alvo (o mesmo pedido repetido é a mesma proposta e não paga de novo).
      if (c.parametros.acao === 'criar_imagem') {
        // C10a: número da loja na imagem só com origem (a consulta desta pergunta ou a fala da pessoa); os que importam
        // ficam na proposta, para a conferência depois de gerar.
        const sem = numerosSemOrigem(c.parametros.pedido, origemDe(en.__origem));
        if (sem.length) return recusa(TEXTOS_DAS_ACOES.imagemNumeroSemOrigem(sem.slice(0, 3).join(', ')));
        parametros.numeros = numerosParaConferir(c.parametros.pedido);
        alvo = `${c.parametros.proporcao}:${c.parametros.pedido}`;
      }
      return { acao: c.parametros.acao, def, unidadeId, parametros, resumo, ...(paraAIa ? { paraAIa } : {}), alvo: `${alvo}:${unidadeId ?? 'empresa'}` };
    }
  }

  // ───────────────────────────── versão 9, O3: o cadastro pela conversa ─────────────────────────────

  /** O fornecedor pelo nome, em Cadastros › Fornecedores (o igual vence; senão o único; senão a pessoa escolhe). */
  private async acharFornecedor(tenantId: string, dito: string): Promise<{ id: string; nome: string } | { erro: string }> {
    const achados = linhas(
      await this.db.execute(sql`
        select id::text as id, nome from fornecedor
         where tenant_id = ${tenantId}::uuid and deleted_at is null and nome ilike ${comoTexto(dito)}
         order by nome limit 6`),
    );
    return escolherUm(achados, dito, (a) => String(a.nome), 'Não achei esse fornecedor em Cadastros › Fornecedores. Diga o nome como está lá, ou peça para cadastrar.', (n) => `Achei mais de um fornecedor: ${n}. Diga qual.`, (a) => ({ id: a.id, nome: String(a.nome) }));
  }

  /** Confere o cadastro antes da pergunta: o que já existe, o fornecedor, o insumo e o pedido pelo nome. */
  private async prepararCadastro(
    e: EscopoDoMister,
    x: ParametrosDeCadastro,
    lojas: string[] | null,
  ): Promise<{ parametros: Record<string, unknown>; resumo: string; alvo: string; unidadeId?: string | null } | { erro: string }> {
    const qtd = (n: number) => n.toLocaleString('pt-BR', { maximumFractionDigits: 3 });
    const fornecedorDito = async (dito: string | null) => (dito ? await this.acharFornecedor(e.tenantId, dito) : null);
    if (x.acao === 'cadastrar_insumo') {
      const iguais = linhas(
        await this.db.execute(sql`
          select nome from item_estoque where tenant_id = ${e.tenantId}::uuid and deleted_at is null and nome ilike ${comoTexto(x.nome)} limit 20`),
      );
      if (iguais.some((a) => semAcento(String(a.nome)) === semAcento(x.nome))) return { erro: `Já existe "${x.nome}" em Estoque › Produtos. Para mudar o que está lá, é alterar_insumo.` };
      const f = await fornecedorDito(x.fornecedor);
      if (f && 'erro' in f) return f;
      const partes = [`em ${x.unidade}`, ...(x.minimo !== null ? [`mínimo de ${qtd(x.minimo)}`] : []), ...(f ? [`fornecedor ${f.nome}`] : []), ...(x.nomeComercial ? [`nome comercial "${x.nomeComercial}"`] : [])];
      return {
        parametros: { fornecedorId: f?.id ?? null, nomeDoFornecedor: f?.nome ?? null },
        resumo: `Cadastrar o insumo "${x.nome}" ${partes.join(', ')}. Ele aparece em Estoque › Produtos.`,
        alvo: `insumo:${semAcento(x.nome)}`,
      };
    }
    if (x.acao === 'alterar_insumo') {
      const it = await this.acharItem(e.tenantId, x.item, lojas);
      if ('erro' in it) return it;
      const [atual] = linhas(await this.db.execute(sql`select nome_comercial as "nomeComercial", estoque_minimo::float8 as minimo from item_estoque where id = ${it.id}::uuid and tenant_id = ${e.tenantId}::uuid`));
      if (x.novoNome && semAcento(x.novoNome) !== semAcento(it.nome)) {
        const [outro] = linhas(
          await this.db.execute(sql`
            select nome from item_estoque where tenant_id = ${e.tenantId}::uuid and deleted_at is null and id <> ${it.id}::uuid and nome ilike ${comoTexto(x.novoNome)} limit 20`),
        ).filter((a) => semAcento(String(a.nome)) === semAcento(x.novoNome!));
        if (outro) return { erro: `Já existe outro insumo chamado "${x.novoNome}". Escolha outro nome.` };
      }
      if (x.conversao && semAcento(x.conversao.unidade) === semAcento(it.unidade)) return { erro: `"${it.nome}" já é contado em ${it.unidade}: a conversão é de outra unidade (caixa, fardo…) para ${it.unidade}.` };
      const f = await fornecedorDito(x.fornecedor);
      if (f && 'erro' in f) return f;
      const linhasDoResumo = [
        ...(x.novoNome ? [`• o nome: "${it.nome}" → "${x.novoNome}"`] : []),
        ...(x.nomeComercial ? [`• o nome comercial: ${atual?.nomeComercial ? `"${atual.nomeComercial}"` : 'nenhum'} → "${x.nomeComercial}"`] : []),
        ...(x.minimo !== null ? [`• o mínimo: ${atual?.minimo != null ? qtd(Number(atual.minimo)) : 'nenhum'} → ${qtd(x.minimo)} ${it.unidade}`] : []),
        ...(x.conversao ? [`• a conversão: 1 ${x.conversao.unidade} = ${qtd(x.conversao.quantas)} ${it.unidade}`] : []),
        ...(f ? [`• o fornecedor ${f.nome} entra na lista`] : []),
      ];
      return {
        parametros: { itemId: it.id, nomeDoItem: it.nome, unidadeDoItem: it.unidade, fornecedorId: f?.id ?? null, nomeDoFornecedor: f?.nome ?? null },
        resumo: `Mudar "${it.nome}" em Estoque › Produtos:\n${linhasDoResumo.join('\n')}`,
        alvo: `insumo:${it.id}`,
      };
    }
    if (x.acao === 'cadastrar_fornecedor') {
      // O CNPJ sem a pontuação e em maiúscula dos dois lados — também o com letras (AG0, C4).
      const cnpjDoCadastro = sqlCnpjLimpo(sql`cnpj`);
      const achados = linhas(
        await this.db.execute(sql`
          select nome, ${cnpjDoCadastro} as cnpj from fornecedor
           where tenant_id = ${e.tenantId}::uuid and deleted_at is null
             and (nome ilike ${comoTexto(x.nome)} ${x.cnpj ? sql`or ${cnpjDoCadastro} = ${x.cnpj}` : sql``})
           limit 20`),
      );
      const mesmoCnpj = x.cnpj ? achados.find((a) => a.cnpj === x.cnpj) : null;
      if (mesmoCnpj) return { erro: `Esse CNPJ já é do fornecedor "${mesmoCnpj.nome}", em Cadastros › Fornecedores.` };
      if (achados.some((a) => semAcento(String(a.nome)) === semAcento(x.nome))) return { erro: `Já existe o fornecedor "${x.nome}" em Cadastros › Fornecedores.` };
      const cnpj = x.cnpj ? `, CNPJ ${cnpjComMascara(x.cnpj)}` : '';
      return {
        parametros: {},
        resumo: `Cadastrar o fornecedor "${x.nome}"${cnpj}${x.contato ? `, contato ${x.contato}` : ''}${x.telefone ? ', com o telefone' : ''}. Ele aparece em Cadastros › Fornecedores.`,
        alvo: `fornecedor:${semAcento(x.nome)}`,
      };
    }
    const achado = await this.acharPedidoDeCompra(e, x.pedido, lojas);
    if ('erro' in achado) return achado;
    const a = achado.a;
    const nomeDoPedido = (_: any) => achado.nomeDoPedido;
    if (a.status === 'recebida') return { erro: `O pedido "${a.nome}" já foi recebido: ele não se exclui pela conversa.` };
    return {
      parametros: { listaId: a.id, nomeDoPedido: a.nome },
      resumo: `Excluir o pedido "${nomeDoPedido(a)}", com ${a.itens} ${a.itens === 1 ? 'item' : 'itens'}. Ele sai de Estoque › Pedidos.`,
      alvo: `pedido:${a.id}`,
      unidadeId: a.unidadeId ?? null,
    };
  }

  // ───────────────────────────── versão 9, O5: o cupom e a conta a pagar ─────────────────────────────

  /** O serviço dos cupons (o mesmo de PDV · Balcão › Cupons), achado na hora. Os testes trocam por `cuponsDeTeste`. */
  cuponsDeTeste: { criarCupom: (t: string, u: string | null, dto: any, quem?: string | null) => Promise<any>; removerCupom: (t: string, id: string) => Promise<any> } | null = null;
  private async servicoDeCupons() {
    if (this.cuponsDeTeste) return this.cuponsDeTeste;
    if (!this.moduleRef) return null;
    const { CardapioService } = await import('../cardapio/cardapio.service');
    return this.moduleRef.get(CardapioService, { strict: false }) as any;
  }

  private async prepararDaLoja(
    e: EscopoDoMister,
    x: ParametrosDaLoja,
    lojas: string[] | null,
    atual: string | null,
  ): Promise<{ parametros: Record<string, unknown>; resumo: string; alvo: string; unidadeId?: string | null } | { erro: string }> {
    if (x.acao === 'mudar_produto') {
      const pr = await this.acharProduto(e.tenantId, x.produto, lojas);
      if ('erro' in pr) return pr;
      let categoria: { id: string; nome: string } | null = null;
      if (x.categoria) {
        const achadas = linhas(
          await this.db.execute(sql`
            select id::text as id, nome from categoria_produto
             where tenant_id = ${e.tenantId}::uuid and deleted_at is null and coalesce(ativo, true) and nome ilike ${comoTexto(x.categoria)}
             order by nome limit 6`),
        );
        const r = escolherUm(achadas, x.categoria, (a) => String(a.nome), TEXTOS_DAS_ACOES.categoriaNaoAchada, TEXTOS_DAS_ACOES.categoriasDemais, (a) => ({ id: String(a.id), nome: String(a.nome) }));
        if ('erro' in r) return r;
        categoria = r;
      }
      return {
        parametros: { produtoId: pr.id, produtoNome: pr.nome, categoriaId: categoria?.id ?? null, categoriaNome: categoria?.nome ?? null },
        resumo: resumoDoProduto(pr.nome, x, categoria?.nome ?? null),
        alvo: `produto:${pr.id}`,
      };
    }
    if (x.acao === 'mudar_fornecedor') {
      // O telefone e o e-mail só mudam na tela, com o PIN: são para onde vão os pedidos (CF-14) e por onde se confirma uma cobrança (CB-7).
      if (x.telefone || x.email) {
        if (comprasProntasLigada()) return { erro: CONTATO_PELAS_COMPRAS.message };
        if (contasConferidasLigada()) return { erro: RECUSAS_DA_CONTA.fornecedor.message };
      }
      const f = await this.acharFornecedor(e.tenantId, x.fornecedor);
      if ('erro' in f) return f;
      if (x.nomeNovo && x.nomeNovo.toLowerCase() !== f.nome.toLowerCase()) {
        const [ja] = linhas(await this.db.execute(sql`select nome from fornecedor where tenant_id = ${e.tenantId}::uuid and deleted_at is null and lower(nome) = lower(${x.nomeNovo}) and id <> ${f.id}::uuid limit 1`));
        if (ja) return { erro: TEXTOS_DAS_ACOES.fornecedorComEsseNome(String(ja.nome)) };
      }
      return { parametros: { fornecedorId: f.id, fornecedorNome: f.nome }, resumo: resumoDoFornecedor(f.nome, x), alvo: `fornecedor:${f.id}` };
    }
    if (x.acao === 'trocar_turno' || x.acao === 'folga_na_escala') {
      const quem = await this.acharPessoaDaLoja(e.tenantId, x.acao === 'trocar_turno' ? x.quemSai : x.quem, lojas);
      if ('erro' in quem) return quem;
      const turnos = linhas(
        await this.db.execute(sql`
          select a.id::text as id, a.unidade_id::text as "unidadeId", t.nome,
                 to_char(coalesce(a.hora_inicio_override, t.hora_inicio), 'HH24:MI') as inicio, to_char(coalesce(a.hora_fim_override, t.hora_fim), 'HH24:MI') as fim
            from escala_alocacao a
            join turno t on t.id = a.turno_id
           where a.tenant_id = ${e.tenantId}::uuid and a.colaborador_id = ${quem.id}::uuid and a.data = ${x.dia}::date and a.deleted_at is null
             ${lojas ? sql`and a.unidade_id in (${sql.join(lojas.map((l) => sql`${l}::uuid`), sql`, `)})` : sql``}
           order by coalesce(a.hora_inicio_override, t.hora_inicio)`),
      );
      if (!turnos.length) return { erro: TEXTOS_DAS_ACOES.foraDaEscala(quem.nome, diaComSemana(x.dia)) };
      const dito = x.turno ? semAcento(x.turno) : null;
      const escolhidos = turnos.length === 1 ? turnos : dito ? turnos.filter((t) => semAcento(String(t.nome)).includes(dito) || String(t.inicio).startsWith(dito.replace(/h$/, '').padStart(2, '0'))) : [];
      if (escolhidos.length !== 1)
        return { erro: TEXTOS_DAS_ACOES.turnosDemais(quem.nome, turnos.map((t) => `${t.nome} (${t.inicio}–${t.fim})`).join(', ')) };
      const a = escolhidos[0];
      const turno = { nome: String(a.nome), inicio: String(a.inicio), fim: String(a.fim) };
      if (x.acao === 'folga_na_escala')
        return { parametros: { alocacaoId: a.id, quemId: quem.id, quemNome: quem.nome, turnoNome: turno.nome }, resumo: resumoDaFolga(quem.nome, x.dia, turno), alvo: `escala:${a.id}`, unidadeId: a.unidadeId };
      const entra = await this.acharPessoaDaLoja(e.tenantId, x.quemEntra, [a.unidadeId]);
      if ('erro' in entra) return entra;
      if (entra.id === quem.id) return { erro: TEXTOS_DAS_ACOES.mesmaPessoa };
      return {
        parametros: { alocacaoId: a.id, quemId: quem.id, quemNome: quem.nome, entraId: entra.id, entraNome: entra.nome, turnoNome: turno.nome },
        resumo: resumoDaTroca(quem.nome, entra.nome, x.dia, turno),
        alvo: `escala:${a.id}`,
        unidadeId: a.unidadeId,
      };
    }
    if (x.acao === 'criar_cupom' || x.acao === 'remover_cupom') {
      const [ja] = linhas(await this.db.execute(sql`select id::text as id, ativo from cupom where tenant_id = ${e.tenantId}::uuid and upper(codigo) = ${x.codigo} limit 1`));
      if (x.acao === 'criar_cupom') {
        if (ja) return { erro: `Já existe o cupom ${x.codigo} em PDV · Balcão › Cupons. Para mudar o que ele dá, faça por lá; ou escolha outro código.` };
        return { parametros: {}, resumo: '', alvo: `cupom:${x.codigo}` };
      }
      if (!ja) return { erro: `Não achei o cupom ${x.codigo} em PDV · Balcão › Cupons.` };
      return { parametros: { cupomId: ja.id }, resumo: `Tirar o cupom ${x.codigo}: ele deixa de valer no cardápio e no balcão. Sai de PDV · Balcão › Cupons.`, alvo: `cupom:${x.codigo}` };
    }
    let fornecedorId: string | null = null;
    let nomeDoFornecedor: string | null = null;
    if (x.fornecedor) {
      const f = await this.acharFornecedor(e.tenantId, x.fornecedor);
      if ('erro' in f) return f;
      fornecedorId = f.id;
      nomeDoFornecedor = f.nome;
    }
    const alvo = `conta:${x.descricao}:${x.valor}:${x.vencimento}`;
    if (!contasConferidasLigada()) return { parametros: { fornecedorId, nomeDoFornecedor }, resumo: resumoDaConta(x, nomeDoFornecedor), alvo };
    // Com a conferência ligada, a loja e a categoria com que a conta entra são as da porta da tela, e o "Vou fazer" as mostra.
    if (!this.contas) return { erro: TEXTOS_DAS_ACOES.contasForaDoAr };
    const c = await this.contas.antesDeLancar(e, atual, { descricao: x.descricao, categoria: x.categoria, fornecedorId });
    if ('erro' in c) return c;
    const categoria = NOME_DA_CATEGORIA[c.categoria];
    return {
      parametros: { fornecedorId, nomeDoFornecedor, categoria, categoriaDaConta: c.categoria, nomeDaLoja: c.loja },
      resumo: resumoDaConta({ ...x, categoria }, nomeDoFornecedor, c.loja),
      alvo: `${alvo}:${c.lojaId}`,
      unidadeId: c.lojaId,
    };
  }

  private async aplicarDaLoja(
    p: { id: string; tenantId: string; unidadeId: string | null },
    x: ParametrosDaLoja & Record<string, any>,
    e: EscopoDoMister,
    quem: string,
  ): Promise<{ feita: boolean; texto: string }> {
    const indisponivel = { feita: false, texto: 'isso não está disponível agora. Nada foi feito.' };
    const motivo = (err: any) => String(err?.response?.message ?? err?.message ?? 'o serviço recusou').slice(0, 240);
    try {
      if (x.acao === 'mudar_produto') {
        if (!this.produtos) return indisponivel;
        const dto = { ...(x.nomeNovo ? { nome: x.nomeNovo } : {}), ...(x.descricao ? { descricao: x.descricao } : {}), ...(x.categoriaId ? { categoriaId: x.categoriaId } : {}) };
        await (this.produtos as any).atualizar(p.tenantId, String(x.produtoId), dto);
        const [ok] = linhas(
          await this.db.execute(sql`
            select 1 from produto where id = ${String(x.produtoId)}::uuid and tenant_id = ${p.tenantId}::uuid
               and (${x.nomeNovo ?? null}::text is null or nome = ${x.nomeNovo ?? null}::text)
               and (${x.descricao ?? null}::text is null or descricao = ${x.descricao ?? null}::text)
               and (${x.categoriaId ?? null}::uuid is null or categoria_id = ${x.categoriaId ?? null}::uuid)`),
        );
        return ok
          ? { feita: true, texto: `Mudei o produto "${x.nomeNovo ?? x.produtoNome}" em Cadastros › Cardápio.` }
          : { feita: false, texto: 'o produto não ficou como pedido. Confira em Cadastros › Cardápio.' };
      }
      if (x.acao === 'mudar_fornecedor') {
        if (!this.fornecedores) return indisponivel;
        const dto: any = { ...(x.nomeNovo ? { nome: x.nomeNovo } : {}), ...(x.contato ? { contato: x.contato } : {}), ...(x.telefone ? { telefone: x.telefone } : {}), ...(x.email ? { email: x.email } : {}) };
        await this.fornecedores.update(p.tenantId, String(x.fornecedorId), dto);
        const [ok] = linhas(
          await this.db.execute(sql`
            select 1 from fornecedor where id = ${String(x.fornecedorId)}::uuid and tenant_id = ${p.tenantId}::uuid and deleted_at is null
               and (${x.nomeNovo ?? null}::text is null or nome = ${x.nomeNovo ?? null}::text)
               and (${x.contato ?? null}::text is null or contato = ${x.contato ?? null}::text)
               and (${x.telefone ?? null}::text is null or telefone = ${x.telefone ?? null}::text)
               and (${x.email ?? null}::text is null or email = ${x.email ?? null}::text)`),
        );
        return ok ? { feita: true, texto: `Mudei o fornecedor "${x.nomeNovo ?? x.fornecedorNome}" em Fornecedores.` } : { feita: false, texto: 'o fornecedor não ficou como pedido. Confira em Fornecedores.' };
      }
      if (x.acao === 'trocar_turno' || x.acao === 'folga_na_escala') {
        if (!this.escala) return indisponivel;
        // A escala que a pessoa viu: quem estava no turno continua lá (senão, alguém mudou pela tela no meio).
        const [agora] = linhas(await this.db.execute(sql`select colaborador_id::text as c from escala_alocacao where id = ${String(x.alocacaoId)}::uuid and tenant_id = ${p.tenantId}::uuid and deleted_at is null`));
        if (!agora || agora.c !== x.quemId) return { feita: false, texto: TEXTOS_DAS_ACOES.escalaMudou };
        const novo = x.acao === 'trocar_turno' ? String(x.entraId) : null;
        const trocada: any = await this.escala.alterar(p.tenantId, String(x.alocacaoId), { colaboradorId: novo });
        // Os avisos da lei da escala (horas e folgas da semana, dias seguidos, domingos) vão junto da resposta:
        // a troca é feita, mas quem pediu fica sabendo (ERR-1783: aviso que volta do servidor aparece com o texto).
        const avisosDaLei: string[] = Array.isArray(trocada?.avisos) ? trocada.avisos.map((a: any) => String(a?.msg ?? '')).filter(Boolean) : [];
        const lei = avisosDaLei.length ? ` Atenção à lei: ${avisosDaLei.join(' ')}` : '';
        await this.auditoria
          ?.registrar({ tenantId: p.tenantId, atorId: quem, atorPerfil: e.nivel, tipo: 'escala', acao: 'alterou_alocacao', entidadeTipo: 'alocacao', entidadeId: String(x.alocacaoId), origem: 'whatsapp', detalhe: { colaboradorId: novo, pelo: 'mister' } } as any)
          .catch(() => undefined);
        const [depois] = linhas(await this.db.execute(sql`select colaborador_id::text as c from escala_alocacao where id = ${String(x.alocacaoId)}::uuid and tenant_id = ${p.tenantId}::uuid`));
        if ((depois?.c ?? null) !== novo) return { feita: false, texto: 'a escala não ficou como pedido. Confira em Escala.' };
        return x.acao === 'trocar_turno'
          ? { feita: true, texto: `Troquei: ${x.entraNome} entra no lugar de ${x.quemNome} no turno ${x.turnoNome}. Já está em Escala.${lei}` }
          : { feita: true, texto: `Feito: ${x.quemNome} está de folga no turno ${x.turnoNome}, e a vaga ficou aberta em Escala.` };
      }
      if (x.acao === 'criar_cupom' || x.acao === 'remover_cupom') {
        const cupons = await this.servicoDeCupons();
        if (!cupons) return indisponivel;
        if (x.acao === 'criar_cupom') {
          const [ja] = linhas(await this.db.execute(sql`select 1 from cupom where tenant_id = ${p.tenantId}::uuid and upper(codigo) = ${x.codigo}`));
          if (ja) return { feita: false, texto: `o cupom ${x.codigo} já existe. Nada foi mudado.` };
          // A tela de Cupons não manda a loja: o cupom vale para a empresa inteira. O Mister faz igual.
          await cupons.criarCupom(p.tenantId, null, {
            codigo: x.codigo,
            tipo: x.tipo,
            valor: x.valor,
            ...(x.minimo ? { minimo: x.minimo } : {}),
            ...(x.validoAte ? { validade: x.validoAte } : {}),
            ...(x.usosMaximos ? { maxUsos: x.usosMaximos } : {}),
            ...(x.soClientesNovos ? { somenteNovos: true } : {}),
            ...(x.nome ? { nome: x.nome } : {}),
          }, quem);
          const [ok] = linhas(await this.db.execute(sql`select codigo from cupom where tenant_id = ${p.tenantId}::uuid and upper(codigo) = ${x.codigo} and ativo`));
          return ok ? { feita: true, texto: `Criei o cupom ${x.codigo} (${descontoDoCupom(x)}). Ele já vale no cardápio e no balcão.` } : { feita: false, texto: 'o cupom não apareceu em PDV · Balcão › Cupons. Confira lá.' };
        }
        await cupons.removerCupom(p.tenantId, String(x.cupomId));
        const [ainda] = linhas(await this.db.execute(sql`select 1 from cupom where id = ${String(x.cupomId)}::uuid and tenant_id = ${p.tenantId}::uuid`));
        return ainda ? { feita: false, texto: 'o cupom continua em PDV · Balcão › Cupons. Confira lá.' } : { feita: true, texto: `Tirei o cupom ${x.codigo}: ele não vale mais.` };
      }
      if (contasConferidasLigada()) {
        if (!this.contas) return indisponivel;
        const r = await this.contas.lancarDitada(e, p, x);
        if (!r.feita) return r;
        return { feita: true, texto: r.juntou ? TEXTOS_DAS_ACOES.contaJuntou(x.descricao) : TEXTOS_DAS_ACOES.contaLancada(x.descricao, reaisBr(x.valor)) };
      }
      if (!this.financeiro) return indisponivel;
      const t: any = await this.financeiro.criar(
        p.tenantId,
        quem,
        e.nivel,
        { tipo: 'pagar', descricao: x.descricao, valor: x.valor, vencimento: x.vencimento, ...(x.fornecedorId ? { fornecedorId: x.fornecedorId } : {}), ...(x.categoria ? { categoria: x.categoria } : {}) } as any,
        p.unidadeId ?? null,
        { origem: 'mister' },
      );
      const [ok] = linhas(await this.db.execute(sql`select status from titulo_financeiro where id = ${t?.id ?? null}::uuid and tenant_id = ${p.tenantId}::uuid`));
      return ok ? { feita: true, texto: TEXTOS_DAS_ACOES.contaLancada(x.descricao, reaisBr(x.valor)) } : { feita: false, texto: 'a conta não apareceu em Financeiro › Contas a pagar. Confira lá.' };
    } catch (err: any) {
      return { feita: false, texto: TEXTOS_DAS_ACOES.recusado(motivo(err)) };
    } finally {
      await this.auditoria
        ?.registrar({ tenantId: p.tenantId, atorId: quem, atorPerfil: e.nivel, tipo: 'mister', acao: 'mister_acao', entidadeTipo: 'mister_proposta', entidadeId: p.id, origem: 'whatsapp', detalhe: { acao: x.acao } } as any)
        .catch(() => undefined);
    }
  }

  /** Etapa 1 (24/11): o caixa aberto (o do balcão por loja e terminal; o do delivery, um só da empresa) e o que o fechamento pede. */
  private async prepararCaixa(
    e: EscopoDoMister,
    x: ParametrosDoCaixa,
    lojas: string[] | null,
  ): Promise<{ parametros: Record<string, unknown>; resumo: string; alvo: string; unidadeId: string | null } | { erro: string }> {
    const daLoja = x.caixa === 'pdv' && lojas ? sql`and s.unidade_id in (${sql.join(lojas.map((u) => sql`${u}::uuid`), sql`, `)})` : sql``;
    let abertos = linhas(
      await this.db.execute(sql`
        select s.id::text as id, s.terminal_id::text as "terminalId", s.unidade_id::text as "unidadeId", eq.nome as terminal, c.nome as "abertoPor",
               to_char(s.aberta_em at time zone 'America/Sao_Paulo', 'DD/MM HH24:MI') as "abertoEm",
               round(extract(epoch from (clock_timestamp() - s.aberta_em)) / 3600.0, 1)::float8 as horas
          from caixa_sessao s
          left join equipamento eq on eq.id = s.terminal_id
          left join colaborador c on c.id = s.aberta_por_id
         where s.tenant_id = ${e.tenantId}::uuid and s.status = 'aberta' and s.origem = ${x.caixa} ${daLoja}
         order by s.aberta_em
         limit 10`),
    );
    if (!abertos.length) return { erro: TEXTOS_DAS_ACOES.semCaixaAberto(x.caixa === 'delivery' ? 'do delivery' : 'do balcão') };
    if (abertos.length > 1 && x.operador) {
      const dito = semAcento(x.operador);
      abertos = abertos.filter((s) => semAcento(String(s.abertoPor ?? '')).includes(dito) || semAcento(String(s.terminal ?? '')).includes(dito));
    }
    if (abertos.length !== 1) {
      const todos = linhas(
        await this.db.execute(sql`
          select eq.nome as terminal, c.nome as "abertoPor" from caixa_sessao s
            left join equipamento eq on eq.id = s.terminal_id left join colaborador c on c.id = s.aberta_por_id
           where s.tenant_id = ${e.tenantId}::uuid and s.status = 'aberta' and s.origem = ${x.caixa} ${daLoja} order by s.aberta_em limit 10`),
      );
      return { erro: TEXTOS_DAS_ACOES.caixasDemais(todos.map((s) => `${s.terminal ?? 'sem terminal'} (de ${s.abertoPor ?? 'alguém'})`).join(', ')) };
    }
    const s = abertos[0];
    const nome = nomeDoCaixa({ caixa: x.caixa, terminal: s.terminal ?? null, abertoPor: s.abertoPor ?? null, abertoEm: String(s.abertoEm), abertoHaHoras: Number(s.horas) });
    const base = { sessaoId: s.id, terminalId: s.terminalId ?? null, nomeDoCaixa: nome };
    if (x.acao === 'sangria') {
      const p = escolherTipo(x, (await this.financeiro?.tiposDeSangriaAtivos(e.tenantId)) ?? []);
      if ('erro' in p) return p;
      return {
        parametros: { ...base, tipo: p.tipo, tipoSangriaId: p.tipoSangriaId, motivo: p.motivo },
        resumo: resumoDaSangria(nome, p),
        alvo: `caixa:${s.id}:sangria:${p.valor}${p.tipoSangriaId ? `:${p.tipoSangriaId}` : ''}`,
        unidadeId: s.unidadeId ?? null,
      };
    }
    let pendencias = 0;
    if (x.caixa === 'delivery') {
      const pend = await pendenciasDoTurno(this.db, e.tenantId, null, 'delivery');
      pendencias = Number(pend?.total ?? 0);
      if (pendencias > 0 && (x.motivo ?? '').length < MOTIVO_MINIMO) return { erro: TEXTOS_DAS_ACOES.pendenciasSemMotivo(pendencias) };
      const agendados = await agendadosParaDepois(this.db, e.tenantId, null);
      if (agendados.length) return { erro: TEXTOS_DAS_ACOES.agendadosNoTurno(agendados.length) };
    }
    return { parametros: { ...base, pendencias }, resumo: resumoDoFechamento(nome, x, pendencias), alvo: `caixa:${s.id}:fechar`, unidadeId: s.unidadeId ?? null };
  }

  /** Fecha ou lança a sangria pelo MESMO serviço do PDV; o caixa da pergunta tem de estar aberto ainda. */
  private async aplicarCaixa(
    p: { id: string; tenantId: string; unidadeId: string | null },
    x: ParametrosDoCaixa & { sessaoId: string; terminalId: string | null; nomeDoCaixa: string },
    e: EscopoDoMister,
    quem: string,
  ): Promise<{ feita: boolean; texto: string }> {
    if (!this.financeiro) return { feita: false, texto: 'isso não está disponível agora. Nada foi feito.' };
    const [agora] = linhas(await this.db.execute(sql`select status from caixa_sessao where id = ${x.sessaoId}::uuid and tenant_id = ${p.tenantId}::uuid`));
    if (agora?.status !== 'aberta') return { feita: false, texto: TEXTOS_DAS_ACOES.caixaMudou };
    // O serviço do PDV acha o caixa pelo terminal (o do delivery, pela empresa): ele tem de chegar ao MESMO caixa da pergunta —
    // dois caixas do balcão sem terminal (lojas diferentes) não têm como ser escolhidos por ele, e aí a ação fica na tela.
    const peloServico = await this.financeiro.sessaoAberta(p.tenantId, x.caixa === 'delivery' ? 'delivery' : 'pdv', x.terminalId);
    if (peloServico?.id !== x.sessaoId) return { feita: false, texto: TEXTOS_DAS_ACOES.caixaSoNaTela };
    const motivo = (err: any) => String(err?.response?.message ?? err?.message ?? 'o serviço recusou').slice(0, 240);
    try {
      if (x.acao === 'sangria') {
        const antes = Number((linhas(await this.db.execute(sql`select count(*)::int as n from lancamento_caixa where sessao_id = ${x.sessaoId}::uuid and categoria = 'sangria'`))[0] ?? {}).n ?? 0);
        const feito: any = await this.financeiro.movimentarCaixa(p.tenantId, quem, e.nivel, {
          tipo: 'sangria', valor: x.valor, descricao: x.motivo ? `${x.motivo} (pelo Mister)` : 'pelo Mister', tipoSangriaId: x.tipoSangriaId ?? null,
          origem: x.caixa === 'delivery' ? 'delivery' : 'pdv', terminalId: x.terminalId,
        });
        const papel = feito?.comprovante?.aviso ? ' O comprovante NÃO saiu na impressora do caixa: confira a impressora.' : ' O comprovante sai na impressora do caixa.';
        const depois = Number((linhas(await this.db.execute(sql`select count(*)::int as n from lancamento_caixa where sessao_id = ${x.sessaoId}::uuid and categoria = 'sangria'`))[0] ?? {}).n ?? 0);
        if (depois <= antes) return { feita: false, texto: 'a sangria não apareceu no caixa. Confira no relatório de turnos.' };
        return { feita: true, texto: `Lancei a sangria de R$ ${x.valor.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} no ${x.nomeDoCaixa.replace(/^o /, '')}.${papel}` };
      }
      // Em branco não é zero (frente do caixa, 22/12/2026): o que a pessoa não contou fica NÃO CONFERIDO, e a escolha de fechar
      // sem contar vai explícita — as formas da contagem do turno (as mesmas da tela), menos o dinheiro quando ele foi contado.
      const formasDoTurno = (await this.financeiro.formasParaContar(p.tenantId, x.sessaoId)).map((f) => f.chave);
      await this.financeiro.fecharSessao(p.tenantId, quem, e.nivel, {
        valoresInformados: x.semContagem ? {} : { dinheiro: x.dinheiroContado as number },
        fecharSemContar: x.semContagem ? formasDoTurno : formasDoTurno.filter((f) => f !== 'dinheiro'),
        obs: `Fechado pelo Mister (WhatsApp)${x.semContagem ? ', sem contagem' : ''}${x.motivo ? `: ${x.motivo}` : ''}`.slice(0, 300),
        origem: x.caixa === 'delivery' ? 'delivery' : 'pdv',
        terminalId: x.terminalId,
        unidadeAtual: x.caixa === 'delivery' ? null : p.unidadeId,
        ...(x.motivo ? { justificativaPendencias: x.motivo } : {}),
        agendadosMantidos: [],
      });
      const [fim] = linhas(await this.db.execute(sql`select status from caixa_sessao where id = ${x.sessaoId}::uuid`));
      if (fim?.status !== 'fechada') return { feita: false, texto: 'o caixa não ficou fechado. Confira no PDV.' };
      return {
        feita: true,
        texto: `Fechei ${x.nomeDoCaixa}${x.semContagem ? ', sem contagem: as formas ficaram como não conferidas' : ''}. A diferença, se houver, está no relatório de turnos.`,
      };
    } catch (err: any) {
      return { feita: false, texto: TEXTOS_DAS_ACOES.recusado(motivo(err)) };
    }
  }

  /** As marcações de um dia (no relógio da loja), com a desconsiderada marcada. */
  private async marcacoesDoDia(tenantId: string, colaboradorId: string, dia: string) {
    return linhas(
      await this.db.execute(sql`
        select m.id::text as id, m.tipo, to_char(m.marcado_em at time zone 'America/Sao_Paulo', 'HH24:MI') as hora, m.origem,
               exists (select 1 from ponto_ajuste a where a.marcacao_id = m.id and a.tipo = 'desconsideracao') as desconsiderada
          from ponto_marcacao m
         where m.tenant_id = ${tenantId}::uuid and m.colaborador_id = ${colaboradorId}::uuid
           and (m.marcado_em at time zone 'America/Sao_Paulo')::date = ${dia}::date
         order by m.marcado_em
         limit 40`),
    ) as Array<{ id: string; tipo: string; hora: string; origem: string | null; desconsiderada: boolean }>;
  }

  /** Etapa 5 (24/11): a pessoa, as marcações do dia e, para desconsiderar, a marcação na hora dita (2 min para cada lado). */
  private async prepararPonto(
    e: EscopoDoMister,
    x: ParametrosDoPonto,
    lojas: string[] | null,
  ): Promise<{ parametros: Record<string, unknown>; resumo: string; alvo: string; unidadeId: string | null } | { erro: string }> {
    const daLoja = lojas ? sql`and (c.unidade_id is null or c.unidade_id in (${sql.join(lojas.map((u) => sql`${u}::uuid`), sql`, `)}))` : sql``;
    const gente = linhas(
      await this.db.execute(sql`
        select c.id::text as id, c.nome, c.unidade_id::text as "unidadeId" from colaborador c
         where c.tenant_id = ${e.tenantId}::uuid and c.status = 'ativo' and c.deleted_at is null ${daLoja}
         order by c.nome limit 500`),
    );
    const dito = semAcento(x.pessoa);
    const iguais = gente.filter((g) => semAcento(String(g.nome)) === dito);
    const achados = iguais.length ? iguais : gente.filter((g) => semAcento(String(g.nome)).includes(dito));
    if (!achados.length) return { erro: TEXTOS_DAS_ACOES.pessoaDoPontoNaoAchada(x.pessoa) };
    if (achados.length > 1) return { erro: TEXTOS_DAS_ACOES.pessoasDoPonto(achados.slice(0, 8).map((g) => String(g.nome)).join(', ')) };
    const pessoa = achados[0];
    const doDia = await this.marcacoesDoDia(e.tenantId, String(pessoa.id), x.dia);
    const texto = marcacoesDoDia(doDia);
    const minutos = (h: string) => Number(h.slice(0, 2)) * 60 + Number(h.slice(3, 5));
    const perto = (h: string, folga: number) => Math.abs(minutos(h) - minutos(x.hora)) <= folga;
    const base = { colaboradorAlvo: String(pessoa.id), nomeDaPessoa: String(pessoa.nome), doDia: texto };
    if (x.acao === 'incluir_marcacao') {
      if (doDia.some((m) => !m.desconsiderada && m.tipo === x.tipo && perto(m.hora, 5))) return { erro: TEXTOS_DAS_ACOES.marcacaoRepetida(texto) };
      return {
        parametros: { ...base, quantasNoDia: doDia.length },
        resumo: resumoDoPonto(x, String(pessoa.nome), texto),
        alvo: `ponto:${pessoa.id}:${x.dia}:${x.hora}:${x.tipo}`,
        unidadeId: pessoa.unidadeId ?? null,
      };
    }
    const candidatas = doDia.filter((m) => !m.desconsiderada && perto(m.hora, 2) && (!x.tipo || m.tipo === x.tipo));
    if (!candidatas.length) return { erro: TEXTOS_DAS_ACOES.marcacaoNaoAchada(texto) };
    if (candidatas.length > 1) return { erro: TEXTOS_DAS_ACOES.marcacoesDemais(texto) };
    const m = candidatas[0];
    const comTipo = { ...x, tipo: m.tipo as any, hora: m.hora };
    return {
      parametros: { ...base, tipo: m.tipo, hora: m.hora, marcacaoAlvo: m.id },
      resumo: resumoDoPonto(comTipo, String(pessoa.nome), texto),
      alvo: `ponto:desconsiderar:${m.id}`,
      unidadeId: pessoa.unidadeId ?? null,
    };
  }

  /** O serviço do ponto (Gerenciamento de ponto). Os testes usam `pontoDeTeste`. */
  pontoDeTeste: { incluirMarcacao: (...a: any[]) => Promise<any>; criarAjuste: (...a: any[]) => Promise<any> } | null = null;
  private async servicoDoPonto() {
    if (this.pontoDeTeste) return this.pontoDeTeste;
    if (!this.moduleRef) return null;
    try {
      const { PontoService } = await import('../ponto/ponto.service');
      return this.moduleRef.get(PontoService, { strict: false }) as any;
    } catch {
      return null;
    }
  }

  /** Inclui ou desconsidera pelo MESMO serviço da tela; o dia tem de estar como na pergunta. */
  private async aplicarPonto(
    p: { id: string; tenantId: string; unidadeId: string | null },
    x: ParametrosDoPonto & { colaboradorAlvo: string; nomeDaPessoa: string; quantasNoDia?: number; marcacaoAlvo?: string },
    e: EscopoDoMister,
    quem: string,
  ): Promise<{ feita: boolean; texto: string }> {
    const ponto = await this.servicoDoPonto();
    if (!ponto) return { feita: false, texto: TEXTOS_DAS_ACOES.pontoIndisponivel };
    const doDia = await this.marcacoesDoDia(p.tenantId, x.colaboradorAlvo, x.dia);
    const motivo = (err: any) => String(err?.response?.message ?? err?.message ?? 'o serviço recusou').slice(0, 240);
    const nome = x.tipo ? ({ entrada: 'entrada', saida: 'saída', intervalo_inicio: 'saída para o intervalo', intervalo_fim: 'volta do intervalo' } as Record<string, string>)[x.tipo] : 'marcação';
    const quando = `${x.dia.slice(8, 10)}/${x.dia.slice(5, 7)} às ${x.hora}`;
    try {
      if (x.acao === 'incluir_marcacao') {
        if (doDia.length !== x.quantasNoDia) return { feita: false, texto: TEXTOS_DAS_ACOES.pontoMudou };
        const [{ instante }] = linhas(await this.db.execute(sql`select ((${x.dia} || ' ' || ${x.hora})::timestamp at time zone 'America/Sao_Paulo') as instante`));
        await ponto.incluirMarcacao(
          p.tenantId,
          quem,
          e.nivel,
          { colaboradorId: x.colaboradorAlvo, tipo: x.tipo, marcadoEm: new Date(instante).toISOString(), justificativa: `${x.motivo} (pelo Mister)`, unidadeId: p.unidadeId ?? undefined },
          p.unidadeId,
        );
        const [m] = linhas(
          await this.db.execute(sql`select nsr from ponto_marcacao where tenant_id = ${p.tenantId}::uuid and colaborador_id = ${x.colaboradorAlvo}::uuid and origem = 'ajuste' and tipo = ${x.tipo} and marcado_em = ${new Date(instante).toISOString()}::timestamptz order by created_at desc limit 1`),
        );
        if (!m) return { feita: false, texto: 'a marcação não apareceu no ponto. Confira em Pessoas › Gerenciamento de ponto.' };
        return { feita: true, texto: `Incluí a ${nome} de ${x.nomeDaPessoa} em ${quando} (NSR ${m.nsr}), como marcação de ajuste. As outras marcações do dia ficaram como estavam.` };
      }
      const alvo = doDia.find((m) => m.id === x.marcacaoAlvo);
      if (!alvo || alvo.desconsiderada) return { feita: false, texto: TEXTOS_DAS_ACOES.pontoMudou };
      await ponto.criarAjuste(p.tenantId, quem, e.nivel, { colaboradorId: x.colaboradorAlvo, data: x.dia, tipo: 'desconsideracao', marcacaoId: x.marcacaoAlvo, justificativa: `${x.motivo} (pelo Mister)` }, p.unidadeId);
      const [a] = linhas(await this.db.execute(sql`select 1 as ok from ponto_ajuste where tenant_id = ${p.tenantId}::uuid and marcacao_id = ${x.marcacaoAlvo}::uuid and tipo = 'desconsideracao' limit 1`));
      if (!a) return { feita: false, texto: 'o ajuste não apareceu no ponto. Confira em Pessoas › Gerenciamento de ponto.' };
      return { feita: true, texto: `Desconsiderei a ${nome} de ${x.nomeDaPessoa} de ${quando}. Ela continua no registro do ponto; só deixou de contar no espelho.` };
    } catch (err: any) {
      return { feita: false, texto: TEXTOS_DAS_ACOES.recusado(motivo(err)) };
    }
  }

  /** O pedido de compra pelo nome ou pelo fornecedor, nas lojas da conversa e dos últimos 90 dias (O3; e o "enviado", etapa 6). */
  private async acharPedidoDeCompra(e: EscopoDoMister, pedido: string, lojas: string[] | null): Promise<{ a: any; nomeDoPedido: string } | { erro: string }> {
    // O pedido de compra pelo nome ou pelo fornecedor; "06:12" no texto separa dois do mesmo nome pela hora em que foram criados.
    const hora = /\b([01]\d|2[0-3]):[0-5]\d\b/.exec(pedido)?.[0] ?? null;
    const dito = pedido.replace(/\b([01]\d|2[0-3]):[0-5]\d\b/, '').replace(/\s+/g, ' ').trim() || pedido;
    let achados = linhas(
      await this.db.execute(sql`
        select c.id::text as id, c.nome, c.status, f.nome as fornecedor, c.unidade_id::text as "unidadeId",
               to_char(c.created_at at time zone ${FUSO_SQL}, 'DD/MM HH24:MI') as criado,
               (select count(*)::int from compra_item i where i.lista_id = c.id and i.tenant_id = c.tenant_id) as itens,
               to_char(c.enviado_em at time zone ${FUSO_SQL}, 'DD/MM HH24:MI') as "enviadoEm", c.enviado_canal as "enviadoCanal",
               c.data_recebimento::text as previsao
          from compra_lista c
          left join fornecedor f on f.id = c.fornecedor_id and f.tenant_id = c.tenant_id
         where c.tenant_id = ${e.tenantId}::uuid and c.deleted_at is null and c.created_at > clock_timestamp() - interval '90 days'
           ${lojas ? sql`and (c.unidade_id is null or c.unidade_id in (${sql.join(lojas.map((l) => sql`${l}::uuid`), sql`, `)}))` : sql``}
           and (c.nome ilike ${comoTexto(dito)} or f.nome ilike ${comoTexto(dito)})
         order by c.created_at desc
         limit 6`),
    );
    if (hora) achados = achados.filter((a) => String(a.criado).endsWith(hora));
    const nomeDoPedido = (a: any) => `${a.nome}${a.fornecedor ? ` (${a.fornecedor})` : ''}, criado em ${a.criado}`;
    if (achados.length > 1 && !achados.some((a) => semAcento(String(a.nome)) === semAcento(dito) && achados.filter((b) => b.nome === a.nome).length === 1))
      return { erro: `Achei mais de um pedido: ${achados.map((a) => `"${nomeDoPedido(a)}"`).join('; ')}. Diga qual, com a hora em que foi criado.` };
    const a = achados.length === 1 ? achados[0] : achados.find((b) => semAcento(String(b.nome)) === semAcento(dito));
    if (!a) return { erro: 'Não achei esse pedido em Estoque › Pedidos (dos últimos 90 dias). Diga o nome ou o fornecedor como aparece lá.' };
    return { a, nomeDoPedido: nomeDoPedido(a) };
  }

  /** Etapa 6 (24/11): o pedido que a pessoa diz ter mandado ao fornecedor; o recebido não se marca. */
  private async prepararEnvio(
    e: EscopoDoMister,
    x: ParametrosDoEnvio,
    lojas: string[] | null,
  ): Promise<{ parametros: Record<string, unknown>; resumo: string; alvo: string; unidadeId: string | null } | { erro: string }> {
    const achado = await this.acharPedidoDeCompra(e, x.pedido, lojas);
    if ('erro' in achado) return achado;
    const a = achado.a;
    if (a.status === 'recebida') return { erro: `O pedido "${a.nome}" já foi recebido: não há o que marcar como enviado.` };
    if (a.enviadoEm && a.enviadoCanal === x.canal) return { erro: `O pedido "${a.nome}" já está marcado como enviado pelo ${NOME_DO_CANAL[x.canal]} em ${a.enviadoEm}.` };
    return {
      parametros: { listaId: a.id, nomeDoPedido: a.nome },
      resumo: resumoDoEnvio(achado.nomeDoPedido, x.canal, { enviadoEm: a.enviadoEm ?? null, canal: a.enviadoCanal ?? null }),
      alvo: `pedido:${a.id}:enviado:${x.canal}`,
      unidadeId: a.unidadeId ?? null,
    };
  }

  /** P3 (25/11): a nova previsão de um pedido ainda não recebido; a mesma data não muda nada. */
  private async prepararPrevisao(
    e: EscopoDoMister,
    x: ParametrosDaPrevisao,
    lojas: string[] | null,
  ): Promise<{ parametros: Record<string, unknown>; resumo: string; alvo: string; unidadeId: string | null } | { erro: string }> {
    const achado = await this.acharPedidoDeCompra(e, x.pedido, lojas);
    if ('erro' in achado) return achado;
    const a = achado.a;
    if (a.status === 'recebida') return { erro: `O pedido "${a.nome}" já foi recebido: a previsão não muda mais.` };
    if (a.previsao === x.previsao) return { erro: `A previsão do pedido "${a.nome}" já é ${x.previsao.slice(8, 10)}/${x.previsao.slice(5, 7)}.` };
    return {
      parametros: { listaId: a.id, nomeDoPedido: a.nome },
      resumo: resumoDaPrevisao(achado.nomeDoPedido, a.previsao ?? null, x.previsao),
      alvo: `pedido:${a.id}:previsao:${x.previsao}`,
      unidadeId: a.unidadeId ?? null,
    };
  }

  /** Muda pelo serviço de Estoque › Pedidos e confere a data gravada. */
  private async aplicarPrevisao(p: { id: string; tenantId: string; unidadeId: string | null }, x: ParametrosDaPrevisao & { listaId: string; nomeDoPedido: string }, quem: string): Promise<{ feita: boolean; texto: string }> {
    if (!this.compras) return { feita: false, texto: 'isso não está disponível agora. Nada foi feito.' };
    try {
      await this.compras.mudarPrevisao(p.tenantId, x.listaId, x.previsao, p.unidadeId, quem);
      const [ok] = linhas(await this.db.execute(sql`select data_recebimento::text as d from compra_lista where id = ${x.listaId}::uuid and tenant_id = ${p.tenantId}::uuid`));
      if (ok?.d !== x.previsao) return { feita: false, texto: 'a nova previsão não apareceu em Estoque › Pedidos. Confira lá.' };
      return { feita: true, texto: `Mudei a previsão de recebimento do pedido "${x.nomeDoPedido}" para ${x.previsao.slice(8, 10)}/${x.previsao.slice(5, 7)}/${x.previsao.slice(0, 4)}. Está em Estoque › Pedidos.` };
    } catch (err: any) {
      return { feita: false, texto: TEXTOS_DAS_ACOES.recusado(String(err?.response?.message ?? err?.message ?? 'o serviço recusou').slice(0, 240)) };
    }
  }

  /** Marca pelo MESMO serviço de Estoque › Pedidos e confere a marca gravada. */
  private async aplicarEnvio(p: { id: string; tenantId: string; unidadeId: string | null }, x: ParametrosDoEnvio & { listaId: string; nomeDoPedido: string }, quem: string): Promise<{ feita: boolean; texto: string }> {
    if (!this.compras) return { feita: false, texto: 'isso não está disponível agora. Nada foi feito.' };
    try {
      await this.compras.marcarEnviado(p.tenantId, x.listaId, x.canal, p.unidadeId, quem);
      const [ok] = linhas(await this.db.execute(sql`select enviado_canal as canal, enviado_em is not null as marcado from compra_lista where id = ${x.listaId}::uuid and tenant_id = ${p.tenantId}::uuid`));
      if (!ok?.marcado || ok.canal !== x.canal) return { feita: false, texto: 'a marca de enviado não apareceu em Estoque › Pedidos. Confira lá.' };
      return { feita: true, texto: `Marquei o pedido "${x.nomeDoPedido}" como enviado ao fornecedor pelo ${NOME_DO_CANAL[x.canal]}. Está em Estoque › Pedidos.` };
    } catch (err: any) {
      return { feita: false, texto: TEXTOS_DAS_ACOES.recusado(String(err?.response?.message ?? err?.message ?? 'o serviço recusou').slice(0, 240)) };
    }
  }

  /** Etapa 7 (24/11): a categoria e o produto novos (sem repetir o nome) e a promoção (menor que o preço normal). */
  private async prepararCardapio(
    e: EscopoDoMister,
    x: ParametrosDoCardapio,
    lojas: string[] | null,
  ): Promise<{ parametros: Record<string, unknown>; resumo: string; alvo: string } | { erro: string }> {
    if (x.acao === 'criar_categoria') {
      const [ja] = linhas(
        await this.db.execute(sql`select nome from categoria_produto where tenant_id = ${e.tenantId}::uuid and deleted_at is null and lower(nome) = lower(${x.nome}) limit 1`),
      );
      if (ja) return { erro: TEXTOS_DAS_ACOES.categoriaJaExiste(String(ja.nome)) };
      return { parametros: {}, resumo: `Criar a categoria "${x.nome}" em Cadastros › Cardápio, no fim da lista (sem produtos ainda).`, alvo: `categoria:${semAcento(x.nome)}` };
    }
    if (x.acao === 'criar_produto') {
      const [ja] = linhas(
        await this.db.execute(sql`select nome from produto where tenant_id = ${e.tenantId}::uuid and deleted_at is null and lower(nome) = lower(${x.nome}) limit 1`),
      );
      if (ja) return { erro: TEXTOS_DAS_ACOES.produtoJaExiste(String(ja.nome)) };
      let categoria: { id: string; nome: string } | null = null;
      if (x.categoria) {
        const achadas = linhas(
          await this.db.execute(sql`
            select id::text as id, nome from categoria_produto
             where tenant_id = ${e.tenantId}::uuid and deleted_at is null and coalesce(ativo, true) and nome ilike ${comoTexto(x.categoria)}
             order by nome limit 6`),
        );
        const r = escolherUm(achadas, x.categoria, (a) => String(a.nome), TEXTOS_DAS_ACOES.categoriaNaoAchada, TEXTOS_DAS_ACOES.categoriasDemais, (a) => ({ id: String(a.id), nome: String(a.nome) }));
        if ('erro' in r) return r;
        categoria = r;
      }
      return {
        parametros: { categoriaId: categoria?.id ?? null, categoriaNome: categoria?.nome ?? null },
        resumo: resumoDoProdutoNovo(x, categoria?.nome ?? null),
        alvo: `produto-novo:${semAcento(x.nome)}`,
      };
    }
    const pr = await this.acharProduto(e.tenantId, x.produto, lojas);
    if ('erro' in pr) return pr;
    // A promoção vale no cardápio digital e se mede contra o preço DELE (mig 609, P-5; vazio = o do balcão) — o "de" do resumo.
    const [p] = linhas(await this.db.execute(sql`select ${sqlPrecoDoCardapio('produto')}::float8 as "precoVenda", preco_promocional::float8 as "precoPromocional" from produto where id = ${pr.id}::uuid`));
    const atual = { nome: pr.nome, precoVenda: Number(p?.precoVenda ?? 0), precoPromocional: p?.precoPromocional == null ? null : Number(p.precoPromocional) };
    const nao = conferirPromocao(atual, x.precoPromocional);
    if (nao) return { erro: nao };
    return {
      parametros: { produtoId: pr.id, nomeDoProduto: pr.nome, precoVenda: atual.precoVenda, promocaoDeAntes: atual.precoPromocional },
      resumo: resumoDaPromocao(atual, x.precoPromocional),
      alvo: `promocao:${pr.id}`,
    };
  }

  /** Cria e muda pelo MESMO serviço de Cadastros › Cardápio e confere o que ficou gravado. */
  private async aplicarCardapio(
    p: { id: string; tenantId: string; unidadeId: string | null },
    x: ParametrosDoCardapio & { categoriaId?: string | null; categoriaNome?: string | null; produtoId?: string; nomeDoProduto?: string; promocaoDeAntes?: number | null },
    e: EscopoDoMister,
    quem: string,
  ): Promise<{ feita: boolean; texto: string }> {
    if (!this.produtos) return { feita: false, texto: 'isso não está disponível agora. Nada foi feito.' };
    const motivo = (err: any) => String(err?.response?.message ?? err?.message ?? 'o serviço recusou').slice(0, 240);
    try {
      if (x.acao === 'criar_categoria') {
        const c: any = await (this.produtos as any).criarCategoria(p.tenantId, { nome: x.nome });
        const [ok] = linhas(await this.db.execute(sql`select nome from categoria_produto where id = ${c?.id ?? null}::uuid and tenant_id = ${p.tenantId}::uuid`));
        return ok ? { feita: true, texto: `Criei a categoria "${ok.nome}" em Cadastros › Cardápio.` } : { feita: false, texto: 'a categoria não apareceu em Cadastros › Cardápio. Confira lá.' };
      }
      if (x.acao === 'criar_produto') {
        const [ja] = linhas(await this.db.execute(sql`select 1 from produto where tenant_id = ${p.tenantId}::uuid and deleted_at is null and lower(nome) = lower(${x.nome}) limit 1`));
        if (ja) return { feita: false, texto: TEXTOS_DAS_ACOES.produtoJaExiste(x.nome) };
        const dto: Record<string, unknown> = { nome: x.nome, precoVenda: x.preco, controlaEstoque: false, ...(x.categoriaId ? { categoriaId: x.categoriaId } : {}), ...(x.descricao ? { descricao: x.descricao } : {}) };
        const novo: any = await (this.produtos as any).criar(p.tenantId, quem, e.nivel, dto);
        const [ok] = linhas(await this.db.execute(sql`select nome, preco_venda::float8 as preco from produto where id = ${novo?.id ?? null}::uuid and tenant_id = ${p.tenantId}::uuid and deleted_at is null`));
        if (!ok || Math.abs(Number(ok.preco) - x.preco) > 0.005) return { feita: false, texto: 'o produto não apareceu em Cadastros › Cardápio. Confira lá.' };
        return { feita: true, texto: `Criei o produto "${ok.nome}" por ${reaisCardapio(x.preco)}${x.categoriaNome ? ` na categoria "${x.categoriaNome}"` : ''}. A foto, a ficha técnica e o código PDV ficam em Cadastros › Cardápio.` };
      }
      const [antes] = linhas(await this.db.execute(sql`select preco_promocional::float8 as promo from produto where id = ${String(x.produtoId)}::uuid and tenant_id = ${p.tenantId}::uuid`));
      const promoAntes = antes?.promo == null ? null : Number(antes.promo);
      if ((promoAntes ?? -1) !== (x.promocaoDeAntes ?? -1)) return { feita: false, texto: 'A promoção desse produto mudou desde a pergunta. Nada foi feito: peça de novo.' };
      await (this.produtos as any).atualizar(p.tenantId, String(x.produtoId), { precoPromocional: x.precoPromocional });
      const [ok] = linhas(await this.db.execute(sql`select preco_promocional::float8 as promo from produto where id = ${String(x.produtoId)}::uuid and tenant_id = ${p.tenantId}::uuid`));
      const agora = ok?.promo == null ? null : Number(ok.promo);
      if (agora !== x.precoPromocional) return { feita: false, texto: 'a promoção não ficou gravada. Confira em Cadastros › Cardápio.' };
      return x.precoPromocional === null
        ? { feita: true, texto: `Tirei a promoção de "${x.nomeDoProduto}": o preço voltou ao normal no cardápio digital.` }
        : { feita: true, texto: `Pus "${x.nomeDoProduto}" em promoção por ${reaisCardapio(x.precoPromocional)} no cardápio digital. Fica até alguém tirar.` };
    } catch (err: any) {
      return { feita: false, texto: TEXTOS_DAS_ACOES.recusado(motivo(err)) };
    }
  }

  /** Os serviços de Delivery › Marketing e do gasto do WhatsApp, achados na hora. Os testes usam `campanhaDeTeste` e `gastoDeTeste`. */
  campanhaDeTeste: {
    listar: (t: string) => Promise<any[]>;
    previa: (...a: any[]) => Promise<any>;
    pausar: (t: string, id: string, p: boolean, quem?: string | null) => Promise<any>;
    criar: (...a: any[]) => Promise<any>;
    paraRepetir: (t: string, id: string) => Promise<any>;
  } | null = null;
  gastoDeTeste: { estimativa: (u: any, q: any) => Promise<any> } | null = null;
  private async servicoDaCampanha() {
    if (this.campanhaDeTeste) return this.campanhaDeTeste;
    if (!this.moduleRef) return null;
    try {
      const { CampanhaService } = await import('../campanha/campanha.service');
      return this.moduleRef.get(CampanhaService, { strict: false }) as any;
    } catch {
      return null;
    }
  }
  private async servicoDoGasto() {
    if (this.gastoDeTeste) return this.gastoDeTeste;
    if (!this.moduleRef) return null;
    try {
      const { WhatsappGastoService } = await import('../whatsapp/whatsapp-gasto.service');
      return this.moduleRef.get(WhatsappGastoService, { strict: false }) as any;
    } catch {
      return null;
    }
  }

  /** Etapa 8 (24/11): a campanha pelo que a pessoa disse; para repetir, o público de agora e o custo antes. */
  private async prepararCampanha(
    e: EscopoDoMister,
    x: ParametrosDaCampanha,
  ): Promise<{ parametros: Record<string, unknown>; resumo: string; alvo: string } | { erro: string }> {
    const servico = await this.servicoDaCampanha();
    if (!servico) return { erro: TEXTOS_DAS_ACOES.campanhaIndisponivel };
    const lista = ((await servico.listar(e.tenantId)) as LinhaDaCampanha[]).slice(0, 30);
    const quando = (c: LinhaDaCampanha) => dataHoraCurta(c.criado_em);
    const achado = acharCampanhaDaLista(lista, x.campanha, quando);
    if ('erro' in achado) return achado;
    const c = achado.linha;
    const nome = nomeDaCampanha(c, quando(c));
    if (x.acao === 'pausar_campanha') {
      if (!x.retomar && c.status !== 'enviando') return { erro: `${nome[0].toUpperCase()}${nome.slice(1)} não está mandando agora.` };
      if (x.retomar && c.status !== 'pausada') return { erro: `${nome[0].toUpperCase()}${nome.slice(1)} não está pausada.` };
      return {
        parametros: { campanhaId: c.id, nomeDaCampanha: nome },
        resumo: x.retomar
          ? `Retomar ${nome}: ela volta a mandar na janela dela (${Number(c.enviados ?? 0)} de ${Number(c.total ?? 0)} já foram).`
          : `Pausar ${nome}: ninguém mais recebe até retomar (${Number(c.enviados ?? 0)} de ${Number(c.total ?? 0)} já foram; quem recebeu, recebeu).`,
        alvo: `campanha:${c.id}:${x.retomar ? 'retomar' : 'pausar'}`,
      };
    }
    // A campanha guardada pelo serviço (a tabela é só da nuvem: o Mister não a lê direto — ERR-606).
    const linha: any = await servico.paraRepetir(e.tenantId, c.id);
    if (!linha) return { erro: TEXTOS_DAS_ACOES.campanhaMudou };
    const nao = recusaDaRepeticao({ ...c, ...linha, cupom_codigo: linha.cupom_codigo ?? null, template_nome: linha.template_nome ?? null });
    if (nao) return { erro: nao };
    const publico: any = await servico.previa(e.tenantId, c.segmento, undefined, null);
    const total = Number(publico?.total ?? 0);
    if (!total) return { erro: 'Ninguém receberia essa campanha agora: o público está vazio ou recebeu oferta há pouco.' };
    const oficial = !!(linha?.template_nome ?? c.template_nome);
    let est: any = null;
    if (oficial) {
      const gasto = await this.servicoDoGasto();
      est = gasto ? await gasto.estimativa({ tenantId: e.tenantId, categoria: e.nivel }, { mensagens: total, categoria: 'MARKETING' }).catch(() => null) : null;
    }
    const custo = textoDoCusto(oficial && est?.oficial !== false, est?.oficial ? est : null);
    return {
      parametros: { campanhaId: c.id, nomeDaCampanha: nome, publico: total, estimativa: est?.oficial ? Number(est.estimativa) : null, textoDoCusto: custo },
      resumo: resumoDaRepeticao(nome, { total, foraPorOferta: Number(publico?.foraPorOferta ?? 0) }, custo),
      alvo: `campanha:${c.id}:repetir`,
    };
  }

  /** Pausa ou repete pelo MESMO serviço de Delivery › Marketing e confere o que ficou gravado. */
  private async aplicarCampanha(
    p: { id: string; tenantId: string; unidadeId: string | null },
    x: ParametrosDaCampanha & { campanhaId: string; nomeDaCampanha: string; publico?: number },
    quem: string,
  ): Promise<{ feita: boolean; texto: string }> {
    const servico = await this.servicoDaCampanha();
    if (!servico) return { feita: false, texto: TEXTOS_DAS_ACOES.campanhaIndisponivel };
    const motivo = (err: any) => String(err?.response?.message ?? err?.message ?? 'o serviço recusou').slice(0, 240);
    try {
      if (x.acao === 'pausar_campanha') {
        await servico.pausar(p.tenantId, x.campanhaId, !x.retomar, quem);
        const ok = ((await servico.listar(p.tenantId)) as LinhaDaCampanha[]).find((l) => l.id === x.campanhaId);
        if (ok?.status !== (x.retomar ? 'enviando' : 'pausada')) return { feita: false, texto: 'a campanha não mudou. Confira em Delivery › Marketing.' };
        return { feita: true, texto: x.retomar ? `Retomei ${x.nomeDaCampanha}.` : `Pausei ${x.nomeDaCampanha}. Para voltar, peça para retomar.` };
      }
      // O público de agora não pode ser MAIOR que o da pergunta (o PIN autorizou aquele tamanho).
      const c: any = await servico.paraRepetir(p.tenantId, x.campanhaId);
      if (!c || recusaDaRepeticao({ ...c, id: x.campanhaId, status: '', criado_em: '' })) return { feita: false, texto: TEXTOS_DAS_ACOES.campanhaMudou };
      const agora: any = await servico.previa(p.tenantId, c.segmento, undefined, null);
      if (Number(agora?.total ?? 0) > Number(x.publico ?? 0)) return { feita: false, texto: TEXTOS_DAS_ACOES.campanhaMudou };
      const nova: any = await servico.criar(p.tenantId, quem, null, {
        segmento: c.segmento,
        tipo: c.tipo,
        mensagem: c.mensagem ?? undefined,
        mensagemB: c.mensagem_b ?? null,
        link: c.link ?? null,
        imagemRef: c.imagem_ref ?? null,
        intervaloSeg: c.intervalo_seg ?? undefined,
        tetoDia: c.teto_dia ?? null,
        tetoSemana: c.teto_semana ?? null,
        tetoMes: c.teto_mes ?? null,
        instanciaTipo: c.instancia_tipo ?? undefined,
        agendada: false,
        templateNome: c.template_nome ?? null,
        templateIdioma: c.template_idioma ?? null,
        templateVars: c.template_vars ?? null,
        envioHabitual: false,
      });
      // O `criar` grava a campanha e os destinatários numa transação e devolve o id e o total: é o efeito conferido.
      if (!nova?.id) return { feita: false, texto: 'a campanha nova não apareceu em Delivery › Marketing. Confira lá.' };
      const total = Number(nova.total ?? 0);
      return { feita: true, texto: `Repeti ${x.nomeDaCampanha}: ${total === 1 ? '1 cliente vai' : `${total} clientes vão`} receber, a partir de agora. Os números saem em Delivery › Marketing.` };
    } catch (err: any) {
      return { feita: false, texto: TEXTOS_DAS_ACOES.recusado(motivo(err)) };
    }
  }

  /** P1 de "Pedidos e recebimento" (25/11): a linha recebida com "não sei" pelo nome do produto (e o pedido, se há dois). */
  private async prepararValidade(
    e: EscopoDoMister,
    x: ParametrosDaValidade,
    lojas: string[] | null,
  ): Promise<{ parametros: Record<string, unknown>; resumo: string; alvo: string; unidadeId: string | null } | { erro: string }> {
    const achados = linhas(
      await this.db.execute(sql`
        select ci.id::text as id, cl.id::text as "listaId", cl.nome as pedido, coalesce(ie.nome_comercial, ie.nome) as nome,
               to_char(cl.recebida_em at time zone ${FUSO_SQL}, 'DD/MM') as recebido, cl.unidade_id::text as "unidadeId"
          from compra_item ci
          join compra_lista cl on cl.id = ci.lista_id and cl.tenant_id = ci.tenant_id and cl.deleted_at is null
          join item_estoque ie on ie.id = ci.item_id and ie.tenant_id = ci.tenant_id
         where ci.tenant_id = ${e.tenantId}::uuid and ci.validade_pendente
           and (ie.nome ilike ${comoTexto(x.insumo)} or ie.nome_comercial ilike ${comoTexto(x.insumo)})
           ${x.pedido ? sql`and cl.nome ilike ${comoTexto(x.pedido)}` : sql``}
           ${lojas ? sql`and (cl.unidade_id is null or cl.unidade_id in (${sql.join(lojas.map((l) => sql`${l}::uuid`), sql`, `)}))` : sql``}
         order by cl.recebida_em desc
         limit 6`),
    );
    if (!achados.length) return { erro: `Não há validade pendente de "${x.insumo}". As pendentes ficam em Estoque › Pedidos › Validade pendente.` };
    if (achados.length > 1)
      return { erro: `Há mais de um "${x.insumo}" com a validade pendente: ${achados.map((a) => `"${a.pedido}"${a.recebido ? ` (recebido em ${a.recebido})` : ''}`).join('; ')}. Diga de qual pedido.` };
    const a = achados[0];
    return {
      parametros: { listaId: a.listaId, compraItemId: a.id, nomeDoItem: a.nome, nomeDoPedido: a.pedido },
      resumo: resumoDaValidade(String(a.nome), String(a.pedido), a.recebido ?? null, x),
      alvo: `validade:${a.id}`,
      unidadeId: a.unidadeId ?? null,
    };
  }

  /** Informa pelo MESMO serviço de Estoque › Pedidos e confere que a linha saiu da pendência. */
  private async aplicarValidade(
    p: { id: string; tenantId: string; unidadeId: string | null },
    x: ParametrosDaValidade & { listaId: string; compraItemId: string; nomeDoItem: string },
    quem: string,
  ): Promise<{ feita: boolean; texto: string }> {
    if (!this.compras) return { feita: false, texto: 'isso não está disponível agora. Nada foi feito.' };
    try {
      await this.compras.informarValidade(p.tenantId, x.listaId, x.compraItemId, x.semValidade ? { validadeIndefinida: true } : { validade: x.validade as string }, p.unidadeId, quem);
      const [ok] = linhas(await this.db.execute(sql`select validade_pendente as p from compra_item where id = ${x.compraItemId}::uuid and tenant_id = ${p.tenantId}::uuid`));
      if (ok?.p !== false) return { feita: false, texto: 'a validade não ficou gravada. Confira em Estoque › Pedidos › Validade pendente.' };
      const quando = x.semValidade ? 'sem validade' : `vence em ${String(x.validade).slice(8, 10)}/${String(x.validade).slice(5, 7)}/${String(x.validade).slice(0, 4)}`;
      return { feita: true, texto: `Informei a validade de "${x.nomeDoItem}": ${quando}. Saiu da validade pendente.` };
    } catch (err: any) {
      return { feita: false, texto: TEXTOS_DAS_ACOES.recusado(String(err?.response?.message ?? err?.message ?? 'o serviço recusou').slice(0, 240)) };
    }
  }

  /** O serviço dos entregadores (Delivery › Entregadores), achado na hora: o módulo dele não exporta o serviço. Os testes usam `entregadorDeTeste`. */
  entregadorDeTeste: { fechamentoEntregadores: (t: string) => Promise<any[]>; pagarEntregador: (t: string, ator: string | null, id: string) => Promise<any> } | null = null;
  private async servicoDoEntregador() {
    if (this.entregadorDeTeste) return this.entregadorDeTeste;
    if (!this.moduleRef) return null;
    try {
      const { EntregadorService } = await import('../entregador/entregador.service');
      return this.moduleRef.get(EntregadorService, { strict: false }) as any;
    } catch {
      return null;
    }
  }

  /** Paga pelo MESMO serviço da tela; o acerto tem de ser o da pergunta (as mesmas entregas e o mesmo valor). */
  private async aplicarEntregador(
    p: { id: string; tenantId: string; unidadeId: string | null },
    x: ParametrosDoEntregador & { entregadorId: string; nomeDoEntregador: string; entregas: number; total: number },
    quem: string,
  ): Promise<{ feita: boolean; texto: string }> {
    const servico = await this.servicoDoEntregador();
    if (!servico) return { feita: false, texto: 'isso não está disponível agora. Nada foi feito.' };
    const agora = ((await servico.fechamentoEntregadores(p.tenantId)) as LinhaDoAcerto[]).find((l) => l.colaboradorId === x.entregadorId);
    if (!agora || recusaDoAcerto(agora) || agora.total !== x.total || agora.entregas !== x.entregas) return { feita: false, texto: TEXTOS_DAS_ACOES.entregadorMudou };
    try {
      // O pagamento é UMA transação no serviço (o fechamento, a sangria e as entregas marcadas): a resposta dele com o fechamento
      // é o efeito conferido — qualquer falha no meio desfaz tudo e chega aqui como erro.
      const r: any = await servico.pagarEntregador(p.tenantId, quem, x.entregadorId);
      if (r?.ok !== true || !r?.fechamentoId) return { feita: false, texto: 'o pagamento não se confirmou. Confira em Delivery › Entregadores.' };
      const valor = `R$ ${(Number(r.total ?? x.total) / 100).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
      return { feita: true, texto: `Paguei ${valor} a ${x.nomeDoEntregador} (${x.entregas === 1 ? '1 entrega' : `${x.entregas} entregas`}). A sangria está no caixa de entregas e essas entregas ficaram acertadas.` };
    } catch (err: any) {
      return { feita: false, texto: TEXTOS_DAS_ACOES.recusado(String(err?.response?.message ?? err?.message ?? 'o serviço recusou').slice(0, 240)) };
    }
  }

  /** O serviço da contagem (Estoque › Contagem), achado na hora: o módulo dela não exporta o serviço. Os testes usam `contagemDeTeste`. */
  contagemDeTeste: { iniciarExecucao: (t: string, lista: string, ator: string, atual?: string | null) => Promise<any>; salvarContagem: (t: string, exec: string, ator: string, dto: any) => Promise<any> } | null = null;
  private async servicoDaContagem() {
    if (this.contagemDeTeste) return this.contagemDeTeste;
    if (!this.moduleRef) return null;
    try {
      const { ContagemService } = await import('../contagem/contagem.service');
      return this.moduleRef.get(ContagemService, { strict: false }) as any;
    } catch {
      return null;
    }
  }

  private async prepararContagem(
    e: EscopoDoMister,
    x: ParametrosDaContagem,
    lojas: string[] | null,
  ): Promise<{ parametros: Record<string, unknown>; resumo: string; alvo: string; unidadeId: string | null } | { erro: string }> {
    const daLoja = lojas ? sql`and (l.unidade_id is null or l.unidade_id in (${sql.join(lojas.map((u) => sql`${u}::uuid`), sql`, `)}))` : sql``;
    const listas = linhas(
      await this.db.execute(sql`
        select l.id::text as id, l.nome, l.unidade_id::text as "unidadeId" from contagem_lista l
         where l.tenant_id = ${e.tenantId}::uuid and l.deleted_at is null and coalesce(l.ativo, true) ${daLoja}
           ${x.lista ? sql`and l.nome ilike ${comoTexto(x.lista)}` : sql``}
         order by l.nome limit 8`),
    );
    let lista: { id: string; nome: string; unidadeId: string | null };
    if (x.lista) {
      const r = escolherUm(listas, x.lista, (a) => String(a.nome), TEXTOS_DAS_ACOES.listaDeContagemNaoAchada, TEXTOS_DAS_ACOES.listasDeContagemDemais, (a) => ({ id: String(a.id), nome: String(a.nome), unidadeId: a.unidadeId ?? null }));
      if ('erro' in r) return r;
      lista = r;
    } else if (listas.length === 1) {
      lista = { id: String(listas[0].id), nome: String(listas[0].nome), unidadeId: listas[0].unidadeId ?? null };
    } else {
      return { erro: listas.length ? TEXTOS_DAS_ACOES.qualListaDeContagem(listas.map((l) => `"${l.nome}"`).join(', ')) : TEXTOS_DAS_ACOES.semListaDeContagem };
    }
    // A lista SEM loja numa empresa de várias lojas não conta (EST-R1-65 da auditoria do Estoque — a MESMA regra do serviço da
    // contagem, V74): a prévia mostraria o saldo SOMADO das filiais e a execução seria recusada só depois do "Autorizar".
    if (!lista.unidadeId) {
      const [n] = linhas(await this.db.execute(sql`select count(*)::int as n from unidade where tenant_id = ${e.tenantId}::uuid and deleted_at is null`));
      if (Number(n?.n ?? 0) > 1) return { erro: TEXTOS_DAS_ACOES.listaDeContagemSemLoja(lista.nome) };
    }
    const daLista = linhas(
      await this.db.execute(sql`
        select i.id::text as id, i.nome, i.nome_comercial as "nomeComercial", i.unidade_medida as unidade
          from contagem_lista_item li join item_estoque i on i.id = li.item_id and i.tenant_id = li.tenant_id and i.deleted_at is null
         where li.lista_id = ${lista.id}::uuid and li.tenant_id = ${e.tenantId}::uuid
         order by i.nome`),
    );
    // OS PRODUTOS DA LISTA QUE FORAM EXCLUÍDOS DO ESTOQUE (H4 da auditoria do Estoque, rodada 2 de 07/12/2026): a exclusão não mexe
    // nas listas. O dito que só casa com um deles sai ANTES do "Autorizar", e a prévia diz quais (`tiradosDaContagem`) — antes virava
    // "não está na lista" (falso). O serviço da contagem não abre contagem para eles (EST-R1-75): ficariam pulados calados.
    const excluidosDaLista = linhas(
      await this.db.execute(sql`
        select i.id::text as id, i.nome, i.nome_comercial as "nomeComercial"
          from contagem_lista_item li join item_estoque i on i.id = li.item_id and i.tenant_id = li.tenant_id and i.deleted_at is not null
         where li.lista_id = ${lista.id}::uuid and li.tenant_id = ${e.tenantId}::uuid
         order by i.nome collate "C", i.id`),
    );
    const casaCom = (dito: string, candidatos: any[]) => {
      const iguais = candidatos.filter((i) => semAcento(String(i.nome)) === dito || (i.nomeComercial && semAcento(String(i.nomeComercial)) === dito));
      return iguais.length ? iguais : candidatos.filter((i) => semAcento(String(i.nome)).includes(dito) || (i.nomeComercial && semAcento(String(i.nomeComercial)).includes(dito)));
    };
    const tirados: string[] = [];
    const itens: Array<{ itemId: string; nome: string; unidade: string; contado: number; saldo: number }> = [];
    for (const c of x.contados) {
      const dito = semAcento(c.insumo);
      const parecidos = casaCom(dito, daLista);
      if (!parecidos.length) {
        const excluidos = casaCom(dito, excluidosDaLista);
        if (excluidos.length) {
          for (const i of excluidos) if (!tirados.includes(String(i.nome))) tirados.push(String(i.nome));
          continue;
        }
        return { erro: TEXTOS_DAS_ACOES.foraDaListaDeContagem(c.insumo, lista.nome) };
      }
      if (parecidos.length > 1) return { erro: TEXTOS_DAS_ACOES.itensDaListaDemais(c.insumo, parecidos.map((i) => `"${i.nome}"`).join(' ou ')) };
      const it = parecidos[0];
      if (c.medida && !mesmaUnidade(c.medida, String(it.unidade))) return { erro: TEXTOS_DAS_ACOES.estoqueOutraUnidade(String(it.nome), String(it.unidade)) };
      if (itens.some((x2) => x2.itemId === it.id)) return { erro: `"${it.nome}" veio duas vezes: diga a quantidade uma vez só.` };
      const saldo = await this.saldoDoItem(e.tenantId, String(it.id), lista.unidadeId);
      itens.push({ itemId: String(it.id), nome: String(it.nome), unidade: String(it.unidade), contado: c.quantidade, saldo });
    }
    if (!itens.length) return { erro: soExcluidosNaContagem(tirados, lista.nome) };
    return {
      parametros: { listaId: lista.id, listaNome: lista.nome, itens: itens.map(({ itemId, nome, contado }) => ({ itemId, nome, contado })) },
      resumo: resumoDaContagem(lista.nome, itens, daLista.length, tirados),
      alvo: `contagem:${lista.id}`,
      unidadeId: lista.unidadeId,
    };
  }

  /** Abre a execução e salva com o ajuste, pelo MESMO serviço da tela; confere que a contagem ficou concluída. */
  private async aplicarContagem(
    p: { id: string; tenantId: string; unidadeId: string | null },
    x: { listaId: string; listaNome: string; itens: Array<{ itemId: string; nome: string; contado: number }> },
    quem: string,
  ): Promise<{ feita: boolean; texto: string }> {
    const contagem = await this.servicoDaContagem();
    if (!contagem) return { feita: false, texto: 'isso não está disponível agora. Nada foi feito.' };
    // O PRODUTO EXCLUÍDO ENTRE A PERGUNTA E O "AUTORIZAR" (H4 da auditoria do Estoque, rodada 2 de 07/12/2026 — V125): o serviço da
    // contagem não põe o excluído na contagem nova e PULA, calado, o item que não está nela — o Mister dizia "Lancei: 2 itens
    // contados" com 1 lançado. Agora: (1) conferido antes de abrir (o produto ativo e ainda na lista); (2) conferido de novo na
    // contagem aberta (a exclusão entre as duas leituras); (3) qualquer recusa fecha como "não deu" SEM deixar pela metade a
    // contagem que esta execução abriu (`desfazerContagemVazia`: só a nova, só sem leitura; a aberta pela tela nunca sai).
    const nomeDe = new Map(x.itens.map((i) => [i.itemId, i.nome]));
    const naLista = new Set(
      linhas(
        await this.db.execute(sql`
          select li.item_id::text as id
            from contagem_lista_item li join item_estoque i on i.id = li.item_id and i.tenant_id = li.tenant_id and i.deleted_at is null
           where li.lista_id = ${x.listaId}::uuid and li.tenant_id = ${p.tenantId}::uuid`),
      ).map((l) => String(l.id)),
    );
    const foraAntes = x.itens.filter((i) => !naLista.has(i.itemId));
    if (foraAntes.length) return { feita: false, texto: excluidosAntesDeLancar(foraAntes.map((i) => i.nome)) };
    const abertasAntes = new Set(
      linhas(
        await this.db.execute(sql`
          select id::text as id from contagem_execucao where tenant_id = ${p.tenantId}::uuid and lista_id = ${x.listaId}::uuid and status = 'aberta'`),
      ).map((l) => String(l.id)),
    );
    let execId: string | null = null;
    try {
      const exec = await contagem.iniciarExecucao(p.tenantId, x.listaId, quem, p.unidadeId);
      execId = String(exec?.id ?? '');
      const naContagem = new Set(((exec?.itens ?? []) as any[]).map((i) => String(i.itemId)));
      const faltam = x.itens.filter((i) => !naContagem.has(i.itemId));
      if (faltam.length) {
        await this.desfazerContagemVazia(p.tenantId, execId, abertasAntes);
        return { feita: false, texto: excluidosAntesDeLancar(faltam.map((i) => nomeDe.get(i.itemId) ?? i.nome)) };
      }
      // `concluirComFaltantes` (EST-R4-07): a contagem da tela só fecha com todos os produtos lidos; a do Mister fecha com o que foi
      // dito — o resumo autorizado já disse que o resto da lista fica sem contar.
      const r = await contagem.salvarContagem(p.tenantId, execId, quem, {
        itens: x.itens.map((i) => ({ itemId: i.itemId, contado: i.contado })),
        aplicarAjuste: true,
        concluirComFaltantes: true,
      });
      const [ok] = linhas(await this.db.execute(sql`select status from contagem_execucao where id = ${execId}::uuid and tenant_id = ${p.tenantId}::uuid`));
      if (ok?.status !== 'concluida') {
        await this.desfazerContagemVazia(p.tenantId, execId, abertasAntes);
        return { feita: false, texto: TEXTOS_DAS_ACOES.contagemNaoConcluida };
      }
      const ajustados = Number(r?.ajustados ?? 0);
      return {
        feita: true,
        texto: `Lancei a contagem "${x.listaNome}": ${x.itens.length === 1 ? '1 item contado' : `${x.itens.length} itens contados`}, ${ajustados === 0 ? 'sem ajuste no estoque' : ajustados === 1 ? '1 com ajuste no estoque' : `${ajustados} com ajuste no estoque`}. Está em Estoque › Contagem.`,
      };
    } catch (err: any) {
      if (execId) await this.desfazerContagemVazia(p.tenantId, execId, abertasAntes).catch(() => undefined);
      return { feita: false, texto: TEXTOS_DAS_ACOES.recusado(String(err?.response?.message ?? err?.message ?? 'o serviço recusou').slice(0, 240)) };
    }
  }

  /**
   * A contagem que ESTA execução abriu e ficou sem nenhuma leitura sai (H4, V125 — o "não deu" sem nada pela metade): a contagem do
   * dia ficaria "aberta" na tela, com tudo por contar, sem ninguém ter pedido. Só a nova (`abertasAntes` não a tinha) e só sem leitura,
   * com a linha travada; a aberta pela tela (reaproveitada) e a que já tem leitura ficam. Os itens saem em cascata e o sync leva a
   * exclusão (mig 262).
   */
  private async desfazerContagemVazia(tenantId: string, execId: string | null, abertasAntes: Set<string>): Promise<void> {
    if (!execId || abertasAntes.has(execId)) return;
    await this.db.transaction(async (tx) => {
      const [aberta] = linhas(
        await tx.execute(sql`
          select id from contagem_execucao where id = ${execId}::uuid and tenant_id = ${tenantId}::uuid and status = 'aberta' for update`),
      );
      if (!aberta) return;
      const [lida] = linhas(
        await tx.execute(sql`
          select 1 as x from contagem_item where execucao_id = ${execId}::uuid and tenant_id = ${tenantId}::uuid and contado is not null limit 1`),
      );
      if (lida) return;
      await tx.execute(sql`delete from contagem_execucao where id = ${execId}::uuid and tenant_id = ${tenantId}::uuid`);
    });
  }

  /** O serviço de Banco e repasses (só na nuvem), achado na hora. Os testes trocam por `bancoDeTeste`. */
  bancoDeTeste: { classificar: (user: any, atual: string | null, id: string, dto: { tipo?: string | null; lembrar?: boolean }) => Promise<any> } | null = null;
  private async servicoDoBanco() {
    if (this.bancoDeTeste) return this.bancoDeTeste;
    if (!this.moduleRef) return null;
    try {
      const { BancoRepassesService } = await import('../banco-repasses/banco-repasses.service');
      return this.moduleRef.get(BancoRepassesService, { strict: false }) as any;
    } catch {
      return null;
    }
  }

  /** Classifica pelo MESMO serviço da tela ("Isso é o quê?") e confere o tipo gravado. A auditoria é a do serviço. */
  private async aplicarClassificacao(
    p: { id: string; tenantId: string; unidadeId: string | null },
    x: ParametrosDaClassificacao & { lancamentoId: string; valorCentavos: number; descricao: string },
    e: EscopoDoMister,
    quem: string,
  ): Promise<{ feita: boolean; texto: string }> {
    const banco = await this.servicoDoBanco();
    if (!banco) return { feita: false, texto: 'isso não está disponível agora. Nada foi feito.' };
    // O lançamento que a pessoa viu: o mesmo valor, ainda lá.
    const [agora] = linhas(await this.db.execute(sql`select valor_centavos::bigint as v from banco_lancamento where id = ${x.lancamentoId}::uuid and tenant_id = ${p.tenantId}::uuid`));
    if (!agora || Number(agora.v) !== Number(x.valorCentavos)) return { feita: false, texto: TEXTOS_DAS_ACOES.lancamentoMudou };
    try {
      await banco.classificar({ tenantId: p.tenantId, colaboradorId: quem, categoria: e.nivel }, p.unidadeId, x.lancamentoId, { tipo: x.tipo, lembrar: x.lembrar });
    } catch (err: any) {
      return { feita: false, texto: TEXTOS_DAS_ACOES.recusado(String(err?.response?.message ?? err?.message ?? 'o serviço recusou').slice(0, 240)) };
    }
    const [ok] = linhas(await this.db.execute(sql`select tipo from banco_lancamento where id = ${x.lancamentoId}::uuid and tenant_id = ${p.tenantId}::uuid`));
    if (ok?.tipo !== x.tipo) return { feita: false, texto: 'o lançamento não ficou com esse tipo. Confira em Financeiro › Banco e repasses.' };
    return { feita: true, texto: `Classifiquei o lançamento "${x.descricao}" em Financeiro › Banco e repasses${x.lembrar ? ', e os próximos iguais já entram assim' : ''}.` };
  }

  /** A pessoa pelo nome, entre os colaboradores ativos das lojas da conversa (ou sem loja); `null` = todas as lojas da empresa. */
  private async acharPessoaDaLoja(tenantId: string, dito: string, lojas: string[] | null): Promise<{ id: string; nome: string } | { erro: string }> {
    const achados = linhas(
      await this.db.execute(sql`
        select c.id::text as id, c.nome from colaborador c
         where c.tenant_id = ${tenantId}::uuid and c.deleted_at is null and c.status = 'ativo' and c.nome ilike ${comoTexto(dito)}
           ${lojas ? sql`and (c.unidade_id is null or c.unidade_id in (${sql.join(lojas.map((l) => sql`${l}::uuid`), sql`, `)}))` : sql``}
         order by c.nome limit 6`),
    );
    return escolherUm(achados, dito, (a) => String(a.nome), TEXTOS_DAS_ACOES.pessoaNaoAchada, TEXTOS_DAS_ACOES.pessoasDemais, (a) => ({ id: String(a.id), nome: String(a.nome) }));
  }

  /** Faz o cadastro pelo MESMO serviço da tela e confere o efeito. Sem o efeito, "não deu", com o motivo do serviço. */
  private async aplicarCadastro(
    p: { id: string; tenantId: string; unidadeId: string | null },
    x: ParametrosDeCadastro & Record<string, any>,
    e: EscopoDoMister,
    quem: string,
  ): Promise<{ feita: boolean; texto: string }> {
    const indisponivel = { feita: false, texto: 'esse cadastro não está disponível agora. Nada foi feito.' };
    const ator = { colaboradorId: quem, categoria: e.nivel } as any;
    // O presidente mexe na empresa inteira; o gerente, na loja dele (a MESMA regra das rotas).
    const atual = e.nivel === 'presidente' ? null : (p.unidadeId ?? null);
    const motivo = (err: any) => String(err?.response?.message ?? err?.message ?? 'o serviço recusou').slice(0, 240);
    try {
      if (x.acao === 'cadastrar_insumo') {
        if (!this.estoque) return indisponivel;
        const novo: any = await this.estoque.createItem(
          p.tenantId,
          { nome: x.nome, unidadeMedida: x.unidade, ...(x.minimo !== null ? { estoqueMinimo: x.minimo } : {}), ...(x.nomeComercial ? { nomeComercial: x.nomeComercial } : {}), ...(x.fornecedorId ? { fornecedorIds: [x.fornecedorId] } : {}) } as any,
          atual,
          ator,
        );
        const [ok] = linhas(await this.db.execute(sql`select nome from item_estoque where id = ${novo?.id ?? null}::uuid and tenant_id = ${p.tenantId}::uuid and deleted_at is null`));
        return ok ? { feita: true, texto: `Cadastrei "${ok.nome}" em Estoque › Produtos.` } : { feita: false, texto: 'o cadastro não apareceu em Estoque › Produtos. Confira lá.' };
      }
      if (x.acao === 'alterar_insumo') {
        if (!this.estoque) return indisponivel;
        const itemId = String(x.itemId);
        const conv = x.conversao;
        const conversoes = conv
          ? [
              ...linhas(
                await this.db.execute(sql`select unidade_de as "unidadeDe", fator::float8 as fator, unidade_para as "unidadePara" from item_conversao where tenant_id = ${p.tenantId}::uuid and item_id = ${itemId}::uuid`),
              ).filter((c) => semAcento(String(c.unidadeDe)) !== semAcento(conv.unidade)),
              { unidadeDe: conv.unidade, fator: conv.quantas, unidadePara: String(x.unidadeDoItem) },
            ]
          : undefined;
        const fornecedorIds = x.fornecedorId
          ? [...new Set([...linhas(await this.db.execute(sql`select fornecedor_id::text as id from item_fornecedor where tenant_id = ${p.tenantId}::uuid and item_id = ${itemId}::uuid`)).map((f) => f.id), x.fornecedorId])]
          : undefined;
        await this.estoque.updateItem(
          p.tenantId,
          itemId,
          { ...(x.novoNome ? { nome: x.novoNome } : {}), ...(x.nomeComercial ? { nomeComercial: x.nomeComercial } : {}), ...(x.minimo !== null ? { estoqueMinimo: x.minimo } : {}), ...(conversoes ? { conversoes } : {}), ...(fornecedorIds ? { fornecedorIds } : {}) } as any,
          atual,
          ator,
        );
        const [ok] = linhas(await this.db.execute(sql`select nome, nome_comercial as "nomeComercial" from item_estoque where id = ${itemId}::uuid and tenant_id = ${p.tenantId}::uuid`));
        if (!ok || (x.novoNome && ok.nome !== x.novoNome)) return { feita: false, texto: 'a mudança não apareceu em Estoque › Produtos. Confira lá.' };
        return { feita: true, texto: `Mudei "${ok.nome}" em Estoque › Produtos.` };
      }
      if (x.acao === 'cadastrar_fornecedor') {
        if (!this.fornecedores) return indisponivel;
        const f: any = await this.fornecedores.create(p.tenantId, { nome: x.nome, ...(x.cnpj ? { cnpj: x.cnpj } : {}), ...(x.telefone ? { telefone: x.telefone } : {}), ...(x.contato ? { contato: x.contato } : {}) } as any);
        return f?.id ? { feita: true, texto: `Cadastrei o fornecedor "${f.nome}" em Cadastros › Fornecedores.` } : { feita: false, texto: 'o fornecedor não apareceu em Cadastros › Fornecedores. Confira lá.' };
      }
      if (!this.compras) return indisponivel;
      await this.compras.removerLista(p.tenantId, String(x.listaId), atual);
      const [ok] = linhas(await this.db.execute(sql`select deleted_at is not null as excluido from compra_lista where id = ${String(x.listaId)}::uuid and tenant_id = ${p.tenantId}::uuid`));
      return ok?.excluido ? { feita: true, texto: `Excluí o pedido "${x.nomeDoPedido}" de Estoque › Pedidos.` } : { feita: false, texto: 'o pedido continua em Estoque › Pedidos. Confira lá.' };
    } catch (err: any) {
      return { feita: false, texto: TEXTOS_DAS_ACOES.recusado(motivo(err)) };
    } finally {
      await this.auditoria
        ?.registrar({ tenantId: p.tenantId, atorId: quem, atorPerfil: e.nivel, tipo: 'mister', acao: 'mister_acao', entidadeTipo: 'mister_proposta', entidadeId: p.id, origem: 'whatsapp', detalhe: { acao: x.acao } } as any)
        .catch(() => undefined);
    }
  }

  /** O pedido pelo número do painel, nas lojas da pessoa, nas últimas 24 horas (a mesma busca do cancelamento). */
  private async acharPedido(tenantId: string, dito: string, lojas: string[] | null): Promise<{ id: string; unidadeId: string | null; status: string; tipo: string | null; nome: string } | { erro: string }> {
    if (!/^[A-Za-z0-9-]{1,40}$/.test(dito)) return { erro: 'Diga o número do pedido como aparece no painel do Delivery.' };
    // Na ordem do dono (22/12/2026, `common/pedido-pelo-numero.ts`): a numeração do Regem; sem nada dela, o código de outra plataforma.
    const { linhas: achados } = await procurarPeloNumero(numeroProcurado(dito), colunasDoApelido('pe'), async (onde) =>
      linhas(
        await this.db.execute(sql`
          select pe.id::text as id, pe.unidade_id::text as "unidadeId", pe.canal, pe.numero, pe.display_id as "displayId", pe.status, pe.tipo
            from pedido_externo pe
           where pe.tenant_id = ${tenantId}::uuid and pe.deleted_at is null
             ${lojas ? sql`and (pe.unidade_id is null or pe.unidade_id in (${sql.join(lojas.map((l) => sql`${l}::uuid`), sql`, `)}))` : sql``}
             and pe.criado_em > now() - interval '24 hours'
             and ${onde}
           order by pe.criado_em desc
           limit 6`),
      ),
    );
    if (!achados.length) return { erro: TEXTOS_DAS_ACOES.naoAchado };
    const abertos = achados.filter((a) => a.status !== 'concluido');
    if (abertos.length > 1) return { erro: TEXTOS_DAS_ACOES.maisDeUm };
    const a = abertos[0] ?? achados[0];
    return { id: a.id, unidadeId: a.unidadeId ?? null, status: String(a.status), tipo: a.tipo ?? null, nome: pedidoComoNoQuadro(a) };
  }

  /**
   * Lote 2: a tarefa de HOJE (o dia da loja, `hojeISO()` — V46) pelo título, nas lojas da pessoa, sem as excluídas. O título
   * igual (sem acento e maiúscula) vence o que só contém; mais de uma, a pessoa escolhe.
   */
  private async acharTarefa(tenantId: string, dito: string, lojas: string[] | null): Promise<{ id: string; unidadeId: string | null; estado: string; titulo: string } | { erro: string }> {
    const achados = linhas(
      await this.db.execute(sql`
        select i.id::text as id, i.unidade_id::text as "unidadeId", i.estado, d.titulo
          from tarefa_instancia i
          join tarefa_def d on d.id = i.tarefa_def_id and d.tenant_id = i.tenant_id
         where i.tenant_id = ${tenantId}::uuid and i.deleted_at is null and i.data = ${hojeISO()}::date
           ${lojas ? sql`and (i.unidade_id is null or i.unidade_id in (${sql.join(lojas.map((l) => sql`${l}::uuid`), sql`, `)}))` : sql``}
           and d.titulo ilike ${comoTexto(dito)}
         order by d.titulo
         limit 6`),
    );
    return escolherUm(achados, dito, (a) => String(a.titulo), TEXTOS_DAS_ACOES.tarefaNaoAchada, TEXTOS_DAS_ACOES.tarefasDemais, (a) => ({
      id: a.id,
      unidadeId: a.unidadeId ?? null,
      estado: String(a.estado),
      titulo: String(a.titulo),
    }));
  }

  /** Lote 3: a função pelo nome (a tela exige a função da tarefa), sem as excluídas. */
  private async acharFuncao(tenantId: string, dito: string): Promise<{ id: string; nome: string } | { erro: string }> {
    const achados = linhas(
      await this.db.execute(sql`
        select f.id::text as id, f.nome from funcao f
         where f.tenant_id = ${tenantId}::uuid and f.deleted_at is null and f.nome ilike ${comoTexto(dito)}
         order by f.nome limit 6`),
    );
    return escolherUm(achados, dito, (a) => String(a.nome), TEXTOS_DAS_ACOES.funcaoNaoAchada, TEXTOS_DAS_ACOES.funcoesDemais, (a) => ({ id: a.id, nome: String(a.nome) }));
  }

  /** Lote 3: o responsável pelo nome, entre os colaboradores ativos da loja (ou sem loja). */
  private async acharColaborador(tenantId: string, dito: string, unidadeId: string): Promise<{ id: string; nome: string } | { erro: string }> {
    const achados = linhas(
      await this.db.execute(sql`
        select c.id::text as id, c.nome from colaborador c
         where c.tenant_id = ${tenantId}::uuid and c.deleted_at is null and c.status = 'ativo'
           and (c.unidade_id is null or c.unidade_id = ${unidadeId}::uuid) and c.nome ilike ${comoTexto(dito)}
         order by c.nome limit 6`),
    );
    return escolherUm(achados, dito, (a) => String(a.nome), TEXTOS_DAS_ACOES.responsavelNaoAchado, TEXTOS_DAS_ACOES.responsaveisDemais, (a) => ({ id: a.id, nome: String(a.nome) }));
  }

  /** Lote 2: o produto do cardápio pelo nome (ativo, sem os excluídos), da empresa ou das lojas da pessoa. */
  private async acharProduto(tenantId: string, dito: string, lojas: string[] | null): Promise<{ id: string; nome: string; noIfood: boolean; na99: boolean } | { erro: string }> {
    const achados = linhas(
      await this.db.execute(sql`
        select p.id::text as id, p.nome, coalesce(p.no_ifood, false) as "noIfood", coalesce(p.na_99, false) as "na99"
          from produto p
         where p.tenant_id = ${tenantId}::uuid and p.deleted_at is null and coalesce(p.ativo, true)
           ${lojas ? sql`and (p.unidade_id is null or p.unidade_id in (${sql.join(lojas.map((l) => sql`${l}::uuid`), sql`, `)}))` : sql``}
           and p.nome ilike ${comoTexto(dito)}
         order by p.nome
         limit 6`),
    );
    return escolherUm(achados, dito, (a) => String(a.nome), TEXTOS_DAS_ACOES.produtoNaoAchado, TEXTOS_DAS_ACOES.produtosDemais, (a) => ({
      id: a.id,
      nome: String(a.nome),
      noIfood: a.noIfood === true,
      na99: a.na99 === true,
    }));
  }

  /**
   * Grava a proposta de botão: uma por pessoa, ação e alvo (o "aviso" da linha é um id fixo pela chave — o índice único da 428
   * não deixa duas). Renova a que acabou (vencida, não autorizada, não deu ou feita: a mesma ação pode ser pedida de novo
   * depois); a autorizada e a executando não renovam (null).
   */
  private async gravar(e: EscopoDoMister, acao: AcaoDoMister, unidadeId: string | null, parametros: Record<string, unknown>, alvo: string): Promise<{ id: string; venceEm: string | Date } | null> {
    const def = ACOES[acao];
    const avisoId = uuidDeChave('mister:acao:', e.tenantId, ':', e.colaboradorId, ':', acao, ':', alvo);
    return this.gravarProposta(e.tenantId, unidadeId, avisoId, acao, def.nivel, parametros, def.prazoMin);
  }

  /**
   * A gravação de qualquer proposta da conversa (a ação, o pedido ao presidente — C6b): uma por "aviso" (a chave) e
   * procedimento, renovando a que acabou; a autorizada e a executando não renovam (null).
   */
  private async gravarProposta(
    tenantId: string,
    unidadeId: string | null,
    avisoId: string,
    procedimento: string,
    nivel: 'botao' | 'pin',
    parametros: Record<string, unknown>,
    prazoMin: number,
  ): Promise<{ id: string; venceEm: string | Date } | null> {
    return this.propostas.gravarDaConversa(tenantId, unidadeId, avisoId, procedimento, nivel, parametros, prazoMin);
  }

  // ───────────────────────────── C6b: pedir ao presidente ─────────────────────────────

  /** A mensagem da proposta de botão, com os botões de cada tipo (a mesma do `propor`). `memoria`: o que fica guardado dela, sem o que é de uma pessoa. */
  private mensagemDaProposta(acao: AcaoDoMister, id: string, resumo: string, prazoMin: number, paraAIa = resumo, parametros?: Record<string, unknown>): { texto: string; botoes: { id: string; titulo: string }[]; memoria?: string } {
    return acao === 'criar_imagem'
      ? { texto: TEXTOS_DAS_ACOES.perguntaDaImagem(resumo, prazoMin), botoes: botoesDaProposta(id, BOTOES_DA_IMAGEM) }
      : ehDadoInformado(acao)
        ? { texto: TEXTOS_DAS_ACOES.perguntaDoDado(resumo, prazoMin), botoes: botoesDaProposta(id, BOTOES_DO_DADO) }
        : acao === 'guardar_papel'
          ? { texto: TEXTOS_DO_VENCIMENTO.pergunta(resumo), botoes: botoesDaProposta(id, BOTOES_DO_PAPEL) }
        : acao === 'mandar_ao_contador'
          ? { texto: resumo, botoes: botoesDaProposta(id, BOTOES_DO_CONTADOR) }
        : ehAcaoDoGoverno(acao)
          ? { texto: perguntaDoGoverno(acao, resumo, prazoMin), botoes: botoesDoPedidoDoGoverno({ id, procedimento: acao }) }
        : ehAcaoDosDados(acao)
          ? { texto: perguntaDosDados(acao, resumo, prazoMin), botoes: botoesDaProposta(id, BOTOES_DOS_DADOS[acao]), memoria: perguntaDosDados(acao, paraAIa, prazoMin) }
        : ehAcaoDosPrazos(acao)
          ? { texto: perguntaDosPrazos(resumo, prazoMin), botoes: botoesDoPedidoDosPrazos({ id, parametros }) }
        : ehAcaoDaSaude(acao)
          ? { texto: perguntaDaSaude(acao, resumo, prazoMin), botoes: botoesDaProposta(id, BOTOES_DA_SAUDE[acao]), memoria: perguntaDaSaude(acao, paraAIa, prazoMin) }
        : ehAcaoDaFiscalizacao(acao)
          ? { texto: perguntaDaFiscalizacao(acao, resumo, prazoMin), botoes: botoesDaProposta(id, BOTOES_DA_FISCALIZACAO[acao]), memoria: perguntaDaFiscalizacao(acao, paraAIa, prazoMin) }
        : ehAcaoDaCozinha(acao)
          ? { texto: perguntaDaCozinha(acao, resumo, prazoMin, parametros), botoes: botoesDoPedidoDaCozinha({ id, procedimento: acao, parametros }) }
        : ehAcaoDaManutencao(acao)
          ? { texto: perguntaDaManutencao(acao, resumo, prazoMin), botoes: botoesDaProposta(id, BOTOES_DA_MANUTENCAO[acao]) }
        : ehAcaoDoPacote(acao)
          ? { texto: perguntaDoPacote(acao, resumo, prazoMin), botoes: botoesDaProposta(id, BOTOES_DO_PACOTE[acao]) }
        : ehAcaoDaRetirada(acao)
          ? { texto: perguntaDaRetirada(resumo, prazoMin), botoes: botoesDaProposta(id, BOTOES_DA_RETIRADA) }
        : ehDeCampanhaOuVaga(acao)
          ? { texto: perguntaDeCampanhaOuVaga(acao, resumo, prazoMin), botoes: botoesDaProposta(id, botoesDeCampanhaOuVaga(acao)) }
        : ehAcaoDoSalao(acao)
          ? { texto: perguntaDoSalao(acao, resumo, prazoMin), botoes: botoesDaProposta(id, BOTOES_DO_SALAO[acao]) }
        : ehAcaoDaPeca(acao)
          ? { texto: perguntaDaPeca(acao, resumo), botoes: botoesDaProposta(id, botoesDaPeca(acao)) }
        : ehAcaoDosAplicativos(acao)
          ? { texto: perguntaDosAplicativos(acao, resumo, prazoMin), botoes: botoesDaProposta(id, BOTOES_DOS_APLICATIVOS[acao]) }
        : ehAcaoDaReputacao(acao)
          ? { texto: perguntaDaReputacao(acao, resumo, prazoMin), botoes: botoesDaProposta(id, BOTOES_DA_REPUTACAO[acao]) }
          : { texto: TEXTOS_DAS_ACOES.pergunta(resumo, prazoMin), botoes: botoesDaProposta(id) };
  }

  /** O presidente que recebe os pedidos: o primeiro (pela ligação) com o WhatsApp ligado ao Mister nesta empresa, sem "parar avisos". */
  private async presidenteDoPedido(tenantId: string, colaboradorId?: string): Promise<{ id: string; nome: string; telefone: string; ultimaEntrada: Date | null; empresa: string } | null> {
    const [l] = linhas(
      await this.db.execute(sql`
        select c.id::text as id, c.nome, g.telefone, g.ultima_entrada_em as "ultimaEntrada", emp.nome as empresa
          from mister_vinculo g
          join colaborador c on c.id = g.colaborador_id and c.tenant_id = g.tenant_id
          left join funcao f on f.id = c.funcao_id
          left join perfil_acesso p on p.id = c.perfil_acesso_id
          join empresa emp on emp.id = g.tenant_id
         where g.tenant_id = ${tenantId}::uuid and g.ligado_em is not null and g.telefone is not null and g.pausado_em is null
           and coalesce(p.nivel, f.categoria::text) = 'presidente' and ${pessoaVale()}
           ${colaboradorId ? sql`and c.id = ${colaboradorId}::uuid` : sql``}
         order by g.ligado_em, c.id
         limit 1`),
    );
    return l ? { id: l.id, nome: String(l.nome ?? ''), telefone: String(l.telefone), ultimaEntrada: l.ultimaEntrada ? new Date(l.ultimaEntrada) : null, empresa: String(l.empresa ?? '') } : null;
  }

  /**
   * C6b: o gerente recebeu a recusa do perfil — a MESMA ação passa na conferência do presidente? Então a proposta do pedido
   * (do gerente, "Pedir ao presidente" e "Agora não") e a mensagem que vai depois da resposta. Sem presidente ligado, sem botão
   * (conexão por QR Code) ou com a ação recusada também para ele, null (a recusa fica como está).
   */
  private async ofertaDoPedido(
    e: EscopoDoMister,
    en: Record<string, unknown>,
    loja: { atual: string | null; nome: string },
  ): Promise<{ presidente: string; mensagem: { texto: string; botoes: { id: string; titulo: string }[] } } | null> {
    if (this.numero && (await this.numero.ler()).provedor === 'evolution') return null;
    const pres = await this.presidenteDoPedido(e.tenantId);
    if (!pres || pres.id === e.colaboradorId) return null;
    const ep = await this.ferramentas.escopoDaTela(e.tenantId, pres.id);
    if (!ep || ep.nivel !== 'presidente') return null;
    const lojaDoPedido = { atual: loja.atual ?? e.presa ?? null, nome: loja.nome };
    const pronta = await this.preparar(ep, en, lojaDoPedido);
    if ('erro' in pronta) return null;
    // A entrada da ação, sem o que o laço põe (`__origem`): é o que a conferência do presidente lê de novo no toque.
    const entrada = Object.fromEntries(Object.entries(en).filter(([k]) => !k.startsWith('__')));
    if (JSON.stringify(entrada).length > 4000) return null;
    const avisoId = uuidDeChave('mister:pedido:', e.tenantId, ':', e.colaboradorId, ':', pronta.acao, ':', pronta.alvo);
    const p = await this.gravarProposta(
      e.tenantId,
      pronta.unidadeId,
      avisoId,
      PROCEDIMENTO_DO_PEDIDO,
      'botao',
      // MIS-D-10: `veValores` = o gerente vê valores (os retornos a ele seguem o mesmo).
      { colaboradorId: e.colaboradorId, nivel: e.nivel, para: pres.id, entrada, loja: lojaDoPedido.atual, lojaNome: lojaDoPedido.nome, acao: pronta.acao, resumoDoPedido: pronta.resumo, veValores: e.verValores === true },
      PRAZO_DO_PEDIDO_MIN,
    );
    if (!p) return null;
    // Rodada 7, MIS-D-10 (ERR-655): o resumo é montado com o perfil do PRESIDENTE (é ele quem autoriza); o gerente que não vê
    // valores recebe o mesmo resumo com o "R$" oculto — antes recebia o preço de hoje, o valor da conta, o da promoção.
    const resumoAoGerente = e.verValores ? pronta.resumo : semValoresNoTexto(pronta.resumo);
    return { presidente: pres.nome, mensagem: { texto: TEXTOS_DO_PEDIDO.perguntaAoGerente(pres.nome, resumoAoGerente), botoes: botoesDaProposta(p.id, BOTOES_DO_PEDIDO) } };
  }

  /** Manutenção preventiva (M4): o gerente quer que o presidente decida o prazo. Nada muda agora, e o pedido só vai com o toque dele. */
  private async levarAoPresidente(e: EscopoDoMister, en: Record<string, unknown>, loja: { atual: string | null; nome: string }): Promise<ResultadoDaFerramenta> {
    const oferta = pedirAoPresidenteLigado()
      ? await this.ofertaDoPedido(e, en, loja).catch((err: unknown) => {
          this.logger.warn(`o pedido ao presidente não foi oferecido (${codigoDoErro(err)})`);
          return null;
        })
      : null;
    if (!oferta) return { ok: true, dados: { siga: TEXTOS_DA_MANUTENCAO_NO_MISTER.semLevarAoPresidente } };
    return { ok: true, dados: { siga: TEXTOS_DA_MANUTENCAO_NO_MISTER.comOPresidente(primeiroNome(oferta.presidente)) }, mensagens: [oferta.mensagem] };
  }

  /**
   * C6b: o toque do gerente em "Pedir ao presidente". Confere a ação de novo como o presidente (o perfil, o alvo e o valor
   * podem ter mudado), grava a proposta da ação PARA ELE (só ele autoriza, com o botão ou o PIN de sempre; quem pediu fica nos
   * parâmetros) e a manda ao WhatsApp dele — fora da janela de 24 horas, pelo modelo do aviso (o toque traz o pedido).
   */
  async encaminharPedido(p: { id: string; tenantId: string; procedimento: string; parametros: any; autorizadaPor: string | null }): Promise<{ feita: boolean; texto: string }> {
    const par = (p.parametros ?? {}) as Record<string, any>;
    const gerenteId = String(par.colaboradorId ?? '');
    if (!p.autorizadaPor || p.autorizadaPor !== gerenteId) return { feita: false, texto: 'o pedido só vale com o toque de quem pediu. Nada foi pedido.' };
    const pres = await this.presidenteDoPedido(p.tenantId, String(par.para ?? ''));
    const ep = pres ? await this.ferramentas.escopoDaTela(p.tenantId, pres.id) : null;
    if (!pres || !ep || ep.nivel !== 'presidente') return { feita: false, texto: TEXTOS_DO_PEDIDO.pedidoSemPresidente };
    const pronta = await this.preparar(ep, (par.entrada ?? {}) as Record<string, unknown>, { atual: par.loja ?? null, nome: String(par.lojaNome ?? '') }, true);
    if ('erro' in pronta) return { feita: false, texto: TEXTOS_DO_PEDIDO.pedidoRecusadoNaConferencia(pronta.erro) };
    const [g] = linhas(await this.db.execute(sql`select nome from colaborador where id = ${gerenteId}::uuid and tenant_id = ${p.tenantId}::uuid`));
    const gerenteNome = String(g?.nome ?? 'o gerente');
    const avisoId = uuidDeChave('mister:acao:', p.tenantId, ':', pres.id, ':', pronta.acao, ':', pronta.alvo, ':pedido:', gerenteId);
    const prop = await this.gravarProposta(
      p.tenantId,
      pronta.unidadeId,
      avisoId,
      pronta.acao,
      pronta.def.nivel,
      // MIS-D-10 (ERR-655): os retornos ao gerente (recusou, venceu, feito, não deu) só levam valores se ele os vê.
      { ...pronta.parametros, pedidaPor: gerenteId, pedidaPorNome: gerenteNome, resumoDoPedido: pronta.resumo, pedidaPorVeValores: par.veValores === true },
      PRAZO_DO_PRESIDENTE_MIN,
    );
    if (!prop) return { feita: false, texto: 'esse mesmo pedido já foi autorizado pelo presidente e está em andamento; o resultado chega aqui.' };
    const saiu = await this.mandarPedidoAoPresidente(p.tenantId, prop.id, pronta.acao, pronta.resumo, prop.venceEm, gerenteNome, pres, pronta.parametros);
    if (saiu !== true) {
      // O pedido não chegou: a proposta do presidente fecha (ninguém autoriza o que não recebeu).
      await this.db.execute(sql`
        update mister_proposta set situacao = 'vencida', concluida_em = now(), resultado = 'o pedido não chegou ao presidente'
         where id = ${prop.id}::uuid and situacao = 'proposta'`);
      return { feita: false, texto: saiu === 'agora_nao' ? TEXTOS_DO_PEDIDO.pedidoForaDeHora : TEXTOS_DO_PEDIDO.pedidoNaoSaiu };
    }
    await this.auditoria
      ?.registrar({ tenantId: p.tenantId, atorId: gerenteId, atorPerfil: 'gerente', tipo: 'mister', acao: 'mister_pedido_ao_presidente', entidadeTipo: 'mister_proposta', entidadeId: prop.id, detalhe: { acao: pronta.acao, para: pres.id }, origem: 'whatsapp' } as any)
      .catch(() => undefined);
    return { feita: true, texto: TEXTOS_DO_PEDIDO.pedido(pres.nome) };
  }

  /** Manda o pedido ao presidente: dentro da janela (ou pela conexão por QR Code), o pedido inteiro; fora, o modelo do aviso. */
  private async mandarPedidoAoPresidente(
    tenantId: string,
    id: string,
    acao: AcaoDoMister,
    resumo: string,
    venceEm: string | Date,
    gerenteNome: string,
    pres: { id: string; telefone: string; ultimaEntrada: Date | null; empresa: string },
    parametros?: Record<string, unknown>,
  ): Promise<boolean | 'agora_nao'> {
    if (!this.numero) return false;
    // O teto contra enxurrada também protege o "sim": pedido atrás de pedido cansa até alguém aceitar um sem ler.
    const vez = await this.travas?.pedirVez({
      tenantId,
      colaboradorId: pres.id,
      origem: 'pedido',
      assunto: acao,
      ref: id,
      aviso: { telefone: pres.telefone, ultimaEntrada: pres.ultimaEntrada, empresa: pres.empresa, presidente: true },
    });
    if (vez && !vez.pode) return vez.motivo === 'silencio' ? 'agora_nao' : false;
    try {
      const semJanela = await this.numero.semJanela();
      if (!semJanela && !dentroDaJanelaDoWhatsapp(pres.ultimaEntrada, Date.now())) {
        await this.numero.enviarModelo(pres.telefone, MODELO_DO_AVISO, parametrosDoAviso(TEXTOS_DO_PEDIDO.tituloDoModelo(gerenteNome), pres.empresa), { tipo: 'pedido', id });
        return true;
      }
      return await this.mostrarPedido(id, acao, resumo, venceEm, gerenteNome, pres.id, pres.telefone, parametros);
    } catch (err: any) {
      this.logger.warn(`o pedido ${id} não saiu ao presidente — ${err instanceof FalhaDoEnvioDoMister ? err.motivo : (err?.message ?? err)}`);
      return false;
    }
  }

  /** O pedido inteiro ao presidente: a de PIN com o link (o PIN é o dele), a de botão com os botões de sempre. */
  private async mostrarPedido(
    id: string, acao: AcaoDoMister, resumo: string, venceEm: string | Date, gerenteNome: string, presId: string, telefone: string, parametros?: Record<string, unknown>,
  ): Promise<boolean> {
    const cabeca = TEXTOS_DO_PEDIDO.aoPresidente(gerenteNome);
    if (ACOES[acao].nivel === 'pin') return !!(await this.propostas.enviarLink(id, presId, telefone, `${cabeca}\n${TEXTOS_DAS_ACOES.linkDaAcao(resumo, horaNoFuso(new Date(venceEm)))}`));
    const m = this.mensagemDaProposta(acao, id, resumo, PRAZO_DO_PRESIDENTE_MIN, resumo, parametros);
    await this.numero!.enviar(telefone, { texto: `${cabeca}\n${m.texto}`, botoes: m.botoes });
    return true;
  }

  /** O toque do presidente em "Ver o que fazer" no modelo do pedido (fora das 24 horas): o pedido inteiro, se ainda espera. */
  async mostrarPedidoPeloToque(id: string, quem: QuemTocou): Promise<boolean> {
    const [p] = linhas(
      await this.db.execute(sql`
        select id::text as id, tenant_id::text as "tenantId", procedimento, parametros, situacao, vence_em as "venceEm"
          from mister_proposta where id = ${id}::uuid`),
    );
    const qp = p ? quemPediu(p.parametros) : null;
    if (!p || !qp || !ehAcaoDoMister(p.procedimento)) return false;
    const v = quem.vinculos.find((x) => x.tenantId === p.tenantId && x.colaboradorId === String(p.parametros?.colaboradorId ?? ''));
    if (!v) return false;
    if (p.situacao !== 'proposta' || new Date(p.venceEm).getTime() <= Date.now()) {
      await this.numero?.enviar(quem.telefone, { texto: 'Esse pedido já foi respondido ou venceu.' }).catch(() => undefined);
      return true;
    }
    await this.mostrarPedido(p.id, p.procedimento as AcaoDoMister, resumoGuardado(p.parametros), p.venceEm, qp.pedidaPorNome, v.colaboradorId, quem.telefone, p.parametros);
    return true;
  }

  /**
   * Lote 7: o movimento pelo MESMO `createMovimento` da tela (no ajuste, a diferença é feita por ele, no banco). O "feito" só
   * com a linha gravada e o saldo lido de novo.
   */
  private async lancarEstoque(
    p: { tenantId: string; unidadeId: string | null },
    a: { tipo: string; quantidade: number | null; saldoContado: number | null; motivo: string | null; itemId?: string; nomeDoItem?: string; unidadeDeMedida?: string },
    user: AuthUser,
  ): Promise<{ feita: boolean; texto: string }> {
    if (!this.estoque || !a.itemId) return { feita: false, texto: 'o estoque não está disponível agora. Nada foi lançado.' };
    const nome = String(a.nomeDoItem ?? 'o produto');
    try {
      const r: any = await this.estoque.createMovimento(
        p.tenantId,
        {
          itemId: a.itemId,
          tipo: a.tipo,
          ...(a.tipo === 'ajuste' ? { saldoContado: a.saldoContado as number } : { quantidade: a.quantidade as number }),
          motivo: a.motivo ? `Pelo Mister: ${a.motivo}` : 'Pelo Mister',
        },
        p.unidadeId,
        { colaboradorId: user.colaboradorId, categoria: user.categoria },
      );
      // O saldo não muda, mas a conferência fica gravada (ajuste 0 `saldo_contado` — EST-R1-22): a contagem antiga não a desfaz.
      if (r?.semMudanca) return { feita: true, texto: `o saldo de "${nome}" já era esse. A conferência ficou registrada.` };
      const [gravado] = r?.id
        ? linhas(await this.db.execute(sql`select 1 as ok from movimento_estoque where id = ${r.id}::uuid and tenant_id = ${p.tenantId}::uuid`))
        : [];
      if (!gravado) return { feita: false, texto: 'o movimento não apareceu no estoque. Confira em Estoque › Produtos.' };
      const saldo = await this.saldoDoItem(p.tenantId, a.itemId, p.unidadeId);
      return { feita: true, texto: `"${nome}" agora tem ${quantidadeBr(saldo)} ${a.unidadeDeMedida ?? ''}.`.replace(' .', '.') };
    } catch (err: any) {
      const motivo = String(err?.response?.message ?? err?.message ?? 'o serviço recusou').slice(0, 200).replace(/[.\s]+$/, '');
      this.logger.warn(`o movimento de estoque não foi lançado: ${motivo}`);
      return { feita: false, texto: `o estoque recusou: ${motivo}. Nada foi lançado.` };
    }
  }

  /**
   * Lote 8: o produto, o preço de hoje em cada canal e o que a pessoa precisa saber antes do PIN. Recusa aqui o que a tela
   * recusaria ao gravar (o canal desligado) e o que daria efeito errado (produto com variações, canal em que ele não está).
   */
  private async prepararPreco(
    e: EscopoDoMister,
    a: { produto: string; canais: CanalPedidoDoPreco[]; precoNovo: number; precos?: PrecoPedido[] },
    lojas: string[] | null,
  ): Promise<{ id: string; unidadeId: string | null; mudanca: MudancaDePreco } | { erro: string }> {
    const pr = await this.acharProduto(e.tenantId, a.produto, lojas);
    if ('erro' in pr) return pr;
    const [l] = linhas(
      await this.db.execute(sql`
        select p.unidade_id::text as "unidadeId", p.preco_venda::text as "precoVenda", p.preco_ifood::text as "precoIfood", p.preco_99::text as "preco99",
               p.preco_promocional::text as promocao, p.preco_cardapio::text as "precoCardapio",
               exists (select 1 from produto_variacao v where v.tenant_id = p.tenant_id and v.produto_id = p.id and v.deleted_at is null and v.ativo) as "temVariacao",
               (select count(*)::int from unidade u where u.tenant_id = p.tenant_id and u.deleted_at is null) as "quantasLojas"
          from produto p
         where p.id = ${pr.id}::uuid and p.tenant_id = ${e.tenantId}::uuid and p.deleted_at is null`),
    );
    if (!l) return { erro: TEXTOS_DAS_ACOES.produtoNaoAchado };
    if (l.temVariacao) return { erro: TEXTOS_DAS_ACOES.precoComVariacao(pr.nome) };
    // Mig 609 (achados 1, 6 e 8 da revisão): o "no Regem" sem dizer qual se resolve AQUI, pelo cadastro — com o cardápio digital
    // em branco é o balcão (e o cardápio segue junto); com preço próprio no cardápio, nada é proposto e a IA pergunta qual.
    const temPrecoNoCardapio = l.precoCardapio !== null && l.precoCardapio !== undefined;
    // Achado 4 (2ª revisão): os pares — um preço por canal, numa proposta só — pela MESMA resolução da avaliação.
    const resolvido = resolverPrecoPedido(precosPedidos(a), temPrecoNoCardapio, pr.nome);
    if ('erro' in resolvido) return resolvido;
    const pares = resolvido.pares;
    const canais = pares.map((x) => x.canal);
    const paraDe = (c: CanalDoPreco) => pares.find((x) => x.canal === c)!.para;
    if (canais.includes('ifood')) {
      if (!(await ifoodPeloOrzuniLigado(this.db, e.tenantId))) return { erro: TEXTOS_DAS_ACOES.precoCanalDesligado('no iFood') };
      if (!pr.noIfood) return { erro: TEXTOS_DAS_ACOES.precoForaDoCanal(pr.nome, 'no iFood') };
    }
    if (canais.includes('99food')) {
      if (!(await precosNa99Ligado(this.db, e.tenantId))) return { erro: TEXTOS_DAS_ACOES.precoCanalDesligado('na 99') };
      if (!pr.na99) return { erro: TEXTOS_DAS_ACOES.precoForaDoCanal(pr.nome, 'na 99') };
    }
    // O de hoje de cada canal: o do cardápio digital é o que o cliente paga (o próprio, ou o do balcão quando em branco).
    const hoje = (c: CanalDoPreco): number | null => {
      const v = c === 'regem' ? l.precoVenda : c === 'cardapio' ? (temPrecoNoCardapio ? l.precoCardapio : l.precoVenda) : c === 'ifood' ? l.precoIfood : l.preco99;
      return v === null || v === undefined ? null : Number(v);
    };
    // Com o PIN da sessão vencido, o preço de hoje não aparece: nem na pergunta, nem na recusa de "já custa isso".
    if (e.verValores && canaisComOPreco(l, canais, paraDe).length === canais.length) return { erro: TEXTOS_DAS_ACOES.precoIgual(pr.nome, '', precosEOnde(pares)) };
    // 3ª revisão, achado 4 (V74): o par balcão × cardápio conferido no ESTADO FINAL — o que será GRAVADO (`paresGravados`, a mesma
    // função da execução) sobre o de hoje —, pela MESMA função da tela. Recusado aqui, nada é proposto: o PIN não é gasto num
    // par que a gravação recusaria. A gravação confere de novo, com a linha travada (`ProdutoService.precosDosCanais`).
    const gravados = paresGravados(pares, !temPrecoNoCardapio);
    if (gravados.some((x) => x.canal === 'regem' || x.canal === 'cardapio')) {
      const final = (c: 'regem' | 'cardapio') => gravados.find((x) => x.canal === c)?.para ?? (c === 'regem' ? l.precoVenda : l.precoCardapio);
      if (recusaDaPromocaoNoCardapio(final('regem'), final('cardapio'), l.promocao)) return { erro: TEXTOS_DAS_ACOES.precoContraAPromocao(pr.nome) };
    }
    return {
      id: pr.id,
      unidadeId: l.unidadeId ?? null,
      mudanca: {
        nome: pr.nome,
        para: pares[0].para,
        canais: pares.map(({ canal, para }) => ({ canal, de: e.verValores ? hoje(canal) : null, para })),
        temPromocao: l.promocao !== null && l.promocao !== undefined,
        promocao: e.verValores && l.promocao !== null && l.promocao !== undefined ? Number(l.promocao) : null,
        todasAsLojas: !l.unidadeId && Number(l.quantasLojas) > 1,
        // P-10 (mig 609): o "regem" é o balcão; o preço próprio do cardápio digital fica (sem ele, o cardápio segue o balcão).
        temPrecoNoCardapio,
        precoNoCardapio: e.verValores && l.precoCardapio !== null && l.precoCardapio !== undefined ? Number(l.precoCardapio) : null,
      },
    };
  }

  /**
   * Lote 8: o preço pelo `ProdutoService.precosDosCanais` — as regras da Gestão do catálogo (a mesma conferência de cada valor e
   * de cada canal, a auditoria do "de → para", o gatilho que põe o app na fila) com todos os canais numa gravação só, tudo ou nada
   * (3ª revisão de 22/12/2026, achados 3 e 4). O desfecho sai do que ficou gravado, canal a canal.
   * Lucro de cada prato (LP5): com `LUCRO_DO_PRATO` ligada, o presidente grava pela porta da tela dele, com as mesmas regras, e o
   * preço também volta por 30 dias.
   */
  private async aplicarPreco(
    p: { id: string; tenantId: string; respondidaEm?: unknown },
    a: { produto: string; canais: CanalDoPreco[]; precoNovo: number; precos?: { canal: CanalDoPreco; precoNovo: number }[]; produtoId?: string; mudanca?: MudancaDePreco },
    ator: { id: string; perfil: string },
    user: AuthUser,
  ): Promise<{ feita: boolean; texto: string }> {
    if (!this.produtos || !a.produtoId) return { feita: false, texto: 'o cadastro dos produtos não está disponível agora. Nada foi feito.' };
    const nome = a.mudanca?.nome ?? a.produto;
    // Achado 4 (2ª revisão): o preço novo de CADA canal é o que a mensagem e a página do PIN mostraram (a `mudanca`); a proposta
    // guardada antes dos pares tem um preço só (`precoNovo`).
    const alvoDe = (c: CanalDoPreco): number => {
      const mostrado = a.mudanca?.canais?.find((x) => x.canal === c);
      return mostrado?.para ?? a.precos?.find((x) => x.canal === c)?.precoNovo ?? a.mudanca?.para ?? a.precoNovo;
    };
    const pares = a.canais.map((canal) => ({ canal, para: alvoDe(canal) }));
    const produtoId = a.produtoId;
    const lerPrecos = () => this.lerPrecosDoProduto(p.tenantId, produtoId);
    const agora = await lerPrecos();
    if (!agora) return { feita: false, texto: 'o produto não foi encontrado. Nada foi feito.' };
    const emBranco = (v: unknown) => v === null || v === undefined || v === '';
    // Rodada 7, MIS-D-07 (ERR-655): a pessoa autorizou "de R$ X para R$ Y". Se alguém mudou o preço pela tela entre a pergunta
    // e o PIN, o preço de agora não é o "de" que ela viu: nada é gravado por cima, e ela pergunta de novo com o preço novo.
    if (a.mudanca?.canais?.length) {
      const centavos = (v: unknown) => (emBranco(v) ? null : Math.round(Number(v) * 100));
      const deAgora = (c: CanalDoPreco) =>
        centavos(
          c === 'regem' ? agora.precoVenda : c === 'cardapio' ? (emBranco(agora.precoCardapio) ? agora.precoVenda : agora.precoCardapio) : c === 'ifood' ? agora.precoIfood : agora.preco99,
        );
      // A releitura vale para CADA par (achado 4): qualquer canal da mudança que mexeu pela tela para a proposta inteira.
      const mudou = a.mudanca.canais.some((x) => a.canais.includes(x.canal) && deAgora(x.canal) !== centavos(x.de));
      // Mig 609 (V125): a mensagem disse se o cardápio digital seguia o balcão ou ficava com o preço próprio — e, com o balcão na
      // mudança, isso decide o que é gravado (`paresGravados`, achado 5 da 3ª revisão). Se mudou pela tela no meio, o efeito não é
      // mais o que a pessoa viu: nada é gravado.
      const disseOCardapio = a.mudanca.temPrecoNoCardapio !== undefined && a.canais.includes('regem');
      const mudouOCardapio = disseOCardapio && a.mudanca.temPrecoNoCardapio !== !emBranco(agora.precoCardapio);
      if (mudou || mudouOCardapio) return { feita: false, texto: TEXTOS_DAS_ACOES.precoMudouDesdeAPergunta(nome) };
    }
    // O que é gravado sai da MESMA função das notas da proposta e da página do PIN (achado 5 da 3ª revisão, V125): o cardápio em
    // branco com o mesmo preço do balcão continua seguindo o balcão (não ganha um preço próprio que ninguém pediu); com preços
    // diferentes (achado 4), ele passa a ter o próprio, como a mensagem disse. O estado do cardápio é o que a mensagem mostrou
    // (a releitura acima garante que é o de agora); a proposta guardada antes dele lê o de agora.
    const cardapioEmBranco = a.mudanca?.temPrecoNoCardapio !== undefined ? !a.mudanca.temPrecoNoCardapio : emBranco(agora.precoCardapio);
    const gravados = paresGravados(pares, cardapioEmBranco);
    // Achados 3 e 4 da 3ª revisão (V118, V74): todos os pares numa gravação só, tudo ou nada, com o par balcão × cardápio conferido
    // no ESTADO FINAL pela regra da tela — nunca um canal por vez (o balcão ficava gravado com o cardápio recusado, e o par válido
    // era recusado pelo estado do meio).
    const comVolta = ator.perfil === 'presidente' ? gravacoesDoPreco(produtoId, gravados, agora) : [];
    const doLucro = comVolta.length ? servicoDoPreco(this.moduleRef) : null;
    let voltaAte: string | null = null;
    try {
      if (doLucro) ({ voltaAte } = await doLucro.pelaConversa(user, chaveDaMudanca(p.id, p.respondidaEm), comVolta));
      else await this.produtos.precosDosCanais(p.tenantId, produtoId, gravados.map(({ canal, para }) => ({ canal, valor: para })), ator);
    } catch (err: any) {
      // 4ª revisão de 22/12/2026, achado 2 (V142): só a RECUSA do serviço (a `HttpException` que ele lança antes do `update` — a
      // regra da promoção, o canal desligado, o valor, o produto que sumiu) prova que nada foi gravado: a transação voltou, e a
      // resposta diz o motivo. Outra exceção pode ter chegado DEPOIS de o banco gravar (a conexão que cai no COMMIT já efetivado:
      // o preço mudou e o app entrou na fila) — então a resposta sai do que está gravado, relido abaixo, nunca "nada foi feito".
      const motivo = String(err?.response?.message ?? err?.message ?? 'o serviço recusou').slice(0, 200).replace(/[.\s]+$/, '');
      if (err instanceof HttpException) {
        this.logger.warn(`o preço não mudou (${gravados.map((x) => x.canal).join(', ')}): ${motivo}`);
        return { feita: false, texto: TEXTOS_DAS_ACOES.precoNaoMudou(nome, motivo) };
      }
      this.logger.warn(`a gravação do preço não respondeu (${gravados.map((x) => x.canal).join(', ')}): ${motivo} — confiro pelo que ficou gravado`);
    }
    let l: Awaited<ReturnType<typeof lerPrecos>>;
    try {
      l = await lerPrecos();
    } catch (err: any) {
      // Sem a releitura não há como saber o que ficou: nem "feito", nem "nada foi feito" (V142).
      this.logger.warn(`a releitura do preço falhou: ${String(err?.message ?? err).slice(0, 200)}`);
      return { feita: false, texto: TEXTOS_DAS_ACOES.precoNaoSeiSeMudou(nome) };
    }
    if (!l) return { feita: false, texto: 'o produto não foi encontrado. Nada foi feito.' };
    const certos = canaisComOPreco(l, a.canais, alvoDe);
    // A confirmação diz onde o preço ficou, pelo que ficou GRAVADO: com o cardápio digital em branco, ele seguiu o balcão; com
    // um preço por canal, os dois — cada um com o seu (achado 4).
    const temApp = a.canais.some((c) => c === 'ifood' || c === '99food');
    if (certos.length === a.canais.length)
      return { feita: true, texto: `${TEXTOS_DAS_ACOES.precoFeito(nome, '', precosEOnde(pares, emBranco(l.precoCardapio)), temApp)}${voltaAte ? fraseDaVoltaDoPreco(voltaAte) : ''}` };
    if (!certos.length) return { feita: false, texto: TEXTOS_DAS_ACOES.precoNaoMudou(nome, null) };
    // Gravou, e a releitura não bate em todos (alguém mexeu logo depois): o que está gravado agora, canal a canal.
    return {
      feita: false,
      texto: TEXTOS_DAS_ACOES.precoEmParte(
        nome,
        '',
        precosEOnde(
          pares.filter((x) => certos.includes(x.canal)),
          emBranco(l.precoCardapio),
        ),
        ondeOPreco(a.canais.filter((c) => !certos.includes(c))),
        null,
      ),
    };
  }

  /** Os preços de cada canal do produto, como estão gravados (o `aplicarPreco` lê antes e confere depois de gravar). */
  private async lerPrecosDoProduto(
    tenantId: string,
    produtoId: string,
  ): Promise<{ precoVenda: string | null; precoCardapio: string | null; precoIfood: string | null; preco99: string | null } | undefined> {
    return linhas(
      await this.db.execute(sql`
        select preco_venda::text as "precoVenda", preco_cardapio::text as "precoCardapio", preco_ifood::text as "precoIfood", preco_99::text as "preco99"
          from produto where id = ${produtoId}::uuid and tenant_id = ${tenantId}::uuid and deleted_at is null`),
    )[0] as any;
  }

  /**
   * Lote 9: o cardápio da loja (a MESMA escolha da pausa do cardápio), qual horário muda e como cada dia está hoje. Recusa aqui
   * o que daria efeito errado: a loja sem a semana cadastrada (lista vazia é "sempre aberta") e a semana sem nenhum dia aberto.
   */
  private async prepararHorario(
    e: EscopoDoMister,
    a: { dias: number[]; janela: JanelaDoDia | null; horarioDe: 'entrega' | 'retirada' | null },
    unidadeAtual: string | null,
  ): Promise<{ unidadeDoCardapio: string | null; coluna: ColunaDoHorario; mudanca: MudancaDeHorario } | { erro: string }> {
    if (!this.pausa) return { erro: 'O horário da loja não está disponível agora.' };
    let cardapio: { tem: boolean; unidadeId: string | null };
    try {
      cardapio = await this.pausa.lojaDoCardapio(e.tenantId, unidadeAtual);
    } catch {
      return { erro: TEXTOS_DAS_ACOES.horarioPedeLoja };
    }
    if (!cardapio.tem) return { erro: TEXTOS_DAS_ACOES.horarioSemCardapio };
    const [c] = linhas(
      await this.db.execute(sql`
        select cc.horarios, cc.horarios_retirada as "horariosRetirada", cc.horario_unico as "horarioUnico",
               (select count(*)::int from unidade u where u.tenant_id = cc.tenant_id and u.deleted_at is null) as "quantasLojas"
          from cardapio_config cc
         where cc.tenant_id = ${e.tenantId}::uuid
           and ${cardapio.unidadeId ? sql`cc.unidade_id = ${cardapio.unidadeId}::uuid` : sql`cc.unidade_id is null`}
         order by cc.created_at
         limit 1`),
    );
    if (!c) return { erro: TEXTOS_DAS_ACOES.horarioSemCardapio };
    const unico = c.horarioUnico !== false;
    if (!unico && !a.horarioDe) return { erro: TEXTOS_DAS_ACOES.horarioPedeQual };
    const retirada = !unico && a.horarioDe === 'retirada';
    const lista = retirada ? c.horariosRetirada : c.horarios;
    const recusou = recusaDoHorario(lista, a.dias.map((dia) => ({ dia, janela: a.janela })));
    if (recusou) return { erro: recusou };
    const dias = a.dias.map((dia) => ({ dia, de: situacaoDoDia(lista, dia).janela, para: a.janela }));
    if (dias.every((d) => mesmaJanela(d.de, d.para))) return { erro: TEXTOS_DAS_ACOES.horarioIgual };
    const hoje = new Date(`${hojeISO()}T12:00:00Z`).getUTCDay();
    return {
      unidadeDoCardapio: cardapio.unidadeId,
      coluna: retirada ? 'horarios_retirada' : 'horarios',
      mudanca: {
        dias,
        conjunto: unico ? 'unico' : retirada ? 'retirada' : 'entrega',
        loja: e.lojaUnica ? null : (e.lojas.find((l) => l.id === cardapio.unidadeId)?.nome ?? null),
        todasAsLojas: !cardapio.unidadeId && Number(c.quantasLojas) > 1,
        incluiHoje: dias.some((d) => d.dia === hoje),
      },
    };
  }

  /** Lote 9: grava só os dias pedidos (`gravarHorariosDosDias`), audita o "de → para" e confere pelo que ficou no banco. */
  private async aplicarHorario(
    p: { id: string; tenantId: string; unidadeId: string | null },
    a: { unidadeDoCardapio?: string | null; coluna?: ColunaDoHorario; mudancaDeHorario?: MudancaDeHorario },
    ator: { id: string; perfil: string },
  ): Promise<{ feita: boolean; texto: string }> {
    const m = a.mudancaDeHorario;
    if (!m || !a.coluna) return { feita: false, texto: 'a mudança de horário veio incompleta. Nada foi feito.' };
    const unidade = a.unidadeDoCardapio ?? null;
    let gravado: { id: string; lista: any[] } | { erro: string };
    try {
      gravado = await gravarHorariosDosDias(this.db, p.tenantId, unidade, a.coluna, m.dias.map((d) => ({ dia: d.dia, janela: d.para })));
    } catch (err: any) {
      this.logger.error(`o horário da proposta ${p.id} não foi gravado: ${String(err?.message ?? err).slice(0, 200)}`, err?.stack);
      return { feita: false, texto: 'não consegui gravar o horário agora. Nada foi feito.' };
    }
    if ('erro' in gravado) return { feita: false, texto: `${gravado.erro} Nada foi feito.` };
    await this.auditoria
      ?.registrar({
        tenantId: p.tenantId,
        unidadeId: unidade,
        atorId: ator.id,
        atorPerfil: ator.perfil,
        tipo: 'delivery',
        acao: 'mudou_horario_da_loja',
        entidadeTipo: 'cardapio_config',
        entidadeId: gravado.id,
        detalhe: { conjunto: m.conjunto, dias: m.dias.map((d) => ({ dia: NOMES_DOS_DIAS[d.dia], de: textoDaJanela(d.de), para: textoDaJanela(d.para) })) },
        origem: 'whatsapp',
      } as any)
      .catch(() => undefined);
    const coluna = sql.raw(a.coluna === 'horarios_retirada' ? 'horarios_retirada' : 'horarios');
    const [l] = linhas(await this.db.execute(sql`select ${coluna} as lista from cardapio_config where id = ${gravado.id}::uuid and tenant_id = ${p.tenantId}::uuid`));
    const ficou = m.dias.every((d) => mesmaJanela(situacaoDoDia(l?.lista, d.dia).janela, d.para));
    if (!ficou) return { feita: false, texto: TEXTOS_DAS_ACOES.horarioNaoFicou };
    return { feita: true, texto: TEXTOS_DAS_ACOES.horarioFeito(m.dias.map((d) => `${NOMES_DOS_DIAS[d.dia]} ${textoDaJanela(d.para)}`).join('; ')) };
  }

  /**
   * Lote 10: a conta pelo nome, entre as a pagar em aberto da loja em uso (o filtro de `contas_a_pagar_e_receber`). Mexe com
   * dinheiro: só passa com UMA conta achada (conta recorrente repete o nome, e o nome igual não decide) e com o valor dela.
   */
  private async prepararBaixa(
    e: EscopoDoMister,
    a: { conta: string; venceEm: string | null; forma: FormaDaBaixa; pagoEm: string | null; valorPago: number | null },
    atual: string | null,
  ): Promise<{ id: string; unidadeId: string | null; baixa: BaixaDeConta } | { erro: string }> {
    const achados = linhas(
      await this.db.execute(sql`
        select t.id::text as id, t.unidade_id::text as "unidadeId", t.descricao, f.nome as fornecedor, t.valor::text as valor,
               t.vencimento::text as vencimento, t.recorrencia
          from titulo_financeiro t
          left join fornecedor f on f.id = t.fornecedor_id and f.tenant_id = t.tenant_id
         where t.tenant_id = ${e.tenantId}::uuid and t.tipo = 'pagar' and t.status = 'aberto' ${sqlUnidade('t.unidade_id', atual)}
           and (t.descricao ilike ${comoTexto(a.conta)} or f.nome ilike ${comoTexto(a.conta)})
           ${a.venceEm ? sql`and to_char(t.vencimento, 'DD/MM') = ${a.venceEm}` : sql``}
         order by t.vencimento asc nulls last, t.created_at desc, t.id
         limit 6`),
    );
    if (!achados.length) return { erro: TEXTOS_DAS_ACOES.contaNaoAchada };
    if (achados.length > 1) {
      if (a.venceEm) return { erro: TEXTOS_DAS_ACOES.contaRepetida };
      const lista = achados.slice(0, 5).map((c) => linhaDaConta({ descricao: String(c.descricao).replace(/\s+/g, ' ').trim().slice(0, 60), valor: Number(c.valor), vencimento: c.vencimento ?? null }));
      return { erro: TEXTOS_DAS_ACOES.contasDemais(lista.join('; ')) };
    }
    const t = achados[0];
    let valor = Number(t.valor);
    let hoje = hojeISO();
    let versao: string | undefined;
    if (contasConferidasLigada()) {
      // Com a conferência ligada, a baixa é a da tela: o que falta pagar, o dia da loja e a conta como ela está agora.
      if (!this.contas) return { erro: TEXTOS_DAS_ACOES.contasForaDoAr };
      const c = await this.contas.antesDaBaixa(e, atual, t.id);
      if ('erro' in c) return c;
      ({ saldo: valor, hoje, versao } = c);
    }
    if (!(valor > 0)) return { erro: TEXTOS_DAS_ACOES.contaSemValor };
    if (a.valorPago !== null && Math.round(a.valorPago * 100) !== Math.round(valor * 100)) return { erro: TEXTOS_DAS_ACOES[versao ? 'baixaPeloQueFalta' : 'contaOutroValor'](reaisDaAcao(valor)) };
    return {
      id: t.id,
      unidadeId: t.unidadeId ?? null,
      baixa: {
        descricao: String(t.descricao).replace(/\s+/g, ' ').trim().slice(0, 80),
        fornecedor: t.fornecedor ? String(t.fornecedor).slice(0, 60) : null,
        valor,
        vencimento: t.vencimento ?? null,
        forma: a.forma,
        // A data fica fixa na proposta: autorizar depois da meia-noite não muda o dia que a pessoa viu.
        pagoEm: a.pagoEm ?? hoje,
        recorrente: !!t.recorrencia && t.recorrencia !== 'nenhuma',
        ...(versao ? { versao } : {}),
      },
    };
  }

  /**
   * Lote 10: a baixa pelo MESMO `FinanceiroService.pagar` da tela (uma vez só, pela troca condicional; ele lança a saída, cria a
   * próxima recorrente e audita), com o valor que a pessoa viu. O "feito" só com a conta paga E a saída no caixa.
   */
  private async aplicarBaixa(
    p: { id: string; tenantId: string },
    a: { tituloId?: string; baixa?: BaixaDeConta },
    e: EscopoDoMister,
    quem: string,
  ): Promise<{ feita: boolean; texto: string }> {
    const conferida = contasConferidasLigada();
    if (!(conferida ? this.contas : this.financeiro) || !a.tituloId || !a.baixa) return { feita: false, texto: 'o financeiro não está disponível agora. Nada foi lançado.' };
    const b = a.baixa;
    if (conferida) {
      const r = await this.contas!.baixaDitada(e, p, { tituloId: a.tituloId, versao: b.versao, pagoEm: b.pagoEm, forma: b.forma });
      return r.feita ? { feita: true, texto: textoDaBaixaFeita(b, null, 'Desfazer a baixa') } : r;
    }
    const centavos = Math.round(b.valor * 100);
    const [t] = linhas(await this.db.execute(sql`select status, valor::text as valor from titulo_financeiro where id = ${a.tituloId}::uuid and tenant_id = ${p.tenantId}::uuid`));
    if (!t || t.status !== 'aberto') return { feita: false, texto: TEXTOS_DAS_ACOES.contaNaoAberta };
    if (Math.round(Number(t.valor) * 100) !== centavos) return { feita: false, texto: TEXTOS_DAS_ACOES.contaMudouDeValor(reaisDaAcao(Number(t.valor))) };
    let proxima: string | null = null;
    try {
      const r: any = await this.financeiro!.pagar(p.tenantId, quem, e.nivel, a.tituloId, { data: b.pagoEm, forma: b.forma, valor: b.valor }, e.presa ?? null);
      proxima = r?.proximoVencimento ?? null;
    } catch (err: any) {
      const motivo = String(err?.response?.message ?? err?.message ?? 'o serviço recusou').slice(0, 200).replace(/[.\s]+$/, '');
      this.logger.warn(`a baixa da proposta ${p.id} foi recusada: ${motivo}`);
      return { feita: false, texto: TEXTOS_DAS_ACOES.contaRecusada(motivo) };
    }
    const [l] = linhas(
      await this.db.execute(sql`
        select t.status,
               (select count(*)::int from lancamento_caixa c
                 where c.tenant_id = t.tenant_id and c.titulo_id = t.id and c.tipo = 'saida' and c.estorno_de is null
                   and round(c.valor * 100) = ${centavos} and c.data = ${b.pagoEm}::date and c.criado_por_id = ${quem}::uuid) as lancados
          from titulo_financeiro t where t.id = ${a.tituloId}::uuid and t.tenant_id = ${p.tenantId}::uuid`),
    );
    if (l?.status !== 'pago' || !(Number(l?.lancados) > 0)) return { feita: false, texto: TEXTOS_DAS_ACOES.contaNaoFicou };
    return { feita: true, texto: textoDaBaixaFeita(b, proxima) };
  }

  /**
   * V7f: guarda o que o presidente informou, uma vez por toque. O "feito" só com a linha lida de volta. A auditoria registra o tipo,
   * nunca o valor: saldo e folha são só do presidente.
   */
  private async guardarDado(
    p: { id: string; tenantId: string },
    a: { acao: AcaoDeDadoInformado; centavos: number; dia: string; campanhaId?: string | null; toque?: string },
    nivel: string,
    quem: string,
  ): Promise<{ feita: boolean; texto: string }> {
    if (!a.toque) return { feita: false, texto: TEXTOS_DAS_ACOES.dadoNaoGuardou };
    try {
      const ficou = await gravarDadoInformado(this.db, {
        tenantId: p.tenantId,
        tipo: TIPO_DO_DADO[a.acao],
        centavos: a.centavos,
        dia: a.dia,
        quem,
        campanhaId: a.campanhaId ?? null,
        chave: `proposta:${p.id}:${a.toque}`,
      });
      if (!ficou) return { feita: false, texto: TEXTOS_DAS_ACOES.dadoNaoGuardou };
    } catch (err: any) {
      this.logger.error(`o dado da proposta ${p.id} não foi guardado: ${String(err?.message ?? err).slice(0, 200)}`, err?.stack);
      return { feita: false, texto: TEXTOS_DAS_ACOES.dadoNaoGuardou };
    }
    await this.auditoria
      ?.registrar({ tenantId: p.tenantId, atorId: quem, atorPerfil: nivel, tipo: 'mister', acao: 'mister_dado_informado', entidadeTipo: 'mister_proposta', entidadeId: p.id, origem: 'whatsapp', detalhe: { tipo: TIPO_DO_DADO[a.acao] } } as any)
      .catch(() => undefined);
    return { feita: true, texto: textoDoDadoGuardado(a.acao, a.dia) };
  }

  /** Lote 7: o item de estoque pelo nome (o da ficha ou o comercial), da empresa ou das lojas da pessoa. */
  private async acharItem(tenantId: string, dito: string, lojas: string[] | null): Promise<{ id: string; nome: string; unidadeId: string | null; unidade: string } | { erro: string }> {
    const achados = linhas(
      await this.db.execute(sql`
        select i.id::text as id, i.nome, i.unidade_id::text as "unidadeId", i.unidade_medida as unidade
          from item_estoque i
         where i.tenant_id = ${tenantId}::uuid and i.deleted_at is null
           ${lojas ? sql`and (i.unidade_id is null or i.unidade_id in (${sql.join(lojas.map((l) => sql`${l}::uuid`), sql`, `)}))` : sql``}
           and (i.nome ilike ${comoTexto(dito)} or i.nome_comercial ilike ${comoTexto(dito)})
         order by i.nome
         limit 6`),
    );
    return escolherUm(achados, dito, (a) => String(a.nome), TEXTOS_DAS_ACOES.itemNaoAchado, TEXTOS_DAS_ACOES.itensDemais, (a) => ({
      id: a.id,
      nome: String(a.nome),
      unidadeId: a.unidadeId ?? null,
      unidade: String(a.unidade ?? 'un'),
    }));
  }

  /** Lote 7: o saldo do item na loja, pela MESMA conta do `createMovimento`. */
  private async saldoDoItem(tenantId: string, itemId: string, unidadeId: string | null): Promise<number> {
    const [s] = linhas(
      await this.db.execute(sql`
        select coalesce(sum(case m.tipo when 'entrada' then m.quantidade when 'saida' then -m.quantidade else m.quantidade end), 0)::text as saldo
          from movimento_estoque m
         where m.tenant_id = ${tenantId}::uuid and m.item_id = ${itemId}::uuid
           ${unidadeId ? sql`and m.unidade_id = ${unidadeId}::uuid` : sql``}`),
    );
    return Math.round(Number(s?.saldo ?? 0) * 1000) / 1000;
  }

  /** Versão 10, C10c (mig 509): o ajuste "Imagem na conversa" da empresa. Sem o serviço, desligado (nasce desligado). */
  private async imagemNaEmpresa(tenantId: string): Promise<boolean> {
    if (!this.conversa) return false;
    return (await this.conversa.daEmpresa(tenantId)).imagemNaConversa === true;
  }

  /**
   * M6l: a imagem pelo DMS Graph (a porta única do Regem, `GraphImagemService`, que nunca lança). A chave é a proposta: repetir
   * não paga de novo. Só é "feito" com a imagem ENTREGUE na conversa de quem pediu.
   */
  private async gerarImagem(
    p: { id: string; tenantId: string; unidadeId?: string | null; autorizadaPor: string | null },
    a: { pedido: string; proporcao: ProporcaoDaImagem; numeros?: unknown; nivel?: unknown },
  ): Promise<{ feita: boolean; texto: string }> {
    if (!imagemLigada() || !this.imagens || !this.numero) return { feita: false, texto: 'a criação de imagem não está ligada. Nada foi gerado.' };
    // Versão 10, C10c: o pedido vale 30 minutos — se o presidente desligou o ajuste nesse meio-tempo, nada vai ao Graph (V83).
    if (!(await this.imagemNaEmpresa(p.tenantId))) return { feita: false, texto: TEXTOS_DAS_ACOES.imagemDesligadaAoGerar };
    // C10a: a chave leva a hora em que a proposta foi (re)feita. O "Gerar" tocado duas vezes é a mesma chave e não paga de
    // novo; o mesmo pedido proposto outra vez (o "gera de novo" depois de um número errado) gera OUTRA imagem — com a chave
    // só da proposta, o Graph devolvia a mesma imagem errada.
    const [prop] = linhas(await this.db.execute(sql`select (extract(epoch from criada_em) * 1000)::bigint::text as vez from mister_proposta where id = ${p.id}::uuid`));
    const chave = prop?.vez ? `mister:${p.id}:${prop.vez}` : `mister:${p.id}`;
    const r = await this.imagens.criarImagem(p.tenantId, { descricao: a.pedido, proporcao: a.proporcao, formato: 'jpeg', chave });
    if (!r.ok) return { feita: false, texto: r.mensagem.charAt(0).toLowerCase() + r.mensagem.slice(1) };
    const [v] = linhas(
      await this.db.execute(sql`
        select telefone from mister_vinculo
         where tenant_id = ${p.tenantId}::uuid and colaborador_id = ${p.autorizadaPor}::uuid and ligado_em is not null and telefone is not null`),
    );
    if (!v?.telefone) return { feita: false, texto: 'o seu WhatsApp não está mais ligado ao Mister. A imagem não foi enviada.' };
    // C10a: com número da loja no pedido, a imagem só vai à conversa se cada número estiver nela, sem valor a mais.
    const numeros = Array.isArray(a.numeros) ? a.numeros.filter((n): n is string => typeof n === 'string') : [];
    let conferencia = '';
    if (numeros.length) {
      const c = await this.conferirImagem(p, r.bytes, r.mimeType, a.pedido);
      await this.auditoria
        ?.registrar({
          tenantId: p.tenantId,
          atorId: p.autorizadaPor,
          atorPerfil: a.nivel === 'gerente' ? 'gerente' : 'presidente',
          tipo: 'mister',
          acao: ACAO_DA_CONFERENCIA,
          entidadeTipo: 'mister_proposta',
          entidadeId: p.id,
          origem: 'whatsapp',
          detalhe: { situacao: c?.situacao ?? 'nao_conferida', numeros, faltaram: c?.faltaram ?? [], sobraram: c?.sobraram ?? [] },
        } as any)
        .catch((err: any) => this.logger.warn(`a auditoria da conferência da imagem ${p.id} falhou — ${err?.message ?? err}`));
      if (c && c.situacao !== 'bateu') return { feita: false, texto: textoDaImagemErrada(c) };
      conferencia = c ? textoDaImagemConferida(numeros) : TEXTO_DA_IMAGEM_SEM_CONFERENCIA;
    } else {
      // Rodada 7, MIS-E-13 (ERR-656): sem número no pedido, a imagem também é conferida — valor que ninguém pediu sai com o aviso
      // (antes, ia sem conferência nenhuma). Não segura a imagem: o pedido não tinha número a errar.
      const c = await this.conferirImagem(p, r.bytes, r.mimeType, a.pedido);
      conferencia = !c ? TEXTO_DA_IMAGEM_SEM_CONFERENCIA : c.sobraram.length ? textoDaImagemComNumerosAMais(c.sobraram) : '';
    }
    try {
      await this.numero.enviarImagem(v.telefone, r.bytes, '', r.mimeType);
    } catch (err: any) {
      this.logger.warn(`a imagem da proposta ${p.id} não saiu pelo WhatsApp: ${String(err?.message ?? err).slice(0, 200)}`);
      return { feita: false, texto: 'a imagem foi gerada, mas não consegui mandar por aqui. Peça de novo.' };
    }
    const franquia = r.franquia ? ` São ${r.franquia.usados} de ${r.franquia.total} imagens neste mês.` : '';
    return { feita: true, texto: `A imagem está logo acima.${conferencia ? ` ${conferencia}` : ''}${franquia} Para mudar, me diga o que trocar.` };
  }

  /**
   * C10a: a IA da empresa (a mesma que lê as fotos) transcreve os números da imagem gerada, e o código compara com o pedido.
   * Null = não conferiu (sem a IA, prazo, recusa, fora do formato): a imagem vai com o aviso de conferir. Nunca lança.
   */
  private async conferirImagem({ tenantId, unidadeId }: { tenantId: string; unidadeId?: string | null }, bytes: Buffer, mime: string, pedido: string): Promise<ConferenciaDaImagem | null> {
    if (!this.ia) return null;
    try {
      if (!(await this.ia.temAcesso(tenantId))) return null;
      const r = await this.ia.pedir(tenantId, {
        recurso: RECURSO_DA_CONFERENCIA_DA_IMAGEM,
        unidadeId,
        modelo: MODELO_DA_CONFERENCIA_DA_IMAGEM,
        maxTokens: MAX_TOKENS_DA_CONFERENCIA,
        system: instrucoesDaConferencia(),
        messages: [{ role: 'user', content: [{ type: 'image', source: { type: 'base64', media_type: mime, data: bytes.toString('base64') } }, { type: 'text', text: 'Transcreva os números desta imagem no formato pedido.' }] }],
        prazoMs: PRAZO_DA_CONFERENCIA_MS,
      });
      if (r.recusou || r.parou === 'max_tokens') return null;
      const lida = lerConferencia(r.texto);
      if (!lida) this.logger.warn('a conferência da imagem voltou fora do formato');
      return lida ? conferirNumeros(pedido, lida) : null;
    } catch (err: any) {
      this.logger.warn(`a conferência da imagem não rodou: ${String(err?.motivo ?? err?.message ?? err).slice(0, 160)}`);
      return null;
    }
  }

  // ───────────────────────────── executar ─────────────────────────────

  /**
   * Executa a ação autorizada pelo MESMO serviço da tela, com a permissão conferida de novo (o perfil pode ter mudado desde a
   * pergunta) e confere o efeito pelo estado que ficou. Devolve o desfecho; quem grava "feita"/"não deu" e avisa a pessoa é
   * o serviço das propostas.
   */
  async executar(p: { id: string; tenantId: string; unidadeId: string | null; procedimento: string; parametros: any; autorizadaPor: string | null; respondidaEm?: unknown }): Promise<{ feita: boolean; texto: string; mais?: MaisDoFeito; esperar?: boolean }> {
    if (!ehAcaoDoMister(p.procedimento)) return { feita: false, texto: 'essa ação não existe mais. Nada foi feito.' };
    const quem = p.autorizadaPor;
    if (!quem || quem !== String(p.parametros?.colaboradorId ?? '')) return { feita: false, texto: 'a ação só vale com o "Autorizar" de quem pediu. Nada foi feito.' };
    const e = await this.ferramentas.escopoDaTela(p.tenantId, quem);
    const def = ACOES[p.procedimento];
    // V7f: o perfil pode ter mudado entre a pergunta e o toque.
    if (def.soPresidente && (!e || e.nivel !== 'presidente' || e.presa)) return { feita: false, texto: 'só o presidente da empresa guarda esse dado. Nada foi gravado.' };
    if (ehAcaoFiscal(p.procedimento) && (!e || !podeFazer(e, def))) return { feita: false, texto: 'corrigir os códigos fiscais e mandar ao contador é só do presidente. Nada foi feito.' };
    if (ehAcaoDaConciliacao(p.procedimento) && (!e || !podeFazer(e, def))) return { feita: false, texto: 'aceitar a diferença e fechar o mês é só do presidente. Nada foi feito.' };
    if (ehAcaoDoGoverno(p.procedimento) && (!e || !podeFazer(e, def))) return { feita: false, texto: 'as certidões, as caixas do governo e o Diário são só do presidente. Nada foi feito.' };
    if (ehAcaoDosDados(p.procedimento) && (!e || !podeFazer(e, def))) return { feita: false, texto: TEXTOS_DOS_DADOS_NO_MISTER.semAcesso };
    if (ehAcaoDosPrazos(p.procedimento) && (!e || !podeFazer(e, def))) return { feita: false, texto: 'o seu perfil não dá mais acesso a isto nos prazos da equipe. Nada foi feito.' };
    if (ehAcaoDaSaude(p.procedimento) && (!e || !podeFazer(e, def))) return { feita: false, texto: TEXTOS_DA_SAUDE_NO_MISTER.perdeuOAcesso };
    if (ehAcaoDaFiscalizacao(p.procedimento) && (!e || !podeFazer(e, def))) return { feita: false, texto: TEXTOS_DA_FISCALIZACAO_NO_MISTER.perdeuOAcesso };
    if (ehAcaoDaManutencao(p.procedimento) && (!e || !podeFazer(e, def))) return { feita: false, texto: TEXTOS_DA_MANUTENCAO_NO_MISTER.semAcesso };
    if (ehAcaoDoPacote(p.procedimento) && (!e || !podeFazer(e, def))) return { feita: false, texto: TEXTOS_DO_PACOTE_NO_MISTER.perdeuOAcesso };
    if (ehAcaoDoSalao(p.procedimento) && (!e || !podeFazer(e, def))) return { feita: false, texto: TEXTOS_DO_SALAO_NO_MISTER.perdeuOAcesso };
    if (ehAcaoDaPeca(p.procedimento) && (!e || !podeFazer(e, def))) return { feita: false, texto: TEXTOS_DAS_PECAS.perdeuOAcesso };
    if (ehAcaoDosAplicativos(p.procedimento) && (!e || !podeFazer(e, def))) return { feita: false, texto: TEXTOS_DOS_APLICATIVOS_NO_MISTER.perdeuOAcesso };
    if (ehAcaoDaReputacao(p.procedimento) && (!e || !podeFazer(e, def))) return { feita: false, texto: TEXTOS_DA_REPUTACAO_NO_MISTER.perdeuOAcesso };
    if (!e || !podeFazer(e, def)) return { feita: false, texto: `o seu perfil no Regem não permite mais ${def.nome}. Nada foi feito.` };
    // Rodada 7, MIS-D-09 (ERR-655): a LOJA também é conferida de novo. O gerente que mudou de loja (ou ficou sem loja) entre a
    // pergunta e o toque não faz mais na loja antiga — e a pessoa que vai à tela é montada com a loja DELA agora, não a da
    // proposta (antes, a da proposta anulava a conferência de loja dos serviços).
    if (e.nivel !== 'presidente' && !e.lojaUnica && (e.semLoja || (e.presa && p.unidadeId && p.unidadeId !== e.presa))) {
      return { feita: false, texto: 'esta ação era de uma loja que não é mais a sua. Nada foi feito.' };
    }
    const parametros = p.parametros as ParametrosDaAcao & { pedidoId?: string; pedido?: string; instanciaId?: string; titulo?: string; produtoId?: string; nome?: string };
    const user: AuthUser = { tenantId: p.tenantId, colaboradorId: quem, categoria: e.nivel, unidadeId: e.nivel === 'presidente' ? null : (e.presa ?? p.unidadeId ?? null), nome: e.nome ?? null } as AuthUser;
    const motivo = (err: any) => String(err?.response?.message ?? err?.message ?? 'o serviço recusou').slice(0, 240);
    // M6l e lote 7 cuidam da própria falha: o `catch` abaixo confere pedido, canal e tarefa, que aqui não existem.
    if (parametros.acao === 'criar_imagem') {
      return this.gerarImagem(p, parametros).catch((err: any) => {
        this.logger.error(`a imagem da proposta ${p.id} falhou: ${String(err?.message ?? err).slice(0, 200)}`, err?.stack);
        return { feita: false, texto: 'não consegui gerar a imagem agora. Tente de novo.' };
      });
    }
    if (parametros.acao === 'movimentar_estoque') return this.lancarEstoque(p, parametros as any, user);
    if (parametros.acao === 'mudar_preco') return this.aplicarPreco(p, parametros as any, { id: quem, perfil: e.nivel }, user);
    if (parametros.acao === 'mudar_horario') return this.aplicarHorario(p, parametros as any, { id: quem, perfil: e.nivel });
    if (parametros.acao === 'pagar_conta') return this.aplicarBaixa(p, parametros as any, e, quem);
    if (ehDadoInformado(parametros.acao)) return this.guardarDado(p, parametros as any, e.nivel, quem);
    // Fiscal do restaurante (FR4): o serviço da tela lê a proposta autorizada e faz só o que ela mostrou.
    if (ehAcaoFiscal(parametros.acao)) {
      if (!this.fiscal) return { feita: false, texto: 'a conferência fiscal não está disponível agora. Nada foi feito.' };
      return this.fiscal.executar(p, e);
    }
    // Vencimentos, fase V2: o papel da foto e o "Estou resolvendo", pelo MESMO serviço da tela (a régua do VD-2 fica lá).
    if (ehAcaoDoPapel(parametros.acao)) {
      if (!this.papeis) return { feita: false, texto: 'os vencimentos não estão disponíveis agora. Nada foi feito.' };
      return this.papeis.executar(p, e);
    }
    // Notas de compra (N3): a resposta à SEFAZ pelo MESMO serviço da tela, que confere de novo a proposta autorizada e a versão.
    if (ehAcaoDaNota(parametros.acao)) {
      if (!this.notas) return { feita: false, texto: 'as notas de compra não estão disponíveis agora. Nada foi enviado à SEFAZ.' };
      return this.notas.executar(p, e);
    }
    // Conciliação (CN5): o serviço da tela lê a proposta autorizada e faz só o que ela mostrou.
    if (ehAcaoDaConciliacao(parametros.acao)) {
      if (!this.recebiveis) return { feita: false, texto: 'a conciliação não está disponível agora. Nada foi feito.' };
      return this.recebiveis.executar(p, e);
    }
    // Certidões e caixas do governo (G3): o serviço da tela lê a proposta autorizada e faz só o que ela mostrou.
    if (ehAcaoDoGoverno(parametros.acao)) {
      if (!this.governo) return { feita: false, texto: 'as certidões e as caixas do governo não estão disponíveis agora. Nada foi feito.' };
      return this.governo.executar(p, e);
    }
    // Dados pessoais e câmeras da loja (CD4): o pedido ou o caso que a mensagem mostrou, pelo serviço da tela.
    if (ehAcaoDosDados(parametros.acao)) {
      if (!this.dadosDaLoja) return { feita: false, texto: TEXTOS_DOS_DADOS_NO_MISTER.desligado };
      return this.dadosDaLoja.executar(p, e);
    }
    // Prazos das pessoas e gorjeta do mês (D5): o que a mensagem mostrou, com a versão que ela viu.
    if (ehAcaoDosPrazos(parametros.acao)) {
      if (!this.prazos) return { feita: false, texto: 'os prazos da equipe não estão disponíveis agora. Nada foi feito.' };
      return this.prazos.executar(p, e);
    }
    // Saúde e segurança do trabalho (SS4): o que a mensagem mostrou, pelo serviço da tela.
    if (ehAcaoDaSaude(parametros.acao)) {
      if (!this.saude) return { feita: false, texto: TEXTOS_DA_SAUDE_NO_MISTER.desligado };
      return this.saude.executar(p, e);
    }
    // Quando o fiscal chega (QF4): o que a mensagem mostrou, pelo serviço da tela.
    if (ehAcaoDaFiscalizacao(parametros.acao)) {
      if (!this.fiscalizacao) return { feita: false, texto: TEXTOS_DA_FISCALIZACAO_NO_MISTER.desligado };
      return this.fiscalizacao.executar(p, e);
    }
    // Segurança dos alimentos (S5): o serviço da tela grava o que a proposta autorizada mostrou, e confere tudo de novo.
    if (ehAcaoDaCozinha(parametros.acao)) {
      if (!this.cozinha) return { feita: false, texto: 'a segurança dos alimentos não está disponível agora. Nada foi feito.' };
      return this.cozinha.executar(p, e);
    }
    // Manutenção preventiva (M4): o que a mensagem mostrou, pelo serviço da tela.
    if (ehAcaoDaManutencao(parametros.acao)) {
      if (!this.manutencao) return { feita: false, texto: TEXTOS_DA_MANUTENCAO_NO_MISTER.desligado };
      return this.manutencao.executar(p, e);
    }
    // Pacote do contador (P5): o que a mensagem mostrou, com a versão que ela viu.
    if (ehAcaoDoPacote(parametros.acao)) {
      if (!this.pacote) return { feita: false, texto: TEXTOS_DO_PACOTE_NO_MISTER.desligado };
      return this.pacote.executar(p, e);
    }
    // As avaliações e quem teve problema (RC5): o que a mensagem mostrou, pelo serviço da tela.
    if (ehAcaoDaReputacao(parametros.acao)) {
      if (!this.reputacao) return { feita: false, texto: TEXTOS_DA_REPUTACAO_NO_MISTER.desligado };
      return this.reputacao.executar(p, e);
    }
    // Caixa dos próximos dias (CX5): a retirada que a mensagem mostrou, pelo serviço da tela.
    if (ehAcaoDaRetirada(parametros.acao)) {
      if (!this.previsaoDoCaixa) return { feita: false, texto: TEXTOS_DA_RETIRADA.desligado };
      return this.previsaoDoCaixa.executar(p, e);
    }
    // Campanhas e vagas (CV5): o que a mensagem mostrou, pelos serviços das telas. A ficha muda porque foi a pessoa que chamou.
    if (ehDeCampanhaOuVaga(parametros.acao)) {
      if (!this.campanhasEVagas) return { feita: false, texto: TEXTOS_DE_CAMPANHA_E_VAGA.desligado };
      return this.campanhasEVagas.executar(p, e);
    }
    // Regras do salão e treino da equipe (ST5): o que a mensagem mostrou, pelo serviço da tela.
    if (ehAcaoDoSalao(parametros.acao)) {
      if (!this.salao) return { feita: false, texto: TEXTOS_DO_SALAO_NO_MISTER.desligado };
      return this.salao.executar(p, e);
    }
    // As peças da pasta `pecas`: o que a mensagem mostrou, pelo serviço da tela.
    if (ehAcaoDaPeca(parametros.acao)) {
      if (!this.pecas) return { feita: false, texto: TEXTOS_DAS_PECAS.desligado };
      return this.pecas.executar(p, e);
    }
    // As lojas nos aplicativos (AP5): o que a mensagem mostrou, pelo serviço da tela. Com `esperar`, o aplicativo ainda não mostrou a mudança.
    if (ehAcaoDosAplicativos(parametros.acao)) {
      if (!this.aplicativos) return { feita: false, texto: TEXTOS_DOS_APLICATIVOS_NO_MISTER.desligado };
      return this.aplicativos.executar(p, e);
    }
    if (ehCadastro(parametros.acao)) return this.aplicarCadastro(p, parametros as any, e, quem);
    if (ehDaLoja(parametros.acao)) return this.aplicarDaLoja(p, parametros as any, e, quem);
    if (parametros.acao === 'classificar_banco') return this.aplicarClassificacao(p, parametros as any, e, quem);
    if (parametros.acao === 'contar_estoque') return this.aplicarContagem(p, parametros as any, quem);
    if (parametros.acao === 'fechar_caixa' || parametros.acao === 'sangria') return this.aplicarCaixa(p, parametros as any, e, quem);
    if (parametros.acao === 'pagar_entregador') return this.aplicarEntregador(p, parametros as any, quem);
    if (parametros.acao === 'incluir_marcacao' || parametros.acao === 'desconsiderar_marcacao') return this.aplicarPonto(p, parametros as any, e, quem);
    if (parametros.acao === 'pedido_enviado') return this.aplicarEnvio(p, parametros as any, quem);
    if (parametros.acao === 'informar_validade') return this.aplicarValidade(p, parametros as any, quem);
    if (parametros.acao === 'mudar_previsao') return this.aplicarPrevisao(p, parametros as any, quem);
    if (parametros.acao === 'criar_categoria' || parametros.acao === 'criar_produto' || parametros.acao === 'promocao_do_produto') return this.aplicarCardapio(p, parametros as any, e, quem);
    if (parametros.acao === 'pausar_campanha' || parametros.acao === 'repetir_campanha') return this.aplicarCampanha(p, parametros as any, quem);
    try {
      if (parametros.acao === 'pausar_canal' || parametros.acao === 'reabrir_canal') {
        if (!this.pausa) return { feita: false, texto: 'a pausa dos canais não está disponível agora. Nada foi feito.' };
        if (parametros.acao === 'pausar_canal') {
          await this.pausa.pausar(user, p.unidadeId, {
            canais: parametros.canais,
            motivo: parametros.motivo,
            motivoTexto: parametros.motivoTexto,
            tempo: parametros.minutos !== null ? { minutos: parametros.minutos } : { ate: parametros.ate },
            tempo99: parametros.fimDoDia ? { fimDoDia: true } : { minutos: parametros.minutos },
          } as any);
        } else {
          for (const canal of parametros.canais) await this.pausa.reabrir(user, p.unidadeId, canal);
        }
        return await this.conferirCanais(p.tenantId, p.unidadeId, parametros.canais, parametros.acao === 'pausar_canal');
      }
      if (parametros.acao === 'concluir_tarefa') {
        // Lote 2: o MESMO `concluir` da tela (a regra do motivo e da foto é dele) e a MESMA auditoria do controller.
        if (!this.tarefas) return { feita: false, texto: 'as tarefas não estão disponíveis agora. Nada foi feito.' };
        const id = String(parametros.instanciaId ?? '');
        await this.tarefas.concluir(p.tenantId, id, { estado: parametros.estado, motivo: parametros.justificativa ?? undefined } as any, quem);
        await this.auditoria
          ?.registrar({ tenantId: p.tenantId, atorId: quem, atorPerfil: e.nivel, tipo: 'checklist', acao: 'concluiu_tarefa', entidadeTipo: 'tarefa_instancia', entidadeId: id, detalhe: { estado: parametros.estado }, origem: 'whatsapp' } as any)
          .catch(() => undefined);
        return await this.conferirTarefa(p.tenantId, id, parametros.estado, String(parametros.titulo ?? parametros.tarefa));
      }
      if (parametros.acao === 'criar_tarefa') {
        // Lote 3: as DUAS etapas da tela ("Nova tarefa"): a definição (`TarefaDefService.create`, com quem criou) e a tarefa
        // de hoje (`TarefaInstanciaService.instanciar`, com o responsável, se dito — senão o escalado ou em aberto).
        if (!this.defs || !this.tarefas) return { feita: false, texto: 'as tarefas não estão disponíveis agora. Nada foi feito.' };
        const x = parametros as any;
        const def: any = await this.defs.create(
          p.tenantId,
          { unidadeId: p.unidadeId, titulo: x.titulo, funcaoId: x.funcaoId, ...(x.horario ? { horario: x.horario } : {}), origem: 'avulsa' } as any,
          { id: quem, nivel: e.nivel },
        );
        const criada: any = await this.tarefas.instanciar(p.tenantId, { tarefaDefId: def.id, data: hojeISO(), ...(x.responsavelId ? { colaboradorResolvidoId: x.responsavelId } : {}) } as any);
        return await this.conferirTarefaCriada(p.tenantId, String(def.id), String(x.titulo), criada?.treino?.porque);
      }
      if (parametros.acao === 'pausar_produto' || parametros.acao === 'reativar_produto') {
        // Lote 2: a MESMA pausa por canal da tela (`ProdutoService.pausaDoCanal`, que audita), um canal por vez.
        if (!this.produtos) return { feita: false, texto: 'o cadastro dos produtos não está disponível agora. Nada foi feito.' };
        const pausado = parametros.acao === 'pausar_produto';
        const canais = (parametros.canais ?? ['regem']) as CanalDoProduto[];
        for (const canal of canais) await this.produtos.pausaDoCanal(p.tenantId, String(parametros.produtoId ?? ''), canal, pausado, { id: quem, perfil: e.nivel }, p.unidadeId);
        return await this.conferirProduto(p.tenantId, String(parametros.produtoId ?? ''), canais, pausado, String(parametros.nome ?? parametros.produto), p.unidadeId);
      }
      if (!this.delivery) return { feita: false, texto: 'o painel do Delivery não está disponível agora. Nada foi feito.' };
      const pedidoId = String(parametros.pedidoId ?? '');
      const pedido = String(parametros.pedido ?? 'do Mister');
      if (parametros.acao === 'aceitar_pedido') await this.delivery.aceitar(p.tenantId, quem, pedidoId);
      else if (parametros.acao === 'pedido_pronto') await this.delivery.avancar(p.tenantId, pedidoId, { de: 'confirmado' });
      else await this.delivery.despachar(p.tenantId, pedidoId);
      return await this.conferirPedido(p.tenantId, pedidoId, parametros.acao, pedido);
    } catch (err: any) {
      // A recusa do serviço (outra pessoa já mexeu, o canal não está disponível) vem antes de mudar o que ele recusa. Se o
      // efeito apareceu mesmo assim, a conferência diz o que foi FEITO.
      const depois =
        parametros.acao === 'pausar_canal' || parametros.acao === 'reabrir_canal'
          ? await this.conferirCanais(p.tenantId, p.unidadeId, parametros.canais, parametros.acao === 'pausar_canal')
          : parametros.acao === 'criar_tarefa'
            ? { feita: false, texto: '' } // a recusa da criação vem antes de gravar: o motivo dela é o desfecho
            : parametros.acao === 'concluir_tarefa'
            ? await this.conferirTarefa(p.tenantId, String(parametros.instanciaId ?? ''), parametros.estado, String(parametros.titulo ?? parametros.tarefa))
            : parametros.acao === 'pausar_produto' || parametros.acao === 'reativar_produto'
              ? await this.conferirProduto(p.tenantId, String(parametros.produtoId ?? ''), (parametros.canais ?? ['regem']) as CanalDoProduto[], parametros.acao === 'pausar_produto', String(parametros.nome ?? parametros.produto), p.unidadeId)
              : await this.conferirPedido(p.tenantId, String(parametros.pedidoId ?? ''), parametros.acao as AcaoDePedido, String(parametros.pedido ?? ''));
      if (depois.feita) return depois;
      return { feita: false, texto: TEXTOS_DAS_ACOES.recusado(motivo(err)) };
    } finally {
      await this.auditoria
        ?.registrar({ tenantId: p.tenantId, atorId: quem, atorPerfil: e.nivel, tipo: 'mister', acao: 'mister_acao', entidadeTipo: 'mister_proposta', entidadeId: p.id, origem: 'whatsapp', detalhe: { acao: p.procedimento } } as any)
        .catch(() => undefined);
    }
  }

  /** Os canais ficaram como a ação pediu? (a pausa que vale agora, da loja ou da empresa toda). */
  private async conferirCanais(tenantId: string, unidadeId: string | null, canais: CanalDaPausa[], pausados: boolean): Promise<{ feita: boolean; texto: string }> {
    const estado: { canal: CanalDaPausa; ate: Date | null }[] = [];
    for (const c of canais) {
      const v: any = await pausaVigenteDoCanal(this.db, tenantId, unidadeId, c);
      estado.push({ canal: c, ate: v?.ate ? new Date(v.ate) : null });
    }
    const certos = estado.filter((x) => (pausados ? !!x.ate : !x.ate));
    if (certos.length !== canais.length) {
      const faltam = estado.filter((x) => !certos.includes(x)).map((x) => x.canal);
      return { feita: false, texto: `${nomesDosCanais(faltam)} não ficou(aram) ${pausados ? 'pausado(s)' : 'aberto(s)'}. Confira no painel do Delivery.` };
    }
    if (!pausados) return { feita: true, texto: TEXTOS_DAS_ACOES.reaberto(nomesDosCanais(canais)) };
    const voltas = estado.map((x) => `${nomesDosCanais([x.canal])} até as ${horaNoFuso(x.ate!)}`).join('; ');
    return { feita: true, texto: `${TEXTOS_DAS_ACOES.pausado(nomesDosCanais(canais))} (${voltas}).` };
  }

  /** Lote 3: a tarefa nova está na lista de hoje? */
  private async conferirTarefaCriada(tenantId: string, defId: string, titulo: string, semDono?: string): Promise<{ feita: boolean; texto: string }> {
    const [r] = linhas(
      await this.db.execute(sql`
        select 1 as ok from tarefa_instancia
         where tenant_id = ${tenantId}::uuid and tarefa_def_id = ${defId}::uuid and data = ${hojeISO()}::date and deleted_at is null`),
    );
    if (!r) return { feita: false, texto: TEXTOS_DAS_ACOES.tarefaNaoCriada(titulo) };
    return { feita: true, texto: [TEXTOS_DAS_ACOES.tarefaCriada(titulo), ...(semDono ? [TEXTOS_DAS_ACOES.tarefaSemDono(semDono)] : [])].join(' ') };
  }

  /** Lote 2: a tarefa ficou na situação pedida? */
  private async conferirTarefa(tenantId: string, id: string, estado: string, titulo: string): Promise<{ feita: boolean; texto: string }> {
    const [r] = linhas(await this.db.execute(sql`select estado from tarefa_instancia where id = ${id}::uuid and tenant_id = ${tenantId}::uuid`));
    if (!r) return { feita: false, texto: 'a tarefa não foi encontrada. Nada foi feito.' };
    if (String(r.estado) === estado) return { feita: true, texto: TEXTOS_DAS_ACOES.tarefaFeita(titulo, nomeDoEstadoDaTarefa(estado)) };
    return { feita: false, texto: TEXTOS_DAS_ACOES.tarefaNaoFicou(titulo, nomeDoEstadoDaTarefa(String(r.estado))) };
  }

  /** Lote 2: o produto ficou pausado (ou no ar) em CADA canal pedido? */
  private async conferirProduto(tenantId: string, id: string, canais: CanalDoProduto[], pausado: boolean, nome: string, unidadeId: string | null): Promise<{ feita: boolean; texto: string }> {
    const [r] = linhas(
      await this.db.execute(sql`
        select coalesce(disponivel_balcao, true) as "disponivelBalcao", coalesce(disponivel_cardapio, true) as "disponivelCardapio",
               coalesce(canais_pausados, '[]'::jsonb) as "canaisPausados"
          from produto where id = ${id}::uuid and tenant_id = ${tenantId}::uuid and deleted_at is null`),
    );
    if (!r) return { feita: false, texto: 'o produto não foi encontrado. Nada foi feito.' };
    // Tirado de venda: os canais podem estar ligados no cadastro e ele continua fora de venda — só o PIN o devolve, e nunca por aqui.
    // Fora de venda só em outra loja, a pausa saiu para as demais, e a resposta diz onde ele segue fora.
    const preso = pausado ? undefined : (await ondeEstaTravado(this.db, tenantId, [id])).get(id.toLowerCase());
    if (preso && travaValeAqui(preso, unidadeId)) return { feita: false, texto: fraseForaDeVenda([{ nome }], emQueLojas(preso)) };
    const segue = preso ? ` Ele segue fora de venda ${emQueLojas(preso)}.` : '';
    const certos = produtoFicou({ disponivelBalcao: r.disponivelBalcao === true, disponivelCardapio: r.disponivelCardapio === true, canaisPausados: Array.isArray(r.canaisPausados) ? r.canaisPausados : [] }, canais, pausado);
    if (certos.length === canais.length) return { feita: true, texto: TEXTOS_DAS_ACOES.produtoFeito(nome, pausado, ondeOProduto(canais)) + segue };
    return { feita: false, texto: TEXTOS_DAS_ACOES.produtoNaoFicou(nome, ondeOProduto(canais.filter((c) => !certos.includes(c)))) };
  }

  /** O pedido andou para a situação de depois da ação? */
  private async conferirPedido(tenantId: string, pedidoId: string, acao: AcaoDePedido, pedido: string): Promise<{ feita: boolean; texto: string }> {
    const [r] = linhas(await this.db.execute(sql`select status from pedido_externo where id = ${pedidoId}::uuid and tenant_id = ${tenantId}::uuid`));
    if (!r) return { feita: false, texto: 'o pedido não foi encontrado. Nada foi feito.' };
    if (pedidoAndou(acao, String(r.status))) return { feita: true, texto: TEXTOS_DAS_ACOES.pedidoFeito(acao, pedido) };
    return { feita: false, texto: TEXTOS_DAS_ACOES.naoAndou(pedido, NOME_DA_SITUACAO[String(r.status)] ?? String(r.status)) };
  }
}
