import { Inject, Injectable, Logger, OnModuleInit, Optional } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { Cron, CronExpression } from '@nestjs/schedule';
import { DiasEspeciaisService } from '../cardapio/dias-especiais.service';
import { notasSefazDisponivel } from '../notas-compra/notas-compra.regras';
import { NotasCompraService } from '../notas-compra/notas-compra.service';
import { PontoOficialLeituraService } from '../ponto-oficial/ponto-oficial-leitura.service';
import { MARCA_DO_PONTO_OFICIAL } from '../../common/ponto-na-secullum';
import { MisterTarefasService } from './mister-tarefas.service';
import { MisterRegrasService } from './mister-regras.service';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { sql } from 'drizzle-orm';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { semAsQueEsperamOComprovante } from '../../common/contas-conferidas';
import { EDGE_JANELA_MIN } from '../../common/edge-ativo';
import { type EmailPronto, type ResultadoDoEmail, emailADiretoria, enderecoDoConsole } from '../../common/email-a-diretoria';
import { uuidDeChave } from '../../common/id-deterministico';
import { ehServidorLocal } from '../../common/modo';
import { sqlUnidadeOuRede } from '../../common/filtro-unidade';
import { sqlEsperaOPagamentoOnline } from '../delivery/deve-materializar';
import { perfilPadrao, podeAcessar } from '../../auth/permissoes';
import { MAX_TENTATIVAS_CONSULTA_DA_NOTA } from '../fiscal/fiscal.service';
import { AlertaKdsService } from '../kds/alerta-kds.service';
import { ModuloService } from '../modulo/modulo.service';
import { PREPARO_DA_ENCOMENDA_MIN, linhasDoJeito, marketingNoMister } from './mister-agente.regras';
import { FUSO_SQL } from '../../common/fuso-sql';
import { dataNoFuso, dataNoFusoDaLoja, somarDias } from '../../common/data';
import { MisterAvisosConfigService } from './mister-avisos-config.service';
import {
  AVISOS_DA_DISTRIBUICAO,
  AVISOS_DE_SEGURANCA,
  TELEFONE_LIGADO_ABERTO_H,
  ACESSO_ENCERRADO_ABERTO_H,
  PIN_DE_APROVACAO_ABERTO_H,
  situacaoDoPinDeAprovacao,
  situacaoDoAcessoEncerrado,
  botoesDoTelefoneLigado,
  ehAvisoDeSeguranca,
  situacaoDoTelefoneLigado,
  Destino,
  MARCOS_DO_CERTIFICADO,
  PEDIDO_PARADO_JANELA_H,
  RELATORIO_NAO_SAIU_DIAS,
  RELATORIO_NAO_SAIU_H,
  SEGREDO_ABERTO_H,
  TIPOS_DA_DISTRIBUICAO,
  ehAvisoDaDistribuicao,
  situacaoDoRelatorioQueNaoSaiu,
  situacaoDoSegredo,
  situacaoDaEnxurrada,
  RegraDoAviso,
  TEMPOS_DO_PEDIDO_PARADO,
  Situacao,
  TipoDeAviso,
  dentroDaJanelaDoWhatsapp,
  deveEscalar,
  mudouDeMarco,
  situacaoDa99SemLogin,
  situacaoDaChave,
  situacaoDaSenhaDaSecullum,
  botoesDaSenhaDaSecullum,
  situacaoDaNotaSemResposta,
  situacaoDoCaixa,
  situacaoDoCertificadoDaLoja,
  emailDoChatQueNaoEnvia,
  situacaoDoChatMudo,
  situacaoDoChatQueNaoEnvia,
  situacaoDoChatSemResposta,
  situacaoDoIfoodSemResposta,
  situacaoDoPedidoParado,
  situacaoDoVigia,
  textoDoAviso,
  textoDoDesfecho,
  textoDoLembrete,
  avisosLigados,
  ANTECEDENCIAS_DO_BOLETO,
  BOLETO_VENCIDO_ATE_DIAS,
  boletoNoPrazoDoAviso,
  botoesDoAvisoDoBoleto,
  diaDoAvisoDoBoleto,
  situacaoDoBoleto,
  situacaoDaValidadePendente,
  situacaoDoPedidoAtrasado,
  diaDoAvisoDeAtraso,
  botoesDoPedidoAtrasado,
  botoesDoServidorSemSinal,
  OFERTA_DA_PAUSA,
  lerBotaoDoPedidoAtrasado,
  PREFIXO_DO_PEDIDO_ATRASADO,
  DIAS_DO_AVISO_DO_FERIADO,
  PREFIXO_DO_FERIADO,
  TEXTOS_DO_FERIADO,
  botoesDoFeriado,
  diaDoAvisoDoFeriado,
  lerBotaoDoFeriado,
  situacaoDoFeriadoChegando,
  TEXTOS_DO_PEDIDO_ATRASADO,
  HORA_DO_AVISO_DO_BOLETO,
  TurnoDoPonto,
  pontoNoTempoDoAviso,
  situacoesDoPonto,
  FRANQUIA_AVISA_EM,
  GastoDoMes,
  chaveDaFranquia,
  situacaoDaFranquia,
  situacaoDoGasto,
  valoresQueAvisam,
  TIPOS_DO_MARKETING,
  ehAvisoDoMarketing,
  FichaDoAviso,
  HORAS_DO_AVISO_DA_PRE_ENTREVISTA,
  HORAS_DO_AVISO_DE_PESSOA,
  naHoraDosAvisosDeCandidato,
  situacaoDaPreEntrevistaConcluida,
  situacaoDoCandidatoQuerPessoa,
  situacaoDoTurnoEmAberto,
  situacaoDoTurnoSemGente,
} from './mister-avisos.regras';
import { CONVITE_ENVIADO, FAZENDO_NO_TOQUE, NAO_SAIU_SEM_FALHA } from './mister-relatorios.regras';
import {
  AvisoDoMarketingAberto,
  MarketingParaOsAvisos,
  TIPOS_DO_LIAME,
  chaveDoAvisoDoLiame,
  recebeOAvisoDoMarketing,
  situacoesDoMarketingNaVolta,
} from './mister-avisos-marketing';
import { AJUSTES_DO_MARKETING_PADRAO, lerAjustesDoMarketing, lerMarketingParaAvisos } from './mister-marketing.leitura';
import { projecaoDoMes } from '../whatsapp/whatsapp-gasto';
import { MisterEntradaService, QuemTocou } from './mister-entrada.service';
import { MODELO_DO_AVISO, MODELO_DO_OBRIGATORIO, ModeloDoMister, parametrosDoAviso } from './mister-modelos';
import { FalhaDoEnvioDoMister, MisterNumeroService } from './mister-numero.service';
import { MisterPropostasService } from './mister-propostas.service';
import { ehAvisoObrigatorio, MOTIVO_NA_TRILHA, SoNaTela } from './mister-travas';
import { MisterTravasService } from './mister-travas.service';
import { ESPERA_O_RESUMO, temResumoLigado } from './mister-resolvidos';
import { pessoaVale } from './mister-vinculo.service';
import { botoesDoPlanoAcabando } from './mister-pedido-plano';
import { PontoService } from '../ponto/ponto.service';
import { lerRotinaDaLoja } from './mister-rotina-da-loja.leitura';
import { reabrirCalados, situacoesDoCanalPausado } from './mister-canal-pausado';
import { MAIOR_ANTECEDENCIA_DIAS, TIPOS_DE_VENCIMENTO, situacaoDoVencimento, situacoesDasDatas, vencimentoPodeIrA, type PapelComDatas } from './mister-avisos-vencimentos';
import { AJUSTES_PADRAO, TIPOS_COM_FICHA, consumoDoTipo, leitorLigado } from '../vencimentos/leitor/leitor.regras';
import { datasQueValem, juntarOAditivo, semOsAditivos } from '../vencimentos/leitor/leitor.sql';
import { ContasParaAvisarService } from '../contas-a-pagar/contas-para-avisar.service';
import { TIPOS_DAS_CONTAS, botoesDoAvisoDasContas, contaPelaConexao, contaPodeIrA, ehAvisoDasContas, ehDeUmaConta, paraEstaPessoa, pixDaConta } from './mister-avisos-contas';
import { situacoesDasContas } from './mister-avisos-contas.leitura';
import { AVISOS_DO_LEITOR, botoesDoAvisoDoLeitor, ehAvisoDoLeitor, guardouAConta, leitorPelaConexao, leitorPodeIrA } from './mister-avisos-leitor';
import { situacoesDoLeitor } from './mister-avisos-leitor.leitura';
import { AVISOS_DA_FISCALIZACAO, ehAvisoDaFiscalizacao, fechouNaFiscalizacao, fiscalizacaoPodeIrA } from './mister-avisos-fiscalizacao';
import { papeisDeFiscal, SEM_OS_DO_FISCAL, situacoesDaFiscalizacao } from './mister-avisos-fiscalizacao.leitura';
import { AVISOS_DOS_DADOS, CHAVE_DOS_DADOS, dadosPodeIrA } from './mister-avisos-dados-da-loja';
import { situacoesDosDados } from './mister-avisos-dados-da-loja.leitura';
import { abriuOCaso, AVISOS_DA_SAUDE, botoesDaSaude, ehAvisoDaSaude, saiuDaSaude, saudePelaConexao, saudePodeIrA } from './mister-avisos-saude';
import { situacoesDaSaude, situacoesDosAcidentes, type MemoriaDaSaude } from './mister-avisos-saude.leitura';
import { botoesDosPrazos, ehAvisoDosPrazos, prazosPelaConexao, prazosPodeIrA, SAIU_DOS_PRAZOS, TIPOS_DOS_PRAZOS } from './mister-avisos-prazos';
import { MisterPrazosAvisosService } from './mister-prazos-avisos.service';
import { pontoVaiNoPacote } from '../pacote-contador/pacote-para-avisar.service';
import { botoesDoPacote, ehAvisoDoPacote, pacotePelaConexao, pacotePodeIrA, SAIU_DO_PACOTE, TIPOS_DO_PACOTE } from './mister-avisos-pacote';
import { MisterPacoteAvisosService } from './mister-pacote-avisos.service';
import { botoesDasTaxas, ehAvisoDasTaxas, saiuDosAvisos, taxasPelaConexao, taxasPodeIrA, TIPOS_DAS_TAXAS } from './mister-avisos-taxas';
import { situacoesDasTaxasNaVolta } from './mister-avisos-taxas.leitura';
import { aplicativoPodeIrA, aplicativosPelaConexao, botoesDosAplicativos, ehAvisoDosAplicativos, saiuDosAplicativos, TIPOS_DOS_APLICATIVOS } from './mister-avisos-aplicativos';
import { MisterAplicativosAvisosService } from './mister-aplicativos-avisos.service';
import { botoesDaReputacao, ehAvisoDaReputacao, reputacaoPelaConexao, reputacaoPodeIrA, saiuDaReputacao, TIPOS_DA_REPUTACAO } from './mister-avisos-reputacao';
import { MisterReputacaoAvisosService } from './mister-reputacao-avisos.service';
import { AgendaParaAvisarService } from '../agenda-obrigacoes/agenda-para-avisar.service';
import { agendaPelaConexao, agendaPodeIrA, botoesDoAvisoDaAgenda, ehAvisoDaAgenda, TIPOS_DA_AGENDA } from './mister-avisos-agenda';
import { situacoesDaAgenda } from './mister-avisos-agenda.leitura';
import { CaixaParaAvisarService } from '../caixa-90-dias/caixa-para-avisar.service';
import { ContratosParaAvisarService } from '../contratos-da-loja/contratos-para-avisar.service';
import { caixaPodeIrA, TIPOS_DO_CAIXA } from './mister-avisos-caixa';
import { botoesDoCaso, ehAvisoDaCentral, TIPOS_DA_CENTRAL } from './mister-avisos-da-central';
import { MisterCentralService } from './mister-central.service';
import { situacoesDoCaixaNaVolta } from './mister-avisos-caixa.leitura';
import { contratoPodeIrA, semOsDoContrato, TIPOS_DOS_CONTRATOS } from './mister-avisos-contratos';
import { situacoesDosContratosNaVolta } from './mister-avisos-contratos.leitura';
import { SalaoParaAvisarService } from '../treino-equipe/salao-para-avisar.service';
import { AutorizacoesUsoService } from './autorizacoes/uso.service';
import { ehAvisoDoSalao, salaoPodeIrA, TIPOS_DO_SALAO } from './mister-avisos-salao';
import { situacoesDoSalaoNaVolta } from './mister-avisos-salao.leitura';
import { MisterPecasAvisosService } from './pecas/mister-pecas-avisos.service';
import { ehAvisoDaPeca, pecaPodeIrA, TIPOS_DAS_PECAS } from './pecas/pecas';
import { botoesDaPecaNoAviso, pecaPelaConexao, saiuDaPeca } from './pecas/pecas-avisos';
import { campanhasPodeIrA, TIPOS_DAS_CAMPANHAS } from './mister-avisos-campanhas';
import { situacoesDasCampanhasNaVolta } from './mister-avisos-campanhas.leitura';
import { autorizacoesPodeIrA, ehAvisoDasAutorizacoes, TIPOS_DAS_AUTORIZACOES } from './autorizacoes/aviso';
import { situacoesDasAutorizacoes } from './autorizacoes/aviso.leitura';
import { autorizacoesPelaConexao, botoesDaAutorizacao, saiuDasAutorizacoes } from './autorizacoes/toques';
import { ehAvisoDasVagas, esteEDaGerencia, TIPOS_DAS_VAGAS, vagasPodeIrA } from './mister-avisos-vagas';
import { situacoesDasVagasNaVolta } from './mister-avisos-vagas.leitura';
import { botoesDeCampanhaEVaga, campanhasEVagasPelaConexao, ehDeCampanhaOuDeVaga, saiuDosAvisosDeCampanhaEVaga } from './mister-toques-campanhas-vagas';
import { CampanhasParaAvisarService } from '../campanhas-com-teto/campanhas-para-avisar.service';
import { TEXTOS_DO_PAPEL } from './mister-leitor';
import { MisterLeitorCaixaService } from './mister-leitor-caixa.service';
import {
  type AvisoDaNotaVisto,
  TIPOS_DE_NOTA_DE_COMPRA,
  avisoPelaConexao,
  botoesDaNota,
  notaPodeIrA,
  situacoesDasNotas,
} from './mister-avisos-notas-compra';
import { botoesDoFiscal, fiscalPelaConexao, fiscalPodeIrA, TIPOS_DO_FISCAL } from './mister-avisos-fiscal';
import { MisterFiscalAvisosService, sqlAindaVisto } from './mister-fiscal-avisos.service';
import { botoesDaConciliacao, conciliacaoPelaConexao, conciliacaoPodeIrA, TIPOS_DA_CONCILIACAO } from './mister-avisos-recebiveis';
import { MisterRecebiveisAvisosService } from './mister-recebiveis-avisos.service';
import { botoesDoGoverno, governoPelaConexao, governoPodeIrA, TIPOS_DO_GOVERNO } from './mister-avisos-governo';
import { MisterGovernoAvisosService } from './mister-governo-avisos.service';
import { ManutencaoParaAvisarService } from '../manutencao/manutencao-para-avisar.service';
import { ehAvisoDaManutencao, TEXTOS_DO_AVISO_DA_MANUTENCAO, TIPOS_DA_MANUTENCAO } from './mister-avisos-manutencao';
import { situacoesDaManutencaoNaVolta } from './mister-avisos-manutencao.leitura';
import {
  AVISOS_DA_COZINHA, botoesDoAvisoDaCozinha, cozinhaPelaConexao, cozinhaPodeIrA, ehAvisoDaCozinha, jaSabeDaCozinha, saiuDosAvisosDaCozinha, type QuemReceberia,
} from './mister-avisos-cozinha';
import { MisterCozinhaAvisosService } from './mister-cozinha-avisos.service';
import { ehAvisoDaManutencaoNaNuvem, jaSabeDaManutencao, manutencaoPodeIrA, TEXTOS_DA_MANUTENCAO_NOS_AVISOS, TIPOS_DA_MANUTENCAO_NA_NUVEM } from './mister-avisos-manutencao-nuvem';
import { situacoesDaManutencaoNaNuvem, type MemoriaDaManutencao } from './mister-avisos-manutencao-nuvem.leitura';
import { botoesDaManutencaoNaNuvem, manutencaoSemPergunta } from './mister-toques-da-manutencao';
import { ComprasParaAvisarService } from '../compras-prontas/compras-para-avisar.service';
import { LucroParaAvisarService } from '../lucro-do-prato/lucro-para-avisar.service';
import { botoesDasCompras, comprasPelaConexao, comprasPodeIrA, ehAvisoDasCompras, oTextoDasCompras, TEXTOS_DO_AVISO_DAS_COMPRAS, TIPOS_DAS_COMPRAS, type Leitor } from './mister-avisos-compras';
import { situacoesDasComprasNaVolta } from './mister-avisos-compras.leitura';
import { botoesDoVencimento } from './mister-acoes-vencimentos';
import { marcoDoConsignado, semanaDoDet, situacaoDoConsignado, situacaoDoDet } from './mister-lembretes-do-trabalho';
import {
  FechamentoDoMes,
  LojaDaSecullumNoAviso,
  botoesDoPontoDoMes,
  competenciaDoAviso,
  contadorDoAviso,
  finalDoWhatsapp,
  naJanelaDoPontoDoMes,
  nomeDoMes,
  nomeDoPdfDoPonto,
  temArquivoDoRegem,
  textoDoPontoDoMes,
  textoDoPontoDoMesComSecullum,
} from './mister-ponto-do-mes';
import { type ChatMudo, canalDaChaveDoMudo, chatsMudos, saiuPeloCanalDesde } from '../ponte-chat/canal-mudo';
import { ChatSemResposta, chatsDoIfoodSemResposta } from '../ponte-chat/chat-sem-resposta';
import { FalhaDaIa, IaEmpresaService } from '../ia/ia-empresa.service';
import { MisterConversaConfigService } from './mister-conversa-config.service';
import { modeloDasPerguntas } from './mister-laco';
import {
  MotivoDaReserva,
  PRAZO_DO_AVISO_ESCRITO_MS,
  RECURSO_DO_AVISO_ESCRITO,
  SAIDA_DO_AVISO_ESCRITO,
  OUTROS_ABERTOS_MAX,
  conferirAvisoEscrito,
  contextoDoAviso,
  deveEscrever,
  instrucoesDoAvisoEscrito,
} from './mister-avisos-escritos';

/** O texto que vai pelo WhatsApp: o escrito pelo Mister (M4c) ou o fixo, com o motivo da reserva. */
type TextoDoWhatsapp = { texto: string; escrito?: true; reserva?: MotivoDaReserva };

/* eslint-disable @typescript-eslint/no-explicit-any */

// A ROTINA DOS AVISOS DO MISTER (mig 419; F1.2 do `docs/plano-mister.md`; versão 2 do protótipo, aprovada em 14/11/2026).
//
// A cada minuto, só na NUVEM e só com `MISTER_AVISOS_LIGADOS=1` (nasce DESLIGADA — quem liga é o dono, no Dokploy):
//  1. vê as situações de agora, de todas as empresas numa consulta por fonte: os incidentes abertos do vigia (impressora,
//     servidor sem sinal com pedido esperando, os técnicos), os caixas abertos há mais de 24 horas, a chave de IA parada e,
//     na parte 2 (fiscal), o certificado da nota perto de vencer e a nota que gastou todas as reconsultas;
//  2. aplica a regra de cada empresa (o que ela escolheu em Avisos e relatórios, ou o padrão aprovado) e o módulo Mister;
//  3. ABRE o episódio novo e entrega aos destinos; o que continua aberto e passou do tempo do "se ninguém resolver" ESCALA
//     (uma vez); o que sumiu FECHA e quem recebeu pelo WhatsApp recebe o desfecho.
//
// Entregas: WhatsApp do presidente e do gerente (pelo número do Mister; fora da janela de 24 horas da Meta, pelo modelo
// aprovado — F1.2d), KDS (o aviso do KDS, que desce da nuvem ao servidor da loja como o do Farol), caso urgente no
// Atendimento (fecha sozinho quando o aviso resolve), "Tela do Regem na loja" (a faixa e a gaveta de todos que estão
// logados na loja — `avisos-na-tela.service.ts`, F1.4, com o tempo real) e "Suporte da DMS" (o console da distribuição).
//
// Concorrência: quem abre é o índice único parcial (a réplica a mais cai no `on conflict` e não entrega); quem escala e
// quem fecha é a gravação condicional (`where escalado_em is null` / `where situacao = 'aberto'`) — só quem gravou entrega.
// Nada daqui lança para a rotina: cada falha vira log e a volta segue.

const linhas = (r: any) => (r?.rows ?? r ?? []) as any[];
const semTabela = (e: any) => e?.code === '42P01' || e?.code === '42703';
const MODULO = 'mister';
/**
 * Os tipos que fecham SEM o "resolvido" a quem recebeu: o boleto que saiu da lista (pago ou cancelado), o ponto esquecido
 * (o resumo não fala do que mudou depois), o arquivo do ponto do mês (mandado à contabilidade, ou passou o dia 5) e os do
 * gasto do WhatsApp (G2: fecham na virada do mês — não há o que resolver).
 */
/** MIS-I-08 (ERR-661): a permissão que o gerente precisa para receber o aviso com dado sensível (o presidente recebe sempre). */
export const PERMISSAO_DO_AVISO: Partial<Record<string, 'ver_financeiro' | 'ponto_gerencial' | 'candidatos' | 'admissoes' | 'financeiro' | 'manutencao'>> = {
  boleto_vencendo: 'ver_financeiro',
  // Contas a pagar (C3): perguntar por uma conta é a quem tem Financeiro no perfil. O aviso de corte vai a todo gerente da loja.
  conta_nao_chegou: 'financeiro',
  ponto_esquecido: 'ponto_gerencial',
  // Frente 1 da contratação: o nome e as respostas do candidato só ao gerente que vê Pessoas › Candidatos.
  pre_entrevista_concluida: 'candidatos',
  candidato_quer_pessoa: 'candidatos',
  // Vagas em ordem (CV5): o primeiro nome de quem mandou a ficha, também.
  vagas_fichas: 'candidatos',
  // Frente 3: o turno sem gente leva o nome de quem disse que pode e de quem não aceitou — só ao gerente que convoca.
  turno_sem_gente: 'admissoes',
  // Manutenção preventiva (M1): a agenda é de quem tem Manutenção no perfil.
  manutencao_na_hora: 'manutencao',
  manutencao_luz: 'manutencao',
  manutencao_orcamento: 'manutencao',
  manutencao_conta: 'manutencao',
  // Saúde e segurança (SS1 e SS3): o nome de alguém e a data do exame, e o acidente, só ao gerente que abre a tela da equipe.
  saude_lembrete: 'ponto_gerencial',
  saude_acidente: 'ponto_gerencial',
  // Prazos das pessoas (D5): a tela deles pede a mesma permissão.
  prazo_da_equipe: 'ponto_gerencial',
  prazo_dia_seguro: 'ponto_gerencial',
};
const SEM_RESOLVIDO: string[] = [
  'boleto_vencendo', 'ponto_esquecido', 'ponto_do_mes', 'gasto_whatsapp', 'franquia_atendimento', 'telefone_ligado', 'acesso_encerrado', 'pin_de_aprovacao', 'feriado_chegando',
  // A ficha que saiu de "Nova", o pedido de pessoa que a gerente respondeu (ou passou das 72 h) e o turno que virou vaga
  // não são um problema "resolvido": fecham calados.
  'pre_entrevista_concluida', 'candidato_quer_pessoa', 'turno_em_aberto_repete',
  // Frente 3: o turno que ganhou uma convocação ou passou do último dia de convocar também fecha calado.
  'turno_sem_gente',
  // C6: os lembretes do trabalho fecham pela data (não há o que "resolver" no Regem).
  'det_semanal', 'consignado_do_mes',
  // AG5: a venda do dia fecha quando o dia vira, e o caixa pelo prazo ou pela leitura — não são um problema "resolvido".
  'venda_abaixo', 'caixa_repete',
  // Parte 2 do ponto oficial: a senha da Secullum fecha calada — religar mostra "Ligado" na tela, e desligar a Secullum também
  // tira a situação (um "resolvido" ali seria falso). Uma mensagem por episódio.
  'ponto_oficial_parou',
  // Fiscal do restaurante: o produto corrigido, a lista respondida e a data que passou saem calados — quem corrigiu já recebeu o
  // desfecho, e o lembrete da semana não é um problema "resolvido".
  ...TIPOS_DO_FISCAL,
  // Vencimentos (V1): o papel renovado, apagado ou com a data mudada sai calado — a baixa foi feita por alguém na tela.
  ...TIPOS_DE_VENCIMENTO,
  // Quando o fiscal chega (QF1 e QF2): a visita que acabou, o papel conferido e a decisão anotada também. Quem fez viu na tela.
  ...AVISOS_DA_FISCALIZACAO,
  // Contas a pagar (C3): a conta paga, liberada, descartada ou que chegou sai calada — quem resolveu já teve a resposta.
  ...TIPOS_DAS_CONTAS,
  // Leitor de documentos (LD3 e LD4): o papel que saiu da caixa já teve a resposta, e a conta do mês deixa de ser novidade.
  ...AVISOS_DO_LEITOR,
  // Dados pessoais da loja (CD1): a parte feita e o pedido respondido saem calados — quem fez viu na tela.
  ...AVISOS_DOS_DADOS,
  // Saúde e segurança (SS1 e SS3): a data nova, ou o número da comunicação, foi anotada por alguém na tela, ou a pessoa saiu da loja.
  ...AVISOS_DA_SAUDE,
  // Prazos das pessoas (D5): quem anotou já viu na tela, e a data que mudou não foi "resolvida".
  ...TIPOS_DOS_PRAZOS,
  // Pacote do contador (P5): o mês mandado, a pergunta respondida e a guia conferida saem calados. Quem fez já viu.
  ...TIPOS_DO_PACOTE,
  // As taxas, o vale e o consumo (LP5): a pergunta mandada, a conta nova e a foto guardada também. Nenhuma prova que o caso se resolveu.
  ...TIPOS_DAS_TAXAS,
  // Lojas nos aplicativos (AP5): o que foi arrumado, o que é de propósito e o que saiu do prazo, também.
  ...TIPOS_DOS_APLICATIVOS,
  // Avaliações e quem teve problema (RC5): quem respondeu já viu, e o prazo também acaba sem ninguém ter feito nada.
  ...TIPOS_DA_REPUTACAO,
  // Agenda de impostos e obrigações (O3): a guia que chegou, a paga e a data que passou, também.
  ...TIPOS_DA_AGENDA,
  // Caixa dos próximos dias (CX2): o aperto que some da previsão pode voltar com a venda de amanhã. Ninguém ouve que "se resolveu".
  ...TIPOS_DO_CAIXA,
  // Campanhas com teto (CV1): o mês virou, ou o presidente mudou o teto. Quem mudou já sabe. A proposta decidida e a verba, idem.
  ...TIPOS_DAS_CAMPANHAS,
  // A autorização que parou sozinha (AG12): quem a deu de novo assinou com o PIN.
  ...TIPOS_DAS_AUTORIZACOES,
  // Vagas em ordem (CV5): as fichas respondidas e a entrevista marcada, também.
  ...TIPOS_DAS_VAGAS,
  // Notas de compra (N3): a nota respondida, a que mudou e a que chegou ao último dia seguro também saem caladas.
  ...TIPOS_DE_NOTA_DE_COMPRA,
  // Conciliação (CN5): o que caiu, o que a pessoa respondeu e o mês fechado também — quem respondeu já viu na hora.
  ...TIPOS_DA_CONCILIACAO,
  // Certidões e caixas do governo (G3): a certidão que chegou, a caixa olhada e a publicação respondida também saem caladas.
  ...TIPOS_DO_GOVERNO,
  // Manutenção preventiva (M1): a que foi anotada como feita, também — e a que só mudou de data não foi resolvida.
  ...TIPOS_DA_MANUTENCAO,
  // Segurança dos alimentos (S5): a medida que voltou à faixa e o lote conferido, também. O caso do cliente que passou mal nunca se dá por
  // "resolvido" aqui: quem fecha é a loja, em Atendimento.
  ...AVISOS_DA_COZINHA,
  // A parte da nuvem dela (M4): o prazo passou, alguém anotou ou a pergunta venceu. Nada disso é um problema "resolvido".
  ...TIPOS_DA_MANUTENCAO_NA_NUVEM,
  // Uma voz só (PV2c): quem conta que alguém pegou ou respondeu o caso é a Central.
  ...TIPOS_DA_CENTRAL,
];
/** O e-mail à Diretoria que falhou: quantas vezes tentar (uma por volta), e quanto esperar pela réplica que abriu o aviso. */
const TENTATIVAS_DO_EMAIL = 3;
const ESPERA_DO_EMAIL_MS = 2 * 60_000;
/** Pedido "esperando" para o aviso do servidor sem sinal: aceito ou por aceitar, das últimas 3 horas. */
const PEDIDO_ESPERANDO_H = 3;

export { avisosLigados } from './mister-avisos.regras';

/** `lembrou`: o aviso continua aberto e chegou a outro marco (o certificado a 30, 15, 7 dias…) — só pelo WhatsApp. */
export type Fase = 'abriu' | 'escalou' | 'lembrou' | 'resolveu';
export interface Entrega {
  destino: Destino;
  fase: Fase;
  em: string;
  ok: boolean;
  motivo?: string;
  /** Os 4 últimos dígitos de quem recebeu pelo WhatsApp (nunca o telefone inteiro). */
  final?: string;
  /**
   * Rodada 7, MIS-I-09 (ERR-661): QUEM recebeu (o colaborador) — o "Resolvido" casa por ele (e pelo acesso de agora), nunca só
   * pelos 4 finais (dois vínculos com o mesmo final em lojas diferentes recebiam). A tela e a trilha seguem mostrando só o final.
   */
  colaboradorId?: string;
  /** O caso aberto no Atendimento (para fechar junto). */
  casoId?: string;
  /**
   * `modelo`: saiu pelo modelo aprovado da Meta (fora da janela de 24 h): o texto inteiro vai quando a pessoa toca no botão.
   * `resumo`: o "Resolvido" que esperou e saiu no resumo da pessoa (AG2, passo 2 — `mister-resolvidos.ts`).
   * `fim_do_silencio`: esperou o horário de ficar quieto da pessoa e saiu na mensagem única do fim dele (mig 595).
   * `email`: o e-mail à Diretoria da DMS (só o chat que parou de enviar — ERR-1942).
   */
  via?: 'modelo' | 'resumo' | 'fim_do_silencio' | 'email';
  /** Só na tela, no aviso obrigatório de quem pausou o WhatsApp: quem pode ver (sem isto, todos os logados na loja). */
  so?: SoNaTela;
  /** Versão 4, M4c: o texto saiu escrito pelo Mister (a IA na chave da empresa). */
  escrito?: true;
  /** M4c: o grupo estava ligado, mas foi o texto fixo — e por quê (sem IA, falhou, número que o aviso não trouxe…). */
  reserva?: MotivoDaReserva;
}

interface AvisoAberto {
  id: string;
  tenantId: string;
  unidadeId: string | null;
  // Também os da distribuição e os de segurança: a linha do banco traz qualquer um.
  tipo: Situacao['tipo'];
  chave: string;
  titulo: string;
  detalhe: string | null;
  abertoEm: Date;
  escaladoEm: Date | null;
  entregas: Entrega[];
  dados?: Record<string, unknown>;
  /** ERR-1939: fecha calado, sem o "Resolvido" (a marca de `dados`, trazida na leitura dos abertos). */
  semResolvido?: boolean | null;
}

export interface ResultadoDaVoltaDosAvisos {
  situacoes: number;
  abertos: number;
  escalados: number;
  lembrados: number;
  resolvidos: number;
  calados: number;
  entregas: number;
}

/** Os botões que o aviso leva com o Mister parado: só o do celular ligado ("Não reconheço"), que tira um acesso. */
const valeComOMisterParado = (tipo: string, parado: boolean): boolean => !parado || tipo === 'telefone_ligado';

@Injectable()
export class MisterAvisosService implements OnModuleInit {
  private readonly logger = new Logger('MisterAvisos');
  private rodando = false;
  /** Saúde e segurança (SS1): o que cada empresa tinha a avisar na última leitura, que vale por cinco minutos. */
  private readonly memoriaDaSaude: MemoriaDaSaude = new Map();
  /** A parte da nuvem da manutenção (M4), também. */
  private readonly memoriaDaManutencao: MemoriaDaManutencao = new Map();

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly config: MisterAvisosConfigService,
    private readonly numero: MisterNumeroService,
    private readonly modulos: ModuloService,
    @Optional() private readonly kds?: AlertaKdsService,
    @Optional() private readonly events?: EventEmitter2,
    @Optional() private readonly entrada?: MisterEntradaService,
    // As propostas (F4.1, mig 428): o aviso que um procedimento do catálogo resolve vai ao presidente com "Autorizar".
    @Optional() private readonly propostas?: MisterPropostasService,
    // M3e parte 2: o espelho do ponto do mês em PDF (o MESMO da tela de Gerenciamento de ponto).
    @Optional() private readonly ponto?: PontoService,
    // Versão 4, M4c: os avisos escritos pelo Mister (a IA da empresa) e o ajuste por grupo, o perfil e o jeito (mig 447).
    // Sem eles, o texto fixo de sempre.
    @Optional() private readonly ia?: IaEmpresaService,
    @Optional() private readonly conversa?: MisterConversaConfigService,
    // H2b dos dias especiais: a lista dos feriados sem resposta (o serviço da tela) e a tarefa com PIN do botão — pegos na
    // hora (`strict: false`), para não fechar um ciclo entre os módulos.
    @Optional() private readonly moduleRef?: ModuleRef,
    // O teto contra enxurrada e o diário (mig 592): cada mensagem pede a vez. Sem ele (os testes antigos), sai como antes.
    @Optional() private readonly travas?: MisterTravasService,
    // Fiscal do restaurante (fase FR4): o que trava a nota, o contador e as datas. Sem ele, ou com a conferência desligada, nada.
    @Optional() private readonly doFiscal?: MisterFiscalAvisosService,
    // Contas a pagar (C3): o que elas têm a avisar, só com `CONTAS_CONFERIDAS` ligada (só na nuvem).
    @Optional() private readonly contas?: ContasParaAvisarService,
    // Leitor de documentos (LD3): o cartão do papel que espera na caixa do presidente, montado na hora do envio.
    @Optional() private readonly caixa?: MisterLeitorCaixaService,
    // Conciliação (CN5): o repasse que não caiu, a taxa, o golpe, o retido e o mês. Sem ele, ou com a conciliação desligada, nada.
    @Optional() private readonly daConciliacao?: MisterRecebiveisAvisosService,
    // Agenda de impostos e obrigações (O3): o que vence, a guia que não chegou e o caixa, lidos pelo serviço dela.
    @Optional() private readonly agenda?: AgendaParaAvisarService,
    // Certidões e caixas do governo (G3): o que pede o presidente, só com `CERTIDOES_E_CAIXAS` ligada.
    @Optional() private readonly doGoverno?: MisterGovernoAvisosService,
    // Manutenção preventiva (M1): o que chegou à hora na agenda, pela mesma conta da tela. Sem ele, nada.
    @Optional() private readonly manutencao?: ManutencaoParaAvisarService,
    // Prazos das pessoas e gorjeta do mês (D5): só com `PRAZOS_DAS_PESSOAS` ligada. Sem ele, nada.
    @Optional() private readonly dosPrazos?: MisterPrazosAvisosService,
    // Compras e fornecedores (F5): o que as compras têm a avisar, pelas contas das telas. Sem ele, nada.
    @Optional() private readonly compras?: ComprasParaAvisarService,
    // Segurança dos alimentos (S5): as medidas, os recolhidos, o "passou mal", a regra nova e o cadastro. Sem ele, ou desligada, nada.
    @Optional() private readonly daCozinha?: MisterCozinhaAvisosService,
    // Lucro de cada prato (LP-7): os pratos que uma nota apertou, só com `LUCRO_DO_PRATO` ligada. Sem ele, nada.
    @Optional() private readonly lucro?: LucroParaAvisarService,
    // Caixa dos próximos dias (CX2): o aperto que vem, o juro do limite e o Registrato, pela conta da tela. Sem ele, ou desligado, nada.
    @Optional() private readonly doCaixa?: CaixaParaAvisarService,
    // Pacote do contador (P5): o mês montado, o que mudou, o recibo, o que o escritório escreveu ou mandou, e o que falta da loja. Sem ele, ou desligado, nada.
    @Optional() private readonly doPacote?: MisterPacoteAvisosService,
    // Lojas nos aplicativos (AP5): o que está diferente, o cancelamento que dá para contestar e a data da bebida. Sem ele, ou desligado, nada.
    @Optional() private readonly dosAplicativos?: MisterAplicativosAvisosService,
    // Uma voz só (PV2c): os casos da Central de Atendimento. Sem ele, ou sem a empresa ligar, nada.
    @Optional() private readonly daCentral?: MisterCentralService,
    // Contratos da loja (CX5): as datas, o certificado, o boleto do reajuste e o recado sem resposta. Sem ele, ou desligado, nada.
    @Optional() private readonly dosContratos?: ContratosParaAvisarService,
    // Avaliações e quem teve problema (RC5): a resposta que falta, o motivo que se repete, a desculpa, o limite e a semana. Sem ele, ou desligado, nada.
    @Optional() private readonly daReputacao?: MisterReputacaoAvisosService,
    // Regras do salão e treino da equipe (ST5): a noite, as cobranças, o som, o curso e a aula esperando. Sem ele, ou desligado, nada.
    @Optional() private readonly doSalao?: SalaoParaAvisarService,
    // O que o Mister pode fazer sem perguntar (AG12, fase SQ1): sem ele, ou sem autorização, os avisos seguem como sempre.
    @Optional() private readonly autorizacoes?: AutorizacoesUsoService,
    // As peças da pasta `pecas` (QP4, OL4, VI4 e EF4): o que cada uma tem a avisar. Sem ele, ou com a chave da peça desligada, nada.
    @Optional() private readonly dasPecas?: MisterPecasAvisosService,
  ) {}

  private diasEspeciais(): DiasEspeciaisService | null {
    try {
      return this.moduleRef?.get(DiasEspeciaisService, { strict: false }) ?? null;
    } catch {
      return null;
    }
  }

  /** O serviço de Estoque › Notas de compra, achado na hora: o módulo é só da nuvem e não entra no do Mister (ERR-321). */
  private notasDeCompra(): NotasCompraService | null {
    try {
      return this.moduleRef?.get(NotasCompraService, { strict: false }) ?? null;
    } catch {
      return null;
    }
  }

  /** O serviço das campanhas com teto, só na nuvem. */
  private dasCampanhas(): CampanhasParaAvisarService | null {
    try {
      return this.moduleRef?.get(CampanhasParaAvisarService, { strict: false }) ?? null;
    } catch {
      return null;
    }
  }

  /**
   * Parte 2 do ponto oficial: as empresas com a ligação da Secullum em "Precisa religar" (a senha recusada), uma situação por
   * episódio (a chave leva o começo dele). O banco sem a 588 (o servidor da loja, o banco de teste da loja) = nenhuma.
   */
  protected async senhasDaSecullum(so: (col: string) => ReturnType<typeof sql>): Promise<Situacao[]> {
    try {
      return linhas(
        await this.db.execute(sql`
          select g.tenant_id::text as "tenantId",
                 to_char(g.senha_recusada_desde at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as desde,
                 (g.erro_tipo = 'credencial_nao_abre') as "credencialNaoAbre"
            from secullum_ligacao g
            join empresa emp on emp.id = g.tenant_id and emp.deleted_at is null
           where g.estado = 'precisa_religar' ${so('g.tenant_id')}`),
      ).map((l) =>
        situacaoDaSenhaDaSecullum({ tenantId: String(l.tenantId), desde: l.desde ?? null, credencialNaoAbre: l.credencialNaoAbre === true }),
      );
    } catch (e: any) {
      if (!semTabela(e)) throw e;
      return [];
    }
  }

  /** PS-11: a leitura do ponto oficial (só na nuvem; pega na hora, sem ciclo entre os módulos). Sem ela, nulo. */
  private pontoOficial(): PontoOficialLeituraService | null {
    try {
      return this.moduleRef?.get(PontoOficialLeituraService, { strict: false }) ?? null;
    } catch {
      return null;
    }
  }

  /** MIS-I-16 (ERR-661): as regras de cada pessoa (pegas na hora, como os dias especiais, sem ciclo entre os serviços). */
  private regras(): MisterRegrasService | null {
    try {
      return this.moduleRef?.get(MisterRegrasService, { strict: false }) ?? null;
    } catch {
      return null;
    }
  }

  private tarefas(): MisterTarefasService | null {
    try {
      return this.moduleRef?.get(MisterTarefasService, { strict: false }) ?? null;
    } catch {
      return null;
    }
  }

  /** O toque em "Ver o que fazer" chega pela entrada do WhatsApp, que mora no módulo de baixo: ela chama este serviço. */
  onModuleInit(): void {
    this.entrada?.registrarToque('aviso', (id, quem) => this.mostrarPeloToque(id, quem));
    this.entrada?.registrarBotao(PREFIXO_DO_PEDIDO_ATRASADO, (botaoId, quem) => this.tocouNoPedidoAtrasado(botaoId, quem));
    this.entrada?.registrarBotao(PREFIXO_DO_FERIADO, (botaoId, quem) => this.tocouNoFeriado(botaoId, quem));
  }

  /**
   * H2b dos dias especiais: o toque em "Fechada", "Horário normal" ou "Outro horário" do aviso "Feriado chegando". Só quem
   * pode mudar o horário (presidente e gerente da empresa do aviso). "Fechada" e "Horário normal" propõem o dia especial com
   * a MESMA tarefa de PIN da conversa (o link "Abrir no Regem"); "Outro horário" pergunta o horário (a IA propõe a tarefa
   * com o PIN). O feriado já respondido diz que o aviso fechou. Devolve false quando o botão não é deste aviso.
   */
  async tocouNoFeriado(botaoId: string, quem: QuemTocou): Promise<boolean> {
    const b = lerBotaoDoFeriado(botaoId);
    if (!b) return false;
    const avisos = linhas(
      await this.db.execute(sql`
        select tenant_id::text as "tenantId", situacao, dados
          from mister_aviso
         where tipo = 'feriado_chegando' and chave = ${`feriado:${b.chave}`}
           and tenant_id in (${sql.join((quem.vinculos.length ? quem.vinculos.map((x) => x.tenantId) : ['00000000-0000-0000-0000-000000000000']).map((t) => sql`${t}::uuid`), sql`, `)})
         order by (situacao = 'aberto') desc, aberto_em desc
         limit 1`),
    );
    const a = avisos[0];
    const v = a ? quem.vinculos.find((x) => x.tenantId === a.tenantId) : undefined;
    if (!a || !v) return false;
    const dados = (a.dados ?? {}) as { data?: string; nome?: string };
    const enviar = async (texto: string) => {
      try {
        await this.numero.enviar(quem.telefone, { texto });
      } catch (e: any) {
        this.logger.warn(`a resposta ao botão do feriado não saiu — ${e?.message ?? e}`);
      }
    };
    if (v.nivel !== 'presidente' && v.nivel !== 'gerente') {
      await enviar(TEXTOS_DO_FERIADO.naoDisponivel);
      return true;
    }
    if (a.situacao !== 'aberto' || !dados.data || !dados.nome) {
      await enviar(TEXTOS_DO_FERIADO.respondido);
      return true;
    }
    const quando = `${['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'][new Date(`${dados.data}T12:00:00Z`).getUTCDay()]}, ${dados.data.slice(8, 10)}/${dados.data.slice(5, 7)}`;
    if (b.acao === 'outro') {
      await enviar(TEXTOS_DO_FERIADO.outro(quando, dados.nome));
      return true;
    }
    const tarefas = this.tarefas();
    const r = tarefas
      ? await tarefas.proporPeloBotao(
          { tenantId: a.tenantId, colaboradorId: v.colaboradorId, nivel: v.nivel, telefone: quem.telefone },
          'POST /api/v1/cardapio/dias-especiais',
          { data: dados.data, nome: String(dados.nome).slice(0, 40), funcionamento: b.acao, feriadoChave: b.chave },
        )
      : ({ ok: false, texto: TEXTOS_DO_FERIADO.pelaTela } as const);
    if (!r.ok) await enviar(r.texto === TEXTOS_DO_FERIADO.pelaTela ? r.texto : `${r.texto}\n\n${TEXTOS_DO_FERIADO.pelaTela}`);
    return true;
  }

  /**
   * P3 de "Pedidos e recebimento": o toque em "Já chegou" ou "Mudar a previsão" do aviso do pedido atrasado. Só responde a quem
   * recebe avisos da loja do pedido (a mesma régua do toque no modelo); o pedido recebido ou excluído diz que o aviso fechou.
   * "Mudar a previsão" só pergunta a data: a mudança é a ação `mudar_previsao`, com o botão "Autorizar".
   */
  async tocouNoPedidoAtrasado(botaoId: string, quem: QuemTocou): Promise<boolean> {
    const b = lerBotaoDoPedidoAtrasado(botaoId);
    if (!b) return false;
    const [p] = linhas(
      await this.db.execute(sql`
        select tenant_id::text as "tenantId", unidade_id::text as "unidadeId", nome, status, deleted_at is not null as excluido
          from compra_lista where id = ${b.listaId}::uuid`),
    );
    const v = p ? quem.vinculos.find((x) => x.tenantId === p.tenantId) : undefined;
    if (!p || !v) return false;
    const recebe = v.nivel === 'presidente' || !p.unidadeId || !v.unidadeId || v.unidadeId === p.unidadeId;
    const texto = !recebe
      ? TEXTOS_DO_PEDIDO_ATRASADO.naoDisponivel
      : p.excluido || p.status === 'recebida'
        ? TEXTOS_DO_PEDIDO_ATRASADO.fechado
        : b.acao === 'chegou'
          ? TEXTOS_DO_PEDIDO_ATRASADO.chegou(String(p.nome))
          : TEXTOS_DO_PEDIDO_ATRASADO.mudar(String(p.nome));
    try {
      await this.numero.enviar(quem.telefone, { texto });
    } catch (e: any) {
      this.logger.warn(`a resposta ao botão do pedido atrasado não saiu — ${e?.message ?? e}`);
    }
    return true;
  }

  /**
   * O toque em "Ver o que fazer": o aviso saiu pelo modelo, fora das 24 horas, e agora a janela abriu. Só mostra a quem
   * recebeu:
   *  • o aviso é de uma empresa deste telefone;
   *  • a trilha tem a entrega pelo modelo para o final deste telefone;
   *  • a pessoa ainda recebe aquele aviso (presidente, ou gerente da loja dele).
   * Aberto, vai o texto inteiro com o que fazer; já resolvido, o desfecho. Devolve false quando não acha.
   */
  async mostrarPeloToque(id: string, quem: QuemTocou): Promise<boolean> {
    const empresas = quem.vinculos.map((v) => v.tenantId);
    if (!empresas.length) return false;
    const [a] = linhas(
      await this.db.execute(sql`
        select id::text as id, tenant_id::text as "tenantId", unidade_id::text as "unidadeId", tipo, chave, titulo, detalhe, situacao, entregas,
               aberto_em as "abertoEm", resolvido_em as "resolvidoEm", dados
          from mister_aviso
         where id = ${id}::uuid and tenant_id in (${sql.join(empresas.map((t) => sql`${t}::uuid`), sql`, `)})`),
    );
    if (!a) return false;
    const final = quem.telefone.slice(-4);
    const foi = ((a.entregas ?? []) as Entrega[]).some((e) => e.ok && e.via === 'modelo' && e.final === final);
    const v = quem.vinculos.find((x) => x.tenantId === a.tenantId);
    const recebe = !!v && (v.nivel === 'presidente' || !a.unidadeId || !v.unidadeId || v.unidadeId === a.unidadeId);
    if (!foi || !recebe) return false;
    // Uma voz só (PV2c): o caso da Central, como está agora, com a régua e as frases dela.
    if (ehAvisoDaCentral(a.tipo)) return this.daCentral ? this.daCentral.mostrar(a, quem) : false;
    // O fiscal é só do presidente, também de quem mudou de perfil depois da mensagem.
    if (!fiscalPodeIrA(a, String(v!.nivel ?? ''))) return false;
    // PC11c (V130): o aviso do marketing ao gerente só com o ajuste ligado agora.
    if (ehAvisoDoMarketing(a.tipo) && v!.nivel !== 'presidente') {
      const ajustes = await lerAjustesDoMarketing(this.db, a.tenantId).catch(() => AJUSTES_DO_MARKETING_PADRAO);
      if (!recebeOAvisoDoMarketing(a.tipo, String(v!.nivel), ajustes.gerente)) return false;
    }
    // Contas a pagar (C3): o aluguel e o seguro, a suspeita e o extrato são só do presidente.
    if (!contaPodeIrA(a, v!.nivel)) return false;
    // Notas de compra (N3): o que é só do presidente não se mostra a quem deixou de ser.
    if (!notaPodeIrA(a, String(v!.nivel ?? ''))) return false;
    // Compras e fornecedores (F5): pela loja e pelo perfil de agora, como as telas.
    const leitor = ehAvisoDasCompras(a.tipo) ? await this.leitorDe(a.tenantId, v!) : null;
    if (leitor && !comprasPodeIrA(a, leitor)) return false;
    // Leitor de documentos (LD3): o papel mandado, também. A agenda de obrigações (O3), inteira.
    if (!leitorPodeIrA(a, v!) || !agendaPodeIrA(a, v!.nivel)) return false;
    // Caixa dos próximos dias (CX2): o saldo do banco é só do presidente, com o nível de agora.
    if (!caixaPodeIrA(a, v!.nivel)) return false;
    // Contratos da loja (CX5): o aluguel, o seguro e o que tem valor, também; o resto, o gerente da loja lê.
    if (!contratoPodeIrA(a, v!.nivel)) return false;
    // Regras do salão e treino da equipe (ST5): ao gerente, só com Checklist & registros no perfil de agora.
    if (ehAvisoDoSalao(a.tipo) && !salaoPodeIrA(a, await this.perfilDeAgora(a.tenantId, v!.colaboradorId))) return false;
    // As peças da pasta `pecas`: o perfil de agora, como a rota da tela de cada uma.
    if (ehAvisoDaPeca(a.tipo) && !pecaPodeIrA(a, await this.perfilDeAgora(a.tenantId, v!.colaboradorId))) return false;
    // Campanhas com teto (CV1): o teto, também.
    if (!campanhasPodeIrA(a, v!.nivel) || !autorizacoesPodeIrA(a, v!.nivel, v!.colaboradorId)) return false;
    // Vagas em ordem (CV5): o nome de quem mandou a ficha, só a quem ainda vê Candidatos.
    if (!vagasPodeIrA(a, v!.nivel) || (ehAvisoDasVagas(a.tipo) && !(await this.temNoPerfil(a.tenantId, v!, 'candidatos')))) return false;
    // Quando o fiscal chega (QF1 e QF2), também.
    if (!fiscalizacaoPodeIrA(a, v!.nivel)) return false;
    // Dados pessoais da loja (CD1): o pedido pronto, também.
    if (!dadosPodeIrA(a, v!.nivel)) return false;
    // Saúde e segurança (SS1 e SS3): o de quem é gerente e o acidente só do presidente também, e o resto só a quem ainda abre a tela.
    if (!saudePodeIrA(a, v!) || (ehAvisoDaSaude(a.tipo) && !(await this.temNoPerfil(a.tenantId, v!, 'ponto_gerencial')))) return false;
    // Prazos das pessoas (D5): o contrato e a gorjeta também, e o resto só a quem ainda abre a tela deles.
    if (!prazosPodeIrA(a, v!) || (ehAvisoDosPrazos(a.tipo) && !(await this.temNoPerfil(a.tenantId, v!, 'ponto_gerencial')))) return false;
    // Pacote do contador (P5): o envio só ao presidente, e o que falta de uma loja só a quem é gerente dela.
    if (!pacotePodeIrA(a, v!)) return false;
    // As taxas, o vale e o consumo (LP5): o que tem valor, só ao presidente; as fotos do relógio, também a quem é gerente daquela loja.
    if (!taxasPodeIrA(a, v!)) return false;
    // Lojas nos aplicativos (AP5): a loja, o nível e a permissão da tela de cada assunto, com o perfil de agora. O que já foi arrumado é como o que fechou.
    const doAplicativo = ehAvisoDosAplicativos(a.tipo);
    if (doAplicativo && !aplicativoPodeIrA(a, { ...v!, ...(await this.perfilDeAgora(a.tenantId, v!.colaboradorId)) })) return false;
    // Avaliações e quem teve problema (RC5): também, e o que já foi respondido é como o que fechou.
    const deReputacao = ehAvisoDaReputacao(a.tipo);
    if (deReputacao && !reputacaoPodeIrA(a, { ...v!, ...(await this.perfilDeAgora(a.tenantId, v!.colaboradorId)) })) return false;
    if ((doAplicativo || deReputacao) && a.situacao === 'aberto' && !(await this.aindaPede(a))) a.situacao = 'resolvido';
    // Conciliação (CN5): os repasses e o banco, também.
    if (!conciliacaoPodeIrA(a, String(v!.nivel ?? ''))) return false;
    // Certidões e caixas do governo (G3), também.
    if (!governoPodeIrA(a, String(v!.nivel ?? ''))) return false;
    // Manutenção preventiva (M1): só a quem ainda tem Manutenção no perfil.
    if (ehAvisoDaManutencao(a.tipo) && !(await this.temNoPerfil(a.tenantId, v!, 'manutencao'))) return false;
    // Segurança dos alimentos (S5): só a quem ainda tem no perfil a tela daquele assunto.
    if (ehAvisoDaCozinha(a.tipo) && !cozinhaPodeIrA(a, await this.perfilDeAgora(a.tenantId, v!.colaboradorId))) return false;
    // A parte da nuvem dela (M4): também, e com a régua de agora de quem vê os preços.
    const daNuvem = ehAvisoDaManutencaoNaNuvem(a.tipo);
    const vePrecos = daNuvem && (v!.nivel === 'presidente' || (await this.veValores(a.tenantId, v!.colaboradorId)));
    if (daNuvem && (!manutencaoPodeIrA(a, { nivel: v!.nivel, veValores: vePrecos }) || !(await this.temNoPerfil(a.tenantId, v!, 'manutencao')))) return false;
    const fim =a.resolvidoEm ? new Date(a.resolvidoEm).getTime() : Date.now();
    const texto = leitor
      ? a.situacao === 'aberto'
        ? oTextoDasCompras(textoDoAviso(a), a, leitor)
        : TEXTOS_DO_AVISO_DAS_COMPRAS.fechou(a)
      : // O consumo fora do normal não se "resolve": quem toca depois lê a mesma conta.
      a.situacao === 'aberto' || a.tipo === 'consumo_fora_do_normal'
        ? paraEstaPessoa(textoDoAviso(a), a, { nivel: v!.nivel, veValores: vePrecos || ((ehAvisoDasContas(a.tipo) || ehAvisoDoLeitor(a.tipo) || doAplicativo || deReputacao) && (v!.nivel === 'presidente' || (await this.veValores(a.tenantId, v!.colaboradorId)))) })
        : ehAvisoDaFiscalizacao(a.tipo)
          ? fechouNaFiscalizacao(a)
        : a.tipo === 'papel_mandado'
          ? TEXTOS_DO_PAPEL.saiuDaCaixa
          : ehAvisoDaManutencao(a.tipo)
            ? TEXTOS_DO_AVISO_DA_MANUTENCAO.saiu
          : ehAvisoDaCozinha(a.tipo)
            ? saiuDosAvisosDaCozinha(a)
            : daNuvem
              ? TEXTOS_DA_MANUTENCAO_NOS_AVISOS.saiu
            : ehAvisoDosPrazos(a.tipo)
              ? SAIU_DOS_PRAZOS
            : ehAvisoDoPacote(a.tipo)
              ? SAIU_DO_PACOTE
            : ehAvisoDasTaxas(a.tipo)
              ? saiuDosAvisos(a)
            : ehDeCampanhaOuDeVaga(a)
              ? saiuDosAvisosDeCampanhaEVaga(a)
            : ehAvisoDasAutorizacoes(a.tipo)
              ? saiuDasAutorizacoes()
            : ehAvisoDaPeca(a.tipo)
              ? saiuDaPeca({ tipo: a.tipo })
            : doAplicativo
              ? saiuDosAplicativos(a.dados)
            : deReputacao
              ? saiuDaReputacao(a.dados)
            : ehAvisoDaSaude(a.tipo)
              ? saiuDaSaude(a)
              : textoDoDesfecho(a, Math.max(1, Math.round((fim - new Date(a.abertoEm).getTime()) / 60_000)));
    // Com o Mister parado, só o obrigatório, e sem nada que ele mesmo faria; os outros continuam em Mister › Para você.
    const parado = !!(await this.travas?.misterParado(a));
    if (parado && !ehAvisoObrigatorio(a.tipo)) return true;
    // A proposta (F4.1): o aviso ainda aberto vai ao presidente com a pergunta e os botões (a vencida sem resposta renova).
    const proposta = !parado && a.situacao === 'aberto' && v!.nivel === 'presidente' && this.propostas ? await this.propostas.propor(a) : null;
    // Ainda aberto, com os mesmos botões do aviso (o "Como religar?" do ponto oficial também: o toque no modelo é só da API oficial).
    // O servidor ainda sem sinal: a pausa dos canais, a quem pode pausar agora (fica fora de `botoesDoAviso`: a tela não a oferece).
    const daPausa = !parado && a.situacao === 'aberto' && a.tipo === 'servidor_sem_sinal' && (await this.podePausarOsCanais(a.tenantId, v!)) ? botoesDoServidorSemSinal() : [];
    const botoes = daPausa.length ? daPausa : a.situacao === 'aberto' && valeComOMisterParado(a.tipo, parado) ? this.botoesDoAviso(a, String(v!.nivel ?? ''), v!.colaboradorId, leitor) : [];
    try {
      // O papel que espera na caixa vai com o cartão inteiro; o que saiu dela no meio disso, só com a notícia.
      const daCaixa = a.situacao === 'aberto' ? await this.papelDaCaixa(a, { tenantId: a.tenantId, colaboradorId: v!.colaboradorId, telefone: quem.telefone }) : undefined;
      await this.numero.enviar(
        quem.telefone,
        daCaixa !== undefined ? (daCaixa?.resposta ?? { texto: TEXTOS_DO_PAPEL.saiuDaCaixa }) : proposta ? { texto: `${texto}\n\n${proposta.pergunta}`, botoes: proposta.botoes } : botoes.length ? { texto: daPausa.length ? `${texto}\n\n${OFERTA_DA_PAUSA}` : texto, botoes } : { texto },
        // H3 (mig 574): a cópia, para a resposta que citar este aviso.
        { tenantId: a.tenantId, unidadeId: a.unidadeId ?? null, colaboradorId: v!.colaboradorId ?? null, tipo: 'aviso', ...(daCaixa ? { texto: daCaixa.memoria } : {}) },
      );
      // O Pix impresso no boleto (4b): sozinho na mensagem seguinte, para copiar inteiro. O da conta conferida (C3), também a quem não tem botão.
      if (a.tipo === 'boleto_vencendo' && (botoes.length || (a.situacao === 'aberto' && pixDaConta(a))) && a.dados?.pix) await this.numero.enviar(quem.telefone, { texto: String(a.dados.pix) });
      if (a.tipo === 'ponto_do_mes' && botoes.length) await this.mandarPdfDoPonto(a, quem.telefone);
    } catch (e: any) {
      // Achou o aviso; o envio é que falhou. Fica no log com o motivo, e a entrada não diz "não achei".
      this.logger.warn(`o aviso ${a.id} não saiu no toque — ${e instanceof FalhaDoEnvioDoMister ? e.motivo : (e?.message ?? e)}`);
    }
    return true;
  }

  /** O nível e as permissões de agora; nulo, não deu para ler. */
  private async perfilDe(tenantId: string, colaboradorId: string | null | undefined): Promise<{ nivel: string; permissoes: any } | null> {
    if (!colaboradorId) return null;
    const [l] = linhas(
      await this.db.execute(sql`
        select coalesce(p.nivel, f.categoria::text) as nivel, p.permissoes
          from colaborador c left join funcao f on f.id = c.funcao_id left join perfil_acesso p on p.id = c.perfil_acesso_id
         where c.id = ${colaboradorId}::uuid and c.tenant_id = ${tenantId}::uuid`).catch(() => []),
    );
    return l ?? null;
  }

  /** A pessoa tem "Ver valores em R$" agora? Sem conseguir ler, o valor não vai. */
  private async veValores(tenantId: string, colaboradorId: string | null | undefined): Promise<boolean> {
    const l = await this.perfilDe(tenantId, colaboradorId);
    return !!l && (l.nivel === 'presidente' || podeAcessar((l.permissoes ?? perfilPadrao(l.nivel).permissoes) as any, 'ver_financeiro'));
  }

  /** Quem vai ler um aviso das compras. Sem conseguir ler o perfil, vale como quem não tem permissão nenhuma. */
  private async leitorDe(tenantId: string, v: { colaboradorId: string; nivel: string; unidadeId: string | null }): Promise<Leitor> {
    const l = await this.perfilDe(tenantId, v.colaboradorId);
    return { nivel: v.nivel, permissoes: l ? l.permissoes : {}, unidadeId: v.unidadeId };
  }

  /**
   * Os botões de um aviso ABERTO para quem o recebe — os mesmos na mensagem que abre, no toque do modelo e na tela "Para você":
   * o boleto ("Já paguei"), o arquivo do ponto do mês ("Enviar ao contador" e "Ver antes"), o celular ligado ("Não reconheço"),
   * o pedido atrasado ("Já chegou" e "Mudar a previsão"), o feriado e a senha da Secullum ("Como religar?", que só pergunta).
   * `colaboradorId`: quem recebe, para não lhe oferecer pedir algo a ele mesmo.
   * `leitor`: nas compras (F5), os botões saem também da loja e das permissões. Sem ele, nenhum.
   */
  botoesDoAviso(a: { id: string; tenantId: string; tipo: string; chave?: string; unidadeId?: string | null; dados?: any }, nivel: string, colaboradorId?: string | null, leitor: Leitor | null = null): { id: string; titulo: string }[] {
    const presidente = nivel === 'presidente';
    switch (a.tipo) {
      case 'boleto_vencendo':
        // Com a conta no aviso (C3), o "Já paguei" espera o comprovante, venha a conta de onde vier.
        return a.dados?.contaId ? botoesDoAvisoDasContas(a, nivel) : presidente ? botoesDoAvisoDoBoleto(a.dados?.documentoId) : [];
      case 'ponto_do_mes':
        return presidente && temArquivoDoRegem(a.dados) ? botoesDoPontoDoMes(a.id, contadorDoAviso(a.dados)) : [];
      case 'telefone_ligado':
        return presidente ? botoesDoTelefoneLigado(a.dados) : [];
      case 'pedido_atrasado':
        return botoesDoPedidoAtrasado(a.dados?.listaId);
      case 'feriado_chegando':
        return botoesDoFeriado(a.dados?.chave);
      case 'ponto_oficial_parou':
        return botoesDaSenhaDaSecullum();
      // P55 (mig 603): "Pedir um igual" — só o presidente e só com a marca `MISTER_PEDIDO_DE_PLANO` (o toque confere o resto).
      // Vencimentos (fase V2): "Estou resolvendo", "Já renovei" e "Ver o papel" — quem toca é conferido de novo (VD-2).
      case 'vencimento_da_lei':
      case 'vencimento_dia_seguro':
        return typeof a.dados?.papelId === 'string' ? botoesDoVencimento(a.dados.papelId, a.dados) : [];
      // Notas de compra (N3): responder à SEFAZ só o presidente; o gerente anota o que chegou (`mister-notas-compra.service.ts`).
      case 'nota_compra_prontas':
      case 'nota_compra_diferenca':
      case 'nota_compra_faltou':
      case 'nota_compra_desconhecido':
      case 'nota_compra_dia_seguro':
        return botoesDaNota(a, nivel);
      case 'marketing_plano_acabando':
        return botoesDoPlanoAcabando(a.id, nivel);
      // Fiscal do restaurante: "Corrigir", "Mandar ao contador", "Ver na tela" e "Agora não" — o toque confere tudo de novo.
      case 'fiscal_trava':
      case 'fiscal_contador':
      case 'fiscal_datas':
        return botoesDoFiscal(a, nivel);
      // Certidões e caixas do governo (G3): "Ver o caminho", "Já olhei", "É a minha"… Nenhum abre mensagem do governo.
      case 'governo_certidao':
      case 'governo_caixa':
      case 'governo_justica':
        return botoesDoGoverno(a, nivel);
      default:
        // Uma voz só (PV2c): quem trata o toque é o `mister-central.service.ts`, que confere tudo de novo.
        if (ehAvisoDaCentral(a.tipo)) return botoesDoCaso(a);
        if (ehAvisoDasCompras(a.tipo)) return leitor && a.chave ? botoesDasCompras({ ...a, chave: a.chave }, leitor) : [];
        if (ehAvisoDasContas(a.tipo)) return botoesDoAvisoDasContas(a, nivel);
        if (ehAvisoDaAgenda(a.tipo)) return botoesDoAvisoDaAgenda(a, nivel);
        // Segurança dos alimentos (S5): quem trata o toque é o `mister-cozinha.service.ts`, que confere tudo de novo.
        if (ehAvisoDaCozinha(a.tipo)) return botoesDoAvisoDaCozinha(a, colaboradorId);
        // A parte da nuvem da manutenção (M4): uma palavra grava no toque; o resto só pergunta à conversa.
        if (ehAvisoDaManutencaoNaNuvem(a.tipo)) return botoesDaManutencaoNaNuvem(a);
        // Prazos das pessoas (D5): o que a gaveta do prazo oferece e, na gorjeta, fechar o mês com o PIN.
        if (ehAvisoDosPrazos(a.tipo)) return botoesDosPrazos(a, nivel);
        // Pacote do contador (P5): mandar com o PIN, responder, cobrar, pedir o aviso e a tela. O toque confere tudo de novo.
        if (ehAvisoDoPacote(a.tipo)) return botoesDoPacote(a);
        // As taxas, o vale e o consumo (LP5): a mensagem à operadora para conferir, a tela e "Me lembra amanhã". Nenhum manda nada a ninguém.
        if (ehAvisoDasTaxas(a.tipo)) return botoesDasTaxas(a);
        // Lojas nos aplicativos (AP5): abrir, pausar, religar, o link do PIN, o passo a passo e a contestação. O toque confere tudo de novo.
        if (ehAvisoDosAplicativos(a.tipo)) return botoesDosAplicativos(a);
        // Campanhas e vagas (CV5): ver a campanha, deixar para lá, convidar, a tela e "Me lembra amanhã". Nenhum manda campanha nem convida sozinho.
        if (ehDeCampanhaOuDeVaga(a)) return botoesDeCampanhaEVaga(a);
        // O que o Mister pode fazer sem perguntar (SQ3): a frase com o link do PIN, parar, "não desta vez" e dispensar. Nenhum assina.
        if (ehAvisoDasAutorizacoes(a.tipo)) return botoesDaAutorizacao(a);
        // As peças da pasta `pecas`: o que a mensagem mostrou, a tela ou a resposta pronta. Quem trata é o `MisterPecasService`, que confere tudo de novo.
        if (ehAvisoDaPeca(a.tipo)) return botoesDaPecaNoAviso(a);
        // Avaliações e quem teve problema (RC5): o link do PIN, mudar o texto, a desculpa, a ideia para a cozinha e a tela. O toque confere tudo de novo.
        if (ehAvisoDaReputacao(a.tipo)) return botoesDaReputacao(a);
        // Saúde e segurança (SS4): pedir o horário à clínica, o texto a quem fez o programa, passar a tarefa da máquina e a tela.
        if (ehAvisoDaSaude(a.tipo)) return botoesDaSaude(a);
        // Conciliação (CN5): o texto para quem paga, "Reconheço", fechar o mês com o PIN e a tela.
        return ehAvisoDoLeitor(a.tipo) ? botoesDoAvisoDoLeitor(a, nivel) : botoesDaConciliacao(a, nivel);
    }
  }

  /**
   * O papel que espera na caixa do presidente (LD3): o cartão inteiro, com o que se leu dele e o acesso de agora de quem recebe.
   * `undefined` = não é este aviso; `null` = o papel já saiu da caixa. `abertura` = o lembrete, no lugar de quem mandou.
   */
  async papelDaCaixa(a: { tipo: string; titulo: string; dados?: any }, quem: { tenantId: string; colaboradorId: string; telefone: string }, abertura: string | null = null) {
    return a.tipo === 'papel_mandado' && this.caixa ? this.caixa.mensagem(quem, a, abertura) : undefined;
  }

  @Cron(CronExpression.EVERY_MINUTE)
  async rotina(): Promise<void> {
    if (ehServidorLocal() || !avisosLigados() || this.rodando) return;
    this.rodando = true;
    try {
      await this.volta();
    } catch (e: any) {
      if (!semTabela(e)) this.logger.error(`a volta dos avisos falhou — ${e?.message ?? e}`, e?.stack);
    } finally {
      this.rodando = false;
    }
  }

  // ───────────────────────────── as situações de agora ─────────────────────────────

  /** As situações de agora, de todas as empresas (ou só das pedidas, nos testes). Uma consulta por fonte. */
  async situacoes(soEmpresas?: string[], agora: Date = new Date()): Promise<Situacao[]> {
    const so = (col: string) =>
      soEmpresas?.length ? sql`and ${sql.raw(col)} in (${sql.join(soEmpresas.map((t) => sql`${t}::uuid`), sql`, `)})` : sql``;
    const fora: Situacao[] = [];
    // Uma voz só (PV2c): os casos da Central, só nas empresas que ligaram.
    fora.push(...((await this.daCentral?.situacoes(soEmpresas, agora)) ?? []));

    // 1) O vigia. O servidor sem sinal só vira aviso com pedido esperando — e, depois de aberto, segue até o servidor voltar
    //    (senão o aviso "resolveria" quando os pedidos acabam, com o servidor ainda fora).
    const doVigia = await this.incidentesDoVigia(soEmpresas);
    for (const i of doVigia) {
      if (i.regra === 'servidor_sem_sinal' && !(Number(i.esperando) > 0) && !i.jaAberto) continue;
      const s = situacaoDoVigia({ ...i, evidencia: { ...(i.evidencia ?? {}), pedidosEsperando: i.esperando ?? null } }, String(i.loja ?? ''));
      if (s) fora.push(s);
    }

    // 2) O caixa aberto há mais de 24 horas.
    const caixas = linhas(
      await this.db.execute(sql`
        select s.id::text as id, s.tenant_id::text as "tenantId", s.unidade_id::text as "unidadeId", s.origem,
               floor(extract(epoch from (now() - s.aberta_em)) / 3600)::int as horas, col.nome as "abertoPor",
               coalesce(u.nome, emp.nome) as loja
          from caixa_sessao s
          join empresa emp on emp.id = s.tenant_id and emp.deleted_at is null
          left join unidade u on u.id = s.unidade_id and u.tenant_id = s.tenant_id
          left join colaborador col on col.id = s.aberta_por_id and col.tenant_id = s.tenant_id
         where s.status = 'aberta' and s.aberta_em < now() - interval '24 hours' ${so('s.tenant_id')}`),
    );
    for (const c of caixas) fora.push(situacaoDoCaixa({ ...c, horas: Number(c.horas) || 24, abertoPor: c.abertoPor ?? null }, String(c.loja ?? '')));

    // 3) A chave de IA da empresa parada (banco sem a 415: nada).
    try {
      const chaves = linhas(
        await this.db.execute(sql`
          select ic.tenant_id::text as "tenantId", ic.situacao from ia_credencial ic
            join empresa emp on emp.id = ic.tenant_id and emp.deleted_at is null
           where ic.situacao in ('sem_credito', 'teto_atingido', 'chave_recusada') ${so('ic.tenant_id')}`),
      );
      for (const k of chaves) {
        const s = situacaoDaChave(k);
        if (s) fora.push(s);
      }
    } catch (e: any) {
      if (!semTabela(e)) throw e;
    }

    // 3a) Parte 2 do ponto oficial: a senha da Secullum recusada — o ponto parou de chegar (uma vez por episódio).
    fora.push(...(await this.senhasDaSecullum(so)));

    // 3b) O segredo tirado da resposta do Mister nas últimas 24 horas (aviso SÓ da distribuição → suporte da DMS). Um por
    //     pergunta; fecha sozinho quando passa das 24 horas. Nunca o segredo: a hora e as consultas daquela resposta.
    try {
      const notas = sql`case when jsonb_typeof(p.conferencia) = 'array' then p.conferencia else '[]'::jsonb end`;
      const trilha = sql`case when jsonb_typeof(p.ferramentas) = 'array' then p.ferramentas else '[]'::jsonb end`;
      const segredos = linhas(
        await this.db.execute(sql`
          select p.id::text as id, p.tenant_id::text as "tenantId", to_char(p.criado_em at time zone ${FUSO_SQL}, 'DD/MM HH24:MI') as quando,
                 (select coalesce(jsonb_agg(distinct f ->> 'nome'), '[]'::jsonb) from jsonb_array_elements(${trilha}) f where (f ->> 'ok')::boolean) as consultas
            from mister_pergunta p
            join empresa emp on emp.id = p.tenant_id and emp.deleted_at is null
           where p.criado_em > now() - make_interval(hours => ${SEGREDO_ABERTO_H}::int) and ${notas} ? 'segredo' ${so('p.tenant_id')}
           order by p.criado_em desc
           limit 200`),
      );
      for (const s of segredos)
        fora.push(situacaoDoSegredo({ tenantId: s.tenantId, perguntaId: s.id, quando: String(s.quando), consultas: Array.isArray(s.consultas) ? s.consultas : [] }));
    } catch (e: any) {
      if (!semTabela(e)) throw e;
    }

    // 3b') O relatório do Mister que não saiu por FALHA nas últimas 24 horas (aviso SÓ da distribuição → suporte da DMS): um
    //      por relatório e período, com as pessoas juntas e o motivo da tentativa mais recente (a falha do toque no convite fica
    //      na trilha, `falha`). Fecha quando o relatório sai pelo toque ou quando a última tentativa passa das 24 horas; o que
    //      já fechou não reabre. As empresas pelas regras dos relatórios (poucas linhas), e cada uma pelo índice
    //      (tenant_id, criado_em) — a volta roda a cada minuto, sem varrer a tabela inteira.
    try {
      const falha = sql`coalesce(nullif(r.trilha ->> 'falha', ''), r.motivo)`;
      const naoSairam = linhas(
        await this.db.execute(sql`
          select r.tenant_id::text as "tenantId", r.tipo, r.referencia::text as referencia, count(*)::int as pessoas,
                 (array_agg(${falha} order by r.concluido_em desc))[1] as motivo,
                 to_char(max(r.concluido_em) at time zone ${FUSO_SQL}, 'DD/MM HH24:MI') as quando
            from mister_relatorio r
            join empresa emp on emp.id = r.tenant_id and emp.deleted_at is null
           where r.tenant_id in (select g.tenant_id from mister_relatorio_regra g where true ${so('g.tenant_id')})
             and r.criado_em > now() - make_interval(days => ${RELATORIO_NAO_SAIU_DIAS}::int)
             and r.situacao = 'nao_enviado'
             and r.concluido_em > now() - make_interval(hours => ${RELATORIO_NAO_SAIU_H}::int)
             and (r.motivo not in (${sql.join(NAO_SAIU_SEM_FALHA.map((m) => sql`${m}`), sql`, `)})
                  or (r.motivo in (${CONVITE_ENVIADO}, ${FAZENDO_NO_TOQUE}) and r.trilha ? 'falha'))
             and not exists (
                   select 1 from mister_aviso a
                    where a.tenant_id = r.tenant_id and a.tipo = 'relatorio_nao_saiu' and a.situacao = 'resolvido'
                      and a.chave = 'relatorio:' || r.tipo || ':' || r.referencia::text
                      and a.aberto_em > now() - make_interval(days => ${RELATORIO_NAO_SAIU_DIAS + 1}::int))
           group by r.tenant_id, r.tipo, r.referencia
           order by max(r.concluido_em) desc
           limit 200`),
      );
      for (const r of naoSairam)
        fora.push(situacaoDoRelatorioQueNaoSaiu({ tenantId: r.tenantId, tipo: String(r.tipo), referencia: String(r.referencia), pessoas: Number(r.pessoas), motivo: String(r.motivo ?? ''), quando: String(r.quando) }));
    } catch (e: any) {
      if (!semTabela(e)) throw e;
    }

    // 3b'') A enxurrada (mig 592): a empresa em que o teto segurou avisos nas últimas 24 horas (SÓ da distribuição). Um por
    //       empresa, com as contagens; fecha sozinho quando passam 24 horas sem segurar nada.
    try {
      const enxurradas = linhas(
        await this.db.execute(sql`
          select d.tenant_id::text as "tenantId", count(*)::int as segurados, count(distinct d.colaborador_id)::int as pessoas,
                 array_agg(distinct d.assunto) as assuntos, to_char(min(d.em) at time zone ${FUSO_SQL}, 'DD/MM HH24:MI') as desde
            from mister_diario d
            join empresa emp on emp.id = d.tenant_id and emp.deleted_at is null
           where d.barrou in ('teto_hora', 'teto_dia') and d.em > now() - interval '24 hours' ${so('d.tenant_id')}
           group by d.tenant_id`),
      );
      for (const e of enxurradas)
        fora.push(situacaoDaEnxurrada({ tenantId: e.tenantId, segurados: Number(e.segurados), pessoas: Number(e.pessoas), assuntos: (e.assuntos ?? []).map(String), desde: String(e.desde) }));
    } catch (e: any) {
      if (!semTabela(e)) throw e;
    }

    // 3c) Versão 6, M6a: os telefones ligados ao Mister nas últimas 24 horas (o aviso de SEGURANÇA aos presidentes, com
    //     "Não reconheço"). Um por ligação; fecha calado quando passa das 24 horas.
    for (const l of await this.telefonesLigados(soEmpresas)) fora.push(situacaoDoTelefoneLigado({ ...l, loja: l.loja ?? null }));
    //     Versão 6, M6c: o "Perdi o celular" (as sessões encerradas) e o WhatsApp desligado pelo suporte da DMS, nas
    //     últimas 24 horas — aos presidentes, sem botão; fecha calado.
    for (const l of await this.acessosEncerrados(soEmpresas))
      fora.push(situacaoDoAcessoEncerrado({ ...l, loja: l.loja ?? null, por: l.por ?? null, final: l.telefone ? String(l.telefone).slice(-4) : null }));
    //     D-AG-63 (mig 598): o PIN de aprovação criado ou trocado nas últimas 24 horas — aos presidentes, sem botão.
    for (const l of await this.pinsDeAprovacao(soEmpresas)) fora.push(situacaoDoPinDeAprovacao({ ...l, loja: l.loja ?? null, trocou: l.trocou === true }));

    // 4) O certificado digital da nota perto de vencer (a emissão ou a busca das notas de compra ligada).
    fora.push(...(await this.certificadosNasSituacoes(so, agora)));

    // 5) A nota fiscal que gastou todas as reconsultas (o MESMO número do fiscal) e segue sem resposta. O índice parcial das
    //    pendentes (`idx_nota_pendente_consulta`) faz a consulta ler só as pendentes.
    const notas = linhas(
      await this.db.execute(sql`
        select n.id::text as id, n.tenant_id::text as "tenantId", n.unidade_id::text as "unidadeId", n.numero, n.serie,
               n.tentativas_consulta as tentativas, n.emitida_em as "emitidaEm", coalesce(u.nome, emp.nome) as loja
          from nota_fiscal n
          join empresa emp on emp.id = n.tenant_id and emp.deleted_at is null
          left join unidade u on u.id = n.unidade_id and u.tenant_id = n.tenant_id
         where n.status = 'pendente' and coalesce(n.simulada, false) = false and n.chave is not null
           and n.tentativas_consulta >= ${MAX_TENTATIVAS_CONSULTA_DA_NOTA} ${so('n.tenant_id')}`),
    );
    for (const n of notas) {
      fora.push(
        situacaoDaNotaSemResposta(
          { ...n, unidadeId: n.unidadeId ?? null, numero: Number(n.numero), serie: Number(n.serie), tentativas: Number(n.tentativas), emitidaEm: n.emitidaEm ? new Date(n.emitidaEm) : null },
          String(n.loja ?? ''),
        ),
      );
    }

    // 6) O canal desconectado: o iFood sem responder à busca de pedidos (marcado pela própria busca — `IfoodService.anotarSaude`)
    //    e a 99 com o login recusado (o código que a 99 devolveu, gravado pelo serviço da 99). A tabela é pequena (uma linha
    //    por canal por empresa) e só da nuvem.
    const canais = linhas(
      await this.db.execute(sql`
        select i.id::text as "integracaoId", i.tenant_id::text as "tenantId", i.unidade_id::text as "unidadeId", i.canal,
               i.config ->> 'semRespostaDesde' as desde, i.config ->> 'semRespostaMotivo' as motivo,
               i.config ->> 'lastAuthErrno' as errno, coalesce(u.nome, emp.nome) as loja
          from integracao i
          join empresa emp on emp.id = i.tenant_id and emp.deleted_at is null
          left join unidade u on u.id = i.unidade_id and u.tenant_id = i.tenant_id
         where i.ativo and i.canal in ('ifood', '99food')
           and ((i.canal = 'ifood' and jsonb_exists(coalesce(i.config, '{}'::jsonb), 'semRespostaDesde'))
                or (i.canal = '99food' and i.config ->> 'lastAuthErrno' is not null)) ${so('i.tenant_id')}`),
    );
    for (const c of canais) {
      const base = { tenantId: c.tenantId, unidadeId: c.unidadeId ?? null, integracaoId: c.integracaoId };
      const s =
        c.canal === 'ifood'
          ? situacaoDoIfoodSemResposta({ ...base, desde: new Date(c.desde), motivo: c.motivo ?? null }, String(c.loja ?? ''), agora)
          : situacaoDa99SemLogin({ ...base, errno: Number(c.errno) }, String(c.loja ?? ''));
      if (s) fora.push(s);
    }

    // 6b) O CHAT do iFood sem ninguém respondendo: a ponte do chat ligada nos ajustes e nenhum PC respondendo pelo iFood (o
    //     Gestor da ponte caiu para o login, ou a ponte parou de dar sinal). Só ABRE com pedido do iFood em andamento — a
    //     ponte desligada de madrugada não incomoda ninguém — e, depois de aberto, segue até alguém voltar a responder
    //     (senão "resolveria" quando os pedidos acabam, com o chat ainda sem resposta).
    const chats = await this.chatsSemResposta(soEmpresas);
    if (chats.length) {
      const jaAbertos = new Set(
        linhas(
          await this.db.execute(sql`
            select a.tenant_id::text || '|' || a.chave as k from mister_aviso a
             where a.situacao = 'aberto' and a.chave like 'chat:ifood:%' ${so('a.tenant_id')}`),
        ).map((x) => String(x.k)),
      );
      for (const c of chats) {
        const s = situacaoDoChatSemResposta(c, c.loja);
        if (c.pedidos > 0 || jaAbertos.has(`${s.tenantId}|${s.chave}`)) fora.push(s);
      }
    }
    // 6c) O chat do iFood ou da 99 que parou de ENVIAR (ERR-1942): a ponte ligada e logada, e nada do que o Regem manda sai. À
    //     DMS sempre — quando a plataforma muda a tela, quem conserta é ela. À loja, com o que fazer; menos quando o iFood já
    //     está sem ninguém respondendo (6b): a causa é essa, e o que fazer é outro.
    for (const c of await this.chatsMudos(soEmpresas)) {
      fora.push(situacaoDoChatQueNaoEnvia(c));
      const semNinguem = c.canal === 'ifood' && chats.some((x) => x.tenantId === c.tenantId && x.unidadeId === c.unidadeId);
      if (c.lojaAvisada || !semNinguem) fora.push(situacaoDoChatMudo(c));
    }
    // 6d) O canal pausado (ou a loja fechada por dia especial) que continua recebendo pedidos (ERR-1939).
    fora.push(...(await situacoesDoCanalPausado(this.db, so, agora)));

    // 7) O pedido parado. Nasce DESLIGADO: só nas empresas que ligaram, com o tempo que escolheram.
    fora.push(...(await this.pedidosParados(so)));

    // 8) O boleto lançado por foto perto de vencer (M3a parte 4): a conta a pagar em aberto que veio de um documento do
    //    Mister, de 3 dias antes até 30 dias depois do vencimento, contados do "hoje" do aviso (o dia muda às 9h da loja).
    //    A antecedência de cada empresa é conferida na volta, com a regra. Banco sem a 439: nada.
    //    Com `CONTAS_CONFERIDAS` ligada, quem diz o que vence é a fonte 19 (toda conta lançada, e não só a da foto).
    const dia = diaDoAvisoDoBoleto(agora);
    const dasContas = await situacoesDasContas(this.db, this.contas, soEmpresas, agora);
    if (!dasContas) try {
      const boletos = linhas(
        await this.db.execute(sql`
          select t.tenant_id::text as "tenantId", t.unidade_id::text as "unidadeId", t.id::text as "tituloId", d.id::text as "documentoId",
                 d.beneficiario, round(t.valor * 100)::bigint as "valorCentavos", t.vencimento::text as vencimento,
                 d.linha_digitavel as "linhaDigitavel", d.dados ->> 'pix' as pix, (t.vencimento - ${dia}::date)::int as dias
            from titulo_financeiro t
            join mister_documento d on d.titulo_id = t.id and d.tenant_id = t.tenant_id and d.situacao = 'lancado'
            join empresa emp on emp.id = t.tenant_id and emp.deleted_at is null
           where t.status = 'aberto' and t.tipo = 'pagar' and t.vencimento is not null
             and t.vencimento between ${dia}::date - ${BOLETO_VENCIDO_ATE_DIAS}::int and ${dia}::date + ${ANTECEDENCIAS_DO_BOLETO[0]}::int
             ${semAsQueEsperamOComprovante(sql`t.id`, sql`t.tenant_id`)} ${so('t.tenant_id')}`),
      );
      for (const b of boletos)
        fora.push(situacaoDoBoleto({ ...b, unidadeId: b.unidadeId ?? null, valorCentavos: Number(b.valorCentavos), dias: Number(b.dias) }));
    } catch (e: any) {
      if (!semTabela(e)) throw e;
    }
    // 9) O ponto esquecido (M3e): os turnos de ontem e de hoje da escala (a alocação ativa, com colaborador, sem falta
    //    lançada), com as marcações de entrada e de saída que caíram na janela de cada turno — de 3 h antes do início a 6 h
    //    depois do fim (o turno que vira a meia-noite termina no dia seguinte). Só as lojas que USAM o ponto: o módulo do
    //    terminal ligado e alguma marcação nos últimos 14 dias — senão todo turno pareceria "sem a entrada".
    fora.push(...(await this.pontosEsquecidos(so, agora)));
    // 10) O arquivo do ponto do mês (M3e parte 2): do dia 1 às 06:00 da loja até o dia 5, o fechamento do mês anterior que
    //     a rotina do dia 1 gravou e ainda não foi mandado à contabilidade, das empresas que usaram o ponto no mês.
    fora.push(...(await this.pontosDoMes(so, agora)));
    // 11) A validade pendente (P1 de "Pedidos e recebimento", mig 504): as linhas recebidas com "não sei", por pedido. Só o
    //     que chegou ANTES das 9h do dia do aviso (o recebido de noite avisa na manhã seguinte); o marco é o dia, então o aviso
    //     aberto lembra uma vez por dia até a última validade ser informada.
    try {
      const pendentes = linhas(
        await this.db.execute(sql`
          select cl.tenant_id::text as "tenantId", cl.unidade_id::text as "unidadeId", cl.id::text as "listaId", cl.nome as pedido,
                 cl.recebida_em as "recebidaEm", count(*)::int as itens,
                 (array_agg(coalesce(ie.nome_comercial, ie.nome) order by ie.nome))[1:3] as nomes
            from compra_item ci
            join compra_lista cl on cl.id = ci.lista_id and cl.tenant_id = ci.tenant_id and cl.deleted_at is null
            join item_estoque ie on ie.id = ci.item_id and ie.tenant_id = ci.tenant_id
            join empresa emp on emp.id = cl.tenant_id and emp.deleted_at is null
           where ci.validade_pendente
             and coalesce(cl.recebida_em, cl.created_at) < ((${dia} || ' ' || ${String(HORA_DO_AVISO_DO_BOLETO).padStart(2, '0')} || ':00')::timestamp at time zone ${FUSO_SQL})
             ${so('ci.tenant_id')}
           group by cl.id
           order by cl.recebida_em
           limit 500`),
      );
      for (const v of pendentes)
        fora.push(situacaoDaValidadePendente({ ...v, unidadeId: v.unidadeId ?? null, itens: Number(v.itens), nomes: Array.isArray(v.nomes) ? v.nomes.map(String) : [], dia }));
    } catch (e: any) {
      if (!semTabela(e)) throw e;
    }
    // 12) O pedido atrasado (P3 de "Pedidos e recebimento", PR-6): o pedido de compra ainda aberto cuja previsão de recebimento
    //     ficou para trás — a partir das 10h do dia seguinte a ela. O marco é o dia (vira às 10h): lembra uma vez por dia até
    //     receber ou excluir o pedido (aí ele sai da lista e o aviso fecha).
    try {
      const diaDoAtraso = diaDoAvisoDeAtraso(agora);
      const atrasados = linhas(
        await this.db.execute(sql`
          select cl.tenant_id::text as "tenantId", cl.unidade_id::text as "unidadeId", cl.id::text as "listaId", cl.nome as pedido,
                 f.nome as fornecedor, cl.data_recebimento::text as previsao
            from compra_lista cl
            join empresa emp on emp.id = cl.tenant_id and emp.deleted_at is null
            left join fornecedor f on f.id = cl.fornecedor_id and f.tenant_id = cl.tenant_id
           where cl.deleted_at is null and cl.status <> 'recebida' and cl.recebida_em is null
             and cl.data_recebimento < ${diaDoAtraso}::date
             ${so('cl.tenant_id')}
           order by cl.data_recebimento
           limit 500`),
      );
      for (const p of atrasados)
        fora.push(situacaoDoPedidoAtrasado({ ...p, unidadeId: p.unidadeId ?? null, fornecedor: p.fornecedor ?? null, dia: diaDoAtraso }));
    } catch (e: any) {
      if (!semTabela(e)) throw e;
    }
    // 13) O feriado chegando (H2b dos dias especiais): nasce DESLIGADO — só nas empresas que ligaram. A lista é a MESMA da tela
    //     (`DiasEspeciaisService.semResposta`), até 10 dias depois do "hoje" do aviso (vira às 10h). Respondido (na tela, na
    //     faixa ou pelo Mister), o feriado sai da lista e o aviso fecha.
    fora.push(...(await this.feriadosChegando(so, agora)));
    // 11) O gasto do WhatsApp oficial (G2 do protótipo `mockups/regem-whatsapp-gasto.html`; mig 445/446): o gasto do mês
    //     que a nuvem guardou lendo a Meta, contra os valores de cada empresa, e a franquia do atendimento de cada número.
    fora.push(...(await this.gastosDoWhatsapp(so, agora)));
    // 14) O marketing do Liame (PC11c; protótipo P49, D-PC-44 e D-PC-46): os quatro avisos que o Liame abre e fecha pela
    //     referência e "o Liame parou de mandar o resumo" (8 dias sem resumo). Só das lojas liberadas AGORA (V130); a loja que
    //     deixou de valer fecha o aviso calada. Nunca derruba a volta: sem ler, o que está aberto fica como está.
    fora.push(...(await this.marketingNasSituacoes(soEmpresas, agora)));
    // 15) A contratação (frente 1, migs 580 e 581; protótipo `regem-contratacao-intermitente.html`): a pré-entrevista
    //     concluída, o candidato que pediu uma pessoa e o turno da Escala que segue sem ninguém; e o turno oferecido sem
    //     gente (frente 3, migs 589 e 590).
    fora.push(...(await this.avisosDaContratacao(so, agora)));
    // 16) Os dois lembretes do trabalho (C6 do AG0): a caixa do DET toda segunda e o repasse do consignado nos dias 10, 15 e
    //     18. Nascem DESLIGADOS — só nas empresas que ligaram; fora da janela, fecham calados.
    fora.push(...(await this.lembretesDoTrabalho(so, agora)));
    // 17) A rotina da loja que saiu do normal (AG5): a venda bem abaixo de um dia igual e o fechamento de caixa que se repete.
    //     Nascem DESLIGADOS; a leitura que falha não derruba a volta nem fecha o que está aberto.
    fora.push(
      ...(await lerRotinaDaLoja(this.db, so, agora, (oQue, e) => this.logger.warn(`${oQue}: não li nesta volta — ${e?.message ?? e}`))),
    );
    // 18) Vencimentos (V1; protótipo `regem-vencimentos.html`, VD-4): o papel guardado que chegou ao último dia seguro (o
    //     vencimento menos a folga), a partir das 9h da loja, e o que venceu sem a baixa. Banco sem a 602: nada.
    //      O aluguel e o seguro que já são um contrato com a data conferida falam por lá (CX5; protótipo `regem-caixa-e-contratos.html`, CX-11), e o
    //      aviso do papel se cala. Só com `CONTRATOS_DA_LOJA` ligada; a leitura que falha não fecha o que está aberto.
    const dosContratos = await situacoesDosContratosNaVolta(this.db, this.dosContratos, (t, tipo) => this.comOAvisoLigado(t, tipo), soEmpresas, agora);
    fora.push(...dosContratos.situacoes, ...semOsDoContrato(await this.vencimentosNasSituacoes(so, agora), dosContratos.falam));
    // 18z) Regras do salão e treino da equipe (ST5; protótipo `regem-salao-e-treino.html`): a noite de show, as contas para conferir, o som, o curso e a aula que
    //      ninguém leu. Só com `REGRAS_DO_SALAO` ligada, e a aula, com `TREINO_DA_EQUIPE`; a leitura que falha não fecha nada.
    fora.push(...(await situacoesDoSalaoNaVolta(this.db, this.doSalao, (t, tipo) => this.comOAvisoLigado(t, tipo), soEmpresas, agora)));
    // 18a) Quando o fiscal chega (QF1 e QF2; protótipo `regem-quando-o-fiscal-chega.html`): a visita aberta na loja, a decisão que não chegou e, sem o leitor, o papel que
    //      espera o presidente. Só com `FISCALIZACAO` ligada; o último dia seguro do papel é o aviso acima.
    fora.push(...(await situacoesDaFiscalizacao(this.db, so, agora)));
    // 18b) O leitor de documentos (LD3 e LD4; protótipo `regem-leitor-de-documentos.html`): o papel que o gerente mandou ao presidente e
    //      o consumo de luz, água ou gás fora do normal. Só com `LEITOR_DE_PAPEIS` ligada.
    fora.push(...(await situacoesDoLeitor(this.db, so, (tenantId, unidadeId) => this.modulos.ativo(tenantId, unidadeId, MODULO).catch(() => false), agora)));
    // 18c) Dados e câmeras (protótipo `regem-dados-da-loja.html`): os pedidos de dados (CD1; o último dia seguro é obrigatório), o caso de
    //      vazamento, as câmeras e a folha a conferir (CD2 e CD3, comuns). A leitura que falha não fecha o que está aberto.
    fora.push(...(await situacoesDosDados(this.db, so, agora)));
    // 19) As notas de compra pela SEFAZ (N3; protótipo `regem-notas-de-compra-sefaz.html`): as que bateram, a diferença, o "não
    //     chegou", o fornecedor fora do cadastro e o último dia seguro. Só das lojas com a busca ligada.
    fora.push(...(await this.notasNasSituacoes(soEmpresas, agora)));
    // 20) O fiscal do restaurante (fase FR4; protótipo `regem-fiscal-do-restaurante.html`, FR-11): o que trava a nota, o que o
    //     contador tem de responder e as datas. Só ao presidente; a leitura que falha não fecha o que está aberto.
    if (this.doFiscal) fora.push(...(await this.doFiscal.situacoes(soEmpresas, agora)));
    // 21) Contas a pagar (C3; protótipo `regem-contas-a-pagar.html`): o que vence, a segurada, o aviso de corte, a de todo mês que não
    //     chegou, o pagamento no extrato, o fornecedor que mudou e a devolução do Pix. Só com `CONTAS_CONFERIDAS` ligada.
    if (dasContas) fora.push(...dasContas);
    // 22) A conciliação (CN5; protótipo `regem-conciliacao.html`): um aviso por recebimento que pede o presidente, o mês que bateu e o
    //     extrato que ficou para trás. A leitura que falha não fecha o que está aberto.
    if (this.daConciliacao) fora.push(...(await this.daConciliacao.situacoes(soEmpresas, agora)));
    // 23) A agenda de impostos e obrigações (O3; protótipo `regem-agenda-obrigacoes.html`): o último dia seguro, a guia que não chegou, o que
    //     vence, a declaração sem recibo, a janela, o caixa e o 13º. Só com `AGENDA_OBRIGACOES` ligada.
    // 23b) O caixa dos próximos dias (CX2; protótipo `regem-caixa-e-contratos.html`), lido antes dela: onde ele tem a conta inteira, a mesma
    //      falta de dinheiro não sai também pela agenda. Só com `CAIXA_90_DIAS` ligada; a leitura que falha não fecha o que está aberto.
    const doCaixa = await situacoesDoCaixaNaVolta(this.db, this.doCaixa, (t) => this.comOAvisoLigado(t, 'caixa_dias'), soEmpresas, agora);
    fora.push(...doCaixa.situacoes);
    fora.push(...(await situacoesDaAgenda(this.db, this.agenda, soEmpresas, agora, doCaixa.quemFala)));
    // 24) As certidões, as caixas do governo e o Diário da Justiça (G3; protótipo `regem-certidoes-e-caixas.html`): só ao presidente. A
    //     leitura que falha não fecha o que está aberto.
    if (this.doGoverno) fora.push(...(await this.doGoverno.situacoes(soEmpresas, agora)));
    // 24b) As compras (F5; protótipo `regem-compras-e-fornecedores.html`): o pedido que sai hoje, o preço que mudou, o que chegou diferente, a
    //      resposta do fornecedor e a entrega de quem atrasa. Só com `COMPRAS_PRONTAS` ligada; o que não se leu não fecha. E o prato que a nota
    //      apertou (LP-7; protótipo `regem-lucro-do-prato-e-taxas.html`), só com `LUCRO_DO_PRATO`: com o preço do insumo, sai uma mensagem só.
    fora.push(...(await situacoesDasComprasNaVolta(this.db, this.compras, soEmpresas, agora, this.lucro, this.config)));
    // 25) A manutenção preventiva (M1; protótipo `regem-manutencao-preventiva.html`): a limpeza ou a revisão que chegou à hora, e o lembrete
    //     quando atrasa. Só das lojas que ligaram o lembrete em Configurações › Manutenção.
    fora.push(...(await situacoesDaManutencaoNaVolta(this.db, this.manutencao, soEmpresas, agora)));
    // 26) A saúde e segurança (SS1; protótipo `regem-saude-e-seguranca.html`): o exame, o treino e a peça que chegaram à data, uma por
    //     pessoa. Só com `SAUDE_E_SEGURANCA` ligada e o ajuste da empresa; a leitura que falha não fecha o que está aberto.
    fora.push(...(await situacoesDaSaude(this.db, this.memoriaDaSaude, so, agora)));
    // 26b) O prazo de comunicar um acidente (SS3): ligado de fábrica, sem o nome de quem se machucou, até o número voltar.
    fora.push(...(await situacoesDosAcidentes(this.db, so, agora)));
    // 27) A parte da nuvem da manutenção (M4; protótipo `regem-manutencao-preventiva.html`): a queda de luz e o prazo da distribuidora, os
    //     orçamentos, e consertar ou trocar. Só a empresa que usa é lida; a leitura que falha não fecha o que está aberto.
    fora.push(...(await situacoesDaManutencaoNaNuvem(this.db, this.memoriaDaManutencao, soEmpresas, agora)));
    // 28) Os prazos das pessoas e a gorjeta do mês (D5; protótipo `regem-prazos-das-pessoas.html`): um aviso por prazo, e a conta do mês a
    //     partir do dia 1º. Só com `PRAZOS_DAS_PESSOAS` ligada; a leitura que falha não fecha o que está aberto.
    if (this.dosPrazos) fora.push(...(await this.dosPrazos.situacoes(soEmpresas, agora)));
    // 29) A segurança dos alimentos (S5; protótipo `regem-seguranca-dos-alimentos.html`): a medida, o produto recolhido, o cliente que passou
    //     mal, a regra nova do estado e o cadastro. Só com `SEGURANCA_DOS_ALIMENTOS` ligada; a leitura que falha não fecha o que está aberto.
    if (this.daCozinha) fora.push(...(await this.daCozinha.situacoes(soEmpresas, agora)));
    // 30) O pacote do contador (P5; protótipo `regem-pacote-do-contador.html`): o mês montado e, ao gerente, o que falta da loja dele; depois do envio, o que mudou,
    //     o recibo e o que o escritório escreveu ou mandou. Só com `PACOTE_DO_CONTADOR` ligada; a leitura que falha não fecha o que está aberto.
    if (this.doPacote) fora.push(...(await this.doPacote.situacoes(soEmpresas, agora)));
    // 31) As taxas, o vale e as contas de consumo (LP5; protótipo `regem-lucro-do-prato-e-taxas.html`): o vale acima do limite, a resposta da operadora, a
    //     antecipação, a conta que subiu, a água com a loja fechada e a internet; ao gerente, as fotos do relógio. Só com `LUCRO_DO_PRATO` ligada; o que não se leu
    //     não fecha.
    fora.push(...(await situacoesDasTaxasNaVolta(this.db, this.lucro, soEmpresas, agora)));
    // 31) As lojas nos aplicativos (AP5; protótipo `regem-lojas-nos-aplicativos.html`): a loja fechada na hora de abrir, o produto, o preço e o horário diferentes, o
    //     cancelamento que dá para contestar e a data da bebida. Só com `LOJAS_NOS_APLICATIVOS` ligada; a leitura que falha não fecha o que está aberto.
    if (this.dosAplicativos) fora.push(...(await this.dosAplicativos.situacoes(soEmpresas, agora)));
    // 31) As campanhas (CV1 e CV5; protótipo `regem-campanhas-e-vagas.html`): o teto do mês chegou, a proposta que espera o presidente e a verba do anúncio que
    //     acaba antes. Só com `CAMPANHAS_COM_TETO` ligada; a leitura que falha não fecha o que está aberto.
    fora.push(...(await situacoesDasCampanhasNaVolta(this.db, soEmpresas, agora, this.dasCampanhas())));
    // 32) As vagas em ordem (CV5; o mesmo protótipo): as fichas que esperam resposta, o horário que a pessoa escolheu e a que não pode ir. Só com
    //     `VAGAS_EM_ORDEM` ligada; a empresa que não se leu fica com os avisos como estão.
    fora.push(...(await situacoesDasVagasNaVolta(this.db, this.modulos, soEmpresas, agora)));
    // 32) As avaliações e quem teve problema (RC5; protótipo `regem-avaliacoes-e-clientes.html`): a avaliação que espera resposta, o motivo que se repete, a desculpa,
    //     o limite dos brindes e a semana. Só com `AVALIACOES_COM_RESPOSTA` ligada; a leitura que falha não fecha o que está aberto.
    if (this.daReputacao) fora.push(...(await this.daReputacao.situacoes(soEmpresas, agora)));
    // 33) O que o Mister pode fazer sem perguntar (AG12; protótipo `regem-mister-autorizacoes.html`): a autorização que parou sozinha. Só com
    //     `MISTER_AUTORIZACOES` ligada; a leitura que falha não fecha o que está aberto.
    fora.push(...(await situacoesDasAutorizacoes(this.db, soEmpresas, agora)));
    // 34) As peças da pasta `pecas` (QP4, OL4, VI4 e EF4): cada uma só com a chave dela; a que não se leu fica com os avisos como estão.
    if (this.dasPecas) fora.push(...(await this.dasPecas.situacoes((t, tipo) => this.comOAvisoLigado(t, tipo), soEmpresas, agora)));
    return fora;
  }

  /** Lojas nos aplicativos (AP5) e avaliações (RC5): o que este aviso diz ainda pede alguém agora? Os das outras frentes, sempre. */
  private async aindaPede(a: { tenantId: string; tipo: string; dados?: any }): Promise<boolean> {
    return (await this.queAindaPedem(a.tenantId, [{ ...a, aberto: true }])).length > 0;
  }

  /** Destes avisos, os que ainda valem mostrar: sai o aberto das lojas nos aplicativos ou das avaliações que alguém já resolveu e que a próxima volta fecha. */
  async queAindaPedem<A extends { tipo: string; aberto: boolean; dados?: any }>(tenantId: string, avisos: A[]): Promise<A[]> {
    const sairam = new Set<A>();
    const fontes = [[ehAvisoDosAplicativos, this.dosAplicativos], [ehAvisoDaReputacao, this.daReputacao]] as const;
    for (const [eDela, fonte] of fontes) {
      const confere = avisos.filter((a) => a.aberto && eDela(a.tipo));
      if (!confere.length) continue;
      const pedem = (await fonte?.aindaPedem(confere.map((a) => ({ tenantId, tipo: a.tipo, dados: a.dados })))) ?? [];
      confere.forEach((a, i) => pedem[i] || sairam.add(a));
    }
    return sairam.size ? avisos.filter((a) => !sairam.has(a)) : avisos;
  }

  /** Destas empresas, as que deixam este aviso ligado. */
  private async comOAvisoLigado(empresas: string[], tipo: TipoDeAviso): Promise<ReadonlySet<string>> {
    if (!empresas.length) return new Set();
    const regras = await this.config.regrasDe(empresas);
    return new Set(empresas.filter((t) => regras.get(t)?.get(tipo)?.ligado));
  }

  /**
   * As notas de compra que ainda pedem resposta, lidas pelo MESMO serviço da tela (`NotasCompraService.paraOMister`, a régua do
   * casamento); as regras de cada aviso estão em `mister-avisos-notas-compra.ts`. Com a busca desligada, nada — e o que estava
   * aberto fecha calado. A empresa que não deu para ler continua com os avisos como estão (V37): não fecham nem lembram.
   */
  private async notasNasSituacoes(soEmpresas: string[] | undefined, agora: Date): Promise<Situacao[]> {
    const s = notasSefazDisponivel() ? this.notasDeCompra() : null;
    if (!s) return [];
    const tipos = sql.join(TIPOS_DE_NOTA_DE_COMPRA.map((t) => sql`${t}`), sql`, `);
    const dasEmpresas = (empresas: string[]) => sql`and tenant_id = any(${`{${empresas.join(',')}}`}::uuid[])`;
    const comoEstao = async (empresas: string[] | undefined): Promise<Situacao[]> =>
      linhas(
        await this.db.execute(sql`
          select tenant_id::text as "tenantId", unidade_id::text as "unidadeId", tipo, chave, titulo, detalhe,
                 coalesce(dados, '{}'::jsonb) - 'marcoAnterior' - 'cientes' as dados
            from mister_aviso
           where situacao = 'aberto' and tipo in (${tipos}) ${empresas?.length ? dasEmpresas(empresas) : sql``}`),
      ).map((a) => ({ ...a, unidadeId: a.unidadeId ?? null }) as Situacao);
    try {
      const { notas, naoLidas } = await s.paraOMister(soEmpresas);
      const lidas = [...new Set(notas.map((n) => n.tenantId))];
      // Os que já existiram: a pergunta respondida não volta, o lote aberto só encolhe e o "Pode avisar" sai uma vez.
      const vistos = lidas.length
        ? linhas(
            await this.db.execute(sql`
              select tenant_id::text as "tenantId", tipo, chave, situacao = 'aberto' as aberto, coalesce(dados, '{}'::jsonb) as dados,
                     to_char(aberto_em at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as "abertoEm"
                from mister_aviso
               where tipo in (${tipos}) and ${sqlAindaVisto} ${dasEmpresas(lidas)}`),
          )
        : [];
      return [...situacoesDasNotas(notas, vistos as AvisoDaNotaVisto[], agora), ...(naoLidas.length ? await comoEstao(naoLidas) : [])];
    } catch (e: any) {
      if (semTabela(e)) return [];
      this.logger.warn(`notas de compra: não li nesta volta — ${e?.message ?? e}`);
      return comoEstao(soEmpresas);
    }
  }

  /**
   * A parte 4 das situações: o certificado digital da nota perto de vencer, onde a emissão está LIGADA ou onde a busca das notas
   * de compra pela SEFAZ está ligada (mig 612 — o mesmo certificado; a emissão pode estar desligada). A mesma régua do fiscal: a
   * configuração da loja (senão a da empresa — `configRaw`) e o certificado da loja (senão o da empresa — `obterCredencial`). O
   * mesmo certificado em várias lojas vira um aviso só (a chave é a do certificado), com o que ele faz em todas elas.
   */
  private async certificadosNasSituacoes(so: (col: string) => ReturnType<typeof sql>, agora: Date): Promise<Situacao[]> {
    const fora: Situacao[] = [];
    let comBuscaDasNotas: string[] = [];
    try {
      comBuscaDasNotas = linhas(
        await this.db.execute(sql`
          select f.unidade_id::text as id from nota_compra_fila f
            join empresa emp on emp.id = f.tenant_id and emp.deleted_at is null
           where f.ligada ${so('f.tenant_id')}`),
      ).map((l) => String(l.id));
    } catch (e: any) {
      if (!semTabela(e)) throw e; // o banco sem a 612: só a emissão conta
    }
    const certificados = linhas(
      await this.db.execute(sql`
        with lojas as (
          select u.tenant_id, u.id as unidade_id from unidade u
            join empresa emp on emp.id = u.tenant_id and emp.deleted_at is null
           where u.deleted_at is null ${so('u.tenant_id')}
          union all
          select emp.id, null::uuid from empresa emp where emp.deleted_at is null ${so('emp.id')}
        )
        select l.tenant_id::text as "tenantId", cred.unidade_id::text as "unidadeId",
               cred.id::text as "credencialId", cred.cert_valido_ate as "validoAte", coalesce(uc.nome, emp.nome) as loja,
               bool_or(coalesce(cfg.ativo, false)) as emite,
               bool_or(coalesce(l.unidade_id = any(${`{${comBuscaDasNotas.join(',')}}`}::uuid[]), false)) as "buscaNotas"
          from lojas l
          join empresa emp on emp.id = l.tenant_id
          left join lateral (
            select f.ativo from fiscal_config f
             where f.tenant_id = l.tenant_id and (f.unidade_id = l.unidade_id or f.unidade_id is null)
             order by (f.unidade_id is null) limit 1) cfg on true
          join lateral (
            select c.id, c.unidade_id, c.cert_valido_ate from fiscal_credencial c
             where c.tenant_id = l.tenant_id and (c.unidade_id is not distinct from l.unidade_id or c.unidade_id is null)
             order by (c.unidade_id is null) limit 1) cred on true
          left join unidade uc on uc.id = cred.unidade_id and uc.tenant_id = l.tenant_id
         where cred.cert_valido_ate is not null
           and cred.cert_valido_ate < now() + make_interval(days => ${MARCOS_DO_CERTIFICADO[0] + 1})
           and (coalesce(cfg.ativo, false) or coalesce(l.unidade_id = any(${`{${comBuscaDasNotas.join(',')}}`}::uuid[]), false))
         group by l.tenant_id, cred.unidade_id, cred.id, cred.cert_valido_ate, uc.nome, emp.nome
         order by cred.id`),
    );
    for (const c of certificados) {
      const s = situacaoDoCertificadoDaLoja(
        { ...c, unidadeId: c.unidadeId ?? null, validoAte: new Date(c.validoAte) },
        String(c.loja ?? ''),
        agora,
        { emite: c.emite === true, buscaNotas: c.buscaNotas === true },
      );
      if (s) fora.push(s);
    }
    return fora;
  }

  /**
   * Vencimentos (V1): os papéis vivos com data cujo último dia seguro já chegou. Uma consulta para todas as empresas; o
   * "hoje" de cada loja (o fuso dela, virando às 9h) é conferido em `situacaoDoVencimento`. A leitura que falha não fecha o
   * que está aberto (V37): os avisos abertos destes tipos continuam como estão nesta volta.
   *
   * Com o leitor ligado (LD1), o papel com várias datas sai daqui e vai por `papeisComVariasDatas`: o aviso é o da data que
   * vale. O papel de uma data só, ou só com datas que informam, continua pelo `vence_em` dele.
   *
   * Com a Fiscalização ligada (QF1), o papel do fiscal sai com as duas datas dela, e só por `papeisDeFiscal`: fora das outras duas consultas.
   */
  private async vencimentosNasSituacoes(so: (col: string) => ReturnType<typeof sql>, agora: Date): Promise<Situacao[]> {
    try {
      const doFiscal = await papeisDeFiscal(this.db, so, agora);
      const semEles = doFiscal ? SEM_OS_DO_FISCAL : sql``;
      const comDatas = leitorLigado() ? await this.papeisComVariasDatas(so, agora, semEles) : null;
      // O aditivo não avisa à parte: quem avisa é o contrato, com a data que o aditivo mudou.
      const vence = sql.raw(comDatas ? 'coalesce(ad.vence_em, p.vence_em)' : 'p.vence_em');
      const folga = sql.raw(comDatas ? 'coalesce(ad.folga_dias, p.folga_dias)' : 'p.folga_dias');
      const papeis = linhas(
        await this.db.execute(sql`
          select p.tenant_id::text as "tenantId", p.unidade_id::text as "unidadeId", p.id::text as "papelId", p.nome, p.categoria,
                 p.quem_abre as "quemAbre", ${vence}::text as "venceEm", ${folga} as "folgaDias", u.nome as loja, u.timezone as fuso
            from vencimento_papel p
            join empresa emp on emp.id = p.tenant_id and emp.deleted_at is null
            join unidade u on u.id = p.unidade_id and u.tenant_id = p.tenant_id and u.deleted_at is null
            ${comDatas ? juntarOAditivo : sql``}
           where p.situacao = 'guardado' and ${vence} is not null and p.apagado_em is null and p.substituido_em is null
             and ${vence} - ${folga} <= ${somarDias(dataNoFuso(agora), 1)}::date
             ${
               comDatas
                 ? sql`and (select count(*) from vencimento_data d where d.papel_id = coalesce(ad.id, p.id) and d.folga_dias is not null) = 0
                       and p.encerrado_em is null ${semOsAditivos}`
                 : sql``
             }
             ${semEles} ${so('p.tenant_id')}`),
      );
      const fora: Situacao[] = [...(comDatas ?? []), ...(doFiscal ?? [])].flatMap((p) => situacoesDasDatas(p, agora));
      for (const p of papeis) {
        const s = situacaoDoVencimento({ ...p, folgaDias: Number(p.folgaDias) || 0, loja: String(p.loja ?? '') }, agora);
        if (s) fora.push(s);
      }
      return fora;
    } catch (e: any) {
      if (semTabela(e)) return [];
      this.logger.warn(`vencimentos: não li nesta volta — ${e?.message ?? e}`);
      const abertos = linhas(
        await this.db.execute(sql`
          select tenant_id::text as "tenantId", unidade_id::text as "unidadeId", tipo, chave, titulo, detalhe,
                 coalesce(dados, '{}'::jsonb) - 'marcoAnterior' - 'cientes' as dados
            from mister_aviso
           where situacao = 'aberto' and tipo in (${sql.join(TIPOS_DE_VENCIMENTO.map((t) => sql`${t}`), sql`, `)})
             -- O do pedido de dados usa o mesmo tipo e tem leitura própria: duas vezes na mesma volta, a gravação recusaria todas.
             and chave not like ${`${CHAVE_DOS_DADOS}%`} ${so('tenant_id')}`),
      );
      return abertos.map((a) => ({ ...a, unidadeId: a.unidadeId ?? null }) as Situacao);
    }
  }

  /**
   * Os papéis lidos que têm várias datas (leitor de documentos, LD1; mig 617), com as datas e os dois ajustes de "avisar antes".
   * O filtro só tira o que está longe; quem decide é o `situacoesDasDatas`, com o dia de cada loja. A conta de luz, água ou gás
   * que já venceu fica de fora: há uma por mês e o Regem não sabe por aqui se ela foi paga. O auto com a defesa entregue ou a
   * multa paga também: não há mais o que avisar. `sem`: os que já saem por outra leitura (os do fiscal). `null` = banco sem a 617.
   */
  private async papeisComVariasDatas(so: (col: string) => ReturnType<typeof sql>, agora: Date, sem: ReturnType<typeof sql>): Promise<PapelComDatas[] | null> {
    const hoje = dataNoFuso(agora);
    const contas = sql.join(TIPOS_COM_FICHA.filter((t) => consumoDoTipo(t)).map((t) => sql`${t}`), sql`, `);
    try {
      return linhas(
        await this.db.execute(sql`
          select p.tenant_id::text as "tenantId", p.unidade_id::text as "unidadeId", p.id::text as "papelId", p.tipo, p.nome, p.categoria,
                 p.quem_abre as "quemAbre", u.nome as loja, u.timezone as fuso, d.datas,
                 coalesce(a.aviso_aluguel_meses, ${AJUSTES_PADRAO.avisoAluguelMeses}::int)::int as "avisoAluguelMeses",
                 coalesce(a.aviso_seguro_dias, ${AJUSTES_PADRAO.avisoSeguroDias}::int)::int as "avisoSeguroDias"
            from vencimento_papel p
            join empresa emp on emp.id = p.tenant_id and emp.deleted_at is null
            join unidade u on u.id = p.unidade_id and u.tenant_id = p.tenant_id and u.deleted_at is null
            ${juntarOAditivo}
            cross join lateral (
              select jsonb_agg(jsonb_build_object('chave', x.chave, 'nome', x.nome, 'dia', to_char(x.dia, 'YYYY-MM-DD'), 'conta', x.conta,
                                                  'folgaDias', x.folga_dias, 'decide', x.decide) order by x.dia, x.chave) as datas,
                     bool_or(x.dia - coalesce(x.folga_dias, 0) <= ${somarDias(hoje, 1 + MAIOR_ANTECEDENCIA_DIAS)}::date) as perto,
                     max(x.dia) as ultima
                from (${datasQueValem}) x) d
            left join vencimento_leitura_ajuste a on a.tenant_id = p.tenant_id
           where p.situacao = 'guardado' and p.apagado_em is null and p.substituido_em is null and p.encerrado_em is null
             and d.datas is not null and (d.perto or p.tipo = 'aluguel') ${semOsAditivos} ${sem}
             and (p.tipo not in (${contas}) or d.ultima >= ${somarDias(hoje, -1)}::date)
             ${so('p.tenant_id')}`),
      ).map((p) => ({ ...p, loja: String(p.loja ?? ''), avisoAluguelMeses: Number(p.avisoAluguelMeses), avisoSeguroDias: Number(p.avisoSeguroDias) }) as PapelComDatas);
    } catch (e: any) {
      if (semTabela(e)) return null;
      throw e;
    }
  }

  /** C6: o DET da semana e o consignado do mês, só nas empresas com o tipo ligado (`mister-lembretes-do-trabalho.ts`). */
  private async lembretesDoTrabalho(so: (col: string) => ReturnType<typeof sql>, agora: Date): Promise<Situacao[]> {
    const semana = semanaDoDet(agora);
    const consignado = marcoDoConsignado(agora);
    if (!semana && !consignado) return [];
    let ligados: any[];
    try {
      ligados = linhas(
        await this.db.execute(sql`
          select r.tenant_id::text as "tenantId", r.tipo
            from mister_aviso_regra r
            join empresa emp on emp.id = r.tenant_id and emp.deleted_at is null
           where r.tipo in ('det_semanal', 'consignado_do_mes') and r.ligado ${so('r.tenant_id')}`),
      );
    } catch (e: any) {
      if (semTabela(e)) return [];
      throw e;
    }
    // A caixa do Trabalho lembrada por Vencimentos › Caixas do governo (G3): um lembrete só, o de lá.
    const doDet = semana ? ligados.filter((l) => l.tipo === 'det_semanal').map((l) => String(l.tenantId)) : [];
    const porLa = doDet.length && this.doGoverno ? await this.doGoverno.lembramDoTrabalho(doDet) : new Set<string>();
    const fora: Situacao[] = [];
    for (const { tenantId, tipo } of ligados) {
      if (tipo === 'det_semanal' && semana && !porLa.has(String(tenantId))) fora.push(situacaoDoDet(String(tenantId), semana));
      if (tipo === 'consignado_do_mes' && consignado) fora.push(situacaoDoConsignado(String(tenantId), consignado));
    }
    return fora;
  }

  /**
   * Os quatro avisos da contratação. Abrem só das 8h à meia-noite da loja (de madrugada esperam a manhã — ERR-1792); o que já
   * está aberto continua a qualquer hora (senão fecharia de madrugada e abriria de novo às 8h). Sem telefone, endereço, bairro
   * ou texto livre: o nome, a função, o que a pessoa quer e as pendências pela regra da tela (`pendenciasDoCandidato`).
   */
  protected async avisosDaContratacao(so: (col: string) => ReturnType<typeof sql>, agora: Date): Promise<Situacao[]> {
    const fora: Situacao[] = [];
    const naHora = naHoraDosAvisosDeCandidato(agora);
    // De madrugada, só os que já estão abertos continuam (lidos só então: de dia, a leitura nem roda).
    const jaAbertos = naHora ? new Set<string>() : await this.abertosDaContratacao(so);
    const pode = (s: Situacao) => naHora || jaAbertos.has(`${s.tenantId}|${s.chave}`);
    // O que a ficha leva para o aviso: a função pelo código da Página de vagas (a 1ª escolhida) ou a vaga CLT escolhida.
    const funcoes = sql`case when jsonb_typeof(vp.funcoes) = 'array' then vp.funcoes else '[]'::jsonb end`;
    const daFicha = sql`
      c.id::text as "candidatoId", c.tenant_id::text as "tenantId", c.unidade_id::text as "unidadeId",
      coalesce(u.nome, emp.nome) as loja, c.nome, c.tipo_vaga as "tipoVaga", c.turno, c.dias, c.experiencia,
      c.maior_de_18 as "maiorDe18", c.volta_noite as "voltaNoite", c.ctps_digital as "ctpsDigital", c.conta_banco as "contaBanco",
      c.adaptacao,
      coalesce(v.funcao_nome, (select f ->> 'nome' from jsonb_array_elements(${funcoes}) f where f ->> 'codigo' = c.funcoes[1] limit 1), c.funcoes[1]) as funcao,
      v.escala as "escalaDaVaga"`;
    const junta = sql`
      join empresa emp on emp.id = c.tenant_id and emp.deleted_at is null
      left join unidade u on u.id = c.unidade_id and u.tenant_id = c.tenant_id
      left join vaga v on v.id = c.vaga_id and v.tenant_id = c.tenant_id
      left join vaga_pagina vp on vp.tenant_id = c.tenant_id and vp.unidade_id = c.unidade_id`;
    const ficha = (l: any): FichaDoAviso => ({
      ...l,
      unidadeId: l.unidadeId ?? null,
      loja: String(l.loja ?? ''),
      dias: Array.isArray(l.dias) ? l.dias.map(String) : [],
    });
    // a) A pré-entrevista concluída: a ficha ainda "Nova", concluída há menos de 24 h (o índice da mig 580).
    try {
      const concluidas = linhas(
        await this.db.execute(sql`
          select ${daFicha}, to_char(c.pre_concluida_em at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as "concluidaEm"
            from candidato c ${junta}
           where c.pre_concluida_em is not null and c.situacao = 'novo'
             and c.pre_concluida_em > now() - make_interval(hours => ${HORAS_DO_AVISO_DA_PRE_ENTREVISTA}::int)
             ${so('c.tenant_id')}
           order by c.pre_concluida_em
           limit 500`),
      );
      for (const l of concluidas) {
        const s = situacaoDaPreEntrevistaConcluida({ ...ficha(l), concluidaEm: String(l.concluidaEm) });
        if (pode(s)) fora.push(s);
      }
    } catch (e: any) {
      if (!semTabela(e)) throw e;
    }
    // b) O candidato que pediu uma pessoa e ninguém respondeu, há menos de 72 h (o índice da mig 580; todo pedido novo limpa
    //    a resposta anterior — `gravarPedidoDePessoa`). Dentro ou fora do horário: o último evento "pessoa" da ficha.
    try {
      const pedidos = linhas(
        await this.db.execute(sql`
          select ${daFicha}, to_char(c.pessoa_pedida_em at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as "pedidaEm",
                 case when c.pessoa_pedida_motivo = 'explicacao' then 'explicacao'
                      else (select x.para from candidato_evento x
                             where x.candidato_id = c.id and x.tenant_id = c.tenant_id and x.tipo = 'pessoa'
                             order by x.criado_em desc, x.id desc limit 1) end as como
            from candidato c ${junta}
           where c.pessoa_pedida_em is not null and c.pessoa_respondida_em is null
             and c.pessoa_pedida_em > now() - make_interval(hours => ${HORAS_DO_AVISO_DE_PESSOA}::int)
             ${so('c.tenant_id')}
           order by c.pessoa_pedida_em
           limit 500`),
      );
      for (const l of pedidos) {
        const s = situacaoDoCandidatoQuerPessoa({ ...ficha(l), pedidaEm: String(l.pedidaEm), como: l.como ?? null });
        if (pode(s)) fora.push(s);
      }
    } catch (e: any) {
      if (!semTabela(e)) throw e;
    }
    // c) O turno em aberto que se repete (a faixa da Escala, preenchida pela rotina da vaga CLT): um aviso por linha aberta
    //    (a tabela é só da nuvem; a `turno_em_aberto.situacao` fecha o aviso quando vira vaga, se resolve ou é dispensada).
    try {
      const turnos = linhas(
        await this.db.execute(sql`
          select x.id::text as "turnoEmAbertoId", x.tenant_id::text as "tenantId", x.unidade_id::text as "unidadeId",
                 coalesce(u.nome, emp.nome) as loja, coalesce(f.nome, e.sigla) as posto, x.dias, x.semanas::int as semanas,
                 to_char(t.hora_inicio, 'HH24:MI') as inicio, to_char(t.hora_fim, 'HH24:MI') as fim
            from turno_em_aberto x
            join empresa emp on emp.id = x.tenant_id and emp.deleted_at is null
            join etiqueta e on e.id = x.etiqueta_id and e.tenant_id = x.tenant_id
            join turno t on t.id = x.turno_id and t.tenant_id = x.tenant_id
            left join funcao f on f.id = e.funcao_id and f.tenant_id = x.tenant_id
            left join unidade u on u.id = x.unidade_id and u.tenant_id = x.tenant_id
           where x.situacao = 'aberto' ${so('x.tenant_id')}
           order by x.semanas desc, x.id
           limit 500`),
      );
      for (const l of turnos) {
        const s = situacaoDoTurnoEmAberto({
          ...l,
          loja: String(l.loja ?? ''),
          posto: String(l.posto ?? ''),
          dias: Array.isArray(l.dias) ? l.dias.map(String) : [],
          semanas: Number(l.semanas) || 1,
        });
        if (pode(s)) fora.push(s);
      }
    } catch (e: any) {
      if (!semTabela(e)) throw e;
    }
    // d) O turno sem gente (frente 3, fase 7; migs 589 e 590): o turno oferecido, vivo e vago, sem convocação viva, até o
    //    último dia de convocar (3 dias corridos antes, pelo dia da LOJA — calculado aqui, no fuso gravado da loja). Só das
    //    lojas com "Contratação" ligada AGORA (V130): a linha da loja, senão a da rede, senão desligado — a régua do
    //    `ModuloService.ativo` para este módulo (nasce desligado e o plano não o limita; o nome é o `MODULO_CONTRATACAO` de
    //    `admissao/contratar.ts`). Parte das lojas ligadas (poucas) e lê a Escala pelo índice da loja e da data. A última
    //    convocação desmarcada pela própria loja não avisa. Quem disse que pode: vivo, ativo e sem ter recusado este turno.
    try {
      // O "hoje" da loja nunca fica dois dias atrás do da operação: o corte grosso aqui, o exato na regra.
      const desde = somarDias(dataNoFuso(agora), 2);
      const turnos = linhas(
        await this.db.execute(sql`
          with lojas as (
            select u.id, u.tenant_id, coalesce(u.nome, emp.nome) as loja, u.timezone
              from unidade u
              join empresa emp on emp.id = u.tenant_id and emp.deleted_at is null
             where u.deleted_at is null
               and u.tenant_id in (select m.tenant_id from modulo_ativacao m where m.modulo = 'contratacao' and m.ativo)
               and coalesce(
                     (select m.ativo from modulo_ativacao m
                       where m.tenant_id = u.tenant_id and m.unidade_id = u.id and m.modulo = 'contratacao'),
                     (select m.ativo from modulo_ativacao m
                       where m.tenant_id = u.tenant_id and m.unidade_id is null and m.modulo = 'contratacao'),
                     false)
               ${so('u.tenant_id')}
          )
          select o.id::text as "ofertaId", o.tenant_id::text as "tenantId", o.unidade_id::text as "unidadeId", l.loja,
                 l.timezone as fuso, coalesce(f.nome, e.sigla) as funcao, to_char(a.data, 'YYYY-MM-DD') as data,
                 to_char(coalesce(a.hora_inicio_override, t.hora_inicio), 'HH24:MI') as inicio,
                 to_char(coalesce(a.hora_fim_override, t.hora_fim), 'HH24:MI') as fim,
                 ult.id::text as "convocacaoId", ult.situacao as "situacaoDaUltima",
                 to_char(ult.respondida_em at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as "respondidaEm",
                 coalesce(nullif(btrim(udp.nome_social), ''), uc.nome) as "nomeDaUltima", udp.sexo as "sexoDaUltima",
                 coalesce((
                   select json_agg(coalesce(nullif(btrim(pdp.nome_social), ''), pc.nome) order by av.respondido_em, av.id)
                     from turno_oferecido_aviso av
                     join colaborador pc on pc.id = av.colaborador_id and pc.tenant_id = av.tenant_id
                                        and pc.deleted_at is null and pc.status = 'ativo'
                     left join colaborador_dados_pessoais pdp on pdp.colaborador_id = pc.id and pdp.tenant_id = pc.tenant_id
                    where av.turno_oferecido_id = o.id and av.tenant_id = o.tenant_id and av.resposta = 'posso'
                      and not exists (
                        select 1 from convocacao x
                         where x.escala_alocacao_id = a.id and x.tenant_id = a.tenant_id
                           and x.colaborador_id = av.colaborador_id and x.situacao in ('nao_aceita', 'sem_resposta'))
                 ), '[]'::json) as podem
            from lojas l
            join escala_alocacao a on a.unidade_id = l.id and a.tenant_id = l.tenant_id and a.data >= ${desde}::date
                                  and a.deleted_at is null and a.status = 'ativa' and a.colaborador_id is null
            join turno_oferecido o on o.escala_alocacao_id = a.id and o.tenant_id = a.tenant_id
            join turno t on t.id = a.turno_id and t.tenant_id = a.tenant_id
            join etiqueta e on e.id = a.etiqueta_id and e.tenant_id = a.tenant_id
            left join funcao f on f.id = e.funcao_id and f.tenant_id = a.tenant_id
            left join lateral (
              select cv.id, cv.situacao, cv.respondida_em, cv.colaborador_id
                from convocacao cv
               where cv.escala_alocacao_id = a.id and cv.tenant_id = a.tenant_id
               order by cv.convocada_em desc, cv.id desc
               limit 1) ult on true
            left join colaborador uc on uc.id = ult.colaborador_id and uc.tenant_id = a.tenant_id
            left join colaborador_dados_pessoais udp on udp.colaborador_id = ult.colaborador_id and udp.tenant_id = a.tenant_id
           where ult.id is null or ult.situacao in ('nao_aceita', 'sem_resposta')
           order by a.data, o.id
           limit 500`),
      );
      for (const l of turnos) {
        const fuso = l.fuso ? String(l.fuso) : null;
        const s = situacaoDoTurnoSemGente({
          tenantId: String(l.tenantId),
          unidadeId: String(l.unidadeId),
          ofertaId: String(l.ofertaId),
          loja: String(l.loja ?? ''),
          data: String(l.data),
          inicio: String(l.inicio),
          fim: String(l.fim),
          funcao: String(l.funcao ?? ''),
          hoje: dataNoFusoDaLoja(agora, fuso),
          naHora,
          podem: Array.isArray(l.podem) ? l.podem.map(String) : [],
          recusa: l.convocacaoId
            ? {
                convocacaoId: String(l.convocacaoId),
                situacao: l.situacaoDaUltima === 'sem_resposta' ? 'sem_resposta' : 'nao_aceita',
                nome: String(l.nomeDaUltima ?? ''),
                sexo: l.sexoDaUltima ?? null,
                respondidaEm: l.respondidaEm ?? null,
              }
            : null,
          fuso,
        });
        if (s && pode(s)) fora.push(s);
      }
    } catch (e: any) {
      if (!semTabela(e)) throw e;
    }
    return fora;
  }

  /** Os avisos da contratação abertos agora ("empresa|chave"). Trocável nos testes (a 419 é da cadeia do Mister). */
  protected async abertosDaContratacao(so: (col: string) => ReturnType<typeof sql>): Promise<Set<string>> {
    try {
      return new Set(
        linhas(
          await this.db.execute(sql`
            select tenant_id::text || '|' || chave as k from mister_aviso
             where situacao = 'aberto' and tipo in ('pre_entrevista_concluida', 'candidato_quer_pessoa', 'turno_em_aberto_repete', 'turno_sem_gente')
               ${so('tenant_id')}
             limit 2000`),
        ).map((l) => String(l.k)),
      );
    } catch (e: any) {
      if (!semTabela(e)) throw e;
      return new Set();
    }
  }

  /**
   * PC11c — as situações do marketing (as regras puras em `mister-avisos-marketing.ts`). A mesma referência que o Liame já fechou
   * (o episódio fechado pelo "fechado" dele — `fechou = 'resolvido'`) não abre de novo: um caso novo vem com referência nova.
   */
  private async marketingNasSituacoes(soEmpresas: string[] | undefined, agora: Date): Promise<Situacao[]> {
    const daEmpresa = soEmpresas?.length ? sql`and tenant_id = any(${sql.param(soEmpresas)}::uuid[])` : sql``;
    let abertos: AvisoDoMarketingAberto[];
    try {
      abertos = linhas(
        await this.db.execute(sql`
          select tenant_id::text as "tenantId", unidade_id::text as "unidadeId", tipo, chave, titulo, detalhe, dados
            from mister_aviso
           where situacao = 'aberto' and tipo = any(${sql.param([...TIPOS_DO_MARKETING])}::text[]) ${daEmpresa}`),
      ) as AvisoDoMarketingAberto[];
    } catch (e: any) {
      if (semTabela(e)) return [];
      throw e;
    }
    if (!marketingNoMister()) return situacoesDoMarketingNaVolta(abertos, 'desligado', agora, new Set());
    try {
      const lido = await this.marketingDoLiame(soEmpresas);
      const fechadas = new Set<string>();
      const chaves = [...new Set(lido.avisos.map((a) => chaveDoAvisoDoLiame(a.unidadeId, a.referencia)))];
      if (chaves.length) {
        const empresas = [...new Set(lido.avisos.map((a) => a.tenantId))];
        for (const f of linhas(
          await this.db.execute(sql`
            select distinct tenant_id::text as t, chave
              from mister_aviso
             where tenant_id = any(${sql.param(empresas)}::uuid[]) and tipo = any(${sql.param([...TIPOS_DO_LIAME])}::text[])
               and chave = any(${sql.param(chaves)}::text[]) and situacao = 'resolvido' and dados ->> 'fechou' = 'resolvido'`),
        ))
          fechadas.add(`${f.t}|${f.chave}`);
      }
      return situacoesDoMarketingNaVolta(abertos, lido, agora, fechadas);
    } catch (e: any) {
      if (!semTabela(e)) this.logger.warn(`o marketing do Liame não foi lido — os avisos dele ficam como estão (${String(e?.message ?? e).slice(0, 200)})`);
      return situacoesDoMarketingNaVolta(abertos, 'nao_li', agora, new Set());
    }
  }

  /** O que o Liame mandou, das lojas liberadas agora (trocável no teste). */
  protected async marketingDoLiame(soEmpresas?: string[]): Promise<MarketingParaOsAvisos> {
    return lerMarketingParaAvisos(this.db, soEmpresas);
  }

  /**
   * O gasto do WhatsApp oficial no mês (no fuso da loja): um aviso por valor passado (a chave é a do mês e do valor) e um
   * por número que passou de 900 mensagens de atendimento. O valor (ou o número) que já avisou no mês e fechou não volta —
   * nem se a Meta corrigir o gasto para baixo e ele passar de novo. Banco sem a 445: nada.
   */
  private async gastosDoWhatsapp(so: (col: string) => ReturnType<typeof sql>, agora: Date): Promise<Situacao[]> {
    const fora: Situacao[] = [];
    const hoje = dataNoFuso(agora);
    const mes = hoje.slice(0, 7);
    try {
      const gastos = linhas(
        await this.db.execute(sql`
          select g.tenant_id::text as "tenantId", sum(g.custo)::float8 as custo,
                 coalesce(sum(g.custo) filter (where g.categoria like 'MARKETING%'), 0)::float8 as marketing,
                 coalesce(sum(g.custo) filter (where g.categoria = 'UTILITY'), 0)::float8 as utilidade,
                 coalesce(sum(g.custo) filter (where g.categoria = 'SERVICE'), 0)::float8 as atendimento,
                 (select to_char(max(l.lido_em) at time zone ${FUSO_SQL}, 'DD/MM, HH24:MI') from whatsapp_gasto_leitura l where l.tenant_id = g.tenant_id) as quando,
                 (select max(l.moeda) from whatsapp_gasto_leitura l where l.tenant_id = g.tenant_id) as moeda,
                 (select bool_or(l.fonte_do_custo = 'tabela') from whatsapp_gasto_leitura l where l.tenant_id = g.tenant_id) as estimado
            from whatsapp_gasto g
            join empresa emp on emp.id = g.tenant_id and emp.deleted_at is null
           where g.dia >= ${`${mes}-01`}::date and g.dia <= ${hoje}::date ${so('g.tenant_id')}
           group by g.tenant_id
          having sum(g.custo) > 0`),
      );
      const franquias = linhas(
        await this.db.execute(sql`
          select g.tenant_id::text as "tenantId", max(g.numero) as numero, sum(g.mensagens)::int as usadas
            from whatsapp_gasto g
            join empresa emp on emp.id = g.tenant_id and emp.deleted_at is null
           where g.dia >= ${`${mes}-01`}::date and g.dia <= ${hoje}::date and g.categoria = 'SERVICE' and g.numero <> '' ${so('g.tenant_id')}
           group by g.tenant_id, right(g.numero, 8)
          having sum(g.mensagens) >= ${FRANQUIA_AVISA_EM}`),
      );
      const empresas = [...new Set([...gastos, ...franquias].map((x) => String(x.tenantId)))];
      if (!empresas.length) return fora;
      // O que já avisou no mês (aberto ou fechado): empresa|chave → a situação (aberto vence).
      const doMes = new Map<string, 'aberto' | 'resolvido'>();
      for (const a of linhas(
        await this.db.execute(sql`
          select tenant_id::text as t, chave, bool_or(situacao = 'aberto') as aberto from mister_aviso
           where tipo in ('gasto_whatsapp', 'franquia_atendimento') and (chave like ${`gasto:${mes}:%`} or chave like ${`franquia:${mes}:%`})
             and tenant_id in (${sql.join(empresas.map((t) => sql`${t}::uuid`), sql`, `)})
           group by 1, 2`),
      ))
        doMes.set(`${a.t}|${a.chave}`, a.aberto ? 'aberto' : 'resolvido');
      const regras = gastos.length ? await this.config.regrasDe(gastos.map((g) => String(g.tenantId))) : new Map();
      for (const g of gastos) {
        const t = String(g.tenantId);
        const valores: number[] = regras.get(t)?.get('gasto_whatsapp')?.valores ?? [];
        if (!valores.length) continue;
        const custo = Number(g.custo) || 0;
        const dg: GastoDoMes = {
          tenantId: t,
          mes,
          custo,
          marketing: Number(g.marketing) || 0,
          utilidade: Number(g.utilidade) || 0,
          atendimento: Number(g.atendimento) || 0,
          quando: String(g.quando ?? ''),
          projecao: projecaoDoMes(custo, agora),
          moeda: g.moeda ?? null,
          estimado: g.estimado === true,
        };
        const daEmpresa = new Map<string, 'aberto' | 'resolvido'>();
        for (const [k, v] of doMes) if (k.startsWith(`${t}|`)) daEmpresa.set(k.slice(t.length + 1), v);
        for (const v of valoresQueAvisam(dg, valores, daEmpresa)) fora.push(situacaoDoGasto(dg, v, valores));
      }
      for (const f of franquias) {
        const t = String(f.tenantId);
        if (doMes.get(`${t}|${chaveDaFranquia(mes, String(f.numero))}`) === 'resolvido') continue;
        fora.push(situacaoDaFranquia({ tenantId: t, mes, numero: String(f.numero), usadas: Number(f.usadas) || 0 }));
      }
    } catch (e: any) {
      if (!semTabela(e)) throw e;
    }
    return fora;
  }

  private async pontosDoMes(so: (col: string) => ReturnType<typeof sql>, agora: Date): Promise<Situacao[]> {
    if (!naJanelaDoPontoDoMes(agora)) return [];
    const competencia = competenciaDoAviso(agora);
    let fechamentos: any[];
    try {
      fechamentos = linhas(
        await this.db.execute(sql`
          select f.tenant_id::text as "tenantId", emp.nome as empresa, f.competencia::text as competencia,
                 f.total_colaboradores as "totalColaboradores", coalesce(f.pendencias, '[]'::jsonb) as pendencias,
                 (select jsonb_build_object('id', c.id::text, 'nome', c.nome, 'whatsapp', c.whatsapp) from contador c
                   where c.tenant_id = f.tenant_id and c.ativo = true order by c.created_at desc limit 1) as contador
            from ponto_fechamento f
            join empresa emp on emp.id = f.tenant_id and emp.deleted_at is null
           where f.competencia = ${competencia}::date and f.status <> 'enviado' and f.total_colaboradores > 0
             and exists (select 1 from ponto_marcacao m
                          where m.tenant_id = f.tenant_id and m.marcado_em >= (f.competencia::timestamp at time zone ${FUSO_SQL})
                            and m.marcado_em < ((f.competencia + interval '1 month')::timestamp at time zone ${FUSO_SQL}))
             ${so('f.tenant_id')}`),
      );
    } catch (e: any) {
      if (semTabela(e)) return [];
      throw e;
    }
    const comSecullum = await this.empresasComSecullumNoMes(so, competencia);
    const doRegem = new Map(fechamentos.map((f) => [String(f.tenantId), f]));
    const fora: Situacao[] = [];
    const todas = [...new Set([...doRegem.keys(), ...comSecullum.keys()])];
    // Pacote do contador (P5): onde o ponto do mês vai no pacote, o arquivo não vai à parte.
    const noPacote = await pontoVaiNoPacote(this.db, todas);
    for (const tenantId of todas.filter((t) => !noPacote.has(t))) {
      const f = doRegem.get(tenantId);
      const s = comSecullum.get(tenantId);
      const fechamento: FechamentoDoMes | null = f
        ? {
            tenantId,
            empresa: String(f.empresa ?? ''),
            competencia: String(f.competencia).slice(0, 10),
            totalColaboradores: Number(f.totalColaboradores) || 0,
            pendencias: Array.isArray(f.pendencias) ? f.pendencias : [],
            contador: f.contador ?? null,
          }
        : null;
      const empresa = fechamento?.empresa ?? s?.empresa ?? '';
      // PS-11: a empresa com loja na Secullum no mês leva o resumo da Secullum; sem loja do Regem no arquivo, nada de PDF nem
      // de "Enviar ao contador" (`arquivoDoRegem: false`). Só do Regem: o aviso de sempre.
      const { titulo, detalhe } = s
        ? textoDoPontoDoMesComSecullum({ empresa, competencia, regem: fechamento, secullum: s.lojas })
        : textoDoPontoDoMes(fechamento as FechamentoDoMes);
      fora.push({
        tenantId,
        unidadeId: null,
        tipo: 'ponto_do_mes' as const,
        chave: `ponto-mes:${competencia}`,
        titulo,
        detalhe,
        // Nada de telefone nos dados (vão à tela e ao histórico): o responsável pelo id.
        // MIS-I-10 (ERR-661): com o final que o aviso mostra (o botão o leva e o envio confere).
        dados: {
          competencia,
          empresa,
          contadorId: f?.contador?.id ?? null,
          contadorFinal: f?.contador ? finalDoWhatsapp(f.contador.whatsapp) : null,
          ...(s ? { arquivoDoRegem: !!fechamento, lojasDaSecullum: s.lojas.length } : {}),
        },
      });
    }
    return fora;
  }

  /**
   * PS-11: as empresas que tiveram loja batendo o ponto na Secullum em algum dia do mês (os períodos), com o resumo de cada loja
   * pela Secullum (`PontoOficialLeituraService.resumoDoMes`). A empresa que já mandou o arquivo do Regem do mês fica de fora (o
   * aviso do mês terminou). Sem a leitura do ponto oficial (o servidor da loja) ou o banco sem a 588: nenhuma.
   */
  private async empresasComSecullumNoMes(
    so: (col: string) => ReturnType<typeof sql>,
    competencia: string,
  ): Promise<Map<string, { empresa: string; lojas: LojaDaSecullumNoAviso[] }>> {
    const fora = new Map<string, { empresa: string; lojas: LojaDaSecullumNoAviso[] }>();
    const leitura = this.pontoOficial();
    if (!leitura) return fora;
    let empresas: any[];
    try {
      empresas = linhas(
        await this.db.execute(sql`
          select distinct p.tenant_id::text as "tenantId", emp.nome as empresa
            from secullum_loja_periodo p
            join empresa emp on emp.id = p.tenant_id and emp.deleted_at is null
           where p.de < ((${competencia}::date + interval '1 month')::timestamp at time zone ${FUSO_SQL})
             and (p.ate is null or p.ate > (${competencia}::date::timestamp at time zone ${FUSO_SQL}))
             and not exists (select 1 from ponto_fechamento f
                              where f.tenant_id = p.tenant_id and f.competencia = ${competencia}::date and f.status = 'enviado')
             ${so('p.tenant_id')}`),
      );
    } catch (e: any) {
      if (semTabela(e)) return fora;
      throw e;
    }
    for (const e of empresas) {
      try {
        const lojas = await leitura.resumoDoMes(String(e.tenantId), competencia);
        if (lojas.length) fora.set(String(e.tenantId), { empresa: String(e.empresa ?? ''), lojas });
      } catch (err: any) {
        this.logger.warn(`o resumo do mês da Secullum da empresa ${String(e.tenantId).slice(0, 8)} não leu: ${err?.message ?? err}`);
      }
    }
    return fora;
  }

  /**
   * O espelho do ponto do mês em PDF (o MESMO da tela de Gerenciamento de ponto), logo depois da mensagem do aviso, só ao
   * presidente. Nunca lança: a falha fica no log e o aviso segue (o PDF também se baixa na tela).
   */
  private async mandarPdfDoPonto(a: { id: string; tenantId: string; dados?: any }, telefone: string): Promise<void> {
    const competencia = String(a.dados?.competencia ?? '');
    if (!this.ponto || !/^\d{4}-\d{2}-01$/.test(competencia)) return;
    try {
      const { buffer } = await this.ponto.gerarEspelhoMensalPdf(a.tenantId, competencia);
      await this.numero.enviarDocumento(telefone, buffer, nomeDoPdfDoPonto(competencia, String(a.dados?.empresa ?? '')), `Espelho de ponto de ${nomeDoMes(competencia)}`);
    } catch (e: any) {
      this.logger.warn(`o PDF do ponto do aviso ${a.id} não saiu — ${e instanceof FalhaDoEnvioDoMister ? e.motivo : (e?.message ?? e)}`);
    }
  }

  private async pontosEsquecidos(so: (col: string) => ReturnType<typeof sql>, agora: Date): Promise<Situacao[]> {
    const hoje = dataNoFuso(agora);
    const linhasDosTurnos = linhas(
      await this.db.execute(sql`
        select a.id::text as "alocacaoId", a.tenant_id::text as "tenantId", a.unidade_id::text as "unidadeId", u.nome as loja, c.nome,
               a.colaborador_id::text as "colaboradorId",
               a.data::text as data, to_char(j.ini, 'HH24:MI') as inicio, to_char(j.fim, 'HH24:MI') as fim, j.inicio_em as "inicioEm", j.fim_em as "fimEm",
               (select count(*) from ponto_marcacao m
                 where m.tenant_id = a.tenant_id and m.colaborador_id = a.colaborador_id and m.tipo = 'entrada'
                   and m.marcado_em between j.inicio_em - interval '3 hours' and j.fim_em + interval '6 hours')::int as entradas,
               (select count(*) from ponto_marcacao m
                 where m.tenant_id = a.tenant_id and m.colaborador_id = a.colaborador_id and m.tipo = 'saida'
                   and m.marcado_em between j.inicio_em - interval '3 hours' and j.fim_em + interval '6 hours')::int as saidas,
               -- PS-11: a loja bate o ponto na Secullum (a marca da ligação): as batidas vêm da cópia da Secullum, não daqui.
               exists (select 1 from modulo_ativacao mo
                        where mo.tenant_id = a.tenant_id and mo.unidade_id = a.unidade_id
                          and mo.modulo = ${MARCA_DO_PONTO_OFICIAL} and mo.ativo) as "pontoOficial"
          from escala_alocacao a
          join turno t on t.id = a.turno_id
          join colaborador c on c.id = a.colaborador_id and c.deleted_at is null
          join unidade u on u.id = a.unidade_id and u.deleted_at is null
          join empresa emp on emp.id = a.tenant_id and emp.deleted_at is null
          cross join lateral (
            select coalesce(a.hora_inicio_override, t.hora_inicio) as ini, coalesce(a.hora_fim_override, t.hora_fim) as fim
          ) h
          cross join lateral (
            select h.ini, h.fim,
                   ((a.data + h.ini) at time zone ${FUSO_SQL}) as inicio_em,
                   ((a.data + h.fim + case when h.fim <= h.ini then interval '1 day' else interval '0' end) at time zone ${FUSO_SQL}) as fim_em
          ) j
         where a.status = 'ativa' and a.deleted_at is null and a.colaborador_id is not null
           and a.presenca not in ('falta_justificada', 'falta_injustificada')
           and a.data between ${somarDias(hoje, -1)}::date and ${hoje}::date
           and (exists (select 1 from ponto_marcacao m2
                         where m2.tenant_id = a.tenant_id and m2.unidade_id = a.unidade_id and m2.marcado_em > ${agora.toISOString()}::timestamptz - interval '14 days')
                or exists (select 1 from modulo_ativacao mo2
                            where mo2.tenant_id = a.tenant_id and mo2.unidade_id = a.unidade_id
                              and mo2.modulo = ${MARCA_DO_PONTO_OFICIAL} and mo2.ativo))
           ${so('a.tenant_id')}`),
    );
    if (!linhasDosTurnos.length) return [];
    // PS-11 (parte 2 do ponto oficial): os turnos das lojas que batem o ponto na Secullum contam as batidas da CÓPIA lida da
    // Secullum (nenhuma chamada a ela), com a régua do "hoje" da consulta: sem a leitura que cubra o momento, o aviso não abre
    // ("não li" nunca vira "esqueceu"); a pessoa sem CPF ou fora da Secullum fica de fora (não se sabe). O módulo do terminal
    // não conta nessas lojas: o ponto delas é o da Secullum.
    const daSecullum = linhasDosTurnos.filter((l) => l.pontoOficial === true || l.pontoOficial === 't');
    const turnosDaSecullum = await this.turnosPelaSecullum(daSecullum);
    const doRegem = linhasDosTurnos.filter((l) => !(l.pontoOficial === true || l.pontoOficial === 't'));
    if (!doRegem.length) return situacoesDoPonto(turnosDaSecullum, agora);
    // O módulo do terminal de ponto das lojas de cada EMPRESA numa leitura só (`ativoNasLojas`, a mesma precedência do `ativo`
    // — DES-R1-29, auditoria de Desempenho R2: antes, 2 a 3 consultas por loja; 2 empresas × 24 lojas = 128). Se o lote de uma
    // empresa falhar, só as lojas DELA são lidas uma a uma, como antes (a loja cuja leitura falha conta como sem o ponto).
    const lojasDaEmpresa = new Map<string, Set<string>>();
    for (const l of doRegem) {
      const lojas = lojasDaEmpresa.get(l.tenantId) ?? new Set<string>();
      lojas.add(l.unidadeId);
      lojasDaEmpresa.set(l.tenantId, lojas);
    }
    const usaPonto = new Map<string, boolean>();
    for (const [tenantId, lojas] of lojasDaEmpresa) {
      try {
        const ligado = await this.modulos.ativoNasLojas(tenantId, [...lojas], 'terminal_ponto');
        for (const u of lojas) usaPonto.set(`${tenantId}|${u}`, ligado.get(u) === true);
      } catch (e: any) {
        this.logger.warn(`o módulo do ponto da empresa ${String(tenantId).slice(0, 8)} não leu em lote; loja a loja — ${e?.message ?? e}`);
        for (const u of lojas) usaPonto.set(`${tenantId}|${u}`, await this.modulos.ativo(tenantId, u, 'terminal_ponto').catch(() => false));
      }
    }
    const turnos: TurnoDoPonto[] = [...turnosDaSecullum];
    for (const l of doRegem) {
      if (!usaPonto.get(`${l.tenantId}|${l.unidadeId}`)) continue;
      turnos.push({ ...l, inicioEm: new Date(l.inicioEm), fimEm: new Date(l.fimEm), entradas: Number(l.entradas), saidas: Number(l.saidas) });
    }
    return situacoesDoPonto(turnos, agora);
  }

  /**
   * PS-11: os turnos das lojas com o ponto oficial, com as batidas da Secullum na janela do turno (3 h antes do início a 6 h
   * depois do fim, a mesma do Regem): a partir das batidas, a entrada (alguma) e a saída (um número par) — como o "saiu" da
   * consulta de hoje. Sem a leitura do ponto oficial (o servidor da loja, o módulo fora) ou sem saber da pessoa: fora do aviso.
   */
  private async turnosPelaSecullum(linhasDaSecullum: any[]): Promise<TurnoDoPonto[]> {
    if (!linhasDaSecullum.length) return [];
    const leitura = this.pontoOficial();
    if (!leitura) return [];
    const porEmpresa = new Map<string, any[]>();
    for (const l of linhasDaSecullum) porEmpresa.set(l.tenantId, [...(porEmpresa.get(l.tenantId) ?? []), l]);
    const fora: TurnoDoPonto[] = [];
    for (const [tenantId, ls] of porEmpresa) {
      try {
        const turnos = ls.map((l) => ({ l, inicioEm: new Date(l.inicioEm), fimEm: new Date(l.fimEm) }));
        const { lidoAte, porChave } = await leitura.batidasNasJanelas(
          tenantId,
          turnos.map(({ l, inicioEm, fimEm }) => ({
            chave: String(l.alocacaoId),
            colaboradorId: String(l.colaboradorId ?? ''),
            unidadeId: String(l.unidadeId),
            de: new Date(inicioEm.getTime() - 3 * 3_600_000),
            ate: new Date(fimEm.getTime() + 6 * 3_600_000),
          })),
        );
        for (const { l, inicioEm, fimEm } of turnos) {
          const n = porChave.get(String(l.alocacaoId));
          if (n === null || n === undefined) continue; // não se sabe desta pessoa: fora do aviso
          fora.push({ ...l, inicioEm, fimEm, entradas: n > 0 ? 1 : 0, saidas: n > 0 && n % 2 === 0 ? 1 : 0, naSecullum: true, lidoAte });
        }
      } catch (e: any) {
        this.logger.warn(`o ponto oficial da empresa ${String(tenantId).slice(0, 8)} não leu para o aviso do ponto: ${e?.message ?? e}`);
      }
    }
    return fora;
  }

  /**
   * Os pedidos parados numa etapa além do tempo da empresa (`situacaoDoPedidoParado`). Duas leituras:
   *  1. ABRIR: nas empresas que ligaram, o pedido de até 6 horas parado além do tempo. O relógio de cada etapa: a chegada
   *     (novo), o aceite (confirmado), o pronto (entrega). A encomenda só começa a contar 30 min antes do horário, a mesma
   *     régua do KDS. Loja com servidor instalado e SEM SINAL não abre: lá quem anda os pedidos é o servidor, e a
   *     situação na nuvem está velha (o aviso "servidor sem sinal" já cuida). Banco sem a tabela dos servidores = sem servidor.
   *  2. CONTINUAR: o aviso já aberto segue enquanto o pedido estiver na MESMA etapa — mesmo com o servidor sem sinal, depois
   *     das 6 horas ou com o tipo desligado (aí a volta fecha calado). Assim ninguém recebe "✅ Resolvido" de um pedido que
   *     não andou: o aviso só resolve quando o pedido anda (ou é cancelado, concluído ou apagado). O título fica com o
   *     tempo com que o aviso abriu, mesmo que a empresa mude o tempo depois.
   */
  /** As empresas com o "Feriado chegando" ligado e os feriados delas sem resposta na janela do aviso (H2b). */
  private async feriadosChegando(so: (col: string) => ReturnType<typeof sql>, agora: Date): Promise<Situacao[]> {
    const dias = this.diasEspeciais();
    if (!dias) return [];
    let empresas: any[];
    try {
      empresas = linhas(
        await this.db.execute(sql`
          select r.tenant_id::text as "tenantId"
            from mister_aviso_regra r
            join empresa emp on emp.id = r.tenant_id and emp.deleted_at is null
           where r.tipo = 'feriado_chegando' and r.ligado ${so('r.tenant_id')}
           limit 500`),
      );
    } catch (e: any) {
      if (semTabela(e)) return [];
      throw e;
    }
    const ate = somarDias(diaDoAvisoDoFeriado(agora), DIAS_DO_AVISO_DO_FERIADO);
    const fora: Situacao[] = [];
    for (const { tenantId } of empresas) {
      try {
        const r = await dias.semResposta(tenantId, null, DIAS_DO_AVISO_DO_FERIADO + 1);
        for (const f of r.itens) if (f.data <= ate) fora.push(situacaoDoFeriadoChegando({ tenantId, chave: f.chave, data: f.data, nome: f.nome, normal: f.normal }));
      } catch (e: any) {
        // Uma empresa que falha não derruba as outras (nem os outros avisos) — e o aviso dela que está aberto CONTINUA: a
        // situação sumir é "respondido", e a leitura que falhou não é resposta (nem fecha, nem reabre e manda de novo).
        this.logger.warn(`feriados sem resposta da empresa ${tenantId.slice(0, 8)} não lidos — ${e?.message ?? e}`);
        const abertos = linhas(
          await this.db.execute(sql`
            select dados from mister_aviso
             where tenant_id = ${tenantId}::uuid and tipo = 'feriado_chegando' and situacao = 'aberto'
             limit 50`),
        );
        for (const a of abertos) {
          const d = (a.dados ?? {}) as Record<string, any>;
          if (typeof d.chave === 'string' && typeof d.data === 'string' && typeof d.nome === 'string')
            fora.push(situacaoDoFeriadoChegando({ tenantId, chave: d.chave, data: d.data, nome: d.nome, normal: d.normal ?? null }));
        }
      }
    }
    return fora;
  }

  private async pedidosParados(so: (col: string) => ReturnType<typeof sql>): Promise<Situacao[]> {
    let lidos: any[];
    let continuam: any[];
    try {
      continuam = linhas(
        await this.db.execute(sql`
          select p.id::text as id, p.tenant_id::text as "tenantId", p.unidade_id::text as "unidadeId", p.canal, p.numero,
                 p.display_id as "displayId", p.status, coalesce((a.dados ->> 'parametro')::int, r.parametro) as parametro,
                 coalesce(u.nome, emp.nome) as loja
            from mister_aviso a
            join pedido_externo p on p.id = (a.dados ->> 'pedidoId')::uuid and p.tenant_id = a.tenant_id
                                 and p.status = a.dados ->> 'etapa' and p.deleted_at is null
                                 and not ${sqlEsperaOPagamentoOnline('p')}
            join empresa emp on emp.id = a.tenant_id and emp.deleted_at is null
            left join mister_aviso_regra r on r.tenant_id = a.tenant_id and r.tipo = 'pedido_parado'
            left join unidade u on u.id = p.unidade_id and u.tenant_id = p.tenant_id
           where a.tipo = 'pedido_parado' and a.situacao = 'aberto' ${so('a.tenant_id')}`),
      );
      lidos = linhas(
        await this.db.execute(sql`
          select p.id::text as id, p.tenant_id::text as "tenantId", p.unidade_id::text as "unidadeId", p.canal, p.numero,
                 p.display_id as "displayId", p.status, r.parametro, coalesce(u.nome, emp.nome) as loja
            from mister_aviso_regra r
            join empresa emp on emp.id = r.tenant_id and emp.deleted_at is null
            join pedido_externo p on p.tenant_id = r.tenant_id
            left join unidade u on u.id = p.unidade_id and u.tenant_id = p.tenant_id
           where r.tipo = 'pedido_parado' and r.ligado
             and r.parametro in (${sql.join(TEMPOS_DO_PEDIDO_PARADO.map((t) => sql`${t}`), sql`, `)})
             and p.deleted_at is null
             and p.criado_em > now() - make_interval(hours => ${PEDIDO_PARADO_JANELA_H})
             and (p.status in ('novo', 'confirmado') or (p.status = 'pronto' and p.tipo = 'entrega'))
             -- O pedido que ainda espera o Pix não chegou à loja (07/12/2026): não está parado nela.
             and not ${sqlEsperaOPagamentoOnline('p')}
             and greatest(
                   case p.status
                     when 'novo' then p.criado_em
                     when 'confirmado' then coalesce(p.confirmado_em, p.criado_em)
                     else coalesce(p.pronto_em, p.confirmado_em, p.criado_em)
                   end,
                   coalesce(p.agendamento - make_interval(mins => ${PREPARO_DA_ENCOMENDA_MIN}), '-infinity'::timestamptz)
                 ) < now() - make_interval(mins => r.parametro) ${so('r.tenant_id')}
           order by p.criado_em
           limit 500`),
      );
    } catch (e: any) {
      if (semTabela(e)) return [];
      throw e;
    }
    const fora: Situacao[] = [];
    const jaVistos = new Set<string>();
    for (const p of continuam) {
      const s = situacaoDoPedidoParado({ ...p, unidadeId: p.unidadeId ?? null, parametro: Number(p.parametro) || 20 }, String(p.loja ?? ''));
      jaVistos.add(s.chave);
      fora.push(s);
    }
    lidos = lidos.filter((p) => !jaVistos.has(`pedido:${p.id}:${p.status}`));
    if (!lidos.length) return fora;

    // Os servidores das empresas com pedido parado novo: a última batida de cada um.
    let servidores: Array<{ tenantId: string; unidadeId: string | null; vivo: boolean }> = [];
    try {
      const empresas = [...new Set(lidos.map((p) => p.tenantId as string))];
      servidores = linhas(
        await this.db.execute(sql`
          select tenant_id::text as "tenantId", unidade_id::text as "unidadeId",
                 max(recebido_em) >= now() - make_interval(mins => ${EDGE_JANELA_MIN}) as vivo
            from edge_status
           where tenant_id in (${sql.join(empresas.map((t) => sql`${t}::uuid`), sql`, `)})
           group by tenant_id, unidade_id`),
      ).map((s) => ({ tenantId: s.tenantId, unidadeId: s.unidadeId ?? null, vivo: s.vivo === true }));
    } catch (e: any) {
      if (!semTabela(e)) throw e;
    }
    for (const p of lidos) {
      const unidadeId = p.unidadeId ?? null;
      // O servidor que atende esta loja: o dela, o da empresa inteira (sem loja) ou, pedido sem loja, qualquer um da empresa.
      const daLoja = servidores.filter((s) => s.tenantId === p.tenantId && (!unidadeId || !s.unidadeId || s.unidadeId === unidadeId));
      if (daLoja.length && !daLoja.some((s) => s.vivo)) continue;
      fora.push(situacaoDoPedidoParado({ ...p, unidadeId, parametro: Number(p.parametro) }, String(p.loja ?? '')));
    }
    return fora;
  }

  /**
   * As lojas com o chat do iFood sem ninguém respondendo (`ponte-chat/chat-sem-resposta.ts`). Banco sem as tabelas da
   * ponte (mig 366) = nenhuma.
   */
  protected async chatsSemResposta(soEmpresas?: string[]): Promise<ChatSemResposta[]> {
    try {
      return await chatsDoIfoodSemResposta(this.db, soEmpresas);
    } catch (e: any) {
      if (semTabela(e)) return [];
      throw e;
    }
  }

  /**
   * Os chats do iFood e da 99 que pararam de enviar (`ponte-chat/canal-mudo.ts`); com o aviso aberto, até uma mensagem sair.
   * Banco sem as tabelas da ponte = nenhum.
   */
  protected async chatsMudos(soEmpresas?: string[]): Promise<ChatMudo[]> {
    try {
      return await chatsMudos(this.db, { empresas: soEmpresas?.length ? soEmpresas : undefined });
    } catch (e: any) {
      if (semTabela(e)) return [];
      throw e;
    }
  }

  /**
   * O aviso do chat mudo só diz "Resolvido" com a prova: uma mensagem que SAIU depois que ele abriu (V153). Sem ela — a ponte
   * desligada nos ajustes, os dias da leitura que passaram — fecha calado. Os outros avisos: sempre.
   */
  protected async voltouDeVerdade(a: { chave: string; tenantId: string; unidadeId: string | null; abertoEm: Date | string }): Promise<boolean> {
    const canal = canalDaChaveDoMudo(a.chave);
    if (!canal) return true;
    try {
      return await saiuPeloCanalDesde(this.db, { tenantId: a.tenantId, unidadeId: a.unidadeId, canal, desde: a.abertoEm });
    } catch (e: any) {
      this.logger.warn(`o chat mudo (${a.chave}) saiu da lista e não li se alguma mensagem saiu; fecha sem dizer "resolvido" — ${e?.message ?? e}`);
      return false;
    }
  }

  /** O e-mail à Diretoria (os testes trocam). */
  protected mandarADiretoria(e: EmailPronto): Promise<ResultadoDoEmail> {
    return emailADiretoria(this.db, e);
  }

  /**
   * O chat que parou de enviar vai também por E-MAIL à Diretoria da DMS (ERR-1942: 15 noites sem ninguém saber): um e-mail por
   * episódio, com os que abriram nesta volta juntos. O resultado fica na trilha do aviso, e o que falhou tenta de novo nas voltas
   * seguintes, até `TENTATIVAS_DO_EMAIL`. Quem abriu manda; a outra réplica só entra dois minutos depois. Nunca lança.
   */
  private async avisarADiretoria(avisos: readonly (AvisoAberto & { novo: boolean })[], agora: Date): Promise<void> {
    const faltam = avisos.filter((a) => {
      const feitos = (a.entregas ?? []).filter((e) => e.via === 'email');
      if (feitos.some((e) => e.ok) || feitos.length >= TENTATIVAS_DO_EMAIL) return false;
      return a.novo || agora.getTime() - new Date(a.abertoEm).getTime() >= ESPERA_DO_EMAIL_MS;
    });
    if (!faltam.length) return;
    try {
      const r = await this.mandarADiretoria(emailDoChatQueNaoEnvia(faltam, enderecoDoConsole()));
      if (r === 'sem_chave') return;
      const ok = r !== 'falhou';
      if (!ok) this.logger.warn(`o e-mail à Diretoria sobre ${faltam.length} chat(s) que não enviam não saiu`);
      const feita: Entrega = { destino: 'dms', fase: 'abriu', em: agora.toISOString(), ok, via: 'email', ...(ok ? {} : { motivo: 'email_nao_saiu' }) };
      await this.db.execute(sql`
        update mister_aviso set entregas = entregas || ${JSON.stringify([feita])}::jsonb
         where id in (${sql.join(faltam.map((a) => sql`${a.id}::uuid`), sql`, `)})`);
    } catch (e: any) {
      this.logger.error(`o e-mail à Diretoria falhou — ${e?.message ?? e}`);
    }
  }

  /**
   * Versão 6, M6e (mig 472): quem tem uma regra ATIVA que fica no lugar deste tipo de aviso não o recebe pelo WhatsApp (o
   * KDS, a tela e os outros seguem a regra da empresa). Os críticos nunca entram em `substitui` (a conferência da regra).
   * O pedido parado pode ser substituído só numa etapa (`pedido_parado:confirmado`): a regra de "em preparo" não cala o
   * "sem aceite" nem o "pronto sem sair".
   */
  protected regrasQueSubstituem(tipo: string, etapa?: unknown) {
    const daEtapa = typeof etapa === 'string' && etapa ? `${tipo}:${etapa}` : tipo;
    // Rodada 7, MIS-I-16 (ERR-661): traz as regras (não só "existe uma"): a que não avisa mais o dono não cala o aviso.
    return sql`(select coalesce(jsonb_agg(r.regra), '[]'::jsonb) from mister_regra r where r.tenant_id = g.tenant_id and r.colaborador_id = g.colaborador_id
                   and r.situacao = 'ativa' and (${tipo} = any(r.substitui) or ${daEtapa} = any(r.substitui)))`;
  }

  /**
   * MIS-I-16 (ERR-661): tira quem tem uma regra que fica no lugar deste aviso E que ainda o avisa (a régua de agora, a mesma
   * da volta das regras). Sem o serviço das regras (o servidor sem ele), vale a regra ativa, como antes.
   */
  private async semOsSubstituidos<T extends { colaboradorId: string; substituem?: unknown }>(tenantId: string, ls: T[]): Promise<T[]> {
    const regras = this.regras();
    const fora: T[] = [];
    for (const l of ls) {
      const subs = Array.isArray(l.substituem) ? l.substituem : [];
      if (subs.length && (!regras || (await regras.algumaAindaAvisa(tenantId, l.colaboradorId, subs).catch(() => true)))) continue;
      fora.push(l);
    }
    return fora;
  }

  /**
   * Versão 6, M6a: os telefones ligados ao Mister nas últimas 24 horas, com quem, o nível, a loja e a hora da ligação (o
   * aviso de segurança aos presidentes). Trocável nos testes, como o vigia e o chat.
   */
  protected async telefonesLigados(soEmpresas?: string[]): Promise<any[]> {
    const so = soEmpresas?.length ? sql`and g.tenant_id in (${sql.join(soEmpresas.map((t) => sql`${t}::uuid`), sql`, `)})` : sql``;
    return linhas(
      await this.db.execute(sql`
        select g.id::text as "vinculoId", g.tenant_id::text as "tenantId", g.colaborador_id::text as "colaboradorId", c.nome,
               coalesce(p.nivel, f.categoria::text) as nivel, u.nome as loja, g.telefone,
               to_char(g.ligado_em at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as "ligadoEm",
               to_char(g.ligado_em at time zone ${FUSO_SQL}, 'HH24:MI') as hora
          from mister_vinculo g
          join colaborador c on c.id = g.colaborador_id and c.tenant_id = g.tenant_id
          left join funcao f on f.id = c.funcao_id
          left join perfil_acesso p on p.id = c.perfil_acesso_id
          left join unidade u on u.id = c.unidade_id and u.tenant_id = c.tenant_id
         where g.ligado_em is not null and g.telefone is not null
           and g.ligado_em > clock_timestamp() - make_interval(hours => ${TELEFONE_LIGADO_ABERTO_H}::int) ${so}
         order by g.ligado_em desc
         limit 500`),
    );
  }

  /** D-AG-63 (mig 598): quem criou ou trocou o PIN de aprovação nas últimas 24 horas. Banco sem a tabela = ninguém. */
  protected async pinsDeAprovacao(soEmpresas?: string[]): Promise<any[]> {
    const so = soEmpresas?.length ? sql`and a.tenant_id in (${sql.join(soEmpresas.map((t) => sql`${t}::uuid`), sql`, `)})` : sql``;
    try {
      return linhas(
        await this.db.execute(sql`
          select a.tenant_id::text as "tenantId", a.colaborador_id::text as "colaboradorId", c.nome, coalesce(p.nivel, f.categoria::text) as nivel,
                 u.nome as loja, a.trocado_em > a.criado_em as trocou,
                 to_char(a.trocado_em at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as em,
                 to_char(a.trocado_em at time zone ${FUSO_SQL}, 'HH24:MI') as hora
            from mister_aprovacao a
            join colaborador c on c.id = a.colaborador_id and c.tenant_id = a.tenant_id
            left join funcao f on f.id = c.funcao_id
            left join perfil_acesso p on p.id = c.perfil_acesso_id
            left join unidade u on u.id = c.unidade_id and u.tenant_id = c.tenant_id
           where a.trocado_em > clock_timestamp() - make_interval(hours => ${PIN_DE_APROVACAO_ABERTO_H}::int) ${so}
           order by a.trocado_em desc
           limit 500`),
      );
    } catch (e: any) {
      if (semTabela(e)) return [];
      throw e;
    }
  }

  /**
   * Versão 6, M6c (mig 473): os acessos encerrados nas últimas 24 horas — os cortes das sessões ("Perdi o celular") e o
   * WhatsApp desligado pelo suporte da DMS sem corte junto (o mesmo pedido do console, com e sem "encerrar as sessões",
   * vira um aviso só). Trocável nos testes. Banco sem a tabela do corte = só os desligados pela DMS.
   */
  protected async acessosEncerrados(soEmpresas?: string[]): Promise<any[]> {
    const so = (col: string) =>
      soEmpresas?.length ? sql`and ${sql.raw(col)} in (${sql.join(soEmpresas.map((t) => sql`${t}::uuid`), sql`, `)})` : sql``;
    const janela = sql`clock_timestamp() - make_interval(hours => ${ACESSO_ENCERRADO_ABERTO_H}::int)`;
    const pessoa = (col: string) => sql`
          join colaborador c on c.id = ${sql.raw(col)} and c.tenant_id = x.tenant_id
          left join funcao f on f.id = c.funcao_id
          left join perfil_acesso p on p.id = c.perfil_acesso_id
          left join unidade u on u.id = c.unidade_id and u.tenant_id = c.tenant_id`;
    let cortes: any[] = [];
    try {
      cortes = linhas(
        await this.db.execute(sql`
          select 'corte' as origem, x.tenant_id::text as "tenantId", x.id::text as "colaboradorId", c.nome,
                 coalesce(p.nivel, f.categoria::text) as nivel, u.nome as loja, x.por, null::text as telefone,
                 to_char(x.desde at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as em,
                 to_char(x.desde at time zone ${FUSO_SQL}, 'HH24:MI') as hora
            from sessao_corte x ${pessoa('x.id')}
           where x.desde > ${janela} ${so('x.tenant_id')}
           order by x.desde desc
           limit 500`),
      );
    } catch (e: any) {
      if (!semTabela(e)) throw e;
    }
    const comCorte = cortes.length ? sql`and not exists (select 1 from sessao_corte s where s.id = x.colaborador_id
                         and s.desde between x.desligado_em - interval '5 minutes' and x.desligado_em + interval '5 minutes')` : sql``;
    const dms = linhas(
      await this.db.execute(sql`
        select 'dms' as origem, x.tenant_id::text as "tenantId", x.colaborador_id::text as "colaboradorId", c.nome,
               coalesce(p.nivel, f.categoria::text) as nivel, u.nome as loja, null::text as por, null::text as telefone,
               to_char(x.desligado_em at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as em,
               to_char(x.desligado_em at time zone ${FUSO_SQL}, 'HH24:MI') as hora
          from mister_vinculo x ${pessoa('x.colaborador_id')}
         where x.desligado_motivo = 'dms' and x.desligado_em > ${janela} ${comCorte} ${so('x.tenant_id')}
         order by x.desligado_em desc
         limit 500`),
    );
    return [...cortes, ...dms];
  }

  /**
   * Os incidentes ABERTOS do vigia (mig 414), com o nome da loja, os pedidos esperando (para o servidor sem sinal) e se o
   * aviso já está aberto. Banco sem a tabela do vigia = nenhum incidente.
   */
  protected async incidentesDoVigia(soEmpresas?: string[]): Promise<any[]> {
    const so = (col: string) =>
      soEmpresas?.length ? sql`and ${sql.raw(col)} in (${sql.join(soEmpresas.map((t) => sql`${t}::uuid`), sql`, `)})` : sql``;
    try {
      return linhas(
        await this.db.execute(sql`
      select i.tenant_id::text as "tenantId", i.unidade_id::text as "unidadeId", i.regra, i.chave, i.evidencia,
             coalesce(u.nome, emp.nome) as loja,
             case when i.regra = 'servidor_sem_sinal' then (
               select count(*)::int from pedido_externo pe
                where pe.tenant_id = i.tenant_id and pe.status in ('novo', 'confirmado')
                  and not ${sqlEsperaOPagamentoOnline('pe')}
                  and (i.unidade_id is null or pe.unidade_id = i.unidade_id or pe.unidade_id is null)
                  and pe.criado_em > now() - make_interval(hours => ${PEDIDO_ESPERANDO_H})) end as esperando,
             exists (select 1 from mister_aviso a where a.tenant_id = i.tenant_id and a.situacao = 'aberto'
                      and a.chave = 'vigia:' || i.regra || ':' || i.chave) as "jaAberto"
        from vigia_incidente i
        join empresa emp on emp.id = i.tenant_id and emp.deleted_at is null
        left join unidade u on u.id = i.unidade_id and u.tenant_id = i.tenant_id
       where i.situacao = 'aberto' ${so('i.tenant_id')}`),
      );
    } catch (e: any) {
      if (semTabela(e)) return [];
      throw e;
    }
  }

  // ───────────────────────────── a volta ─────────────────────────────

  /** Uma volta: abre, escala e fecha. Devolve o que fez (os testes conferem). */
  async volta(soEmpresas?: string[], agora: Date = new Date()): Promise<ResultadoDaVoltaDosAvisos> {
    const res: ResultadoDaVoltaDosAvisos = { situacoes: 0, abertos: 0, escalados: 0, lembrados: 0, resolvidos: 0, calados: 0, entregas: 0 };
    // O que uma autorização assinada resolve (AG12) não vira pergunta: ela tem a vez antes. Falhou, o aviso sai na volta seguinte.
    await this.autorizacoes?.antesDosAvisos(soEmpresas);
    const lidas = await this.situacoes(soEmpresas, agora);
    const todas = this.autorizacoes ? await this.autorizacoes.semAsQueCuida(lidas) : lidas;
    res.situacoes = todas.length;

    // O módulo Mister ligado (na loja do aviso) e o tipo ligado na regra da empresa.
    const regras = await this.config.regrasDe([...new Set(todas.map((s) => s.tenantId))]);
    const moduloLigado = new Map<string, boolean>();
    const vale = async (s: Situacao): Promise<RegraDoAviso | null> => {
      // O aviso só da distribuição (o segredo tirado): a regra fixa, que a empresa não muda nem desliga.
      if (ehAvisoDaDistribuicao(s.tipo)) return AVISOS_DA_DISTRIBUICAO[s.tipo];
      // PC11c: o aviso do marketing só com a loja liberada agora (a leitura marca); sem, fecha calado (V130).
      if (ehAvisoDoMarketing(s.tipo) && (s.dados as any)?.liberado !== true) return null;
      const k =`${s.tenantId}|${s.unidadeId ?? ''}`;
      if (!moduloLigado.has(k)) moduloLigado.set(k, await this.modulos.ativo(s.tenantId, s.unidadeId, MODULO).catch(() => false));
      // Versão 6, M6a: o aviso de segurança (telefone ligado) tem a regra fixa — a empresa não desliga nem muda; só o
      // módulo desligado o cala (sem o módulo, ninguém fala com o Mister).
      if (ehAvisoDeSeguranca(s.tipo)) return moduloLigado.get(k) ? AVISOS_DE_SEGURANCA[s.tipo] : null;
      const r = regras.get(s.tenantId)?.get(s.tipo);
      if (!moduloLigado.get(k) || !r?.ligado) return null;
      // O boleto: só dentro da antecedência que a empresa escolheu (3 dias, 1 dia ou só no dia).
      if (s.tipo === 'boleto_vencendo' && !boletoNoPrazoDoAviso(Number((s.dados as any)?.dias), r.parametro)) return null;
      // O ponto esquecido: o resumo do dia seguinte OU o turno a turno, pelo tempo que a empresa escolheu.
      if (s.tipo === 'ponto_esquecido' && !pontoNoTempoDoAviso(s.dados, r.parametro)) return null;
      return r;
    };
    const valendo: { s: Situacao; r: RegraDoAviso }[] = [];
    const vistas = new Set<string>();
    for (const s of todas) {
      vistas.add(`${s.tenantId}|${s.tipo}|${s.chave}`);
      const r = await vale(s);
      if (r) valendo.push({ s, r });
    }
    const chaveDe = (a: { tenantId: string; tipo: string; chave: string }) => `${a.tenantId}|${a.tipo}|${a.chave}`;
    const valendoPorChave = new Map(valendo.map((v) => [chaveDe({ tenantId: v.s.tenantId, tipo: v.s.tipo, chave: v.s.chave }), v]));

    // 1) Abre o novo e renova o que continua (um comando para todos). Só quem ABRIU entrega. A renovação guarda o marco que
    //    estava (`marcoAnterior`, lido da linha ANTES da troca): marco novo num aviso aberto vira lembrete — e, como a linha
    //    fica travada na renovação, a réplica a mais já lê o marco novo e não lembra de novo.
    if (valendo.length) {
      // ERR-1939: o aviso sem "resolvido" que fechou e voltou (a mesma pausa) reabre, em vez de mandar outra mensagem.
      await reabrirCalados(this.db, valendo.map((v) => v.s), agora);
      const gravados = linhas(
        await this.db.execute(sql`
          insert into mister_aviso (tenant_id, unidade_id, tipo, chave, titulo, detalhe, dados)
          select x."tenantId", x."unidadeId", x.tipo, x.chave, x.titulo, x.detalhe, coalesce(x.dados, '{}'::jsonb)
            from jsonb_to_recordset(${JSON.stringify(valendo.map((v) => v.s))}::jsonb)
                 as x("tenantId" uuid, "unidadeId" uuid, tipo text, chave text, titulo text, detalhe text, dados jsonb)
           -- Notas de compra (N3): a pergunta respondida DURANTE esta volta (a leitura foi antes do toque) não abre de novo. Na agenda (O3), a
           -- que a pessoa disse que cuida também não volta. Na manutenção (M4), a queda e a visita que alguém já respondeu. Nas compras (F5) e nos
           -- casos da Central (PV2c), idem.
           where not (x.tipo in (${sql.join([...TIPOS_DE_NOTA_DE_COMPRA, ...TIPOS_DA_AGENDA, ...TIPOS_DA_MANUTENCAO_NA_NUVEM, ...TIPOS_DAS_COMPRAS, ...TIPOS_DA_CENTRAL].map((t) => sql`${t}`), sql`, `)})
                      and exists (select 1 from mister_aviso r
                                   where r.tenant_id = x."tenantId" and r.tipo = x.tipo and r.chave = x.chave
                                     and r.situacao = 'resolvido' and r.dados ->> 'respondidoEm' is not null))
          on conflict (tenant_id, tipo, chave) where situacao = 'aberto'
          do update set visto_em = clock_timestamp(), titulo = excluded.titulo, detalhe = excluded.detalhe,
                        -- A renovação guarda o marco anterior (o lembrete) e quem já deu "Ciente" na tela da loja (F1.4).
                        dados = excluded.dados || jsonb_build_object('marcoAnterior', mister_aviso.dados -> 'marco')
                                || case when mister_aviso.dados ? 'cientes' then jsonb_build_object('cientes', mister_aviso.dados -> 'cientes')
                                        else '{}'::jsonb end
                                -- M3e parte 2: a reserva do "Enviar ao contador" (o toque duplo não manda duas vezes).
                                || case when mister_aviso.dados ? 'envioEm' then jsonb_build_object('envioEm', mister_aviso.dados -> 'envioEm')
                                        else '{}'::jsonb end
          returning id::text as id, tenant_id::text as "tenantId", unidade_id::text as "unidadeId", tipo, chave, titulo, detalhe,
                    aberto_em as "abertoEm", escalado_em as "escaladoEm", entregas, dados, (xmax = 0) as novo`),
      ) as (AvisoAberto & { novo: boolean })[];
      // O gasto do WhatsApp oficial (G2): vários valores passados de uma vez (a primeira leitura, ou um valor novo abaixo do
      // gasto) abrem todos, mas só o MAIOR avisa — uma mensagem, não uma por valor.
      const maiorNovoDoGasto = new Map<string, number>();
      for (const a of gravados)
        if (a.novo && a.tipo === 'gasto_whatsapp') maiorNovoDoGasto.set(a.tenantId, Math.max(maiorNovoDoGasto.get(a.tenantId) ?? 0, Number((a.dados as any)?.valor) || 0));
      for (const a of gravados) {
        const v = valendoPorChave.get(chaveDe(a));
        if (!v) continue;
        try {
          if (a.novo) {
            res.abertos++;
            if (a.tipo === 'gasto_whatsapp' && (Number((a.dados as any)?.valor) || 0) < (maiorNovoDoGasto.get(a.tenantId) ?? 0)) continue;
            res.entregas += await this.entregar(a, v.r.destinos, 'abriu', agora);
            continue;
          }
          if (mudouDeMarco(a.dados)) {
            res.lembrados++;
            res.entregas += await this.entregar(a, v.r.destinos, 'lembrou', agora);
          }
          if (deveEscalar({ abertoEm: new Date(a.abertoEm), escaladoEm: a.escaladoEm ? new Date(a.escaladoEm) : null }, v.r, agora.getTime())) {
            if (await this.marcarEscala(a.id)) {
              res.escalados++;
              res.entregas += await this.entregar(a, v.r.escalaPara, 'escalou', agora);
            }
          }
        } catch (e: any) {
          this.logger.error(`aviso ${a.id} (${a.tipo}): a entrega falhou — ${e?.message ?? e}`);
        }
      }
      await this.avisarADiretoria(gravados.filter((a) => a.tipo === 'chat_nao_envia'), agora);
    }

    // 2) Fecha o que acabou. A situação sumiu = resolvido (com o desfecho a quem recebeu pelo WhatsApp); a situação continua
    //    mas o tipo ou o módulo foi desligado = fecha calado.
    const abertos = linhas(
      await this.db.execute(sql`
        select id::text as id, tenant_id::text as "tenantId", unidade_id::text as "unidadeId", tipo, chave, titulo, detalhe,
               aberto_em as "abertoEm", escalado_em as "escaladoEm", entregas, dados -> 'semResolvido' as "semResolvido"
          from mister_aviso
         where situacao = 'aberto' ${soEmpresas?.length ? sql`and tenant_id in (${sql.join(soEmpresas.map((t) => sql`${t}::uuid`), sql`, `)})` : sql``}`),
    ) as AvisoAberto[];
    for (const a of abertos) {
      if (valendoPorChave.has(chaveDe(a))) continue;
      const calado = vistas.has(chaveDe(a));
      try {
        // Uma voz só (PV2c): a Central pode ter aberto este aviso depois da leitura do começo da volta.
        if (!calado && ehAvisoDaCentral(a.tipo) && (await this.daCentral?.aindaEspera(a))) continue;
        const fechou = linhas(
          await this.db.execute(sql`
            update mister_aviso set situacao = 'resolvido', resolvido_em = clock_timestamp(),
                   dados = dados || jsonb_build_object('fechou', ${calado ? 'desligado' : 'resolvido'}::text)
             where id = ${a.id}::uuid and situacao = 'aberto' returning id`),
        );
        if (!fechou.length) continue;
        // Sumiu da tela da loja: as telas abertas relêem (o aviso some da faixa e da gaveta).
        if ((a.entregas ?? []).some((e) => e.destino === 'tela')) this.events?.emit('mister.avisos.mudou', { tenantId: a.tenantId });
        if (calado) res.calados++;
        else {
          res.resolvidos++;
          // O boleto que saiu da lista (pago — o "Já paguei" já respondeu —, cancelado ou além dos 30 dias): sem "resolvido".
          // O ponto esquecido que saiu (ajustaram, ou o dia passou): também sem — o resumo não fala do que mudou depois.
          // O arquivo do ponto do mês que saiu (mandado à contabilidade, ou passou o dia 5), o gasto do WhatsApp e a
          // franquia (G2: fecham na virada do mês): também sem "resolvido".
          // O chat mudo (ERR-1942): só com uma mensagem que saiu.
          // ERR-1939: a pausa que acabou e o dia fechado que passou não têm "voltou" — só eles, não o tipo inteiro (`dados.semResolvido`).
          if (!SEM_RESOLVIDO.includes(a.tipo) && a.semResolvido !== true && (await this.voltouDeVerdade(a))) res.entregas += await this.desfecho(a, agora);
        }
        await this.fecharCasos(a);
      } catch (e: any) {
        this.logger.error(`aviso ${a.id} (${a.tipo}): o fechamento falhou — ${e?.message ?? e}`);
      }
    }
    return res;
  }

  /**
   * Marca a escala do aviso. Só UMA chamada ganha (a outra réplica não acha a linha sem `escalado_em`): só ela entrega. A
   * escala limpa os "Ciente" da tela da loja: a faixa volta para todos (decisão aprovada no protótipo da F1.4).
   */
  async marcarEscala(id: string): Promise<boolean> {
    const r = linhas(
      await this.db.execute(sql`
        update mister_aviso set escalado_em = clock_timestamp(), dados = coalesce(dados, '{}'::jsonb) - 'cientes'
         where id = ${id}::uuid and escalado_em is null and situacao = 'aberto' returning tenant_id::text as "tenantId", entregas`),
    );
    if (r[0] && (r[0].entregas ?? []).some((e: any) => e?.destino === 'tela')) this.events?.emit('mister.avisos.mudou', { tenantId: r[0].tenantId });
    return r.length > 0;
  }

  // ───────────────────────────── as entregas ─────────────────────────────

  /** Entrega o aviso aos destinos de uma fase e grava a trilha. Devolve quantas entregas saíram. */
  private async entregar(a: AvisoAberto, destinos: Destino[], fase: Fase, agora: Date): Promise<number> {
    // Lojas nos aplicativos (AP5) e avaliações (RC5): entre a leitura e a mensagem, alguém pode ter resolvido pela tela. Aí não há o que avisar, e a volta seguinte fecha.
    if (!(await this.aindaPede(a))) return 0;
    // Uma voz só (PV2c): quem manda é a Central, na hora dela e uma vez (`mister-central.service.ts`).
    if (ehAvisoDaCentral(a.tipo)) return 0;
    const feitas: Entrega[] = [];
    const em = agora.toISOString();
    const texto =
      fase === 'escalou'
        ? `⏰ Sem solução há ${Math.max(1, Math.round((agora.getTime() - new Date(a.abertoEm).getTime()) / 60_000))} min. ${textoDoAviso(a)}`
        : fase === 'lembrou'
          ? textoDoLembrete(a)
          : textoDoAviso(a);

    // O WhatsApp: cada telefone recebe uma vez, mesmo que esteja em "presidente" e em "gerente".
    // M4c: ao abrir e ao escalar, o texto pode sair escrito pelo Mister — uma vez por aviso e fase, e só quando alguém
    // está dentro das 24 horas (fora delas vai o modelo aprovado, e a IA nem é chamada).
    const pessoas = destinos.filter((d): d is 'presidente' | 'gerente' => d === 'presidente' || d === 'gerente');
    let escrito: Promise<TextoDoWhatsapp> | null = null;
    // O aviso obrigatório sai sempre com o texto do código: o fato, o prazo e o que fazer não dependem da IA.
    const escrever = (fase === 'abriu' || fase === 'escalou') && !ehAvisoObrigatorio(a.tipo) ? () => (escrito ??= this.escrever(a, fase, agora, texto)) : null;
    // O obrigatório de quem pausou volta com a tela e a DMS no lugar do WhatsApp: o que a regra já manda para lá não repete.
    if (pessoas.length)
      feitas.push(...(await this.pelosWhatsapps(a, pessoas, texto, fase, em, agora, escrever)).filter((f) => !((f.destino === 'tela' || f.destino === 'dms') && destinos.includes(f.destino))));

    // O lembrete é só pelo WhatsApp: o KDS, a tela e o Atendimento já mostram o aviso aberto.
    for (const d of fase === 'lembrou' ? [] : destinos) {
      if (d === 'kds') feitas.push(await this.noKds(a, fase, em));
      else if (d === 'atendimento' && fase === 'abriu') feitas.push(await this.noAtendimento(a, em));
      // A tela da loja e o suporte da DMS (F1.4) leem o aviso aberto pela trilha: a entrega é a linha na trilha. A tela
      // ainda recebe o aviso pelo tempo real (as telas abertas relêem na hora).
      else if (d === 'tela' || d === 'dms') feitas.push({ destino: d, fase, em, ok: true });
    }
    if (feitas.length) await this.db.execute(sql`update mister_aviso set entregas = entregas || ${JSON.stringify(feitas)}::jsonb where id = ${a.id}::uuid`);
    if (feitas.some((f) => f.destino === 'tela')) this.events?.emit('mister.avisos.mudou', { tenantId: a.tenantId });
    return feitas.filter((f) => f.ok).length;
  }

  /**
   * Versão 4, M4c — o aviso escrito pelo Mister. Só com o grupo ligado pela empresa (Mister › "Jeito e memória"). A regra
   * já descobriu o problema; a IA (na chave da empresa) só escreve, com os fatos do aviso, os outros abertos e o perfil e o
   * jeito da empresa. Sem IA, passou de 10 s, ou o texto não passa na conferência (número que o aviso não trouxe, link, o
   * pedido ou a loja diferentes do título): o texto fixo. Nunca lança.
   */
  private async escrever(a: AvisoAberto, fase: 'abriu' | 'escalou', agora: Date, fixo: string): Promise<TextoDoWhatsapp> {
    if (!this.ia || !this.conversa) return { texto: fixo, reserva: 'desligado' };
    try {
      const c = await this.conversa.daEmpresa(a.tenantId);
      if (!deveEscrever(a.tipo, fase, c.avisosEscritos)) return { texto: fixo, reserva: 'desligado' };
      // Este aviso (primeiro) e os outros abertos da empresa, com o instante em ISO lido no próprio SQL (LIC-378: no
      // `db.execute` a data chega como texto no formato da sessão).
      // Rodada 7, MIS-I-15 (ERR-661): os outros só da MESMA loja (e os da empresa inteira) e nunca os que pedem permissão
      // para ver (boleto, ponto) — quem recebe este aviso pode não ver aquela loja nem aqueles dados.
      // PC11c: os do marketing também (o gerente pode não ver o marketing — D-PC-43).
      // Os SÓ DA DISTRIBUIÇÃO (o segredo tirado, o relatório que não saiu) são relato técnico da DMS: nunca no texto da loja.
      // Vencimentos (V1, VD-2): o papel da loja também (contrato e seguro só o presidente vê).
      // Notas de compra (N3): também — o que é só do presidente, e o nome que o fornecedor escreveu na nota (texto de fora).
      // Fiscal do restaurante (FR4): também, que é só do presidente. Contas a pagar (C3): também — o aluguel, o seguro e a suspeita são
      // só do presidente, e o nome de quem cobra vem de fora. Leitor de documentos (LD3): também — o papel mandado é só do presidente.
      // Conciliação (CN5): também — os repasses e o banco são só do presidente. Agenda de obrigações (O3): também, que é só dele.
      const sensiveis = [
        // Compras e fornecedores (F5): também — cada um tem a sua régua de quem lê, e o nome do fornecedor vem de fora.
        ...TIPOS_DAS_COMPRAS,
        ...Object.keys(PERMISSAO_DO_AVISO), 'ponto_do_mes', ...TIPOS_DO_MARKETING, ...TIPOS_DA_DISTRIBUICAO, ...TIPOS_DE_VENCIMENTO, ...TIPOS_DE_NOTA_DE_COMPRA, ...TIPOS_DO_FISCAL, ...TIPOS_DAS_CONTAS, ...AVISOS_DO_LEITOR, ...AVISOS_DOS_DADOS,
        ...TIPOS_DA_CONCILIACAO, ...TIPOS_DA_AGENDA, ...TIPOS_DOS_PRAZOS,
        // Pacote do contador (P5): também — o envio é só do presidente, e o nome de quem escreveu vem de fora.
        ...TIPOS_DO_PACOTE,
        // As taxas, o vale e o consumo (LP5): também — o que a loja paga é só do presidente, e o nome da operadora vem de fora.
        ...TIPOS_DAS_TAXAS,
        // Lojas nos aplicativos (AP5): também — preço, foto e cancelamento têm a régua de cada tela.
        ...TIPOS_DOS_APLICATIVOS,
        // Avaliações e quem teve problema (RC5): também — o que um cliente disse é de quem responde pela loja, e o limite, só do presidente.
        ...TIPOS_DA_REPUTACAO,
        // Caixa dos próximos dias (CX2): também — o saldo do banco é só dele.
        ...TIPOS_DO_CAIXA,
        // Contratos da loja (CX5): também — o aluguel e o seguro são só dele.
        ...TIPOS_DOS_CONTRATOS,
        // Regras do salão e treino da equipe (ST5): também — têm a régua da tela, e trazem o nome de colegas.
        ...TIPOS_DO_SALAO,
        // Campanhas com teto (CV1): também — o teto é só dele.
        ...TIPOS_DAS_CAMPANHAS,
        // As autorizações (AG12): também — quem assina é só ele.
        ...TIPOS_DAS_AUTORIZACOES,
        // As peças da pasta `pecas`: também — cada uma tem a régua da tela dela.
        ...TIPOS_DAS_PECAS,
        // Certidões e caixas do governo (G3): também — é só do presidente, e o nome achado no Diário vem de fora.
        ...TIPOS_DO_GOVERNO,
        // Quando o fiscal chega (QF1 e QF2): também, que é só dele.
        ...AVISOS_DA_FISCALIZACAO,
        // Segurança dos alimentos (S5): também — o cliente que passou mal não entra no texto de outro aviso, e a régua de quem vê é por assunto.
        ...AVISOS_DA_COZINHA,
        // Os casos da Central (PV2c): também.
        ...TIPOS_DA_CENTRAL,
      ];
      const abertos = linhas(
        await this.db.execute(sql`
          select id::text as id, titulo, to_char(aberto_em at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') as "abertoEm"
            from mister_aviso
           where tenant_id = ${a.tenantId}::uuid and situacao = 'aberto'
             and (id = ${a.id}::uuid or (tipo not in (${sql.join(sensiveis.map((t) => sql`${t}`), sql`, `)})
                  ${a.unidadeId ? sqlUnidadeOuRede('unidade_id', a.unidadeId) : sql`and unidade_id is null`}))
           order by (id = ${a.id}::uuid) desc, aberto_em desc
           limit ${OUTROS_ABERTOS_MAX + 1}`),
      );
      const este = abertos[0]?.id === a.id ? abertos[0] : null;
      const outros = abertos.filter((o) => o.id !== a.id).map((o) => ({ titulo: String(o.titulo), abertoEm: String(o.abertoEm) }));
      const parametro = Number((a.dados as any)?.parametro) || null;
      const ctx = contextoDoAviso({ ...a, abertoEm: este ? String(este.abertoEm) : a.abertoEm }, fase, agora, parametro, outros);
      const r = await this.ia.pedir(a.tenantId, {
        recurso: RECURSO_DO_AVISO_ESCRITO,
        modelo: modeloDasPerguntas(),
        maxTokens: SAIDA_DO_AVISO_ESCRITO,
        system: instrucoesDoAvisoEscrito(linhasDoJeito(c.perfil, c.jeito)),
        messages: [{ role: 'user', content: JSON.stringify(ctx) }],
        prazoMs: PRAZO_DO_AVISO_ESCRITO_MS,
        unidadeId: a.unidadeId ?? null,
      });
      if (r.recusou || r.parou === 'max_tokens') return { texto: fixo, reserva: 'vazio' };
      const conferido = conferirAvisoEscrito(r.texto, ctx);
      if ('motivo' in conferido) {
        this.logger.warn(`aviso ${a.id} (${a.tipo}): o texto escrito não passou na conferência (${conferido.motivo}) — foi o texto fixo`);
        return { texto: fixo, reserva: conferido.motivo };
      }
      return { texto: conferido.texto, escrito: true };
    } catch (e: any) {
      if (e instanceof FalhaDaIa) {
        const semIa = e.motivo === 'sem_chave' || e.motivo === 'sem_credito' || e.motivo === 'teto_atingido' || e.motivo === 'chave_recusada' || e.motivo === 'agente_parado';
        return { texto: fixo, reserva: semIa ? 'sem_ia' : 'falhou' };
      }
      this.logger.warn(`aviso ${a.id} (${a.tipo}): o texto escrito falhou — foi o texto fixo (${String(e?.message ?? e).slice(0, 200)})`);
      return { texto: fixo, reserva: 'falhou' };
    }
  }

  /** A pessoa pode pausar os canais AGORA? O presidente, ou quem tem o Delivery no perfil (a régua da ação `pausar_canal`). */
  private podePausarOsCanais(tenantId: string, v: { colaboradorId: string; nivel: string }): Promise<boolean> {
    return this.temNoPerfil(tenantId, v, 'delivery');
  }

  /** O perfil de AGORA tem esta permissão? O presidente tem todas. */
  private async temNoPerfil(tenantId: string, v: { colaboradorId: string; nivel: string }, permissao: 'delivery' | 'manutencao' | 'ponto_gerencial' | 'candidatos'): Promise<boolean> {
    if (v.nivel === 'presidente') return true;
    const [p] = linhas(
      await this.db.execute(sql`
        select p.permissoes from colaborador c left join perfil_acesso p on p.id = c.perfil_acesso_id
         where c.id = ${v.colaboradorId}::uuid and c.tenant_id = ${tenantId}::uuid`),
    );
    return !!p && podeAcessar((p.permissoes ?? perfilPadrao(v.nivel as any).permissoes) as any, permissao);
  }

  /** O nível e as permissões de AGORA desta pessoa. Quem não é mais da empresa fica sem nível nenhum. */
  private async perfilDeAgora(tenantId: string, colaboradorId: string | null | undefined): Promise<QuemReceberia> {
    const [p] = linhas(
      await this.db.execute(sql`
        select coalesce(p.nivel, f.categoria::text) as nivel, p.permissoes
          from colaborador c left join funcao f on f.id = c.funcao_id left join perfil_acesso p on p.id = c.perfil_acesso_id
         where c.id = ${colaboradorId ?? null}::uuid and c.tenant_id = ${tenantId}::uuid`),
    );
    return { nivel: String(p?.nivel ?? ''), permissoes: p?.permissoes ?? null };
  }

  /**
   * Quem recebe pelo WhatsApp: os ligados que ainda valem e não pararam os avisos. Sem gerente ligado na loja, vai ao presidente.
   * Cada mensagem pede a vez ao teto contra enxurrada (mig 592); o aviso obrigatório passa sempre. Quem respondeu PARAR AVISOS
   * não recebe nada aqui — e o obrigatório dele vai à tela do Regem (só para o nível dele) e ao suporte da DMS.
   */
  private async pelosWhatsapps(
    a: AvisoAberto,
    papeis: ('presidente' | 'gerente')[],
    fixo: string,
    fase: Fase,
    em: string,
    agora: Date,
    escrever: (() => Promise<TextoDoWhatsapp>) | null = null,
  ): Promise<Entrega[]> {
    const todos = await this.semOsSubstituidos(
      a.tenantId,
      linhas(
        await this.db.execute(sql`
          select g.telefone, g.ultima_entrada_em as "ultimaEntrada", coalesce(p.nivel, f.categoria::text) as nivel, c.unidade_id::text as "unidadeId",
                 g.pausado_em is not null as pausado,
                 emp.nome as empresa, p.permissoes, g.colaborador_id::text as "colaboradorId",
                 ${this.regrasQueSubstituem(a.tipo, a.tipo === 'pedido_parado' ? a.dados?.etapa : undefined)} as substituem
            from mister_vinculo g
            join colaborador c on c.id = g.colaborador_id and c.tenant_id = g.tenant_id
            left join funcao f on f.id = c.funcao_id
            left join perfil_acesso p on p.id = c.perfil_acesso_id
            join empresa emp on emp.id = g.tenant_id
           where g.tenant_id = ${a.tenantId}::uuid and g.ligado_em is not null and g.telefone is not null and ${pessoaVale()}`),
      ) as Array<{ colaboradorId: string; substituem?: unknown; [k: string]: any }>,
    );
    const ligados = todos.filter((l) => !l.pausado);
    const obrigatorio = ehAvisoObrigatorio(a.tipo);
    // O gerente da loja do aviso (sem loja no aviso: os gerentes da empresa; gerente sem loja vale para todas).
    const daLoja = (l: any) => !a.unidadeId || !l.unidadeId || l.unidadeId === a.unidadeId;
    // Rodada 7, MIS-I-08 (ERR-661): o aviso com dado sensível só vai ao gerente que PODE ver aquilo — o boleto (valor, linha
    // digitável) com "ver valores"; o ponto esquecido (nomes e horários) com o gerenciamento de ponto. Sem nenhum, vai ao presidente.
    const permissao = PERMISSAO_DO_AVISO[a.tipo];
    // PC11c (D-PC-43, V130): o aviso do marketing só vai ao gerente com "O gerente vê o marketing da loja dele" ligado AGORA
    // (lido a cada entrega; a leitura que falha não libera).
    const gerenteVeOMarketing = ehAvisoDoMarketing(a.tipo) ? (await lerAjustesDoMarketing(this.db, a.tenantId).catch(() => AJUSTES_DO_MARKETING_PADRAO)).gerente : true;
    // Vencimentos (V1, VD-2): o papel reservado (contrato, seguro, auto de infração, sócio, "Só presidente e C&O") só ao
    // presidente — sem ele, o do gerente vai ao presidente, como o de quem não tem gerente ligado.
    const vePrecos = (l: any): boolean => l.nivel === 'presidente' || podeAcessar((l.permissoes ?? perfilPadrao(l.nivel).permissoes) as any, 'ver_financeiro');
    // Quem acabou de anotar já viu: a conta do consumo (LD4), o preço que fez este aviso da manutenção (M4), a medida da cozinha, o caso em que
    // o Atendimento já chamou a pessoa (S5) e o caso do acidente que ela abriu (SS3). Não é falta de quem receba.
    const jaSabe = (l: any): boolean => guardouAConta(a, l.colaboradorId) || jaSabeDaManutencao(a, l.colaboradorId) || jaSabeDaCozinha(a, l.colaboradorId) || abriuOCaso(a, fase, l.colaboradorId);
    const podeVer = (l: any) =>
      (!permissao || l.nivel === 'presidente' || podeAcessar((l.permissoes ?? perfilPadrao(l.nivel).permissoes) as any, permissao)) &&
      manutencaoPodeIrA(a, { nivel: l.nivel, veValores: vePrecos(l) }) &&
      !jaSabeDaManutencao(a, l.colaboradorId) &&
      recebeOAvisoDoMarketing(a.tipo, l.nivel, gerenteVeOMarketing) &&
      vencimentoPodeIrA(a, l.nivel) &&
      fiscalizacaoPodeIrA(a, l.nivel) &&
      notaPodeIrA(a, l.nivel) &&
      fiscalPodeIrA(a, l.nivel) &&
      contaPodeIrA(a, l.nivel) &&
      comprasPodeIrA(a, l) &&
      leitorPodeIrA(a, l) &&
      dadosPodeIrA(a, l.nivel) &&
      saudePodeIrA(a, l) &&
      !abriuOCaso(a, fase, l.colaboradorId) &&
      prazosPodeIrA(a, l) &&
      pacotePodeIrA(a, l) &&
      taxasPodeIrA(a, l) &&
      aplicativoPodeIrA(a, l) &&
      reputacaoPodeIrA(a, l) &&
      conciliacaoPodeIrA(a, l.nivel) &&
      agendaPodeIrA(a, l.nivel) &&
      caixaPodeIrA(a, l.nivel) &&
      contratoPodeIrA(a, l.nivel) &&
      salaoPodeIrA(a, l) &&
      pecaPodeIrA(a, l) &&
      campanhasPodeIrA(a, l.nivel) &&
      autorizacoesPodeIrA(a, l.nivel, l.colaboradorId) &&
      vagasPodeIrA(a, l.nivel) &&
      governoPodeIrA(a, l.nivel) &&
      cozinhaPodeIrA(a, l);
    const alvo = new Map<string, { destino: Destino; l: any; motivo?: string }>();
    const pausados = new Map<string, any>();
    // Vagas em ordem (CV5): o horário que a pessoa escolheu é da gerência da loja. Com um gerente que recebe, o presidente só ouve o de quem ele convidou.
    const haGerente = papeis.includes('gerente') && ligados.some((l) => l.nivel === 'gerente' && daLoja(l) && podeVer(l));
    const soDaGerencia = (l: any): boolean => l.nivel === 'presidente' && haGerente && esteEDaGerencia(a, String(l.colaboradorId));
    for (const papel of papeis) {
      let quem = ligados.filter((l) => l.nivel === papel && (papel === 'presidente' || daLoja(l)) && podeVer(l) && !jaSabe(l));
      if (papel === 'presidente' && quem.some(soDaGerencia)) {
        quem = quem.filter((l) => !soDaGerencia(l));
        if (!quem.length) continue;
      }
      let motivo: string | undefined;
      let jaViu = !quem.length && ligados.some((l) => l.nivel === papel && (papel === 'presidente' || daLoja(l)) && jaSabe(l));
      if (papel === 'gerente' && !quem.length && !jaViu) {
        const barrado = ehAvisoDoMarketing(a.tipo) && !gerenteVeOMarketing && ligados.some((l) => l.nivel === 'gerente' && daLoja(l));
        // O que falta da loja (P5) não sobe: o presidente já lê o mesmo no aviso do pacote. O recado dele à gerência (RC5) também não.
        quem = ligados.filter((l) => l.nivel === 'presidente' && leitorPodeIrA(a, l) && pacotePodeIrA(a, l) && reputacaoPodeIrA(a, l) && !jaSabe(l));
        jaViu = !quem.length && ligados.some((l) => l.nivel === 'presidente' && jaSabe(l));
        motivo = barrado ? 'gerente_sem_o_marketing_foi_ao_presidente' : 'sem_gerente_ligado_foi_ao_presidente';
      }
      // Quem receberia e pausou: os do papel e, quando o do gerente iria ao presidente por falta de gerente, os presidentes.
      const pausou = todos.filter(
        (l) => l.pausado && podeVer(l) && ((l.nivel === papel && (papel === 'presidente' || daLoja(l))) || (papel === 'gerente' && !quem.length && l.nivel === 'presidente')),
      );
      for (const l of pausou) if (!pausados.has(l.colaboradorId)) pausados.set(l.colaboradorId, l);
      if (!quem.length) alvo.set(`sem:${papel}`, { destino: papel, l: null, motivo: pausou.length ? 'pausou_os_avisos' : jaViu ? (ehAvisoDaCozinha(a.tipo) ? 'ja_sabia' : ehAvisoDaManutencaoNaNuvem(a.tipo) ? 'quem_anotou_ja_sabe' : ehAvisoDaSaude(a.tipo) ? 'abriu_o_caso' : 'guardou_a_conta') : 'ninguem_ligado' });
      for (const l of quem) if (!alvo.has(l.telefone)) alvo.set(l.telefone, { destino: papel, l, motivo });
    }
    const daVez = (l: any) => ({ tenantId: a.tenantId, unidadeId: a.unidadeId ?? null, colaboradorId: String(l.colaboradorId), origem: 'aviso' as const, assunto: a.tipo, ref: a.id, fase, obrigatorio });
    for (const l of pausados.values()) await this.travas?.anotarPausa(daVez(l));
    // A proposta (F4.1): nasce quando o aviso vai a quem pode autorizar — o presidente, até o perfil de permissões —, ao
    // abrir ou ao escalar (a vencida sem resposta renova). Só o presidente recebe a pergunta e os botões.
    const presidenteRecebe = [...alvo.values()].some((x) => x.l?.nivel === 'presidente');
    // Com o Mister parado, o aviso obrigatório sai com o texto fixo e nada mais: nem proposta, nem a oferta de pausar os canais
    // (seriam ações dele). Fica o "Não reconheço" do celular ligado, que é a pessoa tirando um acesso.
    const parado = !!(await this.travas?.misterParado(a));
    const proposta = !parado && presidenteRecebe && (fase === 'abriu' || fase === 'escalou') && this.propostas ? await this.propostas.propor(a) : null;
    const fora: Entrega[] = [];
    if (obrigatorio && pausados.size) {
      const so: SoNaTela = [...pausados.values()].some((l) => l.nivel === 'gerente') ? 'gerente' : 'presidente';
      fora.push({ destino: 'tela', fase, em, ok: true, so, motivo: 'pausou_os_avisos' }, { destino: 'dms', fase, em, ok: true, motivo: 'pausou_os_avisos' });
    }
    // Q1 (mig 436): pelo Evolution não há janela de 24 horas nem modelo — o texto inteiro vai sempre.
    const semJanela = await this.numero.semJanela();
    for (const { destino, l, motivo } of alvo.values()) {
      if (!l) {
        fora.push({ destino, fase, em, ok: false, motivo });
        continue;
      }
      const final = String(l.telefone).slice(-4);
      const colaboradorId = l.colaboradorId ? String(l.colaboradorId) : undefined; // MIS-I-09
      const vez = await this.travas?.pedirVez({
        ...daVez(l),
        aviso: { telefone: String(l.telefone), ultimaEntrada: l.ultimaEntrada ?? null, empresa: String(l.empresa ?? ''), presidente: l.nivel === 'presidente' },
      });
      if (vez && !vez.pode) {
        fora.push({ destino, fase, em, ok: false, final, colaboradorId, motivo: MOTIVO_NA_TRILHA[vez.motivo] });
        continue;
      }
      if (!semJanela && !dentroDaJanelaDoWhatsapp(l.ultimaEntrada ? new Date(l.ultimaEntrada) : null, agora.getTime())) {
        // Fora da janela, só o modelo aprovado chega: "Aviso do Mister para <loja>: <o quê>", com o botão "Ver o que
        // fazer". O toque abre a janela e traz o texto inteiro (`mostrarPeloToque`).
        try {
          const peloModelo = (modelo: ModeloDoMister) =>
            this.numero.enviarModelo(l.telefone, modelo, parametrosDoAviso(a.titulo, String(l.empresa ?? '')), { tipo: 'aviso', id: a.id }, {
              tenantId: a.tenantId,
              unidadeId: a.unidadeId ?? null,
              colaboradorId: colaboradorId ?? null,
              tipo: 'aviso',
              texto: `Aviso do Mister: ${a.titulo}`,
            });
          // O obrigatório vai pelo modelo só dele; enquanto a Meta não o aprova (ou se ela o pausar), pelo comum.
          if (!obrigatorio) await peloModelo(MODELO_DO_AVISO);
          else
            await peloModelo(MODELO_DO_OBRIGATORIO).catch((e: any) => {
              if (e instanceof FalhaDoEnvioDoMister && e.motivo === 'modelo_nao_aprovado') return peloModelo(MODELO_DO_AVISO);
              throw e;
            });
          fora.push({ destino, fase, em, ok: true, final, colaboradorId, via: 'modelo', ...(motivo ? { motivo } : {}) });
        } catch (e: any) {
          const m = e instanceof FalhaDoEnvioDoMister ? e.motivo : 'erro';
          fora.push({ destino, fase, em, ok: false, final, colaboradorId, motivo: m === 'modelo_nao_aprovado' ? 'fora_da_janela_e_sem_modelo' : m });
        }
        continue;
      }
      try {
        // Leitor de documentos (LD3): o cartão do papel que espera, com o acesso de agora desta pessoa. Já saiu da caixa: não há o que mandar.
        const daCaixa = await this.papelDaCaixa(a, { tenantId: a.tenantId, colaboradorId: colaboradorId ?? '', telefone: String(l.telefone) }, fase === 'lembrou' ? `🔔 Lembrete: ${a.titulo}.` : null);
        if (daCaixa === null) {
          fora.push({ destino, fase, em, ok: false, final, colaboradorId, motivo: 'saiu_da_caixa' });
          continue;
        }
        // M4c: o texto escrito pelo Mister (ou o fixo, com o motivo) — o mesmo para todos que recebem nesta fase.
        const t: TextoDoWhatsapp = escrever && !parado ? await escrever() : { texto: fixo };
        // O aviso de corte leva o valor só a quem vê valores (C3).
        const paraEsta = oTextoDasCompras(paraEstaPessoa(t.texto, a, { nivel: l.nivel, veValores: vePrecos(l) }), a, l);
        const comProposta = proposta && l.nivel === 'presidente';
        // Parte 2 do ponto oficial: o "Como religar?" só pergunta (a IA responde); pela conexão por QR, sem o botão.
        // O servidor sem sinal: a pausa dos canais, ao abrir ou ao escalar, a quem tem o Delivery no perfil.
        const podePausar = l.nivel === 'presidente' || podeAcessar((l.permissoes ?? perfilPadrao(l.nivel).permissoes) as any, 'delivery');
        const daPausa = !parado && a.tipo === 'servidor_sem_sinal' && (fase === 'abriu' || fase === 'escalou') && !semJanela && podePausar ? botoesDoServidorSemSinal() : [];
        const doAviso = daPausa.length ? daPausa : !valeComOMisterParado(a.tipo, parado) || (a.tipo === 'ponto_oficial_parou' && semJanela) ? [] : this.botoesDoAviso(a, String(l.nivel ?? ''), l.colaboradorId, l);
        // Notas de compra (N3), fiscal do restaurante (FR4), contas a pagar (C3), conciliação (CN5), agenda de obrigações (O3), manutenção (M4) e
        // segurança dos alimentos (S5): pela conexão por QR, sem os botões e com o lugar de responder. As compras (F5), também.
        const { texto, botoes } = ehAvisoDasCompras(a.tipo) ? comprasPelaConexao(paraEsta, doAviso, semJanela) : ehAvisoDaSaude(a.tipo)
          ? saudePelaConexao(a, { texto: paraEsta, botoes: doAviso }, semJanela)
          : ehDeUmaConta(a)
          ? contaPelaConexao(paraEsta, doAviso, semJanela)
          : ehAvisoDaPeca(a.tipo)
          ? pecaPelaConexao(a, { texto: paraEsta, botoes: doAviso }, semJanela)
          : autorizacoesPelaConexao(a, campanhasEVagasPelaConexao(a, reputacaoPelaConexao(a, aplicativosPelaConexao(a, cozinhaPelaConexao(a, manutencaoSemPergunta(a, pacotePelaConexao(a, prazosPelaConexao(a, governoPelaConexao(a, agendaPelaConexao(a, conciliacaoPelaConexao(a, leitorPelaConexao(a, fiscalPelaConexao(a, taxasPelaConexao(a, avisoPelaConexao(a, paraEsta, doAviso, semJanela), semJanela), semJanela), semJanela), semJanela), semJanela), semJanela), semJanela), semJanela), { semJanela }), semJanela), semJanela), semJanela), semJanela), semJanela);
        await this.numero.enviar(
          l.telefone,
          daCaixa ? daCaixa.resposta : comProposta ? { texto: `${texto}\n\n${proposta.pergunta}`, botoes: proposta.botoes } : botoes.length ? { texto: daPausa.length ? `${texto}\n\n${OFERTA_DA_PAUSA}` : texto, botoes } : { texto },
          // H3 (mig 574): a cópia, para a resposta que citar este aviso.
          { tenantId: a.tenantId, unidadeId: a.unidadeId ?? null, colaboradorId: colaboradorId ?? null, tipo: 'aviso', ...(daCaixa ? { texto: daCaixa.memoria } : {}) },
        );
        // O Pix impresso no boleto (4b): sozinho na mensagem seguinte, para copiar inteiro (a falha dele não desfaz o aviso). O da conta
        // conferida (C3), também a quem não tem botão.
        const pix = (a.dados as any)?.pix;
        if (a.tipo === 'boleto_vencendo' && (doAviso.length || pixDaConta(a)) && pix) await this.numero.enviar(l.telefone, { texto: String(pix) }).catch((e: any) => this.logger.warn(`o Pix do aviso ${a.id} não saiu — ${e?.message ?? e}`));
        if (a.tipo === 'ponto_do_mes' && botoes.length) await this.mandarPdfDoPonto(a as any, l.telefone);
        fora.push({
          destino,
          fase,
          em,
          ok: true,
          final,
          colaboradorId,
          ...(motivo ? { motivo } : {}),
          ...(t.escrito ? { escrito: true as const } : t.reserva && t.reserva !== 'desligado' ? { reserva: t.reserva } : {}),
        });
      } catch (e: any) {
        const m = e instanceof FalhaDoEnvioDoMister ? e.motivo : 'erro';
        fora.push({ destino, fase, em, ok: false, final, colaboradorId, motivo: m });
      }
    }
    return fora;
  }

  /** O aviso no KDS da loja (o mesmo caminho do Farol: a linha desce ao servidor da loja). Uma vez por fase. */
  private async noKds(a: AvisoAberto, fase: Fase, em: string): Promise<Entrega> {
    if (!this.kds) return { destino: 'kds', fase, em, ok: false, motivo: 'sem_kds' };
    try {
      await this.kds.guardarEMostrar({
        tenantId: a.tenantId,
        unidadeId: a.unidadeId,
        id: uuidDeChave('mister-aviso', a.id, fase),
        titulo: a.titulo,
        detalhe: a.detalhe,
        prioridade: 'alta',
        tipo: 'gestao',
        fica: true,
        origem: 'Mister',
        ref: a.id,
        naLoja: true,
      });
      return { destino: 'kds', fase, em, ok: true };
    } catch (e: any) {
      return { destino: 'kds', fase, em, ok: false, motivo: String(e?.message ?? 'erro').slice(0, 120) };
    }
  }

  /** Um caso URGENTE no Atendimento (como o do estorno de Pix que falhou). Fecha sozinho quando o aviso resolve. */
  private async noAtendimento(a: AvisoAberto, em: string): Promise<Entrega> {
    try {
      const [caso] = linhas(
        await this.db.execute(sql`
          insert into atendimento_chamado (tenant_id, unidade_id, tipo, mensagem, prioridade)
          values (${a.tenantId}::uuid, ${a.unidadeId}::uuid, 'atendimento', ${`Aviso do Mister: ${a.titulo}.${a.detalhe ? ` ${a.detalhe}` : ''}`}, 'urgente')
          returning *`),
      );
      if (caso) this.events?.emit('atendimento.novo', { tenantId: a.tenantId, chamado: caso });
      return { destino: 'atendimento', fase: 'abriu', em, ok: !!caso, ...(caso ? { casoId: String(caso.id) } : {}) };
    } catch (e: any) {
      return { destino: 'atendimento', fase: 'abriu', em, ok: false, motivo: String(e?.message ?? 'erro').slice(0, 120) };
    }
  }

  /**
   * O desfecho para quem recebeu pelo WhatsApp (de novo dentro da janela; fora dela, fica anotado). Com um resumo ligado na
   * empresa, o "Resolvido" não é mensagem: espera o próximo resumo da pessoa (AG2, passo 2; D-AG-41). Na hora, só o do aviso
   * obrigatório — e o de quem não tem resumo nenhum ligado, que de outro jeito não saberia.
   */
  private async desfecho(a: AvisoAberto, agora: Date): Promise<number> {
    // Quem recebeu pelo WhatsApp (o final do telefone → por qual destino recebeu).
    const entregues = (a.entregas ?? []).filter((e) => e.ok && e.final && (e.destino === 'presidente' || e.destino === 'gerente'));
    const receberam = new Map(entregues.map((e) => [e.final as string, e.destino]));
    // Rodada 7, MIS-I-09 (ERR-661): a entrega nova sabe QUEM recebeu — o "Resolvido" vai só a essa pessoa (o mesmo final de
    // outro vínculo, noutra loja, não recebe). A entrega antiga (sem a pessoa) segue pelo final.
    const porPessoa = new Map(entregues.filter((e) => e.colaboradorId).map((e) => [e.colaboradorId as string, e.destino]));
    if (!receberam.size) return 0;
    const minutos = Math.max(1, Math.round((agora.getTime() - new Date(a.abertoEm).getTime()) / 60_000));
    const texto = textoDoDesfecho(a, minutos);
    // MIS-I-09: só quem AINDA fala com o Mister (ativo, empresa viva, nível do Mister) — a régua das entregas.
    const ligados = linhas(
      await this.db.execute(sql`
        select g.telefone, g.ultima_entrada_em as "ultimaEntrada", g.colaborador_id::text as "colaboradorId",
               coalesce(p.nivel, f.categoria::text) as nivel
          from mister_vinculo g
          join colaborador c on c.id = g.colaborador_id and c.tenant_id = g.tenant_id
          left join funcao f on f.id = c.funcao_id
          left join perfil_acesso p on p.id = c.perfil_acesso_id
          join empresa emp on emp.id = g.tenant_id
         where g.tenant_id = ${a.tenantId}::uuid and g.ligado_em is not null and g.telefone is not null and g.pausado_em is null and ${pessoaVale()}`),
    );
    const feitas: Entrega[] = [];
    const em = agora.toISOString();
    const semJanela = await this.numero.semJanela(); // Q1: pelo Evolution, o desfecho vai sempre
    // PC11c (V130): o "Resolvido" do marketing segue o ajuste do gerente de AGORA, como a entrega.
    const gerenteVeOMarketing = ehAvisoDoMarketing(a.tipo) ? (await lerAjustesDoMarketing(this.db, a.tenantId).catch(() => AJUSTES_DO_MARKETING_PADRAO)).gerente : true;
    // A leitura que falha não cala ninguém: sai a mensagem, como antes.
    const esperaOResumo =
      !ehAvisoObrigatorio(a.tipo) &&
      (await temResumoLigado(this.db, a.tenantId).catch((e: any) => {
        this.logger.warn(`aviso ${a.id}: não li se há resumo ligado; o "Resolvido" sai agora — ${e?.message ?? e}`);
        return false;
      }));
    for (const l of ligados) {
      const final = String(l.telefone).slice(-4);
      if (!receberam.has(final)) continue;
      if (porPessoa.size && !porPessoa.has(String(l.colaboradorId))) continue;
      if (!recebeOAvisoDoMarketing(a.tipo, String(l.nivel ?? ''), gerenteVeOMarketing)) continue;
      // Antes da janela de 24 h: no resumo ele cabe também fora dela (o resumo tem o convite pelo modelo).
      if (esperaOResumo) {
        feitas.push({ destino: receberam.get(final)!, fase: 'resolveu', em, ok: false, final, colaboradorId: String(l.colaboradorId), motivo: ESPERA_O_RESUMO });
        continue;
      }
      if (!semJanela && !dentroDaJanelaDoWhatsapp(l.ultimaEntrada ? new Date(l.ultimaEntrada) : null, agora.getTime())) {
        feitas.push({ destino: receberam.get(final)!, fase: 'resolveu', em, ok: false, final, motivo: 'fora_da_janela_de_24h' });
        continue;
      }
      // O "Resolvido" é cortesia: conta no teto como qualquer outra, também no obrigatório.
      const vez = await this.travas?.pedirVez({
        tenantId: a.tenantId,
        unidadeId: a.unidadeId ?? null,
        colaboradorId: String(l.colaboradorId),
        origem: 'aviso',
        assunto: a.tipo,
        ref: a.id,
        fase: 'resolveu',
        aviso: { telefone: String(l.telefone), ultimaEntrada: l.ultimaEntrada ?? null, empresa: '', presidente: l.nivel === 'presidente' },
      });
      if (vez && !vez.pode) {
        feitas.push({ destino: receberam.get(final)!, fase: 'resolveu', em, ok: false, final, motivo: MOTIVO_NA_TRILHA[vez.motivo] });
        continue;
      }
      try {
        await this.numero.enviar(l.telefone, { texto }, { tenantId: a.tenantId, unidadeId: a.unidadeId ?? null, colaboradorId: l.colaboradorId ? String(l.colaboradorId) : null, tipo: 'aviso' });
        feitas.push({ destino: receberam.get(final)!, fase: 'resolveu', em, ok: true, final });
      } catch (e: any) {
        feitas.push({ destino: receberam.get(final)!, fase: 'resolveu', em, ok: false, final, motivo: e instanceof FalhaDoEnvioDoMister ? e.motivo : 'erro' });
      }
    }
    if (feitas.length) await this.db.execute(sql`update mister_aviso set entregas = entregas || ${JSON.stringify(feitas)}::jsonb where id = ${a.id}::uuid`);
    return feitas.filter((f) => f.ok).length;
  }

  /** Fecha o caso do Atendimento que o aviso abriu (se ainda estiver aberto). */
  private async fecharCasos(a: AvisoAberto): Promise<void> {
    const casos = (a.entregas ?? []).filter((e) => e.destino === 'atendimento' && e.casoId).map((e) => e.casoId as string);
    for (const id of casos) {
      const r = linhas(
        await this.db.execute(sql`
          update atendimento_chamado set status = 'resolvido', resolvido_em = now()
           where id = ${id}::uuid and tenant_id = ${a.tenantId}::uuid and status <> 'resolvido' returning id`),
      );
      if (r.length) this.events?.emit('atendimento.mudou', { tenantId: a.tenantId, id, motivo: 'aviso_do_mister_resolvido' });
    }
  }

  /** A limpeza diária: o aviso resolvido há mais de 90 dias sai. */
  @Cron('50 4 * * *')
  async limpar(): Promise<number> {
    if (ehServidorLocal()) return 0;
    try {
      return linhas(await this.db.execute(sql`delete from mister_aviso where situacao = 'resolvido' and resolvido_em < now() - interval '90 days' returning id`)).length;
    } catch (e: any) {
      if (!semTabela(e)) this.logger.warn(`a limpeza dos avisos falhou — ${e?.message ?? e}`);
      return 0;
    }
  }
}

