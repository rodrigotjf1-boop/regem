import { BadRequestException, Inject, Injectable, Logger, NotFoundException, Optional, ServiceUnavailableException } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { Interval } from '@nestjs/schedule';
import { ehServidorLocal } from '../../common/modo';
import { sqlForaDaConversaDoCaso } from '../../common/passou-mal';
import { and, desc, eq, inArray, isNull, ne, or, sql } from 'drizzle-orm';
import { segredoDoRoboOk } from '../../common/segredo-robo';
import { assinarConversa, ehChaveDeTeste, ehChaveDoChat, ehChaveDoComentario, ehChaveDoMessenger } from '../../common/conversa-do-robo';
import { ecoDeAvisoAutomatico } from '../../common/avisos-automaticos';
import { dentroDaAvaliacao, enderecoDaGraph, enderecoDaGraphDaAvaliacao, responderPelaGraphDaAvaliacao } from '../../common/avaliacao-do-atendente';
import { estadoDaPausa, pausaDaConversa, pausarPeloAtendente, pausasDaLojaOuVazio } from './robo-pausa';
import { ehReacao, entregarJuntando } from './juntar-mensagens';
import { correcaoParaOAtendente, ehAvisoSemFala, lerCorrecao, mudouSoAEscrita, textoNaConversa } from './mensagem-corrigida';
import { renovarDigitando } from './digitando-renovado';
import { estaCalada } from './conversa-calada';
import { conversaRecenteOficial, portaoDoRoboDoOutroLado, type MensagemDaConversa } from './robo-do-outro-lado';
import { portaoDaRespostaAoSemContato, registrarConfirmacao } from './resposta-ao-sem-contato';
import { portaoDaConferencia } from './conferir-entrega';
import { conviteDaNota, portaoDaNotaPeloWhatsapp, registrarConvite } from '../avaliacao-pedido/nota-pelo-whatsapp';
import {
  BOTAO_DO_FORMULARIO,
  TELA_DO_FORMULARIO,
  TEXTO_DO_CONVITE,
  lerRespostaDoFormulario,
  textoDaResposta,
} from '../avaliacao-pedido/formulario-da-nota';
import { limparMarcasDoRobo } from './mensagens-do-robo';
import { linkDaPrivacidade } from './links-do-robo';
import { ChegadaService } from '../chegada/chegada.service';
import { BOTOES_DO_AVISO } from '../retirada-nao-buscada/retirada-nao-buscada';
import { RetiradaNaoBuscadaService } from '../retirada-nao-buscada/retirada-nao-buscada.service';
import { clienteRespondeu } from '../atendimento/abrir-chamado';
import { conferirMensagensSeguidas } from '../atendimento/sinais-do-caso';
import { impacienteNaEntrada, type Impaciente } from '../atendimento/impaciente';
import { avisarPelaMensagemDoCliente } from '../../common/aviso-ao-entregador';
import { portaoDaPortaria } from '../../common/aviso-da-portaria';
import { portaoDoFornecedor, statusDoPedidoDeCompra } from '../../common/resposta-do-fornecedor';
import { portaoDoGestor } from '../atendimento/gestor-whatsapp-entrada';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { foraDaEmpresa } from '../../db/pool-com-empresa';
import { cardapioConfig, empresa, whatsappMensagem, whatsappNumero, whatsappTemplate } from '../../db/schema';
import { PEDE_SAIDA, PEDE_VOLTA, TEXTO_SAIU, TEXTO_VOLTOU, registrarSaida, registrarVolta } from '../../common/consentimento-marketing';
import { buscarUrlPublica, lerCorpoAte } from '../../common/ssrf-guard';
import { escolherNumeroDaWaba, pedirCopiaDoApp, type ResultadoDaCopia } from './coexistencia-meta';
import { tierParaNumero } from './limite-meta';
import { MisterEntradaService } from '../mister/mister-entrada.service';
import { RespostasDoMarketingService } from './respostas-do-marketing.service';
import { respostaDePrivacidade } from '../perfil-cliente/privacidade-pelo-whatsapp';
import { portaoDoPerfil } from '../perfil-cliente/pergunta-do-perfil';
import {
  CODIGO_NA_CONVERSA,
  CODIGOS_JANELA_MS,
  CODIGOS_POR_TELEFONE,
  MUITOS_CODIGOS,
  apagarCodigoDeEntrada,
  gravarCodigoDeEntrada,
  pedeOCodigoDeEntrada,
  textoDoCodigoDeEntrada,
} from '../cliente/codigo-de-entrada';
import { JanelaPorChave } from '../../common/janela-por-chave';
import { decidirSincronizacao, papelDoModelo, STATUS_DA_META, type PapelDoNumero } from './modelos-por-conta';
import { JANELA_DE_ATENDIMENTO_S, janelaDaConversa } from './janela-de-atendimento';
import { FOTO_FORA_DA_JANELA, FOTO_SEM_CONFIRMACAO, META_NAO_ACEITOU_A_FOTO, type FotoConferida } from './foto-para-mandar';
import { chaveTelefone, formasDaChaveTelefone, sqlChaveTelefone } from '../../common/telefone-chave';
import {
  ARQUIVO_NA_TELA,
  BUSCA_LIMITE,
  MAX_MIDIA_NA_TELA,
  type BuscaDeConversa,
  type MidiaParaATela,
  entenderBusca,
  midiaNaTela,
  previaNaLista,
  respostaDaMidia,
  sqlCadastroPeloNome,
  casaPelosOitoUltimos,
  midiaNaoAbre,
  passaDoTeto,
  sqlSemAcento,
  tipoParaATela,
} from './conversa-na-tela';
import { mandarAsMensagens, podeSerPedidoDeExplicacao, portaoNaEntrada } from '../vagas/pre-entrevista/portao';
import { CORPO_DO_MODELO_CONVOCACAO, CORPO_DO_MODELO_CONVOCACAO_AVISO, CORPO_DO_MODELO_TURNO_DISPONIVEL } from '../convocacao/textos';
import { enderecoDaPaginaDoTrabalhador } from '../convocacao/link-do-trabalhador';
import { pareceToqueDoTrabalhador, respostaDoTrabalhador } from '../convocacao/resposta-pelo-whatsapp';
import { statusDaConvocacao } from '../convocacao/status-da-convocacao';
import { statusDoRecibo } from '../conta-do-dia/status-do-recibo';
import { BOTAO_DO_MODELO_RECIBO, CORPO_DO_MODELO_RECIBO } from '../conta-do-dia/textos-da-conta';

/* eslint-disable @typescript-eslint/no-explicit-any */
// API OFICIAL do WhatsApp (Meta Cloud API) — via paralela ao Evolution.
// Nada aqui toca o whatsapp.service (Evolution): a loja escolhe o provedor em
// cardapio_config.provedor e migra quando quiser, sem derrubar quem já está no ar.
//
// Config (secrets no servidor):
//   WA_CLOUD_TOKEN             — token do Usuário do Sistema (não expira)
//   N8N_BOT_CLOUD_WEBHOOK_URL  — webhook do workflow "Bot Regem (Cloud)" no n8n.
//                                Vazio = recebimento fica só no log (modo inerte).
const GRAPH = 'https://graph.facebook.com/v25.0';
/**
 * A PORTA ÚNICA DESTE ARQUIVO PARA A META (04/12/2026 — a avaliação do atendente pela API oficial, `common/avaliacao-do-atendente.ts`):
 * todo pedido à Graph daqui passa por ela. O que é da AVALIAÇÃO do atendente nunca sai — o pedido para o número dela
 * (`PHONE_ID_DA_AVALIACAO`, venha de qualquer rotina) e qualquer pedido à Graph de dentro de uma vez dela (a mídia não leva o número
 * no caminho) ficam na rodada (`responderPelaGraphDaAvaliacao`). O resto vai à Meta como sempre. O `canal-da-avaliacao.spec.ts`
 * reprova chamada solta ao fetch neste arquivo.
 */
function pedirAMeta(url: string, init?: RequestInit): Promise<Response> {
  if (enderecoDaGraphDaAvaliacao(url) || (dentroDaAvaliacao() && enderecoDaGraph(url))) return Promise.resolve(responderPelaGraphDaAvaliacao(url, init));
  return globalThis.fetch(url, init);
}
/**
 * PRAZO das chamadas à Meta no caminho da conversa (26/11/2026, análise do atendente que levou mais de 2 min): sem prazo,
 * um `fetch` pendurado segura a resposta do robô até o limite do Node (~5 min). Mensagem e reação: 20 s; subir/baixar
 * arquivo (voz, PDF, a mídia que o cliente mandou): 30 s. Estourou = falha como "sem resposta" (o caminho que já existia).
 */
const PRAZO_DA_META_MS = 20_000;
const PRAZO_DE_ARQUIVO_MS = 30_000;
/** A recusa dos envios do robô para a conversa de TESTE do atendente (mig 382): no teste nada sai pelo WhatsApp. */
export const RECUSA_NO_TESTE = 'Conversa de teste do atendente: nada é enviado pelo WhatsApp (a resposta vai por publico/bot/responder).';
/** A recusa dos envios pelo WhatsApp para a fala do chat do iFood e da 99 (F5, mig 383): a resposta é no chat da plataforma. */
export const RECUSA_NO_CHAT =
  'Conversa do chat do iFood ou da 99: nada é enviado pelo WhatsApp — a resposta vai por publico/bot/responder, no chat da plataforma.';
/** A recusa dos envios pelo WhatsApp para o comentário de um post do Instagram (F6, mig 384): a resposta é no post. */
export const RECUSA_NO_COMENTARIO =
  'Comentário de um post do Instagram: nada é enviado pelo WhatsApp — a resposta vai por publico/bot/responder, no próprio post.';
/**
 * A recusa dos envios pelo WhatsApp para o cliente do Messenger do Facebook (mig 386): a resposta vai por
 * publico/bot/responder, no Messenger. `fb:<psid>` sem o prefixo viraria um número de WhatsApp (V79).
 */
export const RECUSA_NO_MESSENGER =
  'Conversa do Messenger do Facebook: nada é enviado pelo WhatsApp — a resposta vai por publico/bot/responder, no próprio Messenger.';
// Teto do proxy de midia. A Meta aceita ate 16MB; 20MB deixa folga e evita que um
// arquivo inesperado vire pico de memoria no processo da API.
const MAX_MIDIA = 20 * 1024 * 1024;
// A URL temporaria devolvida pela Meta so pode apontar para a CDN dela. Sem esta
// checagem, uma resposta adulterada transformaria o proxy num SSRF: o servidor
// buscaria uma URL arbitraria COM o Bearer no header.
const HOSTS_MIDIA = ['fbsbx.com', 'fbcdn.net', 'facebook.com', 'whatsapp.net'];
/** O motivo que a tela mostra quando a Meta já não guarda a foto (a doc "Media": "Media IDs in webhooks expire after 7 days"). */
export const FOTO_FORA_DO_PRAZO = 'A Meta guarda a foto que o cliente manda por 7 dias, e esta já passou do prazo.';
/** O mesmo motivo para o áudio, o vídeo e o documento (e para o que a loja mandou, que a Meta também não guarda para sempre). */
export function foraDoPrazo(tipo: string, daLoja: boolean): string {
  const a = ARQUIVO_NA_TELA[tipo] ?? ARQUIVO_NA_TELA.documento;
  if (daLoja) return `A Meta já não guarda ${a.o} que a loja mandou — passou do prazo.`;
  return tipo === 'imagem' ? FOTO_FORA_DO_PRAZO : `A Meta guarda ${a.o} que o cliente manda por 7 dias, e ${a.este} já passou do prazo.`;
}
/** A mídia que a Meta não tem mais (404, ou o erro 100 do objeto que não existe): a mesma resposta 400 de antes para o robô. */
class MidiaForaDaMeta extends BadRequestException {}
// Oferta por tempo limitado (LTO): duração padrão quando o lojista liga a oferta e não
// informa por quantas horas ela vale. Teto de 1 ano (a Meta não documenta mín/máx).
const LTO_HORAS_PADRAO = 3;
const LTO_HORAS_MAX = 8760;
// Limites da Meta para o LTO (página de limited-time offer templates).
const LTO_TEXTO_MAX = 16;
const LTO_CORPO_MAX = 600;

// Biblioteca de modelos do Regem (auto-submetidos à WABA da loja no onboarding). Textos
// dentro das regras da Meta (texto antes/depois da variável). {{1}} = nome do cliente.
// {loja}/{cidade} = IDENTIFICAÇÃO da loja — viram texto LITERAL no envio (puxado de
// nomePublico/empresa.nome + endCidade em Configurações → Loja), não são variáveis da Meta.
// Botões: url (Peça agora rastreado) / copy_code (cupom) / optout.
const CATALOGO_REGEM: Array<{ nome: string; cabecalho: string; corpo: string; botoes: any[] }> = [
  { nome: 'promo_frete_gratis', cabecalho: 'Frete grátis hoje', corpo: 'Olá {{1}}! Aqui é a {loja}{cidade}. Hoje tem FRETE GRÁTIS pra você — aproveite e peça o seu pelo link abaixo. 🛵', botoes: [{ tipo: 'url', texto: 'Peça agora' }, { tipo: 'copy_code', texto: 'Copiar cupom' }, { tipo: 'optout', texto: 'Sair das ofertas' }] },
  { nome: 'cupom_desconto', cabecalho: 'Um presente pra você', corpo: 'Oi {{1}}, aqui é a {loja}{cidade}! Preparamos um desconto especial pra você hoje. Aproveite antes que acabe — use seu cupom no pedido. 🎁', botoes: [{ tipo: 'url', texto: 'Peça agora' }, { tipo: 'copy_code', texto: 'Copiar cupom' }, { tipo: 'optout', texto: 'Sair das ofertas' }] },
  { nome: 'recuperacao_cliente', cabecalho: 'Sentimos sua falta', corpo: 'Oi {{1}}, faz um tempo que você não pede na {loja}! Que tal matar a saudade hoje? Tem novidade te esperando. 😊', botoes: [{ tipo: 'url', texto: 'Peça agora' }, { tipo: 'optout', texto: 'Sair das ofertas' }] },
  { nome: 'cliente_vip', cabecalho: 'Você é VIP', corpo: 'Oi {{1}}, você é cliente especial pra {loja}! Como forma de agradecer, preparamos um mimo exclusivo pra você. Dá uma olhada! 🏆', botoes: [{ tipo: 'url', texto: 'Peça agora' }, { tipo: 'optout', texto: 'Sair das ofertas' }] },
  { nome: 'aniversario', cabecalho: 'Feliz aniversário', corpo: 'Parabéns, {{1}}! A {loja} preparou um presente especial pra você comemorar com a gente. Aproveite seu dia! 🎉', botoes: [{ tipo: 'url', texto: 'Peça agora' }, { tipo: 'copy_code', texto: 'Copiar cupom' }, { tipo: 'optout', texto: 'Sair das ofertas' }] },
  { nome: 'novidade_cardapio', cabecalho: 'Novidade no cardápio', corpo: 'Oi {{1}}, chegou novidade no cardápio da {loja}! Dá uma olhada nas nossas delícias e peça o seu. 🍔', botoes: [{ tipo: 'url', texto: 'Peça agora' }, { tipo: 'optout', texto: 'Sair das ofertas' }] },
];

// Biblioteca de UTILIDADE (acompanhamento de pedido) — auto-submetida à WABA do número
// PRINCIPAL quando ele conecta na API oficial. Categoria UTILITY (custa fração do
// marketing). Cada modelo tem um `evento` = o status que o dispara. {{1}} = nome do
// cliente (o corpo nunca começa/termina com variável — regra da Meta). O de "saiu para
// entrega" leva o botão de rastreio (url .../r/{{1}} = envioId, medido).
// atendimento_humano: o menu de 6 opções vai em BOTÕES de resposta rápida — a Meta aceita
// até 10 botões por template (o limite de 3 é da mensagem interativa, NÃO do template; o
// código antes assumia 3 e por isso o menu ia numerado no corpo). Botão devolve o texto
// pronto, então o n8n roteia sem interpretar número digitado. Com a janela já aberta o n8n
// pode mandar a LISTA interativa (até 10 linhas, com descrição em cada).
// O CÓDIGO DE ENTREGA NUNCA entra num modelo daqui: a Meta só aceita código de verificação em modelo de autenticação
// (texto fixo "não compartilhe") e REPROVA o de utilidade que leve um. Ele vai só no texto da janela de 24 h
// (`DeliveryService.codigoParaLembrar`); fora dela, o botão de rastreio abre a página que mostra o código.
export const CATALOGO_UTILIDADE: Array<{
  nome: string;
  evento: string;
  cabecalho: string;
  corpo: string;
  botoes: any[];
  /** Os valores de exemplo das variáveis do corpo, na ordem (a Meta exige para aprovar; sem eles, vai "exemplo"). */
  exemplo?: string[];
}> = [
  // Estágio "confirmado" = a loja aceitou e o pedido ENTROU EM PRODUÇÃO (fica no lugar
  // de um "recebido" — quando confirma, a cozinha já começou).
  { nome: 'pedido_em_producao', evento: 'confirmado', cabecalho: 'Pedido em produção', corpo: 'Oi {{1}}! Recebemos seu pedido na {loja} e ele já está em produção. 👨‍🍳 Qualquer novidade a gente te avisa por aqui.', botoes: [] },
  { nome: 'pedido_pronto_retirada', evento: 'pronto_retirada', cabecalho: 'Pedido pronto', corpo: 'Oi {{1}}, seu pedido na {loja} está PRONTO para retirada! 🎉 Pode vir buscar quando quiser.', botoes: [] },
  // "Cheguei" na retirada (mig 354): o mesmo aviso com o botão de resposta rápida "Cheguei" — o toque volta como a
  // palavra "Cheguei" e o portão do WhatsApp avisa a loja. Nome NOVO (o seed não troca modelo que a loja já tem): sai
  // quando a loja liga o "Cheguei" e a Meta aprova; senão vai o de cima.
  { nome: 'pedido_pronto_cheguei', evento: 'pronto_retirada_cheguei', cabecalho: 'Pedido pronto', corpo: 'Oi {{1}}, seu pedido na {loja} está PRONTO para retirada! 🎉 Quando chegar, toque em Cheguei.', botoes: [{ tipo: 'quick_reply', texto: 'Cheguei' }] },
  // A retirada que ninguém busca (mig 629): o aviso do primeiro prazo fora da janela de 24 h, só no pedido AINDA NÃO pago (o pago
  // recebe de novo o "pronto", que não fala em cancelamento — RS-4). Os botões voltam com o texto e o portão responde.
  {
    nome: 'pedido_esperando_retirada',
    evento: 'retirada_esperando',
    cabecalho: 'Pedido esperando você',
    corpo: 'Oi {{1}}, seu pedido na {loja} está pronto e esperando você. Se ninguém vier buscar nos próximos minutos, ele será cancelado. Já está vindo?',
    botoes: BOTOES_DO_AVISO.map((b) => ({ tipo: 'quick_reply', texto: b.titulo })),
  },
  { nome: 'pedido_saiu_entrega', evento: 'saiu_entrega', cabecalho: 'Saiu para entrega', corpo: 'Oi {{1}}, seu pedido saiu para entrega! 🛵 Acompanhe a chegada em tempo real pelo botão abaixo.', botoes: [{ tipo: 'rastreio', texto: 'Acompanhar entrega' }] },
  // A VEZ DO CLIENTE (pedido do dono, 07/12/2026 — `delivery/vez-do-cliente.ts`): o pedido saiu com o entregador junto com outros
  // e agora ele terminou a entrega de antes e vem para este cliente. Fora da janela de 24 h é este modelo; nome NOVO (o seed não
  // troca o que a loja já tem): enquanto a Meta não aprova, o aviso fica só no cardápio online e o registro diz o motivo.
  { nome: 'pedido_indo_ate_voce', evento: 'indo_ate_voce', cabecalho: 'Entregador a caminho', corpo: 'Oi {{1}}, o entregador da {loja} está indo até você com o seu pedido! 🛵 Acompanhe a chegada em tempo real pelo botão abaixo.', botoes: [{ tipo: 'rastreio', texto: 'Acompanhar entrega' }] },
  { nome: 'pedido_entregue', evento: 'entregue', cabecalho: 'Pedido entregue', corpo: 'Oi {{1}}, seu pedido foi entregue! Bom apetite e muito obrigado por pedir na {loja}. 💛', botoes: [] },
  { nome: 'pedido_cancelado', evento: 'cancelado', cabecalho: 'Pedido cancelado', corpo: 'Oi {{1}}, seu pedido na {loja} foi cancelado. Se ficou alguma dúvida ou não reconhece isso, é só responder aqui que a gente ajuda.', botoes: [] },
  // O "estou chegando" do entregador fora da janela de 24 h (Bloco 5, 01/11/2026): dentro dela vai em texto, com o nome e
  // o contato do entregador só se ele autorizou no app.
  { nome: 'pedido_chegando', evento: 'chegando', cabecalho: 'Pedido chegando', corpo: 'Oi {{1}}, seu pedido da {loja} está chegando! 🛵 O entregador está a poucos minutos daí.', botoes: [] },
  // O aviso da PORTARIA (mig 527, pedido do dono de 29/11/2026): endereço de prédio — sai uns minutos antes e pergunta se o
  // cliente pode aguardar na portaria. Os botões voltam com o texto e o portão da portaria leva a resposta ao entregador.
  // "Deixe na portaria" só no pedido JÁ PAGO (o dono, 30/11: o entregador não é obrigado a subir) — por isso dois modelos: o de
  // um botão serve a qualquer pedido; o `_pago` leva os dois. Nomes NOVOS (o seed não troca o que a loja já tem): enquanto a
  // Meta não aprova, fora da janela vai o `pedido_chegando`.
  { nome: 'pedido_chegando_portaria', evento: 'chegando_portaria', cabecalho: 'Pedido chegando', corpo: 'Oi {{1}}, seu pedido da {loja} está chegando! 🛵 O entregador está a poucos minutos daí. Você pode aguardar na portaria?', botoes: [{ tipo: 'quick_reply', texto: 'Aguardo na portaria' }] },
  { nome: 'pedido_chegando_portaria_pago', evento: 'chegando_portaria_pago', cabecalho: 'Pedido chegando', corpo: 'Oi {{1}}, seu pedido da {loja} está chegando! 🛵 O entregador está a poucos minutos daí. Você pode aguardar na portaria? Se preferir, ele deixa o pedido lá.', botoes: [{ tipo: 'quick_reply', texto: 'Aguardo na portaria' }, { tipo: 'quick_reply', texto: 'Deixe na portaria' }] },
  // O entregador não conseguiu falar com o cliente (Bloco 3, 01/11/2026), fora da janela de 24 h — sem o contato dele
  // (no modelo não dá para saber se ele autorizou); o botão abre onde ele está.
  { nome: 'pedido_sem_contato', evento: 'sem_contato', cabecalho: 'Entregador tentando contato', corpo: 'Oi {{1}}, o entregador da {loja} está com o seu pedido e não conseguiu falar com você. Responda esta mensagem para combinar a entrega, ou veja onde ele está pelo botão abaixo.', botoes: [{ tipo: 'rastreio', texto: 'Ver onde ele está' }] },
  { nome: 'pedido_atrasado', evento: 'atrasado', cabecalho: 'Pedido atrasando', corpo: 'Oi {{1}}, seu pedido na {loja} está levando um pouco mais de tempo que o previsto. Pedimos desculpas pelo atraso — já estamos correndo para concluir e te entregar o quanto antes! 🙏', botoes: [] },
  {
    nome: 'atendimento_humano',
    evento: 'atendimento',
    cabecalho: 'Como podemos ajudar',
    corpo: 'Oi {{1}}! Antes de te encaminhar para o atendimento, me conta o que você precisa? É só tocar na opção abaixo.',
    botoes: [
      { tipo: 'quick_reply', texto: 'Alterar endereço' },
      { tipo: 'quick_reply', texto: 'Alterar pedido' },
      { tipo: 'quick_reply', texto: 'Item faltando' },
      { tipo: 'quick_reply', texto: 'Item errado' },
      { tipo: 'quick_reply', texto: 'Cancelar pedido' },
      { tipo: 'quick_reply', texto: 'Sobre o pedido' },
    ],
  },
  // O TURNO OFERECIDO aos intermitentes (contratação, frente 3, fase 6 — protótipo `regem-contratacao-intermitente.html`, aba
  // "Convocação", A:96–99): {{1}} a loja, {{2}} o dia, {{3}} o horário, {{4}} a função. "Posso" e "Não posso" voltam com o
  // payload `of:<id do aviso>:p|n` (o portão `respostaATrabalhador`); "Ver meus turnos" abre `/t/{{1}}` com o código do link.
  // Não é aviso de pedido: o `evento` só põe o modelo na conta do principal (`papelDoModelo`). A categoria UTILITY e o preço
  // ficam a confirmar com a Meta (A:89). Nome NOVO: a loja que já semeou recebe pelo `garantirModeloUtilidade` na 1ª oferta.
  {
    nome: 'turno_disponivel',
    evento: 'turno_disponivel',
    cabecalho: '',
    corpo: CORPO_DO_MODELO_TURNO_DISPONIVEL,
    exemplo: ['Burger da Praça · Centro', 'sáb., 23/01', '19h às 3h', 'atendente de salão'],
    botoes: [
      { tipo: 'quick_reply', texto: 'Posso' },
      { tipo: 'quick_reply', texto: 'Não posso' },
      { tipo: 'trabalhador', texto: 'Ver meus turnos' },
    ],
  },
  // A CONVOCAÇÃO FORMAL (fase 7, A:143–147): {{1}} a loja, {{2}} o dia, {{3}} o horário com o intervalo, {{4}} a função, {{5}}
  // a hora, {{6}} a hora da noite, {{7}} o dia útil do prazo. "Aceito" e "Não aceito" voltam com o payload
  // `cv:<id da convocação>:a|n` (o mesmo portão `respostaATrabalhador`); "Ver meus turnos" abre `/t/{{1}}`. Nome NOVO: a loja
  // recebe pelo `garantirModeloUtilidade` na 1ª convocação; enquanto a Meta não aprova, fora das 24 h vai o `wa.me`.
  {
    nome: 'convocacao_turno',
    evento: 'convocacao_turno',
    cabecalho: '',
    corpo: CORPO_DO_MODELO_CONVOCACAO,
    exemplo: [
      'Burger da Praça · Centro',
      'sáb., 23/01/2027',
      '19h às 3h, com 1 h de intervalo (21h às 22h)',
      'atendente de salão',
      '50,00',
      '20% a mais',
      'qui., 21/01',
    ],
    botoes: [
      { tipo: 'quick_reply', texto: 'Aceito' },
      { tipo: 'quick_reply', texto: 'Não aceito' },
      { tipo: 'trabalhador', texto: 'Ver meus turnos' },
    ],
  },
  // O AVISO DA CONVOCAÇÃO (fase 7): o fim do prazo sem resposta (A:186) e o desmarcar (A:221–223), fora das 24 h — {{1}} a
  // loja, {{2}} o aviso. Só o link "Ver meus turnos".
  {
    nome: 'convocacao_aviso',
    evento: 'convocacao_aviso',
    cabecalho: '',
    corpo: CORPO_DO_MODELO_CONVOCACAO_AVISO,
    exemplo: [
      'Burger da Praça · Centro',
      'O prazo da convocação de sáb., 23/01 terminou sem resposta e vale como recusa. Isso não muda nada no seu contrato.',
    ],
    botoes: [{ tipo: 'trabalhador', texto: 'Ver meus turnos' }],
  },
  // O RECIBO DA CONTA DO DIA (fase 8, C:262) fora das 24 h: {{1}} a loja, {{2}} o dia do turno, {{3}} o líquido, {{4}} quando
  // a loja pagou. Dentro das 24 h vai o PDF com o botão (`enviarDocumentoComLink`). O botão abre `/t/{{1}}`, onde a pessoa vê as
  // parcelas, baixa o PDF e confirma. Nome NOVO: a loja recebe pelo `garantirModeloUtilidade` no 1º lançamento. A categoria
  // UTILITY e o preço ficam a confirmar com a Meta (C:291).
  {
    nome: 'recibo_do_dia',
    evento: 'recibo_do_dia',
    cabecalho: '',
    corpo: CORPO_DO_MODELO_RECIBO,
    exemplo: ['Burger da Praça · Centro', 'ter., 19/01', '515,60', 'às 10h30'],
    botoes: [{ tipo: 'trabalhador', texto: BOTAO_DO_MODELO_RECIBO }],
  },
];

/**
 * Os componentes do ENVIO de um modelo (doc da Meta, "Send template messages"): o corpo com as variáveis e, com `botoes`, um
 * parâmetro por botão, pelo índice dele no modelo — as respostas rápidas primeiro (`payload` = o que volta no webhook, em
 * `button.payload`), depois o link com o final da URL (`{{1}}` do botão). Sem variáveis nem botões: nenhum componente.
 */
export function componentesDoModelo(variaveis: string[], botoes?: { payloads: string[]; urlSufixo?: string } | null): any[] {
  const comps: any[] = [];
  if (variaveis.length) comps.push({ type: 'body', parameters: variaveis.map((t) => ({ type: 'text', text: t })) });
  const payloads = botoes?.payloads ?? [];
  payloads.forEach((payload, i) =>
    comps.push({ type: 'button', sub_type: 'quick_reply', index: String(i), parameters: [{ type: 'payload', payload }] }),
  );
  if (botoes?.urlSufixo)
    comps.push({ type: 'button', sub_type: 'url', index: String(payloads.length), parameters: [{ type: 'text', text: botoes.urlSufixo }] });
  return comps;
}

// Injeta a identificação da loja ({loja}/{cidade}) nos textos do catálogo. {cidade} vira
// " de <cidade>" quando há cidade; some quando não há (evita frase quebrada).
function identificarLoja(txt: string, loja: string, cidade: string): string {
  return String(txt ?? '')
    .replace(/\{cidade\}/g, cidade ? ` de ${cidade}` : '')
    .replace(/\{loja\}/g, loja || 'nossa loja')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

// Os modelos das AUTOMÁTICAS de Delivery › Marketing (Onda 3, mig 356; protótipo `mockups/regem-relacionamento.html`).
// Não são semeados sozinhos: a loja manda à Meta pelo botão "Enviar à Meta" da aba Automáticas, quando quiser ligar.
// `exemplo` = os valores de exemplo das variáveis do corpo (a Meta exige para aprovar).
//  • cashback_vencendo — UTILIDADE: saldo, data e como usar, sem convite para comprar (a Meta dá o aviso de saldo que vai
//    vencer como exemplo de utilidade; "aproveite" faria virar marketing). {{1}} nome, {{2}} saldo, {{3}} data. O botão
//    "Ver meu saldo" abre Sua conta › Benefícios pelo redirect da automática (`/publico/relacionamento/r/{{1}}`).
export const CATALOGO_RELACIONAMENTO: Array<{
  nome: string;
  categoria: 'UTILITY' | 'MARKETING';
  cabecalho: string;
  corpo: string;
  rodape: string;
  exemplo: string[];
  botoes: any[];
}> = [
  {
    nome: 'cashback_vencendo',
    categoria: 'UTILITY',
    cabecalho: 'Seu cashback',
    corpo: 'Oi, {{1}}! Seu cashback de {{2}} na {loja} vence em {{3}}. Ele é descontado no seu próximo pedido pelo cardápio ou pelo WhatsApp.',
    rodape: 'Para não receber estes avisos, responda SAIR.',
    exemplo: ['Marina', 'R$ 12,40', '06/11'],
    botoes: [{ tipo: 'beneficios', texto: 'Ver meu saldo' }],
  },
  //  • aviso_ao_gestor — UTILIDADE (mig 375, Gerente no WhatsApp): o aviso ao GESTOR da loja (não ao cliente) fora da
  //    janela de 24 h. {{1}} = o resumo do caso ("disputa do iFood no pedido 4521, responder até 19:58"). O toque em "Ver
  //    por aqui" volta como texto e manda o aviso inteiro. O Regem pede à Meta quando a loja liga "Avisar e decidir pelo
  //    WhatsApp" (Delivery › Configurações › Atendimento) — não é uma automática de Marketing.
  {
    nome: 'aviso_ao_gestor',
    categoria: 'UTILITY',
    cabecalho: 'Atendimento',
    corpo: 'Atendimento da {loja}: {{1}}. Toque abaixo para ver por aqui.',
    rodape: 'Para parar, responda PARAR AVISOS.',
    exemplo: ['disputa do iFood no pedido 4521, responder até 19:58'],
    botoes: [{ tipo: 'quick_reply', texto: 'Ver por aqui' }],
  },
  //  • aniversario_presente / aniversario_parabens — MARKETING (aniversário está na lista de marketing da Meta). Com
  //    presente: {{1}} nome, {{2}} o presente ("R$ 10 de desconto em pedido acima de R$ 40"), {{3}} até quando; "Peça agora"
  //    abre o cardápio com o cupom pessoal aplicado; "Copiar o cupom"; "Sair das ofertas". Nomes NOVOS: o `aniversario` da
  //    biblioteca prometia "um presente especial" sem dizer qual (o protótipo pede que mude).
  {
    nome: 'aniversario_presente',
    categoria: 'MARKETING',
    cabecalho: 'Feliz aniversário',
    corpo: 'Parabéns, {{1}}! 🎉 Para comemorar, a {loja} te dá {{2}}, até {{3}}. O cupom já vem aplicado no seu carrinho.',
    rodape: '',
    exemplo: ['Marina', 'R$ 10 de desconto em pedido acima de R$ 40', '12/11'],
    botoes: [
      { tipo: 'automatica', texto: 'Peça agora' },
      { tipo: 'copy_code', texto: 'Copiar o cupom' },
      { tipo: 'optout', texto: 'Sair das ofertas' },
    ],
  },
  {
    nome: 'aniversario_parabens',
    categoria: 'MARKETING',
    cabecalho: 'Feliz aniversário',
    corpo: 'Parabéns, {{1}}! 🎉 A {loja} deseja um feliz aniversário. Obrigado por pedir com a gente!',
    rodape: '',
    exemplo: ['Marina'],
    botoes: [
      { tipo: 'automatica', texto: 'Peça agora' },
      { tipo: 'optout', texto: 'Sair das ofertas' },
    ],
  },
  //  • volta_cupom / volta_lembrete — MARKETING ("retargeting" é marketing para a Meta, mesmo pedido pelo cliente). Com
  //    cupom: {{1}} nome, {{2}} o presente, {{3}} até quando. Sem cupom: o texto do `recuperacao_cliente` de hoje, com o
  //    "Peça agora" pelo redirect da automática (o da biblioteca usa o redirect das campanhas).
  {
    nome: 'volta_cupom',
    categoria: 'MARKETING',
    cabecalho: 'Sentimos sua falta',
    corpo: 'Oi, {{1}}! Faz um tempo que você não pede na {loja}. Para matar a saudade: {{2}}, até {{3}}. 😊',
    rodape: '',
    exemplo: ['Paulo', 'R$ 8 de desconto em pedido acima de R$ 30', '10/11'],
    botoes: [
      { tipo: 'automatica', texto: 'Peça agora' },
      { tipo: 'copy_code', texto: 'Copiar o cupom' },
      { tipo: 'optout', texto: 'Sair das ofertas' },
    ],
  },
  {
    nome: 'volta_lembrete',
    categoria: 'MARKETING',
    cabecalho: 'Sentimos sua falta',
    corpo: 'Oi, {{1}}! Faz um tempo que você não pede na {loja}. Que tal matar a saudade hoje? Tem novidade te esperando. 😊',
    rodape: '',
    exemplo: ['Paulo'],
    botoes: [
      { tipo: 'automatica', texto: 'Peça agora' },
      { tipo: 'optout', texto: 'Sair das ofertas' },
    ],
  },
  //  • inicio_mes — MARKETING (F7 parte 4c do perfil, mig 486): o lembrete do começo do mês, sem cupom. Não fala em salário
  //    nem diz por que a pessoa recebeu (o selo é do perfil). {{1}} primeiro nome.
  {
    nome: 'inicio_mes',
    categoria: 'MARKETING',
    cabecalho: 'Mês novo',
    corpo: 'Oi, {{1}}! Mês novo na {loja}. Que tal começar com aquele pedido que você gosta? 😊',
    rodape: '',
    exemplo: ['Marina'],
    botoes: [
      { tipo: 'automatica', texto: 'Peça agora' },
      { tipo: 'optout', texto: 'Sair das ofertas' },
    ],
  },
  //  • vaga_aberta — MARKETING (F4b parte 2 das vagas, mig 438; o texto do protótipo `mockups/regem-vagas-talentos.html`):
  //    o aviso da vaga ao banco de talentos, pelo número de marketing. {{1}} primeiro nome · {{2}} a loja · {{3}} a função ·
  //    {{4}} escala, horário e salário, como na Página de vagas. Os botões voltam como texto: "Tenho interesse" leva a
  //    ficha para Em análise; "Não quero mais receber" é a saída (a mesma do SAIR). Pedido à Meta pela gaveta "Avisar o
  //    banco de talentos" (Vagas e candidatos).
  {
    nome: 'vaga_aberta',
    categoria: 'MARKETING',
    cabecalho: '',
    corpo: 'Olá, {{1}}! A {{2}} abriu vaga de {{3}} ({{4}}). Você deixou sua ficha no nosso banco de talentos. Quer participar da seleção?',
    rodape: 'Responda SAIR para não receber mais.',
    exemplo: ['Juliana', 'Burger da Praça', 'Chapeiro', '12x36, das 18h às 6h, R$ 1.900'],
    botoes: [
      { tipo: 'quick_reply', texto: 'Tenho interesse' },
      { tipo: 'quick_reply', texto: 'Não quero mais receber' },
    ],
  },
];

// Só os dígitos, para comparar telefone vindo em qualquer formato.
function soDigitos(v: any): string {
  return String(v ?? '').replace(/\D/g, '');
}

// Telefone mascarado para log — não guardamos o número do cliente (LGPD).
function mascarar(tel?: string): string {
  const s = String(tel ?? '');
  return s.length > 4 ? `***${s.slice(-4)}` : '***';
}


/** Corta no limite da Meta, com "…" quando corta. */
/**
 * O corpo da REAÇÃO, como no exemplo da doc da Meta ("Reaction messages"): `messaging_product`, `recipient_type`, `to`,
 * `type: reaction` e `reaction` com o `message_id` (o wamid da mensagem do cliente) e o `emoji`.
 */
export function corpoDaReacao(para: string, wamid: string, emoji: string) {
  return {
    messaging_product: 'whatsapp',
    recipient_type: 'individual',
    to: para,
    type: 'reaction',
    reaction: { message_id: wamid, emoji },
  };
}

export function cortar(s: string, max: number): string {
  const t = String(s ?? '').trim();
  return t.length <= max ? t : `${t.slice(0, Math.max(0, max - 1)).trimEnd()}…`;
}

/** Corta numa palavra inteira (a linha da lista tem 24 letras): "Batata com cheddar e…". */
export function cortarNaPalavra(s: string, max: number): string {
  const t = String(s ?? '').trim();
  if (t.length <= max) return t;
  const parte = t.slice(0, max - 1);
  const espaco = parte.lastIndexOf(' ');
  return `${(espaco > max / 2 ? parte.slice(0, espaco) : parte).trimEnd()}…`;
}

/** O id de uma opção que guarda o título INTEIRO (o da lista é cortado em 24): a resposta volta com o nome todo. */
export const PREFIXO_TITULO = 't:';

/**
 * Opções sem título saem; o id que faltar vira "1", "2"… (a Meta pede id único por opção). "Título — detalhe" (o formato
 * que o Regem manda ao robô, F5) separa o detalhe na descrição da linha da lista ("Bacon" · "+R$ 3,50"). Título maior que
 * a linha da lista: o id guarda o título inteiro, e a resposta do cliente volta com ele (`textoDe`).
 */
export function opcoesValidas(opcoes: { id?: string; titulo: string; descricao?: string }[]) {
  const ok = (Array.isArray(opcoes) ? opcoes : []).filter((o) => String(o?.titulo ?? '').trim());
  const vistos = new Set<string>();
  return ok.map((o, i) => {
    let titulo = String(o.titulo).trim();
    let descricao = o.descricao ? String(o.descricao).trim() : undefined;
    const partes = !descricao ? titulo.match(/^(.+?)\s+—\s+(.+)$/) : null;
    if (partes) {
      titulo = partes[1].trim();
      descricao = partes[2].trim();
    }
    let id = String(o.id ?? '').trim().slice(0, 200) || (titulo.length > 24 ? `${PREFIXO_TITULO}${titulo}`.slice(0, 200) : String(i + 1));
    if (vistos.has(id)) id = `${id}-${i + 1}`;
    vistos.add(id);
    return { id, titulo, descricao };
  });
}

/**
 * Botões (até 3) só quando cabem INTEIROS: título de até 20 letras e nenhum preço que ficaria de fora. Senão, lista — no
 * teste do dono, "Pagar na entrega (dinheiro ou maquininha)" chegava como "Pagar na entrega (d…" e o robô cortava as
 * opções em 3 (os 7 refrigerantes viraram 3).
 */
export function cabeEmBotoes(ops: { titulo: string; descricao?: string }[]): boolean {
  return ops.length <= 3 && ops.every((o) => o.titulo.length <= 20 && !/R\$/.test(o.descricao ?? ''));
}

// A mensagem do cliente como o robô (n8n) recebe — o MESMO formato nas duas vias (Fase 2 do robô): a API oficial
// preenche `phoneNumberId`; a Evolution (passando pelo Regem), `instancia` e `jid`. É com essa chave que o robô consulta
// e responde (publico/bot/loja, cardapio, taxa, responder, midia).
export type MsgNormalizada = {
  provedor: 'cloud' | 'evolution';
  tenantId: string;
  cardapioToken: string | null;
  phoneNumberId: string | null;
  instancia?: string | null;
  /** Evolution: o jid da conversa (para baixar a mídia). */
  jid?: string | null;
  loja: { nome: string | null; aberto: boolean };
  de: string;
  nome: string | null;
  tipo: string;
  texto: string;
  mensagemId: string;
  timestamp: number;
  midiaId: string | null;
  /** O nome do arquivo, quando é documento ("Comprovante_….pdf") — um dos sinais do comprovante (`comprovante-do-cliente.ts`). */
  arquivoNome?: string | null;
  /** O id da opção que o cliente tocou (botão ou linha da lista enviados por publico/bot/responder); o texto é o título. */
  opcaoId: string | null;
  roboSaudacao: string | null;
  /** Mensagem de loja fechada/pausada (Delivery › Configurações › Robô de atendimento). */
  roboAusencia: string | null;
  roboPrompt: string | null;
  /** Respostas prontas da loja: [{ gatilho, resposta }]. */
  roboMensagens: any[];
  /**
   * A ficha desta conversa (common/conversa-do-robo.ts, F3): o robô a devolve no cabeçalho `x-regem-conversa` das rotas
   * que leem ou mudam dados do cliente (cadastro, endereços, carrinho, pedido) — a loja e o telefone vêm dela.
   */
  conversa?: string | null;
  /**
   * Responder EM ÁUDIO (pausa dos pedidos, F4 — mig 396): o cliente que já recebeu a mensagem da pausa insistiu ou não
   * entendeu. O nó "Prepara a resposta" do n8n fala quando `tipo === 'audio'` OU isto vem `true` — a mesma voz.
   */
  responderFalado?: boolean;
  /**
   * Q7 — o cliente IMPACIENTE: N mensagens seguidas sem resposta (a régua da TR-12, pelos ajustes da loja). O atendente
   * responde curto; com `audio` (o ajuste "Responder em áudio ao cliente impaciente", desligado de fábrica), também em áudio.
   */
  impaciente?: Impaciente;
};

@Injectable()
export class WhatsappCloudService {
  private readonly logger = new Logger('WhatsappCloud');
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    // O aviso em tempo real dos casos que a entrada abre ou devolve à fila (opcional: os testes passam só o banco).
    @Optional() private readonly events?: EventEmitter2,
    // O gestor que liga ou para os avisos pelo WhatsApp (mig 375) fica na auditoria. Opcional, como o de cima.
    @Optional() private readonly auditoria?: AuditoriaService,
    // O número do Mister (mig 417) é da distribuição: a mensagem que chega a ele é tratada lá, nunca como a de uma loja.
    @Optional() private readonly mister?: MisterEntradaService,
    // As respostas ao número de marketing que são de outro módulo (F4b parte 2 das vagas).
    @Optional() private readonly respostas?: RespostasDoMarketingService,
  ) {}

  private token(): string {
    const t = process.env.WA_CLOUD_TOKEN ?? '';
    // Numa vez da avaliação do atendente nada vai à Meta (`pedirAMeta`): sem o token (o banco de teste, o CI), ela segue igual.
    if (!t && dentroDaAvaliacao()) return 'avaliacao-sem-token';
    if (!t) throw new BadRequestException('WA_CLOUD_TOKEN não configurado no servidor.');
    return t;
  }

  // Resolve a LOJA pelo Phone Number ID da Meta. É a chave multi-tenant deste lado:
  // a URL de callback do webhook é uma só para todas as lojas, então quem diz de quem
  // é a mensagem é o metadata.phone_number_id do payload.
  private async lojaPorPhoneId(phoneNumberId: string) {
    if (!phoneNumberId) return null;
    const [cfg] = await this.db
      .select()
      .from(cardapioConfig)
      .where(eq(cardapioConfig.waCloudPhoneId, phoneNumberId));
    return cfg ?? null;
  }

  /**
   * A loja do número de MARKETING na API oficial (papel 'marketing', da rede — o que as campanhas e as automáticas usam):
   * só quando é de UMA loja. Quem chama já viu que o número não é o principal de ninguém. Banco sem a tabela (o de uma
   * loja, o do CI) = nenhuma: a mensagem segue "não vinculada", como antes.
   */
  protected async lojaPeloMarketing(phoneNumberId: string): Promise<{ tenantId: string } | null> {
    if (!phoneNumberId) return null;
    let achados: any[];
    try {
      achados = await this.db
        .select({ tenantId: whatsappNumero.tenantId })
        .from(whatsappNumero)
        .where(
          and(
            eq(whatsappNumero.phoneId, phoneNumberId),
            eq(whatsappNumero.papel, 'marketing'),
            eq(whatsappNumero.provedor, 'cloud'),
            isNull(whatsappNumero.unidadeId),
          ),
        );
    } catch (e: any) {
      if (e?.code === '42P01' || e?.cause?.code === '42P01') return null;
      throw e;
    }
    const lojas = [...new Set((achados as any[]).map((a) => String(a.tenantId)))];
    if (lojas.length > 1) this.logger.warn(`o número de marketing ${phoneNumberId} está em ${lojas.length} lojas: a mensagem fica de fora.`);
    return lojas.length === 1 ? { tenantId: lojas[0] } : null;
  }

  /**
   * A mensagem que chega ao número de MARKETING. Ele só envia (campanhas, automáticas, avisos): o robô não responde por
   * ele. Daqui valem a saída das ofertas (SAIR, os botões "Sair das ofertas" e "Não quero mais receber") e a volta
   * (VOLTAR), com a confirmação pelo próprio número de marketing — a pessoa acabou de escrever, a janela está aberta. A
   * mensagem de saída e de volta fica gravada (é ela que segura o reenvio da Meta — ERR-319); o resto fica de fora, como antes.
   */
  private readonly vistosDoMarketing = new Map<string, number>(); // wamid → até quando lembrar

  /** A mensagem ao número de marketing já passou pelos ganchos (o reenvio da Meta)? Marca como vista. Sem id, nunca. */
  private marketingJaVisto(wamid: string): boolean {
    if (!wamid) return false;
    const agora = Date.now();
    if ((this.vistosDoMarketing.get(wamid) ?? 0) > agora) return true;
    this.vistosDoMarketing.set(wamid, agora + 10 * 60_000);
    if (this.vistosDoMarketing.size > 5_000) for (const [k, ate] of this.vistosDoMarketing) if (ate <= agora) this.vistosDoMarketing.delete(k);
    return false;
  }

  private async entradaDoMarketing(tenantId: string, phoneId: string, v: any): Promise<void> {
    for (const m of v?.messages ?? []) {
      const de = soDigitos(m?.from);
      if (!de) continue;
      const texto = this.textoDe(m);
      const txt = texto.trim().toLowerCase();
      // O reenvio da Meta (o mesmo wamid em 10 minutos) já foi tratado nesta réplica — pelo gancho ou pelo SAIR/VOLTAR (que
      // ainda confere pelo banco, para outra réplica): não passa de novo.
      if (this.marketingJaVisto(String(m?.id ?? ''))) continue;
      // A resposta que é de outro módulo (o aviso da vaga: "Tenho interesse", "Não quero mais receber") vem antes do SAIR genérico.
      if (this.respostas) {
        const tratou = await this.respostas.tratar({ tenantId, telefone: de, texto, responder: async (t) => void (await this.enviarTexto(tenantId, de, t, { phoneId })) });
        if (tratou) continue;
      }
      const sai = PEDE_SAIDA.test(txt);
      if (!sai && !PEDE_VOLTA.test(txt)) {
        this.logger.log(`mensagem ao número de marketing da loja ${tenantId} de=${mascarar(de)} tipo=${m?.type}: não é SAIR nem VOLTAR, fica de fora`);
        continue;
      }
      try {
        const nova = await this.gravar({ tenantId, telefone: de, direcao: 'entrada', tipo: String(m?.type ?? 'text'), texto, wamid: String(m?.id ?? '') || null });
        if (nova === false) continue; // o reenvio da Meta: já tratada
        if (sai) await registrarSaida(this.db, { tenantId, telefone: de, origem: 'whatsapp', motivo: 'palavra_chave' });
        else await registrarVolta(this.db, { tenantId, telefone: de, origem: 'whatsapp' });
        await this.enviarTexto(tenantId, de, sai ? TEXTO_SAIU : TEXTO_VOLTOU, { phoneId });
      } catch (e: any) {
        this.logger.warn(`${sai ? 'opt-out (SAIR)' : 'volta (VOLTAR)'} pelo número de marketing de ${mascarar(de)} não gravado: ${e?.message ?? e}`);
      }
    }
  }

  // Extrai o texto de qualquer tipo de mensagem que a Meta entrega. Tipos sem texto
  // (imagem sem legenda, áudio) voltam string vazia — o workflow decide o que fazer.
  private textoDe(m: any): string {
    if (m?.text?.body) return String(m.text.body);
    if (m?.button?.text) return String(m.button.text);
    // A opção da lista com o título cortado em 24 volta com o nome INTEIRO, que o id guarda (opcoesValidas).
    const resposta = m?.interactive?.button_reply ?? m?.interactive?.list_reply;
    const idDoTitulo = String(resposta?.id ?? '');
    if (idDoTitulo.startsWith(PREFIXO_TITULO) && idDoTitulo.length > PREFIXO_TITULO.length) return idDoTitulo.slice(PREFIXO_TITULO.length);
    if (m?.interactive?.button_reply?.title) return String(m.interactive.button_reply.title);
    if (m?.interactive?.list_reply?.title) return String(m.interactive.list_reply.title);
    for (const k of ['image', 'video', 'document', 'audio']) {
      if (m?.[k]?.caption) return String(m[k].caption);
    }
    // A mensagem que o cliente corrigiu (ERR-2051): o texto novo.
    if (m?.type === 'edit') return lerCorrecao(m).texto;
    // A localização que o cliente mandou (o endereço de entrega por distância — F3): o mesmo texto da Evolution.
    if (m?.location && Number.isFinite(Number(m.location.latitude)) && Number.isFinite(Number(m.location.longitude)))
      return `[localização] ${Number(m.location.latitude)},${Number(m.location.longitude)}`;
    // A resposta do formulário da nota (mig 456): "📋 Avaliação: nota 5 · Sabor · "…"" na caixa de conversas.
    if (m?.interactive?.type === 'nfm_reply') return textoDaResposta(lerRespostaDoFormulario(m));
    return '';
  }

  // Id da mídia, quando houver — o workflow usa para baixar (ex.: transcrever áudio).
  private midiaDe(m: any): string | null {
    for (const k of ['image', 'video', 'document', 'audio', 'sticker']) {
      if (m?.[k]?.id) return String(m[k].id);
    }
    return null;
  }

  // Grava a mensagem no historico. Idempotente pelo indice unico (tenant, wamid):
  // a Meta REENVIA o webhook quando nao recebe 200 a tempo, e sem isso a mesma
  // mensagem apareceria duplicada no painel.
  //
  // Nunca derruba o fluxo: perder uma linha de historico e ruim, mas deixar de
  // responder o cliente por causa disso e pior.
  //
  // Devolve se a linha é NOVA: `false` = este wamid já estava gravado (reenvio da Meta) e o
  // robô não deve responder de novo (ERR-319); `null` = não deu para saber (sem wamid ou falha
  // ao gravar) — aí quem chama segue, porque responder em dobro é melhor que não responder.
  private async gravar(linha: {
    tenantId: string;
    telefone: string;
    direcao: 'entrada' | 'saida';
    tipo?: string;
    texto?: string | null;
    midiaId?: string | null;
    wamid?: string | null;
    status?: string | null;
    nomeContato?: string | null;
    criadoEm?: Date; // histórico importado: preserva a data original (ordena o inbox)
  }): Promise<boolean | null> {
    try {
      const novas = await this.db
        .insert(whatsappMensagem)
        .values({
          tenantId: linha.tenantId,
          telefone: linha.telefone,
          direcao: linha.direcao,
          tipo: linha.tipo ?? 'text',
          texto: linha.texto ?? null,
          midiaId: linha.midiaId ?? null,
          wamid: linha.wamid ?? null,
          status: linha.status ?? null,
          nomeContato: linha.nomeContato ?? null,
          ...(linha.criadoEm ? { criadoEm: linha.criadoEm } : {}),
        })
        .onConflictDoNothing()
        .returning({ id: whatsappMensagem.id });
      if (!linha.wamid) return null;
      return Array.isArray(novas) ? novas.length > 0 : null;
    } catch (e: any) {
      this.logger.error(`falha ao gravar historico: ${e?.message ?? e}`);
      return null;
    }
  }

  /** A correção só mexeu na escrita (acento, vírgula, maiúscula)? Compara com a mensagem gravada; sem ela, segue ao atendente. */
  private async correcaoSoDeEscrita(tenantId: string, m: any): Promise<boolean> {
    const { originalId, texto } = lerCorrecao(m);
    if (!originalId || !texto) return false;
    try {
      const [antes] = await this.db
        .select({ texto: whatsappMensagem.texto })
        .from(whatsappMensagem)
        .where(and(eq(whatsappMensagem.tenantId, tenantId), eq(whatsappMensagem.wamid, originalId)))
        .limit(1);
      return mudouSoAEscrita(antes?.texto, texto);
    } catch (e: any) {
      this.logger.warn(`a mensagem corrigida não foi comparada com a de antes (segue ao atendente): ${e?.message ?? e}`);
      return false;
    }
  }

  // O robô está calado nesta conversa? (robo-pausa.ts). Se a consulta falhar, o robô responde — como antes da
  // pausa existir — e o motivo vai para o log: pausa é melhoria, não pode calar a loja inteira.
  private async conversaPausada(tenantId: string, telefone: string): Promise<boolean> {
    try {
      return (await estadoDaPausa(this.db, tenantId, telefone)).pausado;
    } catch (e: any) {
      this.logger.warn(`pausa de ${mascarar(telefone)} não consultada (o robô responde): ${e?.message ?? e}`);
      return false;
    }
  }

  // Do outro lado parece um robô? (robo-do-outro-lado.ts). Pela conversa gravada dos últimos 30 minutos. Se a consulta
  // falhar, o robô responde — como antes — e o motivo vai para o log: o detector é melhoria, não pode calar a loja.
  // A conversa lida fica em `lida.conversa` (Q7: o impaciente se conta por ela, sem ler o banco de novo).
  private async roboDoOutroLado(cfg: any, de: string, m: any, lida: { conversa?: MensagemDaConversa[] } = {}): Promise<boolean> {
    try {
      const conversa = await conversaRecenteOficial(this.db, cfg.tenantId, de);
      lida.conversa = conversa;
      const r = await portaoDoRoboDoOutroLado(this.db, {
        tenantId: cfg.tenantId,
        telefone: de,
        conversa,
        atual: { texto: this.textoDe(m), tipo: String(m?.type ?? 'text') },
        gravada: true,
      });
      if (r.calar)
        this.logger.log(`sem encaminhar (parece um robô do outro lado: ${[r.porque, ...r.avaliacao.sinais].join(', ')}) de=${mascarar(de)}`);
      return r.calar;
    } catch (e: any) {
      this.logger.warn(`robô do outro lado não conferido para ${mascarar(de)} (o robô responde): ${e?.message ?? e}`);
      return false;
    }
  }

  // É a resposta do cliente ao "entregador sem contato"? (resposta-ao-sem-contato.ts). Se for, vira chamado urgente do
  // pedido, o cliente recebe a confirmação (uma por aviso) e o robô NÃO recebe a mensagem. Se a conferência falhar, a
  // mensagem segue ao robô, como antes, e o motivo vai para o log.
  private async respostaAoSemContato(cfg: any, de: string, nome: string | null, texto: string): Promise<boolean> {
    try {
      const r = await portaoDaRespostaAoSemContato(this.db, (ev, p) => this.events?.emit(ev, p), {
        tenantId: cfg.tenantId,
        unidadeId: cfg.unidadeId ?? null,
        telefone: de,
        nome,
        texto,
      });
      if (!r.tratou) return false;
      this.logger.log(`resposta ao "entregador sem contato" (pedido ${r.pedidoId}): chamado urgente, sem robô — de=${mascarar(de)}`);
      if (r.responder && r.pedidoId) {
        try {
          await this.enviarTexto(cfg.tenantId, de, r.responder);
          await registrarConfirmacao(this.db, cfg.tenantId, r.pedidoId, 'enviado');
        } catch (e: any) {
          this.logger.warn(`confirmação da resposta ao "sem contato" não saiu para ${mascarar(de)}: ${e?.message ?? e}`);
          await registrarConfirmacao(this.db, cfg.tenantId, r.pedidoId, 'falhou', String(e?.message ?? e));
        }
      }
      return true;
    } catch (e: any) {
      this.logger.warn(`resposta ao "sem contato" não conferida para ${mascarar(de)} (segue ao robô): ${e?.message ?? e}`);
      return false;
    }
  }

  // O aviso da PORTARIA (mig 527): é a resposta do cliente ao "está chegando — pode aguardar na portaria?"? O botão vai ao
  // entregador e o Regem responde (true: o robô não recebe); o texto livre logo depois do aviso vai ao entregador e segue
  // (false). Nunca lança: a conferência que falhar deixa a mensagem seguir o caminho de sempre.
  private async respostaAPortaria(cfg: any, de: string, m: any): Promise<boolean> {
    try {
      const r = await portaoDaPortaria(this.db, {
        tenantId: cfg.tenantId,
        telefone: de,
        texto: this.textoDe(m),
        opcaoId: m?.interactive?.button_reply?.id ?? null,
      });
      if (!r.tratou) return false;
      this.logger.log(`resposta ao aviso da portaria (pedido ${r.pedidoId}): foi ao entregador, sem robô — de=${mascarar(de)}`);
      if (r.responder) {
        try {
          await this.enviarTexto(cfg.tenantId, de, r.responder);
        } catch (e: any) {
          this.logger.warn(`resposta ao aviso da portaria não saiu para ${mascarar(de)}: ${e?.message ?? e}`);
        }
      }
      return true;
    } catch (e: any) {
      this.logger.warn(`aviso da portaria não conferido para ${mascarar(de)} (segue ao robô): ${e?.message ?? e}`);
      return false;
    }
  }

  // O toque no "Posso" / "Não posso" do turno oferecido e no "Aceito" / "Não aceito" da convocação (contratação, frente 3):
  // o `button.payload` dos modelos `turno_disponivel` e `convocacao_turno` ou o `button_reply.id` da mensagem com botões
  // (dentro da janela). Só o toque do Regem (`of:` e `cv:`) e do telefone da própria pessoa (V79); o resto segue. A frase
  // volta como mensagem INTERNA (o trabalhador não é cliente), na janela que o toque abriu. Nunca lança: a conferência que
  // falhar deixa a mensagem seguir.
  private async respostaATrabalhador(cfg: any, de: string, m: any): Promise<boolean> {
    const toque = m?.button?.payload ?? m?.interactive?.button_reply?.id ?? null;
    if (!pareceToqueDoTrabalhador(toque)) return false;
    try {
      const r = await respostaDoTrabalhador(this.db, { tenantId: cfg.tenantId, telefone: de, toque, auditoria: this.auditoria ?? null });
      if (!r.tratou) return false;
      this.logger.log(`resposta do trabalhador (turno oferecido ou convocação) gravada, sem robô — de=${mascarar(de)}`);
      if (r.responder) {
        try {
          await this.enviarInterno(cfg.tenantId, de, { texto: r.responder });
        } catch (e: any) {
          this.logger.warn(`a frase da resposta do trabalhador não saiu para ${mascarar(de)}: ${e?.message ?? e}`);
        }
      }
      return true;
    } catch (e: any) {
      this.logger.warn(`resposta do trabalhador não conferida para ${mascarar(de)} (segue o caminho de sempre): ${e?.message ?? e}`);
      return false;
    }
  }

  // "Cheguei" na retirada (Onda 3, mig 354; chegada/chegada.service.ts). É um "cheguei" de quem tem pedido de RETIRADA
  // esperando hoje, numa loja que usa o "Cheguei"? Avisa a loja (a Retirada, o KDS e o aviso em qualquer tela) e responde
  // ao cliente. Não é, ou a conferência falhou: segue o caminho de sempre (o motivo vai para o log).
  private chegadaSvc?: ChegadaService;
  private async chegueiPeloWhatsapp(cfg: any, de: string, texto: string): Promise<boolean> {
    try {
      this.chegadaSvc ??= new ChegadaService(this.db);
      const r = await this.chegadaSvc.porWhatsapp(cfg.tenantId, de, texto);
      if (!r.tratou) return false;
      this.logger.log(`"cheguei" na retirada (pedido ${(r.pedidoIds ?? []).join(',')}), sem robô — de=${mascarar(de)}`);
      if (r.responder) {
        try {
          await this.enviarTexto(cfg.tenantId, de, r.responder);
        } catch (e: any) {
          this.logger.warn(`resposta ao "cheguei" não saiu para ${mascarar(de)}: ${e?.message ?? e}`);
        }
      }
      return true;
    } catch (e: any) {
      this.logger.warn(`"cheguei" não conferido para ${mascarar(de)} (segue o caminho de sempre): ${e?.message ?? e}`);
      return false;
    }
  }

  // A resposta ao aviso da RETIRADA QUE NINGUÉM BUSCA (mig 629): "Estou a caminho" e "Não vou buscar", pelo botão ou escrito. Só de
  // quem recebeu o aviso e ainda não buscou; não é, ou a conferência falhou: segue o caminho de sempre.
  private retiradaSvc?: RetiradaNaoBuscadaService;
  private async respostaARetirada(cfg: any, de: string, texto: string, opcaoId: string | null): Promise<boolean> {
    try {
      this.retiradaSvc ??= new RetiradaNaoBuscadaService(this.db);
      const r = await this.retiradaSvc.porWhatsapp((ev, p) => this.events?.emit(ev, p), { tenantId: cfg.tenantId, telefone: de, texto, opcaoId });
      if (!r.tratou) return false;
      this.logger.log(`resposta ao aviso da retirada (pedido ${(r.pedidoIds ?? []).join(',')}), sem robô — de=${mascarar(de)}`);
      if (r.responder)
        await this.enviarTexto(cfg.tenantId, de, r.responder).catch((e: any) =>
          this.logger.warn(`a frase da resposta da retirada não saiu para ${mascarar(de)}: ${e?.message ?? e}`),
        );
      return true;
    } catch (e: any) {
      this.logger.warn(`resposta da retirada não conferida para ${mascarar(de)} (segue o caminho de sempre): ${e?.message ?? e}`);
      return false;
    }
  }

  // A resposta à pergunta do perfil (`perfil-cliente/pergunta-do-perfil.ts`): grava a escolha e responde; o atendente não recebe.
  private async respostaDoPerfil(cfg: { tenantId: string }, de: string, texto: string, opcaoId: string | null): Promise<boolean> {
    try {
      const r = await portaoDoPerfil(this.db, { tenantId: cfg.tenantId, telefone: de, texto, opcaoId, link: linkDaPrivacidade() });
      if (!r.tratou) return false;
      this.logger.log(`resposta à pergunta do perfil: ${r.resposta}${r.responder ? '' : ' (repetida)'} — de=${mascarar(de)}`);
      if (r.responder)
        await this.enviarTexto(cfg.tenantId, de, r.responder).catch((e: any) =>
          this.logger.warn(`a frase da resposta do perfil não saiu para ${mascarar(de)}: ${e?.message ?? e}`),
        );
      return true;
    } catch (e: any) {
      this.logger.warn(`resposta à pergunta do perfil não gravada para ${mascarar(de)} (segue o caminho de sempre): ${e?.message ?? e}`);
      return false;
    }
  }

  // É a resposta ao "Chegou tudo certo?" (conferir-entrega.ts, B1)? Se for: agradece, ou abre o caso na central
  // (problema / não chegou), e o robô NÃO recebe a mensagem. Se a conferência falhar, a mensagem segue ao robô.
  private async respostaAConferencia(cfg: any, de: string, nome: string | null, texto: string, opcaoId: string | null): Promise<boolean> {
    try {
      const r = await portaoDaConferencia(this.db, (ev, p) => this.events?.emit(ev, p), {
        tenantId: cfg.tenantId,
        unidadeId: cfg.unidadeId ?? null,
        telefone: de,
        nome,
        texto,
        opcaoId,
      });
      if (!r.tratou) return false;
      this.logger.log(`resposta ao "chegou tudo certo?" (pedido ${r.pedidoId}): ${r.resposta} — de=${mascarar(de)}`);
      // "Tudo certo 👍": com o formulário da nota publicado e o pedido ainda sem nota, o obrigado vira o convite com o
      // botão "Avaliar pedido" (fase A2, mig 456). Não deu: o obrigado de sempre.
      if (r.resposta === 'ok' && r.pedidoId && (await this.convidarParaANota(cfg.tenantId, de, r.pedidoId))) return true;
      if (r.responder) {
        await this.enviarTexto(cfg.tenantId, de, r.responder).catch((e: any) =>
          this.logger.warn(`a resposta ao "chegou tudo certo?" não saiu para ${mascarar(de)}: ${e?.message ?? e}`),
        );
      }
      return true;
    } catch (e: any) {
      this.logger.warn(`resposta ao "chegou tudo certo?" não conferida para ${mascarar(de)} (segue ao robô): ${e?.message ?? e}`);
      return false;
    }
  }

  /**
   * A PRÉ-ENTREVISTA DA VAGA (frente 1 da contratação, mig 580 — `vagas/pre-entrevista/portao.ts`): a resposta da pergunta da
   * vez, o "Pedir explicação" do retorno da decisão e o banco de talentos. true = o Regem tratou (a resposta sai aqui, com
   * botões ou lista, DEPOIS da gravação — V167) e o atendente não recebe. O portão nunca lança (a falha é `tratou: false`); o
   * envio que falha fica no log — a resposta já está gravada e a próxima mensagem segue do passo.
   */
  private async respostaAPreEntrevista(cfg: any, de: string, m: any, opcaoId: string | null, soExplicar = false): Promise<boolean> {
    const r = await portaoNaEntrada(this.db, {
      tenantId: cfg.tenantId,
      unidadeId: cfg.unidadeId ?? null,
      canal: 'cloud',
      de,
      texto: this.textoDe(m),
      opcaoId,
      tipo: String(m?.type ?? 'text'),
      soExplicar,
    });
    if (!r.tratou) return false;
    this.logger.log(`pré-entrevista: respondida pelo Regem (sem o atendente) — de=${mascarar(de)}`);
    try {
      await mandarAsMensagens(r.mensagens, {
        texto: (t) => this.enviarTexto(cfg.tenantId, de, t),
        opcoes: (t, ops, botao) => this.enviarOpcoes(cfg.tenantId, de, t, ops, botao),
      });
    } catch (e: any) {
      this.logger.warn(`pré-entrevista: a resposta não saiu para ${mascarar(de)}: ${e?.message ?? e}`);
    }
    return true;
  }

  /**
   * O CONVITE PARA A NOTA (fase A2, mig 456): a mensagem do formulário no lugar do obrigado. true = saiu (fica no registro
   * dos envios do pedido); false = não convida ou não saiu (quem chama manda o obrigado de sempre). Nunca lança.
   */
  private async convidarParaANota(tenantId: string, de: string, pedidoId: string): Promise<boolean> {
    let convite: Awaited<ReturnType<typeof conviteDaNota>> = null;
    try {
      convite = await conviteDaNota(this.db, tenantId, pedidoId);
    } catch (e: any) {
      this.logger.warn(`convite para a nota do pedido ${pedidoId} não conferido (sai o obrigado): ${e?.message ?? e}`);
      return false;
    }
    if (!convite) return false;
    try {
      await this.enviarFormulario(tenantId, de, {
        corpo: TEXTO_DO_CONVITE,
        flowId: convite.flowId,
        token: convite.token,
        botao: BOTAO_DO_FORMULARIO,
        tela: TELA_DO_FORMULARIO,
        dados: { titulo: convite.titulo },
      });
      await registrarConvite(this.db, { tenantId, unidadeId: convite.unidadeId, pedidoId, resultado: 'enviado' });
      this.logger.log(`convite para a nota do pedido ${pedidoId} enviado — de=${mascarar(de)}`);
      return true;
    } catch (e: any) {
      const motivo = String(e?.message ?? e);
      await registrarConvite(this.db, { tenantId, unidadeId: convite.unidadeId, pedidoId, resultado: 'falhou', motivo });
      this.logger.warn(`convite para a nota do pedido ${pedidoId} não saiu (sai o obrigado): ${motivo}`);
      return false;
    }
  }

  /**
   * A RESPOSTA DO FORMULÁRIO DA NOTA (`interactive.nfm_reply`, mig 456): grava a nota pelo caminho da página e responde
   * (o Google só na nota 5). Não é o nosso formulário: false (segue o caminho de sempre). Falhou: o robô não recebe a
   * resposta de formulário (não teria o que fazer com ela) — o motivo vai para o log.
   */
  private async respostaDoFormulario(cfg: any, de: string, nome: string | null, m: any): Promise<boolean> {
    if (m?.interactive?.type !== 'nfm_reply') return false;
    try {
      const r = await portaoDaNotaPeloWhatsapp(this.db, (ev, p) => this.events?.emit(ev, p), { tenantId: cfg.tenantId, telefone: de, nome, m });
      if (!r.tratou) return false;
      this.logger.log(`resposta do formulário da nota (pedido ${r.pedidoId ?? '?'})${r.motivo ? `: ${r.motivo}` : ''} — de=${mascarar(de)}`);
      if (r.responder) {
        await this.enviarTexto(cfg.tenantId, de, r.responder).catch((e: any) =>
          this.logger.warn(`a resposta à nota não saiu para ${mascarar(de)}: ${e?.message ?? e}`),
        );
      }
      return true;
    } catch (e: any) {
      this.logger.warn(`resposta do formulário da nota não gravada para ${mascarar(de)}: ${e?.message ?? e}`);
      return true;
    }
  }

  // O GESTOR respondendo aos avisos do atendimento (mig 375): o código de ligar, PARAR/VOLTAR AVISOS e o "Ver por aqui"
  // do modelo. Tratada: não vai ao robô nem entra na caixa de conversas. Falhou: segue o caminho de sempre.
  private async respostaDoGestor(cfg: any, de: string, m: any): Promise<boolean> {
    try {
      return await portaoDoGestor(
        this.db,
        {
          tenantId: cfg.tenantId,
          telefone: de,
          texto: this.textoDe(m),
          // O botão de uma decisão (parte 5b): o id que o Regem pôs no botão.
          opcaoId: String(m?.interactive?.button_reply?.id ?? m?.interactive?.list_reply?.id ?? '') || null,
          idMensagem: String(m?.id ?? '') || null,
        },
        (texto) => this.enviarInterno(cfg.tenantId, de, { texto }),
        this.auditoria ? (e) => this.auditoria!.registrar(e as any) : undefined,
        this.events ? (ev, p) => this.events!.emit(ev, p) : undefined,
      );
    } catch (e: any) {
      this.logger.warn(`resposta do gestor não conferida para ${mascarar(de)} (segue o caminho de sempre): ${e?.message ?? e}`);
      return false;
    }
  }

  // Pausa o robô para UMA conversa (coexistência: o lojista respondeu pelo app) pelo tempo da loja
  // (robo-pausa.ts, mig 342). Best-effort.
  private async pausarRoboConversa(tenantId: string, telefone: string): Promise<void> {
    try {
      const tel = soDigitos(telefone);
      if (!tel) return;
      await pausarPeloAtendente(this.db, { tenantId, telefone: tel, motivo: 'app' });
      this.logger.log(`coexistência: robô pausado para ${mascarar(tel)} (dono respondeu pelo app).`);
    } catch (e: any) {
      /* best-effort: pausar é melhoria, nunca pode derrubar o webhook */
      this.logger.warn(`coexistência: pausa de ${mascarar(telefone)} não gravada: ${e?.message ?? e}`);
    }
  }

  // Processa UM evento do webhook. Resolve a loja, aplica os portões (provedor certo,
  // robô ativo, conversa não pausada) e encaminha ao n8n no formato normalizado.
  // Nunca lança: erro aqui não pode virar retry/desativação do webhook na Meta.
  async processar(body: any): Promise<void> {
    for (const entry of body?.entry ?? []) {
      for (const ch of entry?.changes ?? []) {
        const v = ch?.value ?? {};
        const phoneNumberId = String(v?.metadata?.phone_number_id ?? '');

        // business_capability_update: a Meta mudou o LIMITE de envio (tier). Cacheia na
        // loja para o Regem mostrar sem chamada ao vivo (v24: max_daily_conversations_per_business;
        // v23: max_daily_conversation_per_phone — este SAI em fev/2026).
        // ⚠️ A doc da Meta se contradiz: declara o campo como Integer e o exemplo de payload
        // traz 2000, mas a tabela de valores do mesmo webhook lista strings TIER_*. Aceita as
        // DUAS formas — com Number() cru, um "TIER_2K" virava NaN e o limite novo era jogado
        // fora em silêncio. -1 = ilimitado na forma antiga (o > 0 também descartava).
        if (ch?.field === 'business_capability_update') {
          const bruto = v?.max_daily_conversations_per_business ?? v?.max_daily_conversation_per_phone ?? null;
          const novo =
            Number(bruto) === -1
              ? ('ilimitado' as const)
              : WhatsappCloudService.tierParaNumero(bruto == null ? null : String(bruto));
          if (novo !== null) await this.atualizarLimiteCache(String(entry?.id ?? ''), phoneNumberId || undefined, novo);
          else if (bruto != null)
            this.logger.warn(`business_capability_update com limite não reconhecido: ${JSON.stringify(bruto)}`);
          continue;
        }

        for (const st of v?.statuses ?? []) {
          // Em 'failed', a Meta manda o MOTIVO em st.errors — logamos para diagnóstico
          // (ex.: imagem do card inacessível, número inválido, sem crédito). Grava o motivo
          // no status ('failed: <código> <título>') para o painel/inbox mostrar.
          const err = Array.isArray(st?.errors) ? st.errors[0] : null;
          const motivo = err ? `${err.code ?? ''} ${err.title ?? err.message ?? ''} ${err.error_data?.details ?? ''}`.trim() : '';
          this.logger.log(`status phone=${phoneNumberId} ${st?.status} id=${st?.id}${motivo ? ` — ${motivo}` : ''}`);
          if (st?.id && st?.status) {
            try {
              await this.db
                .update(whatsappMensagem)
                .set({ status: motivo ? `${st.status}: ${motivo}`.slice(0, 200) : String(st.status) })
                .where(eq(whatsappMensagem.wamid, String(st.id)));
            } catch {
              /* status e informativo: nunca vale derrubar o processamento */
            }
          }
          // O aviso do turno oferecido (contratação, frente 3) que a Meta aceitou e depois não entregou (ERR-1769): o
          // resultado chega à tela de quem ofereceu ("o aviso não saiu: mande pelo seu WhatsApp"). Só o que estava `enviado`.
          if (st?.id && st?.status === 'failed' && !ehServidorLocal()) {
            try {
              await this.db.execute(sql`
                update turno_oferecido_aviso set envio = 'falhou'
                 where wamid = ${String(st.id)} and envio = 'enviado'`);
            } catch {
              /* informativo, como o status acima */
            }
          }
          // A convocação (fase 7): "Entregue no WhatsApp da Ana" e "Lida" no histórico; o `failed` marca o envio que não saiu
          // (a tela mostra o `wa.me`). Só na nuvem; nunca lança (`statusDaConvocacao` engole o erro e anota).
          if (st?.id && st?.status && !ehServidorLocal()) await statusDaConvocacao(this.db, String(st.id), String(st.status));
          // O recibo da conta do dia (fase 8) que a Meta aceitou e depois não entregou: a tela mostra o `wa.me`. Nunca lança.
          if (st?.id && st?.status && !ehServidorLocal()) await statusDoRecibo(this.db, String(st.id), String(st.status));
          // O pedido ao fornecedor (Compras e fornecedores, CF-2) que a Meta aceitou e depois não entregou: "não chegou". Nunca lança.
          if (st?.id && st?.status && !ehServidorLocal()) await statusDoPedidoDeCompra(this.db, String(st.id), String(st.status));
        }

        // ERR-649 (rodada 7 de segurança, MIS-A-01): o número do Mister vem ANTES das lojas. Se uma loja tiver o identificador
        // dele no cadastro (erro de cadastro; os caminhos de cadastro agora recusam), as mensagens — com os códigos de ligar —,
        // os ecos e o histórico dele nunca vão para a caixa da loja.
        if (this.mister && (v?.messages?.length || v?.message_echoes?.length || v?.history?.length) && (await this.mister.ehONumeroDoMister(phoneNumberId))) {
          if (v?.messages?.length) await this.mister.receberDaMeta(phoneNumberId, v);
          continue;
        }

        // COEXISTÊNCIA — ecos das mensagens que o LOJISTA envia pelo app/WhatsApp Web
        // (smb_message_echoes). NÃO é mensagem do cliente: registra como SAÍDA no inbox
        // (o atendente vê o que foi dito à mão) e PAUSA o robô naquela conversa — o dono
        // assumiu, então o robô não responde por cima. Retomar é manual (como já é hoje).
        const echoes = v?.message_echoes ?? [];
        if (echoes.length) {
          const cfgE = await this.lojaPorPhoneId(phoneNumberId);
          if (cfgE && cfgE.provedor === 'cloud') {
            for (const e of echoes) {
              const cliente = soDigitos(e?.to);
              if (!cliente) continue;
              await this.gravar({
                tenantId: cfgE.tenantId,
                telefone: cliente,
                direcao: 'saida',
                tipo: String(e?.type ?? 'text'),
                texto: this.textoDe(e),
                midiaId: this.midiaDe(e),
                wamid: String(e?.id ?? '') || null,
                status: 'sent',
              });
              // O eco do aviso AUTOMÁTICO que o Regem acabou de pedir (código de entrega, status — que o n8n pode
              // mandar pela Evolution) não é o dono assumindo: não pausa o robô (ERR-332).
              if (ecoDeAvisoAutomatico(cfgE.tenantId, cliente)) {
                this.logger.log(`coexistência: eco de aviso automático para ${mascarar(cliente)} — robô segue ligado.`);
                continue;
              }
              await this.pausarRoboConversa(cfgE.tenantId, cliente);
            }
          }
          continue;
        }

        // COEXISTÊNCIA — histórico (field 'history'): a Meta envia, em chunks, as conversas
        // recentes do número quando ele entra em coexistência (se o lojista aceitou compartilhar).
        // Materializa no inbox preservando a data original. Dedup por (tenant, wamid).
        const historico = v?.history ?? [];
        if (historico.length) {
          const cfgH = await this.lojaPorPhoneId(phoneNumberId);
          if (cfgH && cfgH.provedor === 'cloud') {
            let n = 0;
            for (const chunk of historico) {
              for (const th of chunk?.threads ?? []) {
                const cliente = soDigitos(th?.id);
                if (!cliente) continue;
                for (const m of th?.messages ?? []) {
                  const de = soDigitos(m?.from);
                  // Se veio do próprio cliente (from == thread) é entrada; senão, saída.
                  const direcao = de && de === cliente ? 'entrada' : 'saida';
                  const ts = Number(m?.timestamp ?? 0);
                  await this.gravar({
                    tenantId: cfgH.tenantId,
                    telefone: cliente,
                    direcao,
                    tipo: String(m?.type ?? 'text'),
                    texto: this.textoDe(m),
                    midiaId: this.midiaDe(m),
                    wamid: String(m?.id ?? '') || null,
                    criadoEm: ts ? new Date(ts * 1000) : undefined,
                  });
                  n++;
                }
              }
            }
            this.logger.log(`coexistência: histórico importado (loja ${cfgH.tenantId}, ${n} msgs).`);
          }
          continue;
        }

        const mensagens = v?.messages ?? [];
        if (!mensagens.length) continue;

        const cfg = await this.lojaPorPhoneId(phoneNumberId);
        if (!cfg) {
          // O número do Mister não é de loja nenhuma: a conversa dele é tratada à parte (e só chega aqui porque nenhuma
          // loja tem este número — conectar recusa nos dois sentidos).
          if (await this.mister?.receberDaMeta(phoneNumberId, v)) continue;
          // O número de MARKETING da loja (separado do principal): a resposta a uma campanha, automática ou aviso de vaga.
          // Antes caía aqui como "não vinculado" e o SAIR se perdia (a pessoa continuava recebendo).
          const mkt = await this.lojaPeloMarketing(phoneNumberId);
          if (mkt) {
            await this.entradaDoMarketing(mkt.tenantId, phoneNumberId, v);
            continue;
          }
          // Número da Meta que não pertence a nenhuma loja: pode ser um número de
          // teste ou uma loja que ainda não foi vinculada. Não é erro — só não temos
          // para quem entregar.
          this.logger.warn(`phone_number_id ${phoneNumberId} não vinculado a nenhuma loja.`);
          continue;
        }

        // PORTÃO 1 — provedor. Se a loja está no Evolution, ignorar: senão o cliente
        // levaria resposta em dobro durante uma migração meio-feita.
        if (cfg.provedor !== 'cloud') {
          this.logger.warn(`loja ${cfg.tenantId} está em '${cfg.provedor}', evento da Cloud ignorado.`);
          continue;
        }

        // PORTÃO 2 — robô/loja ativos (amarra no enforcement de módulos ativáveis).
        const ativo = !!cfg.roboAtivo && !!cfg.ativo;

        const pausados = new Set(
          (Array.isArray(cfg.roboPausados) ? (cfg.roboPausados as any[]) : []).map(soDigitos),
        );
        const contatos: any[] = v?.contacts ?? [];

        for (const m of mensagens) {
          const de = soDigitos(m?.from);
          const nome = contatos.find((c) => soDigitos(c?.wa_id) === de)?.profile?.name ?? null;
          // A mensagem que a API não entrega (`unsupported`): o tipo que ela diz e o código do erro vão ao log (ERR-1873 — na
          // primeira noite em produção, 28 chegaram vazias e não dava para saber se eram a localização em tempo real). A tela
          // só diz "não repassou" (`conversa-na-tela.ts`); o log diz por quê (131051 = tipo que a API não entrega; 131060 = a
          // primeira mensagem de um contato num número ligado ao app WhatsApp Business — ERR-1872).
          const naoSuportada =
            m?.type === 'unsupported'
              ? ` (${[m?.unsupported?.type ? `original=${String(m.unsupported.type).slice(0, 40)}` : '', m?.errors?.[0]?.code ? `erro=${String(m.errors[0].code).slice(0, 12)}` : '', m?.errors?.[0]?.error_data?.details ? `detalhe=${String(m.errors[0].error_data.details).slice(0, 80)}` : ''].filter(Boolean).join(' ') || 'sem detalhe'})`
              : '';
          this.logger.log(
            `msg loja=${cfg.tenantId} de=${mascarar(de)} tipo=${m?.type}${naoSuportada} id=${m?.id}`,
          );

          // O gestor respondendo aos avisos do atendimento (mig 375) — antes de gravar: não é conversa de cliente.
          if (await this.respostaDoGestor(cfg, de, m)) continue;

          // Grava ANTES dos portoes do robo, de proposito: o painel precisa mostrar
          // o que o cliente disse mesmo com o robo desligado ou com a conversa
          // pausada — alias, principalmente nesses casos, que e quando o humano
          // esta atendendo.
          const nova = await this.gravar({
            tenantId: cfg.tenantId,
            telefone: de,
            direcao: 'entrada',
            tipo: String(m?.type ?? 'text'),
            texto: textoNaConversa(m?.type, this.textoDe(m)),
            midiaId: this.midiaDe(m),
            wamid: String(m?.id ?? '') || null,
            nomeContato: nome,
          });
          // A Meta REENVIA o webhook quando não recebe 200 a tempo: a mesma mensagem (mesmo wamid)
          // já foi tratada — nem o robô nem a confirmação de SAIR saem de novo (ERR-319).
          if (nova === false) {
            this.logger.log(`mensagem repetida (reenvio da Meta) de=${mascarar(de)} id=${m?.id} — já tratada`);
            continue;
          }
          // A reação (👍, ❤️) fica gravada na conversa e para aqui (ERR-1910, `ehReacao`): nem atendente, nem "digitando", nem
          // resposta do cliente para a fila do caso e a triagem.
          if (ehReacao({ tipo: m?.type })) continue;
          // A mensagem apagada e o aviso de troca de número também param aqui; a corrigida só segue se mudou o que ela diz (ERR-2051).
          if (ehAvisoSemFala(m?.type)) continue;
          if (m?.type === 'edit' && (await this.correcaoSoDeEscrita(cfg.tenantId, m))) continue;

          // Opt-out por palavra-chave: cliente responde SAIR/PARAR → entra na lista de
          // exclusão de marketing (LGPD) + AVISO de confirmação. VOLTAR desfaz. Não
          // encaminha ao robô (continue), pra não misturar com o atendimento. A lista e o
          // histórico comparam TODAS as formas do número: o `wa_id` chega com o 55 e, em muitos
          // celulares, SEM o nono dígito — o cadastro tem com (ERR-134).
          // "cancelar" NÃO está aqui: no delivery é o cliente querendo cancelar o PEDIDO — vai ao
          // robô, que chama o atendente (ERR-317). Todos os textos mandam responder SAIR.
          const txt = this.textoDe(m).trim().toLowerCase();
          if (PEDE_SAIDA.test(txt)) {
            try {
              await registrarSaida(this.db, { tenantId: cfg.tenantId, telefone: de, origem: 'whatsapp', motivo: 'palavra_chave' });
              await this.enviarTexto(cfg.tenantId, de, TEXTO_SAIU);
            } catch (e: any) {
              this.logger.warn(`opt-out (SAIR) de ${mascarar(de)} não gravado: ${e?.message ?? e}`);
            }
            continue;
          }
          if (PEDE_VOLTA.test(txt)) {
            try {
              await registrarVolta(this.db, { tenantId: cfg.tenantId, telefone: de, origem: 'whatsapp' });
              await this.enviarTexto(cfg.tenantId, de, TEXTO_VOLTOU);
            } catch (e: any) {
              this.logger.warn(`volta (VOLTAR) de ${mascarar(de)} não gravada: ${e?.message ?? e}`);
            }
            continue;
          }
          // PRIVACIDADE (perfil do cliente, F1c): o link das escolhas no cardápio, como o SAIR — só com o módulo ligado; senão
          // (ou se a leitura falhar) a mensagem segue o caminho de sempre. Não consulta nada se não for a palavra.
          const privacidade = await respostaDePrivacidade(this.db, { tenantId: cfg.tenantId, cardapioToken: cfg.token, texto: txt });
          if (privacidade) {
            try {
              await this.enviarTexto(cfg.tenantId, de, privacidade);
            } catch (e: any) {
              this.logger.warn(`resposta do PRIVACIDADE a ${mascarar(de)} não enviada: ${e?.message ?? e}`);
            }
            continue;
          }
          // O CÓDIGO DE ENTRADA em "Minha conta" (o botão da tela do cardápio abre esta conversa com o pedido escrito): como as
          // palavras acima, vale com o robô desligado ou calado, não vai ao atendente e não mexe no caso que o cliente tenha aberto.
          // Não deu para gerar ou mandar: a mensagem segue o caminho de sempre, e alguém responde.
          if (cfg.ativo && m?.type === 'text' && pedeOCodigoDeEntrada(txt) && (await this.responderComOCodigo(cfg, de))) continue;
          // "Concordo" / "Não quero" da PERGUNTA DO PERFIL (mig 665): como o PRIVACIDADE, vale com o robô desligado ou calado e não mexe
          // no caso que o cliente tenha aberto. Não é a resposta, ou a conferência falhou: segue o caminho de sempre.
          if (await this.respostaDoPerfil(cfg, de, this.textoDe(m), String(m?.interactive?.button_reply?.id ?? '') || null)) continue;
          // O FORNECEDOR que ainda deve resposta ao pedido da loja: a mensagem fica no pedido, só como dado, e o atendente se cala
          // (common/resposta-do-fornecedor.ts). Com a chave das compras desligada, não consulta nada. Nunca rejeita.
          if (await portaoDoFornecedor(this.db, { tenantId: cfg.tenantId, telefone: de, texto: this.textoDe(m), tipo: m?.type, id: m?.id, respondeA: m?.context?.id })) continue;

          // O cliente respondeu: o caso que esperava por ele volta para a fila da central (atendimento/abrir-chamado.ts).
          // Nunca rejeita — se falhar, a mensagem segue o caminho de sempre.
          await clienteRespondeu(this.db, (ev, p) => this.events?.emit(ev, p), cfg.tenantId, de);

          // TRIAGEM (TR-12, mig 534): com o caso dele aberto, o cliente que manda mensagens seguidas sem resposta sobe para
          // Muito urgente. Lê a conversa só se há caso aberto. Nunca rejeita.
          await conferirMensagensSeguidas(this.db, (ev, p) => this.events?.emit(ev, p), cfg.tenantId, de, () =>
            conversaRecenteOficial(this.db, cfg.tenantId, de),
          );

          // O cliente perguntou pelo pedido ou reclamou de demora com o pedido a caminho: o entregador fica sabendo no
          // app (mig 391). Não tira a mensagem do robô. Nunca rejeita.
          await avisarPelaMensagemDoCliente(this.db, { tenantId: cfg.tenantId, telefone: de, texto: this.textoDe(m) });

          // A resposta ao "entregador sem contato" (Onda 0, 01/11/2026): vai à equipe e ao entregador, não ao robô — com o
          // robô ligado ou desligado (quem pediu a resposta foi o aviso) e antes da pausa (o chamado aberto já pausa).
          if (await this.respostaAoSemContato(cfg, de, nome, this.textoDe(m))) continue;

          // O aviso da PORTARIA (mig 527, `common/aviso-da-portaria.ts`): o botão "Aguardo na portaria" / "Deixe na portaria"
          // vai ao app do entregador e o Regem responde — não vai ao robô; o que o cliente escrever logo depois do aviso também
          // vai ao entregador, e segue ao robô.
          if (await this.respostaAPortaria(cfg, de, m)) continue;

          // O "Posso" / "Não posso" do turno oferecido (contratação, frente 3, `convocacao/resposta-pelo-whatsapp.ts`): o toque
          // do intermitente grava a resposta e o Regem responde — não vai ao robô, ligado ou não, e vale antes da pausa.
          if (await this.respostaATrabalhador(cfg, de, m)) continue;

          // "Cheguei" na retirada (Onda 3, mig 354): o botão do aviso de pronto ou o cliente escrevendo — avisa a loja e
          // responde, com o robô ligado ou não. Antes do B1 (cuja resposta "chegou" é de entrega, não de retirada).
          if (await this.chegueiPeloWhatsapp(cfg, de, this.textoDe(m))) continue;

          // "Estou a caminho" / "Não vou buscar" (mig 629), depois do "Cheguei" (quem chegou não está a caminho).
          if (await this.respostaARetirada(cfg, de, this.textoDe(m), String(m?.interactive?.button_reply?.id ?? '') || null)) continue;

          // A resposta do formulário da nota (fase A2, mig 456): grava a nota e responde — antes do robô, ligado ou não.
          if (await this.respostaDoFormulario(cfg, de, nome, m)) continue;

          // A resposta ao "Chegou tudo certo?" (B1): agradece ou abre o caso — com o robô ligado ou desligado.
          const opcaoDaResposta = String(m?.interactive?.button_reply?.id ?? m?.interactive?.list_reply?.id ?? '') || null;
          if (await this.respostaAConferencia(cfg, de, nome, this.textoDe(m), opcaoDaResposta)) continue;

          // PORTÃO 3 — humano assumiu esta conversa (pausa, chamado aberto — robo-pausa.ts — ou a
          // pausa antiga do vetor): o robô não responde.
          const pausada = ativo && (pausados.has(de) || (await this.conversaPausada(cfg.tenantId, de)));
          if (!ativo || pausada) {
            // A pré-entrevista da vaga com o robô desligado: só o "Pedir explicação" do retorno da decisão (o resto é da
            // equipe), e só com a conversa sem a equipe nela.
            const entrada = { texto: this.textoDe(m), opcaoId: opcaoDaResposta, canal: 'cloud' as const };
            if (
              !ativo &&
              podeSerPedidoDeExplicacao(entrada) &&
              !(pausados.has(de) || (await this.conversaPausada(cfg.tenantId, de))) &&
              (await this.respostaAPreEntrevista(cfg, de, m, opcaoDaResposta, true))
            )
              continue;
            this.logger.log(
              `sem encaminhar (${!ativo ? 'robô inativo' : 'conversa pausada'}) de=${mascarar(de)}`,
            );
            continue;
          }

          // A PRÉ-ENTREVISTA DA VAGA (frente 1 da contratação, mig 580): com a pré-entrevista ativa deste telefone, a mensagem
          // é a resposta da pergunta da vez — o Regem grava e manda a próxima, e o atendente não vê (nem conta no "fora do
          // assunto"). Depois da pausa (com a equipe na conversa, o portão não responde). Falhou: segue ao atendente.
          if (await this.respostaAPreEntrevista(cfg, de, m, opcaoDaResposta)) continue;

          // PORTÃO 4 — do outro lado parece um robô (robo-do-outro-lado.ts, Bloco 4): a mensagem dele fica sem resposta, e nenhum
          // caso é aberto (dono, 26/12/2026). A de uma pessoa do mesmo número segue.
          const lida: { conversa?: MensagemDaConversa[] } = {};
          if (await this.roboDoOutroLado(cfg, de, m, lida)) continue;
          // Q7 — o cliente IMPACIENTE (a régua da TR-12, pelos ajustes da loja): o atendente responde curto (e em áudio, com o
          // ajuste ligado). Pela conversa que o portão acabou de ler. Nunca rejeita.
          const impaciente = lida.conversa ? await impacienteNaEntrada(this.db, cfg.tenantId, cfg.unidadeId ?? null, lida.conversa) : null;

          const msg: MsgNormalizada = {
            provedor: 'cloud',
            tenantId: cfg.tenantId,
            cardapioToken: cfg.token ?? null,
            phoneNumberId,
            loja: { nome: cfg.nomePublico ?? null, aberto: !!cfg.aberto },
            de,
            nome,
            // A corrigida vai como fala, com o aviso do que ela é: junta com as seguidas e não vira "não consegui ler" (ERR-2051).
            tipo: m?.type === 'edit' ? 'text' : String(m?.type ?? 'text'),
            texto: m?.type === 'edit' ? correcaoParaOAtendente(this.textoDe(m)) : this.textoDe(m),
            mensagemId: String(m?.id ?? ''),
            timestamp: Number(m?.timestamp ?? 0),
            midiaId: this.midiaDe(m),
            arquivoNome: m?.document?.filename ? String(m.document.filename) : null,
            opcaoId: String(m?.interactive?.button_reply?.id ?? m?.interactive?.list_reply?.id ?? '') || null,
            roboSaudacao: cfg.roboSaudacao ?? null,
            roboAusencia: cfg.roboAusencia ?? null,
            roboPrompt: cfg.roboPrompt ?? null,
            roboMensagens: Array.isArray(cfg.roboMensagens) ? (cfg.roboMensagens as any[]) : [],
            conversa: assinarConversa(cfg.tenantId, de),
            ...(impaciente ? { impaciente } : {}),
          };
          await this.encaminhar(msg);
        }
      }
    }
  }

  // Entrega a mensagem normalizada ao workflow do n8n. Sem a env configurada, o
  // recebimento fica inerte (só log) — é o estado até o workflow existir.
  // Junta as mensagens seguidas da conversa e entrega assinada, com limite de tempo — mesma entrega da Evolution
  // (juntar-mensagens.ts, entregar-ao-robo.ts).
  private async encaminhar(msg: MsgNormalizada): Promise<void> {
    if (estaCalada(msg.tenantId, msg.de)) {
      // O papo fora do assunto (12/12/2026): depois da despedida, o atendente decide se responde — sem "digitando" (o cliente
      // veria o indicador e nenhuma mensagem); a mensagem fica só como lida. Se ele for responder, o indicador volta na hora.
      this.mostrarDigitando(String(msg.phoneNumberId ?? ''), String(msg.mensagemId ?? ''), { soLida: true });
    } else {
      const mostrar = () => this.mostrarDigitando(String(msg.phoneNumberId ?? ''), String(msg.mensagemId ?? ''));
      mostrar();
      // A Meta tira o "digitando" em 25 s e a resposta leva mais (34 s na mediana): renova até o `responder` parar (26/11).
      renovarDigitando(msg.tenantId, msg.de, mostrar);
    }
    await entregarJuntando(msg);
  }

  /**
   * "Digitando…" no celular do cliente enquanto o robô pensa, e a mensagem dele fica como LIDA — o mesmo pedido faz as
   * duas coisas (doc da Meta, "Typing indicators": `status: read` + `typing_indicator`). Some quando a resposta sai ou em
   * 25 s. Só para mensagem que VAI ao robô (a Meta pede: só mostre se vai responder). Dispara e segue: nunca lança e
   * não segura a entrada — sem ele, o robô responde igual. Também entre os balões da resposta (`robo-resposta.service.ts`).
   * `soLida`: só marca como lida, sem o indicador (a conversa calada do papo fora do assunto — doc da Meta, "Mark messages
   * as read": o mesmo pedido sem o `typing_indicator`).
   */
  mostrarDigitando(phoneNumberId: string, wamid: string, o: { soLida?: boolean } = {}): void {
    if (!/^[0-9]{5,32}$/.test(phoneNumberId) || !wamid || !(process.env.WA_CLOUD_TOKEN ?? '').trim()) return;
    void pedirAMeta(`${GRAPH}/${phoneNumberId}/messages`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${this.token()}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        messaging_product: 'whatsapp',
        status: 'read',
        message_id: wamid,
        ...(o.soLida ? {} : { typing_indicator: { type: 'text' } }),
      }),
      signal: AbortSignal.timeout(5000),
    })
      .then((r) => {
        if (!r.ok) this.logger.debug(`"digitando" recusado pela Meta (${r.status}) phone=${phoneNumberId}`);
      })
      .catch(() => undefined);
  }

  // Envia texto livre pela Cloud API. Só funciona dentro da janela de 24h; fora dela
  // a Meta exige template (será a Fase de avisos de pedido).
  // `opts.phoneId`: por outro número da loja (o de marketing, que responde só ao SAIR e ao VOLTAR).
  async enviarTexto(tenantId: string, numero: string, texto: string, opts: { phoneId?: string | null } = {}) {
    const t = String(texto ?? '').trim();
    if (!t) throw new BadRequestException('Mensagem vazia.');
    const para = soDigitos(numero);
    if (!para) throw new BadRequestException('Número inválido.');

    const [cfg] = await this.db
      .select()
      .from(cardapioConfig)
      .where(and(eq(cardapioConfig.tenantId, tenantId)));
    if (!cfg) throw new NotFoundException('Cardápio não configurado.');
    const phoneId = opts.phoneId || cfg.waCloudPhoneId;
    if (!phoneId)
      throw new BadRequestException('Esta loja não tem número da API oficial vinculado.');

    const res = await pedirAMeta(`${GRAPH}/${phoneId}/messages`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${this.token()}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        messaging_product: 'whatsapp',
        to: para,
        type: 'text',
        text: { body: t },
      }),
    }).catch(() => null);

    if (!res || !res.ok) {
      const corpo = res ? await res.text().catch(() => '') : '';
      // A mensagem de erro da Meta é o que diagnostica (janela fechada, sem cartão,
      // token sem escopo) — sem ela o suporte fica no escuro.
      throw new BadRequestException(
        `Falha ao enviar pela Cloud API (${res?.status ?? 'sem resposta'}): ${corpo.slice(0, 200)}`,
      );
    }
    const json: any = await res.json().catch(() => ({}));
    const wamid = json?.messages?.[0]?.id ?? null;
    await this.gravar({
      tenantId,
      telefone: para,
      direcao: 'saida',
      tipo: 'text',
      texto: t,
      wamid,
      status: json?.messages?.[0]?.message_status ?? 'accepted',
    });
    return { ok: true, id: wamid };
  }

  /**
   * REAÇÃO a uma mensagem do cliente (17/11/2026 — a linha `REACAO:` do robô, `formato-da-resposta.ts`), com o corpo da
   * doc da Meta (`corpoDaReacao`). Só mensagem RECEBIDA do cliente, de até 30 dias (a Meta recusa as outras com o erro
   * 131009, pelo webhook). Não entra na caixa de conversas (não é mensagem) e a Meta só manda o status `sent`. Lança na
   * recusa, como o envio de texto.
   */
  async enviarReacao(tenantId: string, numero: string, wamid: string, emoji: string) {
    const para = soDigitos(numero);
    if (!para) throw new BadRequestException('Número inválido.');
    const id = String(wamid ?? '').trim();
    const e = String(emoji ?? '').trim();
    if (!id || !e) throw new BadRequestException('Reação sem a mensagem ou sem o emoji.');
    const cfg = await this.cfgDoEnvio(tenantId);
    const res = await pedirAMeta(`${GRAPH}/${cfg.waCloudPhoneId}/messages`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${this.token()}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(corpoDaReacao(para, id, e)),
      signal: AbortSignal.timeout(PRAZO_DA_META_MS),
    }).catch(() => null);
    if (!res || !res.ok) {
      const corpo = res ? await res.text().catch(() => '') : '';
      throw new BadRequestException(`Falha ao reagir pela Cloud API (${res?.status ?? 'sem resposta'}): ${corpo.slice(0, 200)}`);
    }
    const json: any = await res.json().catch(() => ({}));
    return { ok: true, id: json?.messages?.[0]?.id ?? null };
  }

  // A config da loja com o número da API oficial — sem ele não há o que enviar.
  private async cfgDoEnvio(tenantId: string) {
    const [cfg] = await this.db.select().from(cardapioConfig).where(eq(cardapioConfig.tenantId, tenantId));
    if (!cfg) throw new NotFoundException('Cardápio não configurado.');
    if (!cfg.waCloudPhoneId) throw new BadRequestException('Esta loja não tem número da API oficial vinculado.');
    return cfg;
  }

  /**
   * Mensagem INTERNA da loja — o aviso ao gestor (mig 375): pelo número principal, SEM entrar na caixa de conversas (o
   * gestor não é cliente). Texto (dentro da janela de 24 h) ou o modelo aprovado com as variáveis do corpo (fora dela).
   * `botoes` (contratação, frente 3): o payload de cada resposta rápida e o final da URL do botão de link (`componentesDoModelo`).
   */
  async enviarInterno(
    tenantId: string,
    numero: string,
    conteudo: { texto: string } | { modelo: string; variaveis: string[]; botoes?: { payloads: string[]; urlSufixo?: string } },
  ) {
    const para = soDigitos(numero);
    if (!para) throw new BadRequestException('Número inválido.');
    const cfg = await this.cfgDoEnvio(tenantId);
    const componentes = 'texto' in conteudo ? [] : componentesDoModelo(conteudo.variaveis, conteudo.botoes);
    const corpo =
      'texto' in conteudo
        ? { to: para, type: 'text', text: { body: cortar(String(conteudo.texto ?? '').trim(), 4096) } }
        : {
            to: para,
            type: 'template',
            template: {
              name: conteudo.modelo,
              language: { code: 'pt_BR' },
              ...(componentes.length ? { components: componentes } : {}),
            },
          };
    const r = await this.postarMensagem(cfg.waCloudPhoneId!, corpo);
    return { ok: true, id: r.wamid };
  }

  /**
   * O código de entrada em "Minha conta", na conversa aberta com o cliente. A caixa de conversas fica sabendo que ele foi, sem o
   * número: a equipe e o atendente leem `whatsapp_mensagem`, e o código abre a conta do cliente. Lança na recusa da Meta.
   */
  async enviarCodigoDeEntrada(tenantId: string, numero: string, codigo: string, loja: string | null) {
    const r = await this.enviarInterno(tenantId, numero, { texto: textoDoCodigoDeEntrada(codigo, loja) });
    await this.gravar({
      tenantId,
      telefone: soDigitos(numero),
      direcao: 'saida',
      tipo: 'text',
      texto: CODIGO_NA_CONVERSA,
      wamid: r.id,
      status: 'accepted',
    });
    return r;
  }

  /** O teto de códigos pedidos pela conversa, por loja e telefone. */
  private readonly codigosPelaConversa = new JanelaPorChave(CODIGOS_POR_TELEFONE, CODIGOS_JANELA_MS);

  /**
   * O cliente pediu o código de entrada pela conversa: vai um novo para o número de onde ele escreveu, que é a prova de que o
   * telefone é dele. `false` = não saiu (a mensagem segue o caminho de sempre). Nunca rejeita (V3).
   */
  private async responderComOCodigo(cfg: { tenantId: string; nomePublico: string | null }, de: string): Promise<boolean> {
    let id: string | null = null;
    try {
      const g = await gravarCodigoDeEntrada(this.db, {
        tenantId: cfg.tenantId,
        telefone: de,
        cabeMaisUm: (k) => this.codigosPelaConversa.contar(k),
        peloDono: true,
      });
      if ('teto' in g) {
        await this.enviarTexto(cfg.tenantId, de, MUITOS_CODIGOS);
        return true;
      }
      if ('recente' in g) return true; // não acontece com `peloDono`
      id = g.id;
      await this.enviarCodigoDeEntrada(cfg.tenantId, de, g.codigo, cfg.nomePublico);
      return true;
    } catch (e: any) {
      this.logger.warn(`o código de entrada pedido por ${mascarar(de)} não saiu (a mensagem segue ao atendente): ${e?.message ?? e}`);
      if (id) await apagarCodigoDeEntrada(this.db, id).catch(() => undefined);
      return false;
    }
  }

  // POST de uma mensagem na Graph; o erro da Meta vai no texto (é o que diagnostica: janela fechada, formato).
  /**
   * IMAGEM por endereço público (D3 — o print de ajuda do robô): o corpo da doc da Meta ("Image messages": `type: image`,
   * `image: { link, caption }`; legenda até 1024). Entra na caixa de conversas como "[imagem]". Lança na recusa.
   */
  async enviarImagem(tenantId: string, numero: string, link: string, legenda = '') {
    const para = soDigitos(numero);
    if (!para) throw new BadRequestException('Número inválido.');
    if (!/^https:\/\//i.test(String(link ?? ''))) throw new BadRequestException('Imagem inválida.');
    const cfg = await this.cfgDoEnvio(tenantId);
    const caption = cortar(String(legenda ?? '').trim(), 1024);
    const r = await this.postarMensagem(cfg.waCloudPhoneId!, { to: para, type: 'image', image: { link, ...(caption ? { caption } : {}) } });
    await this.gravar({ tenantId, telefone: para, direcao: 'saida', tipo: 'image', texto: `[imagem]${caption ? ` ${caption}` : ''}`, wamid: r.wamid, status: r.status });
    return { ok: true, id: r.wamid };
  }

  /**
   * LOCALIZAÇÃO (D5 — a loja no mapa, quando o cliente pergunta onde fica): o corpo da doc da Meta ("Location messages":
   * `type: location`, `location: { latitude, longitude, name, address }`; nome e endereço opcionais). Lança na recusa.
   */
  async enviarLocalizacao(tenantId: string, numero: string, l: { latitude: number; longitude: number; nome?: string; endereco?: string }) {
    const para = soDigitos(numero);
    if (!para) throw new BadRequestException('Número inválido.');
    if (!Number.isFinite(l?.latitude) || !Number.isFinite(l?.longitude)) throw new BadRequestException('Localização inválida.');
    const cfg = await this.cfgDoEnvio(tenantId);
    const location = {
      latitude: l.latitude,
      longitude: l.longitude,
      ...(l.nome ? { name: cortar(l.nome, 100) } : {}),
      ...(l.endereco ? { address: cortar(l.endereco, 300) } : {}),
    };
    const r = await this.postarMensagem(cfg.waCloudPhoneId!, { to: para, type: 'location', location });
    await this.gravar({ tenantId, telefone: para, direcao: 'saida', tipo: 'location', texto: `[localização] ${l.nome ?? ''}${l.endereco ? ` · ${l.endereco}` : ''}`.trim(), wamid: r.wamid, status: r.status });
    return { ok: true, id: r.wamid };
  }

  /**
   * O PEDIDO DE LOCALIZAÇÃO (mensagem interativa `location_request_message`, doc da Meta "Location request messages" — 22/12/2026,
   * ERR-1873): o texto e o botão "Enviar localização"; o cliente toca e o WhatsApp abre a tela de mandar a localização ATUAL,
   * que volta como uma mensagem `location` comum (a "em tempo real" chegava como não suportada). Só na API oficial, dentro
   * da janela de 24 h. Entra na caixa de conversas. Lança na recusa, como o envio de texto.
   */
  async enviarPedidoDeLocalizacao(tenantId: string, numero: string, corpo: string) {
    const para = soDigitos(numero);
    if (!para) throw new BadRequestException('Número inválido.');
    const texto = cortar(String(corpo ?? '').trim() || 'Toque no botão para mandar a sua localização atual 📍', 1024);
    const cfg = await this.cfgDoEnvio(tenantId);
    const r = await this.postarMensagem(cfg.waCloudPhoneId!, {
      to: para,
      type: 'interactive',
      interactive: { type: 'location_request_message', body: { text: texto }, action: { name: 'send_location' } },
    });
    await this.gravar({ tenantId, telefone: para, direcao: 'saida', tipo: 'interactive', texto: `${texto}\n[Enviar localização]`, wamid: r.wamid, status: r.status });
    return { ok: true, id: r.wamid };
  }

  /**
   * O FORMULÁRIO (WhatsApp Flow, mensagem interativa `flow` — doc da Meta "Send a Flow message"): o texto, o botão (até 30,
   * sem emoji) e o formulário publicado, com o `flow_token` (quem é o pedido) e os dados da primeira tela. Só na API
   * oficial, dentro da janela de 24 h. Entra na caixa de conversas. Lança na recusa, como o envio de texto.
   */
  async enviarFormulario(
    tenantId: string,
    numero: string,
    f: { corpo: string; flowId: string; token: string; botao: string; tela: string; dados: Record<string, unknown> },
  ) {
    const para = soDigitos(numero);
    if (!para) throw new BadRequestException('Número inválido.');
    const cfg = await this.cfgDoEnvio(tenantId);
    const texto = cortar(String(f.corpo ?? '').trim(), 1024);
    // A doc da Meta se contradiz sobre `flow_action_payload.data` (19/11/2026): uma tabela diz "objeto"; a outra e o
    // exemplo principal, "objeto JSON em texto". Vai como no exemplo; a Meta recusando ESSE campo, vai uma vez como objeto.
    const corpo = (data: unknown) => ({
      recipient_type: 'individual',
      to: para,
      type: 'interactive',
      interactive: {
        type: 'flow',
        body: { text: texto },
        action: {
          name: 'flow',
          parameters: {
            flow_message_version: '3',
            flow_token: f.token,
            flow_id: f.flowId,
            flow_cta: cortar(f.botao, 30),
            flow_action: 'navigate',
            flow_action_payload: { screen: f.tela, data },
          },
        },
      },
    });
    let r: { wamid: string | null; status: string };
    try {
      r = await this.postarMensagem(cfg.waCloudPhoneId!, corpo(JSON.stringify(f.dados)));
    } catch (e: any) {
      if (!/flow_action_payload|\bdata\b/i.test(String(e?.message ?? ''))) throw e;
      r = await this.postarMensagem(cfg.waCloudPhoneId!, corpo(f.dados));
    }
    await this.gravar({ tenantId, telefone: para, direcao: 'saida', tipo: 'interactive', texto: `${texto}\n[${f.botao}]`, wamid: r.wamid, status: r.status });
    return { ok: true, id: r.wamid };
  }

  /** Os formulários (Flows) da conta: id, nome e situação na Meta (para a rotina reconhecer o que ela mesma criou). */
  async formulariosDaConta(waba: string): Promise<{ id: string; nome: string; status: string }[]> {
    const res = await pedirAMeta(`${GRAPH}/${waba}/flows?fields=id,name,status&limit=100`, {
      headers: { Authorization: `Bearer ${this.token()}` },
      signal: AbortSignal.timeout(20_000),
    }).catch(() => null);
    const json: any = res ? await res.json().catch(() => ({})) : {};
    if (!res || !res.ok) throw new BadRequestException(this.motivoDaMeta('listar os formulários', res, json));
    return (Array.isArray(json?.data) ? json.data : []).map((f: any) => ({ id: String(f?.id ?? ''), nome: String(f?.name ?? ''), status: String(f?.status ?? '') }));
  }

  /**
   * Cria o formulário como RASCUNHO com o Flow JSON (doc da Meta, Flows API: `POST /{WABA}/flows`) e devolve o id e os
   * erros de validação (vazio = pode publicar). Publicar é outro passo: publicado não se edita.
   */
  async criarFormulario(waba: string, nome: string, flowJson: Record<string, unknown>): Promise<{ id: string; erros: string[] }> {
    const res = await pedirAMeta(`${GRAPH}/${waba}/flows`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${this.token()}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: nome, categories: ['SURVEY'], flow_json: JSON.stringify(flowJson) }),
      signal: AbortSignal.timeout(20_000),
    }).catch(() => null);
    const json: any = res ? await res.json().catch(() => ({})) : {};
    if (!res || !res.ok || !json?.id) throw new BadRequestException(this.motivoDaMeta('criar o formulário', res, json));
    const erros = (Array.isArray(json?.validation_errors) ? json.validation_errors : []).map((e: any) =>
      [e?.error, e?.message, e?.line_start != null ? `linha ${e.line_start}` : null].filter(Boolean).join(' — '),
    );
    return { id: String(json.id), erros };
  }

  /** Os erros de validação de um formulário (`GET /{FLOW_ID}`), para conferir um rascunho antes de publicar. */
  async errosDoFormulario(flowId: string): Promise<string[]> {
    const res = await pedirAMeta(`${GRAPH}/${flowId}?fields=status,validation_errors`, {
      headers: { Authorization: `Bearer ${this.token()}` },
      signal: AbortSignal.timeout(20_000),
    }).catch(() => null);
    const json: any = res ? await res.json().catch(() => ({})) : {};
    if (!res || !res.ok) throw new BadRequestException(this.motivoDaMeta('ler o formulário', res, json));
    return (Array.isArray(json?.validation_errors) ? json.validation_errors : []).map((e: any) =>
      [e?.error, e?.message].filter(Boolean).join(' — '),
    );
  }

  /** Publica o formulário (`POST /{FLOW_ID}/publish`). Lança na recusa, com o motivo da Meta. */
  async publicarFormulario(flowId: string): Promise<void> {
    const res = await pedirAMeta(`${GRAPH}/${flowId}/publish`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${this.token()}` },
      signal: AbortSignal.timeout(20_000),
    }).catch(() => null);
    const json: any = res ? await res.json().catch(() => ({})) : {};
    if (!res || !res.ok || json?.success === false) throw new BadRequestException(this.motivoDaMeta('publicar o formulário', res, json));
  }

  /** "A Meta respondeu 400 ao publicar o formulário: <mensagem> (código 139001/4016012)" — o motivo para o registro. */
  private motivoDaMeta(oQue: string, res: Response | null, json: any): string {
    if (!res) return `A Meta não respondeu ao ${oQue}.`;
    const e = json?.error ?? {};
    const msg = String(e?.error_user_msg || e?.message || 'sem mensagem').slice(0, 220);
    const codigo = e?.code != null ? ` (código ${e.code}${e?.error_subcode != null ? `/${e.error_subcode}` : ''})` : '';
    return `A Meta respondeu ${res.status} ao ${oQue}: ${msg}${codigo}`;
  }

  private async postarMensagem(phoneId: string, corpo: Record<string, unknown>): Promise<{ wamid: string | null; status: string }> {
    const res = await pedirAMeta(`${GRAPH}/${phoneId}/messages`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${this.token()}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ messaging_product: 'whatsapp', ...corpo }),
      signal: AbortSignal.timeout(PRAZO_DA_META_MS),
    }).catch(() => null);
    if (!res || !res.ok) {
      const texto = res ? await res.text().catch(() => '') : '';
      throw new BadRequestException(`Falha ao enviar pela Cloud API (${res?.status ?? 'sem resposta'}): ${texto.slice(0, 200)}`);
    }
    const json: any = await res.json().catch(() => ({}));
    return { wamid: json?.messages?.[0]?.id ?? null, status: json?.messages?.[0]?.message_status ?? 'accepted' };
  }

  /**
   * OPÇÕES COM TOQUE (mensagem interativa, dentro da janela de 24 h — sem modelo aprovado): até 3 viram BOTÕES; de 4 a
   * 10, uma LISTA. Os limites da Meta (título do botão 20, linha da lista 24, descrição 72, corpo 1024) cortam com "…".
   * A escolha volta no webhook como texto (o título) e com o id (`opcaoId` na mensagem ao robô).
   */
  async enviarOpcoes(
    tenantId: string,
    numero: string,
    corpo: string,
    opcoes: { id?: string; titulo: string; descricao?: string }[],
    botaoLista = 'Ver opções',
    // Mensagem INTERNA (a decisão ao gestor — Gerente no WhatsApp, parte 5b): não entra na caixa de conversas.
    interno = false,
  ) {
    const para = soDigitos(numero);
    if (!para) throw new BadRequestException('Número inválido.');
    const ops = opcoesValidas(opcoes);
    if (!ops.length || ops.length > 10) throw new BadRequestException('Mande de 1 a 10 opções.');
    const cfg = await this.cfgDoEnvio(tenantId);
    const texto = cortar(String(corpo ?? '').trim() || 'Escolha uma opção:', 1024);
    const interactive = cabeEmBotoes(ops)
      ? {
          type: 'button',
          body: { text: texto },
          action: { buttons: ops.map((o) => ({ type: 'reply', reply: { id: o.id, title: cortar(o.titulo, 20) } })) },
        }
      : {
          type: 'list',
          body: { text: texto },
          action: {
            button: cortar(botaoLista || 'Ver opções', 20),
            sections: [
              {
                title: cortar('Opções', 24),
                rows: ops.map((o) => {
                  // Título maior que a linha: o nome inteiro vai na descrição (e no id, para a resposta).
                  const descricao = o.descricao ?? (o.titulo.length > 24 ? o.titulo : undefined);
                  return { id: o.id, title: cortarNaPalavra(o.titulo, 24), ...(descricao ? { description: cortar(descricao, 72) } : {}) };
                }),
              },
            ],
          },
        };
    const r = await this.postarMensagem(cfg.waCloudPhoneId!, { to: para, type: 'interactive', interactive });
    if (interno) return { ok: true, id: r.wamid };
    await this.gravar({
      tenantId,
      telefone: para,
      direcao: 'saida',
      tipo: 'interactive',
      texto: `${texto}\n${ops.map((o, i) => `${i + 1}) ${o.titulo}`).join('\n')}`,
      wamid: r.wamid,
      status: r.status,
    });
    return { ok: true, id: r.wamid };
  }

  /**
   * BOTÃO DE LINK (mensagem interativa `cta_url`, pedido do dono de 30/10/2026: o link do cardápio num botão, como os
   * apps grandes). O texto vai no corpo (até 1024) e o botão (até 20 caracteres) abre o endereço. Formato e limites pela
   * documentação da Meta ("Interactive CTA URL button messages"). Só na API oficial — a conexão por QR não tem botão.
   */
  async enviarLink(tenantId: string, numero: string, corpo: string, url: string, rotulo = 'Ver cardápio', imagem?: string | null) {
    const para = soDigitos(numero);
    if (!para) throw new BadRequestException('Número inválido.');
    if (!/^https:\/\//i.test(String(url ?? ''))) throw new BadRequestException('Link inválido.');
    const cfg = await this.cfgDoEnvio(tenantId);
    const texto = cortar(String(corpo ?? '').trim() || 'Veja o nosso cardápio:', 1024);
    const botao = cortar(rotulo || 'Ver cardápio', 20);
    // A FOTO do produto em cima (F5, pedido do dono: "sempre que falar de 1 produto"). Cabeçalho de imagem é aceito na
    // mensagem de botão de link ("Interactive CTA URL button messages": header text, image, video ou document).
    const montar = (comFoto: boolean) => ({
      type: 'cta_url',
      ...(comFoto && imagem ? { header: { type: 'image', image: { link: imagem } } } : {}),
      body: { text: texto },
      action: { name: 'cta_url', parameters: { display_text: botao, url } },
    });
    let comFoto = !!imagem;
    let r: { wamid: string | null; status: string };
    try {
      r = await this.postarMensagem(cfg.waCloudPhoneId!, { to: para, type: 'interactive', interactive: montar(comFoto) });
    } catch (e: any) {
      if (!comFoto) throw e;
      // A Meta recusou a foto na hora: a mensagem vai sem ela (o cliente não fica sem a resposta).
      this.logger.warn(`foto do produto recusada pela Meta (vai sem a foto): ${String(e?.message ?? e).slice(0, 160)}`);
      comFoto = false;
      r = await this.postarMensagem(cfg.waCloudPhoneId!, { to: para, type: 'interactive', interactive: montar(false) });
    }
    await this.gravar({
      tenantId,
      telefone: para,
      direcao: 'saida',
      tipo: 'interactive',
      texto: `${comFoto ? '[foto] ' : ''}${texto}\n[${botao}] ${url}`,
      wamid: r.wamid,
      status: r.status,
    });
    return { ok: true, id: r.wamid, comFoto };
  }

  /**
   * NOTA DE VOZ: sobe o áudio à Meta (`/media`) e manda com `voice: true` (a bolinha com a onda, não um arquivo). A Meta
   * exige OGG com codec Opus, mono; o ícone de tocar só aparece até 512 KB — mais que isso, recusa aqui.
   */
  async enviarVoz(tenantId: string, numero: string, base64: string, mime = 'audio/ogg') {
    const para = soDigitos(numero);
    if (!para) throw new BadRequestException('Número inválido.');
    const bytes = Buffer.from(String(base64 ?? '').replace(/^data:[^;]+;base64,/, ''), 'base64');
    if (!bytes.length) throw new BadRequestException('Áudio vazio.');
    if (bytes.length > 512 * 1024) throw new BadRequestException('Áudio maior que 512 KB — encurte a resposta falada.');
    const tipo = /^audio\/ogg/i.test(mime) ? 'audio/ogg' : String(mime || 'audio/ogg');
    const cfg = await this.cfgDoEnvio(tenantId);
    const form = new FormData();
    form.append('messaging_product', 'whatsapp');
    form.append('type', tipo);
    form.append('file', new Blob([bytes], { type: tipo }), 'voz.ogg');
    const up = await pedirAMeta(`${GRAPH}/${cfg.waCloudPhoneId}/media`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${this.token()}` },
      body: form,
      signal: AbortSignal.timeout(PRAZO_DE_ARQUIVO_MS),
    }).catch(() => null);
    if (!up || !up.ok) {
      const texto = up ? await up.text().catch(() => '') : '';
      throw new BadRequestException(`Falha ao subir o áudio na Cloud API (${up?.status ?? 'sem resposta'}): ${texto.slice(0, 200)}`);
    }
    const midia: any = await up.json().catch(() => ({}));
    if (!midia?.id) throw new BadRequestException('A Meta não devolveu o id do áudio.');
    const r = await this.postarMensagem(cfg.waCloudPhoneId!, { to: para, type: 'audio', audio: { id: String(midia.id), voice: true } });
    await this.gravar({ tenantId, telefone: para, direcao: 'saida', tipo: 'audio', texto: null, midiaId: String(midia.id), wamid: r.wamid, status: r.status });
    return { ok: true, id: r.wamid };
  }

  /**
   * DOCUMENTO (PDF) pela API oficial (Bloco 6 — o cardápio em PDF da caixa de conversas, que só saía pela Evolution):
   * sobe o arquivo à Meta (`/media`) e manda pelo id, com o nome do arquivo e a legenda. Mensagem livre: só dentro da
   * janela de 24 h (fora dela a Meta recusa e o motivo volta). A Meta aceita documento de até 100 MB.
   */
  async enviarDocumentoPdf(tenantId: string, numero: string, pdf: Buffer, arquivo: string, legenda = '') {
    const para = soDigitos(numero);
    if (!para) throw new BadRequestException('Número inválido.');
    if (!pdf?.length) throw new BadRequestException('Documento vazio.');
    const cfg = await this.cfgDoEnvio(tenantId);
    const midiaId = await this.subirPdf(cfg.waCloudPhoneId!, pdf, arquivo);
    const r = await this.postarMensagem(cfg.waCloudPhoneId!, {
      to: para,
      type: 'document',
      document: { id: midiaId, filename: arquivo, ...(legenda ? { caption: legenda.slice(0, 1024) } : {}) },
    });
    await this.gravar({
      tenantId,
      telefone: para,
      direcao: 'saida',
      tipo: 'document',
      texto: legenda || arquivo,
      midiaId,
      wamid: r.wamid,
      status: r.status,
    });
    return { ok: true, id: r.wamid };
  }

  /** Sobe um PDF à Meta (`/media`) e devolve o id da mídia; a recusa lança com o motivo. */
  private async subirPdf(phoneId: string, pdf: Buffer, arquivo: string): Promise<string> {
    const form = new FormData();
    form.append('messaging_product', 'whatsapp');
    form.append('type', 'application/pdf');
    form.append('file', new Blob([new Uint8Array(pdf)], { type: 'application/pdf' }), arquivo);
    const up = await pedirAMeta(`${GRAPH}/${phoneId}/media`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${this.token()}` },
      body: form,
      signal: AbortSignal.timeout(PRAZO_DE_ARQUIVO_MS),
    }).catch(() => null);
    if (!up || !up.ok) {
      const texto = up ? await up.text().catch(() => '') : '';
      throw new BadRequestException(`Falha ao subir o documento na Cloud API (${up?.status ?? 'sem resposta'}): ${texto.slice(0, 200)}`);
    }
    const midia: any = await up.json().catch(() => ({}));
    if (!midia?.id) throw new BadRequestException('A Meta não devolveu o id do documento.');
    return String(midia.id);
  }

  /**
   * UM PDF NO CABEÇALHO DE UM MODELO APROVADO (o pedido de compra ao fornecedor, `compras-prontas/envio`): vale também fora da janela de
   * 24 h, onde a Meta não aceita o documento solto. Sobe o arquivo e manda pelo id. Entra na caixa de conversas com o texto do pedido, que
   * é o que a loja lê ali. Lança na recusa, como os outros envios.
   */
  async enviarModeloComPdf(
    tenantId: string,
    numero: string,
    m: { modelo: string; variaveis: string[]; pdf: Buffer; arquivo: string; texto: string },
  ) {
    const para = soDigitos(numero);
    if (!para) throw new BadRequestException('Número inválido.');
    if (!m.pdf?.length) throw new BadRequestException('Documento vazio.');
    const cfg = await this.cfgDoEnvio(tenantId);
    const midiaId = await this.subirPdf(cfg.waCloudPhoneId!, m.pdf, m.arquivo);
    const r = await this.postarMensagem(cfg.waCloudPhoneId!, {
      to: para,
      type: 'template',
      template: {
        name: m.modelo,
        language: { code: 'pt_BR' },
        components: [
          { type: 'header', parameters: [{ type: 'document', document: { id: midiaId, filename: m.arquivo } }] },
          ...componentesDoModelo(m.variaveis),
        ],
      },
    });
    await this.gravar({ tenantId, telefone: para, direcao: 'saida', tipo: 'document', texto: m.texto, midiaId, wamid: r.wamid, status: r.status });
    return { ok: true, id: r.wamid };
  }

  /**
   * UM PDF COM O BOTÃO DE LINK (contratação, frente 3, fase 8: o recibo da conta do dia), dentro da janela de 24 h: a mensagem
   * interativa `cta_url` com o documento no cabeçalho [o documento pelo id nesse cabeçalho: confirmar na doc da Meta]. Se a Meta
   * RECUSAR essa forma, o mesmo PDF vai como documento, com o texto e o endereço na legenda; sem resposta, não repete (pode ter
   * saído — V142). Mensagem interna: nunca entra na caixa de conversas, porque o endereço leva o código da página da pessoa.
   */
  async enviarDocumentoComLink(
    tenantId: string,
    numero: string,
    d: { pdf: Buffer; arquivo: string; texto: string; rotulo: string; url: string },
  ) {
    const para = soDigitos(numero);
    if (!para) throw new BadRequestException('Número inválido.');
    if (!d.pdf?.length) throw new BadRequestException('Documento vazio.');
    const cfg = await this.cfgDoEnvio(tenantId);
    const id = await this.subirPdf(cfg.waCloudPhoneId!, d.pdf, d.arquivo);
    try {
      const r = await this.postarMensagem(cfg.waCloudPhoneId!, {
        to: para,
        type: 'interactive',
        interactive: {
          type: 'cta_url',
          header: { type: 'document', document: { id, filename: d.arquivo } },
          body: { text: cortar(d.texto, 1024) },
          action: { name: 'cta_url', parameters: { display_text: cortar(d.rotulo, 20), url: d.url } },
        },
      });
      return { ok: true, id: r.wamid };
    } catch (e: any) {
      if (/\(sem resposta\)/.test(String(e?.message ?? ''))) throw e;
      this.logger.warn(`a Meta recusou o PDF com o botão de link (vai como documento): ${String(e?.message ?? e).slice(0, 200)}`);
    }
    // O endereço nunca é cortado: o texto cede o lugar (a legenda da Meta tem até 1.024 letras).
    const caption = `${cortar(d.texto, 1023 - d.url.length)}\n${d.url}`;
    const r = await this.postarMensagem(cfg.waCloudPhoneId!, { to: para, type: 'document', document: { id, filename: d.arquivo, caption } });
    return { ok: true, id: r.wamid };
  }

  /**
   * A JANELA DE 24 H NO SERVIDOR (FC-3 do protótipo `regem-foto-na-conversa.html`): o cliente escreveu à loja nas últimas
   * 24 h? Pela última mensagem DELE gravada nesta empresa, em todas as formas do número (com/sem o 55 e o 9 — o `wa_id` de
   * muitos celulares vem sem o 9), e pelo relógio do BANCO (V144). Uma busca por forma no índice (tenant_id, telefone,
   * criado_em) — `unnest` + `lateral`, nunca `telefone = any(lista)` (V85).
   */
  async clienteEscreveuNasUltimas24h(tenantId: string, numero: string): Promise<boolean> {
    const digitos = soDigitos(numero);
    const formas = [...new Set([digitos, ...formasDaChaveTelefone(chaveTelefone(digitos))])].filter(Boolean);
    if (!tenantId || !formas.length) return false;
    const r: any = await this.db.execute(sql`
      select exists (
        select 1
          from unnest(array[${sql.join(formas.map((f) => sql`${f}`), sql`, `)}]::text[]) as f(tel)
          cross join lateral (
            select 1
              from whatsapp_mensagem m
             where m.tenant_id = ${tenantId}
               and m.telefone = f.tel
               and m.direcao = 'entrada'
               and m.criado_em > now() - make_interval(secs => ${JANELA_DE_ATENDIMENTO_S})
             limit 1
          ) x
      ) as aberta`);
    return !!(r?.rows ?? r)?.[0]?.aberta;
  }

  /**
   * A FOTO DA EQUIPE AO CLIENTE pela API oficial (Fase 2 do protótipo `regem-foto-na-conversa.html`): a janela de 24 h
   * conferida aqui também (FC-3 — a tela avisa antes, mas a conta é desta), a foto sobe à Meta (`/media`, guardada lá por 30
   * dias) e vai pelo id, com a legenda. Grava `image` com o id da mídia: a foto abre na conversa como a do cliente.
   * - subir falhou, ou a Meta recusou a mensagem: nada saiu (400, `META_NAO_ACEITOU_A_FOTO`);
   * - pediu a mensagem e não veio resposta: pode ter saído — 503 com `FOTO_SEM_CONFIRMACAO`, nunca "nada foi mandado" (V142).
   */
  async enviarFoto(tenantId: string, numero: string, foto: FotoConferida, legenda: string) {
    const para = soDigitos(numero);
    if (!para) throw new BadRequestException('Número inválido.');
    const cfg = await this.cfgDoEnvio(tenantId);
    if (!(await this.clienteEscreveuNasUltimas24h(tenantId, para))) throw new BadRequestException(FOTO_FORA_DA_JANELA);

    const form = new FormData();
    form.append('messaging_product', 'whatsapp');
    form.append('type', foto.mime);
    form.append('file', new Blob([new Uint8Array(foto.buffer)], { type: foto.mime }), `foto.${foto.extensao}`);
    let erroDaSubida = '';
    const up = await pedirAMeta(`${GRAPH}/${cfg.waCloudPhoneId}/media`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${this.token()}` },
      body: form,
      signal: AbortSignal.timeout(PRAZO_DE_ARQUIVO_MS),
    }).catch((e: any) => {
      erroDaSubida = String(e?.message ?? e);
      return null;
    });
    if (!up || !up.ok) {
      const texto = up ? await up.text().catch(() => '') : erroDaSubida;
      this.logger.warn(`foto da equipe: a Meta não aceitou a subida (${up?.status ?? 'sem resposta'}) empresa ${tenantId.slice(0, 8)}: ${texto.slice(0, 200)}`);
      throw new BadRequestException(META_NAO_ACEITOU_A_FOTO);
    }
    const midiaId = String(((await up.json().catch(() => ({}))) as any)?.id ?? '').trim();
    if (!midiaId || midiaId.length > 64) {
      this.logger.warn(`foto da equipe: a Meta não devolveu o id da mídia (empresa ${tenantId.slice(0, 8)})`);
      throw new BadRequestException(META_NAO_ACEITOU_A_FOTO);
    }

    let erroDoEnvio = '';
    const res = await pedirAMeta(`${GRAPH}/${cfg.waCloudPhoneId}/messages`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${this.token()}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ messaging_product: 'whatsapp', to: para, type: 'image', image: { id: midiaId, ...(legenda ? { caption: legenda } : {}) } }),
      signal: AbortSignal.timeout(PRAZO_DA_META_MS),
    }).catch((e: any) => {
      erroDoEnvio = String(e?.message ?? e);
      return null;
    });
    if (!res) {
      this.logger.warn(`foto da equipe: sem resposta da Meta ao mandar (empresa ${tenantId.slice(0, 8)}): ${erroDoEnvio.slice(0, 160)}`);
      throw new ServiceUnavailableException(FOTO_SEM_CONFIRMACAO);
    }
    if (!res.ok) {
      const texto = await res.text().catch(() => '');
      this.logger.warn(`foto da equipe: a Meta recusou a mensagem (${res.status}) empresa ${tenantId.slice(0, 8)}: ${texto.slice(0, 200)}`);
      throw new BadRequestException(META_NAO_ACEITOU_A_FOTO);
    }
    const json: any = await res.json().catch(() => ({}));
    const wamid = json?.messages?.[0]?.id ?? null;
    await this.gravar({
      tenantId,
      telefone: para,
      direcao: 'saida',
      tipo: 'image',
      texto: legenda || null,
      midiaId,
      wamid,
      status: json?.messages?.[0]?.message_status ?? 'accepted',
    });
    return { ok: true, id: wamid };
  }

  // Envio chamado pelo WORKFLOW DO N8N para responder o cliente. Autenticado pelo
  // mesmo BOT_RESOLVER_SECRET do resolver do Evolution — o n8n nunca toca o banco.
  //
  // A loja é identificada pelo phoneNumberId, que o próprio workflow recebeu no
  // payload normalizado e só devolve. Sem roteamento por provedor aqui: o workflow
  // da Cloud é separado do workflow do Evolution, então quem chega aqui já é Cloud.
  async enviarPeloBot(secret: string, phoneNumberId: string, numero: string, texto: string) {
    if (!segredoDoRoboOk(secret))
      throw new BadRequestException('Não autorizado.');
    // A conversa de TESTE do atendente (mig 382): nada sai pelo WhatsApp — e o `teste:<id>` sem o prefixo viraria dígitos.
    if (ehChaveDeTeste(numero)) throw new BadRequestException(RECUSA_NO_TESTE);
    // A fala do chat do iFood e da 99 (F5): idem — o `chat:<id>` sem o prefixo viraria dígitos.
    if (ehChaveDoChat(numero)) throw new BadRequestException(RECUSA_NO_CHAT);
    // O comentário de um post do Instagram (F6): idem — o `cm:<id>` sem o prefixo viraria dígitos.
    if (ehChaveDoComentario(numero)) throw new BadRequestException(RECUSA_NO_COMENTARIO);
    // O cliente do Messenger do Facebook (mig 386): idem — o `fb:<psid>` sem o prefixo viraria dígitos.
    if (ehChaveDoMessenger(numero)) throw new BadRequestException(RECUSA_NO_MESSENGER);

    const cfg = await this.lojaPorPhoneId(String(phoneNumberId ?? ''));
    if (!cfg) throw new NotFoundException('Número não vinculado a uma loja.');
    // Trava de coerência: se a loja voltou para o Evolution no meio da conversa, o
    // workflow da Cloud não pode continuar respondendo por ela.
    if (cfg.provedor !== 'cloud')
      throw new BadRequestException(`Loja está no provedor '${cfg.provedor}'.`);

    // Resposta do robô que já estava a caminho quando o humano assumiu (pausa, chamado aberto): não sai — senão o
    // robô fala por cima do atendente. 200 com `enviado: false` (o n8n não trata como erro).
    const tel = soDigitos(numero);
    const antigos = (Array.isArray(cfg.roboPausados) ? (cfg.roboPausados as any[]) : []).map(soDigitos);
    if (tel && (antigos.includes(tel) || (await this.conversaPausada(cfg.tenantId, tel)))) {
      this.logger.log(`resposta do robô segurada: conversa pausada de=${mascarar(tel)}`);
      return { ok: true, enviado: false, motivo: 'conversa_pausada' };
    }
    return this.enviarTexto(cfg.tenantId, numero, texto);
  }

  // Baixa uma midia (audio, imagem, documento) da Meta e devolve o binario.
  //
  // Existe para o n8n conseguir transcrever audio SEM receber o WA_CLOUD_TOKEN: o
  // workflow chama este endpoint com o secret do bot, e o token fica no servidor.
  // O token da Meta e a credencial-mestre da WABA (envia como qualquer loja, cria e
  // apaga templates) — e no Cenario B passa a alcancar as WABAs dos lojistas.
  async baixarMidia(secret: string, phoneNumberId: string, mediaId: string) {
    if (!segredoDoRoboOk(secret))
      throw new BadRequestException('Não autorizado.');

    // Estrito de propósito: o id vai concatenado na URL da Graph API.
    const id = String(mediaId ?? '').trim();
    if (!/^[0-9]{5,32}$/.test(id)) throw new BadRequestException('mediaId inválido.');

    const cfg = await this.lojaPorPhoneId(String(phoneNumberId ?? '').trim());
    if (!cfg) throw new NotFoundException('Número não vinculado a uma loja.');
    if (cfg.provedor !== 'cloud')
      throw new BadRequestException(`Loja está no provedor '${cfg.provedor}'.`);

    return this.baixarDaMeta(id);
  }

  /**
   * A FOTO DE UMA MENSAGEM PARA A TELA (11/12/2026 — o dono: "até no WhatsApp não estava aparecendo as imagens"): a miniatura
   * da caixa de conversas e do caso do Atendimento na loja da API oficial. A tela manda o id da mensagem que ela mostrou (o
   * `wamid`, ou o id da linha quando não há); a mídia sai da linha DESTA empresa — o id da Meta nunca vem da tela (ERR-585).
   * Desde 22/12/2026 (o dono: "mídias não estão aparecendo na conversa"), também o ÁUDIO (a tela toca), o VÍDEO e o DOCUMENTO
   * (a tela baixa): até `MAX_MIDIA_NA_TELA`, conferido nos metadados ANTES de baixar e na leitura (V127), e com o tipo pelos
   * BYTES (`tipoParaATela`) — a foto que não é imagem e o áudio que não é áudio não abrem; o documento vai com tipo seguro.
   */
  async midiaDaMensagem(tenantId: string, mensagemId: string): Promise<MidiaParaATela> {
    const chave = String(mensagemId ?? '').trim();
    if (!tenantId || !chave || chave.length > 200) throw midiaNaoAbre('Mídia inválida.');
    const [linha] = await this.db
      .select({ midiaId: whatsappMensagem.midiaId, tipo: whatsappMensagem.tipo, direcao: whatsappMensagem.direcao })
      .from(whatsappMensagem)
      .where(and(eq(whatsappMensagem.tenantId, tenantId), or(eq(whatsappMensagem.wamid, chave), sql`${whatsappMensagem.id}::text = ${chave}`)))
      .orderBy(sql`${whatsappMensagem.midiaId} is null`)
      .limit(1);
    if (!linha) throw new NotFoundException('Mensagem não encontrada.');
    const tipo = midiaNaTela(linha.tipo, null);
    const a = tipo ? ARQUIVO_NA_TELA[tipo] : null;
    if (!tipo || !a) throw midiaNaoAbre('Esta mensagem não tem arquivo para abrir.');
    const id = String(linha.midiaId ?? '').trim();
    // 404 = tentar de novo não muda nada (a tela só oferece "tentar de novo" fora do 404 — midia-msg.tsx e o app).
    if (!/^[0-9]{5,32}$/.test(id)) throw new NotFoundException(`Esta mensagem não guardou ${a.o}.`);
    let arquivo: { buffer: Buffer; mime: string };
    try {
      arquivo = await this.baixarDaMeta(id, MAX_MIDIA_NA_TELA);
    } catch (e: any) {
      // O motivo em português na tela (antes, a foto vencida mostrava o JSON da Meta); o detalhe fica no log.
      this.logger.warn(`mídia da conversa: a Meta não entregou a mídia ${id} (${linha.tipo}, empresa ${tenantId.slice(0, 8)}): ${e?.message ?? e}`);
      if (e instanceof MidiaForaDaMeta) throw new NotFoundException(foraDoPrazo(tipo, linha.direcao === 'saida'));
      // Grande demais: definitivo (`midiaNaoAbre` — a tela não oferece tentar de novo). A Meta que não entregou agora é
      // passageira: 400 sem o código, e a tela oferece tentar de novo.
      if (e?.message === 'Mídia maior que o limite aceito.')
        throw midiaNaoAbre(tipo === 'imagem' ? 'Foto grande demais para abrir aqui.' : passaDoTeto(MAX_MIDIA_NA_TELA, a.O));
      throw new BadRequestException(`A Meta não entregou ${a.o} agora.`);
    }
    const mime = tipoParaATela(arquivo.buffer, tipo, arquivo.mime);
    if (!mime) {
      this.logger.warn(`mídia da conversa: ${id} (${linha.tipo}) com bytes que não são do tipo (declarado ${arquivo.mime})`);
      throw midiaNaoAbre(`${a.O} que chegou não é do tipo que a mensagem diz — não abre aqui.`);
    }
    return respostaDaMidia(arquivo.buffer, mime);
  }

  /**
   * Os dois passos da Meta (os metadados com a URL temporária e o binário, os dois com o Bearer), com os limites. `id` já
   * conferido. `teto`: o tamanho aceito — conferido no `file_size` dos metadados ANTES de baixar e na leitura do binário, que
   * para de ler ao passar (`lerCorpoAte`, V127).
   */
  private async baixarDaMeta(id: string, teto: number = MAX_MIDIA): Promise<{ buffer: Buffer; mime: string }> {
    const auth = { Authorization: `Bearer ${this.token()}` };

    // 1) Metadados: a Meta devolve uma URL temporária, não o arquivo.
    const metaRes = await pedirAMeta(`${GRAPH}/${id}`, { headers: auth, signal: AbortSignal.timeout(PRAZO_DA_META_MS) }).catch(() => null);
    if (!metaRes || !metaRes.ok) {
      const corpo = metaRes ? await metaRes.text().catch(() => '') : '';
      const mensagem = `Falha ao consultar a mídia (${metaRes?.status ?? 'sem resposta'}): ${corpo.slice(0, 160)}`;
      let codigo: number | null = null;
      try {
        codigo = Number(JSON.parse(corpo)?.error?.code ?? NaN);
      } catch {
        codigo = null;
      }
      if (metaRes && (metaRes.status === 404 || (metaRes.status === 400 && codigo === 100))) throw new MidiaForaDaMeta(mensagem);
      throw new BadRequestException(mensagem);
    }
    const meta: any = await metaRes.json().catch(() => ({}));
    const url = String(meta?.url ?? '');
    const mime = String(meta?.mime_type ?? 'application/octet-stream');
    if (Number(meta?.file_size ?? 0) > teto)
      throw new BadRequestException('Mídia maior que o limite aceito.');

    let host = '';
    try {
      const u = new URL(url);
      if (u.protocol !== 'https:') throw new Error('http');
      host = u.hostname;
    } catch {
      throw new BadRequestException('URL de mídia inválida.');
    }
    if (!HOSTS_MIDIA.some((h) => host === h || host.endsWith(`.${h}`)))
      throw new BadRequestException('URL de mídia fora do domínio da Meta.');

    // 2) O binário. A URL temporária TAMBÉM exige o Bearer — é o tropeço clássico
    // de quem tenta baixar a mídia direto pelo link.
    const binRes = await pedirAMeta(url, { headers: auth, signal: AbortSignal.timeout(PRAZO_DE_ARQUIVO_MS) }).catch(() => null);
    if (!binRes || !binRes.ok)
      throw new BadRequestException(`Falha ao baixar a mídia (${binRes?.status ?? 'sem resposta'}).`);

    let buffer: Buffer | null;
    try {
      buffer = await lerCorpoAte(binRes, teto);
    } catch (e: any) {
      throw new BadRequestException(`Falha ao baixar a mídia (leitura interrompida: ${e?.message ?? e}).`);
    }
    if (!buffer) throw new BadRequestException('Mídia maior que o limite aceito.');
    this.logger.log(`midia entregue id=${id} tipo=${mime} bytes=${buffer.length}`);
    return { buffer, mime };
  }

  // ===== Espelho do painel (F2b) =====
  // Reproduz EXATAMENTE o contrato que o Evolution devolve, para o /delivery nao
  // precisar saber de qual provedor a loja e.

  // Quantas linhas varremos para montar a lista de conversas. Um limite alto
  // simplifica (agrupa em memoria, sem SQL exotico) e cobre com folga o volume de
  // uma loja; conversas mais antigas que isso saem da lista, nao do historico —
  // e se acham pela BUSCA (`busca`), que procura no historico inteiro.
  private static readonly JANELA_CONVERSAS = 500;
  /** Na busca, as linhas de CADA conversa achada (as mais novas): a lista, as não lidas e a janela de 24 h saem delas. */
  private static readonly LINHAS_POR_CONVERSA_DA_BUSCA = 200;

  /**
   * A lista de conversas da caixa. Com `busca` (22/12/2026 — o dono: "o filtro não pega a pesquisa de um contato por número ou
   * nome"): as conversas do HISTÓRICO INTEIRO da empresa que casam — pelo número (os algarismos dentro do telefone, os 8
   * últimos, as formas com e sem o 55 e o 9º dígito) ou pelo nome (o do contato no WhatsApp ou o do cliente no cadastro) —,
   * as `BUSCA_LIMITE` mais recentes, no MESMO formato da lista. Antes a tela só filtrava a lista das últimas 500 mensagens (a
   * Mister Burguer troca 1.100 em dois dias) e o nome sem algarismo casava com todas.
   */
  async listarConversas(tenantId: string, busca?: string) {
    const procurar = entenderBusca(busca);
    // A busca curta demais (uma letra, dois algarismos) não vai ao banco: a tela filtra o que já tem.
    if (String(busca ?? '').trim() && !procurar) return [];
    const [cfg] = await this.db
      .select()
      .from(cardapioConfig)
      .where(eq(cardapioConfig.tenantId, tenantId));
    const pausados = new Set(
      (Array.isArray(cfg?.roboPausados) ? (cfg!.roboPausados as any[]) : []).map(soDigitos),
    );
    const pausas = await pausasDaLojaOuVazio(this.db, tenantId, (m) => this.logger.warn(m));

    let achados: Array<{ telefone: string; nomeCadastro: string | null }> = [];
    let linhas: any[];
    if (procurar) {
      achados = await this.telefonesDaBusca(tenantId, procurar);
      if (!achados.length) return [];
      linhas = await this.linhasDasConversas(tenantId, achados.map((a) => a.telefone));
    } else {
      linhas = await this.db
        .select()
        .from(whatsappMensagem)
        .where(eq(whatsappMensagem.tenantId, tenantId))
        .orderBy(desc(whatsappMensagem.criadoEm))
        .limit(WhatsappCloudService.JANELA_CONVERSAS);
    }
    // A janela de 24 h da Meta (`janela-de-atendimento.ts`) se conta pelo relógio do BANCO, o mesmo do `criado_em` (V144).
    // Sem o relógio, a lista sai assim mesmo e a janela vai como "não se sabe" (a tela não avisa) — nunca "fechada".
    let agora = NaN;
    try {
      const relogio: any = await this.db.execute(sql`select extract(epoch from now())::float8 as "agora"`);
      agora = Number((relogio?.rows ?? relogio)?.[0]?.agora);
    } catch (e: any) {
      this.logger.warn(`lista de conversas: relógio do banco não lido (a janela de 24 h sai sem situação): ${e?.message ?? e}`);
    }

    const grupos = new Map<string, any>();
    for (const l of linhas) {
      const tel = soDigitos(l.telefone);
      if (!tel) continue;
      const ts = Math.floor(new Date(l.criadoEm as any).getTime() / 1000);
      const g = grupos.get(tel) ?? {
        telefone: tel,
        // O front devolve `jids` para pedir as mensagens. Na Cloud nao existe jid;
        // o telefone faz esse papel, e o contrato fica igual ao do Evolution.
        jids: [tel],
        nome: null as string | null,
        foto: null as string | null, // a Meta nao entrega foto de perfil
        naoLidas: 0,
        ultimaMensagem: null as string | null,
        timestamp: 0,
        ...pausaDaConversa(pausas, pausados, tel),
        _ultimaSaida: 0,
        _ultimaEntrada: 0,
        _linhas: 0,
        _maisAntiga: null as number | null,
      };
      if (!g.nome && l.nomeContato) g.nome = l.nomeContato;
      if (ts > g.timestamp) {
        g.timestamp = ts;
        // A foto sem legenda, o áudio, a mensagem que o WhatsApp não repassou: o rótulo do tipo (antes, vazio ou "[unsupported]").
        g.ultimaMensagem = previaNaLista(l.tipo, l.texto);
      }
      if (l.direcao === 'saida' && ts > g._ultimaSaida) g._ultimaSaida = ts;
      if (l.direcao === 'entrada' && ts > g._ultimaEntrada) g._ultimaEntrada = ts;
      g._linhas += 1;
      if (g._maisAntiga === null || ts < g._maisAntiga) g._maisAntiga = ts;
      grupos.set(tel, g);
    }
    // A conversa achada pela busca sem o nome do contato no WhatsApp leva o do cliente no cadastro (o que casou com a busca).
    for (const a of achados) {
      const g = grupos.get(soDigitos(a.telefone));
      if (g && !g.nome && a.nomeCadastro) g.nome = a.nomeCadastro;
    }
    const varreduraCompleta = linhas.length < WhatsappCloudService.JANELA_CONVERSAS;
    const ultimaLinha = linhas[linhas.length - 1];
    const maisAntigaVista = ultimaLinha ? Math.floor(new Date(ultimaLinha.criadoEm as any).getTime() / 1000) : null;
    // Na busca, cada conversa foi lida à parte (as `LINHAS_POR_CONVERSA_DA_BUSCA` mais novas): a cobertura é a DELA.
    const coberturaDe = (g: any) =>
      procurar
        ? { varreduraCompleta: g._linhas < WhatsappCloudService.LINHAS_POR_CONVERSA_DA_BUSCA, maisAntigaVista: g._maisAntiga }
        : { varreduraCompleta, maisAntigaVista };

    // "Nao lidas" = mensagens do cliente depois da ultima resposta nossa. Nao e o
    // contador do WhatsApp, mas responde a pergunta que o atendente faz: quem esta
    // esperando resposta.
    for (const l of linhas) {
      const tel = soDigitos(l.telefone);
      const g = grupos.get(tel);
      if (!g || l.direcao !== 'entrada') continue;
      const ts = Math.floor(new Date(l.criadoEm as any).getTime() / 1000);
      if (ts > g._ultimaSaida) g.naoLidas += 1;
    }

    // A janela de 24 h de cada conversa (ERR-1769): `janela` aberta/fechada/null (não se sabe), `janelaAte` (quando fecha)
    // e `ultimaEntrada` (a última mensagem do cliente que o servidor viu — a tela abre o aviso se chegar outra depois).
    return Array.from(grupos.values())
      .map(({ _ultimaSaida, _ultimaEntrada, _linhas, _maisAntiga, ...g }) => ({
        ...g,
        ultimaEntrada: _ultimaEntrada || null,
        ...janelaDaConversa({ ultimaEntrada: _ultimaEntrada || null, agora, ...coberturaDe({ _linhas, _maisAntiga }) }),
      }))
      .sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0));
  }

  /**
   * Os telefones das conversas que casam com a busca, no HISTÓRICO INTEIRO da empresa (os `BUSCA_LIMITE` com a mensagem mais
   * recente). A varredura é só das linhas DESTA empresa, pelo índice `whatsapp_mensagem_tenant_tel_idx` (tenant_id, telefone,
   * criado_em): uma passada agrupada por telefone — a loja guarda o histórico pela retenção dela (`wa_retencao_dias`). Pelo
   * nome, também o cliente do cadastro (`cliente`, da mesma empresa) cujo telefone é o da conversa, pela chave do número
   * (`sqlChaveTelefone`: com ou sem o 55 e o 9º dígito), cruzado DENTRO da consulta, sem corte antes (V39). Pelo número com
   * o DDD (10 algarismos ou mais), só o próprio número em qualquer forma — nunca os 8 últimos, que casam outro DDD.
   */
  private async telefonesDaBusca(tenantId: string, b: BuscaDeConversa): Promise<Array<{ telefone: string; nomeCadastro: string | null }>> {
    const porTelefone = sql`
      select w.telefone, max(w.criado_em) as ultima
        from whatsapp_mensagem w
       where w.tenant_id = ${tenantId}::uuid
       group by w.telefone`;
    const r: any =
      b.tipo === 'numero'
        ? await this.db.execute(sql`
            with por_tel as (${porTelefone})
            select p.telefone, null::text as "nomeCadastro"
              from por_tel p
             where p.telefone like ${`%${b.digitos}%`}
                or (${casaPelosOitoUltimos(b.digitos)} and right(p.telefone, 8) = ${b.digitos.slice(-8)})
                or p.telefone = any(${`{${b.formas.join(',')}}`}::text[])
             order by p.ultima desc, p.telefone
             limit ${BUSCA_LIMITE}`)
        : await this.db.execute(sql`
            with por_tel as materialized (
              select t.telefone, t.ultima, ${sqlChaveTelefone(sql`t.telefone`)} as chave
                from (${porTelefone}) t
            ),
            pelo_whatsapp as materialized (
              select distinct w.telefone
                from whatsapp_mensagem w
               where w.tenant_id = ${tenantId}::uuid
                 and ${sqlSemAcento(sql`w.nome_contato`)} ilike ${`%${b.nome}%`}
            ),
            pelo_cadastro as materialized (${sqlCadastroPeloNome(tenantId, b.nome, sql`por_tel`)})
            select p.telefone, pc.nome as "nomeCadastro"
              from por_tel p
              left join pelo_cadastro pc on pc.chave = p.chave
             where p.telefone in (select pw.telefone from pelo_whatsapp pw) or pc.chave is not null
             order by p.ultima desc, p.telefone
             limit ${BUSCA_LIMITE}`);
    return ((r?.rows ?? r) as any[])
      .filter((x) => typeof x?.telefone === 'string' && /^\d{1,20}$/.test(x.telefone))
      .map((x) => ({ telefone: x.telefone as string, nomeCadastro: typeof x.nomeCadastro === 'string' && x.nomeCadastro.trim() ? x.nomeCadastro.trim() : null }));
  }

  /**
   * As linhas das conversas achadas pela busca: as `LINHAS_POR_CONVERSA_DA_BUSCA` mais novas de CADA telefone, cada um pela
   * igualdade no índice (`unnest` + `lateral`, V85 — nunca `= any` na 2ª coluna do índice, que só o Postgres 17+ usa), no
   * formato do `select` do Drizzle que a lista agrupa.
   */
  private async linhasDasConversas(tenantId: string, telefones: string[]): Promise<any[]> {
    const tels = telefones.filter((t) => /^\d{1,20}$/.test(t));
    if (!tels.length) return [];
    const r: any = await this.db.execute(sql`
      select w.telefone, w.direcao, w.tipo, w.texto, w.nome_contato as "nomeContato", w.criado_em as "criadoEm"
        from unnest(${`{${tels.join(',')}}`}::text[]) as f(tel)
        cross join lateral (
          select x.telefone, x.direcao, x.tipo, x.texto, x.nome_contato, x.criado_em
            from whatsapp_mensagem x
           where x.tenant_id = ${tenantId}::uuid and x.telefone = f.tel
           order by x.criado_em desc
           limit ${WhatsappCloudService.LINHAS_POR_CONVERSA_DA_BUSCA}
        ) w
       order by w.criado_em desc`);
    return (r?.rows ?? r) as any[];
  }

  async mensagens(tenantId: string, telefones: string) {
    const lista = String(telefones ?? '')
      .split(',')
      .map((x) => soDigitos(x))
      .filter(Boolean);
    if (!lista.length) return [];
    const linhas = await this.db
      .select()
      .from(whatsappMensagem)
      .where(
        and(eq(whatsappMensagem.tenantId, tenantId), inArray(whatsappMensagem.telefone, lista)),
      )
      .orderBy(desc(whatsappMensagem.criadoEm))
      .limit(60);

    return linhas
      .map((l) => ({
        id: l.wamid ?? l.id,
        fromMe: l.direcao === 'saida',
        texto: l.texto ?? '',
        // O tipo com o NOME da tela (o mesmo da Evolution, `tipoMidia`): a Meta grava "image"/"sticker"/"document" e a
        // miniatura só aparece com "imagem"/"figurinha" (11/12/2026 — antes, a foto do cliente virava "[mídia]"). A fala com
        // botão, o modelo e a lista são TEXTO (22/12/2026 — antes, "[mídia] · Ver cardápio"); o resto tem nome próprio
        // (`conversa-na-tela.ts`). A mídia abre pelo id da mensagem (`midiaDaMensagem`), por isso `midiaKey` segue vazio.
        midia: midiaNaTela(l.tipo, l.texto),
        midiaKey: null,
        status: l.status ?? null,
        timestamp: Math.floor(new Date(l.criadoEm as any).getTime() / 1000),
      }))
      .sort((a, b) => a.timestamp - b.timestamp);
  }

  // ===== Envio por TEMPLATE (F2d) =====
  // Fora da janela de 24h a Meta NAO aceita texto livre: so modelo aprovado. E o
  // que faz o "seu pedido saiu para entrega" existir.
  //
  // A categoria do modelo define o preco (utilidade custa uma fracao de marketing),
  // e quem decide isso e a aprovacao na Meta, nao esta chamada.
  async enviarTemplate(
    tenantId: string,
    numero: string,
    nome: string,
    idioma: string,
    params: string[],
    opts?: { envioId?: string; cupom?: string | null; phoneId?: string; rastreio?: string | null },
  ) {
    const para = soDigitos(numero);
    if (!para) throw new BadRequestException('Número inválido.');
    const tpl = String(nome ?? '').trim();
    if (!tpl) throw new BadRequestException('Nome do modelo não informado.');

    const [cfg] = await this.db
      .select()
      .from(cardapioConfig)
      .where(eq(cardapioConfig.tenantId, tenantId));
    if (!cfg) throw new NotFoundException('Cardápio não configurado.');
    // Envia pelo phone_id informado (papel marketing na Oficial) ou o principal da loja.
    const phoneEnvio = String(opts?.phoneId ?? '').trim() || cfg.waCloudPhoneId;
    if (!phoneEnvio)
      throw new BadRequestException('Esta loja não tem número da API oficial vinculado.');

    // Carrega o modelo local p/ montar botões (URL rastreada = opts.envioId; copiar
    // cupom = opts.cupom) e o carrossel no ENVIO.
    const [tplRow] = await this.db
      .select()
      .from(whatsappTemplate)
      .where(and(eq(whatsappTemplate.tenantId, tenantId), eq(whatsappTemplate.nome, tpl)));
    const envioId = opts?.envioId || 'x';
    const cupom = opts?.cupom || 'CUPOM';
    const rastreio = opts?.rastreio || 'x';
    const paramBotao = (b: any, idx: number, emCarrossel = false) => {
      // url = redirect de campanha (envioId); rastreio = página /r/{token} do delivery.
      // `beneficios` / `automatica` (automáticas da Onda 3): o mesmo envioId, no redirect da automática.
      if (b?.tipo === 'url' || b?.tipo === 'beneficios' || b?.tipo === 'automatica')
        return { type: 'button', sub_type: 'url', index: String(idx), parameters: [{ type: 'text', text: envioId }] };
      if (b?.tipo === 'rastreio')
        return { type: 'button', sub_type: 'url', index: String(idx), parameters: [{ type: 'text', text: rastreio }] };
      if (b?.tipo === 'copy_code')
        return { type: 'button', sub_type: 'copy_code', index: String(idx), parameters: [{ type: 'coupon_code', coupon_code: cupom }] };
      // No CARROSSEL, todo botão exige um parâmetro no envio (senão a Meta aceita mas NÃO
      // entrega). quick_reply/optout levam um `payload`. Fora do carrossel, não levam nada.
      if (emCarrossel && (b?.tipo === 'quick_reply' || b?.tipo === 'optout'))
        return {
          type: 'button',
          sub_type: 'quick_reply',
          index: String(idx),
          parameters: [{ type: 'payload', payload: String(b?.texto || (b?.tipo === 'optout' ? 'OPTOUT' : 'OK')).slice(0, 128) }],
        };
      return null; // quick_reply/optout fora de carrossel não levam parâmetro no envio
    };

    // A Meta exige EXATAMENTE o número de variáveis do corpo do modelo (senão 132000
    // "Number of parameters does not match"). Normaliza pela contagem de {{n}} do corpo:
    // completa faltantes e corta excedentes; nunca manda parâmetro vazio.
    const nVars = (String(tplRow?.corpo ?? '').match(/\{\{\s*\d+\s*\}\}/g) ?? []).length;
    const bodyParams: string[] = [];
    for (let i = 0; i < nVars; i++) bodyParams.push(String(params[i] ?? '').trim() || 'Cliente');
    const componentes: any[] =
      bodyParams.length > 0
        ? [{ type: 'body', parameters: bodyParams.map((t) => ({ type: 'text', text: t })) }]
        : [];

    // Cabeçalho de MÍDIA no ENVIO (modelo simples): a Meta precisa do link da mídia por card.
    const cabFmtEnv = String(tplRow?.cabecalhoFormato ?? '').toLowerCase();
    const temMidiaCab = ['image', 'video', 'document'].includes(cabFmtEnv);
    if (tplRow?.formato !== 'carrossel' && temMidiaCab && tplRow?.cabecalhoMidiaRef) {
      const link = String(tplRow.cabecalhoMidiaRef);
      const midia = cabFmtEnv === 'document' ? { link, filename: 'documento' } : { link };
      componentes.unshift({ type: 'header', parameters: [{ type: cabFmtEnv, [cabFmtEnv]: midia }] });
    } else if (
      tplRow?.formato !== 'carrossel' &&
      !temMidiaCab &&
      // Decide pelo MESMO texto que foi submetido à Meta (sanitizado). Testar o valor cru
      // divergiria de linhas antigas gravadas antes da normalização: se o corte em 60 tivesse
      // comido o {{1}}, mandaríamos um parâmetro que o modelo aprovado não tem → 132000.
      /\{\{\s*1\s*\}\}/.test(this.sanitizarCabecalho(String(tplRow?.cabecalho ?? '')))
    ) {
      // Cabeçalho de TEXTO com variável: se o modelo tem {{1}} no header e o envio não manda
      // o componente, a Meta devolve 132000. A variável do cabeçalho recebe o MESMO 1º
      // parâmetro do corpo (o nome do cliente) — é o único dado que temos por destinatário.
      componentes.unshift({
        type: 'header',
        parameters: [{ type: 'text', text: String(params[0] ?? '').trim() || 'Cliente' }],
      });
    }

    // Oferta por tempo limitado: a Meta quer o INSTANTE de expiração (epoch ms). O modelo
    // guarda a DURAÇÃO ("válido por N horas"), então o prazo é contado a partir do disparo —
    // o mesmo modelo aprovado serve p/ qualquer campanha, sem reaprovar quando a data muda.
    if (tplRow?.ltoAtivo && tplRow?.formato !== 'carrossel') {
      const horas = Math.min(Math.max(Math.round(Number(tplRow.ltoHoras) || LTO_HORAS_PADRAO), 1), LTO_HORAS_MAX);
      componentes.push({
        type: 'limited_time_offer',
        parameters: [
          { type: 'limited_time_offer', limited_time_offer: { expiration_time_ms: Date.now() + horas * 3600_000 } },
        ],
      });
    }

    if (tplRow?.formato === 'carrossel') {
      const cards = (tplRow.cards as any[] | null) ?? [];
      componentes.push({
        type: 'carousel',
        cards: cards.map((card, ci) => {
          const comps: any[] = [
            { type: 'header', parameters: [{ type: 'image', image: { link: String(card?.imagemRef ?? '') } }] },
          ];
          // Corpo do card SÓ se tiver variável (senão a Meta não espera parâmetro e recusa).
          const nCard = (String(card?.corpo ?? '').match(/\{\{\s*\d+\s*\}\}/g) ?? []).length;
          if (nCard > 0)
            comps.push({ type: 'body', parameters: Array.from({ length: nCard }, (_, i) => ({ type: 'text', text: String(params[i] ?? '').trim() || 'Cliente' })) });
          (card?.botoes ?? []).forEach((b: any, bi: number) => {
            const p = paramBotao(b, bi, true); // carrossel: quick_reply/optout levam payload
            if (p) comps.push(p);
          });
          return { card_index: ci, components: comps };
        }),
      });
    } else {
      (tplRow?.botoes as any[] | null)?.forEach((b, idx) => {
        const p = paramBotao(b, idx);
        if (p) componentes.push(p);
      });
    }

    const res = await pedirAMeta(`${GRAPH}/${phoneEnvio}/messages`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${this.token()}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        messaging_product: 'whatsapp',
        to: para,
        type: 'template',
        template: {
          name: tpl,
          language: { code: idioma || 'pt_BR' },
          ...(componentes.length ? { components: componentes } : {}),
        },
      }),
    }).catch(() => null);

    if (!res || !res.ok) {
      const corpo = res ? await res.text().catch(() => '') : '';
      // As duas falhas mais comuns aqui sao "modelo nao aprovado" e "sem meio de
      // pagamento na conta" — a mensagem da Meta e o que diz qual das duas foi.
      throw new BadRequestException(
        `Falha ao enviar o modelo (${res?.status ?? 'sem resposta'}): ${corpo.slice(0, 220)}`,
      );
    }
    const json: any = await res.json().catch(() => ({}));
    const wamid = json?.messages?.[0]?.id ?? null;
    this.logger.log(
      `template '${tpl}'${tplRow?.formato === 'carrossel' ? ' [carrossel]' : ''} enviado phone=${phoneEnvio} to=${mascarar(para)} wamid=${wamid ?? 'sem-id'}`,
    );
    await this.gravar({
      tenantId,
      telefone: para,
      direcao: 'saida',
      tipo: 'template',
      texto: `[modelo ${tpl}] ${params.join(' · ')}`.trim(),
      wamid,
      status: json?.messages?.[0]?.message_status ?? 'accepted',
    });
    return { ok: true, id: wamid };
  }

  // Chamado pelo workflow de avisos no n8n (mesma autenticacao do bot).
  async enviarTemplatePeloBot(
    secret: string,
    phoneNumberId: string,
    numero: string,
    nome: string,
    idioma: string,
    params: string[],
    rastreio?: string | null,
  ) {
    if (!segredoDoRoboOk(secret))
      throw new BadRequestException('Não autorizado.');
    // A conversa de TESTE do atendente (mig 382): nenhum modelo sai pelo WhatsApp; nem para a fala do chat da plataforma (F5).
    if (ehChaveDeTeste(numero)) throw new BadRequestException(RECUSA_NO_TESTE);
    if (ehChaveDoChat(numero)) throw new BadRequestException(RECUSA_NO_CHAT);
    if (ehChaveDoComentario(numero)) throw new BadRequestException(RECUSA_NO_COMENTARIO);
    if (ehChaveDoMessenger(numero)) throw new BadRequestException(RECUSA_NO_MESSENGER);
    const cfg = await this.lojaPorPhoneId(String(phoneNumberId ?? '').trim());
    if (!cfg) throw new NotFoundException('Número não vinculado a uma loja.');
    if (cfg.provedor !== 'cloud')
      throw new BadRequestException(`Loja está no provedor '${cfg.provedor}'.`);
    // `rastreio` = token do /r/{token} (botão "Acompanhar entrega" do saiu_entrega).
    return this.enviarTemplate(cfg.tenantId, numero, nome, idioma, params ?? [], { rastreio: rastreio ?? null });
  }

  // Modelos da conta, com o status de aprovacao. E a base para a tela escolher o
  // modelo de um aviso ou de uma campanha — e para o lojista ver o que ja aprovou.
  // `waba` informada: lista ESSA conta (a sincronização lê a de cada papel — ERR-458); sem ela, a de sempre (marketing →
  // principal → cfg → env). Segue as páginas da Meta (até 10 × 100): conta com mais de 100 modelos não perde nenhum — na
  // sincronização, um modelo "sumido" da lista volta a rascunho.
  async listarTemplates(tenantId: string, waba?: string) {
    const conta = waba || (await this.wabaDe(tenantId));
    let url: string | null = `${GRAPH}/${conta}/message_templates?fields=name,status,category,language&limit=100`;
    const todos: any[] = [];
    for (let pagina = 0; url && pagina < 10; pagina++) {
      const res = await pedirAMeta(url, {
        headers: { Authorization: `Bearer ${this.token()}` },
      }).catch(() => null);
      if (!res || !res.ok) {
        const corpo = res ? await res.text().catch(() => '') : '';
        throw new BadRequestException(
          `Falha ao listar modelos (${res?.status ?? 'sem resposta'}): ${corpo.slice(0, 180)}`,
        );
      }
      const json: any = await res.json().catch(() => ({}));
      todos.push(...(Array.isArray(json?.data) ? json.data : []));
      const proxima = typeof json?.paging?.next === 'string' ? json.paging.next : null;
      url = proxima && proxima.startsWith('https://graph.facebook.com/') ? proxima : null;
    }
    return todos.map((t: any) => ({
      nome: t?.name,
      status: t?.status,
      categoria: t?.category,
      idioma: t?.language,
    }));
  }

  // ===== Gestão LOCAL de templates (Opção B: criar/submeter pelo Regem, mig 227) =====

  private async wabaDe(tenantId: string, preferir: 'marketing' | 'principal' = 'marketing'): Promise<string> {
    // Templates vivem na WABA que vai ENVIAR. No modelo de 2 papéis, o Marketing pode ser
    // uma WABA PRÓPRIA (a loja conecta só o Marketing como Oficial e o Principal fica no
    // Grátis). Por padrão prioriza a WABA do MARKETING; para modelos de UTILIDADE (avisos
    // de status), `preferir='principal'` — eles saem do número PRINCIPAL, então têm que ser
    // aprovados na WABA dele. Cai para o outro papel → cardapio_config → env.
    const nums = await this.db
      .select({ papel: whatsappNumero.papel, wabaId: whatsappNumero.wabaId })
      .from(whatsappNumero)
      .where(
        and(
          eq(whatsappNumero.tenantId, tenantId),
          eq(whatsappNumero.provedor, 'cloud'),
          isNull(whatsappNumero.unidadeId),
        ),
      );
    const mkt = nums.find((n) => n.papel === 'marketing' && n.wabaId)?.wabaId;
    const prin = nums.find((n) => n.papel === 'principal' && n.wabaId)?.wabaId;
    const [cfg] = await this.db
      .select({ w: cardapioConfig.waCloudWabaId })
      .from(cardapioConfig)
      .where(eq(cardapioConfig.tenantId, tenantId));
    const ordem = preferir === 'principal' ? [prin, mkt] : [mkt, prin];
    const waba = ordem.find(Boolean) || cfg?.w || process.env.WA_CLOUD_WABA_ID || '';
    if (!waba) throw new BadRequestException('Conta do WhatsApp Business (WABA) não vinculada a esta loja.');
    return waba;
  }

  // Normaliza o nome técnico exigido pela Meta (minúsculas, dígitos, underscore).
  private normalizarNome(nome: string): string {
    return String(nome ?? '')
      .toLowerCase()
      .normalize('NFD')
      .replace(/[̀-ͯ]/g, '')
      .replace(/[^a-z0-9_]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 60) || 'modelo';
  }

  async templatesLocais(tenantId: string) {
    return this.db
      .select()
      .from(whatsappTemplate)
      .where(eq(whatsappTemplate.tenantId, tenantId))
      .orderBy(desc(whatsappTemplate.criadoEm));
  }

  private redirectBase(): string {
    return (process.env.PUBLIC_API_BASE || 'https://api.dmsregem.com/api/v1').replace(/\/+$/, '');
  }

  // Base pública do app do cliente (cardápio/rastreio) — o /r/{token} do delivery.
  private rastreioBase(): string {
    return (process.env.CARDAPIO_PUBLIC_URL || process.env.APP_URL || 'https://app.dmsregem.com').replace(/\/+$/, '');
  }

  // Valida o corpo contra as REGRAS DA META (as que causam rejeição automática).
  // Devolve a mensagem de erro (pt-BR) ou null se ok. Usada no submit (trava) e
  // espelhada no front (aviso imediato).
  private validarCorpoTemplate(txt: string, onde = 'texto'): string | null {
    const t = String(txt ?? '').trim();
    if (t.length < 3) return `O ${onde} está muito curto.`;
    if (/^\{\{\s*\d+\s*\}\}/.test(t))
      return `O ${onde} não pode COMEÇAR com uma variável ({{1}}) — regra da Meta. Coloque um texto antes (ex.: "Olá {{1}}…").`;
    if (/\{\{\s*\d+\s*\}\}\s*$/.test(t))
      return `O ${onde} não pode TERMINAR com uma variável — regra da Meta. Coloque um texto depois.`;
    if (/\{\{\s*\d+\s*\}\}\s*\{\{\s*\d+\s*\}\}/.test(t))
      return `Duas variáveis não podem ficar coladas ({{1}} {{2}}) — separe com texto.`;
    const nums = (t.match(/\{\{\s*\d+\s*\}\}/g) ?? []).map((v) => Number(v.replace(/\D/g, '')));
    const uniq = [...new Set(nums)].sort((a, b) => a - b);
    if (uniq.some((n, i) => n !== i + 1))
      return `As variáveis devem ser numeradas em sequência a partir de {{1}}, sem pular (encontrei ${uniq.map((n) => `{{${n}}}`).join(', ')}).`;
    return null;
  }

  // Converte nossos botões p/ o formato da Meta na CRIAÇÃO do template. O botão URL
  // "Peça agora" usa o redirect rastreado (.../r/{{1}}) → clique medido + leva ao link
  // da campanha. copy_code = copiar cupom. quick_reply/optout = resposta rápida.
  private montarBotoesTemplate(botoes: any[] | null | undefined): any[] {
    const out: any[] = [];
    for (const b of botoes ?? []) {
      const texto = String(b?.texto ?? '').slice(0, 25);
      if (b?.tipo === 'url') {
        const base = `${this.redirectBase()}/publico/campanha/r`;
        out.push({ type: 'URL', text: texto || 'Peça agora', url: `${base}/{{1}}`, example: [`${base}/exemplo`] });
      } else if (b?.tipo === 'beneficios' || b?.tipo === 'automatica') {
        // Automáticas (Onda 3): o redirect da automática mede o clique e leva ao lugar certo — Sua conta › Benefícios (o
        // cashback) ou o cardápio com o cupom pessoal já aplicado (o aniversário, o "sentimos sua falta").
        const base = `${this.redirectBase()}/publico/relacionamento/r`;
        out.push({ type: 'URL', text: texto || (b?.tipo === 'beneficios' ? 'Ver meu saldo' : 'Peça agora'), url: `${base}/{{1}}`, example: [`${base}/exemplo`] });
      } else if (b?.tipo === 'rastreio') {
        // Botão de rastreio do delivery: URL dinâmica {app}/r/{{1}} = token de rastreio.
        const base = `${this.rastreioBase()}/r`;
        out.push({ type: 'URL', text: texto || 'Acompanhar entrega', url: `${base}/{{1}}`, example: [`${base}/exemplo`] });
      } else if (b?.tipo === 'link') {
        // URL ESTÁTICA informada pelo lojista (2º botão de site). Meta 2026 exige HTTPS.
        const url = String(b?.url ?? '').trim();
        if (url) out.push({ type: 'URL', text: texto || 'Visitar site', url });
      } else if (b?.tipo === 'phone') {
        // Botão de LIGAR — número em formato internacional (+55...).
        const fone = String(b?.phone ?? '').replace(/[^\d+]/g, '');
        if (fone) out.push({ type: 'PHONE_NUMBER', text: texto || 'Ligar', phone_number: fone });
      } else if (b?.tipo === 'copy_code') {
        out.push({ type: 'COPY_CODE', example: 'PROMO10' });
      } else if (b?.tipo === 'trabalhador') {
        // A página do trabalhador (contratação, frente 3): `${APP_URL}/t/{{1}}`, com o código do link no envio.
        const base = enderecoDaPaginaDoTrabalhador();
        out.push({ type: 'URL', text: texto || 'Ver meus turnos', url: `${base}/{{1}}`, example: [`${base}/exemplo`] });
      } else if (b?.tipo === 'optout') {
        // Texto padronizado p/ o clique cair no opt-out automático do webhook.
        out.push({ type: 'QUICK_REPLY', text: 'Sair das ofertas' });
      } else {
        out.push({ type: 'QUICK_REPLY', text: texto || 'Responder' });
      }
    }
    return out.slice(0, 10);
  }

  // Upload resumable de uma imagem (URL pública) → header_handle exigido p/ criar
  // template com HEADER/carrossel de IMAGEM. Usa o App ID + token do System User.
  private async uploadMidiaHandle(imagemUrl: string): Promise<string> {
    const appId = process.env.WA_CLOUD_APP_ID ?? '';
    if (!appId) throw new BadRequestException('WA_CLOUD_APP_ID não configurado (necessário p/ enviar imagem à Meta).');
    if (!imagemUrl) throw new BadRequestException('Card sem imagem.');
    // Anti-SSRF: o endereço da imagem é um texto qualquer na API (a tela sobe para o nosso Storage) e o
    // que se baixa aqui vai para a Meta — sem a trava, a nuvem leria a rede interna e entregaria à loja.
    // Cada redirecionamento passa pela mesma trava.
    const img = await buscarUrlPublica(imagemUrl, { signal: AbortSignal.timeout(15000) }).catch(() => null);
    if (!img || !img.ok) throw new BadRequestException('Não consegui baixar a imagem do card.');
    const buf = Buffer.from(await img.arrayBuffer());
    const mime = img.headers.get('content-type') || 'image/jpeg';
    const s = await pedirAMeta(
      `${GRAPH}/${appId}/uploads?file_length=${buf.length}&file_type=${encodeURIComponent(mime)}`,
      { method: 'POST', headers: { Authorization: `Bearer ${this.token()}` } },
    ).catch(() => null);
    const sj: any = s ? await s.json().catch(() => ({})) : {};
    if (!sj?.id) throw new BadRequestException(`Falha ao abrir upload na Meta: ${JSON.stringify(sj).slice(0, 160)}`);
    const u = await pedirAMeta(`${GRAPH}/${sj.id}`, {
      method: 'POST',
      headers: { Authorization: `OAuth ${this.token()}`, file_offset: '0' },
      body: buf as any,
    }).catch(() => null);
    const uj: any = u ? await u.json().catch(() => ({})) : {};
    if (!uj?.h) throw new BadRequestException(`Falha no upload da imagem à Meta: ${JSON.stringify(uj).slice(0, 160)}`);
    return uj.h;
  }

  // Põe o botão de cupom (copy_code) à frente, preservando a ordem relativa do resto.
  // Só usado no LTO — é o layout dos exemplos oficiais da Meta (cupom no índice 0).
  private cupomPrimeiro(botoes: any[]): any[] {
    const cupom = botoes.filter((b) => b?.tipo === 'copy_code');
    return cupom.length ? [...cupom, ...botoes.filter((b) => b?.tipo !== 'copy_code')] : botoes;
  }

  // Cria/edita um template em RASCUNHO no banco (ainda não vai à Meta).
  async salvarTemplate(
    tenantId: string,
    dto: {
      id?: string;
      nome?: string;
      categoria?: string;
      idioma?: string;
      cabecalho?: string | null;
      cabecalhoFormato?: string | null; // text|image|video|document
      cabecalhoMidiaRef?: string | null;
      cabecalhoExemplo?: string | null;
      corpo?: string;
      rodape?: string | null;
      exemplo?: string[] | null;
      botoes?: any[] | null;
      formato?: string;
      cards?: any[] | null;
      ltoAtivo?: boolean;
      ltoTexto?: string | null;
      ltoHoras?: number | string | null;
    },
  ) {
    const formato = dto.formato === 'carrossel' ? 'carrossel' : 'padrao';
    const cabFmt = ['image', 'video', 'document'].includes(String(dto.cabecalhoFormato)) ? String(dto.cabecalhoFormato) : 'text';
    const corpo = String(dto.corpo ?? '').trim();
    if (corpo.length < 3) throw new BadRequestException('Corpo do modelo muito curto.');
    // O corpo de um modelo com oferta é limitado a 600 chars pela Meta (menor que o comum).
    if (!!dto.ltoAtivo && corpo.length > LTO_CORPO_MAX)
      throw new BadRequestException(
        `Com oferta por tempo limitado o corpo pode ter no máximo ${LTO_CORPO_MAX} caracteres (o seu tem ${corpo.length}).`,
      );
    if (formato === 'carrossel' && (!dto.cards || dto.cards.length < 2))
      throw new BadRequestException('Carrossel exige pelo menos 2 cards.');
    // Oferta por tempo limitado (LTO). A Meta só aceita em MARKETING, sem rodapé, sem
    // carrossel e com cabeçalho de imagem/vídeo — então as regras são travadas aqui, no
    // rascunho, para o lojista não descobrir só na recusa da Meta.
    const lto = !!dto.ltoAtivo;
    if (lto) {
      if (formato === 'carrossel')
        throw new BadRequestException('Oferta por tempo limitado não funciona com carrossel — escolha um dos dois.');
      if (['text', 'document'].includes(cabFmt) && String(dto.cabecalho ?? '').trim())
        throw new BadRequestException('Na oferta por tempo limitado o cabeçalho só pode ser imagem ou vídeo (ou nenhum).');
      if (cabFmt === 'document')
        throw new BadRequestException('Na oferta por tempo limitado o cabeçalho só pode ser imagem ou vídeo.');
    }
    // LTO é obrigatoriamente MARKETING (regra da Meta).
    const categoria = lto
      ? 'MARKETING'
      : ['UTILITY', 'AUTHENTICATION'].includes(String(dto.categoria))
        ? String(dto.categoria)
        : 'MARKETING';
    // Cabeçalho de TEXTO: só existe no modelo padrão (o carrossel nem lê este campo — se
    // ficasse resíduo aqui, a validação na submissão barraria um carrossel válido).
    // GRAVA JÁ SANITIZADO: é exatamente o texto que vai à Meta na submissão, e o envio
    // decide o parâmetro do header por ele. Guardar o cru e sanitizar só na submissão fazia
    // os dois lados divergirem (corte em 60 comia o {{1}} → 132000 em todo disparo).
    const cabCru = formato === 'padrao' && cabFmt === 'text' ? String(dto.cabecalho ?? '').trim() : '';
    if (cabCru.length > 60)
      throw new BadRequestException(`O cabeçalho deve ter até 60 caracteres (o seu tem ${cabCru.length}).`);
    const cabTexto = cabCru ? this.sanitizarCabecalho(cabCru) || null : null;
    const patch = {
      nome: this.normalizarNome(dto.nome || 'modelo'),
      categoria,
      idioma: dto.idioma || 'pt_BR',
      cabecalho: cabTexto,
      cabecalhoFormato: cabFmt === 'text' ? null : cabFmt,
      cabecalhoMidiaRef: cabFmt === 'text' ? null : (dto.cabecalhoMidiaRef?.trim() || null),
      // Exemplo do {{1}} do cabeçalho — só faz sentido se o cabeçalho de texto tem variável.
      cabecalhoExemplo: cabTexto && /\{\{\s*1\s*\}\}/.test(cabTexto) ? (dto.cabecalhoExemplo?.trim() || null) : null,
      corpo,
      // Rodapé é PROIBIDO em modelo com oferta por tempo limitado (regra da Meta).
      rodape: lto ? null : dto.rodape?.trim() || null,
      ltoAtivo: lto,
      ltoTexto: lto ? String(dto.ltoTexto ?? '').trim().slice(0, LTO_TEXTO_MAX) || 'Oferta!' : null,
      // "Válido por N horas". Vazio/zero cai no padrão (3h), conforme definido no produto.
      ltoHoras: lto
        ? Math.min(Math.max(Math.round(Number(dto.ltoHoras) || LTO_HORAS_PADRAO), 1), LTO_HORAS_MAX)
        : null,
      exemplo: dto.exemplo && dto.exemplo.length ? dto.exemplo : null,
      // No LTO a Meta escreve a regra de índice a partir do cupom ("se o template usa
      // copy_code, o índice do URL é 1") e todo exemplo oficial põe o cupom primeiro.
      // Reordenamos na GRAVAÇÃO para criação e envio lerem o mesmo array já canônico.
      botoes: dto.botoes && dto.botoes.length ? (lto ? this.cupomPrimeiro(dto.botoes) : dto.botoes) : null,
      formato,
      cards: formato === 'carrossel' && dto.cards?.length ? dto.cards : null,
      status: 'rascunho',
      atualizadoEm: new Date(),
    };
    if (dto.id) {
      const [row] = await this.db
        .update(whatsappTemplate)
        .set(patch)
        .where(and(eq(whatsappTemplate.id, dto.id), eq(whatsappTemplate.tenantId, tenantId)))
        .returning();
      return row;
    }
    const [row] = await this.db
      .insert(whatsappTemplate)
      .values({ tenantId, ...patch })
      .returning();
    return row;
  }

  // Submete o template à Meta para aprovação. Guarda o meta_id e marca 'pendente'.
  // Cabeçalho TEXT da Meta: NÃO pode ter emojis, quebras de linha, asteriscos nem
  // caracteres de formatação (*, _, ~, `) — senão a Meta recusa o modelo. Sanitiza e
  // limita a 60 chars. (Emojis no corpo são permitidos; no cabeçalho, não.)
  private sanitizarCabecalho(txt: string): string {
    return String(txt ?? '')
      .replace(/[\r\n]+/g, ' ')
      .replace(/[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{2B00}-\u{2BFF}\u{2190}-\u{21FF}\u{FE00}-\u{FE0F}\u{200D}\u{20E3}]/gu, '')
      .replace(/[*_~`]/g, '')
      .replace(/\s{2,}/g, ' ')
      .trim()
      .slice(0, 60)
      // O corte em 60 pode partir uma variável ao meio e aí a Meta recusa — tira o pedaço
      // quebrado em qualquer das formas ("{{", "{{1", "{{1}"). `[^{}]*\}?` casa no máximo UMA
      // chave de fechamento, então um `{{1}}` COMPLETO no fim não casa (sobraria um `}`) e é
      // preservado; um literal de chave simples como "{50}" também fica intacto.
      .replace(/\{\{[^{}]*\}?$/, '')
      .replace(/\{$/, '')
      .trim();
  }

  // Regras da Meta para o CABEÇALHO DE TEXTO com variável: aceita NO MÁXIMO 1 parâmetro e
  // ele tem que ser {{1}}. Quando há variável, a criação exige `example.header_text` —
  // então o exemplo passa a ser obrigatório. Devolve o erro em pt-BR, ou null se ok.
  private validarCabecalhoTemplate(txt: string | null, exemplo: string | null): string | null {
    const cab = String(txt ?? '');
    const vars = cab.match(/\{\{\s*\d+\s*\}\}/g) ?? [];
    if (!vars.length) return null;
    if (vars.length > 1)
      return 'O cabeçalho aceita no máximo 1 variável (regra da Meta) — deixe só {{1}}.';
    const unica = vars[0] ?? '';
    if (!/\{\{\s*1\s*\}\}/.test(unica))
      return `A variável do cabeçalho tem que ser {{1}} (encontrei ${unica}).`;
    if (!String(exemplo ?? '').trim())
      return 'Preencha o exemplo da variável do cabeçalho — a Meta exige um valor de exemplo para aprovar.';
    return null;
  }

  async submeterTemplate(tenantId: string, id: string) {
    const [tpl] = await this.db
      .select()
      .from(whatsappTemplate)
      .where(and(eq(whatsappTemplate.id, id), eq(whatsappTemplate.tenantId, tenantId)));
    if (!tpl) throw new NotFoundException('Modelo não encontrado.');
    // UTILIDADE (avisos de status) vive na WABA do PRINCIPAL; marketing, na do Marketing.
    const waba = await this.wabaDe(tenantId, papelDoModelo(tpl));

    // Trava as regras da Meta ANTES de enviar (evita rejeição + dá mensagem clara em pt).
    const errCorpo = this.validarCorpoTemplate(tpl.corpo, tpl.formato === 'carrossel' ? 'texto do topo' : 'corpo');
    if (errCorpo) throw new BadRequestException(errCorpo);
    if (tpl.formato === 'carrossel') {
      ((tpl.cards as any[] | null) ?? []).forEach((card, i) => {
        const e = this.validarCorpoTemplate(String(card?.corpo ?? ''), `texto do card ${i + 1}`);
        if (e) throw new BadRequestException(e);
      });
    }
    // Só valida o cabeçalho quando ele é REALMENTE usado: modelo padrão, sem oferta e com
    // cabeçalho de texto. No carrossel (e no LTO) o campo nem é lido na montagem — validá-lo
    // travava um modelo válido por causa de texto residual que a tela nem mostra mais.
    const usaCabTexto =
      tpl.formato !== 'carrossel' &&
      !tpl.ltoAtivo &&
      !['image', 'video', 'document'].includes(String(tpl.cabecalhoFormato ?? '').toLowerCase());
    if (usaCabTexto) {
      const errCab = this.validarCabecalhoTemplate(tpl.cabecalho, tpl.cabecalhoExemplo);
      if (errCab) throw new BadRequestException(errCab);
    }
    // Oferta por tempo limitado: a Meta só aceita em MARKETING e não documenta a combinação
    // com carrossel. Sem botão a oferta não tem como ser usada pelo cliente.
    if (tpl.ltoAtivo) {
      if (tpl.formato === 'carrossel')
        throw new BadRequestException('Oferta por tempo limitado não funciona com carrossel — escolha um dos dois.');
      if (tpl.categoria !== 'MARKETING')
        throw new BadRequestException('Oferta por tempo limitado só existe em modelo de Marketing (regra da Meta).');
      if (!((tpl.botoes as any[] | null) ?? []).length)
        throw new BadRequestException('Modelo com oferta precisa de pelo menos um botão (ex.: "Peça agora" ou "Copiar cupom").');
    }

    const exemploCorpo = (txt: string) => {
      const n = (String(txt ?? '').match(/\{\{\d+\}\}/g) ?? []).length;
      if (!n) return undefined;
      const ex = (tpl.exemplo as string[] | null) ?? [];
      return { body_text: [Array.from({ length: n }, (_, i) => ex[i] || 'exemplo')] };
    };
    const componentes: any[] = [];
    if (tpl.formato === 'carrossel') {
      // Balão (BODY) + CAROUSEL com os cards (cada card: imagem + corpo + botões).
      const body: any = { type: 'BODY', text: tpl.corpo };
      const exB = exemploCorpo(tpl.corpo);
      if (exB) body.example = exB;
      componentes.push(body);
      const cards = (tpl.cards as any[] | null) ?? [];
      const cardsMeta: any[] = [];
      for (const card of cards) {
        const handle = await this.uploadMidiaHandle(String(card?.imagemRef ?? ''));
        const comps: any[] = [
          { type: 'HEADER', format: 'IMAGE', example: { header_handle: [handle] } },
          { type: 'BODY', text: String(card?.corpo ?? '') },
        ];
        const btns = this.montarBotoesTemplate(card?.botoes);
        if (btns.length) comps.push({ type: 'BUTTONS', buttons: btns });
        cardsMeta.push({ components: comps });
      }
      componentes.push({ type: 'CAROUSEL', cards: cardsMeta });
    } else {
      const ehLto = !!tpl.ltoAtivo;
      // Cabeçalho: MÍDIA (imagem/vídeo/documento) via header_handle, ou TEXTO (sanitizado).
      const cabFmt = String(tpl.cabecalhoFormato ?? '').toLowerCase();
      if (['image', 'video', 'document'].includes(cabFmt) && tpl.cabecalhoMidiaRef) {
        const handle = await this.uploadMidiaHandle(String(tpl.cabecalhoMidiaRef));
        componentes.push({ type: 'HEADER', format: cabFmt.toUpperCase(), example: { header_handle: [handle] } });
      } else if (!ehLto) {
        // A Meta não aceita cabeçalho de TEXTO em modelo com oferta por tempo limitado —
        // por isso o texto só entra fora do LTO (no LTO o cabeçalho é imagem/vídeo ou nada).
        const cab = this.sanitizarCabecalho(tpl.cabecalho ?? '');
        if (cab) {
          const header: any = { type: 'HEADER', format: 'TEXT', text: cab };
          // Header com variável exige `example.header_text` — e aqui é um array SIMPLES
          // (["João"]), diferente do corpo, que é ANINHADO ([["João"]]). Trocar os dois é a
          // causa mais comum de recusa do modelo.
          if (/\{\{\s*1\s*\}\}/.test(cab))
            header.example = { header_text: [String(tpl.cabecalhoExemplo ?? '').trim() || 'exemplo'] };
          componentes.push(header);
        }
      }
      // Oferta por tempo limitado: entra ENTRE o cabeçalho e o corpo (ordem do exemplo
      // oficial da Meta). has_expiration = true para o contador aparecer na mensagem.
      if (ehLto)
        componentes.push({
          type: 'LIMITED_TIME_OFFER',
          limited_time_offer: {
            text: String(tpl.ltoTexto ?? '').trim().slice(0, LTO_TEXTO_MAX) || 'Oferta!',
            has_expiration: true,
          },
        });
      const body: any = { type: 'BODY', text: tpl.corpo };
      const exB = exemploCorpo(tpl.corpo);
      if (exB) body.example = exB;
      componentes.push(body);
      // FOOTER é proibido em modelo com oferta por tempo limitado (regra da Meta).
      if (tpl.rodape && !ehLto) componentes.push({ type: 'FOOTER', text: tpl.rodape });
      const btns = this.montarBotoesTemplate(tpl.botoes as any[]);
      if (btns.length) componentes.push({ type: 'BUTTONS', buttons: btns });
    }

    const res = await pedirAMeta(`${GRAPH}/${waba}/message_templates`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${this.token()}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: tpl.nome, language: tpl.idioma, category: tpl.categoria, components: componentes }),
    }).catch(() => null);
    const json: any = res ? await res.json().catch(() => ({})) : {};
    if (!res || !res.ok) {
      const msg = json?.error?.error_user_msg || json?.error?.message || 'falha ao submeter';
      await this.db
        .update(whatsappTemplate)
        .set({ status: 'rejeitado', motivoRejeicao: String(msg).slice(0, 300), atualizadoEm: new Date() })
        .where(eq(whatsappTemplate.id, id));
      throw new BadRequestException(`Meta recusou o modelo: ${String(msg).slice(0, 220)}`);
    }
    const [row] = await this.db
      .update(whatsappTemplate)
      .set({ status: 'pendente', metaId: json?.id ?? null, motivoRejeicao: null, atualizadoEm: new Date() })
      .where(eq(whatsappTemplate.id, id))
      .returning();
    return row;
  }

  // Sincroniza o STATUS dos templates com a Meta (aprovado/rejeitado/pausado) — cada modelo na conta do número que o
  // ENVIA (`modelos-por-conta.ts`, ERR-458): o aviso na do principal, a campanha na do marketing. A categoria é a que a
  // Meta DEU (ela reclassifica: o aviso do cashback pedido como utilidade pode voltar como marketing — Onda 3, decisão 5).
  // O que não está na conta que envia volta a rascunho (a Meta o recusaria com #132001).
  async sincronizarTemplates(tenantId: string) {
    const locais = await this.templatesLocais(tenantId);
    const wabaDoPapel = new Map<PapelDoNumero, string>();
    for (const papel of ['principal', 'marketing'] as const) {
      try {
        wabaDoPapel.set(papel, await this.wabaDe(tenantId, papel));
      } catch {
        /* sem conta neste papel: os modelos dele não mudam */
      }
    }
    if (!wabaDoPapel.size) throw new BadRequestException('Conta do WhatsApp Business (WABA) não vinculada a esta loja.');
    // Uma leitura por conta (as duas podem ser a mesma); a que falhar não muda os modelos dela.
    const lidas = new Map<string, any[] | null>();
    let erro: unknown = null;
    for (const waba of new Set(wabaDoPapel.values())) {
      try {
        lidas.set(waba, await this.listarTemplates(tenantId, waba));
      } catch (e) {
        erro = e;
        lidas.set(waba, null);
      }
    }
    if ([...lidas.values()].every((l) => l === null)) throw erro;
    const remotosPorPapel: Partial<Record<PapelDoNumero, any[] | null>> = {};
    for (const [papel, waba] of wabaDoPapel) remotosPorPapel[papel] = lidas.get(waba) ?? null;
    for (const m of decidirSincronizacao(locais as any[], remotosPorPapel)) {
      await this.db
        .update(whatsappTemplate)
        .set({ ...(m.status ? { status: m.status } : {}), ...(m.categoria ? { categoria: m.categoria } : {}), atualizadoEm: new Date() })
        .where(eq(whatsappTemplate.id, m.id));
    }
    return this.templatesLocais(tenantId);
  }

  async removerTemplate(tenantId: string, id: string) {
    await this.db
      .delete(whatsappTemplate)
      .where(and(eq(whatsappTemplate.id, id), eq(whatsappTemplate.tenantId, tenantId)));
    return { ok: true };
  }

  // Semeia a BIBLIOTECA REGEM na WABA da loja: cria (se não existir) e submete cada
  // modelo base. Best-effort por item — um falho não impede os outros. Usado no
  // onboarding (Embedded Signup) e no botão "Reenviar modelos da Regem".
  // Desempenho dos modelos na Meta (Template Analytics API): enviados/entregues/lidos/
  // cliques (por botão) + custo, por período. Traz pro Regem o que hoje só se vê no Meta
  // Business. Best-effort: se a Meta falhar/estiver sem dados, devolve vazio (a UI degrada).
  async templateAnalytics(
    tenantId: string,
    opts: { desde?: string; ate?: string; templateIds?: string[] } = {},
  ): Promise<{ porTemplate: Record<string, any>; periodo: { desde: string; ate: string } }> {
    const hoje = new Date();
    const ate = opts.ate ? new Date(opts.ate) : hoje;
    const desde = opts.desde ? new Date(opts.desde) : new Date(hoje.getTime() - 30 * 86400000);
    const periodo = { desde: desde.toISOString().slice(0, 10), ate: ate.toISOString().slice(0, 10) };
    const vazio = { porTemplate: {} as Record<string, any>, periodo };
    let waba: string;
    try {
      waba = await this.wabaDe(tenantId);
    } catch {
      return vazio;
    }
    // Mapa metaId → nome (só os que já têm metaId, ou seja, foram submetidos).
    const locais = await this.db
      .select({ nome: whatsappTemplate.nome, metaId: whatsappTemplate.metaId })
      .from(whatsappTemplate)
      .where(eq(whatsappTemplate.tenantId, tenantId));
    const nomePorMeta = new Map<string, string>();
    for (const l of locais) if (l.metaId) nomePorMeta.set(String(l.metaId), l.nome);
    let metaIds = (opts.templateIds ?? []).filter(Boolean);
    if (!metaIds.length) metaIds = [...nomePorMeta.keys()];
    metaIds = metaIds.slice(0, 10); // limite da Meta
    if (!metaIds.length) return vazio;
    // Habilita insights na WABA (idempotente, best-effort — exigido antes de consultar).
    await pedirAMeta(`${GRAPH}/${waba}?is_enabled_for_insights=true`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${this.token()}` },
    }).catch(() => null);
    const start = Math.floor(desde.getTime() / 1000);
    const end = Math.floor(ate.getTime() / 1000);
    const ids = encodeURIComponent(JSON.stringify(metaIds));
    const mts = encodeURIComponent(JSON.stringify(['SENT', 'DELIVERED', 'READ', 'CLICKED', 'COST']));
    const url = `${GRAPH}/${waba}/template_analytics?start=${start}&end=${end}&granularity=DAILY&template_ids=${ids}&metric_types=${mts}`;
    const res = await pedirAMeta(url, { headers: { Authorization: `Bearer ${this.token()}` } }).catch(() => null);
    if (!res || !res.ok) return vazio;
    const json: any = await res.json().catch(() => ({}));
    const porTemplate: Record<string, any> = {};
    for (const bloco of json?.data ?? []) {
      for (const dp of bloco?.data_points ?? []) {
        const nome = nomePorMeta.get(String(dp.template_id)) ?? String(dp.template_id);
        const acc = porTemplate[nome] ?? { enviados: 0, entregues: 0, lidos: 0, cliques: 0, custo: 0 };
        acc.enviados += Number(dp.sent) || 0;
        acc.entregues += Number(dp.delivered) || 0;
        acc.lidos += Number(dp.read) || 0;
        for (const c of dp.clicked ?? []) acc.cliques += Number(c.count) || 0;
        for (const c of dp.cost ?? []) if (c?.type === 'amount_spent') acc.custo += Number(c.value) || 0;
        porTemplate[nome] = acc;
      }
    }
    return { porTemplate, periodo };
  }

  /**
   * O modelo da biblioteca que já existe no Regem: em RASCUNHO, envia para aprovação (vai à conta do número que o envia —
   * `papelDoModelo`); com qualquer outro status, pula. Depois do ERR-458, rascunho também é "não está na conta que
   * envia": sem isto, "Modelos de utilidade" dizia "nada a enviar" com 7 avisos fora da conta do principal (13/11).
   */
  private async enviarSeRascunho(tenantId: string, nome: string, ja: { id: string; status: string | null }) {
    if (ja.status !== 'rascunho') return { nome, status: ja.status, pulado: true };
    await this.submeterTemplate(tenantId, ja.id);
    return { nome, status: 'pendente', novo: true, reenviado: true };
  }

  async seedModelosRegem(tenantId: string) {
    const resultados: any[] = [];
    // Identificação da loja p/ os textos (Configurações → Loja): nome público + cidade.
    const [cfgLoja] = await this.db
      .select({ nomePublico: cardapioConfig.nomePublico, cidade: cardapioConfig.endCidade })
      .from(cardapioConfig)
      .where(eq(cardapioConfig.tenantId, tenantId));
    const [emp] = await this.db.select({ nome: empresa.nome }).from(empresa).where(eq(empresa.id, tenantId));
    const loja = String(cfgLoja?.nomePublico || emp?.nome || 'nossa loja').trim();
    const cidade = String(cfgLoja?.cidade || '').trim();
    for (const base of CATALOGO_REGEM) {
      try {
        const [ja] = await this.db
          .select({ id: whatsappTemplate.id, status: whatsappTemplate.status })
          .from(whatsappTemplate)
          .where(
            and(eq(whatsappTemplate.tenantId, tenantId), eq(whatsappTemplate.nome, base.nome), eq(whatsappTemplate.idioma, 'pt_BR')),
          );
        // Já existe e foi pedido (em análise, aprovado, REJEITADO, pausado) → NÃO reenvia. Reenviar um rejeitado
        // idêntico só toma outra reprovação; o reenvio de um rejeitado é MANUAL por modelo (o lojista edita e clica
        // "enviar p/ aprovação"). Em RASCUNHO (nunca saiu, ou não está na conta que envia — ERR-458), envia o MESMO.
        // O seed só cria/envia o que falta → é seguro clicar/rodar de novo (não duplica nem reenvia o que já foi).
        if (ja) {
          resultados.push(await this.enviarSeRascunho(tenantId, base.nome, ja));
          continue;
        }
        const [row] = await this.db
          .insert(whatsappTemplate)
          .values({
            tenantId,
            nome: base.nome,
            categoria: 'MARKETING',
            idioma: 'pt_BR',
            cabecalho: identificarLoja(base.cabecalho, loja, cidade),
            corpo: identificarLoja(base.corpo, loja, cidade),
            botoes: base.botoes,
            formato: 'padrao',
            status: 'rascunho',
          })
          .returning();
        await this.submeterTemplate(tenantId, row.id);
        resultados.push({ nome: base.nome, status: 'pendente', novo: true });
      } catch (e: any) {
        resultados.push({ nome: base.nome, erro: String(e?.message ?? e).slice(0, 160) });
      }
    }
    return { total: CATALOGO_REGEM.length, resultados };
  }

  // Semeia a biblioteca de UTILIDADE (avisos de status) na WABA do PRINCIPAL. Mesma
  // disciplina do seed de marketing: cria só o que não existe (idempotente, seguro
  // rodar de novo) e submete cada um. Chamado quando o PRINCIPAL conecta na API oficial.
  async seedUtilidade(tenantId: string) {
    const resultados: any[] = [];
    const [cfgLoja] = await this.db
      .select({ nomePublico: cardapioConfig.nomePublico, cidade: cardapioConfig.endCidade })
      .from(cardapioConfig)
      .where(eq(cardapioConfig.tenantId, tenantId));
    const [emp] = await this.db.select({ nome: empresa.nome }).from(empresa).where(eq(empresa.id, tenantId));
    const loja = String(cfgLoja?.nomePublico || emp?.nome || 'nossa loja').trim();
    const cidade = String(cfgLoja?.cidade || '').trim();
    for (const base of CATALOGO_UTILIDADE) {
      try {
        const [ja] = await this.db
          .select({ id: whatsappTemplate.id, status: whatsappTemplate.status })
          .from(whatsappTemplate)
          .where(
            and(eq(whatsappTemplate.tenantId, tenantId), eq(whatsappTemplate.nome, base.nome), eq(whatsappTemplate.idioma, 'pt_BR')),
          );
        // Já pedido: pula; em RASCUNHO (nunca saiu, ou não está na conta do principal — ERR-458): envia o mesmo.
        if (ja) {
          resultados.push(await this.enviarSeRascunho(tenantId, base.nome, ja));
          continue;
        }
        const [row] = await this.db
          .insert(whatsappTemplate)
          .values({
            tenantId,
            nome: base.nome,
            categoria: 'UTILITY',
            idioma: 'pt_BR',
            evento: base.evento,
            cabecalho: identificarLoja(base.cabecalho, loja, cidade),
            corpo: identificarLoja(base.corpo, loja, cidade),
            exemplo: base.exemplo ?? null,
            botoes: base.botoes.length ? base.botoes : null,
            formato: 'padrao',
            status: 'rascunho',
          })
          .returning();
        await this.submeterTemplate(tenantId, row.id);
        resultados.push({ nome: base.nome, status: 'pendente', novo: true });
      } catch (e: any) {
        resultados.push({ nome: base.nome, erro: String(e?.message ?? e).slice(0, 160) });
      }
    }
    return { total: CATALOGO_UTILIDADE.length, resultados };
  }

  /**
   * UM modelo de utilidade do catálogo (contratação, frente 3: o `turno_disponivel` na 1ª oferta da loja que já semeou antes
   * dele existir). Cria e manda à Meta só o que falta ou ficou em rascunho; o que já foi pedido não é reenviado. Devolve o
   * status local. Lança na falha (quem chama no caminho da tela segura).
   */
  async garantirModeloUtilidade(tenantId: string, nome: string): Promise<string> {
    const base = CATALOGO_UTILIDADE.find((m) => m.nome === nome);
    if (!base) throw new BadRequestException('Modelo de utilidade desconhecido.');
    const [ja] = await this.db
      .select({ id: whatsappTemplate.id, status: whatsappTemplate.status })
      .from(whatsappTemplate)
      .where(and(eq(whatsappTemplate.tenantId, tenantId), eq(whatsappTemplate.nome, base.nome), eq(whatsappTemplate.idioma, 'pt_BR')));
    if (ja && ja.status !== 'rascunho') return String(ja.status);
    let id = ja?.id;
    if (!id) {
      const [cfgLoja] = await this.db
        .select({ nomePublico: cardapioConfig.nomePublico, cidade: cardapioConfig.endCidade })
        .from(cardapioConfig)
        .where(eq(cardapioConfig.tenantId, tenantId));
      const [emp] = await this.db.select({ nome: empresa.nome }).from(empresa).where(eq(empresa.id, tenantId));
      const loja = String(cfgLoja?.nomePublico || emp?.nome || 'nossa loja').trim();
      const cidade = String(cfgLoja?.cidade || '').trim();
      const [row] = await this.db
        .insert(whatsappTemplate)
        .values({
          tenantId,
          nome: base.nome,
          categoria: 'UTILITY',
          idioma: 'pt_BR',
          evento: base.evento,
          cabecalho: identificarLoja(base.cabecalho, loja, cidade),
          corpo: identificarLoja(base.corpo, loja, cidade),
          exemplo: base.exemplo ?? null,
          botoes: base.botoes.length ? base.botoes : null,
          formato: 'padrao',
          status: 'rascunho',
        })
        .returning({ id: whatsappTemplate.id });
      id = row.id;
    }
    await this.submeterTemplate(tenantId, id!);
    return 'pendente';
  }

  /**
   * Manda à Meta o modelo de uma AUTOMÁTICA (Onda 3) — o botão "Enviar à Meta" da aba Automáticas. Cria do catálogo se
   * não existe e submete; o que já foi pedido (em análise, aprovado, recusado, pausado) NÃO é reenviado — recusado se
   * corrige em Marketing › Modelos, como os outros. Devolve o status local.
   */
  async garantirModeloRelacionamento(tenantId: string, nome: string): Promise<string> {
    const base = CATALOGO_RELACIONAMENTO.find((m) => m.nome === nome);
    if (!base) throw new BadRequestException('Modelo de automática desconhecido.');
    const [ja] = await this.db
      .select({ id: whatsappTemplate.id, status: whatsappTemplate.status })
      .from(whatsappTemplate)
      .where(and(eq(whatsappTemplate.tenantId, tenantId), eq(whatsappTemplate.nome, base.nome), eq(whatsappTemplate.idioma, 'pt_BR')));
    if (ja && ja.status !== 'rascunho') return String(ja.status);
    let id = ja?.id;
    if (!id) {
      const [cfgLoja] = await this.db
        .select({ nomePublico: cardapioConfig.nomePublico, cidade: cardapioConfig.endCidade })
        .from(cardapioConfig)
        .where(eq(cardapioConfig.tenantId, tenantId));
      const [emp] = await this.db.select({ nome: empresa.nome }).from(empresa).where(eq(empresa.id, tenantId));
      const loja = String(cfgLoja?.nomePublico || emp?.nome || 'nossa loja').trim();
      const [row] = await this.db
        .insert(whatsappTemplate)
        .values({
          tenantId,
          nome: base.nome,
          categoria: base.categoria,
          idioma: 'pt_BR',
          cabecalho: identificarLoja(base.cabecalho, loja, ''),
          corpo: identificarLoja(base.corpo, loja, ''),
          rodape: base.rodape,
          exemplo: base.exemplo,
          botoes: base.botoes,
          formato: 'padrao',
          status: 'rascunho',
        })
        .returning({ id: whatsappTemplate.id });
      id = row.id;
    }
    await this.submeterTemplate(tenantId, id);
    return 'pendente';
  }

  /**
   * Status e categoria de UM modelo, lidos na Meta e gravados no local — SÓ na conta do número que o envia (o aviso na do
   * principal, a campanha na do marketing — ERR-458: achar o mesmo nome na outra conta dava "aprovado" a um modelo que o
   * envio recusava). Best-effort: sem resposta, fica o que estava.
   */
  async atualizarModelo(tenantId: string, nome: string): Promise<void> {
    const [l] = await this.db
      .select()
      .from(whatsappTemplate)
      .where(and(eq(whatsappTemplate.tenantId, tenantId), eq(whatsappTemplate.nome, nome), eq(whatsappTemplate.idioma, 'pt_BR')));
    if (!l) return;
    const wabas = new Set<string>();
    try {
      wabas.add(await this.wabaDe(tenantId, papelDoModelo(l)));
    } catch {
      /* sem conta para o papel do modelo */
    }
    const de = STATUS_DA_META;
    for (const waba of wabas) {
      const res = await pedirAMeta(
        `${GRAPH}/${waba}/message_templates?name=${encodeURIComponent(nome)}&fields=name,status,category,language,rejected_reason&limit=10`,
        { headers: { Authorization: `Bearer ${this.token()}` } },
      ).catch(() => null);
      if (!res || !res.ok) continue;
      const json: any = await res.json().catch(() => ({}));
      const t = (json?.data ?? []).find((x: any) => x?.name === nome && x?.language === 'pt_BR');
      if (!t) continue;
      const status = de[String(t.status)] ?? l.status;
      const categoria = ['MARKETING', 'UTILITY', 'AUTHENTICATION'].includes(String(t.category)) ? String(t.category) : l.categoria;
      const motivo = status === 'rejeitado' ? String(t.rejected_reason ?? '').slice(0, 300) || null : null;
      if (status !== l.status || categoria !== l.categoria || motivo !== l.motivoRejeicao)
        await this.db
          .update(whatsappTemplate)
          .set({ status, categoria, motivoRejeicao: motivo, atualizadoEm: new Date() })
          .where(eq(whatsappTemplate.id, l.id));
      return;
    }
  }

  // App ID + Configuration ID do Embedded Signup (do env) para o front montar o popup.
  // Não são segredos (aparecem no JS do cliente de qualquer forma).
  embeddedConfig() {
    return {
      appId: process.env.WA_CLOUD_APP_ID ?? '',
      configId: process.env.WA_CLOUD_CONFIG_ID ?? '',
      graphVersion: 'v25.0',
    };
  }

  // ===== Retenção do histórico de conversas (item 11, mig 234) =====
  // wa_retencao_dias: 0/null = manter tudo; N = manter só os últimos N dias.
  async historicoConfig(tenantId: string) {
    const [cfg] = await this.db
      .select({ retencaoDias: cardapioConfig.waRetencaoDias })
      .from(cardapioConfig)
      .where(eq(cardapioConfig.tenantId, tenantId))
      .limit(1);
    return { retencaoDias: Number(cfg?.retencaoDias) || 0 };
  }

  async salvarHistoricoConfig(tenantId: string, retencaoDias: number) {
    const v = Math.max(0, Math.floor(Number(retencaoDias) || 0));
    await this.db
      .update(cardapioConfig)
      .set({ waRetencaoDias: v || null, updatedAt: new Date() })
      .where(eq(cardapioConfig.tenantId, tenantId));
    return { ok: true, retencaoDias: v };
  }

  // Expurgo do histórico Cloud conforme a retenção de cada loja (só nuvem). A cada 6h
  // apaga whatsapp_mensagem além do prazo (wa_retencao_dias > 0). Best-effort. A de um "passei mal" aberto espera o caso fechar.
  // Na mesma volta, as marcas da fala do robô com mais de 30 dias (mig 385 — Evolution e API oficial; nunca rejeita).
  @Interval(6 * 60 * 60 * 1000)
  async expurgarHistorico() {
    if (ehServidorLocal()) return; // era `EDGE_MODE === '1'` — nunca verdadeiro (o instalador grava 'true')
    try {
      await this.db.execute(sql`
        delete from whatsapp_mensagem m
        using cardapio_config c
        where c.tenant_id = m.tenant_id
          and coalesce(c.wa_retencao_dias, 0) > 0
          and m.criado_em < now() - (c.wa_retencao_dias || ' days')::interval
          ${sqlForaDaConversaDoCaso({ tenant: sql`m.tenant_id`, telefone: sql`m.telefone`, em: sql`m.criado_em` })}`);
    } catch {
      /* expurgo best-effort */
    }
    await limparMarcasDoRobo(this.db, this.logger);
  }

  // ===== Embedded Signup (Fase 3 frente 2) — cada loja conecta o PRÓPRIO WABA =====
  // O popup da Meta devolve (no front) o `code` + o phone_number_id + o WABA da loja.
  // Aqui a gente: (1) troca o code por token (confirma o vínculo), (2) assina nosso app
  // na WABA da loja (p/ os webhooks fluírem), (3) grava phone_id/WABA no modelo. A
  // COBRANÇA fica na conta do próprio lojista (ele cadastra o meio de pagamento no fluxo).
  // Coexistência: o número já está registrado (roda no app WhatsApp Business do lojista),
  // então o evento devolve só o WABA — buscamos o phone_number_id na própria conta: o que está
  // no aplicativo (`is_on_biz_app`), nunca "o primeiro" de uma conta com vários (`coexistencia-meta.ts`).
  private async numeroDaWaba(wabaId: string, coexistencia: boolean): Promise<string> {
    const res = await pedirAMeta(`${GRAPH}/${wabaId}/phone_numbers?fields=id,display_phone_number,is_on_biz_app,platform_type`, {
      headers: { Authorization: `Bearer ${this.token()}` },
    }).catch(() => null);
    if (!res || !res.ok) return '';
    const j: any = await res.json().catch(() => ({}));
    return escolherNumeroDaWaba(Array.isArray(j?.data) ? j.data : [], coexistencia);
  }

  async finalizarEmbeddedSignup(
    tenantId: string,
    dto: { code?: string; phoneNumberId?: string; wabaId?: string; papel?: string; coexistence?: boolean },
  ) {
    const papel = dto.papel === 'marketing' ? 'marketing' : 'principal';
    let phoneId = String(dto.phoneNumberId ?? '').trim();
    const wabaId = String(dto.wabaId ?? '').trim();
    if (!wabaId)
      throw new BadRequestException('O cadastro não concluiu (faltou a conta WABA).');
    // No fluxo de COEXISTÊNCIA o evento não traz o phone_number_id — resolve pela WABA.
    if (!phoneId) {
      phoneId = await this.numeroDaWaba(wabaId, !!dto.coexistence);
      if (!phoneId)
        throw new BadRequestException(
          dto.coexistence
            ? 'O cadastro não concluiu: não achei, na conta da Meta, o número que está no WhatsApp Business do celular. Tente conectar de novo.'
            : 'O cadastro não concluiu (não encontrei o número na conta WABA).',
        );
    }
    // O número do Mister é da distribuição: nenhuma loja o conecta como dela.
    await this.recusarNumeroDoMister(phoneId);

    // 1) Troca o code por token — confirma o vínculo. best-effort (não bloqueia).
    const appId = process.env.WA_CLOUD_APP_ID ?? '';
    const appSecret = process.env.WA_CLOUD_APP_SECRET ?? '';
    if (dto.code && appId && appSecret) {
      await pedirAMeta(
        `${GRAPH}/oauth/access_token?client_id=${appId}&client_secret=${appSecret}&code=${encodeURIComponent(dto.code)}`,
      ).catch(() => null);
    }

    // 2) Assina o nosso app na WABA da loja (System User token) — sem isso os webhooks
    // da loja não chegam na nossa URL de callback.
    await pedirAMeta(`${GRAPH}/${wabaId}/subscribed_apps`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${this.token()}` },
    }).catch(() => null);

    // 3) Número de exibição (best-effort).
    let numero: string | null = null;
    try {
      const v: any = await this.verificarNumero(phoneId);
      numero = v?.numero ?? null;
    } catch {
      /* segue sem o número de exibição */
    }

    // 4) Grava no modelo (papel/cloud). No PRINCIPAL espelha em cardapio_config (webhook/
    // envio legado leem de lá) e semeia a biblioteca. No MARKETING grava só a linha do
    // papel (não mexe no provedor da loja nem no atendimento).
    const [ex] = await this.db
      .select({ id: whatsappNumero.id })
      .from(whatsappNumero)
      .where(
        and(eq(whatsappNumero.tenantId, tenantId), eq(whatsappNumero.papel, papel), isNull(whatsappNumero.unidadeId)),
      );
    const patch: any = { provedor: 'cloud', phoneId, wabaId, numero, status: 'conectado', atualizadoEm: new Date() };
    if (ex) await this.db.update(whatsappNumero).set(patch).where(eq(whatsappNumero.id, ex.id));
    else await this.db.insert(whatsappNumero).values({ tenantId, papel, ...patch });

    if (papel === 'principal') {
      const [cfg] = await this.db.select().from(cardapioConfig).where(eq(cardapioConfig.tenantId, tenantId));
      if (cfg)
        await this.db
          .update(cardapioConfig)
          .set({ provedor: 'cloud', waCloudPhoneId: phoneId, waCloudWabaId: wabaId, waCloudNumero: numero, updatedAt: new Date() })
          .where(eq(cardapioConfig.id, cfg.id));
    }
    // Semeia a biblioteca certa na WABA recém-conectada, conforme o papel: MARKETING →
    // catálogo de ofertas; PRINCIPAL → catálogo de UTILIDADE (avisos de status do pedido).
    // Idempotente + 2º plano (não bloqueia o retorno do onboarding).
    if (papel === 'principal') void this.seedUtilidade(tenantId).catch(() => {});
    else void this.seedModelosRegem(tenantId).catch(() => {});

    // 5) COEXISTÊNCIA: a Meta exige o pedido da cópia dos dados do aplicativo em até 24 horas — sem ele, ela desfaz a
    // conexão (12/11/2026: o Regem nunca pedia; o histórico do número principal só chega por este pedido). O resultado
    // vai à tela e ao log (V37): recusado, o dono conecta de novo dentro do prazo.
    let copia: ResultadoDaCopia | null = null;
    if (dto.coexistence) {
      copia = await pedirCopiaDoApp({ graph: GRAPH, phoneNumberId: phoneId, token: this.token() });
      if (copia.pedida) this.logger.log(`coexistência: cópia dos dados do aplicativo pedida à Meta (loja ${tenantId}, ${papel}).`);
      else this.logger.warn(`coexistência: a Meta recusou o pedido da cópia (loja ${tenantId}, ${papel}) — ${copia.motivo}`);
    }

    return {
      ok: true,
      papel,
      phoneNumberId: phoneId,
      wabaId,
      numero,
      coexistence: !!dto.coexistence,
      copia: copia ? (copia.pedida ? 'pedida' : 'recusada') : null,
      motivoCopia: copia && !copia.pedida ? copia.motivo : null,
    };
  }

  // ===== Registro do número na Cloud API (ativa o ENVIO) =====
  // Sem registrar, a Meta recusa o envio com 133010 "Account not registered". O PIN é a
  // verificação em duas etapas: se o número NÃO tem 2FA, este PIN passa a valer; se JÁ
  // tem, precisa ser o mesmo (senão a Meta recusa e o dono informa o PIN dele).
  async registrarNumeroCloud(phoneNumberId: string, pin: string): Promise<{ ok: true }> {
    const id = String(phoneNumberId ?? '').trim();
    if (!/^[0-9]{5,32}$/.test(id)) throw new BadRequestException('Phone Number ID inválido.');
    const p = String(pin ?? '').replace(/\D/g, '');
    if (p.length !== 6) throw new BadRequestException('O PIN de registro precisa ter 6 dígitos.');
    const res = await pedirAMeta(`${GRAPH}/${id}/register`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${this.token()}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ messaging_product: 'whatsapp', pin: p }),
    }).catch(() => null);
    const j: any = res ? await res.json().catch(() => ({})) : {};
    if (!res || !res.ok) {
      const msg = j?.error?.error_user_msg || j?.error?.message || 'falha ao registrar';
      throw new BadRequestException(`Não consegui registrar o número na Meta: ${String(msg).slice(0, 220)}`);
    }
    return { ok: true };
  }

  // Resolve o phone_number_id do papel (cloud) e registra. papel 'principal' cai no
  // cardapio_config quando a linha do papel não tem o phone_id.
  async registrarNumeroPapel(tenantId: string, papel: string, pin: string) {
    const pl = papel === 'marketing' ? 'marketing' : 'principal';
    const [row] = await this.db
      .select({ phoneId: whatsappNumero.phoneId })
      .from(whatsappNumero)
      .where(and(eq(whatsappNumero.tenantId, tenantId), eq(whatsappNumero.papel, pl), eq(whatsappNumero.provedor, 'cloud'), isNull(whatsappNumero.unidadeId)));
    let phoneId = row?.phoneId ?? '';
    if (!phoneId && pl === 'principal') {
      const [cfg] = await this.db
        .select({ p: cardapioConfig.waCloudPhoneId })
        .from(cardapioConfig)
        .where(eq(cardapioConfig.tenantId, tenantId));
      phoneId = cfg?.p ?? '';
    }
    if (!phoneId) throw new BadRequestException('Este papel não tem número da API oficial vinculado.');
    return this.registrarNumeroCloud(phoneId, pin);
  }

  // ===== Limite de envio (messaging limit tier) =====
  // Quantas conversas INICIADAS pela empresa a loja pode abrir por 24h. Começa em 250 e
  // sobe com verificação + nome aprovado + qualidade + volume (desde out/2025 é por
  // Business Portfolio). Lido direto da Meta — o lojista não precisa abrir o Business Suite.
  // O campo antigo messaging_limit_tier foi descontinuado → usa whatsapp_business_manager_messaging_limit.
  // Degraus de hoje: TIER_250 → TIER_2K → TIER_10K → TIER_100K → TIER_UNLIMITED. TIER_50 e
  // TIER_NOT_SET seguem no enum (número restrito / que nunca enviou); só o TIER_1K saiu — a
  // Meta trocou o 1º degrau de 1.000 p/ 2.000. NÃO usa lista fixa de cases: era o
  // que prendia a loja em 250 quando a Meta liberava 2.000 — o degrau novo não casava em
  // nenhum case, caía no default e o chamador voltava pro cache velho. Agora lê o NÚMERO do
  // próprio nome do tier (TIER_2K → 2000), então degrau novo funciona sem mexer no código.
  // Devolve: number = teto | 'ilimitado' | null = NÃO RECONHECIDO (aí o chamador usa cache).
  // A conta mora em `limite-meta.ts` (a mesma régua serve ao número do Mister — mig 417).
  private static tierParaNumero(tier: string | null): number | 'ilimitado' | null {
    return tierParaNumero(tier);
  }

  private async phoneIdParaLimite(tenantId: string): Promise<string> {
    const nums = await this.db
      .select({ papel: whatsappNumero.papel, phoneId: whatsappNumero.phoneId })
      .from(whatsappNumero)
      .where(and(eq(whatsappNumero.tenantId, tenantId), eq(whatsappNumero.provedor, 'cloud'), isNull(whatsappNumero.unidadeId)));
    const mkt = nums.find((n) => n.papel === 'marketing' && n.phoneId)?.phoneId;
    const prin = nums.find((n) => n.papel === 'principal' && n.phoneId)?.phoneId;
    if (mkt || prin) return (mkt || prin) as string;
    const [cfg] = await this.db
      .select({ p: cardapioConfig.waCloudPhoneId })
      .from(cardapioConfig)
      .where(eq(cardapioConfig.tenantId, tenantId));
    return cfg?.p ?? '';
  }

  async limiteEnvio(tenantId: string): Promise<{
    conectado: boolean;
    tier: string | null;
    limite: number | null; // teto por 24h; null = sem teto conhecido
    ilimitado: boolean; // true = a Meta liberou sem teto (não confundir com desconhecido)
    usadoHoje: number;
    qualidade: string | null;
  }> {
    const phoneId = await this.phoneIdParaLimite(tenantId);
    // Conversas iniciadas por nós nas últimas 24h (aproxima o "usado hoje"): nº de
    // clientes DISTINTOS que receberam um template de saída. Atendimento não conta.
    const usoq: any = await this.db.execute(sql`
      select count(distinct telefone)::int as n from whatsapp_mensagem
      where tenant_id = ${tenantId} and direcao = 'saida' and tipo = 'template'
        and criado_em > now() - interval '24 hours'`);
    const usadoHoje = Number((usoq.rows ?? usoq)[0]?.n ?? 0);
    // Cache do webhook business_capability_update — fallback quando a leitura ao vivo falha.
    const [cfgCache] = await this.db
      .select({ cache: cardapioConfig.waMsgLimit })
      .from(cardapioConfig)
      .where(eq(cardapioConfig.tenantId, tenantId));
    // -1 no cache = a Meta já avisou (webhook) que a loja está SEM TETO.
    const cacheBruto = cfgCache?.cache ?? null;
    const cacheIlimitado = cacheBruto === -1;
    const cache = cacheIlimitado ? null : cacheBruto;
    if (!phoneId) return { conectado: false, tier: null, limite: cache, ilimitado: cacheIlimitado, usadoHoje, qualidade: null };
    const res = await pedirAMeta(
      `${GRAPH}/${phoneId}?fields=display_phone_number,quality_rating,whatsapp_business_manager_messaging_limit`,
      { headers: { Authorization: `Bearer ${this.token()}` } },
    ).catch(() => null);
    if (!res || !res.ok) {
      // Sem a leitura ao vivo o lojista fica com o cache e não sabe por quê — loga o motivo.
      const corpo = res ? await res.text().catch(() => '') : 'sem resposta';
      this.logger.warn(`limite de envio: falha ao ler da Meta (${res?.status ?? '-'}) ${String(corpo).slice(0, 160)}`);
      return { conectado: true, tier: null, limite: cache, ilimitado: cacheIlimitado, usadoHoje, qualidade: null };
    }
    const j: any = await res.json().catch(() => ({}));
    const tier = j?.whatsapp_business_manager_messaging_limit ?? null;
    const lido = WhatsappCloudService.tierParaNumero(tier);
    // Tier que não sabemos ler: NÃO some em silêncio (foi assim que o 2.000 ficou preso em
    // 250). Loga o valor cru p/ a gente reconhecer o degrau novo na hora.
    // TIER_NOT_SET é esperado (número que ainda não enviou nada) — não vira ruído no log.
    if (tier && lido === null && String(tier).toUpperCase() !== 'TIER_NOT_SET')
      this.logger.warn(`limite de envio: tier '${tier}' não reconhecido (phone=${phoneId}) — mantendo cache ${cache ?? 'vazio'}`);
    const ilimitado = lido === 'ilimitado' || (lido === null && cacheIlimitado);
    const limite = ilimitado ? null : ((lido as number | null) ?? cache);
    // Mantém o cache quente com o valor ao vivo (o webhook também atualiza).
    if (limite != null && limite !== cache) {
      await this.db
        .update(cardapioConfig)
        .set({ waMsgLimit: limite, waMsgLimitEm: new Date() })
        .where(eq(cardapioConfig.tenantId, tenantId))
        .catch(() => {});
    }
    return {
      conectado: true,
      tier,
      limite,
      ilimitado,
      usadoHoje,
      qualidade: j?.quality_rating ?? null,
    };
  }

  // Cacheia o novo limite (webhook business_capability_update). Resolve a loja pelo
  // phone_number_id (se veio) ou pela WABA (entry.id). Best-effort — nunca derruba o webhook.
  // 'ilimitado' é guardado como -1 (a coluna é inteira) — assim o cache distingue "sem teto"
  // de "não sei", que é o que fazia a tela mentir quando a leitura ao vivo falhava.
  private async atualizarLimiteCache(
    wabaId: string,
    phoneId: string | undefined,
    limite: number | 'ilimitado',
  ): Promise<void> {
    try {
      let tenantId = '';
      if (phoneId) {
        const cfg = await this.lojaPorPhoneId(phoneId);
        tenantId = (cfg as any)?.tenantId ?? '';
      }
      if (!tenantId && wabaId) {
        const [c] = await this.db
          .select({ t: cardapioConfig.tenantId })
          .from(cardapioConfig)
          .where(eq(cardapioConfig.waCloudWabaId, wabaId));
        tenantId = c?.t ?? '';
        if (!tenantId) {
          const [n] = await this.db
            .select({ t: whatsappNumero.tenantId })
            .from(whatsappNumero)
            .where(eq(whatsappNumero.wabaId, wabaId));
          tenantId = n?.t ?? '';
        }
      }
      if (!tenantId) {
        this.logger.warn(`business_capability_update sem loja (waba=${wabaId})`);
        return;
      }
      await this.db
        .update(cardapioConfig)
        .set({ waMsgLimit: limite === 'ilimitado' ? -1 : limite, waMsgLimitEm: new Date() })
        .where(eq(cardapioConfig.tenantId, tenantId));
      this.logger.log(
        `limite de envio atualizado por webhook (loja ${tenantId}): ${limite === 'ilimitado' ? 'sem teto' : `${limite}/24h`}`,
      );
    } catch (e: any) {
      this.logger.warn(`falha ao cachear limite: ${e?.message ?? e}`);
    }
  }

  // ===== Conferencia do numero antes de vincular (Fase 3) =====
  // Sem isto, um Phone Number ID digitado errado e aceito em silencio e a loja so
  // descobre quando a primeira mensagem nao chega. Aqui o gestor VE de qual numero
  // se trata antes de confirmar.
  //
  // Nao exige que a loja ja esteja vinculada — e justamente a checagem que antecede
  // o vinculo. So precisa que o nosso token alcance aquele numero, o que vale para a
  // nossa WABA hoje e para a do lojista depois do cadastro incorporado.
  async verificarNumero(phoneNumberId: string) {
    const id = String(phoneNumberId ?? '').trim();
    if (!/^[0-9]{5,32}$/.test(id))
      throw new BadRequestException('Identificação do número (Phone Number ID) inválida.');

    const campos = 'display_phone_number,verified_name,quality_rating,code_verification_status';
    const res = await pedirAMeta(`${GRAPH}/${id}?fields=${campos}`, {
      headers: { Authorization: `Bearer ${this.token()}` },
    }).catch(() => null);
    if (!res || !res.ok) {
      const corpo = res ? await res.text().catch(() => '') : '';
      throw new BadRequestException(
        `Não consegui conferir esse número na Meta (${res?.status ?? 'sem resposta'}): ${corpo.slice(0, 180)}`,
      );
    }
    const j: any = await res.json().catch(() => ({}));

    // Se ja pertence a OUTRA loja, avisa aqui — o indice unico da mig 214 barraria
    // depois, mas com um erro de banco em vez de uma frase util.
    const donos = await this.db
      .select({ tenantId: cardapioConfig.tenantId, nome: cardapioConfig.nomePublico })
      .from(cardapioConfig)
      .where(eq(cardapioConfig.waCloudPhoneId, id));

    return {
      phoneNumberId: id,
      numero: j?.display_phone_number ?? null,
      nomeExibicao: j?.verified_name ?? null,
      qualidade: j?.quality_rating ?? null,
      verificado: j?.code_verification_status === 'VERIFIED',
      jaVinculadoA: donos[0]?.nome ?? null,
    };
  }

  /**
   * ERR-649 (rodada 7 de segurança, MIS-A-01): a trava ÚNICA do número do Mister — todo caminho que grava o identificador da
   * Meta como de uma loja (o cadastro pela Meta, o cadastro à mão, a troca de provedor) passa por aqui. O número do Mister é
   * da distribuição: numa loja, as mensagens dele (com os códigos de ligar de outras empresas) cairiam na caixa dela.
   */
  async recusarNumeroDoMister(phoneId: string): Promise<void> {
    if (phoneId && (await this.mister?.ehONumeroDoMister(String(phoneId).trim())))
      throw new BadRequestException('Este número é o do Mister, o assistente do Regem. Conecte o número da sua loja.');
  }

  // ===== Número que JÁ está na API oficial, ligado à mão (tela › "avançado") =====
  // O cadastro pela Meta (finalizarEmbeddedSignup) inscreve o nosso app na conta WABA; o caminho à mão só gravava os
  // códigos. Numa conta que não é a nossa (a do lojista, ou a de um número que entrou pelo app do RegemCast, no mesmo
  // portfólio), sem a inscrição a Meta não manda ao Regem as mensagens do número: o robô fica mudo e nada avisa (30/10).
  // Antes de gravar: (1) o nosso token alcança o número; (2) o número é daquela conta; (3) o nosso app fica inscrito
  // nela — a Meta aceita repetir, e outros apps inscritos continuam. Qualquer recusa volta com o motivo da Meta.
  async conectarNumeroExistente(tenantId: string, papel: 'principal' | 'marketing', phoneNumberId: string, wabaId: string) {
    const phone = String(phoneNumberId ?? '').trim();
    const waba = String(wabaId ?? '').trim();
    if (!/^[0-9]{5,32}$/.test(waba))
      throw new BadRequestException('Informe o WABA ID (a conta do WhatsApp Business na Meta), só com números.');
    // ERR-649 (rodada 7, MIS-A-01): o cadastro à mão também recusa o número do Mister (antes, só o da Meta recusava).
    await this.recusarNumeroDoMister(phone);
    const lido = await this.verificarNumero(phone);

    // O número decide de qual loja é a mensagem que chega e por quem a campanha sai: em duas empresas, não, em nenhum papel
    // (S2-05: como marketing, outra loja enviava pelo número e travava o SAIR de quem é dono dele).
    const [outra] = await foraDaEmpresa(this.db, this.db, (db) =>
      db
        .select({ nome: cardapioConfig.nomePublico })
        .from(cardapioConfig)
        .where(and(eq(cardapioConfig.waCloudPhoneId, phone), ne(cardapioConfig.tenantId, tenantId))),
    );
    if (outra) throw new BadRequestException(`Esse número já é o Principal de outra loja (${outra.nome ?? 'sem nome'}).`);
    let noutraEmpresa: unknown[] = [];
    try {
      noutraEmpresa = await foraDaEmpresa(this.db, this.db, (db) =>
        db
          .select({ tenantId: whatsappNumero.tenantId })
          .from(whatsappNumero)
          .where(and(eq(whatsappNumero.phoneId, phone), ne(whatsappNumero.tenantId, tenantId))),
      );
    } catch (e: any) {
      if (e?.code !== '42P01' && e?.cause?.code !== '42P01') throw e;
    }
    if (noutraEmpresa.length) throw new BadRequestException('Esse número já está ligado a outra loja.');

    const auth = { Authorization: `Bearer ${this.token()}` };
    const lista = await pedirAMeta(`${GRAPH}/${waba}/phone_numbers?fields=id`, { headers: auth }).catch(() => null);
    if (!lista || !lista.ok) {
      const corpo = lista ? await lista.text().catch(() => '') : '';
      throw new BadRequestException(
        `Não consegui ler a conta WABA ${waba} na Meta (${lista?.status ?? 'sem resposta'}): ${corpo.slice(0, 180)}`,
      );
    }
    const jl: any = await lista.json().catch(() => ({}));
    const ids = (Array.isArray(jl?.data) ? jl.data : []).map((d: any) => String(d?.id ?? ''));
    if (!ids.includes(phone))
      throw new BadRequestException('Esse Phone Number ID não é da conta WABA informada. Confira os dois códigos.');

    const insc = await pedirAMeta(`${GRAPH}/${waba}/subscribed_apps`, { method: 'POST', headers: auth }).catch(() => null);
    const ji: any = insc && insc.ok ? await insc.json().catch(() => ({})) : null;
    if (!insc || !insc.ok || ji?.success !== true) {
      const corpo = insc && !insc.ok ? await insc.text().catch(() => '') : JSON.stringify(ji ?? {});
      throw new BadRequestException(
        `A Meta não ligou o Regem a essa conta WABA (${insc?.status ?? 'sem resposta'}): ${corpo.slice(0, 180)}`,
      );
    }
    this.logger.log(`número oficial ligado à mão: loja ${tenantId}, ${papel}, phone ${phone}, app inscrito na WABA ${waba}`);
    return { numero: lido.numero as string | null, nomeExibicao: lido.nomeExibicao as string | null, verificado: lido.verificado };
  }
}
