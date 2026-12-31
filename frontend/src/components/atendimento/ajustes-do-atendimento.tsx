'use client';

import { useEffect, useState } from 'react';
import { valoresDepoisDeSalvar } from '@/lib/ajustes-depois-de-salvar';
import { api, getCategoria } from '@/lib/api';
import { toast } from '@/lib/toast';
import { Button } from '@/components/ui/button';
import { Ajustes, alterados, type GrupoDeAjustes, type Valor, type Valores } from '@/components/ui/ajustes';
import { NO_SERVIDOR_DA_LOJA, SoPelaNuvem } from '@/components/ui/so-pela-nuvem';
import { texto2 } from '@/components/ui/lista';
import { MOTIVO_REEMBOLSO_99 } from '@/components/atendimento/pedido-99';
import { QuemRecebeNoWhatsapp, type GrupoDoWhatsapp } from '@/components/atendimento/whatsapp-do-gestor';
import { ContaDoInstagram, situacaoDoInstagram, useVoltaDoInstagram, type EstadoDoInstagram } from '@/components/atendimento/instagram-da-loja';
import { ContaDoMessenger, situacaoDoMessenger, useVoltaDoMessenger, type EstadoDoMessenger } from '@/components/atendimento/messenger-da-loja';
import { TestarAtendente } from '@/components/atendimento/testar-atendente';
import { CampoDaMensagemDaPausa } from '@/components/atendimento/mensagem-da-pausa';
import { QuemLeAsFotos, quemLeAgora, useSituacaoDoGraph } from '@/components/integracoes/graph-clique';
import { CHAVES_DA_TRIAGEM, gruposDaTriagem, triagemParaSalvar, valoresDaTriagem, type TriagemSalva } from '@/components/atendimento/ajustes-da-triagem';

// AJUSTES DO ATENDIMENTO — Delivery › Configurações › Operação › Atendimento (protótipo
// `mockups/regem-central-atendimento.html`, vista "ajustes"; o grupo do "Cheguei" é do `mockups/regem-relacionamento.html`).
//  • "Retirada · cliente chegou" (Onda 3, mig 354): o botão "Cheguei" do cliente que retira, perguntar onde ele está,
//    onde a equipe é avisada e quando avisar de novo. Ficam no `cardapio_config` da LOJA EM USO (sincroniza com o servidor
//    da loja) — só aparecem com o cardápio online da loja.
// E os três grupos da central:
//  • "Horário da equipe" (mig 379, F1 do atendente virtual; protótipo v10): a equipe atende sempre (como era) ou no
//    horário da loja, com a folga antes de abrir e depois de fechar, e o que o robô diz fora do horário. Fora dele, o que
//    o robô passaria para a equipe vira recado para a abertura. Na `robo_config` da empresa — o primeiro grupo da tela.
//  • "Perfil do atendente virtual" (mig 380, F2; protótipo v11): por canal onde o atendente virtual já fala (WhatsApp e
//    Direct), o perfil (Como hoje, Profissional, Cordial, Gentil, Descontraído, Objetivo, Acolhedor — com o exemplo), o de
//    fora do horário ("O mesmo" ou outro) e o "jeito da loja". Na `robo_config` da empresa; nasce em "Como hoje".
//  • "Assuntos que não são pedido" (mig 381, F3; protótipo v12): fornecedor, vaga e parceria — o que o robô faz (como hoje,
//    recado para o responsável ou "não é por aqui") e o que ele diz (o texto some com "como hoje"). Na `robo_config`.
//  • "Fila e avisos" (Onda 2, mig 353): avisar o gerente se ninguém pegar o caso; dizer ao cliente a posição na fila.
//    Ficam na `robo_config` da empresa — sempre aparecem. O "Som do aviso no computador" é de cada computador (no sino).
//  • "iFood · disputas e chat": o chat do iFood na tela; avisar o gerente da disputa e de novo perto do prazo. Ficam na
//    integração do iFood — só aparecem com o iFood conectado.
//  • "99Food · pedidos do cliente" (Onda 1): o que o Regem faz com o pedido de cancelamento e de reembolso do cliente.
//    Ficam na integração da 99 — só aparecem com a 99 conectada.
//  • "Pedido repetido" (mig 360; `mockups/regem-alteracao-pedido.html`): perguntar quando o mesmo cliente faz um pedido
//    igual e a janela (30 min de padrão). No `cardapio_config` da loja em uso, como o "Cheguei" — no fim da tela.
//  • "Pedido alterado" (mig 362; mesmo protótipo): "O robô faz mudanças simples" (mig 363 — `robo_config.muda_pedido`, da
//    EMPRESA: o robô é um só) e o som do KDS até a cozinha tocar em "Visto" (a cada 1 min de padrão — no ajuste do KDS da
//    loja em uso, `kds_cor_config`, sincroniza).
//  • "iFood e 99 · chat pela ponte" (mig 366, parte A2; protótipo v3): ligar a ponte, onde ela roda (automático ou a
//    principal e a reserva — das pontes da loja em uso) e os três avisos no chat com o texto de cada um. Liga/desliga e
//    textos na `robo_config` da empresa; o papel, em `chat_ponte`. Só aparece com o iFood ou a 99 conectados.
//  • "Gerente no WhatsApp" (mig 375, parte 5a; protótipo v4): os avisos ao WhatsApp de cada gestor (a decisão com prazo e
//    o caso que ninguém pegou, com o link) e quem recebe — cada um liga o próprio número. Na `robo_config` da empresa.
// Tudo mora só na NUVEM: no servidor da loja a tela só explica. Só gerente e presidente mudam (o servidor confere).

const HORAS_PADRAO = [1, 2, 4, 8, 12, 20];
const DE_NOVO_PADRAO = [1, 2, 3];
const DE_NOVO_CHEGUEI_PADRAO = [3, 5, 10];
// A retirada que ninguém busca (mig 629): as opções que o servidor aceita, quando a resposta não trouxer.
const RETIRADA_OPCOES_PADRAO = { prazos1: [5, 10, 15, 20, 30], prazos2: [10, 15, 20, 30, 40, 60], bloqueiaCom: [2, 3, 4, 5] };
/** As chaves do grupo "Fila e avisos", as do iFood e as do "Cheguei" (o resto é da 99). */
const DA_FILA = ['avisarGerenteMin', 'dizerPosicao', 'tempoMedioMin'];
/** "Tempo médio para resolver um caso" (mig 469): a faixa que o servidor aceita, quando a resposta não trouxer. */
const TEMPO_MEDIO_PADRAO = { min: 1, max: 240 };
/** Minutos como a pessoa lê: "35 min", "1 h 35", "2 h". */
function minutosLegiveis(min: number): string {
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60);
  const m = min % 60;
  return m ? `${h} h ${String(m).padStart(2, '0')}` : `${h} h`;
}
/** O tempo medido ao lado do ajuste (D10 do plano): "não li" é diferente de "não há casos" (V37). */
function textoDoTempoMedido(medido: TempoMedido | null | undefined): string {
  if (!medido) return 'Não deu para ler o tempo medido agora.';
  if (!medido.casos || medido.medianaMin == null) return `Ainda não há casos resolvidos pelo Regem nos últimos ${medido.dias} dias para comparar.`;
  const p80 = medido.p80Min != null ? `; 8 em cada 10 em até ${minutosLegiveis(medido.p80Min)}` : '';
  return `Medido nos últimos ${medido.dias} dias (casos resolvidos pelo Regem): ${medido.casos} ${medido.casos === 1 ? 'caso' : 'casos'}, metade em até ${minutosLegiveis(medido.medianaMin)}${p80}. Enquanto parte do atendimento estiver em outro sistema, esse número não representa a loja.`;
}
type TempoMedido = { dias: number; casos: number; medianaMin: number | null; p80Min: number | null };
// O horário da equipe (mig 379, F1 do atendente virtual; protótipo `mockups/regem-central-atendimento.html` v10, grupo
// "Horário da equipe"): o robô atende 24 h; a equipe só no horário. Na `robo_config` da empresa; nasce em "Sempre".
const DA_EQUIPE: Record<string, string> = {
  equipeAtende: 'atende',
  equipeAntesMin: 'antesMin',
  equipeDepoisMin: 'depoisMin',
  equipeTextoFora: 'textoFora',
};
/** O que o robô diz fora do horário quando a loja deixa o campo em branco (o mesmo padrão do servidor). */
const FORA_DO_HORARIO_PADRAO = 'Nossa equipe volta {volta}. Já deixei o seu recado aqui e respondemos assim que começarmos.';
// O PERFIL DO ATENDENTE POR CANAL (mig 380, F2; protótipo v11, grupo "Perfil do atendente virtual"): nos canais onde o
// atendente virtual já fala. Nasce em "Como hoje" — nada muda até a loja escolher. Na `robo_config` da empresa.
// F5 (protótipo v14): o chat do iFood e da 99 ganha o perfil — vale quando "Quem responde no chat" é o atendente virtual.
// F6 (protótipo v15): os comentários do Instagram ganham o perfil — vale quando "Robô responde comentários" está ligado.
// Messenger (protótipo v17): a página do Facebook ganha o perfil — vale quando "Robô responde no Messenger" está ligado.
type CanalDoPerfil = 'whatsapp' | 'direct' | 'chat' | 'comentarios' | 'messenger';
type PerfilDoCanal = { perfil: string; foraDoHorario: string; jeito: string | null };
const CANAIS_DO_PERFIL: { canal: CanalDoPerfil; nome: string; chave: string }[] = [
  { canal: 'whatsapp', nome: 'WhatsApp', chave: 'Wa' },
  { canal: 'direct', nome: 'Direct do Instagram', chave: 'Ig' },
  { canal: 'chat', nome: 'Chat do iFood e da 99', chave: 'Chat' },
  { canal: 'comentarios', nome: 'Comentários do Instagram', chave: 'Cm' },
  { canal: 'messenger', nome: 'Messenger do Facebook', chave: 'Fb' },
];
const PERFIS: { v: string; rotulo: string; exemplo: string }[] = [
  { v: 'hoje', rotulo: 'Como hoje', exemplo: 'Como hoje — simpático e objetivo: "Oi, Joana! Entregamos no Centro, sim — a taxa é R$ 7,00. O cardápio está aqui 👇"' },
  { v: 'profissional', rotulo: 'Profissional', exemplo: 'Exemplo: "Olá, Joana. Entregamos no Centro; a taxa é de R$ 7,00. Segue o link do cardápio."' },
  { v: 'cordial', rotulo: 'Cordial', exemplo: 'Exemplo: "Oi, Joana! Tudo bem? Entregamos no Centro, sim — a taxa é R$ 7,00. Fique à vontade para escolher pelo cardápio 😊"' },
  { v: 'gentil', rotulo: 'Gentil', exemplo: 'Exemplo: "Oi, Joana, que bom falar com você! Entregamos no Centro, sim, com taxa de R$ 7,00. Se quiser ajuda para escolher, é só me chamar."' },
  { v: 'descontraido', rotulo: 'Descontraído', exemplo: 'Exemplo: "Opa, Joana! O Centro tá no nosso mapa, sim 🙌 Taxa de R$ 7,00. Bora escolher?"' },
  { v: 'objetivo', rotulo: 'Objetivo', exemplo: 'Exemplo: "Entregamos no Centro. Taxa: R$ 7,00. Cardápio: (link)."' },
  { v: 'acolhedor', rotulo: 'Acolhedor', exemplo: 'Exemplo: "Oi, Joana! Que bom que você chamou. Entregamos no Centro, sim, a taxa é R$ 7,00 — e qualquer dúvida no pedido, conte comigo."' },
];
/** As chaves da tela → [canal, campo] do grupo "perfis" que o servidor recebe. */
const DO_PERFIL: Record<string, [CanalDoPerfil, keyof PerfilDoCanal]> = Object.fromEntries(
  CANAIS_DO_PERFIL.flatMap(({ canal, chave }) => [
    [`perfil${chave}`, [canal, 'perfil']],
    [`perfil${chave}Fora`, [canal, 'foraDoHorario']],
    [`perfil${chave}Jeito`, [canal, 'jeito']],
  ]),
) as Record<string, [CanalDoPerfil, keyof PerfilDoCanal]>;
// OS ASSUNTOS QUE NÃO SÃO PEDIDO (mig 381, F3; protótipo v12, grupo "Assuntos que não são pedido"): fornecedor, vaga e
// parceria — o que o robô faz (como hoje, recado para o responsável ou "não é por aqui") e o que ele diz. Nasce "como hoje".
type Assunto = 'fornecedor' | 'vaga' | 'parceria';
type AjusteDoAssunto = { modo: string; texto: string | null };
const ASSUNTOS: { assunto: Assunto; nome: string; chave: string; ajuda: string; padrao: string }[] = [
  {
    assunto: 'fornecedor',
    nome: 'Fornecedor ou proposta comercial',
    chave: 'Fornecedor',
    ajuda: 'Quem quer vender para a loja (produto, serviço, embalagem). Com recado, o robô pergunta o nome, a empresa, o que oferece e o melhor contato.',
    padrao: 'Obrigado pelo contato! Já passei a sua proposta ao responsável. Se houver interesse, ele fala com você por aqui.',
  },
  {
    assunto: 'vaga',
    nome: 'Vaga de emprego',
    chave: 'Vaga',
    ajuda: 'Quem quer trabalhar na loja. Com recado, o robô pergunta o nome, a função e o melhor contato. Se a loja recebe currículo por e-mail, escreva no texto.',
    padrao: 'Que bom que você quer trabalhar com a gente! Deixei o seu contato com o responsável. Quando abrir uma vaga, ele fala com você.',
  },
  {
    assunto: 'parceria',
    nome: 'Parceria, influenciador ou imprensa',
    chave: 'Parceria',
    ajuda: 'Divulgação, evento, permuta, reportagem. Com recado, o robô pergunta o nome, o perfil ou veículo, a proposta e o melhor contato.',
    padrao: 'Obrigado pelo interesse! Já passei ao responsável, que responde por aqui.',
  },
];
const MODOS_DO_ASSUNTO = [
  { v: 'hoje', rotulo: 'Como hoje: chama a equipe' },
  { v: 'recado', rotulo: 'Deixa recado para o responsável' },
  { v: 'nao', rotulo: 'Responde que não é por aqui' },
];

/**
 * O PAPO FORA DO ASSUNTO (mig 575; o dono, 12/12/2026): em que mensagem SEGUIDA fora do assunto o atendente se despede e passa a
 * ficar calado até o cliente voltar à loja. As opções vêm do servidor (`OPCOES_DO_FORA_DO_ASSUNTO`); 0 = nunca.
 */
const opcoesDoPapo = (opcoes: number[] | undefined, padrao: number) =>
  (opcoes?.length ? opcoes : [0, 3, 4, 5, 6, 8, 10]).map((n) => ({
    v: String(n),
    rotulo: n === 0 ? 'Não encerrar (responde sempre)' : `Na ${n}ª mensagem seguida${n === padrao ? ' (padrão)' : ''}`,
  }));
const AJUDA_DO_PAPO =
  'Quando o cliente manda mensagens seguidas sem nada da loja (conversa à toa, piada, outro assunto), o atendente responde as primeiras e, nesta, se despede com gentileza e a verdade: por aqui ele cuida dos pedidos e das dúvidas da loja. Depois, fica sem responder até o cliente voltar a falar de pedido, cardápio ou da loja. Nunca fica calado com pedido sendo montado ou em andamento, nem com foto, documento ou localização; não vale no chat do iFood e da 99. O que aconteceu aparece em Números do atendimento › Atendente virtual.';
/** Só na vaga (F3 de Vagas): o robô explica as vagas da Página de vagas e manda o link da ficha. */
const MODO_DO_LINK = { v: 'link', rotulo: 'Explica as vagas e manda o link' };
const AJUDA_DO_LINK =
  'Com a Página de vagas ligada (Pessoas › Candidatos › Página de vagas), o robô explica as funções abertas, os salários, as escalas e os benefícios e manda o link da ficha — com a origem do canal, para você ver de onde a ficha veio. Desligada, ele deixa o recado com o texto abaixo.';
/**
 * Só na vaga (frente 1 da contratação, mig 580; o `'pre'` de `MODOS_DO_ASSUNTO` no servidor): no WhatsApp o atendente faz a
 * pré-entrevista — as perguntas fixas do Regem — e grava a ficha; no Direct e no Messenger, e quando a pré-entrevista não dá
 * (sem a Página de vagas ligada na loja), vale o link da página ou o recado com o texto abaixo.
 */
const MODO_DA_PRE = { v: 'pre', rotulo: 'Faz a pré-entrevista (novo)' };
const AJUDA_DA_PRE =
  'Quem quer trabalhar na loja. Na pré-entrevista, o atendente faz as perguntas fixas a qualquer hora, grava na ficha e avisa a gerente pelo Mister. Quem decide é uma pessoa. A ficha chega em Pessoas › Candidatos; a IA da pré-entrevista fica em Pessoas › Contratação › Ajustes, desligada, com o preço ao lado. No Direct e no Messenger, o robô manda o link da Página de vagas.';
/** O texto do "não é por aqui" quando a loja não escreve o dela (o mesmo padrão do servidor). */
const NAO_E_POR_AQUI = 'Obrigado pelo contato! Esse assunto não é tratado por aqui.';
/** As chaves da tela → [assunto, campo] do grupo "assuntos" que o servidor recebe. */
const DO_ASSUNTO: Record<string, [Assunto, keyof AjusteDoAssunto]> = Object.fromEntries(
  ASSUNTOS.flatMap(({ assunto, chave }) => [
    [`assunto${chave}`, [assunto, 'modo']],
    [`assunto${chave}Texto`, [assunto, 'texto']],
  ]),
) as Record<string, [Assunto, keyof AjusteDoAssunto]>;
const DO_IFOOD: Record<string, string> = {
  ifoodChat: 'chat',
  ifoodAvisarDisputa: 'avisarDisputa',
  ifoodAvisarDeNovoMin: 'avisarDeNovoMin',
  ifoodAvaliacoes: 'avaliacoes', // as avaliações do iFood na fila (06/11/2026)
};
const DO_CHEGUEI: Record<string, string> = {
  chegueiAtivo: 'ativo',
  chegueiPerguntarOnde: 'perguntarOnde',
  chegueiTodasTelas: 'todasTelas',
  chegueiDeNovoMin: 'deNovoMin',
};
// A retirada que ninguém busca (mig 629; protótipo `mockups/regem-retirada-nao-buscada.html`, "Ajustes"): a chave da tela → o campo.
const DA_RETIRADA: Record<string, string> = {
  retiradaAvisa: 'avisaCliente',
  retiradaCaso: 'abreCaso',
  retiradaPrazo1: 'prazo1Min',
  retiradaPrazo2: 'prazo2Min',
  retiradaContaDe: 'contaDe',
  retiradaBloqueia: 'bloqueia',
  retiradaBloqueiaCom: 'bloqueiaCom',
  retiradaPagaAntes: 'bloqueadoPagaAntes',
};
const RETIRADA_EM_NUMERO = ['retiradaPrazo1', 'retiradaPrazo2', 'retiradaBloqueiaCom'];
// Os pedidos do Anota AI (mig 652): a chave da tela → o campo.
const DO_ANOTAAI: Record<string, string> = { anotaaiPronto: 'avisaPronto', anotaaiArea: 'confereArea' };
// Pedido igual em até 30 min (mig 360; protótipo `mockups/regem-alteracao-pedido.html`, vista "Ajustes").
const DO_REPETIDO: Record<string, string> = { repetidoAtivo: 'ativo', repetidoMin: 'minutos' };
const JANELAS_REPETIDO_PADRAO = [10, 15, 20, 30, 45, 60];
// Pedido alterado (mig 362): o som do KDS no pedido alterado.
const ROTULO_DO_SOM: Record<string, string> = {
  uma: 'Toca uma vez',
  '1min': 'Repete a cada 1 minuto até o Visto (padrão)',
  '2min': 'Repete a cada 2 minutos até o Visto',
};
// A ponte do chat (mig 366): a chave da tela → o aviso e o campo do servidor.
type MotivoDoAviso = 'saiu' | 'chegando' | 'obrigado';
const DO_AVISO_DA_PONTE: Record<string, [MotivoDoAviso, 'ligado' | 'texto']> = {
  ponteSaiu: ['saiu', 'ligado'],
  ponteSaiuTexto: ['saiu', 'texto'],
  ponteChegando: ['chegando', 'ligado'],
  ponteChegandoTexto: ['chegando', 'texto'],
  ponteObrigado: ['obrigado', 'ligado'],
  ponteObrigadoTexto: ['obrigado', 'texto'],
};
// Gerente no WhatsApp (mig 375): a chave da tela → o campo do servidor.
// "Aceitar pelo WhatsApp até" (parte 5b): centavos; "sem" = sem limite; "0" = não aceitar pelo WhatsApp.
const LIMITES_DO_GESTOR_WA = [
  { v: '0', rotulo: 'Não aceitar pelo WhatsApp' },
  { v: '3000', rotulo: 'R$ 30,00' },
  { v: '5000', rotulo: 'R$ 50,00' },
  { v: '10000', rotulo: 'R$ 100,00 (padrão)' },
  { v: '20000', rotulo: 'R$ 200,00' },
  { v: 'sem', rotulo: 'Sem limite' },
];
const DO_GESTOR_WA: Record<string, 'ligado' | 'decisoes' | 'ninguemPegou'> = {
  gestorWaLigado: 'ligado',
  gestorWaDecisoes: 'decisoes',
  gestorWaNinguemPegou: 'ninguemPegou',
};
/** O papel dos PCs vai junto (onde + principal + reserva): a escolha é uma só, e o servidor confere as três. */
const DO_PAPEL_DA_PONTE = ['ponteOnde', 'pontePrincipal', 'ponteReserva'];
type PonteDaLoja = { id: string; nome: string; maquina: string | null; vistoEm: string | null; viva: boolean; pausadaEm?: string | null; logado: { ifood: boolean; '99food': boolean } };
type AjusteDaPonte = {
  ligada: boolean;
  /** O robô responde no chat (ponte do chat, Etapa 3) — nasce desligado. */
  roboResponde?: boolean;
  /** Quem responde no chat (F5, mig 383): as frases prontas de hoje ou o atendente virtual — nasce 'regras'. */
  roboModo?: 'regras' | 'atendente';
  avisos: Record<MotivoDoAviso, { ligado: boolean; texto: string | null }>;
  padroes: Record<MotivoDoAviso, string>;
  onde: 'auto' | 'escolher';
  principalId: string | null;
  reservaId: string | null;
  pontes: PonteDaLoja[];
};

type Resposta = {
  conectado99: boolean;
  // A TRIAGEM (mig 534, T2): os tempos-alvo, a subida, o aviso ao gerente por nível e os sinais da loja em uso.
  triagem?: TriagemSalva | null;
  ajuste99: { decidirCancelamento: boolean; reembolsoRecusarEmHoras: number; reembolsoMotivo: string; reembolsoExplicacao: string } | null;
  horasPermitidas?: number[];
  // `tempoMedioMin` e `medido` (mig 469): o tempo médio definido pela loja (vazio = o robô não fala de tempo) e o medido.
  fila?: { avisarGerenteMin: number; dizerPosicao: boolean; tempoMedioMin?: number | null; medido?: TempoMedido | null };
  tempoMedioOpcoes?: { min: number; max: number };
  // O horário da equipe (mig 379): "sempre" (como era) ou "no horário da loja", com a folga antes e depois.
  equipe?: { atende: 'sempre' | 'loja'; antesMin: number; depoisMin: number; textoFora: string | null } | null;
  // O perfil do atendente por canal (mig 380): o servidor manda os dois canais, com os padrões.
  perfis?: Partial<Record<CanalDoPerfil, PerfilDoCanal>> | null;
  // Os assuntos que não são pedido (mig 381): o servidor manda os três, com os padrões.
  assuntos?: Partial<Record<Assunto, AjusteDoAssunto>> | null;
  // O papo fora do assunto (mig 575): a mensagem seguida em que o atendente se despede (0 = nunca), as opções e o padrão.
  foraDoAssunto?: { limite: number; opcoes?: number[]; padrao?: number } | null;
  minutosDoAviso?: number[];
  conectadoIfood?: boolean;
  ajusteIfood?: { chat: boolean; avisarDisputa: boolean; avisarDeNovoMin: number; avaliacoes?: boolean } | null;
  minutosDeNovo?: number[];
  cheguei?: { ativo: boolean; perguntarOnde: boolean; todasTelas: boolean; deNovoMin: number; temCardapio: boolean };
  minutosDeNovoCheguei?: number[];
  // A retirada que ninguém busca (mig 629), da loja em uso; sem cardápio, só a explicação.
  retirada?: {
    avisaCliente: boolean;
    abreCaso: boolean;
    prazo1Min: number;
    prazo2Min: number;
    contaDe: 'prometida' | 'pronto';
    bloqueia: boolean;
    bloqueiaCom: number;
    bloqueadoPagaAntes: boolean;
    temCardapio: boolean;
  } | null;
  retiradaOpcoes?: { prazos1: number[]; prazos2: number[]; bloqueiaCom: number[] };
  // Os pedidos do Anota AI (mig 652), da loja em uso: só aparece com a integração ligada e o cardápio online (onde moram).
  anotaai?: { avisaPronto: boolean; confereArea: boolean; temCardapio: boolean; ligado: boolean } | null;
  repetido?: { ativo: boolean; minutos: number; temCardapio: boolean; janelas?: number[] };
  alterado?: {
    som: string;
    sons?: string[];
    roboMuda?: boolean;
    roboCobraPix?: boolean;
    clienteCancela?: boolean;
    // O limite de cancelamentos por dia (mig 651, SQ-12): só vem com a parte das autorizações ligada. null = sem limite.
    cancelaPorDia?: number | null;
    cancelaPorDiaOpcoes?: number[];
    roboMudaForma?: boolean;
    roboTrocaNotaCpf?: boolean;
    roboDevolvePix?: boolean;
  };
  ponte?: AjusteDaPonte | null;
  gestorWa?: GrupoDoWhatsapp | null;
  // O copiloto (mig 376): ligado na empresa; disponível = a distribuição ligou o modelo.
  copiloto?: { ligado: boolean; disponivel: boolean } | null;
  // "Fotos do cliente" (mig 442): ler as fotos (da empresa, nasce desligado), se a distribuição liberou e o limite por dia.
  fotos?: { ler: boolean; printAjuda?: boolean; liberadaNaDistribuicao: boolean; limitePorDia: number } | null;
  // O Instagram Direct (mig 377): se a distribuição liberou e a conta conectada (nunca o acesso).
  instagram?: EstadoDoInstagram | null;
  messenger?: EstadoDoMessenger | null;
  // A pausa dos pedidos (F2, mig 393): o aviso antes de reabrir e o som, da loja em uso (sem cardápio: o grupo some).
  pausa?: {
    minutos: number;
    som: 'bipe' | 'campainha';
    temCardapio: boolean;
    opcoes?: { minutos: number[]; sons: string[] };
    // F3 (mig 394): a mensagem da loja (nula = a padrão), a padrão e o limite.
    mensagem?: string | null;
    // F4 (mig 396): responder em áudio quando o cliente insiste.
    audio?: boolean;
    mensagemPadrao?: string;
    mensagemMax?: number;
  } | null;
};

const paraValores = (r: Resposta): Valores => ({
  ...valoresDaTriagem(r.triagem),
  ...(r.copiloto ? { copilotoLigado: r.copiloto.ligado } : {}),
  ...(r.foraDoAssunto ? { foraDoAssunto: String(r.foraDoAssunto.limite) } : {}),
  ...(r.fotos ? { fotosLer: r.fotos.ler, fotosPrint: r.fotos.printAjuda === true } : {}),
  ...(r.instagram?.conta
    ? {
        instagramFila: r.instagram.conta.filaLigada,
        instagramRobo: r.instagram.conta.roboResponde === true,
        instagramCardapio: r.instagram.conta.cardapioId ?? '',
      }
    : {}),
  ...(r.instagram?.conta && r.instagram.comentarios
    ? { instagramCmRobo: r.instagram.comentarios.roboResponde === true, instagramCmFila: r.instagram.comentarios.naFila !== false }
    : {}),
  // As marcações (mig 387): nascem desligadas; a de post só aparece com a permissão dos comentários.
  ...(r.instagram?.conta && r.instagram.marcacoes
    ? {
        instagramMarcStory: r.instagram.marcacoes.story === true,
        ...(r.instagram.marcacoes.postPermitido ? { instagramMarcPost: r.instagram.marcacoes.post === true } : {}),
      }
    : {}),
  ...(r.messenger?.conta
    ? {
        messengerFila: r.messenger.conta.filaLigada,
        messengerRobo: r.messenger.conta.roboResponde === true,
        messengerCardapio: r.messenger.conta.cardapioId ?? '',
      }
    : {}),
  ...(r.gestorWa
    ? {
        gestorWaLigado: r.gestorWa.ligado,
        gestorWaDecisoes: r.gestorWa.decisoes,
        gestorWaNinguemPegou: r.gestorWa.ninguemPegou,
        gestorWaLimite: r.gestorWa.limiteCentavos === null ? 'sem' : String(r.gestorWa.limiteCentavos ?? 10000),
      }
    : {}),
  ...(r.ponte
    ? {
        ponteLigada: r.ponte.ligada,
        ponteOnde: r.ponte.onde,
        pontePrincipal: r.ponte.principalId ?? '',
        ponteReserva: r.ponte.reservaId ?? '',
        ponteSaiu: r.ponte.avisos.saiu.ligado,
        ponteSaiuTexto: r.ponte.avisos.saiu.texto ?? '',
        ponteChegando: r.ponte.avisos.chegando.ligado,
        ponteChegandoTexto: r.ponte.avisos.chegando.texto ?? '',
        ponteObrigado: r.ponte.avisos.obrigado.ligado,
        ponteObrigadoTexto: r.ponte.avisos.obrigado.texto ?? '',
        ponteRobo: r.ponte.roboResponde === true,
        ponteRoboModo: r.ponte.roboModo === 'atendente' ? 'atendente' : 'regras',
      }
    : {}),
  ...(r.repetido?.temCardapio ? { repetidoAtivo: r.repetido.ativo, repetidoMin: String(r.repetido.minutos) } : {}),
  ...(r.pausa?.temCardapio
    ? {
        pausaAvisoMin: String(r.pausa.minutos),
        pausaSom: r.pausa.som,
        pausaMensagem: r.pausa.mensagem ?? r.pausa.mensagemPadrao ?? '',
        ...(typeof r.pausa.audio === 'boolean' ? { pausaAudio: r.pausa.audio } : {}),
      }
    : {}),
  ...(r.alterado ? { alteradoSom: r.alterado.som } : {}),
  ...(typeof r.alterado?.roboMuda === 'boolean' ? { alteradoRobo: r.alterado.roboMuda } : {}),
  ...(typeof r.alterado?.roboCobraPix === 'boolean' ? { alteradoRoboPix: r.alterado.roboCobraPix } : {}),
  ...(typeof r.alterado?.clienteCancela === 'boolean' ? { alteradoClienteCancela: r.alterado.clienteCancela } : {}),
  ...(r.alterado?.cancelaPorDia !== undefined ? { alteradoCancelaPorDia: String(r.alterado.cancelaPorDia ?? '') } : {}),
  ...(typeof r.alterado?.roboMudaForma === 'boolean' ? { alteradoMudaForma: r.alterado.roboMudaForma } : {}),
  ...(typeof r.alterado?.roboTrocaNotaCpf === 'boolean' ? { alteradoTrocaNotaCpf: r.alterado.roboTrocaNotaCpf } : {}),
  ...(typeof r.alterado?.roboDevolvePix === 'boolean' ? { alteradoDevolvePix: r.alterado.roboDevolvePix } : {}),
  ...(r.retirada?.temCardapio
    ? {
        retiradaAvisa: r.retirada.avisaCliente,
        retiradaCaso: r.retirada.abreCaso,
        retiradaPrazo1: String(r.retirada.prazo1Min),
        retiradaPrazo2: String(r.retirada.prazo2Min),
        retiradaContaDe: r.retirada.contaDe,
        retiradaBloqueia: r.retirada.bloqueia,
        retiradaBloqueiaCom: String(r.retirada.bloqueiaCom),
        retiradaPagaAntes: r.retirada.bloqueadoPagaAntes,
      }
    : {}),
  ...(r.anotaai?.temCardapio && r.anotaai.ligado ? { anotaaiPronto: r.anotaai.avisaPronto, anotaaiArea: r.anotaai.confereArea } : {}),
  ...(r.cheguei?.temCardapio
    ? {
        chegueiAtivo: r.cheguei.ativo,
        chegueiPerguntarOnde: r.cheguei.perguntarOnde,
        chegueiTodasTelas: r.cheguei.todasTelas ? 'sim' : 'nao',
        chegueiDeNovoMin: String(r.cheguei.deNovoMin),
      }
    : {}),
  ...(r.fila
    ? {
        avisarGerenteMin: String(r.fila.avisarGerenteMin),
        dizerPosicao: r.fila.dizerPosicao,
        tempoMedioMin: typeof r.fila.tempoMedioMin === 'number' ? String(r.fila.tempoMedioMin) : '',
      }
    : {}),
  ...Object.fromEntries(
    ASSUNTOS.flatMap(({ assunto, chave }) => {
      const a = r.assuntos?.[assunto];
      return a
        ? [
            [`assunto${chave}`, a.modo],
            [`assunto${chave}Texto`, a.texto ?? ''],
          ]
        : [];
    }),
  ),
  ...Object.fromEntries(
    CANAIS_DO_PERFIL.flatMap(({ canal, chave }) => {
      const p = r.perfis?.[canal];
      return p
        ? [
            [`perfil${chave}`, p.perfil],
            [`perfil${chave}Fora`, p.foraDoHorario],
            [`perfil${chave}Jeito`, p.jeito ?? ''],
          ]
        : [];
    }),
  ),
  ...(r.equipe
    ? {
        equipeAtende: r.equipe.atende,
        equipeAntesMin: String(r.equipe.antesMin),
        equipeDepoisMin: String(r.equipe.depoisMin),
        equipeTextoFora: r.equipe.textoFora ?? '',
      }
    : {}),
  ...(r.ajusteIfood
    ? {
        ifoodChat: r.ajusteIfood.chat,
        ifoodAvisarDisputa: r.ajusteIfood.avisarDisputa,
        ifoodAvisarDeNovoMin: String(r.ajusteIfood.avisarDeNovoMin),
        ...(typeof r.ajusteIfood.avaliacoes === 'boolean' ? { ifoodAvaliacoes: r.ajusteIfood.avaliacoes } : {}),
      }
    : {}),
  ...(r.ajuste99
    ? {
        decidirCancelamento: r.ajuste99.decidirCancelamento,
        reembolsoRecusarEmHoras: String(r.ajuste99.reembolsoRecusarEmHoras),
        reembolsoMotivo: r.ajuste99.reembolsoMotivo,
        reembolsoExplicacao: r.ajuste99.reembolsoExplicacao,
      }
    : {}),
});

export function AjustesDoAtendimento() {
  const [podeMudar, setPodeMudar] = useState<boolean | null>(null);
  const [estado, setEstado] = useState<'carregando' | 'pronto' | 'erro'>('carregando');
  const [resp, setResp] = useState<Resposta | null>(null);
  const [valores, setValores] = useState<Valores>({});
  const [salvos, setSalvos] = useState<Valores>({});
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState('');
  // "🧪 Testar o atendente" (F4) a partir do grupo do perfil.
  const [testando, setTestando] = useState(false);
  // A volta do login do Instagram (`?instagram=`): avisa como foi (a tela já relê os ajustes ao montar).
  useVoltaDoInstagram(() => undefined);
  // A volta do login do Facebook (`?messenger=`): avisa; com mais de uma página, abre a escolha.
  const [escolherPagina, setEscolherPagina] = useState(false);
  useVoltaDoMessenger((escolher) => setEscolherPagina(escolher));
  // O DMS Graph (G5b): "Quem lê as fotos agora" em Fotos do cliente — só com o Graph liberado para a empresa.
  const { s: graph } = useSituacaoDoGraph(podeMudar === true && !NO_SERVIDOR_DA_LOJA);

  const ler = () => {
    setEstado('carregando');
    api
      .atendimentoAjustes()
      .then((r: Resposta) => {
        setResp(r);
        setValores(paraValores(r));
        setSalvos(paraValores(r));
        setEstado('pronto');
      })
      .catch(() => setEstado('erro'));
  };

  // A categoria só existe no navegador: lida depois de montar (o primeiro desenho é o mesmo do servidor — V35).
  useEffect(() => {
    const pode = ['presidente', 'gerente'].includes(getCategoria() ?? '');
    setPodeMudar(pode);
    if (pode && !NO_SERVIDOR_DA_LOJA) ler();
  }, []);

  const horas = resp?.horasPermitidas?.length ? resp.horasPermitidas : HORAS_PADRAO;
  const motivoSalvo = String(salvos.reembolsoMotivo ?? '');
  const opcoesMotivo = Object.entries(MOTIVO_REEMBOLSO_99).map(([v, rotulo]) => ({ v, rotulo }));
  if (motivoSalvo && !opcoesMotivo.some((o) => o.v.toLowerCase() === motivoSalvo.toLowerCase())) opcoesMotivo.push({ v: motivoSalvo, rotulo: motivoSalvo });

  const grupoDaFila: GrupoDeAjustes = {
    titulo: 'Fila e avisos',
    // O som é de cada computador (como o do pedido novo e o do KDS) — vale também com o servidor da loja.
    nota: 'O som do aviso é de cada computador: escolha no sino do topo da tela (Bipe curto, Campainha ou Sem som).',
    // O "Avisar o gerente se ninguém pegar o caso em N min" saiu: o aviso ao gerente é pelo NÍVEL da triagem (o grupo
    // "Triagem · avisar o gerente" — decisão tomada pela recomendada em 01/12/2026). O "0" de antes continua valendo (sem
    // aviso) até a loja salvar os ajustes da triagem.
    itens: [
      {
        id: 'dizerPosicao',
        rotulo: 'Dizer ao cliente a posição na fila',
        tipo: 'chave',
        ajuda: 'No WhatsApp, o robô responde "Você é o 2º da fila". Nunca promete tempo; só fala de tempo se a loja definir o tempo médio abaixo. Só onde a loja pode escrever ao cliente.',
        palavras: 'posição fila robô whatsapp cliente',
      },
      {
        id: 'tempoMedioMin',
        rotulo: 'Tempo médio para resolver um caso',
        tipo: 'numero',
        sufixo: 'min',
        opcional: true,
        placeholder: 'vazio',
        ajuda: (
          <>
            O robô usa este tempo para dizer quanto a equipe costuma levar (posição × tempo, em faixas: "cerca de 30 minutos"),
            sem prometer. Vazio: ele não fala de tempo. De {(resp?.tempoMedioOpcoes ?? TEMPO_MEDIO_PADRAO).min} a{' '}
            {(resp?.tempoMedioOpcoes ?? TEMPO_MEDIO_PADRAO).max} minutos.
            <span className="mt-1 block">{textoDoTempoMedido(resp?.fila?.medido)}</span>
          </>
        ),
        palavras: 'tempo médio resolver caso fila espera minutos robô estimativa',
      },
    ],
  };
  // O perfil do atendente por canal (protótipo v11): o exemplo acompanha o perfil escolhido (a mesma resposta em cada jeito).
  const exemploDo = (perfil: unknown) => PERFIS.find((p) => p.v === perfil)?.exemplo ?? '';
  // Os assuntos que não são pedido (protótipo v12): o modo e o texto de cada um; o texto em branco vale o padrão do modo.
  const grupoDosAssuntos: GrupoDeAjustes = {
    titulo: 'Assuntos que não são pedido',
    nota: 'O recado para o responsável não entra na fila da equipe: vai para "📋 Recados", que só gerente e presidente veem — sem som e sem tempo de espera. Sempre vale: o robô pergunta só o necessário, uma pergunta por vez; nunca promete vaga, compra nem parceria; o recado não cala o robô; vale no WhatsApp e no Direct.',
    itens: ASSUNTOS.flatMap(({ assunto, nome, chave, ajuda, padrao }) => {
      const modo = String(valores[`assunto${chave}`] ?? 'hoje');
      return [
        {
          id: `assunto${chave}`,
          rotulo: nome,
          tipo: 'selecao' as const,
          opcoes: assunto === 'vaga' ? [...MODOS_DO_ASSUNTO, MODO_DO_LINK, MODO_DA_PRE] : MODOS_DO_ASSUNTO,
          ajuda: assunto === 'vaga' && modo === 'link' ? AJUDA_DO_LINK : assunto === 'vaga' && modo === 'pre' ? AJUDA_DA_PRE : ajuda,
          palavras: `assunto recado responsável ${nome}${assunto === 'vaga' ? ' link ficha página de vagas candidato pré-entrevista contratação' : ''}`,
        },
        ...(modo === 'hoje'
          ? []
          : [
              {
                id: `assunto${chave}Texto`,
                rotulo:
                  modo === 'link' || modo === 'pre' ? `${nome} · o robô diz se a página estiver desligada` : `${nome} · o robô diz`,
                tipo: 'texto' as const,
                opcional: true,
                maximo: 300,
                placeholder: modo === 'nao' ? NAO_E_POR_AQUI : padrao,
                ajuda:
                  modo === 'nao'
                    ? 'Sem recado: a resposta educada e o fim do assunto. Em branco, vale o texto de exemplo.'
                    : modo === 'link' || modo === 'pre'
                      ? 'Com a Página de vagas desligada, o robô deixa o recado e diz isto. Em branco, vale o texto de exemplo.'
                      : 'O que o robô diz depois de deixar o recado. Em branco, vale o texto de exemplo.',
                palavras: `texto mensagem robô diz ${nome}`,
              },
            ]),
      ];
    }).concat(
      resp?.foraDoAssunto
        ? [
            {
              id: 'foraDoAssunto',
              rotulo: 'Papo fora do assunto',
              tipo: 'selecao' as const,
              opcoes: opcoesDoPapo(resp.foraDoAssunto.opcoes, resp.foraDoAssunto.padrao ?? 3),
              ajuda: AJUDA_DO_PAPO,
              palavras: 'papo conversa fora do assunto bate-papo puxar conversa despedida calado sem resposta token custo',
            },
          ]
        : [],
    ),
  };
  const grupoDoPerfil: GrupoDeAjustes = {
    titulo: 'Perfil do atendente virtual',
    nota: 'Sempre vale: o perfil muda o jeito de falar, nunca as regras — o robô nunca inventa preço, prazo, taxa nem promoção; segue as regras de cada canal; emoji só quando combina (no WhatsApp, também no começo de cada linha de uma lista; nos outros canais, no máximo 1 por mensagem); cliente chateado: o robô fica sério, sem emoji, e chama a equipe. O perfil do chat do iFood e da 99 vale quando "Quem responde no chat" é o atendente virtual (grupo "iFood e 99 · chat pela ponte"); o dos comentários do Instagram, quando "Robô responde comentários" está ligado (grupo "Instagram · Direct e comentários"). O do Messenger do Facebook, quando "Robô responde no Messenger" está ligado (grupo "Messenger do Facebook").',
    itens: CANAIS_DO_PERFIL.flatMap(({ nome, chave }) => [
      {
        id: `perfil${chave}`,
        rotulo: `${nome} · perfil`,
        tipo: 'selecao' as const,
        opcoes: PERFIS.map((p) => ({ v: p.v, rotulo: p.rotulo })),
        ajuda: exemploDo(valores[`perfil${chave}`]),
        palavras: `perfil atendente tom jeito ${nome} profissional cordial gentil descontraído objetivo acolhedor`,
      },
      {
        id: `perfil${chave}Fora`,
        rotulo: `${nome} · fora do horário`,
        tipo: 'selecao' as const,
        opcoes: [{ v: 'mesmo', rotulo: 'O mesmo' }, ...PERFIS.filter((p) => p.v !== 'hoje').map((p) => ({ v: p.v, rotulo: p.rotulo }))],
        ajuda: 'O perfil quando a equipe não está (o grupo Horário da equipe). "O mesmo" mantém o de cima.',
        palavras: `perfil fora horário noite ${nome}`,
      },
      {
        id: `perfil${chave}Jeito`,
        rotulo: `${nome} · jeito da loja`,
        tipo: 'texto' as const,
        opcional: true,
        maximo: 300,
        placeholder: 'Como a loja gosta de falar (opcional)',
        ajuda: 'Opcional, até 300 letras. Ex.: "trate o cliente por você; assine como a loja; nunca prometa brinde". Vem depois do perfil.',
        palavras: `jeito da loja como falar ${nome}`,
      },
    ]),
    // F4 (protótipo v13): ver como fica — a conversa de teste usa o perfil SALVO (o servidor lê o que está gravado).
    depois: (
      <p className="flex flex-wrap items-center gap-2 text-sm text-secondary-foreground">
        Quer ver como fica? Salve antes: o teste usa o perfil gravado.
        <Button type="button" variant="outline" size="sm" onClick={() => setTestando(true)}>
          <span aria-hidden="true">🧪</span> Testar o atendente
        </Button>
      </p>
    ),
  };
  // O horário da equipe (protótipo v10): os três ajustes de baixo só aparecem com "No horário da loja".
  const noHorarioDaLoja = valores.equipeAtende === 'loja';
  const grupoDaEquipe: GrupoDeAjustes = {
    titulo: 'Horário da equipe',
    nota: noHorarioDaLoja
      ? 'Sempre vale: fora do horário nada toca, o gerente não é avisado (nem pelo WhatsApp) e o "3 min sem resposta" do Direct vira recado, sem tocar · o robô continua respondendo o que sabe (cardápio, horário, taxa, situação do pedido) · o recado guarda a conversa e o resumo · no chat do iFood e da 99 a frase segue a trava da plataforma.'
      : 'O robô atende 24 h no WhatsApp, no Direct e no chat do iFood e da 99. Aqui você diz quando tem gente para os casos.',
    itens: [
      {
        id: 'equipeAtende',
        rotulo: 'A equipe atende',
        tipo: 'selecao',
        opcoes: [
          { v: 'sempre', rotulo: 'Sempre (como hoje)' },
          { v: 'loja', rotulo: 'No horário da loja' },
        ],
        ajuda:
          '"No horário da loja" usa os horários de Delivery › Configurações › Horários de cada loja. Fora dele, o que o robô passaria para a equipe vira recado para a abertura.',
        palavras: 'horário equipe atendimento fora noite recado abertura funcionamento',
      },
      ...(noHorarioDaLoja
        ? ([
            {
              id: 'equipeAntesMin',
              rotulo: 'Começa a atender',
              tipo: 'selecao',
              opcoes: [
                { v: '0', rotulo: 'Quando a loja abre' },
                { v: '30', rotulo: '30 min antes de abrir' },
                { v: '60', rotulo: '1 h antes de abrir' },
              ],
              ajuda: 'Os recados da noite entram na fila nessa hora, pela ordem de chegada, e o aviso toca uma vez só.',
              palavras: 'começa abre antes recado noite fila',
            },
            {
              id: 'equipeDepoisMin',
              rotulo: 'Para de atender',
              tipo: 'selecao',
              opcoes: [
                { v: '0', rotulo: 'Quando a loja fecha' },
                { v: '30', rotulo: '30 min depois de fechar' },
                { v: '60', rotulo: '1 h depois de fechar' },
                { v: '120', rotulo: '2 h depois de fechar' },
              ],
              ajuda:
                'Depois de fechar, a equipe ainda entrega os últimos pedidos. Quem fala de um pedido em andamento vai para a fila na hora, mesmo depois desse tempo.',
              palavras: 'para fecha depois últimos pedidos entrega',
            },
            {
              id: 'equipeTextoFora',
              rotulo: 'Fora do horário, o robô diz',
              tipo: 'texto',
              opcional: true,
              maximo: 300,
              placeholder: FORA_DO_HORARIO_PADRAO,
              ajuda:
                'Quando ele passaria a conversa para a equipe. {volta} vira o dia e a hora em que a equipe volta: "hoje às 17:30", "amanhã às 17:30", "na terça às 17:30". Em branco, vale o texto de exemplo.',
              palavras: 'frase mensagem fora horário volta recado robô diz',
            },
          ] satisfies GrupoDeAjustes['itens'])
        : []),
    ],
  };
  const grupoDa99: GrupoDeAjustes = {
    titulo: '99Food · pedidos do cliente',
    nota: 'Quem responde aos pedidos da 99 na tela Atendimento: gerente e presidente — no computador com a senha, no app com o PIN.',
    itens: [
      {
        id: 'decidirCancelamento',
        rotulo: 'Cancelamento pedido pelo cliente: decidir na fila',
        tipo: 'chave',
        ajuda: valores.decidirCancelamento
          ? 'Ligado (padrão): o pedido vira caso na fila; se ninguém responder em 5 min, a 99 recusa sozinha (regra da 99).'
          : 'Desligado: o Regem aceita o cancelamento na hora e o caso aparece em "Resolvidos hoje".',
        palavras: '99 cancelamento fila',
      },
      {
        id: 'reembolsoRecusarEmHoras',
        rotulo: 'Reembolso pedido pelo cliente: o Regem recusa se ninguém responder em',
        tipo: 'selecao',
        opcoes: horas.map((h) => ({ v: String(h), rotulo: `${h} h` })),
        ajuda: 'O pedido vira caso na fila, com as fotos do cliente. Sem o Regem, a 99 reembolsa sozinha em 24 h.',
        palavras: '99 reembolso tempo horas',
      },
      {
        id: 'reembolsoMotivo',
        rotulo: 'Motivo da recusa automática do reembolso',
        tipo: 'selecao',
        opcoes: opcoesMotivo,
        ajuda: 'Da lista da 99. Se o motivo não vier na lista do pedido, vai "Outro".',
        palavras: '99 reembolso motivo',
      },
      {
        id: 'reembolsoExplicacao',
        rotulo: 'Explicação que a 99 recebe',
        tipo: 'texto',
        opcional: true,
        maximo: 200,
        ajuda: 'Vai junto com o motivo da recusa automática.',
        palavras: '99 reembolso explicação texto',
      },
    ],
  };
  const deNovo = resp?.minutosDeNovo?.length ? resp.minutosDeNovo : DE_NOVO_PADRAO;
  const grupoDoIfood: GrupoDeAjustes = {
    titulo: 'iFood · disputas e chat',
    nota: 'Quem responde à disputa: gerente e presidente — no computador com a senha de quem decide, no app com o PIN.',
    itens: [
      {
        id: 'ifoodChat',
        rotulo: 'Chat oficial do iFood na tela Atendimento',
        tipo: 'chave',
        ajuda: 'Mostra o botão "Chat oficial do iFood" (a tela de chat do próprio iFood). Cada computador autoriza uma vez, com um usuário "Dono" ou "Administrador" do iFood.',
        palavras: 'ifood chat widget conversa',
      },
      {
        id: 'ifoodAvisarDisputa',
        rotulo: 'Avisar o gerente quando chega uma disputa',
        tipo: 'chave',
        ajuda: 'No app de atendimento e no computador de quem é gerente ou presidente, na hora. Disputa sem resposta segue o que o iFood decidir sozinho.',
        palavras: 'ifood disputa aviso gerente',
      },
      {
        id: 'ifoodAvisarDeNovoMin',
        rotulo: 'Avisar de novo quando faltarem',
        tipo: 'selecao',
        opcoes: deNovo.map((m) => ({ v: String(m), rotulo: `${m} min` })),
        ajuda: 'Segundo aviso, se ninguém respondeu.',
        palavras: 'ifood disputa aviso de novo minutos prazo',
      },
      // As avaliações do iFood na fila (06/11/2026; protótipo da Central): nasce desligado.
      ...(typeof resp?.ajusteIfood?.avaliacoes === 'boolean'
        ? [
            {
              id: 'ifoodAvaliacoes',
              rotulo: 'Avaliações do iFood na fila',
              tipo: 'chave' as const,
              ajuda:
                'A avaliação com comentário ou nota até 3 vira caso (nota até 2, urgente), para responder pelo Regem. A resposta fica pública no iFood. Precisa do módulo de avaliações liberado no iFood.',
              palavras: 'ifood avaliação avaliacoes nota comentário estrelas review responder',
            },
          ]
        : []),
    ],
  };
  const deNovoCheguei = resp?.minutosDeNovoCheguei?.length ? resp.minutosDeNovoCheguei : DE_NOVO_CHEGUEI_PADRAO;
  const grupoDoCheguei: GrupoDeAjustes = {
    titulo: 'Retirada · cliente chegou',
    nota: 'Vale para a loja em uso. O som do aviso é o que cada computador escolheu no sino do topo da tela.',
    itens: [
      {
        id: 'chegueiAtivo',
        rotulo: 'Botão "Cheguei" para quem retira',
        tipo: 'chave',
        ajuda:
          'Aparece na página do pedido, em Sua conta › Pedidos e no aviso de pronto do WhatsApp; o Regem também entende "cheguei" escrito. Só em pedido de retirada, no dia. A equipe vê em PDV · Balcão › Retirada / Encomendas.',
        palavras: 'cheguei retirada cliente chegou balcão porta',
      },
      {
        id: 'chegueiPerguntarOnde',
        rotulo: 'Perguntar onde o cliente está',
        tipo: 'chave',
        ajuda: 'No cardápio: no balcão ou na porta (moto ou carro), com "Como te achar?". No WhatsApp não pergunta: o que o cliente escrever vai junto.',
        palavras: 'cheguei onde balcão porta carro moto',
      },
      {
        id: 'chegueiTodasTelas',
        rotulo: 'Onde a equipe é avisada',
        tipo: 'selecao',
        opcoes: [
          { v: 'sim', rotulo: 'Na Retirada, no KDS e em qualquer tela do Regem' },
          { v: 'nao', rotulo: 'Só na Retirada e no KDS' },
        ],
        ajuda: 'O aviso em qualquer tela toca o som do sino de cada computador.',
        palavras: 'cheguei aviso telas kds retirada som',
      },
      {
        id: 'chegueiDeNovoMin',
        rotulo: 'Avisar de novo se ninguém entregar em',
        tipo: 'selecao',
        opcoes: deNovoCheguei.map((m) => ({ v: String(m), rotulo: `${m} min` })),
        ajuda: 'Uma vez, com o tempo de espera. O cliente também pode avisar de novo depois desse tempo.',
        palavras: 'cheguei avisar de novo minutos espera',
      },
    ],
  };
  // Os pedidos do Anota AI (mig 652): o aviso de "ficou pronto" e a conferência do endereço, os dois desligados de fábrica.
  const grupoDoAnotaAi: GrupoDeAjustes = {
    titulo: 'Pedidos do Anota AI',
    nota: 'Vale para a loja em uso.',
    itens: [
      {
        id: 'anotaaiPronto',
        rotulo: 'Avisar quando a retirada ficar pronta',
        tipo: 'chave',
        ajuda:
          'Quando a cozinha marca "Pronto", quem pediu para retirar pelo Anota AI recebe o aviso pelo WhatsApp da loja, uma vez. Para quem escreveu para a loja nas últimas 24 horas, vai como mensagem comum; para os outros, vai pelo modelo aprovado pela Meta, que é cobrado por ela. Se o próprio Anota AI já avisa os seus clientes, deixe desligado.',
        palavras: 'anota ai retirada pronto avisar cliente whatsapp',
      },
      {
        id: 'anotaaiArea',
        rotulo: 'Conferir o endereço que parece fora da área',
        tipo: 'chave',
        ajuda:
          'Na entrada do pedido, o Regem compara o endereço com as áreas desenhadas em Delivery › Configurações › Área de atendimento. O que parece fora, e onde a loja nunca entregou, vira um caso em Atendimento e segura o pedido na cozinha por 10 minutos. Ninguém respondeu, o pedido segue. O Regem nunca cancela nem fala com o cliente sozinho.',
        palavras: 'anota ai endereço fora da área entrega bairro conferir cozinha segurar',
      },
    ],
  };
  // A retirada que ninguém busca (mig 629). O valor gravado entra na lista mesmo fora das opções (nunca some da tela).
  const opcoesDaRetirada = resp?.retiradaOpcoes ?? RETIRADA_OPCOES_PADRAO;
  const comOGravado = (lista: number[], gravado: number | undefined) =>
    [...new Set([...lista, ...(gravado ? [gravado] : [])])].sort((a, b) => a - b);
  const grupoDaRetirada: GrupoDeAjustes = {
    titulo: 'Retirada · pedido que ninguém busca',
    nota: 'Vale para a loja em uso. O tempo só está certo se a equipe tocar em "Entregar" quando o cliente leva o pedido: marcado depois, quem já buscou recebe o lembrete.',
    itens: [
      {
        id: 'retiradaAvisa',
        rotulo: 'Lembrar o cliente que não veio buscar',
        tipo: 'chave',
        ajuda:
          'No primeiro prazo, uma vez, pelo WhatsApp da loja: só quem pediu pelo cardápio online ou pelo WhatsApp e já conversou com a loja por ali. Quem ainda vai pagar é avisado de que o pedido pode ser cancelado; quem já pagou recebe só o lembrete.',
        palavras: 'retirada não buscou lembrar avisar cliente whatsapp atraso',
      },
      {
        id: 'retiradaCaso',
        rotulo: 'Avisar o atendimento no segundo prazo',
        tipo: 'chave',
        ajuda: 'O pedido vira um caso em Atendimento, para falar com o cliente, esperar mais 10 minutos ou cancelar. O Regem nunca cancela sozinho.',
        palavras: 'retirada não buscou caso atendimento cancelar equipe',
      },
      {
        id: 'retiradaPrazo1',
        rotulo: 'Primeiro prazo (atenção)',
        tipo: 'selecao',
        opcoes: comOGravado(opcoesDaRetirada.prazos1, resp?.retirada?.prazo1Min).map((m) => ({ v: String(m), rotulo: `${m} minutos${m === 10 ? ' (padrão)' : ''}` })),
        ajuda: 'O cartão fica amarelo em Balcão › Retirada / Encomendas, com o lembrete ligado ou não.',
        palavras: 'retirada prazo minutos atenção amarelo',
      },
      {
        id: 'retiradaPrazo2',
        rotulo: 'Segundo prazo (não buscou)',
        tipo: 'selecao',
        opcoes: comOGravado(opcoesDaRetirada.prazos2, resp?.retirada?.prazo2Min).map((m) => ({ v: String(m), rotulo: `${m} minutos${m === 20 ? ' (padrão)' : ''}` })),
        ajuda: 'O cartão fica vermelho e o atendimento é avisado. Tem de ser maior que o primeiro.',
        palavras: 'retirada prazo minutos não buscou vermelho',
      },
      {
        id: 'retiradaContaDe',
        rotulo: 'Contar o tempo a partir de',
        tipo: 'selecao',
        opcoes: [
          { v: 'prometida', rotulo: 'Do "Pronto", ou da hora combinada se vier depois (padrão)' },
          { v: 'pronto', rotulo: 'Sempre do "Pronto"' },
        ],
        ajuda: 'O pedido que ficou pronto antes da hora combinada com o cliente não conta como atraso dele. O agendado conta do horário marcado.',
        palavras: 'retirada contar tempo pronto hora combinada prometida',
      },
      {
        id: 'retiradaBloqueia',
        rotulo: 'Bloquear a retirada de quem não busca',
        tipo: 'chave',
        ajuda:
          'Conta o pedido cancelado com o motivo "O cliente não veio buscar", nos últimos 6 meses e na loja onde aconteceu: 1 é atenção, 2 é alerta. A entrega continua liberada. Quem está bloqueado, o motivo e onde: Delivery › Clientes › Retiradas não buscadas.',
        palavras: 'retirada bloquear bloqueado cliente não busca alerta atenção',
      },
      {
        id: 'retiradaBloqueiaCom',
        rotulo: 'Quantos pedidos sem buscar bloqueiam',
        tipo: 'selecao',
        opcoes: comOGravado(opcoesDaRetirada.bloqueiaCom, resp?.retirada?.bloqueiaCom).map((n) => ({ v: String(n), rotulo: `${n} pedidos${n === 3 ? ' (padrão)' : ''}` })),
        ajuda: 'Um gerente ou o presidente libera quando quiser, e a contagem recomeça do zero.',
        palavras: 'retirada bloquear quantos pedidos vezes',
      },
      {
        id: 'retiradaPagaAntes',
        rotulo: 'Bloqueado ainda retira se pagar antes no Pix',
        tipo: 'chave',
        ajuda:
          'Desligado (padrão), quem está bloqueado só pede para entregar, mesmo que queira pagar antes. Ligado, ele só perde o "pagar na retirada". Vale saber: o Código de Defesa do Consumidor (art. 39, IX) trata como abusivo recusar a venda a quem se dispõe a pagar na hora.',
        palavras: 'retirada bloqueado pagar antes pix online',
      },
    ],
  };
  // O valor gravado entra na lista mesmo fora das janelas oferecidas (nunca some da tela).
  const janelasRepetido = [
    ...new Set([...(resp?.repetido?.janelas?.length ? resp.repetido.janelas : JANELAS_REPETIDO_PADRAO), ...(resp?.repetido ? [resp.repetido.minutos] : [])]),
  ].sort((a, b) => a - b);
  const grupoDoRepetido: GrupoDeAjustes = {
    titulo: 'Pedido repetido',
    nota: 'Vale para a loja em uso. Nada vai para a cozinha antes de o cliente responder (cardápio e robô).',
    itens: [
      {
        id: 'repetidoAtivo',
        rotulo: 'Perguntar quando o mesmo cliente faz um pedido igual',
        tipo: 'chave',
        ajuda:
          'No cardápio online e no robô do WhatsApp, o cliente responde antes de o pedido entrar. Nos pedidos do Anota AI, iFood, 99 e Cardápio Web, o pedido entra com o aviso "Possível repetido" no painel, no KDS e na via, até alguém tocar em "São dois pedidos".',
        palavras: 'pedido repetido igual duplicado mesmo cliente perguntar',
      },
      {
        id: 'repetidoMin',
        rotulo: 'Igual dentro de',
        tipo: 'selecao',
        opcoes: janelasRepetido.map((m) => ({ v: String(m), rotulo: m === 30 ? '30 minutos (padrão)' : `${m} minutos` })),
        ajuda:
          'Contado do primeiro pedido. Mesmos produtos, tamanhos, adicionais e quantidades; a observação, o endereço e o pagamento não contam. Pedido cancelado não conta.',
        palavras: 'pedido repetido igual minutos janela tempo',
      },
    ],
  };
  // "Pausa dos pedidos" (F2, mig 393; protótipo `mockups/regem-pausa.html`, vista "Ajustes"): o aviso antes de reabrir.
  const minutosDaPausa = resp?.pausa?.opcoes?.minutos?.length ? resp.pausa.opcoes.minutos : [0, 1, 3, 5, 10];
  const grupoDaPausa: GrupoDeAjustes = {
    titulo: 'Pausa dos pedidos',
    nota: 'Vale para a loja em uso. A pausa se faz no botão "⏸ Pausar" do Delivery › Painel.',
    itens: [
      {
        id: 'pausaAvisoMin',
        rotulo: 'Avisar antes de reabrir',
        tipo: 'selecao',
        opcoes: [...minutosDaPausa.filter((m) => m > 0), ...minutosDaPausa.filter((m) => m === 0)].map((m) => ({
          v: String(m),
          rotulo: m === 0 ? 'Não avisar' : m === 5 ? '5 min antes (padrão)' : `${m} min antes`,
        })),
        ajuda: 'O painel toca o aviso e a faixa fica vermelha quando faltar este tempo para o canal reabrir.',
        palavras: 'pausa pausar reabrir aviso contador minutos antes',
      },
      {
        id: 'pausaSom',
        rotulo: 'Som do aviso',
        tipo: 'selecao',
        opcoes: [
          { v: 'bipe', rotulo: 'Bipe (padrão)' },
          { v: 'campainha', rotulo: 'Campainha' },
        ],
        ajuda: 'Toca no Delivery › Painel com o "🔔 Som on" ligado nele (o navegador só toca depois de um clique na tela).',
        palavras: 'pausa som aviso bipe campainha reabrir',
      },
      // F4 (mig 396): o áudio quando o cliente insiste (só aparece com o servidor que já tem o ajuste).
      ...(typeof resp?.pausa?.audio === 'boolean'
        ? [
            {
              id: 'pausaAudio',
              rotulo: 'Responder em áudio quando o cliente insistir',
              tipo: 'chave' as const,
              ajuda:
                'Se o cliente que recebeu a mensagem da pausa insistir em pedir ou disser que não entendeu, a resposta do atendente vai em áudio no lugar do texto — a mesma voz do atendimento. Uma vez por cliente em cada pausa. No Direct e no Messenger segue em texto.',
              palavras: 'pausa audio áudio voz falar insistir cliente nao entendeu',
            },
          ]
        : []),
      // F3 (mig 394): a mensagem pronta (o protótipo põe este item em primeiro; aqui ele vem por último por ser o maior).
      {
        id: 'pausaMensagem',
        rotulo: 'Mensagem ao cliente durante a pausa',
        tipo: 'livre',
        largo: true,
        ajuda:
          'O atendente manda esta mensagem na primeira vez que o cliente escreve com os pedidos pausados (WhatsApp, Instagram e Messenger — nos dois últimos, sem o negrito). Mudando, ela também aparece no cardápio online. Toque num campo para pôr no texto.',
        desenhar: (v, mudar) => (
          <CampoDaMensagemDaPausa
            valor={String(v ?? '')}
            mudar={mudar}
            padrao={resp?.pausa?.mensagemPadrao ?? ''}
            maximo={resp?.pausa?.mensagemMax ?? 700}
          />
        ),
        palavras: 'pausa mensagem texto cliente aviso whatsapp instagram messenger emoji motivo volta nome',
      },
    ],
  };
  const sonsDoAlterado = resp?.alterado?.sons?.length ? resp.alterado.sons : Object.keys(ROTULO_DO_SOM);
  const grupoDoAlterado: GrupoDeAjustes = {
    titulo: 'Pedido alterado',
    nota: 'O som vale para a loja em uso; o robô, para todas as lojas da empresa. A via "PEDIDO ALTERADO" sai nas impressoras que já imprimiram o pedido.',
    itens: [
      ...(typeof resp?.alterado?.roboMuda === 'boolean'
        ? [
            {
              id: 'alteradoRobo',
              rotulo: 'O robô faz mudanças simples',
              tipo: 'chave' as const,
              ajuda:
                'Pôr, tirar ou trocar um produto e mudar o endereço — quantas vezes o cliente pedir, uma de cada vez —, com o pedido em produção e pago na entrega. Depois que o pedido sai, a mudança de endereço vai para a equipe avisar o entregador; o resto também vai para a equipe (Atendimento › Mudança no pedido).',
              palavras: 'robô whatsapp mudança pedido pôr tirar trocar produto alterar endereço entregador',
            },
          ]
        : []),
      ...(typeof resp?.alterado?.roboCobraPix === 'boolean'
        ? [
            {
              id: 'alteradoRoboPix',
              rotulo: 'O robô cobra no Pix o item posto em pedido já pago',
              tipo: 'chave' as const,
              ajuda:
                'Pedido do cardápio já pago no Pix e ainda em produção: o robô põe o item e manda ao cliente um Pix só da diferença, que vale 10 minutos. A cozinha segura o pedido (e a Central recebe o aviso) até o pagamento cair; pago, o item entra com a via "PEDIDO ALTERADO". Sem pagar, o pedido segue como estava. Precisa de "O robô faz mudanças simples" ligado.',
              palavras: 'robô whatsapp pix adicional item pago diferença cobrar pagamento segurar pedido',
            },
          ]
        : []),
      // Mig 557 (`mockups/regem-estorno-parcial-pix.html`, versão 1 aprovada em 05/12/2026, EP-10): nasce DESLIGADO.
      ...(typeof resp?.alterado?.roboDevolvePix === 'boolean'
        ? [
            {
              id: 'alteradoDevolvePix',
              rotulo: 'O atendente devolve no Pix o item tirado de pedido pago',
              tipo: 'chave' as const,
              ajuda:
                'No pedido pago no Pix e ainda não pronto: tira o item e devolve só o que o cliente pagou por ele, para a conta que pagou. Pedido mínimo, cupom com mínimo, frete grátis, cashback, fidelidade e nota emitida vão para a equipe.',
              palavras: 'robô whatsapp pix devolver devolução estorno parcial tirar item pago reembolso atendente',
            },
          ]
        : []),
      // C12 (mig 529; `mockups/regem-cancelamento-pelo-cliente.html`, aba "Ajuste"): nasce LIGADO, a pedido do dono.
      ...(typeof resp?.alterado?.clienteCancela === 'boolean'
        ? [
            {
              id: 'alteradoClienteCancela',
              rotulo: 'O cliente cancela pelo atendente',
              tipo: 'chave' as const,
              ajuda:
                'Ligado: com o pedido em análise ou em produção há até 20 minutos, o atendente cancela quando o cliente pede (e confirma), pelo mesmo cancelamento do sistema; o Pix pago volta sozinho e a cozinha recebe "Cancelado pelo cliente". Desligado: a cozinha segura o pedido e o cancelamento vai para a equipe (Atendimento). Mais de 20 minutos em produção, pronto ou em rota: sempre com a equipe. Pedidos do iFood e da 99 não entram.',
              palavras: 'cancelar cancelamento cliente atendente whatsapp robô desistiu imprevisto pix estorno pausa',
            },
          ]
        : []),
      // SQ-12 (mig 651; `mockups/regem-mister-autorizacoes.html`, "O que já sai sozinho"): nasce "Sem limite, como hoje".
      ...(resp?.alterado?.cancelaPorDia !== undefined
        ? [
            {
              id: 'alteradoCancelaPorDia',
              rotulo: 'Cancelamentos pelo atendente por dia',
              tipo: 'selecao' as const,
              ajuda: 'Conta em cada loja. Chegou ao limite: o próximo cliente que pedir vai para a equipe (Atendimento), e no dia seguinte volta ao normal. O pedido agendado não entra na conta.',
              opcoes: [{ v: '', rotulo: 'Sem limite, como hoje' }, ...(resp.alterado.cancelaPorDiaOpcoes ?? [3, 5, 10]).map((n) => ({ v: String(n), rotulo: `Até ${n} por dia` }))],
              palavras: 'cancelar cancelamento limite por dia atendente sozinho',
            },
          ]
        : []),
      // C14 (mig 539; `mockups/regem-forma-pagamento-cpf.html`, aba "Ajustes", aprovado em 01/12/2026): nasce LIGADO.
      ...(typeof resp?.alterado?.roboMudaForma === 'boolean'
        ? [
            {
              id: 'alteradoMudaForma',
              rotulo: 'O cliente muda a forma de pagamento pelo atendente',
              tipo: 'chave' as const,
              ajuda:
                'Ligado: o atendente troca a forma de pagar na entrega (dinheiro, cartão na maquininha, vale-refeição) ou divide em duas, com a conferência do cliente; o valor do pedido não muda, e com o pedido já na rua o entregador recebe o recado pelo app. O pedido já pago e o Pix agora vão para a equipe. Desligado: a mudança da forma vai para a equipe. Pedidos do iFood e da 99 não entram.',
              palavras: 'forma pagamento pagar cartão dinheiro maquininha troco dividir duas formas vale refeição atendente whatsapp robô',
            },
          ]
        : []),
      // C14/E4, P1c (CPF-3; mig 539; `mockups/regem-forma-pagamento-cpf.html`, aba "Ajustes", aprovado em 01/12/2026): nasce LIGADO.
      ...(typeof resp?.alterado?.roboTrocaNotaCpf === 'boolean'
        ? [
            {
              id: 'alteradoTrocaNotaCpf',
              rotulo: 'O atendente troca a nota para pôr o CPF',
              tipo: 'chave' as const,
              ajuda:
                'Ligado: quando o cliente pede o CPF na nota de um pedido já feito e a nota emitida pelo Regem saiu sem ele há menos de 30 minutos, o atendente cancela a nota e emite de novo com o CPF. Desligado: o CPF fica no pedido e a troca da nota vai para a equipe (Atendimento). Antes de a nota sair, o CPF entra sempre no pedido; depois de 30 minutos, a nota não pode mais ser trocada.',
              palavras: 'cpf nota fiscal nfc-e cupom fiscal cancelar emitir trocar documento cliente atendente whatsapp robô',
            },
          ]
        : []),
      {
        id: 'alteradoSom',
        rotulo: 'Som do KDS no pedido alterado',
        tipo: 'selecao',
        opcoes: sonsDoAlterado.map((s) => ({ v: s, rotulo: ROTULO_DO_SOM[s] ?? s })),
        ajuda: 'O aviso grande "PEDIDO ALTERADO" fica no cartão até alguém da cozinha tocar em Visto.',
        palavras: 'pedido alterado mudança som kds visto cozinha aviso',
      },
    ],
  };
  // A ponte do chat (mig 366): as pontes da loja em uso; "Escolher os PCs" só com alguma cadastrada.
  const pontes = resp?.ponte?.pontes ?? [];
  const padroes = resp?.ponte?.padroes;
  const escolher = valores.ponteOnde === 'escolher';
  const principalAtual = String(valores.pontePrincipal ?? '');
  const rotuloDaPonte = (p: PonteDaLoja) => `${p.nome}${!p.viva ? ' · sem sinal agora' : p.pausadaEm ? ' · pausada no PC' : ''}`;
  const grupoDaPonte: GrupoDeAjustes = {
    titulo: 'iFood e 99 · chat pela ponte',
    nota: 'Sempre vale, não se desliga (protege a conta da loja na plataforma): nunca telefone, WhatsApp, Instagram nem link no chat · no máximo 3 avisos por pedido · a conversa não entra em campanha.',
    itens: [
      {
        id: 'ponteLigada',
        rotulo: 'Ponte do chat',
        tipo: 'chave',
        ajuda:
          'O programa Regem · Ponte do chat, no PC da loja, fica com o iFood e a 99 abertos e manda os avisos abaixo pelo chat de cada plataforma. Desligada, nada sai pelo chat do iFood nem da 99.',
        palavras: 'ponte chat ifood 99 programa pc ligar',
      },
      {
        id: 'ponteOnde',
        rotulo: 'Onde a ponte roda',
        tipo: 'selecao',
        opcoes: [{ v: 'auto', rotulo: 'Automático (recomendado)' }, ...(pontes.length || escolher ? [{ v: 'escolher', rotulo: 'Escolher os PCs' }] : [])],
        ajuda: pontes.length
          ? 'Automático: o Regem usa os PCs onde a ponte está aberta e logada. No iFood, a principal manda as mensagens; a reserva assume sozinha se a principal ficar 2 min sem sinal. A 99 aceita um login só: ela fica na ponte do PC onde a loja usa a 99, sem reserva. Vale para a loja em uso; cada PC aparece em Configurações › Equipamentos.'
          : 'Nenhum PC está cadastrado como ponte nesta loja: cadastre e pareie o PC em Configurações › Equipamentos, como "Ponte do chat".',
        palavras: 'ponte onde pc principal reserva automático escolher',
      },
      ...(escolher
        ? [
            {
              id: 'pontePrincipal',
              rotulo: 'PC principal',
              tipo: 'selecao' as const,
              opcoes: [...(principalAtual ? [] : [{ v: '', rotulo: 'Escolha o PC' }]), ...pontes.map((p) => ({ v: p.id, rotulo: rotuloDaPonte(p) }))],
              ajuda: 'Onde o iFood e a 99 ficam abertos no dia a dia.',
              palavras: 'ponte pc principal',
            },
            {
              id: 'ponteReserva',
              rotulo: 'PC de reserva (iFood)',
              tipo: 'selecao' as const,
              opcoes: [{ v: '', rotulo: 'Nenhum' }, ...pontes.filter((p) => p.id !== principalAtual).map((p) => ({ v: p.id, rotulo: rotuloDaPonte(p) }))],
              ajuda: 'Assume o chat do iFood quando a principal desliga, por exemplo o PC do delivery à noite. A 99 não tem reserva: ela aceita um login só.',
              palavras: 'ponte pc reserva ifood',
            },
          ]
        : []),
      {
        id: 'ponteSaiu',
        rotulo: 'Aviso "saiu para entrega" no chat',
        tipo: 'chave',
        ajuda: 'Sai quando o Regem despacha o pedido de entrega da loja, com a previsão do rastreio. Quando o entregador é do iFood ou da 99, quem avisa é a plataforma.',
        palavras: 'aviso saiu entrega despacho chat ifood 99',
      },
      {
        id: 'ponteSaiuTexto',
        rotulo: 'Texto do "saiu para entrega"',
        tipo: 'texto',
        opcional: true,
        maximo: 300,
        placeholder: padroes?.saiu,
        ajuda: 'Em branco, vai o texto padrão (o que aparece apagado no campo). {hora} vira a previsão — sem previsão, essa frase fica de fora; {nome}, o primeiro nome do cliente.',
        palavras: 'texto aviso saiu entrega',
      },
      {
        id: 'ponteChegando',
        rotulo: 'Aviso "o entregador está chegando" no chat',
        tipo: 'chave',
        ajuda:
          'Sai quando o entregador da loja chega perto da posição que o iFood e a 99 mandam no pedido (o raio de chegada do app do entregador, 70 m de padrão) ou toca em "estou chegando". Só em entrega da loja.',
        palavras: 'aviso chegando entregador chegou porta chat',
      },
      {
        id: 'ponteChegandoTexto',
        rotulo: 'Texto do "o entregador está chegando"',
        tipo: 'texto',
        opcional: true,
        maximo: 300,
        placeholder: padroes?.chegando,
        ajuda: 'Em branco, vai o texto padrão. {nome} vira o primeiro nome do cliente.',
        palavras: 'texto aviso chegando entregador',
      },
      {
        id: 'ponteObrigado',
        rotulo: 'Agradecer depois da entrega',
        tipo: 'chave',
        ajuda:
          'Só no iFood: sai quando o pedido é entregue (ou concluído na plataforma). A 99 fecha a conversa quando o pedido termina, e não há mais onde escrever. É só o agradecimento: a avaliação é pedida pela própria plataforma.',
        palavras: 'agradecer obrigado entrega chat',
      },
      {
        id: 'ponteObrigadoTexto',
        rotulo: 'Texto do agradecimento',
        tipo: 'texto',
        opcional: true,
        maximo: 300,
        placeholder: padroes?.obrigado,
        ajuda: 'Em branco, vai o texto padrão. {nome} vira o primeiro nome do cliente.',
        palavras: 'texto agradecimento obrigado',
      },
      {
        id: 'ponteRobo',
        rotulo: 'Robô responde no chat',
        tipo: 'chave',
        ajuda:
          'O robô responde o "cadê meu pedido?" com o dado do pedido (em preparo, saiu às tantas, a previsão), no máximo 2 vezes por pedido por hora. Qualquer outra mensagem vira caso na fila do Atendimento, e o robô avisa o cliente que chamou a equipe. Com o caso aberto, ele fica quieto.',
        palavras: 'robo robô responder automatico chat ifood 99 cade pedido previsao',
      },
      // F5 (mig 383; protótipo v14): as frases prontas de hoje ou o atendente virtual — o mesmo robô do WhatsApp.
      {
        id: 'ponteRoboModo',
        rotulo: 'Quem responde no chat',
        tipo: 'selecao',
        opcoes: [
          { v: 'regras', rotulo: 'Frases prontas (como hoje)' },
          { v: 'atendente', rotulo: 'Atendente virtual' },
        ],
        ajuda:
          'Vale com "Robô responde no chat" ligado. Frases prontas: o "cadê meu pedido?" com o dado do pedido; o resto chama a equipe (como hoje). Atendente virtual: o mesmo do WhatsApp, com o dado do pedido, o perfil do chat e o que a loja ensinou — tudo o que ele escreve passa pela trava da plataforma (o que ela barra vira a frase pronta); sem resposta dele em 2 min, o caso abre para a equipe.',
        palavras: 'quem responde chat atendente virtual ia inteligencia frases prontas ifood 99',
      },
    ],
  };
  // Gerente no WhatsApp (mig 375): os avisos (5a) e a decisão por botão, com o limite do que devolve dinheiro (5b).
  const grupoDoGestor: GrupoDeAjustes | null = resp?.gestorWa
    ? {
        titulo: 'Gerente no WhatsApp',
        nota: 'Sempre vale: a resposta só vale do número ligado, de quem ainda é gerente ou presidente, com acesso · confirmação em dois toques · uma resposta por caso · fica no caso como "pelo WhatsApp" · o que o gestor responde aos avisos não vai ao robô nem vira conversa de cliente · PARAR AVISOS no WhatsApp para os avisos, VOLTAR AVISOS religa.',
        itens: [
          {
            id: 'gestorWaLigado',
            rotulo: 'Avisar e decidir pelo WhatsApp',
            tipo: 'chave',
            ajuda:
              'O WhatsApp da loja manda ao WhatsApp de cada gestor ligado abaixo o que pede uma decisão, com os botões para responder ali mesmo, e o caso que ninguém pegou. Desligado, o aviso fica só no Regem e no app de atendimento.',
            palavras: 'gerente whatsapp aviso decidir botão celular presidente decisão',
          },
          {
            id: 'gestorWaDecisoes',
            rotulo: 'Decisões com prazo',
            tipo: 'chave',
            ajuda:
              'Disputa do iFood, cancelamento e reembolso pedidos na 99 e cancelamento pedido no cardápio online, com os botões (na conexão por QR code, uma enquete). A primeira resposta vale; quem tocar depois fica sabendo quem já respondeu. A proposta da disputa (crédito, outro valor, mais tempo) fica no Regem.',
            palavras: 'gerente whatsapp disputa ifood 99 cancelamento reembolso prazo botões enquete',
          },
          {
            id: 'gestorWaNinguemPegou',
            rotulo: 'Caso que ninguém pegou',
            tipo: 'chave',
            ajuda: 'Pelo nível do caso, como manda o grupo "Triagem · avisar o gerente" — com o nível escrito e o porquê. Vai só o aviso, com o link do caso; não sai se alguém pegar antes, e quem pegar avisa a quem foi avisado.',
            palavras: 'gerente whatsapp ninguém pegou fila espera',
          },
          {
            id: 'gestorWaLimite',
            rotulo: 'Aceitar pelo WhatsApp até',
            tipo: 'selecao',
            opcoes: LIMITES_DO_GESTOR_WA,
            ajuda:
              'Vale para o que devolve dinheiro: aceitar a disputa, o cancelamento ou o reembolso. Acima disso, a mensagem traz só "Recusar" e o link para aceitar no Regem com a senha. Recusar não tem limite.',
            palavras: 'gerente whatsapp limite valor aceitar reembolso dinheiro',
          },
        ],
        depois: (
          <QuemRecebeNoWhatsapp
            grupo={resp.gestorWa}
            // Só a lista muda (ligar/desligar alguém): o que está na tela e ainda não foi salvo fica como está.
            aoMudar={(g) => setResp((r) => (r ? { ...r, gestorWa: g } : r))}
          />
        ),
      }
    : null;
  // O copiloto (mig 376; protótipo v5): a sugestão de resposta no caso; nasce desligado.
  const grupoDoCopiloto: GrupoDeAjustes | null = resp?.copiloto
    ? {
        titulo: 'Copiloto',
        nota: resp.copiloto.disponivel
          ? 'Sempre vale: ao modelo vai só o primeiro nome do cliente, a conversa e o pedido — nunca telefone, endereço nem pagamento · a sugestão nunca é enviada sozinha · cada sugestão pedida fica no histórico do caso.'
          : 'O copiloto ainda não está disponível: a distribuição Regem liga o modelo de IA. Você pode deixar ligado; o botão aparece quando ele estiver pronto.',
        itens: [
          {
            id: 'copilotoLigado',
            rotulo: 'Sugerir resposta no caso',
            tipo: 'chave',
            ajuda:
              'O botão "✨ Sugerir resposta" escreve uma sugestão com a conversa, o pedido (situação, horários, entregador) e as respostas prontas. Nada sai sozinho: a pessoa confere, muda e envia. No chat do iFood e da 99, a sugestão segue as regras da plataforma.',
            palavras: 'copiloto sugestão resposta ia inteligência artificial sugerir atendimento',
          },
        ],
      }
    : null;
  // "Fotos do cliente" (mig 442; protótipo `mockups/regem-atendente-alergenos-agendado.html`, parte 3 — decisões F1, F6 e F7):
  // a leitura da foto que chega no WhatsApp e o "Mandar print de ajuda" (D3, F4) — os dois nascem desligados.
  const grupoDasFotos: GrupoDeAjustes | null = resp?.fotos
    ? {
        titulo: 'Fotos do cliente',
        nota: resp.fotos.liberadaNaDistribuicao
          ? `Sempre vale: só no WhatsApp · até ${resp.fotos.limitePorDia} fotos lidas por cliente por dia (depois o atendente pede para escrever) · o Regem guarda só a descrição em texto, nunca a foto (a foto continua na conversa do WhatsApp da loja) · ${
              graph?.ligacao
                ? 'com o DMS Graph ligado, a foto é lida dentro da franquia dele; a chave de IA da empresa fica de reserva, menos de R$ 0,01 por foto lida (o gasto aparece em Mister › IA e uso).'
                : 'sai da chave de IA da empresa, menos de R$ 0,01 por foto lida (o gasto aparece em Mister › IA e uso).'
            }`
          : 'A leitura de fotos ainda não foi liberada pela distribuição Regem. Você pode deixar ligado: ela começa quando for liberada.',
        itens: [
          {
            id: 'fotosLer',
            rotulo: 'Ler as fotos que o cliente manda',
            tipo: 'chave',
            ajuda:
              'O atendente virtual passa a entender a foto ou o print que chega no WhatsApp — um erro do cardápio, um pedido com problema — e responde de acordo. Na foto de pedido com problema, ele chama a equipe e o caso mostra "O que a foto mostra". Desligado, ele diz que não consegue ver e pede para o cliente escrever, como hoje.',
            palavras: 'foto fotos imagem print leitura ler ia inteligência artificial cliente atendente virtual',
          },
          // D3 — decisão F4: liga/desliga próprio, separado de "Ler as fotos", nascendo desligado; não usa IA nem gasta.
          {
            id: 'fotosPrint',
            rotulo: 'Mandar print de ajuda',
            tipo: 'chave',
            ajuda:
              'Quando o cliente trava num passo do cardápio, o atendente manda a imagem daquele passo com as marcações. No máximo um print por resposta, sempre com uma frase e a oferta de montar o pedido pela conversa. As imagens são de uma loja de demonstração, iguais para todas as lojas.',
            palavras: 'print ajuda imagem passo cardápio tela travou não consigo finalizar atendente virtual',
          },
          // O DMS Graph (G5b; protótipo `mockups/regem-graph-clique.html`, vista 1): quem lê a foto agora e o caminho do cartão.
          ...(graph?.ligado
            ? [
                {
                  id: 'fotosQuemLe',
                  rotulo: 'Quem lê as fotos agora',
                  tipo: 'livre' as const,
                  ajuda: quemLeAgora(graph).texto,
                  palavras: 'dms graph foto fotos quem lê leitura ia reserva franquia',
                  desenhar: () => <QuemLeAsFotos s={graph} />,
                },
              ]
            : []),
        ],
      }
    : null;
  // O Instagram Direct (mig 377; protótipo v7): conectar a conta profissional da loja e "Mensagens do Direct na fila".
  // O robô no Direct (mig 378; protótipo v8): "Robô responde no Direct" (nasce desligado) e "Cardápio que o robô usa"
  // (só com mais de um cardápio — com um, é ele).
  const ig = resp?.instagram ?? null;
  const cardapiosDoRobo = ig?.cardapios ?? [];
  const grupoDoInstagram: GrupoDeAjustes | null = ig
    ? {
        titulo: 'Instagram · Direct e comentários',
        nota: 'Sempre vale (regras do Instagram e do robô): a loja só responde a quem escreveu primeiro · até 24 h depois da última mensagem do cliente · as mensagens seguem no app do Instagram também · o acesso fica com a Regem, cifrado, e é renovado sozinho · o robô fica quieto enquanto a conversa está com alguém (caso aberto ou resposta da loja pelo app do Instagram) · se o robô não responder em 3 min, a conversa vira caso · nos comentários: uma resposta da loja por comentário, uma mensagem no Direct por comentário (até 7 dias depois dele), nada se apaga sozinho e os comentários da própria loja e das lives ficam de fora · nas marcações: a foto e o vídeo são analisados e descartados (fica só o texto), a IA nunca identifica pessoas, e perfil privado e marcação na própria foto sem o @ o Instagram não manda.',
        itens: [
          {
            id: 'instagramConta',
            rotulo: 'Instagram da loja',
            tipo: 'livre',
            ajuda: situacaoDoInstagram(ig),
            palavras: 'instagram direct conectar conta perfil mensagens',
            desenhar: () => <ContaDoInstagram estado={ig} aoMudar={(e) => setResp((r) => (r ? { ...r, instagram: e } : r))} />,
          },
          ...(ig.conta
            ? [
                {
                  id: 'instagramRobo',
                  rotulo: 'Robô responde no Direct',
                  tipo: 'chave' as const,
                  ajuda: `O mesmo robô do WhatsApp responde primeiro: horário, área de entrega e taxa, o que tem no cardápio e o link do cardápio para pedir. O Instagram não diz quem é o cliente, então no Direct o robô não vê pedido nem cadastro: "cadê meu pedido", reclamação, encomenda e "quero falar com alguém" viram caso, com o resumo. Sem áudio por enquanto (ele pede para escrever).${
                    ig.roboDisponivel === false ? ' A Regem ainda está ligando o robô no Direct: até lá, ligado aqui, as conversas viram caso para a equipe.' : ''
                  }`,
                  palavras: 'instagram direct robô robo responder automático ia',
                },
                ...(cardapiosDoRobo.length > 1
                  ? [
                      {
                        id: 'instagramCardapio',
                        rotulo: 'Cardápio que o robô usa',
                        tipo: 'selecao' as const,
                        opcoes: [{ v: '', rotulo: 'Escolha o cardápio' }, ...cardapiosDoRobo.map((c) => ({ v: c.id, rotulo: c.ativo ? c.nome : `${c.nome} (desligado)` }))],
                        ajuda: 'O Instagram é da empresa; o horário, a taxa e o link saem do cardápio desta loja. Sem escolher, o robô não liga no Direct.',
                        palavras: 'instagram direct robô cardápio loja',
                      },
                    ]
                  : []),
                {
                  id: 'instagramFila',
                  rotulo: 'Mensagens do Direct na fila',
                  tipo: 'chave' as const,
                  ajuda: 'Com o robô desligado: cada conversa nova do Direct vira caso, com o perfil do cliente. Com o robô ligado: vira caso só o que ele passa para a equipe ou quando alguém assume a conversa. A resposta sai pelo Instagram da loja. Desligado (e sem o robô), as mensagens continuam só no app do Instagram.',
                  palavras: 'instagram direct fila caso mensagens',
                },
                // F6 (mig 384; protótipo v15): os COMENTÁRIOS dos posts. Sem a permissão nova (conta conectada antes), a
                // linha pede para reconectar (o botão "Reconectar" fica na linha da conta, acima) e o robô não liga.
                {
                  id: 'instagramCmEstado',
                  rotulo: 'Comentários dos posts',
                  tipo: 'livre' as const,
                  ajuda: ig.comentarios?.permitido
                    ? 'Liberados: os comentários dos posts aparecem no botão "💬 Comentários", no topo do Atendimento.'
                    : 'Falta a permissão de comentários: o Instagram foi conectado antes de ela existir. Toque em "Reconectar" (acima) e permita os comentários.',
                  palavras: 'instagram comentários comentario post posts permissão reconectar',
                  desenhar: () => (
                    <span className={`text-sm font-semibold ${ig.comentarios?.permitido ? 'text-foreground' : 'text-destructive'}`}>
                      {ig.comentarios?.permitido ? '✅ Liberados' : 'Precisa reconectar'}
                    </span>
                  ),
                },
                ...(ig.comentarios?.permitido
                  ? [
                      {
                        id: 'instagramCmRobo',
                        rotulo: 'Robô responde comentários',
                        tipo: 'chave' as const,
                        ajuda: `O mesmo atendente virtual responde no post, em 1 ou 2 frases: agradece o elogio e tira a dúvida simples (horário, cardápio, entrega). Pedido, reclamação ou dado pessoal ele não trata em público: manda uma mensagem no Direct da pessoa e chama a equipe. Ofensivo ou propaganda ele não responde (a equipe decide esconder). Até 30 respostas por hora.${
                          ig.roboDisponivel === false ? ' A Regem ainda está ligando o robô: até lá, os comentários chegam todos em "Sem resposta".' : ''
                        }`,
                        palavras: 'instagram comentários robô robo responder automático ia post',
                      },
                      {
                        id: 'instagramCmFila',
                        rotulo: 'Comentário que pede a equipe vira caso',
                        tipo: 'chave' as const,
                        ajuda: 'Quando o robô chama a equipe por causa de um comentário, ele vira caso na fila, com o post e o resumo. Desligado, a pessoa recebe a mensagem no Direct e o comentário fica só na lista "💬 Comentários".',
                        palavras: 'instagram comentários fila caso equipe',
                      },
                    ]
                  : []),
                // As MARCAÇÕES (mig 387; protótipo v18): nascem desligadas. A menção no story chega no Direct (não depende da
                // permissão dos comentários); o @ no post de outra pessoa chega com os comentários (só aparece com ela).
                {
                  id: 'instagramMarcStory',
                  rotulo: 'Agradecer quem marca a loja no story',
                  tipo: 'chave' as const,
                  ajuda: `A menção no story chega no Direct. Na foto, a IA olha a imagem e o atendente virtual agradece com uma frase sob medida (o lanche, o lugar, o clima — nunca as pessoas). No vídeo, sai o agradecimento padrão. Se parecer reclamação, não manda nada: vira caso na fila, com o que a IA viu. Com a conversa com alguém, fica quieto.${
                    ig.marcacoes?.ia === false ? ' A Regem ainda está liberando a IA de imagem: até lá, sai sempre o agradecimento padrão.' : ''
                  }`,
                  palavras: 'instagram marcação marcacao story menção mencao agradecer ia imagem foto vídeo',
                },
                ...(ig.marcacoes?.postPermitido
                  ? [
                      {
                        id: 'instagramMarcPost',
                        rotulo: 'Sugerir comentário nas marcações',
                        tipo: 'chave' as const,
                        ajuda: `Quando alguém marca a loja (@) num post, reels ou comentário, a marcação aparece em "💬 Comentários › Marcações" com uma sugestão de comentário escrita pela IA olhando a imagem (no vídeo, a capa). Nada sai sozinho: a equipe publica ou ignora.${
                          ig.marcacoes?.ia === false ? ' A Regem ainda está liberando a IA de imagem: até lá, as marcações chegam sem sugestão.' : ''
                        }`,
                        palavras: 'instagram marcação marcacao arroba post reels comentário sugestão sugerir ia',
                      },
                    ]
                  : []),
              ]
            : []),
        ],
      }
    : null;
  // O Messenger da página do Facebook (mig 386; protótipo v17): conectar (com mais de uma página, escolher qual), o robô
  // (nasce desligado), o cardápio (só com mais de um) e "Mensagens do Messenger na fila".
  const fb = resp?.messenger ?? null;
  const cardapiosDoFb = fb?.cardapios ?? [];
  const grupoDoMessenger: GrupoDeAjustes | null = fb
    ? {
        titulo: 'Messenger do Facebook',
        nota: 'Sempre vale (regras do Messenger e do robô): a loja só responde a quem escreveu primeiro · até 24 h depois da última mensagem do cliente · as mensagens seguem na caixa de entrada da página também · o acesso fica com a Regem, cifrado · o robô fica quieto enquanto a conversa está com alguém (caso aberto ou resposta pela página no Facebook) · se o robô não responder em 3 min, a conversa vira caso.',
        itens: [
          {
            id: 'messengerConta',
            rotulo: 'Página do Facebook',
            tipo: 'livre',
            ajuda: situacaoDoMessenger(fb),
            palavras: 'facebook messenger página pagina conectar mensagens',
            desenhar: () => <ContaDoMessenger estado={fb} escolherAgora={escolherPagina} aoMudar={(e) => setResp((r) => (r ? { ...r, messenger: e } : r))} />,
          },
          ...(fb.conta
            ? [
                {
                  id: 'messengerRobo',
                  rotulo: 'Robô responde no Messenger',
                  tipo: 'chave' as const,
                  ajuda: `O mesmo atendente virtual do WhatsApp responde primeiro: horário, área de entrega e taxa, o cardápio e o link para pedir. O Facebook não diz quem é o cliente, então o robô não vê pedido nem cadastro: "cadê meu pedido", reclamação, encomenda e "quero falar com alguém" viram caso, com o resumo.${
                    fb.roboDisponivel === false ? ' A Regem ainda está ligando o robô: até lá, ligado aqui, as conversas viram caso para a equipe.' : ''
                  }`,
                  palavras: 'messenger facebook robô robo responder automático ia',
                },
                ...(cardapiosDoFb.length > 1
                  ? [
                      {
                        id: 'messengerCardapio',
                        rotulo: 'Cardápio que o robô usa',
                        tipo: 'selecao' as const,
                        opcoes: [{ v: '', rotulo: 'Escolha o cardápio' }, ...cardapiosDoFb.map((c) => ({ v: c.id, rotulo: c.ativo ? c.nome : `${c.nome} (desligado)` }))],
                        ajuda: 'A página é da empresa; o horário, a taxa e o link saem do cardápio desta loja. Sem escolher, o robô não liga no Messenger.',
                        palavras: 'messenger facebook robô cardápio loja',
                      },
                    ]
                  : []),
                {
                  id: 'messengerFila',
                  rotulo: 'Mensagens do Messenger na fila',
                  tipo: 'chave' as const,
                  ajuda: 'Com o robô desligado: cada conversa nova vira caso, com o nome do cliente. Com o robô ligado: vira caso só o que ele passa para a equipe. A resposta sai pela página. Desligado (e sem o robô), as mensagens ficam só na caixa de entrada da página.',
                  palavras: 'messenger facebook fila caso mensagens',
                },
              ]
            : []),
        ],
      }
    : null;
  const grupos: GrupoDeAjustes[] = [
    ...(resp?.equipe ? [grupoDaEquipe] : []),
    ...(resp?.perfis ? [grupoDoPerfil] : []),
    ...(resp?.assuntos ? [grupoDosAssuntos] : []),
    ...(resp?.cheguei?.temCardapio ? [grupoDoCheguei] : []),
    ...(resp?.retirada?.temCardapio ? [grupoDaRetirada] : []),
    ...(resp?.anotaai?.temCardapio && resp.anotaai.ligado ? [grupoDoAnotaAi] : []),
    grupoDaFila,
    // A triagem (mig 534): os quatro grupos do protótipo, logo depois de "Fila e avisos".
    ...(resp?.triagem ? gruposDaTriagem() : []),
    ...(grupoDoGestor ? [grupoDoGestor] : []),
    ...(grupoDoCopiloto ? [grupoDoCopiloto] : []),
    ...(grupoDasFotos ? [grupoDasFotos] : []),
    ...(grupoDoMessenger ? [grupoDoMessenger] : []),
    ...(grupoDoInstagram ? [grupoDoInstagram] : []),
    ...(resp?.ponte && (resp.conectadoIfood || resp.conectado99) ? [grupoDaPonte] : []),
    ...(resp?.conectadoIfood ? [grupoDoIfood] : []),
    ...(resp?.conectado99 ? [grupoDa99] : []),
    ...(resp?.repetido?.temCardapio ? [grupoDoRepetido] : []),
    ...(resp?.alterado ? [grupoDoAlterado] : []),
    ...(resp?.pausa?.temCardapio ? [grupoDaPausa] : []),
  ];

  async function salvar() {
    const chaves = alterados(grupos, valores, salvos);
    if (!chaves.length || salvando) return;
    const enviados = valores;
    setSalvando(true);
    setErro('');
    // Cada grupo vai com o seu dono (a fila na configuração do robô, o iFood e a 99 nas integrações) — só o que mudou.
    const fila: Record<string, unknown> = {};
    const equipe: Record<string, unknown> = {};
    const perfis: Partial<Record<CanalDoPerfil, Partial<PerfilDoCanal>>> = {};
    const assuntos: Partial<Record<Assunto, Partial<AjusteDoAssunto>>> = {};
    const ifood: Record<string, unknown> = {};
    const ajuste99: Record<string, unknown> = {};
    const cheguei: Record<string, unknown> = {};
    const retirada: Record<string, unknown> = {}; // a retirada que ninguém busca (mig 629)
    const anotaai: Record<string, unknown> = {}; // os pedidos do Anota AI (mig 652)
    const repetido: Record<string, unknown> = {};
    const pausa: { minutos?: number; som?: string; mensagem?: string | null; audio?: boolean } = {}; // "Pausa dos pedidos" (F2–F4, migs 393/394/396)
    let alterado: {
      som?: string;
      roboMuda?: boolean;
      roboCobraPix?: boolean;
      clienteCancela?: boolean;
      cancelaPorDia?: number | null;
      roboMudaForma?: boolean;
      roboTrocaNotaCpf?: boolean;
      roboDevolvePix?: boolean;
    } | null = null;
    const gestorWa: Record<string, boolean | number | null> = {};
    let copiloto: { ligado: boolean } | null = null;
    let foraDoAssunto: { limite: number } | null = null; // "Papo fora do assunto" (mig 575)
    let fotos: { ler?: boolean; printAjuda?: boolean } | null = null;
    let instagram: {
      filaLigada?: boolean;
      roboResponde?: boolean;
      cardapioId?: string | null;
      comentarios?: { roboResponde?: boolean; naFila?: boolean };
      marcacoes?: { story?: boolean; post?: boolean };
    } | null = null;
    let messenger: { filaLigada?: boolean; roboResponde?: boolean; cardapioId?: string | null } | null = null;
    const ponte: {
      ligada?: boolean;
      roboResponde?: boolean;
      roboModo?: 'regras' | 'atendente';
      onde?: string;
      principalId?: string | null;
      reservaId?: string | null;
      avisos?: Partial<Record<MotivoDoAviso, { ligado?: boolean; texto?: string | null }>>;
    } = {};
    // O papel dos PCs vai inteiro quando qualquer parte mudou (a escolha é uma só; o servidor confere as três juntas).
    if (chaves.some((k) => DO_PAPEL_DA_PONTE.includes(k))) {
      ponte.onde = String(valores.ponteOnde);
      if (ponte.onde === 'escolher') {
        ponte.principalId = String(valores.pontePrincipal ?? '') || null;
        ponte.reservaId = String(valores.ponteReserva ?? '') || null;
      }
    }
    // A triagem (mig 534): só o que mudou, num grupo; o servidor confere a ordem dos tempos e os limites antes de gravar.
    const triagem = triagemParaSalvar(chaves.filter((k) => CHAVES_DA_TRIAGEM.includes(k)), valores);
    for (const k of chaves) {
      if (DO_PAPEL_DA_PONTE.includes(k)) continue;
      if (CHAVES_DA_TRIAGEM.includes(k)) continue;
      if (k === 'ponteLigada') {
        ponte.ligada = valores[k] === true;
        continue;
      }
      if (k === 'ponteRobo') {
        ponte.roboResponde = valores[k] === true;
        continue;
      }
      if (k === 'ponteRoboModo') {
        ponte.roboModo = valores[k] === 'atendente' ? 'atendente' : 'regras';
        continue;
      }
      if (DO_AVISO_DA_PONTE[k]) {
        const [m, campo] = DO_AVISO_DA_PONTE[k];
        const avisos = (ponte.avisos ??= {});
        avisos[m] = { ...avisos[m], [campo]: campo === 'ligado' ? valores[k] === true : String(valores[k] ?? '').trim() || null };
        continue;
      }
      if (DO_GESTOR_WA[k]) {
        gestorWa[DO_GESTOR_WA[k]] = valores[k] === true;
        continue;
      }
      if (k === 'gestorWaLimite') {
        gestorWa.limiteCentavos = valores[k] === 'sem' ? null : Number(valores[k]);
        continue;
      }
      if (k === 'copilotoLigado') {
        copiloto = { ligado: valores[k] === true };
        continue;
      }
      if (k === 'foraDoAssunto') {
        foraDoAssunto = { limite: Number(valores[k]) };
        continue;
      }
      if (k === 'fotosLer') {
        fotos = { ...(fotos ?? {}), ler: valores[k] === true };
        continue;
      }
      if (k === 'fotosPrint') {
        fotos = { ...(fotos ?? {}), printAjuda: valores[k] === true };
        continue;
      }
      if (k === 'instagramFila') {
        instagram = { ...(instagram ?? {}), filaLigada: valores[k] === true };
        continue;
      }
      if (k === 'instagramRobo') {
        instagram = { ...(instagram ?? {}), roboResponde: valores[k] === true };
        continue;
      }
      if (k === 'instagramCardapio') {
        instagram = { ...(instagram ?? {}), cardapioId: String(valores[k] ?? '') || null };
        continue;
      }
      if (k === 'instagramCmRobo' || k === 'instagramCmFila') {
        const campo = k === 'instagramCmRobo' ? 'roboResponde' : 'naFila';
        instagram = { ...(instagram ?? {}), comentarios: { ...(instagram?.comentarios ?? {}), [campo]: valores[k] === true } };
        continue;
      }
      if (k === 'instagramMarcStory' || k === 'instagramMarcPost') {
        const campo = k === 'instagramMarcStory' ? 'story' : 'post';
        instagram = { ...(instagram ?? {}), marcacoes: { ...(instagram?.marcacoes ?? {}), [campo]: valores[k] === true } };
        continue;
      }
      if (k === 'instagramConta' || k === 'instagramCmEstado') continue; // mudam pelos botões da conta, não pelo salvar
      if (k === 'messengerFila') {
        messenger = { ...(messenger ?? {}), filaLigada: valores[k] === true };
        continue;
      }
      if (k === 'messengerRobo') {
        messenger = { ...(messenger ?? {}), roboResponde: valores[k] === true };
        continue;
      }
      if (k === 'messengerCardapio') {
        messenger = { ...(messenger ?? {}), cardapioId: String(valores[k] ?? '') || null };
        continue;
      }
      if (k === 'messengerConta') continue; // muda pelos botões da página, não pelo salvar
      if (DO_ASSUNTO[k]) {
        // Só o campo que mudou, do assunto dele; o texto em branco volta a null (o padrão).
        const [assunto, campo] = DO_ASSUNTO[k];
        assuntos[assunto] = { ...assuntos[assunto], [campo]: campo === 'texto' ? String(valores[k] ?? '').trim() || null : String(valores[k]) };
        continue;
      }
      if (DO_PERFIL[k]) {
        // Só o campo que mudou, do canal dele; o jeito em branco volta a null (sem jeito).
        const [canal, campo] = DO_PERFIL[k];
        const v = campo === 'jeito' ? String(valores[k] ?? '').trim() || null : String(valores[k]);
        perfis[canal] = { ...perfis[canal], [campo]: v };
        continue;
      }
      if (DA_EQUIPE[k]) {
        // As folgas vão em minutos; o texto em branco volta ao padrão (null).
        equipe[DA_EQUIPE[k]] =
          k === 'equipeAntesMin' || k === 'equipeDepoisMin' ? Number(valores[k]) : k === 'equipeTextoFora' ? String(valores[k] ?? '').trim() || null : valores[k];
        continue;
      }
      if (k === 'alteradoSom') {
        alterado = { ...(alterado ?? {}), som: String(valores[k]) };
        continue;
      }
      if (k === 'alteradoRobo') {
        alterado = { ...(alterado ?? {}), roboMuda: valores[k] === true };
        continue;
      }
      if (k === 'alteradoRoboPix') {
        alterado = { ...(alterado ?? {}), roboCobraPix: valores[k] === true };
        continue;
      }
      if (k === 'alteradoMudaForma') {
        alterado = { ...(alterado ?? {}), roboMudaForma: valores[k] === true };
        continue;
      }
      if (k === 'alteradoTrocaNotaCpf') {
        alterado = { ...(alterado ?? {}), roboTrocaNotaCpf: valores[k] === true };
        continue;
      }
      if (k === 'alteradoDevolvePix') {
        alterado = { ...(alterado ?? {}), roboDevolvePix: valores[k] === true };
        continue;
      }
      if (k === 'alteradoClienteCancela') {
        alterado = { ...(alterado ?? {}), clienteCancela: valores[k] === true };
        continue;
      }
      if (k === 'alteradoCancelaPorDia') {
        alterado = { ...(alterado ?? {}), cancelaPorDia: valores[k] === '' ? null : Number(valores[k]) };
        continue;
      }
      if (DA_FILA.includes(k))
        fila[k] =
          k === 'avisarGerenteMin'
            ? Number(valores[k])
            : k === 'tempoMedioMin'
              ? String(valores[k] ?? '').trim() === '' ? null : Number(valores[k])
              : valores[k];
      else if (DO_IFOOD[k]) ifood[DO_IFOOD[k]] = k === 'ifoodAvisarDeNovoMin' ? Number(valores[k]) : valores[k];
      else if (DO_CHEGUEI[k])
        cheguei[DO_CHEGUEI[k]] =
          k === 'chegueiDeNovoMin' ? Number(valores[k]) : k === 'chegueiTodasTelas' ? valores[k] === 'sim' : valores[k];
      else if (DA_RETIRADA[k]) retirada[DA_RETIRADA[k]] = RETIRADA_EM_NUMERO.includes(k) ? Number(valores[k]) : valores[k];
      else if (DO_ANOTAAI[k]) anotaai[DO_ANOTAAI[k]] = valores[k];
      else if (DO_REPETIDO[k]) repetido[DO_REPETIDO[k]] = k === 'repetidoMin' ? Number(valores[k]) : valores[k];
      else if (k === 'pausaAvisoMin') pausa.minutos = Number(valores[k]);
      else if (k === 'pausaSom') pausa.som = String(valores[k]);
      else if (k === 'pausaAudio') pausa.audio = valores[k] === true;
      // A padrão vai como nula ("Voltar ao texto padrão"): a loja segue com o texto do Regem, inclusive quando ele mudar.
      else if (k === 'pausaMensagem')
        pausa.mensagem = String(valores[k] ?? '').trim() === (resp?.pausa?.mensagemPadrao ?? '').trim() ? null : String(valores[k] ?? '');
      else ajuste99[k] = k === 'reembolsoRecusarEmHoras' ? Number(valores[k]) : valores[k];
    }
    try {
      const r: Resposta = await api.salvarAtendimentoAjustes({
        ...(Object.keys(fila).length ? { fila } : {}),
        ...(Object.keys(equipe).length ? { equipe } : {}),
        ...(Object.keys(perfis).length ? { perfis } : {}),
        ...(Object.keys(assuntos).length ? { assuntos } : {}),
        ...(foraDoAssunto ? { foraDoAssunto } : {}),
        ...(Object.keys(ifood).length ? { ifood } : {}),
        ...(Object.keys(ajuste99).length ? { ajuste99 } : {}),
        ...(Object.keys(cheguei).length ? { cheguei } : {}),
        ...(Object.keys(retirada).length ? { retirada } : {}),
        ...(Object.keys(anotaai).length ? { anotaai } : {}),
        ...(Object.keys(repetido).length ? { repetido } : {}),
        ...(Object.keys(pausa).length ? { pausa } : {}),
        ...(alterado ? { alterado } : {}),
        ...(Object.keys(ponte).length ? { ponte } : {}),
        ...(Object.keys(gestorWa).length ? { gestorWa } : {}),
        ...(copiloto ? { copiloto } : {}),
        ...(fotos ? { fotos } : {}),
        ...(instagram ? { instagram } : {}),
        ...(messenger ? { messenger } : {}),
        ...(triagem ? { triagem } : {}),
      });
      setResp(r);
      setValores((agora) => valoresDepoisDeSalvar(enviados, agora, paraValores(r)));
      setSalvos(paraValores(r));
      toast.success('Ajustes do atendimento salvos.');
    } catch (e) {
      setErro(e instanceof Error ? e.message : 'tente de novo');
    } finally {
      setSalvando(false);
    }
  }

  const cabecalho = (texto: React.ReactNode) => (
    <section className="space-y-3" aria-labelledby="atend-ajustes-titulo">
      <h2 id="atend-ajustes-titulo" className="font-display text-xl font-bold">
        Atendimento
      </h2>
      {texto}
    </section>
  );

  if (NO_SERVIDOR_DA_LOJA) return cabecalho(<SoPelaNuvem />);
  if (podeMudar === null) return cabecalho(<p className={`text-sm ${texto2}`}>Carregando…</p>);
  if (!podeMudar) return cabecalho(<p className={`text-sm ${texto2}`}>Só gerente e presidente veem e mudam os ajustes do atendimento.</p>);
  if (estado === 'carregando') return cabecalho(<p className={`text-sm ${texto2}`} role="status">Carregando os ajustes…</p>);
  if (estado === 'erro')
    return cabecalho(
      <div className="flex flex-wrap items-center gap-3 rounded-lg border border-destructive/40 bg-destructive/10 px-4 py-3 text-sm" role="alert">
        <span>Não foi possível ler os ajustes do atendimento.</span>
        <Button type="button" size="sm" variant="outline" onClick={ler}>
          Tentar de novo
        </Button>
      </div>,
    );

  return (
    <div className="space-y-3">
      <Ajustes
        id="atend-ajustes"
        titulo="Atendimento"
        grupos={grupos}
        valores={valores}
        salvos={salvos}
        aoMudar={(k: string, v: Valor) =>
          setValores((s) => {
            const n = { ...s, [k]: v };
            // "Escolher os PCs" já vem com a primeira ponte de principal (o servidor exige a principal).
            if (k === 'ponteOnde' && v === 'escolher' && !n.pontePrincipal && pontes.length) n.pontePrincipal = pontes[0].id;
            // A reserva nunca é a principal.
            if (k === 'pontePrincipal' && v && v === n.ponteReserva) n.ponteReserva = '';
            return n;
          })
        }
        aoSalvar={() => void salvar()}
        aoDescartar={() => {
          setValores(salvos);
          setErro('');
        }}
        salvando={salvando}
        erro={erro}
      />
      {resp?.cheguei && !resp.cheguei.temCardapio && (
        <p className={`rounded-lg border border-border px-4 py-3 text-sm ${texto2}`}>
          A loja em uso ainda não tem cardápio online. O &quot;Cheguei&quot; e os prazos da retirada que ninguém busca aparecem aqui
          depois de criar o cardápio em Delivery › Configurações › Cardápio.
        </p>
      )}
      {!resp?.conectado99 && (
        <p className={`rounded-lg border border-border px-4 py-3 text-sm ${texto2}`}>
          A 99 não está conectada nesta empresa. Os ajustes dos pedidos do cliente da 99 aparecem aqui depois de conectar em Delivery ›
          Configurações › Integrações.
        </p>
      )}
      {testando && <TestarAtendente aoFechar={() => setTestando(false)} />}
    </div>
  );
}
