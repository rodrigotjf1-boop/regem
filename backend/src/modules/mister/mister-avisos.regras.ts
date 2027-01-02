/* eslint-disable @typescript-eslint/no-explicit-any */

// OS AVISOS DO MISTER (mig 419) — as regras puras: os tipos, os destinos, o padrão aprovado pelo dono em 14/11/2026
// ("vamos de ok e com o tempo vamos atualizando os avisos"), a conferência do que a tela manda salvar e os textos. Nada
// aqui lê banco, rede ou relógio.
//
// Cada aviso vai para quem resolve: o que a equipe resolve aparece na tela da loja e no KDS; o que pede o gestor vai pelo
// WhatsApp do Mister; o técnico vai ao suporte da DMS. Tudo também fica na trilha do aviso.

import { ehAvisoObrigatorio } from './mister-travas';
import { ehAvisoDasContas, type TipoDasContas } from './mister-avisos-contas';
import { ehAvisoDosDados, soDoPresidenteNosDados, type TipoDosDados } from './mister-avisos-dados-da-loja';
import { ehAvisoDaSaude, type TipoDaSaude } from './mister-avisos-saude';
import { destinosDosPrazos, ehAvisoDosPrazos, type TipoDosPrazos } from './mister-avisos-prazos';
import { destinosDosAplicativos, ehAvisoDosAplicativos, type TipoDosAplicativos } from './mister-avisos-aplicativos';
import { destinosDaReputacao, ehAvisoDaReputacao, type TipoDaReputacao } from './mister-avisos-reputacao';
import { destinosDoPacote, ehAvisoDoPacote, type TipoDoPacote } from './mister-avisos-pacote';
import { destinosDasTaxas, ehAvisoDasTaxas, type TipoDasTaxas } from './mister-avisos-taxas';
import { ehAvisoDoLeitor, type TipoDoLeitor } from './mister-avisos-leitor';
import { ehAvisoDaAgenda, type TipoDaAgenda } from './mister-avisos-agenda';
import { ehAvisoDoCaixa, type TipoDoCaixa } from './mister-avisos-caixa';
import { destinosDoContrato, ehAvisoDoContrato, type TipoDosContratos } from './mister-avisos-contratos';
import { destinosDoSalao, ehAvisoDoSalao, type TipoDoSalao } from './mister-avisos-salao';
import { DESTINOS_DA_CENTRAL, ehAvisoDaCentral, type TipoDaCentral } from './mister-avisos-da-central';
import { ehAvisoDasCampanhas, type TipoDasCampanhas } from './mister-avisos-campanhas';
import { ehAvisoDasAutorizacoes, type TipoDasAutorizacoes } from './autorizacoes/aviso';
import { avisoDaPeca, destinosDaPeca, ehAvisoDaPeca, TIPOS_DAS_PECAS, type TipoDasPecas } from './pecas/pecas';
import type { TipoDasVagas } from './mister-avisos-vagas';
import { ehAvisoDeVencimento } from './mister-avisos-vencimentos';
import { NOTAS_SO_DO_PRESIDENTE, ehAvisoDeNotaDeCompra } from './mister-avisos-notas-compra';
import { FUSO_OPERACAO, dataNoFuso, horaNoFuso, somarDias } from '../../common/data';
import { POLLER_ERRO_APOS_MS } from '../../common/falhas-do-poller';
import { type EmailPronto, escaparHtml } from '../../common/email-a-diretoria';
import { recebedorDoPix } from '../../common/documento-por-foto';
import { diasParaVencer } from '../fiscal/certificado';
import { ehAvisoDaFiscalizacao, type TipoDaFiscalizacao } from './mister-avisos-fiscalizacao';
import { ehAvisoDoFiscal } from './mister-avisos-fiscal';
import { ehAvisoDaConciliacao, type TipoDaConciliacao } from './mister-avisos-recebiveis';
import { ehAvisoDoGoverno, type TipoDoGoverno } from './mister-avisos-governo';
import { ehAvisoDaManutencao, type TipoDaManutencao } from './mister-avisos-manutencao';
import { ehAvisoDaCozinha, type TipoDaCozinha } from './mister-avisos-cozinha';
import { ehAvisoDaManutencaoNaNuvem, soDoPresidenteNaManutencao, type TipoDaManutencaoNaNuvem } from './mister-avisos-manutencao-nuvem';
import { ehAvisoDasCompras, type TipoDasCompras } from './mister-avisos-compras';
import { pedidoComoNoQuadro } from './mister-agente.regras';
import { RELATORIO_NA_TELA, TEXTO_CORTADO, diaMesDoRelatorio, ehSemanal, ehTipoDeRelatorio } from './mister-relatorios.regras';
import { GUIA_DE_USO } from './mister-guia-de-uso';
import { FRASE_DO_ESTIMADO } from '../whatsapp/whatsapp-gasto';
import { HORAS_DO_PEDIDO_DE_PESSOA } from '../vagas/pre-entrevista/perguntas';
import { pendenciasDoCandidato, type RespostasParaPendencias } from '../vagas/pendencias';
import { ANTECEDENCIA_MINIMA_DIAS, APessoa, diaCurto, funcaoNaFrase, horaNoFusoDaLoja, horarioCurto } from '../convocacao/textos';
import { listaComE } from '../contrato/textos/comum';
import { type ChatMudo, caixaNaFrente, chaveDoMudo } from '../ponte-chat/canal-mudo';
import type { MotivoDoChatSemResposta } from '../ponte-chat/chat-sem-resposta';
import { TELA_DA_PLATAFORMA, doChat } from '../ponte-chat/robo-do-chat';

/** O Mister manda avisos por conta própria neste servidor? (a chave da distribuição) Quem promete um aviso confere aqui antes. */
export const avisosLigados = (): boolean => ['1', 'true'].includes(String(process.env.MISTER_AVISOS_LIGADOS ?? '').trim().toLowerCase());

export const DESTINOS = ['presidente', 'gerente', 'tela', 'kds', 'atendimento', 'dms'] as const;
export type Destino = (typeof DESTINOS)[number];

/** Como cada destino se chama na tela (a mesma ordem da gaveta do protótipo). */
export const NOME_DO_DESTINO: Record<Destino, string> = {
  presidente: 'WhatsApp do presidente',
  gerente: 'WhatsApp do gerente da loja',
  tela: 'Tela do Regem na loja',
  kds: 'KDS da cozinha',
  atendimento: 'Caso no Atendimento',
  dms: 'Suporte da DMS',
};

/** Para onde o "se ninguém resolver" pode ir (só o WhatsApp de uma pessoa). */
export const DESTINOS_DA_ESCALA = ['gerente', 'presidente'] as const;
export const TEMPOS_DA_ESCALA = [5, 15, 30, 120] as const;
export const TEMPOS_DO_PEDIDO_PARADO = [15, 20, 30] as const;
/** M3a parte 4: quando avisar do boleto — 3 dias antes e no dia (o padrão), 1 dia antes e no dia, ou só no dia. */
export const ANTECEDENCIAS_DO_BOLETO = [3, 1, 0] as const;
/**
 * M3e: quando avisar do ponto esquecido — 0 = um resumo no dia seguinte, às 10h da loja (o padrão: a loja vende até perto
 * das 02h, e "30 min depois" acordaria o gerente com a saída das 02:00); 30 ou 60 = tantos minutos depois do horário.
 */
export const QUANDO_DO_PONTO = [0, 30, 60] as const;
export const HORA_DO_RESUMO_DO_PONTO = 10;
/**
 * AG0, B4 (o plano dos agentes da DMS): a hora da loja a partir da qual o aviso "o plano de conteúdo acaba sem o próximo" ABRE.
 * O Liame abre o aviso à meia-noite do primeiro dia do prazo dele; antes desta hora, o Mister espera (ninguém recebe aviso de
 * madrugada). Até a IA escolher a hora (a AG3), é fixa; o aviso já aberto segue.
 */
export const HORA_DO_AVISO_DO_PLANO = 9;
/**
 * AG3 (D-AG-19): o Liame manda o plano acabando cedo (14 dias antes), com o dia até quando decidir; o Mister começa a avisar a
 * partir de tantos dias antes do ÚLTIMO dia do plano. É o ponto de partida até a IA escolher a hora de cada pessoa. O dia de
 * decidir é do Liame: o Regem não o calcula.
 */
export const DIAS_DO_AVISO_DO_PLANO = 7;
/**
 * Frente 1 da contratação (ERR-1792: aviso ao dono que nasce de madrugada espera a hora do dia): os avisos dos candidatos e do
 * turno em aberto ABREM a partir desta hora da loja, até a meia-noite; o que já está aberto segue. A pré-entrevista feita às 2h
 * avisa às 8h.
 */
export const HORA_DOS_AVISOS_DE_CANDIDATO = 8;
/** O pedido de uma pessoa fica aberto até a resposta, por até este tempo — a MESMA regra que grava o pedido (V74). */
export const HORAS_DO_AVISO_DE_PESSOA = HORAS_DO_PEDIDO_DE_PESSOA;
/** A pré-entrevista concluída fica aberta enquanto a ficha está "Nova", por até este tempo. */
export const HORAS_DO_AVISO_DA_PRE_ENTREVISTA = 24;

export type TipoDeAviso =
  | 'impressora'
  | 'pedido_parado'
  | 'caixa_24h'
  | 'canal_desconectado'
  | 'servidor_sem_sinal'
  | 'servidor_tecnico'
  | 'nota_sem_resposta'
  | 'certificado'
  // Fiscal do restaurante, fase FR4 (protótipo `regem-fiscal-do-restaurante.html`, FR-11; `mister-avisos-fiscal.ts`): o produto que
  // trava a nota, os códigos e o contador, e as datas do fiscal. Só ao presidente; nenhum é obrigatório.
  | 'fiscal_trava'
  | 'fiscal_contador'
  | 'fiscal_datas'
  | 'chave_ia'
  | 'boleto_vencendo'
  | 'ponto_esquecido'
  | 'ponto_do_mes'
  // G2 do protótipo `mockups/regem-whatsapp-gasto.html` (aprovado em 18/11/2026): o gasto do WhatsApp oficial (mig 445/446).
  | 'gasto_whatsapp'
  | 'franquia_atendimento'
  // P1 de "Pedidos e recebimento" (protótipo aprovado em 25/11/2026, PR-2): o item recebido com "não sei" na validade.
  | 'validade_pendente'
  // P3 de "Pedidos e recebimento" (PR-6): o pedido de compra que passou da previsão de recebimento sem ser recebido.
  | 'pedido_atrasado'
  // H2b dos dias especiais (protótipo `regem-dias-especiais.html`, "No Mister"; decisão 4): o feriado sem resposta da loja,
  // 10 dias antes — nasce DESLIGADO.
  | 'feriado_chegando'
  // PC11c (protótipo P49 `regem-mister-marketing.html`, D-PC-44): o marketing do Liame. Os quatro primeiros o Liame manda pela
  // rota do resumo (o tipo "aviso", aberto e fechado pela referência); o quinto o Regem confere (8 dias sem resumo, D-PC-46).
  | 'marketing_conta_desconectada'
  | 'marketing_publicacao_falhou'
  | 'marketing_aprovacao_vencendo'
  | 'marketing_plano_acabando'
  | 'marketing_liame_parou'
  // Frente 1 da contratação (mig 580/581; protótipo `regem-contratacao-intermitente.html`, "Pré-entrevista" bloco 5 e "Vaga
  // CLT"): a pré-entrevista concluída, o candidato que pediu uma pessoa e o turno da Escala que se repete sem ninguém.
  | 'pre_entrevista_concluida'
  | 'candidato_quer_pessoa'
  | 'turno_em_aberto_repete'
  // Frente 3 da contratação (mig 590; protótipo, aba "Convocação", seção 7): o turno oferecido que chega ao último dia de
  // convocar sem ninguém, ou que fica sem a pessoa depois da recusa.
  | 'turno_sem_gente'
  // C6 do AG0 (`mister-lembretes-do-trabalho.ts`): a caixa do fiscal do trabalho (DET) toda segunda e o repasse do consignado
  // dos empregados nos dias 10, 15 e 18 — os dois nascem DESLIGADOS, em "Pessoas e ponto".
  | 'det_semanal'
  | 'consignado_do_mes'
  // AG5 (as fontes do dia): a rotina da loja que saiu do normal — a venda bem abaixo e o caixa que se repete.
  | 'venda_abaixo'
  | 'caixa_repete'
  // Parte 2 do ponto oficial (protótipo `regem-ponto-secullum.html`, "No Mister", conversas 4 e 5): a senha da Secullum
  // recusada — o ponto parou de chegar. Uma vez por episódio (da 1ª recusa até religar).
  | 'ponto_oficial_parou'
  // Vencimentos, fase V1 (protótipo `regem-vencimentos.html`, VD-4; `mister-avisos-vencimentos.ts`): o último dia seguro
  // de um papel da loja. O da licença, da taxa e da segurança contra incêndio é obrigatório; o dos outros papéis, não.
  | 'vencimento_da_lei'
  | 'vencimento_dia_seguro'
  // Quando o fiscal chega, fases QF1 e QF2 (protótipo `regem-quando-o-fiscal-chega.html`; `mister-avisos-fiscalizacao.ts`): o fiscal na loja, e o papel dele que
  // espera o presidente. Só com `FISCALIZACAO` ligada. O último dia seguro do papel é o `vencimento_dia_seguro`.
  | TipoDaFiscalizacao
  // Notas de compra pela SEFAZ, fase N3 (protótipo `regem-notas-de-compra-sefaz.html`, "No celular", NS-4 a NS-8;
  // `mister-avisos-notas-compra.ts`): as que bateram e o fornecedor fora do cadastro (ao presidente), a diferença (ao
  // gerente), o "não chegou" do gerente (ao presidente) e o último dia seguro para responder — obrigatório.
  | 'nota_compra_prontas'
  | 'nota_compra_diferenca'
  | 'nota_compra_faltou'
  | 'nota_compra_desconhecido'
  | 'nota_compra_dia_seguro'
  // Contas a pagar, fase C3 (protótipo `regem-contas-a-pagar.html`; `mister-avisos-contas.ts`): só com `CONTAS_CONFERIDAS` ligada.
  | TipoDasContas
  // Leitor de documentos, fases LD3 e LD4 (protótipo `regem-leitor-de-documentos.html`; `mister-avisos-leitor.ts`): o papel que o
  // gerente mandou ao presidente e o consumo de luz, água ou gás fora do normal. Só com `LEITOR_DE_PAPEIS` ligada.
  | TipoDoLeitor
  // Dados pessoais da loja, fase CD1 (protótipo `regem-dados-da-loja.html`; `mister-avisos-dados-da-loja.ts`): a parte da gerência num
  // pedido de dados, e o pedido que só espera o presidente. O último dia seguro dele é o `vencimento_da_lei`.
  | TipoDosDados
  // Saúde e segurança, fases SS1 e SS3 (protótipo `regem-saude-e-seguranca.html`; `mister-avisos-saude.ts`): o exame, o treino ou a peça de
  // alguém que chegou à data, com o ajuste da empresa, e o prazo de comunicar um acidente. Só com `SAUDE_E_SEGURANCA` ligada.
  | TipoDaSaude
  // Conciliação, fase CN5 (protótipo `regem-conciliacao.html`; `mister-avisos-recebiveis.ts`): só com `CONCILIACAO` ligada.
  | TipoDaConciliacao
  // Agenda de impostos e obrigações, fase O3 (protótipo `regem-agenda-obrigacoes.html`; `mister-avisos-agenda.ts`): só com
  // `AGENDA_OBRIGACOES` ligada.
  | TipoDaAgenda
  // Compras e fornecedores, fase F5 (protótipo `regem-compras-e-fornecedores.html`; `mister-avisos-compras.ts`): só com `COMPRAS_PRONTAS`
  // ligada.
  | TipoDasCompras
  // Certidões e caixas do governo, fase G3 (protótipo `regem-certidoes-e-caixas.html`; `mister-avisos-governo.ts`): só com
  // `CERTIDOES_E_CAIXAS` ligada.
  | TipoDoGoverno
  // Manutenção preventiva, fase M1 (protótipo `regem-manutencao-preventiva.html`; `mister-avisos-manutencao.ts`): só das lojas que ligaram
  // o lembrete em Configurações › Manutenção.
  | TipoDaManutencao
  // Segurança dos alimentos, fase S5 (protótipo `regem-seguranca-dos-alimentos.html`; `mister-avisos-cozinha.ts`): a medida fora da faixa
  // ou que ninguém fez, o produto recolhido, o cliente que passou mal, a regra nova do estado e o cadastro. Só com
  // `SEGURANCA_DOS_ALIMENTOS` ligada.
  | TipoDaCozinha
  // Manutenção preventiva, fase M4 (o mesmo protótipo; `mister-avisos-manutencao-nuvem.ts`): a queda de luz e o prazo da distribuidora, os
  // orçamentos, e consertar ou trocar.
  | TipoDaManutencaoNaNuvem
  // Prazos das pessoas e gorjeta, fase D5 (protótipo `regem-prazos-das-pessoas.html`; `mister-avisos-prazos.ts`): só com
  // `PRAZOS_DAS_PESSOAS` ligada.
  | TipoDosPrazos
  // Pacote do contador, fase P5 (protótipo `regem-pacote-do-contador.html`, "No celular"; `mister-avisos-pacote.ts`): só com
  // `PACOTE_DO_CONTADOR` ligada.
  | TipoDoPacote
  // As taxas, o vale e as contas de consumo, fase LP5 (protótipo `regem-lucro-do-prato-e-taxas.html`; `mister-avisos-taxas.ts`): só com
  // `LUCRO_DO_PRATO` ligada.
  | TipoDasTaxas
  // A loja certa em todos os aplicativos, fase AP5 (protótipo `regem-lojas-nos-aplicativos.html`, "No celular"; `mister-avisos-aplicativos.ts`): só com
  // `LOJAS_NOS_APLICATIVOS` ligada.
  | TipoDosAplicativos
  // Avaliações com resposta e quem teve problema, fase RC5 (protótipo `regem-avaliacoes-e-clientes.html`, "No celular"; `mister-avisos-reputacao.ts`): só com
  // `AVALIACOES_COM_RESPOSTA` ligada.
  | TipoDaReputacao
  | TipoDoCaixa
  // Contratos da loja, fase CX5 (protótipo `regem-caixa-e-contratos.html`, "No celular"; `mister-avisos-contratos.ts`): só com `CONTRATOS_DA_LOJA` ligada.
  | TipoDosContratos
  // Regras do salão e treino da equipe, fase ST5 (`mister-avisos-salao.ts`): só com `REGRAS_DO_SALAO` ligada, e o da aula, com `TREINO_DA_EQUIPE`.
  | TipoDoSalao
  // Uma voz só (PV2c; `mister-avisos-da-central.ts`): os casos da Central de Atendimento. Nascem desligados.
  | TipoDaCentral
  // Campanhas com teto e vagas em ordem (CV1 e CV5; protótipo `regem-campanhas-e-vagas.html`): só com `CAMPANHAS_COM_TETO` e `VAGAS_EM_ORDEM` ligadas.
  | TipoDasCampanhas
  // O que o Mister pode fazer sem perguntar (AG12; `autorizacoes/aviso.ts`): só com `MISTER_AUTORIZACOES` ligada.
  | TipoDasAutorizacoes
  // As peças da pasta `pecas` (QP4, OL4, VI4 e EF4): cada uma com a chave dela.
  | TipoDasPecas
  | TipoDasVagas;

export interface RegraDoAviso {
  ligado: boolean;
  destinos: Destino[];
  escalaMin: number | null;
  escalaPara: Destino[];
  /** Só no pedido parado: o tempo, em minutos. */
  parametro: number | null;
  /** Só no gasto do WhatsApp oficial (mig 446): os valores, em reais, em ordem — cada um avisa uma vez por mês. */
  valores?: number[];
}

export interface TipoDoAviso {
  tipo: TipoDeAviso;
  grupo: 'Na loja' | 'Computador do Regem na loja' | 'Fiscal' | 'O próprio Mister' | 'Documentos e dinheiro' | 'Pessoas e ponto' | 'Salão e treinos' | 'Marketing (Liame)';
  titulo: string;
  descricao: string;
  /** O padrão aprovado em 14/11/2026. */
  padrao: RegraDoAviso;
  /** Esta entrega já sabe ver a situação? (Os outros tipos aparecem na tela como "chega na próxima entrega".) */
  jaFunciona: boolean;
}

const regra = (destinos: Destino[], o: Partial<RegraDoAviso> = {}): RegraDoAviso => ({
  ligado: true,
  destinos,
  escalaMin: null,
  escalaPara: [],
  parametro: null,
  ...o,
});

/** Os nove avisos do protótipo aprovado, na ordem da tela. */
export const TIPOS_DE_AVISO: TipoDoAviso[] = [
  {
    tipo: 'impressora',
    grupo: 'Na loja',
    titulo: 'Impressora parada',
    descricao: 'Uma impressora deixou de responder com via na fila.',
    padrao: regra(['tela'], { escalaMin: 5, escalaPara: ['gerente'] }),
    jaFunciona: true,
  },
  {
    tipo: 'pedido_parado',
    grupo: 'Na loja',
    titulo: 'Pedido parado',
    descricao: 'Um pedido sem andar além do tempo escolhido. O aviso cita o pedido como ele aparece no quadro do Delivery.',
    padrao: regra(['kds', 'tela', 'gerente'], { ligado: false, parametro: 20 }),
    jaFunciona: true,
  },
  {
    tipo: 'caixa_24h',
    grupo: 'Na loja',
    titulo: 'Caixa aberto há mais de 24 horas',
    descricao: 'O Regem já pede o fechamento na tela do caixa; aqui o gerente fica sabendo.',
    padrao: regra(['gerente']),
    jaFunciona: true,
  },
  {
    tipo: 'canal_desconectado',
    grupo: 'Na loja',
    titulo: 'iFood ou 99 desconectado',
    descricao:
      'A loja parou de receber pedidos de um canal, um canal pausado continua recebendo pedidos, o chat do iFood ficou sem ninguém respondendo ' +
      '(a ponte do chat sem login ou sem sinal), ou as mensagens do Regem pararam de sair pelo chat do iFood ou da 99.',
    padrao: regra(['gerente', 'tela']),
    jaFunciona: true,
  },
  {
    tipo: 'servidor_sem_sinal',
    grupo: 'Computador do Regem na loja',
    titulo: 'Computador do Regem na loja sem sinal',
    descricao: 'Só quando há pedido esperando: fora do horário, o computador desligado não incomoda ninguém.',
    padrao: regra(['gerente', 'dms']),
    jaFunciona: true,
  },
  {
    tipo: 'servidor_tecnico',
    grupo: 'Computador do Regem na loja',
    titulo: 'Serviço parado, disco cheio ou cópia de segurança atrasada',
    descricao: 'Problemas técnicos do servidor: o suporte da DMS resolve. O gestor só fica sabendo se passar do tempo escolhido.',
    padrao: regra(['dms'], { escalaMin: 120, escalaPara: ['gerente'] }),
    jaFunciona: true,
  },
  {
    tipo: 'nota_sem_resposta',
    grupo: 'Fiscal',
    titulo: 'Nota fiscal sem resposta',
    descricao: 'Nota que ficou pendente depois de todas as tentativas.',
    padrao: regra(['atendimento', 'presidente']),
    jaFunciona: true,
  },
  {
    tipo: 'certificado',
    grupo: 'Fiscal',
    titulo: 'Certificado digital perto de vencer',
    descricao: 'A 60, 30, 15, 7 e 1 dia do vencimento, e quando vence. Só nas lojas com a emissão da nota ligada.',
    padrao: regra(['presidente']),
    jaFunciona: true,
  },
  // Fiscal do restaurante, fase FR4 (FR-11): só o presidente corrige, manda ao contador e escolhe; texto fixo, sem IA. O que avisar e
  // de quanto em quanto fica na tela da conferência.
  {
    tipo: 'fiscal_trava',
    grupo: 'Fiscal',
    titulo: 'Produto que trava a nota',
    descricao:
      'No dia em que um produto à venda fica com um código que a SEFAZ recusa, das 9:00 às 21:00, e quando o gerente pede para corrigir. Ligar e desligar o aviso do dia também fica em Financeiro › Notas fiscais › Ajustes. Só nas empresas com a emissão da nota ligada.',
    padrao: regra(['presidente']),
    jaFunciona: true,
  },
  {
    tipo: 'fiscal_contador',
    grupo: 'Fiscal',
    titulo: 'Códigos fiscais e o contador',
    descricao:
      'Uma vez por semana, os produtos com um código que não combina. Também o que o contador confirmou e falta corrigir, e a lista que ele ainda não respondeu. O que avisar e em quantos dias lembrar ficam em Financeiro › Notas fiscais › Ajustes.',
    padrao: regra(['presidente']),
    jaFunciona: true,
  },
  {
    tipo: 'fiscal_datas',
    grupo: 'Fiscal',
    titulo: 'Datas do fiscal',
    descricao:
      'O que falta para a nota de 01/03/2027, a bebida em janeiro, a conta por dentro e por fora do Simples e a janela para escolher. De quanto em quanto lembrar fica em Financeiro › Notas fiscais › Ajustes.',
    padrao: regra(['presidente']),
    jaFunciona: true,
  },
  {
    tipo: 'chave_ia',
    grupo: 'O próprio Mister',
    titulo: 'A chave de IA parou',
    descricao: 'Sem crédito, no teto de gasto ou recusada: as perguntas e os relatórios param até a chave voltar.',
    padrao: regra(['presidente']),
    jaFunciona: true,
  },
  // O que o Mister pode fazer sem perguntar (AG12; protótipo `regem-mister-autorizacoes.html`). Texto fixo, sem IA, só ao presidente, ligado de fábrica e
  // comum. A tela só o mostra com `MISTER_AUTORIZACOES` ligada.
  {
    tipo: 'autorizacao_parou',
    grupo: 'O próprio Mister',
    titulo: 'Uma autorização parou sozinha',
    descricao: 'Duas falhas seguidas, dois "não era para fazer", ou aquilo de que ela depende caiu. Daí em diante ele pergunta, e ela só volta com o PIN, em Mister › Autorizações.',
    padrao: regra(['presidente']),
    jaFunciona: true,
  },
  {
    tipo: 'autorizacao_vespera',
    grupo: 'O próprio Mister',
    titulo: 'O que ele vai fazer com a sua autorização',
    descricao: 'Antes de pedir o próximo plano de postagens, a quem assinou, com "Não desta vez". Se não chegar a tempo, ele não faz e pergunta. Desligado, ele faz sem avisar antes.',
    padrao: regra(['presidente']),
    jaFunciona: true,
  },
  {
    tipo: 'autorizacao_acabando',
    grupo: 'O próprio Mister',
    titulo: 'Uma autorização acaba em uma semana',
    descricao: 'A quem assinou, com "Renovar", que pede o PIN. Sem resposta, ela acaba na data, e ele volta a perguntar.',
    padrao: regra(['presidente']),
    jaFunciona: true,
  },
  {
    tipo: 'autorizacao_pedido',
    grupo: 'O próprio Mister',
    titulo: 'O gerente pediu uma autorização',
    descricao: 'O que ele quer que o Mister faça sem perguntar, na loja dele, e o motivo. Quem assina é o presidente.',
    padrao: regra(['presidente']),
    jaFunciona: true,
  },
  {
    tipo: 'autorizacao_oferta',
    grupo: 'O próprio Mister',
    titulo: 'O Mister oferece fazer sozinho',
    descricao: 'Quando você aprova sempre a mesma coisa. No máximo uma por semana, fora do movimento da loja, e a que você recusou de vez não volta. Também o prazo para assinar a frase do boleto por foto.',
    padrao: regra(['presidente']),
    jaFunciona: true,
  },
  {
    tipo: 'autorizacao_recado',
    grupo: 'O próprio Mister',
    titulo: 'Um recado tentou usar a sua autorização',
    descricao: 'Quando a nota de um fornecedor traz um texto mandando fazer o que você autorizou. Ele não faz: só vale o registro do Regem.',
    padrao: regra(['presidente']),
    jaFunciona: true,
  },
  // Versão 3 do protótipo (aprovada em 17/11/2026), M3a parte 4: o boleto lançado por foto perto de vencer.
  {
    tipo: 'boleto_vencendo',
    grupo: 'Documentos e dinheiro',
    titulo: 'Boleto perto de vencer',
    descricao: 'Os boletos lançados por foto no Mister. Vai com a linha digitável; "Já paguei" dá baixa na conta e tira o boleto da lista. Às 9h da loja.',
    padrao: regra(['presidente'], { parametro: 3 }),
    jaFunciona: true,
  },
  // Versão 3 do protótipo (aprovada em 17/11/2026), M3e: a entrada ou a saída que falta depois do horário da escala.
  {
    tipo: 'ponto_esquecido',
    grupo: 'Pessoas e ponto',
    titulo: 'Ponto esquecido',
    descricao:
      'Entrada ou saída que falta depois do horário da escala. O aviso diz quem, qual turno e onde ajustar. Só nas lojas que usam o terminal de ponto ou a Secullum (aí pela batida lida da Secullum, e só com a leitura em dia).',
    padrao: regra(['gerente'], { parametro: 0 }),
    jaFunciona: true,
  },
  // Versão 3 do protótipo (aprovada em 17/11/2026), M3e parte 2: o espelho do mês em PDF no dia 1, às 06:00 da loja (o
  // fechamento que a rotina do dia 1 grava), e "Enviar ao contador" pelo MESMO envio da tela (`mister-ponto-do-mes.ts`).
  {
    tipo: 'ponto_do_mes',
    grupo: 'Pessoas e ponto',
    titulo: 'Arquivo do ponto do mês',
    descricao:
      'O espelho de ponto do mês em PDF, depois que o último turno do mês fecha. Com um toque, vai à contabilidade. Nas lojas da Secullum, vai o resumo do mês da Secullum (as horas, sem valores) no lugar do arquivo do Regem: o arquivo oficial sai da Secullum.',
    padrao: regra(['presidente']),
    jaFunciona: true,
  },
  // G2 do protótipo `mockups/regem-whatsapp-gasto.html` (aprovado em 18/11/2026, decisão 4): o gasto nasce DESLIGADO e sem
  // valores (a gaveta sugere R$ 100, R$ 200 e R$ 400); a franquia nasce ligada para o presidente. No fim da lista (a tela
  // agrupa pelo grupo: os dois entram em "Documentos e dinheiro").
  {
    tipo: 'gasto_whatsapp',
    grupo: 'Documentos e dinheiro',
    titulo: 'Gasto do WhatsApp oficial',
    descricao:
      'Quando o gasto do mês na Meta passa de cada valor. Cada valor avisa uma vez por mês; no dia 1º tudo recomeça. O aviso diz quanto foi, de onde veio e o próximo valor. Só nas empresas com o WhatsApp oficial.',
    padrao: regra(['presidente'], { ligado: false, valores: [] }),
    jaFunciona: true,
  },
  {
    tipo: 'franquia_atendimento',
    grupo: 'Documentos e dinheiro',
    titulo: 'Atendimento grátis perto do fim',
    descricao:
      'A Meta dá 1.000 mensagens de atendimento grátis por mês em cada número; da 1.001ª em diante, cada resposta do robô e da equipe é cobrada. Avisa quando um número passa de 900. Sem forma de pagamento na Meta, as respostas param depois das 1.000. Só nas empresas com o WhatsApp oficial.',
    padrao: regra(['presidente']),
    jaFunciona: true,
  },
  // P1 de "Pedidos e recebimento" (protótipo `mockups/regem-pedidos-recebimento.html`, aprovado em 25/11/2026, PR-2): a validade
  // pendente ao gerente, às 9h da loja, uma vez por dia até alguém informar. No fim da lista; a tela o põe em "Na loja".
  {
    tipo: 'validade_pendente',
    grupo: 'Na loja',
    titulo: 'Validade pendente',
    descricao: 'Itens recebidos com "não sei" na validade. Às 9h da loja, uma vez por dia, até alguém informar a data pela conversa ou em Estoque › Pedidos › Validade pendente.',
    padrao: regra(['gerente']),
    jaFunciona: true,
  },
  // P3 de "Pedidos e recebimento" (PR-6): o pedido de fornecedor em aberto depois da previsão — às 10h do dia seguinte, uma vez
  // por dia até receber ou excluir. Ao gerente, como a validade pendente; "Já chegou" e "Mudar a previsão" vão junto.
  {
    tipo: 'pedido_atrasado',
    grupo: 'Na loja',
    titulo: 'Pedido de fornecedor atrasado',
    descricao:
      'Pedido de compra que passou da previsão de recebimento sem ser recebido. No dia seguinte à previsão, às 10h da loja, uma vez por dia, até receber ou excluir o pedido em Estoque › Pedidos. Vai com "Já chegou" e "Mudar a previsão".',
    padrao: regra(['gerente']),
    jaFunciona: true,
  },
  // H2b dos dias especiais (protótipo `regem-dias-especiais.html`, "No Mister" e "Em Mister › Avisos e relatórios"; decisão 4:
  // a faixa da tela já pergunta sem custo, este aviso nasce DESLIGADO). Texto fixo, sem IA (`mister-avisos-escritos.ts`).
  {
    tipo: 'feriado_chegando',
    grupo: 'Na loja',
    titulo: 'Feriado chegando',
    descricao:
      '10 dias antes de um feriado sem resposta da loja, às 10:00, para quem pode mudar o horário. Pergunta como a loja fica, com os três botões ("Fechada" e "Horário normal" pedem o PIN pelo link). Sem custo de IA. Fora das 24 horas, vai pelo modelo de utilidade da Meta, pago como os outros avisos do Mister.',
    padrao: regra(['presidente', 'gerente'], { ligado: false }),
    jaFunciona: true,
  },
  // PC11c — o grupo "Marketing (Liame)" do P49 (D-PC-44): os títulos e as descrições do protótipo; todos ao WhatsApp do presidente
  // de fábrica, e o quinto também ao suporte da DMS. Texto fixo (o grupo não está entre os escritos pelo Mister): os números do
  // aviso são os que o Liame mandou, com a data dele (V132). O gerente só recebe com "O gerente vê o marketing da loja dele".
  {
    tipo: 'marketing_conta_desconectada',
    grupo: 'Marketing (Liame)',
    titulo: 'Conta do Instagram ou da Meta desconectada',
    descricao: 'O Liame perdeu a ligação com a conta: os posts programados e as campanhas param até ligar de novo.',
    padrao: regra(['presidente']),
    jaFunciona: true,
  },
  {
    tipo: 'marketing_publicacao_falhou',
    grupo: 'Marketing (Liame)',
    titulo: 'Publicação que falhou',
    descricao: 'Um post aprovado não saiu na hora marcada e o Liame não conseguiu de novo.',
    padrao: regra(['presidente']),
    jaFunciona: true,
  },
  {
    tipo: 'marketing_aprovacao_vencendo',
    grupo: 'Marketing (Liame)',
    titulo: 'Aprovação vencendo',
    descricao: 'Um lote de posts ou uma campanha espera aprovação no Liame e vence nas próximas horas. Sem aprovação, nada sai.',
    padrao: regra(['presidente']),
    jaFunciona: true,
  },
  {
    tipo: 'marketing_plano_acabando',
    grupo: 'Marketing (Liame)',
    titulo: 'Plano de conteúdo acabando sem o próximo',
    // AG3 (D-AG-19): os dias e a hora saem das constantes — a tela nunca diz um número que o aviso não segue.
    descricao: `O plano de conteúdo está perto do fim e não há outro pedido. O aviso começa ${DIAS_DO_AVISO_DO_PLANO} dias antes do fim, a partir das ${HORA_DO_AVISO_DO_PLANO}:00 da loja; a mensagem traz o último dia do plano e até quando decidir para os posts saírem a tempo. Se o próximo plano for recusado ou não der certo, avisa de novo.`,
    padrao: regra(['presidente']),
    jaFunciona: true,
  },
  {
    tipo: 'marketing_liame_parou',
    grupo: 'Marketing (Liame)',
    titulo: 'O Liame parou de mandar o resumo',
    descricao: 'Oito dias sem resumo, com a permissão liberada. Os números do marketing ficam velhos até voltar.',
    padrao: regra(['presidente', 'dms']),
    jaFunciona: true,
  },
  // Frente 1 da contratação (o protótipo, "Pré-entrevista" bloco 5): ao gerente da loja, sem telefone nem endereço. Os dois
  // dos candidatos levam o nome da pessoa: só o WhatsApp do presidente e do gerente (com "Candidatos" nas permissões).
  {
    tipo: 'pre_entrevista_concluida',
    grupo: 'Pessoas e ponto',
    titulo: 'Pré-entrevista concluída',
    descricao: `Um candidato terminou a pré-entrevista pelo WhatsApp: o nome, a função, o que ele quer e as pendências — nunca o telefone nem o endereço. Das ${HORA_DOS_AVISOS_DE_CANDIDATO}:00 à meia-noite da loja (o que chega de madrugada sai às ${HORA_DOS_AVISOS_DE_CANDIDATO}:00). A ficha fica em Pessoas › Candidatos.`,
    padrao: regra(['gerente']),
    jaFunciona: true,
  },
  {
    tipo: 'candidato_quer_pessoa',
    grupo: 'Pessoas e ponto',
    titulo: 'Candidato pediu para falar com uma pessoa',
    descricao: `Na pré-entrevista, ou depois da decisão para pedir a explicação. Fora da fila dos pedidos: quem responde é a gerente, pela ficha em Pessoas › Candidatos. Fica aberto até a resposta, por até ${HORAS_DO_AVISO_DE_PESSOA} horas.`,
    padrao: regra(['gerente']),
    jaFunciona: true,
  },
  {
    tipo: 'turno_em_aberto_repete',
    grupo: 'Pessoas e ponto',
    titulo: 'Turno em aberto que se repete',
    descricao: 'Um turno da Escala ficou sem ninguém por semanas seguidas. Dá para abrir uma vaga CLT pela Escala.',
    padrao: regra(['gerente']),
    jaFunciona: true,
  },
  // Frente 3 da contratação (o protótipo, aba "Convocação", seção 7): leva o nome de quem disse que pode e de quem não aceitou
  // — só o WhatsApp do presidente e do gerente (com "Admissões" nas permissões). O "se ninguém resolver" em 120 min é proposta
  // [confirmar com o dono]: o maior de `TEMPOS_DA_ESCALA`.
  {
    tipo: 'turno_sem_gente',
    grupo: 'Pessoas e ponto',
    titulo: 'Turno sem gente',
    descricao:
      'O turno oferecido que chega ao último dia de convocar sem ninguém, ou que fica sem a pessoa depois da recusa. Diz o turno, quem disse que pode e o que ainda dá para fazer.',
    padrao: regra(['gerente'], { escalaMin: 120, escalaPara: ['presidente'] }),
    jaFunciona: true,
  },
  // Vagas em ordem (CV5; protótipo `regem-campanhas-e-vagas.html`, "No celular"). Leva o primeiro nome de quem mandou a ficha: só o presidente e o gerente que
  // vê Candidatos. Comum, ligado de fábrica. A tela só o mostra com `VAGAS_EM_ORDEM` ligada.
  {
    tipo: 'vagas_fichas',
    grupo: 'Pessoas e ponto',
    titulo: 'Fichas e entrevistas das vagas',
    descricao:
      'Quando há ficha esperando resposta em uma vaga aberta, quando a pessoa escolhe o horário da entrevista e quando ela avisa que não pode ir. Os dias sem resposta mudam em Pessoas › Candidatos › Vagas abertas. O Regem não chama, não aprova e não recusa ninguém. O horário escolhido vai ao gerente da loja; ao presidente, só o de quem ele convidou, ou se a loja não tem gerente ligado.',
    padrao: regra(['presidente', 'gerente']),
    jaFunciona: true,
  },
  // C6 do AG0 (`mister-lembretes-do-trabalho.ts`; levantamento do hub, 4.40 e 4.16): só a data, sem dado novo. Nascem
  // DESLIGADOS (custo mínimo: fora das 24 horas vão pelo modelo pago da Meta). Texto fixo ("Pessoas e ponto" não é escrito).
  {
    tipo: 'det_semanal',
    grupo: 'Pessoas e ponto',
    titulo: 'Caixa do fiscal do trabalho (DET)',
    descricao:
      'Toda segunda-feira, às 9:00 da loja, lembra de olhar a caixa do Domicílio Eletrônico Trabalhista no gov.br: o que chega lá vale como lido em 15 dias, mesmo sem abrir. O Regem não abre a caixa, só lembra. Sem custo de IA. Fora das 24 horas, vai pelo modelo de utilidade da Meta, pago como os outros avisos do Mister.',
    padrao: regra(['presidente'], { ligado: false }),
    jaFunciona: true,
  },
  {
    tipo: 'consignado_do_mes',
    grupo: 'Pessoas e ponto',
    titulo: 'Repasse do consignado dos empregados',
    descricao:
      'Nos dias 10, 15 e 18, às 9:00 da loja, lembra de conferir no Portal Emprega Brasil se algum empregado tem o empréstimo consignado: a parcela descontada na folha é paga na guia do FGTS Digital até o dia 20 (antes, se não for dia útil). Sem custo de IA. Fora das 24 horas, vai pelo modelo de utilidade da Meta, pago como os outros avisos do Mister.',
    padrao: regra(['presidente'], { ligado: false }),
    jaFunciona: true,
  },
  // Parte 2 do ponto oficial (protótipo `regem-ponto-secullum.html`, "No Mister", conversas 4 e 5; PS-6 e PS-11): a Secullum
  // recusou a senha do usuário do Regem — o ponto parou de chegar. Só o presidente religa (PS-2): nasce para ele.
  {
    tipo: 'ponto_oficial_parou',
    grupo: 'Pessoas e ponto',
    titulo: 'A senha da Secullum mudou',
    descricao:
      'O ponto parou de chegar ao Regem porque a Secullum recusou a senha do usuário do Regem. Avisa uma vez; quando o presidente religa a Secullum, o aviso fecha. Só nas empresas com o ponto oficial ligado.',
    padrao: regra(['presidente']),
    jaFunciona: true,
  },
  // Saúde e segurança (SS1; o ajuste "Lembrar dos exames, treinos e equipamentos", que nasce desligado): quem liga é ele.
  {
    tipo: 'saude_lembrete',
    grupo: 'Pessoas e ponto',
    titulo: 'Exame, treino ou equipamento da equipe',
    descricao:
      'Quando o exame ou o treino de alguém chega perto da data, quando um equipamento espera a troca e quando alguém usa uma máquina sem o treino. E, da loja: o programa de riscos a rever, a nomeação da pessoa da prevenção, as ações na data e a equipe que chega perto de um tamanho que muda a regra. O que vence no mesmo dia sai junto, das 9:00 às 20:00 da loja, sem o porquê do exame. Só sai com "Lembrar dos exames, treinos e equipamentos" ligado em Configurações › Saúde e segurança, onde também se escolhe quantos dias antes. Fora das 24 horas, vai pelo modelo de utilidade da Meta, pago como os outros avisos do Mister.',
    padrao: regra(['presidente', 'gerente']),
    jaFunciona: true,
  },
  // Saúde e segurança (SS3): nasce ligado e comum. O desenho o quer obrigatório, e isso espera o sim do dono (`O_PRAZO_NAO_SE_DESLIGA`).
  {
    tipo: 'saude_acidente',
    grupo: 'Pessoas e ponto',
    titulo: 'Prazo para comunicar um acidente',
    descricao:
      'Quando alguém da equipe se machuca trabalhando e o caso é aberto em Pessoas › Saúde e segurança, na parte Acidentes. Avisa na hora; na manhã do último dia, se o contador ainda não recebeu o texto; às 17:00 desse dia, se o número da comunicação não voltou; e uma vez por semana depois do prazo, até alguém anotar o número. Nunca diz quem se machucou. O gerente só recebe com "O gerente vê os acidentes da loja dele" ligado em Configurações › Saúde e segurança. Fora das 24 horas, vai pelo modelo de utilidade da Meta, pago como os outros avisos do Mister.',
    padrao: regra(['presidente', 'gerente']),
    jaFunciona: true,
  },
  // Prazos das pessoas e gorjeta (D5). Os três nascem ligados e comuns: a pessoa pode desligar e calar, também o do último dia seguro, que
  // espera o sim do dono para virar obrigatório (DP-15; `OS_DOIS_NAO_SE_DESLIGAM`).
  {
    tipo: 'prazo_da_equipe',
    grupo: 'Pessoas e ponto',
    titulo: 'Prazos da equipe',
    descricao:
      'A experiência que acaba, o papel e o pagamento das férias, a rescisão, o afastamento que chega perto dos 15 dias, a licença do pai, o salário abaixo do piso e o reajuste. Um aviso por prazo, e de novo em cada data que chega, das 9:00 às 20:00 da loja. A gerência só recebe o que vê na tela, sem valor nenhum. Quantos dias antes, cada empresa escolhe em Pessoas › Prazos e sindicato › Ajustes. Fora das 24 horas, vai pelo modelo de utilidade da Meta, pago como os outros avisos do Mister.',
    padrao: regra(['presidente', 'gerente']),
    jaFunciona: true,
  },
  {
    tipo: 'prazo_dia_seguro',
    grupo: 'Pessoas e ponto',
    titulo: 'Último dia seguro da rescisão e das férias',
    descricao:
      'No último dia com banco para pagar uma rescisão, e no último dia para entregar o papel das férias. Perder o primeiro custa um salário a mais, para a pessoa. Perder o segundo pode levar parte das férias a sair em dobro. Fora das 24 horas, vai pelo modelo de utilidade da Meta, pago como os outros avisos do Mister.',
    padrao: regra(['presidente', 'gerente']),
    jaFunciona: true,
  },
  {
    tipo: 'gorjeta_do_mes',
    grupo: 'Pessoas e ponto',
    titulo: 'Gorjeta do mês',
    descricao:
      'A partir do dia 1º, com a conta do mês que acabou: o que entrou, o que falta acertar e, quando estiver tudo certo, o botão de fechar com o PIN. Nunca diz a parte de alguém. Vai só ao presidente. Fora das 24 horas, vai pelo modelo de utilidade da Meta, pago como os outros avisos do Mister.',
    padrao: regra(['presidente']),
    jaFunciona: true,
  },
  // Pacote do contador (P5). Os três nascem ligados e comuns: a empresa desliga, e a pessoa cala. O da loja só faz sentido a quem é gerente dela: o presidente já lê o
  // mesmo no do pacote.
  {
    tipo: 'pacote_do_mes',
    grupo: 'Documentos e dinheiro',
    titulo: 'Pacote do contador',
    descricao:
      'No começo do mês, quando o pacote do mês que fechou está montado, com o que falta e o botão de mandar com o PIN. Depois do envio: o que mudou, com a correção pronta, o recibo que não veio nem com as cobranças e o link que parou de abrir. Das 9:00 às 20:00. Vai só ao presidente. Fora das 24 horas, vai pelo modelo de utilidade da Meta, pago como os outros avisos do Mister.',
    padrao: regra(['presidente']),
    jaFunciona: true,
  },
  {
    tipo: 'pacote_escritorio',
    grupo: 'Documentos e dinheiro',
    titulo: 'O que o escritório de contabilidade escreveu ou mandou',
    descricao:
      'Quando alguém do escritório escreve uma pergunta na página do pacote, com o botão de responder, e quando manda uma guia ou os contracheques de volta. A guia não é lançada nem paga sem você conferir. Das 9:00 às 20:00. Vai só ao presidente. Fora das 24 horas, vai pelo modelo de utilidade da Meta, pago como os outros avisos do Mister.',
    padrao: regra(['presidente']),
    jaFunciona: true,
  },
  {
    tipo: 'pacote_da_loja',
    grupo: 'Pessoas e ponto',
    titulo: 'O que falta da loja para fechar o mês',
    descricao:
      'No começo do mês, o que a gerência tem de acertar antes de o pacote ir à contabilidade: a batida que faltou, o dia da volta de alguém, a contagem do estoque. Avisa uma vez, e de novo a cada "Pedir à gerência" do presidente. Nunca traz valor. Das 9:00 às 20:00. Vai só ao gerente da loja. Fora das 24 horas, vai pelo modelo de utilidade da Meta, pago como os outros avisos do Mister.',
    padrao: regra(['gerente']),
    jaFunciona: true,
  },
  // A loja certa em todos os aplicativos (AP5). Os cinco nascem ligados e comuns: a empresa desliga, e a pessoa cala. O gerente lê só o da loja dele, e nunca um valor.
  {
    tipo: 'aplicativo_loja_fechada',
    grupo: 'Na loja',
    titulo: 'Loja fechada num aplicativo na hora de abrir',
    descricao:
      'Quando a loja está fechada no iFood ou na 99 no horário em que devia estar aberta, com o botão de abrir. Nada abre sozinho. O tempo de espera se muda em Delivery › Gestão do catálogo › Arrumar nos aplicativos.',
    padrao: regra(['presidente', 'gerente']),
    jaFunciona: true,
  },
  {
    tipo: 'aplicativo_produto',
    grupo: 'Na loja',
    titulo: 'Produto à venda, pausado ou esgotado diferente nos aplicativos',
    descricao:
      'Quando um produto acabou, ou saiu de venda, e continua à venda no iFood, na 99 ou na TV, e quando ele voltou e segue pausado por lá. O botão pausa ou religa nos aplicativos. Sai com a loja aberta. Sem gerente ligado na loja, vai ao presidente.',
    padrao: regra(['gerente']),
    jaFunciona: true,
  },
  {
    tipo: 'aplicativo_diferenca',
    grupo: 'Documentos e dinheiro',
    titulo: 'Preço, foto, horário ou feriado diferente nos aplicativos',
    descricao:
      'Quando o preço, a foto, o horário ou um dia especial está diferente no iFood ou na 99. Preço e foto mudam só com o PIN; horário e feriado, só no Portal, com o passo a passo. Das 9:00 às 20:00, no horário da loja.',
    padrao: regra(['presidente']),
    jaFunciona: true,
  },
  {
    tipo: 'aplicativo_contestar',
    grupo: 'Documentos e dinheiro',
    titulo: 'Cancelamento que dá para contestar',
    descricao:
      'Quando um pedido cancelado do iFood ou da 99 ainda dá para contestar, antes de o prazo acabar, e depois, para saber se o dinheiro voltou. O Regem não contesta: mostra a prova e o texto para copiar. Das 9:00 às 20:00.',
    padrao: regra(['presidente']),
    jaFunciona: true,
  },
  {
    tipo: 'bebida_pela_internet',
    grupo: 'Documentos e dinheiro',
    titulo: 'A data da regra da bebida pela internet',
    descricao:
      'Faltando 60, 30 e 7 dias para 17/03/2027, e no próprio dia, se ainda houver bebida com álcool no cardápio digital ou produto sem a resposta. A escolha é sua, em Cadastros › Cardápio › Bebida alcoólica: sem ela, nada sai sozinho.',
    padrao: regra(['presidente']),
    jaFunciona: true,
  },
  // Avaliações com resposta e quem teve problema (RC5). Os cinco nascem ligados e comuns: a empresa desliga, e a pessoa cala. O gerente lê só o da loja dele, e
  // nunca um valor.
  {
    tipo: 'avaliacao_nova',
    grupo: 'Na loja',
    titulo: 'Avaliação esperando resposta',
    descricao:
      'Quando chega uma avaliação do iFood ou do Google com a nota que você escolheu, com a resposta escrita, e de novo na véspera do prazo. Nada é publicado sozinho: publicar pede o PIN, na página do Regem. Das 9:00 às 20:00, no horário da loja. Sem gerente ligado na loja, vai ao presidente.',
    padrao: regra(['gerente']),
    jaFunciona: true,
  },
  {
    tipo: 'avaliacao_motivo',
    grupo: 'Na loja',
    titulo: 'O mesmo motivo em várias avaliações',
    descricao:
      'Quando três ou mais avaliações reclamam da mesma coisa, com a ideia para a cozinha. O recado a quem cuida da loja só vai se o presidente mandar, e no dia combinado o Mister conta como ficou. Das 9:00 às 20:00, no horário da loja.',
    padrao: regra(['presidente', 'gerente']),
    jaFunciona: true,
  },
  {
    tipo: 'cliente_desculpa',
    grupo: 'Na loja',
    titulo: 'Cliente que teve problema e espera a desculpa',
    descricao:
      'Quando um problema foi confirmado e ninguém respondeu ao cliente, com a mensagem pronta, e de novo na véspera do prazo. Nada sai sozinho, e o brinde pede o PIN. O que a gerência pedir ao presidente vai a ele. Das 9:00 às 20:00, no horário da loja.',
    padrao: regra(['gerente']),
    jaFunciona: true,
  },
  {
    tipo: 'desculpa_limite',
    grupo: 'Documentos e dinheiro',
    titulo: 'Limite dos brindes acabando',
    descricao:
      'Uma vez por mês, quando sobra menos do que um problema pode custar. Sem limite, sai só o pedido de desculpa, sem brinde. O limite se muda com o PIN, em Atendimento › Mais › Quem teve problema.',
    padrao: regra(['presidente']),
    jaFunciona: true,
  },
  {
    tipo: 'avaliacao_semana',
    grupo: 'Documentos e dinheiro',
    titulo: 'Resumo semanal das avaliações',
    descricao:
      'Às segundas, a partir das 8:30: quantas avaliações chegaram, o que falta responder, quem deu brinde e quem voltou a pedir. Também se desliga em Delivery › Avaliações › Ajustes.',
    padrao: regra(['presidente']),
    jaFunciona: true,
  },
  // AG5 do plano do ecossistema de agentes: as duas fontes do dia que a loja já grava (`mister-rotina-da-loja.ts`). Nascem
  // DESLIGADAS e vão só ao WhatsApp do presidente e do gerente da loja (`DESTINOS_DA_ROTINA`).
  {
    tipo: 'venda_abaixo',
    grupo: 'Na loja',
    titulo: 'Venda bem abaixo do normal',
    descricao:
      'A cada meia hora, das 8:00 à meia-noite, compara quantas vendas a loja fez hoje com o mesmo dia da semana, até a mesma hora, nas últimas 6 semanas. Avisa uma vez no dia, quando está na metade ou menos. Não compara em feriado nacional, em dia especial da loja nem com o computador do Regem na loja sem sinal. Diz quantas vendas, nunca o valor em reais. Fora das 24 horas, vai pelo modelo de utilidade da Meta, pago como os outros avisos do Mister.',
    padrao: regra(['presidente'], { ligado: false }),
    jaFunciona: true,
  },
  {
    tipo: 'caixa_repete',
    grupo: 'Documentos e dinheiro',
    titulo: 'Fechamento de caixa que se repete',
    descricao:
      'Avisa quando um caixa fecha sem o valor contado em 3 dos últimos 5 fechamentos, ou com diferença acima do limite da loja em 4 dos últimos 10. Uma vez a cada 30 dias por caixa, das 10:00 às 20:00. Não diz valor em reais nem quem fechou. Sem custo de IA. Fora das 24 horas, vai pelo modelo de utilidade da Meta, pago como os outros avisos do Mister.',
    padrao: regra(['presidente'], { ligado: false }),
    jaFunciona: true,
  },
  // Vencimentos, fase V1 (protótipo `regem-vencimentos.html`, VD-2 e VD-4): o último dia seguro de um papel guardado em
  // Vencimentos. Só pelo WhatsApp do presidente e do gerente da loja (`DESTINOS_DO_VENCIMENTO`); o gerente nunca recebe o
  // de contrato, seguro, auto de infração e papel de sócio (`vencimentoPodeIrA`). Texto fixo, sem IA.
  {
    tipo: 'vencimento_da_lei',
    grupo: 'Documentos e dinheiro',
    titulo: 'Último dia seguro de licença, taxa, segurança contra incêndio ou pedido de dados',
    descricao:
      'No último dia seguro do papel (a data do papel menos a folga para resolver), a partir das 9:00 da loja, e mais uma vez se a data do papel passar sem a baixa. Aviso obrigatório: não desliga. Fecha quando alguém dá baixa com o comprovante em Vencimentos. O do pedido de dados vai só ao presidente, sem o nome de quem pediu, e lembra no último dia da lei.',
    padrao: regra(['presidente', 'gerente']),
    jaFunciona: true,
  },
  {
    tipo: 'vencimento_dia_seguro',
    grupo: 'Documentos e dinheiro',
    titulo: 'Último dia seguro dos outros papéis',
    descricao:
      'Higiene, contratos, seguros e os outros papéis guardados em Vencimentos: no último dia seguro, a partir das 9:00 da loja, e mais uma vez se a data do papel passar sem a baixa. Contrato, seguro, auto de infração e papel de sócio vão só ao presidente.',
    padrao: regra(['presidente', 'gerente']),
    jaFunciona: true,
  },
  // Manutenção preventiva, fase M1. Texto fixo, sem IA. Quem liga é a loja, no ajuste da área: aqui nasce ligado e não avisa nada sozinho.
  {
    tipo: 'manutencao_na_hora',
    grupo: 'Na loja',
    titulo: 'Manutenção na hora ou atrasada',
    descricao:
      'Quando chega a hora de uma limpeza ou revisão da agenda de Manutenção, e de novo se atrasar. Um aviso por serviço, até 3 novos por dia em cada loja, das 9h às 21h. Só nas lojas com "Lembrar da manutenção de cada aparelho" ligado, em Configurações › Manutenção.',
    padrao: regra(['presidente', 'gerente']),
    jaFunciona: true,
  },
  // Manutenção preventiva, fase M4: três avisos comuns, com texto fixo e sem IA. Só avisam a loja que usa a parte.
  {
    tipo: 'manutencao_luz',
    grupo: 'Na loja',
    titulo: 'Queda de luz e prazo da distribuidora',
    descricao:
      'Depois de uma queda, a pergunta se algum aparelho parou, só nas lojas com "Perguntar se algum aparelho parou" ligado, em Configurações › Manutenção: na hora, com a loja aberta. E os prazos do aparelho que queimou: o pedido que falta fazer, o dia da vistoria, ninguém veio e a resposta que não chegou. Um aviso por situação, sem lembrete.',
    padrao: regra(['presidente', 'gerente']),
    jaFunciona: true,
  },
  {
    tipo: 'manutencao_orcamento',
    grupo: 'Na loja',
    titulo: 'Orçamento da manutenção',
    descricao:
      'Os preços que chegaram, a resposta que falta anotar, quem não respondeu no prazo e a véspera do dia marcado. Um aviso por situação, das 9h às 21h. O preço só vai a quem vê quanto custou.',
    padrao: regra(['presidente', 'gerente']),
    jaFunciona: true,
  },
  {
    tipo: 'manutencao_conta',
    grupo: 'Na loja',
    titulo: 'Consertar ou trocar um aparelho',
    descricao:
      'Quando os consertos de 2 anos chegam ao limite marcado em "Mostrar a conta quando os consertos passarem de", em Configurações › Manutenção. Mostra a conta, e quem decide é você.',
    padrao: regra(['presidente']),
    jaFunciona: true,
  },
  // Segurança dos alimentos, fase S5. Texto fixo, sem IA, e nenhum dá a comida por boa nem por ruim. O desenho traz o recolhido e o "passou
  // mal" com o cadeado: aqui nascem ligados e comuns, e virar obrigatório espera o sim do dono (`mister-avisos-cozinha.ts`).
  {
    tipo: 'cozinha_medida',
    grupo: 'Na loja',
    titulo: 'Medida da cozinha fora da faixa, ou que ninguém fez',
    descricao:
      'Quando uma medida sai da faixa, quando chega a hora de medir de novo e, uma vez por dia, enquanto ela continuar fora. E quando ninguém fez a medida de uma hora, até 3 avisos por dia em cada loja. Quem fez a medida não recebe o aviso dela. Só nas lojas com "Pedir as medidas" ligado em Configurações › Cozinha e alimentos.',
    padrao: regra(['gerente']),
    jaFunciona: true,
  },
  {
    tipo: 'cozinha_recolhido',
    grupo: 'Na loja',
    titulo: 'Produto recolhido que a loja comprou',
    descricao:
      'Quando um produto que a loja comprou entra na lista de recolhimento da Anvisa, com o dia da compra e o que ainda deve ter no estoque. Até 3 por dia em cada loja, das 7:30 às 21:00. Fecha quando alguém confere o lote em Estoque › Validades › Recolhidos. Só nas lojas com "Ler a lista da Anvisa todo dia" ligado em Configurações › Cozinha e alimentos.',
    padrao: regra(['presidente', 'gerente']),
    jaFunciona: true,
  },
  {
    tipo: 'cozinha_passou_mal',
    grupo: 'Na loja',
    titulo: 'Cliente que passou mal',
    descricao:
      'Quando um cliente escreve que passou mal, a qualquer hora, com o que o Regem já juntou do pedido dele. Quem o Atendimento já chamou não recebe de novo. Se mais de uma pessoa passar mal, um aviso diz para tratar como surto. E, meia hora antes, a hora em que a loja ficou de voltar a falar com o cliente. O Mister não responde ao cliente nem fala com a Vigilância.',
    padrao: regra(['presidente', 'gerente']),
    jaFunciona: true,
  },
  {
    tipo: 'cozinha_regra_nova',
    grupo: 'Na loja',
    titulo: 'Regra nova da cozinha no seu estado',
    descricao:
      'Quanto falta para a regra nova do seu estado valer e o que cada loja ainda tem de resolver: faltando 60, 30, 14, 7, 3 e 1 dia, e no dia em que ela começa, das 9:00 às 20:00. Fecha quando não falta mais nada. Só nos estados com regra própria que o Regem conhece.',
    padrao: regra(['presidente']),
    jaFunciona: true,
  },
  {
    tipo: 'cozinha_cadastro',
    grupo: 'Na loja',
    titulo: 'Etiqueta com prazo maior que a regra, e prato sem informação',
    descricao:
      'Uma vez por semana, a etiqueta de validade que sai com mais dias do que a regra deixa, com o botão de mudar o prazo. Nos outros dias, um prato que ninguém informou o que tem. No máximo um aviso por dia em toda a empresa, das 11:00 às 20:00. O prato continua à venda, como "não informado".',
    padrao: regra(['gerente']),
    jaFunciona: true,
  },
  // Notas de compra pela SEFAZ, fase N3 (protótipo `regem-notas-de-compra-sefaz.html`, NS-4 a NS-8): só com a busca das notas
  // ligada na loja. Responder à SEFAZ é do presidente, sempre com o PIN de aprovação; texto fixo, sem IA.
  {
    tipo: 'nota_compra_prontas',
    grupo: 'Documentos e dinheiro',
    titulo: 'Notas de compra que bateram com o pedido',
    descricao:
      'As notas que a SEFAZ entregou e que bateram com o pedido e com o que chegou: um aviso por dia, a partir das 9:00 da loja, com "Confirmar" (pede o PIN de aprovação), "Agora não" (volta no último dia seguro) e "Ver as notas". Também quando o gerente pede para avisar. Só ao presidente: responder à SEFAZ é dele.',
    padrao: regra(['presidente']),
    jaFunciona: true,
  },
  {
    tipo: 'nota_compra_diferenca',
    grupo: 'Documentos e dinheiro',
    titulo: 'Nota de compra que cobra mais do que chegou',
    descricao:
      'A nota que cobra mais do que o recebimento conferiu: uma pergunta por nota, das 9:00 às 21:00 da loja — "Contei errado" ou "Não chegou". A resposta fica anotada, e o "Não chegou" vai ao presidente antes de ele responder à SEFAZ. Não diz valor em reais.',
    padrao: regra(['gerente']),
    jaFunciona: true,
  },
  {
    tipo: 'nota_compra_faltou',
    grupo: 'Documentos e dinheiro',
    titulo: 'Recado do gerente sobre uma nota de compra',
    descricao:
      'Quando o gerente responde "Não chegou" a uma nota de compra, para o presidente falar com o fornecedor antes de confirmar; e quando ele toca em "Avisar o presidente" numa nota que ainda não bateu.',
    padrao: regra(['presidente']),
    jaFunciona: true,
  },
  {
    tipo: 'nota_compra_desconhecido',
    grupo: 'Documentos e dinheiro',
    titulo: 'Nota de compra de um fornecedor fora do cadastro',
    descricao:
      'A nota de um fornecedor que não está em Cadastros › Fornecedores: "Conheço" ou "Não conheço" (o motivo e o PIN de aprovação). Uma pergunta por nota, das 9:00 às 21:00 da loja. O recado que o fornecedor escreve na nota é dado: o Mister não segue recado de nota.',
    padrao: regra(['presidente']),
    jaFunciona: true,
  },
  {
    tipo: 'nota_compra_dia_seguro',
    grupo: 'Documentos e dinheiro',
    titulo: 'Último dia seguro para responder a uma nota de compra',
    descricao:
      'No último dia seguro para responder à SEFAZ (o prazo menos a folga), a partir das 9:00 da loja, e um lembrete 6 horas depois. As notas do mesmo dia vão num aviso só por loja. Aviso obrigatório: não desliga. O gerente da loja recebe sem os botões de responder. Fecha quando as notas são respondidas.',
    padrao: regra(['presidente', 'gerente']),
    jaFunciona: true,
  },
  // Contas a pagar, fase C3 (protótipo `regem-contas-a-pagar.html`, Ajustes › Avisos; CB-6 a CB-10 e CB-13). Texto fixo, sem IA. A
  // tela só os mostra com `CONTAS_CONFERIDAS` ligada (`tiposNaTela`).
  {
    tipo: 'conta_aviso_de_corte',
    grupo: 'Documentos e dinheiro',
    titulo: 'Aviso de corte da luz, da água, do gás ou da internet',
    descricao: 'Quando alguém manda a foto de um aviso de corte, e de novo no último dia seguro para pagar. Vai ao presidente e ao gerente da loja. Aviso obrigatório: não desliga.',
    padrao: regra(['presidente', 'gerente']),
    jaFunciona: true,
  },
  {
    tipo: 'conta_fornecedor_mudou',
    grupo: 'Documentos e dinheiro',
    titulo: 'A conta de um fornecedor mudou',
    descricao: 'Quando alguém muda o CNPJ, a conta do banco ou a chave Pix de um fornecedor. Vai a todo presidente e ao gerente da loja. Aviso obrigatório: não desliga.',
    padrao: regra(['presidente', 'gerente']),
    jaFunciona: true,
  },
  {
    tipo: 'conta_segurada',
    grupo: 'Documentos e dinheiro',
    titulo: 'Conta segurada por suspeita',
    descricao: 'Na hora em que quem recebe não confere com o cadastro do fornecedor, com o motivo. Vai só ao presidente, que é quem libera.',
    padrao: regra(['presidente']),
    jaFunciona: true,
  },
  {
    tipo: 'conta_fornecedor_pediu',
    grupo: 'Documentos e dinheiro',
    titulo: 'Pediram para mudar a conta de um fornecedor',
    descricao: 'Quando o gerente conta que chegou um pedido desses. Nada muda, e o número que veio não é guardado. Vai só ao presidente.',
    padrao: regra(['presidente']),
    jaFunciona: true,
  },
  {
    tipo: 'conta_nao_chegou',
    grupo: 'Documentos e dinheiro',
    titulo: 'Conta de todo mês que não chegou',
    descricao: 'Três dias depois do dia em que ela costuma chegar, às 9h da loja, e de novo a cada 6 dias, até ela chegar ou alguém dizer que não vem mais.',
    padrao: regra(['presidente', 'gerente']),
    jaFunciona: true,
  },
  {
    tipo: 'conta_no_extrato',
    grupo: 'Documentos e dinheiro',
    titulo: 'O pagamento apareceu no extrato',
    descricao: 'Quando entra um extrato com o pagamento de uma conta que espera o comprovante. Um toque dá a baixa. Vai só ao presidente.',
    padrao: regra(['presidente']),
    jaFunciona: true,
  },
  {
    tipo: 'conta_golpe_do_pix',
    grupo: 'Documentos e dinheiro',
    titulo: 'Devolução de um Pix que foi para a pessoa errada',
    descricao: 'De 5 em 5 dias, até o banco responder ou passar o prazo de 80 dias. Só quando o presidente conta o caso ao Mister.',
    padrao: regra(['presidente']),
    jaFunciona: true,
  },
  {
    tipo: 'papel_mandado',
    grupo: 'Documentos e dinheiro',
    titulo: 'Papel que o gerente mandou a você',
    descricao: 'Auto de infração, contrato, seguro ou papel de sócio, um minuto depois de chegar, já lido. Lembra no dia seguinte, no último dia seguro e no dia do prazo. Vai só ao presidente.',
    padrao: regra(['presidente']),
    jaFunciona: true,
  },
  {
    tipo: 'consumo_fora_do_normal',
    grupo: 'Documentos e dinheiro',
    titulo: 'Consumo de luz, água ou gás fora do normal',
    descricao: 'Quando a conta do mês sobe por dia mais do que o ajuste de Vencimentos, com a conta à mostra e o que olhar. Um aviso por conta, e não a quem guardou a conta.',
    padrao: regra(['presidente', 'gerente']),
    jaFunciona: true,
  },
  // Dados pessoais da loja (CD1, CD-13): sem o nome de quem pediu, das 9h às 20h da loja. Texto fixo, sem IA.
  {
    tipo: 'dados_parte_da_loja',
    grupo: 'Documentos e dinheiro',
    titulo: 'Pedido de dados que espera a gerência',
    descricao:
      'Quando alguém pede os dados, ou uma gravação da câmera, e falta a parte da loja: ver o documento da pessoa ou separar o trecho. Das 9:00 às 20:00 da loja, sem o nome de quem pediu. Não vai quando foi a gerência que anotou o pedido, e vai de novo quando o presidente toca em "Lembrar".',
    padrao: regra(['gerente']),
    jaFunciona: true,
  },
  {
    tipo: 'dados_pedido_pronto',
    grupo: 'Documentos e dinheiro',
    titulo: 'Pedido de dados pronto para o presidente',
    descricao: 'Quando a loja conferiu quem é, ou separou a gravação, e só falta você. Das 9:00 às 20:00 da loja, sem o nome de quem pediu. Vai só ao presidente.',
    padrao: regra(['presidente']),
    jaFunciona: true,
  },
  // Dados e câmeras, CD2 e CD3 (`mister-avisos-dos-casos.ts`). Comuns: "Sempre avisa" no caso de vazamento espera o sim do dono.
  {
    tipo: 'dados_caso',
    grupo: 'Documentos e dinheiro',
    titulo: 'Sumiu um aparelho ou vazou um dado',
    descricao:
      'Quando alguém da loja abre um caso: celular ou computador que sumiu, WhatsApp clonado, dado com a pessoa errada. Chega na hora, de dia ou de noite (no seu horário de ficar quieto, logo depois dele), e volta às 9:00 da manhã seguinte, do último dia seguro e do último dia de avisar as pessoas e a ANPD. Sem o nome de ninguém. Vai só ao presidente.',
    padrao: regra(['presidente']),
    jaFunciona: true,
  },
  {
    tipo: 'dados_cameras',
    grupo: 'Documentos e dinheiro',
    titulo: 'Conferir as câmeras da loja',
    descricao:
      'Pergunta se as câmeras, a placa e quem vê as imagens ainda são os mesmos, de tantos em tantos meses: quantos, você escolhe em Configurações › Dados e câmeras. Se o gerente não cuida das câmeras da loja dele, vai ao presidente.',
    padrao: regra(['gerente']),
    jaFunciona: true,
  },
  {
    tipo: 'dados_folha',
    grupo: 'Documentos e dinheiro',
    titulo: 'Conferir a folha do que a loja guarda',
    descricao: 'Uma vez por ano, quinze dias antes do dia de conferir de novo a folha de Configurações › Dados e câmeras. Vai só ao presidente.',
    padrao: regra(['presidente']),
    jaFunciona: true,
  },
  // Quando o fiscal chega (QF1 e QF2; QF-1, QF-8 e QF-14). Texto fixo, sem IA. A tela só os mostra com `FISCALIZACAO` ligada.
  {
    tipo: 'fiscal_na_loja',
    grupo: 'Documentos e dinheiro',
    titulo: 'O fiscal chegou à loja',
    descricao:
      'Quando alguém da loja toca em "O fiscal está aqui": quem veio, em qual loja e a que horas, em até um minuto. Lembra no dia seguinte se ninguém disse como a visita terminou. Vai só ao presidente.',
    padrao: regra(['presidente']),
    jaFunciona: true,
  },
  {
    tipo: 'papel_do_fiscal',
    grupo: 'Documentos e dinheiro',
    titulo: 'Papel do fiscal que espera o presidente',
    descricao:
      'A cada 30 dias depois da defesa entregue, pergunta se a decisão chegou. O papel que a loja manda entra aqui só quando a leitura de papéis está desligada. Vai só ao presidente.',
    padrao: regra(['presidente']),
    jaFunciona: true,
  },
  // Conciliação, fase CN5 (protótipo `regem-conciliacao.html`, "No celular" e Ajustes; CN-10 a CN-12). Texto fixo, sem IA. A tela só os
  // mostra com `CONCILIACAO` ligada; os dias de espera, o valor mínimo e o dia de lembrar são os da conciliação.
  {
    tipo: 'conciliacao_nao_caiu',
    grupo: 'Documentos e dinheiro',
    titulo: 'Repasse ou recebimento que não caiu',
    descricao:
      'Quando o extrato já passou do dia previsto e dos dias de espera, e o dinheiro não está nele. Um aviso por recebimento, até 5 novos por dia. Os dias e o valor mínimo mudam em Financeiro › Banco e repasses › Ajustes.',
    padrao: regra(['presidente']),
    jaFunciona: true,
  },
  {
    tipo: 'conciliacao_taxa',
    grupo: 'Documentos e dinheiro',
    titulo: 'Taxa acima do combinado',
    descricao: 'Quando quem paga a loja cobra mais do que o combinado: quanto foi a mais, e em quais vendas. O valor mínimo muda em Financeiro › Banco e repasses › Ajustes.',
    padrao: regra(['presidente']),
    jaFunciona: true,
  },
  {
    tipo: 'conciliacao_golpe',
    grupo: 'Documentos e dinheiro',
    titulo: 'Pix de cliente devolvido por suspeita de golpe',
    descricao: 'Quando o Pix de um pedido é devolvido porque quem pagou disse que foi golpe, com o prazo para contestar. E de novo dez dias antes de o prazo acabar.',
    padrao: regra(['presidente']),
    jaFunciona: true,
  },
  {
    tipo: 'conciliacao_retido',
    grupo: 'Documentos e dinheiro',
    titulo: 'Repasse retido',
    descricao: 'Quando quem paga a loja informa que segurou um repasse, com o motivo informado e a pergunta se você reconhece o contrato. Aviso obrigatório: não desliga.',
    padrao: regra(['presidente']),
    jaFunciona: true,
  },
  {
    tipo: 'conciliacao_mes',
    grupo: 'Documentos e dinheiro',
    titulo: 'O mês bateu com o extrato',
    descricao: 'Quando o extrato cobre o mês inteiro e nada pede você, com o botão para fechar o mês com o PIN. E de novo no dia de lembrar, em Financeiro › Banco e repasses › Ajustes.',
    padrao: regra(['presidente']),
    jaFunciona: true,
  },
  {
    tipo: 'conciliacao_lembrete',
    grupo: 'Documentos e dinheiro',
    titulo: 'Lembrete do extrato e do mês em aberto',
    descricao: 'Quando o extrato do banco ficou para trás, quando o mês já coberto por ele ainda tem recebimento esperando você, e quando a gerência pergunta dos repasses e pede para avisar você. Os dias mudam em Financeiro › Banco e repasses › Ajustes.',
    padrao: regra(['presidente']),
    jaFunciona: true,
  },
  // Agenda de impostos e obrigações, fase O3 (protótipo `regem-agenda-obrigacoes.html`; AO-3, AO-8 a AO-11 e AO-15). Só ao presidente, em
  // texto fixo, sem IA. A tela só os mostra com `AGENDA_OBRIGACOES` ligada; quantos dias antes se escolhe nos ajustes da própria agenda.
  {
    tipo: 'obrigacao_dia_seguro',
    grupo: 'Documentos e dinheiro',
    titulo: 'Último dia seguro de imposto, FGTS, salário ou 13º',
    descricao:
      'No último dia com banco antes do vencimento, a partir das 9:00 da loja, se não consta o pagamento. Sem a guia, um dia com banco antes. Uma vez por obrigação, só ao presidente. Aviso obrigatório: não desliga.',
    padrao: regra(['presidente']),
    jaFunciona: true,
  },
  {
    tipo: 'obrigacao_sem_guia',
    grupo: 'Documentos e dinheiro',
    titulo: 'A guia que não chegou',
    descricao:
      'Quando passa o dia em que ela costuma chegar, e de novo a cada tantos dias úteis, até o último dia seguro. Com o seu toque, o Mister pergunta ao contador. Só ao presidente.',
    padrao: regra(['presidente']),
    jaFunciona: true,
  },
  {
    tipo: 'obrigacao_vence',
    grupo: 'Documentos e dinheiro',
    titulo: 'Imposto, FGTS, salário ou 13º perto de vencer',
    descricao:
      'Nos dias escolhidos nos ajustes da agenda, com a guia ou com o total da folha e se o caixa cobre. Da guia já lançada, quem avisa é Contas a pagar. Só ao presidente.',
    padrao: regra(['presidente']),
    jaFunciona: true,
  },
  {
    tipo: 'obrigacao_declaracao',
    grupo: 'Documentos e dinheiro',
    titulo: 'Declaração sem o recibo do contador',
    descricao: 'No dia seguinte ao prazo, uma vez, se ninguém juntou o recibo da entrega. Só ao presidente.',
    padrao: regra(['presidente']),
    jaFunciona: true,
  },
  {
    tipo: 'obrigacao_janela',
    grupo: 'Documentos e dinheiro',
    titulo: 'Janela de escolha do Simples',
    descricao:
      'Quando a janela abre, ou no mês anterior, e dez dias antes de fechar, com as perguntas para o contador. A do IBS e da CBS sai pelo Fiscal, com a conta da loja, quando ele está ligado. Só ao presidente.',
    padrao: regra(['presidente']),
    jaFunciona: true,
  },
  {
    tipo: 'obrigacao_caixa',
    grupo: 'Documentos e dinheiro',
    titulo: 'O caixa que não cobre a folha ou uma conta',
    descricao: 'Quando a conta dos próximos dias fica negativa, com o dia e quanto falta. No máximo uma vez por semana. Só ao presidente.',
    padrao: regra(['presidente']),
    jaFunciona: true,
  },
  {
    tipo: 'obrigacao_decimo',
    grupo: 'Documentos e dinheiro',
    titulo: 'Quanto guardar para o 13º',
    descricao: 'Todo dia 5, quanto separar no mês. Em setembro a conta é refeita com a folha de agosto. Só ao presidente.',
    padrao: regra(['presidente']),
    jaFunciona: true,
  },
  {
    tipo: 'obrigacao_pedido',
    grupo: 'Documentos e dinheiro',
    titulo: 'O gerente pediu para você olhar uma obrigação',
    descricao: 'Quando ele toca em "Avisar o presidente" na agenda da loja dele. Só ao presidente.',
    padrao: regra(['presidente']),
    jaFunciona: true,
  },
  // Caixa dos próximos dias (CX-5; protótipo `regem-caixa-e-contratos.html`, Ajustes). Texto fixo, sem IA, só ao presidente, ligado de fábrica e
  // comum: não é dos que não se desligam. A tela só o mostra com `CAIXA_90_DIAS` ligada.
  {
    tipo: 'caixa_dias',
    grupo: 'Documentos e dinheiro',
    titulo: 'Caixa dos próximos dias',
    descricao:
      'Alguns dias antes de o dinheiro faltar no caixa, e de novo se piorar, com o dia, o motivo e o que resolve. Também o juro do limite da conta, uma vez por mês, e a hora de olhar o Registrato. Quantos dias antes e a partir de quanto mudam em Financeiro › Contas a pagar › Caixa dos próximos dias. Só ao presidente.',
    padrao: regra(['presidente']),
    jaFunciona: true,
  },
  // Contratos da loja (CX-11; protótipo `regem-caixa-e-contratos.html`, "No celular"). Texto fixo, sem IA, ligados de fábrica e comuns: não são dos que não
  // se desligam. A tela só os mostra com `CONTRATOS_DA_LOJA` ligada.
  {
    tipo: 'aluguel_prazo',
    grupo: 'Documentos e dinheiro',
    titulo: 'Aluguel: o prazo da renovação',
    descricao:
      'Quando faltam 18, 13 e 12 meses para o contrato do aluguel acabar, toda semana no último mês do prazo da lei, e quando ele vence. Depois do prazo, o direito de renovar pode ter passado: quem diz é o advogado. Só ao presidente.',
    padrao: regra(['presidente']),
    jaFunciona: true,
  },
  {
    tipo: 'contrato_data',
    grupo: 'Documentos e dinheiro',
    titulo: 'Contratos: a data que chega',
    descricao:
      'O seguro, a internet, os serviços, a marca, o que é emprestado e a proposta para responder, antes de cada data e quando ela passa. Também o certificado da segurança, o boleto do mês do reajuste do aluguel e o recado que ninguém respondeu. Quantos dias antes muda em Vencimentos › Contratos › Ajustes. O gerente recebe só o da loja dele que não tem valor.',
    padrao: regra(['presidente', 'gerente']),
    jaFunciona: true,
  },
  // Regras do salão e treino da equipe (ST5; protótipo `regem-salao-e-treino.html`, "No celular" e "Ajustes"). Texto fixo, sem IA, ligados de fábrica e comuns:
  // nenhum é obrigatório (`mister-avisos-salao.ts`). A tela só os mostra com `REGRAS_DO_SALAO` ligada, e o da aula, com `TREINO_DA_EQUIPE`.
  {
    tipo: 'salao_show',
    grupo: 'Salão e treinos',
    titulo: 'Noite de show: o que falta',
    descricao:
      'Na véspera, e de novo 2 horas antes de abrir, o que falta: a placa, quem conta as pessoas na porta e a hora sem ninguém com o curso que a lei pede. Na véspera ou 2 dias antes, como estiver em Checklist & registros › Salão › Ajustes.',
    padrao: regra(['presidente', 'gerente']),
    jaFunciona: true,
  },
  {
    tipo: 'salao_cobrancas',
    grupo: 'Salão e treinos',
    titulo: 'Cobranças para conferir',
    descricao:
      'As contas em que apareceu algo que a regra não deixa cobrar: taxa no balcão, multa de comanda, couvert sem show e consumação mínima. Toda segunda ou todo dia, como estiver em Checklist & registros › Salão › Ajustes. Sem dizer quem lançou. O Mister nunca mexe na conta.',
    padrao: regra(['presidente', 'gerente']),
    jaFunciona: true,
  },
  {
    tipo: 'salao_som',
    grupo: 'Salão e treinos',
    titulo: 'O vizinho reclamou do som',
    descricao: 'No dia seguinte: a hora da reclamação, a que horas o som baixou e quantas foram em 30 dias. Só ao presidente.',
    padrao: regra(['presidente']),
    jaFunciona: true,
  },
  {
    tipo: 'salao_curso',
    grupo: 'Salão e treinos',
    titulo: 'Curso de ajuda à mulher em risco',
    descricao:
      'Quando o curso de alguém está perto de vencer, quando vence, e quando a escala da semana tem uma hora sem ninguém com ele. Só nas cidades em que a lei pede. Quantos dias antes muda em Checklist & registros › Salão › Ajustes.',
    padrao: regra(['presidente', 'gerente']),
    jaFunciona: true,
  },
  {
    tipo: 'aula_esperando',
    grupo: 'Salão e treinos',
    titulo: 'Aula de 2 minutos esperando você',
    descricao:
      'Quando há uma aula pronta para ler, e quando o procedimento da casa mudou e a aula ficou velha. Nenhuma aula chega à equipe antes de alguém ler e mandar.',
    padrao: regra(['presidente', 'gerente']),
    jaFunciona: true,
  },
  // As peças da pasta `pecas` (QP4, OL4, VI4 e EF4). Texto fixo, sem IA, ligados de fábrica e comuns: o nome, a frase e para onde vai estão no arquivo de
  // cada peça. A tela só os mostra com a chave dela ligada.
  ...TIPOS_DAS_PECAS.map((tipo): TipoDoAviso => {
    const { grupo, titulo, descricao, deFabrica, parametro } = avisoDaPeca(tipo);
    return { tipo, grupo, titulo, descricao, padrao: regra([...deFabrica], parametro ? { parametro: parametro.deFabrica } : {}), jaFunciona: true };
  }),
  // O teto das campanhas (CV-3; protótipo `regem-campanhas-e-vagas.html`). Texto fixo, sem IA, só ao presidente, ligado de fábrica e comum. A tela
  // só o mostra com `CAMPANHAS_COM_TETO` ligada.
  {
    tipo: 'campanhas_teto',
    grupo: 'Documentos e dinheiro',
    titulo: 'O teto das campanhas chegou',
    descricao:
      'Quando as mensagens do mês chegam ao teto que você escolheu, e nenhuma campanha nem automática sai mais até o dia 1º. Uma vez por teto. O teto muda em Delivery › Marketing › Propostas. Só ao presidente.',
    padrao: regra(['presidente']),
    jaFunciona: true,
  },
  {
    tipo: 'campanha_proposta',
    grupo: 'Documentos e dinheiro',
    titulo: 'Campanha esperando você',
    descricao:
      'Quando o Regem monta uma campanha, ou o gerente pede uma, com o motivo, para quantas pessoas e quanto custa. Uma vez por campanha. Nada sai sem você escrever "enviar" e o número, e pôr o PIN. Só ao presidente.',
    padrao: regra(['presidente']),
    jaFunciona: true,
  },
  {
    tipo: 'anuncio_verba',
    grupo: 'Documentos e dinheiro',
    titulo: 'A verba do anúncio acaba antes',
    descricao:
      'Quando a verba de um anúncio pago acaba antes do dia marcado, com quanto custou cada pedido. Os números vêm do Liame. Uma vez por anúncio. Quem muda o anúncio é você, no Liame. Só ao presidente.',
    padrao: regra(['presidente']),
    jaFunciona: true,
  },
  // Certidões e caixas do governo, fase G3 (protótipo `regem-certidoes-e-caixas.html`, "No celular"; CG-12 e CG-13). Texto fixo, sem IA, só
  // ao presidente, e nenhum obrigatório. A tela só os mostra com `CERTIDOES_E_CAIXAS` ligada.
  {
    tipo: 'governo_certidao',
    grupo: 'Documentos e dinheiro',
    titulo: 'Certidões da empresa',
    descricao:
      'Quando uma certidão falta, vence, chega ao último dia seguro ou não saiu, e mais cedo quando alguém vai pedir ela valendo. Também quando a gerência pede uma. Um aviso por certidão, até 3 novos por dia. A folga de cada uma muda em Vencimentos › Caixas do governo › Ajustes.',
    padrao: regra(['presidente']),
    jaFunciona: true,
  },
  {
    tipo: 'governo_caixa',
    grupo: 'Documentos e dinheiro',
    titulo: 'Caixas do governo e relatório do Banco Central',
    descricao:
      'Quando ninguém marca que olhou a caixa da Receita, do Simples ou do Ministério do Trabalho, quando falta alguém abrir uma mensagem, antes do prazo que você anotou, e na hora do relatório do Banco Central. O Mister não abre a caixa nem vê dentro dela: só sabe pelo "Já olhei".',
    padrao: regra(['presidente']),
    jaFunciona: true,
  },
  {
    tipo: 'governo_justica',
    grupo: 'Documentos e dinheiro',
    titulo: 'Caixa da Justiça e Diário da Justiça',
    descricao:
      'Quando ninguém marca que olhou a caixa da Justiça, quando o Diário traz o nome da empresa ou um parecido, e antes do prazo que você anotou. O Mister não abre, não responde e não manda nada a ninguém sozinho.',
    padrao: regra(['presidente']),
    jaFunciona: true,
  },
  // Compras e fornecedores (F5). Texto fixo, sem IA: a quantidade, o valor e a hora saem das telas. A tela só os mostra com `COMPRAS_PRONTAS`
  // ligada.
  {
    tipo: 'compra_pedido',
    grupo: 'Documentos e dinheiro',
    titulo: 'Pedido ao fornecedor que precisa sair hoje',
    descricao:
      'No dia em que um pedido pronto tem de sair, com o que vai nele e o que digitar para mandar. Volta uma hora antes, se ninguém mandou. E quando a gerência pede para o presidente mandar. O Mister não compra nem manda sozinho.',
    padrao: regra(['presidente', 'gerente']),
    jaFunciona: true,
  },
  {
    tipo: 'compra_preco',
    grupo: 'Documentos e dinheiro',
    titulo: 'Preço de compra que mudou',
    descricao:
      'Quando a nota de um insumo sobe mais do que o mercado, sobe aos poucos em várias notas ou vem barata demais. Até três por dia em cada loja. Os limites ficam em Configurações › Compras. O gerente só recebe se vê valores em R$.',
    padrao: regra(['presidente', 'gerente']),
    jaFunciona: true,
  },
  {
    tipo: 'compra_diferenca',
    grupo: 'Documentos e dinheiro',
    titulo: 'Entrega diferente da nota, e crédito que não veio',
    descricao:
      'Quando a entrega não bate com a nota e a cobrança já está escrita, e quando o fornecedor entrega de novo depois de prometer um crédito. Nada é cobrado antes de você conferir. Vai só ao presidente.',
    padrao: regra(['presidente']),
    jaFunciona: true,
  },
  {
    tipo: 'compra_resposta',
    grupo: 'Documentos e dinheiro',
    titulo: 'Resposta do fornecedor, ou a falta dela',
    descricao:
      'Quando ele responde a uma mensagem da loja, e quando passa do prazo sem responder. O prazo fica em Configurações › Compras. Quem liga é a pessoa: o Mister não cobra resposta sozinho.',
    padrao: regra(['presidente', 'gerente']),
    jaFunciona: true,
  },
  {
    tipo: 'compra_atraso',
    grupo: 'Documentos e dinheiro',
    titulo: 'Entrega de quem costuma atrasar',
    descricao: 'Na véspera, a partir das 17:00, com quanto ele atrasa e a hora que dá para pedir. No máximo uma vez por semana para cada fornecedor.',
    padrao: regra(['presidente', 'gerente']),
    jaFunciona: true,
  },
  {
    tipo: 'compra_licenca',
    grupo: 'Documentos e dinheiro',
    titulo: 'Licença do fornecedor que vence',
    descricao:
      'Quando faltam 30 dias para vencer a licença sanitária de quem vende alimento à loja, e outra vez se ela vencer sem a nova. Só da licença guardada em Cadastros › Fornecedores, e com "Pedir a licença" ligado em Configurações › Compras.',
    padrao: regra(['presidente', 'gerente']),
    jaFunciona: true,
  },
  // Lucro de cada prato (LP-7). Texto fixo, sem IA. A tela só o mostra com `LUCRO_DO_PRATO` ligada.
  {
    tipo: 'prato_custo',
    grupo: 'Documentos e dinheiro',
    titulo: 'Prato que ficou mais caro de fazer',
    descricao:
      'Quando a nota de compra chega e o custo de um prato sobe mais do que o limite, ou ele passa a dar prejuízo. Vai com o custo de antes, o de agora e o preço que resolve. Com o aviso do preço de compra também ligado, sai uma mensagem só. O Mister não muda preço sozinho: o botão de subir leva ao seu PIN. Vai só ao presidente.',
    padrao: regra(['presidente']),
    jaFunciona: true,
  },
  // Uma voz só (PV2c). Texto fixo, sem IA. Quem decide que o caso pede um gestor é a Central, pela régua de sempre.
  {
    tipo: 'caso_decisao',
    grupo: 'Na loja',
    titulo: 'Caso que pede a sua decisão',
    descricao:
      'A disputa do iFood, o cancelamento e o reembolso da 99 e o cancelamento pelo cardápio, com Aceitar e Recusar. Para responder, o Mister pede o seu PIN, e o limite de valor é o de "Aceitar pelo WhatsApp até", em Delivery › Configurações › Atendimento. Ligado, o aviso segue o que você pediu ao Mister: horário de ficar quieto, "não me mande isso", limite de mensagens e PARAR AVISOS. O que ficar guardado aparece em Para você. Se o Mister não puder falar com você, sai pelo número da loja, para quem também ligou o "Gerente no WhatsApp".',
    padrao: regra(['presidente', 'gerente'], { ligado: false }),
    jaFunciona: true,
  },
  {
    tipo: 'caso_sem_dono',
    grupo: 'Na loja',
    titulo: 'Caso que ninguém pegou',
    descricao:
      'O caso que passou do tempo do nível dele em Atendimento sem ninguém pegar, e a notícia de quem pegou. Ligado, segue o que você pediu ao Mister, como o aviso de cima, e sai pelo número da loja quando o Mister não puder falar com você. Os tempos de cada nível ficam nos ajustes do Atendimento.',
    padrao: regra(['presidente', 'gerente'], { ligado: false }),
    jaFunciona: true,
  },
  // As taxas, o vale e as contas de consumo (LP5). Texto fixo, sem IA, e nenhum obrigatório. A tela só os mostra com `LUCRO_DO_PRATO` ligada.
  {
    tipo: 'taxa_a_mais',
    grupo: 'Documentos e dinheiro',
    titulo: 'Taxa do vale e da maquininha',
    descricao:
      'Quando um vale desconta mais ou demora mais do que o limite, com os números e a mensagem pronta para a operadora, que só sai se você mandar. Também quando ela responde, ou passa do prazo sem responder, e quando a antecipação da maquininha está ligada. Os vales e a antecipação se desligam em Delivery › Gestão do catálogo, nos ajustes de Lucro de cada prato. Das 9:00 às 20:00. Vai só ao presidente.',
    padrao: regra(['presidente']),
    jaFunciona: true,
  },
  {
    tipo: 'consumo_subiu',
    grupo: 'Documentos e dinheiro',
    titulo: 'Conta de consumo que subiu',
    descricao:
      'Quando a conta de luz, água ou gás gasta mais por dia do que o limite, com o que dá para separar da diferença; quando a água correu com a loja fechada; e quando a internet caiu a ponto de haver desconto a pedir, ou a fidelidade dela está perto do fim. Das 9:00 às 20:00. Vai só ao presidente.',
    padrao: regra(['presidente']),
    jaFunciona: true,
  },
  {
    tipo: 'relogio_agua',
    grupo: 'Na loja',
    titulo: 'Fotos do relógio da água',
    descricao:
      'O pedido das duas fotos do relógio, uma ao fechar e outra ao abrir, para saber se a água corre com a loja fechada. Só sai quando a conta de água sobe, ou uma vez por semana, se você ligou. Nunca traz valor. A da noite sai das 16:00 às 22:00 e a da manhã, das 8:00 às 20:00. Vai ao gerente da loja.',
    padrao: regra(['gerente']),
    jaFunciona: true,
  },
];

/** Notas de compra (N3): para onde cada aviso pode ir — o que é só do presidente (`NOTAS_SO_DO_PRESIDENTE`) e o resto ao gerente também. */
const destinosDaNotaDeCompra = (tipo: TipoDeAviso): Destino[] => ((NOTAS_SO_DO_PRESIDENTE as readonly string[]).includes(tipo) ? ['presidente'] : ['presidente', 'gerente']);

/**
 * Os tipos como a tela os mostra: os das contas a pagar só com a conferência ligada, e com ela o aviso do vencimento deixa de ser só o do
 * boleto da foto e o "Já paguei" deixa de dar baixa.
 */
export function tiposNaTela(contasConferidas: boolean): TipoDoAviso[] {
  if (!contasConferidas) return TIPOS_DE_AVISO.filter((t) => !ehAvisoDasContas(t.tipo));
  return TIPOS_DE_AVISO.map((t) =>
    t.tipo === 'boleto_vencendo'
      ? { ...t, titulo: 'Conta perto de vencer', descricao: 'Toda conta lançada em Financeiro › Contas a pagar, com a linha digitável quando há. "Já paguei" para os avisos dela e espera o pagamento aparecer no extrato. Às 9h da loja.' }
      : t,
  );
}

/**
 * O aviso "a senha da Secullum mudou" (parte 2 do ponto oficial). Uma vez por EPISÓDIO: a chave leva o começo dele (a 1ª
 * recusa, `secullum_ligacao.senha_recusada_desde`) — as novas tentativas (e a suspensão na 3ª) não abrem outro; religar fecha;
 * a recusa seguinte abre outro. A frase é a 5 do plano (D-AG-85); o "como religar" fica com a IA e o mapa do Regem.
 */
export function situacaoDaSenhaDaSecullum(l: { tenantId: string; desde: string | null; credencialNaoAbre?: boolean }): Situacao {
  // A credencial guardada que não abre com a chave da DMS (a chave de segredos mudou): não foi a Secullum que recusou — a frase
  // não culpa a senha (a mesma da tela, `FRASE_O_PONTO_PAROU_SEM_CULPAR_A_SENHA`); o que fazer é o mesmo, religar.
  if (l.credencialNaoAbre)
    return {
      tenantId: l.tenantId,
      unidadeId: null,
      tipo: 'ponto_oficial_parou',
      chave: `secullum-senha:${l.desde ?? 'sem-data'}`,
      titulo: 'O ponto parou de chegar da Secullum',
      detalhe: 'Para voltar, religue informando de novo a senha do usuário da Secullum.',
      dados: { desde: l.desde, causa: 'credencial' },
    };
  return {
    tenantId: l.tenantId,
    unidadeId: null,
    tipo: 'ponto_oficial_parou',
    chave: `secullum-senha:${l.desde ?? 'sem-data'}`,
    titulo: 'O ponto parou de chegar porque a senha da Secullum mudou',
    detalhe: 'Peça a quem cuida da Secullum para religar.',
    dados: { desde: l.desde },
  };
}

/**
 * O botão que só PERGUNTA: nenhum serviço registra este prefixo na entrada do Mister, então o toque segue como uma mensagem
 * da pessoa — o título é o texto e a citação do aviso (H3) vai junto — e quem responde é a IA, com o mapa do Regem. Nada de
 * frase fixa (o Mister é IA, não roteiro). Nunca registrar um botão com este prefixo.
 */
export const PREFIXO_DA_PERGUNTA = 'perg:';

/** O "Como religar?" do aviso da senha da Secullum (conversa 5 do protótipo). Pela conexão por QR não vai: lá o botão vira
 * "1." e a resposta "1" chegaria à IA sem a citação. */
export const botoesDaSenhaDaSecullum = (): { id: string; titulo: string }[] => [{ id: `${PREFIXO_DA_PERGUNTA}religar-secullum`, titulo: 'Como religar?' }];

/**
 * A loja sem o servidor com pedido esperando (sem energia, sem internet): o pedido do iFood, da 99 e do cardápio continua entrando
 * e ninguém o vê. A pausa dos canais sai pela nuvem, então dá para pedir dali mesmo. O botão só PERGUNTA: quem prepara a pausa é a
 * IA, com o "Vou fazer" e a confirmação de sempre — nada pausa pelo toque neste botão. Vai só a quem pode pausar (o Delivery do
 * perfil) e nunca na tela da loja, que não tem como responder. Pela conexão por QR não vai, pelo mesmo motivo do "Como religar?".
 */
export const OFERTA_DA_PAUSA = 'Se a loja está sem energia ou sem internet, posso pausar os pedidos do iFood, da 99 e do cardápio digital.';
export const botoesDoServidorSemSinal = (): { id: string; titulo: string }[] => [{ id: `${PREFIXO_DA_PERGUNTA}pausar-os-canais`, titulo: 'Pausar os canais' }];

/**
 * Frente 1 da contratação: os avisos com o nome de um candidato vão só ao WhatsApp de quem pode ver os candidatos (o presidente,
 * e o gerente com "Candidatos" nas permissões) — nunca à tela da loja, ao KDS, ao Atendimento ou ao suporte da DMS. A frente 3
 * junta o "Turno sem gente": leva o nome de quem disse que pode (o gerente com "Admissões"). As vagas em ordem (CV5), o das fichas e entrevistas.
 */
export const TIPOS_DE_CANDIDATO: TipoDeAviso[] = ['pre_entrevista_concluida', 'candidato_quer_pessoa', 'turno_sem_gente', 'vagas_fichas'];
export const DESTINOS_DE_CANDIDATO: Destino[] = ['presidente', 'gerente'];
export const ehAvisoDeCandidato = (t: unknown): boolean => TIPOS_DE_CANDIDATO.includes(t as TipoDeAviso);

/**
 * PC11c: os avisos do marketing do Liame. Vão só a quem pode ver o marketing — o WhatsApp do presidente e do gerente (este só com
 * "O gerente vê o marketing da loja dele", lido a cada entrega) e o suporte da DMS (só a empresa, a loja e o título). Nada na tela
 * da loja, no KDS ou no Atendimento: ali o marketing chegaria a quem não pode vê-lo (D-PC-43).
 */
export const TIPOS_DO_MARKETING: TipoDeAviso[] = [
  'marketing_conta_desconectada',
  'marketing_publicacao_falhou',
  'marketing_aprovacao_vencendo',
  'marketing_plano_acabando',
  'marketing_liame_parou',
];
export const DESTINOS_DO_MARKETING: Destino[] = ['presidente', 'gerente', 'dms'];
export const ehAvisoDoMarketing = (t: unknown): boolean => TIPOS_DO_MARKETING.includes(t as TipoDeAviso);

/** AG5: de quanto a loja vende e de como ela fecha o caixa — só o WhatsApp do presidente e do gerente da loja. */
export const TIPOS_DA_ROTINA: TipoDeAviso[] = ['venda_abaixo', 'caixa_repete'];
export const DESTINOS_DA_ROTINA: Destino[] = ['presidente', 'gerente'];
export const ehAvisoDaRotina = (t: unknown): boolean => TIPOS_DA_ROTINA.includes(t as TipoDeAviso);

/** Os avisos de dinheiro do WhatsApp oficial: sem KDS nem caso no Atendimento, e sem "se ninguém resolver". */
export const TIPOS_DO_GASTO: TipoDeAviso[] = ['gasto_whatsapp', 'franquia_atendimento'];
export const DESTINOS_DO_GASTO: Destino[] = ['presidente', 'gerente', 'tela', 'dms'];
/** Até quantos valores o alerta de gasto aceita, e de quanto a quanto (em reais). */
export const VALORES_DO_GASTO_MAX = 10;
export const VALOR_DO_GASTO_MIN = 1;
export const VALOR_DO_GASTO_MAX = 100_000;
/** A franquia avisa quando um número passa disto (de 1.000). */
export const FRANQUIA_AVISA_EM = 900;
export const FRANQUIA_DO_ATENDIMENTO_NO_AVISO = 1000;

/** Os valores do alerta de gasto, conferidos: número de R$ 1 a R$ 100.000 (2 casas), sem repetir, até 10, em ordem. */
export function conferirValoresDoGasto(v: unknown): number[] | { erro: string } {
  if (v === undefined || v === null) return [];
  if (!Array.isArray(v)) return { erro: 'Os valores do alerta de gasto vêm numa lista.' };
  if (v.length > VALORES_DO_GASTO_MAX) return { erro: `O alerta de gasto aceita até ${VALORES_DO_GASTO_MAX} valores.` };
  const saida: number[] = [];
  for (const x of v) {
    const n = typeof x === 'number' ? x : typeof x === 'string' && x.trim() ? Number(x) : NaN;
    if (!Number.isFinite(n) || n < VALOR_DO_GASTO_MIN || n > VALOR_DO_GASTO_MAX)
      return { erro: 'Cada valor do alerta de gasto vai de R$ 1,00 a R$ 100.000,00.' };
    const c = Math.round(n * 100) / 100;
    if (saida.includes(c)) return { erro: `O valor ${emReais(c)} está repetido no alerta de gasto.` };
    saida.push(c);
  }
  return saida.sort((a, b) => a - b);
}

/** "R$ 1.284,90" (a moeda da conta da Meta, quando não é o real: "USD 12,50"). */
export function emReais(n: number, moeda?: string | null): string {
  const v = (Math.round(n * 100) / 100).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return !moeda || moeda === 'BRL' ? `R$ ${v}` : `${moeda} ${v}`;
}

/**
 * Vencimentos (V1): o último dia seguro de um papel vai só ao WhatsApp do presidente e do gerente da loja — a tela da loja,
 * o KDS e o Atendimento são vistos por quem não pode ver contrato e seguro (VD-2).
 */
export const DESTINOS_DO_VENCIMENTO: Destino[] = ['presidente', 'gerente'];

/** As contas a pagar: só o WhatsApp de quem cuida delas. O que tem o motivo da suspeita, o extrato ou o golpe é só do presidente. */
const DO_GERENTE_TAMBEM: TipoDeAviso[] = ['conta_aviso_de_corte', 'conta_fornecedor_mudou', 'conta_nao_chegou'];

/** Para onde este aviso pode ir. A tela mostra só estes; o servidor recusa os outros. */
export function destinosAceitos(tipo: TipoDeAviso): Destino[] {
  if (ehAvisoDaCentral(tipo)) return [...DESTINOS_DA_CENTRAL];
  if (ehAvisoDasContas(tipo)) return DO_GERENTE_TAMBEM.includes(tipo) ? ['presidente', 'gerente'] : ['presidente'];
  if (ehAvisoDoLeitor(tipo)) return tipo === 'papel_mandado' ? ['presidente'] : ['presidente', 'gerente'];
  if (ehAvisoDosDados(tipo)) return soDoPresidenteNosDados(tipo) ? ['presidente'] : ['presidente', 'gerente'];
  if (ehAvisoDaSaude(tipo)) return ['presidente', 'gerente'];
  if (ehAvisoDosPrazos(tipo)) return destinosDosPrazos(tipo);
  if (ehAvisoDoPacote(tipo)) return destinosDoPacote(tipo);
  if (ehAvisoDasTaxas(tipo)) return destinosDasTaxas(tipo);
  if (ehAvisoDosAplicativos(tipo)) return destinosDosAplicativos(tipo);
  if (ehAvisoDaReputacao(tipo)) return destinosDaReputacao(tipo);
  if (ehAvisoDaAgenda(tipo) || ehAvisoDoCaixa(tipo) || ehAvisoDasCampanhas(tipo) || ehAvisoDasAutorizacoes(tipo)) return ['presidente'];
  if (ehAvisoDoContrato(tipo)) return destinosDoContrato(tipo);
  if (ehAvisoDoSalao(tipo)) return destinosDoSalao(tipo);
  if (ehAvisoDaPeca(tipo)) return destinosDaPeca(tipo);
  if (ehAvisoDeVencimento(tipo)) return [...DESTINOS_DO_VENCIMENTO];
  if (ehAvisoDaFiscalizacao(tipo)) return ['presidente'];
  if (ehAvisoDeNotaDeCompra(tipo)) return destinosDaNotaDeCompra(tipo);
  if (TIPOS_DO_GASTO.includes(tipo)) return [...DESTINOS_DO_GASTO];
  if (ehAvisoDoMarketing(tipo)) return [...DESTINOS_DO_MARKETING];
  if (ehAvisoDeCandidato(tipo)) return [...DESTINOS_DE_CANDIDATO];
  if (ehAvisoDaRotina(tipo)) return [...DESTINOS_DA_ROTINA];
  if (ehAvisoDoFiscal(tipo) || ehAvisoDaConciliacao(tipo) || ehAvisoDoGoverno(tipo)) return ['presidente'];
  if (ehAvisoDaManutencao(tipo) || ehAvisoDaCozinha(tipo)) return ['presidente', 'gerente'];
  if (ehAvisoDaManutencaoNaNuvem(tipo)) return soDoPresidenteNaManutencao(tipo) ? ['presidente'] : ['presidente', 'gerente'];
  if (ehAvisoDasCompras(tipo)) return tipo === 'compra_diferenca' || tipo === 'prato_custo' ? ['presidente'] : ['presidente', 'gerente'];
  return [...DESTINOS];
}

export const ehTipoDeAviso = (t: unknown): t is TipoDeAviso => TIPOS_DE_AVISO.some((x) => x.tipo === t);
export const tipoDoAviso = (t: TipoDeAviso): TipoDoAviso => TIPOS_DE_AVISO.find((x) => x.tipo === t)!;

/**
 * A regra que vale: a salva pela empresa, ou o padrão. Destino desconhecido (de uma versão futura) fica de fora. O aviso
 * OBRIGATÓRIO (`mister-travas.ts`) vale sempre ligado e com os destinos do padrão, também se a empresa o salvou desligado antes.
 */
export function regraQueVale(tipo: TipoDeAviso, salva: Partial<RegraDoAviso> | null | undefined): RegraDoAviso {
  const r = regraSalvaOuPadrao(tipo, salva);
  if (!ehAvisoObrigatorio(tipo)) return r;
  const doPadrao = tipoDoAviso(tipo).padrao.destinos;
  return { ...r, ligado: true, destinos: [...doPadrao, ...r.destinos.filter((d) => !doPadrao.includes(d))] };
}

function regraSalvaOuPadrao(tipo: TipoDeAviso, salva: Partial<RegraDoAviso> | null | undefined): RegraDoAviso {
  const p = tipoDoAviso(tipo).padrao;
  // O gasto do WhatsApp: os valores salvos que ainda valem (um valor estragado no banco não derruba a regra).
  const valores = (): { valores?: number[] } => {
    if (tipo !== 'gasto_whatsapp') return {};
    const v = conferirValoresDoGasto(salva?.valores);
    return { valores: Array.isArray(v) ? v : [] };
  };
  if (!salva) return { ...p, destinos: [...p.destinos], escalaPara: [...p.escalaPara], ...valores() };
  const so = (l: unknown, aceitos: readonly string[]) => (Array.isArray(l) ? l.filter((d) => aceitos.includes(String(d))) : []) as Destino[];
  return {
    ligado: typeof salva.ligado === 'boolean' ? salva.ligado : p.ligado,
    // PC11c: o aviso do marketing nunca vai à tela da loja, ao KDS ou ao Atendimento, nem com uma regra salva de outro jeito.
    // Frente 1 da contratação: o aviso com o nome de um candidato só vai ao WhatsApp do presidente e do gerente.
    // AG5: a venda do dia e o fechamento do caixa, também.
    destinos: so(salva.destinos, destinosAceitos(tipo)),
    escalaMin: salva.escalaMin ?? null,
    // Notas de compra (N3): o que é só do presidente não escala ao gerente, nem com uma regra salva de outro jeito.
    escalaPara: so(salva.escalaPara, ehAvisoDeNotaDeCompra(tipo) ? destinosDaNotaDeCompra(tipo) : DESTINOS_DA_ESCALA),
    parametro:
      tipo === 'pedido_parado'
        ? (salva.parametro ?? p.parametro)
        : tipo === 'boleto_vencendo'
          ? (ANTECEDENCIAS_DO_BOLETO as readonly number[]).includes(Number(salva.parametro)) && salva.parametro !== null
            ? Number(salva.parametro)
            : p.parametro
          : tipo === 'ponto_esquecido'
            ? (QUANDO_DO_PONTO as readonly number[]).includes(Number(salva.parametro)) && salva.parametro !== null
              ? Number(salva.parametro)
              : p.parametro
            : parametroDaPeca(tipo)?.includes(Number(salva.parametro))
              ? Number(salva.parametro)
              : p.parametro,
    ...valores(),
  };
}

const parametroDaPeca = (tipo: TipoDeAviso): readonly number[] | undefined => (ehAvisoDaPeca(tipo) ? avisoDaPeca(tipo).parametro?.valores : undefined);

/**
 * Confere o que a tela manda salvar — toda recusa ANTES da gravação (V86). Devolve a lista pronta para gravar ou a frase do
 * que está errado. `ligado` precisa ser booleano de verdade (V15); ausente mantém o que estava não se aplica aqui: a tela
 * manda a regra inteira de cada tipo que mudou.
 */
export function conferirRegras(dto: unknown): { tipo: TipoDeAviso; regra: RegraDoAviso }[] | { erro: string } {
  const lista = (dto as any)?.regras;
  if (!Array.isArray(lista) || !lista.length) return { erro: 'Nada para salvar.' };
  if (lista.length > TIPOS_DE_AVISO.length) return { erro: 'Avisos demais num pedido.' };
  const vistos = new Set<string>();
  const saida: { tipo: TipoDeAviso; regra: RegraDoAviso }[] = [];
  for (const r of lista) {
    const tipo = r?.tipo;
    if (!ehTipoDeAviso(tipo)) return { erro: 'Aviso desconhecido.' };
    if (vistos.has(tipo)) return { erro: 'O mesmo aviso veio duas vezes.' };
    vistos.add(tipo);
    if (typeof r.ligado !== 'boolean') return { erro: `Diga se o aviso "${tipoDoAviso(tipo).titulo}" fica ligado ou desligado.` };
    const destinos: string[] | null = Array.isArray(r.destinos) ? [...new Set<string>(r.destinos.map(String))] : null;
    if (!destinos || destinos.some((d) => !(DESTINOS as readonly string[]).includes(d))) return { erro: 'Destino desconhecido.' };
    if (ehAvisoObrigatorio(tipo)) {
      if (!r.ligado) return { erro: `"${tipoDoAviso(tipo).titulo}" é um aviso obrigatório e não desliga.` };
      const falta = tipoDoAviso(tipo).padrao.destinos.find((d) => !destinos.includes(d));
      if (falta) return { erro: `"${tipoDoAviso(tipo).titulo}" é um aviso obrigatório: ${NOME_DO_DESTINO[falta]} não sai da lista. Dá para acrescentar outros.` };
    }
    if (r.ligado && !destinos.length) return { erro: `Escolha pelo menos um destino para "${tipoDoAviso(tipo).titulo}", ou desligue o aviso.` };
    const escalaMin = r.escalaMin === null || r.escalaMin === undefined || r.escalaMin === '' ? null : Number(r.escalaMin);
    if (escalaMin !== null && !(TEMPOS_DA_ESCALA as readonly number[]).includes(escalaMin)) return { erro: 'Tempo de "se ninguém resolver" inválido.' };
    const escalaPara: string[] = Array.isArray(r.escalaPara) ? [...new Set<string>(r.escalaPara.map(String))] : [];
    if (escalaPara.some((d) => !(DESTINOS_DA_ESCALA as readonly string[]).includes(d))) return { erro: 'No "se ninguém resolver" só cabe o WhatsApp do gerente ou do presidente.' };
    if (escalaMin !== null && !escalaPara.length) return { erro: 'Escolha quem fica sabendo se ninguém resolver.' };
    let parametro: number | null = null;
    if (tipo === 'pedido_parado') {
      parametro = Number(r.parametro);
      if (!(TEMPOS_DO_PEDIDO_PARADO as readonly number[]).includes(parametro)) return { erro: 'O tempo do pedido parado é 15, 20 ou 30 minutos.' };
    }
    if (tipo === 'boleto_vencendo') {
      parametro = r.parametro === null || r.parametro === undefined || r.parametro === '' ? NaN : Number(r.parametro);
      if (!(ANTECEDENCIAS_DO_BOLETO as readonly number[]).includes(parametro))
        return { erro: 'Escolha quando avisar do boleto: 3 dias antes e no dia, 1 dia antes e no dia, ou só no dia.' };
    }
    if (tipo === 'ponto_esquecido') {
      parametro = r.parametro === null || r.parametro === undefined || r.parametro === '' ? NaN : Number(r.parametro);
      if (!(QUANDO_DO_PONTO as readonly number[]).includes(parametro))
        return { erro: 'Escolha quando avisar do ponto esquecido: no dia seguinte às 10h, 30 minutos depois ou 1 hora depois.' };
    }
    if (parametroDaPeca(tipo)) {
      parametro = Number(r.parametro ?? NaN);
      if (!parametroDaPeca(tipo)!.includes(parametro)) return { erro: avisoDaPeca(tipo as TipoDasPecas).parametro!.erro };
    }
    // O gasto do WhatsApp oficial (G2): só os destinos de dinheiro, sem "se ninguém resolver"; o gasto com os valores.
    let valores: number[] | undefined;
    if (TIPOS_DO_GASTO.includes(tipo)) {
      if (destinos.some((d) => !(DESTINOS_DO_GASTO as string[]).includes(d)))
        return { erro: `"${tipoDoAviso(tipo).titulo}" vai pelo WhatsApp, para a tela da loja ou para o suporte da DMS: o KDS e o Atendimento não recebem aviso de gasto.` };
      if (escalaMin !== null) return { erro: `"${tipoDoAviso(tipo).titulo}" não tem "se ninguém resolver": é um aviso de valor, não de um problema a resolver.` };
      if (tipo === 'gasto_whatsapp') {
        const v = conferirValoresDoGasto(r.valores);
        if (!Array.isArray(v)) return { erro: v.erro };
        if (r.ligado && !v.length) return { erro: 'Ponha pelo menos um valor no alerta de gasto, ou desligue o aviso.' };
        valores = v;
      }
    }
    // PC11c: o marketing do Liame só vai a quem pode vê-lo (o "se ninguém resolver" segue o do resto: gerente ou presidente).
    if (ehAvisoDoMarketing(tipo) && destinos.some((d) => !(DESTINOS_DO_MARKETING as string[]).includes(d)))
      return {
        erro: `"${tipoDoAviso(tipo).titulo}" vai pelo WhatsApp ou para o suporte da DMS: a tela da loja, o KDS e o Atendimento não recebem aviso de marketing.`,
      };
    // Fiscal do restaurante (FR4): quem corrige e manda ao contador é o presidente, e o aviso não tem a quem mais subir.
    if (ehAvisoDoFiscal(tipo) && (destinos.some((d) => d !== 'presidente') || escalaMin !== null))
      return { erro: `"${tipoDoAviso(tipo).titulo}" vai só pelo WhatsApp do presidente, sem "se ninguém resolver": quem corrige os códigos é ele.` };
    // Conciliação (CN5): os repasses e o banco são do presidente (CN-13).
    if (ehAvisoDaConciliacao(tipo) && (destinos.some((d) => d !== 'presidente') || escalaMin !== null))
      return { erro: `"${tipoDoAviso(tipo).titulo}" vai só pelo WhatsApp do presidente, sem "se ninguém resolver": os repasses e o banco ficam com ele.` };
    // Certidões e caixas do governo (G3, CG-12): a gerência não recebe nada daqui.
    if (ehAvisoDoGoverno(tipo) && (destinos.some((d) => d !== 'presidente') || escalaMin !== null))
      return { erro: `"${tipoDoAviso(tipo).titulo}" vai só pelo WhatsApp do presidente, sem "se ninguém resolver": as certidões e as caixas do governo ficam com ele.` };
    // Quando o fiscal chega (QF1 e QF2; QF-11): a gerência já tem na tela o que fazer com ele na loja, e o papel é do presidente.
    if (ehAvisoDaFiscalizacao(tipo) && (destinos.some((d) => d !== 'presidente') || escalaMin !== null))
      return { erro: `"${tipoDoAviso(tipo).titulo}" vai só pelo WhatsApp do presidente, sem "se ninguém resolver": quem responde ao fiscal é ele.` };
    // Frente 1 da contratação: o nome do candidato só no WhatsApp de quem pode ver os candidatos.
    if (ehAvisoDeCandidato(tipo) && destinos.some((d) => !(DESTINOS_DE_CANDIDATO as string[]).includes(d)))
      return {
        erro: `"${tipoDoAviso(tipo).titulo}" vai só pelo WhatsApp do presidente ou do gerente: o aviso leva o nome ${
          tipo === 'turno_sem_gente' ? 'de quem disse que pode' : 'do candidato'
        }.`,
      };
    // AG5: de quanto a loja vende e como fecha o caixa não vão para a tela do salão.
    if (ehAvisoDaRotina(tipo) && destinos.some((d) => !(DESTINOS_DA_ROTINA as string[]).includes(d)))
      return { erro: `"${tipoDoAviso(tipo).titulo}" vai só pelo WhatsApp do presidente ou do gerente da loja.` };
    // Vencimentos (V1, VD-2): o papel da loja (contrato e seguro incluídos) não vai à tela do salão, ao KDS nem ao Atendimento.
    if (ehAvisoDeVencimento(tipo) && destinos.some((d) => !(DESTINOS_DO_VENCIMENTO as string[]).includes(d)))
      return { erro: `"${tipoDoAviso(tipo).titulo}" vai só pelo WhatsApp do presidente ou do gerente da loja.` };
    // Leitor de documentos (LD3 e LD4): o papel mandado é só do presidente, e nenhum dos dois tem a quem mais subir. O da manutenção (M1)
    // também não: a equipe já vê o que é dela em Tarefas. Os das compras (F5) também: têm contato, preço e o que o fornecedor escreveu. Os da
    // cozinha e dos alimentos (S5), também: a medida já aparece no KDS e em Tarefas, e o cliente que passou mal, em Atendimento.
    if ((ehAvisoDoLeitor(tipo) || ehAvisoDaManutencao(tipo) || ehAvisoDaCozinha(tipo) || ehAvisoDasCompras(tipo) || ehAvisoDaCentral(tipo)) && (destinos.some((d) => !(destinosAceitos(tipo) as string[]).includes(d)) || escalaMin !== null))
      return {
        erro: `"${tipoDoAviso(tipo).titulo}" vai só pelo WhatsApp do presidente${destinosAceitos(tipo).includes('gerente') ? ' ou do gerente da loja' : ''}, sem "se ninguém resolver".`,
      };
    // A parte da nuvem da manutenção (M4): o preço e o prazo de fora não vão à tela do salão, ao KDS nem ao Atendimento.
    if (ehAvisoDaManutencaoNaNuvem(tipo) && (destinos.some((d) => !(destinosAceitos(tipo) as string[]).includes(d)) || escalaMin !== null))
      return {
        erro: `"${tipoDoAviso(tipo).titulo}" vai só pelo WhatsApp do presidente${soDoPresidenteNaManutencao(tipo) ? '' : ' ou do gerente da loja'}, sem "se ninguém resolver".`,
      };
    // Dados pessoais da loja (CD1): o pedido de alguém não vai à tela do salão, ao KDS nem ao Atendimento, e quem cobra é o prazo dele.
    if (ehAvisoDosDados(tipo) && (destinos.some((d) => !(destinosAceitos(tipo) as string[]).includes(d)) || escalaMin !== null))
      return {
        erro: `"${tipoDoAviso(tipo).titulo}" vai só pelo WhatsApp do presidente${soDoPresidenteNosDados(tipo) ? '' : ' ou do gerente da loja'}, sem "se ninguém resolver".`,
      };
    // Saúde e segurança (SS1): a data do exame de alguém não vai à tela do salão, ao KDS nem ao Atendimento, e quem cobra é a marca seguinte.
    if (ehAvisoDaSaude(tipo) && (destinos.some((d) => !(destinosAceitos(tipo) as string[]).includes(d)) || escalaMin !== null))
      return { erro: `"${tipoDoAviso(tipo).titulo}" vai só pelo WhatsApp do presidente ou do gerente da loja, sem "se ninguém resolver".` };
    // Prazos das pessoas (D5): o nome e o contrato de alguém também não vão a essas telas, e quem cobra é a data seguinte. A gorjeta é só do
    // presidente.
    if (ehAvisoDosPrazos(tipo) && (destinos.some((d) => !(destinosAceitos(tipo) as string[]).includes(d)) || escalaMin !== null))
      return { erro: `"${tipoDoAviso(tipo).titulo}" vai só pelo WhatsApp do presidente${tipo === 'gorjeta_do_mes' ? '' : ' ou do gerente da loja'}, sem "se ninguém resolver".` };
    // Pacote do contador (P5): o envio é só do presidente, e o que falta de uma loja, só de quem é gerente dela.
    if (ehAvisoDoPacote(tipo) && (destinos.some((d) => !(destinosDoPacote(tipo) as string[]).includes(d)) || escalaMin !== null))
      return { erro: `"${tipoDoAviso(tipo).titulo}" vai só pelo WhatsApp do ${destinosDoPacote(tipo)[0]}${tipo === 'pacote_da_loja' ? ' da loja' : ''}, sem "se ninguém resolver".` };
    // As taxas, o vale e o consumo (LP5): o valor é do presidente, e as fotos do relógio, de quem está na loja. Nenhum vai à tela do salão, ao KDS nem ao Atendimento.
    if (ehAvisoDasTaxas(tipo) && (destinos.some((d) => !(destinosDasTaxas(tipo) as string[]).includes(d)) || escalaMin !== null))
      return { erro: `"${tipoDoAviso(tipo).titulo}" vai só pelo WhatsApp do presidente${tipo === 'relogio_agua' ? ' ou do gerente da loja' : ''}, sem "se ninguém resolver".` };
    // Lojas nos aplicativos (AP5): o toque arruma o aplicativo ou anota a contestação, e quem está no salão não faz isso.
    if (ehAvisoDosAplicativos(tipo) && (destinos.some((d) => !(destinosDosAplicativos(tipo) as string[]).includes(d)) || escalaMin !== null))
      return { erro: `"${tipoDoAviso(tipo).titulo}" vai só pelo WhatsApp do presidente${destinosAceitos(tipo).includes('gerente') ? ' ou do gerente da loja' : ''}, sem "se ninguém resolver".` };
    // Avaliações e quem teve problema (RC5): o que um cliente disse da loja é de quem responde por ela.
    if (ehAvisoDaReputacao(tipo) && (destinos.some((d) => !(destinosDaReputacao(tipo) as string[]).includes(d)) || escalaMin !== null))
      return { erro: `"${tipoDoAviso(tipo).titulo}" vai só pelo WhatsApp do presidente${destinosAceitos(tipo).includes('gerente') ? ' ou do gerente da loja' : ''}, sem "se ninguém resolver".` };
    // Agenda de impostos e obrigações (O3, AO-15): o imposto da empresa fica com o presidente, e o aviso não tem a quem mais subir. O saldo do
    // banco, no caixa dos próximos dias, o teto das campanhas e a autorização que parou, também.
    if ((ehAvisoDaAgenda(tipo) || ehAvisoDoCaixa(tipo) || ehAvisoDasCampanhas(tipo) || ehAvisoDasAutorizacoes(tipo)) && (destinos.some((d) => d !== 'presidente') || escalaMin !== null))
      return { erro: `"${tipoDoAviso(tipo).titulo}" vai só pelo WhatsApp do presidente, sem "se ninguém resolver".` };
    // Contratos da loja (CX5): o aluguel é só do presidente, e o que o gerente vê vai só pelo WhatsApp dele. Ninguém mais tem a quem subir.
    if (ehAvisoDoContrato(tipo) && (destinos.some((d) => !(destinosDoContrato(tipo) as string[]).includes(d)) || escalaMin !== null))
      return { erro: `"${tipoDoAviso(tipo).titulo}" vai só pelo WhatsApp do presidente${tipo === 'aluguel_prazo' ? '' : ' ou do gerente da loja'}, sem "se ninguém resolver".` };
    // Regras do salão e treino da equipe (ST5): o que falta e o que se confere é de quem abre a tela, e nada disso aparece na frente do cliente.
    if (ehAvisoDoSalao(tipo) && (destinos.some((d) => !(destinosDoSalao(tipo) as string[]).includes(d)) || escalaMin !== null))
      return { erro: `"${tipoDoAviso(tipo).titulo}" vai só pelo WhatsApp do presidente${tipo === 'salao_som' ? '' : ' ou do gerente da loja'}, sem "se ninguém resolver".` };
    // As peças da pasta `pecas`: só pelo WhatsApp de quem abre a tela dela.
    if (ehAvisoDaPeca(tipo) && (destinos.some((d) => !(destinosDaPeca(tipo) as string[]).includes(d)) || escalaMin !== null))
      return { erro: `"${tipoDoAviso(tipo).titulo}" vai só pelo WhatsApp do presidente${destinosAceitos(tipo).includes('gerente') ? ' ou do gerente da loja' : ''}, sem "se ninguém resolver".` };
    // Notas de compra (N3): responder à SEFAZ é do presidente — nada vai à tela, ao KDS ou ao Atendimento, e o que é só dele
    // não vai ao gerente, nem no "se ninguém resolver".
    if (ehAvisoDeNotaDeCompra(tipo) && [...destinos, ...(escalaMin === null ? [] : escalaPara)].some((d) => !(destinosDaNotaDeCompra(tipo) as string[]).includes(d)))
      return {
        erro: (NOTAS_SO_DO_PRESIDENTE as readonly string[]).includes(tipo)
          ? `"${tipoDoAviso(tipo).titulo}" vai só pelo WhatsApp do presidente: responder à SEFAZ é dele.`
          : `"${tipoDoAviso(tipo).titulo}" vai só pelo WhatsApp do presidente ou do gerente da loja.`,
      };
    saida.push({
      tipo,
      regra: { ligado: r.ligado, destinos: destinos as Destino[], escalaMin, escalaPara: escalaMin === null ? [] : (escalaPara as Destino[]), parametro, ...(valores ? { valores } : {}) },
    });
  }
  return saida;
}

// ───────────────────────────── de onde vem a situação ─────────────────────────────

/** As regras do vigia (mig 414) que viram aviso, e de que tipo. As que não estão aqui não avisam ninguém. */
export const TIPO_DA_REGRA_DO_VIGIA: Record<string, TipoDeAviso> = {
  impressora_parada: 'impressora',
  servidor_sem_sinal: 'servidor_sem_sinal',
  servico_parado: 'servidor_tecnico',
  disco_baixo: 'servidor_tecnico',
  backup_atrasado: 'servidor_tecnico',
  banco_em_risco: 'servidor_tecnico',
  relogio_desviado: 'servidor_tecnico',
  sync_falhando: 'servidor_tecnico',
  rede_instavel: 'servidor_tecnico',
};

const PROBLEMA_TECNICO: Record<string, string> = {
  servico_parado: 'um serviço do servidor parou',
  disco_baixo: 'o disco do servidor está quase cheio',
  backup_atrasado: 'a cópia de segurança está atrasada',
  banco_em_risco: 'o banco de dados do servidor pede manutenção',
  relogio_desviado: 'o relógio do servidor está errado',
  sync_falhando: 'a sincronização com a nuvem está falhando',
  rede_instavel: 'a internet da loja está perdendo conexões',
};

/** Uma situação vista agora: vira episódio aberto (ou continua o que já estava). */
export interface Situacao {
  tenantId: string;
  unidadeId: string | null;
  tipo: TipoDeAviso | TipoDaDistribuicao | TipoDeSeguranca;
  chave: string;
  titulo: string;
  detalhe: string;
  dados?: Record<string, unknown>;
}

// ───────────────────────────── os avisos SÓ DA DISTRIBUIÇÃO ─────────────────────────────
// Decisão 4 do protótipo `mockups/regem-mister-sentinela-mentor.html` (aprovado em 15/11/2026): o segredo tirado da
// resposta do Mister vira aviso ao suporte da DMS (Console › Avisos), além da faixa da Segurança. É da DISTRIBUIÇÃO: vai
// só ao destino `dms`, com a regra fixa daqui; a loja não vê (fora do Histórico e da tela) nem configura (fora dos tipos
// de "Avisos e relatórios"). O aviso nunca leva o segredo: só a hora e as consultas daquela resposta.

// O relatório do Mister que não saiu por FALHA (a IA, o envio, o convite, a vez interrompida, o erro) também é da
// distribuição: o motivo ficava só na linha de `mister_relatorio`, que ninguém lia. É relato técnico — a loja não vê.

// O teto contra enxurrada (mig 592): alguém de uma empresa passou de 12 avisos numa hora ou de 40 em 24 horas (de 9 e de 30, no
// assunto que se repete). É sinal de defeito, de ataque ou de um aviso que devia juntar, e quem olha é a DMS.

// O chat do iFood ou da 99 que parou de ENVIAR (ERR-1942): quando a plataforma muda a tela dela, quem conserta é a DMS, no
// programa da ponte. Em 09/12/2026 o iFood trocou a tela do pedido e nada saiu por 15 noites sem ninguém saber. Este vai também
// por e-mail à Diretoria: o console só avisa quem o abre. A loja recebe o dela (`canal_desconectado`), com o que fazer.

export type TipoDaDistribuicao = 'segredo_na_resposta' | 'relatorio_nao_saiu' | 'enxurrada_de_avisos' | 'chat_nao_envia';
export const AVISOS_DA_DISTRIBUICAO: Record<TipoDaDistribuicao, RegraDoAviso> = {
  segredo_na_resposta: regra(['dms']),
  relatorio_nao_saiu: regra(['dms']),
  enxurrada_de_avisos: regra(['dms']),
  chat_nao_envia: regra(['dms']),
};
export const TIPOS_DA_DISTRIBUICAO = Object.keys(AVISOS_DA_DISTRIBUICAO) as TipoDaDistribuicao[];
export const ehAvisoDaDistribuicao = (t: unknown): t is TipoDaDistribuicao => typeof t === 'string' && t in AVISOS_DA_DISTRIBUICAO;

/** O segredo tirado é um EVENTO: o aviso fica aberto por este tempo e depois fecha sozinho (a volta não o vê mais). */
export const SEGREDO_ABERTO_H = 24;
/**
 * O relatório que não saiu: o aviso fica aberto enquanto a última tentativa tiver menos que isto (e fecha antes, se o toque no
 * convite fizer o relatório sair). Só as linhas dos últimos `RELATORIO_NAO_SAIU_DIAS` dias contam (o convite pode ser tocado
 * dias depois); o aviso que já fechou não reabre: um por relatório e período.
 */
export const RELATORIO_NAO_SAIU_H = 24;
export const RELATORIO_NAO_SAIU_DIAS = 8;

const MOTIVO_DO_RELATORIO: Record<string, string> = {
  [TEXTO_CORTADO]: 'o texto passou do limite de saída da IA, mesmo na nova tentativa com menos esforço',
  nao_fechou: 'a IA não fechou o texto (as voltas ou o prazo acabaram)',
  demorou: 'a IA passou do prazo',
  interrompida: 'a IA passou do prazo',
  indisponivel: 'a IA não respondeu (passageiro)',
  limite_por_minuto: 'a IA recusou pelo limite por minuto',
  pedido_invalido: 'a IA recusou o pedido como inválido',
  recusou: 'a IA se recusou a escrever',
  sem_chave: 'a empresa não tem chave de IA',
  chave_recusada: 'a chave de IA da empresa foi recusada',
  sem_credito: 'a conta de IA da empresa está sem crédito',
  teto_atingido: 'a IA chegou ao teto de gasto',
  desligado: 'a IA estava desligada',
  agente_parado: 'o Mister estava parado (Agentes, no hub)',
  limite: 'o limite de perguntas da empresa',
  interrompido: 'a vez foi interrompida no meio (o servidor reiniciou)',
  fora_da_janela_e_sem_modelo: 'fora das 24 horas do WhatsApp e o modelo do convite não está aprovado na Meta',
  envio: 'o WhatsApp não entregou',
  erro: 'erro ao montar o relatório (o detalhe está no log da API)',
};

/** O motivo gravado na linha do relatório, dito para o suporte da DMS. */
export function motivoDoRelatorioQueNaoSaiu(motivo: unknown): string {
  const m = String(motivo ?? '').trim();
  if (MOTIVO_DO_RELATORIO[m]) return MOTIVO_DO_RELATORIO[m];
  const comDetalhe = /^(envio|convite): (.+)$/.exec(m);
  if (comDetalhe) return `${comDetalhe[1] === 'envio' ? 'o WhatsApp não entregou' : 'o convite pelo modelo não saiu'} (${comDetalhe[2].slice(0, 80)})`;
  return m ? `motivo "${m.slice(0, 60)}"` : 'sem motivo anotado';
}

/**
 * O aviso de um relatório que não saiu — um por relatório e período, com todas as pessoas juntas. O título diz tudo (o
 * Console › Avisos mostra só o título): o relatório, o período e o motivo. Nunca o texto, o nome ou o telefone de quem recebe.
 */
export function situacaoDoRelatorioQueNaoSaiu(r: { tenantId: string; tipo: string; referencia: string; pessoas: number; motivo: string; quando: string }): Situacao {
  const nome = ehTipoDeRelatorio(r.tipo) ? RELATORIO_NA_TELA[r.tipo].titulo : 'Relatório do Mister';
  const semanal = ehTipoDeRelatorio(r.tipo) && ehSemanal(r.tipo);
  const periodo = /^\d{4}-\d{2}-\d{2}$/.test(r.referencia)
    ? semanal
      ? `de ${diaMesDoRelatorio(r.referencia)} a ${diaMesDoRelatorio(somarDias(r.referencia, 6))}`
      : `de ${diaMesDoRelatorio(r.referencia)}`
    : '';
  const motivo = motivoDoRelatorioQueNaoSaiu(r.motivo);
  const pessoas = Math.max(1, Math.floor(Number(r.pessoas) || 1));
  return {
    tenantId: r.tenantId,
    unidadeId: null,
    tipo: 'relatorio_nao_saiu',
    chave: `relatorio:${r.tipo}:${r.referencia}`,
    titulo: `${nome}${periodo ? ` ${periodo}` : ''} não saiu: ${motivo}`,
    detalhe:
      `${pessoas === 1 ? '1 pessoa ficou' : `${pessoas} pessoas ficaram`} sem o relatório; a última tentativa foi em ${r.quando} ` +
      `(motivo gravado: ${String(r.motivo ?? '').slice(0, 80) || '—'}). Nem o texto nem quem recebe vão neste aviso.`,
    dados: { relatorio: r.tipo, referencia: r.referencia, motivo: String(r.motivo ?? '').slice(0, 80), pessoas },
  };
}

/** A enxurrada de uma empresa nas últimas 24 horas: um aviso por empresa, só com as contagens e os assuntos. */
export function situacaoDaEnxurrada(e: { tenantId: string; segurados: number; pessoas: number; assuntos: string[]; desde: string }): Situacao {
  const segurados = Math.max(1, Math.floor(Number(e.segurados) || 1));
  const pessoas = Math.max(1, Math.floor(Number(e.pessoas) || 1));
  return {
    tenantId: e.tenantId,
    unidadeId: null,
    tipo: 'enxurrada_de_avisos',
    chave: 'enxurrada',
    titulo: `Enxurrada de avisos do Mister: ${segurados} ${segurados === 1 ? 'segurado' : 'segurados'} para ${pessoas} ${pessoas === 1 ? 'pessoa' : 'pessoas'}`,
    detalhe:
      `Desde ${e.desde}, o teto de mensagens segurou avisos desta empresa${e.assuntos.length ? ` (${e.assuntos.slice(0, 6).join(', ')})` : ''}. ` +
      'Os obrigatórios saíram. Procure o que está repetindo: uma regra, um aparelho que liga e desliga, ou uma tentativa de ataque.',
    dados: { segurados, pessoas, assuntos: e.assuntos.slice(0, 6) },
  };
}

/**
 * O canal que parou de enviar, para a DMS. O título diz tudo (o Console › Avisos mostra só ele): o canal, desde quando, o motivo
 * que a ponte deu e a versão dela. O motivo nunca leva texto de cliente (é a frase do programa da ponte).
 */
export function situacaoDoChatQueNaoEnvia(c: ChatMudo): Situacao {
  // " · " é o separador da lista do console; o motivo da 99 pode trazer os botões da caixa.
  const curto = (t: string, n: number) => (t.length > n ? `${t.slice(0, n - 1).trimEnd()}…` : t);
  const motivo = curto(String(c.erro ?? '').replace(/\s*·\s*/g, ', ').trim(), 120) || 'a ponte está ligada e logada, mas não pega a fila';
  const versao = c.versao ? ` (ponte ${c.versao})` : '';
  const quando = `${diaMesNoFuso(c.desde)} às ${horaNoFuso(c.desde)}`;
  return {
    tenantId: c.tenantId,
    unidadeId: c.unidadeId,
    tipo: 'chat_nao_envia',
    chave: chaveDoMudo(c),
    titulo: `Chat ${doChat(c.canal)} sem enviar desde ${quando}: ${motivo}${versao}`,
    detalhe:
      `${c.falhas} mensagens do Regem não saíram desde a última que saiu${c.ponte ? `, pelo PC da ponte "${c.ponte}"` : ''}. ` +
      `Confira se a tela ${c.canal === 'ifood' ? 'do Gestor de Pedidos' : 'do portal da 99'} mudou (o programa é a pasta ponte-chat do Regem) ou se há algo aberto na frente. ` +
      'Os clientes estão sendo passados para a equipe da loja.',
    dados: { canal: c.canal, empresa: c.empresa, loja: c.loja, falhas: c.falhas, versao: c.versao, motivo: c.erro },
  };
}

/** O e-mail à Diretoria com os chats que pararam de enviar (um e-mail por volta, com todos os que abriram). */
export function emailDoChatQueNaoEnvia(avisos: readonly { titulo: string; detalhe: string | null; dados?: Record<string, unknown> }[], link: string): EmailPronto {
  const onde = (a: { dados?: Record<string, unknown> }): string => {
    const empresa = String(a.dados?.empresa ?? '').trim();
    const loja = String(a.dados?.loja ?? '').trim();
    return !loja || loja === empresa ? empresa || 'empresa sem nome' : empresa ? `${empresa} (${loja})` : loja;
  };
  const canal = (a: { dados?: Record<string, unknown> }): string => `o chat ${doChat(String(a.dados?.canal ?? ''))}`;
  const um = avisos.length === 1 ? avisos[0] : null;
  const assunto = um ? `Regem: ${canal(um)} parou de enviar em ${onde(um)}` : `Regem: ${avisos.length} chats de iFood e 99 pararam de enviar`;
  const abertura = 'O programa da ponte está ligado e lê o que o cliente escreve, mas nada do que o Regem manda chega a ele.';
  const fim = [
    'Enquanto isso, o robô não responde por esse chat: a conversa vai para o Atendimento da loja, que também foi avisada.',
    'Sai um e-mail por episódio. Quando uma mensagem voltar a sair, o aviso fecha sozinho no console.',
  ];
  const texto = [abertura, ...avisos.flatMap((a) => ['', `• ${onde(a)}`, `  ${a.titulo}`, ...(a.detalhe ? [`  ${a.detalhe}`] : [])]), '', ...fim, '', `Abrir o console: ${link}`].join('\n');
  const html =
    `<p>${escaparHtml(abertura)}</p>` +
    avisos.map((a) => `<p><strong>${escaparHtml(onde(a))}</strong><br>${escaparHtml(a.titulo)}${a.detalhe ? `<br>${escaparHtml(a.detalhe)}` : ''}</p>`).join('') +
    fim.map((p) => `<p>${escaparHtml(p)}</p>`).join('') +
    `<p><a href="${escaparHtml(link)}">Abrir o console</a></p>`;
  return { assunto, html, texto };
}

// ───────────────────────────── os avisos de SEGURANÇA (versão 6, M6a) ─────────────────────────────
// Plano v6, S4 (aprovado em 20/11/2026; `mockups/regem-mister-v6.html`, "Segurança", conversa 4): todo telefone ligado (ou
// religado) ao Mister avisa os presidentes pelo Mister, com o botão "Não reconheço" (desliga na hora), e fica no Histórico.
// A regra é FIXA: a empresa não desliga nem muda (é a proteção contra quem liga um telefone com o login de outra pessoa).
// É um EVENTO: aberto por 24 h e fecha calado (sem "resolvido"). O texto é sempre o fixo — nunca escrito pela IA.

// Versão 6, M6c (mig 473): `acesso_encerrado` — o "Perdi o celular" (as sessões do Regem de uma pessoa encerradas em todos
// os aparelhos, pela própria pessoa, por um presidente ou pelo suporte da DMS) e o WhatsApp desligado pelo suporte da DMS
// (o "Os presidentes da empresa são avisados na tela" do console, `mockups/regem-mister-v6.html`). Também um EVENTO de 24 h.
// D-AG-63 (mig 598): `pin_de_aprovacao` — alguém criou ou trocou o PIN que autoriza pelo Mister. Também um EVENTO de 24 h.
export type TipoDeSeguranca = 'telefone_ligado' | 'acesso_encerrado' | 'pin_de_aprovacao';
export const AVISOS_DE_SEGURANCA: Record<TipoDeSeguranca, RegraDoAviso> = {
  telefone_ligado: regra(['presidente']),
  acesso_encerrado: regra(['presidente']),
  pin_de_aprovacao: regra(['presidente']),
};
export const TIPOS_DE_SEGURANCA = Object.keys(AVISOS_DE_SEGURANCA) as TipoDeSeguranca[];
export const ehAvisoDeSeguranca = (t: unknown): t is TipoDeSeguranca => typeof t === 'string' && t in AVISOS_DE_SEGURANCA;
/** O grupo do aviso de segurança no Histórico. */
export const GRUPO_DA_SEGURANCA = 'O próprio Mister' as const;
export const TELEFONE_LIGADO_ABERTO_H = 24;
/** O botão "Não reconheço": `vinc:nao:<colaborador>:<ligado_em ISO>` — o instante prende o toque àquela ligação. */
export const PREFIXO_NAO_RECONHECO = 'vinc:nao:';

/** O aviso de um telefone ligado ao Mister (um por ligação: a mesma pessoa religando abre outro). */
export function situacaoDoTelefoneLigado(v: {
  tenantId: string;
  vinculoId: string;
  colaboradorId: string;
  nome: string;
  nivel: string;
  loja: string | null;
  telefone: string;
  /** O instante da ligação, em ISO UTC com milissegundos (é o mesmo que o botão leva). */
  ligadoEm: string;
  /** "14:22", no relógio da loja. */
  hora: string;
}): Situacao {
  const final = String(v.telefone).slice(-4);
  const nome = String(v.nome ?? '').trim().split(/\s+/)[0] || 'alguém';
  const quem = `${nome} (${v.nivel === 'presidente' ? 'presidente' : 'gerente'}${v.loja ? ` · ${v.loja}` : ''})`;
  return {
    tenantId: v.tenantId,
    unidadeId: null,
    tipo: 'telefone_ligado',
    chave: `vinculo:${v.vinculoId}:${v.ligadoEm}`,
    titulo: `WhatsApp final ${final} ligado ao Mister`,
    detalhe: `Foi ligado às ${v.hora} a ${quem}. Se você não reconhece, toque em "Não reconheço": ele é desligado na hora.`,
    dados: { colaboradorId: v.colaboradorId, ligadoEm: v.ligadoEm, final },
  };
}

/** O botão do aviso de telefone ligado, só para o presidente (o mesmo que tocar "Desligar" em Mister › Pessoas). */
export function botoesDoTelefoneLigado(dados: unknown): { id: string; titulo: string }[] {
  const d = (dados ?? {}) as { colaboradorId?: unknown; ligadoEm?: unknown };
  if (typeof d.colaboradorId !== 'string' || typeof d.ligadoEm !== 'string') return [];
  return [{ id: `${PREFIXO_NAO_RECONHECO}${d.colaboradorId}:${d.ligadoEm}`, titulo: 'Não reconheço' }];
}

export const PIN_DE_APROVACAO_ABERTO_H = 24;

/** O aviso do PIN de aprovação criado ou trocado (um por gravação). Nunca leva o PIN nem a frase secreta. */
export function situacaoDoPinDeAprovacao(v: {
  tenantId: string;
  colaboradorId: string;
  nome: string;
  nivel: string;
  loja: string | null;
  trocou: boolean;
  /** O instante da gravação, em ISO UTC com milissegundos — é a chave do aviso. */
  em: string;
  /** "14:22", no relógio da loja. */
  hora: string;
}): Situacao {
  const nome = String(v.nome ?? '').trim().split(/\s+/)[0] || 'alguém';
  const quem = `${nome} (${v.nivel === 'presidente' ? 'presidente' : 'gerente'}${v.loja ? ` · ${v.loja}` : ''})`;
  return {
    tenantId: v.tenantId,
    unidadeId: null,
    tipo: 'pin_de_aprovacao',
    chave: `pin:${v.colaboradorId}:${v.em}`,
    titulo: `PIN de aprovação de ${nome} ${v.trocou ? 'trocado' : 'criado'}`,
    detalhe: `Às ${v.hora}, ${quem} ${v.trocou ? 'trocou' : 'criou'} o PIN que autoriza pelo Mister, com a senha de acesso. Se não foi essa pessoa, troque a senha dela e faça o PIN de novo em Mister › Pessoas.`,
    dados: { colaboradorId: v.colaboradorId, em: v.em },
  };
}

export const ACESSO_ENCERRADO_ABERTO_H = 24;

/**
 * O aviso do acesso encerrado (versão 6, M6c): um por corte das sessões (`corte`) ou por WhatsApp desligado pelo suporte
 * da DMS sem corte (`dms`). Só o primeiro nome, o nível, a loja e o final do número — nunca o número.
 */
export function situacaoDoAcessoEncerrado(v: {
  tenantId: string;
  origem: 'corte' | 'dms';
  colaboradorId: string;
  nome: string;
  nivel: string;
  loja: string | null;
  /** Quem cortou as sessões: a própria pessoa, um presidente ou o suporte (só na origem `corte`). */
  por: string | null;
  /** O final do WhatsApp desligado (só na origem `dms`). */
  final: string | null;
  /** O instante (o corte ou o desligamento), em ISO UTC com milissegundos — é a chave do aviso. */
  em: string;
  /** "14:22", no relógio da loja. */
  hora: string;
}): Situacao {
  const nome = String(v.nome ?? '').trim().split(/\s+/)[0] || 'alguém';
  const quem = `${nome} (${v.nivel === 'presidente' ? 'presidente' : 'gerente'}${v.loja ? ` · ${v.loja}` : ''})`;
  if (v.origem === 'dms') {
    return {
      tenantId: v.tenantId,
      unidadeId: null,
      tipo: 'acesso_encerrado',
      chave: `dms:${v.colaboradorId}:${v.em}`,
      titulo: `WhatsApp${v.final ? ` final ${v.final}` : ''} de ${nome} desligado pelo suporte da DMS`,
      detalhe: `Às ${v.hora}, o suporte da DMS desligou do Mister o WhatsApp de ${quem}. Para voltar, a pessoa liga de novo dentro do Regem, no menu Mister, em "Pessoas".`,
      dados: { colaboradorId: v.colaboradorId, em: v.em },
    };
  }
  const feito =
    v.por === 'pessoa'
      ? `${quem} informou às ${v.hora} que perdeu o celular`
      : v.por === 'dms'
        ? `Às ${v.hora}, o suporte da DMS informou a perda do celular de ${quem}`
        : `Às ${v.hora}, um presidente informou a perda do celular de ${quem}`;
  return {
    tenantId: v.tenantId,
    unidadeId: null,
    tipo: 'acesso_encerrado',
    chave: `corte:${v.colaboradorId}:${v.em}`,
    titulo: `Sessões de ${nome} encerradas em todos os aparelhos`,
    detalhe: `${feito}: as sessões do Regem foram encerradas em todos os aparelhos e o WhatsApp saiu do Mister. Para voltar, a pessoa entra com a senha e liga o WhatsApp de novo pelo código.`,
    dados: { colaboradorId: v.colaboradorId, em: v.em },
  };
}

/** Lê o botão "Não reconheço": o colaborador e o instante da ligação, ou null se o id não é desse botão. */
export function lerNaoReconheco(botaoId: unknown): { colaboradorId: string; ligadoEm: string } | null {
  const m = /^vinc:nao:([0-9a-f-]{36}):(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z)$/i.exec(String(botaoId ?? ''));
  return m ? { colaboradorId: m[1].toLowerCase(), ligadoEm: m[2] } : null;
}

/** O aviso de um segredo tirado da resposta de uma pergunta (uma por pergunta). */
export function situacaoDoSegredo(p: { tenantId: string; perguntaId: string; quando: string; consultas: string[] }): Situacao {
  const consultas = p.consultas.filter(Boolean).slice(0, 6);
  return {
    tenantId: p.tenantId,
    unidadeId: null,
    tipo: 'segredo_na_resposta',
    chave: `segredo:${p.perguntaId}`,
    titulo: 'Segredo tirado da resposta do Mister',
    detalhe:
      `Em ${p.quando}, o filtro de saída trocou a resposta inteira pela frase fixa${consultas.length ? ` (consultas: ${consultas.join(', ')})` : ''}. ` +
      'O segredo não foi enviado nem guardado. Veja em Console › Mister › Segurança.',
    dados: { consultas },
  };
}

/** O texto de um incidente do vigia, com o nome da loja. */
export function situacaoDoVigia(i: { tenantId: string; unidadeId: string | null; regra: string; chave: string; evidencia?: any }, loja: string): Situacao | null {
  const tipo = TIPO_DA_REGRA_DO_VIGIA[i.regra];
  if (!tipo) return null;
  const base = { tenantId: i.tenantId, unidadeId: i.unidadeId ?? null, tipo, chave: `vigia:${i.regra}:${i.chave}` };
  if (tipo === 'impressora') {
    const nome = String(i.evidencia?.impressora ?? i.evidencia?.nome ?? '').trim();
    // O motivo do vigia (F4.4): "sem_responder" ou "aviso" (sem papel, tampa) — o reinício do serviço só serve ao primeiro.
    const motivo = i.evidencia?.motivo === 'sem_responder' || i.evidencia?.motivo === 'aviso' ? i.evidencia.motivo : null;
    return {
      ...base,
      titulo: `${loja} · impressora${nome ? ` ${nome}` : ''} parada`,
      detalhe: 'Confira se ela está ligada, com papel e no cabo ou na rede.',
      ...(motivo ? { dados: { motivo } } : {}),
    };
  }
  if (tipo === 'servidor_sem_sinal')
    return { ...base, titulo: `${loja} · servidor sem sinal`, detalhe: 'Confira se o computador do servidor está ligado e com internet.', dados: { pedidosEsperando: i.evidencia?.pedidosEsperando ?? null } };
  return { ...base, titulo: `${loja} · ${PROBLEMA_TECNICO[i.regra] ?? 'problema no servidor'}`, detalhe: 'O suporte da DMS já foi avisado e cuida disso.' };
}

/** O caixa aberto há mais de 24 horas. */
export function situacaoDoCaixa(c: { tenantId: string; unidadeId: string | null; id: string; horas: number; abertoPor: string | null; origem: string }, loja: string): Situacao {
  const dias = Math.floor(c.horas / 24);
  const ha = dias >= 2 ? `há ${dias} dias` : `há ${c.horas} horas`;
  return {
    tenantId: c.tenantId,
    unidadeId: c.unidadeId,
    tipo: 'caixa_24h',
    chave: `caixa:${c.id}`,
    titulo: `${loja} · caixa ${c.origem === 'delivery' ? 'do delivery' : 'do balcão'} aberto ${ha}${c.abertoPor ? ` (aberto por ${c.abertoPor})` : ''}`,
    detalhe: 'Feche o caixa no Regem para conferir o dinheiro e começar um turno novo.',
    dados: { horas: c.horas },
  };
}

/** As etapas em que o pedido pode ficar parado. */
export const ETAPAS_DO_PEDIDO_PARADO = ['novo', 'confirmado', 'pronto'] as const;
/** Pedido mais velho que isto não avisa: é pendência antiga do turno (a tela do turno trata), não pedido parado agora. */
export const PEDIDO_PARADO_JANELA_H = 6;

export interface PedidoParado {
  id: string;
  tenantId: string;
  unidadeId: string | null;
  canal: string | null;
  numero: number | string | null;
  displayId: string | null;
  status: (typeof ETAPAS_DO_PEDIDO_PARADO)[number];
  /** O tempo escolhido pela empresa (15, 20 ou 30 min). */
  parametro: number;
}

/**
 * O pedido que não andou além do tempo escolhido, citado como no quadro do Delivery ("#284 · iFood 4821"). Três etapas:
 *  • novo: sem aceite (desde que chegou);
 *  • confirmado: aceito e ainda não pronto (desde o aceite);
 *  • pronto de ENTREGA: sem sair para a entrega (desde que ficou pronto). A retirada pronta espera o cliente.
 * "A caminho" não entra: o tempo de rua depende da distância, e o canal conclui por conta própria. Um aviso por pedido e
 * etapa: andou, resolve; parou de novo na etapa seguinte, é outro aviso.
 */
export function situacaoDoPedidoParado(p: PedidoParado, loja: string): Situacao {
  const pedido = `pedido ${pedidoComoNoQuadro(p)}`;
  const tempo = `há mais de ${p.parametro} min`;
  const base = {
    tenantId: p.tenantId,
    unidadeId: p.unidadeId,
    tipo: 'pedido_parado' as const,
    chave: `pedido:${p.id}:${p.status}`,
    // O pedido e a etapa ficam no aviso: enquanto ele não andar, o aviso aberto continua (ver `pedidosParados`).
    dados: { pedidoId: p.id, etapa: p.status, parametro: p.parametro },
  };
  if (p.status === 'novo')
    return { ...base, titulo: `${loja} · ${pedido} sem aceite ${tempo}`, detalhe: `Aceite ou recuse ${noGuia('aceitar-avancar', 'AVANÇAR')}.` };
  if (p.status === 'confirmado')
    // "Consta": o Regem só sabe a situação que o canal ou o painel informou. O pedido pode já ter saído sem ninguém marcar.
    return {
      ...base,
      titulo: `${loja} · ${pedido} aceito ${tempo} e ainda consta em produção`,
      detalhe: `Se já saiu, atualize ${noGuia('aceitar-avancar', 'AVANÇAR')}. Se não saiu, confira na cozinha.`,
    };
  return { ...base, titulo: `${loja} · ${pedido} pronto ${tempo} sem sair para a entrega`, detalhe: `Confira o entregador e despache ${noGuia('aceitar-avancar', 'Despachar')}.` };
}

const MOTIVO_DA_CHAVE: Record<string, string> = {
  sem_credito: 'a chave de IA está sem crédito',
  teto_atingido: 'a conta de IA chegou ao limite de gasto',
  chave_recusada: 'a chave de IA foi recusada',
};
/** A chave de IA da empresa parou. */
export function situacaoDaChave(t: { tenantId: string; situacao: string }): Situacao | null {
  const motivo = MOTIVO_DA_CHAVE[t.situacao];
  if (!motivo) return null;
  return {
    tenantId: t.tenantId,
    unidadeId: null,
    tipo: 'chave_ia',
    chave: 'chave_ia',
    titulo: `A IA do Mister parou: ${motivo}`,
    detalhe: 'As perguntas e os relatórios esperam a chave voltar. Veja no Regem, no menu Mister, em "IA e uso".',
    dados: { situacao: t.situacao },
  };
}

/** Onde a pessoa resolve, pelo guia de uso (o caminho e o botão do guia são conferidos contra o menu e as telas — V65). */
function noGuia(id: string, botao?: string): string {
  const s = GUIA_DE_USO.find((x) => x.id === id);
  if (!s) return 'no Regem';
  const b = botao && s.botoes.includes(botao) ? `, em "${botao}"` : '';
  return `em ${s.caminho.join(' › ')}${b}`;
}

/** Os marcos do certificado: um lembrete a 60, 30, 15, 7 e 1 dia, e outro quando vence. */
export const MARCOS_DO_CERTIFICADO = [60, 30, 15, 7, 1] as const;

/** O marco de agora, pela MESMA conta da tela (`diasParaVencer`: abaixo de zero, vencido). Fora dos 60 dias, nenhum. */
export function marcoDoCertificado(dias: number): string | null {
  if (!Number.isFinite(dias)) return null;
  if (dias < 0) return 'vencido';
  const m = [...MARCOS_DO_CERTIFICADO].reverse().find((x) => dias <= x);
  return m === undefined ? null : String(m);
}

const diaMesNoFuso = (d: Date): string => d.toLocaleDateString('pt-BR', { timeZone: FUSO_OPERACAO, day: '2-digit', month: '2-digit' });

/**
 * O certificado digital da nota perto de vencer (ou vencido), numa loja com a emissão ligada ou com a busca das notas de compra
 * pela SEFAZ ligada (mig 612 — o mesmo certificado; `usos` diz o que ele faz). A chave é a do certificado — a troca de marco não
 * abre outro episódio: vira um lembrete (`dados.marco`). O título leva a DATA, não os dias, para não mudar todo dia (o desfecho
 * repete o título); o que muda com o uso é só o detalhe.
 */
export function situacaoDoCertificadoDaLoja(
  c: { tenantId: string; unidadeId: string | null; credencialId: string; validoAte: Date },
  loja: string,
  agora: Date,
  usos: { emite: boolean; buscaNotas: boolean } = { emite: true, buscaNotas: false },
): Situacao | null {
  if (!usos.emite && !usos.buscaNotas) return null;
  const dias = diasParaVencer(c.validoAte, agora);
  const marco = marcoDoCertificado(dias);
  if (!marco) return null;
  const data = diaMesNoFuso(c.validoAte);
  const falta = dias === 0 ? 'Vence hoje.' : dias === 1 ? 'Vence amanhã.' : `Faltam ${dias} dias.`;
  const vencido = marco === 'vencido';
  const efeito = usos.emite
    ? vencido
      ? `Nenhuma nota fiscal sai, nem em contingência${usos.buscaNotas ? ', e o Regem não busca as notas de compra na SEFAZ' : ''}, até o certificado novo. `
      : `${falta} Sem certificado válido, nenhuma nota fiscal sai, nem em contingência${usos.buscaNotas ? ', e o Regem não busca as notas de compra na SEFAZ' : ''}. `
    : vencido
      ? 'O Regem não busca as notas de compra na SEFAZ nem responde a elas até o certificado novo. '
      : `${falta} Sem certificado válido, o Regem não busca as notas de compra na SEFAZ nem responde a elas. `;
  return {
    tenantId: c.tenantId,
    unidadeId: c.unidadeId,
    tipo: 'certificado',
    chave: `certificado:${c.credencialId}`,
    titulo: vencido ? `${loja} · certificado digital da nota venceu em ${data}` : `${loja} · certificado digital da nota vence em ${data}`,
    detalhe: efeito + `Renove com a certificadora e envie o novo ${noGuia('configurar-nota', 'Certificado A1 (.pfx)')}.`,
    dados: { marco, dias, venceEm: data },
  };
}

/** A nota fiscal que gastou todas as reconsultas e segue sem resposta da SEFAZ. */
export function situacaoDaNotaSemResposta(
  n: { tenantId: string; unidadeId: string | null; id: string; numero: number; serie: number; tentativas: number; emitidaEm: Date | null },
  loja: string,
): Situacao {
  const quando = n.emitidaEm ? `Emitida em ${diaMesNoFuso(n.emitidaEm)} às ${horaNoFuso(n.emitidaEm)}; o` : 'O';
  return {
    tenantId: n.tenantId,
    unidadeId: n.unidadeId,
    tipo: 'nota_sem_resposta',
    chave: `nota:${n.id}`,
    titulo: `${loja} · nota fiscal nº ${n.numero} (série ${n.serie}) sem resposta da SEFAZ`,
    detalhe: `${quando} Regem consultou ${n.tentativas} vezes e parou. Consulte de novo ${noGuia('nota-fiscal', 'Consultar na SEFAZ')}; se continuar sem resposta, fale com o suporte.`,
    dados: { numero: n.numero, serie: n.serie, tentativas: n.tentativas },
  };
}

/** O nome de um botão do guia, entre aspas — só se o guia o confere naquela seção (senão, nada). */
function botaoDoGuia(id: string, botao: string): string {
  return GUIA_DE_USO.find((x) => x.id === id)?.botoes.includes(botao) ? `"${botao}"` : '';
}

const duracaoCurta = (minutos: number): string =>
  minutos < 60 ? `${minutos} min` : `${Math.floor(minutos / 60)} h ${String(minutos % 60).padStart(2, '0')} min`;

const MOTIVO_DO_IFOOD = (m: string | null): string => {
  if (m === 'sem_resposta') return 'o iFood não responde';
  if (m === 'sem_token') return 'o iFood não liberou o acesso do Regem';
  if (m === 'http_401' || m === 'http_403') return 'o iFood recusou o acesso do Regem';
  return 'o iFood respondeu com erro';
};

/**
 * O iFood sem responder ao Regem (a busca de pedidos falhando) há pelo menos `POLLER_ERRO_APOS_MS` — o mesmo tempo em que a
 * telemetria passa a tratar como erro. Antes disso é falha passageira: a próxima volta (30 s) tenta de novo. O título leva
 * desde quando (não muda enquanto dura); quanto tempo vai no detalhe.
 */
export function situacaoDoIfoodSemResposta(
  i: { tenantId: string; unidadeId: string | null; integracaoId: string; desde: Date; motivo: string | null },
  loja: string,
  agora: Date,
): Situacao | null {
  const ms = agora.getTime() - i.desde.getTime();
  if (!Number.isFinite(ms) || ms < POLLER_ERRO_APOS_MS) return null;
  const minutos = Math.floor(ms / 60_000);
  return {
    tenantId: i.tenantId,
    unidadeId: i.unidadeId,
    tipo: 'canal_desconectado',
    chave: `canal:ifood:${i.integracaoId}`,
    titulo: `${loja} · pedidos do iFood sem chegar ao Regem desde ${diaMesNoFuso(i.desde)} às ${horaNoFuso(i.desde)}`,
    detalhe:
      `Há ${duracaoCurta(minutos)} ${MOTIVO_DO_IFOOD(i.motivo)}. Enquanto isso, aceite os pedidos pelo Gestor de Pedidos do iFood. ` +
      `Se continuar, confira a ligação ${noGuia('ligar-ifood-99', 'Integrações')} ou fale com o suporte.`,
    dados: { canal: 'ifood', minutos, motivo: i.motivo },
  };
}

/** A 99 recusou o login do Regem (o último pedido de acesso voltou com código de recusa; -1 é rede, não recusa). */
export function situacaoDa99SemLogin(
  i: { tenantId: string; unidadeId: string | null; integracaoId: string; errno: number },
  loja: string,
): Situacao | null {
  if (!(Number.isFinite(i.errno) && i.errno > 0)) return null;
  const botao = botaoDoGuia('ligar-ifood-99', 'Conectar com 99Food');
  return {
    tenantId: i.tenantId,
    unidadeId: i.unidadeId,
    tipo: 'canal_desconectado',
    chave: `canal:99:${i.integracaoId}`,
    titulo: `${loja} · a 99 recusou o login do Regem`,
    detalhe:
      `Sem o login, o Regem não confirma os pedidos da 99 nem avisa a saída para entrega (código ${i.errno}). ` +
      `Conecte de novo ${noGuia('ligar-ifood-99', 'Integrações')}${botao ? `, no botão ${botao}` : ''}.`,
    dados: { canal: '99', errno: i.errno },
  };
}

/** Os nomes que o aviso do chat cita, como estão no programa da ponte e no instalador (a spec confere nos dois — V65). */
export const PONTE_ICONE = 'Regem · Ponte do chat';
export const PONTE_MENU_ABRIR_IFOOD = 'Abrir o Gestor do iFood';
export const PONTE_MENU_ABRIR_99 = 'Abrir a 99 (conta principal)';
export const PONTE_MENU_SAIR = 'Sair da ponte';
export const PONTE_ATALHO = 'Regem Ponte do chat';
/** O menu do ícone só abre com o botão direito: o clique comum abre a janela "Estado da ponte". */
const NO_ICONE_DA_PONTE = `clique com o botão direito no ícone "${PONTE_ICONE}", perto do relógio`;

/**
 * O CHAT do iFood sem ninguém respondendo (16/11/2026): a ponte do chat está ligada nos ajustes, mas nenhum PC responde
 * pelo iFood — o Gestor dentro da ponte caiu para a tela de login (`sem_login`), a página dele não abriu naquele PC
 * (`pagina_nao_abriu`, a ponte 0.8.2 — ERR-2103: entrar de novo não resolve, e ela tenta sozinha) ou a ponte parou de dar sinal
 * (`sem_sinal`). Na loja, em 16/11, isso durou mais de duas horas sem ninguém saber: os avisos "saiu" pararam na fila e o
 * cliente ficou sem resposta. É o mesmo tipo do canal desconectado (vai ao gerente e à tela da loja): para quem opera, é o
 * iFood que parou. Um aviso por loja (não por PC); o título não leva hora nem contagem, para não mudar enquanto dura.
 * Quem chama só ABRE com pedido do iFood em andamento (`pedidos`) — a ponte desligada de madrugada não incomoda ninguém.
 */
export function situacaoDoChatSemResposta(
  c: { tenantId: string; unidadeId: string | null; motivo: MotivoDoChatSemResposta; ponte: string; maquina: string | null; pedidos: number },
  loja: string,
): Situacao {
  const nome = String(c.ponte ?? '').trim();
  const pc = nome ? ` "${nome}"` : '';
  const onde = c.maquina ? ` (${c.maquina})` : '';
  const enquanto = 'Até lá, responda os clientes pelo Gestor de Pedidos do iFood.';
  const pedidos = c.pedidos > 0 ? ` Há ${c.pedidos} ${c.pedidos === 1 ? 'pedido' : 'pedidos'} do iFood em andamento.` : '';
  // a janela em branco (a ponte até a 0.8.1 não tentava de novo) parece falta de login: fechar e abrir o programa resolve
  const reabrir = `"${PONTE_MENU_SAIR}" e abra de novo o "${PONTE_ATALHO}" pelo atalho da Área de trabalho`;
  const textos: Record<MotivoDoChatSemResposta, { titulo: string; detalhe: string }> = {
    sem_login: {
      titulo: `a ponte do chat${pc} está sem login no iFood`,
      detalhe:
        `No computador da ponte${onde}, ${NO_ICONE_DA_PONTE}, depois em "${PONTE_MENU_ABRIR_IFOOD}", e entre com o login da loja nessa janela ` +
        `(o login feito em outro navegador não vale). Se a janela estiver em branco, não é o login: no mesmo ícone, clique em ${reabrir}.`,
    },
    pagina_nao_abriu: {
      titulo: `a página do iFood não abriu na ponte do chat${pc}`,
      detalhe:
        `Não é o login: a ponte tenta abrir a página de novo sozinha, sem parar. Se demorar, no computador da ponte${onde}, ` +
        `${NO_ICONE_DA_PONTE}, depois em ${reabrir}.`,
    },
    sem_sinal: {
      titulo: `a ponte do chat${pc} parou de dar sinal`,
      detalhe: `O computador da ponte${onde} está desligado, sem internet ou com o programa fechado. Ligue o computador e abra o "${PONTE_ATALHO}" pelo atalho da Área de trabalho.`,
    },
  };
  const { titulo, detalhe } = textos[c.motivo];
  return {
    tenantId: c.tenantId,
    unidadeId: c.unidadeId,
    tipo: 'canal_desconectado',
    chave: `chat:ifood:${c.unidadeId ?? 'empresa'}`,
    titulo: `${loja} · chat do iFood sem resposta: ${titulo}`,
    detalhe: `${detalhe} ${enquanto}${pedidos}`,
    dados: { canal: 'ifood', chat: true, motivo: c.motivo, pedidos: c.pedidos },
  };
}

/**
 * O CHAT que parou de ENVIAR (24/12/2026, ERR-1942; a regra em `ponte-chat/canal-mudo.ts`), para a loja: a ponte está ligada e
 * logada, lê o que o cliente escreve, e nada do que o Regem manda sai. O que a loja faz: responder pela tela da plataforma e, na
 * 99, fechar a caixa que ficou aberta na frente do chat — quando é isso, ela mesma resolve. O título não leva hora nem
 * contagem, para não mudar enquanto dura; o porquê técnico vai só à DMS (`situacaoDoChatQueNaoEnvia`).
 */
export function situacaoDoChatMudo(c: ChatMudo): Situacao {
  const caixa = c.canal === '99food' ? caixaNaFrente(c.erro) : null;
  const onde = c.maquina ? ` (${c.maquina})` : '';
  const fechar =
    caixa === null
      ? ''
      : `Há uma janela da 99 aberta na frente do chat${caixa ? ` ("${caixa}")` : ''}: no computador da ponte${onde}, ` +
        `${NO_ICONE_DA_PONTE}, depois em "${PONTE_MENU_ABRIR_99}", e feche essa janela. `;
  return {
    tenantId: c.tenantId,
    unidadeId: c.unidadeId,
    tipo: 'canal_desconectado',
    chave: chaveDoMudo(c),
    titulo: `${c.loja} · chat ${doChat(c.canal)} parou de enviar as mensagens do Regem`,
    detalhe:
      `${fechar}${fechar ? 'Até lá, responda' : 'Responda'} os clientes pelo ${TELA_DA_PLATAFORMA[c.canal]}: o que o robô e os avisos automáticos escrevem não sai, ` +
      'e as conversas sem resposta entram em Atendimento. Volta sozinho quando uma mensagem sair. O suporte da DMS também recebeu este aviso.',
    dados: { canal: c.canal, chat: true, motivo: 'mudo', falhas: c.falhas },
  };
}

// ───────────────────────────── o boleto perto de vencer (M3a parte 4) ─────────────────────────────

/** A hora da loja em que o dia do boleto vira: antes dela, ainda vale o dia anterior (ninguém recebe aviso de madrugada). */
export const HORA_DO_AVISO_DO_BOLETO = 9;
/** O boleto vencido e não pago fica na lista até 30 dias depois (aí sai calado). */
export const BOLETO_VENCIDO_ATE_DIAS = 30;

/** O "hoje" do aviso do boleto: o dia da loja, ou o anterior antes das 9h. */
export function diaDoAvisoDoBoleto(agora: Date): string {
  const hoje = dataNoFuso(agora);
  return Number(horaNoFuso(agora).slice(0, 2)) < HORA_DO_AVISO_DO_BOLETO ? somarDias(hoje, -1) : hoje;
}

export interface BoletoAVencer {
  tenantId: string;
  unidadeId: string | null;
  tituloId: string;
  documentoId: string;
  beneficiario: string | null;
  valorCentavos: number;
  vencimento: string;
  linhaDigitavel: string | null;
  /** O Pix copia e cola impresso no boleto (CRC conferido na leitura), quando tinha (4b). Vai na mensagem seguinte. */
  pix?: string | null;
  /** Dias do "hoje" do aviso até o vencimento (negativo = venceu). */
  dias: number;
}

/**
 * O boleto lançado por foto, em aberto, perto de vencer. O marco ("antes", "dia", "vencido") muda uma vez e vira
 * lembrete; a antecedência escolhida pela empresa decide quando abre (a volta confere `dias` contra a regra). A chave é a
 * da conta a pagar: pago ou cancelado, o aviso fecha.
 */
export function situacaoDoBoleto(b: BoletoAVencer): Situacao {
  const dia = `${b.vencimento.slice(8, 10)}/${b.vencimento.slice(5, 7)}`;
  const reais = (b.valorCentavos / 100).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const quem = b.beneficiario ?? 'boleto';
  const quando =
    b.dias > 1 ? `vence em ${b.dias} dias (${dia})` : b.dias === 1 ? `vence amanhã (${dia})` : b.dias === 0 ? `vence hoje (${dia})` : `venceu em ${dia} e não foi marcado como pago`;
  return {
    tenantId: b.tenantId,
    unidadeId: b.unidadeId,
    tipo: 'boleto_vencendo',
    chave: `boleto:${b.tituloId}`,
    titulo: `Boleto ${quando} · ${quem} · R$ ${reais}`,
    detalhe:
      (b.linhaDigitavel
        ? `Linha digitável: ${b.linhaDigitavel}`
        : 'Este boleto entrou sem a linha digitável (a foto não tinha o código de barras).') +
      // Rodada 7, MIS-F-07: para quem vai o Pix, ao lado do código (confira no app do banco antes de pagar).
      (b.pix
        ? `\n\nEste boleto tem Pix: o copia e cola vem na próxima mensagem.${recebedorDoPix(b.pix) ? ` Pix para: ${recebedorDoPix(b.pix)}.` : ''}`
        : '') +
      '\n\nPague no banco e toque em "Já paguei" para dar baixa.',
    dados: {
      marco: b.dias > 0 ? 'antes' : b.dias === 0 ? 'dia' : 'vencido',
      documentoId: b.documentoId,
      tituloId: b.tituloId,
      vencimento: b.vencimento,
      dias: b.dias,
      ...(b.pix ? { pix: b.pix } : {}),
    },
  };
}

/** Um pedido com linhas recebidas com "não sei" (mig 504) — o que a volta lê para o aviso da validade pendente. */
export interface ValidadePendente {
  tenantId: string;
  unidadeId: string | null;
  listaId: string;
  pedido: string;
  recebidaEm: string | Date | null;
  itens: number;
  nomes: string[];
  /** O "hoje" do aviso (vira às 9h da loja, como o do boleto): é o marco que faz o aviso aberto lembrar uma vez por dia. */
  dia: string;
}

/**
 * A validade pendente de um pedido (P1 de "Pedidos e recebimento", PR-2). A chave é do pedido: a última linha informada fecha o
 * aviso. O marco é o dia do aviso — muda às 9h da loja e o aviso aberto lembra pelo WhatsApp, uma vez por dia.
 */
export function situacaoDaValidadePendente(v: ValidadePendente): Situacao {
  const recebido = v.recebidaEm ? dataNoFuso(new Date(v.recebidaEm as any)) : null;
  const nomes = v.nomes.slice(0, 3).join(', ') + (v.itens > Math.min(v.nomes.length, 3) ? ` e mais ${v.itens - Math.min(v.nomes.length, 3)}` : '');
  return {
    tenantId: v.tenantId,
    unidadeId: v.unidadeId,
    tipo: 'validade_pendente',
    chave: `validade:${v.listaId}`,
    titulo: `Falta a validade de ${v.itens === 1 ? '1 item recebido' : `${v.itens} itens recebidos`}: ${nomes} (${v.pedido}${recebido ? `, recebido em ${recebido.slice(8, 10)}/${recebido.slice(5, 7)}` : ''})`,
    detalhe: 'Responda a data (ex.: "a carne vence 02/12") ou informe em Estoque › Pedidos › Validade pendente.',
    dados: { marco: v.dia, listaId: v.listaId, itens: v.itens },
  };
}

// ───────────────────────────── o pedido atrasado (P3 de "Pedidos e recebimento", PR-6) ─────────────────────────────

/** A hora da loja em que o dia do aviso do pedido atrasado vira: o aviso sai às 10h do dia seguinte à previsão (PR-6). */
export const HORA_DO_AVISO_DE_ATRASO = 10;

/** O "hoje" do aviso do pedido atrasado: o dia da loja, ou o anterior antes das 10h. A previsão anterior a ele está atrasada. */
export function diaDoAvisoDeAtraso(agora: Date): string {
  const hoje = dataNoFuso(agora);
  return Number(horaNoFuso(agora).slice(0, 2)) < HORA_DO_AVISO_DE_ATRASO ? somarDias(hoje, -1) : hoje;
}

/** Um pedido de compra ainda aberto com a previsão de recebimento para trás — o que a volta lê. */
export interface PedidoAtrasado {
  tenantId: string;
  unidadeId: string | null;
  listaId: string;
  pedido: string;
  fornecedor: string | null;
  /** A previsão de recebimento (AAAA-MM-DD). */
  previsao: string;
  /** O dia do aviso (`diaDoAvisoDeAtraso`): o marco que faz o aviso aberto lembrar uma vez por dia. */
  dia: string;
}

/**
 * O pedido atrasado (PR-6). A chave é do pedido: recebido ou excluído, ele sai da lista e o aviso fecha. O título conta os dias
 * de atraso (a renovação regrava o título) e o marco é o dia, então o aviso aberto lembra pelo WhatsApp uma vez por dia.
 */
export function situacaoDoPedidoAtrasado(p: PedidoAtrasado): Situacao {
  const dias = Math.max(1, Math.round((Date.parse(`${p.dia}T12:00:00Z`) - Date.parse(`${p.previsao}T12:00:00Z`)) / 86_400_000));
  const nome = p.fornecedor ? `${p.pedido} · ${p.fornecedor}` : p.pedido;
  return {
    tenantId: p.tenantId,
    unidadeId: p.unidadeId,
    tipo: 'pedido_atrasado',
    chave: `atraso:${p.listaId}`,
    titulo: `Tem pedido de fornecedor em aberto para receber: ${nome} (previsão ${p.previsao.slice(8, 10)}/${p.previsao.slice(5, 7)}, ${dias === 1 ? '1 dia' : `${dias} dias`} de atraso)`,
    detalhe: 'Quando chegar, receba em Estoque › Pedidos › Conferir e receber. Se a data mudou, toque em "Mudar a previsão".',
    dados: { marco: p.dia, listaId: p.listaId, previsao: p.previsao, diasDeAtraso: dias },
  };
}

// ───────────────────────────── o feriado chegando (H2b dos dias especiais) ─────────────────────────────

/** A hora da loja em que o aviso do feriado abre: 10 dias antes, às 10h (o protótipo, "No Mister"). */
export const HORA_DO_AVISO_DO_FERIADO = 10;
export const DIAS_DO_AVISO_DO_FERIADO = 10;

/** O "hoje" do aviso do feriado: o dia da loja, ou o anterior antes das 10h. O feriado até 10 dias depois dele entra. */
export function diaDoAvisoDoFeriado(agora: Date): string {
  const hoje = dataNoFuso(agora);
  return Number(horaNoFuso(agora).slice(0, 2)) < HORA_DO_AVISO_DO_FERIADO ? somarDias(hoje, -1) : hoje;
}

/** Um feriado sem resposta de uma empresa (`DiasEspeciaisService.semResposta`), o que a volta lê. */
export interface FeriadoChegando {
  tenantId: string;
  chave: string;
  data: string;
  nome: string;
  /** O horário da semana daquele dia ("18:00 às 00:00", "o dia inteiro") ou `null` (fechada). */
  normal: string | null;
}

const NOME_DO_DIA_LONGO = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'];
const diaLongo = (d: string) => NOME_DO_DIA_LONGO[new Date(`${d}T12:00:00Z`).getUTCDay()];
const porExtensoDoFeriado = (d: string) => {
  const nome = diaLongo(d);
  return `${nome.charAt(0).toUpperCase()}${nome.slice(1)}, ${d.slice(8, 10)}/${d.slice(5, 7)}`;
};

/**
 * O feriado chegando. A chave é a do feriado (a mesma de `feriado_chave`): a loja respondeu (na tela, na faixa ou pelo
 * Mister), ele sai da lista e o aviso fecha. Sem lembrete: o marco é a data do feriado (o aviso pergunta uma vez).
 */
export function situacaoDoFeriadoChegando(f: FeriadoChegando): Situacao {
  return {
    tenantId: f.tenantId,
    unidadeId: null,
    tipo: 'feriado_chegando',
    chave: `feriado:${f.chave}`,
    titulo: `${porExtensoDoFeriado(f.data)}, é ${f.nome}`,
    detalhe: `Como a loja fica nesse dia? Até você responder, vale o horário de ${diaLongo(f.data)} (${f.normal ?? 'fechada'}).`,
    dados: { marco: f.data, chave: f.chave, data: f.data, nome: f.nome, normal: f.normal },
  };
}

/** Os botões do aviso do feriado: "Fechada", "Horário normal" e "Outro horário" (o protótipo). */
export const PREFIXO_DO_FERIADO = 'fer:';
const CHAVE_DO_FERIADO = /^[a-z_]+:[A-Za-z0-9:_-]{1,90}$/;
export const botoesDoFeriado = (chave: unknown) =>
  typeof chave === 'string' && CHAVE_DO_FERIADO.test(chave)
    ? [
        { id: `${PREFIXO_DO_FERIADO}f:${chave}`, titulo: 'Fechada' },
        { id: `${PREFIXO_DO_FERIADO}n:${chave}`, titulo: 'Horário normal' },
        { id: `${PREFIXO_DO_FERIADO}o:${chave}`, titulo: 'Outro horário' },
      ]
    : [];

export function lerBotaoDoFeriado(botaoId: unknown): { acao: 'fechada' | 'normal' | 'outro'; chave: string } | null {
  const m = /^fer:([fno]):(.+)$/.exec(String(botaoId ?? ''));
  if (!m || !CHAVE_DO_FERIADO.test(m[2])) return null;
  return { acao: m[1] === 'f' ? 'fechada' : m[1] === 'n' ? 'normal' : 'outro', chave: m[2] };
}

export const TEXTOS_DO_FERIADO = {
  outro: (quando: string, nome: string) =>
    `Qual o horário de ${quando} (${nome})? Responda aqui, por exemplo: "nesse dia abrimos das 18h às 21h". Eu mostro o que vou gravar e peço o seu PIN.`,
  respondido: 'Esse feriado já foi respondido: o aviso fechou.',
  naoDisponivel: 'Só o presidente e o gerente mudam o horário da loja.',
  pelaTela: 'Responda pela tela: Delivery › Configurações › Horários, em "Próximos feriados sem resposta".',
};

// ───────────────────────────── os candidatos e o turno em aberto (frente 1 da contratação) ─────────────────────────────
// O protótipo `regem-contratacao-intermitente.html` ("Pré-entrevista", bloco 5, e "Vaga CLT"): o Mister avisa fora da fila dos
// clientes, SEM telefone, endereço, bairro ou o texto livre da pessoa (a adaptação pedida pode ser de saúde). Fecham calados
// (sem "Resolvido"): a ficha que mudou, o prazo que passou e o turno que virou vaga não são um problema resolvido.

/** A hora da loja permite ABRIR um aviso de candidato? (Das 8h à meia-noite — ERR-1792; o aberto segue.) */
export function naHoraDosAvisosDeCandidato(agora: Date): boolean {
  return Number(horaNoFuso(agora).slice(0, 2)) >= HORA_DOS_AVISOS_DE_CANDIDATO;
}

const NOME_DO_DIA_CURTO: Record<string, string> = { seg: 'seg.', ter: 'ter.', qua: 'qua.', qui: 'qui.', sex: 'sex.', sab: 'sáb.', dom: 'dom.' };
const ORDEM_DOS_DIAS = ['seg', 'ter', 'qua', 'qui', 'sex', 'sab', 'dom'];

/** "qualquer dia", "de segunda a sexta", "no fim de semana", "de ter. a sáb." ou "seg., qua. e sex." */
export function diasPorExtenso(dias: readonly string[] | null | undefined): string | null {
  const d = ORDEM_DOS_DIAS.filter((x) => (dias ?? []).includes(x));
  if (!d.length) return null;
  if (d.length === 7) return 'qualquer dia';
  const juntos = d.join(',');
  if (juntos === 'seg,ter,qua,qui,sex') return 'de segunda a sexta';
  if (juntos === 'sab,dom') return 'no fim de semana';
  const seguidos = d.length >= 3 && d.every((x, i) => i === 0 || ORDEM_DOS_DIAS.indexOf(x) === ORDEM_DOS_DIAS.indexOf(d[i - 1]) + 1);
  if (seguidos) return `de ${NOME_DO_DIA_CURTO[d[0]]} a ${NOME_DO_DIA_CURTO[d[d.length - 1]]}`;
  const nomes = d.map((x) => NOME_DO_DIA_CURTO[x]);
  return nomes.length === 1 ? nomes[0] : `${nomes.slice(0, -1).join(', ')} e ${nomes[nomes.length - 1]}`;
}

/** "10h", "10h30" (a hora da Escala, "10:00:00" ou "10:30"). */
const horaDoTurno = (h: string | null | undefined): string => {
  const m = /^(\d{1,2}):(\d{2})/.exec(String(h ?? ''));
  if (!m) return String(h ?? '');
  return `${Number(m[1])}h${m[2] === '00' ? '' : m[2]}`;
};

/** O que a volta lê de uma ficha de candidato para os avisos (os nomes das colunas da mig 580, em camelCase). */
export interface FichaDoAviso extends RespostasParaPendencias {
  tenantId: string;
  unidadeId: string | null;
  candidatoId: string;
  loja: string;
  nome: string | null;
  /** O nome da função (da Página de vagas) ou da vaga CLT, e a escala da vaga CLT ("5x2"), se for ela. */
  funcao: string | null;
  escalaDaVaga?: string | null;
  dias?: string[] | null;
  experiencia?: string | null;
}

const quemE = (f: FichaDoAviso): string => {
  const nome = String(f.nome ?? '').trim() || 'Candidato sem o nome';
  const funcao = f.funcao ? `${f.funcao}${f.escalaDaVaga ? ` (vaga CLT ${f.escalaDaVaga})` : ''}` : null;
  return funcao ? `${nome} · ${funcao}` : nome;
};

const TIPO_DE_VAGA_NO_AVISO: Record<string, string> = { horista: 'intermitente', fixa: 'só vaga fixa', tanto: 'intermitente ou vaga fixa' };
const TURNO_NO_AVISO: Record<string, string> = { dia: 'de dia', noite: 'à noite', tanto: 'de dia ou à noite' };

/** "Quer: intermitente, à noite, qualquer dia. Já trabalhou na função. Tem a Carteira de Trabalho Digital." */
export function oQueOCandidatoQuer(f: FichaDoAviso): string | null {
  const partes = [TIPO_DE_VAGA_NO_AVISO[String(f.tipoVaga ?? '')], TURNO_NO_AVISO[String(f.turno ?? '')], diasPorExtenso(f.dias)].filter(Boolean);
  const frases: string[] = [];
  if (partes.length) frases.push(`Quer: ${partes.join(', ')}.`);
  if (f.experiencia === 'sim') frases.push('Já trabalhou na função.');
  else if (f.experiencia === 'primeiro') frases.push('Ainda não trabalhou na função.');
  if (f.ctpsDigital === 'tem') frases.push('Tem a Carteira de Trabalho Digital.');
  return frases.length ? frases.join(' ') : null;
}

/** "⚠️ Pendência: sem ônibus na volta do turno da noite." — pela MESMA regra da tela (`pendenciasDoCandidato`, V74). */
export function pendenciasNoAviso(f: RespostasParaPendencias): string | null {
  const p = pendenciasDoCandidato(f).map((x) => `${x.rotulo.charAt(0).toLowerCase()}${x.rotulo.slice(1)}`);
  if (!p.length) return null;
  return `⚠️ ${p.length === 1 ? 'Pendência' : 'Pendências'}: ${p.join('; ')}.`;
}

/**
 * A pré-entrevista concluída. A chave leva o instante da conclusão: a mesma pessoa que refaz a pré-entrevista (voltou do banco
 * de talentos) avisa de novo. Fica aberto enquanto a ficha está "Nova", por até 24 h.
 */
export function situacaoDaPreEntrevistaConcluida(f: FichaDoAviso & { concluidaEm: string }): Situacao {
  return {
    tenantId: f.tenantId,
    unidadeId: f.unidadeId,
    tipo: 'pre_entrevista_concluida',
    chave: `pre:${f.candidatoId}:${f.concluidaEm}`,
    titulo: `Pré-entrevista concluída · loja ${f.loja}`,
    detalhe: [quemE(f), oQueOCandidatoQuer(f), pendenciasNoAviso(f), 'A ficha está em Pessoas › Candidatos.'].filter(Boolean).join('\n'),
    dados: { candidatoId: f.candidatoId },
  };
}

/**
 * O candidato que pediu uma pessoa (na pré-entrevista, dentro ou fora do horário da equipe, ou a explicação da decisão). A chave
 * leva o instante do pedido: o pedido novo, depois de respondido o anterior, avisa de novo.
 */
export function situacaoDoCandidatoQuerPessoa(f: FichaDoAviso & { pedidaEm: string; como: string | null }): Situacao {
  const explicacao = f.como === 'explicacao';
  const fora = f.como === 'fora_do_horario';
  const titulo = explicacao
    ? `Um candidato pediu a explicação da decisão · loja ${f.loja}`
    : `${fora ? 'Fora do horário: um candidato' : 'Um candidato'} pediu para falar com uma pessoa · loja ${f.loja}`;
  const depois = explicacao
    ? 'Responda pela ficha em Pessoas › Candidatos. Este aviso não entra na fila dos pedidos.'
    : fora
      ? 'O atendente disse que a gerente responde por aqui quando a equipe voltar. Responda pela ficha em Pessoas › Candidatos.'
      : 'A pessoa segue com o atendente enquanto espera. Este aviso não entra na fila dos pedidos.';
  return {
    tenantId: f.tenantId,
    unidadeId: f.unidadeId,
    tipo: 'candidato_quer_pessoa',
    chave: `pessoa:${f.candidatoId}:${f.pedidaEm}`,
    titulo,
    detalhe: `${quemE(f)}\n${depois}`,
    dados: { candidatoId: f.candidatoId },
  };
}

/** Um turno da Escala sem ninguém há semanas (`turno_em_aberto`, preenchido pela rotina da Escala), o que a volta lê. */
export interface TurnoEmAbertoDoAviso {
  tenantId: string;
  unidadeId: string;
  turnoEmAbertoId: string;
  loja: string;
  posto: string;
  dias: string[];
  inicio: string;
  fim: string;
  semanas: number;
}

/** O turno em aberto que se repete: um aviso por linha aberta (a que virou vaga, foi resolvida ou dispensada fecha calada). */
export function situacaoDoTurnoEmAberto(t: TurnoEmAbertoDoAviso): Situacao {
  const dias = diasPorExtenso(t.dias);
  return {
    tenantId: t.tenantId,
    unidadeId: t.unidadeId,
    tipo: 'turno_em_aberto_repete',
    chave: `turno:${t.turnoEmAbertoId}`,
    titulo: `Turno em aberto há ${t.semanas === 1 ? '1 semana' : `${t.semanas} semanas`} · loja ${t.loja}`,
    detalhe: `${t.posto}${dias ? `, ${dias}` : ''}, das ${horaDoTurno(t.inicio)} às ${horaDoTurno(t.fim)}. Dá para abrir uma vaga CLT pela Escala.`,
    dados: { turnoEmAbertoId: t.turnoEmAbertoId, semanas: t.semanas },
  };
}

// ───────────────────────────── o turno sem gente (frente 3 da contratação, fase 7) ─────────────────────────────
// O protótipo, aba "Convocação", seção 7: o turno oferecido aos intermitentes que chega ao último dia de convocar (3 dias corridos
// antes, pelo dia da loja) sem ninguém, ou que fica sem a pessoa depois da recusa. Leva o nome de quem disse que pode e de quem
// não aceitou — vai só ao WhatsApp do presidente e do gerente com "Admissões" (`TIPOS_DE_CANDIDATO`). Fecha calado: o turno que
// ganhou uma convocação, a pessoa ou passou do último dia não é um problema "resolvido".

/** O que a volta lê de um turno oferecido vivo, vago e sem convocação viva. */
export interface TurnoSemGenteDoAviso {
  tenantId: string;
  unidadeId: string;
  ofertaId: string;
  loja: string;
  /** O dia do turno (AAAA-MM-DD) e o horário da Escala ("19:00" ou "19:00:00"). */
  data: string;
  inicio: string;
  fim: string;
  funcao: string;
  /** O dia de hoje NA LOJA (os 3 dias contam pelo dia da loja, nunca pelo UTC — V46). */
  hoje: string;
  /** Das 8h em diante: o lembrete do último dia só vira de dia (de madrugada espera a manhã — ERR-1792). */
  naHora: boolean;
  /** Os nomes de quem disse "posso" e segue valendo (sem quem recusou uma convocação deste turno), na ordem da resposta. */
  podem: string[];
  /** A última convocação deste turno, quando foi recusada ou ficou sem resposta; nula se ninguém foi convocado. */
  recusa: { convocacaoId: string; situacao: 'nao_aceita' | 'sem_resposta'; nome: string; sexo: string | null; respondidaEm: string | null } | null;
  /** O fuso da loja (a hora da recusa, "11h03"). */
  fuso: string | null;
}

/** Quantos nomes o aviso mostra; o resto vira "e mais N". */
const NOMES_NO_AVISO_DO_TURNO = 5;

function nomesDoAvisoDoTurno(podem: string[]): string {
  const xs = podem.map((x) => String(x ?? '').trim()).filter(Boolean);
  if (xs.length <= NOMES_NO_AVISO_DO_TURNO) return listaComE(xs);
  return `${xs.slice(0, NOMES_NO_AVISO_DO_TURNO).join(', ')} e mais ${xs.length - NOMES_NO_AVISO_DO_TURNO}`;
}

/**
 * O aviso "Turno sem gente" (A:291–301), ou nulo quando o turno não pede aviso. Dois casos, cada um com a sua chave — a recusa
 * que chega na mesma volta em que a convocação nasceu ainda abre o aviso dela:
 *  (a) `oferta:<id>` — hoje é o último dia de convocar e ninguém foi convocado: quem disse que pode;
 *  (b) `oferta:<id>:recusa:<convocação>` — a última convocação foi recusada ou ficou sem resposta, até o último dia: quem não
 *      aceitou e quem mais disse que pode. Aberto antes do último dia, lembra uma vez nele (o `marco`), das 8h em diante.
 */
export function situacaoDoTurnoSemGente(t: TurnoSemGenteDoAviso): Situacao | null {
  const ultimoDia = somarDias(t.data, -ANTECEDENCIA_MINIMA_DIAS);
  if (t.hoje > ultimoDia) return null;
  const ehOUltimo = t.hoje === ultimoDia;
  const turno = `${diaCurto(t.data)}, ${horarioCurto(t.inicio, t.fim)} · ${funcaoNaFrase(t.funcao)}`;
  const podem = t.podem.map((x) => String(x ?? '').trim()).filter(Boolean);
  const base = { tenantId: t.tenantId, unidadeId: t.unidadeId, tipo: 'turno_sem_gente' as const, titulo: `Turno sem gente · loja ${t.loja}` };
  if (!t.recusa) {
    if (!ehOUltimo) return null;
    const quem = !podem.length
      ? 'Ninguém disse que pode.'
      : podem.length === 1
        ? `1 pessoa disse que pode: ${nomesDoAvisoDoTurno(podem)}.`
        : `${podem.length} pessoas disseram que podem: ${nomesDoAvisoDoTurno(podem)}.`;
    return {
      ...base,
      chave: `oferta:${t.ofertaId}`,
      detalhe: `${turno} · ninguém convocado.\n${quem}\nHoje é o último dia para convocar com ${ANTECEDENCIA_MINIMA_DIAS} dias corridos.`,
      dados: { ofertaId: t.ofertaId, marco: 'ultimo_dia' },
    };
  }
  const r = t.recusa;
  const hora = r.respondidaEm && !Number.isNaN(new Date(r.respondidaEm).getTime()) ? horaNoFusoDaLoja(new Date(r.respondidaEm), t.fuso) : null;
  const quemRecusou =
    r.situacao === 'sem_resposta'
      ? `${APessoa(r.nome, r.sexo)} não respondeu à convocação no prazo, o que vale como recusa`
      : `${APessoa(r.nome, r.sexo)} não aceitou a convocação${hora ? ` (${hora})` : ''}`;
  const quemMais = !podem.length
    ? `${quemRecusou}, e ninguém mais disse que pode.`
    : `${quemRecusou}. ${nomesDoAvisoDoTurno(podem)} também ${podem.length === 1 ? 'disse que pode' : 'disseram que podem'}.`;
  const depois = ehOUltimo
    ? `Hoje é o último dia para convocar com ${ANTECEDENCIA_MINIMA_DIAS} dias corridos; depois, o turno segue em aberto na Escala.`
    : `Dá para convocar até ${diaCurto(ultimoDia)}; depois, o turno segue em aberto na Escala.`;
  return {
    ...base,
    chave: `oferta:${t.ofertaId}:recusa:${r.convocacaoId}`,
    detalhe: `${turno}.\n${quemMais} ${depois}`,
    dados: { ofertaId: t.ofertaId, convocacaoId: r.convocacaoId, marco: ehOUltimo && t.naHora ? 'ultimo_dia' : 'antes' },
  };
}

/** Os botões do aviso do pedido atrasado: "Já chegou" e "Mudar a previsão" (o protótipo, "No celular"). */
export const PREFIXO_DO_PEDIDO_ATRASADO = 'ped:';
export const botoesDoPedidoAtrasado = (listaId: unknown) =>
  typeof listaId === 'string' && /^[0-9a-f-]{36}$/i.test(listaId)
    ? [
        { id: `${PREFIXO_DO_PEDIDO_ATRASADO}chegou:${listaId}`, titulo: 'Já chegou' },
        { id: `${PREFIXO_DO_PEDIDO_ATRASADO}prev:${listaId}`, titulo: 'Mudar a previsão' },
      ]
    : [];

export function lerBotaoDoPedidoAtrasado(botaoId: unknown): { acao: 'chegou' | 'prev'; listaId: string } | null {
  const m = /^ped:(chegou|prev):([0-9a-f-]{36})$/i.exec(String(botaoId ?? ''));
  return m ? { acao: m[1].toLowerCase() as 'chegou' | 'prev', listaId: m[2].toLowerCase() } : null;
}

export const TEXTOS_DO_PEDIDO_ATRASADO = {
  chegou: (pedido: string) =>
    `Receba o pedido "${pedido}" em Estoque › Pedidos › Conferir e receber: lá você marca o que chegou, de onde veio e a validade. O aviso para quando ele for recebido.`,
  mudar: (pedido: string) => `Para quando fica a nova previsão do pedido "${pedido}"? Responda com o pedido e a data, por exemplo: "a previsão do ${pedido} passa para sexta".`,
  fechado: 'Esse pedido já foi recebido ou excluído: o aviso fechou.',
  naoDisponivel: 'Esse aviso não é para você: o pedido é de outra loja, ou o seu acesso mudou.',
};

/** O boleto entra no aviso desta empresa? Pela antecedência escolhida (o vencido e não pago sempre, até 30 dias). */
export const boletoNoPrazoDoAviso = (dias: number, antecedencia: number | null): boolean => dias >= -BOLETO_VENCIDO_ATE_DIAS && dias <= (antecedencia ?? 3);

// ───────────────────────────── o ponto esquecido (M3e, conversa 19 da versão 3) ─────────────────────────────

/** Um turno da escala com as marcações que caíram na janela dele (de 3 h antes do início a 6 h depois do fim). */
export interface TurnoDoPonto {
  alocacaoId: string;
  tenantId: string;
  unidadeId: string;
  loja: string;
  nome: string;
  /** O dia da escala (AAAA-MM-DD): o turno que vira a meia-noite é do dia em que começou. */
  data: string;
  inicio: string;
  fim: string;
  inicioEm: Date;
  fimEm: Date;
  entradas: number;
  saidas: number;
  /**
   * PS-11 (parte 2 do ponto oficial): a loja bate o ponto na Secullum — as batidas vêm da cópia lida da Secullum, e o ajuste é
   * lá. Sem leitura da Secullum que cubra o momento ("não li"), o aviso NÃO abre (`lidoAte`): nunca "esqueceu" sem saber.
   */
  naSecullum?: boolean;
  /** A última leitura das batidas da Secullum que deu certo (até quando a cópia está em dia); nulo = nunca leu. */
  lidoAte?: Date | null;
}

export const ONDE_AJUSTAR_O_PONTO = 'O ajuste é em Pessoas › Gerenciamento de ponto.';
/** PS-11: na loja com o ponto oficial, o ajuste da batida é na Secullum (o Regem só lê). */
export const ONDE_AJUSTAR_NA_SECULLUM = 'O ajuste é na Secullum, com o motivo.';

/**
 * PS-11: a leitura da Secullum cobre o momento da falta? A entrada que falta pede a leitura DEPOIS do início (+ a folga); a
 * saída, DEPOIS do fim (+ a folga). Sem isso a falta é "não li", não "esqueceu". A loja do Regem (sem `naSecullum`) sempre cobre.
 */
export function leituraCobreAFalta(t: Pick<TurnoDoPonto, 'naSecullum' | 'lidoAte' | 'inicioEm' | 'fimEm'>, falta: 'entrada' | 'saida', folgaMin: number): boolean {
  if (!t.naSecullum) return true;
  if (!t.lidoAte) return false;
  const ponto = (falta === 'entrada' ? t.inicioEm : t.fimEm).getTime() + folgaMin * 60_000;
  return t.lidoAte.getTime() >= ponto;
}
/** O turno a turno ("30 min" e "1 hora depois") some 12 horas depois do fim do turno. */
export const PONTO_POR_TURNO_ATE_H = 12;

/** O que falta no turno agora: a entrada (passou do início) ou a saída (teve entrada, passou do fim e não saiu). */
export function faltaNoTurno(t: Pick<TurnoDoPonto, 'entradas' | 'saidas' | 'inicioEm' | 'fimEm'>, agoraMs: number, folgaMin: number): 'entrada' | 'saida' | null {
  if (t.entradas === 0) return agoraMs >= t.inicioEm.getTime() + folgaMin * 60_000 ? 'entrada' : null;
  if (t.saidas === 0) return agoraMs >= t.fimEm.getTime() + folgaMin * 60_000 ? 'saida' : null;
  return null;
}

const turnoDaFalta = (t: Pick<TurnoDoPonto, 'inicio' | 'fim'>, falta: 'entrada' | 'saida') => (falta === 'saida' ? `turno até ${t.fim}` : `turno das ${t.inicio}`);
/** O nome da marcação que falta, como a pessoa lê. */
const NOME_DA_FALTA = { entrada: 'entrada', saida: 'saída' } as const;

/**
 * As situações do ponto esquecido. Duas formas, e a regra de cada empresa escolhe uma (`pontoNoTempoDoAviso`):
 *  • o resumo do dia seguinte (o padrão): a partir das 10h da loja, os turnos de ONTEM com a entrada ou a saída que falta,
 *    um aviso por loja ("Loja Centro · ponto esquecido ontem, 15/11", com a lista);
 *  • turno a turno (30 min ou 1 hora depois): cada falta é um aviso, até 12 horas depois do fim do turno.
 * Some quando ajustam o ponto (a marcação entra) ou quando passa o tempo — e fecha calado, sem "resolvido".
 */
export function situacoesDoPonto(turnos: TurnoDoPonto[], agora: Date): Situacao[] {
  const agoraMs = agora.getTime();
  const ontem = somarDias(dataNoFuso(agora), -1);
  const menor = Math.min(...QUANDO_DO_PONTO.filter((x) => x > 0));
  const fora: Situacao[] = [];
  for (const t of turnos) {
    const falta = faltaNoTurno(t, agoraMs, menor);
    if (!falta || agoraMs > t.fimEm.getTime() + PONTO_POR_TURNO_ATE_H * 3_600_000) continue;
    if (!leituraCobreAFalta(t, falta, menor)) continue; // PS-11: "não li" nunca vira "esqueceu"
    const desde = (falta === 'entrada' ? t.inicioEm : t.fimEm).getTime();
    fora.push({
      tenantId: t.tenantId,
      unidadeId: t.unidadeId,
      tipo: 'ponto_esquecido',
      chave: `ponto:${t.alocacaoId}:${falta}`,
      titulo: `${t.loja} · ${t.nome} sem a ${NOME_DA_FALTA[falta]} do ponto (${turnoDaFalta(t, falta)})`,
      detalhe: t.naSecullum ? ONDE_AJUSTAR_NA_SECULLUM : ONDE_AJUSTAR_O_PONTO,
      dados: { modo: 'turno', falta, atrasoMin: Math.floor((agoraMs - desde) / 60_000) },
    });
  }
  if (Number(horaNoFuso(agora).slice(0, 2)) >= HORA_DO_RESUMO_DO_PONTO) {
    const porLoja = new Map<string, { t: TurnoDoPonto; linhas: string[] }>();
    for (const t of turnos.filter((x) => x.data === ontem).sort((a, b) => a.nome.localeCompare(b.nome))) {
      const falta = faltaNoTurno(t, agoraMs, 0);
      if (!falta) continue;
      if (!leituraCobreAFalta(t, falta, 0)) continue; // PS-11: sem a leitura que cubra, fica de fora do resumo
      const k = `${t.tenantId}|${t.unidadeId}`;
      const l = porLoja.get(k) ?? { t, linhas: [] };
      l.linhas.push(`• ${t.nome}, sem a ${NOME_DA_FALTA[falta]} (${turnoDaFalta(t, falta)})`);
      porLoja.set(k, l);
    }
    const dia = `${ontem.slice(8, 10)}/${ontem.slice(5, 7)}`;
    for (const { t, linhas } of porLoja.values())
      fora.push({
        tenantId: t.tenantId,
        unidadeId: t.unidadeId,
        tipo: 'ponto_esquecido',
        chave: `ponto:${t.unidadeId}:${ontem}`,
        titulo: `${t.loja} · ponto esquecido ontem, ${dia}`,
        detalhe: `${linhas.join('\n')}\n\n${t.naSecullum ? ONDE_AJUSTAR_NA_SECULLUM : ONDE_AJUSTAR_O_PONTO}`,
        dados: { modo: 'resumo', dia: ontem, faltas: linhas.length },
      });
  }
  return fora;
}

/** A situação do ponto vale para esta empresa? O resumo, para quem escolheu "no dia seguinte"; o turno a turno, pelo tempo. */
export function pontoNoTempoDoAviso(dados: unknown, parametro: number | null): boolean {
  const d = (dados ?? {}) as { modo?: string; atrasoMin?: number };
  const p = parametro ?? 0;
  if (d.modo === 'resumo') return p === 0;
  return p > 0 && Number(d.atrasoMin) >= p;
}

/** Os botões do aviso do boleto (só para o presidente: é quem dá baixa): "Já paguei" e "Ver o PDF" (4b). */
export const botoesDoAvisoDoBoleto = (documentoId: unknown) =>
  typeof documentoId === 'string' && documentoId
    ? [
        { id: `doc:pago:${documentoId}`, titulo: 'Já paguei' },
        { id: `doc:pdf:${documentoId}`, titulo: 'Ver o PDF' },
      ]
    : [];

// ───────────────────────────── as mensagens ─────────────────────────────

/** A mensagem do aviso que abriu (WhatsApp e tela). O arquivo do ponto do mês não é alerta: vai com a pasta (protótipo). */
export const textoDoAviso = (s: { titulo: string; detalhe?: string | null; tipo?: string }): string =>
  `${EMOJI_DO_AVISO[s.tipo ?? ''] ?? '⚠️'} ${s.titulo}.${s.detalhe ? `\n\n${s.detalhe}` : ''}`;
/** O sinal de cada aviso que não é alerta (o resto vai com ⚠️). PC11c: a aprovação vencendo e o plano acabando, como no P49. */
const EMOJI_DO_AVISO: Record<string, string> = {
  // As autorizações (AG12): a que parou sozinha é alerta (⚠️).
  autorizacao_vespera: '📅',
  autorizacao_acabando: '⏳',
  autorizacao_pedido: '🙋',
  autorizacao_oferta: '💡',
  autorizacao_recado: '🔎',
  ponto_do_mes: '📁',
  papel_mandado: '📄',
  dados_parte_da_loja: '🔐',
  dados_pedido_pronto: '🔐',
  dados_caso: '🚨',
  dados_cameras: '📷',
  dados_folha: '🔐',
  saude_lembrete: '📅',
  // Prazos das pessoas (D5): o último dia seguro é alerta (⚠️).
  prazo_da_equipe: '📅',
  gorjeta_do_mes: '💰',
  pacote_do_mes: '📁',
  pacote_escritorio: '📬',
  pacote_da_loja: '📋',
  // Lojas nos aplicativos (AP5): a loja fechada é alerta (⚠️).
  aplicativo_produto: '📱',
  aplicativo_diferenca: '📱',
  aplicativo_contestar: '🧾',
  bebida_pela_internet: '🍺',
  // Avaliações e quem teve problema (RC5).
  avaliacao_nova: '⭐',
  avaliacao_motivo: '🔁',
  cliente_desculpa: '💬',
  desculpa_limite: '🎁',
  avaliacao_semana: '📊',
  // Fiscal do restaurante (FR4): o que trava a nota é alerta (⚠️).
  fiscal_contador: '🧾',
  fiscal_datas: '📅',
  pedido_atrasado: '📦',
  feriado_chegando: '📅',
  marketing_aprovacao_vencendo: '⏱️',
  marketing_plano_acabando: '📅',
  // Quando o fiscal chega (QF1 e QF2): nenhum é alarme. O último dia seguro do papel é alerta (⚠️).
  fiscal_na_loja: '🔎',
  papel_do_fiscal: '📄',
  // Frente 1 da contratação (o protótipo, "Pré-entrevista" bloco 5 e "Vaga CLT").
  pre_entrevista_concluida: '📝',
  candidato_quer_pessoa: '🙋',
  turno_em_aberto_repete: '📅',
  // Vagas em ordem e campanhas (CV5). O teto que chegou e a verba que acaba são alerta (⚠️).
  vagas_fichas: '📝',
  campanha_proposta: '📣',
  // C6 do AG0: os dois lembretes do trabalho.
  det_semanal: '📬',
  consignado_do_mes: '📅',
  // AG5: a venda bem abaixo do normal.
  venda_abaixo: '📉',
  // Notas de compra (N3): as que bateram, a diferença e o "não chegou", o fornecedor fora do cadastro. O último dia seguro é alerta (⚠️).
  nota_compra_prontas: '🧾',
  nota_compra_diferenca: '📦',
  nota_compra_faltou: '📦',
  nota_compra_desconhecido: '❓',
  // Conciliação (CN5): o mês que bateu e o lembrete. O dinheiro que falta, a taxa, o golpe e o retido são alerta (⚠️).
  conciliacao_mes: '📊',
  conciliacao_lembrete: '📅',
  // Agenda de impostos e obrigações (O3): o último dia seguro e o caixa que não cobre são alerta (⚠️).
  obrigacao_sem_guia: '🧾',
  obrigacao_vence: '📅',
  obrigacao_declaracao: '🧾',
  obrigacao_janela: '📅',
  obrigacao_decimo: '📅',
  obrigacao_pedido: '🙋',
  // Certidões e caixas do governo (G3): nenhum é alarme.
  governo_certidao: '📄',
  governo_caixa: '📬',
  governo_justica: '⚖️',
  manutencao_na_hora: '🔧',
  // Segurança dos alimentos (S5): o produto recolhido é alerta (⚠️).
  cozinha_medida: '🌡️',
  cozinha_passou_mal: '🔴',
  cozinha_regra_nova: '📋',
  cozinha_cadastro: '🏷️',
  // A parte da nuvem (M4): a queda é pergunta, e por isso não é alerta.
  manutencao_luz: '🔌',
  manutencao_orcamento: '🧾',
  manutencao_conta: '🔧',
  // Compras e fornecedores (F5): nenhum é alarme.
  compra_pedido: '🛒',
  compra_preco: '🏷️',
  compra_diferenca: '📦',
  compra_resposta: '💬',
  compra_atraso: '🚚',
  compra_licenca: '📄',
  prato_custo: '🍽️',
  // As taxas e o consumo (LP5): também não.
  taxa_a_mais: '💳',
  consumo_subiu: '💡',
  relogio_agua: '🚰',
  caso_decisao: '⚖️',
  caso_sem_dono: '🔔',
};

/** A mensagem do lembrete (o aviso continua aberto e chegou a outro marco, como o certificado a 7 dias). */
export const textoDoLembrete = (s: { titulo: string; detalhe?: string | null }): string => `🔔 Lembrete: ${s.titulo}.${s.detalhe ? `\n\n${s.detalhe}` : ''}`;

/** O aviso aberto chegou a outro marco? (A volta grava o marco anterior em `dados.marcoAnterior`.) */
export function mudouDeMarco(dados: unknown): boolean {
  const d = (dados ?? {}) as Record<string, unknown>;
  if (d.marco === undefined || d.marco === null) return false;
  return String(d.marco) !== String(d.marcoAnterior ?? '');
}

/** A mensagem do desfecho, para quem recebeu o aviso pelo WhatsApp. */
export function textoDoDesfecho(s: { titulo: string }, minutos: number): string {
  return `✅ Resolvido: ${s.titulo}. Durou ${duracaoDoAviso(minutos)}.`;
}

/** "40 min", "2 h 05 min" (o "Resolvido" na hora e o bloco do resumo). */
export const duracaoDoAviso = (minutos: number): string =>
  minutos < 60 ? `${minutos} min` : `${Math.floor(minutos / 60)} h ${String(minutos % 60).padStart(2, '0')} min`;

/** O "se ninguém resolver" já deve sair? */
export function deveEscalar(a: { abertoEm: Date; escaladoEm: Date | null }, r: RegraDoAviso, agoraMs: number): boolean {
  if (a.escaladoEm || r.escalaMin === null || !r.escalaPara.length) return false;
  return agoraMs - a.abertoEm.getTime() >= r.escalaMin * 60_000;
}

// ───────────────────────────── o gasto do WhatsApp oficial (G2, mig 445/446) ─────────────────────────────
// A situação sai da tabela que a nuvem preenche lendo a Meta (`whatsapp_gasto`). Cada valor do alerta é um aviso com a chave
// do MÊS e do valor: abre quando o gasto do mês passa dele e fica aberto até o mês virar — fecha calado, sem "resolvido".
// "Uma vez por mês": o valor que já avisou no mês (o aviso dele, aberto OU fechado) não abre de novo, nem se a Meta corrigir
// o gasto para baixo e ele voltar a passar.

/** "novembro" (o mês de "2026-11"). */
export function nomeDoMesDoGasto(mes: string): string {
  const [a, m] = mes.split('-').map(Number);
  return new Date(Date.UTC(a, m - 1, 15)).toLocaleDateString('pt-BR', { month: 'long', timeZone: 'UTC' });
}
/** Onde a pessoa vê o gasto (o caminho conferido contra o menu e a tela de WhatsApp — V65). */
export const ONDE_VER_O_GASTO = 'Veja no Regem, no menu WhatsApp, em "Uso e gasto".';
export const chaveDoGasto = (mes: string, valor: number): string => `gasto:${mes}:${valor.toFixed(2)}`;
export const chaveDaFranquia = (mes: string, numero: string): string => `franquia:${mes}:${String(numero ?? '').replace(/\D/g, '').slice(-8)}`;

export interface GastoDoMes {
  tenantId: string;
  /** "2026-11" */
  mes: string;
  custo: number;
  marketing: number;
  utilidade: number;
  atendimento: number;
  /** "18/11, 20:05" — a hora da última leitura da Meta. */
  quando: string;
  projecao: number | null;
  moeda: string | null;
  /** O custo é estimado pelo preço publicado (a Meta não mostra o custo desta conta — mig 448). */
  estimado?: boolean;
}

/** Os valores que avisam agora: os que o gasto do mês já passou e que ainda não avisaram no mês (ou o aviso segue aberto). */
export function valoresQueAvisam(g: { mes: string; custo: number }, valores: number[], doMes: Map<string, 'aberto' | 'resolvido'>): number[] {
  return valores.filter((v) => g.custo >= v && doMes.get(chaveDoGasto(g.mes, v)) !== 'resolvido');
}

/** O aviso de um valor passado: quanto foi, de onde veio, a projeção e o próximo valor (ou que era o último). */
export function situacaoDoGasto(g: GastoDoMes, valor: number, valores: number[]): Situacao {
  const r = (n: number) => emReais(n, g.moeda);
  const proximo = valores.find((v) => v > valor && v > g.custo) ?? null;
  const linhas = [
    `${r(g.custo)} até agora (${g.quando}).`,
    `Marketing: ${r(g.marketing)} · avisos do pedido: ${r(g.utilidade)} · atendimento: ${r(g.atendimento)}.`,
    ...(g.projecao !== null && g.projecao > g.custo ? [`Neste ritmo, o mês fecha perto de ${r(Math.round(g.projecao))}.`] : []),
    proximo !== null
      ? `Próximo alerta: ${r(proximo)}.`
      : 'Este era o último alerta do mês. Para avisar acima disso, ponha mais um valor no Regem, no menu Mister, em "Avisos e relatórios".',
    ...(g.estimado ? [FRASE_DO_ESTIMADO] : []),
    ONDE_VER_O_GASTO,
  ];
  return {
    tenantId: g.tenantId,
    unidadeId: null,
    tipo: 'gasto_whatsapp',
    chave: chaveDoGasto(g.mes, valor),
    titulo: `O gasto do WhatsApp oficial de ${nomeDoMesDoGasto(g.mes)} passou de ${r(valor)}`,
    detalhe: linhas.join('\n'),
    dados: { mes: g.mes, valor, custo: Math.round(g.custo * 100) / 100, proximo },
  };
}

/** O aviso da franquia do atendimento de um número: passou de 900 (ou já das 1.000, na primeira leitura). */
export function situacaoDaFranquia(f: { tenantId: string; mes: string; numero: string; usadas: number }): Situacao {
  const final = String(f.numero ?? '').replace(/\D/g, '').slice(-4);
  const n = f.usadas.toLocaleString('pt-BR');
  const mes = nomeDoMesDoGasto(f.mes);
  return {
    tenantId: f.tenantId,
    unidadeId: null,
    tipo: 'franquia_atendimento',
    chave: chaveDaFranquia(f.mes, f.numero),
    titulo:
      f.usadas >= FRANQUIA_DO_ATENDIMENTO_NO_AVISO
        ? `O número final ${final} já passou das 1.000 mensagens de atendimento grátis de ${mes} (${n} até agora)`
        : `O número final ${final} já usou ${n} das 1.000 mensagens de atendimento grátis de ${mes}`,
    detalhe:
      'Da 1.001ª em diante, cada resposta do robô e da equipe é cobrada pela Meta. Confira se há uma forma de pagamento no Gerenciador de ' +
      `Negócios da Meta: sem ela, a Meta para de entregar essas respostas até o dia 1º.\n${ONDE_VER_O_GASTO}`,
    dados: { mes: f.mes, usadas: f.usadas, final },
  };
}

/** A janela de 24 horas da Meta: dentro dela o Mister responde com texto livre; fora, só com modelo aprovado. */
export const JANELA_DO_WHATSAPP_H = 24;
export const dentroDaJanelaDoWhatsapp = (ultimaEntrada: Date | null, agoraMs: number): boolean =>
  !!ultimaEntrada && agoraMs - ultimaEntrada.getTime() < JANELA_DO_WHATSAPP_H * 3_600_000;
